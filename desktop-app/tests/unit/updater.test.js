// Node test (ELECTRON_RUN_AS_NODE) for updater-main.js: the start-up check, background download with a cancellable token,
// throttled progress, the quit guard (held only while downloading), the exit dialog's choices (exit now cancels and quits,
// wait quits once downloaded or failed, cancel goes back), Restart (silent install + relaunch), errors and the disabled mode.
// No electron-updater: a fake EventEmitter stands in for autoUpdater.
const path = require('path'), assert = require('assert'), { EventEmitter } = require('events');
const U = require(path.join(__dirname, '..', '..', 'updater-main.js'));

function setup({ enabled = true } = {}) {
    const handlers = {}, sent = [], calls = { quit: 0, show: 0, check: 0, download: [], install: [] };
    const app = { getVersion: () => '1.2.0', quit: () => { calls.quit++; } };
    const ipcMain = { handle: (ch, fn) => { handlers[ch] = fn; } };
    const au = new EventEmitter();
    au.checkForUpdates = async () => { calls.check++; };
    au.downloadUpdate = t => { calls.download.push(t); return au.nextDownload || new Promise(() => {}); };
    au.quitAndInstall = (silent, run) => { calls.install.push([silent, run]); };
    class Token { constructor() { this.cancelled = false; } cancel() { this.cancelled = true; } }
    const win = { visible: true, isDestroyed: () => false, isVisible: () => win.visible, webContents: { send: (ch, s) => sent.push([ch, s]) } };
    const timeouts = [], intervals = [];
    let clock = 1000;
    const u = U.register({
        app, ipcMain, autoUpdater: au, CancellationToken: Token, enabled,
        getMainWindow: () => win, showMain: () => { calls.show++; },
        releaseUrl: v => `https://example.test/releases/tag/v${v}`,
        log: { info() {}, warn() {}, error() {} },
        timers: { setTimeout: (f, ms) => { timeouts.push({ f, ms }); return timeouts.length; }, setInterval: (f, ms) => { intervals.push({ f, ms }); }, clearTimeout: () => {} },
        now: () => clock,
    });
    const last = () => sent.length ? sent[sent.length - 1][1] : null;
    const invoke = (ch, ...a) => handlers[ch]({}, ...a);
    return { u, au, app, win, calls, sent, last, invoke, timeouts, intervals, tick: ms => { clock += ms; } };
}
const flush = () => new Promise(r => setImmediate(r));

