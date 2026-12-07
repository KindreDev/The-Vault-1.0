import re
import os
import random
from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy.orm import Session, selectinload
from sqlalchemy import case, func, nullslast, or_, select
from typing import List, Optional, Literal

from database import get_db
from models import Gallery, Image, Creator, Tag, TagSource, gallery_creators, UserProfile, SessionLog, image_tags, mix_images
from schemas import GalleryOut, GalleryCreate, GalleryUpdate
import services.gamification as gami
from services import activity
from services.file_ops import remove_file, remove_tree, rename_path
from services.gallery_deletion import delete_gallery_record
from services import recommend as recommend_svc
from services import ranking
from services import entity_stats
from services.tag_filters import apply_gallery_tag_filters
from services.creator_avatars import assign_if_missing
from services.gallery_merge import GalleryMergeError, merge_gallery_records
from services import crowns as crowns_svc
from sqlalchemy import text

router = APIRouter()


def _enrich(g: Gallery) -> dict:
    d = {c.name: getattr(g, c.name) for c in g.__table__.columns}
    d["tags"] = [
        {"id": t.id, "name": t.name, "category": t.category,
         "color": t.color, "source": t.source, "use_count": t.use_count}
        for t in g.tags
    ]
    d["creators"] = [
        {"id": c.id, "name": c.name, "creator_type": c.creator_type, "card_rarity": c.card_rarity}
        for c in g.creators
    ]
    # Primary creator name from M2M (first entry) or legacy creator_id
    if g.creators:
        d["creator_name"] = g.creators[0].name
    elif g.creator:
        d["creator_name"] = g.creator.name
    else:
        d["creator_name"] = None
    return d


def _apply_gallery_filters(
    q,
    db: Session,
    *,
    creator_id: Optional[str] = None,
    creator_mode: Literal["all", "any"] = "any",
    creator_type: Optional[str] = None,
    series: Optional[str] = None,
    search: Optional[str] = None,
    tag: Optional[str] = None,
    tags: Optional[str] = None,
    tag_ids: Optional[str] = None,
    tag_mode: Literal["all", "any"] = "all",
    exclude_tags: Optional[str] = None,
    exclude_tag_ids: Optional[str] = None,
    exclude_mode: Literal["all", "any"] = "any",
    favorite: Optional[bool] = None,
    unassigned: Optional[bool] = None,
    period: Optional[str] = None,
):
    """Apply the standard gallery-list filters to a query.

    Shared by the gallery list endpoint and the periods endpoint so the period
    dropdown reflects exactly the same filter context as the gallery grid.
    `period` itself is optional — the periods endpoint omits it so it can show
    every period available under the *other* active filters.
    """
    # Filter by creator via M2M — supports comma-separated IDs, creator_type, and series/franchise.
    # Subqueries (not a join) so a gallery with several matching people is listed and counted once.
    def _galleries_with(*conditions):
        return Gallery.id.in_(select(gallery_creators.c.gallery_id).where(*conditions))

    if creator_id:
        cid_list = [int(x.strip()) for x in str(creator_id).split(',') if x.strip().isdigit()]
        if creator_mode == "all":
            # Every picked person must be on the gallery (e.g. a cosplayer + her character).
            for cid in cid_list:
                q = q.filter(_galleries_with(gallery_creators.c.creator_id == cid))
        elif cid_list:
            q = q.filter(_galleries_with(gallery_creators.c.creator_id.in_(cid_list)))
    if creator_type or series:
        people = select(Creator.id)
        if creator_type:
            people = people.where(Creator.creator_type == creator_type)
        if series:
            people = people.where(Creator.series.ilike(f"%{series}%"))
        q = q.filter(_galleries_with(gallery_creators.c.creator_id.in_(people)))

    # Unassigned: galleries with no entries in gallery_creators
    if unassigned:
        assigned_ids = db.query(gallery_creators.c.gallery_id).distinct()
        q = q.filter(~Gallery.id.in_(assigned_ids))

    q = apply_gallery_tag_filters(
        q,
        include_raw=tags or tag,
        include_ids_raw=tag_ids,
        include_mode=tag_mode,
        exclude_raw=exclude_tags,
        exclude_ids_raw=exclude_tag_ids,
        exclude_mode=exclude_mode,
    )
    if search:
        q = q.filter(Gallery.name.ilike(f"%{search}%"))
    if favorite is not None:
        q = q.filter(Gallery.is_favorite == favorite)

    # Period filter: "YYYY" matches the whole year, "YYYY-MM" matches a single month
    if period:
        parts = period.split('-')
        if parts[0].isdigit():
            q = q.filter(Gallery.period_year == int(parts[0]))
            if len(parts) > 1 and parts[1].isdigit():
                q = q.filter(Gallery.period_month == int(parts[1]))

    return q


@router.post("/", response_model=GalleryOut, status_code=201)
def create_gallery(data: GalleryCreate, db: Session = Depends(get_db)):
    """Create a gallery. With parent_folder it gets a real, empty folder on disk
    that files can be moved into; without one it is a folderless manual gallery."""
    import uuid as _uuid
    if data.parent_folder:
        from services import relocate as relocate_svc
        try:
            g = relocate_svc.create_gallery_folder(
                db, data.name, data.parent_folder, data.description or "", data.creator_id)
        except (ValueError, OSError) as exc:
            raise HTTPException(400, str(exc)) from exc
        gami.notify_action(db, "gallery_imported")
        return _enrich(g)
    folder_path = data.folder_path or f"__manual__/{_uuid.uuid4().hex}"
    if not folder_path.startswith("__manual__"):
        existing = db.query(Gallery).filter(Gallery.folder_path == folder_path).first()
        if existing:
            raise HTTPException(400, "A gallery already exists at that folder path")
    g = Gallery(
        name=data.name,
        description=data.description or "",
        folder_path=folder_path,
        creator_id=data.creator_id,
    )
    db.add(g)
    db.commit()
    db.refresh(g)
    gami.notify_action(db, "gallery_imported")
    return _enrich(g)


@router.post("/random-mix", response_model=GalleryOut, status_code=201)
def create_random_mix(data: dict, db: Session = Depends(get_db)):
    """Generate a mix gallery from randomly selected images and save it permanently."""
    from datetime import datetime
    from sqlalchemy import insert

    count         = max(1, min(500, int(data.get("count", 50))))
    creator_ids   = [int(c) for c in (data.get("creator_ids") or []) if c]
    creator_types = [str(t) for t in (data.get("creator_types") or []) if t]
    photos_only   = bool(data.get("photos_only", False))
    videos_only   = bool(data.get("videos_only", False))
    tag_ids       = [int(t) for t in (data.get("tag_ids") or []) if t]
    name          = (data.get("name") or "").strip() or f"Mix · {datetime.now().strftime('%b %d, %Y')}"

    q = db.query(Image).filter(Image.file_path.isnot(None))
    if creator_ids or creator_types:
        from models import gallery_creators as _gc
        q = (q.join(Gallery, Image.gallery_id == Gallery.id)
               .join(_gc, _gc.c.gallery_id == Gallery.id))
        if creator_ids:
            q = q.filter(_gc.c.creator_id.in_(creator_ids))
        if creator_types:
            q = (q.join(Creator, Creator.id == _gc.c.creator_id)
                   .filter(Creator.creator_type.in_(creator_types)))
    if photos_only:
        q = q.filter(Image.is_video == False)
    elif videos_only:
        q = q.filter(Image.is_video == True)
    if tag_ids:
        from models import image_tags as _it
        matching = db.query(_it.c.image_id).filter(_it.c.tag_id.in_(tag_ids)).distinct().subquery()
        q = q.filter(Image.id.in_(matching))

    images = q.order_by(func.random()).limit(count).all()
    if not images:
        raise HTTPException(400, "No matching images found — try adjusting the filters")

    stamp = datetime.now().strftime("%Y%m%d%H%M%S")
    g = Gallery(
        name=name,
        description=f"Random mix · {len(images)} items · generated {datetime.now().strftime('%Y-%m-%d')}",
        folder_path=f"__mix__/{stamp}",
        is_mix=True,
        image_count=len(images),
    )
    db.add(g)
    db.flush()
    db.execute(insert(mix_images), [{"gallery_id": g.id, "image_id": img.id, "sort_order": i} for i, img in enumerate(images)])
    db.commit()
    db.refresh(g)
    return _enrich(g)


