"""Arena battle engine: a pure state machine over a JSON-safe dict.

No database access. matches.py loads the cards, calls new_state()/apply(),
saves the state and handles logging and rewards.

Flow: on her turn and on the player's plays a card becomes `pending` (its
content plays on the stage). The client sends `edge`/`cum` while it plays and
`resolve` when it finishes; resolve applies the damage and moves on.

Cards are spells (act when played: flipped actions, Galleries, HOF powers) or
performers (Scenes, Cosplay, Collabs: they land on the board warming up and
attack from their owner's next turn, rules §4.5). A performer's attack and her
spells can be Covered by a performer on the other side: stage "cover" waits
for the player's pick.

A pending has a `kind`: "attack" (a normal card), "action" (a flipped Calm or
Shift), "dare" (a flipped Dare or Overdrive Dare, timed by the client) or
"window" (a climax window, timed by the client). Action and Dare cards with a
choice wait in stage "choose" until the client sends `choose`.
"""
from __future__ import annotations

import random

from services.arena import ai, fx, hof, personality as pers, rules
from services.arena import effects as fxlib

START_HAND_PLAYER = 4
START_HAND_HER = 5
MAX_HAND = 7
MAX_ENERGY = 6
FIELD_SLOTS = rules.FIELD_SLOTS
PLAYER_STAMINA = 100
HER_STAMINA = 100            # both sides start at 100; Leaders add on top (rules §6.3)
SUDDEN_DEATH_ROUND = 13
LOW_MARK = 25
MIRROR = 2.0
SUPER_EFFECTIVE = 1.5
SYNERGY = 1.5
CUT = 0.5                    # block / own-content edge halves the remaining hits

DIFFICULTY = {
    "easy":   {"her_damage": 0.75, "blocks": 3, "random_play": 0.3, "rewards": 0.5, "device": 0.6},
    "normal": {"her_damage": 1.0,  "blocks": 2, "random_play": 0.0, "rewards": 1.0, "device": 0.85},
    "brutal": {"her_damage": 1.3,  "blocks": 1, "random_play": 0.0, "rewards": 2.0, "device": 1.0},
}

# After the match the client runs the punishment or the reward finish; a press
# carries which one, so she reacts to the right thing.
AFTER_CUM = {"ruin": "ruin_cum", "milking": "milking_cum", "tease": "tease_cum", "surrender": "milking_cum"}
AFTER_EDGE = {"ruin": "ruin_edge", "milking": "milking_edge", "tease": "milking_edge", "surrender": "milking_edge"}
AFTER_MOMENTS = {"milking_start", "leave_unlocked", "ruin_start", "ruin_again", "ruin_done",
                 "tease_start", "tease_done", "surrender_milking", "surrender_done", "finish_script"}
LIVE_MOMENTS = {"stalling"}


class ArenaError(ValueError):
    pass


def _other(side: str) -> str:
    return "her" if side == "player" else "player"


def _rng(state: dict) -> random.Random:
    state["step"] = state.get("step", 0) + 1
    return random.Random(f"{state['seed']}:{state['step']}")


def _log(state: dict, who: str, kind: str, **data):
    state["log"].append({"r": state["round"], "who": who, "kind": kind, **data})
    del state["log"][:-60]


def _draw(state: dict, side: str, events: list) -> bool:
    """Draw one card. False when the deck is empty (deck out)."""
    s = state[side]
    if not s["deck"]:
        return False
    uid = s["deck"].pop(0)
    if len(s["hand"]) >= MAX_HAND:
        s["discard"].append(uid)
        events.append({"event": "burned", "who": side, "uid": uid})
    else:
        s["hand"].append(uid)
    return True


def new_state(*, seed: int, difficulty: str, opponent: dict, player_cards: list[dict],
              her_cards: list[dict], player_leader: dict | None, her_leader: dict | None,
              taste: dict[str, str], relics: list[dict] | None = None,
              flip_card_id: int | None = None, her_best: list[dict] | None = None,
              power: dict | None = None, her_damage: float = 1.0) -> tuple[dict, list]:
    """player_cards/her_cards: one profile dict per card copy (duplicates repeated).
    relics: the player's equipped Bond card profiles. her_best: her best files for climax windows.
    her_damage: her Power Level (rank + rematch level) as a damage multiplier; both sides start at 100."""
    if difficulty not in DIFFICULTY:
        raise ArenaError("Unknown difficulty")
    rules = DIFFICULTY[difficulty]
    rng = random.Random(f"{seed}:deal")
    cards: dict[str, dict] = {}

    def register(prefix: str, owner: str, profiles: list[dict]) -> list[str]:
        uids = []
        for n, profile in enumerate(profiles, 1):
            uid = f"{prefix}{n}"
            cards[uid] = {**profile, "uid": uid, "owner": owner}
            uids.append(uid)
        rng.shuffle(uids)
        return uids

    player_deck = register("p", "player", player_cards)
    her_deck = register("h", "her", her_cards)
    leaders = {}
    for side, leader in (("player", player_leader), ("her", her_leader)):
        if leader:
            uid = "pL" if side == "player" else "hL"
            cards[uid] = {**leader, "uid": uid, "owner": side}
            leaders[side] = uid
    state = {
        "v": 2, "seed": seed, "step": 0, "difficulty": difficulty, "opponent": opponent,
        "round": 1, "phase": "player",
        "player": {"hp": PLAYER_STAMINA, "max": PLAYER_STAMINA, "energy": 1, "max_energy": 1,
                   "deck": player_deck, "hand": [], "discard": [], "field": [],
                   "blocks": rules["blocks"], "max_blocks": rules["blocks"], "leader": leaders.get("player")},
        "her": {"hp": HER_STAMINA, "max": HER_STAMINA, "energy": 0, "max_energy": 0, "damage_mult": her_damage,
                "deck": her_deck, "hand": [], "discard": [], "field": [], "leader": leaders.get("her")},
        "cards": cards, "taste": taste, "pending": None, "result": None, "log": [],
        "flags": {}, "stats": {"edges": 0, "cums": 0, "blocks_used": 0, "files_shown": []},
    }
    state["her"]["best"] = her_best or []
    state["her"]["mood"], state["her"]["mood_turns"] = "neutral", 0
    _apply_setup(state, rng, relics or [], flip_card_id)
    _apply_power(state, power or {})
    _card_texts(state)
    _roll_taunts(state, rng)
    events: list = []
    for _ in range(START_HAND_PLAYER + state["player"].pop("extra_draw", 0)):
        _draw(state, "player", events)
    extra = 1 if "extra_card" in state["her"]["power"]["traits"] else 0
    for _ in range(START_HAND_HER + extra):
        _draw(state, "her", events)
    events.append({"event": "match_start", "who": "her"})
    power_now = state["her"]["power"]
    if power_now.get("reigning"):
        events.append({"event": "reigning_start", "who": "her"})
    elif power_now.get("dethroned"):
        events.append({"event": "dethroned_start", "who": "her"})
    return state, events


def _card_texts(state: dict):
    """Rules lines for the hover panel, after the action flip (rules §10.5)."""
    opponent_id = state["opponent"].get("id")
    for card in state["cards"].values():
        if rules.is_performer(card) or card["role"] == "hof":
            card.update(rules.performer_stats(card))
        if card["role"] in ("gallery", "hof") and card.get("hits") and not card.get("goon_applied"):
            card["hits"] = [card["hits"][0] + rules.goon_bonus(card)] + card["hits"][1:]
            card["goon_applied"] = True
        card["fluster"] = rules.FLUSTER_BY_PERSONALITY.get((card.get("personality") or "").lower(), 1.0)
        card["kind"] = ("performer" if rules.is_performer(card)
                        else "spell" if card.get("action") or card["role"] == "gallery" else card["role"])
        card["text"] = rules.card_text(card)
        if card["owner"] == "player" and opponent_id in card.get("creators", []) and card["role"] != "leader":
            card["text"].append("×2 vs her (her own content)")


