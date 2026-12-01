"""Dashboard: saved layout and the optional widgets' data.

Every widget returns plain cards. Files and galleries share one shape per kind
so the frontend renders them with the same card component; the frontend owns
all wording (it translates), the backend only sends numbers and names.

Shuffled widgets take a `seed`. Seed 0 means "today": the same picks all day,
new ones tomorrow. Any other seed is a manual reshuffle.
"""
import json
import os
import random
import shutil
import threading
import time
from datetime import date, datetime, timedelta

from sqlalchemy import case, func, or_, select
from sqlalchemy.orm import Session

from models import (
    Creator, DashboardPrefs, Funscript, Gallery, Image, LibraryRoot, gallery_creators, image_tags,
)

# ── Small TTL cache ───────────────────────────────────────────────────────────
_cache: dict = {}
_lock = threading.Lock()


def _cached(key, compute, seconds: int):
    now = time.monotonic()
    with _lock:
        hit = _cache.get(key)
        if hit and now - hit[0] < seconds:
            return hit[1]
    value = compute()
    with _lock:
        _cache[key] = (time.monotonic(), value)
    return value


def _rng(seed: int, salt: str) -> random.Random:
    base = seed if seed else date.today().toordinal()
    return random.Random(f"{salt}:{base}")


# ── Cards ─────────────────────────────────────────────────────────────────────
def _file_cards(db: Session, ids: list[int], extra: dict | None = None) -> list[dict]:
    if not ids:
        return []
    rows = {img.id: (img, name) for img, name in (
        db.query(Image, Gallery.name).join(Gallery, Gallery.id == Image.gallery_id)
          .filter(Image.id.in_(ids)).all()
    )}
    out = []
    for iid in ids:
        if iid not in rows:
            continue
        img, gallery_name = rows[iid]
        out.append({
            "kind": "video" if img.is_video else "image", "id": img.id, "filename": img.filename,
            "gallery_id": img.gallery_id, "gallery_name": gallery_name, "is_video": bool(img.is_video),
            "duration": img.duration, "rating": img.rating or 0, "cum_count": img.cum_count or 0,
            "edge_count": img.edge_count or 0, "view_count": img.view_count or 0,
            **((extra or {}).get(iid) or {}),
        })
    return out


def _gallery_cards(db: Session, ids: list[int], extra: dict | None = None) -> list[dict]:
    if not ids:
        return []
    rows = {g.id: (g, cname) for g, cname in (
        db.query(Gallery, Creator.name).outerjoin(Creator, Creator.id == Gallery.creator_id)
          .filter(Gallery.id.in_(ids)).all()
    )}
    out = []
    for gid in ids:
        if gid not in rows:
            continue
        g, creator_name = rows[gid]
        out.append({
            "kind": "gallery", "id": g.id, "name": g.name, "cover_thumb": g.cover_thumb,
            "image_count": g.image_count or 0, "creator_name": creator_name, "rating": g.rating or 0,
            **((extra or {}).get(gid) or {}),
        })
    return out


def _sample(rng: random.Random, ids: list, n: int) -> list:
    ids = list(ids)
    return ids if len(ids) <= n else rng.sample(ids, n)


def _live_gallery_filter():
    return (Gallery.is_missing.is_(False)) | (Gallery.is_missing.is_(None))


# ── On this day ───────────────────────────────────────────────────────────────
# File dates before this are camera/zip defaults (1969, 1979, 1980), not real.
FIRST_REAL_YEAR = 2005


def on_this_day(db: Session, seed: int = 0, limit: int = 36) -> dict:
    """Files whose date modified falls on today's day in an earlier year, plus
    the galleries most of that day's files came from. Falls back to galleries
    whose subscription period is this month in an earlier year."""
    today = date.today()

    def compute():
        md, rng = today.strftime("%m-%d"), _rng(seed, "otd")
        year_col = func.substr(Image.file_modified_at, 1, 4)
        rows = (db.query(Image.id, Image.gallery_id, year_col)
                  .join(Gallery, Gallery.id == Image.gallery_id)
                  .filter(func.substr(Image.file_modified_at, 6, 5) == md,
                          year_col.between(str(FIRST_REAL_YEAR), str(today.year - 1)),
                          _live_gallery_filter())
                  .all())
        if rows:
            by_year: dict[int, list] = {}
            for iid, gid, y in rows:
                by_year.setdefault(int(y), []).append((iid, gid))
            items = []
            for year in sorted(by_year, reverse=True):
                hits = by_year[year]
                per_gallery: dict[int, int] = {}
                for _, gid in hits:
                    per_gallery[gid] = per_gallery.get(gid, 0) + 1
                # Every year gets a turn: its biggest gallery of the day plus a
                # couple of files, so old years aren't crowded out by new ones.
                top_galleries = [g for g, n in sorted(per_gallery.items(), key=lambda kv: -kv[1]) if n >= 3][:1]
                items += _gallery_cards(db, top_galleries,
                                        {g: {"year": year, "day_files": per_gallery[g]} for g in top_galleries})
                files = _sample(rng, [iid for iid, _ in hits], 3 if not top_galleries else 2)
                items += _file_cards(db, files, {i: {"year": year} for i in files})
            return {"mode": "day", "items": items[:limit]}

        ids = [gid for (gid,) in db.query(Gallery.id).filter(
            Gallery.period_month == today.month, Gallery.period_year < today.year,
            Gallery.image_count > 0, _live_gallery_filter()).all()]
        picks = _sample(rng, ids, limit)
        cards = _gallery_cards(db, picks)
        for c in cards:
            c["year"] = db.query(Gallery.period_year).filter(Gallery.id == c["id"]).scalar()
        cards.sort(key=lambda c: -(c["year"] or 0))
        return {"mode": "month", "items": cards}

    return _cached(("otd", today.isoformat(), seed, limit), compute, 3600)


