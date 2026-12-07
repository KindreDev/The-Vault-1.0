# Arena — locked game rules

Status: rules and visuals locked with Ricardo on 2026-11-30. All nine milestones (M1–M9) built 2026-12-01, not committed; what was built and every first-pass number are in the status block under each milestone in §11.4. Still open: §11.6.
Numbers marked *(tune)* are first-pass values to adjust after playtesting.

## 0. Design principles

- **Every mechanic ends in a sexual consequence.** No neutral outcomes. A loss, a mistake or a win always does something to the player through the device or the creator.
- **The game is rigged against the player on purpose.** Losing usually means cumming, and that is the point. Losing is the goal; winning is the hard, rare flex.
- **Everything is a tease.** No safe zones. Any moment can make the player cum, including reward moments.
- **Cards only gain power from rarity and Prestige.** Card XP and card levels are not used by the Arena at all (Ricardo plans to remove that system).
- **Never invent data.** The AI only uses real catalogue cards and real unowned HOF/Bond cards. No fabricated HOF cards.
- **No Drama Mode.** The Arena uses creators, so it works in the public build.

## 1. The page

- **Arena** is its own page in the sidebar, directly under Collection.
- Tabs: **Battles**, **Edge Run**, **Decks** (deck builder), **History**, plus the **Ranked ladder** view.
- Content plays on a **stage** in the middle of a **playmat**. It is never fullscreen. The UI is always visible: both bars, the creator's mood, energy, blocks, device state (speed / zone / rhythm), the player's hand, field slots, her dialogue bubble, and the **Edge** and **Cum** buttons.
- The Dashboard gets an optional widget that links to the Arena.

## 2. Device

- Supports Handy and SR1. Without a device the game still runs, screen only.
- **Device Setup** lives in Settings, with a quick check before each match:
  - max speed and min speed
  - stroke range (top and bottom physical limits)
  - zones on/off: **Tip / Upper / Middle / Base / Full shaft**
  - rhythms on/off: **Steady / Waves / Bursts / Slow-tease**
- "Full speed" always means the calibrated max × the difficulty ceiling. Anything turned off is never used by the creator, the run, or the player's cards.
- No in-game hard stop. The player can switch the device off physically.

## 3. Buttons and stats

- **Edge** and **Cum** are always on screen. **Every press has an effect**, whatever is happening (tables in §6.12 and §7).
- **Cum means "I'm cumming right now"**, a warning to her, not a report afterwards.
- **Every real edge and cum is logged in the normal Vault stats** like a session, including the required `activity_event` rows. A ruined orgasm counts as a normal cum.

## 4. Cards

### 4.1 Types and roles

| Type | Role |
|---|---|
| Creator / Character | **Leader** — sits outside the deck, gives a passive ability (stronger by rarity) and has a style from its creator's personality (§11.4 M3) |
| Scene | Basic attack: one file |
| Gallery | Chain attack through its most gooned files: C 5, R 6, SR 7, UR 8, SPR 10 files |
| Cosplay | Synergy: bonus when the cosplayer or character matches something in play or matches her. Stays on the field as an ongoing card |
| Collab | One hit per creator in it; counts as each of those creators for synergy |
| HOF | Special card with universal abilities plus a printed ability (§5) |
| Bond | **Relic** — not drawn; up to 3 equipped before the match as passives |

- Energy cost comes from the card's rolled effect tier, not its rarity (§4.6): any rarity can be cheap or expensive. Cards without an effect get a cost from their rarity's cost weights.
- **Prestige** cards get the rainbow halo and one bonus effect (example: an action lasts twice as long; played in a climax window = +5 s).

### 4.2 Action flip

- At the start of each match or run, about **⅓ of the deck's Scenes (minimum 3)** become **Action cards for that match only**, with a different frame. Next match they are normal Scenes again and a different random set flips.
- **Spice decides the action type:**
  - Safe → **Calm**: slows the device, softens her next attack (−30%).
  - Suggestive → **Shift**: change zone or rhythm; her next attack runs in the chosen pattern (−25% damage).
  - Explicit → **Dare**: the player speeds their own device up (example 75%, 15 s). Survive it without Edge or Cum → damage to her. Fail → no damage and she gets a free hit.
  - Hardcore → **Overdrive Dare**: faster, longer, bigger damage.
- **Rarity decides strength:** C = one fixed effect; R = choose speed; SR = + zone; UR = + rhythm; SPR = full control plus a 3-turn lock.
- A Bond relic can let the player choose 1 Scene to flip.

### 4.3 Decks

- **1 Leader + 20 cards + up to 3 Bond relics.** Only cards the player owns.
- **Duplicates allowed:** up to 3 copies of a card; HOF and SPR max 1 copy each.
- **Starter decks (2026-12-04):** the Shop's Starter Decks tab sells up to 3 starters the player picks (creators or characters with a Leader card and at least 7 different Common deck cards). A starter is her lowest-rarity Leader + 20 Commons on her energy curve (same curve, copy and Gallery rules as her deck), seeded by her id so the Shop shows exactly what you get. 1,500 Credits, repeatable; the cards are normal collection cards and the first purchase also saves the deck as "<name> Starter" (`services/tcg_starters.py`).
- ~~Max 2 HOF, 1 SPR, 3 UR per deck.~~ Removed 2026-12-02 (Ricardo: high rarity cards are the best cards, use as many as you want). Only the copy limits stay. Her decks follow the same rule; her SPR/UR-heavy catalogues now build full decks (before, the caps left creators like Luigi unplayable).
- **Her deck building (2026-12-02):** an energy curve, not her most expensive cards. Cards per cost 1/2/3/4/5: balanced 3/4/5/4/4, aggressive personalities (dominant, bold, yandere, tsundere) 4/5/5/3/3, defensive (shy, dandere, kuudere, cold) 2/4/5/5/4. Distinct cards before second copies; a tier she can't fill passes its slots to the next cheaper tier, then up. Her HOF cards count toward their tier. Max 6 Galleries (one-shot Skills) so she keeps girls for the board. A catalogue too small for 20 under the copy limits may go up to 4 copies of her best cards (the limits are about what the player owns). Scan of all 567 listed creators on the copy: 1 failed before this (Mary Jane, 9 cards), 0 after. Balance sim with curve decks: decent player 96% · 76% · 57%.
- **Her card faces:** cards she uses that you don't own get their TCG face frozen when a match starts (the same preparation a pull uses) and it's kept, so unowned cards show as real cards.
- If a card leaves the collection (traded, lost in a stake, destroyed), the deck marks it missing and must be fixed before its next use.

### 4.4 "Best content" of a creator

Used for her attacks, her finisher and the reward finish, in this order:
1. Her files the player has gooned to the most (Hall of Fame scoring: cum taps, edges, views, watch time).
2. Files from the cards in the deck she is using.
3. Taste-profile match (For You scoring).
4. Rating.

### 4.5 Skills and performers (added 2026-12-02)

Decided with Ricardo on 2026-12-02 instead of a full Hearthstone rework: the turn, energy, actions, blocks, Edge/Cum, climax windows and the device all stay.

- **Skills** (called spells in the code: `kind: "spell"`) act the moment they're played, then go to the discard pile: flipped Scenes (Calm, Shift, Dare, Overdrive Dare), **Galleries** (a one-time photo dump) and **HOF** powers (Assist puts the HOF card on the board as a performer).
- **Performers** go into a field slot: Scenes that didn't flip, **Cosplay** and **Collab** cards. 4 slots per side; a performer can't be played into a full board.
- A performer lands **warming up** (card fully visible, a small "Warming up" pill on it; Ricardo 2026-12-02: no blur, the content stays watchable): it can't attack that turn, but it can **Cover** right away. From her owner's next turn on she can attack once per turn.
- **Attack:** click an awake girl, then her portrait (her Stamina) or one of her girls. Hitting a girl: both hit each other at the same time. The attacker's file plays on the stage; girl-vs-girl shows a split stage (her card left, yours right).
- **Cover:** when an attack heads for your face (her performer or her spell), pick one of your girls to take it, or let it through (15 s, then it goes through on its own). The covering girl takes the hit, hits back if the attacker is a performer, and becomes **Heated** (next attack ×1.5) if she stays. If she's flustered, the rest goes through to you. Her AI Covers your attacks the same way, by personality.
- **Composure** is a performer's bar. It drains from hits, and every attack costs her own Composure too, because performing makes her lose her cool. At 0 she's **flustered** and leaves for the discard pile.
- **Personality** (her creator's) changes how fast she gets flustered, from attacking and from hits: shy and dandere ×1.5, tsundere ×1.25, cold and kuudere ×0.5.

| | C | R | SR | UR | SPR |
|---|---|---|---|---|---|
| Attack per turn | 4 | 5 | 7 | 10 | 12 |
| Composure | 6 | 9 | 12 | 16 | 20 |

- Attack costs her 3 Composure (× personality). Cosplay attacks at 80% but ×1.5 when it matches her or another girl in play. A Collab hits once per creator for 60% each. A HOF girl who Assists gets +2 attack and +4 Composure. All *(tune)*.
- **Stat A — gooned (2026-12-03):** your real history with the card's file (its gallery for a Gallery card) adds attack: score = cums×10 + edges×2 + views, bonus = ⌊log₂(1 + score/20)⌋, max +6 (20 → +1, 60 → +2, 140 → +3, 300 → +4, 620 → +5, 1260 → +6). Galleries and HOF cards add it to their first hit. Same for her cards: your favourite content of hers hits you hardest.
- **Stat C — love (2026-12-03):** the creator love score (0–1, `services.rarity.love_scores`: your cums, watch time, ratings, sessions) adds up to +6 Composure on her girls' cards and yours, by the card's best-loved creator. Cached in `services/arena/love.py` (computing it takes ~30 s on a big library; warmed 15 s after startup, refreshed in the background every 30 min).
- Card level is retired TCG code (Ricardo deleted it; leftovers remain in `services/cards.py`) and is never an Arena stat.
- **Card text is short on purpose** (Ricardo 2026-12-02): a card says only what it does ("Attack 7 · Composure 12 · −4 per attack", "Squirt — Flustered: enemy girls −4"). Every rule explanation lives in the **How to play** window (the ? button on the board and in the Arena header).
- **Keywords** come from the card's three face traits (its file's tags). Rarity caps how many (C 1, R 1, SR 2, UR 2, SPR 3); a card with no matching trait gets one fixed fallback (Tough, Eager, Seductive, Edging or Thick by card id). Insatiable and Relentless need SR or higher.

| Keyword | Effect | Face traits that give it |
|---|---|---|
| Insatiable | Attacks twice a turn | orgy, gangbang, double penetration, after sex, tentacle sex |
| Squirt | When she's flustered, every enemy performer loses 4 | wet, pussy juice, squirting, spread pussy |
| Relentless | Her attacks on the face can't be Covered | blowjob, oral sex, handjob, titjob, facial |
| Eager | No warming up | spread legs, on all fours, top-down bottom-up, bent over, doggy style, cowgirl, reverse cowgirl |
| Bratty | Enemy performers must attack her first | twin tails, school uniform, ahoge, pantyshot, skirt lift, panty pull |
| Yuri | +3 attack while another girl is on her side | yuri |
| Exhibitionist | +1 attack per other girl on her side | nude, bottomless, see-through, pasties, micro bikini, topless, implied nudity |
| Seductive | When she Covers, the attacker loses 3 extra | lingerie, garter belt/straps, fishnets, high heels, thong, corset, highleg |
| Edging | The first time she'd hit 0, she holds at 1 | restrained, collar, covering breasts, convenient censoring, covered nipples |
| Thick | +3 damage against performers | ass focus, wide hips, chubby, ass visible through thighs, thigh gap |
| Tough | +4 Composure | abs, toned, muscular, latex, bodysuit, skin tight |
| Unflappable | Attacking costs her no Composure | office/maid/nurse outfit, standing |

