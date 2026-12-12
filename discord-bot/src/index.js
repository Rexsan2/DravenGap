// DravenGap Discord bot: a Cloudflare Worker.
//   POST /event         from the DravenGap app (Authorization: Bearer APP_SECRET)
//   POST /interactions  from Discord (signed): button clicks on the bot's messages, /champs and its autocomplete (pools.js)
// Events:
//   init { aliases? }                  post the three messages (or re-post deleted ones), top to bottom: leaderboard, Build Check,
//                                      draft / report (re-posted in that order when they are not); aliases: same-person groups
//   emojis                             upload missing champion emojis (20 a call; answers { added, missing })
//   draft { ..., image?, extra? }      the live draft (image: the team strip, PNG base64; extra: a full draft's Draft Analysis
//                                      pictures, shown under the strip)
//   draft_end { gameId }               champion select ended without a game
//   postmatch { ...game }              store the game, post the report and the leaderboard; answers { builds } (notes for the card)
//                                      mode 'mayhem' (ARAM Mayhem): the report only; the game stays out of the history (leaderboard)
//   backfill { games }                 past squad games into the history (then the leaderboard)
//   cards { gameId, builds }           the Build Check card the app drew (PNG base64)
//   avatar { image }                   the bot's profile picture
//   pools                              the /champs lists, answers { pools: { 'Shown Name': [champion names] } } (no writes)
//   commands                           register /champs in the channel's server (nothing posted)
// KV: msg:<slot> message ids, draft / post (last events), games (history), img:builds, view:board, champs (emoji ids),
//     pools / links (/champs lists, Discord user -> player)
import { api, upsert, verify } from './discord.js';
import * as V from './render.js';
import * as S from './stats.js';
import { loadChamps, syncEmojis, champHelpers } from './champs.js';
import { APPEAL, pick } from './roast.js';
import { registerCommands, onCommand, onAutocomplete, readPools } from './pools.js';

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
const getJson = async (env, key, fallback) => { const v = await env.STATE.get(key); return v ? JSON.parse(v) : fallback; };
const putJson = (env, key, v) => env.STATE.put(key, JSON.stringify(v));
const helpers = async (env) => champHelpers(await loadChamps(env));

// "Same person": several accounts (smurfs) shown as one player. KV aliases = { 'lowercase name': 'Shown Name' }.
// Applied when reading, so games stored before the setting merge too.
const aliasesOf = (env) => getJson(env, 'aliases', {});
const canonName = (al, who) => al[String(who || '').toLowerCase()] || who;
function canonGames(games, al) {
    if (!Object.keys(al).length) return games;
    return games.map(g => {
        const seen = new Set();
        const players = [];
        for (const p of g.players) { const who = canonName(al, p.who); if (!seen.has(who)) { seen.add(who); players.push({ ...p, who }); } }
        return { ...g, players };
    });
}
const canonEvent = (ev, al) => ev && Array.isArray(ev.players) ? { ...ev, players: ev.players.map(p => ({ ...p, who: canonName(al, p.who) })),
    builds: (ev.builds || []).map(b => ({ ...b, who: canonName(al, b.who) })) } : ev;
const loadGames = async (env, al) => canonGames(await getJson(env, 'games', []), al || await aliasesOf(env));
// [['Shown', 'smurf 1', 'smurf 2'], ...] -> map (the first name of each group is the one shown)
function aliasMap(groups) {
    const m = {};
    for (const g of groups || []) {
        const names = (g || []).map(x => String(x).trim()).filter(Boolean);
        for (const n of names.slice(1)) m[n.toLowerCase()] = names[0];
    }
    return m;
}

function sameSecret(a, b) {
    if (!a || !b || a.length !== b.length) return false;
    let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return d === 0;
}

async function boardMessage(env, h, games) {
    const view = (await env.STATE.get('view:board')) || 'season';
    return V.board(games || await loadGames(env), view, Date.now(), h);
}

