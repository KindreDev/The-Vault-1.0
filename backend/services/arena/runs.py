"""Edge Run orchestration: start, actions, logging, the end of a run (rules §7).

Runs are ArenaMatch rows with mode "run". Real edges and cums are logged in the
Vault stats exactly like battles; a finished run is a session, counts for the
daily quest "Finish an Edge Run", and the deck keeps its best score.
"""
from __future__ import annotations

import json
import logging
import random
from datetime import datetime

from sqlalchemy.orm import Session

from models import ArenaDeck, ArenaMatch, Card, Creator, Image, SessionLog
from services.arena import dialogue, run as run_engine
from services.arena.cards import build_profiles
from services.arena.decks import deck_contents

log = logging.getLogger(__name__)
CREDITS_PER_POINTS = 10           # 1 credit per 10 points (tune)
FINISHED = ("deck_done", "window", "cum")   # "Finish an Edge Run" counts these, not failed / gave up
ERIKA = {"kind": "erika", "name": "Erika", "personality": "erika", "vulgarity": 70, "avatar": "/api/companion/avatar"}


def _voice(db: Session, choice: str, leader_profile: dict | None) -> dict:
    if choice == "leader" and leader_profile and leader_profile.get("creators"):
        creator = db.get(Creator, leader_profile["creators"][0])
        if creator:
            return {"kind": "leader", "id": creator.id, "name": creator.name,
                    "personality": creator.personality_type or "bold", "vulgarity": creator.vulgarity,
                    "avatar": f"/api/creators/{creator.id}/avatar" if creator.avatar_path else None}
    return dict(ERIKA)


RUN_PRIORITY = ("run_failed", "run_window_done", "run_cum", "run_deck_done", "run_gave_up", "run_overload",
                "run_window", "run_dare_survived", "run_dare_failed", "run_bank_big", "run_chain_broken", "run_bank",
                "run_heat_high", "run_dare_start", "run_calm", "run_shift", "run_window_missed", "run_redraw",
                "run_bank_empty", "run_start", "run_stalling", "run_cum_after", "run_edge_after")


def pick_line(state: dict, events: list, rng: random.Random) -> dict | None:
    voice = state["voice"]
    ranked = sorted((ev for ev in events if ev["event"] in RUN_PRIORITY), key=lambda ev: RUN_PRIORITY.index(ev["event"]))
    for ev in ranked:
        name = ev["event"]
        text = dialogue.line(name, personality=voice.get("personality"), vulgarity=voice.get("vulgarity"),
                             tokens={"name": voice.get("name"), "points": ev.get("points")}, rng=rng)
        if text:
            return {"event": name, "text": text}
    return None


def _payload(match: ArenaMatch, state: dict, *, faces: dict | None = None, events=None, line=None) -> dict:
    out = {
        "id": match.id, "mode": "run", "status": match.status, "deck_id": match.deck_id,
        "opponent_id": match.opponent_id,
        "started_at": match.started_at.isoformat() if match.started_at else None,
        "state": run_engine.public_state(state), "events": events or [], "line": line,
        "rewards": json.loads(match.rewards_json) if match.rewards_json else None,
    }
    if faces is not None:
        out["faces"] = faces
    return out


def start_run(db: Session, deck_id: int, voice: str = "erika") -> dict:
    from services.arena.matches import _faces, _locked_retry, active_match

    def go(db: Session):
        if active_match(db):
            raise ValueError("Finish or surrender your current match first")
        deck, expanded, _relics = deck_contents(db, deck_id)
        ids = set(expanded) | ({deck.leader_card_id} if deck.leader_card_id else set())
        profiles = build_profiles(db, db.query(Card).filter(Card.id.in_(list(ids))).all())
        leader = profiles.get(deck.leader_card_id)
        seed = random.SystemRandom().randrange(1, 2 ** 31)
        state, events = run_engine.new_run(seed=seed, cards=[profiles[c] for c in expanded if c in profiles],
                                           leader=leader, voice=_voice(db, voice, leader))
        faces = _faces(db, [c["card_id"] for c in state["cards"].values()])
        creator_id = (leader or {}).get("creators", [None])[0] if leader else None
        match = ArenaMatch(mode="run", opponent_id=creator_id, deck_id=deck.id, difficulty="run",
                           status="active", seed=seed, state_json=json.dumps(state), cards_json=json.dumps(faces))
        db.add(match)
        db.commit()
        line = pick_line(state, events, random.Random(f"{seed}:line:0"))
        return _payload(match, state, faces=faces, events=events, line=line)

    return _locked_retry(db, go)


