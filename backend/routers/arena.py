"""Arena API: decks, opponents, matches. Logic lives in services/arena/."""
from __future__ import annotations

from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from database import get_db
from services.arena import decks, matches, opponents
from services.arena.engine import ArenaError

router = APIRouter(prefix="/api/arena", tags=["arena"])


def _call(fn, *args, **kwargs):
    try:
        return fn(*args, **kwargs)
    except LookupError as exc:
        raise HTTPException(404, str(exc)) from exc
    except (ValueError, ArenaError) as exc:
        raise HTTPException(400, str(exc)) from exc


class DeckSlot(BaseModel):
    card_id: int
    count: int = Field(1, ge=1, le=3)


class DeckIn(BaseModel):
    name: str = "New deck"
    leader_card_id: Optional[int] = None
    slots: list[DeckSlot] = []
    relic_card_ids: list[int] = Field(default_factory=list, max_length=3)


class MatchIn(BaseModel):
    deck_id: int
    opponent_id: int
    difficulty: Literal["easy", "normal", "brutal"] = "normal"
    flip_card_id: Optional[int] = None     # a "flip" Bond relic: the Scene to flip
    stake_card_ids: list[int] = Field(default_factory=list, max_length=20)
    all_in: bool = False


class ActionIn(BaseModel):
    type: Literal["play", "resolve", "end_turn", "edge", "cum", "surrender", "moment", "choose", "open_window", "taunt",
                  "pick", "redraw", "give_up", "hof", "clash", "attack", "cover", "counter"]
    uid: Optional[str] = None
    target: Optional[str] = None    # attack: an enemy performer's uid, or none for her face; play: who an effect aims at
    hit: int = 0
    image_id: Optional[int] = None
    phase: Optional[Literal["finish", "milking", "ruin", "tease", "surrender"]] = None  # after the match
    event: Optional[str] = None  # moment name
    pattern: Optional[dict] = None  # choose: {speed, zone, rhythm} for an action card
    n: Optional[int] = None         # resolve: which play the client's timer belongs to
    index: Optional[int] = None     # taunt: which of the three options
    ability: Optional[Literal["assist", "printed", "scripted"]] = None   # hof: which power


class PrefsIn(BaseModel):
    hide_male_artists: Optional[bool] = None
    tutorial_done: Optional[bool] = None


@router.post("/tutorial")
def start_tutorial(db: Session = Depends(get_db)):
    from services.arena import tutorial
    return _call(tutorial.start_tutorial, db)


@router.get("/settings")
def get_prefs():
    from services.arena import prefs
    return prefs.get()


@router.put("/settings")
def put_prefs(body: PrefsIn):
    from services.arena import prefs
    return prefs.update(body.model_dump())


@router.get("/collection")
def collection(db: Session = Depends(get_db)):
    return decks.collection(db)


@router.get("/decks")
def list_decks(db: Session = Depends(get_db)):
    return decks.list_decks(db)


@router.post("/decks")
def create_deck(body: DeckIn, db: Session = Depends(get_db)):
    return _call(decks.save_deck, db, None, body.name, body.leader_card_id,
                 [s.model_dump() for s in body.slots], body.relic_card_ids)


@router.put("/decks/{deck_id}")
def update_deck(deck_id: int, body: DeckIn, db: Session = Depends(get_db)):
    return _call(decks.save_deck, db, deck_id, body.name, body.leader_card_id,
                 [s.model_dump() for s in body.slots], body.relic_card_ids)


@router.delete("/decks/{deck_id}")
def delete_deck(deck_id: int, db: Session = Depends(get_db)):
    _call(decks.delete_deck, db, deck_id)
    return {"ok": True}


@router.get("/opponents")
def list_opponents(db: Session = Depends(get_db)):
    return opponents.list_opponents(db)


@router.get("/matches")
def match_history(limit: int = 50, db: Session = Depends(get_db)):
    return matches.history(db, limit=max(1, min(limit, 200)))


@router.get("/matches/active")
def active_match(db: Session = Depends(get_db)):
    match = matches.active_match(db)
    return matches.get_match(db, match.id) if match else None


