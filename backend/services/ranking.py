"""
Hall of Fame ranking — the single source of truth for how creators are scored.

This used to be duplicated: /creators/hall-of-fame had one copy and the
per-creator stats endpoint had another, and they drifted apart, so a creator
could be #2 in the Hall of Fame and "#4 of 268" in her own stats modal. Both now
call score_all_creators().

Also owns rank movement — the little green/red arrows. The last known rank is
persisted per entity, so a movement stays visible until the next one, the way a
league table shows change since the last matchday rather than resetting on
every page load.
"""
import statistics

from sqlalchemy import case, func, select, union
from sqlalchemy.orm import Session

from models import (
    ActivityEvent, Creator, Gallery, Image, SessionLog, HofRank,
    gallery_creators, image_creators,
)

# ── Weights ───────────────────────────────────────────────────────────────────
CUM_WEIGHT          = 120
SESSION_WEIGHT      = 300
GALLERY_VIEW_WEIGHT = 5
IMAGE_VIEW_WEIGHT   = 1
EDGE_WEIGHT         = 60    # an edge is real intent, worth about half an O
DWELL_CLAMP         = (0.75, 1.5)
MIN_DWELL_VIEWS     = 20


def _creator_image_pairs(creator_ids=None):
    """Distinct (creator_id, image_id) pairs via either path, deduplicated."""
    gallery_assignments = _creator_gallery_pairs(creator_ids)
    gallery_pairs = (
        select(gallery_assignments.c.creator_id.label("creator_id"),
               Image.id.label("image_id"))
        .select_from(gallery_assignments)
        .join(Image, Image.gallery_id == gallery_assignments.c.gallery_id)
    )
    file_pairs = select(image_creators.c.creator_id.label("creator_id"),
                        image_creators.c.image_id.label("image_id"))
    if creator_ids is not None:
        file_pairs = file_pairs.where(image_creators.c.creator_id.in_(creator_ids))
    return union(gallery_pairs, file_pairs).subquery()


def _creator_gallery_pairs(creator_ids=None):
    """Distinct creator/gallery assignments from the direct FK and M2M links."""
    direct_pairs = (
        select(Gallery.creator_id.label("creator_id"),
               Gallery.id.label("gallery_id"))
        .where(Gallery.creator_id.isnot(None))
    )
    linked_pairs = select(
        gallery_creators.c.creator_id.label("creator_id"),
        gallery_creators.c.gallery_id.label("gallery_id"),
    )
    if creator_ids is not None:
        direct_pairs = direct_pairs.where(Gallery.creator_id.in_(creator_ids))
        linked_pairs = linked_pairs.where(gallery_creators.c.creator_id.in_(creator_ids))
    return union(direct_pairs, linked_pairs).subquery()


def creator_image_counts(db: Session, creator_ids: list[int]) -> dict[int, int]:
    """Return deduplicated collection image counts for a page of creators."""
    if not creator_ids:
        return {}
    pairs = _creator_image_pairs(creator_ids)
    return {
        int(cid): int(count or 0)
        for cid, count in (
            db.query(pairs.c.creator_id, func.count(pairs.c.image_id))
              .filter(pairs.c.creator_id.in_(creator_ids))
              .group_by(pairs.c.creator_id)
              .all()
        )
    }


