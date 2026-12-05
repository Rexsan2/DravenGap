// Squad statistics from stored games. Pure functions, no I/O.
// A stored game: { id, t (ms), win, queue, players: [{ who, role, champ, score, k, d, a, vis }] }   (squad players only)

export const MAX_GAMES = 3000;
const DAY = 86400000;

export function addGame(games, g) {
    const out = games.filter(x => x.id !== g.id);
    out.push(g);
    out.sort((a, b) => a.t - b.t);
    return out.slice(-MAX_GAMES);
}

export function weekStart(now) {   // Monday 00:00 UTC
    const d = new Date(now); const dow = (d.getUTCDay() + 6) % 7;
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - dow * DAY;
}
export const seasonStart = (now) => Date.UTC(new Date(now).getUTCFullYear(), 0, 1);

const mean = (xs) => xs.length ? xs.reduce((t, x) => t + x, 0) / xs.length : 0;

// one entry per player: { who, games: [{ t, win, score, role, champ, k, d, a, vis, id }] } (oldest first)
export function byPlayer(games, from = 0) {
    const m = new Map();
    for (const g of games) if (g.t >= from) for (const p of g.players) {
        if (!m.has(p.who)) m.set(p.who, []);
        m.get(p.who).push({ ...p, t: g.t, win: g.win, id: g.id });
    }
    return [...m].map(([who, gs]) => ({ who, games: gs }));
}

const mainRole = (gs) => {
    const c = {}; for (const g of gs) c[g.role] = (c[g.role] || 0) + 1;
    return Object.entries(c).sort((a, b) => b[1] - a[1])[0]?.[0] || '';
};

export function leaderboard(games, from, minGames = 3) {
    const rows = byPlayer(games, from).filter(p => p.games.length >= minGames).map(p => ({
        who: p.who,
        avg: mean(p.games.map(g => g.score)),
        n: p.games.length,
        last5: p.games.slice(-5).map(g => g.win),
        deaths: mean(p.games.map(g => g.d || 0)),
        vis: mean(p.games.map(g => g.vis || 0)),
        role: mainRole(p.games)
    })).sort((a, b) => b.avg - a.avg);
    // titles: first and last are fixed, the rest come from what stands out
    const taken = new Set();
    const give = (r, t) => { if (r && !r.title && !taken.has(t)) { r.title = t; taken.add(t); } };
    if (rows.length) give(rows[0], 'The Carry');
    if (rows.length > 1 && rows[rows.length - 1].avg < 5) give(rows[rows.length - 1], 'Resident Gap');
    const most = (k) => rows.filter(r => !r.title).sort((a, b) => b[k] - a[k])[0];
    if (rows.length > 3) { give(most('deaths'), 'Grey Screen Enjoyer'); give(most('vis'), 'Ward Hoarder'); }
    for (const r of rows) if (!r.title) r.title = '';   // no role-based titles: the leaderboard does not state roles
    return rows;
}

export function byRole(games, from) {
    const out = {};
    for (const p of byPlayer(games, from)) for (const g of p.games) {
        const k = g.role + '|' + p.who;
        (out[k] ||= { role: g.role, who: p.who, s: [] }).s.push(g.score);
    }
    const roles = {};
    for (const v of Object.values(out)) if (v.s.length >= 2) (roles[v.role] ||= []).push({ who: v.who, avg: mean(v.s), n: v.s.length });
    for (const r of Object.values(roles)) r.sort((a, b) => b.avg - a.avg);
    return roles;
}

export function mostImproved(games, now) {
    const ws = weekStart(now), season = seasonStart(now);
    let best = null;
    for (const p of byPlayer(games, season)) {
        const wk = p.games.filter(g => g.t >= ws), before = p.games.filter(g => g.t < ws);
        if (wk.length < 3 || before.length < 5) continue;
        const d = mean(wk.map(g => g.score)) - mean(before.map(g => g.score));
        if (d > 0 && (!best || d > best.d)) best = { who: p.who, d };
    }
    return best;
}

export function bestGame(games, from) {
    let best = null;
    for (const g of games) if (g.t >= from) for (const p of g.players) if (!best || p.score > best.score) best = { ...p };
    return best;
}

export function duos(games, from, minGames = 5) {
    const pairs = new Map();
    for (const g of games) if (g.t >= from) {
        const ws = [...new Set(g.players.map(p => p.who))].sort();
        for (let i = 0; i < ws.length; i++) for (let j = i + 1; j < ws.length; j++) {
            const k = ws[i] + ' + ' + ws[j], v = pairs.get(k) || { pair: k, n: 0, w: 0 };
            v.n++; if (g.win) v.w++; pairs.set(k, v);
        }
    }
    return [...pairs.values()].filter(p => p.n >= minGames).map(p => ({ ...p, wr: p.w / p.n })).sort((a, b) => b.wr - a.wr);
}

export function awards(games, now) {
    const rows = byPlayer(games, weekStart(now));
    if (!rows.length) return null;
    const sum = (p, k) => p.games.reduce((t, g) => t + (g[k] || 0), 0);
    const eligible = rows.filter(p => p.games.length >= 3);
    const carry = eligible.map(p => ({ who: p.who, v: mean(p.games.map(g => g.score)) })).sort((a, b) => b.v - a.v)[0];
    const deaths = rows.map(p => ({ who: p.who, v: sum(p, 'd') })).sort((a, b) => b.v - a.v)[0];
    const wards = rows.map(p => ({ who: p.who, v: sum(p, 'vis') })).sort((a, b) => b.v - a.v)[0];
    return { carry, deaths, wards };
}

// 3+ losses in a row and the last three are well under the player's season average
export function tilt(games, who, now) {
    const p = byPlayer(games, seasonStart(now)).find(x => x.who === who);
    if (!p || p.games.length < 8) return null;
    let streak = 0;
    for (let i = p.games.length - 1; i >= 0 && !p.games[i].win; i--) streak++;
    if (streak < 3) return null;
    const last = mean(p.games.slice(-3).map(g => g.score)), all = mean(p.games.map(g => g.score));
    return all - last >= 1.5 ? { streak, drop: all - last } : null;
}
