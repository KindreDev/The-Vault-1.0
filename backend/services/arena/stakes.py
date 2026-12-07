"""Arena stakes (rules §6.15, §11.4 M7): the one place that moves physical cards.

The player stakes owned cards; she matches them card for card and rarity for
rarity from her real catalogue (HOF and Bond only against a real unowned
HOF / Bond card of hers). The winner takes the other side's stake.

Card loss is permanent (rules §11.1): the player's copy is deleted, wherever it
sat (binder, cabinet, display stand); the card stays pullable from packs.
Settlement is idempotent per match: every single transfer is recorded in
`arena_stake_transfers`, so a retry or a reload can never take or give a card
twice. Everything for one match happens in one transaction.
"""
from __future__ import annotations

import json
import random
from datetime import datetime

from sqlalchemy.orm import Session

from models import (
    ArenaMatch, ArenaStakeTransfer, Card, CardAcquisition, CardInventory, CardType, TCGPhysicalCardCopy,
)
from services.arena.cards import card_rarity

MAX_STAKE = 10                  # cards per side in a normal stake (All-in stakes the whole deck)
ALL_IN_BONUS = 300              # credits on an All-in win, × difficulty reward multiplier (tune)
LOCKED_TYPES = ("hof", "bond")


def _type(card: Card) -> str:
    return card.card_type.value if hasattr(card.card_type, "value") else str(card.card_type)


def owned_counts(db: Session, card_ids: list[int]) -> dict[int, int]:
    if not card_ids:
        return {}
    return {cid: int(q or 0) for cid, q in db.query(CardInventory.card_id, CardInventory.quantity)
            .filter(CardInventory.card_id.in_(list(set(card_ids)))).all()}


def validate_player_stake(db: Session, card_ids: list[int]) -> list[Card]:
    """Every staked copy must be owned (duplicates need that many copies)."""
    if not card_ids:
        return []
    owned = owned_counts(db, card_ids)
    need: dict[int, int] = {}
    for cid in card_ids:
        need[cid] = need.get(cid, 0) + 1
    missing = [cid for cid, n in need.items() if owned.get(cid, 0) < n]
    if missing:
        raise ValueError(f"You don't own enough copies of {len(missing)} staked card(s)")
    cards = {c.id: c for c in db.query(Card).filter(Card.id.in_(list(need))).all()}
    return [cards[cid] for cid in card_ids if cid in cards]


def her_stake(db: Session, creator_id: int, player_cards: list[Card], seed: int) -> list[int]:
    """Card for card, rarity for rarity, from her real cards. Raises when she can't match one."""
    from services.arena.opponents import her_catalogue_cards, her_unowned_hof
    rng = random.Random(f"{seed}:stake")
    by_rarity: dict[str, list[int]] = {}
    for card in her_catalogue_cards(db, creator_id):
        by_rarity.setdefault(card_rarity(card), []).append(card.id)
    hof_pool = [c.id for c in her_unowned_hof(db, creator_id)]
    owned_ids = {cid for (cid,) in db.query(CardInventory.card_id).filter(CardInventory.quantity > 0).all()}
    bond_pool = [cid for (cid,) in db.query(Card.id).filter(Card.card_type == CardType.bond, Card.is_legacy.is_(False),
                                                            Card.source_creator_id == creator_id).all()
                 if cid not in owned_ids]
    out: list[int] = []
    used_locked: set[int] = set()
    for card in player_cards:
        kind = _type(card)
        if kind in LOCKED_TYPES:
            pool = [c for c in (hof_pool if kind == "hof" else bond_pool) if c not in used_locked]
            if not pool:
                raise ValueError(f"She has no real {kind.upper()} card left to match your {kind.upper()} stake")
            pick = rng.choice(sorted(pool))
            used_locked.add(pick)
        else:
            pool = by_rarity.get(card_rarity(card)) or []
            if not pool:
                raise ValueError(f"She has no {card_rarity(card)} card to match your stake")
            pick = rng.choice(sorted(pool))         # duplicates of the same card are allowed
        out.append(pick)
    return out


def _take_copy(db: Session, card_id: int) -> int | None:
    """Delete one owned copy, pulling it out of any binder, case or stand first."""
    from services.physical_cards import ensure_reconciled, move_copy, remove_card_copy
    ensure_reconciled(db)
    copies = (db.query(TCGPhysicalCardCopy).filter(TCGPhysicalCardCopy.card_id == card_id,
                                                     TCGPhysicalCardCopy.location_kind != "traded_away")
              .order_by((TCGPhysicalCardCopy.location_kind == "unorganized_pile").desc(),
                        TCGPhysicalCardCopy.copy_ordinal.desc()).all())
    if not copies:
        return None
    copy = copies[0]
    if copy.location_kind not in ("unorganized_pile", "carried"):
        move_copy(db, copy.id, "unorganized_pile", allow_trade_locked=True)
    removed = remove_card_copy(db, card_id, copy_id=copy.id, allow_trade_locked=True)
    return removed[0] if removed else None


def prepare_face(db: Session, card_id: int) -> None:
    """Freeze the card's TCG V2 face like a pack pull does, so an Arena win
    never shows up as a blank card in the collection."""
    from models import Card
    from services.foundation_catalog import prepare_acquired_visual
    card = db.get(Card, card_id)
    if card is not None and not card.visual_recipe:
        prepare_acquired_visual(db, card)


def _give_copy(db: Session, card_id: int, match_id: int, now: datetime) -> int:
    from services.physical_cards import grant_card_copy
    prepare_face(db, card_id)
    acquisition = CardAcquisition(card_id=card_id, quantity=1, acquired_at=now,
                                  source_type="arena_stake", source_id=f"match:{match_id}")
    db.add(acquisition)
    db.flush()
    return grant_card_copy(db, card_id, acquisition_id=acquisition.id, acquired_at=now).id


def settle(db: Session, match: ArenaMatch, won: bool) -> dict:
    """Move the stake to the winner. Safe to call again: done transfers are skipped."""
    stakes = json.loads(match.stakes_json) if match.stakes_json else None
    if not stakes:
        return {}
    now = datetime.utcnow()
    direction = "win" if won else "lose"
    cards = stakes["her"] if won else stakes["player"]
    done = {t.idx: t for t in db.query(ArenaStakeTransfer).filter(ArenaStakeTransfer.match_id == match.id,
                                                                    ArenaStakeTransfer.direction == direction).all()}
    moved, missing = [], []
    for idx, card_id in enumerate(cards):
        if idx in done:
            (moved if done[idx].copy_id else missing).append(card_id)
            continue
        copy_id = _give_copy(db, card_id, match.id, now) if won else _take_copy(db, card_id)
        db.add(ArenaStakeTransfer(match_id=match.id, direction=direction, idx=idx, card_id=card_id,
                                  copy_id=copy_id, done_at=now))
        (moved if copy_id else missing).append(card_id)
    return {"direction": direction, "cards": moved, "missing": missing, "all_in": bool(stakes.get("all_in"))}
