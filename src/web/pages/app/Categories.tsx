import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, ArchiveRestore, Check, FolderTree, GitMerge, MoreHorizontal, Pencil, Plus, X } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { api, errorMessage } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { Button, Card, EmptyState, ErrorNote, Field, IconButton, Input, Menu, MenuItem, Modal, Notice, PageHeader, Select, SkeletonRows, Toggle, useToast } from '../../ui';

interface Cat { id: string; name: string; archived_at: number | null; contractor_count: number; reachable_count: number }

export default function Categories() {
  const { can } = useAuth();
  const write = can('contractors.write');
  const qc = useQueryClient();
  const toast = useToast();
  const [showArchived, setShowArchived] = useState(false);
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [merge, setMerge] = useState<Cat | null>(null);
  const [into, setInto] = useState('');

  const active = useQuery({ queryKey: ['categories'], queryFn: () => api.get<Cat[]>('/categories') });
  const archived = useQuery({ queryKey: ['categories', 'archived'], queryFn: () => api.get<Cat[]>('/categories?archived=1'), enabled: showArchived });
  const inv = () => qc.invalidateQueries({ queryKey: ['categories'] });
  const fail = (e: unknown) => toast(errorMessage(e), 'error');
  const create = useMutation({ mutationFn: () => api.post('/categories', { name }), onSuccess: () => { setName(''); inv(); toast('Category added'); } });
  const patch = useMutation({ mutationFn: (v: { id: string; body: { name?: string; archived?: boolean } }) => api.patch(`/categories/${v.id}`, v.body), onSuccess: (_d, v) => { inv(); setEditing(null); toast(v.body.archived === true ? 'Category archived' : v.body.archived === false ? 'Category restored' : 'Category renamed'); }, onError: fail });
  const doMerge = useMutation({ mutationFn: () => api.post(`/categories/${merge!.id}/merge`, { into }), onSuccess: () => { inv(); qc.invalidateQueries({ queryKey: ['contractors'] }); setMerge(null); setInto(''); toast('Categories merged'); } });

  const row = (c: Cat, isArchived: boolean) => (
    <li key={c.id} className="flex items-center gap-3 px-4 py-3">
      {editing?.id === c.id ? (
        <form className="flex flex-1 items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (editing.name.trim()) patch.mutate({ id: c.id, body: { name: editing.name.trim() } }); }}>
          <Input aria-label="Category name" autoFocus value={editing.name} onChange={(e) => setEditing({ id: c.id, name: e.target.value })} maxLength={80} onKeyDown={(e) => e.key === 'Escape' && setEditing(null)} />
          <IconButton icon={Check} label="Save name" type="submit" /><IconButton icon={X} label="Cancel" onClick={() => setEditing(null)} />
        </form>
      ) : <>
        <div className="min-w-0 flex-1">
          {isArchived ? <span className="block truncate text-sm font-medium text-muted">{c.name}</span> : <Link to={`/app/contractors?category=${c.id}`} className="block truncate text-sm font-medium text-ink no-underline hover:underline">{c.name}</Link>}
          <span className="tabular block text-[13px] text-muted">{c.contractor_count} contractor{c.contractor_count === 1 ? '' : 's'}{!isArchived && c.contractor_count > 0 && <> · {c.reachable_count} reachable by text</>}</span>
        </div>
        {write && (isArchived
          ? <Button size="sm" icon={ArchiveRestore} onClick={() => patch.mutate({ id: c.id, body: { archived: false } })}>Restore</Button>
          : <Menu trigger={(p) => <IconButton {...p} icon={MoreHorizontal} label={`Actions for ${c.name}`} />}>
              {(close) => <>
                <MenuItem icon={Pencil} onClick={() => { close(); setEditing({ id: c.id, name: c.name }); }}>Rename</MenuItem>
                <MenuItem icon={GitMerge} disabled={(active.data?.length ?? 0) < 2} onClick={() => { close(); setInto(''); doMerge.reset(); setMerge(c); }}>Merge into…</MenuItem>
                <MenuItem icon={Archive} danger onClick={() => { close(); patch.mutate({ id: c.id, body: { archived: true } }); }}>Archive</MenuItem>
              </>}
            </Menu>)}
      </>}
    </li>
  );

  return (
    <>
      <PageHeader title="Categories" description="Group contractors by the work they do. When you create a job, pick a category to reach everyone in it." />
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <Card pad={false}>
          {active.isLoading ? <SkeletonRows rows={8} /> : active.error ? <div className="p-4"><ErrorNote error={active.error} retry={() => active.refetch()} /></div> : active.data!.length === 0
            ? <EmptyState icon={FolderTree} title="No categories yet">Add your first category, like “House cleaning” or “Plumbing”.</EmptyState>
            : <ul className="divide-y divide-line-soft">{active.data!.map((c) => row(c, false))}</ul>}
          <div className="flex items-center justify-between gap-3 border-t border-line-soft px-4 py-3 text-[13px] text-muted">
            <span>Show archived categories</span><Toggle checked={showArchived} onChange={setShowArchived} label="Show archived categories" />
          </div>
          {showArchived && (archived.isLoading ? <SkeletonRows rows={2} /> : archived.data?.length ? <ul className="divide-y divide-line-soft border-t border-line-soft bg-canvas/60">{archived.data.map((c) => row(c, true))}</ul> : <p className="border-t border-line-soft px-4 py-4 text-sm text-muted">No archived categories.</p>)}
        </Card>

        <SavedGroups write={write} />

        {write && (
          <Card>
            <h2 className="mb-3 text-sm font-semibold">New category</h2>
            <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (name.trim()) create.mutate(); }}>
              {create.error && <ErrorNote error={create.error} />}
              <Field label="Name">{(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} placeholder="Window washing" maxLength={80} />}</Field>
              <Button type="submit" variant="primary" icon={Plus} block loading={create.isPending} disabled={!name.trim()}>Add category</Button>
            </form>
            <p className="mt-3 text-[13px] text-muted">A contractor can be in several categories. If a job goes to more than one of their categories, they still get just one text.</p>
          </Card>
        )}
      </div>

      <Modal open={!!merge} onClose={() => setMerge(null)} title={`Merge “${merge?.name}”`}
        footer={<><Button onClick={() => setMerge(null)}>Cancel</Button><Button variant="dark" icon={GitMerge} disabled={!into} loading={doMerge.isPending} onClick={() => doMerge.mutate()}>Merge</Button></>}>
        <div className="space-y-4">
          {doMerge.error && <ErrorNote error={doMerge.error} />}
          <Field label="Merge into">{(p) => <Select {...p} value={into} onChange={(e) => setInto(e.target.value)}><option value="">Choose a category…</option>{active.data?.filter((c) => c.id !== merge?.id).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>}</Field>
          <Notice tone="honey" icon={GitMerge}>Every contractor and job in “{merge?.name}” moves to the category you choose. “{merge?.name}” is then archived. Contractors already in both are not duplicated.</Notice>
        </div>
      </Modal>
    </>
  );
}

