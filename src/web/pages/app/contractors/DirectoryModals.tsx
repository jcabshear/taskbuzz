import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Copy, FileUp, Link2, ShieldAlert, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { Link } from 'react-router';
import { api, errorMessage } from '../../../lib/api';
import { formatPhone, timeAgo } from '../../../lib/format';
import { Button, ChipSelect, ErrorNote, Field, IconButton, Input, Modal, Notice, Skeleton, Textarea, useCopy, useToast, Select } from '../../../ui';
import { useCategories } from './ContractorForm';

const SAMPLE = 'First Name,Last Name,Company,Mobile,Email,Categories,Service Areas,Notes\r\nAna,Ruiz,Sparkle LLC,(970) 555-0142,ana@example.com,"House cleaning; Deep cleaning","Grand Junction, Fruita",Prefers mornings\r\nBen,Okafor,,970-555-0143,,Plumbing,Palisade,\r\n';

interface ImportResult { dry_run: boolean; created: number; skipped: number; new_categories: string[]; rows: { row: number; reason?: string; name: string }[]; columns_recognized: string[]; columns_ignored?: string[]; columns?: { header: string; field: string | null; sample: string }[] }

const IMPORT_FIELDS: [string, string][] = [['name', 'Full name'], ['first_name', 'First name'], ['last_name', 'Last name'], ['company', 'Company'], ['phone', 'Mobile phone'], ['email', 'Email'],
  ['categories', 'Categories / trades'], ['specialties', 'Specialties'], ['service_areas', 'Service areas / ZIP'], ['insurance_status', 'Insured (yes/no)'], ['insurance_expires_on', 'Insurance expiry date'], ['license_info', 'License'], ['is_preferred', 'Preferred (yes / no)'], ['notes', 'Notes']];

