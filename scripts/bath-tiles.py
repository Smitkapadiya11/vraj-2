from PIL import Image,ImageFilter
import numpy as np, json
m=np.asarray(Image.open('marble_c.webp').convert('RGB'),np.float32); g=m.mean(2)
hp=g-np.asarray(Image.fromarray(g.astype(np.uint8)).filter(ImageFilter.GaussianBlur(5)),np.float32)
cols=[i for i,v in enumerate(hp.mean(0)) if v<-3]; rows=[i for i,v in enumerate(hp.mean(1)) if v<-3]; print(cols,rows)
def gaps(l,n=1024):
    e=[-1]+l+[n]; return [(a+7,b-7) for a,b in zip(e,e[1:]) if b-a>120]
X=gaps(cols);Y=gaps(rows); print(X,Y)
S=1024; rng=np.random.default_rng(7); W=np.zeros((S,S,3),np.float32); H=np.ones((S,S),np.float32); tw,th,gr=S//2,S//4,2
for r in range(4):
    off=tw//2 if r%2 else 0
    for c in range(2):
        a=X[rng.integers(len(X))]; b=Y[rng.integers(len(Y))]; w=a[1]-a[0]; h=min(w//2,b[1]-b[0]); w=h*2
        x=rng.integers(a[0],a[1]-w+1); y=rng.integers(b[0],b[1]-h+1)
        p=np.asarray(Image.fromarray(m[y:y+h,x:x+w].astype(np.uint8)).resize((tw,th),Image.LANCZOS),np.float32)
        if rng.random()<.5:p=p[::-1]
        if rng.random()<.5:p=p[:,::-1]
        p=(p-p.mean((0,1)))*0.8+np.array([226,218,206])*rng.uniform(.965,1.025)
        ix=(np.arange(tw)+c*tw+off)%S; W[r*th:(r+1)*th,ix]=p; H[r*th:(r+1)*th,ix[:gr]]=0; H[r*th:(r+1)*th,ix[-gr:]]=0
    H[r*th:r*th+gr]=0; H[(r+1)*th-gr:(r+1)*th]=0
W+=rng.normal(0,1.2,(S,S,1)); W=np.where(H[...,None]>0,W,np.array([190,180,165],np.float32)); im=Image.fromarray(np.clip(W,0,255).astype(np.uint8)); im.save('bathw_c.webp',quality=88)
h=np.asarray(Image.fromarray((H*255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(1.6)),np.float32)/255
dx=np.roll(h,-1,1)-np.roll(h,1,1); dy=np.roll(h,-1,0)-np.roll(h,1,0); n=np.stack([-dx*1.4,dy*1.4,np.ones_like(h)],-1); n/=np.linalg.norm(n,axis=-1,keepdims=True); N=Image.fromarray(((n*.5+.5)*255).astype(np.uint8)); N.save('bathw_n.webp',quality=90)
im.resize((512,512),Image.LANCZOS).save('m/bathw_c.webp',quality=84); N.resize((512,512),Image.LANCZOS).save('m/bathw_n.webp',quality=86); im.save('/home/claude/s/bw.jpg')
p='../materials.json'; d=json.load(open(p)); d['stonew']['avg']=[round(float(v),3) for v in (W.reshape(-1,3).mean(0)/255)]; json.dump(d,open(p,'w'))
