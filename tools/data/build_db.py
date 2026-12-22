#!/usr/bin/env python3
"""data/raw/*.json -> public/data/db.json : merges the four sources and computes the ratings (docs/DATA.md).

There are no official ratings for handball players. Every rating is computed here from published numbers:
the official index of each league (Score LNH, HPI), match statistics, the level of the competition and of
the team, caps and awards. data/overrides.json holds the few manual corrections, each with its reason.
"""
import json, math, re, unicodedata, zlib, statistics as st
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
RAW = {k: json.load(open(ROOT / 'data/raw' / f'{k}.json')) for k in ('lnh', 'hbl', 'ehfcl', 'nations')}
OVER = json.load(open(ROOT / 'data/overrides.json')) if (ROOT / 'data/overrides.json').exists() else {}
POS = ('GK', 'LW', 'LB', 'CB', 'RB', 'RW', 'PV')
FAMILY = {'GK': 'GK', 'LW': 'W', 'RW': 'W', 'LB': 'B', 'RB': 'B', 'CB': 'C', 'PV': 'P'}
SIZE = {'GK': (194, 97), 'LW': (183, 82), 'RW': (183, 82), 'LB': (195, 97), 'RB': (192, 94), 'CB': (188, 89), 'PV': (195, 107)}
# mean level of a regular player of the competition, on the scale of docs/DATA.md
LEVEL = {'hbl': 77.0, 'starligue': 75.5, 'ehfcl': 78.0, 'hbl2': 69.0, 'proligue': 67.5, 'euro2026': 78.5, 'wc2025': 77.0,
         'euro2024': 78.0, 'og2024': 80.0, 'africa2026': 71.0, 'asia2026': 69.0, 'norca2026': 65.0, 'sca2026': 68.0}
RECENT = {'2026-27': 1.0, '2025-26': 0.55, '2024-25': 0.3, '2023-24': 0.18}
clamp = lambda v, a, b: a if v < a else b if v > b else v
norm = lambda s: re.sub(r'[^a-z]+', '-', unicodedata.normalize('NFKD', s.lower().replace('ø', 'o').replace('đ', 'd').replace('ł', 'l').replace('ı', 'i').replace('æ', 'ae').replace('ß', 'ss').replace('ð', 'd').replace('þ', 'th')).encode('ascii', 'ignore').decode()).strip('-')
val = lambda s, k: s.get(k) or 0

# ---------------------------------------------------------------- merge the people
people, by_name = {}, defaultdict(list)

def same(a, b):
    if a['born'] and b.get('born'): return a['born'] == b['born']
    return a['nat'] == b['nat'] and FAMILY[a['pos']] == FAMILY[b['pos']]

def person(p):
    key = norm(p['last']) + '|' + norm(p['first'])
    tokens = frozenset(norm(p['last'] + ' ' + p['first']).split('-'))
    for q in by_name[key]:
        if same(q, p): break
    else:
        q = next((q for q in people.values() if p.get('born') and q['born'] == p['born'] and FAMILY[q['pos']] == FAMILY[p['pos']]
                  and len(tokens & q['tokens']) >= 2), None)
    if q is None:
        pid = norm(p['last']) + '-' + norm(p['first'])
        while pid in people: pid += '-' + (p.get('born') or 'b')[:4]
        q = people[pid] = {'pid': pid, 'first': p['first'], 'last': p['last'], 'nat': p['nat'], 'pos': p['pos'], 'pos2': [], 'born': None,
                           'hand': None, 'height': None, 'weight': None, 'caps': 0, 'natGoals': 0, 'stats': [], 'honours': [], 'tokens': tokens}
    by_name[key].append(q) if q not in by_name[key] else None
    for k in ('born', 'hand', 'height', 'weight'):
        if q[k] is None: q[k] = p.get(k)
    for k in ('caps', 'natGoals'): q[k] = max(q[k], p.get(k) or 0)
    for k in p.get('pos2') or []:
        if k in POS and k != q['pos'] and k not in q['pos2']: q['pos2'].append(k)
    if p['pos'] != q['pos'] and 'GK' not in (p['pos'], q['pos']) and p['pos'] not in q['pos2']: q['pos2'].append(p['pos'])
    q['honours'] += [h for h in p.get('honours') or [] if h not in q['honours']]
    have = {(s['season'], s['comp']) for s in q['stats']}
    q['stats'] += [s for s in p.get('stats') or [] if (s['season'], s['comp']) not in have]
    return q

