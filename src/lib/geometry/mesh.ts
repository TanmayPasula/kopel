/**
 * Reads triangle meshes (STL, OBJ, PLY) in the browser and measures what the
 * CFD pipeline cares about: size, triangle count and whether the surface is
 * closed. Runs on the user's machine, so nothing is uploaded until it passes.
 */

export interface MeshReport {
  triangles: number;
  vertices: number;
  min: [number, number, number];
  max: [number, number, number];
  /** Edges used by one triangle: holes in the surface. */
  openEdges: number;
  /** Edges shared by more than two triangles. */
  nonManifoldEdges: number;
  /** Separate connected pieces. */
  bodies: number;
}

type Tri = Float32Array; // 9 floats per triangle

export function parseMesh(ext: string, buf: ArrayBuffer): Tri {
  if (ext === "stl") return parseStl(buf);
  if (ext === "obj") return parseObj(new TextDecoder().decode(buf));
  if (ext === "ply") return parsePly(buf);
  throw new Error(`Can't read .${ext} in the browser`);
}

function parseStl(buf: ArrayBuffer): Tri {
  const dv = new DataView(buf);
  if (buf.byteLength >= 84) {
    const n = dv.getUint32(80, true);
    if (84 + n * 50 === buf.byteLength) {
      const out = new Float32Array(n * 9);
      for (let i = 0; i < n; i++) for (let k = 0; k < 9; k++) out[i * 9 + k] = dv.getFloat32(84 + i * 50 + 12 + k * 4, true);
      return out;
    }
  }
  const text = new TextDecoder().decode(buf);
  const nums: number[] = [];
  const re = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) nums.push(+m[1], +m[2], +m[3]);
  if (!nums.length || nums.length % 9) throw new Error("This STL has no readable triangles.");
  return Float32Array.from(nums);
}

function parseObj(text: string): Tri {
  const v: number[] = [];
  const out: number[] = [];
  for (const line of text.split("\n")) {
    const p = line.trim().split(/\s+/);
    if (p[0] === "v") v.push(+p[1], +p[2], +p[3]);
    else if (p[0] === "f") {
      const idx = p.slice(1).map((s) => {
        const i = parseInt(s, 10);
        return i < 0 ? v.length / 3 + i : i - 1;
      });
      for (let k = 1; k + 1 < idx.length; k++) for (const i of [idx[0], idx[k], idx[k + 1]]) out.push(v[i * 3], v[i * 3 + 1], v[i * 3 + 2]);
    }
  }
  if (!out.length) throw new Error("This OBJ has no faces.");
  return Float32Array.from(out);
}

