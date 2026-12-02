import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, EyeOff, RotateCw, Search, ShieldCheck } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, Navigate, NavLink, Route, Routes } from 'react-router';
import { MESSAGE_KIND_LABELS } from '../../../shared/constants';
import { api, errorMessage, qs } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { formatDateTime, pct, timeAgo, usd } from '../../lib/format';
import { Badge, Button, Card, CardHeader, Confirm, cx, EmptyState, ErrorNote, Field, Input, Logo, Modal, Notice, Segmented, Select, Skeleton, SkeletonRows, SmsBadge, Stat, useDebounced, useToast } from '../../ui';
import { TemplateEditor, type Tpl } from '../app/settings/SmsTemplates';

const Th = ({ children, right }: { children?: ReactNode; right?: boolean }) => <th scope="col" className={cx('whitespace-nowrap px-3 py-2 text-xs font-medium text-muted first:pl-4 last:pr-4', right ? 'text-right' : 'text-left')}>{children}</th>;
const Td = ({ children, right, mono, className }: { children?: ReactNode; right?: boolean; mono?: boolean; className?: string }) => <td className={cx('px-3 py-2.5 align-top text-[13px] first:pl-4 last:pr-4', right && 'tabular whitespace-nowrap text-right', mono && 'font-mono text-xs', className)}>{children}</td>;
function Table({ head, children }: { head: ReactNode; children: ReactNode }) {
  return <div className="overflow-x-auto"><table className="w-full"><thead className="border-y border-line-soft bg-canvas"><tr>{head}</tr></thead><tbody className="divide-y divide-line-soft">{children}</tbody></table></div>;
}
function Loadable({ q, children, empty }: { q: { isLoading: boolean; error: unknown; refetch: () => void; data: any }; children: (d: any) => ReactNode; empty?: string }) {
  if (q.isLoading) return <SkeletonRows />;
  if (q.error) return <div className="p-4"><ErrorNote error={q.error} retry={() => q.refetch()} /></div>;
  if (empty && q.data?.items && !q.data.items.length) return <EmptyState title={empty} />;
  return <>{children(q.data)}</>;
}

function Overview() {
  const q = useQuery({ queryKey: ['admin', 'overview'], queryFn: () => api.get('/admin/overview'), refetchInterval: 30_000 });
  if (q.isLoading) return <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{Array.from({ length: 12 }, (_, i) => <Skeleton key={i} className="h-[86px] rounded-lg" />)}</div>;
  if (q.error) return <ErrorNote error={q.error} retry={() => q.refetch()} />;
  const m = q.data.metrics;
  const settled = m.sms_delivered_24h + m.sms_failed_24h;
  return (
    <div className="space-y-4">
      {q.data.sms_provider === 'mock' && <Notice tone="honey">SMS provider is <strong>mock</strong> in the <strong>{q.data.env}</strong> environment: no real texts are being sent.</Notice>}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Organizations" value={m.organizations} hint={`${m.suspended} suspended · ${m.users} users`} to="/admin/organizations" />
        <Stat label="Active subscriptions" value={m.active_subscriptions} hint={`${m.trialing} in early access`} />
        <Stat label="Contractors" value={m.contractors} hint="Across all organizations" />
        <Stat label="Jobs" value={m.jobs} hint={`${m.jobs_24h} published in 24h`} />
        <Stat label="SMS sent (24h)" value={m.sms_24h} hint={`${m.segments_month} segments this month`} />
        <Stat label="Delivery rate (24h)" value={pct(settled ? m.sms_delivered_24h / settled : null)} hint={`${m.sms_delivered_24h} delivered · ${m.sms_failed_24h} failed`} to="/admin/messages" />
        <Stat label="Est. messaging cost" value={usd(m.est_cost_micros_month)} hint="Estimate, this month" />
        <Stat label="Actual messaging cost" value={usd(m.actual_cost_micros_30d)} hint="Reported by Twilio, 30 days" />
        <Stat label="In flight" value={m.sms_in_flight} hint="Queued, sending or verifying" to="/admin/messages?status=in_flight" />
        <Stat label="Failed tasks" value={m.failed_tasks} hint={`${m.overdue_tasks} overdue`} to="/admin/tasks" />
        <Stat label="Errors (24h)" value={m.errors_24h} to="/admin/errors" />
        <Stat label="Unrouted inbound (30d)" value={m.unrouted_inbound_30d} hint="Replies matching no contractor" to="/admin/messages?status=unrouted" />
      </div>
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <Card pad={false}>
          <div className="px-4 pt-4"><CardHeader title="Recent errors" action={<Link to="/admin/errors" className="text-[13px] text-muted">All errors</Link>} /></div>
          {q.data.recent_errors.length === 0 ? <p className="px-4 pb-4 text-sm text-muted">No errors recorded.</p> : <ul className="divide-y divide-line-soft">{q.data.recent_errors.map((e: any) => <li key={e.id} className="px-4 py-2.5"><div className="flex justify-between gap-3 text-xs"><span className="font-mono text-ink-soft">{e.source}</span><span className="shrink-0 text-muted">{timeAgo(e.created_at)}</span></div><p className="mt-0.5 break-words text-[13px] text-muted">{e.message}</p></li>)}</ul>}
        </Card>
        <Card pad={false}>
          <div className="px-4 pt-4"><CardHeader title="Failed background tasks" action={<Link to="/admin/tasks" className="text-[13px] text-muted">All tasks</Link>} /></div>
          {q.data.failed_tasks.length === 0 ? <p className="px-4 pb-4 text-sm text-muted">No failed tasks.</p> : <ul className="divide-y divide-line-soft">{q.data.failed_tasks.map((t: any) => <li key={t.id} className="px-4 py-2.5"><div className="flex justify-between gap-3 text-xs"><span className="font-mono text-ink-soft">{t.kind}</span><span className="shrink-0 text-muted">{t.org_name} · {timeAgo(t.run_at)}</span></div><p className="mt-0.5 break-words text-[13px] text-muted">{t.last_error}</p></li>)}</ul>}
        </Card>
      </div>
    </div>
  );
}

