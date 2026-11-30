'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarCheck, Flame, Loader2 } from 'lucide-react';
import { apiClient } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
import { Button } from '@/components/ui/button';

interface CheckinStatus {
  checked_in: boolean;
  streak: number;
  tokens_earned: number;
  token_balance: number;
  message: string;
}

// Daily check-in (streak + FWB reward) had a complete backend
// (GET/POST /user/checkin) but no UI anywhere, leaving the
// daily_checkin and streak achievements unreachable from the app.
export function DailyCheckinWidget() {
  const { token, isAuthenticated } = useAuth();
  const queryClient = useQueryClient();
  const [claiming, setClaiming] = useState(false);
  const [justEarned, setJustEarned] = useState<number | null>(null);

  const { data, isLoading } = useQuery<CheckinStatus>({
    queryKey: ['daily-checkin'],
    queryFn: async () => {
      const res = await apiClient.get('/user/checkin', {
        headers: { Authorization: `Bearer ${token}` },
      });
      return (res as any).data ?? res;
    },
    enabled: !!token && isAuthenticated,
  });

  if (!isAuthenticated) return null;

  const claim = async () => {
    if (!token || claiming) return;
    setClaiming(true);
    try {
      const res = await apiClient.post('/user/checkin', {}, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const body: CheckinStatus = (res as any).data ?? res;
      setJustEarned(body.tokens_earned);
      queryClient.setQueryData(['daily-checkin'], body);
      // The claim can unlock achievements + pays into the wallet.
      queryClient.invalidateQueries({ queryKey: ['achievements'] });
      queryClient.invalidateQueries({ queryKey: ['wallet'] });
    } catch {
      // Status refetch below restores the true state.
      queryClient.invalidateQueries({ queryKey: ['daily-checkin'] });
    } finally {
      setClaiming(false);
    }
  };

  return (
    <div className="rounded-xl border border-border bg-card p-5 dark:border-border dark:bg-card">
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <CalendarCheck className="h-4 w-4 text-emerald-500" />
          <span className="text-sm font-medium text-foreground dark:text-foreground">
            Daily Check-in
          </span>
        </div>
        {data && data.streak > 0 && (
          <span className="inline-flex items-center gap-1 text-xs font-medium text-orange-500" title={`${data.streak}-day streak`}>
            <Flame className="h-3.5 w-3.5" />
            {data.streak}
          </span>
        )}
      </div>

      {isLoading || !data ? (
        <div className="h-9 animate-pulse rounded bg-muted" />
      ) : data.checked_in ? (
        <p className="text-sm text-muted-foreground">
          {justEarned
            ? `Checked in — earned ${justEarned} FWB. See you tomorrow!`
            : 'Checked in today. Come back tomorrow to keep the streak!'}
        </p>
      ) : (
        <>
          <p className="mb-3 text-sm text-muted-foreground">
            Claim today&apos;s reward and build your streak.
          </p>
          <Button onClick={claim} disabled={claiming} className="w-full" size="sm">
            {claiming ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Claim Daily Bonus'}
          </Button>
        </>
      )}
    </div>
  );
}
