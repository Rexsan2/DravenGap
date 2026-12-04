"""Python mirror of the DraftDiff statistical model in desktop-app/index.html (Core Logic block).

KEEP IN SYNC with the JS (state of 2026-11-06, maths-audit fixes). Mirrored JS functions (see README for the table):
  deltaNoiseFactor / deltaSamplingVariance, priorVarianceStats (estimatePriorVariance, estimatePriorVarianceByClass),
  tauThinClasses / applyTauFloor, classifyRelationship, normalCdf, comboGames, shrinkBaseWinRates (two-group prior,
  roleMeans), referenceComplement, estimateDeviationVariance, referencePriorFor, buildReferencePrior, pairEffect /
  pairPrior, the posterior loop of getRecommendations (measured variance x design effect + prior variance of pairs
  without data), computeExpectedWr (ref_wr, p_above_avg), getDraftVerdict (logit, strength centred on the role means,
  interaction variance over distinct pairs with the covariance of the two views), and the raw delta sums of getAnalysis.
Not mirrored: the blind-pick expected lane effect (never applies to finished drafts), P(best), the personal "For you".

Pure standard library.
"""
import json
import math
import os
import urllib.request

ROLES = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'SUPPORT']
R2_PUBLIC_URL = 'https://pub-1efd88d862814361909e5510d7af1c1a.r2.dev'

# --- constants copied from index.html ---
PP_DEFAULT_TAU = 0.02
PP_MIN_TAU = 0.005
PP_MAX_TAU = 0.05
PP_MIN_CLASS_ENTRIES = 200
PP_REL_CLASSES = ['lane', 'jungle', 'duo', 'enemy', 'ally']
PP_DELTA_CORRELATION = 0.1
BASE_WR_DEFAULT_TAU = 0.015
BASE_WR_MIN_TAU = 0.005
BASE_WR_MAX_TAU = 0.05
BASE_WR_OFFROLE_FREQ = 0.10      # off-role combos (Role Freq < 10%) get their own base-WR prior (D8)
EXPWR_CLAMP = 0.001
# delta2's true noise is ~0.90 x wr(1-wr)/n for lane pairs and ~0.97 x for the rest (D9, measured on real data)
DELTA_NOISE_FACTOR = {'lane': 0.90, 'jungle': 0.97, 'enemy': 0.97, 'duo': 0.97, 'ally': 0.97}
DELTA_NOISE_FACTOR_DEFAULT = 0.95
# tau floor for thin datasets (D9)
TAU_THIN_GAMES = 1e6
TAU_THIN_NOISE_SHARE = 0.8
TAU_FLOOR_PTS = {'lane': 2.11 * 0.9, 'jungle': 1.13 * 0.9, 'enemy': 1.13 * 0.9, 'duo': 1.63 * 0.9, 'ally': 0.74 * 0.9}
# noise correlation of the two views of one pair (enemy: after flipping the sign of the other view) (D5)
PAIR_VIEW_CORR = {'ally': 0.87, 'enemy': 0.54}
# reference prior (rank borrowing / patch blending)
REF_MIN_TAU = 0.003
REF_MAX_TAU = 0.05
REF_MIN_GAMES = 100
REF_MIN_COMPLEMENT_FRAC = 0.2
REF_MIN_CLASS_ENTRIES = 200
DEFAULT_MIN_GAMES = 50           # the app's default Min Games


# ----------------------------------------------------------------------------- maths
def normal_cdf(z):
    return 0.5 * (1.0 + math.erf(z / math.sqrt(2.0)))


def logit(p):
    return math.log(p / (1 - p))


def inv_logit(x):
    return 1 / (1 + math.exp(-x))


def clamp_prob(p):
    return min(max(p, EXPWR_CLAMP), 1 - EXPWR_CLAMP)


def delta_noise_factor(cls):
    return DELTA_NOISE_FACTOR.get(cls, DELTA_NOISE_FACTOR_DEFAULT)


def delta_sampling_variance(win_rate, total_games, cls=None, corrected=True):
    """JS deltaSamplingVariance(stats, cls). corrected=False gives the old binomial wr(1-wr)/n (cls=None -> 0.95 factor
    when corrected, like the JS default)."""
    wr = win_rate if (win_rate is not None and 0 < win_rate < 1) else 0.5
    f = delta_noise_factor(cls) if corrected else 1.0
    return f * wr * (1 - wr) / total_games


def classify_relationship(pick_role, partner_role, relationship):
    """JS classifyRelationship."""
    if relationship == 'enemy':
        if pick_role == partner_role:
            return 'lane'
        if pick_role == 'JUNGLE' or partner_role == 'JUNGLE':
            return 'jungle'
        return 'enemy'
    if (pick_role == 'BOTTOM' and partner_role == 'SUPPORT') or (pick_role == 'SUPPORT' and partner_role == 'BOTTOM'):
        return 'duo'
    return 'ally'


