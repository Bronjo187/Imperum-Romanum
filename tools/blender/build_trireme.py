"""Baut die Test-Trireme mit Blender und schreibt assets/models/trireme.glb.

Aufruf (Blender als Python-Paket, in einer venv außerhalb des Repos):
    python3.11 -m venv ~/bpy-venv && ~/bpy-venv/bin/pip install bpy
    ~/bpy-venv/bin/python tools/blender/build_trireme.py

Alle Formen und Texturen entstehen hier im Skript (keine fremden Modelle oder Bilder).
Damit je Schiff nur 5 Zeichenaufrufe anfallen, teilen sich alle Teile ein Material: ein
Texturatlas aus fünf waagrechten Streifen (in u kachelbar), die Farben stecken in den Ecken.
Gebaut wird nur das römische Schiff (rot fest eingebacken).
Gerechnet wird in Spiel-Koordinaten: x = Seite, y = oben, z = Bug, Wasserlinie y = 0.
"""

import math
import tempfile
from pathlib import Path

import bpy
import numpy as np

OUT = Path(__file__).resolve().parents[2] / "assets" / "models" / "trireme.glb"
TMP = Path(tempfile.mkdtemp(prefix="trireme-tex-"))
RNG = np.random.default_rng(7)

# ---------------------------------------------------------------- Texturen


def noise(h, w, cells_y, cells_x):
    """Kachelbares Wertrauschen 0..1."""
    grid = RNG.random((cells_y, cells_x))
    y = np.arange(h) * cells_y / h
    x = np.arange(w) * cells_x / w
    y0, x0 = y.astype(int), x.astype(int)
    fy, fx = (y - y0)[:, None], (x - x0)[None, :]
    fy, fx = fy * fy * (3 - 2 * fy), fx * fx * (3 - 2 * fx)
    a = grid[np.ix_(y0, x0)]
    b = grid[np.ix_(y0, (x0 + 1) % cells_x)]
    c = grid[np.ix_((y0 + 1) % cells_y, x0)]
    d = grid[np.ix_((y0 + 1) % cells_y, (x0 + 1) % cells_x)]
    return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy


def save_image(name, rgb, fmt="JPEG"):
    h, w = rgb.shape[:2]
    img = bpy.data.images.new(name, w, h, alpha=False)
    img.pixels = np.dstack([np.clip(rgb, 0, 1), np.ones((h, w))]).astype(np.float32).ravel()
    img.file_format = fmt
    img.filepath_raw = str(TMP / f"{name}.{'jpg' if fmt == 'JPEG' else 'png'}")
    img.save()
    loaded = bpy.data.images.load(img.filepath_raw)
    loaded.pack()
    bpy.data.images.remove(img)
    return loaded


def wood_texture():
    h, w = 128, 512
    grain = noise(h, w, 48, 6) * 0.6 + noise(h, w, 96, 24) * 0.4
    v = 0.86 + (grain - 0.5) * 0.36 + (noise(h, w, 5, 9) - 0.5) * 0.18
    # Plankenstöße und Holznägel
    for x in (37, 205, 388):
        v[:, x : x + 2] *= 0.55
        for y in range(10, h, 32):
            v[y : y + 4, x + 7 : x + 11] *= 0.5
    return np.dstack([v, v * 0.985, v * 0.96])


def paint_texture():
    h, w = 128, 512
    v = 0.93 + (noise(h, w, 6, 12) - 0.5) * 0.2 + (noise(h, w, 64, 16) - 0.5) * 0.14
    v[noise(h, w, 24, 48) > 0.82] *= 0.86
    return np.dstack([v, v, v])


def cloth_texture():
    h, w = 128, 512
    y, x = np.mgrid[0:h, 0:w]
    v = 0.94 + ((x % 4 < 2) ^ (y % 4 < 2)) * 0.035 - 0.02
    v = v + (noise(h, w, 8, 8) - 0.5) * 0.14 + (noise(h, w, 64, 4) - 0.5) * 0.06
    for row in range(20, h, 26):  # Nähte
        v[row : row + 2, :] *= 0.8
        v[row + 3 : row + 4, :] *= 0.9
    return np.dstack([v, v, v])


