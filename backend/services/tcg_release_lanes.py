"""Fresh-arrival and back-catalogue lanes for monthly TCG releases.

A monthly release otherwise only reprints cards that are already published.
These two lanes print cards for the first time:

- Fresh: content from the subscription period two months before the release
  (paid in October, delivered through November, printed in the December
  release), plus late deliveries from the few periods before it that never
  got a card.
- Back catalogue: older library pictures that never got a card at all.

New content has no views, ratings or cums yet, so each lane ranks its picks by
a quality score (starred and "your type" tags, rare tags, how much you enjoy
the creator, resolution, BTS/phone evidence, a seeded random nudge) and hands
out the lane's share of the release's exact rarity quotas from the top down.
"""
from __future__ import annotations

import hashlib
import json
import math
import os
import random
import re
from collections import Counter, defaultdict
from datetime import datetime, timedelta
from statistics import median

from sqlalchemy import func
from sqlalchemy.orm import Session

from models import Card, CardType, Creator, Gallery, Image, LibraryRoot, gallery_creators
from services.personal_value import build_personal_value_context, evaluate_personal_value
from services.scanner import period_from_folder_names, read_image_header

FRESH_SHARE = 0.30
BACK_CATALOGUE_SHARE = 0.15
# Paid month -> printed in the release two months later, once it has all arrived.
FRESH_PERIOD_LAG_MONTHS = 2
# Late deliveries from up to this many older periods still count as fresh.
FRESH_LATE_PERIODS = 3
# Without a dated folder, a picture must be modified no earlier than this many
# days before its gallery's period started (stops old sets that were only
# scanned now from passing as new).
FRESH_MTIME_SLACK_DAYS = 31
FRESH_SHORTLIST_FACTOR = 4
BACK_CATALOGUE_SAMPLE_FACTOR = 12
LANE_GALLERY_CAP = 8
# Lane cards per creator may use this share of the release-wide creator cap,
# leaving the rest for the normal reprint pool.
LANE_CREATOR_SHARE_OF_CAP = 0.6
RELEASE_CREATOR_CAP = 0.12
# No creator takes more than this share of one lane, however much they posted.
LANE_CREATOR_SHARE = 0.15

REAL_CREATOR_TYPES = ("cosplayer", "ethot", "artist", "actress")
CREATOR_CARD_TYPES = REAL_CREATOR_TYPES + ("custom",)
LANE_TYPE_ORDER = ("collab", "gallery", "character", "creator", "cosplay", "scene")
SHORTFALL_TYPE_ORDER = ("scene", "cosplay", "creator", "character", "gallery", "collab")
STORAGE_TYPES = {
    "scene": CardType.image, "gallery": CardType.gallery, "creator": CardType.creator,
    "character": CardType.creator, "cosplay": CardType.variant, "collab": CardType.collab,
}
LANE_RARITIES = ("UR", "SR", "R", "C")

RARE_TAG_SHARE = 0.02
RARE_TAG_POINTS_MAX = 8.0
BTS_PENALTY = 10.0
PHONE_PENALTY = 6.0
CAMERA_BONUS = 3.0
RANDOM_SPREAD = 6.0
FLOOR_BONUS = {"R": 6.0, "SR": 12.0, "UR": 20.0}

BTS_FOLDER_RE = re.compile(
    r"(?<![a-z])(bts|backstages?|behind[\s._-]*the[\s._-]*scenes|phone|selfies?)(?![a-z])"
    # "Extra"/"Preview" are ordinary words in set names ("Extra Large"), so
    # they only count as the whole folder name ("Extras", "previews 2").
    r"|^[\W_]*(extras?|previews?)[\W_\d]*$"
    # "<Set> Mobile" is the phone-resolution copy of an HQ set; "Mobile Suit"
    # (not at the end) stays untouched.
    r"|(?<![a-z])mobile[\W_\d]*$",
    re.IGNORECASE,
)
PHONE_MAKES = (
    "apple", "samsung", "google", "xiaomi", "redmi", "poco", "huawei", "honor", "oneplus", "oppo",
    "vivo", "realme", "motorola", "nothing", "zte", "nubia", "asus", "lge", "lg electronics", "htc",
    "nokia", "hmd global", "tecno", "infinix", "meizu", "lenovo", "sharp", "fairphone", "blackberry",
)
CAMERA_MAKES = (
    "canon", "nikon", "fujifilm", "panasonic", "olympus", "om digital", "leica", "pentax", "ricoh",
    "hasselblad", "sigma", "phase one", "sony",
)
SONY_PHONE_MODEL = re.compile(r"^(xq-|so-|sov|g8|h8|h9|j8|j9|e6|f8)|xperia", re.IGNORECASE)
PHONE_MODEL = re.compile(r"iphone|ipad|pixel|galaxy|^sm-|redmi|xperia", re.IGNORECASE)


