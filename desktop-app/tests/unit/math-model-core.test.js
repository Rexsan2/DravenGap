// Draft model maths (audit 2026-11-05, fixer MODEL): the real Core Logic block of index.html, evaluated with small stubs.
//  D1 role-mean centring (rows' ref_wr / p_above_avg, verdict), D3 prior variance for pairs without data, D4 reference prior
//  below Min Games, D5 two views of one pair in the verdict, D8 off-role base-WR prior, D9 noise factor + tau floor,
//  D10 zero-game rows, D14 blind expected lane effect in Exp WR, D15 pickReasons, P3/P4/P13 personal offsets.
const assert = require('assert');
const fs = require('fs');
const { APP } = require('../lib/common');

const html = fs.readFileSync(APP + 'index.html', 'utf8');
const between = (a, b) => {
    const i = html.indexOf(a), j = html.indexOf(b, i + 1);
    if (i < 0 || j < 0) throw new Error('marker not found: ' + (i < 0 ? a : b));
    return html.slice(i, j);
};
const core = between('// --- START: Core Logic ---', '// --- END: Core Logic ---');
const personal = between('// --- Personal: account-stat offset', '// role: the slot\'s role (off-role games count less)');
const unfamiliar = html.match(/const UNFAMILIAR_MAX = [^\n]*\n/)[0];
const reasons = between('function pickReasons(pick) {', '// the decision card:');
const card = between('function decisionCard(picks, pool) {', '// --- Why this pick') + html.match(/const FOR_YOU_ALT_MIN_P = [^\n]*\n/)[0];

const ROLES = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'SUPPORT'];
const stubs = `
    const minGamesFilter = { value: '50' }; let borrowStrength = true; let unavailableChampions = new Set();
    const roles = ${JSON.stringify(ROLES)}; const COL_ROLES = roles; const ADAPTIVE_PERIOD = 'adaptive';
    const liveBasis = tp => tp; const isDayPeriod = () => false; const savedReferenceUsable = () => false;
    const periodLabel = x => x; const RANKS = {}; const champDisplayName = x => x;
    let lastRecommendations = []; const displayFilteredRecommendations = () => {}; const dsGet = async () => null; const dsDecode = async () => [];
    const archiveIndex = new Map(); const liveUnowned = new Set();
`;
const exportsList = ['deltaSamplingVariance', 'priorVarianceStats', 'applyTauFloor', 'tauThinClasses', 'TAU_FLOOR_PTS', 'shrinkBaseWinRates',
    'computeExpectedWr', 'pairEffect', 'pairPrior', 'getRecommendations', 'getDraftVerdict', 'getMatchupGrid', 'getAnalysis', 'roleMeanOf',
    'viewPairVar', 'PAIR_VIEW_CORR', 'PP_DELTA_CORRELATION', 'normalCdf', 'logit', 'invLogit', 'computePersonalOffsets', 'personalPatchBases',
    'pickReasons', 'decisionCard', 'minGamesFilter', 'setBorrow'];
// eslint-disable-next-line no-new-func
const M = new Function(stubs + core + unfamiliar + personal + reasons + card +
    '\nconst setBorrow = v => { borrowStrength = v; };\nreturn {' + exportsList.join(',') + '};')();

let n = 0;
const ok = (name, cond, extra) => { n++; if (!cond) { console.log('FAIL |', name, extra !== undefined ? JSON.stringify(extra) : ''); process.exitCode = 1; } else console.log('PASS |', name); };
const near = (a, b, eps) => Math.abs(a - b) <= eps;

// ---------- a small synthetic dataset ----------
// champions A..J per role; base WR around the bracket average 51.7%
const AVG = 0.517;
function makeDataset({ total = 2e6, matchups = {}, pairTau = 0.02 } = {}) {
    const list = [];
    for (const role of ROLES) for (let i = 0; i < 12; i++) {
        list.push({ champion: role[0] + i, role, win_rate: AVG + (i - 5.5) * 0.002, pick_rate: 2 / 12, role_frequency: 0.9 });
    }
    const ratings = new Map();
    const shr = M.shrinkBaseWinRates(list, total);
    for (const it of list) {
        const k = `${it.champion},${it.role}`, s = shr.get(k);
        ratings.set(k, { win_rate: it.win_rate, pick_rate: it.pick_rate, role_frequency: it.role_frequency, games: s.games, win_rate_shrunk: s.shrunk, win_rate_sd: s.sd });
    }
    const tau2 = pairTau ** 2;
    return { champion_stats_list: list, champion_ratings: ratings, matchup_stats: new Map(Object.entries(matchups)), total_games: total,
        prior_tau2: tau2, prior_tau2_by_class: { lane: tau2, jungle: tau2, enemy: tau2, duo: tau2, ally: tau2 }, role_means: shr.roleMeans };
}
const key = (a, ra, b, rb, rel) => JSON.stringify([a, ra, b, rb, rel]);
const opts = (ds, extra = {}) => ({ minGames: 50, refPrior: null, tau2ByClass: ds.prior_tau2_by_class, tau2Pooled: ds.prior_tau2, ...extra });

