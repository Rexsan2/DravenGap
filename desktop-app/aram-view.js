// desktop-app/aram-view.js
// Renderer side of the ARAM Mayhem mode; renders into #aram-root only.
// Data comes from aram-main.js over window.electronAPI.feature ('aram:*'). Champ select is polled only while the view is visible.
(function () {
    'use strict';
    const root = document.getElementById('aram-root');
    if (!root || !window.DD || !window.electronAPI || !window.electronAPI.feature) return;
    const api = window.electronAPI.feature;
    const DD = window.DD;

    const ALIASES = { wukong: 'monkeyking', nunuwillump: 'nunu', renataglasc: 'renata', nunuandwillump: 'nunu' };
    const norm = s => String(s || '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z]/g, '');
    const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const fmt1 = n => (n == null ? '-' : (Math.round(n * 10) / 10).toFixed(1));
    const fmt2 = n => (n == null ? '-' : (Math.round(n * 100) / 100).toFixed(2));
    const fmtInt = n => (n == null ? '-' : Number(n).toLocaleString('en-US'));
    const signed = n => (n == null ? '' : (n >= 0 ? '+' : '') + fmt1(n));
    const deltaCls = n => (n == null ? '' : n > 0.05 ? 'pos' : n < -0.05 ? 'neg' : 'flat');
    const LOW_APPEARANCE = 2;   // augment rows below this appearance rate (%) are dimmed
    // arammayhem.com stopped listing augment win rates per champion (2026-10): then the rows keep the site's order for the champion
    // and show the augment's tier / rank among its rarity and overall instead of WR and "vs champ"
    const hasWr = list => (list || []).some(a => a.wr != null);
    const augHead = list => (hasWr(list)
        ? '<div class="aram-listhead aug"><span>Augment</span><span class="h-app">Appears</span><span class="h-wr">WR</span><span class="h-d">vs champ</span></div>'
        : '<div class="aram-hint aram-nowr">arammayhem.com no longer publishes augment win rates per champion: these are in its recommended order for this champion, with each augment\'s tier in its rarity and overall.</div><div class="aram-listhead aug"><span>Augment</span><span class="h-app">Appears</span><span class="h-wr" title="Tier and rank among augments of this rarity">Tier</span><span class="h-d" title="Tier and rank among all augments">Overall</span></div>');
    const tierTxt = (t, r) => (t ? `${t}${r != null ? ` #${r}` : ''}` : '–');
    const tierCls = t => (t ? ' t-' + t[0].toLowerCase() : '');
    function augRows(list, base) {
        const wr = hasWr(list);
        const augs = wr ? [...list].sort((x, y) => (y.wr || 0) - (x.wr || 0)) : [...list].sort((x, y) => (x.order || 0) - (y.order || 0));
        if (!augs.length) return '<div class="aram-empty small">No augments of this rarity listed.</div>';
        return augs.map(a => {
            const d = a.wr != null && base != null ? a.wr - base : null;
            const cells = wr ? `<span class="aram-wr">${fmt2(a.wr)}%</span><span class="aram-delta ${deltaCls(d)}">${signed(d)}</span>`
                : `<span class="aram-wr aram-tier${tierCls(a.tier)}">${esc(tierTxt(a.tier, a.rank))}</span><span class="aram-delta aram-tier${tierCls(a.overallTier)}">${esc(tierTxt(a.overallTier, a.overallRank))}</span>`;
            return `<div class="aram-arow${a.appearance != null && a.appearance < LOW_APPEARANCE ? ' low' : ''}">
                ${a.icon ? `<img class="aram-aug" src="${esc(a.icon)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">` : '<span class="aram-aug"></span>'}
                <span class="aram-aname">${esc(a.name)}</span><span class="aram-app">${a.appearance == null ? '–' : fmt2(a.appearance) + '%'}</span>${cells}</div>`;
        }).join('');
    }

    const S = {
        ready: false, active: false, tier: null, tierErr: null, ddByNorm: new Map(), ddById: new Map(), bySlug: new Map(),
        cs: null, csSig: '', inCs: false, autoMine: 0, manual: new Map(), selected: null, view: 'auto', search: '', rarity: 'prismatic',
        build: {}, items: {}, itemMeta: null, spellMeta: null, timer: null, polling: false, lastErr: ''
    };

    // ---- champion mapping (arammayhem entries <-> Data Dragon) ----------------------------------------------------------
    function buildMaps() {
        S.ddByNorm.clear(); S.ddById.clear(); S.bySlug.clear();
        for (const c of DD.getChampions() || []) { S.ddByNorm.set(norm(c.id), c); S.ddByNorm.set(norm(c.name), c); S.ddById.set(Number(c.key), c); }
        if (!S.tier) return;
        for (const e of S.tier.champions) {
            const first = norm((e.search || '').split(' ')[0]);
            const cand = [norm(e.slug), norm(e.name), ALIASES[norm(e.slug)], ALIASES[norm(e.name)], first];
            let dd = null;
            for (const k of cand) if (k && (dd = S.ddByNorm.get(k))) break;
            if (!dd && norm(e.name).length > 3) { // "Nunu & Willump" style: Data Dragon name starts with the slug
                for (const c of S.ddById.values()) if (norm(c.name).startsWith(norm(e.slug)) && norm(e.slug).length >= 4) { dd = c; break; }
            }
            e.dd = dd ? dd.id : null; e.ddKey = dd ? Number(dd.key) : null;
            S.bySlug.set(e.slug, e);
        }
    }
    const entryByKey = key => { for (const e of S.bySlug.values()) if (e.ddKey === key) return e; return null; };
    const champIcon = e => {
        const dd = e && e.dd && S.ddByNorm.get(norm(e.dd));
        const v = DD.getLatestPatch && DD.getLatestPatch();
        return dd && v ? `${DD.ddragonBase}/cdn/${v}/img/champion/${dd.image.full}` : (e && e.image) || '';
    };
    const unmapped = () => (S.tier ? S.tier.champions.filter(e => !e.dd).map(e => e.slug) : []);

    // ---- Data Dragon items / spells (with fallback to older versions for removed item ids) -----------------------------
    const itemCache = new Map();   // id -> { name, img } | null
    let latestItems = null, versionsPromise = null, oldBusy = false;
    const oldVersionItems = new Map();
    async function ddJson(url) { try { const r = await fetch(url); return r.ok ? await r.json() : null; } catch (e) { return null; } }
    // Asked with every build opened. A failed item.json / summoner.json is tried again then (until it loads, items show the CDN
    // icon by id), and items that could not be named ('#id', e.g. Data Dragon was unreachable) are looked up again too.
    async function loadStatic() {
        for (const [k, c] of itemCache) if (!c.img) itemCache.delete(k);
        if (S.itemMeta && S.spellMeta) return;
        const v = DD.getLatestPatch();
        const [it, sp] = await Promise.all([S.itemMeta ? null : ddJson(`${DD.ddragonBase}/cdn/${v}/data/en_US/item.json`), S.spellMeta ? null : ddJson(`${DD.ddragonBase}/cdn/${v}/data/en_US/summoner.json`)]);
        if (it && it.data) { latestItems = it.data; S.itemMeta = true; }
        if (sp && sp.data) { S.spellMeta = {}; for (const s of Object.values(sp.data)) S.spellMeta[s.key] = { name: s.name, file: s.image && s.image.full }; }
    }
    function item(id) {
        const key = String(id);
        if (itemCache.has(key)) return itemCache.get(key);
        const v = DD.getLatestPatch();
        if (latestItems && latestItems[key]) { const r = { name: latestItems[key].name, img: `${DD.ddragonBase}/cdn/${v}/img/item/${key}.png` }; itemCache.set(key, r); return r; }
        if (latestItems) pendingOld.add(key), setTimeout(resolveOld, 0);
        return { name: key, img: latestItems ? '' : `${DD.ddragonBase}/cdn/${v}/img/item/${key}.png` };
    }
    const pendingOld = new Set();
    async function resolveOld() {
        if (oldBusy || !pendingOld.size) return;
        oldBusy = true;
        try {
            if (!versionsPromise) versionsPromise = ddJson(`${DD.ddragonBase}/api/versions.json`);
            const list = await versionsPromise;
            if (!list) versionsPromise = null;   // failed: asked again next time instead of never
            const versions = (list || []).filter(v => /^\d+\.\d+\.\d+$/.test(v)).slice(1, 60);
            for (const v of versions) {
                if (!pendingOld.size) break;
                let items = oldVersionItems.get(v);
                if (!items) { const j = await ddJson(`${DD.ddragonBase}/cdn/${v}/data/en_US/item.json`); if (!j) continue; items = j.data || {}; oldVersionItems.set(v, items); }
                for (const id of [...pendingOld]) if (items[id]) { itemCache.set(id, { name: items[id].name, img: `${DD.ddragonBase}/cdn/${v}/img/item/${id}.png` }); pendingOld.delete(id); }
            }
            for (const id of pendingOld) itemCache.set(id, { name: '#' + id, img: '' });
            pendingOld.clear();
        } finally { oldBusy = false; }
        renderBuild();
    }
    const itemIcon = (id, count) => { const it = item(id); return `<span class="aram-item" title="${esc(it.name)}">${it.img ? `<img src="${esc(it.img)}" alt="${esc(it.name)}" loading="lazy" onerror="this.style.visibility='hidden'">` : `<span class="aram-item-missing">${esc(it.name)}</span>`}${count > 1 ? `<b>x${count}</b>` : ''}</span>`; };
    const spellIcon = (id, fallbackName) => {
        const m = S.spellMeta && S.spellMeta[id];
        const v = DD.getLatestPatch();
        return m && m.file ? `<span class="aram-item" title="${esc(m.name)}"><img src="${DD.ddragonBase}/cdn/${v}/img/spell/${esc(m.file)}" alt="${esc(m.name)}"></span>` : `<span class="aram-chip">${esc(fallbackName || id)}</span>`;
    };

    // ---- data loading ---------------------------------------------------------------------------------------------------
    // Cache key (as aram-main names it) -> error of its last failed background refresh ('aram:updated' with an error): the view
    // then says "saved copy, could not refresh" instead of "refreshing". Cleared by a successful refresh or a fresh answer.
    const failedRefresh = new Map();
    const itemsKey = slug => `items-${slug}-all`;
    const forget = (key, r) => { if (r && r.ok && !r.stale) failedRefresh.delete(key); };
    // A chip's "Refresh now" message from what main answered (a failed fetch with a saved copy is { ok:true, stale:true, error })
    const refreshMsg = r => ({ message: r && r.error ? `Could not refresh: ${r.error}${r.ok ? ' (showing the saved copy)' : ''}` : 'Fetched again.' });
    async function loadTier(force) {
        const r = await api.invoke('aram:tier-list', { force: !!force }).catch(e => ({ ok: false, error: e.message }));
        if (r && r.ok) { S.tier = Object.assign({}, r.data, { fetchedAt: r.fetchedAt, stale: r.stale }); S.tierErr = r.error || null; buildMaps(); forget('tier-list', r); }
        else S.tierErr = (r && r.error) || 'Could not load the tier list';
        return r;
    }
    // -> { champ, items }: what main answered for the augments page and the LoLalytics items
    async function loadBuild(slug, force) {
        if (!slug) return null;
        S.build[slug] = Object.assign(S.build[slug] || {}, { loading: true });
        renderBuild();
        const [c, i] = await Promise.all([
            api.invoke('aram:champion', { slug, force: !!force }).catch(e => ({ ok: false, error: e.message })),
            api.invoke('aram:items', { slug, tier: 'all', force: !!force }).catch(e => ({ ok: false, error: e.message })),
            loadStatic()
        ]);
        S.build[slug] = { loading: false, champ: c, items: i };
        forget('champion-' + slug, c); forget(itemsKey(slug), i);
        if (S.selected === slug) renderBuild();
        return { champ: c, items: i };
    }
    // Only the LoLalytics items again (their Retry button, or re-selecting a champion whose items failed); force skips the cache
    async function loadItems(slug, force) {
        const b = S.build[slug];
        if (!b || b.loading) return;
        b.items = { loading: true };
        if (S.selected === slug) renderBuild();
        const [i] = await Promise.all([api.invoke('aram:items', { slug, tier: 'all', force: !!force }).catch(e => ({ ok: false, error: e.message })), loadStatic()]);
        if (S.build[slug] !== b) return;   // a full reload replaced this entry meanwhile
        b.items = i; forget(itemsKey(slug), i);
        if (S.selected === slug) renderBuild();
    }
    function select(slug) {
        S.selected = slug;
        renderLeft();
        const b = S.build[slug];
        if (!b || (!b.loading && !(b.champ && b.champ.ok))) { loadBuild(slug); return; }
        if (!b.loading && !(b.items && (b.items.ok || b.items.loading))) loadItems(slug, false); else renderBuild();
    }

    // ---- champ select polling -------------------------------------------------------------------------------------------
    async function poll() {
        if (S.polling || !S.active) return;
        S.polling = true;
        try {
            const r = await api.invoke('aram:champ-select', {});
            S.cs = r && r.ok ? r.data : null;
        } catch (e) { S.cs = null; }
        finally { S.polling = false; }
        const d = S.cs;
        const sig = d ? JSON.stringify([d.connected, d.inChampSelect, d.inGame, d.phase, d.isMayhem, d.isAram, d.mine, d.bench, d.team, d.rerolls]) : '';
        // Really outside champion select: the client answered with another phase. A failed poll (no answer, client not found, or
        // a champion select session that could not be read) does not count, so one bad poll changes nothing below.
        const outside = !!(d && d.connected && !d.inChampSelect && d.phase !== 'ChampSelect');
        // A new champion select: champions added by hand and the tab choice belonged to the previous one, so the list starts again
        // from what the client reports, on "Recommended picks"
        if (d && d.inChampSelect && !S.inCs) { S.manual.clear(); if (S.view !== 'auto') { S.view = 'auto'; S.search = ''; } }
        if (d && d.inChampSelect) S.inCs = true; else if (outside) S.inCs = false;
        // Follow your own champion: whenever it changes (first pick, reroll, bench swap) its build opens automatically.
        // Clicking another row overrides this until your champion changes again. Checked every poll, not only on a change,
        // because the tier list (needed to map the champion) may still be loading when your champion first appears.
        const mine = d && (d.inChampSelect || d.inGame) ? d.mine : 0;
        if (mine && mine !== S.autoMine) {
            const e = entryByKey(mine);
            if (e) { S.autoMine = mine; select(e.slug); }
        } else if (!mine && outside) S.autoMine = 0;
        if (sig !== S.csSig) {
            S.csSig = sig;
            renderTop(); renderLeft();
            if (S.view === 'auto' && S.cs && S.cs.inChampSelect) prefetchAvailable();
        }
    }
    function startPolling() { if (S.timer) return; poll(); S.timer = setInterval(poll, 1200); }
    function stopPolling() { if (S.timer) clearInterval(S.timer); S.timer = null; }

    // Prefetch builds for at most the champions currently available (own + bench), a few at a time via the main-process limiter.
    const prefetched = new Set();
    function prefetchAvailable() {
        const slugs = available().slice(0, 12).map(a => a.entry && a.entry.slug).filter(Boolean);
        for (const s of slugs) if (!prefetched.has(s)) { prefetched.add(s); api.invoke('aram:champion', { slug: s }).catch(() => {}); }
    }

    // ---- available champions --------------------------------------------------------------------------------------------
    function available() {
        const out = new Map();   // ddKey -> { entry, sources:Set }
        const add = (key, src) => {
            if (!key) return;
            const e = entryByKey(key);
            if (!e) return;
            if (!out.has(key)) out.set(key, { entry: e, sources: new Set() });
            out.get(key).sources.add(src);
        };
        const d = S.cs;
        if (d && d.inGame) add(d.mine, 'current'); // loading screen / in game: your champion only (champ select is over)
        if (d && d.inChampSelect) {
            add(d.mine, 'current');
            for (const b of d.bench || []) add(b, 'bench');
            for (const t of d.team || []) add(t.championId, 'teammate');
        }
        for (const key of S.manual.keys()) add(key, 'manual');
        // B11: no game counts exist, so a win-rate order cannot be told from noise, and the site's tier / rank (its own score) often
        // disagree with it (tier C at 53.9% above tier S at 49.8%). The site's rank orders the list; win rate breaks ties and fills in
        // for champions without a rank. Both numbers are shown in each row.
        return [...out.values()].sort((a, b) => (a.entry.rank != null ? a.entry.rank : Infinity) - (b.entry.rank != null ? b.entry.rank : Infinity) || b.entry.wr - a.entry.wr);
    }

    // ---- rendering ------------------------------------------------------------------------------------------------------
    function skeleton() {
        root.innerHTML = `<div class="aram-wrap">
            <div class="aram-top" id="aram-top"></div>
            <div class="aram-cols">
                <section class="aram-left" id="aram-left"></section>
                <section class="aram-right" id="aram-right"></section>
            </div></div>`;
        root.querySelector('#aram-left').addEventListener('click', onLeftClick);
        root.querySelector('#aram-left').addEventListener('input', onLeftInput);
        root.querySelector('#aram-left').addEventListener('change', onLeftCommit);
        root.querySelector('#aram-left').addEventListener('keydown', onLeftCommit);
        root.querySelector('#aram-right').addEventListener('click', onRightClick);
        root.querySelector('#aram-top').addEventListener('click', onTopClick);
    }

    // After the tier chip: "refreshing" while a background refresh runs, or the saved copy's failed refresh (then nothing is running)
    const staleNote = (stale, err) => (err ? ` &middot; <span class="aram-stale">saved copy &middot; could not refresh: ${esc(err)}</span>` : stale ? ' &middot; <span class="aram-stale">refreshing</span>' : '');
    function renderTop() {
        const el = root.querySelector('#aram-top'); if (!el) return;
        const d = S.cs, t = S.tier;
        let status;
        if (!d || !d.connected) status = '<span class="aram-dot off"></span>League client not detected: showing the full tier list. You can add the champions you have by hand.';
        else if (d.inGame) status = `<span class="aram-dot on"></span>In game${d.queueName ? ` (${esc(d.queueName)})` : ''}: showing your champion's build.`;
        else if (!d.inChampSelect) status = `<span class="aram-dot off"></span>Not in champion select (${esc(d.phase || 'idle')}).`;
        else if (!d.isMayhem) status = `<span class="aram-dot warn"></span>In champion select, but the queue is <b>${esc(d.queueName || 'not ARAM: Mayhem')}</b>${d.isAram ? ' (regular ARAM: augments do not apply, win rates are Mayhem figures)' : ''}.`;
        else status = `<span class="aram-dot on"></span>ARAM: Mayhem champion select${d.rerolls != null ? ` &middot; rerolls left: <b>${d.rerolls}</b>` : ''}.`;
        const meta = t ? `${chip('aram-tier', { title: 'ARAM Mayhem tier list', source: 'arammayhem.com', url: 'https://arammayhem.com/tier-list/', period: `Patch ${t.patch || '?'}`,
                updatedAt: t.dataDate || null, fetchedAt: t.fetchedAt, stale: !!t.stale, rows: [['Champions', String(t.champions.length)], ['Average WR', fmt1(t.avgWr) + '%']],
                note: 'Cached on this PC for about 6 hours and refreshed in the background.', onRefresh: async () => refreshMsg(await reload()) })}
                ${DD.help ? DD.help('aram') : ''}${staleNote(t.stale, S.tierErr || (t.stale && failedRefresh.get('tier-list')))}` : '';
        el.innerHTML = `<div class="aram-status">${status}</div><div class="aram-meta">${meta}
            <a href="https://arammayhem.com/tier-list/" target="_blank" rel="noopener" class="aram-link">arammayhem.com</a>
            <button class="aram-btn" data-act="reload" title="Re-fetch the tier list and the selected champion">Refresh</button></div>`;
    }

    // addable: the Full tier list shows "+" on champions not in Recommended picks yet (adds them by hand)
    function rowHtml(e, sources, selected, addable) {
        const avg = S.tier ? S.tier.avgWr : 50;
        const d = e.wr - avg;
        const tags = sources ? [...sources].map(s => `<span class="aram-src ${s}">${s}</span>`).join('') : '';
        return `<div class="aram-row${selected ? ' sel' : ''}" data-slug="${esc(e.slug)}">
            <img class="aram-champ" src="${esc(champIcon(e))}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">
            <div class="aram-name">${esc(e.name)}<div class="aram-sub">${tags}${e.tags.length ? `<span class="aram-role">${esc(e.tags.join(' / '))}</span>` : ''}</div></div>
            <span class="aram-tier t-${esc((e.tier || '').replace('+', 'p').toLowerCase())}">${esc(e.tier || '')}</span>
            <span class="aram-wr">${fmt2(e.wr)}%</span>
            <span class="aram-delta ${deltaCls(d)}">${signed(d)}</span>
            ${sources && sources.has('manual') ? `<button class="aram-x" data-rm="${e.ddKey}" title="Remove">&times;</button>`
                : addable && e.ddKey ? `<button class="aram-x aram-add" data-add="${e.ddKey}" title="Add to Recommended picks (a champion you have)">+</button>` : ''}
        </div>`;
    }

    function renderLeft() {
        const el = root.querySelector('#aram-left'); if (!el) return;
        const keepFocus = document.activeElement && document.activeElement.id === 'aram-search';
        const pos = keepFocus ? document.activeElement.selectionStart : 0;
        if (!S.tier) {
            el.innerHTML = `<div class="aram-empty">${S.tierErr ? `Could not load the ARAM Mayhem tier list: ${esc(S.tierErr)}<br><button class="aram-btn" data-act="reload">Retry</button>` : 'Loading the ARAM Mayhem tier list...'}</div>`;
            return;
        }
        const avail = available();
        const inCs = !!(S.cs && S.cs.inChampSelect);
        const mode = S.view === 'auto' ? (avail.length ? 'avail' : 'all') : S.view;
        let body = '';
        if (mode === 'avail') {
            body = avail.length ? avail.map(a => rowHtml(a.entry, a.sources, a.entry.slug === S.selected)).join('')
                : inCs ? '<div class="aram-empty">In champion select, but the client has not reported your champion yet. It appears here as soon as it does; you can also add champions by hand.</div>'
                : '<div class="aram-empty">No champions yet. Enter champion select, or add champions by hand.</div>';
            if (inCs && S.cs.rerolls) body += `<div class="aram-note">${S.cs.rerolls} reroll(s) left: a reroll gives a random champion, so it is not listed.</div>`;
        } else {
            const q = norm(S.search);
            const list = S.tier.champions.filter(e => !q || norm(e.name).includes(q) || norm(e.slug).includes(q) || norm(e.search).includes(q));
            body = list.map(e => {
                const a = avail.find(x => x.entry === e);
                return rowHtml(e, a ? a.sources : null, e.slug === S.selected, !a);
            }).join('') || '<div class="aram-empty">No champion matches.</div>';
        }
        el.innerHTML = rerollAdviceHtml() + `<div class="aram-tabs">
                <button class="aram-tab${mode === 'avail' ? ' on' : ''}" data-aview="avail">Recommended picks (${avail.length})</button>
                <button class="aram-tab${mode === 'all' ? ' on' : ''}" data-aview="all">Full tier list</button>
            </div>
            <div class="aram-listhead"><span>${mode === 'avail' ? 'Available to you, in arammayhem.com\'s rank order' : 'All champions by Mayhem win rate'}</span><span class="h-tier">Tier</span><span class="h-wr">WR</span><span class="h-d">vs avg</span></div>
            ${mode === 'all' ? `<input id="aram-search" class="aram-search" type="search" placeholder="Search champion (search to also add it by hand with +)" value="${esc(S.search)}">` : ''}
            ${mode === 'avail' ? `<input id="aram-search" class="aram-search" type="search" placeholder="Add a champion by hand..." value="${esc(S.search)}" list="aram-dl">${datalist()}` : ''}
            <div class="aram-list">${body}</div>`;
        if (mode === 'avail' && S.search) { /* suggestions are in the datalist */ }
        if (keepFocus) { const i = el.querySelector('#aram-search'); if (i) { i.focus(); try { i.setSelectionRange(pos, pos); } catch (e) { /* type=search */ } } }
    }
    // Reroll / bench advice (champ select): your champion against what a reroll gives on average (every champion's Mayhem WR
    // counts equally: a reroll is random over the pool) and against the best champion on the bench right now.
    function rerollAdviceHtml() {
        const a = rerollAdvice();
        if (a) return a.html;
        const d = S.cs;   // ARAM champion select, nothing known about your champion yet (not even from the client's other fields)
        if (d && d.inChampSelect && d.isAram && S.tier && !d.mine && !(d.bench && d.bench.length)) return '<div class="aram-advice"><div class="aram-advice-main">Waiting for your champion</div><div class="aram-advice-sub">The client has not reported it yet. It appears here with its build as soon as it does.</div></div>';
        return '';
    }
    function rerollAdvice() {
        const d = S.cs;
        if (!d || !d.inChampSelect || !S.tier || !d.mine) return null;
        const mine = entryByKey(d.mine);
        if (!mine || mine.wr == null) return null;
        const wrs = S.tier.champions.map(e => e.wr).filter(w => w != null);
        if (!wrs.length) return null;
        const avg = wrs.reduce((t, w) => t + w, 0) / wrs.length;
        const better = wrs.filter(w => w > mine.wr).length / wrs.length;
        const bench = (d.bench || []).map(entryByKey).filter(e => e && e.wr != null).sort((a, b) => b.wr - a.wr)[0];
        const rerolls = d.rerolls;
        // B11: one threshold (T points) for both moves, applied to the gain over keeping your champion. A reroll is worth the average
        // of all champions, a swap is worth the bench champion's rate, so the bench is effectively compared with max(yours, average
        // reroll) and the better of the two moves wins. T = 1 point: the site publishes no game counts, so smaller gaps are noise.
        const T = 1;
        const gainSwap = bench ? bench.wr - mine.wr : -Infinity;
        const gainReroll = rerolls === 0 ? -Infinity : avg - mine.wr;   // rerolls unknown (null) counts as possible
        const sub = `${esc(mine.name)} ${fmt2(mine.wr)}% · average reroll ${fmt2(avg)}%${bench ? ` · best bench ${esc(bench.name)} ${fmt2(bench.wr)}%` : ''}${rerolls != null ? ` · rerolls left: ${rerolls}` : ''}`;
        const below = mine.wr < avg - T;
        let verdict, cls;
        if (!(d.bench && d.bench.length)) {   // the bench has not opened yet: only your own champion against an average reroll
            if (!below) { verdict = `Bench opens soon: keep <b>${esc(mine.name)}</b>, only ${Math.round(better * 100)}% of rerolls would be better`; cls = 'ok'; }
            else if (rerolls === 0) { verdict = `Bench opens soon: ${esc(mine.name)} is below an average reroll, but no rerolls are left`; cls = 'warn'; }
            else { verdict = `Bench opens soon: a reroll is worth it, ${Math.round(better * 100)}% of champions have a higher win rate than ${esc(mine.name)}${rerolls == null ? ' (rerolls left unknown)' : ''}`; cls = 'go'; }
            return { cls, text: verdict.replace(/<[^>]+>/g, ''), html: `<div class="aram-advice ${cls}"><div class="aram-advice-main">${verdict}</div>
                <div class="aram-advice-sub">${esc(mine.name)} ${fmt2(mine.wr)}% · average reroll ${fmt2(avg)}%${rerolls != null ? ` · rerolls left: ${rerolls}` : ''}</div></div>` };
        }
        if (gainSwap >= T && gainSwap >= gainReroll) { verdict = `Swap to <b>${esc(bench.name)}</b> from the bench (${signed(bench.wr - mine.wr)})`; cls = 'go'; }
        else if (gainReroll >= T && rerolls) { verdict = `Reroll: ${Math.round(better * 100)}% of rerolls give a higher win rate`; cls = 'go'; }
        else if (gainReroll >= T && rerolls == null) { verdict = `Reroll if you have one: ${Math.round(better * 100)}% of rerolls give a higher win rate (rerolls left unknown)`; cls = 'go'; }
        else if (below) { verdict = `Below an average reroll, but no rerolls left${bench ? ' and nothing better on the bench' : ''}`; cls = 'warn'; }
        else { verdict = `Keep ${esc(mine.name)}: only ${Math.round(better * 100)}% of rerolls would be better`; cls = 'ok'; }
        return { cls, text: verdict.replace(/<[^>]+>/g, ''), html: `<div class="aram-advice ${cls}"><div class="aram-advice-main">${verdict}</div>
            <div class="aram-advice-sub">${sub}</div></div>` };
    }
    // Rows for the mini window (mini-feed.js): the champions you can play now, else the top of the tier list
    function miniData() {
        if (!S.tier) return { mode: 'aram', title: 'ARAM Mayhem', rows: [], empty: S.tierErr ? `Tier list unavailable: ${S.tierErr}` : 'Loading the tier list…' };
        const avail = available();
        const list = avail.length ? avail.map(a => ({ e: a.entry, src: a.sources.has('current') ? 'current' : [...a.sources][0] })) : S.tier.champions.slice(0, 8).map(e => ({ e, src: '' }));
        const rows = list.slice(0, 8).map(({ e, src }) => ({ id: String(e.ddKey || ''), name: e.name, img: champIcon(e), tier: e.tier || '', wr: e.wr, delta: e.wr != null && S.tier.avgWr != null ? e.wr - S.tier.avgWr : null, src }));
        const adv = rerollAdvice();
        return { mode: 'aram', title: avail.length ? 'ARAM Mayhem: your options' : 'ARAM Mayhem: top of the tier list', rows,
            sub: `Patch ${S.tier.patch || '?'} · arammayhem.com${S.cs && S.cs.inChampSelect && S.cs.rerolls != null ? ` · rerolls left: ${S.cs.rerolls}` : ''}`,
            advice: adv ? { text: adv.text, cls: adv.cls === 'go' ? 'go' : adv.cls === 'warn' ? 'warn' : '' } : null };
    }
    function datalist() {
        return `<datalist id="aram-dl">${S.tier.champions.map(e => `<option value="${esc(e.name)}"></option>`).join('')}</datalist>`;
    }

    function onTopClick(ev) {
        const b = ev.target.closest('[data-act="reload"]');
        if (b) reload();
    }
    async function reload() {   // -> the tier list answer (for the chip's message)
        const r = await loadTier(true); renderTop(); renderLeft();
        if (S.selected) loadBuild(S.selected, true);
        return r;
    }
    function onLeftClick(ev) {
        const rm = ev.target.closest('[data-rm]');
        if (rm) { S.manual.delete(Number(rm.dataset.rm)); renderLeft(); return; }
        const add = ev.target.closest('[data-add]');   // "+" on the Full tier list: stay on the list to add more
        if (add) { S.manual.set(Number(add.dataset.add), true); if (S.view === 'auto') S.view = 'all'; renderLeft(); return; }
        const tab = ev.target.closest("[data-aview]");
        if (tab) { S.view = tab.dataset.aview; S.search = ''; renderLeft(); return; }
        if (ev.target.closest('[data-act="reload"]')) { reload(); return; }
        const row = ev.target.closest('.aram-row');
        if (row) select(row.dataset.slug);
    }
    function onLeftInput(ev) {
        if (ev.target.id !== 'aram-search') return;
        const v = ev.target.value;
        const mode = S.view === 'auto' ? (available().length ? 'avail' : 'all') : S.view;
        if (mode === 'avail') {   // a datalist pick or a paste (exact name) adds the champion by hand; typed letters only search
            const t = ev.inputType || '';
            if ((t === 'insertReplacementText' || t === 'insertFromPaste') && addByHand(v)) return;
            S.search = v; return;
        }
        S.search = v; renderLeft();
    }
    // "Add a champion by hand" commits on Enter or when leaving the box (typing "Vi" on the way to "Viego" no longer adds Vi)
    function onLeftCommit(ev) {
        if (ev.target.id !== 'aram-search' || (ev.type === 'keydown' && ev.key !== 'Enter')) return;
        const mode = S.view === 'auto' ? (available().length ? 'avail' : 'all') : S.view;
        if (mode === 'avail') addByHand(ev.target.value);
    }
    function addByHand(text) {
        const e = S.tier && S.tier.champions.find(x => x.name.toLowerCase() === String(text || '').trim().toLowerCase() && x.ddKey);
        if (!e) return false;
        S.manual.set(e.ddKey, true); S.search = ''; S.view = 'avail'; renderLeft(); select(e.slug);
        return true;
    }

    // data-source chip (glossary.js); empty if that script is missing
    const chip = (id, info) => (DD.provChip ? DD.provChip(id, info) : '');

    // ---- build panel ----------------------------------------------------------------------------------------------------
    function ageText(ts) { if (!ts) return ''; const m = Math.round((Date.now() - ts) / 60000); return m < 1 ? 'just now' : m < 90 ? `${m} min ago` : `${Math.round(m / 60)} h ago`; }

    // B8: "vs" is the difference from the games-weighted mean of the row's OWN list (later slots only hold games that reached that stage,
    // so the champion's overall rate is the wrong yardstick), coloured only when it clears DD.evidence for the rows of that list (X2).
    const vsCls = (d, wr, games, nTests) => {
        if (d == null) return '';
        if (!(games > 0) || !DD.evidence) return deltaCls(d);
        const p = Math.min(0.99, Math.max(0.01, wr / 100)), e = DD.evidence(d, 100 * Math.sqrt(p * (1 - p) / games), { nTests });
        return e.dir > 0 ? 'pos' : e.dir < 0 ? 'neg' : 'flat';
    };
    const listMean = rows => { let w = 0, n = 0; for (const r of rows) if (r.wr != null && r.games > 0) { w += r.wr * r.games; n += r.games; } return n > 0 ? w / n : null; };
    function pickRateCell(p) { return p == null ? '' : `<span class="aram-pick">${fmt1(p)}% picked</span>`; }
    function rateRow(items, pick, wr, base, extra, names, games, nTests) {
        const d = base != null && wr != null ? wr - base : null;
        return `<div class="aram-irow">${items}<span class="aram-iname">${esc(names || '')}</span><span class="aram-grow"></span>${extra || ''}${pickRateCell(pick)}<span class="aram-wr">${fmt2(wr)}%</span><span class="aram-delta ${vsCls(d, wr, games, nTests)}"${d == null ? '' : ' title="Difference from the average of this list"'}>${signed(d)}</span></div>`;
    }
    // Items come ONLY from LoLalytics ARAM win rates (not arammayhem.com). A row is dimmed when it has few games; dimmed rows sink to the bottom.
    const LOW_GAMES_FRAC = 0.01, LOW_GAMES_MIN = 100;   // dimmed: under 1% of the champion's games (or under 100)
    function sortByWr(rows, lowGames) {
        const ok = rows.filter(r => r.games == null || r.games >= lowGames).sort((a, b) => (b.wr || 0) - (a.wr || 0));
        const low = rows.filter(r => r.games != null && r.games < lowGames).sort((a, b) => b.games - a.games);
        return ok.concat(low.map(r => ({ ...r, low: true })));
    }
    const lowRow = html => html.replace('class="aram-irow"', 'class="aram-irow low"');

    function renderBuild() {
        const el = root.querySelector('#aram-right'); if (!el) return;
        const slug = S.selected;
        if (!slug) { el.innerHTML = '<div class="aram-empty big">Select a champion on the left to see its augment win rates and item builds.</div>'; return; }
        const e = S.bySlug.get(slug), b = S.build[slug];
        const head = `<div class="aram-bhead">${e ? `<img class="aram-champ lg" src="${esc(champIcon(e))}" alt="">` : ''}<div><h2>${esc(e ? e.name : slug)}</h2>
            <div class="aram-sub">${e ? `<span class="aram-tier t-${esc((e.tier || '').replace('+', 'p').toLowerCase())}">${esc(e.tier || '')}</span> ARAM: Mayhem WR <b>${fmt2(e.wr)}%</b> &middot; rank #${e.rank}` : ''}</div></div></div>`;
        if (!b || b.loading) { el.innerHTML = head + '<div class="aram-empty">Loading build...</div>'; return; }
        const c = b.champ && b.champ.ok ? b.champ.data : null, st = b.champ && b.champ.stale;
        let html = head;
        if (!c) {
            html += `<div class="aram-empty">Could not load the Mayhem build: ${esc((b.champ && b.champ.error) || 'unknown error')} <button class="aram-btn" data-act="retry">Retry</button></div>`;
        } else {
            const base = c.meta.wr != null ? c.meta.wr : (e && e.wr);
            html += `<div class="dg-prov-row">${chip('aram-augments', { title: 'Mayhem augments', source: 'arammayhem.com', url: `https://arammayhem.com/build/${slug}/`, period: `Patch ${c.meta.patch || '?'}`,
                updatedAt: c.meta.dataDate || null, fetchedAt: b.champ.fetchedAt, stale: !!st, rows: [['Champion', e ? e.name : slug], ['Pick rate', fmt2(c.meta.pick) + '%']],
                note: 'Fetched when the champion is opened; cached on this PC for about 6 hours.', onRefresh: async () => refreshMsg(((await loadBuild(slug, true)) || {}).champ) })}</div>`;
            html += `<div class="aram-statline">Champion WR <b>${fmt2(c.meta.wr)}%</b> &middot; pick rate ${fmt2(c.meta.pick)}% &middot; ${esc(c.meta.tier || '')} #${c.meta.rank || '?'} &middot; patch ${esc(c.meta.patch || '?')} &middot; data ${esc(c.meta.dataDate || '?')}
                ${c.balance.length ? ` &middot; Mayhem balance: ${c.balance.map(x => `<span class="aram-bal">${esc(x.dir)} ${esc(x.label)} ${esc(x.value)}</span>`).join(' ')}` : ''}</div>`;
            // augments
            const tabs = ['prismatic', 'gold', 'silver'];
            html += `<h3>Augments ${DD.help ? DD.help('aram') : ''} <span class="aram-hint">${hasWr(c.augments[S.rarity]) ? 'sorted by win rate' : 'in the order arammayhem.com recommends'}; dimmed = appeared in under ${LOW_APPEARANCE}% of games</span></h3>
                <div class="aram-tabs sm">${tabs.map(r => `<button class="aram-tab r-${r}${S.rarity === r ? ' on' : ''}" data-rarity="${r}">${r[0].toUpperCase() + r.slice(1)} (${c.augments[r].length})</button>`).join('')}</div>
                ${augHead(c.augments[S.rarity])}`;
            html += augRows(c.augments[S.rarity], base);
        }
        // Items: LoLalytics (regular ARAM) only
        const li = b.items && b.items.ok ? b.items.data : null;
        html += `<h3>Items &mdash; LoLalytics ARAM win rates <span class="aram-hint">(all ARAM, last 30 days, all ranks) &middot; sorted by win rate; dimmed = few games; &quot;vs&quot; compares an option with the average of its own list, so the core build, starters and spells (single rows) have none</span></h3>`;
        if (b.items && b.items.loading) html += '<div class="aram-empty small">Loading the LoLalytics build...</div>';
        else if (!li) html += `<div class="aram-empty small">LoLalytics build not available: ${esc((b.items && b.items.error) || 'unknown error')} <button class="aram-btn" data-act="retry-items">Retry</button></div>`;
        else {
            const gam = g => `<span class="aram-games">${fmtInt(g)} games</span>`;
            const lowGames = Math.max(LOW_GAMES_MIN, (li.games || 0) * LOW_GAMES_FRAC);
            const optRows = (rows, name) => { const base = listMean(rows); return sortByWr(rows, lowGames).map(o => {
                const row = rateRow(o.icon === false ? '<span class="aram-item"></span>' : itemIcon(o.id), o.pick, o.wr, base, gam(o.games), name(o), o.games, rows.length);
                return o.low ? lowRow(row) : row;
            }).join(''); };
            html += `<div class="dg-prov-row">${chip('aram-items', { title: 'ARAM items', short: 'LoLalytics ARAM', source: 'LoLalytics (regular ARAM)', url: li.url || `https://lolalytics.com/lol/${slug}/aram/build/`, rank: li.tierLabel || 'All ranks',
                period: 'Last 30 days', games: li.games, fetchedAt: b.items.fetchedAt, stale: !!b.items.stale, note: 'Regular ARAM, not Mayhem: its win rates are not comparable with Mayhem win rates. Cached for about 6 hours.',
                onRefresh: async () => refreshMsg(((await loadBuild(slug, true)) || {}).items) })}</div>`;
            html += `<div class="aram-statline">Regular ARAM WR <b>${fmt2(li.wr)}%</b> (not comparable with Mayhem WR) &middot; ${fmtInt(li.games)} games &middot; ${esc(li.tier || '')}</div>`;
            html += `<div class="aram-apply"><span class="aram-apply-t">Send to client</span>
                <button class="aram-btn" data-apply="items" title="Save these items as a 'DravenGap' item set for this champion on Howling Abyss (shown in the in-game shop)">Save item set</button>
                ${li.spells && li.spells.ids && li.spells.ids.length === 2 ? `<button class="aram-btn" data-apply="spells" title="Set these summoner spells (champion select only)">Set spells</button>` : ''}
                <span class="aram-apply-msg" id="aram-apply-msg">${esc(S.applyMsg && S.applyMsg.slug === slug ? S.applyMsg.text : '')}</span></div>`;
            if (li.spells) html += `<div class="aram-isec"><h4>Summoner spells</h4>${rateRow(li.spells.ids.map((id, i) => spellIcon(id, li.spells.names[i])).join(''), null, li.spells.wr, null, gam(li.spells.games), li.spells.names.join(' + '))}</div>`;
            if (li.start) html += `<div class="aram-isec"><h4>Starting items</h4>${rateRow(li.start.items.map(x => itemIcon(x.id, x.count)).join(''), null, li.start.wr, null, gam(li.start.games), li.start.items.map(x => item(x.id).name).join(' + '))}</div>`;
            if (li.boots && li.boots.length) {
                const rows = li.boots.map(o => ({ ...o, icon: o.other ? false : true }));
                html += `<div class="aram-isec"><h4>Boots</h4>${optRows(rows, o => o.other ? 'Other / no boots' : item(o.id).name)}</div>`;
            }
            if (li.core) html += `<div class="aram-isec"><h4>Core build</h4>${rateRow(li.core.items.map(id => itemIcon(id)).join('<i class="aram-arrow">&rsaquo;</i>'), null, li.core.wr, null, gam(li.core.games), li.core.items.map(id => item(id).name).join(' > '))}</div>`;
            for (const slot of [4, 5, 6]) {
                const opts = (li.slots && li.slots[slot]) || [];
                if (opts.length) html += `<div class="aram-isec"><h4>Item ${slot} options</h4>${optRows(opts, o => item(o.id).name)}</div>`;
            }
        }
        const fetched = [b.champ && b.champ.fetchedAt, b.items && b.items.fetchedAt].filter(Boolean);
        // a saved copy whose refresh failed (a forced fetch, or the background refresh) says so; "refreshing" only while one runs
        const refreshErr = [[b.champ, 'champion-' + slug], [b.items, itemsKey(slug)]].map(([r, k]) => r && r.ok && r.stale && (r.error || failedRefresh.get(k))).find(Boolean);
        const staleFoot = refreshErr ? ` (saved copy; could not refresh: ${esc(refreshErr)})` : st || (b.items && b.items.stale) ? ' (refreshing in background)' : '';
        html += `<div class="aram-foot">Sources: augments from <a class="aram-link" target="_blank" rel="noopener" href="https://arammayhem.com/build/${esc(slug)}/">arammayhem.com/build/${esc(slug)}</a> &middot; items from
            <a class="aram-link" target="_blank" rel="noopener" href="${esc(li ? li.url : `https://lolalytics.com/lol/${slug}/aram/build/?patch=30&tier=all`)}">lolalytics.com ARAM build</a>
            ${fetched.length ? ` &middot; fetched ${ageText(Math.min(...fetched))}${staleFoot}` : ''}</div>`;
        el.innerHTML = html;
    }
    // Item set from the LoLalytics rows shown below: starting items, boots, the core build, then the best few options per slot
    function itemSetBlocks(li) {
        const lowGames = Math.max(LOW_GAMES_MIN, (li.games || 0) * LOW_GAMES_FRAC);
        const top = (rows, n) => sortByWr(rows || [], lowGames).filter(r => !r.low && !r.other && r.id).slice(0, n).map(r => Number(r.id));
        const blocks = [];
        if (li.start && li.start.items.length) blocks.push({ type: 'Starting items', items: li.start.items.map(x => Number(x.id)) });
        const boots = top((li.boots || []).filter(r => Number(r.id) !== 1001), 2); // tier-2 boots only (plain Boots is a step, not a choice)
        if (boots.length) blocks.push({ type: 'Boots (best win rate)', items: boots });
        if (li.core && li.core.items.length) blocks.push({ type: 'Core build', items: li.core.items.map(Number) });
        for (const slot of [4, 5, 6]) { const o = top(li.slots && li.slots[slot], 3); if (o.length) blocks.push({ type: `Item ${slot} options`, items: o }); }
        return blocks;
    }
    async function applyToClient(kind) {
        const slug = S.selected, e = S.bySlug.get(slug), b = S.build[slug];
        const li = b && b.items && b.items.ok ? b.items.data : null;
        if (!e || !li) return;
        const say = text => { S.applyMsg = { slug, text }; const m = document.getElementById('aram-apply-msg'); if (m) m.textContent = text; };
        say('Sending…');
        let r;
        try {
            if (kind === 'items') {
                r = await api.invoke('lcu:apply-itemset', { championKey: Number(e.ddKey), map: 12, title: `${e.name} ARAM`, blocks: itemSetBlocks(li) });
                if (r && r.ok) return say(`Item set "${r.title}" saved: open the shop in game to use it.`);
            } else {
                const ids = li.spells.ids.map(Number);
                r = await api.invoke('lcu:apply-spells', { spell1Id: ids[0], spell2Id: ids[1] });
                if (r && r.ok) return say(`Spells set: ${li.spells.names.join(' + ')}.`);
            }
        } catch (err) { r = { error: err.message }; }
        say((r && r.error) || 'Could not reach the League client.');
    }
    function onRightClick(ev) {
        const ap = ev.target.closest('[data-apply]');
        if (ap) { applyToClient(ap.dataset.apply); return; }
        const r = ev.target.closest('[data-rarity]');
        if (r) { S.rarity = r.dataset.rarity; renderBuild(); return; }
        if (ev.target.closest('[data-act="retry-items"]')) { loadItems(S.selected, true); return; }
        if (ev.target.closest('[data-act="retry"]')) loadBuild(S.selected, true);
    }

    // ---- lifecycle ------------------------------------------------------------------------------------------------------
    // the champion of a cache key: 'champion-<slug>' or 'items-<slug>-<tier>'
    const slugOfKey = key => { const m = /^champion-(.+)$/.exec(key) || /^items-(.+)-(?:all|emerald)$/.exec(key); return m ? m[1] : null; };
    api.on('aram:updated', ev => {   // a background refresh finished: swap in the new data, or say it failed (the saved copy stays)
        if (!ev) return;
        const key = String(ev.key || '');
        if (ev.error) failedRefresh.set(key, ev.error); else failedRefresh.delete(key);
        if (ev.kind === 'tier-list') { if (ev.error) renderTop(); else loadTier(false).then(() => { renderTop(); renderLeft(); }); return; }
        const slug = slugOfKey(key);
        if (!slug) return;
        if (S.selected === slug) { if (ev.error) renderBuild(); else loadBuild(slug, false); }
        else if (!ev.error && S.build[slug] && !S.build[slug].loading) delete S.build[slug];   // not shown: its next select asks main again
    });

    async function activate() {
        if (S.active) return;
        S.active = true;
        if (!root.firstChild) skeleton();
        renderTop(); renderLeft(); renderBuild();
        await DD.ready;
        if (!S.active) return;
        if (!S.tier) { await loadTier(false); buildMaps(); renderTop(); renderLeft(); }
        renderBuild();
        startPolling();
    }
    function deactivate() { S.active = false; stopPolling(); }

    DD.onView(name => { if (name === 'aram') activate(); else deactivate(); });
    if (DD.currentView() === 'aram') activate();                        // the saved game mode may show this view before our script ran
    DD.ready.then(() => { if (DD.currentView() === 'aram') activate(); });

    window.__aramDebug = { state: S, unmapped, available, norm, itemSetBlocks };      // for the test harness
    // From other views (command palette): open the ARAM view on a champion (Data Dragon numeric key); waits for the tier list
    window.DDAram = {
        miniData,
        selectedKey: () => { const e = S.selected && S.bySlug.get(S.selected); return e ? e.ddKey : null; },   // back / forward (workflow.js)
        // Champion hub: the arammayhem.com entry of a Data Dragon champion key (loads the tier list once, cache first) or null
        async entryFor(key) {
            if (!S.tier) { await DD.ready; await loadTier(false); buildMaps(); }
            const e = S.tier ? entryByKey(Number(key)) : null;
            return e ? { slug: e.slug, name: e.name, wr: e.wr, tier: e.tier, rank: e.rank, avgWr: S.tier.avgWr, patch: S.tier.patch, count: S.tier.champions.length, fetchedAt: S.tier.fetchedAt } : null;
        },
        async selectByKey(key) {
            DD.showView('aram');
            for (let i = 0; i < 50 && !S.tier; i++) await new Promise(r => setTimeout(r, 100));
            const e = entryByKey(Number(key));
            if (e) select(e.slug);
            return !!e;
        }
    };
})();
