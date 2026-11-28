import json, sys, math
from collections import defaultdict
from notes import *
from build import detect_tuplets, beats, DBOT, KEY_LETTERS, LETTER

# nom, abreviation, programme GM (1..128), transposition (chromatique, diatonique, octave) ecrit->sonnant
PARTS = [
    ('Piccolo', 'Picc.', 73, (0, 0, 1)),
    ('Flute 1', 'Fl. 1', 74, None),
    ('Flute 2', 'Fl. 2', 74, None),
    ('Oboe', 'Ob.', 69, None),
    ('Clarinet in B\u266d 1', 'Cl. 1', 72, (-2, -1, 0)),
    ('Clarinet in B\u266d 2', 'Cl. 2', 72, (-2, -1, 0)),
    ('Soprano Saxophone', 'S. Sax.', 65, (-2, -1, 0)),
    ('Alto Saxophone', 'A. Sax.', 66, (-9, -5, 0)),
    ('Tenor Saxophone', 'T. Sax.', 67, (-2, -1, -1)),
    ('Baritone Saxophone', 'Bar. Sax.', 68, (-9, -5, -1)),
    ('Bassoon', 'Bsn.', 71, None),
    ('Horn in F', 'Hn.', 61, (-7, -4, 0)),
    ('Trumpet in B\u266d 1', 'Tpt. 1', 57, (-2, -1, 0)),
    ('Trumpet in B\u266d 2', 'Tpt. 2', 57, (-2, -1, 0)),
    ('Trombone 1', 'Tbn. 1', 58, None),
    ('Trombone 2', 'Tbn. 2', 58, None),
    ('Tuba en B\u266d', 'Tu.', 59, 'TUBA'),
    ('Timpani', 'Timp.', 48, None),
    ('Bass Drum', 'BD', 1, 'PERC36'),
    ('Snare Drum', 'SD', 1, 'PERC38'),
    ('Percussion', 'Perc.', 1, 'PERC49'),
    ('Acoustic Guitar', 'Guit.', 25, (0, 0, -1)),
    ('Bass Guitar', 'B. Guit.', 34, (0, 0, -1)),
    ('Voice', 'Vo.', 54, None),
    ('Violins 1', 'Vlns. 1', 41, None),
    ('Violins 2', 'Vlns. 2', 41, None),
    ('Violas', 'Vlas.', 42, None),
    ('Violoncellos', 'Vcs.', 43, None),
    ('Contrabasses', 'Cbs.', 44, (0, 0, -1)),
]


def decompose(d):
    out = []
    std = [4.0, 3.0, 2.0, 1.5, 1.0, 0.75, 0.5, 0.25]
    while d > 1e-6:
        for s in std:
            if s <= d + 1e-9:
                out.append(s); d -= s; break
        else:
            out.append(d); break
    return out


def voices_dfs(chords, durs, tol=2.0, rest_total=0.0):
    n = len(chords)
    order = sorted(range(n), key=lambda i: (round(chords[i]['x'] / 2.0), 0 if chords[i].get('up') else (1 if chords[i].get('up') is None else 2), chords[i]['x']))
    best = [None, 1e9]

    def rec(k, ends, fills, assign, onsets, cost, nv):
        if cost >= best[1]: return
        if k == n:
            if not any(abs(f - 4) < 1e-6 or abs(f + rest_total - 4) < 1e-6 for f in ends): return
            c = cost + 0.1 * nv
            if c < best[1]:
                best[0] = (dict(assign), dict(onsets)); best[1] = c
            return
        i = order[k]; ch = chords[i]
        for v in range(len(ends)):
            on = ends[v]
            partner = None
            for j, ov in onsets.items():
                if assign[j] != v and abs(chords[j]['x'] - ch['x']) < tol:
                    partner = ov; break
            if partner is not None:
                if partner < ends[v] - 1e-6: continue
                on = partner
            else:
                if any(assign[j] != v and abs(onsets[j] - on) < 1e-6 and abs(chords[j]['x'] - ch['x']) > tol + 2 for j in onsets):
                    continue
            if on + durs[i] > 4 + 1e-6: continue
            if any(assign[j] == v and abs(chords[j]['x'] - ch['x']) < 2.5 for j in assign): continue
            c = cost
            if ch.get('up') is not None and (v == 0) != bool(ch['up']): c += 0.3
            e2 = list(ends); f2 = list(fills)
            e2[v] = on + durs[i]; f2[v] += durs[i]
            assign[i] = v; onsets[i] = on
            rec(k + 1, e2, f2, assign, onsets, c, max(nv, v + 1))
            del assign[i]; del onsets[i]

    rec(0, [0.0, 0.0], [0.0, 0.0], {}, {}, 0.0, 0)
    if best[0] is None:
        best[1] = 1e9
        rec(0, [0.0] * 3, [0.0] * 3, {}, {}, 0.0, 0)
    if best[0] is None and tol < 4:
        return voices_dfs(chords, durs, 4.4, rest_total)
    if best[0] is None: return None
    a, o = best[0]
    return [a[i] for i in range(n)], [o[i] for i in range(n)]


