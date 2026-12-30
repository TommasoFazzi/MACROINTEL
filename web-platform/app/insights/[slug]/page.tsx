import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import HoverLink from '@/components/ui/HoverLink';
import { AppShell } from '@/components/shell';
import WaitlistInline from '@/components/insights/WaitlistInline';
import Copy from '@/components/ui/Copy';
import { cleanTitle } from '@/lib/briefing';
import { formatDay } from '@/lib/storylines';

const BASE = process.env.INTELLIGENCE_API_URL || 'http://localhost:8000';

interface InsightDetail {
  id: number;
  slug: string;
  title: string;
  published_at: string | null;
  report_type: string;
  category: string | null;
  executive_summary: string;
  content_preview: string;
  is_truncated: boolean;
  summary_preview: string;
}

async function getInsight(slug: string): Promise<InsightDetail | null> {
  try {
    const res = await fetch(`${BASE}/api/v1/insights/${encodeURIComponent(slug)}`, {
      next: { revalidate: 3600 },
    });
    if (res.status === 404) return null;
    if (!res.ok) return null;
    return res.json();
  } catch {
    return null;
  }
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const insight = await getInsight(slug);

  if (!insight) {
    return { title: 'Insight Not Found | MACROINTEL' };
  }

  return {
    title: `${insight.title} | MACROINTEL`,
    description: insight.summary_preview,
    alternates: {
      canonical: `https://macrointel.net/insights/${insight.slug}`,
    },
    openGraph: {
      title: insight.title,
      description: insight.summary_preview,
      type: 'article',
      publishedTime: insight.published_at ?? undefined,
      siteName: 'MACROINTEL',
    },
  };
}

/**
 * The API cuts the text in two, sometimes mid-sentence, and starts it with a cover (title, period,
 * a made-up analyst name) that the page header replaces.
 */
function bodyOf({ executive_summary: start, content_preview: rest }: InsightDetail): string {
  const text = /[.!?:*]$/.test(start) ? `${start}\n\n${rest}` : `${start} ${rest}`;
  return text.replace(/^#\s[^\n]*\n(?:\s*\*\*[^\n]*\n)*\s*(?:---\s*\n)?/, '');
}

export default async function InsightPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const insight = await getInsight(slug);

  if (!insight) notFound();

  // JSON-LD structured data for Google rich snippets
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: insight.title,
    author: { '@type': 'Organization', name: 'MACROINTEL' },
    publisher: {
      '@type': 'Organization',
      name: 'MACROINTEL',
      url: 'https://macrointel.net',
    },
    datePublished: insight.published_at,
    dateModified: insight.published_at,
    description: insight.summary_preview,
    url: `https://macrointel.net/insights/${insight.slug}`,
    mainEntityOfPage: {
      '@type': 'WebPage',
      '@id': `https://macrointel.net/insights/${insight.slug}`,
    },
  };

  return (
    <AppShell>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />

      <main className="mx-auto max-w-3xl px-4 pb-16 pt-6 md:px-8">
        <nav aria-label="Where you are" className="flex gap-2.5 text-[0.9375rem] text-fg-muted">
          <HoverLink href="/insights" className="font-medium text-primary underline-offset-4 hover:underline">
            Public briefings
          </HoverLink>
          <span aria-hidden>/</span>
          <span aria-current="page">{formatDay(insight.published_at)}</span>
        </nav>
        <header className="border-b border-line pb-8 pt-5">
          <p className="text-fg-muted">
            <time dateTime={insight.published_at ?? undefined}>{formatDay(insight.published_at, 'long')}</time>
          </p>
          <h1 className="mt-2 page-title">{cleanTitle(insight.title)}</h1>
        </header>

        <div className="py-8">
          <Copy content={bodyOf(insight)} />
        </div>

        {insight.is_truncated && (
          <section className="context !p-6">
            <h2 className="text-lg">Read the full analysis</h2>
            <p className="mb-4 mt-1">Join the waitlist to receive your access code. It is free.</p>
            <WaitlistInline />
          </section>
        )}
        <div className="mt-8 flex flex-wrap items-center justify-between gap-4 border-t border-line pt-8">
          <p>Looking for the latest news?</p>
          <HoverLink href="/dashboard" className="action action-quiet">
            Open today&apos;s briefing
          </HoverLink>
        </div>
      </main>
    </AppShell>
  );
}
