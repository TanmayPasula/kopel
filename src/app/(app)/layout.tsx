import Link from "next/link";
import { Suspense } from "react";
import { NavTabs } from "@/components/NavTabs";
import { Nabla } from "@/components/ui";
import { getStore, isDemo } from "@/lib/store";
import { balance } from "@/lib/usage";
import { signOut } from "./actions";

async function Account() {
  const store = await getStore();
  const [user, ledger] = await Promise.all([store.getUser(), store.getLedger()]);
  return (
    <>
      <span className="team">
        <i className="av" />
        {user?.email ?? "Signed out"}
        <span className="plan">Pay as you go</span>
      </span>
      <div className="r">
        <span className="cr">
          <b className="num">{balance(ledger)}</b> credits left
        </span>
        <Link className="btn sm solid" href="/new">New run</Link>
        {store.mode === "supabase" && (
          <form action={signOut}>
            <button className="btn sm">Sign out</button>
          </form>
        )}
      </div>
    </>
  );
}

export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <>
      {isDemo() && (
        <p className="demo">Demo mode: sample runs, mock solver and no payments. Set the Supabase variables in .env.local to use real accounts.</p>
      )}
      <header>
        <div className="wrap">
          <div className="hd">
            <Link className="logo" href="/runs" aria-label="Kopel runs">
              <Nabla />
              kopel
            </Link>
            <span className="slash">/</span>
            <Suspense fallback={<span className="team"><i className="av" /></span>}>
              <Account />
            </Suspense>
          </div>
          <NavTabs />
        </div>
      </header>
      <main className="wrap">{children}</main>
    </>
  );
}
