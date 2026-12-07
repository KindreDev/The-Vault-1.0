"""Opponents: who can be fought, her Power Level, and her deck (rules §6.1–6.2).

Her deck is built only from real cards: her catalogue cards plus her real
unowned Hall of Fame cards. Nothing is invented.
"""
from __future__ import annotations

import json
import logging
import os
import random
import threading
import time
from datetime import datetime

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from models import (
    ArenaCreatorProgress, Card, CardInventory, CardType, Creator, Gallery, HofRank, Image,
    gallery_creators, image_creators,
)
from services.arena.cards import COST, build_profiles, card_rarity
from services.ranking import image_score_expr

DECK_SIZE = 20
MIN_DISTINCT = 7            # 7 distinct cards × 3 copies is the smallest legal 20-card deck (starter decks)
MIN_OWN = 1                 # cards of her own she needs to be fightable; she borrows the rest (Ricardo 2026-12-04)
BORROW_POOL = 60            # other creators' cards she picks from when she's short
BORROW_PER_CREATOR = 15
DECK_CARD_TYPES = (CardType.image, CardType.gallery, CardType.variant, CardType.collab)
RARITY_WEIGHT = {"C": 1.0, "R": 1.3, "SR": 1.7, "UR": 2.2, "SPR": 2.8}
RARITY_ORDER = ["C", "R", "SR", "UR", "SPR"]
# Her deck's energy curve (cards per cost 1..5, 20 total), by how she plays.
# Keyed by real energy cost: since the effect library, cost no longer follows rarity (rules §4.6).
CURVE = {
    "aggressive": {1: 4, 2: 5, 3: 5, 4: 3, 5: 3},
    "balanced":   {1: 3, 2: 4, 3: 5, 4: 4, 5: 4},
    "defensive":  {1: 2, 2: 4, 3: 5, 4: 5, 5: 4},
}
COSTS = [1, 2, 3, 4, 5]
STYLE_OF = {"dominant": "aggressive", "bold": "aggressive", "yandere": "aggressive", "tsundere": "aggressive",
            "shy": "defensive", "dandere": "defensive", "kuudere": "defensive", "cold": "defensive"}
MAX_GALLERIES = 6   # Galleries are one-shot Skills: keep enough girls for the board
SKILL_TARGET = {"aggressive": 6, "balanced": 6, "defensive": 5}   # Skills she builds in first (tune)
EFFECT_WEIGHT = 1.4  # a card with an effect is picked this much more often than a vanilla one (tune)
EXTRA_COPY_CAP = 4  # her copies per card only when her catalogue is too small for 20
_COUNT_CACHE: dict = {"at": 0.0, "data": None, "refreshing": False}
COUNT_CACHE_SECONDS = 1800
_COUNT_LOCK = threading.Lock()      # guards the "refreshing" flag
_COMPUTE_LOCK = threading.Lock()    # one count at a time; the first request waits for the warm-up


def _her_gallery_ids(creator_id: int):
    return select(Gallery.id).where(Gallery.creator_id == creator_id).union(
        select(gallery_creators.c.gallery_id).where(gallery_creators.c.creator_id == creator_id))


def _her_image_ids(creator_id: int):
    return select(Image.id).where(Image.gallery_id.in_(_her_gallery_ids(creator_id))).union(
        select(image_creators.c.image_id).where(image_creators.c.creator_id == creator_id))


def her_catalogue_cards(db: Session, creator_id: int):
    """Her published non-legacy deck-type cards (Scene, Gallery, Cosplay, Collab)."""
    base = db.query(Card).filter(Card.is_legacy.is_(False), Card.catalog_code.isnot(None))
    cards = base.filter(Card.card_type.in_(DECK_CARD_TYPES), or_(
        Card.source_creator_id == creator_id,
        Card.linked_character_id == creator_id,
        Card.source_gallery_id.in_(_her_gallery_ids(creator_id)),
        Card.source_image_id.in_(_her_image_ids(creator_id)),
    )).all()
    seen = {c.id for c in cards}
    for card in base.filter(Card.card_type == CardType.collab).all():
        if card.id in seen:
            continue
        try:
            ids = json.loads(card.collab_data or "{}").get("creator_ids", [])
        except (TypeError, ValueError):
            ids = []
        if creator_id in ids:
            cards.append(card)
            seen.add(card.id)
    return cards


