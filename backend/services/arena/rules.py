"""Arena M3 rule tables (rules §4.2, §6.7, §6.9, §6.11, §11.4 M3).

Pure data and small helpers the engine reads: the action flip, Dares, leader
passives, Bond relics, Prestige, begging and climax windows. All (tune).
"""
from __future__ import annotations

import math
import random

# ── Action flip (§4.2) ────────────────────────────────────────────────────────
FLIP_SHARE = 1 / 3            # this share of the deck's Scenes flips each match
FLIP_MIN = 3
ACTION_BY_SPICE = {"Safe": "calm", "Suggestive": "shift", "Explicit": "dare", "Hardcore": "overdrive"}
# Rarity decides strength: which parts of the pattern the player picks.
ACTION_CHOICES = {"C": [], "R": ["speed"], "SR": ["speed", "zone"], "UR": ["speed", "zone", "rhythm"],
                  "SPR": ["speed", "zone", "rhythm"]}
LOCK_TURNS = {"SPR": 3}       # SPR Calm/Shift: the chosen pattern holds for her next 3 attacks
SOFTEN = {"calm": 0.7, "shift": 0.75}           # her next attack's damage
# Fixed effect for C (no choice). Calm always plays slow.
FIXED_PATTERN = {"calm": {"speed": 0.2}, "shift": {"zone": "tip", "rhythm": "slow_tease"}}
CALM_MAX_SPEED = 0.35
SPEED_OPTIONS = {
    "calm": [0.1, 0.2, 0.3],
    "shift": [0.3, 0.5, 0.7],
    "dare": [0.6, 0.75, 0.9, 1.0],
    "overdrive": [0.85, 0.95, 1.0],
}
DARE = {
    "dare":      {"speed": 0.75, "seconds": 15, "damage": 1.8},
    "overdrive": {"speed": 0.95, "seconds": 20, "damage": 2.6},
}
DARE_SPR_BONUS = 1.25         # SPR Dares: full control and +25% damage
FREE_HIT = 10                 # a failed Dare gives her this hit (× her difficulty damage)

# ── Prestige (§4.1) ───────────────────────────────────────────────────────────
PRESTIGE_DAMAGE = 1.15        # Prestige cards hit 15% harder
PRESTIGE_ACTION_TURNS = 2     # a Prestige Calm/Shift lasts twice as long
PRESTIGE_WINDOW_SECONDS = 5   # a Prestige Leader adds 5 s to the player's climax window

# ── Leaders (§4.1) ────────────────────────────────────────────────────────────
# Every Leader: deck cards that share a creator with it hit harder (by rarity).
LEADER_DAMAGE = {"C": 0.10, "R": 0.15, "SR": 0.20, "UR": 0.25, "SPR": 0.30}
# On top, each Leader has one style, picked by its creator's personality.
# Values by rarity C, R, SR, UR, SPR (tune).
LEADER_STYLES = {
    "vigor":  {"name": "Vigor", "hp": (10, 15, 20, 25, 30)},
    "fierce": {"name": "Fierce", "damage": (0.05, 0.08, 0.10, 0.12, 0.15)},   # every card hits harder
    "guard":  {"name": "Guard", "blocks": (1, 1, 2, 2, 3), "hp": (0, 0, 5, 5, 10)},
    "tease":  {"name": "Tease", "window": (3, 4, 6, 8, 10), "hp": (0, 5, 5, 10, 10)},
}
STYLE_BY_PERSONALITY = {
    "warm": "vigor", "mommy": "vigor", "deredere": "vigor",
    "bold": "fierce", "dominant": "fierce", "yandere": "fierce", "cold": "fierce",
    "shy": "guard", "dandere": "guard", "kuudere": "guard", "tsundere": "guard",
    "teasing": "tease", "playful": "tease",
}
STYLE_ORDER = ("vigor", "fierce", "guard", "tease")
HER_LEADER_SHARE = 0.5        # her Leader gives half the same-creator bonus
HER_GUARD_CUT = (0.04, 0.05, 0.06, 0.08, 0.10)   # her Guard Leader: damage she takes −x% (she has no blocks)
_RARITY_INDEX = {"C": 0, "R": 1, "SR": 2, "UR": 3, "SPR": 4}


def leader_style(profile: dict) -> str:
    """The Leader's style: its creator's personality, else a fixed pick by card id."""
    style = STYLE_BY_PERSONALITY.get((profile.get("personality") or "").lower())
    return style or STYLE_ORDER[int(profile.get("card_id") or 0) % len(STYLE_ORDER)]


