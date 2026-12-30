'use client';

import { useCurrentEntry } from '@/hooks/useCurrentEntry';

/**
 * `narrow`: beside the briefing on a wide screen, so it needs an entry only below that width.
 * `more`: the end of the label, left out on a phone so that all entries fit.
 */
const SECTIONS: Array<{ id: string; label: string; more?: string; narrow?: boolean }> = [
  { id: 'briefing', label: 'Briefing' },
  { id: 'wider', label: 'Weekly, monthly', narrow: true },
  { id: 'storylines', label: 'Storylines' },
  { id: 'briefings', label: 'Earlier', more: ' briefings' },
];
const IDS = SECTIONS.map((s) => s.id);

/** What the page holds, always in view: the first screen shows only its beginning. */
export default function TodaySections() {
  const current = useCurrentEntry(IDS);
  return (
    <nav
      aria-label="On this page"
      className="sticky top-[var(--bar-h)] z-40 overflow-x-auto border-b border-line bg-background px-4 [scrollbar-width:none] md:px-8"
    >
      <ul className="flex w-max gap-5 text-sm sm:gap-6 sm:text-base">
        {SECTIONS.map(({ id, label, more, narrow }) => {
          const isCurrent = current === id;
          // On a wide screen "Weekly and monthly" is part of the first screen.
          const isCurrentWide = isCurrent || (id === 'briefing' && current === 'wider');
          return (
            <li key={id} className={narrow ? 'lg:hidden' : ''}>
              <a
                href={`#${id}`}
                aria-current={isCurrent ? 'location' : undefined}
                className={`flex min-h-12 items-center whitespace-nowrap border-b-2 font-medium transition-colors duration-instant hover:text-ink ${
                  isCurrent ? 'border-dot text-ink' : 'border-transparent text-fg-muted'
                } ${isCurrentWide ? 'lg:border-dot lg:text-ink' : ''}`}
              >
                {label}
                {more && <span className="hidden whitespace-pre sm:inline">{more}</span>}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
