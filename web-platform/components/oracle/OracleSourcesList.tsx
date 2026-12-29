'use client';

import { useEffect, useRef } from 'react';
import Row from '@/components/ui/Row';
import { webLink } from '@/lib/briefing';
import { formatDay } from '@/lib/storylines';
import type { OracleSource } from '@/types/oracle';

/** Everything cited in the conversation, numbered as in the answers. */
export function OracleSourcesList({ sources, highlighted }: { sources: OracleSource[]; highlighted: number | null }) {
  const highlightRef = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (highlighted !== null) highlightRef.current?.scrollIntoView({ block: 'nearest' });
  }, [highlighted]);

  if (sources.length === 0) {
    return <p className="text-[0.9375rem] text-fg-muted">The sources of each answer will be listed here.</p>;
  }
  return (
    <ul className="hits">
      {sources.map((source, i) => {
        const isReport = source.type === 'REPORT';
        const href = isReport && source.id ? `/dashboard/report/${source.id}` : webLink(source.link);
        const date = source.date_str && /^\d{4}-\d{2}-\d{2}/.test(source.date_str) ? formatDay(source.date_str) : source.date_str;
        const note = [isReport ? 'Briefing' : source.source, date].filter(Boolean).join(', ');
        const isHighlighted = highlighted === i + 1;
        const number = <span className="w-6 shrink-0 text-sm text-fg-muted">{i + 1}</span>;
        const tint = isHighlighted ? 'bg-panel-raised' : '';
        return (
          <li key={i} ref={isHighlighted ? highlightRef : undefined}>
            {href ? (
              <Row href={href} title={source.title} note={note} lead={number} className={`!gap-2 !py-2.5 text-[0.9375rem] ${tint}`} />
            ) : (
              <p className={`-mx-3 flex gap-2 rounded-lg px-3 py-2.5 text-[0.9375rem] leading-snug ${tint}`}>
                {number}
                <span>
                  {source.title}
                  <span className="hit-note">{note}</span>
                </span>
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}
