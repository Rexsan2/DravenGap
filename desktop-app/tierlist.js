// desktop-app/tierlist.js
// Summoner's Rift tier list (view 'tierlist', #tierlist-root; op.gg / u.gg / lolalytics style) and patch movers (op.gg "Buffs &
// Nerfs"), from the draft dataset the Time Period and Rank selectors choose (DD.tierData). A tier is the champion's shrunk win
// rate against its role's average (games-weighted), so rare picks with a lucky record don't top the list:
//   S+ >= +2.5 pts, S >= +1.5, A >= +0.5, B >= -0.5, C >= -1.5, D below.
// Niche picks (played there in under 10% of the champion's games, or picked in under 0.5% of games) are hidden unless asked for.
// A tier carries its uncertainty (maths audit V7): tiers are 1 point wide, about the SD of a mid-sample champion, so each row knows
// P(shown tier) = P(true difference from the role average falls inside that tier's band), from its shrunk win rate and SD (normal).
// Hover the tier for it and the range of tiers within the 90% interval; rows under 50% (and rows without an SD: not shrunk, few
// games) are marked "~".
// Patch movers: the biggest changes since the previous saved patch that are beyond noise. The patch trend compares the two patches'
// own snapshots against their role averages (index.html, patchTrendFor); the list tests all its rows at once (DD.evidence with
// nTests = rows shown), a stricter bar than one ▲/▼.
// Pool planner (pool-planner.js): your best 2-3 champions for the chosen role, the gaps and what to learn next.
// Loading / empty / error states come from DD.ui (ui-states.js).
(function () {
    'use strict';
    const DD = window.DD, root = document.getElementById('tierlist-root');
    if (!DD || !root) return;
    const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const ROLES = [['ALL', 'All roles'], ['TOP', 'Top'], ['JUNGLE', 'Jungle'], ['MIDDLE', 'Mid'], ['BOTTOM', 'Bot'], ['SUPPORT', 'Support']];
    const LANE = Object.fromEntries(ROLES);
    const TIERS = [['S+', 0.025], ['S', 0.015], ['A', 0.005], ['B', -0.005], ['C', -0.015], ['D', -Infinity]];
    const tierOf = d => TIERS.find(([, t]) => d >= t)[0];
    // [lower, upper) band of a tier, in win-rate fractions against the role average
    const bandOf = name => { const i = TIERS.findIndex(([n]) => n === name); return [TIERS[i][1], i > 0 ? TIERS[i - 1][1] : Infinity]; };
    const cdf = z => (DD.normCdf ? DD.normCdf(z) : 0.5 * (1 + Math.tanh(0.7978845608 * (z + 0.044715 * z * z * z))));
    // { p: P(shown tier), lo, hi: tiers at the 90% interval's ends } or null without an SD
    function tierSure(d, sd, tier) {
        if (!(sd > 0)) return null;
        const [lo, hi] = bandOf(tier);
        const p = (hi === Infinity ? 1 : cdf((hi - d) / sd)) - (lo === -Infinity ? 0 : cdf((lo - d) / sd));
        return { p, lo: tierOf(d - 1.645 * sd), hi: tierOf(d + 1.645 * sd) };
    }
    const S = { role: 'ALL', q: '', niche: false, sort: 'tier', data: null, loading: false, seq: 0, tab: 'list' };
    const champ = id => (DD.getChampions() || []).find(c => c.id === id) || null;
    const img = id => { const c = champ(id), v = DD.getLatestPatch && DD.getLatestPatch(); return c && v ? `${DD.ddragonBase}/cdn/${v}/img/champion/${c.image.full}` : ''; };
    const pts = v => `${v >= 0 ? '+' : ''}${(v * 100).toFixed(1)}`;
    const pct = (v, d = 2) => (v * 100).toFixed(d) + '%';

    async function load() {
        const seq = ++S.seq;
        S.loading = true; paint();
        let d = null;
        try { d = DD.tierData ? await DD.tierData() : null; } catch (e) { d = { error: e.message }; }
        if (seq !== S.seq) return;
        S.data = d; S.loading = false; paint();
    }
    // a patch saved (or downloaded) while the tier list is open can give it a previous patch: read again
    window.addEventListener('dd:archive-changed', () => { if (DD.currentView && DD.currentView() === 'tierlist') load(); });
    function rows() {
        const d = S.data;
        if (!d || d.error) return [];
        const q = S.q.trim().toLowerCase();
        return d.rows.filter(r => (S.role === 'ALL' || r.role === S.role) && (S.niche || (r.freq >= 0.1 && r.pick >= 0.005)) && (!q || r.name.toLowerCase().includes(q)))
            .map(r => { const dd = r.wr - (d.mean[r.role] || 0.5), tier = tierOf(dd); return { ...r, d: dd, tier, sure: tierSure(dd, r.sd, tier) }; });
    }
    function paint() {
        if (!root.firstChild) {
            root.innerHTML = `<div class="tl-wrap"><div class="tl-top" id="tl-top"></div><div class="tl-body" id="tl-body"></div></div>`;
            root.addEventListener('click', onClick);
            root.addEventListener('input', e => { if (e.target.id === 'tl-q') { S.q = e.target.value; paintBody(); } });
            root.addEventListener('change', e => { if (e.target.dataset.tl === 'niche') { S.niche = e.target.checked; paintBody(); } else if (e.target.dataset.tl === 'sort') { S.sort = e.target.value; paintBody(); } });
        }
        const d = S.data, top = root.querySelector('#tl-top');
        // the top row is built once and only its buttons and data chip are redrawn, so the Search box keeps its text, cursor and focus
        // when the list reloads (a download or save finishing, 'dd:archive-changed')
        if (!top.querySelector('#tl-q')) {
            top.innerHTML = `<div class="tl-head-row"><div class="tl-tabs"></div><div class="tl-meta-right"><span class="dg-prov-row"></span>${DD.help ? DD.help('tier') : ''}</div></div>
                <div class="tl-filter-row"><div class="tl-roles"></div><input type="text" id="tl-q" class="tl-q" placeholder="Filter champion…" value="${esc(S.q)}" autocomplete="off" spellcheck="false"></div>`;
        }
        top.querySelector('.tl-tabs').innerHTML = [['list', 'Tier list'], ['movers', 'Patch movers'], ['pool', 'Pool planner']].map(([k, n]) => `<button class="tl-tab${S.tab === k ? ' on' : ''}" data-tab="${k}">${n}</button>`).join('');
        top.querySelector('.tl-roles').innerHTML = ROLES.map(([k, n]) => `<button class="tl-role${S.role === k ? ' on' : ''}" data-role="${k}">${n}</button>`).join('');
        top.querySelector('.dg-prov-row').innerHTML = DD.provChip && DD.draftProv && d && !d.error ? DD.provChip('tier', DD.draftProv()) : '';
        paintBody();
    }
    function paintBody() {
        const body = root.querySelector('#tl-body');
        if (!body) return;
        if (S.loading && !S.data) { body.innerHTML = DD.ui.loading('Loading the tier list…', { rows: 8 }); return; }
        if (S.data && S.data.error) { body.innerHTML = DD.ui.error(S.data.error, { onRetry: load }); return; }
        if (!S.data) {
            body.innerHTML = DD.ui.empty('No data for this Time Period and Rank', 'Pick another Time Period or Rank at the top right, or download more in Saved data.', { label: 'Saved data…', act: 'saved-data' });
            return;
        }
        if (S.tab === 'pool') { if (window.DDPool) window.DDPool.render(body, S.role); return; }   // pool-planner.js (one role at a time)
        const list = rows();
        if (S.tab === 'movers') { body.innerHTML = moversHtml(list); return; }
        const order = { tier: (a, b) => b.d - a.d, wr: (a, b) => b.wr - a.wr, pick: (a, b) => b.pick - a.pick, games: (a, b) => b.games - a.games, name: (a, b) => a.name.localeCompare(b.name) };
        list.sort(order[S.sort] || order.tier);
        const trendMark = t => (t && t.flag ? `<span class="tl-tr ${t.d > 0 ? 'up' : 'down'}" title="${pts(t.d)} pts against the role average since patch ${esc(t.prevPatch)}">${t.d > 0 ? '▲' : '▼'}</span>` : '');
        const fmtP = p => (DD.fmtPP ? DD.fmtPP(p) : Math.round(p * 100) + '%');
        const tierTip = r => (r.sure ? `Tier ${r.tier}: ${fmtP(r.sure.p)} sure${r.sure.lo !== r.sure.hi ? ` (could be ${r.sure.lo} to ${r.sure.hi})` : ''}`
            : `Tier ${r.tier}: uncertain (too few games to measure how sure)`);
        const unsure = r => !r.sure || r.sure.p < 0.5;
        const gamesHead = S.data.effective ? '<th title="Effective games: what the pooled patches are worth today (older patches count less), not games played">Eff. games</th>' : '<th>Games</th>';
        body.innerHTML = `<div class="tl-controls"><label><input type="checkbox" data-tl="niche"${S.niche ? ' checked' : ''}> Show niche picks</label>
                <label>Sort <select data-tl="sort">${[['tier', 'Tier'], ['wr', 'Win rate'], ['pick', 'Pick rate'], ['games', 'Games'], ['name', 'Name']].map(([k, n]) => `<option value="${k}"${S.sort === k ? ' selected' : ''}>${n}</option>`).join('')}</select></label>
                <span class="tl-m">${list.length} champion${list.length === 1 ? '' : 's'} · ${esc(S.data.label)}</span></div>
            <table class="tl-table"><thead><tr><th>#</th><th>Tier</th><th class="l">Champion</th>${S.role === 'ALL' ? '<th class="l">Role</th>' : ''}<th title="Shrunk win rate (small samples pulled toward the role average)">Win rate</th><th title="Against the role's average">vs role</th><th>Pick rate</th><th title="Share of the champion's games played in this role">Role share</th>${gamesHead}</tr></thead><tbody>
            ${list.map((r, i) => `<tr class="tl-row" data-hub="${esc(r.champion)}" data-hub-role="${esc(r.role)}" title="${esc(r.name)}: open its page">
                <td class="tl-m">${i + 1}</td><td><span class="tl-tier t-${r.tier.replace('+', 'p')}${unsure(r) ? ' tl-unsure" style="opacity:0.6' : ''}" title="${esc(tierTip(r))}">${r.tier}${unsure(r) ? '<span class="tl-m">~</span>' : ''}</span></td>
                <td class="l"><img class="tl-ico" src="${esc(img(r.champion))}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">${esc(r.name)}${trendMark(r.trend)}</td>
                ${S.role === 'ALL' ? `<td class="l tl-m">${LANE[r.role]}</td>` : ''}
                <td><b>${pct(r.wr)}</b>${r.sd == null || r.sd > 0.008 ? '<span class="tl-m" title="Few games: still uncertain">*</span>' : ''}</td><td class="${r.d >= 0 ? 'delta-pos' : 'delta-neg'}">${pts(r.d)}</td>
                <td>${pct(r.pick, 1)}</td><td class="tl-m">${pct(r.freq, 0)}</td><td class="tl-m">${Math.round(r.games).toLocaleString()}</td></tr>`).join('') || `<tr><td colspan="9">${DD.ui.empty('No champion matches', S.q.trim() ? 'Clear the search box.' : 'Tick "Show niche picks" to include rarely played champion-roles.')}</td></tr>`}</tbody></table>`;
    }
    function moversHtml(list) {
        // all rows shown are tested at once: Šidák-corrected for their number (a single ▲/▼ uses the plain 95% bar)
        const nTests = list.filter(r => r.trend).length;
        const moved = t => (DD.evidence ? DD.evidence(t.raw != null ? t.raw : t.d, t.se, { minDiff: t.minDiff || 0.0075, nTests }).real : t.flag);
        const withTrend = list.filter(r => r.trend && moved(r.trend));
        // movers compare one patch with the one before: only Current Patch, Adaptive and a saved patch have that (a day window, Last N
        // patches or a range spans several), so downloading would change nothing for the other periods
        const tpSel = document.getElementById('time-period-select'), tp = (tpSel && tpSel.value) || 'patch';
        if (!list.some(r => r.trend) && !(tp === 'patch' || tp === 'adaptive' || tp.startsWith('p:'))) return DD.ui.empty('Patch movers compare single patches', `Pick Current Patch or a saved patch in Time Period to see what moved since the patch before. Current selection: ${S.data.label}.`);
        if (!list.some(r => r.trend)) return DD.ui.empty('No previous patch to compare with', `Patch movers need the previous patch saved for this rank (it is saved automatically when a patch ends, or from Saved data › Download more history). Current selection: ${S.data.label}.`, { label: 'Saved data…', act: 'saved-data' });
        const up = withTrend.filter(r => r.trend.d > 0).sort((a, b) => b.trend.d - a.trend.d).slice(0, 15);
        const down = withTrend.filter(r => r.trend.d < 0).sort((a, b) => a.trend.d - b.trend.d).slice(0, 15);
        const prev = (list.find(r => r.trend) || {}).trend.prevPatch;
        const col = (title, rs, cls) => `<div class="tl-col"><h3 class="${cls}">${title}</h3>${rs.map(r => `<div class="tl-mover" data-hub="${esc(r.champion)}" data-hub-role="${esc(r.role)}"><img class="tl-ico" src="${esc(img(r.champion))}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">
            <span class="tl-mn">${esc(r.name)} <span class="tl-m">${LANE[r.role]}</span></span><b class="${cls}" title="Raw change against the role average ${pts(r.trend.raw != null ? r.trend.raw : r.trend.d)} (± ${(r.trend.se * 100).toFixed(1)}); shown shrunk toward 0">${pts(r.trend.d)}</b><span class="tl-m" title="Raw win rate of each patch's own games">${pct(r.trend.prev, 1)} → ${pct(r.trend.now != null ? r.trend.now : r.wr, 1)}</span></div>`).join('') || '<div class="tl-m">None beyond noise.</div>'}</div>`;
        return `<p class="tl-note">This patch's own games against patch ${esc(prev)}'s (same rank), each against its role average, so a shift of the whole bracket doesn't count. Listed when the change is 0.75+ points and beyond noise for all ${nTests} champions tested at once, so ordinary patch-to-patch wobble is left out. The number is the change shrunk toward 0 (small samples move less); prev → now are the raw win rates.</p>
            <div class="tl-cols">${col('Rising', up, 'delta-pos')}${col('Falling', down, 'delta-neg')}</div>`;
    }
    function onClick(e) {
        const t = e.target.closest('[data-tab]'); if (t && t.closest('.tl-tabs')) { S.tab = t.dataset.tab; paint(); return; }
        const r = e.target.closest('[data-role]'); if (r && r.closest('.tl-roles')) { S.role = r.dataset.role; paint(); return; }
        const h = e.target.closest('[data-hub]'); if (h && DD.openChampion) DD.openChampion(h.dataset.hub, h.dataset.hubRole || null);
    }
    DD.onView(name => { if (name === 'tierlist') load(); });
    for (const id of ['time-period-select', 'rank-select']) {   // shown in this view too (index.html CSS); a new choice reloads
        const el = document.getElementById(id);
        if (el) el.addEventListener('change', () => { if (DD.currentView() === 'tierlist') setTimeout(load, 50); });
    }
    window.DDTier = {
        context: () => ({ role: S.role, tab: S.tab }),
        restore: c => { if (c && c.role) S.role = c.role; if (c && c.tab) S.tab = c.tab; paint(); },
        state: S, reload: load, tierOf
    };
})();
