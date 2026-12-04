// Maths audit B1 (fixer BUILDS): build coaching compares an item with others bought in the SAME slot (the one where you usually buy it)
// and needs P(theta_Y - theta_X > 0.5 points) >= 90% from both posterior SDs, not just PP(Y) >= 90%.
const assert = require('assert');
const { APP } = require('../lib/common');
const { computeCoaching, THRESHOLDS } = require(APP + 'build-coach.js');

const row = (id, adj, sd, buys = 50000, pp = 0.5) => ({ id, name: 'item' + id, img: '', wpa: adj, adj, sd, pp, buys, pickRate: 0.1 });
// Lich Bane (3100) is +1.27 in the all-slots table because it is mostly a 2nd item bought in games already partly decided;
// bought 1st it is -1.36 on 300 buys. The player buys Luden's (6655) 1st and Riftmaker (4645) 2nd.
const slot1 = [row(6655, 0.002, 0.001, 60000), row(3100, -0.0136, 0.003, 300, 0.01), row(3118, 0.004, 0.0015, 20000), row(2503, 0.011, 0.001, 50000, 1)];
const slot2 = [row(4645, -0.008, 0.001, 80000, 0), row(3100, 0.0138, 0.001, 57000, 1), row(3157, 0.0, 0.0045, 5000, 0.95)];
const tables = {
    legendaries: [row(6655, 0.002, 0.001, 60000), row(4645, -0.008, 0.001, 83000, 0), row(3100, 0.0127, 0.001, 63000, 1), row(3118, 0.004, 0.0015, 20000, 0.95), row(2503, 0.011, 0.001, 50000, 1)],
    boots: [], slots: { legendaries: { 1: slot1, 2: slot2, 3: [row(4645, -0.002, 0.001, 3000)] }, boots: {} }
};
const mine = { items: { MIDDLE: { games: 10, freq: { 6655: 8, 4645: 9 } } } };
const by = (r, id) => r.rows.find(x => x.item.id === id);

let r = computeCoaching(mine, tables, 'MIDDLE');
assert.strictEqual(by(r, 6655).slot, '1', 'Luden is compared in slot 1 (the slot with its most buys)');
assert.strictEqual(by(r, 4645).slot, '2', 'Riftmaker is compared in slot 2');
assert.strictEqual(by(r, 6655).alt && by(r, 6655).alt.id, 2503, 'a 1st item is not told to switch to a 2nd item (Lich Bane); the slot-1 alternative is suggested');
assert.strictEqual(by(r, 4645).alt && by(r, 4645).alt.id, 3100, 'in slot 2 Lich Bane IS the better 2nd item');
// 3118 is +0.2 over Luden: well under the +0.5 rule
assert.notStrictEqual(by(r, 6655).alt.id, 3118);

// "Y beats X": PP(Y) 95% and +0.8 points is not enough when Y is uncertain (P(diff > 0.5) = 74%): the old rule suggested it
const noLich = { ...tables, slots: { legendaries: { ...tables.slots.legendaries, 2: slot2.filter(x => x.id !== 3100) } } };
r = computeCoaching(mine, noLich, 'MIDDLE');
assert.strictEqual(by(r, 4645).alt, null, 'an uncertain alternative (large SD) is not strong evidence of being better, even with PP 95%');
// the same rows without SDs (older callers) fall back to the old PP rule
const noSd = JSON.parse(JSON.stringify(noLich)); for (const t of Object.values(noSd.slots.legendaries)) for (const x of t) delete x.sd;
r = computeCoaching(mine, noSd, 'MIDDLE');
assert.strictEqual(by(r, 4645).alt && by(r, 4645).alt.id, 3157, 'rows without an SD keep the old rule (PP >= 90% and +0.5)');
// without slot tables the all-slots table is used (old behaviour)
const flat = { legendaries: tables.legendaries, boots: [] };
r = computeCoaching(mine, flat, 'MIDDLE');
assert.strictEqual(by(r, 6655).slot, null); assert.ok(by(r, 6655).alt, 'no slot tables: compared in the all-slots table');
assert.strictEqual(THRESHOLDS.gain, 0.005);
console.log('ALL OK');
