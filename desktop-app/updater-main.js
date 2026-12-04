// desktop-app/updater-main.js
// Automatic updates from GitHub Releases (electron-updater), with the GitHub Desktop flow:
//   start-up check -> silent background download -> a small banner "an updated version is ready" with "restart DravenGap"
//   -> installed on the next quit (silent NSIS install), or now with Restart (installs and starts the new version), or when
//   DravenGap is started again while it sits hidden in the tray (close + relaunch).
// Downloads are differential: electron-updater fetches the .blockmap of the installed and of the new installer and downloads
// only the changed blocks, against the copy of the installer that the NSIS setup keeps in %LOCALAPPDATA%\dravengap-updater.
// It falls back to the full installer by itself when there is no old installer or blockmap, or the patched file fails its
// sha512 check (a repair). Quitting while a download runs asks first: wait (DravenGap closes and installs once the download
// is done) or exit now (the download is cancelled; it starts again on the next launch).
// Renderer side: update-banner.js (channels update:*).
//
// The updater is off in a dev run (not packaged), in a personal build (it would replace the key-carrying build with the
// public one) and with DG_NO_UPDATER set.

const CHECK_DELAY_MS = 5000;              // after start-up, so the first paint and data loading go first
const RECHECK_MS = 4 * 60 * 60 * 1000;    // DravenGap lives in the tray for days: look again every 4 hours
const PROGRESS_EVERY_MS = 250;            // progress events to the window at most 4 times a second

