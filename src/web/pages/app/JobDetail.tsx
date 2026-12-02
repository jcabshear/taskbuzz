import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlarmClock, Archive, BellRing, Check, CircleDollarSign, Clock, Copy, EyeOff, FileText, History, KeyRound, LifeBuoy, MapPin, MessageSquare, MoreHorizontal, Paperclip, Pencil, Play, RotateCcw, Save, Send, UserCheck, UserMinus, UserPlus, Users, XCircle } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { JOB_MODE_LABELS, MESSAGE_KIND_LABELS } from '../../../shared/constants';
import { api, ApiError, errorMessage } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { formatComp, formatDateTime, formatDuration, formatMoney, formatPhone, timeAgo } from '../../lib/format';
import { Avatar, Badge, BeeMark, Button, Card, CardHeader, Checkbox, Confirm, cx, EmptyState, ErrorNote, Field, Input, JobStatusBadge, Menu, MenuItem, Modal, Notice, PageHeader, ResponseBadge, Skeleton, SmsBadge, Tabs, useToast } from '../../ui';
import { DispatchPreview, RecipientPicker, type Preview, type Spec } from './jobs/RecipientPicker';

const SKIP_REASON: Record<string, string> = { no_consent: 'No SMS consent', opted_out: 'Opted out', contractor_archived: 'Archived', phone_changed: 'Phone changed', organization_inactive: 'Organization inactive', job_assigned: 'Job was filled first', job_canceled: 'Job was canceled', job_expired: 'Job expired', invitation_revoked: 'Invitation revoked' };

/** Brief celebration after dispatch: the signal fans out from the hive. Purely decorative. */
function SentBanner({ count, deferred, manual, onDone }: { count: number; deferred: number | null; manual?: boolean; onDone: () => void }) {
  useEffect(() => { const t = setTimeout(onDone, 9000); return () => clearTimeout(t); }, [onDone]);
  return (
    <div role="status" className="relative mb-5 flex animate-rise items-center gap-4 overflow-hidden rounded-lg border border-honey-300 bg-honey-50 px-4 py-3.5">
      <span className="relative flex size-11 shrink-0 items-center justify-center">
        <span className="absolute inset-0 rounded-full bg-honey-400/50" style={{ animation: 'var(--animate-ping-slow)' }} aria-hidden />
        <span className="relative" style={{ animation: 'var(--animate-buzz)' }}><BeeMark size={34} animated /></span>
      </span>
      <div className="min-w-0">
        <p className="font-semibold text-ink">{deferred ? `Scheduled for ${count} contractor${count === 1 ? '' : 's'}` : `On its way to ${count} contractor${count === 1 ? '' : 's'}`}</p>
        <p className="text-[13px] text-ink-soft">{deferred ? `It’s quiet hours — texts go out at ${new Date(deferred).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}.` : manual ? 'You’ll get an email when someone is interested or sends a quote. This page updates live.' : 'You’ll get an email the moment someone accepts. This page updates live.'}</p>
      </div>
    </div>
  );
}

function Row({ icon: Icon, label, children }: { icon: typeof Clock; label: string; children: ReactNode }) {
  return <div className="flex gap-3 py-2.5"><Icon className="mt-0.5 size-4 shrink-0 text-faint" aria-hidden /><div className="min-w-0"><dt className="text-xs text-muted">{label}</dt><dd className="text-sm text-ink">{children}</dd></div></div>;
}

