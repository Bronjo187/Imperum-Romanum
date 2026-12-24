"""Baut den Test-Legionär mit Blender: assets/models/legionary.glb + zwei selbst erzeugte Texturen.

Aufruf (Blender als Python-Paket, in einer venv außerhalb des Repos):
    python3.11 -m venv ~/bpy-venv && ~/bpy-venv/bin/pip install bpy
    ~/bpy-venv/bin/python tools/blender/build_legionary.py

Alle Formen und Texturen entstehen hier im Skript (keine fremden Modelle oder Bilder).
Gerechnet wird in Figuren-Koordinaten des Spiels: x = Seite (Schildarm +x), y = oben, z = vorn,
Sohle y = 0, Hüfte y = 0.46. Die Gelenke passen zu `src/units/groundFigures.js`.

Jede Figur muss billig sein (35 Mann je Legion): ein Atlas, ein Material, rund 1900 Dreiecke.
In den Vertexfarben steckt die gebackene Verschattung (Ambient Occlusion). Der Alphakanal des
Atlas markiert die Flächen, die das Spiel in der Fraktionsfarbe einfärbt (0.25 = ganz).
"""

import math
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

OUT = Path(__file__).resolve().parents[2] / "assets" / "models"
RNG = np.random.default_rng(11)

# ---------------------------------------------------------------- Atlas

SIZE, TILE = 512, 128
TINT = 0.25  # Alphawert für „in Fraktionsfarbe einfärben“

#            Spalte, Zeile, Höhe in Kacheln, Rauheit, Metall
TILES = {
    "skin": (0, 0, 1, 0.66, 0.0),
    "face": (1, 0, 1, 0.66, 0.0),
    "bands": (2, 0, 1, 0.36, 0.55),
    "iron": (3, 0, 1, 0.32, 0.55),
    "bronze": (0, 1, 1, 0.38, 0.55),
    "leather": (1, 1, 1, 0.72, 0.0),
    "tunic": (2, 1, 1, 0.85, 0.0),
    "strips": (3, 1, 1, 0.6, 0.15),
    "shield": (0, 2, 2, 0.62, 0.05),
    "back": (1, 2, 1, 0.75, 0.0),
    "wood": (2, 2, 1, 0.75, 0.0),
    "steel": (3, 2, 1, 0.28, 0.6),
    "leg": (1, 3, 1, 0.68, 0.0),
    "foot": (2, 3, 1, 0.7, 0.0),
    "rim": (3, 3, 1, 0.42, 0.35),  # Schildrand: Lage muss zu legionBlenderModel.js passen
}


def rgb(hex_color):
    return np.array([int(hex_color[i : i + 2], 16) / 255 for i in (1, 3, 5)])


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


