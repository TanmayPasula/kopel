import type { Mesh } from "./types";

/** One credit buys one run of up to INCLUDED_MINUTES on a 64-core machine. */
export const CREDIT_CENTS = 300;
export const INCLUDED_MINUTES = 20;
export const OVERAGE_CENTS_PER_MINUTE = 15;
export const FREE_RUNS_PER_MONTH = 2;
export const FREE_MAX_ANGLES = 5;
export const MAX_ANGLES = 20;

export const MESH: Record<Mesh, { label: string; cellsM: number; minPerAngle: number; note: string }> = {
  coarse: { label: "Coarse", cellsM: 0.8, minPerAngle: 0.7, note: "Free tier eligible, up to 5 angles" },
  standard: { label: "Standard", cellsM: 3.1, minPerAngle: 2, note: "Good for drag within a few percent" },
  fine: { label: "Fine", cellsM: 8.2, minPerAngle: 5, note: "For high alpha and stall" },
};

export const PACKS = [
  { credits: 1, cents: 300 },
  { credits: 10, cents: 3000 },
  { credits: 50, cents: 12500 },
] as const;

export function angleList(from: number, to: number, step: number): number[] {
  const out: number[] = [];
  if (!(step > 0) || !Number.isFinite(from) || !Number.isFinite(to)) return out;
  for (let a = from; a <= to + 1e-9 && out.length <= MAX_ANGLES + 1; a += step) out.push(+a.toFixed(2));
  return out;
}

export function estimateMinutes(angleCount: number, mesh: Mesh): number {
  return Math.max(3, Math.round(angleCount * MESH[mesh].minPerAngle));
}

/** What a run of this length costs: one credit plus overage past the included minutes. */
export function charge(minutes: number, free: boolean) {
  if (free) return { creditDelta: 0, overageCents: 0, costCents: 0 };
  const overageCents = Math.max(0, minutes - INCLUDED_MINUTES) * OVERAGE_CENTS_PER_MINUTE;
  return { creditDelta: -1, overageCents, costCents: CREDIT_CENTS + overageCents };
}

export function isFreeEligible(angleCount: number, mesh: Mesh, freeUsedThisMonth: number) {
  return mesh === "coarse" && angleCount <= FREE_MAX_ANGLES && freeUsedThisMonth < FREE_RUNS_PER_MONTH;
}

export function estimate(angles: number[], mesh: Mesh, freeUsedThisMonth: number) {
  const minutes = estimateMinutes(angles.length, mesh);
  const free = isFreeEligible(angles.length, mesh, freeUsedThisMonth);
  return { n: angles.length, minutes, free, ...charge(minutes, free) };
}

export const money = (cents: number) => "$" + (cents / 100).toFixed(2);
