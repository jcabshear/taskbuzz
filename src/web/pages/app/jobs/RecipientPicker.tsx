import { useQuery } from '@tanstack/react-query';
import { ChevronDown, Moon, Search, Star, UserX } from 'lucide-react';
import { useState } from 'react';
import { api, qs } from '../../../lib/api';
import { usd } from '../../../lib/format';
import { Avatar, Checkbox, ChipSelect, cx, Input, Segmented, Select, Skeleton, useDebounced } from '../../../ui';

export interface Spec { type: 'all' | 'categories' | 'contractors' | 'group'; category_ids?: string[]; contractor_ids?: string[]; group_id?: string; service_area?: string; only_available?: boolean; preferred_only?: boolean }
export interface Preview {
  eligible: { id: string; name: string; company: string }[];
  excluded: { id: string; name: string; reason: string; reason_label: string }[];
  sms_preview: string; segments_per_message: number; estimated_cost_micros: number; quiet_hours_until: number | null;
}

/** Who should receive the job. Controlled; the parent owns the spec and asks the server for the preview. */
export function RecipientPicker({ spec, onChange, single }: { spec: Spec; onChange: (s: Spec) => void; single?: boolean }) {
  const cats = useQuery({ queryKey: ['categories'], queryFn: () => api.get<{ id: string; name: string; reachable_count: number }[]>('/categories') });
  const groups = useQuery({ queryKey: ['groups'], queryFn: () => api.get<{ id: string; name: string; contractor_ids: string[] }[]>('/groups') });
  const [search, setSearch] = useState('');
  const dq = useDebounced(search);
  const people = useQuery({ queryKey: ['contractors', 'pick', dq], queryFn: () => api.get(`/contractors${qs({ q: dq, page_size: 50 })}`), enabled: spec.type === 'contractors' });
  const set = (patch: Partial<Spec>) => onChange({ ...spec, ...patch });
  const picked = spec.contractor_ids ?? [];

  return (
    <div className="space-y-4">
      {!single && (
        <Segmented label="Recipients" value={spec.type} onChange={(type) => set({ type })} className="flex w-full [&>button]:flex-1"
          options={[{ value: 'categories', label: 'By category' }, { value: 'all', label: 'Everyone' }, { value: 'contractors', label: 'Specific people' }, ...(groups.data?.length ? [{ value: 'group' as const, label: 'Saved group' }] : [])]} />
      )}
      {spec.type === 'categories' && (
        cats.isLoading ? <Skeleton className="h-20" /> : (
          <div>
            <p className="mb-2 text-[13px] text-muted">Contractors in any selected category get one text each.</p>
            <ChipSelect label="Categories" options={(cats.data ?? []).map((c) => ({ id: c.id, name: `${c.name}${c.reachable_count ? ` · ${c.reachable_count}` : ''}` }))} value={spec.category_ids ?? []} onChange={(category_ids) => set({ category_ids })} />
          </div>
        )
      )}
      {spec.type === 'group' && (
        <Select aria-label="Saved group" value={spec.group_id ?? ''} onChange={(e) => set({ group_id: e.target.value })}>
          <option value="">Choose a group…</option>
          {groups.data?.map((g) => <option key={g.id} value={g.id}>{g.name} ({g.contractor_ids.length})</option>)}
        </Select>
      )}
      {spec.type === 'contractors' && (
        <div>
          <div className="relative"><Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" aria-hidden /><Input aria-label="Search contractors" className="pl-9" placeholder="Search by name, company or phone" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
          <ul className="scroll-thin mt-2 max-h-64 divide-y divide-line-soft overflow-y-auto rounded-md border border-line">
            {people.isLoading && <li className="p-3"><Skeleton className="h-5 w-1/2" /></li>}
            {people.data?.items.length === 0 && <li className="p-4 text-center text-sm text-muted">No contractors found.</li>}
            {people.data?.items.map((c: any) => {
              const on = picked.includes(c.id);
              const name = `${c.first_name} ${c.last_name}`.trim() || c.company;
              return (
                <li key={c.id}>
                  <label className={cx('flex min-h-12 items-center gap-3 px-3 py-2', on && 'bg-honey-50')}>
                    <input type={single ? 'radio' : 'checkbox'} name="pick" className="size-[18px] accent-ink" checked={on} onChange={() => set({ contractor_ids: single ? [c.id] : on ? picked.filter((x) => x !== c.id) : [...picked, c.id] })} />
                    <Avatar name={name} size={28} />
                    <span className="min-w-0 flex-1"><span className="flex items-center gap-1 truncate text-sm font-medium">{name}{c.is_preferred ? <Star className="size-3.5 shrink-0 fill-honey-400 text-honey-500" aria-label="Preferred" /> : null}</span><span className="block truncate text-xs text-muted">{c.categories.map((k: any) => k.name).join(', ') || c.company || 'No categories'}</span></span>
                    {c.status !== 'active' && <span className="text-xs text-muted">{c.status === 'unavailable' ? 'Unavailable' : c.status === 'opted_out' ? 'Opted out' : 'No consent'}</span>}
                  </label>
                </li>
              );
            })}
          </ul>
          {picked.length > 0 && <p className="mt-1.5 text-xs text-muted">{picked.length} selected</p>}
        </div>
      )}
      {!single && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Input aria-label="Service area" placeholder="Only in service area (optional)" value={spec.service_area ?? ''} onChange={(e) => set({ service_area: e.target.value })} />
          <Checkbox className="self-center" checked={spec.only_available === false} onChange={(e) => set({ only_available: !e.target.checked })} label="Include contractors marked unavailable" />
        </div>
      )}
    </div>
  );
}

