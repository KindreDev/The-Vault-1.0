import os
import re
import sys
import json
import stat
import hashlib
import subprocess
from datetime import datetime
from pathlib import Path
from typing import Optional
from sqlalchemy.orm import Session
from PIL import Image as PILImage, ImageStat

from models import Gallery, Image, LibraryRoot, Tag, TagSource, Creator
from database import CONFIG_FILE, DATA_DIR
import services.gamification as gami
from services.gallery_deletion import delete_gallery_record, detach_image_references
from services.media_provenance import apply_generation_provenance_tag
from services.funscript_files import find_sidecar, relink_after_move
from services.funscripts import repath as repath_script, repath_prefix as repath_script_prefix

def _natural_sort_key(s: str):
    """Windows-style natural sort: F1, F2 ... F9, F10, F11."""
    return [int(c) if c.isdigit() else c.lower() for c in re.split(r'(\d+)', s or '')]

try:
    # Lets PIL open .heic/.heif (iPhone photos). Browsers can't display them,
    # so /images/{id}/file converts to a cached JPEG when serving.
    from pillow_heif import register_heif_opener
    register_heif_opener()
except Exception:
    pass

IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".jfif", ".png", ".gif", ".webp", ".bmp", ".tiff", ".avif", ".heic", ".heif"}
VIDEO_EXTENSIONS = {".mp4", ".mkv", ".webm", ".avi", ".mov", ".m4v", ".wmv"}

_HOUSEKEEPING_DIRS = {"@eadir", "$recycle.bin", "system volume information"}


def ignore_hidden_media_enabled() -> bool:
    """Hidden/system media is excluded by default, but collectors may opt in."""
    try:
        if os.path.isfile(CONFIG_FILE):
            with open(CONFIG_FILE, "r", encoding="utf-8") as handle:
                return json.load(handle).get("ignore_hidden_media", True) is not False
    except Exception:
        pass
    return True


def should_ignore_scan_path(path: str) -> bool:
    """Return whether a file/folder is hidden metadata rather than library media.

    Dot-prefixed paths cover macOS/Linux and many cross-platform tools. Windows
    Hidden/System attributes catch cache folders whose names look ordinary.
    """
    name = os.path.basename(os.path.normpath(path))
    if name.startswith(".") or name.casefold() in _HOUSEKEEPING_DIRS:
        return True
    try:
        attrs = getattr(os.stat(path, follow_symlinks=False), "st_file_attributes", 0)
        hidden = getattr(stat, "FILE_ATTRIBUTE_HIDDEN", 0x2)
        system = getattr(stat, "FILE_ATTRIBUTE_SYSTEM", 0x4)
        return bool(attrs & (hidden | system))
    except OSError:
        return False


def has_unstorable_name(name: str) -> bool:
    """True when a disk name holds an unpaired UTF-16 surrogate character.

    NTFS allows these broken names, but they cannot be encoded as UTF-8, so
    SQLite and the thumbnail hash would crash the whole scan on them.
    """
    try:
        name.encode("utf-8")
        return False
    except UnicodeEncodeError:
        return True


def _printable(path: str) -> str:
    return path.encode("utf-8", "backslashreplace").decode("utf-8")


def _drop_unstorable(dirpath: str, names: list[str]) -> list[str]:
    kept = []
    for name in names:
        if has_unstorable_name(name):
            _scan_state["unreadable_paths"] = _scan_state.get("unreadable_paths", 0) + 1
            _log(f"Skipped unreadable name (rename it to include it): {_printable(os.path.join(dirpath, name))}")
        else:
            kept.append(name)
    return kept


def filter_hidden_walk_entries(
    dirpath: str,
    dirnames: list[str],
    filenames: list[str],
    *,
    enabled: bool,
) -> tuple[list[str], int]:
    """Prune ignored directories in-place and return visible files + skip count.

    Names that can't be stored (broken surrogates) are always dropped.
    """
    dirnames[:] = _drop_unstorable(dirpath, dirnames)
    filenames = _drop_unstorable(dirpath, filenames)
    if not enabled:
        return filenames, 0
    kept_dirs = [name for name in dirnames if not should_ignore_scan_path(os.path.join(dirpath, name))]
    ignored = len(dirnames) - len(kept_dirs)
    dirnames[:] = kept_dirs
    visible_files = [
        name for name in filenames
        if not should_ignore_scan_path(os.path.join(dirpath, name))
    ]
    ignored += len(filenames) - len(visible_files)
    return visible_files, ignored

# DETACHED_PROCESS (0x8) — no console allocated at all, so no conhost.exe is created.
# CREATE_NO_WINDOW (0x8000000) still allocates an invisible console and spawns conhost.
# For ffmpeg calls that only use pipes we never need a console, so DETACHED is cleaner.
_NO_WINDOW = 0x00000008 if sys.platform == "win32" else 0

# Thumbnails go to the writable data directory (AppData when frozen, backend/ in dev)
THUMB_DIR = os.path.join(DATA_DIR, "thumbs")


def _get_ffmpeg_exe() -> str:
    """
    Returns the path to the ffmpeg executable.
    When running as a frozen PyInstaller bundle, looks for the
    bundled copy first. Falls back to whatever is on PATH.
    """
    exe_name = 'ffmpeg.exe' if sys.platform == 'win32' else 'ffmpeg'
    if getattr(sys, 'frozen', False):
        bundled = os.path.join(sys._MEIPASS, exe_name)
        if os.path.isfile(bundled):
            return bundled
    return exe_name


THUMB_SIZE = (640, 640)

# Global scan state
_scan_state = {
    "running": False,
    "progress": 0,
    "total": 0,
    "current_path": None,
    "new_galleries": 0,
    "new_images": 0,
    "provenance_tagged": 0,
    "ignored_paths": 0,
    "message": "Idle",
    "cancelled": False,
}

_scan_log: list[str] = []
_MAX_LOG = 500


def get_scan_state() -> dict:
    return {k: v for k, v in _scan_state.items() if k != "cancelled"}


def _log(msg: str):
    _scan_log.append(msg)
    if len(_scan_log) > _MAX_LOG:
        _scan_log.pop(0)


def get_scan_log() -> list[str]:
    return list(_scan_log)


def cancel_scan():
    _scan_state["cancelled"] = True


def is_scan_cancelled() -> bool:
    """Return True if a cancellation has been requested."""
    return bool(_scan_state.get("cancelled"))


def set_scan_state(**kwargs):
    """Merge keyword arguments into the global scan state dict."""
    _scan_state.update(kwargs)


def make_thumb_path(file_path: str) -> str:
    h = hashlib.md5(file_path.encode()).hexdigest()
    return os.path.join(THUMB_DIR, f"{h}.jpg")


def generate_thumbnail(file_path: str, thumb_path: str) -> bool:
    try:
        os.makedirs(os.path.dirname(thumb_path), exist_ok=True)
        with PILImage.open(file_path) as img:
            img = img.convert("RGB")
            img.thumbnail(THUMB_SIZE, PILImage.LANCZOS)
            img.save(thumb_path, "JPEG", quality=85, optimize=True)
        return True
    except Exception:
        return False


