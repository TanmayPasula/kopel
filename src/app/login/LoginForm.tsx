"use client";
import { useActionState } from "react";
import { sendLink } from "./actions";

export function LoginForm() {
  const [state, action, pending] = useActionState(sendLink, { sent: false, error: "" });
  if (state.sent) return <p className="sub">Check your email for a sign-in link.</p>;
  return (
    <form action={action}>
      <p className="sub">We&apos;ll email you a link. No password.</p>
      <input type="email" name="email" required placeholder="you@example.com" aria-label="Email" autoComplete="email" />
      <button className="btn solid" disabled={pending}>{pending ? "Sending…" : "Email me a link"}</button>
      {state.error && <p className="err">{state.error}</p>}
    </form>
  );
}
