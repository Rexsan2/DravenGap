// Maths audit B7 (fixer BUILDS): the Arena partner table carries LoLalytics' normalised synergy delta (v[3]); parsed as p.ndelta.
// The plain delta (v[2]) is together - (A + B)/2 and still holds half of each champion's own strength (about +2.8 on average for Ahri);
// the normalised one is together - (A + B - average) and averages about 0.
const assert = require('assert');
const { APP, fixture } = require('../lib/common');
const P = require(APP + 'arena-parsers');
const a = P.parseChampionPage(fixture('arena/ahri_emerald.html')), t = P.parseTierList(fixture('arena/tier_emerald.html'));
assert(a.partners.length > 100 && a.partners.every(p => typeof p.ndelta === 'number'), 'every partner has the normalised delta');
const by = new Map(t.champions.map(c => [c.cid, c]));
let n = 0, sd = 0, sn = 0, dd = 0, c = 0;
for (const p of a.partners) {
    const b = by.get(p.id);
    if (!(p.games >= 20) || !b) continue;
    n += p.games; sd += p.delta * p.games; sn += p.ndelta * p.games;
    dd += Math.abs(p.wr - (a.header.wr + b.wr - t.avgWr) - p.ndelta); c++;
}
assert(sd / n > 2 && sd / n < 4, 'the plain delta averages +2-4 (half of Ahri\'s own edge): ' + sd / n);
assert(Math.abs(sn / n) < 0.5, 'the normalised delta averages about 0: ' + sn / n);
assert(dd / c < 0.5, 'ndelta = together - (A + B - average) to within rounding: ' + dd / c);
// the pair estimate A + B - avg + ndelta * n / (n + K) for Ahri + Lillia sits near the pair's own win rate, not 6 points below it
const lil = a.partners.find(p => p.id === 876), L = by.get(876), K = 300;
if (lil && L) {
    const est = a.header.wr + L.wr - t.avgWr + lil.ndelta * lil.games / (lil.games + K), old = (a.header.wr + L.wr) / 2 + lil.delta * lil.games / (lil.games + K);
    assert(Math.abs(est - lil.wr) < Math.abs(old - lil.wr) + 1e-9, `new estimate ${est.toFixed(1)} is at least as close to ${lil.wr} as the old ${old.toFixed(1)}`);
}
console.log('ALL OK');
