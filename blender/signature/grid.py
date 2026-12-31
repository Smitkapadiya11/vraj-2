import sys,glob,os
from PIL import Image
d,o=sys.argv[1],sys.argv[2]; ns=sys.argv[3].split(',')
W=Image.new('RGB',(1920,540*((len(ns)+1)//2)))
for i,n in enumerate(ns): W.paste(Image.open(os.path.join(d,n+'.jpg')).convert('RGB').resize((960,540)),((i%2)*960,(i//2)*540))
W.save(o,quality=88)
