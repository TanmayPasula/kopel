"""Entry point:  kopel s3://bucket/jobs/<id>   (or a local folder)

Exit codes: 0 finished, 1 unexpected fault, 2 a problem with the job itself,
143 interrupted (a retry continues from the last finished angle).
"""
from __future__ import annotations

import csv
import os
import shutil
import signal
import sys
import tarfile
import time
import traceback
from pathlib import Path

from . import foam, geometry, params
from .errors import Interrupted, JobError
from .polar import Polar, folder_name
from .spec import JobSpec
from .storage import get_json, open_storage, put_json

STATUS_EVERY = 5        # seconds between status.json updates
MAX_MACH = 0.3
WARM_START_STEP = 5      # degrees; a bigger jump starts from uniform flow instead


class Status:
    """status.json, which the web app polls."""

    def __init__(self, storage, work: Path):
        self.storage, self.work = storage, work
        self.value = {"state": "running", "phase": "starting", "progress": 0.0}
        self.last = 0.0

    def update(self, force: bool = True, **changes) -> None:
        self.value.update(changes)
        now = time.monotonic()
        if force or now - self.last >= STATUS_EVERY:
            self.last = now
            self.value["updated_at"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
            put_json(self.storage, self.work, "status.json", self.value)


def run_job(storage, status: Status, work: Path, ranks: int) -> None:
    raw = get_json(storage, work, "job.json")
    if raw is None:
        raise JobError("invalid_job", "job.json is missing.")
    spec = JobSpec.parse(raw)
    started = time.time()
    air = params.standard_air(spec.altitude)
    mach = spec.velocity / air.sound_speed
    if mach > MAX_MACH:
        raise JobError("too_fast", f"Mach {mach:.2f} is above the {MAX_MACH} limit of the low-speed solver.")

    status.update(phase="geometry", message="Reading your model", progress=0.02)
    source = work / f"upload{Path(spec.geometry_file).suffix.lower()}"
    if not storage.download(spec.geometry_file, source):
        raise JobError("invalid_job", "The uploaded model is missing.")
    surface = geometry.load(spec, source, work)
    half = geometry.symmetry(surface, spec.symmetry)
    ref = params.reference(spec, surface, half)

    case = work / "case"
    state = get_json(storage, work, "checkpoint/state.json")
    archive = work / "mesh.tar"
    # A saved mesh is split for a fixed number of ranks, so only reuse it on a match.
    resumed = bool(state and state["ranks"] == ranks and storage.download("checkpoint/mesh.tar", archive))
    Polar.create_case(case)
    geometry.write_stl(case / "constant" / "triSurface" / "body.stl", surface)
    params.write_slices(case / "system" / "kopelSlices", surface, half, ref.chord)
    settings = params.mesh_parameters(spec, surface, ref, half, air)
    settings |= params.flow_parameters(spec, ref, half, air, spec.alphas[0])
    settings |= params.NUMERICS["accurate"]
    settings |= {"nProcs": ranks, "procGrid": params.processor_grid(ranks),
                 "stopAt": "endTime", "maxIterations": spec.max_iterations}
    polar = Polar(case, settings, ranks, spec.max_iterations)
    polar.write_settings()

    if resumed:
        with tarfile.open(archive) as tar:
            tar.extractall(case, filter="data")
        archive.unlink()
    else:
        mesh = polar.build_mesh(lambda text: status.update(phase="meshing", message=text, progress=0.05))
        state = {"ranks": ranks, "mesh": mesh, "angles": [], "seconds": {"meshing": time.time() - started}}
        with tarfile.open(archive, "w") as tar:
            for processor in polar.processors():
                tar.add(processor / "constant", f"{processor.name}/constant")
        storage.upload(archive, "checkpoint/mesh.tar")
        archive.unlink()
        put_json(storage, work, "checkpoint/state.json", state)

    def results() -> dict:
        return {
            "solver": "OpenFOAM v2512 simpleFoam, k-omega SST, wall functions",
            "resolution": spec.resolution, "half_model": half, "mesh": state["mesh"],
            "flow": {"velocity": spec.velocity, "altitude": spec.altitude, "density": air.density,
                     "mach": mach, "reynolds": spec.velocity * ref.chord / air.viscosity},
            "reference": {"area": ref.area, "chord": ref.chord, "span": ref.span,
                          "moment_center": ref.moment_center, "estimated": ref.estimated},
            "angles": sorted(state["angles"], key=lambda a: a["alpha"]),
            "failed_angles": state.get("failed", []),
            "warnings": spec.warnings, "seconds": state["seconds"],
        }

    # Start at the angle nearest zero and work outwards, so neighbours seed each other.
    finished = {a["alpha"] for a in state["angles"]} | {f["alpha"] for f in state.get("failed", [])}
    todo = [a for a in spec.alphas if a not in finished]
    first = min(todo, key=abs, default=0)
    order = [a for a in todo if a >= first] + [a for a in reversed(todo) if a < first]
    # After a restart, carry on from the last solved flow.
    archive = work / "flow.tar"
    warm = bool(resumed and order and state.get("flow_of") is not None
                and storage.download("checkpoint/flow.tar", archive))
    if warm:
        with tarfile.open(archive) as tar:
            tar.extractall(case, filter="data")
    for alpha in order:
        done = len(state["angles"]) + len(state.get("failed", []))
        base = 0.25 + 0.73 * done / len(spec.alphas)

        def report(live: dict) -> None:
            part = min(1.0, live["iteration"] / spec.max_iterations)
            status.update(force=False, phase="solving", message=f"Solving {alpha:g} degrees", live=live,
                          angles_done=done, angles_total=len(spec.alphas),
                          progress=round(base + 0.73 * part / len(spec.alphas), 3))

        clock = time.time()
        try:
            result = polar.solve(alpha, params.flow_parameters(spec, ref, half, air, alpha),
                                 warm and abs(alpha - state["flow_of"]) <= WARM_START_STEP, report)
        except JobError as error:
            if error.code != "diverged":
                raise
            state.setdefault("failed", []).append({"alpha": alpha, "reason": error.message})
            warm = False
        else:
            result["seconds"] = round(time.time() - clock, 1)
            folder = f"results/{folder_name(alpha)}"
            result["files"] = {}
            for name, path in polar.viewer_files().items():
                storage.upload(path, f"{folder}/{name}.vtp")
                result["files"][name] = f"{folder}/{name}.vtp"
            storage.upload(case / "postProcessing/forceCoeffs/0/coefficient.dat", f"{folder}/history.dat")
            state["angles"].append(result)
            warm = result["converged"]
            state["flow_of"] = alpha if warm else None
            if warm and alpha != order[-1]:
                polar.save_flow(archive)
                storage.upload(archive, "checkpoint/flow.tar")
        state["seconds"]["solving"] = round(state["seconds"].get("solving", 0) + time.time() - clock, 1)
        put_json(storage, work, "checkpoint/state.json", state)
        put_json(storage, work, "results/results.json", results())     # partial polar shows up live

    if not state["angles"]:
        raise JobError("diverged", "The solver couldn't find a stable answer at any angle.")
    table = work / "polar.csv"
    with open(table, "w", newline="") as handle:
        columns = ["alpha", "cl", "cd", "cm", "lift_to_drag", "cd_pressure", "cd_friction", "converged", "iterations"]
        writer = csv.DictWriter(handle, columns, extrasaction="ignore")
        writer.writeheader()
        writer.writerows(results()["angles"])
    storage.upload(table, "results/polar.csv")
    status.value.pop("live", None)
    status.update(state="succeeded", phase="done", message="Finished", progress=1.0,
                  angles_done=len(state["angles"]), angles_total=len(spec.alphas))


def upload_logs(storage, work: Path) -> None:
    for log in sorted((work / "case" / "logs").glob("*.log")):
        storage.upload(log, f"logs/{log.name}")


def main() -> int:
    uri = sys.argv[1] if len(sys.argv) == 2 else os.environ.get("KOPEL_JOB")
    if not uri:
        print("usage: kopel <s3://bucket/jobs/id | folder>", file=sys.stderr)
        return 1
    ranks = int(os.environ.get("KOPEL_RANKS") or len(os.sched_getaffinity(0)))
    work = Path(os.environ.get("KOPEL_WORK", "/work")) / "job"
    shutil.rmtree(work, ignore_errors=True)
    work.mkdir(parents=True)
    signal.signal(signal.SIGTERM, foam.request_stop)
    signal.signal(signal.SIGINT, foam.request_stop)

    storage = open_storage(uri)
    status = Status(storage, work)
    try:
        status.update()
        run_job(storage, status, work, ranks)
        code = 0
    except (Interrupted, KeyboardInterrupt):
        status.update(state="interrupted", message="The machine was reclaimed. Finished angles are saved.")
        return 143
    except JobError as error:
        if foam.stop_requested.is_set():
            status.update(state="interrupted", message="The machine was reclaimed. Finished angles are saved.")
            return 143
        print(f"{error.code}: {error.message}", file=sys.stderr)
        status.update(state="failed", error={"code": error.code, "message": error.message})
        code = 2
    except Exception:
        traceback.print_exc()
        status.update(state="failed", error={"code": "internal", "message": "Something went wrong on our side."})
        code = 1
    upload_logs(storage, work)
    return code


if __name__ == "__main__":
    sys.exit(main())
