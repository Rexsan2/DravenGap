// desktop-app/discord-cards.js
// The Discord bot's cards as HTML (drawn to PNG by discord-main.js, posted by the bot). Pure: data in, an HTML page out.
// Every card is WIDTH css px wide; images are Data Dragon URLs (`img` fields, or img(name) for a champion name).
(function () {
    'use strict';
    const WIDTH = 600;
    const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const ROLE = { TOP: 'Top', JUNGLE: 'Jungle', MIDDLE: 'Mid', BOTTOM: 'Bot', SUPPORT: 'Support', UTILITY: 'Support' };
    const TAG = { TOP: 'TOP', JUNGLE: 'JGL', MIDDLE: 'MID', BOTTOM: 'BOT', SUPPORT: 'SUP', UTILITY: 'SUP' };
    const C = { bg: '#2b2d31', inner: '#232428', line: '#3f4147', text: '#dbdee1', head: '#f2f3f5', muted: '#a3aab4', dim: '#6d727a', blue: '#4fa3ff', sky: '#6cc3ff', orange: '#f0883e', red: '#ff8a65', purple: '#b48cff', gold: '#f0b232' };

    const page = (accent, body) => `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;background:${C.bg};overflow:hidden}*{box-sizing:border-box}
body{font-family:"Segoe UI",Inter,system-ui,sans-serif;color:${C.text};font-size:14px;line-height:1.35}
.card{width:${WIDTH}px;padding:18px 20px 16px;border-top:4px solid ${accent};background:${C.bg}}
.h{font-size:11px;font-weight:700;color:${C.muted};text-transform:uppercase;letter-spacing:.06em;margin:0 0 8px}
.t{font-size:19px;font-weight:700;color:${C.head}}.m{color:${C.muted}}.d{color:${C.dim}}
.ic{border-radius:50%;object-fit:cover;flex:none;background:#3f4147;display:block}
.sq{border-radius:6px;object-fit:cover;flex:none;background:#3f4147;display:block}
.box{background:${C.inner};border-radius:8px;padding:10px 12px}
.row{display:flex;align-items:center;gap:8px}.sep{height:1px;background:${C.line};margin:14px 0}
.pill{font-size:11px;font-weight:700;border-radius:4px;padding:1px 6px;color:#1e1f22}
.ell{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.brand{font-size:11px;font-weight:700;color:${C.dim};letter-spacing:.08em}
</style></head><body><div class="card">${body}</div></body></html>`;
    const icon = (src, size, cls = 'ic', extra = '') => src ? `<img class="${cls}" src="${esc(src)}" style="width:${size}px;height:${size}px;${extra}">`
        : `<span class="${cls}" style="width:${size}px;height:${size}px;border:2px dashed ${C.line};background:none;${extra}"></span>`;
    const head = (title, sub) => `<div class="row" style="justify-content:space-between;align-items:flex-start;margin-bottom:14px"><div><div class="t">${title}</div>${sub ? `<div class="m" style="font-size:13px">${sub}</div>` : ''}</div><span class="brand">DRAVENGAP</span></div>`;
    const pts = d => `${d >= 0 ? '+' : ''}${(d * 100).toFixed(1)}%`;
    const bar = (v, color, w = 100) => `<span style="display:inline-block;width:${w}px;height:7px;border-radius:4px;background:${C.line};overflow:hidden;vertical-align:middle"><span style="display:block;height:100%;width:${Math.max(0, Math.min(100, v * 10))}%;background:${color}"></span></span>`;
    const scoreColor = s => (s >= 7 ? C.blue : s < 4.5 ? C.red : C.muted);

    // ------------------------------------------------------------------ live draft
    function draft(ev) {
        const team = (list, mine) => list.map(s => {
            const acting = mine && !s.champ && ev.acting && ev.acting.type === 'pick' && s.who && s.who === ev.acting.who;
            return `<div class="row" style="height:32px"><span class="d" style="width:30px;font-size:11px;font-weight:700">${TAG[s.role] || ''}</span>${icon(s.img, 28)}
                <span class="ell" style="color:${s.champ ? C.head : acting ? C.gold : C.dim};font-weight:${s.champ ? 600 : 500};max-width:110px">${s.champ ? esc(s.champ) : acting ? 'Picking…' : ''}</span>
                <span class="m ell" style="margin-left:auto;font-size:12px;max-width:90px">${esc(s.who || '')}</span></div>`;
        }).join('');
        const roles = Object.keys(ev.open || {}).filter(r => (ev.open[r] || []).length);
        const who = r => (ev.ally.find(a => a.role === r) || {}).who || '';
        const cols = Math.min(3, Math.max(1, roles.length));
        const picks = roles.map(r => `<div class="box"><div style="font-size:12px;font-weight:700;color:${C.head};margin-bottom:8px">${ROLE[r]}${who(r) ? ` <span class="m" style="font-weight:500">· ${esc(who(r))}</span>` : ''}${r === ev.myRole ? ` <span class="pill" style="background:${C.sky};margin-left:2px">YOU</span>` : ''}</div>
            ${ev.open[r].map((p, i) => `<div class="row" style="margin-top:${i ? 7 : 0}px">${icon(p.img, i ? 26 : 32)}<div style="min-width:0;flex:1"><div class="row" style="justify-content:space-between"><span class="ell" style="color:${C.head};font-weight:${i ? 500 : 700};font-size:${i ? 13 : 14}px">${esc(p.champ)}</span><span style="color:${C.sky};font-weight:700;font-size:12px">${pts(p.d)}</span></div>${!i && p.why ? `<div class="m ell" style="font-size:11px">${esc(p.why)}</div>` : ''}</div></div>`).join('')}</div>`).join('');
        const bans = (ev.bans || []).map(b => `<div class="row" style="min-width:0">${icon(b.img, 30)}<div style="min-width:0"><div style="color:${C.head};font-weight:600;font-size:13px">${esc(b.champ)}</div><div class="m ell" style="font-size:11px;max-width:220px">${esc(b.why)}</div></div></div>`).join('');
        const banned = (ev.banned || []).map(b => icon(b.img, 22, 'ic', 'filter:grayscale(1);opacity:.6')).join('');
        return page(C.blue, `${head(`Champ Select · ${esc(ev.queue)}`, `${esc(ev.me)} (${ROLE[ev.myRole] || ''})${ev.squad && ev.squad.length ? ' with ' + ev.squad.map(esc).join(', ') : ''} · ${esc(ev.phase)}`)}
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:22px"><div><p class="h">Your team</p>${team(ev.ally, true)}</div><div><p class="h">Enemy team</p>${team(ev.enemy, false)}</div></div>
            ${banned ? `<div class="row" style="margin-top:10px;gap:5px"><span class="h" style="margin:0 6px 0 0">Banned</span>${banned}</div>` : ''}
            ${roles.length ? `<div class="sep"></div><p class="h">Best picks · open roles</p><div style="display:grid;grid-template-columns:repeat(${cols},minmax(0,1fr));gap:10px">${picks}</div>` : ''}
            ${bans ? `<div class="sep"></div><p class="h">Ban next</p><div style="display:grid;grid-template-columns:1fr 1fr;gap:10px 18px">${bans}</div>` : ''}
            <div class="d" style="font-size:11px;margin-top:14px">Win rate vs the role average · ${esc(ev.data || '')}</div>`);
    }

    // ------------------------------------------------------------------ live draft: the wide team strip (the text is in the message)
    function draftStrip(ev) { return page(C.blue, stripBody(ev)); }
    function stripBody(ev) {
        const slot = (s, mine) => {
            const acting = mine && !s.champ && ev.acting && s.who && s.who === ev.acting.who;
            return `<div style="width:50px;text-align:center">${icon(s.img, 44, 'ic', `margin:0 auto;${acting ? `outline:3px solid ${C.gold};outline-offset:2px;` : ''}${s.role === ev.myRole && mine ? `box-shadow:0 0 0 3px ${C.sky};` : ''}`)}
                <div class="d" style="font-size:10px;font-weight:700;margin-top:5px">${TAG[s.role] || ''}</div>
                <div class="ell" style="font-size:11px;color:${mine ? C.muted : C.dim}">${esc(mine ? s.who || '' : s.champ || '')}</div></div>`;
        };
        const banned = (ev.banned || []).map(b => icon(b.img, 24, 'ic', 'filter:grayscale(1);opacity:.55')).join('');
        return `<div class="row" style="justify-content:space-between;gap:6px">
                <div><p class="h" style="color:${C.sky}">Your team</p><div class="row" style="gap:3px">${ev.ally.map(s => slot(s, true)).join('')}</div></div>
                <div class="d" style="font-size:14px;font-weight:800;padding-top:30px">VS</div>
                <div><p class="h" style="color:${C.orange};text-align:right">Enemy team</p><div class="row" style="gap:3px">${ev.enemy.map(s => slot(s, false)).join('')}</div></div></div>
            ${banned ? `<div class="row" style="margin-top:12px;gap:5px"><span class="h" style="margin:0 6px 0 0">Bans</span>${banned}</div>` : ''}`;
    }

    // ------------------------------------------------------------------ full draft: the Draft Analysis tab (under the team strip)
    // ev.analysis (index.html discordDraftAnalysis): verdict, lanes, the 5x5 adjusted matchup grid; values are win-rate fractions.
    // Returns two pages: [verdict + lanes, matchup grid].
    function draftAnalysis(ev) {
        const a = ev.analysis;
        const G = '#4ade80', N = '#f87171';
        const sgn = (x, dp = 1) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(dp)}`;
        const col = x => Math.abs(x) < 0.0005 ? C.text : x > 0 ? G : N;
        const p1 = x => `${(x * 100).toFixed(1)}%`;
        const even = Number.isFinite(a.pBetter) ? a.pBetter > 0.25 && a.pBetter < 0.75 : Math.abs(a.wr - 0.5) < 0.02;
        const fav = even ? 'Even draft' : a.wr > 0.5 ? 'Your team favoured' : 'Enemy team favoured';
        const pb = a.pBetter > 0.99 ? '>99' : a.pBetter < 0.01 ? '<1' : (a.pBetter * 100).toFixed(0);
        const verdict = `<div class="box">
            <div class="row" style="justify-content:space-between"><span style="font-size:16px;font-weight:700;color:${even ? C.head : a.wr > 0.5 ? G : N}">${fav}</span>
                <span style="font-size:13px">You <b style="color:${col(a.wr - 0.5)}">${p1(a.wr)}</b> · Enemy <b style="color:${col(0.5 - a.wr)}">${p1(1 - a.wr)}</b> <span class="d">± ${(a.sd * 100).toFixed(1)}</span></span></div>
            <div style="display:flex;height:7px;border-radius:4px;overflow:hidden;margin:8px 0 7px"><div style="width:${(a.wr * 100).toFixed(1)}%;background:${C.blue}"></div><div style="flex:1;background:#a33a3a"></div></div>
            <div class="m" style="font-size:12px">Champion strength <b style="color:${col(a.strength)}">${sgn(a.strength)}</b> pts · Matchups + synergy <b style="color:${col(a.interact)}">${sgn(a.interact)}</b> pts · chance your draft is better: <b style="color:${C.head}">${pb}%</b></div></div>`;
        const who = (s, right) => {
            if (!s) return `<div class="d" style="flex:1;${right ? 'text-align:right' : ''}">Missing</div>`;
            const stats = `${s.wr != null ? p1(s.wr) + ' WR' : 'N/A'} · <span style="color:${col(s.delta)}">${sgn(s.delta, 2)} Δ</span>${s.exp != null ? ` · <span style="color:${s.exp >= s.ref ? G : N}">Exp ${p1(s.exp)}</span>` : ''}`;
            const txt = `<div style="min-width:0;${right ? 'text-align:right' : ''}"><div class="ell" style="color:${C.head};font-weight:700;font-size:13px">${esc(s.champ)}</div><div class="m ell" style="font-size:11px">${stats}</div></div>`;
            return `<div class="row" style="flex:1;min-width:0;gap:8px;${right ? 'justify-content:flex-end' : ''}">${right ? txt + icon(s.img, 30, 'sq') : icon(s.img, 30, 'sq') + txt}</div>`;
        };
        const lanes = (a.lanes || []).map(l => {
            const v = l.lane, has = v != null && l.left && l.right;
            const c = has ? col(v) : C.dim;
            const box = `<div style="width:84px;flex:none;display:flex;align-items:center;justify-content:center;gap:4px">
                <span style="width:12px;color:${c};font-weight:700">${has && v >= 0.0005 ? '←' : ''}</span>
                <span style="min-width:46px;text-align:center;font-weight:700;font-size:14px;color:${c};border-radius:6px;padding:2px 6px;background:${has && Math.abs(v) >= 0.0005 ? (v > 0 ? '#1f3d2b' : '#4a2328') : 'transparent'}">${has ? sgn(v) : '·'}</span>
                <span style="width:12px;color:${c};font-weight:700">${has && v <= -0.0005 ? '→' : ''}</span></div>`;
            return `<div class="box row" style="padding:5px 10px;gap:6px">${who(l.left, false)}${box}${who(l.right, true)}</div>`;
        }).join('');
        // the grid: your picks down, theirs across (points for your team, sample-size adjusted; the diagonal is head-to-head)
        const al = ev.ally, en = ev.enemy;
        const cell = (x, h2h) => {
            const bg = x == null || Math.abs(x) < 0.002 ? C.inner : `${x > 0 ? 'rgba(74,222,128,' : 'rgba(248,113,113,'}${Math.min(0.32, Math.max(0.06, Math.abs(x) * 6)).toFixed(2)})`;
            return `<td style="background:${bg};color:${x == null ? C.dim : col(x)};${h2h ? `outline:1px solid ${C.sky};outline-offset:-1px;` : ''}">${x == null ? '·' : sgn(x)}</td>`;
        };
        const colSum = en.map((_, j) => a.grid.reduce((t, r) => t + (r[j] || 0), 0));
        const total = colSum.reduce((t, x) => t + x, 0);
        const rows = a.grid.map((r, i) => { const s = r.reduce((t, x) => t + (x || 0), 0);
            return `<tr><th>${icon(al[i].img, 24, 'sq')}</th>${r.map((x, j) => cell(x, i === j)).join('')}<td style="color:${col(s)};font-weight:700">${sgn(s)}</td></tr>`; }).join('');
        const grid = `<table style="width:100%;border-collapse:separate;border-spacing:3px;font-size:12px;text-align:center">
            <tr><th class="d" style="font-size:10px;font-weight:600;width:52px">You ↓ · Them →</th>${en.map(s => `<th>${icon(s.img, 24, 'sq', 'margin:0 auto')}</th>`).join('')}<th class="d" style="font-size:11px">All</th></tr>
            ${rows}
            <tr><th class="d" style="font-size:11px;font-weight:600">Sum</th>${colSum.map(x => `<td style="color:${col(x)};font-weight:600">${sgn(x)}</td>`).join('')}<td style="color:${col(total)};font-weight:800">${sgn(total)}</td></tr></table>
            <style>.card td{height:24px;border-radius:4px}</style>`;
        const sy = a.synergy;
        const syLine = sy ? `<div class="m" style="font-size:12px;margin-top:6px">Enemy matchups <b style="color:${col(total)}">${sgn(total)}</b> · synergy: you <b style="color:${col(sy.left)}">${sgn(sy.left)}</b> (${sy.leftPairs} pairs), them <b style="color:${col(sy.right)}">${sgn(sy.right)}</b> (${sy.rightPairs} pairs) → net for you <b style="color:${col(total + sy.left - sy.right)}">${sgn(total + sy.left - sy.right)}</b> pts</div>` : '';
        // two landscape pictures, not one tall one: Discord caps a picture's height, so a tall card is shown tiny
        return [
            page(C.blue, `${verdict}<div style="display:flex;flex-direction:column;gap:4px;margin-top:8px">${lanes}</div>
                <div class="d" style="font-size:11px;margin-top:8px">WR = base win rate · Δ = raw matchups + synergy · Exp = vs an average line-up (green: above the role average)</div>`),
            page(C.blue, `<p class="h">Every enemy matchup <span style="text-transform:none;font-weight:500;letter-spacing:0">(points for your team, adjusted for sample size)</span></p>${grid}${syLine}
                <div class="d" style="font-size:11px;margin-top:8px">Outlined: head-to-head lane · ${esc(ev.data || '')}</div>`)
        ];
    }

    // ------------------------------------------------------------------ post-match
    function postMatch(ev, report, img) {
        const mm = s => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
        const rows = ev.players.slice().sort((a, b) => (b.score ?? -1) - (a.score ?? -1)).map(p => {
            const badge = p.badge === 'MVP' || p.badge === 'ACE' ? `<span class="pill" style="background:${p.badge === 'MVP' ? C.sky : C.purple}">${p.badge}</span>` : '';
            return `<div class="row" style="height:40px;gap:10px">${icon(img(p.champ), 32)}
                <div style="width:150px;min-width:0"><div class="ell" style="color:${p.squad ? C.head : C.muted};font-weight:${p.squad ? 700 : 500}">${esc(p.who)}</div><div class="d ell" style="font-size:11px">${esc(p.champ)}</div></div>
                <span class="m" style="width:70px;font-size:13px">${p.k} / ${p.d} / ${p.a}</span>${bar(p.score ?? 0, scoreColor(p.score ?? 0), 150)}
                <span style="width:34px;text-align:right;color:${C.head};font-weight:700;font-size:16px">${p.score == null ? '–' : p.score.toFixed(1)}</span><span style="width:40px">${badge}</span></div>`;
        }).join('');
        const color = { mvp: C.sky, roast: C.red, meh: C.head, solid: C.head, tilt: C.orange };
        const lines = (report || []).map(r => r.kind === 'tilt'
            ? `<div class="box" style="border:1px solid ${C.orange}55"><div style="font-size:12px;font-weight:700;color:${C.orange}">TILT WATCH</div><div>${esc(r.line)}</div></div>`
            : `<div class="box"><div class="row" style="gap:8px">${icon(img(r.champ), 22)}<span style="font-size:12px;font-weight:700;color:${color[r.kind]}">${r.kind === 'mvp' ? (r.badge === 'ACE' ? 'ACE · ' : 'MVP · ') : ''}${esc(r.who)} · ${r.score.toFixed(1)}</span></div>
                <div style="margin-top:4px">${esc(r.line)}</div>${r.fact ? `<div class="d" style="font-size:11px;margin-top:3px">${esc(r.fact)}</div>` : ''}</div>`).join('');
        const enemies = (ev.enemies || []).map(n => icon(img(n), 22)).join('');
        return page(ev.win ? C.blue : C.orange, `${head(`<span style="color:${ev.win ? C.sky : C.orange}">${ev.win ? 'Victory' : 'Defeat'}</span> · ${mm(ev.dur)} · ${esc(ev.queue)}`, '')}
            <div class="row" style="margin:-6px 0 12px;gap:5px"><span class="h" style="margin:0 6px 0 0">vs</span>${enemies}</div>
            <p class="h">DD Score · your team</p>${rows}
            ${lines ? `<div class="sep"></div><p class="h">The Gap Report</p><div style="display:flex;flex-direction:column;gap:8px">${lines}</div>` : ''}
            <div class="d" style="font-size:11px;margin-top:12px">DD Score 0 to 10 · compared with the same position in this game</div>`);
    }

    // ------------------------------------------------------------------ build check
    function builds(ev, notes, img) {
        const sign = v => `${v >= 0 ? '+' : ''}${v}`;
        const cards = [];
        for (const b of ev.builds || []) for (const f of b.flags) {
            const note = (notes.flags || []).find(x => x.who === b.who && x.kind === f.kind);
            const sq = f.kind === 'RUNES' ? 'ic' : 'sq';
            cards.push(`<div class="box"><div class="row">${icon(img(b.champ), 24)}<span style="color:${C.head};font-weight:700">${esc(b.who)}</span><span class="m" style="font-size:12px">${esc(b.champ)}</span>
                    <span class="pill" style="background:${C.gold};margin-left:auto">${f.kind === 'RUNES' ? 'RUNES' : 'ITEM'}</span></div>
                <div class="row" style="margin-top:10px;gap:12px">
                    <div class="row" style="flex:1;min-width:0">${icon(f.builtImg, 38, sq, `outline:2px solid ${C.red};outline-offset:1px`)}<div style="min-width:0"><div class="d" style="font-size:10px;font-weight:700">BUILT</div><div class="ell" style="color:${C.red};font-weight:600">${esc(f.built)}</div><div class="m" style="font-size:11px">${sign(f.builtWpa)} WPA</div></div></div>
                    <span class="d" style="font-size:20px">→</span>
                    <div class="row" style="flex:1;min-width:0">${icon(f.shouldImg, 38, sq, `outline:2px solid ${C.sky};outline-offset:1px`)}<div style="min-width:0"><div class="d" style="font-size:10px;font-weight:700">BETTER</div><div class="ell" style="color:${C.sky};font-weight:600">${esc(f.should)}</div><div class="m" style="font-size:11px">${sign(f.shouldWpa)} WPA</div></div></div></div>
                ${note ? `<div style="margin-top:8px;font-style:italic">${esc(note.line)}</div>` : ''}</div>`);
        }
        const n = cards.length;
        const clean = (notes.clean || []).length ? `<div class="m" style="font-size:13px;margin-top:10px"><b style="color:${C.head}">${notes.clean.map(esc).join(', ')}</b>: ${esc(notes.cleanLine)}</div>` : '';
        const un = (notes.unchecked || []).length ? `<div class="d" style="font-size:11px;margin-top:6px">Not checked (no saved build data): ${notes.unchecked.map(esc).join(', ')}</div>` : '';
        return page(C.orange, `${head('Build Check', `${n} flag${n === 1 ? '' : 's'} · ${ev.win ? 'Victory' : 'Defeat'} · vs the best common choice for that champion`)}
            <div style="display:flex;flex-direction:column;gap:10px">${cards.join('')}</div>${n ? '' : `<div class="box" style="color:${C.head}">No flags this game.</div>`}${clean}${un}
            <div class="d" style="font-size:11px;margin-top:12px">WPA = win probability added, in points · only gaps of 2+ points are flagged</div>`);
    }

    // ------------------------------------------------------------------ leaderboard
    function board(d, img) {
        const title = { season: 'Season', week: 'This week', role: 'By role' }[d.view];
        if (d.view === 'role') {
            const cols = (d.roles || []).map(r => `<div class="box"><div style="font-size:12px;font-weight:700;color:${C.head};margin-bottom:6px">${esc(r.role)}</div>
                ${r.rows.map((x, i) => `<div class="row" style="justify-content:space-between;font-size:13px;margin-top:4px"><span class="ell" style="color:${i ? C.text : C.head};font-weight:${i ? 500 : 700}">${esc(x.who)}</span><span style="color:${scoreColor(x.avg)};font-weight:700">${x.avg.toFixed(1)}</span></div>`).join('')}</div>`).join('');
            return page(C.purple, `${head('Squad Leaderboard · By role', 'Average DD Score per role this season (2+ games)')}${cols ? `<div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px">${cols}</div>` : '<div class="m">No games yet.</div>'}`);
        }
        const rows = (d.rows || []).map((r, i) => `<div class="row" style="height:40px;gap:10px"><span class="d" style="width:16px;font-weight:700">${i + 1}</span>${icon(r.champ ? img(r.champ) : '', 30)}
            <div style="width:130px;min-width:0"><div class="ell" style="color:${C.head};font-weight:700">${esc(r.who)}</div><div class="ell" style="font-size:11px;color:${r.avg < 4.5 ? C.red : C.muted}">${esc(r.title)}</div></div>
            ${bar(r.avg, scoreColor(r.avg), 130)}<span style="width:32px;text-align:right;color:${C.head};font-weight:700;font-size:16px">${r.avg.toFixed(1)}</span>
            <span class="m" style="width:44px;text-align:right;font-size:12px">${r.n} g</span>
            <span class="row" style="gap:3px;margin-left:auto">${r.last5.map(w => `<span style="width:11px;height:11px;border-radius:2px;background:${w ? C.blue : C.orange}"></span>`).join('')}</span></div>`).join('');
        const stat = (label, value) => `<div><div class="h" style="margin-bottom:2px">${label}</div><div style="color:${C.head};font-size:13px">${value}</div></div>`;
        const stats = [
            d.improved && stat('Most improved', `${esc(d.improved.who)} <span style="color:${C.sky}">+${d.improved.d.toFixed(1)}</span>`),
            d.best && stat('Best game', `${esc(d.best.who)} <b>${d.best.score.toFixed(1)}</b> on ${esc(d.best.champ)}`),
            d.awards && d.awards.carry && stat('Carry of the week', `${esc(d.awards.carry.who)} ${d.awards.carry.v.toFixed(1)}`),
            d.awards && d.awards.deaths && d.awards.deaths.v > 0 && stat('Most deaths this week', `${esc(d.awards.deaths.who)} ${d.awards.deaths.v}`)
        ].filter(Boolean).join('');
        const duos = (d.duos || []).map(x => `<div class="row" style="font-size:13px;gap:10px"><span class="ell" style="width:190px;color:${C.head}">${esc(x.pair)}</span>${bar(x.wr * 10, x.wr >= 0.52 ? C.blue : x.wr < 0.47 ? C.red : C.muted, 160)}<span class="m" style="font-size:12px">${Math.round(x.wr * 100)}% · ${x.n} g</span></div>`).join('');
        return page(C.purple, `${head(`Squad Leaderboard · ${title}`, 'Average DD Score in games played with the squad')}
            ${rows || `<div class="m">No games ${d.view === 'week' ? 'this week' : 'this season'} yet.</div>`}
            ${stats ? `<div class="sep"></div><div style="display:grid;grid-template-columns:1fr 1fr;gap:10px 18px">${stats}</div>` : ''}
            ${duos ? `<div class="sep"></div><p class="h">Duo chemistry · win rate together</p><div style="display:flex;flex-direction:column;gap:6px">${duos}</div>` : ''}
            <div class="d" style="font-size:11px;margin-top:12px">Last 5: blue = win, orange = loss</div>`);
    }

    const api = { WIDTH, draft, draftStrip, draftAnalysis, postMatch, builds, board };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (typeof window !== 'undefined') window.DDCards = api;
})();
