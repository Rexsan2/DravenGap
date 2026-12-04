// Adaptive Time Period in Builds (free tier per-patch + Coachless premium pooled):
//  - pure math: buildsAdaptivePatches (3 patches max, same season), drift-weighted pooling toward newer patches,
//    item/rune patch-note cutoff with exact post-change pickRate, champion rework cutoff, exact weighted bvPP;
//  - real window (free tier): Adaptive pools up to 3 patches without the old single-patch warning, auto-fetches missing
//    patches, applies item change cutoff + tooltip, cuts off a reworked champion to post-rework patch only, keeps cache
//    distinct from Last 3 patches, and propagates to DD.buildsTables / DD.buildsSummary;
//  - real window (Coachless premium): Adaptive pools in one '16.20+2' request (including matchups), while a reworked
//    champion requests only its post-rework patch ('16.20') and never shows pre-rework pooled data.
const H = require('../lib/renderer-harness');
const { fixture } = require('../lib/common');
const R = H.results();

const base = JSON.parse(fixture('data/coachless_builds_16.18.json'));
const stats = fixture('data/champion_stats_patch_platplus.json');
const clone = o => JSON.parse(JSON.stringify(o));
const ahri = base.champions['Ahri|MIDDLE'];
const overview = (rec, games, mutate) => {
    const r = clone(rec);
    r.games = games;
    delete r.items.components;
    r.items.boots = { all: r.items.boots.all };
    r.runes.byKeystone = {};
    if (mutate) mutate(r);
    return r;
};
const setItem = (rec, id, fields) => {
    for (const slot of Object.values(rec.items.legendaries || {})) {
        const row = (slot || []).find(x => x.id === id);
        if (row) Object.assign(row, fields);
    }
    return rec;
};

const idb = body => `(async () => { const db = await new Promise((res, rej) => { const r = indexedDB.open('draftdiff-datasets'); r.onsuccess = () => res(r.result); r.onerror = rej; });
    const put = (store, rec) => new Promise((res, rej) => { const tx = db.transaction(store, 'readwrite'); tx.objectStore(store).put(rec); tx.oncomplete = res; tx.onerror = rej; });
    ${body} })()`;

