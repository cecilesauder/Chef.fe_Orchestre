"""Extraction du conducteur vectoriel (MuseScore -> PDF) vers une structure Python.
Chaque page = un système. Pour chaque portée et chaque mesure : accords, silences, ligatures...
"""
import json, math
from collections import defaultdict

P = json.load(open('prims.json'))
SP = 2.979  # interligne en pt (taille Bravura 11.916 / 4)
HALF = SP / 2

CP = dict(
    brT=0xe003, brB=0xe004, G=0xe050, G8=0xe052, C=0xe05c, F=0xe062, PERC=0xe069, TS4=0xe084,
    xA=0xe0a7, xB=0xe0a8, xC=0xe0a9, DOT=0xe1e7, FLAGUP=0xe240, FLAGDN=0xe241, NAT=0xe261, SHARP=0xe262,
    ACC_A=0xe4a0, ACC_B=0xe4a1, MARC_A=0xe4ac, MARC_B=0xe4ad, FERM=0xe4c0,
    RW=0xe4e3, RH=0xe4e4, RQ=0xe4e5, R8=0xe4e6,
    p=0xe520, f=0xe522, ppp=0xe52a, pp=0xe52b, mp=0xe52c, mf=0xe52d, ff=0xe52f, fff=0xe530, fp=0xe534,
    WHOLE=0xf4bc, HALFH=0xf4bd, BLACK=0xf4be,
)
CLEFS = {CP['G']: 'G', CP['G8']: 'G8', CP['C']: 'C', CP['F']: 'F', CP['PERC']: 'PERC'}
NOTEHEAD = {CP['WHOLE']: 'whole', CP['HALFH']: 'half', CP['BLACK']: 'black'}
PERC_HEAD = {CP['xA'], CP['xB'], CP['xC']}
PERC_KIND = {CP['xA']: 'whole', CP['xB']: 'half', CP['xC']: 'black'}
RESTS = {CP['RW']: 4.0, CP['RH']: 2.0, CP['RQ']: 1.0, CP['R8']: 0.5}
DYN = {CP[k]: k for k in ('p', 'f', 'ppp', 'pp', 'mp', 'mf', 'ff', 'fff', 'fp')}

SHARP_ORDER = 'FCGDAEB'  # lettres des diese dans l'ordre de la signature


def find_staves(pg):
    ys = defaultdict(list)
    for x1, y1, x2, y2, w in pg['hl']:
        if abs(w - 0.39) < 0.03 or abs(w - 0.36) < 0.03:
            ys[round(y1, 2)].append((min(x1, x2), max(x1, x2)))
    rows = []
    for y, segs in sorted(ys.items()):
        if sum(b - a for a, b in segs) > 300:
            rows.append((y, sorted(segs)))
    groups, cur = [], []
    for y, s in rows:
        if cur and y - cur[-1][0] > 3.3:
            groups.append(cur); cur = []
        cur.append((y, s))
    if cur: groups.append(cur)
    staves = []
    for gi, g in enumerate(groups):
        segs = g[0][1]
        # fusionner segments contigus pour obtenir les bornes de mesure
        bounds = sorted(set([round(segs[0][0], 1)] + [round(b, 1) for a, b in segs]))
        nb = [bounds[0]]
        for b in bounds[1:]:
            if b - nb[-1] >= 15: nb.append(b)
        bounds = nb
        # recoller les segments (certains sont decoupes en 2 par les mesures)
        staves.append(dict(idx=gi, ytop=g[0][0], ybot=g[-1][0], nlines=len(g), bounds=bounds,
                           ymid=(g[0][0] + g[-1][0]) / 2))
    return staves


def staff_of(staves, y):
    best, bd = None, 1e9
    for s in staves:
        d = abs(y - s['ymid'])
        if d < bd: best, bd = s, d
    return best


def build_page(pi):
    pg = P[pi]
    staves = find_staves(pg)
    return pg, staves