def _apply_power(state: dict, power: dict):
    """Her crowns in the Arena (rules §6.2). Crowns are read, never written."""
    her = state["her"]
    traits = list(power.get("traits") or [])
    her["power"] = {k: power.get(k, 0) for k in ("day", "week", "month", "alltime")}
    her["power"].update({"reigning": bool(power.get("reigning")), "dethroned": bool(power.get("dethroned")),
                         "on_fire": bool(power.get("on_fire")), "traits": traits})
    if power.get("dethroned"):
        her["mood"], her["mood_turns"] = "angry", pers.MOOD_TURNS
    if "chain_plus" in traits:
        for card in state["cards"].values():
            if card["owner"] == "her" and card["role"] == "gallery" and card["hits"]:
                card["hits"] = card["hits"] + [max(1, round(sum(card["hits"]) / len(card["hits"])))]


def _apply_setup(state: dict, rng: random.Random, relics: list[dict], flip_card_id: int | None):
    """Leader passives, Bond relics and the action flip, once at match start."""
    p, h = state["player"], state["her"]
    p["window_bonus"], p["relics"], p["override"] = 0, [], None
    lead = state["cards"].get(p["leader"]) if p["leader"] else None
    if lead:
        bonus = rules.leader_bonus(lead)
        p["hp"] += bonus["hp"]
        p["max"] += bonus["hp"]
        p["blocks"] += bonus["blocks"]
        p["max_blocks"] += bonus["blocks"]
        p["window_bonus"] += bonus["window"] + (rules.PRESTIGE_WINDOW_SECONDS if lead.get("prestige") else 0)
        p["leader_text"] = rules.leader_text(lead)
        p["leader_style"] = bonus["style"]
    her_lead = state["cards"].get(h["leader"]) if h["leader"] else None
    if her_lead:
        bonus = rules.leader_bonus(her_lead)
        h["hp"] += bonus["hp"]
        h["max"] += bonus["hp"]
        h["damage_cut"] = bonus["cut"]
        h["leader_style"] = bonus["style"]
        h["leader_text"] = rules.leader_text(her_lead, her=True)
    wants_flip = False
    for relic in relics:
        kind = rules.relic_kind(relic["card_id"])
        value = rules.RELIC[kind].get(relic["rarity"], 1)
        p["relics"].append({"card_id": relic["card_id"], "kind": kind, "value": value,
                            "text": rules.relic_text(relic["card_id"], relic["rarity"])})
        if kind == "vigor":
            p["hp"] += value
            p["max"] += value
        elif kind == "climax":
            p["window_bonus"] += value
        elif kind == "guard":
            p["blocks"] += value
            p["max_blocks"] += value
        elif kind == "flip":
            wants_flip = True
    if any("effects" in state["cards"][u] for u in p["deck"]):
        # Effect library decks (rules §4.6): Calm/Shift/Dare are cards of their own,
        # nothing flips; a flip Bond card gives one more opening card instead.
        p["extra_draw"] = 1 if wants_flip else 0
        return
    scenes = sorted((uid for uid in p["deck"] if state["cards"][uid]["role"] == "scene"),
                    key=lambda u: int(u[1:]))
    chosen: list[str] = []
    if wants_flip and scenes:
        rank = {r: i for i, r in enumerate(("C", "R", "SR", "UR", "SPR"))}
        picked = [u for u in scenes if state["cards"][u]["card_id"] == flip_card_id]
        chosen.append(picked[0] if picked else max(scenes, key=lambda u: rank[state["cards"][u]["rarity"]]))
    pool = [u for u in scenes if u not in chosen]
    rng.shuffle(pool)
    chosen += pool[:max(0, rules.flip_count(len(scenes)) - len(chosen))]
    for uid in chosen:
        card = state["cards"][uid]
        card["action"] = rules.ACTION_BY_SPICE.get(card["spice"], "shift")


# ── Damage ────────────────────────────────────────────────────────────────────

def _creators_in_play(state: dict, side: str, exclude: str | None = None) -> set[int]:
    s = state[side]
    found: set[int] = set()
    for uid in [s["leader"]] + [f["uid"] for f in s["field"]]:
        if uid and uid != exclude:
            found |= set(state["cards"][uid]["creators"])
    return found


def _multiplier(state: dict, uid: str) -> tuple[float, dict]:
    card = state["cards"][uid]
    side = card["owner"]
    opponent_id = state["opponent"]["id"]
    mult, flags = 1.0, {}
    if side == "player":
        mult *= pers.DAMAGE_TAKEN.get(state["her"].get("mood", "neutral"), 1.0)
        if opponent_id in card["creators"]:
            mult *= MIRROR
            flags["mirror"] = True
    else:
        mult *= DIFFICULTY[state["difficulty"]]["her_damage"]
        mult *= pers.HER_DAMAGE.get(state["her"].get("mood", "neutral"), 1.0)
        mult *= pers.yandere_bonus(state["opponent"].get("personality"), state["round"])
        power = state["her"].get("power") or {}
        mult *= 1 + min(hof.DAY_CAP, hof.DAY_DAMAGE * (power.get("day") or 0))
        if power.get("on_fire"):
            mult *= 1 + hof.ON_FIRE
        tag = state["taste"].get(uid)
        if tag:
            mult *= SUPER_EFFECTIVE
            flags["super"] = tag
    if side == "player":
        mult *= 1 - (state["her"].get("damage_cut") or 0)
    else:
        mult *= state["her"].get("damage_mult") or 1.0
    lead_uid = state[side]["leader"]
    if lead_uid and lead_uid != uid:
        lead = state["cards"][lead_uid]
        bonus = rules.leader_bonus(lead)
        mult *= 1 + bonus["damage"]
        if set(card["creators"]) & set(lead["creators"]):
            mult *= 1 + bonus["same"] * (1 if side == "player" else rules.HER_LEADER_SHARE)
            flags["leader"] = True
    if card.get("prestige"):
        mult *= rules.PRESTIGE_DAMAGE
    if card["role"] == "cosplay":
        matches_her = opponent_id in card["creators"]
        in_play = set(card["creators"]) & _creators_in_play(state, side, exclude=uid)
        if matches_her or in_play:
            mult *= SYNERGY
            flags["synergy"] = True
    return mult, flags


def _damage(state: dict, target: str, amount: int, events: list, *, source: str, uid: str | None = None):
    if amount <= 0:
        return
    s = state[target]
    s["hp"] = max(0, s["hp"] - amount)
    events.append({"event": "damage", "who": target, "amount": amount, "source": source, "uid": uid})
    if target == "player" and s["hp"] <= 0 and state["phase"] != "ended":
        # Last Stand (rules §5.2): a HOF card in hand burns and keeps you at 1.
        stand = min((u for u in s["hand"] if state["cards"][u]["role"] == "hof"),
                    key=lambda u: (state["cards"][u].get("hof") or {}).get("crown_value", 0), default=None)
        if stand:
            s["hand"].remove(stand)
            s["discard"].append(stand)
            s["hp"] = 1
            state["flags"].setdefault("last_stands", []).append(state["cards"][stand]["card_id"])
            events.append({"event": "last_stand", "who": "her", "uid": stand})
            _log(state, "player", "last_stand", uid=stand)
    power = state["her"].get("power") or {}
    if (target == "her" and power.get("dethroned") and s["hp"] < hof.DETHRONED_HEAL_AT
            and not state["flags"].get("dethroned_healed")):
        state["flags"]["dethroned_healed"] = True
        s["hp"] = max(s["hp"], min(s["max"], hof.DETHRONED_HEAL_TO))
        events.append({"event": "dethroned_heal", "who": "her"})
    flags = state["flags"]
    if target == "player" and s["hp"] < LOW_MARK and not flags.get("low_stamina"):
        flags["low_stamina"] = True
        events.append({"event": "low_stamina", "who": "her"})
    if target == "her" and s["hp"] < LOW_MARK and not flags.get("low_composure"):
        flags["low_composure"] = True
        events.append({"event": "low_composure", "who": "her"})


def _finish(state: dict, winner: str, reason: str, events: list):
    state["result"] = {"winner": winner, "reason": reason}
    state["phase"] = "ended"
    state["pending"] = None
    events.append({"event": "win" if winner == "player" else "loss", "who": "her", "reason": reason})
    _log(state, winner, "result", reason=reason)