def _creator_image_sums(db: Session) -> list[tuple]:
    """Per creator: (creator_id, view_seconds, view_count, image_count,
    photo_view_seconds, photo_view_count) over every image the creator owns
    through a gallery or a file-level assignment, each image counted once.

    Same result as joining every (creator, image) pair to the images table,
    but the images are summed once per gallery first: one pass over the
    table instead of hundreds of thousands of pair lookups.
    """
    photo = Image.is_video == False  # noqa: E712
    per_gallery = (
        select(Image.gallery_id.label("gallery_id"),
               func.sum(Image.view_seconds).label("secs"),
               func.sum(Image.view_count).label("views"),
               func.count(Image.id).label("images"),
               func.sum(case((photo, Image.view_seconds), else_=0)).label("photo_secs"),
               func.sum(case((photo, Image.view_count), else_=0)).label("photo_views"))
        .group_by(Image.gallery_id)
        .subquery()
    )
    gallery_pairs = _creator_gallery_pairs()
    totals = {
        cid: [int(secs or 0), int(views or 0), int(images or 0), int(psecs or 0), int(pviews or 0)]
        for cid, secs, views, images, psecs, pviews in (
            db.query(gallery_pairs.c.creator_id,
                     func.sum(per_gallery.c.secs), func.sum(per_gallery.c.views),
                     func.sum(per_gallery.c.images), func.sum(per_gallery.c.photo_secs),
                     func.sum(per_gallery.c.photo_views))
              .join(per_gallery, per_gallery.c.gallery_id == gallery_pairs.c.gallery_id)
              .group_by(gallery_pairs.c.creator_id)
              .all()
        )
    }

    # File-level assignments add images the creator does not already own
    # through that image's gallery.
    file_rows = (
        db.query(image_creators.c.creator_id, Image.gallery_id, Image.view_seconds,
                 Image.view_count, Image.is_video)
          .join(Image, Image.id == image_creators.c.image_id)
          .all()
    )
    if file_rows:
        gallery_ids = {row[1] for row in file_rows}
        owned = {
            (cid, gid) for cid, gid in
            db.query(gallery_pairs.c.creator_id, gallery_pairs.c.gallery_id)
              .filter(gallery_pairs.c.gallery_id.in_(gallery_ids)).all()
        }
        for cid, gid, secs, views, is_video in file_rows:
            if (cid, gid) in owned:
                continue
            entry = totals.setdefault(cid, [0, 0, 0, 0, 0])
            entry[0] += secs or 0
            entry[1] += views or 0
            entry[2] += 1
            if not is_video:
                entry[3] += secs or 0
                entry[4] += views or 0
    return [(cid, *values) for cid, values in totals.items()]


def score_all_creators(db: Session) -> dict:
    """Score every creator with assigned content or logged sessions.

    Returns {creator_id: {...components..., "score": int}}, plus a "_median_dwell"
    key so callers can explain the engagement factor.
    """
    gallery_pairs = _creator_gallery_pairs()
    gal_rows = (
        db.query(gallery_pairs.c.creator_id,
                 func.sum(Gallery.view_count),
                 func.sum(Gallery.cum_count),
                 func.sum(Gallery.edge_count))
          .join(Gallery, Gallery.id == gallery_pairs.c.gallery_id)
          .group_by(gallery_pairs.c.creator_id)
          .all()
    )

    img_rows = _creator_image_sums(db)
    img_map = {
        cid: (int(secs or 0), int(views or 0), int(image_count or 0))
        for cid, secs, views, image_count, _, _ in img_rows
    }
    # Photos only for dwell — a 20-minute video and a photo studied for 20
    # seconds are not the same kind of attention.
    dwell_map = {
        cid: photo_secs / photo_views
        for cid, _, _, _, photo_secs, photo_views in img_rows
        if (photo_views or 0) >= MIN_DWELL_VIEWS
    }
    median_dwell = statistics.median(dwell_map.values()) if dwell_map else 0

    session_map = {
        cid: int(n or 0)
        for cid, n in db.query(SessionLog.creator_id, func.count(SessionLog.id))
                        .filter(SessionLog.creator_id.isnot(None))
                        .group_by(SessionLog.creator_id).all()
    }

    gallery_map = {
        cid: (int(gviews or 0), int(gcum or 0), int(gedge or 0))
        for cid, gviews, gcum, gedge in gal_rows
    }
    creator_ids = sorted(set(gallery_map) | set(img_map) | set(session_map))
    out = {}
    for cid in creator_ids:
        gviews, gcum, gedge = gallery_map.get(cid, (0, 0, 0))
        view_secs, image_views, image_count = img_map.get(cid, (0, 0, 0))
        dwell = dwell_map.get(cid)
        engagement = 1.0
        if dwell and median_dwell:
            engagement = max(DWELL_CLAMP[0], min(DWELL_CLAMP[1], dwell / median_dwell))

        volume = (
            view_secs
            + int(gcum or 0) * CUM_WEIGHT
            + int(gedge or 0) * EDGE_WEIGHT
            + session_map.get(cid, 0) * SESSION_WEIGHT
            + int(gviews or 0) * GALLERY_VIEW_WEIGHT
            + image_views * IMAGE_VIEW_WEIGHT
        )
        out[cid] = {
            "gallery_views":      int(gviews or 0),
            "image_views":        image_views,
            "image_count":        image_count,
            "total_views":        int(gviews or 0) + image_views,
            "total_cum":          int(gcum or 0),
            "total_edges":        int(gedge or 0),
            "total_view_seconds": view_secs,
            "session_count":      session_map.get(cid, 0),
            "avg_dwell_seconds":  round(dwell, 1) if dwell else None,
            "engagement_factor":  round(engagement, 2),
            "volume_score":       int(volume),
            "score":              int(volume * engagement),
        }
    out["_median_dwell"] = round(median_dwell, 1)
    return out


