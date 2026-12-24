"""Baut alle Landtruppen mit Blender: assets/models/troops.glb + zwei selbst erzeugte Texturen.

Aufruf (Blender als Python-Paket, in einer venv außerhalb des Repos):
    python3.11 -m venv ~/bpy-venv && ~/bpy-venv/bin/pip install bpy
    ~/bpy-venv/bin/python tools/blender/build_troops.py

Alle Formen und Texturen entstehen hier im Skript (keine fremden Modelle oder Bilder).
Jedes Netz heißt `modell.teil` wie der Eintrag im Bausatz des JavaScript-Modells und nutzt dieselben
Koordinaten; `src/units/troopBlenderModel.js` tauscht danach nur die Geometrie aus.
Figuren-Koordinaten: x = Seite (Schildarm +x), y = oben, z = vorn, Sohle y = 0, Hüfte y = 0.46.

Ein Atlas (nur Grauwerte als Oberflächenstruktur), ein Material. Die Farben stehen in den
Vertexfarben, mal der gebackenen Verschattung (Ambient Occlusion). Deren Alphawert markiert, was das
Spiel einfärbt: 0.75 = Fraktionsfarbe, 0.5 = Akzentfarbe, 0.25 = zweite Akzentfarbe, 1 = nichts.
"""

import math
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

OUT = Path(__file__).resolve().parents[2] / "assets" / "models"
RNG = np.random.default_rng(11)
HIP = 0.46
TAU = math.tau

# ---------------------------------------------------------------- Atlas (Grauwerte)

SIZE, TILE = 512, 128
#         Spalte, Zeile, Rauheit, Metall
TILES = {
    "plain": (0, 0, 0.7, 0.0),
    "skin": (1, 0, 0.66, 0.0),
    "face": (2, 0, 0.66, 0.0),
    "hair": (3, 0, 0.8, 0.0),
    "metal": (0, 1, 0.34, 0.35),
    "bands": (1, 1, 0.36, 0.35),
    "mail": (2, 1, 0.45, 0.35),
    "scales": (3, 1, 0.34, 0.35),
    "cloth": (0, 2, 0.85, 0.0),
    "leather": (1, 2, 0.72, 0.0),
    "wood": (2, 2, 0.75, 0.0),
    "fur": (3, 2, 0.95, 0.0),
    "strips": (0, 3, 0.68, 0.05),
    "leg": (1, 3, 0.68, 0.0),
    "foot": (2, 3, 0.7, 0.0),
    "paint": (3, 3, 0.6, 0.05),
}


def noise(h, w, cells_y, cells_x):
    grid = RNG.random((cells_y, cells_x))
    y, x = np.arange(h) * cells_y / h, np.arange(w) * cells_x / w
    y0, x0 = y.astype(int), x.astype(int)
    fy, fx = (y - y0)[:, None], (x - x0)[None, :]
    fy, fx = fy * fy * (3 - 2 * fy), fx * fx * (3 - 2 * fx)
    a = grid[np.ix_(y0, x0)]
    b = grid[np.ix_(y0, (x0 + 1) % cells_x)]
    c = grid[np.ix_((y0 + 1) % cells_y, x0)]
    d = grid[np.ix_((y0 + 1) % cells_y, (x0 + 1) % cells_x)]
    return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy


def grain(base, coarse=0.1, fine=0.08, cells=8):
    s = TILE
    return base + (noise(s, s, cells, cells) - 0.5) * coarse + (noise(s, s, 48, 48) - 0.5) * fine


def paint_tiles():
    """Bildzeile 0 = oben. Werte sind Helligkeits-Faktoren für die Vertexfarbe."""
    s = TILE
    yy, xx = np.mgrid[0:s, 0:s] / (s - 1)
    out = {"plain": grain(0.96, 0.06, 0.04), "skin": grain(0.95, 0.1, 0.05), "paint": grain(0.95, 0.12, 0.08)}

    # Gesicht: x = Kopfbreite, y von Scheitel bis Kinn; die Haut liegt bei 0.9, Augäpfel darüber
    face = grain(0.9, 0.06, 0.03)
    for side in (-1, 1):
        dx = xx - 0.5 - side * 0.17
        face[(np.abs(dx) < 0.12) & (np.abs(yy - 0.4 - dx**2 * 2) < 0.028)] = 0.25  # Braue
        face[(dx / 0.08) ** 2 + ((yy - 0.48) / 0.036) ** 2 < 1] = 1.0
        face[(dx / 0.034) ** 2 + ((yy - 0.48) / 0.038) ** 2 < 1] = 0.1
    face[(np.abs(xx - 0.5) < 0.04) & (yy > 0.5) & (yy < 0.66)] = 0.98
    face[((xx - 0.5) / 0.09) ** 2 + ((yy - 0.675) / 0.022) ** 2 < 1] = 0.66
    face[((xx - 0.5) / 0.13) ** 2 + ((yy - 0.755) / 0.022) ** 2 < 1] = 0.48
    face[(yy > 0.69) & (noise(s, s, 64, 64) > 0.55)] *= 0.84
    out["face"] = face

    out["hair"] = grain(0.85, 0.2, 0.1) + (noise(s, s, 4, 48) - 0.5) * 0.45

    metal = grain(0.9, 0.16, 0.06) * (1.08 - yy * 0.16)
    out["metal"] = metal

    t = (yy * 7) % 1  # überlappende Eisenbänder mit Glanzkante und Nieten
    bands = grain(0.9, 0.1, 0.05) * (1.12 - t * 0.34)
    bands[t > 0.86] = 0.28
    bands[t < 0.1] = 1.0
    for col in (0.09, 0.31, 0.56, 0.81):
        bands[((xx - col) / 0.02) ** 2 + ((t - 0.45) / 0.12) ** 2 < 1] = 1.0
    out["bands"] = bands

    def scale_rows(cols, rows, low):
        v = yy * rows
        u = (xx * cols + (np.floor(v) % 2) * 0.5) % 1 - 0.5
        d = np.hypot(u * 1.15, (v % 1) - 0.25)
        return np.where(d < 0.62, 1.05 - (v % 1) * 0.3, low) + (noise(s, s, 32, 32) - 0.5) * 0.08

    out["scales"] = scale_rows(6, 7, 0.3)
    ring = np.hypot(((xx * 16 + (np.floor(yy * 20) % 2) * 0.5) % 1) - 0.5, ((yy * 20) % 1) - 0.5)
    out["mail"] = np.where(np.abs(ring - 0.33) < 0.14, 1.0, 0.45) + (noise(s, s, 16, 16) - 0.5) * 0.16

    out["cloth"] = grain(0.9, 0.08, 0.08, 16) + np.sin(xx * TAU * 9) * 0.09
    out["leather"] = grain(0.9, 0.26, 0.1)
    out["wood"] = grain(0.88, 0.16, 0.08) + (noise(s, s, 3, 40) - 0.5) * 0.3
    out["fur"] = grain(0.82, 0.3, 0.3, 16) + (noise(s, s, 10, 40) - 0.5) * 0.35

    strips = grain(0.88, 0.2, 0.08)
    u = (xx * 5) % 1
    strips[(u < 0.1) | (u > 0.9)] *= 0.45
    out["strips"] = strips

    leg = grain(0.95, 0.1, 0.05)  # unten die Riemen der Caliga
    leg[(yy > 0.62) & ((((yy - 0.62) * 17) % 1 < 0.42) | (np.abs(((xx * 4) % 1) - 0.5) < 0.09))] = 0.3
    out["leg"] = leg

    foot = grain(0.93, 0.08, 0.05)  # u = rundum (oben bei 0.25), v = Ferse → Spitze
    foot[((yy * 7) % 1 < 0.45) & (yy < 0.78)] = 0.32
    foot[(xx > 0.55) & (xx < 0.95)] = 0.14  # Sohle
    out["foot"] = foot
    return out


def save_png(name, color):
    h, w = color.shape[:2]
    img = bpy.data.images.new(name, w, h, alpha=False)
    img.pixels = np.flipud(np.dstack([np.clip(color, 0, 1), np.ones((h, w))])).astype(np.float32).ravel()
    img.file_format = "PNG"
    img.filepath_raw = str(OUT / f"{name}.png")
    img.save()


def save_textures():
    color = np.ones((SIZE, SIZE, 3))
    orm = np.ones((64, 64, 3))
    for name, tile in paint_tiles().items():
        col, row, rough, metal = TILES[name]
        color[row * TILE : (row + 1) * TILE, col * TILE : (col + 1) * TILE] = tile[..., None]
        orm[row * 16 : (row + 1) * 16, col * 16 : (col + 1) * 16] = (1, rough, metal)
    save_png("troops", color)
    save_png("troops-orm", orm)


def uv(tile, u, v):
    col, row, _, _ = TILES[tile]
    pad = 3
    x = col * TILE + pad + min(1, max(0, u)) * (TILE - 2 * pad)
    y = row * TILE + pad + min(1, max(0, v)) * (TILE - 2 * pad)
    return (x / SIZE, 1 - y / SIZE)


# ---------------------------------------------------------------- Farben

MAIN, ACCENT, ALT = "main", "accent", "alt"


def lin(hex_color):
    c = [int(hex_color[i : i + 2], 16) / 255 for i in (1, 3, 5)]
    return tuple(v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c)


def rgba(color):
    """Hex-Farbe oder MAIN/ACCENT/ALT (vom Spiel eingefärbt, hier weiß)."""
    flags = {MAIN: 0.75, ACCENT: 0.5, ALT: 0.25}
    if color in flags:
        return (1.0, 1.0, 1.0, flags[color])
    return (*lin(color), 1.0)


# ---------------------------------------------------------------- Netz-Sammler und Grundformen


