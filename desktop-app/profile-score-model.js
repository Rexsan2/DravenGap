// desktop-app/profile-score-model.js
// The champion-aware DD Score model (profile-baselines.js) in the main process: built from the games in <profile-cache>/matches,
// saved as <profile-cache>/score-model.json, and handed to profile-compact.js so every score uses it.
//   - at start: the saved model is used at once (no waiting); a rebuild runs in the background a little later
//   - rebuilt when the cache has grown by REBUILD_GROWTH or the model is older than REBUILD_AGE_MS (checked every CHECK_MS)
//   - reading ~1,000 games takes a few seconds: it yields every CHUNK files so the app stays responsive
//   - champion classes (Data Dragon champion.json tags[0]) are cached for a week in <profile-cache>/champion-classes.json
// Below MIN_GAMES lane games the model is "not usable" and the scores stay as before (fixed role calibration, no champion factors).
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const https = require('https');
const { promisify } = require('util');
const gunzip = promisify(zlib.gunzip);
const B = require('./profile-baselines');
const S = require('./profile-score');

const REBUILD_GROWTH = 0.1, REBUILD_AGE_MS = 24 * 3600e3, CHECK_MS = 6 * 3600e3, FIRST_BUILD_DELAY_MS = 20000, CHUNK = 20;
const CLASSES_MAX_AGE_MS = 7 * 24 * 3600e3;
// Independent champion data shipped with the app: the summed part ratios of ~2,000 Master+ ranked solo games (profile-baselines.js
// seedFrom; made once with a one-off download, see the file's own fields). Missing or another version: local games only.
const SEED_FILE = path.join(__dirname, 'score-baseline-masters.json');
function loadSeed() {
    try { const s = JSON.parse(fs.readFileSync(SEED_FILE, 'utf8')); return s && s.v === B.MODEL_VERSION && s.sums ? s : null; } catch (e) { return null; }
}

function getJson(url) {
    return new Promise((resolve, reject) => {
        https.get(url, { headers: { 'User-Agent': 'DravenGap' }, timeout: 20000 }, res => {
            if (res.statusCode !== 200) { res.resume(); reject(new Error('HTTP ' + res.statusCode)); return; }
            const chunks = [];
            res.on('data', c => chunks.push(c));
            res.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch (e) { reject(e); } });
            res.on('error', reject);
        }).on('error', reject).on('timeout', function () { this.destroy(new Error('timeout')); });
    });
}

function createScoreModel({ rootDir, compactMatch, setModel, onChange = () => {}, log = () => {} }) {
    const modelFile = path.join(rootDir, 'score-model.json'), classFile = path.join(rootDir, 'champion-classes.json');
    const matchDir = path.join(rootDir, 'matches');
    let model = null, building = null, timer = null;

    const countFiles = () => { try { return fs.readdirSync(matchDir).filter(f => f.endsWith('.json.gz')).length; } catch (e) { return 0; } };

    async function classes() {
        try {
            const c = JSON.parse(fs.readFileSync(classFile, 'utf8'));
            if (c && c.map && Date.now() - c.at < CLASSES_MAX_AGE_MS) return c.map;
        } catch (e) { /* none saved */ }
        try {
            const ver = (await getJson('https://ddragon.leagueoflegends.com/api/versions.json'))[0];
            const data = (await getJson(`https://ddragon.leagueoflegends.com/cdn/${ver}/data/en_US/champion.json`)).data;
            const map = {};
            for (const c of Object.values(data || {})) if (c && c.key && c.tags && c.tags[0]) map[Number(c.key)] = c.tags[0];
            try { fs.writeFileSync(classFile, JSON.stringify({ at: Date.now(), ver, map })); } catch (e) { /* cache is optional */ }
            return map;
        } catch (e) {
            try { return JSON.parse(fs.readFileSync(classFile, 'utf8')).map; } catch (e2) { return {}; }   // an old copy, else no classes
        }
    }

    function use(m, why) {
        model = m;
        setModel(m && m.usable ? m : null);
        log(`DD Score model: ${m ? `${m.games} games, ${Object.keys(m.champ).length} champion-roles, ${m.usable ? 'in use' : 'not used yet (too few games)'}` : 'none'} (${why})`);
        onChange(model);
    }

    function load() {
        try {
            const m = JSON.parse(fs.readFileSync(modelFile, 'utf8'));
            if (m && m.v === B.MODEL_VERSION) use(m, 'saved');
        } catch (e) { /* not built yet */ }
    }

    function stale() {
        if (!model) return true;
        if (model.scoreV !== S.SCORE_VERSION) return true;   // fitted under older scoring rules
        const n = countFiles();
        return Date.now() - model.built > REBUILD_AGE_MS || n > (model.files || 0) * (1 + REBUILD_GROWTH);
    }

    async function rebuild(force) {
        if (building) return building;
        if (!force && !stale()) return model;
        building = (async () => {
            const t0 = Date.now();
            const files = fs.readdirSync(matchDir).filter(f => f.endsWith('.json.gz'));
            const games = [];
            for (let i = 0; i < files.length; i++) {
                if (i % CHUNK === 0) await new Promise(r => setImmediate(r));   // keep the main process responsive
                try {
                    const raw = JSON.parse((await gunzip(await fs.promises.readFile(path.join(matchDir, files[i])))).toString('utf8'));
                    const m = compactMatch(raw, { noScore: true });
                    if (m && !m.remake && S.SR_QUEUES.includes(m.queueId)) games.push(m);
                } catch (e) { /* unreadable file: skipped */ }
            }
            const m = B.buildModel(games, await classes(), S, { seed: loadSeed() });
            m.files = files.length;
            try { fs.writeFileSync(modelFile + '.tmp', JSON.stringify(m)); fs.renameSync(modelFile + '.tmp', modelFile); } catch (e) { /* kept in memory */ }
            log(`DD Score model rebuilt from ${files.length} saved games in ${Date.now() - t0} ms`);
            use(m, 'rebuilt');
            return m;
        })().catch(e => { log('DD Score model rebuild failed: ' + e.message); return model; }).finally(() => { building = null; });
        return building;
    }

    function start() {
        load();
        setTimeout(() => rebuild(false), FIRST_BUILD_DELAY_MS);
        timer = setInterval(() => rebuild(false), CHECK_MS);
        if (timer.unref) timer.unref();
    }

    return { start, rebuild, get: () => model };
}

module.exports = { createScoreModel };
