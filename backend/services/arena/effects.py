"""Card effects (rules §4.6): every Arena card's gameplay comes from the effect
library in data/arena/effects.json. The art is cosmetic; the cost, stat budget
and effect(s) are rolled once per card and frozen in arena_card_effects, so a
card always plays the same.

Roll: from the templates its rarity may have (live ones only), weighted by the
card's face traits (a rope picture leans to Tied up). A card with no effect
gets a cost from the rarity's cost weights. Rarity sets efficiency: more stats
per energy, never a fixed cost.
"""
from __future__ import annotations

import json
import logging
import os
import random
from datetime import datetime

from sqlalchemy.orm import Session

log = logging.getLogger(__name__)
LIBRARY_PATH = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))),
                            "data", "arena", "effects.json")
GIRL_ROLES = {"scene", "cosplay", "collab"}
TRAIT_WEIGHT = 4          # each matching trait adds this to a template's weight (base 1)
# Device actions reuse the battle's Calm / Shift / Dare machinery.
DEVICE_ACTIONS = {"pattern_lock": "shift", "dare": "dare", "overclock": "overdrive"}
# These take over the whole card too (never paired with a second effect).
SOLO = set(DEVICE_ACTIONS) | {"counter"}
_LIB: dict = {"mtime": None, "data": None}


def library() -> dict:
    try:
        mtime = os.path.getmtime(LIBRARY_PATH)
    except OSError:
        return {"templates": [], "version": 0}
    if _LIB["mtime"] != mtime:
        with open(LIBRARY_PATH, encoding="utf-8") as fh:
            data = json.load(fh)
        data["by_id"] = {t["id"]: t for t in data["templates"]}
        _LIB.update(mtime=mtime, data=data)
    return _LIB["data"]


def template(effect_id: str) -> dict | None:
    return library()["by_id"].get(effect_id)


def _kind(role: str) -> str | None:
    return "girl" if role in GIRL_ROLES else "skill" if role == "gallery" else None


def _weighted(rng: random.Random, items: list, weights: list):
    total = sum(weights)
    if total <= 0:
        return None
    pick = rng.uniform(0, total)
    for item, w in zip(items, weights):
        pick -= w
        if pick <= 0:
            return item
    return items[-1]


def roll(profile: dict) -> dict | None:
    """{cost, tax, effects: [{id, value, turns, seconds, speed}]} for a deck card, or None (Leaders, Bond, HOF)."""
    kind = _kind(profile.get("role"))
    if not kind:
        return None
    lib = library()
    rarity = profile.get("rarity", "C")
    rng = random.Random(f"{profile['card_id']}:effects:{lib.get('version', 1)}")
    traits = set(profile.get("traits") or [])
    effects: list[dict] = []
    if rng.random() < lib["effect_chance"].get(rarity, 1.0):
        pool = [t for t in lib["templates"] if t.get("live") and rarity in t["tiers"] and t["kind"] in (kind, "any")]
        for _ in range(lib["effect_count"].get(rarity, 1)):
            options = [t for t in pool if t["id"] not in {e["id"] for e in effects}]
            # Device actions and Counter take over the whole card: never paired.
            if effects:
                options = [t for t in options if t["id"] not in SOLO and effects[0]["id"] not in SOLO]
            if not options:
                break
            weights = [1 + TRAIT_WEIGHT * len(traits & set(t.get("tags") or [])) for t in options]
            chosen = _weighted(rng, options, weights)
            tier = chosen["tiers"][rarity]
            effects.append({"id": chosen["id"], **{k: v for k, v in tier.items() if k not in ("cost", "tax")}})
    if effects:
        tiers = [template(e["id"])["tiers"][rarity] for e in effects]
        cost = max(t["cost"] for t in tiers)
        tax = sum(t.get("tax", 0) for t in tiers) * (0.7 if len(tiers) > 1 else 1)
    else:
        weights = lib["cost_weights"][rarity]
        cost = int(_weighted(rng, list(weights), list(weights.values())))
        tax = 0.0
    return {"cost": int(cost), "tax": round(tax, 3), "effects": effects, "version": lib.get("version", 1)}


def assign(db: Session | None, profiles: dict[int, dict]) -> None:
    """Give each deck card its frozen roll (rolling and saving the ones that have none yet)."""
    from models import ArenaCardEffect
    wanted = {cid: p for cid, p in profiles.items() if _kind(p.get("role"))}
    if not wanted:
        return
    saved: dict[int, dict] = {}
    if db is not None:
        for row in db.query(ArenaCardEffect).filter(ArenaCardEffect.card_id.in_(list(wanted))).all():
            try:
                saved[row.card_id] = json.loads(row.data)
            except ValueError:
                pass
    fresh = {}
    for cid, prof in wanted.items():
        data = saved.get(cid)
        stale = data is not None and data.get("version") != library().get("version", 1)
        if data is None or stale or any(not (template(e["id"]) or {}).get("live") for e in data.get("effects", [])):
            data = roll(prof)
            fresh[cid] = data
        apply_roll(prof, data)
    if db is not None and fresh:
        version = library().get("version", 1)
        savepoint = db.begin_nested()
        try:
            for cid, data in fresh.items():
                db.merge(ArenaCardEffect(card_id=cid, version=version, data=json.dumps(data), rolled_at=datetime.utcnow()))
            savepoint.commit()
        except Exception:  # noqa: BLE001 — a read-only DB still plays the same rolls
            savepoint.rollback()
            log.warning("Arena: could not save %d card effect rolls", len(fresh))


