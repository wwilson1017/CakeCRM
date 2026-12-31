// @vitest-environment jsdom
//
// The no-login todo surface (#70) is decided at module load from the fixed /todo address
// (a browser session since #293, no token in the URL), and since #149 that decision lives in `Root.tsx` with BOTH branches lazy. This
// renders the REAL boot path — `Root`, the exact component `main.tsx` renders — not
// PublicTodoApp in isolation, so a wrong branch, a lost basename, or a Suspense that never
// resolves fails here rather than as a blank page on someone's phone.
//
// What a render CAN'T see is the payload half of #149 (that Root's branches stay lazy and
// App's pages are not statically imported) — that is `src/bootSplit.test.ts`. These two files
// are jointly the guard: this one proves the surface works, that one proves the split holds.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The todo pages fetch on mount. Nothing here asserts on their data — only that the shell
// boots — so one empty-ish response for every call keeps the render deterministic. Every
// export of ./api is named so a page reaching for a new one fails loudly, not as undefined.
vi.mock('./api', () => ({
  listTodos: vi.fn().mockResolvedValue([]),
  todayTodos: vi.fn().mockResolvedValue([]),
  createTodo: vi.fn(),
  updateTodo: vi.fn(),
  bulkUpdate: vi.fn(),
  listProjects: vi.fn().mockResolvedValue([]),
  createProject: vi.fn(),
  updateProject: vi.fn(),
  deleteProject: vi.fn(),
  getFilters: vi.fn().mockResolvedValue({ contexts: [], tags: [], status_counts: {} }),
  getReviewStatus: vi.fn().mockResolvedValue({ review_due: false, days_since_review: 1 }),
  markReviewDone: vi.fn(),
  // #293's session calls. Signed in unless a case says otherwise.
  getSession: vi.fn().mockResolvedValue({ ok: true }),
  redeemSignIn: vi.fn(),
  signOut: vi.fn(),
}));

/** The app's one fixed address (#293). */
const BASE = '/todo';
/** TodoShell's tagline — rendered by every GTD page in both modes, and by nothing in the CRM. */
const TODO_SHELL_MARKER = 'Mind like water.';

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot> | null = null;

/** Put the window on a path. It is read at publicMode's module load, so every test
 *  re-imports Root after calling this. */
function visit(pathname: string): void {
  window.history.replaceState({}, '', pathname);
}

beforeEach(() => {
  // jsdom ships no matchMedia, and useIsMobile (ToastViewport, CrmLayout) calls it on mount.
  // Stubbed per-file rather than in a shared setup file, per the repo's opt-in rule.
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false, media: query, onchange: null,
    addEventListener: () => {}, removeEventListener: () => {},
    addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
  }));
  visit(BASE);
  host = document.createElement('div');
  document.body.appendChild(host);
});

afterEach(async () => {
  // Unmount, don't just detach the container: the CRM case boots the REAL App, whose
  // AuthProvider owns a BroadcastChannel. Dropping the host node runs none of the cleanups.
  if (root) {
    const r = root;
    root = null;
    await act(async () => { r.unmount(); });
  }
  host.remove();
  vi.unstubAllGlobals();
  vi.resetModules();
});

/** Boot the real Root against whatever `visit()` last set up. Each call re-imports the whole
 *  graph, because `publicMode` decides at module load. The render alone commits only the
 *  Suspense fallback; call `settle()` after it. */
async function bootApp(): Promise<void> {
  const { default: Root } = await import('../../Root');
  root = createRoot(host);
  await act(async () => {
    root!.render(<Root />);
  });
}

const BOOT_TIMEOUT_MS = 30_000;
/** Strictly under BOOT_TIMEOUT_MS so `settle` throws its own diagnostic — naming the marker it
 *  waited for and what was actually on screen — before vitest's generic "test timed out". */
const SETTLE_TIMEOUT_MS = 20_000;

/**
 * Drive every pending React.lazy boundary on this path to a commit, then return.
 *
 * A boot crosses lazy boundaries — Root → PublicTodoApp for the public cases, Root → App →
 * the route element for the CRM case. Each cycle yields a MACROTASK inside `act`, so an
 * import needing more than a microtask still resolves and React commits the retry before
 * `act` exits; looping until an observable marker appears keeps this independent of how many
 * boundaries a given path happens to cross.
 *
 * Do NOT "simplify" this to `await act(async () => { await vi.waitFor(...) })` — that
 * deadlocks: `act` defers the flush until its scope exits, which is the very commit `waitFor`
 * would be polling for. The loop is bounded by WALL TIME, not a cycle count.
 */
async function settle(marker: string, timeoutMs = SETTLE_TIMEOUT_MS): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (host.textContent?.includes(marker)) return;
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
  }
  throw new Error(`lazy boundaries never settled on ${JSON.stringify(marker)}; `
    + `host.textContent was ${JSON.stringify(host.textContent)}`);
}

