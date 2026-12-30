import type { ReportDetail } from '@/types/dashboard';
import type { GraphNetwork, StorylineDetailData, StorylineNode } from '@/types/stories';
import { citedArticles, citedSentences, languageOf, webLink } from '@/lib/briefing';
import { isEnglish, plural, withoutShouting } from '@/lib/landing/text';
import { daysBetween, formatDay, groupByTheme } from '@/lib/storylines';
import { layoutMap, type Flow, type MapLayout, type Point } from './mapLayout';
import {
  readGraph, readLatest, readStats, readStoryline, readUpdates,
  type Edition, type StorylineUpdates,
} from './live';

/** Turns what the API knows this morning into the blocks of the front page. A block is null when its data is missing. */

const MAX_THEMES = 12;
const MAX_NEIGHBOURS = 4;
const MAX_CLAIMS = 4;
const MIN_CLAIMS = 2;
const LONG_STORY_DAYS = 7;

export interface MapTheme {
  name: string;
  storylines: number;
  updated: number;
  /** Titles shown when the theme is chosen. */
  top: string[];
}

export interface MapDot {
  theme: number;
  /** Position inside the theme's unit disc. */
  at: Point;
  updated: boolean;
}

export interface ThemeMapData {
  themes: MapTheme[];
  centres: Point[];
  dots: MapDot[];
  flows: Flow[];
  /** Index in `dots` of the storyline the briefing leads with. */
  lead: number | null;
}

export interface SceneData {
  title: string;
  articles: string[];
  /** Indexes in `dots`. */
  dot: number;
  neighbours: Array<{ dot: number; title: string }>;
  linkCount: number;
  /** Links between storylines of the same theme, as indexes in `dots`. */
  themeLinks: Array<[number, number]>;
  linksTotal: number;
  linksAcross: number;
}

export interface NewArticles {
  day: string;
  total: number;
  storylines: number;
  top: Array<{ id: number; title: string; theme: string | null; added: number; isNew: boolean; articles: number; days: number }>;
}

export interface Claim {
  text: string;
  number: number;
  outlet: string;
  publishedAt: string | null;
  title: string;
  language: 'ru' | undefined;
  /** What the article says, from its own analysis. Older articles have none. */
  report: string | null;
  link: string;
}

export interface LongStories {
  from: string;
  to: string;
  count: number;
  stories: Array<{ id: number; title: string; days: number; articles: number; start: number; end: number }>;
}

export interface BriefingLink {
  id: number;
  kind: 'Daily' | 'Weekly' | 'Recap';
  title: string;
  period: string;
  detail: string;
}

export interface FrontPage {
  daily: { id: number; day: string; publishedAt: string | null; headline: string; second: string | null } | null;
  openStorylines: number | null;
  map: ThemeMapData | null;
  scene: SceneData | null;
  newArticles: NewArticles | null;
  claims: Claim[] | null;
  longStories: LongStories | null;
  briefings: BriefingLink[];
  archive: { articles: number; since: string | null } | null;
}

/** Drops the document labels that some generated titles carry, and their capitals when the whole title is shouted. */
export const storyTitle = (title: string) =>
  withoutShouting(title.replace(/^(?:(?:(?:Global )?Intelligence|Geopolitical) Brief|SITREP):\s*/i, '').replace(/\s+(?:SITREP|Brief)$/i, ''));

/** "A; B" holds two stories: the first is the headline. */
export function splitHeadline(title: string): [headline: string, second: string | null] {
  const [headline, ...rest] = title.split(/;\s+/);
  return [headline, rest.join('; ') || null];
}

/** The updated storyline holding most of the articles the briefing cites, if one stands out. */
export function leadStoryline(report: ReportDetail, updates: StorylineUpdates): number | null {
  const cited = new Set(
    [...report.content.full_text.matchAll(/\bArticle\s+(\d+)/gi)]
      .map((m) => report.sources[Number(m[1]) - 1]?.article_id)
      .filter(Boolean)
  );
  const ranked = updates.storylines
    .map((s) => ({ id: s.storyline_id, count: s.article_ids.filter((id) => cited.has(id)).length }))
    .sort((a, b) => b.count - a.count);
  const [first, next] = ranked;
  return first && first.count >= 2 && first.count > (next?.count ?? 0) ? first.id : null;
}

