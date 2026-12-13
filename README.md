# Kopel

Cloud CFD for drone and aircraft designers: upload a STEP file, set a flight condition, run SU2 on cloud machines and read the drag polar in the browser.

This repository is the web app: Next.js 16 (App Router) with Supabase for accounts, data and file storage.

## Run it

```bash
npm install
npm run dev
```

Open http://localhost:3000. With no Supabase settings the app runs in **demo mode**: sample runs, a mock solver and no payments. State is kept in memory and resets when the server restarts.

## Use real accounts (Supabase)

1. Create a Supabase project.
2. Apply the schema: `npx supabase link` then `npx supabase db push`, or paste `supabase/migrations/*.sql` into the SQL editor.
3. Copy `.env.example` to `.env.local` and fill in the project URL, publishable key and secret key.
4. In Supabase Auth, add `http://localhost:3000/auth/callback` (and your deployed URL) to the redirect URLs.

Sign-in is by emailed magic link. New accounts start with 0 credits; set `KOPEL_FAKE_PURCHASES=true` locally to let the Buy button add credits without payment.

## How it fits together

| Path | What it does |
| --- | --- |
| `src/app/(app)/runs` | Runs list and run page: polar, forces, residuals, 3D surface pressure, log, files |
| `src/app/(app)/new` | New run: STEP upload and geometry check, flight condition, mesh, cost estimate |
| `src/app/(app)/usage` | Credits, free runs, overage, daily compute, credit packs |
| `src/app/(app)/actions.ts` | Server actions: launch, cancel, buy credits, geometry check |
| `src/lib/store` | Data layer: `supabase.ts` for real accounts, `demo.ts` in memory |
| `src/lib/runner` | Job runner interface. `mockRunner` now, `awsBatchRunner` to come |
| `src/lib/pricing.ts` | Credit, overage and free-tier rules in one place |
| `src/proxy.ts` | Refreshes the Supabase session and sends signed-out visitors to `/login` |
| `supabase/migrations` | Tables `runs`, `run_results`, `credit_ledger`, the `geometry` bucket and row level security |

Users can read only their own rows. Every write (runs, results, the credit ledger) goes through server code with the secret key after the user is checked, so nobody can change a balance or a run's cost from the browser.

## Pricing rules

One credit ($3) buys one run of up to 20 minutes on a 64-core machine. Past 20 minutes a run costs $0.15 a minute. Two free coarse-mesh runs a month, up to 5 angles each. Runs that fail on our side are not charged. Packs: 1 for $3, 10 for $30, 50 for $125.

## Not built yet

- **Real solver.** `mockRunner` derives progress from the clock and returns made-up forces. `awsBatchRunner` in `src/lib/runner/index.ts` describes the intended AWS Batch on spot design.
- **Geometry check.** `checkGeometry` returns fixed findings; the real one reads the STEP with OpenCASCADE.
- **Residuals, 3D pressure and the reference polar** are drawn from stand-in models in `src/lib/aero.ts`, not from solver output.
- **Payments.** Buying credits needs Stripe Checkout and a webhook that writes to `credit_ledger`.
- **Downloads** of reports and SU2 files.
