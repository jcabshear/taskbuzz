import type { Role } from '../shared/constants';

export interface Env {
  DB: D1Database;
  FILES?: R2Bucket;
  SMS_QUEUE?: Queue<SmsQueueMessage>;
  ASSETS: Fetcher;
  EMAIL?: { send(msg: { to: string; from: string | { email: string; name?: string }; subject: string; text: string; html?: string }): Promise<unknown> };

  APP_ENV: 'local' | 'test' | 'dev' | 'production';
  APP_URL: string;
  SMS_PROVIDER: 'mock' | 'twilio';
  EMAIL_PROVIDER: 'log' | 'cloudflare';
  EMAIL_FROM?: string;
  SMS_EST_COST_MICROS_PER_SEGMENT?: string;

  APP_SECRET: string;
  TWILIO_ACCOUNT_SID?: string;
  TWILIO_AUTH_TOKEN?: string;
  TWILIO_MESSAGING_SERVICE_SID?: string;
  TWILIO_FROM_NUMBER?: string;
  TWILIO_HANDLES_OPT_OUT?: string; // "false" if Advanced Opt-Out is disabled on the messaging service
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  PLATFORM_ADMIN_EMAILS?: string;
}

export interface SmsQueueMessage { messageId: string }

export interface SessionUser { id: string; email: string; name: string; email_verified_at: number | null; is_platform_admin: number }
export interface OrgRow {
  id: string; name: string; timezone: string; status: string; accent_color: string; logo_key: string | null;
  contact_email: string | null; contact_phone: string | null; email_display_name: string | null;
  messaging_service_sid: string | null; sms_from_number: string | null; settings: string; created_at: number; updated_at: number;
}

export type AppEnv = {
  Bindings: Env;
  Variables: {
    user: SessionUser;
    sessionId: string;
    org: OrgRow;
    role: Role;
    requestId: string;
  };
};
