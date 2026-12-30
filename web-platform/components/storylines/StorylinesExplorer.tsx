'use client';

import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ErrorState } from '@/components/dashboard';
import Row from '@/components/ui/Row';
import { Skeleton } from '@/components/ui/skeleton';
import { useGraphNetwork, useTickerList, useTickerThemes } from '@/hooks/useStories';
import { neighboursOf } from '@/lib/connections';
import { byAttention, groupByTheme, matchesQuery, relativeDay, type Theme } from '@/lib/storylines';
import type { ApiError } from '@/types/dashboard';
import type { GraphNetwork, StorylineNode } from '@/types/stories';
import StorylineMap, { type StorylineMapHandle } from './StorylineMap';
import StorylinePath from './StorylinePath';

const RESULTS_SHOWN = 40;
const LINKED_THEMES_SHOWN = 4;

const readIds = (value: string | null): number[] =>
  value ? [...new Set(value.split(',').map(Number).filter((id) => Number.isInteger(id) && id > 0))] : [];

interface Place {
  theme?: number | null;
  /** Storylines followed so far, in order. */
  path?: number[];
  /** The one being read; the last of the path when left out. */
  at?: number;
}

/** Changes the address without a server round trip; useSearchParams follows it. */
function navigate({ theme = null, path = [], at }: Place, replace = false) {
  const query = path.length
    ? `?storyline=${path.join(',')}${at && at !== path.at(-1) ? `&at=${at}` : ''}`
    : theme !== null
      ? `?theme=${theme}`
      : '';
  window.history[replace ? 'replaceState' : 'pushState'](null, '', `${window.location.pathname}${query}`);
}