export default function JobDetail() {
  const { id } = useParams();
  const [sp, setSp] = useSearchParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const { can, me } = useAuth();
  const write = can('jobs.write');
  const [tab, setTab] = useState<'responses' | 'messages' | 'activity' | 'details'>('responses');
  const [modal, setModal] = useState<null | 'cancel' | 'more' | 'assign' | 'template' | 'complete' | 'reopen'>(null);
  const [unassign, setUnassign] = useState<any>(null);
  const [reason, setReason] = useState('');

  const q = useQuery({
    queryKey: ['job', id], queryFn: () => api.get(`/jobs/${id}`),
    // Live while contractors may be responding.
    refetchInterval: (query) => (['open', 'partially_filled'].includes(query.state.data?.status) ? 4000 : ['assigned', 'in_progress'].includes(query.state.data?.status) ? 20_000 : false),
  });
  const j = q.data;
  const [sentInfo, setSentInfo] = useState<{ n: number; deferred: number | null } | null>(() => (Number(sp.get('sent')) > 0 ? { n: Number(sp.get('sent')), deferred: sp.get('deferred') ? Number(sp.get('deferred')) : null } : null));
  useEffect(() => { if (sp.get('sent')) setSp({}, { replace: true }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (j?.title) document.title = `${j.title} · Jobs`; }, [j?.title]);
  const done = (msg?: string) => () => { qc.invalidateQueries({ queryKey: ['job', id] }); qc.invalidateQueries({ queryKey: ['jobs'] }); qc.invalidateQueries({ queryKey: ['dashboard'] }); setModal(null); if (msg) toast(msg); };
  const fail = (e: unknown) => toast(errorMessage(e), 'error');
  const post = (path: string, body: unknown = {}) => api.post(`/jobs/${id}${path}`, body);

  const cancel = useMutation({ mutationFn: () => post('/cancel', { reason }), onSuccess: done('Job canceled'), onError: fail });
  const reopen = useMutation({ mutationFn: () => post('/reopen'), onSuccess: done('Job reopened'), onError: fail });
  const remind = useMutation({ mutationFn: () => post('/remind'), onSuccess: (r: any) => done(`Reminder sent to ${r.reminded} contractor${r.reminded === 1 ? '' : 's'}`)(), onError: fail });
  const setStatus = useMutation({ mutationFn: (status: string) => post('/status', { status }), onSuccess: done(), onError: fail });
  const archive = useMutation({ mutationFn: (archived: boolean) => post('/archive', { archived }), onSuccess: done('Updated'), onError: fail });
  const duplicate = useMutation({ mutationFn: () => post('/duplicate'), onSuccess: (r: any) => { toast('Duplicated as a draft'); nav(`/app/jobs/${r.id}/edit`); }, onError: fail });
  const remove = useMutation({ mutationFn: () => api.del(`/jobs/${id}`), onSuccess: () => { qc.invalidateQueries({ queryKey: ['jobs'] }); nav('/app/jobs?status=draft'); }, onError: fail });
  const assign = useMutation({ mutationFn: (v: { contractor_id: string; source: string }) => post('/assign', v), onSuccess: done('Contractor assigned'), onError: fail });
  const cancelAssignment = useMutation({ mutationFn: (v: { aid: string; reason: string; notify: boolean }) => post(`/assignments/${v.aid}/cancel`, { reason: v.reason, notify: v.notify }), onSuccess: () => { setUnassign(null); done('Removed from the job. It’s open again.')(); }, onError: fail });
  const offer = useMutation({ mutationFn: (which: 'next' | 'all') => post('/backups/offer', { which }), onSuccess: (r: any) => done(`Offered to ${r.contacted} backup contractor${r.contacted === 1 ? '' : 's'}`)(), onError: fail });
  const saveTemplate = useMutation({
    mutationFn: (name: string) => api.post('/templates', { name, data: { title: j.title, description: j.description, special_instructions: j.special_instructions, required_specialties: j.required_specialties, duration_minutes: j.duration_minutes, comp_type: j.comp_type, comp_amount_cents: j.comp_amount_cents, mode: j.mode, positions_needed: j.positions_needed, category_ids: j.categories.map((c: any) => c.id), recipient_spec: j.recipient_spec?.type ? j.recipient_spec : null, urgency: j.urgency, allow_backups: !!j.allow_backups } }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['templates'] }); setModal(null); toast('Saved as a template'); }, onError: fail,
  });

  // A job that does not exist (or belongs to someone else) will not appear on retry: offer the way back instead.
  if (q.error instanceof ApiError && q.error.status === 404) return <Card><EmptyState icon={Send} title="We couldn’t find that job" action={<Button variant="primary" to="/app/jobs">Back to jobs</Button>}>It may have been deleted, or the link is wrong.</EmptyState></Card>;
  if (q.error) return <ErrorNote error={q.error} retry={() => q.refetch()} />;
  if (!j) return <div className="space-y-4"><Skeleton className="h-8 w-64" /><Skeleton className="h-28" /><Skeleton className="h-72" /></div>;

  const open = ['open', 'partially_filled'].includes(j.status);
  const agreedQuote: number | null = j.positions_needed !== 1 ? null : j.recipients.find((r: any) => r.quote_amount_cents != null && j.assignments.some((a: any) => a.status !== 'canceled' && a.contractor_id === r.contractor_id))?.quote_amount_cents ?? null;
  const live = j.assignments.filter((a: any) => a.status !== 'canceled');
  const invited = j.recipients.filter((r: any) => r.wave > 0 || r.response_status !== 'pending');
  const backups = j.recipients.filter((r: any) => r.response_status === 'backup');
  const pending = j.recipients.filter((r: any) => r.response_status === 'pending' && r.wave > 0).length;
  const candidates = j.recipients.filter((r: any) => ['interested', 'quote_submitted'].includes(r.response_status));
  const withdrawn = j.assignments.some((a: any) => a.status === 'canceled' && a.canceled_by === 'contractor');
  const unverified = !!me?.user && !me.user.email_verified;

  // Completing a job whose time has not come yet is usually a slip: ask first.
  const complete = () => (j.scheduled_at && j.scheduled_at > Date.now() ? setModal('complete') : setStatus.mutate('completed'));
  const primary = (() => {
    if (!write) return null;
    if (j.status === 'draft') return <Button variant="primary" icon={Send} to={`/app/jobs/${j.id}/edit`}>Review & send</Button>;
    if (open) return <Button variant="primary" icon={UserPlus} onClick={() => setModal('more')}>Send to more</Button>;
    if (j.status === 'assigned') return <><Button icon={Play} loading={setStatus.isPending && setStatus.variables === 'in_progress'} onClick={() => setStatus.mutate('in_progress')}>Mark in progress</Button><Button variant="primary" icon={Check} onClick={complete}>Mark completed</Button></>;
    if (j.status === 'in_progress') return <Button variant="primary" icon={Check} loading={setStatus.isPending} onClick={complete}>Mark completed</Button>;
    if (['canceled', 'expired'].includes(j.status)) return <Button variant="primary" icon={RotateCcw} onClick={() => setModal('reopen')}>Reopen</Button>;
    return null;
  })();

  return (
    <div>
      {sentInfo && <SentBanner count={sentInfo.n} deferred={sentInfo.deferred} manual={j.mode === 'manual'} onDone={() => setSentInfo(null)} />}
      <PageHeader back={{ to: '/app/jobs', label: 'Jobs' }}
        title={<span className="flex flex-wrap items-center gap-2.5">{j.title}{j.reference && <span className="rounded bg-line-soft px-2 py-0.5 text-xs font-medium text-ink-soft">{j.reference}</span>}<JobStatusBadge status={j.status} />{j.urgency === 'urgent' && <Badge tone="red">Urgent</Badge>}{j.archived_at && <Badge>Archived</Badge>}</span>}
        description={<span className="flex flex-wrap gap-x-4 gap-y-0.5"><span>{j.when_text}</span>{(j.city || j.region) && <span>{[j.city, j.region].filter(Boolean).join(', ')}</span>}<span>{agreedQuote != null ? `${formatMoney(agreedQuote)} (accepted quote)` : formatComp(j.comp_type, j.comp_amount_cents)}</span></span>}
        actions={<>
          {primary}
          {write && (
            <Menu trigger={(p) => <Button {...p} icon={MoreHorizontal} aria-label="More actions" />}>
              {(close) => (
                <div onClick={close}>
                  {!['completed', 'canceled'].includes(j.status) && <MenuItem icon={Pencil} to={`/app/jobs/${j.id}/edit`}>Edit job</MenuItem>}
                  {open && pending > 0 && <MenuItem icon={BellRing} onClick={() => remind.mutate()} disabled={unverified}>Send reminder ({pending})</MenuItem>}
                  {open && <MenuItem icon={UserCheck} onClick={() => setModal('assign')}>Assign manually</MenuItem>}
                  {j.status === 'partially_filled' && live.length > 0 && <MenuItem icon={Check} onClick={complete}>Mark completed</MenuItem>}
                  {['in_progress', 'completed'].includes(j.status) && <MenuItem icon={RotateCcw} onClick={() => setStatus.mutate('assigned')}>Move back to assigned</MenuItem>}
                  <MenuItem icon={Copy} onClick={() => duplicate.mutate()}>Duplicate</MenuItem>
                  <MenuItem icon={Save} onClick={() => setModal('template')}>Save as template</MenuItem>
                  {['completed', 'canceled', 'expired'].includes(j.status) && <MenuItem icon={Archive} onClick={() => archive.mutate(!j.archived_at)}>{j.archived_at ? 'Unarchive' : 'Archive'}</MenuItem>}
                  {j.status === 'draft' && <MenuItem icon={XCircle} danger onClick={() => remove.mutate()}>Delete draft</MenuItem>}
                  {!['draft', 'completed', 'canceled'].includes(j.status) && <><div className="my-1 border-t border-line-soft" /><MenuItem icon={XCircle} danger onClick={() => { setReason(''); setModal('cancel'); }}>Cancel job</MenuItem></>}
                </div>
              )}
            </Menu>
          )}
        </>} />

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 space-y-5">
          {/* What needs doing right now */}
          {open && withdrawn && <Notice tone="red" icon={LifeBuoy}>A contractor withdrew, so this job is open again.{backups.length > 0 ? ` ${backups.length} contractor${backups.length === 1 ? ' is' : 's are'} on the backup list.` : ' Send it to more contractors or assign someone manually.'}</Notice>}
          {j.status !== 'completed' && live.some((a: any) => a.contractor_archived_at || a.sms_consent !== 'granted') && <Notice tone="red" icon={LifeBuoy}>An assigned contractor has been archived or has opted out of texts, so they won’t get reminders or updates about this job. Contact them directly or assign someone else.</Notice>}
          {live.some((a: any) => a.status === 'needs_reconfirmation') && <Notice icon={AlarmClock}>Waiting for the contractor to confirm the updated details. They’ve been texted.</Notice>}
          {j.status === 'expired' && <Notice tone="red" icon={AlarmClock}>This job expired without being filled. Reopen it to accept responses again, or duplicate it with a new date.</Notice>}
          {j.status === 'canceled' && j.cancel_reason && <Notice tone="red">Canceled: {j.cancel_reason}</Notice>}

          {/* Assignment */}
          {j.status !== 'draft' && (
            <Card>
              <CardHeader title={j.positions_needed > 1 ? `Assigned · ${j.filled_count} of ${j.positions_needed}` : 'Assigned contractor'} />
              {live.length === 0 ? (
                <p className="text-sm text-muted">{open ? (j.mode === 'manual' ? 'Nobody selected yet. Choose from the contractors who responded below.' : `Waiting for a contractor to accept. ${pending} ${pending === 1 ? 'has' : 'have'} not responded yet.`) : 'No one is assigned.'}</p>
              ) : (
                <ul className="divide-y divide-line-soft">
                  {live.map((a: any) => (
                    <li key={a.id} className="flex flex-wrap items-center gap-3 py-2.5 first:pt-0 last:pb-0">
                      <Avatar name={a.name} tone="honey" />
                      <div className="min-w-0 flex-1">
                        <Link to={`/app/contractors/${a.contractor_id}`} className="block text-sm font-semibold text-ink no-underline hover:underline">{a.name}</Link>
                        <p className="text-[13px] text-muted">{a.phone ? formatPhone(a.phone) : a.company} · {a.source === 'contractor_accept' ? 'accepted' : a.source === 'staff_selected' ? 'selected' : 'recorded'} {timeAgo(a.created_at)}</p>
                      </div>
                      {a.status === 'needs_reconfirmation' && <Badge tone="amber">Awaiting reconfirmation</Badge>}
                      {a.contractor_archived_at && <Badge tone="red">Archived</Badge>}
                      {!a.contractor_archived_at && a.sms_consent !== 'granted' && j.status !== 'completed' && <Badge tone="red">Can’t be texted</Badge>}
                      {a.status === 'completed' && <Badge tone="green">Completed</Badge>}
                      <span className="flex gap-1">
                        <Button size="sm" variant="ghost" icon={MessageSquare} to={`/app/messages?contractor=${a.contractor_id}`}>Message</Button>
                        {write && j.status !== 'completed' && <Button size="sm" variant="ghost" icon={UserMinus} onClick={() => setUnassign(a)}>Remove</Button>}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}

          {/* Backups */}
          {backups.length > 0 && (
            <Card>
              <CardHeader title={`Backup list · ${backups.length}`} description={open ? 'Nobody is assigned automatically — a backup must still accept.' : 'Ready if the assigned contractor cancels.'}
                action={write && open ? <span className="flex gap-2"><Button size="sm" loading={offer.isPending} disabled={unverified} onClick={() => offer.mutate('next')}>Contact next</Button><Button size="sm" variant="dark" loading={offer.isPending} disabled={unverified} onClick={() => offer.mutate('all')}>Offer to all</Button></span> : undefined} />
              <ol className="space-y-1.5">{backups.map((r: any, i: number) => <li key={r.id} className="flex items-center gap-2.5 text-sm"><span className="tabular flex size-5 items-center justify-center rounded-full bg-line-soft text-[11px] font-semibold text-muted">{i + 1}</span><Link to={`/app/contractors/${r.contractor_id}`} className="font-medium text-ink no-underline hover:underline">{r.name}</Link><span className="text-xs text-muted">joined {timeAgo(r.responded_at)}</span></li>)}</ol>
            </Card>
          )}

          {j.status === 'draft' ? (
            <Card><EmptyState icon={Send} title="This job hasn’t been sent" action={write ? <Button variant="primary" icon={Send} to={`/app/jobs/${j.id}/edit`}>Review & send</Button> : undefined}>It’s saved as a draft. Choose who should receive it and send it when you’re ready.</EmptyState></Card>
          ) : (
            <Card pad={false}>
              <div className="px-4 pt-1 sm:px-5"><Tabs value={tab} onChange={setTab} tabs={[{ value: 'responses', label: 'Responses', count: invited.length }, { value: 'messages', label: 'Messages', count: j.messages.length }, { value: 'activity', label: 'Activity' }, { value: 'details', label: 'Details' }]} /></div>

              {tab === 'responses' && (
                <div>
                  {j.mode === 'manual' && open && candidates.length > 0 && <p className="border-b border-line-soft bg-info-soft px-4 py-2.5 text-[13px] text-info sm:px-5">{candidates.length} contractor{candidates.length === 1 ? ' is' : 's are'} waiting to hear back. Select one to assign the job.</p>}
                  {invited.length === 0 ? <p className="px-5 py-10 text-center text-sm text-muted">Nobody has been invited.</p> : (
                    <ul className="divide-y divide-line-soft">
                      {invited.map((r: any) => {
                        const canSelect = write && open && !live.some((a: any) => a.contractor_id === r.contractor_id) && (j.mode === 'manual' ? ['interested', 'quote_submitted'].includes(r.response_status) : false);
                        return (
                          <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-3 sm:px-5">
                            <Avatar name={r.name} size={32} />
                            <div className="min-w-0 flex-1 basis-40">
                              <Link to={`/app/contractors/${r.contractor_id}`} className="block truncate text-sm font-medium text-ink no-underline hover:underline">{r.name || r.company}</Link>
                              <p className="truncate text-xs text-muted">
                                {r.responded_at ? `Responded ${timeAgo(r.responded_at)}` : r.first_viewed_at ? `Opened ${timeAgo(r.first_viewed_at)}` : r.sms_status === 'skipped' || r.sms_status === 'canceled' ? SKIP_REASON[r.sms_detail] ?? 'Not sent' : 'Not opened yet'}
                                {r.wave === 2 && ' · second wave'}
                              </p>
                              {r.quote_amount_cents != null && <p className="mt-0.5 text-[13px] text-ink"><span className="font-semibold">{formatMoney(r.quote_amount_cents)}</span>{r.quote_note && <span className="text-muted"> — {r.quote_note}</span>}</p>}
                            </div>
                            <span className="flex flex-wrap items-center gap-1.5">{open && j.assignments.some((a: any) => a.contractor_id === r.contractor_id && a.status === 'canceled' && a.cancel_reason === 'Job canceled') && <Badge tone="amber">Had this job before it was canceled</Badge>}<SmsBadge status={r.sms_status} />{r.response_status === 'pending' && !open ? <Badge>{j.status === 'canceled' || j.status === 'expired' ? 'No response' : 'Filled first'}</Badge> : r.response_status === 'quote_submitted' && !open && !live.some((a: any) => a.contractor_id === r.contractor_id) ? <Badge>Quote not chosen</Badge> : <ResponseBadge status={r.response_status} />}</span>
                            {canSelect && <Button size="sm" variant="dark" loading={assign.isPending && assign.variables?.contractor_id === r.contractor_id} onClick={() => assign.mutate({ contractor_id: r.contractor_id, source: 'staff_selected' })}>Select</Button>}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              )}

              {tab === 'messages' && (
                j.messages.length === 0 ? <p className="px-5 py-10 text-center text-sm text-muted">No messages yet.</p> : (
                  <ul className="divide-y divide-line-soft">
                    {j.messages.map((m: any) => (
                      <li key={m.id} className="px-4 py-3 sm:px-5">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
                          <span className="font-medium text-ink-soft">{m.direction === 'inbound' ? `${m.contractor_name ?? 'Contractor'} →` : `→ ${m.contractor_name ?? 'Contractor'}`}</span>
                          <span>{MESSAGE_KIND_LABELS[m.kind] ?? m.kind}</span><span>·</span><span>{formatDateTime(m.created_at)}</span>
                          <SmsBadge status={m.status} />{m.error_code && <span className="text-danger">Error {m.error_code}</span>}{m.status === 'skipped' && <span>{SKIP_REASON[m.status_detail] ?? m.status_detail}</span>}
                        </div>
                        <p className="mt-1 whitespace-pre-line text-[13px] text-ink-soft">{m.body}</p>
                      </li>
                    ))}
                  </ul>
                )
              )}

              {tab === 'activity' && (
                <ol className="space-y-0 px-4 py-4 sm:px-5">
                  {j.activity.map((a: any, i: number) => (
                    <li key={i} className="relative flex gap-3 pb-4 last:pb-0">
                      {i < j.activity.length - 1 && <span className="absolute left-[7px] top-4 h-full w-px bg-line" aria-hidden />}
                      <span className={cx('relative mt-1 size-[15px] shrink-0 rounded-full border-2 border-surface ring-1', a.actor_type === 'contractor' ? 'bg-honey-400 ring-honey-500' : a.actor_type === 'system' ? 'bg-line ring-line' : 'bg-ink ring-ink')} aria-hidden />
                      <div className="min-w-0"><p className="text-sm text-ink">{a.summary}</p><p className="text-xs text-muted">{a.actor_type === 'user' ? a.actor_name ?? 'Team member' : a.actor_type === 'system' ? 'TaskBuzz' : 'Contractor'} · {formatDateTime(a.created_at)}</p></div>
                    </li>
                  ))}
                </ol>
              )}

              {tab === 'details' && (
                <div className="space-y-4 px-4 py-4 sm:px-5">
                  {j.description && <div><h3 className="text-xs font-medium uppercase tracking-wide text-muted">Description</h3><p className="mt-1 whitespace-pre-line text-sm text-ink-soft">{j.description}</p></div>}
                  {j.special_instructions && <div><h3 className="text-xs font-medium uppercase tracking-wide text-muted">Special instructions</h3><p className="mt-1 whitespace-pre-line text-sm text-ink-soft">{j.special_instructions}</p></div>}
                  {j.required_specialties && <div><h3 className="text-xs font-medium uppercase tracking-wide text-muted">Required specialties</h3><p className="mt-1 text-sm text-ink-soft">{j.required_specialties}</p></div>}
                  {j.internal_notes && <div className="rounded-md bg-line-soft p-3"><h3 className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted"><EyeOff className="size-3" aria-hidden />Internal notes — team only</h3><p className="mt-1 whitespace-pre-line text-sm text-ink-soft">{j.internal_notes}</p></div>}
                  {!j.description && !j.special_instructions && !j.internal_notes && !j.required_specialties && <p className="py-6 text-center text-sm text-muted">No additional details.</p>}
                </div>
              )}
            </Card>
          )}
        </div>

        {/* Summary rail */}
        <aside className="space-y-5">
          <Card>
            <dl className="divide-y divide-line-soft">
              <Row icon={Clock} label="When">{j.when_text}{j.duration_minutes ? ` · ${formatDuration(j.duration_minutes)}` : ''}</Row>
              <Row icon={MapPin} label="Where">{[j.address_line, j.city, j.region, j.postal_code].filter(Boolean).join(', ') || '—'}</Row>
              {j.access_instructions && <Row icon={KeyRound} label="Access (assigned contractor only)">{j.access_instructions}</Row>}
              <Row icon={CircleDollarSign} label="Compensation">{formatComp(j.comp_type, j.comp_amount_cents)}</Row>
              <Row icon={Users} label="Distribution">{JOB_MODE_LABELS[j.mode as keyof typeof JOB_MODE_LABELS]}{j.positions_needed > 1 ? ` · ${j.positions_needed} needed` : ''}{j.priority ? (j.recipient_spec?.preferred_only ? ` · preferred contractors first, the rest of the selection after ${j.priority.delay_minutes} min` : ` · then everyone who can be texted after ${j.priority.delay_minutes} min`) : ''}</Row>
              {j.response_deadline_at && <Row icon={AlarmClock} label="Respond by">{formatDateTime(j.response_deadline_at)}</Row>}
              {j.categories.length > 0 && <div className="flex flex-wrap gap-1.5 py-2.5">{j.categories.map((c: any) => <Badge key={c.id}>{c.name}</Badge>)}</div>}
              <Row icon={History} label="Responsible">{j.assignee?.name ?? '—'}{j.published_at ? <span className="block text-xs text-muted">Sent {formatDateTime(j.published_at)}</span> : null}</Row>
            </dl>
          </Card>
          {j.attachments.length > 0 && (
            <Card>
              <CardHeader title="Attachments" />
              <ul className="space-y-1.5">{j.attachments.map((a: any) => <li key={a.id}><a href={`/api/jobs/${j.id}/attachments/${a.id}`} target="_blank" rel="noreferrer" className="flex items-center gap-2 rounded-md border border-line px-2.5 py-2 text-[13px] text-ink no-underline hover:bg-canvas">{a.content_type === 'application/pdf' ? <FileText className="size-4 text-muted" aria-hidden /> : <Paperclip className="size-4 text-muted" aria-hidden />}<span className="min-w-0 flex-1 truncate">{a.filename}</span><span className="shrink-0 text-xs text-muted">{{ recipients: 'All invited', assigned: 'Assigned only', internal: 'Team only' }[a.visibility as string]}</span></a></li>)}</ul>
            </Card>
          )}
        </aside>
      </div>

      <Confirm open={modal === 'cancel'} onClose={() => setModal(null)} onConfirm={() => cancel.mutate()} loading={cancel.isPending} title="Cancel this job?" confirmLabel="Cancel job" danger>
        <p>{live.length ? `${live.length === 1 ? 'The assigned contractor' : `All ${live.length} assigned contractors`} will be texted that the job is canceled and released from it.` : 'Contractors who open their link will see that it’s canceled.'} Texts that haven’t gone out yet won’t be sent.</p>
        <div className="mt-3"><Field label="Reason" optional>{(p) => <Input {...p} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Shown to your team only" />}</Field></div>
      </Confirm>
      <Confirm open={modal === 'complete'} onClose={() => setModal(null)} onConfirm={() => setStatus.mutate('completed')} loading={setStatus.isPending} title="Mark as completed already?" confirmLabel="Mark completed">
        <p>This job is scheduled for {j.when_text}, which hasn’t happened yet. Completing it stops its reminders.</p>
      </Confirm>
      <Confirm open={modal === 'reopen'} onClose={() => setModal(null)} onConfirm={() => reopen.mutate()} loading={reopen.isPending} title="Reopen this job?" confirmLabel="Reopen">
        <p>The job becomes open again with nobody assigned. Contractors are <strong>not</strong> texted automatically — after reopening, use “Send reminder” or “Send to more” to let them know it’s available.</p>
      </Confirm>
      <UnassignModal a={unassign} onClose={() => setUnassign(null)} loading={cancelAssignment.isPending} onConfirm={(r, notify) => cancelAssignment.mutate({ aid: unassign.id, reason: r, notify })} />
      {modal === 'more' && <SendMore jobId={j.id} onClose={() => setModal(null)} onSent={(n) => done(`Sent to ${n} more contractor${n === 1 ? '' : 's'}`)()} disabled={unverified} />}
      {modal === 'assign' && <ManualAssign onClose={() => setModal(null)} loading={assign.isPending} onAssign={(contractor_id, source) => assign.mutate({ contractor_id, source })} />}
      {modal === 'template' && <TemplateName initial={j.title} loading={saveTemplate.isPending} onClose={() => setModal(null)} onSave={(n) => saveTemplate.mutate(n)} />}
    </div>
  );
}

function UnassignModal({ a, onClose, onConfirm, loading }: { a: any; onClose: () => void; onConfirm: (reason: string, notify: boolean) => void; loading: boolean }) {
  const [reason, setReason] = useState(''), [notify, setNotify] = useState(true);
  useEffect(() => { setReason(''); setNotify(true); }, [a]);
  return (
    <Modal open={!!a} onClose={onClose} title={`Remove ${a?.name ?? ''} from this job?`} size="sm" footer={<><Button onClick={onClose}>Keep assigned</Button><Button variant="danger" loading={loading} onClick={() => onConfirm(reason, notify)}>Remove</Button></>}>
      <p className="text-sm text-ink-soft">The job opens up again so someone else can take it.</p>
      <div className="mt-3 space-y-3"><Field label="Reason" optional>{(p) => <Input {...p} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="For your team’s records" />}</Field><Checkbox checked={notify} onChange={(e) => setNotify(e.target.checked)} label="Text them that they’re no longer needed" /></div>
    </Modal>
  );
}

function SendMore({ jobId, onClose, onSent, disabled }: { jobId: string; onClose: () => void; onSent: (n: number) => void; disabled: boolean }) {
  const [spec, setSpec] = useState<Spec>({ type: 'categories', category_ids: [] }); // start empty: reaching more people is always a deliberate choice
  const [ignoreQuiet, setIgnoreQuiet] = useState(false);
  const toast = useToast();
  const ready = spec.type === 'all' || !!spec.category_ids?.length || !!spec.contractor_ids?.length || !!spec.group_id;
  const preview = useQuery({ queryKey: ['preview', jobId, 'more', JSON.stringify(spec)], queryFn: () => api.post<Preview>(`/jobs/${jobId}/preview`, { spec }), enabled: ready, placeholderData: (p) => p });
  const send = useMutation({ mutationFn: () => api.post(`/jobs/${jobId}/redistribute`, { spec, ignore_quiet_hours: ignoreQuiet }), onSuccess: (r: any) => onSent(r.recipients), onError: (e) => toast(errorMessage(e), 'error') });
  const n = preview.data?.eligible.length ?? 0;
  return (
    <Modal open onClose={onClose} title="Send to more contractors" description="People who were already invited won’t be texted again." size="lg"
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" icon={Send} disabled={!ready || n === 0 || disabled} loading={send.isPending} onClick={() => send.mutate()}>{n ? `Send to ${n} more` : 'Send'}</Button></>}>
      <div className="grid gap-5 md:grid-cols-2">
        <RecipientPicker spec={spec} onChange={setSpec} />
        <div>{ready ? <DispatchPreview preview={preview.data} loading={preview.isLoading} error={preview.error ? errorMessage(preview.error) : null} /> : <p className="text-sm text-muted">Choose who else should receive this job.</p>}
          {preview.data?.quiet_hours_until && <Checkbox className="mt-3" checked={ignoreQuiet} onChange={(e) => setIgnoreQuiet(e.target.checked)} label="Send now anyway" />}
        </div>
      </div>
    </Modal>
  );
}

function ManualAssign({ onClose, onAssign, loading }: { onClose: () => void; onAssign: (id: string, source: string) => void; loading: boolean }) {
  const [spec, setSpec] = useState<Spec>({ type: 'contractors', contractor_ids: [] });
  const [confirmed, setConfirmed] = useState(false);
  const id = spec.contractor_ids?.[0];
  return (
    <Modal open onClose={onClose} title="Assign manually" description="For when you’ve already agreed the job with someone by phone or in person." size="md"
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="dark" disabled={!id || !confirmed} loading={loading} onClick={() => onAssign(id!, 'staff_recorded')}>Assign</Button></>}>
      <RecipientPicker single spec={spec} onChange={setSpec} />
      <Checkbox className="mt-4" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} label="This contractor has confirmed they will do the job" description="They’ll get a confirmation text with the job details if they’ve consented to texts." />
    </Modal>
  );
}

function TemplateName({ initial, onClose, onSave, loading }: { initial: string; onClose: () => void; onSave: (n: string) => void; loading: boolean }) {
  const [name, setName] = useState(initial);
  return (
    <Modal open onClose={onClose} title="Save as template" size="sm" footer={<><Button onClick={onClose}>Cancel</Button><Button variant="dark" loading={loading} disabled={!name.trim()} onClick={() => onSave(name.trim())}>Save template</Button></>}>
      <Field label="Template name" hint="Title, description, category, pay and distribution mode are saved. Dates and addresses are not.">{(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} data-autofocus />}</Field>
    </Modal>
  );
}