def bronze_texture():
    h, w = 128, 512
    m = noise(h, w, 8, 32) * 0.6 + noise(h, w, 32, 128) * 0.4
    base = np.array([0.62, 0.45, 0.22])
    patina = np.array([0.27, 0.40, 0.33])
    k = np.clip((m - 0.6) * 3, 0, 0.55)[..., None]
    rgb = base * (0.82 + noise(h, w, 48, 192)[..., None] * 0.34)
    return rgb * (1 - k) + patina * k


def eye_texture():
    s = 128
    y, x = np.mgrid[0:s, 0:s] / (s - 1) * 2 - 1  # y nach oben (Blender-Bildzeile 0 = unten)
    rgb = np.zeros((s, s, 3)) + (0.10, 0.06, 0.04)  # Lidrand; die Mandelform macht das Netz
    white = (np.abs(y + 0.08) < 0.47 * np.clip(1 - (x / 0.8) ** 2, 0, 1)) & (np.abs(x) < 0.8)
    rgb[white] = (0.93, 0.89, 0.78)
    r = np.hypot(x - 0.08, y + 0.08)
    rgb[white & (r < 0.33)] = (0.45, 0.23, 0.08)
    rgb[white & (r < 0.17)] = (0.05, 0.03, 0.02)
    rgb[np.hypot(x - 0.17, y - 0.02) < 0.06] = (1, 1, 1)
    return np.tile(rgb, (1, 4, 1))  # nur das linke Viertel wird benutzt


# ---------------------------------------------------------------- Materialien


def lin(hex_color):
    """sRGB-Hex nach linear (so rechnet glTF mit Farben)."""
    c = [int(hex_color[i : i + 2], 16) / 255 for i in (1, 3, 5)]
    return tuple(v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c)


# Streifen im Atlas von unten nach oben: (Rauheit, Metall)
REGIONS = {"Wood": (0.78, 0.0), "Paint": (0.68, 0.0), "Cloth": (0.91, 0.0), "Bronze": (0.42, 0.7), "Eye": (0.6, 0.0)}
ACCENT = "#a82020"  # römisches Rot wie im Spiel
# Name im Modellbau -> (Streifen, eingebackene Grundfarbe)
SURFACES = {
    "Wood": ("Wood", "#ffffff"),
    "Accent": ("Paint", ACCENT),
    "Bronze": ("Bronze", "#ffffff"),
    "Cloth": ("Cloth", "#ece1c3"),
    "ClothAccent": ("Cloth", ACCENT),
    "Eye": ("Eye", "#ffffff"),
}


def atlas_material():
    atlas = save_image("atlas", np.vstack([wood_texture(), paint_texture(), cloth_texture(), bronze_texture(), eye_texture()]))
    rows = np.array([[1.0, rough, metal] for rough, metal in REGIONS.values()])
    surface = save_image("oberflaeche", np.repeat(np.repeat(rows[:, None, :], 8, axis=0), 8, axis=1), "PNG")

    mat = bpy.data.materials.new("Atlas")
    mat.use_nodes = True
    mat.use_backface_culling = False
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    bsdf = nodes["Principled BSDF"]

    color = nodes.new("ShaderNodeTexImage")
    color.image = atlas
    attr = nodes.new("ShaderNodeVertexColor")
    attr.layer_name = "Col"
    mix = nodes.new("ShaderNodeMix")
    mix.data_type, mix.blend_type = "RGBA", "MULTIPLY"
    mix.inputs["Factor"].default_value = 1.0
    links.new(color.outputs["Color"], mix.inputs["A"])
    links.new(attr.outputs["Color"], mix.inputs["B"])
    links.new(mix.outputs["Result"], bsdf.inputs["Base Color"])

    # glTF: Grün = Rauheit, Blau = Metall
    orm = nodes.new("ShaderNodeTexImage")
    orm.image = surface
    orm.image.colorspace_settings.name = "Non-Color"
    split = nodes.new("ShaderNodeSeparateColor")
    links.new(orm.outputs["Color"], split.inputs["Color"])
    links.new(split.outputs["Green"], bsdf.inputs["Roughness"])
    links.new(split.outputs["Blue"], bsdf.inputs["Metallic"])
    return mat


