"""Baut Hannibals Kriegselefanten (afrikanischer Elefant) und schreibt assets/models/elephant.glb.

    blender --background --python tools/blender/build_elephant.py
    python tools/blender/build_elephant.py        # mit dem pip-Paket `bpy`

Spiel-Koordinaten: z = Blickrichtung, y = oben, Boden y = 0. Die Silhouette ist einem Foto in
Seitenansicht nachgezogen: `side(px, py)` rechnet Bildpunkte in Einheiten um (Rückenhöhe = 1).
Ein Netz mit Vertexfarben, also ein Draw-Call je Tier.
"""

import math
from pathlib import Path

import bpy
import bmesh  # erst nach bpy verfügbar
from mathutils import Matrix, Vector, noise

OUT = Path(__file__).resolve().parents[2] / "assets" / "models" / "elephant.glb"


def lin(hex_color):
    def channel(c):
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

    return tuple(channel(int(hex_color[i : i + 2], 16) / 255) for i in (1, 3, 5))


HIDE, HIDE_DARK, HIDE_LIGHT = lin("#8d7a66"), lin("#5e5045"), lin("#a5917a")
EAR_INNER, IVORY, NAIL = lin("#7a6455"), lin("#efe3c2"), lin("#c9b99c")
PURPLE, GOLD, WOOD, WOOD_DARK = lin("#6e2460"), lin("#d9b05c"), lin("#8a6036"), lin("#5a3c22")
SKIN, EYE = lin("#9a623f"), lin("#171210")
BRONZE, BRONZE_DARK, IRON, LINEN = lin("#c9953f"), lin("#8c6428"), lin("#aab2b8"), lin("#e8ddc4")
LEATHER, CREST = lin("#4a2c18"), lin("#a3261f")


def side(px, py, x=0.0):
    """Bildpunkt der Vorlage → (x, y, z) im Spiel."""
    return Vector((x, (405 - py) / 340, (380 - px) / 340))


def to_blender(p):
    return Vector((p[0], -p[2], p[1]))


def from_blender(p):
    return Vector((p[0], p[2], -p[1]))


def ellipsoid(bm, centre, radii, detail=3):
    """Ellipsoid in Spiel-Koordinaten (radii = x, y, z)."""
    matrix = Matrix.Translation(to_blender(centre)) @ Matrix.Diagonal((radii[0], radii[2], radii[1], 1))
    bmesh.ops.create_icosphere(bm, subdivisions=detail, radius=1.0, matrix=matrix)


def tube(bm, points, radii, sides=10, cap=True):
    """Rohr mit veränderlichem Radius entlang einer Punktfolge."""
    pts = [to_blender(p) for p in points]
    rings = []
    for i, (p, r) in enumerate(zip(pts, radii)):
        axis = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
        u = axis.orthogonal().normalized() if i == 0 else (u - axis * u.dot(axis)).normalized()
        v = axis.cross(u)
        rings.append(
            [bm.verts.new(p + (u * math.cos(a) + v * math.sin(a)) * r) for a in (2 * math.pi * k / sides for k in range(sides))]
        )
    for a, b in zip(rings, rings[1:]):
        for k in range(sides):
            bm.faces.new((a[k], a[(k + 1) % sides], b[(k + 1) % sides], b[k]))
    if cap:
        bm.faces.new(rings[0][::-1])
        bm.faces.new(rings[-1])


def spline(points, steps=4):
    """Catmull-Rom durch Punkte (mit Radius als vierter Zahl)."""
    out = []
    for i in range(len(points) - 1):
        p0, p1 = points[max(i - 1, 0)], points[i]
        p2, p3 = points[i + 1], points[min(i + 2, len(points) - 1)]
        for s in range(steps):
            t = s / steps
            out.append(
                [
                    0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t**3)
                    for a, b, c, d in zip(p0, p1, p2, p3)
                ]
            )
    out.append(list(points[-1]))
    return out


def limb(bm, points, sides=12):
    """Geglättetes Rohr aus (Vector, Radius)-Paaren mit Kugeln an den Enden."""
    path = spline([(p.x, p.y, p.z, r) for p, r in points])
    tube(bm, [p[:3] for p in path], [p[3] for p in path], sides)


def mesh_object(name, bm):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    return obj


def apply(obj, kind, **settings):
    mod = obj.modifiers.new(kind, kind)
    for key, value in settings.items():
        setattr(mod, key, value)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=mod.name)


