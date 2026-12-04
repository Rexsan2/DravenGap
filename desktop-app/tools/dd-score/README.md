# DD Score: Master+ champion baselines

The champion-aware DD Score (`profile-baselines.js`, `profile-score-model.js`) learns what each champion normally does in its
position from two sources:

- the games saved on the user's PC, **minus the regulars** (players in 10+ saved games: the owner and their premades, so nobody
  is graded against their own play);
- `score-baseline-masters.json`, shipped with the app: sums of ~2,000 Master+ ranked solo games (no player data).

## Refreshing the Master+ seed (every few patches)

All three scripts run from `desktop-app/`. The download needs the Riot key saved in DravenGap (Settings) and runs as a windowless
Electron process (hardware acceleration off); the key stays inside it and is never printed.

1. Download (~45 min at personal-key limits; resumable, progress in `<out>/progress.json`):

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