teams = {}
for source in ('lnh', 'hbl', 'ehfcl', 'nations'):
    for t in RAW[source]['teams']:
        squad = [(person(p), p) for p in t['players']]
        if t['id'] in teams: continue                      # the domestic squad is the reference, statistics were merged above
        teams[t['id']] = {'raw': t, 'source': source, 'squad': squad}

# ---------------------------------------------------------------- strength of the teams: goal difference per match
def goal_diff(t):
    s = t.get('thisSeason') or {}
    played = s.get('played') or s.get('matches')
    if played and s.get('goalsFor') is not None and s.get('goalsAgainst') is not None: return (s['goalsFor'] - s['goalsAgainst']) / played
    return None
strength = {}
for tid, t in teams.items():
    if t['source'] == 'nations': continue
    d = goal_diff(t['raw'])
    if d is None:
        lines = [(p, s) for p, _ in t['squad'] for s in p['stats'] if s['comp'] == 'ehfcl' and s['season'] == '2026-27']
        games = max([s['matches'] or 0 for _, s in lines] or [0])
        scored = sum(val(s, 'goals') for _, s in lines); conceded = sum(val(s.get('detail') or {}, 'conceded') for p, s in lines if p['pos'] == 'GK')
        d = (scored - conceded) / games if games and conceded else 0
    strength[tid] = clamp(d, -8, 9)
RANK = {}
for t in RAW['nations']['teams']:
    best = [r['rank'] for r in (t.get('results') or []) + [t.get('lastSeason') or {}] if r.get('rank')]
    RANK[t['id']] = (sorted(best)[0] * 0.5 + st.mean(best) * 0.5) if best else 25
nation_level = lambda tid: 79.5 - 19.0 * ((clamp(RANK.get(tid, 25), 1, 32) - 1) / 31) ** 0.85
nation_of = {t['country']: t['id'] for t in RAW['nations']['teams']}

# ---------------------------------------------------------------- one score per line of statistics
def production(p, s):
    m = max(1, s.get('matches') or 1); d = s.get('detail') or {}
    if p['pos'] == 'GK':
        pct = s.get('savePct')
        return None if pct is None or val(s, 'saves') < 8 else pct + 0.35 * min(12, val(s, 'saves') / m)
    if s.get('index') is not None: return s['index'] if s['comp'] != 'starligue' else s['index'] / max(0.35, min(1, (d.get('minutesPerMatch') or 30) / 45))** 0.45
    if s.get('goals') is None: return None
    eff = (s['goals'] / s['shots'] - 0.6) * min(6, s['shots'] / m) if s.get('shots') else 0
    return s['goals'] / m + 0.55 * val(s, 'assists') / m - 0.4 * val(s, 'turnovers') / m + 0.4 * (val(s, 'steals') + val(s, 'blocks')) / m + eff

def share(p, s):
    """0..1: how much he really played"""
    d = s.get('detail') or {}; m = s.get('matches') or 0
    full = {'hbl': 16, 'starligue': 14, 'ehfcl': 10, 'hbl2': 30, 'proligue': 28}.get(s['comp'], 7) if s['season'] == '2026-27' or s['comp'] not in ('hbl', 'starligue', 'ehfcl') else {'hbl': 32, 'starligue': 29, 'ehfcl': 14}[s['comp']]
    part = clamp(m / full, 0, 1)
    mins = d.get('minutesPerMatch')
    if mins is not None: part *= clamp(mins / 28, 0.1, 1)
    return part

