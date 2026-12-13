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

## Results (4-core cloud VM, Dec 2026)

Coarse mesh: 2.14 M cells for the full-span wing (1.34 M prisms in 20 layers
from y+ ≈ 1, 0.79 M tetrahedra), built in 17 s. SU2 8.5.0, incompressible
RANS + SA, 4 MPI ranks.

| α | CL | CD | Iterations | Wall time (4 cores) | Start |
| --- | --- | --- | --- | --- | --- |
| 4° | 0.642 | 0.0428 | 200 to settle within 0.5% (ran 800) | 6.3 min to settle | cold |
| 6° | 0.812 | 0.0558 | 150 (stopped by the drag criterion) | 5.1 min | warm from 4° |
| 8° | 0.978 | 0.0730 | 157 | 5.4 min | warm from 6° |

- Solver cost: 1.9–2.1 s per iteration, **3.6 core-µs per cell-iteration**
  (3.6–3.9 across all meshes tried).
- Lift slope 0.084 per degree, matching lifting-line theory for this aspect
  ratio (0.088). Drag on this coarse mesh reads about 30–40% high (about
  0.03 expected at 4°); the standard level is meant to close that.
- Warm-started angles settle in 60–100 iterations; the stop rule
  (drag change below 1e-4 over 100 iterations) ends them at about 150.

### What went wrong on the way

Gmsh's `extrudeBoundaryLayer` gives good prism layers, but a `Distance`
size field on the extruded top surfaces silently returns large distances
(they have no parametrization), so the tetrahedra next to the layers came
out 15–40 mm around a 3 mm leading-edge radius. Drag was 5–20x too high in
every solver until the field was taken from the wall mesh and
`MeshSizeExtendFromBoundary` was turned on. Isotropic curvature-sized
surface meshing in Gmsh took over 20 minutes and was dropped; the wing
panels use structured triangles instead.

## Extrapolation to c7a.16xlarge

Assumptions: 64 physical Zen 4 cores at about 1.3x the per-core speed of the
test VM and 80% parallel efficiency, so about 18 M cell-iterations per
second. Polar of 8 angles: 300 iterations cold plus 7 × 150 warm, about
1,350, rounded up to 1,500. Add about 5 minutes for instance start, setup,
meshing and upload.

| Mesh (cells) | Solver time | Session total | Spot cost at $0.94–1.25/h |
| --- | --- | --- | --- |
| 2 M (this coarse full wing) | 3 min | 8 min | $0.13–0.17 |
| 5 M (standard full wing) | 7 min | 12 min | $0.19–0.25 |
| 8 M | 11 min | 16 min | $0.25–0.33 |
| 10 M | 14 min | 19 min | $0.30–0.40 |

Spot prices: us-east-1, DoiT live spot page, Dec 2026 (on-demand $3.28/h).
A half model with a symmetry plane halves the cell count.

So an 8-angle polar fits in a 20-minute session up to about 10 M cells, and
compute costs well under $0.50 of the $3 price. The open risks are
general-geometry meshing (fuselages, junctions) and the real per-core speed
and scaling on c7a, which the AWS run measures.

## Running it on AWS

1. Deploy `../aws/benchmark-role.yaml` in CloudFormation (your account, your
   console). It makes a GitHub OIDC role that can only launch tagged
   c7a/c6a 16xlarge spot instances, a results bucket and a $20 budget alert.
   No access keys are created.
2. Add the stack outputs as repository variables `AWS_BENCH_ROLE_ARN`,
   `AWS_BENCH_BUCKET`, `AWS_BENCH_PROFILE`.
3. Run the **SU2 benchmark** workflow from the Actions tab. It boots one spot
   instance, runs the polar, uploads timings and the polar, and terminates
   the instance (it also shuts itself down after 75 minutes regardless).

## Next

1. Run the workflow on c7a.16xlarge at the standard level to replace the
   extrapolation with measurements.
2. Compare the standard-level polar with a reference (XFLR5/AVL, or
   published NACA 4412 wing data).
3. Generalize meshing beyond wing panels (fuselage, junctions).
