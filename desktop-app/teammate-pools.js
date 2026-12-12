// desktop-app/teammate-pools.js
// Teammates' pools (DD.teamPools): in champion select, a teammate you have played with gets suggestions only from champions
// they play, in the draft's Recommendations (all roles, or their slot) and in the Discord bot's "best picks" for their lane.
// A teammate's champions: the ones they played 5+ times in that lane in all your saved games together (profile:duo-history,
// no requests; Profile > Load last season adds older games). Your own pool (My pool) keeps its own rule (3+ games or 20,000+ mastery).
// A friend's accounts (Settings › Discord bot › Same person: "Alex, smurf 1, smurf 2") count as one player: games on every
// account add up, the champions typed for any of the names apply, and the first name is the one shown.
// Strangers (no games together, or names hidden by the client) are left alone: every champion is suggested for them.
// Lists from Discord: each player's /champs list (discord-bot/src/pools.js) counts like a line typed in Settings; your own list
// joins My pool (ownList, index.html myPoolSet). Read at start-up and at each new champion select (at most once a minute).
// update(session) is called with each champion select read (index.html updateFromLiveGame); onChange runs when a pool arrives.
(function () {
    'use strict';
    const DD = window.DD = window.DD || {};
    const api = window.electronAPI && window.electronAPI.feature;
    const MIN_GAMES = 5;                       // games on a champion in that lane, with you, for it to count as theirs
    const ROLE = { top: 'TOP', jungle: 'JUNGLE', middle: 'MIDDLE', bottom: 'BOTTOM', utility: 'SUPPORT' };
    const POS = { TOP: 'TOP', JUNGLE: 'JUNGLE', MIDDLE: 'MIDDLE', BOTTOM: 'BOTTOM', SUPPORT: 'UTILITY' };
    const PUUID_RE = /^[A-Za-z0-9_-]{60,90}$/;
    let gameKey = null, slots = {};            // role -> { key, who, cell }
    const info = new Map();                     // player key -> { state, together: {POS: [champion key with 5+ games]}, games }
    let ownerP = null, onChange = () => {};

    const keyOf = c => (c.puuid && PUUID_RE.test(c.puuid) ? c.puuid : '') || (c.gameName ? `${c.gameName}#${c.tagLine || ''}`.toLowerCase() : '');
    const champs = () => (DD.getChampions && DD.getChampions()) || [];
    const idOfKey = k => { const c = champs().find(x => Number(x.key) === Number(k)); return c ? c.id : null; };

    function owner() {
        if (!ownerP) ownerP = api.invoke('profile:owner', {}).then(r => (r && r.ok ? r.owner : null)).catch(() => null)
            .then(o => { if (!o) ownerP = null; return o; });   // not known yet: ask again next time
        return ownerP;
    }

    // ---- Same person (Settings › Discord bot): one line per person, names separated by commas, the first one shown
    let aliasText = '';
    const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    function groupOf(name) {
        const n = norm(name);
        for (const line of aliasText.split(/\r?\n/)) {
            const g = line.split(',').map(x => x.trim()).filter(Boolean);
            if (g.length > 1 && g.some(x => norm(x.split('#')[0]) === n)) return g.map(x => x.split('#')[0].trim());
        }
        return [String(name || '')];
    }

    async function load(key, cell) {
        const cur = { state: 'loading' };
        info.set(key, cur);
        try {
            const o = await owner();
            if (!o || !o.puuid) { info.delete(key); return; }
            // this account (by puuid / Riot ID), then their other accounts by name: the counts add up (one game has one of them)
            const partners = [{ gameName: cell.gameName || '', tagLine: cell.tagLine || '', puuid: PUUID_RE.test(cell.puuid || '') ? cell.puuid : undefined }];
            for (const n of groupOf(cell.gameName)) if (norm(n) !== norm(cell.gameName)) partners.push({ gameName: n, tagLine: '' });
            const counts = {};   // POS -> champion key -> games
            cur.games = 0;
            for (const partner of partners) {
                const h = await api.invoke('profile:duo-history', { owner: { puuid: o.puuid }, partner, max: 5000 }).catch(() => null);   // every saved game
                if (!h || !h.ok) continue;
                cur.games += h.games;
                for (const [pos, m] of Object.entries(h.partnerChamps || {})) for (const [k, n] of Object.entries(m)) { counts[pos] = counts[pos] || {}; counts[pos][k] = (counts[pos][k] || 0) + n; }
            }
            cur.together = {};   // POS -> [champion key] with MIN_GAMES+ games there
            for (const [pos, m] of Object.entries(counts)) cur.together[pos] = Object.keys(m).filter(k => m[k] >= MIN_GAMES);
            cur.state = 'ready';
        } catch (e) { cur.state = 'ready'; cur.games = cur.games || 0; cur.together = cur.together || {}; }
        onChange();
    }

    // session: the client's champion select (null: none). Keeps one lookup per player for the whole session.
    function update(session) {
        if (!session) { if (gameKey !== null) { gameKey = null; slots = {}; } return; }
        const gk = String(session.gameId || 'cs');
        if (gk !== gameKey) { gameKey = gk; slots = {}; loadDiscord(); }
        const next = {};
        for (const c of session.myTeam || []) {
            if (c.cellId === session.localPlayerCellId) continue;
            const role = ROLE[String(c.assignedPosition || '').toLowerCase()];
            const key = keyOf(c);
            if (!role || !key) continue;
            next[role] = { key, who: groupOf(c.gameName)[0] || c.gameName || '', name: c.gameName || '', cell: c };
            if (!info.has(key) && api) load(key, c);
        }
        slots = next;
    }

    // ---- champions you typed for a friend (Settings › Teammates' champions): "Alex: Zilean, Renata, Karma, morg" per line.
    // Added to the games in every lane. A name is the Riot ID's game name (tag optional); a champion may be shortened ("morg").
    let manualText = '';
    function parseManual(text) {
        const out = new Map();   // game name (normalised) -> [typed champion]
        for (const line of String(text || '').split(/\r?\n/)) {
            const m = line.match(/^\s*([^:]+):(.*)$/);
            if (!m) continue;
            const who = norm(m[1].split('#')[0]), list = m[2].split(',').map(x => x.trim()).filter(Boolean);
            if (who && list.length) out.set(who, [...(out.get(who) || []), ...list]);
        }
        return out;
    }
    // a typed champion -> Data Dragon id: exact name or id, else the only champion whose name starts with it
    function champOfTyped(t) {
        const q = norm(t), all = champs();
        if (!q) return null;
        const exact = all.find(c => norm(c.name) === q || norm(c.id) === q);
        if (exact) return exact.id;
        const pre = all.filter(c => norm(c.name).startsWith(q) || norm(c.id).startsWith(q));
        return pre.length === 1 ? pre[0].id : null;
    }
    // ---- /champs lists from the Discord bot: { normalised shown name -> [champion names] }
    let discordLists = new Map(), discordAt = 0;
    async function loadDiscord(force) {
        if (!api || (!force && Date.now() - discordAt < 60000)) return;
        discordAt = Date.now();
        const r = await api.invoke('discord:pools').catch(() => null);
        if (!r || !r.ok || !r.pools) return;   // no bot set up, or it did not answer: keep what we had
        const next = new Map(Object.entries(r.pools).map(([who, l]) => [norm(who), Array.isArray(l) ? l.map(String) : []]));
        const changed = JSON.stringify([...next]) !== JSON.stringify([...discordLists]);
        discordLists = next;
        if (changed) onChange();
    }
    // { ids: [champion id], unknown: [typed], settings, discord } for one player (listed under any of their names), or null
    function manualFor(name) {
        const typed = parseManual(manualText), names = groupOf(name);
        const fromSettings = names.flatMap(n => typed.get(norm(n)) || []), fromDiscord = names.flatMap(n => discordLists.get(norm(n)) || []);
        const list = [...fromSettings, ...fromDiscord];
        if (!list.length) return null;
        const ids = [], unknown = [];
        for (const t of list) { const id = champOfTyped(t); if (id) ids.push(id); else unknown.push(t); }
        return { ids, unknown, settings: fromSettings.length > 0, discord: fromDiscord.length > 0 };
    }
    function setManual(text) { manualText = String(text || ''); onChange(); }

    // { set: Set of champion ids (Data Dragon), who, games, src } for your teammate in that role, or null (no filter)
    function forRole(role) {
        const s = slots[role];
        if (!s) return null;
        const i = info.get(s.key);
        const fromGames = i && i.state === 'ready' && i.games ? (i.together[POS[role]] || []).map(idOfKey).filter(Boolean) : [];
        const typed = manualFor(s.name);
        const set = new Set([...fromGames, ...((typed && typed.ids) || [])]);
        if (!set.size) return null;   // nothing typed and no champion with 5+ games in that lane: every champion
        const src = [fromGames.length ? `${MIN_GAMES}+ games in that lane in your games together` : '', typed && typed.ids.length && typed.settings ? 'your list in Settings' : '',
            typed && typed.ids.length && typed.discord ? 'their /champs list on Discord' : ''].filter(Boolean).join(' + ');
        return { set, who: s.who, games: (i && i.games) || 0, src };
    }

    // Settings › Teammates' champions (saved as teamPoolsManual)
    (async () => {
        const el = document.getElementById('team-pools-input'), note = document.getElementById('team-pools-input-note');
        let s = {};
        try { s = (window.electronAPI && (await window.electronAPI.getSettings())) || {}; } catch (e) { /* defaults */ }
        aliasText = String(s.discordAliases || '');
        const al = document.getElementById('discord-aliases-input');
        if (al) al.addEventListener('change', () => { aliasText = al.value; info.clear(); onChange(); });   // read the games again at the next champ select
        setManual(s.teamPoolsManual || '');
        if (api) {
            owner().then(o => { if (o && o.gameName) { ownName = o.gameName; onChange(); } }).catch(() => {});
            loadDiscord(true).catch(() => {});
        }
        if (!el) return;
        el.value = manualText;
        // which typed names were not understood (checked once the champion list is there)
        const check = () => {
            if (!note) return;
            const bad = [];
            for (const list of parseManual(el.value).values()) for (const t of list) if (champs().length && !champOfTyped(t)) bad.push(t);
            note.textContent = bad.length ? `Not recognised: ${bad.join(', ')} (type more of the name)` : '';
        };
        el.addEventListener('change', () => {
            setManual(el.value);
            check();
            if (DD.patchSettings) DD.patchSettings({ teamPoolsManual: el.value }).catch(() => {});
        });
        if (DD.ready) DD.ready.then(() => setTimeout(check, 2000));
    })();
    // your own /champs list (champion ids), for My pool; null when you have none. Your names: the account in the League client.
    let ownName = '';
    function ownList() {
        if (!ownName) return null;
        const m = manualFor(ownName);
        return m && m.ids.length ? new Set(m.ids) : null;
    }
    // every role with a pool: [{ role, who, size, src }]
    function summary() { return Object.keys(slots).map(r => { const p = forRole(r); return p ? { role: r, who: p.who, size: p.set.size, src: p.src } : null; }).filter(Boolean); }

    // new games saved (a finished game, Load season history / Load last season): read the teammates' games again
    if (api && api.on) api.on('profile:update', ev => { if (ev && (ev.kind === 'ledger' || ev.kind === 'matches') && !gameKey) info.clear(); });

    DD.teamPools = { update, forRole, summary, setManual, ownList, refreshDiscord: () => loadDiscord(true), setOnChange: f => { onChange = typeof f === 'function' ? f : () => {}; } };
})();
