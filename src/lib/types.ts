export type Mesh = "coarse" | "standard" | "fine";
export type RunStatus = "queued" | "running" | "done" | "failed" | "cancelled";

export interface Run {
  id: string;
  name: string;
  project: string;
  status: RunStatus;
  angles: number[];
  mesh: Mesh;
  speed: number; // m/s
  altitude: number; // m
  geometryName: string;
  geometryPath: string | null;
  /** Length unit for mesh files (STL, OBJ, PLY, 3MF); null for CAD files that carry their own. */
  geometryUnit: "mm" | "cm" | "m" | "in" | null;
  seed: number;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  /** Angles finished so far, fractional while one is solving. */
  progress: number;
  minutes: number | null;
  costCents: number | null;
  overageCents: number;
  free: boolean;
  error: string | null;
}

export interface ForceRow {
  alpha: number;
  cl: number;
  cd: number;
  cm: number;
  converged: boolean;
}

export interface RunWithResults extends Run {
  results: ForceRow[];
}

export interface LedgerEntry {
  delta: number;
  reason: "purchase" | "run" | "refund" | "grant";
  runId: string | null;
  createdAt: string;
}

export interface User {
  id: string;
  email: string;
}

export interface NewRunInput {
  name: string;
  project: string;
  speed: number;
  altitude: number;
  alphaFrom: number;
  alphaTo: number;
  alphaStep: number;
  mesh: Mesh;
  geometryName: string;
  geometryPath: string | null;
  geometryUnit: "mm" | "cm" | "m" | "in" | null;
}
