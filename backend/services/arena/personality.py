"""Arena M4: her personality on the board (rules §6.8, §9, §10.4).

Moods, taunts and her play style per personality. Pure data and helpers; the
engine reads them. Portrait and palette lookups (which need the database) live
in services/arena/content.py. All (tune).
"""
from __future__ import annotations

import random

# ── Moods ─────────────────────────────────────────────────────────────────────
MOODS = ("neutral", "soft", "horny", "angry")
MOOD_TURNS = 2                       # a mood lasts this many of her turns, then she calms down
HER_DAMAGE = {"neutral": 1.0, "soft": 0.9, "horny": 1.1, "angry": 0.8}    # angry = sloppy
DAMAGE_TAKEN = {"neutral": 1.0, "soft": 1.0, "horny": 1.1, "angry": 1.0}  # horny = she lets you in
BREAK_BELOW = 25                     # "about to break" portrait under this Composure (display only)

# ── Taunts ────────────────────────────────────────────────────────────────────
TAUNT_KINDS = ("praise", "tease", "provoke", "flirt")
TAUNT_OPTIONS = 3
TAUNT_LINES = {
    "praise": ["You're the hottest girl I've ever gooned to.", "I'd lose to you a hundred times and thank you.",
               "Every set you post ruins my week. In a good way."],
    "tease": ["Is that all? I've seen you do better.", "You're getting wet from this, aren't you?",
              "Admit it, you like watching me hold out."],
    "provoke": ["Your last set was boring as fuck.", "I've cum harder to girls with half your followers.",
                "You're not even trying. Pathetic."],
    "flirt": ["Sit on my face after this.", "I want to fill you up when I win.",
              "Take it off. All of it. Now."],
}
# (works, fails, backfires) weights per personality and taunt kind.
_W = {"like": (6, 3, 1), "ok": (4, 4, 2), "meh": (2, 5, 3), "hate": (1, 4, 5)}
TAUNT_TASTE = {
    "warm":     {"praise": "like", "tease": "ok",   "provoke": "hate", "flirt": "ok"},
    "mommy":    {"praise": "like", "tease": "ok",   "provoke": "meh",  "flirt": "ok"},
    "deredere": {"praise": "like", "tease": "ok",   "provoke": "hate", "flirt": "like"},
    "shy":      {"praise": "like", "tease": "meh",  "provoke": "hate", "flirt": "meh"},
    "dandere":  {"praise": "like", "tease": "meh",  "provoke": "hate", "flirt": "meh"},
    "playful":  {"praise": "ok",   "tease": "like", "provoke": "ok",   "flirt": "like"},
    "teasing":  {"praise": "meh",  "tease": "like", "provoke": "ok",   "flirt": "ok"},
    "tsundere": {"praise": "hate", "tease": "ok",   "provoke": "like", "flirt": "meh"},
    "kuudere":  {"praise": "meh",  "tease": "like", "provoke": "meh",  "flirt": "meh"},
    "cold":     {"praise": "meh",  "tease": "meh",  "provoke": "meh",  "flirt": "hate"},
    "bold":     {"praise": "ok",   "tease": "ok",   "provoke": "like", "flirt": "like"},
    "dominant": {"praise": "like", "tease": "meh",  "provoke": "hate", "flirt": "ok"},
    "yandere":  {"praise": "like", "tease": "hate", "provoke": "ok",   "flirt": "like"},
}
MOOD_SHIFT = {"soft": (2, -1, -1), "angry": (-1, 0, 2), "horny": (1, -1, 0), "neutral": (0, 0, 0)}
TAUNT_EFFECT = {        # what a working taunt does
    "praise":  {"mood": "soft"},
    "tease":   {"mood": "horny", "damage": 8},
    "flirt":   {"mood": "horny", "damage": 5},
    "provoke": {"mood": "angry"},
}
TAUNT_FAIL_COST = 3     # a failed taunt costs you this much Stamina ("nice try, loser")
MILK_SECONDS = 15       # a backfire: she skips her cards and milks you at full speed
MILK_DAMAGE = 8


def roll_taunts(rng: random.Random) -> list[dict]:
    kinds = rng.sample(TAUNT_KINDS, TAUNT_OPTIONS)
    return [{"kind": k, "text": rng.choice(TAUNT_LINES[k])} for k in kinds]


def taunt_outcome(personality: str | None, mood: str, kind: str, rng: random.Random) -> str:
    taste = TAUNT_TASTE.get((personality or "").lower(), TAUNT_TASTE["bold"]).get(kind, "ok")
    weights = [max(0.5, w + s) for w, s in zip(_W[taste], MOOD_SHIFT.get(mood, (0, 0, 0)))]
    return rng.choices(("works", "fails", "backfires"), weights=weights)[0]


def beg_mood_weights(weights: dict[str, float], mood: str) -> dict[str, float]:
    """Soft makes mercy likelier, angry makes refusals likelier."""
    out = dict(weights)
    if mood == "soft" and "mercy" in out:
        out["mercy"] *= 2
    if mood == "angry":
        for key in ("ignore", "finish"):
            if key in out:
                out[key] *= 2
    return out


# ── Her play style ────────────────────────────────────────────────────────────
STYLE = {
    "dominant": "aggressive", "bold": "aggressive",
    "shy": "defensive", "dandere": "defensive", "kuudere": "defensive",
    "teasing": "chains", "playful": "chains",
    "cold": "efficient", "tsundere": "tsundere", "yandere": "yandere",
    "warm": "balanced", "mommy": "balanced", "deredere": "balanced",
}
DEFENSIVE_PLAYS = 1           # defensive girls play one card a turn and lean on performers
CHAIN_BONUS = 1.4             # chains style values galleries and collabs higher
YANDERE_RAMP = 0.03           # yandere: +3% damage per round...
YANDERE_CAP = 0.3             # ...up to +30%
YANDERE_SNAP_ROUND = 6        # and she plays all-out from round 6


def style_for(personality: str | None, round_no: int) -> str:
    style = STYLE.get((personality or "").lower(), "balanced")
    if style == "tsundere":
        return "aggressive" if round_no % 2 == 0 else "defensive"
    if style == "yandere":
        return "aggressive" if round_no >= YANDERE_SNAP_ROUND else "balanced"
    return style


def yandere_bonus(personality: str | None, round_no: int) -> float:
    if (personality or "").lower() != "yandere":
        return 1.0
    return 1 + min(YANDERE_CAP, YANDERE_RAMP * max(0, round_no - 1))