class Part:
    def __init__(self, name):
        self.name = name
        self.verts, self.faces, self.uvs, self.cols = [], [], [], []

    def add(self, verts, faces, uvs, color):
        base = len(self.verts)
        self.verts += [tuple(map(float, v)) for v in verts]
        self.cols += [rgba(color)] * len(verts)
        self.faces += [[base + k for k in f] for f in faces]
        self.uvs += uvs

    def move(self, start, fn):
        """Verschiebt alle Eckpunkte ab `start`."""
        self.verts[start:] = [tuple(map(float, fn(v))) for v in self.verts[start:]]

    def build(self):
        mesh = bpy.data.meshes.new(self.name)
        mesh.from_pydata([(x, -z, y) for x, y, z in self.verts], [], self.faces)
        layer = mesh.uv_layers.new(name="UVMap")
        for poly, face_uv in zip(mesh.polygons, self.uvs):
            poly.use_smooth = True
            for loop, coord in zip(poly.loop_indices, face_uv):
                layer.data[loop].uv = coord
        mesh.set_sharp_from_angle(angle=math.radians(50))
        obj = bpy.data.objects.new(self.name, mesh)
        bpy.context.scene.collection.objects.link(obj)
        return obj


def surface(p, rows, cols, point, tile, color, flip=False, tex=None):
    """Gitterfläche, point(r, c) mit r, c in 0..1. Außenseite: (r-Richtung) × (c-Richtung)."""
    verts = [point(r / rows, c / cols) for r in range(rows + 1) for c in range(cols + 1)]
    faces, uvs = [], []
    for r in range(rows):
        for c in range(cols):
            i = r * (cols + 1) + c
            face = [i, i + cols + 1, i + cols + 2, i + 1]
            coords = [(r, c), (r + 1, c), (r + 1, c + 1), (r, c + 1)]
            if flip:
                face, coords = face[::-1], coords[::-1]
            faces.append(face)
            uvs.append([uv(tile, *(tex(a / rows, b / cols) if tex else (b / cols, 1 - a / rows))) for a, b in coords])
    p.add(verts, faces, uvs, color)


def cap(p, ring, tile, color, order):
    n = len(ring)
    face = list(range(n))[::order]
    p.add(ring, [face], [[uv(tile, 0.5 + 0.3 * math.cos(k / n * TAU), 0.5 + 0.3 * math.sin(k / n * TAU)) for k in face]], color)


def loft(p, rings, sides, tile, color, top=False, bottom=False):
    """Mantel aus Ringen (y, halbe Breite, halbe Tiefe[, x, z]), von unten nach oben."""
    rings = [(*r, 0, 0)[:5] for r in rings]
    n = len(rings) - 1

    def point(r, c):
        y, rx, rz, x, z = rings[round(r * n)]
        return (x + math.cos(c * TAU) * rx, y, z + math.sin(c * TAU) * rz)

    lo, hi = rings[0][0], rings[-1][0]
    surface(p, n, sides, point, tile, color, tex=lambda r, c: (c, 1 - (rings[round(r * n)][0] - lo) / (hi - lo or 1)))
    if top:
        cap(p, [point(1, k / sides) for k in range(sides)], tile, color, -1)
    if bottom:
        cap(p, [point(0, k / sides) for k in range(sides)], tile, color, 1)


def ellipsoid(p, center, radii, color, tile="plain", sides=7, stacks=4, rot_x=0.0, rot_z=0.0):
    cx, cy, cz = center

    def point(r, c):
        a = -math.pi / 2 + r * math.pi
        x, y, z = math.cos(a) * math.cos(c * TAU) * radii[0], math.sin(a) * radii[1], math.cos(a) * math.sin(c * TAU) * radii[2]
        y, z = y * math.cos(rot_x) - z * math.sin(rot_x), y * math.sin(rot_x) + z * math.cos(rot_x)
        x, y = x * math.cos(rot_z) - y * math.sin(rot_z), x * math.sin(rot_z) + y * math.cos(rot_z)
        return (cx + x, cy + y, cz + z)

    surface(p, stacks, sides, point, tile, color)


def tube(p, points, radii, sides, tile, color, caps=(True, True), vrange=(0, 1), flat=1.0):
    """Verjüngter Stab entlang der Stützpunkte."""
    path = [np.array(q, float) for q in points]
    n = len(path)
    if not isinstance(radii, (list, tuple)):
        radii = [radii] * n
    lengths = [0.0]
    for i in range(1, n):
        lengths.append(lengths[-1] + np.linalg.norm(path[i] - path[i - 1]))
    rings = []
    for i in range(n):
        d = path[min(i + 1, n - 1)] - path[max(i - 1, 0)]
        d /= np.linalg.norm(d)
        side = np.cross(d, (1.0, 0, 0) if abs(d[0]) < 0.9 else (0, 0, 1.0))
        side /= np.linalg.norm(side)
        up = np.cross(d, side)
        rings.append([path[i] + (side * math.cos(k / sides * TAU) + up * math.sin(k / sides * TAU) * flat) * radii[i]
                      for k in range(sides + 1)])
    t = lambda r: lengths[round(r * (n - 1))] / (lengths[-1] or 1)
    surface(p, n - 1, sides, lambda r, c: rings[round(r * (n - 1))][round(c * sides)], tile, color,
            flip=True, tex=lambda r, c: (c, vrange[0] + (vrange[1] - vrange[0]) * t(r)))
    if caps[0]:
        cap(p, rings[0][:sides], tile, color, 1)
    if caps[1]:
        cap(p, rings[-1][:sides], tile, color, -1)


def box(p, center, size, color, tile="plain", rot_z=0.0, rot_y=0.0):
    hx, hy, hz = (s / 2 for s in size)

    def place(x, y, z):
        x, y = x * math.cos(rot_z) - y * math.sin(rot_z), x * math.sin(rot_z) + y * math.cos(rot_z)
        x, z = x * math.cos(rot_y) + z * math.sin(rot_y), -x * math.sin(rot_y) + z * math.cos(rot_y)
        return (center[0] + x, center[1] + y, center[2] + z)

    v = [place(sx * hx, sy * hy, sz * hz) for sx in (-1, 1) for sy in (-1, 1) for sz in (-1, 1)]
    faces = [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]]
    square = [(0.2, 0.2), (0.8, 0.2), (0.8, 0.8), (0.2, 0.8)]
    p.add(v, faces, [[uv(tile, *q) for q in square] for _ in faces], color)


def torus(p, center, radius, thick, color, squash=1.0, sides=12, tile="plain"):
    """Liegender Reif."""
    def point(r, c):
        a, b = c * TAU, r * TAU
        d = radius + math.cos(b) * thick
        return (center[0] + math.cos(a) * d, center[1] + math.sin(b) * thick, center[2] + math.sin(a) * d * squash)

    surface(p, 4, sides, point, tile, color)


def mix(a, b, t):
    return tuple(a[i] + (b[i] - a[i]) * t for i in range(3))


def add(a, b):
    return tuple(a[i] + b[i] for i in range(3))


# ---------------------------------------------------------------- Beine


def legs(model, skin, style="caliga", knee=None, extra=None):
    """Oberschenkel (Ursprung Hüfte), Unterschenkel (Knie) und Fuß (Knöchel)."""
    k = extra or {}
    thigh = Part(f"{model}.thigh")
    top, wide = k.get("top", 0.02), k.get("wide", 1.0)
    loft(thigh, [(-0.222, 0.030, 0.032, 0, 0.012), (-0.19, 0.034, 0.036, 0, 0.012),
                 (-0.10, 0.048 * wide, 0.050 * wide, 0, 0.006), (top, 0.052 * wide, 0.054 * wide, 0, 0)],
         8, "cloth" if style == "trousers" else "skin", k.get("cloth", skin), bottom=True)
    if knee:
        ellipsoid(thigh, (0, -0.215, 0.016), (0.038, 0.04, 0.036), knee, "metal")

    shin = Part(f"{model}.shin")
    rings = [(-0.432, 0.022, 0.024, 0, 0), (-0.39, 0.024, 0.026, 0, 0), (-0.31, 0.040, 0.043, 0, -0.008),
             (-0.255, 0.036, 0.040, 0, 0), (-0.213, 0.033, 0.036, 0, 0.012), (-0.195, 0.022, 0.025, 0, 0.012)]
    if style == "trousers":
        loft(shin, rings, 8, "cloth", k["shin"], top=True)
        for y in (-0.37, -0.405):  # Wickelriemen
            torus(shin, (0, y, 0), 0.028, 0.007, "#3f2815", sides=8)
    else:
        loft(shin, rings, 8, "leg" if style == "caliga" else "skin", skin, top=True)
    if style == "greave":  # Beinschiene vorn und seitlich
        greave = k.get("greave", "#c9953f")
        loft(shin, [(-0.405, 0.028, 0.030, 0, 0.002), (-0.31, 0.044, 0.046, 0, -0.004),
                    (-0.255, 0.040, 0.044, 0, 0.003), (-0.215, 0.037, 0.040, 0, 0.012)], 8, "metal", greave)
        ellipsoid(shin, (0, -0.222, 0.028), (0.036, 0.036, 0.03), greave, "metal")
        tube(shin, [(0, -0.25, 0.042), (0, -0.39, 0.024)], [0.012, 0.006], 4, "metal", "#e9bc66")
    shin.move(0, lambda v: (v[0], v[1] + 0.215, v[2] - 0.012))

    foot = Part(f"{model}.foot")
    stations = [(-0.038, -0.447, 0.020, 0.017), (-0.012, -0.437, 0.031, 0.027), (0.03, -0.444, 0.033, 0.020),
                (0.075, -0.450, 0.037, 0.014), (0.102, -0.453, 0.024, 0.009)]
    sides, n = 8, len(stations) - 1

    def point(r, c):
        z, y, w, h = stations[round(r * n)]
        return (math.cos(c * TAU) * w, y + max(-h * 0.75, math.sin(c * TAU) * h), z)

    boot = k.get("boot")
    surface(foot, n, sides, point, "leather" if boot else "foot", boot or skin, flip=True, tex=lambda r, c: (c, r))
    cap(foot, [point(0, i / sides) for i in range(sides)], "leather", boot or "#5a3519", -1)
    cap(foot, [point(1, i / sides) for i in range(sides)], "leather", boot or "#5a3519", 1)
    foot.move(0, lambda v: (v[0], v[1] + 0.425, v[2]))
    return [thigh, shin, foot]


