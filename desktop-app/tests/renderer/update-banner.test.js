// "Update ready" banner and the exit-while-updating dialog (update-banner.js + update-banner.css), driven by update:state
// pushes as updater-main.js sends them: nothing while checking or downloading; the banner at the top of the workspace when
// ready (text, release-notes link, restart -> update:restart, × hides it); the dialog with progress when a quit is held,
// Wait -> update:quit-choice 'wait' (then "will close once ready", no Wait button), Exit now -> 'exit', Escape -> 'cancel'.
const H = require('../lib/renderer-harness');
const R = H.results();

const base = { current: '1.2.0', version: '1.3.0', releaseUrl: 'https://github.com/Rexsan2/DravenGap/releases/tag/v1.3.0',
    percent: 0, transferred: 0, total: 0, bytesPerSecond: 0, quitPrompt: false, waitingToQuit: false, error: null };

(async () => {
    try {
        const choices = [];
        let restarts = 0;
        const h = await H.boot({ size: [1280, 800], ipc: {
            'update:get-state': () => ({ ...base, status: 'idle', version: null, releaseUrl: null }),
            'update:restart': () => { restarts++; return true; },
            'update:quit-choice': (e, c) => { choices.push(c); return {}; },
        } });
        await h.sleep(500);
        const has = sel => h.ev(`!!document.querySelector(${JSON.stringify(sel)})`);

        h.send('update:state', { ...base, status: 'downloading', percent: 30, transferred: 3 * 1048576, total: 10 * 1048576 });
        await h.sleep(200);
        R.ok('downloading in the background: no banner, no dialog', !(await has('#update-banner')) && !(await has('.uq-overlay')));

        // quit held while downloading: the dialog with progress
        h.send('update:state', { ...base, status: 'downloading', percent: 42.4, transferred: 4.2 * 1048576, total: 10 * 1048576, bytesPerSecond: 1.5 * 1048576, quitPrompt: true });
        await h.waitFor(`document.querySelector('.uq-overlay')`, 3000);
        const dlg = await h.ev(`(() => { const o = document.querySelector('.uq-overlay'); return { title: o.querySelector('h2').textContent, text: o.querySelector('p').textContent,
            bar: o.querySelector('.uq-bar > div').style.width, meta: o.querySelector('.uq-meta').textContent, buttons: [...o.querySelectorAll('.uq-actions button')].filter(b => b.offsetParent).map(b => b.textContent),
            focus: document.activeElement && document.activeElement.textContent, z: +getComputedStyle(o).zIndex }; })()`);
        R.ok('dialog: title, version, progress bar, MB and speed, Exit now + Wait (focused)', dlg.title === 'An update is installing' && /DravenGap 1\.3\.0 is downloading/.test(dlg.text)
            && parseFloat(dlg.bar) === 42.4 && /4\.2 MB of 10\.0 MB/.test(dlg.meta) && /42% · 1\.5 MB\/s/.test(dlg.meta) && JSON.stringify(dlg.buttons) === '["Exit now","Wait"]' && dlg.focus === 'Wait' && dlg.z >= 4000, dlg);

        await h.ev(`[...document.querySelectorAll('.uq-actions button')].find(b => b.textContent === 'Wait').click(); 1`);
        await h.sleep(200);
        R.ok('Wait sends quit-choice "wait"', choices[choices.length - 1] === 'wait', choices);
        h.send('update:state', { ...base, status: 'downloading', percent: 60, transferred: 6 * 1048576, total: 10 * 1048576, quitPrompt: true, waitingToQuit: true });
        await h.sleep(200);
        const waiting = await h.ev(`(() => { const o = document.querySelector('.uq-overlay'); return { waiting: getComputedStyle(o.querySelector('.uq-waiting')).display !== 'none',
            buttons: [...o.querySelectorAll('.uq-actions button')].filter(b => b.offsetParent).map(b => b.textContent), bar: o.querySelector('.uq-bar > div').style.width }; })()`);
        R.ok('waiting: "will close once ready", only Exit now left, progress moves', waiting.waiting && JSON.stringify(waiting.buttons) === '["Exit now"]' && parseFloat(waiting.bar) === 60, waiting);

        await h.ev(`document.querySelector('.uq-overlay').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); 1`);
        await h.sleep(200);
        R.ok('Escape sends quit-choice "cancel"', choices[choices.length - 1] === 'cancel', choices);
        await h.ev(`[...document.querySelectorAll('.uq-actions button')].find(b => b.textContent === 'Exit now').click(); 1`);
        await h.sleep(200);
        R.ok('Exit now sends quit-choice "exit"', choices[choices.length - 1] === 'exit', choices);
        h.send('update:state', { ...base, status: 'downloading', percent: 60, quitPrompt: false });
        await h.sleep(200);
        R.ok('dialog closes when the prompt ends', !(await has('.uq-overlay')));

        // ready: the banner
        h.send('update:state', { ...base, status: 'ready', percent: 100 });
        await h.waitFor(`document.getElementById('update-banner')`, 3000);
        // (a hidden test window does not play animations: finish the slide-in before measuring)
        await h.ev(`document.getElementById('update-banner').getAnimations().forEach(a => a.finish()); 1`);
        const b = await h.ev(`(() => { const b = document.getElementById('update-banner'), host = document.querySelector('.app-container'), r = b.getBoundingClientRect(), hr = host.getBoundingClientRect();
            const a = b.querySelector('a.ub-link'); return { text: b.textContent.replace(/\\s+/g, ' ').trim(), first: host.firstElementChild === b, href: a && a.href, target: a && a.target,
            top: Math.round(r.top), left: Math.round(r.left - hr.left), right: Math.round(hr.right - r.right), h: Math.round(r.height), docScroll: document.documentElement.scrollHeight <= innerHeight + 1 }; })()`);
        R.ok('banner: GitHub Desktop text, first in the workspace, edge to edge, slim, no page scroll',
            /^An updated version of DravenGap is ready and will be installed at the next launch\. See what’s new or restart DravenGap\.×?$/.test(b.text)
            && b.first && b.top === 0 && b.left === 0 && b.right === 0 && b.h > 20 && b.h < 48 && b.docScroll, b);
        R.ok('See what\'s new opens the release page externally (https, _blank)', b.href === base.releaseUrl && b.target === '_blank', b);

        await h.ev(`document.querySelector('#update-banner button.ub-link').click(); 1`);
        await h.sleep(200);
        R.ok('restart DravenGap -> update:restart', restarts === 1, { restarts, label: await h.ev(`document.querySelector('#update-banner button.ub-link').textContent`) });

        await h.ev(`document.querySelector('#update-banner .ub-close').click(); 1`);
        await h.sleep(100);
        R.ok('× hides the banner', !(await has('#update-banner')));
        h.send('update:state', { ...base, status: 'ready', percent: 100 });
        await h.sleep(200);
        R.ok('...and it stays hidden for that version', !(await has('#update-banner')));
        h.send('update:state', { ...base, status: 'ready', version: '1.3.1', releaseUrl: null, percent: 100 });
        await h.waitFor(`document.getElementById('update-banner')`, 3000);
        R.ok('a newer version shows it again (no notes link: "Restart DravenGap")', /installed at the next launch\. Restart DravenGap\./.test(await h.ev(`document.getElementById('update-banner').textContent`)));

        R.ok('no uncaught errors', !h.logs.some(l => /Uncaught|TypeError|ReferenceError/.test(l)), h.logs.filter(l => /Error/.test(l)).slice(-5));
    } catch (e) { R.ok('exception', false, e.stack); }
    R.finish();
})();
