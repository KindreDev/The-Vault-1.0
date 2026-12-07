"""Arena M6: Hall of Fame powers (rules §5, §6.2). Database lookups and tables.

Every HOF card traces back to its real source: a crown (day / week / month /
all-time) or a Media / Gallery award. That source decides its printed ability
and its Crown Value. Her crowns decide her Power Level effects. The Arena only
reads `hof_crowns` and `hof_category_awards`; it never writes them.
"""
from __future__ import annotations

from sqlalchemy.orm import Session

from models import HofCategoryAward, HofCrown

# §5.4 Crown Value: awards by rarity, crown cards +50%.
AWARD_VALUE = {"C": 1, "R": 1, "SR": 3, "UR": 6, "SPR": 12}
CROWN_BONUS = 1.5

ASSIST_TURNS = {"C": 2, "R": 2, "SR": 2, "UR": 3, "SPR": 3}
ASSIST_TICK = 0.5            # the crowned creator hits for 50% of the card each of your turns
ABILITY_ATTACK = 0.5         # Encore / Steal also hit for half the card
SCRIPTED_DAMAGE = 3.5        # surviving a Scripted Dare: massive damage (× the card's base)
SCRIPTED_MAX_SECONDS = 60
CLASH_REWARD_SECONDS = 20
CLASH_STAMINA = 10
BOOST_SECONDS = 5            # her finisher boosted by one of her HOF cards lasts 5 s longer

# §6.2 Power Level.
DAY_DAMAGE = 0.01            # +1% per day crown...
DAY_CAP = 0.20               # ...up to +20%
WEEK_TRAITS = ("extra_card", "chain_plus", "unblockable_first")
REIGNING_WINDOW_BONUS = 10   # her finisher unlocks 10 Stamina earlier
REIGNING_EXTRA_WINDOWS = 1
DETHRONED_HEAL_AT = 25
DETHRONED_HEAL_TO = 50
ON_FIRE = 0.10               # +10% damage and Composure


def _printed(source: str, period: str | None, rarity: str) -> dict:
    """§5.3: the printed ability decided by the card's real source."""
    high = rarity in ("UR", "SPR")
    if source == "crown":
        return {
            "day": {"encore": 1},
            "week": {"steal": True},
            "month": {"steal": True, "block_ongoing": True},
            "alltime": {"encore": 2, "steal": True},
        }.get(period or "", {"encore": 1})
    if source == "media":
        return {"encore": 2 if high else 1}
    return {"steal": True, "block_ongoing": high}


def hof_meta(db: Session, card_ids: list[int], rarity_of: dict[int, str]) -> dict[int, dict]:
    """{card_id: {source, period, crown_value, printed}} for HOF cards."""
    if not card_ids:
        return {}
    out: dict[int, dict] = {}
    for card_id, period in db.query(HofCrown.card_id, HofCrown.period_type).filter(HofCrown.card_id.in_(card_ids)).all():
        out[card_id] = {"source": "crown", "period": period}
    for card_id, category in db.query(HofCategoryAward.card_id, HofCategoryAward.category_type).filter(
            HofCategoryAward.card_id.in_(card_ids)).all():
        out.setdefault(card_id, {"source": category, "period": None})
    for card_id in card_ids:
        meta = out.setdefault(card_id, {"source": "media", "period": None})
        rarity = rarity_of.get(card_id, "R")
        value = AWARD_VALUE.get(rarity, 1) * (CROWN_BONUS if meta["source"] == "crown" else 1)
        meta["crown_value"] = round(value, 1)
        meta["printed"] = _printed(meta["source"], meta["period"], rarity)
    return out


def power_level(db: Session, creator_id: int) -> dict:
    """Her crowns and what they do in the Arena (§6.2)."""
    rows = db.query(HofCrown.period_type, HofCrown.card_id).filter(HofCrown.creator_id == creator_id).all()
    counts = {"day": 0, "week": 0, "month": 0, "alltime": 0}
    month_cards = []
    for period, card_id in rows:
        counts[period] = counts.get(period, 0) + 1
        if period == "month" and card_id:
            month_cards.append(card_id)
    latest_alltime = (db.query(HofCrown.creator_id).filter(HofCrown.period_type == "alltime")
                      .order_by(HofCrown.won_at.desc(), HofCrown.id.desc()).first())
    latest_month = (db.query(HofCrown.creator_id).filter(HofCrown.period_type == "month")
                    .order_by(HofCrown.period_key.desc()).first())
    reigning = bool(latest_alltime and latest_alltime[0] == creator_id)
    return {
        **counts,
        "reigning": reigning,
        "dethroned": counts["alltime"] > 0 and not reigning,
        "on_fire": bool(latest_month and latest_month[0] == creator_id),
        "traits": list(WEEK_TRAITS[:min(counts["week"], len(WEEK_TRAITS))]),
        "month_cards": month_cards,
    }
