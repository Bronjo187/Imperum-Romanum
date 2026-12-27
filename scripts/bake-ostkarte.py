#!/usr/bin/env python3
"""Einmaliges Werkzeug (nicht Teil des Spiels): backt Küste, Höhen und Flüsse der erweiterten Karte
(Balkan, Kleinasien, Levante, Ägypten, Libyen) nach src/map/frontierData.js.

Aufruf:  python3 -I scripts/bake-ostkarte.py <arbeitsordner>

Quellen wie in bake-geodata.py: Natural Earth (gemeinfrei) und AWS Terrain Tiles
(Namensnennung: https://github.com/tilezen/joerd/blob/master/docs/attribution.md).
"""
import base64, json, math, os, sys, urllib.request
import numpy as np
from PIL import Image, ImageDraw

WORK = sys.argv[1]
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'src', 'map', 'frontierData.js')
X0, Z0, COLS, ROWS = -60, -65, 270, 180   # wie MAP_BOUNDS
CORE_COLS, CORE_ROWS = 120, 130           # bisherige Karte
STEP = 0.5                                # Welt-Einheiten je Höhenpunkt
UNIT_M = 16
ZOOM = 6
SS = 8                                    # Unterteilung je Feld für die Küste
NE = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/{}.geojson'
TILES = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'


def fetch(url, name):
    path = os.path.join(WORK, name)
    if not os.path.exists(path):
        urllib.request.urlretrieve(url, path)
    return path


def world(lon, lat):
    return (lon - 12.6) / 12.6 * 108, (41.7 - lat) / 11.4 * 116


def load(name):
    with open(fetch(NE.format(name), name + '.json')) as f:
        return json.load(f)['features']


def edt_1d(f):
    """Quadrierter Abstand (Felzenszwalb) entlang der letzten Achse, spaltenweise vektorisiert über Fenster."""
    n = f.shape[-1]
    best = f.copy()
    for d in range(1, REACH + 1):
        best[..., d:] = np.minimum(best[..., d:], f[..., :n - d] + d * d)
        best[..., :n - d] = np.minimum(best[..., :n - d], f[..., d:] + d * d)
    return best


REACH = 15 * SS


def distance(mask):
    """Abstand jedes Punktes zum nächsten gesetzten Punkt (bis REACH)."""
    big = float(REACH * REACH * 2)
    f = np.where(mask, 0.0, big)
    return np.sqrt(np.minimum(edt_1d(edt_1d(f).T).T, REACH * REACH))


def bake_coast():
    pad = 16                              # über den Rand hinaus, damit dort keine falsche Küste entsteht
    w, h = (COLS + 2 * pad) * SS, (ROWS + 2 * pad) * SS
    im = Image.new('1', (w, h))
    draw = ImageDraw.Draw(im)
    px = lambda p: tuple(((a - o + pad) * SS) for a, o in zip(world(p[0], p[1]), (X0, Z0)))
    for ft in load('ne_50m_land'):
        g = ft['geometry']
        for poly in (g['coordinates'] if g['type'] == 'MultiPolygon' else [g['coordinates']]):
            ring = [p for p in poly[0]]
            if max(p[0] for p in ring) < 3 or min(p[0] for p in ring) > 40 or max(p[1] for p in ring) < 27:
                continue
            draw.polygon([px(p) for p in ring], fill=1)
            for hole in poly[1:]:
                draw.polygon([px(p) for p in hole], fill=0)
    # Meerengen und Golfe breiter als in echt, damit Schiffe auf dem groben Raster durchkommen
    straits = [
        [(25.9, 40.0), (26.25, 40.07), (26.45, 40.22), (26.8, 40.48), (27.4, 40.65)],     # Dardanellen
        [(28.95, 40.85), (29.05, 41.05), (29.13, 41.35), (29.2, 41.6)],                  # Bosporus
        [(21.0, 38.25), (21.7, 38.3), (22.3, 38.27), (22.9, 38.1)],                      # Golf von Korinth
    ]
    for line in straits:
        pts = [px(p) for p in line]
        r = 1.15 * SS
        draw.line(pts, fill=0, width=int(2 * r))
        for x, y in pts:
            draw.ellipse([x - r, y - r, x + r, y + r], fill=0)
    land = np.asarray(im)
    sd = np.where(land, distance(~land), -distance(land)) / SS
    s = pad * SS + SS // 2
    cells = sd[s:s + ROWS * SS:SS, s:s + COLS * SS:SS].copy()
    # Im bisherigen Kartenteil zählt nur das Land östlich der Adria; Italien und Karthago bleiben, wie sie sind
    for r in range(CORE_ROWS):
        for c in range(CORE_COLS):
            lon = (X0 + c + 0.5) / 108 * 12.6 + 12.6
            lat = 41.7 - (Z0 + r + 0.5) / 116 * 11.4
            east = lon >= 13.4 + (45.0 - lat) * (19.0 - 13.4) / 5.0 and (lat >= 39.6 or lon >= 19.3) and lat < 47.2
            hinterland = lat >= 47.2 or lon < 6.6 and lat > 43.2   # nördlich und westlich der Alpen
            if not (east or hinterland):
                cells[r, c] = -15
    # Einzelne Felder ohne Nachbarn wären nur Bildrauschen
    land = cells >= 0
    for r in range(1, ROWS - 1):
        for c in range(1, COLS - 1):
            if land[r, c] and not (land[r - 1, c] or land[r + 1, c] or land[r, c - 1] or land[r, c + 1]):
                cells[r, c] = -0.5
    return np.clip(np.round(cells * 8) + 128, 0, 255).astype(np.uint8)