function OrgModal({ org, onClose }: { org: any; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState({ plan: org.plan ?? 'trial', subscription_status: org.subscription_status ?? 'trialing', team_members: '', contractors: '', sms_included: '', messaging_service_sid: '', sms_from_number: '', sender: false });
  const numOrNull = (s: string) => (s.trim() === '' ? null : Number(s));
  const save = useMutation({
    mutationFn: () => api.patch(`/admin/organizations/${org.id}`, {
      plan: f.plan, subscription_status: f.subscription_status,
      limits: { team_members: numOrNull(f.team_members), contractors: numOrNull(f.contractors), sms_included: numOrNull(f.sms_included) },
      ...(f.sender ? { messaging_service_sid: f.messaging_service_sid.trim() || null, sms_from_number: f.sms_from_number.trim() || null } : {}),
    }),
    onSuccess: () => { toast('Organization updated'); qc.invalidateQueries({ queryKey: ['admin'] }); onClose(); },
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  return (
    <Modal open onClose={onClose} title={org.name} description={`${org.owner_email ?? 'No owner'} · created ${formatDateTime(org.created_at)}`} size="lg" footer={<><Button onClick={onClose}>Cancel</Button><Button variant="dark" loading={save.isPending} onClick={() => save.mutate()}>Save</Button></>}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {save.error && <div className="sm:col-span-2"><ErrorNote error={save.error} /></div>}
        <Field label="Plan">{(p) => <Input {...p} value={f.plan} onChange={set('plan')} maxLength={40} />}</Field>
        <Field label="Subscription status">{(p) => <Select {...p} value={f.subscription_status} onChange={set('subscription_status')}>{['trialing', 'active', 'past_due', 'canceled', 'paused'].map((s) => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}</Select>}</Field>
        <p className="text-xs text-muted sm:col-span-2">Limits — leave blank for unlimited. Saving replaces all three limits.</p>
        <Field label="Team members" optional>{(p) => <Input {...p} type="number" min="0" value={f.team_members} onChange={set('team_members')} />}</Field>
        <Field label="Contractors" optional>{(p) => <Input {...p} type="number" min="0" value={f.contractors} onChange={set('contractors')} />}</Field>
        <Field label="SMS segments included / month" optional>{(p) => <Input {...p} type="number" min="0" value={f.sms_included} onChange={set('sms_included')} />}</Field>
        <div className="sm:col-span-2 border-t border-line-soft pt-3">
          <label className="flex items-start gap-3"><input type="checkbox" className="mt-0.5 size-[18px] accent-ink" checked={f.sender} onChange={(e) => setF((s) => ({ ...s, sender: e.target.checked }))} /><span><span className="block text-sm font-medium">Change dedicated sender</span><span className="block text-[13px] text-muted">Currently: {org.dedicated_sender ? 'dedicated sender configured' : 'shared TaskBuzz sender'}. Opt-outs are tracked per sender — only change this once the organization’s own A2P campaign is approved. Leaving both fields blank returns it to the shared sender.</span></span></label>
        </div>
        {f.sender && <><Field label="Messaging Service SID" optional hint="MG followed by 32 hex characters">{(p) => <Input {...p} value={f.messaging_service_sid} onChange={set('messaging_service_sid')} className="font-mono" />}</Field><Field label="From number" optional hint="E.164, e.g. +19705550100">{(p) => <Input {...p} value={f.sms_from_number} onChange={set('sms_from_number')} className="font-mono" />}</Field></>}
      </div>
    </Modal>
  );
}

function Organizations() {
  const qc = useQueryClient();
  const toast = useToast();
  const [search, setSearch] = useState('');
  const dq = useDebounced(search.trim());
  const q = useQuery({ queryKey: ['admin', 'orgs', dq], queryFn: () => api.get(`/admin/organizations${qs({ q: dq })}`) });
  const [edit, setEdit] = useState<any>(null), [toggle, setToggle] = useState<any>(null);
  const status = useMutation({ mutationFn: (o: any) => api.patch(`/admin/organizations/${o.id}`, { status: o.status === 'suspended' ? 'active' : 'suspended' }), onSuccess: () => { toast('Status updated'); setToggle(null); qc.invalidateQueries({ queryKey: ['admin'] }); }, onError: (e) => toast(errorMessage(e), 'error') });
  return (
    <Card pad={false}>
      <div className="relative border-b border-line-soft p-3"><Search className="pointer-events-none absolute left-6 top-1/2 size-4 -translate-y-1/2 text-faint" aria-hidden /><Input aria-label="Search organizations" placeholder="Search organizations" className="max-w-sm pl-9" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
      <Loadable q={q} empty="No organizations found">{(d) => (
        <Table head={<><Th>Organization</Th><Th>Status</Th><Th>Plan</Th><Th right>Team</Th><Th right>Contractors</Th><Th right>Jobs</Th><Th right>Segments (mo)</Th><Th right>Est. cost (mo)</Th><Th /></>}>
          {d.items.map((o: any) => (
            <tr key={o.id}>
              <Td><div className="font-medium text-ink">{o.name}</div><div className="text-xs text-muted">{o.owner_email} · {timeAgo(o.created_at)}</div></Td>
              <Td><Badge tone={o.status === 'active' ? 'green' : 'red'} dot>{o.status}</Badge>{!!o.dedicated_sender && <Badge className="ml-1">Own sender</Badge>}</Td>
              <Td>{o.plan ?? '—'} <span className="text-muted">· {String(o.subscription_status ?? '—').replace('_', ' ')}</span></Td>
              <Td right>{o.members}</Td><Td right>{o.contractors}</Td><Td right>{o.jobs}</Td><Td right>{o.segments_month}</Td><Td right>{usd(o.est_cost_micros_month)}</Td>
              <Td right><span className="inline-flex gap-1.5"><Button size="sm" onClick={() => setEdit(o)}>Edit</Button><Button size="sm" variant={o.status === 'suspended' ? 'secondary' : 'danger'} onClick={() => setToggle(o)}>{o.status === 'suspended' ? 'Reactivate' : 'Suspend'}</Button></span></Td>
            </tr>
          ))}
        </Table>
      )}</Loadable>
      {edit && <OrgModal org={edit} onClose={() => setEdit(null)} />}
      <Confirm open={!!toggle} onClose={() => setToggle(null)} onConfirm={() => status.mutate(toggle)} loading={status.isPending} danger={toggle?.status !== 'suspended'} title={toggle?.status === 'suspended' ? `Reactivate ${toggle?.name}?` : `Suspend ${toggle?.name}?`} confirmLabel={toggle?.status === 'suspended' ? 'Reactivate' : 'Suspend'}>
        {toggle?.status === 'suspended' ? 'The team can make changes and send texts again.' : 'The team keeps read-only access. All queued texts are canceled, nothing new can be sent, and contractor links stop working. This is recorded in the audit log.'}
      </Confirm>
    </Card>
  );
}

function AdminMessages() {
  const qc = useQueryClient();
  const toast = useToast();
  const initial = new URLSearchParams(window.location.search).get('status') ?? 'problem';
  const [status, setStatus] = useState(initial);
  const q = useQuery({ queryKey: ['admin', 'messages', status], queryFn: () => api.get(`/admin/messages${qs({ status, page_size: 100 })}`), refetchInterval: 20_000 });
  const retry = useMutation({ mutationFn: (id: string) => api.post(`/admin/messages/${id}/retry`), onSuccess: () => { toast('Sent back through the normal sender'); qc.invalidateQueries({ queryKey: ['admin', 'messages'] }); }, onError: (e) => toast(errorMessage(e), 'error') });
  return (
    <div className="space-y-3">
      <Notice tone="blue" icon={EyeOff}>Metadata only. Message bodies are never shown here and phone numbers are masked. <strong>Retry</strong> re-runs the normal sender: consent, opt-outs, job state and duplicate protection all still apply, and a message the provider already accepted can’t be re-sent.</Notice>
      <Card pad={false}>
        <div className="overflow-x-auto border-b border-line-soft p-3"><Segmented label="Status" value={status} onChange={setStatus} options={[{ value: 'problem', label: 'Problems' }, { value: 'in_flight', label: 'In flight' }, { value: 'unrouted', label: 'Unrouted inbound' }, { value: 'all', label: 'All' }]} /></div>
        <Loadable q={q} empty="Nothing here">{(d) => (
          <Table head={<><Th>When</Th><Th>Organization</Th><Th>Type</Th><Th>Status</Th><Th>Detail</Th><Th>To</Th><Th right>Attempts</Th><Th>Provider SID</Th><Th /></>}>
            {d.items.map((m: any) => (
              <tr key={m.id}>
                <Td className="whitespace-nowrap">{formatDateTime(m.created_at)}</Td><Td>{m.org_name ?? <span className="text-muted">Unrouted</span>}</Td>
                <Td className="whitespace-nowrap">{m.direction === 'inbound' ? 'Inbound · ' : ''}{MESSAGE_KIND_LABELS[m.kind] ?? m.kind}</Td><Td><SmsBadge status={m.status} /></Td>
                <Td className="max-w-56 break-words text-muted">{[m.error_code && `code ${m.error_code}`, m.status_detail].filter(Boolean).join(' · ') || '—'}</Td>
                <Td mono className="whitespace-nowrap">{m.to_phone}</Td><Td right>{m.attempts}</Td><Td mono className="max-w-32 truncate">{m.provider_sid ?? '—'}</Td>
                <Td right>{m.direction === 'outbound' && !m.provider_sid && ['failed', 'skipped'].includes(m.status) && <Button size="sm" icon={RotateCw} loading={retry.isPending && retry.variables === m.id} onClick={() => retry.mutate(m.id)}>Retry</Button>}</Td>
              </tr>
            ))}
          </Table>
        )}</Loadable>
      </Card>
    </div>
  );
}

function Tasks() {
  const qc = useQueryClient();
  const toast = useToast();
  const [status, setStatus] = useState('failed');
  const q = useQuery({ queryKey: ['admin', 'tasks', status], queryFn: () => api.get(`/admin/tasks${qs({ status })}`) });
  const retry = useMutation({ mutationFn: (id: string) => api.post(`/admin/tasks/${id}/retry`), onSuccess: () => { toast('Task queued to run again'); qc.invalidateQueries({ queryKey: ['admin'] }); }, onError: (e) => toast(errorMessage(e), 'error') });
  return (
    <div className="space-y-3">
      <Notice tone="blue">Re-running a task can’t double-send: any text it creates is deduplicated on the task id.</Notice>
      <Card pad={false}>
        <div className="overflow-x-auto border-b border-line-soft p-3"><Segmented label="Status" value={status} onChange={setStatus} options={[{ value: 'failed', label: 'Failed' }, { value: 'pending', label: 'Pending' }, { value: 'running', label: 'Running' }, { value: 'done', label: 'Done' }, { value: 'canceled', label: 'Canceled' }]} /></div>
        <Loadable q={q} empty={`No ${status} tasks`}>{(d) => (
          <Table head={<><Th>Run at</Th><Th>Kind</Th><Th>Organization</Th><Th right>Attempts</Th><Th>Result / error</Th><Th /></>}>
            {d.items.map((t: any) => <tr key={t.id}><Td className="whitespace-nowrap">{formatDateTime(t.run_at)}</Td><Td mono>{t.kind}</Td><Td>{t.org_name ?? '—'}</Td><Td right>{t.attempts}</Td><Td className="max-w-md break-words text-muted">{t.last_error ?? '—'}</Td><Td right>{t.status === 'failed' && <Button size="sm" icon={RotateCw} loading={retry.isPending && retry.variables === t.id} onClick={() => retry.mutate(t.id)}>Retry</Button>}</Td></tr>)}
          </Table>
        )}</Loadable>
      </Card>
    </div>
  );
}

function Errors() {
  const q = useQuery({ queryKey: ['admin', 'errors'], queryFn: () => api.get('/admin/errors') });
  return <Card pad={false}><Loadable q={q} empty="No errors recorded in the last 30 days">{(d) => (
    <Table head={<><Th>When</Th><Th>Source</Th><Th>Message</Th><Th>Context</Th></>}>
      {d.items.map((e: any) => <tr key={e.id}><Td className="whitespace-nowrap">{formatDateTime(e.created_at)}</Td><Td mono className="whitespace-nowrap">{e.source}</Td><Td className="max-w-sm break-words">{e.message}</Td><Td mono className="max-w-sm break-all text-muted">{e.context}</Td></tr>)}
    </Table>
  )}</Loadable></Card>;
}

function Audit() {
  const q = useQuery({ queryKey: ['admin', 'audit'], queryFn: () => api.get('/admin/audit') });
  return <Card pad={false}><Loadable q={q} empty="No audit events">{(d) => (
    <Table head={<><Th>When</Th><Th>Actor</Th><Th>Action</Th><Th>Target</Th><Th>Organization</Th><Th>IP</Th></>}>
      {d.items.map((a: any) => <tr key={a.id}><Td className="whitespace-nowrap">{formatDateTime(a.created_at)}</Td><Td>{a.user_email ?? '—'}</Td><Td mono>{a.action}</Td><Td mono className="max-w-56 truncate text-muted">{a.target ?? '—'}</Td><Td mono className="text-muted">{a.org_id ?? '—'}</Td><Td mono className="text-muted">{a.ip || '—'}</Td></tr>)}
    </Table>
  )}</Loadable></Card>;
}

const SOURCE: Record<string, string> = { onboarding_form: 'Onboarding form', profile_page: 'Contractor profile page', sms_stop: 'Replied STOP', sms_start: 'Replied START', staff_attested: 'Recorded by staff (attested)', staff_revoked: 'Revoked by staff', phone_changed: 'Phone number changed' };
function Compliance() {
  const q = useQuery({ queryKey: ['admin', 'compliance'], queryFn: () => api.get('/admin/compliance') });
  if (q.isLoading) return <Skeleton className="h-64 rounded-lg" />;
  if (q.error) return <ErrorNote error={q.error} retry={() => q.refetch()} />;
  const d = q.data;
  const attested = d.consent_events_30d.filter((c: any) => c.source === 'staff_attested').reduce((s: number, c: any) => s + c.n, 0);
  const granted = d.consent_events_30d.filter((c: any) => c.status === 'granted').reduce((s: number, c: any) => s + c.n, 0);
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Suppressed numbers" value={d.suppressed_numbers} hint="Opted out at sender level" />
        <Stat label="Opt-outs (30d)" value={d.opt_outs_30d} hint="STOP replies received" />
        <Stat label="Consents granted (30d)" value={granted} />
        <Stat label="Staff-attested share" value={pct(granted ? attested / granted : null)} hint="High values deserve a closer look" />
      </div>
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <Card pad={false}><div className="px-4 pt-4"><CardHeader title="Consent events, last 30 days" /></div>
          {d.consent_events_30d.length === 0 ? <p className="px-4 pb-4 text-sm text-muted">No consent events.</p> : <Table head={<><Th>Source</Th><Th>Result</Th><Th right>Events</Th></>}>{d.consent_events_30d.map((c: any, i: number) => <tr key={i}><Td>{SOURCE[c.source] ?? c.source}</Td><Td><Badge tone={c.status === 'granted' ? 'green' : 'red'}>{c.status}</Badge></Td><Td right>{c.n}</Td></tr>)}</Table>}
        </Card>
        <Card pad={false}><div className="px-4 pt-4"><CardHeader title="Sends blocked before leaving, last 30 days" description="Stopped by the send-time guard." /></div>
          {d.blocked_sends_30d.length === 0 ? <p className="px-4 pb-4 text-sm text-muted">Nothing was blocked.</p> : <Table head={<><Th>Reason</Th><Th right>Messages</Th></>}>{d.blocked_sends_30d.map((b: any, i: number) => <tr key={i}><Td>{String(b.status_detail ?? 'unknown').replace(/_/g, ' ')}</Td><Td right>{b.n}</Td></tr>)}</Table>}
        </Card>
      </div>
    </div>
  );
}

function GlobalTemplates() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['admin', 'sms-templates'], queryFn: () => api.get<Tpl[]>('/admin/sms-templates') });
  const [active, setActive] = useState('');
  const save = useMutation({ mutationFn: (v: { kind: string; body: string | null }) => { setActive(v.kind); return api.put(`/admin/sms-templates/${v.kind}`, { body: v.body }); }, onSuccess: () => { toast('Global template saved'); qc.invalidateQueries({ queryKey: ['admin', 'sms-templates'] }); } });
  if (q.isLoading) return <Skeleton className="h-72 rounded-lg" />;
  if (q.error) return <ErrorNote error={q.error} retry={() => q.refetch()} />;
  return (
    <div className="space-y-4">
      <Notice tone="blue">These are the defaults for every organization that hasn’t customized its own template. “TaskBuzz:” and the STOP footer are enforced at send time regardless.</Notice>
      {q.data!.map((t) => <TemplateEditor key={t.kind} t={{ ...t, customized: t.body !== t.built_in }} orgName="Summit Realty" editable saving={save.isPending && active === t.kind} error={active === t.kind ? save.error : null} resetLabel="Reset to built-in"
        onSave={(body) => save.mutate({ kind: t.kind, body })} onReset={() => save.mutate({ kind: t.kind, body: null })} />)}
    </div>
  );
}

