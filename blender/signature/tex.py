import json,os,urllib.request,numpy as np,io,subprocess
from PIL import Image,ImageFilter
from concurrent.futures import ThreadPoolExecutor
S='src'; O='tex'
def dl(a):
    fs={'c':('Diffuse','diff'),'n':('nor_gl','nor'),'r':('Rough','rough')}
    p=f'{S}/{a}.json'
    if not os.path.exists(p): open(p,'wb').write(subprocess.check_output(['curl','-s',f'https://api.polyhaven.com/files/{a}']))
    j=json.load(open(p))
    for k,(key,_) in fs.items():
        q=f'{S}/{a}_{k}.jpg'
        if os.path.exists(q) or key not in j: continue
        u=j[key]['2k' if k!='r' else '1k']['jpg']['url']; subprocess.check_call(['curl','-s','-o',q,u])
    return a
# name: (source, tint sRGB, metres per tile, strength, chroma, normalScale, rough(None=map), size)
M={
 'plaster':('white_plaster_02',(236,227,212),2.4,.10,0,.25,.92,512),
 'walnut':('american_walnut_veneer',(114,72,48),1.3,.95,.8,.35,.42,1024),
 'walnutd':('black_walnut_veneer_01',(74,46,32),1.3,.9,.6,.35,.4,1024),
 'oakfloor':('herringbone_parquet',(188,142,98),2.0,.9,.9,.5,None,1024),
 'marble':('marble_01',(232,220,202),2.4,.75,.35,0,.16,1024),
 'quartz':('marble_01',(240,236,228),1.6,.5,.2,0,.2,512),
 'boucle':('curly_teddy_natural',(230,219,202),.38,1.0,0,1.3,.96,512),
 'terra':('velour_velvet',(146,74,52),.5,.8,.3,.9,.82,512),
 'cognac':('fabric_leather_02',(146,82,48),.9,.8,.3,.7,.48,512),
 'linen':('rough_linen',(238,230,216),.5,.8,.1,.9,.95,512),
 'cotton':('cotton_jersey',(244,240,232),.35,.6,.1,.6,.95,512),
 'sage':('waffle_pique_cotton',(150,160,134),.3,.9,0,1.2,.95,512),
 'clay':('waffle_pique_cotton',(178,128,108),.3,.9,0,1.2,.95,512),
 'taupe':('poly_wool_herringbone',(158,138,118),.4,.8,.2,.9,.95,512),
 'charcoalf':('poly_wool_herringbone',(88,82,78),.4,.8,.1,.9,.95,512),
 'rug':('curly_teddy_natural',(226,214,194),.8,1.1,.1,1.5,1.0,1024),
 'drape':('rough_linen',(196,176,150),.6,.8,.1,.9,.95,512),
 'stoned':('grey_plaster_02',(96,90,84),1.8,.7,.1,.5,.45,1024),
 'stonew':('grey_plaster_02',(198,184,166),1.8,.42,.1,.4,.5,1024),
 'deck':('wood_floor_deck',(150,108,76),1.6,.8,.12,.8,None,1024),
 'terrazzo':('terrazzo_tiles',(214,206,194),1.6,.55,.5,.2,.3,1024),
}
srcs=sorted({v[0] for v in M.values()})
with ThreadPoolExecutor(8) as ex: print(list(ex.map(dl,srcs)))
def save(a,n,size,q=82): Image.fromarray(np.clip(a,0,255).astype(np.uint8)).resize((size,size),Image.LANCZOS).save(f'{O}/{n}',quality=q,method=6)
mats={}
for n,(s,t,tile,k,ch,ns,rg,size) in M.items():
    a=np.asarray(Image.open(f'{S}/{s}_c.jpg').convert('RGB').resize((2048,2048))).astype(float)
    # flatten large-scale brightness so repeats do not show
    lum=a.mean(2); im=Image.fromarray(lum.astype(np.uint8)); w=im.width
    big=np.asarray(im.resize((8,8),Image.BOX).resize((w,w),Image.BICUBIC)).astype(float) if n not in('marble','quartz') else lum.mean()
    f=lum/np.maximum(big,1)
    cr=a/np.maximum(lum[...,None],1); cr=cr/cr.mean((0,1))
    tl=((np.array(t)/255)**2.2)
    lin=tl*(np.maximum(f,.05)[...,None]**(2.2*k))*(cr**(2.2*ch))
    out=255*np.clip(lin,0,1)**(1/2.2)
    save(out,f'{n}_c.webp',size)
    e=dict(map=f'{n}_c.webp',tile=tile,roughness=rg if rg is not None else 1.0,metal=0,avg=[round(float(x),4) for x in tl])
    if ns and os.path.exists(f'{S}/{s}_n.jpg'):
        save(np.asarray(Image.open(f'{S}/{s}_n.jpg').convert('RGB')).astype(float),f'{n}_n.webp',size if size<1024 else 1024,78); e['normalMap']=f'{n}_n.webp'; e['normalScale']=ns
    if rg is None:
        save(np.asarray(Image.open(f'{S}/{s}_r.jpg').convert('RGB')).astype(float),f'{n}_r.webp',512,75); e['roughnessMap']=f'{n}_r.webp'
    mats[n]=e