def leader_bonus(profile: dict) -> dict:
    """{style, name, same, hp, blocks, window, damage} for this Leader."""
    rarity = profile.get("rarity") if profile.get("rarity") in _RARITY_INDEX else "C"
    i = _RARITY_INDEX[rarity]
    style = leader_style(profile)
    table = LEADER_STYLES[style]
    return {"style": style, "name": table["name"], "same": LEADER_DAMAGE[rarity],
            "hp": table.get("hp", (0,) * 5)[i], "blocks": table.get("blocks", (0,) * 5)[i],
            "window": table.get("window", (0,) * 5)[i], "damage": table.get("damage", (0,) * 5)[i],
            "cut": HER_GUARD_CUT[i] if style == "guard" else 0}

# ── Bond relics ───────────────────────────────────────────────────────────────
RELIC_KINDS = ("vigor", "climax", "guard", "flip")
RELIC = {
    "vigor":  {"C": 5, "R": 8, "SR": 12, "UR": 16, "SPR": 20},     # + Stamina
    "climax": {"C": 2, "R": 3, "SR": 4, "UR": 5, "SPR": 6},        # + seconds on your climax window
    "guard":  {"C": 1, "R": 1, "SR": 1, "UR": 2, "SPR": 2},        # + blocks
    "flip":   {"C": 1, "R": 1, "SR": 1, "UR": 1, "SPR": 1},        # +1 opening card (it flipped a Scene before the effect library)
}

# ── Climax windows (§6.9) ─────────────────────────────────────────────────────
WINDOW_SECONDS = 20
PLAYER_WINDOW_BELOW = 25      # her Composure under this lets the player open one
HER_WINDOW_BELOW = {"easy": 15, "normal": 25, "brutal": 35}
HER_WINDOW_USES = 1
HER_WINDOW_EXTEND = 5         # a block in her window adds 5 s
WINDOW_SURVIVE_DAMAGE = 15    # surviving her window hurts her and wins a free turn
PLAYER_WINDOW_CLOSE_DAMAGE = 10   # your window closing without a cum still hurts her
HELD_MULT = 2                 # "holding it" doubles that, and a cum after holding pays more
HELD_CREDIT_BONUS = 1.5

# ── Begging (§6.7) ────────────────────────────────────────────────────────────
# mercy: acts as a block and slows down · ignore: nothing · finish: tip focus,
# remaining hits +25% · tease: slows 5 s, then goes harder.
BEG = {
    "warm":     {"mercy": 6, "tease": 3, "ignore": 1},
    "mommy":    {"mercy": 6, "tease": 3, "ignore": 1},
    "deredere": {"mercy": 7, "tease": 2, "ignore": 1},
    "shy":      {"mercy": 5, "ignore": 3, "tease": 2},
    "dandere":  {"mercy": 5, "ignore": 4, "tease": 1},
    "playful":  {"tease": 5, "mercy": 3, "ignore": 2},
    "teasing":  {"tease": 7, "ignore": 2, "mercy": 1},
    "tsundere": {"ignore": 4, "mercy": 3, "tease": 3},
    "kuudere":  {"ignore": 6, "mercy": 2, "tease": 2},
    "cold":     {"ignore": 8, "finish": 1, "mercy": 1},
    "bold":     {"finish": 4, "ignore": 3, "tease": 3},
    "dominant": {"finish": 5, "ignore": 3, "tease": 2},
    "yandere":  {"finish": 4, "tease": 3, "mercy": 2, "ignore": 1},
}
BEG_FINISH_MULT = 1.25
DENIAL_HOURS = {"easy": 1, "normal": 2, "brutal": 4}


def beg_reaction(personality: str | None, rng: random.Random, mood: str = "neutral") -> str:
    from services.arena.personality import beg_mood_weights
    weights = beg_mood_weights(BEG.get((personality or "").lower()) or BEG["bold"], mood)
    kinds = list(weights)
    return rng.choices(kinds, weights=[weights[k] for k in kinds])[0]


def relic_kind(card_id: int) -> str:
    """Each Bond card has one fixed relic effect."""
    return RELIC_KINDS[int(card_id) % len(RELIC_KINDS)]


def relic_text(card_id: int, rarity: str) -> str:
    kind = relic_kind(card_id)
    value = RELIC[kind].get(rarity, 1)
    return {
        "vigor": f"+{value} Stamina",
        "climax": f"+{value} s on your climax window",
        "guard": f"+{value} block{'s' if value > 1 else ''}",
        "flip": "+1 card in your opening hand",
    }[kind]


