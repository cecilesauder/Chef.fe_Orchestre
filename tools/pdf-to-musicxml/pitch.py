import sys, math
from collections import defaultdict
from model import *

STEP_SEMI = [0, 2, 4, 5, 7, 9, 11]


def head_d(ev, h):
    s = ev['staves'][h['staff']]
    clef = ev['hdr'][h['staff']]['clef']
    if clef == 'PERC':
        return None
    pos = round((s['ybot'] - h['y']) / HALF)
    return DBOT[clef] + pos


def curves_of(ev):
    cv = []
    for f in ev['pg']['fills']:
        if f['type'] in ('fs', 'f') and f['kinds'] == ['c', 'c']:
            pts = f['pts']
            lx = min(pts, key=lambda p: p[0]); rx = max(pts, key=lambda p: p[0])
            cv.append(dict(l=lx, r=rx, rect=f['rect']))
    return cv


def match_head(ev, tip, heads, side):
    best = None; bd = 1e9
    for h in heads:
        cx = (h['x0'] + h['x1']) / 2
        dx = abs(tip[0] - cx); dy = abs(tip[1] - h['y'])
        if dx < 5.5 and dy < 7.5:
            c = dx + 0.6 * dy
            if c < bd: best, bd = h, c
    return best


def link_curves(pages):
    """Ajoute h['tie_to'], h['tie_from'], et des listes de ligatures (slurs) {a: chord, b: chord}"""
    slurs = []
    pend_out = {}   # staff -> list of (head, chord_of_head)
    for page in pages:
        ev = page['ev']
        for h in ev['heads']:
            h['d'] = head_d(ev, h)
        # accord de chaque tete
        chord_of = {}
        for c in ev['chords']:
            for h in c['heads']: chord_of[id(h)] = c
        page['chord_of'] = chord_of
        cvs = curves_of(ev)
        out_now = defaultdict(list); in_now = defaultdict(list)
        x_start = {s['idx']: ev['hdr'][s['idx']]['hdr_end'] for s in ev['staves']}
        x_end = ev['staves'][0]['bounds'][-1]
        for cv in cvs:
            ha = match_head(ev, cv['l'], ev['heads'], 'l')
            hb = match_head(ev, cv['r'], ev['heads'], 'r')
            if ha is not None and hb is not None and ha is not hb and ha['staff'] == hb['staff']:
                ca = chord_of[id(ha)]; cb = chord_of[id(hb)]
                if ca is cb: continue
                common = [(x, y) for x in ca['heads'] for y in cb['heads'] if x['d'] is not None and x['d'] == y['d']]
                if common and abs(cv['l'][1] - cv['r'][1]) < 4 and False:
                    pass
                # tie si memes hauteurs, que la courbe soit plate et que cb suive ca
                if common:
                    # choisir la paire dont la tete est la plus proche des pointes
                    a2 = min([x for x, y in common], key=lambda h: abs(h['y'] - cv['l'][1]))
                    b2 = [y for x, y in common if x is a2][0]
                    a2['tie_to'] = b2; b2['tie_from'] = a2
                else:
                    slurs.append(dict(a=ca, b=cb, staff=ha['staff'], page=page['pi'], pages=1))
            elif ha is not None and hb is None and cv['r'][0] > x_end - 14:
                out_now[ha['staff']].append((ha, cv))
            elif hb is not None and ha is None and cv['l'][0] < x_start[hb['staff']] + 14:
                in_now[hb['staff']].append((hb, cv))
        # raccord avec la page precedente
        for s, ins in in_now.items():
            outs = pend_out.get(s, [])
            for hb, cv in ins:
                cb = chord_of[id(hb)]
                matched = None
                for k, (ha, cva, ca) in enumerate(outs):
                    if ha['d'] is not None and ha['d'] == hb['d']:
                        matched = (k, ha, 'tie'); break
                if matched is None:
                    # liaison de phrasé : une courbe sortante restante dont aucun d ne correspond
                    for k, (ha, cva, ca) in enumerate(outs):
                        if not any(x['d'] == hb['d'] for x in ca['heads']):
                            matched = (k, ha, 'slur'); break
                if matched:
                    k, ha, kind = matched
                    ca = outs[k][2]
                    if kind == 'tie':
                        ha['tie_to'] = hb; hb['tie_from'] = ha
                    else:
                        slurs.append(dict(a=ca, b=cb, staff=s, page=page['pi'], pages=2))
                    outs.pop(k)
        pend_out = {}
        for s, lst in out_now.items():
            pend_out[s] = [(h, cv, chord_of[id(h)]) for h, cv in lst]
    return slurs


def apply_pitches(parts, pages):
    for sidx in range(len(parts)):
        # ordre chronologique : pages, puis mesures, puis x
        carry = {}
        for page in pages:
            ev = page['ev']; hdr = ev['hdr'][sidx]
            ns = hdr['nsharps']
            kalter = {}
            for l in KEY_LETTERS[:ns]:
                kalter[LETTER.index(l)] = 1
            per = page['res'][sidx]
            clef = hdr['clef']
            for j, m in enumerate(per):
                state = {}
                heads = [h for it in m['items'] if it[0] == 'N' for h in it[3]['heads']]
                heads.sort(key=lambda h: (round(h['x0'] / 3.0), -h['y']))
                for h in heads:
                    d = h.get('d')
                    if d is None:
                        h['step'] = None; continue
                    step = d % 7; octv = d // 7
                    if h['acc'] == 'sharp': alt = 1; state[d] = 1
                    elif h['acc'] == 'natural': alt = 0; state[d] = 0
                    elif d in state: alt = state[d]
                    elif h.get('tie_from') is not None and 'alter' in h['tie_from']: alt = h['tie_from']['alter']; state[d] = alt
                    else: alt = kalter.get(step, 0)
                    h['step'] = step; h['octave'] = octv; h['alter'] = alt
