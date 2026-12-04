// Draft model maths in the real window (audit 2026-11-05, fixer MODEL):
//  D13 P(best) leaves out champions you don't own; D1 rows carry ref_wr / p_above_avg and the bar is coloured by them;
//  D2 Ban value = (pick rate / 2) x (Exp WR − the lane's usual alternative), with "vs your picks" / "with their picks" (D11);
//  D1 "Even draft" follows the printed probability; D7 lane box = adjusted value with the raw one in its tooltip;
//  D12 / D11 / D6 glossary wording.
const H = require('../lib/renderer-harness');
const R = H.results();

// your cell 0 is MIDDLE (empty); the enemy has four champions locked (no pick actions: they count as picks), MIDDLE open
const champSelect = () => ({ localPlayerCellId: 0, actions: [],
    theirTeam: [{ cellId: 5, championId: 86 }, { cellId: 6, championId: 64 }, { cellId: 7, championId: 222 }, { cellId: 8, championId: 412 }, { cellId: 9, championId: 0 }],
    myTeam: [{ cellId: 0, championId: 0, championPickIntent: 0, assignedPosition: 'middle' }, { cellId: 1, championId: 0, assignedPosition: 'top' },
        { cellId: 2, championId: 0, assignedPosition: 'jungle' }, { cellId: 3, championId: 0, assignedPosition: 'bottom' }, { cellId: 4, championId: 0, assignedPosition: 'utility' }] });
// every champion key except Ahri (103)
const pickable = () => Array.from({ length: 1200 }, (_, i) => i + 1).filter(k => k !== 103);

