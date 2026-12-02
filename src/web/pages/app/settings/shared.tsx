import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { api } from '../../../lib/api';
import type { OrgSettings } from '../../../../shared/constants';
import { Notice } from '../../../ui';

export interface OrgData {
  id: string; name: string; timezone: string; status: string; accent_color: string; logo_url: string | null; contact_email: string | null; contact_phone: string | null;
  email_display_name: string | null; settings: OrgSettings; has_dedicated_sender: boolean;
}
export const useOrg = () => useQuery({ queryKey: ['org'], queryFn: () => api.get<OrgData>('/org') });
export const ReadOnly = ({ what = 'these settings' }: { what?: string }) => <Notice tone="honey">Only owners and admins can change {what}.</Notice>;
export const Row = ({ title, description, children }: { title: ReactNode; description?: ReactNode; children: ReactNode }) => (
  <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-3.5">
    <div className="min-w-0 max-w-md flex-1 basis-56"><div className="text-sm font-medium">{title}</div>{description && <div className="mt-0.5 text-[13px] text-muted">{description}</div>}</div>
    <div className="shrink-0">{children}</div>
  </div>
);
