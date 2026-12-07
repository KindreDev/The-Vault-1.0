# Natural filename sort added to gallery_images + list_images (galleries.py, images.py)
import sys as _sys
if "--serial-worker" in _sys.argv:
    # The installed exe relaunches itself as the T-Code output worker (its own
    # interpreter lock). Dispatch before any heavy import or startup work.
    from services.serial_worker import run as _run_serial_worker
    _run_serial_worker()
    _sys.exit(0)
from fastapi import FastAPI, Request, Depends
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from starlette.middleware.base import BaseHTTPMiddleware
import uvicorn
import os
import sys
import logging
import threading
import asyncio
import datetime
import collections
import io


def _wait_for_restart_handoff():
    """A replacement process waits for the previous server to release port 8000."""
    marker = os.environ.pop("VAULT_RESTART_HANDOFF", None)
    if not marker:
        return
    import socket
    import time
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
            sock.settimeout(0.2)
            if sock.connect_ex(("127.0.0.1", 8000)) != 0:
                return
        time.sleep(0.1)


_wait_for_restart_handoff()

_restart_action = os.environ.pop("VAULT_RESTART_ACTION", None)
if _restart_action == "reset_collection":
    # This runs in the replacement process after the old process and all of its
    # SQLite handles are gone, so Windows cannot leave the reset half-finished.
    from services.process_restart import wipe_collection_database
    wipe_collection_database()


def _register_nvidia_dll_dirs():
    """Windows: inject pip-installed nvidia DLL directories into PATH and os.add_dll_directory.

    onnxruntime's C++ LoadLibrary calls use the process PATH — os.add_dll_directory alone
    is not sufficient. We prepend every nvidia/*/bin directory to PATH so Windows finds
    cudnn64_9.dll, cudnn_ops64_9.dll, cublas64_12.dll, etc. before anything else."""
    if sys.platform != "win32":
        return

    NVIDIA_PKGS = [
        "cudnn", "cublas", "cuda_runtime", "cuda_nvrtc",
        "cufft", "curand", "cusolver", "cusparse",
    ]

    # Build candidate roots — PyInstaller bundle first, then venv, then system
    roots = []

    # 1. PyInstaller bundle (_internal/nvidia/*/bin — added by vault.spec binaries)
    meipass = getattr(sys, "_MEIPASS", None)
    if meipass:
        roots.append(meipass)

    # 2. Venv site-packages (dev mode via start.bat)
    venv_sp = os.path.join(os.path.dirname(os.path.abspath(__file__)), "venv", "Lib", "site-packages")
    if os.path.isdir(venv_sp):
        roots.append(venv_sp)

    # 3. System Python site-packages fallback
    try:
        import site
        try:
            roots += [p for p in site.getsitepackages() if p not in roots]
        except Exception:
            pass
        try:
            usr = site.getusersitepackages()
            if usr not in roots:
                roots.append(usr)
        except Exception:
            pass
    except Exception:
        pass

    # 4. On-demand download cache (DATA_DIR/gpu_dlls — set by gpu_setup.py)
    try:
        from database import DATA_DIR as _DATA_DIR
        gpu_dlls = os.path.join(_DATA_DIR, "gpu_dlls")
        if os.path.isdir(gpu_dlls) and gpu_dlls not in roots:
            roots.append(gpu_dlls)
    except Exception:
        pass

    found = []
    for sp in roots:
        for pkg in NVIDIA_PKGS:
            bin_dir = os.path.join(sp, "nvidia", pkg, "bin")
            if os.path.isdir(bin_dir) and bin_dir not in found:
                found.append(bin_dir)

    if found:
        # Prepend ALL found dirs to PATH — this is what onnxruntime's C++ LoadLibrary uses
        extra = os.pathsep.join(found)
        os.environ["PATH"] = extra + os.pathsep + os.environ.get("PATH", "")
        # Also register via os.add_dll_directory for Python's own import machinery
        for d in found:
            try:
                os.add_dll_directory(d)
            except Exception:
                pass
        print(f"[GPU] Injected {len(found)} nvidia DLL dir(s) into PATH:")
        for d in found:
            print(f"  {d}")
    else:
        print("[GPU] No nvidia DLL dirs found in any of these roots:")
        for r in roots:
            print(f"  {r}  (exists={os.path.isdir(r)})")
        # Suppress onnxruntime's CUDA provider DLL loading error (cudnn64_9.dll missing).
        # ORT_LOGGING_LEVEL=4 (FATAL) is read by the C++ logger at ort import time —
        # before any Python try/except can intercept it. Without this the console
        # shows a scary [E:onnxruntime] error on every startup for non-GPU users.
        # When DLLs ARE present (found is non-empty) the PATH injection above is enough.
        os.environ.setdefault("ORT_LOGGING_LEVEL", "4")

_register_nvidia_dll_dirs()

# ── In-process log capture ────────────────────────────────────────────────────
# All Python logging output is captured here so the Console page can stream it.
# _LOG_ENTRIES is a bounded deque (max 3 000 lines); SSE clients get the last
# 100 lines on connect, then live-streamed updates every 250 ms.

_MAX_LOG = 3000
_LOG_ENTRIES: collections.deque = collections.deque(maxlen=_MAX_LOG)
_LOG_SEQ   = 0
_LOG_LOCK  = threading.Lock()


class _VaultLogHandler(logging.Handler):
    """Append every log record to the in-memory deque."""

    # Patterns that produce walls of noise and carry no actionable information.
    # ConnectionResetError / WinError 10054 fires every time the browser
    # aborts a video range-request (completely normal on rapid video navigation).
    _NOISE = (
        'ConnectionResetError',
        'WinError 10054',
        '_call_connection_lost',
        '_ProactorBasePipeTransport',
    )

    def emit(self, record: logging.LogRecord):
        global _LOG_SEQ
        try:
            msg = self.format(record)
            # Suppress known-benign Windows asyncio noise from aborted streams
            if any(p in msg for p in self._NOISE):
                return
            ts = datetime.datetime.fromtimestamp(record.created).strftime('%H:%M:%S')
            with _LOG_LOCK:
                _LOG_ENTRIES.append({
                    "seq":   _LOG_SEQ,
                    "level": record.levelname,
                    "ts":    ts,
                    "msg":   msg,
                })
                _LOG_SEQ += 1
        except Exception:
            pass


class _StdCapture:
    """Redirect stdout / stderr into the log capture when running as a frozen EXE.

    The Windows console window is hidden (console=False in vault.spec) so all
    print() / uvicorn stdout goes here instead of disappearing.
    """
    def __init__(self, level: str = "INFO"):
        self._level   = level
        self._logger  = logging.getLogger("vault.stdout")
        self._buf: list = []

    def write(self, data: str):
        self._buf.append(data)
        if "\n" in data:
            line = "".join(self._buf).rstrip("\n")
            self._buf.clear()
            if line.strip():
                getattr(self._logger, self._level.lower())(line)

    def flush(self):
        if self._buf:
            line = "".join(self._buf).rstrip("\n")
            self._buf.clear()
            if line.strip():
                getattr(self._logger, self._level.lower())(line)

    def fileno(self):
        raise io.UnsupportedOperation("fileno")


# Install the handler on the root logger so every library's output is captured.
_vault_handler = _VaultLogHandler()
_vault_handler.setFormatter(logging.Formatter("%(name)s — %(message)s"))
logging.getLogger().addHandler(_vault_handler)
logging.getLogger().setLevel(logging.DEBUG)

# When running as a frozen EXE the console is hidden; redirect stdout/stderr
# into the log capture so print() statements are visible in the Console page.
if getattr(sys, 'frozen', False):
    sys.stdout = _StdCapture("INFO")
    sys.stderr = _StdCapture("ERROR")


from sqlalchemy.orm import Session
from database import engine, Base, SessionLocal, get_db, DATA_DIR
from routers import galleries, creators, images, tags, sessions, gamification, scanner, playlists, dedup, tasks, feed, intake, tag_vocab, panel_playlists, funscripts, theme_packs
from routers.cards import router as cards_router, economy_router
from routers.system import router as system_router
from routers.companion import router as companion_router
from routers.showcase import router as showcase_router
from routers.recap import router as recap_router
from routers.insights import router as insights_router
from routers.dashboard import router as dashboard_router
from routers.relocate import router as relocate_router
from routers.curation import router as curation_router
from routers.masks import router as masks_router
from routers.tcg_v2 import router as tcg_v2_router
from routers.tcg_room_module import router as tcg_room_module_router
from routers.tcg_room import router as tcg_room_router
from routers.tcg_traders import router as tcg_traders_router
from routers.arena import router as arena_router

# Group Chat is personal-mode content and isn't part of the public source tree.
# Absent, the app runs normally — the feature simply isn't mounted.
try:
    from routers.group_chat import router as group_chat_router
except ImportError:
    group_chat_router = None

Base.metadata.create_all(bind=engine)

