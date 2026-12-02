-- TaskBuzz 2.0 initial schema (Cloudflare D1 / SQLite)
-- Conventions:
--   * ids are opaque random text (never sequential).
--   * *_at columns are INTEGER unix epoch milliseconds, UTC.
--   * local calendar values (scheduled_date / scheduled_time) are stored as text in the
--     organization's time zone, alongside the derived UTC instant.
--   * every tenant-owned table carries org_id and is only ever queried with it.

PRAGMA foreign_keys = ON;

-- ───────────────────────── Identity & tenancy ─────────────────────────

CREATE TABLE organizations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'America/Denver',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','deleted')),
  accent_color TEXT NOT NULL DEFAULT '#F5B82E',
  logo_key TEXT,
  contact_email TEXT,
  contact_phone TEXT,
  email_display_name TEXT,
  -- Optional dedicated sender (ISV model). NULL = platform default messaging service.
  messaging_service_sid TEXT,
  sms_from_number TEXT,
  settings TEXT NOT NULL DEFAULT '{}',          -- JSON: reminders, quiet hours, defaults
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  email_verified_at INTEGER,
  is_platform_admin INTEGER NOT NULL DEFAULT 0,
  failed_logins INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER,
  last_login_at INTEGER,
  deleted_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,                           -- SHA-256 of the session token (token itself is never stored)
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  current_org_id TEXT REFERENCES organizations(id) ON DELETE SET NULL,
  csrf_token TEXT NOT NULL,
  ip TEXT,
  user_agent TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX idx_sessions_user ON sessions(user_id);

CREATE TABLE auth_tokens (
  id TEXT PRIMARY KEY,                           -- SHA-256 of the emailed token
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('verify_email','reset_password')),
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_auth_tokens_user ON auth_tokens(user_id, kind);

CREATE TABLE memberships (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner','admin','member','viewer')),
  created_at INTEGER NOT NULL,
  UNIQUE (org_id, user_id)
);
CREATE INDEX idx_memberships_user ON memberships(user_id);

