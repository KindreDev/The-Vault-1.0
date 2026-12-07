"""Edge Run, the solo mode (rules §7, §10.8). A pure state machine like engine.py.

Each turn the player is offered 3 cards and picks 1. Its content plays on the
stage and adds Heat. Edge banks the current Heat × a closeness multiplier and
drops Heat back down; reaching 100 Heat overloads (all unbanked Heat lost, the
device goes full speed for 10 s, 3 overloads fail the run). A HOF card, playable
from Heat 70, opens the cum window: cum in it doubles the score. Cum anywhere
else ends the run with what was banked. All numbers (tune).
"""
from __future__ import annotations

import random

from services.arena import rules

SPICE_HEAT = {"Safe": 5, "Suggestive": 10, "Explicit": 15, "Hardcore": 20}
RARITY_HEAT = {"C": 0, "R": 2, "SR": 4, "UR": 6, "SPR": 8}
GALLERY_HEAT = 1.5          # a gallery chain adds 150% of a scene, split over its files
COLLAB_HEAT = 0.7           # per creator in it
COSPLAY_NOW, COSPLAY_TICK, COSPLAY_PICKS = 0.5, 0.35, 3
LEADER_HEAT = 1.25          # cards that share the Leader's creator
PRESTIGE_HEAT = 1.15
OFFER = 3
HOF_UNLOCK = 70
OVERLOAD_AT = 100
MAX_OVERLOADS = 3
OVERLOAD_SECONDS = 10       # client-side: device at full speed
BANK_KEEP = 0.3             # Heat left after an edge
UR_BANK_BONUS = 1.1         # UR+ Leader: edges bank +10%
CALM_HEAT = -15
SHIFT_PICKS = 3
DARE_BONUS = {"dare": 10, "overdrive": 18}   # points × the Dare's speed factor, + Heat
DARE_HEAT = 10
WINDOW_SECONDS = 20
WINDOW_MISSED_HEAT = -20    # the cum window closed without a cum
HEAT_HIGH = 80              # she comments once when Heat first passes this
PHASE_PICKS = 3             # each phase lasts 3 picks
# The run's own zone/rhythm phases; the client swaps anything switched off.
PHASES = [("tip", "slow_tease"), ("upper", "waves"), ("middle", "steady"), ("full", "waves"),
          ("full", "bursts"), ("middle", "bursts"), ("tip", "steady")]
PHASE_LABEL = {
    ("tip", "slow_tease"): "Tip tease", ("upper", "waves"): "Upper waves", ("middle", "steady"): "Middle strokes",
    ("full", "waves"): "Full-shaft wave", ("full", "bursts"): "Full-shaft bursts", ("middle", "bursts"): "Middle bursts",
    ("tip", "steady"): "Tip focus",
}


class RunError(ValueError):
    pass


def _rng(state: dict) -> random.Random:
    state["step"] += 1
    return random.Random(f"{state['seed']}:run:{state['step']}")


def _log(state: dict, kind: str, **data):
    state["log"].append({"p": state["picks"], "kind": kind, **data})
    del state["log"][:-60]


def multiplier(heat: float) -> float:
    """Closeness multiplier: ×1 at 50, ×1.5 at 90, ×2 at 98 (rules §7)."""
    if heat <= 50:
        return 0.5 + heat / 100
    if heat <= 90:
        return 1 + (heat - 50) / 80
    if heat <= 98:
        return 1.5 + (heat - 90) / 16
    return 2.0


def card_heat(state: dict, card: dict) -> list[float]:
    """Heat per hit for one card."""
    base = SPICE_HEAT.get(card["spice"], 10) + RARITY_HEAT.get(card["rarity"], 0)
    lead = state["cards"].get(state["leader"]) if state["leader"] else None
    if lead and set(card["creators"]) & set(lead["creators"]):
        base *= LEADER_HEAT
    if card.get("prestige"):
        base *= PRESTIGE_HEAT
    role = card["role"]
    if role == "gallery":
        n = max(1, len(card["files"]))
        return [base * GALLERY_HEAT / n] * n
    if role == "collab":
        return [base * COLLAB_HEAT] * max(2, len(card["creators"]))
    if role == "cosplay":
        return [base * COSPLAY_NOW]
    return [base]


