"""Baut den Stadt- und Hafenbausatz mit Blender: assets/models/cities.glb.

Aufruf (Blender als Python-Paket, in einer venv außerhalb des Repos):
    python3 -m venv ~/bpy-venv && ~/bpy-venv/bin/pip install bpy
    ~/bpy-venv/bin/python tools/blender/build_cities.py

Alle Formen entstehen hier im Skript (keine fremden Modelle oder Bilder), ohne Texturen: Struktur
kommt aus Form, Farbwechsel und gebackener Verschattung in den Vertexfarben.
Jedes Netz heißt wie der Baustein in `src/map/cityBlenderLayout.js`; `name~lo` ist die einfache Fassung
für die Ferne. Koordinaten wie im Spiel: x = Seite, y = oben, z = vorn (bzw. seewärts), Boden y = 0.
Die Maße entsprechen den bisherigen Bauteilen aus `cityEnsembleRenderer.js`.
Die .glb wird danach kompakt neu geschrieben (16 Byte je Ecke): Position als int16 mal `SCALE`,
Normale als int8, Farbe als Wurzel in uint8 (der Lader quadriert sie zurück).
"""

import json
import math
import struct
from pathlib import Path

import bpy  # zuerst: stellt bmesh und mathutils bereit
import bmesh
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

OUT = Path(__file__).resolve().parents[2] / "assets" / "models" / "cities.glb"
#: Positionen liegen als Ganzzahl im Bereich ±SCALE in der Datei (siehe cityBlenderModels.js).
SCALE = 2.0
TAU = math.tau
PI = math.pi

# ---------------------------------------------------------------- Grundbausteine


def lin(hex_color, k=1.0):
    c = [int(hex_color[i : i + 2], 16) / 255 for i in (1, 3, 5)]
    return tuple(k * (v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4) for v in c)


def rnd(a, b=0.0):
    v = math.sin(a * 127.1 + b * 311.7) * 43758.5453
    return v - math.floor(v)


class Mesh:
    def __init__(self, hi):
        self.hi = hi
        self.v, self.c, self.f = [], [], []

    def add(self, verts, faces, color, k=1.0):
        base = len(self.v)
        rgb = lin(color, k)
        self.v += [tuple(p) for p in verts]
        self.c += [rgb] * len(verts)
        self.f += [[base + i for i in face] for face in faces]

    def solid(self, verts, faces, color, k=1.0, bevel=0.0, segments=1):
        """Geschlossener Körper: Normalen nach außen, Kanten in der Nähe gerundet."""
        bm = bmesh.new()
        vs = [bm.verts.new(p) for p in verts]
        for face in faces:
            bm.faces.new([vs[i] for i in face])
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
        if bevel >= 0.0024 and self.hi:
            bmesh.ops.bevel(bm, geom=bm.edges[:], offset=bevel, segments=segments, affect="EDGES", profile=0.5)
        bm.verts.index_update()
        self.add([v.co[:] for v in bm.verts], [[v.index for v in f.verts] for f in bm.faces], color, k)
        bm.free()

    def box(self, x, y, z, w, h, d, color, bevel=None, k=1.0, top=1.0, rot=0.0):
        """Quader mit Unterkante bei y; `top` verjüngt nach oben, `rot` dreht um die Hochachse."""
        ca, sa = math.cos(rot), math.sin(rot)
        verts = []
        for yy, s in ((y, 1.0), (y + h, top)):
            for dx, dz in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
                lx, lz = dx * w / 2 * s, dz * d / 2 * s
                verts.append((x + lx * ca + lz * sa, yy, z - lx * sa + lz * ca))
        faces = [[0, 1, 2, 3], [7, 6, 5, 4], [0, 4, 5, 1], [1, 5, 6, 2], [2, 6, 7, 3], [3, 7, 4, 0]]
        r = min(w, h, d) * 0.18 if bevel is None else bevel
        self.solid(verts, faces, color, k, r)

    def lathe(self, x, z, profile, color, sides=10, k=1.0, lo_sides=6, sx=1.0, sz=1.0):
        """Drehkörper aus (Radius, Höhe)-Paaren, oben und unten geschlossen."""
        n = sides if self.hi else min(sides, lo_sides)
        verts, faces = [], []
        for r, y in profile:
            verts += [(x + math.cos(i / n * TAU) * r * sx, y, z + math.sin(i / n * TAU) * r * sz) for i in range(n)]
        for s in range(len(profile) - 1):
            for i in range(n):
                a, b = s * n + i, s * n + (i + 1) % n
                faces.append([a, a + n, b + n, b])
        if profile[0][0] > 1e-5:
            faces.append(list(range(n)))
        if profile[-1][0] > 1e-5:
            faces.append([(len(profile) - 1) * n + i for i in range(n)][::-1])
        self.add(verts, faces, color, k)

    def cyl(self, x, y, z, r, h, color, sides=8, k=1.0, r2=None):
        self.lathe(x, z, [(r, y), (r if r2 is None else r2, y + h)], color, sides, k, 5)

    def column(self, x, y, z, r, h, color):
        if not self.hi:
            self.lathe(x, z, [(r, y), (r * 0.85, y + h)], color, 4, 1.0, 4)
            return
        self.lathe(x, z, [(r * 1.45, y), (r * 1.45, y + h * 0.04), (r * 1.05, y + h * 0.08), (r, y + h * 0.4),
                          (r * 0.82, y + h * 0.9), (r * 1.2, y + h * 0.94), (r * 1.45, y + h)], color, 7)

    def tube(self, a, b, r, color, sides=5, k=1.0, r2=None):
        a, b = Vector(a), Vector(b)
        d = (b - a).normalized()
        u = d.orthogonal().normalized()
        w = d.cross(u)
        n = sides if self.hi else 3
        r2 = r if r2 is None else r2
        verts = [tuple(p + (u * math.cos(i / n * TAU) + w * math.sin(i / n * TAU)) * rr)
                 for p, rr in ((a, r), (b, r2)) for i in range(n)]
        faces = [[i, (i + 1) % n, (i + 1) % n + n, i + n] for i in range(n)]
        faces += [list(range(n))[::-1], [n + i for i in range(n)]]
        self.add(verts, faces, color, k)

    def sheet(self, rows, cols, point, color, k=1.0, up=True):
        verts = [point(r / rows, c / cols) for r in range(rows + 1) for c in range(cols + 1)]
        faces = []
        for r in range(rows):
            for c in range(cols):
                i = r * (cols + 1) + c
                face = [i, i + 1, i + cols + 2, i + cols + 1]
                a, b, d = Vector(verts[face[0]]), Vector(verts[face[1]]), Vector(verts[face[2]])
                if up and (b - a).cross(d - a).y < 0:
                    face.reverse()
                faces.append(face)
        self.add(verts, faces, color, k)

    def rock(self, x, y, z, r, color, seed=1, k=1.0, flat=0.62):
        bm = bmesh.new()
        bmesh.ops.create_icosphere(bm, subdivisions=2 if self.hi else 1, radius=1.0)
        bm.verts.index_update()
        verts = []
        for v in bm.verts:
            p = v.co
            bump = 1 + 0.22 * math.sin(p.x * 3.1 + seed) * math.sin(p.y * 2.7 + seed * 2) + 0.12 * math.sin(p.z * 5 + seed)
            verts.append((x + p.x * r * bump, y + p.y * r * flat * bump, z + p.z * r * bump))
        self.add(verts, [[v.index for v in f.verts] for f in bm.faces], color, k)
        bm.free()

    def opening(self, x, y, z, w, h, color="#3a2a20", face="z", arch=True):
        """Fenster oder Tür als flaches, oben gerundetes Feld knapp vor der Wand."""
        pts = [(-w / 2, 0), (w / 2, 0)]
        if arch and self.hi:
            pts += [(math.cos(a) * w / 2, h - w / 2 + math.sin(a) * w / 2) for a in (0, PI / 4, PI / 2, 3 * PI / 4, PI)]
        else:
            pts += [(w / 2, h), (-w / 2, h)]
        if face in ("z", "-z"):
            s = 1 if face == "z" else -1
            verts = [(x + px * s, y + py, z) for px, py in pts]
        else:
            s = 1 if face == "x" else -1
            verts = [(x, y + py, z - px * s) for px, py in pts]
        self.add(verts, [list(range(len(verts)))], color)


def gable(m, y, w, h, d, color, wall=None, x=0.0, z=0.0, over=0.006, along="x", tiles=None):
    """Satteldach mit gerundeten Ziegelbahnen; First entlang x (oder z). `w` ist die Firstlänge."""

    def place(u, yy, v):
        return (x + u, yy, z + v) if along == "x" else (x + v, yy, z + u)

    half = d / 2 + over
    length = w + over * 2
    count = tiles or max(4, round(length / 0.0125))
    eave = y - h * over / (d / 2)
    top = y + h
    lift = min(0.0042, h * 0.14)
    for side in (-1, 1):
        if not m.hi:
            m.sheet(1, 1, lambda r, c: place((c - 0.5) * length, eave + (top - eave) * r, side * half * (1 - r)), color)
            continue
        for i in range(count):
            tone = 1.0 + (rnd(i, side + h * 31) - 0.5) * 0.26
            courses = 3

            def tile(r, c, i=i):
                u = -length / 2 + (i + c) * length / count
                step = math.floor(r * courses + 1e-6)
                t = r
                saw = (1 - (t * courses - min(step, courses - 1))) * lift * 0.55
                bulge = math.sin(c * PI) * lift
                return place(u, eave + (top - eave) * t + bulge + saw, side * half * (1 - t))

            m.sheet(courses, 3, tile, color, tone)
        # Traufkante mit Dicke
        m.sheet(1, 1, lambda r, c: place((c - 0.5) * length, eave - r * 0.004, side * half), color, 0.6, up=False)
    m.tube(place(-length / 2, top + lift * 0.6, 0), place(length / 2, top + lift * 0.6, 0), 0.0045, color, 6, 0.85)
    if wall:
        for end in (-1, 1):
            u = end * w / 2
            m.add([place(u, y, -d / 2), place(u, y, d / 2), place(u, top - 0.002, 0)], [[0, 1, 2]], wall)


def hip(m, y, r, h, color, x=0.0, z=0.0, sides=4, turn=PI / 4, sag=0.12):
    """Pyramiden- oder Kegeldach mit leicht durchhängender Ziegelfläche und Knauf."""
    n = sides if m.hi or sides == 4 else 7
    rows = 4 if m.hi else 1
    for s in range(n):
        a0, a1 = turn + s / n * TAU, turn + (s + 1) / n * TAU
        parts = (3 if sides == 4 else 1) if m.hi else 1
        for i in range(parts):
            def p(rr, c, i=i):
                t = (i + c) / parts
                px = math.cos(a0) * (1 - t) + math.cos(a1) * t
                pz = math.sin(a0) * (1 - t) + math.sin(a1) * t
                k = (1 - rr) * r
                bulge = math.sin(c * PI) * 0.0035 * (1 - rr) if m.hi else 0
                return (x + px * k, y + h * (rr - sag * math.sin(rr * PI)) + bulge, z + pz * k)

            m.sheet(rows, 2 if m.hi else 1, p, color, 1.0 + (rnd(s * 7 + i, r) - 0.5) * 0.22)
    if m.hi:
        m.lathe(x, z, [(0.006, y + h - 0.004), (0.004, y + h + 0.008), (0.0008, y + h + 0.014)], color, 6, 0.8)


def dome(m, x, y, z, r, h, color, sides=12):
    steps = 5 if m.hi else 2
    prof = [(r * math.cos(i / steps * PI / 2), y + h * math.sin(i / steps * PI / 2)) for i in range(steps + 1)]
    m.lathe(x, z, prof, color, sides, 1.0, 7)


# ---------------------------------------------------------------- Kulturen