def leader_text(profile: dict, her: bool = False) -> str:
    """Her Leader: half the same-creator bonus, no blocks or climax seconds (she
    has neither); a Guard Leader cuts the damage she takes instead."""
    p = leader_bonus(profile)
    same = p["same"] * (HER_LEADER_SHARE if her else 1)
    parts = [p["name"], f"same creator +{round(same * 100)}%"]
    if p["damage"]:
        parts.append(f"all cards +{round(p['damage'] * 100)}%")
    if p["hp"]:
        parts.append(f"+{p['hp']} Stamina")
    if her:
        if p["cut"]:
            parts.append(f"takes −{round(p['cut'] * 100)}%")
        return " · ".join(parts)
    if p["blocks"]:
        parts.append(f"+{p['blocks']} block{'s' if p['blocks'] > 1 else ''}")
    window = p["window"] + (PRESTIGE_WINDOW_SECONDS if profile.get("prestige") else 0)
    if window:
        parts.append(f"climax window +{window} s")
    return " · ".join(parts)


# ── Performers and spells (§4.5) ──────────────────────────────────────────────
# Spells act when played and go to the discard pile. Performers land on the
# board warming up, attack from their owner's next turn, can Cover at once, and
# leave when their Composure runs out (flustered). All (tune).
FIELD_SLOTS = 4
PERFORMER_ROLES = {"scene", "cosplay", "collab"}
PERFORMER_ATTACK = {"C": 4, "R": 5, "SR": 7, "UR": 10, "SPR": 12}
PERFORMER_COMPOSURE = {"C": 6, "R": 9, "SR": 12, "UR": 16, "SPR": 20}
COSPLAY_ATTACK = 0.8          # cosplay hits softer but ×1.5 when it matches (SYNERGY)
COLLAB_HIT_SHARE = 0.6        # a collab hits once per creator for 60% of the attack
HOF_ATTACK_BONUS = 2          # a HOF card that Assists joins as a performer this much stronger
HOF_COMPOSURE_BONUS = 4
ATTACK_FLUSTER = 3            # every attack costs the performer this much Composure
# Her personality changes how fast she loses her cool (both from attacking and from hits).
FLUSTER_BY_PERSONALITY = {"shy": 1.5, "dandere": 1.5, "tsundere": 1.25, "cold": 0.5, "kuudere": 0.5}
HEATED_MULT = 1.5             # a performer who survives a Cover hits this much harder next time
INSATIABLE_ATTACKS = 2
SQUIRT_SPLASH = 4             # a Squirt girl leaving the board hits every enemy performer

# Keywords come from the card's face traits (its file's tags). Every performer
# gets at least one; rarity caps how many.
KEYWORDS = {
    "bratty":        ("Bratty", "Must be attacked first."),
    "insatiable":    ("Insatiable", "Attacks twice."),
    "eager":         ("Eager", "No warm-up."),
    "tough":         ("Tough", "+4 Composure."),
    "exhibitionist": ("Exhibitionist", "+1 attack per girl beside her."),
    "squirt":        ("Squirt", "Flustered: enemy girls −4."),
    "seductive":     ("Seductive", "Covering: attacker −3 more."),
    "edging":        ("Edging", "Holds at 1 once."),
    "yuri":          ("Yuri", "+3 attack with another girl out."),
    "relentless":    ("Relentless", "Can't be Covered."),
    "thick":         ("Thick", "+3 vs girls."),
    "unflappable":   ("Unflappable", "Attacking costs nothing."),
}
KEYWORD_TAGS = {
    "insatiable":    {"orgy", "gangbang", "double penetration", "after sex", "tentacle sex"},
    "squirt":        {"wet", "pussy juice", "squirting", "spread pussy"},
    "relentless":    {"blowjob", "oral sex", "handjob", "titjob", "facial", "deepthroat"},
    "eager":         {"spread legs", "on all fours", "top-down bottom-up", "bent over", "doggy style", "cowgirl", "reverse cowgirl"},
    "bratty":        {"twin tails", "school uniform", "ahoge", "pantyshot", "skirt lift", "panty pull"},
    "yuri":          {"yuri"},
    "exhibitionist": {"nude", "bottomless", "see-through", "pasties", "micro bikini", "topless", "implied nudity"},
    "seductive":     {"lingerie", "garter belt", "garter straps", "fishnets", "high heels", "thong", "corset", "highleg"},
    "edging":        {"restrained", "collar", "covering breasts", "convenient censoring", "covered nipples"},
    "thick":         {"ass focus", "wide hips", "chubby", "ass visible through thighs", "thigh gap"},
    "tough":         {"abs", "toned", "muscular", "latex", "bodysuit", "skin tight"},
    "unflappable":   {"office outfit", "maid outfit", "nurse outfit", "standing"},
}
KEYWORD_COUNT = {"C": 1, "R": 1, "SR": 2, "UR": 2, "SPR": 3}
STRONG_KEYWORDS = {"insatiable", "relentless"}            # SR and up only
FALLBACK_KEYWORDS = ("tough", "eager", "seductive", "edging", "thick")