def _migrate_add_columns():
    """Add columns introduced after initial schema creation.
    Uses ALTER TABLE … ADD COLUMN; skips columns that already exist instead of
    blindly swallowing every exception, so real schema errors surface.
    """
    import sqlalchemy
    from sqlalchemy.exc import OperationalError
    migrations = [
        # creators — columns added post-launch
        "ALTER TABLE creators ADD COLUMN rating FLOAT DEFAULT 0.0",
        "ALTER TABLE creators ADD COLUMN banner_path VARCHAR",
        "ALTER TABLE creators ADD COLUMN card_level INTEGER DEFAULT 1",
        # images — Phase 2 columns added to the ORM model but missing from older DBs
        "ALTER TABLE images ADD COLUMN sort_order INTEGER DEFAULT 0",
        "ALTER TABLE images ADD COLUMN preview_path VARCHAR",
        "ALTER TABLE images ADD COLUMN ai_tagged BOOLEAN DEFAULT 0",
        "ALTER TABLE images ADD COLUMN ai_tag_model VARCHAR",
        "ALTER TABLE images ADD COLUMN mime_type VARCHAR",
        "ALTER TABLE images ADD COLUMN duration FLOAT",
        "ALTER TABLE images ADD COLUMN funscript_path VARCHAR",
        "ALTER TABLE images ADD COLUMN notes TEXT DEFAULT ''",
        # Dashboard widgets: recently rated + top funscripts
        "ALTER TABLE images ADD COLUMN rated_at DATETIME",
        "ALTER TABLE galleries ADD COLUMN rated_at DATETIME",
        "ALTER TABLE funscripts ADD COLUMN play_count INTEGER NOT NULL DEFAULT 0",
        # First-class funscript collection — added after v1 databases existed
        "ALTER TABLE funscripts ADD COLUMN waveform_json TEXT DEFAULT '[]'",
        "ALTER TABLE funscripts ADD COLUMN creator VARCHAR",
        "ALTER TABLE funscripts ADD COLUMN description TEXT",
        "ALTER TABLE funscripts ADD COLUMN meta_json TEXT DEFAULT '{}'",
        "ALTER TABLE funscripts ADD COLUMN stroke_depth FLOAT DEFAULT 0.0",
        "ALTER TABLE funscripts ADD COLUMN heatmap_json TEXT DEFAULT '{}'",
        "ALTER TABLE images ADD COLUMN funscript_offset_ms INTEGER",
        # creators — banner persistence columns
        "ALTER TABLE creators ADD COLUMN banner_image_id INTEGER",
        "ALTER TABLE creators ADD COLUMN banner_y FLOAT DEFAULT 20.0",
        "ALTER TABLE creators ADD COLUMN banner_zoom FLOAT DEFAULT 1.0",
        # TCG: vault credits on user profile
        "ALTER TABLE user_profile ADD COLUMN vault_credits INTEGER DEFAULT 0",
        # Daily trader preferences are frozen with each visit seed.
        "ALTER TABLE tcg_trader_visits ADD COLUMN focus_json TEXT DEFAULT '{}' NOT NULL",
        # Per-physical-copy collector grades persist across trader visits.
        "ALTER TABLE tcg_physical_card_copies ADD COLUMN grade VARCHAR(1)",
        # sessions — duration tracking
        "ALTER TABLE session_logs ADD COLUMN duration_sec INTEGER",
        # Phase 9: character link on galleries
        "ALTER TABLE galleries ADD COLUMN linked_character_id INTEGER REFERENCES creators(id)",
        # Achievement tracking counters
        "ALTER TABLE user_profile ADD COLUMN total_cum_count INTEGER DEFAULT 0",
        "ALTER TABLE user_profile ADD COLUMN daily_cum_count INTEGER DEFAULT 0",
        "ALTER TABLE user_profile ADD COLUMN last_cum_date DATETIME",
        "ALTER TABLE user_profile ADD COLUMN total_images_rated INTEGER DEFAULT 0",
        "ALTER TABLE user_profile ADD COLUMN total_tags_added INTEGER DEFAULT 0",
        "ALTER TABLE user_profile ADD COLUMN tags_added_today INTEGER DEFAULT 0",
        "ALTER TABLE user_profile ADD COLUMN last_tag_date DATETIME",
        "ALTER TABLE user_profile ADD COLUMN wiki_import_count INTEGER DEFAULT 0",
        # Collection value & period tracking
        "ALTER TABLE galleries ADD COLUMN period_month INTEGER",
        "ALTER TABLE galleries ADD COLUMN period_year INTEGER",
        "ALTER TABLE galleries ADD COLUMN purchase_value FLOAT DEFAULT 0.0",
        "ALTER TABLE creators ADD COLUMN completion_rewarded_at DATETIME",
        # TCG: collab card metadata
        "ALTER TABLE cards ADD COLUMN collab_data TEXT",
        # TCG V2: immutable per-card renderer snapshot
        "ALTER TABLE cards ADD COLUMN visual_recipe TEXT",
        # TCG publication: frozen personal-value rarity explanation
        "ALTER TABLE cards ADD COLUMN mint_audit_json TEXT",
        # User-curated tags influence future mint rarity, never pack odds.
        "ALTER TABLE tags ADD COLUMN is_favorite BOOLEAN DEFAULT 0 NOT NULL",
        # TCG V2 opt-in: cards owned before setup remain available as Legacy.
        "ALTER TABLE cards ADD COLUMN is_legacy BOOLEAN DEFAULT 0 NOT NULL",
        "CREATE INDEX IF NOT EXISTS ix_cards_is_legacy ON cards(is_legacy)",
        "ALTER TABLE cards ADD COLUMN catalog_code VARCHAR",
        "ALTER TABLE cards ADD COLUMN collector_number INTEGER",
        "ALTER TABLE cards ADD COLUMN print_rarity VARCHAR",
        "ALTER TABLE cards ADD COLUMN parallel_of_id INTEGER",
        "ALTER TABLE tcg_binders ADD COLUMN cover_image_id INTEGER REFERENCES images(id)",
        "ALTER TABLE tcg_binders ADD COLUMN cover_x FLOAT DEFAULT 0.5 NOT NULL",
        "ALTER TABLE tcg_binders ADD COLUMN cover_y FLOAT DEFAULT 0.5 NOT NULL",
        "ALTER TABLE tcg_binders ADD COLUMN cover_scale FLOAT DEFAULT 1.0 NOT NULL",
        "ALTER TABLE tcg_binders ADD COLUMN purchase_price INTEGER DEFAULT 0 NOT NULL",
        "ALTER TABLE tcg_binder_slots ADD COLUMN section_id INTEGER REFERENCES tcg_binder_sections(id)",
        "ALTER TABLE tcg_binder_slots ADD COLUMN physical_copy_id INTEGER REFERENCES tcg_physical_card_copies(id)",
        "CREATE INDEX IF NOT EXISTS ix_tcg_binder_slots_section_id ON tcg_binder_slots(section_id)",
        "CREATE UNIQUE INDEX IF NOT EXISTS ix_tcg_binder_slots_physical_copy_id ON tcg_binder_slots(physical_copy_id) WHERE physical_copy_id IS NOT NULL",
        "ALTER TABLE tcg_online_orders ADD COLUMN order_seed VARCHAR",
        "ALTER TABLE tcg_parcel_packs ADD COLUMN contents_seed VARCHAR",
        "ALTER TABLE tcg_display_item_definitions ADD COLUMN placement_kind VARCHAR DEFAULT 'floor' NOT NULL",
        "ALTER TABLE tcg_display_item_definitions ADD COLUMN footprint_json TEXT DEFAULT '{}' NOT NULL",
        "ALTER TABLE tcg_display_item_definitions ADD COLUMN permanent_fixture BOOLEAN DEFAULT 0 NOT NULL",
        "CREATE INDEX IF NOT EXISTS ix_tcg_display_item_definitions_permanent_fixture ON tcg_display_item_definitions(permanent_fixture)",
        "CREATE UNIQUE INDEX IF NOT EXISTS uq_tcg_furniture_purchase_request ON tcg_display_item_instances(source_id) WHERE source_type = 'furniture_purchase'",
        "CREATE UNIQUE INDEX IF NOT EXISTS ix_tcg_online_orders_order_seed ON tcg_online_orders(order_seed) WHERE order_seed IS NOT NULL",
        "CREATE UNIQUE INDEX IF NOT EXISTS ix_tcg_parcel_packs_contents_seed ON tcg_parcel_packs(contents_seed) WHERE contents_seed IS NOT NULL",
        "CREATE INDEX IF NOT EXISTS ix_cards_catalog_code ON cards(catalog_code)",
        "CREATE INDEX IF NOT EXISTS ix_cards_print_rarity ON cards(print_rarity)",
        "ALTER TABLE tcg_setup_state ADD COLUMN foundation_status VARCHAR DEFAULT 'pending' NOT NULL",
        "ALTER TABLE tcg_setup_state ADD COLUMN foundation_total INTEGER DEFAULT 0 NOT NULL",
        "ALTER TABLE tcg_setup_state ADD COLUMN foundation_target INTEGER DEFAULT 0 NOT NULL",
        "ALTER TABLE tcg_setup_state ADD COLUMN active_foundation_release_id INTEGER REFERENCES tcg_releases(id)",
        # Image focal point for card display
        "ALTER TABLE images ADD COLUMN focal_x FLOAT DEFAULT 0.5",
        "ALTER TABLE images ADD COLUMN focal_y FLOAT DEFAULT 0.0",
        # User profile: avatar + custom title selection
        "ALTER TABLE user_profile ADD COLUMN avatar_path VARCHAR",
        "ALTER TABLE user_profile ADD COLUMN avatar_focal_x FLOAT DEFAULT 0.5",
        "ALTER TABLE user_profile ADD COLUMN avatar_focal_y FLOAT DEFAULT 0.5",
        "ALTER TABLE user_profile ADD COLUMN selected_title VARCHAR",
        "ALTER TABLE quests ADD COLUMN credit_reward INTEGER DEFAULT 0",
        "ALTER TABLE achievements ADD COLUMN credit_reward INTEGER DEFAULT 0",
        "ALTER TABLE user_profile ADD COLUMN total_sessions_logged INTEGER DEFAULT 0",
        "ALTER TABLE user_profile ADD COLUMN total_packs_opened INTEGER DEFAULT 0",
        "ALTER TABLE user_profile ADD COLUMN daily_bonus_date DATETIME",
        "ALTER TABLE user_profile ADD COLUMN weekly_bonus_week INTEGER",
        # Pack inventory — quest-awarded packs held until manually opened
        "ALTER TABLE user_profile ADD COLUMN standard_packs INTEGER DEFAULT 0",
        "ALTER TABLE user_profile ADD COLUMN premium_packs INTEGER DEFAULT 0",
        # View time tracking — Phase 2 feature
        "ALTER TABLE images ADD COLUMN view_seconds INTEGER DEFAULT 0",
        # AI tagging — person count per image
        "ALTER TABLE images ADD COLUMN person_count INTEGER",
        # AI tagging — confidence + model on the image_tags junction
        "ALTER TABLE image_tags ADD COLUMN confidence FLOAT",
        "ALTER TABLE image_tags ADD COLUMN tagger_model VARCHAR",
        "ALTER TABLE tag_vocab_entries ADD COLUMN confidence_threshold FLOAT",
        # Creator status & retirement year
        "ALTER TABLE creators ADD COLUMN status VARCHAR DEFAULT 'Active'",
        "ALTER TABLE creators ADD COLUMN retirement_year INTEGER",
        # Deduplication — perceptual hash
        "ALTER TABLE images ADD COLUMN perceptual_hash VARCHAR",
        # Creator source folder — auto-assign galleries by directory
        "ALTER TABLE creators ADD COLUMN source_folder VARCHAR",
        "ALTER TABLE images ADD COLUMN last_viewed_at DATETIME",
        # Mix galleries — virtual gallery from random mix
        "ALTER TABLE galleries ADD COLUMN is_mix BOOLEAN DEFAULT 0",
        "ALTER TABLE galleries ADD COLUMN is_missing BOOLEAN DEFAULT 0",
        "ALTER TABLE galleries ADD COLUMN missing_since DATETIME",
        "CREATE INDEX IF NOT EXISTS ix_galleries_is_missing ON galleries(is_missing)",
        # Completion rewards — claimable flags (packs are awarded on explicit claim, not auto)
        "ALTER TABLE user_profile ADD COLUMN daily_bonus_claimable INTEGER DEFAULT 0",
        "ALTER TABLE user_profile ADD COLUMN weekly_bonus_claimable INTEGER DEFAULT 0",
        # Creator title (replaces display_name; shown as "Name — Title" in header)
        "ALTER TABLE creators ADD COLUMN title VARCHAR",
        # Bond system — organic accumulation; bond_gifts boosted by gifting hearts
        "ALTER TABLE creators ADD COLUMN bond_override INTEGER",   # kept for safe migration; no longer used
        "ALTER TABLE creators ADD COLUMN bond_gifts INTEGER DEFAULT 0",
        # Hearts — earned by dismantling rare+ cards; gifted to creators to boost bond
        "ALTER TABLE user_profile ADD COLUMN hearts INTEGER DEFAULT 0",
        # Companion (Erika AI) — tables created via Base.metadata.create_all; no ALTER needed
        # (companion_config and companion_messages are new tables, not column additions)
        # Companion persona fields on Creator
        "ALTER TABLE creators ADD COLUMN companion_prompt TEXT",
        "ALTER TABLE creators ADD COLUMN personality_type VARCHAR DEFAULT 'bold'",
        "ALTER TABLE creators ADD COLUMN companion_bond_xp INTEGER DEFAULT 0",
        "ALTER TABLE creators ADD COLUMN companion_bond_level INTEGER DEFAULT 0",
        "ALTER TABLE companion_config ADD COLUMN saved_models TEXT DEFAULT '[]'",
        "ALTER TABLE companion_config ADD COLUMN keep_alive VARCHAR DEFAULT '10m'",
        "ALTER TABLE companion_config ADD COLUMN companion_prompt TEXT",
        "ALTER TABLE companion_messages ADD COLUMN image_data_url TEXT",
        "ALTER TABLE companion_config ADD COLUMN num_ctx INTEGER DEFAULT 16384",
        "ALTER TABLE companion_config ADD COLUMN vision_enabled BOOLEAN DEFAULT 1",
        "ALTER TABLE creators ADD COLUMN avatar_desc TEXT",
        "ALTER TABLE creators ADD COLUMN avatar_desc_src VARCHAR",
        "ALTER TABLE creators ADD COLUMN personality_assigned BOOLEAN DEFAULT 0",
        "ALTER TABLE companion_config ADD COLUMN simulation_enabled BOOLEAN DEFAULT 0",
        "ALTER TABLE companion_config ADD COLUMN simulation_intensity INTEGER DEFAULT 60",
        "ALTER TABLE companion_config ADD COLUMN simulation_daily_cap INTEGER DEFAULT 150",
        "ALTER TABLE companion_config ADD COLUMN simulation_generated_today INTEGER DEFAULT 0",
        "ALTER TABLE companion_config ADD COLUMN simulation_last_run DATETIME",
        # Time-based generation budget (primary throttle) + manual "run longer" boost
        "ALTER TABLE companion_config ADD COLUMN simulation_time_budget_sec INTEGER DEFAULT 1800",
        "ALTER TABLE companion_config ADD COLUMN simulation_time_used_sec INTEGER DEFAULT 0",
        "ALTER TABLE companion_config ADD COLUMN simulation_boost_until DATETIME",
        "ALTER TABLE companion_config ADD COLUMN simulation_budget_date VARCHAR",
        # Per-creator baseline dirty-mouth level (0-100)
        "ALTER TABLE creators ADD COLUMN vulgarity INTEGER",
        # Feed comments: drama threading + engine marker
        "ALTER TABLE feed_comments ADD COLUMN reply_to_name VARCHAR",
        "ALTER TABLE feed_comments ADD COLUMN sim BOOLEAN DEFAULT 0",
        "ALTER TABLE feed_comments ADD COLUMN is_user BOOLEAN DEFAULT 0",
        # Image file mtime — on-disk last-modified date, for sort by date_modified
        "ALTER TABLE images ADD COLUMN file_modified_at DATETIME",
        # Gamification — dismantle achievement counter
        "ALTER TABLE user_profile ADD COLUMN total_cards_dismantled INTEGER DEFAULT 0",
        # Group chat DMs — drama-spawned groups surface as DM pings that open the group
        "ALTER TABLE feed_dm_pings ADD COLUMN group_id INTEGER",
        # TCG rarity rework — foil variant flag (replaces tier-upgrade lottery)
        "ALTER TABLE cards ADD COLUMN foil BOOLEAN DEFAULT 0",
        # Creator Showcase — one-time Mastery timestamp
        "ALTER TABLE creators ADD COLUMN showcase_mastery_at DATETIME",
        # Intake — duplicate awareness (pHash vs vault + video size match)
        "ALTER TABLE intake_items ADD COLUMN phash VARCHAR",
        "ALTER TABLE intake_items ADD COLUMN duplicate_of INTEGER",
        "ALTER TABLE intake_items ADD COLUMN folder_id INTEGER REFERENCES intake_folders(id)",
        "ALTER TABLE intake_items ADD COLUMN source_mtime FLOAT",
        "ALTER TABLE intake_items ADD COLUMN width INTEGER",
        "ALTER TABLE intake_items ADD COLUMN height INTEGER",
        "ALTER TABLE intake_items ADD COLUMN duration FLOAT",
        "ALTER TABLE intake_items ADD COLUMN content_hash VARCHAR",
        "ALTER TABLE intake_items ADD COLUMN duplicate_kind VARCHAR",
        "ALTER TABLE intake_items ADD COLUMN duplicate_distance INTEGER",
        "ALTER TABLE images ADD COLUMN content_hash VARCHAR",
        "CREATE INDEX IF NOT EXISTS ix_images_content_hash ON images(content_hash)",
        # Creator Showcase — enforce one card per (creator, slot); prevents the
        # duplicate/orphan rows that could shadow a real card in a slot.
        "CREATE UNIQUE INDEX IF NOT EXISTS ix_creator_showcase_creator_slot ON creator_showcase(creator_id, slot)",
        # Collection Rarity Score — scarcity-aware ranking + R/SR/SSR/UR class
        "ALTER TABLE cards ADD COLUMN crs FLOAT DEFAULT 0",
        "ALTER TABLE cards ADD COLUMN rarity_class VARCHAR DEFAULT 'R'",
        # Per-panel playlists — which panel a saved entry belongs to (NULL = unpinned)
        "ALTER TABLE panel_playlist_entries ADD COLUMN panel_idx INTEGER",
        # Edge Mode — lifetime edge counts, mirroring how cum_count is tracked
        "ALTER TABLE images ADD COLUMN edge_count INTEGER DEFAULT 0",
        "ALTER TABLE galleries ADD COLUMN edge_count INTEGER DEFAULT 0",
        "ALTER TABLE user_profile ADD COLUMN total_edge_count INTEGER DEFAULT 0",
        "ALTER TABLE user_profile ADD COLUMN daily_edge_count INTEGER DEFAULT 0",
        "ALTER TABLE user_profile ADD COLUMN last_edge_date DATETIME",
        # Hall of Fame rank movement (green/red place-change arrows)
        "CREATE UNIQUE INDEX IF NOT EXISTS ix_hof_ranks_entity ON hof_ranks(entity_type, entity_id)",
        # Almanac — real on-disk acquisition date, alongside the existing mtime
        "ALTER TABLE images ADD COLUMN file_created_at DATETIME",
        # EXIF camera make/model (phone vs real camera for TCG release rarity)
        "ALTER TABLE images ADD COLUMN camera_make VARCHAR",
        "ALTER TABLE images ADD COLUMN camera_model VARCHAR",
        # subject/background mask for card foil effects
        "ALTER TABLE images ADD COLUMN mask_path VARCHAR",
        "ALTER TABLE images ADD COLUMN mask_quality FLOAT",
        "ALTER TABLE images ADD COLUMN mask_status VARCHAR",
        "ALTER TABLE images ADD COLUMN mask_failure_reason VARCHAR",
        "ALTER TABLE images ADD COLUMN mask_pipeline_version VARCHAR",
        "ALTER TABLE images ADD COLUMN mask_visual_mode VARCHAR",
        "CREATE INDEX IF NOT EXISTS ix_images_file_created ON images(file_created_at)",
        "CREATE INDEX IF NOT EXISTS ix_images_file_modified ON images(file_modified_at)",
        # Daily activity rollup — the only way usage trends over time ever exist,
        # since view_count/view_seconds are lifetime scalars with no time axis.
        "CREATE UNIQUE INDEX IF NOT EXISTS ix_daily_activity_day ON daily_activity(day)",
        # Collection Curating — per-gallery cooldown after curating, short snooze for
        # "not now", and the pin that resumes an interrupted run on the same gallery.
        "ALTER TABLE galleries ADD COLUMN curated_at DATETIME",
        "ALTER TABLE galleries ADD COLUMN curate_snooze_until DATETIME",
        "ALTER TABLE user_profile ADD COLUMN curate_pinned_gallery_id INTEGER",
        "ALTER TABLE user_profile ADD COLUMN curate_streak_days INTEGER DEFAULT 0",
        "ALTER TABLE user_profile ADD COLUMN last_curate_date DATETIME",
        "ALTER TABLE user_profile ADD COLUMN total_galleries_curated INTEGER DEFAULT 0",
        "ALTER TABLE user_profile ADD COLUMN curate_focus_creator_id INTEGER",
        # Collection Curating — file-level cooldown for large dump folders.
        "ALTER TABLE images ADD COLUMN curated_at DATETIME",
        "ALTER TABLE images ADD COLUMN curate_snooze_until DATETIME",
        "ALTER TABLE user_profile ADD COLUMN total_images_curated INTEGER DEFAULT 0",
        "ALTER TABLE ai_tag_jobs ADD COLUMN image_id INTEGER",
        # AI tagging: photos-only / videos-only runs and optional detector models.
        "ALTER TABLE ai_tag_jobs ADD COLUMN media VARCHAR DEFAULT 'all'",
        "ALTER TABLE ai_tag_jobs ADD COLUMN extra_models VARCHAR",
        # Tag roles: manual override of the automatic role (baseline etc.).
        "ALTER TABLE tags ADD COLUMN role_override VARCHAR",
        # Card traits printed on content card faces (cached, rebuilt after tags change).
        "ALTER TABLE cards ADD COLUMN face_traits TEXT",
        # Weekly card bounties: what each one is looking for.
        "ALTER TABLE quests ADD COLUMN params TEXT",
        # The queue filters on these constantly — index or every pull scans 21k rows.
        "CREATE INDEX IF NOT EXISTS ix_galleries_curated_at ON galleries(curated_at)",
        "CREATE INDEX IF NOT EXISTS ix_galleries_curate_snooze ON galleries(curate_snooze_until)",
        "CREATE INDEX IF NOT EXISTS ix_images_curated_at ON images(curated_at)",
        "CREATE INDEX IF NOT EXISTS ix_images_curate_snooze ON images(curate_snooze_until)",
        # Arena: a refused beg followed by a loss locks her rematch for a while.
        "ALTER TABLE arena_creator_progress ADD COLUMN denied_until DATETIME",
        # Arena Edge Run: best score per deck.
        "ALTER TABLE arena_decks ADD COLUMN best_run INTEGER",
        # Arena stakes: what each side put up.
        "ALTER TABLE arena_matches ADD COLUMN stakes_json TEXT",
        # Arena Ranked: ranked / promotion details of a match.
        "ALTER TABLE arena_matches ADD COLUMN ranked_json TEXT",
    ]
    with engine.connect() as conn:
        for sql in migrations:
            try:
                conn.execute(sqlalchemy.text(sql))
                conn.commit()
            except OperationalError as e:
                # "duplicate column name: X" is expected on subsequent boots
                if "duplicate column" not in str(e).lower():
                    print(f"[migration] unexpected error running `{sql}`: {e}")

