"""Featured boosters: a rotating creator or character pack in the Shop.

Every week has two half-week slots in local time (Monday 00:00 → Thursday
12:00 → next Monday 00:00). Each slot features one creator or character,
picked from one mixed pool, weighted by love and kept from repeating for a few
weeks. A slot sells up to two ordinary pack products:

- Featured Booster (``featured_base``): cards from every published release,
  at least one card of her, and every other slot has a fixed chance to be hers.
- Premium Featured Booster (``featured_premium``): only her cards, premium odds.

The products are normal ``TCGPackProduct`` rows switched on and off by their
``available_from``/``available_until`` window, so purchase receipts, reward
tokens and room parcels work the same as for every other pack. Her card ids
are frozen into the product when the slot is created.
"""
from __future__ import annotations

import json
import logging
import random
from datetime import datetime, timedelta, timezone

from sqlalchemy.orm import Session

from models import (
    Card, CardType, Creator, CreatorType, Gallery, Image, TCGChecklistEntry, TCGPackProduct,
    TCGRelease, gallery_creators, image_creators,
)
from services.scene_eligibility import renderable_scene_card

log = logging.getLogger(__name__)

FEATURED_KINDS = ("featured_base", "featured_premium")
FEATURED_CODE_PREFIX = "FEAT-"
FEATURED_MIN_CARDS = 30            # base pack: she needs at least this many published cards
FEATURED_PREMIUM_MIN_CARDS = 60    # premium pack: more cards…
FEATURED_PREMIUM_MIN_HIGH = 3      # …and at least this many SR/UR/SPR cards
FEATURED_SLOT_CHANCE = 0.25        # base pack: chance each non-guaranteed slot is one of her cards
FEATURED_NO_REPEAT_SLOTS = 12      # 6 weeks before the same subject can come back
FEATURED_BASE_WEIGHT = 0.02        # pick weight = this + love (0..1): favourites dominate, the rest still show up now and then
FEATURED_PRICES = {"featured_base": 600, "featured_premium": 1200}
FEATURED_DEFINITIONS = {
    "featured_base": {
        "suffix": "BASE", "label": "Featured Booster", "card_count": 6,
        "rarity_floor": "SR", "guaranteed_slots": ["SR_OR_HIGHER"],
        "odds": {"C": 0.57, "R": 0.30, "SR": 0.11, "UR": 0.018, "SPR": 0.002},
    },
    "featured_premium": {
        "suffix": "PREM", "label": "Premium Featured Booster", "card_count": 4,
        "rarity_floor": "SR", "guaranteed_slots": ["UR"],
        "odds": {"SR": 0.80, "UR": 0.17, "SPR": 0.03},
    },
}
HIGH_RARITIES = {"SR", "UR", "SPR"}

# Slot keys that had no eligible subject, so the pool isn't rebuilt on every shop load.
_EMPTY_SLOTS: set[str] = set()


# ── Slot windows ──────────────────────────────────────────────────────────────

def _to_utc(local_naive: datetime) -> datetime:
    return local_naive.astimezone(timezone.utc).replace(tzinfo=None)


def slot_window(local_now: datetime) -> tuple[str, datetime, datetime]:
    """(slot key, starts_at UTC, ends_at UTC) for the half-week containing local_now."""
    monday = (local_now - timedelta(days=local_now.weekday())).replace(hour=0, minute=0, second=0, microsecond=0)
    middle = monday + timedelta(days=3, hours=12)
    year, week, _ = monday.isocalendar()
    if local_now < middle:
        return f"{year}W{week:02d}A", _to_utc(monday), _to_utc(middle)
    return f"{year}W{week:02d}B", _to_utc(middle), _to_utc(monday + timedelta(days=7))


def _current_and_next(local_now: datetime) -> list[tuple[str, datetime, datetime]]:
    current = slot_window(local_now)
    following_start_local = current[2].replace(tzinfo=timezone.utc).astimezone().replace(tzinfo=None)
    return [current, slot_window(following_start_local)]


# ── Who has which cards ───────────────────────────────────────────────────────

