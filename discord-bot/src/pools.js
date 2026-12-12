// /champs: each squad player's own list of champions for DravenGap's draft suggestions (Teammates' pools; your own list joins
// My pool). Champion names autocomplete from the real champion list (KV 'champs', Data Dragon names).
// KV: pools = { 'Shown Name': ['Zilean', 'Renata Glasc', ...] }, links = { '<discord user id>': 'Shown Name' } (/champs iam)
// The app reads the lists with the event { type: 'pools' } -> { pools }.
import { api } from './discord.js';
import { loadChamps } from './champs.js';

const DD = 'https://ddragon.leagueoflegends.com';
const MAX = 40;          // champions per player
const CHOICES = 25;      // Discord's autocomplete limit
const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const getJson = async (env, key, fallback) => { const v = await env.STATE.get(key); return v ? JSON.parse(v) : fallback; };
const putJson = (env, key, v) => env.STATE.put(key, JSON.stringify(v));

const champOpt = (name, required) => ({ type: 3, name, description: 'Champion (start typing)', required, autocomplete: true });
const playerOpt = (required = false) => ({ type: 3, name: 'player', description: required ? 'Your League name (as on the leaderboard)' : 'Whose list (default: you, see /champs iam)', required, autocomplete: true });
export const COMMAND = {
    name: 'champs', type: 1, description: 'The champions DravenGap suggests for you in champion select',
    options: [
        { type: 1, name: 'add', description: 'Add champions you play', options: [champOpt('champion', true), champOpt('champion2', false), champOpt('champion3', false), champOpt('champion4', false), champOpt('champion5', false), playerOpt()] },
        { type: 1, name: 'remove', description: 'Take a champion off the list', options: [champOpt('champion', true), playerOpt()] },
        { type: 1, name: 'list', description: 'Show the list', options: [playerOpt()] },
        { type: 1, name: 'clear', description: 'Empty the list', options: [playerOpt()] },
        { type: 1, name: 'iam', description: 'Tell the bot which League player you are', options: [playerOpt(true)] }
    ]
};

// Registers /champs in the bot's server (instant), else globally. Called by init ("Save and test" in DravenGap).
export async function registerCommands(env) {
    if (!env.DISCORD_APP_ID || !env.CHANNEL_ID) return;
    const ch = await api(env, 'GET', `/channels/${env.CHANNEL_ID}`);
    const guild = ch.ok && ch.data && ch.data.guild_id;
    const path = guild ? `/applications/${env.DISCORD_APP_ID}/guilds/${guild}/commands` : `/applications/${env.DISCORD_APP_ID}/commands`;
    const r = await api(env, 'PUT', path, [COMMAND]);
    if (!r.ok) throw new Error(`register /champs: ${r.status} ${JSON.stringify(r.data)}`);
}

// display name -> Data Dragon id, from the emoji state; filled from Data Dragon once if the emojis were never uploaded
async function champNames(env) {
    const st = await loadChamps(env);
    if (Object.keys(st.byName).length) return st;
    const v = (await (await fetch(`${DD}/api/versions.json`)).json())[0];
    const list = (await (await fetch(`${DD}/cdn/${v}/data/en_US/champion.json`)).json()).data;
    st.v = v;
    for (const c of Object.values(list)) st.byName[c.name] = { id: c.id };
    await env.STATE.put('champs', JSON.stringify(st));
    return st;
}
// typed text -> a champion's display name: the exact name or id, else the only champion starting with it
function resolve(st, text) {
    const q = norm(text);
    if (!q) return null;
    const names = Object.keys(st.byName);
    const exact = names.find(n => norm(n) === q || norm(st.byName[n].id) === q);
    if (exact) return exact;
    const pre = names.filter(n => norm(n).startsWith(q) || norm(st.byName[n].id).startsWith(q));
    return pre.length === 1 ? pre[0] : null;
}
// names that start with the text first, then names that contain it
function suggest(list, text) {
    const q = norm(text);
    const sorted = [...list].sort((a, b) => a.localeCompare(b));
    if (!q) return sorted.slice(0, CHOICES);
    const pre = sorted.filter(n => norm(n).startsWith(q)), sub = sorted.filter(n => !norm(n).startsWith(q) && norm(n).includes(q));
    return [...pre, ...sub].slice(0, CHOICES);
}

