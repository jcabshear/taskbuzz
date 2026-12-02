# Architecture

## Final stack and why

| Concern | Choice | Reasoning |
|---|---|---|
| Hosting + backend | **One Cloudflare Worker** serving the API, webhooks, queue consumer, cron and the SPA's static assets | One deploy unit, no CORS, no cold-start coupling between services |
| HTTP framework | Hono | Small, typed, built for Workers |
| Database | Cloudflare D1 (SQLite) | Relational, transactional batches, single writer (which is what makes acceptance simple) |
| Files | Cloudflare R2 | Attachments, insurance documents, logos. Private; streamed through authorised routes |
| Background work | Cloudflare Queues (SMS sends) + Cron Trigger every minute (reminders, sweeps, reconciliation) | Native, durable, cheap |
| SMS | Twilio REST API called directly with `fetch` | No SDK needed; no Make/Zapier |
| Frontend | React 19 + TypeScript + Tailwind v4, Vite, TanStack Query, React Router | Route-level code splitting: a contractor opening a link downloads only the job page |
| Auth | Server-side sessions in D1, scrypt password hashes (`node:crypto`) | See "Authentication" |
| Abuse prevention | Turnstile (signup, reset, onboarding) + D1 fixed-window rate limits | |
| Tests | Vitest inside workerd (`@cloudflare/vitest-plugin`) + Playwright | Tests hit the real SQL, triggers and constraints |

**Not used, deliberately:** Glide, Make, Zapier, Railway (nothing required it), Durable Objects (see
Acceptance), an ORM (the SQL is the design), a UI component library, a chart library, fal.ai at runtime.

### Deviations from the brief's suggested stack

* **Authentication library.** The brief asks for established libraries rather than custom auth. No custom
  cryptography is used: passwords use scrypt from the platform's `node:crypto`; tokens are
  `crypto.getRandomValues`; hashing/HMAC is WebCrypto. The session layer (random token → SHA-256 → row in
  D1, HttpOnly SameSite cookie) is the standard pattern, ~120 lines in `src/worker/lib/auth.ts`, rather than
  a framework, because the D1-compatible auth frameworks would have added a second schema and migration
  system for less code than they replace. If SSO/passkeys/MFA are wanted, adopt a library at that point.
* **Marketing site is part of the SPA**, not a separately prerendered site. The Worker injects per-page
  `<title>`, description, canonical and Open Graph tags with `HTMLRewriter`, and serves `sitemap.xml` and
  `robots.txt`. Prerendering is a reasonable later optimisation.

## Request flow

```
Browser ──► Worker (src/worker/index.ts)
             ├─ /api/auth, /api/org, /api/contractors, /api/jobs …  session + CSRF + role → D1
             ├─ /api/public/*   contractor links (token only, rate limited, no-store, noindex)
             ├─ /webhooks/twilio/*  signature-verified
             ├─ /files/logo/*   public, immutable
             └─ everything else → static assets (SPA) + security headers + SEO injection
Queue  ──► processMessage(messageId)     one SMS
Cron   ──► runCron()                     due tasks, expiry, outbox sweep, reconciliation, cleanup
```

## Tenancy and authorisation

* The organization id is **never read from the request**. `requireOrg` loads the session, checks the user's
  membership of the session's current organization, and puts the org on the context. Every query takes
  `org_id` from there.
* Child records are always joined or sub-selected through the organization (for example, attaching a
  category to a contractor is `INSERT … SELECT id FROM categories WHERE id = ? AND org_id = ?`), so ids from
  another tenant silently match nothing.
* Capabilities per role live in `src/shared/constants.ts` and are checked with `requireCap` in the Worker.
* `test/isolation.test.ts` attacks this from a second organization for reads, writes, bulk operations,
  smuggled foreign ids and file downloads.

**Contractor identity is per organization, not global.** Two organizations that both work with the same
person hold two unrelated rows. Nothing in one tenant's data can reveal the other relationship. The only
cross-tenant fact is the opt-out list (`sms_suppressions`: phone + sender), which contains no organization
data and exists because carriers enforce STOP per sender.

## Dispatch pipeline (durable outbox)

```
publishJob ─ one D1 batch ─► jobs.status = open
                             job_recipients  (UNIQUE job+contractor)
                             messages        (status = queued, dedupe_key UNIQUE)
           ─ after commit ─► Queue.sendBatch(ids)          ← may be lost; that is fine
Queue consumer / cron sweep ─► processMessage(id)
   1. claim:  UPDATE … SET status='sending' WHERE id=? AND status='queued' AND send_after<=now  RETURNING *
   2. re-check: org active · not suppressed · consent granted · contractor not archived · phone unchanged
                job still open (for notifications/backup offers) · invitation not revoked
   3. build the personal link (derived, never stored) and call the provider
   4. accepted → sent (+SID)        permanent failure → failed, never retried
      transient (429/5xx with a body) → queued again with backoff (30s, 2m, 10m), then failed
      no definitive answer → **ambiguous**
Cron ─► sweepOutbox: re-enqueue due rows; 'sending' for >3 min → ambiguous
     ─► reconcileAmbiguous: ask the provider for a message to that number with that exact body.
        Found → adopt its SID (no resend).  Not found → only now is a retry safe.
```