def rolls_for(db: Session, cards: list) -> dict[int, dict | None]:
    """Each catalogue card's roll without building full profiles (her deck builder):
    the frozen roll if there is one, else the same roll a profile would get."""
    from models import ArenaCardEffect
    from services.arena.cards import ARENA_TYPE, _enum, _trait_names, card_rarity
    ids = [c.id for c in cards]
    version = library().get("version", 1)
    saved = {}
    for r in (db.query(ArenaCardEffect).filter(ArenaCardEffect.card_id.in_(ids)).all() if ids else []):
        try:
            data = json.loads(r.data)
        except ValueError:
            continue
        live = all((template(e["id"]) or {}).get("live") for e in data.get("effects", []))
        if data.get("version") == version and live:     # an older library's roll gets re-rolled
            saved[r.card_id] = data
    out = {}
    for card in cards:
        if card.id in saved:
            out[card.id] = saved[card.id]
            continue
        out[card.id] = roll({"card_id": card.id, "role": ARENA_TYPE.get(_enum(card.card_type)),
                             "rarity": card_rarity(card), "traits": _trait_names(card.face_traits)})
    return out


def costs_for(db: Session, cards: list) -> dict[int, int]:
    """Energy cost of catalogue cards without building full profiles (her deck's curve)."""
    from services.arena.cards import COST, card_rarity
    rolls = rolls_for(db, cards)
    return {c.id: (rolls[c.id] or {}).get("cost") or COST[card_rarity(c)] for c in cards}


def apply_roll(prof: dict, data: dict | None) -> None:
    """Put a roll onto a profile: cost, tax, effects, and a Gallery's photo dump sized by its cost."""
    if not data:
        return
    prof["cost"] = data["cost"]
    prof["tax"] = data.get("tax", 0)
    prof["effects"] = data.get("effects", [])
    if prof["role"] == "gallery":
        if any(e["id"] in SOLO for e in prof["effects"]):
            prof["hits"] = [0]          # its photos play during the device action / it only blocks
        else:
            n = max(1, len(prof.get("files") or []) or len(prof.get("hits") or [1]))
            total = gallery_damage(prof)
            prof["hits"] = [total // n + (1 if k < total % n else 0) for k in range(n)]


def efficiency(rarity: str) -> float:
    return library().get("efficiency", {}).get(rarity, 1.0)


def stat_budget(cost: int, rarity: str, tax: float) -> tuple[int, int]:
    """(attack, composure) for a girl: about 2 attack and 3 Composure per energy, × rarity efficiency, minus the effect's share."""
    k = efficiency(rarity) * (1 - tax)
    return max(1, round((2 * cost + 1) * k)), max(2, round((3 * cost + 3) * k))


def gallery_damage(prof: dict) -> int:
    return max(1, round((3 * prof["cost"] + 2) * efficiency(prof.get("rarity", "C")) * (1 - prof.get("tax", 0))))


def effect_lines(card: dict) -> list[str]:
    """'Name — what it does' per effect (the hover panel shows the name as a pill)."""
    out = []
    for eff in card.get("effects") or []:
        tpl = template(eff["id"])
        if not tpl:
            continue
        text = tpl.get("text_girl") if card.get("role") != "gallery" and tpl.get("text_girl") else tpl["text"]
        for key in ("value", "turns", "seconds", "speed"):
            if key in eff:
                text = text.replace("{" + key + "}", str(eff[key]))
        if "(s)" in text:
            text = text.replace("next 1 attack(s)", "next attack").replace("(s)", "" if eff.get("turns", 2) == 1 else "s")
        out.append(f"{tpl['name']} — {text}")
    return out


def target_kind(card: dict) -> str | None:
    """The first effect that aims at someone decides who you pick."""
    for eff in card.get("effects") or []:
        tpl = template(eff["id"])
        if tpl and tpl.get("target") and tpl.get("trigger") == "play":
            return tpl["target"]
    return None


def device_action(card: dict) -> tuple[str, dict] | None:
    for eff in card.get("effects") or []:
        if eff["id"] in DEVICE_ACTIONS:
            return eff["id"], eff
    return None


def has(card: dict, effect_id: str) -> dict | None:
    return next((e for e in card.get("effects") or [] if e["id"] == effect_id), None)