def _check_end(state: dict, events: list) -> bool:
    if state["result"]:
        return True
    if state["flags"].get("tutorial") and state["player"]["hp"] <= 0:
        state["player"]["hp"] = 1          # the tutorial can't be lost on Stamina
    p, h = state["player"]["hp"] <= 0, state["her"]["hp"] <= 0
    if p and h:
        # No ties: the side with more left wins; dead even goes to her (the game is rigged).
        winner = "player" if state["player"]["hp"] > state["her"]["hp"] else "her"
        _finish(state, winner, "sudden_death", events)
    elif h:
        _finish(state, "player", "ko", events)
    elif p:
        _finish(state, "her", "stamina", events)
    return bool(state["result"])


# ── Turns ─────────────────────────────────────────────────────────────────────

def _wake(state: dict, side: str):
    """Her performers wake up at the start of their owner's turn (rules §4.5)."""
    for slot in state[side]["field"]:
        slot["ready"], slot["attacks"] = True, 0


def _slot(state: dict, side: str, uid: str | None) -> dict | None:
    return next((sl for sl in state[side]["field"] if sl["uid"] == uid), None) if uid else None


def _keywords(state: dict, uid: str) -> list[str]:
    return state["cards"][uid].get("keywords") or []


def can_attack(state: dict, side: str, slot: dict) -> bool:
    limit = rules.INSATIABLE_ATTACKS if "insatiable" in _keywords(state, slot["uid"]) else 1
    return bool(slot.get("ready")) and slot.get("attacks", 0) < limit and not slot.get("tied_now")


def attack_targets(state: dict, side: str) -> dict:
    """What a performer on `side` may hit: the face, or which enemy performers (Bratty ones first)."""
    enemy = state[_other(side)]["field"]
    bratty = [sl["uid"] for sl in enemy if "bratty" in _keywords(state, sl["uid"])]
    if bratty:
        return {"face": False, "performers": bratty}
    return {"face": True, "performers": [sl["uid"] for sl in enemy]}


def _hit_performer(state: dict, side: str, slot: dict, amount: int, events: list, source: str = "attack"):
    """Composure loss. Her personality makes hits fluster her faster or slower."""
    card = state["cards"][slot["uid"]]
    if source != "fluster":
        amount = max(1, round(amount * rules.FLUSTER_BY_PERSONALITY.get((card.get("personality") or "").lower(), 1.0)))
    slot["composure"] -= amount
    events.append({"event": "performer_hit", "who": side, "uid": slot["uid"], "amount": amount, "source": source})
    if slot["composure"] <= 0 and "edging" in (card.get("keywords") or []) and not slot.get("edged"):
        slot["composure"], slot["edged"] = 1, True
        events.append({"event": "edging_saved", "who": side, "uid": slot["uid"]})


def _clear_flustered(state: dict, events: list):
    """Performers out of Composure leave the board; a Squirt girl splashes on her way out."""
    for _ in range(10):
        gone = []
        for side in ("player", "her"):
            for slot in list(state[side]["field"]):
                if slot["composure"] <= 0:
                    state[side]["field"].remove(slot)
                    state[side]["discard"].append(slot["uid"])
                    events.append({"event": "flustered", "who": side, "uid": slot["uid"]})
                    events.append({"event": "your_girl_flustered" if side == "player" else "her_girl_flustered",
                                   "who": "her", "uid": slot["uid"]})
                    _log(state, side, "flustered", uid=slot["uid"])
                    gone.append((side, slot["uid"]))
        if not gone:
            return
        for side, uid in gone:
            if "squirt" in _keywords(state, uid):
                for enemy in list(state[_other(side)]["field"]):
                    _hit_performer(state, _other(side), enemy, rules.SQUIRT_SPLASH, events, source="squirt")


def _counter(state: dict, defender_side: str, defender: dict, attacker_side: str, attacker: dict | None,
             events: list, extra: int = 0):
    """A performer hit by a performer hits back at the same time."""
    if not attacker:
        return
    mult, _ = _multiplier(state, defender["uid"])
    hits = state["cards"][defender["uid"]].get("attack_hits") or [0]
    _hit_performer(state, attacker_side, attacker, max(1, round(sum(hits) * mult)) + extra, events, source="counter")


def _start_player_turn(state: dict, events: list, rng: random.Random):
    state["flags"].pop("her_no_ongoing", None)     # a Month-crown Steal blocks her ongoing cards for one turn
    her = state["her"]
    if her.get("mood_turns", 0) > 0:
        # A mood lasts MOOD_TURNS of her turns, then she calms down.
        her["mood_turns"] -= 1
        if her["mood_turns"] == 0 and her.get("mood") != "neutral":
            her["mood"] = "neutral"
            events.append({"event": "mood_neutral", "who": "her"})
    state["round"] += 1
    r = state["round"]
    state["phase"] = "player"
    if r >= SUDDEN_DEATH_ROUND:
        amount = 5 * (r - SUDDEN_DEATH_ROUND + 1)
        if r == SUDDEN_DEATH_ROUND:
            events.append({"event": "sudden_death", "who": "her"})
        _damage(state, "player", amount, events, source="sudden_death")
        _damage(state, "her", amount, events, source="sudden_death")
        if _check_end(state, events):
            return
    _wake(state, "player")
    if not _draw(state, "player", events):
        _finish(state, "her", "deck_out", events)
        return
    s = state["player"]
    s["max_energy"] = min(r, MAX_ENERGY)
    s["energy"] = s["max_energy"]
    fx.turn_start(state, "player", events)
    _roll_taunts(state, rng)
    events.append({"event": "player_turn", "who": "player", "round": r})


def _start_her_turn(state: dict, events: list, rng: random.Random):
    state["phase"] = "her"
    _wake(state, "her")
    if not _draw(state, "her", events):
        _finish(state, "player", "her_deck_out", events)
        return
    s = state["her"]
    s["max_energy"] = min(state["round"], MAX_ENERGY)
    s["energy"] = s["max_energy"]
    fx.turn_start(state, "her", events)
    events.append({"event": "her_turn", "who": "her", "round": state["round"]})
    state["flags"]["her_plays_turn"] = 0
    if state["flags"].pop("her_milk", False):
        # A taunt backfired: she skips her cards and milks the player instead.
        state["pending"] = _pending("her", "milk", None, seconds=pers.MILK_SECONDS, begged=False)
        events.append({"event": "milk_start", "who": "her"})
        _log(state, "her", "milk")
        return
    if _her_window_ready(state):
        _open_window(state, "her", events)
        return
    _her_next(state, events, rng)


def her_window_at(state: dict) -> int:
    reigning = (state["her"].get("power") or {}).get("reigning")
    return rules.HER_WINDOW_BELOW[state["difficulty"]] + (hof.REIGNING_WINDOW_BONUS if reigning else 0)


def her_window_uses(state: dict) -> int:
    reigning = (state["her"].get("power") or {}).get("reigning")
    return rules.HER_WINDOW_USES + (hof.REIGNING_EXTRA_WINDOWS if reigning else 0)


def _her_window_ready(state: dict) -> bool:
    used = state["flags"].get("her_windows", 0)
    return used < her_window_uses(state) and state["player"]["hp"] < her_window_at(state)


def _pending(by: str, kind: str, uid: str | None, **extra) -> dict:
    return {"by": by, "kind": kind, "uid": uid, "hits": [], "flags": {}, "cut_from": None, "cut": None, **extra}


def _open_window(state: dict, side: str, events: list):
    if side == "her":
        state["flags"]["her_windows"] = state["flags"].get("her_windows", 0) + 1
        state["pending"] = _pending("her", "window", None, seconds=rules.WINDOW_SECONDS, begged=False, boost=None)
        events.append({"event": "her_window", "who": "her"})
        _log(state, "her", "window")
        # She boosts her finisher with one of her HOF cards when she holds one.
        her = state["her"]
        boost = max((u for u in her["hand"] if state["cards"][u]["role"] == "hof"),
                    key=lambda u: (state["cards"][u].get("hof") or {}).get("crown_value", 0), default=None)
        if boost:
            her["hand"].remove(boost)
            her["discard"].append(boost)
            value = (state["cards"][boost].get("hof") or {}).get("crown_value", 1)
            state["pending"].update(boost=value, boost_uid=boost, seconds=rules.WINDOW_SECONDS + hof.BOOST_SECONDS)
            events.append({"event": "her_window_boosted", "who": "her", "uid": boost})
    else:
        state["flags"]["player_window_round"] = state["round"]
        seconds = rules.WINDOW_SECONDS + state["player"].get("window_bonus", 0)
        state["pending"] = _pending("player", "window", None, seconds=seconds, held=False)
        events.append({"event": "player_window", "who": "her"})
        _log(state, "player", "window")