def atlas_uv(region, uv):
    """v auf den Streifen der Fläche abbilden (mit Rand gegen Farbbluten); u kachelt frei."""
    i = list(REGIONS).index(region)
    pad = 3 / 128
    u, v = uv
    if region == "Eye":
        u *= 0.25
    return (u, (i + pad + min(1.0, max(0.0, v)) * (1 - 2 * pad)) / len(REGIONS))


# ---------------------------------------------------------------- Netz-Sammler


class Part:
    """Ein Blender-Objekt, gesammelt aus vielen Einzelteilen."""

    def __init__(self, name):
        self.name = name
        self.verts, self.faces, self.uvs, self.cols = [], [], [], []

    def add(self, verts, faces, uvs, mat, color="#ffffff"):
        base = len(self.verts)
        rgb = lin(color)
        self.verts += verts
        for i, face in enumerate(faces):
            region, tint = SURFACES[mat[i] if isinstance(mat, list) else mat]
            self.faces.append([base + k for k in face])
            self.uvs.append([atlas_uv(region, uvs[k]) for k in face])
            self.cols.append(tuple(a * b for a, b in zip(rgb, lin(tint))))

    def build(self, material):
        mesh = bpy.data.meshes.new(self.name)
        mesh.from_pydata([(x, -z, y) for x, y, z in self.verts], [], self.faces)
        mesh.materials.append(material)
        mesh.uv_layers.new(name="UVMap")
        mesh.color_attributes.new("Col", "BYTE_COLOR", "CORNER")
        # erst nach beiden Anlegen holen: ein neues Attribut macht alte Verweise ungültig
        uv, col = mesh.uv_layers["UVMap"], mesh.color_attributes["Col"]
        for poly, face_uv, rgb in zip(mesh.polygons, self.uvs, self.cols):
            poly.use_smooth = True
            for loop, coord in zip(poly.loop_indices, face_uv):
                uv.data[loop].uv = coord
                col.data[loop].color = (*rgb, 1)
        obj = bpy.data.objects.new(self.name, mesh)
        bpy.context.scene.collection.objects.link(obj)
        return obj


def grid(part, rows, cols, point, mat, color="#ffffff", uv=None, flip=False):
    """Glatte Fläche; point(r, c) mit r, c in 0..1."""
    verts, uvs, faces = [], [], []
    for r in range(rows + 1):
        for c in range(cols + 1):
            verts.append(point(r / rows, c / cols))
            uvs.append(uv(r / rows, c / cols) if uv else (r / rows * 2, c / cols))
    for r in range(rows):
        for c in range(cols):
            i = r * (cols + 1) + c
            face = [i, i + cols + 1, i + cols + 2, i + 1]
            faces.append(face[::-1] if flip else face)
    part.add(verts, faces, uvs, mat, color)


def spline(points, n):
    """Catmull-Rom durch die Stützpunkte, n Abschnitte."""
    p = [np.array(q, float) for q in points]
    p = [2 * p[0] - p[1], *p, 2 * p[-1] - p[-2]]
    out = []
    for i in range(n + 1):
        t = i / n * (len(points) - 1)
        k = min(int(t), len(points) - 2)
        t -= k
        a, b, c, d = p[k : k + 4]
        out.append(0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t**3))
    return out


def tube(part, points, r0, r1, mat, color="#ffffff", sides=6, steps=None, caps=True, flat=1.0):
    """Verjüngter Balken; flat < 1 drückt ihn in x-Richtung flach."""
    path = spline(points, steps) if steps else [np.array(q, float) for q in points]
    n = len(path)
    verts, uvs, faces = [], [], []
    length = 0.0
    for i in range(n):
        d = path[min(i + 1, n - 1)] - path[max(i - 1, 0)]
        d /= np.linalg.norm(d)
        side = np.cross(d, (1.0, 0, 0) if abs(d[0]) < 0.9 else (0, 1.0, 0))
        side /= np.linalg.norm(side)
        up = np.cross(d, side)
        r = r0 + (r1 - r0) * i / (n - 1)
        if i:
            length += np.linalg.norm(path[i] - path[i - 1])
        for k in range(sides + 1):
            a = k / sides * math.tau
            off = (side * math.cos(a) + up * math.sin(a)) * r
            off[0] *= flat
            verts.append(tuple(path[i] + off))
            uvs.append((length * 1.5, k / sides))
    for i in range(n - 1):
        for k in range(sides):
            a = i * (sides + 1) + k
            faces.append([a, a + 1, a + sides + 2, a + sides + 1])
    part.add(verts, faces, uvs, mat, color)
    if caps:
        for end, ring in ((0, range(sides - 1, -1, -1)), (n - 1, range(sides))):
            pts = [verts[end * (sides + 1) + k] for k in ring]
            part.add(pts, [list(range(sides))], [(0.1 + 0.05 * math.cos(k), 0.5 + 0.2 * math.sin(k)) for k in range(sides)], mat, color)


