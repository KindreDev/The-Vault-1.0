"""A creator's "best content" (rules §4.4).

Order: files the player gooned to most (Hall of Fame file score), then files
from the cards in her deck, then taste-profile matches, then rating.
"""
from __future__ import annotations

from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from models import Gallery, Image, gallery_creators, image_creators, image_tags
from services.arena.cards import file_dict
from services.ranking import image_score_expr


def creator_media(db: Session, creator_id: int) -> tuple[set[int], set[int]]:
    """(gallery ids, loose image ids) that belong to her."""
    gallery_ids = {gid for (gid,) in db.query(Gallery.id).filter(Gallery.creator_id == creator_id).all()}
    gallery_ids |= {gid for (gid,) in db.query(gallery_creators.c.gallery_id)
                    .filter(gallery_creators.c.creator_id == creator_id).all()}
    image_ids = {iid for (iid,) in db.query(image_creators.c.image_id)
                 .filter(image_creators.c.creator_id == creator_id).all()}
    return gallery_ids, image_ids


def _her_filter(gallery_ids: set[int], image_ids: set[int]):
    clauses = []
    if gallery_ids:
        clauses.append(Image.gallery_id.in_(list(gallery_ids)))
    if image_ids:
        clauses.append(Image.id.in_(list(image_ids)))
    return or_(*clauses) if clauses else None


def best_content(db: Session, creator_id: int, deck_file_ids: list[int] | None = None,
                 liked_tags: dict[int, float] | None = None, limit: int = 12) -> list[dict]:
    gallery_ids, image_ids = creator_media(db, creator_id)
    where = _her_filter(gallery_ids, image_ids)
    if where is None:
        return []
    picked: list[Image] = []
    seen: set[int] = set()

    def take(images):
        for image in images:
            if image.id not in seen and len(picked) < limit:
                seen.add(image.id)
                picked.append(image)

    score = image_score_expr()
    take(db.query(Image).filter(where, score > 0).order_by(score.desc(), Image.id).limit(limit).all())
    if len(picked) < limit and deck_file_ids:
        take(db.query(Image).filter(Image.id.in_(list(deck_file_ids))).order_by(Image.rating.desc()).all())
    if len(picked) < limit and liked_tags:
        top = list(liked_tags)[:30]
        rows = (db.query(Image, func.count(image_tags.c.tag_id).label("hits"))
                .join(image_tags, image_tags.c.image_id == Image.id)
                .filter(where, image_tags.c.tag_id.in_(top))
                .group_by(Image.id).order_by(func.count(image_tags.c.tag_id).desc(), Image.rating.desc())
                .limit(limit * 2).all())
        take([row[0] for row in rows])
    if len(picked) < limit:
        take(db.query(Image).filter(where).order_by(Image.rating.desc(), Image.id).limit(limit * 2).all())
    return [file_dict(image) for image in picked]


def best_scripted_video(db: Session, creator_id: int) -> dict | None:
    """Her highest-scoring video that has a funscript, for the reward finish."""
    gallery_ids, image_ids = creator_media(db, creator_id)
    where = _her_filter(gallery_ids, image_ids)
    if where is None:
        return None
    score = image_score_expr()
    image = (db.query(Image).filter(where, Image.is_video.is_(True), Image.funscript_path.isnot(None),
                                    Image.funscript_path != "")
             .order_by(score.desc(), Image.rating.desc(), Image.id).first())
    return file_dict(image) if image else None


# ── Portraits and palette (rules §10.4, §10.6) ───────────────────────────────
PORTRAIT_MOODS = ("soft", "horny", "angry", "break")
# Fallback when there is no manual pick: Safe for soft, Explicit for horny and
# angry, `ahegao` (else Hardcore) for about to break. The data has no
# expression tags beyond ahegao, which is why spice decides.
PORTRAIT_TAGS = {"soft": ["safe"], "horny": ["explicit"], "angry": ["explicit"], "break": ["ahegao", "hardcore"]}


def _photo_url(image_id: int) -> str:
    return f"/api/images/{image_id}/preview?w=720"


PORTRAIT_POOL = 3000     # her best photos the portrait lookups look through


def _her_photos(db: Session, creator_id: int) -> list[int]:
    """Her photo ids, best first. Starting here (not from a tag that covers half
    the library) keeps the lookup fast: a Safe-tag join took a minute."""
    gallery_ids, image_ids = creator_media(db, creator_id)
    where = _her_filter(gallery_ids, image_ids)
    if where is None:
        return []
    return [i for (i,) in db.query(Image.id).filter(where, Image.is_video.is_(False))
            .order_by(image_score_expr().desc(), Image.rating.desc(), Image.id).limit(PORTRAIT_POOL).all()]