- **Statuses:** Warming up, Heated, Edging used. **Steal** now takes her strongest performer; the Month/Gallery block stops her summoning performers next turn.
- **Her AI:** plays her cards first, then attacks with her awake girls: a Bratty girl when one is in the way, a trade she survives (defensive 70%, cold 60%, dominant/bold 15%, others 35%, Brutal +20%), else your face. She Covers your attacks on her face 45% of the time (defensive 80%, aggressive 25%; Easy −30%, Brutal +15%) with a girl who survives it, or sacrifices her weakest girl against a hit of 12+.
- First engine soak test (300 seeded matches, a greedy pilot in your seat): the pilot wins 91% on Easy, 63% on Normal, 50% on Brutal; matches last about 8–10 rounds.
- **Balance simulation (2026-12-02, `backend/tests/arena_balance_sim.py`):** 12 real decks built from creators' catalogues on the DB copy, every ordered pair × 2 seeds × 3 difficulties (792 matches per run), both seats with their Leaders, her rank-based damage on. A decent pilot (survives 75% of Dares and 85% of her climax windows) wins **Easy 97% · Normal 72% · Brutal 55%**; a perfect pilot 97% · 75% · 59%. Matches last 8.4 / 9.4 / 9.9 rounds. Per match: ~11–15 girls summoned, ~13 board attacks, ~4 of your Covers, 1–3 of hers, 9–13 girls flustered. Damage to her: board 29–46%, spells 37–50%, climax windows 16–19%. Dares barely show up because the pilot plays performers first.
- **What-if, her damage Easy 0.9 / Normal 1.2 / Brutal 1.5 (now 0.75 / 1.0 / 1.3):** decent pilot wins 90% · 58% · 43%. Not applied: Ricardo 2026-12-02 "it's fine, I will cum fast and that's the difficulty".
- **After removing the rarity caps (both sides):** decent pilot wins 98% · 85% · 64% (perfect 99% · 86% · 68%). Her SPR/UR-heavy decks have little to play in the first rounds.

### 4.6 Effect library (2026-12-04)

