"""Arena match orchestration: start, actions, logging, rewards, history.

Every real edge and cum pressed in the Arena is logged in the normal Vault
stats (rules §3) against the file on the stage, through the same services the
rest of the app uses, so counters and activity_event rows stay in one place.
"""
from __future__ import annotations

import json
import logging
import random
import threading
from datetime import datetime, timedelta

from sqlalchemy import func
from sqlalchemy.orm import Session

from models import (
    ArenaCreatorProgress, ArenaMatch, Card, CardAcquisition, Creator, Image, SessionLog, Tag,
)
from services.arena import dialogue, engine, rules
from services.arena.cards import build_profiles, file_tag_ids
from services.arena.content import best_content, best_gallery, best_scripted_video, her_palette, mood_portraits
from services.arena.decks import deck_contents
from services.arena.opponents import build_her_deck, creator_ranks, power_for_rank
from services.cards import _card_to_dict

TASTE_TOP = 25
TASTE_MIN_MATCHES = 2
REWARD_CREDITS = 60                     # (tune)
FEATURED_DAYS = 1
REMATCH_DAMAGE_STEP = 0.04              # +4% her damage per rematch level, capped (tune)
REMATCH_DAMAGE_CAP = 1.3
# One Arena action at a time per process: a slow request (logging a cum can
# take seconds) must never let a later timer's `resolve` run beside it.
_ACTION_LOCK = threading.RLock()
log = logging.getLogger(__name__)
LOCKED_RETRIES = 12          # × SQLite's 5 s busy wait ≈ one minute
REWARD_CARD_WEIGHT = {"C": 5, "R": 4, "SR": 2.5, "UR": 1.2, "SPR": 0.5}

DIALOGUE_PRIORITY = (
    "result", "cum_her_attack", "cum_own_content", "cum_turn", "super_effective", "mirror_hit",
    "reward_cum", "last_block", "block", "beg_ignored", "low_composure", "low_stamina", "sudden_death",
    "her_play", "edge_own_content", "pull_back", "edge_again", "cum_after", "edge_after",
    "ruin_cum", "milking_cum", "tease_cum", "ruin_edge", "milking_edge",
    "milking_start", "leave_unlocked", "ruin_start", "ruin_again", "ruin_done",
    "tease_start", "tease_done", "surrender_milking", "surrender_done", "finish_script", "stalling",
    "surrender", "match_start", "her_turn",
)
# M3 beats slot in by importance: windows and Dares beat ordinary card lines.
DIALOGUE_PRIORITY = DIALOGUE_PRIORITY[:4] + (
    "cum_her_window", "climax_cum", "her_window", "player_window", "window_survived", "window_closed",
    "dare_failed", "dare_survived", "window_block", "beg_mercy", "beg_finish", "beg_tease",
    "holding_it", "her_skipped", "dare_start", "action_calm", "action_shift",
    "milk_start", "milk_done",
    "taunt_praise_works", "taunt_praise_fails", "taunt_praise_backfires",
    "taunt_tease_works", "taunt_tease_fails", "taunt_tease_backfires",
    "taunt_provoke_works", "taunt_provoke_fails", "taunt_provoke_backfires",
    "taunt_flirt_works", "taunt_flirt_fails", "taunt_flirt_backfires",
    "mood_neutral",
    "crown_clash", "last_stand", "dethroned_heal", "her_window_boosted", "scripted_dare_start",
    "assist_joins", "assist_play", "assist_tick", "encore", "steal", "steal_nothing", "hof_printed",
    "unblockable", "clash_edge", "clash_done", "cum_clash", "reigning_start", "dethroned_start",
    "your_girl_flustered", "her_girl_flustered", "cover", "her_cover",
) + DIALOGUE_PRIORITY[4:]



def _taste_map(db: Session, profiles_by_uid: dict[str, dict]) -> dict[str, str]:
    """Her card uids that hit the player's taste → the tag name that does it."""
    from services.tag_insights import _liked_tags
    liked = list(_liked_tags(db, top=TASTE_TOP).items())
    if not liked:
        return {}
    weight = dict(liked)
    file_ids = sorted({f["id"] for p in profiles_by_uid.values() for f in p["files"]})
    tags = file_tag_ids(db, file_ids)
    names = {tid: name for tid, name in db.query(Tag.id, Tag.name).filter(Tag.id.in_(list(weight))).all()}
    out = {}
    for uid, profile in profiles_by_uid.items():
        found: set[int] = set()
        for f in profile["files"]:
            found |= tags.get(f["id"], set()) & set(weight)
        if len(found) >= TASTE_MIN_MATCHES:
            best = max(found, key=lambda t: weight[t])
            out[uid] = names.get(best, "that")
    return out