// ---------- D10: a zero-game row is never a measurement ----------
{
    const ds = makeDataset({ matchups: { [key('M0', 'MIDDLE', 'M1', 'MIDDLE', 'enemy')]: { win_rate: 0, total_games: 0 } } });
    ok('D10 pairEffect: 0 games with Min Games 0 -> null (was raw -0.50, var NaN)', M.pairEffect(ds, 'M0', 'MIDDLE', 'M1', 'MIDDLE', 'enemy', opts(ds, { minGames: 0 })) === null);
    M.minGamesFilter.value = '0';
    const row = M.getRecommendations({}, { MIDDLE: 'M1' }, 'MIDDLE', ds, { only: 'M0' })[0];
    M.minGamesFilter.value = '50';
    ok('D10 row: Total/Lane Δ 0, SD finite', row.total_delta === 0 && row.lane_delta === 0 && Number.isFinite(row.shrunk_sd), { t: row.total_delta, sd: row.shrunk_sd });
    const an = M.getAnalysis({ MIDDLE: 'M0' }, { MIDDLE: 'M1' }, ds);
    ok('D10 getAnalysis: lane Δ 0, not -50 pts', an.analysis_results[2].my_champ.lane_delta === 0, an.analysis_results[2].my_champ);
}

// ---------- D3: pairs under Min Games / without data count at their prior variance ----------
{
    const mk = g => makeDataset({ matchups: { [key('M0', 'MIDDLE', 'M1', 'MIDDLE', 'enemy')]: { win_rate: 0.5, delta2: 0, total_games: g } } });
    const sdAt = g => { const ds = mk(g); return M.getRecommendations({}, { MIDDLE: 'M1' }, 'MIDDLE', ds, { only: 'M0' })[0].shrunk_sd; };
    const s49 = sdAt(49), s50 = sdAt(50), s3000 = sdAt(3000);
    const ds0 = makeDataset();
    const sNone = M.getRecommendations({}, { MIDDLE: 'M1' }, 'MIDDLE', ds0, { only: 'M0' })[0].shrunk_sd;
    ok('D3 a lane pair at 49 games has SD tau (2.0 pts), not 0', near(s49, 0.02, 1e-9), s49);
    ok('D3 no row at all: SD tau too', near(sNone, 0.02, 1e-9), sNone);
    ok('D3 the SD falls steadily with games (49 >= 50 > 3,000)', s49 >= s50 && s50 > s3000, { s49, s50, s3000 });
    const row = M.getRecommendations({}, { MIDDLE: 'M1' }, 'MIDDLE', ds0, { only: 'M0' })[0];
    ok('D3 PP reads 50% when nothing is known (was "—")', near(row.pp, 0.5, 1e-9), row.pp);
    const pp = M.pairPrior(ds0, 'M0', 'MIDDLE', 'M1', 'MIDDLE', 'enemy', opts(ds0));
    ok('D3 pairPrior: { mean 0, var tau^2, prior }', pp.prior && pp.mean === 0 && near(pp.var, 0.0004, 1e-12), pp);
    ok('D3 pairEffect withPrior returns the prior instead of null', M.pairEffect(ds0, 'M0', 'MIDDLE', 'M1', 'MIDDLE', 'enemy', opts(ds0, { withPrior: true })).prior === true);
    ok('D3 pairEffect without withPrior keeps returning null', M.pairEffect(ds0, 'M0', 'MIDDLE', 'M1', 'MIDDLE', 'enemy', opts(ds0)) === null);
    // a combo with no game count: the role's prior (mean, tau), not its raw WR with SD 0
    const shr = M.shrinkBaseWinRates([...ds0.champion_stats_list, { champion: 'X', role: 'MIDDLE', win_rate: 0.6, pick_rate: 0, role_frequency: 0.9 }], 2e6);
    const x = shr.get('X,MIDDLE');
    ok('D3 base WR without a game count: role mean and SD tau', near(x.shrunk, shr.roleMeans.MIDDLE, 0.002) && x.sd > 0.004, x);
}

