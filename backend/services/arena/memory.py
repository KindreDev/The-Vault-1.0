"""Arena chat memory (rules §9, §11.4 M9): a short record of every match, written
when it ends, fed into her AI chat persona so she can bring it up later.

Records are saved whether or not the AI chat is set up (no Ollama needed to
write them). creator_id None = Erika (her Edge Runs).
"""
from __future__ import annotations

from datetime import datetime

from sqlalchemy.orm import Session

from models import ArenaMemory

PROMPT_RECORDS = 5

HOW = {
    "ko": "he broke your Stamina without cumming",
    "her_deck_out": "you ran out of cards",
    "sudden_death": "he outlasted you in sudden death",
    "climax": "he came right inside his own climax window and finished you",
    "cum": "he came before he could break you",
    "stamina": "his Stamina hit zero and you ruined him",
    "deck_out": "he ran out of cards",
    "surrender": "he surrendered",
}


def record_battle(db: Session, match, state: dict, won: bool, rewards: dict) -> None:
    reason = state["result"]["reason"]
    when = datetime.utcnow().strftime("%Y-%m-%d")
    kind = "a Ranked match" if match.mode == "ranked" else "an Arena battle"
    winner = "He beat you" if won else "You beat him"
    parts = [f"{when}: {winner} in {kind} on {match.difficulty.capitalize()}: {HOW.get(reason, reason)} (round {state['round']})."]
    stakes = rewards.get("stakes") or {}
    if stakes.get("cards"):
        n = len(stakes["cards"])
        parts.append(f"He won {n} of your cards." if won else f"You took {n} of his cards.")
    ranked = rewards.get("ranked") or {}
    if ranked.get("promoted"):
        parts.append(f"He used you to promote to {ranked['promoted']}.")
    elif ranked.get("demoted"):
        parts.append(f"You demoted him to {ranked['demoted']}.")
    if rewards.get("denied_hours"):
        parts.append(f"He begged and you refused; you denied him a rematch for {rewards['denied_hours']} hours.")
    if state["stats"].get("cums", 0) > 1:
        parts.append(f"He came {state['stats']['cums']} times in total.")
    db.add(ArenaMemory(creator_id=match.opponent_id, match_id=match.id, created_at=datetime.utcnow(),
                       summary=" ".join(parts)))


def record_run(db: Session, match, state: dict, rewards: dict) -> None:
    voice = state.get("voice") or {}
    when = datetime.utcnow().strftime("%Y-%m-%d")
    result = state["result"]
    text = {
        "window": f"he came in the cum window and doubled his score to {result['score']}",
        "cum": f"he came early and kept {result['score']} points",
        "deck_done": f"he played through the whole deck for {result['score']} points",
        "failed": "he overloaded three times and failed the run",
        "gave_up": f"he gave up with {result['score']} points",
    }.get(result["reason"], result["reason"])
    creator_id = voice.get("id") if voice.get("kind") == "leader" else None
    db.add(ArenaMemory(creator_id=creator_id, match_id=match.id, created_at=datetime.utcnow(),
                       summary=f"{when}: You guided him through an Edge Run: {text}."))


def prompt_section(db: Session, creator_id: int | None) -> str:
    rows = (db.query(ArenaMemory).filter(ArenaMemory.creator_id.is_(None) if creator_id is None
                                         else ArenaMemory.creator_id == creator_id)
            .order_by(ArenaMemory.id.desc()).limit(PROMPT_RECORDS).all())
    if not rows:
        return ""
    lines = "\n".join(f"- {r.summary}" for r in reversed(rows))
    return ("\n\n=== THE ARENA (your card battles with him, newest last) ===\n" + lines +
            "\nYou remember these. Bring one up now and then the way you would: gloat about a win, "
            "be sore or impressed about a loss, tease him about how he came. Don't recite them as a list.")