def her_unowned_hof(db: Session, creator_id: int):
    owned = select(CardInventory.card_id).where(CardInventory.quantity > 0)
    return (db.query(Card).filter(Card.card_type == CardType.hof, Card.is_legacy.is_(False),
                                  Card.source_creator_id == creator_id, Card.id.notin_(owned)).all())


def her_leader(db: Session, creator_id: int):
    cards = (db.query(Card).filter(Card.card_type == CardType.creator, Card.is_legacy.is_(False),
                                   Card.source_creator_id == creator_id).all())
    order = {"C": 0, "R": 1, "SR": 2, "UR": 3, "SPR": 4}
    return max(cards, key=lambda c: (order.get(card_rarity(c), 0), -c.id), default=None)


def _refresh_counts_in_background() -> None:
    with _COUNT_LOCK:
        if _COUNT_CACHE["refreshing"]:
            return
        _COUNT_CACHE["refreshing"] = True

    def run():
        from database import SessionLocal
        db = SessionLocal()
        try:
            with _COMPUTE_LOCK:
                _compute_counts(db)
        except Exception:
            logging.getLogger(__name__).exception("Arena catalogue count refresh failed")
        finally:
            db.close()
            _COUNT_CACHE["refreshing"] = False

    threading.Thread(target=run, name="arena-catalogue-counts", daemon=True).start()


def _counts_file() -> str:
    # Beside the database it was counted from, so a test copy never feeds the live Vault.
    from database import DB_PATH
    return os.path.join(os.path.dirname(os.path.abspath(DB_PATH)), "arena_counts.json")


def _load_saved_counts() -> bool:
    """Last session's counts from disk. They are marked stale, so the first use
    refreshes them in the background while the Arena opens at once."""
    try:
        with open(_counts_file(), encoding="utf-8") as handle:
            saved = json.load(handle)
        data = {int(cid): int(n) for cid, n in saved["data"].items()}
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        return False
    if _COUNT_CACHE["data"] is None:
        _COUNT_CACHE.update(at=0.0, data=data)
    return True


def _save_counts(data: dict[int, int]) -> None:
    path = _counts_file()
    try:
        temp = path + ".tmp"
        with open(temp, "w", encoding="utf-8") as handle:
            json.dump({"at": time.time(), "data": data}, handle)
        os.replace(temp, path)
    except OSError:
        pass   # the file only speeds up the next start


def warm_catalogue_counts() -> None:
    """Fill the count cache at startup so the first Arena visit is instant."""
    if _COUNT_CACHE["data"] is None:
        _load_saved_counts()
        _refresh_counts_in_background()


def catalogue_counts(db: Session) -> dict[int, int]:
    """Deck-type catalogue card count per creator/character.

    A stale result (from memory, or from disk after a restart) is served at
    once and refreshed in the background (stale-while-revalidate). On a slow
    disk at startup the count can take over a minute, so only the very first
    call on a brand-new install ever waits."""
    if _COUNT_CACHE["data"] is None:
        _load_saved_counts()
    data = _COUNT_CACHE["data"]
    if data is not None:
        if time.time() - _COUNT_CACHE["at"] >= COUNT_CACHE_SECONDS:
            _refresh_counts_in_background()
        return data
    with _COMPUTE_LOCK:
        if _COUNT_CACHE["data"] is not None:
            return _COUNT_CACHE["data"]
        return _compute_counts(db)


