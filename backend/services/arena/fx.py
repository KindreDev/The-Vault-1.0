"""What card effects do in a battle (rules §4.6). The engine calls in at a few
moments: a card is played (on_play), a girl attacks (attack_mult), a side's
turn starts (turn_start), a block lands (on_block). Statuses sit on the board
slot: tied/tied_now, aroused, soft/soft_now, distracted, bonus_atk.
"""
from __future__ import annotations

import random

from services.arena import effects as fxlib



def _engine():
    from services.arena import engine
    return engine


def _other(side: str) -> str:
    return "her" if side == "player" else "player"


# ── Targets ───────────────────────────────────────────────────────────────────
def targets(state: dict, side: str, uid: str) -> list[str] | None:
    """Who this card can aim at (None: it aims at no one)."""
    kind = fxlib.target_kind(state["cards"][uid])
    if kind == "enemy_girl":
        return [sl["uid"] for sl in state[_other(side)]["field"]]
    if kind == "own_girl":
        return [sl["uid"] for sl in state[side]["field"] if sl["uid"] != uid]
    return None


def check_target(state: dict, side: str, uid: str, target: str | None) -> str | None:
    options = targets(state, side, uid)
    if options is None or not options:
        return None                 # nothing to aim at: the effect has no target
    if target not in options:
        raise _engine().ArenaError("Pick a target for this card")
    return target


def pick_target(state: dict, side: str, uid: str) -> str | None:
    """Her AI: aim at your strongest girl; Main event sacrifices her weakest."""
    options = targets(state, side, uid)
    if not options:
        return None
    from services.arena.ai import _girl_value
    kind = fxlib.target_kind(state["cards"][uid])
    slots = {sl["uid"]: sl for s in ("player", "her") for sl in state[s]["field"]}
    # The biggest threat that's still fresh; Main event gives up her least useful girl.
    score = lambda u: _girl_value(state, u) * (slots[u]["composure"] / max(1, slots[u]["max"])) ** 0.5
    return min(options, key=score) if kind == "own_girl" else max(options, key=score)


# ── On play ───────────────────────────────────────────────────────────────────
def on_play(state: dict, side: str, uid: str, target: str | None, events: list):
    """Every 'play' effect of the card except device actions (the engine runs those)."""
    eng = _engine()
    card = state["cards"][uid]
    foe = _other(side)
    for eff in card.get("effects") or []:
        tpl = fxlib.template(eff["id"]) or {}
        if tpl.get("trigger") != "play" or eff["id"] in fxlib.DEVICE_ACTIONS:
            continue
        name = eff["id"]
        tslot = eng._slot(state, foe if tpl.get("target") == "enemy_girl" else side, target) if target else None
        if tpl.get("target") and not tslot:
            continue                                        # aimed, but nobody there
        if name == "spotlight":
            tslot["composure"] = 0
        elif name == "freebie":
            state[side]["energy"] += eff.get("value", 1)
        elif name == "peek":
            for _ in range(eff.get("value", 1)):
                eng._draw(state, side, events)
        elif name == "call_friend":
            mine = set(card.get("creators") or [])
            deck = state[side]["deck"]
            pick = next((u for u in deck if mine & set(state["cards"][u].get("creators") or [])), None)
            if pick and len(state[side]["hand"]) < eng.MAX_HAND:
                deck.remove(pick)
                state[side]["hand"].append(pick)
                events.append({"event": "fetched", "who": side, "uid": pick})
        elif name in ("aftercare", "breather"):
            s = state[side]
            s["hp"] = min(s["max"], s["hp"] + eff.get("value", 0))
            events.append({"event": "heal", "who": side, "amount": eff.get("value", 0),
                           "seconds": eff.get("seconds") if name == "breather" else None})
        elif name == "tied_up":
            tslot["tied"] = eff.get("turns", 1)
        elif name == "aroused":
            tslot["aroused"] = [eff.get("value", 2), 3]
        elif name == "distracted":
            tslot["distracted"] = True
        elif name == "wardrobe":
            state[foe]["field"].remove(tslot)
            hand = state[foe]["hand"]
            (hand if len(hand) < eng.MAX_HAND else state[foe]["discard"]).append(tslot["uid"])
        elif name == "splash":
            for sl in list(state[foe]["field"]):
                eng._hit_performer(state, foe, sl, eff.get("value", 1), events, source="splash")
        elif name == "money_shot":
            eng._damage(state, foe, eff.get("value", 3), events, source="effect", uid=uid)
        elif name == "overtime":
            state[side]["extra_energy"] = state[side].get("extra_energy", 0) + 1
            state[side]["max_energy"] += 1
            state[side]["energy"] += 1
        elif name == "main_event":
            tslot["composure"] = 0
        elif name == "slow_hands":
            state[side]["override"] = {"action": "calm", "pattern": {"speed": eff.get("speed", 30) / 100},
                                       "soften": 1 - eff.get("value", 25) / 100, "turns": 1}
        elif name == "tip_tease":
            tslot["soft"] = [eff.get("value", 50), eff.get("turns", 2)]
        elif name == "mimic":
            _mimic(state, side, uid, tslot, events)
        else:
            continue
        events.append({"event": "effect", "who": side, "uid": uid, "effect": name, "target": target})
        eng._log(state, side, "effect", uid=uid, effect=name, target=target)
    eng._clear_flustered(state, events)


