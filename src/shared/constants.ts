// Shared between the Worker and the web client. No secrets, no runtime dependencies.

export const ROLES = ['owner', 'admin', 'member', 'viewer'] as const;
export type Role = (typeof ROLES)[number];

export type Capability =
  | 'read'
  | 'jobs.write'
  | 'contractors.write'
  | 'messages.send'
  | 'templates.write'
  | 'team.manage'
  | 'org.manage'
  | 'billing.manage'
  | 'org.delete';

const MEMBER: Capability[] = ['read', 'jobs.write', 'contractors.write', 'messages.send', 'templates.write'];
export const ROLE_CAPABILITIES: Record<Role, Capability[]> = {
  viewer: ['read'],
  member: MEMBER,
  admin: [...MEMBER, 'team.manage', 'org.manage'],
  owner: [...MEMBER, 'team.manage', 'org.manage', 'billing.manage', 'org.delete'],
};
export const can = (role: Role | undefined | null, cap: Capability) => !!role && ROLE_CAPABILITIES[role].includes(cap);

export const ROLE_LABELS: Record<Role, string> = { owner: 'Owner', admin: 'Admin', member: 'Member', viewer: 'View only' };

export const JOB_STATUSES = ['draft', 'open', 'partially_filled', 'assigned', 'in_progress', 'completed', 'canceled', 'expired'] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];
export const JOB_STATUS_LABELS: Record<JobStatus, string> = {
  draft: 'Draft', open: 'Open', partially_filled: 'Partially filled', assigned: 'Assigned',
  in_progress: 'In progress', completed: 'Completed', canceled: 'Canceled', expired: 'Expired',
};

export const JOB_MODES = ['first_to_accept', 'manual', 'multiple', 'direct'] as const;
export type JobMode = (typeof JOB_MODES)[number];
export const JOB_MODE_LABELS: Record<JobMode, string> = {
  first_to_accept: 'First to accept', manual: 'I’ll choose', multiple: 'Multiple contractors', direct: 'Direct offer',
};
export const JOB_MODE_HELP: Record<JobMode, string> = {
  first_to_accept: 'The first contractor to accept gets the job.',
  manual: 'Contractors express interest or send a quote. You pick.',
  multiple: 'Stays open until every position is filled.',
  direct: 'Offer the job to one specific contractor.',
};

export const RESPONSE_STATUSES = ['pending', 'accepted', 'declined', 'interested', 'quote_submitted', 'backup', 'withdrawn'] as const;
export type ResponseStatus = (typeof RESPONSE_STATUSES)[number];
export const RESPONSE_LABELS: Record<ResponseStatus, string> = {
  pending: 'No response', accepted: 'Accepted', declined: 'Declined', interested: 'Interested',
  quote_submitted: 'Quote submitted', backup: 'Backup', withdrawn: 'Withdrawn',
};

export const SCHEDULE_TYPES = ['specific', 'flexible', 'range', 'asap', 'coordinate'] as const;
export type ScheduleType = (typeof SCHEDULE_TYPES)[number];
export const SCHEDULE_LABELS: Record<ScheduleType, string> = {
  specific: 'Specific date & time', flexible: 'Flexible', range: 'Date range', asap: 'As soon as possible', coordinate: 'Coordinate with contractor',
};

export const COMP_TYPES = ['fixed', 'hourly', 'quote', 'discuss'] as const;
export type CompType = (typeof COMP_TYPES)[number];
export const COMP_LABELS: Record<CompType, string> = { fixed: 'Fixed price', hourly: 'Hourly rate', quote: 'Request a quote', discuss: 'To be discussed' };

export const MESSAGE_STATUS_LABELS: Record<string, string> = {
  queued: 'Queued', sending: 'Sending', ambiguous: 'Verifying', sent: 'Sent', delivered: 'Delivered',
  undelivered: 'Undelivered', failed: 'Failed', skipped: 'Not sent', canceled: 'Canceled', received: 'Received',
};
export const MESSAGE_KIND_LABELS: Record<string, string> = {
  job_notification: 'Job notification', assignment_confirmation: 'Assignment confirmation', job_filled: 'Job filled',
  job_canceled: 'Job canceled', job_updated: 'Job updated', reminder: 'Reminder', backup_offer: 'Backup offer',
  direct: 'Message', inbound: 'Reply', opt_out: 'Opt-out', opt_in: 'Opt-in', help: 'Help request', onboarding_reminder: 'Onboarding reminder',
};

/**
 * SMS consent language. Bump the version whenever the text changes: the exact text and version a
 * contractor agreed to are stored with every consent record.
 */
export const CONSENT_VERSION = '2026-12-02.v3';
/** Plain-language consent. Every required disclosure is kept: who sends, on whose behalf, what, to which number, frequency, rates, STOP, HELP, not a condition. */
export const consentText = (orgName: string, phone?: string) =>
  `Yes, text me. I agree to get text messages from TaskBuzz for ${orgName} about job offers, jobs I accept, schedule changes, cancellations, reminders and replies from ${orgName}` +
  `${phone ? `, sent to ${phone}` : ', sent to the mobile number I gave'}. How many texts depends on how much work comes up. ` +
  `My phone plan may charge for texts (message and data rates may apply). I can reply STOP at any time to stop the texts, or HELP for help. ` +
  `Saying yes is optional — I do not have to agree to texts to work with ${orgName}.`;