# ---------------------------------------------------------------- Kopf, Haar, Helme


def head(p, skin, beard=None):
    loft(p, [(0.762, 0.030, 0.030, 0, 0.002), (0.81, 0.029, 0.029, 0, 0.006)], 8, "skin", skin)
    rings = [(0.792, 0.022, 0.024, 0, 0.018), (0.808, 0.040, 0.042, 0, 0.012), (0.832, 0.050, 0.053, 0, 0.008),
             (0.857, 0.053, 0.057, 0, 0.006), (0.882, 0.052, 0.056, 0, 0.004), (0.906, 0.040, 0.044, 0, 0.002),
             (0.916, 0.015, 0.017, 0, 0)]
    first = len(p.faces)
    loft(p, rings, 12, "skin", skin)
    for f in range(first, len(p.faces)):  # Vorderseite bekommt das Gesicht, von vorn aufprojiziert
        pts = [p.verts[i] for i in p.faces[f]]
        if sum(q[2] for q in pts) / len(pts) > 0.03:
            p.uvs[f] = [uv("face", 0.5 + q[0] / 0.108, (0.915 - q[1]) / 0.125) for q in pts]
    box(p, (0, 0.845, 0.066), (0.014, 0.026, 0.014), skin, "skin")
    if beard:
        ellipsoid(p, (0, 0.80, 0.038), (0.043, 0.032, 0.034), beard, "hair")
        ellipsoid(p, (0, 0.772, 0.05), (0.026, 0.03, 0.022), beard, "hair", 6, 3)


def cheeks(p, color, length=0.078):
    for side in (-1, 1):
        surface(p, 3, 2, lambda r, c: (side * (0.062 - 0.012 * (1 - r) ** 2), 0.873 - length * (1 - r),
                                       0.012 + (c - 0.5) * 0.05 * (0.45 + 0.55 * math.sin(math.pi * (0.2 + r * 0.6)))
                                       + 0.012 * (1 - r)), "metal", color, flip=side < 0)


def neck_guard(p, color, reach=0.046, drop=0.062):
    def point(r, c):
        a = math.pi + (c - 0.5) * 2.8
        d = 0.064 + r * reach * math.cos((c - 0.5) * 2.2)
        return (math.sin(a) * d, 0.874 - drop * r, math.cos(a) * d * 1.05)

    surface(p, 2, 8, point, "metal", color)


def dome(p, color, band, height=1.0):
    y = lambda v: 0.872 + (v - 0.872) * height
    loft(p, [(y(0.875), 0.063, 0.067, 0, -0.002), (y(0.899), 0.062, 0.066, 0, -0.002), (y(0.920), 0.052, 0.056, 0, -0.002),
             (y(0.936), 0.033, 0.036, 0, -0.002), (y(0.944), 0.006, 0.006, 0, -0.002)], 12, "metal", color)
    loft(p, [(0.868, 0.069, 0.073, 0, -0.002), (0.882, 0.065, 0.069, 0, -0.002)], 12, "metal", band)


def helmet_imperial(p):
    """Legionär: Eisenkalotte, Stirnbügel, breiter Nackenschirm, Knauf."""
    dome(p, "#8e98a5", "#c9953f")
    surface(p, 1, 6, lambda r, c: (math.sin((c - 0.5) * 2) * (0.066 + r * 0.02), 0.884 - r * 0.008,
                                   math.cos((c - 0.5) * 2) * (0.070 + r * 0.022)), "metal", "#c9953f")
    neck_guard(p, "#8e98a5")
    cheeks(p, "#8e98a5")
    box(p, (0, 0.952, -0.002), (0.018, 0.022, 0.018), "#c9953f", "metal")


def helmet_manipel(p, plume):
    dome(p, "#c9953f", "#8a6128")
    neck_guard(p, "#c9953f", 0.028, 0.05)
    cheeks(p, "#c9953f")
    ellipsoid(p, (0, 0.95, 0), (0.018, 0.022, 0.018), "#8a6128", "metal", 6, 3)
    ellipsoid(p, (0, 1.005, -0.008), (0.026, 0.055, 0.03), plume, "hair", 8, 5, rot_x=-0.25)


def helmet_centuria(p, plume):
    """Früher Bronzehelm mit drei hohen Federn."""
    dome(p, "#c9953f", "#8a6128")
    cheeks(p, "#c9953f", 0.066)
    ellipsoid(p, (0, 0.95, 0), (0.022, 0.022, 0.022), "#8a6128", "metal", 6, 3)
    for tilt in (-0.36, 0, 0.36):
        reach = 0.08 if tilt else 0.095
        ellipsoid(p, (-math.sin(tilt) * reach, 0.955 + math.cos(tilt) * reach, 0), (0.02, reach + 0.015, 0.03),
                  plume, "hair", 6, 5, rot_z=tilt)


def helmet_conical(p):
    loft(p, [(0.866, 0.069, 0.073), (0.905, 0.064, 0.068), (0.945, 0.048, 0.052), (0.982, 0.027, 0.029),
             (1.004, 0.005, 0.005)], 12, "metal", "#c9953f", top=True)
    loft(p, [(0.862, 0.076, 0.08), (0.878, 0.069, 0.073)], 12, "metal", "#8a6128")
    ellipsoid(p, (0, 1.013, 0), (0.017, 0.02, 0.017), "#8a6128", "metal", 6, 3)
    neck_guard(p, "#c9953f", 0.022, 0.05)
    cheeks(p, "#c9953f")


def helmet_sacred(p, metal, trim):
    dome(p, metal, trim, 1.12)
    neck_guard(p, metal, 0.03, 0.058)
    cheeks(p, metal)
    tube(p, [(0, 0.945, 0), (0, 0.975, 0)], 0.016, 6, "metal", trim)


def hair(p, style, color, headband):
    if style == "hood":
        return
    if style == "bald":
        torus(p, (0, 0.866, 0), 0.056, 0.01, "#3f2815")
        for side in (-1, 1):
            ellipsoid(p, (side * 0.053, 0.83, -0.01), (0.018, 0.03, 0.022), color, "hair", 6, 3)
        return
    # Kappe: am Hinterkopf tief, vorn hoch über der Stirn
    def cap_point(r, c):
        a = c * TAU
        front = max(0.0, math.sin(a))
        low = 0.815 + front * 0.08
        y = low + (0.93 - low) * r
        d = math.sqrt(max(0.02, 1 - ((y - 0.855) / 0.078) ** 2))
        return (math.cos(a) * 0.064 * d, y, -0.004 + math.sin(a) * 0.068 * d)

    surface(p, 4, 12, cap_point, "hair", color)

    def curls(count, radius, height, size):
        for i in range(count):
            a = i / count * TAU
            ellipsoid(p, (math.sin(a) * radius, 0.838 + height, math.cos(a) * radius - 0.008), (size,) * 3,
                      color, "hair", 5, 3)

    if style == "curls":
        curls(11, 0.052, 0.058, 0.024)
        curls(5, 0.028, 0.082, 0.026)
    elif style == "band":
        curls(8, 0.04, 0.072, 0.025)
        torus(p, (0, 0.874, -0.004), 0.062, 0.01, headband)
        tube(p, [(0, 0.872, -0.065), (-0.025, 0.79, -0.1)], [0.012, 0.006], 5, "cloth", headband)
    elif style == "braids":
        for i in range(9):
            a = math.pi * (0.5 + i / 8)
            x, z = math.sin(a) * 0.06, math.cos(a) * 0.06 - 0.008
            tube(p, [(x, 0.868, z), (x * 1.25, 0.766, z * 1.15)], [0.014, 0.008], 5, "hair", color)
        torus(p, (0, 0.878, -0.006), 0.062, 0.008, "#d9b05c")
    elif style == "topknot":
        ellipsoid(p, (0, 0.94, -0.022), (0.03, 0.034, 0.03), color, "hair", 8, 4)
        torus(p, (0, 0.874, -0.004), 0.062, 0.01, "#f3ecdd")
    elif style == "short":
        torus(p, (0, 0.876, -0.004), 0.06, 0.007, "#5a3519")
    elif style == "wild":
        ellipsoid(p, (0, 0.882, -0.014), (0.07, 0.05, 0.072), color, "hair", 9, 4)
        ellipsoid(p, (0, 0.81, -0.042), (0.068, 0.076, 0.044), color, "hair", 9, 4)
        for i in range(7):
            a = math.pi * (0.45 + i * 0.185)
            tube(p, [(math.sin(a) * 0.052, 0.877, math.cos(a) * 0.052),
                     (math.sin(a) * 0.095, 0.79 + (i % 3) * 0.02, math.cos(a) * 0.09)], [0.022, 0.003], 4, "hair", color)


# ---------------------------------------------------------------- Waffen und Arme


def shaft(p, start, end, tip_color="#cfd6dd", radius=0.012, blade=0.022, wood="#7a5230", neck=0.9):
    """Speer: Holzschaft, Eisenhals, blattförmige Spitze."""
    tube(p, [start, mix(start, end, neck - 0.02)], radius, 5, "wood", wood)
    tube(p, [mix(start, end, neck - 0.03), mix(start, end, neck), mix(start, end, neck + 0.035), end],
         [radius * 0.8, radius * 0.7, blade, 0.001], 4, "metal", tip_color, caps=(False, False), flat=0.55)