def prior_variance_stats(matchups, corrected=True):
    """JS priorVarianceStats. matchups: dict key-tuple -> (win_rate, delta2|None, games).
    Returns {'pooled', 'by_class', 'info': {cls|'_all': {'n','obs','noise'}}}."""
    acc = {c: [0, 0.0, 0.0, 0.0] for c in ['_all'] + PP_REL_CLASSES}
    for key, (wr, d2, games) in matchups.items():
        if d2 is None or (games or 0) < 100:
            continue
        cls = classify_relationship(key[1], key[3], key[4])
        noise = delta_sampling_variance(wr, games, cls, corrected)
        for a in (acc['_all'], acc[cls]):
            a[0] += 1
            a[1] += d2
            a[2] += d2 * d2
            a[3] += noise
    clamp = lambda v: min(max(v, PP_MIN_TAU ** 2), PP_MAX_TAU ** 2)
    info = {}
    for c, (n, s, ss, noise) in acc.items():
        mean = s / n if n else 0.0
        info[c] = {'n': n, 'obs': (ss / n - mean * mean) if n else 0.0, 'noise': (noise / n) if n else 0.0}
    pooled = PP_DEFAULT_TAU ** 2 if acc['_all'][0] < 50 else clamp(info['_all']['obs'] - info['_all']['noise'])
    by_class = {c: (pooled if acc[c][0] < PP_MIN_CLASS_ENTRIES else clamp(info[c]['obs'] - info[c]['noise']))
                for c in PP_REL_CLASSES}
    return {'pooled': pooled, 'by_class': by_class, 'info': info}


def estimate_prior_variance(matchups, corrected=True):
    """JS estimatePriorVariance."""
    return prior_variance_stats(matchups, corrected)['pooled']


def estimate_prior_variance_by_class(matchups, pooled=None, corrected=True):
    """JS estimatePriorVarianceByClass (pooled argument kept for old callers; it is recomputed)."""
    return prior_variance_stats(matchups, corrected)['by_class']


def tau_thin_classes(ds):
    """JS tauThinClasses: classes whose own tau is unreliable (dataset under 1M games, or noise > 80% of the spread)."""
    thin_games = not (ds.total_games >= TAU_THIN_GAMES)
    out = set()
    for c in PP_REL_CLASSES:
        x = ds.prior_info.get(c)
        if thin_games or not x or not x['n'] or x['obs'] <= 0 or x['noise'] / x['obs'] > TAU_THIN_NOISE_SHARE:
            out.add(c)
    return out


def apply_tau_floor(ds, donors=()):
    """JS applyTauFloor: a thin class uses max(own tau^2, the largest non-thin donor's tau^2, else TAU_FLOOR_PTS^2).
    Sets ds.tau2_by_class / ds.tau2_pooled from ds.tau2_by_class_own / ds.tau2_pooled_own; returns {cls: source}."""
    own = ds.tau2_by_class_own
    thin = tau_thin_classes(ds)
    by_class, floor_from = dict(own), {}
    for c in PP_REL_CLASSES:
        if c not in thin:
            continue
        floor, src = (TAU_FLOOR_PTS[c] / 100) ** 2, 'default'
        best = None
        for d in donors or ():
            if d is None or d is ds or not (d.total_games > (best.total_games if best else 0)) or c in tau_thin_classes(d):
                continue
            best = d
        if best is not None and best.tau2_by_class_own.get(c) is not None:
            floor, src = best.tau2_by_class_own[c], best.name or 'larger dataset'
        if not (own.get(c, 0) >= floor):
            by_class[c] = floor
            floor_from[c] = src
    ds.tau2_by_class = by_class
    ds.tau2_pooled = max(ds.tau2_pooled_own, by_class.get('enemy', ds.tau2_pooled_own)) if floor_from else ds.tau2_pooled_own
    ds.tau_floor = floor_from
    return floor_from


def view_pair_var(v1, v2, r):
    """JS viewPairVar: variance of the average of two views (either may be None)."""
    if v1 is None:
        return v2 or 0.0
    if v2 is None:
        return v1
    return (v1 + v2 + 2 * r * math.sqrt(v1 * v2)) / 4


def combo_games(item, total_games):
    """JS comboGames."""
    if (item.get('games') or 0) > 0:
        return item['games']
    pr = item.get('pick_rate', 0) or 0
    return pr * total_games if (pr > 0 and total_games > 0) else 0


def _base_wr_prior(rows, fallback):
    """JS baseWrPrior: games-weighted mean + DerSimonian-Laird tau^2, or the fallback below 10 combos."""
    if len(rows) < 10:
        return fallback
    sum_n = sum(r[1] for r in rows)
    m = sum(r[1] * r[2] for r in rows) / sum_n
    sw = sw2 = q = 0.0
    for r in rows:
        w = r[1] / (r[2] * (1 - r[2]))
        sw += w
        sw2 += w * w
        q += w * (r[2] - m) ** 2
    raw = (q - (len(rows) - 1)) / (sw - sw2 / sw)
    return (m, min(max(raw, BASE_WR_MIN_TAU ** 2), BASE_WR_MAX_TAU ** 2))