@router.post("/mix", response_model=GalleryOut, status_code=201)
def create_empty_mix(data: dict, db: Session = Depends(get_db)):
    """Create an empty mix gallery to copy files into.

    Mix galleries are virtual — not backed by a folder on disk — which is what
    makes 'copy' safe: the scanner skips them when pruning rows whose file isn't
    present in the folder, so a copied reference survives a rescan.
    """
    from datetime import datetime

    name  = (data.get("name") or "").strip() or f"Mix · {datetime.now().strftime('%b %d, %Y')}"
    stamp = datetime.now().strftime("%Y%m%d%H%M%S%f")
    g = Gallery(
        name=name,
        description="Mix gallery",
        folder_path=f"__mix__/{stamp}",
        is_mix=True,
        image_count=0,
    )
    db.add(g)
    db.commit()
    db.refresh(g)
    return _enrich(g)


@router.post("/{gallery_id}/mix-images", status_code=200)
def add_mix_images(gallery_id: int, data: dict, db: Session = Depends(get_db)):
    """Copy image references into a mix gallery — non-destructive.

    The files stay put and keep their original gallery; only a reference is
    added. Refuses non-mix targets: a real gallery is defined by its folder, so
    a reference to a file that isn't in that folder would be pruned on rescan.
    """
    from sqlalchemy import insert, func as _func

    g = db.query(Gallery).filter(Gallery.id == gallery_id).first()
    if not g:
        raise HTTPException(404, "Gallery not found")
    if not g.is_mix:
        raise HTTPException(
            400,
            "Files can only be copied into a mix gallery. Regular galleries mirror a "
            "folder on disk, so a copied reference would be removed on the next scan.",
        )

    image_ids = [int(i) for i in (data.get("image_ids") or []) if i]
    if not image_ids:
        raise HTTPException(400, "No images given")

    valid = {r[0] for r in db.query(Image.id).filter(Image.id.in_(image_ids)).all()}
    existing = {r[0] for r in db.execute(
        mix_images.select().with_only_columns(mix_images.c.image_id)
                  .where(mix_images.c.gallery_id == gallery_id)
    ).all()}

    start = db.query(_func.coalesce(_func.max(mix_images.c.sort_order), -1)).filter(
        mix_images.c.gallery_id == gallery_id
    ).scalar() + 1

    rows, added = [], 0
    for img_id in image_ids:
        if img_id not in valid or img_id in existing:
            continue
        existing.add(img_id)
        rows.append({"gallery_id": gallery_id, "image_id": img_id, "sort_order": start + added})
        added += 1

    if rows:
        db.execute(insert(mix_images), rows)

    g.image_count = db.query(mix_images).filter(mix_images.c.gallery_id == gallery_id).count()
    if not g.cover_thumb and rows:
        first = db.query(Image).filter(Image.id == rows[0]["image_id"]).first()
        if first and first.thumb_path:
            g.cover_thumb = first.thumb_path
    db.commit()

    return {"added": added, "skipped": len(image_ids) - added, "gallery_id": gallery_id, "image_count": g.image_count}


@router.get("/", response_model=List[GalleryOut])
def list_galleries(
    response: Response,
    db: Session = Depends(get_db),
    creator_id: Optional[str] = None,  # single id or comma-separated ids
    creator_mode: Literal["all", "any"] = "any",  # any = either person, all = every picked person
    creator_type: Optional[str] = None,  # cosplayer | ethot | artist | character | actress | custom
    series: Optional[str] = None,  # franchise / series filter (partial match)
    search: Optional[str] = None,
    tag: Optional[str] = None,
    tags: Optional[str] = None,  # legacy/name-based include tags; tag_mode controls all/any
    tag_ids: Optional[str] = None,
    tag_mode: Literal["all", "any"] = "all",
    exclude_tags: Optional[str] = None,
    exclude_tag_ids: Optional[str] = None,
    exclude_mode: Literal["all", "any"] = "any",
    favorite: Optional[bool] = None,
    unassigned: Optional[bool] = None,
    is_mix: Optional[bool] = None,  # True → only mix galleries, False → only real ones
    period: Optional[str] = None,  # "YYYY" or "YYYY-MM" — filter by collection period/term
    sort_by: Optional[str] = "date_added",  # date_added | name | image_count | rating | cum_count | period | random
    sort_dir: Optional[str] = None,  # asc | desc — defaults depend on sort_by
    _seed: float = 0,  # stable shuffle seed for sort_by=random. float, because the
                       # client seeds with Math.random(); scaled to an int below.
    skip: int = 0,
    limit: int = 200,
    include_missing: bool = False,
):
    # Eager-load tags + creators so _enrich() doesn't fire N+1 queries on a page of 200
    q = db.query(Gallery).options(
        selectinload(Gallery.tags),
        selectinload(Gallery.creators),
    )
    if not include_missing:
        q = q.filter((Gallery.is_missing == False) | (Gallery.is_missing.is_(None)))  # noqa: E712

    q = _apply_gallery_filters(
        q, db,
        creator_id=creator_id, creator_mode=creator_mode, creator_type=creator_type, series=series,
        search=search, tag=tag, tags=tags, tag_ids=tag_ids, tag_mode=tag_mode,
        exclude_tags=exclude_tags, exclude_tag_ids=exclude_tag_ids,
        exclude_mode=exclude_mode, favorite=favorite,
        unassigned=unassigned, period=period,
    )

    if is_mix is not None:
        q = q.filter(Gallery.is_mix == True) if is_mix else q.filter(
            (Gallery.is_mix == False) | (Gallery.is_mix.is_(None))
        )

    # Total count under the current filters, exposed so the frontend can
    # compute the real last page instead of guessing with a fixed window.
    response.headers["X-Total-Count"] = str(q.order_by(None).count())

    # Sorting — sort_dir overrides default direction per column
    use_asc = None
    if sort_dir == "asc":
        use_asc = True
    elif sort_dir == "desc":
        use_asc = False

    if sort_by == "name":
        col = Gallery.name
        q = q.order_by(col.asc() if (use_asc if use_asc is not None else True) else col.desc())
    elif sort_by == "image_count":
        col = Gallery.image_count
        q = q.order_by(col.asc() if (use_asc if use_asc is not None else False) else col.desc())
    elif sort_by == "rating":
        col = Gallery.rating
        q = q.order_by(col.asc() if (use_asc if use_asc is not None else False) else col.desc())
    elif sort_by in ("cum_count", "view_count", "edge_count", "purchase_value"):
        col = getattr(Gallery, sort_by)
        q = q.order_by(col.asc() if (use_asc if use_asc is not None else False) else col.desc())
    elif sort_by == "date_modified":
        col = Gallery.updated_at
        q = q.order_by(col.asc() if (use_asc if use_asc is not None else False) else col.desc())
    elif sort_by == "period":
        # Newest/oldest period first; NULLs always sink to the bottom
        if use_asc if use_asc is not None else False:
            q = q.order_by(Gallery.period_year.is_(None), Gallery.period_year.asc(), Gallery.period_month.asc())
        else:
            q = q.order_by(Gallery.period_year.is_(None), Gallery.period_year.desc(), Gallery.period_month.desc())
    elif sort_by == "random":
        # Seeded shuffle — stable across refetches so favouriting or rating an
        # item does not reshuffle the entire list.
        if _seed:
            # See images.py — squaring an offset product avoids the monotonic
            # ordering a plain multiply produces for low ids.
            _s = (int(abs(float(_seed)) * 1_000_000) % 99991) + 1
            _b = (Gallery.id * _s + 54321) % 100003
            q = q.order_by((_b * _b) % 100003, Gallery.id)
        else:
            q = q.order_by(func.random())
    else:
        col = Gallery.created_at
        q = q.order_by(col.asc() if (use_asc if use_asc is not None else False) else col.desc())

    galleries = q.order_by(Gallery.id.desc()).offset(skip).limit(limit).all()
    return [_enrich(g) for g in galleries]