Properties this gives, each covered in `test/messaging.test.ts` / `test/dispatch.test.ts`:

* A double click, a retried request or a redelivered queue message cannot produce a second text.
* An opt-out, cancellation or fill that happens while a text is queued stops that text.
* A crash between "provider accepted" and "we recorded it" does not cause a duplicate.
* Delivery callbacks are idempotent, can arrive out of order (status rank only moves forward) and can even
  arrive before we stored the SID (`pending_callbacks`).
* An assignment is never undone by an SMS failure.

### Link tokens

`token = base64url(HMAC-SHA256(APP_SECRET, "job:" + recipientId + ":" + version)[0..16])` — 128 bits.
The database stores only `SHA-256(token)`. The stored SMS body contains the placeholder `{link}`; the real
link exists only in the outgoing provider request. Rotation = bump `token_version`; revocation = `revoked_at`;
expiry = `token_expires_at`. Rotating `APP_SECRET` invalidates every outstanding link.

## Acceptance (concurrency)

The question in the brief was whether D1 is enough or a Durable Object is needed. **D1 is enough.**

```sql
INSERT INTO job_assignments (…)
SELECT … FROM job_recipients r JOIN jobs j … JOIN contractors c … JOIN organizations o …
WHERE r.id = ?                                   -- this invitation
  AND j.status IN ('open','partially_filled')
  AND j.filled_count < j.positions_needed        -- a slot is free
  AND <invitation valid, not expired, not revoked, deadline not passed>
  AND <contractor active, organization active>
  AND NOT EXISTS (live assignment for this contractor on this job)
```

* It is **one statement**, so the check and the write cannot be separated by another writer.
* `trg_assignment_insert` increments `jobs.filled_count` and moves the status inside that same statement.
* `jobs` has `CHECK (filled_count <= positions_needed)`. If anything ever tried to overbook, the whole
  statement aborts.
* A partial unique index allows one live assignment per (job, contractor).
* D1 has a single primary that applies writes serially, so two simultaneous accepts are simply ordered.
* The response-status update, history row, activity entry and confirmation SMS are in the **same batch
  (transaction)**, each guarded by `WHERE EXISTS (the assignment row this call created)`. A repeated request
  creates a different id, inserts nothing, and therefore triggers none of them.

A Durable Object would add a second source of truth to keep consistent with D1 for no additional safety.
Revisit only if D1 write throughput for a single organization becomes a bottleneck.

Tests: 12 contractors racing for 1 slot, 10 for 3 slots, 5 duplicate taps, a forced direct insert against
the constraint, and the same race in two real browsers.

## Scheduling

`scheduled_tasks` rows with a UNIQUE `dedupe_key` (a reminder cannot exist twice), claimed
`pending → running` with compare-and-set (overlapping cron runs cannot both run it). Any SMS a task creates
is deduplicated on the task id, so re-running a failed task cannot double-send. Reminder keys include the
job's scheduled instant, so rescheduling cancels the old reminders and creates new ones. Quiet hours are
evaluated in the organization's IANA time zone and are DST-safe.

## Twilio sender architecture

**Decision for launch:** TaskBuzz registers as the A2P 10DLC brand with one campaign and one Messaging
Service. Every text starts with `TaskBuzz:` and names the organization, and consent is collected by TaskBuzz
"on behalf of" the organization. This is the model that can pass campaign review for a platform whose
tenants are small businesses that will not register their own brands.

**What that implies, and is implemented:** STOP is enforced by carriers per sender, so a STOP to the shared
number opts the contractor out of *every* organization using it. The app mirrors that exactly rather than
pretending otherwise.

**Built in for later:** `organizations.messaging_service_sid` / `sms_from_number` give an organization a
dedicated sender (ISV model: secondary customer profile → own brand + campaign, typically in a Twilio
subaccount). Suppression, inbound routing and consent restoration are already keyed by sender, and tested.
Do **not** assume the single campaign covers a tenant with materially different messaging; move it to a
dedicated sender.

Inbound replies on the shared number are routed to the organization that most recently texted that
number; they are attached to the contractor conversation and deliberately **not** to a job. If nobody has
texted the number, the message is kept unrouted (visible in platform admin) rather than guessed.

## Authentication

* Passwords: scrypt (N=16384, r=8, p=1), parameters stored in the hash for future upgrades.
* Sessions: 256-bit random token in an `HttpOnly; Secure; SameSite=Lax` cookie; D1 stores its SHA-256.
  30-day sliding expiry. Password reset deletes all sessions.
* CSRF: same-origin `Origin` check plus a per-session token header on every state-changing request.
* Login: constant-shape errors, per-IP and per-email rate limits, lockout after 8 failures.
* Email verification is required before an account can send any text.

## Frontend

`src/web/ui` is the design system (see DESIGN.md). Server state is TanStack Query; there is no global
client store. Job detail and the contractor page poll while a job is open. Contractor pages are separate
route chunks with no application chrome.

## Observability

Structured JSON logs (`log()`), Workers observability enabled, an `error_logs` table surfaced in platform
admin, `audit_logs` for security-relevant and administrative actions, and per-step guarding in the cron so
one failing step cannot stop the others. **Alerting is not configured** — see ROADMAP.md.
