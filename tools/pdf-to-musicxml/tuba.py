from lxml import etree
from collections import Counter
t=etree.parse('hanging-tree.musicxml'); R=t.getroot()
STEP={'C':0,'D':2,'E':4,'F':5,'G':7,'A':9,'B':11}
def notes(part):
    out={}
    tr=part.find('.//transpose')
    sh=0
    if tr is not None:
        sh=int(tr.findtext('chromatic'))+12*int(tr.findtext('octave-change') or 0)
    for m in part.findall('measure'):
        pos=0; mn=int(m.get('number')); last=0
        for n in m:
            if n.tag=='note':
                d=int(n.findtext('duration') or 0)
                if n.find('chord') is None:
                    start=pos; pos+=d
                else: start=last
                last=start
                p=n.find('pitch')
                if p is not None and n.find('rest') is None and n.find('chord') is None and n.findtext('voice')=='1':
                    midi=STEP[p.findtext('step')]+int(p.findtext('alter') or 0)+12*(int(p.findtext('octave'))+1)+sh
                    out[(mn,start)]=midi
            elif n.tag=='backup': pos-=int(n.findtext('duration'))
            elif n.tag=='forward': pos+=int(n.findtext('duration'))
    return out
parts=R.findall('part')
d={p.get('id'):p for p in parts}
tu=notes(d['P17']); 
for ref in ("P29",):
    r=notes(d[ref]); c=Counter()
    for k,v in tu.items():
        if k in r: c[(v-r[k])]+=1
    print(ref,c.most_common(6), len(tu))
