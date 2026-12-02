import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useContext, type ReactNode } from 'react';
import type { Capability, Role } from '../../shared/constants';
import { api, setCsrf } from './api';

export interface Me {
  user: { id: string; email: string; name: string; email_verified: boolean; is_platform_admin: boolean } | null;
  csrf_token?: string;
  orgs?: { id: string; name: string; timezone: string; status: string; accent_color: string; role: Role }[];
  org?: { id: string; name: string; timezone: string; status: string; accent_color: string; logo_key?: string | null; role: Role } | null;
  role?: Role | null;
  capabilities?: Capability[];
  config: { env: string; sms_provider: string; turnstile_site_key: string | null; dev_tools: boolean };
}
const Ctx = createContext<{ me: Me | undefined; loading: boolean; can: (c: Capability) => boolean; refresh: () => Promise<unknown> }>({ me: undefined, loading: true, can: () => false, refresh: async () => {} });

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['me'],
    queryFn: async () => { const me = await api.get<Me>('/auth/me'); setCsrf(me.csrf_token); return me; },
    staleTime: 60_000,
  });
  const can = (c: Capability) => !!q.data?.capabilities?.includes(c);
  return <Ctx.Provider value={{ me: q.data, loading: q.isLoading, can, refresh: () => qc.invalidateQueries({ queryKey: ['me'] }) }}>{children}</Ctx.Provider>;
}
export const useAuth = () => useContext(Ctx);