def shrink_base_win_rates(stats_list, total_games, two_group=True, with_sd=False):
    """JS shrinkBaseWinRates. Returns ({(champ, role): shrunk_wr}, role_means) or, with_sd=True,
    ({(champ, role): (shrunk, sd)}, role_means). two_group=False gives the old single prior per role."""
    by_role = {}
    for item in stats_list:
        role = item['role'].upper()
        n = combo_games(item, total_games)
        wr = item['win_rate']
        valid = n > 0 and wr is not None and 0 < wr < 1
        rf = item.get('role_frequency')
        off = two_group and isinstance(rf, (int, float)) and math.isfinite(rf) and rf < BASE_WR_OFFROLE_FREQ
        by_role.setdefault(role, []).append((item, n, wr, valid, off))
    result, role_means = {}, {}
    for role, rows in by_role.items():
        valid = [r for r in rows if r[3]]
        allp = _base_wr_prior(valid, (0.5, BASE_WR_DEFAULT_TAU ** 2))
        prior = {False: _base_wr_prior([r for r in valid if not r[4]], allp),
                 True: _base_wr_prior([r for r in valid if r[4]], allp)}
        role_means[role] = allp[0]
        for item, n, wr, ok, off in rows:
            key = (item['champion'], role)
            m, tau2 = prior[off]
            if not ok:
                # no game count: the group's prior N(m, tau^2); 0%/100% with known games: shrunk with the noise of m (D3)
                if n > 0 and wr is not None:
                    se2 = m * (1 - m) / n
                    k = tau2 / (tau2 + se2)
                    val = (m + k * (wr - m), math.sqrt(k * se2))
                else:
                    val = (m, math.sqrt(tau2))
            else:
                se2 = wr * (1 - wr) / n
                k = tau2 / (tau2 + se2)
                val = (m + k * (wr - m), math.sqrt(k * se2))
            result[key] = val if with_sd else val[0]
    return result, role_means


# ----------------------------------------------------------------------------- reference prior
def reference_complement(t, r, cls=None):
    """JS referenceComplement: the reference estimate with the target's games removed -> (m, se2) or None.
    t, r: (wr, delta2, games) or None. A target without games for the pair removes nothing (the whole reference row)."""
    if r is None or r[1] is None:
        return None
    n_t = (t[2] or 0) if t is not None else 0
    n_r = r[2] or 0
    if n_t <= 0:
        if n_r < REF_MIN_GAMES:
            return None
        return (r[1], delta_sampling_variance(r[0], n_r, cls))
    if t[1] is None:
        return None
    n_o = n_r - n_t
    if n_o < REF_MIN_GAMES or n_o < REF_MIN_COMPLEMENT_FRAC * n_r:
        return None
    return ((n_r * r[1] - n_t * t[1]) / n_o, delta_sampling_variance(r[0], n_o, cls))


def estimate_deviation_variance(target, ref):
    """JS estimateDeviationVariance. target/ref: matchup dicts. Returns a dict or None."""
    keys = ['_all'] + PP_REL_CLASSES
    acc = {c: [0, 0.0, 0.0, 0.0, 0.0, 0.0] for c in keys}      # n, ss, noise, so, sso, noiseO
    for key, t in target.items():
        if (t[2] or 0) < REF_MIN_GAMES:
            continue
        cls = classify_relationship(key[1], key[3], key[4])
        comp = reference_complement(t, ref.get(key), cls)
        if comp is None or t[1] is None:
            continue
        d = t[1] - comp[0]
        noise = delta_sampling_variance(t[0], t[2], cls) + comp[1]
        for a in (acc['_all'], acc[cls]):
            a[0] += 1
            a[1] += d * d
            a[2] += noise
            a[3] += comp[0]
            a[4] += comp[0] * comp[0]
            a[5] += comp[1]
    if acc['_all'][0] < 50:
        return None
    clamp = lambda v: min(max(v, REF_MIN_TAU ** 2), REF_MAX_TAU ** 2)
    dev_of = lambda a: clamp(a[1] / a[0] - a[2] / a[0])
    vo_of = lambda a: clamp(a[4] / a[0] - (a[3] / a[0]) ** 2 - a[5] / a[0])
    pooled, vo_pooled = dev_of(acc['_all']), vo_of(acc['_all'])
    by_class, vo_by_class = {}, {}
    for c in PP_REL_CLASSES:
        ok = acc[c][0] >= REF_MIN_CLASS_ENTRIES
        by_class[c] = dev_of(acc[c]) if ok else pooled
        vo_by_class[c] = vo_of(acc[c]) if ok else vo_pooled
    a = acc['_all']
    return {'pooled': pooled, 'by_class': by_class, 'vo_pooled': vo_pooled, 'vo_by_class': vo_by_class,
            'n': a[0], 'raw_pooled': a[1] / a[0] - a[2] / a[0]}


