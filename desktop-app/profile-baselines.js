// desktop-app/profile-baselines.js
// Champion-aware DD Score: what a champion normally does compared with the other player in its position, learned from the games
// saved on this PC (every saved game has 10 players). Pure functions (no I/O); profile-main.js builds the model from the cache.
//
// For every player of every Summoner's Rift game with lanes, profile-score.js measures each part against the whole game (rawParts
// `learn`: damage / the lobby's mean damage, ...) or, for cs, vision, healing, crowd control and deaths, against the role's
// per-minute expectation / the game's mean deaths. A champion's "factor" for a part is its average ratio over the position's: Malphite top dealing 0.7x what a
// top laner usually deals of the game has a damage factor of 0.7, so a Malphite at 0.7x is typical (2026-12-12: learned against the
// whole game, as the score now uses them; until then against the lane opponent). Factors are shrunk, so few games stay close to
// the level above them:
//     role (factor 1) <- class (Data Dragon tag: Tank, Mage, ...; K_CLASS) <- champion (K_CHAMP)
//     f = (n · mean + K · f_parent) / (n + K)
// The role calibration (offset, scale per position, see ROLE_CAL in profile-score.js) is refit on the same games with the champion
// factors applied: each position's weighted sum gets the Mid lane's mean and spread, so every position averages the same score and
// gets a fair share of MVP / ACE. Below MIN_GAMES lane games the model is not used (profile-score.js keeps its fixed constants).
//
// Independence: the factors must not be learned from the people being graded. The saved games are mostly the owner's and the same
// premades', so "regulars" (players in REGULAR_MIN+ of the saved games) are scored but not learned from: otherwise a premade's own
// Thresh would become "what Thresh normally does" and pull their score toward average. A seed (seedFrom: the summed ratios of an
// outside sample, e.g. Master+ ranked games, shipped as score-baseline-masters.json) adds independent games; in any sample one player
// counts at most PER_PLAYER_CAP times per champion and position, so a one-trick does not define its champion.
'use strict';

// MODEL_VERSION 3 (2026-12-12): eleven parts (help, cc) and factors learned against the whole game; a version 2 model or seed is not used.
// LOBBY_CAP: a value / the lobby mean is at most 10 (one player doing all of it), so it is capped there, not at RATIO_CAP.
// K_KIT: the kit parts (healing, crowd control: profile-score.js KIT_PARTS) shrink toward the champion's own games with a small K:
// they come from the champion's kit, which its class says little about.
const K_CHAMP = 25, K_CLASS = 60, K_KIT = 5, RATIO_CAP = 5, LOBBY_CAP = 10, MIN_GAMES = 150, MODEL_VERSION = 3, CAL_PASSES = 10;
const REGULAR_MIN = 10, PER_PLAYER_CAP = 5;
const POS = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'];

// The summed part ratios of `matches` per position, class|position and champion|position: Map key -> { n, sum[9] }.
// skip: Set of puuids not to learn from. Also returns the scored samples (every lane player, skipped or not) for the calibration.
function accumulate(matches, classes, score, skip) {
    const classOf = id => (classes && classes[id]) || null;
    const NP = score.NP || 9, lobbyK = score.LOBBY_PARTS || [];
    const acc = new Map(), perPlayer = new Map(), share = new Map();   // share: position -> { n, sum[NP] } of value / lobby mean
    const add = (key, r) => { let a = acc.get(key); if (!a) acc.set(key, a = { n: 0, sum: new Array(NP).fill(0) }); a.n++; r.forEach((x, k) => { a.sum[k] += Math.min(lobbyK.includes(k) ? LOBBY_CAP : RATIO_CAP, Math.max(0, x || 0)); }); };
    const samples = [];
    let games = 0, learned = 0, skipped = 0, capped = 0;
    for (const m of matches || []) {
        if (!m || m.remake || !score.SR_QUEUES.includes(m.queueId)) continue;
        const rp = score.rawParts(m.players, { dur: m.dur, remake: m.remake, sr: true });
        if (!rp || !rp.lanes) continue;
        games++;
        m.players.forEach((p, i) => {
            const pos = rp.players[i].role;
            if (!POS.includes(pos)) return;
            samples.push({ m, i, pos });
            const lob = rp.players[i].lobby;
            if (lob) { let s = share.get(pos); if (!s) share.set(pos, s = { n: 0, sum: new Array(NP).fill(0) }); s.n++; lob.forEach((x, k) => { if (x != null) s.sum[k] += Math.min(LOBBY_CAP, Math.max(0, x)); }); }
            if (skip && p.puuid && skip.has(p.puuid)) { skipped++; return; }
            const pk = `${p.puuid || i + '@' + m.id}|${p.champId}|${pos}`, seen = perPlayer.get(pk) || 0;
            if (seen >= PER_PLAYER_CAP) { capped++; return; }
            perPlayer.set(pk, seen + 1);
            const cls = classOf(p.champId) || '';
            const r = rp.players[i].learn || rp.players[i].ratios;
            add(pos, r);
            if (cls) add(`${cls}|${pos}`, r);
            add(`${p.champId}|${pos}`, r);
            learned++;
        });
    }
    return { acc, samples, games, learned, skipped, capped, share };
}
// Players in `min`+ of the matches (the owner and the regular premades)
function regularsOf(matches, min) {
    const n = new Map();
    for (const m of matches || []) for (const p of (m && m.players) || []) if (p.puuid) n.set(p.puuid, (n.get(p.puuid) || 0) + 1);
    return new Set([...n].filter(([, c]) => c >= min).map(([id]) => id));
}
// An outside sample's summed ratios as plain JSON (the seed buildModel takes): { v, games, learned, sums: { key: [n, s0..s8] } }
function seedFrom(matches, classes, score) {
    const a = accumulate(matches, classes, score, null);
    const sums = {};
    for (const [key, v] of a.acc) sums[key] = [v.n, ...v.sum.map(x => Math.round(x * 1000) / 1000)];
    return { v: MODEL_VERSION, games: a.games, learned: a.learned, capped: a.capped, sums };
}

