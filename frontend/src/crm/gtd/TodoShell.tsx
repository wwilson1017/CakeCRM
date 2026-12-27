import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { BottomBar } from './components/BottomBar';
import { ThisDevice } from './components/ThisDevice';
import { PullToRefresh } from './components/PullToRefresh';
import { QuickAdd } from './components/QuickAdd';
import { UndoPill } from './components/UndoPill';
import { refreshLists } from './hooks';
import { isTodoPublicMode, todoPath } from './publicMode';
import { TABS, type TodoTab } from './tabs';
import { useTodoMeta } from './useTodoMeta';

// The tab list lives in ./tabs so the phone bottom bar (#266) reads the same one.
export type { TodoTab } from './tabs';

interface Props {
  active: TodoTab;
  /** Hide QuickAdd on pages that would fight it with their own form (Review) or that
   * render their own copy lower down the page (Inbox). */
  hideQuickAdd?: boolean;
  /** The page renders the undo block itself, in its own flow (Inbox, #265), so the
   *  shell's floating copy is suppressed — one queue, one visible block. The Inbox drops
   *  it while its edit sheet is open, so the floating copy shows above the sheet. */
  inlineUndo?: boolean;
  onAdded?: () => void;
  children: React.ReactNode;
}

/**
 * Shared shell for every GTD page.
 *
 * Two mounts, one component: inside the CRM it renders into the existing content area
 * (CrmLayout already supplies the page chrome and nav), while the no-login public app
 * has no chrome around it and must paint its own. Hence the `isTodoPublicMode` branch
 * on the outer wrapper — everything inside it is identical in both modes.
 *
 * The app uses flat sibling routes, so this mounts fresh per page; meta comes from the
 * module-level stale-while-revalidate cache in useTodoMeta, which is what keeps the
 * inbox badge from flashing on tab switches.
 */
export function TodoShell({ active, hideQuickAdd, inlineUndo, onAdded, children }: Props) {
  const { filters, refreshMeta } = useTodoMeta();
  const [query, setQuery] = useState('');
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const inboxCount = filters?.status_counts.inbox ?? 0;

  // Keep the header box in sync with ?q= while ON the results page — covers deep links
  // and Back/Forward; elsewhere the box stays a blank launcher. Adjust-during-render
  // (not an effect): re-sync only when the URL value changes, so typing is never
  // clobbered. `active` is the reliable signal in both modes — location.pathname
  // carries the router basename in public mode, so a literal path check would miss.
  const onSearchPage = active === 'search';
  const urlQuery = onSearchPage ? (searchParams.get('q') ?? '') : '';
  // Starts '' (the box's own initial value), not urlQuery: the shell mounts fresh per
  // page, so a deep link's ?q= has to count as a change on the first render too.
  const [prevUrlQuery, setPrevUrlQuery] = useState('');
  if (prevUrlQuery !== urlQuery) {
    setPrevUrlQuery(urlQuery);
    setQuery(urlQuery);
  }

  const body = (
    <>
      <PullToRefresh onRefresh={refreshLists} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-heading text-2xl font-bold text-charcoal">Todos</h1>
          <p className="text-sm text-muted">Capture everything. Mind like water.</p>
        </div>
        <form
          onSubmit={e => {
            e.preventDefault();
            navigate(todoPath(`/search?q=${encodeURIComponent(query.trim())}`));
          }}
        >
          <input
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Search…"
            aria-label="Search all todos"
            className="w-32 sm:w-44 rounded-lg border border-line bg-cream px-3 py-1.5 text-base sm:text-sm text-charcoal placeholder:text-muted focus:border-brand focus:outline-none"
          />
        </form>
        {/* The phone app's own session control (#293). */}
        {isTodoPublicMode && <ThisDevice />}
      </div>

      {/* In the no-login app a phone gets the bottom bar instead of this strip (#266). */}
      <div
        className={`mt-4 ${isTodoPublicMode ? 'hidden sm:flex' : 'flex'} gap-1 overflow-x-auto border-b border-line-faint`}
      >
        {TABS.map(tab => {
          const isActive = tab.key === active;
          return (
            <Link
              key={tab.key}
              to={todoPath(tab.sub)}
              className={`whitespace-nowrap px-3 sm:px-4 py-2.5 text-sm transition-colors border-b-2 -mb-px ${
                isActive
                  ? 'text-charcoal font-semibold border-brand'
                  : 'text-muted font-medium border-transparent hover:text-charcoal'
              }`}
            >
              {tab.label}
              {tab.key === 'inbox' && inboxCount > 0 && (
                <span className="ml-1.5 rounded-full bg-brand px-1.5 py-0.5 text-xs font-bold text-white">
                  {inboxCount}
                </span>
              )}
            </Link>
          );
        })}
      </div>

      {!hideQuickAdd && (
        <div className="mt-4">
          <QuickAdd onAdded={() => { void refreshMeta(); onAdded?.(); }} />
        </div>
      )}

      <div className="mt-5">{children}</div>

      {/* The undo block (#231). Mounted here, once per page, and fed by module state in
          `undoQueue.ts`, so a completion survives the shell's remount on every tab switch.
          It positions itself (fixed, bottom-right, above the launcher and under the app's
          toasts — see the component for the stacking contract), so it can sit anywhere in
          this tree and renders nothing while the queue is empty. A page that renders it
          inline instead (Inbox, #265) passes `inlineUndo`, and the floating copy stays out. */}
      {!inlineUndo && <UndoPill />}

      {/* Phone bottom tab bar (#266) — public mode only: under CrmLayout it would collide
          with the CRM's own nav and the "Ask Baker" launcher. Hidden from `sm` up. */}
      {isTodoPublicMode && <BottomBar active={active} inboxCount={inboxCount} />}
    </>
  );

  if (isTodoPublicMode) {
    return (
      <div data-todo-shell className="min-h-screen bg-sand">
        {/* Side padding clears a landscape notch: this surface is served with
            `viewport-fit=cover` (#266), so the browser no longer insets it for us. */}
        <div className="mx-auto max-w-3xl pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] pb-[calc(var(--ck-bottom-bar,0px)+2.5rem)] pt-6">{body}</div>
      </div>
    );
  }
  return <div data-todo-shell className="mx-auto max-w-3xl">{body}</div>;
}

export function EmptyState({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="rounded-xl border border-line-faint bg-cream p-8 text-center">
      <p className="font-heading font-semibold text-charcoal">{title}</p>
      {hint && <p className="mt-1 text-sm text-muted">{hint}</p>}
    </div>
  );
}

/**
 * Shown when a client-side filter hides every row of a non-empty list — distinct from
 * the true empty states above, which mean the LIST is empty.
 */
export function FilterEmptyState() {
  return (
    <div className="rounded-xl border border-line-faint bg-cream p-8 text-center">
      <p className="text-sm text-muted">No todos match your filter.</p>
    </div>
  );
}

export function LoadingRows() {
  return <p className="py-6 text-center text-sm text-muted">Loading…</p>;
}

export function LoadFailed({ retry }: { retry: () => void }) {
  return (
    <div className="rounded-xl border border-red-300 bg-red-50 dark:bg-red-950/30 p-4 text-sm text-charcoal">
      Couldn't load todos.{' '}
      <button type="button" onClick={retry} className="underline">Retry</button>
    </div>
  );
}