_migrate_add_columns()
from services.gallery_cover_repair import repair_gallery_cover_urls
with SessionLocal() as _cover_db:
    _repaired_covers = repair_gallery_cover_urls(_cover_db, DATA_DIR)
    if _repaired_covers:
        print(f"[migration] restored {len(_repaired_covers)} gallery cover URLs")
from services.tcg_schema_migrations import migrate_bond_milestone_card_link_nullable
migrate_bond_milestone_card_link_nullable(engine)


def _migrate_physical_card_copies():
    from services.physical_cards import migrate_physical_cards
    db = SessionLocal()
    try:
        migrate_physical_cards(db)
    except Exception as exc:
        db.rollback()
        print(f"[migration] physical-card reconciliation was not applied: {exc}")
    finally:
        db.close()


_migrate_physical_card_copies()


def _seed_tcg_traders():
    from services.tcg_traders import seed_traders
    db = SessionLocal()
    try:
        seed_traders(db)
        db.commit()
    except Exception as exc:
        db.rollback()
        print(f"[startup] weekly trader roster was not seeded: {exc}")
    finally:
        db.close()


_seed_tcg_traders()


def _migrate_legacy_earned_cards_to_bond():
    from services.bond_cards import migrate_legacy_bond_storage

    result = migrate_legacy_bond_storage(engine)
    if result["cards"] or result["milestones"]:
        print(f"[migration] renamed {result['cards']} legacy earned cards to Bond cards")


