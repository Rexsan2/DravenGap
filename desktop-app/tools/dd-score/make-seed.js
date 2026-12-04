// Turns downloaded Master+ games into desktop-app/score-baseline-masters.json (the DD Score seed shipped with the app).
//   node tools/dd-score/make-seed.js <games.jsonl from download-masters.js> [source text]
// The file holds only sums per position / class / champion (profile-baselines.js seedFrom): no player ids or names.
const fs = require('fs'), path = require('path'), https = require('https');
const APP = path.join(__dirname, '..', '..');
const S = require(path.join(APP, 'profile-score.js')), B = require(path.join(APP, 'profile-baselines.js'));
const get = url => new Promise((res, rej) => https.get(url, r => { let d = ''; r.on('data', c => d += c); r.on('end', () => res(d)); }).on('error', rej));

(async () => {
    const ver = JSON.parse(await get('https://ddragon.leagueoflegends.com/api/versions.json'))[0];
    const champs = JSON.parse(await get(`https://ddragon.leagueoflegends.com/cdn/${ver}/data/en_US/champion.json`)).data;
    const classes = {};
    for (const c of Object.values(champs)) classes[Number(c.key)] = c.tags[0];
    const games = fs.readFileSync(process.argv[2], 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
    const patches = {};
    for (const g of games) patches[g.patch] = (patches[g.patch] || 0) + 1;
    const out = Object.assign({
        about: 'DD Score champion baselines: summed part ratios (profile-baselines.js seedFrom) of Master+ ranked solo games, used by profile-score-model.js next to the games saved on the PC. No player data: only per position / class / champion sums.',
        source: process.argv[3] || 'Riot match-v5, Challenger + Grandmaster + Master, queue 420, last 21 days',
        made: new Date().toISOString().slice(0, 10), patches
    }, B.seedFrom(games, classes, S));
    const file = path.join(APP, 'score-baseline-masters.json');
    fs.writeFileSync(file, JSON.stringify(out));
    console.log(`${file}: ${fs.statSync(file).size} bytes, ${out.games} games, ${out.learned} player samples, patches ${JSON.stringify(patches)}`);
})().catch(e => { console.error(e); process.exit(1); });
