"""Player decks: 1 Leader + 20 cards + up to 3 Bond relics (rules §4.3)."""
from __future__ import annotations

import json

from sqlalchemy.orm import Session

from models import ArenaDeck, ArenaDeckSlot, Card, CardInventory
from services.arena import rules
from services.arena.cards import DECK_TYPES, build_profiles, owned_cards
from services.cards import _card_to_dict

DECK_SIZE = 20
MAX_COPIES = 3                # per card; HOF and SPR cards 1 copy each. No cap on how many UR/SPR/HOF (Ricardo 2026-12-02)
MAX_RELICS = 3


def _owned_counts(db: Session, card_ids) -> dict[int, int]:
    ids = list({int(i) for i in card_ids if i})
    if not ids:
        return {}
    out: dict[int, int] = {}
    for cid, qty in db.query(CardInventory.card_id, CardInventory.quantity).filter(
            CardInventory.card_id.in_(ids)).all():
        out[cid] = out.get(cid, 0) + int(qty or 0)
    return out


def validate(db: Session, leader_card_id, slots: dict[int, int], relic_ids: list[int]) -> dict:
    """Returns {valid, errors, missing}. missing = cards the player no longer owns enough of."""
    errors: list[str] = []
    all_ids = set(slots) | set(relic_ids) | ({leader_card_id} if leader_card_id else set())
    cards = {c.id: c for c in db.query(Card).filter(Card.id.in_(all_ids)).all()} if all_ids else {}
    profiles = build_profiles(db, list(cards.values()))
    owned = _owned_counts(db, all_ids)
    missing: list[int] = []

    if not leader_card_id:
        errors.append("no_leader")
    elif profiles.get(leader_card_id, {}).get("role") != "leader":
        errors.append("leader_not_creator_card")
    elif owned.get(leader_card_id, 0) < 1:
        missing.append(leader_card_id)

    total = 0
    for card_id, count in slots.items():
        profile = profiles.get(card_id)
        if not profile or profile["role"] not in DECK_TYPES:
            errors.append(f"not_deck_card:{card_id}")
            continue
        limit = 1 if profile["role"] == "hof" or profile["rarity"] == "SPR" else MAX_COPIES
        if count > limit:
            errors.append(f"too_many_copies:{card_id}")
        if owned.get(card_id, 0) < count:
            missing.append(card_id)
        total += count
    if total != DECK_SIZE:
        errors.append(f"deck_size:{total}")

    if len(relic_ids) > MAX_RELICS:
        errors.append("too_many_relics")
    if len(set(relic_ids)) != len(relic_ids):
        errors.append("duplicate_relic")
    for card_id in relic_ids:
        if profiles.get(card_id, {}).get("role") != "bond":
            errors.append(f"relic_not_bond:{card_id}")
        elif owned.get(card_id, 0) < 1:
            missing.append(card_id)
    if missing:
        errors.append("missing_cards")
    return {"valid": not errors, "errors": errors, "missing": sorted(set(missing)),
            "counts": {"cards": total, "relics": len(relic_ids)}}


def _slots(db: Session, deck_id: int) -> dict[int, int]:
    return {s.card_id: s.count for s in db.query(ArenaDeckSlot).filter(ArenaDeckSlot.deck_id == deck_id).all()}


def _relics(deck: ArenaDeck) -> list[int]:
    try:
        return [int(i) for i in json.loads(deck.relic_card_ids or "[]")]
    except (TypeError, ValueError):
        return []


def deck_dict(db: Session, deck: ArenaDeck) -> dict:
    slots = _slots(db, deck.id)
    relics = _relics(deck)
    return {
        "id": deck.id, "name": deck.name, "leader_card_id": deck.leader_card_id,
        "slots": [{"card_id": cid, "count": n} for cid, n in slots.items()],
        "relic_card_ids": relics,
        "validation": validate(db, deck.leader_card_id, slots, relics),
        "updated_at": deck.updated_at.isoformat() if deck.updated_at else None,
    }


def list_decks(db: Session) -> list[dict]:
    return [deck_dict(db, d) for d in db.query(ArenaDeck).order_by(ArenaDeck.updated_at.desc()).all()]


