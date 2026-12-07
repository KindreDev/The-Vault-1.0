"""Arena Ranked (rules §8): tiers, points, the simulated ladder, promotions,
automatic stakes, seasons. All numbers (tune).

The ladder holds every creator / character with 20+ catalogue cards plus the
player (key "player"). Creators move by simulated matches (ladder_sim.py) and
by fighting the player. The player's tier is gated: points stop at the top of
the tier until a promotion fight against a gatekeeper from the next tier is won.
"""
from __future__ import annotations

import json
import random
from collections import Counter
from datetime import datetime

from sqlalchemy.orm import Session

from models import ArenaLadder, ArenaMatch, ArenaSeason, ArenaSimResult, Card, CardType, Creator, HofCrown

TIERS = ("Bronze", "Silver", "Gold", "Platinum", "Diamond", "Master", "Vault Legend")
TIER_FLOOR = (0, 200, 400, 600, 800, 1000, 1200)
TIER_DIFFICULTY = ("easy", "easy", "normal", "normal", "brutal", "brutal", "brutal")
WIN_POINTS, LOSS_POINTS, TIER_STEP = 25, 20, 5
MIN_DELTA, MAX_DELTA = 10, 50
MATCHMAKING_RANGE = 150
MATCHMAKING_COUNT = 8
LADDER_MIN_CARDS = 20
LAST_STAND_DESTROY = 0.5            # Ranked: a burned Last Stand card is destroyed half the time
PLAYER = "player"
# §8.4 automatic stakes per tier: (count, max rarity, required minimums)
AUTO_STAKES = (
    (2, "R", {}), (3, "SR", {}), (4, None, {"SR": 1}), (5, None, {"UR": 1}), (6, None, {"UR": 1}),
    (8, None, {"SPR|UR2": 1}), (6, None, {"LEADER": 1}),
)
# §8.3 Offering needed to promote out of tier i (Crown Value), Vault Legend special.
OFFERING_VALUE = (1, 3, 4.5, 6, 9)
RANK = {"C": 0, "R": 1, "SR": 2, "UR": 3, "SPR": 4}


def tier_of(points: int) -> int:
    return max(i for i, floor in enumerate(TIER_FLOOR) if points >= floor)


def season_key(now: datetime | None = None) -> str:
    return (now or datetime.utcnow()).strftime("%Y-%m")


def key_for(creator_id: int) -> str:
    return f"c:{creator_id}"


def _seed_points(rank: int | None, crowns: int) -> int:
    """Real gooning seeds the ladder: Hall of Fame rank and crowns."""
    if rank is None:
        base = 150
    else:
        base = round(1150 * max(0.0, 1 - min(rank, 600) / 600)) + 50
    return min(1350, base + min(150, crowns * 5))


def eligible_creators(db: Session) -> list[int]:
    from services.arena.opponents import catalogue_counts
    return [cid for cid, n in catalogue_counts(db).items() if n >= LADDER_MIN_CARDS]


def ensure_ladder(db: Session) -> None:
    """Create missing ladder rows (seeded from Power Level) and the player row."""
    from services.arena.opponents import creator_ranks
    from services.crowns import crown_counts_bulk
    have = {row.key for row in db.query(ArenaLadder.key).all()}
    ids = [cid for cid in eligible_creators(db) if key_for(cid) not in have]
    if ids:
        ranks = creator_ranks(db)
        crowns = crown_counts_bulk(db, ids)
        for cid in ids:
            points = _seed_points(ranks.get(cid), crowns.get(cid, 0))
            db.add(ArenaLadder(key=key_for(cid), creator_id=cid, points=points, peak=points, tier=tier_of(points)))
    if PLAYER not in have:
        db.add(ArenaLadder(key=PLAYER, creator_id=None, points=0, peak=0, tier=0))
    if not db.query(ArenaSeason).filter(ArenaSeason.key == season_key()).first():
        db.add(ArenaSeason(key=season_key(), started_at=datetime.utcnow()))
    db.flush()


