# Arena — locked game rules

Status: rules and visuals locked with Ricardo on 2026-11-30. Execution plan in §11.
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
| Creator / Character | **Leader** — sits outside the deck, gives a passive ability (stronger by rarity) |
| Scene | Basic attack: one file |
| Gallery | Chain attack through its most gooned files: C 5, R 6, SR 7, UR 8, SPR 10 files |
| Cosplay | Synergy: bonus when the cosplayer or character matches something in play or matches her. Stays on the field as an ongoing card |
| Collab | One hit per creator in it; counts as each of those creators for synergy |
| HOF | Special card with universal abilities plus a printed ability (§5) |
| Bond | **Relic** — not drawn; up to 3 equipped before the match as passives |

- Energy cost by rarity: **C 1, R 2, SR 3, UR 4, SPR 5** *(tune)*.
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
- Max **2 HOF, 1 SPR, 3 UR** per deck.
- If a card leaves the collection (traded, lost in a stake, destroyed), the deck marks it missing and must be fixed before its next use.

### 4.4 "Best content" of a creator

Used for her attacks, her finisher and the reward finish, in this order:
1. Her files the player has gooned to the most (Hall of Fame scoring: cum taps, edges, views, watch time).
2. Files from the cards in the deck she is using.
3. Taste-profile match (For You scoring).
4. Rating.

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
| All-time, lost | **Dethroned Queen** — starts every match angry; the first time her Composure drops under 25 she heals back to 50 once |
| Latest month crown | **On Fire** — +10% to everything while she holds the most recent month crown |

Crowns only come from real gooning. The Arena never changes crowns.

### 6.3 Bars and energy

- Player: **Stamina 100** (+ relics). Creator: **Composure**, set by Power Level (example: 120 for a boss).
- Energy: 1 on turn 1, +1 per turn, max 6.

### 6.4 Board

- 3 field slots per side. One-shot cards (Scenes, Galleries, Dares) play on the stage and go to the discard pile. Ongoing cards stay for a set number of turns.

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
- **Player:** when her Composure is under 25, the player can open a climax window (20 s).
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
| Her Composure | −20% | normal | +30% |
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

```
┌───────────────────────────────────────────────────────────────────────┐
│ LOG │ [her hand: face-down cards]     ┌────────┐ 💬 bubble   [her deck]│
│ ▢▢  │                                 │ HER PFP│ Composure   [discard] │
│ ▢▢  │                                 │ (mood) │ ████████░   energy ●●●│
│ ▢▢  │                                 └────────┘ crowns ♛♛            │
│─────│       her field:  [card] [card] [card]                          │
│DEVICE                                                                  │
│speed│            ┌─────────────────────────────────┐                   │
│ ▮▮▮ │            │                                 │   ┌──────────┐    │
│ ▮▮▮ │            │          CONTENT STAGE          │   │ hovered  │    │
│zone │            │     (photo / video / chain)     │   │ card big │    │
│ Tip │            │                                 │   │ preview  │    │
│ Up ▓│            └─────────────────────────────────┘   └──────────┘    │
│ Mid▓│                                                                  │
│ Base│       your field: [card] [card] [card]                           │
│rhythm                                                                  │
│ ~~~ │                                 ┌────────┐ Stamina    [your deck]│
│     │ [your hand: fanned cards]       │YOUR PFP│ ██████░░   [discard]  │
│     │                                 └────────┘ blocks ◆◆  energy ●●●●○│
│     │                                       [TAUNT]  [EDGE]  [CUM]  [END TURN]
└───────────────────────────────────────────────────────────────────────┘
```