const TABS = [['', 'Overview'], ['organizations', 'Organizations'], ['messages', 'Messages'], ['tasks', 'Tasks'], ['errors', 'Errors'], ['audit', 'Audit log'], ['compliance', 'Compliance'], ['templates', 'SMS templates']] as const;

export default function Admin() {
  const { me } = useAuth();
  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-30 border-b border-line bg-surface">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3"><Link to="/admin" className="no-underline"><Logo size={22} /></Link><span className="inline-flex items-center gap-1 rounded-full bg-ink px-2 py-0.5 text-[11px] font-semibold text-white"><ShieldCheck className="size-3" aria-hidden />Platform admin</span></div>
          <div className="flex items-center gap-3"><span className="hidden truncate text-[13px] text-muted sm:inline">{me?.user?.email}</span><Button size="sm" icon={ArrowLeft} to="/app">Back to app</Button></div>
        </div>
        <nav aria-label="Admin sections" className="scroll-thin mx-auto flex max-w-7xl gap-1 overflow-x-auto px-3 sm:px-5">
          {TABS.map(([to, label]) => <NavLink key={to} to={`/admin/${to}`} end={to === ''} className={({ isActive }) => cx('-mb-px whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium no-underline', isActive ? 'border-honey-400 text-ink' : 'border-transparent text-muted hover:text-ink')}>{label}</NavLink>)}
        </nav>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-5 sm:px-6">
        <p className="mb-4 text-xs text-muted">Every request made from this console is recorded in the audit log. Message bodies, addresses, notes, documents and full phone numbers are intentionally not exposed here.</p>
        <Routes>
          <Route index element={<Overview />} />
          <Route path="organizations" element={<Organizations />} />
          <Route path="messages" element={<AdminMessages />} />
          <Route path="tasks" element={<Tasks />} />
          <Route path="errors" element={<Errors />} />
          <Route path="audit" element={<Audit />} />
          <Route path="compliance" element={<Compliance />} />
          <Route path="templates" element={<GlobalTemplates />} />
          <Route path="*" element={<Navigate to="/admin" replace />} />
        </Routes>
      </main>
    </div>
  );
}