_migrate_legacy_earned_cards_to_bond()


def _migrate_card_rarity_rework():
    """One-time 2026-07 rework migration: 7 rarity tiers → 4 (common/epic/legendary/
    celestial). Rarity is recomputed from what the card IS (its type), not remapped
    string-for-string; anything that had been lottery-upgraded above its old type
    baseline — or was relic-flagged — becomes a FOIL instead, so no card loses its
    specialness. Runs only while legacy tier strings exist; no-op forever after.
    Touches ONLY the cards table — media files and all other data untouched."""
    import sqlalchemy
    with engine.connect() as conn:
        legacy = conn.execute(sqlalchemy.text(
            "SELECT COUNT(*) FROM cards WHERE rarity IN ('uncommon','rare','relic')"
        )).scalar()
        if not legacy:
            return
        # Foil: was upgraded above its old type baseline, or carried the relic flag
        conn.execute(sqlalchemy.text("""
            UPDATE cards SET foil = 1, is_relic = 1 WHERE is_relic = 1 OR rarity = 'relic'
               OR (card_type = 'image'   AND rarity NOT IN ('common'))
               OR (card_type = 'gallery' AND rarity NOT IN ('common','uncommon'))
               OR (card_type = 'creator' AND rarity NOT IN ('common','uncommon','rare'))
        """))
        # Rarity: recomputed from card type under the new birth rules
        conn.execute(sqlalchemy.text("""
            UPDATE cards SET rarity = CASE
                WHEN rarity = 'celestial'                 THEN 'celestial'
                WHEN card_type IN ('bond','variant')      THEN 'legendary'
                WHEN card_type IN ('creator','collab')    THEN 'epic'
                ELSE 'common'
            END
        """))
        conn.commit()
        print(f"[migration] card rarity rework: remapped {legacy} legacy-tier cards to the 4-tier system")
    # Python refinement pass (ORM-safe now): birth bonuses on existing cards
    try:
        from database import SessionLocal as _SL
        from services.cards import apply_birth_bonuses
        _db = _SL()
        try:
            n = apply_birth_bonuses(_db)
            if n:
                print(f"[migration] card rarity rework: {n} cards promoted by birth bonuses")
        finally:
            _db.close()
    except Exception as e:
        print(f"[migration] card birth-bonus pass failed: {e}")


_migrate_card_rarity_rework()


def _backfill_creator_card_art():
    """Pin permanent art on creator cards that still track the live avatar.
    Idempotent and cheap — runs every boot, no-op once all mints have art."""
    try:
        from database import SessionLocal as _SL
        from services.cards import backfill_creator_card_art
        _db = _SL()
        try:
            n = backfill_creator_card_art(_db)
            if n:
                print(f"[migration] pinned permanent art on {n} creator cards")
        finally:
            _db.close()
    except Exception as e:
        print(f"[migration] creator card art backfill failed: {e}")


_backfill_creator_card_art()


def _backfill_missing_creator_avatars():
    """Fill legacy blank PFPs from indexed Vault media; never scans the disk."""
    try:
        from database import SessionLocal as _SL
        from services.creator_avatars import backfill_missing
        _db = _SL()
        try:
            filled = backfill_missing(_db)
            if filled:
                print(f"[migration] assigned automatic avatars to {filled} creators")
        finally:
            _db.close()
    except Exception as e:
        print(f"[migration] creator avatar backfill failed: {e}")


def _backfill_creator_card_visuals():
    """Freeze the accepted editorial-rail recipe onto existing Creator cards."""
    try:
        from database import SessionLocal as _SL
        from services.creator_cards import backfill_creator_visuals
        _db = _SL()
        try:
            result = backfill_creator_visuals(_db)
            if result["prepared"] or result["failed"]:
                print(
                    "[migration] creator visual recipes: "
                    f"{result['prepared']} prepared, {result['failed']} missing eligible art"
                )
        finally:
            _db.close()
    except Exception as e:
        print(f"[migration] creator visual backfill failed: {e}")


_backfill_creator_card_visuals()


def _backfill_cosplay_card_visuals():
    """Give existing creator×character cards their frozen TCG V2 recipe."""
    try:
        from database import SessionLocal as _SL
        from services.cosplay_cards import backfill_cosplay_visuals
        _db = _SL()
        try:
            result = backfill_cosplay_visuals(_db)
            if result["prepared"] or result["failed"]:
                print(
                    "[migration] cosplay visual recipes: "
                    f"{result['prepared']} prepared, {result['failed']} missing eligible art"
                )
        finally:
            _db.close()
    except Exception as e:
        print(f"[migration] cosplay visual backfill failed: {e}")


_backfill_cosplay_card_visuals()


def _backfill_collab_card_visuals():
    """Give existing multi-creator cards their frozen TCG V2 recipe."""
    try:
        from database import SessionLocal as _SL
        from services.collab_cards import backfill_collab_visuals
        _db = _SL()
        try:
            result = backfill_collab_visuals(_db)
            if result["prepared"] or result["failed"]:
                print(
                    "[migration] collab visual recipes: "
                    f"{result['prepared']} prepared, {result['failed']} missing eligible data"
                )
        finally:
            _db.close()
    except Exception as e:
        print(f"[migration] collab visual backfill failed: {e}")


_backfill_collab_card_visuals()


