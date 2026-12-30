import localFont from 'next/font/local';

/**
 * Serif for long texts. Kept apart from `lib/fonts.ts`, which every page loads, so that only the
 * routes that import it download the file.
 */
export const editorialSerif = localFont({
  src: '../fonts/source-serif-4-latin.woff2',
  weight: '200 900',
  adjustFontFallback: 'Times New Roman',
  // Not `--font-serif`: that Tailwind token points to this one and would reference itself.
  variable: '--font-source-serif',
});