def _shift_month(year: int, month: int, delta: int) -> tuple[int, int]:
    index = year * 12 + (month - 1) + delta
    return index // 12, index % 12 + 1


def feature_period(year: int, month: int) -> tuple[int, int]:
    """The subscription period whose content the (year, month) release features."""
    return _shift_month(year, month, -FRESH_PERIOD_LAG_MONTHS)


def camera_kind(make: str | None, model: str | None) -> str | None:
    """"phone", "camera", or None when the EXIF says nothing useful."""
    make_l = (make or "").strip().lower()
    model_l = (model or "").strip().lower()
    if not make_l and not model_l:
        return None
    if make_l.startswith("sony"):
        return "phone" if SONY_PHONE_MODEL.search(model_l) else "camera"
    if PHONE_MODEL.search(model_l):
        return "phone"
    if make_l.startswith("samsung") and model_l.startswith("nx"):
        return "camera"
    if any(make_l.startswith(name) for name in PHONE_MAKES):
        return "phone"
    if any(make_l.startswith(name) for name in CAMERA_MAKES):
        return "camera"
    return None


def _hash_unit(*parts) -> float:
    raw = "|".join(str(part) for part in parts).encode("utf-8")
    return int.from_bytes(hashlib.blake2b(raw, digest_size=8).digest(), "big") / float(2**64)


def _largest_remainder(total: int, weights: dict[str, float], caps: dict[str, int] | None = None) -> dict[str, int]:
    """Split `total` by weight, never above a cap, moving leftovers to keys with room."""
    keys = list(weights)
    weight_total = sum(weights.values()) or 1.0
    raw = {key: total * weights[key] / weight_total for key in keys}
    counts = {key: int(math.floor(raw[key])) for key in keys}
    if caps:
        counts = {key: min(counts[key], caps.get(key, 0)) for key in keys}
    for key in sorted(keys, key=lambda item: -(raw[item] - math.floor(raw[item]))):
        if sum(counts.values()) >= total:
            break
        if not caps or counts[key] < caps.get(key, 0):
            counts[key] += 1
    while sum(counts.values()) < total:
        room = [key for key in keys if not caps or counts[key] < caps.get(key, 0)]
        if not room:
            break
        for key in room:
            if sum(counts.values()) >= total:
                break
            counts[key] += 1
    return counts