FACE_PREP_TYPES = {"creator", "variant", "collab", "gallery", "hof", "bond"}


def _faces(db: Session, card_ids) -> dict[str, dict]:
    """Card faces for the match. Her catalogue cards are often unowned, so their
    TCG face was never frozen. Freeze it now, with the same preparation a pull
    uses, and keep it: the card exists, so it can be seen before you own it
    (Ricardo 2026-12-02). One savepoint per card, so a failing card only falls
    back to the plain face and never breaks the match start."""
    from services.foundation_catalog import prepare_acquired_visual
    cards = db.query(Card).filter(Card.id.in_(list(set(card_ids)))).all()
    for card in cards:
        if card.visual_recipe or _enum_value(card.card_type) not in FACE_PREP_TYPES:
            continue
        savepoint = db.begin_nested()
        try:
            if prepare_acquired_visual(db, card):
                savepoint.commit()
            else:
                savepoint.rollback()
        except Exception:  # noqa: BLE001 — the plain fallback face is fine
            savepoint.rollback()
    return {str(c.id): _card_to_dict(db, c) for c in cards}


def _enum_value(value) -> str:
    return value.value if hasattr(value, "value") else str(value)


def _opponent(creator: Creator) -> dict:
    return {
        "id": creator.id, "name": creator.name,
        "personality": creator.personality_type or "bold",
        "vulgarity": creator.vulgarity,
        "avatar": f"/api/creators/{creator.id}/avatar" if creator.avatar_path else None,
    }


def active_match(db: Session) -> ArenaMatch | None:
    return (db.query(ArenaMatch).filter(ArenaMatch.status == "active")
            .order_by(ArenaMatch.id.desc()).first())


def _pick_line(state: dict, events: list, faces: dict, rng: random.Random) -> dict | None:
    opponent = state["opponent"]
    keyed = []
    for ev in events:
        name = ev["event"]
        if name in ("win", "loss"):
            keyed.append(("result", f"{name}_{ev['reason']}", ev))
        elif name == "play" and ev["who"] == "her":
            keyed.append(("her_play", f"her_plays_{ev['role']}", ev))
        elif ev.get("who") == "her" and name in DIALOGUE_PRIORITY:
            keyed.append((name, name, ev))
    keyed.sort(key=lambda k: DIALOGUE_PRIORITY.index(k[0]))
    for _, key, ev in keyed:
        card_name = None
        if ev.get("uid"):
            card = state["cards"].get(ev["uid"]) or {}
            face = faces.get(str(card.get("card_id"))) or {}
            card_name = face.get("display_name") or face.get("gallery_name") or face.get("creator_name")
        text = dialogue.line(key, personality=opponent.get("personality"), vulgarity=opponent.get("vulgarity"),
                             tokens={"name": opponent["name"], "card": card_name, "tag": ev.get("tag")}, rng=rng)
        if text:
            return {"event": key, "text": text}
    return None


def denied_until(progress: ArenaCreatorProgress | None) -> datetime | None:
    if progress and progress.denied_until and progress.denied_until > datetime.utcnow():
        return progress.denied_until
    return None


def _locked_retry(db: Session, fn, *args):
    """Run fn under the Arena lock, retrying while SQLite is busy (another job
    holding the write lock). The engine is pure and the state is re-read on each
    try, so a retry can never apply an action twice."""
    from sqlalchemy.exc import OperationalError
    with _ACTION_LOCK:
        for attempt in range(LOCKED_RETRIES):
            try:
                return fn(db, *args)
            except OperationalError as error:
                db.rollback()
                if "locked" not in str(error).lower() or attempt == LOCKED_RETRIES - 1:
                    raise
                log.warning("Arena: database busy, retrying (%s)", attempt + 1)


