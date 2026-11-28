import json, math, sys
from collections import defaultdict, Counter
from extract import *

PAGE_FIRST_MEASURE = []  # numero de la premiere mesure de chaque page


def poly_beams(pg):
    beams = []
    for f in pg['fills']:
        if f['type'] == 'f' and f['kinds'] == ['l', 'l', 'l', 'l'] and f['rect'][3] - f['rect'][1] < 14 and f['rect'][2] - f['rect'][0] > 2:
            pts = f['pts']
            # 8 points (4 segments, chaque point 2 fois); uniques
            uniq = []
            for p in pts:
                if not any(abs(p[0] - q[0]) < 0.01 and abs(p[1] - q[1]) < 0.01 for q in uniq):
                    uniq.append(p)
            if len(uniq) != 4:
                continue
            xs = sorted(uniq, key=lambda p: p[0])
            left, right = xs[:2], xs[2:]
            yl = sum(p[1] for p in left) / 2; yr = sum(p[1] for p in right) / 2
            beams.append(dict(x0=xs[0][0], x1=xs[3][0], yl=yl, yr=yr))
    return beams


def beam_y(b, x):
    t = (x - b['x0']) / max(1e-6, b['x1'] - b['x0'])
    return b['yl'] + (b['yr'] - b['yl']) * t


def ledger_ok(staff, y, x0, x1, ledgers):
    top, bot = staff['ytop'], staff['ybot']
    if top - 0.8 <= y <= bot + 0.8:
        return True
    if y < top:
        need = int((top - y) / SP + 0.02)
        ref = top; sgn = -1
    else:
        need = int((y - bot) / SP + 0.02)
        ref = bot; sgn = 1
    if need == 0:
        return True
    for k in range(1, need + 1):
        yk = ref + sgn * k * SP
        if not any(abs(l[0] - yk) < 0.5 and l[1] < x1 + 0.5 and l[2] > x0 - 0.5 for l in ledgers):
            return False
    return True


def assign_staff(staves, y, x0, x1, ledgers):
    cands = sorted(staves, key=lambda s: abs(y - s['ymid']))
    for s in cands[:4]:
        if ledger_ok(s, y, x0, x1, ledgers):
            return s
    return cands[0]


def parse_page(pi, keysigs=None, clefs=None):
    pg = P[pi]
    staves = find_staves(pg)
    glyphs = pg['glyphs']
    stems = [dict(x=l[0], ya=l[1], yb=l[3]) for l in pg['vl'] if abs(l[4] - 0.36) < 0.02]
    ledgers = [(l[1], min(l[0], l[2]), max(l[0], l[2])) for l in pg['hl'] if abs(l[4] - 0.48) < 0.02 and l[2] - l[0] < 14]
    beams = poly_beams(pg)
    # clefs
    out = []
    for s in staves:
        sc = dict(staff=s, clef=None, nsharps=0, ts=None, chords=[], rests=[], hdr_end=None)
        out.append(sc)
    cl = [g for g in glyphs if g['cp'] in CLEFS and g['x'] < staves[0]['bounds'][0] + 12]
    for g in cl:
        s = staff_of(staves, g['y'] if g['cp'] != CP['PERC'] else g['y'])
        o = out[s['idx']]
        o['clef'] = CLEFS[g['cp']]; o['clef_x'] = g['x']; o['clef_y'] = g['y']
    ts = [g for g in glyphs if g['cp'] == CP['TS4']]
    for g in ts:
        s = staff_of(staves, g['y'])
        out[s['idx']]['ts'] = g['x']
    # key signature : dieses entre clef et (ts ou ... )
    for o in out:
        s = o['staff']
        cx = o['clef_x']
        if o['ts'] is not None:
            lim = o['ts'] - 1
        else:
            lim = cx + 40
        ks = sorted([g for g in glyphs if g['cp'] == CP['SHARP'] and cx < g['x'] < lim and abs(staff_of(staves, g['y'])['idx'] - s['idx']) == 0], key=lambda g: g['x'])
        # garder la suite a pas regulier
        n = 0; last = None
        for g in ks:
            if last is None and g['x'] - cx < 14: n += 1; last = g['x']
            elif last is not None and g['x'] - last < 4.5: n += 1; last = g['x']
            else: break
        o['nsharps'] = n
        if o['ts'] is not None:
            o['hdr_end'] = o['ts'] + 5
        else:
            o['hdr_end'] = (last + 4) if last else cx + 9
    return pg, staves, out, glyphs, stems, ledgers, beams


