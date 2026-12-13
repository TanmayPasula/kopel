"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { cancelRun } from "@/app/(app)/actions";
import { itersPerAngle } from "@/lib/aero";
import { ago, sweep, wallTime } from "@/lib/format";
import { MESH, money } from "@/lib/pricing";
import type { RunWithResults } from "@/lib/types";
import { PolarChart, ResidualChart } from "./charts";
import { Status } from "./ui";
import { Wing3D } from "./Wing3D";

const TABS = [["results", "Results"], ["conv", "Convergence"], ["3d", "3D surface"], ["log", "Solver log"], ["files", "Files"]] as const;
type Tab = (typeof TABS)[number][0];

export function RunView({ run, now }: { run: RunWithResults; now: number }) {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>(run.status === "running" ? "conv" : "results");
  const [pending, start] = useTransition();
  const done = Math.floor(run.progress);
  const r = run.results;
  const ok = r.filter((x) => x.converged);
  const best = ok.length ? ok.reduce((a, b) => (b.cl / b.cd > a.cl / a.cd ? b : a)) : null;
  const wingAlpha = ok.length ? ok.reduce((b, x) => (Math.abs(x.alpha - 4) < Math.abs(b.alpha - 4) ? x : b)).alpha : null;

  const rerun = () => {
    const q = new URLSearchParams({ from: run.id });
    router.push(`/new?${q}`);
  };

  return (
    <>
      <Link className="back" href="/runs">← Runs</Link>
      <div className="top" style={{ marginBottom: 0 }}>
        <div>
          <h1>{run.name}</h1>
          <p className="sub">{run.project} · {run.geometryName} · started {ago(run.createdAt, now)}</p>
        </div>
        <div className="r">
          {run.status === "running" && (
            <button className="btn" disabled={pending} onClick={() => start(async () => { await cancelRun(run.id); router.refresh(); })}>
              {pending ? "Cancelling…" : "Cancel run"}
            </button>
          )}
          <button className="btn" onClick={rerun}>Run again</button>
        </div>
      </div>
      <div className="facts">
        <div><small>Status</small><Status status={run.status} /></div>
        <div><small>Flight condition</small>{run.speed} m/s at {run.altitude} m</div>
        <div><small>Sweep</small>{sweep(run)}</div>
        <div><small>Mesh</small>{MESH[run.mesh].label}, {MESH[run.mesh].cellsM}M cells</div>
        <div><small>Wall time</small><span className="num">{wallTime(run)}</span></div>
        <div><small>Cost</small><span className="num">{run.status === "running" ? "billed at finish" : run.free ? "Free tier" : money(run.costCents ?? 0)}</span></div>
      </div>
      {run.status === "running" && (
        <div className="prog">
          <div className="track"><i style={{ width: `${((run.progress / run.angles.length) * 100).toFixed(1)}%` }} /></div>
          <p className="sub" style={{ margin: 0 }}>
            Solving α = {run.angles[Math.min(done, run.angles.length - 1)]}°, angle {Math.min(done + 1, run.angles.length)} of {run.angles.length}. Each angle starts from the last one&apos;s solution. If the spot machine is reclaimed, the run resumes from its last checkpoint.
          </p>
        </div>
      )}
      {run.status === "failed" && <div className="prog"><p style={{ color: "var(--coral)" }}>{run.error}</p></div>}

      <div className="ptabs" role="tablist">
        {TABS.map(([k, n]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{n}</button>
        ))}
      </div>

      {run.status === "failed" && tab !== "log" ? (
        <div className="box"><div className="empty">This run stopped while meshing, so it has no results. The solver log shows where it failed.</div></div>
      ) : tab === "results" ? (
        <>
          <div className="grid2">
            <div className="box">
              <div className="h"><h3>Drag polar</h3><span className="r">CL against CD</span></div>
              <div className="pad">
                <PolarChart run={run} results={r} />
                <div className="legend">
                  <span><i style={{ background: "#ededed" }} />Kopel, SU2 RANS</span>
                  <span><i style={{ background: "repeating-linear-gradient(90deg,var(--blue) 0 4px,transparent 4px 7px)" }} />Reference polar (sample)</span>
                  <span><i style={{ background: "var(--coral)", height: 8, width: 8, borderRadius: "50%" }} />Did not converge</span>
                </div>
              </div>
            </div>
            <div className="box">
              <div className="h"><h3>Forces by angle</h3><span className="r">Sref 0.212 m², MAC 0.231 m</span></div>
              <div className="scroll">
                <table>
                  <thead><tr><th>α</th><th>CL</th><th>CD</th><th>L/D</th></tr></thead>
                  <tbody>
                    {run.angles.map((a, i) => {
                      const x = r.find((y) => y.alpha === a);
                      return x ? (
                        <tr key={a} className={x.converged ? "" : "nc"}>
                          <td className="n">{a}°</td><td className="n">{x.cl.toFixed(3)}</td><td className="n">{x.cd.toFixed(4)}</td><td className="n">{x.converged ? (x.cl / x.cd).toFixed(1) : "stalled"}</td>
                        </tr>
                      ) : (
                        <tr key={a} className="wait"><td className="n">{a}°</td><td colSpan={3}>{run.status === "running" ? (i === done ? "solving…" : "queued") : "not run"}</td></tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
          {best && <p className="sample">Best L/D {(best.cl / best.cd).toFixed(1)} at α = {best.alpha}°.</p>}
        </>
      ) : tab === "conv" ? (
        <div className="box">
          <div className="h"><h3>Residuals</h3><span className="r">log₁₀, target 10⁻⁸ per angle</span></div>
          <div className="pad">
            <ResidualChart run={run} />
            <div className="legend">
              <span><i style={{ background: "#ededed" }} />Density</span>
              <span><i style={{ background: "var(--blue)" }} />Momentum</span>
              <span><i style={{ background: "#8a8a8a" }} />Turbulence (SA)</span>
              <span>Each band is one angle of attack</span>
            </div>
          </div>
        </div>
      ) : tab === "3d" ? (
        wingAlpha == null ? <div className="box"><div className="empty">The 3D view appears once the first angle has converged.</div></div> : <Wing3D alpha={wingAlpha} />
      ) : tab === "log" ? (
        <div className="box"><div className="h"><h3>Solver log</h3><span className="r">last lines</span></div><pre className="log">{logText(run)}</pre></div>
      ) : (
        <>
          <div className="box files">
            {[["Report.pdf", "Polar, forces, pressure plots", "1.8 MB"], ["forces.csv", "CL, CD, CM per angle", "4 KB"], ["surface_alpha_*.vtu", "Surface solution per angle, for ParaView", "96 MB"], ["SU2 case files", "Config, mesh and restart files to rerun yourself", "412 MB"]].map(([n, d, s]) => (
              <div key={n}>
                <div><b style={{ fontWeight: 500 }}>{n}</b><div style={{ color: "var(--dim)", fontSize: 13 }}>{d}</div></div>
                <span className="r num">{s}</span>
                <button className="btn sm" disabled title="Not built yet">Download</button>
              </div>
            ))}
          </div>
          <p className="sample">Downloads arrive with the real runner, which writes these files to storage.</p>
        </>
      )}
    </>
  );
}

function logText(run: RunWithResults) {
  if (run.status === "failed")
    return `[mesh] reading ${run.geometryName}\n[mesh] surface mesh built\n[mesh] error: ${run.error}\n[kopel] run marked failed on our side, 0 credits charged`;
  const it = itersPerAngle(run.mesh);
  const lines = [
    "[kopel] mock runner (no compute). Real runs: c7a.16xlarge spot, 64 vCPU",
    `[mesh] ${MESH[run.mesh].cellsM}M cells, y+ ≈ 1 on wing, 18 prism layers`,
    "[su2] SU2_CFD -n 64, RANS SA, Roe 2nd order, CFL adaptive",
    ...run.results.map((x) => `[su2] α=${String(x.alpha).padStart(3)}°  iter ${it}  CL ${x.cl.toFixed(4)}  CD ${x.cd.toFixed(5)}${x.converged ? "" : "  not converged, flow separated"}`),
  ];
  if (run.status === "running") lines.push(`[su2] α=${String(run.angles[Math.floor(run.progress)]).padStart(3)}°  iter ${Math.floor((run.progress % 1) * it)}  solving…`);
  if (run.status === "cancelled") lines.push("[kopel] cancelled, finished angles kept");
  if (run.status === "done") lines.push(`[kopel] finished, ${run.minutes} min wall time, ${run.free ? "free tier" : money(run.costCents ?? 0)}`);
  return lines.join("\n");
}