C = {
    "rome": dict(wall="#e2d4b2", cap="#f0e7ce", foot="#bba985", tower="#d8c8a2", roof="#b4472f", roof2="#c65b38",
                 house=["#f0e2c4", "#e4c99c", "#eed6b0", "#d9a982"], wood="#6e4a2e", trim="#c9553a", stone="#cfc2a2"),
    "etruscan": dict(wall="#c2a57c", cap="#d8c29a", foot="#99805e", tower="#b39469", roof="#a2502b", roof2="#b96234",
                     house=["#dfc597", "#d0a978", "#e6d2a8", "#c58f63"], wood="#5e3d26", trim="#2f6a60", stone="#bfa884"),
    "samnite": dict(wall="#aaa696", cap="#c3bfae", foot="#827e70", tower="#989485", roof="#6f4c36", roof2="#7f6042",
                    house=["#d2cab2", "#bdb49d", "#c9b894", "#b0a184"], wood="#54392a", trim="#8a3a2a", stone="#a9a595"),
    "greek": dict(wall="#e6dfc9", cap="#f7f2e2", foot="#bdb49c", tower="#ded6bd", roof="#b9623f", roof2="#c9764c",
                  house=["#f6f1e4", "#ece4cf", "#f1ead6", "#e3d6ba"], wood="#6a5138", trim="#2f6590", stone="#ddd5be"),
    "punic": dict(wall="#d0a86e", cap="#e6c690", foot="#a9814e", tower="#c4995e", roof="#b08a5c", roof2="#c09a68",
                  house=["#e8d2a4", "#d9b57c", "#efdfba", "#cf9e6c"], wood="#64402a", trim="#7a2a58", stone="#d4b684"),
}


def wall_body(m, c, name):
    """Länge 1 (x), Höhe 1 (wird im Spiel auf das Gelände gestreckt), leichter Anzug nach oben."""
    t = 0.021
    verts, faces = [], []
    prof = [(-t - 0.006, 0), (-t, 0.82), (-t + 0.002, 1), (t - 0.002, 1), (t, 0.82), (t + 0.006, 0)]
    for x in (-0.5, 0.5):
        verts += [(x, y, z) for z, y in prof]
    n = len(prof)
    for i in range(n):
        j = (i + 1) % n
        faces.append([i, j, j + n, i + n])
    faces += [list(range(n)), [n + i for i in range(n)][::-1]]
    m.solid(verts, faces, c["wall"])


def wall_crest(m, c, name):
    """Krone eines Mauerstücks (Länge 1 ≈ 0.32 Spielmaß): Wehrgang und Zinnen."""
    if name == "samnite":
        m.box(0, -0.006, 0, 1.0, 0.012, 0.05, c["cap"], bevel=0.003)
        for i in range(7):
            m.box(-0.43 + i * 0.143, 0.002, 0.012, 0.125, 0.017 + rnd(i) * 0.008, 0.024, c["foot" if i % 2 else "wall"], bevel=0.007)
    else:
        m.box(0, -0.008, 0, 1.0, 0.011, 0.052, c["cap"], bevel=0.003)
        count = 6
        for i in range(count):
            x = (i + 0.5) / count - 0.5
            if name == "punic":  # gerundete punische Zinnen
                m.box(x, 0.002, 0.012, 0.095, 0.016, 0.024, c["wall"], bevel=0.004)
                if m.hi:
                    m.tube((x - 0.047, 0.018, 0.012), (x + 0.047, 0.018, 0.012), 0.012, c["cap"], 8)
            else:
                m.box(x, 0.002, 0.012, 0.09, 0.022, 0.022, c["wall"], bevel=0.006)
    if m.hi:  # vorspringende Quader am Fuß der Krone
        for i in range(9):
            x = -0.44 + i * 0.11
            m.box(x, -0.04 - (i % 3) * 0.008, 0, 0.07, 0.012, 0.046, c["cap" if i % 2 else "foot"], bevel=0.003)


def tower_body(m, c, name):
    """Höhe 1, wird gestreckt."""
    if name == "rome":  # viereckiger Turm mit leichtem Anzug
        m.box(0, 0, 0, 0.094, 1, 0.094, c["tower"], bevel=0.006, top=0.9)
    elif name == "greek":
        m.lathe(0, 0, [(0.052, 0), (0.046, 0.55), (0.043, 1)], c["tower"], 14, 1.0, 7)
    else:
        m.box(0, 0, 0, 0.088, 1, 0.088, c["tower"], bevel=0.008, top=0.9)


def tower_cap(m, c, name):
    """Aufsatz, y = 0 an der Turmoberkante."""
    round_ = name == "greek"
    if round_:
        m.lathe(0, 0, [(0.044, -0.018), (0.052, -0.008), (0.052, 0.004), (0.047, 0.006)], c["cap"], 14, 1.0, 7)
    else:
        m.box(0, -0.014, 0, 0.098, 0.017, 0.098, c["cap"], bevel=0.004)
    if m.hi:
        for a in range(4):
            x, z = math.cos(a * PI / 2), math.sin(a * PI / 2)
            r = 0.0455 if round_ else 0.042
            face = ["x", "z", "-x", "-z"][a]
            m.opening(x * r, -0.064, z * r, 0.011, 0.028, face=face)
    if name == "rome":
        hip(m, 0.004, 0.072, 0.042, c["roof"], sag=0.08)
    elif name == "etruscan":
        hip(m, 0.004, 0.078, 0.044, c["roof2"], sag=0.16)
        if m.hi:
            for a in range(4):
                x, z = math.cos(a * PI / 2 + PI / 4), math.sin(a * PI / 2 + PI / 4)
                m.lathe(x * 0.07, z * 0.07, [(0.008, 0.002), (0.006, 0.012), (0.001, 0.022)], c["trim"], 6)
    elif name == "samnite":  # hölzerner Wehraufbau mit Schindeldach
        for x in (-0.038, 0.038):
            for z in (-0.038, 0.038):
                m.tube((x, 0, z), (x, 0.038, z), 0.005, c["wood"], 6)
        m.box(0, 0.002, 0, 0.09, 0.012, 0.09, c["wood"], bevel=0.003)
        hip(m, 0.035, 0.076, 0.036, c["roof"], sag=0.05)
    elif name == "greek":
        for i in range(8):
            a = i / 8 * TAU
            m.box(math.cos(a) * 0.042, 0.004, math.sin(a) * 0.042, 0.018, 0.02, 0.014, c["wall"], bevel=0.005, rot=PI / 2 - a)
    else:  # punisch: Zinnen mit Purpurband
        m.box(0, -0.03, 0, 0.092, 0.008, 0.092, c["trim"], bevel=0.002)
        for x in (-0.034, 0, 0.034):
            for z in (-0.034, 0, 0.034):
                if x == 0 and z == 0:
                    continue
                m.box(x, 0.003, z, 0.022, 0.02, 0.022, c["cap"], bevel=0.007)


def gate(m, c, name):
    """Torbau: Breite 0.19 (x), Durchgang entlang z, Boden y = 0."""
    for s in (-1, 1):
        x = s * 0.064
        if name == "greek":
            m.lathe(x, 0, [(0.042, -0.25), (0.036, 0.02), (0.033, 0.122)], c["tower"], 12, 1.0, 6)
            m.lathe(x, 0, [(0.034, 0.112), (0.041, 0.118), (0.041, 0.127), (0.036, 0.129)], c["cap"], 12, 1.0, 6)
        else:
            m.box(x, -0.25, 0, 0.056, 0.375, 0.074, c["tower"], bevel=0.007)
            m.box(x, 0.118, 0, 0.064, 0.012, 0.082, c["cap"], bevel=0.003)
        if m.hi:
            m.opening(x, 0.075, 0.039, 0.01, 0.026)
            m.opening(x, 0.075, -0.039, 0.01, 0.026, face="-z")
    # Rundbogen: Mauerscheibe mit Loch
    n = 8 if m.hi else 3
    verts, faces = [], []
    for z in (-0.026, 0.026):
        for i in range(n + 1):
            a = PI - i / n * PI
            verts.append((math.cos(a) * 0.032, 0.046 + math.sin(a) * 0.032, z))
            verts.append((-0.044 + i / n * 0.088, 0.107, z))
    row = (n + 1) * 2
    for i in range(n):
        a = i * 2
        faces += [[a, a + 2, a + 3, a + 1], [row + a, row + a + 1, row + a + 3, row + a + 2],
                  [a, row + a, row + a + 2, a + 2], [a + 1, a + 3, row + a + 3, row + a + 1]]
    m.add(verts, faces, c["wall"])
    for s in (-1, 1):
        m.box(s * 0.038, -0.02, 0, 0.012, 0.067, 0.052, c["wall"], bevel=0.002)
        m.box(s * 0.029, 0, 0.034, 0.006, 0.062, 0.03, c["wood"], bevel=0.002, rot=-s * 0.3)  # Torflügel
    m.box(0, 0.103, 0, 0.098, 0.014, 0.064, c["cap"], bevel=0.003)
    if name == "punic":
        m.box(0, 0.117, 0, 0.096, 0.012, 0.066, c["trim"], bevel=0.003)
        for x in (-0.03, 0, 0.03):
            m.box(x, 0.129, 0.024, 0.018, 0.018, 0.014, c["cap"], bevel=0.005)
        for s in (-1, 1):
            for x in (-0.018, 0, 0.018):
                m.box(s * 0.064 + x, 0.13, 0, 0.012, 0.018, 0.07, c["cap"], bevel=0.004)
    else:
        gable(m, 0.117, 0.084, 0.03, 0.062, c["roof"], wall=c["wall"], over=0.007)
        for s in (-1, 1):
            if name == "greek":
                hip(m, 0.128, 0.047, 0.036, c["roof"], x=s * 0.064, sides=12, turn=0)
            else:
                hip(m, 0.129, 0.05, 0.034, c["roof2" if name == "etruscan" else "roof"], x=s * 0.064)


def windows(m, w, h, d, c, seed, rows=1):
    if not m.hi:
        m.opening(-w * 0.18, 0, d / 2 + 0.0008, 0.014, 0.032, arch=False)
        return
    door = -w * 0.2 if seed % 2 else w * 0.18
    m.opening(door, 0, d / 2 + 0.0008, 0.015, 0.034)
    m.box(door, 0.034, d / 2, 0.022, 0.004, 0.006, c["cap"], bevel=0.001)
    for r in range(rows):
        y = h * 0.62 + r * 0.038 if rows == 1 else 0.047 + r * 0.033
        for x in ((-w * 0.28, w * 0.02, w * 0.3) if w > 0.06 else (-w * 0.2, w * 0.22)):
            if r == 0 and abs(x - door) < 0.014 and y < 0.045:
                continue
            m.opening(x, y, d / 2 + 0.0008, 0.0085, 0.015)
            m.opening(-x, y, -d / 2 - 0.0008, 0.0085, 0.015, face="-z")
    for s, face in ((1, "x"), (-1, "-x")):
        m.opening(s * (w / 2 + 0.0008), h * 0.55, 0, 0.009, 0.016, face=face)