def build_reference_prior(target_ds, ref_ds):
    """JS buildReferencePrior (without the label)."""
    dev = estimate_deviation_variance(target_ds.matchups, ref_ds.matchups)
    if dev is None:
        return None
    return {'dataset': ref_ds, 'tau2_pooled': dev['pooled'], 'tau2_by_class': dev['by_class'],
            'ref_tau2_pooled': dev['vo_pooled'], 'ref_tau2_by_class': dev['vo_by_class'],
            'tau_dev': math.sqrt(dev['pooled']), 'n_shared': dev['n']}


def reference_prior_for(rp, cls, t, r):
    """JS referencePriorFor -> (m, prior_var) or None."""
    comp = reference_complement(t, r, cls)
    if comp is None:
        return None
    dev2 = rp['tau2_by_class'].get(cls, rp['tau2_pooled'])
    vo = rp['ref_tau2_by_class'].get(cls, rp['ref_tau2_pooled'])
    ko = vo / (vo + comp[1])
    return (ko * comp[0], dev2 + ko * comp[1])


# ----------------------------------------------------------------------------- dataset
class Dataset:
    def __init__(self, stats_list, matchups, total_games=0, name='', tau_floor=True):
        self.name = name
        self.stats_list = stats_list
        self.matchups = matchups          # (pick, prole, partner, partnerrole, rel) -> (wr, delta2|None, games)
        self.ratings = {}                 # (champ, role) -> item dict
        for it in stats_list:
            self.ratings[(it['champion'], it['role'].upper())] = it
        self.total_games = total_games
        # the app's tau (corrected noise model) and, for the old configs, the binomial-noise tau
        pv = prior_variance_stats(matchups, corrected=True)
        self.tau2_pooled_own, self.tau2_by_class_own, self.prior_info = pv['pooled'], pv['by_class'], pv['info']
        self.tau2_pooled, self.tau2_by_class = pv['pooled'], dict(pv['by_class'])
        self.tau_floor = {}
        if tau_floor:
            apply_tau_floor(self)
        pvb = prior_variance_stats(matchups, corrected=False)
        self.tau2_pooled_binomial, self.tau2_by_class_binomial = pvb['pooled'], pvb['by_class']
        self.ref_prior = None
        self._base = {}

    def attach_reference(self, ref_ds):
        """Borrow strength (JS attachReferencePrior): ref_ds must CONTAIN this dataset's games (30 days for the current
        patch, a broad bracket for a narrow one)."""
        self.ref_prior = build_reference_prior(self, ref_ds)
        return self.ref_prior

    def _shrunk(self, two_group):
        if two_group not in self._base:
            self._base[two_group] = shrink_base_win_rates(self.stats_list, self.total_games, two_group, with_sd=True)
        return self._base[two_group]

    def role_mean(self, role):
        """JS roleMeanOf: the bracket's games-weighted average win rate for the role."""
        m = self._shrunk(True)[1].get(role)
        return m if (m is not None and 0 < m < 1) else 0.5

    def base_wr(self, champ, role, mode='raw'):
        """mode 'raw' | 'shrunk' (two-group prior, as shipped) | 'shrunk1' (old single prior)."""
        it = self.ratings.get((champ, role))
        if it is None:
            return None
        if mode in ('shrunk', 'shrunk1'):
            return self._shrunk(mode == 'shrunk')[0].get((champ, role), (it['win_rate'], None))[0]
        return it['win_rate']

    def base_sd(self, champ, role, mode='shrunk'):
        if mode not in ('shrunk', 'shrunk1') or (champ, role) not in self.ratings:
            return None
        return self._shrunk(mode == 'shrunk')[0].get((champ, role), (None, None))[1]


def _load_json(path_or_url, cache_dir=None):
    if str(path_or_url).startswith('http'):
        cache_dir = cache_dir or os.path.join(os.path.expanduser('~'), '.cache', 'draftdiff_backtest')
        os.makedirs(cache_dir, exist_ok=True)
        local = os.path.join(cache_dir, path_or_url.replace('https://', '').replace('/', '__'))
        if not os.path.exists(local):
            print('Downloading %s ...' % path_or_url)
            req = urllib.request.Request(path_or_url, headers={'User-Agent': 'DraftDiff-backtest/1.0'})
            with urllib.request.urlopen(req) as resp, open(local, 'wb') as out:
                while True:
                    chunk = resp.read(1 << 20)
                    if not chunk:
                        break
                    out.write(chunk)
        path_or_url = local
    with open(path_or_url, 'r', encoding='utf-8') as f:
        return json.load(f)


