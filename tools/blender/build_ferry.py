"""Baut den römischen Truppentransporter (Navis Actuaria) in Blender und exportiert assets/models/ferry.glb.

Aufruf (Blender 4.x/5.x headless) oder mit dem pip-Paket `bpy`:
    blender --background --python tools/blender/build_ferry.py
    python tools/blender/build_ferry.py

Design-Vorgaben:
- Breiter, flacher Rumpf mit einer Ruderreihe je Seite: kein Kriegsschiff (Sporn, Turm), kein Frachter (hoher Rumpf).
- Das Deck zwischen z = -1.15 und z = 1.4 ist eben und frei. Dort steht die Truppe in vier Rotten,
  je zwei beidseits des Mastes (`deckSeats` in src/units/groundFigures.js nutzt dieselben Maße).
- Hoch aufgegeites Segel, damit die Truppe aus der Vogelperspektive sichtbar bleibt.
- Teile mit „Accent“ im Namen sind weiß und werden im Spiel in der Staatsfarbe eingefärbt.
- Spiel-Koordinaten: x = Backbord, y = oben, z = Bug, Wasserlinie y = 0.
"""

import math
import sys
from pathlib import Path

import bpy
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from ship_kit import *  # noqa: E402,F403

OUT = Path(__file__).resolve().parents[2] / "assets" / "models" / "ferry.glb"

DECK_Y = 0.22  # wie im Code-Modell und im Renderer (deckLift)
MAST_Z = 0.12
YARD_Y = 1.98
WHITE, BRONZE, HIDE = "#ffffff", "#c9953f", "#dcc9a0"


def sheer(t):
    return 0.40 + 0.20 * smooth(t, 0.55, 1.05) + 0.26 * smooth(-t, 0.55, 1.05)


def ends(v):
    arc = max(0.0, 1 - (1 - v) ** 2)
    return -(1.45 + 0.60 * arc**0.62), 1.60 + 0.48 * arc**0.6


def breadth(t, v):
    low = min(1.0, v / 0.66)
    section = (1 - (1 - low) ** 2.4) ** 0.6
    plan = max(0.0, 1 - abs(t) ** 2.9) ** (0.62 + 0.35 * (1 - low))
    return 0.018 + 0.60 * section * plan


FORM = HullForm(-0.18, sheer, ends, breadth)


