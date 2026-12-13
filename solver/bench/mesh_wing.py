"""STEP/IGES/BREP (or watertight STL) of a closed body -> SU2 RANS mesh.

Surface mesh from the CAD (structured triangles on four-sided wing panels), boundary layer extruded along the normals,
tetrahedra out to a box far field. Markers: wall, farfield.

    python mesh_wing.py wing.step wing.su2 --level standard --chord 0.2345 --speed 22
"""
import argparse, math, os, time
import gmsh

LEVELS = {
    # nc/ns: points along each chordwise/spanwise edge of a four-sided wing panel,
    # bump: chordwise clustering at LE/TE; h_*/curv: isotropic sizing for other
    # faces (fraction of chord); layers/grow: prism layers from y+ = 1
    "coarse":   dict(nc=70,  ns=120, bump=0.25, h_min=0.004, h_max=0.05,  curv=30, layers=20, grow=1.25, ff=2.0),
    "standard": dict(nc=100, ns=180, bump=0.2,  h_min=0.003, h_max=0.035, curv=40, layers=26, grow=1.18, ff=1.5),
    "fine":     dict(nc=140, ns=260, bump=0.15, h_min=0.002, h_max=0.022, curv=56, layers=32, grow=1.14, ff=1.0),
}


def first_cell(speed, chord, yplus=1.0, nu=1.48e-5):
    re = speed * chord / nu
    cf = 0.026 / re ** (1 / 7)  # flat plate, turbulent
    return yplus * nu / (speed * math.sqrt(cf / 2))


def structured(lv):
    """Four-sided faces (wing panels) get a structured triangle mesh: chordwise
    edges clustered at both ends (LE/TE), spanwise edges mildly clustered."""
    m = gmsh.model.mesh
    for _, s in gmsh.model.getEntities(2):
        edges = [abs(c) for _, c in gmsh.model.getBoundary([(2, s)], oriented=False)]
        if len(edges) != 4:
            continue
        for c in edges:
            a, b = gmsh.model.getBoundary([(1, c)])
            pa, pb = gmsh.model.getValue(0, abs(a[1]), []), gmsh.model.getValue(0, abs(b[1]), [])
            spanwise = abs(pa[1] - pb[1]) > max(abs(pa[0] - pb[0]), abs(pa[2] - pb[2]))
            if spanwise:
                m.setTransfiniteCurve(c, lv["ns"], "Bump", 0.5)
            else:
                m.setTransfiniteCurve(c, lv["nc"], "Bump", lv["bump"])
        m.setTransfiniteSurface(s, "Alternate")


def surface_mesh(cad, chord, lv):
    """Mesh the body surface from CAD and return a temporary .msh path."""
    gmsh.model.add("surf")
    gmsh.model.occ.importShapes(cad)
    gmsh.model.occ.synchronize()
    gmsh.option.setNumber("Mesh.MeshSizeMin", lv["h_min"] * chord)
    gmsh.option.setNumber("Mesh.MeshSizeMax", lv["h_max"] * chord)
    gmsh.option.setNumber("Mesh.MeshSizeFromCurvature", lv["curv"])  # elements per 2*pi radians
    gmsh.option.setNumber("Mesh.Algorithm", 6)
    structured(lv)
    gmsh.model.mesh.generate(2)
    # collect the whole body surface as one closed patch (nodes + tris/quads)
    gmsh.model.mesh.removeDuplicateNodes()
    tags, xyz, _ = gmsh.model.mesh.getNodes()
    elems = {}
    for t, _, conn in zip(*gmsh.model.mesh.getElements(2)):
        elems.setdefault(t, []).extend(conn)
    gmsh.model.remove()
    return tags, xyz, elems


