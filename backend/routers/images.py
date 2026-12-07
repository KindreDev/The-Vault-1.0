import os
import subprocess
import re
import mimetypes
import asyncio
import hashlib
import threading
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException, Query, Body, Request, Response
from fastapi.responses import FileResponse, StreamingResponse
from sqlalchemy.orm import Session, selectinload
from sqlalchemy import func, nullslast, select, or_, and_
from typing import Optional, List, Literal

from database import get_db, _read_config, DATA_DIR
from models import Image, Gallery, Tag, image_tags, TagSource, gallery_creators, mix_images, Creator, image_creators, Funscript
from schemas import ImageOut, ImageUpdate, CumCountUpdate, EdgeLogIn
import services.gamification as gami
from services import activity
from services import funscripts as funscript_service
from services import dedup as dedup_svc
from services import edges as edges_svc
from services import entity_stats
from services import crowns as crowns_svc
from services.file_ops import remove_file
from services.gallery_deletion import detach_image_references
from services.tag_filters import apply_image_tag_filters
from services.video_playback import VideoPlaybackError, ensure_browser_playback
from services.video_stream import read_video_chunk
from services.video_metadata import video_metadata

_VIDEO_PREVIEW_LOCK = threading.Lock()

router = APIRouter()


def _enrich_images(images: list, db: Session) -> list[dict]:
    """Enrich a page of images with a fixed number of queries.

    Tag confidence and file-level creators are loaded for the whole page at
    once instead of two or three queries per image.
    """
    ids = [img.id for img in images]
    if not ids:
        return []
    conf: dict = {}
    for image_id, tag_id, confidence, model in db.execute(
        select(image_tags.c.image_id, image_tags.c.tag_id, image_tags.c.confidence, image_tags.c.tagger_model)
        .where(image_tags.c.image_id.in_(ids))
    ):
        conf.setdefault(image_id, {})[tag_id] = (confidence, model)
    files: dict = {}
    for image_id, creator_id in db.execute(
        select(image_creators.c.image_id, image_creators.c.creator_id)
        .where(image_creators.c.image_id.in_(ids))
    ):
        files.setdefault(image_id, []).append(creator_id)
    wanted = {cid for cids in files.values() for cid in cids}
    creators = {
        c.id: {"id": c.id, "name": c.name, "creator_type": c.creator_type}
        for c in db.query(Creator).filter(Creator.id.in_(wanted)).all()
    } if wanted else {}
    prefetch = {"conf": conf, "files": files, "creators": creators}
    return [_enrich_image(img, db, prefetch) for img in images]


def _enrich_image(img: Image, db: Session, prefetch: Optional[dict] = None) -> dict:
    d = {c.name: getattr(img, c.name) for c in img.__table__.columns}

    # Fetch confidence + tagger_model from the junction table in one query
    if prefetch is not None:
        conf_map = prefetch["conf"].get(img.id, {})
    else:
        conf_rows = db.execute(
            select(image_tags.c.tag_id, image_tags.c.confidence, image_tags.c.tagger_model)
            .where(image_tags.c.image_id == img.id)
        ).fetchall()
        conf_map = {row.tag_id: (row.confidence, row.tagger_model) for row in conf_rows}

    d["tags"] = [
        {
            "id": t.id, "name": t.name, "category": t.category,
            "source": t.source, "color": t.color, "use_count": t.use_count,
            "confidence":   conf_map.get(t.id, (None, None))[0],
            "tagger_model": conf_map.get(t.id, (None, None))[1],
        }
        for t in img.tags
    ]

    # Creator resolution: file-level assignments are ADDITIVE on top of gallery-level.
    # Gallery creators always show; file-level creators are merged in on top (deduped by ID).
    if prefetch is not None:
        file_creator_ids = list(prefetch["files"].get(img.id, []))
    else:
        file_creator_ids = [r.creator_id for r in db.execute(
            select(image_creators.c.creator_id).where(image_creators.c.image_id == img.id)
        ).fetchall()]

    gallery_creators_list = [
        {"id": c.id, "name": c.name, "creator_type": c.creator_type}
        for c in (img.gallery.creators if img.gallery else [])
    ]

    if file_creator_ids:
        if prefetch is not None:
            file_creator_map = {cid: prefetch["creators"][cid] for cid in file_creator_ids if cid in prefetch["creators"]}
        else:
            file_creator_objs = db.query(Creator).filter(Creator.id.in_(file_creator_ids)).all()
            file_creator_map = {c.id: {"id": c.id, "name": c.name, "creator_type": c.creator_type} for c in file_creator_objs}
        gallery_ids = {c["id"] for c in gallery_creators_list}
        # Gallery creators first, then any file-only creators not already in the list
        merged = gallery_creators_list + [file_creator_map[fid] for fid in file_creator_ids if fid not in gallery_ids and fid in file_creator_map]
        d["creators"] = merged
        d["has_image_creators"] = True
        d["file_creator_ids"] = file_creator_ids
    else:
        d["creators"] = gallery_creators_list
        d["has_image_creators"] = False
        d["file_creator_ids"] = []

    d["gallery_name"] = img.gallery.name if img.gallery else None
    # Period lives on the gallery; the list's Timeline view groups by it.
    d["period_year"] = img.gallery.period_year if img.gallery else None
    d["period_month"] = img.gallery.period_month if img.gallery else None
    return d


def _natural_key(s: str):
    """Key for natural (human) sort: splits on numeric runs so F2 < F10."""
    return [int(c) if c.isdigit() else c.lower() for c in re.split(r'(\d+)', s or '')]


