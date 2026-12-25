"""Baut den römischen Getreidefrachter (Navis Oneraria Corbita) in Blender und exportiert assets/models/corbita.glb.

Aufruf (Blender 4.x headless):
    blender --background --python tools/blender/build_corbita.py

Design-Vorgaben (Abgrenzung zur Actuaria & Kriegsschiffen):
- Gedrungenes Länge-zu-Breite-Verhältnis ca. 2,6 : 1 („schwimmende Nuss“), hochbordig.
- Reines Segelschiff ohne seitliche Ruderreihen, nur zwei seitliche Steuerruder (Gubernacula) am Heck.
- Stumpfer, runder Bug ohne Rammsporn, dafür schräg nach vorn ragendes Bugsegel (Artemon).
- Hell-ockerfarbenes, verwittertes Segeltuch ohne militärisch-rote Streifen.
- Schwanenhals-Heck (Cheniscus), kleine Holzkajüte am Achterdeck, große Ladeluke,
  sichtbare Getreidesäcke, Amphoren-Gestelle, Fässer, Ankerwinde und Buganker.
- Ein einziger PBR-Texturatlas für nur 3 Draw-Calls (Hull, Sail, Artemon).
- Spiel-Koordinaten: x = Seite, y = oben, z = Bug (+z vorn, -z Heck), Wasserlinie y = 0.
"""

import math
import tempfile
from pathlib import Path

import bpy
import numpy as np

OUT = Path(__file__).resolve().parents[2] / "assets" / "models" / "corbita.glb"
TMP = Path(tempfile.mkdtemp(prefix="corbita-tex-"))
RNG = np.random.default_rng(42)

# ---------------------------------------------------------------- Textur-Atlas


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
    """Warme Eichenplanken mit Maserung, Fugen und Holznägeln."""
    h, w = 128, 512
    grain = noise(h, w, 44, 6) * 0.62 + noise(h, w, 96, 20) * 0.38
    v = 0.84 + (grain - 0.5) * 0.34 + (noise(h, w, 6, 10) - 0.5) * 0.16
    # Waagrechte Plankennähte
    for row in range(16, h, 24):
        v[row : row + 2, :] *= 0.66
    # Senkrechte Plankenstöße & Holznägel
    for x in (48, 212, 376):
        v[:, x : x + 2] *= 0.62
        for y in range(8, h, 24):
            v[y : y + 3, x + 6 : x + 10] *= 0.55
    return np.dstack([v, v * 0.96, v * 0.90])


def sail_texture():
    """Hell-ockerfarbenes, verwittertes Segeltuch mit waagrechten Reff-Bändern & Gewebestruktur (ohne rote Streifen)."""
    h, w = 128, 512
    y, x = np.mgrid[0:h, 0:w]
    weave = ((x % 4 < 2) ^ (y % 4 < 2)) * 0.032 - 0.016
    weather = (noise(h, w, 7, 9) - 0.5) * 0.15 + (noise(h, w, 36, 18) - 0.5) * 0.07
    v = 0.93 + weave + weather
    # Vertikale Tuchbahnen
    for col in range(0, w, 64):
        v[:, col : col + 2] *= 0.87
    # Zwei waagrechte Reff-Bänder (ocker-braun akzentuiert wie auf der Referenz)
    rgb = np.dstack([v, v * 0.965, v * 0.89])
    for band_y in (34, 88):
        rgb[band_y : band_y + 5, :, 0] *= 0.86
        rgb[band_y : band_y + 5, :, 1] *= 0.79
        rgb[band_y : band_y + 5, :, 2] *= 0.68
        # Kurze Bändsel-Striche unter dem Reff-Band
        for col in range(16, w, 32):
            rgb[band_y - 7 : band_y, col : col + 3, :] *= 0.74
    return rgb


def burlap_texture():
    """Grobes Sackleinen für Getreidesäcke."""
    h, w = 128, 512
    y, x = np.mgrid[0:h, 0:w]
    grid_tex = ((x % 3 == 0) | (y % 3 == 0)) * -0.055
    v = 0.88 + grid_tex + (noise(h, w, 16, 32) - 0.5) * 0.16
    return np.dstack([v, v * 0.94, v * 0.82])


def terracotta_texture():
    """Gebrannter Ton für römische Amphoren."""
    h, w = 128, 512
    v = 0.88 + (noise(h, w, 12, 24) - 0.5) * 0.18 + (noise(h, w, 48, 64) - 0.5) * 0.08
    return np.dstack([v * 1.0, v * 0.64, v * 0.44])


def iron_texture():
    """Geschmiedetes dunkles Eisen für Buganker und Beschläge."""
    h, w = 128, 512
    v = 0.34 + (noise(h, w, 16, 48) - 0.5) * 0.14
    return np.dstack([v * 0.95, v * 0.96, v * 1.0])


def lin(hex_color):
    """sRGB-Hex nach linear (glTF-Farbraum)."""
    c = [int(hex_color[i : i + 2], 16) / 255 for i in (1, 3, 5)]
    return tuple(v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c)


