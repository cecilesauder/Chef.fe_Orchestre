import sys, math, re
from xml.sax.saxutils import escape
from extras import *

DIV = 28
STEPS = 'CDEFGAB'
TYPE_OF = {4.0: 'whole', 2.0: 'half', 1.0: 'quarter', 0.5: 'eighth', 0.25: '16th', 0.125: '32nd'}
DYN_VEL = {'ppp': 25, 'pp': 40, 'p': 55, 'mp': 70, 'mf': 85, 'f': 100, 'ff': 115, 'fff': 127, 'fp': 100}
GROUPS = [(0, 10, 'Woodwinds', 'Wds'), (11, 16, 'Brass', 'Brs'), (18, 20, 'Percussion', 'Perc'), (24, 28, 'Strings', 'Str')]
TRANSPOSE = {'TUBA': (-2, -1, -1)}  # Tuba en Si bémol (écrit 14 demi-tons au-dessus du son), déduit par comparaison avec Cb/basse/Tbn2


def dur_type(d):
    """d en beats -> (type, dots) ou None"""
    for base in (4.0, 2.0, 1.0, 0.5, 0.25, 0.125):
        if abs(d - base) < 1e-6: return TYPE_OF[base], 0
        if abs(d - base * 1.5) < 1e-6: return TYPE_OF[base], 1
        if abs(d - base * 1.75) < 1e-6: return TYPE_OF[base], 2
    return None


def tx(el, text=None, **attrs):
    a = ''.join(' %s="%s"' % (k.replace('_', '-'), escape(str(v))) for k, v in attrs.items())
    if text is None: return '<%s%s/>' % (el, a)
    return '<%s%s>%s</%s>' % (el, a, escape(str(text)), el)


def clef_xml(clef):
    if clef == 'G': return '<clef><sign>G</sign><line>2</line></clef>'
    if clef == 'G8': return '<clef><sign>G</sign><line>2</line><clef-octave-change>-1</clef-octave-change></clef>'
    if clef == 'F': return '<clef><sign>F</sign><line>4</line></clef>'
    if clef == 'C': return '<clef><sign>C</sign><line>3</line></clef>'
    return '<clef><sign>percussion</sign></clef>'


def transpose_xml(tr):
    if not tr: return ''
    chrom, dia, octv = tr
    s = '<transpose>'
    if dia: s += '<diatonic>%d</diatonic>' % dia
    s += '<chromatic>%d</chromatic>' % chrom
    if octv: s += '<octave-change>%d</octave-change>' % octv
    return s + '</transpose>'


def beam_info(ev):
    """pour chaque accord : liste de (poly_id, rang)"""
    beams = ev['beams']
    info = {}
    for c in ev['chords']:
        if c['stem'] is None: continue
        sx = c['stem']['x']; tip = c['tip']
        inward = 1 if c['up'] else -1
        lst = []
        for k, b in enumerate(beams):
            if b['x0'] - 0.4 <= sx <= b['x1'] + 0.4:
                d = (beam_y(b, sx) - tip) * inward
                if -1.2 < d < 11: lst.append((d, k))
        lst.sort()
        info[id(c)] = [k for d, k in lst]
    return info


