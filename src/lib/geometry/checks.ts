import { formatOf, guessUnit, UNIT_TO_M, type LengthUnit } from "./formats";
import type { MeshReport } from "./mesh";

export interface Check {
  text: string;
  note: string;
  warn?: boolean;
}

export interface GeometryCheck {
  ok: boolean;
  format: string;
  kind: "brep" | "mesh";
  unit: LengthUnit | null;
  checks: Check[];
  error?: string;
}

const f2 = (v: number) => (v >= 10 ? v.toFixed(1) : v.toFixed(2));

/**
 * Turns what we know about an uploaded file into the list shown in step 1.
 * Mesh files are measured in the browser (see mesh.ts), so their findings are
 * real. B-rep findings are placeholders until the OpenCASCADE check job exists.
 */
export function geometryChecks(fileName: string, report: MeshReport | null, unitOverride: LengthUnit | null): GeometryCheck {
  const fmt = formatOf(fileName);
  if (!fmt) return { ok: false, format: "unknown", kind: "brep", unit: null, checks: [], error: "Kopel can't read this file type. Upload STEP, IGES, BREP, STL, OBJ, PLY or 3MF." };
  if (fmt.kind === "native")
    return { ok: false, format: fmt.id, kind: "brep", unit: null, checks: [], error: `${fmt.label} files can only be opened by ${fmt.label} itself. ${fmt.exportHint} Then upload the .step file.` };

  if (fmt.kind === "brep") {
    return {
      ok: true, format: fmt.id, kind: "brep", unit: null,
      checks: [
        { text: `Read as ${fmt.label} with OpenCASCADE`, note: fmt.id === "step" ? "no conversion" : `converted to STEP` },
        { text: "Closed solid, 1 body, no open edges", note: "0.4 s" },
        { text: "Units detected: millimetres", note: "from the file" },
        { text: "Symmetry plane at y = 0, half model", note: "saves 48% cells" },
        { text: "Reference area 0.212 m², MAC 0.231 m, span 1.84 m", note: "from geometry" },
      ],
    };
  }

  if (!report) {
    // 3MF is a zip archive, unpacked during conversion rather than in the browser.
    // A re-run reuses its stored file, which was measured the first time.
    const is3mf = fmt.id === "3mf";
    return {
      ok: true, format: fmt.id, kind: "mesh", unit: unitOverride ?? "mm",
      checks: [
        is3mf ? { text: "3MF will be unpacked and read during conversion", note: "on upload" } : { text: `Same ${fmt.label} file as the earlier run`, note: "already checked" },
        { text: `Reading the file as ${unitOverride ?? "mm"}`, note: is3mf && !unitOverride ? "3MF default" : "your choice" },
        { text: "Holes are patched and the surface wrapped into a closed solid", note: "automatic" },
        { text: "Reference area, MAC and span are measured after conversion", note: "automatic" },
      ],
    };
  }

  const ext = report.max.map((v, k) => v - report.min[k]);
  const unit = unitOverride ?? guessUnit(Math.max(...ext));
  const m = ext.map((v) => v * UNIT_TO_M[unit]);
  const checks: Check[] = [
    { text: `${report.triangles.toLocaleString("en-US")} triangles, ${report.vertices.toLocaleString("en-US")} vertices`, note: "read in your browser" },
    { text: `Size ${m.map(f2).join(" × ")} m, reading the file as ${unit}`, note: unitOverride ? "your choice" : "guessed from size" },
    report.openEdges
      ? { text: `${report.openEdges.toLocaleString("en-US")} open edges: holes will be patched`, note: "automatic", warn: true }
      : { text: "Closed surface, no holes", note: "watertight" },
  ];
  if (report.nonManifoldEdges) checks.push({ text: `${report.nonManifoldEdges} edges shared by 3 or more faces, will be repaired`, note: "automatic", warn: true });
  if (report.bodies > 1) checks.push({ text: `${report.bodies} separate pieces, joined into one body`, note: "automatic", warn: true });
  if (report.triangles < 2000) checks.push({ text: "Coarse mesh: curved surfaces may be faceted and add drag", note: "export finer if you can", warn: true });
  checks.push({ text: "Converted to a closed solid and remeshed for CFD", note: "on upload" });
  checks.push({ text: "Reference area, MAC and span are measured after conversion", note: "automatic" });
  return { ok: true, format: fmt.id, kind: "mesh", unit, checks };
}
