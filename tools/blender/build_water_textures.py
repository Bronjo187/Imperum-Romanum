"""Erzeugt die kachelbaren Wasser-Texturen für den Nahzoom unter assets/textures/.

    python3 tools/blender/build_water_textures.py     (braucht nur numpy)

wasser_wellen.png / wasser_kraeusel.png: R,G = Neigung in x und z, B = Höhe.
wasser_schaum.png: Graustufen, feines Zellnetz (Schaum am Ufer, Lichtnetz auf dem Grund).
Alles ist im Frequenzraum bzw. auf dem Torus gerechnet und damit ohne Naht.
"""

import struct
import zlib
from pathlib import Path

import numpy as np

OUT = Path(__file__).resolve().parents[2] / "assets" / "textures"
SIZE = 256


def write_png(path, pixels):
    """pixels: (h, w) Graustufen oder (h, w, 3), uint8."""
    h, w = pixels.shape[:2]
    kind = 0 if pixels.ndim == 2 else 2
    # "Up"-Filter: Zeilendifferenzen packen weiche Verläufe deutlich kleiner
    rows = pixels.reshape(h, -1).astype(np.int16)
    diff = np.diff(rows, axis=0, prepend=np.zeros((1, rows.shape[1]), np.int16)).astype(np.uint8)
    raw = b"".join(b"\x02" + line.tobytes() for line in diff)
    chunk = lambda tag, data: struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data))
    path.write_bytes(
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, kind, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(raw, 9))
        + chunk(b"IEND", b"")
    )


def waves(seed, peak, spread, wind, sharp):
    """Höhenfeld aus zufälligen Phasen mit Wellen um `peak` Schwingungen je Kachel."""
    rng = np.random.default_rng(seed)
    k = np.fft.fftfreq(SIZE, 1.0 / SIZE)
    kx, kz = np.meshgrid(k, k)
    mag = np.hypot(kx, kz)
    mag[0, 0] = 1
    band = np.exp(-((np.log(mag / peak)) ** 2) / (2 * spread**2))
    along = (kx * np.cos(wind) + kz * np.sin(wind)) / mag
    amp = band / mag**1.5 * (0.35 + 0.65 * along**2)
    amp[0, 0] = 0
    spectrum = amp * np.exp(2j * np.pi * rng.random((SIZE, SIZE)))
    h = np.real(np.fft.ifft2(spectrum))
    h /= h.std()
    # Spitzere Kämme, breitere Täler
    h = h + sharp * (h**2 - 1)
    # Ganz kurze Anteile dämpfen, damit nichts flimmert
    f = np.fft.fft2(h) * np.exp(-((mag / (SIZE * 0.22)) ** 2))
    f[0, 0] = 0
    h = np.real(np.fft.ifft2(f))
    sx = np.real(np.fft.ifft2(f * 2j * np.pi * kx / SIZE))
    sz = np.real(np.fft.ifft2(f * 2j * np.pi * kz / SIZE))
    s = np.percentile(np.abs(np.concatenate([sx.ravel(), sz.ravel()])), 99.5)
    t = np.percentile(np.abs(h), 99.5)
    out = np.dstack([sx / s, sz / s, h / t])
    # Auf 6 Bit je Kanal gerundet: halb so große Datei, im Bild kein Unterschied
    return (np.clip(128 + out * 127, 0, 255).astype(np.uint8) & 0xFC) | 2


def cells(rng, count):
    """Abstand zur nächsten und zweitnächsten Zelle auf dem Torus."""
    grid = (np.arange(SIZE) + 0.5) / SIZE
    x, z = np.meshgrid(grid, grid)
    # Gezackte Ränder: Koordinaten leicht verbiegen (periodisch)
    bend = 0.18 / count
    x2 = x + bend * np.sin(2 * np.pi * (3 * z + x)) + bend * 0.5 * np.sin(2 * np.pi * 9 * z)
    z2 = z + bend * np.sin(2 * np.pi * (4 * x - z)) + bend * 0.5 * np.sin(2 * np.pi * 11 * x)
    jitter = rng.random((count, count, 2))
    first = np.full(x.shape, 9.0)
    second = np.full(x.shape, 9.0)
    for i in range(count):
        for j in range(count):
            px = (i + jitter[i, j, 0]) / count
            pz = (j + jitter[i, j, 1]) / count
            dx = (x2 - px + 0.5) % 1 - 0.5
            dz = (z2 - pz + 0.5) % 1 - 0.5
            d = np.hypot(dx, dz) * count
            second = np.minimum(second, np.maximum(first, d))
            first = np.minimum(first, d)
    return first, second


def foam():
    rng = np.random.default_rng(23)
    a1, a2 = cells(rng, 7)
    b1, b2 = cells(rng, 15)
    lace = np.exp(-(((a2 - a1) / 0.17) ** 2))
    fine = np.exp(-(((b2 - b1) / 0.2) ** 2))
    v = np.clip(lace * 0.75 + fine * 0.45, 0, 1)
    return (np.clip(v * 255, 0, 255).astype(np.uint8) & 0xF8) | 4


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    write_png(OUT / "wasser_wellen.png", waves(5, 9, 0.45, 0.4, 0.16))
    write_png(OUT / "wasser_kraeusel.png", waves(11, 19, 0.45, 2.1, 0.08))
    write_png(OUT / "wasser_schaum.png", foam())
    for p in sorted(OUT.glob("wasser_*.png")):
        print(p.name, p.stat().st_size)


main()