def start_match(db: Session, deck_id: int, opponent_id: int, difficulty: str,
                flip_card_id: int | None = None, stake_card_ids: list[int] | None = None,
                all_in: bool = False, double_of: int | None = None, ranked: dict | None = None) -> dict:
    return _locked_retry(db, _start_match, deck_id, opponent_id, difficulty, flip_card_id,
                         stake_card_ids or [], all_in, double_of, ranked)


def stake_seed(opponent_id: int, card_ids: list[int], all_in: bool) -> int:
    """Her matching stake is seeded by what the player puts up, so the preview and
    the real match pick the same cards."""
    import zlib
    return zlib.crc32(f"{opponent_id}:{sorted(card_ids)}:{all_in}".encode())


def _start_match(db: Session, deck_id: int, opponent_id: int, difficulty: str,
                 flip_card_id: int | None = None, stake_card_ids: list[int] | None = None,
                 all_in: bool = False, double_of: int | None = None, ranked: dict | None = None) -> dict:
    if active_match(db):
        raise ValueError("Finish or surrender your current match first")
    if ranked and (stake_card_ids or all_in or double_of):
        raise ValueError("Ranked stakes are automatic")
    locked = denied_until(db.get(ArenaCreatorProgress, opponent_id))
    if locked:
        minutes = max(1, round((locked - datetime.utcnow()).total_seconds() / 60))
        raise ValueError(f"She denied you. No rematch for another {minutes // 60} h {minutes % 60} min")
    if difficulty not in engine.DIFFICULTY:
        raise ValueError("Unknown difficulty")
    creator = db.get(Creator, opponent_id)
    if not creator:
        raise LookupError("Creator not found")
    deck, expanded, relic_ids = deck_contents(db, deck_id)
    seed = random.SystemRandom().randrange(1, 2 ** 31)
    rng = random.Random(seed)
    her = build_her_deck(db, opponent_id, rng)

    player_ids = set(expanded) | set(relic_ids) | ({deck.leader_card_id} if deck.leader_card_id else set())
    player_profiles = build_profiles(db, db.query(Card).filter(Card.id.in_(list(player_ids))).all())
    her_profiles = her["profiles"]
    # Her Month crowns: her real month-crown HOF card is her signature card (rules §6.2).
    from services.arena import hof as hof_rules
    power = hof_rules.power_level(db, opponent_id)
    signature = [cid for cid in power["month_cards"] if cid not in her["deck"]][:1]
    if signature:
        extra = build_profiles(db, db.query(Card).filter(Card.id.in_(signature)).all())
        if signature[0] in extra:
            her_profiles[signature[0]] = extra[signature[0]]
            weakest = min(range(len(her["deck"])), key=lambda i: sum(her_profiles.get(her["deck"][i], {}).get("hits", [0])))
            her["deck"][weakest] = signature[0]
    for profiles in (player_profiles, her_profiles):
        hof_ids = [cid for cid, prof in profiles.items() if prof["role"] == "hof"]
        meta = hof_rules.hof_meta(db, hof_ids, {cid: profiles[cid]["rarity"] for cid in hof_ids})
        for cid in hof_ids:
            profiles[cid]["hof"] = meta.get(cid)
    # Stat C: creator love (0..1) on every card, both sides (rules §4.5).
    from services.arena.love import creator_love
    love = creator_love(db)
    for profiles in (player_profiles, her_profiles):
        for prof in profiles.values():
            prof["love"] = max((love.get(c, 0.0) for c in prof["creators"]), default=0.0)
    player_cards = [player_profiles[cid] for cid in expanded if cid in player_profiles]
    her_cards = [her_profiles[cid] for cid in her["deck"] if cid in her_profiles]

    progress = db.get(ArenaCreatorProgress, opponent_id)
    level = progress.rematch_level if progress else 0
    rank = creator_ranks(db).get(opponent_id)
    her_damage = round(power_for_rank(rank) * min(REMATCH_DAMAGE_CAP, 1 + REMATCH_DAMAGE_STEP * level), 3)

    # Taste matches are computed per card id, then mapped to every copy's uid.
    her_unique = {cid: her_profiles[cid] for cid in set(her["deck"]) if cid in her_profiles}
    by_card = _taste_map(db, {str(cid): p for cid, p in her_unique.items()})
    state, events = engine.new_state(
        seed=seed, difficulty=difficulty, opponent=_opponent(creator),
        player_cards=player_cards, her_cards=her_cards,
        player_leader=player_profiles.get(deck.leader_card_id),
        her_leader=her_profiles.get(her["leader_card_id"]) if her["leader_card_id"] else None,
        taste={},
        relics=[player_profiles[cid] for cid in relic_ids if cid in player_profiles],
        flip_card_id=flip_card_id if flip_card_id in set(expanded) else None,
        her_best=best_content(db, opponent_id, deck_file_ids=[f["id"] for p in her_cards for f in p["files"]], limit=6),
        power=power, her_damage=her_damage,
    )
    state["taste"] = {uid: by_card[str(c["card_id"])] for uid, c in state["cards"].items()
                      if c["owner"] == "her" and str(c["card_id"]) in by_card}
    state["opponent"]["level"] = level
    state["opponent"]["hof_rank"] = rank
    state["opponent"]["palette"] = her_palette(db, opponent_id)
    state["opponent"]["portraits"] = {m: p["url"] for m, p in mood_portraits(db, opponent_id).items()}
    from services.crowns import crown_counts_bulk
    state["opponent"]["crowns"] = crown_counts_bulk(db, [opponent_id]).get(opponent_id, 0)

    if ranked:
        # §8.4: Ranked always plays for cards; a promotion adds the Offering to your side (§8.3).
        from services.arena import ranked as ranked_rules
        from services.arena import stakes as stake_rules
        tier = ranked_rules.player_row(db).tier
        mine = ranked_rules.auto_stake(db, expanded, deck.leader_card_id, tier, seed)
        cards = stake_rules.validate_player_stake(db, mine + list(ranked.get("offering") or []))
        theirs = stake_rules.her_stake(db, opponent_id, [c for c in cards if c.id in set(mine)][:len(mine)], seed)
        stakes = {"player": mine + list(ranked.get("offering") or []), "her": theirs, "ranked": True,
                  "offering": list(ranked.get("offering") or [])}
    else:
        stakes = _build_stakes(db, opponent_id, expanded, her["deck"], stake_card_ids or [], all_in, double_of)
    faces = _faces(db, [c["card_id"] for c in state["cards"].values()]
                   + (stakes["player"] + stakes["her"] if stakes else []))
    if stakes:
        state["stakes"] = {"player": stakes["player"], "her": stakes["her"], "all_in": stakes.get("all_in", False),
                           "double_of": stakes.get("double_of")}
    if ranked:
        state["ranked"] = {"kind": ranked["kind"], "offering": list(ranked.get("offering") or [])}
        state["flags"]["ranked"] = True
    match = ArenaMatch(mode="ranked" if ranked else "battle", opponent_id=opponent_id, deck_id=deck.id,
                       difficulty=difficulty, status="active", seed=seed, state_json=json.dumps(state),
                       cards_json=json.dumps(faces), stakes_json=json.dumps(stakes) if stakes else None,
                       ranked_json=json.dumps(ranked) if ranked else None)
    db.add(match)
    db.commit()
    if stakes and stakes.get("double_of"):
        old = db.get(ArenaMatch, stakes["double_of"])
        old_stakes = json.loads(old.stakes_json)
        old_stakes["doubled_by"] = match.id
        old.stakes_json = json.dumps(old_stakes)
        db.commit()
    line = _pick_line(state, events, faces, random.Random(f"{seed}:line:0"))
    return _payload(match, state, faces=faces, events=events, line=line)