def parse_matchups(raw):
    out = {}
    for key, v in raw.items():
        parts = key[2:-2].split('","')          # '["A","TOP","B","TOP","enemy"]'
        if len(parts) != 5:
            parts = json.loads(key)
        out[tuple(parts)] = (v.get('win_rate'), v.get('delta2'), v.get('total_games') or 0)
    return out


def load_dataset(stats_path=None, matchups_path=None, r2=None, region='all', cache_dir=None, total_games=0):
    """Either explicit local paths/URLs, or r2='days_30/platinum_plus' (period/rank) from the public bucket."""
    if r2:
        base = '%s/%s/%s' % (R2_PUBLIC_URL, r2, region)
        stats_path = stats_path or base + '/champion_stats.json'
        matchups_path = matchups_path or base + '/matchup_winrates.json'
        if not total_games:
            try:
                meta = _load_json(R2_PUBLIC_URL + '/metadata.json', cache_dir)
                period, rank = r2.split('/')
                key = ('30_' if period == 'days_30' else 'patch_') + rank
                total_games = meta.get('total_games_by_dataset', {}).get(key, 0)
            except Exception as e:  # metadata is optional (base-WR shrinkage and the thin-data tau floor)
                print('metadata.json unavailable:', e)
    stats = _load_json(stats_path, cache_dir)
    raw = _load_json(matchups_path, cache_dir)
    matchups = parse_matchups(raw)
    del raw
    return Dataset(stats, matchups, total_games, name=r2 or os.path.basename(str(matchups_path)))


# ----------------------------------------------------------------------------- model
class ModelConfig:
    """A pluggable model variant.

    tau        : 'pooled' (feature 1.1 baseline) | 'by_class' (feature 1.2 per-relationship priors)
    rho        : design-effect correlation, variance *= 1 + (n-1)*rho (feature 1.4), measured pairs only
    base       : 'raw' | 'shrunk' (two-group base-WR prior, as shipped) | 'shrunk1' (old single prior per role)
    min_games  : the UI 'Min Games' filter (gates only the zero-centred prior when a reference estimate exists)
    noise      : 'corrected' (DELTA_NOISE_FACTOR, as shipped) | 'binomial' (old wr(1-wr)/n)
    prior_missing : pairs without usable data add their prior variance (and the reference mean) (D3/D4)
    ref        : use ds.ref_prior (Borrow strength) when the dataset has one (Dataset.attach_reference)
    """
    def __init__(self, name, tau='pooled', rho=0.0, base='raw', min_games=DEFAULT_MIN_GAMES,
                 noise='binomial', prior_missing=False, ref=False):
        self.name, self.tau, self.rho, self.base, self.min_games = name, tau, rho, base, min_games
        self.noise, self.prior_missing, self.ref = noise, prior_missing, ref


def standard_configs(min_games=DEFAULT_MIN_GAMES, rho=PP_DELTA_CORRELATION):
    shipped = dict(tau='by_class', rho=rho, base='shrunk', min_games=min_games, noise='corrected', prior_missing=True, ref=True)
    return {
        'baseline': ModelConfig('baseline', 'pooled', 0.0, 'raw', min_games),        # PP as first shipped (1.1)
        'perrel': ModelConfig('perrel', 'by_class', 0.0, 'raw', min_games),          # + 1.2
        'v14': ModelConfig('v14', 'by_class', rho, 'raw', min_games),                # + 1.4 (the old "current")
        'current': ModelConfig('current', **shipped),                                 # the app as shipped (2026-11-06)
        'current_noref': ModelConfig('current_noref', **dict(shipped, ref=False)),   # same, Borrow strength off
        'current_baseshrink': ModelConfig('current_baseshrink', **shipped),          # alias kept for old command lines
    }


def _tau2(ds, cfg, cls):
    if cfg.noise == 'corrected':
        pooled, by_class = ds.tau2_pooled, ds.tau2_by_class
    else:
        pooled, by_class = ds.tau2_pooled_binomial, ds.tau2_by_class_binomial
    return by_class.get(cls, pooled) if cfg.tau == 'by_class' else pooled


