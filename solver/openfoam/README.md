# OpenFOAM worker

Takes a job folder with a CAD file and settings, and writes back a drag polar plus
the 3D surfaces the browser shows. It runs in one container on AWS Batch spot machines,
and the same container runs on a laptop.

```
job.json + model  ->  clean surface  ->  mesh once  ->  solve each angle  ->  results/
```

| Path | What it is |
| --- | --- |
| `case/` | The OpenFOAM case: snappyHexMesh, simpleFoam, k-omega SST. Plain dictionaries that include `system/kopel`. |
| `kopel_foam/` | Reads the model, works out the numbers in `system/kopel`, runs OpenFOAM, reports progress. |
| `Dockerfile` | OpenFOAM v2512 (OpenCFD's image, pinned by digest) plus the code above. |
| `../aws/openfoam-batch.yaml` | CloudFormation: job bucket, image registry, spot queue, roles, budget alert. |

## Run it locally

```sh
docker build -t kopel-openfoam .
python3 examples/make_wing.py examples/wing/wing.stl
chmod 777 examples/wing          # the container runs as its own user
docker run --rm --shm-size 2g -v "$PWD/examples/wing:/data" kopel-openfoam /data
```

Tests that need no OpenFOAM: `python3 -m pytest tests`.

## Job folder

Only `geometry.file`, `flow.velocity` and `alphas` are required.

```json
{
  "geometry": { "file": "wing.step", "units": "mm", "forward": "-x", "up": "z" },
  "flow": { "velocity": 25, "altitude": 0 },
  "alphas": [-2, 0, 2, 4, 6, 8],
  "resolution": "draft | standard | fine",
  "symmetry": "auto | half | full",
  "max_iterations": 800,
  "reference": { "area": 0.32, "chord": 0.2, "span": 1.6, "moment_center": [0.05, 0, 0] }
}
```

- Lengths under `reference` are metres; speed is m/s; angles are degrees. `units` matters for STL
  only, because CAD files carry their own. `forward` is where the nose points.
- `moment_center` is in body axes: x aft, y right, z up.
- Missing reference values are estimated from the model and listed in `reference.estimated`. The
  area estimate counts everything seen from above, tail and fuselage included, so ask for the real one.
- Models that mirror across y = 0 are solved as a half and reported for the whole aircraft.

The worker writes, in the same folder:

- `status.json` every few seconds: `state` (`running`, `succeeded`, `failed`, `interrupted`), `phase`,
  `progress` 0-1, `message`, live `cl`/`cd`/residuals, and on failure `error.code` and `error.message`,
  which is written for the end user.
- `results/results.json` and `results/polar.csv`. The JSON is rewritten after every angle, so the polar can fill in live.
- `results/alpha_+04.00/*.vtp`: the body and four cuts through the air, with `Cp`, `U` and
  `wallShearStress`. vtk.js reads them directly.
- `checkpoint/`: the mesh, the last solved flow and finished angles. If spot takes the machine, Batch retries and the
  worker carries on from the last finished angle.

`converged: false` means the forces were still moving, which usually means stall. The value is then
an average and `cl_swing` / `cd_swing` say how much it moved.

## Put it on AWS

1. Deploy `../aws/openfoam-batch.yaml` in us-east-1. If the account has no GitHub OIDC provider yet, set `CreateOidcProvider` to `true`.
2. Add the output `ImagePushRoleArn` to the repo as the Actions variable `AWS_OPENFOAM_PUSH_ROLE_ARN`,
   then run the *OpenFOAM worker* workflow. It tests the code and pushes the image.
3. Attach the output `AppPolicyArn` to the identity the website's server uses.

The website then starts a run by uploading the model and `job.json` to `jobs/<id>/` and calling:

```sh
aws batch submit-job --job-name run-<id> --job-queue kopel-openfoam \
  --job-definition kopel-openfoam --parameters job=s3://<JobsBucket>/jobs/<id>
```

The spot quota "All Standard Spot Instance Requests" must be at least 64 vCPUs.

## Limits

- Below Mach 0.3 only. Faster jobs are refused.
- Fully turbulent flow with wall functions. Laminar runs on small, slow wings are not modelled, so their drag reads high.
- On the example wing (NACA 2412, aspect ratio 8, Reynolds 340,000) at 4 degrees the draft mesh
  (1.1M cells) gives CL 0.473 and CD 0.0257, and the standard mesh (3.6M cells) 0.471 and 0.0247.
  Lifting-line theory plus a flat-plate estimate gives about 0.49 and 0.023.
  Compare against wind-tunnel data before quoting an accuracy to customers.
- No propellers, moving parts, sideslip or control-surface sweeps yet.
