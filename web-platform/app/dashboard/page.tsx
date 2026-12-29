'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo } from 'react';
import { ErrorState, ReportArchive, TodayLead } from '@/components/dashboard';
import MarketStrip from '@/components/report/MarketStrip';
import { AppShell } from '@/components/shell';
import StorylineLink from '@/components/storylines/StorylineLink';
import StorylineMap from '@/components/storylines/StorylineMap';
import Row from '@/components/ui/Row';
import { Skeleton } from '@/components/ui/skeleton';
import { useReportDetail, useReports } from '@/hooks/useDashboard';
import { useGraphNetwork } from '@/hooks/useStories';
import { readBriefing } from '@/lib/briefing';
import { REPORT_TYPE_LABEL } from '@/lib/reports';
import { byAttention, daysBetween, formatDay, storylineHref } from '@/lib/storylines';
import type { ApiError } from '@/types/dashboard';
import type { StorylineNode } from '@/types/stories';

const STORYLINES_SHOWN = 5;

/** The most followed storylines among those that moved on the latest day with news. */
function latestStorylines(nodes: StorylineNode[]): StorylineNode[] {
  const lastDay = nodes.reduce((day, n) => ((n.last_update ?? '') > day ? n.last_update! : day), '').slice(0, 10);
  return nodes
    .filter((n) => lastDay && n.last_update?.startsWith(lastDay))
    .sort(byAttention)
    .slice(0, STORYLINES_SHOWN);
}

/** Home of the application: the day's briefing, what moved, the longer view, then the archive. */
export default function DashboardPage() {
  const router = useRouter();
  const { reports, error, isLoading, refresh } = useReports(1, 1, 'daily');
  const latest = reports?.[0];
  const latestId = latest?.id ?? null;
  const { reports: weekly, isLoading: weeklyLoading } = useReports(1, 3, 'weekly');
  const { reports: monthly, isLoading: monthlyLoading } = useReports(1, 2, 'recap');
  const wider = [...(weekly ?? []), ...(monthly ?? [])];
  const widerLoading = weeklyLoading || monthlyLoading;
  const { pagination: all } = useReports(1, 1);
  const { report, error: reportError } = useReportDetail(latestId);
  const briefing = useMemo(() => (report ? readBriefing(report) : null), [report]);

  const { graph, generatedAt, error: graphError } = useGraphNetwork();
  const moving = useMemo(() => latestStorylines(graph?.nodes ?? []), [graph]);
  const lit = useMemo(() => new Set(moving.map((n) => n.id)), [moving]);
  const updatedToday =
    !!moving[0]?.last_update && !!generatedAt && daysBetween(moving[0].last_update, generatedAt) === 0;
  const movingTitle = updatedToday ? 'Updated today' : 'Latest updates';

  const apiError = (error ?? reportError) as ApiError | undefined;
  if (apiError && !report) {
    return (
      <AppShell>
        <main>
          <ErrorState type={apiError.isOffline ? 'offline' : 'server'} onRetry={() => refresh()} />
        </main>
      </AppShell>
    );
  }

  return (
    <AppShell>
      <MarketStrip macro={briefing?.macro ?? null} />
      <main>
        <div className="grid lg:min-h-[calc(100dvh-13rem)] lg:grid-cols-2">
          {report && briefing ? (
            <TodayLead report={report} briefing={briefing} />
          ) : (
            <div role="status" aria-label="Loading the latest briefing" className="space-y-4 px-4 py-10 md:px-8">
              {isLoading || latestId ? (
                <>
                  <Skeleton className="h-5 w-48" />
                  <Skeleton className="h-24 max-w-xl" />
                  <Skeleton className="h-64 max-w-2xl" />
                </>
              ) : (
                <p className="text-fg-muted">No briefing yet.</p>
              )}
            </div>
          )}
          <section
            aria-label="Map of storylines"
            className="relative h-[23.75rem] overflow-hidden border-t border-line bg-panel lg:h-auto lg:border-l lg:border-t-0"
          >
            {graph && (
              <StorylineMap
                graph={graph}
                lit={lit}
                label="Map of all storylines, with the most followed of the latest updates marked. The same ones are listed below."
                onPick={(id) => router.push(storylineHref(id))}
                onTheme={(id) => router.push(`/stories?theme=${id}`)}
              />
            )}
            {graphError && !graph && <p className="p-8 text-fg-muted">The map could not be loaded.</p>}
            <div className="absolute inset-x-4 bottom-4 flex items-center justify-between gap-4 md:inset-x-7 md:bottom-5">
              <p className="text-sm text-fg-muted md:text-base">
                In orange: most followed, {updatedToday ? 'updated today' : 'latest updates'}
              </p>
              <Link href="/stories" className="action action-quiet shrink-0">
                Explore the map
              </Link>
            </div>
          </section>
        </div>

        <div className="grid border-t border-line lg:grid-cols-2">
          <section aria-labelledby="moving" className="px-4 py-10 md:px-8 lg:pr-12">
            <h2 id="moving" className="part mb-3">
              {movingTitle}
            </h2>
            {graph ? (
              <ul className="hits">
                {moving.map((n) => (
                  <li key={n.id}>
                    <StorylineLink node={n} note={`${n.community_name ?? 'Storyline'}, ${n.article_count} articles`} />
                  </li>
                ))}
              </ul>
            ) : graphError ? (
              <p className="text-fg-muted">The storylines could not be loaded.</p>
            ) : (
              <div className="space-y-3">
                {Array.from({ length: STORYLINES_SHOWN }, (_, i) => (
                  <Skeleton key={i} className="h-14" />
                ))}
              </div>
            )}
          </section>
          <section aria-labelledby="wider" className="border-t border-line px-4 py-10 md:px-8 lg:border-l lg:border-t-0 lg:pl-12">
            <h2 id="wider" className="part mb-3">
              The wider view
            </h2>
            {widerLoading ? (
              <div className="space-y-3">
                {Array.from({ length: STORYLINES_SHOWN }, (_, i) => (
                  <Skeleton key={i} className="h-14" />
                ))}
              </div>
            ) : wider.length === 0 ? (
              <p className="text-fg-muted">No weekly or monthly briefing yet.</p>
            ) : (
              <ul className="hits">
                {wider.map((r) => (
                  <li key={r.id}>
                    <Row
                      href={`/dashboard/report/${r.id}`}
                      title={r.title || 'Untitled briefing'}
                      note={`${REPORT_TYPE_LABEL[r.report_type]} briefing, ${formatDay(r.report_date)}`}
                    />
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
        {latest && all && (
          <ReportArchive latest={latest} total={all.total} isPageReady={!widerLoading && !!report && !!(graph || graphError)} />
        )}
      </main>
    </AppShell>
  );
}