@router.get("/periods")
def list_periods(
    db: Session = Depends(get_db),
    creator_id: Optional[str] = None,
    creator_mode: Literal["all", "any"] = "any",
    creator_type: Optional[str] = None,
    series: Optional[str] = None,
    search: Optional[str] = None,
    tag: Optional[str] = None,
    tags: Optional[str] = None,
    tag_ids: Optional[str] = None,
    tag_mode: Literal["all", "any"] = "all",
    exclude_tags: Optional[str] = None,
    exclude_tag_ids: Optional[str] = None,
    exclude_mode: Literal["all", "any"] = "any",
    favorite: Optional[bool] = None,
    unassigned: Optional[bool] = None,
):
    """Distinct collection periods (year + optional month) for the filter dropdown,
    newest first. Returns value ("YYYY" or "YYYY-MM") + a human label + count.

    Respects the same filters as the gallery list (creator, type, series, tags,
    favorite, unassigned, search) so the dropdown only offers periods that exist
    within the currently-filtered set. `period` is deliberately NOT a parameter
    here — we always show every period available under the *other* filters."""
    from datetime import datetime
    q = db.query(Gallery.period_year, Gallery.period_month, func.count(Gallery.id.distinct()))
    q = q.filter((Gallery.is_missing == False) | (Gallery.is_missing.is_(None)))  # noqa: E712
    q = _apply_gallery_filters(
        q, db,
        creator_id=creator_id, creator_mode=creator_mode, creator_type=creator_type, series=series,
        search=search, tag=tag, tags=tags, tag_ids=tag_ids, tag_mode=tag_mode,
        exclude_tags=exclude_tags, exclude_tag_ids=exclude_tag_ids,
        exclude_mode=exclude_mode, favorite=favorite,
        unassigned=unassigned,
    )
    rows = (
        q.filter(Gallery.period_year.isnot(None))
        .group_by(Gallery.period_year, Gallery.period_month)
        .order_by(Gallery.period_year.desc(), Gallery.period_month.desc())
        .all()
    )
    out = []
    for year, month, count in rows:
        if month:
            value = f"{year}-{month:02d}"
            label = datetime(year, month, 1).strftime("%b %Y")
        else:
            value = str(year)
            label = str(year)
        out.append({"value": value, "label": label, "count": count})
    return out


# The dashboard stats scan the whole library (~5s on a large one), so the result
# is cached and reused until the library changes or it is a few minutes old.
_STATS_CACHE: dict = {"key": None, "at": 0.0, "data": None}
_STATS_MAX_AGE = 300


def _stats_cache_key(db: Session) -> tuple:
    """Cheap fingerprint of everything that changes the totals."""
    images = db.query(func.count(Image.id), func.max(Image.id)).one()
    galleries = db.query(func.count(Gallery.id), func.max(Gallery.updated_at)).one()
    creators = db.query(func.count(Creator.id), func.max(Creator.updated_at)).one()
    sessions = db.query(func.count(SessionLog.id)).scalar()
    profile = db.query(UserProfile.total_cum_count).first()
    tag_links = db.query(func.max(Tag.use_count), func.sum(Tag.use_count)).one()
    return (tuple(images), tuple(galleries), tuple(creators), sessions,
            profile[0] if profile else None, tuple(tag_links))


_STATS_LOCK = __import__("threading").Lock()


@router.get("/stats")
def vault_stats(db: Session = Depends(get_db)):
    import time as _time

    def fresh(key):
        cached = _STATS_CACHE
        return (cached["data"] is not None and cached["key"] == key
                and _time.monotonic() - cached["at"] < _STATS_MAX_AGE)

    key = _stats_cache_key(db)
    if fresh(key):
        return _STATS_CACHE["data"]
    # Concurrent callers (startup warm-up + Dashboard) share one computation.
    with _STATS_LOCK:
        if fresh(key):
            return _STATS_CACHE["data"]
        data = _compute_vault_stats(db)
        _STATS_CACHE.update(key=key, at=_time.monotonic(), data=data)
        return data


def _compute_vault_stats(db: Session) -> dict:
    assigned_count = db.query(gallery_creators.c.gallery_id).distinct().count()
    total_galleries = db.query(Gallery).count()
    # One pass over the file table instead of a separate scan per figure.
    (total_images, total_videos, total_size, total_cum_count, total_video_duration,
     last_added, highest_file_size, avg_rating) = db.query(
        func.sum(case((Image.is_video == False, 1), else_=0)),  # noqa: E712
        func.sum(case((Image.is_video == True, 1), else_=0)),  # noqa: E712
        func.sum(Image.file_size),
        func.sum(Image.cum_count),
        func.sum(case((Image.is_video == True, Image.duration), else_=0)),  # noqa: E712
        func.max(Image.created_at),
        func.max(Image.file_size),
        func.avg(case((Image.rating > 0, Image.rating), else_=None)),
    ).one()
    total_images, total_videos = int(total_images or 0), int(total_videos or 0)
    total_size, total_cum_count = total_size or 0, total_cum_count or 0
    total_video_duration, highest_file_size = total_video_duration or 0, highest_file_size or 0
    avg_rating = float(avg_rating or 0)
    total_creators = db.query(Creator).count()

    # User profile & sessions
    profile = db.query(UserProfile).first()
    streak_days = profile.streak_days if profile else 0
    total_sessions = db.query(SessionLog).count()
    session_total_ms = db.query(func.sum(SessionLog.duration_sec)).scalar() or 0
    session_total_ms = session_total_ms * 1000

    avg_session_ms = (session_total_ms / total_sessions) if total_sessions > 0 else 0

    # Untagged
    untagged_galleries = total_galleries - assigned_count
    # Files without tags
    tagged_files_count = db.query(image_tags.c.image_id).distinct().count()
    untagged_files = (total_images + total_videos) - tagged_files_count
    untagged_pct = (untagged_files / (total_images + total_videos) * 100) if (total_images + total_videos) > 0 else 0

    # Top creator
    top_creator = db.query(Creator.name).join(gallery_creators).join(Gallery).join(Image).group_by(Creator.id).order_by(func.count(Image.id).desc()).first()

    # More stats
    avg_files_per_gallery = (total_images + total_videos) / total_galleries if total_galleries > 0 else 0
    avg_video_length = total_video_duration / total_videos if total_videos > 0 else 0

    # Activity
    import datetime
    most_active_month = db.query(func.strftime('%m', SessionLog.logged_at), func.count(SessionLog.id)).group_by(func.strftime('%m', SessionLog.logged_at)).order_by(func.count(SessionLog.id).desc()).first()
    most_active_day = db.query(func.strftime('%w', SessionLog.logged_at), func.count(SessionLog.id)).group_by(func.strftime('%w', SessionLog.logged_at)).order_by(func.count(SessionLog.id).desc()).first()

    # Most gooned
    most_gooned_creator = db.query(Creator).join(SessionLog, SessionLog.creator_id == Creator.id).group_by(Creator.id).order_by(func.sum(SessionLog.duration_sec).desc()).first()
    most_gooned_gallery = db.query(Gallery).order_by(Gallery.cum_count.desc()).first()
    most_gooned_img = db.query(Image).filter(Image.is_video == False).order_by(Image.cum_count.desc()).first()
    most_gooned_vid = db.query(Image).filter(Image.is_video == True).order_by(Image.cum_count.desc()).first()

    # Ranked roles only: "breasts" or "solo" would win forever and say nothing.
    from services import tag_insights
    _top = tag_insights.top_tags(db, 1)
    most_common_tag = (_top[0]["name"],) if _top else None
    
    # Rating & size

    # New creators this month
    now = datetime.datetime.now()
    new_creators_month = db.query(Creator).filter(func.strftime('%Y', Creator.created_at) == str(now.year), func.strftime('%m', Creator.created_at) == f"{now.month:02d}").count()

    # Tags per file
    total_tag_assignments = db.query(image_tags).count()
    avg_tags_per_file = total_tag_assignments / (total_images + total_videos) if (total_images + total_videos) > 0 else 0

    longest_session = db.query(func.max(SessionLog.duration_sec)).scalar() or 0
    
    # Images per creator type (for distribution card)
    # Count non-video images that belong to galleries associated with each creator type.
    # A gallery can have multiple creators — we count distinct images once per gallery.
    images_by_type_rows = db.execute(text("""
        SELECT c.creator_type, COUNT(DISTINCT i.id) AS cnt
        FROM images i
        JOIN gallery_creators gc ON gc.gallery_id = i.gallery_id
        JOIN creators c ON c.id = gc.creator_id
        WHERE i.is_video = 0
        GROUP BY c.creator_type
    """)).fetchall()
    images_by_creator_type = {row[0]: row[1] for row in images_by_type_rows}

    # Collection value: sum of all per-creator calculated values
    all_creator_ids = [row[0] for row in db.query(Creator.id).all()]
    collection_value = sum(
        gami.calc_creator_stats(db, cid).get("total_value", 0.0)
        for cid in all_creator_ids
    )
    # Also add purchase values from unassigned galleries
    unassigned_purchase = db.query(func.sum(Gallery.purchase_value)).filter(
        ~Gallery.id.in_(db.query(gallery_creators.c.gallery_id).distinct()),
        Gallery.creator_id.is_(None),
    ).scalar() or 0
    collection_value += float(unassigned_purchase)

    return {
        "total_images": total_images,
        "total_videos": total_videos,
        "total_galleries": total_galleries,
        "total_creators": total_creators,
        "total_cum_count": total_cum_count,
        "total_size_gb": round(total_size / (1024 ** 3), 2),
        "total_sessions": total_sessions,
        "session_total_ms": session_total_ms,
        
        "avg_session_ms": avg_session_ms,
        "streak_days": streak_days,
        "untagged_files": untagged_files,
        "untagged_pct": round(untagged_pct, 1),
        "top_creator": top_creator[0] if top_creator else "None",

        "avg_files_per_gallery": round(avg_files_per_gallery, 1),
        "total_video_duration": total_video_duration,
        "avg_video_length": round(avg_video_length, 1),
        "last_added": last_added.isoformat() if last_added else None,
        "most_active_month": int(most_active_month[0]) if most_active_month and most_active_month[0] else None,
        "most_active_day": int(most_active_day[0]) if most_active_day and most_active_day[0] else None,
        
        "most_gooned_creator": {"id": most_gooned_creator.id, "name": most_gooned_creator.name} if most_gooned_creator else None,
        "most_gooned_gallery": {"id": most_gooned_gallery.id, "name": most_gooned_gallery.name} if most_gooned_gallery else None,
        "most_gooned_image": {"id": most_gooned_img.id, "filename": most_gooned_img.filename, "gallery_id": most_gooned_img.gallery_id} if most_gooned_img else None,
        "most_gooned_video": {"id": most_gooned_vid.id, "filename": most_gooned_vid.filename, "gallery_id": most_gooned_vid.gallery_id} if most_gooned_vid else None,
        
        "most_common_tag": most_common_tag[0] if most_common_tag else "None",
        "avg_rating": round(avg_rating, 1),
        "highest_file_size": highest_file_size,
        "new_creators_month": new_creators_month,
        "avg_tags_per_file": round(avg_tags_per_file, 1),
        "longest_session_sec": longest_session,
        "collection_value": round(collection_value, 2),
        "images_by_creator_type": images_by_creator_type,
    }


