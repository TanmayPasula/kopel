/**
 * Geometry formats Kopel accepts, and what happens to each before meshing.
 *
 * - "brep": exact CAD solids. Read with OpenCASCADE; units come from the file.
 * - "mesh": triangle surfaces. No units in the file, so we guess from size and
 *   let the user confirm. Holes are closed and the surface is wrapped into a
 *   watertight solid, then remeshed for CFD.
 * - "native": proprietary CAD files no open-source tool can read. Recognised
 *   so we can tell the user how to export a STEP instead.
 */
export type GeometryKind = "brep" | "mesh" | "native";

export interface GeometryFormat {
  id: string;
  label: string;
  ext: string[];
  kind: GeometryKind;
  /** For native formats: how to export STEP from that program. */
  exportHint?: string;
}

export const FORMATS: GeometryFormat[] = [
  { id: "step", label: "STEP", ext: ["step", "stp"], kind: "brep" },
  { id: "iges", label: "IGES", ext: ["iges", "igs"], kind: "brep" },
  { id: "brep", label: "OpenCASCADE BREP", ext: ["brep", "brp"], kind: "brep" },
  { id: "stl", label: "STL", ext: ["stl"], kind: "mesh" },
  { id: "obj", label: "OBJ", ext: ["obj"], kind: "mesh" },
  { id: "ply", label: "PLY", ext: ["ply"], kind: "mesh" },
  { id: "3mf", label: "3MF", ext: ["3mf"], kind: "mesh" },
  { id: "f3d", label: "Fusion 360", ext: ["f3d", "f3z"], kind: "native", exportHint: "In Fusion 360: File › Export, choose STEP (*.step)." },
  { id: "sldprt", label: "SolidWorks", ext: ["sldprt", "sldasm"], kind: "native", exportHint: "In SolidWorks: File › Save As, choose STEP AP214 (*.step)." },
  { id: "catia", label: "CATIA", ext: ["catpart", "catproduct"], kind: "native", exportHint: "In CATIA: File › Save As, choose stp." },
  { id: "inventor", label: "Inventor", ext: ["ipt", "iam"], kind: "native", exportHint: "In Inventor: File › Export › CAD Format, choose STEP." },
  { id: "creo", label: "Creo / NX", ext: ["prt", "asm"], kind: "native", exportHint: "In Creo or NX: File › Save As or Export, choose STEP AP214." },
  { id: "parasolid", label: "Parasolid", ext: ["x_t", "x_b"], kind: "native", exportHint: "Export STEP from the program that wrote the Parasolid file." },
  { id: "onshape", label: "Onshape", ext: [], kind: "native", exportHint: "In Onshape: right-click the Part Studio tab › Export, choose STEP." },
];

export const ACCEPT = FORMATS.filter((f) => f.kind !== "native").flatMap((f) => f.ext.map((e) => "." + e)).join(",");
export const UPLOADABLE_LABELS = FORMATS.filter((f) => f.kind !== "native").map((f) => f.label.split(" ").pop()).join(", ");

export function formatOf(fileName: string): GeometryFormat | null {
  const ext = fileName.toLowerCase().split(".").pop() ?? "";
  return FORMATS.find((f) => f.ext.includes(ext)) ?? null;
}

export type LengthUnit = "mm" | "cm" | "m" | "in";
export const UNIT_TO_M: Record<LengthUnit, number> = { mm: 0.001, cm: 0.01, m: 1, in: 0.0254 };

/** Mesh files carry no units. A small-UAV-sized part is read in whichever unit gives a 0.2 to 6 m span. */
export function guessUnit(maxExtent: number): LengthUnit {
  for (const u of ["m", "cm", "in", "mm"] as LengthUnit[]) {
    const span = maxExtent * UNIT_TO_M[u];
    if (span >= 0.2 && span <= 6) return u;
  }
  return maxExtent > 6 ? "mm" : "m";
}
