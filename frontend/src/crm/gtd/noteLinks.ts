/** The web addresses written in a todo's notes, in order, each once.
 *
 *  Notes stay plain text in a textarea (typing in them must not fight with links), so the
 *  addresses are pulled out and shown under the box as links. Only http and https count:
 *  a `javascript:` or `data:` address in notes an AI wrote must never become a link. A
 *  sentence's closing punctuation is not part of the address ("see https://a.com/x."), and
 *  neither are quotes, straight or curly (notes pasted from a phone or written by an AI).
 *  An apostrophe inside a path stays ("/wiki/O'Reilly_Media"): one with a letter or digit after it.
 *  An address typed without its scheme counts when it starts with www. ("www.google.com"),
 *  and opens over https. A bare name ("google.com") does not: "e.g." and "notes.txt" would.
 */
const ADDRESS = /\b(?:https?:\/\/|www\.)[^\s<>"'`“”‘’«»/?#]+(?:[/?#](?:[^\s<>"'`“”‘’«»]|'(?=\w))*)?/gi;
const TRAILING = /[.,;:!?*…]/;
const OPENER: Record<string, string> = { ')': '(', ']': '[', '}': '{' };

export function noteLinks(notes: string): string[] {
  const found: string[] = [];
  for (const match of notes.matchAll(ADDRESS)) {
    const typed = trimEnd(match[0], notes[match.index - 1] === '~');
    const bare = /^www\./i.test(typed);
    const url = bare ? `https://${typed}` : typed;
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') continue;
      // "www.google" or a lone "www." is not an address yet: it needs a name and an ending.
      if (bare && !/^www\.[^.]+\.[^.]+/i.test(parsed.hostname)) continue;
    } catch {
      continue;
    }
    if (!found.includes(url)) found.push(url);
  }
  return found;
}

/** Drop closing punctuation, and a closing bracket the address did not open
 *  ("(https://a.com)" ends at .com, "https://en.wikipedia.org/wiki/Foo_(bar)" keeps its bracket).
 *  A closing _ or ~ can be part of an address, so ~ goes only when one stood before it ("~~https://a.com~~"). */
function trimEnd(url: string, struck: boolean): string {
  // Count each bracket once and walk back from the end, so a long run of closers stays linear.
  const unopened: Record<string, number> = {};
  for (const [close, open] of Object.entries(OPENER)) unopened[close] = count(url, close) - count(url, open);
  let end = url.length;
  while (end > 0) {
    const ch = url[end - 1];
    if (TRAILING.test(ch) || (struck && ch === '~')) end--;
    else if (unopened[ch] > 0) {
      unopened[ch]--;
      end--;
    } else break;
  }
  return url.slice(0, end);
}

const count = (s: string, ch: string) => s.split(ch).length - 1;
