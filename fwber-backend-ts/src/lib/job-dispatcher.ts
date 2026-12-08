/**
 * job-dispatcher.ts — the re-dispatch seam for the `failed_jobs` table.
 *
 * WHY THIS EXISTS
 * ---------------
 * `POST /api/analytics/failed-jobs/retry-all` and `/failed-jobs/:uuid/retry`
 * previously DELETED the failed-job rows and returned `{ success: true, retried: n }`
 * without ever re-running anything. An operator pressing "retry all" after an
 * outage therefore destroyed every payload while being told it succeeded, and the
 * payloads were unrecoverable. That is the worst kind of bug: the UI says success,
 * so nobody notices the data is gone.
 *
 * The fix is a strict invariant enforced by the routes that use this module:
 *
 *     NEVER DELETE A FAILED JOB UNLESS IT WAS ACTUALLY RE-DISPATCHED.
 *
 * That invariant is why this file is a seam rather than an inline `if`. The route
 * must not need to know how dispatch works in order to respect the invariant.
 *
 * CURRENT STATE (be honest about this)
 * ------------------------------------
 * There is no job broker in this codebase. `failed_jobs` is a Laravel-style table
 * (connection / queue / payload / exception) that is read and cleared by the
 * analytics router but is never written to by any code path in the repository, and
 * no bullmq/agenda/pg-boss/rabbit dependency exists. So today every dispatch attempt
 * returns `dispatched: false`, the routes return 502, and the rows are PRESERVED.
 *
 * That is the correct behaviour: a retry that cannot retry must say so and change
 * nothing, rather than silently discard the work. When a real queue is introduced,
 * register a handler here and the routes start working with no further changes.
 *
 * ALTERNATIVES CONSIDERED
 * -----------------------
 * - Writing the payload straight back into some `jobs` table: rejected, there is no
 *   such table and inventing one would fabricate a queue that nothing consumes.
 * - Fire-and-forget `setTimeout` re-execution: rejected, it would look like success
 *   and lose the payload on a crash — the exact bug being fixed.
 * - Just deleting the `delete` call and returning success: rejected, that trades a
 *   data-loss bug for a silent no-op, which is the same lie in a different costume.
 */

/** A row from the `failed_jobs` table. */
export interface FailedJob {
  uuid: string;
  connection: string;
  queue: string;
  payload: string;
  exception: string;
}

export type DispatchResult =
  | { dispatched: true }
  | { dispatched: false; reason: string };

/**
 * A handler that knows how to put a payload back onto a given `connection`.
 * Register one per broker connection (e.g. 'redis', 'database', 'sqs').
 */
export type DispatchHandler = (job: FailedJob) => Promise<void> | void;

const handlers = new Map<string, DispatchHandler>();

/**
 * Register a re-dispatch handler for a broker connection name.
 * Idempotent per connection: the last registration wins.
 */
export function registerDispatchHandler(connection: string, handler: DispatchHandler): void {
  handlers.set(connection, handler);
}

/** Remove all registered handlers. Exists for tests; not used by production code. */
export function clearDispatchHandlers(): void {
  handlers.clear();
}

/**
 * Attempt to re-dispatch a single failed job back to its queue.
 *
 * NEVER throws: a dispatch failure is an expected outcome and must be reported so
 * the caller can preserve the row. Throwing here would let a caller's catch block
 * swallow the failure and delete anyway — which is the bug we are fixing.
 */
export async function dispatchFailedJob(job: FailedJob): Promise<DispatchResult> {
  const handler = handlers.get(job.connection);

  if (!handler) {
    return {
      dispatched: false,
      reason:
        `No dispatch handler is registered for connection "${job.connection}". ` +
        'The job was preserved; nothing was lost.',
    };
  }

  try {
    await handler(job);
    return { dispatched: true };
  } catch (err: any) {
    // Report, never propagate: the caller must keep the row on failure.
    return {
      dispatched: false,
      reason: `Re-dispatch to connection "${job.connection}" failed: ${err?.message ?? 'unknown error'}. The job was preserved.`,
    };
  }
}
