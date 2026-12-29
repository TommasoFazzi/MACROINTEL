import Link from 'next/link';
import type { ComponentProps, ReactNode } from 'react';
import { languageOf } from '@/lib/briefing';

interface RowProps extends Omit<ComponentProps<'button'>, 'title' | 'children'> {
  title: string;
  /** Second line, under the title. */
  note?: ReactNode;
  /** Short fact at the end of the row. */
  meta?: ReactNode;
  /** Short fact before the title, such as a date. */
  lead?: ReactNode;
  href?: string;
}

/**
 * The one clickable row of the application. With `href` it is a link (a web address opens the
 * source in a new tab), otherwise a button. Hover and arrow come from shell/app.css.
 */
export default function Row({ title, note, meta, lead, href, className = '', ...button }: RowProps) {
  const content = (
    <>
      {lead}
      <span className="hit-title" lang={languageOf(title)}>
        {title}
        {note && (
          <span lang="en" className="hit-note">
            {note}
          </span>
        )}
      </span>
      {meta && <span className="hit-meta">{meta}</span>}
    </>
  );
  const classes = `hit ${className}`;
  const events = { onPointerEnter: button.onPointerEnter, onFocus: button.onFocus };
  if (!href)
    return (
      <button type="button" className={classes} {...button}>
        {content}
      </button>
    );
  return href.startsWith('/') ? (
    <Link href={href} prefetch={false} className={classes} {...(events as ComponentProps<'a'>)}>
      {content}
    </Link>
  ) : (
    <a href={href} target="_blank" rel="noopener noreferrer" className={classes}>
      {content}
    </a>
  );
}