def paint(obj, shade, per_face=False):
    """Farben je Flächenecke aus Lage und Normale (Spiel-Koordinaten). `per_face` färbt jede Fläche
    einheitlich nach ihrem Mittelpunkt, für scharfe Borten."""
    mesh = obj.data
    normals = [v.normal.copy() for v in mesh.vertices]
    attr = mesh.color_attributes.new("Color", "FLOAT_COLOR", "CORNER")
    for polygon in mesh.polygons:
        face = (*shade(from_blender(polygon.center), from_blender(polygon.normal)), 1.0) if per_face else None
        for i in polygon.loop_indices:
            v = mesh.loops[i].vertex_index
            attr.data[i].color = face or (*shade(from_blender(mesh.vertices[v].co), from_blender(normals[v])), 1.0)
    mesh.color_attributes.active_color = attr


def mix(a, b, t):
    t = min(1.0, max(0.0, t))
    return tuple(p + (q - p) * t for p, q in zip(a, b))


def build_body():
    bm = bmesh.new()
    # Rumpf, Schulter, Hüfte (hängender Bauch, höchster Punkt über Schulter und Hüfte)
    ellipsoid(bm, side(415, 188), (0.26, 0.32, 0.46))
    ellipsoid(bm, side(330, 185), (0.24, 0.31, 0.24))
    ellipsoid(bm, side(505, 180), (0.25, 0.31, 0.26))
    ellipsoid(bm, side(430, 225), (0.25, 0.23, 0.33))
    # Hals, Kopf, gewölbte Stirn
    ellipsoid(bm, side(262, 160), (0.18, 0.23, 0.2))
    ellipsoid(bm, side(200, 145), (0.16, 0.22, 0.17))
    ellipsoid(bm, side(185, 105), (0.13, 0.13, 0.13))
    # Rüssel bis knapp über den Boden, Spitze leicht nach vorn
    limb(bm, [(side(175, 140), 0.125), (side(155, 215), 0.085), (side(165, 290), 0.062),
              (side(172, 360), 0.046), (side(168, 392), 0.040), (side(150, 398), 0.030)])
    for x in (-1, 1):
        # Stoßzahn-Taschen
        limb(bm, [(side(200, 180, x * 0.07), 0.07), (side(186, 228, x * 0.085), 0.045)])
    # Säulenbeine, gerade unter dem Körper (den Schritt erzeugt das Spiel), Fuß etwas breiter
    for x in (-0.15, 0.15):
        limb(bm, [(side(325, 200, x), 0.14), (side(318, 300, x), 0.088), (side(320, 380, x), 0.078),
                  (side(320, 400, x), 0.092)])
        limb(bm, [(side(505, 210, x), 0.15), (side(496, 295, x), 0.092), (side(503, 378, x), 0.074),
                  (side(505, 400, x), 0.09)])
    body = mesh_object("body", bm)
    apply(body, "REMESH", mode="VOXEL", voxel_size=0.016)
    apply(body, "SMOOTH", factor=0.6, iterations=6)
    apply(body, "DECIMATE", ratio=13000 / max(len(body.data.polygons) * 2, 1))

    # Hautfalten als feine Ringe an Rüssel und Beinen
    normals = [v.normal.copy() for v in body.data.vertices]
    for v, n in zip(body.data.vertices, normals):
        p = from_blender(v.co)
        trunk = p.z > 0.5 and p.y < 0.66
        if trunk or p.y < 0.34:
            v.co += n * (0.0045 * math.sin(p.y * (190 if trunk else 120) + noise.noise(p * 14.0) * 2.5))

    # Sohlen zurück auf den Boden
    for v in body.data.vertices:
        if v.co.z < 0.03:
            v.co.z = 0.0

    def shade(p, n):
        grain = noise.noise(p * 26.0) * 1.3 + noise.noise(p * 7.0) * 0.6
        fold = noise.noise(Vector((p.x * 9, p.y * 34, p.z * 9)))  # Querfalten
        color = mix(HIDE, HIDE_LIGHT, n.y * 0.7 + grain * 0.5)
        color = mix(color, HIDE_DARK, max(0, -n.y) * 0.7 + max(0, fold) * 0.55)
        return color

    paint(body, shade)
    return body


