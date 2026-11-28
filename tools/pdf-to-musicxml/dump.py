import pymupdf as fitz, json
d=fitz.open('score.pdf')
out=[]
for pi,p in enumerate(d):
    pg={'page':pi+1,'glyphs':[],'text':[],'hl':[],'vl':[],'sl':[],'fills':[],'curves':[]}
    for tr in p.get_texttrace():
        f=tr['font']
        if f.startswith('Bravura'):
            for ch in tr['chars']:
                pg['glyphs'].append({'cp':ch[0],'gid':ch[1],'x':ch[2][0],'y':ch[2][1],'bbox':list(ch[3]),'size':tr['size'],'font':f})
        else:
            txt=''.join(chr(c[0]) for c in tr['chars'])
            pg['text'].append({'font':f,'size':tr['size'],'txt':txt,'bbox':list(tr['bbox']),'x':tr['chars'][0][2][0],'y':tr['chars'][0][2][1],
                               'chars':[[c[0],c[2][0],c[2][1]] for c in tr['chars']]})
    for x in p.get_drawings():
        if x['type']=='s':
            for it in x['items']:
                if it[0]=='l':
                    a,b=it[1],it[2]; w=x['width']
                    rec=[a.x,a.y,b.x,b.y,w]
                    if abs(a.y-b.y)<0.01: pg['hl'].append(rec)
                    elif abs(a.x-b.x)<0.01: pg['vl'].append(rec)
                    else: pg['sl'].append(rec)
        else:
            r=x['rect']
            pts=[]
            for it in x['items']:
                if it[0]=='l': pts+= [[it[1].x,it[1].y],[it[2].x,it[2].y]]
                elif it[0]=='c': pts+= [[it[1].x,it[1].y],[it[2].x,it[2].y],[it[3].x,it[3].y],[it[4].x,it[4].y]]
                elif it[0]=='re': pts+=[[it[1].x0,it[1].y0],[it[1].x1,it[1].y1]]
            pg['fills'].append({'type':x['type'],'rect':[r.x0,r.y0,r.x1,r.y1],'kinds':[i[0] for i in x['items']],'pts':pts,'fill':x.get('fill')})
    out.append(pg)
    print(pi+1,{k:len(v) for k,v in pg.items() if isinstance(v,list)})
json.dump(out,open('prims.json','w'))
