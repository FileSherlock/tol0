# app-diff.py <run old> <run new> — two `bulk.mjs read` runs, the app's way of reading: certified lines gone, new ones, open rows, time
# (a line read at a tolerance says so, `tol`, and is not certified: `--reader site`)
import json,sys,glob,collections
def load(d):
    m={}
    for f in sorted(glob.glob(d+'/part-*.jsonl')):
        for l in open(f):
            r=json.loads(l); m[r['name']]=r
    return m
A,B=load(sys.argv[1]),load(sys.argv[2]); names=[n for n in A if n in B]; print(len(names),'documents')
T=[collections.Counter(),collections.Counter()]; out=[]; new=[]
ok=lambda L:L.get('baseline') is not None and not L['fails'] and not L.get('residual') and not L.get('tol')
def place(L):
    x=0; s=set()
    for k,(c,d) in enumerate(zip(L.get('g',''),L.get('p',[]))): x+=d; s.add((c,round(x/4)))
    return s
for n in names:
    for t,d in zip(T,(A[n],B[n])):
        t['clean lines']+=d['tot']['clean']; t['strict']+=d['tot']['strict']; t['whole at ±1 or ±2']+=d['tot'].get('tolerant',0); t['unread rows']+=d['tot']['unread']; t['lines']+=d['tot']['lines']; t['boxes at open lines']+=d['tot']['fails']; t['ms']+=sum(x or 0 for x in d.get('pms',[]))
        P=[p for p in d['p'] if p.get('lines') is not None]; t['pages']+=len(P); t['documents all strict']+=bool(P) and all(ok(L) for p in P for L in p['lines']); t['redaction boxes']+=sum(o['type']=='box' for p in P for o in p.get('objects',[]))
    for p in A[n]['p']:
        q=next((q for q in B[n]['p'] if q['pno']==p['pno']),{}); X=[L for L in p.get('lines') or [] if ok(L)]; Y=[L for L in q.get('lines') or [] if ok(L)]; O=q.get('lines') or []
        for L in X:
            s=place(L); near=[M for M in Y if abs(M['baseline']-L['baseline'])<=1]; have=set().union(*[place(M) for M in near]) if near else set()
            miss=[c for c in s if not any((c[0],c[1]+e) in have for e in(-1,0,1))]
            if miss: out.append((n[:-4],p['pno'],L['baseline'],L['text'][:80],[(M['text'][:80],M['fails'],M.get('residual')) for M in O if M.get('baseline') is not None and abs(M['baseline']-L['baseline'])<=1][:2]))
        for L in Y:
            s=place(L); near=[M for M in X if abs(M['baseline']-L['baseline'])<=1]; have=set().union(*[place(M) for M in near]) if near else set()
            if [c for c in s if not any((c[0],c[1]+e) in have for e in(-1,0,1))]: new.append((n[:-4],p['pno'],L['baseline'],L['text'][:80]))
for k in T[0]: print(k.ljust(24),T[0][k],'→',T[1][k])
print('certified lines gone or shorter:',len(out)); [print('  ',o) for o in out[:40]]
print('newly certified or longer:',len(new)); [print('  ',o) for o in new[:30]]
slow=sorted(names,key=lambda n:-(sum(x or 0 for x in B[n].get('pms',[]))-sum(x or 0 for x in A[n].get('pms',[]))))[:5]; print('slower by most:',[(n[:-4],sum(x or 0 for x in A[n]['pms']),sum(x or 0 for x in B[n]['pms'])) for n in slow])
