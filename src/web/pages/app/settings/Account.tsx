import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, Plus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { ROLE_LABELS } from '../../../../shared/constants';
import { api } from '../../../lib/api';
import { useAuth } from '../../../lib/auth';
import { Badge, Button, Card, CardHeader, ErrorNote, Field, Input, Modal, useToast } from '../../../ui';

export function Account({ focusOrgs }: { focusOrgs?: boolean }) {
  const { me, refresh } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const orgsRef = useRef<HTMLDivElement>(null);
  const [name, setName] = useState(me?.user?.name ?? '');
  const [pw, setPw] = useState({ current_password: '', password: '' });
  const [orgName, setOrgName] = useState(''), [newOrg, setNewOrg] = useState(!!focusOrgs);
  const [del, setDel] = useState(false), [delPw, setDelPw] = useState('');
  useEffect(() => { if (focusOrgs) orgsRef.current?.scrollIntoView({ block: 'center' }); }, [focusOrgs]);
  const profile = useMutation({ mutationFn: () => api.patch('/auth/profile', { name }), onSuccess: async () => { toast('Name updated'); await refresh(); } });
  const password = useMutation({ mutationFn: () => api.post('/auth/change-password', pw), onSuccess: () => { toast('Password changed. Other devices were signed out.'); setPw({ current_password: '', password: '' }); } });
  const reload = async () => { qc.clear(); window.location.assign('/app'); };
  const sw = useMutation({ mutationFn: (org_id: string) => api.post('/auth/switch-org', { org_id }), onSuccess: reload });
  const create = useMutation({ mutationFn: () => api.post('/auth/orgs', { name: orgName, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }), onSuccess: reload });
  const remove = useMutation({ mutationFn: () => api.del('/auth/account', { password: delPw }), onSuccess: () => { qc.clear(); window.location.assign('/'); } });
  return (
    <>
      <Card>
        <CardHeader title="Your profile" />
        <form className="grid grid-cols-1 gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); profile.mutate(); }}>
          {profile.error && <div className="sm:col-span-2"><ErrorNote error={profile.error} /></div>}
          <Field label="Name">{(p) => <Input {...p} required maxLength={100} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />}</Field>
          <Field label="Email" hint={me?.user?.email_verified ? 'Confirmed' : 'Not confirmed yet — check your inbox.'}>{(p) => <Input {...p} readOnly disabled value={me?.user?.email ?? ''} />}</Field>
          <div className="sm:col-span-2"><Button type="submit" variant="dark" loading={profile.isPending} disabled={!name.trim() || name === me?.user?.name}>Save name</Button></div>
        </form>
      </Card>
      <Card>
        <CardHeader title="Password" description="Changing your password signs you out everywhere else." />
        <form className="grid grid-cols-1 gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); password.mutate(); }}>
          {password.error && <div className="sm:col-span-2"><ErrorNote error={password.error} /></div>}
          <Field label="Current password">{(p) => <Input {...p} type="password" autoComplete="current-password" required value={pw.current_password} onChange={(e) => setPw((s) => ({ ...s, current_password: e.target.value }))} />}</Field>
          <Field label="New password" hint="At least 10 characters.">{(p) => <Input {...p} type="password" autoComplete="new-password" minLength={10} required value={pw.password} onChange={(e) => setPw((s) => ({ ...s, password: e.target.value }))} />}</Field>
          <div className="sm:col-span-2"><Button type="submit" variant="dark" loading={password.isPending} disabled={!pw.current_password || pw.password.length < 10}>Change password</Button></div>
        </form>
      </Card>
      <div ref={orgsRef}>
        <Card pad={false}>
          <div className="px-4 pt-4 sm:px-5 sm:pt-5"><CardHeader title="Your organizations" description="Each organization has its own contractors, jobs and team." action={<Button size="sm" icon={Plus} onClick={() => setNewOrg(true)}>New organization</Button>} /></div>
          <ul className="divide-y divide-line-soft">{me?.orgs?.map((o) => (
            <li key={o.id} className="flex items-center gap-3 px-4 py-3 sm:px-5">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-md text-xs font-semibold text-ink" style={{ background: o.accent_color }}>{o.name[0]?.toUpperCase()}</span>
              <div className="min-w-0 flex-1"><div className="truncate text-sm font-medium">{o.name}</div><div className="text-[13px] text-muted">{ROLE_LABELS[o.role]}{o.status === 'suspended' ? ' · Suspended' : ''}</div></div>
              {o.id === me.org?.id ? <Badge tone="green"><Check className="size-3" aria-hidden />Current</Badge> : <Button size="sm" loading={sw.isPending && sw.variables === o.id} onClick={() => sw.mutate(o.id)}>Switch</Button>}
            </li>
          ))}</ul>
        </Card>
      </div>
      <Card className="border-danger/30">
        <CardHeader title="Delete your account" description="Removes your sign-in and your membership in every organization. If you are the only owner of an organization, transfer ownership or delete it first." />
        <Button variant="danger" onClick={() => { setDelPw(''); remove.reset(); setDel(true); }}>Delete account…</Button>
      </Card>

      <Modal open={newOrg} onClose={() => setNewOrg(false)} title="New organization" description="You’ll be its owner. It starts empty, with its own contractors and settings." size="sm"
        footer={<><Button onClick={() => setNewOrg(false)}>Cancel</Button><Button variant="dark" loading={create.isPending} disabled={!orgName.trim()} onClick={() => create.mutate()}>Create organization</Button></>}>
        <form onSubmit={(e) => { e.preventDefault(); if (orgName.trim()) create.mutate(); }} className="space-y-3">
          {create.error && <ErrorNote error={create.error} />}
          <Field label="Business name">{(p) => <Input {...p} required maxLength={120} value={orgName} onChange={(e) => setOrgName(e.target.value)} data-autofocus />}</Field>
        </form>
      </Modal>
      <Modal open={del} onClose={() => setDel(false)} title="Delete your account?" size="sm"
        footer={<><Button onClick={() => setDel(false)}>Cancel</Button><Button variant="danger" loading={remove.isPending} disabled={!delPw} onClick={() => remove.mutate()}>Delete my account</Button></>}>
        <form onSubmit={(e) => { e.preventDefault(); if (delPw) remove.mutate(); }} className="space-y-3 text-sm text-ink-soft">
          <p>This can’t be undone.</p>
          {remove.error && <ErrorNote error={remove.error} />}
          <Field label="Confirm with your password">{(p) => <Input {...p} type="password" autoComplete="current-password" value={delPw} onChange={(e) => setDelPw(e.target.value)} />}</Field>
        </form>
      </Modal>
    </>
  );
}