def _backfill_gallery_card_visuals():
    """Give existing Gallery cards their frozen scrapbook recipe."""
    try:
        from database import SessionLocal as _SL
        from services.gallery_cards import backfill_gallery_visuals
        _db = _SL()
        try:
            result = backfill_gallery_visuals(_db)
            if result["prepared"] or result["failed"]:
                print(
                    "[migration] gallery visual recipes: "
                    f"{result['prepared']} prepared, {result['failed']} missing eligible art"
                )
        finally:
            _db.close()
    except Exception as e:
        print(f"[migration] gallery visual backfill failed: {e}")


_backfill_gallery_card_visuals()


def _backfill_bond_card_visuals():
    """Authenticate milestones and prepare existing earned Bond cards."""
    try:
        from database import SessionLocal as _SL
        from services.bond_cards import backfill_existing_bond_visuals
        _db = _SL()
        try:
            result = backfill_existing_bond_visuals(_db)
            if result["prepared"] or result["failed"]:
                print(
                    "[migration] Bond visual recipes: "
                    f"{result['prepared']} prepared, {result['failed']} missing eligible art"
                )
        finally:
            _db.close()
    except Exception as e:
        print(f"[migration] Bond visual backfill failed: {e}")


_backfill_bond_card_visuals()


def _backfill_hof_card_visuals():
    """Give existing Hall of Fame mementos their frozen regal recipe."""
    try:
        from database import SessionLocal as _SL
        from services.hof_cards import backfill_hof_visuals
        _db = _SL()
        try:
            result = backfill_hof_visuals(_db)
            if result["prepared"] or result["failed"]:
                print(
                    "[migration] Hall of Fame visual recipes: "
                    f"{result['prepared']} prepared, {result['failed']} failed reconciliation"
                )
        finally:
            _db.close()
    except Exception as e:
        print(f"[migration] Hall of Fame visual backfill failed: {e}")


_backfill_hof_card_visuals()


def _compute_collection_rarity():
    """Score every card's Collection Rarity Score + R/SR/SSR/UR class at boot.
    Cheap (a few aggregate queries + a pass over the cards). Never blocks boot."""
    try:
        from database import SessionLocal as _SL
        from services.rarity import compute_rarity
        _db = _SL()
        try:
            n = compute_rarity(_db)
            print(f"[startup] scored collection rarity for {n} cards")
        finally:
            _db.close()
    except Exception as e:
        print(f"[startup] collection rarity scoring failed: {e}")


# Rarity is frozen when a TCG V2 printing is published.  Keep the explicit
# recompute endpoint for legacy maintenance, but do not scan engagement across
# a 400k-file Vault while importing the app: doing so prevents the API from
# opening its port for minutes on every launch.


def _backfill_personalities():
    """One-time per creator: give everyone a random personality (seeded, stable) and
    a baseline vulgarity ('dirty mouth') level. Guarded so it never overwrites a
    deliberate choice and only fills what's missing."""
    try:
        from models import Creator
        from services.companion import assign_personality, seed_vulgarity
        db = SessionLocal()
        try:
            # Personality for anyone still unassigned (old 'bold' default)
            pending = db.query(Creator).filter(
                (Creator.personality_assigned == False) | (Creator.personality_assigned == None)  # noqa: E711,E712
            ).all()
            for c in pending:
                assign_personality(c)
            # Vulgarity for anyone still missing it (covers already-personalized creators)
            vpending = db.query(Creator).filter(Creator.vulgarity == None).all()  # noqa: E711
            for c in vpending:
                c.vulgarity = seed_vulgarity(c)
            if pending or vpending:
                db.commit()
                print(f"[personalities] assigned {len(pending)} personalities, "
                      f"{len(vpending)} vulgarity baselines")
        finally:
            db.close()
    except Exception as e:
        print(f"[personalities] backfill skipped: {e}")

_backfill_personalities()


def _migrate_add_indexes():
    """Add performance indexes. Uses CREATE INDEX IF NOT EXISTS — safe to run on every restart.

    Without these indexes SQLite does full table scans. On a collection with thousands
    of images the difference is milliseconds vs hundreds of milliseconds per query.

    Teaching note: to verify indexes on an existing DB, open vault.db in DB Browser for
    SQLite → Database Structure tab → you should see these idx_* entries listed.
    Alternatively run: SELECT name FROM sqlite_master WHERE type='index' ORDER BY name;
    """
    import sqlalchemy
    indexes = [
        # images — gallery_id is the hottest FK (get all images in a gallery)
        "CREATE INDEX IF NOT EXISTS idx_images_gallery_id    ON images(gallery_id)",
        "CREATE INDEX IF NOT EXISTS idx_images_is_video      ON images(is_video)",
        "CREATE INDEX IF NOT EXISTS idx_images_rating        ON images(rating)",
        "CREATE INDEX IF NOT EXISTS idx_images_is_favorite   ON images(is_favorite)",
        "CREATE INDEX IF NOT EXISTS idx_images_ai_tagged     ON images(ai_tagged)",
        "CREATE INDEX IF NOT EXISTS idx_images_last_viewed   ON images(last_viewed_at)",
        # galleries — creator_id FK + common filter columns
        "CREATE INDEX IF NOT EXISTS idx_galleries_creator_id   ON galleries(creator_id)",
        "CREATE INDEX IF NOT EXISTS idx_galleries_library_root ON galleries(library_root_id)",
        "CREATE INDEX IF NOT EXISTS idx_galleries_rating        ON galleries(rating)",
        "CREATE INDEX IF NOT EXISTS idx_galleries_is_favorite   ON galleries(is_favorite)",
        "CREATE INDEX IF NOT EXISTS idx_galleries_updated_at    ON galleries(updated_at)",
        # "Date added" is the default sort of Galleries/Photos/Videos; without
        # these every page sorted the whole table (~0.5s on 440k photos).
        "CREATE INDEX IF NOT EXISTS idx_galleries_created_at    ON galleries(created_at)",
        "CREATE INDEX IF NOT EXISTS idx_images_video_created    ON images(is_video, created_at)",
        "CREATE INDEX IF NOT EXISTS idx_images_created_at       ON images(created_at)",
        # Period dropdown on Photos/Videos counts files per gallery.
        "CREATE INDEX IF NOT EXISTS idx_images_video_gallery    ON images(is_video, gallery_id)",
        # Name sort on Photos/Videos orders by lower(filename).
        "CREATE INDEX IF NOT EXISTS idx_images_video_name       ON images(is_video, lower(filename))",
        # Loading Bay duplicate check looks up same-size vault files per incoming file.
        "CREATE INDEX IF NOT EXISTS idx_images_video_size       ON images(is_video, file_size)",
        # session_logs — FK columns + time ordering (history / stats queries)
        "CREATE INDEX IF NOT EXISTS idx_sessions_gallery_id  ON session_logs(gallery_id)",
        "CREATE INDEX IF NOT EXISTS idx_sessions_creator_id  ON session_logs(creator_id)",
        "CREATE INDEX IF NOT EXISTS idx_sessions_image_id    ON session_logs(image_id)",
        "CREATE INDEX IF NOT EXISTS idx_sessions_logged_at   ON session_logs(logged_at)",
        # xp_events — time ordering for the XP history page
        "CREATE INDEX IF NOT EXISTS idx_xp_events_earned_at  ON xp_events(earned_at)",
        # join tables — second column needs its own index for reverse lookups
        # (primary key covers the first column automatically)
        "CREATE INDEX IF NOT EXISTS idx_image_tags_tag_id         ON image_tags(tag_id)",
        "CREATE INDEX IF NOT EXISTS idx_gallery_tags_tag_id        ON gallery_tags(tag_id)",
        "CREATE INDEX IF NOT EXISTS idx_gallery_creators_creator   ON gallery_creators(creator_id)",
        "CREATE INDEX IF NOT EXISTS idx_image_creators_creator     ON image_creators(creator_id)",
        "CREATE INDEX IF NOT EXISTS idx_playlist_images_image_id   ON playlist_images(image_id)",
        # cards — FK lookups when enriching card data
        "CREATE INDEX IF NOT EXISTS idx_cards_source_image   ON cards(source_image_id)",
        "CREATE INDEX IF NOT EXISTS idx_cards_source_gallery ON cards(source_gallery_id)",
        "CREATE INDEX IF NOT EXISTS idx_cards_source_creator ON cards(source_creator_id)",
        # card_inventory — FK lookup when checking what a user owns
        "CREATE INDEX IF NOT EXISTS idx_card_inv_card_id     ON card_inventory(card_id)",
    ]
    with engine.connect() as conn:
        for sql in indexes:
            try:
                conn.execute(sqlalchemy.text(sql))
                conn.commit()
            except Exception as e:
                print(f"[index migration] unexpected error: {e}")

_migrate_add_indexes()


def _migrate_creator_id_to_m2m():
    """One-time migration: seed gallery_creators from legacy creator_id FK."""
    from models import Gallery, Creator, gallery_creators
    from sqlalchemy import select
    db = SessionLocal()
    try:
        for g in db.query(Gallery).filter(Gallery.creator_id.isnot(None)).all():
            exists = db.execute(
                select(gallery_creators).where(
                    gallery_creators.c.gallery_id == g.id,
                    gallery_creators.c.creator_id == g.creator_id,
                )
            ).first()
            if not exists:
                c = db.query(Creator).filter(Creator.id == g.creator_id).first()
                if c and c not in g.creators:
                    g.creators.append(c)
                    g.is_tagged = True
        db.commit()
    finally:
        db.close()

_migrate_creator_id_to_m2m()

# Run after FK indexes and the legacy creator-link migration, so even a very
# large library stays on the indexed path and every relationship is available.
_backfill_missing_creator_avatars()


def _migrate_creator_rarity():
    """Rename legacy tier values to match the canonical system."""
    import sqlalchemy
    db = SessionLocal()
    try:
        db.execute(sqlalchemy.text("UPDATE creators SET card_rarity='legendary' WHERE card_rarity='mythic'"))
        # celestial (My Queen) retired — merge into Grand Collection tier
        db.execute(sqlalchemy.text("UPDATE creators SET card_rarity='legendary' WHERE card_rarity='celestial'"))
        # relic tier retired — merge into Grand Collection (legendary)
        db.execute(sqlalchemy.text("UPDATE creators SET card_rarity='legendary' WHERE card_rarity='relic'"))
        # Copy display_name → title for existing records (column may not exist on fresh DBs)
        try:
            db.execute(sqlalchemy.text(
                "UPDATE creators SET title = display_name WHERE title IS NULL AND display_name IS NOT NULL"
            ))
        except Exception:
            pass
        db.commit()
    finally:
        db.close()

