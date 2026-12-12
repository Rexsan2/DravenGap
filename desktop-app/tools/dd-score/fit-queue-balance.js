// Fit the role balance per queue (profile-score.js QUEUE_CAL): one offset per queue group and position, so that every position's
// average place in the game (1-10) is 5.5 in solo, flex, Ranked 5s and normals. Read-only: prints the numbers to paste and a report.
//   node tools/dd-score/fit-queue-balance.js <app dir> <games.jsonl> [more games.jsonl ...]          fit, then report
//   node tools/dd-score/fit-queue-balance.js <app dir> --check <games.jsonl> [...]                    report with the shipped numbers
// Games: the ones saved on this PC (profile cache) plus compact games, one JSON per line (as download-masters.js writes them; any queue,
// only Summoner's Rift ones are used). The model is built the app's way (profile-baselines.js, Master+ seed), with the offsets applied
// while it refines its own role balance, so the two settle together (3 rounds).
const fs = require('fs'), zlib = require('zlib'), path = require('path');
const args = process.argv.slice(2);
const APP = path.resolve(args.shift());
const CHECK = args[0] === '--check' ? !!args.shift() : false;
const S = require(path.join(APP, 'profile-score.js')), C = require(path.join(APP, 'profile-compact.js')), B = require(path.join(APP, 'profile-baselines.js'));
const ROOT = path.join(process.env.APPDATA, 'draftdiff', 'profile-cache');
const classes = JSON.parse(fs.readFileSync(path.join(ROOT, 'champion-classes.json'), 'utf8')).map;
const seedRaw = JSON.parse(fs.readFileSync(path.join(APP, 'score-baseline-masters.json'), 'utf8'));
const seed = seedRaw.v === B.MODEL_VERSION ? seedRaw : null;
const POS = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'], GROUPS = Object.keys(S.QUEUE_CAL);
const groupOf = m => S.QUEUE_GROUP[m.queueId];
const ok = m => m && m.players && m.players.length === 10 && S.SR_QUEUES.includes(m.queueId) && !m.remake && m.dur >= 300;

// ---- games: saved on this PC (the app's local model is built from these alone) + the files given
const local = new Map(), all = new Map();
for (const f of fs.readdirSync(path.join(ROOT, 'matches'))) {
    let m; try { m = C.compactMatch(JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(ROOT, 'matches', f)))), { noScore: true }); } catch (e) { continue; }
    if (ok(m)) { local.set(m.id, m); all.set(m.id, m); }
}
for (const file of args) for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    let m; try { m = JSON.parse(line); } catch (e) { continue; }
    if (ok(m) && !all.has(m.id)) all.set(m.id, m);
}
const games = [...all.values()], localGames = [...local.values()];
const count = gs => GROUPS.map(g => `${g} ${gs.filter(m => groupOf(m) === g).length}`).join(', ');
console.log(`games: ${games.length} Summoner's Rift (${count(games)}); saved on this PC: ${localGames.length}\n`);

