import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { DEFAULT_ORG_SETTINGS, type OrgSettings } from '../../../../shared/constants';
import { api } from '../../../lib/api';
import { useAuth } from '../../../lib/auth';
import { Button, Card, CardHeader, cx, ErrorNote, Input, Select, Skeleton, Toggle, useToast } from '../../../ui';
import { ReadOnly, Row, useOrg } from './shared';

const LEADS: [number, string][] = [[30, '30 minutes'], [60, '1 hour'], [120, '2 hours'], [240, '4 hours'], [720, '12 hours'], [1440, '24 hours'], [2880, '2 days'], [4320, '3 days'], [10080, '1 week']];
const leadLabel = (m: number) => LEADS.find(([v]) => v === m)?.[1] ?? (m % 1440 === 0 ? `${m / 1440} days` : m % 60 === 0 ? `${m / 60} hours` : `${m} minutes`);
const AFTER: [number, string][] = [[0, 'Off'], [15, 'After 15 minutes'], [30, 'After 30 minutes'], [60, 'After 1 hour'], [120, 'After 2 hours'], [240, 'After 4 hours'], [1440, 'After 24 hours']];
const withCurrent = (opts: [number, string][], v: number, fmt: (n: number) => string): [number, string][] => (opts.some(([o]) => o === v) ? opts : [...opts, [v, fmt(v)] as [number, string]].sort((a, b) => a[0] - b[0]));

