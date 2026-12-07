"""Her rule-based play (rules §6.1, §6.14, §9).

Easy plays a random legal card ~30% of the time, Normal plays its strongest
affordable card, Brutal plans the whole turn for the most damage and leads
with cards that hit the player's taste. After her cards she attacks with her
awake performers (face, or a trade she survives) and decides when to Cover
the player's attacks, both by personality (rules §4.5).
"""
from __future__ import annotations

import random
from itertools import combinations


HOLD_HOF_MARGIN = 15        # she keeps a HOF card for her finisher once your Stamina gets this close
PERFORMER_TURNS = 2.5       # a performer is worth about this many of her attacks
TRADE_LEAN = {"defensive": 0.7, "efficient": 0.6, "aggressive": 0.15}   # chance she trades instead of going face
COVER_CHANCE = {"defensive": 0.8, "aggressive": 0.25}                    # chance she Covers your attack
SACRIFICE_AT = 12           # she throws a girl she'll lose in front of a hit this big


def _legal(state: dict) -> list[str]:
    from services.arena.engine import her_window_at, her_window_uses, playable
    legal = [uid for uid in state["her"]["hand"] if playable(state, "her", uid)]
    windows_left = her_window_uses(state) - state["flags"].get("her_windows", 0)
    if windows_left > 0 and state["player"]["hp"] < her_window_at(state) + HOLD_HOF_MARGIN:
        legal = [uid for uid in legal if state["cards"][uid]["role"] != "hof"]
    return legal


def _style(state: dict) -> str:
    from services.arena.personality import style_for
    return style_for(state["opponent"].get("personality"), state["round"])


def _girl_value(state: dict, uid: str) -> float:
    """What a girl on the board is worth: her attacks over a few turns plus how long she lasts."""
    card = state["cards"][uid]
    return card.get("attack", 0) * PERFORMER_TURNS + card.get("composure", 0) * 0.3


def _threat(state: dict, side: str) -> tuple[str | None, float]:
    """The strongest girl on `side` and her value."""
    field = state[side]["field"]
    if not field:
        return None, 0.0
    best = max(field, key=lambda sl: _girl_value(state, sl["uid"]) * (sl["composure"] / max(1, sl["max"])) ** 0.5)
    return best["uid"], _girl_value(state, best["uid"]) * (best["composure"] / max(1, best["max"])) ** 0.5


def effect_value(state: dict, side: str, uid: str) -> float:
    """What a card's effects are worth to `side` right now (rules §4.6). An
    effect that needs a target with none on the board is worth nothing."""
    from services.arena import effects as fxlib
    card = state["cards"][uid]
    foe = "player" if side == "her" else "her"
    me = state[side]
    total = 0.0
    for eff in card.get("effects") or []:
        name, v = eff["id"], eff.get("value", 0)
        tgt, tval = _threat(state, foe)
        enemy_attack = sum(state["cards"][sl["uid"]].get("attack", 0) for sl in state[foe]["field"])
        if name == "spotlight":
            total += tval * 1.2
        elif name == "wardrobe":
            total += tval * 0.8
        elif name == "tied_up":
            total += (state["cards"][tgt].get("attack", 0) * eff.get("turns", 1)) if tgt else 0
        elif name == "distracted":
            total += state["cards"][tgt].get("attack", 0) * 1.5 if tgt else 0
        elif name == "tip_tease":
            total += state["cards"][tgt].get("attack", 0) * v / 100 * eff.get("turns", 2) if tgt else 0
        elif name == "aroused":
            total += v * 3 * 0.8 if tgt else 0
        elif name == "splash":
            total += v * len(state[foe]["field"]) * 1.2
        elif name == "money_shot":
            total += v
        elif name in ("aftercare", "breather"):
            total += min(v, me["max"] - me["hp"]) * 0.8
        elif name == "peek":
            total += 5 * v
        elif name == "call_friend":
            total += 5
        elif name == "freebie":
            total += 3 * v
        elif name == "overtime":
            total += 4 * max(1, 8 - state["round"])
        elif name in ("slow_hands", "pattern_lock"):
            total += enemy_attack * (v / 100 if name == "slow_hands" else 0.25) + 2
        elif name == "dare":
            total += v * 0.6
        elif name == "overclock":
            total += 5
        elif name == "main_event":
            mine = [sl["uid"] for sl in me["field"] if sl["uid"] != uid]
            total -= min((_girl_value(state, u) for u in mine), default=0)
        elif name in ("full_send", "edge_reward", "tip_jar"):
            total += card.get("attack", 0) * 1.0
        elif name == "mimic":
            total += max((effect_value(state, side, sl["uid"]) for sl in state[foe]["field"]
                          if not fxlib.has(state["cards"][sl["uid"]], "mimic")), default=0)
        elif name == "counter":
            total += 4 if card.get("kind") == "performer" else 0
    return total


