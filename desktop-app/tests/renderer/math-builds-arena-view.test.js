// Maths audit B7, B10 and B12 (fixer BUILDS), Arena view with the saved LoLalytics pages:
//  B7  partners: "vs apart" is the normalised synergy delta; B10 "Any pick" augments are compared with their own round mix;
//  B12 pick is shown as % of lobbies (LoLalytics' value is picks per 1000 picks), ban as an index.
const H = require('../lib/renderer-harness');
const { APP, fixture } = require('../lib/common');
const P = require(APP + 'arena-parsers');
const R = H.results();
const tier = P.parseTierList(fixture('arena/tier_all.html'));
const ahri = P.parseChampionPage(fixture('arena/ahri_emerald.html'));
const augs = P.parseAugmentMeta(fixture('arena/cdragon_augments.json'));

(async () => {
    try {
        const h = await H.boot({ size: [1400, 900], ipc: {
            'arena:tier-list': () => ({ ok: true, data: tier, fetchedAt: Date.now(), stale: false }),
            'arena:champion': (e, a) => (a.slug === 'ahri' ? { ok: true, data: ahri, fetchedAt: Date.now(), stale: false } : { ok: false, error: 'not found' }),
            'arena:augments': () => ({ ok: true, data: augs, fetchedAt: Date.now(), stale: false }),
            'arena:champ-select': () => ({ ok: true, data: { connected: false }, fetchedAt: Date.now(), stale: false })
        } });
        await h.waitFor(`document.querySelectorAll('.champion-tile').length > 50`, 30000);
        await h.ev(`document.querySelector('#sidebar .sb-item[data-view="arena"]').click(); 1`);
        await h.waitFor(`document.querySelectorAll('#arena-root .arena-list .arena-row').length === 173`, 10000);
        // B12: Renata's pick value -> % of lobbies
        const first = await h.ev(`(() => { const r = document.querySelector('#arena-root .arena-row'); const n = r.querySelectorAll('.arena-num'); return { pick: n[0].textContent, ban: n[1].textContent, tip: n[0].title }; })()`);
        const e0 = tier.champions[0], want = (Math.round(e0.pick * 1.8 * 10) / 10).toFixed(1) + '%';
        R.ok('tier list pick is % of lobbies (pick × 18 / 1000), not the raw index', first.pick === want && first.pick !== e0.pick.toFixed(1) + '%' && /per 1000/.test(first.tip), { first, want, raw: e0.pick });
        R.ok('ban is an index, without a % sign', !/%/.test(first.ban), first);
        await h.ev(`document.querySelector('#arena-root .arena-row[data-cid="103"]').click(); 1`);
        await h.waitFor(`document.querySelectorAll('#arena-root .arena-place').length === 6`, 8000);
        const line = await h.ev(`document.querySelector('#arena-root .arena-statline').textContent`);
        R.ok('the build header says "% of lobbies" and "ban index"', /of lobbies, ban index/.test(line), line);

        // B10: Any pick, prismatic: delta = wr - sum over rounds of share x mean(prismatic, round)
        await h.ev(`document.querySelector('#arena-root [data-rarity="prismatic"]').click(); 1`);
        const shown = await h.ev(`[...document.querySelectorAll('#arena-root .arena-arow:not(.part)')].slice(0, 14).map(r => ({ name: r.title, wr: parseFloat(r.querySelector('.arena-wr').textContent), d: parseFloat(r.querySelector('.arena-delta').textContent) }))`);
        const mean = {}; for (let r = 1; r <= 4; r++) for (const a of ahri.augments.rounds[r]) { const m = mean[a.rarity + r] || (mean[a.rarity + r] = { w: 0, n: 0 }); m.w += a.wr * a.games; m.n += a.games; }
        const expected = id => { let w = 0, n = 0; for (let r = 1; r <= 4; r++) { const o = ahri.augments.rounds[r].find(x => x.id === id), m = mean['prismatic' + r]; if (o && m) { w += o.games * m.w / m.n; n += o.games; } } return n ? w / n : null; };
        const checks = shown.map(s => { const a = ahri.augments.all.find(x => x.name === s.name); const ex = a && expected(a.id); return { name: s.name, shown: s.d, want: ex == null ? null : Math.round((a.wr - ex) * 10) / 10 }; }).filter(c => c.want != null);
        const flatMean = (() => { let w = 0, n = 0; for (const a of ahri.augments.all) if (a.rarity === 'prismatic') { w += a.wr * a.games; n += a.games; } return w / n; })();
        R.ok('Any pick: each prismatic augment is compared with its own round mix', checks.length >= 8 && checks.every(c => Math.abs(c.shown - c.want) <= 0.11), checks.slice(0, 6));
        const differs = shown.filter(s => { const a = ahri.augments.all.find(x => x.name === s.name); return a && Math.abs((a.wr - flatMean) - s.d) > 0.3; }).length;
        R.ok('...which differs from the old rarity-wide mean for some of them (timing of the round)', differs >= 1, { differs, flatMean });

        // B7: partners "vs apart" = the normalised delta (about 0 on average), not the plain one (about +3)
        const parts = await h.ev(`[...document.querySelectorAll('#arena-root .arena-arow.part')].map(r => ({ cid: Number(r.dataset.cid), d: parseFloat(r.querySelector('.arena-delta').textContent) }))`);
        R.ok('partners are listed by the normalised delta and show it', parts.length > 0 && parts.every(p => { const x = ahri.partners.find(y => y.id === p.cid); return x && Math.abs(x.ndelta - p.d) <= 0.06; }), parts.slice(0, 4));
        R.ok('no uncaught errors', !h.logs.some(l => /Uncaught|TypeError|ReferenceError/.test(l)), h.logs.slice(-5));
    } catch (e) { R.ok('exception', false, e.stack); }
    R.finish();
})();
