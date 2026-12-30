'use client';

import HoverLink from '@/components/ui/HoverLink';
import { useRouter } from 'next/navigation';
import { useMemo } from 'react';
import { ErrorState, ReportArchive, TodayLead, TodaySections } from '@/components/dashboard';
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

function RowSkeletons() {
  return (
    <div className="space-y-3">
      {Array.from({ length: STORYLINES_SHOWN }, (_, i) => (
        <Skeleton key={i} className="h-14" />
      ))}
    </div>
  );
}

/** Home of the application: the day's briefing beside the longer view, the storylines that moved, then the archive. */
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
      <TodaySections />
      <main>
        <div className="grid lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <div id="briefing" className="scroll-mt-12">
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
          </div>
          <section
            id="wider"
            aria-labelledby="wider-title"
            className="scroll-mt-12 border-t border-line bg-panel px-4 py-8 md:px-8 lg:border-l lg:border-t-0 lg:py-10"
          >
            <h2 id="wider-title" className="item">
              Weekly and monthly
            </h2>
            <p className="mb-3 mt-1 text-fg-muted">The same events over a longer time.</p>
            {widerLoading ? (
              <RowSkeletons />
            ) : wider.length === 0 ? (
              <p className="text-fg-muted">No weekly or monthly briefing yet.</p>
            ) : (
              <ul className="hits">
                {wider.map((r) => (
                  <li key={r.id}>
                    <Row
                      href={`/dashboard/report/${r.id}`}
                      title={r.title || 'Untitled briefing'}
                      note={`${REPORT_TYPE_LABEL[r.report_type]}, ${formatDay(r.report_date)}`}
                    />
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <section id="storylines" aria-labelledby="storylines-title" className="scroll-mt-12 border-t border-line">
          <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4 px-4 pb-6 pt-10 md:px-8">
            <div>
              <h2 id="storylines-title" className="part">
                Storylines
              </h2>
              <p className="mt-1.5 text-fg-muted">
                The most followed, {updatedToday ? 'updated today' : 'from the latest updates'}. In orange on the map.
              </p>
            </div>
            <HoverLink href="/stories" className="action action-quiet">
              Explore the map
            </HoverLink>
          </div>
          <div className="grid border-t border-line lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            <div className="px-4 py-5 md:px-8">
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
                <RowSkeletons />
              )}
            </div>
            <div className="relative h-[23.75rem] overflow-hidden border-t border-line bg-panel lg:h-[34rem] lg:border-l lg:border-t-0">
              {graph && (
                <StorylineMap
                  graph={graph}
                  lit={lit}
                  label="Map of all storylines, with the listed ones marked."
                  onPick={(id) => router.push(storylineHref(id))}
                  onTheme={(id) => router.push(`/stories?theme=${id}`)}
                />
              )}
              {graphError && !graph && <p className="p-8 text-fg-muted">The map could not be loaded.</p>}
            </div>
          </div>
        </section>
        {latest && all && (
          <ReportArchive latest={latest} total={all.total} isPageReady={!widerLoading && !!report && !!(graph || graphError)} />
        )}
      </main>
    </AppShell>
  );
}