_migrate_creator_rarity()


def _seed_ai_tag_vocab():
    """Seed the raw WD14/JoyTag vocabulary into tag_vocab_entries for any model
    already downloaded, so upgrading an existing install doesn't change tagging
    behavior — only tags already in the hardcoded map come pre-enabled."""
    import services.ai_tagger as ai_tagger
    db = SessionLocal()
    try:
        if ai_tagger.wd14_is_ready():
            ai_tagger.seed_tag_vocab(db, "wd14")
        if ai_tagger.joytag_is_ready():
            ai_tagger.seed_tag_vocab(db, "joytag")
    finally:
        db.close()

_seed_ai_tag_vocab()

from app_version import APP_VERSION

from contextlib import asynccontextmanager


@asynccontextmanager
async def _lifespan(app):
    # Startup and shutdown handlers are defined further down in this file.
    await _start_hof_schedule()
    await _on_startup()
    yield
    await _stop_hof_schedule()


app = FastAPI(title="The Vault", version=APP_VERSION, lifespan=_lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://localhost:3000"],
    # Mobile: Capacitor APK WebView origins + any private-LAN address (phone on same WiFi).
    # The iOS PWA is same-origin (served from :8000) so it needs no CORS entry.
    allow_origin_regex=(
        r"^(https?://localhost(:\d+)?"
        r"|capacitor://localhost|ionic://localhost"
        r"|https?://(192\.168|10|172\.(1[6-9]|2\d|3[01]))\.[0-9.]+(:\d+)?)$"
    ),
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization"],
    expose_headers=["X-Total-Count"],
)


class _VaryOriginForMasks:
    """Card masks are drawn by the mobile app as cross-origin images. Mark the
    response as varying by Origin so a copy cached without CORS headers is
    never reused for a cross-origin load (which would blank the card art)."""

    def __init__(self, app):
        self.inner = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or not scope["path"].startswith("/api/masks/"):
            return await self.inner(scope, receive, send)

        async def send_with_vary(message):
            if message["type"] == "http.response.start":
                headers = list(message.get("headers") or [])
                if not any(k.lower() == b"vary" for k, _ in headers):
                    headers.append((b"vary", b"Origin"))
                message["headers"] = headers
            await send(message)

        await self.inner(scope, receive, send_with_vary)


app.add_middleware(_VaryOriginForMasks)


# Cache thumbnails aggressively — they're content-addressed by md5 hash
class ThumbsCacheMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        response = await call_next(request)
        if request.url.path.startswith("/thumbs/"):
            response.headers["Cache-Control"] = "public, max-age=604800, immutable"
        return response

app.add_middleware(ThumbsCacheMiddleware)
app.add_middleware(GZipMiddleware, minimum_size=500)


# ── HTTP request logger ───────────────────────────────────────────────────────
# Pure ASGI middleware — writes directly to _LOG_ENTRIES, bypassing the Python
# logging chain entirely so no handler misconfiguration can silence it.

def _log_direct(level: str, msg: str):
    """Thread-safe direct write to the in-memory log deque."""
    global _LOG_SEQ
    with _LOG_LOCK:
        _LOG_ENTRIES.append({
            "seq":   _LOG_SEQ,
            "level": level,
            "ts":    datetime.datetime.now().strftime('%H:%M:%S'),
            "msg":   msg,
        })
        _LOG_SEQ += 1

class _RequestLogMiddleware:
    """Thin ASGI wrapper — logs every /api/ request directly to _LOG_ENTRIES."""
    def __init__(self, app):
        self._app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self._app(scope, receive, send)
            return
        path   = scope.get("path", "")
        method = scope.get("method", "")
        # Only log /api/ calls; skip the SSE stream itself and static assets
        if not path.startswith("/api/") or path == "/api/system/console/stream":
            await self._app(scope, receive, send)
            return
        # Skip video/file range requests — 206 Partial Content fires on every
        # seek and navigation, producing hundreds of identical log lines.
        is_file_request = path.endswith("/file") or "/file?" in path
        status_code = 0
        async def _send(message):
            nonlocal status_code
            if message["type"] == "http.response.start":
                status_code = message.get("status", 0)
            await send(message)
        await self._app(scope, receive, _send)
        # Suppress 206 Partial Content for file routes — these fire on every
        # video seek/navigation and create walls of identical log lines.
        if is_file_request and status_code == 206:
            return
        _log_direct("INFO", f"{method} {path} → {status_code}")

app.add_middleware(_RequestLogMiddleware)


# ── Console log endpoints ─────────────────────────────────────────────────────

@app.get("/api/system/console")
def get_console_log(last: int = 200):
    """Return the last `last` captured log lines as JSON."""
    with _LOG_LOCK:
        entries = list(_LOG_ENTRIES)[-last:]
    return {"entries": entries, "total": len(_LOG_ENTRIES)}


@app.get("/api/system/console/stream")
async def stream_console_log(request: Request):
    """Server-Sent Events stream of log lines.

    On connect: directly injects a 'connected' marker into _LOG_ENTRIES (no
    Python logging chain involved), sends the last 200 buffered lines, then
    polls every 250 ms for new lines.
    Client receives JSON: {seq, level, ts, msg}.
    """
    from fastapi.responses import StreamingResponse
    import json

    # Direct write — guaranteed to appear even if the logging chain is broken
    _log_direct("INFO", f"Console connected — {len(_LOG_ENTRIES)} entries in buffer")

    async def _generate():
        # Seed: last 200 lines including the connected-marker above
        with _LOG_LOCK:
            seed = list(_LOG_ENTRIES)[-200:]

        last_seq = -1
        for entry in seed:
            yield f"data: {json.dumps(entry)}\n\n"
            last_seq = entry["seq"]

        # Live stream — poll every 250 ms, send keepalive comment every ~15 s
        ticks = 0
        while True:
            if await request.is_disconnected():
                break
            with _LOG_LOCK:
                new_entries = [e for e in _LOG_ENTRIES if e["seq"] > last_seq]
            for entry in new_entries:
                yield f"data: {json.dumps(entry)}\n\n"
                last_seq = entry["seq"]
            ticks += 1
            if ticks % 60 == 0:          # every 60 × 250 ms = 15 s
                yield ": keepalive\n\n"  # SSE comment — keeps connection alive
            await asyncio.sleep(0.25)

    return StreamingResponse(
        _generate(),
        media_type="text/event-stream",
        headers={
            "Cache-Control":    "no-cache",
            "X-Accel-Buffering": "no",
            "Connection":       "keep-alive",
        },
    )


async def _start_hof_schedule():
    from services.hof_schedule import run
    app.state.hof_schedule = asyncio.create_task(run())
    # The Arena's Ranked ladder simulates its matches on the same kind of loop.
    from services.arena.ladder_schedule import run as run_ladder
    app.state.arena_ladder = asyncio.create_task(run_ladder())


async def _stop_hof_schedule():
    ladder = getattr(app.state, "arena_ladder", None)
    if ladder:
        ladder.cancel()
        try:
            await ladder
        except asyncio.CancelledError:
            pass
    task = getattr(app.state, "hof_schedule", None)
    if task:
        task.cancel()
        try:
            await task
        except asyncio.CancelledError:
            pass


async def _on_startup():
    """Write a startup banner directly to the log buffer."""
    import platform
    try:
        from services.task_queue import recover_durable_tasks
        recover_durable_tasks()
    except Exception as e:
        _log_direct("WARN", f"Durable Task Q jobs were not restored: {e}")
    try:
        from services.ai_tagger import restore_interrupted_jobs
        restore_interrupted_jobs()
    except Exception as e:
        _log_direct("WARN", f"AI tagging checkpoints were not restored: {e}")
    try:
        from services.scanner import reconcile_gallery_availability
        audit = reconcile_gallery_availability()
        if audit["missing"] or audit["restored"] or audit["roots_repaired"]:
            _log_direct("INFO", f"Gallery availability audit: {audit}")
    except Exception as e:
        _log_direct("WARN", f"Gallery availability audit failed: {e}")
    _log_direct("INFO",
        f"The Vault started — Python {platform.python_version()} · {platform.system()}"
    )
    # Compute the Dashboard's library-wide stats in the background so the first
    # Dashboard load reads them from cache instead of waiting several seconds.
    try:
        import asyncio

        def _warm_dashboard():
            from routers.galleries import vault_stats
            from routers.tags import trending_tags
            db = SessionLocal()
            try:
                vault_stats(db)
                trending_tags(limit=8, days=60, db=db)
                # Tag insights: the pair statistics take ~10 s on a large
                # library, so compute them before anyone opens the widget.
                from services import tag_insights
                tag_insights.taste_profile(db)
                tag_insights.surprising_pairs(db)
                # Collections board, then the traits printed on card faces.
                from services import tcg_collections
                tcg_collections._boards(db)
                from services.card_traits import warm_face_traits
                warm_face_traits(db)
            finally:
                db.close()

        async def _warm():
            try:
                await asyncio.to_thread(_warm_dashboard)
            except Exception as error:
                _log_direct("WARN", f"Dashboard warm-up skipped: {error}")

        asyncio.create_task(_warm())
    except Exception as e:
        _log_direct("WARN", f"Dashboard warm-up not started: {e}")
    # Pre-build any missing video hover clips when that setting is on.
    try:
        from services.hover_clips import start_pregeneration
        start_pregeneration()
    except Exception as e:
        _log_direct("WARN", f"Hover clip pre-generation not started: {e}")
    # Launch the Simulation ("Drama") Mode background engine. It's a cheap no-op
    # while the toggle is off; only spends GPU when simulation_enabled is true.
    try:
        import asyncio
        from services.simulation import sim_engine_loop
        asyncio.create_task(sim_engine_loop())
    except Exception as e:
        _log_direct("WARN", f"simulation engine not started: {e}")
    try:
        import asyncio

        async def _resume_tcg_releases():
            await asyncio.sleep(5)

            def _run():
                from services.tcg_v2 import process_due_releases
                db = SessionLocal()
                try:
                    result = process_due_releases(db)
                    if result["processed"]:
                        _log_direct(
                            "INFO",
                            f"TCG release catch-up processed {len(result['processed'])} month(s); "
                            f"{result['remaining']} remain",
                        )
                finally:
                    db.close()

            try:
                await asyncio.to_thread(_run)
            except Exception as error:
                _log_direct("WARN", f"TCG release catch-up paused: {error}")

        asyncio.create_task(_resume_tcg_releases())
    except Exception as e:
        _log_direct("WARN", f"TCG release catch-up not started: {e}")

