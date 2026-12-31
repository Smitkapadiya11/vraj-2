import json,re,numpy as np
from collections import deque
def reach(d,R=.16,C=.05):
    rs=d['rooms']; X0=min(r['rect'][0] for r in rs)-.3; Y0=min(r['rect'][2] for r in rs)-.3; X1=max(r['rect'][1] for r in rs)+.3; Y1=max(r['rect'][3] for r in rs)+.3
    x=np.arange(X0+C/2,X1,C); y=np.arange(Y0+C/2,Y1,C); XX,YY=np.meshgrid(x,y,indexing='ij'); f=np.zeros(XX.shape,bool)
    for r in rs: a=r['rect']; f|=(XX>=a[0]-.10)&(XX<=a[1]+.10)&(YY>=a[2]-.10)&(YY<=a[3]+.10)
    for a,b,c,e in d['colliders']: f&=~((XX-np.clip(XX,a,b))**2+(YY-np.clip(YY,c,e))**2<(R+.02)**2)
    sx,sy=d['spawn'][:2]; q=np.argwhere(f); s=q[np.argmin((x[q[:,0]]-sx)**2+(y[q[:,1]]-sy)**2)]; v=np.zeros(f.shape,bool); v[tuple(s)]=1; Q=deque([tuple(s)])
    while Q:
        i,j=Q.popleft()
        for a,b in((1,0),(-1,0),(0,1),(0,-1)):
            m,n=i+a,j+b
            if 0<=m<f.shape[0] and 0<=n<f.shape[1] and f[m,n] and not v[m,n]: v[m,n]=1; Q.append((m,n))
    o={}
    for r in rs: a=r['rect']; o[r['id']]=round(float((v&(XX>a[0])&(XX<a[1])&(YY>a[2])&(YY<a[3])).sum()*C*C),2)
    return o
if __name__=='__main__':
    import sys
    t=open(sys.argv[1]).read().split('@@')
    D={k:json.loads(s) for k,s in zip('ABC',t)}
    for k,d in D.items(): print(k,'now R.22',reach(d,.22,.1)); print('   R.16',reach(d))
    box={'A':[.333,1.63,.664,1.473],'C':[-1.888,-.591,.664,1.472]}
    for k,b in box.items():
        d=D[k]; i=next(i for i,c in enumerate(d['colliders']) if abs(c[0]-b[0])<.002 and abs(c[2]-b[2])<.002); best=[]
        for dx in np.arange(-.5,.51,.05):
            for dy in np.arange(-.5,.31,.05):
                d['colliders'][i]=[b[0]+dx,b[1]+dx,b[2]+dy,b[3]+dy]
                o=reach(d,.19); n=sum(v>.2 for q,v in o.items()); best.append((n,round(sum(o.values()),2),round(dx,2),round(dy,2),[q for q,v in o.items() if v<=.2]))
        best.sort(key=lambda t:(-t[0],-t[1])); print(k,*best[:6],sep='\n  ')