def ranked_creator_ids(scores: dict) -> list:
    """Creator ids ordered best-first, from a score_all_creators() result."""
    return [cid for cid, _ in sorted(
        ((cid, v["score"]) for cid, v in scores.items() if cid != "_median_dwell"),
        key=lambda kv: kv[1], reverse=True,
    )]


# ── Windowed scoring ──────────────────────────────────────────────────────────
# Same weights as all-time, but summed from activity_events inside a window
# instead of read off the lifetime counters. Deliberately shares the constants
# above: if a weight is retuned, every period moves with it.
#
# Note these are genuinely empty before the window has been lived through — the
# events only exist from the moment logging started. That is the honest answer
# and the reason nothing here falls back to the lifetime counters, which would
# silently turn "today" into "all time" on a fresh install.

_GALLERY_KIND_FIELD = {"gallery_view": "views", "gallery_cum": "cum", "gallery_edge": "edges"}


def _creator_event_sums(db: Session, since, until=None, image_rows=None):
    """Per-creator {views, cum, edges, image_views, view_seconds} inside a window.
    `image_rows` reuses an already-fetched _creator_image_event_rows() result."""
    totals = {}

    def bucket(cid):
        return totals.setdefault(int(cid), {
            "views": 0, "cum": 0, "edges": 0, "image_views": 0, "view_seconds": 0,
        })

    def bound(q):
        return q if until is None else q.filter(ActivityEvent.logged_at < until)

    gallery_pairs = _creator_gallery_pairs()
    gal_rows = bound(
        db.query(gallery_pairs.c.creator_id, ActivityEvent.kind,
                 func.sum(ActivityEvent.amount))
          .join(ActivityEvent, ActivityEvent.gallery_id == gallery_pairs.c.gallery_id)
          .filter(ActivityEvent.logged_at >= since,
                  ActivityEvent.kind.in_(tuple(_GALLERY_KIND_FIELD)))
    ).group_by(gallery_pairs.c.creator_id, ActivityEvent.kind).all()
    for cid, kind, total in gal_rows:
        if cid is not None:
            bucket(cid)[_GALLERY_KIND_FIELD[kind]] += int(total or 0)

    if image_rows is None:
        image_rows = _creator_image_event_rows(db, since, until)
    for cid, kind, total, _ in image_rows:
        key = "image_views" if kind == "view" else "view_seconds"
        bucket(cid)[key] += total

    return totals


_IN_CHUNK = 900   # stay well under SQLite's bound-parameter limit


def _creators_of_images(db: Session, image_ids) -> dict:
    """{image_id: {creator_id, ...}} through the image's gallery (direct FK or
    M2M link) and through file-level assignments — the same paths, deduplicated
    the same way, as _creator_image_pairs()."""
    image_ids = list(image_ids)
    owners = {iid: set() for iid in image_ids}
    gallery_of = {}
    for i in range(0, len(image_ids), _IN_CHUNK):
        chunk = image_ids[i:i + _IN_CHUNK]
        gallery_of.update(db.query(Image.id, Image.gallery_id).filter(Image.id.in_(chunk)).all())
        for iid, cid in (db.query(image_creators.c.image_id, image_creators.c.creator_id)
                           .filter(image_creators.c.image_id.in_(chunk)).all()):
            owners[iid].add(int(cid))

    gallery_ids = list({gid for gid in gallery_of.values() if gid is not None})
    creators_of_gallery = {}
    for i in range(0, len(gallery_ids), _IN_CHUNK):
        chunk = gallery_ids[i:i + _IN_CHUNK]
        for gid, cid in db.query(Gallery.id, Gallery.creator_id).filter(
                Gallery.id.in_(chunk), Gallery.creator_id.isnot(None)).all():
            creators_of_gallery.setdefault(gid, set()).add(int(cid))
        for gid, cid in (db.query(gallery_creators.c.gallery_id, gallery_creators.c.creator_id)
                           .filter(gallery_creators.c.gallery_id.in_(chunk)).all()):
            creators_of_gallery.setdefault(gid, set()).add(int(cid))

    for iid, gid in gallery_of.items():
        owners[iid] |= creators_of_gallery.get(gid, set())
    return owners


