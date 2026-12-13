import "server-only";
import { connection } from "next/server";
import { supabaseConfigured } from "../supabase/server";
import { demoStore } from "./demo";
import { supabaseStore } from "./supabase";
import type { Store } from "./types";

/**
 * The data layer. Supabase when its env vars are set, otherwise an in-memory
 * demo store with sample data. Every call waits for a request, since results
 * depend on the clock and the signed-in user.
 */
export async function getStore(): Promise<Store> {
  await connection();
  return supabaseConfigured() ? supabaseStore : demoStore;
}

export const isDemo = () => !supabaseConfigured();
