// Champion icons as the bot's own application emojis (Discord allows 2000 per app; they work in any server the bot is in).
// KV 'champs' = { v (Data Dragon version), byName: { "Kai'Sa": { id: 'Kaisa', e: '<emoji id>' } } }.
import { api } from './discord.js';

const DD = 'https://ddragon.leagueoflegends.com';
const PER_CALL = 20;   // a Worker request may make 50 sub-requests: 2 per emoji (download + upload), plus a few

export async function loadChamps(env) {
    const v = await env.STATE.get('champs');
    return v ? JSON.parse(v) : { v: null, byName: {} };
}

// Adds up to PER_CALL missing champion emojis; returns { added, missing } (call again while missing > 0).
export async function syncEmojis(env) {
    const state = await loadChamps(env);
    const v = (await (await fetch(`${DD}/api/versions.json`)).json())[0];
    const list = (await (await fetch(`${DD}/cdn/${v}/data/en_US/champion.json`)).json()).data;
    const have = await api(env, 'GET', `/applications/${env.DISCORD_APP_ID}/emojis`);
    const existing = new Map(((have.data && have.data.items) || []).map(e => [e.name, e.id]));
    state.v = v;
    for (const c of Object.values(list)) {
        const cur = state.byName[c.name] || { id: c.id };
        cur.id = c.id;
        if (existing.has(c.id)) cur.e = existing.get(c.id);
        state.byName[c.name] = cur;
    }
    let added = 0;
    for (const c of Object.values(list)) {
        if (added >= PER_CALL) break;
        if (state.byName[c.name].e || state.byName[c.name].bad) continue;
        const img = await fetch(`${DD}/cdn/${v}/img/champion/${c.image.full}`);
        if (!img.ok) continue;
        const bytes = new Uint8Array(await img.arrayBuffer());
        let bin = ''; for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
        const b64 = btoa(bin);
        const r = await api(env, 'POST', `/applications/${env.DISCORD_APP_ID}/emojis`, { name: c.id, image: 'data:image/png;base64,' + b64 });
        if (r.ok) { state.byName[c.name].e = r.data.id; added++; }
        else if (r.status === 400) state.byName[c.name].bad = true;   // refused (name or image): skip it, the text still shows the name
        else throw new Error(`emoji ${c.id}: ${r.status} ${JSON.stringify(r.data)}`);
    }
    await env.STATE.put('champs', JSON.stringify(state));
    return { added, missing: Object.values(state.byName).filter(x => !x.e && !x.bad).length };
}

// helpers bound to a loaded state: the inline emoji and the portrait URL of a champion display name
export function champHelpers(state) {
    const find = n => state.byName[n] || Object.values(state.byName).find(x => x.id === n) || null;
    return {
        e: n => { const c = find(n); return c && c.e ? `<:${c.id}:${c.e}>` : ''; },
        url: n => { const c = find(n); return c && state.v ? `${DD}/cdn/${state.v}/img/champion/${c.id}.png` : null; }
    };
}