/** The "before you send" summary: who gets it, who doesn't and why, the exact text, and the cost estimate. */
export function DispatchPreview({ preview, loading, error }: { preview?: Preview; loading: boolean; error?: string | null }) {
  const [showOut, setShowOut] = useState(false);
  const [showIn, setShowIn] = useState(false);
  if (error) return <p className="rounded-md bg-danger-soft px-3 py-2 text-[13px] text-danger">{error}</p>;
  if (loading || !preview) return <div className="space-y-3" role="status" aria-label="Loading preview"><Skeleton className="h-16" /><Skeleton className="h-36" /></div>;
  const n = preview.eligible.length;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2">
        <button type="button" onClick={() => setShowIn((s) => !s)} aria-expanded={showIn} className="rounded-lg border border-line bg-surface p-3 text-left">
          <span className="tabular block text-2xl font-semibold">{n}</span>
          <span className="flex items-center gap-1 text-[13px] text-muted">will be texted <ChevronDown className={cx('size-3.5 transition-transform', showIn && 'rotate-180')} aria-hidden /></span>
        </button>
        <button type="button" disabled={!preview.excluded.length} onClick={() => setShowOut((s) => !s)} aria-expanded={showOut} className="rounded-lg border border-line bg-surface p-3 text-left disabled:opacity-60">
          <span className="tabular block text-2xl font-semibold">{preview.excluded.length}</span>
          <span className="flex items-center gap-1 text-[13px] text-muted">left out {preview.excluded.length > 0 && <ChevronDown className={cx('size-3.5 transition-transform', showOut && 'rotate-180')} aria-hidden />}</span>
        </button>
      </div>
      {showIn && n > 0 && <ul className="scroll-thin max-h-40 space-y-1 overflow-y-auto rounded-md border border-line-soft p-2 text-[13px]">{preview.eligible.map((e) => <li key={e.id} className="truncate">{e.name}{e.company && <span className="text-muted"> · {e.company}</span>}</li>)}</ul>}
      {showOut && (
        <ul className="scroll-thin max-h-48 space-y-1.5 overflow-y-auto rounded-md border border-line-soft p-2 text-[13px]">
          {preview.excluded.map((e) => <li key={e.id} className="flex items-center gap-2"><UserX className="size-3.5 shrink-0 text-faint" aria-hidden /><span className="min-w-0 flex-1 truncate">{e.name}</span><span className="shrink-0 text-muted">{e.reason_label}</span></li>)}
        </ul>
      )}
      <div>
        <p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-muted">Text message preview</p>
        <div className="rounded-2xl rounded-bl-md bg-line-soft px-3.5 py-2.5 text-[13px] leading-snug text-ink whitespace-pre-line">{preview.sms_preview}</div>
        <p className="mt-1.5 text-xs text-muted">{preview.segments_per_message} segment{preview.segments_per_message === 1 ? '' : 's'} each · estimated total {usd(preview.estimated_cost_micros)} <span className="text-faint">(estimate, not a bill)</span></p>
      </div>
      {preview.quiet_hours_until && (
        <p className="flex items-start gap-2 rounded-md border border-info/20 bg-info-soft px-3 py-2 text-[13px] text-info"><Moon className="mt-0.5 size-4 shrink-0" aria-hidden />It’s quiet hours. Texts will go out at {new Date(preview.quiet_hours_until).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })} unless you choose to send now.</p>
      )}
    </div>
  );
}
