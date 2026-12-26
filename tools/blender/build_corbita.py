"""Baut den römischen Getreidefrachter (Navis Oneraria Corbita) in Blender und exportiert assets/models/corbita.glb.

Aufruf (Blender 4.x/5.x headless) oder mit dem pip-Paket `bpy`:
    blender --background --python tools/blender/build_corbita.py
    python tools/blender/build_corbita.py

Design-Vorgaben (Abgrenzung zur Actuaria & Kriegsschiffen):
- Gedrungener, bauchiger Rumpf (ca. 2,7 : 1), hochbordig, rund hochgezogener Bug und Heck.
- Reines Segelschiff ohne Ruderreihen, nur zwei seitliche Steuerruder (Gubernacula) am Heck.
- Stumpfer Bug ohne Rammsporn, dafür schräg nach vorn ragendes Bugsegel (Artemon).
- Verwittertes, helles Segeltuch mit ockerfarbenen Reffbändern, ohne rote Kriegsstreifen.
- Schwanenhals-Heck (Cheniscus), Holzkajüte, verzurrte Ladeluke, Getreidesäcke, Amphoren
  und eine Goldtruhe (die Karawane bringt Getreide und Gold nach Ostia).
- Ein PBR-Texturatlas, 3 Draw-Calls (Hull, Sail, Artemon), Verschattung in den Vertexfarben.
- Spiel-Koordinaten: x = Backbord, y = oben, z = Bug (+z vorn, -z Heck), Wasserlinie y = 0.
"""

import math
import tempfile
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

OUT = Path(__file__).resolve().parents[2] / "assets" / "models" / "corbita.glb"
TMP = Path(tempfile.mkdtemp(prefix="corbita-tex-"))
RNG = np.random.default_rng(42)
SCALE = 0.92  # Baumaße -> Spielgröße

# ---------------------------------------------------------------- Textur-Atlas

TEX_H, TEX_W = 128, 512
PLANK_H = 256  # Plankenstreifen höher aufgelöst, sonst verschwimmen die Fugen


def noise(cells_y, cells_x, h=TEX_H, w=TEX_W):
    """Kachelbares Wertrauschen 0..1."""
    cells = RNG.random((cells_y, cells_x))
    y = np.arange(h) * cells_y / h
    x = np.arange(w) * cells_x / w
    y0, x0 = y.astype(int), x.astype(int)
    fy, fx = (y - y0)[:, None], (x - x0)[None, :]
    fy, fx = fy * fy * (3 - 2 * fy), fx * fx * (3 - 2 * fx)
    a = cells[np.ix_(y0, x0)]
    b = cells[np.ix_(y0, (x0 + 1) % cells_x)]
    c = cells[np.ix_((y0 + 1) % cells_y, x0)]
    d = cells[np.ix_((y0 + 1) % cells_y, (x0 + 1) % cells_x)]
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


def grain(h=TEX_H):
    return 0.90 + (noise(48, 6, h) - 0.5) * 0.16 + (noise(100, 16, h) - 0.5) * 0.12


def warm(v, g=0.97, b=0.92):
    return np.dstack([v, v * g, v * b])


