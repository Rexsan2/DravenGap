// Offline test: fake KV + fake Discord API. Runs every event and button through the worker.
import assert from 'node:assert';
import worker from '../src/index.js';
import * as S from '../src/stats.js';
import * as V from '../src/render.js';

let n = 0; const ok = (c, m) => { assert(c, m); n++; };
const kv = new Map();
const env = { CHANNEL_ID: '1', DISCORD_BOT_TOKEN: 't', APP_SECRET: 'secret', DISCORD_PUBLIC_KEY: '',
    STATE: { get: async k => kv.get(k) ?? null, put: async (k, v) => { kv.set(k, v); }, delete: async k => { kv.delete(k); } } };
const posted = []; let nextId = 100;
globalThis.fetch = async (url, init) => {
    let body = null, file = null;
    if (init.body instanceof FormData) { body = JSON.parse(init.body.get('payload_json')); file = init.body.get('files[0]'); }
    else if (init.body) body = JSON.parse(init.body);
    posted.push({ method: init.method, url, body, file });
    const id = init.method === 'POST' ? String(nextId++) : url.split('/').pop();
    return new Response(JSON.stringify({ id }), { status: 200 });
};
const call = async (body, secret = 'secret') => {
    const res = await worker.fetch(new Request('https://bot.test/event', { method: 'POST', headers: { Authorization: 'Bearer ' + secret, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), env);
    return { status: res.status, body: await res.json() };
};
const PNG = Buffer.from('fake-png').toString('base64');

ok((await call({ type: 'init' }, 'nope')).status === 401, 'wrong secret refused');
let r = await call({ type: 'init' });
ok(r.status === 200 && posted.filter(p => p.method === 'POST').length === 3 && kv.get('msg:board') === '100', 'init posts three text messages');
ok(posted.some(p => p.method === 'PUT' && p.url.includes('/pins/100')), 'board pinned');
ok(posted.filter(p => p.body).every(p => Array.isArray(p.body.attachments) && p.body.flags === V.V2 && p.body.components[0].type === 17), 'panels (component layout) without stale attachments');
ok(kv.get('msg:builds') === '101' && kv.get('msg:game') === '102', 'top to bottom: leaderboard, Build Check, game');
// in order already: init only edits; out of order (the old layout: game first): deleted and posted again in order
posted.length = 0;
await call({ type: 'init' });
ok(!posted.some(p => p.method === 'POST' || p.method === 'DELETE'), 'init keeps messages that are already in order');
kv.set('msg:game', '90'); kv.set('msg:builds', '91'); kv.set('msg:board', '92'); posted.length = 0;
await call({ type: 'init' });
ok(['90', '91', '92'].every(id => posted.some(p => p.method === 'DELETE' && p.url.endsWith('/messages/' + id))), 'out-of-order messages deleted');
const ids = ['board', 'builds', 'game'].map(s => BigInt(kv.get('msg:' + s)));
ok(ids[0] < ids[1] && ids[1] < ids[2] && posted.some(p => p.method === 'PUT' && p.url.includes('/pins/' + ids[0])), 'reposted top to bottom, board pinned again');
// later tests expect ids 100 / 101 / 102: put them back
kv.set('msg:board', '100'); kv.set('msg:builds', '101'); kv.set('msg:game', '102');

// draft: a picture plus the live countdown line
posted.length = 0;
r = await call({ type: 'draft', gameId: 7, phase: 'Pick phase', acting: { who: 'Sam', type: 'pick' }, endsAt: Date.now() + 20000, image: PNG });
const d = posted.find(p => p.method === 'PATCH');
ok(r.status === 200 && d.url.endsWith('/messages/102') && d.file && d.body.attachments[0].filename === 'game.png', 'draft edits the game message with the image');
const dtext = JSON.stringify(d.body);
ok(/Sam is picking/.test(dtext) && /<t:\d+:R>/.test(dtext) && dtext.includes('attachment://game.png'), 'countdown line and the strip');
ok(!JSON.parse(kv.get('draft')).image, 'the image is not stored with the draft');
// a full draft: the strip plus the Draft Analysis pictures, each in its own gallery (full width)
posted.length = 0;
await call({ type: 'draft', gameId: 7, phase: 'Locked in', image: PNG, extra: [PNG, PNG] });
const full = posted.find(p => p.method === 'PATCH'), ftext = JSON.stringify(full.body);
ok(full.body.attachments.map(a => a.filename).join() === 'game.png,analysis1.png,analysis2.png' && ['game', 'analysis1', 'analysis2'].every(f => ftext.includes(`attachment://${f}.png`))
    && full.body.components[0].components.filter(c => c.type === 12).length === 3, 'full draft: strip + two analysis pictures, three galleries');
ok(!JSON.parse(kv.get('draft')).extra, 'the analysis pictures are not stored with the draft');
posted.length = 0;
ok((await call({ type: 'draft', gameId: 8, phase: 'Ban phase', ally: [{ role: 'TOP', champ: 'Aatrox' }], enemy: [], open: {}, bans: [] })).status === 200 && posted[0].body.attachments.length === 0, 'draft without an image: text only');

// post-match: store, answer with roasts + board data; then the cards
const now = Date.now();
const players = [
    { who: 'Rex', squad: true, champ: 'Ezreal', role: 'BOTTOM', k: 9, d: 2, a: 7, vis: 20, score: 9.1, badge: 'MVP', dmgShare: 0.38 },
    { who: 'Jun', squad: true, champ: 'Aatrox', role: 'TOP', k: 2, d: 7, a: 4, vis: 12, score: 2.9, badge: '9th', dmgShare: 0.12, weak: { key: 'surv', val: '7', exp: '4.2', pct: 0 } },
    { who: 'Sam', squad: true, champ: 'Orianna', role: 'MIDDLE', k: 4, d: 4, a: 9, vis: 18, score: 5.6, badge: '5th', dmgShare: 0.22 },
    { who: 'Random', squad: false, champ: 'Braum', role: 'SUPPORT', k: 0, d: 5, a: 18, vis: 60, score: 6.1, badge: '4th', dmgShare: 0.08 }
];
const post = { type: 'postmatch', gameId: 'EUW1_1', t: now, win: true, dur: 1935, queue: 'Ranked Flex', allies: [], enemies: [], players,
    builds: [{ who: 'Jun', champ: 'Aatrox', flags: [{ kind: 'ITEM', built: "Sterak's Gage", builtWpa: -1.2, should: 'Eclipse', shouldWpa: 1.1 }] }, { who: 'Rex', champ: 'Ezreal', flags: [] }] };
posted.length = 0;
r = await call(post);
const pmBody = JSON.stringify(posted.find(p => p.url.endsWith('/messages/102')).body);
ok(r.status === 200 && pmBody.includes('Gap Report') && pmBody.includes('7 deaths vs 4.2 expected') && posted.some(p => p.url.endsWith('/messages/100')), 'postmatch posts the report and the board');
const rep = V.report(post, [], now);
ok(rep.some(x => x.kind === 'mvp' && x.who === 'Rex') && !rep.some(x => x.who === 'Random'), 'MVP line, randoms not roasted');
ok(r.body.builds.flags.length === 1 && r.body.builds.clean[0] === 'Rex' && r.body.builds.unchecked[0] === 'Sam', 'build notes');
ok(JSON.parse(kv.get('games'))[0].players.length === 3, 'only squad players stored');
ok((await call({ type: 'cards', gameId: 'other', post: PNG })).status === 502, 'cards for an unknown game refused');
posted.length = 0;
r = await call({ type: 'cards', gameId: 'EUW1_1', builds: PNG });
const bd = posted.find(p => p.url.endsWith('/messages/101'));
ok(r.status === 200 && bd.file && JSON.stringify(bd.body).includes('attachment://builds.png') && kv.get('img:builds') === PNG, 'build check card');

// ARAM Mayhem: a report, but the game never reaches the history / leaderboard
const gamesBefore = kv.get('games');
const mayhem = { ...post, gameId: 'EUW1_2', queue: 'ARAM Mayhem', mode: 'mayhem', builds: [], players: players.map(p => ({ ...p, role: '' })) };
posted.length = 0;
r = await call(mayhem);
const mhBody = JSON.stringify((posted.find(p => p.url.endsWith('/messages/102')) || {}).body || {});
ok(r.status === 200 && mhBody.includes('ARAM Mayhem') && mhBody.includes('Gap Report') && mhBody.includes('does not count for the leaderboard'), 'mayhem: report posted');
ok(kv.get('games') === gamesBefore && !posted.some(p => p.url.endsWith('/messages/100')), 'mayhem: no history, leaderboard untouched');
ok(JSON.parse(kv.get('post')).gameId === 'EUW1_2' && /Weakest/.test(V.breakdown(mayhem).content) && !V.breakdown(mayhem).content.includes('?)'), 'mayhem: breakdown without roles');
await call(post);   // the Rift game back as the last post for the checks below

// history: board data and tilt
const hist = [];
for (let g = 0; g < 40; g++) hist.push({ id: 'g' + g, t: now - (40 - g) * 3600000 * 5, win: g % 3 !== 0, players: [
    { who: 'Rex', role: 'BOTTOM', champ: 'Zeri', score: 6 + (g % 4) * 0.7, d: 3, vis: 20 }, { who: 'Milo', role: 'JUNGLE', champ: 'Vi', score: 5 + (g % 3) * 0.6, d: 4, vis: 35 },
    { who: 'Jun', role: 'TOP', champ: 'Aatrox', score: 3 + (g % 5) * 0.4, d: 7, vis: 10 }] });
const h = { e: n => `<:${n}:1>`, url: n => 'https://x/' + n };
const bt = JSON.stringify(V.board(hist, 'season', now, h));
ok(bt.includes('<:Zeri:1>') && bt.includes('Resident Gap') && bt.includes('Duo chemistry'), 'board: main champion icon, titles, duos');
ok(bt.includes('1st ') && bt.includes('3rd ') && !/Jungle|Map Hacker|By role|lb:role/.test(bt), 'ranks as 1st, 2nd, 3rd; no roles');
const ptext = JSON.stringify(V.postMatch(post, [], now, h));
ok(ptext.includes('https://x/Aatrox') && ptext.includes('<:Ezreal:1>'), 'post-match: thumbnails and inline icons');
ok(S.tilt([...hist, ...[1, 2, 3].map(i => ({ id: 'l' + i, t: now + i, win: false, players: [{ who: 'Rex', score: 2 }] }))], 'Rex', now + 10) !== null, 'tilt watch');

// same person: smurfs merge into one row, also for games stored earlier
kv.set('games', JSON.stringify(hist));
posted.length = 0;
await call({ type: 'init', aliases: [['Rex', 'Milo']] });
const merged = JSON.stringify(posted.find(p => p.url.endsWith('/messages/100')).body);
ok(merged.includes('**Rex**') && !merged.includes('**Milo**') && merged.includes('40 games'), 'same-person accounts merge on the leaderboard');
await call({ type: 'init', aliases: [] });

// dodge
kv.set('draft', JSON.stringify({ gameId: 7 }));
posted.length = 0;
await call({ type: 'draft_end', gameId: 7 });
ok(posted.some(p => p.method === 'PATCH' && /dodged/.test(JSON.stringify(p.body)) && p.body.attachments.length === 0), 'dodge message drops the image');

// signed interactions
const kp = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
env.DISCORD_PUBLIC_KEY = Buffer.from(await crypto.subtle.exportKey('raw', kp.publicKey)).toString('hex');
async function interact(body, tamper = false) {
    const ts = String(Math.floor(Date.now() / 1000)), text = JSON.stringify(body);
    const sig = new Uint8Array(await crypto.subtle.sign('Ed25519', kp.privateKey, new TextEncoder().encode(ts + text)));
    if (tamper) sig[0] ^= 1;
    return worker.fetch(new Request('https://bot.test/interactions', { method: 'POST', body: text, headers: { 'X-Signature-Ed25519': Buffer.from(sig).toString('hex'), 'X-Signature-Timestamp': ts } }), env);
}
ok((await (await interact({ type: 1 })).json()).type === 1, 'PING');
ok((await interact({ type: 1 }, true)).status === 401, 'bad signature refused');
const lbr = await (await interact({ type: 3, data: { custom_id: 'lb:week' } })).json();
ok(lbr.type === 7 && lbr.data.flags === V.V2 && JSON.stringify(lbr.data).includes('This week') && kv.get('view:board') === 'week', 'leaderboard button redraws the panel');
const br = await (await interact({ type: 3, data: { custom_id: 'pm:breakdown' } })).json();
ok(br.data.flags === 64 && /Weakest/.test(br.data.content), 'breakdown is private');

// /champs: lists of champions per player, champion names autocomplete (KV champs = the champion list)
kv.set('champs', JSON.stringify({ v: '16.24.1', byName: { Zilean: { id: 'Zilean' }, 'Renata Glasc': { id: 'Renata' }, Morgana: { id: 'Morgana' }, Mordekaiser: { id: 'Mordekaiser' }, Karma: { id: 'Karma' } } }));
const cmd = (user, sub, options) => interact({ type: 2, member: { user: { id: user } }, data: { name: 'champs', options: [{ type: 1, name: sub, options }] } }).then(r => r.json());
const auto = (user, sub, options) => interact({ type: 4, member: { user: { id: user } }, data: { name: 'champs', options: [{ type: 1, name: sub, options }] } }).then(r => r.json());
ok(/Whose list/.test((await cmd('u2', 'add', [{ name: 'champion', value: 'Zilean' }])).data.content), '/champs without a player or a link asks who');
const iam = await cmd('u1', 'iam', [{ name: 'player', value: 'Alex' }]);
ok(iam.data.flags === 64 && JSON.parse(kv.get('links')).u1 === 'Alex', '/champs iam links the Discord user to a player');
const add = await cmd('u1', 'add', [{ name: 'champion', value: 'Zilean' }, { name: 'champion2', value: 'renata' }, { name: 'champion3', value: 'nope' }]);
ok(JSON.stringify(JSON.parse(kv.get('pools')).Alex) === JSON.stringify(['Zilean', 'Renata Glasc']) && /Not a champion: nope/.test(add.data.content), '/champs add: real names, typed short names resolved, unknown ones reported');
const ac = await auto('u1', 'add', [{ name: 'champion', value: 'mor', focused: true }]);
ok(ac.type === 8 && ac.data.choices.map(c => c.value).join() === 'Mordekaiser,Morgana', 'autocomplete offers real champion names');
const acr = await auto('u1', 'remove', [{ name: 'champion', value: '', focused: true }]);
ok(acr.data.choices.map(c => c.value).join() === 'Renata Glasc,Zilean', 'remove autocompletes from the player\'s own list');
await cmd('u1', 'remove', [{ name: 'champion', value: 'Zilean' }]);
const pr = await call({ type: 'pools' });
ok(pr.status === 200 && JSON.stringify(pr.body.pools) === JSON.stringify({ Alex: ['Renata Glasc'] }), 'the app reads the lists (event pools)');

console.log('discord-bot: ' + n + ' checks passed');