def house(m, c, name, variant, w=0.083, h=0.082, d=0.058, roof=0.042):
    wall = c["house"][variant % len(c["house"])]
    color = c["roof" if variant % 2 == 0 else "roof2"]
    if name == "greek" and variant == 3:
        color = c["trim"]
    # Sockel reicht ins Gelände
    m.box(0, -0.25, 0, w, 0.256, d, c["foot"], bevel=0.0)
    if name == "punic":
        punic_house(m, c, variant, w, h, d, wall)
        return
    if variant == 1:  # hohes Haus mit Anbau
        m.box(-w * 0.16, 0, 0, w * 0.68, h * 1.14, d, wall, bevel=0.004)
        gable(m, h * 1.14, w * 0.68, roof, d, color, wall=wall, x=-w * 0.16)
        m.box(w * 0.34, 0, d * 0.04, w * 0.34, h * 0.66, d * 0.9, c["house"][(variant + 2) % 4], bevel=0.004)
        gable(m, h * 0.66, d * 0.9, roof * 0.55, w * 0.34, color, wall=wall, x=w * 0.34, z=d * 0.04, along="z", over=0.004)
        windows(m, w * 0.68, h * 1.14, d, c, variant, 2)
    elif variant == 2:  # Haus mit Vordach auf Holzstützen
        m.box(0, 0, -d * 0.1, w, h, d * 0.8, wall, bevel=0.004)
        gable(m, h, w, roof, d * 0.8, color, wall=wall, z=-d * 0.1)
        for x in (-w * 0.42, 0, w * 0.42):
            m.tube((x, 0, d * 0.5), (x, h * 0.5, d * 0.5), 0.0028, c["wood"])
        m.sheet(1, 1, lambda r, cc: ((cc - 0.5) * w, h * (0.64 - r * 0.13), d * (0.3 + r * 0.28)), color, 0.92)
        m.opening(-w * 0.2, 0, d * 0.3 + 0.001, 0.016, 0.034)
        m.opening(w * 0.2, h * 0.14, d * 0.3 + 0.001, 0.016, 0.018)
        for x in (-w * 0.25, w * 0.25):
            m.opening(x, h * 0.7, d * 0.3 + 0.001, 0.009, 0.014)
    elif variant == 3:  # Walmdach
        m.box(0, 0, 0, w, h * 0.92, d, wall, bevel=0.004)
        hip_house(m, h * 0.92, w, roof * 0.92, d, color)
        windows(m, w, h * 0.92, d, c, variant)
    else:
        m.box(0, 0, 0, w, h, d, wall, bevel=0.004)
        gable(m, h, w, roof, d, color, wall=wall)
        windows(m, w, h, d, c, variant)
    if m.hi:
        if name == "samnite":  # sichtbare Balkenköpfe
            for i in range(4):
                m.box(-w * 0.36 + i * w * 0.24, h - 0.012, d / 2, 0.006, 0.006, 0.01, c["wood"], bevel=0.001)
        if name in ("rome", "greek", "etruscan") and variant in (0, 3):
            m.box(w * 0.24, h + roof * 0.35, -d * 0.16, 0.011, 0.028, 0.011, c["foot"], bevel=0.002)
        if name == "rome" and variant == 0:
            m.box(0, 0, 0, w + 0.0016, 0.016, d + 0.0016, c["trim"], bevel=0.001)


def hip_house(m, y, w, h, d, color):
    ex, ez, rx = w / 2 + 0.006, d / 2 + 0.006, max(0.0, w / 2 - d * 0.42)
    a, b, cc, dd = (-ex, y - 0.003, -ez), (ex, y - 0.003, -ez), (ex, y - 0.003, ez), (-ex, y - 0.003, ez)
    e, f = (-rx, y + h, 0), (rx, y + h, 0)
    for quad in ((dd, cc, f, e), (b, a, e, f), (cc, b, f, f), (a, dd, e, e)):
        p0, p1, p2, p3 = map(Vector, quad)
        cols = max(2, round((p1 - p0).length / 0.0125)) if m.hi else 1
        for i in range(cols):
            def tile(r, t, i=i):
                s = (i + t) / cols
                bulge = math.sin(t * PI) * 0.0035 * (1 - r * 0.7) if m.hi else 0
                p = p0.lerp(p1, s).lerp(p3.lerp(p2, s), r)
                return (p.x, p.y + bulge, p.z)

            m.sheet(2 if m.hi else 1, 2 if m.hi else 1, tile, color, 1 + (rnd(i, p0.x) - 0.5) * 0.24)
    m.tube((-rx, y + h + 0.002, 0), (rx, y + h + 0.002, 0), 0.0042, color, 6, 0.85)


def punic_house(m, c, variant, w, h, d, wall):
    tall = 1.28 if variant == 1 else 1.0
    m.box(0, 0, 0, w, h * tall, d, wall, bevel=0.007)
    top = h * tall
    # Brüstung um das Flachdach
    for z in (-d / 2 + 0.003, d / 2 - 0.003):
        m.box(0, top - 0.001, z, w, 0.011, 0.006, wall, bevel=0.0025)
    for x in (-w / 2 + 0.003, w / 2 - 0.003):
        m.box(x, top - 0.001, 0, 0.006, 0.011, d, wall, bevel=0.0025)
    m.box(0, top - 0.002, 0, w - 0.008, 0.005, d - 0.008, c["roof"], bevel=0.0)
    if variant == 0:
        m.box(-w * 0.2, top, -d * 0.12, w * 0.4, 0.03, d * 0.55, c["house"][2], bevel=0.005)
        m.opening(-w * 0.2, top + 0.002, d * 0.155 + 0.001, 0.01, 0.018)
    elif variant == 2:
        dome(m, w * 0.16, top, -d * 0.05, d * 0.26, 0.024, c["house"][2], 10)
    elif variant == 3 and m.hi:  # Sonnensegel auf dem Dach
        for x in (-w * 0.3, w * 0.3):
            m.tube((x, top, d * 0.3), (x, top + 0.026, d * 0.3), 0.0018, c["wood"])
        m.sheet(2, 4, lambda r, t: ((t - 0.5) * w * 0.66, top + 0.027 - r * 0.004 - math.sin(t * PI) * 0.005,
                                    d * (0.3 - r * 0.55)), c["trim"])
    windows(m, w, top, d, c, variant, 2 if variant == 1 else 1)
    if m.hi and variant in (1, 2):
        cloth = c["trim"] if variant == 2 else "#b8652f"
        m.sheet(2, 6, lambda r, t: ((t - 0.5) * w * 0.8, 0.046 - r * 0.009 - math.sin(t * 6 * PI) * 0.0015 * r,
                                    d / 2 + r * 0.02), cloth)


def hut(m, c, name, variant):
    house(m, c, name, 0 if variant == 0 else 3, w=0.05, h=0.046, d=0.038, roof=0.028)


def colonnade(m, xs, zs, y, h, color, r=0.0085):
    for x in xs:
        for z in zs:
            m.column(x, y, z, r, h, color)


def pediment_roof(m, y, width, h, depth, color, trim, wall):
    """Tempeldach: First entlang z, Giebel vorn und hinten mit Gesims und Akroterien."""
    gable(m, y, depth, h, width, color, x=0, z=0, along="z", over=0.006)
    for end in (-1, 1):
        z = end * (depth / 2 - 0.002)
        m.add([(-width / 2, y, z), (width / 2, y, z), (0, y + h - 0.004, z)], [[0, 1, 2]], wall)
        m.tube((-width / 2, y, z), (width / 2, y, z), 0.004, trim)
        for s in (-1, 1):
            m.tube((s * width / 2, y, z + end * 0.006), (0, y + h, z + end * 0.006), 0.0036, trim)
        if m.hi:
            m.lathe(0, z + end * 0.001, [(0.001, y + h * 0.18), (0.012, y + h * 0.42), (0.001, y + h * 0.62)], trim, 8, 1.0, 4, sz=0.3)
            for x, yy in ((0, y + h + 0.004), (-width / 2, y + 0.004), (width / 2, y + 0.004)):
                m.lathe(x, z, [(0.007, yy), (0.004, yy + 0.008), (0.007, yy + 0.016), (0.001, yy + 0.022)], trim, 7)


def stairs(m, z, width, rise, count, color):
    for i in range(count):
        m.box(0, 0, z + i * 0.012, width, rise * (count - i) / count, 0.013, color, bevel=0.0015)


def temple(m, c, name):
    white = "#fbf6ea"
    if name == "rome":
        m.box(0, 0, -0.008, 0.156, 0.04, 0.214, c["stone"], bevel=0.004)
        m.box(0, 0.033, -0.008, 0.166, 0.008, 0.224, c["cap"], bevel=0.002)
        stairs(m, 0.104, 0.09, 0.038, 4, c["cap"])
        for s in (-1, 1):
            m.box(s * 0.056, 0, 0.122, 0.018, 0.045, 0.048, c["stone"], bevel=0.003)
        m.box(0, 0.04, -0.043, 0.112, 0.092, 0.108, "#f3ecdd", bevel=0.003)
        colonnade(m, (-0.057, -0.019, 0.019, 0.057), (0.087,), 0.041, 0.09, white)
        colonnade(m, (-0.057, 0.057), (0.05, 0.014, -0.022, -0.058), 0.041, 0.09, white)
        m.box(0, 0.13, -0.008, 0.142, 0.015, 0.21, "#e7dcc0", bevel=0.002)
        m.box(0, 0.135, -0.008, 0.145, 0.004, 0.213, "#c9963f", bevel=0.0)
        pediment_roof(m, 0.145, 0.148, 0.052, 0.214, c["roof"], "#dcab4a", "#f1e6cf")
        m.opening(0, 0.041, 0.0112, 0.034, 0.066, "#5a3a22")
    elif name == "etruscan":
        m.box(0, 0, -0.01, 0.172, 0.045, 0.21, c["stone"], bevel=0.005)
        stairs(m, 0.1, 0.07, 0.043, 4, c["cap"])
        m.box(0, 0.045, -0.058, 0.138, 0.076, 0.092, c["house"][1], bevel=0.003)
        for x in (-0.044, 0, 0.044):  # drei Cellae
            m.opening(x, 0.045, -0.0112, 0.022, 0.054, "#4a2c1c")
        for x in (-0.062, -0.021, 0.021, 0.062):
            for z in (0.038, 0.082):
                m.lathe(x, z, [(0.012, 0.045), (0.0095, 0.052), (0.008, 0.11), (0.012, 0.116), (0.012, 0.121)], "#e8d6b0", 8, 1.0, 4)
        m.box(0, 0.12, -0.008, 0.168, 0.012, 0.206, c["wood"], bevel=0.002)
        pediment_roof(m, 0.132, 0.19, 0.056, 0.224, c["roof"], c["trim"], "#d9b57c")
        if m.hi:
            for s in (-1, 1):
                for i in range(12):
                    m.lathe(s * 0.096, -0.1 + i * 0.0182, [(0.0055, 0.126), (0.0045, 0.136), (0.001, 0.142)], c["trim" if i % 2 else "cap"], 6)
    elif name == "samnite":
        m.box(0, 0, -0.01, 0.182, 0.02, 0.212, c["foot"], bevel=0.004)
        m.box(0, 0.02, -0.012, 0.156, 0.028, 0.196, c["wall"], bevel=0.003)
        m.box(0, 0.048, -0.012, 0.176, 0.016, 0.21, c["cap"], bevel=0.005)
        stairs(m, 0.097, 0.062, 0.062, 4, c["cap"])
        m.box(0, 0.064, -0.045, 0.128, 0.07, 0.11, c["house"][0], bevel=0.003)
        colonnade(m, (-0.064, -0.022, 0.022, 0.064), (0.078,), 0.064, 0.07, "#e2dccb")
        colonnade(m, (-0.064, 0.064), (0.035,), 0.064, 0.07, "#e2dccb")
        m.box(0, 0.134, -0.01, 0.162, 0.016, 0.206, "#a4682c", bevel=0.002)
        pediment_roof(m, 0.15, 0.176, 0.044, 0.22, c["roof"], c["trim"], "#c9b894")
        m.opening(0, 0.064, 0.0112, 0.03, 0.052, "#4a2c1c")
        for s in (-1, 1):  # zwei Altäre
            m.box(s * 0.072, 0, 0.142, 0.03, 0.022, 0.028, c["wall"], bevel=0.004)
            m.box(s * 0.072, 0.022, 0.142, 0.036, 0.009, 0.034, c["cap"], bevel=0.004)
    elif name == "greek":
        for i, (w, d) in enumerate(((0.178, 0.242), (0.164, 0.228), (0.15, 0.214))):
            m.box(0, i * 0.012, 0, w, 0.012, d, "#efe9da" if i % 2 else "#f6f1e4", bevel=0.0025)
        m.box(0, 0.036, -0.004, 0.07, 0.09, 0.126, "#e9e0c8", bevel=0.003)
        colonnade(m, (-0.062, -0.021, 0.021, 0.062), (-0.094, 0.094), 0.036, 0.09, white, 0.008)
        colonnade(m, (-0.062, 0.062), (-0.056, -0.019, 0.019, 0.056), 0.036, 0.09, white, 0.008)
        m.box(0, 0.126, 0, 0.142, 0.011, 0.206, "#f2ecdb", bevel=0.002)
        m.box(0, 0.137, 0, 0.14, 0.011, 0.204, c["trim"], bevel=0.001)
        if m.hi:
            for i in range(9):
                m.box(-0.06 + i * 0.015, 0.137, 0.1025, 0.005, 0.011, 0.003, "#f2ecdb", bevel=0.0)
        pediment_roof(m, 0.148, 0.156, 0.042, 0.218, "#d98a5c", "#e0b04e", "#3f6f96")
        m.opening(0, 0.036, 0.0595, 0.028, 0.062, "#5a3a22")
    else:  # punischer Tempel: Hof mit Pylon und Kuppel
        m.box(0, 0, -0.005, 0.182, 0.02, 0.204, c["foot"], bevel=0.004)
        stairs(m, 0.1, 0.07, 0.019, 2, c["cap"])
        m.box(0, 0.02, -0.035, 0.128, 0.086, 0.11, c["house"][0], bevel=0.008)
        m.box(0, 0.104, -0.035, 0.142, 0.012, 0.124, c["trim"], bevel=0.003)
        m.box(0, 0.116, -0.035, 0.136, 0.008, 0.118, c["cap"], bevel=0.003)
        m.cyl(0, 0.122, -0.035, 0.05, 0.016, c["house"][2], 14)
        dome(m, 0, 0.138, -0.035, 0.05, 0.052, "#e3c48e", 16)
        m.lathe(0, -0.035, [(0.004, 0.186), (0.008, 0.196), (0.002, 0.204), (0.001, 0.21)], "#e2b24a", 8)
        for s in (-1, 1):
            m.box(s * 0.06, 0.02, 0.06, 0.042, 0.118, 0.042, c["wall"], bevel=0.006, top=0.78)
            m.box(s * 0.06, 0.136, 0.06, 0.042, 0.012, 0.042, c["trim"], bevel=0.003)
            m.column(s * 0.022, 0.02, 0.075, 0.009, 0.082, "#f0dfba")
        m.box(0, 0.1, 0.068, 0.082, 0.014, 0.022, c["cap"], bevel=0.003)
        m.opening(0, 0.02, 0.021, 0.03, 0.06, "#4a2c1c")