def _apply_image_filters(
    q,
    db: Session,
    *,
    search: Optional[str] = None,
    tag: Optional[str] = None,
    tags: Optional[str] = None,
    tag_ids: Optional[str] = None,
    tag_mode: Literal["all", "any"] = "all",
    exclude_tags: Optional[str] = None,
    exclude_tag_ids: Optional[str] = None,
    exclude_mode: Literal["all", "any"] = "any",
    creator_id: Optional[int] = None,
    creator_type: Optional[str] = None,
    series: Optional[str] = None,
    gallery_id: Optional[int] = None,
    is_video: Optional[bool] = None,
    favorite: Optional[bool] = None,
    has_funscript: Optional[bool] = None,
    period: Optional[str] = None,
    unassigned: Optional[bool] = None,
):
    """Apply the standard image-list filters to a query.

    Shared by the image list endpoint and the image periods endpoint so the
    period dropdown reflects exactly the same filter context as the grid.
    `period` is optional — the periods endpoint omits it so it can show every
    period available under the *other* active filters. Period lives on Gallery,
    so it is applied as a subquery over Image.gallery_id to stay agnostic of
    whatever joins the other filters introduced.
    """
    if search:
        q = q.filter(Image.filename.ilike(f"%{search}%"))
    q = apply_image_tag_filters(
        q,
        include_raw=tags or tag,
        include_ids_raw=tag_ids,
        include_mode=tag_mode,
        exclude_raw=exclude_tags,
        exclude_ids_raw=exclude_tag_ids,
        exclude_mode=exclude_mode,
    )
    if creator_id or creator_type or series:
        if creator_id:
            # Dual-path: images directly assigned to creator (file-level) OR gallery-assigned.
            # Additive model — both paths contribute; OR deduplicates naturally.
            directly_assigned = (
                select(image_creators.c.image_id)
                .where(image_creators.c.creator_id == creator_id)
                .scalar_subquery()
            )
            gallery_assigned = (
                select(Image.id)
                .join(Gallery, Gallery.id == Image.gallery_id)
                .join(gallery_creators, gallery_creators.c.gallery_id == Gallery.id)
                .where(gallery_creators.c.creator_id == creator_id)
                .scalar_subquery()
            )
            q = q.filter(
                or_(
                    Image.id.in_(directly_assigned),
                    Image.id.in_(gallery_assigned),
                )
            )
        elif creator_type or series:
            # No specific creator_id — files of any matching creator, through
            # her galleries or a file-level link (same two paths as above).
            matching = select(Creator.id)
            if creator_type:
                matching = matching.where(Creator.creator_type == creator_type)
            if series:
                matching = matching.where(Creator.series.ilike(f"%{series}%"))
            q = q.filter(or_(
                Image.id.in_(select(image_creators.c.image_id)
                             .where(image_creators.c.creator_id.in_(matching))),
                Image.gallery_id.in_(select(gallery_creators.c.gallery_id)
                                     .where(gallery_creators.c.creator_id.in_(matching))),
            ))
    if gallery_id:
        gallery = db.query(Gallery).filter(Gallery.id == gallery_id).first()
        if gallery and gallery.is_mix:
            mix_image_ids = db.execute(
                mix_images.select().where(mix_images.c.gallery_id == gallery_id)
                .order_by(mix_images.c.sort_order)
            ).fetchall()
            ids = [row.image_id for row in mix_image_ids]
            q = q.filter(Image.id.in_(ids))
        else:
            q = q.filter(Image.gallery_id == gallery_id)
    if is_video is not None:
        q = q.filter(Image.is_video == is_video)
    if favorite is not None:
        q = q.filter(Image.is_favorite == favorite)
    # Scripted-only: a funscript is detected by filename match at scan time, so
    # the path being set is the same thing as "this video has a script".
    if has_funscript:
        q = q.filter(Image.funscript_path.isnot(None), Image.funscript_path != "")
    # Unassigned: no creator on the file itself and none on its gallery, so the
    # file shows no creator anywhere.
    if unassigned:
        q = q.filter(
            ~Image.id.in_(select(image_creators.c.image_id)),
            ~Image.gallery_id.in_(select(gallery_creators.c.gallery_id)),
        )
    # Period lives on Gallery — match via the image's gallery (subquery keeps this
    # independent of any join the filters above may or may not have added).
    if period:
        parts = period.split('-')
        if parts[0].isdigit():
            gp = select(Gallery.id).where(Gallery.period_year == int(parts[0]))
            if len(parts) > 1 and parts[1].isdigit():
                gp = gp.where(Gallery.period_month == int(parts[1]))
            q = q.filter(Image.gallery_id.in_(gp))
    return q


