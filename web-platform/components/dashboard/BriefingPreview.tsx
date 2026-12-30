'use client';

import HoverLink from '@/components/ui/HoverLink';
import { useMemo } from 'react';
import Row from '@/components/ui/Row';
import { Skeleton } from '@/components/ui/skeleton';
import { useReportDetail } from '@/hooks/useDashboard';
import { cleanTitle, developmentName, readBriefing, shorten } from '@/lib/briefing';
import { REPORT_TYPE_LABEL } from '@/lib/reports';
import { formatDay } from '@/lib/storylines';
import type { ReportListItem } from '@/types/dashboard';

const PARTS_SHOWN = 5;

/** What a past briefing is about, without leaving the page. */
export default function BriefingPreview({ item }: { item: ReportListItem }) {
  const { report, error } = useReportDetail(item.id);
  const briefing = useMemo(() => (report ? readBriefing(report) : null), [report]);
  const href = `/dashboard/report/${item.id}`;
  const parts = briefing?.developments.length
    ? briefing.developments.map((d) => ({ id: d.id, title: shorten(developmentName(d), 120), topic: d.topic }))
    : briefing?.sections.map((s, i) => ({ id: `s${i}`, title: cleanTitle(s.title), topic: undefined }));

  return (
    <article key={item.id} aria-label="Preview" className="rise rounded-xl bg-panel p-6">
      <p className="text-sm text-fg-muted">
        {REPORT_TYPE_LABEL[item.report_type]} briefing, {formatDay(item.report_date, 'long')}
      </p>
      <h3 className="item mt-1">{item.title || 'Untitled briefing'}</h3>
      {parts ? (
        <ul className="hits mt-3">
          {parts.slice(0, PARTS_SHOWN).map((part) => (
            <li key={part.id}>
              <Row href={`${href}#${part.id}`} title={part.title} note={part.topic} className="!py-2.5 text-[0.9375rem]" />
            </li>
          ))}
        </ul>
      ) : error ? (
        <p className="mt-3 text-fg-muted">The preview could not be loaded.</p>
      ) : (
        <div className="mt-4 space-y-3">
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} className="h-10" />
          ))}
        </div>
      )}
      <HoverLink href={href} className="action action-quiet mt-4">
        Read this briefing
      </HoverLink>
    </article>
  );
}