def plank_texture(planks, seam):
    """`planks` Planken über die Streifenhöhe: eigene Helligkeit, versetzte Stöße, Holznägel."""
    v = grain(PLANK_H)
    edges = np.linspace(0, PLANK_H, planks + 1).astype(int)
    for i in range(planks):
        a, b = edges[i], edges[i + 1]
        joints = (np.array([0.0, 0.5]) + RNG.random() * 0.5) % 1.0 * TEX_W
        for j, x in enumerate(joints.astype(int)):
            span = (np.arange(TEX_W // 2) + x) % TEX_W
            v[a:b, span] *= 0.90 + RNG.random() * 0.16
        v[a : a + 2, :] *= seam
        v[a + 2, :] *= (1 + seam) / 2
        for x in joints.astype(int):
            v[a:b, [x % TEX_W, (x + 1) % TEX_W]] *= seam
            for dx in (-5, 5):
                for y in (a + (b - a) // 3, a + 2 * (b - a) // 3):
                    cols = [(x + dx) % TEX_W, (x + dx + 1) % TEX_W]
                    v[y : y + 3, cols] *= 0.6
    return warm(v)


def sail_texture():
    """Helles Tuch: senkrechte Bahnen, zwei ockerfarbene Reffbänder mit Bändseln, ockerner Saum."""
    y, x = np.mgrid[0:TEX_H, 0:TEX_W]
    v = 0.95 + (noise(6, 12) - 0.5) * 0.10 + (noise(30, 60) - 0.5) * 0.05
    for col in range(0, TEX_W, 64):
        v[:, col : col + 2] *= 0.84
    rgb = warm(v, 0.975, 0.90)
    ochre = np.array([0.88, 0.76, 0.54])
    for band in (38, 92):
        rgb[band : band + 6] *= ochre
        for col in range(32, TEX_W, 64):
            rgb[band - 11 : band, col : col + 3] *= 0.62
    hem = (x < 6) | (x >= TEX_W - 6) | (y < 5) | (y >= TEX_H - 5)
    rgb[hem] *= ochre
    return rgb


def burlap_texture():
    y, x = np.mgrid[0:TEX_H, 0:TEX_W]
    return warm(0.92 - ((x % 4 == 0) | (y % 4 == 0)) * 0.08 + (noise(12, 60) - 0.5) * 0.16, 0.96, 0.88)


def flat_texture(cy, cx, amount):
    v = 0.92 + (noise(cy, cx) - 0.5) * amount
    return np.dstack([v, v, v])


def coin_texture():
    """Münzhaufen: helle Scheiben mit dunklem Rand."""
    v = np.full((TEX_H, TEX_W), 0.62)
    y, x = np.mgrid[0:TEX_H, 0:TEX_W]
    for _ in range(260):
        cy, cx, r = RNG.random() * TEX_H, RNG.random() * TEX_W, 9 + RNG.random() * 3
        d = np.hypot((x - cx + TEX_W / 2) % TEX_W - TEX_W / 2, y - cy)
        shade = 0.84 + RNG.random() * 0.16
        v = np.where(d < r - 2, shade, np.where(d < r, 0.5, v))
    return np.dstack([v, v, v])


# Streifen im Atlas (unten -> oben): (Textur, Rauheit, Metall)
REGIONS = {
    "Hull": (lambda: plank_texture(8, 0.58), 0.82, 0.0),
    "Deck": (lambda: plank_texture(10, 0.66), 0.86, 0.0),
    "Wood": (lambda: warm(grain()), 0.80, 0.0),
    "Sail": (sail_texture, 0.93, 0.0),
    "Burlap": (burlap_texture, 0.95, 0.0),
    "Clay": (lambda: flat_texture(12, 40, 0.2), 0.78, 0.0),
    "Iron": (lambda: flat_texture(16, 80, 0.2), 0.55, 0.25),
    "Gold": (coin_texture, 0.36, 0.35),
}

# Farbwelt der Referenz (sRGB)
HULL, HULL_LOW, WALE = "#9c7350", "#6f5037", "#7d583a"
DECK, TRIM, FRAME, SPAR = "#b8926a", "#a9805a", "#80593a", "#8c6340"
DARK, ROPE = "#33241a", "#b39b74"
CLOTH, SACK, CLAY, IRON, GOLD = "#f6ecd6", "#c8ab78", "#b9643f", "#6c7178", "#ffcf4d"


def lin(hex_color):
    """sRGB-Hex nach linear (glTF-Farbraum)."""
    c = [int(hex_color[i : i + 2], 16) / 255 for i in (1, 3, 5)]
    return tuple(v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c)


def atlas_material():
    atlas = save_image("corbita_atlas", np.vstack([tex() for tex, _, _ in REGIONS.values()]))
    rows = [np.full((region_height(name) // 16, 8, 3), (1.0, rough, metal)) for name, (_, rough, metal) in REGIONS.items()]
    surface = save_image("corbita_orm", np.vstack(rows), "PNG")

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


def region_height(name):
    return PLANK_H if name in ("Hull", "Deck") else TEX_H


def atlas_uv(region, uv):
    names = list(REGIONS)
    start = sum(region_height(n) for n in names[: names.index(region)])
    v = min(1.0, max(0.0, uv[1]))
    return (uv[0], (start + 2 + v * (region_height(region) - 4)) / sum(map(region_height, names)))


# ---------------------------------------------------------------- Mesh-Sammler & Primitive


def vec(*p):
    return np.array(p, float)


def unit(v):
    return v / np.linalg.norm(v)


class Part:
    """Ein Blender-Mesh-Objekt, zusammengesetzt aus vielen Einzelteilen."""

    def __init__(self, name, origin=(0, 0, 0)):
        self.name, self.origin = name, origin
        self.verts, self.faces, self.uvs, self.cols = [], [], [], []

    def add(self, verts, faces, uvs, mat, color):
        base = len(self.verts)
        rgb = lin(color)
        self.verts += [tuple(v) for v in verts]
        for face in faces:
            self.faces.append([base + k for k in face])
            self.uvs.append([atlas_uv(mat, uvs[k]) for k in face])
            self.cols.append(rgb)

    def occlusion(self, mesh):
        """Umgebungsverschattung je Vertex (0..1); die offenere Flächenseite zählt."""
        tree = BVHTree.FromPolygons([v.co for v in mesh.vertices], [p.vertices for p in mesh.polygons])
        n = 28
        dirs = []
        for i in range(n):
            y = 1 - (i + 0.5) * 2 / n
            a = i * 2.399963
            r = math.sqrt(1 - y * y)
            dirs.append(Vector((r * math.cos(a), r * math.sin(a), y)))
        out = []
        for v in mesh.vertices:
            open_side = [0.0, 0.0]
            total = [1e-6, 1e-6]
            for d in dirs:
                dot = d.dot(v.normal)
                k = int(dot < 0)
                weight = abs(dot)
                total[k] += weight
                offset = v.normal * (0.004 if dot > 0 else -0.004)
                hit = tree.ray_cast(v.co + offset, d, 0.45)
                open_side[k] += weight * (1.0 if hit[0] is None else (hit[3] / 0.45) ** 0.8)
            out.append(max(open_side[0] / total[0], open_side[1] / total[1]))
        return out

    def build(self, material):
        mesh = bpy.data.meshes.new(self.name)
        # Spiel-Koordinaten (x, y_up, z_bow) -> Blender-Koordinaten (x, -z, y)
        mesh.from_pydata([(x * SCALE, -z * SCALE, y * SCALE) for x, y, z in self.verts], [], self.faces)
        mesh.materials.append(material)
        mesh.uv_layers.new(name="UVMap")
        mesh.color_attributes.new("Col", "BYTE_COLOR", "CORNER")
        uv, col = mesh.uv_layers["UVMap"], mesh.color_attributes["Col"]
        ao = self.occlusion(mesh)
        for poly, face_uv, rgb in zip(mesh.polygons, self.uvs, self.cols):
            poly.use_smooth = True
            for loop, vert, coord in zip(poly.loop_indices, poly.vertices, face_uv):
                uv.data[loop].uv = coord
                shade = 0.42 + 0.58 * ao[vert]
                col.data[loop].color = (*(c * shade for c in rgb), 1)
        obj = bpy.data.objects.new(self.name, mesh)
        x, y, z = self.origin
        obj.location = (x * SCALE, -z * SCALE, y * SCALE)
        bpy.context.scene.collection.objects.link(obj)
        return obj


def grid(part, rows, cols, point, mat, color, uv):
    verts = [point(r / rows, c / cols) for r in range(rows + 1) for c in range(cols + 1)]
    uvs = [uv(r / rows, c / cols) for r in range(rows + 1) for c in range(cols + 1)]
    w = cols + 1
    faces = [[i, i + w, i + w + 1, i + 1] for r in range(rows) for i in range(r * w, r * w + cols)]
    part.add(verts, faces, uvs, mat, color)


def spline(points, n):
    p = [vec(*q) for q in points]
    p = [2 * p[0] - p[1], *p, 2 * p[-1] - p[-2]]
    out = []
    for i in range(n + 1):
        t = i / n * (len(points) - 1)
        k = min(int(t), len(points) - 2)
        t -= k
        a, b, c, d = p[k : k + 4]
        out.append(0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t**3))
    return out


def tube(part, points, r0, r1=None, color=SPAR, mat="Wood", sides=6, steps=None, caps=True, flat=1.0):
    """Rundholz oder Tau entlang eines Pfads, Radius läuft von r0 nach r1."""
    path = spline(points, steps) if steps else [vec(*q) for q in points]
    n = len(path)
    r1 = r0 if r1 is None else r1
    verts, uvs, faces = [], [], []
    length, side = 0.0, None
    for i in range(n):
        d = unit(path[min(i + 1, n - 1)] - path[max(i - 1, 0)])
        if side is None:
            side = unit(np.cross(d, (1.0, 0, 0) if abs(d[0]) < 0.9 else (0, 1.0, 0)))
        side = unit(side - d * side.dot(d))  # verdrehungsfrei mitführen
        up = np.cross(d, side)
        r = r0 + (r1 - r0) * i / (n - 1)
        if i:
            length += np.linalg.norm(path[i] - path[i - 1])
        for k in range(sides + 1):
            a = k / sides * math.tau
            off = (side * math.cos(a) + up * math.sin(a)) * r
            off[0] *= flat
            verts.append(path[i] + off)
            uvs.append((length * 0.8, k / sides * 0.5))
    w = sides + 1
    for i in range(n - 1):
        faces += [[a, a + 1, a + w + 1, a + w] for a in range(i * w, i * w + sides)]
    if caps:
        for start in (0, (n - 1) * w):
            base = len(verts)
            verts += verts[start : start + sides]
            uvs += uvs[start : start + sides]
            faces.append(list(range(base, base + sides)))
    part.add(verts, faces, uvs, mat, color)


def rope(part, points, r=0.006, sag=0.0, color=ROPE):
    """Tau mit optionalem Durchhang."""
    if sag:
        a, b = vec(*points[0]), vec(*points[-1])
        points = [a + (b - a) * t - vec(0, sag * 4 * t * (1 - t), 0) for t in np.linspace(0, 1, 9)]
    tube(part, points, r, color=color, sides=3 if r < 0.0068 else 4, caps=False)


def solid(part, corners, color, mat="Wood"):
    """Sechsflächner aus 8 Ecken (unten 0-3, oben 4-7); Maserung läuft längs der langen Kante."""
    c = [vec(*p) for p in corners]
    shift = RNG.random()
    verts, uvs, faces = [], [], []
    for q in ((0, 1, 2, 3), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)):
        p = [c[k] for k in q]
        a, b = np.linalg.norm(p[1] - p[0]), np.linalg.norm(p[3] - p[0])
        lo = RNG.random() * 0.5
        uv = [(0, 0), (1, 0), (1, 1), (0, 1)]
        if a < b:
            uv, a, b = [(v, u) for u, v in uv], b, a
        span = 1.0 if mat != "Wood" else min(0.5, b * 4)
        lo = 0.0 if mat != "Wood" else lo
        base = len(verts)
        verts += p
        uvs += [(shift + u * a * 0.8, lo + v * span) for u, v in uv]
        faces.append([base, base + 1, base + 2, base + 3])
    part.add(verts, faces, uvs, mat, color)


def box(part, center, size, color, mat="Wood", rot_x=0.0, rot_y=0.0, rot_z=0.0):
    hx, hy, hz = (s * 0.5 for s in size)
    corners = []
    for y in (-hy, hy):
        for x, z in ((-hx, -hz), (hx, -hz), (hx, hz), (-hx, hz)):
            y1, z1 = y * math.cos(rot_x) - z * math.sin(rot_x), y * math.sin(rot_x) + z * math.cos(rot_x)
            x2, y2 = x * math.cos(rot_z) - y1 * math.sin(rot_z), x * math.sin(rot_z) + y1 * math.cos(rot_z)
            x3, z3 = x2 * math.cos(rot_y) + z1 * math.sin(rot_y), -x2 * math.sin(rot_y) + z1 * math.cos(rot_y)
            corners.append((center[0] + x3, center[1] + y2, center[2] + z3))
    solid(part, corners, color, mat)


def sweep(part, sections, color, mat="Wood", caps=True):
    """Balken mit eckigem Querschnitt: Liste von je 4 Eckpunkten, Kanten bleiben scharf."""
    for k in range(4):
        dist, verts, uvs = 0.0, [], []
        for i, s in enumerate(sections):
            if i:
                dist += np.linalg.norm(vec(*s[0]) - vec(*sections[i - 1][0]))
            verts += [s[k], s[(k + 1) % 4]]
            uvs += [(dist * 0.8, k * 0.2), (dist * 0.8, k * 0.2 + 0.25)]
        part.add(verts, [[2 * i, 2 * i + 1, 2 * i + 3, 2 * i + 2] for i in range(len(sections) - 1)], uvs, mat, color)
    if caps:
        for s in (sections[0], sections[-1]):
            part.add(s, [[0, 1, 2, 3]], [(0, 0), (0.1, 0), (0.1, 0.4), (0, 0.4)], mat, color)


def lathe(part, center, profile, color, mat, sides=10, top=None):
    """Drehkörper um die Hochachse; Profil = (y, Radius)."""
    x, y, z = center

    def point(r, c):
        h, rad = profile[round(r * (len(profile) - 1))]
        return (x + math.cos(c * math.tau) * rad, y + h, z + math.sin(c * math.tau) * rad)

    grid(part, len(profile) - 1, sides, point, mat, color, lambda r, c: (c * 0.5, r))
    if top:
        h, rad = profile[-1]
        rim = [(x + math.cos(k / sides * math.tau) * rad, y + h, z + math.sin(k / sides * math.tau) * rad) for k in range(sides)]
        part.add(rim, [list(range(sides))], [(0.2 + p[0] - x, 0.5 + (p[2] - z) * 4) for p in rim], mat, top)


def ball(part, center, size, color, mat="Wood", rows=6, cols=8):
    x, y, z = center

    def point(r, c):
        a, b = r * math.pi, c * math.tau
        return (x + math.sin(a) * math.cos(b) * size[0], y - math.cos(a) * size[1], z + math.sin(a) * math.sin(b) * size[2])

    grid(part, rows, cols, point, mat, color, lambda r, c: (c * 0.3, r * 0.5))


# ---------------------------------------------------------------- Ladung


def sack(part, x, y, z, turn=0.0, color=SACK, size=(0.17, 0.062, 0.105)):
    """Liegender Getreidesack: flaches Kissen mit eingezogenen Seiten und spitzen Zipfeln."""

    def point(r, c):
        lat, lon = (r - 0.5) * math.pi, c * math.tau
        cx, cz = math.cos(lon), math.sin(lon)
        square = (abs(cx) ** 5 + abs(cz) ** 5) ** (-1 / 5)
        lx = cx * square * math.cos(lat) ** 0.45 * size[0] / 2
        lz = cz * square * math.cos(lat) ** 0.45 * size[2] / 2
        ly = math.sin(lat) * size[1] / 2 * (1 - 0.25 * (abs(cx) * square * math.cos(lat)) ** 4)
        return (x + lx * math.cos(turn) + lz * math.sin(turn), y + size[1] / 2 + ly, z - lx * math.sin(turn) + lz * math.cos(turn))

    grid(part, 6, 12, point, "Burlap", color, lambda r, c: (c * 0.6, r))


def sack_pile(part, x, y, z, layers, turn=0.0):
    """Kreuzweise gestapelter Sackhaufen; `layers` = Säcke je Lage."""
    tints = (SACK, "#b99b69", "#d3b988")
    for level, count in enumerate(layers):
        for i in range(count):
            off = (i - (count - 1) / 2) * 0.108
            jitter = (RNG.random() - 0.5) * 0.16
            sack(part, x + off * math.sin(turn), y + level * 0.05, z + off * math.cos(turn), turn + jitter, tints[int(RNG.integers(3))])


def amphora(part, x, y, z, s=1.0, color=CLAY):
    profile = [(0.0, 0.008), (0.03, 0.022), (0.08, 0.044), (0.13, 0.050), (0.165, 0.040), (0.19, 0.018), (0.235, 0.017), (0.245, 0.026), (0.26, 0.024)]
    lathe(part, (x, y, z), [(h * s, r * s) for h, r in profile], color, "Clay", sides=9, top="#4a2a1c")
    for k in (-1, 1):
        handle = [(x + k * 0.016 * s, y + 0.228 * s, z), (x + k * 0.046 * s, y + 0.215 * s, z), (x + k * 0.038 * s, y + 0.165 * s, z)]
        tube(part, handle, 0.0065 * s, color=color, mat="Clay", sides=4, caps=False)


def amphora_rack(part, x, y, z):
    """Holzgestell mit sechs Amphoren."""
    w, d = 0.20, 0.27
    for ax in (-0.047, 0.047):
        for az in (-0.086, 0.0, 0.086):
            amphora(part, x + ax, y + 0.015, z + az, 0.92, CLAY if (ax > 0) == (az > 0) else "#c5744d")
    for sx in (-1, 1):
        for sz in (-1, 1):
            box(part, (x + sx * w / 2, y + 0.07, z + sz * d / 2), (0.018, 0.14, 0.018), FRAME)
        for h in (0.03, 0.115):
            box(part, (x + sx * w / 2, y + h, z), (0.012, 0.022, d), TRIM)
    for sz in (-1, 1):
        for h in (0.03, 0.115):
            box(part, (x, y + h, z + sz * d / 2), (w, 0.022, 0.012), TRIM)


def barrel(part, x, y, z, r=0.056, h=0.155):
    profile = [(0, r * 0.8), (h * 0.25, r * 0.95), (h * 0.5, r), (h * 0.75, r * 0.95), (h, r * 0.8)]
    lathe(part, (x, y, z), profile, "#9a7049", "Deck", sides=12, top="#7a5535")
    for f in (0.2, 0.8):
        ring = [(x + math.cos(a) * r * 0.95, y + h * f, z + math.sin(a) * r * 0.95) for a in np.linspace(0, math.tau, 13)]
        tube(part, ring, 0.006, color=IRON, mat="Iron", sides=4, caps=False)


def coil(part, x, y, z, r=0.07):
    """Aufgeschossenes Tau."""
    pts = [(x + math.cos(a) * r * (1 - a / 60), y + 0.008 + a * 0.0010, z + math.sin(a) * r * (1 - a / 60)) for a in np.linspace(0, math.tau * 4, 41)]
    rope(part, pts, 0.008)


def gold_chest(part, x, y, z):
    """Offene Truhe mit Münzen: das Gold für die Staatskasse."""
    w, h, d = 0.21, 0.085, 0.13
    box(part, (x, y + h / 2, z), (w, h, d), "#7b4f2c")
    box(part, (x, y + h + 0.045, z - d / 2 - 0.022), (w, 0.095, 0.02), "#8a5b34", rot_x=-0.35)
    for sx in (-0.075, 0.0, 0.075):
        box(part, (x + sx, y + h / 2, z), (0.016, h + 0.004, d + 0.006), IRON, "Iron")
        box(part, (x + sx, y + h + 0.045, z - d / 2 - 0.022), (0.016, 0.098, 0.026), IRON, "Iron", rot_x=-0.35)

    def heap(r, c):
        a, rad = c * math.tau, 1 - r
        return (x + math.cos(a) * rad * w * 0.46, y + h + 0.004 + 0.042 * math.cos(rad * math.pi / 2), z + math.sin(a) * rad * d * 0.44)

    grid(part, 3, 12, heap, "Gold", GOLD, lambda r, c: (c * 0.5, r))


# ---------------------------------------------------------------- Rumpfform

KEEL_Y = -0.26
HALF_BEAM = 0.485


def smooth(x, a, b):
    t = min(1.0, max(0.0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)


def sheer(t):
    """Relingshöhe über die Länge (t = -1 Heck .. +1 Bug)."""
    return 0.43 + 0.17 * smooth(t, 0.25, 1.05) + 0.31 * smooth(-t, 0.22, 1.05)


def ends(v):
    """Heck- und Bugprofil: rund aus dem flachen Kiel hochgezogen."""
    arc = max(0.0, 1 - (1 - v) ** 2)
    return -(0.56 + 0.72 * arc**0.62), 0.78 + 0.50 * arc**0.5


def hull_point(side, t, v):
    """Außenhaut: t = -1 Heck .. +1 Bug, v = 0 Kiel .. 1 Reling."""
    stern, bow = ends(v)
    z = stern + (bow - stern) * (t + 1) / 2
    y = KEEL_Y + (sheer(t) - KEEL_Y) * v
    # Runder Spant: schnell voll, größte Breite über der Wasserlinie, oben leicht eingezogen
    low = min(1.0, v / 0.62)
    section = (1 - (1 - low) ** 2.3) ** 0.62 * (1 - 0.07 * max(0.0, (v - 0.62) / 0.38) ** 2)
    power, full = (2.7, 0.52) if t > 0 else (2.4, 0.62)
    plan = max(0.0, 1 - abs(t) ** power) ** (full + 0.35 * (1 - low))
    return vec(side * (0.018 + HALF_BEAM * section * plan), y, z)


def locate(z, y):
    """Rumpfparameter (t, v) zu einer Position in der Seitenansicht."""
    t, v = z / 1.3, 0.8
    for _ in range(30):
        v = min(1.0, max(0.0, (y - KEEL_Y) / (sheer(t) - KEEL_Y)))
        stern, bow = ends(v)
        t = min(1.0, max(-1.0, 2 * (z - stern) / (bow - stern) - 1))
    return t, v


def at(side, z, y, out=0.0):
    """Punkt auf der Außenhaut bei (z, y), um `out` nach außen versetzt."""
    p = hull_point(side, *locate(z, y))
    return p + vec(side * out, 0, 0)


def rail(side, z, out=0.0):
    t = 0.0
    stern, bow = ends(1.0)
    t = 2 * (z - stern) / (bow - stern) - 1
    return hull_point(side, t, 1.0) + vec(side * out, 0, 0)


def stations(n, limit=1.0):
    """Zu Bug und Heck hin dichter werdende Spanten."""
    return [math.sin(x * math.pi / 2) * limit for x in np.linspace(-1, 1, n + 1)]


MAIN_DECK, FORE_DECK, POOP_DECK = 0.27, 0.41, 0.52
POOP_Z, FORE_Z = -0.66, 0.84
MAST_Z = 0.08
YARD_Y = 1.76


def shell(hull):
    # Außenhaut in drei Plankengängen; die Nähte liegen unter den Berghölzern
    n = 40
    ts = stations(n)
    for v0, v1, rows, color, u0, u1 in ((0.0, 0.42, 9, HULL_LOW, 0, 0.62), (0.42, 0.74, 5, HULL, 0.125, 0.75), (0.74, 1.0, 4, HULL, 0.25, 0.75)):
        for side in (-1, 1):

            def point(r, c, s=side):
                w = c**1.5 if v0 == 0 else c  # Kimm feiner auflösen
                return hull_point(s, ts[round(r * n)], v0 + (v1 - v0) * w)

            grid(hull, n, rows, point, "Hull", color, lambda r, c: (ts[round(r * n)] * 0.9, u0 + (u1 - u0) * c))

    # Innenseite des Schanzkleids
    inner = stations(32, 0.985)
    for side in (-1, 1):

        def inside(r, c, s=side):
            t = inner[round(r * 32)]
            p = hull_point(s, t, 1.0)
            low = max(0.0, (0.24 - KEEL_Y) / (sheer(t) - KEEL_Y))
            p = hull_point(s, t, low + (1 - low) * c)
            p[0] = s * max(0.004, abs(p[0]) - 0.034)
            return p

        grid(hull, 32, 3, inside, "Hull", FRAME, lambda r, c: (r * 1.8, c * 0.5))

        # Schandeckel als kräftiger Balken
        cap = []
        for t in stations(36):
            p = hull_point(side, t, 1.0)
            outer, inn = side * (abs(p[0]) + 0.016), side * max(0.0, abs(p[0]) - 0.046)
            cap.append([(outer, p[1] - 0.012, p[2]), (outer, p[1] + 0.022, p[2]), (inn, p[1] + 0.022, p[2]), (inn, p[1] - 0.012, p[2])])
        sweep(hull, cap, TRIM)

        # Berghölzer laufen bis in Vor- und Achtersteven durch
        for v, h in ((0.42, 0.017), (0.58, 0.014), (0.74, 0.017)):
            wale = []
            for t in stations(32):
                p = hull_point(side, t, v)
                wale.append([(p[0] - side * 0.01, p[1] - h, p[2]), (p[0] + side * 0.018, p[1] - h, p[2]), (p[0] + side * 0.018, p[1] + h, p[2]), (p[0] - side * 0.01, p[1] + h, p[2])])
            sweep(hull, wale, WALE)

        # Auflanger außen (senkrechte Leisten) und Speigatten im obersten Plankengang
        for i, z in enumerate(np.linspace(-0.52, 0.74, 8)):
            t = 2 * (z - ends(1)[0]) / (ends(1)[1] - ends(1)[0]) - 1
            slats = []
            for v in (0.75, 0.87, 0.99):
                p = hull_point(side, t, v)
                slats.append([(p[0], p[1], z - 0.012), (p[0] + side * 0.013, p[1], z - 0.012), (p[0] + side * 0.013, p[1], z + 0.012), (p[0], p[1], z + 0.012)])
            sweep(hull, slats, FRAME)
            if i < 7:
                p = at(side, z + 0.09, 0.335)
                box(hull, p, (0.012, 0.022, 0.055), DARK)

        # Spanten innen am Schanzkleid
        for z in np.linspace(-0.56, 0.76, 11):
            top, bottom = rail(side, z), at(side, z, MAIN_DECK)
            x0, x1 = abs(bottom[0]) - 0.046, abs(top[0]) - 0.046
            y = (MAIN_DECK + top[1]) / 2
            box(hull, (side * (x0 + x1) / 2, y, z), (0.028, top[1] - MAIN_DECK, 0.026), WALE)

    # Kiel, Vorsteven und Achtersteven als ein durchgehender Balken
    path = [vec(0, KEEL_Y + (sheer(-1) - KEEL_Y) * v, ends(v)[0]) for v in np.linspace(1, 0, 15) ** 1.6]
    path += [vec(0, KEEL_Y + (sheer(1) - KEEL_Y) * v, ends(v)[1]) for v in np.linspace(0, 1, 15) ** 1.6]
    path.append(path[-1] + vec(0, 0.055, 0.004))
    sections = []
    for i, p in enumerate(path):
        d = unit(path[min(i + 1, len(path) - 1)] - path[max(i - 1, 0)])
        out = vec(0, -d[2], d[1])  # vom Rumpf weg
        a, b = p - out * 0.03, p + out * 0.034
        sections.append([a - vec(0.03, 0, 0), a + vec(0.03, 0, 0), b + vec(0.03, 0, 0), b - vec(0.03, 0, 0)])
    sweep(hull, sections, WALE)


def swan_neck(hull):
    """Cheniscus: Achtersteven wächst in einen nach vorn gebogenen Schwanenhals mit Kopf."""
    y, z = sheer(-1), ends(1)[0]
    neck = [(0, y - 0.27, z + 0.045), (0, y + 0.10, z - 0.045), (0, y + 0.30, z - 0.035), (0, y + 0.425, z + 0.045), (0, y + 0.44, z + 0.135), (0, y + 0.36, z + 0.195), (0, y + 0.29, z + 0.200)]
    tube(hull, neck, 0.050, 0.027, SPAR, sides=10, steps=26)
    head = vec(0, y + 0.275, z + 0.203)
    ball(hull, head, (0.031, 0.046, 0.036), SPAR)
    tube(hull, [head - vec(0, 0.02, -0.006), head - vec(0, 0.115, -0.034)], 0.024, 0.007, TRIM, sides=6, flat=0.8)
    for s in (-1, 1):
        ball(hull, head + vec(s * 0.028, 0.004, 0.008), (0.006, 0.008, 0.008), DARK)
    for k in range(4):  # Taubund am Halsansatz
        h = 0.10 + k * 0.016
        ring = [(math.cos(a) * 0.052, y + h, z - 0.045 + math.sin(a) * 0.052) for a in np.linspace(0, math.tau, 13)]
        rope(hull, ring, 0.0095)


def decks(hull):
    def deck(y, z0, z1, rows, rise=0.0):
        def point(r, c):
            z = z0 + (z1 - z0) * r
            h = y + rise * r
            half = max(0.004, abs(at(1, z, h)[0]) - 0.03)
            return ((c * 2 - 1) * half, h, z)

        grid(hull, rows, 6, point, "Deck", DECK, lambda r, c: (r * abs(z1 - z0) * 0.8, 0.5 + (point(r, c)[0]) * 0.98))

    deck(MAIN_DECK, POOP_Z, FORE_Z, 14)
    deck(FORE_DECK, FORE_Z, 1.21, 8)
    deck(POOP_DECK, POOP_Z, -1.25, 10, 0.03)

    # Schotten unter Back und Achterdeck, darüber je ein Deckbalken
    for z, y in ((FORE_Z, FORE_DECK), (POOP_Z, POOP_DECK)):
        half = abs(at(1, z, y)[0]) - 0.03
        low = abs(at(1, z, MAIN_DECK)[0]) - 0.03
        sign = 1 if z > 0 else -1
        a, b = z, z + sign * 0.02
        solid(hull, [(-low, MAIN_DECK, a), (low, MAIN_DECK, a), (low, MAIN_DECK, b), (-low, MAIN_DECK, b), (-half, y, a), (half, y, a), (half, y, b), (-half, y, b)], HULL, "Hull")
        box(hull, (0, y - 0.004, z - sign * 0.008), (half * 2, 0.034, 0.036), FRAME)

    # Niedergang und Treppe (Backbord)
    front = POOP_Z + 0.004
    box(hull, (0.02, 0.375, front), (0.13, 0.21, 0.012), DARK)
    for x in (-0.05, 0.09):
        box(hull, (x, 0.375, front + 0.004), (0.018, 0.22, 0.02), FRAME)
    for i in range(5):
        h = (i + 1) * 0.045
        box(hull, (0.245, MAIN_DECK + h - 0.01, POOP_Z + 0.185 - i * 0.036), (0.13, 0.018, 0.045), DECK)
    for x in (0.178, 0.312):
        box(hull, (x, 0.38, POOP_Z + 0.105), (0.016, 0.045, 0.31), FRAME, rot_x=0.90)

    # Reling: quer vor dem Achterdeck (mit Lücke für die Treppe) und beidseits nach achtern
    top = POOP_DECK + 0.125
    half = abs(at(1, POOP_Z, POOP_DECK)[0]) - 0.03
    box(hull, ((0.17 - half) / 2, top, POOP_Z), (0.17 + half, 0.022, 0.028), TRIM)
    for x in np.linspace(-half + 0.02, 0.165, 6):
        box(hull, (x, POOP_DECK + 0.06, POOP_Z), (0.018, 0.12, 0.018), FRAME)
    for side in (-1, 1):
        bar = []
        for z in np.linspace(POOP_Z + 0.01, -1.16, 9):
            p = rail(side, z, -0.016)
            bar.append([(p[0] - 0.012, p[1] + 0.105, z), (p[0] + 0.012, p[1] + 0.105, z), (p[0] + 0.012, p[1] + 0.125, z), (p[0] - 0.012, p[1] + 0.125, z)])
            box(hull, (p[0], p[1] + 0.06, z), (0.018, 0.10, 0.018), FRAME)
        sweep(hull, bar, TRIM)


def cabin(hull):
    """Kleine Heckkajüte mit offener Vorlaube und Bretterdach."""
    y, z0, z1, w, h = POOP_DECK + 0.01, -1.07, -0.88, 0.17, 0.27
    solid(hull, [(-w, y, z0), (w, y, z0), (w, y, z1), (-w, y, z1), (-w, y + h, z0), (w, y + h, z0), (w, y + h, z1), (-w, y + h, z1)], HULL, "Hull")
    for z, sign in ((z0, -1), (z1, 1)):
        ridge = y + h + 0.085
        solid(hull, [(-w, y + h, z), (w, y + h, z), (w, y + h, z - sign * 0.02), (-w, y + h, z - sign * 0.02), (-0.01, ridge, z), (0.01, ridge, z), (0.01, ridge, z - sign * 0.02), (-0.01, ridge, z - sign * 0.02)], HULL)
    for s in (-1, 1):  # Seitenfenster mit Rahmen
        box(hull, (s * w, y + 0.165, -0.975), (0.010, 0.085, 0.085), FRAME)
        box(hull, (s * (w + 0.003), y + 0.165, -0.975), (0.010, 0.060, 0.060), DARK)
    box(hull, (0, y + 0.105, z1 + 0.002), (0.10, 0.21, 0.010), DARK)
    porch = -0.735
    for s in (-1, 1):
        for z in (z0, z1, porch):
            box(hull, (s * w, y + h / 2, z), (0.024, h, 0.024), FRAME)
        box(hull, (s * w, y + h, (z0 + porch) / 2), (0.024, 0.024, porch - z0 + 0.03), FRAME)
        box(hull, (s * w, y + 0.075, (z1 + porch) / 2), (0.014, 0.016, porch - z1), TRIM)
    box(hull, (0, y + h, porch), (2 * w, 0.024, 0.024), FRAME)
    # Dach: zwei Bretterflächen, First längs
    a, b = z0 - 0.04, porch + 0.05
    for s in (-1, 1):
        ridge, eave = y + h + 0.105, y + h - 0.012
        over = w + 0.055
        solid(hull, [(0, ridge - 0.02, a), (s * over, eave - 0.02, a), (s * over, eave - 0.02, b), (0, ridge - 0.02, b), (0, ridge, a), (s * over, eave, a), (s * over, eave, b), (0, ridge, b)], "#bd9468", "Deck")
        for f in (0.36, 0.72):  # aufgenagelte Leisten
            box(hull, (s * over * f, ridge + (eave - ridge) * f + 0.006, (a + b) / 2), (0.016, 0.012, b - a), FRAME, rot_z=-s * 0.47)
    box(hull, (0, y + h + 0.108, (a + b) / 2), (0.034, 0.020, b - a + 0.02), FRAME)


def deck_gear(hull):
    y = MAIN_DECK
    # Große Ladeluke hinter dem Mast: Süll, Bretterdeckel, kreuzweise verzurrt
    hz, hw, hd = -0.27, 0.36, 0.46
    box(hull, (0, y + 0.035, hz), (hw, 0.07, hd), FRAME)
    box(hull, (0, y + 0.078, hz), (hw - 0.03, 0.022, hd - 0.03), TRIM, "Deck")
    for dz in (-0.17, 0.0, 0.17):
        box(hull, (0, y + 0.093, hz + dz), (hw - 0.02, 0.014, 0.026), FRAME)
    top = y + 0.103
    for x in (-0.105, 0.105):
        rope(hull, [(x, y, hz + hd / 2 + 0.01), (x, top, hz + hd / 2 - 0.01), (x, top, hz - hd / 2 + 0.01), (x, y, hz - hd / 2 - 0.01)], 0.007)

    # Vordere Luke mit Gräting
    gz = 0.50
    box(hull, (0, y + 0.02, gz), (0.24, 0.04, 0.21), FRAME)
    box(hull, (0, y + 0.036, gz), (0.20, 0.012, 0.17), DARK)
    for x in np.linspace(-0.08, 0.08, 5):
        box(hull, (x, y + 0.044, gz), (0.012, 0.010, 0.175), TRIM)
    for z in np.linspace(-0.066, 0.066, 4):
        box(hull, (0, y + 0.046, gz + z), (0.205, 0.010, 0.012), TRIM)

    # Ladung: Getreidesäcke, Amphoren, Gold
    sack_pile(hull, -0.315, y, -0.08, (3, 3, 2))
    sack_pile(hull, 0.315, y, -0.08, (3, 3, 2))
    sack_pile(hull, -0.305, y, -0.43, (2, 2))
    sack_pile(hull, 0.300, y, 0.62, (2, 1), 0.2)
    sack_pile(hull, -0.300, y, 0.62, (2, 1), -0.2)
    for side in (-1, 1):
        amphora_rack(hull, side * 0.325, y, 0.33)
    gold_chest(hull, 0.0, y + 0.10, hz + 0.045)
    barrel(hull, -0.285, y, -0.60)
    barrel(hull, -0.165, y, -0.60)
    coil(hull, 0.335, y, -0.40, 0.062)

    # Ankerwinde, Taurolle und Poller auf dem Vorschiff
    wz = 0.735
    for s in (-1, 1):
        box(hull, (s * 0.115, y + 0.055, wz), (0.026, 0.11, 0.07), FRAME)
    tube(hull, [(-0.155, y + 0.085, wz), (0.155, y + 0.085, wz)], 0.024, color=SPAR, sides=8)
    wraps = [(x, y + 0.085 + math.cos(a) * 0.032, wz + math.sin(a) * 0.032) for x, a in zip(np.linspace(-0.05, 0.05, 43), np.linspace(0, math.tau * 6, 43))]
    rope(hull, wraps, 0.0085)
    for side in (-1, 1):
        for x, z in ((0.20, 0.90), (0.145, 0.99)):
            lathe(hull, (side * x, FORE_DECK, z), [(0, 0.020), (0.07, 0.020), (0.072, 0.027), (0.092, 0.027)], SPAR, "Wood", 8, top=TRIM)
        coil(hull, side * 0.085, FORE_DECK, 0.935, 0.036)


def anchors(hull):
    """Eisenanker mit Holzstock an beiden Bugseiten, dazu Klüsen mit Ankertau."""
    for side in (-1, 1):
        base = at(side, 0.99, 0.30)
        fwd = unit(at(side, 1.04, 0.30) - at(side, 0.94, 0.30))
        up = unit(at(side, 0.99, 0.36) - at(side, 0.99, 0.22))
        out = unit(np.cross(up, fwd))
        out = out if out[0] * side > 0 else -out

        def p(a, b, n=0.036):
            return base + fwd * a + up * b + out * n

        tube(hull, [p(0, 0.13), p(0, -0.115)], 0.0105, 0.013, IRON, "Iron", sides=6)
        tube(hull, [p(-0.085, -0.035), p(-0.055, -0.09), p(0, -0.12), p(0.055, -0.09), p(0.085, -0.035)], 0.0105, color=IRON, mat="Iron", sides=6, steps=10)
        for k in (-1, 1):
            tip, a, b, c = p(k * 0.092, -0.012), p(k * 0.108, -0.048), p(k * 0.060, -0.040), p(k * 0.085, -0.045, 0.054)
            hull.add([tip, a, c, tip, c, b, a, b, c], [[0, 1, 2], [3, 4, 5], [6, 7, 8]], [(0, 0.2)] * 9, "Iron", IRON)
        tube(hull, [p(-0.07, 0.10), p(0.07, 0.10)], 0.013, color=FRAME, sides=6)
        rope(hull, [p(0, 0.13), rail(side, 0.965, 0.02) + vec(0, 0.02, 0), rail(side, 0.95, -0.07) + vec(0, 0.02, 0)], 0.008)
        # Klüse
        c = at(side, 1.13, 0.30)
        f = unit(at(side, 1.17, 0.30) - at(side, 1.09, 0.30))
        u = unit(at(side, 1.13, 0.35) - at(side, 1.13, 0.25))
        n = np.cross(u, f)
        n = unit(n if n[0] * side > 0 else -n)
        ring = [c + n * 0.008 + (f * math.cos(a) + u * math.sin(a)) * 0.030 for a in np.linspace(0, math.tau, 13)]
        tube(hull, ring, 0.008, color=IRON, mat="Iron", sides=5, caps=False)
        hull.add(ring[:-1], [list(range(12))], [(0, 0.2)] * 12, "Wood", DARK)
        rope(hull, [c + n * 0.01, c + n * 0.035 - u * 0.04 - f * 0.05, p(0, 0.125, 0.045)], 0.007)


def steering_oars(hull):
    """Zwei seitliche Steuerruder: breites Blatt längs zur Fahrtrichtung, Lagerblock an der Reling."""
    for side in (-1, 1):
        mount = rail(side, -0.86, 0.035)
        top = mount + vec(-side * 0.05, 0.27, 0.16)
        neck = mount + vec(side * 0.055, -0.36, -0.20)
        tip = neck + (neck - mount) * 0.92
        box(hull, mount + vec(-side * 0.005, -0.03, 0), (0.11, 0.075, 0.10), FRAME)
        tube(hull, [top, neck, neck + (tip - neck) * 0.8], 0.019, 0.015, SPAR, sides=7)
        tube(hull, [top - vec(0, 0.02, 0), top + vec(-side * 0.17, 0.02, 0.015)], 0.011, color=TRIM, sides=5)
        for k in (-0.02, 0.0, 0.02):
            c = mount + vec(0, 0.045 + k * 0.7, k * 0.4 + 0.02)
            ring = [c + vec(math.cos(a) * 0.030, 0, math.sin(a) * 0.032) for a in np.linspace(0, math.tau, 9)]
            rope(hull, ring, 0.007)
        d = tip - neck
        wide = unit(np.cross(d, (1.0, 0, 0)))
        thick = unit(np.cross(wide, d))
        blade = []
        for f, w in ((0.0, 0.018), (0.18, 0.050), (0.55, 0.074), (0.92, 0.082), (1.0, 0.066)):
            c = neck + d * f
            blade.append([c + wide * w - thick * 0.007, c + wide * w + thick * 0.007, c - wide * w + thick * 0.007, c - wide * w - thick * 0.007])
        sweep(hull, blade, TRIM)


def deadeye(hull, p):
    ball(hull, p, (0.014, 0.021, 0.019), FRAME, rows=4, cols=6)


def rigging(hull):
    y = MAIN_DECK
    # Mast mit Mastbank und Taubändern
    box(hull, (0, y + 0.03, MAST_Z), (0.15, 0.06, 0.15), FRAME)
    for sx in (-1, 1):
        for sz in (-1, 1):
            box(hull, (sx * 0.085, y + 0.06, MAST_Z + sz * 0.085), (0.024, 0.12, 0.024), FRAME)
    for s in (-1, 1):
        box(hull, (s * 0.085, y + 0.105, MAST_Z), (0.022, 0.022, 0.22), TRIM)
        box(hull, (0, y + 0.105, MAST_Z + s * 0.085), (0.22, 0.022, 0.022), TRIM)
    tube(hull, [(0, y, MAST_Z), (0, 2.08, MAST_Z)], 0.040, 0.022, SPAR, sides=10)
    ball(hull, (0, 2.08, MAST_Z), (0.024, 0.022, 0.024), SPAR)
    for h, r in ((0.52, 0.040), (1.68, 0.030), (1.86, 0.028), (1.98, 0.026)):
        for k in range(3):
            ring = [(math.cos(a) * r, h + k * 0.014, MAST_Z + math.sin(a) * r) for a in np.linspace(0, math.tau, 11)]
            rope(hull, ring, 0.008)

    # Artemon-Spiere: schräg über den stumpfen Bug hinaus
    foot, tip = vec(0, 0.40, 0.88), vec(0, 1.07, 1.80)
    tube(hull, [foot, tip], 0.030, 0.017, SPAR, sides=8)
    box(hull, (0, FORE_DECK + 0.02, 0.88), (0.10, 0.06, 0.07), FRAME)
    bow = foot + (tip - foot) * 0.44
    for k in range(4):
        c = bow + vec(0, k * 0.010, k * 0.0137)
        rope(hull, [c + vec(math.cos(a) * 0.036, math.sin(a) * 0.036, 0) for a in np.linspace(0, math.tau, 11)], 0.008)

    # Wanten: Rüste außenbords, Jungfern mit Taljereep, Webeleinen
    for side in (-1, 1):
        zs = (-0.24, -0.14, -0.04, 0.06)
        head = vec(side * 0.022, 1.88, MAST_Z)
        for z in np.linspace(-0.30, 0.12, 5)[:-1]:
            a, b = at(side, z, 0.375), at(side, z + 0.105, 0.375)
            o = vec(side * 0.050, 0, 0)
            solid(hull, [a - vec(0, 0.012, 0), a + o - vec(0, 0.012, 0), b + o - vec(0, 0.012, 0), b - vec(0, 0.012, 0), a + vec(0, 0.012, 0), a + o + vec(0, 0.012, 0), b + o + vec(0, 0.012, 0), b + vec(0, 0.012, 0)], FRAME)
        lines = []
        for z in zs:
            low = at(side, z, 0.375, 0.042) + vec(0, 0.030, 0)
            up = low + (head - low) * 0.115
            tube(hull, [low - vec(0, 0.03, 0), at(side, z, 0.24, 0.012)], 0.006, color=IRON, mat="Iron", sides=4)
            deadeye(hull, low)
            deadeye(hull, up)
            for dz in (-0.010, 0.010):
                rope(hull, [low + vec(0, 0, dz), up + vec(0, 0, dz)], 0.0045)
            rope(hull, [up, head], 0.0065)
            lines.append((up, head))
        for f in np.linspace(0.10, 0.62, 7):
            rope(hull, [a + (b - a) * f for a, b in lines], 0.0035)

    # Vorstag mit Talje, Achterstagen
    top = vec(0, 1.93, MAST_Z)
    stay = vec(0, 0.62, 1.17)
    block = stay + (top - stay) * 0.14
    rope(hull, [top, block], 0.0085)
    deadeye(hull, block)
    for x in (-0.028, 0, 0.028):
        rope(hull, [block, stay + vec(x, -0.06, 0)], 0.005)
    rope(hull, [top - vec(0, 0.04, 0), tip - vec(0, 0.05, 0.06)], 0.0055)
    for side in (-1, 1):
        rope(hull, [top, rail(side, -0.56, -0.02)], 0.0065)

    # Toppnanten, Brassen (Rahnock -> Achterdeck) und Schoten des Hauptsegels
    for side in (-1, 1):
        nock = vec(side * 0.70, YARD_Y, MAST_Z + 0.05)
        for f in (0.52, 1.0):
            rope(hull, [vec(0, 2.05, MAST_Z), vec(nock[0] * f, YARD_Y + 0.02, nock[2])], 0.005)
        end = rail(side, -0.75, -0.02) + vec(0, 0.11, 0)
        mid = nock + (end - nock) * 0.22
        rope(hull, [nock, end], 0.0055, sag=0.03)
        deadeye(hull, mid - vec(0, 0.02, 0))
        clew = vec(side * 0.655, YARD_Y - 0.955, MAST_Z + 0.13)
        rope(hull, [clew, rail(side, -0.45, -0.01) + vec(0, 0.02, 0)], 0.006, sag=0.06)
        # Artemon: Brassen/Schoten zur Bugreling
        rope(hull, [(side * 0.32, ARTEMON[1], ARTEMON[2]), rail(side, 0.92) + vec(0, 0.02, 0)], 0.005, sag=0.02)
        rope(hull, [(side * 0.29, ARTEMON[1] - 0.405, ARTEMON[2] + 0.04), rail(side, 1.12) + vec(0, 0.02, 0)], 0.005, sag=0.05)


# ---------------------------------------------------------------- Segel

ARTEMON = (0.0, 0.945, 1.665)


def build_sail(name, origin, width, height, belly, yard_r):
    """Geblähtes Rahsegel; Ursprung an der Rah, damit das Spiel es dort drehen und blähen kann."""
    sail = Part(name, origin)

    def point(r, c):
        x = (c - 0.5) * width * (0.95 + 0.05 * r + 0.03 * math.sin(math.pi * r))
        z = belly * math.sin(math.pi * min(1.0, 0.04 + r * 0.86)) ** 0.8 * (0.30 + 0.70 * math.sin(math.pi * c) ** 0.8)
        z += belly * 0.05 * math.cos(c * 16 * math.pi) * math.sin(math.pi * r)  # Tuchbahnen
        foot = r**4 * math.sin(math.pi * c) * height * 0.09
        head = (1 - r) ** 6 * abs(math.sin(c * 8 * math.pi)) * height * 0.012
        return (x, -yard_r - r * height + foot - head, z + yard_r * 0.5)

    grid(sail, 14, 32, point, "Sail", CLOTH, lambda r, c: (0.001 + c * 0.998, 1 - r))

    half = width / 2 + 0.07
    tube(sail, [(-half, 0, 0), (0, yard_r * 0.4, 0), (half, 0, 0)], yard_r * 0.75, color=SPAR, sides=8)
    tube(sail, [(-half * 0.5, yard_r * 0.2, 0), (half * 0.5, yard_r * 0.2, 0)], yard_r, color=SPAR, sides=8)
    for x in np.linspace(-0.47, 0.47, 9) * width:  # Rahbänder
        ring = [(x, yard_r * 0.2 + math.cos(a) * yard_r * 1.12, math.sin(a) * yard_r * 1.12) for a in np.linspace(0, math.tau, 9)]
        rope(sail, ring, yard_r * 0.28)
    for edge in (lambda t: point(1, t), lambda t: point(t, 0), lambda t: point(t, 1)):
        rope(sail, [edge(t) for t in np.linspace(0, 1, 17)], yard_r * 0.28, color="#b8965f")
    return sail


# ---------------------------------------------------------------- Ablauf & Export

bpy.ops.wm.read_factory_settings(use_empty=True)

hull_part = Part("Hull")
for step in (shell, swan_neck, decks, cabin, deck_gear, anchors, steering_oars, rigging):
    step(hull_part)

parts = [
    hull_part,
    build_sail("Sail", (0, YARD_Y, MAST_Z + 0.05), width=1.32, height=0.95, belly=0.30, yard_r=0.026),
    build_sail("Artemon", ARTEMON, width=0.60, height=0.40, belly=0.14, yard_r=0.015),
]

ATLAS = atlas_material()
for item in parts:
    item.build(ATLAS)

OUT.parent.mkdir(parents=True, exist_ok=True)
bpy.ops.export_scene.gltf(filepath=str(OUT), export_format="GLB", export_yup=True, export_animations=False)

tris = sum(len(f) - 2 for p in parts for f in p.faces)
print(f"Corbita exportiert -> Dreiecke: {tris}  Datei: {OUT.stat().st_size / 1024:.0f} KB  Pfad: {OUT}")
