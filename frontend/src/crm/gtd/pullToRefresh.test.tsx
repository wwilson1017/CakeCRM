// @vitest-environment jsdom
//
// Pulling down at the top of a list reloads it and the shared meta, with a spinner until
// they answer. A short pull, a sideways or upward move, a page already scrolled, a sheet
// over the list and a field with text in it all leave the gesture alone.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  getFilters: vi.fn(),
  listProjects: vi.fn(),
  listTodos: vi.fn(),
  todayTodos: vi.fn(),
  updateTodo: vi.fn(),
  createTodo: vi.fn(),
  getReviewStatus: vi.fn(),
  markReviewDone: vi.fn(),
}));
vi.mock('./api', () => api);
import { notifyTodosChanged } from './hooks';
import { NextActionsPage } from './NextActionsPage';
import { ProjectsPage } from './ProjectsPage';
import { ReviewPage } from './ReviewPage';
import { __resetTodoMeta } from './useTodoMeta';
import { TodayPage } from './TodayPage';
import { trackSave } from './refreshGuard';
import { WaitingPage } from './WaitingPage';

let container: HTMLDivElement;
let root: Root;

async function show(page: React.ReactNode) {
  await act(async () => {
    root.render(<MemoryRouter>{page}</MemoryRouter>);
  });
}

async function touch(type: string, at: [number, number][], target: Element, cancelable = true) {
  const e = new Event(type, { bubbles: true, cancelable });
  Object.assign(e, { touches: at.map(([clientX, clientY]) => ({ clientX, clientY })) });
  await act(async () => {
    target.dispatchEvent(e);
  });
  return e;
}

/** One finger down at (100, 100), moved by (dx, dy), and lifted. Answers the move. */
async function pull(dy: number, { dx = 0, on = container as Element } = {}) {
  await touch('touchstart', [[100, 100]], on);
  const move = await touch('touchmove', [[100 + dx, 100 + dy]], on);
  await touch('touchend', [], on);
  return move;
}

const inbox = () => container.querySelector('a[href$="/inbox"]')?.textContent;
const spinner = () => container.querySelector('[aria-label="Refreshing"]');

beforeEach(() => {
  __resetTodoMeta();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.clearAllMocks();
  api.getFilters.mockResolvedValue({ contexts: [], tags: [], status_counts: {} });
  api.listProjects.mockResolvedValue([]);
  api.listTodos.mockResolvedValue([]);
  api.todayTodos.mockResolvedValue([]);
  api.getReviewStatus.mockResolvedValue({});
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
  vi.useRealTimers();
  Object.assign(window, { scrollY: 0 });
});

describe('refresh on return', () => {
  it('ignores hidden events, combines visible and focus, and retries quietly on pageshow after two seconds', async () => {
    await show(<TodayPage />);
    vi.useFakeTimers();
    api.todayTodos.mockClear().mockRejectedValueOnce(new Error('offline'));
    api.getFilters.mockClear();
    Object.assign(window, { scrollY: 300 });
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    const resume = () =>
      act(async () => {
        document.dispatchEvent(new Event('visibilitychange'));
        window.dispatchEvent(new Event('focus'));
        window.dispatchEvent(new Event('pageshow'));
      });
    await resume();
    expect(api.todayTodos).not.toHaveBeenCalled();
    visibility.mockRestore();
    const before = container.textContent;
    await resume();
    await vi.advanceTimersByTimeAsync(1999);
    await resume();
    expect(api.todayTodos).toHaveBeenCalledTimes(1);
    expect(api.getFilters).toHaveBeenCalledTimes(1);
    expect(spinner()).toBeNull();
    expect(window.scrollY).toBe(300);
    expect(container.textContent).toBe(before);
    await vi.advanceTimersByTimeAsync(1);
    await act(async () => {
      window.dispatchEvent(new Event('pageshow'));
    });
    expect(api.todayTodos).toHaveBeenCalledTimes(2);
  });

  it('gets new badges past a stuck read and ignores the late answer', async () => {
    let finish!: (value: unknown) => void;
    api.getFilters.mockReturnValue(new Promise((r) => (finish = r)));
    await show(<TodayPage />);
    api.getFilters.mockResolvedValue({ name: 'New list', status_counts: { inbox: 3 } });
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(inbox()).toBe('Inbox3');
    await act(async () => finish({ name: 'Old list', status_counts: { inbox: 1 } }));
    expect(inbox()).toBe('Inbox3');
  });

  it('drops a late return after an intervening save, including counts', async () => {
    await show(<TodayPage />);
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    api.getFilters.mockReturnValueOnce(pending.then(() => ({ status_counts: { inbox: 7 } })));
    api.todayTodos.mockReturnValueOnce(pending.then(() => [
      { id: 1, title: 'Stale', tags: [], star: true },
    ]));
    const before = container.textContent;
    window.dispatchEvent(new Event('focus'));
    await trackSave(Promise.resolve());
    await act(async () => finish());
    expect(container.textContent).toBe(before);
  });

  it('still refreshes with the Filters panel open, and leaves it open', async () => {
    await show(<NextActionsPage />);
    const filters = container.querySelector<HTMLButtonElement>('button[aria-expanded]')!;
    await act(async () => filters.click());
    expect(filters.getAttribute('aria-expanded')).toBe('true');

    api.listTodos.mockResolvedValueOnce([
      { id: 1, title: 'From the phone', tags: [], context: '', status: 'next_action' },
    ]);
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(container.textContent).toContain('From the phone');

    api.listTodos.mockResolvedValueOnce([
      { id: 1, title: 'From a pull', tags: [], context: '', status: 'next_action' },
    ]);
    await pull(150);
    expect(container.textContent).toContain('From a pull');
    expect(filters.isConnected && filters.getAttribute('aria-expanded')).toBe('true');

    api.listTodos.mockResolvedValueOnce([
      { id: 1, title: 'Restored', tags: [], context: '', status: 'next_action' },
    ]);
    await act(async () => notifyTodosChanged());
    expect(container.textContent).toContain('Restored');
  });

  it('removes the listeners when leaving Todos', async () => {
    await show(<TodayPage />);
    await show(<p>Settings</p>);
    api.getFilters.mockClear();
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(api.getFilters).not.toHaveBeenCalled();
  });
});