def new_run(*, seed: int, cards: list[dict], leader: dict | None, voice: dict) -> tuple[dict, list]:
    rng = random.Random(f"{seed}:run-deal")
    registry: dict[str, dict] = {}
    deck = []
    for n, profile in enumerate(cards, 1):
        uid = f"r{n}"
        registry[uid] = {**profile, "uid": uid, "owner": "player"}
        deck.append(uid)
    rng.shuffle(deck)
    lead_uid = None
    if leader:
        lead_uid = "rL"
        registry[lead_uid] = {**leader, "uid": lead_uid, "owner": "player"}
    rank = {r: i for i, r in enumerate(("C", "R", "SR", "UR", "SPR"))}
    lead_rank = rank.get(leader["rarity"], 0) if leader else -1
    state = {
        "v": 1, "mode": "run", "seed": seed, "step": 0, "voice": voice,
        "phase": "pick", "heat": 0.0, "banked": 0, "overloads": 0, "picks": 0,
        "deck": deck, "offer": [], "discard": [], "cards": registry, "leader": lead_uid,
        "redraws": 1 if lead_rank >= rank["SR"] else 0,          # SR+ Leader: one free redraw
        "bank_bonus": UR_BANK_BONUS if lead_rank >= rank["UR"] else 1.0,
        "ongoing": [], "phase_override": None, "pending": None, "result": None, "log": [],
        "flags": {}, "stats": {"edges": 0, "cums": 0, "banks": 0, "best_bank": 0, "files_shown": []},
    }
    # Same action flip as battles, minimum 3 (rules §7).
    scenes = sorted((u for u in deck if registry[u]["role"] == "scene"), key=lambda u: int(u[1:]))
    pool = list(scenes)
    rng.shuffle(pool)
    for uid in pool[:rules.flip_count(len(scenes))]:
        registry[uid]["action"] = rules.ACTION_BY_SPICE.get(registry[uid]["spice"], "shift")
    events: list = []
    if lead_rank >= rank["SPR"]:
        # SPR Leader: a HOF card is guaranteed in the opening offer.
        hof = next((u for u in deck if registry[u]["role"] == "hof"), None)
        if hof:
            deck.remove(hof)
            deck.insert(0, hof)
    _deal(state, events)
    events.append({"event": "run_start", "who": "voice"})
    return state, events


def _deal(state: dict, events: list):
    while len(state["offer"]) < OFFER and state["deck"]:
        state["offer"].append(state["deck"].pop(0))
    if not state["offer"]:
        _end(state, "deck_done", events)


