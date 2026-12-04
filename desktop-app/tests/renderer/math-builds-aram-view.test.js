// Maths audit B8 and B11 (fixer BUILDS), ARAM Mayhem view with stubbed arammayhem / LoLalytics / client:
//  B8  an item's "vs" is against the games-weighted mean of its own list, not the champion's overall win rate;
//  B11 one threshold for swap and reroll (the bench champion is compared with the better of yours and an average reroll), and the
//      recommended picks follow arammayhem.com's rank.
const H = require('../lib/renderer-harness');
const R = H.results();
const row = (slug, name, wr, rank, tier) => ({ slug, name, wr, tier, rank, tags: ['Mage'], image: '', search: slug });
// ranks disagree with win rate on purpose: Briar (tier C, rank 4, 53.9%) vs Trundle (tier S, rank 2, 49.8%)
const tier = { patch: '26.19', dataDate: '2026-10-03', avgWr: 50.4, champions: [
    row('teemo', 'Teemo', 51.0, 1, 'S+'), row('trundle', 'Trundle', 49.8, 2, 'S'), row('lux', 'Lux', 49.0, 3, 'A'), row('briar', 'Briar', 53.9, 4, 'C'),
    row('zed', 'Zed', 47.5, 5, 'D'), row('yuumi', 'Yuumi', 52.9, 6, 'B')] };
const KEY = { teemo: 17, trundle: 48, lux: 99, briar: 233, zed: 238, yuumi: 350 };
const page = slug => ({ meta: { name: slug, wr: 50, pick: 3, tier: 'A', rank: 9, patch: '26.19', dataDate: '2026-10-03' }, balance: [], augments: { prismatic: [], gold: [], silver: [] } });
// Item 6 options all sit well below the champion's 50% (they only hold games that reached the 6th item and were lost): -4.5 on average
const li = { wr: 50, games: 50000, tierLabel: 'All ranks',
    slots: { 6: [{ id: 3089, wr: 45.5, games: 4000, pick: 40 }, { id: 3157, wr: 45.0, games: 3000, pick: 30 }, { id: 3100, wr: 44.5, games: 2000, pick: 20 }, { id: 4645, wr: 46.5, games: 1000, pick: 10 }] } };

