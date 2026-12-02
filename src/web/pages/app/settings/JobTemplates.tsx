import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileText, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { COMP_LABELS, COMP_TYPES, formatComp, formatDuration, JOB_MODE_HELP, JOB_MODE_LABELS, JOB_MODES, type CompType, type JobMode } from '../../../../shared/constants';
import { api, errorMessage } from '../../../lib/api';
import { useAuth } from '../../../lib/auth';
import { Button, Card, CardHeader, ChipSelect, Confirm, EmptyState, ErrorNote, Field, Input, Modal, Select, SkeletonRows, Textarea, useToast } from '../../../ui';

interface Form { id?: string; name: string; title: string; description: string; special_instructions: string; category_ids: string[]; duration: string; comp_type: CompType; amount: string; mode: JobMode; positions: string }
const blank: Form = { name: '', title: '', description: '', special_instructions: '', category_ids: [], duration: '', comp_type: 'fixed', amount: '', mode: 'first_to_accept', positions: '2' };

export function JobTemplates() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const editable = can('templates.write');
  const q = useQuery({ queryKey: ['templates'], queryFn: () => api.get<any[]>('/templates') });
  const cats = useQuery({ queryKey: ['categories'], queryFn: () => api.get<any[]>('/categories') });
  const [f, setF] = useState<Form | null>(null);
  const [del, setDel] = useState<any>(null);
  const done = (msg: string) => { toast(msg); setF(null); setDel(null); qc.invalidateQueries({ queryKey: ['templates'] }); qc.invalidateQueries({ queryKey: ['dashboard'] }); };
  const save = useMutation({
    mutationFn: (v: Form) => {
      const hasAmount = v.comp_type === 'fixed' || v.comp_type === 'hourly';
      const data = {
        title: v.title.trim() || v.name.trim(), description: v.description, special_instructions: v.special_instructions, category_ids: v.category_ids,
        duration_minutes: v.duration ? Math.round(Number(v.duration) * 60) : null, comp_type: v.comp_type, comp_amount_cents: hasAmount && v.amount ? Math.round(Number(v.amount) * 100) : null,
        mode: v.mode, positions_needed: v.mode === 'multiple' || v.mode === 'manual' ? Math.max(1, Number(v.positions) || 1) : 1,
      };
      return v.id ? api.put(`/templates/${v.id}`, { name: v.name, data }) : api.post('/templates', { name: v.name, data });
    },
    onSuccess: () => done('Template saved'),
  });
  const remove = useMutation({ mutationFn: (id: string) => api.del(`/templates/${id}`), onSuccess: () => done('Template deleted'), onError: (e) => toast(errorMessage(e), 'error') });
  const edit = (t: any) => setF({ id: t.id, name: t.name, title: t.data.title ?? '', description: t.data.description ?? '', special_instructions: t.data.special_instructions ?? '', category_ids: t.data.category_ids ?? [], duration: t.data.duration_minutes ? String(t.data.duration_minutes / 60) : '', comp_type: t.data.comp_type ?? 'discuss', amount: t.data.comp_amount_cents != null ? String(t.data.comp_amount_cents / 100) : '', mode: t.data.mode ?? 'first_to_accept', positions: String(t.data.positions_needed ?? 2) });
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((s) => (s ? { ...s, [k]: v } : s));
  return (
    <>
      <Card pad={false}>
        <div className="px-4 pt-4 sm:px-5 sm:pt-5"><CardHeader title="Job templates" description="Save the jobs you send again and again. Start a new job from a template and adjust it before sending." action={editable ? <Button size="sm" variant="dark" icon={Plus} onClick={() => { save.reset(); setF(blank); }}>New template</Button> : undefined} /></div>
        {q.isLoading && <SkeletonRows rows={3} />}
        {q.error && <div className="p-4"><ErrorNote error={q.error} retry={() => q.refetch()} /></div>}
        {q.data?.length === 0 && <EmptyState icon={FileText} title="No templates yet" action={editable ? <Button variant="primary" icon={Plus} onClick={() => setF(blank)}>Create a template</Button> : undefined}>For example: “Standard property cleaning”, “Listing photography” or “Lawn maintenance”.</EmptyState>}
        <ul className="divide-y divide-line-soft">{q.data?.map((t) => (
          <li key={t.id} className="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-5">
            <div className="min-w-0 flex-1 basis-48"><div className="truncate text-sm font-medium">{t.name}</div><div className="truncate text-[13px] text-muted">{[t.data.title, formatComp(t.data.comp_type ?? 'discuss', t.data.comp_amount_cents), formatDuration(t.data.duration_minutes), JOB_MODE_LABELS[(t.data.mode ?? 'first_to_accept') as JobMode], `used ${t.use_count}×`].filter(Boolean).join(' · ')}</div></div>
            {can('jobs.write') && <Button size="sm" to={`/app/jobs/new?template=${t.id}`}>Use</Button>}
            {editable && <><Button size="sm" variant="ghost" icon={Pencil} onClick={() => { save.reset(); edit(t); }}>Edit</Button><Button size="sm" variant="ghost" icon={Trash2} aria-label={`Delete ${t.name}`} onClick={() => setDel(t)} /></>}
          </li>
        ))}</ul>
      </Card>
      <Modal open={!!f} onClose={() => setF(null)} title={f?.id ? 'Edit template' : 'New job template'} size="lg"
        footer={<><Button onClick={() => setF(null)}>Cancel</Button><Button variant="dark" loading={save.isPending} disabled={!f?.name.trim()} onClick={() => f && save.mutate(f)}>Save template</Button></>}>
        {f && (
          <form className="grid grid-cols-1 gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); if (f.name.trim()) save.mutate(f); }}>
            {save.error && <div className="sm:col-span-2"><ErrorNote error={save.error} /></div>}
            <Field label="Template name" hint="Only your team sees this.">{(p) => <Input {...p} required maxLength={80} value={f.name} onChange={(e) => set('name', e.target.value)} data-autofocus placeholder="Move-out cleaning" />}</Field>
            <Field label="Job title" hint="What contractors see. Defaults to the template name.">{(p) => <Input {...p} maxLength={120} value={f.title} onChange={(e) => set('title', e.target.value)} placeholder={f.name} />}</Field>
            <Field label="Description" optional className="sm:col-span-2">{(p) => <Textarea {...p} rows={3} maxLength={4000} value={f.description} onChange={(e) => set('description', e.target.value)} />}</Field>
            <div className="space-y-1.5 sm:col-span-2"><span className="text-[13px] font-medium text-ink-soft">Categories</span>{cats.data ? <ChipSelect label="Categories" options={cats.data} value={f.category_ids} onChange={(v) => set('category_ids', v)} /> : <p className="text-sm text-muted">Loading…</p>}</div>
            <Field label="Compensation">{(p) => <Select {...p} value={f.comp_type} onChange={(e) => set('comp_type', e.target.value as CompType)}>{COMP_TYPES.map((c) => <option key={c} value={c}>{COMP_LABELS[c]}</option>)}</Select>}</Field>
            {(f.comp_type === 'fixed' || f.comp_type === 'hourly') ? <Field label={f.comp_type === 'hourly' ? 'Typical rate ($/hr)' : 'Typical amount ($)'} optional>{(p) => <Input {...p} type="number" inputMode="decimal" min="0" step="0.01" value={f.amount} onChange={(e) => set('amount', e.target.value)} />}</Field> : <div className="hidden sm:block" />}
            <Field label="Estimated duration (hours)" optional>{(p) => <Input {...p} type="number" inputMode="decimal" min="0" step="0.25" value={f.duration} onChange={(e) => set('duration', e.target.value)} />}</Field>
            <Field label="Distribution" hint={JOB_MODE_HELP[f.mode]}>{(p) => <Select {...p} value={f.mode} onChange={(e) => set('mode', e.target.value as JobMode)}>{JOB_MODES.map((m) => <option key={m} value={m}>{JOB_MODE_LABELS[m]}</option>)}</Select>}</Field>
            {f.mode === 'multiple' && <Field label="Contractors needed">{(p) => <Input {...p} type="number" min="1" max="50" value={f.positions} onChange={(e) => set('positions', e.target.value)} />}</Field>}
            <Field label="Special instructions" optional className="sm:col-span-2">{(p) => <Textarea {...p} rows={2} maxLength={2000} value={f.special_instructions} onChange={(e) => set('special_instructions', e.target.value)} />}</Field>
          </form>
        )}
      </Modal>
      <Confirm open={!!del} onClose={() => setDel(null)} onConfirm={() => remove.mutate(del.id)} loading={remove.isPending} danger title={`Delete “${del?.name}”?`} confirmLabel="Delete">Jobs already created from this template are not affected.</Confirm>
    </>
  );
}