# ── Forgotten favorites ───────────────────────────────────────────────────────
def forgotten_favorites(db: Session, seed: int = 0, limit: int = 36) -> list[dict]:
    """Files you rated 9+ or came to that you haven't opened in six months."""
    cutoff = datetime.utcnow() - timedelta(days=180)
    ids = [iid for (iid,) in (
        db.query(Image.id).join(Gallery, Gallery.id == Image.gallery_id)
          .filter(or_(Image.rating >= 9, Image.cum_count > 0),
                  or_(Image.last_viewed_at.is_(None), Image.last_viewed_at < cutoff),
                  _live_gallery_filter())
          .all()
    )]
    picks = _sample(_rng(seed, "forgotten"), ids, limit)
    last = dict(db.query(Image.id, Image.last_viewed_at).filter(Image.id.in_(picks)).all()) if picks else {}
    return _file_cards(db, picks, {i: {"last_viewed_at": last[i].isoformat() if last.get(i) else None}
                                   for i in picks})


# ── Unfinished galleries ──────────────────────────────────────────────────────
def unfinished_galleries(db: Session, limit: int = 36) -> list[dict]:
    """Galleries you started but saw less than 80% of, most recent first."""
    def compute():
        seen = func.sum(case((Image.view_count > 0, 1), else_=0))
        total = func.count(Image.id)
        rows = (db.query(Image.gallery_id, total, seen, func.max(Image.last_viewed_at))
                  .group_by(Image.gallery_id)
                  .having(total >= 5, seen >= 1, seen < total * 0.8)
                  .order_by(func.max(Image.last_viewed_at).desc())
                  .limit(300).all())
        live = {gid for (gid,) in db.query(Gallery.id).filter(
            Gallery.id.in_([r[0] for r in rows]), _live_gallery_filter()).all()} if rows else set()
        rows = [r for r in rows if r[0] in live][:limit]
        return _gallery_cards(db, [r[0] for r in rows], {r[0]: {"seen": int(r[2]), "total": int(r[1])} for r in rows})
    return _cached(("unfinished", limit), compute, 120)


# ── Never touched ─────────────────────────────────────────────────────────────
def never_touched(db: Session, seed: int = 0, limit: int = 36) -> list[dict]:
    ids = [gid for (gid,) in db.query(Gallery.id).filter(
        func.coalesce(Gallery.view_count, 0) == 0, Gallery.image_count > 0,
        or_(Gallery.is_mix.is_(False), Gallery.is_mix.is_(None)), _live_gallery_filter()).all()]
    return _gallery_cards(db, _sample(_rng(seed, "untouched"), ids, limit))


# ── Tag of the day ────────────────────────────────────────────────────────────
def tag_of_the_day(db: Session, seed: int = 0, limit: int = 36) -> dict:
    """One tag from your taste profile per day, with files that have it."""
    from services import tag_insights
    pool = [r for r in tag_insights.taste_profile(db)[:30] if r["lift"] >= 1.15]
    if not pool:
        pool = [{**r, "lift": None} for r in tag_insights.top_tags(db, 30)]
    if not pool:
        return {"tag": None, "items": []}
    rng = _rng(seed, "tagday")
    pick = pool[rng.randrange(len(pool))]
    ids = [iid for (iid,) in (
        db.query(image_tags.c.image_id).join(Image, Image.id == image_tags.c.image_id)
          .join(Gallery, Gallery.id == Image.gallery_id)
          .filter(image_tags.c.tag_id == pick["id"], _live_gallery_filter())
          .limit(20000).all()
    )]
    return {"tag": {"id": pick["id"], "name": pick["name"], "lift": pick.get("lift")},
            "items": _file_cards(db, _sample(rng, ids, limit))}


