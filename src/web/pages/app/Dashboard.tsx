import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ArrowRight, CalendarClock, Check, CheckCircle2, FileText, MessageSquare, Plus, Sparkles, Users } from 'lucide-react';
import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { MESSAGE_KIND_LABELS } from '../../../shared/constants';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { formatSpan, pct, timeAgo, whenShort } from '../../lib/format';
import { Avatar, Button, Card, CardHeader, cx, EmptyState, ErrorNote, Input, JobStatusBadge, PageHeader, Skeleton, SmsBadge, Stat } from '../../ui';
import { Info } from './widgets/Info';

interface JobRow { reference?: string; id: string; title: string; status: string; city: string; schedule_type: string; scheduled_date: string | null; scheduled_time: string | null; scheduled_end_date: string | null; positions_needed: number; filled_count: number; recipient_count: number; response_count: number; assigned_names: string | null; reason?: string }

function Row({ to, children }: { to: string; children: ReactNode }) {
  return <Link to={to} className="-mx-2 flex items-center gap-3 rounded-md px-2 py-2.5 text-ink no-underline transition-colors hover:bg-line-soft">{children}</Link>;
}
const More = ({ to, children }: { to: string; children: ReactNode }) => <Link to={to} className="inline-flex items-center gap-1 text-[13px] font-medium text-muted no-underline hover:text-ink">{children}<ArrowRight className="size-3.5" aria-hidden /></Link>;

