'use client';

import { useState } from 'react';
import Row from '@/components/ui/Row';
import { Skeleton } from '@/components/ui/skeleton';
import { useReportCompare, useReports } from '@/hooks/useDashboard';
import { formatDay } from '@/lib/storylines';
import type { ReportDetail } from '@/types/dashboard';
import { ComparisonDelta } from './ComparisonDelta';

/** What changed since another briefing of the same type, worked out on request. */
export default function CompareBriefing({ id, report }: { id: string; report: ReportDetail }) {
  const [otherId, setOtherId] = useState<number | null>(null);
  const { reports } = useReports(1, 50, report.report_type);
  const { comparison, isLoading, error } = useReportCompare(report.id, otherId);
  const others = reports?.filter((r) => r.id !== report.id) ?? [];
  const other = others.find((r) => r.id === otherId);

  return (
    <section id={id} className="py-9">
      <h3 className="item">Compare with another briefing</h3>
      <label className="mt-3 block max-w-[68ch]">
        <span className="label-sm mb-1.5 block">See what changed between this one and:</span>
        <select
          value={otherId ?? ''}
          onChange={(e) => setOtherId(Number(e.target.value) || null)}
          className="field"
          disabled={others.length === 0}
        >
          <option value="">Choose a briefing</option>
          {others.map((r) => (
            <option key={r.id} value={r.id}>
              {formatDay(r.report_date)}: {r.title || 'Untitled'}
            </option>
          ))}
        </select>
      </label>
      <div aria-live="polite" className="mt-6">
        {isLoading && (
          <div className="max-w-[68ch] space-y-3">
            <p className="text-fg-muted">Comparing the two briefings. This can take a few seconds.</p>
            <Skeleton className="h-24" />
          </div>
        )}
        {error && <p>The comparison could not be made. Choose another briefing or try again later.</p>}
        {comparison && <ComparisonDelta delta={comparison.delta} />}
      </div>
      {other && (
        <div className="mt-5 max-w-[68ch]">
          <Row href={`/dashboard/report/${other.id}`} title={other.title || 'Open that briefing'} note={formatDay(other.report_date)} />
        </div>
      )}
    </section>
  );
}
