import sys,json,os; sys.path.insert(0,os.path.dirname(__file__)); from common import *
from bpy_extras.object_utils import world_to_camera_view
spp=int(sys.argv[1]); scale=float(sys.argv[2]); W,H=int(1680*scale),int(500*scale)
s=reset(W,H,spp); s.view_settings.look='AgX - Medium High Contrast'; s.view_settings.exposure=.12; world((.32,.26,.2),.10)
stone=mat('stone',(.55,.45,.33),rough=.62,c2=(.33,.25,.17),scale=2.2,bump=.35)
wall=mat('wall',(.21,.165,.125),rough=.8,c2=(.11,.083,.06),scale=1.6,bump=.5)
floor=mat('floor',(.17,.135,.10),rough=.38,c2=(.11,.08,.055),scale=1.2,bump=.25,tiles=1.5)
marble=mat('marble',(.62,.55,.45),rough=.4,c2=(.42,.35,.27),scale=1.5,bump=.15)
gold=mat('gold',(.90,.60,.22),metal=1,rough=.5); flame=mat('flame',(1,.5,.1),emit=(1,.42,.08),est=38)
dark=mat('dark',(.06,.045,.035),rough=.9)
box(-16,16,-8,12,-.2,0,floor,0)
def ring(r0,r1,z0,z1,m,a0=0,a1=math.pi,n=96,bv=.045):
    v=[];f=[]
    for i in range(n+1):
        a=a0+(a1-a0)*i/n; c,q=math.cos(a),math.sin(a); v+=[(r0*c,r0*q,z0),(r1*c,r1*q,z0),(r1*c,r1*q,z1),(r0*c,r0*q,z1)]
    for i in range(n):
        for k in range(4): k2=(k+1)%4; f.append((i*4+k,i*4+k2,i*4+4+k2,i*4+4+k))
    f+= [(3,2,1,0),tuple(n*4+k for k in range(4))]
    o=mesh('ring',v,f,m,bevel=bv); return o
R=[2.75,3.85,4.95]; Z=[.42,.92,1.42]
ring(2.02,2.2,0,.14,marble)
# Drei Bänke, eine je Partei, getrennt durch Treppengänge
deg=math.radians; BLOCK=[(121.5,180),(65,115),(0,58.5)]
tuch=[mat('t%d'%i,c,rough=.95,c2=tuple(v*.6 for v in c),scale=9,bump=.2) for i,c in enumerate([(.15,.085,.02),(.11,.105,.095),(.10,.012,.01)])]
for (a0,a1),t in zip(BLOCK,tuch):
    for r,z in zip(R,Z):
        ring(r-.55,r+.56,0,z,stone,deg(a0),deg(a1),48); ring(r-.59,r-.40,z-.10,z+.015,marble,deg(a0),deg(a1),48,bv=.03)
        ring(r-.36,r+.38,z,z+.05,t,deg(a0+1.6),deg(a1-1.6),48,bv=.02)
for a0,a1 in((115,121.5),(58.5,65)):
    for i in range(7): ring(2.35+i*.45,5.5,0,.10+i*.17,stone,deg(a0),deg(a1),8,bv=.02)
ring(5.5,5.82,0,1.95,stone); ring(5.42,5.92,1.95,2.07,marble)
for sx in(-1,1):
    box(sx*5.86-.32,sx*5.86+.32,-.42,.22,0,2.0,stone); box(sx*5.86-.4,sx*5.86+.4,-.5,.3,2.0,2.14,marble)
# Hallenwand auf Ellipse mit Bogennischen
A,B=12.6,8.4; N=13; P=[]
ts=[math.pi*i/2000 for i in range(2001)]; L=[0]
for i in range(2000): L.append(L[-1]+math.hypot(A*(math.cos(ts[i+1])-math.cos(ts[i])),B*(math.sin(ts[i+1])-math.sin(ts[i]))))
for k in range(N+1):
    d=L[-1]*k/N; i=min(range(2001),key=lambda j:abs(L[j]-d)); P.append(Vector((A*math.cos(ts[i]),B*math.sin(ts[i])-.6,0)))
for k in range(N):
    p,q=P[k],P[k+1]; w=(q-p).length; mid=(p+q)/2; ang=math.atan2(q.y-p.y,q.x-p.x); a=w*.30; h=2.35
    arch=[(a,.25),(a,h)]+[(a*math.cos(t*math.pi/16),h+a*math.sin(t*math.pi/16)) for t in range(1,16)]+[(-a,h),(-a,.25)]
    hw=w/2+.05
    o=curve([[(-hw,0),(hw,0),(hw,9),(-hw,9)],arch],wall,extrude=.28,bevel=.02,fill='BOTH',dim='2D'); o.location=mid; o.rotation_euler=(math.pi/2,0,ang)
    nrm=Vector((-math.sin(ang),math.cos(ang),0)); nrm=nrm if nrm.dot(mid)>0 else -nrm
    tr=[(x*1.0,y,0) for x,y in arch]; o=curve([tr],marble,bevel=.075,closed=False); o.location=mid-nrm*.29; o.rotation_euler=(math.pi/2,0,ang)
    b=curve([[(-hw,0),(hw,0),(hw,9),(-hw,9)]],wall,extrude=.05,fill='BOTH',dim='2D'); b.location=mid+nrm*1.0; b.rotation_euler=(math.pi/2,0,ang)
    if k in(1,3,5,7,9,11):
        c=mid-nrm*.12
        lathe([(.24,0),(.2,.1),(.06,.2),(.05,1.25),(.19,1.42),(.23,1.52),(.0,1.5)],gold,loc=(c.x,c.y,.25))
        sphere((c.x,c.y,2.02),(.10,.10,.24),flame); point((c.x-nrm.x*.45,c.y-nrm.y*.45,2.3),62,(1,.50,.18),.16)