def pilum(p, start, end):
    tube(p, [start, mix(start, end, 0.6)], 0.014, 5, "wood", "#7a5230")
    tube(p, [mix(start, end, 0.56), mix(start, end, 0.585), mix(start, end, 0.615)], [0.016, 0.028, 0.012], 6,
         "metal", "#8a6128")
    tube(p, [mix(start, end, 0.615), mix(start, end, 0.92)], 0.008, 4, "metal", "#9aa2ab", caps=(False, False))
    tube(p, [mix(start, end, 0.91), mix(start, end, 0.945), end], [0.006, 0.02, 0.001], 4, "metal", "#d2d8de",
         caps=(False, False))


def arm(p, elbow, hand, skin, shoulder=(0, -0.02, 0), sleeve=None, bracer=None, thick=1.0, sides=8):
    wrist = mix(elbow, hand, 0.62)
    tube(p, [shoulder, mix(shoulder, elbow, 0.5), elbow, mix(elbow, hand, 0.3), hand],
         [0.033 * thick, 0.030 * thick, 0.022 * thick, 0.025 * thick, 0.016 * thick], sides,
         "cloth" if sleeve else "skin", sleeve or skin)
    if bracer:
        tube(p, [mix(elbow, hand, 0.4), wrist, mix(elbow, hand, 0.9)], [0.028, 0.025, 0.02], sides, "leather", bracer,
             caps=(False, False))
    box(p, hand, (0.034, 0.038, 0.04), skin, "skin")


# ---------------------------------------------------------------- Rumpf


def skirt(p, color, hem=None, low=0.345, wide=0.134, deep=0.092, tile="cloth"):
    loft(p, [(low, wide, deep), (0.42, wide - 0.012, deep - 0.006), (0.502, 0.096, 0.072)], 12, tile, color)
    if hem:
        loft(p, [(low - 0.004, wide + 0.004, deep + 0.004), (low + 0.018, wide + 0.002, deep + 0.002)], 12, "cloth", hem)


def chest(p, color, tile, rings=None):
    loft(p, rings or [(0.49, 0.094, 0.072), (0.55, 0.096, 0.073), (0.62, 0.112, 0.083), (0.685, 0.126, 0.089),
                      (0.73, 0.122, 0.078), (0.758, 0.082, 0.058), (0.77, 0.036, 0.036)], 12, tile, color)


def belt(p, color="#5a3519", buckle="#c9953f"):
    loft(p, [(0.492, 0.103, 0.080), (0.518, 0.102, 0.079)], 12, "leather", color)
    if buckle:
        box(p, (0, 0.505, 0.082), (0.04, 0.03, 0.012), buckle, "metal")


def sleeves(p, color, right=None, length=1.0):
    for side, tone in ((-1, right or color), (1, color)):
        tube(p, [(side * 0.11, 0.725, 0), (side * (0.11 + 0.036 * length), 0.725 - 0.06 * length, 0)], [0.042, 0.033],
             8, "skin" if tone == right and right else "cloth", tone, caps=(False, True))


def flaps(p, color, button=None):
    """Schulterklappen von hinten über die Schultern auf die Brust (Linothorax, Kettenhemd)."""
    for x in (-0.074, 0.074):
        tube(p, [(x * 0.9, 0.665, 0.098), (x, 0.744, 0.064), (x, 0.768, -0.008), (x * 0.9, 0.70, -0.092)], 0.022, 6,
             "cloth", color, flat=0.6)
        if button:
            box(p, (x * 0.9, 0.665, 0.11), (0.026, 0.016, 0.012), button, "metal")


def pteruges(p, color, tip, count=12, low=0.385):
    for i in range(count):
        a = (i + 0.5) / count * TAU
        at = lambda r, y: (math.sin(a) * r, y, math.cos(a) * r * 0.76)
        tube(p, [at(0.112, 0.50), at(0.15, low)], [0.022, 0.02], 4, "strips", color, caps=(False, False), flat=0.45)
        tube(p, [at(0.15, low), at(0.158, low - 0.03)], [0.02, 0.016], 4, "cloth", tip, caps=(False, True), flat=0.45)


def sword(p, hip=-0.118, metal="#c9953f"):
    side = 1 if hip > 0 else -1
    tube(p, [(hip, 0.50, 0.02), (hip + side * 0.026, 0.31, -0.035)], [0.018, 0.012], 5, "leather", "#5a3519")
    tube(p, [(hip - side * 0.002, 0.515, 0.023), (hip - side * 0.008, 0.565, 0.033)], [0.009, 0.012], 5, "metal", metal)


# ---------------------------------------------------------------- Schilde


class Board:
    """Gewölbter Schild in eigenen Koordinaten (u quer, y hoch, lift nach vorn), dann gedreht und versetzt."""

    def __init__(self, center, turn, bulge):
        self.center, self.bulge = center, bulge
        self.cos, self.sin = math.cos(turn), math.sin(turn)

    def __call__(self, u, y, lift=0.0):
        z = self.bulge(u, y) + lift
        return (self.center[0] + u * self.cos + z * self.sin, self.center[1] + y,
                self.center[2] - u * self.sin + z * self.cos)


def rounded(a, b, power):
    """Gitterpunkt (s, t) in -1..1 auf den Umriss: power 2 = oval, 7 = fast rechteckig."""
    def at(s, t):
        if not s and not t:
            return (0.0, 0.0)
        k = max(abs(s), abs(t)) / (abs(s) ** power + abs(t) ** power) ** (1 / power)
        return (s * k * a, t * k * b)

    return at


def shield(p, board, a, b, power, face, rim, back="#5a3519", rim_width=0.035):
    shape = rounded(a, b, power)
    rows, cols = (6, 8)
    surface(p, rows, cols, lambda r, c: board(*shape(c * 2 - 1, r * 2 - 1), 0.008), "paint", face, flip=True,
            tex=lambda r, c: (c, 1 - r))
    surface(p, rows, cols, lambda r, c: board(*shape(c * 2 - 1, r * 2 - 1), -0.008), "leather", back)
    loop = [(-1 + 2 * k / cols, -1) for k in range(cols)] + [(1, -1 + 2 * k / rows) for k in range(rows)]
    loop += [(1 - 2 * k / cols, 1) for k in range(cols)] + [(-1, 1 - 2 * k / rows) for k in range(rows)]
    loop.append(loop[0])
    n = len(loop) - 1
    profile = [(1 - rim_width, 0.012), (1 + rim_width, 0.014), (1 + rim_width, -0.012), (1 - rim_width, -0.01)]

    def edge(r, c):
        grow, lift = profile[round(r * 3)]
        u, y = shape(*loop[round(c * n)])
        return board(u * grow, y * (1 + (grow - 1) * a / b), lift)

    surface(p, 3, n, edge, "metal", rim, tex=lambda r, c: (c, r))


def ribbon(p, board, points, widths, color, lift=0.012, tile="paint"):
    """Aufgemaltes Band auf der Schildfläche entlang von (u, y)-Punkten."""
    n = len(points) - 1

    def point(r, c):
        i = round(c * n)
        u, y = points[i]
        du = points[min(i + 1, n)][0] - points[max(i - 1, 0)][0]
        dy = points[min(i + 1, n)][1] - points[max(i - 1, 0)][1]
        length = math.hypot(du, dy) or 1
        half = widths[i] * (r - 0.5)
        return board(u - dy / length * half, y + du / length * half, lift)

    # breite Bänder quer unterteilen, sonst taucht die Sehne unter die Wölbung
    surface(p, max(1, math.ceil(max(widths) / 0.035)), n, point, tile, color, flip=True)


def disc(p, board, center, radius, color, lift=0.012, sides=12):
    surface(p, 1, sides, lambda r, c: board(center[0] + math.cos(c * TAU) * radius * r,
                                            center[1] + math.sin(c * TAU) * radius * r, lift), "paint", color)


def boss(p, board, radius, color, lift=0.008, height=0.04, tile="metal"):
    rings = [(1.0, 0.0), (0.82, 0.55), (0.48, 0.88), (0.04, 1.0)]

    def point(r, c):
        k, h = rings[round(r * 3)]
        return board(math.cos(c * TAU) * radius * k, math.sin(c * TAU) * radius * k, lift + height * h)

    surface(p, 3, 9, point, tile, color, flip=True)


def quad(a, via, b, n=6):
    """Punkte einer Bogenkurve."""
    return [tuple((1 - t) ** 2 * a[k] + 2 * (1 - t) * t * via[k] + t * t * b[k] for k in range(2))
            for t in (i / n for i in range(n + 1))]


def circle(radius, start=0.0, end=TAU, n=20, cy=0.0, ry=None):
    return [(math.cos(start + (end - start) * i / n) * radius,
             cy + math.sin(start + (end - start) * i / n) * (ry or radius)) for i in range(n + 1)]


# ---------------------------------------------------------------- Rom: Legion


