// A write sent when the tab was hidden can still be on its way back, even
// after its editor has closed.
let saving = 0;
let revision = 0;

// Even a save that finished before an older read answered makes that read stale.
export const saveRevision = () => revision;
/** Requests have no timeout of their own: past this a stuck save no longer holds up a refresh. */
const MAX_SAVE_MS = 10_000;
export function trackSave<T>(write: Promise<T>) {
  revision++;
  saving++;
  let counted = true;
  const done = () => {
    if (counted) saving--;
    counted = false;
  };
  const timer = setTimeout(done, MAX_SAVE_MS);
  return write.finally(() => {
    clearTimeout(timer);
    done();
  });
}

// Check again when a pull's or a return's read answers: an edit can start while it is away.
export function editing() {
  if (saving) return true;
  const spent = (el: Element | null) => !!el?.closest('[data-spent]');
  const focused = document.activeElement;
  const el = spent(focused) ? null : focused;
  if (el instanceof HTMLInputElement && el.type !== 'checkbox' && el.value !== '') return true;
  if (el instanceof HTMLTextAreaElement || (el instanceof HTMLElement && el.isContentEditable)) return true;
  // Native pickers may be open when focus returns. Older browsers expose only focus.
  if (el instanceof HTMLSelectElement
    && (!globalThis.CSS?.supports('selector(select:open)') || el.matches(':open'))) return true;
  // Scope permanent controls to Todo. The surrounding CRM can have its own
  // textareas. The Inbox notes box marks its drafts on the card instead.
  const holds = '[data-hold-refresh], [data-todo-shell] textarea:not([data-triage-notes]), '
    + '[data-todo-shell] [aria-expanded="true"]';
  return [...document.querySelectorAll(holds)].some(e => !spent(e));
}
