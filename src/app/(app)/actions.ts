"use server";
import { revalidatePath } from "next/cache";
import { PACKS } from "@/lib/pricing";
import { getStore } from "@/lib/store";
import type { NewRunInput } from "@/lib/types";

const MESHES = ["coarse", "standard", "fine"] as const;

export async function launchRun(input: NewRunInput): Promise<{ id: string } | { error: string }> {
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : NaN);
  const clean: NewRunInput = {
    name: String(input.name ?? "").slice(0, 120),
    project: String(input.project ?? "").slice(0, 80),
    speed: num(input.speed),
    altitude: num(input.altitude),
    alphaFrom: num(input.alphaFrom),
    alphaTo: num(input.alphaTo),
    alphaStep: num(input.alphaStep),
    mesh: MESHES.includes(input.mesh) ? input.mesh : "standard",
    geometryName: String(input.geometryName ?? "").slice(0, 200),
    geometryPath: input.geometryPath ? String(input.geometryPath).slice(0, 400) : null,
  };
  if (!clean.geometryName) return { error: "Add a STEP file first." };
  if (!(clean.speed > 0 && clean.speed <= 120)) return { error: "Airspeed must be between 0 and 120 m/s." };
  if (!(clean.altitude >= 0 && clean.altitude <= 6000)) return { error: "Altitude must be between 0 and 6000 m." };
  if (!(clean.alphaFrom >= -10 && clean.alphaTo <= 20 && clean.alphaFrom <= clean.alphaTo)) return { error: "Angles must run upward, between -10° and 20°." };
  const store = await getStore();
  const res = await store.createRun(clean);
  revalidatePath("/", "layout");
  return res;
}

export async function cancelRun(id: string) {
  await (await getStore()).cancelRun(String(id));
  revalidatePath("/", "layout");
}

export async function buyCredits(credits: number): Promise<{ error?: string }> {
  if (!PACKS.some((p) => p.credits === credits)) return { error: "Unknown pack." };
  try {
    await (await getStore()).addCredits(credits);
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Purchase failed." };
  }
  revalidatePath("/", "layout");
  return {};
}

/**
 * Geometry check. Stub: returns fixed findings for any file. The real check
 * will read the STEP with OpenCASCADE in a short job and find units, open
 * edges, the symmetry plane and reference values.
 */
export async function checkGeometry(fileName: string) {
  await new Promise((r) => setTimeout(r, 300));
  return {
    file: String(fileName).slice(0, 200),
    checks: [
      { text: "Closed solid, 1 body, no open edges", note: "0.4 s" },
      { text: "Units detected: millimetres", note: "STEP header" },
      { text: "Symmetry plane at y = 0, half model", note: "saves 48% cells" },
      { text: "Reference area 0.212 m², MAC 0.231 m, span 1.84 m", note: "from geometry" },
      { text: "Propeller disc left out of the mesh", note: "check if intended", warn: true },
    ],
    refArea: 0.212,
    mac: 0.231,
  };
}

export async function signOut() {
  const { supabaseConfigured, createClient } = await import("@/lib/supabase/server");
  if (supabaseConfigured()) await (await createClient()).auth.signOut();
  const { redirect } = await import("next/navigation");
  redirect("/login");
}
