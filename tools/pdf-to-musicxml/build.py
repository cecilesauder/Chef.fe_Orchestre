import json, sys, math, itertools
from collections import defaultdict
from fractions import Fraction
from notes import *

DBOT = {'G': 30, 'G8': 23, 'F': 18, 'C': 24, 'PERC': 30}  # indice diatonique de la ligne du bas (C0=0)
KEY_LETTERS = 'FCGDAEB'
LETTER = 'CDEFGAB'


def hs(h):
    return h['x0']


def detect_tuplets(ev, per):
    """Retourne {id(chord): (actual, normal)}"""
    pg = ev['pg']
    tup = {}
    nums = [t for t in pg['text'] if abs(t['size'] - 5.4) < 0.1 and t['txt'].isdigit()]
    for t in nums:
        n = int(t['txt'])
        s = staff_of(ev['staves'], t['y'])
        ch = sorted([c for c in ev['chords'] if c['staff'] == s['idx']], key=lambda c: c['x'])
        # fenetre de n accords consecutifs de meme duree dont le centre est au plus pres du chiffre
        best = None; bd = 1e9
        for i in range(0, len(ch) - n + 1):
            w = ch[i:i + n]
            if len({round(c['dur'], 4) for c in w}) != 1 and len({round(c['base'], 4) for c in w}) != 1: continue
            cx = (w[0]['x'] + w[-1]['x']) / 2 + 2
            d = abs(cx - t['x'])
            if d < bd: best, bd = w, d
        if best:
            nominal = sum(c['dur'] for c in best)
            normal = 1
            # puissance de 2 la plus proche en dessous du total nominal exprime en unites de base
            unit = best[0]['dur']
            ratio_units = n
            pw = 2 ** int(math.floor(math.log2(n)))
            for c in best:
                tup[id(c)] = (n, pw)
    return tup


def beats(c, tup):
    d = c['dur']
    if id(c) in tup:
        a, nrm = tup[id(c)]
        d = d * nrm / a
    return d


def assign_voices(items):
    """items : liste de dict(kind='N'|'R', x, dur, up).  Retourne liste de voix (index) ou None."""
    n = len(items)
    order = sorted(range(n), key=lambda i: (items[i]['x'], 0 if items[i].get('up') else 1))
    # essai 1 voix
    def ok_single():
        t = 0
        for i in sorted(range(n), key=lambda i: items[i]['x']):
            t += items[i]['dur']
        return abs(t - 4) < 1e-6 or (t < 4 + 1e-6 and n > 0 and False)
    if ok_single():
        return [0] * n
    best = [None, 1e9]
    sys.setrecursionlimit(10000)

    def rec(k, times, assign, onsets, cost):
        if cost >= best[1]: return
        if k == len(order):
            # chaque voix : somme == 4 (ou 0 si absente)
            ok = all(abs(t - 4) < 1e-6 or t == 0 for t in times)
            if not ok: return
            nv = sum(1 for t in times if t > 0)
            c = cost + 0.1 * nv
            if c < best[1]:
                best[0] = list(assign); best[1] = c
            return
        i = order[k]
        it = items[i]
        for v in range(len(times)):
            if times[v] + it['dur'] > 4 + 1e-6: continue
            on = times[v]
            # coherence x / temps avec les autres voix (chords uniquement)
            bad = False
            if it['kind'] == 'N':
                for j, ov in onsets.items():
                    o = items[j]
                    if assign[j] != v and o['kind'] == 'N':
                        same_x = abs(o['x'] - it['x']) < 2.0
                        same_t = abs(ov - on) < 1e-6
                        if same_x != same_t:
                            # tolere : autre temps mais x proche (accord decale) -> faux
                            bad = True; break
            if bad: continue
            c = cost
            # preference direction de hampe : voix 0 = hampes vers le haut, voix 1 = vers le bas
            if it['kind'] == 'N' and it.get('up') is not None:
                if (v == 0) != bool(it['up']): c += 0.3
            # changement de voix
            times2 = list(times); times2[v] += it['dur']
            assign[i] = v; onsets[i] = on
            rec(k + 1, times2, assign, onsets, c)
            del assign[i]; del onsets[i]
    rec(0, [0.0, 0.0], {}, {}, 0.0)
    if best[0] is None:
        # 3 voix
        best2 = [None, 1e9]
        def rec3(k, times, assign, onsets, cost):
            if cost >= best2[1]: return
            if k == len(order):
                if all(abs(t - 4) < 1e-6 or t == 0 for t in times):
                    best2[0] = dict(assign); best2[1] = cost
                return
            i = order[k]; it = items[i]
            for v in range(3):
                if times[v] + it['dur'] > 4 + 1e-6: continue
                on = times[v]
                t2 = list(times); t2[v] += it['dur']
                assign[i] = v; onsets[i] = on
                rec3(k + 1, t2, assign, onsets, cost + 0.1 * v)
                del assign[i]; del onsets[i]
        rec3(0, [0.0] * 3, {}, {}, 0.0)
        best = best2
        if best[0] is None: return None
    return [best[0][i] for i in range(n)]


if __name__ == '__main__':
    bad = 0; tot = 0; multi = 0
    for pi in range(8):
        ev, res = summarize(pi)
        tup = detect_tuplets(ev, res)
        for sidx, per in res.items():
            for j, m in enumerate(per):
                items = []
                for kind, x, dur, o in m['items']:
                    d = beats(o, tup) if kind == 'N' else dur
                    items.append(dict(kind=kind, x=x, dur=d, up=o.get('up') if kind == 'N' else None))
                tot += 1
                s = sum(i['dur'] for i in items)
                if abs(s - 4) < 1e-6: continue
                a = assign_voices(items)
                if a is None:
                    bad += 1
                    print('FAIL p%d staff%d m%d sum=%.3f' % (pi + 1, sidx, j + 1, s), [(i['kind'], round(i['x']), round(i['dur'], 3)) for i in sorted(items, key=lambda i: i['x'])])
                else:
                    multi += 1
    print('fail', bad, 'multi', multi, 'tot', tot)