def stoa(m, c, name):
    """Nebengebäude mit Säulengang auf der +x-Seite (Länge 0.15 entlang z)."""
    wall = c["house"][0]
    m.box(-0.008, 0, 0, 0.052, 0.098, 0.15, wall, bevel=0.004)
    m.box(0.012, 0, 0, 0.084, 0.008, 0.162, c["cap"], bevel=0.002)
    for i in range(5):
        z = -0.064 + i * 0.032
        m.column(0.042, 0.008, z, 0.0065, 0.08, "#fbf6ea" if name != "punic" else c["cap"])
        if i < 4:
            m.opening(0.0188, 0.008, z + 0.016, 0.015, 0.04, face="x")
    m.box(0.044, 0.088, 0, 0.016, 0.012, 0.158, c["cap"], bevel=0.002)
    if name == "punic":
        m.box(0.004, 0.098, 0, 0.096, 0.012, 0.162, c["trim"], bevel=0.003)
        for i in range(6):
            m.box(0.046, 0.11, -0.068 + i * 0.027, 0.012, 0.014, 0.016, c["cap"], bevel=0.004)
    else:
        color = c["trim"] if name == "greek" else c["roof2"]
        gable(m, 0.099, 0.152, 0.036, 0.092, color, wall=wall, x=0.006, along="z")


def terrace(m, c, name):
    """Sockel der Stadtmitte (Höhe 1, wird gestreckt)."""
    m.lathe(0, 0, [(0.236, 0), (0.224, 1.0)], c["foot"], 28, 1.0, 12)
    n = 22 if m.hi else 11
    for i in range(n):
        a = i / n * TAU
        m.box(math.cos(a) * 0.229, 0, math.sin(a) * 0.229, 0.018, 0.99, 0.016, c["wall"], bevel=0.003, rot=PI / 2 - a)


def terrace_top(m, c, name):
    m.lathe(0, 0, [(0.226, -0.012), (0.232, -0.006), (0.23, 0.0005), (0.218, 0.002)], c["cap"], 28, 1.0, 12)
    if m.hi:
        for i in range(44):
            a, r = i * 2.39996, 0.03 + 0.175 * math.sqrt((i + 0.5) / 44)
            m.box(math.cos(a) * r, -0.002, math.sin(a) * r, 0.036, 0.0052, 0.03, c["stone"], bevel=0.0012,
                  k=0.92 + rnd(i) * 0.14, rot=a)


def forum(m, c, name):
    """Standbild, Brunnen, Marktstände, Amphoren und Altarfeuerschalen vor dem Tempel."""
    m.box(-0.065, 0, 0.165, 0.034, 0.008, 0.034, c["stone"])
    m.box(-0.065, 0.008, 0.165, 0.022, 0.03, 0.022, c["cap"])
    m.lathe(-0.065, 0.165, [(0.008, 0.038), (0.005, 0.052), (0.007, 0.062), (0.003, 0.067), (0.0055, 0.073), (0.001, 0.08)],
            "#5f7a68", 8)
    m.lathe(0.065, 0.165, [(0.028, 0), (0.029, 0.013), (0.024, 0.014)], c["cap"], 14, 1.0, 7)
    m.lathe(0.065, 0.165, [(0.023, 0.0145), (0.001, 0.0147)], "#4f8598", 14, 1.0, 7)
    m.lathe(0.065, 0.165, [(0.005, 0.012), (0.003, 0.03), (0.008, 0.033), (0.001, 0.036)], c["cap"], 8)
    for s in (-0.075, 0.075):
        m.lathe(s, 0.15, [(0.004, 0), (0.0025, 0.02), (0.01, 0.03), (0.009, 0.036)], "#8a6a3c", 8)
    cloth = ["#a8432f", "#d8c48c", "#4d6e82", "#8a9a55"]
    for i, (x, z) in enumerate(((0.14, 0.095), (-0.14, 0.095), (0.085, -0.165), (-0.085, -0.165))):
        for a in (-0.016, 0.016):
            for b in (-0.01, 0.01):
                m.tube((x + a, 0, z + b), (x + a, 0.031, z + b), 0.0016, c["wood"])
        m.box(x, 0, z, 0.032, 0.014, 0.018, "#8a6a45", bevel=0.002)
        col = cloth[(i + len(name)) % 4]
        m.sheet(4 if m.hi else 1, 4 if m.hi else 1, lambda r, t: (x + (t - 0.5) * 0.046,
                0.04 - abs(r - 0.5) * 0.02 + math.sin(t * PI * 4) * 0.001, z + (r - 0.5) * 0.034), col)
    if m.hi:
        for i in range(8):
            x = (1 if i < 4 else -1) * (0.1 + (i % 3) * 0.012)
            z = 0.14 + ((i * 7) % 4) * 0.01
            amphora(m, x, 0, z, 0.75)


def amphora(m, x, y, z, k=1.0):
    m.lathe(x, z, [(0.0015 * k, y), (0.0075 * k, y + 0.008 * k), (0.008 * k, y + 0.016 * k), (0.0028 * k, y + 0.022 * k),
                   (0.0036 * k, y + 0.027 * k)], "#b5663a", 8, 1.0, 4)


def theatre(m, c, name):
    """+x zeigt von der Stadtmitte weg; Sitzränge auf der +x-Seite, Bühne innen."""
    n = 18 if m.hi else 8
    tiers = 7 if m.hi else 4
    for tier in range(tiers):
        step = 0.099 / tiers
        r0, r1, h = 0.03 + tier * step, 0.03 + (tier + 1) * step, 0.014 + tier * 0.072 / (tiers - 1)
        verts, faces = [], []
        for i in range(n + 1):
            a = -PI / 2 * 1.06 + i / n * PI * 1.06
            ca, sa = math.cos(a), math.sin(a)
            verts += [(ca * r0, -0.25, sa * r0), (ca * r0, h, sa * r0), (ca * r1, h, sa * r1), (ca * r1, -0.25, sa * r1)]
        for i in range(n):
            a = i * 4
            for k in range(3):
                faces.append([a + k, a + k + 1, a + k + 5, a + k + 4])
        faces += [[0, 3, 2, 1], [n * 4, n * 4 + 1, n * 4 + 2, n * 4 + 3]]
        m.add(verts, faces, "#cabd9c" if tier % 2 else "#f4efe0")
    if m.hi:  # Treppenaufgänge
        for a in (-0.9, -0.3, 0.3, 0.9):
            for tier in range(tiers):
                r = 0.03 + (tier + 0.5) * 0.099 / tiers
                m.box(math.cos(a) * r, 0.0145 + tier * 0.072 / (tiers - 1), math.sin(a) * r, 0.014, 0.003, 0.008, "#a89a78",
                      bevel=0.0, rot=-a)
    m.lathe(0, 0, [(0.03, 0.003), (0.001, 0.004)], "#d8c9a2", 16)
    m.box(-0.038, -0.25, 0, 0.022, 0.29, 0.14, c["cap"], bevel=0.003)
    for i in range(5):
        m.column(-0.038, 0.04, -0.056 + i * 0.028, 0.005, 0.042, "#fbf6ea")
    m.box(-0.038, 0.082, 0, 0.022, 0.011, 0.14, c["trim"], bevel=0.002)


# ---------------------------------------------------------------- Hafen


HARBOR = {
    "rome": dict(wall="#c3b08a", cap="#e0d3b2", tower="#f0e8d6", accent="#a8422c", roof="#b4472f", house="#e0c8a0"),
    "etruscan": dict(wall="#ab9a7a", cap="#c9ba98", tower="#e6d9bd", accent="#a2502b", roof="#a2502b", house="#d3b585"),
    "samnite": dict(wall="#9d9a8d", cap="#bbb8aa", tower="#d8d3c4", accent="#80573a", roof="#6f4c36", house="#c4bba2"),
    "greek": dict(wall="#cbc4ae", cap="#ece6d2", tower="#f6f2e6", accent="#356086", roof="#b9623f", house="#efe8d4"),
    "punic": dict(wall="#c29a62", cap="#e2c48e", tower="#e8d3a6", accent="#76294f", roof="#8e4a3a", house="#dbbb82"),
}


def quay_block(m, h, name):
    """Stück Kaimauer (Länge 1 ≈ 0.09): y = 0 an der Kaikante, +z seewärts."""
    for row, (y, z) in enumerate(((-0.022, 0.004), (-0.058, 0.009), (-0.098, 0.016))):
        parts = 2 if row != 1 else 3
        for i in range(parts):
            x = (i + 0.5) / parts - 0.5
            m.box(x, y - 0.002, z - 0.014, 0.97 / parts, 0.035, 0.028, h["wall"], bevel=0.006, k=0.9 + rnd(i, row) * 0.18)
    m.box(0, -0.008, -0.012, 1.0, 0.014, 0.044, h["cap"], bevel=0.004)


def warehouse(m, h, name):
    """Speicherhaus: 0.17 (x) × 0.1 (z), Tore auf der +z-Seite."""
    m.box(0, -0.2, 0, 0.17, 0.206, 0.1, h["wall"], bevel=0.002)
    if name == "punic":
        m.box(0, 0, 0, 0.166, 0.082, 0.096, h["house"], bevel=0.008)
        m.box(0, 0.08, 0, 0.176, 0.01, 0.106, h["accent"], bevel=0.003)
        for i in range(4):
            dome(m, -0.06 + i * 0.04, 0.09, 0, 0.018, 0.018, h["cap"], 9)
    else:
        m.box(0, 0, 0, 0.166, 0.068, 0.096, h["house"], bevel=0.004)
        gable(m, 0.068, 0.168, 0.038, 0.098, h["roof"], wall=h["house"])
        for x in (-0.085, -0.028, 0.028, 0.085):
            m.box(x, 0, 0.048, 0.012, 0.068, 0.008, h["wall"], bevel=0.002)
    for x in (-0.056, 0, 0.056):
        m.opening(x, 0, 0.0492 if name == "punic" else 0.0488, 0.028, 0.048, "#4a3220")


