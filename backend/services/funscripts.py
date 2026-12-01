"""First-class funscript indexing and playback helpers.

The funscript files themselves remain authoritative.  This module keeps a
small, deterministic SQLite index so the collection can be searched and sorted
without parsing every file on every request.  The index follows files: moves
inside the Vault repath records, and a reindex carries a missing record's
favourites, rating, notes, tags and playlist entries onto the same file found
at a new path (matched by content hash).
"""
from __future__ import annotations

import difflib
import hashlib
import json
import math
import os
import re
import statistics
from typing import Any, Dict, Iterable, Optional, Tuple

from sqlalchemy import func
from sqlalchemy.orm import Session

from database import _read_config
from models import (Creator, Funscript, FunscriptPlaylist, FunscriptPlaylistEntry,
                    Gallery, Image, Tag, TagSource, funscript_tags)
from services import funscript_files as files

ANALYSIS_VERSION = "6"  # 6: compact stroke waveform for EroScripts-style heatmaps
# These are the public EroScripts/funlib analysis thresholds.  They are not
# physical device units: positions are normalized to 0-100 and speed is the
# position change per second.  EroScripts suppresses peak transitions shorter
# than 50 ms when selecting Max Speed and ignores zig-zag movement at or below
# 30 position points for Avg Speed.
EROSCRIPTS_MIN_PEAK_DURATION_MS = 50
EROSCRIPTS_MIN_AVERAGE_SPEED = 30.0
AXIS_SUFFIXES = files.AXIS_SUFFIXES
SYSTEM_VIBRATOR_TAG = "vibrator compatible"
SYSTEM_MULTI_AXIS_TAG = "multi axis"
FUNSCRIPTED_TAG = "funscripted"
# Library rows/inspector heatmap resolution; the video player asks for more.
LIBRARY_HEATMAP_BUCKETS = 200
PLAYER_HEATMAP_BUCKETS = 400
# Stroke line kept for library heatmaps (rows/inspector). Short scripts keep
# every action; long ones keep each slice's turning points so peaks survive.
# The library loads every script at once, so this stays small: 240 points is
# plenty at row/inspector width (the players draw from the full actions).
WAVEFORM_POINTS = 240
# Intensity: average speed (pos/s) that maps to a full 100, scaled by how much
# of the script is actually moving.  Typical scripts land between 20 and 90.
INTENSITY_FULL_SPEED = 500.0
_METADATA_KEYS = ("title", "creator", "description", "tags", "performers", "script_url",
                  "video_url", "license", "notes", "type")


def _is_vibrator_axis(axis: Any) -> bool:
    """Only explicit vibration axes qualify; L0 is the linear stroke axis."""
    normalized = str(axis or "").strip().upper().replace("_", "").replace("-", "")
    return normalized.startswith("VIB") or normalized in {"V0", "V1", "V2"}


def _read_json(path: str) -> Optional[dict]:
    try:
        with open(path, "r", encoding="utf-8-sig") as handle:
            value = json.load(handle)
        return value if isinstance(value, dict) else None
    except (OSError, ValueError, TypeError):
        return None


def _normalise_actions(raw: Any) -> list[dict]:
    """Match funlib's normalize: round, sort, then keep the first timestamp."""
    actions: list[dict] = []
    if not isinstance(raw, list):
        return []
    for item in raw:
        if not isinstance(item, dict):
            continue
        try:
            at_value = float(item.get("at"))
            pos_value = float(item.get("pos"))
        except (TypeError, ValueError):
            continue
        if not (math.isfinite(at_value) and math.isfinite(pos_value)):
            continue
        at = round(at_value)
        if at < 0:
            continue
        actions.append({"at": int(at), "pos": max(0.0, min(100.0, float(round(pos_value))))})
    actions.sort(key=lambda action: action["at"])
    return [
        action for index, action in enumerate(actions)
        if index == 0 or actions[index - 1]["at"] < action["at"]
    ]


def _axis_items(container: Any) -> Iterable[Tuple[str, Any]]:
    if isinstance(container, list):
        for axis in container:
            if not isinstance(axis, dict):
                continue
            axis_id = axis.get("id") or axis.get("axis") or axis.get("name")
            actions = axis.get("actions") or axis.get("data")
            if axis_id and isinstance(actions, list):
                yield str(axis_id).upper(), actions
    elif isinstance(container, dict):
        for axis_id, value in container.items():
            actions = value.get("actions") if isinstance(value, dict) else value
            if isinstance(actions, list):
                yield str(axis_id).upper(), actions


def collect_axes(path: str) -> tuple[dict[str, list[dict]], Optional[dict]]:
    """Collect main, embedded and sibling tracks using the existing axis IDs.

    This is the single parser for every consumer (library, independent player
    and the video player), so all of them see the same sorted actions.
    """
    main_path = os.path.abspath(path)
    main = _read_json(main_path)
    if main is None:
        return {}, None
    axes: dict[str, list[dict]] = {}
    if isinstance(main.get("actions"), list):
        axes["L0"] = _normalise_actions(main["actions"])
    for key in ("axes", "channels", "tracks"):
        for axis_id, actions in _axis_items(main.get(key)):
            axes[axis_id] = _normalise_actions(actions)

    base = main_path[:-len(".funscript")] if main_path.lower().endswith(".funscript") else os.path.splitext(main_path)[0]
    # If the indexed path itself is a sibling axis, also look for the bare main.
    for suffix in AXIS_SUFFIXES:
        marker = "." + suffix
        if base.lower().endswith(marker):
            base = base[:-len(marker)]
            break
    for suffix, axis_id in AXIS_SUFFIXES.items():
        sibling = f"{base}.{suffix}.funscript"
        if os.path.isfile(sibling):
            data = _read_json(sibling)
            if data and isinstance(data.get("actions"), list):
                axes[axis_id] = _normalise_actions(data["actions"])
    bare = f"{base}.funscript"
    if os.path.isfile(bare) and os.path.abspath(bare) != main_path:
        data = _read_json(bare)
        if data and isinstance(data.get("actions"), list):
            axes.setdefault("L0", _normalise_actions(data["actions"]))
    axes = {key: value for key, value in axes.items() if value}
    return axes, main


