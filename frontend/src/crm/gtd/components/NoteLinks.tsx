import { useMemo } from 'react';
import { noteLinks } from '../noteLinks';

/** The links in a todo's notes, under the notes box: one tap opens each in a new tab.
 *  Nothing shows when the notes hold no web address. */
export function NoteLinks({ notes }: { notes: string }) {
  const links = useMemo(() => noteLinks(notes), [notes]);
  if (links.length === 0) return null;
  return (
    <ul className="mt-1.5 space-y-1 text-sm" aria-label="Links in the notes">
      {links.map((url) => (
        <li key={url} className="truncate">
          <a
            href={url}
            title={url}
            target="_blank"
            rel="noopener noreferrer"
            className="text-ck-accent-text underline underline-offset-2 hover:text-charcoal"
          >
            {url.replace(/^https?:\/\//i, '')}
          </a>
        </li>
      ))}
    </ul>
  );
}