# ── Creators ──────────────────────────────────────────────────────────────────
def new_from_favorites(db: Session, limit: int = 36) -> list[dict]:
    """Newest galleries linked to a favorite creator or character."""
    favs = select(Creator.id).where(Creator.is_favorite.is_(True))
    ids = [gid for (gid,) in (
        db.query(Gallery.id)
          .join(gallery_creators, gallery_creators.c.gallery_id == Gallery.id)
          .filter(gallery_creators.c.creator_id.in_(favs), Gallery.image_count > 0, _live_gallery_filter())
          .group_by(Gallery.id).order_by(func.max(Gallery.created_at).desc()).limit(limit).all()
    )]
    added = dict(db.query(Gallery.id, Gallery.created_at).filter(Gallery.id.in_(ids)).all()) if ids else {}
    return _gallery_cards(db, ids, {g: {"created_at": added[g].isoformat() if added.get(g) else None} for g in ids})


def neglected_creators(db: Session, limit: int = 36) -> list[dict]:
    """Creators you own lots of but haven't opened in 90 days, biggest first."""
    def compute():
        cutoff = datetime.utcnow() - timedelta(days=90)
        rows = (db.query(gallery_creators.c.creator_id, func.count(Image.id), func.max(Image.last_viewed_at))
                  .join(Image, Image.gallery_id == gallery_creators.c.gallery_id)
                  .group_by(gallery_creators.c.creator_id).all())
        stale = {cid: (n, last) for cid, n, last in rows if last is None or last < cutoff}
        if not stale:
            return []
        creators = (db.query(Creator).filter(Creator.id.in_(list(stale)),
                                             or_(Creator.creator_type.is_(None), Creator.creator_type != "character"))
                      .all())
        creators.sort(key=lambda c: -stale[c.id][0])
        return [{"kind": "creator", "id": c.id, "name": c.name, "title": c.title, "creator_type": c.creator_type,
                 "avatar_path": c.avatar_path, "files": int(stale[c.id][0]),
                 "last_viewed_at": stale[c.id][1].isoformat() if stale[c.id][1] else None}
                for c in creators[:limit]]
    return _cached(("neglected", limit), compute, 300)


# ── Recently rated ────────────────────────────────────────────────────────────
def recently_rated(db: Session, limit: int = 36) -> list[dict]:
    """Files and galleries by the last time their rating was set. Ratings set
    before rated_at existed fall back to their curation time."""
    def stamp(model):
        return func.coalesce(model.rated_at, model.curated_at)
    files = (db.query(Image.id, stamp(Image)).filter(Image.rating > 0, stamp(Image).isnot(None))
               .order_by(stamp(Image).desc()).limit(limit).all())
    galleries = (db.query(Gallery.id, stamp(Gallery)).filter(Gallery.rating > 0, stamp(Gallery).isnot(None))
                   .order_by(stamp(Gallery).desc()).limit(limit).all())
    merged = sorted([("f", i, s) for i, s in files] + [("g", i, s) for i, s in galleries],
                    key=lambda r: r[2], reverse=True)[:limit]
    file_cards = {c["id"]: c for c in _file_cards(db, [i for k, i, _ in merged if k == "f"])}
    gallery_cards = {c["id"]: c for c in _gallery_cards(db, [i for k, i, _ in merged if k == "g"])}
    out = []
    for kind, iid, when in merged:
        card = (file_cards if kind == "f" else gallery_cards).get(iid)
        if card:
            out.append({**card, "rated_at": when.isoformat() if hasattr(when, "isoformat") else when})
    return out


# ── Funscripts ────────────────────────────────────────────────────────────────
def _scripted_video_filter():
    linked = select(Funscript.source_image_id).where(Funscript.source_image_id.isnot(None))
    return Image.is_video.is_(True) & or_(Image.funscript_path.isnot(None), Image.id.in_(linked))


def unplayed_scripted_videos(db: Session, seed: int = 0, limit: int = 36) -> list[dict]:
    ids = [iid for (iid,) in (
        db.query(Image.id).join(Gallery, Gallery.id == Image.gallery_id)
          .filter(_scripted_video_filter(), func.coalesce(Image.view_count, 0) == 0, _live_gallery_filter())
          .all()
    )]
    return _file_cards(db, _sample(_rng(seed, "unplayed-scripts"), ids, limit))


