// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useTodoSort, type SortableList } from './TodoSort';
import type { Todo } from './types';

const todo = (id: number, over: Partial<Todo>) => ({ id, title: `t${id}`, due_date: '', ...over }) as Todo;

// 1 and 2 share a created_at, as imported rows do: the id decides between them.
const ITEMS = [
  todo(1, { title: 'banana', created_at: '2026-01-02T00:00:00Z', updated_at: '2026-01-09T00:00:00Z' }),
  todo(2, {
    title: 'Apple',
    created_at: '2026-01-02T00:00:00Z',
    updated_at: '2026-01-05T00:00:00Z',
    due_date: '2026-02-02',
  }),
  todo(3, {
    title: 'cherry',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-07T00:00:00Z',
    due_date: '2026-02-01',
  }),
];

let container: HTMLDivElement;
let root: Root;

function List({ list }: { list: SortableList }) {
  const { sorted, sortControl } = useTodoSort(list);
  return (
    <>
      {sortControl}
      <output>
        {sorted(ITEMS)
          .map(t => t.id)
          .join()}
      </output>
    </>
  );
}

const show = (list: SortableList) => act(() => root.render(<List key={list} list={list} />));
const select = () => container.querySelector<HTMLSelectElement>('select[aria-label="Sort"]')!;
const order = () => container.querySelector('output')!.textContent;
const pick = (value: string) =>
  act(() => {
    select().value = value;
    select().dispatchEvent(new Event('change', { bubbles: true }));
  });

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('useTodoSort', () => {
  it('orders by each choice, and Default is the order given', () => {
    show('waiting');
    expect(order()).toBe('1,2,3');
    for (const [value, ids] of [
      ['due', '3,2,1'],
      ['newest', '2,1,3'],
      ['oldest', '3,1,2'],
      ['title', '2,1,3'],
      ['untouched', '2,3,1'],
      ['', '1,2,3'],
    ]) {
      pick(value);
      expect(order(), value).toBe(ids);
    }
  });

  it('remembers each list on its own, and offers Longest untouched on Waiting only', () => {
    show('waiting');
    pick('untouched');
    show('next');
    expect(select().value).toBe('');
    expect([...select().options].map(o => o.text)).toEqual(['Default', 'Due date', 'Newest', 'Oldest', 'A–Z']);
    show('waiting');
    expect(select().value).toBe('untouched');
    expect(order()).toBe('2,3,1');
  });

  it('falls back to Default on a stored value the list does not offer', () => {
    localStorage.setItem('todo-gtd-sort-next', 'untouched');
    show('next');
    expect(select().value).toBe('');
    expect(order()).toBe('1,2,3');
  });
});