def flat_tile(color, h=TILE, grain=0.08):
    v = 1 + (noise(h, TILE, 8 * h // TILE, 8) - 0.5) * grain * 2 + (noise(h, TILE, 48 * h // TILE, 48) - 0.5) * grain
    return (rgb(color) * v[..., None]).copy(), np.ones((h, TILE))


def paint_tiles():
    """Jede Kachel als (Farbe, Alpha); Bildzeile 0 = oben."""
    s = TILE
    yy, xx = np.mgrid[0:s, 0:s] / (s - 1)
    out = {"skin": flat_tile("#c08259", grain=0.07), "back": flat_tile("#5c3b1e", grain=0.14)}

    # Gesicht: x = Kopfbreite, y von Scheitel bis Kinn
    face, a = flat_tile("#c4875e", grain=0.05)
    for side in (-1, 1):
        dx = xx - 0.5 - side * 0.17
        face[(np.abs(dx) < 0.12) & (np.abs(yy - 0.4 - dx**2 * 2) < 0.028)] = rgb("#3b2316")  # Braue
        face[(dx / 0.075) ** 2 + ((yy - 0.48) / 0.035) ** 2 < 1] = rgb("#e8ddcc")
        face[(dx / 0.033) ** 2 + ((yy - 0.48) / 0.035) ** 2 < 1] = rgb("#241509")
    face[(np.abs(xx - 0.5) < 0.04) & (yy > 0.5) & (yy < 0.66)] *= 1.08
    face[((xx - 0.5) / 0.09) ** 2 + ((yy - 0.675) / 0.022) ** 2 < 1] *= 0.78
    face[((xx - 0.5) / 0.13) ** 2 + ((yy - 0.755) / 0.022) ** 2 < 1] = rgb("#7e4534")
    stubble = (yy > 0.68) & (noise(s, s, 64, 64) > 0.5)
    face[stubble] *= 0.82
    out["face"] = (face, a)

    # Schienenpanzer: waagrechte, überlappende Eisenbänder mit Glanzkante und Nieten
    bands, a = flat_tile("#939ca8", grain=0.1)
    t = (yy * 7) % 1
    bands *= (1.14 - t * 0.34)[..., None]
    bands[t > 0.86] = rgb("#2c3138")
    bands[t < 0.1] = rgb("#c9d1da")
    for col in (0.09, 0.19, 0.31, 0.44, 0.56, 0.69, 0.81, 0.91):
        bands[((xx - col) / 0.016) ** 2 + ((t - 0.45) / 0.11) ** 2 < 1] = rgb("#c9953f")
    out["bands"] = (bands, a)

    iron, a = flat_tile("#8e98a5", grain=0.12)
    iron *= (1.08 - yy * 0.18)[..., None]
    out["iron"] = (iron, a)
    out["steel"] = flat_tile("#cfd6dd", grain=0.09)
    out["bronze"] = flat_tile("#bd8a3a", grain=0.2)

    leather, a = flat_tile("#6a4020", grain=0.2)
    leather[(np.abs(yy - 0.12) < 0.02) | (np.abs(yy - 0.88) < 0.02)] *= 1.35
    out["leather"] = (leather, a)

    # Tunika: heller Grauton mit Falten, wird eingefärbt
    v = 0.93 + np.sin(xx * math.tau * 9) * 0.09 + (noise(s, s, 32, 32) - 0.5) * 0.1
    v[yy > 0.9] *= 0.8
    out["tunic"] = (np.dstack([v, v, v]), np.full((s, s), TINT))

    # Lederstreifen mit Bronzebeschlägen (über der Tunika); dazwischen sieht man sie durch
    strips, a = flat_tile("#5b371b", grain=0.18)
    u = (xx * 5) % 1
    strips[(u < 0.1) | (u > 0.9)] *= 0.55
    for row in (0.18, 0.42, 0.66, 0.9):
        strips[((u - 0.5) / 0.22) ** 2 + ((yy - row) / 0.055) ** 2 < 1] = rgb("#d3a24a")
    out["strips"] = (strips, a)

    out["wood"] = flat_tile("#7a5230", grain=0.2)
    rim = 0.95 + (noise(s, s, 32, 32) - 0.5) * 0.2
    out["rim"] = (np.dstack([rim, rim, rim]), np.full((s, s), TINT))

    # Schildfläche (hochkant): eingefärbtes Feld mit goldenen Blitzbündeln und Flügeln
    h = 2 * s
    py, px = np.mgrid[0:h, 0:s].astype(float)
    px = px / (s - 1) * 2 - 1  # -1..1 quer
    py = py / (h - 1) * 2 - 1  # -1..1 längs
    v = 0.96 + (noise(h, s, 16, 8) - 0.5) * 0.12 + (noise(h, s, 96, 48) - 0.5) * 0.07
    face = np.dstack([v, v, v])
    alpha = np.full((h, s), TINT)
    gold = np.zeros((h, s), bool)

    def stroke(x0, y0, x1, y1, w0, w1):
        dx, dy = (x1 - x0) * 0.62, y1 - y0
        t = np.clip(((px - x0) * 0.62 * dx + (py - y0) * dy) / (dx * dx + dy * dy), 0, 1)
        d = np.hypot((px - x0) * 0.62 - dx * t, py - y0 - dy * t)
        gold[d < w0 + (w1 - w0) * t] = True

    for up in (1, -1):
        stroke(0, 0.24 * up, 0, 0.8 * up, 0.04, 0.008)
        stroke(0, 0.8 * up, -0.1, 0.68 * up, 0.022, 0.006)
        stroke(0, 0.8 * up, 0.1, 0.68 * up, 0.022, 0.006)
        for side in (1, -1):
            stroke(0.3 * side, 0.2 * up, 0.68 * side, 0.7 * up, 0.038, 0.006)
            stroke(0.34 * side, 0.13 * up, 0.78 * side, 0.45 * up, 0.032, 0.006)
            stroke(0.38 * side, 0.06 * up, 0.8 * side, 0.21 * up, 0.028, 0.006)
    edge = np.maximum(np.abs(px), np.abs(py))
    gold[(edge > 0.83) & (edge < 0.875)] = True
    face[gold] = rgb("#efbc3c") * v[gold][:, None]
    alpha[gold] = 1
    out["shield"] = (face, alpha)

    # Unterschenkel: oben Haut, unten die Riemen der Caliga
    leg, a = flat_tile("#bd8057", grain=0.08)
    strap = (yy > 0.62) & ((((yy - 0.62) * 17) % 1 < 0.42) | (np.abs(((xx * 4) % 1) - 0.5) < 0.09))
    leg[strap] = rgb("#4e2c14")
    out["leg"] = (leg, a)

    # Sandale: u = rundum (oben bei 0.25), v = Ferse → Spitze
    foot, a = flat_tile("#b97c54", grain=0.08)
    foot[((yy * 7) % 1 < 0.45) & (yy < 0.78)] = rgb("#4e2c14")
    foot[(xx > 0.55) & (xx < 0.95)] = rgb("#2e1a0c")  # Sohle
    out["foot"] = (foot, a)
    return out


def save_png(name, color, alpha=None):
    h, w = color.shape[:2]
    a = np.ones((h, w)) if alpha is None else alpha
    img = bpy.data.images.new(name, w, h, alpha=True)
    img.alpha_mode = "STRAIGHT"
    img.pixels = np.flipud(np.dstack([np.clip(color, 0, 1), a])).astype(np.float32).ravel()
    img.file_format = "PNG"
    img.filepath_raw = str(OUT / f"{name}.png")
    img.save()


def save_textures():
    color = np.zeros((SIZE, SIZE, 3))
    alpha = np.ones((SIZE, SIZE))
    orm = np.ones((64, 64, 3))
    for name, (tile_rgb, tile_a) in paint_tiles().items():
        col, row, tall, rough, metal = TILES[name]
        y, x, h = row * TILE, col * TILE, tall * TILE
        color[y : y + h, x : x + TILE] = tile_rgb
        alpha[y : y + h, x : x + TILE] = tile_a
        orm[row * 16 : (row + tall) * 16, col * 16 : (col + 1) * 16] = (1, rough, metal)
    save_png("legionary", color, alpha)
    save_png("legionary-orm", orm)


def uv(tile, u, v):
    """(u, v) in 0..1 innerhalb der Kachel (v von oben), mit Rand gegen Ausbluten."""
    col, row, tall, _, _ = TILES[tile]
    pad = 3
    x = col * TILE + pad + min(1, max(0, u)) * (TILE - 2 * pad)
    y = row * TILE + pad + min(1, max(0, v)) * (tall * TILE - 2 * pad)
    return (x / SIZE, 1 - y / SIZE)


# ---------------------------------------------------------------- Netz-Sammler


class Part:
    def __init__(self, name):
        self.name = name
        self.verts, self.faces, self.uvs = [], [], []

    def add(self, verts, faces, uvs):
        """uvs: je Fläche eine Liste von Atlas-Koordinaten."""
        base = len(self.verts)
        self.verts += [tuple(map(float, v)) for v in verts]
        self.faces += [[base + k for k in f] for f in faces]
        self.uvs += uvs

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


def surface(part, rows, cols, point, tile, flip=False, tex=None):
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
    part.add(verts, faces, uvs)


def loft(part, rings, sides, tile, cap_top=False, cap_bottom=False):
    """Geschlossener Mantel aus Ringen [y, halbe Breite, halbe Tiefe, x, z], von unten nach oben."""
    def point(r, c):
        y, rx, rz, x, z = rings[round(r * (len(rings) - 1))]
        a = c * math.tau
        return (x + math.cos(a) * rx, y, z + math.sin(a) * rz)

    lo, hi = rings[0][0], rings[-1][0]
    surface(part, len(rings) - 1, sides, point, tile,
            tex=lambda r, c: (c, 1 - (rings[round(r * (len(rings) - 1))][0] - lo) / (hi - lo or 1)))
    n = len(rings) - 1
    for wanted, row, order in ((cap_top, 1.0, -1), (cap_bottom, 0.0, 1)):
        if wanted:
            ring = [point(row if n else 0, k / sides) for k in range(sides)]
            face = list(range(sides))[::order]
            part.add(ring, [face], [[uv(tile, 0.5 + 0.3 * math.cos(k / sides * math.tau), 0.5 + 0.3 * math.sin(k / sides * math.tau)) for k in face]])


def tube(part, points, radii, sides, tile, caps=(True, True), vrange=(0, 1)):
    """Verjüngter Stab entlang der Stützpunkte."""
    path = [np.array(p, float) for p in points]
    n = len(path)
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
        rings.append([path[i] + (side * math.cos(k / sides * math.tau) + up * math.sin(k / sides * math.tau)) * radii[i]
                      for k in range(sides + 1)])
    t = lambda r: lengths[round(r * (n - 1))] / lengths[-1]
    surface(part, n - 1, sides, lambda r, c: rings[round(r * (n - 1))][round(c * sides)], tile,
            flip=True, tex=lambda r, c: (c, vrange[0] + (vrange[1] - vrange[0]) * t(r)))
    for wanted, i, order in ((caps[0], 0, 1), (caps[1], n - 1, -1)):
        if wanted:
            face = list(range(sides))[::order]
            v = vrange[0] if i == 0 else vrange[1]
            part.add(rings[i][:sides], [face], [[uv(tile, 0.3 + 0.03 * k, v) for k in face]])


def box(part, center, size, tile):
    cx, cy, cz = center
    hx, hy, hz = (s / 2 for s in size)
    v = [(cx + sx * hx, cy + sy * hy, cz + sz * hz) for sx in (-1, 1) for sy in (-1, 1) for sz in (-1, 1)]
    faces = [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]]
    square = [(0.2, 0.2), (0.8, 0.2), (0.8, 0.8), (0.2, 0.8)]
    part.add(v, faces, [[uv(tile, *q) for q in square] for _ in faces])


# ---------------------------------------------------------------- Beine


def build_thigh():
    """Ursprung Hüfte; reicht bis zum Knie (y -0.215, z 0.012)."""
    p = Part("Thigh")
    loft(p, [(-0.222, 0.030, 0.032, 0, 0.012), (-0.19, 0.034, 0.036, 0, 0.012),
             (-0.10, 0.048, 0.050, 0, 0.006), (0.02, 0.052, 0.054, 0, 0)], 8, "skin", cap_bottom=True)
    return p


def build_shin():
    """Erst in Hüft-Koordinaten gebaut, dann auf den Ursprung Knie verschoben."""
    p = Part("Shin")
    loft(p, [(-0.432, 0.022, 0.024, 0, 0), (-0.39, 0.024, 0.026, 0, 0), (-0.31, 0.040, 0.043, 0, -0.008),
             (-0.255, 0.036, 0.040, 0, 0), (-0.213, 0.033, 0.036, 0, 0.012), (-0.195, 0.022, 0.025, 0, 0.012)],
         8, "leg", cap_top=True)
    p.verts = [(x, y + 0.215, z - 0.012) for x, y, z in p.verts]
    return p


def build_foot():
    """Ursprung Knöchel (Hüft-Koordinaten y -0.425); Sohle 0.039 darunter."""
    p = Part("Foot")
    # (z, Mitte y, halbe Breite, halbe Höhe) von der Ferse zur Spitze
    stations = [(-0.038, -0.447, 0.020, 0.017), (-0.012, -0.437, 0.031, 0.027), (0.03, -0.444, 0.033, 0.020),
                (0.075, -0.450, 0.037, 0.014), (0.102, -0.453, 0.024, 0.009)]
    sides, n = 8, len(stations) - 1

    def point(r, c):
        z, y, w, h = stations[round(r * n)]
        a = c * math.tau
        return (math.cos(a) * w, y + max(-h * 0.75, math.sin(a) * h), z)

    surface(p, n, sides, point, "foot", flip=True, tex=lambda r, c: (c, r))
    for row, order in ((0, 1), (1, -1)):
        face = list(range(sides))[::order]
        p.add([point(row, k / sides) for k in range(sides)], [face], [[uv("foot", 0.1 + 0.02 * k, 0.1) for k in face]])
    p.verts = [(x, y + 0.425, z) for x, y, z in p.verts]
    return p


# ---------------------------------------------------------------- Rumpf und Kopf

HEAD_Y = 0.853


def build_torso():
    p = Part("Torso")
    # Waffenrock bis über das Knie, darüber die Lederstreifen
    loft(p, [(0.345, 0.134, 0.092, 0, 0), (0.42, 0.124, 0.087, 0, 0), (0.502, 0.096, 0.072, 0, 0)], 12, "tunic")
    for x in (-0.036, -0.012, 0.012, 0.036):
        surface(p, 2, 1, lambda t, c: (x * (1.15 - 0.15 * t) + (c - 0.5) * 0.021, 0.37 + 0.135 * t, 0.100 - 0.022 * t),
                "strips", flip=True, tex=lambda r, c, x=x: ((x + 0.048) / 0.12 + c * 0.2, 1 - r))
    # Schienenpanzer: überlappende Bänder (jedes unten etwas weiter), Brust und Schultern
    rings = []
    for i, (y, rx, rz) in enumerate([(0.505, 0.093, 0.071), (0.545, 0.096, 0.073), (0.585, 0.103, 0.077),
                                     (0.625, 0.112, 0.083)]):
        rings += [(y, rx + 0.007, rz + 0.006, 0, 0), (y + 0.04, rx, rz, 0, 0)]
    rings += [(0.685, 0.126, 0.089, 0, 0), (0.73, 0.122, 0.078, 0, 0), (0.758, 0.082, 0.058, 0, 0),
              (0.77, 0.036, 0.036, 0, 0)]
    loft(p, rings, 12, "bands")
    # Gürtel
    loft(p, [(0.492, 0.103, 0.080, 0, 0), (0.518, 0.102, 0.079, 0, 0)], 12, "leather")
    # Schulterschienen: je drei Bögen von der Brust über die Schulter zum Rücken
    for side in (-1, 1):
        for k in range(3):
            x0 = 0.048 + k * 0.038
            rise, depth = 0.775 - k * k * 0.006 - k * 0.008, 0.098 - k * 0.008

            def plate(r, c, x0=x0, rise=rise, depth=depth, side=side):
                a = -0.15 + c * (math.pi + 0.3)
                swell = 1.06 - r * 0.06
                return (side * (x0 + r * 0.046), 0.702 + math.sin(a) * (rise - 0.702) * swell - r * 0.008,
                        math.cos(a) * depth * swell)

            surface(p, 1, 6, plate, "iron", flip=side < 0, tex=lambda r, c: (c, r))
    # Tunika-Ärmel
    for side in (-1, 1):
        tube(p, [(side * 0.112, 0.725, 0), (side * 0.146, 0.665, 0)], [0.042, 0.034], 8, "tunic", caps=(False, True))
    # Schwert an der rechten Seite
    tube(p, [(-0.118, 0.50, 0.02), (-0.142, 0.31, -0.035)], [0.018, 0.012], 5, "leather")
    tube(p, [(-0.116, 0.515, 0.023), (-0.110, 0.565, 0.033)], [0.009, 0.012], 5, "bronze")

    # Hals und Kopf
    loft(p, [(0.762, 0.030, 0.030, 0, 0.002), (0.81, 0.029, 0.029, 0, 0.006)], 8, "skin")
    head = [(0.792, 0.022, 0.024, 0, 0.018), (0.808, 0.040, 0.042, 0, 0.012), (0.832, 0.050, 0.053, 0, 0.008),
            (0.857, 0.053, 0.057, 0, 0.006), (0.882, 0.052, 0.056, 0, 0.004), (0.906, 0.040, 0.044, 0, 0.002),
            (0.916, 0.015, 0.017, 0, 0)]
    start = len(p.faces)
    loft(p, head, 12, "skin")
    # Vorderseite bekommt das Gesicht (von vorn aufprojiziert)
    for f in range(start, len(p.faces)):
        pts = [p.verts[k] for k in p.faces[f]]
        if sum(q[2] for q in pts) / len(pts) > 0.03:
            p.uvs[f] = [uv("face", 0.5 + q[0] / 0.108, (0.915 - q[1]) / 0.125) for q in pts]
    box(p, (0, 0.845, 0.066), (0.014, 0.026, 0.014), "skin")

    # Helm: runde Kalotte, Stirnbügel, Wangenklappen, breiter Nackenschirm, Knauf
    dome = [(0.875, 0.063, 0.067, 0, -0.002), (0.899, 0.062, 0.066, 0, -0.002), (0.920, 0.052, 0.056, 0, -0.002),
            (0.936, 0.033, 0.036, 0, -0.002), (0.944, 0.006, 0.006, 0, -0.002)]
    loft(p, dome, 12, "iron")
    loft(p, [(0.868, 0.069, 0.073, 0, -0.002), (0.882, 0.065, 0.069, 0, -0.002)], 12, "bronze")
    surface(p, 1, 6, lambda r, c: (math.sin((c - 0.5) * 2.0) * (0.066 + r * 0.02), 0.884 - r * 0.008,
                                   math.cos((c - 0.5) * 2.0) * (0.070 + r * 0.022)), "bronze", flip=True)

    def guard(r, c):
        a = math.pi + (c - 0.5) * 2.8
        reach = 0.064 + r * 0.046 * math.cos((c - 0.5) * 2.2)
        return (math.sin(a) * reach, 0.874 - 0.062 * r, math.cos(a) * reach * 1.05)

    surface(p, 2, 8, guard, "iron")
    for side in (-1, 1):
        surface(p, 3, 2, lambda r, c: (side * (0.062 - 0.012 * (1 - r) ** 2),
                                       0.795 + r * 0.078,
                                       0.012 + (c - 0.5) * 0.05 * (0.45 + 0.55 * math.sin(math.pi * (0.2 + r * 0.6))) + 0.012 * (1 - r)),
                "iron", flip=side > 0)
    box(p, (0, 0.952, -0.002), (0.018, 0.022, 0.018), "bronze")
    return p


# ---------------------------------------------------------------- Scutum


def build_shield():
    p = Part("Shield")
    a, b, radius = 0.172, 0.285, 0.2
    turn = 0.2
    cos_t, sin_t = math.cos(turn), math.sin(turn)

    def place(u, y, lift):
        t = u / radius
        x, z = math.sin(t) * (radius + lift), math.cos(t) * (radius + lift) - radius
        return (0.15 + x * cos_t + z * sin_t, 0.49 + y, 0.205 - x * sin_t + z * cos_t)

    def rounded(s, t):
        if not s and not t:
            return (0, 0)
        k = max(abs(s), abs(t)) / (abs(s) ** 7 + abs(t) ** 7) ** (1 / 7)
        return (s * k * a, t * k * b)

    def face(lift):
        return lambda r, c: place(*rounded(c * 2 - 1, r * 2 - 1), lift)

    rows, cols = 6, 8
    surface(p, rows, cols, face(0.008), "shield", flip=True, tex=lambda r, c: (c, 1 - r))
    surface(p, rows, cols, face(-0.008), "back", tex=lambda r, c: (c, 1 - r))
    # Rand: Band um die Kante, leicht nach außen gezogen
    loop = [(-1 + 2 * k / cols, -1) for k in range(cols)] + [(1, -1 + 2 * k / rows) for k in range(rows)]
    loop += [(1 - 2 * k / cols, 1) for k in range(cols)] + [(-1, 1 - 2 * k / rows) for k in range(rows)]
    loop.append(loop[0])
    n = len(loop) - 1
    profile = [(0.955, 0.012), (1.035, 0.014), (1.035, -0.012), (0.965, -0.01)]

    def rim(r, c):
        s, t = loop[round(c * n)]
        grow, lift = profile[round(r * 3)]
        u, y = rounded(s, t)
        return place(u * grow, y * (1 + (grow - 1) * 0.6), lift)

    surface(p, 3, n, rim, "rim", tex=lambda r, c: (c, r))
    # Schildbuckel: Grundplatte und gewölbte Halbkugel
    surface(p, 1, 2, lambda r, c: place((c - 0.5) * 0.11, (r - 0.5) * 0.12, 0.014), "bronze", flip=True)
    rings = [(0.052, 0.014), (0.043, 0.032), (0.025, 0.047), (0.002, 0.053)]

    def boss(r, c):
        rr, lift = rings[round(r * 3)]
        ang = c * math.tau
        return place(math.cos(ang) * rr, math.sin(ang) * rr, lift)

    surface(p, 3, 10, boss, "steel", flip=True)
    # Schildarm hinter dem Scutum (gehört hierher: der Adlerträger hat eigene Arme)
    tube(p, [(0.14, 0.69, 0), (0.178, 0.565, 0.02), (0.168, 0.54, 0.06), (0.15, 0.51, 0.16)],
         [0.030, 0.024, 0.023, 0.018], 6, "skin")
    return p


# ---------------------------------------------------------------- Rechter Arm mit Pilum (Ursprung Schulter)


def build_arm(name, ready):
    p = Part(name)
    elbow, hand = ((-0.075, -0.125, -0.07), (-0.082, -0.07, 0.07)) if ready else ((-0.06, -0.155, -0.015), (-0.066, -0.12, 0.09))
    shoulder = (-0.016, -0.035, 0)
    mid = lambda a, b, t: tuple(a[i] + (b[i] - a[i]) * t for i in range(3))
    tube(p, [shoulder, mid(shoulder, elbow, 0.5), elbow, mid(elbow, hand, 0.3), hand],
         [0.033, 0.030, 0.022, 0.025, 0.015], 8, "skin")
    box(p, hand, (0.036, 0.04, 0.042), "skin")
    x, y, z = hand
    start, end = ((x, y - 0.24, z - 0.38), (x + 0.01, y + 0.44, z + 0.64)) if ready else ((x, y - 0.58, z), (x - 0.005, y + 0.72, z - 0.02))
    at = lambda t: mid(start, end, t)
    tube(p, [start, at(0.6)], [0.013, 0.013], 5, "wood")
    tube(p, [at(0.56), at(0.585), at(0.615)], [0.016, 0.028, 0.012], 6, "iron")
    tube(p, [at(0.615), at(0.92)], [0.008, 0.007], 4, "iron", caps=(False, False))
    tube(p, [at(0.91), at(0.945), end], [0.006, 0.02, 0.001], 4, "steel", caps=(False, False))
    return p


# ---------------------------------------------------------------- Verschattung backen

#: Lage jedes Teils in der zusammengesetzten Figur (nur für die Verschattung)
POSE = {
    "Thigh": [(-0.062, 0.46, 0), (0.062, 0.46, 0)],
    "Shin": [(-0.062, 0.245, 0.012), (0.062, 0.245, 0.012)],
    "Foot": [(-0.062, 0.035, 0), (0.062, 0.035, 0)],
    "Torso": [(0, 0, 0)],
    "Shield": [(0, 0, 0)],
    "ArmHold": [(-0.13, 0.72, 0)],
    "ArmReady": [(-0.13, 0.72, 0)],
}


def bake_ao(objects):
    """Je Eckpunkt Strahlen in die Halbkugel; Treffer in der Nähe verdunkeln."""
    verts, faces = [], []
    for obj in objects:
        if obj.name == "ArmReady":
            continue
        for px, py, pz in POSE[obj.name]:
            base = len(verts)
            verts += [v.co + Vector((px, -pz, py)) for v in obj.data.vertices]
            faces += [[base + i for i in poly.vertices] for poly in obj.data.polygons]
    tree = BVHTree.FromPolygons(verts, faces)
    rays = []
    for i in range(48):  # gleichmäßig verteilte Richtungen
        z = 1 - 2 * (i + 0.5) / 48
        a = i * 2.399963
        rays.append(Vector((math.cos(a) * math.sqrt(1 - z * z), math.sin(a) * math.sqrt(1 - z * z), z)))
    reach = 0.09
    for obj in objects:
        px, py, pz = POSE[obj.name][0]
        shift = Vector((px, -pz, py))
        mesh = obj.data
        shade = []
        for v in mesh.vertices:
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
            shade.append(1 - min(0.55, blocked / max(1, count) * 0.9))
        col = mesh.color_attributes.new("Col", "FLOAT_COLOR", "POINT")
        for i, s in enumerate(shade):
            col.data[i].color = (s, s, s, 1)
        mesh.color_attributes.active_color = col


# ---------------------------------------------------------------- Ablauf

bpy.ops.wm.read_factory_settings(use_empty=True)
OUT.mkdir(parents=True, exist_ok=True)
save_textures()

parts = [build_thigh(), build_shin(), build_foot(), build_torso(), build_shield(),
         build_arm("ArmHold", False), build_arm("ArmReady", True)]
objects = [p.build() for p in parts]
bake_ao(objects)

bpy.ops.export_scene.gltf(
    filepath=str(OUT / "legionary.glb"), export_format="GLB", export_yup=True, export_animations=False,
    export_materials="NONE", export_vertex_color="ACTIVE",
)

tris = {p.name: sum(len(f) - 2 for f in p.faces) for p in parts}
man = 2 * (tris["Thigh"] + tris["Shin"] + tris["Foot"]) + tris["Torso"] + tris["Shield"] + tris["ArmHold"]
size = sum(f.stat().st_size for f in OUT.glob("legionary*"))
print(f"Dreiecke je Teil: {tris}\nDreiecke je Mann: {man}\nDateien: {size / 1024:.0f} KB -> {OUT}")
