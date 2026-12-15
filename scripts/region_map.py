import json,math,subprocess,os,numpy as np,cv2,time
R='/home/claude/vraj-2'; la0,lo0=21.2318382,72.913286; DX,DZ=-8,15
X=lambda la,lo:((lo-lo0)*111320*math.cos(math.radians(la0))+DX, -(la-la0)*111320*1.0+DZ)
o=json.load(open('o3.json'))['elements']
for e in o:
    if (e.get('tags',{}).get('name') or '')=='Surat Airport': print('airport',e.get('center') or e.get('bounds'),e.get('lat'))
import re
s=open('loc.osm').read(); m=re.search(r'<node id="[^"]*"[^>]*lat="([\d.]+)" lon="([\d.]+)"[^>]*>(?:(?!</node>).)*Shyamdham Mandir BRTS',s,re.S); print(m and m.groups())
P=[ # id, cat, lat, lng, names en gu hi, note
('ncthakar','edu',21.23523,72.91321,'N. C. Thakar School','એન. સી. ઠાકર સ્કૂલ','एन. सी. ठाकर स्कूल',''),
('orr','road',21.23395,72.91661,'Outer Ring Road','આઉટર રિંગ રોડ','आउटर रिंग रोड',''),
('brts','transit',0,0,'Shyamdham Mandir BRTS','શ્યામધામ મંદિર BRTS','श्यामधाम मंदिर BRTS',''),
('metro','transit',21.23159,72.90312,'Sarthana Metro station','સરથાણા મેટ્રો સ્ટેશન','सरथाणा मेट्रो स्टेशन','uc'),
('hospital','health',21.22943,72.90006,'Dhyey Multispeciality Hospital','ધ્યેય મલ્ટીસ્પેશિયાલિટી હોસ્પિટલ','ध्येय मल्टीस्पेशलिटी हॉस्पिटल',''),
('zoo','fun',21.23204,72.89815,'Sarthana Nature Park and Zoo','સરથાણા નેચર પાર્ક અને ઝૂ','सरथाणा नेचर पार्क और ज़ू',''),
('dhiraj','shop',21.21364,72.88577,'Dhiraj Sons supermarket','ધીરજ સન્સ સુપરમાર્કેટ','धीरज सन्स सुपरमार्केट',''),
('savani','health',21.22081,72.87379,'P. P. Savani Heart Institute','પી. પી. સવાણી હાર્ટ ઇન્સ્ટિટ્યૂટ','पी. पी. सवाणी हार्ट इंस्टिट्यूट',''),
('kamrej','road',21.2700,72.9620,'Kamrej, NH 48','કામરેજ, NH 48','कामरेज, NH 48',''),
('amazia','fun',21.19456,72.86499,'Amazia Water Park','અમેઝિયા વોટર પાર્ક','अमेज़िया वॉटर पार्क',''),
('bullet','transit',21.17872,72.93219,'Surat Bullet Train station','સુરત બુલેટ ટ્રેન સ્ટેશન','सूरत बुलेट ट्रेन स्टेशन','uc'),
('rail','transit',21.20503,72.84074,'Surat Railway Station','સુરત રેલવે સ્ટેશન','सूरत रेलवे स्टेशन',''),
('airport','transit',21.1170,72.7420,'Surat Airport','સુરત એરપોર્ટ','सूरत एयरपोर्ट',''),
]
def osrm(a,b):
    for k in range(5):
        r=subprocess.run(['curl','-s','-m','40',f'https://router.project-osrm.org/route/v1/driving/{a[1]},{a[0]};{b[1]},{b[0]}?overview=full&geometries=geojson'],capture_output=True,text=True).stdout
        try:
            j=json.loads(r); return j['routes'][0]
        except Exception as e: time.sleep(3)
def simp(p,tol):
    from shapely.geometry import LineString
    return list(LineString(p).simplify(tol).coords)
