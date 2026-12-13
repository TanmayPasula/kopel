"use client";
import { useEffect, useRef, useState } from "react";

/*
 * Surface pressure on a tapered half wing, drawn on a canvas with a painter's
 * sort. The Cp field is a stand-in shaped like a real one (suction peak at the
 * leading edge, falling toward the tip); the real view will load the run's
 * surface solution.
 */
const STOPS: [number, number[]][] = [[0, [91, 124, 255]], [0.3, [157, 176, 255]], [0.55, [233, 236, 255]], [0.72, [255, 217, 207]], [1, [255, 107, 79]]];
function color(cp: number) {
  const t = Math.max(0, Math.min(1, (cp + 1.5) / 2.5));
  let k = 0;
  while (k < STOPS.length - 2 && t > STOPS[k + 1][0]) k++;
  const [t0, c0] = STOPS[k], [t1, c1] = STOPS[k + 1], u = (t - t0) / (t1 - t0);
  return c0.map((a, i) => a + (c1[i] - a) * u);
}

export function Wing3D({ alpha }: { alpha: number }) {
  const cv = useRef<HTMLCanvasElement>(null);
  const view = useRef({ yaw: -1.15, pitch: 0.6 });
  const [surf, setSurf] = useState<"upper" | "lower">("upper");

  useEffect(() => {
    const c = cv.current!;
    const al = (alpha * Math.PI) / 180, cl = 0.32 + 0.088 * alpha, NI = 36, NJ = 18;
    const geo = (i: number, j: number, up: boolean) => {
      const x = 0.5 - 0.5 * Math.cos((Math.PI * i) / NI), eta = j / NJ, ch = 0.3 - 0.13 * eta, le = 0.06 * eta;
      const t = 0.12 * ch * (1.4845 * Math.sqrt(x) - 0.63 * x - 1.758 * x * x + 1.4215 * x ** 3 - 0.5075 * x ** 4);
      const cam = 0.04 * ch * (x < 0.4 ? (0.8 * x - x * x) / 0.16 : (0.2 + 0.8 * x - x * x) / 0.36);
      const X = le + x * ch - 0.15, Z = cam + (up ? t : -t), ca = Math.cos(-al * 0.6), sa = Math.sin(-al * 0.6);
      return { p: [X * ca - Z * sa, eta, X * sa + Z * ca], x, eta };
    };
    const cp = (x: number, eta: number, up: boolean) => {
      const span = Math.sqrt(Math.max(0, 1 - eta * eta)) * 0.9 + 0.1;
      return up ? -(cl * 1.7 * Math.exp(-x / 0.07) + cl * 0.75 * (1 - x) ** 1.2 + 0.12) * span + 0.12 * x : (Math.exp(-x / 0.015) * 0.9 + 0.22 * (1 - x) * Math.min(1, cl + 0.2)) * span;
    };
    const draw = () => {
      const dpr = Math.min(2, devicePixelRatio || 1), W = c.clientWidth, H = c.clientHeight;
      c.width = W * dpr; c.height = H * dpr;
      const g = c.getContext("2d")!;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      const { yaw, pitch } = view.current;
      const cy = Math.cos(yaw), sy = Math.sin(yaw), cpi = Math.cos(pitch), spi = Math.sin(pitch), sc = Math.min(W * 0.62, H * 1.05);
      const proj = ([x, y0, z]: number[]) => {
        const y = y0 - 0.5, x1 = x * cy - y * sy, y1 = x * sy + y * cy;
        return [W / 2 + x1 * sc, H * 0.52 + (y1 * cpi - z * spi) * sc * 0.9, y1 * spi + z * cpi];
      };
      const L = [0.3, -0.4, 0.86];
      const quads: { pr: number[][]; z: number; c: number[] }[] = [];
      for (const up of [true, false])
        for (let j = 0; j < NJ; j++)
          for (let i = 0; i < NI; i++) {
            const P = [geo(i, j, up), geo(i + 1, j, up), geo(i + 1, j + 1, up), geo(i, j + 1, up)];
            const a = P[0].p, b = P[1].p, d = P[3].p, u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
            const nx = u[1] * v[2] - u[2] * v[1], ny = u[2] * v[0] - u[0] * v[2], nz = u[0] * v[1] - u[1] * v[0], nl = Math.hypot(nx, ny, nz) || 1;
            const pr = P.map((q) => proj(q.p));
            const shade = (0.55 + 0.45 * Math.abs((nx * L[0] + ny * L[1] + nz * L[2]) / nl)) * ((surf === "upper") === up ? 1 : 0.35);
            quads.push({ pr, z: pr.reduce((s, q) => s + q[2], 0) / 4, c: color(cp((P[0].x + P[1].x) / 2, (P[0].eta + P[3].eta) / 2, up)).map((x) => Math.round(x * shade)) });
          }
      quads.sort((p, q) => p.z - q.z);
      g.clearRect(0, 0, W, H);
      for (const q of quads) {
        g.beginPath();
        q.pr.forEach((p, k) => (k ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])));
        g.closePath();
        g.fillStyle = g.strokeStyle = `rgb(${q.c})`;
        g.lineWidth = 0.6;
        g.fill();
        g.stroke();
      }
      const root = [[-0.25, 0, 0.06], [0.25, 0, 0.06], [0.25, 0, -0.06], [-0.25, 0, -0.06]].map(proj);
      g.setLineDash([4, 4]);
      g.strokeStyle = "#444";
      g.beginPath();
      root.forEach((p, k) => (k ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])));
      g.closePath();
      g.stroke();
      g.setLineDash([]);
    };
    draw();
    let drag: number[] | null = null;
    const down = (e: PointerEvent) => { drag = [e.clientX, e.clientY, view.current.yaw, view.current.pitch]; c.setPointerCapture(e.pointerId); };
    const move = (e: PointerEvent) => {
      if (!drag) return;
      view.current = { yaw: drag[2] + (e.clientX - drag[0]) * 0.008, pitch: Math.max(-0.2, Math.min(1.4, drag[3] + (e.clientY - drag[1]) * 0.006)) };
      draw();
    };
    const up = () => (drag = null);
    const ro = new ResizeObserver(draw);
    ro.observe(c);
    c.addEventListener("pointerdown", down);
    c.addEventListener("pointermove", move);
    c.addEventListener("pointerup", up);
    return () => { ro.disconnect(); c.removeEventListener("pointerdown", down); c.removeEventListener("pointermove", move); c.removeEventListener("pointerup", up); };
  }, [alpha, surf]);

  return (
    <div className="box v3">
      <div className="h"><h3>Surface pressure, α = {alpha}°</h3><span className="r">half model, symmetry plane at root</span></div>
      <canvas ref={cv} aria-label="3D wing coloured by surface pressure coefficient. Drag to rotate." />
      <div className="ctl">
        {(["upper", "lower"] as const).map((s) => (
          <button key={s} className={`btn sm ${surf === s ? "on" : ""}`} onClick={() => setSurf(s)}>{s === "upper" ? "Upper" : "Lower"}</button>
        ))}
      </div>
      <div className="cbar">Pressure coefficient Cp<i /><div><span>−1.5 suction</span><span>+1.0</span></div></div>
      <div className="hint">Drag to rotate</div>
    </div>
  );
}
