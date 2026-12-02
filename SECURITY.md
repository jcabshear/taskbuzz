# Security, privacy and messaging compliance

## Go-live gate

**TaskBuzz must not send real text messages until every item here is done.** Production ships with
`SMS_PROVIDER=mock` for this reason; switching it to `twilio` is the last step, not the first.

- [ ] Twilio A2P 10DLC brand and campaign approved for the Messaging Service that will be used
      (use case: account notifications / mixed, with the onboarding page as the opt-in evidence)
- [ ] Sender architecture decision confirmed (ARCHITECTURE.md → Twilio sender architecture)
- [ ] Privacy Policy, Terms of Service, SMS Terms and the consent text (`src/shared/constants.ts`,
      `CONSENT_VERSION`) reviewed by counsel — they are first drafts
- [ ] Current Twilio/CTIA requirements re-checked against the consent text, opt-in confirmation, HELP reply
      and STOP handling (the brief's sample language was a starting point, not verified wording)
- [ ] Twilio Advanced Opt-Out enabled on the Messaging Service, **or** `TWILIO_HANDLES_OPT_OUT=false` set so
      the Worker answers STOP/HELP/START itself
- [ ] Webhooks pointed at `https://taskbuzz.app/webhooks/twilio/inbound` and `/status`, and a real signed
      request verified end to end
- [ ] The Twilio adapter exercised against the live API with a test number: it has only ever run against
      scripted responses
- [ ] Turnstile keys set (signup is refused in production without them)
- [ ] `APP_SECRET` set to 32+ random bytes, unique per environment
- [ ] Transactional email configured (verification and password-reset emails are otherwise not delivered)
- [ ] R2 enabled and the files bucket created
- [ ] Independent security review / penetration test
- [ ] Alerting on `error_logs`, failed tasks and delivery-failure rate

## Controls in place

| Area | Control | Where |
|---|---|---|
| Passwords | scrypt, per-user salt, min 10 chars, never logged | `lib/auth.ts` |
| Sessions | Random 256-bit token, only its hash stored, HttpOnly + Secure + SameSite=Lax, server-side revocation | `lib/auth.ts` |
| CSRF | Origin check + per-session token on all non-GET | `checkCsrf` |
| Enumeration | Identical login errors; identical forgot-password response; timing equalised | `routes/auth.ts` |
| Brute force | Per-IP and per-email rate limits; lockout after 8 failures | `routes/auth.ts` |
| Authorisation | Role capabilities checked server-side on every write | `requireCap` |
| Tenant isolation | Org id from session only; all queries scoped; cross-tenant ids match nothing | `requireOrg`, `test/isolation.test.ts` |
| Input | zod validation on every body; parameterised SQL only; LIKE patterns escaped | `lib/validate.ts` |
| Contractor links | 128-bit derived tokens, hash-only storage, expiry, revocation, rotation; GET is read-only | `lib/util.ts`, `services/assignments.ts` |
| Contractor pages | `Cache-Control: no-store`, `Referrer-Policy: no-referrer`, `noindex`; no third-party scripts, analytics or fonts | `index.ts` |
| Least disclosure | Street address + access instructions only to the assigned contractor; internal notes never; phone numbers never on public pages | `routes/public.ts` |
| Webhooks | `X-Twilio-Signature` verified (HMAC-SHA1, constant-time) before the body is used; idempotent | `routes/webhooks.ts` |
| Files | Private R2; every download authorised; type and size allow-lists; served `nosniff` with a sandboxing CSP | `routes/jobs.ts`, `routes/public.ts` |
| Browser hardening | CSP (self only, Turnstile allowed), HSTS, `X-Frame-Options: DENY`, Permissions-Policy | `index.ts` |
| Secrets | Only in Worker secrets / `.dev.vars` (git-ignored). Nothing secret is sent to the client | `env.ts` |
| CSV | Formula-injection neutralised on export | `lib/validate.ts` |
| Platform admin | Separate guard, returns 404 to non-admins, every request audited, no message bodies, masked numbers | `routes/admin.ts` |
| Audit | Logins, failures, team changes, consent changes by staff, exports, document downloads, admin actions | `audit_logs` |
| Dev tools | `/api/dev/*` returns 404 in production | `routes/dev.ts` |

## SMS compliance as built

| Requirement | Implementation |
|---|---|
| Explicit opt-in | Unchecked checkbox beside the full consent text; submitting without it registers the contractor with no consent |
| Consent record | `sms_consents`: status, source, timestamp, language version, exact text shown, IP, user agent, phone |
| Consent source tracking | `onboarding_form`, `profile_page`, `staff_attested` (requires written attestation), `sms_start`, `sms_stop`, `staff_revoked`, `phone_changed` |
| Opt-in confirmation | Sent once on consent: program, frequency, rates, HELP, STOP |
| Sender + organization identification | Every outbound text is forced to start with `TaskBuzz:`; job texts name the organization |
| STOP | Keyword or Twilio `OptOutType`; suppresses the number for that sender across all organizations; ledger + activity entries; cannot be overridden by staff or admins |
| START | Removes the suppression and restores consent only where STOP was what removed it |
| HELP | Logged; answered by Twilio or by the Worker depending on configuration |
| Enforcement | At recipient selection, again at send time, and on admin retries |
| Carrier "unsubscribed" errors (21610) | Treated as an opt-out |
| Templates | Organizations can edit wording; `TaskBuzz:` and `Reply STOP to opt out.` are re-added automatically; `{link}` required; foreign links rejected |
| Links | Always on the TaskBuzz domain; no public shorteners |
| No unsolicited texts | Invitations are a link the business shares, or an email — never an SMS |
| Not a bulk tool | No broadcast endpoint; one-to-one messages are rate limited and cannot contain links |
| Quiet hours | Configurable per organization, in its time zone; urgent jobs and user-initiated direct messages bypass |

**Known limits:** quiet hours use the organization's time zone, not each contractor's. Double opt-in
(reply YES) is not implemented. Staff attestation relies on the staff member's honesty; it is logged and
auditable.

## Privacy and data handling

* Data stored: team member names/emails; contractor names, phone, email, categories, service areas,
  insurance/licence details and uploaded documents; job details including property addresses; message
  history; consent records with IP and user agent.
* **Data export:** Settings → Organization → Export (JSON of the organization's data). Owner/admin only, audited.
* **Organization deletion:** owner-only, name confirmation. It is a *soft* delete: access stops immediately
  and pending sends are cancelled. **Permanent purge is a manual procedure today** (below).
* **Account deletion:** self-service; refuses while the user is the sole owner of an organization; the user
  row is anonymised.
* **Contractor requests** (access/deletion) go through the organization that holds the record; archive hides
  a contractor, deletion is a database operation today.

### Purging a deleted organization (manual, until automated)

```bash
wrangler d1 execute taskbuzz-prod --remote --env production --command "DELETE FROM organizations WHERE id = '<org id>' AND status = 'deleted'"
```
Foreign keys cascade to every tenant table. Then delete the R2 prefix `orgs/<org id>/` and the logo object.
Keep `sms_suppressions` — opt-outs must outlive the organization.

## Reporting a vulnerability

Email security@taskbuzz.app (mailbox to be created before launch).
