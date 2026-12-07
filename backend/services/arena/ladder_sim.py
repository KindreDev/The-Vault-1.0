"""The simulated Ranked ladder (rules §8.2): creators play each other in the
background on the real battle engine, resolved instantly, no content shown.

Each creator's deck is built once per season from her real catalogue and
cached on her ladder row (files stripped), so a simulated match is pure engine
work. Runs from ladder_schedule.py, never from a page read. All (tune).
"""
from __future__ import annotations

import json
import random
from datetime import datetime

from sqlalchemy.orm import Session

from models import ArenaLadder
from services.arena import engine, ranked

BATCH = 12                    # matches per background tick (every 15 min ≈ 4 per creator per day)
PAIR_WINDOW = 3               # opponents come from this many places above or below
MAX_STEPS = 600
DECK_KEYS = ("card_id", "role", "card_type", "rarity", "cost", "spice", "creators", "hits", "tick", "turns", "prestige", "hof",
             "traits", "personality")


def _strip(profile: dict) -> dict:
    out = {k: profile.get(k) for k in DECK_KEYS if k in profile}
    out["files"] = []
    return out


def sim_deck(db: Session, row: ArenaLadder, season: str) -> dict | None:
    if row.deck_json and row.deck_season == season:
        return json.loads(row.deck_json)
    from services.arena.opponents import build_her_deck
    try:
        her = build_her_deck(db, row.creator_id, random.Random(f"{season}:{row.creator_id}"))
    except Exception:  # noqa: BLE001 — a creator whose catalogue can't build a deck sits this season out
        return None
    profiles = her["profiles"]
    deck = {"cards": [_strip(profiles[c]) for c in her["deck"] if c in profiles],
            "leader": _strip(profiles[her["leader_card_id"]]) if her.get("leader_card_id") in profiles else None}
    if len(deck["cards"]) < 10:
        return None
    row.deck_json = json.dumps(deck)
    row.deck_season = season
    return deck


def _player_side_turn(state: dict, rng: random.Random) -> dict:
    """A plain greedy pilot for whichever creator sits in the player's seat."""
    pending = state["pending"]
    if pending:
        if pending.get("kind") == "hof" and pending.get("stage") == "choose":
            return {"type": "hof", "ability": "assist"}
        if pending.get("stage") == "cover":
            return {"type": "cover", "uid": None}
        if pending.get("stage") == "choose":
            speeds = pending.get("speeds") or [0.5]
            return {"type": "choose", "pattern": {"speed": speeds[len(speeds) // 2]}}
        return {"type": "resolve"}
    if engine.can_open_window(state):
        return {"type": "open_window"}
    legal = [u for u in state["player"]["hand"] if engine.playable(state, "player", u)]
    if legal:
        from services.arena import fx
        uid = max(legal, key=lambda u: state["cards"][u].get("attack", 0) * 2.5 + sum(state["cards"][u]["hits"]))
        return {"type": "play", "uid": uid, "target": fx.pick_target(state, "player", uid)}
    ready = [sl for sl in state["player"]["field"] if engine.can_attack(state, "player", sl)]
    if ready:
        targets = engine.attack_targets(state, "player")
        return {"type": "attack", "uid": ready[0]["uid"], "target": None if targets["face"] else targets["performers"][0]}
    return {"type": "end_turn"}


def simulate(a: ArenaLadder, a_deck: dict, b: ArenaLadder, b_deck: dict, seed: int) -> tuple[str, int, str]:
    """Returns (winner key, rounds, reason). Strength comes from ladder points (Power Level seeded)."""
    rng = random.Random(seed)
    # Random seats so going first is no edge for either side.
    first, second = (a, a_deck), (b, b_deck)
    if rng.random() < 0.5:
        first, second = second, first
    (p_row, p_deck), (h_row, h_deck) = first, second
    state, _ = engine.new_state(seed=seed, difficulty="normal",
                                opponent={"id": h_row.creator_id, "name": "", "personality": "bold"},
                                player_cards=p_deck["cards"], her_cards=h_deck["cards"],
                                player_leader=p_deck.get("leader"), her_leader=h_deck.get("leader"),
                                taste={})
    # Off-screen sims keep strength in Stamina: ladder points decide it on both sides.
    state["player"]["hp"] = state["player"]["max"] = 90 + p_row.points // 20
    state["her"]["hp"] = state["her"]["max"] = 90 + h_row.points // 20
    for _ in range(MAX_STEPS):
        if state["phase"] == "ended":
            break
        state, _ = engine.apply(state, _player_side_turn(state, rng))
    result = state["result"] or {"winner": "her", "reason": "timeout"}
    winner = p_row.key if result["winner"] == "player" else h_row.key
    return winner, state["round"], result["reason"]


def run_batch(db: Session, count: int = BATCH, now: datetime | None = None) -> int:
    ranked.ensure_ladder(db)
    season = ranked.season_key(now)
    rows = (db.query(ArenaLadder).filter(ArenaLadder.key != ranked.PLAYER)
            .order_by(ArenaLadder.points.desc(), ArenaLadder.key).all())
    if len(rows) < 2:
        return 0
    rng = random.Random(f"{season}:{(now or datetime.utcnow()).isoformat()}")
    played = 0
    for _ in range(count * 3):
        if played >= count:
            break
        i = rng.randrange(len(rows))
        j = min(len(rows) - 1, max(0, i + rng.choice([d for d in range(-PAIR_WINDOW, PAIR_WINDOW + 1) if d])))
        if i == j:
            continue
        a, b = rows[i], rows[j]
        a_deck, b_deck = sim_deck(db, a, season), sim_deck(db, b, season)
        if not a_deck or not b_deck:
            continue
        winner_key, rounds, reason = simulate(a, a_deck, b, b_deck, rng.randrange(1, 2 ** 31))
        winner, loser = (a, b) if winner_key == a.key else (b, a)
        ranked.apply_result(db, winner, loser, rounds=rounds, reason=reason)
        played += 1
    db.flush()
    return played
