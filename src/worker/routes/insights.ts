import { Hono } from 'hono';
import type { AppEnv } from '../env';
import { requireOrg } from '../lib/auth';
import { localDate, zonedToUtc } from '../lib/util';
import { LINK_PLACEHOLDER } from '../services/outbox';

export const insights = new Hono<AppEnv>();
insights.use('*', requireOrg);

insights.get('/dashboard', async (c) => {
  const o = c.get('org');
  const t = Date.now();
  const since30 = t - 30 * 86400_000;
  const attention = `(
      (j.status IN ('open','partially_filled') AND EXISTS (SELECT 1 FROM job_assignments a WHERE a.job_id = j.id AND a.status = 'canceled' AND a.canceled_by = 'contractor'))
      OR (j.status IN ('open','partially_filled') AND j.published_at < ${t - 3600_000})
      OR EXISTS (SELECT 1 FROM job_assignments a WHERE a.job_id = j.id AND a.status = 'needs_reconfirmation')
      OR (j.status IN ('assigned','in_progress') AND j.schedule_type = 'specific' AND j.scheduled_at < ${t - 6 * 3600_000})
      OR (j.status = 'expired' AND j.updated_at > ${t - 7 * 86400_000}))`;
  const jobCols = `j.id, j.title, j.reference, j.status, j.city, j.schedule_type, j.scheduled_date, j.scheduled_time, j.scheduled_end_date, j.scheduled_at, j.positions_needed, j.filled_count, j.published_at, j.updated_at,
    (SELECT COUNT(*) FROM job_recipients r WHERE r.job_id = j.id AND r.wave > 0) AS recipient_count,
    (SELECT COUNT(*) FROM job_recipients r WHERE r.job_id = j.id AND r.response_status <> 'pending') AS response_count,
    (SELECT group_concat(COALESCE(NULLIF(trim(c.first_name || ' ' || c.last_name), ''), c.company), ', ') FROM job_assignments a JOIN contractors c ON c.id = a.contractor_id WHERE a.job_id = j.id AND a.status <> 'canceled') AS assigned_names`;
  const [m, upcoming, needs, accepted, activity, comms, templates] = await Promise.all([
    c.env.DB.prepare(
      `SELECT
        (SELECT COUNT(*) FROM jobs WHERE org_id = ?1 AND archived_at IS NULL AND status IN ('open','partially_filled')) AS open_jobs,
        (SELECT COUNT(*) FROM jobs WHERE org_id = ?1 AND archived_at IS NULL AND status IN ('assigned','in_progress')) AS assigned_jobs,
        (SELECT COUNT(*) FROM jobs WHERE org_id = ?1 AND archived_at IS NULL AND status IN ('assigned','partially_filled','in_progress') AND scheduled_at >= ?2) AS upcoming_jobs,
        (SELECT COUNT(*) FROM jobs WHERE org_id = ?1 AND status = 'completed' AND completed_at >= ?3) AS completed_30d,
        (SELECT COUNT(*) FROM jobs j WHERE j.org_id = ?1 AND j.archived_at IS NULL AND j.status IN ('open','partially_filled')
           AND EXISTS (SELECT 1 FROM job_recipients r WHERE r.job_id = j.id AND r.response_status = 'pending')) AS awaiting_responses,
        (SELECT COUNT(*) FROM contractors WHERE org_id = ?1 AND archived_at IS NULL AND is_active = 1 AND sms_consent = 'granted') AS active_contractors,
        (SELECT COUNT(*) FROM contractors WHERE org_id = ?1 AND archived_at IS NULL) AS total_contractors,
        (SELECT AVG(filled_at - published_at) FROM jobs WHERE org_id = ?1 AND filled_at IS NOT NULL AND published_at >= ?3) AS avg_fill_ms,
        (SELECT COUNT(*) FROM job_recipients r JOIN jobs j ON j.id = r.job_id WHERE r.org_id = ?1 AND r.wave > 0 AND r.created_at >= ?3 AND r.response_status IN ('accepted','declined')) AS decided_30d,
        (SELECT COUNT(*) FROM job_recipients r JOIN jobs j ON j.id = r.job_id WHERE r.org_id = ?1 AND r.wave > 0 AND r.created_at >= ?3 AND r.response_status = 'accepted') AS accepted_30d,
        (SELECT COUNT(*) FROM jobs WHERE org_id = ?1) AS total_jobs`).bind(o.id, t, since30).first<Record<string, number | null>>(),
    c.env.DB.prepare(`SELECT ${jobCols} FROM jobs j WHERE j.org_id = ? AND j.archived_at IS NULL AND j.status IN ('assigned','partially_filled','in_progress','open') AND j.scheduled_at >= ? ORDER BY j.scheduled_at LIMIT 6`).bind(o.id, t - 3600_000).all(),
    c.env.DB.prepare(
      `SELECT ${jobCols},
         CASE WHEN EXISTS (SELECT 1 FROM job_assignments a WHERE a.job_id = j.id AND a.status = 'needs_reconfirmation') THEN 'Waiting for the contractor to confirm changes'
              WHEN j.status IN ('open','partially_filled') AND EXISTS (SELECT 1 FROM job_assignments a WHERE a.job_id = j.id AND a.status = 'canceled' AND a.canceled_by = 'contractor') THEN 'Contractor withdrew — open again'
              WHEN j.status = 'expired' THEN 'Expired without being filled'
              WHEN j.status IN ('assigned','in_progress') THEN 'Scheduled time has passed — mark it completed?'
              ELSE 'Still unfilled' END AS reason
       FROM jobs j WHERE j.org_id = ? AND j.archived_at IS NULL AND ${attention} ORDER BY j.updated_at DESC LIMIT 6`).bind(o.id).all(),
    c.env.DB.prepare(
      `SELECT a.created_at, j.id AS job_id, j.title, j.reference, COALESCE(NULLIF(trim(c.first_name || ' ' || c.last_name), ''), c.company) AS contractor_name, c.id AS contractor_id
       FROM job_assignments a JOIN jobs j ON j.id = a.job_id JOIN contractors c ON c.id = a.contractor_id WHERE a.org_id = ? AND a.status <> 'canceled' ORDER BY a.created_at DESC LIMIT 6`).bind(o.id).all(),
    c.env.DB.prepare(
      `SELECT a.action, a.summary, a.created_at, a.job_id, a.contractor_id, (SELECT title FROM jobs WHERE id = a.job_id) AS job_title, (SELECT COALESCE(NULLIF(trim(first_name || ' ' || last_name), ''), company) FROM contractors WHERE id = a.contractor_id) AS contractor_name
       FROM activity_logs a WHERE a.org_id = ? AND a.actor_type = 'contractor' ORDER BY a.created_at DESC LIMIT 8`).bind(o.id).all(),
    c.env.DB.prepare(
      `SELECT m.id, m.direction, m.kind, m.body, m.status, m.created_at, m.contractor_id, m.job_id, (SELECT COALESCE(NULLIF(trim(first_name || ' ' || last_name), ''), company) FROM contractors WHERE id = m.contractor_id) AS contractor_name
       FROM messages m WHERE m.org_id = ? AND (m.direction = 'inbound' OR m.status IN ('failed','undelivered') OR m.kind = 'direct') ORDER BY m.created_at DESC LIMIT 6`).bind(o.id).all<{ body: string }>(),
    c.env.DB.prepare('SELECT id, name, use_count FROM job_templates WHERE org_id = ? AND archived_at IS NULL ORDER BY use_count DESC, last_used_at DESC LIMIT 5').bind(o.id).all(),
  ]);
  return c.json({
    metrics: { ...m, acceptance_rate: m?.decided_30d ? (m.accepted_30d ?? 0) / m.decided_30d : null },
    upcoming: upcoming.results, attention: needs.results, recently_accepted: accepted.results, contractor_activity: activity.results,
    communications: comms.results.map((x) => ({ ...x, body: x.body.replace(LINK_PLACEHOLDER, '[personal link]') })), templates: templates.results,
  });
});