def _delta(winner_tier: int, loser_tier: int, base: int) -> int:
    return max(MIN_DELTA, min(MAX_DELTA, base + TIER_STEP * (loser_tier - winner_tier)))


def apply_result(db: Session, winner: ArenaLadder, loser: ArenaLadder, *, rounds: int = 0, reason: str = "",
                 match_id: int | None = None) -> dict:
    """Points move for both sides. Creator tiers follow points; the player's are gated."""
    up = _delta(winner.tier, loser.tier, WIN_POINTS)
    down = _delta(winner.tier, loser.tier, LOSS_POINTS)
    out = {"up": up, "down": down}
    for row, change in ((winner, up), (loser, -down)):
        row.points = max(0, row.points + change)
        row.wins = (row.wins or 0) + (1 if change > 0 else 0)
        row.losses = (row.losses or 0) + (1 if change < 0 else 0)
        row.streak = (max(0, row.streak or 0) + 1) if change > 0 else (min(0, row.streak or 0) - 1)
        if row.key == PLAYER:
            ceiling = TIER_FLOOR[row.tier + 1] - 1 if row.tier + 1 < len(TIER_FLOOR) else None
            if ceiling is not None and row.points >= ceiling:
                row.points = ceiling
                out["promotion_ready"] = True
            if row.points < TIER_FLOOR[row.tier] and row.tier > 0:
                row.tier -= 1
                out["demoted"] = TIERS[row.tier]
        else:
            row.tier = tier_of(row.points)
        row.peak = max(row.peak or 0, row.points)
        row.updated_at = datetime.utcnow()
    db.add(ArenaSimResult(season_key=season_key(), played_at=datetime.utcnow(), a_key=winner.key, b_key=loser.key,
                          winner_key=winner.key, delta_a=up, delta_b=-down, rounds=rounds, reason=reason,
                          match_id=match_id))
    return out


def player_row(db: Session) -> ArenaLadder:
    ensure_ladder(db)
    return db.get(ArenaLadder, PLAYER)


def promotion_ready(row: ArenaLadder) -> bool:
    return row.tier + 1 < len(TIERS) and row.points >= TIER_FLOOR[row.tier + 1] - 1


def challenge_tickets(db: Session) -> set[int]:
    """Creators the player can challenge at any rank gap: owns one of her HOF cards (§5.2)."""
    from models import CardInventory
    rows = (db.query(Card.source_creator_id).join(CardInventory, CardInventory.card_id == Card.id)
            .filter(Card.card_type == CardType.hof, CardInventory.quantity > 0).distinct().all())
    return {cid for (cid,) in rows if cid}


def me(db: Session) -> dict:
    row = player_row(db)
    db.commit()
    standings = db.query(ArenaLadder).order_by(ArenaLadder.points.desc(), ArenaLadder.key).all()
    position = next((i + 1 for i, r in enumerate(standings) if r.key == PLAYER), None)
    nxt = row.tier + 1 if row.tier + 1 < len(TIERS) else None
    return {
        "points": row.points, "tier": row.tier, "tier_name": TIERS[row.tier], "peak": row.peak,
        "wins": row.wins or 0, "losses": row.losses or 0, "streak": row.streak or 0, "position": position,
        "ladder_size": len(standings), "promotion_ready": promotion_ready(row),
        "next_tier": TIERS[nxt] if nxt is not None else None,
        "next_floor": TIER_FLOOR[nxt] if nxt is not None else None,
        "difficulty": TIER_DIFFICULTY[row.tier], "auto_stake": describe_auto_stake(row.tier),
        "offering": describe_offering(db, row.tier) if promotion_ready(row) else None,
        "champion": standings[0].key == PLAYER if standings else False,
        "season": season_key(),
    }


