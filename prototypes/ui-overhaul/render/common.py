import bpy, math, random
from mathutils import Vector
def reset(w,h,spp=96,transparent=False):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    s=bpy.context.scene; s.render.engine='CYCLES'; s.cycles.device='CPU'; s.cycles.samples=spp
    s.cycles.use_denoising=True; s.render.resolution_x=w; s.render.resolution_y=h
    s.render.film_transparent=transparent; s.view_settings.view_transform='AgX' if not transparent else 'Standard'
    s.render.image_settings.file_format='PNG'; s.render.image_settings.color_mode='RGBA' if transparent else 'RGB'
    s.world=bpy.data.worlds.new('w'); s.world.use_nodes=True
    return s
def world(c,st):
    b=bpy.context.scene.world.node_tree.nodes.get('Background')
    b.inputs[0].default_value=(*c,1); b.inputs[1].default_value=st
def mat(name,c,metal=0,rough=.6,c2=None,scale=4,bump=0,detail=8,emit=None,est=0,tiles=None):
    m=bpy.data.materials.new(name); m.use_nodes=True; n=m.node_tree.nodes; l=m.node_tree.links; p=n.get('Principled BSDF')
    p.inputs['Base Color'].default_value=(*c,1); p.inputs['Metallic'].default_value=metal; p.inputs['Roughness'].default_value=rough
    if emit: p.inputs['Emission Color'].default_value=(*emit,1); p.inputs['Emission Strength'].default_value=est
    if c2 or bump:
        g=n.new('ShaderNodeNewGeometry')
        t=n.new('ShaderNodeTexNoise'); t.inputs['Scale'].default_value=scale; t.inputs['Detail'].default_value=detail; t.inputs['Roughness'].default_value=.65
        l.new(g.outputs['Position'],t.inputs['Vector']); src=t.outputs['Fac']
        if c2:
            r=n.new('ShaderNodeValToRGB'); r.color_ramp.elements[0].position=.32; r.color_ramp.elements[1].position=.68
            r.color_ramp.elements[0].color=(*c2,1); r.color_ramp.elements[1].color=(*c,1); l.new(src,r.inputs[0]); col=r.outputs[0]
            if tiles:
                b=n.new('ShaderNodeTexBrick'); b.inputs['Scale'].default_value=1; b.inputs['Brick Width'].default_value=tiles; b.inputs['Row Height'].default_value=tiles*.62; b.inputs['Mortar Size'].default_value=.018; b.inputs['Mortar'].default_value=(.01,.007,.005,1)
                l.new(g.outputs['Position'],b.inputs['Vector']); l.new(col,b.inputs['Color1'])
                h=n.new('ShaderNodeHueSaturation'); h.inputs['Value'].default_value=.68; l.new(col,h.inputs['Color']); l.new(h.outputs[0],b.inputs['Color2']); col=b.outputs[0]
            l.new(col,p.inputs['Base Color'])
        if bump:
            b=n.new('ShaderNodeBump'); b.inputs['Strength'].default_value=bump; b.inputs['Distance'].default_value=.05; l.new(src,b.inputs['Height']); l.new(b.outputs[0],p.inputs['Normal'])
    return m
def mesh(name,v,f,m,smooth=False,bevel=0):
    d=bpy.data.meshes.new(name); d.from_pydata(v,[],f); d.update(); o=bpy.data.objects.new(name,d); bpy.context.collection.objects.link(o); d.materials.append(m)
    if smooth:
        for p in d.polygons:p.use_smooth=True
    if bevel:
        b=o.modifiers.new('b','BEVEL'); b.width=bevel; b.segments=3; b.limit_method='ANGLE'
    return o
def box(x0,x1,y0,y1,z0,z1,m,bevel=.03):
    v=[(x,y,z) for z in(z0,z1) for x,y in((x0,y0),(x1,y0),(x1,y1),(x0,y1))]
    return mesh('box',v,[(3,2,1,0),(4,5,6,7),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7)],m,bevel=bevel)
def lathe(prof,m,n=48,loc=(0,0,0),flute=0):
    v=[];f=[]
    for r,z in prof:
        for i in range(n):
            a=2*math.pi*i/n; q=r*(1-flute*(.5+.5*math.cos(a*20))) if flute else r
            v.append((loc[0]+q*math.cos(a),loc[1]+q*math.sin(a),loc[2]+z))
    for j in range(len(prof)-1):
        for i in range(n): k=(i+1)%n; f.append((j*n+i,j*n+k,(j+1)*n+k,(j+1)*n+i))
    f.append(tuple(range((len(prof)-1)*n,len(prof)*n)))
    return mesh('lathe',v,f,m,smooth=not flute)
