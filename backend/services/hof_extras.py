"""Extra Hall of Fame boards that follow the main page's period controls.

- Tag board: tags ranked against each other by how much you goon to files that
  have them (content and looks tags only, baseline tags never rank).
- Subscription-period board: best photos, videos and galleries from galleries
  of one paid month (gallery period_month / period_year).

Both score files exactly like the Media Hall of Fame: lifetime counters for
all time, activity events for day / week / month windows.
"""
import heapq

from sqlalchemy import func
from sqlalchemy.orm import Session

from models import Creator, Gallery, Image, image_tags
from services import activity, ranking, tag_insights


def _file_scores(db: Session, period: str, ago: int) -> dict[int, dict]:
    """{image_id: {score, cum, edges, views, secs}} for the period."""
    since, until = activity.period_bounds(period, ago)
    if since is None:
        score = (func.coalesce(Image.cum_count, 0) * ranking.IMAGE_CUM_WEIGHT
                 + func.coalesce(Image.edge_count, 0) * ranking.IMAGE_EDGE_WEIGHT
                 + func.coalesce(Image.view_count, 0) * ranking.IMAGE_VIEW_WEIGHT_
                 + func.coalesce(Image.view_seconds, 0) * ranking.IMAGE_SECOND_WEIGHT)
        return {iid: {"score": float(s), "cum": c or 0, "edges": e or 0, "views": v or 0, "secs": sec or 0}
                for iid, s, c, e, v, sec in db.query(
                    Image.id, score, Image.cum_count, Image.edge_count, Image.view_count, Image.view_seconds,
                ).filter(score > 0).all()}
    return {iid: {"score": float(s["score"]), "cum": s["period_cum"], "edges": s["period_edges"],
                  "views": s["period_views"], "secs": s["period_view_seconds"]}
            for iid, s in ranking.score_all_images_in_period(db, since, until).items()}


def _chunks(ids: list, size: int = 900):
    for i in range(0, len(ids), size):
        yield ids[i:i + size]


# ── Tag board ─────────────────────────────────────────────────────────────────
COVER_CANDIDATES = 40


def tag_ranking(db: Session, period: str = "all", ago: int = 0, limit: int = 30) -> list[dict]:
    scores = _file_scores(db, period, ago)
    if not scores:
        return []
    roles = tag_insights.tag_roles(db)
    ranked = {tid for tid, meta in roles.items() if meta["role"] in tag_insights.RANKED_ROLES}
    board: dict[int, dict] = {}
    for chunk in _chunks(list(scores)):
        for tid, iid in db.query(image_tags.c.tag_id, image_tags.c.image_id).filter(
                image_tags.c.image_id.in_(chunk)).all():
            if tid not in ranked:
                continue
            s = scores[iid]
            row = board.setdefault(tid, {"score": 0.0, "files": 0, "cum": 0, "edges": 0, "views": 0, "tops": []})
            row["score"] += s["score"]
            row["files"] += 1
            row["cum"] += s["cum"]
            row["edges"] += s["edges"]
            row["views"] += s["views"]
            # Keep each tag's few best files so the cover can skip repeats.
            heapq.heappush(row["tops"], (s["score"], iid))
            if len(row["tops"]) > COVER_CANDIDATES:
                heapq.heappop(row["tops"])
    top = sorted(board.items(), key=lambda kv: kv[1]["score"], reverse=True)[:limit]
    # Cover art: each tag's best file that a higher-ranked tag isn't already
    # showing, so panties and underwear don't wear the same picture.
    used: set[int] = set()
    for _, r in top:
        ranked_files = [iid for _, iid in sorted(r["tops"], reverse=True)]
        r["best"] = next((iid for iid in ranked_files if iid not in used), ranked_files[0] if ranked_files else None)
        used.add(r["best"])
    best_meta = dict(db.query(Image.id, Image.is_video).filter(
        Image.id.in_([r["best"] for _, r in top])).all()) if top else {}
    return [{"id": tid, "rank": n + 1, "name": roles[tid]["name"], "category": roles[tid]["category"],
             "score": round(r["score"]), "files": r["files"], "cum_count": r["cum"], "edge_count": r["edges"],
             "view_count": r["views"], "best_image_id": r["best"], "best_is_video": bool(best_meta.get(r["best"]))}
            for n, (tid, r) in enumerate(top)]


# ── Subscription-period board ─────────────────────────────────────────────────
def period_options(db: Session) -> list[dict]:
    rows = (db.query(Gallery.period_year, Gallery.period_month, func.count(Gallery.id))
              .filter(Gallery.period_year.isnot(None), Gallery.period_month.isnot(None))
              .group_by(Gallery.period_year, Gallery.period_month)
              .order_by(Gallery.period_year.desc(), Gallery.period_month.desc()).all())
    from datetime import date
    today = date.today()
    return [{"year": y, "month": m, "galleries": n} for y, m, n in rows if (y, m) <= (today.year, today.month)]


def subscription_period_board(db: Session, year: int, month: int, period: str = "all",
                              ago: int = 0, limit: int = 30) -> dict:
    gallery_ids = {gid for (gid,) in db.query(Gallery.id).filter(
        Gallery.period_year == year, Gallery.period_month == month).all()}
    empty = {"photos": [], "videos": [], "galleries": [], "galleries_in_period": len(gallery_ids)}
    if not gallery_ids:
        return empty
    scores = _file_scores(db, period, ago)
    meta = {}
    for chunk in _chunks(list(scores)):
        for iid, gid, filename, is_video, duration in db.query(
                Image.id, Image.gallery_id, Image.filename, Image.is_video, Image.duration).filter(
                Image.id.in_(chunk)).all():
            if gid in gallery_ids:
                meta[iid] = (gid, filename, bool(is_video), duration)
    if not meta:
        return empty
    ordered = sorted(meta, key=lambda i: scores[i]["score"], reverse=True)

    def media(iid):
        s, (gid, filename, is_video, duration) = scores[iid], meta[iid]
        return {"id": iid, "filename": filename, "gallery_id": gid, "is_video": is_video, "duration": duration,
                "view_count": s["views"], "cum_count": s["cum"], "edge_count": s["edges"], "score": round(s["score"])}

    gallery_scores: dict[int, dict] = {}
    for iid in ordered:
        s, gid = scores[iid], meta[iid][0]
        g = gallery_scores.setdefault(gid, {"score": 0.0, "views": 0, "cum": 0})
        g["score"] += s["score"]
        g["views"] += s["views"]
        g["cum"] += s["cum"]
    top_galleries = sorted(gallery_scores, key=lambda g: gallery_scores[g]["score"], reverse=True)[:limit]
    rows = {g.id: (g, cname) for g, cname in db.query(Gallery, Creator.name).outerjoin(
        Creator, Creator.id == Gallery.creator_id).filter(Gallery.id.in_(top_galleries)).all()}
    galleries = [{"id": gid, "name": rows[gid][0].name, "cover_thumb": rows[gid][0].cover_thumb,
                  "creator_name": rows[gid][1], "view_count": gallery_scores[gid]["views"],
                  "cum_count": gallery_scores[gid]["cum"], "score": round(gallery_scores[gid]["score"])}
                 for gid in top_galleries if gid in rows]
    return {"photos": [media(i) for i in ordered if not meta[i][2]][:limit],
            "videos": [media(i) for i in ordered if meta[i][2]][:limit],
            "galleries": galleries, "galleries_in_period": len(gallery_ids)}