app.include_router(galleries.router,     prefix="/api/galleries",     tags=["galleries"])
app.include_router(creators.router,      prefix="/api/creators",      tags=["creators"])
app.include_router(images.router,        prefix="/api/images",        tags=["images"])
app.include_router(tags.router,          prefix="/api/tags",          tags=["tags"])
app.include_router(tag_vocab.router,     prefix="/api/tag-vocab",     tags=["tag-vocab"])
app.include_router(insights_router,      prefix="/api/insights",      tags=["insights"])
app.include_router(dashboard_router,     prefix="/api/dashboard",     tags=["dashboard"])
app.include_router(sessions.router,      prefix="/api/sessions",      tags=["sessions"])
app.include_router(gamification.router,  prefix="/api/gamification",  tags=["gamification"])
app.include_router(scanner.router,       prefix="/api/scanner",       tags=["scanner"])
app.include_router(intake.router,        prefix="/api/intake",        tags=["intake"])
app.include_router(playlists.router,     prefix="/api/playlists",     tags=["playlists"])
app.include_router(funscripts.router,    prefix="/api/funscripts",    tags=["funscripts"])
app.include_router(panel_playlists.router, prefix="/api/panel-playlists", tags=["panel-playlists"])
app.include_router(cards_router)
app.include_router(economy_router)
app.include_router(system_router,            prefix="/api/system",        tags=["system"])
app.include_router(dedup.router,             prefix="/api/dedup",          tags=["dedup"])
app.include_router(tasks.router,             prefix="/api/tasks",          tags=["tasks"])
app.include_router(companion_router,         prefix="/api/companion",      tags=["companion"])
if group_chat_router is not None:
    app.include_router(group_chat_router,    prefix="/api/companion/groups", tags=["group-chat"])
app.include_router(showcase_router,          prefix="/api/creators",       tags=["showcase"])
app.include_router(recap_router,             prefix="/api/recap",          tags=["recap"])
app.include_router(feed.router,              prefix="/api/feed",           tags=["feed"])
app.include_router(relocate_router,          prefix="/api/relocate",       tags=["relocate"])
app.include_router(curation_router,          prefix="/api/curation",       tags=["curation"])
app.include_router(masks_router,             prefix="/api/masks",          tags=["masks"])
app.include_router(tcg_v2_router)
app.include_router(tcg_room_module_router)
app.include_router(tcg_room_router)
app.include_router(tcg_traders_router)
app.include_router(arena_router)
app.include_router(theme_packs.router, prefix="/api/theme-packs", tags=["theme-packs"])

THUMBS_DIR = os.path.join(DATA_DIR, "thumbs")
os.makedirs(THUMBS_DIR, exist_ok=True)
app.mount("/thumbs", StaticFiles(directory=THUMBS_DIR), name="thumbs")

from services.theme_packs import PACK_ROOT
PACK_ROOT.mkdir(parents=True, exist_ok=True)
app.mount("/theme-packs", StaticFiles(directory=str(PACK_ROOT)), name="theme-packs")

# Card foil masks, served the same way thumbs are so any client — the web card
# or the Unreal one — can fetch them as a plain static texture.
MASKS_DIR = os.path.join(DATA_DIR, "masks")
os.makedirs(MASKS_DIR, exist_ok=True)
app.mount("/masks", StaticFiles(directory=MASKS_DIR), name="masks")

from services.foil_maps import foil_maps_dir
FOIL_MAPS_DIR = foil_maps_dir()
app.mount("/foil-maps", StaticFiles(directory=FOIL_MAPS_DIR), name="foil-maps")

@app.get("/api/health")
def health():
    from services.process_restart import INSTANCE_ID
    return {"status": "ok", "app": "The Vault", "instance_id": INSTANCE_ID}


@app.post("/api/debug/seed-credits")
def seed_credits(amount: int = 10000, db: Session = Depends(get_db)):
    """Dev-only: add credits directly to the profile."""
    from services.gamification import get_or_create_profile
    profile = get_or_create_profile(db)
    profile.vault_credits = (profile.vault_credits or 0) + amount
    db.commit()
    return {"vault_credits": profile.vault_credits}


@app.post("/api/debug/level-up")
def debug_level_up(db: Session = Depends(get_db)):
    """Dev-only: set XP to one below the next level threshold.
    The overlay fires when you earn any XP next (spin wheel, rate anything).
    """
    from services.gamification import get_or_create_profile, _compute_level, _xp_for_level
    profile = get_or_create_profile(db)
    next_level = min(profile.level + 1, 100)
    # One XP below the threshold — the very next frontend action crosses it
    profile.total_xp = max(0, _xp_for_level(next_level) - 1)
    new_level, new_title, _ = _compute_level(profile.total_xp)
    profile.level = new_level
    profile.level_title = new_title
    db.commit()
    return {"level": new_level, "title": new_title, "xp_to_next": 1, "total_xp": profile.total_xp}


# ── Serve the mobile PWA (phones on the LAN) ─────────────────────────────────
# A phone on the same WiFi opens http://<pc-ip>:8000/m, taps "Add to Home
# Screen", and gets a fullscreen app that talks to this same server for data.
# It's a separate build (npm run build:pwa → dist-pwa, base '/m/') served under
# /m so it never collides with the desktop app mounted at the root.
# IMPORTANT: registered BEFORE the desktop catch-all below so /m wins.

def _get_mobile_dir():
    if getattr(sys, 'frozen', False):
        return os.path.join(sys._MEIPASS, 'frontend-mobile', 'dist-pwa')
    candidate = os.path.normpath(
        os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'frontend-mobile', 'dist-pwa')
    )
    return candidate if os.path.isdir(candidate) else None

_MOBILE_DIR = _get_mobile_dir()

if _MOBILE_DIR and os.path.isdir(_MOBILE_DIR):
    _m_assets = os.path.join(_MOBILE_DIR, 'assets')
    if os.path.isdir(_m_assets):
        app.mount("/m/assets", StaticFiles(directory=_m_assets), name="mobile-assets")

    # index.html is cached but always revalidated: "no-cache" lets the WebView
    # keep a copy and just ask "still current?" on each load. FileResponse sends
    # an ETag, so unchanged builds get a near-instant 304 (no re-download); only
    # when the build changes does the hashed-chunk index.html actually re-fetch.
    # It must not be cached *immutably* — its chunk names change every build.
    _MOBILE_NO_CACHE = {"Cache-Control": "no-cache"}

    # SPA fallback for everything under /m — serves real files (manifest, icons,
    # sw.js) when they exist, otherwise index.html so React Router takes over.
    @app.get("/m", include_in_schema=False)
    @app.get("/m/{full_path:path}", include_in_schema=False)
    async def _serve_mobile(full_path: str = ""):
        candidate = os.path.join(_MOBILE_DIR, full_path)
        if full_path and os.path.isfile(candidate) and os.path.basename(candidate) != "index.html":
            return FileResponse(candidate)
        return FileResponse(os.path.join(_MOBILE_DIR, "index.html"), headers=_MOBILE_NO_CACHE)


# ── Serve the pre-built React frontend ───────────────────────────────────────
# Active only when frontend/dist/ exists (production build or bundled exe).
# In dev mode the Vite dev-server on :5173 proxies to :8000 instead.

def _get_frontend_dir():
    if getattr(sys, 'frozen', False):
        # PyInstaller bundle — bundled data lives under sys._MEIPASS
        return os.path.join(sys._MEIPASS, 'frontend', 'dist')
    # Dev / CI — look for an already-built dist next to the backend
    candidate = os.path.normpath(
        os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'frontend', 'dist')
    )
    return candidate if os.path.isdir(candidate) else None

_FRONTEND_DIR = _get_frontend_dir()

if _FRONTEND_DIR and os.path.isdir(_FRONTEND_DIR):
    # /assets → Vite's hashed JS/CSS bundles (served efficiently by StaticFiles)
    _assets_dir = os.path.join(_FRONTEND_DIR, 'assets')
    if os.path.isdir(_assets_dir):
        app.mount("/assets", StaticFiles(directory=_assets_dir), name="frontend-assets")

    # index.html is cached but revalidated, never frozen. "no-cache" lets the
    # WebView store a copy and just ask the server "still current?" on each load;
    # FileResponse sends an ETag so an unchanged build answers 304 in well under
    # a millisecond (no re-download). Only when the build changes does it actually
    # re-fetch. It must NOT be cached immutably: its <script> tags point at hashed
    # chunk files (e.g. CreatorList-B2ZZZlqR.js) that change every build, so a
    # frozen index.html would request chunks that no longer exist → "Failed to
    # fetch dynamically imported module". The hashed /assets files themselves stay
    # cached forever (their name changes when their content does).
    _NO_CACHE = {"Cache-Control": "no-cache"}

    # Catch-all SPA route — must be registered LAST so API routes take priority.
    # Known static files (favicon, manifest, etc.) are served directly;
    # everything else returns index.html so React Router handles the path.
    @app.get("/{full_path:path}", include_in_schema=False)
    async def _serve_spa(full_path: str):
        candidate = os.path.join(_FRONTEND_DIR, full_path)
        if full_path and os.path.isfile(candidate) and os.path.basename(candidate) != "index.html":
            return FileResponse(candidate)
        return FileResponse(os.path.join(_FRONTEND_DIR, "index.html"), headers=_NO_CACHE)


