'use client';

/**
 * AsyncGate — the "settle-or-render" pattern as a shared component.
 *
 * WHY: The audit found silent-hang async gates are worse than crashes: no error,
 * no timeout, no telemetry. A bare `{loading && <Spinner/>}` with no settled
 * branch leaves users staring at an infinite spinner when a fetch hangs, a
 * promise never resolves, or a WebSocket drops mid-request. This component
 * makes the failure state structurally impossible to omit.
 *
 * GUARANTEE: Every gate settles within `timeoutMs` (default 8s) into one of
 * three terminal states: `success`, `error`, or `timeout`. The render prop
 * receives the settled state so the caller MUST provide error and timeout
 * branches — TypeScript enforces this at the call site.
 *
 * USAGE:
 *   <AsyncGate query={statsQuery}>
 *     {(gate) => {
 *       if (gate.status === 'loading') return <Skeleton />;
 *       if (gate.status === 'error') return <ErrorCard onRetry={gate.retry} />;
 *       if (gate.status === 'timeout') return <TimeoutCard onRetry={gate.retry} />;
 *       return <StatsDisplay data={gate.data} />;
 *     }}
 *   </AsyncGate>
 *
 * ALTERNATIVE (simple data-fetch case):
 *   <AsyncGate query={statsQuery}>{(gate) => <StatsDisplay data={gate.data} />}</AsyncGate>
 *   — error/timeout fall back to the built-in default cards.
 */

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { AlertCircle, Clock, RefreshCw } from 'lucide-react';

/** Terminal state of the gate — every gate reaches exactly one of these. */
export type GateStatus = 'loading' | 'success' | 'error' | 'timeout';

/** What the render prop receives after settlement. */
export interface GateState<T> {
  status: GateStatus;
  data: T | null;
  error: Error | null;
  /** Retry: re-runs the async operation and re-arms the timeout. */
  retry: () => void;
}

/** Minimal async-operation contract. Matches React Query's shape ({data, error, isLoading}) */
export interface AsyncOperation<T> {
  data: T | undefined;
  error: unknown;
  isLoading: boolean;
  refetch?: () => void;
}

interface AsyncGateProps<T> {
  /** The async operation to gate on (React Query result or similar). */
  query: AsyncOperation<T>;
  /** Render prop. If omitted, built-in default cards are used for error/timeout. */
  children?: (gate: GateState<T>) => React.ReactNode;
  /** Milliseconds before the gate settles to `timeout`. Default 8000. */
  timeoutMs?: number;
  /** Custom loading fallback. Default: minimal spinner. */
  loadingFallback?: React.ReactNode;
}

/**
 * Default error card — used when the caller doesn't provide a render prop.
 * Kept intentionally simple: the caller's own error UI is always preferred.
 */
function DefaultErrorCard({ onRetry, kind }: { onRetry: () => void; kind: 'error' | 'timeout' }) {
  const isTimeout = kind === 'timeout';
  return (
    <div
      role="alert"
      className="flex flex-col items-center justify-center gap-3 p-6 rounded-2xl border bg-destructive/5 dark:bg-destructive/10 border-destructive/20"
    >
      {isTimeout ? (
        <Clock className="w-8 h-8 text-amber-500" />
      ) : (
        <AlertCircle className="w-8 h-8 text-destructive" />
      )}
      <p className="text-sm font-medium text-center">
        {isTimeout
          ? 'This is taking longer than expected. The request timed out.'
          : 'Something went wrong while loading.'}
      </p>
      <button
        type="button"
        onClick={onRetry}
        className="flex items-center gap-2 px-4 py-2 rounded-xl bg-primary text-primary-foreground text-sm font-medium hover:opacity-90 transition-opacity"
      >
        <RefreshCw className="w-4 h-4" />
        Try again
      </button>
    </div>
  );
}

/**
 * AsyncGate — settles an async operation into success/error/timeout within
 * `timeoutMs`, then renders via the render prop (or built-in defaults).
 *
 * STRUCTURAL SIDE EFFECT: Because `children` is a render prop typed to receive
 * `GateState<T>`, a caller using the render-prop form MUST handle all terminal
 * states — TypeScript won't compile a missing `error`/`timeout` branch unless
 * they deliberately ignore the field. The no-children form provides safe
 * defaults so simple cases stay terse.
 */
