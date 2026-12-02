import type { Env } from '../env';
import { newId } from '../lib/util';

export interface ActivityInput {
  orgId: string; jobId?: string | null; contractorId?: string | null;
  actorType: 'user' | 'contractor' | 'system'; actorId?: string | null;
  action: string; summary: string; data?: unknown; at?: number;
}
/** Returns a prepared statement so callers can include the activity row in the same atomic batch as the change. */
export function activityStmt(env: Env, a: ActivityInput, onlyIf?: { sql: string; binds: unknown[] }): D1PreparedStatement {
  const vals = [newId('act'), a.orgId, a.jobId ?? null, a.contractorId ?? null, a.actorType, a.actorId ?? null, a.action, a.summary, a.data ? JSON.stringify(a.data) : null, a.at ?? Date.now()];
  if (onlyIf) {
    return env.DB.prepare(`INSERT INTO activity_logs (id, org_id, job_id, contractor_id, actor_type, actor_id, action, summary, data, created_at)
      SELECT ?,?,?,?,?,?,?,?,?,? WHERE ${onlyIf.sql}`).bind(...vals, ...onlyIf.binds);
  }
  return env.DB.prepare('INSERT INTO activity_logs (id, org_id, job_id, contractor_id, actor_type, actor_id, action, summary, data, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)').bind(...vals);
}
export const logActivity = (env: Env, a: ActivityInput) => activityStmt(env, a).run();