function Overview({ themes, nodes, now }: { themes: Theme[]; nodes: StorylineNode[]; now: string | undefined }) {
  const [query, setQuery] = useState('');
  const [ticker, setTicker] = useState('');
  const { tickers } = useTickerList();
  const { themes: matches, isLoading: matching } = useTickerThemes(ticker || null, 20);

  const filtering = query.trim() !== '' || ticker !== '';
  const results = useMemo(() => {
    const ids = ticker ? new Set(matches?.themes.map((m) => m.storyline_id)) : null;
    return nodes.filter((n) => matchesQuery(n, query) && (!ids || ids.has(n.id))).sort(byAttention);
  }, [nodes, query, ticker, matches]);

  return (
    <>
      <h1 className="heading-2">How the stories connect</h1>
      <p className="mt-1.5 text-[0.9375rem] text-fg-muted">
        Choose a theme, open a storyline, then follow it to the ones it is connected to. A line means two storylines mention
        the same people or places.
      </p>
      <div className="mb-2 mt-4 space-y-2.5">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Search storylines"
          placeholder="Search a country, person or topic"
          className="field"
        />
        {tickers && (
          <select
            aria-label="Related company or asset"
            value={ticker}
            onChange={(e) => setTicker(e.target.value)}
            className="field"
          >
            <option value="">Any company or asset</option>
            {Object.entries(tickers.categories).map(([category, entries]) => (
              <optgroup key={category} label={category.replace(/_/g, ' ')}>
                {entries.map((t) => (
                  <option key={t.ticker} value={t.ticker}>
                    {t.name}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        )}
      </div>
      <p role="status" className={filtering ? 'label-sm pt-2' : 'sr-only'}>
        {filtering && (matching ? 'Searching…' : `${results.length} ${results.length === 1 ? 'storyline' : 'storylines'}`)}
      </p>
      {filtering ? (
        results.length > 0 ? (
          <ul className="hits">
            {results.slice(0, RESULTS_SHOWN).map((n) => (
              <li key={n.id}>
                <Row
                  title={n.title}
                  note={n.community_name}
                  meta={relativeDay(n.last_update, now)}
                  onClick={() => navigate({ path: [n.id] })}
                />
              </li>
            ))}
          </ul>
        ) : (
          !matching && <p className="mt-2 text-fg-muted">Nothing found. Try a shorter word.</p>
        )
      ) : (
        <ul className="hits">
          {themes.map((t) => (
            <li key={t.id}>
              <Row title={t.name} meta={t.storylines.length} onClick={() => navigate({ theme: t.id })} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** Themes that share the most links with this one. */
function linkedThemes(themeId: number, themes: Theme[], graph: GraphNetwork, nodeById: Map<number, StorylineNode>) {
  const count = new Map<number, number>();
  for (const { source, target } of graph.links) {
    const a = nodeById.get(source)?.community_id;
    const b = nodeById.get(target)?.community_id;
    if (a == null || b == null || a === b || (a !== themeId && b !== themeId)) continue;
    const other = a === themeId ? b : a;
    count.set(other, (count.get(other) ?? 0) + 1);
  }
  return themes
    .flatMap((theme) => (count.has(theme.id) ? [{ theme, links: count.get(theme.id)! }] : []))
    .sort((a, b) => b.links - a.links)
    .slice(0, LINKED_THEMES_SHOWN);
}

/**
 * Storylines page: one zoomable map with the text beside it. The theme and the path live in the
 * address, so Back undoes the last step and any view can be shared.
 */
export default function StorylinesExplorer() {
  const params = useSearchParams();
  // `highlight` is the older name of this parameter; links to it are still around.
  const pathParam = params.get('storyline') ?? params.get('highlight');
  const path = useMemo(() => readIds(pathParam), [pathParam]);
  const at = Number(params.get('at'));
  const focusId = path.includes(at) ? at : (path.at(-1) ?? null);
  const themeParam = params.get('theme');

  const { graph, generatedAt: now, error, refresh } = useGraphNetwork();
  const nodes = useMemo(() => graph?.nodes ?? [], [graph]);
  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const themes = useMemo(() => groupByTheme(nodes), [nodes]);
  const neighbours = useMemo(() => neighboursOf(graph?.links ?? []), [graph]);

  const themeId = (focusId ? nodeById.get(focusId)?.community_id : themeParam === null ? null : Number(themeParam)) ?? null;
  const theme = themes.find((t) => t.id === themeId);

  // Looking at the whole map while reading this storyline; moving to another one ends it.
  const [afarFrom, setAfarFrom] = useState<number | null>(null);
  const isAfar = focusId !== null && afarFrom === focusId;

  const mapRef = useRef<StorylineMapHandle>(null);
  const highlight = useCallback((id: number | null) => mapRef.current?.highlight(id), []);

  /** Moves to a storyline, adding it to the path if it is new. */
  const open = (id: number) => navigate({ path: path.includes(id) ? path : [...path, id], at: id });
  const continueFrom = (after: number, added: number[], to: number) => {
    const rest = path.filter((id) => !added.includes(id));
    const index = rest.indexOf(after) + 1;
    navigate({ path: [...rest.slice(0, index), ...added, ...rest.slice(index)], at: to });
  };
  const close = useCallback(
    (id: number) => {
      const rest = path.filter((other) => other !== id);
      const neighbour = rest[Math.max(0, path.indexOf(id) - 1)];
      navigate({ theme: nodeById.get(id)?.community_id, path: rest, at: id === focusId ? neighbour : (focusId ?? undefined) });
    },
    [path, focusId, nodeById]
  );

  useEffect(() => {
    if (focusId === null) return;
    const onKey = (e: KeyboardEvent) => {
      // The search palette handles its own Escape first.
      if (e.key === 'Escape' && !e.defaultPrevented) close(focusId);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [focusId, close]);

  if (error && !graph) {
    return <ErrorState type={(error as ApiError).isOffline ? 'offline' : 'server'} onRetry={() => refresh()} />;
  }

  const others = theme?.storylines.filter((n) => !path.includes(n.id)) ?? [];
  const linked = graph && theme && focusId === null ? linkedThemes(theme.id, themes, graph, nodeById) : [];

  return (
    <main className="relative h-full overflow-y-auto lg:grid lg:grid-cols-[minmax(0,1fr)_28rem] lg:overflow-hidden">
      <div
        className={`sticky top-0 z-10 overflow-hidden border-b border-line bg-background transition-[height] duration-fast lg:relative lg:h-full lg:border-b-0 ${
          theme || focusId ? 'h-[46dvh]' : 'h-[58dvh]'
        }`}
      >
        {graph ? (
          <StorylineMap
            ref={mapRef}
            graph={graph}
            label="Map of all storylines, grouped by theme. The list beside it leads to the same storylines."
            path={path}
            focusId={focusId}
            themeId={themeId}
            onPick={open}
            onTheme={(id, zoomed) => navigate({ theme: id }, zoomed)}
          />
        ) : (
          <p role="status" className="p-7 text-fg-muted">
            Drawing the map…
          </p>
        )}
        <nav
          aria-label="Where you are"
          className="pointer-events-none absolute left-4 top-3 flex max-w-[26rem] gap-2.5 text-[0.9375rem] text-fg-muted lg:left-7 lg:top-4"
        >
          {theme ? (
            <>
              <button
                type="button"
                onClick={() => navigate({})}
                className="pointer-events-auto shrink-0 font-medium text-primary underline-offset-4 hover:underline"
              >
                All storylines
              </button>
              <span aria-hidden>/</span>
              {focusId ? (
                <button
                  type="button"
                  onClick={() => navigate({ theme: theme.id })}
                  className="pointer-events-auto truncate font-medium text-primary underline-offset-4 hover:underline"
                >
                  {theme.name}
                </button>
              ) : (
                <span aria-current="location" className="truncate">
                  {theme.name}
                </span>
              )}
            </>
          ) : (
            <span aria-current="location">All storylines</span>
          )}
        </nav>
        {focusId && (
          <p className="pointer-events-none absolute bottom-6 right-6 hidden gap-5 text-sm text-foreground lg:flex">
            <span className="flex items-center gap-2">
              <span aria-hidden className="h-2.5 w-2.5 rounded-full bg-dot" />
              Your path
            </span>
            <span className="flex items-center gap-2">
              <span aria-hidden className="h-2.5 w-2.5 rounded-full bg-next" />
              Where it leads
            </span>
          </p>
        )}
        <div
          role="group"
          aria-label="Zoom"
          className="absolute bottom-3 left-4 flex divide-x divide-line overflow-hidden rounded-lg border border-line bg-panel text-ink shadow-lg lg:bottom-6 lg:left-7"
        >
          <button type="button" aria-label="Zoom in" onClick={() => mapRef.current?.zoomBy(2)} className="h-11 w-11 hover:bg-panel-raised">
            +
          </button>
          <button type="button" aria-label="Zoom out" onClick={() => mapRef.current?.zoomBy(0.5)} className="h-11 w-11 hover:bg-panel-raised">
            −
          </button>
          <button
            type="button"
            onClick={() => {
              // With a path open, look at it from afar without losing it.
              if (focusId === null) {
                if (theme) navigate({});
                else mapRef.current?.showAll();
              } else if (isAfar) {
                mapRef.current?.showPath();
                setAfarFrom(null);
              } else {
                mapRef.current?.showAll();
                setAfarFrom(focusId);
              }
            }}
            className="h-11 px-3.5 hover:bg-panel-raised"
          >
            {isAfar ? 'Back to my path' : 'Whole map'}
          </button>
        </div>
      </div>

      <div className="relative border-line bg-panel px-5 pb-12 pt-6 lg:h-full lg:overflow-y-auto lg:border-l lg:px-7">
        {!graph ? (
          <div className="space-y-3" role="status" aria-label="Loading storylines">
            {Array.from({ length: 8 }, (_, i) => (
              <Skeleton key={i} className="h-11" />
            ))}
          </div>
        ) : (
          <>
            {focusId !== null && (
              <StorylinePath
                path={path}
                focusId={focusId}
                nodeById={nodeById}
                neighbours={neighbours}
                now={now}
                onFocus={open}
                onContinue={continueFrom}
                onClose={close}
                onHighlight={highlight}
              />
            )}
            {theme ? (
              <section key={theme.id} aria-labelledby="theme-title" className={focusId ? 'mt-10 border-t border-line pt-7' : 'rise'}>
                {focusId ? (
                  <h2 id="theme-title" className="heading-2">
                    Also in {theme.name}
                  </h2>
                ) : (
                  <h1 id="theme-title" className="heading-2">
                    {theme.name}
                  </h1>
                )}
                <p className="mb-2 mt-1 text-[0.9375rem] text-fg-muted">
                  {focusId
                    ? 'Opening one adds it to your path.'
                    : `${theme.storylines.length} storylines, most followed first. Open one to see where it leads.`}
                </p>
                <ul className="hits">
                  {others.map((n) => (
                    <li key={n.id}>
                      <Row
                        title={n.title}
                        meta={relativeDay(n.last_update, now)}
                        onClick={() => open(n.id)}
                        onPointerEnter={() => highlight(n.id)}
                        onPointerLeave={() => highlight(null)}
                        onFocus={() => highlight(n.id)}
                        onBlur={() => highlight(null)}
                      />
                    </li>
                  ))}
                </ul>
                {linked.length > 0 && (
                  <>
                    <h2 className="heading-2 mt-9">Linked themes</h2>
                    <ul className="hits mt-1">
                      {linked.map(({ theme: other, links }) => (
                        <li key={other.id}>
                          <Row
                            title={other.name}
                            meta={`${links} ${links === 1 ? 'link' : 'links'}`}
                            lead={<span aria-hidden className="h-2.5 w-2.5 shrink-0 translate-y-px rounded-full bg-next" />}
                            onClick={() => navigate({ theme: other.id })}
                            className="hit-next !gap-3"
                          />
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </section>
            ) : (
              <div className={focusId ? 'mt-10 border-t border-line pt-7' : 'rise'}>
                <Overview themes={themes} nodes={nodes} now={now} />
              </div>
            )}
          </>
        )}
      </div>
    </main>
  );
}