def can_open_window(state: dict) -> bool:
    return (state["phase"] == "player" and not state["pending"]
            and state["her"]["hp"] < rules.PLAYER_WINDOW_BELOW
            and state["flags"].get("player_window_round") != state["round"])


def _her_next(state: dict, events: list, rng: random.Random):
    """She plays cards, then attacks with her awake performers, until something plays on the stage."""
    for _ in range(40):
        if state["phase"] != "her" or state["pending"] or state["result"]:
            return
        tutorial = state["flags"].get("tutorial")
        uid = ai.choose(state, rng)
        if tutorial and state["flags"].get("her_plays_turn", 0) >= 1:
            uid = None                      # the tutorial girl plays one card a turn
        if uid is not None:
            _play(state, "her", uid, events, target=fx.pick_target(state, "her", uid))
            continue
        move = ai.attack(state, rng)
        if tutorial and move:
            move = (move[0], None)          # always at you, so Cover and Edge come up
        if move:
            _board_attack(state, "her", move[0], move[1], events)
            continue
        break
    if state["phase"] == "her" and not state["pending"] and not state["result"]:
        _start_player_turn(state, events, rng)


def _set_mood(state: dict, mood: str, events: list):
    her = state["her"]
    her["mood"], her["mood_turns"] = mood, pers.MOOD_TURNS
    events.append({"event": f"mood_{mood}", "who": "her"})


def _roll_taunts(state: dict, rng: random.Random):
    state["player"]["taunts"] = pers.roll_taunts(rng)
    state["player"]["taunted"] = False


def _taunt(state: dict, index, events: list, rng: random.Random):
    p = state["player"]
    if state["phase"] != "player" or state["pending"]:
        raise ArenaError("You can only taunt on your turn")
    if p.get("taunted"):
        raise ArenaError("One taunt per turn")
    try:
        option = p["taunts"][int(index)]
    except (TypeError, ValueError, IndexError, KeyError):
        raise ArenaError("Pick one of the three taunts") from None
    p["taunted"] = True
    kind = option["kind"]
    outcome = pers.taunt_outcome(state["opponent"].get("personality"), state["her"].get("mood", "neutral"), kind, rng)
    events.append({"event": "taunt", "who": "player", "kind": kind, "text": option["text"], "outcome": outcome})
    events.append({"event": f"taunt_{kind}_{outcome}", "who": "her"})
    _log(state, "player", "taunt", taunt=kind, outcome=outcome)
    if outcome == "works":
        effect = pers.TAUNT_EFFECT[kind]
        _set_mood(state, effect["mood"], events)
        if effect.get("damage"):
            _damage(state, "her", effect["damage"], events, source="taunt")
            _check_end(state, events)
    elif outcome == "fails":
        _damage(state, "player", pers.TAUNT_FAIL_COST, events, source="taunt")
        _check_end(state, events)
    else:
        state["flags"]["her_milk"] = True


def _play(state: dict, side: str, uid: str, events: list, target: str | None = None):
    s = state[side]
    card = state["cards"][uid]
    if side == "her":
        state["flags"]["her_plays_turn"] = state["flags"].get("her_plays_turn", 0) + 1
    s["energy"] -= card["cost"]
    s["hand"].remove(uid)
    action = card.get("action") if side == "player" else None
    if action:
        _play_action(state, uid, action, events)
        return
    device = fxlib.device_action(card)
    if device:
        _device_action(state, side, uid, device, events)
        return
    if card.get("kind") == "performer":
        _summon(state, side, uid, events)
        fx.on_play(state, side, uid, target, events)
        return
    fx.on_play(state, side, uid, target, events)
    if _check_end(state, events):
        return
    if card["role"] == "gallery" and not any(card.get("hits") or []):
        s["discard"].append(uid)
        events.append({"event": "play", "who": side, "uid": uid, "role": card["role"], "flags": {}})
        _log(state, side, "play", uid=uid)
        return
    mult, flags = _multiplier(state, uid)
    if side == "her":
        mult = _soften(state, mult, flags)
    else:
        mult = fx.soften_from(state, side, mult, flags)
    if side == "player" and card["role"] == "hof":
        # A HOF card asks which power to use (rules §5.2–5.3).
        options = ["assist", "printed"] + (["scripted"] if any(f.get("has_funscript") for f in card["files"]) else [])
        state["pending"] = _pending(side, "hof", uid, stage="choose", options=options, flags=flags,
                                    hof=card.get("hof") or {})
        state["stats"]["files_shown"] = (state["stats"]["files_shown"] + [f["id"] for f in card["files"]])[-200:]
        events.append({"event": "play", "who": side, "uid": uid, "role": card["role"], "flags": flags})
        _log(state, side, "play", uid=uid)
        return
    hits = [max(1, round(h * mult)) for h in card["hits"]]
    unblockable = False
    if side == "her":
        attacks = state["flags"].get("her_attacks", 0)
        state["flags"]["her_attacks"] = attacks + 1
        unblockable = attacks == 0 and "unblockable_first" in (state["her"].get("power") or {}).get("traits", [])
    state["pending"] = _pending(side, "attack", uid, hits=hits, flags=flags, unblockable=unblockable)
    state["stats"]["files_shown"] = (state["stats"]["files_shown"] + [f["id"] for f in card["files"]])[-200:]
    events.append({"event": "play", "who": side, "uid": uid, "role": card["role"], "flags": flags})
    _log(state, side, "play", uid=uid)
    _cover_setup(state, state["pending"], events)


def _device_action(state: dict, side: str, uid: str, device: tuple, events: list):
    """Your pace / Dare / Overclock from the effect library. Yours run on the
    Shift and Dare machinery (you pick the pattern, the client times it). Hers:
    Your pace softens your next attacks; her Dare and Overclock run the device
    on you, and an Edge or Cum during them costs you."""
    eff_id, eff = device
    card = state["cards"][uid]
    if side == "player":
        action = fxlib.DEVICE_ACTIONS[eff_id]
        _play_action(state, uid, action, events)
        p = state["pending"]
        p["effect"] = eff_id
        if eff_id == "pattern_lock":
            p["turns"] = eff.get("turns", 1)
        else:
            p["seconds"] = eff.get("seconds", p.get("seconds", 15))
            if eff_id == "overclock":
                p["choices"], p["stage"] = [], "running"
                p["pattern"] = {"speed": 1.0}
                p["reward_draw"] = eff.get("value", 2)
            else:
                p["dare_value"] = eff.get("value")
                p.setdefault("pattern", None)
                if p.get("pattern") is not None:
                    p["pattern"]["speed"] = eff.get("speed", 75) / 100
        return
    # Her side.
    events.append({"event": "play", "who": side, "uid": uid, "role": card["role"], "flags": {}})
    _log(state, side, "play", uid=uid, action=eff_id)
    if eff_id == "pattern_lock":
        state["her"]["override"] = {"action": "shift", "pattern": {}, "soften": rules.SOFTEN["shift"],
                                    "turns": eff.get("turns", 1)}
        state["her"]["discard"].append(uid)
        events.append({"event": "effect", "who": side, "uid": uid, "effect": eff_id})
        return
    speed = 1.0 if eff_id == "overclock" else eff.get("speed", 75) / 100
    seconds = eff.get("seconds", 10)
    value = round((eff.get("value", 10) if eff_id == "dare" else 6) * (state["her"].get("damage_mult") or 1.0)
                  * DIFFICULTY[state["difficulty"]]["her_damage"])
    state["pending"] = _pending("her", "dare", uid, action="dare" if eff_id == "dare" else "overdrive",
                                stage="running", seconds=seconds, pattern={"speed": speed},
                                effect=eff_id, her_dare_damage=max(1, value))
    events.append({"event": "dare_start", "who": "her", "uid": uid})


def _soften(state: dict, mult: float, flags: dict) -> float:
    """A Calm or Shift softens her next attack(s) and sets their pattern."""
    override = state["player"].get("override")
    if override and override["turns"] > 0:
        mult *= override["soften"]
        flags["override"] = {"action": override["action"], "pattern": override["pattern"]}
        override["turns"] -= 1
        if override["turns"] <= 0:
            state["player"]["override"] = None
    return mult