def _creator_image_event_rows(db: Session, since, until=None):
    """(creator_id, kind, total, is_video) for every view/seconds event inside
    the window, credited to each creator who owns the file.

    Starts from the window's events and looks up only the files they touched,
    instead of joining every creator/file pair in the library — the window is
    small, the library is not, and the old join cost ~2s on every board load.
    """
    q = (db.query(ActivityEvent.image_id, ActivityEvent.kind, func.sum(ActivityEvent.amount))
           .filter(ActivityEvent.logged_at >= since,
                   ActivityEvent.image_id.isnot(None),
                   ActivityEvent.kind.in_(("view", "seconds"))))
    if until is not None:
        q = q.filter(ActivityEvent.logged_at < until)
    rows = q.group_by(ActivityEvent.image_id, ActivityEvent.kind).all()
    if not rows:
        return []

    image_ids = {int(iid) for iid, _, _ in rows}
    owners = _creators_of_images(db, image_ids)
    ids = list(image_ids)
    is_video = {}
    for i in range(0, len(ids), _IN_CHUNK):
        is_video.update(db.query(Image.id, Image.is_video).filter(Image.id.in_(ids[i:i + _IN_CHUNK])).all())

    out = []
    for iid, kind, total in rows:
        iid = int(iid)
        if iid not in is_video:      # event for a file that no longer exists
            continue
        for cid in owners.get(iid, ()):
            out.append((cid, kind, int(total or 0), is_video[iid]))
    return out


def _creator_dwell(db: Session, since, until=None, image_rows=None):
    """Per-creator seconds-per-photo inside a window. Photos only — a 20-minute
    video and a photo studied for 20 seconds are not the same attention."""
    if image_rows is None:
        image_rows = _creator_image_event_rows(db, since, until)
    secs, views = {}, {}
    for cid, kind, total, video in image_rows:
        # Same as the SQL `is_video == False` filter: an unknown (NULL) flag
        # is not counted as a photo.
        if video is None or video:
            continue
        target = views if kind == "view" else secs
        target[cid] = target.get(cid, 0) + total

    return {
        cid: secs.get(cid, 0) / v
        for cid, v in views.items()
        if v >= MIN_DWELL_VIEWS
    }


def score_all_creators_in_period(db: Session, since, until=None) -> dict:
    """score_all_creators() restricted to events since `since`.

    `until` closes the window at the far end — needed to score a period that has
    already finished (yesterday, last month) rather than one running up to now.
    """
    image_rows = _creator_image_event_rows(db, since, until)
    sums = _creator_event_sums(db, since, until, image_rows)

    sess_q = (db.query(SessionLog.creator_id, func.count(SessionLog.id))
                .filter(SessionLog.creator_id.isnot(None), SessionLog.logged_at >= since))
    if until is not None:
        sess_q = sess_q.filter(SessionLog.logged_at < until)
    session_map = {cid: int(n or 0) for cid, n in sess_q.group_by(SessionLog.creator_id).all()}
    # A session is engagement even if nothing else was recorded for her.
    for cid in session_map:
        sums.setdefault(int(cid), {
            "views": 0, "cum": 0, "edges": 0, "image_views": 0, "view_seconds": 0,
        })

    dwell_map = _creator_dwell(db, since, until, image_rows)
    median_dwell = statistics.median(dwell_map.values()) if dwell_map else 0

    out = {}
    for cid, s in sums.items():
        dwell = dwell_map.get(cid)
        engagement = 1.0
        if dwell and median_dwell:
            engagement = max(DWELL_CLAMP[0], min(DWELL_CLAMP[1], dwell / median_dwell))

        sessions = session_map.get(cid, 0)
        volume = (
            s["view_seconds"]
            + s["cum"] * CUM_WEIGHT
            + s["edges"] * EDGE_WEIGHT
            + sessions * SESSION_WEIGHT
            + s["views"] * GALLERY_VIEW_WEIGHT
            + s["image_views"] * IMAGE_VIEW_WEIGHT
        )
        if volume <= 0:
            continue

        out[cid] = {
            "gallery_views":      s["views"],
            "image_views":        s["image_views"],
            "total_views":        s["views"] + s["image_views"],
            "total_cum":          s["cum"],
            "total_edges":        s["edges"],
            "total_view_seconds": s["view_seconds"],
            "session_count":      sessions,
            "avg_dwell_seconds":  round(dwell, 1) if dwell else None,
            "engagement_factor":  round(engagement, 2),
            "volume_score":       int(volume),
            "score":              int(volume * engagement),
        }
    out["_median_dwell"] = round(median_dwell, 1)
    return out