# Streifen im Atlas (unten -> oben): (Rauheit, Metall)
REGIONS = {
    "Wood": (0.80, 0.0),
    "Sail": (0.92, 0.0),
    "Burlap": (0.94, 0.0),
    "Clay": (0.72, 0.0),
    "Iron": (0.48, 0.78),
}

SURFACES = {
    "Wood": ("Wood", "#ffffff"),
    "Sail": ("Sail", "#efe2c2"),
    "Burlap": ("Burlap", "#d8be8a"),
    "Clay": ("Clay", "#e8c4a4"),
    "Iron": ("Iron", "#c4cad0"),
}


def atlas_material():
    atlas = save_image(
        "corbita_atlas",
        np.vstack([wood_texture(), sail_texture(), burlap_texture(), terracotta_texture(), iron_texture()]),
    )
    rows = np.array([[1.0, rough, metal] for rough, metal in REGIONS.values()])
    surface = save_image("corbita_orm", np.repeat(np.repeat(rows[:, None, :], 8, axis=0), 8, axis=1), "PNG")

    mat = bpy.data.materials.new("CorbitaAtlas")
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

    orm = nodes.new("ShaderNodeTexImage")
    orm.image = surface
    orm.image.colorspace_settings.name = "Non-Color"
    split = nodes.new("ShaderNodeSeparateColor")
    links.new(orm.outputs["Color"], split.inputs["Color"])
    links.new(split.outputs["Green"], bsdf.inputs["Roughness"])
    links.new(split.outputs["Blue"], bsdf.inputs["Metallic"])
    return mat


def atlas_uv(region, uv):
    i = list(REGIONS).index(region)
    pad = 3 / 128
    u, v = uv
    return (u, (i + pad + min(1.0, max(0.0, v)) * (1 - 2 * pad)) / len(REGIONS))


# ---------------------------------------------------------------- Mesh-Sammler & Primitive


class Part:
    """Ein Blender-Mesh-Objekt, zusammengesetzt aus vielen Einzelteilen."""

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
        # Spiel-Koordinaten (x, y_up, z_bow) -> Blender-Koordinaten (x, -z, y)
        mesh.from_pydata([(x, -z, y) for x, y, z in self.verts], [], self.faces)
        mesh.materials.append(material)
        mesh.uv_layers.new(name="UVMap")
        mesh.color_attributes.new("Col", "BYTE_COLOR", "CORNER")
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
    path = spline(points, steps) if steps else [np.array(q, float) for q in points]
    n = len(path)
    verts, uvs, faces = [], [], []
    length = 0.0
    for i in range(n):
        d = path[min(i + 1, n - 1)] - path[max(i - 1, 0)]
        norm = np.linalg.norm(d)
        d = d / norm if norm > 1e-8 else np.array((0.0, 1.0, 0.0))
        side = np.cross(d, (1.0, 0, 0) if abs(d[0]) < 0.9 else (0, 1.0, 0))
        side /= np.linalg.norm(side)
        up = np.cross(d, side)
        r = r0 + (r1 - r0) * i / max(1, n - 1)
        if i:
            length += np.linalg.norm(path[i] - path[i - 1])
        for k in range(sides + 1):
            a = k / sides * math.tau
            off = (side * math.cos(a) + up * math.sin(a)) * r
            off[0] *= flat
            verts.append(tuple(path[i] + off))
            uvs.append((length * 2.0, k / sides))
    stride = sides + 1
    for i in range(n - 1):
        for k in range(sides):
            a = i * stride + k
            faces.append([a, a + 1, a + stride + 1, a + stride])
    if caps:
        faces.append(list(range(sides - 1, -1, -1)))
        faces.append(list(range((n - 1) * stride, (n - 1) * stride + sides)))
    part.add(verts, faces, uvs, mat, color)


def box(part, cx, cy, cz, sx, sy, sz, mat, color="#ffffff", rot_y=0.0, rot_x=0.0, rot_z=0.0):
    """Achsenausgerichteter oder gedrehter Quader um (cx, cy, cz)."""
    hx, hy, hz = sx * 0.5, sy * 0.5, sz * 0.5
    corners = [
        (-hx, -hy, -hz),
        (hx, -hy, -hz),
        (hx, hy, -hz),
        (-hx, hy, -hz),
        (-hx, -hy, hz),
        (hx, -hy, hz),
        (hx, hy, hz),
        (-hx, hy, hz),
    ]
    cx_r, sx_r = math.cos(rot_x), math.sin(rot_x)
    cy_r, sy_r = math.cos(rot_y), math.sin(rot_y)
    cz_r, sz_r = math.cos(rot_z), math.sin(rot_z)
    verts = []
    for x, y, z in corners:
        # rot_x -> rot_z -> rot_y
        y1, z1 = y * cx_r - z * sx_r, y * sx_r + z * cx_r
        x2, y2 = x * cz_r - y1 * sz_r, x * sz_r + y1 * cz_r
        x3, z3 = x2 * cy_r + z1 * sy_r, -x2 * sy_r + z1 * cy_r
        verts.append((cx + x3, cy + y2, cz + z3))
    quads = [
        ([0, 3, 2, 1], [(0, 0), (0, 1), (1, 1), (1, 0)]),
        ([4, 5, 6, 7], [(0, 0), (1, 0), (1, 1), (0, 1)]),
        ([0, 1, 5, 4], [(0, 0), (1, 0), (1, 1), (0, 1)]),
        ([2, 3, 7, 6], [(0, 0), (1, 0), (1, 1), (0, 1)]),
        ([0, 4, 7, 3], [(0, 0), (1, 0), (1, 1), (0, 1)]),
        ([1, 2, 6, 5], [(0, 0), (0, 1), (1, 1), (1, 0)]),
    ]
    out_v, out_f, out_uv = [], [], []
    for f, q_uv in quads:
        b = len(out_v)
        for idx, uv_c in zip(f, q_uv):
            out_v.append(verts[idx])
            out_uv.append(uv_c)
        out_f.append([b, b + 1, b + 2, b + 3])
    part.add(out_v, out_f, out_uv, mat, color)