out=[]
gate=(21.23184,72.91382)
for q in P:
    q=list(q)
    if q[0]=='brts': q[2],q[3]=map(float,m.groups())
    c=[osrm(gate,(q[2]+a,q[3]+b)) for a,b in ((0,0),(.0004,0),(-.0004,0),(0,.0004),(0,-.0004))] if q[0] in('metro','hospital','zoo','dhiraj','savani') else [osrm(gate,(21.23419,72.91309) if q[0]=='ncthakar' else (q[2],q[3]))]
    r=min([k for k in c if k],key=lambda k:k['distance']); pts=[X(c[1],c[0]) for c in r['geometry']['coordinates']]
    pts=[(43,0)]+pts
    if q[0] not in('airport',): pts=pts+[X(q[2],q[3])] if math.dist(pts[-1],X(q[2],q[3]))<400 else pts
    x,z=X(q[2],q[3]); t=12 if r['distance']>3000 else 3
    out.append(dict(id=q[0],cat=q[1],x=round(x),z=round(z),n=[q[4],q[5],q[6]],note=q[7],km=round(r['distance']/1000,1),min=max(1,math.ceil(r['duration']/60)),r=[round(v) for p in simp(pts,t) for v in p]))
    print(q[0],round(x),round(z),r['distance'],r['duration'],len(out[-1]['r'])//2)
json.dump(out,open(R+'/src/data/places.json','w'),ensure_ascii=False,separators=(',',':')); print(os.path.getsize(R+'/src/data/places.json'))
# region map: R roads, G water, B rail + built tint
S=20480; N=4096; mpp=S/N; X0,Z0=-12500,-8500
img=np.zeros((N,N,3),np.uint8)
def T(pl,sh=4): return np.round(np.array([((x-X0)/mpp*2**sh,(z-Z0)/mpp*2**sh) for x,z in pl])).astype(np.int32)
G=lambda g:[X(p['lat'],p['lon']) for p in g]
W=img[...,1].copy(); wl=[]
for e in [e for e in json.load(open('r2.json'))['elements'] if e['type']!='relation']+json.load(open('r3.json'))['elements']:
    t=e.get('tags',{})
    if e['type']=='relation':
        # stitch rings
        for role,c in(('outer',255),('inner',0)):
            segs=[G(mm['geometry']) for mm in e['members'] if mm.get('geometry') and mm.get('role')==role]
            while segs:
                a=segs.pop(0); ch=True
                while ch and math.dist(a[0],a[-1])>1:
                    ch=False
                    for i,b in enumerate(segs):
                        if math.dist(a[-1],b[0])<1: a+=b[1:]; segs.pop(i); ch=True; break
                        if math.dist(a[-1],b[-1])<1: a+=b[::-1][1:]; segs.pop(i); ch=True; break
                cv2.fillPoly(W,[T(a)],c,cv2.LINE_AA,4)
    elif t.get('natural')=='water': cv2.fillPoly(W,[T(G(e['geometry']))],255,cv2.LINE_AA,4)
    elif t.get('waterway')=='river': wl.append((t.get('name'),len(e['geometry']))); cv2.polylines(W,[T(G(e['geometry']))],False,255,3,cv2.LINE_AA,4)
    elif 'railway' in t: 
        b=img[...,2].copy(); cv2.polylines(b,[T(G(e['geometry']))],False,255,2,cv2.LINE_AA,4); img[...,2]=b
print(wl[:10],(W>0).mean())
A=np.zeros((N,N),np.uint8); wd={'motorway':8,'trunk':7,'primary':5,'secondary':4,'tertiary':2}
E=[e for e in json.load(open('r1.json'))['elements'] if 'geometry' in e]
for lv,br in(('tertiary',110),('secondary',170),('primary',215),('trunk',255),('motorway',255)):
    for e in E:
        if e['tags']['highway'].replace('_link','')==lv: cv2.polylines(A,[T(G(e['geometry']))],False,br,wd[lv],cv2.LINE_AA,4)
img[...,0]=A; img[...,1]=W
cv2.imwrite(R+'/public/map/region_4k.webp',img[...,::-1],[cv2.IMWRITE_WEBP_QUALITY,80]); cv2.imwrite(R+'/public/map/region_2k.webp',cv2.resize(img,(2048,2048),interpolation=cv2.INTER_AREA)[...,::-1],[cv2.IMWRITE_WEBP_QUALITY,82])
print(os.path.getsize(R+'/public/map/region_4k.webp')//1024,os.path.getsize(R+'/public/map/region_2k.webp')//1024); cv2.imwrite('region.jpg',cv2.resize(img,(1400,1400),interpolation=cv2.INTER_AREA)[...,::-1])