(async () => {
    try {
        let cs = { connected: true, phase: 'ChampSelect', inChampSelect: true, isMayhem: true, isAram: true, queueId: 2400, queueName: 'ARAM: Mayhem', mine: KEY.lux, mineSource: 'current-champion', bench: [KEY.yuumi], team: [], rerolls: 2, benchEnabled: true };
        const h = await H.boot({ settings: { timePeriod: 'patch', rank: 'platinum_plus', gameMode: 'aram-mayhem' }, ipc: {
            'aram:tier-list': () => ({ ok: true, data: tier, fetchedAt: Date.now() }),
            'aram:champion': (e, a) => ({ ok: true, data: page(a.slug), fetchedAt: Date.now() }),
            'aram:items': () => ({ ok: true, data: li, fetchedAt: Date.now() }),
            'aram:champ-select': () => ({ ok: true, data: cs, fetchedAt: Date.now() })
        } });
        await h.waitFor(`document.querySelectorAll('.champion-tile').length > 50`, 30000);
        const advice = () => h.ev(`(() => { const a = document.querySelector('#aram-root .aram-advice'); return a ? { text: a.textContent.replace(/\\s+/g, ' ').trim(), cls: a.className } : null; })()`);
        const waitAdvice = async re => { const t0 = Date.now(); let a = null; while (Date.now() - t0 < 12000) { a = await advice(); if (a && re.test(a.text)) return a; await h.sleep(250); } return a; };

        // B11: Lux 49.0, average reroll 50.4 (gain 1.4), bench Yuumi 52.9 (gain 3.9): swap. Then a bench at +1.2 but below an average reroll (Trundle 49.8 vs Zed 47.5 -> +2.3 swap) ...
        let a = await waitAdvice(/Swap to|Reroll/);
        R.ok('Lux with Yuumi on the bench: swap (bench +3.9 beats a reroll +1.4)', a && /Swap to Yuumi from the bench/.test(a.text), a);
        // Lux 49.0 with Trundle 49.8 on the bench: swap gain +0.8 is under the threshold (1), reroll +1.4 clears it: the old rule said "keep" for a swap but also "reroll"; now one rule says reroll
        cs = { ...cs, bench: [KEY.trundle] };
        a = await waitAdvice(/Reroll:|Keep/);
        R.ok('bench +0.8 (under 1 point) while an average reroll is +1.4: reroll, not a swap', a && /Reroll: \d+% of rerolls give a higher win rate/.test(a.text), a);
        // the bench champion is better than yours by 1.2 but an average reroll is better still (Zed 47.5: reroll +2.9, bench Lux 49.0 -> +1.5): reroll wins
        cs = { ...cs, mine: KEY.zed, bench: [KEY.lux] };
        a = await waitAdvice(/Reroll:/);
        R.ok('bench +1.5 but an average reroll +2.9: the better move wins (reroll), the two rules no longer contradict each other', a && /Reroll:/.test(a.text) && !/Swap/.test(a.text), a);
        cs = { ...cs, mine: KEY.zed, bench: [KEY.lux], rerolls: 0 };
        a = await waitAdvice(/Swap to/);
        R.ok('no rerolls left: the bench swap (+1.5) is the move', a && /Swap to Lux/.test(a.text), a);

        // B11: Recommended picks in arammayhem.com's rank order (Briar's 53.9% does not put it above Trundle's rank 2)
        cs = { ...cs, mine: KEY.briar, bench: [KEY.trundle, KEY.teemo], team: [], rerolls: 2 };
        await h.waitFor(`document.querySelectorAll('#aram-root .aram-list .aram-row').length >= 3`, 8000);
        const order = await h.ev(`[...document.querySelectorAll('#aram-root .aram-list .aram-row')].map(r => r.dataset.slug).join(',')`);
        R.ok('Recommended picks follow the site\'s rank (Teemo 1, Trundle 2, Briar 4), not the win rate (Briar first)', order === 'teemo,trundle,briar', order);

        // B8: Item 6 options against their own list's mean (45.3), not against 50.0
        await h.ev(`document.querySelector('#aram-root .aram-row[data-slug="briar"]').click(); 1`);
        await h.waitFor(`/Item 6 options/.test(document.getElementById('aram-right').textContent)`, 8000);
        const d = await h.ev(`(() => { const sec = [...document.querySelectorAll('#aram-right .aram-isec')].find(s => /Item 6 options/.test(s.textContent));
            return [...sec.querySelectorAll('.aram-irow')].map(r => ({ wr: r.querySelector('.aram-wr').textContent, d: r.querySelector('.aram-delta').textContent, cls: r.querySelector('.aram-delta').className })); })()`);
        const mean = (45.5 * 4000 + 45 * 3000 + 44.5 * 2000 + 46.5 * 1000) / 10000;
        R.ok('Item 6 "vs" is the difference from the list mean (about ' + mean.toFixed(2) + '), so it is within ±1.5, not −4.5', d.length === 4 && d.every(r => Math.abs(parseFloat(r.d)) <= 1.5), d);
        R.ok('the weighted mean of the displayed differences is 0', Math.abs(d.reduce((s, r, i) => s + parseFloat(r.d) * [4000, 3000, 2000, 1000][['45.50%', '45.00%', '44.50%', '46.50%'].indexOf(r.wr)], 0) / 10000) < 0.1, d);
        R.ok('no uncaught errors', !h.logs.some(l => /Uncaught|TypeError|ReferenceError/.test(l)), h.logs.slice(-5));
    } catch (e) { R.ok('exception', false, e.stack); }
    R.finish();
})();
