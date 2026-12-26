import sys,os; sys.path.insert(0,os.path.dirname(__file__)); from common import *
what=sys.argv[1]; spp=int(sys.argv[2]); random.seed(4)
# 1 Einheit = 1 CSS-Pixel/10, Ausgabe 2x
def stage(wpx,hpx,transparent=True):
    s=reset(int(wpx*2),int(hpx*2),spp,transparent); world((.55,.42,.28),.35)
    w,h=wpx/10,hpx/10; q=max(w,h)
    camera((0,0,50),ortho=q)
    area((-q*.35,q*.9,q*.9),(0,0,0),q*.7,q*q*62,(1,.93,.78)); area((q*.8,-q*.3,q*.5),(0,0,0),q*.4,q*q*9,(1,.65,.35)); area((-q*.9,-q*.2,q*.35),(0,0,0),q*.35,q*q*7,(.75,.8,1))
    return w,h
BR=dict(c=(.50,.33,.15),metal=1,rough=.36,c2=(.20,.125,.055),scale=1.3,bump=.22)
def bronze(): return mat('br',**BR)
def bright(): return mat('gb',(.80,.56,.25),metal=1,rough=.28,c2=(.52,.33,.12),scale=2,bump=.1)
def sweep(w,h,prof,m,notch=0):
    # Rechteck mit Gehrung: Profil (Einrückung d, Höhe z)
    v=[];f=[]
    for d,z in prof:
        x,y=w/2-d,h/2-d
        v+=[(-x,-y,z),(x,-y,z),(x,y,z),(-x,y,z)]
    for i in range(len(prof)-1):
        for k in range(4): k2=(k+1)%4; f.append((i*4+k,i*4+k2,i*4+4+k2,i*4+4+k))
    return mesh('sw',v,f,m)
def rosette(m,x,y,r,z,n=8):
    for i in range(n):
        a=2*math.pi*i/n; sphere((x+r*.56*math.cos(a),y+r*.56*math.sin(a),z),(r*.44,r*.24,r*.22),m,rot=(0,0,a),seg=16)
    sphere((x,y,z+r*.08),(r*.27,r*.27,r*.3),m)
def scroll(m,x,y,s,a0,flip,b):
    pts=[]
    for i in range(60):
        t=i/59; r=s*(1-t)**.8; a=a0+flip*t*math.pi*2.6; pts.append((x+r*math.cos(a),y+r*math.sin(a),b*.6))
    curve([pts],m,bevel=b,closed=False); sphere((pts[-1][0],pts[-1][1],b*.8),(b*1.9,)*3,m)
def branch(m,x0,y0,L,ang,bend,n,ll,lw,z=.3,taper=.5):
    x,y,a=x0,y0,ang; pts=[]
    for i in range(n):
        t=i/(n-1); k=1-taper*t; pts.append((x,y,z))
        for s in(-1,1): leaf(m,(x,y),a+s*.62,ll*k,lw*k,.4,z+(.05 if s>0 else .12))
        x+=L/n*math.cos(a); y+=L/n*math.sin(a); a+=bend/n
    leaf(m,(x,y),a,ll*(1-taper),lw*(1-taper),.4,z); curve([pts],m,bevel=lw*.1,closed=False); return x,y
if what=='frame':
    w,h=stage(240,240); b=bronze(); g=bright(); dk=mat('d',(.06,.038,.02),metal=1,rough=.5)
    sweep(24,24,[(0,0),(0,.35),(.12,.5),(.28,.42),(.34,.2),(.40,.16),(1.12,.16),(1.18,.3),(1.26,.42),(1.36,.42),(1.44,.25),(1.5,0)],b)
    # Eierstab in der Kehle, Periode 0.8 -> 8px
    n=30
    for i in range(n):
        t=-12+.4+i*.8
        for x,y,r in((t,11.24,0),(t,-11.24,0),(11.24,t,1),(-11.24,t,1)): sphere((x,y,.2),(.31,.24,.26) if not r else (.24,.31,.26),g,seg=12)
    for sx in(-1,1):
        for sy in(-1,1):
            x,y=sx*10.75,sy*10.75
            box(x-1.25,x+1.25,y-1.25,y+1.25,0,.75,b,.14); box(x-.95,x+.95,y-.95,y+.95,.6,.78,dk,.05)
            curve([[(x-.95,y-.95,.78),(x+.95,y-.95,.78),(x+.95,y+.95,.78),(x-.95,y+.95,.78)]],g,bevel=.07); rosette(g,x,y,.82,.85)
            for ax in(0,1):
                p=(x-sx*2.35,y-sy*.55) if ax==0 else (x-sx*.55,y-sy*2.35)
                a=math.atan2(0,-sx) if ax==0 else math.atan2(-sy,0)
                fl=(1 if sx*sy>0 else -1)*(1 if ax==0 else -1)
                scroll(g,p[0]-(sx*.35 if ax==0 else 0)+(0 if ax==0 else -sx*.35),p[1]-(sy*.35 if ax==0 else 0)+(0 if ax==0 else -sy*.35),.72,a+math.pi,fl,.12)
                q=(p[0]-sx*1.0,p[1]-sy*.1) if ax==0 else (p[0]-sx*.1,p[1]-sy*1.0)
                leaf(g,q,a,1.7,.7,.4,.3); leaf(g,q,a+fl*.45,1.2,.5,.4,.36)
