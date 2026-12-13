import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AutoRefresh } from "@/components/AutoRefresh";
import { RunsList } from "@/components/RunsList";
import { money } from "@/lib/pricing";
import { getStore } from "@/lib/store";
import { usage } from "@/lib/usage";

export const metadata: Metadata = { title: "Runs" };

async function RunsData() {
  const store = await getStore();
  const [runs, ledger] = await Promise.all([store.listRuns(), store.getLedger()]);
  const now = new Date();
  const u = usage(runs, ledger, now);
  const running = runs.filter((r) => r.status === "running").length;
  return (
    <>
      <AutoRefresh active={running > 0} />
      <div className="kpis">
        <div><small>Credits left</small><b>{u.credits}</b><em>about {money(u.credits * 300)} of runs</em></div>
        <div><small>Runs this month</small><b>{u.month.length}</b><em>{running} running now</em></div>
        <div><small>Compute this month</small><b>{u.computeMinutes} min</b><em>on 64-core spot machines</em></div>
        <div><small>Spent this month</small><b>{money(u.spentCents)}</b><em>failed runs not charged</em></div>
      </div>
      <RunsList runs={runs} now={now.getTime()} />
    </>
  );
}

export default function RunsPage() {
  return (
    <>
      <div className="top">
        <div>
          <h1>Runs</h1>
          <p className="sub">Every simulation in your workspace, newest first.</p>
        </div>
        <div className="r"><Link className="btn solid" href="/new">New run</Link></div>
      </div>
      <Suspense fallback={<div className="box"><div className="empty">Loading runs…</div></div>}>
        <RunsData />
      </Suspense>
    </>
  );
}