def pair_effect(ds, cfg, champ, role, pchamp, prole, rel, with_prior=False):
    """JS pairEffect. Returns None, or a dict
    {raw, games, mean, var, ref, cls, shrink, prior, below, prior_mean, prior_var}:
      measured  : games >= min_games, or (reference estimate available and 0 < games < min_games)
      prior     : no usable data and with_prior -> mean/var of the reference prior (only when the target has no games for
                  the pair) or 0 / tau^2_class
      None      : partner unrated, or no usable data without with_prior.
    The old-format fallback (no delta2) uses the RAW base win rates, as the JS does."""
    if (pchamp, prole) not in ds.ratings:
        return None
    key = (champ, role, pchamp, prole, rel)
    st = ds.matchups.get(key)
    games = (st[2] or 0) if st is not None else 0
    cls = classify_relationship(role, prole, rel)
    rp = ds.ref_prior if (cfg.ref and ds.ref_prior) else None
    rst = rp['dataset'].matchups.get(key) if rp else None
    corrected = cfg.noise == 'corrected'
    raw = None
    if st is not None and games > 0:
        raw = st[1]
        if raw is None:
            wr = st[0]
            if wr is not None and 0 < wr < 1:
                base = ds.base_wr(champ, role, 'raw')
                pbase = ds.base_wr(pchamp, prole, 'raw')
                base = 0.5 if base is None else base
                raw = wr - (0.5 + (base - 0.5) + ((pbase - 0.5) if rel == 'teammate' else -(pbase - 0.5)))
        if raw is not None and not math.isfinite(raw):
            raw = None
    rprior = reference_prior_for(rp, cls, st, rst) if (raw is not None and rp) else None
    if raw is not None and (games >= (cfg.min_games or 0) or rprior is not None):
        se2 = delta_sampling_variance(st[0], games, cls, corrected)
        prior_mean, prior_var = rprior if rprior else (0.0, _tau2(ds, cfg, cls))
        k = prior_var / (prior_var + se2)
        return {'raw': raw, 'games': games, 'mean': prior_mean + k * (raw - prior_mean), 'var': k * se2,
                'ref': rprior is not None, 'cls': cls, 'shrink': k, 'prior': False,
                'below': games < (cfg.min_games or 0), 'prior_mean': prior_mean, 'prior_var': prior_var}
    if not with_prior:
        return None
    rpp = reference_prior_for(rp, cls, None, rst) if (rp and not (st is not None and games > 0)) else None
    if rpp:
        m, v, ref = rpp[0], rpp[1], True
    else:
        m, v, ref = 0.0, _tau2(ds, cfg, cls), False
    return {'raw': None, 'games': games, 'mean': m, 'var': v, 'ref': ref, 'cls': cls, 'shrink': 0.0, 'prior': True,
            'below': True, 'prior_mean': m, 'prior_var': v}


def pick_row(ds, cfg, champ, role, allies, enemies):
    """One getRecommendations row for `champ` in `role` (allies may contain the champion itself; it is skipped).
    Returns None if the champion has no rating, else a dict with base, base_sd, raw_sum, post_mean, post_var (measured,
    uncorrected), prior_var, n (measured pairs), design_effect, shrunk_sd, breakdown, exp_wr, exp_wr_sd, exp_wr_logit,
    exp_wr_logit_sd, p_win_gt_50, ref_wr, p_above_avg."""
    base = ds.base_wr(champ, role, cfg.base)
    if base is None:
        return None
    raw_sum = post_mean = post_var = prior_var = 0.0
    n = 0
    breakdown = []
    with_prior = cfg.prior_missing
    for team, rel in ((allies, 'teammate'), (enemies, 'enemy')):
        for prole, pchamp in team.items():
            if not pchamp or (rel == 'teammate' and prole == role):
                continue
            if (pchamp, prole) not in ds.ratings:
                continue
            pe = pair_effect(ds, cfg, champ, role, pchamp, prole, rel, with_prior)
            if pe is None:
                continue
            post_mean += pe['mean']
            if pe['prior']:
                prior_var += pe['var']
            else:
                post_var += pe['var']
                n += 1
                if not pe['below']:
                    raw_sum += pe['raw']
            breakdown.append(dict(pe, source=pchamp, role=prole, rel=rel))
    de = 1 + max(n - 1, 0) * cfg.rho
    shrunk_var = post_var * de + prior_var
    row = {'base': base, 'base_sd': ds.base_sd(champ, role, cfg.base), 'base_games': combo_games(ds.ratings[(champ, role)], ds.total_games),
           'raw_sum': raw_sum, 'post_mean': post_mean, 'post_var': post_var, 'prior_var': prior_var, 'n': n,
           'design_effect': de, 'shrunk_sd': math.sqrt(shrunk_var), 'breakdown': breakdown}
    row.update(compute_expected_wr(base, row['base_sd'], row['base_games'], post_mean, row['shrunk_sd'], ds.role_mean(role)))
    return row


def compute_expected_wr(base_shrunk, base_sd, base_games, delta_mean, delta_sd, ref_wr=0.5):
    """JS computeExpectedWr: logit(exp) = logit(base) + logit(0.5 + delta), delta-method SD; p_above_avg vs ref_wr."""
    ref = clamp_prob(ref_wr if ref_wr is not None else 0.5)
    b = clamp_prob(base_shrunk)
    p = clamp_prob(0.5 + delta_mean)
    sd_b = base_sd if base_sd is not None else (math.sqrt(b * (1 - b) / base_games) if base_games and base_games > 0 else 0.0)
    sd_bl = sd_b / (b * (1 - b))
    sd_dl = (delta_sd or 0.0) / (p * (1 - p))
    mu = logit(b) + logit(p)
    sd_l = math.sqrt(sd_bl * sd_bl + sd_dl * sd_dl)
    wr = inv_logit(mu)
    sgn = lambda x: 1.0 if x > 0 else (0.0 if x < 0 else 0.5)
    return {'exp_wr': wr, 'exp_wr_sd': sd_l * wr * (1 - wr), 'exp_wr_logit': mu, 'exp_wr_logit_sd': sd_l,
            'p_win_gt_50': normal_cdf(mu / sd_l) if sd_l > 0 else sgn(mu), 'ref_wr': ref,
            'p_above_avg': normal_cdf((mu - logit(ref)) / sd_l) if sd_l > 0 else sgn(mu - logit(ref))}


