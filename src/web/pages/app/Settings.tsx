import { Bell, Building2, Clock, CreditCard, FileText, MessageSquareText, Palette, ShieldCheck, UserCircle, Users, type LucideIcon } from 'lucide-react';
import { Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router';
import { useAuth } from '../../lib/auth';
import { cx, PageHeader, Select } from '../../ui';
import { Account } from './settings/Account';
import { Billing } from './settings/Billing';
import { Compliance } from './settings/Compliance';
import { Branding } from './settings/Branding';
import { JobTemplates } from './settings/JobTemplates';
import { Notifications } from './settings/Notifications';
import { Organization } from './settings/Organization';
import { Reminders } from './settings/Reminders';
import { SmsTemplates } from './settings/SmsTemplates';
import { Team } from './settings/Team';

export default function Settings() {
  const { can } = useAuth();
  const loc = useLocation();
  const nav = useNavigate();
  const items: { to: string; label: string; icon: LucideIcon; show?: boolean }[] = [
    { to: 'organization', label: 'Organization', icon: Building2 },
    { to: 'branding', label: 'Branding', icon: Palette },
    { to: 'team', label: 'Team', icon: Users },
    { to: 'reminders', label: 'Reminders & quiet hours', icon: Clock },
    { to: 'messages', label: 'Message templates', icon: MessageSquareText },
    { to: 'compliance', label: 'Texting & consent', icon: ShieldCheck },
    { to: 'job-templates', label: 'Job templates', icon: FileText },
    { to: 'notifications', label: 'Notifications', icon: Bell },
    { to: 'billing', label: 'Billing & usage', icon: CreditCard, show: can('billing.manage') },
    { to: 'account', label: 'Your account', icon: UserCircle },
  ].filter((i) => i.show !== false);
  const seg = loc.pathname.split('/')[3] ?? 'organization';
  const current = seg === 'organizations' ? 'account' : seg;
  return (
    <>
      <PageHeader title="Settings" />
      <div className="gap-8 md:flex">
        <div className="mb-4 md:hidden"><Select aria-label="Settings section" value={current} onChange={(e) => nav(`/app/settings/${e.target.value}`)}>{items.map((i) => <option key={i.to} value={i.to}>{i.label}</option>)}</Select></div>
        <nav aria-label="Settings" className="hidden w-52 shrink-0 space-y-0.5 md:block">
          {items.map((i) => (
            <NavLink key={i.to} to={`/app/settings/${i.to}`} className={({ isActive }) => cx('flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm font-medium no-underline transition-colors', isActive || (i.to === 'account' && seg === 'organizations') ? 'bg-surface text-ink shadow-xs ring-1 ring-line' : 'text-ink-soft hover:bg-line-soft')}>
              <i.icon className="size-4 text-faint" aria-hidden />{i.label}
            </NavLink>
          ))}
        </nav>
        <div className="min-w-0 flex-1 space-y-4">
          <Routes>
            <Route index element={<Navigate to="organization" replace />} />
            <Route path="organization" element={<Organization />} />
            <Route path="branding" element={<Branding />} />
            <Route path="compliance" element={<Compliance />} />
            <Route path="team" element={<Team />} />
            <Route path="reminders" element={<Reminders />} />
            <Route path="messages" element={<SmsTemplates />} />
            <Route path="job-templates" element={<JobTemplates />} />
            <Route path="notifications" element={<Notifications />} />
            <Route path="billing" element={<Billing />} />
            <Route path="account" element={<Account />} />
            <Route path="organizations" element={<Account focusOrgs />} />
            <Route path="*" element={<Navigate to="organization" replace />} />
          </Routes>
        </div>
      </div>
    </>
  );
}
