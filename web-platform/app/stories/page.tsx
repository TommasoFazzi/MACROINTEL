import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AppShell } from '@/components/shell';
import StorylinesExplorer from '@/components/storylines/StorylinesExplorer';

const description =
  'Follow ongoing geopolitical and economic storylines: what is getting attention, how each one developed, and how they connect.';

export const metadata: Metadata = {
  title: 'Storylines',
  description,
  openGraph: { title: 'Storylines | MACROINTEL', description, type: 'website' },
};

/** The explorer reads the URL with useSearchParams, which needs a Suspense boundary. */
export default function StoriesPage() {
  return (
    <AppShell fullBleed>
      <Suspense>
        <StorylinesExplorer />
      </Suspense>
    </AppShell>
  );
}
