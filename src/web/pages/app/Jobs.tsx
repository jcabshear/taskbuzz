import { useQuery } from '@tanstack/react-query';
import { Briefcase, CalendarDays, ChevronLeft, ChevronRight, List, MapPin, Plus, Search, Users } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api, qs } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { formatComp, formatMoney, todayISO, whenShort } from '../../lib/format';
import { Button, Card, cx, EmptyState, ErrorNote, Input, JobStatusBadge, PageHeader, Pagination, Segmented, Select, SkeletonRows, Tabs, useDebounced } from '../../ui';

const TABS = [
  { value: 'active', label: 'Active' }, { value: 'awaiting', label: 'Open' }, { value: 'assigned', label: 'Assigned' }, { value: 'upcoming', label: 'Upcoming' },
  { value: 'attention', label: 'Needs attention' }, { value: 'draft', label: 'Drafts' }, { value: 'completed', label: 'Completed' }, { value: 'closed', label: 'Closed' },
];

export interface JobItem {
  id: string; title: string; reference?: string; status: string; mode: string; urgency: string; city: string; region: string; schedule_type: string; scheduled_date: string | null; scheduled_time: string | null;
  scheduled_end_date: string | null; comp_type: string; comp_amount_cents: number | null; positions_needed: number; filled_count: number; recipient_count: number; response_count: number;
  interest_count: number; agreed_quote_cents?: number | null; categories: { id: string; name: string }[]; assigned: { id: string; name: string; status: string }[]; assignee_name: string | null;
}

/** One line that tells you where a job stands without opening it. */
export function jobProgress(j: JobItem): string {
  if (j.status === 'draft') return 'Not sent yet';
  if (j.assigned.length) return j.assigned.map((a) => a.name).join(', ') + (j.positions_needed > 1 ? ` · ${j.filled_count}/${j.positions_needed}` : '');
  if (j.status === 'open' || j.status === 'partially_filled') return j.mode === 'manual' && j.interest_count ? `${j.interest_count} interested · choose one` : `${j.response_count} of ${j.recipient_count} responded`;
  return `${j.recipient_count} invited`;
}