// The channel reads top to bottom: leaderboard, Build Check, then the live draft / report (newest, nearest the input box).
// Discord cannot move a message, so when the three are not in that order (message ids grow with time) they are deleted here
// and init posts them again in order. Already in order: nothing changes (they are only edited).
const ORDER = ['board', 'builds', 'game'];
async function keepOrder(env) {
    const ids = await Promise.all(ORDER.map(s => env.STATE.get('msg:' + s)));
    if (ids.every(Boolean) && ids.every((id, i) => !i || BigInt(ids[i - 1]) < BigInt(id))) return;
    for (const [i, slot] of ORDER.entries()) {
        if (!ids[i]) continue;
        await api(env, 'DELETE', `/channels/${env.CHANNEL_ID}/messages/${ids[i]}`);
        await env.STATE.delete('msg:' + slot);
    }
}

async function onEvent(env, ev) {
    switch (ev.type) {
        case 'init': {   // optional aliases: [['Shown', 'smurf', ...]] replaces the same-person groups
            if (Array.isArray(ev.aliases)) await putJson(env, 'aliases', aliasMap(ev.aliases));
            const al = await aliasesOf(env);
            const [h, post0, games, buildsImg] = await Promise.all([helpers(env), getJson(env, 'post', null), loadGames(env, al), env.STATE.get('img:builds')]);
            const post = canonEvent(post0, al);
            await keepOrder(env);
            await upsert(env, 'board', await boardMessage(env, h, games));
            await upsert(env, 'builds', buildsImg ? V.builds() : V.idle('builds'), buildsImg, 'builds.png');
            await upsert(env, 'game', post ? V.postMatch(post, games, Date.now(), h) : V.idle('game'));
            // /champs (registered again each time: cheap, and picks up a changed command)
            try { await registerCommands(env); } catch (e) { return { commands: e.message }; }
            return {};
        }
        case 'pools': return { pools: await readPools(env) };
        case 'commands': await registerCommands(env); return {};   // /champs only (init does it too, but also redraws the messages)
        case 'emojis': return await syncEmojis(env);
        case 'draft': {
            const { image, extra, ...rest } = ev;
            // the team strip, then (a full draft) the Draft Analysis pictures: analysis1.png, analysis2.png
            const files = image ? [[image, 'game.png'], ...(Array.isArray(extra) ? extra : []).filter(Boolean).slice(0, 4).map((x, i) => [x, `analysis${i + 1}.png`])] : null;
            const msg = V.draft(ev, await helpers(env), !!image, files ? files.length - 1 : 0);
            if (ev.preview) { await upsert(env, 'preview', msg, files); return {}; }   // a sample, in its own message
            await putJson(env, 'draft', rest);
            await upsert(env, 'game', msg, files);
            return {};
        }
        case 'draft_end': {
            const d = await getJson(env, 'draft', null);
            if (d && d.gameId === ev.gameId) await upsert(env, 'game', V.draftEnded());
            return {};
        }
        case 'postmatch': {
            const al = await aliasesOf(env);
            ev = canonEvent(ev, al);
            const [games0, h] = await Promise.all([loadGames(env, al), helpers(env)]);
            const squad = ev.players.filter(p => p.squad && p.score != null);
            const counts = ev.mode !== 'mayhem';   // ARAM Mayhem: a report, but no DD Score leaderboard / history
            const games = counts && squad.length ? S.addGame(games0, {
                id: ev.gameId, t: ev.t || Date.now(), win: !!ev.win, queue: ev.queue,
                players: squad.map(p => ({ who: p.who, role: p.role === 'SUPPORT' ? 'UTILITY' : p.role, champ: p.champ, score: p.score, k: p.k, d: p.d, a: p.a, vis: p.vis || 0 }))
            }) : games0;
            await Promise.all([counts && putJson(env, 'games', games), putJson(env, 'post', ev)]);
            await upsert(env, 'game', V.postMatch(ev, games, Date.now(), h));
            if (counts) await upsert(env, 'board', await boardMessage(env, h, games));
            return { builds: V.buildNotes(ev) };
        }
        case 'backfill': {   // past games for the history only (no report): { games: [{ id, t, win, queue, players: [...] }] }, then the leaderboard
            let games = ev.replace ? [] : await getJson(env, 'games', []);   // stored as sent; same-person merging happens on reading   // replace: the history is exactly these games
            for (const g of ev.games || []) if (g && g.id && Array.isArray(g.players) && g.players.length) games = S.addGame(games, g);
            await putJson(env, 'games', games);
            await upsert(env, 'board', await boardMessage(env, await helpers(env)));
            return { stored: games.length };
        }
        case 'cards': {
            const post = await getJson(env, 'post', null);
            if (!post || post.gameId !== ev.gameId) throw new Error('cards for a game the bot has not seen');
            if (ev.builds) {
                await env.STATE.put('img:builds', ev.builds);
                await upsert(env, 'builds', V.builds(), ev.builds, 'builds.png');
            }
            return {};
        }
        case 'avatar': {   // Discord allows only a couple of avatar changes an hour
            const r = await api(env, 'PATCH', '/users/@me', { avatar: 'data:image/png;base64,' + ev.image });
            if (!r.ok) throw new Error(`avatar: ${r.status} ${JSON.stringify(r.data)}`);
            return {};
        }
        default: throw new Error('unknown event ' + ev.type);
    }
}