def build_legion():
    parts = legs("legion", "#bd8057")
    p = Part("legion.torso")
    skirt(p, MAIN)
    for x in (-0.036, -0.012, 0.012, 0.036):
        surface(p, 2, 1, lambda t, c: (x * (1.15 - 0.15 * t) + (c - 0.5) * 0.021, 0.37 + 0.135 * t, 0.100 - 0.022 * t),
                "strips", "#6a4020", flip=True)
        for t in (0.15, 0.45, 0.75):
            box(p, (x * (1.15 - 0.15 * t), 0.37 + 0.135 * t, 0.102 - 0.022 * t), (0.012, 0.012, 0.006), "#d3a24a", "metal")
    rings = []
    for y, rx, rz in [(0.505, 0.093, 0.071), (0.545, 0.096, 0.073), (0.585, 0.103, 0.077), (0.625, 0.112, 0.083)]:
        rings += [(y, rx + 0.007, rz + 0.006), (y + 0.04, rx, rz)]
    rings += [(0.685, 0.126, 0.089), (0.73, 0.122, 0.078), (0.758, 0.082, 0.058), (0.77, 0.036, 0.036)]
    chest(p, "#939ca8", "bands", rings)
    belt(p, buckle=None)
    for side in (-1, 1):  # Schulterschienen
        for k in range(3):
            x0, rise, depth = 0.048 + k * 0.038, 0.775 - k * k * 0.006 - k * 0.008, 0.098 - k * 0.008

            def plate(r, c, x0=x0, rise=rise, depth=depth, side=side):
                a = -0.15 + c * (math.pi + 0.3)
                swell = 1.06 - r * 0.06
                return (side * (x0 + r * 0.046), 0.702 + math.sin(a) * (rise - 0.702) * swell - r * 0.008,
                        math.cos(a) * depth * swell)

            surface(p, 1, 6, plate, "metal", "#9aa4b0", flip=side < 0)
    sleeves(p, MAIN)
    sword(p)
    head(p, "#c4875e")
    helmet_imperial(p)
    parts.append(p)

    p = Part("legion.shield")
    bend = lambda u, y: math.cos(u / 0.2) * 0.2 - 0.2
    board = Board((0.15, 0.49, 0.205), 0.2, bend)
    shield(p, board, 0.172, 0.285, 7, MAIN, ACCENT)
    gold = "#efbc3c"
    for up in (1, -1):
        ribbon(p, board, [(0, 0.065 * up), (0, 0.16 * up), (0, 0.235 * up)], [0.024, 0.018, 0.002], gold)
        for side in (1, -1):
            ribbon(p, board, [(0.05 * side, 0.055 * up), (0.085 * side, 0.13 * up), (0.12 * side, 0.215 * up)],
                   [0.034, 0.022, 0.002], gold)
            ribbon(p, board, [(0.06 * side, 0.03 * up), (0.1 * side, 0.07 * up), (0.138 * side, 0.115 * up)],
                   [0.028, 0.018, 0.002], gold)
    ribbon(p, board, [(-0.04, -0.066), (0.04, -0.066)], [0.012, 0.012], "#8a6128", 0.014)
    boss(p, board, 0.052, "#d2d8de", tile="paint")
    tube(p, [(0.14, 0.69, 0), (0.178, 0.565, 0.02), (0.168, 0.54, 0.06), (0.15, 0.51, 0.16)],
         [0.030, 0.024, 0.023, 0.018], 6, "skin", "#c4875e")
    parts.append(p)

    for name, ready in (("hold", False), ("ready", True)):
        p = Part(f"legion.{name}")
        elbow, hand = ((-0.075, -0.125, -0.07), (-0.082, -0.07, 0.07)) if ready else ((-0.06, -0.155, -0.015), (-0.066, -0.12, 0.09))
        arm(p, elbow, hand, "#c4875e", (-0.016, -0.035, 0))
        x, y, z = hand
        if ready:
            pilum(p, (x, y - 0.24, z - 0.38), (x + 0.01, y + 0.44, z + 0.64))
        else:
            pilum(p, (x, y - 0.58, z), (x - 0.005, y + 0.72, z - 0.02))
        parts.append(p)
    return parts


# ---------------------------------------------------------------- Rom: Manipel (Kohorte)


def build_manipel():
    parts = legs("manipel", "#c4895c")
    skin = "#c4895c"
    p = Part("manipel.torso")
    skirt(p, MAIN, wide=0.13)
    loft(p, [(0.405, 0.142, 0.102), (0.45, 0.13, 0.092), (0.502, 0.102, 0.078)], 12, "mail", "#838d9a")
    chest(p, "#838d9a", "mail")
    belt(p)
    for x in (-0.05, 0.05):
        box(p, (x, 0.505, 0.076), (0.022, 0.028, 0.012), "#c9953f", "metal")
    flaps(p, "#66707c", "#c9953f")
    tube(p, [(-0.066, 0.668, 0.108), (0.066, 0.668, 0.108)], 0.008, 5, "metal", "#c9953f")
    sleeves(p, MAIN)
    sword(p, -0.135)
    head(p, skin)
    helmet_manipel(p, ACCENT)
    arm_points = [(0.13, 0.705, 0), (0.175, 0.57, 0.02), (0.175, 0.515, 0.12)]
    tube(p, arm_points, [0.032, 0.026, 0.02], 7, "skin", skin)
    # Ovales Scutum mit Flügelpaaren und Umbo
    board = Board((0.19, 0.5, 0.15), 0.46, lambda u, y: -1.7 * u * u)
    shield(p, board, 0.175, 0.315, 2, "#ece0c2", MAIN, rim_width=0.06)
    for up in (1, -1):
        for side in (1, -1):
            for start, via, end, width, color in (
                    ((0.012, 0.07), (0.15, 0.08), (0.085, 0.255), 0.04, MAIN),
                    ((0.01, 0.085), (0.095, 0.11), (0.04, 0.245), 0.03, "#e0a92e"),
                    ((0.04, 0.045), (0.135, 0.03), (0.14, 0.135), 0.028, "#e0a92e")):
                pts = quad((start[0] * side, start[1] * up), (via[0] * side, via[1] * up), (end[0] * side, end[1] * up))
                ribbon(p, board, pts, [width * (0.25 + math.sin(math.pi * min(0.92, i / 6 * 0.85 + 0.08))) for i in range(7)], color)
    disc(p, board, (0, 0), 0.066, "#8a6128", 0.02)
    boss(p, board, 0.048, "#c3c9cf", 0.02, 0.045, "paint")
    parts.append(p)

    for name in ("throw", "hold"):
        p = Part(f"manipel.{name}")
        elbow, hand = ((-0.15, -0.01, -0.09), (-0.17, 0.15, -0.09)) if name == "throw" else ((-0.075, -0.15, -0.03), (-0.09, -0.11, 0.07))
        arm(p, elbow, hand, skin, (-0.015, -0.01, 0))
        x, y, z = hand
        if name == "throw":
            pilum(p, (x - 0.02, y - 0.13, z - 0.4), (x + 0.03, y + 0.2, z + 0.6))
        else:
            pilum(p, (x, y - 0.42, z - 0.02), (x - 0.01, y + 0.6, z - 0.03))
        parts.append(p)
    return parts


# ---------------------------------------------------------------- Rom: Zenturie

CENTURIA = {  # Haltung: Schildfarbe, Feder (None = schwarz)
    "sword": (MAIN, True), "throw": ("#8d5d2e", True), "guard": (MAIN, True), "march": (MAIN, False)}


def build_centuria():
    skin = "#c4895c"
    parts = legs("centuria", skin)
    for pose, (face, red_plume) in CENTURIA.items():
        p = Part(f"centuria.torso_{pose}")
        skirt(p, "#f1ebdc", low=0.355, wide=0.132)
        chest(p, "#f1ebdc", "cloth")
        belt(p, buckle=None)
        # Kleine eckig-runde Brustplatte an Lederriemen
        plate = rounded(0.064, 0.06, 4)
        surface(p, 2, 4, lambda r, c: (plate(c * 2 - 1, r * 2 - 1)[0], 0.64 + plate(c * 2 - 1, r * 2 - 1)[1],
                                       0.108 - 8 * (plate(c * 2 - 1, r * 2 - 1)[0] ** 2)), "metal", "#c9953f", flip=True)
        ellipsoid(p, (0, 0.64, 0.11), (0.02, 0.02, 0.01), "#8a6128", "metal", 8, 3)
        for side in (-1, 1):
            tube(p, [(side * 0.05, 0.69, 0.09), (side * 0.07, 0.762, 0.01), (side * 0.06, 0.70, -0.08)], 0.01, 4, "leather", "#5a3519")
        sleeves(p, "#f1ebdc", length=0.8)
        sword(p)
        head(p, skin)
        # Klientel trägt ihre Treuefarbe im Helmschmuck; sonst rot bzw. schwarz (ALT)
        helmet_centuria(p, ACCENT if red_plume else ALT)
        tube(p, [(0.115, 0.71, 0), (0.165, 0.57, 0.01), (0.16, 0.51, 0.095)], [0.032, 0.026, 0.02], 7, "skin", skin)
        board = Board((0.21, 0.5, 0.11), 0.56, lambda u, y: -1.9 * u * u)
        shield(p, board, 0.145, 0.29, 2, face, "#8a6128", rim_width=0.06)
        ribbon(p, board, [(0, -0.24), (0, -0.12), (0, 0), (0, 0.12), (0, 0.24)], [0.012, 0.02, 0.03, 0.02, 0.012],
               "#c9953f", 0.016, "metal")
        boss(p, board, 0.052, "#c9953f", 0.014, 0.042)
        parts.append(p)

        p = Part(f"centuria.arm_{pose}")
        elbow, hand = {"guard": ((-0.055, -0.145, 0.005), (-0.085, -0.2, 0.11)),
                       "march": ((-0.05, -0.15, -0.015), (-0.07, -0.27, 0.06)),
                       "throw": ((-0.17, 0.02, -0.08), (-0.19, 0.18, -0.1)),
                       "sword": ((-0.065, -0.13, -0.01), (-0.055, -0.14, 0.13))}[pose]
        arm(p, elbow, hand, skin, (0, 0, 0))
        x, y, z = hand
        iron = "#aab1b8"
        if pose == "guard":
            shaft(p, (x, -0.7, z), (x - 0.02, 0.6, z), iron)
            shaft(p, (x + 0.01, -0.7, z - 0.035), (x - 0.11, 0.53, z - 0.07), iron)
        elif pose == "march":
            shaft(p, (x, y - 0.3, z - 0.4), (x, y + 0.45, z + 0.55), iron)
            shaft(p, (x - 0.035, y - 0.27, z - 0.42), (x - 0.035, y + 0.53, z + 0.46), iron)
        elif pose == "throw":
            shaft(p, (x - 0.03, y - 0.22, z - 0.4), (x + 0.02, y + 0.26, z + 0.56), iron)
        else:
            tube(p, [(x, y, z - 0.045), (x, y, z + 0.02)], 0.014, 6, "leather", "#5a3519")
            box(p, (x, y, z + 0.028), (0.07, 0.03, 0.018), "#c9953f", "metal")
            tube(p, [(x, y, z + 0.03), (x, y + 0.035, z + 0.2), (x, y + 0.05, z + 0.27)], [0.022, 0.018, 0.001], 4,
                 "metal", "#c3c9cf", flat=0.45)
        parts.append(p)
    return parts