def _summon(state: dict, side: str, uid: str, events: list):
    """A performer lands on the board warming up (Eager girls are ready at once)."""
    card = state["cards"][uid]
    state[side]["field"].append({"uid": uid, "composure": card["composure"], "max": card["composure"],
                                 "ready": "eager" in (card.get("keywords") or []), "attacks": 0,
                                 "heated": False, "edged": False})
    events.append({"event": "play", "who": side, "uid": uid, "role": card["role"], "flags": {}})
    events.append({"event": "summon", "who": side, "uid": uid})
    _log(state, side, "summon", uid=uid)


def _can_cover(state: dict, pending: dict) -> bool:
    foe = _other(pending["by"])
    return bool(state[foe]["field"]) and not (pending.get("target") or pending.get("no_cover") or pending.get("unblockable"))


def counters(state: dict, side: str) -> list[str]:
    """Counter cards `side` can play into the attack that's about to land on them (rules §4.6)."""
    pending = state["pending"]
    if not pending or pending.get("kind", "attack") != "attack" or pending["by"] == side or pending.get("unblockable"):
        return []
    s = state[side]
    out = []
    for uid in s["hand"]:
        card = state["cards"][uid]
        if not fxlib.has(card, "counter") or card["cost"] > s["energy"]:
            continue
        if card.get("kind") == "performer" and (len(s["field"]) >= FIELD_SLOTS or pending.get("no_cover")):
            continue
        out.append(uid)
    return out


def _counter_card(state: dict, side: str, uid: str, events: list) -> bool:
    """Play a Counter into the attack. A girl jumps onto the board and takes the hit;
    a Gallery blocks part of it, or all of it (then the attack is gone: True)."""
    pending = state["pending"]
    s = state[side]
    card = state["cards"][uid]
    s["energy"] -= card["cost"]
    s["hand"].remove(uid)
    events.append({"event": "counter", "who": side, "uid": uid, "attacker": pending["uid"]})
    _log(state, side, "counter", uid=uid)
    if card.get("kind") == "performer":
        _summon(state, side, uid, events)
        pending["cover_uid"], pending["target"] = uid, None
        return False
    s["discard"].append(uid)
    block = fxlib.has(card, "counter").get("value", 50) / 100
    if block < 1:
        pending["block"] = min(0.9, pending.get("block", 0) + block)
        return False
    by = pending["by"]
    state["pending"] = None
    if not pending.get("board"):
        state[by]["discard"].append(pending["uid"])
    events.append({"event": "countered", "who": side, "uid": pending["uid"]})
    return True


def _cover_setup(state: dict, pending: dict, events: list):
    """Before an attack lands, the defender may Cover it with a performer or play a Counter."""
    if pending["by"] == "her":
        if _can_cover(state, pending) or counters(state, "player"):
            pending["stage"] = "cover"
        return
    if state["flags"].get("tutorial"):
        return
    pick = ai.counter_move(state, pending)
    if pick:
        if _counter_card(state, "her", pick, events):
            return
        if state["pending"].get("cover_uid"):
            return
    if not _can_cover(state, pending):
        return
    uid = ai.cover(state, pending, _rng(state))
    if uid:
        pending["cover_uid"] = uid
        events.append({"event": "her_cover", "who": "her", "uid": uid})
        _log(state, "her", "cover", uid=uid)


def _board_attack(state: dict, side: str, uid: str | None, target: str | None, events: list):
    """An awake performer attacks the enemy's face or one of her performers (rules §4.5)."""
    slot = _slot(state, side, uid)
    if not slot or not can_attack(state, side, slot):
        raise ArenaError("That girl can't attack right now")
    target = None if target in (None, "", "face", "her", "player") else target
    allowed = attack_targets(state, side)
    if target is None and not allowed["face"]:
        raise ArenaError("A Bratty girl is in the way: attack her first")
    if target is not None and target not in allowed["performers"]:
        raise ArenaError("That card can't be attacked")
    card = state["cards"][uid]
    keywords = card.get("keywords") or []
    mult, flags = _multiplier(state, uid)
    if slot.get("heated"):
        mult *= rules.HEATED_MULT
        slot["heated"] = False
        flags["heated"] = True
    mult *= fx.attack_mult(state, side, slot, flags)
    if side == "her":
        mult = _soften(state, mult, flags)
    else:
        mult = fx.soften_from(state, side, mult, flags)
    others = len(state[side]["field"]) - 1
    bonus = (others if "exhibitionist" in keywords else 0) + (3 if "yuri" in keywords and others > 0 else 0)
    bonus += 3 if "thick" in keywords and target else 0
    hits = [max(1, round(h * mult)) for h in card["attack_hits"]]
    hits[0] += round((bonus + slot.get("bonus_atk", 0)) * mult)
    slot["attacks"] = slot.get("attacks", 0) + 1
    if fx.distracted_hit(state, side, slot, sum(hits), events):
        _hit_performer(state, side, slot, rules.fluster_cost(card), events, source="fluster")
        _clear_flustered(state, events)
        _log(state, side, "attack", uid=uid, target=None)
        return
    unblockable = False
    if side == "her":
        attacks = state["flags"].get("her_attacks", 0)
        state["flags"]["her_attacks"] = attacks + 1
        unblockable = attacks == 0 and "unblockable_first" in (state["her"].get("power") or {}).get("traits", [])
    state["pending"] = _pending(side, "attack", uid, hits=hits, flags=flags, unblockable=unblockable, board=True,
                                target=target, no_cover="relentless" in keywords)
    state["stats"]["files_shown"] = (state["stats"]["files_shown"] + [f["id"] for f in card["files"]])[-200:]
    events.append({"event": "play", "who": side, "uid": uid, "role": card["role"], "flags": flags})
    events.append({"event": "board_attack", "who": side, "uid": uid, "target": target})
    _log(state, side, "attack", uid=uid, target=target)
    _cover_setup(state, state["pending"], events)


def _cover(state: dict, uid: str | None, events: list):
    pending = state["pending"]
    if not pending or pending.get("stage") != "cover" or pending["by"] != "her":
        raise ArenaError("Nothing to Cover right now")
    if uid:
        if not _slot(state, "player", uid):
            raise ArenaError("Cover with one of your girls on the board")
        if not _can_cover(state, pending):
            raise ArenaError("This attack can't be Covered")
        pending["cover_uid"] = uid
        events.append({"event": "cover", "who": "her", "uid": uid})
        _log(state, "player", "cover", uid=uid)
    pending["stage"] = "playing"


def _play_action(state: dict, uid: str, action: str, events: list):
    """A flipped Scene: Calm / Shift change her next attack, Dares are timed by the client."""
    card = state["cards"][uid]
    choices = rules.ACTION_CHOICES.get(card["rarity"], [])
    dare = action in rules.DARE
    pattern = None if choices else rules.clean_pattern(action, card["rarity"], None)
    extra = {"action": action, "choices": choices, "speeds": rules.SPEED_OPTIONS[action],
             "stage": "choose" if choices else ("running" if dare else "playing"), "pattern": pattern}
    if dare:
        extra["seconds"] = rules.DARE[action]["seconds"]
        if pattern is not None:
            pattern.setdefault("speed", rules.DARE[action]["speed"])
    state["pending"] = _pending("player", "dare" if dare else "action", uid, **extra)
    state["stats"]["files_shown"] = (state["stats"]["files_shown"] + [f["id"] for f in card["files"]])[-200:]
    events.append({"event": "play", "who": "player", "uid": uid, "role": card["role"], "action": action, "flags": {}})
    events.append({"event": "dare_start" if dare else f"action_{action}", "who": "her", "uid": uid})
    _log(state, "player", "play", uid=uid, action=action)


def _choose(state: dict, pattern: dict | None, events: list):
    pending = state["pending"]
    if not pending or pending["by"] != "player" or pending.get("stage") != "choose":
        raise ArenaError("Nothing to choose right now")
    card = state["cards"][pending["uid"]]
    clean = rules.clean_pattern(pending["action"], card["rarity"], pattern)
    if pending["kind"] == "dare":
        clean.setdefault("speed", rules.DARE[pending["action"]]["speed"])
        pending["stage"] = "running"
    else:
        pending["stage"] = "playing"
    pending["pattern"] = clean
    events.append({"event": "action_chosen", "who": "player", "uid": pending["uid"]})