def describe_auto_stake(tier: int) -> str:
    count, max_rarity, need = AUTO_STAKES[tier]
    if "LEADER" in need:
        return "Your Leader card plus 5 more"
    text = f"{count} cards"
    if max_rarity:
        text += f" (up to {max_rarity})"
    if "SR" in need:
        text += ", at least 1 SR"
    if "UR" in need:
        text += ", at least 1 UR"
    if "SPR|UR2" in need:
        text += ", at least 1 SPR or 2 UR"
    return text


def _visible(db: Session, query):
    """Leave out creators the player hides from the Arena (prefs.py)."""
    from services.arena.prefs import excluded_creator_ids
    hidden = excluded_creator_ids(db)
    return query.filter(~ArenaLadder.creator_id.in_(hidden)) if hidden else query


def _hidden_keys(db: Session) -> set[str]:
    from services.arena.prefs import excluded_creator_ids
    return {key_for(cid) for cid in excluded_creator_ids(db)}


def _names(db: Session, ids: list[int]) -> dict[int, str]:
    return {cid: name for cid, name in db.query(Creator.id, Creator.name).filter(Creator.id.in_(ids)).all()} if ids else {}


def standings(db: Session, limit: int = 100) -> dict:
    ensure_ladder(db)
    db.commit()
    rows = _visible(db, db.query(ArenaLadder)).order_by(ArenaLadder.points.desc(), ArenaLadder.key).limit(limit).all()
    names = _names(db, [r.creator_id for r in rows if r.creator_id])
    out = []
    for i, r in enumerate(rows, 1):
        out.append({"position": i, "key": r.key, "creator_id": r.creator_id,
                    "name": "You" if r.key == PLAYER else names.get(r.creator_id, "?"),
                    "points": r.points, "tier": r.tier, "tier_name": TIERS[r.tier], "wins": r.wins or 0,
                    "losses": r.losses or 0, "streak": r.streak or 0,
                    "avatar": f"/api/creators/{r.creator_id}/avatar" if r.creator_id else None})
    me_row = db.get(ArenaLadder, PLAYER)
    if me_row and not any(r["key"] == PLAYER for r in out):
        pos = _visible(db, db.query(ArenaLadder)).filter(ArenaLadder.points > me_row.points).count() + 1
        out.append({"position": pos, "key": PLAYER, "creator_id": None, "name": "You", "points": me_row.points,
                    "tier": me_row.tier, "tier_name": TIERS[me_row.tier], "wins": me_row.wins or 0,
                    "losses": me_row.losses or 0, "streak": me_row.streak or 0, "avatar": None})
    return {"rows": out, "champion": out[0] if out else None, "season": season_key()}


def feed(db: Session, limit: int = 40) -> dict:
    hidden = _hidden_keys(db)
    rows = [r for r in db.query(ArenaSimResult).order_by(ArenaSimResult.id.desc()).limit(limit * 2).all()
            if r.a_key not in hidden and r.b_key not in hidden][:limit]
    ids = {int(k[2:]) for r in rows for k in (r.a_key, r.b_key) if k.startswith("c:")}
    names = _names(db, list(ids))

    def name(key):
        return "You" if key == PLAYER else names.get(int(key[2:]), "?") if key.startswith("c:") else key
    items = [{"id": r.id, "at": r.played_at.isoformat() + "Z" if r.played_at else None, "winner": name(r.a_key),
              "loser": name(r.b_key), "up": r.delta_a, "down": -r.delta_b, "you": PLAYER in (r.a_key, r.b_key),
              "reason": r.reason} for r in rows]
    # Rivalries: the creators the player has met most, with the record.
    mine = db.query(ArenaSimResult).filter((ArenaSimResult.a_key == PLAYER) | (ArenaSimResult.b_key == PLAYER)).all()
    record: dict[str, list[int]] = {}
    for r in mine:
        other = r.b_key if r.a_key == PLAYER else r.a_key
        wl = record.setdefault(other, [0, 0])
        wl[0 if r.winner_key == PLAYER else 1] += 1
    rival_ids = [int(k[2:]) for k in record if k.startswith("c:")]
    rnames = _names(db, rival_ids)
    rivals = sorted(({"name": rnames.get(int(k[2:]), "?"), "creator_id": int(k[2:]), "wins": w, "losses": l}
                     for k, (w, l) in record.items() if k.startswith("c:") and w + l >= 2 and k not in hidden),
                    key=lambda x: -(x["wins"] + x["losses"]))[:6]
    hot = (_visible(db, db.query(ArenaLadder)).filter(ArenaLadder.streak >= 3).order_by(ArenaLadder.streak.desc()).limit(5).all())
    hnames = _names(db, [h.creator_id for h in hot if h.creator_id])
    streaks = [{"name": "You" if h.key == PLAYER else hnames.get(h.creator_id, "?"), "streak": h.streak} for h in hot]
    return {"results": items, "rivals": rivals, "streaks": streaks}


