// Cooperative slicing for heavy audio set-up (noise, reverb and cricket buffers, loop building): the work is
// written as a generator that yields between small chunks, and `runSliced` runs it in short bursts between
// frames so no single task blocks the main thread for long. `drain` runs the same generator synchronously
// (tests, and code paths that need the result at once).

/** Longest burst of work per slice, ms. */
export const SLICE_BUDGET_MS = 4;

export type Steps<T> = Generator<void, T, void>;

/** Run a generator to completion synchronously. */
export function drain<T>(steps: Steps<T>): T {
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}

const now: () => number = typeof performance !== 'undefined' && typeof performance.now === 'function'
  ? () => performance.now()
  : () => Date.now();

/** Wait for the next idle moment (or the next macrotask where requestIdleCallback is missing). */
export function nextSlice(): Promise<void> {
  return new Promise<void>((resolve) => {
    const g = globalThis as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number };
    if (typeof g.requestIdleCallback === 'function') g.requestIdleCallback(() => resolve(), { timeout: 60 });
    else setTimeout(resolve, 0);
  });
}

export class SliceAborted extends Error {
  constructor() { super('aborted'); this.name = 'SliceAborted'; }
}

/**
 * Run a generator in bursts of at most `budgetMs`, yielding to the event loop in between.
 * `aborted()` is checked before every burst; when it turns true the promise rejects with SliceAborted.
 */
export async function runSliced<T>(steps: Steps<T>, opts: { budgetMs?: number; aborted?: () => boolean } = {}): Promise<T> {
  const budget = opts.budgetMs ?? SLICE_BUDGET_MS;
  for (;;) {
    if (opts.aborted?.()) { steps.return(undefined as never); throw new SliceAborted(); }
    const t0 = now();
    do {
      const r = steps.next();
      if (r.done) return r.value;
    } while (now() - t0 < budget);
    await nextSlice();
  }
}