def _dare_damage(state: dict, pending: dict) -> int:
    card = state["cards"][pending["uid"]]
    if pending["action"] == "scripted":
        mult, _ = _multiplier(state, pending["uid"])
        return max(1, round(card["hits"][0] * hof.SCRIPTED_DAMAGE * mult))
    spec = rules.DARE[pending["action"]]
    mult, _ = _multiplier(state, pending["uid"])
    speed = (pending.get("pattern") or {}).get("speed", spec["speed"])
    base = pending["dare_value"] if pending.get("dare_value") else card["hits"][0] * spec["damage"]
    amount = base * (speed / spec["speed"]) * mult
    if card["rarity"] == "SPR":
        amount *= rules.DARE_SPR_BONUS
    return max(1, round(amount))


def _dare_fail(state: dict, events: list):
    pending = state["pending"]
    if pending["by"] == "her":
        # Her Dare: you edged (or begged off) during it, so it lands.
        state["pending"] = None
        state["her"]["discard"].append(pending["uid"])
        events.append({"event": "dare_failed", "who": "her", "uid": pending["uid"]})
        _damage(state, "player", pending.get("her_dare_damage", 8), events, source="dare", uid=pending["uid"])
        _log(state, "her", "hit", uid=pending["uid"], dmg=pending.get("her_dare_damage", 8), cut="dare")
        if not _check_end(state, events):
            _her_next(state, events, _rng(state))
        return
    state["pending"] = None
    state["player"]["discard"].append(pending["uid"])
    events.append({"event": "dare_failed", "who": "her", "uid": pending["uid"]})
    _log(state, "player", "dare_failed", uid=pending["uid"])
    free = round(rules.FREE_HIT * DIFFICULTY[state["difficulty"]]["her_damage"])
    _damage(state, "player", free, events, source="free_hit")
    _check_end(state, events)


def _resolve_special(state: dict, pending: dict, events: list, rng: random.Random):
    kind = pending["kind"]
    by = pending["by"]
    if kind in ("action", "dare") and pending.get("stage") == "choose":
        raise ArenaError("Pick the pattern first")
    if kind == "hof":
        raise ArenaError("Pick a power for your HOF card first")
    if kind == "clash":
        state["pending"] = None
        events.append({"event": "clash_done", "who": "her"})
        _log(state, "player", "clash_done")
        _start_player_turn(state, events, rng)
        return
    state["pending"] = None
    if kind == "action":
        card = state["cards"][pending["uid"]]
        turns = pending.get("turns") or rules.LOCK_TURNS.get(card["rarity"], 1)
        if card.get("prestige"):
            turns *= rules.PRESTIGE_ACTION_TURNS
        action = pending["action"]
        state["player"]["override"] = {"action": action, "pattern": pending.get("pattern") or {},
                                       "soften": rules.SOFTEN[action], "turns": turns}
        state["player"]["discard"].append(pending["uid"])
        events.append({"event": "action_set", "who": "player", "uid": pending["uid"], "turns": turns})
        _log(state, "player", "action", uid=pending["uid"], action=action)
        return
    if kind == "dare" and by == "her":
        # You got through her Dare: it fizzles.
        state["her"]["discard"].append(pending["uid"])
        events.append({"event": "dare_survived", "who": "her", "uid": pending["uid"]})
        _log(state, "player", "dare_survived", uid=pending["uid"])
        _her_next(state, events, rng)
        return
    if kind == "dare" and pending.get("reward_draw"):
        state["player"]["discard"].append(pending["uid"])
        events.append({"event": "dare_survived", "who": "her", "uid": pending["uid"]})
        for _ in range(pending["reward_draw"]):
            _draw(state, "player", events)
        _log(state, "player", "effect", uid=pending["uid"], effect="overclock")
        return
    if kind == "dare":
        amount = _dare_damage(state, pending)
        state["player"]["discard"].append(pending["uid"])
        events.append({"event": "dare_survived", "who": "her", "uid": pending["uid"]})
        if state["her"].get("mood") == "neutral":
            _set_mood(state, "horny", events)       # watching you hold out turns her on
        _damage(state, "her", amount, events, source="dare", uid=pending["uid"])
        _log(state, "player", "hit", uid=pending["uid"], dmg=amount, cut="dare")
        _check_end(state, events)
        return
    if kind == "milk":
        amount = round(pers.MILK_DAMAGE * DIFFICULTY[state["difficulty"]]["her_damage"])
        if pending.get("cut") in ("block", "mercy"):
            amount = round(amount * CUT)
        events.append({"event": "milk_done", "who": "her"})
        _damage(state, "player", amount, events, source="milk")
        if _check_end(state, events):
            return
        _start_player_turn(state, events, rng)
        return
    # A climax window closed without a cum.
    if by == "her":
        events.append({"event": "window_survived", "who": "her"})
        _damage(state, "her", rules.WINDOW_SURVIVE_DAMAGE, events, source="window")
        _log(state, "player", "window_survived")
        if _check_end(state, events):
            return
        state["flags"]["skip_her"] = state["flags"].get("skip_her", 0) + 1
        _start_player_turn(state, events, rng)
    else:
        held = pending.get("held")
        amount = rules.PLAYER_WINDOW_CLOSE_DAMAGE * (rules.HELD_MULT if held else 1)
        events.append({"event": "window_closed", "who": "her"})
        _damage(state, "her", amount, events, source="window")
        if _check_end(state, events):
            return
        _start_her_turn(state, events, rng)


def _resolve(state: dict, events: list, rng: random.Random):
    pending = state["pending"]
    if not pending:
        raise ArenaError("Nothing is playing")
    if pending.get("kind", "attack") != "attack":
        _resolve_special(state, pending, events, rng)
        return
    by = pending["by"]
    card = state["cards"][pending["uid"]]
    total = 0.0
    boost_from = pending.get("boost_from")
    for i, hit in enumerate(pending["hits"]):
        cut = pending["cut_from"] is not None and i >= pending["cut_from"]
        boost = boost_from is not None and i >= boost_from
        total += hit * (CUT if cut else 1) * (rules.BEG_FINISH_MULT if boost else 1)
    amount = max(1, round(total * (1 - pending.get("block", 0))))
    state["pending"] = None
    foe = _other(by)
    attacker = _slot(state, by, pending["uid"]) if pending.get("board") else None
    target = _slot(state, foe, pending.get("target"))
    cover = _slot(state, foe, pending.get("cover_uid"))
    if pending.get("assist") and len(state[by]["field"]) < FIELD_SLOTS:
        # Assist: the crowned creator joins your board as a performer.
        state[by]["field"].append({"uid": pending["uid"], "composure": card.get("composure", 10),
                                   "max": card.get("composure", 10), "ready": False, "attacks": 0,
                                   "heated": False, "edged": False})
        events.append({"event": "assist_joins", "who": "her", "uid": pending["uid"]})
    elif not pending.get("board"):
        state[by]["discard"].append(pending["uid"])
    face = 0
    if target:
        _hit_performer(state, foe, target, amount, events)
        _counter(state, foe, target, by, attacker, events)
    elif cover:
        dealt = amount + (3 if attacker and "thick" in (card.get("keywords") or []) else 0)
        before = cover["composure"]
        _hit_performer(state, foe, cover, dealt, events, source="cover")
        if cover["composure"] > 0:
            cover["heated"] = True
            events.append({"event": "heated", "who": foe, "uid": cover["uid"]})
        else:
            face = max(0, dealt - max(0, before))
        seductive = 3 if "seductive" in _keywords(state, cover["uid"]) else 0
        _counter(state, foe, cover, by, attacker, events, extra=seductive)
        events.append({"event": "cover_clash", "who": foe, "uid": cover["uid"], "attacker": pending["uid"]})
    else:
        face = amount
    if attacker:
        cost = rules.fluster_cost(card)
        if cost:
            _hit_performer(state, by, attacker, cost, events, source="fluster")
    _clear_flustered(state, events)
    if face:
        _damage(state, foe, face, events, source="attack", uid=pending["uid"])
    if pending["flags"].get("mirror"):
        events.append({"event": "mirror_hit", "who": "her", "uid": pending["uid"]})
        if state["her"].get("mood") == "neutral":
            _set_mood(state, "angry", events)       # her own card used against her
    if pending["flags"].get("super"):
        events.append({"event": "super_effective", "who": "her", "uid": pending["uid"], "tag": pending["flags"]["super"]})
    _log(state, by, "hit", uid=pending["uid"], dmg=amount, cut=pending["cut"])
    if _check_end(state, events):
        return
    if by == "her":
        _her_next(state, events, rng)


