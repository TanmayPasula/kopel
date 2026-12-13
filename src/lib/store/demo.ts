import "server-only";
import { mockForces } from "../aero";
import { angleList, charge, estimate, MAX_ANGLES } from "../pricing";
import { getRunner, type RunUpdate } from "../runner";
import type { ForceRow, LedgerEntry, Run } from "../types";
import { balance, freeUsedThisMonth } from "../usage";
import type { Store } from "./types";

/*
 * In-memory store used when Supabase isn't configured, so the app runs with
 * `npm run dev` and nothing else. State is sample data and resets on restart.
 */

interface DemoState {
  runs: Run[];
  results: Record<string, ForceRow[]>;
  ledger: LedgerEntry[];
}

const MIN = 60_000;

function seed(): DemoState {
  const now = Date.now();
  const iso = (agoMin: number) => new Date(now - agoMin * MIN).toISOString();
  const base = { geometryPath: null, geometryUnit: null, error: null, overageCents: 0, free: false, progress: 0, minutes: null, costCents: null, finishedAt: null } as const;
  const spa = Number(process.env.MOCK_SECONDS_PER_ANGLE ?? 8);
  const done = (r: Omit<Run, keyof typeof base | "startedAt" | "status"> & Partial<Run>, minutes: number): Run => {
    const c = charge(minutes, !!r.free);
    return { ...base, ...r, status: r.status ?? "done", startedAt: r.createdAt, finishedAt: r.createdAt, progress: r.status === "failed" ? 0 : r.angles.length, minutes, costCents: r.status === "failed" ? 0 : c.costCents, overageCents: r.status === "failed" ? 0 : c.overageCents };
  };
  const runs: Run[] = [
    { ...base, id: "r8k2", name: "Cruise sweep, fine mesh", project: "Sparrow v3", status: "running", angles: angleList(-4, 12, 2), mesh: "fine", speed: 22, altitude: 120, geometryName: "sparrow_v3.step", seed: 1, createdAt: iso(9), startedAt: new Date(now - 3.4 * spa * 1000).toISOString() },
    done({ id: "r8j9", name: "Cruise sweep", project: "Sparrow v3", angles: angleList(-4, 12, 2), mesh: "standard", speed: 22, altitude: 120, geometryName: "sparrow_v3.step", seed: 2, createdAt: iso(95) }, 18),
    done({ id: "r8h1", name: "Winglet on, high alpha", project: "Winglet test", status: "failed", angles: angleList(6, 16, 2), mesh: "standard", speed: 20, altitude: 0, geometryName: "sparrow_winglet.step", seed: 3, createdAt: iso(60 * 26), error: "Mesh failed at the winglet blend: faces 118 and 121 overlap by 0.02 mm. Not charged." }, 9),
    done({ id: "r8f6", name: "Pod drag at cruise", project: "Tail boom pod", angles: angleList(0, 4, 2), mesh: "standard", speed: 22, altitude: 120, geometryName: "boom_pod_r2.step", seed: 4, createdAt: iso(60 * 49) }, 7),
    done({ id: "r8d3", name: "Quick check", project: "Sparrow v2", angles: angleList(0, 8, 4), mesh: "coarse", speed: 20, altitude: 0, geometryName: "sparrow_v2.step", seed: 5, createdAt: iso(60 * 24 * 5), free: true }, 4),
    done({ id: "r8c7", name: "Cruise sweep", project: "Sparrow v2", angles: angleList(-4, 12, 2), mesh: "standard", speed: 20, altitude: 0, geometryName: "sparrow_v2.step", seed: 6, createdAt: iso(60 * 24 * 9) }, 21),
    done({ id: "r8b0", name: "Half-model vs full check", project: "Sparrow v2", angles: [2, 4], mesh: "standard", speed: 20, altitude: 0, geometryName: "sparrow_v2_full.step", seed: 7, createdAt: iso(60 * 24 * 12) }, 11),
  ];
  const results: Record<string, ForceRow[]> = {};
  for (const r of runs) results[r.id] = r.status === "done" ? r.angles.map((a, i) => mockForces(r.seed, r.mesh, a, i)) : [];
  const ledger: LedgerEntry[] = [
    { delta: 30, reason: "purchase", runId: null, createdAt: iso(60 * 24 * 40) },
    { delta: -7, reason: "run", runId: null, createdAt: iso(60 * 24 * 30) },
    ...runs.filter((r) => r.status === "done" && !r.free).map((r) => ({ delta: -1, reason: "run" as const, runId: r.id, createdAt: r.createdAt })),
  ];
  return { runs, results, ledger };
}

const g = globalThis as unknown as { __kopelDemo?: DemoState };
const state = () => (g.__kopelDemo ??= seed());

function apply(run: Run, u: RunUpdate) {
  const s = state();
  run.progress = u.progress;
  s.results[run.id] = [...(s.results[run.id] ?? []), ...u.results];
  if (u.finished) {
    Object.assign(run, { status: u.finished.status, minutes: u.finished.minutes, costCents: u.finished.costCents, overageCents: u.finished.overageCents, finishedAt: new Date().toISOString(), error: u.finished.error ?? null });
    if (u.finished.creditDelta) s.ledger.push({ delta: u.finished.creditDelta, reason: "run", runId: run.id, createdAt: run.finishedAt! });
  }
}

async function sync() {
  const now = Date.now();
  for (const r of state().runs) {
    const u = await getRunner().poll(r, now);
    if (u) apply(r, u);
  }
}

export const demoStore: Store = {
  mode: "demo",
  async getUser() {
    return { id: "demo", email: "demo@kopel.local" };
  },
  async listRuns() {
    await sync();
    return state().runs.map((r) => ({ ...r }));
  },
  async getRun(id) {
    await sync();
    const r = state().runs.find((x) => x.id === id);
    return r ? { ...r, results: [...(state().results[id] ?? [])] } : null;
  },
  async getLedger() {
    return [...state().ledger];
  },
  async createRun(input) {
    await sync();
    const s = state();
    const angles = angleList(input.alphaFrom, input.alphaTo, input.alphaStep);
    if (!angles.length || angles.length > MAX_ANGLES) return { error: `Choose between 1 and ${MAX_ANGLES} angles.` };
    const est = estimate(angles, input.mesh, freeUsedThisMonth(s.runs, new Date()));
    if (!est.free && balance(s.ledger) < 1) return { error: "You have no credits left. Buy credits on the Usage page." };
    const now = new Date().toISOString();
    const run: Run = {
      id: "r" + Math.random().toString(36).slice(2, 6), name: input.name || "Untitled run", project: input.project, status: "running", angles, mesh: input.mesh,
      speed: input.speed, altitude: input.altitude, geometryName: input.geometryName, geometryPath: input.geometryPath, geometryUnit: input.geometryUnit, seed: 8 + s.runs.length,
      createdAt: now, startedAt: now, finishedAt: null, progress: 0, minutes: null, costCents: null, overageCents: 0, free: est.free, error: null,
    };
    await getRunner().submit(run);
    s.runs.unshift(run);
    s.results[run.id] = [];
    return { id: run.id };
  },
  async cancelRun(id) {
    await sync();
    const r = state().runs.find((x) => x.id === id);
    if (!r || r.status !== "running") return;
    apply(r, await getRunner().cancel(r));
    r.status = "cancelled";
  },
  async addCredits(credits) {
    state().ledger.push({ delta: credits, reason: "purchase", runId: null, createdAt: new Date().toISOString() });
  },
};
