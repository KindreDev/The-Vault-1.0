"""The guided first match (Ricardo 2026-12-03).

A real battle on the real engine, set up so it teaches and can't be lost:
- the opponent is the creator you love most (who has enough cards),
- your deck is fixed: cards you own, in a fixed draw order, cheap enough for
  each turn's energy, one Scene flipped into a Shift,
- she has 60 Stamina, hits softly, plays one cheap girl a turn, never Covers,
  always attacks you and never opens her climax window,
- your Stamina can't reach 0 and an early cum is logged but doesn't end it.

The client's coach (TutorialCoach.jsx) walks through it step by step, using
the card uids in state["tutorial"]["cards"]. Tutorial matches are not counted
in the record, History, Ranked or creator progress.
"""
from __future__ import annotations

import json
import random

from sqlalchemy.orm import Session

from models import ArenaMatch, Card, Creator
from services.arena import engine
from services.arena.cards import build_profiles, owned_cards
from services.arena.content import best_content, her_palette, mood_portraits
from services.arena.opponents import MIN_DISTINCT, catalogue_counts, her_catalogue_cards

HER_STAMINA = 60
HER_DAMAGE = 0.8
DIFFICULTY = "easy"
PERFORMER = ("scene", "cosplay", "collab")
# Your draw order: the opening hand (4 cards), then one draw per turn.
#   slot     role       max cost
SCRIPT = [("A", "performer", 1), ("B", "gallery", 2), ("C", "performer", 2), ("D", "shift", 2),
          ("E", "performer", 3), ("F", "gallery", 3), ("G", "performer", 2), ("H", "performer", 3),
          ("I", "gallery", 3), ("J", "performer", 3), ("K", "performer", 3), ("L", "gallery", 3)]
QUIET_KEYWORDS = {"eager", "insatiable", "relentless", "bratty"}   # keep the script predictable


def _opponent_id(db: Session) -> int:
    from services.arena.love import creator_love
    from services.arena.prefs import excluded_creator_ids
    counts = catalogue_counts(db)
    hidden = excluded_creator_ids(db)
    fightable = [cid for cid, n in counts.items() if n >= MIN_DISTINCT and cid not in hidden]
    if not fightable:
        raise ValueError("No creator has enough cards for a match yet")
    love = creator_love(db)
    return max(fightable, key=lambda cid: (love.get(cid, 0.0), -cid))


def _pick_deck(profiles: dict[int, dict]) -> tuple[dict | None, list[tuple[str, dict, int]]]:
    """(leader, [(slot, profile, cost), ...]) from the cards you own."""
    by_role: dict[str, list[dict]] = {}
    for prof in profiles.values():
        by_role.setdefault(prof["role"], []).append(prof)
    for cards in by_role.values():
        cards.sort(key=lambda p: (p["cost"], p["card_id"]))
    performers = [p for r in PERFORMER for p in by_role.get(r, [])]
    performers.sort(key=lambda p: (p["cost"], p["card_id"]))
    scenes = by_role.get("scene", [])
    galleries = by_role.get("gallery", [])
    if len(performers) < 3:
        raise ValueError("The tutorial needs at least 3 Scene, Cosplay or Collab cards in your collection")
    used: set[int] = set()

    def take(pool):
        for prof in pool:
            if prof["card_id"] not in used:
                used.add(prof["card_id"])
                return prof
        return None

    out = []
    for slot, kind, cost in SCRIPT:
        if kind == "performer":
            prof = take(performers)
        elif kind == "gallery":
            prof = take(galleries) or take(performers)
        else:   # the Shift: a Scene that isn't needed as a girl
            prof = take(list(reversed(scenes))) or take(performers)
        if prof is None:
            prof = take(performers) or performers[len(out) % len(performers)]
        out.append((slot, prof, min(prof["cost"], cost)))
    leaders = by_role.get("leader", [])
    leader = max(leaders, key=lambda p: (p["cost"], p["card_id"])) if leaders else None
    return leader, out