def shell(hull, accent):
    n = 36
    ts = stations(n)
    bands = ((0.0, 0.40, 7, HULL_LOW, 0, 0.5), (0.40, 0.80, 4, HULL, 0.0, 0.5), (0.80, 1.0, 2, HULL, 0.5, 0.75))
    for side in (-1, 1):
        for v0, v1, rows, color, u0, u1 in bands:

            def point(r, c, s=side):
                return FORM.point(s, ts[round(r * n)], v0 + (v1 - v0) * (c**1.5 if v0 == 0 else c))

            grid(hull, n, rows, point, "Hull", color, lambda r, c: (ts[round(r * n)] * 1.4, u0 + (u1 - u0) * c))

        # Schmaler Farbstreifen unter der Reling, knapp vor den Planken
        def stripe(r, c, s=side):
            p = FORM.point(s, ts[1:-1][round(r * (n - 2))], 0.84 + 0.10 * c)
            return p + vec(s * 0.004, 0, 0)

        grid(accent, n - 2, 1, stripe, "Wood", WHITE, lambda r, c: (r * 3, 0.2 + c * 0.2))

        def inside(r, c, s=side):
            t = stations(28, 0.985)[round(r * 28)]
            low = max(0.0, (0.19 + 0.18) / (sheer(t) + 0.18))
            p = FORM.point(s, t, low + (1 - low) * c)
            p[0] = s * max(0.004, abs(p[0]) - 0.034)
            return p

        grid(hull, 28, 2, inside, "Hull", FRAME, lambda r, c: (r * 2.8, c * 0.25))

        cap, wale = [], []
        for t in stations(32):
            p = FORM.point(side, t, 1.0)
            a, b = side * (abs(p[0]) + 0.015), side * max(0.0, abs(p[0]) - 0.045)
            cap.append([(a, p[1] - 0.01, p[2]), (a, p[1] + 0.02, p[2]), (b, p[1] + 0.02, p[2]), (b, p[1] - 0.01, p[2])])
            p = FORM.point(side, t, 0.40)
            a, b = p[0] + side * 0.02, p[0] - side * 0.01
            wale.append([(b, p[1] - 0.016, p[2]), (a, p[1] - 0.016, p[2]), (a, p[1] + 0.016, p[2]), (b, p[1] + 0.016, p[2])])
        sweep(hull, cap, TRIM)
        sweep(hull, wale, WALE)

    # Kiel mit Vor- und Achtersteven
    path = [vec(0, -0.18 + (sheer(-1) + 0.18) * v, ends(v)[0]) for v in np.linspace(1, 0, 13) ** 1.6]
    path += [vec(0, -0.18 + (sheer(1) + 0.18) * v, ends(v)[1]) for v in np.linspace(0, 1, 13) ** 1.6]
    sections = []
    for i, p in enumerate(path):
        d = unit(path[min(i + 1, len(path) - 1)] - path[max(i - 1, 0)])
        out = vec(0, -d[2], d[1])
        a, b = p - out * 0.03, p + out * 0.032
        sections.append([a - vec(0.028, 0, 0), a + vec(0.028, 0, 0), b + vec(0.028, 0, 0), b - vec(0.028, 0, 0)])
    sweep(hull, sections, WALE)

    # Bug: nach innen gerollter Vorsteven mit Bronzeband und Schiffsauge, kein Rammsporn
    y, z = sheer(1), ends(1)[1]
    tube(hull, [(0, y - 0.12, z - 0.01), (0, y + 0.08, z + 0.03), (0, y + 0.20, z), (0, y + 0.21, z - 0.08), (0, y + 0.15, z - 0.09)], 0.042, 0.022, SPAR, sides=8, steps=14)
    box(hull, (0, y + 0.02, z + 0.014), (0.090, 0.035, 0.095), BRONZE, "Iron")
    for side in (-1, 1):
        c = FORM.at(side, 1.72, 0.30)
        f = unit(FORM.at(side, 1.76, 0.30) - FORM.at(side, 1.68, 0.30))
        u = unit(FORM.at(side, 1.72, 0.34) - FORM.at(side, 1.72, 0.26))
        n = np.cross(u, f)
        n = unit(n if n[0] * side > 0 else -n)
        for size, out, color in ((1.0, 0.006, WHITE), (0.5, 0.010, DARK)):
            w, h = (0.062, 0.034) if size == 1.0 else (0.022, 0.022)
            rim = [c + n * out + f * math.cos(a) * w + u * math.sin(a) * h for a in np.linspace(0, math.tau, 13)[:-1]]
            hull.add(rim, [list(range(12))], [(0, 0.3)] * 12, "Clay", color)

    # Heck: hoher, nach vorn geschwungener Fächer (Aplustre)
    y, z = sheer(-1), ends(1)[0]
    for k, spread in enumerate((-0.10, -0.05, 0.0, 0.05, 0.10)):
        lift = 0.40 - abs(spread) * 0.9
        curve = [(0, y - 0.16, z + 0.035), (spread * 0.2, y + 0.12, z - 0.05), (spread * 0.7, y + lift * 0.75, z - 0.02), (spread * 1.2, y + lift, z + 0.13), (spread * 1.3, y + lift - 0.05, z + 0.22)]
        tube(hull, curve, 0.034, 0.012, SPAR if k % 2 else TRIM, sides=6, steps=12)
    box(hull, (0, y + 0.12, z - 0.05), (0.11, 0.05, 0.08), BRONZE, "Iron", rot_x=0.1)