def pillow_sack(part, cx, cy, cz, sx, sy, sz, rot_y=0.0, color="#d8be8a"):
    """Prall gefüllter Getreidesack mit abgerundeter Kissenform."""
    rows, cols = 6, 10
    cy_r, sy_r = math.cos(rot_y), math.sin(rot_y)

    def pt(r, c):
        lat = (r - 0.5) * math.pi  # -pi/2 .. pi/2
        lon = c * math.tau
        cl = math.cos(lat)
        # Superellipsoid-Form für realistisch bauchige Kornsäcke
        lx = math.copysign(abs(cl * math.cos(lon)) ** 0.72, cl * math.cos(lon)) * sx * 0.5
        lz = math.copysign(abs(cl * math.sin(lon)) ** 0.72, cl * math.sin(lon)) * sz * 0.5
        ly = math.copysign(abs(math.sin(lat)) ** 0.78, math.sin(lat)) * sy * 0.5
        wx = lx * cy_r + lz * sy_r
        wz = -lx * sy_r + lz * cy_r
        return (cx + wx, cy + ly, cz + wz)

    grid(part, rows, cols, pt, "Burlap", color, uv=lambda r, c: (c * 1.5, r))


def amphora(part, cx, cy, cz, scale=1.0, color="#cf7848"):
    """Skulpturierte römische Terrakotta-Amphore mit schmalem Hals, Bauch und zwei Henkeln."""
    # Profil (y_rel, radius)
    prof = [
        (0.00, 0.010),
        (0.03, 0.032),
        (0.08, 0.056),
        (0.14, 0.062),
        (0.18, 0.046),
        (0.21, 0.022),
        (0.25, 0.020),
        (0.27, 0.028),
    ]
    sides = 8

    def pt(r, c):
        idx = r * (len(prof) - 1)
        k = min(int(idx), len(prof) - 2)
        t = idx - k
        y_rel = prof[k][0] + (prof[k + 1][0] - prof[k][0]) * t
        rad = (prof[k][1] + (prof[k + 1][1] - prof[k][1]) * t) * scale
        a = c * math.tau
        return (cx + math.cos(a) * rad, cy + y_rel * scale, cz + math.sin(a) * rad)

    grid(part, len(prof) - 1, sides, pt, "Clay", color, uv=lambda r, c: (c, r), flip=True)
    # Zwei kleine Henkel
    for s in (-1, 1):
        tube(
            part,
            [
                (cx + s * 0.022 * scale, cy + 0.24 * scale, cz),
                (cx + s * 0.055 * scale, cy + 0.22 * scale, cz),
                (cx + s * 0.050 * scale, cy + 0.16 * scale, cz),
            ],
            0.006 * scale,
            0.006 * scale,
            "Clay",
            color,
            sides=4,
            caps=False,
        )


def barrel(part, cx, cy, cz, r_mid=0.075, h=0.19, color="#8b5c34"):
    """Stehendes Holzfass mit gebauchter Daubenform und zwei dunklen Eisenreifen."""
    prof = [(0.0, r_mid * 0.78), (0.25, r_mid * 0.96), (0.5, r_mid), (0.75, r_mid * 0.96), (1.0, r_mid * 0.78)]
    sides = 10

    def pt(r, c):
        idx = r * (len(prof) - 1)
        k = min(int(idx), len(prof) - 2)
        t = idx - k
        y_rel = (prof[k][0] + (prof[k + 1][0] - prof[k][0]) * t) * h
        rad = prof[k][1] + (prof[k + 1][1] - prof[k][1]) * t
        a = c * math.tau
        return (cx + math.cos(a) * rad, cy + y_rel, cz + math.sin(a) * rad)

    grid(part, len(prof) - 1, sides, pt, "Wood", color, uv=lambda r, c: (c * 1.5, r), flip=True)
    # Deckel
    top_r = r_mid * 0.76
    face = [(cx + math.cos(k / sides * math.tau) * top_r, cy + h, cz + math.sin(k / sides * math.tau) * top_r) for k in range(sides)]
    part.add(face, [list(range(sides - 1, -1, -1))], [(0.5 + math.cos(k / sides * math.tau) * 0.4, 0.5 + math.sin(k / sides * math.tau) * 0.4) for k in range(sides)], "Wood", "#7a4f2c")
    # Zwei Eisenreifen
    for frac in (0.24, 0.76):
        ring_r = r_mid * 0.98
        pts = [(cx + math.cos(k / 12 * math.tau) * ring_r, cy + h * frac, cz + math.sin(k / 12 * math.tau) * ring_r) for k in range(13)]
        tube(part, pts, 0.006, 0.006, "Iron", "#4a4e54", sides=4, caps=False)


