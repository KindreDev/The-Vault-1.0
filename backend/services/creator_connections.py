"""Creator tags and creator connections.

Tags: hand-set labels for what a creator makes, shared with the gallery/file
tag vocabulary. Suggestions read her files' tags but never apply anything on
their own.

Connections: links the user sets (friends, partners, same agency, OCs) plus
creators who share galleries with her, counted straight from gallery_creators.
"""
import math
from typing import Iterable, Optional

from sqlalchemy import delete, func, or_, select, union
from sqlalchemy.orm import Session

from models import (
    Creator, CreatorLink, Image, Tag, TagSource,
    creator_tags, gallery_creators, image_creators, image_tags,
)

SYMMETRIC_KINDS = {"friend", "partner", "agency"}
# What the user picks when adding a link from a profile. "oc_of" and "has_oc"
# are the two directions of the stored "oc" kind.
ADD_KINDS = SYMMETRIC_KINDS | {"oc_of", "has_oc"}


class ConnectionError_(ValueError):
    """Bad link request (unknown kind, self link, missing creator)."""


# ── Tags ──────────────────────────────────────────────────────────────────────
def _clean_names(names: Iterable[str]) -> list[str]:
    out, seen = [], set()
    for raw in names or []:
        name = str(raw or "").strip().lower()
        if name and name not in seen:
            seen.add(name)
            out.append(name)
    return out


def set_creator_tags(db: Session, creator: Creator, names: Iterable[str]) -> list[str]:
    """Replace her tags with exactly these names, creating manual tags for new
    names. Tag.use_count stays a file count, so it is not touched here."""
    wanted = _clean_names(names)
    existing = {t.name: t for t in db.query(Tag).filter(Tag.name.in_(wanted)).all()} if wanted else {}
    tags = []
    for name in wanted:
        tag = existing.get(name)
        if tag is None:
            tag = Tag(name=name, source=TagSource.manual)
            db.add(tag)
            db.flush()
        tags.append(tag)
    creator.tags = tags
    db.commit()
    return sorted(t.name for t in tags)


def tags_for_creators(db: Session, creator_ids: list[int]) -> dict[int, list[str]]:
    if not creator_ids:
        return {}
    out: dict[int, list[str]] = {}
    rows = (
        db.query(creator_tags.c.creator_id, Tag.name)
        .join(Tag, Tag.id == creator_tags.c.tag_id)
        .filter(creator_tags.c.creator_id.in_(creator_ids))
        .order_by(Tag.name)
    )
    for cid, name in rows:
        out.setdefault(cid, []).append(name)
    return out


def creator_tag_counts(db: Session) -> list[dict]:
    """Every tag used on at least one creator, with how many creators have it."""
    rows = (
        db.query(Tag.id, Tag.name, func.count(creator_tags.c.creator_id))
        .join(creator_tags, creator_tags.c.tag_id == Tag.id)
        .group_by(Tag.id, Tag.name)
        .order_by(func.count(creator_tags.c.creator_id).desc(), Tag.name)
        .all()
    )
    return [{"id": tid, "name": name, "creator_count": n} for tid, name, n in rows]


def filter_by_tags(query, names: Iterable[str]):
    """Creators that have ALL of these tags."""
    for name in _clean_names(names):
        has_tag = (
            select(creator_tags.c.creator_id)
            .join(Tag, Tag.id == creator_tags.c.tag_id)
            .where(Tag.name == name)
        )
        query = query.filter(Creator.id.in_(has_tag))
    return query


def tag_search_ids(text_query: str):
    """Creator ids with a tag whose name contains this text (free-text search)."""
    return (
        select(creator_tags.c.creator_id)
        .join(Tag, Tag.id == creator_tags.c.tag_id)
        .where(Tag.name.ilike(f"%{text_query.strip().lower()}%"))
    )


def _creator_image_ids(creator_id: int):
    via_gallery = (
        select(Image.id)
        .join(gallery_creators, gallery_creators.c.gallery_id == Image.gallery_id)
        .where(gallery_creators.c.creator_id == creator_id)
    )
    via_file = select(image_creators.c.image_id.label("id")).where(image_creators.c.creator_id == creator_id)
    return union(via_gallery, via_file).subquery()


def suggest_tags(db: Session, creator_id: int, limit: int = 10) -> list[dict]:
    """Content/looks tags that show up on her files far more than across the
    whole library. Only a suggestion: the user clicks to accept."""
    from services import tag_insights

    roles = tag_insights.tag_roles(db)
    total = tag_insights.tagged_file_count(db)
    ids = _creator_image_ids(creator_id)
    her_total = (
        db.query(func.count(Image.id))
        .join(ids, ids.c.id == Image.id)
        .filter(Image.ai_tagged.is_(True))
        .scalar() or 0
    )
    if her_total < 5:
        return []
    have = {
        tid for (tid,) in db.query(creator_tags.c.tag_id).filter(creator_tags.c.creator_id == creator_id)
    }
    counts = (
        db.query(image_tags.c.tag_id, func.count(image_tags.c.image_id))
        .join(ids, ids.c.id == image_tags.c.image_id)
        .group_by(image_tags.c.tag_id)
        .all()
    )
    scored = []
    for tid, n in counts:
        info = roles.get(tid)
        if not info or tid in have or info["role"] not in tag_insights.RANKED_ROLES:
            continue
        if info["category"] == "character":
            continue
        share = n / her_total
        base = max(info["share"], 1 / max(total, 1))
        lift = share / base
        if n < 5 or share < 0.15 or lift < 1.8:
            continue
        scored.append({
            "id": tid, "name": info["name"], "files": int(n),
            "share": round(share, 3), "lift": round(lift, 2),
            "_score": share * math.log(lift),
        })
    scored.sort(key=lambda r: r["_score"], reverse=True)
    for row in scored:
        row.pop("_score")
    return scored[:limit]


