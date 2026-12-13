import "server-only";
import { angleList, estimate, MAX_ANGLES } from "../pricing";
import { getRunner, type RunUpdate } from "../runner";
import { createAdminClient, createClient } from "../supabase/server";
import type { ForceRow, LedgerEntry, Mesh, Run, RunStatus } from "../types";
import { balance, freeUsedThisMonth } from "../usage";
import type { Store } from "./types";

type RunRow = {
  id: string; name: string; project: string; status: RunStatus; angles: number[]; mesh: Mesh; speed_ms: number; altitude_m: number;
  geometry_name: string; geometry_path: string | null; geometry_unit: Run["geometryUnit"]; seed: number; created_at: string; started_at: string | null; finished_at: string | null;
  progress: number; minutes: number | null; cost_cents: number | null; overage_cents: number; free: boolean; error: string | null;
};

const toRun = (r: RunRow): Run => ({
  id: r.id, name: r.name, project: r.project, status: r.status, angles: r.angles.map(Number), mesh: r.mesh, speed: Number(r.speed_ms), altitude: Number(r.altitude_m),
  geometryName: r.geometry_name, geometryPath: r.geometry_path, geometryUnit: r.geometry_unit, seed: r.seed, createdAt: r.created_at, startedAt: r.started_at, finishedAt: r.finished_at,
  progress: Number(r.progress), minutes: r.minutes, costCents: r.cost_cents, overageCents: r.overage_cents, free: r.free, error: r.error,
});

async function userId() {
  const sb = await createClient();
  const { data } = await sb.auth.getUser();
  if (!data.user) throw new Error("Not signed in");
  return { sb, id: data.user.id, email: data.user.email ?? "" };
}

/** Writes a runner update. Uses the admin client: users can read but not write runs or the ledger. */
async function apply(run: Run, userIdValue: string, u: RunUpdate, statusOverride?: RunStatus) {
  const admin = createAdminClient();
  if (u.results.length) {
    const { error } = await admin.from("run_results").upsert(
      u.results.map((x) => ({ run_id: run.id, alpha: x.alpha, cl: x.cl, cd: x.cd, cm: x.cm, converged: x.converged })),
      { onConflict: "run_id,alpha" },
    );
    if (error) throw error;
  }
  const patch: Partial<RunRow> = { progress: u.progress };
  if (u.finished) {
    Object.assign(patch, { status: statusOverride ?? u.finished.status, minutes: u.finished.minutes, cost_cents: u.finished.costCents, overage_cents: u.finished.overageCents, finished_at: new Date().toISOString(), error: u.finished.error ?? null });
  }
  // Only move a run that is still running, so two readers can't settle it twice.
  const { data, error } = await admin.from("runs").update(patch).eq("id", run.id).eq("status", "running").select("id");
  if (error) throw error;
  if (u.finished && data?.length && u.finished.creditDelta) {
    const { error: e2 } = await admin.from("credit_ledger").insert({ user_id: userIdValue, delta: u.finished.creditDelta, reason: "run", run_id: run.id });
    if (e2) throw e2;
  }
  Object.assign(run, toRun({ ...(fromRun(run)), ...patch } as RunRow));
}

const fromRun = (r: Run): RunRow => ({
  id: r.id, name: r.name, project: r.project, status: r.status, angles: r.angles, mesh: r.mesh, speed_ms: r.speed, altitude_m: r.altitude, geometry_name: r.geometryName,
  geometry_path: r.geometryPath, geometry_unit: r.geometryUnit, seed: r.seed, created_at: r.createdAt, started_at: r.startedAt, finished_at: r.finishedAt, progress: r.progress, minutes: r.minutes,
  cost_cents: r.costCents, overage_cents: r.overageCents, free: r.free, error: r.error,
});

async function syncRunning(runs: Run[], uid: string) {
  const now = Date.now();
  for (const r of runs) {
    if (r.status !== "running") continue;
    const u = await getRunner().poll(r, now);
    if (u) await apply(r, uid, u);
  }
}

export const supabaseStore: Store = {
  mode: "supabase",
  async getUser() {
    const sb = await createClient();
    const { data } = await sb.auth.getUser();
    return data.user ? { id: data.user.id, email: data.user.email ?? "" } : null;
  },
  async listRuns() {
    const { sb, id } = await userId();
    const { data, error } = await sb.from("runs").select("*").order("created_at", { ascending: false }).limit(200);
    if (error) throw error;
    const runs = (data as RunRow[]).map(toRun);
    await syncRunning(runs, id);
    return runs;
  },
  async getRun(runId) {
    const { sb, id } = await userId();
    const { data, error } = await sb.from("runs").select("*").eq("id", runId).maybeSingle();
    if (error) throw error;
    if (!data) return null;
    const run = toRun(data as RunRow);
    await syncRunning([run], id);
    const { data: rows, error: e2 } = await sb.from("run_results").select("alpha,cl,cd,cm,converged").eq("run_id", runId).order("alpha");
    if (e2) throw e2;
    return { ...run, results: (rows ?? []).map((x) => ({ alpha: Number(x.alpha), cl: Number(x.cl), cd: Number(x.cd), cm: Number(x.cm), converged: x.converged }) as ForceRow) };
  },
  async getLedger() {
    const { sb } = await userId();
    const { data, error } = await sb.from("credit_ledger").select("delta,reason,run_id,created_at").order("created_at");
    if (error) throw error;
    return (data ?? []).map((e) => ({ delta: e.delta, reason: e.reason, runId: e.run_id, createdAt: e.created_at }) as LedgerEntry);
  },
  async createRun(input) {
    const { id: uid } = await userId();
    const angles = angleList(input.alphaFrom, input.alphaTo, input.alphaStep);
    if (!angles.length || angles.length > MAX_ANGLES) return { error: `Choose between 1 and ${MAX_ANGLES} angles.` };
    if (input.geometryPath && !input.geometryPath.startsWith(uid + "/")) return { error: "That geometry file isn't yours." };
    const runs = await this.listRuns();
    const est = estimate(angles, input.mesh, freeUsedThisMonth(runs, new Date()));
    if (!est.free && balance(await this.getLedger()) < 1) return { error: "You have no credits left. Buy credits on the Usage page." };
    const now = new Date().toISOString();
    const { data, error } = await createAdminClient().from("runs").insert({
      user_id: uid, name: input.name || "Untitled run", project: input.project || "Default", status: "running", angles, mesh: input.mesh,
      speed_ms: input.speed, altitude_m: input.altitude, geometry_name: input.geometryName, geometry_path: input.geometryPath, geometry_unit: input.geometryUnit,
      seed: Math.floor(Math.random() * 1000), started_at: now, free: est.free,
    }).select("*").single();
    if (error) return { error: error.message };
    await getRunner().submit(toRun(data as RunRow));
    return { id: data.id as string };
  },
  async cancelRun(runId) {
    const { id: uid } = await userId();
    const run = await this.getRun(runId);
    if (!run || run.status !== "running") return;
    await apply(run, uid, await getRunner().cancel(run), "cancelled");
  },
  async addCredits(credits) {
    // Real purchases will arrive from a Stripe webhook. Until then, only allowed when explicitly enabled.
    if (process.env.KOPEL_FAKE_PURCHASES !== "true") throw new Error("Payments are not connected yet.");
    const { id: uid } = await userId();
    const { error } = await createAdminClient().from("credit_ledger").insert({ user_id: uid, delta: credits, reason: "purchase" });
    if (error) throw error;
  },
};
