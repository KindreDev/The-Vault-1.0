"""Turn TCG V2 cards into Arena card profiles.

A profile is a small JSON-safe dict the engine works with: role, cost, damage,
the creators it counts as, its spice and the files it plays on the stage.
Numbers marked (tune) in the rules doc live here.
"""
from __future__ import annotations

import json

from sqlalchemy import func
from sqlalchemy.orm import Session

from models import (
    Card, CardContentClassification, CardType, Creator, Gallery, Image,
    gallery_creators, image_creators, image_tags,
)
from services.ranking import image_score_expr

ARENA_TYPE = {
    "creator": "leader", "image": "scene", "gallery": "gallery", "variant": "cosplay",
    "collab": "collab", "hof": "hof", "bond": "bond",
}
DECK_TYPES = {"scene", "gallery", "cosplay", "collab", "hof"}
RARITIES = ("C", "R", "SR", "UR", "SPR")
COST = {"C": 1, "R": 2, "SR": 3, "UR": 4, "SPR": 5}                 # (tune)
BASE_DAMAGE = {"C": 6, "R": 9, "SR": 12, "UR": 16, "SPR": 20}       # (tune)
GALLERY_FILES = {"C": 5, "R": 6, "SR": 7, "UR": 8, "SPR": 10}
GALLERY_TOTAL = 1.25        # a gallery chain hits for 125% of a scene, split over its files (tune)
COLLAB_HIT = 0.7            # each creator in a collab hits for 70% of a scene (tune)
COSPLAY_PLAY = 0.5          # cosplay: immediate hit on play (tune)
COSPLAY_TICK = 0.35         # cosplay: hit at the start of each of its owner's turns (tune)
COSPLAY_TURNS = 3
HOF_BONUS = 1.1             # HOF cards play as strong attacks until their abilities land (M6)
SPICES = ("Safe", "Suggestive", "Explicit", "Hardcore")


def card_rarity(card: Card) -> str:
    value = (card.print_rarity or card.rarity_class or "C").upper()
    if value == "SSR":
        value = "UR"
    return value if value in RARITIES else "C"


def _enum(value) -> str:
    return value.value if hasattr(value, "value") else str(value)


STAGE_WIDTH = 1440     # photos play from the cached screen-size preview, not the original


def file_dict(image: Image) -> dict:
    still = not image.is_video and not (image.file_path or "").lower().endswith(".gif")
    return {
        "id": image.id,
        "is_video": bool(image.is_video),
        "duration": float(image.duration) if image.duration else None,
        "url": f"/api/images/{image.id}/file",
        "stage": f"/api/images/{image.id}/preview?w={STAGE_WIDTH}" if still else f"/api/images/{image.id}/file",
        "thumb": f"/api/images/{image.id}/thumb",
        "width": image.width, "height": image.height,
        "has_funscript": bool(image.is_video and image.funscript_path),
    }


def _gallery_creator_ids(db: Session, gallery_ids: set[int]) -> dict[int, set[int]]:
    out: dict[int, set[int]] = {gid: set() for gid in gallery_ids}
    if not gallery_ids:
        return out
    ids = list(gallery_ids)
    for gid, cid in db.query(Gallery.id, Gallery.creator_id).filter(Gallery.id.in_(ids)).all():
        if cid:
            out[gid].add(cid)
    for gid, cid in db.query(gallery_creators.c.gallery_id, gallery_creators.c.creator_id).filter(
            gallery_creators.c.gallery_id.in_(ids)).all():
        out[gid].add(cid)
    return out


def _gallery_top_files(db: Session, gallery_id: int, limit: int) -> list[Image]:
    return (db.query(Image).filter(Image.gallery_id == gallery_id)
            .order_by(image_score_expr().desc(), Image.rating.desc(), Image.id).limit(limit).all())