def deck(hull):
    def flat(y, z0, z1, rows):
        def point(r, c):
            z = z0 + (z1 - z0) * r
            return ((c * 2 - 1) * max(0.004, abs(FORM.at(1, z, y)[0]) - 0.03), y, z)

        grid(hull, rows, 6, point, "Deck", DECK, lambda r, c: (r * abs(z1 - z0) * 0.8, 0.5 + point(r, c)[0] * 0.8))

    flat(DECK_Y, -1.98, 2.0, 28)
    # Erhöhtes Achterdeck für Steuermann und Offiziere
    flat(0.34, -1.99, -1.22, 8)
    half = abs(FORM.at(1, -1.22, 0.34)[0]) - 0.03
    box(hull, (0, 0.28, -1.215), (half * 2, 0.12, 0.02), HULL, "Hull")
    box(hull, (0, 0.338, -1.208), (half * 2, 0.026, 0.035), FRAME)
    box(hull, (0, 0.26, -1.17), (0.18, 0.035, 0.07), TRIM)

    for side in (-1, 1):
        for z in np.linspace(-1.05, 1.35, 13):  # Spanten am Schanzkleid
            p = FORM.rail(side, z, -0.045)
            box(hull, (p[0], (DECK_Y + p[1]) / 2, z), (0.022, p[1] - DECK_Y, 0.024), WALE)

    # Mast mit Fischung und Taubund
    box(hull, (0, DECK_Y + 0.02, MAST_Z), (0.13, 0.04, 0.16), FRAME)
    tube(hull, [(0, DECK_Y, MAST_Z), (0, 2.22, MAST_Z)], 0.036, 0.020, SPAR, sides=9)
    ball(hull, (0, 2.23, MAST_Z), (0.030, 0.030, 0.030), BRONZE, "Iron")
    for h in (0.45, 1.90, 2.08):
        for k in range(3):
            rope(hull, [(math.cos(a) * 0.034, h + k * 0.014, MAST_Z + math.sin(a) * 0.034) for a in np.linspace(0, math.tau, 9)], 0.007)

    # Vorschiff: Landungssteg flach gelascht, Taurolle, Poller
    box(hull, (0.0, DECK_Y + 0.022, 1.60), (0.17, 0.022, 0.42), TRIM, "Deck")
    for z in np.linspace(1.42, 1.78, 6):
        box(hull, (0.0, DECK_Y + 0.038, z), (0.15, 0.010, 0.016), FRAME)
    for side in (-1, 1):
        lathe(hull, (side * 0.24, DECK_Y, 1.52), [(0, 0.020), (0.20, 0.020), (0.205, 0.028), (0.225, 0.028)], SPAR, "Wood", 8, top=TRIM)
    coil(hull, 0.18, DECK_Y, 1.66, 0.045)


def stern_canopy(hull, accent):
    """Gewölbtes Sonnensegel aus Leder über dem Achterdeck, Saum in Staatsfarbe; darunter Vorräte."""
    y, z0, z1, w = 0.34, -1.78, -1.34, 0.25

    def hood(z, a, r=1.0):
        return (math.cos(a) * w * r, y + 0.22 + math.sin(a) * 0.17 * r, z)

    grid(hull, 6, 12, lambda r, c: hood(z0 + (z1 - z0) * r, c * math.pi), "Burlap", HIDE, lambda r, c: (r, c))
    for z in (z0, z1):
        grid(accent, 1, 12, lambda r, c: hood(z - 0.022 + 0.044 * r, c * math.pi, 1.025), "Wood", WHITE, lambda r, c: (c, r * 0.3))
        tube(hull, [hood(z, a, 0.985) for a in np.linspace(0, math.pi, 11)], 0.010, color=SPAR, sides=5)
        for side in (-1, 1):
            tube(hull, [(side * w, y, z), (side * w, y + 0.23, z)], 0.012, color=SPAR, sides=5)
    sack_pile(hull, -0.10, y, -1.62, (2, 1))
    barrel(hull, 0.12, y, -1.62, 0.045, 0.12)
    for side in (-1, 1):  # Reling am Achterdeck
        bar = []
        for z in np.linspace(-1.24, -1.86, 6):
            p = FORM.rail(side, z, -0.016)
            bar.append([(p[0] - 0.010, p[1] + 0.085, z), (p[0] + 0.010, p[1] + 0.085, z), (p[0] + 0.010, p[1] + 0.103, z), (p[0] - 0.010, p[1] + 0.103, z)])
            box(hull, (p[0], p[1] + 0.05, z), (0.015, 0.08, 0.015), FRAME)
        sweep(hull, bar, TRIM)


