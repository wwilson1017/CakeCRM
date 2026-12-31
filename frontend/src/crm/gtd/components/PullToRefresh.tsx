// Pull down at the top of a list to reload it. Installed on a phone's home screen the
// app has no browser bar, so without this there is no way to ask for the latest.
import { useEffect, useRef, useState } from 'react';
import { editing } from '../refreshGuard';

/** How far the spinner has to come down (px) for letting go to refresh. */
const TRIGGER = 56;
const MAX = 88;
/** The spinner follows at half the finger's speed, so a pull feels like one. */
const DRAG = 0.5;
/** A quick answer still shows the spinner long enough to be seen. */
const MIN_SPIN_MS = 500;
/** Requests have no timeout of their own: past this a stuck one no longer holds up the next pull. */
const MAX_SPIN_MS = 10_000;

const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** Whether a finger put down on `target` can pull the page: not in a sheet or a bar over
 *  it (they are `fixed`), nor in a box scrolled down, which the pull scrolls back up. */
function canPull(target: EventTarget | null): boolean {
  if (window.scrollY > 0 || editing()) return false;
  for (let el = target instanceof Element ? target : null; el && el !== document.body; el = el.parentElement) {
    if (el.scrollTop > 0 || getComputedStyle(el).position === 'fixed') return false;
  }
  return true;
}

export function PullToRefresh({ onRefresh }: { onRefresh: (quiet?: boolean) => Promise<void> }) {
  const [offset, setOffset] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const onRefreshRef = useRef(onRefresh);
  useEffect(() => {
    onRefreshRef.current = onRefresh;
  });

  useEffect(() => {
    // Focus and visibility often arrive together. Give quick switches between
    // windows two seconds to settle before accepting another return.
    let last = -Infinity;
    const resume = () => {
      if (document.visibilityState !== 'visible' || busy || editing()) return;
      const now = Date.now();
      if (now - last < 2000) return;
      last = now;
      void onRefreshRef.current(true);
    };
    window.addEventListener('focus', resume);
    window.addEventListener('pageshow', resume);
    document.addEventListener('visibilitychange', resume);
    let start: { x: number; y: number } | null = null;
    let pulling = false;
    let pulled = 0;
    let busy = false;
    let gone = false;

    const reset = () => {
      start = null;
      pulling = false;
      pulled = 0;
      setOffset(0);
    };
    const onStart = (e: TouchEvent) => {
      // A second finger is a pinch, not a pull.
      if (e.touches.length > 1) return reset();
      if (busy || !canPull(e.target)) return;
      start = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    };
    const onMove = (e: TouchEvent) => {
      if (!start) return;
      const dx = e.touches[0].clientX - start.x;
      const dy = e.touches[0].clientY - start.y;
      if (!pulling) {
        if (dx === 0 && dy === 0) return;
        // The first move decides: up, sideways, or a scroll already under way is the browser's.
        if (dy <= Math.abs(dx) || !e.cancelable) return reset();
        pulling = true;
      }
      // Keeps the browser's own bounce, and its own pull to refresh, out of it.
      if (e.cancelable) e.preventDefault();
      pulled = Math.min(MAX, Math.max(0, dy * DRAG));
      setOffset(pulled);
    };
    const onEnd = () => {
      const go = pulling && pulled >= TRIGGER && !editing();
      reset();
      if (!go) return;
      busy = true;
      setRefreshing(true);
      void Promise.allSettled([Promise.race([onRefreshRef.current(), wait(MAX_SPIN_MS)]), wait(MIN_SPIN_MS)]).then(
        () => {
          busy = false;
          if (!gone) setRefreshing(false);
        },
      );
    };

    document.addEventListener('touchstart', onStart, { passive: true });
    // Not passive: preventDefault has to work.
    document.addEventListener('touchmove', onMove, { passive: false });
    document.addEventListener('touchend', onEnd);
    document.addEventListener('touchcancel', reset);
    return () => {
      gone = true;
      window.removeEventListener('focus', resume);
      window.removeEventListener('pageshow', resume);
      document.removeEventListener('visibilitychange', resume);
      document.removeEventListener('touchstart', onStart);
      document.removeEventListener('touchmove', onMove);
      document.removeEventListener('touchend', onEnd);
      document.removeEventListener('touchcancel', reset);
    };
  }, []);

  if (!refreshing && offset === 0) return null;
  const ready = refreshing || offset >= TRIGGER;
  return (
    <div className="pointer-events-none fixed inset-x-0 top-[env(safe-area-inset-top,0px)] z-40 flex justify-center">
      <div
        role="status"
        aria-label={refreshing ? 'Refreshing' : ready ? 'Release to refresh' : 'Pull to refresh'}
        className="-mt-10 flex h-10 w-10 items-center justify-center rounded-full border border-line bg-cream shadow-lg"
        style={{ transform: `translateY(${refreshing ? TRIGGER : offset}px)`, opacity: ready ? 1 : offset / TRIGGER }}
      >
        <svg
          viewBox="0 0 24 24"
          className={`h-5 w-5 text-ck-accent-text ${refreshing ? 'animate-spin' : ''}`}
          style={refreshing ? undefined : { transform: `rotate(${offset * 4}deg)` }}
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <path d="M21 12a9 9 0 1 1-6.2-8.56" />
        </svg>
      </div>
    </div>
  );
}
