// Coachless premium in the real window: with a subscribed sign-in, a multi-patch Time Period ("Last 30 days" = 16.18-16.20)
// is ONE Coachless request with a pooled label ('16.20+2', patchAdditions 2) instead of one request per patch + local pooling;
// the provenance says "pooled by Coachless". When Coachless then refuses pooled requests (premium ended: PREMIUM_REQUIRED),
// the app drops to the free per-patch path by itself. Settings > Data shows the sign-in state and the premium download button.
const H = require('../lib/renderer-harness');
const { fixture } = require('../lib/common');
const R = H.results();

const base = JSON.parse(fixture('data/coachless_builds_16.18.json'));
const clone = o => JSON.parse(JSON.stringify(o));
const ahri = base.champions['Ahri|MIDDLE'];
const overview = (games) => { const r = clone(ahri); r.games = games; delete r.items.components; r.items.boots = { all: r.items.boots.all }; r.runes.byKeystone = {}; return r; };

(async () => {
    try {
        let premium = true;
        const champCalls = [], detailCalls = [];
        const h = await H.boot({
            meta: H.makeMeta(new Date().toISOString(), '16.20.1'),
            settings: { timePeriod: '30', rank: 'platinum_plus' },
            ipc: {
                'coachless-auth-status': () => ({ signedIn: premium, subscribed: premium, expiresAt: Date.now() + 3600e3 }),
                'coachless-champion': (e, req) => {
                    champCalls.push(req);
                    if (String(req.patch).includes('+') && !premium) return { ok: false, code: 'PREMIUM_REQUIRED', error: 'premium ended (test)' };
                    return { ok: true, record: overview(String(req.patch).includes('+') ? 30000 : 10000) };
                },
                'coachless-detail': (e, req) => { detailCalls.push(req); return { ok: true, detail: { items: { components: {}, boots: {} }, runes: { byKeystone: {} } } }; }
            }
        });
        H.S.ddVersions = ['16.20.1', '16.19.1', '16.18.1', '16.17.1'];
        const reload = async () => {
            await h.ev(`window.__before = 1`);
            h.w.webContents.reload();
            await h.waitFor(`!window.__before && document.querySelectorAll('.champion-tile').length > 50 && !!window.DD && !!DD.patchLabels`, 40000);
            await h.sleep(500);
        };
        await h.waitFor(`document.querySelectorAll('.champion-tile').length > 50`, 30000);
        await reload();   // Data Dragon's patch list is read at start-up

        // ---- premium: one pooled request ----
        await h.ev(`DD.openBuilds('Ahri', 'MIDDLE'); 1`);
        const shown = await h.waitFor(`!!document.querySelector('#builds-body .builds-table')`, 20000);
        const b = await h.ev(`({ note: document.querySelector('#builds-body .builds-note').textContent, chip: (document.querySelector('#builds-body .dg-prov') || {}).textContent })`);
        R.ok('premium: "Last 30 days" is one Coachless request for 16.20+2', shown && champCalls.length === 1 && champCalls[0].patch === '16.20+2', champCalls);
        // One full detail download for the pooled 16.20+2. This stub's detail has no keystone rune detail at all, so the recommended
        // keystone's own rune detail is asked for once more (runesOnly, 2026-12-12); real Coachless detail already holds the top keystones.
        R.ok('rune detail loads without a click: one detail request for the pooled 16.20+2', await (async () => { for (let i = 0; i < 100 && !detailCalls.length; i++) await h.sleep(50); await h.sleep(600);
            const full = detailCalls.filter(c => !c.runesOnly), ks = detailCalls.filter(c => c.runesOnly);
            return full.length === 1 && ks.length <= 1 && detailCalls.every(c => c.patch === '16.20+2' && c.champion === 'Ahri') && ks.every(c => (c.wantKeystones || []).length === 1); })(),
            detailCalls.map(c => ({ patch: c.patch, champion: c.champion, runesOnly: !!c.runesOnly, wantKeystones: c.wantKeystones })));
        R.ok('premium: provenance says pooled by Coachless over 16.18–16.20', /Patches 16\.18–16\.20 \(pooled by Coachless, last 30 days\)/.test(b.note) && /30,000 games/.test(b.note), b.note.slice(0, 200));

        // ---- Settings > Data: sign-in state and the premium download ----
        const sec = await h.ev(`(async () => { document.getElementById('storage-info').click(); await new Promise(r => setTimeout(r, 800));
            const el = document.getElementById('builds-section'); return { text: el ? el.textContent : '', start: !!document.getElementById('builds-start-btn'), signout: !!document.getElementById('builds-signout-btn'),
            pooledRow: el ? /Patches 16\\.18–16\\.20 \\(pooled by Coachless\\)/.test(el.textContent) : false }; })()`);
        R.ok('Settings > Data: premium signed in, download button, Sign out, saved pooled dataset listed', /premium: signed in/.test(sec.text) && sec.start && sec.signout && sec.pooledRow, sec);
        await h.ev(`(document.querySelector('#storage-modal .modal-close-btn') || { click() {} }).click(); 1`);

        // ---- premium ended: pooled request refused -> per-patch path ----
        premium = false;
        const before = champCalls.length;
        await h.ev(`DD.openBuilds('Garen', 'TOP'); 1`);
        await h.waitFor(`/Patches 16\\.18–16\\.20 \\(pooled, last 30 days\\)/.test((document.querySelector('#builds-body .builds-note') || {}).textContent || '')`, 20000);
        await h.sleep(500);
        const after = champCalls.slice(before).map(c => c.patch);
        R.ok('premium refused: one pooled try, then the three single patches', after[0] === '16.20+2' && ['16.20', '16.19', '16.18'].every(p => after.includes(p)) && after.filter(p => p.includes('+')).length === 1, after);
        const note = await h.ev(`document.querySelector('#builds-body .builds-note').textContent`);
        R.ok('free path label: pooled locally, not "by Coachless"', /\(pooled, last 30 days\)/.test(note) && !/by Coachless/.test(note), note.slice(0, 200));

        // ---- after premium: a COMPLETE pooled download stays in use, read-only (no pooled request is ever sent) ----
        await h.ev(`(async () => { const db = await new Promise((res, rej) => { const r = indexedDB.open('draftdiff-datasets'); r.onsuccess = () => res(r.result); r.onerror = rej; });
            const rec = await new Promise(res => { const q = db.transaction('builds').objectStore('builds').get('builds|16.20+2|emerald_plus'); q.onsuccess = () => res(q.result); });
            rec.complete = true;
            await new Promise((res, rej) => { const tx = db.transaction('builds', 'readwrite'); tx.objectStore('builds').put(rec); tx.oncomplete = res; tx.onerror = rej; }); return 1; })()`);
        await reload();
        const before2 = champCalls.length;
        await h.ev(`DD.openBuilds('Ahri', 'MIDDLE'); 1`);
        await h.waitFor(`!!document.querySelector('#builds-body .builds-table')`, 20000);
        await h.sleep(800);
        const ro = await h.ev(`({ note: document.querySelector('#builds-body .builds-note').textContent })`);
        R.ok('premium ended: the saved complete pooled download is used, nothing fetched', champCalls.length === before2 && /pooled by Coachless/.test(ro.note) && /30,000 games/.test(ro.note), { note: ro.note.slice(0, 200), calls: champCalls.slice(before2) });
        // a champion missing from that saved pool is not fetched as a pooled request (no premium), and nothing loops
        await h.ev(`DD.openBuilds('Annie', 'MIDDLE'); 1`);
        await h.sleep(1500);
        R.ok('premium ended: no pooled request for a champion missing from the saved pool', !champCalls.slice(before2).some(c => String(c.patch).includes('+')), champCalls.slice(before2));
    } catch (e) {
        R.ok('exception', false, e.stack || e.message);
    }
    R.finish();
})();
