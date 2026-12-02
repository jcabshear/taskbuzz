import { useQuery } from '@tanstack/react-query';
import { BarChart3, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { api, qs } from '../../lib/api';
import { formatSpan, pct, timeAgo, usd } from '../../lib/format';
import { Card, CardHeader, cx, EmptyState, ErrorNote, Field, Input, PageHeader, Segmented, Select, Skeleton, useDebounced } from '../../ui';
import { Info, Metric } from './widgets/Info';

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const daysAgo = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); return iso(d); };
type Preset = '7' | '30' | '90' | 'month' | 'custom';
function presetRange(p: Preset): { from: string; to: string } {
  const to = iso(new Date());
  if (p === 'month') { const d = new Date(); d.setDate(1); return { from: iso(d), to }; }
  return { from: daysAgo(Number(p) - 1), to };
}
const n = (v: unknown) => Number(v ?? 0);
const short = (day: string) => { const [y, m, d] = day.split('-').map(Number) as [number, number, number]; return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' }); };

/** Published vs filled per day (or per week for long ranges). Plain SVG; the same data is in a visually hidden table. */
function DailyChart({ rows, from, to }: { rows: { day: string; published: number; filled: number }[]; from: string; to: string }) {
  const buckets = useMemo(() => {
    const map = new Map(rows.map((r) => [r.day, r]));
    const days: { day: string; published: number; filled: number }[] = [];
    const [fy, fm, fd] = from.split('-').map(Number) as [number, number, number];
    const end = Date.parse(`${to}T12:00:00Z`);
    for (let t = Date.UTC(fy, fm - 1, fd, 12); t <= end && days.length < 400; t += 86400_000) {
      const day = new Date(t).toISOString().slice(0, 10);
      days.push({ day, published: n(map.get(day)?.published), filled: n(map.get(day)?.filled) });
    }
    if (days.length <= 35) return { unit: 'day', items: days.map((d) => ({ ...d, label: short(d.day) })) };
    const weeks: { day: string; published: number; filled: number; label: string }[] = [];
    for (let i = 0; i < days.length; i += 7) {
      const chunk = days.slice(i, i + 7);
      weeks.push({ day: chunk[0]!.day, label: `Week of ${short(chunk[0]!.day)}`, published: chunk.reduce((s, d) => s + d.published, 0), filled: chunk.reduce((s, d) => s + d.filled, 0) });
    }
    return { unit: 'week', items: weeks };
  }, [rows, from, to]);
  const { items } = buckets;
  const max = Math.max(1, ...items.map((i) => i.published));
  const W = 720, H = 180, padL = 28, padB = 22, padT = 8;
  const slot = (W - padL) / items.length;
  const bw = Math.max(2, Math.min(14, slot * 0.36));
  const y = (v: number) => padT + (H - padT - padB) * (1 - v / max);
  const ticks = max >= 4 && max % 2 === 0 ? [0, max / 2, max] : [0, max];
  const every = Math.ceil(items.length / 8);
  return (
    <div>
      <div className="mb-2 flex items-center gap-4 text-xs text-muted">
        <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-honey-400" aria-hidden />Published</span>
        <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-ink" aria-hidden />Filled</span>
        <span className="ml-auto">Per {buckets.unit}</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={`Jobs published and filled per ${buckets.unit}. Data table follows.`}>
        {ticks.map((t) => <g key={t}><line x1={padL} x2={W} y1={y(t)} y2={y(t)} stroke="#e4e4e7" strokeDasharray={t === 0 ? undefined : '3 4'} /><text x={padL - 6} y={y(t) + 4} textAnchor="end" fontSize="11" fill="#71717a">{t}</text></g>)}
        {items.map((it, i) => {
          const cx0 = padL + slot * i + slot / 2;
          return (
            <g key={it.day}>
              <title>{`${it.label}: ${it.published} published, ${it.filled} filled`}</title>
              {it.published > 0 && <rect x={cx0 - bw - 1} y={y(it.published)} width={bw} height={y(0) - y(it.published)} rx="1.5" fill="#f5b82e" />}
              {it.filled > 0 && <rect x={cx0 + 1} y={y(it.filled)} width={bw} height={y(0) - y(it.filled)} rx="1.5" fill="#18181b" />}
              {i % every === 0 && <text x={cx0} y={H - 6} textAnchor="middle" fontSize="11" fill="#71717a">{short(it.day)}</text>}
            </g>
          );
        })}
      </svg>
      <table className="sr-only">
        <caption>Jobs published and filled per {buckets.unit}</caption>
        <thead><tr><th>Period</th><th>Published</th><th>Filled</th></tr></thead>
        <tbody>{items.filter((i) => i.published || i.filled).map((i) => <tr key={i.day}><td>{i.label}</td><td>{i.published}</td><td>{i.filled}</td></tr>)}</tbody>
      </table>
    </div>
  );
}

function ContractorPicker({ value, onChange }: { value: { id: string; name: string } | null; onChange: (v: { id: string; name: string } | null) => void }) {
  const [text, setText] = useState('');
  const dq = useDebounced(text.trim(), 250);
  const q = useQuery({ queryKey: ['contractor-search', dq], queryFn: () => api.get(`/contractors${qs({ q: dq, page_size: 6 })}`), enabled: dq.length >= 2 });
  if (value) return <div className="flex h-11 items-center justify-between gap-2 rounded-md border border-line bg-surface px-3 text-sm shadow-xs sm:h-9"><span className="truncate">{value.name}</span><button aria-label="Clear contractor filter" onClick={() => onChange(null)} className="text-muted hover:text-ink"><X className="size-4" aria-hidden /></button></div>;
  return (
    <div className="relative">
      <Input aria-label="Filter by contractor" placeholder="Search contractor" value={text} onChange={(e) => setText(e.target.value)} />
      {dq.length >= 2 && q.data && (
        <ul className="absolute z-30 mt-1 w-full rounded-lg border border-line bg-surface p-1 shadow-md">
          {q.data.items.length === 0 && <li className="px-2.5 py-2 text-sm text-muted">No contractors found</li>}
          {q.data.items.map((c: any) => { const name = `${c.first_name} ${c.last_name}`.trim() || c.company; return <li key={c.id}><button className="w-full rounded-md px-2.5 py-2 text-left text-sm hover:bg-line-soft" onClick={() => { onChange({ id: c.id, name }); setText(''); }}>{name}</button></li>; })}
        </ul>
      )}
    </div>
  );
}

const Th = ({ children, info, right }: { children: React.ReactNode; info?: string; right?: boolean }) => <th scope="col" className={cx('whitespace-nowrap px-3 py-2 text-xs font-medium text-muted', right ? 'text-right' : 'text-left')}><span className="inline-flex items-center gap-0.5">{children}<Info text={info} align={right ? 'right' : 'left'} /></span></th>;
const Td = ({ children, right, strong }: { children: React.ReactNode; right?: boolean; strong?: boolean }) => <td className={cx('whitespace-nowrap px-3 py-2.5 text-sm', right && 'tabular text-right', strong && 'font-medium')}>{children}</td>;

function Breakdown({ title, rows }: { title: string; rows: any[] }) {
  return (
    <Card pad={false}>
      <div className="px-4 pt-4"><CardHeader title={title} /></div>
      {rows.length === 0 ? <p className="px-4 pb-4 text-sm text-muted">No jobs in this period.</p> : (
        <div className="overflow-x-auto"><table className="w-full">
          <thead className="border-y border-line-soft bg-canvas"><tr><Th>Name</Th><Th right>Jobs</Th><Th right>Filled</Th><Th right>Fill rate</Th></tr></thead>
          <tbody className="divide-y divide-line-soft">{rows.map((r) => <tr key={r.id}><Td strong>{r.name}</Td><Td right>{r.jobs}</Td><Td right>{n(r.filled)}</Td><Td right>{pct(r.jobs ? n(r.filled) / r.jobs : null)}</Td></tr>)}</tbody>
        </table></div>
      )}
    </Card>
  );
}

export default function Analytics() {
  const [preset, setPreset] = useState<Preset>('30');
  const [custom, setCustom] = useState(presetRange('30'));
  const [category, setCategory] = useState(''), [member, setMember] = useState('');
  const [contractor, setContractor] = useState<{ id: string; name: string } | null>(null);
  const range = preset === 'custom' ? custom : presetRange(preset);
  const valid = !!range.from && !!range.to && range.from <= range.to;
  const cats = useQuery({ queryKey: ['categories'], queryFn: () => api.get<any[]>('/categories') });
  const team = useQuery({ queryKey: ['team'], queryFn: () => api.get('/org/team') });
  const q = useQuery({ queryKey: ['analytics', range, category, member, contractor?.id], queryFn: () => api.get(`/insights/analytics${qs({ ...range, category, member, contractor: contractor?.id })}`), enabled: valid, placeholderData: (p) => p });
  const d = q.data, def = d?.definitions ?? {}, j = d?.jobs ?? {}, m = d?.messages ?? {};
  const filtered = !!(category || member || contractor);

  return (
    <>
      <PageHeader title="Analytics" description={d ? `Jobs published ${short(d.range.from)} – ${short(d.range.to)} · ${d.range.timezone.replace(/_/g, ' ')}` : 'How your jobs and contractor network are performing'} />
      <Card className="mb-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="max-w-full overflow-x-auto"><Segmented label="Date range" value={preset} onChange={(v) => { if (v === 'custom') setCustom(range); setPreset(v); }} options={[{ value: '7', label: '7 days' }, { value: '30', label: '30 days' }, { value: '90', label: '90 days' }, { value: 'month', label: 'This month' }, { value: 'custom', label: 'Custom' }]} /></div>
          {preset === 'custom' && <div className="flex gap-2"><Field label="From">{(p) => <Input {...p} type="date" value={custom.from} max={custom.to} onChange={(e) => setCustom((s) => ({ ...s, from: e.target.value }))} />}</Field><Field label="To">{(p) => <Input {...p} type="date" value={custom.to} min={custom.from} onChange={(e) => setCustom((s) => ({ ...s, to: e.target.value }))} />}</Field></div>}
        </div>
        <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
          <Select aria-label="Filter by category" value={category} onChange={(e) => setCategory(e.target.value)}><option value="">All categories</option>{cats.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
          <Select aria-label="Filter by team member" value={member} onChange={(e) => setMember(e.target.value)}><option value="">All team members</option>{team.data?.members.map((t: any) => <option key={t.user_id} value={t.user_id}>{t.name}</option>)}</Select>
          <ContractorPicker value={contractor} onChange={setContractor} />
        </div>
        {filtered && <p className="mt-2 text-xs text-muted">Filters apply to job and contractor numbers. Messaging totals always cover the whole organization. <button className="font-medium text-ink underline" onClick={() => { setCategory(''); setMember(''); setContractor(null); }}>Clear filters</button></p>}
      </Card>

      {!valid && <ErrorNote error="Choose a start date on or before the end date." />}
      {q.error && <ErrorNote error={q.error} retry={() => q.refetch()} />}
      {q.isLoading && <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" role="status" aria-label="Loading analytics">{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-[86px] rounded-lg" />)}</div>}

      {d && (
        <div className={cx('space-y-4 transition-opacity', q.isFetching && 'opacity-60')}>
          <section aria-labelledby="an-jobs">
            <h2 id="an-jobs" className="mb-2 text-sm font-semibold">Jobs</h2>
            {n(j.published) === 0 ? (
              <Card><EmptyState icon={BarChart3} title="No jobs published in this period">{filtered ? 'Try clearing the filters or widening the date range.' : 'Publish a job and its results will show up here.'}{n(j.created) > 0 && ` (${j.created} job${j.created === 1 ? ' was' : 's were'} created but not published.)`}</EmptyState></Card>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                  <Metric label="Published" value={n(j.published)} hint={`${n(j.created)} created`} info={def.published} />
                  <Metric label="Filled" value={n(j.filled)} hint={`${n(j.still_open)} still open`} info="Published jobs that reached their full number of contractors." />
                  <Metric label="Fill rate" value={pct(j.fill_rate)} info={def.fill_rate} />
                  <Metric label="Completed" value={n(j.completed)} info="Published jobs your team marked completed." align="right" />
                  <Metric label="Time to first response" value={formatSpan(j.avg_first_response_ms)} hint="Average" info={def.avg_first_response_ms} />
                  <Metric label="Time to assignment" value={formatSpan(j.avg_assignment_ms)} hint="Average" info={def.avg_assignment_ms} />
                  <Metric label="Unfilled rate" value={pct(j.unfilled_rate)} hint={`${n(j.expired)} expired`} info={def.unfilled_rate} />
                  <Metric label="Cancellation rate" value={pct(j.cancellation_rate)} hint={`${n(j.canceled)} canceled`} info={def.cancellation_rate} align="right" />
                </div>
                <Card className="mt-3"><CardHeader title="Published vs filled" /><DailyChart rows={d.by_day} from={d.range.from} to={d.range.to} /></Card>
                <div className="mt-3 grid grid-cols-1 items-start gap-3 lg:grid-cols-2"><Breakdown title="By category" rows={d.by_category} /><Breakdown title="By team member" rows={d.by_member} /></div>
                {!!d.messages_by_member?.length && (
                  <Card pad={false} className="mt-3">
                    <div className="px-4 pt-4"><CardHeader title="Texts sent, by who sent them" description="Whole organization for this date range. Cost is an estimate, not a bill." /></div>
                    <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-y border-line-soft text-left text-xs text-muted"><th className="px-4 py-2 font-medium">Sent by</th><th className="px-4 py-2 text-right font-medium">Texts</th><th className="px-4 py-2 text-right font-medium">Segments</th><th className="px-4 py-2 text-right font-medium">Est. cost</th></tr></thead>
                      <tbody>{d.messages_by_member.map((r: any) => <tr key={r.name} className="border-b border-line-soft last:border-0"><td className="px-4 py-2.5">{r.name}</td><td className="tabular px-4 py-2.5 text-right">{r.messages}</td><td className="tabular px-4 py-2.5 text-right">{r.segments}</td><td className="tabular px-4 py-2.5 text-right">{usd(r.est_cost_micros)}</td></tr>)}</tbody></table></div>
                  </Card>
                )}
              </>
            )}
          </section>

          {d.contractors.length > 0 && (
            <section aria-labelledby="an-con">
              <Card pad={false}>
                <div className="px-4 pt-4"><h2 id="an-con" className="text-sm font-semibold">Contractors</h2><p className="mb-3 mt-0.5 text-[13px] text-muted">Use this to understand who is reachable and responsive. Declining is a normal, useful response — it tells you quickly to look elsewhere.</p></div>
                <div className="overflow-x-auto"><table className="w-full">
                  <thead className="border-y border-line-soft bg-canvas"><tr>
                    <Th>Contractor</Th><Th right info="Job opportunities texted to this contractor in the period.">Received</Th><Th right>Accepted</Th><Th right>Declined</Th>
                    <Th right info={def.response_rate}>Response rate</Th><Th right info="Average time from the invitation to their answer.">Avg response</Th>
                    <Th right>Completed</Th><Th right info="Assignments the contractor gave back after accepting.">Withdrawn</Th><Th right>Last active</Th>
                  </tr></thead>
                  <tbody className="divide-y divide-line-soft">{d.contractors.map((c: any) => (
                    <tr key={c.id}><Td strong><Link to={`/app/contractors/${c.id}`} className="text-ink no-underline hover:underline">{c.name || '—'}</Link></Td>
                      <Td right>{c.received}</Td><Td right>{n(c.accepted)}</Td><Td right>{n(c.declined)}</Td><Td right>{pct(c.response_rate)}</Td><Td right>{formatSpan(c.avg_response_ms)}</Td><Td right>{n(c.completed)}</Td><Td right>{n(c.withdrawn)}</Td><Td right>{timeAgo(c.last_active_at)}</Td></tr>
                  ))}</tbody>
                </table></div>
              </Card>
            </section>
          )}

          <section aria-labelledby="an-msg">
            <h2 id="an-msg" className="mb-2 text-sm font-semibold">Messaging <span className="font-normal text-muted">· all messages in this period</span></h2>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Metric label="Sent" value={n(m.sent)} hint={`${n(m.segments)} segments`} info="Texts accepted by the carrier network. Long texts use more than one segment." />
              <Metric label="Delivered" value={n(m.delivered)} hint={n(m.sent) ? `${pct(n(m.delivered) / n(m.sent))} of sent` : undefined} info="Texts confirmed delivered to the handset." />
              <Metric label="Failed" value={n(m.failed)} hint={`${n(m.not_sent)} not sent`} info="Failed or undelivered after sending. “Not sent” were stopped before sending: no consent, opted out, or the job was already filled or canceled." />
              <Metric label="Opt-outs" value={n(m.opt_outs)} hint={`${n(m.received)} texts received`} info="Contractors who replied STOP in this period." align="right" />
              <Metric label="Estimated cost" value={usd(n(m.est_cost_micros))} hint="Estimate" info={def.est_cost} />
              <Metric label="Actual cost" value={n(m.actual_cost_count) ? usd(n(m.actual_cost_micros)) : '—'} hint={`Reported by Twilio so far (${n(m.actual_cost_count)} of ${n(m.sent)} messages priced)`} info={def.actual_cost} />
            </div>
          </section>
          <p className="text-xs text-muted">Looking for raw data? <Link to="/app/settings" className="text-ink-soft">Export your organization’s data</Link> from Settings.</p>
        </div>
      )}
    </>
  );
}