def volume_mesh(surf, out, chord, lv, h1, ff_chords=40):
    gmsh.model.add("vol")
    tags, xyz, elems = surf
    wall = gmsh.model.addDiscreteEntity(2)
    gmsh.model.mesh.addNodes(2, wall, tags, xyz)
    for t, conn in elems.items():
        gmsh.model.mesh.addElementsByType(wall, t, [], conn)
    gmsh.option.setNumber("Mesh.MeshSizeFromCurvature", 0)
    walls = gmsh.model.getEntities(2)
    xmin, ymin, zmin, xmax, ymax, zmax = gmsh.model.getBoundingBox(-1, -1)

    n = lv["layers"]
    hs, h, acc = [], h1, 0.0
    for _ in range(n):
        acc += h
        hs.append(acc)
        h *= lv["grow"]
    gmsh.option.setNumber("Geometry.ExtrudeReturnLateralEntities", 0)
    if n:
        ext = gmsh.model.geo.extrudeBoundaryLayer(walls, [1] * n, hs, True)
        top = [t for d, t in ext if d == 2]
        bl_vols = [t for d, t in ext if d == 3]
    else:  # inviscid check mesh: tetrahedra straight onto the wall
        top, bl_vols = [t for _, t in walls], []

    # far-field box, ff_chords chords from the body in every direction
    L = ff_chords * chord
    g = gmsh.model.geo
    x0, y0, z0, x1, y1, z1 = xmin - L, ymin - L, zmin - L, xmax + 2 * L, ymax + L, zmax + L
    p = [g.addPoint(x, y, z) for z in (z0, z1) for y in (y0, y1) for x in (x0, x1)]
    def ln(a, b): return g.addLine(p[a], p[b])
    e = {k: ln(*k) for k in [(0,1),(2,3),(4,5),(6,7),(0,2),(1,3),(4,6),(5,7),(0,4),(1,5),(2,6),(3,7)]}
    def loop(*ks):
        cs = []
        for a, b in ks:
            cs.append(e[(a, b)] if (a, b) in e else -e[(b, a)])
        return g.addPlaneSurface([g.addCurveLoop(cs)])
    box = [loop((0,1),(1,3),(3,2),(2,0)), loop((4,6),(6,7),(7,5),(5,4)),
           loop((0,4),(4,5),(5,1),(1,0)), loop((2,3),(3,7),(7,6),(6,2)),
           loop((0,2),(2,6),(6,4),(4,0)), loop((1,5),(5,7),(7,3),(3,1))]
    outer = g.addSurfaceLoop(box)
    inner = g.addSurfaceLoop(top)
    vol = g.addVolume([outer, inner])
    g.synchronize()

    # size: fine near the body, growing to the far field
    f = gmsh.model.mesh.field
    # distance from the wall's own mesh nodes (the extruded top surfaces carry no
    # parametrization, so a Distance field on them silently returns far values)
    d = f.add("Distance"); f.setNumbers(d, "SurfacesList", [t for _, t in walls])
    th = f.add("MathEval")
    hb = lv["h_max"] * chord
    f.setString(th, "F", f"{0.5 * hb}+0.12*F{d}")
    tf = f.add("Min"); f.setNumbers(tf, "FieldsList", [th]); f.setAsBackgroundMesh(tf)
    gmsh.option.setNumber("Mesh.MeshSizeMax", lv["ff"] * L / 4)
    gmsh.option.setNumber("Mesh.MeshSizeExtendFromBoundary", 1)  # tets near the body match the surface spacing
    gmsh.option.setNumber("Mesh.MeshSizeFromPoints", 0)
    gmsh.option.setNumber("Mesh.MeshOnlyEmpty", 1)  # keep the body surface mesh as built
    gmsh.option.setNumber("Mesh.Algorithm3D", 10)  # HXT, parallel

    gmsh.model.addPhysicalGroup(2, [t for _, t in walls], name="wall")
    gmsh.model.addPhysicalGroup(2, box, name="farfield")
    gmsh.model.addPhysicalGroup(3, bl_vols + [vol], name="fluid")
    gmsh.model.mesh.generate(3)
    bad = 0
    for t, tags in zip(*gmsh.model.mesh.getElements(3)[:2]):
        q = gmsh.model.mesh.getElementQualities(tags, "minSJ")
        nb = int((q <= 0).sum()) if hasattr(q, "sum") else sum(1 for v in q if v <= 0)
        print(f"  {gmsh.model.mesh.getElementProperties(t)[0]}: min scaled Jacobian {min(q):.3g}, {nb} inverted")
        bad += nb
        if nb and os.environ.get("MESH_DEBUG"):
            import numpy as np
            for e in np.asarray(tags)[np.asarray(q) <= 0][:6]:
                nodes = gmsh.model.mesh.getElement(int(e))[1]
                print("    at", np.mean([gmsh.model.mesh.getNode(int(n))[0] for n in nodes], axis=0).round(4))
    gmsh.option.setNumber("Mesh.SaveAll", 0)
    gmsh.write(out)
    types, tags, _ = gmsh.model.mesh.getElements(3)
    counts = {gmsh.model.mesh.getElementProperties(t)[0]: len(x) for t, x in zip(types, tags)}
    return counts


def main():
    a = argparse.ArgumentParser()
    a.add_argument("cad"); a.add_argument("out")
    a.add_argument("--level", default="standard", choices=LEVELS)
    a.add_argument("--chord", type=float, required=True, help="reference chord, m")
    a.add_argument("--speed", type=float, default=22.0)
    a.add_argument("--yplus", type=float, default=1.0)
    a.add_argument("--nc", type=int); a.add_argument("--ns", type=int); a.add_argument("--bump", type=float)
    a.add_argument("--layers", type=int, help="override the number of prism layers")
    a.add_argument("--no-bl", action="store_true", help="no prism layers (Euler check)")
    a.add_argument("--threads", type=int, default=os.cpu_count())
    args = a.parse_args()
    lv = dict(LEVELS[args.level])
    for k in ("nc", "ns", "bump"):
        if getattr(args, k) is not None:
            lv[k] = getattr(args, k)
    if args.layers is not None:
        lv["layers"] = args.layers
    if args.no_bl:
        lv["layers"] = 0
    gmsh.initialize()
    gmsh.option.setNumber("General.Terminal", 1)
    gmsh.option.setNumber("General.Verbosity", int(os.environ.get("GMSH_VERBOSITY", 2)))
    gmsh.option.setNumber("General.NumThreads", args.threads)
    t = time.time()
    surf = surface_mesh(args.cad, args.chord, lv)
    h1 = first_cell(args.speed, args.chord, args.yplus)
    counts = volume_mesh(surf, args.out, args.chord, lv, h1)
    print(f"mesh {args.level}: first cell {h1*1e6:.1f} um, {counts}, total {sum(counts.values())}, {time.time()-t:.0f} s")
    gmsh.finalize()


if __name__ == "__main__":
    main()