def steering_blade(part, a, b, color="#9e6d3d"):
    """Breites, flaches Steuerruderblatt (Gubernaculum)."""
    d = b - a
    wide = np.cross(d, (0.0, 1.0, 0.0))
    wide /= np.linalg.norm(wide)
    thick = np.cross(wide, d)
    thick /= np.linalg.norm(thick)
    if thick[1] < 0:
        thick = -thick
    prof = [(0.0, 0.016), (0.35, 0.056), (0.82, 0.064), (1.0, 0.032)]
    verts, uvs, faces = [], [], []
    for t, w in prof:
        c = a + d * t
        for off in (wide * w, thick * 0.010, -wide * w, -thick * 0.010):
            verts.append(tuple(c + off))
            uvs.append((t * 0.6, 0.5 + float(off.sum()) * 4))
    for s in range(len(prof) - 1):
        for k in range(4):
            i, j = s * 4 + k, s * 4 + (k + 1) % 4
            faces.append([i, j, j + 4, i + 4])
    end = (len(prof) - 1) * 4
    faces.append([end, end + 1, end + 2, end + 3])
    part.add(verts, faces, uvs, "Wood", color)


# ---------------------------------------------------------------- Corbita-Rumpfform

Z_STERN = -1.16
Z_BOW = 1.16
MAX_HALF_BEAM = 0.47  # Gesamtbreite 0.94 bei Rumpflänge 2.32 -> ~2.47 : 1 („schwimmende Nuss“!)


def half_beam(z):
    """Voller, bauchiger Grundriss mit stumpfem, rundem Bug und rundem Heck."""
    u = max(-1.0, min(1.0, z / Z_BOW))
    # Superelliptische Kontur: breit im Mittelschiff, rund statt spitz am Bug & Heck
    val = max(0.0, 1.0 - abs(u) ** 2.35)
    # Leichte Fülle am Bug (stumpfer Bug) und sanfter Einzug am Heck
    bow_full = 1.0 + 0.04 * max(0.0, u)
    return MAX_HALF_BEAM * (val**0.52) * bow_full


def sheer_y(z):
    """Ausgeprägter Deckssprung: hochbordig mittschiffs, stark ansteigend zu Bug und Heck."""
    u = z / Z_BOW  # -1 Heck .. +1 Bug
    base = 0.42
    rise_bow = 0.24 * max(0.0, u) ** 2.1
    rise_stern = 0.36 * max(0.0, -u) ** 2.0
    return base + rise_bow + rise_stern


def keel_y(z):
    """Kiel-Unterkante: tief und bauchig unter der Wasserlinie, vorn und achtern rund hochgezogen."""
    u = z / Z_BOW
    return -0.22 + 0.26 * (abs(u) ** 3.2)


def deck_y(z):
    """Hauptdeck-Höhe (liegt geschützt innerhalb des hohen Schanzkleids)."""
    u = z / Z_BOW
    return 0.28 + 0.06 * (u * u)


def hull_point(side, z, v):
    """Querschnittspunkt der Außenhaut: v=0 am Kiel, v=1 an der Reling (Schandeckel)."""
    y0 = keel_y(z)
    y1 = sheer_y(z)
    b = half_beam(z)
    # Bauchiger U-Spant mit leichtem Tumblehome ganz oben
    if v < 0.72:
        t = v / 0.72
        x_frac = math.sin(t * math.pi * 0.5) ** 0.72
    else:
        t = (v - 0.72) / 0.28
        x_frac = 1.0 - 0.06 * (t * t)
    y = y0 + (y1 - y0) * (v**0.88)
    return (side * b * x_frac, y, z)


# ---------------------------------------------------------------- Rumpf & Deck