def subject_card_pool(db: Session) -> tuple[dict[int, str], dict[int, set[int]]]:
    """({card_id: rarity}, {creator_or_character_id: {card_id}}) over published pack cards.

    A card belongs to everyone it shows: its own creator/character, the
    character it portrays, the creators of a collab, the creators tagged on its
    file, and the creators/character of its gallery."""
    gallery_owner: dict[int, set[int]] = {}
    for gid, cid in db.query(Gallery.id, Gallery.creator_id).filter(Gallery.creator_id.isnot(None)).all():
        gallery_owner.setdefault(gid, set()).add(cid)
    for gid, cid in db.query(Gallery.id, Gallery.linked_character_id).filter(Gallery.linked_character_id.isnot(None)).all():
        gallery_owner.setdefault(gid, set()).add(cid)
    for gid, cid in db.query(gallery_creators.c.gallery_id, gallery_creators.c.creator_id).all():
        gallery_owner.setdefault(gid, set()).add(cid)
    file_owner: dict[int, set[int]] = {}
    for iid, cid in db.query(image_creators.c.image_id, image_creators.c.creator_id).all():
        file_owner.setdefault(iid, set()).add(cid)

    rows = db.query(
        TCGChecklistEntry.card_id, TCGChecklistEntry.published_rarity, Card.source_creator_id,
        Card.linked_character_id, Card.source_gallery_id, Card.collab_data, Card.source_image_id, Image.gallery_id,
    ).join(TCGRelease, TCGChecklistEntry.release_id == TCGRelease.id).join(
        Card, TCGChecklistEntry.card_id == Card.id,
    ).outerjoin(Image, Image.id == Card.source_image_id).filter(
        TCGRelease.status == "published", Card.is_legacy.is_(False), renderable_scene_card(),
        Card.card_type.notin_([CardType.hof, CardType.bond]),
    ).all()
    rarity: dict[int, str] = {}
    owners: dict[int, set[int]] = {}

    def add(subject_id, card_id):
        if subject_id:
            owners.setdefault(int(subject_id), set()).add(card_id)

    for card_id, published, creator, character, gallery_id, collab, image_id, image_gallery in rows:
        if card_id not in rarity or (published or "C") in HIGH_RARITIES:
            rarity[card_id] = (published or "C").upper()
        add(creator, card_id)
        add(character, card_id)
        if collab:
            try:
                for cid in json.loads(collab).get("creator_ids", []):
                    add(cid, card_id)
            except (TypeError, ValueError, AttributeError):
                pass
        for cid in file_owner.get(image_id, ()):
            add(cid, card_id)
        for cid in gallery_owner.get(gallery_id or image_gallery, ()):
            add(cid, card_id)
    return rarity, owners


def _love(db: Session) -> dict[int, float]:
    """Creator and character love 0..1 from real engagement (views, cums, ratings, sessions)."""
    from services.rarity import _creator_galleries, love_scores
    galleries = _creator_galleries(db)
    for gid, cid in db.query(Gallery.id, Gallery.linked_character_id).filter(Gallery.linked_character_id.isnot(None)).all():
        galleries.setdefault(cid, set()).add(gid)
    return love_scores(db, cg=galleries)


# ── Rotation ──────────────────────────────────────────────────────────────────

def _featured_products(db: Session):
    return db.query(TCGPackProduct).filter(TCGPackProduct.product_kind.in_(FEATURED_KINDS))


def featured_meta(product: TCGPackProduct) -> dict | None:
    if product.product_kind not in FEATURED_KINDS:
        return None
    try:
        return json.loads(product.eligible_pool_json or "{}").get("featured") or None
    except (TypeError, ValueError):
        return None


def _recent_subject_ids(db: Session, before: datetime) -> list[int]:
    rows = _featured_products(db).filter(
        TCGPackProduct.product_kind == "featured_base", TCGPackProduct.available_from < before,
    ).order_by(TCGPackProduct.available_from.desc()).limit(FEATURED_NO_REPEAT_SLOTS).all()
    out = []
    for row in rows:
        meta = featured_meta(row)
        if meta and meta.get("subject_id"):
            out.append(int(meta["subject_id"]))
    return out


def _pick_subject(db: Session, key: str, starts_at: datetime) -> dict | None:
    rarity, owners = subject_card_pool(db)
    eligible = {sid: cards for sid, cards in owners.items() if len(cards) >= FEATURED_MIN_CARDS}
    if not eligible:
        return None
    creators = {c.id: c for c in db.query(Creator).filter(Creator.id.in_(list(eligible))).all()}
    eligible = {sid: cards for sid, cards in eligible.items() if sid in creators}
    recent = _recent_subject_ids(db, starts_at)
    love = _love(db)
    rng = random.Random(f"featured:{key}")
    for blocked in (set(recent), set(recent[:1]), set()):
        pool = sorted(sid for sid in eligible if sid not in blocked)
        if pool:
            break
    else:
        return None
    subject_id = rng.choices(pool, weights=[FEATURED_BASE_WEIGHT + love.get(sid, 0.0) for sid in pool], k=1)[0]
    subject = creators[subject_id]
    cards = sorted(eligible[subject_id])
    high = sum(1 for card_id in cards if rarity.get(card_id) in HIGH_RARITIES)
    kind = subject.creator_type.value if hasattr(subject.creator_type, "value") else str(subject.creator_type)
    return {
        "slot_key": key, "subject_id": subject.id, "subject_name": subject.name,
        "subject_kind": "character" if kind == CreatorType.character.value else "creator",
        "card_ids": cards, "card_count": len(cards), "high_rarity_count": high,
        "premium": len(cards) >= FEATURED_PREMIUM_MIN_CARDS and high >= FEATURED_PREMIUM_MIN_HIGH,
        "love": round(love.get(subject.id, 0.0), 3),
    }


