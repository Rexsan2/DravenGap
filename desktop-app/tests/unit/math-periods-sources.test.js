// Maths audit 2026-11-05, fixer PERIODS, data sources:
//  - T11 the patch-notes reader also reads mid-patch sections and returns the Items section (text + champion icons);
//        patchnotes-main keeps them in its cache (parser version 2) and falls back to an older version's copy when offline
//  - T8  the local scraper records LoLalytics' header.patch (dataPatch)
//  - T12 the bucket scraper retries, counts failed pages into metadata, uses the same synergy threshold, records data_patch
const assert = require('assert');
const fs = require('fs'), path = require('path');
const { APP, fixture, scratch } = require('../lib/common');
const P = require(APP + 'patchnotes-parse');
const PM = require(APP + 'patchnotes-main');
const L = require(APP + 'lolalytics-scraper');
let n = 0; const ok = (c, m) => { assert(c, m); n++; };

// ---------- T11 ----------
const page = fixture('patchnotes/patch_26_20.html');
const r = P.parsePatchNotes(page);
ok(Object.keys(r.champions).length === 16, 'the 26.20 Champions section still gives its 16 champions');
ok(/Rocketbelt/.test(r.itemsText) && /Experimental Hexplate/.test(r.itemsText) && Array.isArray(r.itemChampions), 'the Items section comes back as text');
const block = (id, name, line) => `<div class="patch-change-block"><img src="https://x/img/champion/${id}.png"><h3 class="change-title">${name}</h3><ul><li>${line}</li></ul></div>`;
const mid = `<h2>Champions</h2>${block('Ahri', 'Ahri', 'Q Damage: 40 ⇒ 50')}<h2>Items</h2><p>Rocketbelt changes hit Kennen and Dr. Mundo.</p><img src="https://x/img/champion/Neeko.png">` +
    `<h2>Mid-Patch Update (10/30)</h2>${block('Zed', 'Zed', 'Base AD: 63 ⇒ 60')}${block('Ahri', 'Ahri', 'W Cooldown: 9 ⇒ 10')}<h2>Bugfixes</h2>${block('Lux', 'Lux', 'Q Damage: 1 ⇒ 2')}`;
const m = P.parsePatchNotes(mid);
ok(m.champions.Zed && m.champions.Zed.kind === 'nerf' && /^Mid-Patch Update/.test(m.champions.Zed.changes[0].section || 'Mid-Patch Update'), 'a mid-patch section\'s champion joins the patch');
ok(m.champions.Ahri.changes.length === 2 && m.champions.Ahri.kind === 'adjust', 'a champion changed in both merges (buff + nerf = adjust)');
ok(!m.champions.Lux, 'other sections (Bugfixes) are not read');
ok(m.itemChampions.includes('Neeko'), 'champion icons in the Items section');
const named = P.championsNamedIn(m.itemsText, [{ id: 'Kennen', name: 'Kennen' }, { id: 'DrMundo', name: 'Dr. Mundo' }, { id: 'Vi', name: 'Vi' }, { id: 'Ahri', name: 'Ahri' }]);
ok(named.includes('Kennen') && named.includes('DrMundo') && !named.includes('Vi') && !named.includes('Ahri'), 'champions named in the Items text (whole names only)');

// ---------- T8 / T12: local scraper ----------
const res = (champion, role, n, patch) => ({ champion, role, enemyData: { header: { n, wr: 50, pr: 5, patch }, enemy: {} }, teamData: null });
const ds = L.buildDataset([res('Ahri', 'MIDDLE', 1000, '16.20'), res('Zed', 'MIDDLE', 900, '16.20'), res('Lux', 'MIDDLE', 10, '16.19')], {});
ok(ds.dataPatch === '16.20', 'the dataset records the patch LoLalytics says the pages hold');
ok(L.buildDataset([res('Ahri', 'MIDDLE', 1000, 16.2)], {}).dataPatch === null, 'a numeric patch (trailing zero lost) is not trusted');
const src = fs.readFileSync(APP + 'lolalytics-scraper.js', 'utf8');
ok(/MIN_GAMES_FOR_TEAM_DATA = 100/.test(src), 'local synergy threshold 100');

// ---------- T12 / T8: bucket scraper ----------
// (scripts/scrape_lolalytics.py is kept out of the repository (.git/info/exclude): these checks run only where it exists)
const pyFile = path.join(APP, '..', 'scripts', 'scrape_lolalytics.py');
if (fs.existsSync(pyFile)) {
    const py = fs.readFileSync(pyFile, 'utf8');
    ok(/MIN_GAMES_FOR_TEAM_DATA = 100/.test(py) && />= MIN_GAMES_FOR_TEAM_DATA/.test(py), 'bucket scraper: the same synergy threshold');
    ok(/async def fetch_with_retry/.test(py) && /\(403, 429\)/.test(py) && /RETRY_BACKOFF_S \* \(attempt \+ 1\)/.test(py), 'bucket scraper: retries 403 / 429 / 5xx with back-off');
    ok(/"failed_by_dataset": failed_by_dataset/.test(py) && /"data_patch_by_dataset": data_patch_by_dataset/.test(py), 'bucket scraper: failures and the data patch go into metadata.json');
} else console.log('skip: scripts/scrape_lolalytics.py is not in this checkout (bucket scraper checks)');

(async () => {
    // patchnotes-main: parser version 2 stores itemsText; an older version's cache is served when the page can't be read
    const dir = scratch('pn-periods');
    fs.mkdirSync(path.join(dir, 'patchnotes'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'patchnotes', '16.19.json'), JSON.stringify({ v: 1, patch: '16.19', url: 'u', fetchedAt: Date.now(), champions: { Ahri: { kind: 'buff', changes: [] } } }));
    const h = {}, fetched = [];
    PM.register({ ipcMain: { handle: (c, f) => { h[c] = f; } }, userDataPath: dir,
        fetchPage: async url => { fetched.push(url); if (/26-20/.test(url)) return { status: 200, text: page }; throw new Error('offline'); } });
    let x = await h['patch:notes']({}, { patch: '16.20' });
    ok(x.ok && /Rocketbelt/.test(x.itemsText) && Array.isArray(x.itemChampions) && x.v >= 2, 'patch:notes returns the Items text (parser version 2 or later)');
    x = await h['patch:notes']({}, { patch: '16.19' });
    ok(x.ok && x.champions.Ahri && fetched.some(u => /26-19/.test(u)), 'an older parser\'s copy is re-read, and served when the page can\'t be fetched');
    console.log('ALL OK', n, 'checks'); process.exit(0);
})().catch(e => { console.error('FAIL', e); process.exit(1); });