def _detect_video_crop(file_path: str, ffmpeg: str) -> Optional[str]:
    """Detect baked-in black bars (letterbox/pillarbox) via ffmpeg cropdetect and
    return a 'crop=w:h:x:y' filter string, or None if nothing to crop / detection
    fails. Videos are encoded with bars in the actual pixels, so cover-cropping a
    square can't remove them — we must crop the content box first."""
    try:
        res = subprocess.run(
            [ffmpeg, "-ss", "5", "-i", file_path, "-vframes", "20",
             "-vf", "cropdetect=24:2:0", "-f", "null", "-"],
            stdin=subprocess.DEVNULL, capture_output=True, timeout=20,
            creationflags=_NO_WINDOW, text=True, errors="ignore",
        )
        crops = re.findall(r"crop=(\d+:\d+:\d+:\d+)", res.stderr or "")
        return f"crop={crops[-1]}" if crops else None
    except Exception:
        return None


# Seek points tried in order for a video cover. 5s skips most intros; the later
# ones rescue videos that open on a black screen or a long fade-in.
_COVER_SEEKS = ("5", "30", "90", "15")


def _frame_brightness(path: str) -> float:
    """Mean brightness (0-255) of a small copy of the image; 0 when unreadable."""
    try:
        with PILImage.open(path) as img:
            small = img.convert("L")
            small.thumbnail((64, 64))
            return ImageStat.Stat(small).mean[0]
    except Exception:
        return 0.0


def _grab_video_frame(ffmpeg: str, file_path: str, seek, vf: str, out_path: str) -> bool:
    cmd = [ffmpeg, "-y"]
    if seek is not None:
        cmd += ["-ss", seek]
    cmd += ["-i", file_path, "-vframes", "1", "-vf", vf, "-q:v", "3", out_path]
    try:
        if os.path.exists(out_path):
            os.remove(out_path)
        result = subprocess.run(cmd, stdin=subprocess.DEVNULL, capture_output=True,
                                timeout=30, creationflags=_NO_WINDOW)
    except subprocess.TimeoutExpired:
        return False
    # Seeking past the end exits 0 without writing a frame, so check the file.
    return result.returncode == 0 and os.path.exists(out_path) and os.path.getsize(out_path) > 0


def generate_video_thumbnail(file_path: str, thumb_path: str) -> bool:
    """Extract a representative frame from a video using FFmpeg, stripping any
    baked-in black bars first so card/gallery art fills the frame cleanly.
    A near-black frame (intro, fade-in) is replaced by a later one."""
    try:
        os.makedirs(os.path.dirname(thumb_path), exist_ok=True)
        ffmpeg = _get_ffmpeg_exe()
        # Auto-crop letterbox/pillarbox bars, then cover-crop to a 640² square.
        crop = _detect_video_crop(file_path, ffmpeg)
        cover = "scale=640:640:force_original_aspect_ratio=increase,crop=640:640"
        vf = f"{crop},{cover}" if crop else cover
        trial = thumb_path + ".try.jpg"
        best_light = -1.0
        # The final no-seek grab covers videos shorter than every seek point.
        for seek in (*_COVER_SEEKS, None):
            if not _grab_video_frame(ffmpeg, file_path, seek, vf, trial):
                continue
            light = _frame_brightness(trial)
            if light > best_light:
                os.replace(trial, thumb_path)
                best_light = light
            if best_light >= 18:   # visibly not a black screen
                break
        if os.path.exists(trial):
            os.remove(trial)
        return best_light >= 0 and os.path.exists(thumb_path)
    except (subprocess.TimeoutExpired, FileNotFoundError, Exception):
        return False


def generate_video_preview(file_path: str, out_path: str, duration: Optional[float] = None) -> bool:
    """Build a short looping animated WebP for video-backed cards: ~2s each from
    near the start, the middle, and the end, concatenated. Bars auto-cropped.
    Animated WebP plays in an <img> like a GIF but is far smaller/sharper.
    Returns True on success. out_path should end in .webp."""
    try:
        os.makedirs(os.path.dirname(out_path), exist_ok=True)
        ffmpeg = _get_ffmpeg_exe()
        crop = _detect_video_crop(file_path, ffmpeg)
        cropf = (crop + ",") if crop else ""
        clip = 2.0
        if duration and duration >= 6:
            stamps = [duration * 0.15, duration * 0.50, duration * 0.82]
        else:
            stamps = [0.0]
            if duration:
                clip = max(1.0, min(duration, 3.0))
        inputs = []
        for t in stamps:
            inputs += ["-ss", f"{t:.2f}", "-t", f"{clip:.2f}", "-i", file_path]
        n = len(stamps)
        sq = ("scale=460:460:force_original_aspect_ratio=increase,crop=460:460")
        if n > 1:
            parts = "".join(
                f"[{i}:v]{cropf}{sq},fps=12,setpts=PTS-STARTPTS[v{i}];" for i in range(n)
            )
            vf = parts + "".join(f"[v{i}]" for i in range(n)) + f"concat=n={n}:v=1[out]"
        else:
            vf = f"[0:v]{cropf}{sq},fps=12[out]"
        cmd = [
            ffmpeg, "-y", *inputs,
            "-filter_complex", vf, "-map", "[out]",
            "-an", "-loop", "0", "-vcodec", "libwebp",
            "-lossless", "0", "-quality", "68", "-compression_level", "5",
            out_path,
        ]
        res = subprocess.run(cmd, stdin=subprocess.DEVNULL, capture_output=True,
                             timeout=120, creationflags=_NO_WINDOW)
        return res.returncode == 0 and os.path.exists(out_path)
    except (subprocess.TimeoutExpired, FileNotFoundError, Exception):
        return False


def extract_video_frame(video_path: str, timestamp: float, dest_path: str) -> bool:
    """Extract a single full-resolution frame from a video at the given timestamp (seconds)."""
    try:
        os.makedirs(os.path.dirname(dest_path), exist_ok=True)
        ffmpeg = _get_ffmpeg_exe()
        result = subprocess.run(
            [
                ffmpeg, "-y",
                "-ss", f"{max(0.0, timestamp):.3f}",
                "-i", video_path,
                "-vframes", "1",
                "-q:v", "2",
                dest_path,
            ],
            stdin=subprocess.DEVNULL,
            capture_output=True,
            timeout=30,
            creationflags=_NO_WINDOW,
        )
        return result.returncode == 0 and os.path.exists(dest_path)
    except (subprocess.TimeoutExpired, FileNotFoundError, Exception):
        return False


def extract_video_clip_webp(video_path: str, timestamp: float, dest_path: str,
                            duration: float = 3.0, width: int = 720, fps: int = 12) -> bool:
    """Extract a short looping animated WebP clip from a video, for use as an animated avatar."""
    try:
        os.makedirs(os.path.dirname(dest_path), exist_ok=True)
        ffmpeg = _get_ffmpeg_exe()
        result = subprocess.run(
            [
                ffmpeg, "-y",
                "-ss", f"{max(0.0, timestamp):.3f}",
                "-t", f"{duration:.1f}",
                "-i", video_path,
                "-vf", f"fps={fps},scale={width}:-2:flags=lanczos",
                "-an",
                "-c:v", "libwebp",
                "-lossless", "0",
                "-q:v", "80",
                "-loop", "0",
                dest_path,
            ],
            stdin=subprocess.DEVNULL,
            capture_output=True,
            timeout=90,
            creationflags=_NO_WINDOW,
        )
        return result.returncode == 0 and os.path.exists(dest_path)
    except (subprocess.TimeoutExpired, FileNotFoundError, Exception):
        return False


def get_image_dimensions(file_path: str) -> tuple[Optional[int], Optional[int]]:
    try:
        with PILImage.open(file_path) as img:
            return img.width, img.height
    except Exception:
        return None, None


