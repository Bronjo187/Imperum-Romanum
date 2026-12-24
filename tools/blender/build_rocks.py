"""Baut die Felsen mit Blender: assets/models/rocks.glb.

Aufruf (Blender als Python-Paket, in einer venv außerhalb des Repos):
    python3 -m venv ~/bpy-venv && ~/bpy-venv/bin/pip install bpy
    ~/bpy-venv/bin/python tools/blender/build_rocks.py

Jeder Fels ist ein kantiger Block: konvexe Hülle aus wenigen Punkten, mit schrägen Ebenen
angebrochen (flache Bruchflächen) und mit eingekerbten Schichtfugen. Keine Texturen.
Die Vertexfarbe ist nur eine Tönung (Schichtbänder, Fugen, Unterseite, Verschattung), die
Steinfarbe kommt im Spiel je Instanz dazu. Alpha = Anteil Moos (nur oben).

Bausteine (Koordinaten wie im Spiel, y = oben, Boden y = 0, der Fuß steckt darunter):
    block0..3   einzelner Block, Halbmesser etwa 1 (Häfen, Piratenbucht)
    group0..2   liegender großer Block mit Geröll an einer Seite (Küste, Hänge, Wüste)
    pebble0..2  flacher kantiger Kiesel
`name~lo` ist die einfache Fassung für die Ferne.
"""

import math
import random
from pathlib import Path

import bpy  # zuerst: stellt bmesh und mathutils bereit
import bmesh
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

OUT = Path(__file__).resolve().parents[2] / "assets" / "models" / "rocks.glb"
TAU = math.tau


def hull(points):
    bm = bmesh.new()
    for p in points:
        bm.verts.new(p)
    result = bmesh.ops.convex_hull(bm, input=bm.verts[:])
    unused = [v for v in result["geom_interior"] + result["geom_unused"] if isinstance(v, bmesh.types.BMVert)]
    bmesh.ops.delete(bm, geom=list(set(unused)), context="VERTS")
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    return bm


def core(seed, sx, sy, sz, sides):
    """Kantiger Block: zwei versetzte Vielecke (Sohle und Deckel) plus Ausbuchtungen dazwischen."""
    r = random.Random(seed)
    points = []
    lean = Vector((r.uniform(-0.18, 0.18), 0, r.uniform(-0.18, 0.18)))
    tilt_x, tilt_z = r.uniform(-0.28, 0.28), r.uniform(-0.2, 0.2)
    for level, radius in ((-1.0, 0.92), (-0.1, 1.08), (1.0, r.uniform(0.62, 0.8))):
        n = sides if level else sides - 2
        turn = r.uniform(0, TAU)
        for i in range(n):
            a = turn + (i + r.uniform(-0.3, 0.3)) / n * TAU
            k = radius * r.uniform(0.78, 1.14)
            # Ecken leicht nach außen ziehen: kastiger Grundriss statt Kreis
            c, s = math.cos(a), math.sin(a)
            box = 1 / max(abs(c), abs(s)) ** 0.45
            x, z = c * k * box, s * k * box
            # Schräger Deckel: eine flache Schichtfläche, keine Kuppe
            y = level + (x * tilt_x + z * tilt_z) * (level > 0) + r.uniform(-0.07, 0.07)
            points.append(Vector(((x + lean.x * level) * sx, y * sy, (z + lean.z * level) * sz)))
    return points, r


def fracture(bm, r, cuts, sx, sy, sz):
    """Ganze Ecken abschlagen: ergibt große, ebene Bruchflächen mit scharfer Kante."""
    for _ in range(cuts):
        a = r.uniform(0, TAU)
        normal = Vector((math.cos(a), r.uniform(0.15, 1.1), math.sin(a))).normalized()
        reach = max(v.co.dot(normal) for v in bm.verts)
        point = normal * (reach * r.uniform(0.68, 0.82))
        geom = bm.verts[:] + bm.edges[:] + bm.faces[:]
        res = bmesh.ops.bisect_plane(bm, geom=geom, plane_co=point, plane_no=normal, clear_outer=True)
        edges = [e for e in res["geom_cut"] if isinstance(e, bmesh.types.BMEdge)]
        if edges:
            bmesh.ops.holes_fill(bm, edges=edges, sides=0)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])


def strata(bm, r, sy, grooves):
    """Schichtfugen: je eine umlaufende Kerbe entlang einer leicht gekippten Ebene."""
    normal = Vector((r.uniform(-0.2, 0.2), 1, r.uniform(-0.16, 0.16))).normalized()
    marked = []
    for level in grooves:
        rings = []
        for offset in (-0.09, 0.0, 0.09):
            geom = bm.verts[:] + bm.edges[:] + bm.faces[:]
            res = bmesh.ops.bisect_plane(bm, geom=geom, plane_co=normal * ((level + offset) * sy), plane_no=normal)
            rings.append([v for v in res["geom_cut"] if isinstance(v, bmesh.types.BMVert)])
        depth = r.uniform(0.07, 0.13)
        for v in rings[1]:
            if v.is_valid:
                radial = Vector((v.co.x, 0, v.co.z))
                v.co -= radial * (depth * r.uniform(0.6, 1.3))
                marked.append(v.co.copy())
        # Die Bank darüber springt etwas vor oder zurück
        shift = Vector((r.uniform(-0.06, 0.06), 0, r.uniform(-0.06, 0.06)))
        above = level * sy + 0.09 * sy
        for v in bm.verts:
            if v.co.dot(normal) >= above - 1e-4:
                v.co += shift
    return normal, marked