@router.get("/", response_model=List[ImageOut])
def list_images(
    response: Response,
    db: Session = Depends(get_db),
    search: Optional[str] = None,
    tag: Optional[str] = None,
    creator_id: Optional[int] = None,
    creator_type: Optional[str] = None,  # cosplayer | ethot | artist | character | actress | custom
    series: Optional[str] = None,  # franchise / series filter (partial match)
    gallery_id: Optional[int] = None,
    is_video: Optional[bool] = None,
    favorite: Optional[bool] = None,
    has_funscript: Optional[bool] = None,   # only videos that have a funscript
    unassigned: Optional[bool] = None,      # only files with no creator, own or gallery
    period: Optional[str] = None,  # "YYYY" or "YYYY-MM" — filter by the gallery's collection period
    sort_by: Optional[str] = "date_added",  # date_added | date_modified | filename | rating | view_count | cum_count | edge_count | period | last_viewed | view_seconds | duration | file_size | resolution | random
    sort_dir: Optional[str] = None,  # asc | desc — defaults depend on sort_by
    _seed: float = 0,  # stable shuffle seed for sort_by=random. float, because the
                       # client seeds with Math.random(); scaled to an int below.
    tags: Optional[str] = None,  # legacy/name-based include tags; tag_mode controls all/any
    tag_ids: Optional[str] = None,
    tag_mode: Literal["all", "any"] = "all",
    exclude_tags: Optional[str] = None,
    exclude_tag_ids: Optional[str] = None,
    exclude_mode: Literal["all", "any"] = "any",
    skip: int = 0,
    limit: int = 200,
):
    q = db.query(Image).options(
        selectinload(Image.tags),
        selectinload(Image.gallery).selectinload(Gallery.creators),
    )
    q = _apply_image_filters(
        q, db,
        search=search, tag=tag, tags=tags, tag_ids=tag_ids, tag_mode=tag_mode,
        exclude_tags=exclude_tags, exclude_tag_ids=exclude_tag_ids,
        exclude_mode=exclude_mode, creator_id=creator_id,
        creator_type=creator_type, series=series, gallery_id=gallery_id,
        is_video=is_video, favorite=favorite, has_funscript=has_funscript,
        period=period, unassigned=unassigned,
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

    if sort_by == "rating":
        q = q.order_by(Image.rating.asc() if (use_asc if use_asc is not None else False) else Image.rating.desc())
    elif sort_by == "cum_count":
        q = q.order_by(Image.cum_count.asc() if (use_asc if use_asc is not None else False) else Image.cum_count.desc())
    elif sort_by == "file_size":
        q = q.order_by(Image.file_size.asc() if (use_asc if use_asc is not None else False) else Image.file_size.desc())
    elif sort_by == "duration":
        asc = (use_asc if use_asc is not None else False)
        q = q.order_by(nullslast(Image.duration.asc() if asc else Image.duration.desc()))
    elif sort_by in ("view_count", "edge_count", "view_seconds"):
        col = getattr(Image, sort_by)
        q = q.order_by(col.asc() if (use_asc if use_asc is not None else False) else col.desc())
    elif sort_by == "last_viewed":
        asc = (use_asc if use_asc is not None else False)
        q = q.order_by(nullslast(Image.last_viewed_at.asc() if asc else Image.last_viewed_at.desc()))
    elif sort_by == "resolution":
        asc = (use_asc if use_asc is not None else False)
        pixels = Image.width * Image.height
        q = q.order_by(nullslast(pixels.asc() if asc else pixels.desc()))
    elif sort_by == "period":
        # Period lives on the gallery. Correlated subqueries avoid clashing with
        # a Gallery join the filters may already have added; undated files sink.
        year = select(Gallery.period_year).where(Gallery.id == Image.gallery_id).scalar_subquery()
        month = select(Gallery.period_month).where(Gallery.id == Image.gallery_id).scalar_subquery()
        asc = (use_asc if use_asc is not None else False)
        q = q.order_by(year.is_(None), year.asc() if asc else year.desc(), month.asc() if asc else month.desc())
    elif sort_by == "date_modified":
        asc = (use_asc if use_asc is not None else False)
        q = q.order_by(nullslast(Image.file_modified_at.asc() if asc else Image.file_modified_at.desc()))
    elif sort_by == "random":
        # A seeded shuffle keeps the order stable across refetches. Without it,
        # any refetch (favouriting, rating, paging) re-rolls func.random() and
        # the whole list jumps around under the user.
        if _seed:
            # Non-linear mix. A plain (id * seed) % prime stays monotonic while the
            # product is below the prime, so low ids came out in plain id order.
            # Offsetting into a high range and squaring makes it wrap and scatter.
            _s = (int(abs(float(_seed)) * 1_000_000) % 99991) + 1
            _b = (Image.id * _s + 54321) % 100003
            q = q.order_by((_b * _b) % 100003, Image.id)
        else:
            q = q.order_by(func.random())
    elif sort_by == "filename":
        asc = (use_asc if use_asc is not None else True)
        # Order in SQL so every page continues where the previous one ended;
        # the natural sort below then fixes digit runs (2 before 10) per page.
        name = func.lower(Image.filename)
        images = q.order_by(name.asc() if asc else name.desc(), Image.id).offset(skip).limit(limit).all()
        images.sort(key=lambda img: _natural_key(img.filename), reverse=not asc)
        return _enrich_images(images, db)
    else:  # date_added
        q = q.order_by(Image.created_at.asc() if (use_asc if use_asc is not None else False) else Image.created_at.desc())
    images = q.order_by(Image.id.desc()).offset(skip).limit(limit).all()
    return _enrich_images(images, db)


@router.get("/periods")
def list_image_periods(
    db: Session = Depends(get_db),
    search: Optional[str] = None,
    tag: Optional[str] = None,
    tags: Optional[str] = None,
    tag_ids: Optional[str] = None,
    tag_mode: Literal["all", "any"] = "all",
    exclude_tags: Optional[str] = None,
    exclude_tag_ids: Optional[str] = None,
    exclude_mode: Literal["all", "any"] = "any",
    creator_id: Optional[int] = None,
    creator_type: Optional[str] = None,
    series: Optional[str] = None,
    gallery_id: Optional[int] = None,
    is_video: Optional[bool] = None,
    favorite: Optional[bool] = None,
    has_funscript: Optional[bool] = None,
    unassigned: Optional[bool] = None,
):
    """Distinct collection periods (from each image's gallery) for the filter
    dropdown in the Image/Video view, newest first. Respects the same filters as
    the image list so the dropdown only offers periods present in the currently
    filtered set. `period` is deliberately not a parameter — we always show every
    period available under the *other* filters."""
    from datetime import datetime
    # Count matching images per gallery first, then add those counts up per
    # period: every image belongs to exactly one gallery, so the totals equal a
    # distinct count, without materialising hundreds of thousands of ids.
    per_gallery = _apply_image_filters(
        db.query(Image.gallery_id.label("gallery_id"), func.count(Image.id.distinct()).label("n")), db,
        search=search, tag=tag, tags=tags, tag_ids=tag_ids, tag_mode=tag_mode,
        exclude_tags=exclude_tags, exclude_tag_ids=exclude_tag_ids,
        exclude_mode=exclude_mode, creator_id=creator_id,
        creator_type=creator_type, series=series, gallery_id=gallery_id,
        is_video=is_video, favorite=favorite, has_funscript=has_funscript,
        unassigned=unassigned,
    ).group_by(Image.gallery_id).subquery()
    rows = (
        db.query(Gallery.period_year, Gallery.period_month, func.sum(per_gallery.c.n))
        .join(per_gallery, per_gallery.c.gallery_id == Gallery.id)
        .filter(Gallery.period_year.isnot(None))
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


@router.get("/{image_id}", response_model=ImageOut)
def get_image(image_id: int, db: Session = Depends(get_db)):
    img = db.query(Image).options(
        selectinload(Image.tags),
        selectinload(Image.gallery).selectinload(Gallery.creators),
    ).filter(Image.id == image_id).first()
    if not img:
        raise HTTPException(404, "Image not found")
    # View counting is done explicitly via POST /{id}/view — GET stays idempotent.
    return _enrich_image(img, db)


@router.get("/{image_id}/video-metadata")
def get_video_metadata(image_id: int, db: Session = Depends(get_db)):
    image = db.get(Image, image_id)
    if not image:
        raise HTTPException(404, 'File not found')
    if not image.is_video:
        raise HTTPException(400, 'This file is not a video')
    try:
        return video_metadata(image.file_path, inspect_motion=True)
    except FileNotFoundError:
        raise HTTPException(404, 'Original video is unavailable')
    except (OSError, RuntimeError, ValueError, subprocess.TimeoutExpired) as exc:
        raise HTTPException(503, str(exc) if isinstance(exc, RuntimeError) else 'Could not read video information')


@router.post("/{image_id}/view")
def track_view(image_id: int, db: Session = Depends(get_db)):
    img = db.query(Image).filter(Image.id == image_id).first()
    if not img:
        raise HTTPException(404, "Image not found")
    img.view_count += 1
    img.last_viewed_at = datetime.now(timezone.utc)
    activity.record(db, "view", image_id=img.id)
    db.commit()
    return {"view_count": img.view_count}


@router.post("/{image_id}/duration")
def track_duration(image_id: int, data: dict = Body(default={}), db: Session = Depends(get_db)):
    """Log seconds spent viewing an image — called when the viewer closes or advances."""
    img = db.query(Image).filter(Image.id == image_id).first()
    if not img:
        raise HTTPException(404, "Image not found")
    secs = int(data.get("seconds", 0))
    if secs > 0:
        capped = min(secs, 3600)  # cap single session at 1h
        img.view_seconds = (img.view_seconds or 0) + capped
        activity.record(db, "seconds", image_id=img.id, amount=capped)
        db.commit()
    return {"view_seconds": img.view_seconds}


@router.patch("/{image_id}", response_model=ImageOut)
def update_image(image_id: int, data: ImageUpdate, db: Session = Depends(get_db)):
    img = db.query(Image).filter(Image.id == image_id).first()
    if not img:
        raise HTTPException(404, "Image not found")
    xp_event = None
    if data.rating is not None:
        img.rating = data.rating
        img.rated_at = datetime.utcnow()
        xp_event = gami.notify_action(db, "image_rated")
    if data.notes is not None:
        img.notes = data.notes
    if data.is_favorite is not None:
        img.is_favorite = data.is_favorite
    if data.gallery_id is not None and data.gallery_id != img.gallery_id:
        # Reparenting a file by id alone used to be allowed here, and it was a
        # trap: the row moved but the file never left its folder, so the next
        # scan pruned the row (the file vanished from the app) and the scan
        # after that re-imported it into its original gallery with its rating,
        # cum count, views, favourite and tags all reset to zero. Moving a file
        # means moving it on disk — services/relocate.py does that.
        raise HTTPException(
            400,
            "Use /api/relocate/images to move a file — changing its gallery "
            "without moving the file loses the file's history on the next scan."
        )
    db.commit()
    db.refresh(img)
    result = _enrich_image(img, db)
    if xp_event:
        result["xp"] = xp_event
    return result



@router.post("/{image_id}/cum")
def log_cum(image_id: int, data: CumCountUpdate, db: Session = Depends(get_db)):
    img = db.query(Image).filter(Image.id == image_id).first()
    if not img:
        raise HTTPException(404, "Image not found")
    img.cum_count += 1
    activity.record(db, "cum", image_id=img.id)
    from services.bond_cards import sync_bond_card_for_image
    sync_bond_card_for_image(db, img, live_event=True)
    from services.foundation_catalog import ensure_foundation_spr_for_source
    foundation_unlock = ensure_foundation_spr_for_source(db, image_id=img.id)
    # Also bump gallery count
    if img.gallery_id:
        gallery = db.query(Gallery).filter(Gallery.id == img.gallery_id).first()
        if gallery:
            gallery.cum_count += 1
            activity.record(db, "gallery_cum", gallery_id=gallery.id)
    db.commit()
    xp = gami.notify_action(db, "cum_logged")
    return {"cum_count": img.cum_count, "xp": xp, "foundation_unlock": foundation_unlock}


@router.get("/{image_id}/stats")
def image_stats(image_id: int, db: Session = Depends(get_db)):
    """Deep stats for a single photo or video."""
    d = entity_stats.image_stats(db, image_id)
    if d is None:
        raise HTTPException(404, "Image not found")
    d["crowns"] = crowns_svc.category_awards_for(db, "media", image_id)
    return d


@router.post("/edge")
def log_edge(data: EdgeLogIn, db: Session = Depends(get_db)):
    """Record one Edge Mode edge against everything that was on screen.

    Batched deliberately: the multi-panel viewer can have half a dozen images
    up at once, and one edge should be one round trip.
    """
    return edges_svc.log_edge(db, data.image_ids)


@router.post("/{image_id}/tags/{tag_name}")
def add_tag(image_id: int, tag_name: str, db: Session = Depends(get_db)):
    img = db.query(Image).filter(Image.id == image_id).first()
    if not img:
        raise HTTPException(404, "Image not found")

    tag = db.query(Tag).filter(Tag.name == tag_name.lower().strip()).first()
    if not tag:
        tag = Tag(name=tag_name.lower().strip(), source=TagSource.manual)
        db.add(tag)
        db.flush()

    xp_event = None
    if tag not in img.tags:
        img.tags.append(tag)
        tag.use_count += 1
        xp_event = gami.notify_action(db, "tag_added")

    db.commit()
    result = {"tag": tag.name, "image_id": image_id}
    if xp_event:
        result["xp"] = xp_event
    return result


@router.delete("/{image_id}/tags/{tag_name}")
def remove_tag(image_id: int, tag_name: str, db: Session = Depends(get_db)):
    img = db.query(Image).filter(Image.id == image_id).first()
    if not img:
        raise HTTPException(404, "Image not found")
    tag = db.query(Tag).filter(Tag.name == tag_name.lower().strip()).first()
    if tag and tag in img.tags:
        img.tags.remove(tag)
        tag.use_count = max(0, tag.use_count - 1)
        db.commit()
    return {"removed": tag_name}


@router.post("/{image_id}/creators/{creator_id}")
def add_image_creator(image_id: int, creator_id: int, db: Session = Depends(get_db)):
    """Assign a creator directly to this file (overrides gallery-level inheritance for this image)."""
    img = db.query(Image).filter(Image.id == image_id).first()
    if not img:
        raise HTTPException(404, "Image not found")
    creator = db.query(Creator).filter(Creator.id == creator_id).first()
    if not creator:
        raise HTTPException(404, "Creator not found")
    existing = db.execute(
        select(image_creators).where(
            image_creators.c.image_id == image_id,
            image_creators.c.creator_id == creator_id,
        )
    ).first()
    if not existing:
        db.execute(image_creators.insert().values(image_id=image_id, creator_id=creator_id))
        db.commit()
    return {"image_id": image_id, "creator_id": creator_id}


@router.delete("/{image_id}/creators/{creator_id}")
def remove_image_creator(image_id: int, creator_id: int, db: Session = Depends(get_db)):
    """Remove one creator from this file's image-level assignment."""
    img = db.query(Image).filter(Image.id == image_id).first()
    if not img:
        raise HTTPException(404, "Image not found")
    db.execute(
        image_creators.delete().where(
            image_creators.c.image_id == image_id,
            image_creators.c.creator_id == creator_id,
        )
    )
    db.commit()
    return {"removed": creator_id}


@router.delete("/{image_id}/creators")
def clear_image_creators(image_id: int, db: Session = Depends(get_db)):
    """Clear all image-level creator assignments — image reverts to inheriting from gallery."""
    img = db.query(Image).filter(Image.id == image_id).first()
    if not img:
        raise HTTPException(404, "Image not found")
    db.execute(image_creators.delete().where(image_creators.c.image_id == image_id))
    db.commit()
    return {"cleared": image_id}


@router.post("/bulk-assign-creator")
def bulk_assign_image_creator(data: dict = Body(default={}), db: Session = Depends(get_db)):
    """Assign one creator to many files in a single round-trip.

    The context menu used to fire one POST per selected file, which is why
    assigning across a big selection sat there spinning. Existing links are
    skipped so re-assigning is idempotent.
    """
    image_ids = [int(i) for i in (data.get("image_ids") or []) if i]
    creator_id = data.get("creator_id")
    if not image_ids or not creator_id:
        return {"assigned": 0, "already_linked": 0}

    creator = db.query(Creator).filter(Creator.id == int(creator_id)).first()
    if not creator:
        raise HTTPException(404, "Creator not found")

    # Only real images — a stale id from the client must not create a dangling row.
    valid_ids = [
        r.id for r in db.query(Image.id).filter(Image.id.in_(image_ids)).all()
    ]
    if not valid_ids:
        return {"assigned": 0, "already_linked": 0}

    existing = {
        r.image_id for r in db.execute(
            select(image_creators.c.image_id).where(
                image_creators.c.image_id.in_(valid_ids),
                image_creators.c.creator_id == creator.id,
            )
        ).all()
    }
    new_ids = [i for i in valid_ids if i not in existing]
    if new_ids:
        db.execute(
            image_creators.insert(),
            [{"image_id": i, "creator_id": creator.id} for i in new_ids],
        )
        db.commit()

    return {
        "assigned": len(new_ids),
        "already_linked": len(existing),
        "creator_id": creator.id,
        "creator_name": creator.name,
        # Lets the client patch its cached rows in place instead of refetching
        # the whole page just to learn the creator's type.
        "creator_type": creator.creator_type,
    }


@router.post("/bulk-clear-creators")
def bulk_clear_image_creators(data: dict = Body(default={}), db: Session = Depends(get_db)):
    """Strip image-level creator assignments from many images at once.

    Those images go back to inheriting whoever is on their gallery.
    """
    image_ids = [int(i) for i in (data.get("image_ids") or []) if i]
    if not image_ids:
        return {"updated": 0, "removed_links": 0}

    removed = db.execute(
        image_creators.delete().where(image_creators.c.image_id.in_(image_ids))
    ).rowcount or 0
    db.commit()
    return {"updated": len(image_ids), "removed_links": removed}


@router.get("/random/pick", response_model=ImageOut)
def random_image(db: Session = Depends(get_db), tag: str = None):
    q = db.query(Image).options(
        selectinload(Image.tags),
        selectinload(Image.gallery).selectinload(Gallery.creators),
    ).filter(Image.is_video == False)
    if tag:
        q = q.join(Image.tags).filter(Tag.name == tag)
    img = q.order_by(func.random()).first()
    if not img:
        raise HTTPException(404, "No images found")
    return _enrich_image(img, db)


@router.post("/bulk-delete")
def bulk_delete_images(data: dict = Body(...), keep_file: bool = False, db: Session = Depends(get_db)):
    """Delete multiple images in a single DB transaction.
    Accepts {"ids": [1, 2, 3, ...]}. Files are deleted from disk unless keep_file=true.
    Returns {"deleted": N, "ids": [...]}."""
    ids = data.get("ids", [])
    if not ids:
        return {"deleted": 0, "ids": []}

    images = db.query(Image).filter(Image.id.in_(ids)).all()
    gallery_ids = {img.gallery_id for img in images if img.gallery_id}

    # Check the entire batch before removing any originals. Roll the trial
    # back, then retain only files whose disk removal succeeds below.
    trial = db.begin_nested()
    try:
        detach_image_references(db, [img.id for img in images])
        db.query(Image).filter(Image.id.in_(ids)).delete(synchronize_session=False)
        db.flush()
    finally:
        trial.rollback()

    deleted_ids = []
    failures = []
    for img in images:
        if not keep_file:
            try:
                remove_file(img.file_path)
            except OSError as e:
                failures.append({"id": img.id, "path": img.file_path, "message": str(e)})
                continue
            for derived_path in (img.thumb_path, img.preview_path, img.mask_path):
                try:
                    remove_file(derived_path)
                except OSError:
                    pass
        deleted_ids.append(img.id)

    detach_image_references(db, deleted_ids)
    if deleted_ids:
        db.query(Image).filter(Image.id.in_(deleted_ids)).delete(synchronize_session=False)
    db.flush()

    # Recount all affected galleries in one pass after all deletes are staged
    for gid in gallery_ids:
        gallery = db.query(Gallery).filter(Gallery.id == gid).first()
        if gallery:
            gallery.image_count = db.query(Image).filter(Image.gallery_id == gid).count()

    db.commit()
    # Invalidate the dedup cache so the duplicate-finder page reflects deletions immediately
    dedup_svc.clear_search_cache()
    return {"deleted": len(deleted_ids), "ids": deleted_ids, "failed": failures}


@router.delete("/{image_id}")
def delete_image(image_id: int, keep_file: bool = False, db: Session = Depends(get_db)):
    img = db.query(Image).filter(Image.id == image_id).first()
    if not img:
        raise HTTPException(404, "Image not found")

    gallery_id = img.gallery_id
    file_path = img.file_path
    derived_paths = (img.thumb_path, img.preview_path, img.mask_path)

    try:
        detach_image_references(db, [img.id])
        db.delete(img)
        db.flush()
    except Exception as e:
        db.rollback()
        raise HTTPException(500, detail={
            "code": "database_delete_failed", "image_id": image_id,
            "message": str(e),
        }) from e

    if not keep_file:
        try:
            remove_file(file_path)
        except OSError as e:
            db.rollback()
            raise HTTPException(500, detail={
                "code": "disk_delete_failed",
                "path": file_path,
                "message": str(e),
            }) from e

        for derived_path in derived_paths:
            try:
                remove_file(derived_path)
            except OSError:
                pass

    if gallery_id:
        gallery = db.query(Gallery).filter(Gallery.id == gallery_id).first()
        if gallery:
            gallery.image_count = db.query(Image).filter(Image.gallery_id == gallery_id).count()
    db.commit()
    return {"deleted": image_id}



# Mirrors services/scanner.py — file extensions we ever index, and therefore the
# only ones the file endpoint will ever serve. Defense-in-depth.
_SERVE_EXTS = {
    ".jpg", ".jpeg", ".jfif", ".png", ".gif", ".webp", ".bmp", ".tiff", ".avif", ".heic", ".heif",
    ".mp4", ".mkv", ".webm", ".avi", ".mov", ".m4v", ".wmv",
}

_VIDEO_EXTS  = {".mp4", ".mkv", ".webm", ".avi", ".mov", ".m4v", ".wmv"}
# .jfif is a JPEG. Register it so the browser gets image/jpeg even on machines
# whose registry doesn't know the extension.
mimetypes.add_type("image/jpeg", ".jfif")
_CHUNK_SIZE  = 256 * 1024   # 256 KB per read


def _video_response(path: str, range_header: str | None, request=None) -> StreamingResponse:
    """
    Range-aware video streaming with nonblocking, short-lived file reads.

    Each read runs in a worker thread and closes its disk handle before the
    chunk is sent. An abandoned browser response may stall between chunks,
    but it cannot keep the file or its parent folder locked on Windows.

    request.is_disconnected() is polled before every chunk. On Windows the
    proactor event loop does not always raise ConnectionResetError promptly
    when a browser cancels a video load (e.g. hover-preview teardown or rapid
    navigation). Without this check, abandoned generators keep reading from
    disk and holding open HTTP connections, which saturates Chrome's
    6-connection-per-origin limit and freezes the entire app.
    """
    file_size  = os.path.getsize(path)
    mime_type, _ = mimetypes.guess_type(path)
    mime_type  = mime_type or "application/octet-stream"

    if range_header:
        try:
            val = range_header.strip().replace("bytes=", "")
            s, _, e = val.partition("-")
            start = int(s) if s else 0
            end   = int(e) if e else file_size - 1
        except ValueError:
            raise HTTPException(400, "Invalid Range header")

        end = min(end, file_size - 1)
        if start > end or start < 0:
            raise HTTPException(416, "Range Not Satisfiable")

        length = end - start + 1

        async def _iter_range():
            offset = start
            while offset <= end:
                if request is not None and await request.is_disconnected():
                    break
                try:
                    data = await asyncio.to_thread(
                        read_video_chunk, path, offset, min(_CHUNK_SIZE, end - offset + 1)
                    )
                except FileNotFoundError:
                    break  # File was moved while this response was in progress.
                if not data:
                    break
                offset += len(data)
                yield data

        return StreamingResponse(
            _iter_range(),
            status_code=206,
            headers={
                "Content-Range":  f"bytes {start}-{end}/{file_size}",
                "Accept-Ranges":  "bytes",
                "Content-Length": str(length),
                "Content-Type":   mime_type,
            },
        )

    # No Range header — send the full file (browser will seek via subsequent Range requests)
    async def _iter_full():
        offset = 0
        while offset < file_size:
            if request is not None and await request.is_disconnected():
                break
            try:
                data = await asyncio.to_thread(
                    read_video_chunk, path, offset, min(_CHUNK_SIZE, file_size - offset)
                )
            except FileNotFoundError:
                break  # File was moved while this response was in progress.
            if not data:
                break
            offset += len(data)
            yield data

    return StreamingResponse(
        _iter_full(),
        headers={
            "Accept-Ranges":  "bytes",
            "Content-Length": str(file_size),
            "Content-Type":   mime_type,
        },
    )


@router.patch("/{image_id}/focal-point")
def update_focal_point(image_id: int, data: dict, db: Session = Depends(get_db)):
    img = db.query(Image).filter(Image.id == image_id).first()
    if not img:
        raise HTTPException(404, "Image not found")
    img.focal_x = max(0.0, min(1.0, float(data.get("focal_x", 0.5))))
    img.focal_y = max(0.0, min(1.0, float(data.get("focal_y", 0.0))))
    db.commit()
    return {"focal_x": img.focal_x, "focal_y": img.focal_y}


@router.get("/{image_id}/funscript")
def get_funscript(image_id: int, db: Session = Depends(get_db)):
    """
    Return the linked funscript for a video, parsed by the same code as the
    library: top-level `actions` is the sorted L0 track, `axes` maps axis IDs
    to actions (sibling files and embedded tracks), plus `stats`, `heatmap`,
    `metadata` and the saved device `offset_ms`.
    """
    img = db.query(Image).filter(Image.id == image_id).first()
    if not img:
        raise HTTPException(404, "Image not found")
    if not img.funscript_path:
        raise HTTPException(404, "No funscript associated with this image")
    if not os.path.exists(img.funscript_path):
        raise HTTPException(404, "Funscript file not found on disk")
    try:
        payload = funscript_service.video_payload(img)
    except ValueError as error:
        raise HTTPException(500, str(error))
    record = funscript_service.find_record(db, img.funscript_path)
    payload["funscript_id"] = record.id if record else None
    return payload


@router.get("/{image_id}/funscripts")
def list_video_funscripts(image_id: int, db: Session = Depends(get_db)):
    """Every script this video can play: active link, variants beside it, and
    library scripts assigned to it."""
    img = db.query(Image).filter(Image.id == image_id).first()
    if not img:
        raise HTTPException(404, "Image not found")
    if not img.is_video:
        return []
    return funscript_service.scripts_for_image(db, img)


@router.put("/{image_id}/funscript/active")
def set_active_funscript(image_id: int, body: dict = Body(...), db: Session = Depends(get_db)):
    """Switch the video to another script. Body: {"funscript_id"} or {"path"}."""
    img = db.query(Image).filter(Image.id == image_id).first()
    if not img or not img.is_video:
        raise HTTPException(404, "Video not found")
    path = body.get("path")
    if body.get("funscript_id") is not None:
        record = db.query(Funscript).filter(Funscript.id == int(body["funscript_id"])).first()
        if not record:
            raise HTTPException(404, "Funscript not found")
        path = record.path
    if not path or not str(path).lower().endswith(".funscript") or not os.path.isfile(path):
        raise HTTPException(400, "Choose an existing .funscript file")
    funscript_service.link_image(db, img, path)
    db.commit()
    return {"funscript_path": img.funscript_path}


@router.put("/{image_id}/funscript/offset")
def set_funscript_offset(image_id: int, body: dict = Body(...), db: Session = Depends(get_db)):
    """Persist the per-video device sync offset (ms, ±10 s)."""
    img = db.query(Image).filter(Image.id == image_id).first()
    if not img:
        raise HTTPException(404, "Image not found")
    try:
        value = int(round(float(body.get("offset_ms") or 0)))
    except (TypeError, ValueError):
        raise HTTPException(400, "offset_ms must be a number")
    img.funscript_offset_ms = max(-10000, min(10000, value)) or None
    db.commit()
    return {"offset_ms": int(img.funscript_offset_ms or 0)}


def _unique_funscript_dest(dest_dir: str, filename: str, old_path: Optional[str] = None) -> str:
    """
    Return a non-colliding path in dest_dir for `filename`.
    If the only collision is with `old_path` (this video's current linked
    script), reuse that exact path so it gets overwritten in place.
    `anran.funscript` -> `anran (2).funscript` on unrelated collisions.
    """
    base, ext = os.path.splitext(filename)
    candidate = os.path.join(dest_dir, filename)
    if old_path and os.path.abspath(candidate) == os.path.abspath(old_path):
        return candidate
    if not os.path.exists(candidate):
        return candidate
    n = 2
    while os.path.exists(candidate):
        candidate = os.path.join(dest_dir, f"{base} ({n}){ext}")
        n += 1
    return candidate


@router.post("/{image_id}/funscript")
def link_funscript(image_id: int, body: dict = Body(...), db: Session = Depends(get_db)):
    """
    Permanently link a funscript to a video. If a central funscript library
    folder is configured (`funscript_library_path`), the script is written
    there as `<videoname>.funscript` so `match_funscript_library` can re-link
    it later; otherwise it falls back to writing beside the video as before.
    `funscript_path` is persisted either way. Body: { "content": "<raw funscript JSON>" }.
    """
    import json as _json
    img = db.query(Image).filter(Image.id == image_id).first()
    if not img:
        raise HTTPException(404, "Image not found")
    if not img.is_video:
        raise HTTPException(400, "Funscripts can only be linked to videos")
    if not img.file_path or not os.path.exists(img.file_path):
        raise HTTPException(404, "Video file not found on disk")

    content = body.get("content") or ""
    if len(content) > 50 * 1024 * 1024:
        raise HTTPException(400, "Funscript too large")
    try:
        parsed = _json.loads(content)
    except Exception:
        raise HTTPException(400, "Not valid JSON")
    if not isinstance(parsed.get("actions"), list) or not parsed["actions"]:
        raise HTTPException(400, "Not a valid funscript (no actions)")

    video_base = os.path.splitext(os.path.basename(img.file_path))[0]
    filename = video_base + ".funscript"

    library_path = (_read_config().get("funscript_library_path") or "").strip()
    if library_path and os.path.isdir(library_path):
        # The script already lives in the repository (picked from there):
        # link that file instead of writing a duplicate named after the video.
        existing = funscript_service.find_repository_copy(content, library_path)
        if existing:
            funscript_service.link_image(db, img, existing)
            db.commit()
            return {"funscript_path": existing, "replaced_existing": False,
                    "reused_existing": True, "actions": len(parsed["actions"])}
        dest = _unique_funscript_dest(library_path, filename, old_path=img.funscript_path)
    else:
        # Beside the video: overwrite only the script this video already
        # links to; an unrelated file of the same name becomes a variant.
        dest = _unique_funscript_dest(os.path.dirname(img.file_path), filename, old_path=img.funscript_path)

    replaced = os.path.exists(dest)
    try:
        # newline="" writes the line endings exactly as received; text mode on
        # Windows would turn LF into CRLF and make a byte-different copy.
        with open(dest, "w", encoding="utf-8", newline="") as f:
            f.write(content)
    except OSError as e:
        raise HTTPException(500, f"Could not write funscript: {e}")

    funscript_service.link_image(db, img, dest)
    db.commit()
    return {"funscript_path": dest, "replaced_existing": replaced,
            "actions": len(parsed["actions"])}


@router.delete("/{image_id}/funscript")
def unlink_funscript(image_id: int, delete_file: bool = False, db: Session = Depends(get_db)):
    """Unlink a funscript from a video; optionally delete the file from disk."""
    img = db.query(Image).filter(Image.id == image_id).first()
    if not img:
        raise HTTPException(404, "Image not found")
    if not img.funscript_path:
        raise HTTPException(404, "No funscript linked")
    funscript_service.unlink_image(db, img, delete_file=delete_file)
    db.commit()
    return {"ok": True}


@router.get("/{image_id}/file")
def serve_image_file(image_id: int, request: Request, transcode: bool = Query(False), db: Session = Depends(get_db)):
    # IMPORTANT: keep as sync def — FastAPI runs sync handlers in a thread pool,
    # so db.query() never blocks the event loop. Making this async def would run
    # the synchronous db.query() on the event loop and stall all other requests.
    img = db.query(Image).filter(Image.id == image_id).first()
    if not img:
        raise HTTPException(404, "Image not found")
    ext = os.path.splitext(img.file_path)[1].lower()
    if ext not in _SERVE_EXTS:
        raise HTTPException(404, "File is not a supported media type")
    if not os.path.exists(img.file_path):
        raise HTTPException(404, f"File not found on disk: {img.file_path}")
    if ext in _VIDEO_EXTS:
        try:
            playback_path, _ = ensure_browser_playback(img.file_path, image_id, force=transcode)
        except VideoPlaybackError as exc:
            raise HTTPException(502, str(exc)) from exc
        return _video_response(playback_path, request.headers.get("range"), request)
    if ext in (".heic", ".heif"):
        # Browsers can't render HEIC: convert once to a full-size JPEG and cache it.
        import services.scanner  # registers the HEIF opener with PIL
        from PIL import Image as PILImage, ImageOps
        st = os.stat(img.file_path)
        key = hashlib.sha256(f"{os.path.abspath(img.file_path)}\0{st.st_size}\0{st.st_mtime_ns}".encode()).hexdigest()[:16]
        cache_dir = os.path.join(DATA_DIR, "heic_cache")
        cache = os.path.join(cache_dir, f"{image_id}-{key}.jpg")
        if not os.path.isfile(cache):
            try:
                os.makedirs(cache_dir, exist_ok=True)
                with PILImage.open(img.file_path) as im:
                    im = ImageOps.exif_transpose(im).convert("RGB")
                    im.save(cache, "JPEG", quality=92)
            except Exception as exc:
                raise HTTPException(502, f"Could not decode HEIC: {exc}") from exc
        return FileResponse(cache, media_type="image/jpeg")
    return FileResponse(img.file_path)

_PREVIEW_WIDTHS = {720, 1080, 1440}   # allowed sizes so the cache can't be spammed

@router.get("/{image_id}/preview")
def serve_preview(image_id: int, w: int = 1080, db: Session = Depends(get_db)):
    """High-quality resized JPEG for feed/large views — generated once, cached on disk.
    Falls back to the original file if resizing fails, and to the thumb for videos."""
    from database import DATA_DIR
    from PIL import Image as PILImage, ImageOps

    img = db.query(Image).filter(Image.id == image_id).first()
    if not img:
        raise HTTPException(404, "Image not found")
    if img.is_video:
        return serve_thumb(image_id, db)   # poster frame — videos stream via /file
    if not img.file_path or not os.path.exists(img.file_path):
        raise HTTPException(404, "File not found on disk")

    ext = os.path.splitext(img.file_path)[1].lower()
    if ext == ".gif":
        return FileResponse(img.file_path)  # keep animation intact

    if w not in _PREVIEW_WIDTHS:
        w = 1080
    thumbs_dir = os.path.join(DATA_DIR, "thumbs")
    cache = os.path.join(thumbs_dir, f"preview_{image_id}_{w}.jpg")
    if not os.path.exists(cache):
        try:
            os.makedirs(thumbs_dir, exist_ok=True)
            with PILImage.open(img.file_path) as im:
                # Let JPEG decode at a reduced scale when the source is much
                # larger than the target. Both sides stay at least w, so the
                # result is the same after EXIF rotation.
                im.draft("RGB", (w, w))
                im = ImageOps.exif_transpose(im)
                if im.mode not in ("RGB", "L"):
                    im = im.convert("RGB")
                if im.width > w:
                    im.thumbnail((w, w * 10), PILImage.LANCZOS)
                im.save(cache, "JPEG", quality=88)
        except Exception:
            return FileResponse(img.file_path)
    return FileResponse(cache, headers={"Cache-Control": "public, max-age=86400"})




@router.get("/{image_id}/video-preview")
def serve_video_preview(image_id: int, db: Session = Depends(get_db)):
    """Serve a small looping WebP preview for video-backed card surfaces.

    This is intentionally separate from ``/preview``: that route is a still
    JPEG endpoint, while card grids need a short, cropped, low-bandwidth loop.
    The original video is never modified and the derived preview is cached
    outside the source library.
    """
    img = db.query(Image).filter(Image.id == image_id).first()
    if not img or not img.is_video:
        raise HTTPException(404, "Video preview is only available for videos")
    if not img.file_path or not os.path.isfile(img.file_path):
        raise HTTPException(404, "Video file not found on disk")

    source_stat = os.stat(img.file_path)
    fingerprint = hashlib.sha256(
        f"{os.path.abspath(img.file_path)}\0{source_stat.st_size}\0"
        f"{source_stat.st_mtime_ns}".encode("utf-8")
    ).hexdigest()[:16]
    preview_dir = os.path.join(DATA_DIR, "video_previews")
    preview_path = os.path.join(preview_dir, f"{image_id}-{fingerprint}.webp")
    if not os.path.isfile(preview_path):
        from services.scanner import generate_video_preview
        with _VIDEO_PREVIEW_LOCK:
            if not os.path.isfile(preview_path):
                ok = generate_video_preview(img.file_path, preview_path, img.duration)
                if not ok:
                    return serve_thumb(image_id, db)

    return FileResponse(
        preview_path,
        media_type="image/webp",
        headers={"Cache-Control": "public, max-age=31536000, immutable"},
    )


@router.get("/{image_id}/hover-clip")
def serve_hover_clip(image_id: int, request: Request, db: Session = Depends(get_db)):
    """Small cached MP4 that video tiles play on hover. 503 means the clip is
    still being built (the tile retries while hovered); 404 means it can't be."""
    img = db.query(Image).filter(Image.id == image_id).first()
    if not img or not img.is_video:
        raise HTTPException(404, "Hover clips are only available for videos")
    if not img.file_path or not os.path.isfile(img.file_path):
        raise HTTPException(404, "Video file not found on disk")
    file_path, duration = img.file_path, img.duration
    db.close()   # don't hold a DB connection while waiting for a build
    from services import hover_clips
    path, state = hover_clips.get_clip(file_path, duration)
    if state == "failed":
        raise HTTPException(404, "Could not build a hover clip for this video")
    if not path:
        raise HTTPException(503, "Hover clip is still being built", headers={"Retry-After": "1"})
    response = _video_response(path, request.headers.get("range"), request)
    response.headers["Cache-Control"] = "no-cache"
    return response


@router.get("/{image_id}/thumb")
def serve_thumb(image_id: int, db: Session = Depends(get_db)):
    img = db.query(Image).filter(Image.id == image_id).first()
    if not img:
        raise HTTPException(404, "Image not found")

    # For videos: ONLY serve the pre-generated thumbnail, never the raw video
    # file (browsers can't display a video as an <img> — it just errors).
    if img.is_video:
        thumb = img.thumb_path
        if thumb and os.path.exists(thumb):
            return FileResponse(thumb)
        # No thumbnail yet — try to generate it on-the-fly
        from services.scanner import make_thumb_path, generate_video_thumbnail
        new_thumb = make_thumb_path(img.file_path)
        if not os.path.exists(new_thumb) and os.path.exists(img.file_path):
            generate_video_thumbnail(img.file_path, new_thumb)
        if os.path.exists(new_thumb):
            img.thumb_path = new_thumb
            db.commit()
            return FileResponse(new_thumb)
        raise HTTPException(404, "Video thumbnail not available — run a library scan to generate it")

    # For images: try thumbnail first, fall back to original file
    path = img.thumb_path if img.thumb_path and os.path.exists(img.thumb_path) else img.file_path
    if not path or not os.path.exists(path):
        raise HTTPException(404, "No file found")
    return FileResponse(path)
