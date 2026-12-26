from PIL import Image,ImageFilter,ImageEnhance,ImageDraw
import numpy as np, os, sys
from scipy import ndimage as nd
D='/home/user/Imperum-Romanum/prototypes/ui-overhaul/bilder/'
def antik(n,f,sat,q=88):
    i=Image.open(f'out/{n}.png').convert('RGBA'); a=i.getchannel('A'); r=ImageEnhance.Color(i.convert('RGB')).enhance(sat); r=r.point(lambda v:int(255*(v/255)**1.18*f)); r=r.convert('RGBA'); r.putalpha(a); r.save(D+n+'.webp',quality=q,method=6)
def nahtlos():
    # je Seite ein gemitteltes Profil, in den Ecken auf Gehrung gestoßen
    a=np.asarray(Image.open('out/frame.png').convert('RGBA')).astype(float); N=480; m=slice(120,360)
    o,l=a[:,m].mean(1),a[m].mean(0); y,x=np.mgrid[:N,:N]; d=np.stack([y,N-1-y,x,N-1-x]); k=d.argmin(0)
    r=np.where((k<2)[...,None],o[y],l[x]); r[d.min(0)>=24]=0
    Image.fromarray(r.clip(0,255).astype('uint8')).save('out/frame_n.png')
nahtlos(); antik('frame_n',.4,.72); os.replace(D+'frame_n.webp',D+'frame.webp')
c=Image.open('out/coins.png')
for k,n in enumerate(['gold','silber','rot']): ImageEnhance.Brightness(c.crop((k*64,0,k*64+64,64))).enhance([1,1,.72][k]).save(D+f'muenze-{n}.webp',quality=92)
for n in ['marble','red','slate']: Image.open(f'out/{n}.png').convert('RGB').save(D+n+'.webp',quality=80,method=6)
Image.open('out/curia.png').convert('RGB').point(lambda v:int(255*(v/255)**.92)).save(D+'curia.webp',quality=84,method=6)
# Tischholz für Leisten, Rahmen und die 3D-Tischplatte (tisch.js)
w=np.asarray(Image.open('out/wood.png').convert('RGB')).astype(float); w=255*(w/255)**.82*np.array([1.02,.93,.86]); Image.fromarray(w.clip(0,255).astype('uint8')).save(D+'holz.webp',quality=82,method=6)
# Aufnahme aus der echten 3D-Szene mit eingesetztem Tisch
Image.open('m3.png').convert('RGB').save(D+'karte-holz.webp',quality=86,method=6)