def _percentile(values: list[float], percentile: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    index = (len(ordered) - 1) * percentile
    low, high = math.floor(index), math.ceil(index)
    if low == high:
        return float(ordered[low])
    return float(ordered[low] + (ordered[high] - ordered[low]) * (index - low))


def waveform(actions: list[dict], points: int = WAVEFORM_POINTS) -> list[int]:
    """A compact copy of the stroke line, delta-encoded and flat:
    ``[at0, pos0, gap1, pos1, gap2, pos2, ...]`` where each gap is the ms since
    the previous point — about a third the size of ``[[at, pos], ...]``.

    Scripts with up to ``points`` actions are kept whole. Longer ones are cut
    into equal time slices and each slice keeps its lowest and highest action
    (in time order), so every stroke's turnaround still shows at heatmap width.
    """
    if len(actions) <= points:
        return _delta([[int(a["at"]), int(round(a["pos"]))] for a in actions])
    end = float(actions[-1]["at"]) or 1.0
    slices = max(1, points // 2)
    size = end / slices
    out: list[list[int]] = []
    group: list[dict] = []
    current = 0

    def flush():
        if not group:
            return
        low = min(group, key=lambda a: a["pos"])
        high = max(group, key=lambda a: a["pos"])
        for item in sorted({id(low): low, id(high): high}.values(), key=lambda a: a["at"]):
            out.append([int(item["at"]), int(round(item["pos"]))])

    for action in actions:
        index = min(slices - 1, int(action["at"] / size))
        if index != current:
            flush()
            group = []
            current = index
        group.append(action)
    flush()
    return _delta(out)


def _delta(pairs: list[list[int]]) -> list[int]:
    flat: list[int] = []
    previous = 0
    for at, pos in pairs:
        flat += [at - previous, pos]
        previous = at
    return flat


def heatmap(actions: list[dict], buckets: int = LIBRARY_HEATMAP_BUCKETS) -> dict:
    """EroScripts-style heatmap: the script timeline split into equal buckets,
    each with its average speed (pos/s, colour) and the stroke range it covers
    (min/max position, bar extent).  Bucket 0 starts at 0 ms so the strip lines
    up with the video timeline; empty buckets are ``[0, 0, 0]``.
    """
    if len(actions) < 2 or actions[-1]["at"] <= 0:
        return {"bucket_ms": 0, "b": []}
    end = float(actions[-1]["at"])
    size = end / buckets
    distance = [0.0] * buckets
    low = [101.0] * buckets
    high = [-1.0] * buckets
    for left, right in zip(actions, actions[1:]):
        t0, t1 = float(left["at"]), float(right["at"])
        if t1 <= t0:
            continue
        p0, p1 = left["pos"], right["pos"]
        span = t1 - t0
        first = min(buckets - 1, int(t0 / size))
        last = min(buckets - 1, int(t1 / size))
        for index in range(first, last + 1):
            start = max(t0, index * size)
            stop = min(t1, (index + 1) * size)
            if stop < start:
                continue
            distance[index] += abs(p1 - p0) * (stop - start) / span
            at_start = p0 + (p1 - p0) * (start - t0) / span
            at_stop = p0 + (p1 - p0) * (stop - t0) / span
            low[index] = min(low[index], at_start, at_stop)
            high[index] = max(high[index], at_start, at_stop)
    seconds = size / 1000.0
    result = []
    for index in range(buckets):
        if high[index] < 0:
            result.append([0, 0, 0])
        else:
            result.append([int(round(distance[index] / seconds)), int(round(low[index])), int(round(high[index]))])
    return {"bucket_ms": round(size, 3), "b": result}


def _speed_between(previous: Optional[dict], current: Optional[dict]) -> float:
    """Match EroScripts' normalized position-per-second speed calculation."""
    if not previous or not current:
        return 0.0
    delta_ms = current["at"] - previous["at"]
    if delta_ms <= 0:
        return 0.0
    return (current["pos"] - previous["pos"]) / delta_ms * 1000.0


def _sign(value: float) -> int:
    return 1 if value > 0 else -1 if value < 0 else 0


def _is_peak(actions: list[dict], index: int) -> int:
    """Return EroScripts' peak/valley marker: 1, -1, or 0."""
    action = actions[index]
    previous = actions[index - 1] if index > 0 else None
    following = actions[index + 1] if index + 1 < len(actions) else None
    if previous is None and following is None:
        return 1
    if previous is None:
        return 1
    if following is None:
        return -1
    speed_to = _speed_between(previous, action)
    speed_from = _speed_between(action, following)
    if _sign(speed_to) == _sign(speed_from):
        return 0
    if speed_to > speed_from:
        return 1
    if speed_to < speed_from:
        return -1
    return 0


def _zigzag_actions(actions: list[dict]) -> list[dict]:
    return [action for index, action in enumerate(actions) if _is_peak(actions, index) != 0]


def _eroscripts_average_speed(actions: list[dict]) -> float:
    """Port actionsAverageSpeed from EroScripts' public funlib."""
    zigzag = _zigzag_actions(actions)
    fast = [
        action for index, action in enumerate(zigzag)
        if index > 0 and abs(_speed_between(zigzag[index - 1], action)) > EROSCRIPTS_MIN_AVERAGE_SPEED
    ]
    numerator = 0.0
    denominator = 0.0
    for index, action in enumerate(fast):
        next_action = fast[index + 1] if index + 1 < len(fast) else None
        next_duration = (next_action["at"] - action["at"]) if next_action else 0
        speed_to = abs(_speed_between(fast[index - 1], action)) if index > 0 else 0.0
        numerator += speed_to * next_duration
        denominator += next_duration
    return numerator / (denominator or 1.0)


def _eroscripts_required_max_speed(actions: list[dict]) -> float:
    """Port actionsRequiredMaxSpeed from EroScripts' public funlib."""
    if len(actions) < 2:
        return 0.0
    required: list[tuple[float, int]] = []
    next_peak_index = 0
    for index, action in enumerate(actions):
        if next_peak_index == index:
            next_peak_index = next((
                candidate for candidate in range(index + 1, len(actions))
                if _is_peak(actions, candidate) != 0
            ), -1)
            if next_peak_index == -1:
                break
        next_peak = actions[next_peak_index]
        required.append((abs(_speed_between(action, next_peak)), next_peak["at"] - action["at"]))
    for speed, duration in sorted(required, key=lambda item: item[0], reverse=True):
        if duration >= EROSCRIPTS_MIN_PEAK_DURATION_MS:
            return speed
    return 0.0


def stats(actions: list[dict]) -> dict:
    """The headline numbers every surface shows (library, player pill)."""
    peaks = _zigzag_actions(actions)
    duration = (actions[-1]["at"] / 1000.0) if actions else 0.0
    return {
        "duration": duration,
        "action_count": len(peaks),
        "actions_per_min": (len(peaks) / duration * 60.0) if duration else 0.0,
        "avg_speed": _eroscripts_average_speed(actions),
        "max_speed": _eroscripts_required_max_speed(actions),
    }


def _metrics(axes: dict[str, list[dict]]) -> dict:
    actions = axes.get("L0") or next(iter(axes.values()), [])
    headline = stats(actions)
    duration = headline["duration"]
    distances = []
    speeds = []
    intervals = []
    positions = [float(item["pos"]) for item in actions]
    active_time = 0.0
    pause_count = 0
    longest_pause = 0.0
    for previous, current in zip(actions, actions[1:]):
        dt = max(0.0, (current["at"] - previous["at"]) / 1000.0)
        distance = abs(current["pos"] - previous["pos"])
        intervals.append(dt)
        distances.append(distance)
        if dt > 0:
            speeds.append(distance / dt)
            # A large timestamp gap is a pause even if its endpoints differ.
            if distance > 0 and dt <= 2.0:
                active_time += dt
            if dt > 2.0:
                pause_count += 1
                longest_pause = max(longest_pause, dt)
    total_time = sum(intervals)
    # Time-weighted focus over timeline segments, not just action count.
    high_time = low_time = 0.0
    for previous, current in zip(actions, actions[1:]):
        dt = max(0.0, (current["at"] - previous["at"]) / 1000.0)
        if previous["pos"] >= 75:
            high_time += dt
        if previous["pos"] <= 25:
            low_time += dt
    peaks = _zigzag_actions(actions)
    strokes = [abs(b["pos"] - a["pos"]) for a, b in zip(peaks, peaks[1:])]
    active_ratio = (active_time / total_time) if total_time else 0.0
    avg_speed = headline["avg_speed"]
    # The Vault's own ordering aid, kept apart from the EroScripts numbers.
    intensity = max(0.0, min(100.0, avg_speed / INTENSITY_FULL_SPEED * 100.0 * active_ratio))
    return {
        "duration": duration,
        "action_count": headline["action_count"],
        "actions_per_min": headline["actions_per_min"],
        "avg_speed": avg_speed,
        "p95_speed": _percentile(speeds, 0.95),
        "max_speed": headline["max_speed"],
        "avg_movement_distance": (sum(distances) / len(distances)) if distances else 0.0,
        "stroke_depth": (sum(strokes) / len(strokes)) if strokes else 0.0,
        "movement_range": (max(positions) - min(positions)) if positions else 0.0,
        "avg_position": statistics.fmean(positions) if positions else 0.0,
        "active_ratio": active_ratio,
        "pause_count": pause_count,
        "longest_pause": longest_pause,
        "high_focus": (high_time / total_time) if total_time else 0.0,
        "low_focus": (low_time / total_time) if total_time else 0.0,
        "intensity": intensity,
        "axes_json": json.dumps(sorted(axes.keys())),
        "waveform_json": json.dumps(waveform(actions), separators=(",", ":")),
        "heatmap_json": json.dumps(heatmap(actions)),
        "axis_count": len(axes),
    }


def _metadata(main: Optional[dict]) -> dict:
    """The optional OFS/EroScripts ``metadata`` block, cleaned to plain values."""
    raw = main.get("metadata") if isinstance(main, dict) else None
    if not isinstance(raw, dict):
        return {}
    clean: dict[str, Any] = {}
    for key in _METADATA_KEYS:
        value = raw.get(key)
        if isinstance(value, str):
            value = value.strip()
            if value:
                clean[key] = value[:2000]
        elif isinstance(value, list):
            items = [str(item).strip() for item in value if str(item or "").strip()]
            if items:
                clean[key] = items[:50]
    return clean


def analyse_path(path: str) -> dict:
    result = {"path": path, "file_mtime": None, "content_hash": None,
              "health_status": "missing", "parse_status": "missing",
              "analysis_error": None, "axes": {}, "metadata": {}, **_metrics({})}
    if not os.path.isfile(path):
        return result
    try:
        stat = os.stat(path)
        result["file_mtime"] = stat.st_mtime
        with open(path, "rb") as handle:
            result["content_hash"] = hashlib.sha256(handle.read()).hexdigest()
    except OSError as error:
        result["analysis_error"] = str(error)
        return result
    axes, main = collect_axes(path)
    result["metadata"] = _metadata(main)
    if not axes:
        result.update(health_status="invalid", parse_status="invalid", analysis_error="No usable actions")
        return result
    result.update(_metrics(axes), axes=axes, health_status="healthy", parse_status="parsed")
    return result


_ANALYSIS_FIELDS = ("file_mtime", "content_hash", "health_status", "parse_status", "analysis_error",
                    "duration", "action_count", "actions_per_min", "avg_speed", "p95_speed",
                    "max_speed", "avg_movement_distance", "stroke_depth", "movement_range", "avg_position",
                    "active_ratio", "pause_count", "longest_pause", "high_focus", "low_focus",
                    "intensity", "axes_json", "waveform_json", "heatmap_json", "axis_count")


def _apply_analysis(record: Funscript, data: dict) -> None:
    for key in _ANALYSIS_FIELDS:
        setattr(record, key, data.get(key))
    if data.get("health_status") != "missing":
        meta = data.get("metadata") or {}
        record.title = meta.get("title")
        record.creator = meta.get("creator")
        record.description = meta.get("description")
        record.meta_json = json.dumps({key: meta[key] for key in meta if key not in ("title", "creator", "description")})
    record.analysis_version = ANALYSIS_VERSION


def _canonical_main_path(path: str) -> str:
    """Map a known sibling axis path to its bare script when present."""
    absolute = os.path.abspath(path)
    if not absolute.lower().endswith(".funscript"):
        return absolute
    stem = absolute[:-len(".funscript")]
    lower = stem.lower()
    for suffix in AXIS_SUFFIXES:
        marker = "." + suffix
        if lower.endswith(marker):
            return stem[:-len(marker)] + ".funscript"
    return absolute


def _resolved_main(path: str) -> str:
    """Canonical main only when that bare file actually exists."""
    raw = os.path.abspath(path)
    canonical = _canonical_main_path(raw)
    return canonical if canonical != raw and os.path.isfile(canonical) else raw


def _repository_paths(root: str) -> set[str]:
    """Find main scripts under Settings' central repository.

    A sibling axis is only folded into a main bundle when that bare main file
    exists.  If the bare file is absent, the sibling is retained as a usable
    standalone script rather than silently disappearing.
    """
    found: set[str] = set()
    if not root or not os.path.isdir(root):
        return found
    for directory, _subdirs, filenames in os.walk(root):
        for filename in filenames:
            if not filename.lower().endswith(".funscript"):
                continue
            path = os.path.abspath(os.path.join(directory, filename))
            canonical = _canonical_main_path(path)
            if canonical != path and os.path.isfile(canonical):
                continue
            found.add(path)
    return found


def repository_root() -> str:
    return ((_read_config() or {}).get("funscript_library_path") or "").strip()


# ── Records follow files ──────────────────────────────────────────────────────

def _merge_records(source: Funscript, target: Funscript, db: Session) -> None:
    """Fold a stale record's personal data into the live one, then drop it."""
    target.is_favorite = bool(target.is_favorite or source.is_favorite)
    if not target.rating and source.rating:
        target.rating = source.rating
    if source.notes and source.notes not in (target.notes or ""):
        target.notes = ((target.notes or "") + ("\n" if target.notes else "") + source.notes)
    if source.last_played_at and (not target.last_played_at or source.last_played_at > target.last_played_at):
        target.last_played_at = source.last_played_at
    if not target.source_image_id and source.source_image_id:
        target.source_image_id = source.source_image_id
    for tag in list(source.tags):
        if tag not in target.tags:
            target.tags.append(tag)
    db.flush()
    # Playlist entries move over unless the playlist already holds the target.
    held = {(entry.playlist_id) for entry in db.query(FunscriptPlaylistEntry)
            .filter(FunscriptPlaylistEntry.funscript_id == target.id).all()}
    for entry in db.query(FunscriptPlaylistEntry).filter(FunscriptPlaylistEntry.funscript_id == source.id).all():
        if entry.playlist_id in held:
            db.delete(entry)
        else:
            entry.funscript_id = target.id
            held.add(entry.playlist_id)
    db.flush()
    db.delete(source)
    db.flush()


def repath(db: Session, old_path: Optional[str], new_path: Optional[str]) -> None:
    """A script file moved inside the Vault: keep its record (and personal data)."""
    if not old_path or not new_path or files.same_path(old_path, new_path):
        return
    old_key, new_key = files.key(old_path), files.key(new_path)
    record = target = None
    for row in db.query(Funscript).all():
        row_key = files.key(row.path)
        if row_key == old_key:
            record = row
        elif row_key == new_key:
            target = row
    if record is None:
        return
    if target is not None:
        _merge_records(record, target, db)
        return
    record.path = os.path.abspath(new_path)
    record.name = os.path.basename(new_path)
    db.flush()


def repath_pairs(db: Session, pairs: Iterable[tuple[str, str]]) -> None:
    for old_path, new_path in pairs:
        repath(db, old_path, new_path)


def repath_prefix(db: Session, old_root: str, new_root: str) -> None:
    """A whole folder moved: rewrite every record that lived under it."""
    old_key = files.key(old_root).rstrip("\\/")
    for row in db.query(Funscript).all():
        row_key = files.key(row.path)
        if row_key.startswith(old_key + os.sep):
            relative = os.path.abspath(row.path)[len(os.path.abspath(old_root).rstrip("\\/")) + 1:]
            row.path = os.path.join(new_root, relative)
    db.flush()


# ── Video ↔ script links ──────────────────────────────────────────────────────

def _funscripted_tag(db: Session) -> Tag:
    tag = db.query(Tag).filter(Tag.name == FUNSCRIPTED_TAG).first()
    if not tag:
        tag = Tag(name=FUNSCRIPTED_TAG, category="type", source=TagSource.manual)
        db.add(tag)
        db.flush()
    return tag


def link_image(db: Session, image: Image, path: str) -> Funscript:
    """Make ``path`` the video's active script and index it immediately."""
    path = os.path.abspath(path)
    image.funscript_path = path
    tag = _funscripted_tag(db)
    if tag not in image.tags:
        image.tags.append(tag)
        tag.use_count = (tag.use_count or 0) + 1
    db.flush()
    reindex(db, [path], owners={files.key(_resolved_main(path)): image.id}, commit=False)
    return find_record(db, path)


def unlink_image(db: Session, image: Image, delete_file: bool = False) -> None:
    """Clear the video's link.  Deleting only ever touches the linked script
    and its axis tracks, never variants or anything else in the folder."""
    path = image.funscript_path
    image.funscript_path = None
    tag = db.query(Tag).filter(Tag.name == FUNSCRIPTED_TAG).first()
    if tag and tag in image.tags:
        image.tags.remove(tag)
        tag.use_count = max(0, (tag.use_count or 0) - 1)
    record = find_record(db, path) if path else None
    if record is not None and (delete_file or not files.is_beside(record.path, image.file_path)):
        record.source_image_id = None
    if delete_file and path:
        base = path[:-len(files.SCRIPT_EXT)] if path.lower().endswith(files.SCRIPT_EXT) else os.path.splitext(path)[0]
        for target in [path] + [f"{base}.{suffix}{files.SCRIPT_EXT}" for suffix in AXIS_SUFFIXES]:
            if os.path.isfile(target):
                try:
                    os.remove(target)
                except OSError:
                    pass
        if record is not None:
            _apply_analysis(record, analyse_path(record.path))
    db.flush()


def find_record(db: Session, path: Optional[str]) -> Optional[Funscript]:
    if not path:
        return None
    wanted = {files.key(path), files.key(_resolved_main(path))}
    exact = db.query(Funscript).filter(Funscript.path == os.path.abspath(path)).first()
    if exact:
        return exact
    for row in db.query(Funscript).all():
        if files.key(row.path) in wanted:
            return row
    return None


def scripts_for_image(db: Session, image: Image) -> list[dict]:
    """Every script this video can play: its active link, the variants beside
    it, and any library script assigned to it.  New variants are indexed on
    the fly so they appear without pressing Analyze."""
    beside = files.main_scripts(files.scripts_for_video(image.file_path)) if image.file_path else []
    beside = [path for path in beside if not files.is_axis_file(path)]
    wanted = list(beside)
    if image.funscript_path:
        wanted.append(image.funscript_path)
    owners = {files.key(_resolved_main(path)): image.id for path in beside}
    known = {files.key(row.path) for row in db.query(Funscript).filter(Funscript.source_image_id == image.id).all()}
    unindexed = [path for path in wanted if files.key(_resolved_main(path)) not in known]
    if unindexed:
        reindex(db, unindexed, owners=owners)
    rows = {files.key(row.path): row for row in db.query(Funscript).filter(Funscript.source_image_id == image.id).all()}
    for path in wanted:
        row = find_record(db, path)
        if row is not None:
            rows[files.key(row.path)] = row
    active_key = files.key(_resolved_main(image.funscript_path)) if image.funscript_path else None
    result = []
    for row_key, row in rows.items():
        if row.health_status == "missing":
            continue
        result.append({
            "funscript_id": row.id, "path": row.path, "name": row.name,
            "label": files.variant_label(row.path, image.file_path),
            "beside": files.is_beside(row.path, image.file_path),
            "active": row_key == active_key,
            "duration": row.duration, "axis_count": row.axis_count,
            "avg_speed": row.avg_speed, "max_speed": row.max_speed,
            "title": row.title, "creator": row.creator,
        })
    result.sort(key=lambda item: (not item["active"], item["label"] != "Main", item["label"].lower()))
    return result


def video_payload(image: Image) -> dict:
    """The linked script for the video player: raw main JSON (metadata kept),
    normalized axes, and the same stats/heatmap the library shows."""
    axes, main = collect_axes(image.funscript_path)
    if main is None:
        raise ValueError("Failed to read funscript")
    actions = axes.get("L0") or next(iter(axes.values()), [])
    payload = dict(main)
    payload["actions"] = actions
    payload["axes"] = axes
    payload["stats"] = stats(actions)
    payload["heatmap"] = heatmap(actions, PLAYER_HEATMAP_BUCKETS)
    payload["metadata"] = _metadata(main)
    payload["offset_ms"] = int(image.funscript_offset_ms or 0)
    return payload


# ── Repository matching ───────────────────────────────────────────────────────

_COPY_SUFFIX = re.compile(r"\s*\(\d+\)$")
# How far a script may run past the end of a same-name video and still be
# auto-linked (scripts often end a few seconds after the last frame).
MATCH_DURATION_SLACK_S = 10.0


def plan_repository_matches(db: Session, root: str) -> tuple[list[tuple[Image, str]], list[str]]:
    """Unambiguous basename matches between repository scripts and videos that
    have no working script.  A name shared by several such videos (``01.mp4``)
    is reported as ambiguous instead of guessed."""
    if not root or not os.path.isdir(root):
        return [], []
    scripts: dict[str, str] = {}
    candidates = [path for path in sorted(_repository_paths(root)) if not files.is_axis_file(path)]
    # Exact names first, so "clip.funscript" always beats "clip (1).funscript"
    # for clip.mp4; a copy-suffixed name only fills a name nothing else has.
    for path in candidates:
        scripts.setdefault(files.script_stem(path).lower(), path)
    for path in candidates:
        scripts.setdefault(_COPY_SUFFIX.sub("", files.script_stem(path).lower()), path)
    by_name: dict[str, list[Image]] = {}
    for video in db.query(Image).filter(Image.is_video == True).all():  # noqa: E712
        if video.funscript_path and os.path.isfile(video.funscript_path):
            continue
        base = os.path.splitext(os.path.basename(video.file_path or ""))[0].lower()
        if base in scripts:
            by_name.setdefault(base, []).append(video)
    matches, ambiguous = [], []
    durations = {files.key(row.path): row.duration for row in db.query(Funscript.path, Funscript.duration).all()}
    for base, videos in by_name.items():
        if len(videos) != 1:
            ambiguous.append(os.path.basename(scripts[base]))
            continue
        video, path = videos[0], scripts[base]
        # Same name is not proof: a script that runs well past the end of the
        # video belongs to another video (a 93 s script on a 14 s clip).
        # Shorter scripts are normal (partial scripts), so only longer is refused.
        script_len = durations.get(files.key(path))
        if script_len is None:
            script_len = analyse_path(path).get("duration")
        if video.duration and script_len and script_len > video.duration + MATCH_DURATION_SLACK_S:
            ambiguous.append(f"{os.path.basename(path)} (script is longer than {os.path.basename(video.file_path or '')})")
            continue
        matches.append((video, path))
    return matches, ambiguous


def match_repository(db: Session) -> dict:
    root = repository_root()
    matches, ambiguous = plan_repository_matches(db, root)
    for video, path in matches:
        link_image(db, video, path)
    db.commit()
    return {"matched": len(matches), "ambiguous": ambiguous}


def sync_repository(db: Session, root: Optional[str] = None) -> dict:
    """Link unambiguous repository matches, then index every repository script
    so new files show in the script library without pressing Analyze.
    Unchanged files are skipped by their mtime, so this is cheap to repeat."""
    root = repository_root() if root is None else (root or "").strip()
    if not root or not os.path.isdir(root):
        return {"matched": 0, "ambiguous": [], "indexed": 0, "repository": None}
    matches, ambiguous = plan_repository_matches(db, root)
    for video, path in matches:
        link_image(db, video, path)
    indexed = reindex(db, sorted(_repository_paths(root)), commit=False)
    db.commit()
    return {"matched": len(matches), "ambiguous": ambiguous,
            "indexed": indexed["indexed"], "repository": root}


def _content_key(data: bytes) -> str:
    """Hash that ignores a UTF-8 BOM and CRLF vs LF line endings."""
    if data.startswith(b"\xef\xbb\xbf"):
        data = data[3:]
    return hashlib.sha256(data.replace(b"\r\n", b"\n")).hexdigest()


def find_repository_copy(content: str, root: Optional[str] = None) -> Optional[str]:
    """A repository script whose content equals ``content``, if one exists.
    Used so linking a script picked from the repository reuses that file
    instead of writing a second copy named after the video."""
    root = repository_root() if root is None else (root or "").strip()
    if not root or not os.path.isdir(root):
        return None
    wanted = _content_key(content.encode("utf-8"))
    for path in sorted(_repository_paths(root)):
        if files.is_axis_file(path):
            continue
        try:
            with open(path, "rb") as handle:
                data = handle.read()
        except OSError:
            continue
        if _content_key(data) == wanted:
            return path
    return None


# ── Index ─────────────────────────────────────────────────────────────────────

def reindex(db: Session, paths: Optional[Iterable[str]] = None, *, force: bool = False,
            owners: Optional[dict[str, int]] = None, commit: bool = True) -> dict:
    """Bring the index up to date.

    With ``paths`` only those scripts are (re)indexed.  Without, the index
    covers every linked script, the variants beside linked videos, the
    repository, and every known record.  Unchanged files are skipped unless
    ``force``; a new path whose content matches a missing record takes that
    record over, so personal data follows a script that moved outside the Vault.
    """
    owners = dict(owners or {})
    candidates: dict[str, str] = {}

    def add(path: str) -> None:
        resolved = _resolved_main(path)
        candidates.setdefault(files.key(resolved), resolved)

    links = db.query(Image).filter(Image.funscript_path.isnot(None), Image.funscript_path != "").all()
    for image in links:
        owners.setdefault(files.key(_resolved_main(image.funscript_path)), image.id)

    root = repository_root()
    if paths is None:
        listings: dict[str, list[str]] = {}
        for image in links:
            add(image.funscript_path)
            if not image.file_path:
                continue
            folder = files.key(os.path.dirname(image.file_path))
            if folder not in listings:
                listings[folder] = files._listing(os.path.dirname(image.file_path))
            for path in files.main_scripts(files.scripts_for_video(image.file_path, listings[folder])):
                if not files.is_axis_file(path):
                    owners.setdefault(files.key(path), image.id)
                    add(path)
        for path in _repository_paths(root):
            add(path)
    else:
        for path in paths:
            if path:
                add(path)

    records = {files.key(row.path): row for row in db.query(Funscript).all()}
    if paths is None:
        for row_key, row in records.items():
            candidates.setdefault(row_key, row.path)

    missing_by_hash: Optional[dict[str, Funscript]] = None
    analysed = skipped = created = carried = 0
    for path_key in sorted(candidates):
        path = candidates[path_key]
        record = records.get(path_key)
        if record is None:
            data = analyse_path(path)
            if data["health_status"] == "missing":
                continue
            if missing_by_hash is None:
                missing_by_hash = {}
                for row in records.values():
                    if row.content_hash and not os.path.isfile(row.path):
                        missing_by_hash.setdefault(row.content_hash, row)
            reuse = missing_by_hash.pop(data["content_hash"], None) if data["content_hash"] else None
            if reuse is not None:
                records.pop(files.key(reuse.path), None)
                reuse.path = path
                reuse.name = os.path.basename(path)
                record = reuse
                carried += 1
            else:
                record = Funscript(path=path, name=os.path.basename(path))
                db.add(record)
                created += 1
            records[path_key] = record
            _apply_analysis(record, data)
            analysed += 1
        else:
            try:
                mtime = os.stat(record.path).st_mtime
            except OSError:
                mtime = None
            fresh = (not force and mtime is not None and record.file_mtime == mtime
                     and record.analysis_version == ANALYSIS_VERSION
                     and record.health_status != "missing")
            if fresh:
                skipped += 1
            else:
                _apply_analysis(record, analyse_path(record.path))
                analysed += 1
        owner = owners.get(path_key)
        if owner:
            record.source_image_id = owner
        db.flush()
    if commit:
        db.commit()
    else:
        db.flush()
    return {"indexed": analysed, "skipped": skipped, "created": created, "carried_over": carried,
            "total": db.query(Funscript).count(), "repository": root or None}


# ── Serialisation ─────────────────────────────────────────────────────────────

def intensity_label(value: Optional[float]) -> str:
    number = float(value or 0)
    if number <= 0:
        return "Unanalyzed"
    return "Intense" if number >= 70 else "High" if number >= 45 else "Medium" if number >= 20 else "Low"


def focus_label(high: Optional[float], low: Optional[float]) -> str:
    high, low = float(high or 0), float(low or 0)
    if high <= 0 and low <= 0:
        return "Unclassified"
    if high - low >= 0.15:
        return "High-zone"
    if low - high >= 0.15:
        return "Low-zone"
    return "Balanced"


def range_label(depth: Optional[float]) -> str:
    depth = float(depth or 0)
    if depth <= 0:
        return "Unclassified"
    return "Full-range" if depth >= 60 else "Mid-range" if depth >= 35 else "Short strokes"


def _json(value: Optional[str], fallback):
    try:
        parsed = json.loads(value) if value else fallback
    except (ValueError, TypeError):
        return fallback
    return parsed if isinstance(parsed, type(fallback)) else fallback


def _source_context(db: Session, images: Iterable[Image]) -> dict[int, dict]:
    """Gallery and creator names for linked videos, loaded in bulk."""
    images = [image for image in images if image is not None]
    gallery_ids = {image.gallery_id for image in images if image.gallery_id}
    galleries = {gallery.id: gallery for gallery in db.query(Gallery).filter(Gallery.id.in_(gallery_ids)).all()} if gallery_ids else {}
    context = {}
    for image in images:
        gallery = galleries.get(image.gallery_id)
        names = []
        if gallery is not None:
            for creator in (getattr(gallery, "creators", None) or []):
                if isinstance(creator, Creator) and creator.name and creator.name not in names:
                    names.append(creator.name)
        context[image.id] = {"gallery_name": gallery.name if gallery else None, "creators": names}
    return context


def serialize(record: Funscript, include_source: bool = True, context: Optional[dict] = None,
              duplicate_count: int = 1) -> dict:
    manual_tags = [{"id": tag.id, "name": tag.name, "category": tag.category,
                    "source": "manual", "color": tag.color} for tag in record.tags]
    meta = _json(record.meta_json, {})
    meta_tags = [str(tag) for tag in (meta.get("tags") or []) if str(tag).strip()]
    axes = _json(record.axes_json, [])
    has_vibrator = any(_is_vibrator_axis(axis) for axis in axes)
    compatibility = []
    if has_vibrator:
        compatibility.append(SYSTEM_VIBRATOR_TAG)
    if record.axis_count and record.axis_count > 1:
        compatibility.append(SYSTEM_MULTI_AXIS_TAG)
    result = {c.name: getattr(record, c.name) for c in record.__table__.columns
              if c.name not in ("waveform_json", "heatmap_json", "meta_json", "axes_json")}
    result["axes"] = axes
    result["heatmap"] = _json(record.heatmap_json, {})
    result["waveform"] = _json(record.waveform_json, [])
    result["metadata"] = meta
    result["meta_tags"] = meta_tags
    result["manual_tags"] = manual_tags
    result["compatibility_tags"] = compatibility
    result["tags"] = manual_tags + [{"name": name, "source": "system"} for name in compatibility]
    source = None
    if include_source and record.source_image is not None:
        image = record.source_image
        extra = (context or {}).get(image.id) or {}
        source = {"id": image.id, "filename": image.filename, "file_path": image.file_path,
                  "is_video": bool(image.is_video), "duration": image.duration,
                  "gallery_id": image.gallery_id, "thumb_path": image.thumb_path,
                  "thumb_url": f"/thumbs/{os.path.basename(image.thumb_path)}" if image.thumb_path else None,
                  "gallery_name": extra.get("gallery_name"), "creators": extra.get("creators") or [],
                  "is_active": files.same_path(image.funscript_path, record.path)}
    result["source_image"] = source
    result["source_video"] = source
    result["source_image_id"] = record.source_image_id
    result["favorite"] = bool(record.is_favorite)
    result["active_time"] = round(float(record.active_ratio or 0.0) * 100.0, 3)
    result["vibrator_compatible"] = bool(has_vibrator and record.health_status == "healthy")
    result["multi_axis"] = bool(record.axis_count and record.axis_count > 1 and record.health_status == "healthy")
    result["axis_names"] = axes
    result["intensity_label"] = intensity_label(record.intensity)
    result["focus_label"] = focus_label(record.high_focus, record.low_focus)
    result["range_label"] = range_label(record.stroke_depth)
    result["in_repository"] = _in_repository(record.path)
    result["duplicate_count"] = duplicate_count
    result["health"] = {"healthy": "Ready", "missing": "Missing file", "invalid": "Needs review"}.get(record.health_status, "Needs review")
    if source and source.get("duration") and record.duration:
        result["coverage"] = round(min(100.0, float(record.duration) / float(source["duration"]) * 100.0), 2)
    else:
        result["coverage"] = None
    return result


def _in_repository(path: str) -> bool:
    root = repository_root()
    if not root:
        return False
    return files.key(path).startswith(files.key(root).rstrip("\\/") + os.sep)


def serialize_many(db: Session, records: list[Funscript]) -> list[dict]:
    context = _source_context(db, [record.source_image for record in records])
    hashes = [record.content_hash for record in records if record.content_hash and record.health_status == "healthy"]
    counts: dict[str, int] = {}
    if hashes:
        for content_hash, count in (db.query(Funscript.content_hash, func.count(Funscript.id))
                                    .filter(Funscript.health_status == "healthy")
                                    .group_by(Funscript.content_hash).having(func.count(Funscript.id) > 1).all()):
            counts[content_hash] = count
    return [serialize(record, context=context,
                      duplicate_count=counts.get(record.content_hash, 1) if record.health_status == "healthy" else 1)
            for record in records]


def payload(record: Funscript) -> dict:
    if not os.path.isfile(record.path):
        raise FileNotFoundError(record.path)
    axes, main = collect_axes(record.path)
    if not axes:
        raise ValueError("No usable actions")
    actions = axes.get("L0") or next(iter(axes.values()))
    return {"id": record.id, "path": record.path, "name": record.name,
            "duration": (actions[-1]["at"] / 1000.0) if actions else record.duration,
            "axes": axes, "actions": actions,
            "heatmap": heatmap(actions, PLAYER_HEATMAP_BUCKETS),
            "axis_count": len(axes), "compatibility_tags":
            (([SYSTEM_VIBRATOR_TAG] if any(_is_vibrator_axis(axis) for axis in axes) else []) +
             ([SYSTEM_MULTI_AXIS_TAG] if len(axes) > 1 else [])),
            "source_image_id": record.source_image_id}


# ── Video suggestions for linking ─────────────────────────────────────────────

_NORMALISE = re.compile(r"[^a-z0-9]+")


def _normalised(name: str) -> str:
    return _NORMALISE.sub(" ", name.lower()).strip()


def _video_row(image: Image, context: dict, score: Optional[float] = None) -> dict:
    extra = context.get(image.id) or {}
    return {"id": image.id, "filename": image.filename, "gallery_id": image.gallery_id,
            "gallery_name": extra.get("gallery_name"), "creators": extra.get("creators") or [],
            "duration": image.duration,
            "thumb_url": f"/thumbs/{os.path.basename(image.thumb_path)}" if image.thumb_path else None,
            "has_script": bool(image.funscript_path), "score": score}


def suggest_videos(db: Session, record: Funscript, query: Optional[str] = None, limit: int = 12) -> list[dict]:
    """Videos to link a script to: a text search, or name similarity against
    the script's filename, metadata title and video URL."""
    videos = db.query(Image).filter(Image.is_video == True)  # noqa: E712
    if query and query.strip():
        needle = f"%{query.strip()}%"
        rows = (videos.outerjoin(Gallery, Gallery.id == Image.gallery_id)
                .filter((Image.filename.ilike(needle)) | (Gallery.name.ilike(needle)))
                .order_by(Image.filename).limit(limit * 3).all())
        context = _source_context(db, rows)
        return [_video_row(row, context) for row in rows[:limit * 3]]
    meta = _json(record.meta_json, {})
    needles = [_normalised(files.script_stem(record.name))]
    if record.title:
        needles.append(_normalised(record.title))
    if meta.get("video_url"):
        needles.append(_normalised(os.path.splitext(os.path.basename(str(meta["video_url"]).split("?")[0]))[0]))
    needles = [needle for needle in needles if needle]
    if not needles:
        return []
    scored = []
    by_id = {}
    for image_id, name in _video_names(db):
        best = 0.0
        for needle in needles:
            matcher = difflib.SequenceMatcher(None, needle, name)
            if matcher.real_quick_ratio() < 0.45 or matcher.quick_ratio() < 0.45:
                continue
            best = max(best, matcher.ratio())
            if needle in name or name in needle:
                best = max(best, 0.9)
        if best >= 0.55:
            scored.append((best, image_id, name))
    scored.sort(key=lambda item: (-item[0], item[2]))
    scored = scored[:limit]
    if scored:
        by_id = {row.id: row for row in db.query(Image).filter(Image.id.in_([item[1] for item in scored])).all()}
    top = [by_id[item[1]] for item in scored if item[1] in by_id]
    context = _source_context(db, top)
    return [_video_row(by_id[image_id], context, round(score, 3)) for score, image_id, _name in scored if image_id in by_id]


_VIDEO_NAME_CACHE: dict[str, Any] = {"key": None, "rows": []}


def _video_names(db: Session) -> list[tuple[int, str]]:
    """Normalised video names, cached until the video set changes."""
    cache_key = db.query(func.count(Image.id), func.max(Image.id)).filter(Image.is_video == True).one()  # noqa: E712
    if _VIDEO_NAME_CACHE["key"] != tuple(cache_key):
        rows = []
        for image_id, filename in db.query(Image.id, Image.filename).filter(Image.is_video == True).all():  # noqa: E712
            name = _normalised(os.path.splitext(filename or "")[0])
            if name:
                rows.append((image_id, name))
        _VIDEO_NAME_CACHE.update(key=tuple(cache_key), rows=rows)
    return _VIDEO_NAME_CACHE["rows"]


# ── Tags / playlists ──────────────────────────────────────────────────────────

def ensure_tag(db: Session, script: Funscript, name: str) -> Tag:
    normalized = name.strip()
    if not normalized:
        raise ValueError("Tag name cannot be empty")
    tag = db.query(Tag).filter(func.lower(Tag.name) == normalized.lower()).first()
    if tag is None:
        tag = Tag(name=normalized, category="funscript", source="manual")
        db.add(tag)
        db.flush()
    if tag not in script.tags:
        script.tags.append(tag)
    return tag


def remove_tag(db: Session, script: Funscript, tag_id: int) -> bool:
    tag = db.query(Tag).filter(Tag.id == tag_id).first()
    if not tag or tag not in script.tags:
        return False
    script.tags.remove(tag)
    return True


def playlist_dict(playlist: FunscriptPlaylist, db: Optional[Session] = None) -> dict:
    scripts = [entry.funscript for entry in playlist.entries]
    rows = serialize_many(db, scripts) if db is not None else [serialize(script) for script in scripts]
    return {"id": playlist.id, "name": playlist.name, "description": playlist.description,
            "created_at": playlist.created_at, "updated_at": playlist.updated_at,
            "script_count": len(playlist.entries), "scripts": rows}
