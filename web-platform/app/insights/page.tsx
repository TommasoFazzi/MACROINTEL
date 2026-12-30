import type { Metadata } from 'next';
import HoverLink from '@/components/ui/HoverLink';
import { AppShell } from '@/components/shell';
import Row from '@/components/ui/Row';
import { cleanTitle } from '@/lib/briefing';
import { formatDay } from '@/lib/storylines';

export const metadata: Metadata = {
  title: 'Intelligence Briefings | MACROINTEL',
  description:
    'AI-generated geopolitical intelligence briefings covering global risks, cyber threats, and macro-economic signals.',
  openGraph: {
    title: 'Intelligence Briefings | MACROINTEL',
    description:
      'AI-generated geopolitical intelligence briefings covering global risks, cyber threats, and macro-economic signals.',
    type: 'website',
  },
  alternates: {
    canonical: 'https://macrointel.net/insights',
  },
};

interface InsightItem {
  id: number;
  slug: string;
  title: string;
  published_at: string | null;
  category: string | null;
  summary_preview: string;
}

export const dynamic = 'force-dynamic';

async function getInsights(): Promise<InsightItem[]> {
  const base =
    process.env.INTELLIGENCE_API_URL || 'http://localhost:8000';
  try {
    const res = await fetch(`${base}/api/v1/insights?limit=20`, {
      cache: 'no-store',
    });
    if (!res.ok) return [];
    const data = await res.json();
    return data.insights ?? [];
  } catch {
    return [];
  }
}

/** Older briefings are all called "Daily Intelligence Briefing - 2026-03-15"; the row has the date. */
function plainTitle(title: string): string {
  const generic = /^\W*(daily|weekly|monthly) intelligence briefing\b/i.exec(title);
  return generic ? cleanTitle(`${generic[1].toUpperCase()} BRIEFING`) : cleanTitle(title);
}

export default async function InsightsPage() {
  const insights = await getInsights();

  return (
    <AppShell>
      <div className="rings">
        <main className="rise mx-auto max-w-3xl px-4 pb-16 pt-10 md:px-8">
          <h1 className="page-title">Public briefings</h1>
          <p className="lead mt-4 max-w-[54ch]">
            A selection of past briefings, free to read and share. The latest one is on the{' '}
            <HoverLink href="/dashboard" className="font-medium text-primary underline underline-offset-4">
              Today
            </HoverLink>{' '}
            page.
          </p>
          {insights.length === 0 ? (
            <p className="mt-10 text-fg-muted">No public briefings available right now.</p>
          ) : (
            <ul className="hits mt-8">
              {insights.map((insight) => (
                <li key={insight.id}>
                  <Row
                    href={`/insights/${insight.slug}`}
                    title={plainTitle(insight.title)}
                    lead={
                      <time dateTime={insight.published_at ?? undefined} className="w-24 shrink-0 text-sm text-fg-muted">
                        {formatDay(insight.published_at)}
                      </time>
                    }
                  />
                </li>
              ))}
            </ul>
          )}
        </main>
      </div>
    </AppShell>
  );
}