# Ohr-Umriss aus der Vorlage, vom Ansatz oben im Uhrzeigersinn; dritte Zahl = Abstand von der Mitte
EAR = [(222, 72, 0.13), (262, 45, 0.19), (315, 55, 0.27), (347, 90, 0.31), (328, 135, 0.32),
       (292, 165, 0.31), (262, 200, 0.29), (240, 216, 0.25), (236, 175, 0.18), (226, 118, 0.15)]


def build_ears():
    bm = bmesh.new()
    for x in (-1, 1):
        # Umriss geglättet und geschlossen
        loop = [EAR[-1], *EAR, EAR[0], EAR[1]]
        outline = [side(px, py, x * spread) for px, py, spread, _ in spline([(*p, 0) for p in loop], 3)[3:-4]]
        hub = bm.verts.new(to_blender(side(272, 112, x * 0.27)))
        ring = [bm.verts.new(to_blender(p)) for p in outline]
        for i in range(len(ring)):
            bm.faces.new((hub, ring[i], ring[(i + 1) % len(ring)]))
    ears = mesh_object("ears", bm)
    apply(ears, "SOLIDIFY", thickness=0.022, offset=0)
    apply(ears, "BEVEL", width=0.008, segments=1)
    hub = side(272, 112)

    def shade(p, n):
        rim = Vector((0, p.y - hub.y, p.z - hub.z)).length / 0.3
        color = mix(EAR_INNER, HIDE, rim + noise.noise(p * 18.0) * 0.4)
        return mix(color, HIDE_LIGHT, (rim - 0.8) * 2)

    paint(ears, shade)
    return ears


def solid(name, bm, color):
    obj = mesh_object(name, bm)
    paint(obj, lambda p, n: color(p) if callable(color) else color)
    return obj


def box(name, centre, size, color, yaw=0.0):
    bm = bmesh.new()
    matrix = Matrix.Translation(to_blender(centre)) @ Matrix.Rotation(yaw, 4, "Z") @ Matrix.Diagonal(
        (size[0], size[2], size[1], 1))
    bmesh.ops.create_cube(bm, size=1.0, matrix=matrix)
    return solid(name, bm, color)


def layer(body, name, keep, planes, color, offset):
    """Schicht auf der Haut (Decke, Gurt, Panzer): Körper an `planes` schneiden, Flächen in `keep`
    übernehmen und leicht anheben. `planes` sind (Normale, Abstand); so bleiben die Ränder scharf."""
    bm = bmesh.new()
    bm.from_mesh(body.data)
    for axis, value in planes:
        if isinstance(axis, int):
            normal = Vector((0, 0, 0))
            normal[axis] = 1
        else:
            normal = Vector(axis)
        point = to_blender(normal * (value / normal.length_squared))
        geom = [*bm.verts, *bm.edges, *bm.faces]
        bmesh.ops.bisect_plane(bm, geom=geom, plane_co=point, plane_no=to_blender(normal))
    bm.normal_update()
    drop = [f for f in bm.faces if not keep(from_blender(f.calc_center_median()), from_blender(f.normal))]
    bmesh.ops.delete(bm, geom=drop, context="FACES")
    bm.normal_update()
    for v in bm.verts:
        v.co += v.normal * offset
    for attr in list(bm.loops.layers.float_color.values()):
        bm.loops.layers.float_color.remove(attr)
    obj = mesh_object(name, bm)
    paint(obj, lambda p, n: color(p), per_face=True)
    return obj


def blanket(body):
    """Purpurdecke mit Goldsaum und Zickzackborte, Bauchgurte und Brustriemen."""
    parts = []

    def cloth(p, n):
        return -0.38 < p.z < 0.13 and p.y > 0.56

    def cloth_color(p):
        edge = min(p.z + 0.38, 0.13 - p.z, p.y - 0.56)
        if edge < 0.035:
            return GOLD
        return GOLD if 0.63 < p.y < 0.66 else PURPLE

    planes = [(2, z) for z in (-0.38, -0.345, 0.095, 0.13)] + [(1, y) for y in (0.56, 0.595, 0.63, 0.66)]
    parts.append(layer(body, "blanket", cloth, planes, cloth_color, 0.012))
    for name, z in (("girth", -0.2), ("girthFront", 0.04)):
        keep = lambda p, n, z=z: abs(p.z - z) < 0.022 and 0.2 < p.y <= 0.57
        parts.append(layer(body, name, keep, [(2, z - 0.022), (2, z + 0.022), (1, 0.57)], lambda p: LEATHER, 0.01))
    # Stirnpanzer aus Bronze mit Mittelgrat
    def plate(p, n):
        return p.z > 0.55 and 0.76 < p.y < 0.98 and abs(p.x) < 0.015 + (p.y - 0.76) * 0.42

    def plate_color(p):
        return GOLD if abs(p.x) < 0.012 or p.y > 0.95 else BRONZE

    planes = [(1, y) for y in (0.76, 0.95, 0.98)] + [(0, x) for x in (-0.012, 0.012)]
    # Schräge Seitenkanten: |x| = 0,015 + (y − 0,76) · 0,42
    planes += [((x, -0.42, 0), 0.015 - 0.76 * 0.42) for x in (-1, 1)]
    parts.append(layer(body, "chanfron", plate, planes, plate_color, 0.016))
    return parts