def rock_mesh(seed, sx, sy, sz, sides=8, cuts=3, grooves=(-0.05, 0.42)):
    """Ein Fels um den Ursprung als (Ecken, Flächen, Fugenpunkte, Schichtnormale)."""
    points, r = core(seed, sx, sy, sz, sides)
    bm = hull(points)
    # Fast ebene Nachbardreiecke zu einer Fläche zusammenfassen
    bmesh.ops.dissolve_limit(bm, angle_limit=math.radians(14), verts=bm.verts[:], edges=bm.edges[:])
    fracture(bm, r, cuts, sx, sy, sz)
    normal, marked = Vector((0, 1, 0)), []
    if grooves:
        normal, marked = strata(bm, r, sy, grooves)
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    bm.verts.index_update()
    verts = [v.co.copy() for v in bm.verts]
    faces = [[v.index for v in f.verts] for f in bm.faces]
    bm.free()
    return verts, faces, marked, normal


class Model:
    """Sammelt Felsen (schon in Weltlage) mit der Tönung je Ecke einer Fläche."""

    def __init__(self):
        self.verts, self.faces, self.colors = [], [], []

    def add(self, seed, size, center, yaw=0.0, roll=0.0, tone=1.0, **shape):
        verts, faces, marked, strata_normal = rock_mesh(seed, *size, **shape)
        r = random.Random(seed * 7 + 1)
        rotation = Matrix.Rotation(yaw, 3, "Y") @ Matrix.Rotation(roll, 3, "Z")
        base = len(self.verts)
        placed = [rotation @ v + Vector(center) for v in verts]
        self.verts += placed
        sy = size[1]
        phase = r.uniform(0, TAU)
        for face in faces:
            a, b, c = (placed[i] for i in face)
            n = (b - a).cross(c - a)
            n = n.normalized() if n.length > 1e-9 else Vector((0, 1, 0))
            jitter = r.uniform(0.93, 1.06)
            corners = []
            for i in face:
                local = verts[i]
                h = local.dot(strata_normal) / sy
                # Schichtbänder: abwechselnd heller ocker und kühler grau
                band = math.sin(h * 5.2 + phase) + 0.5 * math.sin(h * 11.0 + phase * 2.3)
                warm = max(0.0, min(1.0, band * 0.9))
                cool = max(0.0, min(1.0, -band * 0.9))
                rgb = Vector((0.82, 0.82, 0.80))
                rgb = rgb.lerp(Vector((0.95, 0.89, 0.76)), warm)
                rgb = rgb.lerp(Vector((0.66, 0.68, 0.70)), cool)
                light = tone * jitter
                light *= 1.12 if n.y > 0.7 else (0.86 if n.y < 0.1 else 1.0)
                if any((local - m).length < 1e-4 for m in marked):
                    light *= 0.74
                # Fuß dunkler (Erdfeuchte)
                light *= 0.68 + 0.32 * max(0.0, min(1.0, (h + 0.55) / 0.8))
                p = placed[i]
                patch = math.sin(p.x * 9.1 / max(sy, 0.05) * 0.5 + phase) * math.sin(p.z * 7.3 / max(sy, 0.05) * 0.5 - phase)
                moss = 0.0
                if n.y > 0.66 and h > 0.35:
                    moss = max(0.0, min(0.7, patch * 1.3))
                corners.append([min(1.0, rgb.x * light), min(1.0, rgb.y * light), min(1.0, rgb.z * light), moss])
            self.faces.append([base + i for i in face])
            self.colors.append(corners)

    def shade(self, reach):
        """Verschattung backen: nahe Treffer in der Halbkugel und der Boden verdunkeln."""
        tree = BVHTree.FromPolygons(self.verts, self.faces)
        rays = []
        for i in range(20):
            y = 1 - 2 * (i + 0.5) / 20
            a = i * 2.399963
            s = math.sqrt(1 - y * y)
            rays.append(Vector((math.cos(a) * s, y, math.sin(a) * s)))
        for face, corners in zip(self.faces, self.colors):
            a, b, c = (self.verts[i] for i in face)
            n = (b - a).cross(c - a).normalized()
            middle = (a + b + c) / 3
            for i, color in zip(face, corners):
                origin = self.verts[i].lerp(middle, 0.12) + n * reach * 0.04
                blocked, count = 0.0, 0
                for d in rays:
                    if d.dot(n) < 0.2:
                        continue
                    count += 1
                    hit = tree.ray_cast(origin, d, reach)
                    if hit[0] is not None:
                        blocked += 1 - hit[3] / reach * 0.7
                    elif d.y < -0.05 and origin.y >= 0 and -origin.y / d.y < reach:
                        blocked += 1 - (-origin.y / d.y) / reach
                s = 1 - min(0.4, blocked / max(1, count) * 0.6)
                for k in range(3):
                    color[k] *= s