def build_hull():
    hull = Part("Hull")

    # 1) Außenhaut Backbord & Steuerbord (weiche, bauchige Holzplanken)
    z_steps, v_steps = 30, 12
    for side in (-1, 1):
        grid(
            hull,
            z_steps,
            v_steps,
            lambda r, c, s=side: hull_point(s, Z_STERN + (Z_BOW - Z_STERN) * r, c),
            "Wood",
            "#9d6c3d",
            uv=lambda r, c: (r * 3.8, c * 1.4),
            flip=(side > 0),
        )
        # Unterwasser-Kielbereich leicht abgedunkelt (Kalfaterung/Teer)
        grid(
            hull,
            z_steps,
            4,
            lambda r, c, s=side: hull_point(s, Z_STERN + (Z_BOW - Z_STERN) * r, c * 0.34),
            "Wood",
            "#6b4727",
            uv=lambda r, c: (r * 3.8, c * 0.5),
            flip=(side > 0),
        )

    # 2) Innen-Schanzkleid (sichtbar aus der Vogelperspektive!)
    wall_t = 0.042
    for side in (-1, 1):

        def inner_pt(r, c, s=side):
            z = Z_STERN + 0.06 + (Z_BOW - Z_STERN - 0.12) * r
            v = 0.56 + 0.44 * c
            x, y, zz = hull_point(s, z, v)
            x_in = x - s * min(wall_t, abs(x) * 0.6)
            return (x_in, y, zz)

        grid(hull, 24, 4, inner_pt, "Wood", "#875a31", uv=lambda r, c: (r * 3.5, c * 0.6), flip=(side < 0))

        # Schandeckel (Relings-Oberkante)
        def rail_pt(r, c, s=side):
            z = Z_STERN + 0.05 + (Z_BOW - Z_STERN - 0.10) * r
            x, y, zz = hull_point(s, z, 1.0)
            x_off = x - s * min(wall_t, abs(x) * 0.55) * c
            return (x_off, y + 0.012, zz)

        grid(hull, 24, 1, rail_pt, "Wood", "#b58450", uv=lambda r, c: (r * 4.0, c * 0.3), flip=(side > 0))

    # 3) Drei markante dunkle Berghölzer (Wales) entlang der Rumpfseiten
    for v_wale, r_w, col in ((0.44, 0.022, "#59381d"), (0.64, 0.024, "#59381d"), (0.84, 0.020, "#684323")):
        for side in (-1, 1):
            pts = []
            for i in range(25):
                z = Z_STERN + 0.04 + (Z_BOW - Z_STERN - 0.08) * (i / 24)
                x, y, zz = hull_point(side, z, v_wale)
                pts.append((x + side * 0.012, y, zz))
            tube(hull, pts, r_w, r_w, "Wood", col, sides=6, caps=True)

    # 4) Durchgehender Kiel, stumpfer runder Vorsteven (OHNE Rammsporn!) & Schwanenhals-Heck (Cheniscus)
    keel_pts = [(0.0, keel_y(Z_STERN + (Z_BOW - Z_STERN) * (i / 18)) - 0.02, Z_STERN + (Z_BOW - Z_STERN) * (i / 18)) for i in range(19)]
    tube(hull, keel_pts, 0.048, 0.048, "Wood", "#52341b", sides=6, flat=0.65)

    # Stumpfer, runder Bug-Vorsteven (gerundet nach oben, kein Sporn!)
    bow_post = [
        (0.0, -0.02, Z_BOW - 0.06),
        (0.0, 0.24, Z_BOW + 0.02),
        (0.0, 0.52, Z_BOW + 0.04),
        (0.0, 0.74, Z_BOW + 0.02),
        (0.0, 0.80, Z_BOW - 0.01),
    ]
    tube(hull, bow_post, 0.052, 0.036, "Wood", "#6a4322", sides=8, steps=14, flat=0.72)

    # Schwanenhals-Heck (Cheniscus) — hochgezogener, nach innen gekrümmter Schwanenhals mit Kopf!
    stern_swan = [
        (0.0, 0.02, Z_STERN + 0.05),
        (0.0, 0.36, Z_STERN - 0.04),
        (0.0, 0.72, Z_STERN - 0.14),
        (0.0, 1.00, Z_STERN - 0.17),
        (0.0, 1.12, Z_STERN - 0.06),
        (0.0, 1.06, Z_STERN + 0.05),
        (0.0, 0.99, Z_STERN + 0.06),
    ]
    tube(hull, stern_swan, 0.056, 0.026, "Wood", "#734a26", sides=8, steps=22, flat=0.72)
    # Kleiner Schwanenkopf-Schnabel
    tube(hull, [(0.0, 1.01, Z_STERN + 0.05), (0.0, 0.97, Z_STERN + 0.11)], 0.022, 0.008, "Wood", "#875a31", sides=6)

    # 5) Hauptdeck (warme helle Planken für starken Kontrast aus der Vogelperspektive)
    def main_deck_pt(r, c):
        z = -0.68 + (0.86 - (-0.68)) * r
        b = max(0.02, half_beam(z) * 0.91 - wall_t)
        x = (c - 0.5) * 2.0 * b
        return (x, deck_y(z), z)

    grid(hull, 18, 8, main_deck_pt, "Wood", "#c99f6b", uv=lambda r, c: (r * 3.2, c * 2.2), flip=True)

    # Erhöhtes Vorschiff-Deck (Backdeck)
    def fore_deck_pt(r, c):
        z = 0.78 + (Z_BOW - 0.04 - 0.78) * r
        b = max(0.015, half_beam(z) * 0.90 - wall_t * 0.8)
        x = (c - 0.5) * 2.0 * b
        return (x, 0.42 + 0.08 * r, z)

    grid(hull, 6, 6, fore_deck_pt, "Wood", "#be925c", uv=lambda r, c: (r * 1.4, c * 1.4), flip=True)
    # Stirnwand unter Vorschiff-Deck
    box(hull, 0.0, 0.36, 0.78, half_beam(0.78) * 1.7, 0.14, 0.03, "Wood", "#7e532b")

    # Erhöhtes Achterdeck (Poop-Deck)
    def aft_deck_pt(r, c):
        z = Z_STERN + 0.05 + (-0.62 - (Z_STERN + 0.05)) * r
        b = max(0.015, half_beam(z) * 0.92 - wall_t * 0.8)
        x = (c - 0.5) * 2.0 * b
        return (x, 0.50 + 0.06 * (1.0 - r), z)

    grid(hull, 8, 6, aft_deck_pt, "Wood", "#be925c", uv=lambda r, c: (r * 1.6, c * 1.6), flip=True)
    # Stirnwand unter Achterdeck mit kleinem Niedergang & Treppe
    box(hull, 0.0, 0.41, -0.62, half_beam(-0.62) * 1.72, 0.22, 0.035, "Wood", "#7a5029")
    box(hull, 0.0, 0.38, -0.60, 0.14, 0.15, 0.02, "Wood", "#352110")  # Dunkle Türöffnung
    # Kleine Holztreppe Steuerbord zum Achterdeck
    for step in range(4):
        box(hull, 0.23, 0.32 + step * 0.048, -0.52 - step * 0.032, 0.12, 0.022, 0.036, "Wood", "#b0824e")
    # Geländer entlang der Achterdeck-Vorderkante
    box(hull, -0.14, 0.58, -0.63, 0.32, 0.024, 0.024, "Wood", "#9e6e3e")
    for px in (-0.28, -0.14, 0.0):
        box(hull, px, 0.54, -0.63, 0.022, 0.09, 0.022, "Wood", "#875a31")

    # 6) Kleine Holzkajüte am Heck (Deckhouse / Stern Cabin mit Satteldach)
    cab_z = -0.84
    cab_y = 0.52
    cab_w, cab_h, cab_d = 0.38, 0.24, 0.34
    # Kajüten-Wände (Seiten + Rückwand + offener Frontrahmen)
    box(hull, -cab_w * 0.5, cab_y + cab_h * 0.5, cab_z, 0.028, cab_h, cab_d, "Wood", "#98693b")
    box(hull, cab_w * 0.5, cab_y + cab_h * 0.5, cab_z, 0.028, cab_h, cab_d, "Wood", "#98693b")
    box(hull, 0.0, cab_y + cab_h * 0.5, cab_z - cab_d * 0.5, cab_w, cab_h, 0.028, "Wood", "#8c5f34")
    # Innenraum leicht abgedunkelt für Tiefe
    box(hull, 0.0, cab_y + cab_h * 0.45, cab_z - 0.02, cab_w - 0.06, cab_h - 0.04, cab_d - 0.06, "Wood", "#3e2714")
    # Frontpfosten
    for sx in (-cab_w * 0.46, -0.07, 0.07, cab_w * 0.46):
        box(hull, sx, cab_y + cab_h * 0.5, cab_z + cab_d * 0.48, 0.024, cab_h, 0.024, "Wood", "#7c512a")
    # Satteldach (zwei geneigte Dachflächen aus Holzbrettern)
    roof_y = cab_y + cab_h + 0.045
    box(hull, -cab_w * 0.28, roof_y, cab_z, cab_w * 0.62, 0.024, cab_d + 0.08, "Wood", "#b3834f", rot_z=0.34)
    box(hull, cab_w * 0.28, roof_y, cab_z, cab_w * 0.62, 0.024, cab_d + 0.08, "Wood", "#a87846", rot_z=-0.34)
    # Firstbalken
    box(hull, 0.0, roof_y + 0.048, cab_z, 0.036, 0.032, cab_d + 0.09, "Wood", "#734a26")

    # 7) Große Ladeluke (Cargo Hatch) + vordere Luke auf dem Hauptdeck
    # Haupt-Ladeluke hinter dem Hauptmast (deutlich sichtbar von oben!)
    hatch_z = -0.24
    box(hull, 0.0, 0.34, hatch_z, 0.34, 0.11, 0.42, "Wood", "#7e532b")  # Süllrand
    box(hull, 0.0, 0.40, hatch_z, 0.30, 0.026, 0.38, "Wood", "#b68854")  # Lukendeckel
    # Querleisten & Verzurrtaue auf der Ladeluke
    for dz in (-0.12, 0.0, 0.12):
        box(hull, 0.0, 0.415, hatch_z + dz, 0.31, 0.016, 0.026, "Wood", "#684221")
    for dx in (-0.09, 0.09):
        box(hull, dx, 0.416, hatch_z, 0.018, 0.016, 0.39, "Wood", "#c7b188")

    # Vordere kleine Gräting-Luke vor dem Mast
    box(hull, 0.0, 0.32, 0.40, 0.20, 0.06, 0.18, "Wood", "#7a5028")
    box(hull, 0.0, 0.352, 0.40, 0.16, 0.014, 0.14, "Wood", "#4a3019")

    # 8) Sichtbare Getreidesäcke (prall gefüllt, helles Sackleinen, auf beiden Deckseiten gestapelt!)
    sack_specs = [
        # Backbord-Stapel (hinten & Mitte)
        (-0.26, 0.33, -0.02, 0.15, 0.085, 0.12, 0.15, "#e0c794"),
        (-0.27, 0.33, -0.15, 0.15, 0.085, 0.12, -0.10, "#d4b982"),
        (-0.26, 0.40, -0.08, 0.14, 0.080, 0.11, 0.25, "#e6cf9e"),
        (-0.25, 0.33, -0.30, 0.14, 0.080, 0.12, 0.08, "#d9be89"),
        # Steuerbord-Stapel (Mitte & hinten)
        (0.26, 0.33, -0.04, 0.15, 0.085, 0.12, -0.18, "#dec490"),
        (0.27, 0.33, -0.17, 0.15, 0.085, 0.12, 0.12, "#d2b67f"),
        (0.26, 0.40, -0.10, 0.14, 0.080, 0.11, -0.22, "#e5cd9a"),
        # Extra Säcke auf der Ladeluke / daneben für starke Vogelperspektive
        (-0.24, 0.33, -0.44, 0.14, 0.080, 0.11, 0.30, "#d8bd87"),
        (0.24, 0.33, -0.34, 0.14, 0.080, 0.11, -0.12, "#e0c692"),
    ]
    for sx, sy, sz, w, h, d, ry, col in sack_specs:
        pillow_sack(hull, sx, sy, sz, w, h, d, ry, col)

    # 9) Römische Amphoren-Gestelle (Backbord & Steuerbord vor dem Mast)
    for side in (-1, 1):
        rx, rz = side * 0.25, 0.28
        # Kleines Holzgestell
        box(hull, rx, 0.34, rz, 0.18, 0.08, 0.22, "Wood", "#7c522b")
        for ax in (-0.045, 0.045):
            for az in (-0.06, 0.0, 0.06):
                amphora(hull, rx + ax, 0.30, rz + az, scale=0.82, color="#d9a17a")

    # 10) Holzfässer am Achterdeck-Schott
    barrel(hull, -0.20, 0.29, -0.52, r_mid=0.058, h=0.14, color="#8f5f35")
    barrel(hull, -0.09, 0.29, -0.53, r_mid=0.056, h=0.14, color="#84562f")

    # 11) Ankerwinde auf dem Vorschiff & zwei dunkle Eisenanker am runden Bug
    box(hull, -0.11, 0.36, 0.62, 0.03, 0.11, 0.05, "Wood", "#754c27")
    box(hull, 0.11, 0.36, 0.62, 0.03, 0.11, 0.05, "Wood", "#754c27")
    tube(hull, [(-0.13, 0.38, 0.62), (0.13, 0.38, 0.62)], 0.032, 0.032, "Wood", "#8e6036", sides=8)

    for side in (-1, 1):
        ax, ay, az = side * 0.24, 0.36, 0.96
        # Ankerschaft + gebogene Flunken + Querstock
        tube(hull, [(ax, ay + 0.10, az), (ax + side * 0.03, ay - 0.12, az + 0.02)], 0.012, 0.012, "Iron", "#4c5158", sides=6)
        tube(
            hull,
            [
                (ax + side * 0.03, ay - 0.05, az - 0.06),
                (ax + side * 0.03, ay - 0.13, az + 0.02),
                (ax + side * 0.03, ay - 0.05, az + 0.09),
            ],
            0.011,
            0.011,
            "Iron",
            "#4c5158",
            sides=5,
            steps=8,
        )
        tube(hull, [(ax, ay + 0.08, az - 0.05), (ax, ay + 0.08, az + 0.05)], 0.010, 0.010, "Wood", "#5d3b1e", sides=5)

    # 12) Zwei seitliche Steuerruder am Heck (Gubernacula — KEINE Ruderreihen an den Seiten!)
    for side in (-1, 1):
        # Ruderlager-Balken seitlich am Heck
        box(hull, side * 0.34, 0.50, -0.82, 0.10, 0.04, 0.06, "Wood", "#6b4422")
        top_pt = np.array((side * 0.32, 0.64, -0.76))
        neck_pt = np.array((side * 0.49, 0.10, -0.98))
        tip_pt = np.array((side * 0.56, -0.16, -1.08))
        tube(hull, [tuple(top_pt), tuple(neck_pt)], 0.020, 0.018, "Wood", "#926236", sides=6)
        steering_blade(hull, neck_pt, tip_pt, "#a47444")
        # Pinne (Quergriff innen)
        tube(hull, [tuple(top_pt), (side * 0.18, 0.66, -0.74)], 0.013, 0.011, "Wood", "#7f532b", sides=5)

    # 13) Hauptmast & schräger Bugmast (Artemon) + stehendes Gut (Takelage)
    mast_z = 0.08
    mast_top = (0.0, 2.02, mast_z)
    # Mastfuß-Verstärkung (Mastspur)
    box(hull, 0.0, 0.33, mast_z, 0.14, 0.10, 0.14, "Wood", "#6d4523")
    tube(hull, [(0.0, 0.28, mast_z), mast_top], 0.050, 0.028, "Wood", "#875930", sides=10)
    # Mastkorb / Topp-Beschlag
    tube(hull, [(0.0, 1.88, mast_z), (0.0, 1.94, mast_z)], 0.046, 0.042, "Wood", "#5e3c1f", sides=8)

    # Artemon-Bugmast: ragt markant schräg nach vorn über den stumpfen Bug hinaus!
    art_base = (0.0, 0.34, 0.66)
    art_tip = (0.0, 1.14, 1.66)
    tube(hull, [art_base, art_tip], 0.032, 0.018, "Wood", "#875930", sides=8)

    # Stehendes Gut: Stag, Achterstag, Wanten (auf beiden Seiten zum Schanzkleid)
    rope_col = "#9a825f"
    # Vorstag zum Bug & Artemon-Stag
    tube(hull, [(0.0, 1.88, mast_z), (0.0, 0.72, Z_BOW)], 0.008, 0.008, "Wood", rope_col, sides=4, caps=False)
    tube(hull, [(0.0, 1.84, mast_z), (0.0, 1.06, 1.56)], 0.006, 0.006, "Wood", rope_col, sides=4, caps=False)
    # Zwei Achterstagen zum Heck
    for side in (-1, 1):
        tube(hull, [(0.0, 1.86, mast_z), (side * 0.24, 0.56, -0.78)], 0.006, 0.006, "Wood", rope_col, sides=4, caps=False)
    # Wanten (4 Taue pro Seite + Webeleinen)
    for side in (-1, 1):
        for dz in (-0.18, -0.06, 0.06, 0.18):
            z_rail = mast_z + dz
            rx, ry, _ = hull_point(side, z_rail, 0.98)
            tube(hull, [(side * 0.02, 1.80, mast_z), (rx, ry, z_rail)], 0.006, 0.006, "Wood", rope_col, sides=4, caps=False)
        # Quersprossen (Ratlines) im unteren Drittel
        for frac in (0.14, 0.24, 0.34, 0.44):
            y_r = 0.42 + (1.80 - 0.42) * frac
            x_r = side * (half_beam(mast_z) * (1.0 - frac * 0.85))
            tube(hull, [(x_r, y_r, mast_z - 0.17 * (1 - frac * 0.7)), (x_r, y_r, mast_z + 0.17 * (1 - frac * 0.7))], 0.004, 0.004, "Wood", rope_col, sides=3, caps=False)
    # Artemon-Seitenstagen zum Bug
    for side in (-1, 1):
        tube(hull, [(0.0, 1.06, 1.56), (side * 0.22, 0.56, 0.96)], 0.005, 0.005, "Wood", rope_col, sides=3, caps=False)

    return hull