def shield_row(hull, accent):
    """Scuta der Truppe außen an der Reling: gewölbt, Bronzerand und Buckel."""
    for side in (-1, 1):
        for z in np.linspace(-1.02, 1.12, 11):
            base = FORM.rail(side, z, 0.034) + vec(0, 0.035, 0)
            f = unit(FORM.rail(side, z + 0.05) - FORM.rail(side, z - 0.05))
            n = unit(vec(f[2], 0, -f[0]) * side)

            def face(r, c, grow=1.0, back=0.0):
                a, b = (c * 2 - 1) * grow, (r * 2 - 1) * grow
                return base + f * a * 0.066 + vec(0, b * 0.090, 0) + n * (0.022 * (1 - a * a) - back)

            grid(accent, 1, 4, face, "Wood", WHITE, lambda r, c: (c * 0.2, r * 0.4))
            grid(hull, 1, 4, lambda r, c: face(r, c, 1.10, 0.005), "Iron", BRONZE, lambda r, c: (c * 0.1, r))
            grid(hull, 1, 4, lambda r, c: face(r, c, 1.0, 0.010), "Wood", FRAME, lambda r, c: (c * 0.2, r * 0.4))
            ball(hull, base + n * 0.024, (0.018, 0.024, 0.020), BRONZE, "Iron", rows=4, cols=6)
            box(hull, base + n * 0.022, (0.010, 0.15, 0.010), BRONZE, "Iron")


def steering(hull):
    for side in (-1, 1):
        mount = FORM.rail(side, -1.52, 0.03)
        top = mount + vec(-side * 0.05, 0.24, 0.14)
        neck = mount + vec(side * 0.05, -0.36, -0.20)
        tip = neck + (neck - mount) * 0.75
        box(hull, mount + vec(0, -0.03, 0), (0.09, 0.06, 0.09), FRAME)
        tube(hull, [top, neck, neck + (tip - neck) * 0.8], 0.016, 0.012, SPAR, sides=6)
        tube(hull, [top, top + vec(-side * 0.12, 0.01, 0.01)], 0.010, color=TRIM, sides=5)
        d = tip - neck
        wide = unit(np.cross(d, (1.0, 0, 0)))
        thick = unit(np.cross(wide, d)) * 0.007
        blade = []
        for k, w in ((0.0, 0.016), (0.2, 0.045), (0.6, 0.062), (1.0, 0.052)):
            c = neck + d * k
            blade.append([c + wide * w - thick, c + wide * w + thick, c - wide * w + thick, c - wide * w - thick])
        sweep(hull, blade, TRIM)


def rigging(hull):
    top = vec(0, 2.12, MAST_Z)
    # Zwei Stage je Richtung zu den Bordwänden: Mitte bleibt frei für den Adler
    for side in (-1, 1):
        for z in (1.62, -1.30):
            rope(hull, [top, FORM.rail(side, z, -0.02) + vec(0, 0.02, 0)], 0.007)
        for z in (-0.18, -0.02, 0.14):
            low = FORM.rail(side, z, -0.02) + vec(0, 0.03, 0)
            up = low + (top - low) * 0.09
            for p in (low, up):
                ball(hull, p, (0.012, 0.018, 0.016), FRAME, rows=4, cols=6)
            rope(hull, [low, up], 0.006)
            rope(hull, [up, top - vec(0, 0.05, 0)], 0.006)
        nock = vec(side * 0.74, YARD_Y, MAST_Z + 0.045)
        for f in (0.5, 1.0):
            rope(hull, [vec(0, 2.18, MAST_Z), vec(nock[0] * f, YARD_Y + 0.02, nock[2])], 0.005)
        rope(hull, [nock, FORM.rail(side, -1.24, -0.02) + vec(0, 0.02, 0)], 0.005, sag=0.03)


