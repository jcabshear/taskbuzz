import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../../lib/api';
import { Button, ChipSelect, cx, ErrorNote, Field, Input, Modal, Notice, Segmented, Select, Textarea, useToast, Checkbox } from '../../../ui';

export interface ContractorValues {
  first_name: string; last_name: string; company: string; phone: string; email: string; category_ids: string[]; is_preferred: boolean;
  specialties: string; service_areas: string; availability: 'available' | 'unavailable'; availability_note: string;
  preferred_contact: 'sms' | 'email' | 'phone'; insurance_status: string; insurance_expires_on: string; license_info: string; notes: string;
}
export const EMPTY: ContractorValues = {
  first_name: '', last_name: '', company: '', phone: '', email: '', category_ids: [], is_preferred: false, specialties: '', service_areas: '', availability: 'available',
  availability_note: '', preferred_contact: 'sms', insurance_status: 'unknown', insurance_expires_on: '', license_info: '', notes: '',
};
export const useCategories = () => useQuery({ queryKey: ['categories'], queryFn: () => api.get<{ id: string; name: string; contractor_count: number; reachable_count: number }[]>('/categories') });

/** Format a US number as the user types: (970) 555-0142 */
export function typePhone(v: string): string {
  let d = v.replace(/\D/g, '');
  if (d.length === 11 && d.startsWith('1')) d = d.slice(1);
  d = d.slice(0, 10);
  if (d.length < 4) return d;
  if (d.length < 7) return `(${d.slice(0, 3)}) ${d.slice(3)}`;
  return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
}

/** Add or edit a contractor. Editing passes `id` and initial values. */
export function ContractorFormModal({ open, onClose, id, initial, phoneConsented }: { open: boolean; onClose: (createdId?: string) => void; id?: string; initial?: Partial<ContractorValues>; phoneConsented?: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const cats = useCategories();
  const [f, setF] = useState<ContractorValues>({ ...EMPTY, ...initial });
  const [more, setMore] = useState(!!id);
  const set = <K extends keyof ContractorValues>(k: K, v: ContractorValues[K]) => setF((s) => ({ ...s, [k]: v }));
  const m = useMutation({
    mutationFn: () => {
      const body = { ...f, phone: f.phone.trim() || null, email: f.email.trim(), insurance_expires_on: f.insurance_expires_on || '' };
      return id ? api.patch(`/contractors/${id}`, body) : api.post<{ id: string }>('/contractors', body);
    },
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['contractors'] }); qc.invalidateQueries({ queryKey: ['contractor'] }); qc.invalidateQueries({ queryKey: ['categories'] });
      toast(id ? 'Contractor updated' : 'Contractor added');
      onClose(id ? undefined : res?.id);
    },
  });
  const phoneChanged = !!id && phoneConsented && f.phone.replace(/\D/g, '').slice(-10) !== (initial?.phone ?? '').replace(/\D/g, '').slice(-10);
  return (
    <Modal open={open} onClose={() => onClose()} title={id ? 'Edit contractor' : 'Add contractor'} size="lg"
      footer={<><Button onClick={() => onClose()}>Cancel</Button><Button variant="primary" loading={m.isPending} onClick={() => m.mutate()}>{id ? 'Save changes' : 'Add contractor'}</Button></>}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); m.mutate(); }} noValidate>
        {m.error && <ErrorNote error={m.error} />}
        {!id && <Notice tone="blue" icon={ShieldAlert}>Adding a contractor does not allow you to text them. They receive job texts only after they give consent through your onboarding link.</Notice>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="First name">{(p) => <Input {...p} value={f.first_name} onChange={(e) => set('first_name', e.target.value)} autoComplete="off" />}</Field>
          <Field label="Last name">{(p) => <Input {...p} value={f.last_name} onChange={(e) => set('last_name', e.target.value)} autoComplete="off" />}</Field>
          <Field label="Company" optional className="sm:col-span-2">{(p) => <Input {...p} value={f.company} onChange={(e) => set('company', e.target.value)} autoComplete="off" />}</Field>
          <Field label="Mobile number" error={phoneChanged ? 'Changing the number clears SMS consent — it must be collected again for the new number.' : null}>{(p) => <Input {...p} type="tel" inputMode="tel" value={f.phone} onChange={(e) => set('phone', typePhone(e.target.value))} placeholder="(970) 555-0142" autoComplete="off" />}</Field>
          <Field label="Email" optional>{(p) => <Input {...p} type="email" value={f.email} onChange={(e) => set('email', e.target.value)} autoComplete="off" />}</Field>
        </div>
        <div className="space-y-1.5">
          <p className="text-[13px] font-medium text-ink-soft">Service categories</p>
          {cats.data ? <ChipSelect label="Service categories" options={cats.data} value={f.category_ids} onChange={(v) => set('category_ids', v)} /> : <p className="text-sm text-muted">Loading…</p>}
          <Checkbox className="mt-3" checked={f.is_preferred} onChange={(e) => set('is_preferred', e.target.checked)} label="Preferred contractor" description="Preferred contractors can be offered jobs first. You can also star someone for a single category from their profile." />
        </div>
        <button type="button" onClick={() => setMore((s) => !s)} aria-expanded={more} className="flex items-center gap-1 text-[13px] font-medium text-ink-soft hover:text-ink">
          <ChevronDown className={cx('size-4 transition-transform', more && 'rotate-180')} aria-hidden />{more ? 'Fewer details' : 'More details'}
        </button>
        {more && (
          <div className="grid animate-rise gap-4 sm:grid-cols-2">
            <Field label="Specialties" optional>{(p) => <Input {...p} value={f.specialties} onChange={(e) => set('specialties', e.target.value)} placeholder="Move-out cleans, carpets" />}</Field>
            <Field label="Service areas" optional hint="Separate with commas.">{(p) => <Input {...p} value={f.service_areas} onChange={(e) => set('service_areas', e.target.value)} placeholder="Grand Junction, Fruita" />}</Field>
            <div className="space-y-1.5"><p className="text-[13px] font-medium text-ink-soft">Availability</p><Segmented label="Availability" value={f.availability} onChange={(v) => set('availability', v)} options={[{ value: 'available', label: 'Available' }, { value: 'unavailable', label: 'Unavailable' }]} /></div>
            <Field label="Preferred contact">{(p) => <Select {...p} value={f.preferred_contact} onChange={(e) => set('preferred_contact', e.target.value as ContractorValues['preferred_contact'])}><option value="sms">Text message</option><option value="email">Email</option><option value="phone">Phone call</option></Select>}</Field>
            <Field label="Liability insurance">{(p) => <Select {...p} value={f.insurance_status} onChange={(e) => set('insurance_status', e.target.value)}><option value="unknown">Not known</option><option value="insured">Insured</option><option value="not_insured">Not insured</option><option value="expired">Expired</option></Select>}</Field>
            <Field label="Insurance expires" optional>{(p) => <Input {...p} type="date" value={f.insurance_expires_on} onChange={(e) => set('insurance_expires_on', e.target.value)} />}</Field>
            <Field label="License" optional className="sm:col-span-2">{(p) => <Input {...p} value={f.license_info} onChange={(e) => set('license_info', e.target.value)} placeholder="CO Master Plumber #12345" />}</Field>
            <Field label="Internal notes" optional hint="Only your team sees this. Never shown to the contractor." className="sm:col-span-2">{(p) => <Textarea {...p} value={f.notes} onChange={(e) => set('notes', e.target.value)} />}</Field>
          </div>
        )}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