# ---------------------------------------------------------------- Schiffsform

DECK_Y = 0.36
Z_STERN, Z_BOW = -1.46, 1.42


def section(z):
    """Halbe Breite, Deckskante und Kiel an der Stelle z."""
    a = min(1.0, abs(z) / 1.48)
    w = max(0.018, 0.29 * (1 - a**2.3) ** 0.68)
    top = DECK_Y + (0.11 * a**4 if z > 0 else 0.34 * a**3.6)
    keel = -0.12 + (0.14 * a**5 if z > 0 else 0.30 * a**4)
    return w, top, keel


def skin(side, z, u, lift=0.0):
    """Punkt auf der runden Bordwand; u von 0 (Kiel) bis 1 (Deckskante)."""
    w, top, keel = section(z)
    x = w * math.sin(u * math.pi / 2) ** 0.62 * (1 - 0.05 * max(0, u - 0.8) / 0.2)
    return (side * (x + lift), keel + (top - keel) * u**1.45, z)


def z_at(t):
    # an den Enden dichter, damit die Rundung glatt bleibt
    s = 0.5 - 0.5 * math.cos(math.pi * t)
    return Z_STERN + (0.45 * t + 0.55 * s) * (Z_BOW - Z_STERN)


def u_at(z, y):
    w, top, keel = section(z)
    return max(0.0, (y - keel) / (top - keel)) ** (1 / 1.45)


def apostis_x(z):
    return 0.45 - 0.1 * max(0.0, (abs(z) - 0.5) / 0.45) ** 2


def oar_seat(row, i):
    return 0.84 - i * 0.162 - row * 0.054, (0.29, 0.215, 0.13)[row]


