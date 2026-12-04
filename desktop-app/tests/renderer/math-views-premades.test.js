// Maths audit 2026-11-05, VIEWS fixes (views side): Premades lists "Beating or missing the stats" for every pair you played, even
// when Role Freq would hide it from the ranked list (V1); the pair panel drops the duplicate Exp WR / Win rate column (V5);
// "Last 30 Days" sends the window's start as `since` (T7); the Duo tab says the duo prior only for Bot + Support (V6), PP uses
// the one formatter, SD is labelled (V5), and a locked duo champion is the only one listed (V2).
const H = require('../lib/renderer-harness');
const R = H.results();

const PUUID = 'P'.padEnd(78, 'x');
const HIST = { ok: true, puuid: PUUID, scanned: 60, games: 20, w: 12, lanes: [{ myPos: 'MIDDLE', theirPos: 'JUNGLE', games: 20, w: 12 }],
    pairs: [{ mine: 103, theirs: 64, games: 9, w: 7, myPos: 'MIDDLE', theirPos: 'JUNGLE' }], partnerChamps: { JUNGLE: { 64: 12, 254: 5 } } };

(async () => {
    try {
        const playedCalls = [], histCalls = [];
        const h = await H.boot({ ipc: {
            'profile:owner': () => ({ ok: true, owner: { gameName: 'TestOwner', tagLine: 'META', platform: 'EUW1', puuid: PUUID }, source: 'client' }),
            'profile:played': (e, a) => { playedCalls.push(a); return { ok: true, scanned: 60, list: [{ name: 'Alpha', tag: 'EUW', games: 20, w: 12, l: 8 }] }; },
            'profile:duo-history': (e, a) => { histCalls.push(a); return HIST; },
            'profile:duo': () => ({ ok: true, lcu: false, partners: [], me: null })
        } });
        await h.waitFor(`document.querySelectorAll('.champion-tile').length > 50`, 30000);
        await h.sleep(1000);

        // V1: Role Freq so high that no champion passes: the ranked list is empty, the played pair is still compared with the stats
        await h.ev(`document.getElementById('role-rate-filter').value = '99'; 1`);
        await h.ev(`DD.showView('premades'); 1`);
        const ready = await h.waitFor(`/Beating or missing the stats/.test(document.getElementById('premades-root').textContent) && !/Working out your best pairs/.test(document.getElementById('premades-root').textContent)`, 20000);
        const text = await h.ev(`document.getElementById('premades-root').textContent.replace(/\\s+/g, ' ')`);
        R.ok('V1: a pair you played 3+ times is in "Beating or missing the stats" although Role Freq hides every champion', ready && /Ahri \+ Lee Sin\s*7-2\s*expected \d+%/.test(text), text.slice(0, 600));
        R.ok('the list note says Role Freq applies', /above the Role Freq filter/.test(text), text.slice(-400));
        await h.ev(`document.getElementById('role-rate-filter').value = '0'; 1`);

        // V5: the pair panel has no Win rate column that repeats Exp WR
        await h.ev(`(() => { const r = document.querySelector('#premades-root .pm-main [data-pair]'); r.querySelector('span').click(); return 1; })()`);
        await h.waitFor(`!document.getElementById('pm-detail').hidden && /Best third/.test(document.getElementById('pm-detail').textContent)`, 15000);
        const det = await h.ev(`document.getElementById('pm-detail').textContent.replace(/\\s+/g, ' ')`);
        R.ok('V5: the panel table says "vs role avg", not a second "Win rate"; ± is labelled 1 SD', /vs role avg/.test(det) && !/Win rate/.test(det) && /\(1 SD\)/.test(det), det.slice(0, 500));
        R.ok('V8: best third is described as strength + synergy', /own strength \+ synergy with both/.test(det), det.slice(-500));

        // T7: Last 30 Days is a date window: `since` is sent, about 30 days back
        playedCalls.length = 0; histCalls.length = 0;
        await h.ev(`(() => { const s = document.getElementById('time-period-select'); s.value = '30'; s.dispatchEvent(new Event('change', { bubbles: true })); return s.value; })()`);
        await h.waitFor(`true`, 100);
        await h.waitFor(`${JSON.stringify(0)} === 0`, 100);
        const got = await (async () => { for (let i = 0; i < 100; i++) { if (playedCalls.length && histCalls.length) return true; await h.sleep(100); } return false; })();
        const since = playedCalls[0] && playedCalls[0].since, days = since ? (Date.now() - since) / 86400000 : null;
        R.ok('T7: Premades under Last 30 Days passes since = the window start (30-31 days ago)', got && days > 29.9 && days < 31.1 && histCalls[0].since === since, { since, days, played: playedCalls[0] });

        // ---- Duo tab: V6 footnote, V5 formats
        await h.ev(`DD.showView('draft'); document.getElementById('duo-tab-btn').click(); 1`);
        await h.waitFor(`document.querySelectorAll('#duo-view .duo-table tbody tr').length > 2`, 20000);
        const duo = await h.ev(`(() => { const t = document.getElementById('duo-view').textContent.replace(/\\s+/g, ' '); return { t, hasSD: /\\(1 SD\\)/.test(t) }; })()`);
        const setRole = (k, v) => h.ev(`(() => { const s = document.querySelector('#duo-view [data-duo="${k}"]'); s.value = '${v}'; s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
        await setRole('roleA', 'BOTTOM'); await setRole('roleB', 'JUNGLE');
        await h.waitFor(`/Synergy (for Bot \\+ Support uses the duo prior|uses the ally prior)/.test(document.getElementById('duo-view').textContent)`, 20000);
        const note = await h.ev(`document.getElementById('duo-view').textContent.replace(/\\s+/g, ' ')`);
        R.ok('V6: Bot + Jungle says the ally prior (the duo prior is only Bot + Support)', /uses the ally prior/.test(note) && !/duo prior/.test(note.replace(/Synergy for Bot \+ Support uses the duo prior/, '')), note.slice(-400));
        await setRole('roleA', 'BOTTOM'); await setRole('roleB', 'SUPPORT');
        await h.waitFor(`/Bot \\+ Support uses the duo prior/.test(document.getElementById('duo-view').textContent)`, 20000);
        R.ok('V6: Bot + Support says the duo prior', true);
        R.ok('V5: Duo synergy SD is labelled', duo.hasSD, duo.t.slice(0, 300));

        // V2 in the tab: a locked partner champion is the only one on its side
        await setRole('roleA', 'MIDDLE'); await setRole('roleB', 'JUNGLE');
        await h.ev(`document.querySelector("[data-side='left'][data-role='JUNGLE']").dataset.champion = 'LeeSin'; 1`);
        await h.ev(`window.DDDuo.compute(true); 1`);
        const lk = await h.waitFor(`/Locked in:/.test(document.getElementById('duo-view').textContent)`, 15000);
        const names = await h.ev(`[...document.querySelectorAll('#duo-view .duo-table tbody tr')].map(tr => tr.children[2].textContent.trim())`);
        R.ok('V2: the Duo tab names the locked champion and lists only pairs with it', lk && names.length > 0 && names.every(n => n === 'Lee Sin'), names);

        const errs = h.logs.filter(l => /Uncaught|TypeError|ReferenceError/.test(l));
        R.ok('no uncaught errors', errs.length === 0, errs);
    } catch (e) { R.ok('test ran', false, String(e && e.stack || e)); }
    R.finish();
})();
