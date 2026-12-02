import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, ArchiveRestore, CopyCheck, Download, FileUp, Link2, MoreHorizontal, Plus, Search, Tags, UserCheck, UserMinus, Users, X, Mail, Star } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { api, errorMessage, qs } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { formatPhone, timeAgo } from '../../lib/format';
import { Avatar, Badge, Button, Card, Confirm, ContractorStatusBadge, CONTRACTOR_STATUS_LABELS, cx, EmptyState, ErrorNote, Input, Menu, MenuItem, Notice, PageHeader, Pagination, Select, SkeletonRows, useDebounced, useToast, Modal, Field } from '../../ui';
import { ContractorFormModal, useCategories } from './contractors/ContractorForm';
import { BulkCategoriesModal, DuplicatesModal, ImportModal, InviteLinksModal } from './contractors/DirectoryModals';

interface Row {
  id: string; first_name: string; last_name: string; company: string; phone: string | null; email: string | null; status: string; availability: string;
  last_active_at: number | null; categories: { id: string; name: string; preferred?: number }[]; invited: number; accepted: number; insurance_status: string; archived_at: number | null; is_preferred?: number;
}
/** Star toggle: marks a contractor as one of the business's preferred people. */
function PrefStar({ on, name, onToggle, disabled }: { on: boolean; name: string; onToggle: () => void; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={`${name} is preferred`} title={on ? 'Preferred — click to remove' : 'Mark as preferred'} disabled={disabled} onClick={onToggle}
      className="inline-flex size-9 items-center justify-center rounded-md transition-colors hover:bg-line-soft disabled:pointer-events-none">
      <Star className={cx('size-[18px]', on ? 'fill-honey-400 text-honey-500' : disabled ? 'text-transparent' : 'text-line hover:text-faint')} aria-hidden />
    </button>
  );
}
const nameOf = (r: Row) => `${r.first_name} ${r.last_name}`.trim() || r.company || 'Unnamed';

function Chips({ cats }: { cats: Row['categories'] }) {
  if (!cats.length) return <span className="text-[13px] text-faint">—</span>;
  cats = [...cats].sort((a, b) => (b.preferred ?? 0) - (a.preferred ?? 0));
  return <span className="flex flex-wrap gap-1">{cats.slice(0, 2).map((c) => <Badge key={c.id} tone={c.preferred ? 'honey' : 'neutral'}>{c.preferred ? <Star className="size-3 fill-honey-400 text-honey-500" aria-label="Preferred for" /> : null}{c.name}</Badge>)}{cats.length > 2 && <span title={cats.slice(2).map((c) => c.name).join(', ')}><Badge>+{cats.length - 2}</Badge></span>}</span>;
}