MATCH_SPREAD = 50            # RP gap at which a creator is half as likely to be your match


def opponents(db: Session) -> list[dict]:
    """Matchmaking: creators near the player's points, plus Challenge-ticket creators at any gap."""
    me_row = player_row(db)
    db.commit()
    near = (_visible(db, db.query(ArenaLadder)).filter(ArenaLadder.key != PLAYER,
                                         ArenaLadder.points.between(me_row.points - MATCHMAKING_RANGE,
                                                                    me_row.points + MATCHMAKING_RANGE))
            .order_by(ArenaLadder.points).all())
    if len(near) < MATCHMAKING_COUNT:
        near = sorted(_visible(db, db.query(ArenaLadder)).filter(ArenaLadder.key != PLAYER).all(),
                      key=lambda r: abs(r.points - me_row.points))[:MATCHMAKING_COUNT]
    near = sorted(near, key=lambda r: abs(r.points - me_row.points))[:MATCHMAKING_COUNT]
    tickets = challenge_tickets(db)
    extra = [r for r in _visible(db, db.query(ArenaLadder)).filter(ArenaLadder.creator_id.in_(list(tickets))).all()
             if r.key not in {n.key for n in near}] if tickets else []
    names = _names(db, [r.creator_id for r in near + extra])
    return [{"creator_id": r.creator_id, "name": names.get(r.creator_id, "?"), "points": r.points,
             "tier": r.tier, "tier_name": TIERS[r.tier], "ticket": r.creator_id in tickets,
             "avatar": f"/api/creators/{r.creator_id}/avatar", "near": r in near}
            for r in near + extra]


# ── Automatic stakes (§8.4) ──────────────────────────────────────────────────
def auto_stake(db: Session, deck_cards: list[int], leader_id: int | None, tier: int, seed: int) -> list[int]:
    from services.arena.cards import card_rarity
    from models import CardInventory
    count, max_rarity, need = AUTO_STAKES[tier]
    rng = random.Random(f"{seed}:auto-stake")
    # The deck's own cards first; when the deck can't cover the tier's rule
    # (a Bronze stake is "up to R"), the rest of the collection fills in.
    spare = [cid for (cid,) in db.query(CardInventory.card_id).filter(CardInventory.quantity > 0).all()
             if cid not in set(deck_cards)]
    rng.shuffle(spare)
    spare = spare[:400]
    cards = {c.id: c for c in db.query(Card).filter(Card.id.in_(list(set(deck_cards) | set(spare))),
                                                     Card.is_legacy.is_(False)).all()}
    pool = [cid for cid in deck_cards if cid in cards]
    rng.shuffle(pool)
    pool += [cid for cid in spare if cid in cards]
    copies = Counter(deck_cards)
    for cid in spare:
        copies[cid] = 1

    def ok_type(cid, allow_locked):
        kind = cards[cid].card_type.value if hasattr(cards[cid].card_type, "value") else str(cards[cid].card_type)
        return allow_locked or kind not in ("hof", "bond")

    for allow_locked in (False, True):
        picked: list[int] = []
        if "LEADER" in need:
            if not leader_id:
                raise ValueError("Vault Legend stakes need your Leader card")
            picked.append(leader_id)
        rarity = lambda cid: card_rarity(cards[cid])   # noqa: E731
        candidates = [cid for cid in pool if ok_type(cid, allow_locked)
                      and (not max_rarity or RANK[rarity(cid)] <= RANK[max_rarity])]
        if "SR" in need:
            picked += [next((c for c in candidates if rarity(c) == "SR"), None)]
        if "UR" in need:
            picked += [next((c for c in candidates if rarity(c) == "UR"), None)]
        if "SPR|UR2" in need:
            spr = next((c for c in candidates if rarity(c) == "SPR"), None)
            urs = [c for c in candidates if rarity(c) == "UR"][:2]
            picked += [spr] if spr else (urs if len(urs) == 2 else [None])
        if None in picked:
            continue
        taken = Counter(picked)
        for cid in candidates:
            if len(picked) >= count:
                break
            if taken[cid] < copies[cid]:
                picked.append(cid)
                taken[cid] += 1
        if len(picked) >= count:
            return picked[:count]
    raise ValueError(f"Your deck can't cover the {TIERS[tier]} automatic stake: {describe_auto_stake(tier)}")


