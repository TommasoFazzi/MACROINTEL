/** Fixed copy of the front page. Everything that changes daily comes from `frontPage.ts`. */

export const SOURCES: Array<{ area: string; names: string[] }> = [
  {
    area: 'Security and defence',
    names: ['Breaking Defense', 'Defense One', 'The War Zone', 'War on the Rocks', 'ISW', 'Bellingcat', 'SpaceNews'],
  },
  {
    area: 'Research and institutions',
    names: [
      'Chatham House', 'CSIS', 'RAND', 'RUSI', 'Council on Foreign Relations', 'ECFR', 'CEPA', 'OSW',
      'King’s College War Studies', 'Congressional Research Service', 'ECB',
    ],
  },
  {
    area: 'Regions',
    names: [
      'Al Jazeera', 'Middle East Eye', 'The Jerusalem Post', 'Times of Israel', 'Asia Times', 'The Diplomat',
      'Kommersant', 'Politico', 'Diálogo Américas',
    ],
  },
  {
    area: 'Cyber, technology and markets',
    names: [
      'BleepingComputer', 'CyberScoop', 'Krebs on Security', 'Ars Technica', 'Semiconductor Engineering',
      'OilPrice', 'Supply Chain Dive', 'Euronews', 'Il Sole 24 Ore',
    ],
  },
];

export const ORACLE_EXAMPLES = [
  'What changed around the Strait of Hormuz this week?',
  'How has the US position on Cuba shifted this month?',
  'Which hospitals were hit by cyberattacks this month?',
  'What growth does the IMF forecast for Germany?',
];

/** Shown on the page and given to search engines (see `schema.ts`). */
export const QUESTIONS = [
  {
    q: 'Does it cost anything?',
    a: 'No. Briefings, storylines and Oracle are open and need no account.',
  },
  {
    q: 'When is it updated?',
    a: 'The daily briefing is published in the morning, UTC, and the weekly one on Sunday.',
  },
  {
    q: 'How is it different from a news reader?',
    a: 'A news reader gives you a list of articles. Macrointel writes the briefing, keeps each story open over time, links it to other stories and answers questions about the archive.',
  },
  {
    q: 'Can I use it for trading?',
    a: 'It is built to follow stories over weeks and months. It gives no investment advice.',
  },
  {
    q: 'What is a storyline?',
    a: 'A group of articles about the same developing event. It stays open while new articles keep arriving.',
  },
];