groups = defaultdict(list)
for p in people.values():
    for s in p['stats']:
        v = production(p, s); s['_v'], s['_w'] = v, share(p, s)
        if v is not None and s['_w'] > 0.12: groups[s['comp'], s['season'], FAMILY[p['pos']]].append(v)
def zscore(p, s):
    g = groups[s['comp'], s['season'], FAMILY[p['pos']]]
    if s['_v'] is None or len(g) < 6: return None
    mid = st.median(g); q = sorted(g); spread = max(0.05, (q[int(len(q) * .84)] - q[int(len(q) * .16)]) / 2)
    z = clamp((s['_v'] - mid) / spread, -2.4, 3.4)
    return z * (0.45 + 0.55 * s['_w']) - 0.9 * (1 - s['_w'])

team_of = {}
for tid, t in teams.items():
    for p, _ in t['squad']: team_of.setdefault(p['pid'], {})[('club' if t['source'] != 'nations' else 'nation')] = tid
raw_score = {}
for pid, p in people.items():
    here = team_of.get(pid, {})
    nat = here.get('nation') or nation_of.get(p['nat']); level = nation_level(nat) if nat else 72
    num = den = 0
    for s in p['stats']:
        z = zscore(p, s)
        if z is None: continue
        base = LEVEL.get(s['comp'], 72)
        if s['comp'] not in ('hbl', 'starligue', 'ehfcl', 'hbl2', 'proligue'): base, z = level + 1.5, z * (0.75 if 'club' in here else 0.5)     # goals against weak opponents say less
        elif s['season'] == '2026-27' and 'club' in here: base += 0.42 * strength.get(here['club'], 0)
        w = RECENT.get(s['season'], .15) * (0.25 + s['_w']) * {'ehfcl': 0.9, 'hbl2': 0.6, 'proligue': 0.6}.get(s['comp'], 1)
        num += w * (base + 4.6 * z); den += w
    prior = level - 1.5 if 'club' not in here else {'lnh': 71.5, 'hbl': 72.5, 'ehfcl': 72.5}[teams[here['club']]['source']] + 0.4 * strength.get(here['club'], 0)
    v = (num + prior * 0.35) / (den + 0.35)
    v += min(1, p['caps'] / 90) * clamp((level - 66) * 0.42, 0, 5.2)                       # a long career in a strong national team
    if here.get('nation'): v += 0.6
    v += min(4.5, sum({'mvp': 2.6, 'bestPlayer': 2.6, 'allStar': 1.7, 'topScorer': 1.2}.get(h.get('award'), 0.8) for h in p['honours']))
    v += 2.0 * sum(1 for w in RAW['nations']['awards']['worldPlayer']['winners'] if w['name'] and w['year'] >= 2023 and norm(w['name']) == norm(p['first'] + ' ' + p['last'])) / 2
    age = 2026.97 - float(p['born'][:4]) - (float(p['born'][5:7]) - 1) / 12 if p['born'] else 27
    p['age'] = age
    if den < 0.5: v -= 1.2 if age < 22 else 0.4
    raw_score[pid] = v

# ---------------------------------------------------------------- scale: rank among everybody -> target distribution
CURVE = [(0, 96), (1, 94), (3, 93), (6, 91), (16, 89), (45, 86.5), (90, 84.5), (170, 82), (280, 79.5), (430, 77), (610, 74.5), (800, 71.5), (980, 68), (1100, 65), (1200, 61), (1400, 58)]
def curve(i):
    for (a, x), (b, y) in zip(CURVE, CURVE[1:]):
        if i <= b: return x + (y - x) * (i - a) / (b - a)
    return CURVE[-1][1]
order = sorted(raw_score, key=lambda k: -raw_score[k])
for i, pid in enumerate(order): people[pid]['ovr'] = curve(i)
for pid, o in (OVER.get('players') or {}).items(): people[pid]['ovr'] = o['ovr']

