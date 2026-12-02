export { formatComp, formatDuration, formatMoney } from '../../shared/constants';

export function formatPhone(e164: string | null | undefined): string {
  if (!e164) return '';
  const m = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(e164);
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : e164;
}
export function timeAgo(ms: number | null | undefined): string {
  if (!ms) return '—';
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  if (s < 7 * 86400) return `${Math.round(s / 86400)}d ago`;
  return new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: new Date(ms).getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
}
export function formatDateTime(ms: number | null | undefined, timeZone?: string): string {
  if (!ms) return '—';
  return new Date(ms).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone });
}
export function formatSpan(ms: number | null | undefined): string {
  if (ms == null) return '—';
  const m = ms / 60000;
  if (m < 1) return '<1 min';
  if (m < 90) return `${Math.round(m)} min`;
  if (m < 48 * 60) return `${(m / 60).toFixed(1).replace(/\.0$/, '')} hr`;
  return `${Math.round(m / 1440)} days`;
}
export const pct = (v: number | null | undefined) => (v == null ? '—' : `${Math.round(v * 100)}%`);
export const usd = (micros: number | null | undefined) => (micros == null ? '—' : `$${(micros / 1_000_000).toFixed(2)}`);

interface Sched { schedule_type: string; scheduled_date: string | null; scheduled_time: string | null; scheduled_end_date?: string | null }
const d = (s: string, opts: Intl.DateTimeFormatOptions) => { const [y, m, day] = s.split('-').map(Number) as [number, number, number]; return new Date(Date.UTC(y, m - 1, day, 12)).toLocaleDateString('en-US', { timeZone: 'UTC', ...opts, year: y === new Date().getFullYear() ? undefined : 'numeric' }); };
const t = (s: string) => { const [h, m] = s.split(':').map(Number) as [number, number]; return `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h >= 12 ? 'PM' : 'AM'}`; };
/** Compact schedule label for lists ("Thu, Dec 10 · 10 AM"). */
export function whenShort(j: Sched): string {
  const o: Intl.DateTimeFormatOptions = { weekday: 'short', month: 'short', day: 'numeric' };
  switch (j.schedule_type) {
    case 'asap': return 'ASAP';
    case 'coordinate': return 'To be coordinated';
    case 'flexible': return j.scheduled_date ? `Flexible · ${d(j.scheduled_date, o)}` : 'Flexible';
    case 'range': return j.scheduled_date && j.scheduled_end_date ? `${d(j.scheduled_date, { month: 'short', day: 'numeric' })} – ${d(j.scheduled_end_date, { month: 'short', day: 'numeric' })}` : 'Date range';
    default: return j.scheduled_date ? `${d(j.scheduled_date, o)}${j.scheduled_time ? ` · ${t(j.scheduled_time)}` : ''}` : 'No date';
  }
}
export const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join('') || '?';
export const todayISO = () => { const n = new Date(); return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`; };