def read_image_header(file_path: str) -> tuple[Optional[int], Optional[int], str, str]:
    """Width, height and the camera make/model from EXIF, in one file open.

    Make/model come back as "" when the file has no camera data (many creators
    strip it), so callers can tell "checked, nothing there" from "never read".
    """
    try:
        with PILImage.open(file_path) as img:
            width, height = img.width, img.height
            try:
                exif = img.getexif()
                make = str(exif.get(271) or "").strip("\x00 ").strip()
                model = str(exif.get(272) or "").strip("\x00 ").strip()
            except Exception:
                make, model = "", ""
            return width, height, make[:80], model[:120]
    except Exception:
        return None, None, "", ""


def file_landed_at(file_path: str) -> Optional[datetime]:
    """When the file landed on this drive (Windows creation time)."""
    try:
        return datetime.fromtimestamp(os.stat(file_path).st_ctime)
    except OSError:
        return None


_MONTH_MAP = {
    'january': 1, 'jan': 1, 'february': 2, 'feb': 2, 'march': 3, 'mar': 3,
    'april': 4, 'apr': 4, 'may': 5, 'june': 6, 'jun': 6, 'july': 7, 'jul': 7,
    'august': 8, 'aug': 8, 'september': 9, 'sep': 9, 'sept': 9,
    'october': 10, 'oct': 10, 'november': 11, 'nov': 11, 'december': 12, 'dec': 12,
}


def _parse_period_name(name: str):
    """Try to extract (month, year) from a single folder/file name string."""
    s = name.lower()
    # "february 2026" / "2026 february"
    for mn, mv in _MONTH_MAP.items():
        m = re.search(rf'\b{mn}\s+(\d{{2,4}})\b', s)
        if m:
            y = int(m.group(1)); y = y + 2000 if y < 100 else y
            if 2000 <= y <= 2100: return mv, y
        m = re.search(rf'\b(\d{{2,4}})\s+{mn}\b', s)
        if m:
            y = int(m.group(1)); y = y + 2000 if y < 100 else y
            if 2000 <= y <= 2100: return mv, y
    # Full dates first. Otherwise the MM-YY rule below reads the month and
    # day of "2022-06-29" or "07-29-2025" as June/July 2029.
    # "2022-06-29" / "2022.06.29" / "2022_06_29" (YYYY-MM-DD)
    m = re.search(r'(?<!\d)(20\d{2})[-/._](0?[1-9]|1[0-2])[-/._](0?[1-9]|[12]\d|3[01])(?!\d)', s)
    if m:
        return int(m.group(2)), int(m.group(1))
    # "07-29-2025" (MM-DD-YYYY) or "29-07-2025" (DD-MM-YYYY, when the first
    # number can't be a month)
    m = re.search(r'(?<!\d)(\d{1,2})[-/._](\d{1,2})[-/._](20\d{2})(?!\d)', s)
    if m:
        a, b, y = int(m.group(1)), int(m.group(2)), int(m.group(3))
        if 1 <= a <= 12:
            return a, y
        if 1 <= b <= 12:
            return b, y
    # "02-2026" / "2026-02"
    m = re.search(r'(?<![\d/-])(0?[1-9]|1[0-2])[-/](20\d{2})(?![\d])', s)
    if m:
        return int(m.group(1)), int(m.group(2))
    m = re.search(r'(?<![\d])(20\d{2})[-/](0?[1-9]|1[0-2])(?![\d])', s)
    if m:
        return int(m.group(2)), int(m.group(1))
    # "02-26" / "02/26" (MM-YY), only when it isn't part of a longer date
    m = re.search(r'(?<![\d/.-])(0?[1-9]|1[0-2])[-/](2\d)(?![\d]|[/.-]\d)', s)
    # A future year means it was a month-day ("08-27" = Aug 27th), not MM-YY.
    if m and 2000 + int(m.group(2)) <= datetime.now().year:
        return int(m.group(1)), 2000 + int(m.group(2))
    return None


def period_from_folder_names(dirpath: str, root_path: Optional[str] = None) -> Optional[tuple]:
    """(month, year) from the closest dated folder name, or None.

    Walks from the gallery folder up through every parent, stopping before the
    library root (or at the drive root when the library root is unknown), so a
    date several folders above the pictures still counts.
    """
    stop = os.path.normcase(os.path.normpath(root_path)) if root_path else None
    path = os.path.normpath(dirpath)
    # A closer parent folder named only a month ("🖤February🖤") under a dated
    # one ("March 2024") means that month, with the year taken from above. The
    # gallery's own folder never counts that way: a set can be called "April".
    month_only = None
    is_gallery_folder = True
    while True:
        if stop and os.path.normcase(path) == stop:
            return None
        name = os.path.basename(path)
        result = _parse_period_name(name)
        if result:
            if month_only is None:
                return result
            month, year = result
            # "December" under "January 2024" is the December before it.
            return month_only, (year - 1 if month_only > month + 6 else year)
        if month_only is None and not is_gallery_folder:
            letters = re.sub(r"[^a-z]", "", name.lower())
            month_only = _MONTH_MAP.get(letters)
        is_gallery_folder = False
        parent = os.path.dirname(path)
        if parent == path:
            return None
        path = parent


def detect_period_from_path(dirpath: str, file_paths: list, root_path: Optional[str] = None) -> tuple:
    """
    Return (month, year) for the gallery period, or (None, None).

    Priority:
    1. The closest dated folder name, from the gallery folder up to the library root
    2. File last-modified date minus 1 month (creators publish next month's content)
    """
    result = period_from_folder_names(dirpath, root_path)
    if result:
        return result

    # Fallback: latest file mtime, subtract 1 month
    mtimes = []
    for fp in file_paths:
        try:
            mtimes.append(os.path.getmtime(fp))
        except OSError:
            pass
    if mtimes:
        dt = datetime.fromtimestamp(max(mtimes))
        month = dt.month - 1 or 12
        year  = dt.year if dt.month > 1 else dt.year - 1
        return month, year

    return None, None


def _get_or_create_video_tag(db: Session) -> Tag:
    """Return the 'video' tag, creating it if needed."""
    tag = db.query(Tag).filter(Tag.name == "video").first()
    if not tag:
        tag = Tag(name="video", category="type", source=TagSource.manual)
        db.add(tag)
        db.flush()
    return tag


def _get_or_create_funscripted_tag(db: Session) -> Tag:
    """Return the 'funscripted' tag, creating it if needed."""
    tag = db.query(Tag).filter(Tag.name == "funscripted").first()
    if not tag:
        tag = Tag(name="funscripted", category="type", source=TagSource.manual)
        db.add(tag)
        db.flush()
    return tag


