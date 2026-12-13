import type { Metadata } from "next";
import { Suspense } from "react";
import { BuyCredits } from "@/components/BuyCredits";
import { FREE_RUNS_PER_MONTH, MESH, money } from "@/lib/pricing";
import { getStore } from "@/lib/store";
import { usage } from "@/lib/usage";

export const metadata: Metadata = { title: "Usage" };

const fmtDay = (d: Date) => d.toLocaleDateString("en-US", { month: "short", day: "numeric" });

async function UsageData() {
  const store = await getStore();
  const [runs, ledger] = await Promise.all([store.listRuns(), store.getLedger()]);
  const now = new Date();
  const u = usage(runs, ledger, now);
  const end = new Date(now.getFullYear(), now.getMonth() + 1, 0);
  const max = Math.max(1, ...u.minutesByDay);
  const finished = u.month.filter((r) => r.status !== "running");
  return (
    <>
      <div className="top">
        <div>
          <h1>Usage</h1>
          <p className="sub">Billing period {fmtDay(u.start)} to {fmtDay(end)}, {end.getFullYear()}. Credits never expire.</p>
        </div>
      </div>
      <div className="ug">
        <div>
          <div className="box">
            <div className="h"><h3>This period</h3><span className="r">resets in {u.daysLeft + 1} days</span></div>
            <div className="meters">
              <div>
                <div className="l"><span>Free coarse runs</span><span>{u.freeUsed} of {FREE_RUNS_PER_MONTH}</span></div>
                <div className="m"><i style={{ width: `${(u.freeUsed / FREE_RUNS_PER_MONTH) * 100}%` }} /></div>
                <p>Two quick runs a month on a coarse mesh, up to 5 angles each.</p>
              </div>
              <div>
                <div className="l"><span>Credits used</span><span>{u.creditsUsed}</span></div>
                <div className="m"><i style={{ width: `${Math.min(100, (u.creditsUsed / Math.max(1, u.creditsUsed + u.credits)) * 100)}%` }} /></div>
                <p>One credit is one run of up to 20 minutes on 64 cores.</p>
              </div>
              <div>
                <div className="l"><span>Minutes past 20 per run</span><span>{u.overageMinutes} min · {money(u.overageCents)}</span></div>
                <div className="m"><i style={{ width: `${Math.min(100, u.overageMinutes)}%`, background: "var(--coral)" }} /></div>
                <p>Billed at $0.15 a minute, from your card at the end of the period.</p>
              </div>
            </div>
          </div>

          <div className="box mt">
            <div className="h"><h3>Compute minutes per day</h3><span className="r num">{u.computeMinutes} min so far</span></div>
            <div className="days">
              {u.minutesByDay.map((d, i) => (
                <i key={i} className={i + 1 === u.today ? "today" : d > 45 ? "o" : ""} style={{ height: `${(d / max) * 100}%` }} title={`${fmtDay(new Date(now.getFullYear(), now.getMonth(), i + 1))}: ${d} min`} />
              ))}
            </div>
            <div className="dax"><span>{fmtDay(u.start)}</span><span>{fmtDay(now)}</span><span>{fmtDay(end)}</span></div>
          </div>

          <div className="box mt">
            <div className="h"><h3>Runs this period</h3></div>
            {finished.length ? (
              <div className="scroll">
                <table>
                  <thead><tr><th>Run</th><th>Mesh</th><th>Time</th><th>Charge</th></tr></thead>
                  <tbody>
                    {finished.map((r) => (
                      <tr key={r.id}>
                        <td>{r.name}<div style={{ color: "var(--dim)", fontSize: 12.5 }}>{r.project}</div></td>
                        <td>{MESH[r.mesh].label}</td>
                        <td className="n">{r.minutes ?? 0} min</td>
                        <td className="n">{r.status === "failed" ? "not charged" : r.free ? "free" : money(r.costCents ?? 0)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="empty">No finished runs this period.</div>
            )}
          </div>

          <div className="box mt">
            <div className="h"><h3>Invoices</h3></div>
            <div className="empty">Invoices appear here once payments are connected.</div>
          </div>
        </div>

        <aside>
          <div className="box bal">
            <small>Credit balance</small>
            <div className="big">{u.credits}</div>
            <p className="sub" style={{ margin: 0 }}>runs of up to 20 minutes, worth {money(u.credits * 300)}</p>
          </div>
          <BuyCredits mode={store.mode} />
          <div className="box mt">
            <div className="h"><h3>Plan</h3></div>
            <div className="pad">
              <p><b style={{ fontWeight: 500 }}>Pay as you go</b></p>
              <p className="sub">Team plan is $19 a seat a month with 5 pooled runs per seat and a priority queue.</p>
            </div>
          </div>
        </aside>
      </div>
    </>
  );
}

export default function UsagePage() {
  return (
    <Suspense fallback={<div className="box" style={{ marginTop: 36 }}><div className="empty">Loading usage…</div></div>}>
      <UsageData />
    </Suspense>
  );
}