function QuickCreate({ templates }: { templates: { id: string; name: string; use_count: number }[] }) {
  const nav = useNavigate();
  const [title, setTitle] = useState('');
  const go = (e: FormEvent) => { e.preventDefault(); nav(`/app/jobs/new${title.trim() ? `?title=${encodeURIComponent(title.trim())}` : ''}`); };
  return (
    <Card>
      <CardHeader title="Quick create" description="Start a job with a title — add the rest on the next screen." />
      <form onSubmit={go} className="flex gap-2">
        <Input aria-label="Job title" placeholder="e.g. Move-out cleaning" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} />
        <Button type="submit" variant="primary" icon={Plus}>Create</Button>
      </form>
      {templates.length > 0 && (
        <div className="mt-4">
          <p className="mb-2 text-xs font-medium uppercase tracking-wide text-faint">Templates</p>
          <div className="flex flex-wrap gap-1.5">
            {templates.map((t) => <Link key={t.id} to={`/app/jobs/new?template=${t.id}`} className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1.5 text-[13px] font-medium text-ink-soft no-underline hover:border-faint"><FileText className="size-3.5 text-faint" aria-hidden />{t.name}</Link>)}
          </div>
        </div>
      )}
    </Card>
  );
}

function GettingStarted({ m, canWrite }: { m: Record<string, number | null>; canWrite: boolean }) {
  const steps = [
    { done: (m.total_contractors ?? 0) > 0, title: 'Add or invite your contractors', body: (m.total_contractors ?? 0) > 0 ? `${m.total_contractors} in your directory.` : 'Add them one by one, import a CSV, or share an onboarding link.', to: '/app/contractors', cta: 'Open contractors' },
    { done: (m.active_contractors ?? 0) > 0, title: 'Collect SMS consent', body: (m.active_contractors ?? 0) > 0 ? `${m.active_contractors} can receive job texts.` : 'Contractors opt in through your onboarding link. Nobody is texted without consent.', to: '/app/contractors', cta: 'Share onboarding link' },
    { done: (m.total_jobs ?? 0) > 0, title: 'Create your first job', body: 'Title, time and pay. TaskBuzz texts the contractors you choose.', to: '/app/jobs/new', cta: 'Create job' },
  ];
  const next = steps.findIndex((s) => !s.done);
  return (
    <Card className="honeycomb">
      <div className="flex items-center gap-2"><Sparkles className="size-4 text-honey-700" aria-hidden /><h2 className="text-sm font-semibold">Get set up</h2><span className="text-[13px] text-muted">{steps.filter((s) => s.done).length} of 3 done</span></div>
      <ol className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-3">
        {steps.map((s, i) => (
          <li key={s.title} className={cx('flex flex-col rounded-lg border bg-surface p-4', i === next ? 'border-honey-400 shadow-sm' : 'border-line')}>
            <span className={cx('hex mb-3 flex size-8 items-center justify-center text-sm font-semibold', s.done ? 'bg-success text-white' : 'bg-honey-400 text-ink')}>{s.done ? <Check className="size-4" aria-label="Done" /> : i + 1}</span>
            <span className="font-semibold">{s.title}</span>
            <span className="mt-1 flex-1 text-[13px] text-muted">{s.body}</span>
            {(!s.done && (canWrite || i < 2)) && <div className="mt-3"><Button size="sm" variant={i === next ? 'primary' : 'secondary'} to={s.to}>{s.cta}</Button></div>}
          </li>
        ))}
      </ol>
    </Card>
  );
}

export default function Dashboard() {
  const { me, can } = useAuth();
  const q = useQuery({ queryKey: ['dashboard'], queryFn: () => api.get('/insights/dashboard'), refetchInterval: 8000 });
  const d = q.data;
  const m: Record<string, number | null> = d?.metrics ?? {};
  const firstRun = d && ((m.total_jobs ?? 0) === 0 || (m.active_contractors ?? 0) === 0);
  const first = me?.user?.name.split(' ')[0];

  return (
    <>
      <PageHeader title={first ? `Hi, ${first}` : 'Dashboard'} description={me?.org?.name} actions={can('jobs.write') ? <span className="hidden md:block"><Button variant="primary" icon={Plus} to="/app/jobs/new">Create job</Button></span> : undefined} />
      {q.error && <ErrorNote error={q.error} retry={() => q.refetch()} />}
      {q.isLoading && (
        <div className="space-y-4" role="status" aria-label="Loading dashboard">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-[86px] rounded-lg" />)}</div>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2"><Skeleton className="h-56 rounded-lg" /><Skeleton className="h-56 rounded-lg" /></div>
        </div>
      )}
      {d && (
        <div className="space-y-4">
          {firstRun && can('contractors.write') && <GettingStarted m={m} canWrite={can('jobs.write')} />}

          {d.attention.length > 0 && (
            <section className="rounded-lg border border-warning/30 bg-warning-soft p-4 sm:p-5">
              <div className="mb-2 flex items-center justify-between gap-3">
                <h2 className="flex items-center gap-2 text-sm font-semibold"><AlertTriangle className="size-4 text-warning" aria-hidden />Needs attention <span className="tabular rounded-full bg-warning/15 px-1.5 text-xs text-warning">{d.attention.length}</span></h2>
                <More to="/app/jobs?status=attention">View all</More>
              </div>
              <ul className="divide-y divide-warning/15">
                {d.attention.map((j: JobRow) => (
                  <li key={j.id}>
                    <Link to={`/app/jobs/${j.id}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-ink no-underline">
                      <span className="min-w-0 flex-1 basis-full sm:basis-0"><span className="block truncate font-medium">{j.reference ? <span className="mr-1.5 rounded bg-line-soft px-1.5 py-0.5 text-[11px] text-ink-soft">{j.reference}</span> : null}{j.title}</span><span className="block text-[13px] text-warning">{j.reason}</span></span>
                      <span className="text-[13px] text-muted">{whenShort(j)}</span><JobStatusBadge status={j.status} />
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Open jobs" value={m.open_jobs ?? 0} to="/app/jobs?status=awaiting" />
            <Stat label="Assigned" value={m.assigned_jobs ?? 0} to="/app/jobs?status=assigned" />
            <Stat label="Upcoming" value={m.upcoming_jobs ?? 0} hint="Filled and scheduled" to="/app/jobs?status=upcoming" />
            <Stat label="Completed" value={m.completed_30d ?? 0} hint="Last 30 days" to="/app/jobs?status=completed" />
            <Stat label="Awaiting responses" value={m.awaiting_responses ?? 0} hint="Open, with replies outstanding" to="/app/jobs?status=awaiting" />
            <Stat label="Active contractors" value={m.active_contractors ?? 0} hint={`of ${m.total_contractors ?? 0} in your directory`} to="/app/contractors?status=active" />
            <Stat label="Avg time to fill" value={formatSpan(m.avg_fill_ms)} hint={m.avg_fill_ms == null ? 'No filled jobs in the last 30 days' : 'Publish → fully assigned, 30 days'} />
            <div className="rounded-lg border border-line bg-surface p-4 shadow-xs">
              <div className="flex items-center gap-1 text-[13px] text-muted">Acceptance rate<Info align="right" text="Accepted ÷ (accepted + declined) for first-to-accept, multiple and direct jobs sent in the last 30 days. Contractors who have not answered are not counted." /></div>
              <div className="tabular mt-1 text-2xl font-semibold tracking-tight">{pct(m.acceptance_rate)}</div>
              <div className="mt-0.5 text-xs text-muted">{m.decided_30d ? `${m.accepted_30d} of ${m.decided_30d} answers, 30 days` : 'No answers yet'}</div>
            </div>
          </div>

          <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
            <div className="min-w-0 space-y-4">
            <Card>
              <CardHeader title="Upcoming jobs" action={<More to="/app/jobs?status=upcoming">All upcoming</More>} />
              {d.upcoming.length === 0 ? <EmptyState icon={CalendarClock} title="Nothing scheduled">Jobs with a date appear here as they approach.</EmptyState> : (
                <ul>{d.upcoming.map((j: JobRow) => (
                  <li key={j.id}><Row to={`/app/jobs/${j.id}`}>
                    <span className="min-w-0 flex-1"><span className="block truncate font-medium">{j.reference ? <span className="mr-1.5 rounded bg-line-soft px-1.5 py-0.5 text-[11px] text-ink-soft">{j.reference}</span> : null}{j.title}</span><span className="block truncate text-[13px] text-muted">{whenShort(j)}{j.assigned_names ? ` · ${j.assigned_names}` : j.city ? ` · ${j.city}` : ''}</span></span>
                    <JobStatusBadge status={j.status} />
                  </Row></li>
                ))}</ul>
              )}
            </Card>

            <Card>
              <CardHeader title="Recently accepted" action={<More to="/app/jobs?status=assigned">Assigned jobs</More>} />
              {d.recently_accepted.length === 0 ? <EmptyState icon={CheckCircle2} title="No assignments yet">When a contractor accepts a job you’ll see it here.</EmptyState> : (
                <ul>{d.recently_accepted.map((a: any, i: number) => (
                  <li key={i}><Row to={`/app/jobs/${a.job_id}`}>
                    <Avatar name={a.contractor_name || '?'} size={32} tone="honey" />
                    <span className="min-w-0 flex-1"><span className="block truncate font-medium">{a.contractor_name}</span><span className="block truncate text-[13px] text-muted">{a.title}</span></span>
                    <span className="shrink-0 text-xs text-muted">{timeAgo(a.created_at)}</span>
                  </Row></li>
                ))}</ul>
              )}
            </Card>

            <Card>
              <CardHeader title="Recent messages" description="Replies, your texts and delivery problems" action={<More to="/app/messages">Messages</More>} />
              {d.communications.length === 0 ? <EmptyState icon={MessageSquare} title="No messages yet">Contractor replies and failed deliveries appear here.</EmptyState> : (
                <ul>{d.communications.map((c: any) => (
                  <li key={c.id}><Row to={c.contractor_id ? `/app/messages?contractor=${c.contractor_id}` : '/app/messages'}>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2"><span className="truncate font-medium">{c.contractor_name || 'Unknown number'}</span><span className="shrink-0 text-xs text-faint">{c.direction === 'inbound' ? 'replied' : MESSAGE_KIND_LABELS[c.kind] ?? c.kind}</span></span>
                      <span className="block truncate text-[13px] text-muted">{c.body}</span>
                    </span>
                    {['failed', 'undelivered'].includes(c.status) ? <SmsBadge status={c.status} /> : <span className="shrink-0 text-xs text-muted">{timeAgo(c.created_at)}</span>}
                  </Row></li>
                ))}</ul>
              )}
            </Card>
            </div>
            <div className="min-w-0 space-y-4">
            {can('jobs.write') && <QuickCreate templates={d.templates} />}
            <Card>
              <CardHeader title="Contractor activity" action={<More to="/app/contractors?sort=activity">Contractors</More>} />
              {d.contractor_activity.length === 0 ? <EmptyState icon={Users} title="No activity yet">Responses, onboarding and opt-outs show up here.</EmptyState> : (
                <ul>{d.contractor_activity.map((a: any, i: number) => (
                  <li key={i}><Row to={a.job_id ? `/app/jobs/${a.job_id}` : `/app/contractors/${a.contractor_id}`}>
                    <span className="min-w-0 flex-1"><span className="block truncate text-sm">{a.summary}</span>{(a.job_title || a.contractor_name) && <span className="block truncate text-[13px] text-muted">{a.job_title || a.contractor_name}</span>}</span>
                    <span className="shrink-0 text-xs text-muted">{timeAgo(a.created_at)}</span>
                  </Row></li>
                ))}</ul>
              )}
            </Card>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