function JobRow({ j }: { j: JobItem }) {
  return (
    <Link to={`/app/jobs/${j.id}`} className="flex items-center gap-3 px-4 py-3.5 text-ink no-underline transition-colors hover:bg-canvas sm:gap-4">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2"><span className="truncate text-[15px] font-medium">{j.title}</span>{j.reference && <span className="shrink-0 rounded bg-line-soft px-1.5 py-0.5 text-[11px] font-medium text-ink-soft">{j.reference}</span>}{j.urgency === 'urgent' && <span className="shrink-0 rounded-full bg-danger-soft px-1.5 py-0.5 text-[10px] font-semibold uppercase text-danger">Urgent</span>}</div>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[13px] text-muted">
          <span>{whenShort(j)}</span>
          {(j.city || j.region) && <span className="inline-flex items-center gap-1"><MapPin className="size-3" aria-hidden />{[j.city, j.region].filter(Boolean).join(', ')}</span>}
          <span className="hidden sm:inline">{j.agreed_quote_cents != null ? `${formatMoney(j.agreed_quote_cents)} (quote)` : formatComp(j.comp_type, j.comp_amount_cents)}</span>
        </div>
        <div className="mt-1 flex items-center gap-1.5 text-[13px] text-ink-soft sm:hidden"><Users className="size-3.5 text-faint" aria-hidden />{jobProgress(j)}</div>
      </div>
      <div className="hidden w-56 shrink-0 items-center gap-1.5 truncate text-[13px] text-ink-soft sm:flex"><Users className="size-3.5 shrink-0 text-faint" aria-hidden /><span className="truncate">{jobProgress(j)}</span></div>
      <div className="shrink-0"><JobStatusBadge status={j.status} /></div>
    </Link>
  );
}

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function Calendar() {
  const [cursor, setCursor] = useState(() => { const n = new Date(); return new Date(n.getFullYear(), n.getMonth(), 1); });
  const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1 - cursor.getDay());
  const days = useMemo(() => Array.from({ length: 42 }, (_, i) => new Date(first.getFullYear(), first.getMonth(), first.getDate() + i)), [first.getTime()]); // eslint-disable-line react-hooks/exhaustive-deps
  const q = useQuery({ queryKey: ['jobs', 'calendar', iso(days[0]!)], queryFn: () => api.get<{ items: JobItem[] }>(`/jobs${qs({ from: iso(days[0]!), to: iso(days[41]!) })}`) });
  const byDay = useMemo(() => {
    const m = new Map<string, JobItem[]>();
    for (const j of q.data?.items ?? []) {
      if (!j.scheduled_date || j.status === 'canceled' || j.status === 'draft') continue; // drafts are not commitments
      const end = j.scheduled_end_date ?? j.scheduled_date;
      for (const d of days) { const k = iso(d); if (k >= j.scheduled_date && k <= end) m.set(k, [...(m.get(k) ?? []), j]); }
    }
    return m;
  }, [q.data, days]);
  const today = todayISO();
  const tone = (s: string) => ({ open: 'bg-honey-100 text-honey-800', partially_filled: 'bg-warning-soft text-warning', assigned: 'bg-success-soft text-success', in_progress: 'bg-info-soft text-info', completed: 'bg-line-soft text-muted', expired: 'bg-danger-soft text-danger', draft: 'bg-line-soft text-muted' }[s] ?? 'bg-line-soft text-muted');
  const month = cursor.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  const agenda = days.filter((d) => d.getMonth() === cursor.getMonth() && byDay.has(iso(d)));

  return (
    <Card pad={false}>
      <div className="flex items-center justify-between border-b border-line-soft px-4 py-3">
        <h2 className="text-sm font-semibold" aria-live="polite">{month}</h2>
        <div className="flex items-center gap-1">
          <Button size="sm" onClick={() => { const n = new Date(); setCursor(new Date(n.getFullYear(), n.getMonth(), 1)); }}>Today</Button>
          <Button size="sm" variant="ghost" icon={ChevronLeft} aria-label="Previous month" onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1))} />
          <Button size="sm" variant="ghost" icon={ChevronRight} aria-label="Next month" onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1))} />
        </div>
      </div>
      {q.error && <div className="p-4"><ErrorNote error={q.error} retry={() => q.refetch()} /></div>}
      {/* Month grid on larger screens */}
      <div className="hidden sm:block" role="grid" aria-label={month}>
        <div className="grid grid-cols-7 border-b border-line-soft text-center text-[11px] font-medium uppercase tracking-wide text-faint" role="row">{['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => <div key={d} role="columnheader" className="py-2">{d}</div>)}</div>
        <div className="grid grid-cols-7">
          {days.map((d) => {
            const k = iso(d), list = byDay.get(k) ?? [], out = d.getMonth() !== cursor.getMonth();
            return (
              <div key={k} role="gridcell" className={cx('min-h-[104px] border-b border-r border-line-soft p-1.5 [&:nth-child(7n)]:border-r-0', out && 'bg-canvas/60')}>
                <div className={cx('mb-1 flex size-6 items-center justify-center rounded-full text-xs tabular', k === today ? 'bg-ink font-semibold text-white' : out ? 'text-faint' : 'text-ink-soft')}>{d.getDate()}</div>
                <div className="space-y-1">
                  {list.slice(0, 3).map((j) => <Link key={j.id} to={`/app/jobs/${j.id}`} title={`${j.title} — ${jobProgress(j)}`} className={cx('block truncate rounded px-1.5 py-0.5 text-[11px] font-medium no-underline', tone(j.status))}>{j.scheduled_time && j.schedule_type === 'specific' ? `${whenShort(j).split(' · ')[1] ?? ''} ` : ''}{j.reference ? `${j.reference} · ` : ''}{j.title}</Link>)}
                  {list.length > 3 && <span className="block px-1.5 text-[11px] text-muted">+{list.length - 3} more</span>}
                </div>
              </div>
            );
          })}
        </div>
      </div>
      {/* Agenda on phones: a month grid is unreadable at 390px */}
      <div className="sm:hidden">
        {q.isLoading ? <SkeletonRows rows={4} /> : agenda.length === 0 ? <p className="px-4 py-10 text-center text-sm text-muted">No scheduled jobs this month.</p> : agenda.map((d) => (
          <div key={iso(d)} className="border-b border-line-soft px-4 py-3 last:border-0">
            <p className={cx('mb-1.5 text-xs font-semibold uppercase tracking-wide', iso(d) === today ? 'text-honey-700' : 'text-muted')}>{d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}{iso(d) === today && ' · Today'}</p>
            <div className="space-y-1.5">{byDay.get(iso(d))!.map((j) => <Link key={j.id} to={`/app/jobs/${j.id}`} className="flex items-center justify-between gap-2 rounded-md border border-line px-3 py-2 text-sm text-ink no-underline"><span className="min-w-0"><span className="block truncate font-medium">{j.reference ? `${j.reference} · ` : ''}{j.title}</span><span className="block truncate text-xs text-muted">{jobProgress(j)}</span></span><JobStatusBadge status={j.status} /></Link>)}</div>
          </div>
        ))}
      </div>
    </Card>
  );
}