// ---- per group and position: average place, average score, MVP/ACE share
const avg = a => a.reduce((t, x) => t + x, 0) / (a.length || 1);
function stats(gs, model) {
    const out = {}, sds = [];
    for (const m of gs) {
        const sc = S.ddScores(m.players, { dur: m.dur, remake: m.remake, sr: true, model, queue: m.queueId });
        const R = sc.map(x => x && x.r);
        if (R.some(x => typeof x !== 'number')) continue;
        const mu = avg(R); sds.push(Math.sqrt(avg(R.map(x => (x - mu) ** 2))));
        m.players.forEach((p, i) => {
            if (!POS.includes(p.pos)) return;
            const o = out[p.pos] = out[p.pos] || { place: [], score: [], badge: 0 };
            o.place.push(sc[i].rank); o.score.push(sc[i].score); if (sc[i].badge === 'MVP' || sc[i].badge === 'ACE') o.badge++;
        });
    }
    for (const pos of POS) { const o = out[pos]; if (o) Object.assign(o, { n: o.place.length, placeAvg: avg(o.place), scoreAvg: avg(o.score), share: o.badge / o.place.length }); }
    return { pos: out, gSd: avg(sds) };
}
// shifting both players of a position by d moves their average place by about -3.2 d / sd (8 others, normal R near the middle);
// damped passes toward 5.5, then centred (a common shift changes nothing)
function fitGroup(g, gs, model) {
    const Q = S.QUEUE_CAL[g];
    for (let pass = 0; pass < 15; pass++) {
        const st = stats(gs, model), gain = 0.7 * st.gSd / 3.2;
        for (const pos of POS) if (st.pos[pos] && st.pos[pos].n >= 60) Q[pos] += gain * (st.pos[pos].placeAvg - 5.5);
        const c = avg(POS.map(p => Q[p]));
        for (const pos of POS) Q[pos] = Math.round((Q[pos] - c) * 1e4) / 1e4;
    }
}
const zero = () => { for (const g of GROUPS) for (const pos of POS) S.QUEUE_CAL[g][pos] = 0; };
const snapshot = () => JSON.parse(JSON.stringify(S.QUEUE_CAL));
const restore = q => { for (const g of GROUPS) Object.assign(S.QUEUE_CAL[g], q[g]); };
const build = gs => B.buildModel(gs, classes, S, { seed });
function report(title, gs, model) {
    console.log(title);
    for (const g of GROUPS) {
        const x = gs.filter(m => groupOf(m) === g);
        if (!x.length) continue;
        const st = stats(x, model).pos;
        const places = POS.map(p => st[p] ? st[p].placeAvg : 5.5);
        console.log(`  ${g.padEnd(7)} ${String(x.length).padStart(5)} games | place ${POS.map(p => `${p.slice(0, 3)} ${st[p] ? st[p].placeAvg.toFixed(2) : '-'}`).join('  ')} (spread ${(Math.max(...places) - Math.min(...places)).toFixed(2)})`
            + ` | score ${POS.map(p => st[p] ? st[p].scoreAvg.toFixed(2) : '-').join('/')} | MVP+ACE ${POS.map(p => st[p] ? (100 * st[p].share).toFixed(0) + '%' : '-').join('/')}`);
    }
}

if (CHECK) {
    const shipped = snapshot();
    report('== shipped numbers, model from all these games ==', games, build(games));
    restore(shipped);
    report('\n== shipped numbers, model from the games saved on this PC only (what the app builds) ==', games, build(localGames));
    process.exit(0);
}

// ---- before: no queue balance
zero();
const model0 = build(games);
report('== before (one balance for every queue) ==', games, model0);

// ---- fit: 3 rounds of (model with the current offsets -> offsets on that model)
let model = model0;
for (let round = 0; round < 3; round++) {
    for (const g of GROUPS) fitGroup(g, games.filter(m => groupOf(m) === g), model);
    model = build(games);
}
const fitted = snapshot();
report('\n== after (fitted on all games) ==', games, model);

// ---- held out: offsets fitted on one half of each queue's games, measured on the other half (same model)
const hash = s => [...String(s)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
const half = [games.filter(m => hash(m.id) % 2 === 0), games.filter(m => hash(m.id) % 2 === 1)];
const fold = half.map(tr => { zero(); for (const g of GROUPS) fitGroup(g, tr.filter(m => groupOf(m) === g), model); return snapshot(); });
console.log('\n== held out (offsets fitted on the other half) ==');
for (const [k, test] of half.entries()) { restore(fold[1 - k]); report(`  half ${k + 1}:`, test, model); }

// ---- the app's own model (games saved on this PC only) with the fitted offsets
restore(fitted);
report('\n== fitted offsets, model from the games saved on this PC only (what the app builds) ==', games, build(localGames));

console.log('\n== paste into profile-score.js (QUEUE_CAL) ==');
for (const g of GROUPS) console.log(`    ${g}: { ${POS.map(p => `${p}: ${fitted[g][p]}`).join(', ')} },`);
