"""Creator love for the Arena (stat C, rules §4.5), cached.

services.rarity.love_scores walks every gallery and can take half a minute on a
big library, far too slow for a match start. Serve the last result at once and
refresh it in the background (stale-while-revalidate); the scheduler warms it
shortly after startup. Only a match before the first warm-up waits.
"""
from __future__ import annotations

import logging
import threading
import time

from sqlalchemy.orm import Session

LOVE_CACHE_SECONDS = 1800
_CACHE: dict = {"at": 0.0, "data": None, "refreshing": False}
_LOCK = threading.Lock()
_COMPUTE = threading.Lock()


def _compute(db: Session) -> dict[int, float]:
    from services.rarity import love_scores
    data = love_scores(db)
    _CACHE.update(at=time.time(), data=data)
    return data


def _refresh_in_background() -> None:
    with _LOCK:
        if _CACHE["refreshing"]:
            return
        _CACHE["refreshing"] = True

    def run():
        from database import SessionLocal
        db = SessionLocal()
        try:
            with _COMPUTE:
                _compute(db)
        except Exception:  # noqa: BLE001 — love only adds Composure; a miss keeps the old values
            logging.getLogger(__name__).exception("Arena love refresh failed")
        finally:
            db.close()
            _CACHE["refreshing"] = False

    threading.Thread(target=run, name="arena-love", daemon=True).start()


def warm_love() -> None:
    if _CACHE["data"] is None:
        _refresh_in_background()


def creator_love(db: Session) -> dict[int, float]:
    """creator_id → love 0..1."""
    data = _CACHE["data"]
    if data is not None:
        if time.time() - _CACHE["at"] >= LOVE_CACHE_SECONDS:
            _refresh_in_background()
        return data
    with _COMPUTE:
        if _CACHE["data"] is not None:
            return _CACHE["data"]
        return _compute(db)
