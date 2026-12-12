// desktop-app/glossary.js
// One place for what every number means (B2) and where every panel's data comes from (B1). Renderer only.
//   DD.glossary                 { key: { title, group, html } }: the single set of definitions. Header tooltips, "?" chips and
//                               the Glossary dialog all read from here.
//   DD.glossaryHtml(key)        '<h4>title</h4>' + body, for the existing tooltip boxes
//   DD.help(key)                a small "?" chip; a click opens the definition (never triggers the element it sits in)
//   DD.ppClass(p)               the one evidence scale: 'pp-high' (>= 90%), 'pp-mid' (50-90%), 'pp-low' (< 50%)
//   DD.provChip(id, info)       a data-source chip; click for details and a refresh button. info: { title, source, short (chip
//                               label of the source), url, rank, period, games, updatedAt, fetchedAt, stale, note,
//                               rows:[[label, value]], onRefresh: async () => ({ message }) }
//   DD.openGlossary(key?)       the full Glossary dialog (Help), scrolled to `key`
(function () {
    'use strict';
    const DD = window.DD;
    if (!DD) return;
    const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    // ------------------------------------------------------------------------------------------------ definitions
    const SCALE = '<p><b>Colours</b> (the chance the true value is above its neutral point: 0 for a Δ, the role\'s average win rate for a win rate): <span class="pp-high">≥90%</span> strong evidence it helps · <span class="pp-mid">50–90%</span> leaning positive but uncertain · <span class="pp-low">&lt;50%</span> more likely hurts than helps. The same scale is used everywhere in DravenGap.</p>';
    const G = {
        'exp-wr': { group: 'Draft', title: 'Exp WR: expected win rate', html: `
            <p>This champion's expected win rate here <b>against an average line-up</b>: its <b>meta strength</b> (shrunk base WR) plus the <b>draft effect</b> (Shrunk Δ: its matchups and synergies with the champions picked so far). It ranks the candidates for one slot well, because the other picks are the same for all of them. It is <b>not</b> your chance to win the game: the other picks' own strength is in the <b>draft verdict</b> (Draft Analysis, and "Draft verdict if picked" in a pick's why panel).</p>
            <p><b>Why log-odds:</b> the parts are added on the log-odds scale, logit(Exp WR) = logit(Base WR) + logit(50% + Shrunk Δ). Near 50% this is just base + Δ, but it stays sensible at extreme win rates and never leaves 0-100%. Uncertainty from both parts is combined (assumed independent).</p>
            <p><b>Blind pick:</b> while your lane opponent is not picked yet, the expected lane effect over the champions usually played there is added too (see "Blind-pick risk"), because a blind pick faces the lane's usual picks, not the opponents it was often counter-picked into.</p>
            <p><b>Colour:</b> the chance the true Exp WR is above the <b>role's average</b> win rate at this rank (about 51.7% in Emerald+, where players beat lower-ranked lobby mates), not above 50%. An exactly average pick is not green.</p>
            <p><b>Who it's for:</b> an average player at the selected rank. Your personal "For you" column is <b>not</b> included.</p>
            <p class="pp-muted">The thin bar under each value is its 95% range (see "Uncertainty bar"). This stops a 46%-WR champion with a +2% Δ from outranking a 53% champion with +1%.</p>` },
        'uncertainty': { group: 'Draft', title: 'Uncertainty bar', html: `
            <p>The thin bar under an Exp WR (and under For you) shows how sure the estimate is. The track runs from 40% to 60%; the tick marks the role's average win rate at this rank.</p>
            <p>The coloured part covers the 95% range (the value ± 2 SD). A <b>short</b> bar means the number rests on plenty of games; a <b>long</b> bar means "could be good, but we don't really know". Pairings with too few games count with their full uncertainty, so a pick with missing data gets a longer bar, never a shorter one. Its colour is the chance the true value is above the role's average, on the usual scale.</p>
            ${SCALE}` },
        'pp-draft': { group: 'Draft', title: 'PP (draft): posterior probability', html: `
            <p>The probability that this pick's <b>true</b> combined Δ is above zero, i.e. that the draft really raises your win chance and the Total Δ isn't just sampling noise.</p>
            <p><b>How it's calculated:</b> each matchup/synergy Δ is treated as a noisy measurement whose noise depends on its game count. Every Δ is shrunk toward a prior learned from the data, with a separate prior for each relationship type (lane opponent, jungle interactions, bot/support duo, other enemies, other allies), so small samples shrink a lot and large samples barely move. The prior is centred on 0, or, with "Borrow strength from broader data" on (the default), on a broader dataset's estimate where one exists (see "Shrunk Δ"). The shrunk Δs are summed, the uncertainty is widened because the matchups share the same games and aren't fully independent (correlation correction), and P(true sum &gt; 0) is reported.</p>
            ${SCALE}
            <p class="pp-muted">PP says how <i>sure</i> we are, not how <i>big</i> the edge is. Read it next to Total Δ: a large Total Δ with a modest PP rests on few games. A pairing under Min Games counts at its prior (0, or the broader estimate) with its full uncertainty, so with nothing known PP reads 50%. On a thin dataset (under 1M games, e.g. early in a patch) the spread of true Δs is taken from a bigger dataset of the same rank, because estimating it from mostly-noise data is unreliable. PP in the Builds view is a different quantity (see "PP (builds)").</p>
            <p><b>Does it hold up?</b> Checked on later games (October 2026, Platinum+ and Emerald+): pairings with PP of 90% or more, computed from the previous patches, were still about +1.1 points on average in the next patch (+1.1 to +1.2 predicted), and those under 50% about −0.5. How often the later result had the predicted sign matched what PP said, in every PP band. Synergies with allies kept about 85% of their predicted size, so read ally edges slightly more cautiously.</p>` },
        'shrunk-delta': { group: 'Draft', title: 'Shrunk Δ', html: `
            <p>The best estimate of this pick's <b>true</b> combined Δ. It is the sum of the matchup/synergy Δs after each one is pulled toward 0 according to how few games it rests on.</p>
            <p>A +6% Δ from 300 games is mostly noise and gets cut hard; a +2% Δ from 8,000 games barely changes. Priors differ by relationship type, so lane counters count for more and off-lane noise for less.</p>
            <p>Checked on the next patch's games: shrunk Δs kept about 95% of their size, raw Δs only about half. That is why the draft sorts by the shrunk numbers.</p>
            <p>With "Borrow strength from broader data" on, the pull is toward a broader dataset's estimate instead of 0 where one exists: the last 30 days for the current patch, and all/Platinum+/Emerald+ data for narrow rank brackets. That dataset has this one's games removed first, and how far the two can truly differ is measured from the data. It is used for pairings under Min Games too, and for pairings with no games here at all: exactly the ones a thin dataset lacks.</p>
            <p>A pairing with too few games (and no broader estimate) counts as 0 with its full uncertainty: the interval gets wider, not narrower, when data is missing.</p>
            <p class="pp-muted">Hover a value for its 95% credible interval and the raw Total Δ.</p>` },
        'base-wr': { group: 'Draft', title: 'Base WR (shrunk)', html: `
            <p>The champion's overall win rate in this role, <b>pulled toward the role average</b> in proportion to how few games it rests on. A 35% WR from 1,000 games is mostly noise and gets pulled up a lot; a 52% WR from 500,000 games barely moves.</p>
            <p><b>How:</b> empirical Bayes per role. The spread of true win rates between champions (about 1.5 pts) is estimated from the data, then each champion's WR is blended with the average using its game count. Off-role picks (Role Freq under 10%) have their own, lower average and wider spread (an off-role support averages about 47%), so they are pulled toward that instead of the main-role average. A pick with no game count gets that average.</p>
            <p class="pp-muted">A dimmed value with * means the shrunk WR is still uncertain (SD above 0.8 pts, roughly under 2,700 games). The Min Base WR % filter and sorting use this shrunk value. ▲/▼ next to it is a patch trend (see "Patch trend").</p>` },
        'p-best': { group: 'Draft', title: 'P(best): chance of being the best pick', html: `
            <p>How often this champion has the highest <b>Exp WR</b> (not Shrunk Δ) among the available candidates, when each candidate's true Exp WR is simulated from its estimate and uncertainty (2,000 draws, fixed seed so numbers don't flicker). Picked and banned champions, and champions you don't own (Live Tracking), are excluded; the filters (Role Freq, Min Base WR) define the candidate set. Values sum to 100%.</p>
            <p><span class="pbest-tie">≈</span> <b>Statistical tie:</b> when nobody reaches 50% and two or more candidates have at least 10%, those candidates are marked ≈ because the data can't separate them.</p>
            <p class="pp-muted">Candidates are simulated as independent. Their errors actually share the same ally/enemy matchups, so the true race is somewhat tighter than shown.</p>` },
        'delta': { group: 'Draft', title: 'Delta 2, Total Δ, Lane / Ally / Enemy Δ', html: `
            <p><b>Delta 2</b> (LoLalytics) answers: <i>how much does picking A into B change the result, purely because of how their kits interact?</i> It already adjusts for both champions' overall win rates and the rank's average.</p>
            <p><b>What +3.26 means:</b> given how strong A and B are right now, A should beat B X% of the time; A actually beats B X + 3.26% of the time.</p>
            <p><b>Total Δ</b> is the raw sum over every ally and enemy that meets Min Games: <b>Ally Δ</b> (your teammates) + <b>Enemy Δ</b> (every enemy, the lane opponent included). <b>Lane Δ</b> is the lane opponent's part of Enemy Δ. Shrunk Δ is the honest version of Total Δ.</p>` },
        'role-freq': { group: 'Draft', title: 'Role Freq', html: `<p>How often the champion is played in this role when it is picked at all. A champion at 3% Role Freq in Top is mostly played elsewhere; its numbers in Top rest on few games.</p>` },
        'you': { group: 'Draft', title: 'For you: Exp WR for you', html: `
            <p><b>For you</b> = the pick's Exp WR + how you do on that champion + an unfamiliarity estimate for champions you have hardly played. It answers "what should <i>I</i> lock in", where Exp WR answers "what is strong here". The "Best for you" card above the list (and in the mini window) ranks your pool by it.</p>
            <p><b>Unfamiliarity</b> (an estimate, the same for every champion, not measured from your account): about −4 points for a first game on a champion, fading with experience (−2 at ~5 games, −1 at ~10, ~0 from 20). Experience is your saved games on it, or your mastery points ÷ 800 if that is more. Your record is measured against the same curve (your early games on a champion are expected to go worse), so it is not counted twice.</p>
            <p><b>Your record</b> on the champion: how much better or worse than expected you do on it, in win-rate points, from your Summoner's Rift games: ranked solo/flex only once you have 20 of them, otherwise ranked and normals (never ARAM, Arena or co-op vs AI); the ones the League client shares, plus your Profile backfill when a Riot key is set. Hover a For you value for the dates used.</p>
            <p><b>How it's calculated:</b> each game is scored against the champion's shrunk base WR in the role you played, <b>on that game's patch</b> when a saved snapshot of that patch exists at the selected rank (otherwise the current data), so a later nerf or buff is not counted as your skill. Games in another role than the slot count half. Your overall level vs. the dataset's rank is removed, and the result is shrunk heavily toward 0 (prior SD 5%) according to how few games you have, so 3 games barely move it.</p>
            <p><b>±</b>: For you has a bar like Exp WR's. Most of its uncertainty is your record's (3–5 points at 5–100 games), so "Best for you" shows a pick outside your pool only when it is at least 90% likely to be better for you.</p>
            <p class="pp-muted">Only For you uses these: Exp WR, Shrunk Δ, PP and P(best) stay the population's numbers. Blank means your stats are not loaded (no client and nothing saved). The client only shares your recent games (roughly the last 20–100), so DravenGap saves them on every refresh and the history grows over time.</p>` },
        'blind-risk': { group: 'Draft', title: '⚠ Blind-pick risk', html: `
            <p>Shown only while your lane opponent is not picked yet. Over the champions usually played in that lane (each weighted by how often it is picked), the pick's lane effect is averaged (this expected lane effect is added to Exp WR), and the hardest likely counters are listed.</p>
            <p>⚠ appears when a counter with 3%+ of the lane's likely picks (about 5% pick rate in the tier list, which counts both teams) costs 3+ points (after the same sample-size adjustment as Shrunk Δ). "% of picks" in the list is that share among the likely opponents.</p>` },
        'patch-trend': { group: 'Draft', title: 'Patch trend ▲ / ▼', html: `<p>How the champion's win rate moved since the previous saved patch (same rank): this patch's own games against that patch's, each measured from its role's average, so a shift of the whole bracket (who plays on day 1) doesn't count as a move. In Adaptive it uses the current patch's own games too.</p>
            <p>▲ / ▼ appears only when the change is at least 0.75 points <b>and</b> clearly beyond noise. Patch movers test all listed champions at once, so their bar is stricter. The number shown is the change pulled toward 0 for small samples, so a thin early patch shows a small move rather than a large noisy one. It costs no extra downloads.</p>` },
        'verdict': { group: 'Draft', title: 'Draft verdict (Draft Analysis)', html: `
            <p>The chance the left team wins with the current picks, using the same model as Exp WR: every champion's base strength against its role's average plus half of every cross-team pairing and ally pair seen from each side, all sample-size adjusted, on the log-odds scale. An empty slot counts as an average champion, so a side with more picks so far gets no head start.</p>
            <p>The head-to-head lanes weigh the most because lane matchups vary the most. The ± counts that the two views of one pairing come from the same games (they are not two independent measurements) and that pairings with too few games are unknown. The draft is <b>even</b> while neither side's draft is better with at least 75% odds ("chance left's draft is better" between 25% and 75%).</p>` },
        'tier': { group: 'Draft', title: 'Tier list tiers', html: `
            <p>A champion's tier is its <b>shrunk</b> win rate (small samples pulled toward the role average) against the average of its role, weighted by games: <b>S+</b> +2.5 points or more, <b>S</b> +1.5, <b>A</b> +0.5, <b>B</b> within ±0.5, <b>C</b> down to −1.5, <b>D</b> below.</p>
            <p>Tiers are 1 point wide, about as wide as the uncertainty of a mid-sample champion, so a tier is not always sure. Hover a tier for the chance it is the right one and the range of tiers it could be. <b>~</b> marks a tier that is less than 50% sure, or a row with too few games to tell (also marked <b>*</b>).</p>
            <p>Niche picks (played in that role in under 10% of the champion's games, or picked in under 0.5% of games) are hidden unless you ask for them. ▲/▼ is a real change since the previous saved patch (see "Patch trend"). In Adaptive and combined periods, Games are effective games: what the pooled patches are worth today.</p>
            <p class="pp-muted">The tier list follows the Time Period and Rank selectors, like the draft.</p>` },
        'game-plan': { group: 'Draft', title: 'Game plan', html: `
            <p>The brief for your pick once champion select has it: your Exp WR in this draft (green when above your role's average win rate, ± is 1 SD), the lane matchup against your opponent (adjusted Δ, PP, games), the draft verdict (labelled "so far" until both teams are full, because an empty slot counts as an average pick), how you do on the champion (your offset against your other champions, from your client history of Summoner's Rift queues; and your Profile record, which covers all modes and seasons, plus your record against this opponent), the best items against your opponent when that matchup's builds are loaded, counters to watch while the opponent is unknown, and composition warnings.</p>` },
        'ban-value': { group: 'Draft', title: 'Ban value (Bans tab)', html: `<p>Expected wins the enemy gains per 100 games if a champion is left open: the chance they pick it (its pick rate in a lane ÷ 2, because pick rate counts both teams) × its edge over what they would play instead (the pick-rate-weighted Exp WR of the other champions in that lane, against your current picks), summed over the enemy's open lanes. A rough guide: it assumes the enemy picks each champion as often as usual.</p><p><b>vs your picks</b> is its adjusted matchups against your champions; <b>with their picks</b> its synergy with the enemy's own.</p>` },
        'duo': { group: 'Draft', title: 'Duo synergy', html: `
            <p>Pairs for you and your duo partner, ranked by the <b>pair edge</b>: (your Exp WR − your role's average win rate) + (your partner's Exp WR − theirs) + their adjusted synergy Δ, in this draft (the picks already made count, so it is not the base win rates). The role average is about 51.7% in Emerald+, not 50%. Synergy uses the same sample-size shrinkage as Shrunk Δ, with the duo prior for exactly Bot + Support and the ally prior for every other pair. It is the mean of the two directions (A with B, B with A), or the one direction there is; ± is 1 SD, and the two directions count as mostly the same games, so it is not halved.</p>
            <p>Role Freq applies to your pool and your partner's pool too. Once one of you has locked in, that champion is the only one listed for that side.</p>
            <p>PP is the chance the pair's synergy is truly positive, on the usual scale. "Together" is your record with the partner from the games saved in Profile.</p>
            ${SCALE}` },
        'adaptive': { group: 'Draft', title: 'Adaptive time period', html: `
            <p>A Time Period that uses more games without going stale. <b>Matchups and synergies</b> pool every saved patch of the season (up to 10), because they barely move between patches; a champion <b>rework</b> cuts its older patches off.</p>
            <p><b>Champion win rates</b> use the current patch and up to 4 older ones. An older patch counts less the further the meta has drifted since, and two older patches share part of that drift, so they are not counted as independent. Buffs and nerfs from Riot's patch notes are corrected for (a typical buff is worth about +0.7 points, a nerf about −0.9); champions named in the notes' Items section count as adjusted. A sudden move the notes don't explain gives the older patches less weight, the more the bigger it is. The result is never less accurate than the current patch alone.</p>
            <p>Games are <b>effective games</b>: what the pooled patches are worth today, not games played. The data chip shows the games of all pooled patches.</p>
            <p><b>Builds</b> pool up to 3 patches of the same season (never across a season start), cutting off older patches at a champion rework. On per-patch builds, older patches are weighted down slightly by patch drift so the current patch leads once it has games, and items or runes changed in Riot's patch notes use only patches since the change. With Coachless premium, the window is pooled by Coachless in one request.</p>
            <p>Checked by predicting each patch from the ones before it: about as accurate as the current patch alone for champion win rates, and half the error for matchups and synergies. The why panel of a recommendation lists the patches and corrections used.</p>` },
        'patch-notes': { group: 'Draft', title: 'Patch-note marks ▲ ▼', html: `
            <p>From Riot's notes for the current patch: <span class="delta-pos">▲</span> buffed, <span class="delta-neg">▼</span> nerfed, blue = adjusted (both ways, or unclear). Hover a mark for the changes. They say what Riot changed, not how it played out; the patch trend ▲ / ▼ next to the win rate shows that.</p>` },
        'pair-edge': { group: 'Premades', title: 'Pair edge, combo value, best third', html: `
            <p><b>Pair edge</b>: (Exp WR of A − A's role average) + (Exp WR of B − B's role average) + their synergy, in win-rate points, on an empty board. The role average (about 51.7% in Emerald+) is what an average pick wins, so an average pair has an edge of 0. Synergy is the mean of the two directions (A with B, B with A), or the one direction there is; sample-size adjusted like Shrunk Δ. "About 53% with an average rest of team" is 50% + the edge.</p>
            <p><b>Combo value</b> (stack planner): the same for 3-5 players: every champion's strength over its role's average plus the synergy of <b>every two</b> of them. <b>Best for this stack</b> rates a player's champion by the best combo it is part of. Role Freq applies to the pools.</p>
            <p><b>Beating / missing the stats</b>: your record in every pair you played 3+ times against 50% + its edge; marked only when the gap is clearly beyond the noise of that many games, allowing for the number of pairs listed.</p>
            <p><b>Best third</b>: champions in the other roles ranked by their own strength over their role's average plus their synergy with both champions of the pair, the way the stack planner ranks a trio.</p>` },
        'length-wr': { group: 'Builds', title: 'Win rate by game length and its 95% range', html: `
            <p>The win rate of games that ended in each length bucket (under 15 minutes ... 40+). On a champion page it is LoLalytics for the selected Time Period and Rank (periods of several patches, and Adaptive, add up each patch's games); on your Profile it is your own saved games this season.</p>
            <p>The <b>95% range</b> (the whisker on a bar, or the small bar on your Profile) is where the true win rate at that length most likely is, given how many games the bucket has (Wilson interval). Champion buckets in the middle (20 to 35 minutes) hold tens of thousands of games, so their range is about ±1 point or less; the shortest and longest buckets hold far fewer, so their range is ±2 to 4 points; your own buckets hold a handful, so a 3-1 record is anywhere from about 30% to 95%.</p>
            <p>The sentence under the champion bars ("wins more of its long games than its short ones") appears only when long and short games differ by at least 1.5 points <b>and</b> by more than the noise of that difference (the same two-sided test as everywhere else). Game length follows the outcome, so it describes the record; it does not say that time makes the champion stronger.</p>` },
        'wpa': { group: 'Builds', title: 'WPA: win probability added', html: `
            <p>How much the team's win chance moved, in percentage points, from the purchase to the end of the game (for runes, spells and starters: from the start of the game). It equals the win rate minus the win chance at purchase (Pre-Buy WP). Coachless estimates the win chance at every moment of a game with a model trained on ranked games.</p>
            <p><b>Why not just win rate?</b> Win rate hides when the item gets bought. Heartsteel has the best win rate (54.2%) but is mostly bought by players who are already ahead (Pre-Buy WP 53.7%), so it gets credit it didn't earn. Titanic Hydra has the highest WPA (+1.46) because the win chance rose most while it was held.</p>
            <p class="pp-muted">Data: Coachless (coachless.gg) by xPetu, Emerald+ only, used with permission. Coachless WPA is its own model; it is not mixed with the draft deltas.</p>` },
        'pp-builds': { group: 'Builds', title: 'PP (builds): chance it really helps', html: `
            <p>The probability that a row's <b>true</b> WPA is above zero, i.e. that buying (or taking) it really raises your win chance and the WPA isn't just luck from a small sample.</p>
            <p>Each WPA is a noisy average: its uncertainty comes from the number of buys and the win chance at purchase. The WPA is pulled toward the typical WPA of rows with a similar pick rate in the same table (under 2%, 2–10%, 10%+; rare choices tend to be worse and to vary more, estimated from the table itself, with fixed fallbacks when a table is too small), the more so the fewer buys it rests on. Runes are pulled toward the average of their row. PP is the chance the result is above 0.</p>
            <p><b>Starters, spells, keystones and runes</b> are chosen before the game starts, and the baseline is the champion's own expected win rate: PP is the chance the choice beats this champion's average choice. A choice almost everyone takes (90%+ of games) sits near 50% whatever its merit, so its PP is not shown.</p>
            <p><b>Several patches pooled</b> (Adaptive, Last N patches, a patch range, or 30 days): a row's true WPA also moves between patches (item and champion changes), and what you act on is the <b>current patch</b>. DravenGap measures how much the row's WPA differs from patch to patch (a random-effects estimate, tau<sub>b</sub>²) and adds the error of the pooled mean against the current patch: variance = sampling noise / buys + tau<sub>b</sub>² × (1 − 2w<sub>c</sub> + Σw²), with w the share of buys per patch and w<sub>c</sub> the current patch's. More patches therefore never make a row look surer than that. Rows that agree across patches are unchanged. A single patch has no such term.</p>
            ${SCALE}` },
        'pre-buy': { group: 'Builds', title: 'Pre-Buy WP, Buys, Pick Rate', html: `
            <p><b>Pre-Buy WP</b>: the team's win chance at the moment the item was bought. High values mean it is bought when already ahead.</p>
            <p><b>Buys</b>: purchases (games for runes and spells). Rows under 1,000 are dimmed. <b>Pick Rate</b>: item rows are the share of all purchases in that table (rows add up to about 100%); rune and spell rows are the share of games; secondary-tree runes are the share of that tree's games (not of their row). Rows under 1% are dimmed.</p>` },
        'coaching': { group: 'Builds', title: 'Your build vs the data', html: `
            <p>Compares the items you finish with in your own games on a champion (from the games saved in Profile) with the Coachless WPA tables for the same champion and role.</p>
            <p>An item is compared with others <b>bought at the same point of the game</b>: the slot (1st, 2nd, 3rd, 4th+) where you usually buy it, because WPA depends on when an item is bought.</p>
            <p>A suggestion is shown only with strong evidence: the alternative must have enough buys in that slot and be <b>at least 90% likely to be better than your item by 0.5 points or more</b> (both items' uncertainty counts). Otherwise the card says your build is in line with the data.</p>` },
        'dd-score': { group: 'Profile', title: 'DD Score, MVP and ACE', html: `
            <p>An op.gg-style 0–10 performance score computed by DravenGap for all 10 players of a game (op.gg's exact formula isn't public).</p>
            <p>Eleven parts: KDA, kill participation, damage to champions, damage taken + mitigated, gold and objective damage (turrets are inside it, counted once), each compared with <b>what this champion usually does of the whole game</b> in this position (learned from Master+ games and the games saved on this PC; without that data, the same position in both teams; the lobby when positions are unknown, e.g. ARAM); CS, vision, healing / shielding of teammates and crowd control per minute against what the champion usually gets; and deaths. They are weighted by role (carries: damage, gold, CS; junglers: kills and objectives; supports: kill participation, KDA, vision, healing / shielding, crowd control, tanking), a win adds a little, and the result is standardised within the game.</p>
            <p>A deathless KDA counts above typical only as far as the player was in the fights (kill participation and damage). Healing and crowd control count as far as the champion's kit has them, so a Pyke is not marked down for not healing.</p>
            <p>A role balance (one per queue: solo, flex, Ranked 5s, normals) gives every position the same average place in the game (5.5 of 10), so a support is judged against supports, not against the whole lobby.</p>
            <p>The best player of a game lands near 9.5, the worst near 2.5, a typical one around 5–6 (like op.gg's OP Score by place). <b>MVP</b> is the best player on the winning team, <b>ACE</b> the best on the losing team. Remakes and non-5v5 modes get no score.</p>` },
        'tags': { group: 'Profile', title: 'Live game tags', html: `
            <p><b>Recent: W W W / L L L</b> (neutral, grey-blue): 3+ wins (losses) in a row in the player's most recent games, or Riot's win-streak flag. Runs like this are ordinary luck, so it is shown as a fact, not a verdict. <b>Veteran</b>: 100+ ranked solo games this season.</p>
            <p><b>First time</b>: no ranked games and no mastery on the champion. <b>New to champ</b>: at most 1 ranked game on it this season (op.gg) or under 10,000 mastery, unless they have 50,000+ mastery.</p>
            <p><b>One-trick</b>: 60%+ of 15+ ranked games this season on this champion (10+ games on it). <b>Autofill</b>: Smite but mostly another role (50%+ of games there, under 15% jungle), or a jungle main without Smite.</p>
            <p><b>Smurf?</b>: a win record that luck alone would produce less than 1 time in 100 (a one-sided binomial test against 50%: 13+ wins of 15, 16+ of 20, 22+ of 30), over 15–60 ranked games at 65%+, or level 40 or lower with 55%+ over 10+ games. <b>Duo / Premade</b>: seen together in the client lobby, a shared recent match, or two shared cached matches.</p>` },
        'review': { group: 'Profile', title: 'Review: map and replay', html: `
            <p><b>Lane at 10 / 15 / 20</b>: your gold, CS and XP minus your lane opponent's. <b>What moved the game</b>: the three-minute stretches where your team's gold lead changed most.</p>
            <p><b>Map</b>: ✕ your deaths, ● your kills, small dots assists. Hover a mark for the time and who; click it (replay available) to watch from 15 seconds before.</p>
            <p><b>Replay</b>: opened through the League client, which keeps replays of the current patch only. Jumping to a moment uses the game's local Replay API, turned on once with <b>Turn on replay control</b>.</p>` },
        'ins-tiles': { group: 'Profile', title: 'Insights: tiles and tables', html: `
            <p>Insights reads this season's games cached on this PC. It opens on <b>Summoner's Rift</b> (every PvP queue on the Rift); Co-op vs AI (queues 800–899), Arena and the other non-5v5 modes are never in "All".</p>
            <p><b>Per-minute numbers</b> (CS, gold, vision, damage, deaths per 10 minutes) use Summoner's Rift minutes, because ARAM has about twice the damage and 2.3 times the deaths per minute. <b>KDA</b> is (kills + assists) / max(deaths, 1), the same everywhere; a game without deaths is k + a, not "perfect".</p>
            <p><b>Win rate</b> turns green or red only with 10+ games and a 95% range (Wilson) clear of 50%. The post-game "vs your usual" compares with your other games of the same queue, never the game itself, and needs 5+ of them.</p>` },
        'ins-form': { group: 'Profile', title: 'Insights: form chart', html: `
            <p>One dot per game: its DD Score (blue win, red loss, ringed MVP / ACE). The line is the win rate over the last 10 games. "Recent run" counts the same results in a row; short runs are normal luck, so it is never coloured.</p>` },
        'ins-lane': { group: 'Profile', title: 'Insights: lane and strengths', html: `
            <p><b>Strengths and areas to improve</b> compares your stat with your lane opponent's in the same games. End-of-game gold, CS, damage, kill participation and deaths all follow the result, so the gap is measured <b>within your wins and within your losses</b> and the two are averaged equally.</p>
            <p>A stat is marked only if the gap is at least a fifth of its spread and clearly beyond luck: a t test at 95% that already allows for testing six stats at once. It needs 8 games with 3+ wins and 3+ losses. Without a real gap you see "level with your lane opponents".</p>
            <p><b>Lane vs your opponent</b> shows the end-of-game gold gap and your results against the champions you meet most.</p>` },
        'ins-habits': { group: 'Profile', title: 'Insights: habits', html: `
            <p>A <b>session</b> is a run of games with less than 60 minutes between them. "After a win / after a loss" pairs a game with the one before it in the same session. The tilt note appears only when you win less after a loss with a two-proportion test (|z| ≥ 2) and 10+ games in each group.</p>
            <p><b>Time of day</b> uses the clock of this PC (its time zone is shown), whoever's profile it is. Bars are grey under 10 games; colour needs a range clear of 50%, widened for the number of bars compared at once.</p>` },
        'ins-curve': { group: 'Profile', title: 'Insights: learning curve', html: `
            <p>Win rate by how many times you had already played the champion, counted among the saved games, oldest first. It is biased upward: you tend to keep the champions you win on and drop the ones you lose on, so later buckets look better partly by selection.</p>` },
        'ins-goals': { group: 'Profile', title: 'Insights: goals', html: `
            <p>CS / min, deaths / 10 min and vision / min for the role you pick, over Summoner's Rift games: today, the last 7 days and the season. The default target is a small step from your season average (type your own). The <b>Season</b> column is the reference, so it is never coloured; Today and 7 days are coloured only from 5 games.</p>` },
        'ins-draftcheck': { group: 'Profile', title: 'Insights: draft model check', html: `
            <p>Does the draft model's win chance predict your ranked games? Each game is scored with the saved dataset of its <b>own patch</b> at the Rank selected in the draft view. Games without one are left out, and so are ranked solo games inside that dataset's own window (they would grade themselves).</p>
            <p><b>Picked the winner</b>: share of games the favoured side won. <b>Skill vs coin flip</b>: 1 − Brier / 0.25, where Brier is the mean squared error of the probabilities and 0.25 is what always saying 50% scores. <b>Calibration slope</b>: a logistic fit of results on the log-odds; 1 means as sharp as reality. Every tile shows a 95% range and is grey when it includes 50% (or 0).</p>
            <p>Draft forecasts sit near 50%, so the true skill is tiny and the noise is not: roughly 1,000+ games are needed before a tile is clearly green or red.</p>` },
        'ins-lp': { group: 'Profile', title: 'Insights: LP history', html: `
            <p>Your LP before and after each ranked game, read from the League client. The chart converts tier, division and LP to one scale (400 per tier, 100 per division; Master and above are one band on LP alone). Dodges are marked; a win or loss with no recorded LP shows "?".</p>` },
        'aram': { group: 'ARAM Mayhem', title: 'ARAM Mayhem numbers', html: `
            <p><b>WR / tier / vs avg</b>: the champion's ARAM: Mayhem win rate and tier from arammayhem.com, and its difference from the average champion.</p>
            <p><b>Augments</b>: arammayhem.com no longer publishes augment win rates per champion. Augments are listed in its recommended order for the champion with how often each appeared (rows under 2% are dimmed), and the augment's <b>tier</b>: <em>A #18</em> = tier A, 18th among augments of its rarity; <b>Overall</b> = among all augments. When a win rate is published, it is shown with "vs champ", the difference from the champion's own Mayhem WR.</p>
            <p><b>Items</b> come only from LoLalytics <b>regular</b> ARAM (all ranks, 30 days), so their win rates are not comparable with Mayhem win rates.</p>
            <p><b>Reroll advice</b>: an average reroll is the mean Mayhem WR over all champions (a reroll is random); one rule for both moves: a swap or a reroll is suggested when it is worth 1+ point more than your champion (a swap is worth the bench champion's rate, so the bench is compared with the better of yours and an average reroll). The site publishes no game counts, so smaller gaps are noise.</p>
            <p><b>Order</b>: Recommended picks follow arammayhem.com's own rank (its tier and rank are its score, which does not always follow win rate); the win rate is shown beside it.</p>
            <p><b>Items, "vs"</b>: the difference from the average of that list (boots, or the Item 4, 5, 6 options), not from the champion's overall win rate; later slots only hold games that reached that stage.</p>` },
        'arena': { group: 'Arena', title: 'Arena numbers', html: `
            <p><b>Top-half rate</b>: how often the champion finished in the better half of the lobby (top 3 of 6 teams in today's 3-player format; top 4 of 8 in the older 2-player format). This is LoLalytics' "Win" for Arena. First place alone is much rarer.</p>
            <p><b>Top half / average place</b> (your Profile's Arena tab): the same idea for your own games. The "win" line is half the teams in that game, so 2v2 and 3v3 games count fairly.</p>
            <p><b>Augments and items</b>: top-half rate when taken, and how often. Later picks and items look better because only players who survive longer reach them, so each row is compared with its own group's average ("vs avg"): its rarity (and, for "Any pick", the rounds it is taken in), or its own item list. Small samples are pulled toward that average before sorting (half weight at 300 games, 90% at 2,700).</p>
            <p><b>Partners</b>: how a pair did together above what the two champions would do added up ("vs apart", LoLalytics' normalised synergy: together − (A + B − average)). The champion-select estimate is A + B − average + that synergy, with half weight at 300 games together.</p>
            <p><b>Pick</b>: LoLalytics' Arena pick value is picks per 1000 picks; it is shown as the share of lobbies the champion is in (×18/1000). The ban value is an index (bans per 1000 bans).</p>
            <p class="pp-muted">Source: lolalytics.com (Arena tier list and build pages), fetched when you open the view or a champion, cached for about 6 hours. Augment icons: CommunityDragon.</p>` },
        'sources': { group: 'Data', title: 'Data sources and freshness', html: `
            <p><b>LoLalytics</b> (draft: champion stats, matchups and synergies): the current patch and 30 days come from DravenGap's data bucket; past patches and 7/14-day windows are downloaded on this PC. Emerald+ refreshes itself automatically; other ranks download when you ask.</p>
            <p><b>Coachless</b> (Builds: WPA for items, runes and spells, Emerald+): fetched on demand per champion and role, never in bulk.</p>
            <p><b>arammayhem.com</b> (Mayhem tier list and augments) and <b>LoLalytics ARAM</b> (ARAM items): cached for about 6 hours. <b>LoLalytics Arena</b> (Arena tier list and builds): the same.</p>
            <p><b>Riot API</b> (Profile, live game; needs your key) and <b>op.gg</b> (past seasons, champion stats in live games): cached and rate-limited.</p>
            <p class="pp-muted">Every panel has a chip such as "Emerald+ · Patch 16.19 · 1.2M games · 2 h ago". Click it for the details and a refresh button.</p>` },
        'colours': { group: 'Data', title: 'Colours', html: `
            ${SCALE}
            <p>Green / red values (Δ, Exp WR, WPA) are above / below the neutral point: 0 for a Δ or WPA, and for a draft win rate the role's average at the selected rank (about 51.7% in Emerald+, not 50%: each rank's players beat their lower-ranked lobby mates). In Profile, blue and red rows are wins and losses.</p>` }
    };
    DD.glossary = G;
    DD.glossaryHtml = key => { const e = G[key]; return e ? `<h4>${e.title}</h4>${e.html}` : ''; };
    DD.ppClass = p => (p == null || !isFinite(p) ? '' : p >= 0.9 ? 'pp-high' : p >= 0.5 ? 'pp-mid' : 'pp-low');

    // ------------------------------------------------------------------------------------------------ shared statistics helpers
    // One way to write a probability, one rule for "is this difference real", one Wilson interval (maths audit 2026-11-05, X2/V5).
    //   DD.fmtPP(p)                   '<1%' / '37%' / '>99%' everywhere (never "0%" or "100%": the model is never certain)
    //   DD.normCdf(z), DD.normInv(p)  standard normal CDF and quantile
    //   DD.probAbove(mean, sd, ref)   P(true value > ref) for a normal estimate
    //   DD.evidence(diff, se, opts)   { real, dir, z, p, cls, word } — real only when |diff|/se clears the two-sided threshold for
    //                                 opts.level (default 0.95) after a Šidák correction for opts.nTests rows tested at once (default 1),
    //                                 and |diff| >= opts.minDiff. opts.df (small samples) uses a t threshold instead of z.
    //                                 cls 'delta-pos' / 'delta-neg' / '' for colouring; word 'clearly higher' / 'clearly lower' / 'within noise'.
    //   DD.wilson(w, n, z=1.96)       95% Wilson score interval [lo, hi] for w wins in n games
    DD.fmtPP = p => (p == null || !isFinite(p) ? '—' : p < 0.005 ? '<1%' : p > 0.995 ? '>99%' : Math.round(p * 100) + '%');
    const normCdf = z => { // Abramowitz & Stegun 7.1.26 (max error 1.5e-7)
        const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2);
        const poly = ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t;
        const erf = 1 - poly * Math.exp(-z * z / 2);
        return z >= 0 ? 0.5 * (1 + erf) : 0.5 * (1 - erf);
    };
    const normInv = p => { // Acklam's rational approximation (relative error < 1.2e-9)
        if (!(p > 0 && p < 1)) return p <= 0 ? -Infinity : Infinity;
        const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
        const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
        const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
        const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
        const lo = 0.02425, hi = 1 - lo;
        if (p < lo) { const q = Math.sqrt(-2 * Math.log(p)); return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
        if (p > hi) { const q = Math.sqrt(-2 * Math.log(1 - p)); return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
        const q = p - 0.5, r = q * q;
        return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
    };
    // t quantile via the Cornish-Fisher expansion of the normal quantile (good to ~1% for df >= 3)
    const tInv = (p, df) => { const z = normInv(p), z3 = z ** 3, z5 = z ** 5, z7 = z ** 7;
        return z + (z3 + z) / (4 * df) + (5 * z5 + 16 * z3 + 3 * z) / (96 * df * df) + (3 * z7 + 19 * z5 + 17 * z3 - 15 * z) / (384 * df ** 3); };
    DD.normCdf = normCdf;
    DD.normInv = normInv;
    DD.probAbove = (mean, sd, ref = 0) => (sd > 0 ? normCdf((mean - ref) / sd) : (mean > ref ? 1 : mean < ref ? 0 : 0.5));
    DD.evidence = (diff, se, opts = {}) => {
        const level = opts.level || 0.95, nTests = Math.max(1, opts.nTests || 1), minDiff = opts.minDiff || 0;
        const alpha = 1 - Math.pow(level, 1 / nTests);           // Šidák: family-wise level across nTests rows
        const crit = opts.df > 0 ? tInv(1 - alpha / 2, opts.df) : normInv(1 - alpha / 2);
        const z = se > 0 ? diff / se : (diff ? Infinity * Math.sign(diff) : 0);
        const real = isFinite(diff) && Math.abs(z) >= crit && Math.abs(diff) >= minDiff;
        const dir = real ? Math.sign(diff) : 0;
        return { real, dir, z, crit, p: se > 0 ? 2 * (1 - normCdf(Math.abs(z))) : (diff ? 0 : 1),
            cls: dir > 0 ? 'delta-pos' : dir < 0 ? 'delta-neg' : '', word: dir > 0 ? 'clearly higher' : dir < 0 ? 'clearly lower' : 'within noise' };
    };
    DD.wilson = (w, n, z = 1.96) => {
        if (!(n > 0)) return [0, 1];
        const p = w / n, dd = 1 + z * z / n, c = (p + z * z / (2 * n)) / dd, h = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / dd;
        return [Math.max(0, c - h), Math.min(1, c + h)];
    };
    DD.help = (key, extraClass) => {
        const e = G[key];
        return e ? `<button type="button" class="dg-help${extraClass ? ' ' + extraClass : ''}" data-term="${esc(key)}" title="What is this? (${esc(e.title)})" aria-label="Explain ${esc(e.title)}">?</button>` : '';
    };

    // ------------------------------------------------------------------------------------------------ popover
    const pop = document.createElement('div');
    pop.className = 'dg-pop';
    pop.setAttribute('role', 'dialog');
    pop.style.display = 'none';
    document.body.appendChild(pop);
    let popAnchor = null;
    function showPop(anchor, html) {
        popAnchor = anchor;
        pop.innerHTML = `<button type="button" class="dg-pop-x" aria-label="Close">&times;</button>${html}`;
        pop.style.display = 'block';
        const r = anchor.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight;
        let left = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), window.innerWidth - w - 8);
        let top = r.bottom + 6;
        if (top + h > window.innerHeight - 8) top = Math.max(8, r.top - h - 6);
        pop.style.left = left + 'px';
        pop.style.top = top + 'px';
    }
    function hidePop() { pop.style.display = 'none'; popAnchor = null; }
    DD.hidePopover = hidePop;

    // ------------------------------------------------------------------------------------------------ data-source chips
    const prov = new Map();   // id -> info (latest render wins)
    const fmtGames = n => n >= 1e6 ? (n / 1e6).toFixed(n >= 1e7 ? 0 : 1) + 'M' : n >= 1e4 ? Math.round(n / 1e3) + 'k' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : String(Math.round(n));
    function ago(ts) {
        if (!ts) return '';
        const s = (Date.now() - ts) / 1000;
        if (s < 60) return 'just now';
        if (s < 3600) return Math.round(s / 60) + ' min ago';
        if (s < 86400 * 2) return Math.round(s / 3600) + ' h ago';
        return Math.round(s / 86400) + ' d ago';
    }
    DD.ago = ago;
    DD.fmtGames = fmtGames;
    const toTs = v => (v == null ? null : typeof v === 'number' ? v : (t => (isNaN(t) ? null : t))(Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(v) || !/T/.test(v) ? v : v + 'Z')));
    DD.provChip = (id, info) => {
        if (!info) return '';
        prov.set(id, info);
        const when = toTs(info.updatedAt) || toTs(info.fetchedAt);
        const parts = [info.rank, info.period, info.games ? fmtGames(info.games) + ' games' : null, when ? ago(when) : null, info.short || info.source].filter(Boolean);
        const stale = info.stale ? ' stale' : '';
        return `<button type="button" class="dg-prov${stale}" data-prov="${esc(id)}" title="Where this data comes from (click for details)"><span class="dg-prov-dot"></span>${esc(parts.join(' · '))}</button>`;
    };
    function provHtml(info) {
        const rows = [];
        if (info.source) rows.push(['Source', info.url ? `<a href="${esc(info.url)}" target="_blank" rel="noopener">${esc(info.source)}</a>` : esc(info.source)]);
        if (info.rank) rows.push(['Rank', esc(info.rank)]);
        if (info.period) rows.push(['Period', esc(info.period)]);
        if (info.games) rows.push(['Games', Math.round(info.games).toLocaleString('en-US')]);
        for (const [k, v] of info.rows || []) rows.push([esc(k), esc(v)]);
        const up = toTs(info.updatedAt), fe = toTs(info.fetchedAt);
        if (up) rows.push(['Data from', `${new Date(up).toLocaleString()} (${ago(up)})`]);
        if (fe && fe !== up) rows.push(['Fetched', `${new Date(fe).toLocaleString()} (${ago(fe)})`]);
        return `<h4>${esc(info.title || 'Data source')}</h4><table class="dg-prov-t">${rows.map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`).join('')}</table>
            ${info.note ? `<p class="pp-muted">${esc(info.note)}</p>` : ''}
            <div class="dg-pop-actions">${info.onRefresh ? '<button type="button" data-prov-refresh>Refresh now</button>' : ''}<button type="button" data-gloss="sources">About the sources</button></div>
            <div class="dg-pop-msg"></div>`;
    }

    // ------------------------------------------------------------------------------------------------ glossary dialog
    const modal = document.createElement('div');
    modal.id = 'glossary-modal';
    modal.style.display = 'none';
    modal.innerHTML = `<div class="modal-content dg-gloss"><button class="modal-close-btn" aria-label="Close glossary">&times;</button>
        <h2>Glossary</h2><input type="search" class="dg-gloss-q" placeholder="Search terms…" aria-label="Search the glossary"><div class="dg-gloss-body"></div></div>`;
    document.body.appendChild(modal);
    const body = modal.querySelector('.dg-gloss-body'), q = modal.querySelector('.dg-gloss-q');
    function renderGloss() {
        const n = q.value.trim().toLowerCase();
        const groups = {};
        for (const [k, e] of Object.entries(G)) {
            if (n && !(e.title + ' ' + e.html.replace(/<[^>]+>/g, ' ')).toLowerCase().includes(n)) continue;
            (groups[e.group] = groups[e.group] || []).push([k, e]);
        }
        body.innerHTML = Object.entries(groups).map(([g, list]) => `<h3>${esc(g)}</h3>` + list.map(([k, e]) => `<details id="gloss-${k}" data-key="${k}"><summary>${e.title}</summary>${e.html}</details>`).join('')).join('') || '<p>No term matches.</p>';
    }
    DD.openGlossary = key => {
        hidePop();
        q.value = '';
        renderGloss();
        modal.style.display = 'flex';
        const d = key && body.querySelector(`#gloss-${CSS.escape(key)}`);
        if (d) { d.open = true; setTimeout(() => d.scrollIntoView({ block: 'start' }), 0); } else q.focus();
    };
    const closeGloss = () => { modal.style.display = 'none'; };
    q.addEventListener('input', renderGloss);
    modal.querySelector('.modal-close-btn').addEventListener('click', closeGloss);
    modal.addEventListener('click', e => { if (e.target === modal) closeGloss(); });

    // ------------------------------------------------------------------------------------------------ events
    // Capture phase: a "?" or a chip inside a sortable header / clickable row must not also sort or select.
    window.addEventListener('click', e => {
        const h = e.target.closest && e.target.closest('.dg-help');
        const c = !h && e.target.closest && e.target.closest('.dg-prov');
        if (!h && !c) return;
        e.stopPropagation(); e.preventDefault();
        const el = h || c;
        if (popAnchor === el && pop.style.display !== 'none') { hidePop(); return; }
        if (h) showPop(h, DD.glossaryHtml(h.dataset.term) + `<div class="dg-pop-actions"><button type="button" data-gloss="${esc(h.dataset.term)}">Open the glossary</button></div>`);
        else { const info = prov.get(c.dataset.prov); if (info) { showPop(c, provHtml(info)); pop.dataset.prov = c.dataset.prov; } }
    }, true);
    pop.addEventListener('click', async e => {
        if (e.target.closest('.dg-pop-x')) { hidePop(); return; }
        const g = e.target.closest('[data-gloss]');
        if (g) { DD.openGlossary(g.dataset.gloss); return; }
        const r = e.target.closest('[data-prov-refresh]');
        if (r) {
            const info = prov.get(pop.dataset.prov);
            const msg = pop.querySelector('.dg-pop-msg');
            if (!info || !info.onRefresh) return;
            r.disabled = true; msg.textContent = 'Refreshing…';
            try { const out = await info.onRefresh(); msg.textContent = (out && out.message) || 'Done.'; }
            catch (err) { msg.textContent = 'Could not refresh: ' + (err && err.message || err); }
            r.disabled = false;
        }
    });
    document.addEventListener('mousedown', e => { if (pop.style.display !== 'none' && !pop.contains(e.target) && !(popAnchor && popAnchor.contains(e.target))) hidePop(); });
    // An open popover (or the Glossary dialog) takes the Escape for itself: capture phase and stopImmediatePropagation, so a panel
    // under it that also closes on Escape (Premades details, other document listeners) stays open.
    document.addEventListener('keydown', e => {
        if (e.key !== 'Escape') return;
        if (pop.style.display !== 'none') { hidePop(); e.stopImmediatePropagation(); }
        else if (modal.style.display !== 'none') { closeGloss(); e.stopImmediatePropagation(); }
    }, true);
    window.addEventListener('resize', hidePop);
    DD.onView && DD.onView(hidePop);
})();