def build_hull():
    hull = Part("Hull")
    # Planken als leicht überlappende Gänge: (bis u, Material, Farbe)
    strakes = [
        (0.17, "Wood", "#3a281c"),
        (0.30, "Wood", "#432e20"),
        (0.41, "Wood", "#4c3423"),
        (0.51, "Wood", "#9a6a40"),
        (0.60, "Wood", "#8b5c36"),
        (0.69, "Wood", "#a07045"),
        (0.83, "Accent", "#ffffff"),
        (0.88, "Wood", "#e6d3a6"),
        (1.0, "Accent", "#d8d8d8"),
    ]
    for side in (-1, 1):
        u0 = 0.0
        for n, (u1, mat, color) in enumerate(strakes):
            a, b = u0, u1
            grid(
                hull, 36, 2,
                lambda t, c: skin(side, z_at(t), a + (b - a) * c, 0.009 * (1 - c) * min(1, 6 * math.sin(math.pi * t)) if n else 0.0),
                mat, color,
                uv=lambda t, c: (t * 2.2 + n * 0.37, (n % 4) * 0.25 + c * 0.25),
                flip=side < 0,
            )
            u0 = u1
        # Bergholz und Deckskante
        for u, r, color in ((0.69, 0.017, "#3b2413"), (1.0, 0.018, "#7a5030")):
            tube(hull, [skin(side, z_at(i / 20), u, 0.006) for i in range(21)], r, r, "Wood", color, sides=5)

        # Auge am Bug: mandelförmiges Netz auf der Bordwand, darüber die Braue
        def eye_point(x, y, lift=0.022):
            return skin(side, 0.9 + (x + 1) / 2 * 0.34, 0.43 + (y + 1) / 2 * 0.47, lift)

        almond = lambda t, c: (-0.93 + 1.86 * t, -0.08 + (2 * c - 1) * 0.62 * (1 - (2 * t - 1) ** 2))
        grid(
            hull, 12, 6, lambda t, c: eye_point(*almond(t, c)), "Eye",
            uv=lambda t, c: tuple((q + 1) / 2 for q in almond(t, c)), flip=side < 0,
        )
        tube(hull, [eye_point(x, 0.78 - 0.34 * x * x) for x in np.linspace(-0.92, 0.92, 9)], 0.011, 0.011, "Wood", "#22140a", sides=5)

        # Pforten der unteren Riemenreihen
        for row in (1, 2):
            for i in range(10):
                z, y = oar_seat(row, i)
                u = u_at(z, y)
                if 0.9 < z and u > 0.4:
                    continue
                grid(
                    hull, 1, 8,
                    lambda t, c: skin(side, z + math.cos(c * math.tau) * 0.03 * t,
                                      u + math.sin(c * math.tau) * 0.05 * t, 0.012),
                    "Wood", "#1b0f08", flip=side < 0,
                )

        # Ausleger (Apostis)
        za = lambda t: -0.95 + t * 1.88
        grid(hull, 20, 1, lambda t, c: (side * (section(za(t))[0] - 0.02 + (apostis_x(za(t)) - section(za(t))[0] + 0.02) * c), 0.338, za(t)), "Wood", "#8a603a", flip=side > 0)
        grid(hull, 20, 1, lambda t, c: (side * apostis_x(za(t)), 0.27 + c * 0.07, za(t)), "Accent", "#e8e8e8", flip=side < 0)
        for y, r, color in ((0.268, 0.015, "#4a2d1a"), (0.342, 0.017, "#c9a66d")):
            tube(hull, [(side * apostis_x(z), y, z) for z in np.linspace(-0.95, 0.93, 15)], r, r, "Wood", color)
        for i in range(7):
            z = za(i / 6)
            tube(hull, [(side * (section(z)[0] - 0.03), 0.18, z), (side * apostis_x(z), 0.272, z)], 0.014, 0.014, "Wood", "#5c3a22", sides=5, caps=False)

        # Reling
        rail = []
        for i in range(15):
            z = -0.9 + i / 14 * 1.92
            w, top, _ = section(z)
            rail.append((side * (w - 0.025), top, z))
        for x, y, z in rail:
            tube(hull, [(x, y - 0.01, z), (x, y + 0.12, z)], 0.009, 0.008, "Wood", "#b08a57", sides=5, caps=False)
        tube(hull, [(x, y + 0.125, z) for x, y, z in rail], 0.012, 0.012, "Wood", "#c9a066")

        # Runde, gewölbte Schilde
        for i in range(6):
            z = 0.62 - i * 0.23
            w, top, _ = section(z)
            cx, cy = side * (w + 0.004), top + 0.072
            dome = lambda rr, a, d: (cx + side * d, cy + math.sin(a) * rr, z + math.cos(a) * rr)
            mat, color = ("Wood", "#f0dfb4") if i % 2 else ("Accent", "#ffffff")
            grid(hull, 3, 16, lambda t, c: dome(0.087 * t, c * math.tau, 0.032 * (1 - t * t)), mat, color,
                 uv=lambda t, c: (0.3 + math.cos(c * math.tau) * t * 0.12, 0.5 + math.sin(c * math.tau) * t * 0.45), flip=side > 0)
            tube(hull, [dome(0.087, k / 16 * math.tau, 0.002) for k in range(17)], 0.008, 0.008, "Bronze", sides=5, caps=False)
            grid(hull, 2, 8, lambda t, c: dome(0.024 * t, c * math.tau, 0.03 + 0.018 * (1 - t * t)), "Bronze", flip=side > 0)

        # Hochgezogene Heckwangen
        tube(hull, [(side * 0.2, 0.43, -0.98), (side * 0.15, 0.57, -1.25), (side * 0.07, 0.72, -1.43), (side * 0.02, 0.86, -1.54)],
             0.036, 0.024, "Accent", "#c8c8c8", sides=7, steps=14)

        # Steuerruder
        tube(hull, [(side * 0.2, 0.52, -1.02), (side * 0.34, 0.09, -1.29)], 0.017, 0.017, "Wood", "#b8945f")
        tube(hull, [(side * 0.33, 0.13, -1.27), (side * 0.37, 0.0, -1.35), (side * 0.4, -0.11, -1.42)], 0.02, 0.055, "Wood", "#cbab75", steps=6, flat=0.45)

    # Deck und Laufsteg
    def deck(t, c):
        z = z_at(t)
        w, top, _ = section(z)
        return ((1 - 2 * c) * (w - 0.012), top - 0.014 + 0.018 * (1 - (2 * c - 1) ** 2), z)

    grid(hull, 36, 6, deck, "Wood", "#b98d5e", uv=lambda t, c: (t * 2, c))
    grid(hull, 16, 1, lambda t, c: (0.065 - c * 0.13, section(-0.78 + t * 1.7)[1] + 0.012, -0.78 + t * 1.7), "Wood", "#70482a")

    # Kielbalken, Vorsteven mit Bronzekappe
    tube(hull, [(0, section(z_at(i / 24))[2], z_at(i / 24)) for i in range(25)], 0.028, 0.028, "Wood", "#2e1f14", sides=5)
    tube(hull, [(0, 0.05, 1.37), (0, 0.32, 1.47), (0, 0.56, 1.5), (0, 0.7, 1.41), (0, 0.67, 1.31), (0, 0.6, 1.32)],
         0.056, 0.026, "Accent", "#d0d0d0", sides=8, steps=22)
    grid(hull, 6, 10, lambda t, c: (0.043 * math.sin(t * math.pi) * math.cos(c * math.tau),
                                    0.6 - 0.043 * math.cos(t * math.pi),
                                    1.32 + 0.043 * math.sin(t * math.pi) * math.sin(c * math.tau)), "Bronze")

    build_ram(hull)

    # Heck: Steven, der sich in geschwungene Federn fächert (Aplustre)
    tube(hull, [(0, 0.16, -1.36), (0, 0.44, -1.49), (0, 0.66, -1.57), (0, 0.88, -1.6)], 0.085, 0.066, "Accent", "#d0d0d0", sides=9, steps=16)
    plumes = [
        (0.0, "Accent", 0.056, [(-1.6, 0.86), (-1.57, 1.13), (-1.42, 1.32), (-1.2, 1.34), (-1.09, 1.22), (-1.15, 1.11), (-1.23, 1.14)]),
        (0.045, "Wood", 0.042, [(-1.59, 0.85), (-1.51, 1.07), (-1.35, 1.18), (-1.18, 1.13), (-1.13, 1.02), (-1.2, 0.97)]),
        (-0.045, "Wood", 0.042, [(-1.59, 0.85), (-1.51, 1.07), (-1.35, 1.18), (-1.18, 1.13), (-1.13, 1.02), (-1.2, 0.97)]),
        (0.085, "Accent", 0.034, [(-1.57, 0.82), (-1.45, 0.98), (-1.3, 1.01), (-1.21, 0.93)]),
        (-0.085, "Accent", 0.034, [(-1.57, 0.82), (-1.45, 0.98), (-1.3, 1.01), (-1.21, 0.93)]),
    ]
    for x, mat, r, path in plumes:
        tube(hull, [(x * min(1, i / 2), y, z) for i, (z, y) in enumerate(path)], r, 0.012, mat,
             "#e6d3a6" if mat == "Wood" else "#ffffff", sides=7, steps=18, flat=0.6)
    for y in (0.83, 0.9):
        tube(hull, [(-0.085, y, -1.59), (0.085, y, -1.59)], 0.022, 0.022, "Bronze", sides=8)

    # Heckunterstand: gewölbtes Dach auf vier Pfosten
    for x in (-0.15, 0.15):
        for z in (-1.1, -0.78):
            tube(hull, [(x, 0.37, z), (x, 0.62, z)], 0.014, 0.012, "Wood", "#b08a57", caps=False)
    vault = lambda c, z, r: (math.cos(math.pi * c) * r, 0.615 + math.sin(math.pi * c) * r * 0.7, z)
    grid(hull, 4, 12, lambda t, c: vault(c, -1.15 + t * 0.43, 0.18), "Accent", uv=lambda t, c: (t, c))
    for z in (-1.15, -0.935, -0.72):
        tube(hull, [vault(k / 12, z, 0.183) for k in range(13)], 0.012, 0.012, "Wood", "#e6d3a6", sides=5)

    # Mast, Mastkorbring, Vormast, Wimpel und Tauwerk
    tube(hull, [(0, 0.34, 0.06), (0, 2.22, 0.06)], 0.043, 0.022, "Wood", "#9a7044", sides=10)
    for y in (0.5, 1.9, 2.06):
        tube(hull, [(0, y, 0.06), (0, y + 0.035, 0.06)], 0.048 - y * 0.009, 0.048 - y * 0.009, "Bronze", sides=10)
    grid(hull, 8, 1, lambda t, c: (math.sin(t * 6) * 0.025, 2.215 - t * 0.04 - c * 0.13 * (1 - t), 0.06 - t * 0.36), "ClothAccent")
    tube(hull, [(0, 0.4, 1.08), (0, 1.08, 1.64)], 0.028, 0.015, "Wood", "#9a7044", sides=8)
    ropes = [((0, 2.13, 0.06), (0, 0.66, 1.48)), ((0, 2.13, 0.06), (0, 1.22, -1.4))]
    for x in (-0.27, 0.27):
        ropes += [((0, 2.05, 0.06), (x, 0.47, -0.16)), ((0, 1.95, 0.06), (x, 0.47, -0.36))]
    for a, b in ropes:
        tube(hull, [a, b], 0.0045, 0.0045, "Wood", "#4a3826", sides=3, caps=False)
    return hull


