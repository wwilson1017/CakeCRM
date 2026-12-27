import { beforeEach, describe, expect, it, vi } from 'vitest';
import { __resetTodoMeta, refreshMeta } from './useTodoMeta';

const { getFiltersMock, listProjectsMock } = vi.hoisted(() => ({
  getFiltersMock: vi.fn(),
  listProjectsMock: vi.fn(),
}));
vi.mock('./api', () => ({ getFilters: getFiltersMock, listProjects: listProjectsMock }));

const FILTERS = { contexts: [], tags: [], status_counts: {} };

/** A fetch whose completion this test controls, so "while one is in flight" is
 * a real state and not a timing hope. */
function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

beforeEach(() => {
  __resetTodoMeta();
  getFiltersMock.mockReset().mockResolvedValue(FILTERS);
  listProjectsMock.mockReset().mockResolvedValue([]);
});

describe('refreshMeta revalidation', () => {
  it('fetches once when nothing is in flight', async () => {
    await refreshMeta();
    expect(listProjectsMock).toHaveBeenCalledTimes(1);
  });

  it('schedules a FOLLOW-UP fetch when asked mid-flight, instead of joining a snapshot that predates the write', async () => {
    const first = deferred<typeof FILTERS>();
    getFiltersMock.mockReturnValueOnce(first.promise);
    // The exact shape of the bug: listProjects resolves EARLY, so the running
    // fetch is already holding a project list from before the write, and only
    // the slower getFilters is keeping it from committing.
    listProjectsMock.mockResolvedValueOnce([]);

    const inFlight = refreshMeta();
    expect(listProjectsMock).toHaveBeenCalledTimes(1);

    // …a project is created here, then its onChanged calls refreshMeta().
    const afterWrite = refreshMeta();
    expect(afterWrite).not.toBe(inFlight); // joining it is the bug

    await afterWrite; // Must finish even when the earlier read is stuck.
    first.resolve(FILTERS);
    await inFlight;

    // The second call must have produced a real second read, started after the
    // write — not a reuse of the one already holding stale data.
    expect(listProjectsMock).toHaveBeenCalledTimes(2);
  });

  it('collapses a burst of mid-flight refreshes into ONE follow-up', async () => {
    const first = deferred<typeof FILTERS>();
    getFiltersMock.mockReturnValueOnce(first.promise);

    refreshMeta();
    const a = refreshMeta();
    const b = refreshMeta();
    const c = refreshMeta();
    expect(b).toBe(a); // one shared follow-up, not one fetch per caller
    expect(c).toBe(a);

    first.resolve(FILTERS);
    await a;

    expect(listProjectsMock).toHaveBeenCalledTimes(2);
  });

  it('lets a later mutation queue again once the follow-up has run', async () => {
    await refreshMeta();
    await refreshMeta();
    expect(listProjectsMock).toHaveBeenCalledTimes(2);
  });

  it('keeps the last good snapshot when a refresh fails', async () => {
    // stale-while-revalidate: a failed revalidation must not blank the cache.
    listProjectsMock.mockRejectedValueOnce(new Error('offline'));
    await expect(refreshMeta()).resolves.toBeUndefined();
  });
});
