"""Filesystem rules for funscripts that travel with videos.

One video can own several script files in its own folder:

* the bare main track      ``clip.funscript``
* its axis tracks          ``clip.roll.funscript``, ``clip.twist.funscript`` …
* named variants           ``clip.soft.funscript``, ``clip (Master).funscript``
  together with their own axis tracks (``clip.soft.roll.funscript``).

Scripts outside the video's folder (the central script repository) are never
moved or deleted by media operations; a video simply links to them by their
absolute path.  Every move/rename/merge path uses these helpers so the rules
stay identical everywhere.
"""
from __future__ import annotations

import os
from typing import Callable, Iterable, Optional

SCRIPT_EXT = ".funscript"
VIDEO_EXTENSIONS = {".mp4", ".mkv", ".webm", ".avi", ".mov", ".m4v", ".wmv"}
# Multi-axis sibling suffixes (MultiFunPlayer / OFS convention).
AXIS_SUFFIXES = {"surge": "L1", "sway": "L2", "twist": "R0", "roll": "R1", "pitch": "R2"}
# A variant name continues the video's base name after one of these.
_SEPARATORS = {".", " ", "-", "_", "(", "["}


def key(path: Optional[str]) -> str:
    """Case/separator-insensitive identity for a Windows path."""
    return os.path.normcase(os.path.abspath(path)) if path else ""


def same_path(left: Optional[str], right: Optional[str]) -> bool:
    return bool(left and right) and key(left) == key(right)


def is_script_name(name: str) -> bool:
    return name.lower().endswith(SCRIPT_EXT)


def script_stem(path_or_name: str) -> str:
    name = os.path.basename(path_or_name)
    return name[:-len(SCRIPT_EXT)] if is_script_name(name) else os.path.splitext(name)[0]


def axis_suffix(stem: str) -> Optional[str]:
    """The axis word a stem ends with (``clip.roll`` → ``roll``), if any."""
    lower = stem.lower()
    for suffix in AXIS_SUFFIXES:
        if lower.endswith("." + suffix):
            return suffix
    return None


def is_axis_file(path: str) -> bool:
    return axis_suffix(script_stem(path)) is not None


def is_beside(script_path: Optional[str], video_path: Optional[str]) -> bool:
    """True when the script sits in the same folder as the video."""
    if not script_path or not video_path:
        return False
    return key(os.path.dirname(script_path)) == key(os.path.dirname(video_path))


def _continues(stem_lower: str, base_lower: str) -> bool:
    if stem_lower == base_lower:
        return True
    return (len(stem_lower) > len(base_lower)
            and stem_lower.startswith(base_lower)
            and stem_lower[len(base_lower)] in _SEPARATORS)


def _listing(folder: str) -> list[str]:
    try:
        return os.listdir(folder)
    except OSError:
        return []


def scripts_for_video(video_path: Optional[str], listing: Optional[Iterable[str]] = None) -> list[str]:
    """Every script file beside ``video_path`` that belongs to it.

    When another video in the same folder has a longer matching name
    (``clip extended.mp4`` next to ``clip.mp4``), the script belongs to that
    longer name instead, so neighbours never steal each other's scripts.
    """
    if not video_path:
        return []
    folder = os.path.dirname(video_path)
    names = list(listing) if listing is not None else _listing(folder)
    base = os.path.splitext(os.path.basename(video_path))[0].lower()
    video_bases = [os.path.splitext(name)[0].lower() for name in names
                   if os.path.splitext(name)[1].lower() in VIDEO_EXTENSIONS]
    owned = []
    for name in names:
        if not is_script_name(name):
            continue
        stem = script_stem(name).lower()
        if not _continues(stem, base):
            continue
        if any(len(other) > len(base) and _continues(stem, other) for other in video_bases):
            continue
        owned.append(os.path.join(folder, name))
    return sorted(owned, key=lambda path: os.path.basename(path).lower())


def main_scripts(paths: Iterable[str]) -> list[str]:
    """Drop axis tracks whose main script is in the same set."""
    paths = list(paths)
    present = {key(path) for path in paths}
    result = []
    for path in paths:
        suffix = axis_suffix(script_stem(path))
        if suffix:
            stem = script_stem(path)
            main = os.path.join(os.path.dirname(path), stem[:-(len(suffix) + 1)] + SCRIPT_EXT)
            if key(main) in present:
                continue
        result.append(path)
    return result


