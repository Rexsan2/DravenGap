// One-off: Master+ ranked solo games for the DD Score champion baselines. Run with Electron (it needs safeStorage to read the
// DravenGap Riot key; the key never leaves this process and is not printed). No windows; hardware acceleration off.
//   electron download.js <outDir> [platform=EUW1] [target=2000]
// Writes <outDir>/games.jsonl (one compacted game per line, stats only), <outDir>/raw/<id>.json.gz (Riot's full record, so a later
// change to the compact format can be refit without downloading again) and <outDir>/progress.json (resumable), logs to stdout.
const { app, safeStorage } = require('electron');
const fs = require('fs'), path = require('path'), https = require('https'), zlib = require('zlib');
app.disableHardwareAcceleration();
app.setPath('userData', path.join(process.env.APPDATA, 'draftdiff'));   // the app's data folder: its key file and its keychain entry

const APP = path.join(__dirname, '..', '..') + '/';   // desktop-app/
const C = require(APP + 'profile-compact.js');
const OUT = process.argv[2], PLATFORM = (process.argv[3] || 'EUW1').toUpperCase(), TARGET = Number(process.argv[4] || 2000);
const REGION = { EUW1: 'europe', EUN1: 'europe', TR1: 'europe', RU: 'europe', NA1: 'americas', BR1: 'americas', LA1: 'americas', LA2: 'americas', KR: 'asia', JP1: 'asia' }[PLATFORM] || 'europe';
// 48 requests / 2 min: half a personal key's 100 / 2 min, so a running DravenGap (same key) still gets its games in time; at 1250
// (96 / 2 min) the app's post-game requests waited behind this and the Discord report was late (2026-12-12). DD_GAP_MS overrides.
const GAP_MS = Number(process.env.DD_GAP_MS) || 2500;
const SINCE = Math.floor((Date.now() - 21 * 86400e3) / 1000);   // games of the last 3 weeks (about the current and previous patch)
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

let key = null, last = 0, requests = 0;
function get(host, p) {
    return new Promise(resolve => {
        const go = async () => {
            const wait = last + GAP_MS - Date.now();
            if (wait > 0) await new Promise(r => setTimeout(r, wait));
            last = Date.now(); requests++;
            https.get({ host, path: p, headers: { 'X-Riot-Token': key, 'User-Agent': 'DravenGap-baseline' }, timeout: 30000 }, res => {
                const chunks = [];
                res.on('data', c => chunks.push(c));
                res.on('end', () => {
                    if (res.statusCode === 429) {   // rate limited (the app may be using the key too): wait as told
                        const s = Number(res.headers['retry-after']) || 10;
                        log(`429, waiting ${s} s`); setTimeout(go, s * 1000 + 250); return;
                    }
                    if (res.statusCode >= 500) { setTimeout(go, 5000); return; }
                    resolve({ status: res.statusCode, body: res.statusCode === 200 ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : null });
                });
            }).on('error', () => setTimeout(go, 5000)).on('timeout', function () { this.destroy(); });
        };
        go();
    });
}

app.whenReady().then(async () => {
    try {
        const kf = path.join(app.getPath('userData'), 'riot-api-key.bin');
        if (!fs.existsSync(kf) || !safeStorage.isEncryptionAvailable()) throw new Error('no saved Riot key');
        key = safeStorage.decryptString(fs.readFileSync(kf));
        if (!/^RGAPI-/.test(key)) throw new Error('the saved key does not look like a Riot key');
        fs.mkdirSync(path.join(OUT, 'raw'), { recursive: true });
        const progFile = path.join(OUT, 'progress.json'), gamesFile = path.join(OUT, 'games.jsonl');
        const prog = fs.existsSync(progFile) ? JSON.parse(fs.readFileSync(progFile, 'utf8')) : { platform: PLATFORM, players: null, nextPlayer: 0, ids: [], done: [] };
        const done = new Set(prog.done);
        const host = `${PLATFORM.toLowerCase()}.api.riotgames.com`, rhost = `${REGION}.api.riotgames.com`;
        const save = () => fs.writeFileSync(progFile, JSON.stringify(prog));

        if (!prog.players) {
            const players = [];
            for (const tier of ['challengerleagues', 'grandmasterleagues', 'masterleagues']) {
                const r = await get(host, `/lol/league/v4/${tier}/by-queue/RANKED_SOLO_5x5`);
                if (r.status === 401 || r.status === 403) throw new Error(`Riot refused the key (HTTP ${r.status}): expired?`);
                const entries = (r.body && r.body.entries) || [];
                for (const e of entries) if (e.puuid) players.push(e.puuid);
                log(`${tier}: ${entries.length} players`);
            }
            // shuffled, so the sample is not just the top of the ladder
            for (let i = players.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [players[i], players[j]] = [players[j], players[i]]; }
            prog.players = players; save();
        }
        // game ids: 20 recent ranked solo games per player until there are enough (players share games, so a few more are needed)
        const ids = new Set(prog.ids);
        while (ids.size < TARGET * 1.05 && prog.nextPlayer < prog.players.length) {
            const puuid = prog.players[prog.nextPlayer++];
            const r = await get(rhost, `/lol/match/v5/matches/by-puuid/${puuid}/ids?queue=420&type=ranked&startTime=${SINCE}&start=0&count=20`);
            for (const id of r.body || []) ids.add(id);
            prog.ids = [...ids];
            if (prog.nextPlayer % 10 === 0) { save(); log(`ids: ${ids.size} from ${prog.nextPlayer} players`); }
        }
        save();
        log(`${ids.size} game ids; downloading (${done.size} already done)`);
        const out = fs.openSync(gamesFile, 'a');
        let n = done.size, t0 = Date.now(), n0 = n;
        for (const id of prog.ids) {
            if (n >= TARGET) break;
            if (done.has(id)) continue;
            const r = await get(rhost, `/lol/match/v5/matches/${id}`);
            done.add(id); prog.done.push(id);
            const m = r.body && C.compactMatch(r.body, { noScore: true });
            if (m && !m.remake && m.players.length === 10) {
                fs.writeSync(out, JSON.stringify(m) + '\n'); n++;
                fs.writeFileSync(path.join(OUT, 'raw', `${id}.json.gz`), zlib.gzipSync(JSON.stringify(r.body)));
            }
            if (n % 25 === 0) { save(); const rate = (n - n0) / ((Date.now() - t0) / 60000); log(`games: ${n}/${TARGET} (${rate.toFixed(0)}/min, ~${Math.round((TARGET - n) / Math.max(1, rate))} min left)`); }
        }
        fs.closeSync(out); save();
        log(`DONE: ${n} games saved, ${requests} requests this run`);
    } catch (e) { log('ERROR', e.message); }
    key = null;
    app.exit(0);
});