// what /champs needs: names as shown on the leaderboard ("Same person" applied), the squad, champion emojis
async function champsCtx(env) {
    const al = await aliasesOf(env);
    const [h, games, pools, links] = await Promise.all([helpers(env), loadGames(env, al), getJson(env, 'pools', {}), getJson(env, 'links', {})]);
    const names = [...new Set([...games.flatMap(g => g.players.map(p => p.who)), ...Object.values(al), ...Object.keys(pools), ...Object.values(links)].filter(Boolean))];
    const canon = typed => {
        const t = String(typed || '').trim();
        if (!t) return null;
        const c = canonName(al, t);
        return names.find(n => n.toLowerCase() === String(c).toLowerCase()) || c;
    };
    return { canon, squad: async () => names, e: h.e };
}

async function onInteraction(env, it) {
    if (it.type === 1) return { type: 1 };   // PING
    if (it.type === 2 && it.data && it.data.name === 'champs') return onCommand(env, it, await champsCtx(env));
    if (it.type === 4 && it.data && it.data.name === 'champs') return onAutocomplete(env, it, await champsCtx(env));
    if (it.type !== 3) return { type: 4, data: { content: 'Nothing to do here.', flags: 64 } };
    const id = it.data.custom_id;
    if (id.startsWith('lb:')) {
        const view = id.slice(3);
        if (!['season', 'week'].includes(view)) return { type: 6 };
        await env.STATE.put('view:board', view);
        return { type: 7, data: V.board(await loadGames(env), view, Date.now(), await helpers(env)) };
    }
    if (id === 'pm:breakdown') {
        const p = canonEvent(await getJson(env, 'post', null), await aliasesOf(env));
        return { type: 4, data: p ? V.breakdown(p) : { content: 'No game yet.', flags: 64 } };
    }
    if (id === 'pm:appeal') {
        const who = (it.member && it.member.user && it.member.user.id) || (it.user && it.user.id) || '';
        return { type: 4, data: { content: pick(APPEAL, who + Date.now()), flags: 64 } };
    }
    return { type: 6 };   // acknowledge, change nothing
}

export default {
    async fetch(request, env) {
        const url = new URL(request.url);
        if (request.method === 'GET' && url.pathname === '/') return new Response('DravenGap bot is running.');
        if (request.method !== 'POST') return new Response('Not found', { status: 404 });

        if (url.pathname === '/interactions') {
            const body = await verify(request, env.DISCORD_PUBLIC_KEY);
            if (body == null) return new Response('Bad signature', { status: 401 });
            try { return json(await onInteraction(env, JSON.parse(body))); }
            catch (e) { return json({ type: 4, data: { content: 'Something went wrong: ' + e.message, flags: 64 } }); }
        }

        if (url.pathname === '/event') {
            const auth = request.headers.get('Authorization') || '';
            if (!sameSecret(auth.replace(/^Bearer /, ''), env.APP_SECRET)) return json({ ok: false, error: 'Wrong secret.' }, 401);
            if (!env.CHANNEL_ID || !env.DISCORD_BOT_TOKEN) return json({ ok: false, error: 'The bot has no CHANNEL_ID or DISCORD_BOT_TOKEN.' }, 500);
            let ev;
            try { ev = await request.json(); } catch { return json({ ok: false, error: 'Bad JSON.' }, 400); }
            try { return json({ ok: true, ...(await onEvent(env, ev)) }); }
            catch (e) { return json({ ok: false, error: e.message }, 502); }
        }
        return new Response('Not found', { status: 404 });
    }
};