def score_all_galleries_in_period(db: Session, since, until=None) -> dict:
    """score_all_galleries() restricted to events since `since`."""
    totals = {}

    def bucket(gid):
        return totals.setdefault(int(gid), {"views": 0, "cum": 0, "edges": 0, "seconds": 0})

    for gid, kind, total in (
        db.query(ActivityEvent.gallery_id, ActivityEvent.kind, func.sum(ActivityEvent.amount))
          .filter(ActivityEvent.logged_at >= since,
                  *((ActivityEvent.logged_at < until,) if until is not None else ()),
                  ActivityEvent.gallery_id.isnot(None),
                  ActivityEvent.kind.in_(tuple(_GALLERY_KIND_FIELD)))
          .group_by(ActivityEvent.gallery_id, ActivityEvent.kind).all()
    ):
        bucket(gid)[_GALLERY_KIND_FIELD[kind]] += int(total or 0)

    # Watch time is recorded per file, so it reaches the gallery through its images.
    for gid, total in (
        db.query(Image.gallery_id, func.sum(ActivityEvent.amount))
          .join(ActivityEvent, ActivityEvent.image_id == Image.id)
          .filter(ActivityEvent.logged_at >= since,
                  *((ActivityEvent.logged_at < until,) if until is not None else ()),
                  ActivityEvent.kind == "seconds",
                  Image.gallery_id.isnot(None))
          .group_by(Image.gallery_id).all()
    ):
        bucket(gid)["seconds"] += int(total or 0)

    sess_map = {
        gid: int(n or 0)
        for gid, n in db.query(SessionLog.gallery_id, func.count(SessionLog.id))
                        .filter(SessionLog.gallery_id.isnot(None),
                                SessionLog.logged_at >= since,
                                *((SessionLog.logged_at < until,) if until is not None else ()))
                        .group_by(SessionLog.gallery_id).all()
    }
    for gid in sess_map:
        bucket(gid)

    out = {}
    for gid, s in totals.items():
        sess = sess_map.get(gid, 0)
        score = (
            s["seconds"]
            + s["cum"] * CUM_WEIGHT
            + s["edges"] * EDGE_WEIGHT
            + sess * SESSION_WEIGHT
            + s["views"] * GALLERY_VIEW_WEIGHT
        )
        if score <= 0:
            continue
        out[gid] = {
            "view_seconds":  s["seconds"],
            "session_count": sess,
            "score":         int(score),
        }
    return out


def score_all_images_in_period(db: Session, since, until=None) -> dict:
    """{image_id: {...components..., "score": int}} inside a window, using the
    file-level weights (a cum tap dominates, passive watch time barely counts)."""
    totals = {}
    for iid, kind, total in (
        db.query(ActivityEvent.image_id, ActivityEvent.kind, func.sum(ActivityEvent.amount))
          .filter(ActivityEvent.logged_at >= since,
                  *((ActivityEvent.logged_at < until,) if until is not None else ()),
                  ActivityEvent.image_id.isnot(None),
                  ActivityEvent.kind.in_(("view", "seconds", "cum", "edge")))
          .group_by(ActivityEvent.image_id, ActivityEvent.kind).all()
    ):
        totals.setdefault(int(iid), {"view": 0, "seconds": 0, "cum": 0, "edge": 0})[kind] += int(total or 0)

    out = {}
    for iid, s in totals.items():
        score = (
            s["cum"] * IMAGE_CUM_WEIGHT
            + s["edge"] * IMAGE_EDGE_WEIGHT
            + s["view"] * IMAGE_VIEW_WEIGHT_
            + s["seconds"] * IMAGE_SECOND_WEIGHT
        )
        if score <= 0:
            continue
        out[iid] = {
            "period_views":        s["view"],
            "period_cum":          s["cum"],
            "period_edges":        s["edge"],
            "period_view_seconds": s["seconds"],
            "score":               score,
        }
    return out


def ranked_ids(scores: dict) -> list:
    """Ids ordered best-first from any of the windowed score maps."""
    return [k for k, _ in sorted(
        ((k, v["score"]) for k, v in scores.items() if k != "_median_dwell"),
        key=lambda kv: kv[1], reverse=True,
    )]


# ── Galleries ─────────────────────────────────────────────────────────────────

