# Todos and GTD mode

> Topic doc split out of `AGENTS.md` (former Product Rules). `AGENTS.md` keeps the enforceable
> invariants; this file is the full implementation record, moved verbatim. Add new
> implementation notes ("landed #N as …", design reasoning, divergences) HERE, not in
> `AGENTS.md`. Phrases like "the CRM bullet above" or "see the X bullet" refer to the
> rule bullets this file opens with, or to the topic doc that holds that rule; find
> other areas' docs through the Topic docs table in `AGENTS.md`.

- **Todos have two modes over ONE store** (#70), and **GTD is the default** (#102).
  `crm_meta.todo_mode` is `normal` or `gtd`; GTD is a presentation + tool surface over the *same* `todos` rows, never a
  second table — which is what keeps the dashboard counts, contact/deal rollups,
  `crm_get_stale_deals`' open-follow-up check, the heartbeat nudge and the CRM reset
  aware of GTD todos, and makes switching modes a **no-op** (nothing migrates,
  instantly reversible). `todos` gained `status` (7 GTD values), `star`, `context`,
  `tags` (JSONB — deliberately unlike `contacts.tags` TEXT, because the facet filters
  with `jsonb_exists`), `repeat` (+ `weekdays`/`every:N`), `auto_star_on_due`,
  `project_id` → new `todo_projects`, `completed_at`, `source`; plus the one
  invariant that makes one store safe — a DB CHECK `completed = CASE WHEN status =
  'done' THEN 1 ELSE 0 END`. **Every todo write funnels through
  `service._apply_todo_update_cur`** (`SELECT status … FOR UPDATE` → write both
  columns together → `_spawn_next_todo_occurrence_cur` on a real done-transition), so
  `complete_todo`/`update_todo` are thin adapters and completing a repeating todo from
  the plain normal-mode checkbox still spawns its next occurrence. The spawn reads the
  POST-update row (clearing `repeat` while completing must not spawn) and takes ONE
  clock read shared with the auto-star comparison. The migration backfills BEFORE
  adding the CHECK, and `seed_data.py` DERIVES `status`/`completed_at` from
  `completed` — hand-writing either would break first-run seeding. GTD's `dropped`
  status is a soft delete that is neither done nor open, so `NOT_DROPPED_TODO(_T)` is
  swept across the seven open-todo query sites exactly like `LIVE_TODO_PREDICATE`;
  the is-the-CRM-empty counts deliberately do NOT filter it. `todo_projects` is
  FK-referenced by `todos`, so it MUST stay in both TRUNCATE variants. Tool surfaces
  SWAP by mode: `crm.gtd_tools.get_gtd_tools()` returns `([], {})` in normal mode (the
  `get_gmail_tools` precedent) and `get_crm_tools()` hides its four todo tools in GTD
  mode — advertising both would give the model two vocabularies for one store — while
  executors stay reachable in both so a call proposed just before a flip still
  resolves. `crm_update_todo` closes the long-standing parity gap in BOTH modes (#70's
  `crm_delete_todo` went in #299). `identity.GTD_GUIDE` appends to the static prompt only in GTD mode (a
  rare, deliberate cache invalidation, same class as editing the personality — and since
  #102 that is the steady state for nearly every install rather than a flip-flop), and the
  heartbeat prompt names `todo_list` instead of `crm_list_todos`. Telegram gains a
  deterministic `capture …` intercept that runs BEFORE the model — zero AI cost, works
  with no provider configured.
  **Triage & edit-sheet parity** (#150) fixes four defects daily phone use exposed. A
  native `<input type="date">` ignores `placeholder`, so the empty due-date box carries an
  opaque **"Add due date" overlay**, cleared by a value or by focus — and by `onChange`
  too, because the write that follows a pick sets `busy`, React does not dispatch to a
  disabled target, and `onBlur` would therefore never run (the flag is invisible while a
  date is set and bites the moment it is cleared). **The date commits on BLUR, not on change**, and
  through its own write rather than `patch`'s. A date input reports a COMPLETE value the
  moment every segment parses, so it emits one on nearly every keystroke — `0002-12-24` after
  the year's first digit on an empty box, `2026-01-01` after the month's on a populated one —
  and `patch` sets `busy`, which DISABLES the input, so that first write ate every remaining
  keystroke and the truncated date was what reached the server, silently. Blur-committing
  means the field is never disabled while it still has focus, so what is written is what is on
  screen. The truncation predates this port and was found by the evidence run against the real
  app, which A/B'd it against `main`; the cue is what invites people to type in the box, so it
  is fixed alongside it. `useSerialCommit` is shared by the notes box and the date for the same
  reason both need it — two writes to one column, in flight together, land in whichever order
  the server picks — and a resolving write flushes both, so filing carries them. The trade-off
  commit-on-blur brings, measured rather than assumed: an entry that is never blurred is lost
  on a hard reload. Every path that ends the interaction inside the app — filing, Edit, Drop,
  promoting another card, Tab, clicking anywhere — blurs and commits, so only closing the tab
  with focus still in the box loses it. The same trade-off the notes box already makes. `pendingDue` mirrors the existing
  `pendingTitle` so the CONTROLLED field does not revert to the prop for the length of the
  refetch, and `current` — what the Edit sheet is handed — carries title, notes and date
  from the card's view, never the lagging prop. **The card renders its own view of the
  record, not the `todo` prop**, which lags: between a write being sent and the parent's
  refetch landing, the prop still describes the record as it was. That view plus the three
  optimistic overrides live in ONE `useReducer` (`CardState`), mirrored into a ref that
  `apply()` advances with the same pure reducer before dispatching. The row IS the notes
  baseline — dirty is `notesDraft !== row.notes` — because the only thing that moves the row
  is adopting a newer one, and a newer row is by definition what the server holds. Both halves are
  load-bearing. The reducer is what makes every decision read the state as it is NOW: these
  handlers run from asynchronous callbacks, and a callback closes over the render that
  created it, so a title save resolving after the user started typing notes would compare
  against the empty draft it captured, call the box clean, and **overwrite what was typed**.
  The synchronous ref is what lets a continuation read the card before React commits — the
  sheet payload is built from it when the sheet actually opens, never captured at click time,
  because opening waits on the notes flush and that flush can answer with fields someone else
  changed. `adopt()` takes whichever row is NEWER, ordered on `updated_at` via `isNewer` — a
  VERSION comparison, and it has to be: a write's response is newer than the prop the parent
  still holds, so comparing content would read that lagging prop as an outside change and
  rewind the notes box the instant a save succeeded, the next blur writing the pre-save text
  back over it. `isNewer` breaks a millisecond tie on the **fractional
  seconds**, because `Date.parse` truncates there while every todo write stamps `updated_at`
  from `datetime.now(timezone.utc).isoformat()` — microseconds — and equal means reject.
  Reading the fraction rather than the whole string is what keeps it independent of how the
  zone is spelled: `Z` sorts after `+`, so a lexical compare calls the same instant written
  two ways a newer version and adopts the card's own echo. **An override is released when its OWN write
  settles**, success or failure — never because an adopted row disagrees with it. A row is not
  evidence about a write still in flight, and the disagreement rule cannot tell "someone
  changed this elsewhere" from "this row was committed before my write was": an earlier write
  of the card's own, answering first, carries exactly that disagreement, so the rule flashed
  the field back to the value the override exists to hide and handed the Edit sheet the old
  one, whose full-row save then reverted the change. Releasing on settle also closes the
  original hole — a successful write pinning its own value for the life of the card, which
  `pendingTitle` had before this port. There is deliberately **no** "the write was
  acknowledged, so trust the text over the version" rule for notes: `_now()` is stamped under
  the row's own `FOR UPDATE` lock, so `updated_at` is monotonic per row and a held row newer
  than our response was committed AFTER our write. Either it already carries our text, making
  such a rule a no-op, or a later write replaced it — and there, marking the box clean would
  strand a paragraph the server does not have, silently. Leaving it dirty re-sends it, the
  same last-write-wins rule the unsaved-draft case follows. And `star`/`project_id`,
  written straight through and never rendered optimistically, stay current for the sheet only
  because every write path adopts the response it already gets back — `createAndAssign`'s own
  `project_id` write included; without that the sheet opens on pre-write values once `busy`
  clears and its full-row save reverts them. The known limit of ordering on `updated_at` is
  that JOINed columns (`project_name`, `deal_title`, `contact_name`) never bump it, so a
  rename made elsewhere reaches a mounted card only on the next reload — cosmetic, and the
  alternative is versioning rows this card does not own. Step 2 gains an inline **Notes** textarea
  committed on blur through `flushNotes`: single-flight with ONE trailing run (two writes
  to the same column, in flight together, land in whichever order the server picks), and
  deliberately NOT taking the card-wide `busy` — the click that files the item is what
  blurs the box, so a shared flag would swallow that very click. Any *resolving* write
  flushes it first, so the note is on the row before the item leaves the inbox, but is
  **never gated on the result**: filing is this card's one exit, and a note the server keeps
  rejecting would otherwise trap the item in the inbox forever. The textarea replaced the
  read-only preview under the title rather than joining it. Step headings move from
  `text-xs`/`text-muted` to `text-sm`/`text-charcoal` (`ck-ink`, the primary body ink
  `core/theme/inkContrast.test.ts` already pins at AA on `ck-card` in both themes). The
  edit sheet's Context field becomes a `<select>` over the known contexts plus a
  "+ New context…" hatch, matching the triage card: mobile browsers do not reliably render
  a `<datalist>` on a POPULATED text input, so the old picker was invisible until the field
  was cleared. Option values are **indices**, so a context literally named `__new__` stays
  selectable, and the SELECTED context always gets an option — the shared meta loads async
  and a refresh can drop a value, and a select matching no option while `save()` submits the
  hidden string is worse than an extra option. The one place this stays **simpler than
  the blueprint** is the commit primitive: the blueprint routes notes through a shared
  `useAutoSave` (its `shared/autosave`, reused across several surfaces), where this card has
  a local `useSerialCommit` — single-flight with one trailing run, queued on the **tail** of
  the chain so a third caller cannot wake alongside the second and fire a duplicate. Porting a
  shared cross-app primitive for two fields on one card was not worth it. The `updated_at` ordering was: an
  earlier cut of this port adopted only from the prop and compared content, and that produced
  the save-rewind, the pinned override and the stale-star defects the paragraph above
  describes.
  **#102 made GTD the default and the fail-safe.** Four readers resolve the mode —
  `service.get_todo_mode()` plus thin `_todo_mode()` wrappers in `assistant.identity`,
  `heartbeat.service` and `telegram.service` — and all four degrade to `gtd`, because a
  row we cannot read says nothing about what the user chose, so the honest guess is the
  experience a new install gets. A test asserts the four agree, so they cannot drift.
  **The migration's UPDATE is the whole mechanism, not a policy add-on layered on a
  default change — do not "simplify" it away.** `crm_meta`'s singleton row is inserted by
  the `crm_core` migration long before `todo_mode` exists, so `ADD COLUMN … DEFAULT` was
  consumed once at ADD COLUMN time and nothing ever inserts `crm_meta` again (every writer
  UPDATEs it; both TRUNCATE sweeps exclude it). Flipping only the column default would
  therefore change nothing on any install, fresh ones included — which is also why the
  issue's "fresh-installs-only, no backfill" option was unreachable without mutating an
  already-applied migration. `SET DEFAULT 'gtd'` is kept anyway so the schema does not
  contradict the product default for whoever next adds an inserter, and the integration
  test pins BOTH halves separately. Rows already at `gtd` are untouched; a user who
  deliberately chose `normal` in the four days since #70 is flipped once and re-toggles
  (Will's accepted trade on #102) — one click, since switching migrates nothing.
  The mode now has ONE owner in the UI: `CrmLayout` holds it and publishes both
  `TodoModeContext` and `TodoModeSetterContext`, so `TodoModeCard` writes through the
  setter instead of keeping a second copy. Before #102 the card's local state left the
  layout's context stale, so switching mode in Settings did not take effect on
  `/crm/todos` until a full page reload — which would have broken the very opt-out that
  makes flipping every existing install acceptable.
  Neither no-login surface consults `todo_mode` (they gate on `todo_capture_token` /
  `todo_web_enabled`), so this flip does not widen them.
- **Importing is Baker's job, not a screen** (#284, port of todo-gtd `293e263`, narrowed by
  Will to the assistant only). `todo_bulk_create` creates up to `MAX_BULK_IDS` (500, the
  `bulk_update` ceiling; upstream's 100 was an MCP payload guard) todos in ONE transaction,
  all or nothing, and names the bad item (`todos[3]: …`). It is NOT routine (rule 4, bulk), so
  the Approve card lists every item; `BulkItemList` collapses past 20 rows behind "Show all".
  Single and bulk share one insert: `service._create_todo_cur` is the only todo INSERT and
  `gtd_service._create_in` resolves the project on the same cursor, which also means a
  refused single create no longer leaves its newly named project behind. An item takes
  `TODO_FIELDS` minus `bring_back_on`; `owner_id`/`source` are server-bound and refused
  inside an item. A `done` item is inserted completed and spawns no repeat (an insert is not
  a transition). `GTD_GUIDE` gains one paragraph at its end (no block reorder) telling Baker
  to map onto existing projects, show the plan, then make ONE call per 500 items; `todos/import` is the help
  topic, and `.json` joined the upload allow-list. Deliberately not built: a quick-add paste,
  a bulk HTTP route, an import screen, MCP wiring. Zero-key installs have no import path.
- **A project's name and notes are click-to-edit on its detail page** (#232), through the same
  `InlineTitle` the triage card uses, whose `body` variant serves the notes (Enter is a
  newline; blur and Escape are the only exits; clearing notes is a real save; text is kept
  verbatim unless wholly blank). Notes always render, so a blank field shows an "Add notes…"
  placeholder — before #232 they could never be ADDED after creation. Each save PUTs only
  the field that changed (never `status`), an unchanged value sends nothing, and the page
  merges back only that field, since both editors can have a PUT in flight at once. A blank
  name is refused client-side: the editor closes on the previous name, since there is no typed
  text to keep, and a failure line says so. A server refusal (a duplicate name, its `detail`
  shown verbatim) keeps the editor open with the typed text. Either way there is ONE
  `role="alert"` line, TAGGED with its field, because both editors can be open at once and an
  untagged line would be cleared when the notes editor closes unchanged. Success calls `refreshMeta()`, which carries a rename to the Projects list,
  the todo rows and `TodoEditSheet`'s project picker.
- **A project carries a one-line purpose and outcome** (#262, port of todo-gtd `d6948f1`/
  `162dcb3`): `todo_projects.purpose`/`outcome`, `TEXT NOT NULL DEFAULT ''` like `notes` beside
  them (the issue said nullable; '' is the one unset state the service and UI already use for
  notes, so a NULL would be a second spelling of it). Both are in `PROJECT_FIELDS`, validated
  as ONE-LINE fields by `gtd_common.validate_line` (trimmed, `MAX_SHORT_CHARS`, every
  whitespace run — a newline included — collapsed to one space, so an API or tool caller cannot
  store a second line), and clearing either is a real save. They are edited on the project page
  by two `InlineTitle` editors under the notes in the new `line` variant (an `<input>`: Enter
  saves like a title, an emptied value saves like a body), through
  the same per-field `saveField` (which now merges back the server's stored value, since it
  trims), and shown READ-ONLY on the triage card under Step 2 once a project is picked —
  unlike the blueprint, which edits them (and an area, which CakeCRM has no table for) inline
  on the card. Read-only keeps every triage-card write a write to the todo. The assistant sets
  them through `todo_create_project`/`todo_update_project`, both still ROUTINE (neither field
  can hide a project), and `GTD_GUIDE` tells it to ask rather than invent them.
- **The project detail page steps to the previous / next project** (#264, port of todo-gtd
  `382ce21`): ‹ › links beside "All projects", and the Left / Right arrow keys, cycle with
  wrap-around through the projects sharing the viewed project's status. `crm/gtd/projectNav.ts`
  holds both rules. The order is the shared meta cache's, which is the same `listProjects()`
  read the Projects page renders with no `sort` declared, so a status filtered out of it IS that
  tab's order (`lower(name)`, a total order) and nothing re-sorts it; the Projects search box
  is deliberately not applied, since a stale query would silently shrink the cycle. The key
  handler ignores chords and any key aimed at an `<input>`, `<textarea>`, `<select>` or
  contenteditable element (the inline editors, the add box, Quick Add), and stands down while
  the edit sheet is open. Each link's accessible name names its destination ("Next project:
  Delta"). The page body is keyed by the route id, because moving between projects keeps the
  route matched and would otherwise carry the previous project's state, failure line and
  drafts onto the next until its fetch landed.
- **Marking a todo done and filing an inbox item are undoable for 7 seconds** (#231).
  `crm/gtd/undoQueue.ts` is a module-level store (the `shared/toast` shape), because
  `TodoShell` unmounts on every tab switch and component state could not survive the
  navigation; `UndoPill` reads it through `useSyncExternalStore` so a row whose timer
  lapses during a remount can never be served stale. Every write path that marks done
  queues a row carrying the PRE-write status (`useRowActions.toggleDone`,
  `TriageCard`'s `patch`, `TodoEditSheet.save`), and every later write that moves the
  todo off where the queued write put it calls `dropUndo` — un-checking, `setStatus`,
  a sheet save that changes the status, a sheet re-file under another context while a
  FILING is pending, and the triage card's Drop. That last rule is what stops the pill offering to redo
  a decision the user has since made themselves. A filing restores status AND context
  (an item that arrived as "@errands" from Quick Add goes back to "@errands"), and the
  revert asks the Inbox, via `notifyTodosChanged(focusInboxId)`, to promote it to the
  current triage card — clearing the filter bar, and re-keying the card with `focusSeq`
  so a spent card is never reused. A completion made from triage restores `inbox` too,
  so it gets the same promotion — the focus keys on where the revert lands, not on the
  kind. Every GTD list uses `useTodos` or `useListLoad` to receive the undo broadcast.
  Rows are stamped with the session token they were queued under and a row from another
  session is neither shown nor reverted, because `AuthContext` adopts a token another tab
  broadcasts with no reload. The flow is described to users in the
  `backend/help/content/todos/gtd.md` topic.
  Undoing a repeating todo leaves its spawned successor in place and says so. There is
  no undo endpoint: the revert is the ordinary PUT, so the no-login `/todo` app
  gets the feature too.
  **Where the block renders has two answers, from one queue** (#265, port of todo-gtd
  `162dcb3`): every page gets the floating bottom-right block `TodoShell` mounts, except
  the Inbox, which passes `inlineUndo` to suppress it and renders `<UndoPill inline />`
  in its own flow between the triage card (or the empty state) and the queue — where the
  eye already is after filing. Same rows, timers, accessible name and buttons; an inline
  block publishes no `--ck-toast-bottom`, since it is not in the corner stack. While the
  Inbox's edit sheet is open the page hands back to the floating copy, because the sheet's
  `z-50` overlay would cover an inline row whose 7s window keeps running.
- **The capture page puts the caret in the box on open AND on resume** (#233, port of
  cake_os #3049). `autofocus` is one attempt at parse and never repeats, and a resumed
  home-screen app is not re-navigated, so the inline script in `crm/todo_capture._CAPTURE_HTML`
  retries `focus()` over the next frames (now, next rAF, 150 ms, 400 ms) and re-attempts on
  `pageshow`/`visibilitychange` **only under a standalone launch** (`navigator.standalone` or
  `(display-mode: standalone)`), so a browser tab never has its caret grabbed when the user
  switches back. No attempt takes focus from an element the user is already in (after a resume
  that could be Send). On a coarse pointer it also calls `navigator.virtualKeyboard.show()` —
  including when the textarea ALREADY has focus, since a resumed app usually does with the
  keyboard dismissed, so "focused" and "keyboard up" are separate questions. Best effort: WebKit
  lacks the API and iOS raises the keyboard only under user activation, so a cold iOS launch
  still lands with the caret placed and the keyboard down; a tap-to-start overlay is ruled out.
  **Tested by running the page's real script**: `vitest.config.ts` defines
  `__CAPTURE_PAGE_PY__` from the Python source (the `__INDEX_CSS__` pattern) and
  `frontend/src/crm/capturePageFocus.test.ts` executes the extracted `<script>` in jsdom — the
  repo's only JS runner — so the rules are pinned by behaviour rather than by source text.
- **Three GTD list pages run on the shared collection layer, and three deliberately do not**
  (#234, port of cake_os #1840's GTD half). **Someday** and **Done** are flat record lists
  rendered through `CollectionView` with ONE list column whose cell is the existing `TodoRow`
  (Someday's cell adds its `→ Next` button), so the checkbox, star and click-to-edit are
  unchanged; **Projects** is the layer's `cards` view with the page's own
  `components/ProjectCard.tsx` supplied through `renderCard`. **Inbox, Next Actions and Waiting
  stay bespoke** on `shared/search`'s `SearchFilterBar` (page-owns-state, `contextFacet.ts`):
  each depends on SECTIONS — Inbox is a triage instrument with one promoted card, Next Actions'
  context batching is the page's purpose, Waiting is two fixed sections from two fetches — and
  the layer's list view is a flat table with no sections primitive. That split is not a to-do;
  if the layer ever gains list sections, those three become ordinary adoptions. The configs
  live in `crm/gtd/collectionConfig.ts` and follow the layer's rules: no `sort` (no page ever
  had a sort control, and Done's newest-finished-first order is the SERVER's under a LIMIT),
  no `detail` (rows open `TodoEditSheet` themselves, a card is a real `<Link>`), and a context
  facet whose getter and options are both lower-cased through the ONE `contextOptions`
  mapping the bespoke pages use. Storage keys (`todo_someday`, `todo_done`, `todo_projects`)
  are constant rather than owner-scoped as upstream's are, because this store is install-wide:
  every seat and every `/todo` link reads the same list. Done's done|dropped toggle and
  Projects' status tabs stay page-owned FETCH keys, never facets. Each page still renders its
  own GTD `EmptyState` for a genuinely empty list and mounts `CollectionView` only when there
  is something to filter, so the layer's `emptyState` message only ever means "your filter
  hid everything". **The project card is a stretched link**: before #234 the card WAS the
  `<Link>` with its Complete button inside it, held back by `preventDefault` — interactive
  content inside an `<a>` is invalid and announces the button as part of the link. Now the
  link is an absolute overlay and only the button opts back into pointer events.
  **The no-login `/todo` app passes `savedViews={false}`** (a new optional `CollectionViewProps`
  switch, default on): the saved-views menu calls `/api/saved-views` through `api()`, whose 401
  sends the tab to `/login`, and saved views are team data an anonymous link must not touch.
  Signed in, the three surfaces get team saved views like every other collection surface. The
  public app's download grew by the layer and `@dnd-kit` — the measured delta is in
  `docs/agents/frontend-boot-split.md`.

- **The open lists read past the 500-row window** (#295). One `GET …/todos` is at most 500
  rows, and the open lists sort oldest first, so a list past 500 used to hide its NEWEST
  todos with no way to reach them. `listTodos({ all: true })` (`crm/gtd/api.ts`) now walks
  the whole list: `sort=id` + `after_id` on `gtd_service.list_todos` and the list route — the
  keyset contract of `docs/agents/list-pages.md` (never OFFSET, a cursor refused under any
  other order, "more?" read off one extra row) — then re-sorts to created order, because the
  walk returns id order and the sample data backdates `created_at`. Inbox, To Do, Waiting,
  Someday, the Contexts tab without a query and the project page use it, each passing an
  `AbortSignal` (`useTodos` hands its fetcher one) that is aborted on unmount and on reload, so
  a superseded multi-page walk stops instead of running beside its replacement. **Still one window on
  purpose**: Done/Dropped (newest-finished first, so the newest is what shows), a search
  (open todos first, newest first), and the next-action reads behind the stalled-project
  checks on Projects and Review, which already treat a full window as "cannot tell". Baker's
  `todo_list` is unchanged. Deliberately not todo-gtd's `offset` (`99fe0c1`): an OFFSET
  window skips or repeats a row whenever one leaves the list mid-walk.

- **Every row says who added it unless a person did** (#260). `todos.source` already
  recorded provenance; `crm/gtd/sourceLabel.ts` maps it to a visible word (`agent` →
  Baker, `observer` → Observer, `capture_web`/`capture_token` → Capture link (#326),
  `telegram` → Telegram) and
  returns null for `ui` and for any value it does not know, so a row never claims a
  provenance the server did not record. `components/SourceLabel.tsx` renders it on
  `TodoRow`'s meta line (so Today, To Do, Search, project pages, Someday and Done), the
  `TriageCard` line under the title, and the three bespoke rows that do not use `TodoRow`
  — the inbox's remaining-queue buttons, Waiting's rows and Review's stale list: a plain `<span>`
  (the row body is a `<button>`, so nothing interactive may nest there), named by a
  visually hidden "Added by " inside it rather than an `aria-label` (#162's rule), and
  text-only in `text-muted` with a border — no `tint()` background, so
  `inkContrast.test.ts` owes nothing. The observer previously stamped `agent`, the same
  value as Baker's `todo_create`, so a migration widened `todos_source_check` with
  `observer` and `memory/observer.py` now writes it; there is no backfill, because the
  only marker on an old observer row is free text in notes a user may have edited, and
  "Baker" is still true of it. Baker's two create tools (`todo_create`,
  `crm_create_todo`) now get `source='agent'` from `bind_server_args`, the same binding
  that already supplies `owner_id`, which DROPS a model-supplied `source` — tool arguments are not schema-validated at runtime, and `crm_create_todo`
  used to forward one straight into the INSERT (and otherwise stored `ui`, mislabelling
  Baker's normal-mode todos as a person's). The #204 fence is unaffected: it keys on
  `source='capture_web'` alone (`delimiters.PUBLIC_CAPTURE_SOURCES`), which no change here
  writes or widens.
- **On a phone the no-login `/todo` app gets a fixed bottom tab bar** (#266, port of
  todo-gtd `614faa2`): Inbox · Today · To Do · Projects · More, with Contexts, Waiting,
  Someday, Review and Done behind More. **Public mode ONLY** — `TodoShell` mounts
  `components/BottomBar.tsx` only when `isTodoPublicMode`, because under `CrmLayout` the
  bottom of the screen already belongs to the CRM's own mobile nav and the "Ask Baker"
  launcher; the CRM mount keeps its top strip unchanged, pinned by a test in both
  directions. Below `sm` the bar replaces the strip and from `sm` up it is `display: none`
  — CSS breakpoints, not a media-query hook, so crossing one never remounts a page. The
  bar carries `ck-has-bottom-bar`, which `index.css` reads with `html:has()` (phone widths
  only, since the hidden bar stays in the DOM) to set `--ck-bottom-bar` — its height plus
  `safe-area-inset-bottom` — and `--ck-stack-floor`, where the fixed bottom-right stack
  rests: 88px clears the launcher everywhere else, and on a phone with the bar it rises to
  `max(88px, bar + 12px)`. The undo block and `ToastViewport` both read that floor, which is
  why neither can land on the bar on a notched phone, and the public page's bottom padding
  and `scroll-padding-bottom` read `--ck-bottom-bar` so the last row and a keyboard-focused
  control stay above it. Not ported from the blueprint: its priority-plus top menu and the
  optional sidebar (`menuLayout`, a Connect > Appearance setting this repo has no page for),
  and its Contexts tab in the primary row — the issue names four primary lists, and 56px tap
  targets fit five cells at 390px with room for the inbox badge. Labels match the top strip
  (`To Do`, not the issue's "Next"), since one list should not carry two names.
  iOS reports every safe-area inset as 0 unless the page opts into `viewport-fit=cover`,
  so `todo_web._page` adds it to the served shell's viewport meta — for THIS surface only,
  since the CRM pads no insets and would slide under a landscape notch — and the public
  wrapper pads `max(1rem, safe-area-inset-left/right)` for the same reason.
- **Baker can run the weekly review** (#263, port of todo-gtd `mcp_server.py`'s
  `todo_weekly_review`). Three pieces, each in the layer the issue assigned it. The DATA is
  `todo_weekly_review`, a GTD-only `writes:False` read over `gtd_service.weekly_review()`:
  inbox, due today or overdue, stale next actions (14 days untouched, the Review page's
  `STALE_DAYS`), waiting-fors due a follow-up (7), someday items older than 30 days,
  completed in the last 7 days, and active projects with no next action — each a full
  `count`, a `truncated` flag and up to 25 `{id, title, source, days}` items. The payload is
  pinned BY TYPE in `tests/test_crm_weekly_review.py`, because the tool is
  background-callable. Each item keeps `source` on purpose: it is what lets #204's
  `fence_public_rows` find a capture-page title, and it is why the tool must NOT join
  `UNTRUSTED_SOURCE_TOOLS` (that set is the background exclusion list). The SCRIPT is the
  help topic `todos/weekly-review` — content Baker may read, never static prompt — and
  `GTD_GUIDE`'s weekly-review paragraph became a one-sentence pointer to it. The HABIT is
  `crm_meta.todo_last_review_at`: the Review page shows "Review due" when it is NULL or a
  week old, and **Mark review done** (`POST …/review/done`) stamps it. Baker reads the clock
  but cannot stamp it — unlike the blueprint, where starting a review quiets the hint —
  because a read that writes would let a heartbeat turn mark a review nobody did. The
  "Start my weekly review" chip rides the existing page seam rather than a second
  publisher: `PageContext` is now a discriminated union of `SettingsPageContext` and
  `TodoReviewPageContext` (`page: "todo_review"`), derived from the URL in
  `assistant/pageContext.pageContextFor`, with a fixed `identity.TODO_REVIEW_PAGE_NOTE` in
  the volatile half naming the tool and the topic. The chip is gated on `ai_ready` for free:
  it lives in the drawer, which only exists when AI is ready.
- **A todo can carry a bring-back date** (#261, port of todo-gtd `d6948f1`/`60b2d0b`):
  nullable `todos.bring_back_on DATE`, written ONLY through `service._apply_todo_update_cur`
  (in `_TODO_UPDATE_FIELDS` and GTD's `TODO_FIELDS`; `gtd_common.validate_bring_back`
  clears '' to NULL). No create path takes it, and a repeat's next occurrence does not
  inherit it. `service.brought_back_sql(column, params)` is the one "not waiting on a
  bring-back date" predicate; it binds `gtd_common.today_local_str()`, the same day #259
  made the GTD client use. It is applied to the WORKING lists and their counts — GTD
  `list_todos` (except a search, which is how a deferred todo is reached before its day),
  normal `list_todos` (open rows), `today_view`, the dashboard's overdue/pending counts, the
  proactive digest and the Today panel — and deliberately NOT to record views and follow-up
  checks (contact rollup, company report, deal health / stale-deal `has_open_todo`, a
  project's open count, the observer's dedupe): a scheduled return is still a follow-up.
  The same split reaches the GTD client through `GET /todos?include_deferred=true`: the
  project page and the stalled-project checks on Projects and Review pass it (a deferred
  next action still covers its project; Review drops it from the stale list instead), and
  `get_filters`' open-status counts apply the predicate so the Inbox badge never counts an
  item the Inbox hides.
  **Divergence from the blueprint:** upstream only SURFACES a revisit date on Today; here the
  todo is also hidden until then, per the issue. From its day it stays on Today (the
  "Brought back" section) until completed or cleared — no sweep job, same as upstream. Only a
  due date can make a todo overdue. The control is a native date input on the edit sheet
  (existing todos only, committed with Save) and on the triage card (the #150 blur-commit,
  its own `useSerialCommit`, flushed by a resolving write, carried in `payload()`); a row
  shows "Back <day>" while waiting and "Brought back" from its day. `todo_update` and
  `crm_update_todo` stay routine, but a call that SETS a bring-back date keeps its Approve
  card (`confirm_tier._HIDING_ARGS`, beside `status='dropped'`): it takes the todo off
  every working list with no upper bound on the date. Clearing one stays routine.

- **A context can be renamed across every todo** (#280, port of cake_os #3569 `dcc7d9c90`).
  `POST /api/crm/gtd/contexts/rename {old, new, merge}` lives on the module-level authed
  `router` in `crm/gtd_router.py`, NOT in `build_router` — that factory is also the no-login
  web app, and both the route and the control (`components/ContextRename.tsx`, hidden under
  `isTodoPublicMode`) were scoped out of it; `test_crm_gtd_context_rename.py` pins both mounts.
  `gtd_service.rename_context` is ONE transaction: `pg_advisory_xact_lock(2801)` (two renames
  of different contexts onto the same unused name would otherwise each see no destination and
  merge unconfirmed — an unused name has no row to lock), then `SELECT id … WHERE context = old
  ORDER BY id FOR UPDATE`, then a context-only `UPDATE … WHERE id = ANY(ids)`. That UPDATE is
  a deliberate sibling of `_apply_todo_update_cur`, not a call through it: the funnel always
  bumps `updated_at`, and a rename must NOT (Review's stale list and Waiting's age read it as
  "when I last touched this"); it never writes `status`/`completed`, so the CHECK that binds
  them cannot drift, and no repeat can spawn. Exact string match, every status included.
  When `new` is already a context it raises `gtd_common.ConflictError` → 409 and writes
  nothing; the control shows that sentence with a **Merge** button that resends
  `merge: true`, armed only while the box still reads the name it was answered for.
  **Divergence:** no `context_renamed` audit event (there is no event chain here); the
  response is `{count, todo_ids, merged}` so the caller can see what moved. The control sits
  on each context group heading on BOTH pages that group by context — Next Actions (named by
  the issue) and the Contexts tab (`SearchPage`, upstream's only placement) — and beside each
  page's context filter when the chosen context has no group there (Next Actions: one facet
  chosen whose next actions are all starred or absent; Contexts: only finished todos carry
  it, or a search is showing). Baker's todo tools are unchanged.

- **The two no-login todo surfaces are asymmetric, and only ONE of them is opt-in** (#70,
  ported from chatty — the heading used to say both were, which the body below has always
  contradicted). Neither consults `todo_mode`, so #102's default flip leaves both exactly
  as they were. `/capture[/{token}]` is **write-only** (creates one inbox row, returns only
  its id — no read endpoint exists on it) and is reachable while no token is set;
  `/todo` serves the **whole todo app read+write** and is **off** until `todo_web_enabled`.
  Since #293 the todo app opens by per-device browser sessions, not a path token (next-but-one
  bullet). Both mount ONLY `gtd_router.build_router` (capture: one write) — the credential
  reaches todos and nothing else — and both carry `core/ratelimit.IPRateLimiter` (a separate
  strict budget burned only by WRONG tokens / sign-in codes), 404-never-401 on anything
  token-shaped, `hmac.compare_digest` on **bytes** for the capture token (a non-ASCII probe
  must be a 404, not a 500), `no-store` + `noindex` on every page and every refusal raised
  at the door, and a body-size check BEFORE JSON parsing. All the routers mount before the
  SPA catch-all in `main.py` or the catch-all swallows them. Capture tokens are clamped to
  `[A-Za-z0-9_-]` and rejected if they equal a page slug (`RESERVED_TODO_WEB_SLUGS`).
  Documented in SECURITY.md.

- **The link tokens never reach a log line the app writes** (#267, ported from todo-gtd's
  `logscrub.py`). `core/logscrub.ScrubTokens`, installed by `main.py` right after
  `basicConfig`, replaces the segment after `/todo/`, `/capture/` or `/todo-web/` (after
  `…/signin/` for a #293 sign-in link, so the code is redacted, not the word) with
  `<redacted>` in a record's message, its tuple or dict args and its rendered traceback.
  The message is judged by what it PRINTS, like an argument: `log.error(exc)` passes the
  exception itself, which a string-only check let through unscrubbed until #292.
  It sits on the five server loggers by NAME (`uvicorn.access`/`.error`/`.asgi`, the last being
  the trace-level ASGI-scope dump, and `gunicorn.access`/`.error` — a logger filter survives
  gunicorn's UvicornWorker swapping their handlers) and on root's HANDLERS, because a logger filter never sees a record
  propagating through it, which is how every `getLogger(__name__)` line gets out. Two rules
  worth knowing: a template that spells the path itself (`"refused /todo/%s"`) is rendered
  before it is scrubbed, since scrubbing the template alone eats the `%s` and breaks
  formatting (the blueprint has that bug); and a token logged WITHOUT its path prefix is
  invisible to it, so never log a bare token. It redacts the segment whether or not it is a
  token (`/todo/manifest.webmanifest` reads `/todo/<redacted>` too). `tests/test_logscrub.py`
  serves `main.app` through a real uvicorn server, since a TestClient writes no access line,
  and attaches its capture straight to the uvicorn loggers without re-running `install()`, so
  the suite fails if `main` stops installing it. Railway's edge HTTP log is out of its reach;
  SECURITY.md says what that log keeps; since #293 the todo app's credential is a cookie,
  so that log sees only hour-long single-use sign-in links.

- **`/todo` opens by per-device browser sessions** (#293, port of todo-gtd `b55cacb` by way
  of cake_os #3764 `fbbfadab8`). `crm/todo_sessions.py` owns two tables (migration
  `*_todo_web_sessions.sql`): `todo_web_sessions` (one row per signed-in browser: SHA-256 of
  the cookie token, the seat `user_id`, `created_at`, `last_used_at`) and
  `todo_web_signin_tokens` (hash, seat, `expires_at`). Hashes only; `id BIGSERIAL` so every
  ORDER BY ends on `id`; FK `ON DELETE CASCADE` to `users`. They are auth state and sit in
  **neither** `_truncate_all` branch (like `saved_views`): a CRM reset does not sign phones
  out. `crm_meta.todo_web_token` was dropped in #321.
  **Lifecycle:** a seat mints a code (`POST /api/crm/gtd/web-signin-link`, one hour, single
  use, at most 10 unspent per seat, QR rendered server-side by `core/qr.py`). `GET
  /todo/signin/{token}` is the page and redeems nothing; its button POSTs
  `/api/todo-web/signin/{token}`, which in ONE transaction reads the seat (plain SELECT joined
  to `users.is_active`), takes `pg_advisory_xact_lock(2930, user_id)`, spends the code with
  `DELETE … RETURNING` (the single-use step; a racing loser gets None), ends the browser's
  previous session if it belongs to the same seat, prunes the seat to 19 sessions by
  `last_used_at DESC, id DESC` and inserts. Lock order is seat lock then row locks for every
  writer; a cross-seat `replaces` is left alone precisely so no writer row-locks another
  seat's rows. Cookie: `HttpOnly; SameSite=Lax; Path=/`, one fixed year, `Secure` + the
  `__Host-` prefix iff `frontend_url` is https (a plain-http LAN install would never store a
  Secure cookie); only the redemption sets it and nothing clears it. `last_used_at` slides at
  most hourly (Python skip + `WHERE last_used_at < threshold`, never backward); a session idle
  a year is dead; dead rows are ignored on read and swept for that seat whenever a session or
  code is made — no scheduled job.
  **HTTP rules (`crm/todo_web.py`):** `_session_api_guard` (the `build_router` guard, also on
  `/session` and `/signout`) 404s while off, runs `_same_origin` on every non-GET, rate-limits,
  then 401s with NO `WWW-Authenticate` when there is no live session — a signed-out browser
  never charges the guess limiter. `_same_origin`: `Sec-Fetch-Site` decides when present
  (only `same-origin` passes); else `Origin` must equal the configured `frontend_url` origin,
  or on an unconfigured install the request's own scheme+Host; neither header is refused. The
  redemption checks it FIRST (login CSRF: SameSite cannot protect a request that reads no
  cookie), then refuses with 429 while the guess budget is spent (`IPRateLimiter.exhausted`,
  a non-spending peek) so a guesser past the budget cannot still win on a correct try. The page route answers three ways, none a redirect: a first segment outside
  `_PAGE_SLUGS` (pinned against `PublicTodoApp.tsx` by `test_page_slugs_match_the_spa_routes`)
  is an old tokened address → the byte-identical "This address is no longer used" 404 with
  no lookup; no session → the signed-out page (200); else the shell (one manifest, `scope`
  `/todo`, `referrer: no-referrer`). `/api/todo-web/{token}/{rest:path}` is a JSON-404
  tombstone so an old client's GET does not fall through to the SPA shell.
  **Seats:** any signed-in seat signs in its own devices; the three member routes
  (`web-signin-link`, `web-sessions`, `web-signout-all`) are on `gtd_router.router` (never
  `build_router`) and act on the caller's seat only; "Sign out everywhere" is that seat's
  sessions + unspent codes. The on/off switch stays admin-only on `/api/crm/todo-surfaces`;
  it suspends sessions (every route 404s) but does not delete them, so they work again
  when the app is switched back on.
  A session does NOT act as its seat inside the app (install-wide view, as before); the seat
  is recorded only so deactivating it ends its sessions — `users.service.update_user`
  deletes the seat's sessions and codes in the deactivating transaction (so reactivation
  does not revive an old phone), and every lookup also joins `users.is_active`. Settings: the member card `TodoDevicesCard` (Personal, `todo_devices`)
  shows the count, the code and **Sign out everywhere**; while the app is off it says so and
  offers nothing; `TodoModeCard` keeps the switch and the capture link.
  **Frontend:** `publicMode.ts` is a fixed base (`/todo`, `/api/todo-web`); `session.ts` is a
  state-only store (no api import, so no cycle); `PublicTodoApp`'s `SessionGate` asks `GET
  /api/todo-web/session` once and shows `SignedOutPage` on 401 (a state, never a navigation);
  `api.ts` raw fetch throws `ApiError` and flips the store on any 401; `/signin/:token` sits
  outside the gate; the shell header carries `ThisDevice` (Sign out this device).
  **Upgrade:** the app stays on; every device signs in once, and a home-screen icon from the
  old link opens the "no longer used" page until it is re-added.
  **Not ported:** sign-in by email, list creation, caps/idle lifecycle beyond the two caps and
  the idle year, a per-device list, and upstream's `X-List`/`X-Todo-Owner` tab-pinning 409 —
  there is one install-wide list here, so a second seat signing in on the same browser
  changes nothing a tab shows. Tests: `test_todo_public.py` (routes, with an in-memory
  session fake), `test_todo_sessions.py` (transaction shape), and
  `test_todo_web_sessions_integration.py` (real Postgres: single use under a race, caps,
  idle year, deactivation, CRM reset).

- **The follow-up feature is Todos in every layer** (#169), and "task" is not a synonym
  for it anywhere: tables `todos`/`todo_projects`, column `crm_meta.todo_mode`, REST
  `/api/crm/todos*` + `/api/crm/todo-mode`, SPA `/crm/todos*`, `crm_*_todo(s)` tools in
  normal mode and `todo_*` in GTD mode. In this tree the word "task" is reserved for
  asyncio/queue/scheduler machinery, the `memory_facts.memory_type` taxonomy value,
  frozen migrations and plain English — so reintroducing it for the feature re-splits the
  vocabulary the rename closed. The ONE deliberate survivor is
  `<Route path="tasks/*">` in `App.tsx` (`crm/legacyTodoRedirect.tsx`), which redirects
  every pre-rename URL; there is no REST or tool-name compatibility shim, by decision,
  because the frontend is the only consumer of both.
- **Every GTD "today" on the client is the INSTALL's day** (#259, port of todo-gtd's
  list-timezone fix). `today_view` picks rows by `TIMEZONE`, but the page used to split them
  into Overdue vs Due today on the BROWSER's date, so an evening user in another zone saw
  today's todos filed as Overdue; the row chips and Quick Add's "tomorrow" split the same way.
  `gtd_service.get_filters` now returns `tz` (`localtime.tz().key`, so a bogus `TIMEZONE`
  reports the same UTC fallback the server uses), and `gtd/util.ts` derives the day from it:
  `todayStr(now, tz?)` (built from `Intl.DateTimeFormat` parts, browser date when `tz` is
  absent or unknown to the engine), `zonedNow(tz?)` (a Date whose LOCAL fields are that day,
  at noon, for date math written against local getters — the quick-add parser), and
  `formatDay(iso, tz?)` for the edit sheet's Created/Completed dates. Components that need
  only the zone read it with `useTodoMeta.useListTz()`, a `useSyncExternalStore` over the
  shared meta cache that never fetches (every GTD page sits inside `TodoShell`, whose
  `useTodoMeta` does). **The rule: a new client-side day decision in GTD takes
  `todayStr(new Date(), useListTz())`, never a bare `todayStr()`.** The public `/todo`
  app inherits it, since `build_router` serves the same filters route there. `dueLabel`'s
  "Tomorrow" moved from `+24h` to `day + 1` in the same pass, because the day the clocks
  change is 23 or 25 hours long. `listTimeZone.test.tsx` pins the issue's acceptance case
  verbatim (browser zone switched to UTC through `process.env.TZ`, install in Chicago, 23:30)
  and the opposite direction (install in Tokyo, runner in Chicago).
- **A batch of small fixes ported together** (#292, port of todo-gtd `fafb2e3`, `4e785ba`,
  `9c8f1ad`, `3c2a3a6`, `e40fd47`, `63e58eb`). **Flags are validated, not coerced**: `gtd_common.validate_flag` accepts a real
  boolean, 0/1 or None and refuses everything else, and `service._create_todo_cur` /
  `_apply_todo_update_cur` use it for `star` and `auto_star_on_due`. `bulk_update`'s `fields`
  dict and the assistant's tools reach those functions untyped, so `bool("false")` used to
  star every listed todo. #298 extended it to `completed` in `_apply_todo_update_cur`, so
  `"false"` or `2` is refused and writes nothing, and `crm_update_todo` returns the refusal
  as its error. **Quick Add and a project's "Add a next action" clear only
  the draft that was sent**: both boxes stay editable while the add is in flight, so text typed
  meanwhile survives the add landing. Each box counts its edits and clears only if untouched
  since the send — a text compare would clear a next todo that starts with the same words —
  and Quick Add's chips and auto-star tick are disabled for that stretch; a refused "Add a next action" keeps the text and raises a
  toast (it used to swallow the error and clear the box). **The header search box starts in
  step with `?q=`**: `TodoShell` mounts fresh per page, so its adjust-during-render baseline
  starts at `''` rather than the URL value, which made a deep link a no-change first render.
  **`ContextRename` cannot be closed mid-write**: Cancel is disabled and Escape ignored while
  `busy`, because closing looked like calling the rename off while it still landed. **The
  triage card's date overrides are released by edit count**: `commitDue` and `commitBack` clear
  `pendingDue`/`pendingBack` only if the box was not edited since the run began (`dateEdits`,
  bumped in each box's `onChange`): a date retyped mid-write is the trailing run's to send,
  and used to be dropped. Counted rather than compared, because a date typed away and back
  reads the same as the one a failed write was carrying. They also clear it when the box was
  typed back to the row's own date (the early return used to leave it pinned, hiding every
  later change and writing itself back over it on the next blur). **The triage card's Edit
  waits for the notes AND both date commits** (#297) before the sheet opens, and every
  control on the card reads `locked` (`busy || editPending`) for that wait: the sheet saves
  every field it is handed, so a date write landing after its Save, or a star or project
  changed mid-wait, was silently reverted. The notes box is locked too, so the sheet opens
  on exactly what the card holds when the wait ends, except that a date whose write failed is
  handed over as it was on screen at the click (a failed write releases its override).
- **Todos are dropped, never permanently deleted** (#299, port of cake_os `67e2f740d`).
  Product decision: `dropped` is the only way off the lists, in both modes and on every
  surface. Gone: `service.delete_todo`, `gtd_service.delete_todo`, `DELETE /api/crm/todos/{id}`,
  `build_router`'s `DELETE /todos/{id}` (so the no-login app loses it too), the
  `crm_delete_todo` and `todo_delete` tools, `api.deleteTodo` and the edit sheet's Delete. The
  triage card's Delete became **Drop** — `patch({status: 'dropped'}, true)`, the same
  resolving write filing uses, so it leaves the inbox and lands on Done's Dropped tab, where
  it reopens. The model drops through `crm_update_todo` / `todo_update` (both descriptions say
  todos are never deleted; `crm_update_todo` now advertises `status`), and that call keeps its
  Approve card through `confirm_tier._HIDING_STATUS`. `service.delete_contact` no longer
  deletes the contact's todos: it drops the open ones through `_apply_todo_update_cur` and lets
  the FK (`ON DELETE SET NULL`) unlink them all; finished ones are left as they are. Normal mode
  gets no Dropped view — a dropped todo is reachable from GTD's Dropped tab or through Baker.
  The only `DELETE`/`TRUNCATE` of `todos` left outside tests is the two install-wide resets
  (`clear_all`, `clear_demo_data`). Project delete is unchanged (it already keeps its todos).
- **A long description or note opens in a larger editor** (#305, port of PlaybackCRM `0a45298`).
  `shared/BigTextEditor.tsx` is an in-place overlay (Save / Cancel / Esc, Cmd/Ctrl+Enter saves,
  Tab trapped, only a press and release both on the backdrop cancels). `TodoForm`'s
  Description and `TodoEditSheet`'s Notes get an **Open larger** link, and a click into a box
  that already overflows (`overflows()`) opens it too. It lives in `shared/`, imports nothing from
  `crm/` and renders without a portal, because the no-login `/todo` app reaches it through
  `TodoEditSheet` and `bootSplit.test.ts` keeps `react-dom` and CRM code out of that download.
  Its keydown listener is capture-phase on `document` and stops propagation, so Esc closes the
  editor and never the sheet underneath.

- **Model-facing todo pages are compact by default** (landed #374, port of todo-gtd
  `04cbe9e`). `todo_list` accepts `offset` and returns `total` and `next_offset` (null
  at the end). The default limit stays 100, clamped to 1..500. `detail: true` (not
  upstream's `full`) returns the old full rows; `todo_get` stays full. Compact rows
  always keep `source` for the per-row public-capture fence (#204), plus identity,
  status and set optional fields, with `has_notes` instead of note bodies. List and
  count share `_todo_filters`, including ownership, live deals and bring-back rules.
  The count and page are not one snapshot: concurrent writes can change the total,
  and offset paging can repeat or skip rows between calls. The UI keeps its id sweep.

- **Install on your phone (#375)** ports todo-gtd `809a1f8` into the member-visible Personal
  Settings card `InstallAppCard`; `TodoDevicesCard` reuses its phone steps after code creation.
  The shared shell now links the CRM manifest and existing mark PNG as Apple touch icon.
  `todo_web._page()` swaps the manifest href to `/todo/manifest.webmanifest`, so the page keeps
  one manifest and Todos' own launch address. The inline shell listener defers and stashes
  `beforeinstallprompt` for lazy Settings (`appinstalled` clears it), but skips `/todo` and
  `/todo/...`, which have no card and keep Chrome's own banner. No service worker or offline
  mode was added, and `/capture` is unchanged.

- **Sort on Contexts, To Do, Someday and Waiting** (`crm/gtd/TodoSort.tsx`, port of gtd-suite
  `412cce1`). It orders the todos inside a page's groups, never the groups. The choice is kept
  per list in localStorage; Default is the server's order and stores nothing.

- **Notes and list refresh** (gtd-suite port). `NoteLinks` reads the live text in the Save/Cancel
  sheet and the expanded Inbox card. `TodoShell` installs touch, focus, visibility and pageshow
  listeners on both mounts. Return events share a two-second throttle. Each list listener returns
  its own promise so a pull waits only for the reads it started, for at most ten seconds.
  A successful refresh supersedes earlier reads. Undo, key changes and mutation reloads cancel
  older sweeps immediately. Waiting and Delegated share one load. The review clock refreshes
  separately and ignores undo. Shared counts and menus use the latest successful response.
  `refreshGuard.ts` checks for edits and menus at dispatch and on receipt, and tracks writes
  through both API clients. Mark draft controls with `data-hold-refresh` even after blur.
  A filed card carries `data-spent` so a failed reload can recover despite its locked fields.
