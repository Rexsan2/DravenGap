// profile:duo (who is in your lobby, their lane in champion select) and profile:duo-history (your games together, from cache).
const assert = require('assert');
const { APP, scratch } = require('../lib/common');
const { start } = require('../lib/riot-stub');

(async () => {
    const S = await start(); const dir = scratch('pduo');
    const handlers = {};
    let lobby = { gameConfig: { queueId: 420 }, members: [
        { puuid: 'lcu-me', summonerId: 1, gameName: 'TestOwner', gameTag: 'META', firstPositionPreference: 'MIDDLE', secondPositionPreference: 'UNSELECTED' },
        { puuid: 'lcu-alpha', summonerId: 2, gameName: 'Alpha', gameTag: 'EUW', firstPositionPreference: 'JUNGLE', secondPositionPreference: 'TOP' }] };
    let cs = { localPlayerCellId: 0, myTeam: [{ cellId: 0, puuid: 'lcu-me', summonerId: 1, assignedPosition: 'middle', championId: 0 }, { cellId: 1, summonerId: 2, assignedPosition: 'jungle', championId: 64 }] };
    const lcuRequest = async p => {
        if (p === '/lol-summoner/v1/current-summoner') return { gameName: 'TestOwner', tagLine: 'META', puuid: 'lcu-me', profileIconId: 1, summonerLevel: 30 };
        if (p === '/riotclient/get_region_locale') return { region: 'EUW' };
        if (p === '/lol-lobby/v2/lobby') return lobby;
        if (p === '/lol-champ-select/v1/session') return cs;
        return null;
    };
    const rh = require(APP + 'riot-history');
    require(APP + 'profile-main').register({ ipcMain: { handle: (c, f) => handlers[c] = f }, userDataPath: dir, getRiotApiKey: () => 'ok', getLeagueCredentials: async () => ({ port: 1, password: 'x' }), lcuRequest,
        sendToWindow: () => {}, riotBaseUrl: () => 'http://127.0.0.1:' + S.port, noPoll: true, limiter: new rh.RateLimiter(), queuesUrl: 'http://127.0.0.1:1/x' });
    const call = (n, a) => handlers['profile:' + n]({}, a);

    let r = await call('duo');
    assert(r.ok && r.lcu && r.inLobby && r.partners.length === 1, JSON.stringify(r));
    assert.deepStrictEqual(r.partners[0], { gameName: 'Alpha', tagLine: 'EUW', positions: ['JUNGLE', 'TOP'], assigned: 'JUNGLE', championId: 64 });
    assert.deepStrictEqual([r.me.positions, r.me.assigned], [['MIDDLE'], 'MIDDLE']);
    lobby = { members: [lobby.members[0]] }; cs = null;
    r = await call('duo'); assert(r.ok && r.partners.length === 0 && r.me.assigned === null, 'solo: no partner');
    console.log('duo detection ok');

    // history: the stub's owner always has Alpha (k=1) on the same team and Foxtrot (k=6) on the other
    const me = { gameName: 'TestOwner', tagLine: 'META', platform: 'EUW1' };
    const puuid = (await call('lookup', me)).profile.puuid;
    for (const s of [0, 20, 40]) await call('matches', { puuid, platform: 'EUW1', group: 'all', start: s });
    r = await call('duo-history', { owner: me, partner: { gameName: 'alpha', tagLine: 'euw' } });
    assert(r.ok && r.games === 45 && r.w === 30 && r.scanned === 45, JSON.stringify(r).slice(0, 200));
    assert.deepStrictEqual(r.lanes, [{ myPos: 'TOP', theirPos: 'JUNGLE', games: 45, w: 30 }]);
    assert(r.pairs.length === 20 && r.pairs[0].games === 2 && r.pairs.every(p => p.myPos === 'TOP'), 'champion pairs, most played first (capped at 20)');
    assert(Object.values(r.partnerChamps.JUNGLE).reduce((a, b) => a + b, 0) === 45, 'partner champions per lane');
    r = await call('duo-history', { owner: { puuid }, partner: { gameName: 'Foxtrot', tagLine: 'EUW' } }); assert(r.ok && r.games === 0, 'enemy team does not count');
    r = await call('duo-history', { owner: { puuid }, partner: { gameName: '' } }); assert(!r.ok && r.code === 'BAD_INPUT');
    // Time Period filter (Premades): only games of those patches; bad labels are ignored (= every game)
    r = await call('duo-history', { owner: { puuid }, partner: { gameName: 'alpha', tagLine: 'euw' }, patches: ['99.99'] }); assert(r.ok && r.games === 0, 'no games in another patch');
    r = await call('duo-history', { owner: { puuid }, partner: { gameName: 'alpha', tagLine: 'euw' }, patches: ['x'] }); assert(r.ok && r.games === 45, 'a bad label is no filter');
    r = await call('played', { puuid, platform: 'EUW1', group: 'all', patches: ['99.99'] }); assert(r.ok && r.list.length === 0 && r.scanned === 0, 'played: nothing in another patch');
    r = await call('played', { puuid, platform: 'EUW1', group: 'all' }); assert(r.ok && r.list.some(x => x.name === 'Alpha') && r.scanned === 45, 'played: every game without a filter');
    // Last N days (Premades): `since` keeps games that ended on or after it and ignores `patches`
    const far = Date.now() + 10 * 864e5;
    r = await call('duo-history', { owner: { puuid }, partner: { gameName: 'alpha', tagLine: 'euw' }, since: 1 }); assert(r.ok && r.games === 45, 'since in the past keeps every game');
    r = await call('duo-history', { owner: { puuid }, partner: { gameName: 'alpha', tagLine: 'euw' }, since: far }); assert(r.ok && r.games === 0, 'since in the future keeps none');
    r = await call('duo-history', { owner: { puuid }, partner: { gameName: 'alpha', tagLine: 'euw' }, since: 1, patches: ['99.99'] }); assert(r.ok && r.games === 45, 'since wins over patches');
    r = await call('played', { puuid, platform: 'EUW1', group: 'all', since: far }); assert(r.ok && r.scanned === 0, 'played: since in the future');
    r = await call('played', { puuid, platform: 'EUW1', group: 'all', since: 1, patches: ['99.99'] }); assert(r.ok && r.scanned === 45, 'played: since wins over patches (memo keyed by since)');
    r = await call('group-history', { owner: { puuid }, partners: [{ gameName: 'alpha', tagLine: 'euw' }], since: far }); assert(r.ok && r.games === 0, 'group-history: since in the future');
    console.log('duo history ok');
    // several premades at once: games with ALL of them on your team (Foxtrot is always on the other team)
    r = await call('group-history', { owner: { puuid }, partners: [{ gameName: 'alpha', tagLine: 'euw' }] });
    assert(r.ok && r.games === 45 && r.w === 30 && r.combos[0].champs.length === 2 && r.combos.reduce((t, c) => t + c.games, 0) === 45, JSON.stringify(r).slice(0, 300));
    assert.deepStrictEqual(r.lineups, [{ pos: ['TOP', 'JUNGLE'], games: 45, w: 30 }]);
    r = await call('group-history', { owner: { puuid }, partners: [{ gameName: 'Alpha', tagLine: 'EUW' }, { gameName: 'Foxtrot', tagLine: 'EUW' }] });
    assert(r.ok && r.games === 0 && r.scanned === 45, 'every partner must be on your team');
    r = await call('group-history', { owner: { puuid }, partners: [{ gameName: 'alpha', tagLine: 'euw' }], patches: ['99.99'] }); assert(r.ok && r.games === 0, 'Time Period filter');
    r = await call('group-history', { owner: { puuid }, partners: [] }); assert(!r.ok && r.code === 'BAD_INPUT', 'no partners');
    console.log('group history ok');
    S.srv.close(); console.log('ALL OK'); process.exit(0);
})().catch(e => { console.error('FAIL', e); process.exit(1); });