// matches: compact matches (profile-compact.js compactMatch), classes: { championId: Data Dragon class ('Tank', ...) } for every champion.
// score: require('./profile-score') (its rawParts and weighted sums). opts: { seed (seedFrom output), regularMin }
function buildModel(matches, classes, score, opts = {}) {
    const classOf = id => (classes && classes[id]) || null;
    const regulars = regularsOf(matches, opts.regularMin || REGULAR_MIN);
    const local = accumulate(matches, classes, score, regulars);
    const { acc, samples, games } = local;
    // the outside sample joins the same sums
    const NP = score.NP || 9;
    const seed = opts.seed && opts.seed.v === MODEL_VERSION && opts.seed.sums ? opts.seed : null;
    if (seed) for (const [key, v] of Object.entries(seed.sums)) {
        let a = acc.get(key);
        if (!a) acc.set(key, a = { n: 0, sum: new Array(NP).fill(0) });
        a.n += v[0];
        for (let k = 0; k < NP; k++) a.sum[k] += v[k + 1] || 0;
    }
    const mean = key => { const a = acc.get(key); return a ? a.sum.map(s => s / a.n) : null; };
    const kit = score.KIT_PARTS || [];
    const shrink = (a, parent, K) => (a ? a.sum.map((s, k) => { const Kk = kit.includes(k) ? K_KIT : K; return (s + Kk * parent[k]) / (a.n + Kk); }) : parent.slice());
    const model = { v: MODEL_VERSION, built: Date.now(), games, K: [K_CHAMP, K_CLASS], role: {}, cls: {}, champ: {}, clsOf: Object.assign({}, classes || {}), cal: null,
        sources: { localGames: games, localLearned: local.learned, regulars: regulars.size, regularSamples: local.skipped, seedGames: seed ? seed.games : 0, seedLearned: seed ? seed.learned : 0 } };
    // the role level is the reference (factor 1): a role's own mean ratio is ~1 by construction (both players of the position)
    for (const pos of POS) model.role[pos] = { n: (acc.get(pos) || { n: 0 }).n, f: new Array(NP).fill(1) };
    // each position's usual share of the whole game (value / lobby mean): what profile-score.js multiplies the game's level by
    // (WHOLE_GAME_PARTS). The same learned sample as the factors (seed included, regulars not), so a factor of 1 is the position's
    // typical player. Parts not measured against the game (cs, vision, deaths) are carried along but unused.
    model.share = {};
    for (const pos of POS) { const a = acc.get(pos); if (a && a.n >= 30) model.share[pos] = a.sum.map(x => Math.round(x / a.n * 1e4) / 1e4); }
    model.scoreV = score.SCORE_VERSION;
    for (const [key, a] of acc) {
        const [first, pos] = key.split('|');
        if (!pos) continue;
        if (/^\d+$/.test(first)) continue;
        // class factors relative to the role's own mean (so a class is "x times the typical player of the position")
        const roleMean = mean(pos);
        const raw = a.sum.map((s, k) => (roleMean[k] > 0 ? (s / a.n) / roleMean[k] : 1));   // (lobby parts: champion share / position share)
        model.cls[key] = { n: a.n, f: raw.map((x, k) => (a.n * x + K_CLASS * 1) / (a.n + K_CLASS)) };
    }
    for (const [key, a] of acc) {
        const [first, pos] = key.split('|');
        if (!pos || !/^\d+$/.test(first)) continue;
        const champId = Number(first), cls = (classOf && classOf(champId)) || '';
        const roleMean = mean(pos);
        const parent = (cls && model.cls[`${cls}|${pos}`]) ? model.cls[`${cls}|${pos}`].f : new Array(NP).fill(1);
        const rel = { n: a.n, sum: a.sum.map((s, k) => (roleMean[k] > 0 ? s / roleMean[k] : a.n)) };
        model.champ[key] = { n: a.n, f: shrink(rel, parent, K_CHAMP) };
    }
    if (games < MIN_GAMES) return Object.assign(model, { usable: false });
    // role calibration with the factors applied: every position gets the Mid lane's mean and spread of the weighted sum
    const sums = {};
    for (const { m, i, pos } of samples) {
        const s = score.weightedSum(m.players, { dur: m.dur, remake: m.remake, sr: true, model: Object.assign({}, model, { cal: null }) }, i);
        if (s == null) continue;
        (sums[pos] = sums[pos] || []).push(s);
    }
    const stat = a => { const mu = a.reduce((t, x) => t + x, 0) / a.length; return { mu, sd: Math.sqrt(a.reduce((t, x) => t + (x - mu) ** 2, 0) / a.length) || 1 }; };
    const ref = stat(sums.MIDDLE || [1]);
    model.cal = {};
    for (const pos of POS) {
        if (!sums[pos] || sums[pos].length < 30) continue;
        const st = stat(sums[pos]), scale = ref.sd / st.sd;
        // R' = 1 + off + scale (sum - 1) has mean ref.mu  ->  off = ref.mu - 1 - scale (st.mu - 1)
        model.cal[pos] = [ref.mu - 1 - scale * (st.mu - 1), scale];
    }
    model.usable = true;
    // Refine on the final scores: the badges and the 0-10 scale come from each game's own spread, so matching the weighted sums is
    // not quite enough (in testing, tops ended with 24% of the MVP / ACE badges and supports with 16%). A few passes move each
    // position's average place in the game toward 5.5 (the middle of 1-10: no position is ranked above another on average) and its
    // spread toward the overall one (damped, so it settles instead of overshooting). Until 2026-12-12 the level aimed at the average
    // score and a 20% badge share instead, which left Tops at place 5.6 and Junglers / Bots at 5.4 (Top has more blowouts both ways,
    // so the same average score came with a worse usual place).
    const used = [...new Set(samples.map(x => x.m))];
    for (let pass = 0; pass < CAL_PASSES; pass++) {
        const byPos = {}, all = [], gameSd = [], places = {};
        for (const m of used) {
            const sc = score.ddScores(m.players, { dur: m.dur, remake: m.remake, sr: true, model, queue: m.queueId });   // with the queue's role balance (QUEUE_CAL): this is the balance under it
            const R = sc.map(x => x && x.r).filter(x => typeof x === 'number');
            if (R.length !== 10) continue;
            gameSd.push(stat(R).sd);
            m.players.forEach((p, i) => {
                if (!POS.includes(p.pos)) return;
                (byPos[p.pos] = byPos[p.pos] || []).push(sc[i].score); all.push(sc[i].score);
                (places[p.pos] = places[p.pos] || []).push(sc[i].rank);
            });
        }
        const tot = stat(all), gSd = gameSd.reduce((t, x) => t + x, 0) / (gameSd.length || 1);
        for (const pos of POS) {
            if (!model.cal[pos] || !byPos[pos] || byPos[pos].length < 30) continue;
            const st = stat(byPos[pos]);
            const [off, scale] = model.cal[pos];
            // raising both players of a position by d in R moves their average place by about -3.2 d / sd (8 other players, R near
            // the middle of a normal spread), so a place gap g is a gap of g · sd / 3.2 in R
            const placeGap = places[pos].reduce((t, x) => t + x, 0) / places[pos].length - 5.5;
            model.cal[pos] = [off + 0.7 * placeGap * gSd / 3.2, scale * Math.pow(tot.sd / st.sd, 0.7)];
        }
    }
    return model;
}

module.exports = { buildModel, seedFrom, regularsOf, MODEL_VERSION, MIN_GAMES, K_CHAMP, K_CLASS, REGULAR_MIN, PER_PLAYER_CAP };   // factorFor lives in profile-score.js (the window uses it too)
