from lxml import etree
from collections import Counter
R=etree.parse('hanging-tree.musicxml').getroot()
dup=Counter(); bad=[]
for p in R.findall('part'):
    for m in p.findall('measure'):
        grp=[]; pos={}; cur=0; vd=Counter()
        for n in m:
            if n.tag=='backup': cur-=int(n.findtext('duration'))
            if n.tag!='note': continue
            if n.find('chord') is None:
                grp=[]; vd[n.findtext('voice')]+=int(n.findtext('duration'))
            pi=n.find('pitch')
            if pi is not None:
                k=(pi.findtext('step'),pi.findtext('alter'),pi.findtext('octave'))
                if k in grp: dup[(p.get('id'),m.get('number'))]+=1
                grp.append(k)
        for v,d in vd.items():
            if d!=112: bad.append((p.get('id'),m.get('number'),v,d))
print('dups',dict(dup)); print('bad durations',bad[:10],len(bad))
