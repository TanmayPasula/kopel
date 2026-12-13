"use server";
import { revalidatePath } from "next/cache";
import { PACKS } from "@/lib/pricing";
import { getStore } from "@/lib/store";
import { geometryChecks } from "@/lib/geometry/checks";
import { formatOf, UNIT_TO_M, type LengthUnit } from "@/lib/geometry/formats";
import type { MeshReport } from "@/lib/geometry/mesh";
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
    geometryUnit: input.geometryUnit && input.geometryUnit in UNIT_TO_M ? input.geometryUnit : null,
  };
  const fmt = formatOf(clean.geometryName);
  if (!fmt || fmt.kind === "native") return { error: "Upload STEP, IGES, BREP, STL, OBJ, PLY or 3MF." };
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
 * Geometry check. Mesh files arrive already measured in the browser; B-rep
 * findings are placeholders until the OpenCASCADE check job exists. The real
 * job will also do the conversion (STL/OBJ/PLY/3MF wrapped into a closed solid,
 * IGES and BREP written out as STEP) before meshing.
 */
export async function checkGeometry(fileName: string, report: MeshReport | null, unit: LengthUnit | null) {
  const safe = report && typeof report.triangles === "number" ? report : null;
  const u = unit && unit in UNIT_TO_M ? unit : null;
  return geometryChecks(String(fileName).slice(0, 200), safe, u);
}

export async function signOut() {
  const { supabaseConfigured, createClient } = await import("@/lib/supabase/server");
  if (supabaseConfigured()) await (await createClient()).auth.signOut();
  const { redirect } = await import("next/navigation");
  redirect("/login");
}
