// desktop-app/discord-feed.js
// Discord bot feed (renderer side). Builds the events the bot server turns into messages (discord-main.js sends them):
//  - draft:      your champion select, every 2 s while it changes (DD.discordDraftData: top 4 picks per open lane, top 4 bans;
//                once all 10 are picked, the Draft Analysis tab's verdict + lanes and matchup grid as two more pictures: ev.extra)
//  - draft_end:  champion select ended without a game (dodge)
//  - postmatch:  your finished game (profile:update after the game is downloaded): DD Scores of your team, the stat behind each
//                squad player's weakest part, and a build check per squad player (DD.discordBuildCheck)
//                ARAM Mayhem games too (mode 'mayhem'): the report only, no build check, and the bot keeps them off the leaderboard
// Only the owner's own games are sent. The squad: Played With partners with at least SQUAD_MIN games together.
(function () {
    'use strict';
    const DD = window.DD;
    const api = window.electronAPI && window.electronAPI.feature;
    if (!DD || !api) return;
    const SQUAD_MIN = 10;
    const QUEUE = { 400: 'Normal Draft', 420: 'Ranked Solo/Duo', 430: 'Normal Blind', 440: 'Ranked Flex', 480: 'Swiftplay', 490: 'Quickplay', 700: 'Clash', 710: 'Ranked 5s' };
    const SR = new Set([400, 420, 430, 440, 480, 490, 700, 710]);   // 710: Ranked 5s (five-stack ranked, 2026)
    const MAYHEM = 2400;   // ARAM: Mayhem: a post-match report, but never the leaderboard (DD Score without roles)
    const ROLE = { top: 'TOP', jungle: 'JUNGLE', middle: 'MIDDLE', bottom: 'BOTTOM', utility: 'SUPPORT' };
    let on = false, timer = null, lastSig = '', draftGame = null, queueId = null, squad = new Map(), squadAt = 0;
    const sent = new Set(JSON.parse(localStorage.getItem('discordSent') || '[]'));

    const send = ev => api.invoke('discord:send', ev).catch(e => ({ ok: false, error: e.message }));
    const champName = id => { const c = (DD.getChampions() || []).find(x => x.id === id || Number(x.key) === Number(id)); return c ? c.name : String(id); };
    // a player's champion: Riot's games carry the name, games read from the client (ARAM Mayhem) only the numeric id
    const champOf = p => champName(p.champ || p.champId);
    // a champion's icon from its display name (the bot's history keeps names)
    const champImg = name => { const c = (DD.getChampions() || []).find(x => x.name === name || x.id === name); return c && DD.champImg ? DD.champImg(c.id) : ''; };
    const Cards = window.DDCards;
    async function draw(html) {
        const r = await api.invoke('discord:render', { html, width: Cards.WIDTH });
        if (!r || !r.ok) throw new Error('could not draw the card: ' + ((r && r.error) || 'no answer'));
        return r.png;
    }

    async function owner() {
        const r = await api.invoke('profile:owner', {}).catch(() => null);
        return r && r.ok ? r.owner : null;
    }
    // puuid -> name of each squad partner (refreshed every 10 minutes); only Summoner's Rift games count (no ARAM / Mayhem / Arena)
    async function loadSquad(puuid) {
        if (Date.now() - squadAt < 600000 && squad.size) return squad;
        const r = await api.invoke('profile:played', { puuid, group: 'sr' }).catch(() => null);
        const list = ((r && r.list) || []).filter(p => p.games >= SQUAD_MIN && p.puuid);
        squad = new Map(list.map(p => [p.puuid, p.name]));
        // also by Riot ID: a game can carry another API key's puuid for the same player (Played With merges those too)
        for (const p of list) if (p.tag) squad.set(`${p.name}#${p.tag}`.toLowerCase(), p.name);
        squadAt = Date.now();
        return squad;
    }

    // ---------------------------------------------------------------- draft
    async function draftTick() {
        if (!on) return;
        if (queueId && !SR.has(Number(queueId))) return;   // Summoner's Rift drafts only (no ARAM Mayhem, ARAM, Arena)
        const d = await DD.discordDraftData().catch(() => null);
        if (!d) return;
        const s = await window.electronAPI.getChampSelect().catch(() => null);
        if (!s) return;
        const me = await owner();
        const sq = me && me.puuid ? await loadSquad(me.puuid) : new Map();
        const cells = s.myTeam || [];
        const cellName = c => sq.get(c.puuid) || (c.gameName ? sq.get(`${c.gameName}#${c.tagLine || ''}`.toLowerCase()) : null);
        const whoOf = c => !c ? '' : c.cellId === s.localPlayerCellId ? (me && me.gameName) || 'You' : cellName(c) || c.gameName || '';
        const byRole = {};
        for (const c of cells) { const r = ROLE[String(c.assignedPosition || '').toLowerCase()]; if (r) byRole[r] = c; }
        const acts = (s.actions || []).flat();
        const cur = acts.find(a => a.isInProgress && !a.completed);
        const actor = cur && cells.find(c => c.cellId === cur.actorCellId);
        const t = s.timer || {};
        // FINALIZATION and GAME_STARTING: everyone has locked in (the last one used to fall through to 'Planning')
        const phase = t.phase === 'BAN_PICK' ? (cur && cur.type === 'ban' ? 'Ban phase' : 'Pick phase') : !t.phase || t.phase === 'PLANNING' ? 'Planning' : 'Locked in';
        const ev = {
            type: 'draft', gameId: d.gameId, queue: QUEUE[queueId] || 'Draft', myRole: d.myRole, me: (me && me.gameName) || 'You', phase,
            acting: cur ? { who: actor ? whoOf(actor) : 'Enemy team', type: cur.type } : null,
            squad: cells.filter(c => c.cellId !== s.localPlayerCellId && cellName(c)).map(cellName),
            ally: d.ally.map(a => ({ ...a, who: whoOf(byRole[a.role]) })), enemy: d.enemy, banned: d.banned, open: d.open, bans: d.bans, data: d.data,
            analysis: d.analysis || null   // all 10 picked: the card adds the Draft Analysis tab under the teams
        };
        const sig = JSON.stringify(ev);
        if (sig === lastSig) return;
        lastSig = sig;
        draftGame = d.gameId;
        ev.endsAt = Number.isFinite(t.adjustedTimeLeftInPhase) && t.adjustedTimeLeftInPhase > 0 ? Date.now() + t.adjustedTimeLeftInPhase : null;
        ev.image = await draw(Cards.draftStrip(ev));
        // a full draft: the Draft Analysis as two more pictures under the strip (separate landscape pictures stay readable in Discord)
        if (ev.analysis) { ev.extra = []; for (const html of Cards.draftAnalysis(ev)) ev.extra.push(await draw(html)); }
        if (sig !== lastSig) return;   // champion select moved on while drawing: the next tick sends the newer one
        await send(ev);
    }
    function start() { if (!timer) { timer = setInterval(() => draftTick().catch(() => {}), 2000); draftTick().catch(() => {}); } }
    function stop() { clearInterval(timer); timer = null; lastSig = ''; }

    api.on('profile:phase', ev => {
        if (!ev) return;
        if (ev.queueId) queueId = ev.queueId;
        if (ev.next === 'ChampSelect') { if (on) start(); return; }
        stop();
        // left champion select for the lobby / nothing: a dodge
        if (ev.prev === 'ChampSelect' && (ev.next === 'Lobby' || ev.next === 'None' || ev.next === 'Matchmaking') && draftGame && on) send({ type: 'draft_end', gameId: draftGame });
        if (ev.prev === 'ChampSelect') draftGame = null;
    });

    // ---------------------------------------------------------------- post-match
    const POS_ROLE = { TOP: 'TOP', JUNGLE: 'JUNGLE', MIDDLE: 'MIDDLE', BOTTOM: 'BOTTOM', UTILITY: 'SUPPORT' };
    const ROASTABLE = ['kda', 'kp', 'dmg', 'tank', 'gold', 'cs', 'vis', 'obj', 'surv'];
    function weakest(b, p, players) {
        // only the parts the bot has a roast for (help / cc, added 2026-12-12, have none)
        const part = b.parts.filter(x => x.weight > 0 && ROASTABLE.includes(x.key)).sort((x, y) => x.effect - y.effect)[0];
        if (!part || part.effect > -0.25) return null;
        const one = v => (Math.round(v * 10) / 10).toString();
        const pct = part.norm > 0 ? Math.round((1 - part.raw / part.norm) * 100) : 0;
        let val = one(part.raw), exp = one(part.norm);
        if (part.key === 'kp') { val = Math.round(part.raw * 100) + '%'; exp = Math.round(part.norm * 100) + '%'; }
        if (part.key === 'surv') { val = String(p.d); exp = one(players.reduce((t, x) => t + x.d, 0) / players.length); }
        if (part.key === 'dmg' || part.key === 'gold' || part.key === 'tank' || part.key === 'obj') { val = Math.round(part.raw).toLocaleString('en'); exp = Math.round(part.norm).toLocaleString('en'); }
        if (part.key === 'cs' || part.key === 'vis') { val = (part.key === 'cs' ? p.cs : p.vis) + ''; exp = Math.round(part.norm * (b.dur / 60)) + ''; }
        return { key: part.key, val, exp, pct, effect: part.effect };
    }

    // Returns what happened ('posted' or why not); force (the "Post my last game" button): again, and older than 3 hours too.
    async function postMatch(id, puuid, force = false) {
        if (sent.has(id) && !force) return 'already posted';
        // profile:match needs the region (it is checked even when the game is already saved, e.g. ARAM Mayhem from the client)
        const own = await owner();
        const platform = (own && own.platform) || null;
        if (!platform) return 'could not load the game: your region is not known yet (open the League client or Profile once)';
        const r = await api.invoke('profile:match', { id, puuid, platform }).catch(e => ({ ok: false, error: e.message }));
        const m = r && r.ok && r.match;
        if (!m) return 'could not load the game: ' + ((r && (r.error || r.code)) || 'no answer');
        const mayhem = m.queueId === MAYHEM;
        if (m.remake) return 'remake';
        if (!(SR.has(m.queueId) || mayhem)) return `not a Summoner's Rift or ARAM Mayhem game (queue ${m.queueId})`;
        if (!force && Date.now() - (m.end || 0) > 3 * 3600000) return 'older than 3 hours';
        const me = m.players.find(p => p.puuid === puuid);
        if (!me) return 'you are not in this game';
        sent.add(id); localStorage.setItem('discordSent', JSON.stringify([...sent].slice(-200)));
        const sq = await loadSquad(puuid);
        const M = window.DDScoreMath;
        const mr = await api.invoke('profile:score-model').catch(() => null);
        const model = m.scm && mr && mr.ok && mr.model && mr.model.usable ? mr.model : null;
        const opts = { dur: m.dur, remake: m.remake, sr: !mayhem, model, queue: m.queueId };   // as the profile scored it (profile-compact.js)
        const team = m.players.filter(p => p.team === me.team);
        const teamDmg = team.reduce((t, p) => t + p.dmg, 0) || 1;
        const sqName = p => sq.get(p.puuid) || sq.get(`${p.name}#${p.tag}`.toLowerCase());
        const isSquad = p => p === me || !!sqName(p);
        const players = team.map(p => {
            const i = m.players.indexOf(p);
            const b = M && isSquad(p) ? M.ddScoreBreakdown(m.players, opts, i) : null;
            // squad players by puuid, under their current name (a renamed friend stays one row on the leaderboard)
            return { who: p === me ? p.name : sqName(p) || p.name, squad: isSquad(p), me: p === me, champ: champOf(p), role: POS_ROLE[p.pos] || '', k: p.k, d: p.d, a: p.a, vis: p.vis,
                score: p.sc, badge: p.bd, dmgShare: p.dmg / teamDmg, weak: b ? weakest(b, p, m.players) : null };
        });
        const builds = [];
        for (const p of mayhem ? [] : team.filter(isSquad)) {   // Coachless builds are Summoner's Rift builds
            const role = POS_ROLE[p.pos];
            if (!role || !DD.discordBuildCheck) continue;
            const c = await DD.discordBuildCheck(p.champ, role, { items: p.items, keystone: p.keystone }).catch(() => null);
            if (c) builds.push({ who: p === me ? p.name : sqName(p) || p.name, champ: champOf(p), flags: c.flags.map(f => ({ ...f, builtWpa: +(f.builtWpa * 100).toFixed(1), shouldWpa: +(f.shouldWpa * 100).toFixed(1) })) });
        }
        const other = m.players.filter(p => p.team !== me.team);
        const ev = { type: 'postmatch', gameId: id, t: m.end, win: me.win, dur: m.dur, queue: mayhem ? 'ARAM Mayhem' : QUEUE[m.queueId] || 'Game', patch: m.patch, mode: mayhem ? 'mayhem' : 'sr',
            allies: team.map(p => champOf(p)), enemies: other.map(p => champOf(p)), players, builds };
        // the bot stores the game and answers with the roasts and the leaderboard; the cards are drawn here and sent back
        const ans = await send(ev);
        if (!ans || !ans.ok) { sent.delete(id); throw new Error((ans && ans.error) || 'no answer'); }   // not sent: the next update tries again
        // the bot posted the report and the leaderboard (text); the Build Check card is drawn here
        if (!builds.length) return 'posted';
        const done = await send({ type: 'cards', gameId: id, builds: await draw(Cards.builds(ev, ans.builds || {}, champImg)) });
        if (!done || !done.ok) throw new Error((done && done.error) || 'no answer');
        return 'posted';
    }
    // the last automatic try, shown under the Discord settings (and in the console)
    function noteResult(id, res) {
        const line = `${new Date().toLocaleTimeString()} · ${id}: ${res}`;
        localStorage.setItem('discordLast', line);
        console.log('discord post-match:', line);
        if (res !== 'already posted') msg('Last game: ' + line, !/^posted/.test(res));
    }
    api.on('profile:update', ev => {
        if (!on || !ev || ev.kind !== 'matches' || !ev.owner || !ev.puuid || !ev.ids || !ev.ids.length) return;
        const id = ev.ids[0];
        postMatch(id, ev.puuid).then(res => noteResult(id, res), e => noteResult(id, 'failed: ' + e.message));
    });

    // ---------------------------------------------------------------- settings
    const $ = id => document.getElementById(id);
    const msg = (t, bad) => { const el = $('discord-msg'); if (el) { el.textContent = t; el.style.color = bad ? 'var(--neg, #e06c5a)' : ''; } };
    (async () => {
        let s = {};
        try { s = (await window.electronAPI.getSettings()) || {}; } catch (e) { /* defaults */ }
        on = !!s.discordOn;
        if ($('discord-on-toggle')) $('discord-on-toggle').checked = on;
        if ($('discord-url-input')) $('discord-url-input').value = s.discordUrl || '';
        if ($('discord-secret-input')) $('discord-secret-input').value = s.discordSecret || '';
        if ($('discord-aliases-input')) $('discord-aliases-input').value = s.discordAliases || '';
        // champion select already running at start-up
        api.invoke('profile:me').then(r => { if (on && r && r.phase === 'ChampSelect') { queueId = r.queueId || queueId; start(); } }).catch(() => {});
        if (localStorage.getItem('discordLast')) msg('Last game: ' + localStorage.getItem('discordLast'));
    })();
    const save = () => DD.patchSettings({ discordOn: $('discord-on-toggle').checked, discordUrl: $('discord-url-input').value.trim(), discordSecret: $('discord-secret-input').value.trim(), discordAliases: $('discord-aliases-input') ? $('discord-aliases-input').value.trim() : '' });
    // 'Shown, smurf, smurf' per line -> [['Shown', 'smurf', 'smurf'], ...]
    const aliasGroups = () => ($('discord-aliases-input') ? $('discord-aliases-input').value : '').split(/\r?\n/)
        .map(l => l.split(',').map(x => x.trim()).filter(Boolean)).filter(g => g.length > 1);
    if ($('discord-on-toggle')) $('discord-on-toggle').addEventListener('change', async () => { on = $('discord-on-toggle').checked; if (!on) stop(); await save().catch(() => {}); });
    if ($('discord-test-btn')) $('discord-test-btn').addEventListener('click', async () => {
        msg('Testing…');
        await save().catch(() => {});
        const r = await api.invoke('discord:test', { aliases: aliasGroups() });
        if (!r || !r.ok) { msg('Failed: ' + ((r && r.error) || 'no answer'), true); return; }
        // the champion icons the bot shows in its messages: uploaded once, 20 at a time
        for (let i = 0; i < 20; i++) {
            const e = await api.invoke('discord:emojis');
            if (!e || !e.ok) { msg('Connected, but the champion icons could not be uploaded: ' + ((e && e.error) || 'no answer'), true); return; }
            if (!e.missing) break;
            msg(`Connected. Uploading champion icons… ${e.missing} left`);
        }
        msg('Connected. The bot posted its messages in your channel.');
    });

    // post (again) your newest game: a game that was missed, or to see why one was not posted
    if ($('discord-resend-btn')) $('discord-resend-btn').addEventListener('click', async () => {
        msg('Posting your last game…');
        try {
            await save().catch(() => {});
            const me = await owner();
            if (!me || !me.puuid) { msg('Failed: your account is not known yet (open Profile once).', true); return; }
            const r = await api.invoke('profile:matches', { puuid: me.puuid, platform: me.platform, group: 'all', start: 0 });
            const id = r && r.ok && r.matches && r.matches[0] && r.matches[0].id;
            if (!id) { msg('Failed: no games found' + (r && r.error ? ': ' + r.error : '.'), true); return; }
            const res = await postMatch(id, me.puuid, true);
            msg(`${id}: ${res}`, res !== 'posted');
        } catch (e) { msg('Failed: ' + e.message, true); }
    });

    DD.discord = { postMatch, draftTick, isOn: () => on };
})();
