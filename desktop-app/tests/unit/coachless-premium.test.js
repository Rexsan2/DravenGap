// Node test (ELECTRON_RUN_AS_NODE) for Coachless premium: pooled patch labels ('16.22+12' -> patchAdditions 12), the Bearer
// token from the auth provider, renewal of a refused token, PREMIUM_REQUIRED for multi-patch requests without premium (so the
// renderer falls back to the per-patch path), and coachless-auth.js token parsing. No network: https.request is stubbed.
const path = require('path'), assert = require('assert'), https = require('https'), { EventEmitter } = require('events');
const S = require(path.join(__dirname, '..', '..', 'coachless-scraper.js'));
const A = require(path.join(__dirname, '..', '..', 'coachless-auth.js'));

const sent = [];
let reply = () => ({ status: 200, body: '[]' });
https.request = (opts, cb) => {
    const req = new EventEmitter();
    let body = '';
    req.write = c => { body += c; };
    req.destroy = () => {};
    req.end = c => {
        if (c) body += c;
        const rec = { path: opts.path, headers: opts.headers, body: body ? JSON.parse(body) : null };
        sent.push(rec);
        const r = reply(rec);
        setImmediate(() => {
            const res = new EventEmitter();
            res.statusCode = r.status; res.headers = {};
            cb(res);
            res.emit('data', Buffer.from(r.body || ''));
            res.emit('end');
        });
    };
    return req;
};
const spells = [{ summonerSpell: 4, wpaOverall: 1, occurrence: 100, occurrenceRelative: 50, winrateExpected: 50, winrateObserved: 51 }];
const jwt = claims => 'h.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.s';

(async () => {
    try {
        // labels
        assert.deepStrictEqual(S.parsePatch('16.22+12'), { major: 16, patch: 22, additions: 12 });
        assert.deepStrictEqual(S.parsePatch('16.18'), { major: 16, patch: 18, additions: 0 });
        assert.throws(() => S.parsePatch('16.22+x'));

        const client = S.createClient(null, { pool: 'test', maxConcurrent: 9, minGap: 0 });
        const body = pa => ({ commonFilters: { patch: { major: 16, patch: 22, patchAdditions: pa } } });

        // free tier: single patch goes out anonymously; a pooled one is refused locally, before any request
        S.setAuth(null);
        reply = () => ({ status: 200, body: JSON.stringify(spells) });
        await client.call('POST', '/x', body(0));
        assert.strictEqual(sent.at(-1).headers.Authorization, undefined, 'no token without sign-in');
        const n0 = sent.length;
        await assert.rejects(client.call('POST', '/x', body(12)), e => e.code === 'PREMIUM_REQUIRED');
        assert.strictEqual(sent.length, n0, 'no request sent for a pooled call without a token');

        // premium: Bearer token, and patchAdditions comes from the label
        let token = 'tok1', invalidated = 0;
        S.setAuth({ getToken: async () => token, invalidate: () => { invalidated++; token = 'tok2'; } });
        const rec = await S.scrapeChampionRole({ patch: '16.22+12', champion: 'Ahri', championKey: 103, role: 'MIDDLE', client });
        assert(rec && rec.games > 0, 'pooled record scraped');
        assert(sent.slice(n0).every(r => r.headers.Authorization === 'Bearer tok1'), 'every request carries the token');
        assert(sent.slice(n0).every(r => r.body.commonFilters.patch.patchAdditions === 12), 'patchAdditions 12 on every request');

        // a refused token is renewed once, then the request succeeds
        reply = r => (r.headers.Authorization === 'Bearer tok1' ? { status: 401 } : { status: 200, body: JSON.stringify(spells) });
        token = 'tok1';
        await client.call('POST', '/x', body(2));
        assert.strictEqual(invalidated, 1, 'token renewed once');
        assert.strictEqual(sent.at(-1).headers.Authorization, 'Bearer tok2');

        // subscription ended: 403 on a pooled request -> PREMIUM_REQUIRED (renderer falls back), single patch -> AUTH as before
        reply = () => ({ status: 403 });
        await assert.rejects(client.call('POST', '/x', body(2)), e => e.code === 'PREMIUM_REQUIRED');
        await assert.rejects(client.call('POST', '/x', body(0)), e => e.code === 'AUTH');

        // coachless-auth.js: stored token is JSON-quoted; claims give expiry and subscription
        const t = jwt({ isSubscribed: true, exp: Math.floor(Date.now() / 1000) + 3600 });
        assert.strictEqual(A.parseStoredToken(JSON.stringify(t)), t);
        const d = A.describe(t);
        assert(d.subscribed && d.exp > Date.now(), 'subscribed, not expired');
        assert.strictEqual(A.describe(jwt({ isSubscribed: false, exp: 1 })).subscribed, false);
        // the real Coachless format: string flags and a period end
        const soon = Math.floor(Date.now() / 1000) + 3600;
        const real = A.describe(jwt({ isSubscribed: '1', isSubscriptionCanceled: '1', isPaymentPastDue: '0', subscriptionPeriodEnd: String(soon + 86400 * 7), exp: soon }));
        assert(real.subscribed && real.canceled && !real.pastDue && real.periodEnd === (soon + 86400 * 7) * 1000, 'string claims: ' + JSON.stringify(real));
        assert.strictEqual(A.describe(jwt({ isSubscribed: '0', exp: soon })).subscribed, false, '"0" is not subscribed');
        assert.strictEqual(A.describe(jwt({ isSubscribed: '1', subscriptionPeriodEnd: '1000', exp: soon })).subscribed, false, 'period ended: not subscribed');
        assert.strictEqual(A.parseStoredToken(null), null);

        // never signed in (no marker file): getToken answers null without opening a window
        let windows = 0;
        const auth = A.createAuth({ BrowserWindow: function () { windows++; }, session: {}, flagPath: path.join(__dirname, 'no-such-coachless-flag') });
        assert.strictEqual(await auth.getToken(), null);
        assert.strictEqual(windows, 0, 'no hidden window when never signed in');

        console.log('COACHLESS PREMIUM OK');
        process.exit(0);
    } catch (e) {
        console.log('FAIL', e.stack || e.message);
        process.exit(1);
    }
})();
