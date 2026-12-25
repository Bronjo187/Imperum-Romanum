#!/usr/bin/env python3
"""Einmaliges Werkzeug (nicht Teil des Spiels): backt Höhen und Gewässer in zwei kleine JS-Dateien.

Aufruf:  python3 -I scripts/bake-geodata.py <leerer-arbeitsordner>

Quellen:
- Höhen: AWS Terrain Tiles (Mapzen/Tilezen "terrarium"), https://registry.opendata.aws/terrain-tiles/
  Daten u. a. SRTM (NASA), GMTED2010 (USGS), ETOPO1 (NOAA); EU-DEM (Copernicus). Namensnennung siehe
  https://github.com/tilezen/joerd/blob/master/docs/attribution.md
- Flüsse und Seen: Natural Earth 1:10m (gemeinfrei), https://www.naturalearthdata.com/
  Fehlende Nebenflüsse sind unten von Hand mit groben Wegpunkten ergänzt.
"""
import base64, io, json, math, os, sys, urllib.request
import numpy as np
from PIL import Image

WORK = sys.argv[1]
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'src', 'map')
STEP = 0.25                      # Welt-Einheiten je Höhenpunkt (ca. 2,5 km)
W, H = 120, 130                  # Kartenausmaß, wie MAP_BOUNDS
ZOOM = 7
UNIT_M = 16                      # Meter je Höhenstufe
TILES = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'
NE = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/{}.geojson'


def fetch(url, name):
    path = os.path.join(WORK, name)
    if not os.path.exists(path):
        urllib.request.urlretrieve(url, path)
    return path