class Writer:
    def __init__(self, parts, pages, slurs, title='The Hanging Tree'):
        self.parts = parts; self.pages = pages; self.slurs = slurs; self.title = title
        self.pg_of_measure = {}
        for pg in pages:
            for j in range(pg['n']):
                self.pg_of_measure[pg['first'] + j] = pg
            pg['beam_info'] = beam_info(pg['ev'])
        for si, s in enumerate(slurs):
            s['num'] = si % 6 + 1

    def pitch_xml(self, h):
        return '<pitch>%s%s<octave>%d</octave></pitch>' % (tx('step', STEPS[h['step']]), ('<alter>%d</alter>' % h['alter']) if h['alter'] else '', h['octave'])

    def note_xml(self, e, voice, vtag, ctx):
        """retourne liste de str pour un evenement (note/accord/silence)"""
        part = ctx['part']; clef = ctx['clef']; hidden = e.get('hidden', False)
        d = e['d']; div = int(round(d * DIV))
        out = []
        if e['k'] == 'R':
            r = '<note%s><rest%s/>' % (' print-object="no"' if hidden else '', ' measure="yes"' if ctx.get('measure_rest') else '')
            r += '<duration>%d</duration><voice>%d</voice>' % (div, voice)
            if not ctx.get('measure_rest'):
                tp = dur_type(d)
                if tp:
                    r += '<type>%s</type>' % tp[0] + '<dot/>' * tp[1]
            r += '</note>'
            return [r]
        c = e['o']
        heads = sorted(c['heads'], key=lambda h: (h['d'] if h.get('d') is not None else h['y'] * -1, ))
        if clef == 'PERC':
            heads = sorted(c['heads'], key=lambda h: -h['y'])
        base = c['base']; nd = c['nd']
        typ = TYPE_OF.get(base, 'quarter')
        tupl = ctx['tup'].get(id(c))
        stem = None
        if c['stem'] is not None: stem = 'up' if c['up'] else 'down'
        for hi, h in enumerate(heads):
            r = '<note>'
            if hi > 0: r += '<chord/>'
            if clef == 'PERC':
                dd = DBOT['PERC'] + round((ctx['staff']['ybot'] - h['y']) / HALF)
                if ctx['staff']['nlines'] == 1: dd = 34
                r += '<unpitched><display-step>%s</display-step><display-octave>%d</display-octave></unpitched>' % (STEPS[dd % 7], dd // 7)
            else:
                r += self.pitch_xml(h)
            r += '<duration>%d</duration>' % div
            if h.get('tie_from') is not None: r += '<tie type="stop"/>'
            if h.get('tie_to') is not None: r += '<tie type="start"/>'
            if clef == 'PERC': r += '<instrument id="%s"/>' % ctx['inst_id']
            r += '<voice>%d</voice><type>%s</type>' % (voice, typ) + '<dot/>' * nd
            if h.get('acc') and clef != 'PERC':
                r += '<accidental>%s</accidental>' % h['acc']
            if tupl:
                r += '<time-modification><actual-notes>%d</actual-notes><normal-notes>%d</normal-notes></time-modification>' % tupl
            if stem and hi == 0: r += '<stem>%s</stem>' % stem
            if clef == 'PERC': r += '<notehead>x</notehead>' if h['cp'] in PERC_HEAD else ''
            # poutres
            if hi == 0:
                for b in ctx['beam_xml'].get(id(c), []):
                    r += b
            nots = ''
            if h.get('tie_from') is not None: nots += '<tied type="stop"/>'
            if h.get('tie_to') is not None: nots += '<tied type="start"/>'
            if hi == 0:
                for s in c.get('slur_in', []): nots += '<slur type="stop" number="%d"/>' % s['num']
                for s in c.get('slur_out', []): nots += '<slur type="start" number="%d" placement="above"/>' % s['num']
                tp = ctx['tup_pos'].get(id(c))
                if tp: nots += '<tuplet type="%s" bracket="no"/>' % tp
                art = c.get('artic', {})
                ar = ''
                if 'accent' in art: ar += '<accent/>'
                if 'strong-accent' in art: ar += '<strong-accent/>'
                if ar: nots += '<articulations>%s</articulations>' % ar
                if 'fermata' in art: nots += '<fermata type="upright"/>'
            if nots: r += '<notations>' + nots + '</notations>'
            if hi == 0 and 'lyric' in c:
                ly = c['lyric']
                r += '<lyric number="1"><syllabic>%s</syllabic><text>%s</text></lyric>' % (ly['syllabic'], escape(ly['text']))
            r += '</note>'
            out.append(r)
        return out

    def dir_xml(self, dd, num_wedge):
        k = dd['kind']
        pl = dd.get('place', 'below')
        if k == 'dyn':
            return '<direction placement="%s"><direction-type><dynamics><%s/></dynamics></direction-type></direction>' % (pl, dd['val'])
        if k == 'wedge':
            if dd['op'] == 'start':
                return '<direction placement="%s"><direction-type><wedge type="%s" number="1"/></direction-type></direction>' % (pl, dd['typ'])
            return '<direction placement="%s"><direction-type><wedge type="stop" number="1"/></direction-type></direction>' % pl
        if k == 'words':
            return '<direction placement="%s"><direction-type><words font-style="italic">%s</words></direction-type></direction>' % (pl, escape(dd['val']))
        return ''

    def measure_xml(self, part, m, first=False):
        pi = part['idx']
        pg = self.pg_of_measure[m['num']]
        ev = pg['ev']
        hdr = ev['hdr'][pi]
        clef = hdr['clef']
        staff = ev['staves'][pi]
        s = '<measure number="%d">' % m['num']
        if first:
            s += '<attributes><divisions>%d</divisions>' % DIV
            s += '<key><fifths>%d</fifths></key>' % hdr['nsharps']
            s += '<time><beats>4</beats><beat-type>4</beat-type></time>'
            if staff['nlines'] == 1:
                s += '<staves>1</staves>' if False else ''
            s += clef_xml(clef)
            if staff['nlines'] == 1:
                s += '<staff-details><staff-lines>1</staff-lines></staff-details>'
            tr = self.transpose_of(part)
            s += transpose_xml(tr)
            s += '</attributes>'
            if pi == 0:
                s += '<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>100</per-minute></metronome></direction-type><sound tempo="100"/></direction>'
        # silence de mesure
        # poutres
        beam_xml = {}
        bi = pg['beam_info']
        chords_of_poly = defaultdict(list)
        for v in m['voices']:
            for e in v:
                if e['k'] == 'N' and id(e['o']) in bi:
                    for rank, k in enumerate(bi[id(e['o'])]):
                        chords_of_poly[k].append(e['o'])
        for k, cl in chords_of_poly.items():
            cl.sort(key=lambda c: c['x'])
        for v in m['voices']:
            for e in v:
                if e['k'] != 'N' or id(e['o']) not in bi: continue
                c = e['o']
                xs = []
                for rank, k in enumerate(bi[id(c)]):
                    cl = chords_of_poly[k]
                    b = ev['beams'][k]
                    if len(cl) == 1:
                        cx = c['stem']['x']
                        typ = 'forward hook' if (b['x1'] - cx) > (cx - b['x0']) else 'backward hook'
                    else:
                        typ = 'begin' if cl[0] is c else 'end' if cl[-1] is c else 'continue'
                    xs.append('<beam number="%d">%s</beam>' % (rank + 1, typ))
                beam_xml[id(c)] = xs
        tup_pos = {}
        for v in m['voices']:
            run = []
            for e in v + [None]:
                if e is not None and e['k'] == 'N' and id(e['o']) in pg['tup']:
                    run.append(e['o'])
                else:
                    if len(run) >= 2:
                        tup_pos[id(run[0])] = 'start'; tup_pos[id(run[-1])] = 'stop'
                    run = []
        ctx = dict(part=part, clef=clef, staff=staff, tup=pg['tup'], beam_xml=beam_xml, tup_pos=tup_pos,
                   inst_id='P%d-I1' % (pi + 1))
        dirs = sorted(m.get('dirs', []), key=lambda d: (d['t'], 0 if (d['kind'] == 'wedge' and d['op'] == 'stop') else 1 if d['kind'] == 'dyn' else 2 if d['kind'] == 'wedge' else 3))
        for vi, v in enumerate(m['voices']):
            if vi > 0:
                s += '<backup><duration>%d</duration></backup>' % (4 * DIV)
            vnum = vi + 1
            ctx['measure_rest'] = (len(v) == 1 and v[0]['k'] == 'R' and abs(v[0]['d'] - 4) < 1e-6)
            di = 0
            pend = list(dirs) if vi == 0 else []
            for e in v:
                while pend and pend[0]['t'] <= e['t'] + 1e-6:
                    s += self.dir_xml(pend.pop(0), None)
                for x in self.note_xml(e, vnum, None, ctx): s += x
            for dd in pend: s += self.dir_xml(dd, None)
        if m['num'] == 62: s += '<barline location="right"><bar-style>light-heavy</bar-style></barline>'
        s += '</measure>'
        return s

    def transpose_of(self, part):
        tr = part['transpose']
        if tr == 'TUBA': return TRANSPOSE.get('TUBA')
        if isinstance(tr, str): return None
        if part['idx'] == 21: return None  # guitare : clef 8vb
        return tr

    def render(self):
        o = ['<?xml version="1.0" encoding="UTF-8" standalone="no"?>',
             '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">',
             '<score-partwise version="4.0">',
             '<work><work-title>%s</work-title></work>' % escape(self.title),
             '<identification><creator type="composer">J N Howard</creator><creator type="arranger">Juliette Penin (ONM)</creator>'
             '<encoding><software>PDF vectoriel (MuseScore Studio 4.7.6) converti par script - non officiel</software></encoding></identification>',
             '<defaults><scaling><millimeters>7</millimeters><tenths>40</tenths></scaling></defaults>',
             '<part-list>']
        gi = 1
        for p in self.parts:
            for k, (a, b, nm, ab) in enumerate(GROUPS):
                if p['idx'] == a:
                    o.append('<part-group type="start" number="%d"><group-name>%s</group-name><group-abbreviation>%s</group-abbreviation><group-symbol>bracket</group-symbol><group-barline>yes</group-barline></part-group>' % (k + 1, nm, ab))
            ch = 10 if isinstance(p['transpose'], str) and p['transpose'].startswith('PERC') else (p['idx'] % 15 + 1 if p['idx'] % 15 + 1 != 10 else 11)
            pid = 'P%d' % (p['idx'] + 1)
            o.append('<score-part id="%s"><part-name>%s</part-name><part-abbreviation>%s</part-abbreviation>' % (pid, escape(p['name']), escape(p['abbr'])))
            o.append('<score-instrument id="%s-I1"><instrument-name>%s</instrument-name></score-instrument>' % (pid, escape(p['name'])))
            if isinstance(p['transpose'], str) and p['transpose'].startswith('PERC'):
                o.append('<midi-instrument id="%s-I1"><midi-channel>10</midi-channel><midi-program>1</midi-program><midi-unpitched>%d</midi-unpitched></midi-instrument>' % (pid, int(p['transpose'][4:]) + 1))
            else:
                o.append('<midi-instrument id="%s-I1"><midi-channel>%d</midi-channel><midi-program>%d</midi-program></midi-instrument>' % (pid, ch, p['program']))
            o.append('</score-part>')
            for k, (a, b, nm, ab) in enumerate(GROUPS):
                if p['idx'] == b:
                    o.append('<part-group type="stop" number="%d"/>' % (k + 1))
        o.append('</part-list>')
        for p in self.parts:
            o.append('<part id="P%d">' % (p['idx'] + 1))
            for i, m in enumerate(p['measures']):
                o.append(self.measure_xml(p, m, first=(i == 0)))
            o.append('</part>')
        o.append('</score-partwise>')
        return '\n'.join(o)


def make_all():
    parts, pages, rep = build_structure()
    slurs = link_curves(pages)
    apply_pitches(parts, pages)
    collect_extras(parts, pages)
    attach_lyrics(parts, pages)
    attach_articulations(parts, pages)
    attach_slurs(slurs)
    return parts, pages, slurs


if __name__ == '__main__':
    parts, pages, slurs = make_all()
    w = Writer(parts, pages, slurs)
    xml = w.render()
    open('hanging-tree.musicxml', 'w', encoding='utf-8').write(xml)
    print(len(xml))