# ---------------------------------------------------------------- detailed attributes
SHAPE = {
    'W': dict(vit=8, acc=7, pui=-6, pre=3, loin=-17, six=2, aile=6, m7=-4, pas=-6, vis=-7, dri=1, **{'def': -6}, con=-20, int=2, fo=-12, end=4, det=5),
    'B': dict(vit=-2, acc=-3, pui=7, pre=1, loin=6, six=-1, aile=-14, m7=-4, pas=1, vis=0, dri=0, **{'def': -2}, con=0, int=-3, fo=2, end=1, det=5),
    'C': dict(vit=1, acc=4, pui=0, pre=2, loin=0, six=1, aile=-12, m7=-1, pas=7, vis=8, dri=6, **{'def': -7}, con=-12, int=0, fo=-6, end=2, det=0),
    'P': dict(vit=-8, acc=-6, pui=-3, pre=2, loin=-28, six=8, aile=-16, m7=-12, pas=-8, vis=-8, dri=-5, **{'def': 5}, con=6, int=-4, fo=10, end=1, det=-2),
    'GK': dict(ref=1, pla=1, det=0, all=0, duel=0, aile=0, loin=0, m7=-1, rel=-4, vit=-20, acc=-6, end=0, fo=-6)}
MAIN = {'W': dict(vit=2, acc=1, pre=2, aile=4, six=1, pas=.5, int=.5, **{'def': 1}), 'B': dict(pui=2, loin=3, pre=2, pas=1.5, dri=1.5, vis=1, **{'def': 1.2}, det=1),
        'C': dict(pas=2.5, vis=3, dri=2.5, pre=1.5, loin=1, six=1, acc=1, **{'def': .6}), 'P': dict(six=3, fo=3, pre=1, **{'def': 2.2}, con=1), 'GK': dict(ref=3, pla=2.5, duel=1, aile=1, loin=1.2, m7=.5, all=.8)}
def rates(p):
    """statistics per match of the last two seasons, weighted; None when unknown"""
    out = {}; T = defaultdict(float); M = defaultdict(float)
    for s in p['stats']:
        w = RECENT.get(s['season'], .15); m = s.get('matches') or 0
        if not m: continue
        for k in ('goals', 'shots', 'assists', 'turnovers', 'steals', 'blocks', 'twoMin', 'sevenGoals', 'sevenShots', 'saves', 'savesOn7m'):
            if s.get(k) is not None: T[k] += w * s[k]; M[k] += w * m
        d = s.get('detail') or {}
        for k in ('stops', 'fastBreakGoals', 'breakThroughGoals', 'sevenFaced'):
            if d.get(k) is not None: T[k] += w * d[k]; M[k] += w * m
        for name, z in (d.get('goalsByZone') or {}).items():
            name = {'leftWing': 'wing', 'rightWing': 'wing', 'far': 'nine'}.get(name, name)
            if isinstance(z, list): T['z_' + name] += w * z[0]; T['a_' + name] += w * z[1]
        for name, z in (d.get('savesByZone') or {}).items():
            if isinstance(z, list): T['z_' + name] += w * z[0]; T['a_' + name] += w * z[1]
        if d.get('topSpeed'): out['top'] = max(out.get('top', 0), d['topSpeed'])
        if d.get('minutesPerMatch'): out['mins'] = max(out.get('mins', 0), d['minutesPerMatch'])
    for k in M: out[k] = T[k] / M[k]
    for k in T:
        if k[:2] in ('z_', 'a_'): out[k] = T[k]
    out['n'] = M.get('goals', 0)
    if T['shots'] >= 8: out['eff'] = T['goals'] / T['shots']
    if T['sevenShots'] >= 3: out['seven'] = T['sevenGoals'] / T['sevenShots']
    if T['sevenFaced'] >= 6: out['gk7'] = T['savesOn7m'] / T['sevenFaced']
    return out
