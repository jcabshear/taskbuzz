import { useQuery } from '@tanstack/react-query';
import { Info } from 'lucide-react';
import { Navigate } from 'react-router';
import { api } from '../../../lib/api';
import { useAuth } from '../../../lib/auth';
import { usd } from '../../../lib/format';
import { Badge, Card, CardHeader, ErrorNote, Notice, Skeleton } from '../../../ui';
import { Metric } from '../widgets/Info';

const monthLabel = (p: string) => { const [y, m] = p.split('-').map(Number) as [number, number]; return new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', year: 'numeric' }); };
const STATUS: Record<string, string> = { trialing: 'Early access', active: 'Active', past_due: 'Past due', canceled: 'Canceled', paused: 'Paused' };

export function Billing() {
  const { can } = useAuth();
  const q = useQuery({ queryKey: ['billing'], queryFn: () => api.get('/org/billing'), enabled: can('billing.manage') });
  if (!can('billing.manage')) return <Navigate to="/app/settings/organization" replace />;
  if (q.isLoading) return <Skeleton className="h-80 rounded-lg" />;
  if (q.error) return <ErrorNote error={q.error} retry={() => q.refetch()} />;
  const d = q.data, sub = d.subscription;
  const periods = [...new Set<string>([d.current_period, ...d.usage.map((u: any) => u.period)])].sort().reverse().slice(0, 6);
  const get = (p: string, metric: string) => Number(d.usage.find((u: any) => u.period === p && u.metric === metric)?.quantity ?? 0);
  const limit = (k: string) => (sub?.limits?.[k] != null ? ` of ${sub.limits[k]}` : '');
  return (
    <>
      <Notice tone="blue" icon={Info}>TaskBuzz pricing hasn’t been finalized. <strong>You are not being charged</strong>, and no payment method is on file. We’ll tell you before anything changes.</Notice>
      <Card>
        <CardHeader title="Plan" />
        <div className="flex flex-wrap items-center gap-3"><span className="text-lg font-semibold capitalize">{sub?.plan === 'trial' ? 'Early access' : sub?.plan ?? '—'}</span>{sub && <Badge tone={sub.status === 'past_due' ? 'red' : 'honey'} dot>{STATUS[sub.status] ?? sub.status}</Badge>}</div>
        <p className="mt-1 text-[13px] text-muted">{d.counts.team_members}{limit('team_members')} team member{d.counts.team_members === 1 ? '' : 's'} · {d.counts.contractors}{limit('contractors')} contractors{sub?.limits?.sms_included != null ? ` · ${sub.limits.sms_included} text segments included per month` : ''}</p>
      </Card>
      <section aria-labelledby="usage-h">
        <h2 id="usage-h" className="mb-2 text-sm font-semibold">Usage in {monthLabel(d.current_period)}</h2>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Metric label="Jobs published" value={get(d.current_period, 'jobs_published')} />
          <Metric label="Texts sent" value={get(d.current_period, 'sms_messages_out')} hint={`${get(d.current_period, 'sms_in')} received`} />
          <Metric label="Text segments" value={get(d.current_period, 'sms_segments_out')} info="Carriers bill per segment. A text longer than 160 characters (70 with emoji or special characters) uses more than one." />
          <Metric label="Estimated messaging cost" value={usd(get(d.current_period, 'sms_est_cost_micros'))} hint="Estimate, not a bill" info="Segments × a configured per-segment rate. Shown for transparency only." align="right" />
        </div>
      </section>
      <Card pad={false}>
        <div className="px-4 pt-4 sm:px-5"><CardHeader title="Last 6 months" /></div>
        <div className="overflow-x-auto"><table className="w-full text-sm">
          <thead className="border-y border-line-soft bg-canvas text-xs text-muted"><tr><th scope="col" className="px-4 py-2 text-left font-medium">Month</th><th scope="col" className="px-3 py-2 text-right font-medium">Jobs</th><th scope="col" className="px-3 py-2 text-right font-medium">Texts</th><th scope="col" className="px-3 py-2 text-right font-medium">Segments</th><th scope="col" className="px-4 py-2 text-right font-medium">Est. cost</th></tr></thead>
          <tbody className="tabular divide-y divide-line-soft">{periods.map((p) => <tr key={p}><td className="whitespace-nowrap px-4 py-2.5 font-medium">{monthLabel(p)}</td><td className="px-3 py-2.5 text-right">{get(p, 'jobs_published')}</td><td className="px-3 py-2.5 text-right">{get(p, 'sms_messages_out')}</td><td className="px-3 py-2.5 text-right">{get(p, 'sms_segments_out')}</td><td className="px-4 py-2.5 text-right">{usd(get(p, 'sms_est_cost_micros'))}</td></tr>)}</tbody>
        </table></div>
      </Card>
    </>
  );
}
