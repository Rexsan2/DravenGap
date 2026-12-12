// The bot's messages, in Discord's component layout (a coloured panel of text blocks, champion thumbnails, an image, buttons).
// Champion icons are the bot's own emojis (champs.js): h.e(name) inline, h.url(name) as a thumbnail.
// The app draws the pictures: the draft's team strip (game.png; a full draft adds analysis1.png, analysis2.png) and the
// Build Check card (builds.png).
import * as R from './roast.js';
import * as S from './stats.js';

export const V2 = 1 << 15;   // IS_COMPONENTS_V2
export const COLOR = { blue: 0x4fa3ff, orange: 0xf0883e, purple: 0xb48cff, grey: 0x4e5058 };
const ROLE_NAME = { TOP: 'Top', JUNGLE: 'Jungle', MIDDLE: 'Mid', BOTTOM: 'Bot', SUPPORT: 'Support', UTILITY: 'Support' };
const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
const esc = (s) => String(s ?? '').replace(/([*_`~|>\\#<])/g, '\\$1');
const pct = (x) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)}%`;
const bar = (score, n = 10) => { const f = Math.max(0, Math.min(n, Math.round(score))); return '▰'.repeat(f) + '▱'.repeat(n - f); };
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

const text = (s) => ({ type: 10, content: clip(s, 3900) });
const sep = (divider = true) => ({ type: 14, divider, spacing: 1 });
const gallery = (file) => ({ type: 12, items: [{ media: { url: 'attachment://' + file } }] });
const section = (s, thumb) => (thumb ? { type: 9, components: [text(s)], accessory: { type: 11, media: { url: thumb } } } : text(s));
const button = (id, label, on = false) => ({ type: 2, style: on ? 1 : 2, custom_id: id, label });
const row = (...b) => ({ type: 1, components: b });
const panel = (accent, parts, after = []) => ({ flags: V2, components: [{ type: 17, accent_color: accent, components: parts.filter(Boolean) }, ...after] });

// ------------------------------------------------------------------ idle / dodge
export function idle(kind) {
    const t = {
        game: '### Waiting for champion select\nThis message shows the live draft in champion select, and the post-match report after the game.',
        builds: '### Build Check\nItem and rune choices from the last game show up here.',
        board: '### Squad Leaderboard\nNo games yet: it fills in after your first game with the squad.'
    }[kind];
    return panel(COLOR.grey, [text(t)]);
}
export const draftEnded = () => panel(COLOR.grey, [text('### Champion select ended\nSomebody dodged. The draft starts again with the next champion select.')]);

// ------------------------------------------------------------------ live draft
export function draftLine(ev) {
    const ends = ev.endsAt ? ` · ends <t:${Math.floor(ev.endsAt / 1000)}:R>` : '';
    if (ev.acting) return `**${esc(ev.acting.who)} is ${ev.acting.type === 'ban' ? 'banning' : 'picking'}**${ends}`;
    return `**${esc(ev.phase || 'Champion select')}**${ends}`;
}

// extra: how many Draft Analysis pictures follow the strip (analysis1.png ...), each in its own gallery so it is shown full width
export function draft(ev, h, hasImage, extra = 0) {
    const who = r => (ev.ally.find(a => a.role === r) || {}).who || '';
    const roles = Object.keys(ev.open || {}).filter(r => (ev.open[r] || []).length);
    const picks = roles.map(r => {
        const list = ev.open[r];
        // pools: lanes whose picks are only that teammate's champions (the app's Teammates' pools)
        const head = `**${ROLE_NAME[r]}**${who(r) ? ' · ' + esc(who(r)) : ''}${r === ev.myRole ? ' · *you*' : ''}${ev.pools && ev.pools[r] ? ' · *their champions*' : ''}`;
        const line = list.map(p => `${h.e(p.champ)} **${esc(p.champ)}** \`${pct(p.d)}\``).join('  ');
        return `${head}\n${line}`;
    }).join('\n');
    const bans = (ev.bans || []).map(b => `${h.e(b.champ)} **${esc(b.champ)}** · ${esc(b.why)}`).join('\n');
    const teams = hasImage ? null : text(`**You** ${ev.ally.map(a => a.champ ? h.e(a.champ) || esc(a.champ) : '▫️').join(' ')}\n**Them** ${ev.enemy.map(a => a.champ ? h.e(a.champ) || esc(a.champ) : '▫️').join(' ')}`);
    return panel(COLOR.blue, [
        text(`### Champ Select · ${esc(ev.queue)}\n${draftLine(ev)}\n-# ${esc(ev.me)} (${ROLE_NAME[ev.myRole] || ''})${ev.squad && ev.squad.length ? ' with ' + ev.squad.map(esc).join(', ') : ''} · ${esc(ev.phase)}`),
        hasImage ? gallery('game.png') : teams,
        ...Array.from({ length: extra }, (_, i) => gallery(`analysis${i + 1}.png`)),
        roles.length && sep(), roles.length && text(picks),
        bans && sep(), bans && text(`**Ban next**\n${bans}`),
        text(`-# Win rate vs the role average · ${esc(ev.data || '')}`)
    ]);
}

// ------------------------------------------------------------------ post-match
function roastFor(p, seed) {
    if (!p.weak) return null;
    const v = { who: p.who, champ: p.champ, role: ROLE_NAME[p.role] || 'player', val: p.weak.val, exp: p.weak.exp, pct: p.weak.pct };
    return { line: R.fill(R.pick(R.ROAST[p.weak.key] || R.ROAST.kda, seed + p.who), v), fact: R.fill(R.FACT[p.weak.key] || '', v) };
}

// [{ kind: 'mvp'|'roast'|'meh'|'solid'|'tilt', who, champ, score, badge, line, fact }] (squad players, worst first; tilt last)
export function report(ev, games, now) {
    const seed = ev.gameId;
    const squad = ev.players.filter(p => p.squad && p.score != null).sort((a, b) => a.score - b.score);
    const out = [];
    const best = squad[squad.length - 1];
    for (const p of squad) {
        const base = { who: p.who, champ: p.champ, score: p.score, badge: p.badge };
        if (p === best && (p.badge === 'MVP' || p.badge === 'ACE' || p.score >= 7.5)) {
            const v = { who: p.who, champ: p.champ, pct: Math.round((p.dmgShare || 0) * 100) + '%', d: p.d };
            out.push({ ...base, kind: 'mvp', line: R.fill(R.pick(ev.win ? R.MVP : R.LOSS_MVP, seed + p.who), v) });
        } else if (p.score < 4.5) {
            const r = roastFor(p, seed);
            out.push({ ...base, kind: 'roast', line: r ? r.line : `${p.who} had a game. The bot will not elaborate.`, fact: r ? r.fact : '' });
        } else if (p.score < 7) out.push({ ...base, kind: 'meh', line: R.pick(R.MEH, seed + p.who) });
        else out.push({ ...base, kind: 'solid', line: 'Solid. No notes.' });
    }
    for (const p of ev.mode === 'mayhem' ? [] : squad) {   // tilt: Summoner's Rift history only
        const t = S.tilt(games, p.who, now);
        if (t) out.push({ kind: 'tilt', who: p.who, line: R.fill(R.pick(R.TILT, seed + p.who), { who: p.who, streak: t.streak, drop: t.drop.toFixed(1) }) });
    }
    return out;
}

export function postMatch(ev, games, now, h) {
    const rows = ev.players.slice().sort((a, b) => (b.score ?? -1) - (a.score ?? -1)).map(p => {
        const name = p.squad ? `**${esc(p.who)}**` : esc(p.who);
        const badge = p.badge === 'MVP' || p.badge === 'ACE' ? ` · **${p.badge}**` : '';
        return `${h.e(p.champ) || '▫️'} \`${p.score == null ? ' – ' : p.score.toFixed(1).padStart(4)}\` ${bar(p.score ?? 0)}  ${name} · ${p.k}/${p.d}/${p.a}${badge}`;
    }).join('\n');
    const label = { mvp: r => (r.badge === 'ACE' ? 'ACE' : 'MVP'), roast: () => 'Gap', meh: () => '', solid: () => '' };
    const lines = report(ev, games, now).map(r => r.kind === 'tilt'
        ? text(`**Tilt Watch**\n${esc(r.line)}`)
        : section(`**${esc(r.who)}** · ${esc(r.champ)} · \`${r.score.toFixed(1)}\`${label[r.kind](r) ? ` · **${label[r.kind](r)}**` : ''}\n${esc(r.line)}${r.fact ? `\n-# ${esc(r.fact)}` : ''}`, h.url(r.champ)));
    return panel(ev.win ? COLOR.blue : COLOR.orange, [
        text(`### ${ev.win ? 'Victory' : 'Defeat'} · ${mmss(ev.dur)} · ${esc(ev.queue)}\n-# vs ${(ev.enemies || []).map(n => h.e(n) || esc(n)).join(' ')}`),
        text(rows),
        lines.length && sep(), lines.length && text('**The Gap Report**'), ...lines,
        sep(false),
        row(button('pm:breakdown', 'Full breakdown'), button('pm:appeal', 'Appeal ruling')),
        text(ev.mode === 'mayhem' ? '-# DD Score 0 to 10 · compared with the whole lobby (no roles in ARAM) · does not count for the leaderboard'
            : '-# DD Score 0 to 10 · compared with the same position in this game')
    ]);
}

// build check: the app draws the card from these notes
export function buildNotes(ev) {
    const seed = ev.gameId;
    const flags = [];
    for (const b of ev.builds || []) for (const f of b.flags) {
        const v = { who: b.who, built: f.built, builtWr: `${f.builtWpa >= 0 ? '+' : ''}${f.builtWpa} WPA` };
        flags.push({ who: b.who, kind: f.kind, line: R.fill(R.pick(R.BUILD[f.kind] || R.BUILD.ITEM, seed + b.who + f.kind), v) });
    }
    const clean = (ev.builds || []).filter(b => !b.flags.length).map(b => b.who);
    const checked = new Set((ev.builds || []).map(b => b.who));
    return { flags, clean, cleanLine: R.pick(R.CLEAN, seed), unchecked: ev.players.filter(p => p.squad && !checked.has(p.who)).map(p => p.who) };
}
export const builds = () => panel(COLOR.orange, [gallery('builds.png')]);

export function breakdown(ev) {
    const lines = ev.players.filter(p => p.squad).map(p => {
        const w = p.weak ? R.fill(R.FACT[p.weak.key] || '', { val: p.weak.val, exp: p.weak.exp, pct: p.weak.pct, role: ROLE_NAME[p.role] || 'player' }) : 'nothing below a typical player';
        return `**${esc(p.who)}** (${esc(p.champ)}${ROLE_NAME[p.role] ? ', ' + ROLE_NAME[p.role] : ''}) · ${p.score?.toFixed(1) ?? '–'} · ${p.k}/${p.d}/${p.a} · ${Math.round((p.dmgShare || 0) * 100)}% of team damage\nWeakest: ${w}`;
    });
    return { content: clip(lines.join('\n\n') || 'No squad players in this game.', 2000), flags: 64 };
}

// ------------------------------------------------------------------ leaderboard
const boardButtons = (view) => row(button('lb:week', 'This week', view === 'week'), button('lb:season', 'Season', view === 'season'));
const ordinal = n => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');

// 1st, 2nd, 3rd... by average DD Score; no roles anywhere (a title only when something stands out)
export function board(games, view, now, h) {
    if (view !== 'week') view = 'season';
    const from = view === 'week' ? S.weekStart(now) : S.seasonStart(now);
    const top = new Map();
    for (const g of games) if (g.t >= from) for (const p of g.players) { const m = top.get(p.who) || new Map(); m.set(p.champ, (m.get(p.champ) || 0) + 1); top.set(p.who, m); }
    const main = who => { const m = top.get(who); return m ? [...m].sort((a, b) => b[1] - a[1])[0][0] : null; };
    const min = view === 'week' ? 2 : 10;
    const rows = S.leaderboard(games, from, min).slice(0, 10);
    // fixed-width pieces first (place, icon, score), the name last, details on a small second line: every row lines up
    const parts = [text(rows.length
        ? rows.map((r, i) => `\`${ordinal(i + 1).padEnd(4)}\` ${h.e(main(r.who)) || '▫️'} \`${r.avg.toFixed(1).padStart(4)}\`  **${esc(r.who)}**\n-# ${r.n} games · last 5 ${r.last5.map(w => (w ? '🟦' : '🟧')).join('')}${r.title ? ` · ${r.title}` : ''}`).join('\n')
        : `No one has ${min}+ games ${view === 'week' ? 'this week' : 'this season'} yet.`)];
    const imp = S.mostImproved(games, now), best = S.bestGame(games, from), aw = S.awards(games, now);
    const stats = [
        imp && `**Most improved** ${esc(imp.who)} +${imp.d.toFixed(1)}`,
        best && `**Best game** ${esc(best.who)} \`${best.score.toFixed(1)}\` on ${h.e(best.champ)} ${esc(best.champ)}`,
        aw && aw.carry && `**Carry of the week** ${esc(aw.carry.who)} \`${aw.carry.v.toFixed(1)}\``,
        aw && aw.deaths && aw.deaths.v > 0 && `**Most deaths this week** ${esc(aw.deaths.who)} (${aw.deaths.v})`
    ].filter(Boolean);
    if (stats.length) parts.push(sep(), text(stats.join('\n')));
    const d = S.duos(games, from, view === 'week' ? 2 : 5).slice(0, 4);
    if (d.length) parts.push(sep(), text('**Duo chemistry**\n' + d.map(x => `\`${String(Math.round(x.wr * 100)).padStart(2)}%\` ${esc(x.pair)} · ${x.n} games`).join('\n')));
    parts.push(text('-# Average DD Score in games played with the squad · 🟦 win 🟧 loss'));
    return panel(COLOR.purple, [text(`### Squad Leaderboard · ${view === 'week' ? 'This week' : 'Season'}`), ...parts, boardButtons(view)]);
}
