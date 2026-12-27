// @vitest-environment jsdom
//
// The links under the edit sheet's notes box. `noteLinks.test.ts` proves which addresses
// count; this proves the wiring: the sheet shows the saved notes' links, follows what is
// typed, and opens each one in a new tab without handing it this page (noopener).
//
// createRoot + React 19 act, following TodoEditSheet.copy.test.tsx — no RTL.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../api', () => ({
  createTodo: vi.fn(),
  updateTodo: vi.fn(),
}));

import { TodoEditSheet } from './TodoEditSheet';
import type { Todo } from '../types';

const TODO: Todo = {
  id: 7,
  title: "Do today's lesson + 5 flashcards",
  notes: 'Daily Cards: https://daily-cards.example.page/\n\nRead the lesson first.',
  project_id: null,
  project_name: null,
  context: '',
  tags: [],
  status: 'next_action',
  star: false,
  due_date: '',
  contact_id: null,
  deal_id: null,
  repeat: '',
  auto_star_on_due: false,
  source: 'ui',
  created_at: '2026-08-06T12:00:00Z',
  updated_at: '2026-08-06T12:00:00Z',
  completed_at: null,
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function render(todo: Todo | null = TODO) {
  await act(async () => {
    root.render(<TodoEditSheet todo={todo} projects={[]} contexts={[]} onClose={() => {}} onSaved={() => {}} />);
  });
}

const links = () => [...container.querySelectorAll<HTMLAnchorElement>('[aria-label="Links in the notes"] a')];

async function typeNotes(value: string) {
  const box = container.querySelector<HTMLTextAreaElement>('#gtd-notes')!;
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(box), 'value')?.set;
  await act(async () => {
    setter?.call(box, value);
    box.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('TodoEditSheet note links', () => {
  it('shows each link in the saved notes, opening in a new tab', async () => {
    await render();
    expect(links().map((a) => a.href)).toEqual(['https://daily-cards.example.page/']);
    const [a] = links();
    expect(a.textContent).toBe('daily-cards.example.page/');
    expect(a.target).toBe('_blank');
    expect(a.rel).toBe('noopener noreferrer');
  });

  it('follows the notes as they are typed', async () => {
    await render();
    await typeNotes('No link here any more');
    expect(container.querySelector('[aria-label="Links in the notes"]')).toBeNull();
    await typeNotes('Try https://a.example/x and https://b.example/y.');
    expect(links().map((a) => a.href)).toEqual(['https://a.example/x', 'https://b.example/y']);
  });

  it('shows nothing for a new todo', async () => {
    await render(null);
    expect(container.querySelector('[aria-label="Links in the notes"]')).toBeNull();
  });
});