R = {pid: rates(p) for pid, p in people.items()}
norms = defaultdict(list)
for pid, r in R.items():
    if r['n'] >= 3 or people[pid]['pos'] == 'GK':
        for k, v in r.items(): norms[FAMILY[people[pid]['pos']], k].append(v)
def rel(p, k, scale, lo=-9, hi=10):
    r = R[p['pid']]; g = norms[FAMILY[p['pos']], k]
    if k not in r or len(g) < 8 or (p['pos'] != 'GK' and r['n'] < 2): return 0
    sd = st.pstdev(g) or 1
    return clamp((r[k] - st.mean(g)) / sd * scale * clamp((r['n'] or 6) / 8, .35, 1), lo, hi)
def zone(p, z, base, scale, need=10):
    r = R[p['pid']]; a = r.get('a_' + z, 0)
    return clamp((r['z_' + z] / a - base) * scale * min(1, a / 30), -7, 8) if a >= need else 0
def usage(p, z, mean, scale):
    r = R[p['pid']]; tot = sum(v for k, v in r.items() if k[:2] == 'a_' and k != 'a_fastBreak')
    return clamp((r.get('a_' + z, 0) / tot - mean) * scale, -8, 8) if tot >= 15 else 0

def attributes(p):
    fam = FAMILY[p['pos']]; o = p['ovr']; r = R[p['pid']]
    rnd = lambda k: (zlib.crc32((p['pid'] + k).encode()) % 1000 / 999 - .5) * 3.4              # small spread, always the same for a player
    a = {k: o + d + rnd(k) for k, d in SHAPE[fam].items()}
    H, W = SIZE[p['pos']]; dh = (p['height'] or H) - H; dw = (p['weight'] or W) - W; old = max(0, p['age'] - 31); young = max(0, 25 - p['age'])
    if fam == 'GK':
        a['all'] += .55 * dh; a['det'] -= .12 * dw + old * .5; a['ref'] += rel(p, 'saves', 1.5) - old * .15; a['pla'] += min(4, max(0, p['age'] - 26) * .45) - young * .5
        a['aile'] += zone(p, 'wing', .33, 26); a['loin'] += zone(p, 'nine', .42, 26); a['duel'] += zone(p, 'six', .24, 26) + zone(p, 'pivot', .22, 14)
        if 'gk7' in r: a['m7'] += clamp((r['gk7'] - .22) * 40, -7, 9)
        a['rel'] += rel(p, 'assists', 3); a['fo'] += .15 * dw; a['acc'] -= old * .4
    else:
        a['vit'] += rel(p, 'top', 3.6) - .16 * dw - old * .9 + min(2, young * .4); a['acc'] += rel(p, 'top', 1.8) - .2 * dw - .12 * dh - old * .7
        a['pui'] += .3 * dw + .12 * dh; a['det'] += .1 * dh - .15 * dw - old * .5; a['fo'] += .42 * dw + .1 * dh; a['end'] += rel(p, 'mins', 2.5) - old * .8
        a['pre'] += rel(p, 'eff', 2.8); a['loin'] += usage(p, 'nine', {'B': .42, 'C': .33}.get(fam, .06), 16) + zone(p, 'nine', .42, 22)
        a['six'] += usage(p, 'six', .45, 5) + zone(p, 'six', .66, 16); a['aile'] += zone(p, 'wing', .62, 22) + (usage(p, 'wing', .5, 5) if fam == 'W' else 0)
        a['pas'] += rel(p, 'assists', 3.4); a['vis'] += rel(p, 'assists', 3) - rel(p, 'turnovers', .8); a['dri'] += rel(p, 'breakThroughGoals', 2.4) - .1 * dw
        a['int'] += rel(p, 'steals', 3.4); a['con'] += rel(p, 'blocks', 4.2) + .35 * dh; a['def'] += rel(p, 'stops', 4.5) + rel(p, 'blocks', 1.6) + min(2.5, max(0, p['age'] - 25) * .3)
        if 'seven' in r: a['m7'] += clamp((r['seven'] - .74) * 26, -6, 6) + clamp(r.get('sevenGoals', 0) * 5, 0, 12)
        else: a['m7'] -= 5
        scoring = rel(p, 'goals', 1)
        if scoring < -.6 and (rel(p, 'stops', 1) > .3 or rel(p, 'blocks', 1) > .5):                # plays mainly in defence
            a['def'] += 6; a['con'] += 4; a['fo'] += 2
            for k in ('pre', 'loin', 'six', 'aile', 'dri'): a[k] -= 5
            p['spec'] = True
    main = MAIN[fam]; have = sum(a[k] * w for k, w in main.items()) / sum(main.values())         # the weighted mean of the main attributes is the rating
    lift = 0 if p.get('spec') else o - have
    for k in a:
        v = a[k] + lift * (1 if k in main else .5)
        a[k] = int(round(clamp(96 + (v - 96) * .4 if v > 96 else v, 28, 99)))
    return a

