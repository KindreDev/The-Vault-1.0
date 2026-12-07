"""Arena starter decks sold in the Shop.

The player picks up to 3 creators/characters. Each starter is her Leader card
(any rarity) plus 20 of her Common deck cards on an energy curve, built the
same way her own Arena deck is (opponents.CURVE by personality, real costs from
the effect library, distinct cards before copies, max 3 copies, max 6
Galleries). The list is seeded by her id, so the Shop shows exactly what you
get. Buying is repeatable; the first purchase also saves it as an Arena deck.
"""
from __future__ import annotations

import json
import logging
import random
from datetime import datetime

from sqlalchemy.orm import Session

from models import (
    ArenaDeck, ArenaDeckSlot, Card, CardAcquisition, CardType, Creator, TCGStarterDeck,
    TCGStarterPurchase, UserProfile,
)
from services.arena.cards import card_rarity
from services.arena.opponents import (
    COSTS, CURVE, MAX_GALLERIES, MIN_DISTINCT, STYLE_OF, _cheap_scores, _enum, catalogue_owner_map,
    her_catalogue_cards,
)

log = logging.getLogger(__name__)

STARTER_PRICE = 1500
STARTER_MAX_SELECTED = 3
STARTER_DECK_SIZE = 20
STARTER_MAX_COPIES = 3
SUMMARY_CACHE_SECONDS = 600
_SUMMARY_CACHE: dict[int, tuple[float, dict]] = {}
RARITY_ORDER = {"C": 0, "R": 1, "SR": 2, "UR": 3, "SPR": 4}


def starter_leader(db: Session, creator_id: int) -> Card | None:
    """Her lowest-rarity Creator card: a starter is the cheapest way in, and a
    repeatable purchase must not hand out SPR copies."""
    cards = db.query(Card).filter(Card.card_type == CardType.creator, Card.is_legacy.is_(False),
                                  Card.source_creator_id == creator_id).all()
    return min(cards, key=lambda c: (RARITY_ORDER.get(card_rarity(c), 0), c.id), default=None)


def _creator_kind(creator: Creator) -> str:
    kind = _enum(creator.creator_type)
    return "character" if kind == "character" else "creator"


def build_starter(db: Session, creator_id: int, exclude: set[int] = frozenset()) -> dict:
    """{leader: Card, slots: {card_id: count}, cards: {card_id: Card}, costs: {card_id: cost}}."""
    from services.arena.effects import costs_for
    leader = starter_leader(db, creator_id)
    if not leader or leader.id in exclude:
        raise ValueError("She has no Creator card to lead a starter deck")
    pool = [card for card in her_catalogue_cards(db, creator_id)
            if card_rarity(card) == "C" and card.id not in exclude]
    if len({card.id for card in pool}) < MIN_DISTINCT:
        raise ValueError(f"She needs at least {MIN_DISTINCT} different Common cards for a starter deck")
    rng = random.Random(f"starter:{creator_id}")
    pool.sort(key=lambda card: card.id)
    scores = _cheap_scores(db, pool)
    ordered = sorted(pool, key=lambda card: (1.0 + scores.get(card.id, 0) ** 0.5) * rng.uniform(0.8, 1.2), reverse=True)
    cost_of = costs_for(db, ordered)
    tiers = {cost: [card for card in ordered if min(5, max(1, cost_of.get(card.id, 1))) == cost] for cost in COSTS}
    personality = (db.query(Creator.personality_type).filter(Creator.id == creator_id).scalar() or "").lower()
    target = dict(CURVE.get(STYLE_OF.get(personality, "balanced"), CURVE["balanced"]))
    copies: dict[int, int] = {}
    galleries = 0

    def size() -> int:
        return sum(copies.values())

    def try_add(card, allow_extra_gallery=False) -> bool:
        nonlocal galleries
        if copies.get(card.id, 0) >= STARTER_MAX_COPIES:
            return False
        is_gallery = _enum(card.card_type) == "gallery"
        if is_gallery and galleries >= MAX_GALLERIES and not allow_extra_gallery:
            return False
        copies[card.id] = copies.get(card.id, 0) + 1
        galleries += is_gallery
        return True

    def fill(cost, want) -> int:
        got = 0
        for copy_round in range(STARTER_MAX_COPIES):
            for card in tiers[cost]:
                if got >= want or size() >= STARTER_DECK_SIZE:
                    return got
                if copies.get(card.id, 0) == copy_round and try_add(card):
                    got += 1
        return got

    # Fill each cost tier; a tier she can't fill passes its slots on.
    short = sum(target[cost] - fill(cost, target[cost]) for cost in COSTS)
    for cost in COSTS + COSTS[::-1]:
        if short <= 0:
            break
        short -= fill(cost, short)
    for allow in (False, True):
        for copy_round in range(STARTER_MAX_COPIES):
            for card in ordered:
                if size() >= STARTER_DECK_SIZE:
                    break
                if copies.get(card.id, 0) == copy_round:
                    try_add(card, allow_extra_gallery=allow)
    if size() < STARTER_DECK_SIZE:
        raise ValueError(f"She needs at least {MIN_DISTINCT} different Common cards for a starter deck")
    cards = {card.id: card for card in ordered if card.id in copies}
    return {"leader": leader, "slots": copies, "cards": cards, "costs": {cid: cost_of.get(cid, 1) for cid in copies}}