def build_structure():
    parts = [dict(idx=i, name=p[0], abbr=p[1], program=p[2], transpose=p[3], measures=[]) for i, p in enumerate(PARTS)]
    gm = 0
    report = []
    pages = []
    for pi in range(8):
        ev, res = summarize(pi)
        tup = detect_tuplets(ev, res)
        staves = ev['staves']
        nm = len(staves[0]['bounds']) - 1
        page = dict(pi=pi, first=gm + 1, n=nm, ev=ev, res=res, tup=tup)
        pages.append(page)
        gm += nm
        for sidx, per in res.items():
            part = parts[sidx]
            for j, m in enumerate(per):
                chords = sorted([it for it in m['items'] if it[0] == 'N'], key=lambda i: i[1])
                rests = []
                for it in sorted([it for it in m['items'] if it[0] == 'R'], key=lambda i: i[1]):
                    if rests and abs(rests[-1][1] - it[1]) < 2 and abs(rests[-1][2] - it[2]) < 1e-6: continue
                    rests.append(it)
                m['items'] = [it for it in m['items'] if it[0] == 'N'] + rests
                cdur = [beats(c[3], tup) for c in chords]
                total = sum(cdur) + sum(r[2] for r in rests)
                mm = dict(num=page['first'] + j, page=pi + 1, voices=[], note='', staff=sidx)
                if abs(total - 4) < 1e-6:
                    t = 0; evs = []
                    for it in sorted(m['items'], key=lambda i: i[1]):
                        d = beats(it[3], tup) if it[0] == 'N' else it[2]
                        evs.append(dict(k=it[0], o=it[3], t=t, d=d)); t += d
                    mm['voices'] = [evs]
                else:
                    cands = [c[3] for c in chords]
                    r = voices_dfs(cands, cdur, 2.0, sum(r_[2] for r_ in rests)) if cands else None
                    if r is None and cands:
                        evs = []; t = 0
                        for c, d in zip(cands, cdur):
                            evs.append(dict(k='N', o=c, t=t, d=d)); t += d
                        mm['voices'] = [evs]
                        mm['note'] = 'REPLI sum=%.3f' % total
                        report.append(('fallback', pi + 1, sidx, j + 1, round(total, 3)))
                    elif r is None:
                        mm['voices'] = [[dict(k='R', o=None, t=0, d=4.0)]]
                    else:
                        vi, ons = r
                        nv = max(vi) + 1
                        voices = [[] for _ in range(nv)]
                        for c, d, v, o in zip(cands, cdur, vi, ons):
                            voices[v].append(dict(k='N', o=c, t=o, d=d))
                        voices.sort(key=lambda vs: -sum(e['d'] for e in vs))
                        mm['voices'] = voices
                        mm['note'] = 'multi%d' % nv
                for vi_, evs in enumerate(mm['voices']):
                    evs.sort(key=lambda e: e['t'])
                    out = []; cur = 0
                    for e in evs:
                        if e['t'] > cur + 1e-6:
                            for d in decompose(e['t'] - cur):
                                out.append(dict(k='R', o=None, t=cur, d=d, hidden=vi_ > 0)); cur += d
                        out.append(e); cur = e['t'] + e['d']
                    if cur < 4 - 1e-6:
                        for d in decompose(4 - cur):
                            out.append(dict(k='R', o=None, t=cur, d=d, hidden=vi_ > 0)); cur += d
                    mm['voices'][vi_] = out
                part['measures'].append(mm)
    return parts, pages, report


if __name__ == '__main__':
    parts, pages, report = build_structure()
    print(report)
    from collections import Counter
    print(Counter(m['note'].split(' ')[0] for p in parts for m in p['measures']))
    print(len(parts[0]['measures']), len(parts))