def oars(name, side):
    """Zwölf Riemen einer Seite als eigenes Teil (Ruderschlag im Spiel)."""
    part = Part(name)
    for z in np.linspace(1.08, -1.12, 12):
        port = FORM.at(side, z, 0.20, -0.02)
        tip = vec(side * (abs(port[0]) + 0.52), -0.045, z - 0.20)
        neck = port + (tip - port) * 0.70
        tube(part, [port, neck], 0.0105, color=SPAR, sides=5)
        d = tip - neck
        wide = unit(np.cross(d, (0, 1.0, 0)))
        blade = []
        for k, w in ((0.0, 0.010), (0.25, 0.026), (1.0, 0.032)):
            c = neck + d * k
            up = vec(0, 0.005, 0)
            blade.append([c + wide * w - up, c + wide * w + up, c - wide * w + up, c - wide * w - up])
        sweep(part, blade, TRIM)
    return part


def oar_ports(hull):
    for side in (-1, 1):
        for z in np.linspace(1.08, -1.12, 12):
            box(hull, FORM.at(side, z, 0.20), (0.012, 0.042, 0.052), DARK)


def build_sail():
    """Halb aufgegeites Rahsegel: kurzes, bauchiges Tuch mit Falten; mittlerer Streifen in Staatsfarbe."""
    width, height, belly = 1.36, 0.56, 0.20
    sail, stripe = Part("Sail", (0, YARD_Y, MAST_Z + 0.045)), Part("SailAccent", (0, YARD_Y, MAST_Z + 0.045))

    def point(r, c):
        x = (c - 0.5) * width * (0.96 + 0.04 * r)
        z = belly * math.sin(math.pi * min(1.0, 0.05 + r * 0.85)) ** 0.8 * (0.30 + 0.70 * math.sin(math.pi * c) ** 0.8)
        z += 0.012 * math.cos(c * 14 * math.pi) * math.sin(math.pi * min(1, r * 1.1))
        # Gegeite Unterkante: zwischen den Geitauen hängt das Tuch in Bögen durch
        scallop = r**3 * 0.07 * (1 - abs(math.sin(c * 5 * math.pi)))
        return (x, -0.024 - r * height + scallop, z + 0.012)

    for a, b, part, mat, color in ((0, 0.52, sail, "Sail", CLOTH), (0.52, 0.74, stripe, "Burlap", WHITE), (0.74, 1.0, sail, "Sail", CLOTH)):
        # Ohne die Reffbänder der Textur: nur die glatte Mitte des Streifens nutzen
        uv = (lambda r, c: (c, r)) if part is stripe else (lambda r, c: (0.001 + c * 0.998, 0.38 + r * 0.26))
        grid(part, 4 if b < 0.6 else 3, 30, lambda r, c: point(a + (b - a) * r, c), mat, color, uv)
    half = width / 2 + 0.06
    tube(sail, [(-half, 0, 0), (0, 0.012, 0), (half, 0, 0)], 0.022, color=SPAR, sides=8)
    for x in np.linspace(-0.46, 0.46, 9) * width:
        rope(sail, [(x, 0.004 + math.cos(a) * 0.026, math.sin(a) * 0.026) for a in np.linspace(0, math.tau, 8)], 0.0069)
    for c in np.linspace(0, 1, 6):  # Geitaue vor dem Tuch
        rope(sail, [vec(*point(r, c)) + vec(0, 0, 0.008) for r in np.linspace(0, 1, 8)], 0.005)
    rope(sail, [point(1, t) for t in np.linspace(0, 1, 31)], 0.0069, color="#b8965f")
    return sail, stripe


bpy.ops.wm.read_factory_settings(use_empty=True)

hull_part, accent_part = Part("Hull"), Part("HullAccent")
shell(hull_part, accent_part)
deck(hull_part)
stern_canopy(hull_part, accent_part)
shield_row(hull_part, accent_part)
oar_ports(hull_part)
steering(hull_part)
rigging(hull_part)

export([hull_part, accent_part, oars("OarsLeft", -1), oars("OarsRight", 1), *build_sail()], atlas_material("ferry"), OUT)
