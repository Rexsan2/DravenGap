// Goals: on your own profile's Insights, CS / min, deaths / 10 and vision / min for your main role, today,
// last 7 days and the season, from the saved games (Summoner's Rift only), against a target you can type (saved in settings.goals).
const H = require('../lib/renderer-harness');
const { APP } = require('../lib/common');
const C = require(APP + 'profile-compact'), INS = require(APP + 'profile-insights');
const R = H.results();
const PU = 'P'.padEnd(78, 'x');
const DAY = 864e5, now = Date.now();
// 12 Mid games this season: 10 CS/min, 2 deaths / 10 min, 1 vision / min; 2 of them today (better: 12 CS/min). 6 Top games, 3 Arena games.
const row = (i, o) => ({ id: 'EUW1_' + i, q: 420, c: 103, w: 1, k: 5, d: 4, a: 6, cs: 200, dur: 1200, end: now - (i + 1) * 3 * DAY, pos: 'MIDDLE', vis: 20, kp: 50, rm: 0, ...o });
const rows = [
    ...Array.from({ length: 10 }, (_, i) => row(i)),
    row(100, { end: now - 3600e3, cs: 240 }), row(101, { end: now - 7200e3, cs: 240 }),
    ...Array.from({ length: 6 }, (_, i) => row(200 + i, { pos: 'TOP', end: now - 50 * DAY })),
    ...Array.from({ length: 3 }, (_, i) => row(300 + i, { q: 1700, pos: '', cs: 0, end: now - 3600e3 }))
];
// Insights proper (so the cards under the Goals render): two Mid games from the match builder
const raw = require('../lib/raw-match')(PU, now);
const insightsData = INS.insights([C.compactMatch(raw('EUW1_9001', { queueId: 420, ageH: 5 })), C.compactMatch(raw('EUW1_9002', { queueId: 420, ageH: 3, win: false }))], PU);

