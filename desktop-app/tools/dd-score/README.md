# DD Score: Master+ champion baselines

The champion-aware DD Score (`profile-baselines.js`, `profile-score-model.js`) learns what each champion normally does in its
position from two sources:

- the games saved on the user's PC, **minus the regulars** (players in 10+ saved games: the owner and their premades, so nobody
  is graded against their own play);
- `score-baseline-masters.json`, shipped with the app: sums of ~2,000 Master+ ranked solo games (no player data).

## Refreshing the Master+ seed (every few patches)

All three scripts run from `desktop-app/`. The download needs the Riot key saved in DravenGap (Settings) and runs as a windowless
Electron process (hardware acceleration off); the key stays inside it and is never printed.

1. Download (~90 min at half a personal key's limit, so DravenGap can keep using the key; `DD_GAP_MS=1250` doubles the speed when the app is closed; resumable, progress in `<out>/progress.json`):

   `./node_modules/.bin/electron tools/dd-score/download-masters.js <out dir> EUW1 2000`

2. Check the variants on the saved games (held out, 2 folds; A = no model, B = local with regulars, C = local without,
   D = C + Master+ seed (shipped), E = Master+ only). Add `classes` for the per-class table:

   `node tools/dd-score/compare-variants.js . <out dir>/games.jsonl`

   Look for: every role's average close together, MVP/ACE share near 20% per role, winners vs losers unchanged, and class /
   champion differences that follow win rate (the two "corr" lines) rather than play style.

3. Write the seed: `node tools/dd-score/make-seed.js <out dir>/games.jsonl`

## Results on 2026-11-28 (904 saved SR games, 2,000 EUW Master+ games on 16.22-16.23)

| | A current | B local + regulars | C local - regulars | **D C + Master+ (shipped)** | E Master+ only |
|---|---|---|---|---|---|
| Role averages | 5.11-5.51 | 5.31-5.49 | 5.32-5.48 | 5.30-5.49 | 5.30-5.49 |
| MVP/ACE share per role | 13.2-23.4% | 18.2-22.6% | 17.8-22.7% | 17.6-23.0% | 17.3-23.0% |
| Champion avg vs win rate (corr) | 0.59 | 0.63 | 0.63 | 0.66 | 0.66 |
| Class gap vs win-rate gap (corr) | 0.72 | 0.71 | 0.57 | 0.69 | 0.73 |
| Winners - losers | 3.09 | 3.09 | 3.09 | 3.10 | 3.10 |

C alone over-corrects (it erases real strength along with play style: class gaps stop following win rate). D keeps role
fairness and lets remaining differences follow winning. Known leftover: Mage supports score a little high (few in Master+).

## Role balance per queue (`fit-queue-balance.js`, 2026-12-12)

Fair means every position's **average place in the game** (1-10) is 5.5. One role balance can't do that in every queue: on
1,096 Ranked 5s games from the Riot API, supports averaged place 5.69, while in ranked solo and normals they averaged 5.3.

- `profile-score.js` `QUEUE_CAL` adds an offset per queue group (solo, flex, Ranked 5s, normals) and position to the role calibration.
- `profile-baselines.js` now refines the model's role balance toward average place 5.5. It used to aim at average score and a
  20% badge share, which left Tops at place 5.6 and Junglers / Bots at 5.4.

Refit after big scoring changes. The arguments are compact games (one JSON per line); any Riot download works, as long as it
includes enough flex and Ranked 5s games:

`node tools/dd-score/fit-queue-balance.js . <games.jsonl> [more.jsonl ...]`

Check the shipped numbers: `node tools/dd-score/fit-queue-balance.js . --check <games.jsonl> ...`

Results on 2,834 games (817 solo, 322 flex, 1,096 Ranked 5s, 599 normals):

| Average place (Top / Jungle / Mid / Bot / Support) | Before | After |
|---|---|---|
| Solo | 5.54 / 5.48 / 5.53 / 5.60 / 5.34 | 5.50 in every role |
| Flex | 5.47 / 5.58 / 5.50 / 5.38 / 5.58 | 5.50 in every role |
| Ranked 5s | 5.43 / 5.47 / 5.46 / 5.44 / 5.69 | 5.50 in every role |
| Normals | 5.58 / 5.55 / 5.52 / 5.53 / 5.32 | 5.50 in every role |
| The app's own model (saved games only) + these numbers | | 5.46-5.53 |

- **Average scores:** 5.36-5.43 in every role and queue (before: 5.23-5.57).
- **MVP/ACE:** Top still earns the most badges (23-25%) and Jungle the fewest (16-18%). Tops have more blowout games, so they are more
  often the best on their team at the same average place.
- **op.gg agreement** on 18 solo/normal games: correlation 0.72 → 0.71, same rank 7/18 both.

## DD Score v5 (2026-12-12): support credit, deathless games, top end, per-type comparison

`profile-score.js` SCORE_VERSION 5, `profile-baselines.js` MODEL_VERSION 3 (the seed is v3: older seeds and saved models are ignored and rebuilt).

- **Healing / shielding of teammates and crowd control** (`help`, `cc`): per minute against what the champion usually does in the
  position (`HELP_EXP` / `CC_EXP` × the champion's factor, which shrinks toward the champion's own games, `K_KIT` 5, not toward its
  class), damped by min(1, factor)², so a champion whose kit has none (Pyke) is neither marked down nor lifted. Weights: supports 8% / 6%,
  Top / Jungle 3% CC, Mid 2% CC. Client-recorded games (no such fields) score them as typical.
- **Deathless games:** KDA is (k + 0.8a + 2) / (d + 2), capped at 1.6× typical; KDA and deaths above typical count only as far as
  the player was in the fights (the lower of the kill participation and damage parts).
- **Top end:** 2.5 points per standard deviation above the game's mean, 2.1 below (was 2.3 both ways). Places don't change.
- **Per-type comparison:** every lobby part (KDA, kill participation, damage, damage absorbed, gold, objectives) is compared with
  the whole game × what the champion usually does in the position, not with the lane opponent.
- **Refits:** `QUEUE_CAL` (every role 5.50 in each queue) and `ROLE_CAL` (no-model fallback, on the 2,000 Master+ games: supports were
  at place 6.09 with the old constants, now 5.46-5.51).

Downloads kept in `DraftDiff/dd-score-data/` (outside the repo; with raw Riot JSON, so later refits need no new download):
`masters/` (2,000 EUW Master+ solo games, 16.23-16.24) and `ranked/` (the squad's 1,463 solo / flex / Ranked 5s games, refetched
with `refetch-games.js`).

On 2,857 games (1,407 saved on this PC + the squad's ranked games), op.gg OP Score on 28 games:

| | v4 (before) | v5 |
|---|---|---|
| op.gg correlation | 0.80 | 0.83 |
| Average gap to op.gg's score | 1.11 | 0.95 |
| Same place as op.gg / within one place | 14 / 18 of 28 | 13 / 25 of 28 |
| Average score by place 1 ... 10 (op.gg 9.5 ... 2.5) | 9.2 ... 2.0 | 9.5 ... 2.3 |
| Average score | 5.39 | 5.55 |
| Winners - losers | 2.99 | 2.83 |
| Role places (the app's own model) | 5.46-5.53 | 5.43-5.54 |

Known leftover: a deathless low-damage game can still come 1st (Nasus 2/0/6: 8.9, op.gg 5.1, 5th place).
