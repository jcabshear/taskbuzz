import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api, errorMessage } from '../../../lib/api';
import { useAuth } from '../../../lib/auth';
import { Button, Card, CardHeader, ErrorNote, Field, Input, Modal, Select, Skeleton, useToast } from '../../../ui';
import { ReadOnly, useOrg } from './shared';

const ZONES: [string, string][] = [['America/New_York', 'Eastern — New York'], ['America/Detroit', 'Eastern — Detroit'], ['America/Chicago', 'Central — Chicago'], ['America/Denver', 'Mountain — Denver'], ['America/Boise', 'Mountain — Boise'], ['America/Phoenix', 'Mountain (no DST) — Phoenix'], ['America/Los_Angeles', 'Pacific — Los Angeles'], ['America/Anchorage', 'Alaska — Anchorage'], ['Pacific/Honolulu', 'Hawaii — Honolulu'], ['America/Puerto_Rico', 'Atlantic — Puerto Rico'], ['America/Toronto', 'Eastern — Toronto'], ['America/Vancouver', 'Pacific — Vancouver']];

export function Organization() {
  const { can, refresh } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const org = useOrg();
  const editable = can('org.manage');
  const [f, setF] = useState({ name: '', timezone: '', contact_email: '', contact_phone: '', email_display_name: '' });
  useEffect(() => { if (org.data) setF({ name: org.data.name, timezone: org.data.timezone, contact_email: org.data.contact_email ?? '', contact_phone: org.data.contact_phone ?? '', email_display_name: org.data.email_display_name ?? '' }); }, [org.data]);
  const save = useMutation({
    mutationFn: () => api.patch('/org', { ...f, contact_phone: f.contact_phone || null, email_display_name: f.email_display_name || null }),
    onSuccess: async () => { toast('Organization saved'); await qc.invalidateQueries({ queryKey: ['org'] }); await refresh(); },
  });
  const [del, setDel] = useState(false), [confirm, setConfirm] = useState('');
  const remove = useMutation({ mutationFn: () => api.del('/org', { confirm_name: confirm }), onSuccess: () => { qc.clear(); window.location.assign('/app'); } });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  if (org.isLoading) return <Skeleton className="h-80 rounded-lg" />;
  if (org.error) return <ErrorNote error={org.error} retry={() => org.refetch()} />;
  const zones = ZONES.some(([z]) => z === f.timezone) || !f.timezone ? ZONES : [[f.timezone, f.timezone.replace(/_/g, ' ')] as [string, string], ...ZONES];
  return (
    <>
      {!editable && <ReadOnly />}
      <Card>
        <CardHeader title="Organization" description="How your business appears to contractors and your team." />
        <form className="grid grid-cols-1 gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
          {save.error && <div className="sm:col-span-2"><ErrorNote error={save.error} /></div>}
          <Field label="Business name" hint="Shown in every job text message.">{(p) => <Input {...p} required maxLength={120} value={f.name} onChange={set('name')} disabled={!editable} />}</Field>
          <Field label="Time zone" hint="Used for job times, reminders and quiet hours.">{(p) => <Select {...p} value={f.timezone} onChange={set('timezone')} disabled={!editable}>{zones.map(([z, l]) => <option key={z} value={z}>{l}</option>)}</Select>}</Field>
          <Field label="Contact email" optional hint="Shown to contractors on job pages.">{(p) => <Input {...p} type="email" value={f.contact_email} onChange={set('contact_email')} disabled={!editable} />}</Field>
          <Field label="Contact phone" optional>{(p) => <Input {...p} type="tel" value={f.contact_phone} onChange={set('contact_phone')} disabled={!editable} placeholder="(970) 555-0100" />}</Field>
          <Field label="Email display name" optional hint="The “from” name on emails to contractors." className="sm:col-span-2">{(p) => <Input {...p} maxLength={80} value={f.email_display_name} onChange={set('email_display_name')} disabled={!editable} placeholder={f.name} />}</Field>
          {editable && <div className="sm:col-span-2"><Button type="submit" variant="dark" loading={save.isPending}>Save changes</Button></div>}
        </form>
      </Card>
      {editable && (
        <Card>
          <CardHeader title="Export your data" description="Download contractors, jobs, messages, consent records and templates as a JSON file." />
          <a href="/api/org/export" download className="inline-flex h-10 items-center gap-2 rounded-md border border-line bg-surface px-3.5 text-sm font-medium text-ink no-underline shadow-xs hover:bg-canvas sm:h-9"><Download className="size-4" aria-hidden />Download export</a>
        </Card>
      )}
      {can('org.delete') && (
        <Card className="border-danger/30">
          <CardHeader title="Delete organization" description="Access stops immediately for everyone on your team, pending texts and reminders are canceled, and the data is permanently removed after the retention period." />
          <Button variant="danger" onClick={() => { setConfirm(''); setDel(true); }}>Delete {org.data?.name}…</Button>
        </Card>
      )}
      <Modal open={del} onClose={() => setDel(false)} title="Delete this organization?" size="sm"
        footer={<><Button onClick={() => setDel(false)}>Cancel</Button><Button variant="danger" loading={remove.isPending} disabled={confirm.trim() !== org.data?.name} onClick={() => remove.mutate()}>Delete permanently</Button></>}>
        <div className="space-y-3 text-sm text-ink-soft">
          <p>This can’t be undone. Consider exporting your data first.</p>
          {remove.error && <ErrorNote error={errorMessage(remove.error)} />}
          <Field label={`Type “${org.data?.name}” to confirm`}>{(p) => <Input {...p} value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" />}</Field>
        </div>
      </Modal>
    </>
  );
}
