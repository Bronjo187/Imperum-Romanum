"""Baut eine realistische Mittelmeermöwe (Larus michahellis) mit Blender und schreibt assets/models/gull.glb.

    blender --background --python tools/blender/build_gull.py
    # oder mit bpy-venv:
    ~/bpy-venv/bin/python tools/blender/build_gull.py

Spiel-Koordinaten: x = Kopf (+x vorn), y = oben (+y), z = Spannweite (-0.5..+0.5).
Spannweite = 1.0, Mitte im Ursprung — kompatibel mit dem bestehenden Vertex-Shader-Flügelschlag
in src/map/detailLod.js (inner: |z| 0.04..0.25, outer: |z| 0.25..0.50).
"""

import math
from pathlib import Path

import bpy

OUT = Path(__file__).resolve().parents[2] / "assets" / "models" / "gull.glb"


def srgb_to_linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def col(r, g, b):
    """Wandelt sRGB (0..1) in lineares RGB für Blender FLOAT_COLOR / glTF."""
    return (srgb_to_linear(r), srgb_to_linear(g), srgb_to_linear(b))


def mix(a, b, t):
    t = min(1.0, max(0.0, t))
    return tuple(p + (q - p) * t for p, q in zip(a, b))


# Natürliche Palette der Mittelmeermöwe (Larus michahellis)
WHITE_BRIGHT = col(0.95, 0.94, 0.91)
WHITE_SOFT = col(0.88, 0.88, 0.86)
WHITE_BELLY = col(0.80, 0.82, 0.84)
MANTLE_LIGHT = col(0.64, 0.69, 0.74)
MANTLE_GREY = col(0.54, 0.59, 0.65)
MANTLE_DARK = col(0.45, 0.50, 0.56)
PRIMARY_BLACK = col(0.11, 0.12, 0.14)
PRIMARY_TIP = col(0.07, 0.08, 0.09)
UNDER_TIP = col(0.24, 0.26, 0.29)
BEAK_YELLOW = col(0.92, 0.72, 0.16)
BEAK_TIP = col(0.84, 0.61, 0.12)
BEAK_RED = col(0.78, 0.14, 0.09)
LEG_YELLOW = col(0.84, 0.66, 0.16)
EYE_RING = col(0.78, 0.22, 0.12)
EYE_IRIS = col(0.92, 0.80, 0.26)
EYE_PUPIL = col(0.04, 0.04, 0.05)

verts, faces, colors = [], [], []


def vert(x, y, z, color):
    # Blender nutzt Z-up; der glTF-Exporter mit export_yup=True dreht zurück zu (x, y, z)
    verts.append((x, -z, y))
    colors.append(color)
    return len(verts) - 1


def add_loft(rings, closed_ring=True, cap_start=None, cap_end=None):
    """Verbindet eine Folge von Vertex-Ringen zu Quads (Normalen nach außen)."""
    n_seg = len(rings[0])
    for r0, r1 in zip(rings, rings[1:]):
        limit = n_seg if closed_ring else n_seg - 1
        for i in range(limit):
            j = (i + 1) % n_seg
            faces.append((r0[i], r1[i], r1[j], r0[j]))
    if cap_start is not None:
        r0 = rings[0]
        for i in range(n_seg):
            j = (i + 1) % n_seg
            faces.append((cap_start, r0[i], r0[j]))
    if cap_end is not None:
        rl = rings[-1]
        for i in range(n_seg):
            j = (i + 1) % n_seg
            faces.append((cap_end, rl[j], rl[i]))