def build_ram(part):
    """Kurzer Bronzesporn: ein glatter, rundum geschlossener Keil vor dem Kiel."""
    # (z, Mitte y, halbe Breite, halbe Höhe)
    stations = [
        (1.08, 0.015, 0.006, 0.02),
        (1.22, 0.012, 0.05, 0.07),
        (1.34, 0.008, 0.078, 0.102),
        (1.4, 0.006, 0.08, 0.105),
        (1.43, 0.004, 0.068, 0.09),
        (1.52, -0.001, 0.05, 0.074),
        (1.61, -0.007, 0.03, 0.058),
    ]
    sides = 16

    def ring(k, c):
        z, y, w, h = stations[k]
        a = c * math.tau
        ca, sa = math.cos(a), math.sin(a)
        return (w * math.copysign(abs(ca) ** 0.6, ca), y + h * math.copysign(abs(sa) ** 0.85, sa), z)

    last = len(stations) - 1
    grid(part, last, sides, lambda t, c: ring(round(t * last), c), "Bronze", uv=lambda t, c: (t * 1.5, c), flip=True)
    face = [ring(last, k / sides) for k in range(sides)]
    part.add(face, [list(range(sides))], [(0.5 + p[0] * 4, 0.5 + p[1] * 4) for p in face], "Bronze")
    tube(part, [ring(3, c / 16) for c in range(17)], 0.012, 0.012, "Bronze", "#8a8a8a", sides=6, caps=False)  # Bund zum Holz
    tube(part, [(0, 0.215, 1.41), (0, 0.208, 1.55)], 0.036, 0.015, "Bronze", sides=10)