/** Sentences with one source each, from as many outlets as possible. */
export function pickClaims(report: ReportDetail): Claim[] | null {
  const seen = new Set<number>();
  const candidates = citedSentences(report).flatMap(({ text, article }): Claim[] => {
    const source = report.sources[article - 1];
    const link = webLink(source?.link);
    if (!link || !source.source_name || seen.has(article) || text.length < 50 || text.length > 260) return [];
    seen.add(article);
    return [{
      text,
      number: article,
      outlet: source.source_name,
      publishedAt: source.published_at ?? null,
      title: source.title,
      language: languageOf(source.title),
      report: source.bullet_points?.find(isEnglish) ?? null,
      link,
    }];
  });
  const firstOfOutlet = candidates.filter((c, i) => candidates.findIndex((other) => other.outlet === c.outlet) === i);
  const others = candidates.filter((c) => !firstOfOutlet.includes(c));
  const chosen = [...firstOfOutlet, ...others].slice(0, MAX_CLAIMS);
  return chosen.length >= MIN_CLAIMS ? chosen : null;
}

function buildMap(graph: GraphNetwork, layout: MapLayout, updated: Set<number>, lead: number | null) {
  const themes = groupByTheme(graph.nodes).slice(0, MAX_THEMES);
  const indexOf = new Map<number, number>();
  const dots: MapDot[] = [];
  themes.forEach((theme, t) => {
    for (const { id } of theme.storylines) {
      indexOf.set(id, dots.length);
      dots.push({ theme: t, at: layout.dots.get(id)!, updated: updated.has(id) });
    }
  });
  const map: ThemeMapData = {
    themes: themes.map((theme) => ({
      name: theme.name,
      storylines: theme.storylines.length,
      updated: theme.storylines.filter((s) => updated.has(s.id)).length,
      top: [...theme.storylines]
        .sort((a, b) => Number(updated.has(b.id)) - Number(updated.has(a.id)))
        .slice(0, 3)
        .map((s) => storyTitle(s.title)),
    })),
    centres: layout.centres,
    dots,
    flows: layout.flows,
    lead: (lead !== null ? indexOf.get(lead) : undefined) ?? null,
  };
  return { map, indexOf };
}

/** The storyline the scroll scene starts from: opened on the last day and already linked, if possible. */
function sceneStoryline(graph: GraphNetwork, updates: StorylineUpdates): number | null {
  const degree = new Map<number, number>();
  for (const { source, target } of graph.links) for (const id of [source, target]) degree.set(id, (degree.get(id) ?? 0) + 1);
  const linked = updates.storylines.filter((s) => (degree.get(s.storyline_id) ?? 0) >= 2);
  return (linked.find((s) => s.is_new) ?? linked[0])?.storyline_id ?? null;
}

function buildScene(graph: GraphNetwork, map: ThemeMapData, indexOf: Map<number, number>, detail: StorylineDetailData): SceneData | null {
  const { id, title } = detail.storyline;
  const dot = indexOf.get(id);
  if (dot === undefined) return null;
  const titles = new Map(graph.nodes.map((n) => [n.id, n.title]));
  const own = graph.links
    .filter((l) => l.source === id || l.target === id)
    .sort((a, b) => b.weight - a.weight)
    .map((l) => (l.source === id ? l.target : l.source));
  const neighbours = own.flatMap((other) => {
    const at = indexOf.get(other);
    return at === undefined ? [] : [{ dot: at, title: storyTitle(titles.get(other)!) }];
  });
  if (neighbours.length < 2) return null;
  const mapped = graph.links.flatMap((l): Array<[number, number]> => {
    const [a, b] = [indexOf.get(l.source), indexOf.get(l.target)];
    return a === undefined || b === undefined ? [] : [[a, b]];
  });
  const theme = map.dots[dot].theme;
  return {
    title: storyTitle(title),
    articles: detail.recent_articles.filter((a) => !languageOf(a.title)).slice(0, 2).map((a) => a.title),
    dot,
    neighbours: neighbours.slice(0, MAX_NEIGHBOURS),
    linkCount: own.length,
    themeLinks: mapped.filter(([a, b]) => map.dots[a].theme === theme && map.dots[b].theme === theme),
    linksTotal: mapped.length,
    linksAcross: mapped.filter(([a, b]) => map.dots[a].theme !== map.dots[b].theme).length,
  };
}

function buildNewArticles(nodes: StorylineNode[], updates: StorylineUpdates): NewArticles | null {
  if (!updates.day) return null;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const top = updates.storylines.flatMap((update) => {
    const node = byId.get(update.storyline_id);
    return node
      ? [{
          id: node.id,
          title: storyTitle(node.title),
          theme: node.community_name ?? null,
          added: update.new_articles,
          isNew: update.is_new,
          articles: node.article_count,
          days: node.days_active ?? 0,
        }]
      : [];
  }).slice(0, 3);
  return top.length
    ? { day: updates.day, total: updates.total_articles, storylines: updates.storylines.length, top }
    : null;
}