def counter_move(state: dict, pending: dict) -> str | None:
    """Her Counter into your attack: worth it when it saves her more than the card costs."""
    from services.arena import effects as fxlib, engine
    options = engine.counters(state, "her")
    if not options:
        return None
    damage = sum(pending.get("hits") or [0])
    target = engine._slot(state, "her", pending.get("target"))
    def saved(uid):
        card = state["cards"][uid]
        if card.get("kind") == "performer":
            # She takes the hit: what it would have cost (the target girl or Stamina) up to her Composure.
            return min(damage, card.get("composure", 0)) * 0.8
        return damage * fxlib.has(card, "counter").get("value", 50) / 100
    best = max(options, key=saved)
    need = 3 + 2 * state["cards"][best]["cost"]
    need *= {"easy": 1.6, "brutal": 0.7}.get(state["difficulty"], 1.0)
    return best if saved(best) >= need or (target and damage >= target["composure"] and saved(best) >= 3) else None


def _value(state: dict, uid: str) -> float:
    from services.arena.personality import CHAIN_BONUS
    card = state["cards"][uid]
    if card.get("kind") == "performer":
        value = _girl_value(state, uid)
    else:
        value = float(sum(card["hits"]))
    value += effect_value(state, "her", uid)
    if state["taste"].get(uid):
        value *= 1.5
    style = _style(state)
    if style == "chains" and card["role"] in ("gallery", "collab"):
        value *= CHAIN_BONUS
    elif style == "defensive" and card.get("kind") == "performer":
        value *= 1.5
    elif style == "efficient":
        value /= max(1, card["cost"])
    return max(0.1, value)


def _best_turn(state: dict, legal: list[str]) -> list[str]:
    from services.arena.engine import FIELD_SLOTS
    energy = state["her"]["energy"]
    slots = FIELD_SLOTS - len(state["her"]["field"])
    best, best_value = [], -1.0
    pool = sorted(legal, key=lambda u: _value(state, u), reverse=True)[:7]
    for size in range(1, len(pool) + 1):
        for combo in combinations(pool, size):
            if sum(state["cards"][u]["cost"] for u in combo) > energy:
                continue
            if sum(state["cards"][u].get("kind") == "performer" for u in combo) > slots:
                continue
            value = sum(_value(state, u) for u in combo)
            if value > best_value:
                best, best_value = list(combo), value
    return sorted(best, key=lambda u: (not state["taste"].get(u), -_value(state, u)))


def choose(state: dict, rng: random.Random) -> str | None:
    from services.arena.personality import DEFENSIVE_PLAYS
    legal = _legal(state)
    if not legal:
        return None
    style = _style(state)
    if style == "defensive" and state["flags"].get("her_plays_turn", 0) >= DEFENSIVE_PLAYS:
        return None
    difficulty = state["difficulty"]
    if style == "aggressive" and difficulty != "easy":
        plan = _best_turn(state, legal)
        return plan[0] if plan else None
    if difficulty == "easy" and rng.random() < 0.3:
        return rng.choice(legal)
    if difficulty == "brutal":
        plan = _best_turn(state, legal)
        return plan[0] if plan else None
    return max(legal, key=lambda u: (_value(state, u), -state["cards"][u]["cost"]))


def attack(state: dict, rng: random.Random) -> tuple[str, str | None] | None:
    """Her strongest awake performer attacks: a Bratty girl if one is in the way,
    a trade she survives when her personality likes trading, else the face."""
    from services.arena.engine import attack_targets, can_attack
    ready = [sl for sl in state["her"]["field"] if can_attack(state, "her", sl)]
    if not ready:
        return None
    slot = max(ready, key=lambda sl: state["cards"][sl["uid"]].get("attack", 0))
    card = state["cards"][slot["uid"]]
    allowed = attack_targets(state, "her")
    mine = {sl["uid"]: sl for sl in state["player"]["field"]}
    if not allowed["face"]:
        return slot["uid"], min(allowed["performers"], key=lambda u: mine[u]["composure"])
    trades = [u for u in allowed["performers"]
              if card.get("attack", 0) >= mine[u]["composure"] and slot["composure"] > state["cards"][u].get("attack", 0)]
    lean = TRADE_LEAN.get(_style(state), 0.35) + (0.2 if state["difficulty"] == "brutal" else 0)
    if trades and rng.random() < lean:
        return slot["uid"], max(trades, key=lambda u: state["cards"][u].get("attack", 0))
    return slot["uid"], None


def cover(state: dict, pending: dict, rng: random.Random) -> str | None:
    """Whether she throws one of her girls in front of your attack on her face."""
    field = state["her"]["field"]
    if not field:
        return None
    damage = sum(pending.get("hits") or [0])
    chance = COVER_CHANCE.get(_style(state), 0.45)
    chance += {"easy": -0.3, "brutal": 0.15}.get(state["difficulty"], 0)
    if rng.random() >= chance:
        return None
    survivors = [sl for sl in field if sl["composure"] > damage]
    if survivors:
        return max(survivors, key=lambda sl: sl["composure"])["uid"]
    if damage >= SACRIFICE_AT:
        return min(field, key=lambda sl: state["cards"][sl["uid"]].get("attack", 0))["uid"]
    return None