export function ImportModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [csv, setCsv] = useState('');
  const [fileName, setFileName] = useState('');
  const [preview, setPreview] = useState<ImportResult | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const dry = useMutation({ mutationFn: (m: Record<string, string> = mapping) => api.post<ImportResult>('/contractors/import', { csv, dry_run: true, mapping: m }), onSuccess: setPreview });
  const remap = (header: string, field: string) => { const m = { ...mapping, [header]: field }; setMapping(m); dry.mutate(m); };
  const run = useMutation({
    mutationFn: () => api.post<ImportResult>('/contractors/import', { csv, mapping }),
    onSuccess: (r) => { qc.invalidateQueries({ queryKey: ['contractors'] }); qc.invalidateQueries({ queryKey: ['categories'] }); toast(`${r.created} contractor${r.created === 1 ? '' : 's'} imported`); close(); },
  });
  const close = () => { setCsv(''); setFileName(''); setPreview(null); setMapping({}); dry.reset(); run.reset(); onClose(); };
  const sample = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([SAMPLE], { type: 'text/csv' })); a.download = 'taskbuzz-contractors-sample.csv'; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  return (
    <Modal open={open} onClose={close} title="Import contractors" description="Upload a CSV from a spreadsheet or another tool." size="lg"
      footer={preview
        ? <><Button onClick={() => setPreview(null)}>Back</Button><Button variant="primary" loading={run.isPending} disabled={!preview.created} onClick={() => run.mutate()}>Import {preview.created} contractor{preview.created === 1 ? '' : 's'}</Button></>
        : <><Button onClick={close}>Cancel</Button><Button variant="primary" loading={dry.isPending} disabled={!csv.trim()} onClick={() => dry.mutate(mapping)}>Review import</Button></>}>
      {!preview ? (
        <div className="space-y-4">
          {dry.error && <ErrorNote error={dry.error} />}
          <input ref={fileRef} type="file" accept=".csv,text/csv" className="sr-only" aria-label="CSV file" onChange={async (e) => { const f = e.target.files?.[0]; if (f) { setCsv(await f.text()); setFileName(f.name); } }} />
          <button type="button" onClick={() => fileRef.current?.click()} className="flex w-full flex-col items-center gap-2 rounded-lg border border-dashed border-faint/70 bg-canvas px-4 py-8 text-center transition-colors hover:border-ink">
            <FileUp className="size-6 text-muted" aria-hidden />
            <span className="text-sm font-medium">{fileName || 'Choose a CSV file'}</span>
            <span className="text-xs text-muted">Any column names work — you’ll confirm how each column is read on the next step</span>
          </button>
          <Field label="Or paste CSV text" optional>{(p) => <Textarea {...p} rows={4} value={csv} onChange={(e) => { setCsv(e.target.value); setFileName(''); }} className="font-mono text-xs" placeholder={'First Name,Last Name,Mobile\nAna,Ruiz,(970) 555-0142'} />}</Field>
          <p className="text-[13px] text-muted">Not sure about the format? <button type="button" onClick={sample} className="font-medium text-ink underline">Download a sample file</button></p>
          <Notice tone="blue" icon={ShieldAlert}>Imported contractors are added to your directory only. Each one must still give SMS consent through your onboarding link before they can receive job texts.</Notice>
        </div>
      ) : (
        <div className="space-y-4">
          {run.error && <ErrorNote error={run.error} />}
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-lg border border-line p-3"><div className="tabular text-2xl font-semibold text-success">{preview.created}</div><div className="text-[13px] text-muted">will be added</div></div>
            <div className="rounded-lg border border-line p-3"><div className="tabular text-2xl font-semibold">{preview.skipped}</div><div className="text-[13px] text-muted">will be skipped</div></div>
          </div>
          {!!preview.columns?.length && (
            <div>
              <h3 className="mb-1.5 text-[13px] font-semibold">Your columns</h3>
              <p className="mb-2 text-[13px] text-muted">Check how each column will be read. Change any that are wrong; the counts above update.</p>
              <ul className={`divide-y divide-line-soft rounded-md border border-line text-[13px] ${dry.isPending ? 'opacity-60' : ''}`}>
                {preview.columns.map((col) => (
                  <li key={col.header} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
                    <span className="min-w-0 flex-1 basis-40"><span className="block truncate font-medium">{col.header || '(no heading)'}</span><span className="block truncate text-xs text-muted">e.g. {col.sample || '—'}</span></span>
                    <span className="w-48"><Select aria-label={`Use column ${col.header} as`} value={col.field ?? ''} onChange={(e) => remap(col.header, e.target.value)} className={col.field ? '' : '!border-danger/50'}>
                      <option value="">Ignore this column</option>
                      {IMPORT_FIELDS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </Select></span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {preview.new_categories.length > 0 && <Notice tone="honey">New categories will be created: <strong>{preview.new_categories.join(', ')}</strong></Notice>}
          {preview.rows.length > 0 && (
            <div>
              <h3 className="mb-1.5 text-[13px] font-semibold">Skipped rows</h3>
              <ul className="scroll-thin max-h-56 divide-y divide-line-soft overflow-y-auto rounded-md border border-line text-[13px]">
                {preview.rows.map((r) => <li key={r.row} className="flex gap-3 px-3 py-2"><span className="tabular w-14 shrink-0 text-muted">Row {r.row}</span><span className="min-w-0 flex-1"><span className="font-medium">{r.name || '(blank)'}</span> — <span className="text-muted">{r.reason}</span></span></li>)}
              </ul>
            </div>
          )}
          {!preview.created && <Notice tone="red">Nothing to import. Fix the skipped rows and try again.</Notice>}
        </div>
      )}
    </Modal>
  );
}

interface LinkRow { id: string; label: string; use_count: number; created_at: number; url: string }
export function InviteLinksModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const copy = useCopy();
  const toast = useToast();
  const [label, setLabel] = useState('');
  const q = useQuery({ queryKey: ['onboarding-links'], queryFn: () => api.get<LinkRow[]>('/onboarding-links'), enabled: open });
  const inv = () => qc.invalidateQueries({ queryKey: ['onboarding-links'] });
  const create = useMutation({ mutationFn: () => api.post('/onboarding-links', { label }), onSuccess: () => { setLabel(''); inv(); }, onError: (e) => toast(errorMessage(e), 'error') });
  const revoke = useMutation({ mutationFn: (id: string) => api.del(`/onboarding-links/${id}`), onSuccess: () => { inv(); toast('Link turned off'); }, onError: (e) => toast(errorMessage(e), 'error') });
  return (
    <Modal open={open} onClose={onClose} title="Contractor invite links" description="Contractors use this link to add themselves and choose whether to receive job texts." size="lg">
      <div className="space-y-4">
        <Notice tone="honey" icon={ShieldAlert}>Share the link by email, on your website, or in a conversation you already have with the contractor. Don’t send it as an unsolicited text message — they haven’t agreed to receive texts yet.</Notice>
        {q.error ? <ErrorNote error={q.error} retry={() => q.refetch()} /> : !q.data ? <Skeleton className="h-16 w-full" /> : false ? <ErrorNote error={q.error} retry={() => q.refetch()} /> : q.data!.length === 0 ? (
          <p className="rounded-md border border-dashed border-line px-4 py-6 text-center text-sm text-muted">No active links yet. Create one below.</p>
        ) : (
          <ul className="space-y-2">
            {q.data!.map((l) => (
              <li key={l.id} className="rounded-lg border border-line p-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0"><p className="truncate text-sm font-medium">{l.label || 'Invite link'}</p><p className="text-xs text-muted">{l.use_count} sign-up{l.use_count === 1 ? '' : 's'} · created {timeAgo(l.created_at)}</p></div>
                  <div className="flex shrink-0 items-center gap-1"><Button size="sm" icon={Copy} onClick={() => copy(l.url)}>Copy</Button><IconButton icon={Trash2} label="Turn off this link" onClick={() => revoke.mutate(l.id)} /></div>
                </div>
                <p className="mt-2 truncate rounded bg-canvas px-2 py-1.5 font-mono text-xs text-ink-soft">{l.url}</p>
              </li>
            ))}
          </ul>
        )}
        <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
          <Field label="New link" hint="A label helps you remember where you shared it." className="flex-1">{(p) => <Input {...p} value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Website, email signature…" maxLength={80} />}</Field>
          <Button type="submit" variant="dark" icon={Link2} loading={create.isPending} className="mb-[22px]">Create</Button>
        </form>
      </div>
    </Modal>
  );
}

export function DuplicatesModal({ open, onClose, rows }: { open: boolean; onClose: () => void; rows: any[] }) {
  const side = (id: string, first: string, last: string, phone: string | null, email: string | null, company: string) => (
    <Link to={`/app/contractors/${id}`} onClick={onClose} className="block min-w-0 flex-1 rounded-md border border-line p-2.5 text-ink no-underline hover:border-faint">
      <span className="block truncate text-sm font-medium">{`${first} ${last}`.trim() || company || 'Unnamed'}</span>
      <span className="block truncate text-xs text-muted">{formatPhone(phone) || 'No phone'}{email ? ` · ${email}` : ''}</span>
    </Link>
  );
  return (
    <Modal open={open} onClose={onClose} title="Possible duplicates" description="These records look like the same person. Open each to compare, then archive the one you don’t need." size="lg">
      <ul className="space-y-3">
        {rows.map((r) => (
          <li key={r.a_id + r.b_id}>
            <p className="mb-1 text-xs font-medium text-muted">{r.reason}</p>
            <div className="flex flex-col gap-2 sm:flex-row">{side(r.a_id, r.a_first, r.a_last, r.a_phone, r.a_email, r.a_company)}{side(r.b_id, r.b_first, r.b_last, r.b_phone, r.b_email, r.b_company)}</div>
          </li>
        ))}
      </ul>
    </Modal>
  );
}

export function BulkCategoriesModal({ open, onClose, ids, mode, onDone }: { open: boolean; onClose: () => void; ids: string[]; mode: 'add_categories' | 'remove_categories'; onDone: () => void }) {
  const cats = useCategories();
  const qc = useQueryClient();
  const toast = useToast();
  const [sel, setSel] = useState<string[]>([]);
  const m = useMutation({
    mutationFn: () => api.post('/contractors/bulk', { ids, action: mode, category_ids: sel }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['contractors'] }); qc.invalidateQueries({ queryKey: ['categories'] }); toast(mode === 'add_categories' ? 'Categories assigned' : 'Categories removed'); setSel([]); onDone(); },
  });
  const add = mode === 'add_categories';
  return (
    <Modal open={open} onClose={onClose} title={`${add ? 'Assign categories to' : 'Remove categories from'} ${ids.length} contractor${ids.length === 1 ? '' : 's'}`}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" icon={CheckCircle2} disabled={!sel.length} loading={m.isPending} onClick={() => m.mutate()}>{add ? 'Assign' : 'Remove'}</Button></>}>
      {m.error && <div className="mb-3"><ErrorNote error={m.error} /></div>}
      {cats.data ? <ChipSelect label="Categories" options={cats.data} value={sel} onChange={setSel} /> : <Skeleton className="h-20 w-full" />}
    </Modal>
  );
}
