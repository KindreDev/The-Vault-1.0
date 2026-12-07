"""Why a creator sits where she does on a Hall of Fame board.

The board itself only says "#1, 48,210 points". This explains the number: which
parts of the score carried her, how far ahead of (or behind) her closest rival
she finished and on what, and the actual files and galleries the points came
from. Scoring weights come from services/ranking.py, so the explanation can
never disagree with the board it explains.
"""
from collections import defaultdict

from sqlalchemy import func
from sqlalchemy.orm import Session

from models import ActivityEvent, Creator, Gallery, Image, SessionLog
from services import activity, ranking

TOP_FILES = 12
TOP_GALLERIES = 6

# Order matters: it is the order the UI lists the parts of the score.
_COMPONENTS = (
    # key, score field, weight
    ("cum",           "total_cum",          ranking.CUM_WEIGHT),
    ("edges",         "total_edges",        ranking.EDGE_WEIGHT),
    ("watch_seconds", "total_view_seconds", 1),
    ("sessions",      "session_count",      ranking.SESSION_WEIGHT),
    ("gallery_views", "gallery_views",      ranking.GALLERY_VIEW_WEIGHT),
    ("file_views",    "image_views",        ranking.IMAGE_VIEW_WEIGHT),
)


def _breakdown(entry: dict) -> list[dict]:
    """Raw amount and points for each part of one creator's score. Points are
    before the attention multiplier, which applies to the whole sum."""
    return [
        {"key": key, "amount": int(entry.get(field) or 0),
         "points": int((entry.get(field) or 0) * weight)}
        for key, field, weight in _COMPONENTS
    ]


def _file_points(cum, edges, views, seconds) -> int:
    """What one file's activity added to its creator's score, same weights."""
    return int(cum * ranking.CUM_WEIGHT + edges * ranking.EDGE_WEIGHT
               + seconds + views * ranking.IMAGE_VIEW_WEIGHT)


def _window(q, column, since, until):
    if since is not None:
        q = q.filter(column >= since)
    if until is not None:
        q = q.filter(column < until)
    return q


def _top_files(db: Session, creator_id: int, since, until) -> list[dict]:
    pairs = ranking._creator_image_pairs([creator_id])
    stats = defaultdict(lambda: {"cum": 0, "edges": 0, "views": 0, "seconds": 0})
    if since is None:
        rows = (
            db.query(Image.id, Image.cum_count, Image.edge_count, Image.view_count,
                     Image.view_seconds)
              .join(pairs, pairs.c.image_id == Image.id)
              .filter(pairs.c.creator_id == creator_id)
              .filter((func.coalesce(Image.cum_count, 0) + func.coalesce(Image.edge_count, 0)
                       + func.coalesce(Image.view_count, 0) + func.coalesce(Image.view_seconds, 0)) > 0)
              .order_by((func.coalesce(Image.cum_count, 0) * ranking.CUM_WEIGHT
                         + func.coalesce(Image.edge_count, 0) * ranking.EDGE_WEIGHT
                         + func.coalesce(Image.view_seconds, 0)
                         + func.coalesce(Image.view_count, 0) * ranking.IMAGE_VIEW_WEIGHT).desc())
              .limit(TOP_FILES)
              .all()
        )
        for iid, cum, edges, views, secs in rows:
            stats[iid] = {"cum": int(cum or 0), "edges": int(edges or 0),
                          "views": int(views or 0), "seconds": int(secs or 0)}
    else:
        field = {"cum": "cum", "edge": "edges", "view": "views", "seconds": "seconds"}
        rows = _window(
            db.query(ActivityEvent.image_id, ActivityEvent.kind, func.sum(ActivityEvent.amount))
              .join(pairs, pairs.c.image_id == ActivityEvent.image_id)
              .filter(pairs.c.creator_id == creator_id,
                      ActivityEvent.kind.in_(activity.IMAGE_KINDS)),
            ActivityEvent.logged_at, since, until,
        ).group_by(ActivityEvent.image_id, ActivityEvent.kind).all()
        for iid, kind, total in rows:
            stats[int(iid)][field[kind]] += int(total or 0)

    ranked = sorted(
        stats.items(),
        key=lambda kv: (_file_points(**kv[1]), kv[1]["cum"], kv[1]["edges"]),
        reverse=True,
    )[:TOP_FILES]
    if not ranked:
        return []
    meta = {
        r.id: r for r in db.query(Image.id, Image.filename, Image.gallery_id, Image.is_video,
                                  Image.duration)
                         .filter(Image.id.in_([iid for iid, _ in ranked])).all()
    }
    out = []
    for iid, s in ranked:
        m = meta.get(iid)
        if not m:
            continue
        out.append({
            "id": iid, "filename": m.filename, "gallery_id": m.gallery_id,
            "is_video": bool(m.is_video), **s, "points": _file_points(**s),
        })
    return out