if __name__ == "__main__":
    import multiprocessing
    multiprocessing.freeze_support()   # required on Windows for frozen multiprocessing

    if getattr(sys, 'frozen', False):
        # ── Frozen EXE: PyWebView standalone window ───────────────────────────
        # Run uvicorn in a daemon thread, wait until it's ready, then open the
        # app in a native WebView2 (Chromium) window.  The console window is
        # hidden (console=False in vault.spec) so everything is self-contained.

        # Startup errors (e.g. "port 8000 is reserved by Windows") are captured
        # here so the window can show them instead of a blank page. uvicorn logs
        # a bind failure on "uvicorn.error" and then calls sys.exit(1) inside
        # this thread, which would otherwise vanish without a trace.
        _server_errors: list[str] = []

        class _StartupErrorCapture(logging.Handler):
            def emit(self, record):
                if record.levelno >= logging.ERROR:
                    try:
                        _server_errors.append(record.getMessage())
                    except Exception:
                        pass

        logging.getLogger("uvicorn.error").addHandler(_StartupErrorCapture())

        def _run_server():
            # Bind 0.0.0.0 so the mobile app (phone on the same WiFi) can reach the
            # desktop server over LAN. 127.0.0.1 connections (PyWebView) still work.
            try:
                uvicorn.run(app, host="0.0.0.0", port=8000, reload=False,
                            log_config=None)
            except BaseException as exc:  # SystemExit from a failed bind included
                if not isinstance(exc, SystemExit) or exc.code not in (0, None):
                    _server_errors.append(repr(exc))
                raise

        srv_thread = threading.Thread(target=_run_server, daemon=True, name="vault-server")
        srv_thread.start()

        import time, urllib.request, urllib.error, html as _html

        def _server_is_up() -> bool:
            try:
                with urllib.request.urlopen("http://127.0.0.1:8000/api/health", timeout=1) as r:
                    return r.status == 200
            except Exception:
                return False

        _SPLASH_HTML = """<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;height:100%;background:#0e0e0e;color:#cfcfcf;
font-family:'Segoe UI',system-ui,sans-serif;overflow:hidden}
.wrap{height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px}
h1{margin:0;font-weight:600;letter-spacing:.08em;font-size:28px;color:#fff}
.bar{width:220px;height:3px;background:#222;border-radius:3px;overflow:hidden}
.bar i{display:block;width:40%;height:100%;background:#8b5cf6;border-radius:3px;
animation:s 1.2s ease-in-out infinite}
@keyframes s{0%{transform:translateX(-100%)}100%{transform:translateX(250%)}}
p{margin:0;font-size:13px;color:#777}
</style></head><body><div class="wrap"><h1>THE VAULT</h1>
<div class="bar"><i></i></div><p id="msg">Opening the vault…</p></div>
</body></html>"""

        def _error_html(detail: str) -> str:
            port_blocked = "10013" in detail or "10048" in detail or "bind" in detail.lower()
            if port_blocked and "10048" in detail:
                why = ("Port 8000 is already in use by another program "
                       "(often another copy of The Vault that is still closing).")
                fix = ("Close any other running copy of The Vault (check Task Manager "
                       "for <b>vault.exe</b>), then open The Vault again.")
            elif port_blocked:
                why = ("Windows has reserved port 8000 for itself (Hyper-V / WSL / "
                       "Docker reserve random port ranges), so The Vault is not allowed to use it.")
                fix = ("Open <b>PowerShell as Administrator</b> and run these lines, then open The Vault again:"
                       "<pre>net stop winnat\n"
                       "netsh int ipv4 add excludedportrange protocol=tcp startport=8000 numberofports=1\n"
                       "net start winnat</pre>"
                       "The middle line permanently keeps port 8000 free for The Vault.")
            else:
                why = "The Vault's server stopped while starting up."
                fix = "Try opening The Vault again. If it keeps happening, send Claudia the details below."
            return f"""<!doctype html><html><head><meta charset="utf-8"><style>
html,body{{margin:0;min-height:100%;background:#0e0e0e;color:#cfcfcf;
font-family:'Segoe UI',system-ui,sans-serif}}
.wrap{{max-width:720px;margin:0 auto;padding:64px 24px}}
h1{{color:#fff;font-weight:600;margin:0 0 16px}}
p{{line-height:1.6}}
pre{{background:#181818;border:1px solid #2a2a2a;border-radius:8px;padding:12px 14px;
color:#e9d5ff;white-space:pre-wrap;user-select:text}}
code{{color:#888;font-size:12px;white-space:pre-wrap;user-select:text}}
</style></head><body><div class="wrap">
<h1>The Vault couldn't start</h1>
<p>{why}</p><p>{fix}</p>
<p style="margin-top:32px;color:#666">Details</p>
<code>{_html.escape(detail)}</code>
</div></body></html>"""

        def _wait_then_load(window, url):
            # Runs on pywebview's worker thread once the splash window exists.
            # Wait as long as the server thread is alive (big collections can take
            # a while to warm up); the moment /api/health answers, load the app.
            # If the server thread dies first, show why instead of a blank page.
            started = time.monotonic()
            hinted = False
            while True:
                if _server_is_up():
                    window.load_url(url)
                    return
                if not srv_thread.is_alive():
                    if _server_is_up():   # another Vault instance owns :8000
                        window.load_url(url)
                        return
                    detail = "\n".join(_server_errors) or "The server thread exited without an error message."
                    logging.getLogger("vault").error(f"Desktop startup failed: {detail}")
                    window.load_html(_error_html(detail))
                    return
                if not hinted and time.monotonic() - started > 20:
                    hinted = True
                    try:
                        window.evaluate_js(
                            "var m=document.getElementById('msg');"
                            "if(m)m.textContent='Still starting up — large collections take a moment…'")
                    except Exception:
                        pass
                time.sleep(0.25)

        try:
            import webview  # pywebview — installed via requirements.txt

            from desktop_api import VaultDesktopApi
            _api = VaultDesktopApi()

            _wv_storage = os.path.join(DATA_DIR, "webview_data")
            os.makedirs(_wv_storage, exist_ok=True)

            # Cache-busting by URL — the reliable way to never see a stale UI after
            # an update without ever pressing F5.
            #
            # WebView2 keys its cache by the FULL url. If we always load the same
            # url ("http://127.0.0.1:8000") it re-paints the page it last cached
            # for that url on every launch — i.e. the OLD build — and only a manual
            # F5 forces a real re-fetch. So instead we tag the url with the current
            # frontend build id: "?b=<hash of index.html>".
            #   • New build  → new hash → a url WebView2 has never cached → it must
            #     fetch the fresh index.html (and thus the new chunk names). No F5.
            #   • Same build → same url → fully served from cache, so startup speed
            #     and the V8 Code Cache are completely preserved. No perf cost.
            # The "?b=" query is ignored by the SPA route and by React Router; it
            # only changes the cache key. Hashed /assets stay cached immutably.
            _build_id = "0"
            try:
                import hashlib as _hashlib
                _idx = os.path.join(_FRONTEND_DIR, "index.html") if _FRONTEND_DIR else None
                if _idx and os.path.isfile(_idx):
                    with open(_idx, "rb") as _f:
                        _build_id = _hashlib.md5(_f.read()).hexdigest()[:12]
            except Exception:
                pass  # best-effort; a fixed "0" just means no busting this launch

            _app_url = f"http://127.0.0.1:8000/?b={_build_id}"
            # The window opens immediately on a local splash page and only
            # navigates to the app once the server answers /api/health — so it
            # can never show a blank page from loading before the server is up.
            _win = webview.create_window(
                "The Vault",
                html=_SPLASH_HTML,
                width=1440,
                height=900,
                min_size=(1024, 700),
                background_color="#0e0e0e",
                text_select=True,
                js_api=_api,
            )
            _api._win = _win   # back-reference so the API can reach the window
            def _release_native_players():
                threading.Thread(target=_api.desktop_reset_outputs, daemon=True).start()
            _win.events.before_load += _release_native_players
            _win.events.closing += _api._on_closing

            # F5 → reload is handled inside the React app (App.jsx) so the listener
            # is re-attached on every page load. Injecting it once here via
            # evaluate_js only worked until the first reload, which replaced the
            # document and discarded the listener.
            webview.start(_wait_then_load, (_win, _app_url),
                          gui="edgechromium", debug=False, private_mode=False, storage_path=_wv_storage)
            # webview.start() blocks until the window is closed.
            # os._exit() is a hard exit — it kills all threads (including uvicorn's
            # asyncio ThreadPoolExecutor non-daemon threads) instead of waiting for
            # them like sys.exit() does, which left a ghost process in Task Manager.
            import os as _os
            _os._exit(0)

        except Exception as _wv_err:
            # PyWebView unavailable (missing WebView2 runtime, etc.) — fall back
            # to opening the default browser and keeping the server alive.
            logging.getLogger("vault").warning(
                f"PyWebView unavailable ({_wv_err}); falling back to browser."
            )
            import webbrowser
            while srv_thread.is_alive() and not _server_is_up():
                time.sleep(0.25)
            webbrowser.open("http://127.0.0.1:8000")
            srv_thread.join()   # keep process alive while the server runs

    else:
        # Dev mode (start.bat / python main.py): Vite on :5173 proxies to :8000.
        # log_config=None prevents uvicorn from calling dictConfig, which would
        # set propagate=False on the uvicorn logger tree and block its logs from
        # reaching our _vault_handler.  With log_config=None, all loggers use
        # their default propagation (True) so everything flows to root → deque.
        logging.getLogger("vault").info("Server ready — Console connected")
        # Bind 0.0.0.0 so the mobile app can reach the dev server over LAN.
        uvicorn.run(app, host="0.0.0.0", port=8000, reload=False, log_config=None)