function register({
    app, ipcMain, autoUpdater, CancellationToken, enabled, getMainWindow, showMain,
    releaseUrl = v => null, log = console, timers = { setTimeout, setInterval, clearTimeout }, now = Date.now,
    checkDelayMs = CHECK_DELAY_MS, recheckMs = RECHECK_MS,
}) {
    const state = {
        status: enabled ? 'idle' : 'disabled', // idle | checking | none | downloading | ready | error | disabled
        current: app.getVersion(),
        version: null, releaseUrl: null,
        percent: 0, transferred: 0, total: 0, bytesPerSecond: 0,
        quitPrompt: false,      // the "an update is installing" dialog is open
        waitingToQuit: false,   // "Wait" was chosen: quit as soon as the download is done
        error: null,
    };
    let token = null, exitConfirmed = false, bypass = false, lastProgressSent = 0, progressTimer = null;

    const snapshot = () => ({ ...state });
    function send() {
        const w = getMainWindow();
        if (w && !w.isDestroyed()) w.webContents.send('update:state', snapshot());
    }
    function set(patch) { Object.assign(state, patch); send(); }

    ipcMain.handle('update:get-state', () => snapshot());
    ipcMain.handle('update:restart', () => restart());
    ipcMain.handle('update:quit-choice', (e, choice) => quitChoice(choice));

    if (!enabled) {
        return { quitGuard: () => false, relaunchRequested: () => false, bypassGuard: () => {}, check: async () => {}, state: snapshot };
    }

    autoUpdater.autoDownload = false;          // downloadUpdate() is called here, with a token "Exit now" can cancel
    autoUpdater.autoInstallOnAppQuit = true;   // a downloaded update installs (silently) whenever the app quits
    autoUpdater.allowDowngrade = false;
    autoUpdater.allowPrerelease = false;
    autoUpdater.disableWebInstaller = true;
    autoUpdater.logger = {
        info: (...a) => log.info('[updater]', ...a), warn: (...a) => log.warn('[updater]', ...a),
        error: (...a) => log.error('[updater]', ...a), debug: () => {},
    };

    autoUpdater.on('update-available', info => {
        const version = info && info.version;
        token = new CancellationToken();
        set({ status: 'downloading', version, releaseUrl: releaseUrl(version), percent: 0, transferred: 0, total: 0, bytesPerSecond: 0, error: null });
        const t = token;
        Promise.resolve()
            .then(() => autoUpdater.downloadUpdate(t))
            .catch(err => {
                if (t.cancelled || exitConfirmed) return;   // "Exit now": not an error
                failed(err);
            });
    });
    autoUpdater.on('update-not-available', () => set({ status: 'none' }));
    autoUpdater.on('download-progress', p => {
        Object.assign(state, {
            percent: Math.max(0, Math.min(100, Number(p && p.percent) || 0)),
            transferred: Number(p && p.transferred) || 0,
            total: Number(p && p.total) || 0,
            bytesPerSecond: Number(p && p.bytesPerSecond) || 0,
        });
        const t = now(), wait = PROGRESS_EVERY_MS - (t - lastProgressSent);
        if (wait <= 0) { lastProgressSent = t; send(); }
        else if (!progressTimer) progressTimer = timers.setTimeout(() => { progressTimer = null; lastProgressSent = now(); send(); }, wait);
    });
    autoUpdater.on('update-downloaded', info => {
        if (progressTimer) { timers.clearTimeout(progressTimer); progressTimer = null; }
        token = null;
        set({ status: 'ready', version: (info && info.version) || state.version, percent: 100, quitPrompt: false });
        // "Wait" was chosen: the user wanted to exit; quitting now installs the update (autoInstallOnAppQuit)
        if (state.waitingToQuit) { exitConfirmed = true; app.quit(); }
    });
    autoUpdater.on('error', err => { if (!exitConfirmed && state.status !== 'ready') failed(err); });

    function failed(err) {
        if (exitConfirmed || state.status === 'ready') return;
        const message = String((err && err.message) || err || 'unknown error').split('\n')[0].slice(0, 300);
        log.warn('[updater] update failed:', message);
        token = null;
        const wasWaiting = state.waitingToQuit;
        set({ status: 'error', error: message, quitPrompt: false, waitingToQuit: false });
        if (wasWaiting) { exitConfirmed = true; app.quit(); }   // nothing left to wait for: exit as asked
    }

    async function check() {
        if (['checking', 'downloading', 'ready'].includes(state.status)) return;
        set({ status: 'checking', error: null });
        try { await autoUpdater.checkForUpdates(); }
        catch (err) { failed(err); }
    }

    // Called on every way out (tray Quit, the window's X when it does not go to the tray, app.quit()). true: the quit is
    // held and the window shows the "an update is installing" dialog.
    function quitGuard() {
        if (bypass || exitConfirmed || state.status !== 'downloading') return false;
        try { showMain(); } catch (e) { /* no window */ }
        set({ quitPrompt: true });
        return true;
    }

    function quitChoice(choice) {
        if (choice === 'exit') {
            exitConfirmed = true;
            if (token) { try { token.cancel(); } catch (e) { /* already done */ } }
            set({ quitPrompt: false, waitingToQuit: false });
            app.quit();
        } else if (choice === 'wait') {
            set({ waitingToQuit: true });
            if (state.status !== 'downloading') { exitConfirmed = true; app.quit(); }   // finished in the meantime
        } else {   // 'cancel': back to the app; the download goes on
            set({ quitPrompt: false, waitingToQuit: false });
        }
        return snapshot();
    }

    function restart() {
        if (state.status !== 'ready') return false;
        exitConfirmed = true;
        autoUpdater.quitAndInstall(true, true);   // silent install, then start the new version
        return true;
    }

    // first check a few seconds after start-up (electron-updater's requests need the app to be ready)
    if (typeof app.whenReady === 'function') app.whenReady().then(() => timers.setTimeout(check, checkDelayMs));
    else timers.setTimeout(check, checkDelayMs);
    timers.setInterval(() => { if (state.status === 'none' || state.status === 'error' || state.status === 'idle') check(); }, recheckMs);

    // "Close and relaunch" (GitHub Desktop): closing the window only hides DravenGap in the tray, so starting it again reaches
    // this running copy (second-instance). With an update ready and the window hidden, that start installs the update and
    // opens the new version instead of showing the old one. A visible window is just focused (no surprise restart).
    function relaunchRequested() {
        if (state.status !== 'ready') return false;
        const w = getMainWindow();
        if (w && !w.isDestroyed() && w.isVisible()) return false;
        return restart();
    }

    // bypassGuard: Windows shutdown / sign-out, never hold it up with a dialog
    return { quitGuard, relaunchRequested, bypassGuard: () => { bypass = true; }, check, state: snapshot };
}

module.exports = { register, CHECK_DELAY_MS, RECHECK_MS };