def build_oars(side, name):
    oars = Part(name)
    rows = [
        (1.12, 0.2, "#dcc08a", "Wood", "#f2e0b4"),
        (0.89, 0.14, "#b8945f", "Accent", "#ffffff"),
        (0.66, 0.08, "#8f6d45", "Wood", "#d29e50"),
    ]
    for r, (reach, sweep, shaft, mat, color) in enumerate(rows):
        for i in range(10):
            z, y = oar_seat(r, i)
            x = apostis_x(z) - 0.015 if r == 0 else abs(skin(1, z, u_at(z, y))[0]) - 0.01
            tip = np.array((side * reach, -0.025, z - sweep))
            root = np.array((side * x, y, z))
            d = tip - root
            neck = tip - d / np.linalg.norm(d) * 0.17
            tube(oars, [tuple(root), tuple(neck)], 0.009, 0.008, "Wood", shaft, sides=5, caps=False)
            blade(oars, neck, tip, mat, color)  # flaches Ruderblatt
    return oars


def blade(part, a, b, mat, color):
    d = b - a
    wide = np.cross(d, (0.0, 1.0, 0.0))
    wide /= np.linalg.norm(wide)
    thick = np.cross(wide, d)
    thick /= np.linalg.norm(thick)
    if thick[1] < 0:
        thick = -thick
    prof = [(0.0, 0.008), (0.45, 0.028), (0.85, 0.026), (1.0, 0.012)]
    verts, uvs, faces = [], [], []
    for t, w in prof:
        c = a + d * t
        for off in (wide * w, thick * 0.006, -wide * w, -thick * 0.006):
            verts.append(tuple(c + off))
            uvs.append((t * 0.4, 0.5 + float(off.sum()) * 6))
    for s in range(len(prof) - 1):
        for k in range(4):
            i, j = s * 4 + k, s * 4 + (k + 1) % 4
            faces.append([i, j, j + 4, i + 4])
    end = (len(prof) - 1) * 4
    faces.append([end, end + 1, end + 2, end + 3])
    part.add(verts, faces, uvs, mat, color)