if what=='crest':
    w,h=stage(260,60); g=bright(); b=bronze()
    for s in(-1,1):
        branch(g,s*1.7,-1.9,8.6,math.pi/2-s*(math.pi/2-.42),-s*.62,11,1.75,.72,.3,.45)
        for i in range(11):
            a=-math.pi/2+s*(.2+i*.245); r=1.95; leaf(g,(r*math.cos(a),-.35+r*math.sin(a)),a+s*(math.pi/2+.35),1.0,.42,.45,.5); leaf(g,(r*math.cos(a),-.35+r*math.sin(a)),a+s*(math.pi/2-.5),1.0,.42,.45,.55)
    lathe([(1.75,0),(1.75,.25),(1.55,.35),(1.5,.22)],b,loc=(0,-.35,0)); rosette(g,0,-.35,1.35,.45,8)
if what=='branch':
    w,h=stage(26,52); g=bright(); branch(g,.7,-2.3,4.5,math.pi*.62,-1.0,8,1.15,.5,.3,.35)
if what=='button':
    w,h=stage(80,48); g=mat('gg',(.72,.50,.24),metal=1,rough=.34); b=g; n=.7
    def ol(d,z): x,y=4-d,2.4-d; return [(-x+n,-y,z),(x-n,-y,z),(x-n,-y+n,z),(x,-y+n,z),(x,y-n,z),(x-n,y-n,z),(x-n,y,z),(-x+n,y,z),(-x+n,y-n,z),(-x,y-n,z),(-x,-y+n,z),(-x+n,-y+n,z)]
    curve([ol(.12,.1)],b,bevel=.12); 
    x,y=4-.36,2.4-.36; curve([[(-x,-y,.05),(x,-y,.05),(x,y,.05),(-x,y,.05)]],g,bevel=.045)
    for sx in(-1,1):
        for sy in(-1,1): scroll(g,sx*3.05,sy*1.62,.34,math.pi/2*(1-sx)+(0),sx*sy,.05); sphere((sx*(4-.36),sy*(2.4-.36),.1),(.15,.15,.12),g,seg=12)
if what=='coins':
    w,h=stage(96,32)
    for i,(c,c2) in enumerate([((.95,.62,.17),(.7,.4,.08)),((.72,.72,.70),(.45,.45,.45)),((.62,.05,.035),(.36,.02,.015))]):
        m=mat('c',c,metal=.9 if i<2 else .35,rough=.24,c2=c2,scale=3,bump=.05); x=(i-1)*3.2
        lathe([(1.42,0),(1.42,.3),(1.34,.42),(1.18,.42),(1.08,.28),(.98,.26),(.8,.42),(.45,.54),(.0,.58)],m,loc=(x,0,0),n=64)
if what=='seal':
    w,h=stage(64,64); g=bright(); b=bronze(); lathe([(3.05,0),(3.05,.4),(2.85,.6),(2.6,.6),(2.45,.3),(0.0,.28)],b,n=96)
    lathe([(2.42,.3),(2.38,.4),(2.3,.3)],g,n=96)