# ---------------------------------------------------------------- Karthago: Plänkler

PURPLE, GOLD, WHITE, SAND = "#6e2460", "#d9b05c", "#f3ecdd", "#dcc391"
SKIRMISHERS = {  # Haltung: Tunika, Haar, Bart, Hautton, Ellbogen/Hand links, Schilddrehung, Wurfarm
    "throw": (WHITE, "band", True, 1.0, (0.19, 0.64, 0.09), (0.14, 0.62, 0.21), 0.25, ((-0.15, 0.04, -0.1), (-0.15, 0.2, -0.13))),
    "run": (SAND, "curls", False, 0.86, (0.19, 0.59, 0.01), (0.18, 0.55, 0.14), 0.7, ((-0.1, -0.08, -0.08), (-0.13, -0.05, 0.06))),
    "kneel": (WHITE, "braids", False, 1.1, (0.16, 0.57, 0.07), (0.08, 0.55, 0.18), 0.1, ((-0.09, -0.11, -0.01), (-0.09, -0.04, 0.11))),
    "standard": (SAND, "topknot", True, 0.94, (0.19, 0.58, -0.01), (0.2, 0.47, 0.07), 1.0, ((-0.08, -0.12, 0.02), (-0.09, -0.05, 0.13))),
    "aim": (SAND, "short", False, 1.05, (0.18, 0.62, 0.07), (0.15, 0.58, 0.19), 0.4, ((-0.16, 0.05, -0.05), (-0.17, 0.2, 0.01))),
}


def toned(color, tint):
    return "#" + "".join(f"{min(255, round(int(color[i:i + 2], 16) * tint ** 0.45)):02x}" for i in (1, 3, 5))


def build_skirmisher():
    parts = legs("skirmisher", "#9a623f", "bare", extra={"top": -0.07, "wide": 0.82})
    for pose, (tunic, style, beard, tint, elbow, hand, turn, throwing) in SKIRMISHERS.items():
        skin = toned("#9a623f", tint)
        trim = PURPLE if tunic == WHITE else GOLD
        p = Part(f"skirmisher.torso_{pose}")
        skirt(p, tunic, trim, low=0.342, wide=0.14, deep=0.108)
        chest(p, tunic, "cloth", [(0.49, 0.09, 0.075), (0.55, 0.092, 0.076), (0.62, 0.106, 0.084), (0.68, 0.116, 0.086),
                                  (0.722, 0.104, 0.074), (0.755, 0.06, 0.05), (0.77, 0.032, 0.032)])
        belt(p, buckle=None)
        # Tunika nur über der linken Schulter, die rechte bleibt frei
        tube(p, [(0.08, 0.724, 0.062), (0.012, 0.652, 0.098), (-0.082, 0.562, 0.075)], 0.011, 5, "cloth", trim)
        ellipsoid(p, (0.104, 0.708, 0), (0.049, 0.045, 0.05), tunic, "cloth")
        ellipsoid(p, (-0.106, 0.71, 0), (0.044, 0.042, 0.044), skin, "skin")
        head(p, skin, "#1f1611" if beard else None)
        hair(p, style, "#241a13", PURPLE)
        tube(p, [(0.108, 0.71, 0), elbow, mix(elbow, hand, 0.3), hand], [0.032, 0.024, 0.025, 0.018], 7, "skin", skin)
        box(p, hand, (0.034, 0.038, 0.038), skin, "skin")
        # Kleiner runder Lederschild (Caetra)
        board = Board((hand[0] + 0.035, hand[1], hand[2] + 0.02), turn, lambda u, y: 0.05 * (1 - (u * u + y * y) / 0.0225))
        shield(p, board, 0.15, 0.15, 2, "#96582c", "#5a3519", rim_width=0.07)
        ribbon(p, board, circle(0.09), [0.016] * 21, trim)
        boss(p, board, 0.036, "#c9953f", 0.048, 0.026)
        if pose != "standard":
            x, y, z = hand
            shaft(p, (x - 0.01, y - 0.24, z - 0.06), (x + 0.03, y + 0.42, z + 0.01), "#9aa1a8", wood="#8a6036")
            shaft(p, (x + 0.02, y - 0.22, z - 0.09), (x + 0.1, y + 0.39, z - 0.03), "#9aa1a8", wood="#8a6036")
        p.move(0, lambda v: (v[0], v[1] - HIP, v[2]))
        parts.append(p)

        p = Part(f"skirmisher.arm_{pose}")
        el, hd = throwing
        arm(p, el, hd, skin, (0, 0, 0))
        x, y, z = hd
        line = {"throw": ((x, y - 0.07, z - 0.36), (x, y + 0.11, z + 0.54)),
                "run": ((x, y - 0.06, z - 0.42), (x, y + 0.1, z + 0.46)),
                "kneel": ((x, y - 0.22, z - 0.2), (x, y + 0.45, z + 0.4)),
                "aim": ((x, y + 0.03, z - 0.44), (x, y - 0.04, z + 0.5))}.get(pose)
        if line:
            shaft(p, *line, "#9aa1a8", wood="#8a6036")
        else:  # Wimpelstange
            tube(p, [(x, y - 0.38, z), (x, y + 0.72, z)], 0.016, 7, "wood", "#8a6036")
            ellipsoid(p, (x, y + 0.73, z), (0.028, 0.034, 0.028), GOLD, "metal", 8, 4)
            tube(p, [(x, y + 0.69, z), (x + 0.03, y + 0.69, z)], 0.009, 6, "metal", "#c9953f")
        parts.append(p)
    return parts


# ---------------------------------------------------------------- Karthago: Phalanx

SHIELDS = [("#eee7d6", "#73265d", "#73265d", "tanit"), ("#73265d", "#c98a2b", "#eee7d6", "crescent"),
           ("#c98a2b", "#eee7d6", "#551b45", "tanit")]


def build_phalanx():
    skin, linen = "#b57a4e", "#f2ede0"
    parts = legs("phalanx", skin, "greave")
    for v, tunic in enumerate(("#73265d", "#9c3a2e")):
        p = Part(f"phalanx.torso{v}")
        skirt(p, tunic)
        chest(p, linen, "cloth")
        belt(p)
        for y, rx, rz in ((0.536, 0.0975, 0.0745), (0.652, 0.1215, 0.089)):
            loft(p, [(y - 0.006, rx, rz), (y + 0.006, rx + 0.001, rz + 0.001)], 12, "cloth", ACCENT)
        flaps(p, "#d6cdb8", "#c9953f")
        pteruges(p, linen, ACCENT)
        sleeves(p, tunic)
        sword(p, -0.135)
        head(p, skin, "#231d1a")
        helmet_conical(p)
        tube(p, [(0.13, 0.705, 0), (0.17, 0.57, 0.03), (0.135, 0.54, 0.15)], [0.032, 0.026, 0.02], 7, "skin", skin)
        parts.append(p)
    for v, (face, rim, mark, motif) in enumerate(SHIELDS):
        p = Part(f"phalanx.shield{v}")
        board = Board((0.13, 0.535, 0.175), 0.28, lambda u, y: 0.05 * (1 - (u * u + y * y) / 0.0331))
        shield(p, board, 0.182, 0.182, 2, face, rim, rim_width=0.06)
        ribbon(p, board, circle(0.149), [0.011] * 21, rim)
        if motif == "tanit":  # Dreieck, Balken mit erhobenen Enden, runder Kopf
            ribbon(p, board, [(0, -0.095), (0, -0.04), (0, 0.022)], [0.15, 0.08, 0.008], mark)
            ribbon(p, board, [(-0.075, 0.029), (0, 0.029), (0.075, 0.029)], [0.022] * 3, mark, 0.014)
            for side in (-1, 1):
                ribbon(p, board, [(side * 0.066, 0.025), (side * 0.066, 0.08)], [0.019] * 2, mark, 0.015)
            disc(p, board, (0, 0.074), 0.031, mark, 0.016)
        else:  # Halbmond mit Scheibe
            outer = [(math.cos(math.pi * (1 + i / 12)) * 0.105, 0.015 + math.sin(math.pi * (1 + i / 12)) * 0.078) for i in range(13)]
            ribbon(p, board, outer, [0.004 + 0.06 * math.sin(math.pi * i / 12) for i in range(13)], mark)
            disc(p, board, (0, 0.052), 0.033, mark, 0.014)
        parts.append(p)
    for name in ("level", "upright"):
        p = Part(f"phalanx.{name}")
        elbow, hand = ((-0.135, -0.02, -0.075), (-0.1, 0.11, 0.02)) if name == "level" else ((-0.075, -0.15, -0.02), (-0.095, -0.1, 0.085))
        arm(p, elbow, hand, skin, (-0.015, -0.01, 0))
        x, y, z = hand
        start, end = ((x, y + 0.04, z - 0.56), (x, y + 0.01, z + 0.8)) if name == "level" else ((x, y - 0.54, z), (x, y + 1.0, z - 0.02))
        shaft(p, start, end, "#aab1b8", 0.013, 0.028, "#7a4a2a", 0.93)
        tube(p, [start, mix(start, end, 0.045)], [0.006, 0.018], 5, "metal", "#c9953f")
        parts.append(p)
    return parts