# ── Actions ───────────────────────────────────────────────────────────────────

def playable(state: dict, side: str, uid: str) -> bool:
    s = state[side]
    card = state["cards"].get(uid)
    if not card or uid not in s["hand"] or card["cost"] > s["energy"]:
        return False
    if card.get("kind") != "performer" and fxlib.has(card, "counter"):
        return False                # a Counter Gallery only plays into an attack
    if card.get("kind") == "performer":
        if side == "her" and state["flags"].get("her_no_ongoing"):
            return False
        return len(s["field"]) < FIELD_SLOTS
    return True


def apply(state: dict, action: dict) -> tuple[dict, list]:
    kind = action.get("type")
    events: list = []
    if state.get("v", 1) < 2:
        _migrate(state)
    rng = _rng(state)
    stats = state["stats"]
    pending = state["pending"]

    if kind == "moment":
        # A timed beat the client directs (punishment stages, the turn clock).
        # No rules change; it only gives her something to say.
        name = action.get("event")
        allowed = AFTER_MOMENTS if state["phase"] == "ended" else LIVE_MOMENTS
        if name not in allowed:
            # A client beat that arrived after the phase changed (a turn-clock
            # line sent while a surrender was being saved): nothing to say.
            return state, events
        _rng(state)
        events.append({"event": name, "who": "her"})
        return state, events

    if kind == "edge":
        stats["edges"] += 1
        hit = int(action.get("hit") or 0)
        if state["phase"] == "ended":
            after = action.get("phase")
            events.append({"event": AFTER_EDGE.get(after, "edge_after"), "who": "her"})
        elif pending and pending.get("kind") == "dare":
            _dare_fail(state, events)
        elif pending and pending.get("kind") == "clash":
            events.append({"event": "clash_edge", "who": "her"})
        elif pending and pending.get("kind") == "window" and pending["by"] == "player":
            if not pending.get("held"):
                pending["held"] = True
                events.append({"event": "holding_it", "who": "her"})
            else:
                events.append({"event": "edge_again", "who": "her"})
        elif pending and pending.get("kind") == "milk":
            if pending.get("cut"):
                events.append({"event": "edge_again", "who": "her"})
            elif state["player"]["blocks"] > 0:
                state["player"]["blocks"] -= 1
                stats["blocks_used"] += 1
                pending["cut"] = "block"
                events.append({"event": "block", "who": "her"})
                fx.on_block(state, events)
            else:
                _beg(state, pending, hit, events, rng)
        elif pending and pending.get("kind") == "window":
            if state["player"]["blocks"] > 0:
                state["player"]["blocks"] -= 1
                stats["blocks_used"] += 1
                pending["seconds"] += rules.HER_WINDOW_EXTEND
                events.append({"event": "window_block", "who": "her"})
                if state["player"]["blocks"] == 0:
                    events.append({"event": "last_block", "who": "her"})
            else:
                _beg(state, pending, hit, events, rng)
        elif pending and pending["by"] == "her":
            if pending["cut_from"] is not None:
                events.append({"event": "edge_again", "who": "her"})
            elif pending.get("unblockable"):
                events.append({"event": "unblockable", "who": "her"})
            elif state["player"]["blocks"] > 0:
                state["player"]["blocks"] -= 1
                stats["blocks_used"] += 1
                pending["cut_from"], pending["cut"] = max(0, hit), "block"
                events.append({"event": "block", "who": "her"})
                fx.on_block(state, events)
                if state["player"]["blocks"] == 0:
                    events.append({"event": "last_block", "who": "her"})
            else:
                _beg(state, pending, hit, events, rng)
        elif pending and pending["by"] == "player":
            if pending["cut_from"] is None:
                pending["cut_from"], pending["cut"] = max(0, hit), "edge"
            events.append({"event": "edge_own_content", "who": "her"})
        else:
            s = state["player"]
            s["energy"] = max(0, s["energy"] - 1)
            events.append({"event": "pull_back", "who": "her"})
        _log(state, "player", "edge")
        return state, events

    if kind == "cum":
        stats["cums"] += 1
        if state["phase"] == "ended":
            won = (state["result"] or {}).get("winner") == "player"
            after = action.get("phase")
            if after in AFTER_CUM:
                name = AFTER_CUM[after]
            else:
                first = not state["flags"].get("finished")
                state["flags"]["finished"] = True
                name = "reward_cum" if won and first else "cum_after"
            events.append({"event": name, "who": "her"})
            _log(state, "player", "cum")
            return state, events
        if pending and pending.get("kind") == "window" and pending["by"] == "player":
            # Cumming in your own climax window is the critical hit (rules §6.9).
            state["flags"]["held_cum"] = bool(pending.get("held"))
            events.append({"event": "climax_cum", "who": "her"})
            _log(state, "player", "cum")
            _finish(state, "player", "climax", events)
            return state, events
        context = ("cum_clash" if pending and pending.get("kind") == "clash"
                   else "cum_her_window" if pending and pending.get("kind") == "window"
                   else "cum_her_attack" if pending and pending["by"] == "her"
                   else "cum_own_content" if pending else "cum_turn")
        events.append({"event": context, "who": "her"})
        _log(state, "player", "cum")
        if state["flags"].get("tutorial"):
            # Logged like any cum, but the tutorial keeps going: a real match ends here.
            events.append({"event": "tutorial_cum", "who": "her"})
            return state, events
        _finish(state, "her", "cum", events)
        return state, events

    if state["phase"] == "ended":
        raise ArenaError("The match is over")

    if kind == "surrender":
        events.append({"event": "surrender", "who": "her"})
        _finish(state, "her", "surrender", events)
    elif kind == "play":
        uid = action.get("uid")
        if state["phase"] != "player" or pending:
            raise ArenaError("You can't play a card right now")
        if not playable(state, "player", uid):
            raise ArenaError("That card can't be played")
        _play(state, "player", uid, events, target=fx.check_target(state, "player", uid, action.get("target")))
    elif kind == "attack":
        if state["phase"] != "player" or pending:
            raise ArenaError("You can't attack right now")
        _board_attack(state, "player", action.get("uid"), action.get("target"), events)
    elif kind == "cover":
        _cover(state, action.get("uid"), events)
    elif kind == "counter":
        uid = action.get("uid")
        if not pending or pending.get("stage") != "cover" or uid not in counters(state, "player"):
            raise ArenaError("You can't Counter with that card right now")
        if _counter_card(state, "player", uid, events):
            _clear_flustered(state, events)
            _her_next(state, events, rng)
        else:
            state["pending"]["stage"] = "playing"
    elif kind == "resolve":
        want = action.get("n")
        if pending and want is not None and pending.get("n") is not None and want != pending["n"]:
            raise ArenaError("That play already finished")
        _resolve(state, events, rng)
    elif kind == "choose":
        _choose(state, action.get("pattern"), events)
    elif kind == "taunt":
        _taunt(state, action.get("index"), events, rng)
    elif kind == "hof":
        _hof_power(state, action.get("ability"), events)
    elif kind == "clash":
        _crown_clash(state, action.get("uid"), action.get("pattern"), events)
    elif kind == "open_window":
        if not can_open_window(state):
            raise ArenaError("You can't open your climax window right now")
        _open_window(state, "player", events)
    elif kind == "end_turn":
        if state["phase"] != "player" or pending:
            raise ArenaError("You can't end your turn right now")
        _log(state, "player", "end_turn")
        if state["flags"].get("skip_her", 0) > 0:
            # Surviving her climax window won a free turn: she skips this one.
            state["flags"]["skip_her"] -= 1
            events.append({"event": "her_skipped", "who": "her"})
            _start_player_turn(state, events, rng)
        else:
            _start_her_turn(state, events, rng)
    else:
        raise ArenaError("Unknown action")
    if state["pending"] and "n" not in state["pending"]:
        state["pending"]["n"] = state["step"]     # names this play, so a stale resolve can't hit the next one
    return state, events


