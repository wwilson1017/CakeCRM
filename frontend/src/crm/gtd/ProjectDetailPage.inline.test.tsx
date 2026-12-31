// @vitest-environment jsdom
//
// Inline edit of a Todo GTD project's name and notes (#232).
//
// WHY THIS FILE EXISTS. The click-to-edit INTERACTION belongs to `InlineTitle` and is
// already exercised through `TriageCard.test.tsx`; what is specific to this surface — and
// invisible to `tsc` — is everything the issue turns on. That the write carries ONLY the
// field that changed (a `status` key riding along would move a project's state as a side
// effect of fixing a typo). That an unchanged value sends nothing at all. That a refusal —
// blank, duplicate, or any other server error — is VISIBLE and never leaves an unsaved value
// on screen dressed as a saved one. That a successful save revalidates the shared meta cache,
// which is what carries a rename to the Projects list, the todo rows and the edit sheet's
// project picker. And that the NOTES field, which is the `body` variant's first consumer,
// treats Enter as a newline and an emptied value as a real edit rather than a slip.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const {
  listProjectsMock, listTodosMock, updateProjectMock, getFiltersMock, createTodoMock,
} = vi.hoisted(() => ({
  listProjectsMock: vi.fn(),
  listTodosMock: vi.fn(),
  updateProjectMock: vi.fn(),
  getFiltersMock: vi.fn(),
  createTodoMock: vi.fn(),
}));

// Every export of ./api is named so a page reaching for a new one fails loudly, not as
// undefined (the `PublicTodoApp.test.tsx` convention).
vi.mock('./api', () => ({
  listTodos: listTodosMock,
  todayTodos: vi.fn().mockResolvedValue([]),
  createTodo: createTodoMock,
  updateTodo: vi.fn(),
  bulkUpdate: vi.fn(),
  listProjects: listProjectsMock,
  createProject: vi.fn(),
  updateProject: updateProjectMock,
  deleteProject: vi.fn(),
  getFilters: getFiltersMock,
  getReviewStatus: vi.fn().mockResolvedValue({ review_due: false, days_since_review: 1 }),
  markReviewDone: vi.fn(),
}));

import { refreshLists } from './hooks';
import { ProjectDetailPage } from './ProjectDetailPage';
import { ApiError } from '../../core/api/client';
import { _resetForTesting as resetToasts, getToasts } from '../../shared/toast';
import { __resetTodoMeta } from './useTodoMeta';
import type { TodoProject } from './types';

function project(over: Partial<TodoProject> = {}): TodoProject {
  return {
    id: 7,
    name: 'Q4 lanch',
    notes: '',
    purpose: '',
    outcome: '',
    status: 'active',
    open_count: 0,
    created_at: '2026-09-01T12:00:00Z',
    updated_at: '2026-09-01T12:00:00Z',
    ...over,
  };
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  listProjectsMock.mockReset().mockResolvedValue([project()]);
  listTodosMock.mockReset().mockResolvedValue([]);
  updateProjectMock.mockReset();
  createTodoMock.mockReset();
  resetToasts();
  getFiltersMock.mockReset().mockResolvedValue({ contexts: [], tags: [], status_counts: {} });
  __resetTodoMeta();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  __resetTodoMeta();
});

async function render() {
  await act(async () => {
    root.render(
      <MemoryRouter initialEntries={['/crm/todos/projects/7']}>
        <Routes>
          <Route path="/crm/todos/projects/:id" element={<ProjectDetailPage />} />
        </Routes>
      </MemoryRouter>,
    );
  });
}

/** The two click-to-edit triggers, told apart by the tooltip each variant renders. */
const nameTrigger = () =>
  container.querySelector<HTMLElement>('span[title="Click to rename"]')!;
const notesTrigger = () =>
  container.querySelector<HTMLElement>('span[title="Click to edit"]')!;

