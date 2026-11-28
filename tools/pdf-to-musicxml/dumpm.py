import sys
from lxml import etree
R=etree.parse('hanging-tree.musicxml').getroot()
pid, ms = sys.argv[1], range(int(sys.argv[2]), int(sys.argv[3])+1)
p=[x for x in R.findall('part') if x.get('id')==pid][0]
for m in p.findall('measure'):
    if int(m.get('number')) in ms:
        out=[]
        for n in m:
            if n.tag=='note':
                pi=n.find('pitch')
                s=(pi.findtext('step')+(('#' if pi.findtext('alter')=='1' else 'b' if pi.findtext('alter')=='-1' else '')+pi.findtext('octave')) if pi is not None else 'r')
                out.append(('+' if n.find('chord') is not None else ' ')+s+'/'+str(n.findtext('duration'))+'v'+n.findtext('voice'))
            elif n.tag=='backup': out.append('|BK%s'%n.findtext('duration'))
        print(m.get('number'),' '.join(out))