def _top_galleries(db: Session, creator_id: int, since, until) -> list[dict]:
    gpairs = ranking._creator_gallery_pairs([creator_id])
    gallery_ids = [gid for (gid,) in db.query(gpairs.c.gallery_id)
                                       .filter(gpairs.c.creator_id == creator_id).all()]
    if not gallery_ids:
        return []
    stats = defaultdict(lambda: {"cum": 0, "edges": 0, "views": 0, "seconds": 0, "sessions": 0})

    if since is None:
        for gid, views, cum, edges in (
            db.query(Gallery.id, Gallery.view_count, Gallery.cum_count, Gallery.edge_count)
              .filter(Gallery.id.in_(gallery_ids)).all()
        ):
            s = stats[gid]
            s["views"], s["cum"], s["edges"] = int(views or 0), int(cum or 0), int(edges or 0)
        for gid, secs in (
            db.query(Image.gallery_id, func.sum(Image.view_seconds))
              .filter(Image.gallery_id.in_(gallery_ids)).group_by(Image.gallery_id).all()
        ):
            stats[gid]["seconds"] = int(secs or 0)
    else:
        field = {"gallery_view": "views", "gallery_cum": "cum", "gallery_edge": "edges"}
        for gid, kind, total in _window(
            db.query(ActivityEvent.gallery_id, ActivityEvent.kind, func.sum(ActivityEvent.amount))
              .filter(ActivityEvent.gallery_id.in_(gallery_ids),
                      ActivityEvent.kind.in_(activity.GALLERY_KINDS)),
            ActivityEvent.logged_at, since, until,
        ).group_by(ActivityEvent.gallery_id, ActivityEvent.kind).all():
            stats[int(gid)][field[kind]] += int(total or 0)
        for gid, secs in _window(
            db.query(Image.gallery_id, func.sum(ActivityEvent.amount))
              .join(ActivityEvent, ActivityEvent.image_id == Image.id)
              .filter(Image.gallery_id.in_(gallery_ids), ActivityEvent.kind == "seconds"),
            ActivityEvent.logged_at, since, until,
        ).group_by(Image.gallery_id).all():
            stats[int(gid)]["seconds"] += int(secs or 0)

    for gid, n in _window(
        db.query(SessionLog.gallery_id, func.count(SessionLog.id))
          .filter(SessionLog.gallery_id.in_(gallery_ids)),
        SessionLog.logged_at, since, until,
    ).group_by(SessionLog.gallery_id).all():
        stats[int(gid)]["sessions"] = int(n or 0)

    def points(s):
        return int(s["seconds"] + s["cum"] * ranking.CUM_WEIGHT + s["edges"] * ranking.EDGE_WEIGHT
                   + s["sessions"] * ranking.SESSION_WEIGHT + s["views"] * ranking.GALLERY_VIEW_WEIGHT)

    ranked = [kv for kv in sorted(stats.items(), key=lambda kv: points(kv[1]), reverse=True)
              if points(kv[1]) > 0][:TOP_GALLERIES]
    if not ranked:
        return []
    meta = {g.id: g for g in db.query(Gallery.id, Gallery.name, Gallery.cover_thumb)
                               .filter(Gallery.id.in_([gid for gid, _ in ranked])).all()}
    return [
        {"id": gid, "name": meta[gid].name, "cover_thumb": meta[gid].cover_thumb,
         **s, "points": points(s)}
        for gid, s in ranked if gid in meta
    ]