export default function Contractors() {
  const { can } = useAuth();
  const write = can('contractors.write');
  const [sp, setSp] = useSearchParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const cats = useCategories();

  // Filters live in the URL so views can be linked to (e.g. from the dashboard).
  const get = (k: string) => sp.get(k) ?? '';
  const setParam = (k: string, v: string) => setSp((p) => { const n = new URLSearchParams(p); if (v) n.set(k, v); else n.delete(k); if (k !== 'page') n.delete('page'); return n; }, { replace: true });
  const [search, setSearch] = useState(get('q'));
  const [area, setArea] = useState(get('area'));
  const dq = useDebounced(search), da = useDebounced(area);
  useEffect(() => { if (dq !== get('q')) setParam('q', dq); }, [dq]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (da !== get('area')) setParam('area', da); }, [da]); // eslint-disable-line react-hooks/exhaustive-deps
  const page = Number(get('page') || 1);
  const params = { q: get('q'), category: get('category'), status: get('status'), availability: get('availability'), area: get('area'), insurance: get('insurance'), preferred: get('preferred'), sort: get('sort'), page };
  const filtered = !!(params.q || params.category || params.status || params.availability || params.area || params.insurance || params.preferred);
  const archivedView = params.status === 'archived';

  const list = useQuery({ queryKey: ['contractors', params], queryFn: () => api.get<{ items: Row[]; total: number; page_size: number }>(`/contractors${qs(params)}`), placeholderData: (p) => p });
  const dups = useQuery({ queryKey: ['contractors', 'duplicates'], queryFn: () => api.get<any[]>('/contractors/duplicates'), staleTime: 60_000 });

  const [sel, setSel] = useState<Set<string>>(new Set());
  useEffect(() => setSel(new Set()), [JSON.stringify(params)]); // eslint-disable-line react-hooks/exhaustive-deps
  const items = list.data?.items ?? [];
  const allOn = items.length > 0 && items.every((r) => sel.has(r.id));
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  const [modal, setModal] = useState<null | 'add' | 'import' | 'links' | 'dups' | 'group' | 'add_categories' | 'remove_categories' | 'archive'>(null);
  // Onboarding links can be emailed in bulk (never texted: these contractors have not agreed to texts yet).
  const [groupName, setGroupName] = useState('');
  const saveGroup = useMutation({
    mutationFn: () => api.post('/groups', { name: groupName.trim(), contractor_ids: [...sel] }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['groups'] }); setModal(null); toast(`Group “${groupName.trim()}” saved — choose it under “Saved group” when sending a job`); },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const star = useMutation({ mutationFn: (v: { id: string; on: boolean }) => api.patch(`/contractors/${v.id}`, { is_preferred: v.on }), onSuccess: () => qc.invalidateQueries({ queryKey: ['contractors'] }), onError: (e) => toast(errorMessage(e), 'error') });
  const bulkInvite = useMutation({
    mutationFn: async () => {
      const rows = (list.data?.items ?? []).filter((r: any) => sel.has(r.id));
      const targets = rows.filter((r: any) => r.email && r.sms_consent !== 'granted');
      let sent = 0;
      for (const r of targets) { try { await api.post(`/contractors/${r.id}/invite`, { send_email: true }); sent++; } catch { /* counted as not sent */ } }
      return { sent, skipped: rows.length - sent };
    },
    onSuccess: (r) => { toast(`${r.sent} onboarding email${r.sent === 1 ? '' : 's'} sent${r.skipped ? ` · ${r.skipped} skipped (no email address, or already consented)` : ''}`); qc.invalidateQueries({ queryKey: ['contractors'] }); },
  });
  const bulk = useMutation({
    mutationFn: (action: string) => api.post('/contractors/bulk', { ids: [...sel], action }),
    onSuccess: (_d, action) => {
      qc.invalidateQueries({ queryKey: ['contractors'] }); qc.invalidateQueries({ queryKey: ['categories'] });
      toast({ archive: 'Contractors archived', unarchive: 'Contractors restored', set_available: 'Marked available', set_unavailable: 'Marked unavailable', set_preferred: 'Marked as preferred', unset_preferred: 'Preferred removed' }[action] ?? 'Done');
      setSel(new Set()); setModal(null);
    },
    onError: (e) => { toast(errorMessage(e), 'error'); setModal(null); },
  });
  const clear = () => { setSearch(''); setArea(''); setSp({}, { replace: true }); };

  return (
    <>
      <PageHeader title="Contractors" description={list.data ? `${list.data.total} ${archivedView ? 'archived' : filtered ? 'matching' : 'in your network'}` : 'Your private contractor network'}
        actions={write && <>
          <Button icon={Link2} onClick={() => setModal('links')}>Invite link</Button>
          <Menu trigger={(p) => <Button {...p} icon={MoreHorizontal} aria-label="More actions"><span className="hidden sm:inline">More</span></Button>}>
            {(close) => <>
              <MenuItem icon={FileUp} onClick={() => { close(); setModal('import'); }}>Import CSV</MenuItem>
              <MenuItem icon={Download} onClick={() => { close(); window.location.assign('/api/contractors/export'); }}>Export CSV</MenuItem>
            </>}
          </Menu>
          <Button variant="primary" icon={Plus} onClick={() => setModal('add')}>Add contractor</Button>
        </>} />

      {!!dups.data?.length && !archivedView && (
        <div className="mb-4"><Notice tone="honey" icon={CopyCheck} action={<button className="shrink-0 font-semibold underline" onClick={() => setModal('dups')}>Review</button>}>{dups.data.length} possible duplicate{dups.data.length === 1 ? '' : 's'} in your directory.</Notice></div>
      )}

      <Card pad={false}>
        <div className="space-y-2 border-b border-line-soft p-3">
          <div className="flex flex-col gap-2 sm:flex-row">
            <label className="relative block min-w-0 flex-1">
              <span className="sr-only">Search contractors</span>
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" aria-hidden />
              <Input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, company or phone" className="pl-9" />
            </label>
            <div className="shrink-0 sm:w-48"><Select aria-label="Sort" value={params.sort} onChange={(e) => setParam('sort', e.target.value)}><option value="">Sort: Name</option><option value="preferred">Sort: Preferred first</option><option value="recent">Sort: Recently added</option><option value="activity">Sort: Last active</option><option value="performance">Sort: Most accepted</option></Select></div>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
            <button type="button" aria-pressed={params.preferred === '1'} onClick={() => setParam('preferred', params.preferred === '1' ? '' : '1')} className={cx('flex h-11 items-center justify-center gap-1.5 rounded-md border px-3 text-sm font-medium shadow-xs transition-colors sm:h-9', params.preferred === '1' ? 'border-ink bg-ink text-white' : 'border-line bg-surface text-ink-soft hover:border-faint')}><Star className={cx('size-4', params.preferred === '1' ? 'fill-honey-400 text-honey-400' : 'text-muted')} aria-hidden />Preferred</button>
            <Select aria-label="Category" value={params.category} onChange={(e) => setParam('category', e.target.value)}><option value="">All categories</option>{cats.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
            <Select aria-label="Status" value={params.status} onChange={(e) => setParam('status', e.target.value)}><option value="">Any status</option>{Object.entries(CONTRACTOR_STATUS_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
            <Select aria-label="Availability" value={params.availability} onChange={(e) => setParam('availability', e.target.value)}><option value="">Any availability</option><option value="available">Available</option><option value="unavailable">Unavailable</option></Select>
            <Select aria-label="Insurance" value={params.insurance} onChange={(e) => setParam('insurance', e.target.value)}><option value="">Any insurance</option><option value="insured">Insured</option><option value="not_insured">Not insured</option><option value="unknown">Not known</option><option value="expired">Expired</option><option value="expiring">Expiring in 30 days</option></Select>
            <Input aria-label="Service area" value={area} onChange={(e) => setArea(e.target.value)} placeholder="Service area" className="col-span-2 sm:col-span-2 lg:col-span-1" />
          </div>
        </div>
        {((sel.size > 0 && write) || filtered) && (
          <div className="flex flex-wrap items-center gap-2 border-b border-line-soft bg-canvas/60 px-3 py-2 text-[13px]">
            {sel.size > 0 && write ? (
              <div className="flex flex-wrap items-center gap-1.5" role="toolbar" aria-label="Bulk actions">
                <span className="mr-1 font-medium">{sel.size} selected</span>
                {archivedView ? <Button size="sm" icon={ArchiveRestore} loading={bulk.isPending} onClick={() => bulk.mutate('unarchive')}>Restore</Button> : <>
                  <Button size="sm" icon={Tags} onClick={() => setModal('add_categories')}>Assign categories</Button>
                  <Menu align="left" trigger={(p) => <Button {...p} size="sm" icon={MoreHorizontal}>More</Button>}>
                    {(close) => <>
                      <MenuItem icon={Mail} onClick={() => { close(); bulkInvite.mutate(); }}>Email onboarding links</MenuItem>
                      <MenuItem icon={Tags} onClick={() => { close(); setGroupName(''); setModal('group'); }}>Save as a group</MenuItem>
                      <MenuItem icon={Tags} onClick={() => { close(); setModal('remove_categories'); }}>Remove categories</MenuItem>
                      <MenuItem icon={Star} onClick={() => { close(); bulk.mutate('set_preferred'); }}>Mark as preferred</MenuItem>
                      <MenuItem icon={Star} onClick={() => { close(); bulk.mutate('unset_preferred'); }}>Remove preferred</MenuItem>
                      <MenuItem icon={UserCheck} onClick={() => { close(); bulk.mutate('set_available'); }}>Mark available</MenuItem>
                      <MenuItem icon={UserMinus} onClick={() => { close(); bulk.mutate('set_unavailable'); }}>Mark unavailable</MenuItem>
                      <MenuItem icon={Archive} danger onClick={() => { close(); setModal('archive'); }}>Archive</MenuItem>
                    </>}
                  </Menu>
                </>}
                <Button size="sm" variant="ghost" icon={X} onClick={() => setSel(new Set())}>Clear</Button>
              </div>
            ) : <button className="font-medium text-ink underline" onClick={clear}>Clear filters</button>}
          </div>
        )}

        {list.isLoading ? <SkeletonRows rows={8} /> : list.error ? <div className="p-4"><ErrorNote error={list.error} retry={() => list.refetch()} /></div> : items.length === 0 ? (
          filtered ? <EmptyState icon={Search} title="No contractors match" action={<Button onClick={clear}>Clear filters</Button>}>Try a different search or remove a filter.</EmptyState>
            : <EmptyState icon={Users} title="Build your contractor network" action={write && <><Button variant="primary" icon={Plus} onClick={() => setModal('add')}>Add contractor</Button><Button icon={FileUp} onClick={() => setModal('import')}>Import CSV</Button><Button icon={Link2} onClick={() => setModal('links')}>Share invite link</Button></>}>
              Add the people you already work with, or share an invite link so they can add themselves and agree to receive job texts.
            </EmptyState>
        ) : <>
          {/* Desktop table */}
          <div className={cx('hidden overflow-x-auto sm:block', list.isPlaceholderData && 'opacity-60')}>
            <table className="w-full text-left text-sm">
              <thead className="border-b border-line-soft text-xs text-muted">
                <tr>
                  {write && <th className="w-10 py-2.5 pl-4"><input type="checkbox" className="size-4 accent-ink" aria-label="Select all on this page" checked={allOn} onChange={() => setSel(allOn ? new Set() : new Set(items.map((r) => r.id)))} /></th>}
                  <th className="px-3 py-2.5 font-medium">Contractor</th><th className="w-10 px-1 py-2.5"><span className="sr-only">Preferred</span></th><th className="px-3 py-2.5 font-medium">Phone</th><th className="px-3 py-2.5 font-medium">Categories</th><th className="px-3 py-2.5 font-medium">Status</th>
                  <th className="px-3 py-2.5 font-medium" title="Jobs accepted out of opportunities received">Accepted</th><th className="px-3 py-2.5 pr-4 font-medium">Last active</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line-soft">
                {items.map((r) => (
                  <tr key={r.id} onClick={() => nav(`/app/contractors/${r.id}`)} className={cx('cursor-pointer transition-colors hover:bg-canvas', sel.has(r.id) && 'bg-honey-50/60')}>
                    {write && <td className="py-3 pl-4" onClick={(e) => e.stopPropagation()}><input type="checkbox" className="size-4 accent-ink" aria-label={`Select ${nameOf(r)}`} checked={sel.has(r.id)} onChange={() => toggle(r.id)} /></td>}
                    <td className="px-3 py-3"><Link to={`/app/contractors/${r.id}`} onClick={(e) => e.stopPropagation()} className="flex items-center gap-3 text-ink no-underline"><Avatar name={nameOf(r)} size={34} /><span className="min-w-0"><span className="block truncate font-medium">{nameOf(r)}</span>{r.company && nameOf(r) !== r.company && <span className="block truncate text-[13px] text-muted">{r.company}</span>}</span></Link></td>
                    <td className="w-10 px-1 py-3" onClick={(e) => e.stopPropagation()}><PrefStar on={!!r.is_preferred} name={nameOf(r)} disabled={!write} onToggle={() => star.mutate({ id: r.id, on: !r.is_preferred })} /></td>
                    <td className="tabular whitespace-nowrap px-3 py-3 text-ink-soft">{formatPhone(r.phone) || <span className="text-faint">—</span>}</td>
                    <td className="px-3 py-3"><Chips cats={r.categories} /></td>
                    <td className="px-3 py-3"><ContractorStatusBadge status={r.status} /></td>
                    <td className="tabular px-3 py-3 text-ink-soft">{r.invited ? `${r.accepted} of ${r.invited}` : <span className="text-faint">—</span>}</td>
                    <td className="whitespace-nowrap px-3 py-3 pr-4 text-muted">{timeAgo(r.last_active_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {/* Mobile list */}
          <ul className={cx('divide-y divide-line-soft sm:hidden', list.isPlaceholderData && 'opacity-60')}>
            {items.map((r) => (
              <li key={r.id} className={cx('flex items-start gap-3 px-3 py-3', sel.has(r.id) && 'bg-honey-50/60')}>
                {write && <label className="-m-2 p-2"><input type="checkbox" className="mt-2 size-[18px] accent-ink" aria-label={`Select ${nameOf(r)}`} checked={sel.has(r.id)} onChange={() => toggle(r.id)} /></label>}
                <Link to={`/app/contractors/${r.id}`} className="min-w-0 flex-1 text-ink no-underline">
                  <span className="flex items-start justify-between gap-2"><span className="min-w-0"><span className="flex items-center gap-1 truncate font-medium">{nameOf(r)}{r.is_preferred ? <Star className="size-3.5 shrink-0 fill-honey-400 text-honey-500" aria-label="Preferred" /> : null}</span><span className="block truncate text-[13px] text-muted">{[r.company && nameOf(r) !== r.company ? r.company : '', formatPhone(r.phone)].filter(Boolean).join(' · ') || 'No phone'}</span></span><ContractorStatusBadge status={r.status} /></span>
                  {r.categories.length > 0 && <span className="mt-1.5 block"><Chips cats={r.categories} /></span>}
                </Link>
              </li>
            ))}
          </ul>
          <Pagination page={page} pageSize={list.data!.page_size} total={list.data!.total} onPage={(p) => setParam('page', p > 1 ? String(p) : '')} />
        </>}
      </Card>

      {modal === 'add' && <ContractorFormModal open onClose={(id) => { setModal(null); if (id) nav(`/app/contractors/${id}`); }} />}
      <ImportModal open={modal === 'import'} onClose={() => setModal(null)} />
      <InviteLinksModal open={modal === 'links'} onClose={() => setModal(null)} />
      <DuplicatesModal open={modal === 'dups'} onClose={() => setModal(null)} rows={dups.data ?? []} />
      {(modal === 'add_categories' || modal === 'remove_categories') && <BulkCategoriesModal open mode={modal} ids={[...sel]} onClose={() => setModal(null)} onDone={() => { setSel(new Set()); setModal(null); }} />}
      <Modal open={modal === 'group'} onClose={() => setModal(null)} title="Save as a group" description={`${sel.size} contractor${sel.size === 1 ? '' : 's'} selected. Use a group to send jobs to the same people again.`} size="sm"
        footer={<><Button onClick={() => setModal(null)}>Cancel</Button><Button variant="dark" disabled={!groupName.trim()} loading={saveGroup.isPending} onClick={() => saveGroup.mutate()}>Save group</Button></>}>
        <Field label="Group name">{(p) => <Input {...p} value={groupName} onChange={(e) => setGroupName(e.target.value)} maxLength={80} placeholder="e.g. Preferred cleaners" data-autofocus />}</Field>
      </Modal>
      <Confirm open={modal === 'archive'} onClose={() => setModal(null)} onConfirm={() => bulk.mutate('archive')} loading={bulk.isPending} danger confirmLabel="Archive" title={`Archive ${sel.size} contractor${sel.size === 1 ? '' : 's'}?`}>
        Archived contractors stop receiving jobs and are hidden from your directory. Their history is kept and you can restore them at any time.
      </Confirm>
    </>
  );
}