def match_funscript_library(db: Session, library_path: str):
    """
    Scan a central funscript folder and link each .funscript to a video that
    shares its base filename. Videos that already have a working funscript are
    left untouched. One folder of scripts → matched against the whole library.
    """
    global _scan_state

    if _scan_state["running"]:
        _log("A scan is already running — funscript match aborted.")
        return

    set_scan_state(
        running=True, progress=0, total=0, current_path=None,
        new_galleries=0, new_images=0, cancelled=False,
        message="Indexing funscript library…",
    )
    _log(f"Funscript match started: {library_path}")

    matched = 0
    try:
        if not library_path or not os.path.isdir(library_path):
            set_scan_state(message="Funscript library folder not found.")
            _log(f"Folder does not exist: {library_path}")
            return

        # Unambiguous basename matches only: a name shared by several
        # scriptless videos (01.mp4 …) is reported, never guessed.
        from services.funscripts import link_image, plan_repository_matches
        matches, ambiguous = plan_repository_matches(db, library_path)
        set_scan_state(total=len(matches), message=f"Linking {len(matches)} script(s)…")
        for idx, (vid, script) in enumerate(matches):
            if is_scan_cancelled():
                set_scan_state(message="Funscript match cancelled.")
                break
            set_scan_state(progress=idx + 1, current_path=vid.file_path)
            link_image(db, vid, script)
            matched += 1
            _log(f"Matched: {os.path.basename(vid.file_path)} → {os.path.basename(script)}")
        for name in ambiguous:
            _log(f"Ambiguous: {name} matches several videos with the same name — link it from the Funscripts page")

        # Unlinked repository scripts belong in the script library too; before
        # this only the Funscripts page's Analyze button added them.
        if not is_scan_cancelled():
            from services.funscripts import _repository_paths, reindex
            set_scan_state(message="Indexing repository scripts…")
            reindex(db, sorted(_repository_paths(library_path)), commit=False)

        db.commit()
        if not is_scan_cancelled():
            set_scan_state(message=f"Done — {matched} video(s) matched to funscripts.")
            _log(f"Funscript match complete: {matched} matched.")
    except Exception as e:
        db.rollback()
        set_scan_state(message=f"Funscript match failed: {e}")
        _log(f"Error during funscript match: {e}")
    finally:
        set_scan_state(running=False, current_path=None)
        db.close()


def _path_is_within(path: str, root_path: str) -> bool:
    try:
        return os.path.commonpath([
            os.path.normcase(os.path.abspath(path)),
            os.path.normcase(os.path.abspath(root_path)),
        ]) == os.path.normcase(os.path.abspath(root_path))
    except (OSError, ValueError):
        return False


def gallery_folder_present(path: str, ignore_hidden: Optional[bool] = None) -> bool:
    """True when a gallery folder exists AND still holds media the scanner indexes.

    A folder emptied by a merge or move often survives because Windows leaves a
    hidden Thumbs.db behind. The scanner skips media-less folders, so without
    this check such a gallery would stay visible forever with dead files.
    Unreadable folders count as present so a permissions hiccup never hides one.
    """
    if not path or not os.path.isdir(path):
        return False
    if ignore_hidden is None:
        ignore_hidden = ignore_hidden_media_enabled()
    media_exts = IMAGE_EXTENSIONS | VIDEO_EXTENSIONS
    try:
        with os.scandir(path) as entries:
            for entry in entries:
                if os.path.splitext(entry.name)[1].lower() not in media_exts:
                    continue
                if not entry.is_file():
                    continue
                if ignore_hidden and should_ignore_scan_path(entry.path):
                    continue
                return True
    except OSError:
        return True
    return False


def _gallery_present(db: Session, gallery, ignore_hidden: bool) -> bool:
    """gallery_folder_present, plus: an existing folder whose gallery has no
    files yet (a gallery just created in the app) is present, not missing.
    It has no stale file rows, so there is nothing dead to clean up."""
    if gallery_folder_present(gallery.folder_path, ignore_hidden):
        return True
    return (os.path.isdir(gallery.folder_path)
            and not db.query(Image.id).filter(Image.gallery_id == gallery.id).first())


def audit_gallery_availability(db: Session, roots=None) -> dict:
    """Repair root ownership and mark missing galleries without unsafe deletion."""
    roots = roots or db.query(LibraryRoot).filter(LibraryRoot.enabled == True).all()  # noqa: E712
    online = [r for r in roots if r.path and os.path.isdir(r.path)]
    ignore_hidden = ignore_hidden_media_enabled()
    repaired = missing = restored = 0

    # Older folder-only imports can be rootless. Attach them to the deepest
    # configured containing root so offline-drive protection works thereafter.
    rootless = db.query(Gallery).filter(Gallery.library_root_id.is_(None)).all()
    for gallery in rootless:
        if not gallery.folder_path or gallery.folder_path.startswith("__"):
            continue
        matches = [r for r in online if _path_is_within(gallery.folder_path, r.path)]
        if matches:
            gallery.library_root_id = max(matches, key=lambda r: len(os.path.normpath(r.path))).id
            repaired += 1

    for root in roots:
        if root not in online:
            continue  # an unavailable root never makes its galleries "missing"
        for gallery in db.query(Gallery).filter(Gallery.library_root_id == root.id).all():
            if gallery.is_mix or not gallery.folder_path:
                continue
            exists = _gallery_present(db, gallery, ignore_hidden)
            if not exists and not gallery.is_missing:
                gallery.is_missing = True
                gallery.missing_since = datetime.utcnow()
                missing += 1
            elif exists and gallery.is_missing:
                gallery.is_missing = False
                gallery.missing_since = None
                restored += 1
    db.commit()
    return {"missing": missing, "restored": restored, "roots_repaired": repaired}


def reconcile_gallery_availability():
    """Startup-safe wrapper used without an existing request session."""
    from database import SessionLocal
    db = SessionLocal()
    try:
        return audit_gallery_availability(db)
    finally:
        db.close()


def missing_gallery_rows(db: Session) -> list[dict]:
    roots = {root.id: root for root in db.query(LibraryRoot).all()}
    rows = []
    for gallery in (db.query(Gallery).filter(Gallery.is_missing == True)  # noqa: E712
                    .order_by(Gallery.missing_since.desc(), Gallery.id.desc()).all()):
        root = roots.get(gallery.library_root_id)
        rows.append({
            "id": gallery.id,
            "name": gallery.name,
            "folder_path": gallery.folder_path,
            "image_count": gallery.image_count or 0,
            "missing_since": gallery.missing_since,
            "root_online": bool(root and root.path and os.path.isdir(root.path)),
        })
    return rows


def relink_missing_gallery(db: Session, gallery_id: int, new_path: str) -> Gallery:
    gallery = db.get(Gallery, gallery_id)
    if not gallery or not gallery.is_missing:
        raise ValueError("Missing gallery not found")
    new_path = os.path.abspath(os.path.normpath(new_path))
    old_folder_for_scripts = gallery.folder_path
    if not os.path.isdir(new_path):
        raise ValueError("Replacement folder does not exist")
    conflict = db.query(Gallery).filter(Gallery.folder_path == new_path, Gallery.id != gallery_id).first()
    if conflict:
        raise ValueError("That folder already belongs to another gallery")

    disk_names = {name.lower(): name for name in os.listdir(new_path)}
    matched = 0
    for image in db.query(Image).filter(Image.gallery_id == gallery.id).all():
        actual = disk_names.get((image.filename or "").lower())
        if not actual:
            continue
        previous_path = image.file_path
        image.filename = actual
        image.file_path = os.path.join(new_path, actual)
        if image.is_video:
            image.funscript_path = relink_after_move(image.funscript_path, previous_path, image.file_path)
        matched += 1
    if not matched:
        raise ValueError("No matching media filenames were found in that folder")

    if old_folder_for_scripts:
        repath_script_prefix(db, old_folder_for_scripts, new_path)
    gallery.folder_path = new_path
    gallery.name = os.path.basename(new_path) or gallery.name
    gallery.is_missing = False
    gallery.missing_since = None
    online_roots = [r for r in db.query(LibraryRoot).filter(LibraryRoot.enabled == True).all()  # noqa: E712
                    if r.path and os.path.isdir(r.path) and _path_is_within(new_path, r.path)]
    if online_roots:
        gallery.library_root_id = max(online_roots, key=lambda r: len(os.path.normpath(r.path))).id
    db.commit()
    db.refresh(gallery)
    return gallery


