// Compare DD Score variants on the games saved on this PC, 2-fold held out (models built on one half, scoring the other):
//   A current score (no model)   B local games, regulars included   C local without regulars   D C + Master+ seed   E Master+ only
// usage: node sanity2.js <app dir> <master games.jsonl>
const fs = require('fs'), zlib = require('zlib'), path = require('path'), https = require('https');
const APP = process.argv[2];
const C = require(APP + '/profile-compact.js'), S = require(APP + '/profile-score.js'), B = require(APP + '/profile-baselines.js');
const get = url => new Promise((res, rej) => https.get(url, r => { let d = ''; r.on('data', c => d += c); r.on('end', () => res(d)); }).on('error', rej));

(async () => {
    const ver = JSON.parse(await get('https://ddragon.leagueoflegends.com/api/versions.json'))[0];
    const champs = JSON.parse(await get(`https://ddragon.leagueoflegends.com/cdn/${ver}/data/en_US/champion.json`)).data;
    const classes = {}, nameOf = {};
    for (const c of Object.values(champs)) { classes[Number(c.key)] = c.tags[0]; nameOf[Number(c.key)] = c.id; }
    const dir = path.join(process.env.APPDATA, 'draftdiff', 'profile-cache', 'matches');
    const games = [];
    for (const f of fs.readdirSync(dir)) {
        let m; try { m = C.compactMatch(JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(dir, f)))), { noScore: true }); } catch (e) { continue; }
        if (m && S.SR_QUEUES.includes(m.queueId) && !m.remake && m.players.length === 10) games.push(m);
    }
    const master = fs.readFileSync(process.argv[3], 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
    const seed = B.seedFrom(master, classes, S);
    const regulars = B.regularsOf(games, B.REGULAR_MIN);
    console.log(`local: ${games.length} SR games, ${regulars.size} regulars | Master+: ${master.length} games, seed ${seed.games} games / ${seed.learned} player samples (${seed.capped} over the per-player cap)\n`);

    const hash = s => [...String(s)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
    const folds = [games.filter(m => hash(m.id) % 2 === 0), games.filter(m => hash(m.id) % 2 === 1)];
    const V = {
        A: () => null,
        B: tr => B.buildModel(tr, classes, S, { regularMin: 1e9 }),
        C: tr => B.buildModel(tr, classes, S, {}),
        D: tr => B.buildModel(tr, classes, S, { seed }),
        E: tr => B.buildModel(tr, classes, S, { seed, regularMin: 1 })   // everyone local skipped: only Master+ teaches
    };
    const rows = [];
    for (const k of [0, 1]) {
        const models = {}; for (const [v, f] of Object.entries(V)) models[v] = f(folds[1 - k]);
        for (const m of folds[k]) {
            const opts = { dur: m.dur, remake: m.remake, sr: true };
            const sc = {}; for (const v of Object.keys(V)) sc[v] = S.ddScores(m.players, Object.assign({ model: models[v] }, opts));
            m.players.forEach((p, i) => { if (!sc.A[i] || !p.pos) return;
                const r = { pos: p.pos, cls: classes[p.champId] || '?', champ: p.champId, win: p.win, reg: regulars.has(p.puuid), puuid: p.puuid };
                for (const v of Object.keys(V)) { r[v] = sc[v][i].score; r[v + 'b'] = /MVP|ACE/.test(sc[v][i].badge); }
                rows.push(r); });
        }
    }
    const avg = a => a.reduce((t, x) => t + x, 0) / (a.length || 1), sd = a => { const m = avg(a); return Math.sqrt(avg(a.map(x => (x - m) ** 2))); };
    const corr = (xs, ys) => { const mx = avg(xs), my = avg(ys); return avg(xs.map((x, i) => (x - mx) * (ys[i] - my))) / (sd(xs) * sd(ys) || 1); };
    const f2 = x => x.toFixed(2), pc = x => (100 * x).toFixed(1) + '%', VS = Object.keys(V);
    const line = (label, fn) => console.log(label.padEnd(34) + VS.map(v => fn(v).padStart(9)).join(''));
    console.log(''.padEnd(34) + VS.map(v => v.padStart(9)).join(''));
    for (const pos of ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY']) { const r = rows.filter(x => x.pos === pos); line(`avg score ${pos}`, v => f2(avg(r.map(x => x[v])))); }
    for (const pos of ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY']) { const r = rows.filter(x => x.pos === pos); line(`MVP/ACE share ${pos}`, v => pc(avg(r.map(x => +x[v + 'b'])))); }
    const clsKeys = [...new Set(rows.map(x => x.cls + '|' + x.pos))].filter(k => rows.filter(x => x.cls + '|' + x.pos === k).length >= 150);
    line('class gap within a role', v => { const byPos = {}; for (const k of clsKeys) { const r = rows.filter(x => x.cls + '|' + x.pos === k); (byPos[k.split('|')[1]] = byPos[k.split('|')[1]] || []).push(avg(r.map(x => x[v]))); } return f2(avg(Object.values(byPos).filter(a => a.length > 1).map(a => Math.max(...a) - Math.min(...a)))); });
    if (process.argv[4] === 'classes') {
        console.log('by class within a role (n >= 150):');
        const cl = clsKeys.slice().sort((a, b) => a.split('|')[1].localeCompare(b.split('|')[1])).map(k => rows.filter(x => x.cls + '|' + x.pos === k));
        for (const r of cl) line(`  ${r[0].cls}|${r[0].pos} n ${r.length} WR ${pc(avg(r.map(x => +x.win)))}`, v => f2(avg(r.map(x => x[v]))));
        // within a role, a class's score gap to the role average should follow its win-rate gap, not its play style
        const rel = (r, v) => avg(r.map(x => x[v])) - avg(rows.filter(x => x.pos === r[0].pos).map(x => x[v]));
        const relWr = r => avg(r.map(x => +x.win)) - avg(rows.filter(x => x.pos === r[0].pos).map(x => +x.win));
        line('class score gap vs win-rate gap (corr)', v => f2(corr(cl.map(r => rel(r, v)), cl.map(relWr))));
        return;
    }
    const ck = [...new Set(rows.map(x => x.champ + '|' + x.pos))].map(k => rows.filter(x => x.champ + '|' + x.pos === k)).filter(r => r.length >= 25);
    line(`champion avg spread (${ck.length} c-roles)`, v => f2(sd(ck.map(r => avg(r.map(x => x[v]))))));
    line('champion avg vs its win rate (corr)', v => f2(corr(ck.map(r => avg(r.map(x => x[v]))), ck.map(r => avg(r.map(x => +x.win))))));
    line('winners - losers', v => f2(avg(rows.filter(x => x.win).map(x => x[v])) - avg(rows.filter(x => !x.win).map(x => x[v]))));
    // self-reference: the regulars' own per-player averages (how far from 5.4 they sit; shrinking toward 5.4 = graded against themselves)
    const regAvg = v => { const by = new Map(); for (const r of rows) if (r.reg) { const a = by.get(r.puuid) || []; a.push(r[v]); by.set(r.puuid, a); } return [...by.values()].filter(a => a.length >= 20).map(a => avg(a)); };
    line('regulars: avg score', v => f2(avg(rows.filter(x => x.reg).map(x => x[v]))));
    line('regulars: spread of player averages', v => f2(sd(regAvg(v))));
    line('everyone else: avg score', v => f2(avg(rows.filter(x => !x.reg).map(x => x[v]))));
    console.log('\nThe top regulars (20+ scored games), average score per variant:');
    const by = new Map(); for (const r of rows) if (r.reg) { const a = by.get(r.puuid) || []; a.push(r); by.set(r.puuid, a); }
    [...by.values()].filter(a => a.length >= 20).sort((a, b) => b.length - a.length).slice(0, 8)
        .forEach((a, i) => console.log(`  regular ${i + 1} (${a.length} games, WR ${pc(avg(a.map(x => +x.win)))})`.padEnd(34) + VS.map(v => f2(avg(a.map(x => x[v]))).padStart(9)).join('')));
    fs.writeFileSync(path.join(path.dirname(process.argv[3]), 'seed.json'), JSON.stringify(seed));
})().catch(e => console.log('ERR', e.stack));
