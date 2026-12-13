"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { buyCredits } from "@/app/(app)/actions";
import { PACKS, money } from "@/lib/pricing";

export function BuyCredits({ mode }: { mode: "demo" | "supabase" }) {
  const router = useRouter();
  const [open, setOpen] = useState<number | null>(null);
  const [msg, setMsg] = useState("");
  const [pending, start] = useTransition();

  const pay = (credits: number) =>
    start(async () => {
      const res = await buyCredits(credits);
      setMsg(res.error ?? `Added ${credits} credit${credits > 1 ? "s" : ""}.`);
      setOpen(null);
      router.refresh();
    });

  return (
    <div className="box mt">
      <div className="h"><h3>Buy credits</h3></div>
      <div className="pad">
        <div className="packs">
          {PACKS.map((p) => (
            <div key={p.credits}>
              <div className="pack">
                <div>
                  <b>{p.credits} credit{p.credits > 1 ? "s" : ""} · {money(p.cents)}</b>
                  <span>{money(p.cents / p.credits)} a run</span>
                </div>
                <button className="btn sm" onClick={() => { setOpen(p.credits); setMsg(""); }}>Buy</button>
              </div>
              {open === p.credits && (
                <div className="confirm">
                  <p>Add {p.credits} credit{p.credits > 1 ? "s" : ""} for {money(p.cents)}?</p>
                  <div className="b">
                    <button className="btn sm" onClick={() => setOpen(null)}>Cancel</button>
                    <button className="btn sm solid" disabled={pending} onClick={() => pay(p.credits)}>{pending ? "Paying…" : `Pay ${money(p.cents)}`}</button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
        {msg && <p className="sample" role="status">{msg}</p>}
        <p className="sample">{mode === "demo" ? "Demo: paying only adds credits, nothing is charged." : "Stripe Checkout is not connected yet."}</p>
      </div>
    </div>
  );
}
