'use client';

import { useState } from 'react';
import Row from '@/components/ui/Row';
import { useReportDetail } from '@/hooks/useDashboard';
import { citedArticles } from '@/lib/briefing';
import { plural } from '@/lib/landing/text';
import { REPORT_TYPE_LABEL } from '@/lib/reports';
import { formatDay } from '@/lib/storylines';
import type { BaseReport } from '@/types/dashboard';
import { SourceRow } from './ReportSections';

/** "3 daily briefings" */
export function basisOf(reports: BaseReport[]): string {
  return plural(reports.length, `${REPORT_TYPE_LABEL[reports[0].report_type].toLowerCase()} briefing`);
}

/** The articles one daily cites, under its date. */
function ArticlesOf({ report: { id, report_date } }: { report: BaseReport }) {
  const { report, error } = useReportDetail(id);
  const articles = report ? citedArticles(report) : [];
  return (
    <section className="mt-5">
      <h4 className="font-semibold text-ink">{formatDay(report_date, 'short')}</h4>
      {articles.length > 0 ? (
        <ul className="hits">
          {articles.map((source, i) => (
            <li key={i}>
              <SourceRow source={source} className="!py-2.5 text-[0.9375rem]" />
            </li>
          ))}
        </ul>
      ) : (
        <p className="py-2.5 text-fg-muted">
          {error ? 'These articles could not be loaded.' : report ? 'No article cited.' : 'Loading…'}
        </p>
      )}
    </section>
  );
}

/** What a weekly or a monthly briefing was written from. The articles load when asked for. */
export function BasedOn({ id, reports }: { id: string; reports: BaseReport[] }) {
  const [isOpen, setOpen] = useState(false);
  if (reports.length === 0) return null;
  const dailies = reports.filter((r) => r.report_type === 'daily');
  return (
    <section id={id} className="border-b border-line py-9">
      <h3 className="item mb-2">Built on {basisOf(reports)}</h3>
      <ul className="hits max-w-[72ch]">
        {reports.map((r) => (
          <li key={r.id}>
            <Row
              href={`/dashboard/report/${r.id}`}
              title={r.title ?? `${REPORT_TYPE_LABEL[r.report_type]} briefing`}
              note={formatDay(r.report_date, 'short')}
            />
          </li>
        ))}
      </ul>
      {dailies.length > 0 && (
        <details className="mt-5 max-w-[72ch]" onToggle={(e) => setOpen(e.currentTarget.open)}>
          <summary className="min-h-11 cursor-pointer py-2.5 font-medium text-primary underline-offset-4 hover:underline">
            Articles cited in these briefings
          </summary>
          {isOpen && dailies.map((r) => <ArticlesOf key={r.id} report={r} />)}
        </details>
      )}
    </section>
  );
}