def blob(name, centre, radii, color):
    bm = bmesh.new()
    ellipsoid(bm, centre, radii, 2)  # Kleinteile: 80 Dreiecke reichen
    return solid(name, bm, color)


def rod(name, points, color, sides=7):
    """Rohr aus (Punkt, Radius)-Paaren ohne Glättung."""
    bm = bmesh.new()
    tube(bm, [p for p, _ in points], [r for _, r in points], sides)
    return solid(name, bm, color)


def soldier(base, pose):
    """Krieger, etwa 0,4 hoch, Blick +z. `pose`: "spear" (Wurfspeer erhoben), "bow" oder "driver"."""
    at = lambda x, y, z: base + Vector((x, y, z))
    parts = []
    if pose == "driver":  # rittlings im Nacken
        for x in (-1, 1):
            parts.append(rod("leg", [(at(x * 0.04, 0.02, 0), 0.032), (at(x * 0.13, -0.01, 0.09), 0.025),
                                     (at(x * 0.18, -0.13, 0.08), 0.02)], SKIN))
        hip = 0.02
    else:
        for x in (-1, 1):
            parts.append(rod("leg", [(at(x * 0.035, 0.0, x * 0.025), 0.024), (at(x * 0.032, 0.16, 0), 0.032)], SKIN))
        hip = 0.15
    tunic = LINEN if pose != "spear" else PURPLE
    parts.append(rod("tunic", [(at(0, hip - 0.025, 0), 0.07), (at(0, hip + 0.045, 0), 0.05)], tunic, 10))
    armor = LEATHER if pose == "driver" else BRONZE
    parts.append(blob("cuirass", at(0, hip + 0.09, 0), (0.062, 0.072, 0.045), armor))
    parts.append(rod("belt", [(at(0, hip + 0.035, 0), 0.052), (at(0, hip + 0.055, 0), 0.052)], LEATHER, 10))
    head = hip + 0.2
    parts.append(blob("head", at(0, head, 0.005), (0.038, 0.043, 0.04), SKIN))
    parts.append(blob("beard", at(0, head - 0.022, 0.022), (0.027, 0.022, 0.022), LEATHER))
    if pose == "driver":
        parts.append(blob("cloth", at(0, head + 0.022, -0.004), (0.045, 0.028, 0.047), LINEN))
    else:
        parts.append(blob("helmet", at(0, head + 0.022, -0.002), (0.046, 0.038, 0.048), BRONZE))
        parts.append(blob("crest", at(0, head + 0.07, -0.012), (0.012, 0.035, 0.055), CREST))

    def arm(x, elbow, hand):
        shoulder = at(x * 0.062, hip + 0.125, 0)
        parts.append(rod("arm", [(shoulder, 0.022), (at(*elbow), 0.018), (at(*hand), 0.014)], SKIN))
        parts.append(blob("pauldron", shoulder, (0.028, 0.024, 0.028), BRONZE_DARK))

    if pose == "spear":
        arm(-1, (-0.13, hip + 0.16, -0.03), (-0.12, hip + 0.25, 0.02))
        arm(1, (0.1, hip + 0.05, 0.03), (0.09, hip + 0.07, 0.09))
        parts.append(rod("spear", [(at(-0.12, hip + 0.21, -0.22), 0.008), (at(-0.12, hip + 0.28, 0.25), 0.008)], WOOD_DARK, 6))
        parts.append(rod("tip", [(at(-0.12, hip + 0.28, 0.25), 0.018), (at(-0.12, hip + 0.292, 0.33), 0.001)], IRON, 6))
        parts.append(blob("shield", at(0.11, hip + 0.07, 0.11), (0.075, 0.085, 0.016), PURPLE))
        parts.append(blob("rim", at(0.11, hip + 0.07, 0.116), (0.055, 0.063, 0.015), GOLD))
        parts.append(blob("umbo", at(0.11, hip + 0.07, 0.128), (0.022, 0.025, 0.014), BRONZE_DARK))
    elif pose == "bow":
        arm(1, (0.07, hip + 0.11, 0.1), (0.04, hip + 0.12, 0.19))
        arm(-1, (-0.13, hip + 0.11, -0.02), (-0.03, hip + 0.13, 0.04))
        curve = [(0.04, hip + 0.12 + h, 0.19 - 0.085 * (h / 0.14) ** 2) for h in (-0.14, -0.07, 0, 0.07, 0.14)]
        parts.append(rod("bow", [(at(*p), 0.009) for p in curve], WOOD_DARK, 6))
        parts.append(rod("string", [(at(*curve[0]), 0.0025), (at(-0.03, hip + 0.13, 0.04), 0.0025), (at(*curve[-1]), 0.0025)], LINEN, 4))
        parts.append(rod("arrow", [(at(-0.03, hip + 0.13, 0.04), 0.004), (at(0.045, hip + 0.122, 0.25), 0.004)], IRON, 5))
        parts.append(rod("quiver", [(at(0.02, hip + 0.02, -0.065), 0.024), (at(-0.04, hip + 0.17, -0.065), 0.028)], LEATHER))
    else:
        for x in (-1, 1):
            arm(x, (x * 0.1, hip + 0.06, 0.05), (x * 0.05, hip + 0.06, 0.12))
        parts.append(rod("goad", [(at(0.05, hip + 0.04, 0.1), 0.007), (at(0.09, hip + 0.16, 0.24), 0.007)], WOOD_DARK, 5))
        parts.append(rod("hook", [(at(0.09, hip + 0.16, 0.24), 0.009), (at(0.09, hip + 0.12, 0.29), 0.001)], IRON, 5))
    return parts