def bake_heights():
    n = 2 ** ZOOM
    cache = {}

    def tile(tx, ty):
        if (tx, ty) not in cache:
            im = np.asarray(Image.open(fetch(TILES.format(z=ZOOM, x=tx, y=ty), f't_{tx}_{ty}.png')).convert('RGB'), float)
            cache[tx, ty] = im[..., 0] * 256 + im[..., 1] + im[..., 2] / 256 - 32768
        return cache[tx, ty]

    cols, rows = int(W / STEP), int(H / STEP)
    out = np.zeros((rows, cols), np.uint8)
    sub = 4                      # je Höhenpunkt 4x4 Proben mitteln
    for j in range(rows):
        for i in range(cols):
            total = 0.0
            for b in range(sub):
                for a in range(sub):
                    x = -W / 2 + (i + (a + 0.5) / sub) * STEP
                    z = -H / 2 + (j + (b + 0.5) / sub) * STEP
                    lon = x / 108 * 12.6 + 12.6              # Umkehrung von geoToWorld
                    lat = 41.7 - z / 116 * 11.4
                    px = (lon + 180) / 360 * n * 256
                    r = math.radians(lat)
                    py = (1 - math.asinh(math.tan(r)) / math.pi) / 2 * n * 256
                    total += max(0.0, tile(int(px // 256), int(py // 256))[int(py % 256), int(px % 256)])
            out[j, i] = min(255, round(total / sub / sub / UNIT_M))
    data = base64.b64encode(out.tobytes()).decode()
    with open(os.path.join(ROOT, 'reliefData.js'), 'w') as f:
        f.write('// Erzeugt von scripts/bake-geodata.py – nicht von Hand ändern.\n'
                '// Höhen: AWS Terrain Tiles (Mapzen/Tilezen; SRTM, GMTED2010, ETOPO1, EU-DEM/Copernicus),\n'
                '// Namensnennung: https://github.com/tilezen/joerd/blob/master/docs/attribution.md\n'
                f'export const RELIEF_STEP = {STEP};\nexport const RELIEF_COLS = {cols};\n'
                f'export const RELIEF_ROWS = {rows};\nexport const RELIEF_UNIT_M = {UNIT_M};\n'
                f"export const RELIEF_BASE64 = '{data}';\n")


def simplify(pts, eps):
    """Douglas-Peucker in Grad."""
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


def load(name):
    with open(fetch(NE.format(name), name + '.json')) as f:
        return json.load(f)['features']


def lines_of(features, name, box):
    out = []
    for ft in features:
        g = ft['geometry']
        if not g or ft['properties'].get('name') != name:
            continue
        for line in (g['coordinates'] if g['type'] == 'MultiLineString' else [g['coordinates']]):
            if any(box[0] <= p[0] <= box[1] and box[2] <= p[1] <= box[3] for p in line):
                out.append([tuple(p[:2]) for p in line])
    return out


def chain(lines):
    """Teilstücke zu einem Lauf verbinden (nächstes Ende zuerst)."""
    lines = [l for l in lines if len(l) > 1]
    path = max(lines, key=len)
    lines.remove(path)
    while lines:
        best = None
        for k, l in enumerate(lines):
            for at_end in (True, False):
                for rev in (False, True):
                    s = l[::-1] if rev else l
                    d = math.dist(path[-1], s[0]) if at_end else math.dist(s[-1], path[0])
                    if best is None or d < best[0]:
                        best = (d, k, at_end, s)
        d, k, at_end, s = best
        lines.pop(k)
        if d > 0.12:
            continue
        path = path + s if at_end else s + path
    return path


# Name, Quelle (Natural-Earth-Name) oder Wegpunkte, Mündung nach [lon, lat], Breite Quelle/Mündung, Hauptfluss
BOX = (6, 17, 36.5, 47.5)
RIVERS = [
    # id, parent, width0, width1, source
    ('po', None, 0.22, 0.86, 'Po'),
    ('adige', None, 0.20, 0.50, 'Adige'),
    ('arno', None, 0.20, 0.50, 'Arno'),
    ('tiber', None, 0.20, 0.62, 'Tevere'),
    ('volturno', None, 0.20, 0.44, 'Volturno'),
    ('ofanto', None, 0.18, 0.40, 'Ofanto'),
    ('piave', None, 0.18, 0.40, 'Piave'),
    ('reno', None, 0.16, 0.36, 'Reno'),
    ('dora-baltea', 'po', 0.18, 0.34, 'Dora Baltea'),
    ('tanaro', 'po', 0.18, 0.38, 'Tanaro'),
    ('ticino', 'po', 0.22, 0.42, 'Ticino'),
    ('adda', 'po', 0.22, 0.44, 'Adda'),
    ('oglio', 'po', 0.18, 0.36, 'Oglio'),
    ('mincio', 'po', 0.22, 0.36, 'Mincio'),
    ('dora-riparia', 'po', 0.14, 0.28, [(6.9, 44.88), (7.15, 44.89), (7.38, 44.93), (7.55, 44.99), (7.72, 45.07)]),
    ('sesia', 'po', 0.14, 0.28, [(7.95, 45.85), (8.2, 45.78), (8.35, 45.55), (8.43, 45.33), (8.5, 45.06)]),
    ('trebbia', 'po', 0.13, 0.26, [(9.2, 44.5), (9.35, 44.68), (9.45, 44.85), (9.6, 44.95), (9.66, 45.07)]),
    ('taro', 'po', 0.13, 0.26, [(9.5, 44.45), (9.75, 44.5), (10.0, 44.62), (10.15, 44.8), (10.24, 45.0)]),
    ('secchia', 'po', 0.13, 0.26, [(10.35, 44.3), (10.55, 44.42), (10.73, 44.57), (10.9, 44.75), (11.0, 45.05)]),
    ('panaro', 'po', 0.13, 0.26, [(10.75, 44.2), (10.95, 44.4), (11.02, 44.55), (11.2, 44.75), (11.32, 44.9)]),
    ('brenta', None, 0.15, 0.30, [(11.25, 46.02), (11.6, 46.02), (11.72, 45.85), (11.75, 45.65), (11.9, 45.45), (12.1, 45.3), (12.35, 45.2)]),
    ('tagliamento', None, 0.15, 0.32, [(12.6, 46.42), (12.95, 46.38), (13.05, 46.22), (12.93, 46.05), (12.96, 45.85), (13.08, 45.65)]),
    ('isonzo', None, 0.15, 0.30, [(13.72, 46.4), (13.58, 46.25), (13.73, 46.1), (13.62, 45.95), (13.5, 45.85), (13.55, 45.72)]),
    ('nera', 'tiber', 0.13, 0.28, [(13.1, 42.93), (12.98, 42.76), (12.85, 42.62), (12.68, 42.56), (12.52, 42.5), (12.42, 42.43)]),
    ('aniene', 'tiber', 0.13, 0.26, [(13.25, 41.92), (13.02, 41.97), (12.8, 42.07), (12.62, 42.18), (12.42, 42.19)]),
    ('chiana', 'tiber', 0.12, 0.22, [(11.92, 43.35), (11.95, 43.08), (12.02, 42.85), (12.2, 42.72)]),
    ('ombrone', None, 0.14, 0.30, [(11.55, 43.35), (11.45, 43.15), (11.35, 42.98), (11.2, 42.85), (11.02, 42.68)]),
    ('metauro', None, 0.12, 0.24, [(12.25, 43.65), (12.55, 43.68), (12.8, 43.74), (13.05, 43.83)]),
    ('tronto', None, 0.12, 0.24, [(13.25, 42.62), (13.4, 42.75), (13.6, 42.85), (13.92, 42.9)]),
    ('pescara', None, 0.12, 0.28, [(13.35, 42.42), (13.6, 42.25), (13.82, 42.15), (14.0, 42.35), (14.23, 42.47)]),
    ('sangro', None, 0.12, 0.26, [(13.8, 41.78), (14.1, 41.85), (14.35, 42.05), (14.52, 42.23)]),
    ('biferno', None, 0.12, 0.24, [(14.55, 41.55), (14.72, 41.68), (14.9, 41.85), (15.03, 41.98)]),
    ('sele', None, 0.13, 0.28, [(15.25, 40.73), (15.22, 40.6), (15.05, 40.52), (14.94, 40.48)]),
    ('basento', None, 0.12, 0.24, [(15.8, 40.62), (16.15, 40.55), (16.5, 40.47), (16.82, 40.33)]),
    ('crati', None, 0.12, 0.26, [(16.3, 39.25), (16.25, 39.45), (16.3, 39.6), (16.53, 39.72)]),
    ('simeto', None, 0.13, 0.26, 'Simeto'),
    ('tirso', None, 0.13, 0.28, [(9.3, 40.35), (9.0, 40.2), (8.85, 40.05), (8.55, 39.9)]),
    ('flumendosa', None, 0.12, 0.24, [(9.3, 40.0), (9.35, 39.75), (9.45, 39.55), (9.65, 39.42)]),
    ('golo', None, 0.11, 0.22, [(8.95, 42.33), (9.15, 42.42), (9.35, 42.5), (9.52, 42.53)]),
    ('tavignano', None, 0.11, 0.22, [(9.0, 42.27), (9.18, 42.22), (9.35, 42.15), (9.53, 42.1)]),
]
LAKES = [('garda', 10.7, 45.65), ('como', 9.26, 46.0), ('maggiore', 8.65, 45.95), ('iseo', 10.05, 45.75),
         ('lugano', 9.0, 45.98), ('trasimeno', 12.1, 43.13), ('bolsena', 11.93, 42.6), ('bracciano', 12.23, 42.12)]


def bake_water():
    rivers = load('ne_10m_rivers_lake_centerlines') + load('ne_10m_rivers_europe')
    mouths = {'po': (12.5, 44.95), 'adige': (12.32, 45.15), 'arno': (10.28, 43.68), 'tiber': (12.23, 41.74),
              'volturno': (13.93, 41.02), 'ofanto': (16.2, 41.36), 'piave': (12.74, 45.54), 'reno': (12.29, 44.6),
              'simeto': (15.09, 37.41), 'dora-baltea': (8.04, 45.18), 'tanaro': (8.77, 45.02), 'ticino': (9.22, 45.14),
              'adda': (9.8, 45.13), 'oglio': (10.67, 45.05), 'mincio': (10.98, 45.07)}
    out = []
    for rid, parent, w0, w1, src in RIVERS:
        if isinstance(src, str):
            path = chain(lines_of(rivers, src, BOX))
            m = mouths[rid]
            if math.dist(path[0], m) < math.dist(path[-1], m):
                path = path[::-1]        # Quelle zuerst
            path = simplify(path, 0.025)
        else:
            path = src
        out.append({'id': rid, 'parent': parent, 'w': [w0, w1], 'pts': [[round(x, 3), round(y, 3)] for x, y in path]})

    lakes = load('ne_10m_lakes') + load('ne_10m_lakes_europe')
    shapes = []
    for lid, lon, lat in LAKES:
        best = None
        for ft in lakes:
            g = ft['geometry']
            if not g:
                continue
            for poly in (g['coordinates'] if g['type'] == 'MultiPolygon' else [g['coordinates']]):
                ring = poly[0]
                cx = (min(p[0] for p in ring) + max(p[0] for p in ring)) / 2
                cy = (min(p[1] for p in ring) + max(p[1] for p in ring)) / 2
                d = math.hypot(cx - lon, cy - lat)
                if d < 0.25 and (best is None or d < best[0]):
                    best = (d, ring)
        if best:
            ring = best[1]
            mid = len(ring) // 2
            ring = simplify(ring[:mid + 1], 0.008)[:-1] + simplify(ring[mid:], 0.008)[:-1]
            shapes.append({'id': lid, 'pts': [[round(p[0], 3), round(p[1], 3)] for p in ring]})
        else:
            print('See fehlt:', lid)

    def js(v):
        return json.dumps(v, separators=(',', ':'))

    with open(os.path.join(ROOT, 'waterData.js'), 'w') as f:
        f.write('// Erzeugt von scripts/bake-geodata.py – nicht von Hand ändern.\n'
                '// Flüsse und Seen: Natural Earth 1:10m (gemeinfrei); kleine Nebenflüsse von Hand ergänzt.\n'
                '// Punkte als [lon, lat], Flüsse von der Quelle zur Mündung. Nur Darstellung.\n'
                'export const RIVER_COURSES = [\n' + ''.join(f'  {js(r)},\n' for r in out) + '];\n'
                'export const LAKES = [\n' + ''.join(f'  {js(s)},\n' for s in shapes) + '];\n')
    for r in out:
        print(r['id'], len(r['pts']), r['pts'][0], r['pts'][-1])
    print([(s['id'], len(s['pts'])) for s in shapes])


bake_heights()
bake_water()
