// PROFILE fixer: DD Score is role-neutral (P1) and counts objective damage once (P2).
// 2026-12-12: scores above the game's mean use a steeper slope (SPREAD_UP 2.5) than below it (SPREAD 2.1), so a lobby's average
// score is about 5.55 instead of 5.4; KDA is (k + 0.8a + 2) / (d + 2); healing / crowd control parts; with a model every lobby part
// is compared with the whole game.
const assert = require('assert');
const { APP } = require('../lib/common');
const SC = require(APP + 'profile-score');
let n = 0; const ok = (c, m) => { assert(c, m); n++; };

// deterministic noise
let seed = 12345; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const noise = (s = 0.3) => Math.max(0.3, 1 + (rnd() + rnd() + rnd() - 1.5) * 2 * s);   // ~N(1, s)
const POS = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'];
// what a typical player of each role does in a 30 minute game (per game totals): dmg, taken, gold, obj, cs, vis, k, d, a
const TYPICAL = {
    TOP:     { dmg: 20000, taken: 30000, gold: 11000, obj: 6000, cs: 200, vis: 20, k: 4, d: 4, a: 5 },
    JUNGLE:  { dmg: 14000, taken: 26000, gold: 10000, obj: 11000, cs: 150, vis: 30, k: 5, d: 4, a: 8 },
    MIDDLE:  { dmg: 24000, taken: 20000, gold: 11500, obj: 3000, cs: 210, vis: 20, k: 6, d: 4, a: 6 },
    BOTTOM:  { dmg: 27000, taken: 18000, gold: 12000, obj: 5000, cs: 225, vis: 22, k: 6, d: 4, a: 6 },
    UTILITY: { dmg: 7000, taken: 17000, gold: 7500, obj: 1000, cs: 35, vis: 65, k: 1, d: 5, a: 14 }
};
function lobby(win0) {
    const players = [];
    for (const team of [100, 200]) for (const pos of POS) {
        const t = TYPICAL[pos], f = noise();
        players.push({ team, pos, win: (team === 100) === win0, k: Math.round(t.k * noise(0.5)), d: Math.round(t.d * noise(0.5)), a: Math.round(t.a * noise(0.4)),
            cs: Math.round(t.cs * noise()), vis: Math.round(t.vis * noise()), dmg: t.dmg * f, taken: t.taken * noise(), mit: 0, gold: t.gold * noise(0.15), obj: t.obj * noise(0.5), tur: 0 });
    }
    return players;
}
function roleMeans(cal) {
    const saved = JSON.parse(JSON.stringify(SC.ROLE_CAL));
    if (cal === 'off') for (const k of POS) SC.ROLE_CAL[k] = [0, 1];
    const acc = Object.fromEntries(POS.map(k => [k, { s: 0, n: 0, b: 0 }]));
    seed = 12345;
    for (let g = 0; g < 600; g++) {
        const ps = lobby(g % 2 === 0), r = SC.ddScores(ps, { dur: 1800, remake: false, sr: true });
        ps.forEach((p, i) => { acc[p.pos].s += r[i].score; acc[p.pos].n++; if (r[i].badge === 'MVP' || r[i].badge === 'ACE') acc[p.pos].b++; });
    }
    Object.assign(SC.ROLE_CAL, saved);
    return Object.fromEntries(POS.map(k => [k, { m: acc[k].s / acc[k].n, b: acc[k].b / acc[k].n }]));
}
// Same-position normalisation alone: every role of a lobby of role-typical players averages about 5.4.
// (constants off: they are fitted on real Master+ games, whose support stat line is not this synthetic one). The old lobby-mean formula put
// supports near 4.5 here, with about 7% of the MVP / ACE badges.
const off = roleMeans('off');
for (const k of POS) { ok(Math.abs(off[k].m - 5.4) < 0.6, `${k} averages ${off[k].m.toFixed(2)} with same-position normalisation`); ok(off[k].b > 0.15 && off[k].b < 0.25, `${k} holds ${(off[k].b * 100).toFixed(1)}% of MVP / ACE`); }

// the constants: two per role, MIDDLE is the anchor
ok(POS.every(k => Array.isArray(SC.ROLE_CAL[k]) && SC.ROLE_CAL[k].length === 2), 'two constants per role');
ok(SC.ROLE_CAL.MIDDLE[0] === 0 && SC.ROLE_CAL.MIDDLE[1] === 1, 'MIDDLE is the anchor');
ok(SC.ROLE_CAL.TOP[1] === 0.962 && SC.ROLE_CAL.UTILITY[1] === 1.273 && SC.ROLE_CAL.UTILITY[0] === -0.001, 'fitted constants (EUW Master+, 2,000 games, SCORE_VERSION 5, 2026-12-12)');

// without positions (ARAM): the lobby mean is the norm and nothing throws; scores centre on about 5.55 (the two slopes)
seed = 99;
const aram = lobby(true).map(p => ({ ...p, pos: '' }));
const ra = SC.ddScores(aram, { dur: 1200, remake: false, sr: false });
ok(ra.every(x => x && x.score >= 0 && x.score <= 10), 'ARAM lobby scored');
ok(Math.abs(ra.reduce((t, x) => t + x.score, 0) / 10 - 5.55) < 0.25, 'ARAM average near 5.55');