export default function Jobs() {
  const { can } = useAuth();
  const [sp, setSp] = useSearchParams();
  const view = sp.get('view') === 'calendar' ? 'calendar' : 'list';
  const status = sp.get('status') ?? 'active';
  const [search, setSearch] = useState(sp.get('q') ?? '');
  const q = useDebounced(search);
  const page = Number(sp.get('page') ?? 1);
  const category = sp.get('category') ?? '', assignee = sp.get('assignee') ?? '';
  const patch = (o: Record<string, string | null>) => { const n = new URLSearchParams(sp); for (const [k, v] of Object.entries(o)) v ? n.set(k, v) : n.delete(k); if (!('page' in o)) n.delete('page'); setSp(n, { replace: true }); };
  const cats = useQuery({ queryKey: ['categories'], queryFn: () => api.get<{ id: string; name: string }[]>('/categories') });
  const jobs = useQuery({
    queryKey: ['jobs', status, q, category, assignee, page],
    queryFn: () => api.get<{ items: JobItem[]; total: number; page_size: number }>(`/jobs${qs({ status, q, category, assignee, page })}`),
    enabled: view === 'list', placeholderData: (p) => p, refetchInterval: 6000,
  });
  const drafts = useQuery({ queryKey: ['jobs', 'draft-count'], queryFn: () => api.get<{ total: number }>('/jobs?status=draft&page_size=1'), refetchInterval: 30_000 });
  const filtered = !!(q || category || assignee);

  return (
    <div>
      <PageHeader title="Jobs" actions={<>
        <Segmented label="View" value={view} onChange={(v) => patch({ view: v === 'list' ? null : v })} options={[{ value: 'list', label: <span className="inline-flex items-center gap-1.5"><List className="size-3.5" aria-hidden />List</span> }, { value: 'calendar', label: <span className="inline-flex items-center gap-1.5"><CalendarDays className="size-3.5" aria-hidden />Calendar</span> }]} />
        {can('jobs.write') && <span className="hidden md:block"><Button variant="primary" icon={Plus} to="/app/jobs/new">Create job</Button></span>}
      </>} />
      {view === 'calendar' ? <Calendar /> : (
        <>
          <Tabs value={status} onChange={(v) => patch({ status: v === 'active' ? null : v })} tabs={TABS.map((t) => (t.value === 'draft' && drafts.data?.total ? { ...t, count: drafts.data.total } : t))} />
          {status === 'active' && !!drafts.data?.total && <p className="mt-3 text-[13px] text-muted">You have {drafts.data.total} unsent draft{drafts.data.total === 1 ? '' : 's'}. <button className="font-medium text-ink underline" onClick={() => patch({ status: 'draft' })}>View drafts</button></p>}
          <div className="my-3 flex flex-wrap gap-2">
            <div className="relative min-w-0 flex-1 basis-56"><Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" aria-hidden /><Input aria-label="Search jobs" className="pl-9" placeholder="Search title or address" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
            <div className="w-44"><Select aria-label="Category" value={category} onChange={(e) => patch({ category: e.target.value || null })}><option value="">All categories</option>{cats.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></div>
            <div className="w-36"><Select aria-label="Team member" value={assignee} onChange={(e) => patch({ assignee: e.target.value || null })}><option value="">Everyone’s</option><option value="me">Mine</option></Select></div>
          </div>
          <Card pad={false}>
            {jobs.error ? <div className="p-4"><ErrorNote error={jobs.error} retry={() => jobs.refetch()} /></div>
              : jobs.isLoading ? <SkeletonRows />
              : jobs.data!.items.length === 0 ? (
                <EmptyState icon={Briefcase} title={filtered ? 'No jobs match those filters' : status === 'attention' ? 'Nothing needs your attention' : status === 'active' ? 'No active jobs' : 'Nothing here yet'}
                  action={can('jobs.write') && !filtered && ['active', 'awaiting', 'draft'].includes(status) ? <Button variant="primary" icon={Plus} to="/app/jobs/new">Create a job</Button> : undefined}>
                  {filtered ? 'Try a different search or clear the filters.' : status === 'attention' ? 'Unfilled jobs, withdrawals and pending reconfirmations show up here.' : 'Create a job and send it to your contractors in under a minute.'}
                </EmptyState>
              ) : <div className={cx('divide-y divide-line-soft', jobs.isPlaceholderData && 'opacity-60')}>{jobs.data!.items.map((j) => <JobRow key={j.id} j={j} />)}</div>}
            {jobs.data && <Pagination page={page} pageSize={jobs.data.page_size} total={jobs.data.total} onPage={(p) => patch({ page: String(p) })} />}
          </Card>
        </>
      )}
    </div>
  );
}