def _by_day(db: Session, creator_id: int, since, until) -> list[dict]:
    """Points per local calendar day inside the window, so a week or month shows
    whether she won on one huge night or by showing up every day."""
    days = defaultdict(int)

    def add(ts, pts):
        if ts is not None and pts:
            days[activity.utc_naive_to_local(ts).date().isoformat()] += pts

    gpairs = ranking._creator_gallery_pairs([creator_id])
    gweight = {"gallery_view": ranking.GALLERY_VIEW_WEIGHT, "gallery_cum": ranking.CUM_WEIGHT,
               "gallery_edge": ranking.EDGE_WEIGHT}
    for ts, kind, amount in _window(
        db.query(ActivityEvent.logged_at, ActivityEvent.kind, ActivityEvent.amount)
          .join(gpairs, gpairs.c.gallery_id == ActivityEvent.gallery_id)
          .filter(gpairs.c.creator_id == creator_id,
                  ActivityEvent.kind.in_(activity.GALLERY_KINDS)),
        ActivityEvent.logged_at, since, until,
    ).all():
        add(ts, (amount or 0) * gweight[kind])

    ipairs = ranking._creator_image_pairs([creator_id])
    iweight = {"view": ranking.IMAGE_VIEW_WEIGHT, "seconds": 1}
    for ts, kind, amount in _window(
        db.query(ActivityEvent.logged_at, ActivityEvent.kind, ActivityEvent.amount)
          .join(ipairs, ipairs.c.image_id == ActivityEvent.image_id)
          .filter(ipairs.c.creator_id == creator_id,
                  ActivityEvent.kind.in_(tuple(iweight))),
        ActivityEvent.logged_at, since, until,
    ).all():
        add(ts, (amount or 0) * iweight[kind])

    for (ts,) in _window(
        db.query(SessionLog.logged_at).filter(SessionLog.creator_id == creator_id),
        SessionLog.logged_at, since, until,
    ).all():
        add(ts, ranking.SESSION_WEIGHT)

    return [{"date": d, "points": int(p)} for d, p in sorted(days.items())]


def creator_report(db: Session, creator_id: int, period: str = "all", ago: int = 0) -> dict | None:
    since, until = activity.period_bounds(period, ago)
    if since is None:
        scores = ranking.score_all_creators(db)
        order = ranking.ranked_creator_ids(scores)
    else:
        scores = ranking.score_all_creators_in_period(db, since, until)
        order = ranking.ranked_ids(scores)
    median_dwell = scores.get("_median_dwell")

    mine = scores.get(creator_id)
    if not mine or creator_id not in order:
        return {"ranked": False, "period": period, "ago": ago}
    rank = order.index(creator_id) + 1

    # The rival is whoever the comparison is about: the runner-up when she won,
    # otherwise the creator one place above her.
    rival_id = None
    if rank == 1 and len(order) > 1:
        rival_id = order[1]
    elif rank > 1:
        rival_id = order[rank - 2]
    rival = None
    if rival_id is not None:
        r = scores[rival_id]
        name = db.query(Creator.name).filter(Creator.id == rival_id).scalar()
        rival = {
            "id": rival_id, "name": name, "rank": order.index(rival_id) + 1,
            "score": r["score"], "engagement_factor": r["engagement_factor"],
            "breakdown": _breakdown(r),
        }

    return {
        "ranked": True,
        "period": period,
        "ago": ago,
        "rank": rank,
        "total_ranked": len(order),
        "score": mine["score"],
        "volume_score": mine["volume_score"],
        "engagement_factor": mine["engagement_factor"],
        "avg_dwell_seconds": mine.get("avg_dwell_seconds"),
        "median_dwell": median_dwell,
        "breakdown": _breakdown(mine),
        "rival": rival,
        "gap": abs(mine["score"] - rival["score"]) if rival else None,
        "top_files": _top_files(db, creator_id, since, until),
        "top_galleries": _top_galleries(db, creator_id, since, until),
        "by_day": _by_day(db, creator_id, since, until) if period in ("week", "month") else [],
    }
