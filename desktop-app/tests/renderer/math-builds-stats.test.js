// Maths audit 2026-11-05, Builds statistics (fixer BUILDS), in the real window on the saved Coachless fixture (16.18, Ahri / Quinn / Thresh):
//  B2 pick-rate-dependent prior (rare rows are shrunk toward their bin's mean, PP >= 90% rows mostly stay), B3 secondary runes toward their
//  row's mean and the 3% minimum as a share of the tree, B4 between-patch term against the current patch (more patches never make a row
//  surer), B5 starters use the pre-game noise 1.0, B6 one keystone / spells choice, B9 PP hidden for 90%+ pre-game choices and written
//  with DD.fmtPP, B15 the item set carries adjusted WPA (raw kept).
const H = require('../lib/renderer-harness');
const { fixture } = require('../lib/common');
const R = H.results();
const base = JSON.parse(fixture('data/coachless_builds_16.18.json'));

(async () => {
    try {
        const h = await H.boot({ meta: H.makeMeta(new Date().toISOString(), '16.20.1'), settings: { timePeriod: 'patch', rank: 'platinum_plus' } });
        await h.waitFor(`document.querySelectorAll('.champion-tile').length > 50 && !!window.DD && !!DD.buildsMath && !!DD.buildsMath.bvPriors`, 40000);
        const out = await h.ev(`(() => {
            const M = DD.buildsMath, ds = ${JSON.stringify(base)};
            const res = {};
            // ---- B2: priors by pick rate, over every item table of the fixture
            let old90 = 0, kept90 = 0, rareShift = [], rareMu = [];
            for (const rec of Object.values(ds.champions)) for (const t of ['legendaries', 'components', 'boots']) for (const rows of Object.values(rec.items[t] || {})) {
                const pri = M.bvPriors(rows, t);
                for (const r of rows) {
                    const o = M.bvPP(r, t, r.buys), n = M.bvPP(r, t, r.buys, rows);
                    if (o.pp >= 0.9) { old90++; if (n.pp >= 0.9) kept90++; }
                    if (r.pickRate < 0.02 && pri.at(r.pickRate).mu < 0) rareShift.push(n.mean - o.mean);
                }
                rareMu.push(pri.at(0.005).mu);
            }
            res.old90 = old90; res.kept90 = kept90; res.rareShift = rareShift.length ? rareShift.reduce((a, b) => a + b, 0) / rareShift.length : null; res.nRare = rareShift.length;
            res.muSpread = [Math.min(...rareMu), Math.max(...rareMu)];
            // a hand-made table: common rows at +0.2, rare rows clearly worse, so the prior mean of the rare bin is negative
            const mk = (id, pick, wpa, buys) => ({ id, wpa, buys, pickRate: pick, preBuyWp: 0.5, winRate: 0.5 + wpa });
            const tbl = [mk(1, 0.3, 0.002, 90000), mk(2, 0.25, 0.002, 75000), mk(3, 0.2, 0.002, 60000), mk(4, 0.12, 0.0015, 36000),
                mk(5, 0.008, -0.012, 3000), mk(6, 0.007, -0.010, 2600), mk(7, 0.006, -0.011, 2200), mk(8, 0.005, -0.009, 1800), mk(9, 0.004, -0.013, 1500),
                mk(10, 0.003, 0.000, 900)];
            const q10 = M.bvPP(tbl[9], 'legendaries', 900, tbl), q10flat = M.bvPP(tbl[9], 'legendaries', 900);
            res.hand = { mean: q10.mean, flat: q10flat.mean, muRare: M.bvPriors(tbl, 'legendaries').at(0.003).mu, muCommon: M.bvPriors(tbl, 'legendaries').at(0.3).mu };
            // a table of 2 rows: constants
            const small = [tbl[0], tbl[4]]; res.smallMu = M.bvPriors(small, 'legendaries').at(0.3).mu;
            // ---- B3: runes toward their row's mean
            const ahri = ds.champions['Ahri|MIDDLE'], det = ahri.runes.byKeystone[8112], row = det.secondarySubRunes[8200].rowOnes;
            const rare = row.find(r => r.id === 8275);
            res.rune = { raw: rare.wpa, withRow: M.bvPP(rare, 'runes', rare.games, row).mean, flat: M.bvPP(rare, 'runes', rare.games).mean, rowMean: M.bvPriors(row, 'runes').at(0.5).mu };
            // every chosen secondary rune holds 3%+ of its tree's games, or 1%+ with 1,000+ games (when a candidate does)
            const picks = [];
            for (const [key, rec] of Object.entries(ds.champions)) {
                if (!rec.runes) continue;
                for (const id of Object.keys(rec.runes.byKeystone || {})) {
                    const rp = M.bvBuildRunePage(rec, { keystone: id });
                    if (!rp.page) continue;
                    const trees = rec.runes.byKeystone[id].secondarySubRunes[rp.secTree], tg = M.bvTreeGames(trees);
                    const chosen = rp.page.selectedPerkIds.slice(4, 6);
                    const games = chosen.map(c => { for (const g of Object.values(trees)) { const r = g.find(x => Number(x.id) === c); if (r) return r.games; } return 0; });
                    picks.push({ key, id, tg, games, shares: games.map(g => g / tg) });
                }
            }
            res.picks = picks;
            // ---- B4
            const parts = (wpas, labels) => wpas.map((w, i) => [10000, w, 0.5, labels[i]]);
            const alt = n => parts(Array.from({ length: n }, (_, i) => (i % 2 ? -0.002 : 0.012)), Array.from({ length: n }, (_, i) => '16.' + (20 - i)));
            // tau_b² of each set is read off the form with no current patch among the parts (= tau²(1 + Σu²)); then the expected new term
            res.between = [2, 3, 5, 8].map(n => { const p = alt(n), far = M.bvBetweenVar(p, 0.66, '16.99'), tau2 = far / (1 + 1 / n); return { n, tau2, got: M.bvBetweenVar(p, 0.66), expect: tau2 * (1 - 1 / n), old: tau2 / n }; });
            res.noLabel = M.bvBetweenVar(alt(5).map(p => p.slice(0, 3)), 0.66);
            // ---- B5
            const st = { wpa: 0.016, preBuyWp: 0.5, buys: 2000 };
            res.starter = M.bvPP(st, 'starter', 2000).pp; res.legend = M.bvPP(st, 'boots', 2000).pp;
            // ---- B6
            const six = [];
            for (const [key, rec] of Object.entries(ds.champions)) {
                const ks = M.bvPickKeystone(rec.runes), rp = M.bvBuildRunePage(rec, {});
                six.push({ key, ks: ks && ks.id, page: rp.keystone ? rp.keystone.id : (rp.needDetail ? 'needDetail' : rp.error) });
            }
            res.six = six;
            // ---- B9 / B15
            res.cellHidden = M.bvPPCell({ pp: 0.5, mean: 0, sd: 0.001, between: 0 }, 'Flash', 224000, 'Games', 'spells', 0.9998);
            res.cellShown = M.bvPPCell({ pp: 0.9999, mean: 0.01, sd: 0.001, between: 0 }, 'Item', 5000, 'Buys', 'legendaries', 0.2);
            res.groups = M.bvRecommendedGroups(ahri).map(([t, rows]) => ({ t, rows: rows.map(r => ({ id: r.id, adj: r.adj, raw: r.rawWpa })) }));
            return res;
        })()`);
        R.ok('B2: a rare row in a table whose rare rows are worse is pulled below its flat posterior (prior mean < 0)',
            out.hand.muRare < -0.003 && out.hand.mean < out.hand.flat - 0.0015 && out.hand.mean < 0 && out.hand.muCommon > 0, out.hand);
        R.ok('B2: a table with fewer than 3 rows in a bin keeps the constants (mean 0)', out.smallMu === 0, out.smallMu);
        R.ok('B2: priors differ between tables on the fixture, and rare rows whose bin mean is negative move down', out.muSpread[0] < 0 && out.muSpread[1] > 0 && out.nRare > 0 && out.rareShift < 0, { spread: out.muSpread, shift: out.rareShift, n: out.nRare });
        R.ok('B2: rows at PP >= 90% mostly stay >= 90%', out.old90 > 20 && out.kept90 / out.old90 >= 0.8, { old: out.old90, kept: out.kept90 });
        R.ok('B3: a rune is shrunk toward its row mean, not toward 0', out.rune.rowMean < 0 && Math.abs(out.rune.withRow - out.rune.rowMean) < Math.abs(out.rune.flat - out.rune.rowMean) + 1e-9 && out.rune.withRow < out.rune.flat, out.rune);
        R.ok('B3: chosen secondary runes hold 3%+ of the tree\'s games (or 1%+ with 1,000+ games)', out.picks.length > 0 && out.picks.every(p => p.shares.every((s, i) => s >= 0.03 || (s >= 0.01 && p.games[i] >= 1000))), out.picks.slice(0, 4));
        R.ok('B4: with labels the term is tau²(1 − 2u_c + Σu²) = tau²(1 − 1/k) for k equal patches, not the old tau²/k (which fell toward 0 as patches were added)',
            out.between.every(b => b.tau2 > 0 && Math.abs(b.got - b.expect) < 1e-12 + b.expect * 1e-6) && out.between[3].got > out.between[3].old * 5, out.between);
        R.ok('B4: without labels the "next games" form is at least as large as with them', out.noLabel >= out.between[2].got * 0.99, { noLabel: out.noLabel, with: out.between[2].got });
        R.ok('B5: a starter (+1.6, 2,000 buys) gets PP 87% with noise 1.0, not 93% with 0.66', Math.abs(out.starter - 0.874) < 0.01, { starter: out.starter });
        R.ok('B6: the champion page keystone is the keystone Apply runes starts with', out.six.every(s => s.page === 'needDetail' || s.page === s.ks), out.six);
        R.ok('B9: a pre-game choice taken in 90%+ of games shows no PP; the PP of other rows uses DD.fmtPP', /<td[^>]*>—<\/td>/.test(out.cellHidden) && />&gt;99%<|>>99%</.test(out.cellShown.replace('&gt;', '>')) , { hidden: out.cellHidden.slice(0, 120), shown: out.cellShown.slice(-60) });
        R.ok('B15: the item set rows carry the adjusted WPA and keep the raw one', out.groups.length > 0 && out.groups.every(g => g.rows.every(r => typeof r.adj === 'number' && typeof r.raw === 'number')) && out.groups.some(g => g.rows.some(r => Math.abs(r.adj - r.raw) > 1e-6)), out.groups.slice(0, 2));
        R.ok('no uncaught errors', !h.logs.some(l => /Uncaught|TypeError|ReferenceError/.test(l)), h.logs.slice(-4));
    } catch (e) { R.ok('exception', false, e.stack); }
    R.finish();
})();