@router.post("/{gallery_id}/view")
def track_gallery_view(gallery_id: int, db: Session = Depends(get_db)):
    """Increment view_count when a gallery page is visited."""
    g = db.query(Gallery).filter(Gallery.id == gallery_id).first()
    if not g:
        raise HTTPException(404, "Gallery not found")
    g.view_count = (g.view_count or 0) + 1
    activity.record(db, "gallery_view", gallery_id=g.id)
    db.commit()
    return {"view_count": g.view_count}


@router.get("/hall-of-fame")
def hall_of_fame(db: Session = Depends(get_db), limit: int = 10, offset: int = 0,
                 period: str = "all", ago: int = 0):
    """Images ranked by composite engagement score.
       cum_count is the strongest signal (deliberate action), then edges, then
       view_count (intentional re-opens), then view_seconds lightly weighted to
       avoid passive watch time dominating the ranking.
       Formula: (cum × 500) + (edges × 250) + (views × 30) + (view_seconds × 0.1)

       period is day | week | month | all; anything but all is scored from the
       activity_events log so it covers only what happened in the window.
       ago steps back through finished periods for the history view.
    """
    since, until = activity.period_bounds(period, ago)

    if since is not None:
        scores = ranking.score_all_images_in_period(db, since, until)
        ordered_ids = ranking.ranked_ids(scores)
        # Finished periods are final tables: no movement, and no overwriting the
        # live board's stored ranks.
        deltas = (ranking.apply_rank_movement(db, f"image:{period}", ordered_ids)
                  if until is None else {})
        page = ordered_ids[offset:offset + limit]
        by_id = {i.id: i for i in db.query(Image).filter(Image.id.in_(page)).all()}
        media_crowns = crowns_svc.category_award_counts_bulk(db, "media", page)
        # Counters shown are the window's, not lifetime — a file that tops today
        # should not display the 400 views it earned last year.
        return [{"id": iid, "rank": offset + n + 1,
                 "rank_change": deltas.get(iid, 0),
                 "filename": by_id[iid].filename, "thumb_path": by_id[iid].thumb_path,
                 "view_count": scores[iid]["period_views"],
                 "cum_count": scores[iid]["period_cum"],
                 "edge_count": scores[iid]["period_edges"],
                 "view_seconds": scores[iid]["period_view_seconds"],
                 "gallery_id": by_id[iid].gallery_id, "is_video": by_id[iid].is_video,
                 "crown_count": media_crowns.get(iid, 0)}
                for n, iid in enumerate(page) if iid in by_id]

    # Weights live in services/ranking.py so this list and a file's own stats
    # modal can never disagree about its rank.
    score_expr = ranking.image_score_expr()

    # Movement is computed over the FULL ranking, not just the page being
    # returned, so "dropped 10 places" is true globally. Only ids are loaded
    # for this — the ordering is what matters, not the rows.
    ordered_ids = [
        r[0] for r in db.query(Image.id)
                        .filter(score_expr > 0)
                        .order_by(score_expr.desc())
                        .all()
    ]
    deltas = ranking.apply_rank_movement(db, "image", ordered_ids)

    images = (
        db.query(Image)
          .filter(score_expr > 0)
          .order_by(score_expr.desc())
          .offset(offset)
          .limit(limit)
          .all()
    )
    page_ids = [i.id for i in images]
    media_crowns = crowns_svc.category_award_counts_bulk(db, "media", page_ids)
    return [{"id": i.id, "rank": offset + n + 1,
             "rank_change": deltas.get(i.id, 0),
             "filename": i.filename, "thumb_path": i.thumb_path,
             "view_count": i.view_count, "cum_count": i.cum_count,
             "edge_count": i.edge_count or 0,
             "view_seconds": i.view_seconds or 0,
             "gallery_id": i.gallery_id, "is_video": i.is_video,
             "crown_count": media_crowns.get(i.id, 0)}
            for n, i in enumerate(images)]


@router.get("/gallery-hof")
def gallery_hof(db: Session = Depends(get_db), limit: int = 5, offset: int = 0,
                period: str = "all", ago: int = 0):
    """Galleries ranked by composite engagement score — see services/ranking.py.

    Scoring lives there so this list and a gallery's own stats modal can never
    disagree about its rank. period is day | week | month | all; ago steps
    back through finished periods for the history view.
    """
    since, until = activity.period_bounds(period, ago)
    if since is None:
        scores = ranking.score_all_galleries(db)
        order  = ranking.ranked_gallery_ids(scores)
    else:
        scores = ranking.score_all_galleries_in_period(db, since, until)
        order  = ranking.ranked_ids(scores)
    if not order:
        return []

    # Movement over the full ranking, so a drop is true globally, not just
    # within the slice being returned.
    deltas = (ranking.apply_rank_movement(db, "gallery" if since is None else f"gallery:{period}", order)
              if until is None else {})

    page = order[offset:offset + limit]
    rows = (
        db.query(Gallery)
          .options(selectinload(Gallery.tags), selectinload(Gallery.creators))
          .filter(
              Gallery.id.in_(page),
              (Gallery.is_missing == False) | (Gallery.is_missing.is_(None)),  # noqa: E712
          )
          .all()
    )
    by_id = {g.id: g for g in rows}
    gallery_crowns = crowns_svc.category_award_counts_bulk(db, "gallery", page)

    out = []
    for n, gid in enumerate(page):
        g = by_id.get(gid)
        if not g:
            continue
        d = _enrich(g)
        d["rank"]          = offset + n + 1
        d["hof_score"]     = scores[gid]["score"]
        d["rank_change"]   = deltas.get(gid, 0)
        d["view_seconds"]  = scores[gid]["view_seconds"]
        d["session_count"] = scores[gid]["session_count"]
        d["crown_count"]   = gallery_crowns.get(gid, 0)
        out.append(d)
    return out