const nameEditor = () =>
  container.querySelector<HTMLInputElement>('input[aria-label="Project name"]');
const notesEditor = () =>
  container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Project notes"]');

const alertText = () => container.querySelector('[role="alert"]')?.textContent ?? null;

function setValue(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')?.set;
  act(() => {
    setter?.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const press = (el: Element, key: string) => {
  act(() => { el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })); });
};

// React delegates focus at the root, so a non-bubbling `blur` never reaches it.
const blur = (el: Element) => {
  act(() => { el.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); });
};

async function settle() {
  await act(async () => { await Promise.resolve(); });
}

/** `ApiError(message, status, detail)` — the constructor order `api()` uses. */
const refusal = (detail: string) => new ApiError(`API error 400: ${detail}`, 400, detail);

describe('ProjectDetailPage — inline name edit (#232)', () => {
  it('keeps a rename over a read started before it and skips returns while editing and saving', async () => {
    await render();
    let finish!: (items: never[]) => void;
    listTodosMock.mockReturnValueOnce(new Promise((r) => (finish = r)));
    let save!: (p: TodoProject) => void;
    updateProjectMock.mockReturnValueOnce(new Promise((r) => (save = r)));
    let read!: Promise<void>;
    await act(async () => {
      read = refreshLists();
    });
    act(() => nameTrigger().click());
    setValue(nameEditor()!, 'Q4 launch');
    window.dispatchEvent(new Event('focus'));
    expect(nameEditor()!.value).toBe('Q4 launch');
    blur(nameEditor()!);
    await settle();
    window.dispatchEvent(new Event('focus'));
    expect(listTodosMock).toHaveBeenCalledTimes(2);
    await act(async () => save(project({ name: 'Q4 launch', updated_at: '2026-09-01T12:00:01Z' })));
    await act(async () => {
      finish([]);
      await read;
    });
    expect(nameTrigger().textContent).toBe('Q4 launch');
  });

  it('writes ONLY the name, adopts the response and revalidates the shared meta', async () => {
    updateProjectMock.mockResolvedValue(project({ name: 'Q4 launch' }));
    await render();
    const metaReadsBefore = listProjectsMock.mock.calls.length;

    act(() => nameTrigger().click());
    setValue(nameEditor()!, '  Q4 launch  ');
    blur(nameEditor()!);
    await settle();

    // Only `name`: a status key riding along would move the project's state as a side
    // effect of a typo fix, which the issue forbids.
    expect(updateProjectMock).toHaveBeenCalledWith(7, { name: 'Q4 launch' });
    expect(nameTrigger().textContent).toBe('Q4 launch');
    expect(alertText()).toBeNull();
    // refreshMeta() re-reads the project list — the cache the Projects page, the todo rows
    // and TodoEditSheet's picker all render the project NAME from.
    expect(listProjectsMock.mock.calls.length).toBeGreaterThan(metaReadsBefore);
  });

  it('saves on Enter as well as on blur', async () => {
    updateProjectMock.mockResolvedValue(project({ name: 'Q4 launch' }));
    await render();

    act(() => nameTrigger().click());
    setValue(nameEditor()!, 'Q4 launch');
    press(nameEditor()!, 'Enter');
    await settle();

    expect(updateProjectMock).toHaveBeenCalledWith(7, { name: 'Q4 launch' });
  });

  it('sends nothing when the name is unchanged', async () => {
    await render();
    act(() => nameTrigger().click());
    blur(nameEditor()!);
    await settle();

    expect(updateProjectMock).not.toHaveBeenCalled();
    expect(nameTrigger().textContent).toBe('Q4 lanch');
  });

  it('refuses a blank name VISIBLY and keeps the previous one', async () => {
    // This must not revert in silence: a name that vanishes with no explanation reads as
    // the app losing the edit.
    await render();
    act(() => nameTrigger().click());
    setValue(nameEditor()!, '   ');
    blur(nameEditor()!);
    await settle();

    expect(updateProjectMock).not.toHaveBeenCalled();
    expect(nameTrigger().textContent).toBe('Q4 lanch');
    expect(alertText()).toContain('A project name is required');
  });

  it("shows the server's duplicate-name refusal and keeps the typed text editable", async () => {
    // Project names are unique case-insensitively; the service answers 400 naming the
    // conflict. Showing that sentence is the whole point — a generic failure would hide the
    // one fact the user needs. The heading must still read the last SAVED name.
    updateProjectMock.mockRejectedValue(refusal('Project "Roadmap" already exists'));
    await render();

    act(() => nameTrigger().click());
    setValue(nameEditor()!, 'Roadmap');
    blur(nameEditor()!);
    await settle();

    expect(alertText()).toBe('Project "Roadmap" already exists');
    expect(nameEditor()).not.toBeNull();
    expect(nameEditor()!.value).toBe('Roadmap');
  });

  it('clears the failure line once a later save succeeds', async () => {
    updateProjectMock
      .mockRejectedValueOnce(refusal('Project "Roadmap" already exists'))
      .mockResolvedValueOnce(project({ name: 'Q4 launch' }));
    await render();

    act(() => nameTrigger().click());
    setValue(nameEditor()!, 'Roadmap');
    blur(nameEditor()!);
    await settle();
    expect(alertText()).not.toBeNull();

    setValue(nameEditor()!, 'Q4 launch');
    blur(nameEditor()!);
    await settle();

    expect(alertText()).toBeNull();
    expect(nameTrigger().textContent).toBe('Q4 launch');
  });

  it('explains a failure that carries no server sentence', async () => {
    // Everything else here rejects with an ApiError whose `detail` is the sentence to show. A
    // dropped connection is not that, and the user still has to be told the edit did not land.
    updateProjectMock.mockRejectedValue(new Error('Failed to fetch'));
    await render();

    act(() => nameTrigger().click());
    setValue(nameEditor()!, 'Q4 launch');
    blur(nameEditor()!);
    await settle();

    expect(alertText()).toBe('Failed to fetch');
    expect(nameEditor()!.value).toBe('Q4 launch');
  });

  it('does not let a slower sibling write revert a field that already saved', async () => {
    // Both editors write through one handler and neither blocks the other, so two PUTs can be
    // in flight at once — and each resolves with the FULL row as the server read it back.
    // Adopting a response wholesale lets the SLOWER one carry the other field's pre-write
    // value and wipe an edit the user already watched save.
    let releaseName: (p: TodoProject) => void = () => {};
    updateProjectMock
      // The name write: held open, and its row still carries the OLD notes.
      .mockImplementationOnce(() => new Promise<TodoProject>(res => { releaseName = res; }))
      // The notes write: lands first, carrying both the new name and the new notes.
      .mockResolvedValueOnce(project({ name: 'Q4 launch', notes: 'ship by 12/1' }));
    await render();

    act(() => nameTrigger().click());
    setValue(nameEditor()!, 'Q4 launch');
    blur(nameEditor()!);
    await settle();

    act(() => notesTrigger().click());
    setValue(notesEditor()!, 'ship by 12/1');
    blur(notesEditor()!);
    await settle();
    expect(notesTrigger().textContent).toBe('ship by 12/1');

    // Now the name write finally answers, with the notes as they were BEFORE the second write.
    await act(async () => { releaseName(project({ name: 'Q4 launch', notes: '' })); });
    await settle();

    expect(notesTrigger().textContent).toBe('ship by 12/1');
    expect(nameTrigger().textContent).toBe('Q4 launch');
  });

  it('discards the edit on Escape without writing', async () => {
    await render();
    act(() => nameTrigger().click());
    setValue(nameEditor()!, 'half-typed');
    press(nameEditor()!, 'Escape');
    await settle();

    expect(updateProjectMock).not.toHaveBeenCalled();
    expect(nameTrigger().textContent).toBe('Q4 lanch');
    expect(alertText()).toBeNull();
  });
});

