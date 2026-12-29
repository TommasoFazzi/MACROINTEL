import type { StorylineNode } from '@/types/stories';

/**
 * Plain-language reading of storyline fields, shared by the dashboard, the list, the map and
 * the detail panel so that the same storyline is never described in two different ways.
 */

const DAY_MS = 86_400_000;

/** Midnight UTC of the calendar day in an ISO string; the API mixes dates and timestamps. */
function utcDay(iso: string): number {
  return Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);
}

/** Whole calendar days between two ISO dates (`later` − `earlier`), never negative. */
export function daysBetween(earlier: string, later: string): number {
  return Math.max(0, Math.round((utcDay(later) - utcDay(earlier)) / DAY_MS));
}

export function formatDay(
  iso: string | null | undefined,
  style: 'short' | 'medium' | 'long' = 'medium'
): string {
  if (!iso) return '';
  const options: Intl.DateTimeFormatOptions =
    style === 'short'
      ? { day: 'numeric', month: 'short' }
      : style === 'long'
        ? { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }
        : { day: 'numeric', month: 'short', year: 'numeric' };
  return new Date(utcDay(iso)).toLocaleDateString('en-GB', { ...options, timeZone: 'UTC' });
}

/**
 * `now` is the API's own `generated_at`, not the browser clock: rendering stays pure and a
 * wrong clock cannot turn a fresh storyline into an old one.
 */
export function relativeDay(iso: string | null, now: string | undefined): string {
  if (!iso) return 'date unknown';
  if (!now) return formatDay(iso);
  const days = daysBetween(iso, now);
  if (days === 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 14) return `${days} days ago`;
  return formatDay(iso, 'short');
}

/** Summaries are LLM-written "- point" lists; older ones are a single paragraph. */
export function summaryPoints(summary: string | null): string[] {
  if (!summary) return [];
  return summary
    .split('\n')
    .map((line) => line.replace(/^\s*[-•*]\s+/, '').trim())
    .filter(Boolean);
}

export function matchesQuery(node: StorylineNode, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return (
    node.title.toLowerCase().includes(q) ||
    (node.key_entities ?? []).some((e) => e.toLowerCase().includes(q))
  );
}

export interface Theme {
  id: number;
  name: string;
  /** Sorted by momentum, then by number of articles. */
  storylines: StorylineNode[];
}

export function byAttention(a: StorylineNode, b: StorylineNode): number {
  return b.momentum_score - a.momentum_score || b.article_count - a.article_count;
}

/** Address of the storylines page with one storyline open. */
export const storylineHref = (id: number) => `/stories?storyline=${id}`;

/** Themes, largest first. Storylines without a theme are left out. */
export function groupByTheme(nodes: StorylineNode[]): Theme[] {
  const themes = new Map<number, Theme>();
  for (const node of nodes) {
    if (node.community_id == null) continue;
    let theme = themes.get(node.community_id);
    if (!theme) {
      theme = { id: node.community_id, name: `Theme ${node.community_id}`, storylines: [] };
      themes.set(node.community_id, theme);
    }
    if (node.community_name) theme.name = node.community_name;
    theme.storylines.push(node);
  }
  const list = [...themes.values()];
  for (const theme of list) theme.storylines.sort(byAttention);
  return list.sort((a, b) => b.storylines.length - a.storylines.length || a.id - b.id);
}
