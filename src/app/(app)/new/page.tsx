import type { Metadata } from "next";
import { Suspense } from "react";
import { NewRunForm, type Prefill } from "@/components/NewRunForm";
import { getStore } from "@/lib/store";
import { balance, freeUsedThisMonth } from "@/lib/usage";

export const metadata: Metadata = { title: "New run" };

async function Form({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const store = await getStore();
  const [runs, ledger, user] = await Promise.all([store.listRuns(), store.getLedger(), store.getUser()]);
  const from = typeof sp.from === "string" ? runs.find((r) => r.id === sp.from) : undefined;
  const prefill: Prefill | undefined = from && {
    name: from.name + " (again)", project: from.project, speed: from.speed, altitude: from.altitude, mesh: from.mesh,
    alphaFrom: from.angles[0], alphaTo: from.angles[from.angles.length - 1], alphaStep: from.angles.length > 1 ? +(from.angles[1] - from.angles[0]).toFixed(2) : 1,
    geometryName: from.geometryName, geometryPath: from.geometryPath, geometryUnit: from.geometryUnit,
  };
  return (
    <NewRunForm
      key={sp.from ? String(sp.from) : "new"}
      credits={balance(ledger)}
      freeUsed={freeUsedThisMonth(runs, new Date())}
      projects={[...new Set(runs.map((r) => r.project))]}
      mode={store.mode}
      userId={user?.id ?? ""}
      prefill={prefill}
    />
  );
}

export default function NewRunPage({ searchParams }: PageProps<"/new">) {
  return (
    <>
      <div className="top">
        <div>
          <h1>New run</h1>
          <p className="sub">From a CAD or mesh file to a drag polar. The geometry check is free.</p>
        </div>
      </div>
      <Suspense fallback={<div className="box"><div className="empty">Loading…</div></div>}>
        <Form searchParams={searchParams} />
      </Suspense>
    </>
  );
}
