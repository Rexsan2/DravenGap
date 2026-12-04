// Maths audit 2026-11-05, fixer PERIODS (T1-T14, V7, V9): time periods, Adaptive, reference containment, the patch trend, tiers.
//  - T1  Adaptive champion win rates: GLS over the patches' covariance; never worse than the current patch alone; honest games
//  - T4  an unexplained 2-point move is followed (smooth down-weighting), a huge one still ends the window
//  - T13 the refitted drift / change constants
//  - T6  Last N: effective games include the between-patch variance
//  - T14 pairs pooled one part at a time (growing name index), up to 10 patches
//  - T7  day windows include every patch that overlaps them
//  - T5  plus brackets have their own tier floor
//  - T3  reference containment by time + the data guard
//  - T8  two snapshots of the same games are never pooled, and give no trend
//  - T2  the trend compares own snapshots against their role averages
//  - V7  tier list: P(shown tier) on hover, "~" for unsure rows
//  - V9  patch-day card: the trend of the role you play
const H = require('../lib/renderer-harness');
const { fixture } = require('../lib/common');
const R = H.results();

const stats = JSON.parse(fixture('data/champion_stats_patch_platplus.json'));
const idb = body => `(async () => { const db = await new Promise((res, rej) => { const r = indexedDB.open('draftdiff-datasets'); r.onsuccess = () => res(r.result); r.onerror = rej; });
    const put = (store, rec) => new Promise((res, rej) => { const tx = db.transaction(store, 'readwrite'); tx.objectStore(store).put(rec); tx.oncomplete = res; tx.onerror = rej; });
    ${body} })()`;
// your games: Ahri (103) 4x as Support, once Mid
const games = [...Array(4).fill('SUPPORT'), 'MIDDLE'].map((role, i) => ({ championId: 103, queueId: 420, win: i % 2 === 0, gameId: 7000 + i, role }));
const personal = { summoner: { name: 'TestOwner' }, games, mastery: {} };