def remove_missing_gallery(db: Session, gallery_id: int) -> bool:
    gallery = db.get(Gallery, gallery_id)
    if not gallery or not gallery.is_missing:
        return False
    for image in db.query(Image).filter(Image.gallery_id == gallery.id).all():
        if image.thumb_path:
            try:
                os.remove(image.thumb_path)
            except OSError:
                pass
    delete_gallery_record(db, gallery)
    db.commit()
    return True


def resolve_missing_galleries() -> None:
    """Scan online roots, relink confident moves, then remove true stale rows."""
    from database import SessionLocal

    db = SessionLocal()
    try:
        scan_library(db, resolve_missing=True)
    finally:
        db.close()


def _gone_gallery_index(db: Session, move_ctx: Optional[dict]) -> dict:
    """Build (once per scan, lazily) the media of every gallery whose folder is
    gone from disk, in any library root.

    Includes galleries under an offline root on purpose: moving a library to a
    new drive or directory makes the old root disappear, and those galleries
    must still be able to follow their folders. A copy never qualifies, because
    a gallery whose folder still exists is not in this index.
    """
    ctx = move_ctx if move_ctx is not None else {}
    index = ctx.get("gallery_index")
    if index is not None:
        return index
    # A root that is gone takes all its folders with it; skip per-folder checks
    # there so a disconnected network drive cannot stall the scan.
    root_online = {root_id: bool(path and os.path.isdir(path))
                   for root_id, path in db.query(LibraryRoot.id, LibraryRoot.path).all()}
    # Galleries the availability audit already flagged (folder gone or emptied)
    # are trusted as-is, so this needs no second pass over every folder.
    gone = [
        gallery_id for gallery_id, folder, root_id, is_missing in
        db.query(Gallery.id, Gallery.folder_path, Gallery.library_root_id, Gallery.is_missing)
        .filter(Gallery.is_mix == False, Gallery.folder_path.isnot(None))  # noqa: E712
        .all()
        if folder and not folder.startswith("__")
        and (is_missing or root_online.get(root_id) is False or not os.path.isdir(folder))
    ]
    keys: dict = {}
    sizes: dict = {}
    for start in range(0, len(gone), 900):
        chunk = gone[start:start + 900]
        for gallery_id, name, size in (db.query(Image.gallery_id, Image.filename, Image.file_size)
                                       .filter(Image.gallery_id.in_(chunk)).all()):
            if not name or size is None:
                continue
            key = (name.lower(), size)
            if gallery_id not in keys.setdefault(key, set()):
                keys[key].add(gallery_id)
                sizes[gallery_id] = sizes.get(gallery_id, 0) + 1
    index = {"keys": keys, "sizes": sizes, "claimed": set()}
    ctx["gallery_index"] = index
    return index


def _claim_renamed_gallery(db: Session, root, dirpath: str, media_files: list[str],
                           move_ctx: Optional[dict] = None):
    """Relink a renamed or moved folder while preserving gallery metadata.

    Works across library roots, so moving a whole library to another drive or
    directory keeps every gallery instead of importing them all as new.
    """
    if not media_files:
        return None
    new_keys = set()
    for name in media_files:
        try:
            new_keys.add((name.lower(), os.path.getsize(os.path.join(dirpath, name))))
        except OSError:
            pass
    if not new_keys:
        return None

    index = _gone_gallery_index(db, move_ctx)
    overlaps: dict = {}
    for key in new_keys:
        for gallery_id in index["keys"].get(key, ()):
            if gallery_id not in index["claimed"]:
                overlaps[gallery_id] = overlaps.get(gallery_id, 0) + 1

    scored = []
    for gallery_id, overlap in overlaps.items():
        denominator = min(len(new_keys), index["sizes"].get(gallery_id, 0))
        if denominator and overlap / denominator >= 0.6 and (overlap >= 2 or denominator == 1):
            scored.append((overlap / denominator, overlap, gallery_id))
    scored.sort(reverse=True)
    if not scored:
        return None
    best = [item for item in scored if item[:2] == scored[0][:2]]
    if len(best) > 1:
        # Identical file sets: prefer the one whose folder had the same name.
        folder = os.path.basename(dirpath).lower()
        same_name = [item for item in best
                     if os.path.basename(db.get(Gallery, item[2]).folder_path or "").lower() == folder]
        if len(same_name) != 1:
            return None  # ambiguous matches require manual relinking
        best = same_name

    gallery = db.get(Gallery, best[0][2])
    index["claimed"].add(gallery.id)
    old_path = gallery.folder_path
    gallery.folder_path = dirpath
    gallery.name = os.path.basename(dirpath) or gallery.name
    gallery.library_root_id = root.id if root else gallery.library_root_id
    gallery.is_missing = False
    gallery.missing_since = None
    gallery.scanned_at = datetime.utcnow()
    by_name = {name.lower(): name for name in media_files}
    for image in db.query(Image).filter(Image.gallery_id == gallery.id).all():
        actual = by_name.get((image.filename or "").lower())
        if not actual:
            continue
        previous_path = image.file_path
        image.file_path = os.path.join(dirpath, actual)
        image.filename = actual
        if image.is_video:
            image.funscript_path = relink_after_move(image.funscript_path, previous_path, image.file_path)
    if old_path:
        repath_script_prefix(db, old_path, dirpath)
    db.flush()
    _log(f"Relinked renamed gallery: {old_path} -> {dirpath}")
    return gallery


def _sync_script_repository(db: Session) -> str:
    """Link new videos to same-name repository scripts and index new
    repository files.  Returns a short note for the scan message ('' if
    nothing happened); a failure here never fails the scan itself."""
    try:
        from services.funscripts import sync_repository
        result = sync_repository(db)
    except Exception as e:
        db.rollback()
        _log(f"Script repository sync failed: {e}")
        return ""
    if not result.get("repository"):
        return ""
    for name in result["ambiguous"]:
        _log(f"Ambiguous: {name} matches several videos with the same name — link it from the Funscripts page")
    if result["matched"]:
        _log(f"Script repository: {result['matched']} video(s) linked to repository scripts.")
        return f" {result['matched']} video(s) linked to repository scripts."
    return ""


def _after_scan() -> None:
    """Cover newly found videos when hover clip pre-generation is on."""
    try:
        from services.hover_clips import start_pregeneration
        start_pregeneration()
    except Exception as e:
        _log(f"Hover clip pre-generation not started: {e}")


