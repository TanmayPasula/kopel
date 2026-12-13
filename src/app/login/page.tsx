import type { Metadata } from "next";
import Link from "next/link";
import { Nabla } from "@/components/ui";
import { supabaseConfigured } from "@/lib/supabase/server";
import { LoginForm } from "./LoginForm";

export const metadata: Metadata = { title: "Sign in" };

export default function LoginPage() {
  return (
    <div className="login">
      <div className="box">
        <div className="h"><span className="logo"><Nabla />kopel</span></div>
        <div className="pad">
          <h2 style={{ marginBottom: 6 }}>Sign in</h2>
          {supabaseConfigured() ? (
            <LoginForm />
          ) : (
            <p className="sub">Supabase isn&apos;t configured, so the app runs in demo mode without accounts. <Link href="/runs" style={{ textDecoration: "underline" }}>Open the demo</Link>.</p>
          )}
        </div>
      </div>
    </div>
  );
}