Ricardo: the card art is cosmetic; gameplay comes from a library of effect templates. Same effect, many cards; higher rarity = stronger or cheaper version of it.
- **Library:** `backend/data/arena/effects.json`: each template has kind (girl / skill = Gallery / any), trigger (play, attack, passive, quick), target (the opponent's card, one of your own, or none), the rarities that can roll it with their cost, strength and stat tax, the face traits that make it likelier, and `live` (only live templates roll). Device effects carry `device: true`. Text says "the opponent" / "the opponent's card", never "her girl".
- **Roll:** `services/arena/effects.py`, once per card, frozen in `arena_card_effects` (seeded by card id). C 50% / R 75% / SR+ always get an effect; SPR gets two. Cards without an effect get a cost from the rarity's cost weights. Leaders, Bond and HOF cards don't roll.
- **Cost and stats:** cost comes from the effect tier (any rarity can be cheap or expensive). Girls get about 2 attack and 3 Composure per energy (+1/+3), × rarity efficiency (C 1.0 · R 1.1 · SR 1.2 · UR 1.35 · SPR 1.5), minus the effect's tax. Galleries: photo dump of (3 × cost + 2) × efficiency × (1 − tax); a Gallery with a device action plays its photos during the action instead.
- **Live effects:** Steal the spotlight, Freebie, Peek, Call a friend, Aftercare, Tied up, Aroused, Distracted, Wardrobe change, Splash, Money shot, Tip jar, Overtime, Main event; device: Slow hands, Your pace, Dare, Breather, Full send, Overclock, Tip tease, Edge reward; Mimic (SPR: copies the effects of the opponent's card you aim at, its on-play ones fire at once at the best target); Counter (C/R, see below). Not live yet: Ambush, Location (Ricardo doesn't want Location yet). Undress and Slow rhythm were removed (Ricardo, 2026-12-04).
- **Device actions:** Your pace / Dare / Overclock replace the old action flip; nothing flips in battles any more (Edge Run keeps its flip). The flip Bond card now gives +1 opening card. Her Your pace softens your next attacks; her Dare / Overclock run the device on you, and an Edge during them makes you take the hit.
- **Counter (instant):** kept in hand and played into the opponent's attack, paid from energy left over from your own turn. The attack waits in the Cover prompt (stage `cover`), which opens when you can Cover or hold an affordable Counter. A Counter girl jumps onto the board (needs a free slot; not against Relentless) and takes the hit as a Cover, also redirecting an attack aimed at one of your girls. A Counter Gallery blocks 50% (C) or 100% (R) of the damage; 100% cancels the attack. Counter Galleries can't be played on your own turn and Counter never pairs with a second effect. Her AI counters when the damage it saves beats 3 + 2 × cost (×1.6 Easy, ×0.7 Brutal), or to save a girl who would fall.
- **Aiming:** click the card, then the highlighted card it aims at (Esc or a second click cancels). Her AI aims at your biggest threat (value × Composure left); Main event sacrifices her least useful girl.
- **Her AI with effects:** every effect has a value (`ai.effect_value`: removal = the threat it removes, statuses by the target's attack, heals by missing Stamina, draw/refund/energy by tempo); an aimed effect with no target is worth nothing; Mimic is worth the best enemy card's effects.
- **Her deck curve by real cost:** `opponents.CURVE` is keyed by energy cost 1–5 and `effects.costs_for` reads each catalogue card's frozen (or would-be) cost, so her decks fill cost slots, not rarity slots.
- **Runtime:** `services/arena/fx.py` (on play, Mimic, attack multipliers, start-of-turn ticks, Edge-block hook, AI targets); Counter lives in `engine.counters` / `_counter_card`. Statuses live on the board slot. Library version 2 (Counter and Mimic added) re-rolled every frozen card. Soak test `backend/tests/arena_effects_sim.py`: 240 matches, no crashes, the ladder pilot (which counters at random) wins Easy ~91% · Normal ~58% · Brutal ~50%, the same across three roll seeds and with countering off (tuning after Ricardo plays).

## 5. HOF cards

### 5.1 Facts from the live data (2026-11-30)

- Crown type locks the card's rarity: **Day = R, Week = SR, Month = UR, All-time = SPR.**
- Media/Gallery HoF award cards vary: 232 R, 43 SR, 9 UR, 2 SPR.
- 467 HOF cards exist; 430 are unowned and belong to 69 creators (Shirogane Sama 56, Peachmilky 37, Sai Westwood 28, Anastasia Komori 28, …). Only 3 all-time crown cards exist (Shirogane ×2, Komori ×1).

### 5.2 Universal abilities (every HOF card)

- **Assist** — the crowned creator joins the player's side for 2–3 turns. Her winning file and best content play as the player's attacks, and she trash-talks the opponent. The card then goes to the discard pile.
- **Last Stand** — kept in hand; when the player's Stamina would hit 0, burn it and stay at 1.
  - **Ranked:** the card has a **50% chance of being destroyed**: the player's copy is gone for good, and the card goes back into the pack pool, so it can be pulled again.
  - **Normal matches:** the card survives; it is only spent for that match.
- **Crown Clash** — when she opens her climax window, answer with a HOF card to **cancel it**.
  - Her basic finisher can be cancelled by any HOF card.
  - Her finisher boosted by one of her HOF cards needs a HOF card with a **higher Crown Value**.
  - **Clash reward:** the player's HOF card file takes the stage, the device goes slow and gentle (~20 s) in the player's chosen zone, the player regains **+10 Stamina**, and she **skips her next turn**. Cumming during the reward still counts as cumming mid-match → **loss**.
- **Challenge ticket** — owning any of a creator's HOF cards lets the player challenge her directly on the Ranked ladder at any rank gap. Never used up.
- **Offering** — usable as a promotion Offering (§8.3).

### 5.3 Printed abilities (decided by the card's real source)

| Source | Printed ability |
|---|---|
| Day crown (R) | **Encore** — bring 1 card back from the discard pile |
| Week crown (SR) | **Steal** — move 1 ongoing card from her field to the player's |
| Month crown (UR) | **Steal**, and she can't play an ongoing card next turn |
| All-time crown (SPR) | **Encore (2) and Steal** |
| Media award | **Encore**, 1 card at R/SR, 2 cards at UR/SPR |
| Gallery award | **Steal** at R/SR; at UR/SPR also blocks her ongoing cards next turn |

- **Scripted Dare** is printed in addition on any HOF card whose file is a video with a funscript: the device runs the real script while the video plays; survive it without Edge or Cum → massive damage.

### 5.4 Crown Value

| | R | SR | UR | SPR |
|---|---|---|---|---|
| Media / Gallery award | 1 | 3 | 6 | 12 |
| Crown card (+50%) | 1.5 | 4.5 | 9 | 18 |

*(tune)*

## 6. Battles

### 6.1 Opponent

- Any creator, played by a **rule-based game AI** (not an LLM).
- Her deck is built from **her catalogue cards** plus **her real unowned HOF and Bond cards**. No invented cards.

### 6.2 Power Level

Power Level = her Hall of Fame rank + her crowns:

| Crown | Effect in the Arena |
|---|---|
| Day | +1% damage each, capped at +20% |
| Week | 1 trait each (examples: extra opening card, Galleries chain +1 file, first attack unblockable) |
| Month | A signature card in her deck, built from the file she won that month on |
| All-time, still held | **Reigning Queen** — final boss; her finisher unlocks earlier; 1 extra finisher attempt per match |
| All-time, lost | **Dethroned Queen** — starts every match angry; the first time her Stamina drops under 25 she heals back to 50 once |
| Latest month crown | **On Fire** — +10% to everything while she holds the most recent month crown |

Crowns only come from real gooning. The Arena never changes crowns.

### 6.3 Bars and energy

- Both sides: **Stamina 100**, then the Leader's bonus (and the player's relics) on top. Changed 2026-12-01: she used to have Composure scaled by her Power Level (up to ~173); her rank and rematch level now raise her damage instead.
- Energy: 1 on turn 1, +1 per turn, max 6.

### 6.4 Board

- 4 field slots per side for performers (§4.5). Spells play on the stage and go to the discard pile. (Before 2026-12-02: 3 slots, only Cosplay stayed, for a set number of turns.)

### 6.5 Damage modifiers

- **Super effective:** her cards hit ×1.5 when they match the player's taste-profile tags.
- **Mirror rule:** a player card of the creator being fought deals ×2.
- Her attacks play her content on the stage while the device runs that card's pattern, then deal damage.

### 6.6 Pressure

- **Weakness pressure:** the lower the player's Stamina, the higher the device base level between attacks. Capped at about 70% (scaled to calibration). Never an instant cum.
- **Turn clock:** after 5 s of thinking, the device creeps up slowly (example +5% every few seconds, up to the cap). Playing a card resets it. Stalling makes the player lose.

### 6.7 Blocks and begging

- **Edge during her attack = block:** device stops 5 s, remaining damage halved. Blocks per match: Easy 3, Normal 2, Brutal 1.
- **Edge with no blocks left = beg.** Her personality decides, randomly weighted. Examples: sweet = 1 extra block and slows down; bratty = ignores; sadistic = speeds up to tip focus to finish the player; cold = ignores; teasing = slows 5 s then goes harder.

### 6.8 Taunts

- One per turn, picked from 3 random options. Kinds: **Praise / Tease / Provoke / Flirt dirty**.
- Outcome: **works / fails** ("nice try loser") **/ backfires** (example: she skips her card and milks at full speed for 15 s), based on personality and mood.
- **Mood:** soft / neutral / horny / angry. It changes how she milks between attacks, begging reactions, and her lines. Provoke = angry: she milks harder but her attacks get sloppy (−20% damage).

### 6.9 Finishers (climax windows)

- **Finishers are a normal rule for everyone.**
- **Player:** when her Stamina is under 25, the player can open a climax window (20 s).
  - Cum in it = **critical hit, the player wins.**
  - Edge in it = **"holding it"**: if the player then cums before it closes, the damage is bigger.
- **Creator:** when the player's Stamina is under 25 (Easy <15, Normal <25, Brutal <35), she can open her climax window: 20 s, full speed, her best content.
  - Edge in it = uses a block, she adds 5 s. No blocks left = beg.
  - Survive it = 15 damage to her + the player gets a free turn.
  - Cum = loss.
- Window strength is boosted by: Leader rarity, Prestige (+5 s), Bond relics (example: +5 s), Collabs (each creator in it adds a hit), and a HOF card used to boost it.
- Her HOF-boosted finisher can only be Crown Clashed by a higher Crown Value (§5.2).

### 6.10 Sudden death

- From **turn 13**, both sides take damage at the start of each turn that grows every turn (5, 10, 15…), and the device base goes up a step each turn. No ties.

### 6.11 Losing and punishments

| How the player loses | Punishment |
|---|---|
| Cum outside the player's own climax window (including during the Clash reward) | **Post-cum milking:** 30 s locked in, then a **Leave Room** button. Staying = slow milking with no end |
| Stamina hits 0 | **Ruin:** the device drives the player up; on Cum it stops dead ~10 s, then repeats 2–3 times depending on her cruelty |
| Begging fails | Her personality's reaction (up to tip focus at max) + **denial lock** (no rematch for X hours) |
| Deck out | Tip-tease milking round, no finish allowed |
| Surrender | Lose stakes + a short milking round |
| Demoted in Ranked | Long milking round from the creator who caused it |

### 6.12 Edge and Cum during a battle

| Moment | Edge | Cum |
|---|---|---|
| Player's turn (thinking) | Pull back: device slow 10 s, −1 energy this turn | Loss, extra humiliating line |
| Player's content playing | Its damage is halved, device slows | Loss |
| Her attack | Block, then beg | Loss, post-cum milking |
| Player's Dare running | Dare fails: no damage, she gets a free hit | Loss |
| Her climax window | Uses a block, +5 s; no blocks = beg | Loss |
| Player's climax window | "Holding it" (bigger damage if the player cums before it closes) | Critical hit, win |
| Crown Clash reward | Her line, reward continues | Loss |
| Ruin punishment | She laughs, nothing changes | Device stops dead (ruined) |
| Post-cum milking | She mocks the player | Logged as another cum, she comments |

### 6.13 Winning and rewards

- **KO without cumming → reward finish:** her best content plays (a funscripted video with its real script if one of her best files has one), at the device pattern the player picks. **The game picks the files**, not the player.
- Every win: a card from her deck, credits, her best set featured on the Dashboard for a day, a "Conquered" badge on her creator profile, and a harder rematch unlocked.

### 6.14 Difficulty

| | Easy | Normal | Brutal |
|---|---|---|---|
| Her AI | Plays randomly ~30% of the time | Plays well | Plays perfectly, always targets taste weaknesses |
| Her damage | ×0.75 | ×1 | ×1.3 |
| Her Stamina | 100 | 100 | 100 |
| Device ceiling | 60% of calibrated max | 85% | 100% |
| Player blocks | 3 | 2 | 1 |
| Her finisher unlocks at | Stamina <15 | <25 | <35 |
| Rewards | ×0.5 | ×1 | ×2 |

In Ranked the difficulty is set by rank, not picked.

### 6.15 Stakes

- Optional in normal matches; automatic in Ranked.
- **Her stake matches the player's** card for card and rarity for rarity. It can include duplicates of cards the player already owns.
- **HOF and Bond cards** can be staked **only if she stakes one of hers** (real ones only).
- Cards on display stands can be staked; a lost card is removed from its stand.
- **All-in:** stake the whole deck against her whole deck for a big bonus *(tune)*. The winner takes the entire other deck.
- **Double or nothing:** an instant rematch after a loss. Win = get the cards back plus hers; lose = lose the same amount again.
- Lost cards leave the player's deck, which must be rebuilt.

## 7. Edge Run (solo)

- Uses the same decks and the same action flip (minimum 3 action cards).
- **Heat 0–100.** Each turn: draw 3, pick 1. Content adds Heat from its spice (Safe 5 / Suggestive 10 / Explicit 15 / Hardcore 20) plus rarity *(tune)*.
- **Edge** banks the current Heat × a closeness multiplier (at 50 = ×1, at 90 = ×1.5, at 98 = ×2) *(tune)*. Heat drops back down and the device slows. Edge during a Gallery chain breaks the chain.
- **Overload** at 100: lose all unbanked Heat, device full speed for 10 s. **3 overloads = run failed.**
- The run moves through its own **phases** of zone and rhythm (example: tip tease → middle strokes → full-shaft wave). Action cards override a phase for a while.
- **HOF** unlocks at Heat 70 and opens the **cum window**: cum in it = score ×2. Cum anywhere else ends the run with what was banked.
- Heat drives the device speed.
- **Leader:** linked cards get +25% Heat; the Leader's rarity adds abilities (examples: SR free redraw, UR edges bank +10%, SPR guaranteed HOF in the opening hand).
- Each deck keeps a best score. A finished run counts as a session; there is a daily quest "Finish an Edge Run".
- **Voice:** Erika or the deck's Leader, with a toggle.

## 8. Ranked

### 8.1 Tiers

Bronze → Silver → Gold → Platinum → Diamond → Master → **Vault Legend**. No divisions. Points go up on a win and down on a loss.

### 8.1b Match modes (2026-12-02)

- **Quick match:** pick a deck and a difficulty, Find match; a roulette spins through the creators you can fight and lands on a random one (a creator whose deck can't be built is skipped, up to 5 tries).
- **Ranked match:** Find ranked match; the server picks a random creator near your RP (closer is likelier: weight 1 / (1 + gap / 50)). The creators in range show as faces you can't click. You pick only in a promotion fight. The Challenge-ticket "any rank gap" pick is gone from Ranked.
- **Custom match:** the old creator select: pick your rival, difficulty and stakes.
- Starting any match shows a "Shuffling decks…" overlay until it begins.

### 8.2 Simulated ladder

- Creators play Ranked against each other in the background: the same engine, resolved instantly, no content shown, a few matches per creator per day.
- On the ladder: creators **and characters** with enough catalogue cards for a real deck (20+). Others can still be fought in normal matches.
- Each creator has rank points. Her sim strength comes from her Power Level, so real gooning moves the ladder.
- The player is on the same ladder. Matchmaking picks creators near the player's rank. A creator who beats the player gains points.
- The Arena shows the full standings, a results feed, win streaks and rivalries.
- **Ladder #1 = Arena Champion**, a separate title from the HoF Reigning Queen.
- Monthly season reset, lined up with the monthly TCG release. Season rewards by peak rank: an Arena card frame, a title, and a one-of-a-kind Season Champion card at Master+.

### 8.3 Promotions and Offerings

- To move up a tier the player fights a **gatekeeper**: a creator who is actually in the next tier, on Brutal settings.
- The promotion needs an **Offering**: HOF cards put into the stake pile. **Offerings are not part of the deck** and cannot be played in that match.
- **Win:** the Offering stays with the player. **Lose:** the Offering is lost with the rest of the stake.

| Promotion | Offering needed |
|---|---|
| Bronze → Silver | Crown Value 1 (any HOF card) |
| Silver → Gold | Crown Value 3 (any SR) |
| Gold → Platinum | Crown Value 4.5 (SR crown or any UR) |
| Platinum → Diamond | Crown Value 6 (any UR) |
| Diamond → Master | Crown Value 9 (UR crown or any SPR) |
| Master → Vault Legend | An **all-time crown card (SPR)**, or high-rarity HOF cards of the current **Reigning Queen**: **3 SR, 2 UR or 1 SPR** of hers |

- A HOF card of the gatekeeper herself always counts as a valid Offering for that promotion, whatever its value (not for Vault Legend).

### 8.4 Automatic Ranked stakes

| Tier | Cards staked per match |
|---|---|
| Bronze | 2 (up to R) |
| Silver | 3 (up to SR) |
| Gold | 4 (at least 1 SR) |
| Platinum | 5 (at least 1 UR) |
| Diamond | 6 (at least 1 UR) |
| Master | 8 (at least 1 SPR or 2 UR) |
| Vault Legend | The Leader card plus 5 more |

## 9. Personality and dialogue

- The Arena uses the creators' existing **13 personalities** (`creators.personality_type`): warm, teasing, playful, shy, bold, dominant, mommy, deredere, kuudere, tsundere, dandere, cold, yandere. The same field drives the AI chat, and the player can change it on the creator profile.
- Personality drives her play style (examples: dominant = all-out attack, shy = slow and defensive, yandere = unpredictable and worse the longer the match goes), begging reactions, taunt reactions and dialogue. Her dirty-mouth level picks filthier line versions.
- **Preset lines, not AI.** Full volume: every event, about 10 lines per event per personality, all 13 personalities (~5,000 lines).
- Events cover at least: match start; each card type she plays; super effective, weak and Mirror hits; each action type (Calm, Shift, Dare survived/failed); blocks, last block, each begging reaction; each taunt kind × works/fails/backfires; low Stamina, low Composure, turn-clock stalling; both finishers, Crown Clash, Assist, Last Stand; early cum, cum in each window, ruin, post-cum milking; sudden death; win, loss, stakes won and lost, rematch.
- Shown as a speech bubble with her avatar in a corner for 3–4 s, never covering the stage. Lines fill in tokens: her name, the card she played, the tag that hit the player.
- **AI chat memory:** after each match, a short record (who won, how it ended, cards taken, ladder rank) is written to her chat persona's memory so she can bring it up later.

## 10. Visuals

Status: layout locked 2026-11-30.

### 10.1 Approach

- **Flat, top-down 2D board.** Perspective reference: a classic top-down digital card game (opponent on top, player on the bottom, hands and decks around the edges). It is a layout reference only, never a style reference. The Vault's own dark UI, colors and TCG V2 card faces are the style.
- No 3D table, no tilted playmat.
- **PC only** for now. The Arena is not ported to the mobile app.
- Cards are the existing TCG V2 card faces. Field cards show their resting holo effect; the full effect plays when a card is played or hovered, to keep performance sane.
- Card movement (hand → field, flips, slams) uses framer-motion.

### 10.2 Board layout

Reworked 2026-12-01 after Ricardo's first playtest (the first layout's stage was a short, wide strip that cropped media and the side panels were text dumps).

```
┌──────────────────────────────────────────────────────────────────────────┐
│ LOG  │ [HER PFP] name, Stamina ███░, energy ◆◆◇, [her hand ▮▮▮] 💬 [≡] │ HER LEADER │
│ icon │                                                            ├────────────┤
│ rows │ ┌────┐ ┌──────────────────────────────────────┐ ┌────┐ │  (card)    │
│      │ │her │ │                                      │ │your│ ├────────────┤
│      │ │slot│ │            CONTENT STAGE             │ │slot│ │ her deck ▮ │
│──────│ │    │ │   (tall; galleries slide sideways:   │ │    │ │ discard  ▯ │
│DEVICE│ │her │ │    previous | NOW | next)            │ │your│ │ your deck▮ │
│speed │ │slot│ │                                      │ │slot│ ├────────────┤
│zone  │ │her │ │                                      │ │your│ │ YOUR LEADER│
│rhythm│ │slot│ └──────────────────────────────────────┘ │slot│ │ [EDGE][CUM]│
│      │ └────┘ [ENERGY ◆◆◇] [hand, full cards] [YOU] Stamina │ [END TURN] │
│perks │                                                      │ Taunt Climax Give up │
└──────────────────────────────────────────────────────────────────────────┘
```

- **Top:** her portrait (compact), name, mood and crown badges, Stamina bar, energy gems with "2 / 3", her face-down hand and her speech bubble. The [≡] button hides the Vault's main menu while on the Arena page (saved per browser).
- **Center (playmat, 2026-12-02):** her 4 performer slots in a row on top, yours in a row below, sized to fill the middle. When content plays (an attack, a Skill, a window, the finish) the stage covers the playmat as an overlay, then the board is back. Two girls fighting still split the stage. Her turn plays back one beat at a time: a HER TURN banner, each girl she summons shown big before she lands, her attacker lunging before her content plays, damage numbers floating over the girl that took them, a FLUSTERED stamp when a girl leaves, then YOUR TURN. Media always fits inside the stage, never cropped. A gallery or chain plays as a carousel, like flipping through a deck: the current file in the middle at full stage height and its real aspect ratio (at most 60% of the stage width), the previous and next ones smaller and dimmed at the sides, sliding along as the hits play. A single file gets the whole stage, so a horizontal one spans it.
- **Bottom:** a big energy box (cut gems, "3 / 4", and the gems still to unlock dimmed), then the hand with every card fully visible (the fan tightens to fit the room), then the player's portrait, Stamina and blocks. A cost bubble you can't pay yet is red.
- **Hover zoom:** hovering any card (hand, field, Leader, discard) shows it about twice as big with a see-through panel in its rarity color: name, rarity and type, cost, and what it does in plain lines (from `rules.card_text`, base numbers before modifiers). Hand cards you can't afford say how much energy is missing.
- **Left column:** match log as one icon row per play (damage on the right), the device panel, and the Leader/relic perks as small chips with the full text on hover.
- **Right column:** her Leader card on top, both face-down decks with counts and both discard piles (top card face up) in the middle, your Leader card below, each Leader tagged with its style. Then the game buttons: Edge (E) and Cum (C) large, End Turn, then Taunt, Climax and Give up. Buttons glow when pressing them matters. The taunt menu opens to the left so it never leaves the screen.
- **Match end (one game-over screen, 2026-12-02):** a Dark Souls style band across the lower board with a single word title: VICTORY or GAME OVER (Edge Run: RUN COMPLETE or GAME OVER). Under it, in the same band, one row: rounds/edges/cums, the reward card, credit/RP/card chips, the punishment and its countdown, the finish controls and Leave. No reason-specific titles, no quote in the band (she still talks in her bubble), no second stage. The stage above stays visible for the finish or the punishment.
- **Edge Run** uses the same grid without the field columns; the phase strip (now / next / then) sits on top of the stage.
- **Ranked tab:** a tier crest banner (tier, RP, progress to the next tier, position, W–L, streak, peak), the 7-tier ladder, opponent cards with a FIGHT button, and a leaderboard with a top-3 podium.

### 10.3 Device panel

- **Speed:** vertical gauge that fills and pulses with the actual stroke speed.
- **Zone:** vertical bar split into **Tip / Upper / Middle / Base**, with the active stroke range lit (full shaft = whole bar, tip focus = top block only). **No body silhouette.**
- **Rhythm:** small live line drawing the current pattern (flat = steady, waves, spikes = bursts).

### 10.4 Her portrait and moods

- **Neutral = her normal PFP**, shown large.
- Other moods swap the portrait with a quick crossfade and a colored glow around the frame:

| Mood | Photo (manual pick first, then fallback) | Glow |
|---|---|---|
| Soft | Her Safe photo | Pink |
| Horny | Her Explicit photo | Purple |
| Angry | Her Explicit photo | Red, with shaking |
| About to break (low Stamina) | Her `ahegao` photo if she has one, else her most Hardcore photo | White flicker |

- **Manual mood photos per creator:** an "Arena portraits" section on her creator profile, next to her personality setting. The spice-level photos are the fallback when no manual pick exists.
- Note: the tag data has no expression tags (no smile/blush/angry); only `ahegao` exists (category `sex_act`). That is why the fallback uses spice levels.

### 10.5 Cards on the board

- Performers show a Composure bar under the card; warming up shows a small "Warming up" pill on the card's bottom edge (never blurred); Heated shows a flame. Your awake girls pulse; the picked one lifts; valid targets (her girls, her portrait) pulse red.
- Hand cards carry a small badge: purple people icon = performer, gold sparkle = spell.
- **Action-flipped Scenes** get a colored band near the bottom of the card: Calm = blue, Shift = purple, Dare = red, Overdrive Dare = black and crimson, flickering.

### 10.6 Stage

- A framed screen in the center of the board.
- Gallery chains show progress dots under the frame.
- Damage numbers pop off the stage on each hit; "SUPER EFFECTIVE" and "MIRROR ×2" get their own pop.
- Her attacks tint the frame in her color, the player's attacks in the player's color.
- Her colors come from her cards' stored palette and theme the board accents, her bar and her bubble, so every opponent's board looks different.

### 10.7 Big moments

Full-screen effects at the screen edges only; they never cover the stage or the HUD.

- **Player's climax window:** edges go crimson and pulse with stroke speed, a countdown ring at the top center, heartbeat vignette.
- **Her climax window:** same, in her colors, and her portrait frame grows.
- **Crown Clash:** her HOF card cracks and shatters, the player's crown card slams over it, everything turns calm and slow for the reward.
- **Dare survived:** "SURVIVED" stamp, then a big hit on her.
- **KO:** her portrait recoils and switches to the "about to break" photo, slow-motion.
- **Ruin:** the screen freezes on the frame with a "RUINED" stamp at the moment the device stops.
- **Overload (Edge Run):** screen glitch and shake, the thermometer bursts.
- **Post-cum milking:** a slow white haze builds at the edges; the Leave Room button fades in after 30 s.

### 10.8 Edge Run on the same board

- **Top center:** the voice (Erika or the deck's Leader, per the toggle): PFP plus bubble.
- **Her field row** becomes the **phase strip**: the current run phase and the next 2 (example: "Tip tease → Middle strokes → Full-shaft wave").
- The player's Stamina is replaced by the **Heat thermometer** and the banked score.
- Hand, device panel, buttons and stage stay in the same places.

### 10.9 Arena hub screens

- **Opponent select:** fighting-game style creator-select grid. Each tile shows her card art, crowns, Power Level, personality, ladder rank, and whether the player owns any of her HOF cards (Challenge ticket).
- **VS screen** before every match: the player's PFP on the left, hers on the right, the stakes in the middle, her opening line. A couple of seconds.
- **Ranked ladder:** standings table, results feed, rivalry tags.
- **Deck builder (rebuilt 2026-12-04, `components/arena/deckbuilder/`):** a shelf of deck boxes → a new deck starts with the Leader pick (Auto-build fills it, her creator's cards first, or Empty deck); card faces mount only when they scroll into view; one page scroll, with the filter bar pinned to the top and the deck tray pinned to the bottom → the editor: your cards on top (type tabs, cost gems 1–5, spice, sort by cost / most gooned / rarity / name / newest, search over names and card text), the deck at the bottom as a tray of card faces (copies stacked, Bond cards tagged), drag and drop both ways, Auto-fill (curve 4/5/5/4/2, her creator first, then most gooned, one copy of each before seconds, max 6 Skills). Collection rows now carry `gooned`.

### 10.10 Sound

- Sound effects: card slams, hits, a heartbeat during climax windows, and similar. A setting turns all Arena sound off.

## 11. Execution plan

Status: written 2026-11-30; M1–M9 built 2026-12-01 (not committed, tested on a copy of the live DB, never on a real device). Sizes: **S** = 1 work session, **M** = 2–3, **L** = 4–6, **XL** = 7+.

### 11.1 Decisions from Ricardo (2026-11-30)

- **Vault Legend is reachable as specced.** He owns no all-time crown card yet (all 3 are unowned). He does own real Shirogane Sama cards from week/month crowns and a month gallery award: 3 SR and 2 UR. She is the current Reigning Queen, so he already meets the "3 SR" and the "2 UR" Offering options. The other route is to pull more or to build up a different girl.
- **New all-time crown cards already work.** `crowns.award_alltime_crown` mints a new all-time crown and its SPR card every time the #1 creator changes. That is how Shirogane got 2 (Shirogane → Komori → Shirogane). If Komori takes #1 again, she gets a new all-time card automatically. Nothing to build.
- **No stop key.** The device stays as §2 says. Switching it off physically is the safety net.
- **Card loss is permanent.** Cards lost in stakes and cards destroyed by Last Stand have no undo and no backup restore. The player's copy is gone; the card itself goes back into the pack pool and can be pulled again. With a ~500k collection that is as good as lost, just not mathematically lost.
- **The Ranked ladder includes creators and characters** (570 with 20+ catalogue cards).
- **The 8 developer-fixture HOF cards are deleted** (done 2026-11-30, §11.2).
- **Dialogue is English only for now.** Spanish may come later. No zh-CN lines. The data layout must let a second language be added without restructuring (§11.4 M9).

### 11.2 Data facts the plan relies on (live DB, 2026-11-30)

- **Ranked ladder size:** 570 on the ladder (creators + characters). 223 non-character creators have 20+ catalogue cards (124 have 100+, 37 have 50–99, 62 have 20–49). 67 non-character creators have fewer than 10. Characters: 347 of 374 have 20+. All 131,044 catalogue cards are in a published release. Counting method: Creator/Cosplay cards by their creator ID, Scene/Collab/Gallery cards through the gallery's primary creator and gallery links; a Collab counts for every creator in it.
- **HOF cards:** 467 (370 R, 71 SR, 16 UR, 10 SPR). Ricardo owns 37 (3 R, 26 SR, 5 UR, 3 SPR). Every owned HOF card came from packs.
- **8 HOF cards are developer test fixtures** (`mint_audit_json.developer_fixture = "hof-media-ladder-v1"`, card IDs 66215–66222). No real crown or award row stands behind them, and two have a print rarity that does not match their own audit (66218 says SR, printed SPR; 66220 says UR, printed SPR). Ricardo owned 4 of them, including all 3 of his SPR HOF cards. **Deleted 2026-11-30** at his request (DB backup: `A:Vault Dataault.backup-before-hof-fixture-delete-20261130.db`). HOF cards now: 459 (368 R, 70 SR, 15 UR, 6 SPR); he owns 33 (3 R, 25 SR, 5 UR, 0 SPR).
- **The AI chat has no memory store.** Nothing in `services/companion.py` keeps memories. §9 "AI chat memory" needs a new table (M9).

### 11.3 Architecture

- **One rules engine, in Python:** `backend/services/arena/`. The battle state machine, damage, AI, decks, stakes and ladder simulation live there. The background ladder (M8) needs the engine on the backend anyway, so the frontend never gets a second copy of the rules.
- **The frontend is the real-time director.** It runs the stage, the device, timers (turn clock, climax windows, Dares) and the Edge/Cum buttons. It sends timed events (`edge`, `cum`, `dare_survived`, `window_closed`…) to the backend, which resolves them and returns the new state. Localhost round trips are fast enough for this.
- **Every match is saved.** An `arena_matches` row holds the seed, the state JSON and the result. Reopening the Arena resumes an unfinished match instead of dropping it.
- **Edge/Cum logging reuses the existing endpoints.** A press logs against the file on the stage through the existing image edge/cum endpoints, so the counters and `activity_event` rows stay in one place. When nothing is on the stage, it logs against her top best-content file. Match end posts a normal session (`/api/sessions/`) with her `creator_id`. This means Arena gooning feeds her Hall of Fame score, which is intended ("real gooning moves the ladder").
- **Device output** gets a new `arena` mode in `frontend/src/services/device.js`. It turns speed + zone + rhythm into `spm` / `strokeMin` / `strokeMax` and sends them through the existing `_sendLinear` path. The global stroke limiter and the Handy / T-Code backends stay as they are. Funscripted moments (Scripted Dare, reward finish) use the existing independent funscript player.
- **Public build:** no imports from Drama Mode or group-chat modules. PC only; nothing goes into `frontend-mobile/`.
- **Translation:** UI strings go through `t()` with English keys. zh-CN has no Arena entries, so it falls back to English. Dialogue lives in `backend/data/arena/dialogue/en/`, one file per personality, keyed by event. Spanish later = an `es/` folder plus an `es` UI locale.

### 11.4 Milestones

Every milestone ends playable. Each one adds its own dialogue events with 1–2 neutral English lines per event, so the bubble is never empty before M9.

**M1 — Battle core, screen only (XL)**
- Sidebar entry **Arena** under Card Collection, route `/arena`. Tabs: Battles, Decks, History. The Edge Run and Ranked tabs stay hidden until their milestones.
- Deck builder: collection on one side, deck on the other, live HOF / SPR / UR counters. Validation: 1 Leader + 20 cards + up to 3 Bond relics, owned copies only (excluding `traded_away`), 3 copies max, HOF/SPR 1 copy, max 2 HOF / 1 SPR / 3 UR, missing-card marking.
- Opponent select grid, VS screen, the full board from §10.2 with her portrait in neutral only.
- Engine: draw, energy 1→6, 3 field slots, ongoing durations, Scene / Gallery chain / Cosplay / Collab effects, Super effective (taste profile tags from `tag_insights`), Mirror ×2, sudden death from turn 13, deck out, surrender.
- Her deck: her catalogue cards plus her real unowned HOF and Bond cards. HOF cards play as plain attacks with their file until M6.
- "Best content" picker (§4.4): HOF scoring per file → deck files → For You score → rating.
- Rule-based AI with the three difficulty settings (§6.14). Her strength from her HOF rank only.
- Edge and Cum, screen only: Cum = loss. Edge = block during her attack (blocks per difficulty) or pull back on the player's turn (−1 energy). Edge with no blocks left gets a plain "ignored" reaction until begging lands in M3. All presses logged as in §11.3, plus the session at the end.
- Win rewards: a card from her deck (granted through the existing physical-copy grant path with acquisition source `arena`), credits, the Conquered badge on her profile, rematch level up. History tab lists matches.
- New tables: `arena_decks`, `arena_deck_slots`, `arena_matches`, `arena_creator_progress`.
- Playable: build a deck, fight any creator on any difficulty, a real cum ends the match and lands in the stats.

**M1 status: built 2026-12-01, not committed.** Verified on a copy of the live DB (backend scripts + the real UI in the browser), not on the live DB and not in the installed app. Choices made while building, all first-pass *(tune)* unless noted:
- Code: `backend/services/arena/` (cards, decks, opponents, content, engine, ai, matches, dialogue), `backend/routers/arena.py`, `backend/data/arena/dialogue/en/00_core.json`, `frontend/src/pages/Arena.jsx`, `frontend/src/components/arena/`. Numbers live at the top of `services/arena/cards.py`, `engine.py` and `matches.py`.
- Damage by rarity C 6 / R 9 / SR 12 / UR 16 / SPR 20. Gallery = 125% of that split over its files; Collab = 70% per creator; Cosplay = 50% on play, then 35% at the start of each of its owner's turns for 3 turns; synergy ×1.5.
- The player goes first with 4 cards, she starts with 5. Draw 1 per turn (not on the player's first), max hand 7 (an 8th card is burned).
- ~~Her Composure = 90 + 50 × (1 − HoF rank / 200)…~~ Replaced 2026-12-01: her Stamina is 100 (+ her Leader). Her damage = × (1 + 0.15 × (1 − HoF rank / 200)), unranked ×1, then × (1 + 0.04 per rematch level, max ×1.3), then difficulty.
- Her deck: 20 cards from her real catalogue cards plus up to 2 of her real unowned HOF cards, same caps as the player. She needs 7 different deck cards to be fightable: 567 of 614 creators/characters are. Big catalogues are mostly UR/SPR, so the picker samples per rarity before choosing.
- HOF cards play as plain strong attacks (×1.1) until M6. Bond relics can be equipped but do nothing until M3.
- Win reward: 60 credits × difficulty reward multiplier × (1 + 0.1 × rematch level), plus one Scene/Gallery/Cosplay/Collab card from her deck (never HOF or Bond, those stay earned-only), granted as a physical copy with acquisition source `arena`.
- First balance run with no edges or blocks used: a strong deck wins 11/12 on Easy, 3/12 on Normal, 0/12 on Brutal; matches end around round 6.
- The Edge/Cum/End Turn/Taunt buttons sit at the bottom of the right column (still bottom right), so the hand has room.

**M2 — Device (L)**
- **Device Setup** section in Settings: max/min speed, stroke range, zones on/off, rhythms on/off. Stored next to the existing device settings. Quick check panel before each match.
- `arena` device mode (§11.3). Every card gets a deterministic pattern: spice sets the speed band, rarity sets intensity, and zone/rhythm come only from the enabled lists. "Full speed" = calibrated max × difficulty ceiling.
- Her attacks run their card's pattern. Weakness pressure (cap ~70%), turn clock creep, sudden-death steps.
- Live device panel: speed gauge, zone bar, rhythm line (§10.3).
- Punishments that need the device: post-cum milking with Leave Room after 30 s (cums in it logged as extra cums), Ruin, deck-out tip tease, surrender milking. Reward finish with a funscripted video when one of her best files has a script.
- Works with Handy and SR1. Without a device everything still runs screen only.
- Verification note: a build or a mocked test does not prove the hardware. Ricardo tests on the real Handy and SR1.
- Playable: the full basic battle on the device.

**M2 status: built 2026-12-01, not committed.** Verified on the DB copy in the browser with a faked Intiface connection (no client, so nothing reached a device). Not tested on a real Handy or SR1. Choices made while building, all *(tune)* unless noted:
- Code: `components/arena/arenaDevice.js` (one stroke loop, card patterns), `components/arena/useArenaDevice.js` (pressure, clock, punishments), `components/arena/board/DevicePanel.jsx`, `components/arena/ArenaDeviceSetup.jsx`. `services/device.js` only gained `takeArenaControl` / `arenaStroke` / `releaseArenaControl`; strokes go through `_sendLinear`, so the global stroke limiter and the Handy / T-Code / Intiface paths are unchanged. New device mode `arena`.
- **Device Setup:** stored in localStorage `vault_arena_device` like the other device settings. Speeds in strokes per minute (defaults 20–140). Stroke top/bottom map the Arena's 0–100 range inside the physical range. At least one zone and one rhythm always stay on. Settings → Session → Arena device setup; the match setup shows a quick check with "Test slowest" / "Test fastest" (5 s each at the chosen difficulty's limit).
- **Speed:** spm = min + (max × difficulty limit − min) × speed. Limits: Easy 60%, Normal 85%, Brutal 100% (exposed as `device_ceiling` in the match state).
- **Card pattern:** spice sets the speed band (Safe 15–35%, Suggestive 30–55%, Explicit 50–80%, Hardcore 70–100%), rarity sets the spot in the band (C bottom … SPR top). Zone by spice (Safe tip/upper, Suggestive upper/middle, Explicit middle/full, Hardcore full/base) and rhythm by card type (Scene steady/waves, Gallery bursts, Cosplay waves/slow tease, Collab bursts, HOF waves), each picked from the enabled list by a hash of the card id, so a card always plays the same way. The player's own cards run at 85%.
- **Zones** (share of the stroke range): Tip 70–100, Upper 45–90, Middle 25–75, Base 0–45, Full 0–100. **Rhythms:** Waves swing 55–100% speed over 10 s; Bursts 2.5 s fast / 1.5 s at 35% with shorter strokes; Slow tease 45% speed, top 60% of the zone, slower down-strokes.
- **Pressure between attacks:** 10% at full Stamina rising to 70% at 0. Turn clock: after 5 s of thinking +5% every 3 s, capped with pressure at 70%. Sudden death adds +5% per round past 12 on top of the cap. She says a stalling line once per turn at 12 s.
- **Edge reactions run on the key press, before the server answers** (logging a press can take seconds): block = device stops 5 s; edging your own attack = 50% for 6 s; pull back = 30% for 10 s.
- **Punishments:** cum → post-cum milking at 30% locked for 30 s, then Leave Room opens and milking drops to 22% with no end. Stamina 0 or a sudden-death loss → Ruin: tip/upper zone ramping 55→100% over 25 s; Cum stops it dead for 10 s with a RUINED stamp; 3 rounds for dominant / cold / yandere / tsundere / teasing / bold / kuudere, 2 for the rest; then the device stops and Leave opens. Deck out → 60 s tip tease (35%, slow tease), then stop. Surrender → 20 s milking at 50%, then stop. Without a connected device, Leave is open right away.
- **Reward finish:** the player picks zone, rhythm and speed (Slow 40 / Medium 60 / Fast 80 / Full 100%). If her best files have no funscripted video, her highest-scoring funscripted video is put first. While it plays, its real script drives the device; the Arena takes the device back when the video ends.
- **The Stop device hotkey still works:** if the player stops the device, or freestyle or another player takes it, the Arena does not take it back until the device is disconnected and reconnected.
- After-match presses carry the running punishment (`phase`), so she answers with the matching line, and timed beats (`moment` action) give her lines for milking start, Leave Room, each ruin, the tease, surrender and the scripted finish. New lines: `backend/data/arena/dialogue/en/01_device.json`.

**M3 — Combat rules (L)**
- Action flip at match start (⅓ of Scenes, min 3), spice → Calm / Shift / Dare / Overdrive Dare, rarity → strength, colored bands (§10.5). Dares need M2 timers.
- Climax windows on both sides (§6.9), "holding it", difficulty thresholds, survive = 15 damage + free turn.
- Begging by personality (§6.7), weighted random. Begging fail → denial lock (no rematch for X hours).
- Leader passives by rarity, Bond relics (incl. "choose 1 Scene to flip"), Prestige bonus effect.
- Full §6.12 Edge/Cum table and §6.11 punishment table.
- Playable: the complete normal battle minus personality flavor and HOF powers.

**M3 status: built 2026-12-01, not committed.** Engine checked with 27 scripted cases (`backend/tests/arena_m3_check.py`) and every path clicked through in the browser on the DB copy (screen only). Numbers live in `backend/services/arena/rules.py`; all *(tune)* unless noted.
- **Action flip:** only the player's deck flips (her cards never do). ⅓ of the deck's Scene copies, minimum 3 (all of them if fewer). Safe → Calm, Suggestive → Shift, Explicit → Dare, Hardcore → Overdrive Dare. Action cards deal no normal damage.
- **Rarity strength:** C = fixed effect, no choice; R picks speed; SR + zone; UR + rhythm; SPR everything. Speed choices: Calm 10/20/30%, Shift 30/50/70%, Dare 60/75/90/100%, Overdrive 85/95/100%. The picker only offers zones and rhythms that are switched on.
- **Calm / Shift:** her next attack hits ×0.7 (Calm) or ×0.75 (Shift) and runs at the chosen pattern. Calm C = 20% speed; Shift C = tip zone + slow tease. SPR locks the pattern for her next 3 attacks, and a Prestige action card doubles that.
- **Dare:** 75% for 15 s; damage = Scene damage × 1.8 × (chosen speed ÷ 75%). **Overdrive:** 95% for 20 s, × 2.6. SPR Dares get +25% damage (a pattern lock makes no sense for a Dare, so SPR's "lock" is this bonus). Edge during a Dare = no damage plus a free hit of 10 × her difficulty damage. Cum = loss.
- **Climax windows:** yours opens with the Climax button when her Composure is under 25, once per turn, for 20 s + bonuses; it plays her best content (6 files picked at match start) at 90%. Cum in it = win (reason `climax`, no reward finish, because you already came). Edge first = "holding it" = ×1.5 credits on that win. If the window closes without a cum, she takes 10 (20 if held) and your turn ends. Hers opens at the start of her turn when your Stamina is under Easy 15 / Normal 25 / Brutal 35, once per match, 20 s at full speed. Each block adds 5 s; surviving deals her 15 and you get a free turn (she skips her next one).
- **Begging** (Edge with no blocks left, once per attack or window): weighted by personality (table in `rules.py`). Mercy = acts as a free block (in her window: 5 s shorter) and slows the device. Ignore = nothing. Finish = the remaining hits +25% and the device goes full speed on the tip. Tease = 5 s at 30%, then 130%. Any refusal followed by a loss = **denial lock**: no rematch with her for Easy 1 h / Normal 2 h / Brutal 4 h (`arena_creator_progress.denied_until`, a new column added by the startup migration).
- **Leader passives** (reworked 2026-12-01): every Leader gives deck cards that share its creator C +10% · R +15% · SR +20% · UR +25% · SPR +30%. On top it has one **style** from its creator's personality (warm/mommy/deredere → Stamina; bold/dominant/yandere/cold → Fierce; shy/dandere/kuudere/tsundere → Guard; teasing/playful → Tease; no personality → fixed pick by card id). Values C/R/SR/UR/SPR: **Stamina** +10/15/20/25/30 Stamina · **Fierce** every card +5/8/10/12/15% · **Guard** +1/1/2/2/3 blocks and +0/0/5/5/10 Stamina · **Tease** +3/4/6/8/10 s climax window and +0/5/5/10/10 Stamina. A Prestige Leader adds +5 s. Her Leader: half the same-creator bonus, the Stamina and Fierce parts in full; a Guard Leader cuts the damage she takes by 4/5/6/8/10% (she has no blocks); Tease seconds do nothing for her.
- **Bond relics:** each Bond card has one fixed effect, picked by its card id: Vigor (+5/8/12/16/20 Stamina by rarity), Climax (+2–6 s window), Guard (+1 block, +2 at UR/SPR) or Flip (choose 1 Scene to flip in the match setup; it counts toward the flip, not on top of it). The deck builder and the board show each relic's effect.
- **Prestige:** every Prestige card hits +15%.
- **Not built in M3, on purpose:** begging and Edge/Cum rows that belong to later systems (Crown Clash reward = M6, Ranked demotion = M8).
- **Also fixed while testing:**
  - A slow request (logging a cum) could let a later timer's `resolve` run beside it and lose the cum. Arena actions now run one at a time per process, retry for about a minute while SQLite is busy, save the result before logging the press, and every `resolve` names the play it belongs to.
  - Photos on the stage now load from the cached 1440 px preview instead of the full original, and a play's photos preload when it starts.
- **Balance** (scripted player who never edges or cums, so every Dare and window is survived): Easy 9/12, Normal 4/12, Brutal 2/12. M1 was 11 / 3 / 0.

**M4 — Her personality on the board (L)**
- Moods soft / neutral / horny / angry / about to break, with crossfade and glow. Portrait fallback: spice photos, then `ahegao` or most Hardcore for about to break. **Arena portraits** section on the creator profile for manual picks.
- Taunts: 3 random options per turn, works / fails / backfires by personality and mood. Provoke → angry, −20% damage.
- AI play styles per personality (dominant all-out, shy defensive, yandere worse over time, …).
- Big-moment edge VFX (§10.7), her palette theming the board (§10.6), sound effects with an off switch.
- Dashboard: the optional Arena widget and "her best set featured for a day" after a win.
- Playable: every opponent feels different.

**M4 status: built 2026-12-01, not committed.** 15 engine checks (`backend/tests/arena_m4_check.py`) plus the browser on the DB copy (screen only). Numbers in `backend/services/arena/personality.py`; all *(tune)*.
- **Moods:** neutral / soft / horny / angry, lasting 2 of her turns. Soft: her hits ×0.9, device pressure ×0.8, mercy twice as likely when you beg. Horny: her hits ×1.1, your hits on her ×1.1, pressure ×1.15. Angry: her hits ×0.8 (sloppy), pressure ×1.3, refusals twice as likely. Triggers: taunts, a Mirror hit (angry), a survived Dare (horny). "About to break" shows under 25 Composure and on a KO.
- **Portraits:** manual picks first (new **Arena** panel on her creator profile: record, Conquered badge, denial lock, 4 mood slots with a picker and Reset). Fallback: her best-scored photo tagged Safe (soft), Explicit (horny / angry, different photos when possible), `ahegao` else Hardcore (about to break). Neutral = her PFP. 0.45 s crossfade, colored glow, angry shakes, about-to-break flickers, KO recoil, the frame grows during her climax window. New table `arena_portraits`.
- **Taunts:** one per turn from 3 random kinds (Praise / Tease / Provoke / Flirt dirty), each with a preset player line. Works / fails / backfires is weighted by her personality's taste for that kind and shifted by mood. Works: Praise → soft; Tease → horny + 8 damage; Flirt → horny + 5; Provoke → angry. Fails: −3 Stamina. Backfires: her next turn she plays no cards and milks you at full speed for 15 s (8 damage, halved by a block, begging works).
- **Play styles:** dominant/bold all-out (plan the whole turn, except on Easy); shy/dandere/kuudere one card a turn and favor ongoing cards; teasing/playful favor galleries and collabs ×1.4; cold best damage per energy; tsundere alternates all-out and defensive by round; yandere +3% damage per round (max +30%) and all-out from round 6; warm/mommy/deredere balanced.
- **Her colors:** her creator card's stored TCG palette (primary/secondary) sets `--arena-her`, so the frame, bar and bubble change per opponent.
- **Sound:** synthesized with Web Audio (no files): slam, hit, heartbeat under climax windows, survived, fail, win, lose, taunt. Speaker toggle in the "This match" panel, stored in localStorage `vault_arena_sound`.
- **Dashboard:** optional **Arena** widget (record, conquered count, resume/fight link) showing her best set for a day after a win (`rewards.featured`, most-gooned gallery).
- **Speed fix while testing:** portrait lookups start from her own best 3,000 photos instead of joining a tag that covers half the library (Safe took 63 s; now under 1 s).

**M5 — Edge Run (M)**
- Solo mode on the same board (§10.8): Heat, draw 3 pick 1, banking with closeness multiplier, Overload (3 = run failed), phase strip, action cards overriding phases, Leader bonuses, voice toggle (Erika or Leader).
- HOF card opens the cum window at Heat 70+ (score ×2). It needs no HOF abilities, which is why Edge Run comes before M6.
- Best score per deck, finished run = a session, daily quest "Finish an Edge Run".
- Playable: the solo mode, full loop.

**M5 status: built 2026-12-01, not committed.** 15 engine checks (`backend/tests/arena_m5_check.py`) plus a full run in the browser on the DB copy (screen only). Engine `backend/services/arena/run.py`, orchestration `runs.py`, board `components/arena/RunBoard.jsx`; numbers at the top of `run.py`, all *(tune)*.
- **Heat per card:** spice (Safe 5 / Suggestive 10 / Explicit 15 / Hardcore 20) + rarity (C 0 / R 2 / SR 4 / UR 6 / SPR 8), ×1.25 for cards sharing the Leader's creator, ×1.15 Prestige. Gallery = 150% split over its files; Collab 70% per creator; Cosplay 50% now plus 35% at each of the next 3 picks.
- **Draw 3 pick 1:** the two cards not picked go to the bottom of the deck. Empty deck = run finished.
- **Edge = bank:** Heat × closeness (0.5 + Heat/100 up to 50, then ×1 → ×1.5 at 90, ×2 at 98+), then Heat drops to 30% of itself. An edge while a card plays counts only the files already shown (a Gallery chain breaks there). Edge during a Dare = Dare fails, the edge still banks.
- **Overload** at 100: Heat → 0, device full speed for 10 s, board glitch. 3 overloads = run failed, score 0.
- **Phases:** 7-step cycle (Tip tease → Upper waves → Middle strokes → Full-shaft wave → Full-shaft bursts → Middle bursts → Tip focus), 3 picks each. Heat drives the device speed (8% → 100% of your range).
- **Actions:** Calm = Heat −15 (device at 10% while it plays). Shift = your pattern overrides the phase for 3 picks. Dare = survive → +10 points (Overdrive +18) × the speed factor and +10 Heat.
- **HOF card** unlocks at Heat 70 and opens a 20 s cum window: cum in it = banked × 2. Window closed without a cum = Heat −20. Cum anywhere else = banked score only.
- **Leader:** SR+ one free redraw per run, UR+ edges bank +10%, SPR a HOF card guaranteed in the opening offer.
- **End of a run:** a session credited to the Leader's creator; finished runs (deck done, cum, cum window) give 1 credit per 10 points and advance the new daily quest **Finish an Edge Run** (80 XP, 30 credits). Each deck keeps its best score (`arena_decks.best_run`, startup migration).
- **Voice:** Erika (her companion avatar, her own line set) or the deck's Leader (her personality's lines), chosen in the Edge Run tab and remembered. Lines in `backend/data/arena/dialogue/en/04_run.json`.

**M6 — Hall of Fame powers (L)**
- Universal abilities: Assist, Last Stand (normal matches: spent for the match only), Crown Clash with the clash reward.
- Printed abilities by real source (§5.3), Crown Value (§5.4), Scripted Dare on HOF videos with a funscript.
- Power Level crown effects (§6.2): Day %, Week traits, Month signature card, Reigning Queen, Dethroned Queen, On Fire. Read from `hof_crowns`; the Arena never writes crowns.
- Her HOF-boosted finisher needing a higher Crown Value to clash.
- Playable: HOF cards become the strongest thing in the game.

**M6 status: built 2026-12-01, not committed.** 22 engine checks (`backend/tests/arena_m6_check.py`) plus Assist and Crown Clash in the browser against Shirogane on the DB copy (screen only). Tables in `backend/services/arena/hof.py`; all *(tune)*.
- **Source of every HOF card:** read from `hof_crowns.card_id` (day / week / month / all-time) or `hof_category_awards.card_id` (media / gallery). On the copy: 464 of 465 HOF cards trace to a source. Crown Value as §5.4 (C counts as R).
- **Playing a HOF card** asks for a power: **Assist** (full hit now, then the crowned creator sits on your field for 2 turns, 3 at UR/SPR, hitting for 50% of the card at the start of each of your turns, then goes to the discard); the **printed power** (§5.3) plus a half-strength hit; or **Scripted Dare** when its file is a video with a funscript (the real script drives the device for the video's length, max 60 s; survive = 3.5× the card's damage; Edge = fail + free hit).
- **Encore** returns your best played cards by damage (automatic pick). **Steal** takes her ongoing card with the most damage left (automatic pick) and it becomes yours. The Month/Gallery-UR+ block stops her ongoing cards for her next turn.
- **Last Stand:** automatic. When your Stamina would hit 0 and you hold a HOF card, the lowest-value one burns and you stay at 1. Each burned card id is recorded (`flags.last_stands`) so Ranked can roll its 50% destruction (M8).
- **Crown Clash:** while her climax window runs, a Crown Clash button lists your HOF cards. Her basic finisher: any card. Her **boosted** finisher (she burns her highest-value HOF card from hand when she opens it; +5 s) needs a strictly higher Crown Value. Reward: your card's file on the stage, device slow and gentle (22%, waves) for 20 s, +10 Stamina, she skips her next turn. Cumming during the reward = loss. She holds her HOF cards (instead of playing them) once your Stamina is within 15 of her finisher threshold.
- **Power Level** (read from `hof_crowns`, never written): Day +1% damage each (max +20%); Week traits in order: extra opening card, her Galleries chain +1 hit, her first attack unblockable; Month: her real month-crown HOF card replaces her weakest deck card as her signature card (1 max); **Reigning Queen** (latest all-time crown is hers): finisher threshold +10 Stamina and one extra finisher; **Dethroned Queen** (had an all-time crown, lost it): starts angry, heals to 50 the first time she drops under 25; **On Fire** (latest month crown): +10% damage (it used to add Composure too). Badges show under her name.
- On the copy: Shirogane (Reigning, 18 day / 5 week / 2 month), Komori (Dethroned), creator 66 (On Fire).

**M7 — Stakes (M–L, risky)**
- One card-transfer service in `services/arena/stakes.py` that moves physical copies in one transaction, with an idempotency key per match so a retry or reload never takes or gives a card twice. A lost card leaves its display stand / binder / cabinet and is marked missing in every deck.
- Her matching stake (card for card, rarity for rarity, duplicates allowed). HOF/Bond only against a real HOF/Bond of hers. All-in, Double or nothing.
- Permanent: no undo (§11.1). Lost cards stay pullable from packs.
- Built and tested in normal matches before Ranked depends on it.
- Playable: optional stakes in normal matches.

**M7 status: built 2026-12-01, not committed.** 15 checks on the DB copy that really move copies (`backend/tests/arena_m7_check.py`) plus the stake picker, loss and Double or nothing flow in the browser. Service `backend/services/arena/stakes.py`; picker `components/arena/StakePicker.jsx`.
- **Normal stake:** up to 10 owned copies (duplicates need that many copies; any card type, deck or not). She matches each card with a random card of the same rarity from her real catalogue (duplicates allowed). HOF and Bond stakes need a real unowned HOF / Bond card of hers, or the stake is refused. Her pick is seeded by your stake, so the live preview in the match setup is exactly what she puts up.
- **Settlement** runs inside the match's final save: a win grants you a new copy of each of her cards (acquisition source `arena_stake`); a loss deletes one of your copies per staked card, pulling it out of any binder, cabinet or display stand first (trade-locked HOF/Bond copies included, because you chose to stake them). Each card is one row in the new `arena_stake_transfers` table (unique per match, side and position), so settling twice moves nothing twice. A staked copy that is gone by the end is reported as missing, not invented. The card itself stays pullable from packs.
- **All-in:** your 20 deck cards against her 20 match cards; a win also pays 300 credits × the difficulty reward multiplier.
- **Double or nothing:** offered once after a lost normal stake (not after All-in). Stake the same number of cards at the same rarities; her side = the cards you lost + a new matching stake. Win = all of it; lose = the new stake is gone too. Because lost cards leave your decks, you pick which valid deck to rematch with. New column `arena_matches.stakes_json` (startup migration).
- **Lost cards leave decks:** decks validate owned copies, so a deck missing a lost card is marked and can't start until fixed (seen on the copy: losing a shared Leader broke every deck that used it).

**M8 — Ranked (XL)**
- Tiers Bronze → Vault Legend, points up/down, Ranked tab with standings, results feed, streaks, rivalries, Arena Champion title.
- Background ladder: creators and characters with 20+ catalogue cards (570, count rule from §11.2) play each other a few times a day on the M1–M6 engine, resolved instantly. Strength from Power Level. Runs from the background scheduler, never from a page read.
- Matchmaking near the player's rank, Challenge tickets, gatekeeper promotions on Brutal, Offerings (§8.3), automatic stakes per tier (§8.4).
- Last Stand in Ranked: 50% chance the player's copy is destroyed; the card returns to the pack pool.
- Demotion punishment, monthly season reset lined up with the monthly TCG release, season rewards (Arena frame, title, one-of-a-kind Season Champion card at Master+).
- New tables: `arena_ladder`, `arena_seasons`, `arena_sim_results`.
- Playable: the full Ranked mode.

**M8 status: built 2026-12-01, not committed.** 21 checks on the DB copy (`backend/tests/arena_m8_check.py`) plus the Ranked tab and a Ranked match in the browser. Code: `services/arena/ranked.py` (tiers, points, matchmaking, stakes, promotions, seasons), `ladder_sim.py` (simulated matches), `ladder_schedule.py` (background loop), `components/arena/RankedTab.jsx`. All *(tune)*.
- **Ladder:** every creator / character with 20+ deck-type catalogue cards (504 on the copy) plus you. Seed points = 50 + 1150 × (1 − HoF rank / 600) + 5 per crown (max +150): Shirogane starts on top. Tiers by points: Bronze 0, Silver 200, Gold 400, Platinum 600, Diamond 800, Master 1000, Vault Legend 1200.
- **Points:** win +25, loss −20, ±5 per tier of difference (10–50). Creator tiers follow points. **Your tier is gated:** points stop at the top of your tier until you win a promotion. Dropping under your tier's floor demotes you, and a demotion is a 60 s locked milking round from her.
- **Simulated matches:** every 15 minutes (first run 3 min after start), 12 matches between neighbours (±3 places) on the real engine, both sides played greedily, both sides' Stamina = 90 + points/20 so stronger ladder girls last longer (off-screen only; real matches use 100). Decks are built once per season from her real catalogue and cached on her row. A batch took 17–32 s on the copy, mostly first-time deck builds. Runs off the request path; a busy database just skips the tick.
- **Your matches:** matchmaking shows the creators nearest your points (±150, at least 8) plus anyone you hold a Challenge ticket for (you own one of her HOF cards). Difficulty by tier: Bronze/Silver Easy, Gold/Platinum Normal, Diamond+ Brutal. **Automatic stakes** per §8.4, picked from your deck first (HOF/Bond only if nothing else covers the rule), topped up from the rest of your collection when the deck can't cover it (a Bronze stake is "up to R"); she matches as in M7. No Double or nothing in Ranked.
- **Last Stand in Ranked:** each HOF card burned by Last Stand has a 50% chance to have your copy destroyed (permanent, still pullable).
- **Promotion:** at the top of your tier the Ranked tab shows the promotion: gatekeeper = the strongest creator really inside the next tier, Brutal, your Offering (HOF cards, Crown Value per §8.3; a HOF card of the gatekeeper herself always counts; Vault Legend: an all-time crown card or 3 SR / 2 UR / 1 SPR HOF cards of the Reigning Queen) joins your automatic stake. Offerings need spare copies outside the deck. Win = next tier, Offering kept. Lose = Offering lost with the stake.
- **Ranked tab:** your tier, points, progress, position, streak, Arena Champion badge (ladder #1), opponents, promotion panel, standings (top 100 + you), results feed (yours highlighted), win streaks, rivals (creators you met 2+ times).
- **Seasons:** monthly, keyed by month like the monthly TCG release. On the first tick of a new month the season closes (champion, your peak tier, top 20), creators reseed from Power Level, you drop 2 tiers. Season rewards are recorded: a title and an Arena frame by peak tier. **The one-of-a-kind Season Champion card (Master+) is recorded as pending, not minted:** it would be a new permanent card print and needs Ricardo's call on its card type and art.
- New tables `arena_ladder`, `arena_seasons`, `arena_sim_results`; new column `arena_matches.ranked_json` (startup migration).

**M9 — Full dialogue and chat memory (L, mostly writing)**
- Fill every event to ~10 lines × 13 personalities, with filthier versions picked by her vulgarity level. Target ~5,000 lines in `backend/data/arena/dialogue/en/`.
- Process: one sample file for 2 personalities first → Ricardo approves the voice → bulk-write the rest in batches → a script checks every event has full coverage and every token (`{name}`, `{card}`, `{tag}`) resolves.
- Chat memory: an `arena_memories` table with a short record per match (winner, how it ended, cards taken, ladder rank), fed into her companion prompt. When the AI chat is not set up (no Ollama), records are still saved.
- Playable: the finished Arena.

**M9 status: built 2026-12-01, not committed.** Coverage script `backend/tests/arena_dialogue_check.py`; memory checked on the DB copy.
- **Voice approval step skipped:** Ricardo said to go all the way to the end, so the sample-then-approve step was not held. Any personality can be revoiced by editing its file.
- **Dialogue:** 1,715 lines. Every one of the 123 events the game can say has default lines (no empty bubbles); every `{token}` resolves. Each of the 13 personalities has its own file `backend/data/arena/dialogue/en/10_<personality>.json`: 90 lines over the 38 events that come up most (match start, each card type, super effective, blocks, begging, low Stamina / Composure, every cum and result, stalling, both climax windows, milking, ruin, Dares, all 12 taunt outcomes) plus 20 filthier lines (picked at dirty-mouth 60+). The rarer events (HOF powers, stakes, device beats, Edge Run) use the shared default lines; Erika has her own Edge Run set (46 lines). **This is short of the ~5,000-line target:** a full 10 × 13 × every event pass is still open.
- **Chat memory:** new table `arena_memories`. Every battle, Ranked match and Edge Run writes one short record when it ends (who won, how it ended, cards taken, promotion / demotion, denial lock, extra cums), whether or not the AI chat is set up. Her last 5 records go into her chat persona prompt (`services/companion.build_persona_prompt`), with an instruction to bring them up naturally, not as a list. Erika gets the Edge Runs she voiced.
- **Fixed while testing (shared code, not Arena):** logging a cum on a file whose Bond card visual can't be built (41,450 of 41,478 videos have no stored width/height) threw away the whole cum once the file reached a Bond milestone. `gamification.credit_orgasm` now runs the Bond card update in a savepoint: the cum, its counters and its `activity_event` are always saved; only the Bond update is skipped, with a warning.

### 11.5 Why this order differs from the first draft

- **Activity logging moved into M1.** A real cum can happen screen-only, and §3 says every real cum is logged, so logging can't wait for the device milestone.
- **The first draft's step 3 is split into M3 (rules) and M4 (personality/visuals).** Together they were too big to finish in one milestone.
- **Edge Run moved ahead of HOF powers.** It only needs the device, the action flip and a HOF card as a trigger.
- **Stakes got their own milestone before Ranked.** Cards are lost permanently, so stakes need testing in normal matches before Ranked forces them on every match.

### 11.6 Still open

- Number tuning (all *(tune)* values, the all-in bonus, her damage per Power Level) after playtesting.
- **Real hardware:** nothing has run on the Handy or SR1 yet (M2 onward was tested with a faked connection).
- **Season Champion card (M8):** recorded as pending. Minting it needs a decision on its card type and art.
- **Full dialogue volume (M9):** 1,715 lines now; the ~5,000-line target (every event × 13 personalities × ~10) is not reached. The rarer events use shared default lines.
- **Encore / Steal picks (M6)** are automatic (best cards); a manual picker could come later.
- **Ladder size:** 504 entries on the copy versus the 570 counted on the live DB on 2026-11-30; the live count is decided by the catalogue at run time.
- **Board persistence (raised 2026-12-01, decided 2026-12-02 → §4.5):** played Scenes and action cards still leave the board after they resolve (only ongoing cards stay in the slots). Ricardo wants played cards to stay on the board with an active effect; the rule change is not decided yet. On 2026-12-01 he asked to talk through a Hearthstone-style direction (cards fighting each other, a graveyard) that keeps the game sexual; options were laid out, nothing decided, no rule change made.
- **Board art:** the board, card backs and tier crests are drawn in CSS for now. A playmat background can be dropped in through the `--arena-mat` CSS variable; generating art with Ricardo's ComfyUI is not decided yet.

### 11.7 Player-test pass (2026-12-03)

A first-time-player walkthrough, then fixes Ricardo asked for. Not committed.
- **Tutorial match** (`services/arena/tutorial.py`, `board/TutorialCoach.jsx`): `mode = "tutorial"`. Opponent = the fightable creator with the highest love score (hidden artists skipped). Your deck is built from owned cards in a fixed draw order (girl, Gallery, girl, a Scene forced into Shift, …), costs capped so each turn's energy fits. She has 60 Stamina, ×0.8 damage, plays one cheap girl a turn, never Covers, always attacks your face, never opens her climax window; Eager/Insatiable/Relentless/Bratty are stripped. `flags.tutorial`: your Stamina can't drop below 1, an early cum is logged but doesn't end the match. Not counted in the record, History, Ranked, progress, memory or rewards; a win plays her best content as the finish and sets `tutorial_done`. The coach dims and blocks everything except the next target, follows the match state, freezes her attack's stage (`useArenaMatch` `paused`) until you Edge, and turns off the Cover countdown and the turn clock. First visit shows a banner (Play / Skip); the graduation-cap button in the hub header replays it.
- **Arena preferences** (`services/arena/prefs.py`, `arena_settings.json` beside the DB, `GET/PUT /api/arena/settings`): `hide_male_artists` (artist creators whose Gender is Male are left out of opponents, Ranked matchmaking, standings, the feed and gatekeepers; they still play background ladder matches) and `tutorial_done`. Toggle in Settings → Session → Arena options.
- **Leader style "Stamina" renamed Vigor** (the name collided with the stat). Leader text says "climax window +N s".
- **Card text:** Shift "pick the device pattern for her next attack, −25%", Calm "her next hit −30%, device slows", Cosplay "×1.5 when her creator is in play". In Edge Run the Shift/Calm picker talks about your next cards, not "her".
- **Edge/Cum buttons** show what a press does right now (rules §6.12): Block / Beg / −1 energy / Halves it / Fails the Dare / Hold it; Cum: You win / You lose (Would lose in the tutorial). Taunt options show what they do if they work.
- **History and the hub record** count battles only (Edge Runs and the tutorial excluded), totals over every battle, not just the 50 rows shown. A late client beat ("moment") after a phase change is ignored instead of erroring.
- **Card names in Arena text** (log, deck list, stake picker, Cover prompt) use the set name, tidied (`cardNames.js`: file-count/size suffixes, date prefixes, HD/4K, ALL CAPS), and fall back to the creator for junk folder names (png, pics, #139, backstage…). Card faces keep their printed titles.
- **Loss punishments play her best content** on the stage (no scripts), and the game-over band is click-through except its own row, with its own Cum button and one line on what Ruin / milking wants.
- Not changed after checking: Ruin works as designed (2 rounds, 3 for cruel personalities; each Cum press is a real logged cum); Edge Run banking adds the hits already shown before banking (not an exploit; banking at low Heat pays little); her big hits (40 seen through a Shift) come from rank × taste × gooned bonus, left for tuning.

### 11.8 Menu pass after the UI audit (2026-12-03)

Ricardo asked for every finding of the competitor audit to be fixed. Not committed.
- **Art:** new painted girls (Anima Nova3DCGAMV10 + Conseit style, driven through Waifu Factory's `factory.comfy.anima_prompt`) for the Quick/Edge Run/Ranked/Custom/Decks/History plates, the three difficulty plates and the Edge Run banner; seven painted rank emblems (Klein, background removed with RMBG). Specs and picks in `frontend/tests/arena_art/v2/` (`gen_v2.py`).
- **Difficulty names:** Gentle / Naughty / Brutal on screen (API ids stay easy / normal / brutal); each plate also says how she plays (Sloppy / Smart / Ruthless, from `engine.DIFFICULTY` random_play and the AI's brutal lean).
- **One-click fights:** deck and difficulty are remembered (`hub/matchPrefs.js`, localStorage) and shared by Quick match, Custom match and the pre-match screen. Custom match's spotlight shows them above Fight, which starts the match; the deck button opens the full pre-match screen (stakes, flip relic, device).
- **Device:** a status chip (`hub/DeviceChip.jsx`) replaces the full panel before matches; the panel opens from it. The device panel now names the global emergency stop key (Settings → Hotkeys) instead of saying there is none.
- **Tooltips:** `data-tip` + `hub/ArenaTips.jsx` (one themed bubble) replace browser `title` boxes across the Arena.
- **Text:** no header subtitle, no Edge Run rules wall (rules moved to How to play → Edge Run), Spotlight Guard/Tease text matches `rules.LEADER_STYLES`, Scene faces in Arena menus show the tidied set name (`media.lightFace` → `cardNames.cleanTitle`; the stored card is untouched).
- **Fight buttons** are the same red everywhere (Find match, Fight, Start the run, Find ranked match); gold is for non-fight actions (Save deck, tutorial).
- VS screen, game-over and turn banners use Arena Display (Cinzel was never loaded and fell back to Times New Roman).

### 11.9 Fight board rebuild (2026-12-03)

After the board audit. Not committed. Styles in `board/board.css` (loaded after arena.css; rules that collide are prefixed `.arena-root`).
- **Layout (`.arena-board.v3`):** her as a tall portrait column on the left (also the attack target, mood glow, Stamina bar with a draining white chunk, energy, crowns, face-down fan), `board/TopBar.jsx` with the log as icon chips and a one-line device readout (`DevicePanel mini`, emergency stop key), the painted playmat (`assets/arena/board_mat.webp`, Klein, tinted toward her palette), a curved hand of cards up to 150 px dealt in from the deck, Leaders and buttons on the right. Edge Run uses the same frame with the guide portrait, picks dealt big onto the stage and a horizontal Heat gauge.
- **Board cards:** attack badge (`2×4` for Collabs), Composure at 16 px, cards centered with no empty frames, drop-in on play, lunge on your attack, shake + red vignette when you are hit, her portrait recoils when she is hit, End turn pulses hard when nothing is left to play or attack with. `board/TargetArrow.jsx` draws the attack arrow.
- **Cover:** full-stage screen, her attacking card vs your girls, "Let it hit me" (never "Take it").
- **Faces:** board faces go through `media.lightFace` (720 px previews, cached) instead of full originals; a face whose picture layer is empty falls back to the card's own picture. Junk printed names fall back to the creator name.
- **Hub:** the Vault menu hides automatically on /arena (panel button brings it back), tabs slide in, tiles/deck boxes/difficulty plates lean toward the pointer (`hub/ArenaTilt.jsx`), embers drift behind the hub, emblems breathe, header numbers count up, deck boxes show the deck's best card with the Leader as a badge, emblems normalized to one visual size (`frontend/tests/arena_art/v2/emblem_norm.py`).

### 11.10 Board v3.1 and impact effects (2026-12-03)

Not committed.
- **No right column on the battle board:** decks and discard piles sit on the playmat's right corners (`SidePanels.Piles`), End turn on the mat's right edge on the center line (`ActionBar.EndTurnButton`), Leaders as small cards against their owners (`SidePanels.LeaderMini`: hers tucked at her portrait's edge, yours beside your avatar), Edge and Cum as big round buttons with Taunt / Climax / Give up as small round ones (`ActionBar` default = the control pad). Tutorial selectors (`.arena-gbtn.end/.edge/.cum`, `.arena-sbtn.climax`, `.arena-taunt-anchor`) kept.
- **Edge Run side column:** pattern queue (now / next / then), deck and played counts with the deck's best score, the same round pad; the hover preview box is gone (floating CardZoom instead).
- **Deck boxes:** tall 2:3 boxes (the deck's best card, Leader badge, name plate, card edges) in one row you scroll sideways (`hub/DeckBox.DeckShelf`); the deck builder's side list keeps the short `strip` variant.
- **Impact effects:** `board/Fx.jsx` (one canvas: sparks, embers, rings, dust, damage numbers; one div for screen flashes) driven by `board/useBoardFx.js`: 80 ms hit-stop then shake, sparks and a number at the portrait that took Stamina damage, flash on big hits (≥15 on her, ≥10 on you), camera punch at ≥25, sparks on girls taking damage, burn-away (CSS mask) with embers when a girl is flustered, ring + dust when a card lands, white clang ring on Cover, gold burst on a win, dark flash on a loss, pink heartbeat vignette during climax windows. Edge Run: gold sparks + number on bank, red flash on overload, ring on pick. All off with reduced motion. requestAnimationFrame does not run in a hidden window, so effects only draw while the Vault is on screen.
