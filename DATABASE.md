# Database

Cloudflare D1 (SQLite). Schema: [`migrations/0001_initial.sql`](migrations/0001_initial.sql), which is
commented table by table and is the source of truth, plus `0002_job_reference.sql` (adds `jobs.reference`) `0003_preferred_contractors.sql` (adds `contractors.is_preferred`) and `0004_preferred_per_category.sql` (adds `contractor_categories.is_preferred`).

## Conventions

* Ids are opaque random text with a type prefix (`job_…`, `ctr_…`). Nothing is sequential or guessable.
* `*_at` columns are INTEGER Unix epoch **milliseconds, UTC**.
* Local calendar values (`scheduled_date`, `scheduled_time`) are stored as entered, in the organization's
  time zone, next to the derived UTC instant `scheduled_at`. Changing an organization's zone does not
  silently move existing jobs.
* Every tenant-owned table has `org_id`.
* Money is integer cents; SMS cost is integer micro-dollars.

## Entities

| Brief entity | Table(s) | Notes |
|---|---|---|
| Organizations | `organizations` | `settings` JSON holds reminders, quiet hours, link lifetime |
| Users | `users`, `sessions`, `auth_tokens` | Tokens stored as SHA-256 |
| OrganizationMemberships | `memberships`, `team_invitations` | |
| Contractors + OrganizationContractors | `contractors` | **Merged on purpose**: one row per (organization, person). See ARCHITECTURE → Tenancy |
| Categories / ContractorCategories | `categories`, `contractor_categories` | plus `contractor_groups`, `contractor_group_members` |
| ContractorAvailability | columns on `contractors` | `availability`, `availability_note` |
| ContractorDocuments | `contractor_documents` | Bytes in R2 |
| Jobs | `jobs`, `job_categories` | |
| JobRecipients | `job_recipients` | The invitation; holds the link token hash and current response |
| JobAssignments | `job_assignments` | |
| JobResponses | `job_responses` | Append-only history of contractor actions |
| JobTemplates | `job_templates` | |
| Messages | `messages` | Also the durable outbox |
| SMSConsents | `sms_consents` (ledger), `sms_suppressions` (sender-level STOP) | |
| Attachments | `attachments` | Visibility: recipients / assigned / internal |
| NotificationPreferences | `notification_preferences` | Per user per organization |
| ScheduledTasks | `scheduled_tasks` | |
| ActivityLogs / AuditLogs | `activity_logs`, `audit_logs`, `error_logs` | |
| Subscriptions / UsageRecords | `subscriptions`, `usage_records` | No prices stored anywhere |
| — | `onboarding_links`, `sms_templates`, `webhook_events`, `pending_callbacks`, `rate_limits`, `dev_emails` | Supporting tables |

## Independent state dimensions

A contractor does not have one status column. `onboarding_status`, `sms_consent`, `availability`,
`is_active` and `archived_at` are separate; the single badge shown in the UI is derived (`STATUS_SQL` in
`routes/contractors.ts`). Likewise job status, each recipient's response status, each assignment's status
and each message's delivery status are four separate things.

## Rules enforced by the database

| Rule | Mechanism |
|---|---|
| A job can never hold more assignments than positions | `CHECK (filled_count <= positions_needed)` + `trg_assignment_insert` |
| Cancelling an assignment frees the slot and reopens the job atomically | `trg_assignment_cancel` |
| One live assignment per contractor per job | Partial unique index `idx_job_assignments_live` |
| One invitation (so one notification) per contractor per job | `UNIQUE (job_id, contractor_id)` on `job_recipients` |
| One live contractor per phone number per organization | Partial unique index `idx_contractors_org_phone` |
| A logical message is created once | `messages.dedupe_key UNIQUE` |
| A provider message maps to one row | `messages.provider_sid UNIQUE` |
| A scheduled action exists once | `scheduled_tasks.dedupe_key UNIQUE` |
| Active category names are unique per organization | Partial unique index |
| Enumerations | `CHECK … IN (…)` on every status/kind column |

## Migrations

* Files in `migrations/`, applied in name order, tracked by Wrangler in `d1_migrations`.
* **Add, never edit.** `0001_initial.sql` is final once any remote database has it; new changes go in
  `0002_….sql`.
* Keep migrations backward compatible with the currently deployed Worker (add columns/tables first, deploy,
  remove later), because migrations run before the new code is live.
* SQLite cannot alter CHECK constraints in place; changing an enumeration means the create-copy-rename dance
  in a new migration.

```bash
npm run db:migrate:local
```
```bash
npm run db:migrate:dev
```
```bash
npm run db:migrate:prod
```

## Backup and recovery

* D1 Time Travel keeps point-in-time recovery for 30 days on the paid plan (7 on free):
  `wrangler d1 time-travel restore taskbuzz-prod --timestamp=<ISO time> --env production`.
* Before each production migration, take a bookmark: `wrangler d1 time-travel info taskbuzz-prod --env production`.
* For off-platform copies: `wrangler d1 export taskbuzz-prod --remote --output backup.sql --env production`
  on a schedule (not yet automated — ROADMAP.md).
* R2 objects are not covered by Time Travel. Enable R2 bucket versioning or lifecycle rules for
  `taskbuzz-files-prod` before storing real documents.
* A restore drill has **not** been performed yet.