def build_details():
    parts = []
    for x in (-1, 1):
        tusk = [(side(188, 220, x * 0.085), 0.030), (side(170, 258, x * 0.115), 0.027),
                (side(140, 290, x * 0.14), 0.019), (side(105, 303, x * 0.13), 0.004)]
        bm = bmesh.new()
        limb(bm, tusk, 8)
        parts.append(solid("tusk", bm, IVORY))
        for t in (0.35, 0.75):  # Bronzereifen
            a, b = tusk[0][0].lerp(tusk[1][0], t), tusk[0][0].lerp(tusk[1][0], t + 0.17)
            parts.append(rod("band", [(a, 0.035), (b, 0.035)], BRONZE, 10))
        parts.append(blob("eyelid", side(188, 137, x * 0.158), (0.018, 0.028, 0.034), HIDE_DARK))
        parts.append(blob("eye", side(188, 140, x * 0.17), (0.01, 0.014, 0.017), EYE))
    for x in (-0.15, 0.15):  # Zehennägel
        for px in (320, 505):
            for turn in (-0.62, 0.0, 0.62):
                foot = side(px, 393, x) + Vector((math.sin(turn) * 0.082, 0, math.cos(turn) * 0.082))
                parts.append(blob("nail", foot, (0.024, 0.024, 0.018), NAIL))
    bm = bmesh.new()
    limb(bm, [(side(570, 185), 0.035), (side(587, 250), 0.018), (side(590, 320), 0.012)], 7)
    parts.append(solid("tail", bm, HIDE))
    parts.append(blob("tuft", side(592, 345), (0.024, 0.07, 0.03), HIDE_DARK))
    # Federbusch über dem Stirnpanzer
    for x, lean in ((-0.035, -0.05), (0.0, 0.0), (0.035, 0.05)):
        root = side(182, 90, x)
        parts.append(rod("plume", [(root, 0.012), (root + Vector((lean, 0.08, 0.01)), 0.022),
                                   (root + Vector((lean * 2, 0.13, -0.04)), 0.004)], CREST if x == 0 else PURPLE, 6))

    # Turm: Boden, Brustwehr mit Zinnen, Eckpfosten und Schilde
    deck = side(435, 84)
    box_at = lambda name, x, y, z, size, color: box(name, deck + Vector((x, y, z)), size, color)
    parts.append(box_at("cushion", 0, -0.035, 0, (0.34, 0.05, 0.44), CREST))
    parts.append(box_at("floor", 0, 0.0, 0, (0.4, 0.035, 0.5), WOOD_DARK))
    for x in (-1, 1):
        parts.append(box_at("wall", x * 0.188, 0.075, 0, (0.022, 0.12, 0.47), WOOD))
        parts.append(box_at("trim", x * 0.19, 0.137, 0, (0.032, 0.018, 0.49), BRONZE))
        for z in (-0.19, -0.063, 0.063, 0.19):
            parts.append(box_at("merlon", x * 0.19, 0.17, z, (0.026, 0.05, 0.065), WOOD))
        for z in (-0.12, 0.12):
            for r, out, color in ((0.072, 0.0, PURPLE), (0.052, 0.008, GOLD), (0.022, 0.018, BRONZE_DARK)):
                parts.append(blob("shield", deck + Vector((x * (0.205 + out), 0.07, z)), (0.012, r, r), color))
    for z in (-1, 1):
        parts.append(box_at("wall", 0, 0.075, z * 0.238, (0.4, 0.12, 0.022), WOOD))
        parts.append(box_at("trim", 0, 0.137, z * 0.24, (0.41, 0.018, 0.032), BRONZE))
        for x in (-0.188, 0.188):
            parts.append(box_at("post", x, 0.1, z * 0.24, (0.05, 0.19, 0.05), WOOD_DARK))
            parts.append(blob("knob", deck + Vector((x, 0.205, z * 0.24)), (0.032, 0.028, 0.032), BRONZE))

    parts += soldier(deck + Vector((-0.045, 0.02, 0.1)), "spear")
    parts += soldier(deck + Vector((0.055, 0.02, -0.11)), "bow")
    parts += soldier(side(262, 74), "driver")
    # Standarte am Heck
    pole = deck + Vector((-0.13, 0.02, -0.2))
    parts.append(rod("pole", [(pole, 0.009), (pole + Vector((0, 0.56, 0)), 0.007)], WOOD_DARK, 6))
    parts.append(box("flag", pole + Vector((0, 0.45, -0.07)), (0.008, 0.13, 0.13), PURPLE))
    parts.append(blob("sun", pole + Vector((0, 0.6, 0)), (0.014, 0.038, 0.038), GOLD))
    return parts


