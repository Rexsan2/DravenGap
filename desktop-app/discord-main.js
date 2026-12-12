// desktop-app/discord-main.js
// Discord bot bridge (discord:*). The renderer (discord-feed.js) builds the events and the cards (discord-cards.js HTML); this
// draws a card to PNG in one hidden window (discord:render) and sends events to the bot server (discord-bot/, a Cloudflare Worker)
// as POST <url>/event with the shared secret. Settings: discordOn, discordUrl, discordSecret.
'use strict';
const path = require('path');
const { BrowserWindow } = require('electron');
const { readJson } = require('./json-store');

const TIMEOUT = 30000;   // an emoji batch (20 uploads) can take a while
const SCALE = 1.5;          // image pixels per CSS pixel (sharp in Discord without huge files)
const IMG_WAIT = 8000;      // longest wait for the card's images (Data Dragon)

function register({ ipcMain, userDataPath }) {
    const settingsPath = path.join(userDataPath, 'settings.json');
    const config = async () => {
        const s = await readJson(settingsPath, {});
        const url = String(s.discordUrl || '').trim().replace(/\/+$/, '');
        return { on: !!s.discordOn, url, secret: String(s.discordSecret || '') };
    };

    async function post(event, { force = false } = {}) {
        const c = await config();
        if (!force && !c.on) return { ok: false, error: 'off' };
        if (!/^https:\/\/[^\s/]+/.test(c.url)) return { ok: false, error: 'Set the bot URL (https://…) first.' };
        if (!c.secret) return { ok: false, error: 'Set the bot secret first.' };
        const ctl = new AbortController();
        const t = setTimeout(() => ctl.abort(), TIMEOUT);
        try {
            const res = await fetch(c.url + '/event', {
                method: 'POST', signal: ctl.signal,
                headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + c.secret },
                body: JSON.stringify(event)
            });
            const text = await res.text();
            let data = null; try { data = JSON.parse(text); } catch (e) { /* not JSON */ }
            if (!res.ok) return { ok: false, error: (data && data.error) || `${res.status}: ${text.slice(0, 200)}` };
            return data || { ok: true };
        } catch (e) {
            return { ok: false, error: e.name === 'AbortError' ? 'The bot did not answer in time.' : e.message };
        } finally { clearTimeout(t); }
    }

    // ---- drawing: one hidden window, reused; closed after a minute without work. Calls are queued (one card at a time).
    let win = null, idleTimer = null, chain = Promise.resolve();
    function getWin() {
        if (win && !win.isDestroyed()) return win;
        win = new BrowserWindow({ show: false, width: 600, height: 600, useContentSize: true, paintWhenInitiallyHidden: true, skipTaskbar: true,
            webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: false, javascript: true } });
        return win;
    }
    async function draw(html, width) {
        clearTimeout(idleTimer);
        const w = getWin();
        const W = Math.round(width * SCALE);
        w.setContentSize(W, 400);
        await w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html.replace('</head>', `<style>html{zoom:${SCALE}}</style></head>`)));
        const h = await w.webContents.executeJavaScript(`Promise.race([
            Promise.all([...document.images].map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; }))),
            new Promise(r => setTimeout(r, ${IMG_WAIT}))
        ]).then(() => document.fonts.ready).then(() => (r => Math.ceil(r.height * ${W} / r.width))(document.querySelector('.card').getBoundingClientRect()))`);
        const H = Math.max(50, Math.min(4000, h));
        w.setContentSize(W, H);
        await w.webContents.executeJavaScript('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');
        const img = await w.webContents.capturePage({ x: 0, y: 0, width: W, height: H });
        idleTimer = setTimeout(() => { if (win && !win.isDestroyed()) win.destroy(); win = null; }, 60000);
        return img.toPNG().toString('base64');
    }
    const render = (html, width) => { const p = chain.then(() => draw(html, width)); chain = p.catch(() => {}); return p; };

    ipcMain.handle('discord:send', (_e, event) => post(event));
    ipcMain.handle('discord:render', async (_e, { html, width }) => {
        try { return { ok: true, png: await render(String(html), Number(width) || 600) }; }
        catch (e) { return { ok: false, error: e.message }; }
    });
    // Settings > Discord > Test: posts the bot's messages (or re-posts any that were deleted), even while the switch is off
    ipcMain.handle('discord:test', (e, a) => post({ type: 'init', ...(a && Array.isArray(a.aliases) ? { aliases: a.aliases } : {}) }, { force: true }));
    ipcMain.handle('discord:emojis', () => post({ type: 'emojis' }, { force: true }));
    // the squad's /champs lists (Teammates' pools, My pool): read even while "Send to Discord" is off (reading posts nothing)
    ipcMain.handle('discord:pools', () => post({ type: 'pools' }, { force: true }));
}

module.exports = { register };
