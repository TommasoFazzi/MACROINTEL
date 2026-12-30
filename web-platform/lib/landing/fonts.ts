import localFont from 'next/font/local';

/** Fonts of the public pages. Import only from there, so the app routes do not preload them. */
const sans = localFont({
  src: '../../fonts/plex-sans-latin.woff2',
  weight: '400 600',
  variable: '--plex-sans',
});
const condensed = localFont({
  src: [
    { path: '../../fonts/plex-condensed-500-latin.woff2', weight: '500' },
    { path: '../../fonts/plex-condensed-600-latin.woff2', weight: '600' },
  ],
  variable: '--plex-condensed',
});
const mono = localFont({
  src: [
    { path: '../../fonts/plex-mono-400-latin.woff2', weight: '400' },
    { path: '../../fonts/plex-mono-500-latin.woff2', weight: '500' },
  ],
  variable: '--plex-mono',
  preload: false,
});

export const siteFonts = `${sans.variable} ${condensed.variable} ${mono.variable}`;
