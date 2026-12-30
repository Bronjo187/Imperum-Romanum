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


def side(px, py, x=0.0):
    """Bildpunkt der Vorlage → (x, y, z) im Spiel."""
    return Vector((x, (405 - py) / 340, (380 - px) / 340))


def to_blender(p):
    return Vector((p[0], -p[2], p[1]))


def from_blender(p):
    return Vector((p[0], p[2], -p[1]))


def ellipsoid(bm, centre, radii, segments=16):
    """Ellipsoid in Spiel-Koordinaten (radii = x, y, z)."""
    matrix = Matrix.Translation(to_blender(centre)) @ Matrix.Diagonal((radii[0], radii[2], radii[1], 1))
    bmesh.ops.create_icosphere(bm, subdivisions=3, radius=1.0, matrix=matrix)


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


def paint(obj, shade):
    """Vertexfarben aus Lage und Normale (Spiel-Koordinaten)."""
    mesh = obj.data
    normals = [v.normal.copy() for v in mesh.vertices]
    attr = mesh.color_attributes.new("Color", "FLOAT_COLOR", "POINT")
    for i, v in enumerate(mesh.vertices):
        attr.data[i].color = (*shade(from_blender(v.co), from_blender(normals[i])), 1.0)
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
    apply(body, "DECIMATE", ratio=9000 / max(len(body.data.polygons) * 2, 1))

    # Sohlen zurück auf den Boden
    for v in body.data.vertices:
        if v.co.z < 0.03:
            v.co.z = 0.0

    def shade(p, n):
        grain = noise.noise(p * 22.0)
        fold = noise.noise(Vector((p.x * 9, p.y * 34, p.z * 9)))  # Querfalten
        color = mix(HIDE, HIDE_LIGHT, n.y * 0.7 + grain * 0.5)
        color = mix(color, HIDE_DARK, max(0, -n.y) * 0.7 + max(0, fold) * 0.55)
        # Purpurdecke mit Goldsaum über dem Rücken
        if -0.36 < p.z < 0.14 and p.y > 0.62:
            hem = p.y < 0.67 or p.z < -0.32 or p.z > 0.10
            return GOLD if hem else PURPLE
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


def build_details():
    parts = []
    for x in (-1, 1):
        bm = bmesh.new()
        limb(bm, [(side(188, 220, x * 0.085), 0.030), (side(170, 258, x * 0.115), 0.027),
                  (side(140, 290, x * 0.14), 0.019), (side(105, 303, x * 0.13), 0.004)], 8)
        parts.append(solid("tusk", bm, IVORY))
        bm = bmesh.new()
        ellipsoid(bm, side(188, 138, x * 0.163), (0.014, 0.018, 0.022))
        parts.append(solid("eye", bm, EYE))
    # Zehennägel
    for x, px in ((-0.15, 320), (0.15, 320), (-0.15, 505), (0.15, 505)):
        for turn in (-0.7, 0.0, 0.7):
            bm = bmesh.new()
            foot = side(px, 392, x)
            ellipsoid(bm, foot + Vector((math.sin(turn) * 0.082, 0, math.cos(turn) * 0.082)), (0.022, 0.026, 0.022))
            parts.append(solid("nail", bm, NAIL))
    bm = bmesh.new()
    limb(bm, [(side(570, 185), 0.035), (side(587, 250), 0.018), (side(590, 320), 0.012)], 7)
    parts.append(solid("tail", bm, HIDE))
    bm = bmesh.new()
    ellipsoid(bm, side(592, 345), (0.024, 0.07, 0.03))
    parts.append(solid("tuft", bm, HIDE_DARK))

    # Offener Holzturm mit Purpurschilden, damit Rücken und Kopf sichtbar bleiben
    deck = side(435, 82)
    parts.append(box("floor", deck + Vector((0, 0, 0)), (0.3, 0.04, 0.3), WOOD_DARK))
    for dx, dz, w, d in ((0.14, 0, 0.025, 0.3), (-0.14, 0, 0.025, 0.3), (0, 0.14, 0.3, 0.025), (0, -0.14, 0.3, 0.025)):
        parts.append(box("wall", deck + Vector((dx, 0.07, dz)), (w, 0.11, d), WOOD))
    for x in (-1, 1):
        bm = bmesh.new()
        ellipsoid(bm, deck + Vector((x * 0.162, 0.07, 0)), (0.012, 0.065, 0.065))
        parts.append(solid("shield", bm, GOLD))
        bm = bmesh.new()
        ellipsoid(bm, deck + Vector((x * 0.172, 0.07, 0)), (0.008, 0.04, 0.04))
        parts.append(solid("boss", bm, PURPLE))
    # Turmschütze und Treiber im Nacken
    for name, seat, lean in (("archer", deck + Vector((0, 0.06, -0.02)), 0.0), ("driver", side(268, 82), 0.02)):
        bm = bmesh.new()
        limb(bm, [(seat, 0.055), (seat + Vector((0, 0.14, lean)), 0.045)], 8)
        parts.append(solid(name, bm, PURPLE))
        bm = bmesh.new()
        ellipsoid(bm, seat + Vector((0, 0.215, lean)), (0.043, 0.047, 0.043))
        parts.append(solid(name + "Head", bm, SKIN))
        bm = bmesh.new()
        ellipsoid(bm, seat + Vector((0, 0.245, lean)), (0.047, 0.028, 0.047))
        parts.append(solid(name + "Cap", bm, GOLD))
    bm = bmesh.new()
    limb(bm, [(deck + Vector((0.08, 0.0, -0.08)), 0.008), (deck + Vector((0.1, 0.46, -0.1)), 0.006)], 6)
    parts.append(solid("spear", bm, WOOD_DARK))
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
    parts = [build_body(), build_ears(), *build_details()]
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