// ---------- D4: the reference prior below Min Games, and for pairs missing from the target ----------
{
    const k = key('M0', 'MIDDLE', 'M1', 'MIDDLE', 'enemy');
    const ref = makeDataset({ total: 2e7, matchups: { [k]: { win_rate: 0.55, delta2: 0.04, total_games: 3040 } } });
    const rp = { dataset: ref, label: 'Last 30 Days', tau2_by_class: { lane: 0.008 ** 2 }, tau2_pooled: 0.008 ** 2, ref_tau2_by_class: { lane: 0.021 ** 2 }, ref_tau2_pooled: 0.021 ** 2, tau_dev: 0.008 };
    const tgt = makeDataset({ matchups: { [k]: { win_rate: 0.56, delta2: 0.06, total_games: 40 } } });
    const pe = M.pairEffect(tgt, 'M0', 'MIDDLE', 'M1', 'MIDDLE', 'enemy', opts(tgt, { refPrior: rp }));
    ok('D4 40 target games (raw +6.0), reference +4.0: used at Min Games 50 (was 0 ± 0)', pe && !pe.prior && pe.ref && pe.below && pe.mean > 0.025 && pe.mean < 0.045 && pe.var > 0, pe);
    const tgt0 = makeDataset();
    const p0 = M.pairEffect(tgt0, 'M0', 'MIDDLE', 'M1', 'MIDDLE', 'enemy', opts(tgt0, { refPrior: rp, withPrior: true }));
    ok('D4 a pair missing from the target takes the whole reference row as its prior', p0 && p0.prior && p0.ref && p0.mean > 0.03 && p0.var < 0.0004, p0);
    M.setBorrow(true);
    tgt0.ref_prior = rp;
    const row = M.getRecommendations({}, { MIDDLE: 'M1' }, 'MIDDLE', tgt0, { only: 'M0' })[0];
    ok('D4 the row counts it (shrunk Δ from the reference, Total Δ raw stays 0)', row.shrunk_delta > 0.03 && row.total_delta === 0 && row.ref_count === 1, { s: row.shrunk_delta, t: row.total_delta });
    M.setBorrow(false);
}

// ---------- D1: everything "vs average" is measured from the role mean ----------
{
    const ds = makeDataset();
    const mean = ds.role_means.MIDDLE;
    ok('D1 role means are the bracket average (~51.7%), not 50%', near(mean, AVG, 0.001), mean);
    const e = M.computeExpectedWr(mean, 0.002, 0, 0, 0, mean);
    ok('D1 an exactly average pick: chance above average 50%, while P(>50%) ~ 100%', near(e.p_above_avg, 0.5, 1e-6) && e.p_win_gt_50 > 0.99 && e.ref_wr === mean, e);
    const rows = M.getRecommendations({}, {}, 'MIDDLE', ds);
    ok('D1 every row has ref_wr and p_above_avg', rows.length > 5 && rows.every(r => near(r.ref_wr, mean, 1e-12) && r.p_above_avg >= 0 && r.p_above_avg <= 1));
    // 3 average champions vs 2: the side with more picks no longer gets ~+1.7 pts per extra pick
    const pickAvg = role => role[0] + (role === 'MIDDLE' ? 5 : 6);   // i = 5/6 sit at the role average
    const left = { TOP: pickAvg('TOP'), JUNGLE: pickAvg('JUNGLE'), MIDDLE: pickAvg('MIDDLE') }, right = { TOP: 'T5', JUNGLE: 'J5' };
    const v = M.getDraftVerdict(left, right, ds);
    ok('D1 verdict 3v2 of average champions is about 50% (was ~53.4% in Emerald+)', near(v.left_wr, 0.5, 0.004), v.left_wr);
}

