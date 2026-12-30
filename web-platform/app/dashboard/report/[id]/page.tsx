'use client';

import Link from 'next/link';
import { use, useCallback, useEffect, useMemo, useState } from 'react';
import { ErrorState } from '@/components/dashboard';
import { DayStepper, KeepReading, useNeighbours } from '@/components/report/BriefingNeighbours';
import CompareBriefing from '@/components/report/CompareBriefing';
import MarketStrip from '@/components/report/MarketStrip';
import { basisOf, BasedOn } from '@/components/report/BasedOn';
import { CitedArticles, DevelopmentArticle, TextSection, TrackedStorylines } from '@/components/report/ReportSections';
import { AppShell } from '@/components/shell';
import { Skeleton } from '@/components/ui/skeleton';
import { useReportDetail } from '@/hooks/useDashboard';
import { useScrollToHash } from '@/hooks/useScrollToHash';
import { useGraphNetwork } from '@/hooks/useStories';
import { citedArticles, cleanTitle, developmentName, readBriefing, shorten, splitFirstSentence, type Briefing } from '@/lib/briefing';
import { plural } from '@/lib/landing/text';
import { REPORT_TYPE_LABEL } from '@/lib/reports';
import { formatDay } from '@/lib/storylines';
import type { ApiError, ReportDetail } from '@/types/dashboard';

interface IndexGroup {
  title: string;
  entries: Array<{ id: string; label: string }>;
}

function indexOf(briefing: Briefing, citedCount: number, hasBasis: boolean): IndexGroup[] {
  const groups: IndexGroup[] = [];
  for (const d of briefing.developments) {
    if (groups.at(-1)?.title !== d.topic) groups.push({ title: d.topic, entries: [] });
    groups.at(-1)!.entries.push({ id: d.id, label: shorten(developmentName(d), 58) });
  }
  const rest = [
    ...briefing.sections.map((s, i) => ({ id: `s${i}`, label: cleanTitle(s.title) })),
    ...(briefing.tracked.length ? [{ id: 'storylines', label: 'Storylines to follow' }] : []),
    ...(citedCount ? [{ id: 'sources', label: 'Articles cited' }] : []),
    ...(hasBasis ? [{ id: 'basis', label: 'Briefings behind it' }] : []),
    { id: 'compare', label: 'Compare' },
  ];
  groups.push({ title: briefing.developments.length ? 'What it could mean' : 'In this briefing', entries: rest });
  return groups;
}

/** The entry being read: the last one whose start has passed the upper third of the window. */
function useCurrentEntry(ids: string[]): string {
  const [current, setCurrent] = useState(ids[0]);
  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const passed = ids.filter((id) => {
        const element = document.getElementById(id);
        return element && element.getBoundingClientRect().top < window.innerHeight * 0.35;
      });
      setCurrent(passed.at(-1) ?? ids[0]);
    };
    const onScroll = () => {
      frame ||= requestAnimationFrame(update);
    };
    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      cancelAnimationFrame(frame);
    };
  }, [ids]);
  return current;
}