# ── Offerings (§8.3) ─────────────────────────────────────────────────────────
def reigning_queen(db: Session) -> int | None:
    row = (db.query(HofCrown.creator_id).filter(HofCrown.period_type == "alltime")
           .order_by(HofCrown.won_at.desc(), HofCrown.id.desc()).first())
    return row[0] if row else None


def describe_offering(db: Session, tier: int) -> str:
    if tier >= len(OFFERING_VALUE):
        return "An all-time crown card (SPR), or HOF cards of the Reigning Queen: 3 SR, 2 UR or 1 SPR of hers"
    return f"HOF cards worth Crown Value {OFFERING_VALUE[tier]} (a HOF card of the gatekeeper herself always counts)"


def check_offering(db: Session, tier: int, card_ids: list[int], gatekeeper_id: int) -> None:
    from services.arena.cards import card_rarity
    from services.arena.hof import hof_meta
    from services.arena.stakes import validate_player_stake
    cards = validate_player_stake(db, card_ids)
    if not cards:
        raise ValueError("A promotion needs an Offering")
    for card in cards:
        kind = card.card_type.value if hasattr(card.card_type, "value") else str(card.card_type)
        if kind != "hof":
            raise ValueError("Offerings are HOF cards only")
    meta = hof_meta(db, [c.id for c in cards], {c.id: card_rarity(c) for c in cards})
    if tier >= len(OFFERING_VALUE):
        if any(meta[c.id]["source"] == "crown" and meta[c.id]["period"] == "alltime" for c in cards):
            return
        queen = reigning_queen(db)
        hers = Counter(card_rarity(c) for c in cards if c.source_creator_id == queen)
        if hers["SPR"] >= 1 or hers["UR"] >= 2 or hers["SR"] >= 3:
            return
        raise ValueError("Vault Legend needs an all-time crown card, or 3 SR / 2 UR / 1 SPR HOF cards of the Reigning Queen")
    if any(c.source_creator_id == gatekeeper_id for c in cards):
        return
    total = sum(meta[c.id]["crown_value"] for c in cards)
    if total < OFFERING_VALUE[tier]:
        raise ValueError(f"Your Offering is worth Crown Value {total}; this promotion needs {OFFERING_VALUE[tier]}")


def gatekeeper(db: Session, tier: int) -> ArenaLadder:
    """A creator who is actually in the next tier: the strongest one there."""
    nxt = tier + 1
    hi = TIER_FLOOR[nxt + 1] if nxt + 1 < len(TIER_FLOOR) else 10 ** 9
    row = (_visible(db, db.query(ArenaLadder)).filter(ArenaLadder.key != PLAYER, ArenaLadder.points >= TIER_FLOOR[nxt],
                                        ArenaLadder.points < hi).order_by(ArenaLadder.points.desc()).first())
    if not row:
        row = (_visible(db, db.query(ArenaLadder)).filter(ArenaLadder.key != PLAYER, ArenaLadder.points >= TIER_FLOOR[nxt])
               .order_by(ArenaLadder.points).first())
    if not row:
        raise ValueError(f"No creator is in {TIERS[nxt]} yet to guard the promotion")
    return row


