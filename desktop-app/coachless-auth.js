// desktop-app/coachless-auth.js
// Coachless sign-in for premium features (multi-patch pooling via commonFilters.patch.patchAdditions, background downloads).
//
// The app never sees or stores the user's password: "Sign in" opens coachless.gg itself in a window with its own persistent
// session (partition persist:coachless), and the user logs in there. The site keeps its access token in that session's
// localStorage ('coachless_access_token', a JSON-quoted JWT valid ~24 h) and renews it itself from its refresh token when a
// page loads. This module only reads the current access token from that session (a hidden window loads the site when the
// cached token is missing or about to expire, so the site's own refresh runs) and hands it to the scraper as a Bearer token.
// Without a token or subscription everything falls back to the free per-patch path.
const PARTITION = 'persist:coachless';
const SITE = 'https://coachless.gg/';
const LIGHT_URL = 'https://coachless.gg/robots.txt';   // same origin as the site, nothing to run or render
const TOKEN_KEY = 'coachless_access_token';
const EXPIRY_MARGIN_MS = 5 * 60 * 1000;   // renew this long before the token expires
const READ_TIMEOUT_MS = 30000;

// Claims of a JWT (no signature check: only used to read expiry / subscription flag for our own decisions).
function decodeJwt(token) {
    try {
        const part = String(token).split('.')[1];
        return JSON.parse(Buffer.from(part.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
    } catch (e) { return null; }
}
// The stored value is JSON-quoted ("eyJ..."); tolerate a bare token too.
function parseStoredToken(raw) {
    if (!raw) return null;
    try { const v = JSON.parse(raw); return typeof v === 'string' && v ? v : null; } catch (e) { return String(raw).trim() || null; }
}
// Coachless's claims are strings: isSubscribed "1"/"0", subscriptionPeriodEnd "<unix seconds>" (also seen: booleans).
const flag = v => v === true || v === 1 || /^(1|true)$/i.test(String(v == null ? '' : v).trim());
function describe(token) {
    const c = token ? decodeJwt(token) : null;
    const exp = c && Number(c.exp) ? Number(c.exp) * 1000 : 0;
    const periodEnd = c && Number(c.subscriptionPeriodEnd) ? Number(c.subscriptionPeriodEnd) * 1000 : 0;
    const subscribed = !!c && flag(c.isSubscribed) && (!periodEnd || periodEnd > Date.now());
    return { token: c ? token : null, exp, subscribed, periodEnd: periodEnd || null, canceled: !!c && flag(c.isSubscriptionCanceled), pastDue: !!c && flag(c.isPaymentPastDue) };
}

// flagPath: a marker file written on a successful sign-in, so an app that was never signed in never loads coachless.gg in the
// background (getToken without the marker answers null at once).
function createAuth({ BrowserWindow, session, flagPath, fs = require('fs') }) {
    const wasSignedIn = () => { try { return !flagPath || fs.existsSync(flagPath); } catch (e) { return false; } };
    const markSignedIn = on => { if (!flagPath) return; try { if (on) fs.writeFileSync(flagPath, new Date().toISOString()); else fs.rmSync(flagPath, { force: true }); } catch (e) { /* best effort */ } };
    let cached = describe(null);
    let reading = null;      // in-flight hidden-window read
    let signInWin = null;
    let onChange = () => {};

    const valid = d => !!(d.token && d.exp - Date.now() > EXPIRY_MARGIN_MS);

    // Read the token from the Coachless session in a hidden window. Fast path: a tiny page of the same site (robots.txt): same
    // origin, so the same localStorage, but no scripts, ads or images (the homepage took 10-15 s to fire its load event, and every
    // Coachless request waited for it). Only when that token is missing or expired is the real site loaded, so its own code can
    // renew the token from the refresh token; it is polled from DOMContentLoaded on, not from the (slow) full load.
    function readStorage(url, renew) {
        return new Promise(resolve => {
            const win = new BrowserWindow({ show: false, width: 1000, height: 700, webPreferences: { partition: PARTITION, contextIsolation: true, nodeIntegration: false, sandbox: true } });
            win.webContents.setAudioMuted(true);
            let done = false, poll = null;
            const finish = d => { if (done) return; done = true; clearTimeout(timer); clearInterval(poll); try { win.destroy(); } catch (e) { /* gone */ } resolve(d); };
            const read = async () => {
                try { return describe(parseStoredToken(await win.webContents.executeJavaScript(`localStorage.getItem(${JSON.stringify(TOKEN_KEY)})`, true))); }
                catch (e) { return describe(null); }
            };
            const timer = setTimeout(async () => finish(await read()), renew ? READ_TIMEOUT_MS : 8000);
            win.webContents.once('dom-ready', async () => {
                const d = await read();
                if (valid(d) || !renew) { finish(d); return; }
                let n = 0;   // the site renews the token a moment after it starts
                poll = setInterval(async () => { const x = await read(); if (valid(x) || ++n >= 20) finish(x); }, 500);
            });
            win.webContents.once('did-fail-load', async () => finish(await read()));
            win.loadURL(url).catch(() => {});
        });
    }
    function readFromSite() {
        if (reading) return reading;
        const t0 = Date.now();
        reading = (async () => {
            let d = await readStorage(LIGHT_URL, false);
            let how = 'stored';
            if (!valid(d)) { d = await readStorage(SITE, true); how = 'renewed by the site'; }
            console.info(`Coachless sign-in: token ${valid(d) ? how : 'not available'} in ${Date.now() - t0} ms`);
            return d;
        })().finally(() => { reading = null; });
        return reading;
    }

    // Current access token, or null when signed out. Cheap when the cached token is still valid.
    async function getToken() {
        if (valid(cached)) return cached.token;
        if (!wasSignedIn()) return null;
        const before = cached.subscribed;
        cached = await readFromSite();
        if (cached.subscribed !== before) onChange(status());
        return valid(cached) ? cached.token : null;
    }
    // A request was refused with the cached token: forget it so the next call reads a fresh one from the site.
    function invalidate() { cached = describe(null); }

    function status() {
        return { signedIn: valid(cached), subscribed: valid(cached) && cached.subscribed, pastDue: cached.pastDue, expiresAt: cached.exp || null,
            premiumUntil: cached.periodEnd, canceled: cached.canceled, signingIn: !!signInWin };
    }
    async function refreshStatus() { await getToken().catch(() => null); return status(); }

    // Visible coachless.gg window in the Coachless session: the user signs in on the site. Resolves when the window closes
    // (closed automatically shortly after a valid token appears).
    function signIn(parent) {
        if (signInWin && !signInWin.isDestroyed()) { signInWin.focus(); return Promise.resolve(status()); }
        return new Promise(resolve => {
            signInWin = new BrowserWindow({
                width: 1100, height: 800, parent: parent || undefined, title: 'Sign in to Coachless', autoHideMenuBar: true,
                webPreferences: { partition: PARTITION, contextIsolation: true, nodeIntegration: false, sandbox: true }
            });
            const win = signInWin;
            const poll = setInterval(async () => {
                if (win.isDestroyed()) return;
                let d;
                try { d = describe(parseStoredToken(await win.webContents.executeJavaScript(`localStorage.getItem(${JSON.stringify(TOKEN_KEY)})`, true))); }
                catch (e) { return; }
                if (valid(d) && !(valid(cached) && cached.token === d.token)) {
                    cached = d;
                    markSignedIn(true);
                    onChange(status());
                    setTimeout(() => { if (!win.isDestroyed()) win.close(); }, 1500);
                }
            }, 1500);
            win.on('closed', () => { clearInterval(poll); signInWin = null; onChange(status()); resolve(status()); });
            win.loadURL(SITE).catch(() => {});
        });
    }

    // Forget the Coachless session (tokens and cookies of the app's Coachless window only; the user's own browser is untouched).
    async function signOut() {
        cached = describe(null);
        markSignedIn(false);
        try { await session.fromPartition(PARTITION).clearStorageData(); } catch (e) { /* nothing stored */ }
        onChange(status());
        return status();
    }

    return { getToken, invalidate, status, refreshStatus, signIn, signOut, setOnChange(fn) { onChange = fn || (() => {}); } };
}

module.exports = { createAuth, decodeJwt, parseStoredToken, describe, PARTITION };