def _build_stakes(db: Session, opponent_id: int, deck_cards: list[int], her_deck: list[int],
                  card_ids: list[int], all_in: bool, double_of: int | None) -> dict | None:
    from services.arena import stakes as stake_rules
    if all_in:
        stake_rules.validate_player_stake(db, deck_cards)
        return {"player": list(deck_cards), "her": list(her_deck), "all_in": True}
    if not card_ids and not double_of:
        return None
    if len(card_ids) > stake_rules.MAX_STAKE:
        raise ValueError(f"Stake at most {stake_rules.MAX_STAKE} cards (or go All-in)")
    cards = stake_rules.validate_player_stake(db, card_ids)
    her = stake_rules.her_stake(db, opponent_id, cards, stake_seed(opponent_id, card_ids, False))
    out = {"player": [c.id for c in cards], "her": her}
    if double_of:
        old = db.get(ArenaMatch, double_of)
        old_stakes = json.loads(old.stakes_json) if old and old.stakes_json else None
        if not old or old.status != "lost" or not old_stakes or old_stakes.get("doubled_by") or old.opponent_id != opponent_id:
            raise ValueError("Double or nothing only follows a lost stake match, once")
        from collections import Counter
        from services.arena.cards import card_rarity
        lost = {c.id: c for c in db.query(Card).filter(Card.id.in_(old_stakes["player"])).all()}
        want = Counter(card_rarity(lost[i]) for i in old_stakes["player"] if i in lost)
        have = Counter(card_rarity(c) for c in cards)
        if want != have:
            raise ValueError("Double or nothing: stake the same number of cards at the same rarities you lost")
        out["her"] = list(old_stakes["player"]) + her       # win = your cards back plus hers
        out["double_of"] = double_of
    return out


