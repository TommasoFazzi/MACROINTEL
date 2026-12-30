import { SOURCE_COUNT } from '@/lib/constants';
import { QUESTIONS } from './content';

export const softwareApplicationSchema = {
  '@context': 'https://schema.org',
  '@type': 'SoftwareApplication',
  name: 'MACROINTEL',
  url: 'https://macrointel.net',
  applicationCategory: 'SecurityApplication',
  operatingSystem: 'Web',
  description:
    `Daily briefings on geopolitics, security and markets with numbered sources, storylines that stay open while news keeps arriving, and Oracle, which answers questions about the archive. Reads ${SOURCE_COUNT} chosen sources every night.`,
  offers: {
    '@type': 'Offer',
    price: '0',
    priceCurrency: 'USD',
    description: 'Free access — no registration required',
  },
  featureList: [
    'Daily, weekly and monthly briefings with numbered sources',
    'Storylines linked by shared people, places and organisations',
    'Oracle: questions answered from the article archive',
    'Map of the places in the news',
  ],
  screenshot: 'https://macrointel.net/og-image.jpg',
  publisher: {
    '@type': 'Organization',
    name: 'MACROINTEL',
    url: 'https://macrointel.net',
  },
} as const;

export const organizationSchema = {
  '@context': 'https://schema.org',
  '@type': 'Organization',
  name: 'MACROINTEL',
  url: 'https://macrointel.net',
  logo: 'https://macrointel.net/logo.png',
  description: 'AI-powered OSINT and geopolitical intelligence platform',
} as const;

export const websiteSchema = {
  '@context': 'https://schema.org',
  '@type': 'WebSite',
  name: 'MACROINTEL',
  url: 'https://macrointel.net',
  potentialAction: {
    '@type': 'SearchAction',
    target: {
      '@type': 'EntryPoint',
      urlTemplate: 'https://macrointel.net/oracle?q={search_term_string}',
    },
    'query-input': 'required name=search_term_string',
  },
} as const;

export const faqSchema = {
  '@context': 'https://schema.org',
  '@type': 'FAQPage',
  mainEntity: QUESTIONS.map((f) => ({
    '@type': 'Question',
    name: f.q,
    acceptedAnswer: { '@type': 'Answer', text: f.a },
  })),
} as const;

export const aboutPageSchema = {
  '@context': 'https://schema.org',
  '@type': 'AboutPage',
  name: 'About MACROINTEL',
  url: 'https://macrointel.net/about',
  description: 'MACROINTEL mission, vision, and platform overview',
  publisher: {
    '@type': 'Organization',
    name: 'MACROINTEL',
    url: 'https://macrointel.net',
    logo: 'https://macrointel.net/logo.png',
    description:
      'AI-powered OSINT and strategic intelligence platform for geopolitics, geoeconomics, and global security.',
  },
} as const;
