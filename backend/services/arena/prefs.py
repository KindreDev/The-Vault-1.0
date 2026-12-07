"""Arena preferences, kept beside the database (like arena_counts.json).

hide_male_artists: artist creators whose Gender is Male never show up as
opponents, in Ranked matchmaking, on the leaderboard or in the results feed.
They still play their background ladder matches, unseen.
"""
from __future__ import annotations

import json
import os

from sqlalchemy import func
from sqlalchemy.orm import Session

from models import Creator, CreatorType

DEFAULTS = {"hide_male_artists": False, "tutorial_done": False}


def _path() -> str:
    from database import DB_PATH
    return os.path.join(os.path.dirname(os.path.abspath(DB_PATH)), "arena_settings.json")


def get() -> dict:
    try:
        with open(_path(), encoding="utf-8") as fh:
            stored = json.load(fh)
    except (OSError, ValueError):
        stored = {}
    return {k: type(v)(stored.get(k, v)) for k, v in DEFAULTS.items()}


def update(changes: dict) -> dict:
    prefs = get()
    for key, value in changes.items():
        if key in DEFAULTS and value is not None:
            prefs[key] = type(DEFAULTS[key])(value)
    tmp = _path() + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(prefs, fh, indent=2)
    os.replace(tmp, _path())
    return prefs


def excluded_creator_ids(db: Session) -> set[int]:
    """Creators the player keeps out of the Arena."""
    if not get()["hide_male_artists"]:
        return set()
    rows = (db.query(Creator.id).filter(Creator.creator_type == CreatorType.artist,
                                        func.lower(func.trim(Creator.gender)) == "male").all())
    return {cid for (cid,) in rows}