// P2: turret damage is already inside objective damage; it is not added again
seed = 7; const base = lobby(true);
const a = SC.ddScores(base, { dur: 1800, remake: false, sr: true });
const b = SC.ddScores(base.map(p => ({ ...p, tur: p.obj })), { dur: 1800, remake: false, sr: true });
ok(JSON.stringify(a.map(x => x.score)) === JSON.stringify(b.map(x => x.score)), 'turret damage does not change the score');
// 2026-12-05: damage absorbed does not count for Bot
ok(SC.W.BOTTOM[3] === 0 && Math.abs(SC.W.BOTTOM.reduce((t, x) => t + x, 0) - 1) < 1e-9, 'Bot: no weight on damage absorbed, weights sum to 1');
// 2026-12-12: eleven parts, every role's weights sum to 1; supports weigh healing / shielding and crowd control
ok(Object.values(SC.W).every(w => w.length === SC.PARTS.length && Math.abs(w.reduce((t, x) => t + x, 0) - 1) < 1e-9), 'every weight row has a weight per part and sums to 1');
ok(SC.W.UTILITY[SC.PARTS.indexOf('help')] > 0 && SC.W.UTILITY[SC.PARTS.indexOf('cc')] > 0, 'supports weigh healing / shielding and crowd control');
// a game without the healing / crowd control fields (recorded from the client) scores them as typical (part 1) for everyone
{
    const bd = SC.ddScoreBreakdown(base, { dur: 1800, remake: false, sr: true }, 4);
    ok(bd.parts.find(x => x.key === 'help').part === 1 && bd.parts.find(x => x.key === 'cc').part === 1, 'no healing / crowd control data: typical');
    const withSup = base.map(p => ({ ...p, hs: p.pos === 'UTILITY' ? 6600 : 200, cc: 30 }));
    withSup[4] = { ...withSup[4], hs: 13200 };   // the team 100 support gave twice the usual healing / shielding
    const bs = SC.ddScoreBreakdown(withSup, { dur: 1800, remake: false, sr: true }, 4);
    ok(bs.parts.find(x => x.key === 'help').part > 1.5 && bs.parts.find(x => x.key === 'help').effect > 0, 'twice the usual healing / shielding lifts a support');
}
// KDA with no deaths is smoothed: (k + 0.8a + 2) / (d + 2)
{
    const bd = SC.ddScoreBreakdown(base, { dur: 1800, remake: false, sr: true }, 0), p0 = base[0];
    ok(Math.abs(bd.parts[0].raw - ((p0.k + 0.8 * p0.a + 2) / (p0.d + 2))) < 1e-9, 'KDA is (k + 0.8a + 2) / (d + 2)');
}
// the two slopes: above the game's mean a z of R is worth more points than below it (op.gg's 1st place averages 9.5, 10th 2.5)
ok(SC.SPREAD_UP > SC.SPREAD && SC.BASE === 5.4, 'top end stretched (SPREAD_UP > SPREAD)');

// 2026-12-05: an off-meta lane opponent (a tank in Bot, no champion data) does not set the bar on damage / damage absorbed
{
    const f1 = new Array(SC.PARTS.length).fill(1);
    const champ = {}, ids = {};
    POS.forEach((pos, j) => { for (const t of [0, 1]) { const id = 100 + j * 2 + t; ids[`${t}${pos}`] = id; champ[`${id}|${pos}`] = { n: 200, f: f1.slice() }; } });
    const SION = 14; delete champ[`${ids['1BOTTOM']}|BOTTOM`];
    const model = { usable: true, K: [25, 60], champ, cls: {}, clsOf: {}, cal: null,
        share: Object.fromEntries(POS.map(pos => [pos, [1, 1, TYPICAL[pos].dmg / 18400, TYPICAL[pos].taken / 22200, 1, 0, 0, 1, 0]])) };
    seed = 4242;
    const ps = lobby(true).map((p, i) => ({ ...p, champId: ids[`${i < 5 ? 0 : 1}${p.pos}`] }));
    const zeri = ps.findIndex(p => p.team === 100 && p.pos === 'BOTTOM'), sion = ps.findIndex(p => p.team === 200 && p.pos === 'BOTTOM');
    ps[sion] = { ...ps[sion], champId: SION, dmg: 6000, taken: 90000, mit: 120000 };
    const opts = { dur: 1800, remake: false, sr: true, model };
    const bz = SC.ddScoreBreakdown(ps, opts, zeri), bs = SC.ddScoreBreakdown(ps, opts, sion);
    const part = (b, key) => b.parts.find(x => x.key === key);
    // 2026-12-12: with a model every lobby part is compared with the whole game ('game'), not with the lane opponent
    ok(part(bz, 'dmg').alt === 'game' && part(bs, 'tank').alt === 'game', 'damage and absorbed are compared with the whole game');
    ok(part(bz, 'tank').norm < 60000, 'the Bot carry is not expected to absorb what the tank absorbed (210k): ' + Math.round(part(bz, 'tank').norm));
    ok(part(bz, 'dmg').norm > 18000 && part(bz, 'dmg').norm < 40000, 'damage is compared with a typical Bot of the game, not (carry + tank) / 2: ' + Math.round(part(bz, 'dmg').norm));
    ok(part(bz, 'kda').alt === 'game' && part(bz, 'kp').alt === 'game', 'KDA and kill participation compare with the whole game (2026-12-11)');
    ok(bz.vs === SION, 'the breakdown names the lane opponent');
}
console.log('math-profile-score: ' + n + ' checks');
