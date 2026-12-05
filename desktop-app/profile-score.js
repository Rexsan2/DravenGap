// desktop-app/profile-score.js
// "DD Score": an op.gg-style 0-10 performance score computed per game for all 10 players (op.gg's exact formula is not public).
// Pure functions, no I/O. Loaded both in the main process (require: profile-compact.js scores every game) and in the window
// (<script>: window.DDScoreMath, the Profile's "why this score" breakdown), so both use exactly the same numbers.
//
// Per player, nine components are each expressed relative to a norm (value / norm, so a typical player is ~1.0). The six lobby-relative
// parts (kda, kp, dmg, tank, gold, obj) use the mean of the SAME POSITION in both teams as the norm (maths audit P1: dividing by the lobby
// mean made supports score ~4.96 and junglers ~5.98 on average); without positions (ARAM, unknown roles) the lobby mean is the norm:
//   kda   (k + 0.8a + 1) / (d + 1)             kp    (k + a) / team kills           dmg   damage to champions
//   tank  damage taken + self-mitigated         gold  gold earned                    obj   damage to objectives (turrets are already inside it, P2)
//   cs    cs/min vs a role expectation          vis   vision score/min vs role expectation      surv  2 - deaths / mean deaths
// Components are capped (2.5; cs/vis 1.6/2.2) and combined with ROLE-AWARE weights (each row sums to 1, see W below):
// carries weight damage/gold/cs, junglers kills+objectives, supports vision/KP/tank, tops tank+objective damage.
// A win adds +0.07 to the combined value R. R is standardised inside the game (z = (R - mean) / sd) and mapped to
// score = 5.4 + 2.3 z, clamped to [0, 10] -> the best player of a game lands near 9-10, a typical one ~5-6, the worst ~1-3.
// Rank 1-10 by score; badge: MVP = best on the winning team, ACE = best on the losing team, others get their game rank.
// Remakes (< 300 s or early surrender) and non 5v5 modes (Arena...) get no score.
(function () {
'use strict';

const W = {
    //            kda   kp    dmg   tank  gold  cs    vis   obj   surv
    TOP:      [0.18, 0.10, 0.16, 0.12, 0.12, 0.08, 0.05, 0.12, 0.07],
    JUNGLE:   [0.18, 0.16, 0.14, 0.08, 0.10, 0.04, 0.08, 0.16, 0.06],
    MIDDLE:   [0.20, 0.12, 0.22, 0.04, 0.14, 0.08, 0.05, 0.08, 0.07],
    BOTTOM:   [0.20, 0.10, 0.24, 0.00, 0.14, 0.10, 0.04, 0.09, 0.09],   // damage absorbed is not an ADC's job: its 3% went to deaths (2026-12-05)
    UTILITY:  [0.18, 0.20, 0.06, 0.12, 0.04, 0.00, 0.24, 0.06, 0.10],
    ANY:      [0.24, 0.14, 0.24, 0.10, 0.12, 0.00, 0.00, 0.08, 0.08] // ARAM and other modes without lanes
};
const PARTS = ['kda', 'kp', 'dmg', 'tank', 'gold', 'cs', 'vis', 'obj', 'surv'];   // the order of W's columns
const CAPS = [2.5, 2.5, 2.5, 2.5, 2.5, 1.6, 2.2, 2.5, 2];
const CS_EXP = { TOP: 6.5, JUNGLE: 5.0, MIDDLE: 7.0, BOTTOM: 7.5, UTILITY: 1.2 };   // expected cs/min by role
const VIS_EXP = { TOP: 0.7, JUNGLE: 1.0, MIDDLE: 0.8, BOTTOM: 0.8, UTILITY: 2.2 };  // expected vision score/min by role
// Per-role calibration of R (offset, scale), applied to the weighted sum BEFORE the 10-player z-score: R' = 1 + offset + scale * (R - 1) (a typical R is about 1, so the scale hardly moves the level).
// Same-position normalisation removes most of the role bias but leaves a role's R at another level and spread (a support's R is compressed:
// supports rarely lead any damage / gold part), so the best support almost never topped the game. Two constants per role, fitted once on
// 297 EUW Master+ ranked games so every position averages 5.4 and holds about 20% of the MVP/ACE badges (maths audit P1).
const ROLE_CAL = { TOP: [-0.014, 0.685], JUNGLE: [-0.012, 1.117], MIDDLE: [0, 1], BOTTOM: [0.011, 0.968], UTILITY: [-0.086, 1.43] };   // [offset, scale]; MIDDLE is the anchor
const BASE = 5.4, SPREAD = 2.3, WIN_BONUS = 0.07;
// Version of the scoring rules: a saved champion model fitted under other rules is rebuilt (profile-score-model.js)
const SCORE_VERSION = 2;
// The lane comparison (2026-12-05). With a champion model, each of the two players of a position is first divided by their OWN
// champion's factor, so the norm is "what a typical player of the position did in this game": an off-meta opponent (a Sion Bot
// absorbing 250k) no longer sets the bar for a Zeri. When one of the two has no champion-level data (fewer than K_CHAMP games of
// that champion in that position) and the two, adjusted, are more than PAIR_MAX apart, the pair is not trusted for that part: both
// are compared with the whole game instead (the lobby's level, the position's usual share of it, and their champion factor).
const PAIR_MAX = 3;
const LOBBY_PARTS = [0, 1, 2, 3, 4, 7];   // kda, kp, dmg, tank, gold, obj: the parts measured against the lane
// the parts a champion's kind decides most (a tank absorbs, a carry deals the damage): only these can be "too unusual
// to compare with". KDA, kill participation, gold and objective damage gaps of 3x are ordinary (stomps, supports) and always use the lane
const PAIR_PARTS = [2, 3];
// Summoner's Rift queues: role weights and the CS / vision expectations apply only there (profile-compact.js uses this list too)
const SR_QUEUES = [400, 420, 430, 440, 480, 490, 700, 1400];
const ORD = ['', '1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th', '10th'];
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const mean = a => a.reduce((s, x) => s + x, 0) / (a.length || 1);

// Everything the score is made of, for the whole game: null when the game gets no score, else per player
// { role, raw[9], norm[9], parts[9] (capped), weights[9], sum (weighted), cal (after the role calibration), R (with the win bonus) },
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
    const rawKda = players.map(p => ((p.k || 0) + 0.8 * (p.a || 0) + 1) / ((p.d || 0) + 1));
    const rawKp = players.map(p => ((p.k || 0) + (p.a || 0)) / Math.max(1, teamKills[p.team]));
    const rawDmg = players.map(p => p.dmg || 0), rawTank = players.map(p => (p.taken || 0) + (p.mit || 0));
    const rawGold = players.map(p => p.gold || 0), rawObj = players.map(p => p.obj || 0);
    const kda = rel(rawKda), kp = rel(rawKp), dmg = rel(rawDmg), tank = rel(rawTank), gold = rel(rawGold), obj = rel(rawObj);
    const rawBy = [rawKda, rawKp, rawDmg, rawTank, rawGold, null, null, rawObj, null];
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
            const groups = {};
            groupOf.forEach((g, i) => { (groups[g] = groups[g] || []).push(i); });
            for (const g in groups) {
                const ix = groups[g];
                if (!g || ix.length !== 2) { ix.forEach(i => { norm[i] = null; }); continue; }
                const [a, b] = ix;
                vsOf[a] = players[b].champId; vsOf[b] = players[a].champId;
                const thin = !(facs[a] && facs[a].level === 'champion') || !(facs[b] && facs[b].level === 'champion');
                const lo = Math.min(adj[a], adj[b]), hi = Math.max(adj[a], adj[b]);
                if (PAIR_PARTS.includes(k) && thin && hi > 0 && (lo <= 0 ? true : hi / lo > PAIR_MAX)) { bad[a] = bad[b] = true; continue; }
                norm[a] = norm[b] = (adj[a] + adj[b]) / 2;
            }
            // the whole game's level, from every trusted player: value / (their champion factor × their position's usual share)
            const lv = [];
            players.forEach((p, i) => { const sh = share(i, k); if (!bad[i] && sh) lv.push(adj[i] / sh); });
            const L = lv.length >= 6 ? mean(lv) : null;
            players.forEach((p, i) => {
                if (!bad[i]) return;
                const sh = share(i, k);
                if (L != null && sh && L > 0) { norm[i] = L * sh; how[i] = 'lobby'; } else { norm[i] = vals[i] / fk(i, k); how[i] = 'none'; }
            });
            laneNorm[k] = norm; alt[k] = how;
        }
    }
    const out = players.map((p, i) => {
        const role = lanes && W[p.pos] ? p.pos : 'ANY', w = W[role];
        const csMin = (p.cs || 0) / mins, visMin = (p.vis || 0) / mins;
        const raw = [rawKda[i], rawKp[i], rawDmg[i], rawTank[i], rawGold[i], csMin, visMin, rawObj[i], p.d || 0];
        // the ratio of each part to its comparison (uncapped): what the champion factors are learned from
        const ratios = [kda.rel[i], kp.rel[i], dmg.rel[i], tank.rel[i], gold.rel[i],
            role === 'ANY' ? 0 : csMin / CS_EXP[role], role === 'ANY' ? 0 : visMin / VIS_EXP[role], obj.rel[i], meanD > 0 ? (p.d || 0) / meanD : 1];
        const fac = model && role !== 'ANY' ? facs[i] || factorFor(model, p.champId, role) : null;
        const f = fac ? fac.f : ONES;
        // what the player is compared with: the position / game / role expectation, times the champion's factor
        const base = [kda.norm[i], kp.norm[i], dmg.norm[i], tank.norm[i], gold.norm[i],
            role === 'ANY' ? null : CS_EXP[role], role === 'ANY' ? null : VIS_EXP[role], obj.norm[i], meanD];
        const altI = new Array(9).fill(null);
        for (const k of LOBBY_PARTS) if (laneNorm[k] && laneNorm[k][i] != null) { base[k] = laneNorm[k][i]; altI[k] = alt[k][i]; }
        const norm = base.map((v, k) => (v == null ? null : v * f[k]));
        const adj = ratios.map((x, k) => {
            if (LOBBY_PARTS.includes(k) && laneNorm[k] && laneNorm[k][i] != null) return norm[k] > 0 ? raw[k] / norm[k] : 1;
            return f[k] > 0 ? x / f[k] : x;
        });
        const parts = [
            Math.min(2.5, adj[0]), Math.min(2.5, adj[1]), Math.min(2.5, adj[2]), Math.min(2.5, adj[3]), Math.min(2.5, adj[4]),
            role === 'ANY' ? 0 : Math.min(1.6, adj[5]),
            role === 'ANY' ? 0 : Math.min(2.2, adj[6]),
            Math.min(2.5, adj[7]),
            meanD > 0 ? clamp(2 - adj[8], 0, 2) : 1
        ];
        let sum = 0;
        for (let k = 0; k < 9; k++) sum += w[k] * parts[k];
        const rc = role === 'ANY' ? null : (model && model.cal && model.cal[role]) || (model && model.cal === null ? [0, 1] : ROLE_CAL[role]);
        const cal = rc ? 1 + rc[0] + rc[1] * (sum - 1) : sum;
        return { role, raw, ratios, lobby: lobbyRel.map(r => (r ? r[i] : null)), norm, alt: altI, vs: vsOf[i], parts, weights: w, sum, cal, calUsed: rc, fac, R: cal + (p.win ? WIN_BONUS : 0) };
    });
    const R = out.map(o => o.R);
    const m = mean(R), sd = Math.sqrt(mean(R.map(x => (x - m) ** 2))) || 1;
    return { players: out, mean: m, sd, lanes };
}