(async () => {
    try {
        const h = await H.boot({ size: [1400, 900], settings: { timePeriod: 'patch', rank: 'platinum_plus' }, ipc: {
            'get-personal-stats': () => personal,
            'patch:notes': (e, req) => ({ ok: true, patch: req && req.patch || '16.19', url: '', champions: { Ahri: { name: 'Ahri', kind: 'buff', context: '', changes: [{ attr: 'Q damage', before: '40', after: '50', dir: 1 }] } } })
        } });
        await h.waitFor(`document.querySelectorAll('.champion-tile').length > 50 && !!window.DD && !!DD.periodsMath && !!DD.adaptive`, 30000);

        // ---------- T13 constants ----------
        const K = await h.ev(`({ d: DD.periodsMath.DRIFT, c: DD.periodsMath.CHANGE_PRIOR, pairMax: DD.periodsMath.PAIR_MAX })`);
        R.ok('T13: drift refit (wobble 0.074, walk 0.065 pt²), nerf -0.90 (sd 0.85), buff +0.69 (sd 0.69), adjust kept',
            Math.abs(K.d.wobble - 0.074e-4) < 1e-12 && Math.abs(K.d.walk - 0.065e-4) < 1e-12 && K.c.nerf.m === -0.009 && K.c.nerf.sd === 0.0085 && K.c.buff.m === 0.0069 && K.c.buff.sd === 0.0069 && K.c.adjust.sd === 0.01, K);

        // ---------- T1 GLS ----------
        const g = await h.ev(`(() => {
            const M = DD.periodsMath;
            const two = M.gls([0.5, 0.52], [[1e-4, 0], [0, 1e-4]]);
            const corr = M.gls([0.5, 0.52], [[1e-4, 0.5e-4], [0.5e-4, 1e-4]]);
            const row = (g, wr) => ({ champion: 'X', role: 'MIDDLE', games: g, win_rate: wr, pick_rate: 0.05, role_frequency: 0.95 });
            const parts = (gs, wrs) => gs.map((g, i) => ({ patch: '16.' + (19 - i), age: i, totalGames: 1e6, statsList: [row(g, wrs[i])] }));
            const at10k = DD.adaptive.championStats(parts([10000, 10000, 10000, 10000, 10000], [0.5, 0.5, 0.5, 0.5, 0.5]), () => null).statsList[0];
            // random windows: games, win rates, notes (buff / nerf / none / no notes), gaps: the GLS never claims less certainty than... the
            // current patch alone: Var = q/games <= q0/g0
            let worst = -1, seed = 7; const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
            for (let n = 0; n < 300; n++) {
                const k = 2 + Math.floor(rnd() * 4), gs = [], wrs = [];
                for (let i = 0; i < k; i++) { gs.push(Math.round(500 + rnd() * 60000)); wrs.push(0.46 + rnd() * 0.08); }
                const kinds = [null, undefined, { kind: 'buff' }, { kind: 'nerf' }, { kind: 'adjust' }];
                const notes = gs.map(() => kinds[Math.floor(rnd() * kinds.length)]);
                const ps = gs.map((gg, i) => ({ patch: 'p' + i, age: i + (i > 1 && rnd() < 0.3 ? 1 : 0), totalGames: 1e6, statsList: [row(gg, wrs[i])] }));
                for (let i = 1; i < ps.length; i++) ps[i].age = Math.max(ps[i].age, ps[i - 1].age + 1);
                const r = DD.adaptive.championStats(ps, (c, newer) => notes[ps.findIndex(p => p.patch === newer)]).statsList[0];
                const vr = r.win_rate * (1 - r.win_rate) / r.games, v0 = wrs[0] * (1 - wrs[0]) / gs[0];
                worst = Math.max(worst, vr / v0 - 1 - 0.5 / r.games);
            }
            return { two, corr, at10k, worst };
        })()`);
        R.ok('GLS: two independent equal patches halve the variance; correlated ones less so', Math.abs(g.two.variance - 0.5e-4) < 1e-12 && Math.abs(g.two.est - 0.51) < 1e-12 && g.corr.variance > 0.7e-4, g);
        R.ok('T1: 5 x 10,000 games: the games shown are what the patches are worth (~19,900, not the old 29,711)', g.at10k.games > 17000 && g.at10k.games < 23000 && g.at10k.window_patches === 5, g.at10k);
        R.ok('T1: over 300 random windows the GLS is never less certain... than the current patch alone (Var <= q0/g0)', g.worst <= 1e-9, g.worst);

        // ---------- T4 ----------
        const j = await h.ev(`(() => {
            const row = (g, wr) => ({ champion: 'X', role: 'MIDDLE', games: g, win_rate: wr, pick_rate: 0.05, role_frequency: 0.95 });
            const parts = (g, wrs) => wrs.map((w, i) => ({ patch: '16.' + (19 - i), age: i, totalGames: 1e6, statsList: [row(g, w)] }));
            const run = (g, wrs) => DD.adaptive.championStats(parts(g, wrs), () => null).statsList[0];
            return { two: run(10000, [0.52, 0.5, 0.5, 0.5, 0.5]), huge: run(3000, [0.59, 0.5, 0.5, 0.5, 0.5]), none: run(10000, [0.5, 0.5, 0.5, 0.5, 0.5]) };
        })()`);
        R.ok('T4: a +2-point move the notes don\'t explain lags by < 0.5 points at 10,000 games a patch (was 1.33)', 0.52 - j.two.win_rate < 0.005 && j.two.window_patches === 5, j.two);
        R.ok('T4: a +9-point jump still ends the window at the current patch', j.huge.window_patches === 1 && Math.abs(j.huge.win_rate - 0.59) < 1e-12, j.huge);

        // ---------- T6 ----------
        const c = await h.ev(`(() => {
            const M = DD.periodsMath, row = (wr, g) => ({ champion: 'X', role: 'MIDDLE', games: g, win_rate: wr, pick_rate: 0.05, role_frequency: 1 });
            const three = M.combineChampionStats([0, 1, 2].map(() => ({ totalGames: 1e6, statsList: [row(0.5, 10000)] }))).statsList[0];
            const onlyNow = M.combineChampionStats([{ totalGames: 1e6, statsList: [row(0.5, 8000)] }, { totalGames: 1e6, statsList: [] }]).statsList[0];
            const onlyOld = M.combineChampionStats([{ totalGames: 1e6, statsList: [] }, { totalGames: 1e6, statsList: [row(0.5, 8000)] }]).statsList[0];
            return { three, onlyNow, onlyOld, floor: (M.DRIFT.wobble + M.DRIFT.walk) / 2 };
        })()`);
        const want3 = 0.25 / (0.25 / 30000 + c.floor * (1 - 2 / 3 + 1 / 3));
        R.ok('T6: 3 patches x 10,000 games: effective games q / (q/G + tau_b² (1 - 2 v_c + sum v²)), games played kept', Math.abs(c.three.games - want3) < 1e-6 && c.three.games_played === 30000 && c.three.games < 30000, c.three);
        R.ok('T6: a combo only in the current patch keeps its games; one only in an older patch counts less', Math.abs(c.onlyNow.games - 8000) < 1e-6 && c.onlyOld.games < 8000, { now: c.onlyNow.games, old: c.onlyOld.games });

        // ---------- T14 ----------
        const p = await h.ev(`(() => {
            const M = DD.periodsMath, K = (a, ra, b, rb, rel) => JSON.stringify([a, ra, b, rb, rel]);
            const m1 = new Map([[K('A', 'MIDDLE', 'B', 'MIDDLE', 'enemy'), { win_rate: 0.5, delta2: 0.01, total_games: 400 }]]);
            const m2 = new Map([[K('A', 'MIDDLE', 'B', 'MIDDLE', 'enemy'), { win_rate: 0.5, delta2: 0.03, total_games: 400 }],
                                [K('C', 'TOP', 'D', 'TOP', 'enemy'), { win_rate: 0.5, delta2: 0.02, total_games: 300 }]]);
            const cols = [m1, m2].map(m => DD.adaptive.toCols(m, m.size));
            const pool = M.pairPool(() => 10);
            pool.add(cols[0], 0, false); pool.add(cols[1], 1, false);   // part 2 brings new names: the index grows
            const grown = DD.adaptive.toMap(pool.result()), plain = DD.adaptive.toMap(M.poolCols(cols));
            const ab = K('A', 'MIDDLE', 'B', 'MIDDLE', 'enemy'), cd = K('C', 'TOP', 'D', 'TOP', 'enemy');
            return { ab: grown.get(ab), cd: grown.get(cd), pab: plain.get(ab), pcd: plain.get(cd), n: grown.size };
        })()`);
        R.ok('T14: pooling one part at a time (names added later) equals pooling all at once', p.n === 2 && p.ab.total_games === p.pab.total_games && Math.abs(p.ab.delta2 - p.pab.delta2) < 1e-12 && p.cd.total_games === 300 && p.ab.patches === 2, p);
        R.ok('T14: pairs may reach back up to 10 saved patches of the season', K.pairMax === 10);

        // ---------- T7 ----------
        const d = await h.ev(`({ d7: DD.periodsMath.dayPeriodPatches('d7'), d14: DD.periodsMath.dayPeriodPatches('d14'), d30: DD.periodsMath.dayPeriodPatches('30') })`);
        // harness metadata: the current patch is 30 x 120,000 / 900,000 = 4 days old
        R.ok('T7: 4 days into 16.19, Last 7 / 14 Days include 16.18 (they overlap it); 30 days reach 16.17', JSON.stringify(d.d7) === '["16.19","16.18"]' && JSON.stringify(d.d14) === '["16.19","16.18"]' && JSON.stringify(d.d30) === '["16.19","16.18","16.17"]', d);

        // ---------- T5 ----------
        const r5 = await h.ev(`({ f: DD.periodsMath.refRankFloor('emerald_plus'), p: DD.periodsMath.refRankFloor('platinum_plus'), g: DD.periodsMath.refRankFloor('gold_plus'),
            ref: DD.periodsMath.chooseReference('patch', 'emerald_plus', { patch_all: 1000, patch_emerald_plus: 200 }) })`);
        R.ok('T5: plus brackets have their tier floor; a narrow Emerald+ borrows from its own 30 days, not All ranks', r5.f === 5 && r5.p === 4 && r5.g === 3 && r5.ref && r5.ref.timePeriod === '30' && r5.ref.rank === 'emerald_plus', r5);

        // ---------- T3 ----------
        const r3 = await h.ev(`(() => {
            const M = DD.periodsMath, t = { totalGames: 3000, last_updated_utc: '2026-10-20T06:00:00' };
            const early = { totalGames: 7000, last_updated_utc: '2026-10-15T06:00:00' }, late = { totalGames: 7000, last_updated_utc: '2026-10-21T06:00:00' };
            const ended = { totalGames: 7000, last_updated_utc: '2026-10-15T06:00:00', patchEnded: true }, small = { totalGames: 2000, last_updated_utc: '2026-10-21T06:00:00' };
            const T = new Map(), Rf = new Map(), Rbad = new Map();
            for (let i = 0; i < 1000; i++) { T.set('k' + i, { total_games: 100 }); Rf.set('k' + i, { total_games: i < 5 ? 50 : 300 }); Rbad.set('k' + i, { total_games: i < 30 ? 50 : 300 }); }
            return { early: M.referenceSnapshotContains(t, early), late: M.referenceSnapshotContains(t, late), ended: M.referenceSnapshotContains(t, ended), small: M.referenceSnapshotContains(t, small),
                ok: M.referenceContainsTarget(T, Rf), bad: M.referenceContainsTarget(T, Rbad) };
        })()`);
        R.ok('T3: a larger reference saved BEFORE the target is refused; saved after, or after its patch ended, is used', !r3.early && r3.late && r3.ended && !r3.small, r3);
        R.ok('T3: data guard: 0.5% of keys with more target games passes, 3% is refused', r3.ok && !r3.bad, r3);

        // ---------- T2 ----------
        const t2 = await h.ev(`(() => {
            const M = DD.periodsMath, rows = (a, b) => [{ champion: 'A', role: 'MIDDLE', games: a[0], win_rate: a[1] }, { champion: 'B', role: 'MIDDLE', games: b[0], win_rate: b[1] }];
            const prev = M.trendSnapshot(rows([30000, 0.540], [900000, 0.5162]), 0);
            // day 1: the whole bracket fell 0.5 points; A kept its place against the role average
            const shift = M.trendSnapshot(rows([2000, 0.535], [60000, 0.5112]), 0);
            const moved = M.trendSnapshot(rows([30000, 0.510], [900000, 0.5162]), 0);
            const t = { prevPatch: '16.18', prevData: '16.18', curPatch: '16.19', prev, notes: null, steps: 1 };
            return { shift: M.patchTrendCompute(shift, t, 'A', 'MIDDLE'), moved: M.patchTrendCompute(moved, t, 'A', 'MIDDLE'),
                nerfed: M.patchTrendCompute(moved, { ...t, notes: { A: { kind: 'nerf' } } }, 'A', 'MIDDLE'),
                same: M.patchTrendCompute({ ...moved, dataPatch: '16.18' }, t, 'A', 'MIDDLE'), mPrev: prev.means.MIDDLE, mShift: shift.means.MIDDLE,
                strict: DD.evidence(0.009, 0.0035, { minDiff: 0.0075, nTests: 170 }).real, single: DD.evidence(0.009, 0.0035, { minDiff: 0.0075 }).real };
        })()`);
        const relShift = (0.535 - t2.mShift) - (0.540 - t2.mPrev);
        R.ok('T2: a bracket-wide drop is not a champion move: d is measured from each patch\'s role average, no flag', Math.abs(t2.shift.raw - relShift) < 1e-12 && Math.abs(t2.shift.raw) < 0.002 && !t2.shift.flag, t2.shift);
        R.ok('T2: a real -3-point move is flagged; the shown change is shrunk toward 0 but keeps its sign', t2.moved.flag && t2.moved.raw < -0.025 && t2.moved.d < 0 && Math.abs(t2.moved.d) < Math.abs(t2.moved.raw), t2.moved);
        R.ok('T2: a champion in the notes shrinks less (the change prior is wider)', Math.abs(t2.nerfed.d) > Math.abs(t2.moved.d), { nerfed: t2.nerfed.d, plain: t2.moved.d });
        R.ok('T8: the same games on both sides (data patch = previous patch) give no trend', t2.same === null);
        R.ok('T2: the movers list (170 rows) needs more than one ▲/▼', t2.single && !t2.strict, t2);

        // ---------- T8 in the app: a snapshot saved under 16.18 that holds 16.17's games ----------
        const entry = (p, extra) => `await put('archive', { key: '${p}|platinum_plus', patch: '${p}', rank: 'platinum_plus', enc: 'raw', stats: new Blob([${JSON.stringify(JSON.stringify(stats))}]),
            matchups: new Blob(['{}']), bytes: 100, totalGames: 100000, savedAt: Date.now(), source: 'scraped', last_updated_utc: new Date(Date.now() - 864e6).toISOString(), ${extra} });`;
        await h.ev(idb(`${entry('16.18', "dataPatch: '16.17', totalGames: 120000")} ${entry('16.17', 'patchEnded: true')} return 1;`));
        await h.ev(`window.__before = 1; location.reload(); 1`);
        await h.waitFor(`!window.__before && document.querySelectorAll('.champion-tile').length > 50 && !!window.DD && !!DD.periodsMath`, 40000);
        await h.waitFor(`[...document.getElementById('time-period-select').options].some(o => o.value === 'last3')`, 10000);
        const dd = await h.ev(`DD.periodsMath.dedupeDataPatches(['16.19', '16.18', '16.17'], 'platinum_plus')`);
        R.ok('T8: two snapshots of 16.17\'s games: the larger one is kept, the other left out', JSON.stringify(dd.keep) === '["16.19","16.18"]' && dd.dropped.length === 1 && dd.dropped[0].patch === '16.17' && dd.dropped[0].dataPatch === '16.17', dd);
        await h.ev(`(() => { const s = document.getElementById('time-period-select'); s.value = 'last3'; s.dispatchEvent(new Event('change')); return 1; })()`);
        await h.waitFor(`/Patches/.test(document.getElementById('patch-info').textContent)`, 25000);
        const l3 = await h.ev(`(async () => { const d = await DD.adaptive.load('last3', 'platinum_plus'); return { patches: d.info.patches, dropped: d.info.dropped, total: d.info.partsTotal, tip: document.getElementById('patch-info').title,
            chip: (document.querySelector('#rec-prov .dg-prov') || {}).textContent || '' }; })()`);
        R.ok('T8: Last 3 pools 16.19 + 16.18 only and says what was left out', JSON.stringify(l3.patches) === '["16.19","16.18"]' && /Left out: 16\.17/.test(l3.tip), l3);
        R.ok('T9: the data chip counts the games of every pooled patch', l3.total === 120000 + 120000 && /240k games/.test(l3.chip), l3);
        await h.ev(`(() => { const s = document.getElementById('time-period-select'); s.value = 'patch'; s.dispatchEvent(new Event('change')); return 1; })()`);
        await h.sleep(800);

        // ---------- V7 ----------
        await h.ev(`DD.showView('tierlist'); 1`);
        await h.waitFor(`document.querySelectorAll('#tierlist-root .tl-row').length > 20`, 20000);
        const v7 = await h.ev(`(() => { const t = [...document.querySelectorAll('#tierlist-root .tl-tier')]; return { n: t.length, sure: t.filter(x => /: (<1%|>99%|\\d+%) sure/.test(x.title)).length,
            unsure: t.filter(x => x.classList.contains('tl-unsure')).length, sample: t.slice(0, 3).map(x => x.title) }; })()`);
        R.ok('V7: every tier says how sure it is on hover', v7.n > 20 && v7.sure + v7.unsure >= v7.n && v7.sure > 0, v7);
        R.ok('V7: some tiers are marked unsure (~)', v7.unsure > 0 && v7.unsure < v7.n, v7);
        await h.ev(`DD.showView('draft'); 1`);

        // ---------- V9 ----------
        await h.waitFor(`!!DD.myRoleGames && !!DD.myRoleGames('Ahri') && DD.myRoleGames('Ahri').SUPPORT === 4`, 15000);
        const mine = await h.ev(`DD.myRoleGames('Ahri')`);
        R.ok('V9: your games per role on a champion', mine && mine.SUPPORT === 4 && mine.MIDDLE === 1, mine);
        await h.waitFor(`!!(window.DDPatchNotes && DDPatchNotes.all()) && Array.isArray(DD.myPool()) && DD.myPool().includes('Ahri')`, 15000);
        await h.ev(`DD.patchDay.show()`);
        await h.waitFor(`!!document.querySelector('#patch-day-modal .pd-row[data-hub="Ahri"]')`, 10000);
        const pd = await h.ev(`(() => { const r = document.querySelector('#patch-day-modal .pd-row[data-hub="Ahri"]'); return r ? { role: r.dataset.role, text: r.textContent.replace(/\\s+/g, ' ').slice(0, 200) } : null; })()`);
        R.ok('V9: the patch-day card uses the role you play Ahri in (Support), not her most-played role (Mid)', pd && pd.role === 'SUPPORT', pd);

        R.ok('no uncaught errors', !h.logs.some(l => /Uncaught|TypeError|ReferenceError/.test(l)), h.logs.filter(l => /Uncaught|TypeError|ReferenceError/.test(l)).slice(-6));
    } catch (e) { R.ok('exception', false, e.stack); }
    R.finish();
})();