def stake_preview(db: Session, opponent_id: int, card_ids: list[int], all_in: bool, deck_id: int | None) -> dict:
    """What she would put up against this stake (the same pick the match will use)."""
    from services.arena import stakes as stake_rules
    if all_in:
        return {"all_in": True, "her": [], "note": "She stakes her whole match deck."}
    cards = stake_rules.validate_player_stake(db, card_ids)
    her = stake_rules.her_stake(db, opponent_id, cards, stake_seed(opponent_id, card_ids, False))
    return {"all_in": False, "her": [_card_to_dict(db, c) for c in db.query(Card).filter(Card.id.in_(her)).all()],
            "her_ids": her}


def double_or_nothing(db: Session, match_id: int, card_ids: list[int], deck_id: int | None = None) -> dict:
    """An instant rematch. The old deck often lost cards in the stake, so another deck can be used."""
    from services.arena.decks import deck_contents
    old = db.get(ArenaMatch, match_id)
    if not old:
        raise LookupError("Match not found")
    use = deck_id or old.deck_id
    try:
        deck_contents(db, use)
    except ValueError:
        raise ValueError("That deck lost cards in the stake. Pick another deck for the rematch.") from None
    return start_match(db, use, old.opponent_id, old.difficulty, stake_card_ids=card_ids, double_of=match_id)


def _payload(match: ArenaMatch, state: dict, *, faces: dict | None = None, events=None, line=None) -> dict:
    out = {
        "id": match.id, "status": match.status, "difficulty": match.difficulty,
        "opponent_id": match.opponent_id, "deck_id": match.deck_id,
        "started_at": match.started_at.isoformat() if match.started_at else None,
        "state": engine.public_state(state), "events": events or [], "line": line,
        "rewards": json.loads(match.rewards_json) if match.rewards_json else None,
    }
    if faces is not None:
        out["faces"] = faces
    return out


def get_match(db: Session, match_id: int) -> dict:
    match = db.get(ArenaMatch, match_id)
    if not match:
        raise LookupError("Match not found")
    if match.mode == "run":
        from services.arena.runs import _payload as run_payload
        return run_payload(match, json.loads(match.state_json), faces=json.loads(match.cards_json or "{}"))
    return _payload(match, json.loads(match.state_json), faces=json.loads(match.cards_json or "{}"))


def _stage_file(db: Session, state: dict, action: dict, match: ArenaMatch) -> int | None:
    """The file the edge/cum is logged against: what the client says is on the
    stage (if it belongs to this match), else the playing card's file, else her best file."""
    known = {f["id"] for c in state["cards"].values() for f in c["files"]}
    known |= set(state["stats"].get("files_shown", []))
    rewards = json.loads(match.rewards_json) if match.rewards_json else {}
    known |= {f["id"] for f in rewards.get("finish", [])}
    known |= {f["id"] for f in state["her"].get("best", [])}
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
    if shown:
        return shown[-1]
    best = best_content(db, state["opponent"]["id"], limit=1)
    return best[0]["id"] if best else None


def _log_real(db: Session, kind: str, image_id: int | None) -> None:
    from services import edges as edges_svc
    from services import gamification as gami
    if kind == "edge":
        edges_svc.log_edge(db, [image_id] if image_id else [])
    else:
        gami.credit_orgasm(db, [image_id] if image_id else [])