# Stat A: the content you've gooned to hardest hits hardest (both sides).
GOON_WEIGHTS = {"cums": 10, "edges": 2, "views": 1}
GOON_STEP = 20                # score 20 → +1, 60 → +2, 140 → +3, 300 → +4, 620 → +5, 1260 → +6
GOON_MAX = 6
# Stat C: girls of creators you love hold out longer (love 0..1 from services.rarity.love_scores).
LOVE_COMPOSURE = 6


def goon_bonus(card: dict) -> int:
    g = card.get("gooned") or {}
    score = sum(g.get(k, 0) * w for k, w in GOON_WEIGHTS.items())
    return min(GOON_MAX, int(math.log2(1 + score / GOON_STEP)))


def _cums(card: dict) -> str:
    n = (card.get("gooned") or {}).get("cums", 0)
    return f"{n} cum" if n == 1 else f"{n} cums"


def love_bonus(card: dict) -> int:
    return round(min(1.0, max(0.0, float(card.get("love") or 0))) * LOVE_COMPOSURE)


def is_performer(card: dict) -> bool:
    return card.get("role") in PERFORMER_ROLES and not card.get("action")


def keywords_for(card: dict) -> list[str]:
    """Keywords from the card's face traits, in KEYWORD_TAGS order; one fallback if none match."""
    traits = set(card.get("traits") or [])
    rarity = card.get("rarity") if card.get("rarity") in KEYWORD_COUNT else "C"
    found = []
    for key, tags in KEYWORD_TAGS.items():
        if key in STRONG_KEYWORDS and rarity in ("C", "R"):
            continue
        if traits & tags:
            found.append(key)
    found = found[:KEYWORD_COUNT[rarity]]
    if not found:
        found = [FALLBACK_KEYWORDS[int(card.get("card_id") or 0) % len(FALLBACK_KEYWORDS)]]
    return found


def fluster_cost(card: dict) -> int:
    if "unflappable" in (card.get("keywords") or []):
        return 0
    mult = FLUSTER_BY_PERSONALITY.get((card.get("personality") or "").lower(), 1.0)
    return max(1, round(ATTACK_FLUSTER * mult))


def performer_stats(card: dict) -> dict:
    """{attack, attack_hits, composure, keywords} for a performer (or a HOF that Assists)."""
    rarity = card.get("rarity") if card.get("rarity") in PERFORMER_ATTACK else "C"
    role = card.get("role")
    if "effects" in card and role != "hof":
        # Effect library cards (rules §4.6): stats from cost × rarity efficiency, minus the effect's share.
        from services.arena.effects import stat_budget
        attack, composure = stat_budget(card.get("cost", 1), rarity, card.get("tax", 0))
    else:
        attack, composure = PERFORMER_ATTACK[rarity], PERFORMER_COMPOSURE[rarity]
    keywords = keywords_for(card)
    if role == "cosplay":
        attack = max(1, round(attack * COSPLAY_ATTACK))
    if role == "hof":
        attack += HOF_ATTACK_BONUS
        composure += HOF_COMPOSURE_BONUS
    if "tough" in keywords:
        composure += 4
    attack += goon_bonus(card)
    composure += love_bonus(card)
    if role == "collab":
        hit = max(1, round(attack * COLLAB_HIT_SHARE))
        hits = [hit] * max(2, len(card.get("creators") or []))
    else:
        hits = [attack]
    return {"attack": sum(hits), "attack_hits": hits, "composure": composure, "keywords": keywords}


# ── Card text for the hover panel (§10.5) ─────────────────────────────────────
ACTION_TEXT = {
    "calm": "Calm: her next hit −{soft}%, device slows.",
    "shift": "Shift: pick the device pattern for her next attack, −{soft}%.",
    "dare": "Dare: survive {seconds} s at {speed}% → {damage} damage.",
    "overdrive": "Overdrive: survive {seconds} s at {speed}% → {damage} damage.",
}


