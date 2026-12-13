import { FREE_RUNS_PER_MONTH } from "./pricing";
import type { LedgerEntry, Run } from "./types";

export const balance = (ledger: LedgerEntry[]) => ledger.reduce((s, e) => s + e.delta, 0);

export function monthStart(now: Date) {
  return new Date(now.getFullYear(), now.getMonth(), 1);
}

export function freeUsedThisMonth(runs: Run[], now: Date) {
  const start = monthStart(now).getTime();
  return runs.filter((r) => r.free && r.status !== "failed" && Date.parse(r.createdAt) >= start).length;
}

export function usage(runs: Run[], ledger: LedgerEntry[], now: Date) {
  const start = monthStart(now);
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const month = runs.filter((r) => Date.parse(r.createdAt) >= start.getTime());
  const minutesByDay = Array.from({ length: daysInMonth }, () => 0);
  for (const r of month) if (r.minutes) minutesByDay[new Date(r.createdAt).getDate() - 1] += r.minutes;
  const creditsUsed = -ledger.filter((e) => e.reason === "run" && Date.parse(e.createdAt) >= start.getTime()).reduce((s, e) => s + e.delta, 0);
  return {
    credits: balance(ledger),
    freeUsed: Math.min(FREE_RUNS_PER_MONTH, freeUsedThisMonth(runs, now)),
    creditsUsed,
    overageCents: month.reduce((s, r) => s + r.overageCents, 0),
    overageMinutes: month.reduce((s, r) => s + Math.round(r.overageCents / 15), 0),
    spentCents: month.reduce((s, r) => s + (r.costCents ?? 0), 0),
    computeMinutes: month.reduce((s, r) => s + (r.minutes ?? 0), 0),
    minutesByDay,
    today: now.getDate(),
    daysLeft: daysInMonth - now.getDate(),
    month,
    start,
    daysInMonth,
  };
}