CREATE TABLE team_invitations (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  email TEXT NOT NULL COLLATE NOCASE,
  role TEXT NOT NULL CHECK (role IN ('admin','member','viewer')),
  token_hash TEXT NOT NULL UNIQUE,
  invited_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  expires_at INTEGER NOT NULL,
  accepted_at INTEGER,
  revoked_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_team_invitations_org ON team_invitations(org_id);

CREATE TABLE notification_preferences (
  org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  prefs TEXT NOT NULL DEFAULT '{}',              -- JSON: { job_accepted_email, job_unfilled_email, inbound_message_email }
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (org_id, user_id)
);

-- ───────────────────────── Contractor network ─────────────────────────
-- Contractors are stored PER ORGANIZATION (no shared identity row), so one organization can never
-- learn that another organization works with the same person. Cross-organization opt-out is enforced
-- through sms_suppressions, keyed by phone + sender, which holds no organization data.

CREATE TABLE contractors (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  first_name TEXT NOT NULL DEFAULT '',
  last_name TEXT NOT NULL DEFAULT '',
  company TEXT NOT NULL DEFAULT '',
  phone TEXT,                                    -- E.164
  email TEXT,
  specialties TEXT NOT NULL DEFAULT '',
  service_areas TEXT NOT NULL DEFAULT '',        -- comma separated, normalised lower-case copy used for filtering
  availability TEXT NOT NULL DEFAULT 'available' CHECK (availability IN ('available','unavailable')),
  availability_note TEXT NOT NULL DEFAULT '',
  preferred_contact TEXT NOT NULL DEFAULT 'sms' CHECK (preferred_contact IN ('sms','email','phone')),
  notes TEXT NOT NULL DEFAULT '',                -- internal, never shown to the contractor
  insurance_status TEXT NOT NULL DEFAULT 'unknown' CHECK (insurance_status IN ('unknown','insured','not_insured','expired')),
  insurance_expires_on TEXT,                     -- YYYY-MM-DD
  license_info TEXT NOT NULL DEFAULT '',
  -- independent state dimensions (not one mutually exclusive status):
  onboarding_status TEXT NOT NULL DEFAULT 'not_invited' CHECK (onboarding_status IN ('not_invited','invited','completed')),
  sms_consent TEXT NOT NULL DEFAULT 'none' CHECK (sms_consent IN ('none','granted','revoked')),
  is_active INTEGER NOT NULL DEFAULT 1,
  archived_at INTEGER,
  profile_token_hash TEXT UNIQUE,                -- long-lived self-service profile link
  invited_at INTEGER,
  last_active_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX idx_contractors_org_phone ON contractors(org_id, phone) WHERE phone IS NOT NULL AND archived_at IS NULL;
CREATE INDEX idx_contractors_org ON contractors(org_id, archived_at, last_name, first_name);
CREATE INDEX idx_contractors_phone ON contractors(phone);

CREATE TABLE categories (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name TEXT NOT NULL COLLATE NOCASE,
  archived_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX idx_categories_org_name ON categories(org_id, name) WHERE archived_at IS NULL;

CREATE TABLE contractor_categories (
  contractor_id TEXT NOT NULL REFERENCES contractors(id) ON DELETE CASCADE,
  category_id TEXT NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  PRIMARY KEY (contractor_id, category_id)
);
CREATE INDEX idx_contractor_categories_cat ON contractor_categories(category_id);

CREATE TABLE contractor_groups (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE contractor_group_members (
  group_id TEXT NOT NULL REFERENCES contractor_groups(id) ON DELETE CASCADE,
  contractor_id TEXT NOT NULL REFERENCES contractors(id) ON DELETE CASCADE,
  PRIMARY KEY (group_id, contractor_id)
);

CREATE TABLE contractor_documents (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  contractor_id TEXT NOT NULL REFERENCES contractors(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('insurance','license','other')),
  r2_key TEXT NOT NULL,
  filename TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size INTEGER NOT NULL,
  expires_on TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_contractor_documents ON contractor_documents(org_id, contractor_id);

-- Shareable / personal onboarding links.
CREATE TABLE onboarding_links (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('shared','personal')),
  contractor_id TEXT REFERENCES contractors(id) ON DELETE CASCADE,
  label TEXT NOT NULL DEFAULT '',
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  expires_at INTEGER,
  revoked_at INTEGER,
  use_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_onboarding_links_org ON onboarding_links(org_id);

-- Append-only consent ledger. contractors.sms_consent is the denormalised current value.
CREATE TABLE sms_consents (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  contractor_id TEXT NOT NULL REFERENCES contractors(id) ON DELETE CASCADE,
  phone TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('granted','revoked')),
  source TEXT NOT NULL CHECK (source IN ('onboarding_form','profile_page','sms_stop','sms_start','staff_attested','staff_revoked','phone_changed')),
  language_version TEXT,
  consent_text TEXT,
  ip TEXT,
  user_agent TEXT,
  recorded_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_sms_consents_contractor ON sms_consents(contractor_id, created_at);

-- Sender-level opt-outs (STOP). Enforced for every organization that sends from that sender.
CREATE TABLE sms_suppressions (
  phone TEXT NOT NULL,
  sender_key TEXT NOT NULL,                      -- messaging service sid / number, or 'default'
  reason TEXT NOT NULL DEFAULT 'stop',
  created_at INTEGER NOT NULL,
  PRIMARY KEY (phone, sender_key)
);

-- ───────────────────────── Jobs ─────────────────────────

CREATE TABLE job_templates (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  data TEXT NOT NULL DEFAULT '{}',               -- JSON job defaults (validated on read)
  use_count INTEGER NOT NULL DEFAULT 0,
  last_used_at INTEGER,
  archived_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_job_templates_org ON job_templates(org_id);

CREATE TABLE jobs (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  address_line TEXT NOT NULL DEFAULT '',         -- street address: disclosed to assigned contractors only
  city TEXT NOT NULL DEFAULT '',
  region TEXT NOT NULL DEFAULT '',
  postal_code TEXT NOT NULL DEFAULT '',
  access_instructions TEXT NOT NULL DEFAULT '',  -- lockbox codes etc: assigned contractors only
  special_instructions TEXT NOT NULL DEFAULT '',
  required_specialties TEXT NOT NULL DEFAULT '',
  internal_notes TEXT NOT NULL DEFAULT '',       -- never leaves the organization
  schedule_type TEXT NOT NULL DEFAULT 'specific' CHECK (schedule_type IN ('specific','flexible','range','asap','coordinate')),
  scheduled_date TEXT,
  scheduled_time TEXT,
  scheduled_end_date TEXT,
  scheduled_at INTEGER,                          -- UTC instant derived from date/time in org tz
  duration_minutes INTEGER,
  comp_type TEXT NOT NULL DEFAULT 'discuss' CHECK (comp_type IN ('fixed','hourly','quote','discuss')),
  comp_amount_cents INTEGER,
  urgency TEXT NOT NULL DEFAULT 'normal' CHECK (urgency IN ('normal','urgent')),
  mode TEXT NOT NULL DEFAULT 'first_to_accept' CHECK (mode IN ('first_to_accept','manual','multiple','direct')),
  positions_needed INTEGER NOT NULL DEFAULT 1 CHECK (positions_needed >= 1),
  filled_count INTEGER NOT NULL DEFAULT 0,
  allow_backups INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','open','partially_filled','assigned','in_progress','completed','canceled','expired')),
  response_deadline_at INTEGER,
  assigned_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  template_id TEXT REFERENCES job_templates(id) ON DELETE SET NULL,
  recipient_spec TEXT NOT NULL DEFAULT '{}',     -- JSON: how recipients were / will be selected
  priority_spec TEXT,                            -- JSON: second-wave distribution (priority mode)
  details_version INTEGER NOT NULL DEFAULT 1,    -- bumped when contractor-visible details change
  published_at INTEGER,
  first_response_at INTEGER,
  filled_at INTEGER,
  started_at INTEGER,
  completed_at INTEGER,
  canceled_at INTEGER,
  cancel_reason TEXT,
  archived_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  -- Overbooking is impossible at the storage layer, whatever the application does:
  CHECK (filled_count >= 0 AND filled_count <= positions_needed)
);
CREATE INDEX idx_jobs_org_status ON jobs(org_id, status, scheduled_at);
CREATE INDEX idx_jobs_org_created ON jobs(org_id, created_at);
CREATE INDEX idx_jobs_deadline ON jobs(status, response_deadline_at);

CREATE TABLE job_categories (
  job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  category_id TEXT NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  PRIMARY KEY (job_id, category_id)
);

-- One row per (job, contractor): the invitation. UNIQUE prevents duplicate notifications for
-- contractors that match several selected categories.
CREATE TABLE job_recipients (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  contractor_id TEXT NOT NULL REFERENCES contractors(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,               -- SHA-256 of the link token; raw token only exists in the SMS
  token_expires_at INTEGER NOT NULL,
  token_version INTEGER NOT NULL DEFAULT 1,       -- bump to rotate (invalidates the old link)
  revoked_at INTEGER,
  wave INTEGER NOT NULL DEFAULT 1,
  response_status TEXT NOT NULL DEFAULT 'pending' CHECK (response_status IN ('pending','accepted','declined','interested','quote_submitted','backup','withdrawn')),
  responded_at INTEGER,
  first_viewed_at INTEGER,
  quote_amount_cents INTEGER,
  quote_note TEXT,
  created_at INTEGER NOT NULL,
  UNIQUE (job_id, contractor_id)
);
CREATE INDEX idx_job_recipients_job ON job_recipients(job_id, response_status);
CREATE INDEX idx_job_recipients_contractor ON job_recipients(contractor_id);

CREATE TABLE job_assignments (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  contractor_id TEXT NOT NULL REFERENCES contractors(id) ON DELETE CASCADE,
  recipient_id TEXT REFERENCES job_recipients(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed','needs_reconfirmation','completed','canceled')),
  source TEXT NOT NULL CHECK (source IN ('contractor_accept','staff_selected','staff_recorded')),
  confirmed_version INTEGER NOT NULL DEFAULT 1,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  canceled_at INTEGER,
  cancel_reason TEXT,
  canceled_by TEXT                                -- 'contractor' | 'staff'
);
-- A contractor holds at most one live assignment per job.
CREATE UNIQUE INDEX idx_job_assignments_live ON job_assignments(job_id, contractor_id) WHERE status <> 'canceled';
CREATE INDEX idx_job_assignments_job ON job_assignments(job_id);
CREATE INDEX idx_job_assignments_contractor ON job_assignments(contractor_id);

-- Slot accounting lives in triggers so that "insert assignment" is ONE atomic statement:
-- if the job is full, the jobs CHECK constraint fails and the INSERT is rolled back with it.
CREATE TRIGGER trg_assignment_insert AFTER INSERT ON job_assignments
WHEN NEW.status <> 'canceled'
BEGIN
  UPDATE jobs SET
    filled_count = filled_count + 1,
    status = CASE WHEN status IN ('open','partially_filled')
                  THEN CASE WHEN filled_count + 1 >= positions_needed THEN 'assigned' ELSE 'partially_filled' END
                  ELSE status END,
    filled_at = CASE WHEN filled_count + 1 >= positions_needed THEN NEW.created_at ELSE filled_at END,
    updated_at = NEW.created_at
  WHERE id = NEW.job_id;
END;

CREATE TRIGGER trg_assignment_cancel AFTER UPDATE OF status ON job_assignments
WHEN OLD.status <> 'canceled' AND NEW.status = 'canceled'
BEGIN
  UPDATE jobs SET
    filled_count = filled_count - 1,
    status = CASE WHEN status IN ('assigned','partially_filled','in_progress')
                  THEN CASE WHEN filled_count - 1 <= 0 THEN 'open' ELSE 'partially_filled' END
                  ELSE status END,
    filled_at = NULL,
    updated_at = COALESCE(NEW.canceled_at, updated_at)
  WHERE id = NEW.job_id;
END;

-- History of every contractor action (current state lives on job_recipients).
CREATE TABLE job_responses (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  recipient_id TEXT NOT NULL REFERENCES job_recipients(id) ON DELETE CASCADE,
  contractor_id TEXT NOT NULL REFERENCES contractors(id) ON DELETE CASCADE,
  action TEXT NOT NULL,
  data TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_job_responses_job ON job_responses(job_id, created_at);

CREATE TABLE attachments (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  r2_key TEXT NOT NULL,
  filename TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size INTEGER NOT NULL,
  visibility TEXT NOT NULL DEFAULT 'recipients' CHECK (visibility IN ('recipients','assigned','internal')),
  uploaded_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_attachments_job ON attachments(job_id);

-- ───────────────────────── Messaging (durable outbox + history) ─────────────────────────

CREATE TABLE messages (
  id TEXT PRIMARY KEY,
  org_id TEXT REFERENCES organizations(id) ON DELETE CASCADE,   -- NULL only for unroutable inbound
  contractor_id TEXT REFERENCES contractors(id) ON DELETE SET NULL,
  job_id TEXT REFERENCES jobs(id) ON DELETE SET NULL,
  recipient_id TEXT REFERENCES job_recipients(id) ON DELETE SET NULL,
  direction TEXT NOT NULL CHECK (direction IN ('outbound','inbound')),
  kind TEXT NOT NULL CHECK (kind IN ('job_notification','assignment_confirmation','job_filled','job_canceled','job_updated','reminder','backup_offer','direct','inbound','opt_out','opt_in','help','onboarding_reminder')),
  body TEXT NOT NULL,
  to_phone TEXT NOT NULL,
  from_phone TEXT,
  sender_key TEXT NOT NULL DEFAULT 'default',
  -- queued → sending → sent → delivered | undelivered | failed ; skipped/canceled never left the building;
  -- 'ambiguous' = the provider call ended without a definitive answer and must be reconciled, not retried.
  status TEXT NOT NULL CHECK (status IN ('queued','sending','ambiguous','sent','delivered','undelivered','failed','skipped','canceled','received')),
  status_detail TEXT,
  provider TEXT,
  provider_sid TEXT UNIQUE,
  error_code TEXT,
  segments INTEGER NOT NULL DEFAULT 1,
  est_cost_micros INTEGER NOT NULL DEFAULT 0,    -- estimate at queue time (USD millionths)
  actual_cost_micros INTEGER,                    -- provider-reported price when available
  dedupe_key TEXT UNIQUE,                        -- idempotency for the logical message
  attempts INTEGER NOT NULL DEFAULT 0,
  send_after INTEGER NOT NULL DEFAULT 0,
  enqueued_at INTEGER,
  sending_started_at INTEGER,
  sent_at INTEGER,
  delivered_at INTEGER,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_messages_org_created ON messages(org_id, created_at);
CREATE INDEX idx_messages_contractor ON messages(contractor_id, created_at);
CREATE INDEX idx_messages_job ON messages(job_id, created_at);
CREATE INDEX idx_messages_outbox ON messages(status, send_after);

-- Processed provider webhooks, for idempotency.
CREATE TABLE webhook_events (
  id TEXT PRIMARY KEY,                           -- e.g. twilio:status:<sid>:<status> / twilio:inbound:<sid>
  received_at INTEGER NOT NULL
);

CREATE TABLE sms_templates (
  id TEXT PRIMARY KEY,
  org_id TEXT REFERENCES organizations(id) ON DELETE CASCADE,   -- NULL = platform default
  kind TEXT NOT NULL,
  body TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX idx_sms_templates ON sms_templates(COALESCE(org_id, ''), kind);

-- ───────────────────────── Automation ─────────────────────────

CREATE TABLE scheduled_tasks (
  id TEXT PRIMARY KEY,
  org_id TEXT REFERENCES organizations(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  job_id TEXT REFERENCES jobs(id) ON DELETE CASCADE,
  contractor_id TEXT REFERENCES contractors(id) ON DELETE CASCADE,
  run_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','running','done','canceled','failed')),
  dedupe_key TEXT NOT NULL UNIQUE,               -- a reminder can exist (and therefore fire) only once
  payload TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  started_at INTEGER,
  finished_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_scheduled_tasks_due ON scheduled_tasks(status, run_at);
CREATE INDEX idx_scheduled_tasks_job ON scheduled_tasks(job_id);

-- ───────────────────────── Logs ─────────────────────────

CREATE TABLE activity_logs (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  job_id TEXT REFERENCES jobs(id) ON DELETE CASCADE,
  contractor_id TEXT REFERENCES contractors(id) ON DELETE SET NULL,
  actor_type TEXT NOT NULL CHECK (actor_type IN ('user','contractor','system')),
  actor_id TEXT,
  action TEXT NOT NULL,
  summary TEXT NOT NULL,
  data TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_activity_org ON activity_logs(org_id, created_at);
CREATE INDEX idx_activity_job ON activity_logs(job_id, created_at);
CREATE INDEX idx_activity_contractor ON activity_logs(contractor_id, created_at);

CREATE TABLE audit_logs (
  id TEXT PRIMARY KEY,
  org_id TEXT,
  user_id TEXT,
  action TEXT NOT NULL,
  target TEXT,
  ip TEXT,
  data TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_audit_org ON audit_logs(org_id, created_at);
CREATE INDEX idx_audit_created ON audit_logs(created_at);

CREATE TABLE error_logs (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  message TEXT NOT NULL,
  context TEXT,
  org_id TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_error_logs_created ON error_logs(created_at);

CREATE TABLE rate_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

-- Development-only outbox for emails when EMAIL_PROVIDER=log (never used in production).
CREATE TABLE dev_emails (
  id TEXT PRIMARY KEY,
  to_email TEXT NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

-- ───────────────────────── Billing (structure only; no prices are hard-coded) ─────────────────────────

CREATE TABLE subscriptions (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL UNIQUE REFERENCES organizations(id) ON DELETE CASCADE,
  plan TEXT NOT NULL DEFAULT 'trial',
  status TEXT NOT NULL DEFAULT 'trialing' CHECK (status IN ('trialing','active','past_due','canceled','paused')),
  billing_interval TEXT CHECK (billing_interval IN ('month','year')),
  trial_ends_at INTEGER,
  current_period_end INTEGER,
  limits TEXT NOT NULL DEFAULT '{}',             -- JSON: { team_members, contractors, sms_included } — NULL/absent = unlimited
  stripe_customer_id TEXT,
  stripe_subscription_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE usage_records (
  org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  period TEXT NOT NULL,                          -- YYYY-MM (UTC)
  metric TEXT NOT NULL,                          -- sms_segments_out, sms_in, sms_est_cost_micros, jobs_published
  quantity INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (org_id, period, metric)
);

-- Delivery callbacks that arrived before the provider SID was stored (the provider can be faster than our write).
CREATE TABLE pending_callbacks (
  sid TEXT NOT NULL,
  status TEXT NOT NULL,
  error_code TEXT,
  received_at INTEGER NOT NULL,
  PRIMARY KEY (sid, status)
);