# ---------------------------------------------------------------- Karthago: Heilige Schar


def build_sacred():
    skin, linen, bronze, silver = "#b57a4e", "#eee4cd", "#d29a45", "#dde3ea"
    light, gold, feather = "#edbc62", "#f4bd2c", "#f6efe0"
    parts = legs("sacred", skin, "greave", knee=light, extra={"greave": light})

    p = Part("sacred.torso")
    skirt(p, linen, MAIN, low=0.36, wide=0.136)
    pteruges(p, linen, MAIN, low=0.38)
    for i in range(12):
        a = (i + 0.5) / 12 * TAU
        box(p, (math.sin(a) * 0.166, 0.345, math.cos(a) * 0.127), (0.016, 0.016, 0.016), gold, "metal")
    belt(p, MAIN, None)
    ellipsoid(p, (0, 0.505, 0.082), (0.022, 0.022, 0.012), gold, "metal", 8, 3)
    sleeves(p, linen)
    head(p, skin, "#2c201a")
    # Hoher Federbusch von der Stirn bis in den Nacken: unten Purpur, oben weiß
    for side in (-1, 1):
        for low, high, color in ((0, 0.5, MAIN), (0.5, 1, feather)):
            def crest(r, c, side=side, low=low, high=high):
                a = -1.05 + c * 2.75
                t = low + (high - low) * r
                height = 0.088 + t * 0.1
                height *= 1 + 0.035 * abs(math.sin(c * math.pi * 7)) * r * high
                thick = side * 0.028 * math.sin(math.pi * (0.12 + 0.76 * t)) * math.sin(math.pi * (0.06 + c * 0.88))
                return (thick, 0.868 + math.cos(a) * height * 1.08, -math.sin(a) * height)

            surface(p, 2, 12, crest, "hair", color, flip=side > 0)
        ellipsoid(p, (side * 0.086, 0.945, -0.02), (0.011, 0.075, 0.022), feather, "hair", 6, 4, rot_x=-0.35, rot_z=-side * 0.45)
        ellipsoid(p, (side * 0.112, 1.0, -0.045), (0.01, 0.028, 0.014), MAIN, "hair", 6, 3, rot_x=-0.35, rot_z=-side * 0.45)
    sword(p, 0.14, gold)
    parts.append(p)

    def pauldrons(p, a, b):
        for side in (-1, 1):
            ellipsoid(p, (side * 0.122, 0.73, 0), (0.056, 0.032, 0.074), a, "metal", 10, 4, rot_z=-side * 0.35)
            ellipsoid(p, (side * 0.15, 0.706, 0), (0.038, 0.025, 0.062), b, "metal", 8, 4, rot_z=-side * 0.65)

    p = Part("sacred.muscle")  # Bronzener Muskelpanzer
    chest(p, bronze, "metal", [(0.502, 0.108, 0.084), (0.515, 0.118, 0.092), (0.56, 0.106, 0.082), (0.61, 0.114, 0.086),
                               (0.675, 0.134, 0.096), (0.72, 0.13, 0.088), (0.765, 0.09, 0.064), (0.785, 0.046, 0.042)])
    for side in (-1, 1):
        ellipsoid(p, (side * 0.05, 0.678, 0.076), (0.052, 0.042, 0.032), light, "metal", 9, 4)
        for y in (0.55, 0.587, 0.624):
            ellipsoid(p, (side * 0.025, y, 0.08), (0.025, 0.019, 0.014), light, "metal", 6, 3)
    pauldrons(p, silver, "#9aa5b2")
    helmet_sacred(p, bronze, silver)
    parts.append(p)

    p = Part("sacred.scales")  # Schuppenpanzer
    chest(p, silver, "scales", [(0.49, 0.124, 0.098), (0.55, 0.122, 0.094), (0.62, 0.128, 0.096), (0.685, 0.14, 0.096),
                                (0.72, 0.132, 0.09), (0.766, 0.09, 0.064), (0.785, 0.046, 0.042)])
    loft(p, [(0.575, 0.126, 0.097), (0.592, 0.128, 0.098)], 12, "metal", light)
    ellipsoid(p, (0, 0.7, 0.096), (0.024, 0.024, 0.012), gold, "metal", 8, 3)
    pauldrons(p, light, bronze)
    helmet_sacred(p, silver, light)
    parts.append(p)

    p = Part("sacred.shield")
    radius = 0.182
    board = Board((0.115, 0.55, 0.185), 0.16, lambda u, y: 0.055 * (1 - (u * u + y * y) / radius**2) - 0.08 * y)
    shield(p, board, radius, radius, 2, light, ACCENT, rim_width=0.055)
    for r0, r1, color, lift in ((0.0, 0.5, MAIN, 0.011), (0.5, 0.63, silver, 0.012)):
        surface(p, 3, 20, lambda r, c: board(math.cos(c * TAU) * radius * (r0 + (r1 - r0) * r),
                                             math.sin(c * TAU) * radius * (r0 + (r1 - r0) * r), lift), "paint", color)
    crescent = circle(0.085, math.pi * 1.12, math.pi * 1.88, 10, 0.012)
    ribbon(p, board, crescent, [0.004 + 0.022 * math.sin(math.pi * i / 10) for i in range(11)], gold, 0.02)
    disc(p, board, (0, 0.028), 0.033, gold, 0.022)
    for i in range(8):
        a = i / 8 * TAU
        disc(p, board, (math.cos(a) * 0.148, math.sin(a) * 0.148), 0.011, silver, 0.016, 6)
    tube(p, [(0.15, 0.68, 0), (0.18, 0.56, 0.035), (0.12, 0.55, 0.15)], [0.032, 0.026, 0.02], 7, "skin", skin)
    parts.append(p)

    for name, ready in (("hold", False), ("ready", True)):
        p = Part(f"sacred.{name}")
        elbow, hand = ((-0.085, -0.11, -0.07), (-0.09, -0.02, 0.06)) if ready else ((-0.07, -0.16, -0.02), (-0.075, -0.13, 0.09))
        arm(p, elbow, hand, skin, (-0.022, -0.035, 0), bracer=bronze)
        x, y, z = hand
        start, end = ((x, y - 0.2, z - 0.5), (x + 0.01, y + 0.24, z + 0.85)) if ready else ((x, y - 0.55, z), (x - 0.008, y + 0.92, z - 0.05))
        shaft(p, start, end, silver, 0.013, 0.032)
        tube(p, [start, mix(start, end, 0.07)], [0.002, 0.019], 5, "metal", bronze)
        parts.append(p)
    return parts


# ---------------------------------------------------------------- Barbaren

LEATHER, FUR, HIDE_SKIN = "#3f2815", "#8a7358", "#a8744f"
BARBARIANS = {  # Haltung: Kittel, Umhang, Kopf, Haar, rechter Arm, linker Arm
    "club": ("#5c432c", "#4b5632", "wild", "#3a2414", ((-0.09, -0.11, 0.0), (-0.12, -0.19, 0.12)), ((0.19, 0.59, 0.02), (0.2, 0.47, 0.1))),
    "axe": ("#4b5632", "#3b2d21", "hood", "#5a4632", ((-0.09, -0.08, 0.08), (-0.03, -0.04, 0.17)), ((0.17, 0.6, 0.07), (0.02, 0.6, 0.17))),
    "horn": ("#6d685e", "#5c432c", "bald", "#8d877c", ((-0.08, -0.03, 0.1), (0.07, 0.06, 0.15)), ((0.15, 0.66, 0.13), (0.05, 0.77, 0.2))),
    "torch": ("#3b2d21", "#6d685e", "hood", "#22160d", ((-0.12, -0.01, 0.05), (-0.15, 0.13, 0.12)), ((0.19, 0.6, 0.04), (0.22, 0.52, 0.16))),
    "loot": ("#7d6236", "#4b5632", "wild", "#8a4f22", ((-0.1, -0.11, 0.0), (-0.11, -0.22, 0.07)), ((0.2, 0.74, 0.07), (0.15, 0.85, 0.02))),
}


def amphora(p, place, clay="#a5603a"):
    start = len(p.verts)
    loft(p, [(-0.17, 0.01, 0.01), (-0.05, 0.08, 0.08), (0.04, 0.09, 0.09), (0.11, 0.065, 0.065), (0.13, 0.03, 0.03),
             (0.19, 0.028, 0.028), (0.212, 0.042, 0.042)], 10, "plain", clay, top=True)
    for side in (-1, 1):
        tube(p, [(side * 0.03, 0.18, 0), (side * 0.075, 0.13, 0), (side * 0.07, 0.07, 0)], 0.011, 5, "plain", clay)
    p.move(start, place)