def card(p, a):
    if p['pos'] == 'GK': c = [a['ref'], a['pla'], a['det'], a['duel'], a['m7'], a['rel']]
    else:
        best = {'W': a['aile'] * .7 + a['six'] * .3, 'P': a['six'], 'B': a['loin'] * .65 + a['six'] * .35, 'C': (a['loin'] + a['six']) / 2}[FAMILY[p['pos']]]
        c = [a['vit'] * .6 + a['acc'] * .4, best * .45 + a['pre'] * .3 + a['pui'] * .25, a['pas'] * .55 + a['vis'] * .45, a['dri'] * .6 + a['pre'] * .4,
             max(a['def'] * .62 + a['con'] * .19 + a['int'] * .19, a['def'] * .8 + a['con'] * .2), a['fo'] * .5 + a['end'] * .25 + a['det'] * .25]
    return [int(round(x)) for x in c]

def tags(p, a):
    if p['pos'] == 'GK': return (['star'] if p['ovr'] >= 88.5 else []) + (['sevenSpec'] if a['m7'] >= p['ovr'] + 4 else [])
    r = R[p['pid']]; out = ['star'] if p['ovr'] >= 88.5 else []
    for test, name in ((p.get('spec') or a['def'] >= p['ovr'] + 8, 'defSpec'), (r.get('sevenGoals', 0) >= 1 and r['n'] >= 4, 'sevenSpec'), (a['loin'] >= p['ovr'] + 5 and FAMILY[p['pos']] in 'BC', 'shooter9m'),
                       (a['pas'] + a['vis'] >= 2 * p['ovr'] + 13, 'playmaker'), (a['dri'] >= p['ovr'] + 6, '1v1'), (a['vit'] >= 88, 'fastbreak'), (a['pui'] >= 91, 'powerful'), (a['det'] >= 89, 'jumper')):
        if test and len(out) < 4: out.append(name)
    return out

# ---------------------------------------------------------------- kits
rgb = lambda h: tuple(int(h[i:i + 2], 16) / 255 for i in (1, 3, 5))
def lum(h): return sum(w * (c / 12.92 if c <= .04045 else ((c + .055) / 1.055) ** 2.4) for w, c in zip((.2126, .7152, .0722), rgb(h)))
def contrast(a, b): x, y = sorted((lum(a), lum(b))); return (y + .05) / (x + .05)
def dist(a, b):
    (r, g, b1), (r2, g2, b2) = rgb(a), rgb(b); m = (r + r2) / 2
    return math.sqrt((2 + m) * (r - r2) ** 2 + 4 * (g - g2) ** 2 + (3 - m) * (b1 - b2) ** 2) / 3