# travertine: warm stone with long, soft, slightly porous bands
rng=np.random.default_rng(4); N=1024
def noise(fx,fy,o=5):
    z=np.zeros((N,N)); amp=1
    F=np.fft.fftfreq(N)*N; X,Y=np.meshgrid(F,F)
    r=np.sqrt((X/fx)**2+(Y/fy)**2); sp=np.exp(-r**.9)*np.exp(2j*np.pi*rng.random((N,N))); z=np.real(np.fft.ifft2(sp)); z-=z.mean(); return z/z.std()
band=np.clip(noise(1.0,34),-2,2); fine=np.clip(noise(5,110),-2,2); pore=noise(26,90)
base=np.array([222,200,170.]); l=1+.055*band+.03*fine
c=base*(l[...,None]); mask=(pore>2.5); c[mask]*=.86
save(c,'travertine_c.webp',1024); mats['travertine']=dict(map='travertine_c.webp',tile=2.0,roughness=.5,metal=0,avg=[round(float(x),4) for x in (base/255)**2.2])
def marble(n,base,vein,amt,size,joint):
    w1,w2=noise(3,3)*46,noise(3,3)*46; yy,xx=np.mgrid[0:N,0:N]
    def warp(z): return z[(yy+w1.astype(int))%N,(xx+w2.astype(int))%N]
    a=warp(noise(2.4,2.4)); b=warp(noise(5,5)); cl=noise(2,2)
    v=np.exp(-(np.abs(a)/.045)**1.1)*(.35+.65*np.clip(cl*.6+.5,0,1))+.45*np.exp(-(np.abs(b)/.03)**1.1)*np.clip(cl*.7+.4,0,1)
    v=np.clip(v,0,1)[...,None]*amt; c=np.array(base,float)*(1+.012*cl[...,None]+.010*noise(12,12)[...,None]); c=c*(1-v)+np.array(vein,float)*v
    if joint:
        o=c.copy(); h=N//2
        for i in range(2):
            for j in range(2): c[i*h:(i+1)*h,j*h:(j+1)*h]=np.roll(o,(i*300,j*411),(0,1))[:h,:h]*(1+.012*((i*2+j)%3-1))
        for q in (0,h): c[q:q+2,:]*=.86; c[:,q:q+2]*=.86
    save(c,f'{n}_c.webp',size,86); return [round(float(x),4) for x in (np.array(base)/255)**2.2]
mats['marble']=dict(map='marble_c.webp',tile=2.4,roughness=.13,metal=0,avg=marble('marble',(231,220,203),(176,150,120),.5,1024,True))
mats['quartz']=dict(map='quartz_c.webp',tile=1.8,roughness=.18,metal=0,avg=marble('quartz',(240,235,226),(168,152,136),.55,1024,False))
P=lambda h,r,m=0,**k: dict(color=h,roughness=r,metal=m,avg=[round((int(h[i:i+2],16)/255)**2.2,4) for i in (1,3,5)],**k)
mats.update(ceil=P('#f3ece0',.95),brass=P('#c89b58',.28,1),bronze=P('#3a2d24',.38,.7),black=P('#151413',.35),blackglass=P('#0b0c0e',.06),ceramic=P('#f3efe8',.12),stoneware=P('#a4836a',.7),stonewareb=P('#d9cdbb',.75),charc=P('#4b443e',.7),
 steel=P('#c9ccce',.25,1),mirror=P('#e8eaea',.02,1),lacq=P('#d9cbb6',.35),lacqd=P('#5a4a3f',.4),book1=P('#7c4a36',.8),book2=P('#d8ccb8',.8),book3=P('#4f5a4a',.8),art1=P('#e9dfcd',.9),artr=P('#a5553c',.85),artb=P('#5b4a40',.85),artg=P('#8a9676',.85),artk=P('#c9a876',.85),
 soil=P('#3a2a1e',1),leafp=P('#3f6a2c',.6),ext=P('#efe9de',.9),cap=P('#3b2a20',.8),
 led=P('#ffd9a6',.5,0,emissive='#ffc887',e=9),bulb=P('#fff0d8',.5,0,emissive='#ffe3b8',e=9),shade=P('#ffe8c4',.8,0,emissive='#ffd39a',e=2.6),flame=P('#ffb14e',.5,0,emissive='#ff9d3a',e=9))
json.dump(mats,open('materials.json','w'),indent=0)
W=Image.new('RGB',(6*256,4*256))
for i,n in enumerate(k for k in mats if 'map' in mats[k]): W.paste(Image.open(f'{O}/{n}_c.webp').resize((256,256)),((i%6)*256,(i//6)*256))
W.save('sheet.jpg'); print(sum(os.path.getsize(f'{O}/{f}') for f in os.listdir(O))/1e6,'MB')
