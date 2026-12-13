"use client";
import { mockForces, mockResiduals, itersPerAngle } from "@/lib/aero";
import type { ForceRow, Run } from "@/lib/types";
import { useWidth } from "./useWidth";

export function PolarChart({ run, results }: { run: Run; results: ForceRow[] }) {
  const [ref, W] = useWidth<SVGSVGElement>();
  const H = 320, m = { l: 44, r: 12, t: 10, b: 30 };
  const cx = Math.max(0.09, ...results.map((x) => x.cd)) + 0.008;
  const X = (v: number) => m.l + ((v - 0.02) / (cx - 0.02)) * (W - m.l - m.r);
  const Y = (v: number) => H - m.b - ((v + 0.1) / 1.5) * (H - m.t - m.b);
  // Reference polar the user brought (sample until upload of XFLR5 polars exists).
  const ref5 = run.angles.filter((a) => a <= 10).map((a, i) => mockForces(99, "standard", a, i));
  const ok = results.filter((x) => x.converged);
  return (
    <svg ref={ref} className="chart" role="img" aria-label="Drag polar, lift coefficient against drag coefficient">
      {W > 0 && (
        <>
          {[0.03, 0.05, 0.07, 0.09, 0.11].filter((v) => v < cx).map((v) => (
            <g key={v}><line x1={X(v)} x2={X(v)} y1={m.t} y2={H - m.b} stroke="#1a1a1a" /><text x={X(v)} y={H - 10} textAnchor="middle">{v.toFixed(2)}</text></g>
          ))}
          {[0, 0.4, 0.8, 1.2].map((v) => (
            <g key={v}><line x1={m.l} x2={W - m.r} y1={Y(v)} y2={Y(v)} stroke="#1a1a1a" /><text x={m.l - 8} y={Y(v) + 4} textAnchor="end">{v.toFixed(1)}</text></g>
          ))}
          <text x={W - m.r} y={Y(0) - 8} textAnchor="end">CD</text>
          <text x={m.l + 6} y={m.t + 12}>CL</text>
          <polyline points={ref5.map((x) => [X(x.cd * 0.9), Y(x.cl * 1.03)].join(",")).join(" ")} fill="none" stroke="var(--blue)" strokeWidth={1.5} strokeDasharray="4 3" />
          {ok.length > 1 && <polyline points={ok.map((x) => [X(x.cd), Y(x.cl)].join(",")).join(" ")} fill="none" stroke="#ededed" strokeWidth={1.75} />}
          {results.map((x) => (
            <circle key={x.alpha} cx={X(x.cd)} cy={Y(x.cl)} r={3.5} fill={x.converged ? "#ededed" : "var(--coral)"}>
              <title>{`α ${x.alpha}°: CL ${x.cl.toFixed(3)}, CD ${x.cd.toFixed(4)}`}</title>
            </circle>
          ))}
        </>
      )}
    </svg>
  );
}

export function ResidualChart({ run }: { run: Run }) {
  const [ref, W] = useWidth<SVGSVGElement>();
  const H = 360, m = { l: 40, r: 12, t: 12, b: 30 };
  const n = itersPerAngle(run.mesh);
  // Mock history until the runner streams SU2's history.csv.
  const all = mockResiduals(run.seed, run.mesh, run.angles);
  const N = all.length;
  const shown = run.status === "running" ? Math.floor(run.progress * n) : run.status === "cancelled" ? Math.floor(run.progress) * n : N;
  const X = (i: number) => m.l + (i / (N - 1)) * (W - m.l - m.r);
  const Y = (v: number) => m.t + (-v / 9.5) * (H - m.t - m.b);
  const step = Math.max(1, Math.floor(N / Math.max(200, W)));
  const line = (k: 0 | 1 | 2) => {
    let p = "";
    for (let i = 0; i < shown; i += step) p += `${X(i).toFixed(1)},${Y(Math.max(-9.4, all[i][k])).toFixed(1)} `;
    return p;
  };
  return (
    <svg ref={ref} className="chart" style={{ height: H }} role="img" aria-label="Residual convergence per angle of attack">
      {W > 0 && (
        <>
          {run.angles.map((a, j) => {
            const x0 = X(j * n), x1 = X(Math.min((j + 1) * n, N - 1));
            return (
              <g key={a}>
                {j % 2 === 1 && <rect x={x0} y={m.t} width={x1 - x0} height={H - m.t - m.b} fill="#0c0c0c" />}
                <text x={(x0 + x1) / 2} y={H - 10} textAnchor="middle">{a}°</text>
              </g>
            );
          })}
          {[0, -2, -4, -6, -8].map((v) => (
            <g key={v}><line x1={m.l} x2={W - m.r} y1={Y(v)} y2={Y(v)} stroke="#1a1a1a" /><text x={m.l - 8} y={Y(v) + 4} textAnchor="end">{v}</text></g>
          ))}
          <line x1={m.l} x2={W - m.r} y1={Y(-8)} y2={Y(-8)} stroke="#444" strokeDasharray="3 3" />
          <polyline points={line(0)} fill="none" stroke="#ededed" strokeWidth={1.2} />
          <polyline points={line(1)} fill="none" stroke="var(--blue)" strokeWidth={1.2} opacity={0.85} />
          <polyline points={line(2)} fill="none" stroke="#8a8a8a" strokeWidth={1.2} opacity={0.85} />
        </>
      )}
    </svg>
  );
}