GK_COLOURS = ['#b9e000', '#ff7a1a', '#6d35b5', '#13b5b1', '#f2478f', '#ffd21f', '#707782', '#101418', '#19a04b']
PATTERNS = ('plain', 'center', 'sides', 'sash', 'hoops', 'stripes', 'halves', 'gradient', 'chevron', 'shoulders')
def readable(shirt, options): return max(options, key=lambda c: min(contrast(shirt, c), 7) - .02 * options.index(c))
def kit(k, colours, fallback):
    k = {a: b for a, b in (k or {}).items() if b}
    shirt = (k.get('shirt') or fallback).lower(); others = [c for c in colours if dist(c, shirt) > .22] or ['#ffffff' if lum(shirt) < .4 else '#14181c']
    second = (k.get('shirt2') or (k['sleeves'] if k.get('sleeves') and dist(k['sleeves'], shirt) > .15 else others[0])).lower()
    pattern = k.get('pattern') if k.get('pattern') in PATTERNS else 'shoulders' if k.get('sleeves') and dist(k['sleeves'], shirt) > .15 else 'sides'
    number = k.get('number') or readable(shirt, others + ['#ffffff', '#14181c'])
    if contrast(number, shirt) < 3: number = '#ffffff' if contrast('#ffffff', shirt) > contrast('#14181c', shirt) else '#14181c'
    return dict(shirt=shirt, shirt2=second, accent=(k.get('accent') or others[-1]).lower(), shorts=(k.get('shorts') or shirt).lower(), socks=(k.get('socks') or k.get('shorts') or shirt).lower(), number=number.lower(), pattern=pattern)
def kits(t):
    raw = t.get('kits') or {}; col = [c.lower() for c in t['colors']]
    home = kit(raw.get('home'), col, col[0]); away = kit(raw.get('away'), col, '#ffffff' if lum(home['shirt']) < .45 else (next((c for c in col if lum(c) < .3), '#1b2430')))
    if dist(home['shirt'], away['shirt']) < .3: away = kit(None, col, '#ffffff' if lum(home['shirt']) < .45 else next((c for c in col if dist(c, home['shirt']) > .35), '#1b2430'))
    pool = sorted(GK_COLOURS, key=lambda c: -min(dist(c, home['shirt']), dist(c, away['shirt']), .6 if c != '#101418' else .3) + zlib.crc32((t['id'] + c).encode()) % 100 / 900)
    def plain(c): n = '#ffffff' if contrast('#ffffff', c) > 2.6 else '#14181c'; return dict(shirt=c, shirt2='#14181c', accent=n, shorts='#14181c' if c != '#101418' else c, socks=c, number=n, pattern='sides')
    return dict(home=home, away=away, gk=plain(pool[0]), gkAway=plain(next(c for c in pool[1:] if dist(c, pool[0]) > .3)))

# ---------------------------------------------------------------- output
players_out = {}
for pid, p in people.items():
    if pid not in team_of: continue
    a = attributes(p); est = []
    H, W = SIZE[p['pos']]
    if p['hand'] is None: p['hand'] = 'L' if p['pos'] in ('RB', 'RW') else 'R'; est.append('hand')
    if p['height'] is None: p['height'] = H; est.append('height')
    if p['weight'] is None: p['weight'] = int(round(W + (p['height'] - H) * .8)); est.append('weight')
    if p['born'] is None: p['born'] = '1998-07-01'; est.append('born')
    players_out[pid] = dict(first=p['first'], last=p['last'], label=p['last'], nat=p['nat'], pos=p['pos'], pos2=p['pos2'][:2], hand=p['hand'], born=p['born'], height=p['height'], weight=p['weight'],
                            ovr=int(round(p['ovr'])), card=card(p, a), a=a, tags=tags(p, a), look=None, **({'est': est} if est else {}))