// ---------- D5: the two views of a pair share their games ----------
{
    const kA = key('M0', 'MIDDLE', 'M1', 'MIDDLE', 'enemy'), kB = key('M1', 'MIDDLE', 'M0', 'MIDDLE', 'enemy');
    const ds = makeDataset({ matchups: { [kA]: { win_rate: 0.53, delta2: 0.02, total_games: 3000 }, [kB]: { win_rate: 0.47, delta2: -0.02, total_games: 3000 } } });
    const v = M.getDraftVerdict({ MIDDLE: 'M0' }, { MIDDLE: 'M1' }, ds);
    const a = v.champs.left.MIDDLE, b = v.champs.right.MIDDLE;
    const b2l = r => { const p = 0.5 + r.shrunk_delta; return 1 / (p * (1 - p)); };
    const ea = a.breakdown[0], eb = b.breakdown[0];
    const base = [a, b].reduce((t, r) => { const bb = r.base_win_rate_shrunk; return t + (r.base_win_rate_sd / (bb * (1 - bb))) ** 2; }, 0);
    const sa = 0.5 * b2l(a), sb = 0.5 * b2l(b);
    const se2a = ea.var / ea.keep, se2b = eb.var / eb.keep;
    const cov = (1 - ea.keep) * (1 - eb.keep) * Math.sqrt(ea.prior_var * eb.prior_var) + ea.keep * eb.keep * M.PAIR_VIEW_CORR.enemy * Math.sqrt(se2a * se2b);
    const expect = Math.sqrt(base + sa * sa * ea.var + sb * sb * eb.var + 2 * sa * sb * cov);
    const old = Math.sqrt(base + (sa * Math.sqrt(ea.var)) ** 2 + (sb * Math.sqrt(eb.var)) ** 2);
    const got = v.left_wr_sd / (v.left_wr * (1 - v.left_wr));
    ok('D5 verdict SD sums the pair once with the views\' covariance', near(got, expect, 1e-9), { got, expect });
    ok('D5 ...which is wider than treating the views as independent', got > old * 1.1, { got, old });
    ok('D5 viewPairVar: identical views do not halve the variance; one view alone is itself', near(M.viewPairVar(1, 1, 1), 1, 1e-12) && M.viewPairVar(2, null, 0.87) === 2 && near(M.viewPairVar(1, 1, 0), 0.5, 1e-12));
}

// ---------- D9: noise factor and the tau floor ----------
{
    const lane = M.deltaSamplingVariance({ win_rate: 0.5, total_games: 1000 }, 'lane'), ally = M.deltaSamplingVariance({ win_rate: 0.5, total_games: 1000 }, 'ally');
    ok('D9 noise model: lane 0.90 x, others 0.97 x wr(1-wr)/n', near(lane, 0.9 * 0.25 / 1000, 1e-15) && near(ally, 0.97 * 0.25 / 1000, 1e-15), { lane, ally });
    const thin = { total_games: 237726, prior_tau2: 0.0001, prior_tau2_own: 0.0001, prior_tau2_by_class_own: { lane: 0.0135 ** 2, jungle: 0.0101 ** 2, enemy: 0.0061 ** 2, duo: 0.0071 ** 2, ally: 0.0071 ** 2 },
        prior_tau_info: { lane: { n: 5000, obs: 1, noise: 0.9 }, jungle: { n: 5000, obs: 1, noise: 0.9 }, enemy: { n: 5000, obs: 1, noise: 0.9 }, duo: { n: 5000, obs: 1, noise: 0.9 }, ally: { n: 5000, obs: 1, noise: 0.9 } } };
    M.applyTauFloor(thin, []);
    ok('D9 thin dataset, nothing bigger loaded: tau floored at the HANDOFF values x 0.9 (a class already above keeps its own)',
        near(Math.sqrt(thin.prior_tau2_by_class.lane), 0.0211 * 0.9, 1e-9) && near(Math.sqrt(thin.prior_tau2_by_class.jungle), 0.0113 * 0.9, 1e-9) && near(Math.sqrt(thin.prior_tau2_by_class.ally), 0.0071, 1e-9), thin.prior_tau2_by_class);
    const big = { total_games: 5.7e6, label: 'Last 30 Days', prior_tau2_by_class_own: { lane: 0.0208 ** 2, jungle: 0.0129 ** 2, enemy: 0.0118 ** 2, duo: 0.0123 ** 2, ally: 0.0076 ** 2 },
        prior_tau_info: { lane: { n: 9e4, obs: 1, noise: 0.3 }, jungle: { n: 9e4, obs: 1, noise: 0.3 }, enemy: { n: 9e4, obs: 1, noise: 0.3 }, duo: { n: 9e4, obs: 1, noise: 0.3 }, ally: { n: 9e4, obs: 1, noise: 0.3 } } };
    M.applyTauFloor(thin, [big]);
    ok('D9 ...or at the largest loaded dataset of the same rank', near(Math.sqrt(thin.prior_tau2_by_class.duo), 0.0123, 1e-9) && thin.prior_tau_floor.duo === 'Last 30 Days', thin.prior_tau_floor);
    const own = { ...big, prior_tau2: 0.0002 };
    M.applyTauFloor(own, []);
    ok('D9 a big dataset keeps its own tau', near(own.prior_tau2_by_class.lane, 0.0208 ** 2, 1e-15) && !Object.keys(own.prior_tau_floor).length);
}