def scan_library(db: Session, root_id: Optional[int] = None, resolve_missing: bool = False):
    """
    Walk all enabled library roots (or a specific one), create Gallery records
    for each folder containing media, and Image records for each file found.
    One folder = one gallery.
    """
    global _scan_state

    if _scan_state["running"]:
        return {"error": "Scan already in progress"}

    _scan_state.update({
        "running": True,
        "progress": 0,
        "total": 0,
        "new_galleries": 0,
        "new_images": 0,
        "provenance_tagged": 0,
        "ignored_paths": 0,
        "unreadable_paths": 0,
        "moved_images": 0,
        "removed_galleries": 0,
        "removed_images": 0,
        "message": "Starting scan...",
        "cancelled": False,
    })
    _log("Scan started")

    try:
        query = db.query(LibraryRoot).filter(LibraryRoot.enabled == True)
        if root_id:
            query = query.filter(LibraryRoot.id == root_id)
        roots = query.all()

        if not roots:
            _scan_state["message"] = "No library roots configured"
            _scan_state["running"] = False
            return

        audit = audit_gallery_availability(db, roots)
        missing_before = {
            gallery_id
            for (gallery_id,) in db.query(Gallery.id).filter(Gallery.is_missing == True).all()  # noqa: E712
        } if resolve_missing else set()
        if audit["missing"] or audit["roots_repaired"]:
            _log(
                f"Availability audit: {audit['missing']} missing, "
                f"{audit['roots_repaired']} root links repaired"
            )

        folders_to_scan = []
        ignore_hidden = ignore_hidden_media_enabled()
        for root in roots:
            if not os.path.exists(root.path):
                continue
            for dirpath, dirnames, filenames in os.walk(root.path):
                filenames, ignored = filter_hidden_walk_entries(
                    dirpath, dirnames, filenames, enabled=ignore_hidden,
                )
                _scan_state["ignored_paths"] += ignored
                has_media = any(
                    Path(f).suffix.lower() in IMAGE_EXTENSIONS | VIDEO_EXTENSIONS
                    for f in filenames
                )
                if has_media:
                    folders_to_scan.append((root, dirpath, filenames))

        _scan_state["total"] = len(folders_to_scan)
        _scan_state["message"] = f"Found {len(folders_to_scan)} folders to scan"

        move_ctx = _new_move_ctx()
        for idx, (root, dirpath, filenames) in enumerate(folders_to_scan):
            if _scan_state["cancelled"]:
                _log("Scan cancelled by user")
                _scan_state["message"] = "Scan cancelled"
                break
            _scan_state["progress"] = idx + 1
            _scan_state["current_path"] = dirpath
            _log(f"Scanning: {dirpath}")
            _process_folder(
                db, root, dirpath, filenames, move_ctx,
                scan_existing_provenance=bool(root_id),
            )
            root.last_scan = datetime.utcnow()
            db.commit()

        if not _scan_state["cancelled"]:
            # Deferred prune of stale rows runs after transplanting moved files.
            # Entirely missing folders remain as hidden, recoverable records until
            # the user relinks or explicitly removes them in Settings.
            _scan_state["message"] = "Reconciling moved & unavailable files…"
            removed_images = _prune_scanned_galleries(db, move_ctx["galleries"])
            _scan_state["removed_images"] = removed_images
            removed_galleries = _prune_missing_galleries(db, roots) if resolve_missing else 0
            _scan_state["removed_galleries"] = removed_galleries

            moved_images = _scan_state.get("moved_images", 0)
            msg = (
                f"Scan complete. "
                f"{_scan_state['new_galleries']} new galleries, "
                f"{_scan_state['new_images']} new images."
            )
            if _scan_state.get("provenance_tagged"):
                msg += f" {_scan_state['provenance_tagged']} AI-generated files identified."
            if _scan_state.get("ignored_paths"):
                msg += f" {_scan_state['ignored_paths']} hidden/system paths ignored."
            if _scan_state.get("unreadable_paths"):
                msg += f" {_scan_state['unreadable_paths']} files/folders skipped (unreadable names, see scan log)."
            if moved_images:
                msg += f" {moved_images} files moved (metadata kept)."
            if removed_images:
                msg += f" Removed {removed_images} missing files."
            _scan_state["message"] = "Linking repository funscripts…"
            msg += _sync_script_repository(db)
            if resolve_missing:
                remaining_missing = db.query(Gallery).filter(Gallery.is_missing == True).count()  # noqa: E712
                relinked = max(0, len(missing_before) - removed_galleries - remaining_missing)
                msg = (
                    f"Missing-folder resolution complete. {relinked} relinked, "
                    f"{removed_galleries} stale records removed, "
                    f"{remaining_missing} protected because their roots are offline."
                )
            _scan_state["message"] = msg
            _log(msg)

    except Exception as e:
        _scan_state["message"] = f"Scan error: {str(e)}"
        _log(f"ERROR: {str(e)}")
    finally:
        _scan_state["running"] = False
        _scan_state["current_path"] = None
        _after_scan()


def scan_folder_path(db: Session, folder_path: str, recursive: bool = True):
    """Scan a specific folder path (without requiring a registered library root).
    recursive=False scans only folder_path itself, not its subfolders."""
    global _scan_state

    if _scan_state["running"]:
        return

    _scan_state.update({
        "running": True,
        "progress": 0,
        "total": 0,
        "new_galleries": 0,
        "new_images": 0,
        "provenance_tagged": 0,
        "ignored_paths": 0,
        "unreadable_paths": 0,
        "moved_images": 0,
        "removed_images": 0,
        "message": f"Scanning {folder_path}...",
        "cancelled": False,
    })
    _log(f"Folder scan started: {folder_path}")

    try:
        folders_to_scan = []
        ignore_hidden = ignore_hidden_media_enabled()
        for dirpath, dirnames, filenames in os.walk(folder_path):
            filenames, ignored = filter_hidden_walk_entries(
                dirpath, dirnames, filenames, enabled=ignore_hidden,
            )
            if not recursive:
                dirnames[:] = []
            _scan_state["ignored_paths"] += ignored
            has_media = any(
                Path(f).suffix.lower() in IMAGE_EXTENSIONS | VIDEO_EXTENSIONS
                for f in filenames
            )
            if has_media:
                folders_to_scan.append((dirpath, filenames))

        _scan_state["total"] = len(folders_to_scan)

        move_ctx = _new_move_ctx()
        for idx, (dirpath, filenames) in enumerate(folders_to_scan):
            if _scan_state["cancelled"]:
                _log("Scan cancelled by user")
                _scan_state["message"] = "Scan cancelled"
                break
            _scan_state["progress"] = idx + 1
            _scan_state["current_path"] = dirpath
            _log(f"Scanning: {dirpath}")
            # A targeted folder scan is the explicit, bounded backfill path for
            # provenance metadata.  Full-library scans still inspect every new
            # file, but do not reopen hundreds of thousands of old images.
            _process_folder(db, None, dirpath, filenames, move_ctx, scan_existing_provenance=True)
            db.commit()

        if not _scan_state["cancelled"]:
            removed_images = _prune_scanned_galleries(db, move_ctx["galleries"])
            _scan_state["removed_images"] = removed_images
            moved_images = _scan_state.get("moved_images", 0)
            msg = (
                f"Folder scan complete. "
                f"{_scan_state['new_galleries']} new galleries, "
                f"{_scan_state['new_images']} new images."
            )
            if _scan_state.get("provenance_tagged"):
                msg += f" {_scan_state['provenance_tagged']} AI-generated files identified."
            if _scan_state.get("ignored_paths"):
                msg += f" {_scan_state['ignored_paths']} hidden/system paths ignored."
            if _scan_state.get("unreadable_paths"):
                msg += f" {_scan_state['unreadable_paths']} files/folders skipped (unreadable names, see scan log)."
            if moved_images:
                msg += f" {moved_images} files moved (metadata kept)."
            _scan_state["message"] = "Linking repository funscripts…"
            msg += _sync_script_repository(db)
            _scan_state["message"] = msg
            _log(msg)

    except Exception as e:
        _scan_state["message"] = f"Scan error: {str(e)}"
        _log(f"ERROR: {str(e)}")
    finally:
        _scan_state["running"] = False
        _scan_state["current_path"] = None
        _after_scan()