def _plan_summary(db: Session, creator: Creator) -> dict:
    from services.cards import _card_to_dict
    row = db.get(TCGStarterDeck, creator.id)
    base = {
        "creator_id": creator.id, "name": creator.name, "kind": _creator_kind(creator),
        "avatar": f"/api/creators/{creator.id}/avatar" if creator.avatar_path else None,
        "price": STARTER_PRICE, "purchase_count": row.purchase_count if row else 0,
        "deck_saved": bool(row and row.saved_deck_id and db.get(ArenaDeck, row.saved_deck_id)),
    }
    import time
    cached = _SUMMARY_CACHE.get(creator.id)
    if cached and time.time() - cached[0] < SUMMARY_CACHE_SECONDS:
        return {**base, **cached[1]}
    try:
        plan = build_starter(db, creator.id)
    except ValueError as error:
        return {**base, "available": False, "reason": str(error)}
    curve = {cost: 0 for cost in COSTS}
    types: dict[str, int] = {}
    for card_id, count in plan["slots"].items():
        curve[min(5, max(1, plan["costs"][card_id]))] += count
        kind = {"image": "Scene", "gallery": "Gallery", "variant": "Cosplay", "collab": "Collab"}.get(
            _enum(plan["cards"][card_id].card_type), "Card")
        types[kind] = types.get(kind, 0) + count
    summary = {
        "available": True,
        "leader": _card_to_dict(db, plan["leader"]),
        "leader_rarity": card_rarity(plan["leader"]),
        "card_count": STARTER_DECK_SIZE + 1, "distinct_cards": len(plan["slots"]),
        "curve": curve, "types": types,
    }
    _SUMMARY_CACHE[creator.id] = (time.time(), summary)
    return {**base, **summary}


def starter_overview(db: Session) -> dict:
    rows = db.query(TCGStarterDeck).filter(TCGStarterDeck.selected.is_(True)).order_by(TCGStarterDeck.position).all()
    creators = {c.id: c for c in db.query(Creator).filter(Creator.id.in_([r.creator_id for r in rows] or [0])).all()}
    profile = db.query(UserProfile).first()
    return {
        "price": STARTER_PRICE, "max_selected": STARTER_MAX_SELECTED,
        "vault_credits": int(profile.vault_credits or 0) if profile else 0,
        "starters": [_plan_summary(db, creators[r.creator_id]) for r in rows if r.creator_id in creators],
    }


def starter_candidates(db: Session) -> list[dict]:
    """Every creator/character with a Leader card and enough Common deck cards."""
    from sqlalchemy import func, or_
    common = or_(func.upper(Card.print_rarity) == "C",
                 (Card.print_rarity.is_(None)) & (func.upper(func.coalesce(Card.rarity_class, "C")) == "C"))
    owners = catalogue_owner_map(db, common)
    leaders = {cid for (cid,) in db.query(Card.source_creator_id).filter(
        Card.card_type == CardType.creator, Card.is_legacy.is_(False), Card.source_creator_id.isnot(None)).distinct().all()}
    eligible = {cid: len(ids) for cid, ids in owners.items() if len(ids) >= MIN_DISTINCT and cid in leaders}
    selected = {r.creator_id for r in db.query(TCGStarterDeck).filter(TCGStarterDeck.selected.is_(True)).all()}
    out = []
    for creator in db.query(Creator).filter(Creator.id.in_(list(eligible) or [0])).all():
        out.append({
            "creator_id": creator.id, "name": creator.name, "kind": _creator_kind(creator),
            "avatar": f"/api/creators/{creator.id}/avatar" if creator.avatar_path else None,
            "common_cards": eligible[creator.id], "selected": creator.id in selected,
        })
    out.sort(key=lambda item: item["name"].lower())
    return out


