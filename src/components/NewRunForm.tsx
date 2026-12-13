"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { checkGeometry, launchRun } from "@/app/(app)/actions";
import { angleList, CREDIT_CENTS, estimate, INCLUDED_MINUTES, MAX_ANGLES, MESH, money, OVERAGE_CENTS_PER_MINUTE } from "@/lib/pricing";
import type { Check } from "@/lib/geometry/checks";
import { ACCEPT, formatOf, type LengthUnit } from "@/lib/geometry/formats";
import { analyseMesh, parseMesh, type MeshReport } from "@/lib/geometry/mesh";
import { createClient } from "@/lib/supabase/client";
import type { Mesh } from "@/lib/types";

export interface Prefill {
  name: string; project: string; speed: number; altitude: number; mesh: Mesh;
  alphaFrom: number; alphaTo: number; alphaStep: number; geometryName: string; geometryPath: string | null; geometryUnit: LengthUnit | null;
}

export function NewRunForm(p: { credits: number; freeUsed: number; projects: string[]; mode: "demo" | "supabase"; userId: string; prefill?: Prefill }) {
  const router = useRouter();
  const projects = p.projects.length ? p.projects : ["Default"];
  const [f, setF] = useState({
    name: p.prefill?.name ?? "Cruise sweep", project: p.prefill?.project ?? projects[0],
    speed: String(p.prefill?.speed ?? 22), altitude: String(p.prefill?.altitude ?? 120),
    a0: String(p.prefill?.alphaFrom ?? -4), a1: String(p.prefill?.alphaTo ?? 12), da: String(p.prefill?.alphaStep ?? 2),
    mesh: (p.prefill?.mesh ?? "standard") as Mesh,
  });
  const [file, setFile] = useState<{ name: string; path: string | null } | null>(
    p.prefill ? { name: p.prefill.geometryName, path: p.prefill.geometryPath } : null,
  );
  const [checks, setChecks] = useState<Check[]>([]);
  const [report, setReport] = useState<MeshReport | null>(null);
  const [unit, setUnit] = useState<LengthUnit | null>(p.prefill?.geometryUnit ?? null);
  const kind = file ? formatOf(file.name)?.kind : undefined;
  const [shown, setShown] = useState(0);
  const [over, setOver] = useState(false);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState("");
  const [launching, start] = useTransition();
  const ready = !!file && checks.length > 0 && shown >= checks.length;

  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });

  async function loadFile(name: string, blob?: File) {
    setErr("");
    setChecks([]);
    setShown(0);
    setReport(null);
    const fmt = formatOf(name);
    try {
      if (!fmt || fmt.kind === "native") {
        const res = await checkGeometry(name, null, null);
        setFile(null);
        setErr(res.error ?? "Unsupported file.");
        return;
      }
      // Mesh files are read here first, so a broken file is caught before upload.
      let rep: MeshReport | null = null;
      const ext = name.toLowerCase().split(".").pop()!;
      if (blob && ["stl", "obj", "ply"].includes(ext)) {
        setBusy("Reading mesh…");
        rep = analyseMesh(parseMesh(ext, await blob.arrayBuffer()));
      }
      let path: string | null = null;
      if (blob && p.mode === "supabase") {
        setBusy("Uploading…");
        path = `${p.userId}/${crypto.randomUUID()}.${ext}`;
        const { error } = await createClient().storage.from("geometry").upload(path, blob, { contentType: "application/octet-stream" });
        if (error) throw error;
      }
      setBusy("Checking geometry…");
      setFile({ name, path });
      setReport(rep);
      const res = await checkGeometry(name, rep, null);
      setUnit(res.unit);
      setChecks(res.checks);
    } catch (e) {
      setFile(null);
      setErr(e instanceof Error ? e.message : "Upload failed.");
    } finally {
      setBusy("");
    }
  }

  async function changeUnit(u: LengthUnit) {
    setUnit(u);
    const res = await checkGeometry(file!.name, report, u);
    setChecks(res.checks);
    setShown(res.checks.length);
  }

  // Reveal check results one by one, as they would arrive from the check job.
  useEffect(() => {
    if (shown >= checks.length) return;
    const t = setTimeout(() => setShown((s) => s + 1), shown ? 380 : 200);
    return () => clearTimeout(t);
  }, [shown, checks.length]);

  // "Run again" arrives with the geometry already known.
  const prefillName = p.prefill?.geometryName, prefillUnit = p.prefill?.geometryUnit ?? null;
  useEffect(() => {
    if (prefillName) checkGeometry(prefillName, null, prefillUnit).then((res) => setChecks(res.checks));
  }, [prefillName, prefillUnit]);

  const angles = angleList(+f.a0, +f.a1, +f.da);
  const e = estimate(angles, f.mesh, p.freeUsed);
  const re = ((+f.speed * 0.231) / 1.48e-5 / 1e5).toFixed(1);
  const tooMany = angles.length > MAX_ANGLES;
  const noCredit = !e.free && p.credits < 1;

  const launch = () =>
    start(async () => {
      setErr("");
      const res = await launchRun({
        name: f.name, project: f.project, speed: +f.speed, altitude: +f.altitude, alphaFrom: +f.a0, alphaTo: +f.a1, alphaStep: +f.da, mesh: f.mesh,
        geometryName: file!.name, geometryPath: file!.path, geometryUnit: kind === "mesh" ? unit : null,
      });
      if ("error" in res) setErr(res.error);
      else router.push(`/runs/${res.id}`);
    });

  return (
    <div className="nr">
      <div>
        <section className={`step ${ready ? "ok" : ""}`}>
          <div className="h"><b>1</b><h3>Geometry</h3><p>{file ? file.name : "CAD or mesh file, up to 500 MB"}</p></div>
          <div className="in">
            {file ? (
              <>
                <div className="checks" style={{ marginTop: 0 }}>
                  {busy && <p className="sub" style={{ margin: 0 }}>{busy}</p>}
                  {checks.map((c, i) => (
                    <div key={c.text} className={`${c.warn ? "wn" : ""} ${i < shown ? "sh" : ""}`}>{c.text}<small>{c.note}</small></div>
                  ))}
                </div>
                <div style={{ marginTop: 16, display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center" }}>
                  {kind === "mesh" && unit && (
                    <label className="f" style={{ flexDirection: "row", display: "flex", alignItems: "center", gap: 8 }}>
                      File units
                      <select value={unit} onChange={(ev) => void changeUnit(ev.target.value as LengthUnit)} style={{ width: "auto" }}>
                        <option value="mm">millimetres</option><option value="cm">centimetres</option><option value="m">metres</option><option value="in">inches</option>
                      </select>
                    </label>
                  )}
                  <button className="btn sm" onClick={() => { setFile(null); setChecks([]); setReport(null); }}>Use a different file</button>
                </div>
              </>
            ) : (
              <div
                className={`drop ${over ? "over" : ""}`}
                onDragOver={(ev) => { ev.preventDefault(); setOver(true); }}
                onDragLeave={() => setOver(false)}
                onDrop={(ev) => { ev.preventDefault(); setOver(false); const fl = ev.dataTransfer.files[0]; if (fl) void loadFile(fl.name, fl); }}
              >
                <p>{busy || "Drop a 3D file of your aircraft here"}</p>
                <p>STEP, IGES, BREP, STL, OBJ, PLY or 3MF. Mesh files are converted to a closed solid for you. From Fusion, SolidWorks or Onshape, export STEP.</p>
                <div className="btns">
                  <label className="btn sm">Choose file<input type="file" accept={ACCEPT} hidden onChange={(ev) => { const fl = ev.target.files?.[0]; if (fl) void loadFile(fl.name, fl); }} /></label>
                  {p.mode === "demo" && <button className="btn sm" onClick={() => void loadFile("sparrow_v3.step")}>Use the sample: sparrow_v3.step</button>}
                </div>
              </div>
            )}
          </div>
        </section>

        <section className={`step ${ready ? "ok" : "lock"}`}>
          <div className="h"><b>2</b><h3>Flight condition</h3><p>Reference area and chord come from the geometry</p></div>
          <div className="in">
            <div className="fg">
              <label className="f w2">Run name<input type="text" value={f.name} onChange={set("name")} /></label>
              <label className="f">Project
                <input type="text" list="projects" value={f.project} onChange={set("project")} />
                <datalist id="projects">{projects.map((x) => <option key={x} value={x} />)}</datalist>
              </label>
              <label className="f">Airspeed<span className="unit"><input type="number" value={f.speed} min={5} max={120} onChange={set("speed")} /><span>m/s</span></span></label>
              <label className="f">Altitude<span className="unit"><input type="number" value={f.altitude} min={0} max={6000} step={10} onChange={set("altitude")} /><span>m</span></span></label>
              <label className="f">Reynolds number<input type="text" readOnly value={`${re} × 10⁵ at MAC`} /></label>
              <label className="f">Angle from<span className="unit"><input type="number" value={f.a0} min={-10} max={20} onChange={set("a0")} /><span>°</span></span></label>
              <label className="f">Angle to<span className="unit"><input type="number" value={f.a1} min={-10} max={20} onChange={set("a1")} /><span>°</span></span></label>
              <label className="f">Step<span className="unit"><input type="number" value={f.da} min={0.5} max={5} step={0.5} onChange={set("da")} /><span>°</span></span></label>
            </div>
            <div className="angles">{angles.slice(0, 24).map((a) => <span key={a}>{a}°</span>)}</div>
          </div>
        </section>

        <section className={`step ${ready ? "ok" : "lock"}`}>
          <div className="h"><b>3</b><h3>Mesh</h3><p>Finer meshes take longer and cost more</p></div>
          <div className="in">
            <div className="mesh" role="radiogroup" aria-label="Mesh">
              {(Object.keys(MESH) as Mesh[]).map((k) => (
                <label key={k}>
                  <input type="radio" name="mesh" value={k} checked={f.mesh === k} onChange={() => setF({ ...f, mesh: k })} />
                  <b>{MESH[k].label}</b>
                  <span>{MESH[k].cellsM}M cells, about {MESH[k].minPerAngle} min per angle</span>
                  <span>{MESH[k].note}</span>
                </label>
              ))}
            </div>
          </div>
        </section>
      </div>

      <aside className="box sum">
        <div className="h"><h3>Summary</h3></div>
        <div className="pad">
          <dl>
            <dt>Geometry</dt><dd>{file?.name ?? "not yet"}</dd>
            <dt>Condition</dt><dd>{+f.speed} m/s at {+f.altitude} m</dd>
            <dt>Angles</dt><dd>{angles.length}</dd>
            <dt>Mesh</dt><dd>{MESH[f.mesh].label}, {MESH[f.mesh].cellsM}M cells</dd>
            <dt>Machine</dt><dd>64-core spot</dd>
            <dt>Estimated time</dt><dd className="num">{e.minutes} min</dd>
          </dl>
          <div className="tot"><span>Estimated cost</span><b>{e.free ? "Free" : money(e.costCents)}</b></div>
          <p className="note">
            {e.free
              ? `Uses 1 of your free coarse runs this month.`
              : e.minutes <= INCLUDED_MINUTES
                ? `1 credit (${money(CREDIT_CENTS)}) covers the first ${INCLUDED_MINUTES} minutes.`
                : `1 credit for ${INCLUDED_MINUTES} minutes, then ${money(OVERAGE_CENTS_PER_MINUTE)} a minute.`}{" "}
            Charged at the end on actual time. Failed runs on our side are free. You have {p.credits} credits.
          </p>
          <button className="btn solid" style={{ width: "100%", marginTop: 16 }} disabled={!ready || !angles.length || tooMany || noCredit || launching} onClick={launch}>
            {launching ? "Launching…" : "Launch run"}
          </button>
          {tooMany && <p className="err">Up to {MAX_ANGLES} angles per run.</p>}
          {noCredit && <p className="err">No credits left. Buy credits on the Usage page.</p>}
          {err && <p className="err">{err}</p>}
        </div>
      </aside>
    </div>
  );
}