def apply_action(db: Session, match_id: int, action: dict) -> dict:
    return _locked_retry(db, _apply_action, match_id, action)


def _apply_action(db: Session, match_id: int, action: dict) -> dict:
    match = db.get(ArenaMatch, match_id)
    if not match:
        raise LookupError("Match not found")
    db.refresh(match)
    if match.mode == "run":
        from services.arena.runs import apply_run_action
        return apply_run_action(db, match, action)
    state = json.loads(match.state_json)
    faces = json.loads(match.cards_json or "{}")
    kind = action.get("type")
    image_id = _stage_file(db, state, action, match) if kind in ("edge", "cum") else None
    state, events = engine.apply(state, action)
    # The game result is saved first; a failure while logging the press into
    # the Vault stats must never lose a win or a loss.
    rewards = None
    if state["result"] and match.status == "active":
        rewards = _finalize(db, match, state)
    match.state_json = json.dumps(state)
    db.commit()
    if kind in ("edge", "cum"):
        try:
            _log_real(db, kind, image_id)
        except Exception:  # noqa: BLE001 — the match must survive a stats hiccup
            db.rollback()
            log.exception("Arena: could not log the %s in the Vault stats", kind)
    line = _pick_line(state, events, faces, random.Random(f"{state['seed']}:line:{state['step']}"))
    return _payload(match, state, events=events, line=line) | ({"rewards": rewards} if rewards else {})


