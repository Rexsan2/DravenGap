// PROFILE fixer: Insights per-minute rules (P5), queue lists (P10), KDA convention (P15), stratified lane gaps (P6),
// live tags (P14), and the `patch` / `queueId` fields on personal-history games.
const assert = require('assert');
const { APP } = require('../lib/common');
const I = require(APP + 'profile-insights'), C = require(APP + 'profile-compact'), LV = require(APP + 'profile-live');
const LH = require(APP + 'lcu-history'), RH = require(APP + 'riot-history');
let n = 0; const ok = (c, m) => { assert(c, m); n++; }; const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); n++; };

// a compact match with the viewer (puuid 'me', MIDDLE) and an enemy MIDDLE
const mk = (id, q, o = {}) => ({
    id, queueId: q, mode: q === 450 ? 'ARAM' : 'CLASSIC', dur: o.dur || 1800, end: 1e12 + (o.t || 0) * 1e6, remake: false, patch: o.patch || '16.21',
    players: [
        { puuid: 'me', name: 'Me', tag: 'X', team: 100, pos: 'MIDDLE', champId: 1, k: o.k || 5, d: o.d == null ? 5 : o.d, a: o.a || 5, cs: 200, vis: 20, dmg: o.dmg || 24000, gold: 12000, kp: 50, win: o.win !== false },
        { puuid: 'op', name: 'Op', tag: 'Y', team: 200, pos: 'MIDDLE', champId: 2, k: 4, d: 5, a: 4, cs: 190, vis: 18, dmg: 22000, gold: 11000, kp: 40, win: o.win === false }
    ]
});
// P5: 50 Rift games at 800 dmg/min (24000 in 30 min) and 50 ARAM games at 2x the damage per minute
const games = [];
for (let i = 0; i < 50; i++) games.push(mk('SR' + i, 420, { t: i, dmg: 24000, d: 5 }));
for (let i = 0; i < 50; i++) games.push(mk('AR' + i, 450, { t: 100 + i, dmg: 48000, d: 12 }));
const all = I.insights(games, 'me', null);
ok(Math.abs(all.overall.dmgMin - 800) < 1e-6, 'damage per minute uses Rift minutes only: ' + all.overall.dmgMin);
ok(Math.abs(all.overall.deaths10 - 5 / 30 * 10) < 1e-6, 'deaths per 10 minutes use Rift minutes only: ' + all.overall.deaths10);
const aramOnly = I.insights(games.filter(g => g.queueId === 450), 'me', null);
ok(Math.abs(aramOnly.overall.dmgMin - 1600) < 1e-6, 'an ARAM-only selection still shows its own damage per minute');
// P15: KDA is (k + a) / max(d, 1), never "perfect" / null
const one = I.insights([mk('z', 420, { k: 10, d: 0, a: 5 })], 'me', null);
eq(one.overall.kda, 15, '10/0/5 is 15.00');
// P10: Co-op vs AI is not Summoner's Rift and not in "All"
for (const q of [800, 830, 840, 850, 890]) { ok(!C.isSrQueue(q), q + ' is not an SR queue'); ok(!C.inGroup('all', q), q + ' is not in All'); }
ok(C.inGroup('all', 420) && C.isSrQueue(420), 'ranked is');
ok(C.QUEUE_GROUPS.sr && C.inGroup('sr', 400) && !C.inGroup('sr', 450) && !C.inGroup('sr', 830), 'the Summoner’s Rift group');
const coop = [mk('c1', 830, { win: true }), mk('c2', 830, { win: true }), mk('p1', 420, { win: false })];
eq(I.insights(coop, 'me', null).n, 1, 'Co-op games do not enter the statistics');

// P6: the lane gap is stratified by result; needs 3 wins and 3 losses
const lane = [];
for (let i = 0; i < 12; i++) lane.push({ dur: 1800, w: i < 6, opp: { cs: 30, gold: 500, dmg: 2000, vis: 3, deaths: -1, kp: 5 } });
const vs = I.vsLaneOpponents(lane);
const cs = vs.stats.find(s => s.k === 'cs');
ok(cs.mean != null && Math.abs(cs.mean - 1) < 1e-9 && cs.nW === 6 && cs.nL === 6 && cs.df === 10, 'stratified estimate: ' + JSON.stringify(cs));
ok(Array.isArray(vs.strengths) && cs.verdict === 'even', 'a verdict is still returned (the view recomputes it with DD.evidence)');
const few = I.vsLaneOpponents(lane.slice(0, 8).map((g, i) => ({ ...g, w: i < 6 })));
ok(few.stats.every(s => s.mean == null), 'under 3 losses: no estimate');
// a gap that only exists in wins is halved, not read as a strength (a plain mean would say 3.5/game)
const skew = lane.map((g, i) => ({ ...g, opp: { ...g.opp, cs: g.w ? 60 : 0 } }));
ok(Math.abs(I.vsLaneOpponents(skew).stats.find(s => s.k === 'cs').mean - 1) < 1e-9, "skew handled");

// P14: tags
const solo = (w, l) => ({ ranked: [{ queueType: 'RANKED_SOLO_5x5', tier: 'GOLD', rank: 'II', leaguePoints: 30, wins: w, losses: l }], mastery: { points: 99999 } });
const tag = (p, id) => LV.computeTags(p).find(t => t.id === id);
const hot = tag({ ...solo(40, 40), form: { results: [true, true, true, false] } }, 'hot');
ok(hot && hot.label === 'Recent: W W W' && hot.cls === 'info', 'streaks are neutral: ' + (hot && hot.label));
ok(LV.binomTail(13, 15) < 0.01 && LV.binomTail(12, 15) > 0.01 && LV.binomTail(16, 20) < 0.01 && LV.binomTail(15, 20) > 0.01 && LV.binomTail(22, 30) < 0.01 && LV.binomTail(21, 30) > 0.01, 'binomial tail thresholds 13/15, 16/20, 22/30');
ok(tag(solo(13, 2), 'smurf') && !tag(solo(12, 3), 'smurf'), '13-2 flagged, 12-3 (80%) not');
ok(tag(solo(22, 8), 'smurf') && !tag(solo(21, 9), 'smurf'), '22-8 flagged, 21-9 not');

// personal-history games carry patch and queueId
const lcuGame = { gameId: 5, queueId: 420, gameVersion: '16.21.700.1234', mapId: 11, gameMode: 'CLASSIC', gameType: 'MATCHED_GAME', gameCreation: 1, gameDuration: 1800,
    participantIdentities: [{ participantId: 1, player: { puuid: 'p' } }], participants: [{ participantId: 1, championId: 7, stats: { win: true }, timeline: { lane: 'MIDDLE' } }] };
const ex = LH.extractGames({ games: { games: [lcuGame] } }, { puuid: 'p' });
ok(ex.length === 1 && ex[0].patch === '16.21' && ex[0].queueId === 420, 'LCU game: ' + JSON.stringify(ex[0]));
const rm = RH.matchToGame({ info: { gameId: 6, queueId: 440, gameVersion: '16.20.1.1', gameDuration: 1800, gameEndTimestamp: 1, gameCreation: 2, participants: [{ puuid: 'p', championId: 3, teamPosition: 'TOP', win: false }] } }, 'p');
ok(rm && rm.patch === '16.20' && rm.queueId === 440, 'Riot game: ' + JSON.stringify(rm));
eq(LH.patchOf(undefined), '', 'unknown patch is empty');
console.log('math-profile-insights: ' + n + ' checks');
