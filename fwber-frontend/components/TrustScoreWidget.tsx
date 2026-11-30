'use client';

import { useQuery } from '@tanstack/react-query';
import { BadgeCheck, Camera, Mail, MessageCircle, Shield, ShieldCheck, UserCheck } from 'lucide-react';
import { apiClient } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';

interface TrustScore {
  user_id: number;
  score: number;
  level: 'bronze' | 'silver' | 'gold';
  max_score: number;
  factors: Record<string, any>;
  next_level: string | null;
  next_level_requirements: string | null;
}

const LEVEL_STYLES: Record<string, string> = {
  bronze: 'bg-amber-700 text-white',
  silver: 'bg-slate-400 text-white',
  gold: 'bg-yellow-500 text-white',
};

// GET /api/trust-score computes and persists a 0-100 score with
// bronze/silver/gold levels, but nothing in the app ever called it —
// the reputation hub promised "profile trust signals" without any.
export function TrustScoreWidget() {
  const { token, isAuthenticated } = useAuth();

  const { data, isLoading } = useQuery<TrustScore>({
    queryKey: ['trust-score'],
    queryFn: async () => {
      const res = await apiClient.get('/trust-score', {
        headers: { Authorization: `Bearer ${token}` },
      });
      return (res as any).data ?? res;
    },
    enabled: !!token && isAuthenticated,
  });

  if (!isAuthenticated) return null;

  const factorRows = [
    { key: 'email_verified', label: 'Email verified', on: !!data?.factors?.email_verified, icon: Mail },
    { key: 'profile_verified', label: 'Profile verified', on: !!data?.factors?.profile_verified, icon: UserCheck },
    { key: 'id_verified', label: 'ID verified', on: !!data?.factors?.id_verified, icon: BadgeCheck },
  ];

  return (
    <section className="rounded-2xl border border-border dark:border-border bg-card p-6 shadow-sm dark:bg-background">
      <div className="flex items-center gap-3">
        <div className="rounded-xl bg-emerald-100 p-3 text-emerald-600 dark:bg-emerald-900/30 dark:text-emerald-300">
          <ShieldCheck className="h-6 w-6" />
        </div>
        <div>
          <h2 className="text-lg font-semibold text-foreground dark:text-foreground">Trust Score</h2>
          <p className="text-sm text-muted-foreground">Signals that tell matches you are real and reachable.</p>
        </div>
      </div>

      {isLoading || !data ? (
        <div className="mt-5 h-24 animate-pulse rounded bg-muted" />
      ) : (
        <div className="mt-5 flex flex-col gap-5 sm:flex-row sm:items-center">
          <div className="flex items-center gap-4">
            <div className="flex h-20 w-20 items-center justify-center rounded-full border-4 border-emerald-500/30">
              <span className="text-2xl font-bold text-foreground dark:text-foreground">{data.score}</span>
            </div>
            <div>
              <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wide ${LEVEL_STYLES[data.level] || LEVEL_STYLES.bronze}`}>
                {data.level}
              </span>
              <p className="mt-1 text-xs text-muted-foreground">of {data.max_score} points</p>
            </div>
          </div>
          <div className="flex-1 space-y-2">
            {factorRows.map((row) => (
              <div key={row.key} className="flex items-center gap-2 text-sm">
                <row.icon className={`h-4 w-4 ${row.on ? 'text-emerald-500' : 'text-muted-foreground'}`} />
                <span className={row.on ? 'text-foreground dark:text-foreground' : 'text-muted-foreground'}>
                  {row.label}
                </span>
                <span className="ml-auto text-xs">{row.on ? '✓' : '—'}</span>
              </div>
            ))}
            <div className="flex items-center gap-2 text-sm">
              <Camera className="h-4 w-4 text-muted-foreground" />
              <span className="text-muted-foreground">Photos</span>
              <span className="ml-auto text-xs">{data.factors?.photo_count ?? 0}</span>
            </div>
            <div className="flex items-center gap-2 text-sm">
              <MessageCircle className="h-4 w-4 text-muted-foreground" />
              <span className="text-muted-foreground">Messages sent</span>
              <span className="ml-auto text-xs">{data.factors?.message_count ?? 0}</span>
            </div>
          </div>
        </div>
      )}

      {data?.next_level_requirements && (
        <p className="mt-4 flex items-start gap-2 text-sm text-muted-foreground">
          <Shield className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
          <span>
            To reach <strong className="capitalize">{data.next_level}</strong>: {data.next_level_requirements}
          </span>
        </p>
      )}
    </section>
  );
}