def build_body():
    """Durchgehender anatomischer Rumpf: Bürzel, Brust, Hals und Kopf."""
    # (x, cy, rx_up, rx_down, half_width)
    # Von hinten (Schwanzwurzel) nach vorn (Stirn/Schnabelansatz)
    stations = [
        (-0.210, 0.005, 0.011, 0.010, 0.022),  # Schwanzwurzel
        (-0.165, 0.004, 0.020, 0.018, 0.032),  # Bürzel / Unterschwanzdecken
        (-0.110, 0.003, 0.031, 0.028, 0.044),  # Hinterleib
        (-0.045, 0.002, 0.040, 0.040, 0.055),  # Bauchmitte / Rücken
        (0.025, 0.002, 0.044, 0.048, 0.059),   # Volle Brust / Schultern
        (0.090, 0.006, 0.041, 0.044, 0.052),   # Vordere Brust
        (0.145, 0.014, 0.032, 0.031, 0.038),   # Halsansatz
        (0.185, 0.022, 0.027, 0.024, 0.031),   # Hals
        (0.212, 0.027, 0.031, 0.025, 0.032),   # Nacken / Kehle
        (0.236, 0.029, 0.033, 0.025, 0.033),   # Hinterkopf / Scheitel
        (0.258, 0.028, 0.029, 0.023, 0.030),   # Augenpartie / Stirn
        (0.278, 0.023, 0.020, 0.016, 0.020),   # Zügel
        (0.292, 0.019, 0.011, 0.010, 0.012),   # Schnabelansatz
    ]
    segs = 14
    rings = []
    for x, cy, h_up, h_dn, hw in stations:
        ring = []
        for s in range(segs):
            # a=0 oben, a=pi/2 +z, a=pi unten, a=3pi/2 -z
            a = s / segs * math.tau
            ca, sa = math.cos(a), math.sin(a)
            # Oben leicht abgeflacht am Rücken, unten runder Brustkiel
            y_off = ca * (h_up if ca >= 0 else h_dn)
            z_off = sa * hw
            if ca > 0.3 and -0.10 < x < 0.09:
                y_off *= 0.93

            # Färbung: Mantel (grauer Rücken zwischen Schultern), weißer Kopf/Hals/Bürzel,
            # dezent schattierter Bauch
            if ca > 0.15 and -0.12 < x < 0.10:
                back_x = 1.0 - max(0.0, abs(x + 0.01) - 0.055) / 0.065
                back_y = min(1.0, max(0.0, (ca - 0.22) / 0.55))
                mantle_t = max(0.0, min(1.0, back_x * back_y))
                c = mix(WHITE_BRIGHT, MANTLE_GREY, mantle_t)
            elif ca < 0.0:
                c = mix(WHITE_BRIGHT, WHITE_BELLY, (-ca) ** 1.3 * 0.75)
            else:
                c = mix(WHITE_SOFT, WHITE_BRIGHT, min(1.0, ca * 1.2 + 0.3))
            ring.append(vert(x, cy + y_off, z_off, c))
        rings.append(ring)

    tail_cap = vert(-0.225, 0.005, 0.0, WHITE_SOFT)
    front_cap = vert(0.298, 0.018, 0.0, WHITE_BRIGHT)
    add_loft(rings, closed_ring=True, cap_start=tail_cap, cap_end=front_cap)


def build_beak():
    """Kräftiger gelber Möwenschnabel mit gebogener Hakenspitze und rotem Gonysfleck."""
    # (x, cy, h_up, h_dn, hw)
    stations = [
        (0.285, 0.019, 0.0125, 0.0105, 0.0115),
        (0.305, 0.018, 0.0115, 0.0100, 0.0095),
        (0.326, 0.016, 0.0105, 0.0105, 0.0076),  # Gonys-Winkel (leicht verdickt unten)
        (0.344, 0.013, 0.0080, 0.0068, 0.0054),  # Beginn Hakenspitze
        (0.357, 0.008, 0.0044, 0.0030, 0.0028),  # Herabgebogene Spitze
    ]
    segs = 8
    rings = []
    for x, cy, h_up, h_dn, hw in stations:
        ring = []
        for s in range(segs):
            a = s / segs * math.tau
            ca, sa = math.cos(a), math.sin(a)
            y = cy + ca * (h_up if ca >= 0 else h_dn)
            z = sa * hw
            # Roter Gonysfleck am vorderen Unterschnabel (charakteristisch für Larus michahellis)
            if 0.320 <= x <= 0.348 and ca < -0.25:
                c = BEAK_RED
            elif x >= 0.348:
                c = BEAK_TIP
            else:
                c = mix(BEAK_YELLOW, BEAK_TIP, max(0.0, -ca) * 0.25)
            ring.append(vert(x, y, z, c))
        rings.append(ring)

    base_cap = vert(0.280, 0.019, 0.0, BEAK_YELLOW)
    tip_cap = vert(0.364, 0.004, 0.0, BEAK_TIP)
    add_loft(rings, closed_ring=True, cap_start=base_cap, cap_end=tip_cap)


