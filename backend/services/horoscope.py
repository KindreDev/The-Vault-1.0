"""Gooner horoscope: one reading per day.

Two sources, picked in Settings:
- templates: instant and offline. Two lines built from your taste profile, a
  lucky creator and a lucky number. Lines go out as translation keys + params,
  so the frontend can translate them.
- erika: Erika writes it through Ollama once a day; the text is cached on the
  prefs row. If Ollama fails, the template reading is returned instead.
"""
import random
from datetime import date

import httpx
from sqlalchemy import func
from sqlalchemy.orm import Session

from models import CompanionConfig, Creator, gallery_creators
from services import dashboard

TAG_LINES = (
    "The stars say {tag} today. Don't fight it.",
    "Mercury is in {tag}. Expect a long session and zero regrets.",
    "A {tag} set you forgot about is waiting for you. Go find it.",
    "Today favors {tag} and {tag2}. Edging is strongly advised.",
    "Venus lines up with {tag}. Whatever you open first is the one.",
    "Your aura is {tag}-colored today. Act accordingly.",
    "Someone's {tag2} will catch your eye today. Let it.",
    "Today is a {tag} day. Tomorrow probably is too.",
)
LUCK_LINES = (
    "Your lucky creator is {creator}. Your lucky number is {number}.",
    "{creator} rewards patience today. Don't rush it.",
    "The cosmos predicts {number} edges before you give in.",
    "The moon is full and so are your balls. {creator} knows.",
    "Lucky number {number}. Lucky girl {creator}. Do the math.",
    "Avoid finishing early. {creator} wants to see you suffer a little.",
)


def _ingredients(db: Session, rng: random.Random) -> dict:
    from services import tag_insights
    tags = [r["name"] for r in tag_insights.taste_profile(db)[:12]] or \
           [r["name"] for r in tag_insights.top_tags(db, 12)] or ["cosplay", "lingerie"]
    tag = rng.choice(tags)
    tag2 = rng.choice([t for t in tags if t != tag] or tags)
    favs = [n for (n,) in db.query(Creator.name).filter(Creator.is_favorite.is_(True)).all()]
    if not favs:
        favs = [n for (n,) in (db.query(Creator.name)
                                 .join(gallery_creators, gallery_creators.c.creator_id == Creator.id)
                                 .group_by(Creator.id).order_by(func.count().desc()).limit(30).all())]
    return {"tag": tag.replace("_", " "), "tag2": tag2.replace("_", " "),
            "creator": rng.choice(favs) if favs else "Erika", "number": rng.randint(2, 99)}


def _template_reading(db: Session, today: date) -> dict:
    rng = random.Random(f"horoscope:{today.toordinal()}")
    params = _ingredients(db, rng)
    return {"source": "templates", "date": today.isoformat(),
            "lines": [{"key": rng.choice(TAG_LINES), "params": params},
                      {"key": rng.choice(LUCK_LINES), "params": params}]}


async def _erika_text(cfg: CompanionConfig, params: dict) -> str:
    prompt = (
        f"You are {cfg.name or 'Erika'}, his flirty, filthy-mouthed AI girlfriend. Write his gooner horoscope "
        f"for today in 2 or 3 short sentences. Work in his taste for {params['tag']} and {params['tag2']}, "
        f"name {params['creator']} as his lucky creator and {params['number']} as his lucky number. "
        "Playful and dirty, no emojis, no title, no quotes. Reply with the horoscope only."
    )
    payload = {
        "model": cfg.ollama_model, "stream": False, "think": False, "keep_alive": cfg.keep_alive or "10m",
        "options": {"num_predict": 220, "num_ctx": min(cfg.num_ctx or 4096, 4096), "temperature": 1.0},
        "messages": [{"role": "user", "content": prompt}],
    }
    timeout = httpx.Timeout(connect=5.0, read=120.0, write=10.0, pool=5.0)
    async with httpx.AsyncClient(timeout=timeout) as client:
        r = await client.post(f"{(cfg.ollama_url or 'http://localhost:11434').rstrip('/')}/api/chat", json=payload)
        r.raise_for_status()
        return ((r.json().get("message") or {}).get("content") or "").strip().strip('"')


async def reading(db: Session) -> dict:
    today = date.today()
    row = dashboard.prefs_row(db)
    if (row.horoscope_source or "templates") != "erika":
        return _template_reading(db, today)
    if row.horoscope_date == today.isoformat() and row.horoscope_text:
        return {"source": "erika", "date": row.horoscope_date, "text": row.horoscope_text}
    cfg = db.query(CompanionConfig).first()
    fallback = _template_reading(db, today)
    if not cfg:
        return {**fallback, "erika_offline": True}
    try:
        text = await _erika_text(cfg, fallback["lines"][0]["params"])
    except Exception:
        text = ""
    if not text:
        return {**fallback, "erika_offline": True}
    row.horoscope_date, row.horoscope_text = today.isoformat(), text
    db.commit()
    return {"source": "erika", "date": row.horoscope_date, "text": text}
