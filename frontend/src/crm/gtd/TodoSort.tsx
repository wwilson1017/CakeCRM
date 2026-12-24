import { useCallback, useState } from 'react';
import { IconArrowUpDown } from '../../shared/icons';
import type { Todo } from './types';
import { parseUTC } from './util';

/**
 * The one sort dropdown on Contexts, To Do, Someday and Waiting. It orders the to-dos INSIDE a
 * page's groups and never the groups themselves. Each list keeps its own choice, per device, in
 * localStorage; the default order is the server's and is stored as nothing.
 */
export type SortableList = 'contexts' | 'next' | 'someday' | 'waiting';

const byTime = (a: string, b: string) => parseUTC(a).getTime() - parseUTC(b).getTime();
const oldest = (a: Todo, b: Todo) => byTime(a.created_at, b.created_at) || a.id - b.id;

const SORTS = {
  due: {
    label: 'Due date',
    compare: (a: Todo, b: Todo) => (a.due_date || '9999-99-99').localeCompare(b.due_date || '9999-99-99'),
  },
  newest: { label: 'Newest', compare: (a: Todo, b: Todo) => oldest(b, a) },
  oldest: { label: 'Oldest', compare: oldest },
  title: {
    label: 'A–Z',
    compare: (a: Todo, b: Todo) =>
      a.title.trim().localeCompare(b.title.trim(), undefined, { sensitivity: 'base', numeric: true }),
  },
  untouched: {
    label: 'Longest untouched',
    compare: (a: Todo, b: Todo) => byTime(a.updated_at, b.updated_at),
  },
};
type SortKey = keyof typeof SORTS;

const keysFor = (list: SortableList) =>
  (Object.keys(SORTS) as SortKey[]).filter(k => k !== 'untouched' || list === 'waiting');

const storageKey = (list: SortableList) => `todo-gtd-sort-${list}`;

function readSort(list: SortableList): SortKey | '' {
  try {
    const stored = localStorage.getItem(storageKey(list));
    return keysFor(list).find(k => k === stored) ?? '';
  } catch {
    return ''; // storage blocked
  }
}

/** A list's sort: the order to apply to each group, and the dropdown that picks it. */
export function useTodoSort(list: SortableList) {
  const [sort, setSort] = useState(() => readSort(list));

  const sorted = useCallback(
    (items: Todo[]) => (sort ? [...items].sort(SORTS[sort].compare) : items),
    [sort],
  );

  const choose = (next: SortKey | '') => {
    setSort(next);
    try {
      if (next) localStorage.setItem(storageKey(list), next);
      else localStorage.removeItem(storageKey(list));
    } catch {
      // Not remembered — still applied for this page.
    }
  };

  return {
    // Stable per choice: Someday's collection memos key on the array it returns.
    sorted,
    sortControl: (
      <label className="inline-flex shrink-0 items-center gap-1 text-sm text-muted md:gap-2">
        <IconArrowUpDown className="h-4 w-4 md:hidden" aria-hidden="true" />
        <span className="hidden md:inline">Sort</span>
        <select
          value={sort}
          onChange={e => choose(e.target.value as SortKey | '')}
          aria-label="Sort"
          className={`w-28 rounded-lg border bg-cream px-2 py-2 text-sm text-ellipsis focus:border-brand focus:outline-none md:w-auto ${
            sort ? 'border-brand text-brand-ink' : 'border-line text-charcoal'
          }`}
        >
          <option value="">Default</option>
          {keysFor(list).map(k => (
            <option key={k} value={k}>
              {SORTS[k].label}
            </option>
          ))}
        </select>
      </label>
    ),
  };
}