const userOf = it => (it.member && it.member.user && it.member.user.id) || (it.user && it.user.id) || '';
const optsOf = it => { const sub = (it.data.options || [])[0] || {}; return { sub: sub.name, opts: sub.options || [] }; };
const valOf = (opts, name) => { const o = opts.find(x => x.name === name); return o ? String(o.value || '').trim() : ''; };
const reply = content => ({ type: 4, data: { content, flags: 64 } });   // only the person who typed the command sees it

// ctx: { canon(name) -> shown name, squad() -> [shown names], e(champion) -> emoji }
async function whoFor(env, it, opts, ctx) {
    const typed = valOf(opts, 'player');
    if (typed) return ctx.canon(typed);
    const links = await getJson(env, 'links', {});
    return links[userOf(it)] || null;
}

export async function onCommand(env, it, ctx) {
    const { sub, opts } = optsOf(it);
    if (sub === 'iam') {
        const who = ctx.canon(valOf(opts, 'player'));
        if (!who) return reply('Which player are you? Pick your League name.');
        const links = await getJson(env, 'links', {});
        links[userOf(it)] = who;
        await putJson(env, 'links', links);
        return reply(`Got it: you are **${who}**. \`/champs add\` now edits your list.`);
    }
    const who = await whoFor(env, it, opts, ctx);
    if (!who) return reply('Whose list? Run `/champs iam` once to tell me which player you are, or pick a `player`.');
    const pools = await getJson(env, 'pools', {});
    const list = pools[who] || [];
    const show = l => l.length ? l.map(n => `${ctx.e(n) ? ctx.e(n) + ' ' : ''}${n}`).join(', ') : '*empty*';
    if (sub === 'list') return reply(`**${who}**: ${show(list)}\n-# DravenGap suggests only these (plus champions with 5+ games in that lane with you) when ${who} is your teammate.`);
    if (sub === 'clear') {
        delete pools[who];
        await putJson(env, 'pools', pools);
        return reply(`Emptied **${who}**'s list. DravenGap goes back to their games with you.`);
    }
    const st = await champNames(env);
    if (sub === 'remove') {
        const name = resolve(st, valOf(opts, 'champion')) || list.find(n => norm(n) === norm(valOf(opts, 'champion')));
        if (!name || !list.includes(name)) return reply(`${valOf(opts, 'champion') || 'That'} is not on **${who}**'s list.\n${show(list)}`);
        pools[who] = list.filter(n => n !== name);
        if (!pools[who].length) delete pools[who];
        await putJson(env, 'pools', pools);
        return reply(`Removed ${name}. **${who}**: ${show(pools[who] || [])}`);
    }
    if (sub === 'add') {
        const typed = opts.filter(o => /^champion\d?$/.test(o.name)).map(o => String(o.value || '').trim()).filter(Boolean);
        const added = [], unknown = [];
        const next = list.slice();
        for (const t of typed) {
            const name = resolve(st, t);
            if (!name) { unknown.push(t); continue; }
            if (!next.includes(name)) { next.push(name); added.push(name); }
        }
        if (next.length > MAX) return reply(`That would make ${next.length} champions; the list holds ${MAX}. Remove some first.`);
        if (added.length) { pools[who] = next; await putJson(env, 'pools', pools); }
        return reply([added.length ? `Added ${added.join(', ')}.` : 'Nothing new to add.', unknown.length ? `Not a champion: ${unknown.join(', ')} (pick one from the list as you type).` : '',
            `**${who}**: ${show(next)}`].filter(Boolean).join('\n'));
    }
    return reply('Unknown command.');
}

// Autocomplete (Discord asks while the person types): champions, or the player names the bot knows
export async function onAutocomplete(env, it, ctx) {
    const { sub, opts } = optsOf(it);
    const focused = opts.find(o => o.focused) || {};
    let list = [];
    if (focused.name === 'player') list = await ctx.squad();
    else if (sub === 'remove') {
        const who = await whoFor(env, it, opts, ctx);
        list = who ? (await getJson(env, 'pools', {}))[who] || [] : [];
    } else list = Object.keys((await champNames(env)).byName);
    return { type: 8, data: { choices: suggest(list, focused.value).map(n => ({ name: n, value: n })) } };
}

// For the app: every list, by shown name
export async function readPools(env) { return getJson(env, 'pools', {}); }