def catalogue_owner_map(db: Session, *card_filters) -> dict[int, set[int]]:
    """creator/character id -> ids of her deck-type catalogue cards (extra filters narrow the cards)."""
    owners: dict[int, set[int]] = {}

    def add(creator_id, card_id):
        if creator_id:
            owners.setdefault(creator_id, set()).add(card_id)

    gallery_owner: dict[int, set[int]] = {}
    for gid, cid in db.query(Gallery.id, Gallery.creator_id).filter(Gallery.creator_id.isnot(None)).all():
        gallery_owner.setdefault(gid, set()).add(cid)
    for gid, cid in db.query(gallery_creators.c.gallery_id, gallery_creators.c.creator_id).all():
        gallery_owner.setdefault(gid, set()).add(cid)
    file_owner: dict[int, set[int]] = {}
    for iid, cid in db.query(image_creators.c.image_id, image_creators.c.creator_id).all():
        file_owner.setdefault(iid, set()).add(cid)

    base = db.query(Card.id, Card.card_type, Card.source_creator_id, Card.linked_character_id,
                    Card.source_gallery_id, Card.collab_data, Image.id, Image.gallery_id).outerjoin(
        Image, Image.id == Card.source_image_id).filter(
        Card.is_legacy.is_(False), Card.catalog_code.isnot(None), Card.card_type.in_(DECK_CARD_TYPES), *card_filters)
    for card_id, ctype, src_creator, character, gallery_id, collab, image_id, image_gallery in base.all():
        if ctype == CardType.variant:
            add(src_creator, card_id)
            add(character, card_id)
            continue
        if ctype == CardType.collab and collab:
            try:
                for cid in json.loads(collab).get("creator_ids", []):
                    add(int(cid), card_id)
            except (TypeError, ValueError):
                pass
        for cid in file_owner.get(image_id, ()):
            add(cid, card_id)
        for cid in gallery_owner.get(gallery_id or image_gallery, ()):
            add(cid, card_id)
    return owners


def _compute_counts(db: Session) -> dict[int, int]:
    now = time.time()
    data = {cid: len(ids) for cid, ids in catalogue_owner_map(db).items()}
    _COUNT_CACHE.update(at=now, data=data)
    _save_counts(data)
    return data


RANK_DAMAGE = 0.15     # rank 1 hits +15%, rank 100 +7.5%, rank 200+ and unranked +0% (tune)


def power_for_rank(rank: int | None) -> float:
    """Power Level → her damage multiplier. Stamina is 100 for everyone (rules §6.2)."""
    if not rank:
        return 1.0
    return round(1 + RANK_DAMAGE * (1 - min(rank, 200) / 200), 3)


def creator_ranks(db: Session) -> dict[int, int]:
    return {eid: rank for eid, rank in db.query(HofRank.entity_id, HofRank.rank)
            .filter(HofRank.entity_type == "creator").all()}


def list_opponents(db: Session) -> list[dict]:
    from services.crowns import crown_counts_bulk
    counts = catalogue_counts(db)
    ranks = creator_ranks(db)
    from services.arena.prefs import excluded_creator_ids
    hidden = excluded_creator_ids(db)
    creators = [c for c in db.query(Creator).filter(Creator.id.in_(list(counts) or [0])).all() if c.id not in hidden]
    crowns = crown_counts_bulk(db, [c.id for c in creators])
    progress = {p.creator_id: p for p in db.query(ArenaCreatorProgress).all()}
    owned_hof = {cid for (cid,) in db.query(Card.source_creator_id).join(
        CardInventory, CardInventory.card_id == Card.id).filter(
        Card.card_type == CardType.hof, Card.is_legacy.is_(False), CardInventory.quantity > 0).distinct().all()}
    out = []
    for c in creators:
        p = progress.get(c.id)
        rank = ranks.get(c.id)
        out.append({
            "id": c.id, "name": c.name,
            "creator_type": c.creator_type.value if hasattr(c.creator_type, "value") else c.creator_type,
            "avatar": f"/api/creators/{c.id}/avatar" if c.avatar_path else None,
            "personality": c.personality_type or "bold",
            "hof_rank": rank,
            "power": round((power_for_rank(rank) - 1) * 100),
            "crowns": crowns.get(c.id, 0),
            "catalogue_cards": counts.get(c.id, 0),
            "fightable": counts.get(c.id, 0) >= MIN_OWN,
            "hof_ticket": c.id in owned_hof,
            "wins": p.wins if p else 0, "losses": p.losses if p else 0,
            "conquered": bool(p and p.conquered_at), "rematch_level": p.rematch_level if p else 0,
            "denied_until": (p.denied_until.isoformat() + "Z")
            if p and p.denied_until and p.denied_until > datetime.utcnow() else None,
        })
    out.sort(key=lambda o: (o["hof_rank"] is None, o["hof_rank"] or 0, o["name"].lower()))
    return out


