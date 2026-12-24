"""Erzeugt das kachelbare Felsbild der Hänge (assets/textures/fels.png).

    python3 -m venv /tmp/bv && /tmp/bv/bin/pip install bpy numpy      (außerhalb des Repos)
    /tmp/bv/bin/python tools/blender/build_ground_textures.py

Kantige Felsplatten werden auf eine Kachel gestreut, an den Rändern wiederholt (nahtlos) und in
Blender senkrecht von oben gerendert: einmal die Helligkeit, einmal die Höhe.
R = Helligkeit (0.5 = neutral), G/B = Neigung in x und z. Flacher Boden bekommt bewusst kein Bild.
"""

import math
import random
import struct
import tempfile
import zlib
from pathlib import Path

import bpy
import numpy as np

OUT = Path(__file__).resolve().parents[2] / "assets" / "textures" / "fels.png"
SIZE = 512
TOP = 0.2  # größte Höhe in Kachelbreiten


def periodic_noise(size, peak, spread, seed):
    """Nahtloses Rauschen 0..1 mit Wellen um `peak` Schwingungen je Kachel."""
    rng = np.random.default_rng(seed)
    k = np.fft.fftfreq(size, 1.0 / size)
    kx, ky = np.meshgrid(k, k)
    mag = np.hypot(kx, ky)
    mag[0, 0] = 1e-6
    amp = np.exp(-((np.log(mag / peak)) ** 2) / (2 * spread**2)) / mag**0.5
    amp[0, 0] = 0
    h = np.real(np.fft.ifft2(amp * np.exp(2j * np.pi * rng.random((size, size)))))
    return np.clip(0.5 + h / h.std() * 0.22, 0, 1)


def blur(a, sigma):
    """Gauß auf dem Torus."""
    k = np.fft.fftfreq(a.shape[0])
    kx, ky = np.meshgrid(k, k)
    f = np.exp(-2 * (np.pi * sigma) ** 2 * (kx**2 + ky**2))
    return np.real(np.fft.ifft2(np.fft.fft2(a) * f))


class Tile:
    """Sammelt Dreiecke mit Helligkeit je Ecke, an den Kachelrändern wiederholt."""

    def __init__(self):
        self.verts, self.faces, self.shade = [], [], []

    def add(self, points, faces, shade):
        xs = [p[0] for p in points]
        ys = [p[1] for p in points]
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                if max(xs) + dx < 0 or min(xs) + dx > 1 or max(ys) + dy < 0 or min(ys) + dy > 1:
                    continue
                base = len(self.verts)
                self.verts += [(p[0] + dx, p[1] + dy, p[2]) for p in points]
                self.shade += shade
                self.faces += [[base + i for i in f] for f in faces]

    def ground(self, relief, peak, seed, shade=0.45):
        n = 96
        h = periodic_noise(n, peak, 0.6, seed)
        s = periodic_noise(n, peak * 2, 0.7, seed + 1)
        base = len(self.verts)
        for j in range(n + 1):
            for i in range(n + 1):
                self.verts.append((i / n, j / n, float(h[j % n, i % n]) * relief))
                self.shade.append(shade + (float(s[j % n, i % n]) - 0.5) * 0.2)
        for j in range(n):
            for i in range(n):
                a = base + j * (n + 1) + i
                self.faces.append([a, a + 1, a + n + 2, a + n + 1])

    def stone(self, rnd, x, y, rx, ry, height, shade, sides=9, z=0.0, tilt=0.0):
        """Kantiger Brocken: unregelmäßiger Umriss, leicht schräge Deckfläche."""
        turn = rnd.random() * math.tau
        ca, sa = math.cos(turn), math.sin(turn)
        ring = []
        for i in range(sides):
            a = i / sides * math.tau + rnd.uniform(-0.25, 0.25)
            k = rnd.uniform(0.7, 1.15)
            u, v = math.cos(a) * rx * k, math.sin(a) * ry * k
            ring.append((u * ca - v * sa, u * sa + v * ca))
        sx, sy = rnd.uniform(-tilt, tilt), rnd.uniform(-tilt, tilt)
        level = lambda u, v, s: z + height * s + u * sx + v * sy
        low = [(x + u, y + v, z) for u, v in ring]
        mid = [(x + u * 0.86, y + v * 0.86, level(u, v, 0.75)) for u, v in ring]
        top = [(x + u * 0.55, y + v * 0.55, level(u, v, 1.0)) for u, v in ring]
        faces = []
        for i in range(sides):
            j = (i + 1) % sides
            faces.append([i, j, sides + j, sides + i])
            faces.append([sides + i, sides + j, 2 * sides + j, 2 * sides + i])
        faces.append(list(range(2 * sides, 3 * sides)))
        light = [shade * rnd.uniform(0.92, 1.08) for _ in range(sides)]
        self.add(low + mid + top, faces, [shade * 0.6] * sides + light + [s * 1.1 for s in light])


