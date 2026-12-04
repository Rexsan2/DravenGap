// Maths audit 2026-11-05, VIEWS fixes (index.html side): every "vs average" number is measured from the role's average win rate
// (D1), a pair's two views are not independent (D5, V3), Role Freq applies with a pool (V1), a locked duo champion is its side's
// only candidate (V2), the matchup page's "Exp WR here" is what the draft counts (V4), best third ranks by strength + synergy
// (V8), the pool planner's gap rule and the mini window / game plan rows carry the role average (D1, D12).
const H = require('../lib/renderer-harness');
const R = H.results();

const personal = { summoner: { name: 'TestOwner' }, games: [...Array(4).fill(103), ...Array(3).fill(134)].map((c, i) => ({ championId: c, queueId: 420, win: i % 2 === 0, gameId: 7000 + i, role: null })), mastery: { 7: { level: 7, points: 60000 } } };

(async () => {
    try {
        const h = await H.boot({ size: [1400, 900], ipc: { 'get-personal-stats': () => personal } });
        await h.waitFor(`document.querySelectorAll('.champion-tile').length > 50`, 30000);
        await h.sleep(1500);

        // ---- D1: pair edge from the role averages, on rows that carry them
        const d1 = await h.ev(`(async () => {
            const d = await DD.duoPairs({ roleA: 'MIDDLE', roleB: 'JUNGLE', limit: 40 });
            const p = d.pairs[0];
            const det = await DD.duoPairDetail({ a: p.a, roleA: 'MIDDLE', b: p.b, roleB: 'JUNGLE' });
            return { n: d.pairs.length, refA: p.refA, refB: p.refB, edgeOk: d.pairs.every(x => Math.abs(x.edge - ((x.expA - x.refA) + (x.expB - x.refB) + x.syn)) < 1e-12),
                finite: d.pairs.every(x => x.refA > 0.3 && x.refA < 0.7 && x.refB > 0.3 && x.refB < 0.7), detRef: [det.a.ref, det.b.ref], detEdge: det.edge, listEdge: p.edge };
        })()`);
        R.ok('D1: duo pair edge = (Exp WR - role mean) + (Exp WR - role mean) + synergy; rows carry refA / refB', d1.n > 5 && d1.edgeOk && d1.finite, d1);
        R.ok('D1: the pair panel\'s refs and edge equal the list\'s', d1.detRef[0] === d1.refA && d1.detRef[1] === d1.refB && Math.abs(d1.detEdge - d1.listEdge) < 1e-12, d1);

        // ---- V3 / D5: with Min Games high, many pairs have one direction measured only. That direction alone is the synergy
        // (it was halved with a 0), and with both directions the SD is not the independent-views SD (it was 1.37x too small).
        await h.ev(`document.getElementById('min-games-filter').value = '2000'; document.getElementById('min-games-filter').dispatchEvent(new Event('input', { bubbles: true })); 1`);
        const v3 = await h.ev(`(async () => {
            const champs = (await DD.tierData()).rows.filter(r => r.role === 'MIDDLE' || r.role === 'JUNGLE').slice(0, 60);
            const mids = champs.filter(r => r.role === 'MIDDLE').slice(0, 14), jgs = champs.filter(r => r.role === 'JUNGLE').slice(0, 14);
            let one = null, both = null;
            for (const m of mids) for (const j of jgs) {
                if (one && both) break;
                const det = await DD.duoPairDetail({ a: m.champion, roleA: 'MIDDLE', b: j.champion, roleB: 'JUNGLE' });
                if (!det || !det.syn.ab || !det.syn.ba) continue;
                const A = det.syn.ab, B = det.syn.ba, ok = x => x.games >= 2000;
                if (ok(A) !== ok(B) && !one) one = { syn: det.syn.mean, dir: ok(A) ? A.mean : B.mean, other: ok(A) ? B.mean : A.mean, games: det.syn.games };
                if (ok(A) && ok(B) && !both) both = { sd: det.syn.sd, sd1: A.sd, sd2: B.sd };
            }
            return { one, both };
        })()`);
        R.ok('V3: a pair measured one way uses that direction (not halved with a 0)', !!v3.one && Math.abs(v3.one.syn - v3.one.dir) < 1e-12 && Math.abs(v3.one.dir) > 1e-6, v3);
        const old = v3.both ? Math.sqrt((v3.both.sd1 ** 2 + v3.both.sd2 ** 2) / 4) : 0;
        R.ok('D5: both directions: SD is well above the independent-views SD and at most the mean of the two SDs', !!v3.both && v3.both.sd > old * 1.15 && v3.both.sd <= (v3.both.sd1 + v3.both.sd2) / 2 + 1e-12, v3);
        await h.ev(`document.getElementById('min-games-filter').value = '0'; document.getElementById('min-games-filter').dispatchEvent(new Event('input', { bubbles: true })); 1`);

        // ---- V1: Role Freq applies with a pool
        const v1 = await h.ev(`(async () => {
            const rows = (await DD.tierData()).rows.filter(r => r.role === 'MIDDLE').sort((a, b) => a.freq - b.freq);
            const rare = rows.find(r => r.freq < 0.15 && r.freq > 0.001), common = rows.filter(r => r.freq > 0.6)[0];
            if (!rare || !common) return { skip: true, rows: rows.length };
            const rr = document.getElementById('role-rate-filter');
            const run = async v => { rr.value = v; return (await DD.duoPairs({ roleA: 'MIDDLE', roleB: 'JUNGLE', poolA: [rare.champion, common.champion], limit: 100, blank: true })).pairs.map(p => p.a); };
            const without = await run('0'), withFilter = await run('30');
            rr.value = '0';
            return { rare: rare.champion, freq: rare.freq, common: common.champion, without: [...new Set(without)], withFilter: [...new Set(withFilter)] };
        })()`);
        R.ok('V1: a pool champion under Role Freq is dropped (it was kept with a pool)', v1.skip || (v1.without.includes(v1.rare) && !v1.withFilter.includes(v1.rare) && v1.withFilter.includes(v1.common)), v1);

        // ---- pairEdges: the edge of exactly the pairs you name, equal to the ranked list's number
        const pe = await h.ev(`(async () => {
            const d = await DD.duoPairs({ roleA: 'MIDDLE', roleB: 'JUNGLE', limit: 5, blank: true });
            const want = d.pairs.slice(0, 3).map(p => ({ a: p.a, b: p.b }));
            const r = await DD.pairEdges({ roleA: 'MIDDLE', roleB: 'JUNGLE', pairs: [...want, { a: 'NoSuchChamp', b: want[0].b }] });
            return { n: r.pairs.length, same: r.pairs.every((x, i) => Math.abs(x.edge - d.pairs[i].edge) < 1e-12) };
        })()`);
        R.ok('V1: DD.pairEdges gives the list\'s edge for each named pair and skips pairs without data', pe.n === 3 && pe.same, pe);

        // ---- V2: a locked duo champion is its side's only candidate
        const v2 = await h.ev(`(async () => {
            const slot = document.querySelector("[data-side='left'][data-role='MIDDLE']");
            const before = (await DD.duoPairs({ roleA: 'MIDDLE', roleB: 'JUNGLE', limit: 200 })).pairs.map(p => p.a);
            slot.dataset.champion = 'Ahri';
            const d = await DD.duoPairs({ roleA: 'MIDDLE', roleB: 'JUNGLE', limit: 200 });
            delete slot.dataset.champion;
            return { before: [...new Set(before)].length, locked: d.lockedA, as: [...new Set(d.pairs.map(p => p.a))], n: d.pairs.length, candidatesA: d.candidatesA };
        })()`);
        R.ok('V2: with Ahri locked at Mid every pair has Ahri (many mids without)', v2.before > 3 && v2.locked === 'Ahri' && v2.as.length === 1 && v2.as[0] === 'Ahri' && v2.n > 0 && v2.candidatesA === 1, v2);

        // ---- V8: best third = own strength over the role mean + synergy with both
        const v8 = await h.ev(`(async () => {
            const d = await DD.duoPairDetail({ a: 'Ahri', roleA: 'MIDDLE', b: 'LeeSin', roleB: 'JUNGLE' });
            const t = d.thirds;
            return { n: t.length, sorted: t.every((x, i) => i === 0 || t[i - 1].score >= x.score), formula: t.every(x => Math.abs(x.score - (x.strength + x.syn)) < 1e-12 && Math.abs(x.syn - (x.withA + x.withB)) < 1e-12), differs: t.some((x, i) => i && x.syn > t[i - 1].syn + 1e-9) };
        })()`);
        R.ok('V8: thirds sorted by (Exp WR - role mean) + both synergies, and that is not the synergy order', v8.n > 3 && v8.sorted && v8.formula && v8.differs, v8);

        // ---- V4: below Min Games the matchup page shows the effect but "Exp WR here" is what the draft counts (no effect)
        await h.ev(`document.getElementById('min-games-filter').value = '4000'; document.getElementById('min-games-filter').dispatchEvent(new Event('input', { bubbles: true })); 1`);
        const v4 = await h.ev(`(async () => {
            const base = await DD.championData('Ahri', 'MIDDLE');
            const opp = (await DD.tierData()).rows.filter(r => r.role === 'MIDDLE' && r.champion !== 'Ahri').map(r => r.champion);
            for (const o of opp) {
                const d = await DD.championData('Ahri', 'MIDDLE', o);
                if (d.vs && d.vs.low && d.vs.games > 0 && Math.abs(d.vs.mean) > 1e-4) return { low: true, exp: d.vs.exp, wr: d.roles.MIDDLE.wr, mean: d.vs.mean, ref: d.roles.MIDDLE.ref, games: d.vs.games };
            }
            return { low: false, minGames: base.minGames };
        })()`);
        R.ok('V4: a lane pair under Min Games: Exp WR here = Ahri\'s own Exp WR (the draft gives the pair no weight), not wr + the low-sample effect', v4.low && Math.abs(v4.exp - v4.wr) < 1e-6 && v4.ref > 0.3 && v4.ref < 0.7, v4);
        await h.ev(`document.getElementById('min-games-filter').value = '0'; document.getElementById('min-games-filter').dispatchEvent(new Event('input', { bubbles: true })); 1`);

        // ---- D1 / mini window: rows carry the role average and the chance above it
        await h.ev(`document.getElementById('rec-tab-btn').click(); document.querySelector("[data-side='left'][data-role='MIDDLE'] .suggest-btn").click(); 1`);
        await h.waitFor(`document.querySelectorAll('#recommendation-list li[data-champion-name]').length > 3`, 15000);
        const mini = await h.ev(`DD.miniDraftData().then(d => ({ n: d.rows.length, ok: d.rows.every(r => r.ref > 0.3 && r.ref < 0.7 && r.pAvg >= 0 && r.pAvg <= 1), tip: d.rows[0] && d.rows[0].tip }))`);
        R.ok('D1: mini rows carry ref and pAvg; the tooltip labels the SD', mini.n > 0 && mini.ok && /\(1 SD\)/.test(mini.tip), mini);
        const gp = await h.ev(`DD.gamePlan('Ahri', 'MIDDLE').then(p => ({ ref: p.ref, pAvg: p.pAvg, expWr: p.expWr }))`);
        R.ok('D1: the game plan carries the role average and the chance above it', gp.ref > 0.3 && gp.ref < 0.7 && gp.pAvg >= 0 && gp.pAvg <= 1, gp);

        // ---- D1 / D12: pool planner: gaps are 1 point under the role average, the column is "Faced"
        await h.waitFor(`Array.isArray(DD.myPool()) && DD.myPool().length >= 2`, 10000);
        await h.ev(`DD.showView('tierlist'); 1`);
        await h.waitFor(`!!document.querySelector('#tierlist-root .tl-tab[data-tab="pool"]')`, 8000);
        await h.ev(`document.querySelector('#tierlist-root .tl-tab[data-tab="pool"]').click(); 1`);
        await h.ev(`document.querySelector('#tierlist-root .tl-role[data-role="MIDDLE"]').click(); 1`);
        await h.waitFor(`!!document.querySelector('#tl-body .pp-steps')`, 20000);
        const P = await h.ev(`DDPool.plan('MIDDLE').then(p => ({ ref: p.ref, gapWr: p.gapWr, gaps: p.gaps.map(g => g.mine), html: document.getElementById('tl-body').textContent }))`);
        R.ok('D1: the gap rule is role mean - 1 pt, every listed gap is below it', Math.abs(P.gapWr - (P.ref - 0.01)) < 1e-12 && P.gaps.every(x => x < P.gapWr), P);
        R.ok('D12: the planner says "Faced" and explains it; no 49%', !/Seen/.test(P.html) && (!P.gaps.length || /Faced/.test(P.html)) && !/below 49%/.test(P.html), P.html.slice(0, 300));

        const errs = h.logs.filter(l => /Uncaught|TypeError|ReferenceError/.test(l));
        R.ok('no uncaught errors', errs.length === 0, errs);
    } catch (e) { R.ok('test ran', false, String(e && e.stack || e)); }
    R.finish();
})();