def stage_file(state: dict, action: dict) -> int | None:
    known = {f["id"] for c in state["cards"].values() for f in c["files"]}
    try:
        claimed = int(action.get("image_id")) if action.get("image_id") is not None else None
    except (TypeError, ValueError):
        claimed = None
    if claimed in known:
        return claimed
    pending = state.get("pending")
    if pending and pending.get("uid"):
        files = state["cards"][pending["uid"]]["files"]
        if files:
            return files[min(len(files) - 1, max(0, int(action.get("hit") or 0)))]["id"]
    shown = state["stats"].get("files_shown") or []
    return shown[-1] if shown else None


def apply_run_action(db: Session, match: ArenaMatch, action: dict) -> dict:
    """Called by matches._apply_action (under the Arena lock) for mode "run"."""
    from services.arena.matches import _log_real
    state = json.loads(match.state_json)
    kind = action.get("type")
    image_id = stage_file(state, action) if kind in ("edge", "cum") else None
    try:
        state, events = run_engine.apply(state, action)
    except run_engine.RunError as error:
        from services.arena.engine import ArenaError
        raise ArenaError(str(error)) from error
    rewards = None
    if state["result"] and match.status == "active":
        rewards = _finalize(db, match, state)
    match.state_json = json.dumps(state)
    db.commit()
    if kind in ("edge", "cum"):
        try:
            _log_real(db, kind, image_id)
        except Exception:  # noqa: BLE001 — the run must survive a stats hiccup
            db.rollback()
            log.exception("Arena run: could not log the %s", kind)
    line = pick_line(state, events, random.Random(f"{state['seed']}:line:{state['step']}"))
    return _payload(match, state, events=events, line=line) | ({"rewards": rewards} if rewards else {})


def _finalize(db: Session, match: ArenaMatch, state: dict) -> dict:
    from services import gamification as gami
    from services.cards import _award_credits
    result = state["result"]
    now = datetime.utcnow()
    finished = result["reason"] in FINISHED
    match.status = "won" if finished else "lost"
    match.result_reason = result["reason"]
    match.ended_at = now
    rewards: dict = {"score": result["score"], "banked": result["banked"], "reason": result["reason"]}
    deck = db.get(ArenaDeck, match.deck_id) if match.deck_id else None
    if deck is not None:
        previous = deck.best_run or 0
        if result["score"] > previous:
            deck.best_run = result["score"]
            rewards["new_best"] = True
        rewards["best"] = max(previous, result["score"])
    credits = result["score"] // CREDITS_PER_POINTS if finished else 0
    if credits > 0:
        _award_credits(db, "arena_run", credits)
        rewards["credits"] = credits
    if not match.session_logged:
        started = match.started_at or now
        duration = max(1, int((now - started).total_seconds()))
        shown = state["stats"].get("files_shown") or []
        last_file = shown[-1] if shown and db.get(Image, shown[-1]) else None
        db.add(SessionLog(creator_id=match.opponent_id, duration_sec=duration, image_id=last_file,
                          notes=f"Arena Edge Run {match.id}: {result['reason']}, score {result['score']}"))
        match.session_logged = True
        db.flush()
        gami.notify_action(db, "session_logged", extra={"duration_sec": duration})
        if finished:
            gami.notify_action(db, "edge_run_finished")
    match.rewards_json = json.dumps(rewards)
    from services.arena import memory
    memory.record_run(db, match, state, rewards)
    return rewards


def best_scores(db: Session) -> list[dict]:
    rows = db.query(ArenaDeck).order_by(ArenaDeck.best_run.desc().nullslast(), ArenaDeck.id).all()
    return [{"deck_id": d.id, "name": d.name, "best": d.best_run or 0} for d in rows]