# ── Starting and finishing Ranked matches ────────────────────────────────────
def start(db: Session, deck_id: int, opponent_id: int | None = None) -> dict:
    """Ranked matchmaking: a random creator near your points (closer = likelier).
    You only pick your opponent in a promotion fight (rules §8, 2026-12-02)."""
    from services.arena import matches
    me_row = player_row(db)
    if promotion_ready(me_row):
        raise ValueError("You're at the top of your tier: win your promotion fight first")
    near = [o for o in opponents(db) if o["near"]]
    if opponent_id is None:
        if not near:
            raise ValueError("Nobody on the ladder to match you with yet")
        rng = random.Random()
        weights = [1 / (1 + abs(o["points"] - me_row.points) / MATCH_SPREAD) for o in near]
        opponent_id = rng.choices(near, weights=weights)[0]["creator_id"]
    elif opponent_id not in {o["creator_id"] for o in near}:
        raise ValueError("Ranked matchmaking picks your opponent")
    return matches.start_match(db, deck_id, opponent_id, TIER_DIFFICULTY[me_row.tier], ranked={"kind": "ranked"})


def start_promotion(db: Session, deck_id: int, offering_ids: list[int]) -> dict:
    from services.arena import matches
    from services.arena.decks import deck_contents
    me_row = player_row(db)
    if not promotion_ready(me_row):
        raise ValueError("You're not at the top of your tier yet")
    keeper = gatekeeper(db, me_row.tier)
    deck, expanded, _relics = deck_contents(db, deck_id)
    need, in_deck = Counter(offering_ids), Counter(expanded)
    for cid, n in need.items():
        if _owned(db, cid) - in_deck.get(cid, 0) < n:
            raise ValueError("Offerings are not part of the deck: you need spare copies outside this deck")
    check_offering(db, me_row.tier, offering_ids, keeper.creator_id)
    return matches.start_match(db, deck_id, keeper.creator_id, "brutal",
                               ranked={"kind": "promotion", "offering": offering_ids, "tier": me_row.tier})


def _owned(db: Session, card_id: int) -> int:
    from services.arena.stakes import owned_counts
    return owned_counts(db, [card_id]).get(card_id, 0)


def after_match(db: Session, match: ArenaMatch, state: dict, won: bool, rewards: dict) -> None:
    """Points, promotion, demotion and the Ranked-only Last Stand destruction."""
    from services.arena.stakes import _take_copy
    info = json.loads(match.ranked_json) if match.ranked_json else {}
    me_row = player_row(db)
    her = db.get(ArenaLadder, key_for(match.opponent_id))
    if not her:
        ensure_ladder(db)
        her = db.get(ArenaLadder, key_for(match.opponent_id))
        if not her:
            her = ArenaLadder(key=key_for(match.opponent_id), creator_id=match.opponent_id, points=0, peak=0, tier=0)
            db.add(her)
            db.flush()
    tier_before = me_row.tier
    if info.get("kind") == "promotion" and won:
        me_row.tier = min(len(TIERS) - 1, me_row.tier + 1)
        me_row.points = TIER_FLOOR[me_row.tier]
        me_row.peak = max(me_row.peak or 0, me_row.points)
        me_row.wins = (me_row.wins or 0) + 1
        me_row.streak = max(0, me_row.streak or 0) + 1
        her.points = max(0, her.points - LOSS_POINTS)
        her.tier = tier_of(her.points)
        db.add(ArenaSimResult(season_key=season_key(), played_at=datetime.utcnow(), a_key=PLAYER, b_key=her.key,
                              winner_key=PLAYER, delta_a=0, delta_b=-LOSS_POINTS, reason="promotion", match_id=match.id))
        rewards["ranked"] = {"promoted": TIERS[me_row.tier], "points": me_row.points}
    else:
        winner, loser = (me_row, her) if won else (her, me_row)
        moved = apply_result(db, winner, loser, rounds=state.get("round", 0), reason=match.result_reason or "",
                             match_id=match.id)
        rewards["ranked"] = {"change": moved["up"] if won else -moved["down"], "points": me_row.points,
                             "tier_name": TIERS[me_row.tier], "promotion_ready": promotion_ready(me_row)}
        if me_row.tier < tier_before:
            rewards["ranked"]["demoted"] = TIERS[me_row.tier]
            rewards["ranked"]["demoted_by"] = state["opponent"]["name"]
    # Last Stand in Ranked: each burned HOF card has a 50% chance to be destroyed (§5.2).
    rng = random.Random(f"{state['seed']}:last-stand")
    destroyed = []
    for card_id in state["flags"].get("last_stands", []):
        if rng.random() < LAST_STAND_DESTROY and _take_copy(db, card_id):
            destroyed.append(card_id)
    if destroyed:
        from services.cards import _card_to_dict
        rewards["destroyed"] = [_card_to_dict(db, db.get(Card, cid)) for cid in destroyed]


