import type { LedgerEntry, NewRunInput, Run, RunWithResults, User } from "../types";

export interface Store {
  mode: "demo" | "supabase";
  getUser(): Promise<User | null>;
  listRuns(): Promise<Run[]>;
  getRun(id: string): Promise<RunWithResults | null>;
  getLedger(): Promise<LedgerEntry[]>;
  createRun(input: NewRunInput): Promise<{ id: string } | { error: string }>;
  cancelRun(id: string): Promise<void>;
  addCredits(credits: number): Promise<void>;
}
