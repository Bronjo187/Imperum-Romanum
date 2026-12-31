#!/usr/bin/env python3
"""Einmaliges Werkzeug (nicht Teil des Spiels): schreibt echte Höhen für jedes Kartenfeld nach
assets/karte/hoehenkarte.json (Meter über dem Meer, Meeresboden negativ).

Aufruf:  python3 -I scripts/bake-hoehenkarte.py <arbeitsordner>      (braucht numpy, Pillow, scipy, node)

Quelle: AWS Terrain Tiles, Zoom 8 (rund 0,5 km je Bildpunkt)
(Namensnennung: https://github.com/tilezen/joerd/blob/master/docs/attribution.md).
"""
import json, math, os, subprocess, sys, urllib.request
from concurrent.futures import ThreadPoolExecutor
import numpy as np
from PIL import Image
from scipy import ndimage

WORK = sys.argv[1]
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
OUT = os.path.join(ROOT, 'assets', 'karte', 'hoehenkarte.json')
X0, Z0, COLS, ROWS = -196, -185, 406, 320   # wie MAP_BOUNDS
ZOOM = 8
SS = 24                                   # Messpunkte je Feldkante
TILES = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'
# Startpunkte der Meere: Atlantik, Alborán, Balearen, Tyrrhenis, Adria, Ägäis, Marmara, Schwarzes Meer, Levante
SEAS = [(-10, 40), (-3, 36), (2.5, 41), (12, 40), (15, 43), (25, 38.5), (28, 40.8), (33, 43), (32, 33),
        (3, 56), (19, 56), (-9, 55.8)]


def tile(key):
    x, y = key
    path = os.path.join(WORK, f'h{ZOOM}_{x}_{y}.png')
    if not os.path.exists(path):
        urllib.request.urlretrieve(TILES.format(z=ZOOM, x=x, y=y), path)
    im = np.asarray(Image.open(path).convert('RGB'), np.float32)
    return key, im[..., 0] * 256 + im[..., 1] + im[..., 2] / 256 - 32768


def game_land():
    """Land/Wasser, wie es das Spiel zeigt (1 = Land)."""
    code = ("import('./src/map/mapGrid.js').then(async ({ MapGrid }) => {"
            "const { TERRAIN_ID: T } = await import('./src/map/terrainTypes.js'); const g = new MapGrid();"
            "console.log(Array.from(g.terrain, (t) => (t === T.DEEP_SEA || t === T.COASTAL_SEA ? '0' : '1')).join('')); })")
    text = subprocess.run(['node', '-e', code], cwd=ROOT, check=True, capture_output=True, text=True).stdout.strip()
    return np.array(list(text)).reshape(ROWS, COLS) == '1'


xs = X0 + (np.arange(COLS * SS) + 0.5) / SS
zs = Z0 + (np.arange(ROWS * SS) + 0.5) / SS
lons = xs / 108 * 12.6 + 12.6
lats = 41.7 - zs / 116 * 11.4
size = 2 ** ZOOM * 256
px = ((lons + 180) / 360 * size).astype(int)
py = ((1 - np.arcsinh(np.tan(np.radians(lats))) / math.pi) / 2 * size).astype(int)

fine = np.empty((ROWS * SS, COLS * SS), np.float32)
keys = [(int(x), int(y)) for y in np.unique(py // 256) for x in np.unique(px // 256)]
with ThreadPoolExecutor(16) as pool:
    for (tx, ty), data in pool.map(tile, keys):
        jj, ii = np.where(py // 256 == ty)[0], np.where(px // 256 == tx)[0]
        fine[np.ix_(jj, ii)] = data[np.ix_(py[jj] % 256, px[ii] % 256)]

# Die Quelle enthält einzelne Fehlpunkte (z. B. 6411 m auf Kreta): Wer den ganzen Ring zwei Punkte weiter
# um mehr als 500 m über- oder unterragt, wird samt Nachbarn durch das Mittel der Umgebung ersetzt.
ring = np.ones((5, 5), bool)
ring[1:4, 1:4] = False
spike = (fine - ndimage.maximum_filter(fine, footprint=ring) > 500) | (ndimage.minimum_filter(fine, footprint=ring) - fine > 500)
bad = ndimage.binary_dilation(spike, np.ones((3, 3)))
fine = np.where(bad, ndimage.median_filter(fine, 7), fine)
print('Fehlpunkte ersetzt:', ndimage.label(spike)[1])

# Meer = Tiefes, das mit einem der Meere zusammenhängt. Senken wie Totes Meer und Qattara bleiben Land.
labels, _ = ndimage.label(fine <= 0)
seeds = {int(labels[np.abs(lats - la).argmin(), np.abs(lons - lo).argmin()]) for lo, la in SEAS} - {0}
sea = np.isin(labels, list(seeds))

land = game_land()
blocks = lambda a: a.reshape(ROWS, SS, COLS, SS).swapaxes(1, 2).reshape(ROWS, COLS, SS * SS)
h, wet = blocks(fine), blocks(sea)
use = np.where(land[..., None], ~wet, wet)      # Landfelder mitteln nur Land, Meerfelder nur Meer
count = use.sum(-1)
mean = np.where(count > 0, (h * use).sum(-1) / np.maximum(count, 1), np.where(land, 1, -1))
peak = np.where(count > 0, np.where(use, h, -np.inf).max(-1), mean)
mean, peak = np.rint(mean).astype(int), np.rint(peak).astype(int)

head = {
    'beschreibung': 'Echte Höhen je Kartenfeld in Metern über dem Meer (Meeresboden negativ).',
    'quelle': 'AWS Terrain Tiles (Tilezen Joerd), Zoom 8',
    'lizenz': 'Namensnennung: https://github.com/tilezen/joerd/blob/master/docs/attribution.md',
    'einheit': 'm',
    'spalten': COLS, 'zeilen': ROWS,
    'ursprung': {'x': X0, 'z': Z0}, 'feldgroesse': 1,
    'ausdehnung': {'west': round(X0 / 108 * 12.6 + 12.6, 4), 'ost': round((X0 + COLS) / 108 * 12.6 + 12.6, 4),
                   'nord': round(41.7 - Z0 / 116 * 11.4, 4), 'sued': round(41.7 - (Z0 + ROWS) / 116 * 11.4, 4)},
    'aufbau': 'hoehe[zeile][spalte] und gipfel[zeile][spalte], Zeile 0 = Norden, Spalte 0 = Westen, wie MapGrid. '
              'hoehe = Mittel des Feldes, gipfel = höchster Punkt. Landfelder werten nur Land, Meerfelder nur Meer; '
              'negative Landfelder sind echte Senken.',
    'bereich': {'min': int(mean.min()), 'max': int(mean.max()), 'gipfelMax': int(peak.max())},
}
os.makedirs(os.path.dirname(OUT), exist_ok=True)
rows = lambda a: '[\n' + ',\n'.join(json.dumps(r.tolist(), separators=(',', ':')) for r in a) + '\n]'
with open(OUT, 'w', encoding='utf-8') as f:
    f.write(json.dumps(head, ensure_ascii=False, indent=1)[:-2] + ',\n "hoehe": ' + rows(mean) + ',\n "gipfel": ' + rows(peak) + '\n}\n')
print(head['ausdehnung'], head['bereich'], 'Landfelder ohne echtes Land:', int((land & (count == 0)).sum()),
      'Meerfelder ohne echtes Meer:', int((~land & (count == 0)).sum()), 'Senkenfelder:', int((land & (mean < 0)).sum()))