@router.post("/matches")
def start_match(body: MatchIn, db: Session = Depends(get_db)):
    return _call(matches.start_match, db, body.deck_id, body.opponent_id, body.difficulty, body.flip_card_id,
                 body.stake_card_ids, body.all_in)


@router.get("/matches/{match_id}")
def get_match(match_id: int, db: Session = Depends(get_db)):
    return _call(matches.get_match, db, match_id)


@router.post("/matches/{match_id}/action")
def match_action(match_id: int, body: ActionIn, db: Session = Depends(get_db)):
    return _call(matches.apply_action, db, match_id, body.model_dump())


class PortraitIn(BaseModel):
    mood: Literal["soft", "horny", "angry", "break"]
    image_id: Optional[int] = None    # null clears the manual pick


@router.get("/summary")
def arena_summary(db: Session = Depends(get_db)):
    return matches.summary(db)


@router.get("/creators/{creator_id}")
def creator_arena(creator_id: int, db: Session = Depends(get_db)):
    return _call(matches.creator_info, db, creator_id)


@router.get("/creators/{creator_id}/portrait-candidates")
def portrait_candidates(creator_id: int, mood: str = "soft", db: Session = Depends(get_db)):
    from services.arena.content import portrait_candidates as candidates
    return candidates(db, creator_id, mood)


@router.put("/creators/{creator_id}/portraits")
def set_portrait(creator_id: int, body: PortraitIn, db: Session = Depends(get_db)):
    return _call(matches.set_portrait, db, creator_id, body.mood, body.image_id)


class RunIn(BaseModel):
    deck_id: int
    voice: Literal["erika", "leader"] = "erika"


@router.post("/runs")
def start_run(body: RunIn, db: Session = Depends(get_db)):
    from services.arena import runs
    return _call(runs.start_run, db, body.deck_id, body.voice)


@router.get("/runs/best")
def run_best(db: Session = Depends(get_db)):
    from services.arena import runs
    return runs.best_scores(db)


class StakePreviewIn(BaseModel):
    opponent_id: int
    card_ids: list[int] = Field(default_factory=list, max_length=20)
    all_in: bool = False
    deck_id: Optional[int] = None


class DoubleIn(BaseModel):
    card_ids: list[int] = Field(default_factory=list, max_length=20)
    deck_id: Optional[int] = None


@router.post("/stakes/preview")
def stake_preview(body: StakePreviewIn, db: Session = Depends(get_db)):
    return _call(matches.stake_preview, db, body.opponent_id, body.card_ids, body.all_in, body.deck_id)


@router.post("/matches/{match_id}/double")
def double_or_nothing(match_id: int, body: DoubleIn, db: Session = Depends(get_db)):
    return _call(matches.double_or_nothing, db, match_id, body.card_ids, body.deck_id)


class RankedIn(BaseModel):
    deck_id: int
    opponent_id: Optional[int] = None     # none = matchmaking picks (the normal case)


class PromotionIn(BaseModel):
    deck_id: int
    offering_card_ids: list[int] = Field(default_factory=list, max_length=10)


@router.get("/ranked/me")
def ranked_me(db: Session = Depends(get_db)):
    from services.arena import ranked
    return ranked.me(db)


@router.get("/ranked/standings")
def ranked_standings(db: Session = Depends(get_db)):
    from services.arena import ranked
    return ranked.standings(db)


@router.get("/ranked/feed")
def ranked_feed(db: Session = Depends(get_db)):
    from services.arena import ranked
    return ranked.feed(db)


@router.get("/ranked/opponents")
def ranked_opponents(db: Session = Depends(get_db)):
    from services.arena import ranked
    return ranked.opponents(db)


@router.get("/ranked/seasons")
def ranked_seasons(db: Session = Depends(get_db)):
    from services.arena import ranked
    return ranked.seasons(db)


@router.post("/ranked/matches")
def ranked_start(body: RankedIn, db: Session = Depends(get_db)):
    from services.arena import ranked
    return _call(ranked.start, db, body.deck_id, body.opponent_id)


@router.post("/ranked/promotion")
def ranked_promotion(body: PromotionIn, db: Session = Depends(get_db)):
    from services.arena import ranked
    return _call(ranked.start_promotion, db, body.deck_id, body.offering_card_ids)