def phase_now(state: dict) -> dict:
    override = state.get("phase_override")
    zone, rhythm = PHASES[(state["picks"] // PHASE_PICKS) % len(PHASES)]
    nxt = [PHASES[((state["picks"] // PHASE_PICKS) + k) % len(PHASES)] for k in (1, 2)]
    return {
        "zone": zone, "rhythm": rhythm, "label": PHASE_LABEL[(zone, rhythm)],
        "next": [{"zone": z, "rhythm": r, "label": PHASE_LABEL[(z, r)]} for z, r in nxt],
        "override": override,
    }


def _pending(kind: str, uid: str | None, **extra) -> dict:
    return {"by": "player", "kind": kind, "uid": uid, "hits": [], "cut_from": None, **extra}


def _end(state: dict, reason: str, events: list):
    if state["result"]:
        return
    score = state["banked"]
    if reason == "window":
        score *= 2
    elif reason == "failed":
        score = 0
    state["result"] = {"reason": reason, "score": int(round(score)), "banked": state["banked"]}
    state["phase"] = "ended"
    state["pending"] = None
    events.append({"event": "run_window_done" if reason == "window" else f"run_{reason}", "who": "voice"})
    _log(state, "end", reason=reason, score=state["result"]["score"])


def _add_heat(state: dict, amount: float, events: list):
    before = state["heat"]
    state["heat"] = max(0.0, before + amount)
    if before < HEAT_HIGH <= state["heat"] and not state["flags"].get("heat_high"):
        state["flags"]["heat_high"] = True
        events.append({"event": "run_heat_high", "who": "voice"})
    if state["heat"] >= OVERLOAD_AT:
        state["heat"] = 0.0
        state["overloads"] += 1
        events.append({"event": "run_overload", "who": "voice", "seconds": OVERLOAD_SECONDS,
                       "left": MAX_OVERLOADS - state["overloads"]})
        _log(state, "overload")
        if state["overloads"] >= MAX_OVERLOADS:
            _end(state, "failed", events)


def _bank(state: dict, events: list):
    heat = state["heat"]
    if heat <= 0:
        events.append({"event": "run_bank_empty", "who": "voice"})
        return
    points = int(round(heat * multiplier(heat) * state["bank_bonus"]))
    state["banked"] += points
    state["stats"]["banks"] += 1
    state["stats"]["best_bank"] = max(state["stats"]["best_bank"], points)
    state["heat"] = round(heat * BANK_KEEP, 1)
    big = multiplier(heat) >= 1.5
    events.append({"event": "run_bank_big" if big else "run_bank", "who": "voice", "points": points, "heat": heat})
    _log(state, "bank", points=points, heat=round(heat))


def _tick_ongoing(state: dict, events: list):
    keep = []
    for slot in state["ongoing"]:
        _add_heat(state, slot["tick"], events)
        slot["picks"] -= 1
        if slot["picks"] > 0:
            keep.append(slot)
    state["ongoing"] = keep


def _after_play(state: dict, events: list):
    """A card finished: next offer, phase override countdown."""
    if state["result"]:
        return
    override = state.get("phase_override")
    if override:
        override["picks"] -= 1
        if override["picks"] <= 0:
            state["phase_override"] = None
    state["phase"] = "pick"
    _deal(state, events)


def _pick(state: dict, uid: str, events: list):
    if state["phase"] != "pick" or state["pending"]:
        raise RunError("Wait for the card on the stage to finish")
    if uid not in state["offer"]:
        raise RunError("Pick one of the three offered cards")
    card = state["cards"][uid]
    if card["role"] == "hof" and state["heat"] < HOF_UNLOCK:
        raise RunError(f"HOF cards unlock at Heat {HOF_UNLOCK}")
    state["offer"].remove(uid)
    state["deck"].extend(state["offer"])        # the other two go to the bottom
    state["offer"] = []
    state["picks"] += 1
    state["phase"] = "playing"
    state["stats"]["files_shown"] = (state["stats"]["files_shown"] + [f["id"] for f in card["files"]])[-200:]
    _tick_ongoing(state, events)
    if state["result"]:
        return
    _log(state, "pick", uid=uid)
    events.append({"event": "play", "who": "player", "uid": uid, "role": card["role"]})
    action = card.get("action")
    if card["role"] == "hof":
        state["pending"] = _pending("window", uid, seconds=WINDOW_SECONDS)
        events.append({"event": "run_window", "who": "voice"})
    elif action in ("dare", "overdrive"):
        choices = rules.ACTION_CHOICES.get(card["rarity"], [])
        pattern = None if choices else {"speed": rules.DARE[action]["speed"]}
        state["pending"] = _pending("dare", uid, action=action, choices=choices, speeds=rules.SPEED_OPTIONS[action],
                                    stage="choose" if choices else "running", pattern=pattern,
                                    seconds=rules.DARE[action]["seconds"])
        events.append({"event": "run_dare_start", "who": "voice"})
    elif action in ("calm", "shift"):
        choices = rules.ACTION_CHOICES.get(card["rarity"], []) if action == "shift" else []
        state["pending"] = _pending("action", uid, action=action, choices=choices, speeds=rules.SPEED_OPTIONS[action],
                                    stage="choose" if choices else "playing",
                                    pattern=None if choices else rules.clean_pattern(action, card["rarity"], None))
        events.append({"event": f"run_{action}", "who": "voice"})
    else:
        state["pending"] = _pending("content", uid, hits=[round(h, 2) for h in card_heat(state, card)])


def _resolve(state: dict, events: list):
    pending = state["pending"]
    if not pending:
        raise RunError("Nothing is playing")
    if pending.get("stage") == "choose":
        raise RunError("Pick the pattern first")
    state["pending"] = None
    card = state["cards"].get(pending["uid"]) if pending.get("uid") else None
    if card:
        state["discard"].append(pending["uid"])
    kind = pending["kind"]
    if kind == "content":
        shown = pending["hits"] if pending["cut_from"] is None else pending["hits"][:pending["cut_from"]]
        _add_heat(state, sum(shown), events)
        if card["role"] == "cosplay" and pending["cut_from"] is None:
            base = card_heat(state, card)[0] / COSPLAY_NOW
            state["ongoing"].append({"uid": card["uid"], "tick": round(base * COSPLAY_TICK, 2), "picks": COSPLAY_PICKS})
    elif kind == "action":
        if pending["action"] == "calm":
            _add_heat(state, CALM_HEAT, events)
        else:
            state["phase_override"] = {"pattern": pending.get("pattern") or {}, "picks": SHIFT_PICKS}
    elif kind == "dare":
        spec = rules.DARE[pending["action"]]
        speed = (pending.get("pattern") or {}).get("speed", spec["speed"])
        points = int(round(DARE_BONUS[pending["action"]] * speed / spec["speed"]))
        state["banked"] += points
        events.append({"event": "run_dare_survived", "who": "voice", "points": points})
        _log(state, "dare", points=points)
        _add_heat(state, DARE_HEAT, events)
    elif kind == "window":
        events.append({"event": "run_window_missed", "who": "voice"})
        _add_heat(state, WINDOW_MISSED_HEAT, events)
    _after_play(state, events)


def apply(state: dict, action: dict) -> tuple[dict, list]:
    kind = action.get("type")
    events: list = []
    rng = _rng(state)
    pending = state["pending"]
    stats = state["stats"]
    if kind == "moment":
        if action.get("event") not in ("run_stalling",) or state["phase"] == "ended":
            return state, events     # a beat that arrived late: nothing to say
        events.append({"event": action["event"], "who": "voice"})
        return state, events
    if kind == "edge":
        stats["edges"] += 1
        if state["phase"] == "ended":
            events.append({"event": "run_edge_after", "who": "voice"})
            return state, events
        hit = max(0, int(action.get("hit") or 0))
        if pending and pending["kind"] == "content":
            # The hits already on the stage count; an edge breaks a chain there.
            pending["cut_from"] = min(len(pending["hits"]), hit + 1)
            state["pending"] = None
            state["discard"].append(pending["uid"])
            _add_heat(state, sum(pending["hits"][:pending["cut_from"]]), events)
            if not state["result"]:
                _bank(state, events)
                if len(pending["hits"]) > pending["cut_from"]:
                    events.append({"event": "run_chain_broken", "who": "voice"})
                _after_play(state, events)
        elif pending and pending["kind"] == "dare":
            state["pending"] = None
            state["discard"].append(pending["uid"])
            events.append({"event": "run_dare_failed", "who": "voice"})
            _bank(state, events)
            _after_play(state, events)
        else:
            _bank(state, events)
        _log(state, "edge")
        _number(state)
        return state, events
    if kind == "cum":
        stats["cums"] += 1
        if state["phase"] == "ended":
            events.append({"event": "run_cum_after", "who": "voice"})
            return state, events
        _log(state, "cum")
        _end(state, "window" if pending and pending["kind"] == "window" else "cum", events)
        return state, events
    if state["phase"] == "ended":
        raise RunError("The run is over")
    if kind == "pick":
        _pick(state, action.get("uid"), events)
    elif kind == "choose":
        if not pending or pending.get("stage") != "choose":
            raise RunError("Nothing to choose right now")
        card = state["cards"][pending["uid"]]
        clean = rules.clean_pattern(pending["action"], card["rarity"], action.get("pattern"))
        if pending["kind"] == "dare":
            clean.setdefault("speed", rules.DARE[pending["action"]]["speed"])
            pending["stage"] = "running"
        else:
            pending["stage"] = "playing"
        pending["pattern"] = clean
    elif kind == "resolve":
        want = action.get("n")
        if pending and want is not None and pending.get("n") is not None and want != pending["n"]:
            raise RunError("That play already finished")
        _resolve(state, events)
    elif kind == "redraw":
        if state["redraws"] <= 0 or state["phase"] != "pick":
            raise RunError("No redraw left")
        state["redraws"] -= 1
        state["deck"].extend(state["offer"])
        state["offer"] = []
        _deal(state, events)
        events.append({"event": "run_redraw", "who": "voice"})
    elif kind == "give_up":
        _end(state, "gave_up", events)
    else:
        raise RunError("Unknown action")
    _number(state)
    return state, events


def _number(state: dict):
    if state["pending"] and "n" not in state["pending"]:
        state["pending"]["n"] = state["step"]


def public_state(state: dict) -> dict:
    visible = set(state["offer"]) | set(state["discard"]) | ({state["leader"]} if state["leader"] else set())
    if state["pending"] and state["pending"].get("uid"):
        visible.add(state["pending"]["uid"])
    visible |= {s["uid"] for s in state["ongoing"]}
    return {
        "mode": "run", "phase": state["phase"], "voice": state["voice"],
        "heat": round(state["heat"], 1), "banked": state["banked"], "overloads": state["overloads"],
        "max_overloads": MAX_OVERLOADS, "picks": state["picks"], "offer": state["offer"],
        "deck_count": len(state["deck"]), "discard": state["discard"], "leader": state["leader"],
        "redraws": state["redraws"], "ongoing": state["ongoing"], "run_phase": phase_now(state),
        "multiplier": round(multiplier(state["heat"]), 2), "hof_unlock": HOF_UNLOCK,
        "overload_seconds": OVERLOAD_SECONDS,
        "cards": {u: c for u, c in state["cards"].items() if u in visible},
        "pending": state["pending"], "result": state["result"], "log": state["log"][-30:],
        "stats": {k: v for k, v in state["stats"].items() if k != "files_shown"},
    }