(async () => {
    try {
        // disabled (dev run / personal build): no check, the guard never holds a quit
        {
            const t = setup({ enabled: false });
            assert.strictEqual(t.invoke('update:get-state').status, 'disabled');
            assert.strictEqual(t.u.quitGuard(), false);
            assert.strictEqual(t.timeouts.length, 0);
            assert.strictEqual(t.au.autoDownload, undefined, 'autoUpdater untouched when disabled');
        }

        // start-up check after the delay; nothing new -> 'none', and a recheck is scheduled
        {
            const t = setup();
            assert.strictEqual(t.au.autoDownload, false);
            assert.strictEqual(t.au.autoInstallOnAppQuit, true);
            assert.strictEqual(t.timeouts[0].ms, U.CHECK_DELAY_MS);
            assert.strictEqual(t.intervals[0].ms, U.RECHECK_MS);
            await t.timeouts[0].f();
            assert.strictEqual(t.calls.check, 1);
            t.au.emit('update-not-available', {});
            assert.strictEqual(t.last().status, 'none');
            assert.strictEqual(t.u.quitGuard(), false, 'no download: quitting is not held');
            t.intervals[0].f(); await flush();
            assert.strictEqual(t.calls.check, 2, 'periodic recheck');
        }

        // update found: background download with a token; progress throttled; guard holds; Exit now cancels and quits
        {
            const t = setup();
            await t.u.check();
            t.au.emit('update-available', { version: '1.3.0' });
            await flush();
            assert.strictEqual(t.calls.download.length, 1);
            const s = t.last();
            assert.strictEqual(s.status, 'downloading');
            assert.strictEqual(s.version, '1.3.0');
            assert.strictEqual(s.releaseUrl, 'https://example.test/releases/tag/v1.3.0');
            t.tick(1000);
            t.au.emit('download-progress', { percent: 10, transferred: 1e6, total: 1e7, bytesPerSecond: 5e5 });
            const n = t.sent.length;
            t.au.emit('download-progress', { percent: 11, transferred: 1.1e6, total: 1e7, bytesPerSecond: 5e5 });
            assert.strictEqual(t.sent.length, n, 'second progress inside 250 ms is held back');
            const pending = t.timeouts[t.timeouts.length - 1];
            pending.f();
            assert.strictEqual(t.last().percent, 11, 'held-back progress is sent later');

            assert.strictEqual(t.u.quitGuard(), true, 'quit held while downloading');
            assert.strictEqual(t.calls.show, 1, 'window shown for the dialog');
            assert.strictEqual(t.last().quitPrompt, true);

            t.invoke('update:quit-choice', 'exit');
            assert.strictEqual(t.calls.download[0].cancelled, true, 'download cancelled');
            assert.strictEqual(t.calls.quit, 1);
            assert.strictEqual(t.u.quitGuard(), false, 'second pass of the quit goes through');
            t.au.emit('error', new Error('cancelled'));
            assert.notStrictEqual(t.last().status, 'error', 'cancellation is not reported as an error');
        }

        // Wait: quit as soon as the download completes
        {
            const t = setup();
            t.au.emit('update-available', { version: '1.3.0' }); await flush();
            t.u.quitGuard();
            t.invoke('update:quit-choice', 'wait');
            assert.strictEqual(t.last().waitingToQuit, true);
            assert.strictEqual(t.calls.quit, 0);
            t.au.emit('update-downloaded', { version: '1.3.0' });
            assert.strictEqual(t.last().status, 'ready');
            assert.strictEqual(t.calls.quit, 1, 'quits (and installs on quit) once ready');
            assert.strictEqual(t.u.quitGuard(), false);
        }

        // Wait, then the download fails: exit anyway (nothing left to wait for)
        {
            const t = setup();
            let reject;
            t.au.nextDownload = new Promise((res, rej) => { reject = rej; });
            t.au.emit('update-available', { version: '1.3.0' }); await flush();
            t.u.quitGuard();
            t.invoke('update:quit-choice', 'wait');
            reject(new Error('net::ERR_CONNECTION_RESET'));
            await flush(); await flush();
            assert.strictEqual(t.last().status, 'error');
            assert.strictEqual(t.calls.quit, 1);
        }

        // Cancel (× / Escape): back to the app, the download goes on, the next quit asks again
        {
            const t = setup();
            t.au.emit('update-available', { version: '1.3.0' }); await flush();
            t.u.quitGuard();
            t.invoke('update:quit-choice', 'cancel');
            assert.strictEqual(t.last().quitPrompt, false);
            assert.strictEqual(t.calls.download[0].cancelled, false);
            assert.strictEqual(t.calls.quit, 0);
            assert.strictEqual(t.u.quitGuard(), true);
        }

        // ready: banner state; quitting is not held (installs on quit); Restart = silent install + relaunch
        {
            const t = setup();
            t.au.emit('update-available', { version: '1.3.0' }); await flush();
            t.au.emit('update-downloaded', { version: '1.3.0' });
            assert.strictEqual(t.last().status, 'ready');
            assert.strictEqual(t.u.quitGuard(), false);
            assert.strictEqual(t.invoke('update:restart'), true);
            assert.deepStrictEqual(t.calls.install, [[true, true]]);
            await t.u.check();
            assert.strictEqual(t.calls.check, 0, 'no new check once an update is ready');
        }

        // close to the tray + start again: installs a ready update; a visible window or no update just shows the window
        {
            const t = setup();
            assert.strictEqual(t.u.relaunchRequested(), false, 'nothing ready');
            t.au.emit('update-available', { version: '1.3.0' }); await flush();
            t.au.emit('update-downloaded', { version: '1.3.0' });
            assert.strictEqual(t.u.relaunchRequested(), false, 'window visible: just focus it');
            t.win.visible = false;
            assert.strictEqual(t.u.relaunchRequested(), true);
            assert.deepStrictEqual(t.calls.install, [[true, true]]);
        }

        // Restart before anything is ready does nothing; Windows shutdown bypasses the guard
        {
            const t = setup();
            assert.strictEqual(t.invoke('update:restart'), false);
            t.au.emit('update-available', { version: '1.3.0' }); await flush();
            t.u.bypassGuard();
            assert.strictEqual(t.u.quitGuard(), false);
        }

        // a failed check is an error state (no dialog, no banner) and is retried later
        {
            const t = setup();
            t.au.checkForUpdates = async () => { throw new Error('ERR_UPDATER_LATEST_VERSION_NOT_FOUND\nstack'); };
            await t.u.check();
            assert.strictEqual(t.last().status, 'error');
            assert.strictEqual(t.last().error, 'ERR_UPDATER_LATEST_VERSION_NOT_FOUND');
            assert.strictEqual(t.u.quitGuard(), false);
        }

        console.log('UPDATER OK');
        process.exit(0);
    } catch (e) {
        console.log('FAIL', e.stack || e.message);
        process.exit(1);
    }
})();