def mark_legs(obj):
    """Attribut `_leg` für die Gehanimation: Beinnummer (1–4) plus 0,9 × Gewicht, sonst 0.

    Reihenfolge = Schrittfolge: links hinten, links vorn, rechts hinten, rechts vorn (links = +x).
    """
    legs = [(x, side(px, 400).z) for x in (0.15, -0.15) for px in (505, 320)]
    values = []
    for v in obj.data.vertices:
        p = from_blender(v.co)
        value = 0.0
        for index, (x, z) in enumerate(legs):
            if p.x * x > 0 and math.hypot(p.x - x, p.z - z) < 0.14:
                t = min(1.0, max(0.0, (0.42 - p.y) / 0.22))
                weight = t * t * (3 - 2 * t)
                if weight > 0:
                    value = index + 1 + 0.9 * weight
        values.append(value)
    obj.data.attributes.new("_leg", "FLOAT", "POINT").data.foreach_set("value", values)


def build():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    body = build_body()
    parts = [body, *blanket(body), build_ears(), *build_details()]
    bpy.ops.object.select_all(action="DESELECT")
    for part in parts:
        part.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    elephant = parts[0]
    elephant.name = elephant.data.name = "elephant"
    for polygon in elephant.data.polygons:
        polygon.use_smooth = True
    elephant.data.set_sharp_from_angle(angle=math.radians(45))
    mark_legs(elephant)
    return elephant


def export(elephant):
    OUT.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(OUT), export_format="GLB", export_yup=True, export_materials="NONE",
        export_texcoords=False, export_vertex_color="ACTIVE", export_attributes=True,
        export_active_vertex_color_when_no_material=True,
    )
    elephant.data.calc_loop_triangles()
    print("Dreiecke:", len(elephant.data.loop_triangles), "Bytes:", OUT.stat().st_size)


if __name__ == "__main__":
    export(build())
