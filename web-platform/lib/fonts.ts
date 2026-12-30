import localFont from 'next/font/local';

/**
 * Fonts of the app. The files are in `fonts/`, so a build needs no request to Google. These are the
 * Latin letters; accented and Cyrillic ones are in `fonts/extended.css`, under "<name> Extended".
 */
export const geistSans = localFont({
  src: '../fonts/geist-latin.woff2',
  weight: '100 900',
  variable: '--font-geist-sans',
});

export const geistMono = localFont({
  src: '../fonts/geist-mono-latin.woff2',
  weight: '100 900',
  variable: '--font-geist-mono',
});
