import math, statistics
from collections import defaultdict
from pitch import *


def build_columns(parts, pages):
    """pour chaque mesure globale : liste triee de (x, t) des onsets"""
    cols = {}
    for pg in pages:
        for j in range(pg['n']):
            gm = pg['first'] + j
            acc = defaultdict(list)
            for p in parts:
                m = p['measures'][gm - 1]
                for v in m['voices']:
                    for e in v:
                        if e['k'] == 'N':
                            acc[round(e['t'], 4)].append(e['o']['x'])
            lst = sorted((statistics.median(xs), t) for t, xs in acc.items())
            cols[gm] = lst
    return cols


def measure_of_x(pg, x):
    b = pg['ev']['staves'][0]['bounds']
    for j in range(len(b) - 1):
        if x < b[j + 1]: return j
    return len(b) - 2


def time_at(cols_m, x, center_offset=2.0):
    if not cols_m: return 0.0
    best = min(cols_m, key=lambda c: abs(c[0] + center_offset - x))
    return best[1]


def staff_for_marking(staves, y, below_off=8.0, above_off=-4.0):
    best = None; bd = 1e9; pl = 'below'
    for s in staves:
        d = abs(y - (s['ybot'] + below_off))
        if d < bd: best, bd, pl = s, d, 'below'
        d2 = abs(y - (s['ytop'] + above_off)) + 2.0
        if d2 < bd: best, bd, pl = s, d2, 'above'
    return best, pl


def collect_extras(parts, pages):
    cols = build_columns(parts, pages)
    for p in parts:
        for m in p['measures']:
            m['dirs'] = []
    for pg in pages:
        ev = pg['ev']; staves = ev['staves']; glyphs = ev['glyphs']
        b = staves[0]['bounds']
        # --- nuances
        for g in glyphs:
            if g['cp'] in DYN:
                s, pl = staff_for_marking(staves, g['y'] - 3)
                w = g['bbox'][2] - g['bbox'][0]
                cx = g['bbox'][0] + w / 2
                j = measure_of_x(pg, cx)
                gm = pg['first'] + j
                t = time_at(cols[gm], cx, 2.0)
                parts[s['idx']]['measures'][gm - 1]['dirs'].append(dict(t=t, kind='dyn', val=DYN[g['cp']], place=pl))
        # --- soufflets
        lines = [dict(a=(l[0], l[1]), b=(l[2], l[3])) for l in ev['pg']['sl']]
        used = set()
        hairs = []
        for i, l1 in enumerate(lines):
            if i in used: continue
            done = False
            for k, l2 in enumerate(lines):
                if k <= i or k in used: continue
                for pa in (l1['a'], l1['b']):
                    for pb in (l2['a'], l2['b']):
                        if abs(pa[0] - pb[0]) < 0.35 and abs(pa[1] - pb[1]) < 0.35:
                            qa = l1['b'] if pa is l1['a'] else l1['a']
                            qb = l2['b'] if pb is l2['a'] else l2['a']
                            if abs(qa[0] - qb[0]) < 0.8 and abs(qa[1] - qb[1]) > 0.1:
                                used.add(i); used.add(k)
                                wide_x = (qa[0] + qb[0]) / 2; wy = (qa[1] + qb[1]) / 2
                                hairs.append(dict(apex_x=pa[0], wide_x=wide_x, y=(pa[1] + wy) / 2, open=abs(qa[1] - qb[1])))
                                done = True; break
                    if done: break
                if done: break
        for h in hairs:
            cresc = h['wide_x'] > h['apex_x']
            xl = min(h['apex_x'], h['wide_x']); xr = max(h['apex_x'], h['wide_x'])
            s, pl = staff_for_marking(staves, h['y'], below_off=4.5)
            si = s['idx']
            part = parts[si]
            continues_in = xl < ev['hdr'][si]['hdr_end'] + 14 and pg['pi'] > 0
            jl = measure_of_x(pg, xl + 0.01); jr = measure_of_x(pg, xr - 0.5)
            gl = pg['first'] + jl; gr = pg['first'] + jr
            tl = time_at(cols[gl], xl, 0.0) if not continues_in else 0.0
            last_col_x = cols[gr][-1][0] if cols[gr] else 0
            if xr > last_col_x + 8:
                tr = 4.0
            else:
                tr = time_at(cols[gr], xr, 0.0)
            typ = 'crescendo' if cresc else 'diminuendo'
            hid = (pg['pi'], si, round(xl))
            part['measures'][gl - 1]['dirs'].append(dict(t=tl, kind='wedge', typ=typ, op='start', place=pl, id=hid))
            part['measures'][gr - 1]['dirs'].append(dict(t=tr, kind='wedge', typ=typ, op='stop', place=pl, id=hid))
        # --- textes
        vs = staves[23]
        syl = []; words = []
        for t in ev['pg']['text']:
            if t['font'] == 'Tahoma' and abs(t['size'] - 6.0) < 0.1 and t['x'] > 75:
                if vs['ybot'] + 3 < t['y'] < vs['ybot'] + 28:
                    syl.append(t)
        if syl:
            ys = defaultdict(int)
            for t in syl: ys[round(t['y'], 1)] += 1
            ly = max(ys, key=ys.get)
            for t in syl:
                if abs(t['y'] - ly) > 1.0:
                    words.append(t)
            syl = [t for t in syl if abs(t['y'] - ly) <= 1.0]
        for t in words:
            cx = (t['bbox'][0] + t['bbox'][2]) / 2
            j = measure_of_x(pg, cx); gm = pg['first'] + j
            parts[23]['measures'][gm - 1]['dirs'].append(dict(t=time_at(cols[gm], cx, 2.0), kind='words', val=t['txt'], place='below'))
        pg['syl'] = syl
    return cols


