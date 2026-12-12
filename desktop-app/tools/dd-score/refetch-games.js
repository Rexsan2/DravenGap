// Downloads games again from Riot by match id, so a games.jsonl made by an older profile-compact.js gets the fields added since
// (e.g. the support parts hs / cc, 2026-12-12). Run with Electron, like download-masters.js (it needs safeStorage to read the
// DravenGap Riot key; the key never leaves this process and is not printed). No windows; hardware acceleration off.
//   electron tools/dd-score/refetch-games.js <outDir> <games.jsonl> [<games.jsonl> ...]
// Writes <outDir>/games.jsonl (compacted, stats only), <outDir>/raw/<id>.json.gz (Riot's full record, for later refits) and
// <outDir>/progress.json (resumable). Match ids carry their platform (EUW1_...), which picks the regional host.
const { app, safeStorage } = require('electron');
const fs = require('fs'), path = require('path'), https = require('https'), zlib = require('zlib');
app.disableHardwareAcceleration();
app.setPath('userData', path.join(process.env.APPDATA, 'draftdiff'));

const APP = path.join(__dirname, '..', '..') + '/';   // desktop-app/
const C = require(APP + 'profile-compact.js');
const [OUT, ...INPUTS] = process.argv.slice(2).filter(a => !a.startsWith('--'));
const REGION_OF = p => ({ NA1: 'americas', BR1: 'americas', LA1: 'americas', LA2: 'americas', KR: 'asia', JP1: 'asia', OC1: 'sea', SG2: 'sea', PH2: 'sea', TH2: 'sea', TW2: 'sea', VN2: 'sea' }[p] || 'europe');
const GAP_MS = Number(process.env.DD_GAP_MS) || 2500;   // half a personal key's 100 / 2 min: see download-masters.js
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
                    if (res.statusCode === 429) { const s = Number(res.headers['retry-after']) || 10; log(`429, waiting ${s} s`); setTimeout(go, s * 1000 + 250); return; }
                    if (res.statusCode >= 500) { setTimeout(go, 5000); return; }
                    let body = null;
                    if (res.statusCode === 200) { try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch (e) { body = null; } }
                    resolve({ status: res.statusCode, body });
                });
            }).on('error', () => setTimeout(go, 5000)).on('timeout', function () { this.destroy(); });
        };
        go();
    });
}

app.whenReady().then(async () => {
    try {
        if (!OUT || !INPUTS.length) throw new Error('usage: electron refetch-games.js <outDir> <games.jsonl>...');
        const kf = path.join(app.getPath('userData'), 'riot-api-key.bin');
        if (!fs.existsSync(kf) || !safeStorage.isEncryptionAvailable()) throw new Error('no saved Riot key');
        key = safeStorage.decryptString(fs.readFileSync(kf));
        if (!/^RGAPI-/.test(key)) throw new Error('the saved key does not look like a Riot key');
        fs.mkdirSync(path.join(OUT, 'raw'), { recursive: true });
        const ids = [];
        for (const f of INPUTS) for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
            if (!line.trim()) continue;
            try { const id = JSON.parse(line).id; if (id && !ids.includes(id)) ids.push(id); } catch (e) { /* bad line */ }
        }
        const progFile = path.join(OUT, 'progress.json'), gamesFile = path.join(OUT, 'games.jsonl');
        const prog = fs.existsSync(progFile) ? JSON.parse(fs.readFileSync(progFile, 'utf8')) : { done: [], missing: [] };
        const done = new Set(prog.done);
        const save = () => fs.writeFileSync(progFile, JSON.stringify(prog));
        log(`${ids.length} match ids, ${done.size} already done`);
        const out = fs.openSync(gamesFile, 'a');
        let n = 0, t0 = Date.now();
        for (const id of ids) {
            if (done.has(id)) continue;
            const r = await get(`${REGION_OF(String(id).split('_')[0])}.api.riotgames.com`, `/lol/match/v5/matches/${encodeURIComponent(id)}`);
            if (r.status === 401 || r.status === 403) throw new Error(`Riot refused the key (HTTP ${r.status}): expired?`);
            done.add(id); prog.done.push(id);
            const m = r.body && C.compactMatch(r.body, { noScore: true });
            if (m) {
                fs.writeSync(out, JSON.stringify(m) + '\n');
                fs.writeFileSync(path.join(OUT, 'raw', `${id}.json.gz`), zlib.gzipSync(JSON.stringify(r.body)));
                n++;
            } else prog.missing.push(id);
            if ((n + prog.missing.length) % 25 === 0) { save(); const rate = n / ((Date.now() - t0) / 60000); log(`games: ${done.size}/${ids.length} (${rate.toFixed(0)}/min)`); }
        }
        fs.closeSync(out); save();
        log(`DONE: ${n} games saved this run (${prog.missing.length} not served), ${requests} requests`);
    } catch (e) { log('ERROR', e.message); }
    key = null;
    app.exit(0);
});