function BriefingIndex({ groups }: { groups: IndexGroup[] }) {
  const ids = useMemo(() => groups.flatMap((g) => g.entries.map((e) => e.id)), [groups]);
  const current = useCurrentEntry(ids);
  return (
    <nav
      aria-label="In this briefing"
      className="sticky top-[calc(var(--bar-h)+1.5rem)] hidden max-h-[calc(100dvh-var(--bar-h)-3rem)] self-start overflow-y-auto pb-4 text-sm lg:block"
    >
      {groups.map((group) => (
        <div key={group.title} className="[&:not(:first-child)]:mt-4">
          <p className="mb-1 text-[0.9375rem] font-bold text-ink">{group.title}</p>
          <ul>
            {group.entries.map(({ id, label }) => (
              <li key={id}>
                <a
                  href={`#${id}`}
                  aria-current={current === id ? 'location' : undefined}
                  className={`relative block rounded-md py-1.5 pl-4 pr-2 leading-snug transition-colors duration-instant hover:bg-panel-raised hover:text-ink ${
                    current === id
                      ? 'font-medium text-ink before:absolute before:left-0.5 before:top-[0.8rem] before:h-[7px] before:w-[7px] before:rounded-full before:bg-dot'
                      : 'text-fg-muted'
                  }`}
                >
                  {label}
                </a>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function BriefingView({ report }: { report: ReportDetail }) {
  const briefing = useMemo(() => readBriefing(report), [report]);
  const cited = useMemo(() => citedArticles(report), [report]);
  const groups = useMemo(() => indexOf(briefing, cited.length, report.based_on.length > 0), [briefing, cited, report]);
  const { graph } = useGraphNetwork();
  const byTitle = useMemo(() => new Map(graph?.nodes.map((n) => [n.title.toLowerCase(), n])), [graph]);
  const storylineByTitle = useCallback((title: string) => byTitle.get(title.toLowerCase()), [byTitle]);

  useScrollToHash(true);

  const type = REPORT_TYPE_LABEL[report.report_type];
  const neighbours = useNeighbours(report);
  const [opening, rest] = splitFirstSentence(briefing.summary);
  const hasNews = briefing.developments.length > 0;
  return (
    <>
      <div aria-hidden className="read-progress" />
      <MarketStrip macro={briefing.macro} />
      <div className="rings">
        <main className="mx-auto max-w-[78rem] px-4 pb-16 pt-6 md:px-8">
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
            <nav aria-label="Where you are" className="flex gap-2.5 text-[0.9375rem] text-fg-muted">
              <Link href="/dashboard" className="font-medium text-primary underline-offset-4 hover:underline">
                Today
              </Link>
              <span aria-hidden>/</span>
              <Link href="/dashboard#briefings" className="font-medium text-primary underline-offset-4 hover:underline">
                Briefings
              </Link>
              <span aria-hidden>/</span>
              <span aria-current="page">{type}</span>
            </nav>
            <DayStepper {...neighbours} />
          </div>
          <header
            className={`rise grid items-start gap-x-14 gap-y-5 border-b border-line pb-10 pt-6 ${
              briefing.summary ? 'lg:grid-cols-[minmax(0,6fr)_minmax(0,5fr)]' : ''
            }`}
          >
            <div>
              <p className="text-fg-muted">
                <time dateTime={report.report_date}>{formatDay(report.report_date, 'long')}</time>
                {cited.length > 0 && `, ${plural(cited.length, 'article')} cited`}
                {report.based_on.length > 0 && `, built on ${basisOf(report.based_on)}`}
              </p>
              <h1 className="page-title mt-2">{report.content.title || `${type} briefing`}</h1>
            </div>
            {briefing.summary && (
              <div>
                <p className="lead">{opening}</p>
                {rest && <p className="mt-3 leading-[1.65]">{rest}</p>}
              </div>
            )}
          </header>

          <div className="mt-8 grid gap-x-12 lg:grid-cols-[13rem_minmax(0,1fr)]">
            <BriefingIndex groups={groups} />
            <div>
              {hasNews && <h2 className="part mb-6">What happened</h2>}
              {briefing.developments.map((d) => (
                <DevelopmentArticle key={d.id} development={d} sources={report.sources} storylineByTitle={storylineByTitle} />
              ))}
              {hasNews && <h2 className="part mt-14">What it could mean</h2>}
              {briefing.sections.map((section, i) => (
                <TextSection key={i} id={`s${i}`} section={section} sources={report.sources} />
              ))}
              {/\bP30\b/.test(report.content.full_text) && (
                <p className="context mt-6 max-w-[68ch] text-[0.9375rem]">
                  <strong className="font-semibold text-ink">What P30 means.</strong> Where today&apos;s value sits within its last 30
                  days: 0 is the lowest, 100 the highest.
                </p>
              )}
              {briefing.tracked.length > 0 && (
                <TrackedStorylines id="storylines" tracked={briefing.tracked} storylineByTitle={storylineByTitle} />
              )}
              <CitedArticles id="sources" articles={cited} />
              <BasedOn id="basis" reports={report.based_on} />
              <CompareBriefing id="compare" report={report} />
              <KeepReading {...neighbours} />
              <p className="mt-9 text-sm text-fg-muted">Written automatically. Check the {report.based_on.length > 0 ? 'briefings above and their articles' : 'cited articles'} before you rely on a figure.</p>
            </div>
          </div>
        </main>
      </div>
    </>
  );
}

export default function ReportPage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number(use(params).id);
  const { report, error } = useReportDetail(Number.isInteger(id) ? id : null);
  const apiError = error as ApiError | undefined;

  return (
    <AppShell>
      {report ? (
        <BriefingView key={report.id} report={report} />
      ) : apiError || !Number.isInteger(id) ? (
        <main>
          <ErrorState
            type={apiError?.isOffline ? 'offline' : 'server'}
            message={!apiError || apiError.status === 404 ? 'This briefing does not exist.' : undefined}
          />
        </main>
      ) : (
        <main role="status" aria-label="Loading the briefing" className="mx-auto max-w-[78rem] space-y-6 px-4 py-12 md:px-8">
          <Skeleton className="h-5 w-56" />
          <Skeleton className="h-24 max-w-2xl" />
          <Skeleton className="h-96" />
        </main>
      )}
    </AppShell>
  );
}