(async () => {
    try {
        const h = await H.boot({ ipc: {
            'profile:owner': () => ({ ok: true, owner: { gameName: 'TestOwner', tagLine: 'META', platform: 'EUW1', puuid: PU }, source: 'client' }),
            'profile:lookup': (e, a) => ({ ok: true, profile: { puuid: PU, gameName: a.gameName, tagLine: a.tagLine, platform: 'EUW1', isOwner: true, summonerLevel: 100, profileIconId: 29, ranked: [], mastery: [] } }),
            'profile:matches': (e, a) => ({ ok: true, puuid: a.puuid, group: a.group, start: 0, nextStart: 0, hasMore: false, matches: [] }),
            'profile:ledger': () => ({ ok: true, rows, total: rows.length }),
            'profile:insights': (e, a) => ({ ok: true, ...insightsData, scanned: 2, group: a.group })
        } });
        await h.waitFor(`document.querySelectorAll('.champion-tile').length > 50`, 30000);
        await h.ev(`DD.showView('profile'); 1`);
        await h.waitFor(`!!DDProfile.state.profile && !!DDProfile.state.ledger`, 10000);
        await h.ev(`DDProfile.showTab('insights'); 1`);
        R.ok('the Goals card shows on your own profile', await h.waitFor(`!!document.querySelector('#profile-root .pf-goals')`, 5000));
        // layout (owner's screenshot 2026-11-06): no Insights card is narrower than its content, and a card title never touches its subtitle
        const lay = await h.ev(`(() => { const out = []; for (const c of document.querySelectorAll('#profile-root .pf-ins-grid .pf-card')) { const cr = c.getBoundingClientRect();
            if (cr.width && cr.width < 330) out.push('narrow ' + Math.round(cr.width));
            for (const el of c.querySelectorAll('*')) { const r = el.getBoundingClientRect(); if (r.width && (r.right > cr.right + 1 || r.left < cr.left - 1) && !el.closest('.pf-tscroll')) { out.push('overflow ' + el.tagName + '.' + el.className); break; } }
            const hd = c.querySelector('.pf-card-h'); if (hd && hd.children.length >= 2) { const a = hd.children[0].getBoundingClientRect(), b = hd.children[hd.children.length - 1].getBoundingClientRect();
                if (a.top < b.bottom && b.top < a.bottom && b.left - a.right < 8) out.push('header touch ' + hd.textContent.slice(0, 20)); } } return out; })()`);
        R.ok('Insights layout: cards at least 330 px, nothing spills out of a card, titles never touch their subtitles', lay.length === 0, lay);
        const bars = await h.ev(`[...document.querySelectorAll('#profile-root .pf-rbar u')].filter(u => parseFloat(u.style.width) > 0).map(u => { const cs = getComputedStyle(u); return { cls: u.className, bg: cs.backgroundColor, op: +cs.opacity }; })`);
        R.ok('every rate bar with games is visible (grey within luck, coloured when real)', bars.length > 0 && bars.every(b => b.bg !== 'rgba(0, 0, 0, 0)' && b.bg !== 'transparent' && b.op > 0.2), bars.slice(0, 4));
        const len = await h.ev(`(() => { const c = [...document.querySelectorAll('#profile-root .pf-card')].find(c => /By game length/.test(c.textContent)); const tr = c && [...c.querySelectorAll('tbody tr')].find(tr => tr.children[0].textContent === '20-25'); return tr ? { range: tr.children[4].textContent, green: !!tr.querySelector('.pf-ci-bar.pos') } : null; })()`);
        R.ok('game length: 18-0 at 20-25 min shows a wider range (7 buckets at once, P7), green as it is all above 50%', len && len.range.endsWith('–100%') && parseInt(len.range, 10) < 82 && len.green, len);
        const read = () => h.ev(`[...document.querySelectorAll('#profile-root .pf-goals tbody tr')].map(tr => [...tr.children].map(td => { const i = td.querySelector('input'); return i ? 'goal:' + i.value : td.textContent.trim() + (td.className ? '|' + td.className : ''); }))`);
        let t = await read();
        const head = await h.ev(`document.querySelector('#profile-root .pf-goals').textContent`);
        R.ok('main role = the most played in the last 30 days (Mid), Top selectable', /Mid/.test(await h.ev(`document.querySelector('#profile-root .pf-goals select').selectedOptions[0].textContent`)) && /Top/.test(head), head.slice(0, 120));
        R.ok('three goals, suggested from the season (CS 10.3 -> 10.8, deaths 2.0 -> 1.8, vision 1.00 -> 1.1)',
            t.length === 3 && t[0][1] === 'goal:10.8' && t[1][1] === 'goal:1.8' && t[2][1] === 'goal:1.1', t);
        R.ok('CS: today 12.0 and last 7 days 11.0 are grey (under 5 games, P16), season 10.3 neutral; 12 Mid games, Arena left out', t[0][2] === '12.0|pf-muted' && t[0][3] === '11.0|pf-muted' && t[0][4] === '10.3' && /Season \(12\)/.test(head), t[0]);
        R.ok('deaths: the season column is the reference, never coloured', t[1][4] === '2.0', t[1]);
        // your own target is saved and used
        await h.ev(`(() => { const i = document.querySelector('#profile-root .pf-goal-in[data-k="csMin"]'); i.value = '11'; i.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
        await h.waitFor(`(() => { const i = document.querySelector('#profile-root .pf-goal-in[data-k="csMin"]'); return i && i.value === '11'; })()`, 3000);
        await h.sleep(300);
        R.ok('a typed target is saved in settings.goals', JSON.stringify(h.settings().goals) === JSON.stringify({ MIDDLE: { csMin: 11 } }), h.settings().goals);
        t = await read();
        R.ok('the typed target shows in the row (today stays grey under 5 games)', t[0][1] === 'goal:11' && t[0][2] === '12.0|pf-muted', t[0]);
        await h.ev(`(() => { const s = document.querySelector('#profile-root .pf-goals select'); s.value = 'TOP'; s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
        await h.sleep(200);
        t = await read();
        R.ok('switching to Top: its own numbers (no games today or this week)', t[0][2] === '–|pf-muted' && t[0][4] === '10.0', t[0]);
        const errs = h.logs.filter(l => /Uncaught|TypeError|ReferenceError/.test(l));
        R.ok('no uncaught errors', errs.length === 0, errs);
    } catch (e) { R.ok('test ran', false, String(e && e.stack || e)); }
    R.finish();
})();
