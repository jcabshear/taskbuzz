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
| Deploy `dev`, then automate deploys | Needs a write-capable Cloudflare token (DEPLOYMENT.md) |
| Alerting (error rate, failed tasks, delivery failures, DLQ depth) | Monitoring exists; nobody is paged |
| Automated purge of deleted organizations and a retention policy | Manual today |
| Scheduled off-platform D1 export; R2 versioning; a restore drill | Backups are Time Travel only |
| Column-mapping step and row preview for CSV import | Raised in user testing; unknown columns are now reported but cannot be remapped in the UI |
| Tell contractors whose quote was not chosen | Raised in user testing; today they only see "filled" when they open the link |
| Job reference / property field | Template-based jobs get identical titles |
| "My upcoming jobs" and leave-backup-list on the contractor profile page | Raised in user testing |
| Move focus to the new heading after route changes and dialog results; fieldset semantics on remaining groups | Remaining accessibility findings |
| Plain-language rewrite of the consent sentence | Needs legal review — the current wording is deliberately conservative |
| Organization-level compliance page (sender registration status, consent report) | Raised by the owner persona |
| Saved contractor groups management screen | API and picker exist |
| Contractor self-service list of their uploaded documents | Upload works; no listing |
| Double opt-in (reply YES) as an organization option | Stronger consent evidence |
| Per-contractor time zone for quiet hours | Organization zone is used today |
| One-segment default template option | Halves messaging cost |
| Formal accessibility audit (WCAG 2.2 AA) with screen readers | Built accessibly, not audited |
| Numeric assertions for analytics queries | Currently verified by hand |
| Prerender marketing pages | SEO polish; meta tags are already server-injected |
| Passkeys / MFA for team accounts | Likely worth adopting an auth library at that point |
| Recurring jobs | Templates cover the manual version |
| Contractor ratings / private notes per job | Requested pattern in this market; keep it non-punitive |
| White-label (custom domain, remove TaskBuzz branding) | Premium feature; needs per-org sender |
| Native push or WhatsApp channel | Only if SMS cost or reach becomes a problem |