def _mimic(state: dict, side: str, uid: str, tslot: dict, events: list):
    """Copy the effects of the opponent's card onto this one. Its on-play effects
    fire now (aimed ones at the best target); the rest work from here on."""
    from services.arena import rules
    card = state["cards"][uid]
    copied = [dict(e) for e in state["cards"][tslot["uid"]].get("effects") or []
              if e["id"] not in ("mimic", "counter") and e["id"] not in fxlib.DEVICE_ACTIONS]
    card["effects"] = [e for e in card.get("effects") or [] if e["id"] != "mimic"] + copied
    card["text"] = rules.card_text(card)
    if any((fxlib.template(e["id"]) or {}).get("trigger") == "play" for e in copied):
        on_play(state, side, uid, pick_target(state, side, uid), events)


# ── Attacks and turns ─────────────────────────────────────────────────────────
def attack_mult(state: dict, side: str, slot: dict, flags: dict) -> float:
    card = state["cards"][slot["uid"]]
    mult = 1.0
    if fxlib.has(card, "full_send"):
        mult *= 1.5
        flags["full_send"] = True
    if slot.get("soft_now"):
        mult *= 1 - slot["soft"][0] / 100
        flags["tip_tease"] = True
    if fxlib.has(card, "tip_jar"):
        state[side]["bonus_energy"] = state[side].get("bonus_energy", 0) + 1
    return mult


def soften_from(state: dict, attacker: str, mult: float, flags: dict) -> float:
    """A Slow hands / Your pace played by the other side softens this attack."""
    if attacker == "her":
        return mult                 # the engine's own Calm/Shift path covers her attacks
    override = state["her"].get("override")
    if override and override.get("turns", 0) > 0:
        mult *= override["soften"]
        flags["softened"] = True
        override["turns"] -= 1
        if override["turns"] <= 0:
            state["her"]["override"] = None
    return mult


def turn_start(state: dict, side: str, events: list):
    eng = _engine()
    s = state[side]
    for sl in list(s["field"]):
        sl["tied_now"] = sl.get("tied", 0) > 0
        if sl.get("tied"):
            sl["tied"] -= 1
        sl["soft_now"] = bool(sl.get("soft")) and sl["soft"][1] > 0
        if sl.get("soft"):
            sl["soft"][1] -= 1
        if sl.get("aroused") and sl["aroused"][1] > 0:
            eng._hit_performer(state, side, sl, sl["aroused"][0], events, source="aroused")
            sl["aroused"][1] -= 1
    eng._clear_flustered(state, events)
    s["max_energy"] = min(s["max_energy"] + s.get("extra_energy", 0), eng.MAX_ENERGY + s.get("extra_energy", 0))
    s["energy"] = s["max_energy"] + s.pop("bonus_energy", 0)


def on_block(state: dict, events: list):
    """Edge reward: every girl with it gets stronger each time a block lands."""
    for side in ("player", "her"):
        for sl in state[side]["field"]:
            eff = fxlib.has(state["cards"][sl["uid"]], "edge_reward")
            if eff:
                sl["bonus_atk"] = sl.get("bonus_atk", 0) + eff.get("value", 2)
                events.append({"event": "effect", "who": side, "uid": sl["uid"], "effect": "edge_reward"})


def distracted_hit(state: dict, side: str, slot: dict, amount: int, events: list) -> bool:
    """A Distracted girl's attack lands on her own side. True when it did."""
    if not slot.pop("distracted", False):
        return False
    eng = _engine()
    allies = [sl for sl in state[side]["field"] if sl["uid"] != slot["uid"]]
    if allies:
        victim = random.Random(f"{state['seed']}:{state['step']}:distracted").choice(allies)
        eng._hit_performer(state, side, victim, amount, events, source="distracted")
    events.append({"event": "effect", "who": side, "uid": slot["uid"], "effect": "distracted_hit"})
    return True