describe('pull to refresh', () => {
  it('reloads the list and the meta, and spins until they answer', async () => {
    await show(<TodayPage />);
    vi.useFakeTimers();
    api.todayTodos.mockClear();
    api.getFilters.mockClear();

    const move = await pull(150);
    expect(move.defaultPrevented).toBe(true);
    expect(api.todayTodos).toHaveBeenCalledTimes(1);
    expect(api.getFilters).toHaveBeenCalledTimes(1);
    expect(spinner()).not.toBeNull();

    // A second pull while it spins asks for nothing more.
    await pull(150);
    expect(api.todayTodos).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });
    expect(spinner()).toBeNull();
  });

  it('spins until a slow list has answered, even after the meta has, and stops when it fails', async () => {
    await show(<TodayPage />);
    vi.useFakeTimers();
    let answer!: (todos: unknown[]) => void;
    api.todayTodos.mockReturnValueOnce(new Promise((r) => (answer = r)));
    const later = (ms: number) =>
      act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });

    await pull(150);
    await later(5000);
    expect(spinner()).not.toBeNull();
    await act(async () => answer([]));
    await later(0);
    expect(spinner()).toBeNull();

    api.todayTodos.mockRejectedValueOnce(new Error('offline'));
    await pull(150);
    await later(600);
    expect(spinner()).toBeNull();
    expect(container.textContent).toContain("Couldn't load todos.");
    await act(async () => {
      [...container.querySelectorAll('button')].find(b => b.textContent === 'Retry')!.click();
    });
    expect(container.textContent).not.toContain('Retry');
  });

  it('gives up on a request that never answers, so the next pull works', async () => {
    await show(<TodayPage />);
    api.todayTodos.mockReturnValueOnce(new Promise(() => {}));
    vi.useFakeTimers();
    const later = (ms: number) =>
      act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });
    await pull(150);
    await later(9000);
    expect(spinner()).not.toBeNull();
    await later(1000);
    expect(spinner()).toBeNull();
    api.todayTodos.mockClear();
    await pull(150);
    expect(api.todayTodos).toHaveBeenCalledTimes(1);
  });

  it('does not spin for a pending load on the page we left', async () => {
    api.todayTodos.mockReturnValueOnce(new Promise(() => {}));
    await show(<TodayPage />);
    await show(<NextActionsPage />);
    vi.useFakeTimers();
    await pull(150);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });
    expect(spinner()).toBeNull();
  });

  it('waits for its own reads only, not an older one that is stuck', async () => {
    await show(<TodayPage />);
    vi.useFakeTimers();
    api.todayTodos.mockReturnValueOnce(new Promise(() => {}));
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    await pull(150);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });
    expect(spinner()).toBeNull();
  });

  it('shows a todo once when it moved between the two server reads', async () => {
    await show(<WaitingPage />);
    const moved = { id: 1, title: 'Fence quote', tags: [], notes: '' };
    api.listTodos.mockResolvedValueOnce([
      { ...moved, status: 'waiting_for', updated_at: '2026-12-01T00:00:00.000001Z' },
    ]).mockResolvedValueOnce([
      { ...moved, status: 'delegated', updated_at: '2026-12-01T00:00:00.000002+00:00' },
    ]);
    await pull(150);
    expect(container.textContent).toContain('Waiting for (0)');
    expect(container.textContent).toContain('Delegated (1)');
  });

  it('keeps Waiting and Delegated together when typing starts between their answers', async () => {
    const moved = { id: 1, title: 'Fence quote', status: 'waiting_for', tags: [], notes: '', updated_at: '2026-12-01' };
    const first = (status: string) => Promise.resolve(status === 'waiting_for' ? [moved] : []);
    api.listTodos.mockImplementation(({ status }: { status: string }) => first(status));
    await show(<WaitingPage />);
    const answers: Record<string, (todos: unknown[]) => void> = {};
    api.listTodos.mockImplementation(({ status }: { status: string }) => new Promise((r) => (answers[status] = r)));
    await pull(150);
    await act(async () => answers.delegated([{ ...moved, status: 'delegated' }]));
    expect(container.textContent).toContain('Delegated (0)');
    const field = container.appendChild(document.createElement('input'));
    field.value = 'Call the den';
    field.focus();
    await act(async () => answers.waiting_for([]));
    expect(container.textContent!.split('Fence quote')).toHaveLength(2); // shown once
    expect(container.textContent).toContain('Waiting for (1)');
    field.remove();
    api.listTodos.mockReset();
  });

  it('gives way to something typed while it was out, without losing the first load', async () => {
    const answers: ((todos: unknown[]) => void)[] = [];
    api.todayTodos.mockImplementation(() => new Promise((r) => answers.push(r)));
    await show(<TodayPage />);
    const before = inbox();
    let filters!: (value: unknown) => void;
    api.getFilters.mockReturnValue(new Promise((r) => (filters = r)));
    await pull(150);
    const field = container.appendChild(document.createElement('input'));
    field.value = 'Call the den';
    field.focus();
    const todo = (name: string) => ({ id: 1, title: name, status: 'next_action', star: true, tags: [], notes: '' });
    await act(async () => {
      answers[1]([todo('From the pull')]);
      filters({ contexts: [], tags: [], status_counts: { inbox: 8 } });
    });
    expect(container.textContent).not.toContain('From the pull');
    expect(inbox()).toBe(before);
    await act(async () => answers[0]([todo('From the first load')]));
    expect(container.textContent).toContain('From the first load');
    field.remove();
    api.todayTodos.mockReset();
    api.getFilters.mockReset();
  });

  it('rechecks whether the weekly review is due', async () => {
    api.getReviewStatus.mockResolvedValue({ review_due: true, days_since_review: null });
    await show(<ReviewPage />);
    expect(container.textContent).toContain('Review due');
    api.getReviewStatus.mockResolvedValue({ review_due: false, days_since_review: 0 });
    await pull(150);
    expect(container.textContent).toContain('Last review today');
  });

  it('drops an older Review answer that lands after the pull', async () => {
    let older!: (projects: unknown[]) => void;
    api.listProjects.mockImplementation((status?: string) =>
      status === 'active' && !older ? new Promise((r) => (older = r)) : Promise.resolve([]),
    );
    await show(<ReviewPage />);
    await pull(150);
    const stalled = { id: 3, name: 'Paint the fence', status: 'active', open_count: 0, next_action_count: 0 };
    await act(async () => older([stalled]));
    expect(container.textContent).not.toContain('Paint the fence');
  });

  it('leaves every other gesture alone', async () => {
    await show(<TodayPage />);
    api.todayTodos.mockClear();

    await pull(60); // let go too soon
    expect((await pull(-150)).defaultPrevented).toBe(false);
    expect((await pull(150, { dx: 200 })).defaultPrevented).toBe(false);

    Object.assign(window, { scrollY: 40 });
    expect((await pull(150)).defaultPrevented).toBe(false);
    Object.assign(window, { scrollY: 0 });

    // Two fingers are a pinch.
    await touch('touchstart', [[100, 100]], container);
    await touch(
      'touchstart',
      [
        [100, 100],
        [200, 100],
      ],
      container,
    );
    await touch('touchmove', [[100, 250]], container);
    await touch('touchend', [], container);

    // A scroll the browser has already taken.
    await touch('touchstart', [[100, 100]], container);
    await touch('touchmove', [[100, 250]], container, false);
    await touch('touchend', [], container);

    // A box inside the page, scrolled down.
    const scrolled = container.appendChild(document.createElement('div'));
    scrolled.scrollTop = 30;
    expect((await pull(150, { on: scrolled })).defaultPrevented).toBe(false);
    scrolled.remove();

    // A sheet over the list.
    const sheet = container.appendChild(document.createElement('div'));
    sheet.style.position = 'fixed';
    expect((await pull(150, { on: sheet.appendChild(document.createElement('p')) })).defaultPrevented).toBe(false);
    sheet.remove();

    expect(api.todayTodos).not.toHaveBeenCalled();
  });

  it('waits while there is text in the field being typed in', async () => {
    await show(<TodayPage />);
    api.todayTodos.mockClear();
    const field = container.appendChild(document.createElement('input'));
    field.value = 'Call the den';
    field.focus();
    await pull(150);
    expect(api.todayTodos).not.toHaveBeenCalled();

    field.value = '';
    await pull(150);
    expect(api.todayTodos).toHaveBeenCalledTimes(1);
    field.remove();
  });

  it('reloads the Projects page after an undo and on a pull', async () => {
    await show(<ProjectsPage />);
    api.listProjects.mockClear();
    await act(async () => notifyTodosChanged());
    expect(api.listProjects).toHaveBeenCalledTimes(1);
    api.listProjects.mockClear();
    await pull(150);
    expect(api.listProjects).toHaveBeenCalled();
  });
});