export function Reminders() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const org = useOrg();
  const editable = can('org.manage');
  const [s, setS] = useState<OrgSettings>(DEFAULT_ORG_SETTINGS);
  const [dirty, setDirty] = useState(false);
  useEffect(() => { if (org.data) { setS(org.data.settings); setDirty(false); } }, [org.data]);
  const save = useMutation({ mutationFn: () => api.patch('/org', { settings: s }), onSuccess: () => { toast('Reminder settings saved'); qc.invalidateQueries({ queryKey: ['org'] }); } });
  const rem = <K extends keyof OrgSettings['reminders']>(k: K, v: OrgSettings['reminders'][K]) => { setS((x) => ({ ...x, reminders: { ...x.reminders, [k]: v } })); setDirty(true); };
  const quiet = (p: Partial<OrgSettings['quiet_hours']>) => { setS((x) => ({ ...x, quiet_hours: { ...x.quiet_hours, ...p } })); setDirty(true); };
  if (org.isLoading) return <Skeleton className="h-96 rounded-lg" />;
  if (org.error) return <ErrorNote error={org.error} retry={() => org.refetch()} />;
  const leads = [...s.reminders.job_upcoming_minutes].sort((a, b) => b - a);
  const available = LEADS.filter(([v]) => !leads.includes(v));
  const numSel = (label: string, value: number, opts: [number, string][], on: (v: number) => void) => <div className="w-48"><Select aria-label={label} value={value} disabled={!editable} onChange={(e) => on(Number(e.target.value))}>{opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></div>;
  return (
    <>
      {!editable && <ReadOnly />}
      <Card>
        <CardHeader title="Reminders to contractors" description="Sent by text to the assigned contractor before a job with a specific date and time." />
        <div className="flex flex-wrap items-center gap-2">
          {leads.length === 0 && <span className="text-sm text-muted">No reminders will be sent.</span>}
          {leads.map((m) => <span key={m} className="inline-flex items-center gap-1 rounded-full border border-line bg-canvas py-1 pl-3 pr-1.5 text-[13px] font-medium">{leadLabel(m)} before{editable && <button aria-label={`Remove ${leadLabel(m)} reminder`} onClick={() => rem('job_upcoming_minutes', leads.filter((x) => x !== m))} className="rounded-full p-0.5 text-muted hover:bg-line hover:text-ink"><X className="size-3.5" aria-hidden /></button>}</span>)}
          {editable && leads.length < 4 && available.length > 0 && (
            <span className="relative inline-flex items-center"><Plus className="pointer-events-none absolute left-2.5 size-3.5 text-muted" aria-hidden />
              <select aria-label="Add a reminder" value="" onChange={(e) => e.target.value && rem('job_upcoming_minutes', [...leads, Number(e.target.value)])} className="h-8 appearance-none rounded-full border border-dashed border-faint bg-surface pl-7 pr-3 text-[13px] font-medium text-ink-soft"><option value="">Add reminder</option>{available.map(([v, l]) => <option key={v} value={v}>{l} before</option>)}</select></span>
          )}
        </div>
        <div className="mt-2 divide-y divide-line-soft">
          <Row title="Nudge when changes aren’t confirmed" description="If you change a job after it’s assigned, remind the contractor to confirm the new details.">{numSel('Reconfirmation nudge', s.reminders.reconfirm_nudge_minutes, withCurrent(AFTER, s.reminders.reconfirm_nudge_minutes, (n) => `After ${n} minutes`), (v) => rem('reconfirm_nudge_minutes', v))}</Row>
        </div>
      </Card>
      <Card>
        <CardHeader title="Alerts for your team" description="Emails to the job’s assignee, or to owners and admins." />
        <div className="divide-y divide-line-soft">
          <Row title="Job still unfilled" description="Email your team when a published job has not been filled.">{numSel('Unfilled alert', s.reminders.unfilled_alert_minutes, withCurrent(AFTER, s.reminders.unfilled_alert_minutes, (n) => `After ${n} minutes`), (v) => rem('unfilled_alert_minutes', v))}</Row>
          <Row title="Also re-text contractors who haven’t responded" description="When the unfilled alert fires, send one reminder text to contractors with no response. Costs one message each.">
            <Toggle label="Re-text contractors who have not responded" checked={s.reminders.renotify_pending} disabled={!editable || s.reminders.unfilled_alert_minutes === 0} onChange={(v) => rem('renotify_pending', v)} /></Row>
          <Row title="Onboarding reminder" description="Email invited contractors who haven’t finished onboarding. Email only — we never text someone who hasn’t consented.">{numSel('Onboarding reminder', s.reminders.onboarding_reminder_days, withCurrent([[0, 'Off'], [1, 'After 1 day'], [2, 'After 2 days'], [3, 'After 3 days'], [5, 'After 5 days'], [7, 'After 7 days'], [14, 'After 14 days']], s.reminders.onboarding_reminder_days, (n) => `After ${n} days`), (v) => rem('onboarding_reminder_days', v))}</Row>
          <Row title="Insurance expiring" description="Email your team before a contractor’s liability insurance expires (when a date is on file).">{numSel('Insurance expiry notice', s.reminders.insurance_expiry_days, withCurrent([[0, 'Off'], [7, '7 days before'], [14, '14 days before'], [30, '30 days before'], [60, '60 days before']], s.reminders.insurance_expiry_days, (n) => `${n} days before`), (v) => rem('insurance_expiry_days', v))}</Row>
        </div>
      </Card>
      <Card>
        <CardHeader title="Quiet hours" description={`Non-urgent texts wait until quiet hours end, in your organization’s time zone (${org.data!.timezone.replace(/_/g, ' ')}). Urgent jobs and messages you type yourself are sent immediately.`} />
        <div className="divide-y divide-line-soft">
          <Row title="Respect quiet hours"><Toggle label="Respect quiet hours" checked={s.quiet_hours.enabled} disabled={!editable} onChange={(v) => quiet({ enabled: v })} /></Row>
          <Row title="Don’t text between">
            <div className="flex flex-wrap items-center gap-2"><div className="w-36 sm:w-32"><Input type="time" aria-label="Quiet hours start" value={s.quiet_hours.start} disabled={!editable || !s.quiet_hours.enabled} onChange={(e) => e.target.value && quiet({ start: e.target.value })} /></div><span className="text-sm text-muted">and</span><div className="w-36 sm:w-32"><Input type="time" aria-label="Quiet hours end" value={s.quiet_hours.end} disabled={!editable || !s.quiet_hours.enabled} onChange={(e) => e.target.value && quiet({ end: e.target.value })} /></div></div>
          </Row>
        </div>
      </Card>
      <Card>
        <CardHeader title="Contractor links" />
        <Row title="Link lifetime" description="How long a contractor’s personal job link keeps working after the job’s scheduled time (or after sending, if there is no date).">
          {numSel('Link lifetime', s.default_link_ttl_hours, withCurrent([[24, '1 day'], [72, '3 days'], [168, '7 days'], [336, '14 days'], [720, '30 days']], s.default_link_ttl_hours, (n) => `${n} hours`), (v) => { setS((x) => ({ ...x, default_link_ttl_hours: v })); setDirty(true); })}
        </Row>
      </Card>
      {save.error && <ErrorNote error={save.error} />}
      {editable && <div className={cx('flex justify-end', dirty && 'sticky bottom-20 z-10 md:bottom-4')}><Button variant="dark" loading={save.isPending} disabled={!dirty} onClick={() => save.mutate()} className="shadow-md">Save changes</Button></div>}
    </>
  );
}
