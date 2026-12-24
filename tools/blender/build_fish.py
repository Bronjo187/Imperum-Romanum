"""Baut den Schwarmfisch für den Nahzoom mit Blender und schreibt assets/models/fish.glb.

    python3.11 -m venv ~/bpy-venv && ~/bpy-venv/bin/pip install bpy
    ~/bpy-venv/bin/python tools/blender/build_fish.py

Sehr sparsam (rund 200 Dreiecke), da viele Fische instanziert werden. Farben stecken in den
Ecken, die Zeichnung (Rückenstreifen, Seitenlinie) und den Schwanzschlag macht der Shader.
Spiel-Koordinaten: x = Kopf, y = oben, z = Seite; Länge 1, Mitte im Ursprung.
"""

import math
from pathlib import Path

import bpy

OUT = Path(__file__).resolve().parents[2] / "assets" / "models" / "fish.glb"

# Rumpfquerschnitte: (x, halbe Höhe, halbe Breite, Mittelhöhe)
STATIONS = [
    (0.47, 0.030, 0.022, -0.004),
    (0.40, 0.068, 0.048, 0.000),
    (0.29, 0.103, 0.070, 0.004),
    (0.14, 0.128, 0.081, 0.006),
    (-0.03, 0.118, 0.072, 0.006),
    (-0.18, 0.084, 0.049, 0.004),
    (-0.29, 0.046, 0.025, 0.002),
    (-0.35, 0.030, 0.013, 0.002),
]
SEGMENTS = 8

BACK = (0.022, 0.085, 0.095)
FLANK = (0.22, 0.34, 0.37)
BELLY = (0.72, 0.76, 0.72)
FIN = (0.07, 0.14, 0.13)
TAILFIN = (0.11, 0.17, 0.12)
EYE = (0.004, 0.006, 0.008)
IRIS = (0.62, 0.55, 0.30)

verts, faces, colors = [], [], []


def vert(x, y, z, color):
    verts.append((x, -z, y))  # Blender: z oben; der glTF-Export dreht zurück
    colors.append(color)
    return len(verts) - 1


def mix(a, b, t):
    t = min(1.0, max(0.0, t))
    return tuple(p + (q - p) * t for p, q in zip(a, b))


def body():
    rings = []
    for x, h, w, cy in STATIONS:
        ring = []
        for s in range(SEGMENTS):
            a = s / SEGMENTS * math.tau
            up, side = math.cos(a), math.sin(a)
            color = mix(FLANK, BACK, up * 1.7 - 0.15) if up > 0 else mix(FLANK, BELLY, -up * 1.5)
            ring.append(vert(x, cy + up * h, side * w, color))
        rings.append(ring)
    nose = vert(0.505, -0.008, 0, mix(BACK, FLANK, 0.5))
    end = vert(-0.385, 0.002, 0, BACK)
    for s in range(SEGMENTS):
        n = (s + 1) % SEGMENTS
        # Umlaufsinn: Normalen nach außen (sonst sähe man die helle Innenseite des Bauchs)
        faces.append((nose, rings[0][s], rings[0][n]))
        faces.append((end, rings[-1][n], rings[-1][s]))
        for a, b in zip(rings, rings[1:]):
            faces.append((a[s], b[s], b[n], a[n]))


def fin(points, color):
    """Flache Flosse als Fächer, von beiden Seiten sichtbar."""
    for order in (1, -1):
        ids = [vert(*p, color) for p in points]
        for i in range(1, len(ids) - 1):
            faces.append((ids[0], ids[i], ids[i + 1])[::order])


def fins():
    # Gegabelte Schwanzflosse
    for s in (1, -1):
        fin([(-0.33, 0.002, 0), (-0.36, 0.030 * s, 0), (-0.54, 0.165 * s, 0), (-0.48, 0.070 * s, 0), (-0.43, 0.0, 0)], TAILFIN)
    # Rücken, zweite kleine Rückenflosse, Afterflosse
    fin([(0.17, 0.125, 0), (0.07, 0.215, 0), (-0.01, 0.190, 0), (-0.07, 0.112, 0)], FIN)
    fin([(-0.15, 0.090, 0), (-0.22, 0.125, 0), (-0.26, 0.055, 0)], FIN)
    fin([(-0.08, -0.095, 0), (-0.17, -0.160, 0), (-0.23, -0.064, 0)], FIN)
    # Brustflossen, leicht abgespreizt: von oben gut zu sehen
    for s in (1, -1):
        fin([(0.24, -0.035, 0.070 * s), (0.10, -0.070, 0.165 * s), (0.08, -0.060, 0.135 * s), (0.15, -0.040, 0.078 * s)], FIN)


def eyes():
    for s in (1, -1):
        for radius, out, color in ((0.028, 0.002, IRIS), (0.017, 0.006, EYE)):
            cx, cy, z = 0.385, 0.018, (0.0525 + out) * s
            ids = [
                vert(cx + math.cos(i / 6 * math.tau) * radius, cy + math.sin(i / 6 * math.tau) * radius, z, color)
                for i in range(6)
            ]
            faces.append(tuple(ids) if s > 0 else tuple(reversed(ids)))


bpy.ops.wm.read_factory_settings(use_empty=True)
body()
fins()
eyes()

mesh = bpy.data.meshes.new("Fish")
mesh.from_pydata(verts, [], faces)
mesh.update()
attr = mesh.color_attributes.new("Color", "FLOAT_COLOR", "POINT")
for i, c in enumerate(colors):
    attr.data[i].color = (*c, 1.0)
for poly in mesh.polygons:
    poly.use_smooth = True
obj = bpy.data.objects.new("Fish", mesh)
bpy.context.collection.objects.link(obj)

OUT.parent.mkdir(parents=True, exist_ok=True)
bpy.ops.export_scene.gltf(
    filepath=str(OUT),
    export_format="GLB",
    export_materials="NONE",
    export_texcoords=False,
    export_vertex_color="ACTIVE",
    export_active_vertex_color_when_no_material=True,
    export_yup=True,
)
mesh.calc_loop_triangles()
print("Dreiecke:", len(mesh.loop_triangles), "Bytes:", OUT.stat().st_size)