def ratings(roster):
    P = [people[x['p']] for x in roster]; best = lambda f: sorted((q['ovr'] for q in P if f(q)), reverse=True)
    pos = lambda k: (best(lambda q: q['pos'] == k) + best(lambda q: k in q['pos2']) + [62, 62])[:2]
    line = [pos(k)[0] * .7 + pos(k)[1] * .3 for k in POS[1:]]; gk = pos('GK')[0] * .8 + pos('GK')[1] * .2
    att = st.mean(line); d = sorted((players_out[q['pid']]['a']['def'] + 3 for q in P if q['pos'] != 'GK'), reverse=True)
    dfn = st.mean(d[:7]) * .5 + att * .5
    return dict(ovr=int(round(att * .55 + dfn * .2 + gk * .25)), att=int(round(att)), **{'def': int(round(dfn))}, gk=int(round(gk)))
teams_out = []
steals = {}
for tid, t in teams.items():
    raw = t['raw']; used, roster = set(), []
    for p, src in t['squad']:
        if any(x['p'] == p['pid'] for x in roster): continue
        n = src.get('num')
        if not n or n in used: n = next(k for k in ([1, 12, 16] if p['pos'] == 'GK' else []) + list(range(2, 99)) if k not in used)
        used.add(n); roster.append(dict(p=p['pid'], num=int(n)))
    roster.sort(key=lambda x: x['num'])
    names = defaultdict(list)
    for x in roster: names[players_out[x['p']]['last']].append(x['p'])
    for same_name in names.values():
        if len(same_name) > 1:
            for q in same_name: players_out[q]['label'] = players_out[q]['first'][0] + '. ' + players_out[q]['last']
    steals[tid] = sum(R[x['p']].get('steals', 0) for x in roster)
    teams_out.append(dict(id=tid, name=raw['name'], short=raw['short'], abbr=raw['abbr'], kind=raw['kind'], country=raw['country'], city=raw.get('city') or '', coach=raw.get('coach') or '', arena=raw.get('arena') if (raw.get('arena') or {}).get('capacity') else None,
                          colors=[c.lower() for c in raw['colors']], kits=kits(raw), ratings=ratings(roster), defence='6-0', roster=roster))
for ids in ([t['id'] for t in teams_out if t['kind'] == 'club'],):      # the clubs that steal the most balls defend higher
    top = sorted(ids, key=lambda k: -steals[k])
    for t in teams_out:
        if t['id'] in top[:4]: t['defence'] = '3-2-1'
        elif t['id'] in top[4:14]: t['defence'] = '5-1'
def grouped(src):
    g = defaultdict(list)
    for t in RAW[src]['teams']: g[t['group']].append(t['id'])
    return dict(sorted(g.items()))
leagues = [dict(id='starligue', name='Daikin StarLigue', country='FRA', format='league', teams=[t['id'] for t in RAW['lnh']['teams']]),
           dict(id='hbl', name='Handball-Bundesliga', country='GER', format='league', teams=[t['id'] for t in RAW['hbl']['teams']]),
           dict(id='ehfcl', name='Ligue des champions', format='groups', teams=[t['id'] for t in RAW['ehfcl']['teams']], groups=grouped('ehfcl')),
           dict(id='wc2027', name='Championnat du monde 2027', country='GER', format='groups', teams=[t['id'] for t in RAW['nations']['teams']], groups=grouped('nations'))]
db = dict(version=1, season='2026-27', leagues=leagues, teams=teams_out, players=players_out)
out = ROOT / 'public/data/db.json'; out.parent.mkdir(parents=True, exist_ok=True)
out.write_text(json.dumps(db, ensure_ascii=False, separators=(',', ':')))
if __name__ == '__main__':
    print(len(teams_out), 'teams', len(players_out), 'players', out.stat().st_size // 1024, 'kB')
    ranked = sorted(players_out.items(), key=lambda kv: -people[kv[0]]['ovr'])
    for pos in POS: print(pos, ', '.join(f"{p['last']} {p['ovr']}" for _, p in [kv for kv in ranked if kv[1]['pos'] == pos][:10]))
    for kind in ('club', 'nation'): print(kind, ', '.join(f"{t['short']} {t['ratings']['ovr']}" for t in sorted((t for t in teams_out if t['kind'] == kind), key=lambda t: -t['ratings']['ovr'])))