def champion_terms(ds, cfg, champ, role, allies, enemies):
    """Terms for one champion in a given draft (kept for evaluate.py / simulate.py).
    Returns None if the champion has no rating, else
      (base_wr, raw_sum, post_mean, post_var_measured_uncorrected, n_measured, prior_var)
    PP / SD of the row = sqrt(inflate_variance(post_var, n, rho) + prior_var), as in getRecommendations."""
    row = pick_row(ds, cfg, champ, role, allies, enemies)
    if row is None:
        return None
    return (row['base'], row['raw_sum'], row['post_mean'], row['post_var'], row['n'], row['prior_var'])


def inflate_variance(var, n, rho):
    """JS: shrunkVar = postVar * (1 + max(ppCount-1,0) * PP_DELTA_CORRELATION) (+ the prior variance, added separately)."""
    return var * (1 + max(n - 1, 0) * rho)


def team_terms(ds, cfg, team, enemy):
    """Per-champion terms for one side (dicts role->champ). Returns a list, or None if any champion is unrated."""
    out = []
    for role, champ in team.items():
        t = champion_terms(ds, cfg, champ, role, team, enemy)
        if t is None:
            return None
        out.append(t)
    return out


def draft_verdict(ds, cfg, left, right):
    """JS getDraftVerdict. left/right: dict role -> champion (may be partial). Returns None if a side is empty, else
    {left_wr, left_wr_sd, p_left_better, strength_pts, interact_pts, n_left, n_right, missing}.
      logit P(left) = Σ±[logit(b̃) − logit(m_role)] + ½ Σ± logit(½ + Δ̃_row)
      Var = Σ base SD² (logit) + Σ over distinct pairs of the two views' variance with their covariance
            Cov = (1−k_a)(1−k_b)·√(P_a·P_b) + k_a·k_b·r·se_a·se_b (r = PAIR_VIEW_CORR; design effect on measured parts)."""
    placed, missing = [], []
    strength = interact = var2 = 0.0
    n = {'left': 0, 'right': 0}
    for side, own, opp, sign in (('left', left, right, 1), ('right', right, left, -1)):
        for role in ROLES:
            champ = own.get(role)
            if not champ:
                continue
            row = pick_row(ds, cfg, champ, role, own, opp)
            if row is None or not math.isfinite(row['exp_wr']):
                missing.append(champ)
                continue
            n[side] += 1
            b = clamp_prob(row['base'])
            p = clamp_prob(0.5 + row['post_mean'])
            strength += sign * (logit(b) - logit(clamp_prob(ds.role_mean(role))))
            interact += sign * 0.5 * logit(p)
            sd_b = row['base_sd'] if row['base_sd'] is not None else (
                math.sqrt(b * (1 - b) / row['base_games']) if row['base_games'] > 0 else 0.0)
            var2 += (sd_b / (b * (1 - b))) ** 2
            placed.append({'side': side, 'role': role, 'champ': champ, 'row': row, 'g': 1 / (p * (1 - p)),
                           'de': row['design_effect']})
    if not n['left'] or not n['right']:
        return None

    def view_of(a, b, rel):
        for x in a['row']['breakdown']:
            if x['source'] == b['champ'] and x['role'] == b['role'] and x['rel'] == rel:
                return x
        return None

    inter = 0.0
    for i in range(len(placed)):
        for j in range(i + 1, len(placed)):
            A, B = placed[i], placed[j]
            rel = 'teammate' if A['side'] == B['side'] else 'enemy'
            ea, eb = view_of(A, B, rel), view_of(B, A, rel)
            sa, sb = 0.5 * A['g'], 0.5 * B['g']
            var_of = lambda e, X: (e['var'] * (1 if e['prior'] else X['de'])) if e else 0.0
            va, vb = var_of(ea, A), var_of(eb, B)
            cov = 0.0
            if ea and eb:
                ka = 0.0 if ea['prior'] else ea['shrink']
                kb = 0.0 if eb['prior'] else eb['shrink']
                se2a = ea['var'] / ka if ka > 0 else 0.0
                se2b = eb['var'] / kb if kb > 0 else 0.0
                r = PAIR_VIEW_CORR['enemy' if rel == 'enemy' else 'ally']
                cov = ((1 - ka) * (1 - kb) * math.sqrt((ea['prior_var'] or 0) * (eb['prior_var'] or 0))
                       + ka * kb * r * math.sqrt(se2a * se2b * A['de'] * B['de']))
            inter += sa * sa * va + sb * sb * vb + 2 * sa * sb * cov
    var2 += inter
    mu = strength + interact
    sd = math.sqrt(var2)
    wr = inv_logit(mu)
    return {'left_wr': wr, 'left_wr_sd': sd * wr * (1 - wr),
            'p_left_better': normal_cdf(mu / sd) if sd > 0 else (1.0 if mu > 0 else 0.0 if mu < 0 else 0.5),
            'strength_pts': inv_logit(strength) - 0.5, 'interact_pts': inv_logit(interact) - 0.5,
            'n_left': n['left'], 'n_right': n['right'], 'missing': missing}


