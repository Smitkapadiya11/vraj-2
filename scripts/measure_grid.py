import math,io,urllib.request,sys
from concurrent.futures import ThreadPoolExecutor
from PIL import Image,ImageDraw
lat0,lng0=21.2318382,72.913286
z=19; n=2**z
def xy(la,lo): return ((lo+180)/360*n,(1-math.log(math.tan(math.radians(la))+1/math.cos(math.radians(la)))/math.pi)/2*n)
cx,cy=xy(lat0,lng0); mpp=156543.03392*math.cos(math.radians(lat0))/n
def crop(x0,x1,z0,z1,out,px,grid=20):
    i0,i1=int(cx+x0/mpp/256),int(cx+x1/mpp/256); j0,j1=int(cy+z0/mpp/256),int(cy+z1/mpp/256)
    W=Image.new('RGB',((i1-i0+1)*256,(j1-j0+1)*256))
    def g(ij):
        i,j=ij
        try: return ij,Image.open(io.BytesIO(urllib.request.urlopen(f'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{j}/{i}',timeout=30).read())).convert('RGB')
        except Exception as e: return ij,None
    with ThreadPoolExecutor(12) as ex:
        for (i,j),t in ex.map(g,[(i,j) for i in range(i0,i1+1) for j in range(j0,j1+1)]):
            if t: W.paste(t,((i-i0)*256,(j-j0)*256))
    P=lambda x,zz:((cx-i0)*256+x/mpp,(cy-j0)*256+zz/mpp)
    a,b=P(x0,z0),P(x1,z1); W=W.crop((int(a[0]),int(a[1]),int(b[0]),int(b[1]))); s=px/W.width; W=W.resize((px,int(W.height*s)),Image.LANCZOS)
    d=ImageDraw.Draw(W); k=px/(x1-x0)
    for m in range(-1000,1001,grid):
        if x0<m<x1: d.line([((m-x0)*k,0),((m-x0)*k,W.height)],fill=(255,255,0) if m%100==0 else (150,170,170)); d.text(((m-x0)*k+2,2),str(m),fill='red')
        if z0<m<z1: d.line([(0,(m-z0)*k),(px,(m-z0)*k)],fill=(255,255,0) if m%100==0 else (150,170,170)); d.text((2,(m-z0)*k+1),str(m),fill='red')
    W.save(out)
crop(-130,100,-125,75,'core.jpg',1840,10)
crop(-330,60,-420,-60,'nw.jpg',1500,20)
crop(60,420,-420,150,'ne.jpg',1300,20)
crop(-420,420,40,460,'s.jpg',1700,20)
