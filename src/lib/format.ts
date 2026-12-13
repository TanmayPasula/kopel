import { MESH } from "./pricing";
import type { Run, RunStatus } from "./types";

export const STATUS_LABEL: Record<RunStatus, string> = { queued: "Queued", running: "Running", done: "Finished", failed: "Failed", cancelled: "Cancelled" };

export function ago(iso: string, now: number) {
  const m = Math.round((now - Date.parse(iso)) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return m + "m ago";
  if (m < 60 * 24) return Math.round(m / 60) + "h ago";
  return Math.round(m / 1440) + "d ago";
}

export const sweep = (r: Pick<Run, "angles">) =>
  r.angles.length > 1 ? `${r.angles[0]}° to ${r.angles[r.angles.length - 1]}°, ${r.angles.length} angles` : `${r.angles[0]}°`;

export const wallTime = (r: Run) =>
  r.status === "running" ? Math.floor(r.progress * MESH[r.mesh].minPerAngle) + " min" : r.minutes != null ? r.minutes + " min" : "–";

/** Request time, for server components (kept out of render bodies). */
export const requestTime = () => Date.now();
