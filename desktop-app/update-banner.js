// desktop-app/update-banner.js: the window side of updater-main.js (channels update:*).
// - "Update ready" banner at the top of the workspace (GitHub Desktop's): "An updated version of DravenGap is ready and will be
//   installed at the next launch. See what's new or restart DravenGap." with a dismiss ×. Dismissing only hides the banner:
//   the update still installs when DravenGap next quits.
// - "An update is installing" dialog when the user quits during the background download: progress, Wait (close once the
//   update is ready and install it) or Exit now (cancel the download). × / Escape: back to the app, the download goes on.
(function () {
    'use strict';
    const api = window.electronAPI && window.electronAPI.feature;
    if (!api) return;

    let state = null, dismissedFor = null, banner = null, overlay = null, restarting = false;

    const mb = n => (n / (1024 * 1024)).toFixed(n >= 100 * 1024 * 1024 ? 0 : 1) + ' MB';
    function el(tag, props, children) {
        const e = document.createElement(tag);
        Object.assign(e, props || {});
        for (const c of children || []) e.append(c);
        return e;
    }
    const ICON = '<svg class="ub-icon" viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M8 0a8 8 0 1 1 0 16A8 8 0 0 1 8 0Zm0 1.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13Zm.75 3.25v4.69l1.72-1.72a.75.75 0 1 1 1.06 1.06l-3 3a.75.75 0 0 1-1.06 0l-3-3a.75.75 0 1 1 1.06-1.06l1.72 1.72V4.75a.75.75 0 0 1 1.5 0Z"/></svg>';

    // ---- banner ----
    function renderBanner(s) {
        const show = s.status === 'ready' && dismissedFor !== s.version;
        if (!show) { if (banner) { banner.remove(); banner = null; } return; }
        if (banner && banner.dataset.version === String(s.version)) return;
        if (banner) banner.remove();
        const host = document.querySelector('.app-container');
        if (!host) return;

        const restart = el('button', { type: 'button', className: 'ub-link', textContent: s.releaseUrl ? 'restart DravenGap' : 'Restart DravenGap' });
        restart.addEventListener('click', () => {
            if (restarting) return;
            restarting = true;
            restart.disabled = true;
            restart.textContent = 'restarting…';
            api.invoke('update:restart').then(ok => { if (!ok) { restarting = false; restart.disabled = false; restart.textContent = 'restart DravenGap'; } })
                .catch(() => { restarting = false; restart.disabled = false; });
        });
        const text = el('span', { className: 'ub-text' }, ['An updated version of DravenGap is ready and will be installed at the next launch. ']);
        if (s.releaseUrl) {
            const notes = el('a', { className: 'ub-link', href: s.releaseUrl, target: '_blank', rel: 'noopener', textContent: 'See what’s new' });
            notes.title = 'DravenGap ' + s.version + ' release notes (GitHub)';
            text.append(notes, ' or ');
        }
        text.append(restart, '.');
        const close = el('button', { type: 'button', className: 'ub-close', textContent: '×', title: 'Hide (the update still installs when DravenGap next starts)' });
        close.setAttribute('aria-label', 'Dismiss update notice');
        close.addEventListener('click', () => { dismissedFor = s.version; renderBanner(state); });

        banner = el('div', { id: 'update-banner', className: 'update-banner' });
        banner.setAttribute('role', 'status');
        banner.dataset.version = String(s.version);
        banner.insertAdjacentHTML('afterbegin', ICON);
        banner.append(text, close);
        host.prepend(banner);
    }

    // ---- exit dialog ----
    let parts = null;
    function openDialog() {
        if (overlay) return;
        const close = el('button', { type: 'button', className: 'uq-close', textContent: '×', title: 'Keep using DravenGap' });
        close.setAttribute('aria-label', 'Keep using DravenGap');
        const fill = el('div');
        const left = el('span'), right = el('span');
        const msg = el('p');
        const waiting = el('span', { className: 'uq-waiting', textContent: 'DravenGap will close once the update is ready…' });
        const exitBtn = el('button', { type: 'button', textContent: 'Exit now' });
        exitBtn.title = 'Close DravenGap now and cancel the update (it starts again next time)';
        const waitBtn = el('button', { type: 'button', className: 'dg-btn-primary', textContent: 'Wait' });
        waitBtn.title = 'Close DravenGap and install the update as soon as it is ready';
        const card = el('div', { className: 'uq-card' }, [
            close,
            el('h2', { id: 'uq-title', textContent: 'An update is installing' }),
            msg,
            el('div', { className: 'uq-bar' }, [fill]),
            el('div', { className: 'uq-meta' }, [left, right]),
            el('div', { className: 'uq-actions' }, [waiting, exitBtn, waitBtn]),
        ]);
        overlay = el('div', { className: 'uq-overlay' }, [card]);
        overlay.setAttribute('role', 'alertdialog');
        overlay.setAttribute('aria-modal', 'true');
        overlay.setAttribute('aria-labelledby', 'uq-title');

        const choose = c => api.invoke('update:quit-choice', c).catch(() => {});
        close.addEventListener('click', () => choose('cancel'));
        exitBtn.addEventListener('click', () => { exitBtn.disabled = waitBtn.disabled = true; choose('exit'); });
        waitBtn.addEventListener('click', () => choose('wait'));
        overlay.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); choose('cancel'); } });
        overlay.addEventListener('mousedown', e => { if (e.target === overlay) e.preventDefault(); });   // no close on a stray click

        parts = { fill, left, right, msg, waiting, waitBtn, exitBtn };
        document.body.append(overlay);
        waitBtn.focus();
    }
    function closeDialog() { if (overlay) { overlay.remove(); overlay = null; parts = null; } }

    function renderDialog(s) {
        if (!s.quitPrompt) { closeDialog(); return; }
        openDialog();
        const v = s.version ? 'DravenGap ' + s.version : 'A new version of DravenGap';
        parts.msg.textContent = s.waitingToQuit
            ? v + ' is still downloading in the background. Exit now to close DravenGap at once; the update is then cancelled and starts again the next time you open it.'
            : v + ' is downloading in the background. Wait for it to finish and DravenGap closes and installs it, or exit now and the update is cancelled (it starts again the next time you open DravenGap).';
        const pct = Math.max(0, Math.min(100, Number(s.percent) || 0));
        parts.fill.style.width = pct.toFixed(1) + '%';
        parts.left.textContent = s.total > 0 ? mb(s.transferred) + ' of ' + mb(s.total) : 'Starting…';
        parts.right.textContent = Math.floor(pct) + '%' + (s.bytesPerSecond > 0 ? ' · ' + mb(s.bytesPerSecond) + '/s' : '');
        parts.waiting.style.display = s.waitingToQuit ? '' : 'none';
        parts.waitBtn.style.display = s.waitingToQuit ? 'none' : '';
        if (s.waitingToQuit && document.activeElement === parts.waitBtn) parts.exitBtn.focus();
    }

    function render(s) {
        if (!s || typeof s !== 'object') return;
        state = s;
        renderBanner(s);
        renderDialog(s);
    }

    api.on('update:state', render);
    const start = () => api.invoke('update:get-state').then(render).catch(() => {});
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
