"""Background loop for the Ranked ladder: season rollover and simulated matches.

Runs beside the Hall of Fame schedule, off the request path, in a worker thread.
A busy database just skips a tick; the next one catches up.
"""
import asyncio
import logging

logger = logging.getLogger(__name__)

FIRST_DELAY_SECONDS = 180      # let the startup warm-up finish first
TICK_SECONDS = 15 * 60
WARM_DELAY_SECONDS = 15


def tick() -> int:
    from database import SessionLocal
    from services.arena import ladder_sim, ranked
    with SessionLocal() as db:
        ranked.rollover(db)
        played = ladder_sim.run_batch(db)
        db.commit()
        return played


async def run():
    # Warm the Arena's opponent counts early so the first Arena visit is instant.
    await asyncio.sleep(WARM_DELAY_SECONDS)
    try:
        from services.arena.opponents import warm_catalogue_counts
        warm_catalogue_counts()
        from services.arena.love import warm_love
        warm_love()
    except Exception as error:  # noqa: BLE001
        logger.warning("Arena warm-up skipped: %s", error)
    await asyncio.sleep(FIRST_DELAY_SECONDS - WARM_DELAY_SECONDS)
    while True:
        try:
            played = await asyncio.to_thread(tick)
            if played:
                logger.info("Arena ladder: %s simulated matches", played)
        except asyncio.CancelledError:
            raise
        except Exception as error:  # noqa: BLE001 — never let the ladder take the app down
            logger.warning("Arena ladder tick skipped: %s", error)
        await asyncio.sleep(TICK_SECONDS)