def top_scripted_videos(db: Session, limit: int = 36) -> list[dict]:
    from services import ranking
    score = (func.coalesce(Image.cum_count, 0) * ranking.IMAGE_CUM_WEIGHT
             + func.coalesce(Image.edge_count, 0) * ranking.IMAGE_EDGE_WEIGHT
             + func.coalesce(Image.view_count, 0) * ranking.IMAGE_VIEW_WEIGHT_
             + func.coalesce(Image.view_seconds, 0) * ranking.IMAGE_SECOND_WEIGHT)
    ids = [iid for iid, _ in (
        db.query(Image.id, score).join(Gallery, Gallery.id == Image.gallery_id)
          .filter(_scripted_video_filter(), score > 0, _live_gallery_filter())
          .order_by(score.desc()).limit(limit).all()
    )]
    return _file_cards(db, ids)


def _script_name(script) -> str:
    name = script.title or script.name or ""
    return name[:-len(".funscript")] if name.lower().endswith(".funscript") else name


def top_scripts(db: Session, limit: int = 36) -> list[dict]:
    """Most played funscripts; favorites and ratings break ties."""
    scripts = (db.query(Funscript)
                 .filter(or_(Funscript.play_count > 0, Funscript.is_favorite.is_(True),
                             Funscript.rating > 0, Funscript.last_played_at.isnot(None)))
                 .order_by(Funscript.play_count.desc(), Funscript.is_favorite.desc(),
                           func.coalesce(Funscript.rating, 0).desc(), Funscript.last_played_at.desc())
                 .limit(limit).all())
    return [{"kind": "script", "id": s.id, "name": _script_name(s), "source_image_id": s.source_image_id,
             "duration": s.duration, "intensity": s.intensity, "play_count": s.play_count or 0,
             "rating": s.rating or 0, "is_favorite": bool(s.is_favorite)} for s in scripts]


# ── Disk usage ────────────────────────────────────────────────────────────────
def _drive_of(path: str) -> str:
    drive = os.path.splitdrive(os.path.abspath(path or ""))[0]
    return (drive.upper() + "\\") if drive else os.path.abspath(os.sep)


def disk_usage(db: Session) -> list[dict]:
    """Only the drives the Vault uses: library folders and its data folder."""
    def compute():
        from database import DATA_DIR
        roles: dict[str, set] = {}
        for (path,) in db.query(LibraryRoot.path).filter(LibraryRoot.enabled.is_(True)).all():
            roles.setdefault(_drive_of(path), set()).add("library")
        roles.setdefault(_drive_of(DATA_DIR), set()).add("data")
        media = {}
        for prefix, size in (db.query(func.upper(func.substr(Image.file_path, 1, 2)), func.sum(Image.file_size))
                               .group_by(func.upper(func.substr(Image.file_path, 1, 2))).all()):
            if prefix:
                media[prefix + "\\"] = int(size or 0)
        out = []
        for drive, kinds in sorted(roles.items()):
            try:
                usage = shutil.disk_usage(drive)
            except OSError:
                continue
            out.append({"drive": drive.rstrip("\\"), "roles": sorted(kinds), "total": usage.total,
                        "used": usage.used, "free": usage.free, "vault_media": media.get(drive, 0)})
        return out
    return _cached("disk", compute, 600)


# ── Layout and preferences ────────────────────────────────────────────────────
HOROSCOPE_SOURCES = ("templates", "erika")
MAX_LAYOUT_BYTES = 64 * 1024


def prefs_row(db: Session) -> DashboardPrefs:
    row = db.query(DashboardPrefs).filter(DashboardPrefs.id == 1).first()
    if not row:
        row = DashboardPrefs(id=1, horoscope_source="templates")
        db.add(row)
        db.commit()
        db.refresh(row)
    return row


def get_layout(db: Session):
    row = prefs_row(db)
    if not row.layout_json:
        return None
    try:
        return json.loads(row.layout_json)
    except ValueError:
        return None


def save_layout(db: Session, layout) -> dict:
    if layout is not None and not isinstance(layout, dict):
        raise ValueError("layout must be an object")
    raw = json.dumps(layout) if layout is not None else None
    if raw and len(raw) > MAX_LAYOUT_BYTES:
        raise ValueError("layout is too large")
    row = prefs_row(db)
    row.layout_json = raw
    db.commit()
    return {"layout": layout}


def get_prefs(db: Session) -> dict:
    row = prefs_row(db)
    return {"horoscope_source": row.horoscope_source or "templates"}


def set_prefs(db: Session, horoscope_source: str | None = None) -> dict:
    row = prefs_row(db)
    if horoscope_source is not None:
        if horoscope_source not in HOROSCOPE_SOURCES:
            raise ValueError(f"horoscope_source must be one of {', '.join(HOROSCOPE_SOURCES)}")
        if horoscope_source != row.horoscope_source:
            row.horoscope_source = horoscope_source
            row.horoscope_date = None      # a new source writes a fresh reading
            row.horoscope_text = None
    db.commit()
    return get_prefs(db)
