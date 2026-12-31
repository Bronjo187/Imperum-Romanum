#!/usr/bin/env python3
"""Einmaliges Werkzeug (nicht Teil des Spiels): backt Küste, Höhen und Flüsse der erweiterten Karte
(Spanien, Gallien, Maghreb, Balkan, Kleinasien, Levante, Ägypten, Libyen) nach src/map/frontierData.js.

Aufruf:  python3 -I scripts/bake-ostkarte.py <arbeitsordner>

Quellen wie in bake-geodata.py: Natural Earth (gemeinfrei) und AWS Terrain Tiles
(Namensnennung: https://github.com/tilezen/joerd/blob/master/docs/attribution.md).
"""
import base64, json, math, os, sys, urllib.request
import numpy as np
from PIL import Image, ImageDraw

WORK = sys.argv[1]
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'src', 'map', 'frontierData.js')
X0, Z0, COLS, ROWS = -196, -185, 406, 320   # wie MAP_BOUNDS
CORE_COL_0, CORE_COLS, CORE_ROW_0, CORE_ROWS = 136, 120, 120, 130   # Kernraum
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
            if max(p[0] for p in ring) < -11 or min(p[0] for p in ring) > 40 or max(p[1] for p in ring) < 27:
                continue
            draw.polygon([px(p) for p in ring], fill=1)
            for hole in poly[1:]:
                draw.polygon([px(p) for p in hole], fill=0)
    # Meerengen und Golfe breiter als in echt, damit Schiffe auf dem groben Raster durchkommen
    straits = [
        [(-6.2, 35.93), (-5.6, 35.96), (-5.0, 36.02)],                                   # Gibraltar
        [(25.9, 40.0), (26.25, 40.07), (26.45, 40.22), (26.8, 40.48), (27.4, 40.65)],     # Dardanellen
        [(28.95, 40.85), (29.05, 41.05), (29.13, 41.35), (29.2, 41.6)],                  # Bosporus
        [(21.0, 38.25), (21.7, 38.3), (22.3, 38.27), (22.9, 38.1)],                      # Golf von Korinth
        [(12.85, 55.2), (12.75, 55.55), (12.65, 55.95), (12.45, 56.3)],                  # Öresund
        [(11.0, 54.5), (11.05, 55.25), (10.85, 55.75), (11.1, 56.25)],                   # Großer Belt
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
    # Im Kernraum zählt nur das Land östlich der Adria und westlich der Alpen; Italien und Karthago bleiben, wie sie sind
    for r in range(CORE_ROW_0, CORE_ROW_0 + CORE_ROWS):
        for c in range(CORE_COL_0, CORE_COL_0 + CORE_COLS):
            lon = (X0 + c + 0.5) / 108 * 12.6 + 12.6
            lat = 41.7 - (Z0 + r + 0.5) / 116 * 11.4
            east = lon >= 13.4 + (45.0 - lat) * (19.0 - 13.4) / 5.0 and (lat >= 39.6 or lon >= 19.3) and lat < 47.2
            hinterland = lat >= 47.2 or lon < 6.6 and lat > 42.9   # nördlich und westlich der Alpen
            if not (east or hinterland):
                cells[r, c] = -15
    # Die gezeichnete Küste von Numidien liegt etwas nördlich der echten: im Westen allmählich angleichen
    source = cells.copy()
    for c in range(CORE_COL_0 - 24, CORE_COL_0):
        t = (c - CORE_COL_0 + 24) / 24
        shift = 2.6 * t * t * (3 - 2 * t)
        for r in range(CORE_ROW_0 + 100, 296):
            at = r + shift * max(0, 1 - max(0, r - CORE_ROW_0 - 125) / 20)
            cells[r, c] = source[int(at), c] * (1 - at % 1) + source[int(at) + 1, c] * (at % 1)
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
    ('danube', None, 0.2, 0.95, [(8.55, 47.95), (9.2, 48.08), (10.0, 48.42), (10.9, 48.72), (12.1, 49.0), (13.45, 48.55), (14.3, 48.28), (15.6, 48.38), (16.4, 48.22), (16.9, 48.15), (17.35, 47.95), (18.0, 47.76), (18.75, 47.82), (19.05, 47.5), (18.95, 46.9), (18.85, 46.2), (18.95, 45.6),
                                 (19.4, 45.2), (20.45, 44.83), (21.35, 44.8), (22.4, 44.65), (22.7, 44.2), (23.3, 43.85),
                                 (24.9, 43.72), (26.0, 43.88), (27.2, 44.15), (28.0, 44.45), (28.0, 45.25), (28.8, 45.25), (29.7, 45.17)]),
    ('drava', 'danube', 0.12, 0.36, [(15.3, 46.6), (15.65, 46.55), (16.35, 46.3), (16.9, 46.2), (17.45, 45.94), (18.1, 45.76),
                                     (18.65, 45.6), (18.95, 45.55)]),
    ('tisza', 'danube', 0.26, 0.42, [(21.6, 48.25), (21.3, 48.0), (20.7, 47.65), (20.35, 47.2), (20.15, 46.75), (20.15, 46.25),
                                     (20.05, 45.75), (20.25, 45.3), (20.3, 44.9)]),
    ('sava', 'danube', 0.12, 0.44, [(14.65, 46.05), (15.4, 45.95), (16.0, 45.78), (16.4, 45.47), (16.95, 45.25), (18.0, 45.13),
                                    (18.75, 44.98), (19.5, 44.97), (19.85, 44.7), (20.45, 44.82)]),
    ('nile', None, 0.95, 0.6, [(30.75, 28.1), (30.85, 28.7), (31.1, 29.2), (31.22, 29.75), (31.24, 30.05), (31.12, 30.35), (30.85, 30.65), (30.7, 31.0), (30.38, 31.46)]),
    ('nile-damietta', None, 0.55, 0.55, [(31.2, 30.15), (31.25, 30.6), (31.38, 30.95), (31.6, 31.2), (31.85, 31.53)]),
    ('nile-pelusiac', None, 0.3, 0.4, [(31.25, 30.15), (31.5, 30.45), (31.9, 30.72), (32.25, 30.98), (32.5, 31.1)]),
    ('nile-sebennytic', None, 0.25, 0.35, [(31.2, 30.5), (31.05, 30.85), (31.0, 31.15), (31.08, 31.6)]),
    ('nile-canopic', None, 0.3, 0.4, [(30.95, 30.55), (30.6, 30.8), (30.25, 31.05), (30.08, 31.3)]),
    ('bahr-yussef', 'nile', 0.14, 0.2, [(30.75, 29.33), (30.95, 29.25), (31.02, 29.15)]),
    # Gallien
    ('rhone', None, 0.3, 0.75, [(6.05, 46.15), (5.85, 45.95), (5.68, 45.68), (5.35, 45.78), (4.95, 45.8), (4.83, 45.45), (4.85, 44.95), (4.72, 44.5),
                                (4.8, 44.0), (4.62, 43.68), (4.78, 43.33)]),
    ('saone', 'rhone', 0.14, 0.4, [(6.05, 47.9), (5.6, 47.4), (5.1, 46.95), (4.87, 46.6), (4.85, 46.15), (4.92, 45.8)]),
    ('isere', 'rhone', 0.12, 0.3, [(6.05, 45.45), (5.75, 45.22), (5.5, 45.22), (5.2, 45.05), (4.86, 44.97)]),
    ('durance', 'rhone', 0.12, 0.32, [(6.05, 44.5), (5.95, 44.2), (5.78, 43.8), (5.3, 43.72), (4.79, 43.95)]),
    ('loire', None, 0.12, 0.75, [(4.15, 44.85), (3.95, 45.15), (4.22, 45.55), (4.05, 46.05), (3.95, 46.5), (3.2, 46.95), (2.88, 47.4), (2.5, 47.75), (1.9, 47.87),
                                 (1.3, 47.58), (0.7, 47.4), (0.1, 47.23), (-0.6, 47.38), (-1.5, 47.22), (-2.2, 47.27)]),
    ('allier', 'loire', 0.12, 0.32, [(3.85, 44.7), (3.45, 45.2), (3.3, 45.7), (3.4, 46.2), (3.2, 46.6), (3.1, 47.02)]),
    ('garonne', None, 0.12, 0.75, [(0.7, 42.95), (0.75, 43.12), (1.2, 43.3), (1.42, 43.62), (1.25, 43.92), (0.9, 44.12), (0.5, 44.25), (0.0, 44.55), (-0.5, 44.85),
                                   (-0.7, 45.15), (-1.08, 45.55)]),
    ('tarn', 'garonne', 0.12, 0.28, [(3.3, 44.35), (2.7, 44.12), (2.15, 43.92), (1.5, 44.05), (0.98, 44.1)]),
    ('dordogne', 'garonne', 0.12, 0.36, [(2.75, 45.5), (2.3, 45.15), (1.55, 44.87), (0.8, 44.85), (0.2, 44.87), (-0.3, 45.02), (-0.67, 45.1)]),
    # Nordgallien und Germanien
    ('seine', None, 0.12, 0.6, [(4.72, 47.5), (4.45, 47.9), (4.05, 48.3), (3.5, 48.4), (2.95, 48.4), (2.35, 48.85), (1.75, 49.0), (1.1, 49.4), (0.55, 49.45), (0.05, 49.45)]),
    ('marne', 'seine', 0.12, 0.3, [(5.33, 47.9), (4.95, 48.65), (4.35, 48.95), (3.4, 49.05), (2.45, 48.82)]),
    ('rhine', None, 0.3, 0.8, [(9.0, 47.68), (8.2, 47.6), (7.6, 47.57), (7.75, 48.5), (8.35, 49.3), (8.27, 49.98), (7.6, 50.36), (6.95, 50.95), (6.75, 51.45),
                               (6.1, 51.87), (5.0, 51.9), (4.05, 51.98)]),
    ('main', 'rhine', 0.12, 0.34, [(11.4, 50.1), (10.9, 49.9), (10.2, 50.0), (9.9, 49.8), (9.15, 49.95), (8.3, 50.0)]),
    ('mosel', 'rhine', 0.12, 0.32, [(6.55, 48.2), (6.15, 49.1), (6.65, 49.75), (7.15, 49.95), (7.6, 50.36)]),
    ('maas', None, 0.12, 0.4, [(5.5, 48.3), (5.38, 49.15), (4.75, 49.75), (4.87, 50.46), (5.6, 50.65), (5.95, 51.4), (5.3, 51.73), (4.2, 51.7)]),
    ('weser', None, 0.12, 0.5, [(10.1, 50.6), (9.65, 51.4), (9.4, 52.1), (9.0, 52.55), (8.8, 53.08), (8.5, 53.55)]),
    ('elbe', None, 0.14, 0.7, [(15.55, 50.75), (15.8, 50.2), (15.1, 50.05), (14.45, 50.35), (13.75, 51.05), (12.65, 51.85), (11.65, 52.13), (11.5, 52.9),
                               (10.55, 53.37), (9.95, 53.55), (8.75, 53.9)]),
    ('oder', None, 0.12, 0.6, [(17.65, 49.6), (18.2, 50.1), (17.95, 50.65), (17.05, 51.1), (15.85, 51.75), (15.1, 52.05), (14.6, 52.35), (14.15, 52.85),
                               (14.55, 53.4), (14.3, 53.85)]),
    ('vistula', None, 0.14, 0.75, [(18.9, 49.6), (19.95, 50.05), (21.0, 50.35), (21.85, 50.7), (21.95, 51.4), (21.0, 52.25), (20.0, 52.45), (18.6, 53.0),
                                   (18.75, 53.5), (18.8, 54.1), (18.95, 54.35)]),
    ('bug', 'vistula', 0.12, 0.34, [(24.0, 49.95), (23.95, 50.8), (23.6, 51.6), (23.65, 52.1), (22.55, 52.45), (21.1, 52.45), (20.7, 52.45)]),
    ('neman', None, 0.12, 0.55, [(26.8, 53.55), (25.3, 53.55), (23.85, 53.7), (23.95, 54.9), (22.9, 55.08), (21.9, 55.08), (21.3, 55.3)]),
    ('daugava', None, 0.14, 0.55, [(32.0, 56.5), (30.6, 55.5), (28.8, 55.5), (26.5, 55.9), (25.3, 56.55), (24.1, 57.05)]),
    # Schwarzmeerzuflüsse
    ('dnieper', None, 0.3, 0.9, [(32.5, 55.0), (31.0, 54.5), (30.35, 53.9), (30.1, 52.6), (30.55, 51.5), (30.55, 50.45), (32.05, 49.45), (33.4, 49.05),
                                 (35.05, 48.45), (35.1, 47.85), (33.4, 46.75), (32.3, 46.55)]),
    ('dniester', None, 0.12, 0.45, [(23.0, 49.2), (24.6, 49.0), (26.5, 48.55), (28.0, 48.3), (29.0, 47.6), (29.6, 46.85), (30.4, 46.3)]),
    # Britannien und Irland
    ('thames', None, 0.12, 0.55, [(-2.0, 51.69), (-1.25, 51.73), (-0.75, 51.55), (-0.1, 51.5), (0.45, 51.47), (0.9, 51.5)]),
    ('severn', None, 0.12, 0.5, [(-3.75, 52.48), (-3.15, 52.65), (-2.75, 52.7), (-2.2, 52.2), (-2.25, 51.85), (-2.7, 51.55)]),
    ('trent', None, 0.12, 0.34, [(-2.15, 53.0), (-1.7, 52.75), (-1.15, 52.93), (-0.8, 53.1), (-0.7, 53.68), (-0.25, 53.65), (0.2, 53.55)]),
    ('shannon', None, 0.12, 0.45, [(-7.95, 54.2), (-8.05, 53.7), (-7.95, 53.35), (-8.45, 52.7), (-9.6, 52.6)]),
    # Spanien und Portugal
    ('ebro', None, 0.12, 0.6, [(-4.0, 42.98), (-3.4, 42.72), (-2.5, 42.45), (-1.75, 42.1), (-0.9, 41.65), (-0.15, 41.3), (0.35, 41.35), (0.55, 41.05), (0.55, 40.8),
                               (0.9, 40.7)]),
    ('segre', 'ebro', 0.12, 0.28, [(1.75, 42.33), (1.25, 42.1), (0.9, 41.85), (0.62, 41.6), (0.36, 41.34)]),
    ('duero', None, 0.12, 0.6, [(-2.85, 41.98), (-2.35, 41.75), (-2.6, 41.5), (-3.3, 41.6), (-4.1, 41.63), (-4.8, 41.5), (-5.75, 41.5), (-6.35, 41.4), (-6.85, 41.05),
                                (-7.6, 41.15), (-8.2, 41.05), (-8.72, 41.13)]),
    ('pisuerga', 'duero', 0.12, 0.28, [(-4.45, 42.85), (-4.3, 42.3), (-4.55, 41.8), (-4.85, 41.5)]),
    ('esla', 'duero', 0.12, 0.28, [(-5.15, 42.85), (-5.5, 42.35), (-5.7, 41.9), (-5.98, 41.47)]),
    ('tajo', None, 0.12, 0.7, [(-1.95, 40.45), (-2.4, 40.65), (-2.95, 40.35), (-3.45, 40.05), (-4.0, 39.86), (-4.8, 39.85), (-5.6, 39.78), (-6.6, 39.7), (-7.5, 39.6),
                               (-8.3, 39.45), (-8.75, 39.1), (-9.0, 38.8), (-9.3, 38.65)]),
    ('jarama', 'tajo', 0.12, 0.24, [(-3.4, 41.0), (-3.55, 40.65), (-3.45, 40.3), (-3.6, 40.0)]),
    ('guadiana', None, 0.12, 0.5, [(-2.95, 38.98), (-3.8, 39.1), (-4.7, 39.12), (-5.6, 39.0), (-6.35, 38.9), (-7.0, 38.85), (-7.35, 38.35), (-7.6, 37.8), (-7.45, 37.45),
                                   (-7.4, 37.12)]),
    ('guadalquivir', None, 0.12, 0.6, [(-2.95, 37.9), (-3.45, 38.05), (-4.0, 37.98), (-4.75, 37.88), (-5.4, 37.65), (-5.95, 37.4), (-6.1, 37.08), (-6.42, 36.76)]),
    ('genil', 'guadalquivir', 0.12, 0.24, [(-3.35, 37.12), (-4.0, 37.18), (-4.65, 37.35), (-5.1, 37.55), (-5.4, 37.65)]),
    ('jucar', None, 0.12, 0.34, [(-1.85, 40.2), (-2.15, 39.8), (-2.05, 39.3), (-1.5, 39.15), (-0.9, 39.15), (-0.2, 39.14)]),
    ('segura', None, 0.12, 0.3, [(-2.6, 38.2), (-1.75, 38.3), (-1.15, 38.02), (-0.6, 38.12)]),
    ('mino', None, 0.12, 0.4, [(-7.45, 43.2), (-7.75, 42.65), (-8.2, 42.18), (-8.92, 41.86)]),
    # Maghreb
    ('sebou', None, 0.12, 0.4, [(-4.55, 33.85), (-5.1, 34.15), (-6.0, 34.35), (-6.7, 34.27)]),
    ('moulouya', None, 0.12, 0.36, [(-4.6, 32.75), (-3.7, 33.4), (-3.0, 34.2), (-2.3, 35.13)]),
    ('chelif', None, 0.12, 0.34, [(2.85, 35.75), (2.6, 36.1), (1.7, 36.2), (0.6, 36.0), (0.08, 36.03)]),
    # Osten
    ('halys', None, 0.14, 0.4, [(35.9, 39.3), (35.0, 38.8), (34.2, 38.95), (33.5, 39.5), (33.65, 40.2), (34.4, 40.6),
                                (34.7, 41.0), (35.4, 41.2), (35.95, 41.73)]),
    ('sangarius', None, 0.12, 0.34, [(31.2, 39.2), (31.9, 39.5), (31.9, 40.0), (30.6, 40.05), (30.4, 40.6), (30.65, 41.12)]),
    ('hebrus', None, 0.12, 0.36, [(24.0, 42.2), (24.75, 42.15), (25.6, 42.05), (26.35, 41.75), (26.55, 41.3), (26.05, 40.73)]),
    ('peneios', None, 0.1, 0.3, [(21.3, 39.8), (21.75, 39.55), (22.15, 39.58), (22.42, 39.72), (22.72, 39.92)]),
    ('achelous', None, 0.1, 0.36, [(21.25, 39.6), (21.45, 39.15), (21.42, 38.75), (21.2, 38.45), (21.05, 38.3)]),
    ('alpheios', None, 0.08, 0.26, [(22.25, 37.5), (22.0, 37.55), (21.75, 37.6), (21.5, 37.62), (21.35, 37.62)]),
    ('eurotas', None, 0.08, 0.24, [(22.25, 37.38), (22.4, 37.18), (22.5, 36.98), (22.68, 36.8)]),
    ('axius', None, 0.12, 0.34, [(21.3, 42.0), (21.8, 41.7), (22.3, 41.3), (22.55, 41.0), (22.7, 40.52)]),
]
FORKS = {'nile-damietta': 'nile', 'nile-pelusiac': 'nile', 'nile-sebennytic': 'nile-damietta', 'nile-canopic': 'nile'}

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
