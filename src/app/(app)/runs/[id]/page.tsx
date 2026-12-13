import { notFound } from "next/navigation";
import { Suspense } from "react";
import { AutoRefresh } from "@/components/AutoRefresh";
import { RunView } from "@/components/RunView";
import { requestTime } from "@/lib/format";
import { getStore } from "@/lib/store";

async function RunData({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const run = await (await getStore()).getRun(id);
  if (!run) notFound();
  return (
    <>
      <AutoRefresh active={run.status === "running"} />
      <RunView run={run} now={requestTime()} />
    </>
  );
}

export default function RunPage({ params }: PageProps<"/runs/[id]">) {
  return (
    <Suspense fallback={<div className="box"><div className="empty">Loading run…</div></div>}>
      <RunData params={params} />
    </Suspense>
  );
}
