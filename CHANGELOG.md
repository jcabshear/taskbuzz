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

### Changed after a round of six simulated-user test sessions (2 Dec 2026)
- **Cancelling a job now releases its assigned contractors**, so reopening it starts with nobody assigned instead of silently reinstating people who were told it was off. Reopen asks for confirmation and explains that nobody is re-texted automatically.
- Fixed a draft-saving race in the job composer that could create duplicate drafts and send a job under an earlier title when typing quickly.
- Unsaved composer work is saved when leaving the screen; the browser warns before a refresh. Drafts are counted on the Jobs page and kept off the calendar.
- The contractor "details changed" page shows exactly what changed (old → new). The accept confirmation no longer promises an address that was never entered; the composer points out a missing address and a date in the past. Dates outside the current year show the year.
- "Send to more" no longer defaults to everyone. Completing a job that has not happened yet asks first. "Mark completed" is a primary action.
- Job detail flags an assigned contractor who has been archived or has opted out.
- CSV import recognises ZIP and insurance-expiry columns, lists columns it ignored, and distinguishes duplicates within the file. Export keeps phone numbers machine-readable.
- Onboarding links: the contractor is marked "invited" only once the link is copied, shared or emailed; phones get a native Share button; onboarding emails can be sent in bulk.
- Contractor onboarding requires at least one work type and explains the disabled "Agree" button. Company-only contractors display their company name everywhere.
- Switching organization reloads the app so no screen can show the previous organization. Accent colours too close to white are rejected.
- Analytics shows texts and estimated cost by team member; acceptance rate now counts every distribution mode.
- Accessibility: a title per screen, AA contrast for tertiary text, arrow-key support for tabs, segmented controls and menus, focus returned to the menu button on Escape, a pause control on the homepage demo, plain-language validation messages.
- The phone simulator shows the automatic reply to STOP, START and HELP.

### Second pass on the test-user findings (2 Dec 2026)
- CSV import has a column-mapping step: each column shows a sample value and can be reassigned or ignored before importing.
- Contractors who expressed interest or quoted on a "we'll choose" job get one short text when someone else is selected.
- Jobs have an optional internal reference (property name / work-order number), searchable and shown in lists. Migration `0002_job_reference.sql`.
- Contractor profile page lists their jobs (yours, please confirm, backup list, open) with their own links, and their documents on file; warns about unsaved edits; plainer wording about STOP and texts being off. Contractors can leave a backup list.
- New Settings → Texting & consent page: who can be texted, how consent was given, what protections apply, recent consent events, and a downloadable consent report (CSV). Data export now includes the team.
- Consent wording rewritten in plain language (version 2026-12-02.v2) and now names the number the texts go to. **Still needs legal review.**
- Accessibility: focus moves to the page heading after navigation; sign-up errors appear on the field with `aria-invalid`; landmarks on the contractor job page.
- A second click on an email-confirmation link says "already confirmed" instead of an error. A missing job shows a way back instead of "Try again". View-only members are no longer shown setup steps. The organization's logo appears in the sidebar.

### Third pass (2 Dec 2026)
- Dev environment deployed and verified end to end on Cloudflare, including the scheduler.
- Saved groups: "Save as a group" from a selection of contractors; rename and delete on the Categories page.
- Jobs show the accepted quote amount once a quote is chosen.
- Contractor job page moves focus to the result after accepting, declining or joining the backup list.
- Direct messages say when the 480-character limit cut off pasted text. Segmented controls no longer overflow at 320px with enlarged text spacing.
- Analytics and dashboard numbers are covered by an automated scenario test.

### After a second round of five simulated-user sessions (2 Dec 2026)
A regression pass confirmed 17 of the 18 first-round problems fixed (the 18th partly). A two-pass black-box security review found no critical or high-severity issue.
- **Consent evidence tightened.** The wording stored is now exactly the wording shown, including the number it applies to (version 2026-12-02.v3, whose scope also matches the SMS Terms). Staff-recorded consent requires the date it was given, is limited to owners and admins, is stored as that person's own statement rather than as if the contractor saw our wording, and sends the contractor a confirmation text. Turning texts back on from the profile page also sends a confirmation.
- **Templates must name the business.** A job text template without `{org}`, or with unknown or malformed placeholders, is rejected.
- **Automatic STOP / START / HELP replies are recorded** in the conversation and message log; inbound counts and the activity log are complete.
- Sign-up shows and lets you change the time zone instead of assuming it.
- Uploads are checked against their real file type; PDFs download rather than open inline. The contractor profile link no longer reveals their full email. A personal onboarding link closes once used.
- CSV import understands headers like "Vendor Name", "Cell #", "Trade(s)" and "COI Expiry", always reaches the mapping step, matches near-identical categories ("Staging" → "Home staging"), splits "A / B", and reports true spreadsheet line numbers.
- Job reference shown on the dashboard and calendar. PDFs attached to a job default to "assigned contractor only"; file names no longer truncate. Priority distribution says plainly that it widens to every category.
- Cancelled-then-reopened jobs show who had the job before; backup-list contractors are included in reminders afterwards.
- Contractor side: confirmation texts include the office number when set; a contractor not chosen on a "we'll choose" job sees wording that fits; "You gave up this job" state; pending quotes listed under "Your jobs"; personal onboarding links pre-tick the categories the business chose; consent text scales with enlarged text.
- Smaller: "I'll choose" defaults to one contractor; a single accepted-quote figure only when one contractor is needed; "Quote requested" wording; other-year dates show the year in lists; "Invalid Date" on empty insurance expiry; responsible-person default.

### Preferred contractors (2 Dec 2026)
- A star marks a contractor as preferred: toggle it in the directory or on the profile, filter and sort by it, set or clear it in bulk, import it from a "Preferred?" column and see it in the export. Migration `0003_preferred_contractors.sql`.
- New "Who hears first?" choice when sending a job: everyone at once; **preferred contractors first**, then the rest of the same selection after a wait; or the selection first, then the whole network. If someone accepts during the wait, nobody else is texted. This replaces the earlier "priority distribution" checkbox, whose only option was to widen to everyone.
- **Preferred per category.** A contractor can be starred for a single kind of work from their profile (migration `0004_preferred_per_category.sql`). "Preferred first" counts someone as preferred if they are starred overall or for a category the job is going to; the directory filter follows the category being viewed. Editing or merging categories keeps the star.
- The Add contractor form has a "Preferred contractor" option.
- Consent rules are unchanged: a preferred contractor without consent, or who opted out, is still never texted.
- Text messages no longer leave a blank line when a field such as the city is empty.

### Not included
- Real SMS sending is disabled pending registration and review (SECURITY.md).
- Subscription billing (pending pricing).
- Email delivery (logged only until a provider is bound).
- Production is not deployed (dev is).