function parsePly(buf: ArrayBuffer): Tri {
  const head = new TextDecoder().decode(buf.slice(0, Math.min(buf.byteLength, 4096)));
  const end = head.indexOf("end_header");
  if (!head.startsWith("ply") || end < 0) throw new Error("Not a PLY file.");
  const lines = head.slice(0, end).split("\n").map((l) => l.trim());
  const fmt = lines.find((l) => l.startsWith("format"))?.split(" ")[1];
  let nv = 0, nf = 0, cur = "";
  const vprops: string[] = [];
  let ftype = { count: "uchar", index: "int" };
  for (const l of lines) {
    const p = l.split(/\s+/);
    if (p[0] === "element") { cur = p[1]; if (cur === "vertex") nv = +p[2]; if (cur === "face") nf = +p[2]; }
    if (p[0] === "property" && cur === "vertex") vprops.push(p[1]);
    if (p[0] === "property" && cur === "face" && p[1] === "list") ftype = { count: p[2], index: p[3] };
  }
  const xi = 0; // x, y, z are the first three vertex properties in every exporter we care about
  const out = new Float32Array(nf * 9 * 2); // room for quads split into two triangles
  let o = 0;
  const vert = new Float32Array(nv * 3);
  const bodyStart = end + "end_header".length + 1 + (head[end + "end_header".length] === "\r" ? 1 : 0);
  if (fmt === "ascii") {
    const rows = new TextDecoder().decode(buf.slice(bodyStart)).split("\n");
    for (let i = 0; i < nv; i++) { const p = rows[i].trim().split(/\s+/); vert.set([+p[xi], +p[xi + 1], +p[xi + 2]], i * 3); }
    for (let i = 0; i < nf; i++) {
      const p = rows[nv + i].trim().split(/\s+/).map(Number);
      for (let k = 2; k < p[0]; k++) for (const j of [p[1], p[k], p[k + 1]]) { out.set(vert.subarray(j * 3, j * 3 + 3), o); o += 3; }
    }
  } else if (fmt === "binary_little_endian") {
    const dv = new DataView(buf, bodyStart);
    const size: Record<string, number> = { char: 1, uchar: 1, int8: 1, uint8: 1, short: 2, ushort: 2, int16: 2, uint16: 2, int: 4, uint: 4, int32: 4, uint32: 4, float: 4, float32: 4, double: 8, float64: 8 };
    const vtypes = vprops;
    const read = (t: string, at: number) => (t.startsWith("double") || t === "float64" ? dv.getFloat64(at, true) : t.startsWith("float") ? dv.getFloat32(at, true) : size[t] === 1 ? dv.getUint8(at) : size[t] === 2 ? dv.getUint16(at, true) : dv.getInt32(at, true));
    let at = 0;
    for (let i = 0; i < nv; i++) {
      for (let k = 0; k < vtypes.length; k++) { if (k < 3) vert[i * 3 + k] = read(vtypes[k], at); at += size[vtypes[k]]; }
    }
    for (let i = 0; i < nf; i++) {
      const c = read(ftype.count, at); at += size[ftype.count];
      const idx: number[] = [];
      for (let k = 0; k < c; k++) { idx.push(read(ftype.index, at)); at += size[ftype.index]; }
      for (let k = 1; k + 1 < c; k++) for (const j of [idx[0], idx[k], idx[k + 1]]) { out.set(vert.subarray(j * 3, j * 3 + 3), o); o += 3; }
    }
  } else throw new Error("Only ASCII and little-endian binary PLY files can be read.");
  return out.slice(0, o);
}

/** Welds coincident vertices, then counts edge use and connected pieces. */
export function analyseMesh(t: Tri): MeshReport {
  const n = t.length / 9;
  const min: [number, number, number] = [Infinity, Infinity, Infinity], max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < t.length; i += 3) for (let k = 0; k < 3; k++) { if (t[i + k] < min[k]) min[k] = t[i + k]; if (t[i + k] > max[k]) max[k] = t[i + k]; }
  const tol = Math.max(...max.map((v, k) => v - min[k])) * 1e-6 || 1e-9;
  const ids = new Map<string, number>();
  const vid = new Int32Array(n * 3);
  for (let i = 0; i < n * 3; i++) {
    const key = `${Math.round(t[i * 3] / tol)},${Math.round(t[i * 3 + 1] / tol)},${Math.round(t[i * 3 + 2] / tol)}`;
    let id = ids.get(key);
    if (id === undefined) ids.set(key, (id = ids.size));
    vid[i] = id;
  }
  const edges = new Map<number, number>();
  const V = ids.size;
  const parent = Int32Array.from({ length: V }, (_, i) => i);
  const find = (x: number): number => { while (parent[x] !== x) x = parent[x] = parent[parent[x]]; return x; };
  for (let f = 0; f < n; f++) {
    for (let k = 0; k < 3; k++) {
      const a = vid[f * 3 + k], b = vid[f * 3 + ((k + 1) % 3)];
      if (a === b) continue;
      const key = Math.min(a, b) * V + Math.max(a, b);
      edges.set(key, (edges.get(key) ?? 0) + 1);
      parent[find(a)] = find(b);
    }
  }
  let openEdges = 0, nonManifoldEdges = 0;
  for (const c of edges.values()) { if (c === 1) openEdges++; else if (c > 2) nonManifoldEdges++; }
  const roots = new Set<number>();
  for (let i = 0; i < n * 3; i++) roots.add(find(vid[i]));
  return { triangles: n, vertices: V, min, max, openEdges, nonManifoldEdges, bodies: roots.size };
}