def _tagged(db: Session, photo_ids: list[int], tag_names: list[str]) -> set[int]:
    from models import Tag
    tag_ids = [t for (t,) in db.query(Tag.id).filter(Tag.name.in_(tag_names)).all()]
    found: set[int] = set()
    if not tag_ids:
        return found
    for start in range(0, len(photo_ids), 900):
        chunk = photo_ids[start:start + 900]
        found |= {i for (i,) in db.query(image_tags.c.image_id).filter(
            image_tags.c.image_id.in_(chunk), image_tags.c.tag_id.in_(tag_ids)).all()}
    return found


def _best_tagged_photo(db: Session, creator_id: int, tag_name: str, skip: set[int],
                       photos: list[int] | None = None) -> int | None:
    photos = photos if photos is not None else _her_photos(db, creator_id)
    tagged = _tagged(db, photos, [tag_name])
    return next((i for i in photos if i in tagged and i not in skip), None)


def mood_portraits(db: Session, creator_id: int) -> dict[str, dict]:
    """{mood: {image_id, url, manual}} for every mood that has a photo."""
    from models import ArenaPortrait
    manual = {p.mood: p.image_id for p in db.query(ArenaPortrait).filter(ArenaPortrait.creator_id == creator_id).all()}
    out: dict[str, dict] = {}
    used: set[int] = set()
    photos: list[int] | None = None
    for mood in PORTRAIT_MOODS:
        image_id = manual.get(mood)
        if image_id and db.get(Image, image_id):
            out[mood] = {"image_id": image_id, "url": _photo_url(image_id), "manual": True}
            used.add(image_id)
    for mood in PORTRAIT_MOODS:
        if mood in out:
            continue
        if photos is None:
            photos = _her_photos(db, creator_id)
        for tag_name in PORTRAIT_TAGS[mood]:
            # Horny and angry share a tag; give them different photos when possible.
            image_id = (_best_tagged_photo(db, creator_id, tag_name, used, photos)
                        or _best_tagged_photo(db, creator_id, tag_name, set(), photos))
            if image_id:
                out[mood] = {"image_id": image_id, "url": _photo_url(image_id), "manual": False}
                used.add(image_id)
                break
    return out


def portrait_candidates(db: Session, creator_id: int, mood: str, limit: int = 60) -> list[dict]:
    """Her photos for the manual picker, the mood's spice level first."""
    photos = _her_photos(db, creator_id)
    tagged = _tagged(db, photos, PORTRAIT_TAGS.get(mood, []))
    picked = [i for i in photos if i in tagged][:limit]
    if len(picked) < limit:
        taken = set(picked)
        picked += [i for i in photos if i not in taken][:limit - len(picked)]
    return [{"image_id": i, "thumb": f"/api/images/{i}/thumb", "url": _photo_url(i)} for i in picked]


def her_palette(db: Session, creator_id: int) -> dict | None:
    """Her colors from her cards' stored TCG palette: her creator card first."""
    import json as _json
    from models import Card, CardType
    rows = (db.query(Card.visual_recipe).filter(Card.source_creator_id == creator_id, Card.visual_recipe.isnot(None))
            .order_by((Card.card_type == CardType.creator).desc(), Card.id).limit(5).all())
    for (recipe,) in rows:
        try:
            palette = _json.loads(recipe).get("palette") or {}
        except (TypeError, ValueError):
            continue
        if palette.get("primary"):
            return {"primary": palette["primary"], "secondary": palette.get("secondary") or palette["primary"]}
    return None


def best_gallery(db: Session, creator_id: int) -> dict | None:
    """Her most gooned gallery, for "her best set featured for a day"."""
    from models import Gallery
    gallery_ids, _ = creator_media(db, creator_id)
    if not gallery_ids:
        return None
    score = func.coalesce(func.sum(image_score_expr()), 0)
    row = (db.query(Gallery.id, Gallery.name, score.label("s")).join(Image, Image.gallery_id == Gallery.id)
           .filter(Gallery.id.in_(list(gallery_ids))).group_by(Gallery.id)
           .order_by(score.desc(), Gallery.id).first())
    if not row:
        return None
    cover = db.query(Image.id).filter(Image.gallery_id == row[0]).order_by(image_score_expr().desc(), Image.id).first()
    return {"gallery_id": row[0], "name": row[1], "cover": f"/api/images/{cover[0]}/thumb" if cover else None}