# ── Connections ───────────────────────────────────────────────────────────────
def _creator_brief(c: Creator) -> dict:
    return {
        "id": c.id, "name": c.name, "title": c.title,
        "creator_type": c.creator_type.value if hasattr(c.creator_type, "value") else c.creator_type,
        "avatar_path": c.avatar_path, "series": c.series,
    }


def _relation_for(link: CreatorLink, viewer_id: int) -> str:
    """What the other creator is to the viewed one."""
    if link.kind != "oc":
        return link.kind
    # from_id made to_id. Viewing the OC → the other is her creator.
    return "creator_of_this" if link.to_id == viewer_id else "oc"


def list_connections(db: Session, creator_id: int, appears_limit: int = 24) -> dict:
    links = (
        db.query(CreatorLink)
        .filter(or_(CreatorLink.from_id == creator_id, CreatorLink.to_id == creator_id))
        .order_by(CreatorLink.created_at)
        .all()
    )
    other_ids = {l.to_id if l.from_id == creator_id else l.from_id for l in links}

    # Creators sharing galleries with her: self-join on gallery_creators.
    # Characters are linked to galleries the same way, so only pair like with
    # like: people with people, characters with characters. Otherwise an
    # artist's list is just the characters she draws.
    viewer_type = db.query(Creator.creator_type).filter(Creator.id == creator_id).scalar()
    is_character = (getattr(viewer_type, "value", viewer_type) == "character")
    gc2 = gallery_creators.alias("gc2")
    shared = (
        db.query(gc2.c.creator_id, func.count(gc2.c.gallery_id).label("n"))
        .join(gallery_creators, gallery_creators.c.gallery_id == gc2.c.gallery_id)
        .join(Creator, Creator.id == gc2.c.creator_id)
        .filter(gallery_creators.c.creator_id == creator_id, gc2.c.creator_id != creator_id)
        .filter((Creator.creator_type == "character") if is_character else (Creator.creator_type != "character"))
        .group_by(gc2.c.creator_id)
        .order_by(func.count(gc2.c.gallery_id).desc())
        .limit(appears_limit)
        .all()
    )
    shared_counts = {cid: int(n) for cid, n in shared}

    wanted = other_ids | set(shared_counts)
    creators = {c.id: c for c in db.query(Creator).filter(Creator.id.in_(wanted)).all()} if wanted else {}

    out_links = []
    for l in links:
        other_id = l.to_id if l.from_id == creator_id else l.from_id
        other = creators.get(other_id)
        if not other:
            continue
        out_links.append({
            "id": l.id, "kind": l.kind, "relation": _relation_for(l, creator_id),
            "note": l.note, "shared_galleries": shared_counts.get(other_id, 0),
            "creator": _creator_brief(other),
        })

    appears_with = [
        {"creator": _creator_brief(creators[cid]), "shared_galleries": n}
        for cid, n in shared_counts.items() if cid in creators and cid not in other_ids
    ]
    return {"links": out_links, "appears_with": appears_with}


def add_link(db: Session, creator_id: int, other_id: int, kind: str, note: Optional[str] = None) -> CreatorLink:
    if kind not in ADD_KINDS:
        raise ConnectionError_(f"kind must be one of {', '.join(sorted(ADD_KINDS))}")
    if creator_id == other_id:
        raise ConnectionError_("A creator can't be linked to herself")
    found = db.query(Creator.id).filter(Creator.id.in_([creator_id, other_id])).count()
    if found != 2:
        raise ConnectionError_("Creator not found")

    if kind in SYMMETRIC_KINDS:
        from_id, to_id, stored = min(creator_id, other_id), max(creator_id, other_id), kind
    elif kind == "has_oc":      # the other one is her OC
        from_id, to_id, stored = creator_id, other_id, "oc"
    else:                        # oc_of: she is the other one's OC
        from_id, to_id, stored = other_id, creator_id, "oc"

    link = db.query(CreatorLink).filter_by(from_id=from_id, to_id=to_id, kind=stored).first()
    if link is None:
        link = CreatorLink(from_id=from_id, to_id=to_id, kind=stored)
        db.add(link)
    if note is not None:
        link.note = note.strip() or None
    db.commit()
    db.refresh(link)
    return link


def delete_link(db: Session, link_id: int) -> bool:
    removed = db.execute(delete(CreatorLink).where(CreatorLink.id == link_id)).rowcount
    db.commit()
    return bool(removed)
