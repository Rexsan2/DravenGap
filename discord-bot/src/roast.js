// Roast lines. Picked deterministically from the game id, so an edit of the same message keeps the same joke.
// Placeholders: {who} {champ} {val} {exp} {pct} {role} {opp}

export function hash(s) {
    let h = 2166136261;
    for (const c of String(s)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); }
    return h >>> 0;
}
export const pick = (list, seed) => list[hash(seed) % list.length];
export const fill = (t, v) => t.replace(/\{(\w+)\}/g, (_, k) => v[k] ?? '');

// the stat behind the joke, shown under it
export const FACT = {
    surv: '{val} deaths vs {exp} expected',
    dmg: 'Damage {pct}% below a typical {role} in this game',
    kp: 'Kill participation {val} vs {exp} expected',
    cs: '{val} CS vs {exp} expected',
    vis: 'Vision score {val} vs {exp} expected',
    gold: 'Gold {pct}% below a typical {role} in this game',
    obj: 'Objective damage {pct}% below a typical {role}',
    tank: 'Damage absorbed {pct}% below a typical {role}',
    kda: 'KDA {val} vs {exp} expected'
};

export const ROAST = {
    surv: [
        '{who} died {val} times on {champ}. The enemy team should split the gold with them.',
        '{val} deaths. {who} spent more time looking at the grey screen than at the map.',
        '{who} on {champ}: {val} deaths. Respawn timer was the most consistent part of the game.'
    ],
    dmg: [
        'Somewhere there is a cannon minion with more champion damage than {who} on {champ}.',
        '{who} played {champ} like a pacifist. A very committed pacifist.',
        '{who} dealt {val} damage. The enemy health bars did not notice.'
    ],
    kp: [
        '{who} was in the same game as the team, occasionally.',
        'Kill participation {val}. {who} was playing a different game on the same map.'
    ],
    cs: [
        '{val} CS on {champ}. The minions are filing a missing-person report for {who}.',
        '{who} let more minions walk past than a lollipop lady.'
    ],
    vis: [
        'Vision score {val}. For {who}, the map was a rumour.',
        '{who} bought wards as a fashion statement and never placed them.'
    ],
    gold: [
        '{who} played {champ} on a budget. A very tight budget.',
        'Gold {pct}% below everyone else. {who} was saving up for something.'
    ],
    obj: [
        '{who} saw the towers and decided they were decoration.',
        'Objective damage {pct}% below normal. {who} thinks dragons are a protected species.'
    ],
    tank: [
        '{who} picked {champ} to tank and then refused to stand in front.',
        'A frontliner who never touched the front line. Bold work from {who}.'
    ],
    kda: [
        '{who} on {champ}: KDA {val}. The enemy team sends its thanks.',
        '{who} went {val}. Somebody had to feed them, and {who} volunteered.'
    ]
};

export const MEH = [
    'Not bad enough to roast, not good enough to mention. Moving on.',
    'Perfectly average. The bot has nothing to say, and that is the insult.',
    'Played the game. That is the review.'
];

export const MVP = [
    '{pct} of team damage and {d} deaths. Fine. {who} can have this one.',
    '{who} carried. The rest of you were luggage.',
    'MVP on {champ}. {who} will not shut up about this, and today that is allowed.'
];

export const LOSS_MVP = [
    '{who} did their part. The team did not.',
    'Best score in a loss. {who} gets a participation trophy and our sympathy.'
];

export const TILT = [
    '{who}: {streak} losses in a row and {drop} below the season average. Advice: water, sleep, or ARAM.',
    '{who} has lost {streak} straight and the scores are sliding. Touch grass, then queue.'
];

export const BUILD = {
    ITEM: [
        '{built}. Bold. The win rate says {builtWr}.',
        '{who} looked at the build guide and chose violence instead.',
        'Nobody asked for {built}. Least of all the team.'
    ],
    RUNES: [
        '{built}. A creative choice, in the way a crayon drawing is creative.',
        '{who} took {built}. The rune page has been reported for griefing.'
    ],
    SPELLS: [
        '{built}. {who} has heard of Flash and decided against it.',
        'Summoner spells: {built}. The spells did not summon a win.'
    ]
};

export const CLEAN = [
    'Clean build, no flags. Suspicious.',
    'Built like they read a guide. The bot is disappointed.'
];

export const APPEAL = [
    'Appeal reviewed by the DravenGap tribunal. Denied.',
    'The tribunal has watched the replay. The ruling stands, and is now worse.',
    'Appeal rejected. The numbers do not care about your ping.',
    'Appeal received, laughed at, filed.'
];
