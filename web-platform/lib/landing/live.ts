import type { ReportDetail, ReportListItem, ReportType } from '@/types/dashboard';
import type { GraphNetwork, StorylineDetailData } from '@/types/stories';

/**
 * Server-only reads for the front page. The API key is attached here, as in
 * `app/api/proxy/[...path]/route.ts`, and must never reach the browser.
 *
 * A read that fails gives the last good answer of this server, or `null` if there is none: the page
 * then leaves that block out. It must never be replaced by made-up content.
 */

const API_URL = process.env.INTELLIGENCE_API_URL || 'http://localhost:8000';
const API_KEY = process.env.INTELLIGENCE_API_KEY || '';
/** The page waits for these reads before sending any HTML. */
const TIMEOUT_MS = 6000;
/** The pipeline runs once a day. */
const REVALIDATE_SECONDS = 900;

interface Answer<T> {
  data: T;
  generated_at: string;
}

export interface StorylineUpdates {
  day: string | null;
  total_articles: number;
  storylines: Array<{ storyline_id: number; new_articles: number; is_new: boolean; article_ids: number[] }>;
}

export interface ArchiveStats {
  overview: { total_articles: number };
  articles: { date_range: { first: string | null } };
}

const lastGood = new Map<string, unknown>();

async function read<T>(path: string): Promise<Answer<T> | null> {
  const answer = await request<T>(path);
  if (answer) lastGood.set(path, answer);
  return answer ?? (lastGood.get(path) as Answer<T> | undefined) ?? null;
}

async function request<T>(path: string): Promise<Answer<T> | null> {
  try {
    const response = await fetch(`${API_URL}/api/v1${path}`, {
      headers: API_KEY ? { 'X-API-Key': API_KEY } : {},
      signal: AbortSignal.timeout(TIMEOUT_MS),
      next: { revalidate: REVALIDATE_SECONDS },
    });
    if (!response.ok) return null;
    const answer = (await response.json()) as Answer<T>;
    return answer.data ? answer : null;
  } catch {
    return null;
  }
}

export const readGraph = () => read<GraphNetwork>('/stories/graph?view=slim');
export const readUpdates = () => read<StorylineUpdates>('/stories/updates');
export const readStats = () => read<ArchiveStats>('/dashboard/stats');
export const readStoryline = (id: number) => read<StorylineDetailData>(`/stories/${id}`);

export interface Edition {
  item: ReportListItem;
  report: ReportDetail;
}

/** The newest report of a type, with its text and sources. */
export async function readLatest(type: ReportType): Promise<Edition | null> {
  const list = await read<{ reports: ReportListItem[] }>(`/reports?report_type=${type}&per_page=1`);
  const item = list?.data.reports[0];
  const report = item && (await read<ReportDetail>(`/reports/${item.id}`));
  return item && report ? { item, report: report.data } : null;
}