def build_eyes():
    """Zwei plastische Augen mit feinem Lidring, gelber Iris und schwarzer Pupille."""
    for side in (1, -1):
        cx, cy, cz = 0.256, 0.032, 0.0282 * side
        # Drei konzentrische Ringe sanft an den Kopf geschmiegt
        layers = [
            (0.0080, 0.0002, EYE_RING),
            (0.0064, 0.0014, EYE_IRIS),
            (0.0042, 0.0022, EYE_PUPIL),
        ]
        segs = 8
        rings = []
        for rad, out, color in layers:
            ring = []
            for i in range(segs):
                a = i / segs * math.tau
                vx = cx + math.cos(a) * rad * 1.08
                vy = cy + math.sin(a) * rad * 0.92
                vz = cz + out * side
                ring.append(vert(vx, vy, vz, color))
            rings.append(ring)
        center = vert(cx, cy, cz + 0.0026 * side, EYE_PUPIL)
        for r0, r1 in zip(rings, rings[1:]):
            for i in range(segs):
                j = (i + 1) % segs
                if side > 0:
                    faces.append((r0[i], r0[j], r1[j], r1[i]))
                else:
                    faces.append((r0[j], r0[i], r1[i], r1[j]))
        rl = rings[-1]
        for i in range(segs):
            j = (i + 1) % segs
            if side > 0:
                faces.append((rl[i], rl[j], center))
            else:
                faces.append((rl[j], rl[i], center))


def build_legs():
    """Im Flug nach hinten unter den Schwanz angelegte gelbe Beine & Schwimmfüße."""
    for side in (1, -1):
        z0 = 0.020 * side
        # Schlanker Lauf nach hinten
        stations = [
            (-0.080, -0.026, z0 * 1.15, 0.0065),
            (-0.130, -0.023, z0 * 0.95, 0.0052),
            (-0.180, -0.017, z0 * 0.85, 0.0045),
        ]
        segs = 6
        rings = []
        for x, y, z, r in stations:
            ring = [
                vert(x, y + math.cos(i / segs * math.tau) * r, z + math.sin(i / segs * math.tau) * r, LEG_YELLOW)
                for i in range(segs)
            ]
            rings.append(ring)
        add_loft(rings, closed_ring=True, cap_end=vert(-0.195, -0.015, z0 * 0.82, LEG_YELLOW))

        # Flacher, zusammengelegter Schwimmfuß
        fx, fy, fz = -0.185, -0.016, z0 * 0.82
        foot_top = [
            vert(fx + 0.005, fy + 0.004, fz, LEG_YELLOW),
            vert(fx - 0.036, fy + 0.003, fz + 0.012 * side, LEG_YELLOW),
            vert(fx - 0.044, fy + 0.003, fz, LEG_YELLOW),
            vert(fx - 0.036, fy + 0.003, fz - 0.008 * side, LEG_YELLOW),
        ]
        foot_bot = [
            vert(fx + 0.005, fy - 0.003, fz, BEAK_TIP),
            vert(fx - 0.036, fy - 0.002, fz + 0.012 * side, BEAK_TIP),
            vert(fx - 0.044, fy - 0.002, fz, BEAK_TIP),
            vert(fx - 0.036, fy - 0.002, fz - 0.008 * side, BEAK_TIP),
        ]
        if side > 0:
            faces.append((foot_top[0], foot_top[3], foot_top[2], foot_top[1]))
            faces.append((foot_bot[0], foot_bot[1], foot_bot[2], foot_bot[3]))
        else:
            faces.append((foot_top[0], foot_top[1], foot_top[2], foot_top[3]))
            faces.append((foot_bot[0], foot_bot[3], foot_bot[2], foot_bot[1]))