def keyword_lines(keywords: list[str]) -> list[str]:
    return [f"{KEYWORDS[k][0]} — {KEYWORDS[k][1]}" for k in keywords if k in KEYWORDS]


def card_text(card: dict) -> list[str]:
    """What this card does, in as few words as possible (base numbers, before
    modifiers). How the game works is in the How to play window, not here."""
    role, hits = card.get("role"), card.get("hits") or []
    total = sum(hits)
    lines: list[str] = []
    if role == "leader":
        return [leader_text(card, her=card.get("owner") == "her")]
    if role == "bond":
        return []
    action = card.get("action")
    if action:
        if action in ("calm", "shift"):
            lines.append(ACTION_TEXT[action].format(soft=round((1 - SOFTEN[action]) * 100)))
            if card.get("rarity") in LOCK_TURNS:
                lines.append(f"Lasts {LOCK_TURNS[card['rarity']]} attacks.")
        else:
            d = DARE[action]
            lines.append(ACTION_TEXT[action].format(speed=round(d["speed"] * 100), seconds=d["seconds"],
                                                    damage=round(total * d["damage"])))
        return lines
    if is_performer(card):
        stats = performer_stats(card)
        cost = fluster_cost({**card, "keywords": stats["keywords"]})
        attack = (f"{len(stats['attack_hits'])}×{stats['attack_hits'][0]}" if role == "collab" else str(stats["attack"]))
        lines.append(f"Attack {attack} · Composure {stats['composure']} · −{cost} per attack")
        persona = (card.get("personality") or "").lower()
        fluster = FLUSTER_BY_PERSONALITY.get(persona, 1.0)
        if fluster != 1:
            lines.append(f"{persona.title()}: flusters ×{fluster:g}")
        goons, love = goon_bonus(card), love_bonus(card)
        if goons:
            lines.append(f"Gooned +{goons} attack ({_cums(card)})")
        if love:
            lines.append(f"Love +{love} Composure")
        if role == "cosplay":
            lines.append("×1.5 when her creator is in play")
        if role == "collab":
            lines.append("Counts as each creator")
        lines += keyword_lines(stats["keywords"])
        lines += _effect_lines(card)
    elif role == "gallery":
        goons = goon_bonus(card)
        if total > 0:
            lines.append(f"Photo dump: {len(hits)} hits, {total + goons} damage")
            if goons:
                lines.append(f"Gooned +{goons} ({_cums(card)})")
        lines += _effect_lines(card)
    elif role == "hof":
        stats = performer_stats(card)
        lines.append(f"{total} damage · Assist girl: Attack {stats['attack']} · Composure {stats['composure']}")
        printed = (card.get("hof") or {}).get("printed") or {}
        if printed.get("encore"):
            lines.append(f"Encore {printed['encore']}")
        if printed.get("steal"):
            lines.append("Steal" + (" + she can't summon next turn" if printed.get("block_ongoing") else ""))
        lines.append("Last Stand · Crown Clash")
    if card.get("prestige"):
        lines.append(f"Prestige +{round((PRESTIGE_DAMAGE - 1) * 100)}%")
    return lines


def _effect_lines(card: dict) -> list[str]:
    from services.arena.effects import effect_lines
    return effect_lines(card)


def flip_count(scene_count: int) -> int:
    if scene_count <= 0:
        return 0
    return min(scene_count, max(FLIP_MIN, round(scene_count * FLIP_SHARE)))


def clean_pattern(kind: str, rarity: str, pattern: dict | None) -> dict:
    """Keep only the parts this rarity may choose; Calm stays slow."""
    allowed = ACTION_CHOICES.get(rarity, [])
    pattern = pattern or {}
    out: dict = {}
    if "speed" in allowed:
        options = SPEED_OPTIONS[kind]
        try:
            speed = float(pattern.get("speed"))
        except (TypeError, ValueError):
            speed = None
        if speed is not None:
            out["speed"] = min(options, key=lambda o: abs(o - speed))
    for key in ("zone", "rhythm"):
        if key in allowed and isinstance(pattern.get(key), str):
            out[key] = pattern[key][:20]
    if kind in FIXED_PATTERN:
        out = {**FIXED_PATTERN[kind], **out} if not allowed else out
        if kind == "calm":
            out["speed"] = min(out.get("speed", FIXED_PATTERN["calm"]["speed"]), CALM_MAX_SPEED)
    return out
