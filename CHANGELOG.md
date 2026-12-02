# Changelog

## 2.0.0 — unreleased (2 December 2026)

First build of TaskBuzz 2.0 on Cloudflare. Replaces the earlier no-code implementation; no data or code
was carried over.

### Added
- Multi-organization accounts with owner / admin / member / view-only roles, invitations and org switching.
- Email + password authentication with verification, reset, lockout, CSRF protection and rate limiting.
- Contractor directory: search, filters, sorting, bulk actions, duplicate detection, CSV import and export.
- Categories (create, rename, merge, archive) and saved groups.
- Contractor onboarding by shared or personal link, with an explicit SMS consent step and a consent ledger.
- Self-service contractor profile page (availability, details, text preferences, documents).
- Job composer with templates, attachments, progressive disclosure and a live "who gets it / exact text /
  estimated cost" preview.
- Distribution modes: first to accept, manual selection with quotes, multiple contractors, direct offer,
  and optional priority distribution.
- Durable SMS outbox on Cloudflare Queues with a mock adapter and a direct Twilio adapter.
- Contractor job page: accept, decline, express interest, quote, join backup list, withdraw, reconfirm.
- Concurrency-safe acceptance enforced by database triggers and constraints.
- Backup list, staff assignment, removal, redistribution, reminders, reconfirmation after material edits.
- Jobs list, calendar, detail with responses, messages and activity timeline.
- Scheduled reminders, unfilled alerts, expiry, quiet hours, reconciliation of ambiguous sends.
- Messaging centre with inbound SMS, STOP / HELP / START handling and one-to-one messages.
- Dashboard and analytics with stated metric definitions; estimated vs provider-reported SMS cost.
- Organization branding (accent colour with contrast rule, logo), SMS templates with enforced compliance text.
- Platform administration: overview, organizations, message and task investigation with safe retries,
  errors, audit log, compliance summary, global templates.
- Public marketing website and draft Privacy Policy, Terms of Service and SMS Terms.
- Development tools: phone simulator and mailbox.
- 115 Worker integration tests and 7 browser tests; CI and deploy workflows.

### Not included
- Real SMS sending is disabled pending registration and review (SECURITY.md).
- Subscription billing (pending pricing).
- Email delivery (logged only until a provider is bound).
- Nothing has been deployed.
