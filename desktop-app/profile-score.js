// desktop-app/profile-score.js
// "DD Score": an op.gg-style 0-10 performance score computed per game for all 10 players (op.gg's exact formula is not public).
// Pure functions, no I/O. Loaded both in the main process (require: profile-compact.js scores every game) and in the window
// (<script>: window.DDScoreMath, the Profile's "why this score" breakdown), so both use exactly the same numbers.
//
// Per player, eleven components are each expressed relative to a norm (value / norm, so a typical player is ~1.0). The six lobby-relative
// parts (kda, kp, dmg, tank, gold, obj) use the mean of the SAME POSITION in both teams as the norm (maths audit P1: dividing by the lobby
// mean made supports score ~4.96 and junglers ~5.98 on average); without positions (ARAM, unknown roles) the lobby mean is the norm:
//   kda   (k + 0.8a + 2) / (d + 2)             kp    (k + a) / team kills           dmg   damage to champions
//   tank  damage taken + self-mitigated         gold  gold earned                    obj   damage to objectives (turrets are already inside it, P2)
//   cs    cs/min vs a role expectation          vis   vision score/min vs role expectation      surv  2 - deaths / mean deaths
//   help  healing + shielding on teammates /min vs role expectation    cc  seconds of crowd control on enemies /min vs role expectation
//         (2026-12-12, mostly supports; per minute like cs and vision: how much a champion heals depends on its kit and items, not on
//         how much the rest of the game did, so "its share of the game" misjudged them)
// Components are capped (2.5; KDA 1.6, survival 1.5, cs/vis 1.6/2.2) and combined with ROLE-AWARE weights (each row sums to 1, see W):
// carries weight damage/gold/cs, junglers kills+objectives, supports KP/KDA/tank/vision/help/cc, tops tank+objective damage.
// With a champion model, every lobby part is measured against "what this champion normally does in a game like this" (2026-12-12,
// WHOLE_GAME_PARTS: the game's level × the position's usual share × the champion's factor), not against the lane opponent.
// KDA and survival above typical count in proportion to the player's involvement (INVOLVE_PARTS): a deathless game away from the
// fights is not a great game.
// A win adds +0.07 to the combined value R. R is standardised inside the game (z = (R - mean) / sd) and mapped to
// score = 5.4 + SPREAD_UP z above the game's mean, 5.4 + SPREAD z below it (2026-12-12), clamped to [0, 10] -> the best player of a
// game lands near 9.5, a typical one ~5-6, the worst ~2-3 (op.gg's OP Score by place: 9.5 for 1st down to 2.5 for 10th).
// Rank 1-10 by score; badge: MVP = best on the winning team, ACE = best on the losing team, others get their game rank.
// Remakes (< 300 s or early surrender) and non 5v5 modes (Arena...) get no score.
(function () {
'use strict';

const W = {
    //            kda   kp    dmg   tank  gold  cs    vis   obj   surv  help  cc
    TOP:      [0.18, 0.10, 0.16, 0.10, 0.12, 0.08, 0.05, 0.12, 0.06, 0.00, 0.03],
    JUNGLE:   [0.17, 0.16, 0.14, 0.07, 0.10, 0.04, 0.08, 0.16, 0.05, 0.00, 0.03],
    MIDDLE:   [0.19, 0.12, 0.22, 0.04, 0.14, 0.08, 0.05, 0.08, 0.06, 0.00, 0.02],
    BOTTOM:   [0.20, 0.10, 0.24, 0.00, 0.14, 0.10, 0.04, 0.09, 0.09, 0.00, 0.00],   // damage absorbed is not an ADC's job: its 3% went to deaths (2026-12-05)
    // supports (2026-12-11, checked against op.gg's OP Score): vision 24% -> 12% and objective damage 6% -> 4%; kill participation
    // 20% -> 28%, KDA 18% -> 20%, damage 6% -> 8%, deaths 10% -> 12%. A support who is in every fight was rated below op.gg's
    // 2nd-3rd place in 6 of 7 games, held back by vision. 2026-12-12: healing / shielding of teammates 8% and crowd control 6%
    // (an enchanter's and an engager's main job had no weight), taken from the other parts.
    UTILITY:  [0.18, 0.24, 0.08, 0.10, 0.03, 0.00, 0.10, 0.03, 0.10, 0.08, 0.06],
    ANY:      [0.24, 0.14, 0.24, 0.10, 0.12, 0.00, 0.00, 0.08, 0.08, 0.00, 0.00] // ARAM and other modes without lanes
};
const PARTS = ['kda', 'kp', 'dmg', 'tank', 'gold', 'cs', 'vis', 'obj', 'surv', 'help', 'cc'];   // the order of W's columns
const NP = PARTS.length;
// KDA 1.6 (2.5 until 2026-12-05, 2.0 until 2026-12-12) and survival 1.5 (was 2): a deathless game counted twice, KDA and deaths
const CAPS = [1.6, 2.5, 2.5, 2.5, 2.5, 1.6, 2.2, 2.5, 1.5, 2.5, 2.5];
// help and cc (the "kit parts") count in proportion to the square of how much the champion normally does of them (its factor, at
// most 1): a Leona's healing or a Soraka's crowd control is noise (a Locket bought or not), not a measure of the game, and a Pyke
// (who never heals) is not marked down for it. profile-baselines.js also shrinks their champion factors toward the champion's own
// games rather than its Data Dragon class ("Support" holds both Soraka and Pyke).
const KIT_PARTS = [9, 10];
// KDA and survival above typical (part > 1) are multiplied by the player's involvement: the lower of the kill participation and
// damage parts, at most 1. With the smoothed KDA (+2 on both sides: 0 deaths no longer multiplies the takedowns) and its 1.6 cap,
// a Nasus 2/0/6 with average damage went from 9.2 to 8.4 (op.gg: 5.1, 5th); on 28 op.gg games correlation 0.82 -> 0.85 (2026-12-12).
const INVOLVE_PARTS = [0, 8];
const CS_EXP = { TOP: 6.5, JUNGLE: 5.0, MIDDLE: 7.0, BOTTOM: 7.5, UTILITY: 1.2 };   // expected cs/min by role
const VIS_EXP = { TOP: 0.7, JUNGLE: 1.0, MIDDLE: 0.8, BOTTOM: 0.8, UTILITY: 2.2 };  // expected vision score/min by role
// expected healing + shielding on teammates /min and crowd control seconds /min by role (1,720 saved Riot games, 2026-12-12)
const HELP_EXP = { TOP: 7, JUNGLE: 9.5, MIDDLE: 7.5, BOTTOM: 5.5, UTILITY: 220 };
const CC_EXP = { TOP: 0.9, JUNGLE: 0.9, MIDDLE: 0.75, BOTTOM: 0.55, UTILITY: 1.35 };
// Per-role calibration of R (offset, scale), applied to the weighted sum BEFORE the 10-player z-score: R' = 1 + offset + scale * (R - 1) (a typical R is about 1, so the scale hardly moves the level).
// Same-position normalisation removes most of the role bias but leaves a role's R at another level and spread (a support's R is compressed:
// supports rarely lead any damage / gold part), so the best support almost never topped the game. Two constants per role, fitted once on
// 297 EUW Master+ ranked games so every position averages 5.4 and holds about 20% of the MVP/ACE badges (maths audit P1).
// Refitted 2026-12-12 for SCORE_VERSION 5 on 2,000 EUW Master+ ranked solo games (with the solo QUEUE_CAL): every position averages place
// 5.46-5.51 (with the old constants supports averaged 6.09 under the new rules). Was TOP [-0.014, 0.685], JUNGLE [-0.012, 1.117],
// BOTTOM [0.011, 0.968], UTILITY [-0.067, 1.405].
// Used only without a usable champion model (fewer than 150 saved games); the model fits its own calibration.
const ROLE_CAL = { TOP: [-0.02, 0.962], JUNGLE: [0.006, 0.966], MIDDLE: [0, 1], BOTTOM: [-0.002, 0.847], UTILITY: [-0.001, 1.273] };   // [offset, scale]; MIDDLE is the anchor
// SPREAD maps a z of R to score points below the game's mean, SPREAD_UP above it (2026-12-12): the best player of a game reached about
// 9.0 where op.gg's OP Score gives the 1st place 9.5 on average (47 op.gg games: 9.5, 8.1, 6.4, 6.1, 5.4, 4.4, 4.6, 4.0, 2.5, 2.6 by
// place), while the worst sat lower than op.gg's. A different slope on each side keeps every player's place in the game.
// Chosen 2026-12-12; on 2,857 games (saved on this PC + the squad's ranked games, with the Master+ seed) DD Score's average by place is
// 9.5, 8.3, 7.3, 6.4, 5.6, 4.9, 4.3, 3.7, 3.1, 2.3 (was 9.2 ... 2.0); the average score is 5.55 (was 5.39); every player keeps their place.
const BASE = 5.4, SPREAD = 2.1, SPREAD_UP = 2.5, WIN_BONUS = 0.07;
const slopeOf = z => (z > 0 ? SPREAD_UP : SPREAD);
// Role balance per queue (2026-12-12). The role calibration above (or the model's) is one balance for every queue, but the roles do not
// come out even in each: on 1,100 Ranked 5s games from the Riot API, supports averaged place 5.7 (score 5.25), while in ranked solo
// they were a little above the other roles (5.57). An extra offset per queue group and position, added to the calibration's offset,
// so that every position's average place is 5.5 in each queue. Fitted with tools/dd-score/fit-queue-balance.js on the games listed
// there (the model built the app's way); other queues (Clash, Spellbook, unknown) get none. A shift common to all ten players
// changes nothing (scores are z-scored in the game), so each group's offsets sum to 0.
const QUEUE_GROUP = { 420: 'solo', 440: 'flex', 710: 'r5', 400: 'normal', 430: 'normal', 480: 'normal', 490: 'normal' };
// Fitted 2026-12-12 for SCORE_VERSION 5 (seed v3) on 2,857 games: 828 solo, 329 flex, 1,096 Ranked 5s (Riot API), 604 normals.
const QUEUE_CAL = {
    solo: { TOP: 0.0082, JUNGLE: -0.0161, MIDDLE: 0.0068, BOTTOM: 0.0117, UTILITY: -0.0106 },
    flex: { TOP: -0.0063, JUNGLE: 0.0083, MIDDLE: 0.0006, BOTTOM: -0.0158, UTILITY: 0.0132 },
    r5: { TOP: -0.0097, JUNGLE: -0.0027, MIDDLE: -0.0071, BOTTOM: -0.0016, UTILITY: 0.0211 },
    normal: { TOP: 0.0128, JUNGLE: 0.0247, MIDDLE: 0.0007, BOTTOM: -0.0085, UTILITY: -0.0298 }
};
const queueAdj = (queue, role) => { const g = QUEUE_CAL[QUEUE_GROUP[queue]]; return (g && g[role]) || 0; };
// Version of the scoring rules: a saved champion model fitted under other rules is rebuilt (profile-score-model.js)
const SCORE_VERSION = 5;
// The lane comparison (2026-12-05). With a champion model, each of the two players of a position is first divided by their OWN
// champion's factor, so the norm is "what a typical player of the position did in this game": an off-meta opponent (a Sion Bot
// absorbing 250k) no longer sets the bar for a Zeri. When one of the two has no champion-level data (fewer than K_CHAMP games of
// that champion in that position) and the two, adjusted, are more than PAIR_MAX apart, the pair is not trusted for that part: both
// are compared with the whole game instead (the lobby's level, the position's usual share of it, and their champion factor).
const PAIR_MAX = 3;
const LOBBY_PARTS = [0, 1, 2, 3, 4, 7];   // kda, kp, dmg, tank, gold, obj: the parts measured against the game's players
// the parts a champion's kind decides most (a tank absorbs, a carry deals the damage): only these can be "too unusual
// to compare with". KDA, kill participation, gold and objective damage gaps of 3x are ordinary (stomps, supports) and always use the lane
const PAIR_PARTS = [2, 3];
// With a model, every lobby part is measured against the whole game (the game's level × the position's usual share × the champion's
// factor, learned the same way in profile-baselines.js), never the lane opponent alone: against one opponent, beating a 2/6/0 laner
// made a 3/3/5 top the 2nd best player, and a support whose opposite support was also in every fight got nothing for it.
// 2026-12-11: KDA and kill participation (op.gg's OP Score on 18 games: correlation 0.62 -> 0.72). 2026-12-12: all of them, so each
// champion is compared with what its own kind of champion does in such a game ("per champion type", tested on 1,765 games: gaps
// between champion types inside a position 0.45 -> 0.41, op.gg on 28 games 0.81 -> 0.84). The lane comparison below (PAIR_MAX)
// remains for a game where the model does not know every position's share.
const WHOLE_GAME_PARTS = LOBBY_PARTS;
// Summoner's Rift queues: role weights and the CS / vision expectations apply only there (profile-compact.js uses this list too)
const SR_QUEUES = [400, 420, 430, 440, 480, 490, 700, 710, 1400];   // 710: Ranked 5s
const ORD = ['', '1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th', '10th'];
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const mean = a => a.reduce((s, x) => s + x, 0) / (a.length || 1);

// Everything the score is made of, for the whole game: null when the game gets no score, else per player
// { role, raw[NP], norm[NP], parts[NP] (capped), weights[NP], sum (weighted), cal (after the role calibration), R (with the win bonus) },
// plus the game's mean and sd of R.
function compute(players, opts) {
    if (!players || players.length !== 10 || !opts || opts.remake || !(opts.dur >= 300)) return null;
    const teams = new Set(players.map(p => p.team));
    if (teams.size !== 2) return null;
    const mins = opts.dur / 60;
    const teamKills = {};
    for (const p of players) teamKills[p.team] = (teamKills[p.team] || 0) + (p.k || 0);
    const lanes = opts.sr !== false && players.filter(p => W[p.pos] && p.pos).length >= 8;
    // role groups: same position in both teams (2 players); a group with fewer than 2 players falls back on the lobby mean
    const groupOf = players.map(p => (lanes && W[p.pos] ? p.pos : ''));
    const sizeOf = {};
    for (const g of groupOf) sizeOf[g] = (sizeOf[g] || 0) + 1;
    // value / norm, and the norm itself (the mean of the player's role group, else of the lobby)
    const rel = vals => {
        const all = mean(vals), by = {};
        groupOf.forEach((g, i) => { (by[g] = by[g] || []).push(vals[i]); });
        const gm = {};
        for (const g in by) gm[g] = g && sizeOf[g] >= 2 ? mean(by[g]) : all;
        return { rel: vals.map((v, i) => (gm[groupOf[i]] > 0 ? v / gm[groupOf[i]] : 1)), norm: vals.map((v, i) => gm[groupOf[i]]) };
    };
    const rawKda = players.map(p => ((p.k || 0) + 0.8 * (p.a || 0) + 2) / ((p.d || 0) + 2));   // +2 (was +1, 2026-12-12): see INVOLVE_PARTS
    const rawKp = players.map(p => ((p.k || 0) + (p.a || 0)) / Math.max(1, teamKills[p.team]));
    const rawDmg = players.map(p => p.dmg || 0), rawTank = players.map(p => (p.taken || 0) + (p.mit || 0));
    const rawGold = players.map(p => p.gold || 0), rawObj = players.map(p => p.obj || 0);
    // help / cc: a game whose record lacks them (recorded from the client, older downloads) leaves both parts at 1 (typical) for everyone
    const hasSup = players.every(p => p.hs != null && p.cc != null);
    const kda = rel(rawKda), kp = rel(rawKp), dmg = rel(rawDmg), tank = rel(rawTank), gold = rel(rawGold), obj = rel(rawObj);
    const rawBy = [rawKda, rawKp, rawDmg, rawTank, rawGold, null, null, rawObj, null, null, null];
    // each player's value / the whole lobby's mean (what profile-baselines.js learns a position's usual share of the game from)
    const lobbyRel = rawBy.map(vals => { if (!vals) return null; const a = mean(vals); return vals.map(v => (a > 0 ? v / a : 1)); });
    const meanD = mean(players.map(p => p.d || 0));
    // champion-aware (profile-baselines.js): each ratio is divided by what this champion normally does in this position
    const model = opts.model && opts.model.usable ? opts.model : null;
    // the lane norms with every player's own champion taken out (see PAIR_MAX): laneNorm[k][i] = the position's typical value in this
    // game (before player i's own factor), alt[k][i] = null | 'lobby' (compared with the whole game) | 'none' (not compared)
    const facs = players.map((p, i) => (model && lanes && W[p.pos] ? factorFor(model, p.champId, p.pos) : null));
    const laneNorm = [], alt = [], vsOf = new Array(10).fill(null);
    if (model && lanes) {
        const fk = (i, k) => (facs[i] && facs[i].f[k] > 0 ? facs[i].f[k] : 1);
        const share = (i, k) => { const sh = model.share && model.share[players[i].pos]; return sh && sh[k] > 0 ? sh[k] : null; };
        for (const k of LOBBY_PARTS) {
            const vals = rawBy[k], adj = vals.map((v, i) => v / fk(i, k));
            const norm = new Array(10).fill(null), how = new Array(10).fill(null), bad = new Array(10).fill(false);
            // the whole game, when the model knows every lane player's usual share of it (else the lane, as before)
            const whole = WHOLE_GAME_PARTS.includes(k) && players.every((p, i) => !groupOf[i] || share(i, k));
            const groups = {};
            groupOf.forEach((g, i) => { (groups[g] = groups[g] || []).push(i); });
            for (const g in groups) {
                const ix = groups[g];
                if (!g || ix.length !== 2) { ix.forEach(i => { norm[i] = null; }); continue; }
                const [a, b] = ix;
                vsOf[a] = players[b].champId; vsOf[b] = players[a].champId;
                if (whole) { bad[a] = bad[b] = true; continue; }
                const thin = !(facs[a] && facs[a].level === 'champion') || !(facs[b] && facs[b].level === 'champion');
                const lo = Math.min(adj[a], adj[b]), hi = Math.max(adj[a], adj[b]);
                if (PAIR_PARTS.includes(k) && thin && hi > 0 && (lo <= 0 ? true : hi / lo > PAIR_MAX)) { bad[a] = bad[b] = true; continue; }
                norm[a] = norm[b] = (adj[a] + adj[b]) / 2;
            }
            // the whole game's level, from every trusted player: value / (their champion factor × their position's usual share)
            const lv = [];
            players.forEach((p, i) => { const sh = share(i, k); if ((!bad[i] || whole) && sh) lv.push(adj[i] / sh); });
            const L = lv.length >= 6 ? mean(lv) : null;
            players.forEach((p, i) => {
                if (!bad[i]) return;
                const sh = share(i, k);
                if (L != null && sh && L > 0) { norm[i] = L * sh; how[i] = whole ? 'game' : 'lobby'; } else { norm[i] = vals[i] / fk(i, k); how[i] = 'none'; }
            });
            laneNorm[k] = norm; alt[k] = how;
        }
    }
    const out = players.map((p, i) => {
        const role = lanes && W[p.pos] ? p.pos : 'ANY', w = W[role];
        const csMin = (p.cs || 0) / mins, visMin = (p.vis || 0) / mins, helpMin = (p.hs || 0) / mins, ccMin = (p.cc || 0) / mins;
        const raw = [rawKda[i], rawKp[i], rawDmg[i], rawTank[i], rawGold[i], csMin, visMin, rawObj[i], p.d || 0, helpMin, ccMin];
        // the ratio of each part to its comparison (uncapped): what the champion factors are learned from
        const ratios = [kda.rel[i], kp.rel[i], dmg.rel[i], tank.rel[i], gold.rel[i],
            role === 'ANY' ? 0 : csMin / CS_EXP[role], role === 'ANY' ? 0 : visMin / VIS_EXP[role], obj.rel[i], meanD > 0 ? (p.d || 0) / meanD : 1,
            role === 'ANY' ? 0 : hasSup ? helpMin / HELP_EXP[role] : 1, role === 'ANY' ? 0 : hasSup ? ccMin / CC_EXP[role] : 1];
        const fac = model && role !== 'ANY' ? facs[i] || factorFor(model, p.champId, role) : null;
        const f = fac ? fac.f : ONES;
        // what the player is compared with: the position / game / role expectation, times the champion's factor
        const base = [kda.norm[i], kp.norm[i], dmg.norm[i], tank.norm[i], gold.norm[i],
            role === 'ANY' ? null : CS_EXP[role], role === 'ANY' ? null : VIS_EXP[role], obj.norm[i], meanD,
            role === 'ANY' || !hasSup ? null : HELP_EXP[role], role === 'ANY' || !hasSup ? null : CC_EXP[role]];
        const altI = new Array(NP).fill(null);
        for (const k of LOBBY_PARTS) if (laneNorm[k] && laneNorm[k][i] != null) { base[k] = laneNorm[k][i]; altI[k] = alt[k][i]; }
        const norm = base.map((v, k) => (v == null ? null : v * f[k]));
        const adj = ratios.map((x, k) => {
            if (LOBBY_PARTS.includes(k) && laneNorm[k] && laneNorm[k][i] != null) return norm[k] > 0 ? raw[k] / norm[k] : 1;
            return f[k] > 0 ? x / f[k] : x;
        });
        const parts = [
            Math.min(CAPS[0], adj[0]), Math.min(2.5, adj[1]), Math.min(2.5, adj[2]), Math.min(2.5, adj[3]), Math.min(2.5, adj[4]),
            role === 'ANY' ? 0 : Math.min(1.6, adj[5]),
            role === 'ANY' ? 0 : Math.min(2.2, adj[6]),
            Math.min(2.5, adj[7]),
            meanD > 0 ? clamp(2 - adj[8], 0, CAPS[8]) : 1,
            role === 'ANY' ? 0 : !hasSup ? 1 : Math.min(CAPS[9], adj[9]), role === 'ANY' ? 0 : !hasSup ? 1 : Math.min(CAPS[10], adj[10])
        ];
        // (a factor missing, as in a model built with fewer parts, counts as 1)
        if (role !== 'ANY' && hasSup) for (const k of KIT_PARTS) if (fac) parts[k] = 1 + (parts[k] - 1) * (typeof f[k] === 'number' ? Math.min(1, Math.max(0, f[k])) : 1) ** 2;
        const involve = clamp(Math.min(parts[1], parts[2]), 0, 1);   // INVOLVE_PARTS: kill participation / damage against what is usual, at most 1
        for (const k of INVOLVE_PARTS) if (parts[k] > 1) parts[k] = 1 + (parts[k] - 1) * involve;
        let sum = 0;
        for (let k = 0; k < NP; k++) sum += w[k] * parts[k];
        const rc = role === 'ANY' ? null : (model && model.cal && model.cal[role]) || (model && model.cal === null ? [0, 1] : ROLE_CAL[role]);
        const qa = rc ? queueAdj(opts.queue, role) : 0;   // the queue's own role balance (QUEUE_CAL)
        const cal = rc ? 1 + rc[0] + qa + rc[1] * (sum - 1) : sum;
        return { role, raw, ratios, lobby: lobbyRel.map(r => (r ? r[i] : null)), norm, alt: altI, vs: vsOf[i], parts, weights: w, sum, cal, calUsed: rc, qa, fac, R: cal + (p.win ? WIN_BONUS : 0) };
    });
    const R = out.map(o => o.R);
    const m = mean(R), sd = Math.sqrt(mean(R.map(x => (x - m) ** 2))) || 1;
    return { players: out, mean: m, sd, lanes };
}

const ONES = new Array(NP).fill(1);
const MODEL_POS = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'];
// The champion factors of a model (profile-baselines.js buildModel) for a champion in a position:
// { f[NP], n (games of this champion there), cls, nCls, level: 'champion' (enough games) | 'class' | 'role' (no data) }
function factorFor(model, champId, pos) {
    const one = { f: ONES, n: 0, cls: null, nCls: 0, level: 'role' };
    if (!model || !model.usable || !MODEL_POS.includes(pos)) return one;
    const cls = (model.clsOf && model.clsOf[champId]) || null;
    const c = model.champ && model.champ[`${champId}|${pos}`], k = cls && model.cls && model.cls[`${cls}|${pos}`];
    if (c) return { f: c.f, n: c.n, cls, nCls: k ? k.n : 0, level: c.n >= model.K[0] ? 'champion' : k ? 'class' : 'role' };
    if (k) return { f: k.f, n: 0, cls, nCls: k.n, level: 'class' };
    return one;
}
// For profile-baselines.js: per player the role and the uncapped ratios (no champion factors), and the weighted sum with them.
// learn: what the champion factors are learned from, matching how compute() uses them: the lobby parts as value / the whole lobby's
// mean (WHOLE_GAME_PARTS), the others (cs, vision, deaths) as their ratio.
function rawParts(players, opts) {
    const c = compute(players, Object.assign({}, opts, { model: null }));
    return c && { lanes: c.lanes, players: c.players.map(o => ({ role: o.role, ratios: o.ratios, lobby: o.lobby,
        learn: o.ratios.map((x, k) => (WHOLE_GAME_PARTS.includes(k) && o.lobby[k] != null ? o.lobby[k] : x)) })) };
}
function weightedSum(players, opts, i) {
    const c = compute(players, opts);
    return c && c.players[i] && c.players[i].role !== 'ANY' ? c.players[i].sum : null;
}

// players: compact players ({k,d,a,cs,vis,dmg,taken,mit,gold,obj,tur,pos,team,win}); returns an array aligned with `players`
// of { score, rank, badge } or null (no score). opts: { dur (seconds), remake, sr, model?, queue? (queue id: the queue's role balance) }
// sr === false (not a Summoner's Rift queue: ARAM, URF, ...) turns the role weights and the CS / vision expectations off: such games
// are scored with the lane-less weights (ANY). Arena (16 players) and the other non-5v5 modes are never scored.
function ddScores(players, opts) {
    const c = compute(players, opts);
    if (!c) return (players || []).map(() => null);
    const R = c.players.map(o => o.R);
    const score = R.map(x => { const z = (x - c.mean) / c.sd; return Math.round(clamp(BASE + slopeOf(z) * z, 0, 10) * 10) / 10; });
    const order = players.map((_, i) => i).sort((x, y) => R[y] - R[x] || x - y);
    const rank = new Array(10);
    order.forEach((i, pos) => { rank[i] = pos + 1; });
    const best = {};
    for (const i of order) if (best[players[i].team] == null) best[players[i].team] = i;
    return players.map((p, i) => ({
        score: score[i], rank: rank[i], r: R[i],   // r: the combined value before the z-score (calibration and win bonus included)
        badge: best[p.team] === i ? (p.win ? 'MVP' : 'ACE') : ORD[rank[i]]
    }));
}

// Why player i got their score: the eleven parts with what they are measured against, and how many score points each one adds or
// takes away compared with a player who is exactly typical on it (part = 1). The effects are exact and add up:
//   score (before rounding and the 0-10 clamp) = typical + sum(effects) + win
// where typical = the score of a player of the same role who is typical on every part and lost, in this game (it depends on how
// spread out the game was: sd), effect_k = slope × scale × w_k × (part_k − 1) / sd, win = slope × 0.07 / sd for the winners, and
// slope = SPREAD_UP for a player above the game's mean, SPREAD below it (the player's own side: so the effects still add up).
// Returns null when the game has no score.
function ddScoreBreakdown(players, opts, i) {
    const c = compute(players, opts);
    if (!c || !c.players[i]) return null;
    const s = ddScores(players, opts)[i];
    const o = c.players[i], p = players[i];
    const [off, scale] = o.calUsed || [0, 1];
    const per = slopeOf(o.R - c.mean) / c.sd;
    const parts = PARTS.map((key, k) => ({
        key, raw: o.raw[k], norm: o.norm[k], alt: o.alt[k], part: o.parts[k], capped: o.parts[k] >= CAPS[k] - 1e-9 && key !== 'surv',
        weight: o.weights[k], effect: per * scale * o.weights[k] * (o.parts[k] - 1)
    }));
    const typical = BASE + per * (1 + off + (o.qa || 0) - c.mean);   // the queue's role balance (QUEUE_CAL) is part of the typical level
    const win = p.win ? per * WIN_BONUS : 0;
    return {
        role: o.role, lanes: c.lanes, parts, typical, win, unrounded: typical + parts.reduce((t, x) => t + x.effect, 0) + win,
        score: s.score, rank: s.rank, badge: s.badge, gameMean: c.mean, gameSd: c.sd, R: o.R, sum: o.sum, cal: o.cal, scale, off, qa: o.qa || 0,
        dur: opts.dur, vs: o.vs, fac: o.fac   // fac: champion factors used ({ level, n, cls, nCls }), null without a model
    };
}

const api = { SCORE_VERSION, PAIR_MAX, ddScores, ddScoreBreakdown, factorFor, rawParts, weightedSum, ROLE_CAL, QUEUE_CAL, QUEUE_GROUP, queueAdj, W, PARTS, NP, LOBBY_PARTS, KIT_PARTS, CS_EXP, VIS_EXP, HELP_EXP, CC_EXP, BASE, SPREAD, SPREAD_UP, WIN_BONUS, SR_QUEUES };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof window !== 'undefined') window.DDScoreMath = api;
})();
