import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, EyeOff, Lock, Paperclip, Send, Trash2, Zap, Star } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { COMP_LABELS, JOB_MODE_HELP, JOB_MODE_LABELS, SCHEDULE_LABELS, type CompType, type JobMode, type ScheduleType } from '../../../shared/constants';
import { api, errorMessage } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { todayISO } from '../../lib/format';
import { Button, Card, Checkbox, ChipSelect, cx, ErrorNote, Field, Input, Notice, PageHeader, Segmented, Select, Skeleton, Textarea, useDebounced, useToast } from '../../ui';
import { DispatchPreview, RecipientPicker, type Preview, type Spec } from './jobs/RecipientPicker';

interface Form {
  title: string; reference: string; description: string; address_line: string; city: string; region: string; postal_code: string; access_instructions: string; special_instructions: string;
  required_specialties: string; internal_notes: string; schedule_type: ScheduleType; scheduled_date: string; scheduled_time: string; scheduled_end_date: string;
  duration_minutes: string; comp_type: CompType; comp_amount: string; urgency: 'normal' | 'urgent'; mode: JobMode; positions_needed: number; allow_backups: boolean;
  response_deadline: string; assigned_user_id: string; category_ids: string[];
}
const EMPTY: Form = {
  title: '', reference: '', description: '', address_line: '', city: '', region: '', postal_code: '', access_instructions: '', special_instructions: '', required_specialties: '', internal_notes: '',
  schedule_type: 'specific', scheduled_date: '', scheduled_time: '', scheduled_end_date: '', duration_minutes: '', comp_type: 'fixed', comp_amount: '', urgency: 'normal', mode: 'first_to_accept',
  positions_needed: 2, allow_backups: true, response_deadline: '', assigned_user_id: '', category_ids: [],
};
const toLocalInput = (ms: number | null) => { if (!ms) return ''; const d = new Date(ms - new Date().getTimezoneOffset() * 60000); return d.toISOString().slice(0, 16); };

function payload(f: Form, spec: Spec, priority: { delay_minutes: number; spec: Spec } | null) {
  return {
    title: f.title, reference: f.reference, description: f.description, address_line: f.address_line, city: f.city, region: f.region, postal_code: f.postal_code, access_instructions: f.access_instructions,
    special_instructions: f.special_instructions, required_specialties: f.required_specialties, internal_notes: f.internal_notes, schedule_type: f.schedule_type,
    scheduled_date: f.scheduled_date || null, scheduled_time: f.scheduled_time || null, scheduled_end_date: f.scheduled_end_date || null,
    duration_minutes: f.duration_minutes ? Math.round(Number(f.duration_minutes) * 60) : null, comp_type: f.comp_type,
    comp_amount_cents: f.comp_amount && (f.comp_type === 'fixed' || f.comp_type === 'hourly') ? Math.round(Number(f.comp_amount) * 100) : null,
    urgency: f.urgency, mode: f.mode, positions_needed: f.mode === 'multiple' || f.mode === 'manual' ? Math.max(1, f.positions_needed) : 1, allow_backups: f.allow_backups,
    response_deadline_at: f.response_deadline ? new Date(f.response_deadline).getTime() : null, assigned_user_id: f.assigned_user_id || undefined, category_ids: f.category_ids,
    recipient_spec: spec, priority,
  };
}