/**
 * Every link currently on screen stays inside the /todo app. Checked on the RESOLVED
 * absolute URL rather than the raw attribute, because a relative `href="inbox"` resolves
 * against the current URL, and a `startsWith('/')` filter would skip exactly that shape.
 */
function auditLinks() {
  const urls = [...host.querySelectorAll('a')].map((a) => new URL(a.href, window.location.href));
  const sameOrigin = urls.filter((u) => u.origin === window.location.origin);
  expect(sameOrigin.length, 'the page rendered in-app links to audit').toBeGreaterThan(0);

  const escaping = sameOrigin
    .map((u) => u.pathname)
    .filter((path) => path !== BASE && !path.startsWith(`${BASE}/`));
  expect(escaping, 'every in-app link stays inside the todo app').toEqual([]);
}

describe('the /todo surface boots through Root (#149)', () => {
  it('renders the todo app, on its own basename, and none of the CRM', async () => {
    await bootApp();
    await settle(TODO_SHELL_MARKER);

    // Assert on real todo chrome, not just length: the tab strip every page renders via
    // TodoShell. And NOT the login page — a dispatch that fell through to App would render
    // ProtectedRoute's redirect to /login inside the CRM router.
    expect(host.textContent).toContain('Inbox');
    expect(host.textContent).toContain('Today');
    expect(host.textContent).not.toContain('Sign in');

    // The phone bottom tab bar is part of THIS mount (#266) — and only this one; the CRM
    // half of that rule is pinned in components/BottomBar.test.tsx.
    const bar = host.querySelector('nav[aria-label="Main lists"]');
    expect(bar).not.toBeNull();
    // Open More so its five links are in the DOM for the link audit below — they only
    // mount once the panel opens.
    await act(async () => { (bar!.querySelector('button[aria-expanded]') as HTMLButtonElement).click(); });
    expect(host.querySelectorAll('nav[aria-label="Main lists"] a').length).toBe(9);

    // Every in-app link goes through todoPath(); the router basename is what turns those into
    // /todo/... . A bare /inbox here would mean the basename was lost and a tap would leave
    // the no-login surface for the authed app.
    auditLinks();
  }, BOOT_TIMEOUT_MS);

  // The basename exists so a sub-path resolves to its own page. Without this case the suite
  // would stay green through a basename regression that sent every deep link and every
  // reload to Today via the `*` → <Navigate to="/"> catch-all — presenting as "the installed
  // app always forgets which tab I was on". Reload-on-a-sub-path is the dominant PWA gesture.
  it('resolves a deep link to its own page, not the catch-all', async () => {
    visit(`${BASE}/inbox`);
    await bootApp();
    await settle('Inbox zero');

    // Only InboxPage renders this empty state, and the mocked API returns no todos, so it is
    // a page identity that does not depend on styling or fixture data.
    expect(host.textContent).toContain('Inbox zero');

    // Audited on a SUB-PATH too, not just the index. This is where a relative href actually
    // resolves differently, so a one-route audit would be checking the easy case only.
    auditLinks();
  }, BOOT_TIMEOUT_MS);

  // The other half of the same switch, and the more dangerous half: `isTodoPublicMode` decides
  // whether the ENTIRE CRM mounts. A condition that went true for ordinary traffic would
  // replace the CRM with a todo list for everyone, and the cases above — which always inject
  // a base — would still pass.
  it('leaves the CRM tree alone on an ordinary path', async () => {
    visit('/login');
    await bootApp();
    await settle('Sign in');

    // The login page is the one route a signed-out visitor lands on with no data of its own,
    // so it is the cheapest proof the CRM router mounted — and the todo shell did not.
    expect(host.textContent).toContain('Sign in');
    expect(host.textContent).not.toContain(TODO_SHELL_MARKER);
  }, BOOT_TIMEOUT_MS);
});

