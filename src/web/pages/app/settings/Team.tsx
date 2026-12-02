import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, MailPlus, UserMinus } from 'lucide-react';
import { useState } from 'react';
import { ROLE_LABELS, type Role } from '../../../../shared/constants';
import { api, errorMessage } from '../../../lib/api';
import { useAuth } from '../../../lib/auth';
import { timeAgo } from '../../../lib/format';
import { Avatar, Badge, Button, Card, CardHeader, Confirm, ErrorNote, Field, Input, Modal, Notice, Select, SkeletonRows, useCopy, useToast } from '../../../ui';

const ROLE_HELP: Record<string, string> = { owner: 'Everything, including billing and deleting the organization.', admin: 'Manage team and settings, plus everything a member can do.', member: 'Create and send jobs, manage contractors, message contractors.', viewer: 'See everything, change nothing.' };

export function Team() {
  const { me, can } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const copy = useCopy();
  const manage = can('team.manage');
  const isOwner = me?.role === 'owner';
  const q = useQuery({ queryKey: ['team'], queryFn: () => api.get('/org/team') });
  const refresh = () => qc.invalidateQueries({ queryKey: ['team'] });
  const [inv, setInv] = useState(false), [email, setEmail] = useState(''), [role, setRole] = useState('member'), [url, setUrl] = useState('');
  const [removing, setRemoving] = useState<any>(null);
  const invite = useMutation({ mutationFn: () => api.post('/org/team/invitations', { email, role }), onSuccess: (d) => { setUrl(d.invite_url); refresh(); } });
  const revoke = useMutation({ mutationFn: (id: string) => api.del(`/org/team/invitations/${id}`), onSuccess: () => { toast('Invitation revoked'); refresh(); }, onError: (e) => toast(errorMessage(e), 'error') });
  const setRoleM = useMutation({ mutationFn: (v: { id: string; role: string }) => api.patch(`/org/team/${v.id}`, { role: v.role }), onSuccess: () => { toast('Role updated'); refresh(); }, onError: (e) => { toast(errorMessage(e), 'error'); refresh(); } });
  const remove = useMutation({ mutationFn: (id: string) => api.del(`/org/team/${id}`), onSuccess: () => { toast('Removed from the team'); setRemoving(null); refresh(); }, onError: (e) => toast(errorMessage(e), 'error') });
  const close = () => { setInv(false); setEmail(''); setRole('member'); setUrl(''); invite.reset(); };
  return (
    <>
      <Card pad={false}>
        <div className="px-4 pt-4 sm:px-5 sm:pt-5"><CardHeader title="Team members" description="People who can sign in to this organization." action={manage ? <Button icon={MailPlus} variant="dark" size="sm" onClick={() => setInv(true)}>Invite</Button> : undefined} /></div>
        {q.isLoading && <SkeletonRows rows={3} />}
        {q.error && <div className="p-4"><ErrorNote error={q.error} retry={() => q.refetch()} /></div>}
        <ul className="divide-y divide-line-soft">
          {q.data?.members.map((m: any) => {
            const self = m.user_id === me?.user?.id;
            const canEdit = manage && !self && (m.role !== 'owner' || isOwner);
            return (
              <li key={m.id} className="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-5">
                <Avatar name={m.name} tone={self ? 'honey' : 'neutral'} />
                <div className="min-w-0 flex-1 basis-40"><div className="truncate text-sm font-medium">{m.name}{self && <span className="ml-1.5 text-xs font-normal text-muted">you</span>}</div><div className="truncate text-[13px] text-muted">{m.email} · {m.last_login_at ? `active ${timeAgo(m.last_login_at)}` : 'never signed in'}</div></div>
                {canEdit ? (
                  <div className="w-36"><Select aria-label={`Role for ${m.name}`} value={m.role} onChange={(e) => setRoleM.mutate({ id: m.id, role: e.target.value })}>{(['owner', 'admin', 'member', 'viewer'] as Role[]).filter((r) => r !== 'owner' || isOwner).map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}</Select></div>
                ) : <Badge>{ROLE_LABELS[m.role as Role]}</Badge>}
                {(canEdit || (self && m.role !== 'owner')) && <Button size="sm" variant="ghost" icon={UserMinus} onClick={() => setRemoving(m)}>{self ? 'Leave' : 'Remove'}</Button>}
              </li>
            );
          })}
        </ul>
      </Card>
      {q.data && q.data.invitations.length > 0 && (
        <Card pad={false}>
          <div className="px-4 pt-4 sm:px-5 sm:pt-5"><CardHeader title="Pending invitations" /></div>
          <ul className="divide-y divide-line-soft">{q.data.invitations.map((i: any) => (
            <li key={i.id} className="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-5">
              <div className="min-w-0 flex-1"><div className="truncate text-sm font-medium">{i.email}</div><div className="text-[13px] text-muted">{ROLE_LABELS[i.role as Role]} · sent {timeAgo(i.created_at)} · expires {new Date(i.expires_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</div></div>
              {manage && <Button size="sm" variant="ghost" onClick={() => revoke.mutate(i.id)}>Revoke</Button>}
            </li>
          ))}</ul>
        </Card>
      )}
      <Card>
        <CardHeader title="What each role can do" />
        <dl className="space-y-2">{(['owner', 'admin', 'member', 'viewer'] as Role[]).map((r) => <div key={r} className="flex gap-3 text-sm"><dt className="w-24 shrink-0 font-medium">{ROLE_LABELS[r]}</dt><dd className="text-muted">{ROLE_HELP[r]}</dd></div>)}</dl>
      </Card>

      <Modal open={inv} onClose={close} title={url ? 'Invitation sent' : 'Invite a team member'} size="sm"
        footer={url ? <Button variant="dark" onClick={close}>Done</Button> : <><Button onClick={close}>Cancel</Button><Button variant="dark" loading={invite.isPending} disabled={!email} onClick={() => invite.mutate()}>Send invitation</Button></>}>
        {url ? (
          <div className="space-y-3">
            <Notice tone="green">We emailed an invitation to <strong>{email}</strong>. It expires in 7 days.</Notice>
            <Field label="Invitation link" hint="You can also share this link directly. It is shown only once and works only for that email address.">{(p) => <div className="flex gap-2"><Input {...p} readOnly value={url} onFocus={(e) => e.target.select()} className="font-mono text-xs" /><Button icon={Copy} onClick={() => copy(url, 'Invitation link')}>Copy</Button></div>}</Field>
          </div>
        ) : (
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (email) invite.mutate(); }}>
            {invite.error && <ErrorNote error={invite.error} />}
            <Field label="Email">{(p) => <Input {...p} type="email" required value={email} onChange={(e) => setEmail(e.target.value)} data-autofocus />}</Field>
            <Field label="Role" hint={ROLE_HELP[role]}>{(p) => <Select {...p} value={role} onChange={(e) => setRole(e.target.value)}><option value="admin">Admin</option><option value="member">Member</option><option value="viewer">View only</option></Select>}</Field>
          </form>
        )}
      </Modal>
      <Confirm open={!!removing} onClose={() => setRemoving(null)} onConfirm={() => remove.mutate(removing.id)} loading={remove.isPending} danger
        title={removing?.user_id === me?.user?.id ? 'Leave this organization?' : `Remove ${removing?.name}?`} confirmLabel={removing?.user_id === me?.user?.id ? 'Leave' : 'Remove'}>
        They lose access immediately. Jobs they created stay in the organization.
      </Confirm>
    </>
  );
}