def wing_color(z_abs, u, is_upper):
    """Realistische Flügelzeichnung der Mittelmeermöwe.

    u = 0.0 an der Vorderkante, u = 1.0 an der Hinterkante.
    """
    # Diagonale Trennlinie zwischen grauem Mantel und schwarzen Handschwingen:
    # beginnt vorn bei z≈0.33 und zieht sich hinten bis z≈0.39
    black_line = 0.345 + 0.055 * u
    black_t = max(0.0, min(1.0, (z_abs - black_line) / 0.025))

    if is_upper:
        # Grundton: blaugrauer Mantel mit leichter Schattierung zu den Schwungfedern
        base = mix(MANTLE_LIGHT, MANTLE_GREY, min(1.0, u * 1.15))
        if 0.45 < u < 0.72 and z_abs < 0.34:
            # Feine Kante zwischen großen Armdecken und Armschwingen
            base = mix(base, MANTLE_DARK, 0.35)
        # Weißer Hinterrand der Armschwingen
        if u > 0.80 and z_abs < 0.36:
            edge_t = min(1.0, (u - 0.80) / 0.14) * max(0.0, min(1.0, (0.36 - z_abs) / 0.04))
            base = mix(base, WHITE_BRIGHT, edge_t * 0.92)
        # Schwarze Handschwingenspitzen
        c = mix(base, PRIMARY_BLACK, black_t)
        if z_abs > 0.44:
            c = mix(c, PRIMARY_TIP, min(1.0, (z_abs - 0.44) / 0.05))
        # Charakteristischer weißer "Spiegel" (Subterminal-Fleck) kurz vor der Spitze
        if 0.430 <= z_abs <= 0.458 and 0.12 <= u <= 0.46:
            c = mix(c, WHITE_BRIGHT, 0.85)
        return c

    # Unterseite: strahlend weiß mit grauer Hinterkante und dunklen Handschwingenspitzen
    under = mix(WHITE_BRIGHT, WHITE_BELLY, u * 0.55)
    if z_abs > 0.36:
        tip_t = max(0.0, min(1.0, (z_abs - 0.36) / 0.07))
        under = mix(under, UNDER_TIP, tip_t * 0.85)
    if z_abs > 0.44:
        under = mix(under, PRIMARY_BLACK, min(1.0, (z_abs - 0.44) / 0.05) * 0.75)
    return under


