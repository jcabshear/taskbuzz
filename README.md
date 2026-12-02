# TaskBuzz 2.0

**Find the right contractor. Without the back and forth.**

TaskBuzz lets real estate agents, property managers and brokerages send a job to their own private
network of contractors by text message. Contractors tap a personal link — no app, no account, no
password — and the first one to accept gets the job. It is a private dispatch tool, not a public marketplace.

| | |
|---|---|
| Stack | React + TypeScript + Tailwind (Vite) · Cloudflare Workers (Hono) · D1 · R2 · Queues · Cron Triggers · Twilio |
| Status | Feature-complete in **test mode** (simulated SMS). Dev environment live at https://taskbuzz-dev.jcabshear.workers.dev. **Not yet cleared to send real texts** — see [Go-live gate](SECURITY.md#go-live-gate). |
| Tests | 122 Worker integration tests (real local D1) + 12 browser tests |

## Run it locally

```bash
npm install
```
```bash
cp .dev.vars.example .dev.vars
```
```bash
npm run db:migrate:local
```
```bash
npm run dev
```

Open http://localhost:5173, create an account, then:

1. The banner asks you to confirm your email → **Open dev mailbox** and click the link.
2. **Contractors → Invite link**: open the link in another window and register as a contractor (give SMS consent).
3. **Create job** → send it.
4. **Phone simulator** (sidebar) shows the text each contractor "received". Open a link and accept.

Nothing leaves your machine: SMS uses the mock adapter and email is written to a local table.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Worker + SPA in workerd with local D1/R2/Queues and hot reload |
| `npm test` | Worker integration tests (auth, isolation, consent, dispatch, concurrency, webhooks, reminders) |
| `npm run test:e2e` | Browser tests of the full business + contractor workflow (starts the dev server if needed) |
| `npm run typecheck` | TypeScript for worker, web and tooling |
| `npm run deploy:dev` / `deploy:prod` | Build for an environment and deploy (see DEPLOYMENT.md) |

## Repository map

```
migrations/            D1 schema (SQL migrations)
src/shared/            Constants, consent text, SMS maths, SEO metadata — used by both sides
src/worker/            The Worker
  index.ts             HTTP app, security headers, queue consumer, cron entry
  lib/                 auth & sessions, validation, time zones, tokens
  services/            dispatch, assignments (atomic acceptance), outbox, SMS providers, inbound, tasks, email
  routes/              auth, org, contractors, jobs, messages, insights, admin, public (contractor), webhooks, dev
src/web/               The SPA
  ui/                  Design system components
  pages/marketing/     Public website and legal pages
  pages/app/           Authenticated application
  pages/public/        Contractor pages: job response, onboarding, self-service profile
  pages/admin/         Platform administration
test/                  Vitest (runs inside workerd against real D1)
e2e/                   Playwright
```

## Documentation

[PRODUCT](PRODUCT.md) · [ARCHITECTURE](ARCHITECTURE.md) · [DATABASE](DATABASE.md) · [SECURITY](SECURITY.md) ·
[DEPLOYMENT](DEPLOYMENT.md) · [DESIGN](DESIGN.md) · [COSTS](COSTS.md) · [ROADMAP](ROADMAP.md) · [CHANGELOG](CHANGELOG.md)