def build_sail(name, width, height, belly, yard_r, stripes):
    """Rahsegel, Ursprung an der Rah; Maße wie im Code-Modell."""
    sail = Part(name)
    cols, rows = 28, 12

    def point(r, c):
        x = (c - 0.5) * width * (1 - 0.1 * r)
        z = belly * math.sin(math.pi * min(1, r * 0.92 + 0.02)) * (0.35 + 0.65 * math.sin(math.pi * c))
        z += 0.012 * math.sin(c * 14 * math.pi) ** 2 * math.sin(math.pi * r)  # leichte Bahnenfalten
        lift = r**3 * math.sin(math.pi * c) * height * 0.08
        return (x, -r * height + lift, z + yard_r)

    verts, uvs, faces, mats = [], [], [], []
    for r in range(rows + 1):
        for c in range(cols + 1):
            verts.append(point(r / rows, c / cols))
            uvs.append((c / cols * 1.5, 1 - r / rows))
    for r in range(rows):
        for c in range(cols):
            i = r * (cols + 1) + c
            faces.append([i, i + cols + 1, i + cols + 2, i + 1])
            mats.append("ClothAccent" if c // 2 in stripes else "Cloth")
    sail.add(verts, faces, uvs, mats)
    half = width / 2 + 0.06
    tube(sail, [(-half, 0, 0), (0, 0.012, 0), (half, 0, 0)], yard_r * 0.6, yard_r * 0.6, "Wood", "#7a5230", sides=8)
    tube(sail, [(-half * 0.45, 0.006, 0), (0, 0.012, 0), (half * 0.45, 0.006, 0)], yard_r, yard_r, "Wood", "#7a5230", sides=8)
    # Saumtau unten und an den Seiten
    for edge in (lambda t: point(1, t), lambda t: point(t, 0), lambda t: point(t, 1)):
        tube(sail, [edge(k / 12) for k in range(13)], yard_r * 0.22, yard_r * 0.22, "Wood", "#8d7250", sides=3, caps=False)
    return sail


# ---------------------------------------------------------------- Ablauf

bpy.ops.wm.read_factory_settings(use_empty=True)

ATLAS = atlas_material()

stripes = {1, 5, 6, 7, 8, 12}
parts = [
    build_hull(),
    build_oars(-1, "OarsLeft"),
    build_oars(1, "OarsRight"),
    build_sail("Sail", 1.56, 1.16, 0.3, 0.027, stripes),
    build_sail("Artemon", 0.58, 0.4, 0.13, 0.014, stripes),
]
for part in parts:
    part.build(ATLAS)

OUT.parent.mkdir(parents=True, exist_ok=True)
bpy.ops.export_scene.gltf(filepath=str(OUT), export_format="GLB", export_yup=True, export_animations=False)

tris = sum(len(f) - 2 for p in parts for f in p.faces)
print(f"Dreiecke: {tris}  Datei: {OUT.stat().st_size / 1024:.0f} KB  -> {OUT}")