@router.get("/recent")
def recent_galleries(db: Session = Depends(get_db), limit: int = 8):
    galleries = (
        db.query(Gallery)
          .options(selectinload(Gallery.tags), selectinload(Gallery.creators))
          .filter((Gallery.is_missing == False) | (Gallery.is_missing.is_(None)))  # noqa: E712
          .order_by(Gallery.created_at.desc())
          .limit(limit)
          .all()
    )
    return [_enrich(g) for g in galleries]


@router.get("/random")
def random_gallery(db: Session = Depends(get_db)):
    gallery = (
        db.query(Gallery)
          .options(selectinload(Gallery.tags), selectinload(Gallery.creators))
          .filter((Gallery.is_missing == False) | (Gallery.is_missing.is_(None)))  # noqa: E712
          .order_by(func.random())
          .first()
    )
    if not gallery:
        raise HTTPException(404, "No galleries found")
    return _enrich(gallery)


@router.get("/{gallery_id}/similar")
def similar_galleries(gallery_id: int, limit: int = 6, db: Session = Depends(get_db)):
    """Galleries sharing image-level tags with this gallery. Pulls a wider
    relevant pool (capped, ordered by overlap) and weight-samples `limit` of
    them at random each call, so the strip stays tag-relevant but isn't the
    exact same 6 galleries every time the page is opened."""
    if not db.query(Gallery).filter(Gallery.id == gallery_id).first():
        raise HTTPException(404, "Gallery not found")
    pool_size = max(limit * 5, 30)
    rows = db.execute(text("""
        SELECT g.id, g.name, g.cover_thumb, g.image_count,
               g.cum_count, g.view_count,
               COUNT(DISTINCT it2.tag_id) AS shared_tags
        FROM galleries g
        JOIN images i2 ON i2.gallery_id = g.id
        JOIN image_tags it2 ON it2.image_id = i2.id
        WHERE it2.tag_id IN (
            SELECT DISTINCT it.tag_id
            FROM images i
            JOIN image_tags it ON it.image_id = i.id
            WHERE i.gallery_id = :gid
        )
          AND g.id != :gid
          AND (g.is_missing = 0 OR g.is_missing IS NULL)
        GROUP BY g.id
        ORDER BY shared_tags DESC
        LIMIT :pool_size
    """), {"gid": gallery_id, "pool_size": pool_size}).fetchall()

    # Weighted random sample without replacement (Efraimidis-Spirakis): higher
    # shared_tags counts are more likely to be picked, but not guaranteed —
    # gives variety while still favoring the more relevant matches.
    keyed = [(random.random() ** (1.0 / r[6]), r) for r in rows if r[6] > 0]
    keyed.sort(key=lambda x: x[0], reverse=True)
    picked = [r for _, r in keyed[:limit]]

    return [{"id": r[0], "name": r[1], "cover_thumb": r[2], "image_count": r[3],
             "cum_count": r[4], "view_count": r[5], "shared_tags": r[6]}
            for r in picked]


@router.get("/{gallery_id}/subgalleries")
def subgalleries(gallery_id: int, db: Session = Depends(get_db)):
    """Galleries whose folder sits directly inside this gallery's folder.

    Folder = gallery is the hard rule here, so nesting on disk is the only
    definition of a subgallery — there is no parent_id to keep in sync. Only
    DIRECT children are returned; deeper levels come from calling this again on
    the child, which is what lets the UI expand one level at a time instead of
    walking a 7,500-row tree up front.
    """
    g = db.query(Gallery).filter(Gallery.id == gallery_id).first()
    if not g:
        raise HTTPException(404, "Gallery not found")
    if not g.folder_path or g.folder_path.startswith("__"):
        return []   # mix/manual galleries have no real folder

    base = os.path.normpath(g.folder_path).rstrip("\\/")
    # Match anything under this folder, then keep only direct children. A LIKE
    # prefix would also match a sibling like "...\Alina 2" for base "...\Alina",
    # so the separator is part of the pattern.
    prefix = base + os.sep
    rows = (
        db.query(Gallery)
          .options(selectinload(Gallery.creators))
          .filter(
              Gallery.id != gallery_id,
              Gallery.folder_path.like(f"{prefix}%"),
              (Gallery.is_missing == False) | (Gallery.is_missing.is_(None)),  # noqa: E712
          )
          .all()
    )
    out = []
    for child in rows:
        cpath = os.path.normpath(child.folder_path).rstrip("\\/")
        if os.path.dirname(cpath).lower() != base.lower():
            continue   # a grandchild — belongs to its own parent's list
        d = _enrich(child)
        d["subgallery_count"] = (
            db.query(func.count(Gallery.id))
              .filter(Gallery.folder_path.like(f"{cpath}{os.sep}%"))
              .scalar() or 0
        )
        out.append(d)
    out.sort(key=lambda d: (d.get("name") or "").lower())
    return out


@router.get("/{gallery_id}/stats")
def gallery_stats(gallery_id: int, db: Session = Depends(get_db)):
    """Deep stats for one gallery — the gallery-level counterpart to a
    creator's stats modal."""
    d = entity_stats.gallery_stats(db, gallery_id)
    if d is None:
        raise HTTPException(404, "Gallery not found")
    d["crowns"] = crowns_svc.category_awards_for(db, "gallery", gallery_id)
    return d


@router.get("/{gallery_id}/more-like-this")
def more_like_this(gallery_id: int, limit: int = 3, db: Session = Depends(get_db)):
    """Smarter sibling of /similar — rarity-weighted tag matching that always
    returns something. Powers the "More like this" tile after a slideshow."""
    if not db.query(Gallery).filter(Gallery.id == gallery_id).first():
        raise HTTPException(404, "Gallery not found")
    return recommend_svc.more_like_this(db, gallery_id, limit)


@router.get("/{gallery_id}", response_model=GalleryOut)
def get_gallery(gallery_id: int, db: Session = Depends(get_db)):
    g = (
        db.query(Gallery)
          .options(selectinload(Gallery.tags), selectinload(Gallery.creators))
          .filter(Gallery.id == gallery_id)
          .first()
    )
    if not g:
        raise HTTPException(404, "Gallery not found")
    # GET stays idempotent — view tracking handled elsewhere.
    return _enrich(g)


@router.post("/{gallery_id}/set-cover/{image_id}")
def set_gallery_cover(gallery_id: int, image_id: int, db: Session = Depends(get_db)):
    import os as _os
    g = db.query(Gallery).filter(Gallery.id == gallery_id).first()
    if not g:
        raise HTTPException(404, "Gallery not found")
    img = db.query(Image).filter(Image.id == image_id).first()
    if not img:
        raise HTTPException(404, "Image not found")
    if not img.thumb_path:
        raise HTTPException(400, "That file has no thumbnail yet")
    # Photos and videos alike — a video cover uses its poster frame.
    # cover_path marks the cover as hand-picked, so a rescan leaves it alone
    # (the same field curation sets).
    g.cover_thumb = f"/thumbs/{_os.path.basename(img.thumb_path)}"
    g.cover_path  = img.file_path
    db.commit()
    return {"ok": True}


@router.patch("/{gallery_id}", response_model=GalleryOut)
def update_gallery(gallery_id: int, data: GalleryUpdate, db: Session = Depends(get_db)):
    g = db.query(Gallery).filter(Gallery.id == gallery_id).first()
    if not g:
        raise HTTPException(404, "Gallery not found")
    update_data = data.model_dump(exclude_unset=True)
    if "rating" in update_data and update_data["rating"] is None:
        raise HTTPException(400, "Rating must be between 0 and 10")
    char_id_present = "linked_character_id" in update_data
    char_id = update_data.pop("linked_character_id", None)
    period_changed = "period_month" in update_data or "period_year" in update_data or "purchase_value" in update_data
    for field, value in update_data.items():
        setattr(g, field, value)
    if char_id_present:
        g.linked_character_id = char_id
    db.commit()
    db.refresh(g)
    if "rating" in update_data:
        gami.notify_action(db, "gallery_rated", extra={"rating": g.rating})
    # Check completion reward for all assigned creators whenever period/value changes
    if period_changed:
        creator_ids = [c.id for c in g.creators]
        if g.creator_id and g.creator_id not in creator_ids:
            creator_ids.append(g.creator_id)
        for cid in creator_ids:
            gami.check_creator_completion(db, cid)
        db.commit()
    return _enrich(g)