def lighthouse(m, h, name):
    """y = 0 an der Kaikante; Feuer bei y ≈ 0.2 (dort sitzt der Lichtschein)."""
    m.lathe(0, 0, [(0.105, -0.5), (0.092, -0.11), (0.078, -0.01), (0.072, 0.012), (0.064, 0.014)], h["wall"], 32, 1.0, 14)
    m.lathe(0, 0, [(0.064, 0.012), (0.062, 0.024), (0.05, 0.028)], h["cap"], 32, 1.0, 14)
    if name == "punic":
        m.box(0, 0.026, 0, 0.076, 0.066, 0.076, h["tower"], bevel=0.008, top=0.86)
        m.box(0, 0.09, 0, 0.074, 0.01, 0.074, h["accent"], bevel=0.002)
        m.box(0, 0.1, 0, 0.052, 0.046, 0.052, h["tower"], bevel=0.006, top=0.86)
    else:
        m.lathe(0, 0, [(0.046, 0.026), (0.037, 0.09), (0.044, 0.094), (0.044, 0.101), (0.03, 0.103), (0.026, 0.146)],
                h["tower"], 28, 1.0, 14)
        m.lathe(0, 0, [(0.0385, 0.076), (0.036, 0.09)], h["accent"], 28, 1.0, 14)
    m.opening(0, 0.03, 0.047 if name != "punic" else 0.038, 0.018, 0.032, "#4a3220")
    m.lathe(0, 0, [(0.026, 0.14), (0.042, 0.15), (0.042, 0.158), (0.034, 0.16)], h["cap"], 28, 1.0, 14)
    m.lathe(0, 0, [(0.014, 0.158), (0.028, 0.172), (0.025, 0.176)], "#4a3a2c", 20, 1.0, 12)
    m.lathe(0, 0, [(0.022, 0.172), (0.026, 0.188), (0.016, 0.204), (0.006, 0.226), (0.001, 0.234)], "#ffb02a", 20, 1.6, 12)
    m.lathe(0.004, 0.002, [(0.012, 0.18), (0.011, 0.2), (0.001, 0.222)], "#ffe27a", 14, 1.8, 9)


def mole(m, h, name):
    """Molenstück: Länge 1 (x, wird gestreckt), y = 0 an der Wasserlinie."""
    prof = [(-0.062, -0.25), (-0.05, 0.02), (-0.038, 0.038), (-0.03, 0.058), (-0.02, 0.064), (0.02, 0.064),
            (0.03, 0.058), (0.038, 0.038), (0.05, 0.02), (0.062, -0.25)]
    n = len(prof)
    verts, faces = [], []
    for x in (-0.5, 0.5):
        verts += [(x, y, z) for z, y in prof]
    for i in range(n - 1):
        faces.append([i, i + n, i + n + 1, i + 1])
    faces += [list(range(n))[::-1], [n + i for i in range(n)]]
    m.solid(verts, faces, h["wall"])
    m.box(0, 0.062, 0, 1.0, 0.007, 0.046, h["cap"], bevel=0.0)


def mole_head(m, h, name):
    m.lathe(0, 0, [(0.088, -0.25), (0.066, 0.02), (0.052, 0.058), (0.048, 0.072), (0.04, 0.076)], h["wall"], 24, 1.0, 12)
    m.lathe(0, 0, [(0.042, 0.074), (0.044, 0.082), (0.03, 0.084)], h["cap"], 28, 1.0, 14)
    m.lathe(0, 0, [(0.022, 0.08), (0.016, 0.12), (0.022, 0.124), (0.022, 0.13)], h["tower"], 20, 1.0, 10)
    hip(m, 0.128, 0.026, 0.022, h["accent"], sides=10, turn=0)


def pier(m, h, name):
    """Holzsteg von z = 0 bis 0.43, Deck bei y = 0.082 über Wasser."""
    for k in range(14):
        m.box((rnd(k, 23) - 0.5) * 0.008, 0.075 + rnd(k, 29) * 0.003, 0.03 + k * 0.031, 0.11 + rnd(k, 31) * 0.014, 0.013,
              0.028, "#97704a", bevel=0.003, k=0.85 + rnd(k, 3) * 0.3)
    for k in range(4):
        for x in (-0.052, 0.052):
            top = 0.108 + rnd(k, x * 100) * 0.016
            m.lathe(x, 0.06 + k * 0.13, [(0.012, -0.25), (0.012, top), (0.007, top + 0.009)], "#5d4129", 8, 1.0, 5)
    if m.hi:
        for x in (-0.05, 0.05):
            m.tube((x, 0.07, 0.02), (x, 0.07, 0.45), 0.006, "#5d4129")


def crane(m, h, name):
    """Hölzerner Tretradkran, Ausleger nach +z."""
    w = "#7a5434"
    m.box(0, 0, 0, 0.07, 0.012, 0.07, h["cap"], bevel=0.003)
    for x in (-0.022, 0.022):
        m.tube((x, 0.008, -0.014), (0, 0.15, 0.03), 0.0055, w)
    m.tube((0, 0.008, -0.04), (0, 0.15, 0.03), 0.004, w)
    m.tube((0, 0.145, 0.025), (0, 0.17, 0.085), 0.005, w)
    m.tube((0, 0.17, 0.085), (0, 0.07, 0.085), 0.0014, "#4a3826", 3)
    m.box(0, 0.05, 0.085, 0.026, 0.022, 0.022, "#b59a6b", bevel=0.005)
    n = 12 if m.hi else 6
    pts = [(0.028, 0.045 + math.sin(i / n * TAU) * 0.034, -0.012 + math.cos(i / n * TAU) * 0.034) for i in range(n + 1)]
    for a, b in zip(pts, pts[1:]):
        m.tube(a, b, 0.004, w)
    if m.hi:
        for i in range(0, n, 2):
            m.tube((0.028, 0.045, -0.012), pts[i], 0.002, w, 3)


def cargo(m, h, name):
    for i in range(7):
        x = (i % 4) * 0.02 - 0.03 + (0.01 if i > 3 else 0)
        amphora(m, x, 0, -0.018 if i > 3 else 0.004, 1.9)
    for i in range(3):
        m.box(0.062 + (i % 2) * 0.012, 0.0 if i < 2 else 0.027, -0.012 + i * 0.012, 0.038, 0.027, 0.03,
              "#b59a6b" if i % 2 else "#93774e", bevel=0.007)
    for x, z in ((-0.07, 0.01), (-0.078, -0.016)):
        m.lathe(x, z, [(0.012, 0), (0.016, 0.016), (0.012, 0.033)], "#8a5f36", 10)


def bollard(m, h, name):
    m.lathe(0, 0, [(0.012, -0.004), (0.009, 0.024), (0.015, 0.03), (0.012, 0.038), (0.002, 0.041)], "#5d4a34", 8, 1.0, 5)


def shore_rock(m, h, name, seed):
    m.rock(0, 0, 0, 1.0, "#948a76" if seed != 2 else "#83805f", seed * 3 + 1)


def cothon(m, h, name):
    """Karthagos Doppelhafen: x = Seite, z = seewärts, y = 0 an der Wasserlinie (Kai bei 0.1)."""
    top = 0.1
    fine = m.hi

    def wall(points, width):
        normals = []
        for i, p in enumerate(points):
            a, b = points[max(0, i - 1)], points[min(len(points) - 1, i + 1)]
            length = math.hypot(b[0] - a[0], b[1] - a[1]) or 1
            normals.append((-(b[1] - a[1]) / length, (b[0] - a[0]) / length))
        w = width / 2
        prof = [(-w - 0.022, -0.25, "#6d6248"), (-w - 0.012, 0.03, "#8a8060"), (-w, 0.04, h["wall"]), (-w, top - 0.014, h["wall"]),
                (-w - 0.006, top - 0.01, h["cap"]), (-w + 0.008, top, h["cap"]), (w - 0.008, top, h["cap"]),
                (w + 0.006, top - 0.01, h["wall"]), (w, top - 0.014, h["wall"]), (w, 0.04, "#8a8060"),
                (w + 0.012, 0.03, "#6d6248"), (w + 0.022, -0.25, "#6d6248")]
        for k in range(len(prof) - 1):
            (o0, y0, col), (o1, y1, _) = prof[k], prof[k + 1]
            verts = [(x + nx * o, y, z + nz * o) for (x, z), (nx, nz) in zip(points, normals) for o, y in ((o0, y0), (o1, y1))]
            faces = [[i * 2, i * 2 + 1, i * 2 + 3, i * 2 + 2] for i in range(len(points) - 1)]
            m.add(verts, faces, col)
        for x, z in (points[0], points[-1]):
            m.lathe(x, z, [(w + 0.03, -0.25), (w + 0.01, 0.045), (w + 0.006, top), (w - 0.012, top + 0.009)], h["wall"], 14, 1.0, 8)
        if not fine:
            return
        for i in range(1, len(points)):
            (ax, az), (bx, bz) = points[i - 1], points[i]
            length = math.hypot(bx - ax, bz - az)
            count = max(1, round(length / 0.055))
            nx, nz = normals[i]
            for k in range(count):
                t = (k + 0.5) / count
                for s in (-1, 1):
                    m.box(ax + (bx - ax) * t + nx * s * (w - 0.012), top - 0.008, az + (bz - az) * t + nz * s * (w - 0.012),
                          length / count * 0.9, 0.015, 0.024, h["cap"], bevel=0.004, k=0.9 + rnd(i, k + s) * 0.2,
                          rot=-math.atan2(bz - az, bx - ax))

    # Handelsbecken (rechteckig mit runden Ecken); Seite s liegt bei x = -s
    basin = [(0.075, 0.49)]
    for cs, co, a0 in ((-0.22, 0.4, PI / 2), (-0.22, 0.12, PI), (0.22, 0.12, PI * 1.5), (0.22, 0.4, 0)):
        n = 7 if fine else 2
        basin += [(-(cs + math.cos(a0 + i / n * PI / 2) * 0.09), co + math.sin(a0 + i / n * PI / 2) * 0.09) for i in range(n + 1)]
    basin.append((-0.075, 0.49))
    wall(basin, 0.075)
    # Speicher an der Landseite
    for i in range(-2, 3):
        x = i * 0.11
        m.box(x, top - 0.004, 0.03, 0.088, 0.05, 0.055, h["house"], bevel=0.004, k=1.0 + (rnd(i) - 0.5) * 0.14)
        gable(m, top + 0.046, 0.088, 0.026, 0.056, h["roof"], wall=h["house"], x=x, z=0.03)
        m.opening(x, top, 0.0582, 0.022, 0.034, "#4a3220")
        m.opening(x, top, 0.0018, 0.022, 0.034, "#4a3220", face="-z")

    # Runder Kriegshafen mit Schiffshäusern
    ox, oz = 0.0, 0.94
    gap = TAU * 1.5 / 22
    back = -PI / 2

    def arc(r, t):
        a = back + gap + t * (TAU - gap * 2)
        return (ox + math.cos(a) * r, oz + math.sin(a) * r)

    n = 56 if fine else 20
    wall([arc(0.446, i / n) for i in range(n + 1)], 0.11)
    sheds = 22
    for i in range(sheds + 1):
        for r in (0.392, 0.45):
            x, z = arc(r, i / sheds)
            if fine:
                m.column(x, top - 0.004, z, 0.0085, 0.066, "#f2e6c8")
            elif r < 0.4 and i % 2 == 0:
                m.column(x, top - 0.004, z, 0.01, 0.066, "#f2e6c8")
    for i in range(sheds):
        t0, t1 = i / sheds, (i + 0.93) / sheds
        tone = 1.0 + (rnd(i, 5) - 0.5) * 0.2

        def roof(r, c, t0=t0, t1=t1):
            x, z = arc(0.38 + c * 0.082, t0 + (t1 - t0) * r)
            return (x, top + 0.06 + math.sin(r * PI) * 0.028 + c * 0.006, z)

        m.sheet(4 if fine else 2, 1, roof, h["roof"], tone)
        x, z = arc(0.381, (t0 + t1) / 2)
        if fine:
            m.tube((arc(0.38, (t0 + t1) / 2)[0], top + 0.09, arc(0.38, (t0 + t1) / 2)[1]),
                   (arc(0.462, (t0 + t1) / 2)[0], top + 0.096, arc(0.462, (t0 + t1) / 2)[1]), 0.005, h["cap"])

    # Admiralitätsinsel
    m.lathe(ox, oz, [(0.19, -0.25), (0.163, 0.035), (0.15, 0.045), (0.146, top - 0.012), (0.152, top - 0.006),
                     (0.134, top)], h["wall"], 30, 1.0, 14)
    m.lathe(ox, oz, [(0.134, top - 0.002), (0.001, top + 0.001)], h["cap"], 30, 1.0, 14)
    m.lathe(ox, oz, [(0.076, top), (0.068, top + 0.012), (0.066, top + 0.09)], h["house"], 18, 1.0, 9)
    for i in range(12):
        a = i / 12 * TAU
        m.column(ox + math.cos(a) * 0.096, top, oz + math.sin(a) * 0.096, 0.0075, 0.072, "#f2e6c8")
        m.opening(ox + math.cos(a) * 0.0668, top + 0.035, oz + math.sin(a) * 0.0668, 0.012, 0.024,
                  face="x" if abs(math.cos(a)) > 0.7 and math.cos(a) > 0 else "z") if fine and i % 3 == 0 else None
    m.lathe(ox, oz, [(0.11, top + 0.07), (0.11, top + 0.082), (0.072, top + 0.096)], h["accent"], 24, 1.0, 12)
    m.lathe(ox, oz, [(0.066, top + 0.09), (0.058, top + 0.112)], h["tower"], 18, 1.0, 9)
    dome(m, ox, top + 0.11, oz, 0.058, 0.044, "#e2b24a", 18)
    m.lathe(ox, oz, [(0.004, top + 0.15), (0.008, top + 0.162), (0.001, top + 0.178)], "#e2b24a", 8)

    # Leuchtturm an der Einfahrt (Feuerschein bei y = top + 0.235)
    lx, lz = 0.31, 0.49
    m.lathe(lx, lz, [(0.098, -0.25), (0.074, 0.05), (0.068, top + 0.012), (0.054, top + 0.026)], h["wall"], 16, 1.0, 8)
    m.box(lx, top + 0.022, lz, 0.078, 0.09, 0.078, h["tower"], bevel=0.009, top=0.84)
    m.box(lx, top + 0.11, lz, 0.074, 0.012, 0.074, h["accent"], bevel=0.003)
    m.lathe(lx, lz, [(0.03, top + 0.12), (0.026, top + 0.17), (0.046, top + 0.182), (0.046, top + 0.192)], h["tower"], 14, 1.0, 8)
    m.lathe(lx, lz, [(0.016, top + 0.19), (0.03, top + 0.206)], "#4a3a2c", 10)
    m.lathe(lx, lz, [(0.024, top + 0.202), (0.027, top + 0.22), (0.014, top + 0.242), (0.001, top + 0.27)], "#ffb02a", 9, 1.6)

    # Felsen an der Außenkante
    for i in range(30):
        if i < 20:
            x, z = arc(0.515 + rnd(i, 51) * 0.035, (rnd(i, 53) * 20) % 1)
        else:
            x, z = (1 if i % 2 else -1) * (0.36 + rnd(i, 55) * 0.04), rnd(i, 57) * 0.5
        m.rock(x, 0.004, z, 0.018 + rnd(i, 59) * 0.03, "#948a76", i)


