"""lightmaps -> web pictures; geometry -> compressed glb"""
import sys,os,json,numpy as np,subprocess,shutil
from PIL import Image
import cv2
SRC,DST=sys.argv[1],sys.argv[2]
for T in sys.argv[3].split(','):
    d=f'{SRC}/out_{T}'; o=f'{DST}/{T}'; os.makedirs(o+'/m',exist_ok=True); lm={}
    names=sorted({f.split('_')[0] for f in os.listdir(d) if f.endswith('.npz')})
    for n in names:
        lm[n]=[]
        for k in('sky','sun','lamp'):
            a=np.load(f'{d}/{n}_{k}.npz')['a'].astype(np.float32); a=np.nan_to_num(a)
            # quiet the grain without crossing real edges
            lg=np.log1p(a*8); dn=cv2.medianBlur(lg.astype(np.float32),3); dn=lg*.35+dn*.65; dn=cv2.bilateralFilter(dn,9,0.12,3.2); dn=cv2.bilateralFilter(dn,7,0.09,2.4); a=np.expm1(dn)/8
            q=float(np.quantile(a.max(2),.9975)); q=min(max(q,.02),2.2 if k=='lamp' else 9); lm[n].append(round(q,4)); e=np.clip(a/q,0,1)**(1/2.2)
            e=e[::-1]; e=e*255+np.random.default_rng(1).random(e.shape)-.5; im=Image.fromarray(np.clip(e+.5,0,255).astype(np.uint8))
            im=im.transpose(Image.FLIP_TOP_BOTTOM) if False else im
            im.save(f'{o}/{n}_{k}.webp',quality=86 if k!='sun' else 82,method=5); im.resize((im.width//2,im.height//2),Image.LANCZOS).save(f'{o}/m/{n}_{k}.webp',quality=84,method=5)
    json.dump(lm,open(f'{o}/lm.json','w')); shutil.copy(f'{d}/rooms.json',f'{o}/rooms.json'); print(T,lm,sum(os.path.getsize(f'{o}/{f}') for f in os.listdir(o) if f.endswith('webp'))/1e6)