(async () => {
    try {
        const h = await H.boot({ size: [1400, 900], ipc: { 'get-champ-select': champSelect, 'get-pickable-champions': pickable } });
        await h.waitFor(`document.querySelectorAll('.champion-tile').length > 50`, 30000);
        await h.waitFor(`[...document.querySelectorAll("[data-side='right'].role-slot")].filter(s => s.dataset.champion).length === 4`, 15000);
        await h.ev(`document.querySelector("[data-side='left'][data-role='MIDDLE'] .suggest-btn").click(); 1`);
        await h.waitFor(`document.querySelectorAll('#recommendation-list li[data-champion-name]').length > 10 && !!document.querySelector('#recommendation-list li[data-champion-name="Ahri"]')`, 15000);
        await h.sleep(400);

        // ---------- D13 ----------
        const pb = await h.ev(`(() => { const rows = [...document.querySelectorAll('#recommendation-list li[data-champion-name]')];
            const p = li => JSON.parse(li.dataset.pbest).p;
            const ahri = rows.find(li => li.dataset.championName === 'Ahri');
            return { ahri: p(ahri), ahriUnavailable: ahri.classList.contains('unavailable'), sum: rows.map(p).filter(v => v != null).reduce((a, b) => a + b, 0) }; })()`);
        R.ok('D13 a champion you don\'t own is not in the P(best) race (and the rest still sum to 100%)', pb.ahriUnavailable && pb.ahri === null && Math.abs(pb.sum - 1) < 0.02, pb);

        // ---------- D1: rows ----------
        const rows = await h.ev(`[...document.querySelectorAll('#recommendation-list li[data-champion-name]')].slice(0, 30).map(li => {
            const e = JSON.parse(li.dataset.expwr), bar = li.querySelector('.expwr-cell .ewr-bar i');
            return { ref: e.ref, pAbove: e.pAbove, p50: e.p50, wr: e.wr, cls: bar ? bar.className : null, want: DD.ppClass(e.pAbove) }; })`);
        R.ok('D1 every row has the role average (not 50%) and the chance above it', rows.length > 10 && rows.every(r => r.ref > 0.505 && r.ref < 0.53 && r.pAbove >= 0 && r.pAbove <= 1), rows.slice(0, 3));
        R.ok('D1 the bar colour is the chance above the role average', rows.every(r => r.cls === r.want), rows.filter(r => r.cls !== r.want).slice(0, 3));
        R.ok('D1 ...which differs from P(>50%) for picks near the average', rows.some(r => r.p50 - r.pAbove > 0.1), rows.slice(0, 5));

        // ---------- D2 / D11: Bans ----------
        await h.ev(`document.getElementById('bans-tab-btn').click(); 1`);
        await h.waitFor(`document.querySelectorAll('#bans-view .bans-table tbody tr').length > 3`, 15000);
        const bans = await h.ev(`(() => {
            const head = document.querySelector('#bans-view .bans-head').textContent;
            const ths = [...document.querySelectorAll('#bans-view .bans-table th')].map(t => t.textContent.trim());
            const rows = [...document.querySelectorAll('#bans-view .bans-table tbody tr')].map(tr => { const td = [...tr.children];
                const alt = /(\\d+\\.\\d)%/.exec(td[3].title); return { exp: parseFloat(td[3].textContent) / 100, alt: alt ? parseFloat(alt[1]) / 100 : null, pick: parseFloat(td[6].textContent) / 100, value: parseFloat(td[7].textContent), vs: td[4].textContent, withThem: td[5].textContent }; });
            return { head, ths, rows }; })()`);
        R.ok('D11 Bans has separate "vs your picks" and "with their picks" columns', bans.ths.includes('vs your picks') && bans.ths.includes('with their picks'), bans.ths);
        R.ok('D2 one enemy lane open', /1 enemy lane open/.test(bans.head), bans.head);
        const bad = bans.rows.filter(r => r.alt == null || Math.abs(r.value - (r.pick / 2) * Math.max(0, r.exp - r.alt) * 100) > 0.012);
        R.ok('D2 Ban value = (pick rate / 2) × (Exp WR − the lane\'s usual alternative) × 100', bans.rows.length > 3 && !bad.length, bad.slice(0, 3));
        const oldFormula = bans.rows.filter(r => Math.abs(r.value - r.pick * Math.max(0, r.exp - 0.5) * 100) < 0.012);
        R.ok('D2 ...not pick rate × (Exp WR − 50%) any more', oldFormula.length < bans.rows.length, oldFormula.length);
        R.ok('D11 "vs your picks" is "—" while you have no picks; "with their picks" has a value', bans.rows.every(r => r.vs === '—' && /^[+-]\d/.test(r.withThem)), bans.rows.slice(0, 2));

        // ---------- glossary wording (D12, D11, D6, D2) ----------
        const g = await h.ev(`({ blind: DD.glossary['blind-risk'].html, delta: DD.glossary['delta'].html, exp: DD.glossary['exp-wr'].html, ban: DD.glossary['ban-value'].html, pp: DD.glossary['pp-draft'].html, verdict: DD.glossary['verdict'].html })`);
        R.ok('D12 ⚠ rule says "3%+ of the likely picks (about 5% pick rate)"', /about 5% pick rate/.test(g.blind) && !/3%\+ of the lane's games/.test(g.blind));
        R.ok('D11 Enemy Δ includes the lane opponent', /every enemy, the lane opponent included/.test(g.delta));
        R.ok('D11 PP (draft) mentions the reference prior', /Borrow strength/.test(g.pp));
        R.ok('D6 Exp WR is "against an average line-up", not "your chance to win"', /against an average line-up/.test(g.exp) && !/Your estimated chance to win/.test(g.exp));
        R.ok('D2 ban-value glossary: pick rate ÷ 2 and the usual alternative', /÷ 2/.test(g.ban) && /would play instead/.test(g.ban));
        R.ok('D1 verdict glossary: even by the probability, empty slot = average', /25% and 75%/.test(g.verdict) && /empty slot counts as an average champion/.test(g.verdict));
        R.ok('no uncaught errors (live part)', !h.logs.some(l => /Uncaught|TypeError|ReferenceError/.test(l)), h.logs.filter(l => /Uncaught|TypeError|ReferenceError/.test(l)).slice(-5));
        await h.close();
    } catch (e) { R.ok('exception (live part)', false, e.stack); }

    try {
        // ---------- D1 "Even" and D7 lane box in Draft Analysis (manual board) ----------
        const h = await H.boot({ size: [1400, 900] });
        await h.waitFor(`document.querySelectorAll('.champion-tile').length > 50`, 30000);
        const place = (side, role, champ) => h.ev(`(async () => { document.querySelector("[data-side='${side}'][data-role='${role}']").click(); await new Promise(r => setTimeout(r, 50));
            document.querySelector('.champion-tile[data-champion-name="${champ}"]').click(); await new Promise(r => setTimeout(r, 300)); return 1; })()`);
        await h.ev(`DD.practiceDraft(); 1`);
        // (champions inside the harness' matchup table: the first 60 champion-roles of the fixture)
        await place('left', 'TOP', 'Aatrox'); await place('right', 'TOP', 'Akali'); await place('left', 'JUNGLE', 'Amumu');
        await h.ev(`DD.setDraftTab('analysis'); 1`);
        await h.waitFor(`/chance left's draft is better/.test((document.querySelector('#analysis-view .analysis-verdict-main') || {}).textContent || '')`, 10000);
        const an = await h.ev(`(() => { const t = document.querySelector('#analysis-view .analysis-verdict-main').textContent.replace(/\\s+/g, ' ');
            const m = /better: ([<>]?)(\\d+)%/.exec(t); const lane = document.querySelector('#analysis-view .analysis-row[data-role="TOP"] .analysis-lane-delta');
            const stats = document.querySelector('#analysis-view [data-champion-name="Aatrox"] .analysis-champ-stats span');
            return { t, p: m ? (m[1] === '>' ? 99.5 : m[1] === '<' ? 0.5 : +m[2]) : null, laneTip: lane ? lane.title : '', laneTxt: lane ? lane.textContent.replace(/\\s+/g, '') : '', baseTip: stats ? stats.title : '' }; })()`);
        const even = /Even draft/.test(an.t);
        R.ok('D1 "Even draft" exactly when the chance left\'s draft is better is between 25% and 75%', an.p != null && even === (an.p > 25 && an.p < 75), an.t);
        R.ok('D7 lane box: the adjusted value, with the raw Delta 2 in its tooltip', /adjusted for sample size/.test(an.laneTip) && /Raw Delta 2/.test(an.laneTip) && !/\.\d\d/.test(an.laneTxt), { tip: an.laneTip, txt: an.laneTxt });
        R.ok('D7 champion line: shrunk base WR, raw in the tooltip', /raw \d+\.\d%/.test(an.baseTip), an.baseTip);
        R.ok('no uncaught errors (analysis part)', !h.logs.some(l => /Uncaught|TypeError|ReferenceError/.test(l)), h.logs.filter(l => /Uncaught|TypeError|ReferenceError/.test(l)).slice(-5));
    } catch (e) { R.ok('exception (analysis part)', false, e.stack); }
    R.finish();
})();