# ---------------------------------------------------------------- Lager (Farben kommen aus dem Spiel)


def camp_stake(m, c, name):
    m.lathe(0, 0, [(0.019, -0.2), (0.0175, 0.082), (0.011, 0.104), (0.001, 0.122)], "#ffffff", 7, 1.0, 4)
    if m.hi:
        m.lathe(0, 0, [(0.0205, 0.052), (0.0205, 0.06)], "#a09080", 7)


def camp_tent(m, c, name):
    """Grundfläche 1×1, Höhe ≈ 0.75; Eingang nach +z."""
    for side in (-1, 1):
        def cloth(r, t, side=side):
            sag = math.sin(t * PI) * 0.06 * math.sin(r * PI) + abs(math.sin(t * PI * 3)) * 0.02 * (1 - r)
            return (side * (0.5 * (1 - r) - sag * 0.6), 0.72 * r - sag * 0.4, (t - 0.5) * (1.06 - 0.1 * r))

        m.sheet(5 if m.hi else 1, 8 if m.hi else 1, cloth, "#ffffff", 1.0 if side > 0 else 0.86)
    for z in (-0.5, 0.5):
        m.add([(-0.47, 0, z * 0.96), (0.47, 0, z * 0.96), (0, 0.69, z * 0.95)], [[0, 1, 2]], "#d0d0d0")
    m.add([(-0.15, 0, 0.505), (0.15, 0, 0.505), (0, 0.42, 0.497)], [[0, 1, 2]], "#2c2520")
    m.tube((0, 0.73, -0.6), (0, 0.73, 0.6), 0.022, "#8a7a68")


def camp_chief(m, c, name):
    m.lathe(0, 0, [(0.082, -0.02), (0.074, 0.004), (0.073, 0.082)], "#ffffff", 16, 1.0, 8)
    m.opening(0, 0.0, 0.0755, 0.04, 0.062, "#2c2520")


def camp_chief_roof(m, c, name):
    n = 16 if m.hi else 8
    for i in range(n):
        def cloth(r, t, i=i):
            a = (i + t) / n * TAU
            k = (1 - r) * 0.104 * (1 - 0.06 * math.sin(t * PI))
            return (math.cos(a) * k, 0.078 + r * 0.115 - math.sin(r * PI) * 0.014, math.sin(a) * k)

        m.sheet(4 if m.hi else 1, 2 if m.hi else 1, cloth, "#ffffff", 1.0 if i % 2 else 0.84)
    m.tube((0, 0.18, 0), (0, 0.228, 0), 0.0045, "#6a5540")


def camp_fire(m, c, name):
    for i in range(8):
        a = i / 8 * TAU
        m.rock(math.cos(a) * 0.036, 0.008, math.sin(a) * 0.036, 0.015, "#8a8478", i)
    for a in (0.4, 2.0, 4.1):
        m.tube((math.cos(a) * 0.032, 0.008, math.sin(a) * 0.032), (-math.cos(a) * 0.006, 0.026, -math.sin(a) * 0.006), 0.006, "#4a3526")
    m.lathe(0, 0, [(0.017, 0.012), (0.015, 0.035), (0.006, 0.055), (0.001, 0.07)], "#ff8f24", 8, 1.7)
    m.lathe(0.003, 0, [(0.008, 0.016), (0.007, 0.032), (0.001, 0.05)], "#ffd966", 6, 1.8)


def camp_pole(m, c, name):
    m.tube((0, -0.02, 0), (0, 0.3, 0), 0.0065, "#5d4129", 6)
    m.tube((0, 0.285, 0), (0.096, 0.285, 0), 0.004, "#5d4129")
    m.lathe(0, 0, [(0.011, 0.298), (0.008, 0.31), (0.001, 0.322)], "#d2a94e", 8)


def camp_banner(m, c, name):
    m.sheet(4 if m.hi else 1, 6 if m.hi else 1, lambda r, t: (
        0.008 + t * 0.085, 0.282 - r * 0.074 - (r * 0.012 if 0.3 < t < 0.7 else 0), math.sin(t * PI * 2) * 0.008 * (0.3 + r)),
        "#ffffff", up=False)


# ---------------------------------------------------------------- Dichte Bebauung (sparsam: viele je Stadt)


def slopes(m, y, w, h, d, color, wall, x=0.0, z=0.0, along="x", over=0.005):
    """Schlichtes Satteldach in zwei Ziegellagen je Seite mit hellem First."""

    def place(u, yy, v):
        return (x + u, yy, z + v) if along == "x" else (x + v, yy, z + u)

    half, length = d / 2 + over, w + over * 2
    low = y - h * over / (d / 2)
    mid_y, top = low + (y + h - low) * 0.5 + 0.0015, y + h
    for side in (-1, 1):
        if m.hi:
            m.sheet(1, 1, lambda r, c: place((c - 0.5) * length, low + (mid_y - low) * r, side * half * (1 - r * 0.5)), color, 0.9)
            m.sheet(1, 1, lambda r, c: place((c - 0.5) * length, mid_y - 0.0015 + (top - mid_y + 0.0015) * r, side * half * 0.5 * (1 - r)), color, 1.08)
        else:
            m.sheet(1, 1, lambda r, c: place((c - 0.5) * length, low + (top - low) * r, side * half * (1 - r)), color)
    for end in (-1, 1):
        u = end * w / 2
        m.add([place(u, y, -d / 2), place(u, y, d / 2), place(u, top - 0.001, 0)], [[0, 1, 2]], wall)
    if m.hi:
        m.sheet(1, 1, lambda r, c: place((c - 0.5) * length, top + 0.0012, (r - 0.5) * 0.008), color, 1.25)


def block(m, x, z, w, h, d, wall, c, roof=0.024, color=None, name="rome", along="x"):
    """Ein Baukörper samt Dach; der Sockel reicht ins Gelände."""
    m.box(x, -0.25, z, w, 0.25 + h, d, wall, bevel=0.0)
    if name == "punic":  # Flachdach mit Brüstung
        m.box(x, h, z, w + 0.005, 0.007, d + 0.005, c["cap"], bevel=0.0)
        if m.hi:
            m.box(x, h + 0.007, z, w * 0.5, 0.004, d * 0.55, c["roof"], bevel=0.0)
        return
    color = color or c["roof"]
    if along == "x":
        slopes(m, h, w, roof, d, color, wall, x=x, z=z)
    else:
        slopes(m, h, d, roof, w, color, wall, x=x, z=z, along="z")


def panes(m, w, h, d, floors=1):
    """Tür und Fenster auf den Längsseiten; in der Ferne nur ein dunkler Streifen."""
    for s, face in ((1, "z"), (-1, "-z")):
        z = s * (d / 2 + 0.0008)
        if not m.hi:
            if s > 0:
                m.opening(0, h * 0.45, z, w * 0.62, h * 0.2, face=face, arch=False)
            continue
        door = -w * 0.24 * s
        m.opening(door, 0, z, 0.02, 0.038, face=face)
        for f in range(floors):
            y = h - 0.03 - f * 0.038
            for x in (-w * 0.3, 0, w * 0.3):
                if y > 0.04 or abs(x - door) > 0.02:
                    m.opening(x, y, z, 0.012, 0.018, face=face, arch=False)