const ONES = [1, 1, 1, 1, 1, 1, 1, 1, 1];
const MODEL_POS = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'];
// The champion factors of a model (profile-baselines.js buildModel) for a champion in a position:
// { f[9], n (games of this champion there), cls, nCls, level: 'champion' (enough games) | 'class' | 'role' (no data) }
function factorFor(model, champId, pos) {
    const one = { f: ONES, n: 0, cls: null, nCls: 0, level: 'role' };
    if (!model || !model.usable || !MODEL_POS.includes(pos)) return one;
    const cls = (model.clsOf && model.clsOf[champId]) || null;
    const c = model.champ && model.champ[`${champId}|${pos}`], k = cls && model.cls && model.cls[`${cls}|${pos}`];
    if (c) return { f: c.f, n: c.n, cls, nCls: k ? k.n : 0, level: c.n >= model.K[0] ? 'champion' : k ? 'class' : 'role' };
    if (k) return { f: k.f, n: 0, cls, nCls: k.n, level: 'class' };
    return one;
}
// For profile-baselines.js: per player the role and the nine uncapped ratios (no champion factors), and the weighted sum with them.
function rawParts(players, opts) {
    const c = compute(players, Object.assign({}, opts, { model: null }));
    return c && { lanes: c.lanes, players: c.players.map(o => ({ role: o.role, ratios: o.ratios, lobby: o.lobby })) };
}
function weightedSum(players, opts, i) {
    const c = compute(players, opts);
    return c && c.players[i] && c.players[i].role !== 'ANY' ? c.players[i].sum : null;
}