# ---------------------------------------------------------------- Bausteine


def block(m, variant, fine):
    size = [(1.1, 0.56, 0.82), (1.25, 0.42, 0.72), (0.98, 0.68, 0.8), (1.15, 0.48, 0.95)][variant]
    m.add(11 + variant * 13, size, (0, size[1] * 0.38, 0), sides=8 if fine else 6, cuts=3,
          grooves=((-0.02, 0.45) if fine else ()))


def group(m, variant, fine):
    """Großer Block, angelehnter Brocken und Geröll, alles zu einer Seite hin auslaufend."""
    r = random.Random(100 + variant)
    size = [(0.37, 0.165, 0.26), (0.44, 0.125, 0.24), (0.32, 0.19, 0.26)][variant]
    m.add(31 + variant * 17, size, (0, size[1] * 0.32, 0), roll=r.uniform(-0.16, 0.16),
          sides=8 if fine else 6, cuts=3, grooves=((-0.02, 0.44) if fine else ()))
    side = r.uniform(0, TAU)

    def at(angle, distance, y):
        return (math.cos(angle) * distance, y, math.sin(angle) * distance * 0.85)

    lean = 0.16 + r.uniform(-0.02, 0.03)
    m.add(57 + variant * 5, (lean, lean * 0.62, lean * 0.75), at(side, size[0] * 1.0, lean * 0.14),
          yaw=r.uniform(0, TAU), roll=r.uniform(-0.45, 0.45), tone=0.93,
          sides=6, cuts=2, grooves=((0.15,) if fine else ()))
    for i in range((4 if variant != 2 else 3) if fine else 2):
        s = r.uniform(0.045, 0.085) * (1.2 if not fine else 1.0)
        angle = side + r.uniform(-1.3, 1.1) + (2.4 if i == 3 else 0)
        m.add(200 + variant * 10 + i, (s, s * 0.6, s * 0.8), at(angle, r.uniform(0.34, 0.6), s * 0.12),
              yaw=r.uniform(0, TAU), roll=r.uniform(-0.6, 0.6), tone=r.uniform(0.86, 1.04),
              sides=5, cuts=1 if fine else 0, grooves=())


def pebble(m, variant, fine):
    size = [(0.080, 0.036, 0.060), (0.092, 0.028, 0.052), (0.064, 0.044, 0.058)][variant]
    m.add(301 + variant * 7, size, (0, size[1] * 0.45, 0), sides=6 if fine else 5, cuts=2 if fine else 1, grooves=())


def soften(mesh, amount):
    """Normalen ein Stück zum Mittel der Nachbarflächen neigen: Kanten wirken verwittert statt wie Pappe."""
    mean = [Vector((0, 0, 0)) for _ in mesh.vertices]
    for poly in mesh.polygons:
        for i in poly.vertices:
            mean[i] += poly.normal * poly.area
    normals = []
    for poly in mesh.polygons:
        for i in poly.vertices:
            normals.append((poly.normal.lerp(mean[i].normalized(), amount)).normalized())
    for poly in mesh.polygons:
        poly.use_smooth = True
    mesh.normals_split_custom_set(normals)


def finish(name, m):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata([(v.x, -v.z, v.y) for v in m.verts], [], m.faces)
    mesh.update()
    # Flach schattiert: Bruchflächen bleiben eben, Kanten scharf
    soften(mesh, 0.38)
    attr = mesh.color_attributes.new("Col", "FLOAT_COLOR", "CORNER")
    loop = 0
    for corners in m.colors:
        for color in corners:
            attr.data[loop].color = color
            loop += 1
    mesh.color_attributes.active_color = attr
    bpy.context.scene.collection.objects.link(bpy.data.objects.new(name, mesh))


bpy.ops.wm.read_factory_settings(use_empty=True)
stats = {}
for kind, builder, count, reach in (("block", block, 4, 0.5), ("group", group, 3, 0.18), ("pebble", pebble, 3, 0.04)):
    for variant in range(count):
        for fine in (True, False):
            model = Model()
            builder(model, variant, fine)
            model.shade(reach)
            name = f"{kind}{variant}" + ("" if fine else "~lo")
            finish(name, model)
            stats[name] = len(model.faces)

OUT.parent.mkdir(parents=True, exist_ok=True)
bpy.ops.export_scene.gltf(
    filepath=str(OUT), export_format="GLB", export_yup=True, export_animations=False,
    export_materials="NONE", export_vertex_color="ACTIVE", export_texcoords=False,
)
print("Dreiecke:", stats)
print(f"{OUT} ({OUT.stat().st_size // 1024} KB)")
