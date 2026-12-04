// desktop-app/build-coach.js
// Personal build coaching (C8): the items you finish with in your own games on a champion and role (Profile's saved matches,
// profile:champ-summary) against the Coachless WPA tables for the same champion and role (the saved Builds data).
// "You buy X in 70% of your Ahri games; Y has +1.1 WPA (PP 96%)" is shown only with strong evidence (B1): X and Y are compared in the
// slot where you usually buy X (WPA depends on when an item is bought: a typical 2nd item is bought in games already partly decided),
// Y needs 1,000+ buys there, and P(true WPA of Y - true WPA of X > 0.5 points) >= 90% from both posterior SDs (independent rows).
// Your items whose WPA is very likely negative (PP <= 10%) are flagged.
// computeCoaching() is pure (Node tests load it with require); in the window it is window.DDCoach with a cache and a card renderer
// used by the Builds view and the champion hub (repaint on the 'coach-updated' event).
(function () {
    'use strict';
    const C = { minGames: 3, minShare: 0.4, pp: 0.9, gain: 0.005, minBuys: 1000, warnPp: 0.1 };
    const SLOTS = ['1', '2', '3', '4+'];
    function normCdf(z) { // Abramowitz-Stegun 7.1.26
        const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2);
        const poly = ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t;
        const erf = 1 - poly * Math.exp(-z * z / 2);
        return z >= 0 ? 0.5 * (1 + erf) : 0.5 * (1 - erf);
    }
    const adjOf = r => (r.adj != null ? r.adj : r.wpa);
    // P(theta_Y - theta_X > gain) for two independent posteriors N(adj, sd^2); null when a row has no SD (then the old rule is used)
    function probBetter(y, x) {
        if (!(y.sd > 0) || !(x.sd > 0)) return null;
        return normCdf((adjOf(y) - adjOf(x) - C.gain) / Math.hypot(y.sd, x.sd));
    }
    // the slot where the player's item is usually bought: the slot table with the most buys of it ('all' when no slot table has it)
    function modalSlot(id, slotTables) {
        let best = null, buys = -1;
        for (const s of SLOTS) {
            const r = ((slotTables && slotTables[s]) || []).find(x => String(x.id) === String(id));
            if (r && (r.buys || 0) > buys) { best = s; buys = r.buys || 0; }
        }
        return best;
    }
    const POS = { TOP: 'TOP', JUNGLE: 'JUNGLE', MIDDLE: 'MIDDLE', BOTTOM: 'BOTTOM', SUPPORT: 'UTILITY' };

    // mine: profile:champ-summary result; tables: { legendaries:[row], boots:[row] } with row = { id, name, img, wpa, adj, pp, buys, pickRate }
    // -> { status:'ok'|'few-games'|'no-items', games, rows:[{ kind, item, share, alt|null, warn }] }
    // tables.slots = { legendaries: { '1': [row], ... }, boots: {...} } (optional: without it the all-slots table is used)
    function computeCoaching(mine, tables, role) {
        const bucket = mine && mine.items && mine.items[POS[role] || role];
        const games = bucket ? bucket.games : 0;
        if (games < C.minGames) return { status: 'few-games', games };
        const rows = [];
        for (const kind of ['legendaries', 'boots']) {
            const table = (tables && tables[kind]) || [];
            const byId = new Map(table.map(r => [String(r.id), r]));
            const yours = Object.entries(bucket.freq || {}).map(([id, n]) => ({ r: byId.get(String(id)), share: n / games })).filter(x => x.r && x.share >= C.minShare);
            const yourIds = new Set(yours.map(x => String(x.r.id)));
            const slotTables = tables && tables.slots && tables.slots[kind];
            for (const { r, share } of yours.sort((a, b) => b.share - a.share)) {
                // compare inside the slot where you usually buy it (B1); the row shown for you stays the all-slots one
                const slot = slotTables ? modalSlot(r.id, slotTables) : null;
                const sTable = slot ? slotTables[slot] : table;
                const x = (slot && sTable.find(z => String(z.id) === String(r.id))) || r;
                const alt = sTable.filter(y => !yourIds.has(String(y.id)) && (y.buys || 0) >= C.minBuys && (() => {
                    const p = probBetter(y, x);
                    if (p != null) return p >= C.pp;                                  // "Y beats X", both uncertainties counted
                    return y.pp != null && y.pp >= C.pp && adjOf(y) - adjOf(x) >= C.gain; // rows without an SD (older callers)
                })()).sort((a, b) => adjOf(b) - adjOf(a))[0] || null;
                rows.push({ kind, item: r, share, alt, slot, warn: r.pp != null && r.pp <= C.warnPp });
            }
        }
        return { status: rows.length ? 'ok' : 'no-items', games, rows };
    }

    if (typeof window === 'undefined' || !window.DD) { if (typeof module !== 'undefined') module.exports = { computeCoaching, THRESHOLDS: C }; return; }

    // ------------------------------------------------------------------------------------------------ window side
    const DD = window.DD;
    const api = window.electronAPI && window.electronAPI.feature;
    const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const wpa = v => (v == null ? '–' : `${v >= 0 ? '+' : ''}${(v * 100).toFixed(2)}`);
    const pp = v => (v == null ? '–' : `<span class="${DD.ppClass ? DD.ppClass(v) : ''}">${DD.fmtPP ? DD.fmtPP(v) : Math.round(v * 100) + '%'}</span>`);
    const cache = new Map();   // "champ|role|period" -> { loading } | { result, acct, games, champGames } | { error }
    let summaryCache = new Map(); // champ -> profile:champ-summary promise (one per session view)
    // The Coachless tables follow the Time Period (per patch, Emerald+: the Rank does not change them), so the period is part of the
    // cache key: a change made anywhere is picked up the next time a card is drawn.
    const keyOf = (champ, role) => { const tp = document.getElementById('time-period-select'); return `${champ}|${role}|${(tp && tp.value) || 'patch'}`; };

    // "Which account is mine?" is answered once, in the main process (profile:owner: the client's account, else the last one seen,
    // else Settings > Default account), like the champion page and the Duo tab, so the card also shows with the client closed.
    async function ownerAccount() {
        let fb = null;
        try { const s = await window.electronAPI.getSettings(); if (s && s.profileAccount && s.profileAccount.gameName && s.profileAccount.tagLine) fb = { gameName: s.profileAccount.gameName, tagLine: s.profileAccount.tagLine, platform: s.profileAccount.platform || 'EUW1' }; } catch (e) { /* none */ }
        try {
            const r = await api.invoke('profile:owner', fb ? { fallback: fb } : {});
            if (r && r.ok && r.owner) return { gameName: r.owner.gameName, tagLine: r.owner.tagLine, platform: r.owner.platform, puuid: r.owner.puuid || undefined };
        } catch (e) { /* the main process could not answer: the client's account, else the setting */ }
        try { const r = await api.invoke('profile:me'); if (r && r.ok && r.me && r.me.platform) return { gameName: r.me.gameName, tagLine: r.me.tagLine, platform: r.me.platform }; } catch (e) { /* client down */ }
        return fb;
    }
    async function load(champ, role, key) {
        // entries of the same champion and role for another period are not needed any more
        for (const k of [...cache.keys()]) if (k !== key && k.startsWith(`${champ}|${role}|`) && !cache.get(k).loading) cache.delete(k);
        cache.set(key, { loading: true });
        try {
            const c = (DD.getChampions() || []).find(x => x.id === champ);
            const acct = await ownerAccount();
            if (!acct || !c) { cache.set(key, { error: 'no-account' }); return; }
            if (!summaryCache.has(champ)) summaryCache.set(champ, api.invoke('profile:champ-summary', { champId: Number(c.key), ...acct }));
            const [mine, tables] = await Promise.all([summaryCache.get(champ), DD.buildsTables ? DD.buildsTables(champ, role) : null]);
            if (!mine || !mine.ok) { cache.set(key, { error: (mine && mine.error) || 'unavailable' }); return; }
            if (!tables || !tables.saved) { cache.set(key, { error: 'no-builds' }); return; }
            cache.set(key, { result: computeCoaching(mine, tables, role), acct, champGames: mine.games, patches: tables.patches, missing: tables.missing });
        } catch (e) { cache.set(key, { error: e.message }); }
        finally { window.dispatchEvent(new CustomEvent('coach-updated', { detail: { champ, role } })); }
    }
    // the card for the Builds view / hub; '' until loaded (then 'coach-updated' asks the caller to repaint)
    function html(champ, role) {
        if (!champ || !role || !api) return '';
        const key = keyOf(champ, role), e = cache.get(key);
        if (!e) { load(champ, role, key); return ''; }
        if (e.loading || e.error) return '';          // nothing to coach (no account, no builds, Profile unavailable): stay quiet
        const r = e.result, name = (DD.getChampions() || []).find(x => x.id === champ);
        const cname = esc(name ? name.name : champ), roleName = { TOP: 'Top', JUNGLE: 'Jungle', MIDDLE: 'Mid', BOTTOM: 'Bot', SUPPORT: 'Support' }[role] || role;
        const headFor = sub => `<div class="coach-h">Your build vs the data ${DD.help ? DD.help('coaching') : ''}${sub ? ` <span class="coach-m">${sub}</span>` : ''}</div>`;
        const head = headFor(`${r.games} of your ${cname} ${roleName} games in Profile`);
        if (r.status === 'few-games') return e.champGames ? `<div class="coach">${headFor('')}<div class="coach-m">Not enough of your ${cname} ${roleName} games saved in Profile yet (${r.games}; needs ${C.minGames}).</div></div>` : '';
        if (r.status === 'no-items') return `<div class="coach">${head}<div class="coach-m">No item you finish with in ${Math.round(C.minShare * 100)}%+ of these games is in the Coachless tables.</div></div>`;
        const icon = it => `<img class="coach-ico" src="${esc(it.img)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">`;
        const rows = r.rows.map(x => `<div class="coach-row${x.alt ? ' alt' : x.warn ? ' warn' : ''}">
            <div class="coach-you">${icon(x.item)}<b>${esc(x.item.name)}</b> <span class="coach-m">you: ${Math.round(x.share * 100)}% of games</span> · WPA <b class="${x.item.wpa >= 0 ? 'delta-pos' : 'delta-neg'}">${wpa(x.item.adj != null ? x.item.adj : x.item.wpa)}</b> · PP ${pp(x.item.pp)}</div>
            ${x.alt ? `<div class="coach-alt">→ ${icon(x.alt)}<b>${esc(x.alt.name)}</b>: WPA <b class="delta-pos">${wpa(x.alt.adj != null ? x.alt.adj : x.alt.wpa)}</b> · PP ${pp(x.alt.pp)} <span class="coach-m">(${Math.round(x.alt.buys).toLocaleString()} buys, ${Math.round((x.alt.pickRate || 0) * 1000) / 10}% of ${x.slot ? ({ 1: '1st', 2: '2nd', 3: '3rd', '4+': '4th+' }[x.slot] + ' ') : ''}${x.kind === 'boots' ? 'boots' : 'legendary'} purchases)</span></div>`
                : x.warn ? `<div class="coach-alt coach-m">Its WPA is very likely negative for ${cname} ${roleName}.</div>` : `<div class="coach-alt coach-m">In line with the data: nothing clearly better.</div>`}</div>`).join('');
        // "patches 16.17–16.20 · 16.19 missing": one range for the period, plus the patches with no saved data for this champion
        const L = DD.patchLabels, list = e.patches || [];
        const span = (L && L.range ? L.range(list) : list.join(', ')) + (L && L.missingNote && Array.isArray(e.missing) ? L.missingNote(e.missing) : '');
        return `<div class="coach">${head}${rows}<div class="coach-m coach-foot">WPA adjusted for sample size, patch${list.length > 1 ? 'es' : ''} ${esc(span)}. Items are compared in the slot where you usually buy them. A swap is suggested only when it is at least 90% likely to be better by 0.5 WPA or more.</div></div>`;
    }
    window.addEventListener('builds-updated', () => { for (const k of [...cache.keys()]) if (!cache.get(k).loading) cache.delete(k); });
    // new games saved in Profile (after a game, or a backfill): read them again next time
    if (api) api.on('profile:update', ev => { if (ev && ['matches', 'ledger', 'personal'].includes(ev.kind)) { summaryCache = new Map(); for (const k of [...cache.keys()]) if (!cache.get(k).loading) cache.delete(k); } });
    window.DDCoach = { html, computeCoaching, THRESHOLDS: C, _cache: cache };
})();