if what in('marble','slate','red','wood','green'):
    sz=dict(marble=(720,110),slate=(512,512),red=(860,64),wood=(1440,860),green=(700,64))[what]
    s=stage(*sz,transparent=False); s=bpy.context.scene; s.view_settings.view_transform='Standard'; s.view_settings.exposure=-2.1
    if what=='wood': bpy.context.scene.render.resolution_percentage=50
    w,h=s=(sz[0]/10,sz[1]/10)
    m=bpy.data.materials.new('t'); m.use_nodes=True; n=m.node_tree.nodes; l=m.node_tree.links; p=n.get('Principled BSDF'); g=n.new('ShaderNodeNewGeometry')
    mp=n.new('ShaderNodeMapping'); l.new(g.outputs['Position'],mp.inputs['Vector'])
    def noise(sc,det=10,dist=0,vec=None,ro=.6):
        t=n.new('ShaderNodeTexNoise'); t.inputs['Scale'].default_value=sc; t.inputs['Detail'].default_value=det; t.inputs['Distortion'].default_value=dist; t.inputs['Roughness'].default_value=ro; l.new(vec or mp.outputs[0],t.inputs['Vector']); return t.outputs['Fac']
    def ramp(x,*st):
        r=n.new('ShaderNodeValToRGB'); e=r.color_ramp.elements
        while len(e)<len(st): e.new(.5)
        for q,(pp,c) in zip(e,st): q.position=pp; q.color=(*c,1)
        l.new(x,r.inputs[0]); return r.outputs[0]
    def mul(a,b_,f=1):
        x=n.new('ShaderNodeMixRGB'); x.blend_type='MULTIPLY'; x.inputs[0].default_value=f; l.new(a,x.inputs[1]); l.new(b_,x.inputs[2]); return x.outputs[0]
    def bump(x,st): b=n.new('ShaderNodeBump'); b.inputs['Strength'].default_value=st; b.inputs['Distance'].default_value=.3; l.new(x,b.inputs['Height']); l.new(b.outputs[0],p.inputs['Normal'])
    W=(1,1,1)
    if what=='marble':
        base=ramp(noise(.18,8,.6),(.3,(.50,.46,.41)),(.7,(.74,.71,.66))); v=ramp(noise(.09,12,2.2),(.485,W),(.5,(.42,.36,.30)),(.515,W)); v2=ramp(noise(.22,12,1.5),(.49,W),(.5,(.62,.56,.5)),(.51,W)); c=mul(mul(base,v,.8),v2,.7); p.inputs['Roughness'].default_value=.45
    if what=='slate':
        c=mul(ramp(noise(.12,10,.4),(.3,(.020,.0155,.012)),(.7,(.042,.033,.026))),ramp(noise(.1,12,2.0),(.49,W),(.5,(1.9,1.7,1.4)),(.51,W)),.6); bump(noise(.8,10),.12); p.inputs['Roughness'].default_value=.75
    if what=='green':
        c=ramp(noise(.15,10,.6),(.3,(.012,.020,.018)),(.7,(.026,.042,.037))); bump(noise(.7,10),.15); p.inputs['Roughness'].default_value=.65
    if what=='red':
        mp.inputs['Rotation'].default_value=(0,0,0); k=n.new('ShaderNodeTexVoronoi'); k.inputs['Scale'].default_value=.62; k.inputs['Randomness'].default_value=0; k.distance='MANHATTAN'; l.new(mp.outputs[0],k.inputs['Vector'])
        w_=n.new('ShaderNodeMath'); w_.operation='PINGPONG'; w_.inputs[1].default_value=.17; l.new(k.outputs['Distance'],w_.inputs[0])
        c=mul(ramp(noise(.1,6),(.3,(.095,.013,.014)),(.7,(.155,.022,.022))),ramp(w_.outputs[0],(.055,(.74,)*3),(.075,W)),.8); p.inputs['Roughness'].default_value=.7; bump(noise(3,4),.1)
    if what=='wood':
        b=n.new('ShaderNodeTexBrick'); b.inputs['Scale'].default_value=1; b.inputs['Brick Width'].default_value=95; b.inputs['Row Height'].default_value=9.5; b.inputs['Mortar Size'].default_value=.09; b.inputs['Mortar'].default_value=(.1,.1,.1,1); b.inputs['Color1'].default_value=(1,1,1,1); b.inputs['Color2'].default_value=(.62,.6,.58,1); l.new(mp.outputs[0],b.inputs['Vector'])
        m2=n.new('ShaderNodeMapping'); m2.inputs['Scale'].default_value=(.05,1,1); l.new(g.outputs['Position'],m2.inputs['Vector']); gr=noise(1.1,12,1.2,m2.outputs[0],.7)
        c=mul(ramp(gr,(.3,(.022,.010,.006)),(.55,(.075,.036,.019)),(.75,(.12,.06,.032))),b.outputs[0]); bump(gr,.25); p.inputs['Roughness'].default_value=.5
    l.new(c,p.inputs['Base Color']); mesh('pl',[(-w,-h,0),(w,-h,0),(w,h,0),(-w,h,0)],[(0,1,2,3)],m)
render('out/%s.png'%what)
