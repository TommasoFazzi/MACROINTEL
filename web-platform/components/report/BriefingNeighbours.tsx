'use client';

import HoverLink from '@/components/ui/HoverLink';
import { useReportsBetween } from '@/hooks/useDashboard';
import { shiftDay } from '@/lib/reports';
import { formatDay } from '@/lib/storylines';
import type { ReportDetail, ReportListItem } from '@/types/dashboard';

const REACH_DAYS = 45; // enough for the next monthly briefing and for an outage of a few weeks

/** The briefings of the same type just before and just after this one. */
export function useNeighbours(report: ReportDetail): { before?: ReportListItem; after?: ReportListItem } {
  const day = report.report_date.slice(0, 10);
  const { reports } = useReportsBetween(shiftDay(day, -REACH_DAYS), shiftDay(day, REACH_DAYS), report.report_type);
  const others = (reports ?? []).filter((r) => r.id !== report.id);
  return {
    before: others.find((r) => r.report_date.slice(0, 10) < day), // newest first
    after: others.findLast((r) => r.report_date.slice(0, 10) > day),
  };
}

type Neighbours = ReturnType<typeof useNeighbours>;

/** Small pair for the top of the page. */
export function DayStepper({ before, after }: Neighbours) {
  const link = 'action action-quiet !min-h-10 !px-3.5 text-[0.9375rem]';
  return (
    <nav aria-label="Other briefings" className="flex gap-2">
      {before && (
        <HoverLink href={`/dashboard/report/${before.id}`} className={link} title={before.title ?? undefined}>
          <span aria-hidden>‹</span> {formatDay(before.report_date, 'short')}
        </HoverLink>
      )}
      {after && (
        <HoverLink href={`/dashboard/report/${after.id}`} className={link} title={after.title ?? undefined}>
          {formatDay(after.report_date, 'short')} <span aria-hidden>›</span>
        </HoverLink>
      )}
    </nav>
  );
}

/** Large pair for the end of the page, with titles. */
export function KeepReading({ before, after }: Neighbours) {
  if (!before && !after) return null;
  return (
    <nav aria-label="Keep reading" className="grid gap-4 border-t border-line pt-9 md:grid-cols-2">
      {[
        { item: before, label: 'The one before' },
        { item: after, label: 'The one after' },
      ].map(
        ({ item, label }) =>
          item && (
            <HoverLink
              key={label}
              href={`/dashboard/report/${item.id}`}
              className={`group rounded-xl bg-panel p-5 transition-colors duration-fast hover:bg-panel-raised ${
                item === after ? 'md:col-start-2 md:text-right' : ''
              }`}
            >
              <span className="text-sm text-fg-muted">
                {label}, {formatDay(item.report_date)}
              </span>
              <span className="mt-1 block text-lg font-bold leading-snug text-ink">{item.title || 'Untitled briefing'}</span>
            </HoverLink>
          )
      )}
    </nav>
  );
}