for p in P[1:-1]:
    d=Vector((p.x,p.y+.6,0)).normalized(); c=p-d*.32
    lathe([(.34,0),(.34,.18),(.27,.28),(.24,.34),(.21,3.6),(.27,3.7),(.33,3.95),(.36,4.1)],marble,loc=(c.x,c.y,0),n=120)
for i in range(N): # Gesims
    p,q=P[i],P[i+1]; mid=(p+q)/2; ang=math.atan2(q.y-p.y,q.x-p.x); o=box(-(q-p).length/2-.1,(q-p).length/2+.1,-.62,.62,4.1,4.4,marble); o.location=mid; o.rotation_euler=(0,0,ang)
# Vordergrund-Säulen
for sx in(-1,1):
    c=(sx*11.0,-.6,0); box(c[0]-.62,c[0]+.62,c[1]-.62,c[1]+.62,0,.3,marble)
    lathe([(.6,.3),(.62,.4),(.55,.5),(.5,.56),(.56,.64),(.47,.72)],marble,loc=c); lathe([(.45,.7),(.43,1.8),(.38,3.75)],marble,loc=c,n=240,flute=.09)
    lathe([(.42,3.75),(.44,3.82),(.40,3.88)],gold,loc=c)
    for lv,(z,r,n) in enumerate([(3.86,.42,12),(4.08,.46,12)]):
        for i in range(n):
            a=2*math.pi*(i+lv*.5)/n; sphere((c[0]+r*math.cos(a),c[1]+r*math.sin(a),z+.14),(.07,.12,.2),marble,rot=(0,-.35,a),seg=12)
    lathe([(.40,3.88),(.44,4.3),(.58,4.42)],marble,loc=c)
    for a in(45,135,225,315): sphere((c[0]+.6*math.cos(math.radians(a)),c[1]+.6*math.sin(math.radians(a)),4.36),(.13,.13,.13),marble)
    box(c[0]-.68,c[0]+.68,c[1]-.68,c[1]+.68,4.46,4.62,marble)
# Adler auf Sockel
y=-1.05
box(-.72,.72,y-.42,y+.42,0,.12,marble); box(-.56,.56,y-.32,y+.32,.12,.46,stone); box(-.68,.68,y-.4,y+.4,.46,.56,marble)
eagle(gold,.74,(0,y,1.20)); sphere((0,y-.04,1.70),(.10,.12,.10),gold); sphere((.10,y-.06,1.69),(.08,.05,.035),gold)
for sgn in(-1,1):
    for i in range(9):
        a=-math.pi/2+sgn*(.15+i*.235); r=.74; px,pz=r*math.cos(a),1.24+r*math.sin(a)
        for k in(-.45,.45):
            o=leaf(gold,(0,0),0,.25,.11,.5); o.location=(px,y-.13,pz); o.rotation_euler=(math.pi/2,0,0); o.rotation_euler=(math.pi/2,-(a+sgn*math.pi/2+k),0)
area((0,-1.0,9),(0,3,0),2.6,950,(1,.86,.66)); area((-7,-7,8),(0,2,0),5,60,(1,.8,.6)); area((3,-9,4),(0,1,0.6),3,130,(1,.85,.65))
cam=camera((0,-21.5,14.6),(0,2.45,1.35),lens=50); cam.data.sensor_width=36
cam.data.lens=36*Vector((0,23.95,13.25)).length/25.2
bpy.context.view_layer.update()
out=[]
for a0,a1 in((172,127.5),(110.5,69.5),(52.5,8)):
    blk=[]
    for i,n in enumerate((3,3,4)):
        for k in range(n):
            pad=(0.5/R[i])*57.3*.35; f=k/(n-1); a=deg(a0-pad+(a1-a0+2*pad)*f); v=world_to_camera_view(s,cam,Vector((R[i]*math.cos(a),R[i]*math.sin(a),Z[i]+.1))); blk.append([v.x*840,(1-v.y)*250,f+i*.01])
    out.append([[round(q[0],1),round(q[1],1)] for q in sorted(blk,key=lambda q:q[2])])
json.dump(out,open('seats_out.json','w')); render('out/curia.png')
