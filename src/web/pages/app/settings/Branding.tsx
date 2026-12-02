import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Upload } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { contrastRatio, readableOn } from '../../../../shared/constants';
import { api, errorMessage } from '../../../lib/api';
import { useAuth } from '../../../lib/auth';
import { Button, Card, CardHeader, ErrorNote, Field, Input, Notice, Skeleton, useToast } from '../../../ui';
import { ReadOnly, useOrg } from './shared';

const HEX = /^#[0-9a-fA-F]{6}$/;
const SWATCHES = ['#F5B82E', '#18181B', '#1D4ED8', '#0F766E', '#15803D', '#B91C1C', '#7C3AED', '#C2410C'];

export function Branding() {
  const { can, refresh } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const org = useOrg();
  const editable = can('org.manage');
  const [color, setColor] = useState('#F5B82E');
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => { if (org.data) setColor(org.data.accent_color); }, [org.data]);
  const done = async (msg: string) => { toast(msg); await qc.invalidateQueries({ queryKey: ['org'] }); await refresh(); };
  const save = useMutation({ mutationFn: () => api.patch('/org', { accent_color: color }), onSuccess: () => done('Accent colour saved') });
  const upload = useMutation({ mutationFn: (f: File) => { const fd = new FormData(); fd.append('file', f); return api.post('/org/logo', fd); }, onSuccess: () => done('Logo updated'), onError: (e) => toast(errorMessage(e), 'error') });
  const removeLogo = useMutation({ mutationFn: () => api.del('/org/logo'), onSuccess: () => done('Logo removed'), onError: (e) => toast(errorMessage(e), 'error') });
  if (org.isLoading) return <Skeleton className="h-80 rounded-lg" />;
  if (org.error) return <ErrorNote error={org.error} retry={() => org.refetch()} />;
  const valid = HEX.test(color);
  const preview = valid ? color : org.data!.accent_color;
  const text = readableOn(preview);
  const best = Math.max(contrastRatio(preview, '#18181B'), contrastRatio(preview, '#FFFFFF'));
  const lowContrast = valid && best < 4.5;
  return (
    <>
      {!editable && <ReadOnly what="branding" />}
      <Card>
        <CardHeader title="Logo" description="Shown on contractor job pages and onboarding. PNG, JPEG or WebP, up to 512 KB." />
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex h-16 w-40 items-center justify-center rounded-md border border-dashed border-line bg-canvas p-2">
            {org.data!.logo_url ? <img src={org.data!.logo_url} alt={`${org.data!.name} logo`} className="max-h-full max-w-full object-contain" /> : <span className="text-xs text-faint">No logo</span>}
          </div>
          {editable && <div className="flex gap-2">
            <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" aria-label="Choose logo file" onChange={(e) => { const f = e.target.files?.[0]; if (f) upload.mutate(f); e.target.value = ''; }} />
            <Button icon={Upload} loading={upload.isPending} onClick={() => file.current?.click()}>{org.data!.logo_url ? 'Replace' : 'Upload logo'}</Button>
            {org.data!.logo_url && <Button variant="ghost" loading={removeLogo.isPending} onClick={() => removeLogo.mutate()}>Remove</Button>}
          </div>}
        </div>
      </Card>
      <Card>
        <CardHeader title="Accent colour" description="Used for buttons and highlights on the pages your contractors see." />
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
          <div className="space-y-4">
            <div className="flex items-end gap-3">
              <input type="color" aria-label="Pick accent colour" value={valid ? color : '#F5B82E'} onChange={(e) => setColor(e.target.value.toUpperCase())} disabled={!editable} className="h-11 w-14 shrink-0 rounded-md border border-line bg-surface p-1 sm:h-9" />
              <Field label="Hex value" error={!valid ? 'Use a 6-digit hex colour like #F5B82E' : null} className="flex-1">{(p) => <Input {...p} value={color} onChange={(e) => setColor(e.target.value.trim())} maxLength={7} disabled={!editable} className="font-mono uppercase" />}</Field>
            </div>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Suggested colours">
              {SWATCHES.map((s) => <button key={s} type="button" disabled={!editable} aria-label={`Use ${s}`} aria-pressed={color.toUpperCase() === s} onClick={() => setColor(s)} className="size-8 rounded-full border-2 border-surface shadow-xs ring-1 ring-line aria-pressed:ring-2 aria-pressed:ring-ink" style={{ background: s }} />)}
            </div>
            {lowContrast && <Notice tone="red" icon={AlertTriangle}>This colour doesn’t have enough contrast for readable buttons ({best.toFixed(1)}:1, needs 4.5:1). Choose a lighter or darker shade.</Notice>}
            {save.error && <ErrorNote error={save.error} />}
            {editable && <Button variant="dark" loading={save.isPending} disabled={!valid || lowContrast || color.toUpperCase() === org.data!.accent_color.toUpperCase()} onClick={() => save.mutate()}>Save colour</Button>}
          </div>
          <div aria-label="Preview of a contractor job page" className="overflow-hidden rounded-xl border border-line bg-canvas shadow-sm">
            <div className="flex items-center gap-2.5 border-b border-line bg-surface px-4 py-3">
              {org.data!.logo_url ? <img src={org.data!.logo_url} alt="" className="h-7 max-w-24 object-contain" /> : <span className="flex size-8 items-center justify-center rounded-md text-sm font-semibold" style={{ background: preview, color: text }}>{org.data!.name[0]?.toUpperCase()}</span>}
              <span className="truncate text-sm font-semibold">{org.data!.name}</span>
            </div>
            <div className="space-y-3 p-4">
              <div><p className="text-xs font-medium uppercase tracking-wide" style={{ color: contrastRatio(preview, '#F8F9FB') >= 4.5 ? preview : '#71717A' }}>New job</p><p className="font-semibold">House cleaning</p><p className="text-[13px] text-muted">Thu, Dec 10 at 10 AM · Grand Junction, CO</p></div>
              <div className="flex h-11 items-center justify-center rounded-lg text-sm font-semibold" style={{ background: preview, color: text }}>Accept job</div>
              <div className="flex h-10 items-center justify-center rounded-lg border border-line bg-surface text-sm font-medium text-ink-soft">Decline</div>
              <p className="text-center text-[11px] text-faint">Sent with TaskBuzz</p>
            </div>
          </div>
        </div>
      </Card>
    </>
  );
}
