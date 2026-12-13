"use server";
import { headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";

export async function sendLink(_: { sent: boolean; error: string }, form: FormData) {
  const email = String(form.get("email") ?? "").trim();
  if (!/^\S+@\S+\.\S+$/.test(email)) return { sent: false, error: "Enter a valid email." };
  const h = await headers();
  const origin = process.env.NEXT_PUBLIC_SITE_URL ?? `${h.get("x-forwarded-proto") ?? "http"}://${h.get("host")}`;
  const { error } = await (await createClient()).auth.signInWithOtp({ email, options: { emailRedirectTo: `${origin}/auth/callback` } });
  return error ? { sent: false, error: error.message } : { sent: true, error: "" };
}
