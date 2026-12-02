# Roadmap

## Done (this build)

Phases 1–4 and most of 5–6 of the brief: foundation, contractor network, core dispatch, advanced operations
(manual selection, quotes, multiple positions, backups, calendar, reminders, messaging centre, timelines),
analytics, platform administration, branding, marketing site, usage metering, priority distribution.

## Before the first real text message (blocking)

See the checklist in [SECURITY.md → Go-live gate](SECURITY.md#go-live-gate). In short: Twilio A2P
registration, legal review, live test of the Twilio adapter and webhooks, Turnstile keys, email delivery,
R2, an independent security review, alerting.

## Before charging money (blocking on a business decision)

1. Pricing model decided (PRODUCT.md → Decisions).
2. Stripe Checkout + customer portal + webhook → `subscriptions`.
3. Enforce `subscriptions.limits` (team members, contractors, included SMS) with clear upgrade messaging.
4. Usage-based SMS charges from `usage_records`.

## Next (not blocking)

| Item | Why |
|---|---|
| Decide whether regular members may export the contractor list | Raised by the security review; today members can, view-only cannot |
| Sign-up reveals whether an email is already registered | Low severity; mitigated by rate limits and Turnstile. Fixing it means a "check your email" sign-up flow |
| Privacy Policy: retention periods, data location, deletion timeline | Needs a business decision before it can be written truthfully |
| Show "scheduled for <time>" instead of "sent" while texts wait for quiet hours | Raised in testing |
| Distinguish "turned off by staff" from "opted out" in the contractor status label | Raised in testing |
| Automate deploys from GitHub Actions | Workflow exists; add `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID` repository secrets |
| Enable R2 for dev and production | Uploads are off until then |
| Alerting (error rate, failed tasks, delivery failures, DLQ depth) | Monitoring exists; nobody is paged |
| Automated purge of deleted organizations and a retention policy | Manual today |
| Scheduled off-platform D1 export; R2 versioning; a restore drill | Backups are Time Travel only |
| Double opt-in (reply YES) as an organization option | Stronger consent evidence |
| Per-contractor time zone for quiet hours | Organization zone is used today |
| One-segment default template option | Halves messaging cost |
| Formal accessibility audit (WCAG 2.2 AA) with real screen readers | Keyboard, focus, titles and contrast findings from testing are fixed; no assistive-technology session has been run |
| Legal review of the plain-language consent wording (version 2026-12-02.v3) | Rewritten for readability after user testing; all required disclosures kept, but not yet reviewed by counsel |
| Prerender marketing pages | SEO polish; meta tags are already server-injected |
| Passkeys / MFA for team accounts | Likely worth adopting an auth library at that point |
| Recurring jobs | Templates cover the manual version |
| Contractor ratings / private notes per job | Requested pattern in this market; keep it non-punitive |
| White-label (custom domain, remove TaskBuzz branding) | Premium feature; needs per-org sender |
| Native push or WhatsApp channel | Only if SMS cost or reach becomes a problem |