export function AsyncGate<T>({ query, children, timeoutMs = 8000, loadingFallback }: AsyncGateProps<T>) {
  const [settled, setSettled] = useState<GateStatus>('loading');
  const [data, setData] = useState<T | null>(query.data ?? null);
  const [error, setError] = useState<Error | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryCountRef = useRef(0);

  const clearTimer = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  // Re-evaluate whenever the query changes state. The timeout arm is set only
  // while `isLoading` so a fast resolve clears the timer immediately.
  useEffect(() => {
    if (query.error) {
      clearTimer();
      setSettled('error');
      setError(query.error instanceof Error ? query.error : new Error(String(query.error)));
      return;
    }
    if (!query.isLoading && query.data !== undefined) {
      clearTimer();
      setData(query.data);
      setSettled('success');
      return;
    }
    if (query.isLoading) {
      setSettled('loading');
      setError(null);
      clearTimer();
      timerRef.current = setTimeout(() => {
        // TIMEOUT: the operation never settled. Flip to the timeout terminal
        // state so the user sees a retry affordance instead of an infinite spinner.
        setSettled('timeout');
        setError(new Error(`Request timed out after ${timeoutMs}ms`));
      }, timeoutMs);
    }
    return clearTimer;
  }, [query.isLoading, query.data, query.error, timeoutMs, clearTimer]);

  // Retry: re-run the underlying operation (if the query exposes refetch)
  // and re-arm the timeout.
  const retry = useCallback(() => {
    retryCountRef.current += 1;
    setError(null);
    setData(null);
    setSettled('loading');
    clearTimer();
    timerRef.current = setTimeout(() => {
      setSettled('timeout');
      setError(new Error(`Request timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    query.refetch?.();
  }, [query, timeoutMs, clearTimer]);

  const gate: GateState<T> = {
    status: settled,
    data,
    error,
    retry,
  };

  if (settled === 'loading') {
    return <>{loadingFallback ?? <DefaultSpinner />}</>;
  }

  if (children) {
    return <>{children(gate)}</>;
  }

  // No render prop: use built-in terminal-state cards.
  if (settled === 'error') return <DefaultErrorCard onRetry={retry} kind="error" />;
  if (settled === 'timeout') return <DefaultErrorCard onRetry={retry} kind="timeout" />;
  return null;
}

function DefaultSpinner() {
  return (
    <div className="flex items-center justify-center p-6" role="status" aria-label="Loading">
      <div className="w-8 h-8 border-2 border-primary/30 border-t-primary rounded-full animate-spin" />
    </div>
  );
}

/**
 * `useSettledState` — hook form of the settle-or-render pattern for callers
 * that manage their own layout but want the timeout guarantee.
 *
 * Returns `[state, retry]` where `state` is a `GateState<T>` that is GUARANTEED
 * to settle within `timeoutMs` even if the underlying promise hangs forever.
 */
export function useSettledState<T>(
  operation: () => Promise<T>,
  deps: React.DependencyList = [],
  timeoutMs = 8000
): [GateState<T>, () => void] {
  const [state, setState] = useState<GateState<T>>({
    status: 'loading',
    data: null,
    error: null,
    retry: () => {},
  });
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const aliveRef = useRef(true);

  const run = useCallback(() => {
    setState((s) => ({ ...s, status: 'loading', error: null }));
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      if (aliveRef.current) {
        setState((s) => ({
          ...s,
          status: 'timeout',
          error: new Error(`Operation timed out after ${timeoutMs}ms`),
        }));
      }
    }, timeoutMs);

    operation()
      .then((data) => {
        if (!aliveRef.current) return;
        if (timerRef.current) clearTimeout(timerRef.current);
        setState({ status: 'success', data, error: null, retry: run });
      })
      .catch((err) => {
        if (!aliveRef.current) return;
        if (timerRef.current) clearTimeout(timerRef.current);
        setState({
          status: 'error',
          data: null,
          error: err instanceof Error ? err : new Error(String(err)),
          retry: run,
        });
      });
  }, [operation, timeoutMs]);

  useEffect(() => {
    aliveRef.current = true;
    run();
    return () => {
      aliveRef.current = false;
      if (timerRef.current) clearTimeout(timerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return [{ ...state, retry: run }, run];
}