if __name__ == "__main__" and len(sys.argv)==1:
    for pi in range(8):
        pg, staves, out, *_ = parse_page(pi)
        print(pi + 1, [(o['clef'], o['nsharps'], round(o['hdr_end'] - o['clef_x'], 1)) for o in out])


def extract_events(pi):
    pg, staves, out, glyphs, stems, ledgers, beams = parse_page(pi)
    # noteheads
    heads = []
    for g in glyphs:
        if g['cp'] in NOTEHEAD or g['cp'] in PERC_HEAD:
            x0, y0, x1, y1 = g['bbox']
            s = assign_staff(staves, g['y'], x0, x1, ledgers)
            if g['x'] < out[s['idx']]['hdr_end'] - 1: continue
            heads.append(dict(g=g, x0=x0, x1=x1, y=g['y'], staff=s['idx'], kind=NOTEHEAD.get(g['cp']) or PERC_KIND[g['cp']], cp=g['cp'], stem=None, acc=None, dots=0))
    # dédoublonnage : même glyphe dessiné deux fois au même endroit
    seen, uniq = set(), []
    for h in heads:
        k = (h['staff'], h['cp'], round(h['x0'], 1), round(h['y'], 1))
        if k in seen: continue
        seen.add(k); uniq.append(h)
    heads = uniq
    # stems
    for st in stems:
        st['lo'] = min(st['ya'], st['yb']); st['hi'] = max(st['ya'], st['yb']); st['heads'] = []
    for h in heads:
        best = None; bd = 9
        for st in stems:
            if not (st['lo'] - 0.9 <= h['y'] <= st['hi'] + 0.9): continue
            d1 = abs(st['x'] - (h['x0'] + 0.2)); d2 = abs(st['x'] - (h['x1'] - 0.2))
            d = min(d1, d2)
            if d < 0.7 and d < bd: best, bd = st, d
        if best is not None:
            h['stem'] = best; best['heads'].append(h)
            h['side'] = 'down' if abs(best['x'] - (h['x0'] + 0.2)) < abs(best['x'] - (h['x1'] - 0.2)) else 'up'
    # accidentals
    accs = [g for g in glyphs if g['cp'] in (CP['SHARP'], CP['NAT'])]
    usedacc = set()
    for h in sorted(heads, key=lambda h: h['x0']):
        o = out[h['staff']]
        cands = [a for a in accs if id(a) not in usedacc and abs(a['y'] - h['y']) < 0.8 and 0 < h['x0'] - a['x'] < 10 and a['x'] > o['hdr_end'] - 3]
        if cands:
            a = max(cands, key=lambda a: a['x'])
            h['acc'] = 'sharp' if a['cp'] == CP['SHARP'] else 'natural'; usedacc.add(id(a))
    # dots
    dots = [g for g in glyphs if g['cp'] == CP['DOT']]
    # rests
    rests = []
    for g in glyphs:
        if g['cp'] in RESTS:
            s = staff_of(staves, g['y'])
            if g['x'] < out[s['idx']]['hdr_end'] - 1: continue
            rests.append(dict(g=g, x0=g['bbox'][0], x1=g['bbox'][2], y=g['y'], staff=s['idx'], dur=RESTS[g['cp']], dots=0))
    usedot = set()
    def attach_dots(items, ylim):
        for it in sorted(items, key=lambda i: i['x1']):
            ds = sorted([d for d in dots if id(d) not in usedot and 0 < d['x'] - it['x1'] < 8 and abs(d['y'] - it['y']) < ylim and staff_of(staves, d['y'])['idx'] == it['staff']], key=lambda d: d['x'])
            # un seul point juste apres, un second plus loin (double pointe)
            cur = it['x1']; n = 0
            for d in ds:
                if d['x'] - cur < 5.5 and abs(d['y'] - it['y']) < ylim:
                    n += 1; usedot.add(id(d)); cur = d['x'] + 1.2
            it['dots'] = n
    attach_dots(heads, 2.2)
    attach_dots(rests, 4.5)
    # chords
    chords = []
    stemless = [h for h in heads if h['stem'] is None]
    for st in stems:
        if st['heads']:
            hs = st['heads']
            nhx = [h['x0'] for h in hs]
            up = hs[0]['side'] == 'up'
            ys = [h['y'] for h in hs]
            tip = st['lo'] if up else st['hi']
            # si le tip est du cote des tetes, c'est l'autre extremite
            if up:
                tip = st['lo']
            else:
                tip = st['hi']
            chords.append(dict(heads=hs, stem=st, up=up, tip=tip, x=min(h['x0'] for h in hs), staff=hs[0]['staff']))
    # tetes sans hampe : regrouper par colonne x
    sl = sorted(stemless, key=lambda h: (h['staff'], h['x0']))
    cur = []
    for h in sl:
        if cur and cur[-1]['staff'] == h['staff'] and abs(h['x0'] - cur[-1]['x0']) < 5.2:
            cur.append(h)
        else:
            if cur: chords.append(dict(heads=cur, stem=None, up=None, tip=None, x=min(c['x0'] for c in cur), staff=cur[0]['staff']))
            cur = [h]
    if cur: chords.append(dict(heads=cur, stem=None, up=None, tip=None, x=min(c['x0'] for c in cur), staff=cur[0]['staff']))
    # duree
    for c in chords:
        hs = c['heads']
        kinds = {h['kind'] for h in hs}
        kind = 'whole' if 'whole' in kinds else 'half' if 'half' in kinds else 'black'
        c['kind'] = kind
        nb = 0; nf = 0
        if c['stem'] is not None:
            sx = c['stem']['x']; tip = c['tip']
            inward = 1 if c['up'] else -1  # direction vers les tetes (y croissant si hampe vers le haut)
            nbm = 0
            for b in beams:
                if b['x0'] - 0.4 <= sx <= b['x1'] + 0.4:
                    d = (beam_y(b, sx) - tip) * inward
                    if -1.2 < d < 11: nbm += 1
            nb = nbm
            for g in glyphs:
                if g['cp'] in (CP['FLAGUP'], CP['FLAGDN']) and abs(g['x'] - sx) < 1.2 and abs(g['y'] - tip) < 2.5:
                    nf += 1
        c['beams'] = nb; c['flags'] = nf
        base = {'whole': 4.0, 'half': 2.0}.get(kind)
        if base is None:
            base = 1.0 / (2 ** (nb + nf)) * 1.0 if (nb + nf) > 0 else 1.0
        nd = max(h['dots'] for h in hs)
        c['nd'] = nd
        c['dur'] = base * (2 - 0.5 ** nd)
        c['base'] = base
    return dict(pg=pg, staves=staves, hdr=out, chords=chords, rests=rests, heads=heads, beams=beams, glyphs=glyphs, stems=stems)


