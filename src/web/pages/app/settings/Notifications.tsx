import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errorMessage } from '../../../lib/api';
import { useAuth } from '../../../lib/auth';
import { Card, CardHeader, ErrorNote, Skeleton, Toggle, useToast } from '../../../ui';
import { Row } from './shared';

const PREFS: [string, string, string][] = [
  ['job_accepted_email', 'A contractor responds', 'When someone accepts, shows interest or sends a quote on a job you created or are assigned to.'],
  ['job_unfilled_email', 'A job needs attention', 'Still unfilled, expired, a contractor withdrew, or changes haven’t been reconfirmed.'],
  ['inbound_message_email', 'A contractor texts back', 'Replies that land in Messages.'],
  ['insurance_expiry_email', 'Insurance is expiring', 'A contractor’s liability insurance is about to expire.'],
];
export function Notifications() {
  const { me } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['notification-prefs'], queryFn: () => api.get<Record<string, boolean>>('/org/notifications') });
  const save = useMutation({
    mutationFn: (p: Record<string, boolean>) => api.put('/org/notifications', p),
    onMutate: (p) => { qc.setQueryData(['notification-prefs'], (old: Record<string, boolean> | undefined) => ({ ...(old ?? {}), ...p })); },
    onError: (e) => { toast(errorMessage(e), 'error'); qc.invalidateQueries({ queryKey: ['notification-prefs'] }); },
    onSuccess: () => toast('Preference saved'),
  });
  return (
    <Card>
      <CardHeader title="Email notifications" description={<>Sent to <strong className="font-medium text-ink-soft">{me?.user?.email}</strong> for {me?.org?.name}. These are your personal preferences.</>} />
      {q.isLoading && <Skeleton className="h-48" />}
      {q.error && <ErrorNote error={q.error} retry={() => q.refetch()} />}
      {q.data && <div className="divide-y divide-line-soft">{PREFS.map(([k, t, d]) => <Row key={k} title={t} description={d}><Toggle label={t} checked={q.data[k] !== false} onChange={(v) => save.mutate({ [k]: v })} /></Row>)}</div>}
    </Card>
  );
}
