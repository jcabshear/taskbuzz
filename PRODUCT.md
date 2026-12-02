# Product

## What TaskBuzz is

A private contractor management, communication and job-dispatch platform for real estate professionals.
A business creates a job, TaskBuzz texts the contractors the business chooses, and a contractor accepts
from the link in the text. **It is not a public marketplace**: a contractor only ever hears from
organizations that added or invited them.

Design rule for every feature: *a business can send a job in under 60 seconds, and a contractor can
accept it without an app, an account or a password.*

## Roles

| Role | Can |
|---|---|
| Owner | Everything, including billing, ownership and deleting the organization |
| Admin | Team, organization settings, branding, templates, plus everything a member can do |
| Member | Jobs, contractors, messages, job templates |
| View only | Read everything in the organization, change nothing |
| Platform administrator | Separate `/admin` surface: organizations, usage, failed messages/tasks, errors, audit, compliance, global templates. Sees operational metadata, never message bodies, addresses or documents |
| Contractor | No account. Acts through personal links: onboarding (`/join/…`), job (`/j/…`), profile (`/p/…`) |

Roles are enforced in the Worker (`requireCap`), never only in the UI. A user can belong to several
organizations and switch between them.

## Core business rules (do not change silently)

1. **Adding a contractor is never consent.** Directory entry, CSV import and personal invites all create
   the contractor with `sms_consent = none`. Only the contractor's own explicit opt-in (unchecked-by-default
   box on the onboarding form or profile page), or a staff attestation with a written description of how
   consent was obtained, grants it.
2. **Consent belongs to a phone number.** Changing the number resets consent.
3. **STOP wins.** A number that texted STOP cannot be re-enabled by staff or by platform admins. Only the
   contractor can (START, or re-consenting themselves).
4. **Consent is re-checked at the moment of sending**, not just when a job is published.
5. **Opening a link never accepts a job.** Acceptance is an explicit, confirmed POST.
6. **No overbooking.** Enforced by the database (see ARCHITECTURE.md → Acceptance).
7. **A direct offer or a backup is never an assignment** until that contractor accepts (or staff records an
   agreement they attest was confirmed).
8. **One notification per contractor per job**, however many selected categories they match.
9. **Street address and access instructions are disclosed only to the contractor holding the assignment.**
   Internal notes are never disclosed to anyone outside the organization.
10. **No bulk free-text messaging.** One-to-one operational messages only; links are not allowed in them.
11. **Compensation is informational.** TaskBuzz does not move money.

## Distribution modes

| Mode | Behaviour |
|---|---|
| First to accept (default) | First eligible contractor to accept gets it; the job closes |
| I'll choose (manual) | Contractors express interest or send a quote; staff selects one |
| Multiple contractors | Stays open (partially filled) until N positions are filled |
| Direct offer | One named contractor accepts or declines |
| Who hears first (option) | Everyone at once; or preferred (starred) contractors first, then the rest of the same selection after N minutes; or the selection first, then the whole network |

## Status of each area

Legend: ✅ built and covered by automated tests · 🟡 built, lightly tested (manual/browser only) · ⛔ not built

| Area | Status | Notes |
|---|---|---|
| Organization signup, login, email verification, password reset, lockout, multi-org switching | ✅ | |
| Team invitations, roles, permission enforcement | ✅ | |
| Organization isolation | ✅ | Dedicated test suite of cross-tenant attempts |
| Contractor directory: search, filters, sort, bulk actions, duplicates, CSV import/export | ✅ | |
| Categories: create, rename, merge, archive; saved groups | ✅ | Groups are saved from a selection in Contractors and managed on the Categories page |
| Contractor onboarding (5 steps), consent ledger, self-service profile, document upload | ✅ | Upload needs R2 enabled |
| Job creation, templates, drafts, attachments, recipient preview, cost estimate | ✅ | |
| Dispatch: outbox, queue, mock + Twilio adapters, quiet hours, redistribution | ✅ | Twilio adapter is unit-tested against scripted outcomes, **never run against the live API** |
| Contractor job page: accept / decline / interest / quote / backup / withdraw / reconfirm | ✅ | |
| Acceptance concurrency, multiple positions, idempotency | ✅ | |
| Backups, manual selection, staff assignment, reconfirmation after edits | ✅ | |
| Job list, calendar, detail, activity timeline | ✅ | |
| Reminders, unfilled alerts, expiry, priority wave, reconciliation | ✅ | |
| Messaging center, inbound SMS, STOP/HELP/START | ✅ | |
| Dashboard, analytics with metric definitions | ✅ | Numbers asserted against a known scenario (`test/insights.test.ts`) |
| Branding (accent with contrast rule, logo) | 🟡 | Logo needs R2 |
| Platform administration | 🟡 | Access control, retry rules and masking are tested; screens checked by hand |
| Marketing website, legal pages | 🟡 | Legal pages are drafts **pending legal review** |
| Subscription billing (Stripe) | ⛔ | Schema and usage metering exist; no checkout. Blocked on pricing |
| Transactional email delivery | 🟡 | Adapter exists; Cloudflare Email Service binding not yet configured, so email is logged, not sent |
| Turnstile | 🟡 | Wired on signup, password reset and onboarding; inactive until keys are set |

## Decisions that need the business

| Decision | Why it blocks | Default in the code today |
|---|---|---|
| Pricing, plans, trial length, SMS allowances | Billing cannot be built without it | Every org is `trial / trialing` with no limits; nothing is charged |
| Twilio sender architecture (shared campaign vs per-organization) | Determines A2P registration and opt-out scope | One platform messaging service; per-org sender supported in schema and admin |
| Legal review of Privacy, Terms, SMS Terms and the consent text | Required before real texts | Drafts, visibly marked |
| Data-retention periods (messages, deleted organizations) | Purge job not written | Soft delete; nothing is purged automatically |
| Support address and business identity shown in HELP replies | Carrier requirement | `support@taskbuzz.app` |