// players: compact players ({k,d,a,cs,vis,dmg,taken,mit,gold,obj,tur,pos,team,win}); returns an array aligned with `players`
// of { score, rank, badge } or null (no score). opts: { dur (seconds), remake, sr }
// sr === false (not a Summoner's Rift queue: ARAM, URF, ...) turns the role weights and the CS / vision expectations off: such games
// are scored with the lane-less weights (ANY). Arena (16 players) and the other non-5v5 modes are never scored.
function ddScores(players, opts) {
    const c = compute(players, opts);
    if (!c) return (players || []).map(() => null);
    const R = c.players.map(o => o.R);
    const score = R.map(x => Math.round(clamp(BASE + SPREAD * (x - c.mean) / c.sd, 0, 10) * 10) / 10);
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

// Why player i got their score: the nine parts with what they are measured against, and how many score points each one adds or
// takes away compared with a player who is exactly typical on it (part = 1). The effects are exact and add up:
//   score (before rounding and the 0-10 clamp) = typical + sum(effects) + win
// where typical = the score of a player of the same role who is typical on every part and lost, in this game (it depends on how
// spread out the game was: sd), effect_k = SPREAD × scale × w_k × (part_k − 1) / sd, win = SPREAD × 0.07 / sd for the winners.
// Returns null when the game has no score.
function ddScoreBreakdown(players, opts, i) {
    const c = compute(players, opts);
    if (!c || !c.players[i]) return null;
    const s = ddScores(players, opts)[i];
    const o = c.players[i], p = players[i];
    const [off, scale] = o.calUsed || [0, 1];
    const per = SPREAD / c.sd;
    const parts = PARTS.map((key, k) => ({
        key, raw: o.raw[k], norm: o.norm[k], alt: o.alt[k], part: o.parts[k], capped: o.parts[k] >= CAPS[k] - 1e-9 && key !== 'surv',
        weight: o.weights[k], effect: per * scale * o.weights[k] * (o.parts[k] - 1)
    }));
    const typical = BASE + per * (1 + off - c.mean);
    const win = p.win ? per * WIN_BONUS : 0;
    return {
        role: o.role, lanes: c.lanes, parts, typical, win, unrounded: typical + parts.reduce((t, x) => t + x.effect, 0) + win,
        score: s.score, rank: s.rank, badge: s.badge, gameMean: c.mean, gameSd: c.sd, R: o.R, sum: o.sum, cal: o.cal, scale, off,
        dur: opts.dur, vs: o.vs, fac: o.fac   // fac: champion factors used ({ level, n, cls, nCls }), null without a model
    };
}

const api = { SCORE_VERSION, PAIR_MAX, ddScores, ddScoreBreakdown, factorFor, rawParts, weightedSum, ROLE_CAL, W, PARTS, CS_EXP, VIS_EXP, BASE, SPREAD, WIN_BONUS, SR_QUEUES };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof window !== 'undefined') window.DDScoreMath = api;
})();