def _finalize(db: Session, match: ArenaMatch, state: dict) -> dict:
    """Runs once per match: result, progress, rewards and the session log."""
    from services import gamification as gami
    from services.physical_cards import grant_card_copy
    won = state["result"]["winner"] == "player"
    now = datetime.utcnow()
    match.status = "won" if won else "lost"
    match.result_reason = state["result"]["reason"]
    match.ended_at = now
    opponent_id = match.opponent_id
    if match.mode == "tutorial":
        return _finalize_tutorial(db, match, state, won, now)

    progress = db.get(ArenaCreatorProgress, opponent_id)
    if not progress:
        progress = ArenaCreatorProgress(creator_id=opponent_id, wins=0, losses=0, rematch_level=0)
        db.add(progress)
    level_before = progress.rematch_level or 0
    progress.last_result = match.status
    progress.last_played_at = now
    rewards: dict = {"won": won, "reason": match.result_reason}
    if won:
        progress.wins = (progress.wins or 0) + 1
        progress.rematch_level = level_before + 1
        if not progress.conquered_at:
            progress.conquered_at = now
            rewards["conquered"] = True
        mult = engine.DIFFICULTY[match.difficulty]["rewards"]
        credits = REWARD_CREDITS * mult * (1 + 0.1 * level_before)
        if match.result_reason == "climax" and state["flags"].get("held_cum"):
            credits *= rules.HELD_CREDIT_BONUS
            rewards["held"] = True
        credits = round(credits)
        from services.cards import _award_credits
        _award_credits(db, "arena_win", credits)
        rewards["credits"] = credits
        candidates = [c for c in state["cards"].values()
                      if c["owner"] == "her" and c["role"] in ("scene", "gallery", "cosplay", "collab")]
        if candidates:
            rng = random.Random(f"{state['seed']}:reward")
            pick = rng.choices(candidates, weights=[REWARD_CARD_WEIGHT[c["rarity"]] for c in candidates])[0]
            from services.arena.stakes import prepare_face
            prepare_face(db, pick["card_id"])
            acquisition = CardAcquisition(card_id=pick["card_id"], quantity=1, acquired_at=now,
                                          source_type="arena", source_id=f"match:{match.id}")
            db.add(acquisition)
            db.flush()
            grant_card_copy(db, pick["card_id"], acquisition_id=acquisition.id, acquired_at=now)
            rewards["card"] = _card_to_dict(db, db.get(Card, pick["card_id"]))
        if match.result_reason in ("ko", "her_deck_out", "sudden_death"):
            deck_files = [f["id"] for c in state["cards"].values() if c["owner"] == "her" for f in c["files"]]
            finish = best_content(db, opponent_id, deck_file_ids=deck_files, limit=6)
            # Rules §6.13: a funscripted video plays with its real script when she has one.
            if not any(f.get("has_funscript") for f in finish):
                scripted = best_scripted_video(db, opponent_id)
                if scripted:
                    finish = [scripted] + [f for f in finish if f["id"] != scripted["id"]][:5]
            rewards["finish"] = finish
        featured = best_gallery(db, opponent_id)
        if featured:
            # Rules §6.13: her best set is featured on the Dashboard for a day.
            featured["until"] = (now + timedelta(days=FEATURED_DAYS)).isoformat() + "Z"
            featured["creator_id"], featured["creator_name"] = opponent_id, state["opponent"]["name"]
            rewards["featured"] = featured
    else:
        progress.losses = (progress.losses or 0) + 1
        if state["flags"].get("beg_refused"):
            # Begging failed and then the player lost: denial lock (rules §6.11).
            hours = rules.DENIAL_HOURS[match.difficulty]
            progress.denied_until = now + timedelta(hours=hours)
            rewards["denied_hours"] = hours
    if match.stakes_json:
        from services.arena import stakes as stake_rules
        moved = stake_rules.settle(db, match, won)
        moved["faces"] = {str(c.id): _card_to_dict(db, c)
                          for c in db.query(Card).filter(Card.id.in_(moved["cards"] + moved["missing"])).all()}
        rewards["stakes"] = moved
        if won and moved.get("all_in"):
            bonus = round(stake_rules.ALL_IN_BONUS * engine.DIFFICULTY[match.difficulty]["rewards"])
            from services.cards import _award_credits
            _award_credits(db, "arena_all_in", bonus)
            rewards["all_in_bonus"] = bonus
        if not won:
            old_stakes = json.loads(match.stakes_json)
            rewards["double_available"] = (not old_stakes.get("doubled_by") and not old_stakes.get("all_in")
                                           and not old_stakes.get("ranked"))
    if match.mode == "ranked":
        from services.arena import ranked as ranked_rules
        ranked_rules.after_match(db, match, state, won, rewards)
    from services.arena import memory
    memory.record_battle(db, match, state, won, rewards)
    match.rewards_json = json.dumps(rewards, default=str)

    if not match.session_logged:
        started = match.started_at or now
        duration = max(1, int((now - started).total_seconds()))
        shown = state["stats"].get("files_shown") or []
        last_file = shown[-1] if shown else None
        if last_file and not db.get(Image, last_file):
            last_file = None
        db.add(SessionLog(creator_id=opponent_id, duration_sec=duration, image_id=last_file,
                          notes=f"Arena match {match.id}: {match.status} ({match.result_reason})"))
        match.session_logged = True
        db.flush()
        gami.notify_action(db, "session_logged", extra={"duration_sec": duration})
        gami.unlock_achievement(db, "first_session")
    return rewards


def _finalize_tutorial(db: Session, match: ArenaMatch, state: dict, won: bool, now: datetime) -> dict:
    """The guided first match: no record, no cards, no credits. A win still
    plays her best content as the reward finish, and the session is logged."""
    from services.arena import prefs
    rewards: dict = {"won": won, "reason": match.result_reason, "tutorial": True}
    if won:
        deck_files = [f["id"] for c in state["cards"].values() if c["owner"] == "her" for f in c["files"]]
        rewards["finish"] = best_content(db, match.opponent_id, deck_file_ids=deck_files, limit=6)
    prefs.update({"tutorial_done": True})
    match.rewards_json = json.dumps(rewards, default=str)
    if not match.session_logged:
        duration = max(1, int((now - (match.started_at or now)).total_seconds()))
        db.add(SessionLog(creator_id=match.opponent_id, duration_sec=duration, image_id=None,
                          notes=f"Arena tutorial {match.id}: {match.status}"))
        match.session_logged = True
    return rewards


