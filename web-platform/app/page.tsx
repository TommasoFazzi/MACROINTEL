import type { Metadata } from 'next';
import {
  AskArchive, Briefings, FrontPageHero, LongStories, MapScene, NewArticles, Questions, SiteFooter, SiteHeader,
  SourceCheck, Sources,
} from '@/components/landing';
import s from '@/components/landing/landing.module.css';
import { siteFonts } from '@/lib/landing/fonts';
import { loadFrontPage } from '@/lib/landing/frontPage';
import { faqSchema, organizationSchema, softwareApplicationSchema, websiteSchema } from '@/lib/landing/schema';

export const metadata: Metadata = {
  alternates: { canonical: 'https://macrointel.net' },
};

/** Every block shows real data or is left out: see `lib/landing/frontPage.ts`. */
export default async function LandingPage() {
  const page = await loadFrontPage();
  const now = new Date().toISOString().slice(0, 10);

  return (
    <>
      <SiteHeader />
      <main className={`${s.site} ${s.page} ${siteFonts}`}>
        <FrontPageHero page={page} today={page.daily?.day === now} />
        {page.newArticles && <NewArticles news={page.newArticles} today={page.newArticles.day === now} />}
        {page.claims && <SourceCheck claims={page.claims} today={page.daily?.day === now} />}
        {page.map && page.scene && <MapScene map={page.map} scene={page.scene} />}
        {page.longStories && <LongStories data={page.longStories} />}
        {page.briefings.length > 0 && <Briefings editions={page.briefings} />}
        <AskArchive archive={page.archive} />
        <Sources archive={page.archive} />
        <Questions />
      </main>
      <SiteFooter />
      {[softwareApplicationSchema, organizationSchema, websiteSchema, faqSchema].map((schema) => (
        <script
          key={schema['@type']}
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(schema) }}
        />
      ))}
    </>
  );
}