def build_barbarian():
    parts = legs("barbarian", HIDE_SKIN, "trousers", extra={"cloth": "#4a3b2c", "shin": "#55493a", "top": -0.05,
                                                            "boot": LEATHER})
    for pose, (tunic, cape, style, color, right, left) in BARBARIANS.items():
        p = Part(f"barbarian.torso_{pose}")
        # Knielanger, ausgefranster Kittel
        loft(p, [(0.31, 0.158, 0.13), (0.43, 0.122, 0.1), (0.502, 0.1, 0.082)], 12, "cloth", tunic)
        for i in range(14):
            a = i / 14 * TAU
            tube(p, [(math.cos(a) * 0.152, 0.318, math.sin(a) * 0.125), (math.cos(a) * 0.162, 0.275 + (i % 3) * 0.012, math.sin(a) * 0.133)],
                 [0.022, 0.002], 3, "cloth", tunic)
        chest(p, tunic, "cloth", [(0.49, 0.1, 0.082), (0.6, 0.116, 0.095), (0.67, 0.126, 0.1), (0.724, 0.104, 0.085),
                                  (0.758, 0.05, 0.042), (0.766, 0.03, 0.03)])
        belt(p, LEATHER, None)
        box(p, (0.105, 0.46, 0.085), (0.055, 0.075, 0.04), LEATHER, "leather", 0.1, 0.5)
        # Schulterumhang aus Fell
        loft(p, [(0.625, 0.172, 0.144), (0.69, 0.15, 0.126), (0.744, 0.096, 0.081), (0.775, 0.046, 0.039)], 14, "fur", cape)
        head(p, HIDE_SKIN, color)
        hair(p, style, color, LEATHER)
        if style == "hood":
            def hood(r, c):
                a = math.pi * (0.5 + 0.22) + c * (TAU - math.pi * 0.44)  # vorn offen
                y = 0.79 + r * 0.155
                d = math.sqrt(max(0.04, 1 - ((y - 0.862) / 0.088) ** 2))
                return (math.cos(a) * 0.082 * d, y, -0.014 + math.sin(a) * 0.084 * d)

            surface(p, 5, 12, hood, "cloth", cape)
            ellipsoid(p, (0, 0.915, -0.062), (0.038, 0.028, 0.05), cape, "cloth", rot_x=0.5)
        if style == "wild":  # Fellwulst mit Zotteln
            torus(p, (0, 0.748, 0), 0.088, 0.022, "#75614a", 0.84, 14, "fur")
            for i in range(60):
                layer = i % 3
                a = i / 60 * TAU
                r, y = 0.082 + layer * 0.019, 0.775 - layer * 0.018
                long = 0.024 + ((i * 7) % 5) * 0.004
                x, z = math.sin(a), math.cos(a) * 0.84
                tube(p, [(x * r, y, z * r), (x * (r + long), y - long * 0.75, z * (r + long))], [0.014, 0.002], 3, "fur",
                     ["#88725a", "#75614a", "#65523e"][(i * 5) % 3], caps=(False, False))
        elbow, hand = left
        arm(p, elbow, hand, HIDE_SKIN, (0.108, 0.71, 0), sleeve=tunic, bracer=LEATHER, thick=1.25, sides=7)
        if pose == "horn":
            curve = [(0, 0.805, 0.085), (0.015, 0.775, 0.17), (0.02, 0.78, 0.26), (0.012, 0.83, 0.33), (0, 0.91, 0.36)]
            tube(p, curve, [0.012, 0.024, 0.036, 0.048, 0.056], 9, "plain", "#d8c497", caps=(True, False))
            tube(p, [curve[-1], (0, 0.918, 0.361)], [0.058, 0.05], 9, "leather", LEATHER)
        if pose == "loot":
            def carried(v):
                x, y, z = (c * 1.05 for c in v)
                return (0.16 + x * math.cos(1.25) - y * math.sin(1.25), 0.89 + x * math.sin(1.25) + y * math.cos(1.25), -0.02 + z)

            amphora(p, carried)
        p.move(0, lambda v: (v[0], v[1] - HIP, v[2]))
        parts.append(p)

        p = Part(f"barbarian.arm_{pose}")
        elbow, hand = right
        arm(p, elbow, hand, HIDE_SKIN, (0, 0, 0), sleeve=tunic, bracer=LEATHER, thick=1.25)
        x, y, z = hand
        if pose == "club":
            tip = (x - 0.07, y - 0.02, z + 0.3)
            tube(p, [(x + 0.015, y + 0.01, z - 0.07), mix((x, y, z), tip, 0.55), tip], [0.02, 0.03, 0.056], 7, "wood", "#7d5630")
            ellipsoid(p, tip, (0.062, 0.055, 0.062), "#7d5630", "wood", 9, 5)
            for dx, dy in ((-0.05, 0.02), (0.03, 0.045), (0.02, -0.045)):
                ellipsoid(p, (tip[0] + dx, tip[1] + dy, tip[2] - 0.035), (0.022,) * 3, "#a98455", "wood", 5, 3)
        elif pose == "axe":
            top = (x - 0.09, y + 0.25, z - 0.33)
            tube(p, [(x + 0.05, y - 0.09, z + 0.07), top], 0.02, 7, "wood", "#a98455")
            box(p, (top[0], top[1] + 0.015, top[2]), (0.05, 0.17, 0.09), "#8d949b", "metal", -0.2)
            box(p, (top[0] - 0.012, top[1] + 0.02, top[2] - 0.06), (0.022, 0.23, 0.05), "#c3c9ce", "metal", -0.2)
        elif pose == "torch":
            tip = (x - 0.03, y + 0.27, z + 0.05)
            tube(p, [(x + 0.015, y - 0.13, z - 0.025), tip], [0.017, 0.024], 7, "wood", "#7d5630")
            ellipsoid(p, tip, (0.043, 0.055, 0.043), "#3a332e", "plain", 9, 5)
            torus(p, (tip[0], tip[1] - 0.03, tip[2]), 0.034, 0.012, FUR)
            ellipsoid(p, (tip[0], tip[1] + 0.045, tip[2]), (0.028, 0.04, 0.028), "#ff9b2f", "plain", 7, 4)
        elif pose == "loot":
            tube(p, [hand, (x, y - 0.06, z)], 0.012, 5, "leather", LEATHER)
            ellipsoid(p, (x - 0.01, y - 0.13, z), (0.08, 0.09, 0.075), FUR, "cloth", 10, 6)
        parts.append(p)
    return parts


# ---------------------------------------------------------------- Verschattung backen

LEG_POSE = {"thigh": [(-0.062, HIP, 0), (0.062, HIP, 0)], "shin": [(-0.062, 0.245, 0.012), (0.062, 0.245, 0.012)],
            "foot": [(-0.062, 0.035, 0), (0.062, 0.035, 0)]}


def pose_of(name):
    """Lage eines Teils in der zusammengesetzten Figur."""
    model, part = name.split(".")
    if part in LEG_POSE:
        return LEG_POSE[part]
    lifted = HIP if model in ("skirmisher", "barbarian") else 0
    if part.startswith(("torso", "shield", "muscle", "scales")):
        return [(0, lifted, 0)]
    return [(-0.115, 0.72, 0)]  # rechter Arm an der Schulter


def bake_ao(objects):
    """Je Eckpunkt Strahlen in die Halbkugel; nahe Treffer verdunkeln. Ergebnis in die Vertexfarben."""
    rays = []
    for i in range(40):
        z = 1 - 2 * (i + 0.5) / 40
        a = i * 2.399963
        rays.append(Vector((math.cos(a) * math.sqrt(1 - z * z), math.sin(a) * math.sqrt(1 - z * z), z)))
    reach = 0.09
    for part, obj in objects:
        model, key = part.name.split(".")
        # Verschattet wird von den Beinen, dem eigenen Teil und dem zugehörigen Rumpf
        suffix = key.split("_")[1] if "_" in key else None
        near = [(p, o) for p, o in objects if p.name.startswith(model + ".") and (
            p is part or p.name.split(".")[1] in LEG_POSE
            or (suffix and p.name.endswith("_" + suffix))
            or (not suffix and p.name.split(".")[1] in ("torso", "torso0", "muscle", "shield", "shield0")
                and not key.startswith(("torso", "shield", "muscle", "scales"))
                ))]
        if key.startswith(("torso", "muscle", "scales", "shield")) and not suffix:
            near += [(p, o) for p, o in objects if p.name in (f"{model}.torso", f"{model}.shield") and p is not part]
        verts, faces = [], []
        for _, other in near:
            for px, py, pz in pose_of(other.name):
                base = len(verts)
                verts += [v.co + Vector((px, -pz, py)) for v in other.data.vertices]
                faces += [[base + i for i in poly.vertices] for poly in other.data.polygons]
        tree = BVHTree.FromPolygons(verts, faces)
        px, py, pz = pose_of(obj.name)[0]
        shift = Vector((px, -pz, py))
        mesh = obj.data
        col = mesh.color_attributes.new("Col", "FLOAT_COLOR", "POINT")
        for i, v in enumerate(mesh.vertices):
            n = v.normal
            origin = v.co + shift + n * 0.004
            blocked, count = 0.0, 0
            for d in rays:
                if d.dot(n) < 0.15:
                    continue
                count += 1
                hit = tree.ray_cast(origin, d, reach)
                if hit[0] is not None:
                    blocked += 1 - hit[3] / reach
            s = 1 - min(0.45, blocked / max(1, count) * 0.8)
            r, g, b, a = part.cols[i]
            col.data[i].color = (r * s, g * s, b * s, a)
        mesh.color_attributes.active_color = col


# ---------------------------------------------------------------- Ablauf

bpy.ops.wm.read_factory_settings(use_empty=True)
OUT.mkdir(parents=True, exist_ok=True)
save_textures()

BUILDERS = [build_legion, build_manipel, build_centuria, build_skirmisher, build_phalanx, build_sacred, build_barbarian]
parts = [p for build in BUILDERS for p in build()]
objects = [(p, p.build()) for p in parts]
bake_ao(objects)

bpy.ops.export_scene.gltf(
    filepath=str(OUT / "troops.glb"), export_format="GLB", export_yup=True, export_animations=False,
    export_materials="NONE", export_vertex_color="ACTIVE",
)

for p in parts:
    print(f"{p.name}: {sum(len(f) - 2 for f in p.faces)}")
size = sum(f.stat().st_size for f in OUT.glob("troops*"))
print(f"Dateien: {size / 1024:.0f} KB -> {OUT}")