def _create_slot(db: Session, key: str, starts_at: datetime, ends_at: datetime) -> bool:
    from services.tcg_v2 import _automatic_pack_report
    meta = _pick_subject(db, key, starts_at)
    if not meta:
        return False
    for product_kind in FEATURED_KINDS:
        if product_kind == "featured_premium" and not meta["premium"]:
            continue
        definition = FEATURED_DEFINITIONS[product_kind]
        product = TCGPackProduct(
            code=f"{FEATURED_CODE_PREFIX}{key}-{definition['suffix']}",
            name=f"{meta['subject_name']} {definition['label']}",
            product_kind=product_kind, release_id=None,
            card_count=definition["card_count"], rarity_floor=definition["rarity_floor"],
            guaranteed_slots=json.dumps(definition["guaranteed_slots"]),
            odds_json=json.dumps(definition["odds"]),
            replacement_rules=json.dumps({"same_printing_twice": False}),
            duplicate_protection=json.dumps({"within_pack": True, "owned_cards_eligible": True}),
            eligible_pool_json=json.dumps({"featured": meta}),
            regular_price=FEATURED_PRICES[product_kind], launch_price=None, launch_days=0,
            available_from=starts_at, available_until=ends_at,
            purchasable=True, active=False,
        )
        db.add(product)
        db.flush()
        # Every featured product of a kind has the same odds: reuse the last
        # approved simulation instead of re-running 20,000 packs.
        previous = _featured_products(db).filter(
            TCGPackProduct.product_kind == product_kind, TCGPackProduct.id != product.id,
            TCGPackProduct.odds_json == product.odds_json,
            TCGPackProduct.guaranteed_slots == product.guaranteed_slots,
            TCGPackProduct.card_count == product.card_count,
        ).order_by(TCGPackProduct.id.desc()).first()
        previous_report = json.loads(previous.simulation_report or "{}") if previous else {}
        report = previous_report if previous_report.get("approved") else _automatic_pack_report(product)
        product.simulation_report = json.dumps(report)
        product.purchasable = bool(report.get("approved"))
    return True


def ensure_featured_slots(db: Session, now_local: datetime | None = None) -> None:
    """Create the current and next slot if missing and switch products on/off by time.

    Cheap when both slots exist (one indexed query); picking a new subject runs
    only twice a week."""
    now_local = now_local or datetime.now()
    now_utc = _to_utc(now_local)
    for key, starts_at, ends_at in _current_and_next(now_local):
        if key in _EMPTY_SLOTS:
            continue
        exists = db.query(TCGPackProduct.id).filter(TCGPackProduct.code.like(f"{FEATURED_CODE_PREFIX}{key}-%")).first()
        if exists:
            continue
        try:
            if not _create_slot(db, key, starts_at, ends_at):
                _EMPTY_SLOTS.add(key)
        except Exception:  # noqa: BLE001 — a failed pick must never break the Shop
            log.exception("Featured slot %s could not be created", key)
            _EMPTY_SLOTS.add(key)
    for product in _featured_products(db).filter(
        (TCGPackProduct.active.is_(True)) | (
            (TCGPackProduct.available_from <= now_utc) & (TCGPackProduct.available_until > now_utc)
        ),
    ).all():
        live = bool(product.available_from and product.available_until
                    and product.available_from <= now_utc < product.available_until)
        if product.active != live:
            product.active = live
    db.flush()


def _subject_public(db: Session, meta: dict) -> dict:
    creator = db.get(Creator, meta.get("subject_id")) if meta.get("subject_id") else None
    return {
        "subject_id": meta.get("subject_id"), "subject_name": meta.get("subject_name"),
        "subject_kind": meta.get("subject_kind"), "card_count": meta.get("card_count"),
        "premium": bool(meta.get("premium")),
        "avatar": f"/api/creators/{creator.id}/avatar" if creator and creator.avatar_path else None,
    }


def featured_overview(db: Session) -> dict:
    """The live slot and the next one (teaser) for the Shop's Featured tab."""
    from services.tcg_v2 import seed_pack_products
    seed_pack_products(db)
    db.commit()
    out = {}
    for label, (key, starts_at, ends_at) in zip(("current", "next"), _current_and_next(datetime.now())):
        product = db.query(TCGPackProduct).filter(
            TCGPackProduct.code == f"{FEATURED_CODE_PREFIX}{key}-BASE",
        ).first()
        meta = featured_meta(product) if product else None
        out[label] = {
            "slot_key": key,
            "starts_at": starts_at.isoformat() + "Z", "ends_at": ends_at.isoformat() + "Z",
            **(_subject_public(db, meta) if meta else {"subject_id": None}),
        }
    return out