// ---------- D8: off-role combos get their own prior ----------
{
    const list = [];
    for (let i = 0; i < 20; i++) list.push({ champion: 'm' + i, role: 'SUPPORT', win_rate: 0.517 + (i % 5 - 2) * 0.004, pick_rate: 0.1, role_frequency: 0.8 });
    for (let i = 0; i < 15; i++) list.push({ champion: 'o' + i, role: 'SUPPORT', win_rate: 0.473 + (i % 5 - 2) * 0.01, pick_rate: 0.0005, role_frequency: 0.05 });
    const shr = M.shrinkBaseWinRates(list, 2e6);
    const o = shr.get('o2,SUPPORT');   // raw 47.3%, ~1,000 games
    ok('D8 an off-role support at raw 47.3% stays near the off-role average (was pulled toward ~51%)', o.shrunk < 0.48, o);
    ok('D8 the role average stays the games-weighted mean of all combos', shr.roleMeans.SUPPORT > 0.51 && shr.roleMeans.SUPPORT < 0.52, shr.roleMeans);
}

// ---------- D14: blind pick adds the expected lane effect to Exp WR ----------
{
    const m = {};
    for (let i = 1; i < 12; i++) m[key('M0', 'MIDDLE', 'M' + i, 'MIDDLE', 'enemy')] = { win_rate: 0.5, delta2: -0.03, total_games: 20000 };
    const ds = makeDataset({ matchups: m });
    const r = M.getRecommendations({}, {}, 'MIDDLE', ds).find(x => x.champion === 'M0');
    const plain = M.computeExpectedWr(r.base_win_rate_shrunk, r.base_win_rate_sd, r.base_games, r.shrunk_delta, r.shrunk_sd, r.ref_wr);
    ok('D14 lane open: blind ev (about -3 pts) is in Exp WR', r.blind && r.blind.ev < -0.025 && r.exp_wr < plain.exp_wr - 0.02 && r.blind.ev_var > 0, { ev: r.blind && r.blind.ev, e: r.exp_wr, plain: plain.exp_wr });
    const placed = M.getRecommendations({}, { MIDDLE: 'M3' }, 'MIDDLE', ds).find(x => x.champion === 'M0');
    ok('D14 lane opponent placed: no blind term', placed.blind === null);
}

// ---------- D15: "Best for you" reasons read the breakdown ----------
{
    const why = M.pickReasons({ breakdown: [{ cls: 'lane', used: true, mean: 0.012, source: 'Zed', rel: 'enemy' }, { rel: 'teammate', used: true, mean: 0.009, source: 'Lulu', cls: 'ally' }], personal: null, base_win_rate_shrunk: 0.52 });
    ok('D15 the card names the lane and the synergy', /good into Zed/.test(why) && /with Lulu \+0\.9/.test(why), why);
}

// ---------- P12: "Best for you" outside the pool only when very likely better ----------
{
    const pk = (champion, fy, sd) => ({ champion, for_you: fy, for_you_sd: sd });
    const c1 = M.decisionCard([pk('A', 0.52, 0.045), pk('B', 0.535, 0.05)], new Set(['A']));
    ok('P12 a 1.5-pt gap with personal SDs of 4.5-5 pts is not "clearly better" (P ~ 0.59)', c1.alt === null && c1.pBetter > 0.55 && c1.pBetter < 0.65, c1.pBetter);
    const c2 = M.decisionCard([pk('A', 0.52, 0.01), pk('B', 0.55, 0.01)], new Set(['A']));
    ok('P12 ...a 3-pt gap with 1-pt SDs is (P > 0.9)', c2.alt && c2.alt.champion === 'B' && c2.pBetter > 0.9, c2.pBetter);
}