@router.post("/{gallery_id}/rename-folder", response_model=GalleryOut)
def rename_folder_on_disk(gallery_id: int, data: dict, db: Session = Depends(get_db)):
    """
    Rename the gallery's actual folder on disk, then update all image file_paths
    to match. The display name (gallery.name) is only auto-synced when it currently
    matches the old folder name — a custom display name is left untouched.
    """
    new_name = (data.get("folder_name") or "").strip()
    if not new_name or any(c in new_name for c in ('/', '\\', '\x00')) or new_name in ('.', '..'):
        raise HTTPException(400, "Invalid folder name")

    g = db.query(Gallery).filter(Gallery.id == gallery_id).first()
    if not g:
        raise HTTPException(404, "Gallery not found")

    old_path = g.folder_path
    if not old_path or not os.path.isdir(old_path):
        raise HTTPException(400, "Gallery folder not found on disk")

    parent   = os.path.dirname(old_path)
    new_path = os.path.join(parent, new_name)

    if os.path.normpath(new_path) == os.path.normpath(old_path):
        return _enrich(g)   # no-op

    if os.path.exists(new_path):
        raise HTTPException(409, f"A folder named '{new_name}' already exists in the same directory")

    try:
        rename_path(old_path, new_path)
    except Exception as e:
        raise HTTPException(500, f"Could not rename folder: {e}")

    # Update every media path (prefix swap), including sidecar funscripts.
    images = db.query(Image).filter(Image.gallery_id == gallery_id).all()
    for img in images:
        if img.file_path and (img.file_path == old_path or img.file_path.startswith(old_path + os.sep) or img.file_path.startswith(old_path + '/')):
            img.file_path = new_path + img.file_path[len(old_path):]
        if img.funscript_path and (img.funscript_path == old_path or img.funscript_path.startswith(old_path + os.sep) or img.funscript_path.startswith(old_path + '/')):
            img.funscript_path = new_path + img.funscript_path[len(old_path):]
    from services.funscripts import repath_prefix as repath_script_prefix
    repath_script_prefix(db, old_path, new_path)

    # Sync display name only when it matches the old folder basename
    old_folder_name = os.path.basename(old_path)
    if g.name == old_folder_name:
        g.name = new_name

    g.folder_path = new_path
    db.commit()
    db.refresh(g)
    return _enrich(g)


@router.post("/{gallery_id}/extract")
def extract_images(gallery_id: int, data: dict, db: Session = Depends(get_db)):
    """
    Extract a selection of images from this gallery into a new sibling gallery folder.
    Physically moves the files on disk, creates a Gallery record, and re-assigns
    the Image records. Creator associations are copied from the source gallery.
    """
    image_ids      = data.get("image_ids") or []
    new_folder_name = (data.get("new_folder_name") or "").strip()

    # ── Validate inputs ────────────────────────────────────────────────────────
    if not new_folder_name or any(c in new_folder_name for c in ('/', '\\', '\x00')) \
            or new_folder_name in ('.', '..'):
        raise HTTPException(400, "Invalid folder name")
    if not image_ids:
        raise HTTPException(400, "No images selected")

    # ── Source gallery ─────────────────────────────────────────────────────────
    src = db.query(Gallery).options(selectinload(Gallery.creators)).filter(Gallery.id == gallery_id).first()
    if not src:
        raise HTTPException(404, "Source gallery not found")
    if not src.folder_path or src.folder_path.startswith("__manual__") or not os.path.isdir(src.folder_path):
        raise HTTPException(400, "Source gallery has no real folder on disk")

    # ── New folder path (sibling of source) ────────────────────────────────────
    parent   = os.path.dirname(src.folder_path)
    new_path = os.path.join(parent, new_folder_name)

    if os.path.normpath(new_path) == os.path.normpath(src.folder_path):
        raise HTTPException(400, "New folder name matches the source folder")
    if os.path.exists(new_path):
        raise HTTPException(409, f"A folder named '{new_folder_name}' already exists here")

    # ── Fetch images (must all belong to this gallery) ─────────────────────────
    images = db.query(Image).filter(
        Image.id.in_(image_ids),
        Image.gallery_id == gallery_id,
    ).all()
    if not images:
        raise HTTPException(400, "None of the selected images belong to this gallery")

    # ── Create folder on disk ──────────────────────────────────────────────────
    try:
        os.makedirs(new_path)
    except Exception as e:
        raise HTTPException(500, f"Could not create folder: {e}")

    # ── Create new Gallery record ──────────────────────────────────────────────
    new_gallery = Gallery(name=new_folder_name, folder_path=new_path, image_count=0)
    db.add(new_gallery)
    db.flush()   # populate new_gallery.id

    # Copy creator associations from source
    for creator in src.creators:
        db.execute(gallery_creators.insert().values(gallery_id=new_gallery.id, creator_id=creator.id))

    # ── Move files ─────────────────────────────────────────────────────────────
    moved  = 0
    errors = []
    for img in images:
        if not img.file_path or not os.path.exists(img.file_path):
            errors.append(f"Missing: {os.path.basename(img.file_path or '')}")
            continue
        filename  = os.path.basename(img.file_path)
        dest_path = os.path.join(new_path, filename)
        # Resolve filename collision
        if os.path.exists(dest_path):
            base, ext = os.path.splitext(filename)
            n = 1
            while os.path.exists(dest_path):
                dest_path = os.path.join(new_path, f"{base}_{n}{ext}")
                n += 1
        try:
            os.rename(img.file_path, dest_path)
            img.file_path  = dest_path
            img.gallery_id = new_gallery.id
            moved += 1
        except Exception as e:
            errors.append(str(e))

    # ── Update image counts ────────────────────────────────────────────────────
    new_gallery.image_count = moved
    src.image_count         = max(0, (src.image_count or 0) - moved)

    db.commit()
    db.refresh(new_gallery)

    result           = _enrich(new_gallery)
    result["moved"]  = moved
    result["errors"] = errors
    return result


@router.delete("/{gallery_id}")
def delete_gallery(gallery_id: int, delete_files: bool = False, db: Session = Depends(get_db)):
    g = db.query(Gallery).filter(Gallery.id == gallery_id).first()
    if not g:
        raise HTTPException(404, "Gallery not found")

    if delete_files and g.folder_path:
        # Block deletion if any registered gallery lives inside this folder.
        # Escape LIKE wildcards in the path so folder names with % or _ don't cause false matches.
        prefix = g.folder_path.rstrip('/\\') + os.sep
        safe_prefix = prefix.replace('\\', '\\\\').replace('%', '\\%').replace('_', '\\_')
        children = db.query(Gallery).filter(
            Gallery.folder_path.like(safe_prefix + '%', escape='\\'),
            Gallery.id != gallery_id,
        ).all()
        if children:
            raise HTTPException(400, detail={
                "code": "has_children",
                "children": [{"id": c.id, "name": c.name, "path": c.folder_path} for c in children],
            })

    folder_path = g.folder_path
    thumb_paths = [row[0] for row in db.query(Image.thumb_path).filter(Image.gallery_id == gallery_id).all()]
    try:
        delete_gallery_record(db, g)
        db.flush()
    except Exception as e:
        db.rollback()
        raise HTTPException(500, detail={
            "code": "database_delete_failed", "gallery_id": gallery_id,
            "message": str(e),
        }) from e

    if delete_files and folder_path:
        try:
            remove_tree(folder_path)
        except OSError as e:
            db.rollback()
            raise HTTPException(500, detail={
                "code": "disk_delete_failed", "path": folder_path, "message": str(e),
            }) from e
        for thumb_path in thumb_paths:
            try:
                remove_file(thumb_path)
            except OSError:
                pass
    db.commit()
    return {"deleted": gallery_id}


@router.post("/{gallery_id}/cum")
def log_cum(gallery_id: int, db: Session = Depends(get_db)):
    g = db.query(Gallery).filter(Gallery.id == gallery_id).first()
    if not g:
        raise HTTPException(404, "Gallery not found")
    g.cum_count += 1
    activity.record(db, "gallery_cum", gallery_id=g.id)
    from services.foundation_catalog import ensure_foundation_spr_for_source
    foundation_unlock = ensure_foundation_spr_for_source(db, gallery_id=g.id)
    db.commit()
    xp = gami.notify_action(db, "cum_logged")
    return {"cum_count": g.cum_count, "xp": xp, "foundation_unlock": foundation_unlock}