def start_tutorial(db: Session) -> dict:
    from services.arena import matches
    if matches.active_match(db):
        raise ValueError("Finish or surrender your current match first")
    opponent_id = _opponent_id(db)
    creator = db.get(Creator, opponent_id)

    owned = [card for card, _ in owned_cards(db)]
    player_profiles = build_profiles(db, owned)
    leader, script = _pick_deck(player_profiles)

    # Her side: her cheapest girls only, so she builds a board you can fight.
    her_cards = her_catalogue_cards(db, opponent_id)
    her_profiles = build_profiles(db, her_cards)
    her_girls = sorted((p for p in her_profiles.values() if p["role"] in PERFORMER), key=lambda p: (p["cost"], p["card_id"]))
    if len(her_girls) < 3:
        raise ValueError("She doesn't have enough girls for the tutorial")
    her_deck = [her_girls[i % min(len(her_girls), 8)] for i in range(14)]

    from services.arena.love import creator_love
    love = creator_love(db)
    for prof in list(player_profiles.values()) + list(her_profiles.values()):
        prof["love"] = max((love.get(c, 0.0) for c in prof["creators"]), default=0.0)

    seed = random.SystemRandom().randrange(1, 2 ** 31)
    state, events = engine.new_state(
        seed=seed, difficulty=DIFFICULTY, opponent=matches._opponent(creator),
        player_cards=[prof for _, prof, _ in script], her_cards=her_deck,
        player_leader=leader, her_leader=None, taste={},
        her_best=best_content(db, opponent_id, deck_file_ids=[f["id"] for p in her_deck for f in p["files"]], limit=6),
        power={}, her_damage=HER_DAMAGE,
    )
    _script_state(state, script)
    state["opponent"]["level"] = 0
    state["opponent"]["hof_rank"] = None
    state["opponent"]["palette"] = her_palette(db, opponent_id)
    state["opponent"]["portraits"] = {m: p["url"] for m, p in mood_portraits(db, opponent_id).items()}
    state["opponent"]["crowns"] = 0

    faces = matches._faces(db, [c["card_id"] for c in state["cards"].values()])
    match = ArenaMatch(mode="tutorial", opponent_id=opponent_id, deck_id=None, difficulty=DIFFICULTY,
                       status="active", seed=seed, state_json=json.dumps(state), cards_json=json.dumps(faces))
    db.add(match)
    db.commit()
    line = matches._pick_line(state, events, faces, random.Random(f"{seed}:line:0"))
    return matches._payload(match, state, faces=faces, events=events, line=line)


def _script_state(state: dict, script: list[tuple[str, dict, int]]):
    """Fixed draw order, fixed costs, one Shift, a soft opponent."""
    p, her = state["player"], state["her"]
    # new_state shuffled and dealt; put the player's cards back in script order.
    uids = sorted(p["hand"] + p["deck"], key=lambda u: int(u[1:]))
    slots = {}
    for uid, (slot, _, cost) in zip(uids, script):
        card = state["cards"][uid]
        card["cost"] = cost
        card.pop("action", None)
        slots[slot] = uid
    state["cards"][slots["D"]]["action"] = "shift"
    p["hand"], p["deck"] = uids[:engine.START_HAND_PLAYER], uids[engine.START_HAND_PLAYER:]
    for uid in her["hand"] + her["deck"]:
        card = state["cards"][uid]
        card["cost"] = min(card["cost"], 2)
    engine._card_texts(state)
    for card in state["cards"].values():
        if card.get("keywords"):
            card["keywords"] = [k for k in card["keywords"] if k not in QUIET_KEYWORDS]
            card["text"] = [line for line in card["text"] if not any(line.startswith(k.title() + " —") for k in QUIET_KEYWORDS)]
    her["hp"] = her["max"] = HER_STAMINA
    state["flags"]["tutorial"] = True
    state["flags"]["her_windows"] = 99          # she never opens her climax window here
    state["tutorial"] = {"cards": slots}