- **Top center:** her PFP in a large frame (no cut-outs). Composure bar, crowns and energy beside it. Her dialogue bubble pops out from the portrait.
- **Top left:** her hand, face-down, showing how many cards she holds.
- **Right side:** decks and discard piles with card counts; hers on top, the player's below.
- **Center:** her 3 field slots, the **content stage**, the player's 3 field slots. The stage is the biggest element on the board and sits dead center. Content fits inside it, never cropped, never fullscreen.
- **Hovered card preview:** large card view to the right of the stage.
- **Bottom center:** the player's PFP (the Vault profile avatar), Stamina bar, blocks, energy.
- **Bottom left:** the player's hand, fanned; a hovered card lifts.
- **Bottom right:** **Taunt, Edge, Cum, End Turn** buttons. Keyboard shortcuts E (Edge) and C (Cum). Buttons glow when pressing them matters right now (her finisher, a Dare running, the player's climax window).
- **Left column:** match log on top (icons of the last plays, hover for details), device panel below.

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
| About to break (low Composure) | Her `ahegao` photo if she has one, else her most Hardcore photo | White flicker |

- **Manual mood photos per creator:** an "Arena portraits" section on her creator profile, next to her personality setting. The spice-level photos are the fallback when no manual pick exists.
- Note: the tag data has no expression tags (no smile/blush/angry); only `ahegao` exists (category `sex_act`). That is why the fallback uses spice levels.

### 10.5 Cards on the board

- Field slots glow softly; ongoing cards show a countdown badge.
- **Action-flipped Scenes** get a colored band across the card: Calm = blue, Shift = purple, Dare = red, Overdrive Dare = black and crimson, flickering.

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
- **Deck builder:** collection on one side, deck on the other, live counters for the HOF / SPR / UR limits.

### 10.10 Sound

- Sound effects: card slams, hits, a heartbeat during climax windows, and similar. A setting turns all Arena sound off.

## 11. Execution plan

Status: written 2026-11-30. Nothing is built yet. Sizes: **S** = 1 work session, **M** = 2–3, **L** = 4–6, **XL** = 7+.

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
- Rule-based AI with the three difficulty settings (§6.14). Composure from her HOF rank only.
- Edge and Cum, screen only: Cum = loss. Edge = block during her attack (blocks per difficulty) or pull back on the player's turn (−1 energy). Edge with no blocks left gets a plain "ignored" reaction until begging lands in M3. All presses logged as in §11.3, plus the session at the end.
- Win rewards: a card from her deck (granted through the existing physical-copy grant path with acquisition source `arena`), credits, the Conquered badge on her profile, rematch level up. History tab lists matches.
- New tables: `arena_decks`, `arena_deck_slots`, `arena_matches`, `arena_creator_progress`.
- Playable: build a deck, fight any creator on any difficulty, a real cum ends the match and lands in the stats.

**M2 — Device (L)**
- **Device Setup** section in Settings: max/min speed, stroke range, zones on/off, rhythms on/off. Stored next to the existing device settings. Quick check panel before each match.
- `arena` device mode (§11.3). Every card gets a deterministic pattern: spice sets the speed band, rarity sets intensity, and zone/rhythm come only from the enabled lists. "Full speed" = calibrated max × difficulty ceiling.
- Her attacks run their card's pattern. Weakness pressure (cap ~70%), turn clock creep, sudden-death steps.
- Live device panel: speed gauge, zone bar, rhythm line (§10.3).
- Punishments that need the device: post-cum milking with Leave Room after 30 s (cums in it logged as extra cums), Ruin, deck-out tip tease, surrender milking. Reward finish with a funscripted video when one of her best files has a script.
- Works with Handy and SR1. Without a device everything still runs screen only.
- Verification note: a build or a mocked test does not prove the hardware. Ricardo tests on the real Handy and SR1.
- Playable: the full basic battle on the device.

**M3 — Combat rules (L)**
- Action flip at match start (⅓ of Scenes, min 3), spice → Calm / Shift / Dare / Overdrive Dare, rarity → strength, colored bands (§10.5). Dares need M2 timers.
- Climax windows on both sides (§6.9), "holding it", difficulty thresholds, survive = 15 damage + free turn.
- Begging by personality (§6.7), weighted random. Begging fail → denial lock (no rematch for X hours).
- Leader passives by rarity, Bond relics (incl. "choose 1 Scene to flip"), Prestige bonus effect.
- Full §6.12 Edge/Cum table and §6.11 punishment table.
- Playable: the complete normal battle minus personality flavor and HOF powers.

**M4 — Her personality on the board (L)**
- Moods soft / neutral / horny / angry / about to break, with crossfade and glow. Portrait fallback: spice photos, then `ahegao` or most Hardcore for about to break. **Arena portraits** section on the creator profile for manual picks.
- Taunts: 3 random options per turn, works / fails / backfires by personality and mood. Provoke → angry, −20% damage.
- AI play styles per personality (dominant all-out, shy defensive, yandere worse over time, …).
- Big-moment edge VFX (§10.7), her palette theming the board (§10.6), sound effects with an off switch.
- Dashboard: the optional Arena widget and "her best set featured for a day" after a win.
- Playable: every opponent feels different.

**M5 — Edge Run (M)**
- Solo mode on the same board (§10.8): Heat, draw 3 pick 1, banking with closeness multiplier, Overload (3 = run failed), phase strip, action cards overriding phases, Leader bonuses, voice toggle (Erika or Leader).
- HOF card opens the cum window at Heat 70+ (score ×2). It needs no HOF abilities, which is why Edge Run comes before M6.
- Best score per deck, finished run = a session, daily quest "Finish an Edge Run".
- Playable: the solo mode, full loop.

**M6 — Hall of Fame powers (L)**
- Universal abilities: Assist, Last Stand (normal matches: spent for the match only), Crown Clash with the clash reward.
- Printed abilities by real source (§5.3), Crown Value (§5.4), Scripted Dare on HOF videos with a funscript.
- Power Level crown effects (§6.2): Day %, Week traits, Month signature card, Reigning Queen, Dethroned Queen, On Fire. Read from `hof_crowns`; the Arena never writes crowns.
- Her HOF-boosted finisher needing a higher Crown Value to clash.
- Playable: HOF cards become the strongest thing in the game.

**M7 — Stakes (M–L, risky)**
- One card-transfer service in `services/arena/stakes.py` that moves physical copies in one transaction, with an idempotency key per match so a retry or reload never takes or gives a card twice. A lost card leaves its display stand / binder / cabinet and is marked missing in every deck.
- Her matching stake (card for card, rarity for rarity, duplicates allowed). HOF/Bond only against a real HOF/Bond of hers. All-in, Double or nothing.
- Permanent: no undo (§11.1). Lost cards stay pullable from packs.
- Built and tested in normal matches before Ranked depends on it.
- Playable: optional stakes in normal matches.

**M8 — Ranked (XL)**
- Tiers Bronze → Vault Legend, points up/down, Ranked tab with standings, results feed, streaks, rivalries, Arena Champion title.
- Background ladder: creators and characters with 20+ catalogue cards (570, count rule from §11.2) play each other a few times a day on the M1–M6 engine, resolved instantly. Strength from Power Level. Runs from the background scheduler, never from a page read.
- Matchmaking near the player's rank, Challenge tickets, gatekeeper promotions on Brutal, Offerings (§8.3), automatic stakes per tier (§8.4).
- Last Stand in Ranked: 50% chance the player's copy is destroyed; the card returns to the pack pool.
- Demotion punishment, monthly season reset lined up with the monthly TCG release, season rewards (Arena frame, title, one-of-a-kind Season Champion card at Master+).
- New tables: `arena_ladder`, `arena_seasons`, `arena_sim_results`.
- Playable: the full Ranked mode.

**M9 — Full dialogue and chat memory (L, mostly writing)**
- Fill every event to ~10 lines × 13 personalities, with filthier versions picked by her vulgarity level. Target ~5,000 lines in `backend/data/arena/dialogue/en/`.
- Process: one sample file for 2 personalities first → Ricardo approves the voice → bulk-write the rest in batches → a script checks every event has full coverage and every token (`{name}`, `{card}`, `{tag}`) resolves.
- Chat memory: an `arena_memories` table with a short record per match (winner, how it ended, cards taken, ladder rank), fed into her companion prompt. When the AI chat is not set up (no Ollama), records are still saved.
- Playable: the finished Arena.

### 11.5 Why this order differs from the first draft

- **Activity logging moved into M1.** A real cum can happen screen-only, and §3 says every real cum is logged, so logging can't wait for the device milestone.
- **The first draft's step 3 is split into M3 (rules) and M4 (personality/visuals).** Together they were too big to finish in one milestone.
- **Edge Run moved ahead of HOF powers.** It only needs the device, the action flip and a HOF card as a trigger.
- **Stakes got their own milestone before Ranked.** Cards are lost permanently, so stakes need testing in normal matches before Ranked forces them on every match.

### 11.6 Still open

- Number tuning (all *(tune)* values, the all-in bonus, Composure per Power Level) after playtesting.