@router.post("/{gallery_id}/rate")
def rate_gallery(gallery_id: int, rating: float, db: Session = Depends(get_db)):
    """Set a 0–10 star rating on a gallery and award XP."""
    g = db.query(Gallery).filter(Gallery.id == gallery_id).first()
    if not g:
        raise HTTPException(404, "Gallery not found")
    if not (0 <= rating <= 10):
        raise HTTPException(400, "Rating must be between 0 and 10")
    from datetime import datetime
    g.rating = rating
    g.rated_at = datetime.utcnow()
    db.commit()
    xp = gami.notify_action(db, "gallery_rated", extra={"rating": rating})
    return {"rating": g.rating, "xp": xp}


def _natural_key(s: str):
    """Key for natural (human) sort: splits on numeric runs so F2 < F10."""
    return [int(c) if c.isdigit() else c.lower() for c in re.split(r'(\d+)', s or '')]


@router.post("/bulk-images")
def bulk_gallery_images(body: dict, db: Session = Depends(get_db)):
    """Images for many galleries in one round trip.

    Queueing galleries into the multi-panel viewer used to fire one request per
    gallery, so adding a few hundred meant a few hundred sequential HTTP calls.
    Returns {gallery_id: [images]} in the same shape the per-gallery endpoint
    uses, so callers can swap without touching how they read the result.
    """
    gallery_ids = [int(g) for g in (body.get("gallery_ids") or []) if g]
    if not gallery_ids:
        return {}

    rows = (
        db.query(Image)
          .options(selectinload(Image.tags))
          .filter(Image.gallery_id.in_(gallery_ids))
          .order_by(Image.gallery_id, Image.sort_order, Image.id)
          .all()
    )
    out = {str(gid): [] for gid in gallery_ids}
    for img in rows:
        out.setdefault(str(img.gallery_id), []).append({
            "id": img.id, "filename": img.filename, "gallery_id": img.gallery_id,
            "is_video": bool(img.is_video), "funscript_path": img.funscript_path,
            "duration": img.duration, "thumb_path": img.thumb_path,
            "cum_count": img.cum_count or 0, "edge_count": img.edge_count or 0,
            "view_count": img.view_count or 0, "rating": img.rating or 0,
            "is_favorite": bool(img.is_favorite),
        })
    return out


@router.get("/{gallery_id}/picker-media")
def gallery_picker_media(gallery_id: int, response: Response, search: str = '',
                         skip: int = Query(0, ge=0), limit: int = Query(96, ge=1, le=200),
                         db: Session = Depends(get_db)):
    from services.playlist_media import gallery_media_page
    try:
        images, total = gallery_media_page(db, gallery_id, search=search, skip=skip, limit=limit)
    except LookupError as error:
        raise HTTPException(404, str(error))
    response.headers['X-Total-Count'] = str(total)
    return [_enrich_image(image) for image in images]


@router.get("/{gallery_id}/images")
def gallery_images(
    gallery_id: int,
    sort_by: Optional[str] = Query(None),
    _seed: float = 0,  # stable shuffle seed for sort_by=random (see list_galleries)
    db: Session = Depends(get_db)
):
    gallery = db.query(Gallery).filter(Gallery.id == gallery_id).first()
    if not gallery:
        raise HTTPException(404, "Gallery not found")

    q = db.query(Image).options(
        selectinload(Image.tags),
        selectinload(Image.gallery).selectinload(Gallery.creators),
        selectinload(Image.image_creators),
    )

    if gallery.is_mix:
        # Mix galleries: images are stored in mix_images join table, not by gallery_id
        mix_rows = db.execute(
            mix_images.select()
            .where(mix_images.c.gallery_id == gallery_id)
            .order_by(mix_images.c.sort_order)
        ).fetchall()
        ids_in_order = [row.image_id for row in mix_rows]
        if not ids_in_order:
            return []
        # Preserve sort_order for default; allow overrides for other sort modes
        if sort_by and sort_by != "sort_order":
            q = q.filter(Image.id.in_(ids_in_order))
        else:
            # Preserve the original mix order using CASE ... WHEN
            from sqlalchemy import case
            order_map = case(
                {img_id: idx for idx, img_id in enumerate(ids_in_order)},
                value=Image.id,
            )
            q = q.filter(Image.id.in_(ids_in_order)).order_by(order_map)
            images = q.all()
            return [_enrich_image(img) for img in images]
    else:
        q = q.filter(Image.gallery_id == gallery_id)

    if sort_by == "random":
        # Seeded so rating or favouriting a file (which refetches) keeps the order.
        if _seed:
            _s = (int(abs(float(_seed)) * 1_000_000) % 99991) + 1
            _b = (Image.id * _s + 54321) % 100003
            q = q.order_by((_b * _b) % 100003, Image.id)
        else:
            q = q.order_by(func.random())
    elif sort_by == "date_added":
        q = q.order_by(Image.created_at.desc(), Image.id.desc())
    elif sort_by == "date_modified":
        q = q.order_by(nullslast(Image.file_modified_at.desc()), Image.id.desc())
    elif sort_by == "view_count":
        q = q.order_by(Image.view_count.desc(), Image.id.desc())
    elif sort_by == "cum_count":
        q = q.order_by(Image.cum_count.desc(), Image.id.desc())
    elif sort_by == "rating":
        q = q.order_by(Image.rating.desc(), Image.id.desc())
    elif sort_by == "file_size":
        q = q.order_by(Image.file_size.desc(), Image.id.desc())
    elif sort_by == "filename":
        # Natural sort in Python — for galleries scanned before this fix
        images = q.all()
        images.sort(key=lambda img: _natural_key(img.filename))
        return [_enrich_image(img) for img in images]
    else:
        q = q.order_by(Image.sort_order.asc(), Image.id.asc())

    images = q.all()
    return [_enrich_image(img) for img in images]


def _enrich_image(img: Image) -> dict:
    d = {c.name: getattr(img, c.name) for c in img.__table__.columns}
    d["tags"] = [{"id": t.id, "name": t.name, "category": t.category, "source": t.source, "color": t.color, "use_count": t.use_count} for t in img.tags]
    creators = []
    if img.gallery:
        creators = [{"id": c.id, "name": c.name, "creator_type": c.creator_type} for c in img.gallery.creators]
    file_creators = getattr(img, "image_creators", []) or []
    gallery_ids = {c["id"] for c in creators}
    creators.extend(
        {"id": c.id, "name": c.name, "creator_type": c.creator_type}
        for c in file_creators
        if c.id not in gallery_ids
    )
    d["creators"] = creators
    d["has_image_creators"] = bool(file_creators)
    d["file_creator_ids"] = [c.id for c in file_creators]
    d["gallery_name"] = img.gallery.name if img.gallery else None
    return d


# ── Creator assignment ─────────────────────────────────────────────────────────

@router.post("/{gallery_id}/creators/{creator_id}")
def add_creator(gallery_id: int, creator_id: int, db: Session = Depends(get_db)):
    g = db.query(Gallery).filter(Gallery.id == gallery_id).first()
    if not g:
        raise HTTPException(404, "Gallery not found")
    c = db.query(Creator).filter(Creator.id == creator_id).first()
    if not c:
        raise HTTPException(404, "Creator not found")
    if c not in g.creators:
        g.creators.append(c)
        g.is_tagged = True
        # Keep legacy creator_id in sync with the first assigned creator
        if g.creator_id is None:
            g.creator_id = creator_id
        db.flush()
        assign_if_missing(db, creator_id)
        db.commit()
        image_count = max(1, g.image_count or 0)
        gami.notify_action(db, "gallery_assigned", override_amount=image_count)
    return _enrich(g)


@router.delete("/{gallery_id}/creators/{creator_id}")
def remove_creator(gallery_id: int, creator_id: int, db: Session = Depends(get_db)):
    g = db.query(Gallery).filter(Gallery.id == gallery_id).first()
    if not g:
        raise HTTPException(404, "Gallery not found")
    c = db.query(Creator).filter(Creator.id == creator_id).first()
    if c and c in g.creators:
        g.creators.remove(c)
        # If no creators left, mark untagged and clear legacy FK
        if not g.creators:
            g.is_tagged = False
            g.creator_id = None
        elif g.creator_id == creator_id:
            g.creator_id = g.creators[0].id
        db.commit()
    return _enrich(g)