def rock(t, rnd):
    t.ground(0.03, 5, 31, 0.36)
    # Waagerecht geschichtete Platten, gestaffelt übereinander
    for count, lo, hi, z in ((34, 0.11, 0.21, 0.0), (80, 0.055, 0.11, 0.025), (170, 0.02, 0.05, 0.05)):
        for _ in range(count):
            r = rnd.uniform(lo, hi)
            t.stone(rnd, rnd.random(), rnd.random(), r * 1.35, r * 0.62, rnd.uniform(0.015, 0.06),
                    rnd.uniform(0.38, 0.62), 11, z=z + rnd.uniform(-0.01, 0.02), tilt=0.22)
    for _ in range(500):
        r = rnd.uniform(0.004, 0.012)
        t.stone(rnd, rnd.random(), rnd.random(), r, r, r, rnd.uniform(0.42, 0.66), 6, z=0.05)


def render(tile, folder, name):
    """Zwei Durchgänge (Helligkeit, Höhe) als reine Leuchtfarbe, ohne Licht und Farbumrechnung."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(tile.verts, [], tile.faces)
    mesh.update()
    colors = mesh.color_attributes.new("shade", "FLOAT_COLOR", "POINT")
    flat = np.zeros(len(tile.verts) * 4, np.float32)
    for i, (v, s) in enumerate(zip(tile.verts, tile.shade)):
        flat[i * 4 : i * 4 + 4] = (s, max(0.0, min(1.0, v[2] / TOP)), 0, 1)
    colors.data.foreach_set("color", flat)
    mat = bpy.data.materials.new("m")
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    nodes.clear()
    attr = nodes.new("ShaderNodeAttribute")
    attr.attribute_name = "shade"
    emit = nodes.new("ShaderNodeEmission")
    out = nodes.new("ShaderNodeOutputMaterial")
    mat.node_tree.links.new(attr.outputs["Color"], emit.inputs["Color"])
    mat.node_tree.links.new(emit.outputs["Emission"], out.inputs["Surface"])
    mesh.materials.append(mat)
    scene.collection.objects.link(bpy.data.objects.new(name, mesh))
    cam = bpy.data.cameras.new("cam")
    cam.type = "ORTHO"
    cam.ortho_scale = 1
    obj = bpy.data.objects.new("cam", cam)
    obj.location = (0.5, 0.5, 2)
    scene.collection.objects.link(obj)
    scene.camera = obj
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 24
    scene.cycles.use_denoising = False
    scene.cycles.filter_width = 1.2
    scene.render.resolution_x = scene.render.resolution_y = SIZE
    scene.view_settings.view_transform = "Raw"
    scene.render.image_settings.file_format = "OPEN_EXR"
    scene.render.image_settings.color_depth = "32"
    scene.render.filepath = str(Path(folder) / f"{name}.exr")
    bpy.ops.render.render(write_still=True)
    img = bpy.data.images.load(scene.render.filepath)
    px = np.zeros(SIZE * SIZE * 4, np.float32)
    img.pixels.foreach_get(px)
    # Blender liefert die unterste Zeile zuerst: so lassen (Zeile 0 = kleinstes z im Spiel)
    px = px.reshape(SIZE, SIZE, 4)
    return px[:, :, 0].astype(np.float64), px[:, :, 1].astype(np.float64) * TOP * SIZE


def encode(shade, height):
    """Weich genug gegen Körnung, Mittelwert exakt neutral, Neigungen auf den vollen Bereich."""
    shade = blur(shade, 0.9)
    # Sehr große Helligkeitsflecken entfernen: sie würden die Kachel verraten
    shade = shade - blur(shade, SIZE / 9) * 0.8
    shade -= shade.mean()
    shade *= 0.17 / shade.std()
    h = blur(height, 1.6)
    sx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * 0.5
    sz = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * 0.5
    s = np.percentile(np.abs(np.concatenate([sx.ravel(), sz.ravel()])), 99)
    img = np.dstack([0.5 + shade, 0.5 + sx / s * 0.5, 0.5 + sz / s * 0.5])
    # 6 Bit je Kanal: deutlich kleinere Datei, im Bild kein Unterschied
    return (np.clip(img * 255, 0, 255).astype(np.uint8) & 0xFC) | 2


def write_png(path, pixels):
    h, w = pixels.shape[:2]
    rows = pixels.reshape(h, -1).astype(np.int16)
    diff = np.diff(rows, axis=0, prepend=np.zeros((1, rows.shape[1]), np.int16)).astype(np.uint8)
    raw = b"".join(b"\x02" + line.tobytes() for line in diff)
    chunk = lambda tag, data: struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data))
    path.write_bytes(
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(raw, 9))
        + chunk(b"IEND", b"")
    )


def main():
    with tempfile.TemporaryDirectory() as folder:
        tile = Tile()
        rock(tile, random.Random(102))
        write_png(OUT, encode(*render(tile, folder, "fels")))
    print(OUT.name, OUT.stat().st_size)


main()