# ---------------------------------------------------------------- Segel (hell-ocker, ohne rote Streifen!)


def build_sail(name, width, height, belly, yard_r):
    """Verwittertes hell-ockerfarbenes Rahsegel ohne rote Kriegsstreifen; Ursprung an der Rah."""
    sail = Part(name)
    cols, rows = 24, 12

    def point(r, c):
        # Leicht nach unten verjüngt, voll im Wind gebläht
        x = (c - 0.5) * width * (1.0 - 0.06 * r)
        z = belly * math.sin(math.pi * min(1.0, r * 0.92 + 0.03)) * (0.38 + 0.62 * math.sin(math.pi * c))
        z += 0.010 * (math.sin(c * 12 * math.pi) ** 2) * math.sin(math.pi * r)
        lift = (r**2.8) * math.sin(math.pi * c) * height * 0.06
        return (x, -r * height + lift, z + yard_r)

    verts, uvs, faces = [], [], []
    for r in range(rows + 1):
        for c in range(cols + 1):
            verts.append(point(r / rows, c / cols))
            uvs.append((c / cols * 1.4, 1.0 - r / rows))
    for r in range(rows):
        for c in range(cols):
            i = r * (cols + 1) + c
            faces.append([i, i + cols + 1, i + cols + 2, i + 1])
    sail.add(verts, faces, uvs, "Sail", "#f3e6c8")

    # Rah (Yardarm) mit leichter Biegung
    half = width * 0.5 + 0.07
    tube(sail, [(-half, 0, 0), (0, 0.014, 0), (half, 0, 0)], yard_r * 0.65, yard_r * 0.65, "Wood", "#7c522d", sides=8)
    tube(sail, [(-half * 0.45, 0.007, 0), (0, 0.014, 0), (half * 0.45, 0.007, 0)], yard_r, yard_r, "Wood", "#7c522d", sides=8)

    # Saumtau rund um das Segel
    for edge in (lambda t: point(1, t), lambda t: point(t, 0), lambda t: point(t, 1)):
        tube(sail, [edge(k / 12) for k in range(13)], yard_r * 0.24, yard_r * 0.24, "Wood", "#987c56", sides=4, caps=False)

    return sail


# ---------------------------------------------------------------- Ablauf & Export

bpy.ops.wm.read_factory_settings(use_empty=True)

ATLAS = atlas_material()

# Hauptsegel (breit & voll) und Artemon-Bugsegel (markant vor dem stumpfen Bug)
parts = [
    build_hull(),
    build_sail("Sail", width=1.42, height=1.00, belly=0.32, yard_r=0.028),
    build_sail("Artemon", width=0.66, height=0.44, belly=0.16, yard_r=0.016),
]

for part in parts:
    part.build(ATLAS)

OUT.parent.mkdir(parents=True, exist_ok=True)
bpy.ops.export_scene.gltf(filepath=str(OUT), export_format="GLB", export_yup=True, export_animations=False)

tris = sum(len(f) - 2 for p in parts for f in p.faces)
print(f"Corbita exportiert -> Dreiecke: {tris}  Datei: {OUT.stat().st_size / 1024:.0f} KB  Pfad: {OUT}")