def dense(m, c, name, v):
    """Haustypen für Zeilen: Reihenhaus, Mietshaus, Langhaus, Giebelhaus, Hofhaus, Häuschen."""
    wall = c["house"][v % 4]
    color = c["roof" if v % 2 == 0 else "roof2"]
    if v == 0:
        block(m, 0, 0, 0.112, 0.07, 0.086, wall, c, 0.042, color, name)
        panes(m, 0.112, 0.07, 0.086)
    elif v == 1:
        block(m, 0, 0, 0.1, 0.12, 0.086, wall, c, 0.036, color, name)
        panes(m, 0.1, 0.12, 0.086, 3)
    elif v == 2:
        block(m, 0, 0, 0.15, 0.062, 0.084, wall, c, 0.038, color, name)
        panes(m, 0.15, 0.062, 0.084)
    elif v == 3:
        block(m, 0, 0, 0.09, 0.078, 0.09, wall, c, 0.044, color, name, along="z")
        panes(m, 0.09, 0.078, 0.09)
    elif v == 4:
        for x, z, w, d, a in ((0, -0.066, 0.16, 0.056, "x"), (0, 0.066, 0.16, 0.056, "x"),
                              (-0.055, 0, 0.05, 0.076, "z"), (0.055, 0, 0.05, 0.076, "z")):
            block(m, x, z, w, 0.064 if z <= 0 else 0.052, d, wall, c, 0.028, color, name, along=a)
        m.box(0, -0.2, 0, 0.07, 0.204, 0.08, c["stone"], bevel=0.0)
        if m.hi:
            m.opening(0, 0, 0.095, 0.024, 0.038)
            for x in (-0.052, 0.052):
                m.opening(x, 0.02, 0.095, 0.012, 0.018, arch=False)
    else:
        m.box(0, -0.25, 0, 0.074, 0.302, 0.08, wall, bevel=0.0)
        if name == "punic":
            dome(m, 0, 0.052, 0, 0.032, 0.03, c["cap"], 8)
        else:
            corners = [(0.043, 0.047), (-0.043, 0.047), (-0.043, -0.047), (0.043, -0.047)]
            for i in range(4):
                (ax, az), (bx, bz) = corners[i], corners[(i + 1) % 4]
                m.add([(ax, 0.05, az), (bx, 0.05, bz), (0, 0.092, 0)], [[0, 2, 1]], color, 1.0 + (i % 2) * 0.14)
        panes(m, 0.074, 0.052, 0.08)


def villa(m, c, name):
    """Landgut mit Innenhof, 0.23 × 0.18."""
    wall = c["house"][0]
    m.box(0, -0.25, 0, 0.25, 0.253, 0.2, c["stone"], bevel=0.0)
    for x, z, w, d, h, a in ((0, -0.062, 0.21, 0.046, 0.055, "x"), (-0.082, 0.014, 0.044, 0.108, 0.042, "z"),
                             (0.082, 0.014, 0.044, 0.108, 0.042, "z"), (-0.05, 0.068, 0.082, 0.028, 0.032, "x"),
                             (0.05, 0.068, 0.082, 0.028, 0.032, "x")):
        block(m, x, z, w, h, d, wall, c, 0.022, c["roof"], name, along=a)
    for i in range(5):
        x = -0.05 + i * 0.025
        m.cyl(x, 0.003, -0.032, 0.0035, 0.03, c["cap"], 6)
    m.box(0, 0.032, -0.032, 0.116, 0.005, 0.016, c["roof2"], bevel=0.0)
    m.lathe(0, 0.012, [(0.018, 0.003), (0.018, 0.009), (0.013, 0.009)], c["cap"], 10)
    m.lathe(0, 0.012, [(0.013, 0.008), (0.001, 0.0085)], "#4f8598", 10)
    for x in (-0.038, 0.038):
        m.rock(x, 0.012, 0.03, 0.012, "#5d7a34", 3, 1.0, 1.0)
    if m.hi:
        for x in (-0.06, -0.02, 0.02, 0.06):
            m.opening(x, 0.012, -0.0855, 0.01, 0.02, face="-z")


def plaza(m, c, name):
    """Forumsplatz 0.46 × 0.32: Steinplatten, Säulenhallen an zwei Seiten, Standbild; Boden y = 0."""
    w, d = 0.46, 0.32
    m.box(0, -0.25, 0, w, 0.256, d, c["foot"], bevel=0.0)
    nx, nz = (10, 7) if m.hi else (2, 2)
    for i in range(nx):
        for j in range(nz):
            m.sheet(1, 1, lambda r, cc, i=i, j=j: (-w / 2 + (i + 0.04 + cc * 0.92) * w / nx, 0.0072,
                                                   -d / 2 + (j + 0.04 + r * 0.92) * d / nz),
                    "#ddd0ae", 0.94 + rnd(i, j) * 0.14)
    for s in (-1, 1):  # Säulenhallen an den Schmalseiten
        x = s * (w / 2 - 0.028)
        m.box(s * (w / 2 - 0.008), 0.006, 0, 0.014, 0.06, d * 0.84, c["wall"], bevel=0.002)
        for i in range(8):
            z = -d * 0.4 + i * d * 0.8 / 7
            if m.hi:
                m.column(x - s * 0.012, 0.006, z, 0.0048, 0.052, "#fbf6ea")
            elif i % 3 == 0:
                m.cyl(x - s * 0.012, 0.006, z, 0.005, 0.052, "#fbf6ea", 4)
        slopes(m, 0.062, d * 0.86, 0.016, 0.052, c["roof"], c["cap"], x=x, along="z")
    m.box(0.02, 0.006, 0.085, 0.028, 0.026, 0.028, c["cap"], bevel=0.003)
    m.lathe(0.02, 0.085, [(0.007, 0.032), (0.009, 0.048), (0.004, 0.062), (0.006, 0.07), (0.001, 0.078)], "#5f7a68", 7)
    for x in (-0.05, 0.09):
        m.column(x, 0.006, -0.04, 0.0065, 0.085, "#fbf6ea")
        m.lathe(x, -0.04, [(0.006, 0.09), (0.008, 0.098), (0.001, 0.112)], "#d9a94a", 7)


def shrine(m, c, name):
    """Zweiter Säulentempel (0.13 × 0.19), Front nach +z, Boden y = 0."""
    for i in range(3):
        m.box(0, -0.25 if i == 0 else i * 0.012, -i * 0.004, 0.14 - i * 0.008, 0.262 if i == 0 else 0.012, 0.2 - i * 0.012, c["cap"], bevel=0.002)
    y = 0.036
    m.box(0, y, -0.034, 0.088, 0.07, 0.1, "#f3ede0", bevel=0.003)
    for i in range(4):
        x = -0.048 + i * 0.032
        m.column(x, y, 0.066, 0.0058, 0.07, "#fffaf0")
        m.column(x, y, 0.035, 0.0058, 0.07, "#fffaf0")
    for x in (-0.048, 0.048):
        for z in (-0.07, -0.035, 0.0):
            m.column(x, y, z, 0.0058, 0.07, "#fffaf0")
    m.box(0, y + 0.07, -0.006, 0.118, 0.013, 0.172, "#e8d9b4", bevel=0.002)
    gable(m, y + 0.083, 0.17, 0.034, 0.118, c["roof"], wall="#efe6d2", z=-0.006, along="z", tiles=8)
    m.opening(0, y, 0.0165, 0.028, 0.048, "#4a3220")


def circus(m, c, name):
    """Rennbahn der Republik: Sandbahn, Mittelmauer, hölzerne Ränge (0.42 × 0.17)."""
    m.box(0, -0.25, 0, 0.4, 0.253, 0.13, "#d9bd84", bevel=0.0)
    m.box(0, 0.003, 0, 0.24, 0.012, 0.016, c["cap"], bevel=0.003)
    for x in (-0.12, 0, 0.12):
        m.lathe(x, 0, [(0.008, 0.012), (0.005, 0.04), (0.001, 0.055)], "#d9a94a", 7)
    for s in (-1, 1):
        for t in range(3):
            m.box(-0.01, -0.2, s * (0.07 + t * 0.013), 0.36, 0.21 + t * 0.012, 0.014, "#9a7650" if t % 2 else "#b18c61", bevel=0.0)
    n = 9 if m.hi else 5
    for i in range(n + 1):  # gerundetes Ende
        a = PI / 2 + i / n * PI
        m.box(-0.19 + math.cos(a) * 0.082, -0.2, math.sin(a) * 0.082, 0.03, 0.232, 0.018, "#b18c61", bevel=0.0, rot=PI / 2 - a)
    for k in range(4):  # Starttore
        m.box(0.2, 0, -0.045 + k * 0.03, 0.018, 0.04, 0.022, c["wall"], bevel=0.002)
    m.box(0.2, 0.04, 0, 0.024, 0.008, 0.125, c["roof"], bevel=0.002)


def aqueduct_pier(m, c, name):
    """Höhe 1, wird gestreckt."""
    m.box(0, 0, 0, 0.03, 1, 0.042, "#d9cbab", bevel=0.0, top=0.94)


def aqueduct_span(m, c, name):
    """Bogenfeld der Länge 0.12 von x = -0.06 bis 0.06, Oberkante y = 0."""
    n = 8 if m.hi else 3
    verts, faces = [], []
    for z in (-0.019, 0.019):
        for k in range(n + 1):
            a = PI - k / n * PI
            verts += [(math.cos(a) * 0.046, -0.072 + math.sin(a) * 0.046, z), (-0.06 + k / n * 0.12, -0.012, z)]
    row = (n + 1) * 2
    for k in range(n):
        a = k * 2
        faces += [[a, a + 2, a + 3, a + 1], [row + a, row + a + 1, row + a + 3, row + a + 2], [a, row + a, row + a + 2, a + 2]]
    m.add(verts, faces, "#d9cbab")
    for x in (-0.054, 0.054):
        m.box(x, -0.074, 0, 0.012, 0.064, 0.04, "#d9cbab", bevel=0.0)
    m.box(0, -0.012, 0, 0.122, 0.018, 0.05, "#e8dcbc", bevel=0.0)
    for z in (-0.019, 0.019):
        m.box(0, 0.006, z, 0.122, 0.008, 0.01, "#e8dcbc", bevel=0.0)
    m.box(0, 0.004, 0, 0.122, 0.005, 0.028, "#4f8598", bevel=0.0)


def tank(m, c, name):
    """Aufsatz des Verteilerturms, y = 0 an der Turmoberkante."""
    m.box(0, -0.012, 0, 0.158, 0.02, 0.158, c["cap"], bevel=0.003)
    for x, z, w, d in ((0, -0.066, 0.15, 0.018), (0, 0.066, 0.15, 0.018), (-0.066, 0, 0.018, 0.114), (0.066, 0, 0.018, 0.114)):
        m.box(x, 0.006, z, w, 0.022, d, c["wall"], bevel=0.003)
    m.box(0, 0.006, 0, 0.114, 0.012, 0.114, "#4f8598", bevel=0.0)


def spring(m, c, name):
    """Quellhaus am Hang mit Wasserbecken; die Leitung beginnt an der Seite -x, Boden y = 0."""
    m.box(0.02, -0.4, 0, 0.17, 0.41, 0.16, c["foot"], bevel=0.004)
    m.box(0.045, 0.01, 0, 0.1, 0.085, 0.12, c["wall"], bevel=0.004)
    gable(m, 0.095, 0.12, 0.038, 0.1, c["roof"], wall=c["wall"], x=0.045, along="z", tiles=7)
    for z in (-0.045, 0.045):
        m.column(-0.012, 0.01, z, 0.008, 0.075, "#fbf6ea")
    m.opening(-0.0058, 0.01, 0, 0.038, 0.058, "#2f4650", face="-x")
    for x, z, w, d in ((-0.085, -0.046, 0.066, 0.012), (-0.085, 0.046, 0.066, 0.012), (-0.116, 0, 0.012, 0.08)):
        m.box(x, -0.2, z, w, 0.228, d, c["cap"], bevel=0.002)
    m.box(-0.082, -0.2, 0, 0.056, 0.22, 0.08, "#4f8598", bevel=0.0)
    for i, (x, z) in enumerate(((0.12, -0.06), (0.13, 0.04), (0.06, 0.1))):
        m.rock(x, 0.01, z, 0.04, "#8d8673", i)


# ---------------------------------------------------------------- Pflanzen des Umlands