# ── Seasons ──────────────────────────────────────────────────────────────────
def rollover(db: Session, now: datetime | None = None) -> dict | None:
    """Close the previous season on the first check of a new month (lined up with
    the monthly TCG release) and soft-reset the ladder."""
    ensure_ladder(db)
    key = season_key(now)
    open_seasons = db.query(ArenaSeason).filter(ArenaSeason.ended_at.is_(None), ArenaSeason.key != key).all()
    if not open_seasons:
        return None
    from services.arena.opponents import creator_ranks
    from services.crowns import crown_counts_bulk
    rows = db.query(ArenaLadder).all()
    me_row = db.get(ArenaLadder, PLAYER)
    top = max(rows, key=lambda r: r.points)
    peak_tier = tier_of(me_row.peak or 0) if me_row else 0
    if me_row:
        peak_tier = max(peak_tier, me_row.tier)
    rewards = {"title": f"{TIERS[peak_tier]} · Season {open_seasons[0].key}", "frame": TIERS[peak_tier],
               "champion_card": "pending" if peak_tier >= TIERS.index("Master") else None}
    for season in open_seasons:
        season.ended_at = now or datetime.utcnow()
        season.champion_key = top.key
        season.player_peak_points = me_row.peak if me_row else 0
        season.player_peak_tier = peak_tier
        season.results_json = json.dumps({"rewards": rewards, "top": [
            {"key": r.key, "points": r.points} for r in sorted(rows, key=lambda r: -r.points)[:20]]})
    ranks = creator_ranks(db)
    crowns = crown_counts_bulk(db, [r.creator_id for r in rows if r.creator_id])
    for r in rows:
        if r.key == PLAYER:
            r.tier = max(0, r.tier - 2)
            r.points = TIER_FLOOR[r.tier]
        else:
            r.points = _seed_points(ranks.get(r.creator_id), crowns.get(r.creator_id, 0))
            r.tier = tier_of(r.points)
        r.peak, r.wins, r.losses, r.streak = r.points, 0, 0, 0
    if not db.query(ArenaSeason).filter(ArenaSeason.key == key).first():
        db.add(ArenaSeason(key=key, started_at=now or datetime.utcnow()))
    db.flush()
    return rewards


def seasons(db: Session) -> list[dict]:
    rows = db.query(ArenaSeason).order_by(ArenaSeason.id.desc()).limit(24).all()
    out = []
    for s in rows:
        data = json.loads(s.results_json) if s.results_json else {}
        out.append({"key": s.key, "ended": bool(s.ended_at), "player_peak_tier": TIERS[s.player_peak_tier or 0],
                    "rewards": data.get("rewards")})
    return out
