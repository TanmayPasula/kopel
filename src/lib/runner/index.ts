import { mockForces } from "../aero";
import { charge, estimateMinutes, MESH } from "../pricing";
import type { ForceRow, Run } from "../types";

/**
 * What a store must apply after asking the runner about a run.
 * `results` holds only the angles that finished since the last check.
 */
export interface RunUpdate {
  progress: number;
  results: ForceRow[];
  finished?: { status: "done" | "failed"; minutes: number; creditDelta: number; overageCents: number; costCents: number; error?: string };
}

export interface JobRunner {
  /** Hand a new run to the compute backend. */
  submit(run: Run): Promise<void>;
  /** Stop a run; finished angles are kept. */
  cancel(run: Run): Promise<RunUpdate>;
  /** Report what changed on a running run since `run.progress`. */
  poll(run: Run, now: number): Promise<RunUpdate | null>;
}

const secondsPerAngle = () => Number(process.env.MOCK_SECONDS_PER_ANGLE ?? 8);

/**
 * Mock runner: no compute happens. Progress is derived from wall-clock time since
 * the run started, so it needs no background worker, and results come from the
 * stand-in model in aero.ts.
 */
export const mockRunner: JobRunner = {
  async submit() {},

  async poll(run, now) {
    if (run.status !== "running" || !run.startedAt) return null;
    const n = run.angles.length;
    const elapsed = (now - Date.parse(run.startedAt)) / 1000;
    const progress = Math.min(n, elapsed / secondsPerAngle());
    const before = Math.floor(run.progress);
    const after = Math.floor(progress);
    const results = run.angles.slice(before, after).map((a, i) => mockForces(run.seed, run.mesh, a, before + i));
    if (progress < n) return { progress, results };
    const minutes = estimateMinutes(n, run.mesh);
    return { progress: n, results, finished: { status: "done", minutes, ...charge(minutes, run.free) } };
  },

  async cancel(run) {
    const done = Math.floor(run.progress);
    const minutes = Math.max(1, Math.floor(run.progress * MESH[run.mesh].minPerAngle));
    // A run cancelled before any angle finished is not charged.
    const c = done > 0 ? charge(minutes, run.free) : charge(0, true);
    return { progress: done, results: [], finished: { status: "done", minutes, ...c } };
  },
};

/**
 * AWS Batch on spot (see the MVP plan). Not built yet. Intended shape:
 * - submit: upload SU2 config next to the STEP file in storage, SubmitJob to a
 *   c7a.16xlarge spot queue with the run id as a parameter.
 * - the container meshes, runs SU2 per angle (warm-started), writes forces per
 *   angle and checkpoints to S3, and POSTs progress to /api/runner/webhook.
 * - poll: read the latest progress row written by the webhook.
 * - spot reclaim: Batch retry strategy resumes from the last checkpoint.
 */
export const awsBatchRunner: JobRunner = {
  async submit() {
    throw new Error("AWS Batch runner is not built yet. Set KOPEL_RUNNER=mock.");
  },
  async cancel() {
    throw new Error("AWS Batch runner is not built yet.");
  },
  async poll() {
    return null;
  },
};

export function getRunner(): JobRunner {
  return process.env.KOPEL_RUNNER === "aws" ? awsBatchRunner : mockRunner;
}