describe('the pages on the collection layer, in public mode (#234)', () => {
  const TODO = {
    id: 1, title: 'Learn the cello', notes: '', project_id: null, project_name: null,
    context: '@home', tags: [], status: 'someday_maybe', star: false, due_date: '', repeat: '',
    auto_star_on_due: false, source: 'web', created_at: '2026-09-01T00:00:00Z',
    updated_at: '2026-09-01T00:00:00Z', completed_at: null, contact_id: null, deal_id: null,
  };
  const PROJECT = {
    id: 7, name: 'Rebuild the shed', notes: 'quote pending', status: 'active', open_count: 2,
    created_at: '2026-09-01T00:00:00Z', updated_at: '2026-09-01T00:00:00Z',
  };
  /** The saved-views trigger — `SavedViewsMenu` is the only popover-dialog button in the bar. */
  const savedViewsMenu = () => host.querySelector('button[aria-haspopup="dialog"]');

  /** Seed the mocked API with ONE row per list. Imported after `vi.resetModules()` and before
   *  `bootApp()`, so Root's graph receives this same module instance. */
  async function seed(): Promise<void> {
    const api = await import('./api');
    vi.mocked(api.listTodos).mockResolvedValue([TODO] as never);
    vi.mocked(api.listProjects).mockResolvedValue([PROJECT] as never);
  }

  it('refreshes on return without changing a list behind the open More menu', async () => {
    visit(`${BASE}/someday`);
    await seed();
    await bootApp();
    await settle(TODO.title);
    const { listTodos } = await import('./api');
    vi.mocked(listTodos).mockClear().mockResolvedValue([]);
    const more = host.querySelector<HTMLButtonElement>('nav[aria-label="Main lists"] button')!;
    await act(async () => more.click());
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(listTodos).not.toHaveBeenCalled();
    expect(more.getAttribute('aria-expanded')).toBe('true');
    expect(host.textContent).toContain(TODO.title);
    await act(async () => more.click());
    await act(async () => { window.dispatchEvent(new Event('pageshow')); });
    expect(listTodos).toHaveBeenCalledTimes(1);
    expect(host.textContent).not.toContain(TODO.title);
  }, BOOT_TIMEOUT_MS);

  it('Someday renders through CollectionView and offers no saved views', async () => {
    // Saved views are authenticated team data: the menu's `api()` answers a 401 by sending the
    // tab to /login, which on this surface is a dead end for someone with only a link.
    visit(`${BASE}/someday`);
    await seed();
    await bootApp();
    await settle(TODO.title);
    expect(host.querySelector('input[placeholder="Search list…"]'), 'the layer\'s search bar').not.toBeNull();
    expect(host.querySelector('table'), 'the layer\'s list view').not.toBeNull();
    expect(savedViewsMenu()).toBeNull();
  }, BOOT_TIMEOUT_MS);

  it('Done renders through CollectionView and offers no saved views', async () => {
    visit(`${BASE}/done`);
    await seed();
    await bootApp();
    await settle(TODO.title);
    expect(host.querySelector('input[placeholder="Search finished todos…"]'), 'the layer\'s search bar').not.toBeNull();
    expect(host.querySelector('table'), 'the layer\'s list view').not.toBeNull();
    expect(savedViewsMenu()).toBeNull();
  }, BOOT_TIMEOUT_MS);

  it('a project card keeps its button OUT of its link, and the link inside the app', async () => {
    visit(`${BASE}/projects`);
    await seed();
    await bootApp();
    await settle(PROJECT.name);
    expect(savedViewsMenu()).toBeNull();
    const complete = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Complete');
    expect(complete, 'the card renders its close-out button').toBeDefined();
    // An <a> may not contain interactive content; the stretched-link card is what fixed that.
    expect(complete!.closest('a')).toBeNull();
    const open = host.querySelector(`a[href="${BASE}/projects/${PROJECT.id}"]`);
    expect(open?.textContent).toBe(`Open project ${PROJECT.name}`);
    auditLinks();
  }, BOOT_TIMEOUT_MS);
});

describe('the browser session (#293)', () => {
  it('a signed-out browser gets the signed-out page, never the CRM login', async () => {
    const api = await import('./api');
    const { ApiError } = await import('../../core/api/client');
    vi.mocked(api.getSession).mockRejectedValue(new ApiError('API error 401: Not signed in', 401, 'Not signed in'));
    await bootApp();
    await settle('Sign in to your Todos');
    expect(host.textContent).not.toContain(TODO_SHELL_MARKER);
    expect(window.location.pathname).toBe(BASE);
  }, BOOT_TIMEOUT_MS);

  it('the sign-in page sits outside the gate and loading it redeems nothing', async () => {
    visit(`${BASE}/signin/abc`);
    const api = await import('./api');
    vi.mocked(api.getSession).mockRejectedValue(new Error('signed out'));
    await bootApp();
    await settle('Open my list on this device');
    expect(api.redeemSignIn).not.toHaveBeenCalled();
    expect(host.textContent).not.toContain(TODO_SHELL_MARKER);
  }, BOOT_TIMEOUT_MS);

  it('the shell offers this device a Sign out', async () => {
    // The mocked module outlives vi.resetModules, so restore the signed-in answer.
    const api = await import('./api');
    vi.mocked(api.getSession).mockResolvedValue({ ok: true });
    await bootApp();
    await settle(TODO_SHELL_MARKER);
    const buttons = [...host.querySelectorAll('button')].map((b) => b.textContent);
    expect(buttons).toContain('Sign out');
  }, BOOT_TIMEOUT_MS);
});