(async () => {
    try {
        let premium = false;
        const champCalls = [], detailCalls = [], treeCalls = [];
        const stubTree = { primary: 8100, secondary: 8200, keystones: [], primaryRows: { rowOnes: [], rowTwos: [], rowThrees: [] }, secondaryTrees: [{ tree: 8200, pickRate: 0.6 }], secondaryRows: { rowOnes: [], rowTwos: [], rowThrees: [] }, shards: { offense: [], flex: [], defense: [] } };
        // Patch notes stub: Garen reworked in 16.20; item 3118 (Malignance) nerfed in 16.20; 16.19 and 16.18 quiet
        const patchNotes = {
            '16.20': {
                ok: true, patch: '16.20', url: 'https://example.invalid/26-20',
                champions: {
                    Garen: { name: 'Garen', kind: 'adjust', context: 'Full rework of Garen.', changes: [{ text: 'Q changed', dir: 0 }] }
                },
                items: {
                    Malignance: { name: 'Malignance', id: 3118, kind: 'nerf', context: 'Tone down Malignance.', changes: [{ attr: 'AP', before: '90', after: '80', dir: -1 }] }
                },
                runes: {}
            },
            '16.19': { ok: true, patch: '16.19', url: 'https://example.invalid/26-19', champions: {}, items: {}, runes: {} },
            '16.18': { ok: true, patch: '16.18', url: 'https://example.invalid/26-18', champions: {}, items: {}, runes: {} }
        };

        const h = await H.boot({
            meta: H.makeMeta(new Date().toISOString(), '16.20.1'),
            settings: { timePeriod: 'patch', rank: 'platinum_plus' },
            ipc: {
                'coachless-auth-status': () => ({ signedIn: premium, subscribed: premium, expiresAt: Date.now() + 3600e3 }),
                'coachless-champion': (e, req) => {
                    champCalls.push(req);
                    if (String(req.patch).includes('+') && !premium) return { ok: false, code: 'PREMIUM_REQUIRED', error: 'no premium (test)' };
                    if (req.matchupKey) return { ok: true, record: overview(ahri, String(req.patch).includes('+') ? 6000 : 2000) };
                    if (req.patch === '16.20+2') return { ok: true, record: overview(ahri, 30000) };
                    // 16.20 vs 16.19 vs 16.18: item 3118 (nerfed in 16.20) drops from +0.020 to -0.005; item 3089 (unchanged) rises from 0.000 to +0.012
                    const rec = overview(ahri, 10000, r => {
                        if (req.patch === '16.20') {
                            setItem(r, 3118, { wpa: -0.005, buys: 4000, pickRate: 0.4 });
                            setItem(r, 3089, { wpa: 0.012, buys: 5000, pickRate: 0.25 });
                        } else if (req.patch === '16.19') {
                            setItem(r, 3118, { wpa: 0.020, buys: 4000, pickRate: 0.4 });
                            setItem(r, 3089, { wpa: 0.000, buys: 5000, pickRate: 0.25 });
                        } else {
                            setItem(r, 3118, { wpa: 0.020, buys: 4000, pickRate: 0.4 });
                            setItem(r, 3089, { wpa: 0.000, buys: 5000, pickRate: 0.25 });
                        }
                    });
                    return { ok: true, record: rec };
                },
                'coachless-detail': (e, req) => { detailCalls.push(req); return { ok: true, detail: { items: { components: {}, boots: {} }, runes: { byKeystone: {} } } }; },
                'coachless-rune-tree': (e, req) => { treeCalls.push(req); return { ok: true, tree: stubTree }; },
                'patch:notes': (e, req) => patchNotes[req && req.patch] || { ok: false, error: 'none' }
            }
        });
        H.S.ddVersions = ['16.20.1', '16.19.1', '16.18.1', '16.17.1'];
        const reload = async () => {
            await h.ev(`window.__before = 1`);
            h.w.webContents.reload();
            await h.waitFor(`!window.__before && document.querySelectorAll('.champion-tile').length > 50 && !!window.DD && !!DD.buildsMath`, 40000);
            await h.sleep(500);
        };
        await h.waitFor(`document.querySelectorAll('.champion-tile').length > 50`, 30000);
        await reload();

        // ---------- 1. Pure math checks ----------
        const math = await h.ev(`(() => {
            const M = DD.buildsMath;
            const pNorm = M.adaptivePatches('16.20', ['16.20', '16.19', '16.18', '16.17']);
            const pSeas2 = M.adaptivePatches('17.2', ['17.2', '17.1', '16.24', '16.23']);
            const pSeas1 = M.adaptivePatches('17.1', ['17.1', '16.24', '16.23']);

            const mkDs = (patch, wpaA, buysA, wpaB, buysB) => ({
                schema: 1, patch, rank: 'emerald_plus', source: 'coachless',
                champions: {
                    'Ahri|MIDDLE': {
                        games: 10000,
                        items: {
                            legendaries: {
                                all: [
                                    { id: 3118, wpa: wpaA, buys: buysA, pickRate: buysA / (buysA + buysB), preBuyWp: 0.5, winRate: 0.5 + wpaA },
                                    { id: 3089, wpa: wpaB, buys: buysB, pickRate: buysB / (buysA + buysB), preBuyWp: 0.5, winRate: 0.5 + wpaB }
                                ]
                            }
                        },
                        spells: [{ id: 4, wpa: 0, games: 9500, pickRate: 0.95, preBuyWp: 0.5, winRate: 0.5 }],
                        runes: { keystones: [{ id: 8112, tree: 8100, wpa: 0.005, games: 5000, pickRate: 0.5 }], primaryTrees: [], byKeystone: {} }
                    },
                    'Garen|TOP': {
                        games: 8000,
                        items: { legendaries: { all: [{ id: 3089, wpa: wpaB, buys: buysB, pickRate: 0.5, preBuyWp: 0.5, winRate: 0.5 + wpaB }] } },
                        spells: [], runes: { keystones: [], primaryTrees: [], byKeystone: {} }
                    }
                }
            });
            const rel = ['16.20', '16.19', '16.18'];
            const d20 = mkDs('16.20', -0.005, 4000, 0.012, 6000);
            const d19 = mkDs('16.19', 0.020, 4000, 0.000, 6000);
            const d18 = mkDs('16.18', 0.020, 4000, 0.000, 6000);
            const plain = M.combineBuilds([d20, d19, d18]);
            const adapt = M.combineBuilds([d20, d19, d18], {
                adaptive: true, released: rel, basePatch: '16.20',
                reworkCutPatchOf: ch => (ch === 'Garen' ? '16.20' : null),
                entityCutOf: (type, id) => (type === 'item' && id === 3118 ? { patch: '16.20', kind: 'nerf' } : null)
            });
            // thin current patch (day 1): older patches carry most of the weight
            const d20Thin = mkDs('16.20', 0.012, 200, 0.012, 200);
            const thin = M.combineBuilds([d20Thin, d19, d18], { adaptive: true, released: rel, basePatch: '16.20' });
            // single older patch saved for reworked champion: dropped so pre-rework data is not shown
            const onlyOld = M.combineBuilds([d19], { adaptive: true, released: rel, basePatch: '16.20', reworkCutPatchOf: ch => (ch === 'Garen' ? '16.20' : null) });

            const rowA = adapt.champions['Ahri|MIDDLE'].items.legendaries.all.find(r => r.id === 3118);
            const rowB = adapt.champions['Ahri|MIDDLE'].items.legendaries.all.find(r => r.id === 3089);
            const plainB = plain.champions['Ahri|MIDDLE'].items.legendaries.all.find(r => r.id === 3089);
            const thinB = thin.champions['Ahri|MIDDLE'].items.legendaries.all.find(r => r.id === 3089);
            const ppB = M.bvPP(rowB, 'legendaries', rowB.buys);
            const ppPlainB = M.bvPP(plainB, 'legendaries', plainB.buys);
            return {
                pNorm, pSeas2, pSeas1,
                rowA, rowB, plainB, thinB, ppB, ppPlainB,
                garenGames: adapt.champions['Garen|TOP'].games,
                onlyOldHasGaren: !!onlyOld.champions['Garen|TOP'],
                onlyOldHasAhri: !!onlyOld.champions['Ahri|MIDDLE']
            };
        })()`);

        R.ok('buildsAdaptivePatches: up to 3 patches of the same season, never across season start',
            JSON.stringify(math.pNorm) === '["16.20","16.19","16.18"]' &&
            JSON.stringify(math.pSeas2) === '["17.2","17.1"]' &&
            JSON.stringify(math.pSeas1) === '["17.1"]', math);
        R.ok('changed item (3118 nerfed in 16.20) uses 16.20 only with exact 40% pickRate and _adaptiveCut metadata',
            Math.abs(math.rowA.wpa - (-0.005)) < 1e-9 && math.rowA.buys === 4000 && Math.abs(math.rowA.pickRate - 0.4) < 1e-6 &&
            math.rowA._parts === undefined && math.rowA._adaptiveCut && math.rowA._adaptiveCut.patch === '16.20' && math.rowA._adaptiveCut.used === 1, math.rowA);
        R.ok('unchanged item (3089) weights current patch higher than older patches (above plain 0.004 mean)',
            math.rowB.buys === 18000 && math.rowB._parts.length === 3 &&
            math.rowB._parts[0][4] > math.rowB._parts[1][4] && math.rowB._parts[1][4] > math.rowB._parts[2][4] &&
            Math.abs(math.rowB._parts.reduce((s, p) => s + p[4], 0) - 1) < 1e-9 &&
            math.rowB.wpa > math.plainB.wpa + 0.0005, { adapt: math.rowB.wpa, plain: math.plainB.wpa, wts: math.rowB._parts.map(p => p[4]) });
        R.ok('thin current patch (200 buys vs 10k) leans on older patches cleanly',
            math.thinB._parts[0][4] < 0.05 && math.thinB._parts[1][4] > math.thinB._parts[2][4] && math.thinB.wpa < 0.001,
            { wpa: math.thinB.wpa, wts: math.thinB._parts.map(p => p[4]) });
        R.ok('reworked champion (Garen in 16.20) keeps 16.20 only (8,000 games) and is omitted from older-only datasets',
            math.garenGames === 8000 && !math.onlyOldHasGaren && math.onlyOldHasAhri,
            { garenGames: math.garenGames, onlyOldHasGaren: math.onlyOldHasGaren, onlyOldHasAhri: math.onlyOldHasAhri });
        R.ok('weighted bvPP computes valid posterior and between-patch variance for adaptive rows',
            math.ppB && math.ppB.between > 0 && math.ppB.sd > 0 && math.ppB.between < math.ppPlainB.between,
            { adapt: math.ppB, plain: math.ppPlainB });

        // ---------- 2. Real window: Free tier with Time Period = Adaptive ----------
        // Seed older LoLalytics snapshots so Adaptive appears in Time Period
        const entry = p => `await put('archive', { key: '${p}|platinum_plus', patch: '${p}', rank: 'platinum_plus', enc: 'raw', stats: new Blob([${JSON.stringify(stats)}]), matchups: new Blob(['{}']),
            bytes: 100, totalGames: 5000, savedAt: Date.now(), source: 'scraped', last_updated_utc: new Date(Date.now() - 86400000 * 10).toISOString() });`;
        await h.ev(idb(`${entry('16.19')} ${entry('16.18')} return 1;`));
        await reload();
        await h.ev(`(() => { const s = document.getElementById('time-period-select'); s.value = 'adaptive'; s.dispatchEvent(new Event('change')); return 1; })()`);
        await h.waitFor(`document.getElementById('time-period-select').value === 'adaptive'`, 10000);
        await h.sleep(500);

        champCalls.length = 0;
        await h.ev(`DD.openBuilds('Ahri', 'MIDDLE'); 1`);
        const shownAhri = await h.waitFor(`!!document.querySelector('#builds-body .builds-table') && /30,000 games/.test((document.querySelector('#builds-body .builds-note') || {}).textContent || '')`, 25000);
        await h.sleep(400);
        const ahriUi = await h.ev(`({
            note: (document.querySelector('#builds-body .builds-note') || {}).textContent,
            chip: (document.querySelector('#builds-body .dg-prov') || {}).textContent,
            warn: !!document.querySelector('#builds-body .builds-warn'),
            tip3118: [...document.querySelectorAll('#builds-body td[data-tiphtml]')].map(td => td.dataset.tiphtml).find(t => /Changed in patch 16\\.20/.test(t)) || ''
        })`);
        const ahriPatches = champCalls.filter(c => c.champion === 'Ahri' && !c.matchupKey).map(c => c.patch).sort();
        R.ok('free tier Adaptive: Ahri auto-fetches 3 patches (16.18–16.20), pools 30,000 games, no single-patch warning',
            shownAhri && ahriPatches.join(',') === '16.18,16.19,16.20' &&
            /Adaptive · Patches 16\.18–16\.20 \(pooled\)/.test(ahriUi.note) &&
            /Adaptive · Patches 16\.18–16\.20 \(pooled\)/.test(ahriUi.chip) &&
            !ahriUi.warn && !/Adaptive applies to the draft/.test(ahriUi.note),
            { patches: ahriPatches, note: ahriUi.note, chip: ahriUi.chip });
        R.ok('free tier Adaptive: nerfed item 3118 shows its post-change cutoff note in the WPA tooltip',
            /Changed in patch 16\.20 \(nerf\): Adaptive uses patch 16\.20 only/.test(ahriUi.tip3118), ahriUi.tip3118);

        // Reworked champion (Garen, reworked in 16.20): fetches ONLY 16.20!
        champCalls.length = 0;
        await h.ev(`DD.openBuilds('Garen', 'TOP'); 1`);
        const shownGaren = await h.waitFor(`!!document.querySelector('#builds-body .builds-table') && /rework in 16\\.20/.test((document.querySelector('#builds-body .builds-note') || {}).textContent || '')`, 25000);
        await h.sleep(400);
        const garenPatches = champCalls.filter(c => c.champion === 'Garen' && !c.matchupKey).map(c => c.patch);
        const garenNote = await h.ev(`(document.querySelector('#builds-body .builds-note') || {}).textContent`);
        R.ok('free tier Adaptive: reworked Garen only downloads 16.20 and labels "Adaptive · Patch 16.20 (rework in 16.20)"',
            shownGaren && JSON.stringify(garenPatches) === '["16.20"]' &&
            /Adaptive · Patch 16\.20 \(rework in 16\.20\)/.test(garenNote) && /10,000 games/.test(garenNote),
            { garenPatches, garenNote });

        // DD.buildsTables & DD.buildsSummary follow Adaptive (and cache stays distinct from Last 3 patches)
        const cmp = await h.ev(`(async () => {
            const adAhri = await DD.buildsTables('Ahri', 'MIDDLE');
            const adGaren = await DD.buildsTables('Garen', 'TOP');
            const sumAhri = await DD.buildsSummary('Ahri', 'MIDDLE');
            const s = document.getElementById('time-period-select');
            s.value = 'last3'; s.dispatchEvent(new Event('change'));
            const l3Ahri = await DD.buildsTables('Ahri', 'MIDDLE');
            s.value = 'adaptive'; s.dispatchEvent(new Event('change'));
            const w = (t, id) => (t.legendaries.find(r => r.id === id) || {}).wpa;
            return {
                adPatches: adAhri.patches, garenPatches: adGaren.patches, sumPatches: sumAhri.patches,
                ad3118: w(adAhri, 3118), l33118: w(l3Ahri, 3118),
                ad3089: w(adAhri, 3089), l33089: w(l3Ahri, 3089)
            };
        })()`);
        R.ok('DD.buildsTables / buildsSummary return 3 patches for Ahri, 1 patch for reworked Garen, and stay distinct from Last 3 patches',
            JSON.stringify(cmp.adPatches) === '["16.20","16.19","16.18"]' &&
            JSON.stringify(cmp.sumPatches) === '["16.20","16.19","16.18"]' &&
            JSON.stringify(cmp.garenPatches) === '["16.20"]' &&
            Math.abs(cmp.ad3118 - (-0.005)) < 1e-6 && cmp.l33118 > 0.01 &&
            cmp.ad3089 > cmp.l33089 + 0.0005, cmp);

        // ---------- 3. Real window: Coachless Premium with Time Period = Adaptive ----------
        premium = true;
        await reload();
        await h.ev(`(() => { const s = document.getElementById('time-period-select'); s.value = 'adaptive'; s.dispatchEvent(new Event('change')); return 1; })()`);
        await h.waitFor(`document.getElementById('time-period-select').value === 'adaptive'`, 10000);
        await h.sleep(400);

        champCalls.length = 0; treeCalls.length = 0;
        await h.ev(`DD.openBuilds('Ahri', 'MIDDLE'); 1`);
        const premAhri = await h.waitFor(`/pooled by Coachless/.test((document.querySelector('#builds-body .builds-note') || {}).textContent || '')`, 25000);
        await h.sleep(400);
        const pNote = await h.ev(`(document.querySelector('#builds-body .builds-note') || {}).textContent`);
        const pAhriCalls = champCalls.filter(c => c.champion === 'Ahri' && !c.matchupKey).map(c => c.patch);
        const pTreePatches = treeCalls.filter(c => c.champion === 'Ahri').map(c => c.patch);
        const pTables = await h.ev(`DD.buildsTables('Ahri', 'MIDDLE').then(t => ({ saved: t.saved, patches: t.patches, games: t.games }))`);
        R.ok('premium Adaptive: Ahri sends one pooled request (16.20+2), pooled rune tree, displays "Adaptive · Patches 16.18–16.20 (pooled by Coachless)"',
            premAhri && JSON.stringify(pAhriCalls) === '["16.20+2"]' &&
            pTreePatches.includes('16.20+2') &&
            /Adaptive · Patches 16\.18–16\.20 \(pooled by Coachless\)/.test(pNote) && /30,000 games/.test(pNote) &&
            pTables.saved && JSON.stringify(pTables.patches) === '["16.20","16.19","16.18"]',
            { pAhriCalls, pTreePatches, pNote, pTables });

        // Premium matchup uses pooled 16.20+2 for Ahri
        champCalls.length = 0;
        await h.ev(`DD.openBuilds('Ahri', 'MIDDLE', 'Zed'); 1`);
        const premVs = await h.waitFor(`/Matchup: Ahri vs Zed/.test((document.querySelector('#builds-body .builds-vs-note') || {}).textContent || '')`, 20000);
        const vsCalls = champCalls.filter(c => c.matchupKey).map(c => c.patch);
        R.ok('premium Adaptive: matchup vs Zed uses pooled 16.20+2',
            premVs && JSON.stringify(vsCalls) === '["16.20+2"]', vsCalls);

        // Premium reworked champion (Garen, reworked in 16.20): uses saved 16.20, NEVER requests 16.20+2!
        champCalls.length = 0;
        await h.ev(`DD.openBuilds('Garen', 'TOP'); 1`);
        const premGaren = await h.waitFor(`/Adaptive · Patch 16\\.20 \\(rework in 16\\.20\\)/.test((document.querySelector('#builds-body .builds-note') || {}).textContent || '')`, 20000);
        await h.sleep(400);
        const pGarenCalls = champCalls.filter(c => c.champion === 'Garen').map(c => c.patch);
        R.ok('premium Adaptive: reworked Garen uses 16.20 only (never requests 16.20+2)',
            premGaren && !pGarenCalls.some(p => p.includes('+')), { pGarenCalls });

        R.ok('no uncaught errors', !h.logs.some(l => /Uncaught|TypeError|ReferenceError/.test(l)), h.logs.slice(-6));
    } catch (e) {
        R.ok('exception', false, e.stack || e.message);
    }
    R.finish();
})();