@router.post("/bulk-tags")
def bulk_add_tags(body: dict, db: Session = Depends(get_db)):
    """Add one or more gallery-level tags to every selected gallery."""
    gallery_ids = [int(g) for g in (body.get("gallery_ids") or []) if g]
    tag_names = []
    seen = set()
    for raw_name in (body.get("tags") or []):
        name = str(raw_name or "").strip().lower()
        if name and name not in seen:
            seen.add(name)
            tag_names.append(name)

    if not gallery_ids or not tag_names:
        return {"updated": 0, "added": 0, "tags": []}

    galleries = db.query(Gallery).filter(Gallery.id.in_(gallery_ids)).all()
    tag_by_name = {}
    for name in tag_names:
        tag = db.query(Tag).filter(Tag.name == name).first()
        if not tag:
            tag = Tag(name=name, source=TagSource.manual)
            db.add(tag)
            db.flush()
        tag_by_name[name] = tag

    updated = added = 0
    for gallery in galleries:
        gallery_added = 0
        existing = {tag.name for tag in (gallery.tags or [])}
        for name, tag in tag_by_name.items():
            if name in existing:
                continue
            gallery.tags.append(tag)
            tag.use_count = (tag.use_count or 0) + 1
            added += 1
            gallery_added += 1
        if gallery_added:
            gallery.is_tagged = True
            updated += 1

    db.commit()
    return {"updated": updated, "added": added, "tags": tag_names}


@router.post("/bulk-clear-creators")
def bulk_clear_creators(body: dict, db: Session = Depends(get_db)):
    """Strip every creator assignment from the given galleries.

    Removing one known creator at a time already worked, but there was no way to
    say "whoever is on these, take them all off" without visiting each creator
    in turn. Done as one request rather than a per-gallery loop.
    """
    gallery_ids = [int(g) for g in (body.get("gallery_ids") or []) if g]
    if not gallery_ids:
        return {"updated": 0, "removed_links": 0}

    galleries = db.query(Gallery).filter(Gallery.id.in_(gallery_ids)).all()
    updated = removed = 0
    for g in galleries:
        if not g.creators and g.creator_id is None:
            continue
        removed += len(g.creators)
        g.creators.clear()
        # Mirrors single-creator removal: no creators left means untagged, and
        # the legacy FK has to be cleared too or the gallery still looks owned.
        g.is_tagged  = False
        g.creator_id = None
        updated += 1
    db.commit()
    return {"updated": updated, "removed_links": removed}


@router.post("/bulk-assign")
def bulk_assign(
    body: dict,
    db: Session = Depends(get_db),
):
    """Assign one creator to multiple galleries at once."""
    gallery_ids = body.get("gallery_ids", [])
    creator_id  = body.get("creator_id")
    if not creator_id:
        raise HTTPException(400, "creator_id required")
    c = db.query(Creator).filter(Creator.id == creator_id).first()
    if not c:
        raise HTTPException(404, "Creator not found")

    updated = 0
    total_images = 0
    for gid in gallery_ids:
        g = db.query(Gallery).filter(Gallery.id == gid).first()
        if g and c not in g.creators:
            g.creators.append(c)
            g.is_tagged = True
            if g.creator_id is None:
                g.creator_id = creator_id
            total_images += max(1, g.image_count or 0)
            updated += 1
    db.commit()
    if updated > 0:
        assign_if_missing(db, creator_id)
        gami.notify_action(db, "gallery_assigned", override_amount=total_images)
        db.commit()
    return {"updated": updated}


# ── Gallery merge ──────────────────────────────────────────────────────────────

from pydantic import BaseModel as _BaseModel

class MergeRequest(_BaseModel):
    source_id: int
    move_files: bool = True
    collision_strategy: str = "rename"   # "replace" | "rename" | "skip"


@router.post("/pick-folder")
def pick_folder():
    """Open a native Windows folder-picker dialog and return the chosen path."""
    import subprocess
    # Same pattern as scanner.browse_folder: own the dialog with a hidden
    # TopMost form so Windows places it above other windows (including Vault).
    # Without an owner, ShowDialog() has no HWND and the picker is created
    # behind every already-open window. -STA is required so WinForms does not
    # deadlock when launched from a uvicorn worker / frozen exe.
    ps_script = (
        "Add-Type -AssemblyName System.Windows.Forms;"
        "$d = New-Object System.Windows.Forms.FolderBrowserDialog;"
        "$d.Description = 'Choose export folder';"
        "$d.ShowNewFolderButton = $true;"
        "$w = New-Object System.Windows.Forms.Form;"
        "$w.TopMost = $true;"
        "$w.ShowInTaskbar = $false;"
        "$w.Show();"
        "$w.Activate();"
        "$r = $d.ShowDialog($w);"
        "$w.Dispose();"
        "if ($r -eq 'OK') { $d.SelectedPath } else { '' }"
    )
    try:
        result = subprocess.run(
            ["powershell", "-STA", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", ps_script],
            capture_output=True, text=True, timeout=120,
            creationflags=0x08000000,  # CREATE_NO_WINDOW — suppress console flash
        )
        folder = result.stdout.strip()
    except subprocess.TimeoutExpired:
        raise HTTPException(500, "Folder picker timed out")
    except Exception as e:
        raise HTTPException(500, f"Could not open folder picker: {e}")
    if not folder:
        raise HTTPException(400, "No folder selected")
    return {"path": folder}


@router.post("/export-zip")
def export_zip(data: dict, db: Session = Depends(get_db)):
    """Zip the files from one or more galleries into a single archive."""
    import zipfile
    import re as _re
    from datetime import datetime
    from models import mix_images as _mix_images

    gallery_ids = [int(x) for x in (data.get("gallery_ids") or []) if x]
    output_path = (data.get("output_path") or "").strip()

    if not gallery_ids:
        raise HTTPException(400, "No galleries selected")
    if not output_path or not os.path.isdir(output_path):
        raise HTTPException(400, "Invalid output path")

    galleries = db.query(Gallery).filter(Gallery.id.in_(gallery_ids)).all()
    if not galleries:
        raise HTTPException(404, "No galleries found")

    def _safe(name: str) -> str:
        return _re.sub(r'[<>:"/\\|?*\x00-\x1f]', '_', name).strip('. ') or 'Gallery'

    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    zip_name = (
        f"{_safe(galleries[0].name)}_{timestamp}.zip"
        if len(galleries) == 1
        else f"Vault_Export_{timestamp}.zip"
    )
    zip_path = os.path.join(output_path, zip_name)

    file_count = 0
    errors = []
    used_folders: dict = {}

    with zipfile.ZipFile(zip_path, 'w', zipfile.ZIP_STORED) as zf:
        for gallery in galleries:
            base = _safe(gallery.name)
            if base in used_folders:
                used_folders[base] += 1
                folder_name = f"{base}_{used_folders[base]}"
            else:
                used_folders[base] = 0
                folder_name = base

            if gallery.is_mix:
                rows = db.execute(
                    _mix_images.select().where(_mix_images.c.gallery_id == gallery.id)
                ).fetchall()
                img_ids = [r.image_id for r in rows]
                images = db.query(Image).filter(Image.id.in_(img_ids)).all() if img_ids else []
            else:
                images = db.query(Image).filter(Image.gallery_id == gallery.id).all()

            for img in images:
                if img.file_path and os.path.exists(img.file_path):
                    arcname = os.path.join(folder_name, os.path.basename(img.file_path))
                    try:
                        zf.write(img.file_path, arcname)
                        file_count += 1
                    except Exception as exc:
                        errors.append(str(exc))
                else:
                    errors.append(os.path.basename(img.file_path or '(missing)'))

    # Open the output folder in Explorer
    try:
        os.startfile(output_path)
    except Exception:
        pass

    return {"zip_path": zip_path, "zip_name": zip_name, "file_count": file_count, "errors": errors}


@router.post("/{target_id}/merge")
def merge_gallery(target_id: int, req: MergeRequest, db: Session = Depends(get_db)):
    try:
        return merge_gallery_records(
            db,
            req.source_id,
            target_id,
            move_files=req.move_files,
            collision_strategy=req.collision_strategy,
        )
    except GalleryMergeError as exc:
        raise HTTPException(400, str(exc)) from exc