describe('ProjectDetailPage — inline notes edit (#232)', () => {
  it('offers a clickable placeholder when the project has no notes', async () => {
    // Before this the notes element was not rendered AT ALL when blank, so a project with no
    // notes had nothing to click and notes could never be added after creation.
    await render();
    expect(notesTrigger().textContent).toBe('Add notes…');

    act(() => notesTrigger().click());
    expect(notesEditor()).not.toBeNull();
  });

  it('writes ONLY the notes on blur', async () => {
    updateProjectMock.mockResolvedValue(project({ notes: 'ship by 12/1' }));
    await render();

    act(() => notesTrigger().click());
    setValue(notesEditor()!, 'ship by 12/1');
    blur(notesEditor()!);
    await settle();

    expect(updateProjectMock).toHaveBeenCalledWith(7, { notes: 'ship by 12/1' });
    expect(notesTrigger().textContent).toBe('ship by 12/1');
  });

  it('treats Enter as a newline rather than a save', async () => {
    // The one behaviour the `body` variant exists for: notes are multi-line, so the keystroke
    // that ends a line must not also end the edit. Blur and Escape are the only exits.
    await render();
    act(() => notesTrigger().click());
    setValue(notesEditor()!, 'first line');
    press(notesEditor()!, 'Enter');
    await settle();

    expect(updateProjectMock).not.toHaveBeenCalled();
    expect(notesEditor()).not.toBeNull();
  });

  it('sends nothing when an empty notes field is opened and left alone', async () => {
    // The no-op half of the empty-is-legal rule: `body` lets a blank value through to a save,
    // so without the unchanged check merely tapping the placeholder would issue a write.
    await render();
    act(() => notesTrigger().click());
    blur(notesEditor()!);
    await settle();

    expect(updateProjectMock).not.toHaveBeenCalled();
    expect(notesTrigger().textContent).toBe('Add notes…');
  });

  it('clears stored notes when the field is emptied', async () => {
    listProjectsMock.mockResolvedValue([project({ notes: 'stale draft' })]);
    updateProjectMock.mockResolvedValue(project({ notes: '' }));
    await render();
    expect(notesTrigger().textContent).toBe('stale draft');

    act(() => notesTrigger().click());
    setValue(notesEditor()!, '');
    blur(notesEditor()!);
    await settle();

    expect(updateProjectMock).toHaveBeenCalledWith(7, { notes: '' });
    expect(notesTrigger().textContent).toBe('Add notes…');
  });

  it('stores notes verbatim, indentation and trailing newline included', async () => {
    // `validate_notes` returns the text untouched, so trimming on the way out would rewrite
    // what the user typed — the indent on the first line of a list, and every trailing blank
    // line. Only an ENTIRELY blank draft normalizes to empty, so the placeholder comes back.
    const typed = '  - call the printer\n  - confirm ship date\n';
    updateProjectMock.mockResolvedValue(project({ notes: typed }));
    await render();

    act(() => notesTrigger().click());
    setValue(notesEditor()!, typed);
    blur(notesEditor()!);
    await settle();

    expect(updateProjectMock).toHaveBeenCalledWith(7, { notes: typed });
  });

  it('keeps a failed name save on screen when the notes editor closes unchanged', async () => {
    // The sequence, which needs both editors open at once: clicking the notes trigger is what
    // blurs the name editor, so the name save is already in flight when notes opens and takes
    // focus. The refusal leaves the name editor open — but must NOT pull focus back from the
    // notes editor the user is now typing in. Closing notes unchanged later must not clear the
    // name's failure line either: an untagged line would be wiped by that close, leaving the
    // rejected text on screen with nothing explaining why it did not save.
    let rejectName: (e: unknown) => void = () => {};
    updateProjectMock.mockImplementationOnce(
      () => new Promise<TodoProject>((_res, rej) => { rejectName = rej; }),
    );
    await render();

    act(() => nameTrigger().click());
    setValue(nameEditor()!, 'Roadmap');
    blur(nameEditor()!); // the save starts and stays pending; the editor stays open
    await settle();

    act(() => notesTrigger().click());
    expect(notesEditor()).not.toBeNull();

    await act(async () => {
      rejectName(refusal('Project "Roadmap" already exists'));
    });
    await settle();
    // Focus stays where the user put it; the refused name editor stays open beside it.
    expect(document.activeElement).toBe(notesEditor());
    expect(nameEditor()).not.toBeNull();
    // Now the notes editor closes unchanged — exactly the close that used to wipe the line.
    blur(notesEditor()!);
    await settle();
    expect(notesEditor()).toBeNull();

    expect(alertText()).toBe('Project "Roadmap" already exists');
  });

  it('keeps focus in the name editor after an Enter-submitted save is refused', async () => {
    updateProjectMock.mockRejectedValueOnce(refusal('Project "Roadmap" already exists'));
    await render();

    act(() => nameTrigger().click());
    setValue(nameEditor()!, 'Roadmap');
    press(nameEditor()!, 'Enter');
    await settle();
    await settle();

    expect(nameEditor()!.value).toBe('Roadmap');
    expect(nameEditor()!.disabled).toBe(false);
    expect(document.activeElement).toBe(nameEditor());
    expect(alertText()).toBe('Project "Roadmap" already exists');
  });

  it('discards a notes edit on Escape', async () => {
    listProjectsMock.mockResolvedValue([project({ notes: 'keep me' })]);
    await render();

    act(() => notesTrigger().click());
    setValue(notesEditor()!, 'throw me away');
    press(notesEditor()!, 'Escape');
    await settle();

    expect(updateProjectMock).not.toHaveBeenCalled();
    expect(notesTrigger().textContent).toBe('keep me');
  });
});

