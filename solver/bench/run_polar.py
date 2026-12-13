"""Run an SU2 drag polar (one steady RANS solve per angle, warm-started) and time it.

    python run_polar.py mesh.su2 --alphas -4 -2 0 2 4 6 8 10 --np 4 --out results/run1

Writes results/<run>/polar.csv and timing.json. Each angle restarts from the
previous angle's solution, as the production runner will.
"""
import argparse, csv, json, math, os, shutil, subprocess, time
from pathlib import Path

HERE = Path(__file__).resolve().parent


def last_row(hist):
    with open(hist) as f:
        rows = list(csv.reader(f))
    head = [h.strip().strip('"') for h in rows[0]]
    return dict(zip(head, (float(x) for x in rows[-1]))), len(rows) - 1


def main():
    a = argparse.ArgumentParser()
    a.add_argument("mesh")
    a.add_argument("--alphas", type=float, nargs="+", default=[-4, -2, 0, 2, 4, 6, 8, 10])
    a.add_argument("--np", type=int, default=os.cpu_count())
    a.add_argument("--speed", type=float, default=22.0)
    a.add_argument("--rho", type=float, default=1.2115)   # ISA, 120 m
    a.add_argument("--mu", type=float, default=1.786e-5)
    a.add_argument("--chord", type=float, default=0.2345)
    a.add_argument("--area", type=float, default=0.4250)
    a.add_argument("--iters", type=int, default=1500, help="cap per angle")
    a.add_argument("--first-iters", type=int, default=0, help="cap for the cold-started first angle (default: same)")
    a.add_argument("--cfl", type=float, default=2.0, help="starting CFL (x5 on warm starts)")
    a.add_argument("--cfl-max", type=float, default=100.0)
    a.add_argument("--cauchy", type=float, default=1e-4, help="stop when drag changes less than this (Cauchy, over 100 iterations)")
    a.add_argument("--out", default="results/run")
    a.add_argument("--start-from", help="warm-start the first angle from this angle directory's restart.dat")
    a.add_argument("--mpirun", default="mpiexec.hydra -bind-to core")
    args = a.parse_args()

    out = Path(args.out); out.mkdir(parents=True, exist_ok=True)
    tpl = (HERE / "polar_template.cfg").read_text()
    mesh = str(Path(args.mesh).resolve())
    rows, t_all = [], time.time()
    prev = Path(args.start_from) if args.start_from else None
    for i, al in enumerate(args.alphas):
        d = out / f"a{al:+05.1f}"; d.mkdir(exist_ok=True)
        if prev:
            shutil.copy(prev / "restart.dat", d / "start.dat")
        r = math.radians(al)
        cfg = tpl.format(
            restart="YES" if prev else "NO", cfl=args.cfl if not prev else args.cfl * 5, cfl_max=args.cfl_max, rho=args.rho, mu=args.mu,
            ux=args.speed * math.cos(r), uz=args.speed * math.sin(r),
            xref=0.25 * args.chord, chord=args.chord, area=args.area, alpha=al,
            iters=(args.first_iters or args.iters) if not prev else args.iters,
            conv_field="DRAG", cauchy=args.cauchy, mesh=mesh, restart_in="start.dat",
        )
        (d / "case.cfg").write_text(cfg)
        t = time.time()
        with open(d / "log.txt", "w") as log:
            subprocess.run(f"{args.mpirun} -np {args.np} SU2_CFD case.cfg", shell=True, cwd=d, stdout=log, stderr=subprocess.STDOUT, check=True)
        wall = time.time() - t
        h, n = last_row(d / "history.csv")
        row = dict(alpha=al, CL=h.get("CL"), CD=h.get("CD"), CMy=h.get("CMy"), iters=n, wall_s=round(wall, 1),
                   s_per_iter=round(wall / max(n, 1), 3), rms_p=h.get("rms[P]"), rms_nu=h.get("rms[nu]"))
        rows.append(row)
        print(json.dumps(row), flush=True)
        prev = d
    with open(out / "polar.csv", "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0])); w.writeheader(); w.writerows(rows)
    (out / "timing.json").write_text(json.dumps(dict(np=args.np, mesh=args.mesh, total_wall_s=round(time.time() - t_all, 1), angles=rows), indent=1))


if __name__ == "__main__":
    main()