def crown(m, x, y, z, r, color, seed, flat=1.0):
    """Weiche Laubkrone."""
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=2 if m.hi else 1, radius=1.0)
    bm.verts.index_update()
    verts = []
    for v in bm.verts:
        p = v.co
        k = 1 + 0.13 * math.sin(p.x * 4.1 + seed) * math.sin(p.y * 3.7 + seed * 2) + 0.08 * math.sin(p.z * 6 + seed)
        verts.append((x + p.x * r * k, y + p.z * r * flat * k, z + p.y * r * k))
    m.add(verts, [[v.index for v in f.verts] for f in bm.faces], color, 1.0)
    bm.free()


def olive_tree(m, c, name):
    m.tube((0, -0.02, 0), (0.004, 0.026, 0), 0.0045, "#6a5238", 5)
    crown(m, 0.006, 0.038, 0.002, 0.022, "#7f9457", 2, 0.78)
    if m.hi:
        crown(m, -0.012, 0.034, -0.008, 0.015, "#93a468", 5, 0.8)


def cypress_tree(m, c, name):
    m.lathe(0, 0, [(0.006, -0.02), (0.005, 0.02)], "#5d4129", 6)
    m.lathe(0, 0, [(0.008, 0.012), (0.021, 0.045), (0.022, 0.08), (0.015, 0.13), (0.0008, 0.178)], "#3f6134", 9, 1.0, 5)


def pine_tree(m, c, name):
    """Schirmpinie."""
    m.tube((0, -0.02, 0), (0.008, 0.09, 0), 0.006, "#7a5434", 6, r2=0.004)
    crown(m, 0.01, 0.108, 0, 0.047, "#4c7036", 3, 0.42)
    if m.hi:
        crown(m, -0.018, 0.098, 0.012, 0.028, "#57803c", 7, 0.46)
        crown(m, 0.035, 0.1, -0.012, 0.026, "#5f873f", 9, 0.46)


def vine(m, c, name):
    """Ein Stück Rebzeile, 0.07 lang (x)."""
    m.box(-0.033, -0.01, 0, 0.0035, 0.034, 0.0035, "#7a5a3a", bevel=0.0)
    for i, x in enumerate((-0.018, 0.016)):
        crown(m, x, 0.017, 0, 0.014, "#5f8a2e" if i else "#6c9634", i + 2, 0.85)
        if not m.hi:
            break
    if not m.hi:
        crown(m, 0.016, 0.017, 0, 0.014, "#5f8a2e", 3, 0.85)


# ---------------------------------------------------------------- Ablauf


def build_all():
    jobs = []
    for name, c in C.items():
        for key, fn in (("wall", wall_body), ("crest", wall_crest), ("tower", tower_body), ("towercap", tower_cap),
                        ("gate", gate), ("temple", temple), ("stoa", stoa), ("terrace", terrace),
                        ("terracetop", terrace_top), ("forum", forum)):
            jobs.append((f"{name}.{key}", lambda m, fn=fn, c=c, name=name: fn(m, c, name)))
        for v in range(4):
            jobs.append((f"{name}.house{v}", lambda m, c=c, name=name, v=v: house(m, c, name, v)))
        for v in range(2):
            jobs.append((f"{name}.hut{v}", lambda m, c=c, name=name, v=v: hut(m, c, name, v)))
        for v in range(6):
            jobs.append((f"{name}.dense{v}", lambda m, c=c, name=name, v=v: dense(m, c, name, v)))
        jobs.append((f"{name}.villa", lambda m, c=c, name=name: villa(m, c, name)))
        h = HARBOR[name]
        for key, fn in (("quayblock", quay_block), ("warehouse", warehouse), ("lighthouse", lighthouse), ("mole", mole),
                        ("molehead", mole_head), ("pier", pier), ("crane", crane), ("cargo", cargo), ("bollard", bollard)):
            jobs.append((f"{name}.{key}", lambda m, fn=fn, h=h, name=name: fn(m, h, name)))
    jobs.append(("greek.theatre", lambda m: theatre(m, C["greek"], "greek")))
    for key, fn in (("plaza", plaza), ("shrine", shrine), ("circus", circus), ("tank", tank), ("spring", spring), ("aqpier", aqueduct_pier), ("aqspan", aqueduct_span)):
        jobs.append((f"rome.{key}", lambda m, fn=fn: fn(m, C["rome"], "rome")))
    for key, fn in (("olive", olive_tree), ("cypress", cypress_tree), ("pine", pine_tree), ("vine", vine)):
        jobs.append((f"nat.{key}", lambda m, fn=fn: fn(m, None, "nat")))
    jobs.append(("punic.cothon", lambda m: cothon(m, HARBOR["punic"], "punic")))
    for v in range(3):
        jobs.append((f"rock{v}", lambda m, v=v: shore_rock(m, None, "", v)))
    for key, fn in (("stake", camp_stake), ("tent", camp_tent), ("chief", camp_chief), ("chiefroof", camp_chief_roof),
                    ("fire", camp_fire), ("pole", camp_pole), ("banner", camp_banner)):
        jobs.append((f"camp.{key}", lambda m, fn=fn: fn(m, None, "camp")))
    return jobs


RAYS = []
for i in range(24):
    y = 1 - 2 * (i + 0.5) / 24
    a = i * 2.399963
    r = math.sqrt(1 - y * y)
    RAYS.append(Vector((math.cos(a) * r, y, math.sin(a) * r)))

#: Bausteine, die im Spiel gestreckt werden oder über dem Gelände hängen: keine Bodenschatten.
NO_GROUND = ("wall", "tower", "terrace", "crest", "towercap", "quayblock", "mole", "cothon", "rock", "banner", "aqpier", "aqspan")


def finish(name, m, collection):
    normals_src = bpy.data.meshes.new(name)
    normals_src.from_pydata([(x, -z, y) for x, y, z in m.v], [], m.f)
    normals_src.update()
    for poly in normals_src.polygons:
        poly.use_smooth = True
    normals_src.set_sharp_from_angle(angle=math.radians(38))
    cols = list(m.c)
    if m.hi:
        # Verschattung backen: Strahlen in die Halbkugel, nahe Treffer verdunkeln
        tree = BVHTree.FromPolygons([Vector(p) for p in m.v], m.f)
        ground = not name.split(".")[-1].startswith(NO_GROUND)
        normals = [Vector((0, 0, 0)) for _ in m.v]
        for poly in normals_src.polygons:
            n = poly.normal
            game = Vector((n.x, n.z, -n.y))
            for i in poly.vertices:
                normals[i] += game * poly.area
        reach = 0.035
        for i, p in enumerate(m.v):
            n = normals[i].normalized()
            origin = Vector(p) + n * 0.0015
            blocked, count = 0.0, 0
            for d in RAYS:
                if d.dot(n) < 0.2:
                    continue
                count += 1
                hit = tree.ray_cast(origin, d, reach)
                if hit[0] is not None:
                    blocked += 1 - hit[3] / reach * 0.7
                elif ground and d.y < -0.05 and -origin.y / d.y < reach and origin.y >= -0.002:
                    blocked += 1 - (-origin.y / d.y) / reach
            s = 1 - min(0.38, blocked / max(1, count) * 0.6)
            cols[i] = tuple(v * s for v in cols[i])
    attr = normals_src.color_attributes.new("Col", "BYTE_COLOR", "POINT")
    for i, col in enumerate(cols):
        # color_srgb speichert die Bytes in sRGB (feine Stufen im Dunkeln), glTF rechnet sie linear zurück
        attr.data[i].color = (*(min(1.0, v) for v in col), 1.0)
    normals_src.color_attributes.active_color = attr
    obj = bpy.data.objects.new(name, normals_src)
    collection.objects.link(obj)


bpy.ops.wm.read_factory_settings(use_empty=True)
stats = {}
for name, fn in build_all():
    for hi in (True, False):
        mesh = Mesh(hi)
        fn(mesh)
        full = name if hi else f"{name}~lo"
        finish(full, mesh, bpy.context.scene.collection)
        stats[full] = sum(len(f) - 2 for f in mesh.f)

OUT.parent.mkdir(parents=True, exist_ok=True)
bpy.ops.export_scene.gltf(
    filepath=str(OUT), export_format="GLB", export_yup=True, export_animations=False,
    export_materials="NONE", export_vertex_color="ACTIVE", export_texcoords=False,
)


def compact(path):
    data = path.read_bytes()
    jlen = struct.unpack_from("<I", data, 12)[0]
    doc = json.loads(data[20 : 20 + jlen])
    blob = data[28 + jlen :]
    kinds = {5121: np.uint8, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
    sizes = {"SCALAR": 1, "VEC3": 3, "VEC4": 4}

    def read(index):
        acc = doc["accessors"][index]
        view = doc["bufferViews"][acc["bufferView"]]
        kind, n = kinds[acc["componentType"]], sizes[acc["type"]]
        start = view.get("byteOffset", 0) + acc.get("byteOffset", 0)
        arr = np.frombuffer(blob, kind, acc["count"] * n, start).reshape(acc["count"], n)
        return arr / np.iinfo(kind).max if acc.get("normalized") else arr

    out, views, accessors = bytearray(), [], []

    def write(arr, component, kind, target, stride=None, normalized=False, bounds=False):
        while len(out) % 4:
            out.append(0)
        view = {"buffer": 0, "byteOffset": len(out), "byteLength": arr.nbytes, "target": target}
        if stride:
            view["byteStride"] = stride
        out.extend(arr.tobytes())
        views.append(view)
        acc = {"bufferView": len(views) - 1, "componentType": component, "count": len(arr), "type": kind}
        if normalized:
            acc["normalized"] = True
        if bounds:
            acc["min"], acc["max"] = arr[:, :3].min(0).tolist(), arr[:, :3].max(0).tolist()
        accessors.append(acc)
        return len(accessors) - 1

    for mesh in doc["meshes"]:
        prim = mesh["primitives"][0]
        att = prim["attributes"]
        pos = read(att["POSITION"])
        assert np.abs(pos).max() < SCALE, mesh["name"]
        p = np.zeros((len(pos), 4), np.int16)
        p[:, :3] = np.round(pos / SCALE * 32767)
        nrm = np.zeros((len(pos), 4), np.int8)
        nrm[:, :3] = np.round(read(att["NORMAL"]) * 127)
        col = np.full((len(pos), 4), 255, np.uint8)
        col[:, :3] = np.round(np.sqrt(np.clip(read(att["COLOR_0"])[:, :3], 0, 1)) * 255)
        index = read(prim["indices"]).astype(np.uint16 if len(pos) < 65535 else np.uint32).reshape(-1, 1)
        prim["attributes"] = {
            "POSITION": write(p, 5122, "VEC3", 34962, 8, True, True),
            "NORMAL": write(nrm, 5120, "VEC3", 34962, 4, True),
            "COLOR_0": write(col, 5121, "VEC4", 34962, 4, True),
        }
        prim["indices"] = write(index, 5123 if index.dtype == np.uint16 else 5125, "SCALAR", 34963)
    while len(out) % 4:
        out.append(0)
    doc.update(accessors=accessors, bufferViews=views, buffers=[{"byteLength": len(out)}])
    doc["extensionsUsed"] = doc["extensionsRequired"] = ["KHR_mesh_quantization"]
    text = json.dumps(doc, separators=(",", ":")).encode()
    text += b" " * (-len(text) % 4)
    head = struct.pack("<III", 0x46546C67, 2, 28 + len(text) + len(out))
    path.write_bytes(head + struct.pack("<II", len(text), 0x4E4F534A) + text + struct.pack("<II", len(out), 0x004E4942) + out)


compact(OUT)
hi = sum(v for k, v in stats.items() if not k.endswith("~lo"))
lo = sum(v for k, v in stats.items() if k.endswith("~lo"))
print(f"Bausteine: {len(stats) // 2}  Dreiecke fein: {hi}  einfach: {lo}  Datei: {OUT.stat().st_size / 1024:.0f} KB -> {OUT}")
for k in sorted(stats, key=stats.get, reverse=True)[:12]:
    print(k, stats[k])