def score_all_galleries(db: Session) -> dict:
    """{gallery_id: {...components..., "score": int}} for every gallery with any
    engagement signal. Same weights as creators, minus the dwell factor — a
    gallery's per-photo attention is already fully expressed by its
    image_view_seconds, so scaling by dwell would count it twice."""
    from sqlalchemy import or_

    secs_map = {
        gid: int(s or 0)
        for gid, s in db.query(Image.gallery_id, func.sum(Image.view_seconds))
                        .group_by(Image.gallery_id).all()
    }
    sess_map = {
        gid: int(n or 0)
        for gid, n in db.query(SessionLog.gallery_id, func.count(SessionLog.id))
                        .filter(SessionLog.gallery_id.isnot(None))
                        .group_by(SessionLog.gallery_id).all()
    }

    out = {}
    rows = (
        db.query(Gallery.id, Gallery.view_count, Gallery.cum_count, Gallery.edge_count)
          .filter(or_(Gallery.view_count > 0, Gallery.cum_count > 0, Gallery.edge_count > 0))
          .all()
    )
    for gid, views, cum, edges in rows:
        secs = secs_map.get(gid, 0)
        sess = sess_map.get(gid, 0)
        out[gid] = {
            "view_seconds":  secs,
            "session_count": sess,
            "score": int(
                secs
                + int(cum or 0) * CUM_WEIGHT
                + int(edges or 0) * EDGE_WEIGHT
                + sess * SESSION_WEIGHT
                + int(views or 0) * GALLERY_VIEW_WEIGHT
            ),
        }
    return out


def ranked_gallery_ids(scores: dict) -> list:
    return [gid for gid, _ in sorted(
        ((g, v["score"]) for g, v in scores.items()),
        key=lambda kv: kv[1], reverse=True,
    )]


# ── Individual photos and videos ──────────────────────────────────────────────
# Deliberately different weights from creators/galleries: for a single file, a
# cum tap is overwhelmingly the strongest statement of intent, and passive watch
# time is the weakest.
IMAGE_CUM_WEIGHT   = 500
IMAGE_EDGE_WEIGHT  = 250
IMAGE_VIEW_WEIGHT_ = 30
IMAGE_SECOND_WEIGHT = 0.1


def image_score_expr():
    """SQLAlchemy expression for a single file's Hall of Fame score."""
    return (
        func.coalesce(Image.cum_count, 0) * IMAGE_CUM_WEIGHT
        + func.coalesce(Image.edge_count, 0) * IMAGE_EDGE_WEIGHT
        + func.coalesce(Image.view_count, 0) * IMAGE_VIEW_WEIGHT_
        + func.coalesce(Image.view_seconds, 0) * IMAGE_SECOND_WEIGHT
    )


def image_score(img) -> float:
    return (
        (img.cum_count or 0) * IMAGE_CUM_WEIGHT
        + (img.edge_count or 0) * IMAGE_EDGE_WEIGHT
        + (img.view_count or 0) * IMAGE_VIEW_WEIGHT_
        + (img.view_seconds or 0) * IMAGE_SECOND_WEIGHT
    )


def image_rank(db: Session, img) -> tuple:
    """(rank, total_ranked) for one file, without scoring the whole library —
    counting how many score higher is a single query, where materialising
    hundreds of thousands of scores is not."""
    expr = image_score_expr()
    mine = image_score(img)
    higher = db.query(func.count(Image.id)).filter(expr > mine).scalar() or 0
    total  = db.query(func.count(Image.id)).filter(expr > 0).scalar() or 0
    return higher + 1, total


# ── Rank movement ─────────────────────────────────────────────────────────────

def apply_rank_movement(db: Session, entity_type: str, ordered_ids: list) -> dict:
    """Persist the current ranking and return {entity_id: places_moved}.

    Positive = climbed. The stored previous rank only updates when a rank
    actually changes, so an arrow persists until the next real movement instead
    of vanishing on the next page load.
    """
    existing = {
        r.entity_id: r
        for r in db.query(HofRank).filter(HofRank.entity_type == entity_type).all()
    }

    deltas = {}
    dirty = False
    for idx, eid in enumerate(ordered_ids):
        rank = idx + 1
        row = existing.get(eid)
        if row is None:
            # First time we've seen this entity ranked — no movement to show.
            db.add(HofRank(entity_type=entity_type, entity_id=eid,
                           rank=rank, prev_rank=None))
            dirty = True
            deltas[eid] = 0
        elif row.rank != rank:
            row.prev_rank = row.rank
            row.rank = rank
            dirty = True
            deltas[eid] = row.prev_rank - rank
        else:
            deltas[eid] = (row.prev_rank - row.rank) if row.prev_rank else 0

    if dirty:
        db.commit()
    return deltas