/**
 * Analytics. Every number's definition is returned alongside it (see `definitions`) and shown in the UI.
 * Date range is on the job's publish date, in the organisation's time zone, inclusive.
 */
insights.get('/analytics', async (c) => {
  const o = c.get('org');
  const t = Date.now();
  const to = c.req.query('to') || localDate(t, o.timezone);
  const from = c.req.query('from') || localDate(t - 29 * 86400_000, o.timezone);
  const start = zonedToUtc(from, '00:00', o.timezone), end = zonedToUtc(to, '00:00', o.timezone) + 86400_000;
  const binds: unknown[] = [o.id, start, end];
  const add = (v: unknown) => { binds.push(v); return `?${binds.length}`; };
  const jf: string[] = [];
  const category = c.req.query('category'), member = c.req.query('member'), contractor = c.req.query('contractor');
  if (category) jf.push(`EXISTS (SELECT 1 FROM job_categories jc WHERE jc.job_id = j.id AND jc.category_id = ${add(category)})`);
  if (member) jf.push(`COALESCE(j.assigned_user_id, j.created_by) = ${add(member)}`);
  if (contractor) jf.push(`EXISTS (SELECT 1 FROM job_recipients r WHERE r.job_id = j.id AND r.contractor_id = ${add(contractor)})`);
  const J = `jobs j WHERE j.org_id = ?1 AND j.published_at >= ?2 AND j.published_at < ?3 ${jf.map((f) => `AND ${f}`).join(' ')}`;
  const rf = contractor ? `AND r.contractor_id = ${add(contractor)}` : '';
  const all = (sql: string) => c.env.DB.prepare(sql).bind(...binds).all<Record<string, number | string | null>>();

  const [jobsAgg, created, byCategory, byMember, contractors, msgs, msgsByMember, daily] = await Promise.all([
    c.env.DB.prepare(
      `SELECT COUNT(*) AS published,
        SUM(CASE WHEN j.filled_at IS NOT NULL OR j.status IN ('assigned','in_progress','completed') THEN 1 ELSE 0 END) AS filled,
        SUM(CASE WHEN j.status = 'completed' THEN 1 ELSE 0 END) AS completed,
        SUM(CASE WHEN j.status = 'canceled' THEN 1 ELSE 0 END) AS canceled,
        SUM(CASE WHEN j.status = 'expired' THEN 1 ELSE 0 END) AS expired,
        SUM(CASE WHEN j.status IN ('open','partially_filled') THEN 1 ELSE 0 END) AS still_open,
        AVG(CASE WHEN j.first_response_at IS NOT NULL THEN j.first_response_at - j.published_at END) AS avg_first_response_ms,
        AVG(CASE WHEN j.filled_at IS NOT NULL THEN j.filled_at - j.published_at END) AS avg_assignment_ms
       FROM ${J}`).bind(...binds).first<Record<string, number | null>>(),
    c.env.DB.prepare(`SELECT COUNT(*) AS n FROM jobs j WHERE j.org_id = ?1 AND j.created_at >= ?2 AND j.created_at < ?3 ${jf.map((f) => `AND ${f}`).join(' ')}`).bind(...binds.slice(0, 3 + jf.length)).first<{ n: number }>(),
    all(`SELECT k.id, k.name, COUNT(*) AS jobs, SUM(CASE WHEN j.filled_at IS NOT NULL OR j.status IN ('assigned','in_progress','completed') THEN 1 ELSE 0 END) AS filled
         FROM job_categories jc JOIN categories k ON k.id = jc.category_id JOIN jobs j ON j.id = jc.job_id WHERE j.org_id = ?1 AND j.published_at >= ?2 AND j.published_at < ?3 ${jf.map((f) => `AND ${f}`).join(' ')} GROUP BY k.id ORDER BY jobs DESC LIMIT 20`),
    all(`SELECT u.id, u.name, COUNT(*) AS jobs, SUM(CASE WHEN j.filled_at IS NOT NULL OR j.status IN ('assigned','in_progress','completed') THEN 1 ELSE 0 END) AS filled
         FROM jobs j JOIN users u ON u.id = COALESCE(j.assigned_user_id, j.created_by) WHERE j.org_id = ?1 AND j.published_at >= ?2 AND j.published_at < ?3 ${jf.map((f) => `AND ${f}`).join(' ')} GROUP BY u.id ORDER BY jobs DESC LIMIT 20`),
    all(`SELECT c.id, COALESCE(NULLIF(trim(c.first_name || ' ' || c.last_name), ''), c.company) AS name, c.last_active_at,
           COUNT(*) AS received,
           SUM(CASE WHEN r.response_status = 'accepted' THEN 1 ELSE 0 END) AS accepted,
           SUM(CASE WHEN r.response_status = 'declined' THEN 1 ELSE 0 END) AS declined,
           SUM(CASE WHEN r.response_status <> 'pending' THEN 1 ELSE 0 END) AS responded,
           AVG(CASE WHEN r.responded_at IS NOT NULL THEN r.responded_at - r.created_at END) AS avg_response_ms,
           (SELECT COUNT(*) FROM job_assignments a JOIN jobs j2 ON j2.id = a.job_id WHERE a.contractor_id = c.id AND a.status <> 'canceled' AND j2.status = 'completed' AND j2.published_at >= ?2 AND j2.published_at < ?3) AS completed,
           (SELECT COUNT(*) FROM job_assignments a JOIN jobs j2 ON j2.id = a.job_id WHERE a.contractor_id = c.id AND a.status = 'canceled' AND a.canceled_by = 'contractor' AND j2.published_at >= ?2 AND j2.published_at < ?3) AS withdrawn
         FROM job_recipients r JOIN jobs j ON j.id = r.job_id JOIN contractors c ON c.id = r.contractor_id
         WHERE j.org_id = ?1 AND j.published_at >= ?2 AND j.published_at < ?3 AND r.wave > 0 ${jf.map((f) => `AND ${f}`).join(' ')} ${rf} GROUP BY c.id ORDER BY received DESC LIMIT 100`),
    c.env.DB.prepare(
      `SELECT SUM(CASE WHEN direction = 'outbound' AND status IN ('sent','delivered','undelivered','failed') AND provider_sid IS NOT NULL THEN 1 ELSE 0 END) AS sent,
              SUM(CASE WHEN direction = 'outbound' AND status = 'delivered' THEN 1 ELSE 0 END) AS delivered,
              SUM(CASE WHEN direction = 'outbound' AND status IN ('failed','undelivered') THEN 1 ELSE 0 END) AS failed,
              SUM(CASE WHEN direction = 'outbound' AND status IN ('skipped','canceled') THEN 1 ELSE 0 END) AS not_sent,
              SUM(CASE WHEN direction = 'inbound' AND kind = 'opt_out' THEN 1 ELSE 0 END) AS opt_outs,
              SUM(CASE WHEN direction = 'inbound' THEN 1 ELSE 0 END) AS received,
              SUM(CASE WHEN direction = 'outbound' AND provider_sid IS NOT NULL THEN segments ELSE 0 END) AS segments,
              SUM(CASE WHEN direction = 'outbound' AND provider_sid IS NOT NULL THEN est_cost_micros ELSE 0 END) AS est_cost_micros,
              SUM(actual_cost_micros) AS actual_cost_micros,
              SUM(CASE WHEN actual_cost_micros IS NOT NULL THEN 1 ELSE 0 END) AS actual_cost_count
       FROM messages WHERE org_id = ?1 AND created_at >= ?2 AND created_at < ?3`).bind(o.id, start, end).first<Record<string, number | null>>(),
    c.env.DB.prepare(
      `SELECT COALESCE(u.name, 'Automatic (reminders, confirmations)') AS name, COUNT(*) AS messages, SUM(m.segments) AS segments, SUM(m.est_cost_micros) AS est_cost_micros
       FROM messages m LEFT JOIN users u ON u.id = m.created_by WHERE m.org_id = ?1 AND m.direction = 'outbound' AND m.provider_sid IS NOT NULL AND m.created_at >= ?2 AND m.created_at < ?3
       GROUP BY m.created_by ORDER BY segments DESC`).bind(o.id, start, end).all(),
    all(`SELECT date(j.published_at / 1000, 'unixepoch') AS day, COUNT(*) AS published, SUM(CASE WHEN j.filled_at IS NOT NULL OR j.status IN ('assigned','in_progress','completed') THEN 1 ELSE 0 END) AS filled FROM ${J} GROUP BY day ORDER BY day`),
  ]);
  const pub = jobsAgg?.published ?? 0;
  const rate = (n: number | null | undefined) => (pub ? (n ?? 0) / pub : null);
  return c.json({
    range: { from, to, timezone: o.timezone },
    jobs: { created: created?.n ?? 0, ...jobsAgg, fill_rate: rate(jobsAgg?.filled), unfilled_rate: rate((jobsAgg?.expired ?? 0) + (jobsAgg?.still_open ?? 0)), cancellation_rate: rate(jobsAgg?.canceled) },
    by_category: byCategory.results, by_member: byMember.results, by_day: daily.results,
    contractors: contractors.results.map((r) => ({ ...r, response_rate: (r.received as number) ? (r.responded as number) / (r.received as number) : null })),
    messages: msgs, messages_by_member: msgsByMember.results,
    definitions: {
      published: 'Jobs sent to contractors in the selected period (drafts are not counted).',
      fill_rate: 'Published jobs that reached their full number of contractors ÷ published jobs.',
      unfilled_rate: 'Published jobs that expired or are still open ÷ published jobs.',
      cancellation_rate: 'Published jobs later canceled by your team ÷ published jobs.',
      avg_first_response_ms: 'Average time from publishing to the first contractor response of any kind.',
      avg_assignment_ms: 'Average time from publishing to the job becoming fully assigned.',
      response_rate: 'Opportunities the contractor responded to (any answer) ÷ opportunities they received. Declining counts as responding.',
      est_cost: 'Estimate: message segments × a configured per-segment rate. Not a bill.',
      actual_cost: 'Sum of prices reported by Twilio for the messages it has priced so far.',
    },
  });
});