/** Saved groups are hand-picked lists (made from a selection in Contractors) that can be chosen when sending a job. */
function SavedGroups({ write }: { write: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const groups = useQuery({ queryKey: ['groups'], queryFn: () => api.get<{ id: string; name: string; contractor_ids: string[] }[]>('/groups') });
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const done = (msg: string) => () => { qc.invalidateQueries({ queryKey: ['groups'] }); setEditing(null); toast(msg); };
  const rename = useMutation({ mutationFn: (g: { id: string; name: string; contractor_ids: string[] }) => api.put(`/groups/${g.id}`, { name: g.name, contractor_ids: g.contractor_ids }), onSuccess: done('Group renamed') });
  const remove = useMutation({ mutationFn: (id: string) => api.del(`/groups/${id}`), onSuccess: done('Group deleted') });
  if (!groups.data?.length) return null;
  return (
    <Card pad={false}>
      <div className="px-4 pt-4 sm:px-5"><h2 className="text-sm font-semibold">Saved groups</h2><p className="mt-0.5 text-[13px] text-muted">Hand-picked lists you can send a job to. Create one by selecting contractors and choosing “Save as a group”.</p></div>
      <ul className="mt-3 divide-y divide-line-soft border-t border-line-soft">
        {groups.data.map((g) => (
          <li key={g.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 sm:px-5">
            {editing?.id === g.id ? (
              <form className="flex flex-1 gap-2" onSubmit={(e) => { e.preventDefault(); if (editing.name.trim()) rename.mutate({ ...g, name: editing.name.trim() }); }}>
                <Input aria-label="Group name" value={editing.name} onChange={(e) => setEditing({ id: g.id, name: e.target.value })} maxLength={80} autoFocus />
                <Button type="submit" variant="dark" size="sm" loading={rename.isPending}>Save</Button><Button size="sm" onClick={() => setEditing(null)}>Cancel</Button>
              </form>
            ) : (<>
              <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{g.name}</span><span className="block text-[13px] text-muted">{g.contractor_ids.length} contractor{g.contractor_ids.length === 1 ? '' : 's'}</span></span>
              {write && <span className="flex gap-1"><Button size="sm" variant="ghost" onClick={() => setEditing({ id: g.id, name: g.name })}>Rename</Button><Button size="sm" variant="ghost" loading={remove.isPending && remove.variables === g.id} onClick={() => remove.mutate(g.id)}>Delete</Button></span>}
            </>)}
          </li>
        ))}
      </ul>
    </Card>
  );
}
