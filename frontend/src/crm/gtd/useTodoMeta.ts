// Todo-GTD — shared meta (status counts, contexts, tags, projects).
//
// The app uses flat sibling routes, so the shell unmounts on every tab switch. A
// module-level stale-while-revalidate cache keeps the tab badges and dropdowns from
// flashing empty on each switch: cached meta renders instantly, a background refetch
// follows, and every mutation calls refreshMeta() to keep the inbox badge honest.
//
// Both mounts share the same install-wide list, so there is no list id to key on.
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { editing, saveRevision } from './refreshGuard';
import { getFilters, listProjects } from './api';
import type { TodoFilters, TodoProject } from './types';

export interface TodoMeta {
  filters: TodoFilters | null;
  projects: TodoProject[];
  loaded: boolean;
}

const EMPTY: TodoMeta = { filters: null, projects: [], loaded: false };
let cache: TodoMeta = EMPTY;
const listeners = new Set<(m: TodoMeta) => void>();
let inflight: Promise<void> | null = null;
let queued: Promise<void> | null = null;
let sequence = 0;
let accepted = 0;

async function fetchMeta(yields: boolean): Promise<void> {
  const id = ++sequence;
  const revision = saveRevision();
  try {
    const [filters, projects] = await Promise.all([getFilters(), listProjects()]);
    if (id <= accepted || (yields && (revision !== saveRevision() || editing()))) return;
    accepted = id;
    cache = { filters, projects, loaded: true };
    listeners.forEach(l => l(cache));
  } catch {
    // Keep the last good snapshot on a failed refresh.
  }
}

function startFetch(yields = false): Promise<void> {
  const p = fetchMeta(yields).then(() => {
    if (inflight === p) inflight = null;
  });
  inflight = p;
  return p;
}

// A running pair may already have read one half before the write committed.
// Coalesce same-turn follow-ups, without waiting behind a possibly stuck read.
// A pull or return always starts its own pair and cannot cancel a queued write reload.
export function refreshMeta(reason?: 'pull' | 'return'): Promise<void> {
  if (reason) return startFetch(true);
  if (!inflight) return startFetch();
  if (!queued) {
    const next: Promise<void> = Promise.resolve().then(() => {
      if (queued !== next) return;
      queued = null;
      return startFetch();
    });
    queued = next;
  }
  return queued;
}

/** Test seam: reset the module cache between cases. */
export function __resetTodoMeta(): void {
  accepted = sequence;
  cache = EMPTY;
  inflight = null;
  queued = null;
}

export function useTodoMeta(): TodoMeta & { refreshMeta: () => Promise<void> } {
  const [meta, setMeta] = useState<TodoMeta>(cache);

  useEffect(() => {
    const listener = (m: TodoMeta) => setMeta(m);
    listeners.add(listener);
    void refreshMeta(); // render cached instantly, revalidate in background
    return () => { listeners.delete(listener); };
  }, []);

  const refresh = useCallback(() => refreshMeta(), []);
  return { ...meta, refreshMeta: refresh };
}

function subscribeMeta(onChange: () => void): () => void {
  const listener = () => onChange();
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/**
 * The install's timezone from the cached filters payload (#259), for components that
 * derive "today" but have no reason to hold the whole meta (TodoRow, QuickAdd). It does
 * not fetch: every GTD page renders inside TodoShell, whose `useTodoMeta` does. Undefined
 * until the payload lands, which `todayStr`/`zonedNow` treat as the browser's day.
 */
export function useListTz(): string | undefined {
  return useSyncExternalStore(subscribeMeta, () => cache.filters?.tz, () => undefined);
}