/** Storylines that kept receiving articles the longest. Each bar ends at the last article, not today. */
export function buildLongStories(nodes: StorylineNode[]): LongStories | null {
  const lasting = nodes
    .flatMap((n) => (n.start_date && n.last_update ? [{ ...n, start: n.start_date, end: n.last_update, days: daysBetween(n.start_date, n.last_update) }] : []))
    .filter((n) => n.days >= LONG_STORY_DAYS)
    .sort((a, b) => b.days - a.days);
  const shown = lasting.slice(0, 4);
  if (shown.length < 2) return null;
  const from = shown.map((s) => s.start).sort()[0];
  const to = shown.map((s) => s.end).sort().at(-1)!;
  const span = daysBetween(from, to);
  return {
    from,
    to,
    count: lasting.length,
    stories: shown.map((s) => ({
      id: s.id,
      title: storyTitle(s.title),
      days: s.days,
      articles: s.article_count,
      start: daysBetween(from, s.start) / span,
      end: daysBetween(from, s.end) / span,
    })),
  };
}

/** Weekly and recap reports state their period in the heading, in one of two date styles. */
export function reportPeriod(report: ReportDetail): string {
  const match = report.content.full_text.match(/\*\*(?:Coverage )?Period:\*\*\s*(.+?)\s*(?:→|–|—|\bto\b)\s*(.+?)\s*$/m);
  const days = match?.slice(1, 3).map((text) => Date.parse(`${text} UTC`));
  if (!days || days.some(Number.isNaN)) return formatDay(report.report_date, 'short');
  const [from, to] = days.map((ms) => formatDay(new Date(ms).toISOString(), 'short'));
  return `${from} to ${to}`;
}

function buildBriefings(daily: Edition | null, weekly: Edition | null, recap: Edition | null): BriefingLink[] {
  const link = (edition: Edition | null, kind: BriefingLink['kind'], detail: string): BriefingLink[] =>
    edition
      ? [{ id: edition.item.id, kind, title: edition.report.content.title, period: reportPeriod(edition.report), detail }]
      : [];
  return [
    ...link(daily, 'Daily', daily ? `${plural(citedArticles(daily.report).length, 'article')} cited` : ''),
    ...link(weekly, 'Weekly', 'built on the daily briefings'),
    ...link(recap, 'Recap', 'built on the weekly briefings'),
  ];
}

/** The layout takes a few hundred milliseconds and its input changes once a day. */
let lastLayout: { key: string; layout: MapLayout } | null = null;
function cachedLayout(graph: GraphNetwork, key: string): MapLayout {
  if (lastLayout?.key !== key) {
    lastLayout = { key, layout: layoutMap(groupByTheme(graph.nodes).slice(0, MAX_THEMES), graph.links) };
  }
  return lastLayout.layout;
}

export async function loadFrontPage(): Promise<FrontPage> {
  const [graphAnswer, updatesAnswer, statsAnswer, daily, weekly, recap] = await Promise.all([
    readGraph(), readUpdates(), readStats(), readLatest('daily'), readLatest('weekly'), readLatest('recap'),
  ]);
  const graph = graphAnswer?.data.nodes.length ? graphAnswer.data : null;
  const updates = updatesAnswer?.data ?? null;

  let map: ThemeMapData | null = null;
  let scene: SceneData | null = null;
  if (graph && groupByTheme(graph.nodes).length > 1) {
    const updated = new Set(updates?.storylines.map((s) => s.storyline_id));
    const lead = daily && updates ? leadStoryline(daily.report, updates) : null;
    const built = buildMap(graph, cachedLayout(graph, graphAnswer!.generated_at), updated, lead);
    map = built.map;
    const start = updates && sceneStoryline(graph, updates);
    const detail = start ? await readStoryline(start) : null;
    scene = detail && buildScene(graph, map, built.indexOf, detail.data);
  }

  const [headline, second] = splitHeadline(daily?.report.content.title ?? '');
  const stats = statsAnswer?.data;
  return {
    daily: daily && {
      id: daily.item.id,
      day: daily.item.report_date,
      publishedAt: daily.item.generated_at,
      headline,
      second,
    },
    openStorylines: graph?.nodes.length ?? null,
    map,
    scene,
    newArticles: graph && updates && buildNewArticles(graph.nodes, updates),
    claims: daily && pickClaims(daily.report),
    longStories: graph && buildLongStories(graph.nodes),
    briefings: buildBriefings(daily, weekly, recap),
    archive: stats ? { articles: stats.overview.total_articles, since: stats.articles.date_range.first } : null,
  };
}
