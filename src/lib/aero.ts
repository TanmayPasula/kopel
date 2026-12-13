import type { ForceRow, Mesh } from "./types";

/*
 * Stand-in aerodynamics for the mock runner. These numbers are made up to look
 * like a small fixed-wing UAV; the real runner will read SU2's history and
 * forces files instead.
 */

export function mockForces(seed: number, mesh: Mesh, alpha: number, index: number): ForceRow {
  const k = 1 + (((seed * 37 + index * 11) % 7) - 3) * 0.004;
  const meshFactor = mesh === "coarse" ? 1.06 : mesh === "fine" ? 0.985 : 1;
  let cl = (0.32 + 0.088 * alpha) * k;
  if (alpha >= 10) cl -= 0.0035 * (alpha - 8) ** 2;
  const cd = (0.0265 + 0.048 * (cl - 0.15) ** 2 + (alpha >= 12 ? 0.02 : 0)) * meshFactor;
  const cm = -0.08 - 0.004 * alpha;
  return { alpha, cl, cd, cm, converged: !(alpha >= 12 && mesh !== "fine") };
}

export function itersPerAngle(mesh: Mesh) {
  return mesh === "fine" ? 420 : mesh === "coarse" ? 160 : 260;
}

/** log10 residuals [density, momentum, turbulence] per iteration, angles back to back. */
export function mockResiduals(seed: number, mesh: Mesh, angles: number[]): [number, number, number][] {
  const n = itersPerAngle(mesh);
  const out: [number, number, number][] = [];
  let rnd = seed * 9301 + 49297;
  const R = () => (rnd = (rnd * 9301 + 49297) % 233280) / 233280;
  angles.forEach((a, j) => {
    const s0 = j ? -2.6 : -0.4;
    const stall = a >= 12 && mesh !== "fine";
    for (let i = 0; i < n; i++) {
      const f = i / n;
      const base = stall ? s0 - 3.2 * (1 - Math.exp(-f * 5)) : s0 - (8.6 + s0) * (1 - Math.exp(-f * 3.4)) - 0.4 * f;
      const w = 0.18 * (R() - 0.5) + (stall ? 0.35 * Math.sin(i / 9) : 0);
      out.push([base + w, base - 0.5 + w * 1.2, base + 0.35 + w * 0.8]);
    }
  });
  return out;
}
