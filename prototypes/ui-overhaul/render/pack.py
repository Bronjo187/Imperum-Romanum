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
nahtlos(); antik('frame_n',.85,.7); os.replace(D+'frame_n.webp',D+'frame.webp')
c=Image.open('out/coins.png')
for k,n in enumerate(['gold','silber','rot']): ImageEnhance.Brightness(c.crop((k*64,0,k*64+64,64))).enhance([1,1,.72][k]).save(D+f'muenze-{n}.webp',quality=92)
for n in ['marble','red','pergament','slate']: Image.open(f'out/{n}.png').convert('RGB').save(D+n+'.webp',quality=80,method=6)
Image.open('out/curia.png').convert('RGB').point(lambda v:int(255*(v/255)**.72)).save(D+'curia.webp',quality=84,method=6)
# Himmel der Kartenaufnahme durch Holztisch ersetzen (nur in der Probe)
m=np.asarray(Image.open('map.jpg').convert('RGB')).astype(float); w=np.asarray(Image.open('out/wood.png').convert('RGB').resize((1440,860),Image.LANCZOS)).astype(float)
k=(m[...,2]>165)&(m[...,2]-m[...,0]>30)&(m[...,1]>130); lab,n=nd.label(k); sz=nd.sum(k,lab,range(1,n+1)); print(sorted(sz)[-5:])
big=np.isin(lab,[i+1 for i,s in enumerate(sz) if s>4000]); big=nd.binary_closing(big,iterations=2); big=nd.binary_dilation(big,iterations=2)
a=nd.gaussian_filter(big.astype(float),.8)[...,None]
sh=1-.25*nd.gaussian_filter((~big).astype(float),22)[...,None]
w=255*(w/255)**.62*np.array([1.,.97,.93]); o=m*(1-a)+w*sh*a; Image.fromarray(o.clip(0,255).astype('uint8')).save(D+'karte-holz.webp',quality=84,method=6)

# Pergament spiegeln, damit es ohne sichtbare Kanten kachelt
from PIL import ImageOps
import glob
for z in glob.glob('/home/user/Imperum-Romanum/prototypes/ui-overhaul/bilder/pergament.webp'):
    p=Image.open(z).convert('RGB').resize((720,300)).point(lambda v:min(255,int(v*1.1))); w=Image.new('RGB',(1440,600))
    for i,q in enumerate([p,ImageOps.mirror(p),ImageOps.flip(p),ImageOps.flip(ImageOps.mirror(p))]): w.paste(q,(i%2*720,i//2*300))
    w.save(z,quality=82)
