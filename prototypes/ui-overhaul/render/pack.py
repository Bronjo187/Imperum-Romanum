from PIL import Image,ImageFilter,ImageEnhance,ImageDraw
import numpy as np, os, sys
from scipy import ndimage as nd
D='/home/user/Imperum-Romanum/prototypes/ui-overhaul/bilder/'
def antik(n,f,sat,q=88):
    i=Image.open(f'out/{n}.png').convert('RGBA'); a=i.getchannel('A'); r=ImageEnhance.Color(i.convert('RGB')).enhance(sat); r=r.point(lambda v:int(255*(v/255)**1.18*f)); r=r.convert('RGBA'); r.putalpha(a); r.save(D+n+'.webp',quality=q,method=6)
def nahtlos():
    a=np.asarray(Image.open('out/frame.png').convert('RGBA')).astype(float).copy(); T=16; c=128; e=480-128
    for ax in (0,1):
        b=a if ax==0 else a.transpose(1,0,2)
        for sl in (slice(0,40),slice(440,480)):
            m=b[sl,c:e].reshape(40,-1,T,4).mean(1); b[sl,c:e]=np.tile(m,(1,(e-c)//T,1))
    Image.fromarray(a.clip(0,255).astype('uint8')).save('out/frame_n.png')
nahtlos(); antik('frame_n',.80,.72); os.replace(D+'frame_n.webp',D+'frame.webp'); antik('crest',.88,.8); antik('branch',.88,.8); antik('button',.78,.75); antik('seal',.75,.75)
c=Image.open('out/coins.png')
for k,n in enumerate(['gold','silber','rot']): ImageEnhance.Brightness(c.crop((k*64,0,k*64+64,64))).enhance([1,1,.72][k]).save(D+f'muenze-{n}.webp',quality=92)
for n in ['marble','red','green','slate']: Image.open(f'out/{n}.png').convert('RGB').save(D+n+'.webp',quality=80,method=6)
Image.open('out/curia.png').convert('RGB').save(D+'curia.webp',quality=84,method=6)
# Himmel der Kartenaufnahme durch Holztisch ersetzen (nur in der Probe)
m=np.asarray(Image.open('map.jpg').convert('RGB')).astype(float); w=np.asarray(Image.open('out/wood.png').convert('RGB').resize((1440,860),Image.LANCZOS)).astype(float)
k=(m[...,2]>165)&(m[...,2]-m[...,0]>30)&(m[...,1]>130); lab,n=nd.label(k); sz=nd.sum(k,lab,range(1,n+1)); print(sorted(sz)[-5:])
big=np.isin(lab,[i+1 for i,s in enumerate(sz) if s>4000]); big=nd.binary_closing(big,iterations=2); big=nd.binary_dilation(big,iterations=2)
a=nd.gaussian_filter(big.astype(float),.8)[...,None]
sh=1-.6*nd.gaussian_filter((~big).astype(float),22)[...,None]
o=m*(1-a)+w*sh*a; Image.fromarray(o.clip(0,255).astype('uint8')).save(D+'karte-holz.webp',quality=84,method=6)