def set_starters(db: Session, creator_ids: list[int]) -> dict:
    ids = list(dict.fromkeys(int(cid) for cid in creator_ids))
    if len(ids) > STARTER_MAX_SELECTED:
        raise ValueError(f"Choose up to {STARTER_MAX_SELECTED} starter decks")
    for cid in ids:
        creator = db.get(Creator, cid)
        if not creator:
            raise ValueError("Creator not found")
        summary = _plan_summary(db, creator)   # also warms the cache the overview reads
        if not summary["available"]:
            raise ValueError(f"{creator.name}: {summary['reason']}")
    for row in db.query(TCGStarterDeck).filter(TCGStarterDeck.selected.is_(True)).all():
        if row.creator_id not in ids:
            row.selected = False
    for position, cid in enumerate(ids):
        row = db.get(TCGStarterDeck, cid)
        if not row:
            row = TCGStarterDeck(creator_id=cid, purchase_count=0)
            db.add(row)
        row.selected = True
        row.position = position
    db.commit()
    return starter_overview(db)


def _prepared_plan(db: Session, creator_id: int) -> dict:
    """Build the deck and prepare every card face; a card that can't be prepared
    is left out and the deck is rebuilt without it."""
    from services.cards import prepare_card_face_for_reveal
    exclude: set[int] = set()
    for _ in range(6):
        plan = build_starter(db, creator_id, exclude)
        failed = False
        for card in [plan["leader"], *plan["cards"].values()]:
            savepoint = db.begin_nested()
            try:
                prepare_card_face_for_reveal(db, card)
                savepoint.commit()
            except Exception as exc:  # noqa: BLE001 — skip the card, like packs do
                savepoint.rollback()
                log.warning("Starter deck skipped card %s: %s", card.id, exc)
                exclude.add(card.id)
                failed = True
        if not failed:
            return plan
    raise ValueError("Her starter deck's cards couldn't be prepared right now. Try again in a moment.")


def purchase_starter(db: Session, creator_id: int, *, request_id: str) -> dict:
    """Commit the cards, the payment, the saved deck and a replay receipt together."""
    from services.cards import _card_to_dict
    from services.physical_cards import grant_card_copy
    from services.tcg_v2 import _PURCHASE_LOCK
    with _PURCHASE_LOCK:
        try:
            receipt = db.get(TCGStarterPurchase, request_id)
            if receipt:
                if receipt.creator_id != int(creator_id):
                    raise ValueError("This purchase identifier belongs to another starter deck")
                return json.loads(receipt.response_json)
            row = db.get(TCGStarterDeck, creator_id)
            creator = db.get(Creator, creator_id)
            if not row or not row.selected or not creator:
                raise ValueError("That starter deck is not for sale")
            profile = db.query(UserProfile).first()
            if not profile or (profile.vault_credits or 0) < STARTER_PRICE:
                raise ValueError(f"Need {STARTER_PRICE} Vault Credits")
            plan = _prepared_plan(db, creator_id)
            now = datetime.utcnow()
            grants = [(plan["leader"].id, 1), *plan["slots"].items()]
            for card_id, count in grants:
                for _ in range(count):
                    acquisition = CardAcquisition(
                        card_id=card_id, quantity=1, acquired_at=now,
                        source_type="starter_deck", source_id=f"STARTER-{creator_id}",
                    )
                    db.add(acquisition)
                    db.flush()
                    grant_card_copy(db, card_id, acquisition_id=acquisition.id, acquired_at=now)
            profile.vault_credits -= STARTER_PRICE
            deck = db.get(ArenaDeck, row.saved_deck_id) if row.saved_deck_id else None
            deck_saved = False
            if deck is None:
                deck = ArenaDeck(name=f"{creator.name} Starter"[:60], leader_card_id=plan["leader"].id, relic_card_ids="[]")
                db.add(deck)
                db.flush()
                for card_id, count in plan["slots"].items():
                    db.add(ArenaDeckSlot(deck_id=deck.id, card_id=card_id, count=count))
                row.saved_deck_id = deck.id
                deck_saved = True
            row.purchase_count = (row.purchase_count or 0) + 1
            db.flush()
            cards = [{**_card_to_dict(db, db.get(Card, card_id)), "count": count} for card_id, count in grants]
            result = {
                "creator_id": creator.id, "name": creator.name, "price_paid": STARTER_PRICE,
                "deck_id": deck.id, "deck_name": deck.name, "deck_saved": deck_saved,
                "card_count": sum(count for _, count in grants), "cards": cards,
            }
            db.add(TCGStarterPurchase(
                request_id=request_id, creator_id=creator.id, price_paid=STARTER_PRICE,
                response_json=json.dumps(result),
            ))
            db.commit()
            from services import tcg_collections
            tcg_collections.invalidate()
            return result
        except Exception:
            db.rollback()
            raise
