"""Preset Arena lines (rules §9). Not AI.

Files: backend/data/arena/dialogue/<locale>/*.json, each {"events": {event:
{"default": [...], "<personality>": [...], "<personality>_filthy": [...]}}}.
Files are merged in name order, so a later file can add lines for an event.
Tokens: {name}, {card}, {tag}, {player}.
"""
from __future__ import annotations

import json
import random
from functools import lru_cache
from pathlib import Path

DIALOGUE_DIR = Path(__file__).resolve().parents[2] / "data" / "arena" / "dialogue"
LOCALE = "en"
FILTHY_FROM = 60            # vulgarity at or above this prefers the _filthy lines


@lru_cache(maxsize=4)
def _lines(locale: str) -> dict:
    merged: dict[str, dict[str, list[str]]] = {}
    folder = DIALOGUE_DIR / locale
    if not folder.is_dir():
        return merged
    for path in sorted(folder.glob("*.json")):
        try:
            events = json.loads(path.read_text(encoding="utf-8")).get("events", {})
        except (OSError, ValueError):
            continue
        for event, groups in events.items():
            target = merged.setdefault(event, {})
            for group, lines in groups.items():
                target.setdefault(group, []).extend(str(line) for line in lines)
    return merged


class _Tokens(dict):
    def __missing__(self, key):
        return "{" + key + "}"


def line(event: str, *, personality: str | None, vulgarity: int | None, tokens: dict,
         rng: random.Random) -> str | None:
    groups = _lines(LOCALE).get(event)
    if not groups:
        return None
    personality = (personality or "bold").lower()
    options = []
    if (vulgarity or 0) >= FILTHY_FROM:
        options = groups.get(f"{personality}_filthy") or []
    options = options or groups.get(personality) or groups.get("default") or []
    if not options:
        return None
    return rng.choice(options).format_map(_Tokens({k: v for k, v in tokens.items() if v is not None}))
