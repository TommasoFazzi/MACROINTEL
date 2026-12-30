'use client';

import { useEffect, useRef, useState } from 'react';
import Row from '@/components/ui/Row';
import { Skeleton } from '@/components/ui/skeleton';
import { useReports, useReportsBetween } from '@/hooks/useDashboard';
import { useScrollToHash } from '@/hooks/useScrollToHash';
import { monthRange, REPORT_TYPE_LABEL } from '@/lib/reports';
import { formatDay } from '@/lib/storylines';
import type { ReportListItem } from '@/types/dashboard';
import BriefingCalendar from './BriefingCalendar';
import BriefingPreview from './BriefingPreview';
import ErrorState from './ErrorState';

const POINT_DELAY_MS = 140;

interface ReportArchiveProps {
  latest: ReportListItem;
  total: number;
  /** What stands above has its final height. */
  isPageReady: boolean;
}

/**
 * Earlier briefings by month: calendar, titles, and a preview of the one pointed at. Everything
 * is also a plain link, so on a phone (no preview) a tap opens the briefing.
 */
export default function ReportArchive({ latest, total, isPageReady }: ReportArchiveProps) {
  const lastMonth = latest.report_date.slice(0, 7);
  const [month, setMonth] = useState(lastMonth);
  const [pointed, setPointed] = useState<ReportListItem | null>(null);
  const { reports, error, isLoading, refresh } = useReportsBetween(...monthRange(month));
  // The list is newest first: its last page of one is the oldest briefing.
  const { reports: oldest } = useReports(total, 1);
  const firstMonth = oldest?.at(-1)?.report_date.slice(0, 7) ?? '2000-01';

  const earlier = reports?.filter((r) => r.id !== latest.id) ?? [];
  const selected = earlier.find((r) => r.id === pointed?.id) ?? earlier[0];

  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  useScrollToHash(isPageReady && reports !== undefined);
  const point = (item: ReportListItem) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setPointed(item), POINT_DELAY_MS);
  };

  return (
    <section id="briefings" aria-labelledby="archive" className="min-h-[var(--app-h)] scroll-mt-12 border-t border-line px-4 py-10 md:px-8">
      <h2 id="archive" className="part">
        Earlier briefings
      </h2>
      <p className="mt-1.5 text-fg-muted">Choose a day or a title<span className="hidden xl:inline">; point at one to see what it was about</span>.</p>
      <div className="mt-6 grid gap-x-12 gap-y-8 lg:grid-cols-[21rem_minmax(0,1fr)] xl:grid-cols-[21rem_minmax(0,1fr)_minmax(0,1.05fr)]">
        <BriefingCalendar
          month={month}
          first={firstMonth}
          last={lastMonth}
          briefings={reports ?? []}
          selectedId={selected?.id}
          onMonth={setMonth}
          onPoint={point}
        />
        <div className="relative lg:max-h-[27rem] lg:overflow-y-auto lg:pl-3 lg:pr-5" aria-busy={isLoading}>
          {error && !reports ? (
            <ErrorState type="partial" message="The briefings could not be loaded." onRetry={() => refresh()} />
          ) : !reports ? (
            <div className="space-y-3">
              {Array.from({ length: 6 }, (_, i) => (
                <Skeleton key={i} className="h-12" />
              ))}
            </div>
          ) : earlier.length === 0 ? (
            <p className="text-fg-muted">No other briefings this month.</p>
          ) : (
            <ul className="hits">
              {earlier.map((r) => (
                <li key={r.id}>
                  <Row
                    href={`/dashboard/report/${r.id}`}
                    lead={
                      <time dateTime={r.report_date} className="w-12 shrink-0 text-sm text-fg-muted">
                        {formatDay(r.report_date, 'short')}
                      </time>
                    }
                    title={r.title || 'Untitled briefing'}
                    note={r.report_type === 'daily' ? undefined : `${REPORT_TYPE_LABEL[r.report_type]} briefing`}
                    onPointerEnter={(e) => e.pointerType === 'mouse' && point(r)}
                    onFocus={() => point(r)}
                    className={r.id === selected?.id ? 'xl:bg-panel' : ''}
                  />
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="hidden xl:block">{selected && <BriefingPreview key={selected.id} item={selected} />}</div>
      </div>
    </section>
  );
}