def measure_index(bounds, hdr_end, x):
    for j in range(len(bounds) - 1):
        lo = bounds[j] if j > 0 else -1e9
        if x < bounds[j + 1]:
            return j
    return len(bounds) - 2


def summarize(pi):
    ev = extract_events(pi)
    staves = ev['staves']
    res = {}
    for s in staves:
        b = s['bounds']
        nm = len(b) - 1
        per = [dict(items=[]) for _ in range(nm)]
        for c in ev['chords']:
            if c['staff'] == s['idx']:
                per[measure_index(b, 0, c['x'])]['items'].append(('N', c['x'], c['dur'], c))
        for r in ev['rests']:
            if r['staff'] == s['idx']:
                per[measure_index(b, 0, r['x0'])]['items'].append(('R', r['x0'], r['dur'] * (2 - 0.5 ** r['dots']), r))
        res[s['idx']] = per
    return ev, res


if __name__ == '__main__' and len(sys.argv) > 1 and sys.argv[1] == 'sums':
    tot = 0; bad = 0
    for pi in range(8):
        ev, res = summarize(pi)
        for sidx, per in res.items():
            for j, m in enumerate(per):
                s = sum(i[2] for i in m['items'])
                # rest 4 = whole measure
                tot += 1
                if abs(s - 4) > 1e-6:
                    bad += 1
                    print('p%d staff%d m%d sum=%.3f' % (pi + 1, sidx, j + 1, s), [(i[0], round(i[1]), round(i[2], 3)) for i in sorted(m['items'], key=lambda i: i[1])])
    print(bad, '/', tot)
