-- Kopel initial schema: runs, per-angle results and a credit ledger.
-- Users can read their own rows. All writes go through the server with the
-- secret key, after it has checked the user, so nobody can edit their own
-- balance or a run's cost from the browser.

create type run_status as enum ('queued', 'running', 'done', 'failed', 'cancelled');
create type mesh_level as enum ('coarse', 'standard', 'fine');
create type ledger_reason as enum ('purchase', 'run', 'refund', 'grant');

create table public.runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null,
  project text not null default 'Default',
  status run_status not null default 'queued',
  angles numeric[] not null check (cardinality(angles) between 1 and 20),
  mesh mesh_level not null,
  speed_ms numeric not null check (speed_ms > 0),
  altitude_m numeric not null default 0,
  geometry_name text not null,
  geometry_path text,
  seed int not null default 0,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  progress numeric not null default 0,
  minutes int,
  cost_cents int,
  overage_cents int not null default 0,
  free boolean not null default false,
  error text
);
create index runs_user_created on public.runs (user_id, created_at desc);

create table public.run_results (
  run_id uuid not null references public.runs (id) on delete cascade,
  alpha numeric not null,
  cl double precision not null,
  cd double precision not null,
  cm double precision not null,
  converged boolean not null,
  primary key (run_id, alpha)
);

create table public.credit_ledger (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  delta int not null,
  reason ledger_reason not null,
  run_id uuid references public.runs (id) on delete set null,
  stripe_ref text unique,
  created_at timestamptz not null default now()
);
create index credit_ledger_user on public.credit_ledger (user_id, created_at);

alter table public.runs enable row level security;
alter table public.run_results enable row level security;
alter table public.credit_ledger enable row level security;

create policy "read own runs" on public.runs
  for select to authenticated using ((select auth.uid()) = user_id);

create policy "read own results" on public.run_results
  for select to authenticated using (
    exists (select 1 from public.runs r where r.id = run_id and r.user_id = (select auth.uid()))
  );

create policy "read own ledger" on public.credit_ledger
  for select to authenticated using ((select auth.uid()) = user_id);

-- Geometry uploads: private bucket, one folder per user.
insert into storage.buckets (id, name, public, file_size_limit)
values ('geometry', 'geometry', false, 209715200)
on conflict (id) do nothing;

create policy "upload own geometry" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'geometry' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "read own geometry" on storage.objects
  for select to authenticated
  using (bucket_id = 'geometry' and (storage.foldername(name))[1] = (select auth.uid())::text);
