"use client";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { ago, STATUS_LABEL, sweep, wallTime } from "@/lib/format";
import { MESH, money } from "@/lib/pricing";
import type { Run, RunStatus } from "@/lib/types";
import { Status } from "./ui";

export function RunsList({ runs, now }: { runs: Run[]; now: number }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [project, setProject] = useState("");
  const [status, setStatus] = useState<RunStatus | "">("");
  const projects = useMemo(() => [...new Set(runs.map((r) => r.project))].sort(), [runs]);
  const shown = runs.filter(
    (r) => (!project || r.project === project) && (!status || r.status === status) && (!q || `${r.name} ${r.project} ${r.geometryName}`.toLowerCase().includes(q.toLowerCase())),
  );
  const open = (id: string) => router.push(`/runs/${id}`);

  return (
    <>
      <div className="filters">
        <input type="search" placeholder="Search runs" aria-label="Search runs" value={q} onChange={(e) => setQ(e.target.value)} />
        <select aria-label="Project" value={project} onChange={(e) => setProject(e.target.value)}>
          <option value="">All projects</option>
          {projects.map((p) => <option key={p}>{p}</option>)}
        </select>
        <select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value as RunStatus | "")}>
          <option value="">Any status</option>
          {Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </div>
      <div className="box">
        {!runs.length && <div className="empty">No runs yet. Start one from a CAD or mesh file.</div>}
        {!!runs.length && !shown.length && <div className="empty">No runs match. Clear the filters or start a new run.</div>}
        {shown.map((r) => (
          <div key={r.id} className="run" role="link" tabIndex={0} onClick={() => open(r.id)} onKeyDown={(e) => e.key === "Enter" && open(r.id)}>
            <div>
              <span className="nm">{r.name}</span>
              <span className="meta">{r.project} · {r.geometryName} · {sweep(r)}</span>
            </div>
            <div>
              <Status status={r.status} />
              {r.status === "running" && <span className="meta">{Math.floor(r.progress)} of {r.angles.length} angles</span>}
            </div>
            <div className="c hm">
              {MESH[r.mesh].label} mesh, {MESH[r.mesh].cellsM}M cells
              <span className="meta">{r.speed} m/s, {r.altitude} m</span>
            </div>
            <div className="c num hs">{wallTime(r)}</div>
            <div className="c num hm">{r.status === "running" ? "…" : r.free ? "Free" : money(r.costCents ?? 0)}</div>
            <div className="t hs">{ago(r.createdAt, now)}</div>
          </div>
        ))}
      </div>
    </>
  );
}