def build_wings():
    """Gewölbte, dreidimensionale Möwenschwingen mit aerodynamischem Profil & gefächerten Spitzen."""
    # (z, leading_x, trailing_x, thickness, camber, y_base)
    # 15 Stationen je Flügel für butterweiche Biegung im Vertex-Shader
    stations = [
        (0.032,  0.095, -0.095, 0.024, 0.013,  0.010),  # Schulteransatz im Rumpf
        (0.065,  0.104, -0.098, 0.022, 0.013,  0.011),
        (0.105,  0.114, -0.096, 0.019, 0.012,  0.012),
        (0.148,  0.122, -0.090, 0.017, 0.011,  0.013),
        (0.192,  0.126, -0.082, 0.015, 0.010,  0.013),
        (0.232,  0.124, -0.074, 0.013, 0.009,  0.012),  # Handgelenk (Carpal Joint)
        (0.268,  0.112, -0.072, 0.011, 0.008,  0.010),
        (0.304,  0.092, -0.076, 0.0095, 0.007, 0.007),
        (0.340,  0.066, -0.082, 0.0082, 0.006, 0.004),
        (0.376,  0.034, -0.090, 0.0070, 0.005, 0.001),
        (0.410, -0.002, -0.098, 0.0058, 0.004, -0.002),
        (0.440, -0.036, -0.106, 0.0048, 0.003, -0.004),
        (0.468, -0.068, -0.114, 0.0038, 0.002, -0.006),
        (0.490, -0.092, -0.120, 0.0028, 0.0015, -0.007),
    ]

    # Profilpunkte rund um den Querschnitt: (u_chord, half_thick_factor, camber_factor, is_upper)
    # Umlauf: Vorderkante -> Oberseite -> Hinterkante -> Unterseite
    profile = [
        (0.00,  0.00, 0.00, True),
        (0.12,  0.82, 0.55, True),
        (0.30,  1.00, 0.95, True),
        (0.55,  0.76, 0.85, True),
        (0.80,  0.38, 0.45, True),
        (1.00,  0.00, 0.00, True),
        (0.78, -0.12, 0.30, False),
        (0.48, -0.22, 0.48, False),
        (0.20, -0.34, 0.30, False),
        (0.05, -0.36, 0.05, False),
    ]
    n_prof = len(profile)

    for side in (1, -1):
        rings = []
        for z_abs, lead, trail, thick, camber, y_base in stations:
            chord = lead - trail
            ring = []
            for u, tf, cf, is_up in profile:
                x = lead - u * chord
                y = y_base + cf * camber + tf * thick * 0.5
                z = z_abs * side
                c = wing_color(z_abs, u, is_up)
                ring.append(vert(x, y, z, c))
            rings.append(ring)

        # Quads zwischen Stationen (Winding je Seite für korrekte Außennormalen)
        for r0, r1 in zip(rings, rings[1:]):
            for i in range(n_prof):
                j = (i + 1) % n_prof
                if side > 0:
                    faces.append((r0[i], r0[j], r1[j], r1[i]))
                else:
                    faces.append((r0[j], r0[i], r1[i], r1[j]))

        # Äußerste Spitze sauber schließen
        last_z, last_lead, last_trail, _, _, last_y = stations[-1]
        tip_v = vert((last_lead + last_trail) * 0.5 - 0.012, last_y - 0.001, 0.500 * side, PRIMARY_TIP)
        rl = rings[-1]
        for i in range(n_prof):
            j = (i + 1) % n_prof
            if side > 0:
                faces.append((rl[i], rl[j], tip_v))
            else:
                faces.append((rl[j], rl[i], tip_v))

        # 4 schlanke, elegant entlang der Flügelspitze gestaffelte Handschwingen (Primaries)
        primaries = [
            # (z_root, x_root, z_tip, x_tip, y_tip, width, has_mirror)
            (0.450, -0.072, 0.514, -0.098, -0.006, 0.0075, True),
            (0.440, -0.084, 0.502, -0.114, -0.007, 0.0075, False),
            (0.425, -0.092, 0.484, -0.125, -0.007, 0.0080, False),
            (0.408, -0.096, 0.460, -0.130, -0.006, 0.0085, False),
        ]
        for zr, xr, zt, xt, yt, w, has_mirror in primaries:
            dz, dx = zt - zr, xt - xr
            length = math.hypot(dz, dx)
            # Quer-Vektor senkrecht zur Federachse
            nz, nx = -dx / length, dz / length
            mid_z, mid_x = (zr + zt) * 0.5, (xr + xt) * 0.5
            mid_col = mix(PRIMARY_TIP, WHITE_BRIGHT, 0.65) if has_mirror else PRIMARY_BLACK
            # Dünne doppelseitige Feder mit kleiner Dicke
            for dy, col_base, flip in ((0.0018, PRIMARY_TIP, False), (-0.0018, UNDER_TIP, True)):
                v0 = vert(xr, yt + dy, zr * side, PRIMARY_BLACK if not flip else UNDER_TIP)
                v1 = vert(mid_x + nx * w, yt + dy + 0.0005, (mid_z + nz * w) * side, mid_col if not flip else UNDER_TIP)
                v2 = vert(xt, yt + dy, zt * side, col_base)
                v3 = vert(mid_x - nx * w, yt + dy + 0.0005, (mid_z - nz * w) * side, PRIMARY_BLACK if not flip else UNDER_TIP)
                if (side > 0) ^ flip:
                    faces.append((v0, v1, v2, v3))
                else:
                    faces.append((v0, v3, v2, v1))


