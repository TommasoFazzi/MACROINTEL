'use client';

import { ChevronDown, X } from 'lucide-react';
import Emphasis from '@/components/ui/Emphasis';
import Row from '@/components/ui/Row';
import { Skeleton } from '@/components/ui/skeleton';
import { useStorylineDetail } from '@/hooks/useStories';
import { languageOf, webLink } from '@/lib/briefing';
import { daysBetween, formatDay, summaryPoints } from '@/lib/storylines';
import type { StorylineNode } from '@/types/stories';

const ARTICLES_SHOWN = 5;

interface StorylineCardProps {
  id: number;
  /** Position in the path, from 1. */
  step: number;
  expanded: boolean;
  /** The one the map is centred on. */
  current: boolean;
  /** What the map already knows, shown while the rest loads. */
  preview?: StorylineNode;
  connectionCount: number;
  now: string | undefined;
  onSelect: () => void;
  onClose: () => void;
}

function Facts({ node, connections, now }: { node: StorylineNode; connections: number; now: string | undefined }) {
  const days = node.start_date && now ? Math.max(1, daysBetween(node.start_date, now)) : null;
  const facts: Array<[string, string]> = [
    [node.article_count.toLocaleString('en-GB'), node.article_count === 1 ? 'article' : 'articles'],
  ];
  if (days) facts.push([String(days), days === 1 ? 'day followed' : 'days followed']);
  facts.push(
    connections > 0
      ? [String(connections), connections === 1 ? 'connection' : 'connections']
      : [formatDay(node.last_update, 'short'), 'last update']
  );
  return (
    <dl className="flex divide-x divide-line border-y border-line">
      {facts.map(([value, name]) => (
        <div key={name} className="flex flex-1 flex-col-reverse px-4 py-2.5">
          <dt className="text-sm text-fg-muted">{name}</dt>
          <dd className="text-xl font-bold leading-tight text-ink">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Body({ id, preview, connectionCount, now }: Pick<StorylineCardProps, 'id' | 'preview' | 'connectionCount' | 'now'>) {
  const { detail, isLoading, error } = useStorylineDetail(id);
  const node = detail?.storyline ?? preview;
  const points = summaryPoints(detail?.storyline.summary ?? preview?.summary ?? null);
  const context = points.length > 1 ? points.at(-1) : null;
  const facts = context ? points.slice(0, -1) : points;
  const articles = detail?.recent_articles.slice(0, ARTICLES_SHOWN) ?? [];

  return (
    <div className="rise">
      {node && <Facts node={node} connections={connectionCount} now={now} />}
      <div className="space-y-6 p-4 pt-5">
        {points.length > 0 ? (
          <div>
            {facts.map((point, i) => (
              <p key={i} className={i === 0 ? 'lead' : 'mt-3 text-[0.9375rem] leading-relaxed'}>
                <Emphasis>{point}</Emphasis>
              </p>
            ))}
            {context && (
              <div className="context mt-4">
                <h4>Context</h4>
                {context}
              </div>
            )}
          </div>
        ) : isLoading ? (
          <div role="status" aria-label="Loading the storyline" className="space-y-3">
            <Skeleton className="h-20" />
            <Skeleton className="h-28" />
          </div>
        ) : (
          <p className="text-fg-muted">
            {error ? 'This storyline could not be loaded. Close it and try again.' : 'No summary has been written yet.'}
          </p>
        )}

        {articles.length > 0 && (
          <section>
            <h4 className="heading-3 mb-1">Latest articles</h4>
            <ul className="relative before:absolute before:bottom-4 before:left-[4.25rem] before:top-4 before:w-px before:bg-edge">
              {articles.map((article, i) => {
                const link = webLink(article.link);
                const date = article.published_date?.slice(0, 10);
                const repeated = date === articles[i - 1]?.published_date?.slice(0, 10);
                return (
                  <li key={article.id} className="group grid grid-cols-[3.5rem_1.5rem_minmax(0,1fr)]">
                    <time dateTime={date} className={`pt-2.5 text-sm text-fg-muted ${repeated ? 'sr-only' : ''}`}>
                      {formatDay(date, 'short')}
                    </time>
                    <span
                      aria-hidden
                      className={`col-start-2 ml-[0.5625rem] mt-4 h-[7px] w-[7px] rounded-full bg-[var(--map-node)] ring-4 ring-background ${
                        link ? 'group-hover:bg-dot' : ''
                      }`}
                    />
                    {link ? (
                      <Row
                        href={link}
                        title={article.title}
                        note={article.source}
                        className="!mx-0 !w-full !px-2.5 !py-2 text-[0.9375rem]"
                      />
                    ) : (
                      <p className="px-2.5 py-2 text-[0.9375rem] leading-snug" lang={languageOf(article.title)}>
                        {article.title}
                        <span lang="en" className="hit-note">
                          {article.source}
                        </span>
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}

/** One step of the path: its title always, the storyline itself when expanded. */
export default function StorylineCard({ step, expanded, current, onSelect, onClose, ...body }: StorylineCardProps) {
  const { detail, error } = useStorylineDetail(expanded ? body.id : null);
  const title = detail?.storyline.title ?? body.preview?.title ?? (error ? 'Storyline not found' : 'Loading…');
  return (
    <article
      className={`overflow-hidden rounded-xl border bg-background transition-colors duration-fast ${
        current ? 'border-dot' : 'border-line'
      }`}
    >
      <div className="flex items-start">
        <h3 className="min-w-0 flex-1">
          <button
            type="button"
            aria-expanded={expanded}
            aria-current={current ? 'step' : undefined}
            onClick={onSelect}
            className="flex w-full items-start gap-3 py-3.5 pl-3.5 pr-2 text-left transition-colors duration-instant hover:bg-panel-raised"
          >
            <span
              className={`grid h-6 w-6 shrink-0 place-items-center rounded-full text-[0.8125rem] font-bold ${
                current ? 'bg-dot text-on-accent' : 'border-2 border-dot text-ink'
              }`}
            >
              {step}
            </span>
            <span
              className={`flex-1 leading-snug ${
                current ? 'text-[1.1875rem] font-bold tracking-[-0.012em] text-ink' : 'text-base font-semibold text-foreground'
              }`}
            >
              {title}
            </span>
            <ChevronDown
              aria-hidden
              className={`mt-1 h-4 w-4 shrink-0 text-fg-muted transition-transform duration-fast ${expanded ? 'rotate-180' : ''}`}
            />
          </button>
        </h3>
        <button
          type="button"
          onClick={onClose}
          aria-label={`Remove ${title} from the path`}
          className="m-1 grid h-10 w-10 shrink-0 place-items-center rounded-lg text-fg-muted transition-colors duration-instant hover:bg-panel-raised hover:text-ink"
        >
          <X aria-hidden className="h-[1.125rem] w-[1.125rem]" strokeWidth={1.8} />
        </button>
      </div>
      {expanded && <Body {...body} />}
    </article>
  );
}