def sphere(loc,scale,m,rot=(0,0,0),seg=20):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=seg,ring_count=seg//2,location=loc,rotation=rot); o=bpy.context.object; o.scale=scale; o.data.materials.append(m)
    for p in o.data.polygons:p.use_smooth=True
    return o
def curve(splines,m,extrude=0,bevel=0,fill='NONE',dim='3D',closed=True):
    c=bpy.data.curves.new('c','CURVE'); c.dimensions=dim; c.extrude=extrude; c.bevel_depth=bevel; c.bevel_resolution=4
    if dim=='2D': c.fill_mode=fill
    for pts in splines:
        s=c.splines.new('POLY'); s.points.add(len(pts)-1); s.use_cyclic_u=closed
        for p,q in zip(s.points,pts): p.co=(*(q if len(q)==3 else (*q,0)),1)
    o=bpy.data.objects.new('c',c); bpy.context.collection.objects.link(o); c.materials.append(m); return o
def area(loc,target,size,power,col=(1,1,1),sy=None):
    d=bpy.data.lights.new('a','AREA'); d.energy=power; d.color=col; d.size=size
    if sy: d.shape='RECTANGLE'; d.size_y=sy
    o=bpy.data.objects.new('a',d); o.location=loc; o.rotation_euler=(Vector(target)-Vector(loc)).to_track_quat('-Z','Y').to_euler(); bpy.context.collection.objects.link(o); return o
def point(loc,power,col,r=.1):
    d=bpy.data.lights.new('p','POINT'); d.energy=power; d.color=col; d.shadow_soft_size=r
    o=bpy.data.objects.new('p',d); o.location=loc; bpy.context.collection.objects.link(o)
def camera(loc,target=None,lens=50,ortho=None,shift=(0,0)):
    d=bpy.data.cameras.new('c'); o=bpy.data.objects.new('c',d); o.location=loc; bpy.context.collection.objects.link(o)
    if ortho: d.type='ORTHO'; d.ortho_scale=ortho
    else: d.lens=lens; o.rotation_euler=(Vector(target)-Vector(loc)).to_track_quat('-Z','Y').to_euler()
    d.shift_x,d.shift_y=shift; bpy.context.scene.camera=o; return o
def render(path):
    import os
    bpy.context.scene.render.filepath=os.path.abspath(path); bpy.ops.render.render(write_still=True)
# Adler (Flügel hoch), Umriss auf Breite 2 normiert
EAGLE=[(0,.62),(.10,.60),(.17,.50),(.12,.42),(.14,.30),(.30,.42),(.42,.66),(.52,.92),(.60,.80),(.70,.96),(.74,.80),(.86,.88),(.84,.70),(.97,.72),(.88,.54),(.98,.50),(.84,.36),(.90,.28),(.72,.18),(.74,.08),(.54,.04),(.36,-.02),(.24,-.14),(.30,-.36),(.20,-.34),(.18,-.50),(.08,-.42),(0,-.56)]
def eagle(m,scale,loc,rot=(math.pi/2,0,0),ex=.10,bv=.05):
    pts=EAGLE+[(-x,y) for x,y in reversed(EAGLE[1:-1])]
    o=curve([[(x*scale,y*scale) for x,y in pts]],m,extrude=ex*scale,bevel=bv*scale,fill='BOTH',dim='2D'); o.location=loc; o.rotation_euler=rot
    return o
def leaf(m,p,ang,L,W,H=.35,z=0):
    n=7; v=[];f=[]
    for i in range(n):
        t=i/(n-1); w=W*math.sin(math.pi*t**.8)*.5; ht=H*W*math.sin(math.pi*t)
        v+=[(t*L,-w,0),(t*L,-w*.5,ht*.9),(t*L,0,ht*.55),(t*L,w*.5,ht*.9),(t*L,w,0)]
    for i in range(n-1):
        for k in range(4): a=i*5+k; f.append((a,a+5,a+6,a+1))
    c,s=math.cos(ang),math.sin(ang)
    return mesh('leaf',[(p[0]+x*c-y*s,p[1]+x*s+y*c,z+h) for x,y,h in v],f,m,smooth=True)