def build_tail():
    """Fächerschwanz aus 7 einzeln konturierten, leicht überlappenden weißen Steuerfedern."""
    n_feathers = 7
    for idx in range(n_feathers):
        t = (idx / (n_feathers - 1)) * 2.0 - 1.0  # -1..+1
        angle = t * 0.42
        # Mittlere Federn minimal länger als äußere -> sanft gerundeter Möwenschwanz
        length = 0.145 - abs(t) * 0.014
        width = 0.019
        x0, y0, z0 = -0.175, 0.005 + (1.0 - abs(t)) * 0.003, t * 0.016
        # Leichte Staffelung in y, damit sich Federn sauber überlappen
        y_layer = y0 - abs(t) * 0.0022
        dx = -math.cos(angle)
        dz = math.sin(angle)
        # Quer-Vektor
        px, pz = -dz, dx

        x_mid = x0 + dx * length * 0.58
        z_mid = z0 + dz * length * 0.58
        x_end = x0 + dx * length
        z_end = z0 + dz * length
        x_tip = x0 + dx * (length + 0.012)
        z_tip = z0 + dz * (length + 0.012)

        for dy, is_top in ((0.0018, True), (-0.0018, False)):
            c_root = WHITE_SOFT if is_top else WHITE_BELLY
            c_tip = WHITE_BRIGHT if is_top else WHITE_SOFT
            v_r1 = vert(x0 + px * width * 0.45, y_layer + dy, z0 + pz * width * 0.45, c_root)
            v_r2 = vert(x0 - px * width * 0.45, y_layer + dy, z0 - pz * width * 0.45, c_root)
            v_m1 = vert(x_mid + px * width * 0.85, y_layer + dy - 0.001, z_mid + pz * width * 0.85, c_tip)
            v_m2 = vert(x_mid - px * width * 0.85, y_layer + dy - 0.001, z_mid - pz * width * 0.85, c_tip)
            v_e1 = vert(x_end + px * width * 0.72, y_layer + dy - 0.002, z_end + pz * width * 0.72, c_tip)
            v_e2 = vert(x_end - px * width * 0.72, y_layer + dy - 0.002, z_end - pz * width * 0.72, c_tip)
            v_t = vert(x_tip, y_layer + dy - 0.002, z_tip, c_tip)
            if is_top:
                faces.append((v_r1, v_r2, v_m2, v_m1))
                faces.append((v_m1, v_m2, v_e2, v_e1))
                faces.append((v_e1, v_e2, v_t))
            else:
                faces.append((v_r1, v_m1, v_m2, v_r2))
                faces.append((v_m1, v_e1, v_e2, v_m2))
                faces.append((v_e1, v_t, v_e2))


bpy.ops.wm.read_factory_settings(use_empty=True)
build_body()
build_beak()
build_eyes()
build_legs()
build_wings()
build_tail()

mesh = bpy.data.meshes.new("Gull")
mesh.from_pydata(verts, [], faces)
mesh.update()

attr = mesh.color_attributes.new("Color", "FLOAT_COLOR", "POINT")
for i, c in enumerate(colors):
    attr.data[i].color = (*c, 1.0)

for poly in mesh.polygons:
    poly.use_smooth = True

obj = bpy.data.objects.new("Gull", mesh)
bpy.context.collection.objects.link(obj)

OUT.parent.mkdir(parents=True, exist_ok=True)
export_kwargs = dict(
    filepath=str(OUT),
    export_format="GLB",
    export_materials="NONE",
    export_texcoords=False,
    export_yup=True,
)
if bpy.app.version >= (4, 2, 0):
    export_kwargs["export_vertex_color"] = "ACTIVE"
    export_kwargs["export_active_vertex_color_when_no_material"] = True
else:
    export_kwargs["export_colors"] = True

bpy.ops.export_scene.gltf(**export_kwargs)
mesh.calc_loop_triangles()
print("Dreiecke:", len(mesh.loop_triangles), "Bytes:", OUT.stat().st_size)
