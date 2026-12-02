import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ShieldCheck } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { smsSegments, STOP_FOOTER } from '../../../../shared/constants';
import { api } from '../../../lib/api';
import { useAuth } from '../../../lib/auth';
import { Badge, Button, Card, CardHeader, cx, ErrorNote, Notice, Skeleton, Textarea, useToast } from '../../../ui';
import { ReadOnly } from './shared';

export interface Tpl { kind: string; label: string; variables: string[]; default_body?: string; built_in?: string; body: string; customized?: boolean }
const VAR_HELP: Record<string, string> = { org: 'Your business name', title: 'Job title', when: 'Date and time', where: 'City and state (never the street address)', pay: 'Compensation', link: 'The contractor’s personal link (required)' };

/** What the contractor would actually receive, including the language TaskBuzz always adds. */
export function renderPreview(body: string, kind: string, orgName: string): string {
  const sample: Record<string, string> = { org: orgName, title: 'House cleaning', when: 'Thu, Dec 10 at 10 AM', where: 'Grand Junction, CO', pay: '$150', link: 'https://taskbuzz.app/j/Ab3xK9pQ2mT7vN4cR8yZ1w' };
  let b = body.replace(/\{(\w+)\}/g, (m, k: string) => sample[k] ?? '').split('\n').map((l) => l.trimEnd()).filter((l, i, a) => l !== '' || (i > 0 && a[i - 1] !== '')).join('\n').trim();
  if (!body.includes('{link}')) b = `${b}\n${sample.link}`;
  if (!/^TaskBuzz[:\s]/i.test(b)) b = `TaskBuzz: ${b}`;
  if (kind === 'job_notification' && !/\bSTOP\b/.test(b)) b = `${b}\n${STOP_FOOTER}`;
  return b;
}

export function TemplateEditor({ t, orgName, editable, onSave, onReset, saving, error, resetLabel = 'Reset to default' }: { t: Tpl; orgName: string; editable: boolean; onSave: (body: string) => void; onReset: () => void; saving: boolean; error: unknown; resetLabel?: string }) {
  const [body, setBody] = useState(t.body);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => setBody(t.body), [t.body]);
  const insert = (v: string) => {
    const el = ref.current, token = `{${v}}`;
    const s = el?.selectionStart ?? body.length, e = el?.selectionEnd ?? body.length;
    setBody(body.slice(0, s) + token + body.slice(e));
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(s + token.length, s + token.length); });
  };
  const preview = renderPreview(body, t.kind, orgName);
  const seg = smsSegments(preview);
  const missingLink = !body.includes('{link}');
  const otherLink = /https?:\/\/|bit\.ly|tinyurl/i.test(body.replace('{link}', ''));
  const problem = missingLink ? 'Add {link} so contractors can respond.' : otherLink ? 'Templates can’t contain other links.' : body.length > 600 ? 'Keep the template under 600 characters.' : null;
  return (
    <Card>
      <CardHeader title={<span className="flex items-center gap-2">{t.label}{t.customized && <Badge tone="honey">Customized</Badge>}</span>} />
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <div className="min-w-0">
          <Textarea ref={ref} aria-label={`${t.label} template`} rows={Math.max(4, body.split('\n').length + 2)} value={body} onChange={(e) => setBody(e.target.value)} disabled={!editable} className="font-mono text-[13px]" aria-invalid={!!problem || undefined} />
          {problem && <p className="mt-1 text-xs text-danger">{problem}</p>}
          <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="Insert a variable">
            {t.variables.map((v) => <button key={v} type="button" disabled={!editable} title={VAR_HELP[v]} onClick={() => insert(v)} className="rounded-md border border-line bg-canvas px-2 py-1 font-mono text-xs text-ink-soft hover:border-faint disabled:opacity-50">{`{${v}}`}</button>)}
          </div>
          {error != null && <div className="mt-3"><ErrorNote error={error} /></div>}
          {editable && <div className="mt-3 flex flex-wrap gap-2"><Button variant="dark" loading={saving} disabled={!!problem || body === t.body} onClick={() => onSave(body)}>Save template</Button><Button variant="ghost" disabled={saving} onClick={onReset}>{resetLabel}</Button></div>}
        </div>
        <div className="min-w-0">
          <p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-faint">Preview</p>
          <div className="rounded-xl bg-canvas p-3"><div className="whitespace-pre-wrap break-words rounded-2xl rounded-bl-md border border-line bg-surface px-3.5 py-2.5 text-sm leading-relaxed">{preview}</div></div>
          <p className={cx('tabular mt-2 text-xs', seg.segments > 2 ? 'text-warning' : 'text-muted')}>{seg.length} characters · {seg.segments} segment{seg.segments === 1 ? '' : 's'} ({seg.encoding}){seg.segments > 2 && ' — shorter messages cost less and arrive more reliably'}{seg.encoding === 'UCS-2' && ' · special characters or emoji reduce the room per segment'}</p>
        </div>
      </div>
    </Card>
  );
}

export function SmsTemplates() {
  const { me, can } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['sms-templates'], queryFn: () => api.get<Tpl[]>('/org/sms-templates') });
  const [active, setActive] = useState('');
  const save = useMutation({
    mutationFn: (v: { kind: string; body: string | null }) => { setActive(v.kind); return api.put(`/org/sms-templates/${v.kind}`, { body: v.body }); },
    onSuccess: (_d, v) => { toast(v.body ? 'Template saved' : 'Template reset to default'); qc.invalidateQueries({ queryKey: ['sms-templates'] }); },
  });
  return (
    <>
      {!can('org.manage') && <ReadOnly what="message templates" />}
      <Notice tone="blue" icon={ShieldCheck}>Every text starts with <strong>“TaskBuzz:”</strong> and job notifications always end with <strong>“{STOP_FOOTER}”</strong> — these are added automatically if you leave them out. <code className="font-mono">{'{link}'}</code> is required, and no other links are allowed.</Notice>
      {q.isLoading && <Skeleton className="h-72 rounded-lg" />}
      {q.error && <ErrorNote error={q.error} retry={() => q.refetch()} />}
      {q.data?.map((t) => <TemplateEditor key={t.kind} t={t} orgName={me?.org?.name ?? 'Your business'} editable={can('org.manage')} saving={save.isPending && active === t.kind} error={active === t.kind ? save.error : null}
        onSave={(body) => save.mutate({ kind: t.kind, body })} onReset={() => save.mutate({ kind: t.kind, body: null })} />)}
    </>
  );
}