def attach_lyrics(parts, pages):
    for pg in pages:
        ev = pg['ev']
        syl = sorted(pg.get('syl', []), key=lambda t: t['x'])
        if not syl: continue
        hy = [l for l in ev['pg']['hl'] if abs(l[4] - 0.3) < 0.02]
        chords = sorted([c for c in ev['chords'] if c['staff'] == 23], key=lambda c: c['x'])
        pairs = []
        for t in syl:
            tx0, tx1 = t['bbox'][0], t['bbox'][2]
            cx = (tx0 + tx1) / 2
            best = None; bd = 1e9
            for c in chords:
                ccx = c['x'] + 2.0
                dd = min(abs(ccx - cx), abs(ccx - tx0) * 1.2)
                if dd < bd: best, bd = c, dd
            pairs.append((t, best, bd))
        n = len(pairs)
        join = [False] * n
        for i in range(n - 1):
            a = pairs[i][0]; b2 = pairs[i + 1][0]
            xa = a['bbox'][2]; xb = b2['bbox'][0]
            for l in hy:
                lx = (l[0] + l[2]) / 2
                if xa - 3 < lx < xb + 3 and abs(l[1] - (a['y'] - 1.6)) < 1.5:
                    join[i] = True; break
        for i, (t, c, d) in enumerate(pairs):
            prev = join[i - 1] if i > 0 else False
            nxt = join[i]
            syll = 'middle' if prev and nxt else 'end' if prev else 'begin' if nxt else 'single'
            if c is not None and 'lyric' not in c:
                c['lyric'] = dict(text=t['txt'], syllabic=syll)
            else:
                pg.setdefault('lost_lyric', []).append(t['txt'])


def attach_articulations(parts, pages):
    for pg in pages:
        ev = pg['ev']
        chords = ev['chords']
        for g in ev['glyphs']:
            kind = {CP['ACC_A']: 'accent', CP['ACC_B']: 'accent', CP['MARC_A']: 'strong-accent', CP['MARC_B']: 'strong-accent', CP['FERM']: 'fermata'}.get(g['cp'])
            if not kind: continue
            cx = (g['bbox'][0] + g['bbox'][2]) / 2
            best = None; bd = 1e9
            for c in chords:
                ccx = c['x'] + 1.9
                if abs(ccx - cx) > 3.2: continue
                ys = [h['y'] for h in c['heads']]
                dy = min(abs(g['y'] - y) for y in ys)
                lim = 30 if kind == 'fermata' else 16
                if dy < lim and abs(ccx - cx) + 0.2 * dy < bd: best, bd = c, abs(ccx - cx) + 0.2 * dy
            if best is not None:
                best.setdefault('artic', {})[kind] = 'above' if g['cp'] in (CP['ACC_A'], CP['MARC_A'], CP['FERM']) else 'below'
            else:
                pg.setdefault('lost_art', []).append((kind, round(cx), round(g['y'])))


def attach_slurs(slurs):
    for s in slurs:
        s['a'].setdefault('slur_out', []).append(s)
        s['b'].setdefault('slur_in', []).append(s)