def bake_heights():
    n = 2 ** ZOOM
    cache = {}

    def tile(tx, ty):
        if (tx, ty) not in cache:
            im = np.asarray(Image.open(fetch(TILES.format(z=ZOOM, x=tx, y=ty), f'e{ZOOM}_{tx}_{ty}.png')).convert('RGB'), float)
            cache[tx, ty] = im[..., 0] * 256 + im[..., 1] + im[..., 2] / 256 - 32768
        return cache[tx, ty]

    cols, rows, sub = int(COLS / STEP), int(ROWS / STEP), 3
    xs = X0 + (np.arange(cols * sub) + 0.5) / sub * STEP
    zs = Z0 + (np.arange(rows * sub) + 0.5) / sub * STEP
    px = ((xs / 108 * 12.6 + 12.6 + 180) / 360 * n * 256).astype(int)
    lat = np.radians(41.7 - zs / 116 * 11.4)
    py = ((1 - np.arcsinh(np.tan(lat)) / math.pi) / 2 * n * 256).astype(int)
    fine = np.zeros((rows * sub, cols * sub))
    for ty in np.unique(py // 256):
        for tx in np.unique(px // 256):
            jj, ii = np.where(py // 256 == ty)[0], np.where(px // 256 == tx)[0]
            fine[np.ix_(jj, ii)] = tile(int(tx), int(ty))[np.ix_(py[jj] % 256, px[ii] % 256)]
    fine = np.maximum(0, fine).reshape(rows, sub, cols, sub).mean((1, 3))
    return cols, rows, np.minimum(255, np.round(fine / UNIT_M)).astype(np.uint8)


def simplify(pts, eps):
    if len(pts) < 3:
        return pts
    (ax, ay), (bx, by) = pts[0], pts[-1]
    best, at = -1.0, 0
    for i in range(1, len(pts) - 1):
        px, py = pts[i]
        vx, vy = bx - ax, by - ay
        t = max(0, min(1, ((px - ax) * vx + (py - ay) * vy) / (vx * vx + vy * vy or 1)))
        d = math.hypot(px - ax - vx * t, py - ay - vy * t)
        if d > best:
            best, at = d, i
    if best <= eps:
        return [pts[0], pts[-1]]
    return simplify(pts[:at + 1], eps)[:-1] + simplify(pts[at:], eps)


# Wegpunkte von Hand [lon, lat], Quelle zuerst; Breite an Quelle und Mündung. Beginnt ein Fluss jenseits
# des Kartenrands, kommt er dort in voller Breite herein. FORKS: Mündungsarm -> Fluss, von dem er abzweigt
RIVERS = [
    ('danube', None, 0.6, 0.95, [(16.9, 48.3), (17.35, 47.95), (18.0, 47.76), (18.75, 47.82), (19.05, 47.5), (18.95, 46.9), (18.85, 46.2), (18.95, 45.6),
                                 (19.4, 45.2), (20.45, 44.83), (21.35, 44.8), (22.4, 44.65), (22.7, 44.2), (23.3, 43.85),
                                 (24.9, 43.72), (26.0, 43.88), (27.2, 44.15), (28.0, 44.45), (28.0, 45.25), (28.8, 45.25), (29.7, 45.17)]),
    ('drava', 'danube', 0.12, 0.36, [(15.3, 46.6), (15.65, 46.55), (16.35, 46.3), (16.9, 46.2), (17.45, 45.94), (18.1, 45.76),
                                     (18.65, 45.6), (18.95, 45.55)]),
    ('tisza', 'danube', 0.26, 0.42, [(21.6, 48.25), (21.3, 48.0), (20.7, 47.65), (20.35, 47.2), (20.15, 46.75), (20.15, 46.25),
                                     (20.05, 45.75), (20.25, 45.3), (20.3, 44.9)]),
    ('sava', 'danube', 0.12, 0.44, [(14.65, 46.05), (15.4, 45.95), (16.0, 45.78), (16.4, 45.47), (16.95, 45.25), (18.0, 45.13),
                                    (18.75, 44.98), (19.5, 44.97), (19.85, 44.7), (20.45, 44.82)]),
    ('nile', None, 0.9, 0.75, [(31.25, 30.2), (31.2, 30.45), (31.12, 30.68), (30.85, 30.85), (30.6, 31.05), (30.38, 31.46)]),
    ('nile-damietta', None, 0.6, 0.7, [(31.16, 30.6), (31.28, 30.82), (31.42, 31.05), (31.75, 31.35), (31.85, 31.53)]),
    ('halys', None, 0.14, 0.4, [(35.9, 39.3), (35.0, 38.8), (34.2, 38.95), (33.5, 39.5), (33.65, 40.2), (34.4, 40.6),
                                (34.7, 41.0), (35.4, 41.2), (35.95, 41.73)]),
    ('sangarius', None, 0.12, 0.34, [(31.2, 39.2), (31.9, 39.5), (31.9, 40.0), (30.6, 40.05), (30.4, 40.6), (30.65, 41.12)]),
    ('hebrus', None, 0.12, 0.36, [(24.0, 42.2), (24.75, 42.15), (25.6, 42.05), (26.35, 41.75), (26.55, 41.3), (26.05, 40.73)]),
    ('axius', None, 0.12, 0.34, [(21.3, 42.0), (21.8, 41.7), (22.3, 41.3), (22.55, 41.0), (22.7, 40.52)]),
]
FORKS = {'nile-damietta': 'nile'}

coast = bake_coast()
cols, rows, heights = bake_heights()
b64 = lambda a: base64.b64encode(a.tobytes()).decode()
with open(OUT, 'w') as f:
    f.write('// Erzeugt von scripts/bake-ostkarte.py – nicht von Hand ändern.\n'
            '// Küste: Natural Earth 1:50m (gemeinfrei). Höhen: AWS Terrain Tiles (Mapzen/Tilezen),\n'
            '// Namensnennung: https://github.com/tilezen/joerd/blob/master/docs/attribution.md\n'
            '/** Küstenabstand je Feld: (Wert - 128) / 8, positiv an Land. */\n'
            f"export const FRONTIER_COAST_BASE64 = '{b64(coast)}';\n"
            f'export const FRONTIER_STEP = {STEP};\nexport const FRONTIER_COLS = {cols};\nexport const FRONTIER_ROWS = {rows};\n'
            f'export const FRONTIER_UNIT_M = {UNIT_M};\n'
            f"export const FRONTIER_RELIEF_BASE64 = '{b64(heights)}';\n"
            '/** Flüsse als [lon, lat] von der Quelle zur Mündung. Nur Darstellung. */\n'
            'export const FRONTIER_RIVERS = [\n'
            + ''.join(f'  {json.dumps(dict(id=i, parent=p, fork=FORKS.get(i), w=[a, b], pts=pts), separators=(",", ":"))},\n' for i, p, a, b, pts in RIVERS)
            + '];\n')
rgb = np.zeros((ROWS, COLS, 3), np.uint8)
rgb[coast >= 128] = (90, 130, 60)
rgb[coast < 128] = (40, 90, 140)
Image.fromarray(rgb).resize((COLS * 5, ROWS * 5), 0).save(os.path.join(WORK, 'kontrolle.png'))
print(os.path.getsize(OUT), int(heights.max()) * UNIT_M)
