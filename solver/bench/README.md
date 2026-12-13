# SU2 drag polar benchmark

Question: does a full UAV drag polar (8 angles, SU2 RANS) fit in one
20-minute, $3 session on a 64-core AWS spot machine (c7a.16xlarge)?

## Pieces

| File | What it does |
| --- | --- |
| `make_wing.py` | Writes the test wing as STEP: NACA 4412, 1.84 m span, 0.28 / 0.182 m root / tip chord, 2° washout, 3° sweep (2 kg class fixed-wing UAV, Re ≈ 3.4e5 at 22 m/s). Area 0.425 m², MAC 0.2345 m. |
| `mesh_wing.py` | STEP → SU2 mesh with Gmsh: surface mesh (structured triangles on the four-sided wing panels), prism layers extruded from y+ = 1, tetrahedra out to a box 40 chords away. `--level coarse/standard/fine`, `--no-bl` for an inviscid check mesh. |
| `polar_template.cfg` | SU2 incompressible RANS (SA) case for one angle. |
| `run_polar.py` | Runs the sweep, warm-starting each angle from the previous one, and writes `polar.csv` and `timing.json`. |

```bash
pip install gmsh            # needs libglu1-mesa, libxcursor1, libxft2, libxinerama1
# SU2 8.5.0 linux64-mpi release binaries + MPICH (mpiexec.hydra)
python make_wing.py wing.step
python mesh_wing.py wing.step wing.su2 --level standard --chord 0.2345 --speed 22
python run_polar.py wing.su2 --np 64 --out results/c7a
```

## Results so far (4-core cloud VM, Dec 2026)

Solver cost, measured with SU2 8.5.0, incompressible RANS + SA, FGMRES/ILU, MPICH, 4 ranks on 4 physical cores:

| Mesh | Cells | Seconds / iteration | Core-µs per cell-iteration |
| --- | --- | --- | --- |
| Isotropic surface, prisms | 1.61 M | 1.57 | 3.9 |
| Structured surface, prisms | 0.60 M | 0.54 | 3.6 |
| Same, inviscid (Euler) | 0.25–0.68 M | 0.18–0.30 | ≈ 1.8 |

Meshing: 13–35 s for the structured-surface meshes. An isotropic,
curvature-sized surface fine enough for the leading edge took over 20 minutes
in Gmsh and was dropped.

**The drag is not right yet.** Lift is plausible (CL 0.58–0.75 at 4°) but
every mesh with Gmsh's extruded prism layers gives pressure drag 5–20x too
high (CD 0.11–0.41 against about 0.02–0.03 expected), in both the
incompressible and the compressible solver. The same surface mesh with
tetrahedra only gives a sensible inviscid answer (CL 0.58, CD ≈ 0), and an
inviscid run on the layered mesh is wrong too, so the fault is the
boundary-layer volume mesh, not SU2 settings. Iteration counts per angle
therefore are not measured yet; the extrapolation below assumes them.

## Extrapolation to c7a.16xlarge

Assumptions: 64 physical Zen 4 cores, about 1.3x the per-core speed of the
test VM (2.85 core-µs per cell-iteration), 80% parallel efficiency at 64
ranks. That is about 18 M cell-iterations per second. A polar of 8 angles at
1,200 iterations for the first (cold) angle and 400 for each warm-started
angle is 4,000 iterations. Add about 5 minutes for instance start, container
pull, meshing and I/O.

| Mesh (cells) | Solver time | Session total | Spot cost at $0.94–1.25/h |
| --- | --- | --- | --- |
| 1.5 M | 6 min | 11 min | $0.17–0.23 |
| 3 M | 11 min | 16 min | $0.25–0.33 |
| 4 M | 15 min | 20 min | $0.31–0.42 |
| 6 M | 22 min | 27 min | $0.42–0.56 |

Spot prices: us-east-1, DoiT live spot page, Dec 2026 (on-demand $3.28/h).
A half model with a symmetry plane halves the cell count of the full-span
wing used here.

So compute cost is far below $3 per session. Whether the polar fits in 20
minutes depends on the mesh staying under about 4 M cells and on the real
iteration counts, which need a working boundary-layer mesh to measure.

## Next

1. Replace Gmsh's prism extrusion: options are a structured C-mesh for
   wing-like parts, or a dedicated layer mesher (snappyHexMesh / cfMesh, or
   a CGNS mesh from another tool) converted to SU2.
2. Re-run the 8-angle polar locally to measure iterations per angle and
   compare CL/CD to a reference (XFLR5/AVL or wind-tunnel data).
3. Run the same scripts on a c7a.16xlarge spot instance through a scoped
   IAM role to replace the assumptions above with measurements.
