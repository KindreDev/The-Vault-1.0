"""Dashboard layout, preferences and optional widgets."""
from fastapi import APIRouter, Body, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from database import get_db
from services import dashboard, horoscope

router = APIRouter()


def _lim(limit: int) -> int:
    return max(1, min(limit, 60))


@router.get("/layout")
def get_layout(db: Session = Depends(get_db)):
    return {"layout": dashboard.get_layout(db)}


@router.put("/layout")
def put_layout(layout: dict | None = Body(None, embed=True), db: Session = Depends(get_db)):
    try:
        return dashboard.save_layout(db, layout)
    except ValueError as error:
        raise HTTPException(400, str(error))


class PrefsUpdate(BaseModel):
    horoscope_source: str | None = None


@router.get("/prefs")
def get_prefs(db: Session = Depends(get_db)):
    return dashboard.get_prefs(db)


@router.patch("/prefs")
def patch_prefs(data: PrefsUpdate, db: Session = Depends(get_db)):
    try:
        return dashboard.set_prefs(db, horoscope_source=data.horoscope_source)
    except ValueError as error:
        raise HTTPException(400, str(error))


@router.get("/horoscope")
async def get_horoscope(db: Session = Depends(get_db)):
    return await horoscope.reading(db)


@router.get("/on-this-day")
def on_this_day(seed: int = 0, limit: int = 36, db: Session = Depends(get_db)):
    return dashboard.on_this_day(db, seed, _lim(limit))


@router.get("/forgotten-favorites")
def forgotten_favorites(seed: int = 0, limit: int = 36, db: Session = Depends(get_db)):
    return dashboard.forgotten_favorites(db, seed, _lim(limit))


@router.get("/unfinished-galleries")
def unfinished_galleries(limit: int = 36, db: Session = Depends(get_db)):
    return dashboard.unfinished_galleries(db, _lim(limit))


@router.get("/never-touched")
def never_touched(seed: int = 0, limit: int = 36, db: Session = Depends(get_db)):
    return dashboard.never_touched(db, seed, _lim(limit))


@router.get("/tag-of-the-day")
def tag_of_the_day(seed: int = 0, limit: int = 36, db: Session = Depends(get_db)):
    return dashboard.tag_of_the_day(db, seed, _lim(limit))


@router.get("/new-from-favorites")
def new_from_favorites(limit: int = 36, db: Session = Depends(get_db)):
    return dashboard.new_from_favorites(db, _lim(limit))


@router.get("/neglected-creators")
def neglected_creators(limit: int = 36, db: Session = Depends(get_db)):
    return dashboard.neglected_creators(db, _lim(limit))


@router.get("/recently-rated")
def recently_rated(limit: int = 36, db: Session = Depends(get_db)):
    return dashboard.recently_rated(db, _lim(limit))


@router.get("/unplayed-scripted-videos")
def unplayed_scripted_videos(seed: int = 0, limit: int = 36, db: Session = Depends(get_db)):
    return dashboard.unplayed_scripted_videos(db, seed, _lim(limit))


@router.get("/top-scripted-videos")
def top_scripted_videos(limit: int = 36, db: Session = Depends(get_db)):
    return dashboard.top_scripted_videos(db, _lim(limit))


@router.get("/top-scripts")
def top_scripts(limit: int = 36, db: Session = Depends(get_db)):
    return dashboard.top_scripts(db, _lim(limit))


@router.get("/disk-usage")
def disk_usage(db: Session = Depends(get_db)):
    return dashboard.disk_usage(db)