describe('ProjectDetailPage — purpose and outcome (#262)', () => {
  // Three triggers share the "Click to edit" tooltip; document order is notes, purpose, outcome.
  const bodyTrigger = (i: number) =>
    container.querySelectorAll<HTMLElement>('span[title="Click to edit"]')[i];
  const editor = (field: 'purpose' | 'outcome') =>
    container.querySelector<HTMLInputElement>(`input[aria-label="Project ${field}"]`);

  it('shows both fields with a placeholder when empty, so they can be ADDED', async () => {
    await render();
    expect(bodyTrigger(1).textContent).toBe('Why does this project exist?');
    expect(bodyTrigger(2).textContent).toBe('What does done look like?');
  });

  it('writes ONLY the purpose and shows the value the server stored', async () => {
    updateProjectMock.mockResolvedValue(project({ purpose: 'Win Acme', updated_at: '2026-09-02T00:00:00Z' }));
    await render();

    act(() => bodyTrigger(1).click());
    setValue(editor('purpose')!, '  Win   Acme  ');
    blur(editor('purpose')!);
    await settle();

    expect(updateProjectMock).toHaveBeenCalledTimes(1);
    expect(updateProjectMock).toHaveBeenCalledWith(7, { purpose: 'Win   Acme' });
    expect(editor('purpose')).toBeNull();
    // The server collapsed the inner run; the page shows the stored value, not the typed one.
    expect(bodyTrigger(1).textContent).toBe('Win Acme');
  });

  it('treats emptying the outcome as a real save that clears it', async () => {
    listProjectsMock.mockResolvedValue([project({ outcome: 'Signed contract' })]);
    updateProjectMock.mockResolvedValue(project({ outcome: '' }));
    await render();
    expect(bodyTrigger(2).textContent).toBe('Signed contract');

    act(() => bodyTrigger(2).click());
    setValue(editor('outcome')!, '');
    blur(editor('outcome')!);
    await settle();

    expect(updateProjectMock).toHaveBeenCalledWith(7, { outcome: '' });
    expect(bodyTrigger(2).textContent).toBe('What does done look like?');
  });

  it('saves on Enter — a one-line field, never a second line', async () => {
    updateProjectMock.mockResolvedValue(project({ purpose: 'Win Acme' }));
    await render();

    act(() => bodyTrigger(1).click());
    setValue(editor('purpose')!, 'Win Acme');
    press(editor('purpose')!, 'Enter');
    await settle();

    expect(updateProjectMock).toHaveBeenCalledWith(7, { purpose: 'Win Acme' });
    expect(editor('purpose')).toBeNull();
  });

  it('keeps the editor open with the typed text when the save is refused', async () => {
    updateProjectMock.mockRejectedValue(refusal('purpose too long (max 500 characters)'));
    await render();

    act(() => bodyTrigger(1).click());
    setValue(editor('purpose')!, 'x'.repeat(10));
    blur(editor('purpose')!);
    await settle();

    expect(alertText()).toBe('purpose too long (max 500 characters)');
    expect(editor('purpose')?.value).toBe('x'.repeat(10));
  });
});