def find_sidecar(video_path: Optional[str], listing: Optional[Iterable[str]] = None) -> Optional[str]:
    """The script a newly found video should link to: the bare main first,
    otherwise its first named variant.  A lone axis track never qualifies."""
    if not video_path:
        return None
    exact = os.path.splitext(video_path)[0] + SCRIPT_EXT
    names = list(listing) if listing is not None else None
    if names is None:
        if os.path.isfile(exact):
            return exact
    elif any(name.lower() == os.path.basename(exact).lower() for name in names):
        return os.path.join(os.path.dirname(video_path),
                            next(name for name in names if name.lower() == os.path.basename(exact).lower()))
    for path in main_scripts(scripts_for_video(video_path, names)):
        if not is_axis_file(path):
            return path
    return None


def variant_label(script_path: str, video_path: Optional[str]) -> str:
    """Short human label: ``Main`` for the bare script, otherwise the part of
    the name after the video's base (``soft``, ``Master``), or the filename for
    scripts that live elsewhere."""
    stem = script_stem(script_path)
    if video_path and is_beside(script_path, video_path):
        base = os.path.splitext(os.path.basename(video_path))[0]
        if stem.lower() == base.lower():
            return "Main"
        if _continues(stem.lower(), base.lower()):
            rest = stem[len(base):].strip(" .-_")
            if rest.startswith("(") and rest.endswith(")") or rest.startswith("[") and rest.endswith("]"):
                rest = rest[1:-1].strip()
            return rest or stem
    return stem


def relink_after_move(old_link: Optional[str], old_video_path: Optional[str],
                      new_video_path: str) -> Optional[str]:
    """Where a video's script link should point after the video changed path.

    A link to a script outside the old folder (the repository) is kept while
    that file exists.  A sidecar link follows the video: the same variant name
    in the new folder wins, then the new folder's own sidecar.  Nothing is
    ever silently replaced by ``None`` while a working script is still linked.
    """
    if old_link and os.path.isfile(old_link) and not (old_video_path and is_beside(old_link, old_video_path)):
        return old_link
    if old_link and old_video_path:
        old_base = os.path.splitext(os.path.basename(old_video_path))[0]
        old_name = os.path.basename(old_link)
        if old_name.lower().startswith(old_base.lower()):
            new_base = os.path.splitext(os.path.basename(new_video_path))[0]
            candidate = os.path.join(os.path.dirname(new_video_path), new_base + old_name[len(old_base):])
            if os.path.isfile(candidate):
                return candidate
    sidecar = find_sidecar(new_video_path)
    if sidecar:
        return sidecar
    if old_link and os.path.isfile(old_link):
        return old_link
    return None


def move_bundle(
    video_src: str,
    video_dst: str,
    linked_path: Optional[str],
    move_file: Callable[[str, str], None],
    *,
    on_collision: Optional[Callable[[str], bool]] = None,
    reserved: Optional[set] = None,
) -> tuple[Optional[str], list[tuple[str, str]]]:
    """Move the scripts beside ``video_src`` so they stay beside ``video_dst``.

    Call after (or before) moving the video itself; ownership is decided from
    the source folder's listing.  Each script keeps its suffix relative to the
    video's new name.  A destination that already exists is left alone unless
    ``on_collision`` clears it and returns True; that script then stays where
    it is and remains linked by its absolute path.  Repository scripts never
    move.  Returns ``(new_link, moved_pairs)``.
    """
    old_base = os.path.splitext(os.path.basename(video_src))[0]
    new_base = os.path.splitext(os.path.basename(video_dst))[0]
    dest_dir = os.path.dirname(video_dst)
    new_link = linked_path
    moved: list[tuple[str, str]] = []
    for source in scripts_for_video(video_src):
        name = os.path.basename(source)
        destination = os.path.join(dest_dir, new_base + name[len(old_base):])
        if same_path(source, destination):
            continue
        blocked = os.path.lexists(destination) or (reserved is not None and key(destination) in reserved)
        if blocked and not (on_collision and on_collision(destination)):
            continue
        move_file(source, destination)
        moved.append((source, destination))
        if reserved is not None:
            reserved.add(key(destination))
        if linked_path and same_path(source, linked_path):
            new_link = destination
    if new_link and not os.path.isfile(new_link):
        new_link = None
    return new_link, moved