class ReleaseLanes:
    """Gathers and scores both lanes once; `select(scale)` builds the picks."""

    def __init__(self, db: Session, *, year: int, month: int, target: int,
                 type_targets: dict[str, int], rarity_targets: dict[str, int],
                 existing_source_keys: set[str], seed: str, threshold: float):
        self.db = db
        self.year, self.month = year, month
        self.target = int(target)
        self.type_targets = {key: int(value) for key, value in type_targets.items()}
        self.rarity_targets = {key: int(rarity_targets[key]) for key in LANE_RARITIES}
        self.existing_keys = set(existing_source_keys)
        self.seed = seed
        self.threshold = float(threshold)
        self.feature = feature_period(year, month)
        self.fresh_from = datetime(*self.feature, 1)
        self.release_start = datetime(year, month, 1)
        self.allowed_periods = {
            _shift_month(*self.feature, -offset) for offset in range(FRESH_LATE_PERIODS + 1)
        }
        self.report: dict = {
            "feature_period": f"{self.feature[0]:04d}-{self.feature[1]:02d}",
            "arrival_window": [self.fresh_from.isoformat(), self.release_start.isoformat()],
        }
        self.roots = {row.id: row.path for row in db.query(LibraryRoot).all()}
        self.carded_image_ids = {row[0] for row in db.query(Card.source_image_id).filter(
            Card.is_legacy.is_(False), Card.source_image_id.isnot(None),
        ).distinct().all()}
        self.carded_gallery_ids = {row[0] for row in db.query(Card.source_gallery_id).filter(
            Card.is_legacy.is_(False), Card.card_type == CardType.gallery,
            Card.source_gallery_id.isnot(None),
        ).distinct().all()}
        self._galleries: dict[int, Gallery] = {}
        self._people: dict[int, dict] = {}
        self._folder_period: dict[int, tuple | None] = {}
        self._creators: dict[int, Creator] = {}
        self.fresh_entries = self._prepare_fresh()
        fresh_ids = {entry["image"].id for entry in self.fresh_entries}
        self.back_entries = self._prepare_back_catalogue(fresh_ids)

    # ── Source pools ─────────────────────────────────────────────────────────

    def _load_galleries(self, gallery_ids) -> None:
        missing = [gid for gid in set(gallery_ids) if gid not in self._galleries]
        for start in range(0, len(missing), 700):
            chunk = missing[start:start + 700]
            for gallery in self.db.query(Gallery).filter(Gallery.id.in_(chunk)).all():
                self._galleries[gallery.id] = gallery
        links: dict[int, set[int]] = defaultdict(set)
        for start in range(0, len(missing), 700):
            chunk = missing[start:start + 700]
            for gallery_id, creator_id in self.db.query(
                gallery_creators.c.gallery_id, gallery_creators.c.creator_id,
            ).filter(gallery_creators.c.gallery_id.in_(chunk)).all():
                links[gallery_id].add(creator_id)
        person_ids = set()
        for gid in missing:
            gallery = self._galleries.get(gid)
            if not gallery:
                continue
            if gallery.creator_id:
                links[gid].add(gallery.creator_id)
            person_ids.update(links[gid])
            if gallery.linked_character_id:
                person_ids.add(gallery.linked_character_id)
        new_people = [pid for pid in person_ids if pid not in self._creators]
        for start in range(0, len(new_people), 700):
            for person in self.db.query(Creator).filter(Creator.id.in_(new_people[start:start + 700])).all():
                self._creators[person.id] = person
        for gid in missing:
            gallery = self._galleries.get(gid)
            if not gallery:
                continue
            linked = [self._creators[pid] for pid in sorted(links[gid]) if pid in self._creators]
            creators = [p for p in linked if _type(p) in CREATOR_CARD_TYPES]
            characters = [p for p in linked if _type(p) == "character"]
            character_ids = [p.id for p in characters]
            if gallery.linked_character_id and gallery.linked_character_id not in character_ids:
                person = self._creators.get(gallery.linked_character_id)
                if person and _type(person) == "character":
                    characters.append(person)
            primary = self._creators.get(gallery.creator_id) if gallery.creator_id else None
            if primary is None or _type(primary) not in CREATOR_CARD_TYPES:
                primary = creators[0] if creators else None
            self._people[gid] = {
                "creators": creators,
                "real": [p for p in creators if _type(p) in REAL_CREATOR_TYPES],
                "characters": characters,
                "primary": primary,
                # Scenes need a named linked identity the card renderer can resolve.
                "identity": any((p.name or "").strip() and p.creator_type is not None for p in linked),
            }

    def _effective_period(self, gallery: Gallery) -> tuple[tuple[int, int] | None, bool]:
        """(year, month) of the gallery's period and whether a folder name dates it.

        A dated folder anywhere above the pictures wins over the stored period:
        galleries scanned before the full walk-up often stored a file-date
        guess because their dated folder sat too far up.
        """
        if gallery.id not in self._folder_period:
            root = self.roots.get(gallery.library_root_id)
            found = period_from_folder_names(gallery.folder_path, root) if gallery.folder_path else None
            self._folder_period[gallery.id] = found
        found = self._folder_period[gallery.id]
        if found:
            month, year = found
            return (year, month), True
        if gallery.period_year and gallery.period_month:
            return (gallery.period_year, gallery.period_month), False
        return None, False

    def _scene_ready(self, gallery: Gallery | None) -> bool:
        people = self._people.get(gallery.id) if gallery else None
        return bool(
            gallery and (gallery.name or "").strip() and (gallery.period_year or 0) > 0
            and people and people["identity"]
        )

    def _prepare_fresh(self) -> list[dict]:
        rows = self.db.query(Image).filter(
            Image.is_video.is_(False), Image.file_path.isnot(None),
            Image.width > 0, Image.height > 0,
            Image.created_at >= self.fresh_from, Image.created_at < self.release_start,
        ).order_by(Image.id.asc()).all()
        rows = [image for image in rows if image.id not in self.carded_image_ids]
        self._load_galleries({image.gallery_id for image in rows})
        stats = Counter()
        entries = []
        for image in rows:
            # Landed on the drive before the window: old content scanned late.
            if image.file_created_at and image.file_created_at < self.fresh_from:
                stats["landed_before_window"] += 1
                continue
            gallery = self._galleries.get(image.gallery_id)
            if not self._scene_ready(gallery):
                stats["no_gallery_identity"] += 1
                continue
            period, dated_folder = self._effective_period(gallery)
            if period not in self.allowed_periods:
                stats["outside_period"] += 1
                continue
            if not dated_folder and image.file_modified_at:
                floor = datetime(*period, 1) - timedelta(days=FRESH_MTIME_SLACK_DAYS)
                if image.file_modified_at < floor:
                    stats["modified_too_old"] += 1
                    continue
            entries.append({"image": image, "gallery": gallery, "period": period, "dated_folder": dated_folder})
        stats["eligible"] = len(entries)
        stats["scanned_in_window"] = len(rows)
        self.report["fresh_pool"] = dict(stats)
        return entries

    def _prepare_back_catalogue(self, exclude_ids: set[int]) -> list[dict]:
        sample_size = max(1, int(round(self.target * BACK_CATALOGUE_SHARE))) * BACK_CATALOGUE_SAMPLE_FACTOR
        rows = self.db.query(Image.id, Image.gallery_id).join(Gallery, Gallery.id == Image.gallery_id).filter(
            Image.is_video.is_(False), Image.file_path.isnot(None),
            Image.width > 0, Image.height > 0, Gallery.period_year > 0,
        ).all()
        pool = [(iid, gid) for iid, gid in rows if iid not in self.carded_image_ids and iid not in exclude_ids]
        pool.sort()
        random.Random(f"{self.seed}:back-catalogue").shuffle(pool)
        head = pool[:sample_size * 6]
        self._load_galleries({gid for _, gid in head})
        per_creator_cap = max(3, sample_size // 40)
        taken: Counter = Counter()
        chosen_ids = []
        for image_id, gallery_id in head:
            gallery = self._galleries.get(gallery_id)
            if not self._scene_ready(gallery):
                continue
            primary = self._people[gallery_id]["primary"]
            key = primary.id if primary else f"gallery:{gallery_id}"
            if taken[key] >= per_creator_cap:
                continue
            taken[key] += 1
            chosen_ids.append(image_id)
            if len(chosen_ids) >= sample_size:
                break
        images = {}
        for start in range(0, len(chosen_ids), 700):
            for image in self.db.query(Image).filter(Image.id.in_(chosen_ids[start:start + 700])).all():
                images[image.id] = image
        entries = []
        for image_id in chosen_ids:
            image = images.get(image_id)
            if not image:
                continue
            gallery = self._galleries[image.gallery_id]
            period, dated_folder = self._effective_period(gallery)
            entries.append({"image": image, "gallery": gallery, "period": period, "dated_folder": dated_folder})
        self.report["back_catalogue_pool"] = {
            "never_carded_stills": len(pool), "sampled": len(entries),
        }
        return entries

    # ── Scoring ──────────────────────────────────────────────────────────────

    def _score_context(self, entries: list[dict]) -> None:
        image_ids = [entry["image"].id for entry in entries]
        gallery_ids = {entry["gallery"].id for entry in entries}
        creator_ids = set()
        for gid in gallery_ids:
            people = self._people.get(gid, {})
            creator_ids.update(p.id for p in people.get("creators", []))
            creator_ids.update(p.id for p in people.get("characters", []))
        self.ctx = build_personal_value_context(
            self.db, image_ids=image_ids, gallery_ids=list(gallery_ids),
            creator_ids=list(creator_ids), ai_confidence_threshold=self.threshold,
        )
        from services import tag_insights
        self.tag_roles = tag_insights.tag_roles(self.db)
        self._creator_stats(creator_ids)

    def _creator_stats(self, creator_ids: set[int]) -> None:
        """Lifetime love and usual resolution for every creator in play."""
        galleries_of: dict[int, set[int]] = defaultdict(set)
        ids = list(creator_ids)
        for start in range(0, len(ids), 700):
            chunk = ids[start:start + 700]
            for gid, cid in self.db.query(gallery_creators.c.gallery_id, gallery_creators.c.creator_id).filter(
                gallery_creators.c.creator_id.in_(chunk)).all():
                galleries_of[cid].add(gid)
            for gid, cid in self.db.query(Gallery.id, Gallery.creator_id).filter(Gallery.creator_id.in_(chunk)).all():
                galleries_of[cid].add(gid)
        all_galleries = sorted({gid for gids in galleries_of.values() for gid in gids})
        per_gallery: dict[int, tuple] = {}
        pixels: dict[int, list[float]] = defaultdict(list)
        for start in range(0, len(all_galleries), 700):
            chunk = all_galleries[start:start + 700]
            for gid, cums, edges, seconds in self.db.query(
                Image.gallery_id, func.coalesce(func.sum(Image.cum_count), 0),
                func.coalesce(func.sum(Image.edge_count), 0), func.coalesce(func.sum(Image.view_seconds), 0),
            ).filter(Image.gallery_id.in_(chunk)).group_by(Image.gallery_id).all():
                per_gallery[gid] = (int(cums), int(edges), int(seconds))
            for gid, width, height in self.db.query(Image.gallery_id, Image.width, Image.height).filter(
                Image.gallery_id.in_(chunk), Image.is_video.is_(False), Image.width > 0, Image.height > 0,
            ).all():
                pixels[gid].append(width * height / 1_000_000)
        self.creator_love: dict[int, tuple] = {}
        self.creator_median_mp: dict[int, float] = {}
        for cid, gids in galleries_of.items():
            cums = sum(per_gallery.get(gid, (0, 0, 0))[0] for gid in gids)
            edges = sum(per_gallery.get(gid, (0, 0, 0))[1] for gid in gids)
            seconds = sum(per_gallery.get(gid, (0, 0, 0))[2] for gid in gids)
            self.creator_love[cid] = (cums, edges, seconds)
            values = [mp for gid in gids for mp in pixels.get(gid, ())]
            if values:
                self.creator_median_mp[cid] = median(values)

    def _bts_folder(self, image: Image, gallery: Gallery) -> str | None:
        root = self.roots.get(gallery.library_root_id)
        folder = os.path.dirname(image.file_path or "")
        if root:
            try:
                folder = os.path.relpath(folder, root)
            except ValueError:
                pass
        for part in re.split(r"[\\/]+", folder):
            if part and part not in (".", "..") and BTS_FOLDER_RE.search(part):
                return part
        return None

    def _quality(self, entry: dict, *, read_exif: bool) -> None:
        image, gallery = entry["image"], entry["gallery"]
        people = self._people[gallery.id]
        primary = people["primary"]
        creator = primary or (people["characters"][0] if people["characters"] else None)
        artist = bool(primary) and _type(primary) == "artist"
        pv = evaluate_personal_value(
            source_key=f"image:{image.id}", card_type="scene", image=image, gallery=gallery,
            creator=creator, tags=self.ctx.image_tags.get(image.id, []),
            gallery_view_seconds=self.ctx.gallery_view_seconds.get(gallery.id, 0),
            type_lifts=self.ctx.type_lifts,
        )
        factors = list(pv["factors"])
        score = float(pv["score"])

        def add(key, label, value, points, detail):
            nonlocal score
            if not points:
                return
            score += points
            factors.append({"key": key, "label": label, "value": value,
                            "points": round(points, 2), "detail": detail})

        if pv["rarity_floor"]:
            add("floor_signal", "Strong personal signal", pv["rarity_floor"],
                FLOOR_BONUS.get(pv["rarity_floor"], 0.0), "; ".join(pv["floor_reasons"]))
        if creator is not None:
            add("creator_rating", "Creator rating", creator.rating or 0,
                min(10.0, float(creator.rating or 0)) * 0.8, "How you rated this creator.")
            cums, edges, seconds = self.creator_love.get(creator.id, (0, 0, 0))
            add("creator_cums", "Cums to this creator", cums, min(14.0, math.log1p(cums) * 3.5),
                "Every recorded cum across this creator's content.")
            add("creator_edges", "Edges to this creator", edges, min(5.0, math.log1p(edges) * 1.5),
                "Every recorded edge across this creator's content.")
            add("creator_time", "Time with this creator", round(seconds / 3600, 1),
                min(6.0, math.log1p(seconds / 3600) * 2.5), "Hours spent viewing this creator's content.")

        rare_names, rare_points = [], 0.0
        for tag in {tag["id"]: tag for tag in self.ctx.image_tags.get(image.id, [])}.values():
            info = self.tag_roles.get(tag["id"])
            if info and info["role"] in ("content", "looks") and 0 < info["share"] < RARE_TAG_SHARE:
                rare_points += 1.5 + 2.5 * (1 - info["share"] / RARE_TAG_SHARE)
                rare_names.append(tag["name"])
        add("rare_tags", "Rare tags", sorted(rare_names), min(RARE_TAG_POINTS_MAX, rare_points),
            "Content and looks tags found on under 2% of your library.")

        mp = (image.width or 0) * (image.height or 0) / 1_000_000
        if mp > 0:
            add("resolution", "Resolution", f"{image.width}x{image.height}",
                max(0.0, min(6.0, math.log2(mp / 2) * 2.5)), "Higher resolution pictures rank higher.")
            usual = self.creator_median_mp.get(primary.id) if primary else None
            if usual:
                ratio = mp / usual
                if ratio < 0.5:
                    add("resolution_vs_usual", "Smaller than usual", round(ratio, 2), -4.0,
                        "Much smaller than this creator's usual pictures.")
                elif ratio >= 1.4:
                    add("resolution_vs_usual", "Bigger than usual", round(ratio, 2), 2.0,
                        "Bigger than this creator's usual pictures.")

        bts = camera = None
        if not artist:   # 2D artwork has no backstage folders or camera
            bts = self._bts_folder(image, gallery)
            if bts:
                add("bts_folder", "Behind the scenes", bts, -BTS_PENALTY,
                    "Sits in a BTS / backstage / phone / extras folder.")
            if read_exif and image.camera_make is None and image.file_path and os.path.isfile(image.file_path):
                _, _, make, model = read_image_header(image.file_path)
                image.camera_make, image.camera_model = make, model
            camera = camera_kind(image.camera_make, image.camera_model)
            label = " ".join(part for part in (image.camera_make, image.camera_model) if part)
            if camera == "phone":
                add("phone_camera", "Shot on a phone", label, -PHONE_PENALTY, "The camera info says a phone took it.")
            elif camera == "camera":
                add("real_camera", "Shot on a real camera", label, CAMERA_BONUS, "The camera info says a real camera took it.")

        add("luck", "Luck", None, (_hash_unit(self.seed, "lane-luck", image.id) * 2 - 1) * RANDOM_SPREAD,
            "A small random nudge so every month has surprises.")
        entry.update(score=round(score, 3), factors=factors, pv=pv, bts=bts, camera=camera)

    def _score_pool(self, entries: list[dict], size: int) -> list[dict]:
        """Rank without file reads, then read EXIF only for the shortlist."""
        if not entries or size <= 0:
            return []
        for entry in entries:
            self._quality(entry, read_exif=False)
        entries.sort(key=lambda entry: (-entry["score"], entry["image"].id))
        shortlist = [entry for entry in entries[:size * FRESH_SHORTLIST_FACTOR]
                     if entry["image"].file_path and os.path.isfile(entry["image"].file_path)]
        for entry in shortlist:
            self._quality(entry, read_exif=True)
        shortlist.sort(key=lambda entry: (-entry["score"], entry["image"].id))
        return shortlist

    def prepare_scores(self) -> None:
        sizes = (int(round(self.target * FRESH_SHARE)), int(round(self.target * BACK_CATALOGUE_SHARE)))
        self._score_context(self.fresh_entries + self.back_entries)
        self.fresh_ranked = self._score_pool(self.fresh_entries, sizes[0])
        self.back_ranked = self._score_pool(self.back_entries, sizes[1])
        self.report["fresh_shortlist"] = len(self.fresh_ranked)
        self.report["back_catalogue_shortlist"] = len(self.back_ranked)

    # ── Lane building ────────────────────────────────────────────────────────

    def _supports(self, family: str, entry: dict) -> list[dict]:
        """Possible card definitions of `family` for this picture (may be empty)."""
        image, gallery = entry["image"], entry["gallery"]
        people = self._people[gallery.id]
        options = []
        if family == "scene":
            options.append({"key": f"image:{image.id}", "source_creator_id": None, "character_id": None})
        elif family == "cosplay" and people["real"] and people["characters"]:
            creator, character = people["real"][0], people["characters"][0]
            if people["primary"] in people["real"]:
                creator = people["primary"]
            options.append({"key": f"cosplay:{creator.id}:{character.id}:image:{image.id}",
                            "source_creator_id": creator.id, "character_id": character.id})
        elif family == "creator" and people["primary"]:
            person = people["primary"]
            options.append({"key": f"creator:{person.id}:portrait:{image.id}",
                            "source_creator_id": person.id, "character_id": None})
        elif family == "character" and people["characters"]:
            person = people["characters"][0]
            options.append({"key": f"character:{person.id}:portrait:{image.id}",
                            "source_creator_id": person.id, "character_id": None})
        elif family == "collab" and len(people["real"]) >= 2:
            ids = sorted(p.id for p in people["real"])
            options.append({"key": f"collab:{','.join(map(str, ids))}:gallery:{gallery.id}:image:{image.id}",
                            "source_creator_id": None, "character_id": None, "collab_ids": ids})
        elif family == "gallery" and gallery.id not in self.carded_gallery_ids:
            options.append({"key": f"gallery:{gallery.id}", "source_creator_id": None, "character_id": None})
        return [option for option in options if option["key"] not in self.existing_keys]

    def _ordered(self, ranked: list[dict]) -> list[dict]:
        """Round-robin across galleries, best gallery first, capped per gallery."""
        by_gallery: dict[int, list[dict]] = defaultdict(list)
        for entry in ranked:
            by_gallery[entry["gallery"].id].append(entry)
        order = sorted(by_gallery, key=lambda gid: (-by_gallery[gid][0]["score"], gid))
        result = []
        for depth in range(LANE_GALLERY_CAP):
            for gid in order:
                if depth < len(by_gallery[gid]):
                    result.append(by_gallery[gid][depth])
        return result

    def _fill(self, origin: str, ranked: list[dict], size: int, type_room: dict, rarity_room: dict,
              creator_used: Counter, used_images: set, used_keys: set) -> list[dict]:
        if size <= 0 or not ranked:
            return []
        release_room = max(1, int(math.floor(
            max(1, int(math.floor(self.target * RELEASE_CREATOR_CAP))) * LANE_CREATOR_SHARE_OF_CAP)))
        lane_cap = max(4, int(math.ceil(size * LANE_CREATOR_SHARE)))
        lane_used: Counter = Counter()
        ordered = self._ordered(ranked)
        quota = _largest_remainder(size, {f: self.type_targets.get(f, 0) for f in LANE_TYPE_ORDER}, type_room)
        picks: list[tuple[str, dict, dict]] = []

        def take(family: str, limit: int) -> int:
            taken = 0
            seen_galleries = set()
            for entry in ordered:
                if taken >= limit or len(picks) >= size:
                    break
                image, gallery = entry["image"], entry["gallery"]
                if image.id in used_images:
                    continue
                if family == "gallery" and (gallery.id in seen_galleries or f"gallery:{gallery.id}" in used_keys):
                    continue
                options = [option for option in self._supports(family, entry) if option["key"] not in used_keys]
                if not options:
                    continue
                option = options[0]
                owner = option["source_creator_id"] or (
                    self._people[gallery.id]["primary"].id if self._people[gallery.id]["primary"] else None)
                if owner and (creator_used[owner] >= release_room or lane_used[owner] >= lane_cap):
                    continue
                picks.append((family, entry, option))
                used_images.add(image.id)
                used_keys.add(option["key"])
                seen_galleries.add(gallery.id)
                if owner:
                    creator_used[owner] += 1
                    lane_used[owner] += 1
                type_room[family] -= 1
                taken += 1
            return taken

        for family in LANE_TYPE_ORDER:
            take(family, min(quota.get(family, 0), type_room.get(family, 0)))
        for family in SHORTFALL_TYPE_ORDER:
            if len(picks) >= size:
                break
            take(family, min(size - len(picks), type_room.get(family, 0)))

        # Best score gets the best rarity, filling this lane's share of each quota.
        picks.sort(key=lambda pick: (-pick[1]["score"], pick[2]["key"]))
        rarity_quota = _largest_remainder(len(picks), {r: self.rarity_targets[r] for r in LANE_RARITIES}, rarity_room)
        rarities = [rarity for rarity in LANE_RARITIES for _ in range(rarity_quota.get(rarity, 0))]
        output = []
        for rank, ((family, entry, option), rarity) in enumerate(zip(picks, rarities), start=1):
            rarity_room[rarity] -= 1
            output.append(self._candidate(origin, family, entry, option, rarity, rank))
        # Rarity room can only fall short if a lane over-filled; drop the tail.
        for family, entry, option in picks[len(rarities):]:
            type_room[family] += 1
        return output

    def _candidate(self, origin: str, family: str, entry: dict, option: dict, rarity: str, rank: int) -> dict:
        from services.tcg_v2 import infer_classification
        image, gallery = entry["image"], entry["gallery"]
        people = self._people[gallery.id]
        tags = self.ctx.image_tags.get(image.id, [])
        classification = infer_classification(tags, self.threshold)
        source_creator_id = option["source_creator_id"]
        creator_id = source_creator_id or (people["primary"].id if people["primary"] else None)
        creator = self._creators.get(creator_id) if creator_id else None
        character_id = option.get("character_id")
        character =self._creators.get(character_id) if character_id else None
        collab_ids = option.get("collab_ids") or []
        collab_names = [self._creators[cid].name for cid in collab_ids if cid in self._creators]
        collab_data = None
        if family == "collab":
            collab_data = json.dumps({
                "subtype": "gallery", "creator_ids": collab_ids, "creator_names": collab_names,
                "character_names": [p.name for p in people["characters"]],
            })
        period = entry.get("period")
        pv = entry["pv"]
        lane_value = {
            "origin": origin, "score": entry["score"], "rank": rank, "factors": entry["factors"],
            "bts_folder": entry.get("bts"), "camera": entry.get("camera"),
            "period": f"{period[0]:04d}-{period[1]:02d}" if period else None,
            "dated_folder": entry.get("dated_folder"),
        }
        return {
            "source_card_id": None, "source_key": option["key"], "creator_id": creator_id,
            "creator_name": creator.name if creator else None,
            "collab_key": ",".join(map(str, collab_ids)) if len(collab_ids) >= 2 else None,
            "collab_names": collab_names,
            "gallery_id": gallery.id, "gallery_name": gallery.name,
            "period_year": period[0] if period else gallery.period_year,
            "period_month": period[1] if period else gallery.period_month,
            "character_id": character_id, "character_name": character.name if character else None,
            "card_type": STORAGE_TYPES[family].value, "release_type": family,
            "tags": [tag["normalized"] for tag in tags],
            "exposure": classification["exposure"], "intensity": classification["intensity"],
            "confidence": max(classification["exposure_confidence"] or 0, classification["intensity_confidence"] or 0),
            "engagement": entry["score"],
            "published_rarity": rarity,
            "spr_eligible": bool(pv["spr_eligible"]),
            "personal_value": {
                **{key: value for key, value in pv.items() if key != "factors"},
                "factors": entry["factors"], "score": entry["score"],
                "base_rarity": rarity, "published_rarity": rarity, "lane_value": lane_value,
            },
            "prior_printings": 0,
            "locked": True, "origin": origin,
            "fresh_period": self.report["feature_period"] if origin == "fresh" else None,
            "mint": {
                "card_type": STORAGE_TYPES[family].value,
                "source_image_id": image.id,
                "source_gallery_id": gallery.id,
                "source_creator_id": source_creator_id,
                "linked_character_id": character_id if family == "cosplay" else None,
                "collab_data": collab_data,
            },
        }

    def select(self, scale: float = 1.0) -> list[dict]:
        """Both lanes' picks at `scale` of their normal size (0 = none)."""
        if scale <= 0:
            return []
        if not hasattr(self, "fresh_ranked"):
            self.prepare_scores()
        type_room = dict(self.type_targets)
        rarity_room = dict(self.rarity_targets)
        creator_used: Counter = Counter()
        used_images: set = set()
        used_keys: set = set()
        fresh = self._fill("fresh", self.fresh_ranked, int(round(self.target * FRESH_SHARE * scale)),
                           type_room, rarity_room, creator_used, used_images, used_keys)
        back = self._fill("back_catalogue", self.back_ranked, int(round(self.target * BACK_CATALOGUE_SHARE * scale)),
                          type_room, rarity_room, creator_used, used_images, used_keys)
        self.report["selected"] = {
            "scale": scale, "fresh": len(fresh), "back_catalogue": len(back),
            "fresh_types": dict(Counter(c["release_type"] for c in fresh)),
            "back_catalogue_types": dict(Counter(c["release_type"] for c in back)),
            "fresh_rarities": dict(Counter(c["published_rarity"] for c in fresh)),
            "back_catalogue_rarities": dict(Counter(c["published_rarity"] for c in back)),
        }
        return fresh + back


def _type(person: Creator | None) -> str | None:
    if person is None:
        return None
    value = person.creator_type
    return value.value if hasattr(value, "value") else (str(value) if value is not None else None)