def build_profiles(db: Session, cards: list[Card]) -> dict[int, dict]:
    """Profiles keyed by card id. Batches the creator and file lookups."""
    image_ids = {c.source_image_id for c in cards if c.source_image_id}
    images = {i.id: i for i in db.query(Image).filter(Image.id.in_(image_ids)).all()} if image_ids else {}
    gallery_ids = {c.source_gallery_id for c in cards if c.source_gallery_id}
    gallery_ids |= {i.gallery_id for i in images.values() if i.gallery_id}
    gallery_owner = _gallery_creator_ids(db, gallery_ids)
    # Your history with each card's content (stat A): cums, edges, views.
    gallery_goons = {gid: (c or 0, e or 0, v or 0) for gid, c, e, v in db.query(
        Gallery.id, Gallery.cum_count, Gallery.edge_count, Gallery.view_count).filter(
        Gallery.id.in_(list(gallery_ids))).all()} if gallery_ids else {}
    file_owner: dict[int, set[int]] = {}
    if image_ids:
        for iid, cid in db.query(image_creators.c.image_id, image_creators.c.creator_id).filter(
                image_creators.c.image_id.in_(list(image_ids))).all():
            file_owner.setdefault(iid, set()).add(cid)
    spice = {}
    card_ids = [c.id for c in cards]
    if card_ids:
        spice = {cid: value for cid, value in db.query(
            CardContentClassification.card_id, CardContentClassification.intensity_resolved,
        ).filter(CardContentClassification.card_id.in_(card_ids)).all()}

    profiles = {}
    for card in cards:
        ct = _enum(card.card_type)
        role = ARENA_TYPE.get(ct)
        if not role:
            continue
        rarity = card_rarity(card)
        creators: list[int] = []
        image = images.get(card.source_image_id) if card.source_image_id else None
        if ct in ("creator", "hof") and card.source_creator_id:
            creators = [card.source_creator_id]
        elif ct == "variant":
            creators = [i for i in (card.source_creator_id, card.linked_character_id) if i]
        elif ct == "collab":
            try:
                creators = [int(i) for i in json.loads(card.collab_data or "{}").get("creator_ids", [])]
            except (TypeError, ValueError):
                creators = []
        if not creators:
            owners = set(file_owner.get(card.source_image_id, set()))
            gid = card.source_gallery_id or (image.gallery_id if image else None)
            if gid:
                owners |= gallery_owner.get(gid, set())
            creators = sorted(owners)

        files: list[dict] = []
        if role == "gallery" and card.source_gallery_id:
            files = [file_dict(i) for i in _gallery_top_files(db, card.source_gallery_id, GALLERY_FILES[rarity])]
        elif image is not None:
            files = [file_dict(image)]

        base = BASE_DAMAGE[rarity]
        hits: list[int] = []
        if role == "scene":
            hits = [base]
        elif role == "hof":
            hits = [round(base * HOF_BONUS)]
        elif role == "gallery":
            n = max(1, len(files))
            total = round(base * GALLERY_TOTAL)
            hits = [total // n + (1 if k < total % n else 0) for k in range(n)]
        elif role == "collab":
            hits = [max(1, round(base * COLLAB_HIT)) for _ in range(max(2, len(creators)))]
        elif role == "cosplay":
            hits = [max(1, round(base * COSPLAY_PLAY))]

        profiles[card.id] = {
            "card_id": card.id,
            "role": role,
            "card_type": ct,
            "rarity": rarity,
            "cost": COST[rarity],
            "spice": spice.get(card.id) if spice.get(card.id) in SPICES else "Suggestive",
            "creators": creators,
            "files": files,
            "hits": hits,
            "tick": max(1, round(base * COSPLAY_TICK)) if role == "cosplay" else 0,
            "turns": COSPLAY_TURNS if role == "cosplay" else 0,
            "prestige": bool(card.foil),
            "gooned": _gooned(card, image, gallery_goons),
        }
        profiles[card.id]["traits"] = _trait_names(card.face_traits)
    # A card's personality is its first creator's: Leader styles and how fast a
    # performer gets flustered read it (rules §4.1, §4.5).
    creator_ids = {cid for prof in profiles.values() for cid in prof["creators"]}
    personality = {cid: p for cid, p in db.query(Creator.id, Creator.personality_type).filter(
        Creator.id.in_(list(creator_ids))).all() if p} if creator_ids else {}
    for prof in profiles.values():
        prof["personality"] = next((personality[c] for c in prof["creators"] if c in personality), None)
    # Gameplay from the effect library: cost, stat budget, effects (rules §4.6).
    from services.arena import effects
    effects.assign(db, profiles)
    return profiles


def _gooned(card, image, gallery_goons) -> dict:
    """{cums, edges, views} on the card's file, or its gallery for a Gallery card."""
    if card.source_gallery_id and _enum(card.card_type) == "gallery":
        cums, edges, views = gallery_goons.get(card.source_gallery_id, (0, 0, 0))
    elif image is not None:
        cums, edges, views = image.cum_count or 0, image.edge_count or 0, image.view_count or 0
    else:
        cums = edges = views = 0
    return {"cums": int(cums), "edges": int(edges), "views": int(views)}


def _trait_names(raw: str | None) -> list[str]:
    """The three face traits printed on the card (services.card_traits), lowercased."""
    if not raw:
        return []
    try:
        items = json.loads(raw)
    except (TypeError, ValueError):
        return []
    return [str(t.get("name")).lower() for t in items if isinstance(t, dict) and t.get("name")][:3]


def file_tag_ids(db: Session, image_ids: list[int]) -> dict[int, set[int]]:
    out: dict[int, set[int]] = {}
    if not image_ids:
        return out
    for iid, tid in db.query(image_tags.c.image_id, image_tags.c.tag_id).filter(
            image_tags.c.image_id.in_(image_ids)).all():
        out.setdefault(iid, set()).add(tid)
    return out


def owned_cards(db: Session) -> list[tuple[Card, int]]:
    """Every owned non-legacy card with its owned copy count."""
    from models import CardInventory
    rows = (db.query(Card, func.sum(CardInventory.quantity))
            .join(CardInventory, CardInventory.card_id == Card.id)
            .filter(Card.is_legacy.is_(False), CardInventory.quantity > 0)
            .group_by(Card.id).all())
    return [(card, int(qty or 0)) for card, qty in rows if ARENA_TYPE.get(_enum(card.card_type))]


def is_hof(card: Card) -> bool:
    return card.card_type == CardType.hof