// ---------- P3 / P4 / P13: personal offsets ----------
{
    const ds = makeDataset();
    const name = 'M0', id = 1;
    const idToName = { 1: 'M0', 2: 'M1' };
    // P4: the expected WR is the SHRUNK base (what Exp WR is built on)
    const shrunk = ds.champion_ratings.get('M0,MIDDLE').win_rate_shrunk;
    ds.champion_ratings.get('M0,MIDDLE').win_rate = 0.45;   // raw far from shrunk
    const games = [];
    for (let i = 0; i < 60; i++) games.push({ championId: i < 30 ? 1 : 2, role: 'MIDDLE', win: i % 2 === 0, queueId: 420, creation: 1.7e12 + i * 864e5, patch: i < 30 ? '16.18' : '16.21' });
    const offs = M.computePersonalOffsets({ games, mastery: { 1: { points: 400000 }, 2: { points: 400000 } } }, ds, idToName, { rank: 'emerald_plus' });
    ok('P4 your record is measured against the shrunk base WR, not the raw one', near(offs.get(name).expected, shrunk, 1e-9), { exp: offs.get(name).expected, shrunk });
    // P3: games on a saved patch use that patch's base WR
    M.personalPatchBases.set('16.18|emerald_plus', new Map([['M0,MIDDLE', 0.55]]));
    const offs2 = M.computePersonalOffsets({ games, mastery: { 1: { points: 400000 }, 2: { points: 400000 } } }, ds, idToName, { rank: 'emerald_plus' });
    ok('P3 games of 16.18 scored with the 16.18 snapshot (55%), the rest with the current data', near(offs2.get(name).expected, 0.55, 1e-9) && offs2.meta.patchScored === 30, offs2.meta);
    ok('P3 meta has the date range and ranked-only flag', offs2.meta.rankedOnly && offs2.meta.first === 1.7e12 && offs2.meta.last === 1.7e12 + 59 * 864e5);
    M.personalPatchBases.clear();
    // ranked preferred when there are >= 20 ranked games
    const mixed = games.map((g, i) => ({ ...g, queueId: i < 25 ? 420 : 430 }));
    const offs3 = M.computePersonalOffsets({ games: mixed, mastery: {} }, ds, idToName, { rank: 'emerald_plus' });
    ok('P3 25 ranked games: only those are used', offs3.meta.rankedOnly && offs3.meta.games === 25, offs3.meta);
    // P13: no mastery, 20 games: early games are expected lower (curve inside the residual)
    const fresh = Array.from({ length: 20 }, (_, i) => ({ championId: 1, role: 'MIDDLE', win: false, queueId: 420, creation: 1.7e12 + i }));
    const offs4 = M.computePersonalOffsets({ games: fresh, mastery: {} }, ds, { 1: 'M0' }, { rank: 'x' });
    const meanPen = Array.from({ length: 20 }, (_, i) => 0.04 * Math.exp(-i / 8)).reduce((a, b) => a + b, 0) / 20;
    ok('P13 the expected WR of past games includes the unfamiliarity curve at their experience', near(offs4.get('M0').expected, shrunk - meanPen, 1e-9), { e: offs4.get('M0').expected, want: shrunk - meanPen });
    // P4: off-role games count half with a target role
    const roleMix = [...Array(10).fill(0).map((_, i) => ({ championId: 1, role: 'MIDDLE', win: true, queueId: 420, creation: i })), ...Array(10).fill(0).map((_, i) => ({ championId: 1, role: 'TOP', win: false, queueId: 420, creation: 100 + i }))];
    const offs5 = M.computePersonalOffsets({ games: roleMix, mastery: {} }, ds, { 1: 'M0' }, { role: 'MIDDLE', rank: 'x' });
    ok('P4 with a target role, off-role games weigh half (WR 10/15)', near(offs5.get('M0').wr, 10 / 15, 1e-9), offs5.get('M0').wr);
}

console.log(`${n} checks`);
if (process.exitCode) console.log('FAIL'); else console.log('ALL OK');