def save_deck(db: Session, deck_id: int | None, name: str, leader_card_id, slots: list[dict],
              relic_ids: list[int]) -> dict:
    """Saves even an unfinished deck; validation says whether it can be played."""
    deck = db.get(ArenaDeck, deck_id) if deck_id else None
    if deck_id and not deck:
        raise LookupError("Deck not found")
    if deck is None:
        deck = ArenaDeck()
        db.add(deck)
    deck.name = (name or "New deck").strip()[:60] or "New deck"
    deck.leader_card_id = int(leader_card_id) if leader_card_id else None
    deck.relic_card_ids = json.dumps([int(i) for i in relic_ids][:MAX_RELICS])
    db.flush()
    db.query(ArenaDeckSlot).filter(ArenaDeckSlot.deck_id == deck.id).delete()
    merged: dict[int, int] = {}
    for slot in slots:
        cid, n = int(slot["card_id"]), int(slot.get("count") or 0)
        if n > 0:
            merged[cid] = merged.get(cid, 0) + n
    for cid, n in merged.items():
        db.add(ArenaDeckSlot(deck_id=deck.id, card_id=cid, count=min(n, MAX_COPIES)))
    db.commit()
    return deck_dict(db, deck)


def delete_deck(db: Session, deck_id: int) -> None:
    deck = db.get(ArenaDeck, deck_id)
    if not deck:
        raise LookupError("Deck not found")
    # Past matches keep their result; they just stop pointing at the deck.
    from models import ArenaMatch
    db.query(ArenaMatch).filter(ArenaMatch.deck_id == deck_id).update({ArenaMatch.deck_id: None}, synchronize_session=False)
    db.query(ArenaDeckSlot).filter(ArenaDeckSlot.deck_id == deck_id).delete()
    db.delete(deck)
    db.commit()


def deck_contents(db: Session, deck_id: int) -> tuple[ArenaDeck, list[int], list[int]]:
    """(deck, card ids with duplicates expanded, relic ids). Raises if unplayable."""
    deck = db.get(ArenaDeck, deck_id)
    if not deck:
        raise LookupError("Deck not found")
    slots = _slots(db, deck.id)
    relics = _relics(deck)
    check = validate(db, deck.leader_card_id, slots, relics)
    if not check["valid"]:
        raise ValueError("Deck is not playable: " + ", ".join(check["errors"]))
    expanded = [cid for cid, n in slots.items() for _ in range(n)]
    return deck, expanded, relics


_COLLECTION_CACHE: dict = {"key": None, "at": 0.0, "data": None}
COLLECTION_CACHE_SECONDS = 600


def _inventory_key(db: Session):
    """Changes whenever a copy is added, removed or moved."""
    from sqlalchemy import text
    inventory = db.execute(text("select count(*), sum(quantity), max(id) from card_inventory")).one()
    copies = db.execute(text("select count(*), max(id), max(updated_at) from tcg_physical_card_copies")).one()
    return tuple(inventory) + tuple(copies)


def collection(db: Session) -> list[dict]:
    """Owned cards the deck builder can use. Rebuilding every card face is slow,
    so the result is reused until the inventory changes (or 10 minutes pass)."""
    import time
    key = _inventory_key(db)
    cached = _COLLECTION_CACHE
    if cached["data"] is not None and cached["key"] == key and time.time() - cached["at"] < COLLECTION_CACHE_SECONDS:
        return cached["data"]
    data = _build_collection(db)
    cached.update(key=key, at=time.time(), data=data)
    return data


def _build_collection(db: Session) -> list[dict]:
    rows = owned_cards(db)
    profiles = build_profiles(db, [card for card, _ in rows])
    out = []
    for card, qty in rows:
        profile = profiles.get(card.id)
        if not profile:
            continue
        row = {**{k: profile[k] for k in ("card_id", "role", "rarity", "cost", "spice", "creators", "hits", "tick", "turns", "prestige")},
               "gooned": profile.get("gooned") or {},
               "owned": qty, "face": _card_to_dict(db, card), "text": rules.card_text(profile)}
        if profile["role"] == "bond":
            row["relic"] = {"kind": rules.relic_kind(card.id), "text": rules.relic_text(card.id, profile["rarity"])}
        elif profile["role"] == "leader":
            row["passive"] = rules.leader_text(profile)
        out.append(row)
    order = {"leader": 0, "scene": 1, "gallery": 2, "cosplay": 3, "collab": 4, "hof": 5, "bond": 6}
    out.sort(key=lambda r: (order.get(r["role"], 9), -r["cost"], r["card_id"]))
    return out
