"""Build a representative fixed-wing UAV wing as a STEP file.

Tapered NACA 4412 wing, 1.84 m span, root chord 0.28 m, tip chord 0.182 m,
2 deg washout, 3 deg leading-edge sweep. Close to a 2 kg class hand-launched
fixed-wing UAV (Re about 3e5 at 22 m/s). Full span, closed solid, metres.

    python make_wing.py wing.step [--half]
"""
import math, sys
import gmsh

SPAN, C_ROOT, C_TIP, WASHOUT_DEG, SWEEP_DEG = 1.84, 0.28, 0.182, 2.0, 3.0
M, P, T = 0.04, 0.4, 0.12  # NACA 4412


def naca4(n=80):
    """Closed NACA 4-digit section, x in [0,1], cosine spacing, sharp (closed) TE."""
    pts_u, pts_l = [], []
    for i in range(n + 1):
        x = 0.5 * (1 - math.cos(math.pi * i / n))
        yt = 5 * T * (0.2969 * math.sqrt(x) - 0.1260 * x - 0.3516 * x**2 + 0.2843 * x**3 - 0.1036 * x**4)
        if x < P:
            yc, dy = M / P**2 * (2 * P * x - x**2), 2 * M / P**2 * (P - x)
        else:
            yc, dy = M / (1 - P) ** 2 * (1 - 2 * P + 2 * P * x - x**2), 2 * M / (1 - P) ** 2 * (P - x)
        th = math.atan(dy)
        pts_u.append((x - yt * math.sin(th), yc + yt * math.cos(th)))
        pts_l.append((x + yt * math.sin(th), yc - yt * math.cos(th)))
    return pts_u, pts_l


def section(y, chord, twist_deg, xle):
    """Airfoil wire in plane y (spanwise), x downstream, z up. Twist about quarter chord."""
    up, lo = naca4()
    tw = math.radians(twist_deg)
    def tf(px, pz):
        px, pz = (px - 0.25) * chord, pz * chord
        return (xle + 0.25 * chord + px * math.cos(tw) + pz * math.sin(tw), y, -px * math.sin(tw) + pz * math.cos(tw))
    occ = gmsh.model.occ
    te = occ.addPoint(*tf(*up[-1]))
    le = occ.addPoint(*tf(*up[0]))
    u = [te] + [occ.addPoint(*tf(*p)) for p in reversed(up[1:-1])] + [le]
    l = [le] + [occ.addPoint(*tf(*p)) for p in lo[1:-1]] + [te]
    # upper and lower splines meet at the LE and the (sharp) TE, so each wing
    # panel is a four-sided face that can take a structured surface mesh
    return occ.addWire([occ.addSpline(u), occ.addSpline(l)])


def build(half=False):
    gmsh.model.add("wing")
    b = SPAN / 2
    xle_tip = b * math.tan(math.radians(SWEEP_DEG))
    ys = [0.0, b] if half else [-b, 0.0, b]
    wires = []
    for y in ys:
        f = abs(y) / b
        wires.append(section(y, C_ROOT + (C_TIP - C_ROOT) * f, -WASHOUT_DEG * f, xle_tip * f))
    if half:
        gmsh.model.occ.addThruSections(wires, makeSolid=True, makeRuled=True)
    else:
        # two ruled halves fused: keeps the planform straight-tapered
        a = gmsh.model.occ.addThruSections(wires[:2], makeSolid=True, makeRuled=True)
        c = gmsh.model.occ.addThruSections(wires[1:], makeSolid=True, makeRuled=True)
        gmsh.model.occ.fuse(a, c)
    gmsh.model.occ.synchronize()


if __name__ == "__main__":
    out = sys.argv[1] if len(sys.argv) > 1 else "wing.step"
    gmsh.initialize()
    gmsh.option.setNumber("General.Terminal", 0)
    build(half="--half" in sys.argv)
    gmsh.write(out)
    mac = 2 / 3 * C_ROOT * (1 + (l := C_TIP / C_ROOT) + l * l) / (1 + l)
    print(f"wrote {out}: span {SPAN} m, area {SPAN * (C_ROOT + C_TIP) / 2:.4f} m2, MAC {mac:.4f} m")
    gmsh.finalize()
