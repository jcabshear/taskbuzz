import { useQuery } from '@tanstack/react-query';
import { Download, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router';
import { api } from '../../../lib/api';
import { useAuth } from '../../../lib/auth';
import { formatDateTime } from '../../../lib/format';
import { Badge, Button, Card, CardHeader, ErrorNote, Notice, Skeleton, Stat } from '../../../ui';

const SOURCE: Record<string, string> = {
  onboarding_form: 'Their own onboarding form', profile_page: 'Their own profile page', sms_start: 'Texted START', sms_stop: 'Texted STOP',
  staff_attested: 'Recorded by your team (attested)', staff_revoked: 'Revoked by your team', phone_changed: 'Phone number changed',
};

/** One place that answers: who can we text, how do we know they agreed, and what protects us. */
export function Compliance() {
  const { can } = useAuth();
  const q = useQuery({ queryKey: ['compliance'], queryFn: () => api.get('/org/compliance') });
  if (q.error) return <ErrorNote error={q.error} retry={() => q.refetch()} />;
  if (!q.data) return <Skeleton className="h-72" />;
  const d = q.data, c = d.counts;
  return (
    <>
      <Card>
        <CardHeader title="Texting & consent" description="TaskBuzz only texts contractors who have agreed, and keeps the proof." />
        {!d.live_sms && <div className="mb-4"><Notice tone="blue" icon={ShieldCheck}><strong className="font-semibold">Test mode.</strong> Texts are simulated in this environment and never reach real phones.</Notice></div>}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label="Can be texted" value={c.granted ?? 0} hint={`of ${c.total ?? 0} contractors`} to="/app/contractors?status=active" />
          <Stat label="No consent yet" value={c.none ?? 0} hint="Share their onboarding link" to="/app/contractors?status=pending_invitation" />
          <Stat label="Opted out" value={c.revoked ?? 0} hint={`${c.opt_outs_30d ?? 0} by STOP in 30 days`} to="/app/contractors?status=opted_out" />
          <Stat label="Texts blocked" value={c.blocked_30d ?? 0} hint="Stopped at send time, 30 days" to="/app/messages" />
        </div>
      </Card>

      <Card>
        <CardHeader title="How consent was given" description="For contractors who can be texted today." />
        {d.granted_by_source.length === 0 ? <p className="text-sm text-muted">Nobody has given consent yet.</p> : (
          <ul className="divide-y divide-line-soft">{d.granted_by_source.map((s: any) => <li key={s.source} className="flex items-center justify-between py-2 text-sm"><span>{SOURCE[s.source] ?? s.source}</span><span className="tabular font-medium">{s.n}</span></li>)}</ul>
        )}
        <p className="mt-3 text-[13px] text-muted">Consent recorded by your team relies on your own records (a signed form, an email). Keep that evidence — the attestation text you typed is stored with the record.</p>
      </Card>

      <Card>
        <CardHeader title="What TaskBuzz does for you" />
        <ul className="space-y-2 text-sm text-ink-soft">
          <li><strong className="font-medium text-ink">Proof of consent.</strong> Each opt-in a contractor makes themselves stores the date and time, the exact wording they saw (version {d.consent_version}), the phone number, and their device’s IP address and browser. Consent your team records is stored as that person’s own dated statement, and the contractor is texted a confirmation.</li>
          <li><strong className="font-medium text-ink">STOP is final.</strong> A contractor who replies STOP is blocked immediately. Nobody on your team — or at TaskBuzz — can switch them back on; only they can, by replying START.</li>
          <li><strong className="font-medium text-ink">Checked twice.</strong> Consent is checked when you choose recipients and again at the moment each text is sent.</li>
          <li><strong className="font-medium text-ink">Every text is identified.</strong> Messages start with “TaskBuzz:”, name your business, and job offers end with “Reply STOP to opt out.” — even if you edit the template.</li>
          <li><strong className="font-medium text-ink">No cold texts.</strong> Onboarding invitations are a link you share or an email, never a text.</li>
          <li><strong className="font-medium text-ink">Sender.</strong> {d.sender === 'dedicated' ? 'Your organization has its own registered sender.' : 'Texts are sent from TaskBuzz’s registered sender on your behalf. A STOP applies to that sender.'}</li>
        </ul>
        <p className="mt-3 text-[13px] text-muted">Read the <Link to="/sms-terms" target="_blank" className="font-medium text-ink">SMS Terms</Link> your contractors see. This page is information, not legal advice.</p>
      </Card>

      <Card>
        <CardHeader title="Recent consent events" action={can('org.manage') ? <a href="/api/org/consent-report.csv" className="no-underline"><Button size="sm" icon={Download}>Download full report (CSV)</Button></a> : undefined} />
        {d.recent.length === 0 ? <p className="text-sm text-muted">Nothing yet.</p> : (
          <ul className="divide-y divide-line-soft">
            {d.recent.map((r: any, i: number) => (
              <li key={i} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2 text-sm">
                <span className="min-w-0"><Link to={`/app/contractors/${r.contractor_id}`} className="font-medium text-ink no-underline hover:underline">{r.name}</Link><span className="block text-[13px] text-muted">{SOURCE[r.source] ?? r.source}{r.recorded_by ? ` · ${r.recorded_by}` : ''}</span></span>
                <span className="flex items-center gap-2"><Badge tone={r.status === 'granted' ? 'green' : 'red'}>{r.status === 'granted' ? 'Agreed' : 'Withdrawn'}</Badge><span className="text-xs text-muted">{formatDateTime(r.created_at)}</span></span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