def _cheap_scores(db: Session, cards: list[Card]) -> dict[int, float]:
    image_ids = [c.source_image_id for c in cards if c.source_image_id]
    gallery_ids = [c.source_gallery_id for c in cards if c.source_gallery_id and not c.source_image_id]
    image_score = {}
    if image_ids:
        image_score = dict(db.query(Image.id, image_score_expr()).filter(Image.id.in_(image_ids)).all())
    gallery_score = {}
    if gallery_ids:
        gallery_score = {gid: (cum or 0) * 5 + (views or 0) for gid, cum, views in db.query(
            Gallery.id, Gallery.cum_count, Gallery.view_count).filter(Gallery.id.in_(gallery_ids)).all()}
    return {c.id: float(image_score.get(c.source_image_id, 0) or gallery_score.get(c.source_gallery_id, 0) or 0)
            for c in cards}


def _enum(value) -> str:
    return value.value if hasattr(value, "value") else str(value)


def _card_creators(card: Card) -> set[int]:
    out = {card.source_creator_id, card.linked_character_id} - {None}
    if card.collab_data:
        try:
            out |= {int(i) for i in json.loads(card.collab_data).get("creator_ids", [])}
        except (TypeError, ValueError):
            pass
    return out


def _partner_ids(db: Session, creator_id: int) -> set[int]:
    """Creators she has collab cards with."""
    out: set[int] = set()
    for (data,) in db.query(Card.collab_data).filter(Card.card_type == CardType.collab, Card.is_legacy.is_(False),
                                                     Card.collab_data.isnot(None)).all():
        try:
            ids = {int(i) for i in json.loads(data).get("creator_ids", [])}
        except (TypeError, ValueError):
            continue
        if creator_id in ids:
            out |= ids
    out.discard(creator_id)
    return out


def _borrow_pool(db: Session, creator_id: int, skip: set[int], rng: random.Random) -> list[Card]:
    """Other creators' cards for a deck she can't fill herself: her collab
    partners', then random fightable creators', never a hidden creator's."""
    from services.arena.prefs import excluded_creator_ids
    hidden = set(excluded_creator_ids(db))
    partners = sorted(_partner_ids(db, creator_id) - hidden)
    others = sorted(cid for cid, n in catalogue_counts(db).items()
                    if n >= DECK_SIZE and cid != creator_id and cid not in hidden and cid not in partners)
    rng.shuffle(others)
    pool: dict[int, Card] = {}
    for cid in partners + others:
        if len(pool) >= BORROW_POOL:
            break
        cards = [c for c in her_catalogue_cards(db, cid)
                 if c.id not in skip and c.id not in pool and not (_card_creators(c) & hidden)]
        for card in (cards if len(cards) <= BORROW_PER_CREATOR else rng.sample(cards, BORROW_PER_CREATOR)):
            pool[card.id] = card
    return list(pool.values())