def summary(db: Session) -> dict:
    """Dashboard widget: record, conquered count and the featured set (if still live)."""
    progress = db.query(ArenaCreatorProgress).all()
    record = _battle_record(db)
    featured = None
    now = datetime.utcnow()
    for match in (db.query(ArenaMatch).filter(ArenaMatch.status == "won").order_by(ArenaMatch.id.desc()).limit(10).all()):
        f = (json.loads(match.rewards_json) if match.rewards_json else {}).get("featured")
        if f and match.ended_at and match.ended_at + timedelta(days=FEATURED_DAYS) > now:
            featured = f
            break
    return {
        "wins": record[0], "losses": record[1],
        "conquered": sum(1 for p in progress if p.conquered_at), "featured": featured,
        "active": bool(active_match(db)),
    }


def creator_info(db: Session, creator_id: int) -> dict:
    """The Arena panel on her creator profile."""
    progress = db.get(ArenaCreatorProgress, creator_id)
    locked = denied_until(progress)
    return {
        "conquered": bool(progress and progress.conquered_at),
        "conquered_at": progress.conquered_at.isoformat() + "Z" if progress and progress.conquered_at else None,
        "wins": progress.wins if progress else 0, "losses": progress.losses if progress else 0,
        "rematch_level": progress.rematch_level if progress else 0,
        "denied_until": locked.isoformat() + "Z" if locked else None,
        "portraits": mood_portraits(db, creator_id),
    }


def set_portrait(db: Session, creator_id: int, mood: str, image_id: int | None) -> dict:
    from models import ArenaPortrait
    from services.arena.content import PORTRAIT_MOODS
    if mood not in PORTRAIT_MOODS:
        raise ValueError("Unknown mood")
    row = db.get(ArenaPortrait, (creator_id, mood))
    if image_id is None:
        if row:
            db.delete(row)
    else:
        if not db.get(Image, image_id):
            raise LookupError("Photo not found")
        if row:
            row.image_id = image_id
        else:
            db.add(ArenaPortrait(creator_id=creator_id, mood=mood, image_id=image_id))
    db.commit()
    return creator_info(db, creator_id)


def _battle_record(db: Session) -> tuple[int, int]:
    """Won and lost battles (Edge Runs have their own best scores)."""
    rows = (db.query(ArenaMatch.status, func.count(ArenaMatch.id))
            .filter(ArenaMatch.mode.notin_(("run", "tutorial")), ArenaMatch.status.in_(("won", "lost"))).group_by(ArenaMatch.status).all())
    counts = dict(rows)
    return counts.get("won", 0), counts.get("lost", 0)


def history(db: Session, limit: int = 50) -> dict:
    """The latest battles plus totals over every battle ever played."""
    finished = db.query(ArenaMatch).filter(ArenaMatch.mode.notin_(("run", "tutorial")), ArenaMatch.status.in_(("won", "lost")))
    totals = {"matches": 0, "won": 0, "edges": 0, "cums": 0, "credits": 0}
    for match in finished.all():
        state = json.loads(match.state_json)
        rewards = json.loads(match.rewards_json) if match.rewards_json else {}
        totals["matches"] += 1
        totals["won"] += match.status == "won"
        totals["edges"] += state.get("stats", {}).get("edges", 0)
        totals["cums"] += state.get("stats", {}).get("cums", 0)
        totals["credits"] += rewards.get("credits") or 0
    rows = (db.query(ArenaMatch, Creator.name).outerjoin(Creator, Creator.id == ArenaMatch.opponent_id)
            .filter(ArenaMatch.mode.notin_(("run", "tutorial")), ArenaMatch.status.in_(("won", "lost")))
            .order_by(ArenaMatch.id.desc()).limit(limit).all())
    out = []
    for match, name in rows:
        state = json.loads(match.state_json)
        rewards = json.loads(match.rewards_json) if match.rewards_json else {}
        out.append({
            "id": match.id, "opponent_id": match.opponent_id, "opponent_name": name,
            "difficulty": match.difficulty, "status": match.status, "reason": match.result_reason,
            "round": state.get("round"), "edges": state["stats"].get("edges", 0),
            "cums": state["stats"].get("cums", 0), "credits": rewards.get("credits"),
            "card_name": (rewards.get("card") or {}).get("display_name"),
            "stakes": (rewards.get("stakes") or {}).get("direction"),
            "stake_cards": len((rewards.get("stakes") or {}).get("cards", [])),
            "started_at": match.started_at.isoformat() if match.started_at else None,
            "ended_at": match.ended_at.isoformat() if match.ended_at else None,
        })
    return {"rows": out, "totals": totals}