describe('ProjectDetailPage — add a next action (#292)', () => {
  const addBox = () =>
    container.querySelector<HTMLInputElement>('input[aria-label="Add a next action"]')!;
  const submit = () => act(async () => {
    addBox().form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });

  // The no-login app's raw fetch throws a plain Error whose message carries the reason.
  it.each([
    ['signed in', refusal('title too long (max 20000 characters)'), 'title too long (max 20000 characters)'],
    ['no-login', new Error('API error 400: title too long'), 'API error 400: title too long'],
  ])('keeps the typed text and says why when the add is refused (%s)', async (_mode, error, said) => {
    createTodoMock.mockRejectedValue(error);
    await render();
    setValue(addBox(), 'Email the caterer');
    await submit();

    expect(createTodoMock).toHaveBeenCalledTimes(1);
    expect(addBox().value).toBe('Email the caterer');
    expect(getToasts().map(t => t.message)).toEqual([said]);
  });

  it('keeps text typed while the previous add is still sending', async () => {
    let land!: () => void;
    createTodoMock.mockReturnValue(new Promise<void>(resolve => { land = resolve; }));
    await render();
    setValue(addBox(), 'Email the caterer');
    await submit();
    setValue(addBox(), 'Book the hall');
    await act(async () => { land(); });

    expect(addBox().value).toBe('Book the hall');
  });

  it('keeps text retyped to the same words while the previous add is still sending', async () => {
    let land!: () => void;
    createTodoMock.mockReturnValue(new Promise<void>(resolve => { land = resolve; }));
    await render();
    setValue(addBox(), 'Book the hall');
    await submit();
    setValue(addBox(), 'Book');
    setValue(addBox(), 'Book the hall');
    await act(async () => { land(); });

    expect(addBox().value).toBe('Book the hall');
  });

  it('clears the box once the text that was sent has landed', async () => {
    createTodoMock.mockResolvedValue({});
    await render();
    setValue(addBox(), 'Email the caterer');
    await submit();

    expect(createTodoMock).toHaveBeenCalledWith(
      { title: 'Email the caterer', status: 'next_action', project_id: 7 },
    );
    expect(addBox().value).toBe('');
  });
});

describe('a project deleted on another device', () => {
  it('goes from the page on a quiet refresh, instead of staying editable', async () => {
    await render();
    expect(nameTrigger()).not.toBeNull();
    listProjectsMock.mockResolvedValue([]);
    await act(async () => { await refreshLists(true); });
    expect(nameTrigger()).toBeNull();
    expect(container.querySelector('input[placeholder^="Add a next action"]')).toBeNull();
    expect([...container.querySelectorAll('button')].some(b => b.textContent === 'Retry')).toBe(true);
  });
});