function Disclosure({ title, hint, children, defaultOpen }: { title: string; hint?: string; children: ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(!!defaultOpen);
  return (
    <div className="border-t border-line-soft">
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="flex w-full items-center justify-between gap-3 py-3.5 text-left">
        <span><span className="block text-sm font-medium">{title}</span>{hint && <span className="block text-[13px] text-muted">{hint}</span>}</span>
        <ChevronDown className={cx('size-4 shrink-0 text-muted transition-transform', open && 'rotate-180')} aria-hidden />
      </button>
      {open && <div className="animate-rise space-y-4 pb-4">{children}</div>}
    </div>
  );
}

export default function JobComposer() {
  const { id: editId } = useParams();
  const [sp] = useSearchParams();
  const nav = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const { me, can } = useAuth();

  const [f, setF] = useState<Form>({ ...EMPTY, title: sp.get('title') ?? '' });
  const [spec, setSpec] = useState<Spec>({ type: 'categories', category_ids: [] });
  const [specTouched, setSpecTouched] = useState(false);
  // together = everyone selected at once; preferred_first = starred contractors in the selection, then the rest of it;
  // widen_all = the selection first, then everyone in the network.
  const [order, setOrder] = useState<'together' | 'preferred_first' | 'widen_all'>('together');
  const [minutes, setMinutes] = useState(30);
  const [ignoreQuiet, setIgnoreQuiet] = useState(false);
  const [draftId, setDraftId] = useState<string | null>(editId ?? null);
  const [savedKey, setSavedKey] = useState('');
  const [loaded, setLoaded] = useState(!editId && !sp.get('template'));
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((s) => ({ ...s, [k]: v }));
  const text = (k: keyof Form) => ({ value: f[k] as string, onChange: (e: { target: { value: string } }) => set(k, e.target.value as never) });

  const cats = useQuery({ queryKey: ['categories'], queryFn: () => api.get<{ id: string; name: string }[]>('/categories') });
  const team = useQuery({ queryKey: ['team'], queryFn: () => api.get('/org/team') });
  const existing = useQuery({ queryKey: ['job', editId], queryFn: () => api.get(`/jobs/${editId}`), enabled: !!editId });
  const templates = useQuery({ queryKey: ['templates'], queryFn: () => api.get<any[]>('/templates'), enabled: !editId });
  const [templateId, setTemplateId] = useState<string | null>(sp.get('template'));

  // Load an existing job (edit) once.
  useEffect(() => {
    const j = existing.data;
    if (!j || loaded) return;
    setF({
      title: j.title, reference: j.reference ?? '', description: j.description, address_line: j.address_line, city: j.city, region: j.region, postal_code: j.postal_code, access_instructions: j.access_instructions,
      special_instructions: j.special_instructions, required_specialties: j.required_specialties, internal_notes: j.internal_notes, schedule_type: j.schedule_type,
      scheduled_date: j.scheduled_date ?? '', scheduled_time: j.scheduled_time ?? '', scheduled_end_date: j.scheduled_end_date ?? '', duration_minutes: j.duration_minutes ? String(j.duration_minutes / 60) : '',
      comp_type: j.comp_type, comp_amount: j.comp_amount_cents != null ? String(j.comp_amount_cents / 100) : '', urgency: j.urgency, mode: j.mode, positions_needed: j.positions_needed,
      allow_backups: !!j.allow_backups, response_deadline: toLocalInput(j.response_deadline_at), assigned_user_id: j.assigned_user_id && j.assigned_user_id !== me?.user?.id ? j.assigned_user_id : '', category_ids: j.categories.map((c: any) => c.id),
    });
    if (j.recipient_spec?.type) { const { preferred_only: _p, ...base } = j.recipient_spec; setSpec(base); setSpecTouched(true); }
    if (j.priority) { setMinutes(j.priority.delay_minutes); setOrder(j.recipient_spec?.preferred_only ? 'preferred_first' : 'widen_all'); }
    setLoaded(true);
  }, [existing.data, loaded]);

  // Start from a template.
  const applyTemplate = useCallback((t: any) => {
    const d = t.data ?? {};
    setF((s) => ({
      ...s, title: d.title ?? s.title, description: d.description ?? '', special_instructions: d.special_instructions ?? '', required_specialties: d.required_specialties ?? '',
      duration_minutes: d.duration_minutes ? String(d.duration_minutes / 60) : '', comp_type: d.comp_type ?? s.comp_type, comp_amount: d.comp_amount_cents != null ? String(d.comp_amount_cents / 100) : '',
      mode: d.mode ?? s.mode, positions_needed: d.positions_needed ?? s.positions_needed, category_ids: d.category_ids ?? [], urgency: d.urgency ?? 'normal', allow_backups: d.allow_backups ?? true,
    }));
    if (d.recipient_spec?.type) { setSpec(d.recipient_spec); setSpecTouched(true); }
    setTemplateId(t.id);
  }, []);
  useEffect(() => {
    if (loaded || editId) return;
    const t = templates.data?.find((x) => x.id === sp.get('template'));
    if (templates.data) { if (t) applyTemplate(t); setLoaded(true); }
  }, [templates.data, loaded, editId, sp, applyTemplate]);

  // Recipients follow the job's categories until the user chooses otherwise.
  const effectiveSpec: Spec = useMemo(() => {
    if (f.mode === 'direct') return { type: 'contractors', contractor_ids: (spec.contractor_ids ?? []).slice(0, 1), only_available: false };
    if (!specTouched) return f.category_ids.length ? { type: 'categories', category_ids: f.category_ids } : { type: 'all' };
    return spec;
  }, [f.mode, f.category_ids, spec, specTouched]);

  const isDraft = !editId || existing.data?.status === 'draft';
  const staged = f.mode === 'direct' ? 'together' : order === 'widen_all' && effectiveSpec.type === 'all' ? 'together' : order;
  // What is actually sent first, and what (if anything) follows.
  const sendSpec: Spec = useMemo(() => (staged === 'preferred_first' ? { ...effectiveSpec, preferred_only: true } : effectiveSpec), [staged, effectiveSpec]);
  const priority = useMemo(() => (staged === 'preferred_first' ? { delay_minutes: minutes, spec: effectiveSpec } : staged === 'widen_all' ? { delay_minutes: minutes, spec: { type: 'all' as const } } : null), [staged, minutes, effectiveSpec]);
  const body = useMemo(() => payload(f, sendSpec, priority), [f, sendSpec, priority]);
  const key = JSON.stringify(body);
  const debouncedKey = useDebounced(key, 700);
  const saving = useRef<Promise<string> | null>(null);
  const idRef = useRef<string | null>(editId ?? null);   // the id as of the last completed save, never stale
  const bodyRef = useRef(body);
  bodyRef.current = body;

  const save = useCallback(async (): Promise<string> => {
    // Serialise saves. Each one reads the latest id and the latest form state when it actually runs, so
    // typing while the first save is in flight can never create a second job or send an old title.
    while (saving.current) await saving.current.catch(() => null);
    const p = (async () => {
      const b = bodyRef.current, k = JSON.stringify(b);
      if (idRef.current) { await api.patch(`/jobs/${idRef.current}`, b); setSavedKey(k); return idRef.current; }
      const res = await api.post<{ id: string }>('/jobs', { ...b, template_id: templateId });
      idRef.current = res.id;
      setDraftId(res.id); setSavedKey(k);
      return res.id;
    })();
    saving.current = p;
    try { return await p; } finally { if (saving.current === p) saving.current = null; }
  }, [templateId]);

  // Never lose typed work: flush on leaving the screen, and warn on refresh/close while unsaved.
  const dirtyRef = useRef(false);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (dirtyRef.current) e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => { window.removeEventListener('beforeunload', warn); if (dirtyRef.current) void save().then(() => qc.invalidateQueries({ queryKey: ['jobs'] })).catch(() => null); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Quiet autosave of drafts so the preview is always for what is on screen.
  const [autoError, setAutoError] = useState<string | null>(null);
  useEffect(() => {
    if (!loaded || !isDraft || !f.title.trim() || debouncedKey !== key || debouncedKey === savedKey) return;
    save().then(() => setAutoError(null)).catch((e) => setAutoError(errorMessage(e)));
  }, [debouncedKey]); // eslint-disable-line react-hooks/exhaustive-deps

  dirtyRef.current = loaded && isDraft && !!f.title.trim() && key !== savedKey;

  const specReady = effectiveSpec.type === 'all' || (effectiveSpec.type === 'categories' && !!effectiveSpec.category_ids?.length) || (effectiveSpec.type === 'contractors' && !!effectiveSpec.contractor_ids?.length) || (effectiveSpec.type === 'group' && !!effectiveSpec.group_id);
  const preview = useQuery({
    queryKey: ['preview', draftId, savedKey],
    queryFn: () => api.post<Preview>(`/jobs/${draftId}/preview`, { spec: sendSpec }),
    enabled: !!draftId && isDraft && savedKey === key && specReady,
    placeholderData: (prev) => prev,
  });

  const saveDraft = useMutation({ mutationFn: save, onSuccess: (id) => { qc.invalidateQueries({ queryKey: ['jobs'] }); toast('Draft saved'); nav(`/app/jobs/${id}`); }, onError: (e) => toast(errorMessage(e), 'error') });
  const saveEdit = useMutation({
    mutationFn: () => api.patch(`/jobs/${editId}`, body),
    onSuccess: (res: any) => { qc.invalidateQueries({ queryKey: ['job', editId] }); toast(res.reconfirmation_requested ? `Saved. ${res.reconfirmation_requested} contractor${res.reconfirmation_requested === 1 ? ' was' : 's were'} asked to reconfirm.` : 'Changes saved'); nav(`/app/jobs/${editId}`); },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const send = useMutation({
    mutationFn: async () => { const id = await save(); const res = await api.post(`/jobs/${id}/publish`, { spec: sendSpec, ignore_quiet_hours: ignoreQuiet }); return { id, ...res }; },
    onSuccess: (r: any) => { qc.invalidateQueries(); nav(`/app/jobs/${r.id}?sent=${r.recipients}${r.deferred_until ? `&deferred=${r.deferred_until}` : ''}`, { replace: true }); },
  });

  // Attachments need a saved job to hang off.
  const attachments = useQuery({ queryKey: ['job', draftId, 'att'], queryFn: async () => (await api.get(`/jobs/${draftId}`)).attachments as any[], enabled: !!draftId });
  const upload = useMutation({
    mutationFn: async (file: File) => { const id = await save(); const fd = new FormData(); fd.append('file', file); fd.append('visibility', file.type === 'application/pdf' ? 'assigned' : 'recipients'); await api.post(`/jobs/${id}/attachments`, fd); },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['job', draftId, 'att'] }), onError: (e) => toast(errorMessage(e), 'error'),
  });
  const attMut = useMutation({
    mutationFn: (v: { id: string; visibility?: string; remove?: boolean }) => (v.remove ? api.del(`/jobs/${draftId}/attachments/${v.id}`) : api.patch(`/jobs/${draftId}/attachments/${v.id}`, { visibility: v.visibility })),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['job', draftId, 'att'] }),
  });

  if (me && !can('jobs.write')) return <Notice tone="honey">Your role is view only, so you can’t create or edit jobs. Ask an owner or admin if you need access.</Notice>;
  if (editId && existing.error) return <ErrorNote error={existing.error} retry={() => existing.refetch()} />;
  if (!loaded) return <div className="space-y-4"><Skeleton className="h-8 w-48" /><Skeleton className="h-96" /></div>;
  const hasAssigned = !!existing.data?.assignments?.some((a: any) => a.status === 'confirmed' || a.status === 'needs_reconfirmation');
  const n = preview.data?.eligible.length ?? 0;
  const needsAmount = (f.comp_type === 'fixed' || f.comp_type === 'hourly') && !f.comp_amount;
  const canSend = !!f.title.trim() && specReady && savedKey === key && !!preview.data && n > 0 && !(f.mode === 'direct' && n !== 1);
  const unverified = me?.user && !me.user.email_verified;
  const pastDate = !!f.scheduled_date && f.schedule_type !== 'asap' && f.schedule_type !== 'coordinate' && f.scheduled_date < todayISO();

  return (
    <div>
      <PageHeader title={editId ? (isDraft ? 'Edit draft' : 'Edit job') : 'Create job'} back={{ to: editId ? `/app/jobs/${editId}` : '/app/jobs', label: editId ? 'Back to job' : 'Jobs' }}
        description={editId ? undefined : 'Only the title is required. Add as much or as little as you like.'} />
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-5">
          {!editId && templates.data && templates.data.length > 0 && (
            <div className="scroll-thin -mx-1 flex items-center gap-2 overflow-x-auto px-1 pb-1">
              <span className="shrink-0 text-[13px] text-muted">Start from</span>
              {templates.data.map((t) => <button key={t.id} type="button" onClick={() => applyTemplate(t)} className={cx('shrink-0 rounded-full border px-3 py-1.5 text-[13px] font-medium transition-colors', templateId === t.id ? 'border-ink bg-ink text-white' : 'border-line bg-surface hover:border-faint')}>{t.name}</button>)}
            </div>
          )}
          {!isDraft && hasAssigned && <Notice icon={Zap}>A contractor is assigned. If you change the title, schedule, location or pay, they’ll get a text asking them to reconfirm.</Notice>}

          <Card>
            <div className="space-y-4">
              <Field label="Job title">{(p) => <Input {...p} {...text('title')} placeholder="e.g. Move-out cleaning, 3 bed / 2 bath" maxLength={120} autoFocus={!editId} className="text-base font-medium sm:text-[15px]" />}</Field>
              <div>
                <p className="mb-1.5 text-[13px] font-medium text-ink-soft">Service category</p>
                {cats.isLoading ? <Skeleton className="h-16" /> : <ChipSelect label="Service category" options={cats.data ?? []} value={f.category_ids} onChange={(v) => set('category_ids', v)} />}
              </div>

              <div>
                <p className="mb-1.5 text-[13px] font-medium text-ink-soft">When</p>
                <div className="sm:max-w-xs">
                  <Select aria-label="Scheduling" value={f.schedule_type} onChange={(e) => set('schedule_type', e.target.value as ScheduleType)}>
                    {Object.entries(SCHEDULE_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </Select>
                </div>
                {(f.schedule_type === 'specific' || f.schedule_type === 'flexible' || f.schedule_type === 'range') && (
                  <div className="mt-2 grid grid-cols-2 gap-2 sm:max-w-md">
                    <Input type="date" aria-label={f.schedule_type === 'range' ? 'Start date' : 'Date'} {...text('scheduled_date')} />
                    {f.schedule_type === 'range' ? <Input type="date" aria-label="End date" min={f.scheduled_date} {...text('scheduled_end_date')} /> : <Input type="time" aria-label="Time" step={900} {...text('scheduled_time')} />}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-[minmax(0,1fr)_88px] gap-2 sm:max-w-md">
                <Field label="City">{(p) => <Input {...p} {...text('city')} placeholder="Grand Junction" autoComplete="off" />}</Field>
                <Field label="State">{(p) => <Input {...p} value={f.region} onChange={(e) => set('region', e.target.value.toUpperCase().slice(0, 3))} placeholder="CO" autoComplete="off" />}</Field>
              </div>

              <div>
                <p className="mb-1.5 text-[13px] font-medium text-ink-soft">Compensation</p>
                <div className="flex flex-wrap items-center gap-2">
                  <Segmented label="Compensation type" value={f.comp_type} onChange={(v) => set('comp_type', v)} options={(Object.keys(COMP_LABELS) as CompType[]).map((v) => ({ value: v, label: { fixed: 'Fixed', hourly: 'Hourly', quote: 'Get quotes', discuss: 'Discuss' }[v] }))} />
                  {(f.comp_type === 'fixed' || f.comp_type === 'hourly') && (
                    <span className="relative w-32"><span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted">$</span><Input aria-label="Amount in dollars" inputMode="decimal" className="pl-6 pr-9" placeholder="0" value={f.comp_amount} onChange={(e) => set('comp_amount', (/^\d{0,7}(\.\d{0,2})?/.exec(e.target.value.replace(/[^\d.]/g, '')) ?? [''])[0])} />{f.comp_type === 'hourly' && <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted">/hr</span>}</span>
                  )}
                </div>
                <p className="mt-1.5 text-xs text-muted">Shown to contractors for information. TaskBuzz doesn’t process payments.</p>
              </div>
            </div>

            <div className="mt-5">
              <Disclosure title="Description & instructions" hint="What contractors read before deciding" defaultOpen={!!(f.description || f.special_instructions || f.required_specialties)}>
                <Field label="Description" optional>{(p) => <Textarea {...p} {...text('description')} rows={3} maxLength={4000} placeholder="Scope of work, size of property, anything they should know." />}</Field>
                <Field label="Special instructions" optional>{(p) => <Textarea {...p} {...text('special_instructions')} rows={2} placeholder="Bring your own supplies, pets on site…" />}</Field>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Required specialties" optional>{(p) => <Input {...p} {...text('required_specialties')} placeholder="Licensed, carpet steam cleaning…" />}</Field>
                  <Field label="Estimated duration (hours)" optional>{(p) => <Input {...p} inputMode="decimal" value={f.duration_minutes} onChange={(e) => set('duration_minutes', e.target.value.replace(/[^\d.]/g, ''))} placeholder="2" />}</Field>
                </div>
              </Disclosure>
              <div id="address-section" /><Disclosure title="Property address & access" hint="Only the contractor who gets the job sees these" defaultOpen={!!(f.address_line || f.access_instructions)}>
                <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_120px]">
                  <Field label="Street address" optional>{(p) => <Input {...p} {...text('address_line')} placeholder="742 Evergreen Terrace" autoComplete="off" />}</Field>
                  <Field label="ZIP" optional>{(p) => <Input {...p} {...text('postal_code')} inputMode="numeric" autoComplete="off" />}</Field>
                </div>
                <Field label="Access instructions" optional hint={<span className="inline-flex items-center gap-1"><Lock className="size-3" aria-hidden />Lockbox codes and gate codes stay hidden until someone has the job.</span>}>{(p) => <Textarea {...p} {...text('access_instructions')} rows={2} />}</Field>
              </Disclosure>
              <Disclosure title="Attachments" hint={attachments.data?.length ? `${attachments.data.length} file${attachments.data.length === 1 ? '' : 's'}` : 'Photos or PDFs'}>
                <p className="text-[13px] text-muted">Photos start as visible to everyone invited; PDFs start as visible to the assigned contractor only. Change either below.</p>
                <ul className="space-y-2">
                  {attachments.data?.map((a) => (
                    <li key={a.id} className="flex flex-wrap items-center gap-2 rounded-md border border-line px-3 py-2 text-sm">
                      <Paperclip className="size-4 text-muted" aria-hidden /><span className="min-w-0 flex-1 basis-full break-all sm:basis-0">{a.filename}</span>
                      <span className="w-48"><Select aria-label={`Who can see ${a.filename}`} value={a.visibility} onChange={(e) => attMut.mutate({ id: a.id, visibility: e.target.value })} className="!h-8 text-[13px]">
                        <option value="recipients">Everyone invited</option><option value="assigned">Assigned contractor only</option><option value="internal">Team only</option>
                      </Select></span>
                      <button type="button" aria-label={`Remove ${a.filename}`} onClick={() => attMut.mutate({ id: a.id, remove: true })} className="rounded p-1.5 text-muted hover:bg-danger-soft hover:text-danger"><Trash2 className="size-4" aria-hidden /></button>
                    </li>
                  ))}
                </ul>
                <label className={cx('flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-md border border-dashed border-line px-3 py-2.5 text-sm font-medium text-ink-soft hover:border-faint', (!f.title.trim() || upload.isPending) && 'pointer-events-none opacity-50')}>
                  <Paperclip className="size-4" aria-hidden />{upload.isPending ? 'Uploading…' : f.title.trim() ? 'Add a photo or PDF' : 'Add a title first'}
                  <input type="file" accept="image/png,image/jpeg,image/webp,image/heic,application/pdf" className="sr-only" onChange={(e) => { const file = e.target.files?.[0]; if (file) upload.mutate(file); e.target.value = ''; }} />
                </label>
              </Disclosure>
              <Disclosure title="Internal notes & options" hint="Never shared with contractors" defaultOpen={!!(f.internal_notes || f.reference)}>
                <Field label="Reference" optional hint="A property name or work-order number to tell similar jobs apart. Team only.">{(p) => <Input {...p} {...text('reference')} maxLength={80} placeholder="e.g. 418 Elm · WO-1042" />}</Field>
                <Field label="Internal notes" optional hint={<span className="inline-flex items-center gap-1"><EyeOff className="size-3" aria-hidden />Visible to your team only. Never included in any text or contractor page.</span>}>{(p) => <Textarea {...p} {...text('internal_notes')} rows={2} />}</Field>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Team member responsible">{(p) => <Select {...p} value={f.assigned_user_id} onChange={(e) => set('assigned_user_id', e.target.value)}><option value="">Me</option>{team.data?.members.filter((m: any) => m.user_id !== me?.user?.id).map((m: any) => <option key={m.user_id} value={m.user_id}>{m.name}</option>)}</Select>}</Field>
                  <Field label="Respond by" optional hint="The job expires if unfilled by then.">{(p) => <Input {...p} type="datetime-local" {...text('response_deadline')} />}</Field>
                </div>
                <Checkbox checked={f.urgency === 'urgent'} onChange={(e) => set('urgency', e.target.checked ? 'urgent' : 'normal')} label="Urgent" description="Marked urgent for contractors and sent immediately, even during quiet hours." />
              </Disclosure>
            </div>
          </Card>

          {isDraft && (
            <Card>
              <h2 className="text-sm font-semibold">How should it be filled?</h2>
              <div role="radiogroup" aria-label="How should it be filled?" className="mt-3 grid gap-2 sm:grid-cols-2">
                {(Object.keys(JOB_MODE_LABELS) as JobMode[]).map((m) => (
                  <label key={m} className={cx('flex cursor-pointer gap-3 rounded-lg border p-3 transition-colors', f.mode === m ? 'border-ink bg-honey-50' : 'border-line hover:border-faint')}>
                    <input type="radio" name="mode" className="mt-0.5 size-4 accent-ink" checked={f.mode === m} onChange={() => setF((s) => ({ ...s, mode: m, positions_needed: m === 'multiple' ? Math.max(2, s.positions_needed) : 1 }))} />
                    <span><span className="block text-sm font-medium">{JOB_MODE_LABELS[m]}{m === 'first_to_accept' && <span className="ml-1.5 rounded-full bg-honey-200 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-honey-800">Fastest</span>}</span><span className="block text-[13px] text-muted">{JOB_MODE_HELP[m]}</span></span>
                  </label>
                ))}
              </div>
              {(f.mode === 'multiple' || f.mode === 'manual') && (
                <div className="mt-3 flex items-center gap-3"><label htmlFor="positions" className="text-sm text-ink-soft">Contractors needed</label><Input id="positions" type="number" min={f.mode === 'multiple' ? 2 : 1} max={50} className="w-20" value={f.positions_needed} onChange={(e) => set('positions_needed', Math.max(1, Math.min(50, Number(e.target.value) || 1)))} /></div>
              )}
              {f.mode !== 'manual' && f.mode !== 'direct' && <Checkbox className="mt-3" checked={f.allow_backups} onChange={(e) => set('allow_backups', e.target.checked)} label="Let others join a backup list once it’s filled" />}

              <h2 className="mt-6 text-sm font-semibold">{f.mode === 'direct' ? 'Who is it for?' : 'Who should get it?'}</h2>
              <div className="mt-3">
                <RecipientPicker single={f.mode === 'direct'} spec={f.mode === 'direct' ? { type: 'contractors', contractor_ids: spec.contractor_ids } : effectiveSpec} onChange={(s) => { setSpec(s); setSpecTouched(true); }} />
              </div>
              {f.mode !== 'direct' && (
                <fieldset className="mt-5">
                  <legend className="text-sm font-semibold">Who hears first?</legend>
                  <div className="mt-2 space-y-2">
                    {([['together', 'Everyone selected, at the same time', 'The simplest and fastest way to fill a job.'],
                       ['preferred_first', 'My preferred contractors first', 'Contractors you starred — overall, or for the categories chosen here — are texted first. If nobody takes it in time, the rest of this same selection is texted. Nobody outside it.'],
                       ...(effectiveSpec.type !== 'all' ? [['widen_all', 'This selection first, then my whole network', 'If nobody takes it in time, it is also sent to everyone who can be texted — every category.']] : [])] as [typeof order, string, string][]).map(([v, label, help]) => (
                      <label key={v} className={cx('flex cursor-pointer gap-3 rounded-lg border p-3 transition-colors', staged === v ? 'border-ink bg-honey-50' : 'border-line hover:border-faint')}>
                        <input type="radio" name="order" className="mt-0.5 size-4 accent-ink" checked={staged === v} onChange={() => setOrder(v)} />
                        <span className="min-w-0"><span className="flex items-center gap-1.5 text-sm font-medium">{v === 'preferred_first' && <Star className="size-3.5 fill-honey-400 text-honey-500" aria-hidden />}{label}</span><span className="block text-[13px] text-muted">{help}</span></span>
                      </label>
                    ))}
                  </div>
                  {staged !== 'together' && (
                    <p className="mt-3 flex flex-wrap items-center gap-2 text-sm text-ink-soft"><label htmlFor="wait-min">Wait</label><input id="wait-min" type="number" min={5} max={10080} value={minutes} onChange={(e) => setMinutes(Math.max(5, Math.min(10080, Number(e.target.value) || 30)))} className="h-9 w-20 rounded-md border border-line bg-surface px-2 text-center text-sm text-ink" /><span>minutes before texting the next group. If someone accepts sooner, nobody else is texted.</span></p>
                  )}
                </fieldset>
              )}
            </Card>
          )}
        </div>

        {/* Send panel */}
        <aside className="lg:sticky lg:top-6 lg:self-start">
          <Card>
            {isDraft ? (
              <>
                <h2 className="text-sm font-semibold">Review & send</h2>
                <div className="mt-3">
                  {!f.title.trim() ? <p className="text-sm text-muted">Give the job a title to see who will receive it and exactly what they’ll be texted.</p>
                    : !specReady ? <p className="text-sm text-muted">{f.mode === 'direct' ? 'Choose the contractor to offer this job to.' : 'Choose who should receive this job.'}</p>
                    : <DispatchPreview preview={savedKey === key ? preview.data : undefined} loading={preview.isFetching || savedKey !== key} error={autoError ?? (preview.error ? errorMessage(preview.error) : null)} />}
                </div>
                {preview.data?.quiet_hours_until && f.urgency !== 'urgent' && <Checkbox className="mt-3" checked={ignoreQuiet} onChange={(e) => setIgnoreQuiet(e.target.checked)} label="Send now anyway" />}
                {pastDate && <p role="alert" className="mt-3 rounded-md bg-danger-soft px-3 py-2 text-[13px] text-danger">The date you chose ({f.scheduled_date}) is in the past. Check it before sending.</p>}
                {canSend && !f.address_line.trim() && <p className="mt-3 text-[13px] text-muted">No street address yet — the contractor who accepts will only see the city. <button type="button" className="font-medium text-ink underline" onClick={() => document.getElementById('address-section')?.scrollIntoView({ block: 'center' })}>Add it</button></p>}
                {send.error && <div className="mt-3"><ErrorNote error={send.error} /></div>}
                {unverified && <p className="mt-3 text-[13px] text-honey-800">Confirm your email address to send jobs.</p>}
                {canSend && needsAmount && <p className="mt-3 text-[13px] text-muted">No amount entered — contractors will see “To be discussed”.</p>}
                {savedKey === key && preview.data && n === 0 && specReady && <p className="mt-3 text-[13px] text-danger">{staged === 'preferred_first' ? 'None of your preferred contractors in this selection can be texted. Star some contractors (Contractors → the star next to a name), or choose “Everyone selected”.' : 'Nobody can be texted yet. Contractors need a mobile number and SMS consent.'}</p>}
                {canSend && staged === 'preferred_first' && <p className="mt-3 text-[13px] text-muted">These are your preferred contractors. The rest of the selection is texted after {minutes} minutes if the job is still open.</p>}
                {canSend && staged === 'widen_all' && <p className="mt-3 text-[13px] text-muted">Your whole network is texted after {minutes} minutes if the job is still open.</p>}
                <div className="mt-4 space-y-2">
                  <Button variant="primary" size="lg" block icon={Send} disabled={!canSend || !!unverified} loading={send.isPending} onClick={() => send.mutate()}>
                    {f.mode === 'direct' ? 'Send offer' : n > 0 && savedKey === key ? `Send to ${n} contractor${n === 1 ? '' : 's'}` : 'Send job'}
                  </Button>
                  <Button block disabled={!f.title.trim()} loading={saveDraft.isPending} onClick={() => saveDraft.mutate()}>Save as draft</Button>
                </div>
                <p className="mt-3 text-center text-xs text-faint">{savedKey === key && draftId ? 'Draft saved' : f.title.trim() ? 'Saving…' : ''}</p>
              </>
            ) : (
              <>
                <h2 className="text-sm font-semibold">Save changes</h2>
                <p className="mt-1 text-[13px] text-muted">Recipients and the distribution mode can’t be changed after sending. To reach more people, use “Send to more” on the job.</p>
                <div className="mt-4 space-y-2"><Button variant="primary" size="lg" block loading={saveEdit.isPending} disabled={!f.title.trim()} onClick={() => saveEdit.mutate()}>Save changes</Button><Button block to={`/app/jobs/${editId}`}>Cancel</Button></div>
              </>
            )}
          </Card>
        </aside>
      </div>
    </div>
  );
}