def build_her_deck(db: Session, creator_id: int, rng: random.Random) -> dict:
    """{leader_card_id, deck: [card ids, 20 with duplicates], profiles: {card_id: profile}}."""
    pool = her_catalogue_cards(db, creator_id)
    hof = her_unowned_hof(db, creator_id)
    if len({c.id for c in pool}) < MIN_OWN:
        raise ValueError("She doesn't have any cards for a deck yet")
    # Big catalogues are mostly UR/SPR girls: sample per rarity, and Galleries
    # (her Skills) on their own, before scoring so neither gets drowned out.
    buckets: dict[tuple, list[Card]] = {}
    for card in pool:
        buckets.setdefault((card_rarity(card), _enum(card.card_type) == "gallery"), []).append(card)
    sample: list[Card] = []
    for (rarity, is_gallery), cards in buckets.items():
        keep = (12 if rarity in ("UR", "SPR") else 80) if not is_gallery else 30
        sample.extend(cards if len(cards) <= keep else rng.sample(cards, keep))
    scores = _cheap_scores(db, sample + hof)
    from services.arena.effects import rolls_for
    rolls = rolls_for(db, sample)
    effects_of = {cid: [e["id"] for e in (r or {}).get("effects", [])] for cid, r in rolls.items()}

    def weight(card):
        w = (1.0 + scores.get(card.id, 0) ** 0.5) * RARITY_WEIGHT[card_rarity(card)] * rng.uniform(0.6, 1.4)
        return w * (EFFECT_WEIGHT if effects_of.get(card.id) else 1.0)

    ordered = sorted(sample, key=weight, reverse=True)
    hof_pick = sorted(hof, key=weight, reverse=True)[:2]
    deck: list[int] = []
    copies: dict[int, int] = {}
    personality = (db.query(Creator.personality_type).filter(Creator.id == creator_id).scalar() or "").lower()
    style = STYLE_OF.get(personality, "balanced")
    target = dict(CURVE.get(style, CURVE["balanced"]))
    cost_of = {cid: (r or {}).get("cost") or COST["C"] for cid, r in rolls.items()}
    tier_of = lambda c: min(5, max(1, cost_of.get(c.id, COST[card_rarity(c)])))
    tiers = {k: [c for c in ordered if tier_of(c) == k] for k in COSTS}
    galleries = 0
    want = min(MAX_GALLERIES, SKILL_TARGET.get(style, SKILL_TARGET["balanced"]))

    # Same copy rules as the player's decks: 3 per card, 1 for SPR and HOF; no
    # cap on how many UR/SPR/HOF (Ricardo 2026-12-02).
    def try_add(card, is_hof=False):
        nonlocal galleries
        rarity = card_rarity(card)
        limit = 1 if is_hof or rarity == "SPR" else 3
        if copies.get(card.id, 0) >= limit:
            return False
        is_gallery = _enum(card.card_type) == "gallery"
        if is_gallery and galleries >= want:
            return False
        copies[card.id] = copies.get(card.id, 0) + 1
        galleries += is_gallery
        deck.append(card.id)
        return True

    # Her HOF cards first; they count toward their cost tier.
    for card in hof_pick:
        if try_add(card, is_hof=True):
            k = COST[card_rarity(card)]
            target[k] = max(0, target[k] - 1)

    # Then her Skills: a fixed handful, as many different effects as she has,
    # 2 copies at most. Each one takes a slot from its cost tier.
    seen: set[str] = set()
    skills = [c for c in ordered if _enum(c.card_type) == "gallery"]
    for copy_round in range(2):
        # New effects first, then the rest best-first.
        for card in sorted(skills, key=lambda c: bool(set(effects_of.get(c.id, [])) <= seen)):
            if galleries >= want or len(deck) >= DECK_SIZE:
                break
            if copies.get(card.id, 0) != copy_round or (copy_round == 0 and not effects_of.get(card.id) and
                                                         any(effects_of.get(s.id) for s in skills if s.id not in copies)):
                continue
            if try_add(card):
                seen.update(effects_of.get(card.id, []))
                k = tier_of(card)
                target[k] = max(0, target[k] - 1)

    # An energy curve, not a pile of her most expensive cards: fill each cost
    # tier to its target, distinct cards before second copies. A tier she
    # can't fill passes its slots to the next cheaper tier, then up.
    def fill(cost, want):
        got = 0
        for copy_round in range(3):
            for card in tiers[cost]:
                if got >= want or len(deck) >= DECK_SIZE:
                    return got
                if copies.get(card.id, 0) == copy_round and try_add(card):
                    got += 1
        return got

    short = 0
    for cost in COSTS:
        short += target[cost] - fill(cost, target[cost])
    for cost in COSTS + COSTS[::-1]:
        if short <= 0:
            break
        short -= fill(cost, short)
    # Then anything else she has, best first.
    for _ in range(3):
        for card in ordered:
            if len(deck) >= DECK_SIZE:
                break
            try_add(card)
    # Still short (a small catalogue): borrow other creators' cards, her collab
    # partners first, so she isn't stuck with a thin deck. Her own come first.
    if len(deck) < DECK_SIZE:
        borrowed = _borrow_pool(db, creator_id, set(copies), rng)
        scores.update(_cheap_scores(db, borrowed))
        more = rolls_for(db, borrowed)
        cost_of.update({cid: (r or {}).get("cost") or COST["C"] for cid, r in more.items()})
        effects_of.update({cid: [e["id"] for e in (r or {}).get("effects", [])] for cid, r in more.items()})
        partners = _partner_ids(db, creator_id)
        borrowed.sort(key=lambda c: (not (_card_creators(c) & partners), -weight(c)))
        ordered += borrowed
        # Her Skill quota first (with effects, one copy each), then the cost
        # tiers she's short on, then anything.
        for card in [c for c in borrowed if _enum(c.card_type) == "gallery" and effects_of.get(c.id)]:
            if galleries >= want or len(deck) >= DECK_SIZE:
                break
            if not copies.get(card.id):
                try_add(card)
        have = {k: 0 for k in COSTS}
        for cid in deck:
            if cid in cost_of:
                have[min(5, max(1, cost_of[cid]))] += 1
        curve = CURVE.get(style, CURVE["balanced"])
        for cost in COSTS:
            for card in [c for c in borrowed if tier_of(c) == cost]:
                if have[cost] >= curve[cost] or len(deck) >= DECK_SIZE:
                    break
                if try_add(card):
                    have[cost] += 1
        for card in borrowed:
            if len(deck) >= DECK_SIZE:
                break
            try_add(card)
    if len(deck) < DECK_SIZE:
        for card in ordered:
            if len(deck) >= DECK_SIZE:
                break
            if _enum(card.card_type) == "gallery" and copies.get(card.id, 0) < (1 if card_rarity(card) == "SPR" else 3):
                copies[card.id] = copies.get(card.id, 0) + 1
                deck.append(card.id)
    # Last resort (nothing to borrow, e.g. every other creator hidden): she may
    # go over the copy limits, best cards first, so every creator the list shows can fight.
    for card in ordered:
        if len(deck) >= DECK_SIZE:
            break
        while copies.get(card.id, 0) < EXTRA_COPY_CAP and len(deck) < DECK_SIZE:
            copies[card.id] = copies.get(card.id, 0) + 1
            deck.append(card.id)
    if len(deck) < DECK_SIZE:
        raise ValueError("She doesn't have enough cards for a deck yet")
    leader = her_leader(db, creator_id)
    used = {c.id: c for c in ordered + hof_pick if c.id in copies}
    if leader:
        used[leader.id] = leader
    profiles = build_profiles(db, list(used.values()))
    return {"leader_card_id": leader.id if leader else None, "deck": deck, "profiles": profiles}