def _migrate(state: dict):
    """A match saved before performers (v1): give every card its stats, ongoing cards become performers."""
    _card_texts(state)
    for side in ("player", "her"):
        for slot in state[side]["field"]:
            card = state["cards"][slot["uid"]]
            if "composure" not in slot:
                slot.update(composure=card.get("composure", 6), max=card.get("composure", 6), ready=True,
                            attacks=0, heated=False, edged=False)
    state["v"] = 2


def _hof_power(state: dict, ability: str | None, events: list):
    pending = state["pending"]
    if not pending or pending.get("kind") != "hof" or pending.get("stage") != "choose":
        raise ArenaError("No HOF card is waiting for a power")
    if ability not in pending["options"]:
        raise ArenaError("That power isn't available for this card")
    uid = pending["uid"]
    card = state["cards"][uid]
    mult, flags = _multiplier(state, uid)
    meta = card.get("hof") or {}
    if ability == "scripted":
        video = next((f for f in card["files"] if f.get("has_funscript")), None)
        seconds = min(hof.SCRIPTED_MAX_SECONDS, max(10, round((video or {}).get("duration") or 20)))
        state["pending"] = _pending("player", "dare", uid, action="scripted", stage="running", pattern={},
                                    seconds=seconds, scripted_file=(video or {}).get("id"))
        events.append({"event": "scripted_dare_start", "who": "her", "uid": uid})
        return
    share = 1.0
    if ability == "printed":
        share = hof.ABILITY_ATTACK
        printed = meta.get("printed") or {"encore": 1}
        p = state["player"]
        if printed.get("encore"):
            back = sorted((u for u in p["discard"] if u != uid), key=lambda u: -sum(state["cards"][u]["hits"]))
            back = back[:min(printed["encore"], MAX_HAND - len(p["hand"]))]
            for u in back:
                p["discard"].remove(u)
                p["hand"].append(u)
            events.append({"event": "encore", "who": "her", "uid": uid, "cards": back})
        if printed.get("steal"):
            her = state["her"]
            if her["field"] and len(p["field"]) < FIELD_SLOTS:
                slot = max(her["field"], key=lambda sl: state["cards"][sl["uid"]].get("attack", 0))
                her["field"].remove(slot)
                state["cards"][slot["uid"]]["owner"] = "player"
                slot["ready"], slot["attacks"] = False, 0
                p["field"].append(slot)
                events.append({"event": "steal", "who": "her", "uid": slot["uid"]})
            else:
                events.append({"event": "steal_nothing", "who": "her"})
        if printed.get("block_ongoing"):
            state["flags"]["her_no_ongoing"] = True
    hits = [max(1, round(h * mult * share)) for h in card["hits"]]
    state["pending"] = _pending("player", "attack", uid, hits=hits, flags=flags, assist=ability == "assist")
    events.append({"event": "assist_play" if ability == "assist" else "hof_printed", "who": "her", "uid": uid})
    _log(state, "player", "hof", uid=uid, ability=ability)


def can_clash(state: dict) -> bool:
    pending = state["pending"]
    return bool(pending and pending.get("kind") == "window" and pending["by"] == "her"
                and any(state["cards"][u]["role"] == "hof" for u in state["player"]["hand"]))


def _crown_clash(state: dict, uid: str | None, pattern: dict | None, events: list):
    """Rules §5.2: answer her climax window with a HOF card to cancel it."""
    pending = state["pending"]
    p = state["player"]
    if not can_clash(state):
        raise ArenaError("Crown Clash only answers her climax window, with a HOF card in hand")
    if uid not in p["hand"] or state["cards"][uid]["role"] != "hof":
        raise ArenaError("Clash with one of your HOF cards")
    value = (state["cards"][uid].get("hof") or {}).get("crown_value", 1)
    need = pending.get("boost")
    if need and value <= need:
        raise ArenaError(f"Her finisher is boosted with Crown Value {need}. Your card has {value}.")
    p["hand"].remove(uid)
    p["discard"].append(uid)
    p["hp"] = min(p["max"], p["hp"] + hof.CLASH_STAMINA)
    state["flags"]["skip_her"] = state["flags"].get("skip_her", 0) + 1
    zone = (pattern or {}).get("zone")
    state["pending"] = _pending("player", "clash", uid, seconds=hof.CLASH_REWARD_SECONDS,
                                pattern={"zone": zone[:20]} if isinstance(zone, str) else {},
                                beaten=pending.get("boost_uid"))
    events.append({"event": "crown_clash", "who": "her", "uid": uid})
    _log(state, "player", "clash", uid=uid)


def _beg(state: dict, pending: dict, hit: int, events: list, rng: random.Random):
    """Edge with no blocks left: she decides by personality (rules §6.7)."""
    if pending.get("begged"):
        events.append({"event": "edge_again", "who": "her"})
        return
    pending["begged"] = True
    reaction = rules.beg_reaction(state["opponent"].get("personality"), rng, state["her"].get("mood", "neutral"))
    pending["beg"] = reaction
    if reaction == "mercy":
        if pending.get("kind") == "window":
            pending["seconds"] = max(5, pending["seconds"] - rules.HER_WINDOW_EXTEND)
        elif pending.get("kind") == "milk":
            pending["cut"] = "mercy"
        else:
            pending["cut_from"], pending["cut"] = max(0, hit), "mercy"
    else:
        state["flags"]["beg_refused"] = True
        if reaction == "finish" and pending.get("kind") not in ("window", "milk"):
            pending["boost_from"] = max(0, hit)
    events.append({"event": "beg_ignored" if reaction == "ignore" else f"beg_{reaction}", "who": "her"})


def public_state(state: dict) -> dict:
    """State for the client: her hand and both decks are counts only."""
    her = dict(state["her"])
    her["hand_count"] = len(her.pop("hand"))
    her["deck_count"] = len(her.pop("deck"))
    player = dict(state["player"])
    player["deck_count"] = len(player.pop("deck"))
    visible = set(player["hand"]) | set(player["discard"]) | set(her["discard"])
    visible |= {f["uid"] for f in player["field"]} | {f["uid"] for f in her["field"]}
    visible |= {u for u in (player["leader"], her["leader"]) if u}
    if state["pending"] and state["pending"].get("uid"):
        visible.add(state["pending"]["uid"])
    return {
        "round": state["round"], "phase": state["phase"], "difficulty": state["difficulty"],
        "device_ceiling": DIFFICULTY[state["difficulty"]]["device"],
        "opponent": state["opponent"], "player": player, "her": her,
        "cards": {uid: c for uid, c in state["cards"].items() if uid in visible},
        "pending": state["pending"], "result": state["result"], "log": state["log"][-30:],
        "stats": {k: v for k, v in state["stats"].items() if k != "files_shown"},
        "playable": [uid for uid in player["hand"] if playable(state, "player", uid)]
        if state["phase"] == "player" and not state["pending"] else [],
        "can_open_window": can_open_window(state),
        "window_at": rules.PLAYER_WINDOW_BELOW,
        "her_window_at": her_window_at(state),
        "her_windows_left": max(0, her_window_uses(state) - state["flags"].get("her_windows", 0)),
        "skip_her": state["flags"].get("skip_her", 0),
        "about_to_break": state["her"]["hp"] < pers.BREAK_BELOW,
        "can_clash": can_clash(state),
        "attackers": [sl["uid"] for sl in player["field"] if can_attack(state, "player", sl)]
        if state["phase"] == "player" and not state["pending"] else [],
        "targets": attack_targets(state, "player"),
        "field_slots": FIELD_SLOTS,
        "counters": counters(state, "player") if (state["pending"] or {}).get("stage") == "cover" else [],
        "cover_ok": bool(state["pending"] and state["pending"]["by"] == "her" and _can_cover(state, state["pending"])),
        "aim": {uid: fx.targets(state, "player", uid) for uid in player["hand"] if fx.targets(state, "player", uid) is not None},
        **({"tutorial": state["tutorial"]} if state.get("tutorial") else {}),
    }