def _prune_missing_galleries(db: Session, roots) -> int:
    """
    Delete Gallery records whose folder no longer exists on disk.

    SAFETY: only prune galleries belonging to a library root that is CURRENTLY
    ONLINE (root.path exists). If a whole root is missing — e.g. an external or
    network drive is unplugged — we skip every gallery under it, so a disconnected
    drive can never wipe the library. A genuinely deleted folder still has its
    root present, so it gets cleaned up normally.

    The global lifetime cum total (user_profile.total_cum_count) is a standalone
    counter and is never recomputed from galleries, so it is unaffected by this.
    """
    removed = 0
    ignore_hidden = ignore_hidden_media_enabled()
    for root in roots:
        if not root or not root.path or not os.path.exists(root.path):
            continue  # offline / missing root — never prune anything under it
        galleries = db.query(Gallery).filter(Gallery.library_root_id == root.id).all()
        for g in galleries:
            if g.is_mix:
                continue  # mix galleries aren't backed by a single real folder
            if g.folder_path and not _gallery_present(db, g, ignore_hidden):
                # Clean up orphaned thumbnail files first (db.delete cascades the rows).
                for img in db.query(Image).filter(Image.gallery_id == g.id).all():
                    if img.thumb_path:
                        try:
                            os.remove(img.thumb_path)
                        except OSError:
                            pass
                _log(f"Removed deleted gallery: {g.folder_path}")
                delete_gallery_record(db, g)
                removed += 1
    if removed:
        db.commit()
    return removed


# ── Move detection ───────────────────────────────────────────────────────────
# When a file is physically moved between folders, its path changes, so the
# scanner would otherwise treat it as a brand-new image AND delete its old
# record — losing all metadata (ratings, cum counts, tags). To prevent that we
# recognize moves by (file_size + filename): if a "new" file matches an existing
# record whose old path is GONE from disk, we transplant that record to the new
# location instead of recreating it. A copy (old path still present) is never
# claimed, so duplicates are still imported as new.
#
# move_ctx is a per-scan dict: {
#   'index':     lazily-built { (file_size, name_lower): [image_id, ...] } or None,
#   'claimed':   set of image_ids already transplanted this scan,
#   'galleries': { gallery_id: set(current_disk_paths) } for the deferred prune,
# }

def _new_move_ctx() -> dict:
    return {"index": None, "claimed": set(), "galleries": {}}


def _get_orphan_index(db: Session, move_ctx: dict) -> dict:
    """Build (once, lazily) a map of (file_size, name_lower) → [image_id] over all
    images. Lazy so a rescan that matches everything by path (no new files, no
    moves) never pays for it."""
    idx = move_ctx.get("index")
    if idx is None:
        idx = {}
        for iid, fname, fsize in db.query(Image.id, Image.filename, Image.file_size).all():
            if fname and fsize is not None:
                idx.setdefault((fsize, fname.lower()), []).append(iid)
        move_ctx["index"] = idx
    return idx


def _claim_moved_image(db: Session, move_ctx: dict, file_path: str, filename: str,
                       file_size: Optional[int], is_video: bool, gallery) -> Optional[Image]:
    """If `file_path` is actually a file that moved here from elsewhere, transplant
    its existing record (preserving all metadata) and return it. Otherwise None."""
    if file_size is None:
        return None
    index = _get_orphan_index(db, move_ctx)
    candidates = index.get((file_size, filename.lower()))
    if not candidates:
        return None
    for iid in candidates:
        if iid in move_ctx["claimed"]:
            continue
        row = db.query(Image).filter(Image.id == iid).first()
        if not row or row.file_path == file_path:
            continue
        # A genuine MOVE means the old path is gone. A copy leaves it in place,
        # so we must NOT claim it — that file gets imported as new.
        if os.path.exists(row.file_path):
            continue

        move_ctx["claimed"].add(iid)
        old_thumb = row.thumb_path
        old_file_path = row.file_path

        row.file_path   = file_path
        row.filename    = filename
        row.gallery_id  = gallery.id
        try:
            row.file_modified_at = datetime.fromtimestamp(os.path.getmtime(file_path))
        except OSError:
            pass

        # Thumbnail filename is derived from file_path (md5), so it changes with
        # the path. Rename the existing thumb rather than regenerate when possible.
        new_thumb = make_thumb_path(file_path)
        if old_thumb and old_thumb != new_thumb and os.path.exists(old_thumb):
            try:
                os.replace(old_thumb, new_thumb)
            except OSError:
                pass
        if not os.path.exists(new_thumb):
            if is_video:
                generate_video_thumbnail(file_path, new_thumb)
            else:
                generate_thumbnail(file_path, new_thumb)
        row.thumb_path = new_thumb if os.path.exists(new_thumb) else None

        # Re-point the script link: sidecars follow the video, repository
        # links are kept.
        if is_video:
            old_link = row.funscript_path
            row.funscript_path = relink_after_move(old_link, old_file_path, file_path)
            if old_link and row.funscript_path and old_link != row.funscript_path:
                repath_script(db, old_link, row.funscript_path)

        db.flush()
        return row
    return None


def _prune_scanned_galleries(db: Session, scanned: dict) -> int:
    """Delete Image rows whose file is gone from a gallery we actually scanned.

    Deferred to the end of the scan (instead of pruning each folder inline) so a
    file that moved from folder A → folder B is transplanted by B's pass BEFORE
    A's stale-row cleanup runs — regardless of which folder os.walk visits first.
    Only galleries that pre-existed are recorded in `scanned` (brand-new galleries
    can't have stale rows), so a fresh from-scratch scan does no work here.
    """
    removed = 0
    for gid, paths in scanned.items():
        g = db.query(Gallery).filter(Gallery.id == gid).first()
        if not g or g.is_mix:
            continue
        q = db.query(Image).filter(Image.gallery_id == gid)
        stale = q.filter(~Image.file_path.in_(paths)).all() if paths else q.all()
        # These rows may still be referenced by session history, activity
        # events, cards, playlists, tags, or other durable Vault records.
        # Route cleanup through the same detachment path as explicit media
        # deletion so SQLite foreign-key enforcement cannot abort the scan.
        if stale:
            detach_image_references(db, [image.id for image in stale])
        for s in stale:
            if s.thumb_path:
                try:
                    os.remove(s.thumb_path)
                except OSError:
                    pass
            db.delete(s)
            removed += 1
        db.flush()
        g.image_count = db.query(Image).filter(Image.gallery_id == gid).count()
    if removed:
        db.commit()
    return removed