export const STOP_FOOTER = 'Reply STOP to opt out.';
export const HELP_REPLY = 'TaskBuzz: job notifications from businesses you work with. Help: taskbuzz.app/contact or support@taskbuzz.app. Msg&data rates may apply. Reply STOP to opt out.';

export const DEFAULT_CATEGORIES = [
  'House cleaning', 'Deep cleaning', 'Plumbing', 'Electrical', 'HVAC', 'Landscaping', 'Handyman', 'Painting',
  'Roofing', 'Photography', 'Home staging', 'Moving', 'Pest control', 'Property inspections', 'Snow removal', 'General maintenance',
];

export interface OrgSettings {
  reminders: {
    job_upcoming_minutes: number[];      // minutes before a scheduled job to remind assigned contractors
    unfilled_alert_minutes: number;      // 0 = off. Alert the team when a job is still unfilled after N minutes
    renotify_pending: boolean;           // also re-text contractors who have not responded when the alert fires
    reconfirm_nudge_minutes: number;     // 0 = off
    onboarding_reminder_days: number;    // 0 = off (email only — never SMS without consent)
    insurance_expiry_days: number;       // 0 = off
  };
  quiet_hours: { enabled: boolean; start: string; end: string };
  default_link_ttl_hours: number;
}
export const DEFAULT_ORG_SETTINGS: OrgSettings = {
  reminders: {
    job_upcoming_minutes: [1440, 120],
    unfilled_alert_minutes: 60,
    renotify_pending: false,
    reconfirm_nudge_minutes: 120,
    onboarding_reminder_days: 3,
    insurance_expiry_days: 14,
  },
  quiet_hours: { enabled: true, start: '21:00', end: '08:00' },
  default_link_ttl_hours: 24 * 14,
};

// ── SMS segment maths (GSM-7 vs UCS-2) ──
const GSM7 = "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà";
const GSM7_EXT = '^{}\\[~]|€';
export function smsSegments(body: string): { segments: number; encoding: 'GSM-7' | 'UCS-2'; length: number } {
  let gsm = true;
  let len = 0;
  for (const ch of body) {
    if (GSM7.includes(ch)) len += 1;
    else if (GSM7_EXT.includes(ch)) len += 2;
    else { gsm = false; break; }
  }
  if (gsm) return { segments: len <= 160 ? 1 : Math.ceil(len / 153), encoding: 'GSM-7', length: len };
  const u = body.length; // UTF-16 code units
  return { segments: u <= 70 ? 1 : Math.ceil(u / 67), encoding: 'UCS-2', length: u };
}

export function formatMoney(cents: number | null | undefined): string {
  if (cents == null) return '';
  const d = cents / 100;
  return '$' + (Number.isInteger(d) ? d.toLocaleString('en-US') : d.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
}
export function formatComp(type: string, cents: number | null | undefined): string {
  if (type === 'fixed' && cents != null) return formatMoney(cents);
  if (type === 'hourly' && cents != null) return `${formatMoney(cents)}/hr`;
  if (type === 'quote') return 'Quote requested';
  return 'To be discussed';
}
export function formatDuration(mins: number | null | undefined): string {
  if (!mins) return '';
  const h = Math.floor(mins / 60), m = mins % 60;
  return [h ? `${h} hr${h > 1 ? 's' : ''}` : '', m ? `${m} min` : ''].filter(Boolean).join(' ');
}

/** WCAG relative luminance contrast helpers used for organisation accent colours. */
export function luminance(hex: string): number {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return 1;
  const n = parseInt(m[1]!, 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * ch[0]! + 0.7152 * ch[1]! + 0.0722 * ch[2]!;
}
export function contrastRatio(a: string, b: string): number {
  const la = luminance(a), lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
/** Text colour that is readable on top of the given accent colour. */
export const readableOn = (hex: string) => (contrastRatio(hex, '#18181B') >= contrastRatio(hex, '#FFFFFF') ? '#18181B' : '#FFFFFF');

/** US display format for an E.164 number. Shared so the consent wording shown and the wording stored are identical. */
export function formatUsPhone(e164: string | null | undefined): string {
  if (!e164) return '';
  const m = /^\+?1?(\d{3})(\d{3})(\d{4})$/.exec(e164.replace(/[^\d+]/g, ''));
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : e164;
}
/** True when the first bytes of a file match the type it claims to be. */
export function sniffMatches(type: string, b: Uint8Array): boolean {
  const at = (o: number, ...v: number[]) => v.every((x, i) => b[o + i] === x);
  switch (type) {
    case 'image/png': return at(0, 0x89, 0x50, 0x4e, 0x47);
    case 'image/jpeg': return at(0, 0xff, 0xd8, 0xff);
    case 'image/webp': return at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50);
    case 'application/pdf': return at(0, 0x25, 0x50, 0x44, 0x46);
    case 'image/heic': return at(4, 0x66, 0x74, 0x79, 0x70);
    default: return false;
  }
}
