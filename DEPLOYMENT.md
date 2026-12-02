# Deployment

Two deployed environments, fully separate (own D1, R2, Queue, secrets):

| | dev | production |
|---|---|---|
| Worker | `taskbuzz-dev` | `taskbuzz` |
| URL | https://taskbuzz-dev.jcabshear.workers.dev | https://taskbuzz.app |
| SMS | mock (never real) | mock until the [go-live gate](SECURITY.md#go-live-gate) is passed |

## Current state of the Cloudflare account (2 Dec 2026)

**`dev` is deployed and verified** at https://taskbuzz-dev.jcabshear.workers.dev (test mode, not indexed).
Checked against the live site: health, security headers, sign-up and email confirmation, both migrations,
link signing (`APP_SECRET`), queue delivery, simultaneous-safe acceptance, contractor-page privacy headers,
and the every-minute scheduler (a job past its deadline expired on its own).

* D1 `taskbuzz-dev` (`7d8e6bf1-4d91-429a-89c0-ebba86556e69`), queues `taskbuzz-sms-dev` and `taskbuzz-sms-dev-dlq`.
* The dev database contains two smoke-test organizations ("Deploy Check Realty", "Cron Check Realty"). Safe to delete.
* **R2 is not enabled**, so uploads return "File storage is not enabled". See §2 to turn it on.
* **`taskbuzz.app` is not a zone in this account** and no production resources exist.
* The session that built the app has a read-only Workers token, so deploys are run from an environment with a
  write-capable token: after pulling new commits, `npm run db:migrate:dev` then `npm run deploy:dev`.

## 1. API token

Create a token (My Profile → API Tokens → Custom) with, for the account:
Workers Scripts: Edit · D1: Edit · Workers R2 Storage: Edit · Queues: Edit · Account Settings: Read;
and for the `taskbuzz.app` zone: Workers Routes: Edit. Then:

```bash
export CLOUDFLARE_API_TOKEN=<token>
```
```bash
export CLOUDFLARE_ACCOUNT_ID=a696e4b3ca89cd678f7e5027c59b5fce
```

## 2. Deploy or update the dev environment

```bash
npm ci
```
```bash
npm run db:migrate:dev
```
```bash
npm run deploy:dev
```
```bash
openssl rand -base64 32 | npx wrangler secret put APP_SECRET --env dev
```

Then open https://taskbuzz-dev.jcabshear.workers.dev/api/health.

To enable file uploads in dev: enable R2 in the dashboard, then

```bash
npx wrangler r2 bucket create taskbuzz-files-dev
```
uncomment the `r2_buckets` line under `env.dev` in `wrangler.jsonc`, and run `npm run deploy:dev` again.

Optional: make yourself a platform administrator (then sign up with that email):

```bash
echo "you@example.com" | npx wrangler secret put PLATFORM_ADMIN_EMAILS --env dev
```

## 3. Production (first time)

1. Add `taskbuzz.app` to the Cloudflare account.
2. Create resources and put the D1 id into `wrangler.jsonc` (`REPLACE_WITH_PROD_D1_ID`):

```bash
npx wrangler d1 create taskbuzz-prod
```
```bash
npx wrangler r2 bucket create taskbuzz-files-prod
```
```bash
npx wrangler queues create taskbuzz-sms-prod
```
```bash
npx wrangler queues create taskbuzz-sms-prod-dlq
```

3. Secrets (each prompts for the value):

```bash
npx wrangler secret put APP_SECRET --env production
```
```bash
npx wrangler secret put TURNSTILE_SECRET_KEY --env production
```
```bash
npx wrangler secret put TURNSTILE_SITE_KEY --env production
```
```bash
npx wrangler secret put PLATFORM_ADMIN_EMAILS --env production
```

4. Migrate and deploy:

```bash
npm run db:migrate:prod
```
```bash
npm run deploy:prod
```

5. Smoke test: `/api/health`, sign up, confirm the security headers on `/` and on a `/j/…` URL.

Production deploys with `SMS_PROVIDER=mock`. That is intentional.

## 4. Turning on real SMS (only after SECURITY.md → Go-live gate)

```bash
npx wrangler secret put TWILIO_ACCOUNT_SID --env production
```
```bash
npx wrangler secret put TWILIO_AUTH_TOKEN --env production
```
```bash
npx wrangler secret put TWILIO_MESSAGING_SERVICE_SID --env production
```

In the Twilio console, on the Messaging Service: inbound webhook
`https://taskbuzz.app/webhooks/twilio/inbound` (POST); enable Advanced Opt-Out (or set
`TWILIO_HANDLES_OPT_OUT=false`). The status callback URL is sent with every message automatically.
Then change `SMS_PROVIDER` to `"twilio"` under `env.production.vars` in `wrangler.jsonc` and deploy.
Send one job to your own phone before inviting anyone.

Rollback: set `SMS_PROVIDER` back to `mock` and deploy. Queued messages are then recorded as simulated
sends, so cancel them first if that matters (platform admin → Messages → in flight).

## 5. Transactional email

Email (verification, password reset, invitations, staff alerts) is currently **logged, not sent**.
To deliver it with Cloudflare Email Service: onboard `taskbuzz.app` for sending, add a `send_email` binding
named `EMAIL` to the environment in `wrangler.jsonc`, set `EMAIL_PROVIDER` to `"cloudflare"` and `EMAIL_FROM`
to a verified address. The adapter is `src/worker/services/email.ts`; the binding call has not been tested
against the live service, so verify with a signup before relying on it.

## 6. Continuous deployment

`.github/workflows/ci.yml` runs typecheck, Worker tests, build and browser tests on every push and PR.
`.github/workflows/deploy.yml` deploys `dev` after CI passes on `main`, and `production` only by manual
dispatch. Add repository secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`, and protect the
`production` GitHub environment with required reviewers.

## Routine releases

Migrations run before the Worker is replaced, so they must be backward compatible (DATABASE.md).
Roll back code with `npx wrangler rollback --env <env>`; roll back data with D1 Time Travel.

## Monitoring

* Workers Logs (observability is enabled): structured JSON, filter on `"level":"error"`.
* Platform admin (`/admin`): errors, failed tasks, in-flight and failed messages, unrouted inbound.
* Dead-letter queues: `taskbuzz-sms-*-dlq`. Should stay empty — the consumer always acks and the cron sweep
  is the retry path.
* `GET /api/health` for uptime checks.