def _process_folder(
    db: Session,
    root,
    dirpath: str,
    filenames: list,
    move_ctx: Optional[dict] = None,
    scan_existing_provenance: bool = False,
):
    global _scan_state

    gallery = db.query(Gallery).filter(Gallery.folder_path == dirpath).first()
    folder_name = os.path.basename(dirpath) or dirpath
    media_files = [
        f for f in sorted(filenames, key=_natural_sort_key)
        if Path(f).suffix.lower() in IMAGE_EXTENSIONS | VIDEO_EXTENSIONS
    ]

    if not media_files:
        return

    if not gallery:
        gallery = _claim_renamed_gallery(db, root, dirpath, media_files, move_ctx)
    if gallery:
        gallery.is_missing = False
        gallery.missing_since = None
        if root and gallery.library_root_id is None:
            gallery.library_root_id = root.id

    is_new_gallery = False
    if not gallery:
        full_paths = [os.path.join(dirpath, f) for f in media_files]
        p_month, p_year = detect_period_from_path(dirpath, full_paths, root.path if root else None)
        gallery = Gallery(
            name=folder_name,
            folder_path=dirpath,
            library_root_id=root.id if root else None,
            scanned_at=datetime.utcnow(),
            period_month=p_month,
            period_year=p_year,
        )
        db.add(gallery)
        db.flush()
        _scan_state["new_galleries"] += 1
        is_new_gallery = True

        # Auto-assign creators whose source_folder matches this gallery's path.
        # This means adding files to a creator's folder and re-scanning is enough —
        # no manual assignment needed.
        norm_gal = os.path.normcase(os.path.normpath(dirpath))
        for c in db.query(Creator).filter(Creator.source_folder.isnot(None)).all():
            norm_src = os.path.normcase(os.path.normpath(c.source_folder))
            if norm_gal == norm_src or norm_gal.startswith(norm_src + os.sep):
                if c not in gallery.creators:
                    gallery.creators.append(c)
                    gallery.is_tagged = True
                if gallery.creator_id is None:
                    gallery.creator_id = c.id

    new_image_count = 0
    # A hand-picked cover (cover_path, set from the gallery page or curation)
    # is final — the auto-pick below only fills galleries nobody chose for.
    cover_set = bool(gallery.cover_path)

    for filename in media_files:
        file_path = os.path.join(dirpath, filename)
        ext = Path(filename).suffix.lower()
        is_video = ext in VIDEO_EXTENSIONS

        existing = db.query(Image).filter(Image.file_path == file_path).first()
        if existing:
            # Regenerate missing thumbnail (catches videos scanned before FFmpeg support)
            if not existing.thumb_path or not os.path.exists(existing.thumb_path or ''):
                new_thumb = make_thumb_path(file_path)
                if not os.path.exists(new_thumb):
                    if is_video:
                        generate_video_thumbnail(file_path, new_thumb)
                    else:
                        generate_thumbnail(file_path, new_thumb)
                if os.path.exists(new_thumb):
                    existing.thumb_path = new_thumb
                    if not cover_set:
                        gallery.cover_thumb = f"/thumbs/{os.path.basename(new_thumb)}"
            if not cover_set and existing.thumb_path and os.path.exists(existing.thumb_path):
                cover_set = True
            # Retroactively add video tag if missing
            if is_video:
                video_tag = _get_or_create_video_tag(db)
                if video_tag not in existing.tags:
                    existing.tags.append(video_tag)
                    video_tag.use_count += 1
                # Retroactively detect funscript and apply tag
                fs_path = (existing.funscript_path
                           if existing.funscript_path and os.path.exists(existing.funscript_path)
                           else find_sidecar(file_path, filenames))
                if fs_path:
                    if not existing.funscript_path or not os.path.exists(existing.funscript_path):
                        existing.funscript_path = fs_path
                    fs_tag = _get_or_create_funscripted_tag(db)
                    if fs_tag not in existing.tags:
                        existing.tags.append(fs_tag)
                        fs_tag.use_count += 1
            elif scan_existing_provenance:
                if apply_generation_provenance_tag(db, existing, file_path):
                    _scan_state["provenance_tagged"] = _scan_state.get("provenance_tagged", 0) + 1
            continue

        file_size = os.path.getsize(file_path) if os.path.exists(file_path) else None

        # Before treating this as a brand-new file, check whether it actually
        # moved here from another folder — if so, keep its existing record (and
        # all its metadata) rather than creating a blank one.
        if move_ctx is not None:
            moved = _claim_moved_image(db, move_ctx, file_path, filename, file_size, is_video, gallery)
            if moved is not None:
                if not cover_set and moved.thumb_path and os.path.exists(moved.thumb_path):
                    gallery.cover_thumb = f"/thumbs/{os.path.basename(moved.thumb_path)}"
                    cover_set = True
                _scan_state["moved_images"] = _scan_state.get("moved_images", 0) + 1
                _log(f"Moved (kept metadata): {file_path}")
                continue

        thumb_path = make_thumb_path(file_path)
        width, height = None, None
        camera_make = camera_model = None

        if is_video:
            # Generate video thumbnail via FFmpeg
            if not os.path.exists(thumb_path):
                generate_video_thumbnail(file_path, thumb_path)
        else:
            width, height, camera_make, camera_model = read_image_header(file_path)
            if not os.path.exists(thumb_path):
                generate_thumbnail(file_path, thumb_path)

        try:
            file_mtime = datetime.fromtimestamp(os.path.getmtime(file_path))
        except OSError:
            file_mtime = None

        funscript_path = None
        duration = None
        if is_video:
            funscript_path = find_sidecar(file_path, filenames)
            # Probe duration so video cells can show a length badge
            from services.ai_tagger import _video_duration
            duration = _video_duration(file_path)

        img = Image(
            filename=filename,
            file_path=file_path,
            thumb_path=thumb_path if os.path.exists(thumb_path) else None,
            gallery_id=gallery.id,
            width=width,
            height=height,
            file_size=file_size,
            is_video=is_video,
            funscript_path=funscript_path,
            duration=duration,
            sort_order=new_image_count,
            file_modified_at=file_mtime,
            file_created_at=file_landed_at(file_path),
            camera_make=camera_make,
            camera_model=camera_model,
        )
        db.add(img)
        db.flush()  # get img.id

        if not is_video:
            if apply_generation_provenance_tag(db, img, file_path):
                _scan_state["provenance_tagged"] = _scan_state.get("provenance_tagged", 0) + 1

        # Auto-tag videos
        if is_video:
            video_tag = _get_or_create_video_tag(db)
            img.tags.append(video_tag)
            video_tag.use_count += 1
            # Funscripted badge
            if funscript_path:
                fs_tag = _get_or_create_funscripted_tag(db)
                img.tags.append(fs_tag)
                fs_tag.use_count += 1

        new_image_count += 1
        _scan_state["new_images"] += 1

        # Set first non-video image as gallery cover; use video thumb if no images
        if not cover_set:
            if not is_video and os.path.exists(thumb_path):
                gallery.cover_thumb = f"/thumbs/{os.path.basename(thumb_path)}"
                cover_set = True
            elif is_video and os.path.exists(thumb_path):
                gallery.cover_thumb = f"/thumbs/{os.path.basename(thumb_path)}"
                # don't set cover_set=True so a real image can override this

    # Record this folder's current files so the deferred prune (run after ALL
    # folders are processed) can remove stale rows. Deferring is what makes move
    # detection order-independent: a file moved A→B is transplanted by B's pass
    # before A's stale cleanup runs. Skip brand-new galleries (no stale rows yet)
    # and mix galleries (their images live in other folders).
    if move_ctx is not None and not is_new_gallery and not gallery.is_mix:
        current_paths = {os.path.join(dirpath, f) for f in media_files}
        move_ctx["galleries"][gallery.id] = current_paths

    # New images were db.flush()'d inside the loop, so the count() below already
    # includes them — do NOT add new_image_count again or new images double-count.
    gallery.image_count = db.query(Image).filter(Image.gallery_id == gallery.id).count()
    gallery.scanned_at = datetime.utcnow()
    db.flush()

    # Only react to newly available media. A normal unchanged scan does no avatar
    # work, and selection uses indexed DB rows rather than walking the vault.
    if new_image_count or is_new_gallery:
        from services.creator_avatars import backfill_missing
        creator_ids = {creator.id for creator in gallery.creators}
        if gallery.creator_id:
            creator_ids.add(gallery.creator_id)
        backfill_missing(db, creator_ids, commit=False)

    # Fire gamification after images are flushed so image-count milestones are accurate.
    if is_new_gallery:
        gami.notify_action(db, "gallery_imported")