# ----------------------------------------------------------------------------- self-check
def _self_check():
    """Toy data: exercises pair_effect (measured / prior / under Min Games with a reference) and the verdict."""
    champs = ['C%d' % i for i in range(12)]
    stats = []
    for r in ROLES:
        for i, c in enumerate(champs):
            stats.append({'champion': c, 'role': r, 'win_rate': 0.50 + 0.002 * (i % 5), 'pick_rate': 0.2,
                          'role_frequency': 0.5 if i < 10 else 0.05})
    tgt, ref = {}, {}
    for a in champs[:6]:
        for b in champs[:6]:
            if a == b:
                continue
            for ra in ROLES:
                for rb in ROLES:
                    rel = 'enemy' if ra == rb else 'teammate'
                    ref[(a, ra, b, rb, rel)] = (0.52, 0.02, 3000)
                    tgt[(a, ra, b, rb, rel)] = (0.53, 0.03, 1000)
    tgt[('C0', 'TOP', 'C1', 'TOP', 'enemy')] = (0.56, 0.06, 40)      # under Min Games 50
    del tgt[('C0', 'TOP', 'C2', 'TOP', 'enemy')]                      # no row in the target
    ds_ref = Dataset(stats, ref, 5e6, 'ref')
    ds = Dataset(stats, tgt, 2e5, 'target')
    ds.attach_reference(ds_ref)
    cur, noref = standard_configs()['current'], standard_configs()['current_noref']
    m = pair_effect(ds, cur, 'C0', 'TOP', 'C3', 'TOP', 'enemy')
    below = pair_effect(ds, cur, 'C0', 'TOP', 'C1', 'TOP', 'enemy')
    below_noref = pair_effect(ds, noref, 'C0', 'TOP', 'C1', 'TOP', 'enemy')
    prior_noref = pair_effect(ds, noref, 'C0', 'TOP', 'C1', 'TOP', 'enemy', with_prior=True)
    prior_ref = pair_effect(ds, cur, 'C0', 'TOP', 'C2', 'TOP', 'enemy', with_prior=True)
    assert m and not m['prior'] and m['var'] > 0
    assert below and not below['prior'] and below['below'] and below['ref'], below
    assert below_noref is None
    assert prior_noref['prior'] and prior_noref['mean'] == 0 and abs(prior_noref['var'] - ds.tau2_by_class['lane']) < 1e-12
    assert prior_ref['prior'] and prior_ref['ref'] and prior_ref['mean'] > 0
    assert ds.tau_floor, 'a 200k-game dataset is thin: the tau floor applies'
    left = {'TOP': 'C0', 'MIDDLE': 'C3', 'BOTTOM': 'C4'}
    right = {'TOP': 'C1', 'MIDDLE': 'C5'}
    v = draft_verdict(ds, cur, left, right)
    assert v and 0 < v['left_wr'] < 1 and v['left_wr_sd'] > 0
    # role-mean centring: three exactly average champions vs two -> 50%
    flat = [dict(s, win_rate=0.517) for s in stats]
    dsf = Dataset(flat, {}, 5e6, 'flat')
    vf = draft_verdict(dsf, noref, {'TOP': 'C0', 'MIDDLE': 'C1', 'BOTTOM': 'C2'}, {'TOP': 'C3', 'MIDDLE': 'C4'})
    assert abs(vf['left_wr'] - 0.5) < 1e-9, vf
    print('self-check OK: measured %.4f±%.4f, under-Min-Games with reference %.4f±%.4f, prior (ref) %.4f±%.4f, '
          'prior (zero) var %.6f; verdict %.3f±%.3f (p_left_better %.2f); flat 3v2 -> %.3f'
          % (m['mean'], math.sqrt(m['var']), below['mean'], math.sqrt(below['var']), prior_ref['mean'],
             math.sqrt(prior_ref['var']), prior_noref['var'], v['left_wr'], v['left_wr_sd'], v['p_left_better'], vf['left_wr']))


if __name__ == '__main__':
    _self_check()
