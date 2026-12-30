'use client';

import { ChevronLeft, ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { daysOfMonth, monthName, shiftMonth } from '@/lib/reports';
import { formatDay } from '@/lib/storylines';
import type { ReportListItem } from '@/types/dashboard';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

interface BriefingCalendarProps {
  /** YYYY-MM */
  month: string;
  first: string;
  last: string;
  briefings: ReportListItem[];
  selectedId: number | undefined;
  onMonth: (month: string) => void;
  onPoint: (item: ReportListItem) => void;
}

/** One month: days with a daily briefing are links, the others are only there to keep the shape. */
export default function BriefingCalendar({ month, first, last, briefings, selectedId, onMonth, onPoint }: BriefingCalendarProps) {
  const daily = new Map(briefings.filter((b) => b.report_type === 'daily').map((b) => [b.report_date.slice(0, 10), b]));
  const step = 'grid h-10 w-10 place-items-center rounded-lg text-fg-muted transition-colors duration-instant hover:bg-panel-raised hover:text-ink disabled:opacity-30 disabled:hover:bg-transparent';
  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <button type="button" aria-label="Month before" className={step} disabled={month <= first} onClick={() => onMonth(shiftMonth(month, -1))}>
          <ChevronLeft aria-hidden className="h-5 w-5" />
        </button>
        <p aria-live="polite" className="font-semibold text-ink">
          {monthName(month)}
        </p>
        <button type="button" aria-label="Month after" className={step} disabled={month >= last} onClick={() => onMonth(shiftMonth(month, 1))}>
          <ChevronRight aria-hidden className="h-5 w-5" />
        </button>
      </div>
      <div aria-hidden className="grid grid-cols-7 pb-1 text-center text-[0.8125rem] text-fg-muted">
        {WEEKDAYS.map((d) => (
          <span key={d}>{d}</span>
        ))}
      </div>
      <ul className="grid grid-cols-7 gap-1">
        {daysOfMonth(month).map((day, i) => {
          const item = day && daily.get(day);
          const number = day && Number(day.slice(8));
          return (
            <li key={day ?? `gap${i}`} aria-hidden={!item || undefined}>
              {item ? (
                <Link
                  href={`/dashboard/report/${item.id}`}
                  prefetch={false}
                  aria-label={`${formatDay(day)}: ${item.title}`}
                  onPointerEnter={(e) => e.pointerType === 'mouse' && onPoint(item)}
                  onFocus={() => onPoint(item)}
                  className={`grid h-11 place-items-center rounded-lg text-[0.9375rem] font-semibold transition-colors duration-instant ${
                    item.id === selectedId ? 'bg-dot text-on-accent' : 'bg-panel text-ink hover:bg-panel-raised'
                  }`}
                >
                  {number}
                </Link>
              ) : (
                <span className="grid h-11 place-items-center text-[0.9375rem] text-fg-subtle opacity-60">{number}</span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
