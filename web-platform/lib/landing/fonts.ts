import { IBM_Plex_Mono, IBM_Plex_Sans, IBM_Plex_Sans_Condensed } from 'next/font/google';

/** Fonts of the public pages. Import only from there, so the app routes do not preload them. */
const sans = IBM_Plex_Sans({ subsets: ['latin'], weight: ['400', '500', '600'], variable: '--plex-sans' });
const condensed = IBM_Plex_Sans_Condensed({ subsets: ['latin'], weight: ['500', '600'], variable: '--plex-condensed' });
const mono = IBM_Plex_Mono({ subsets: ['latin'], weight: ['400', '500'], variable: '--plex-mono', preload: false });

export const siteFonts = `${sans.variable} ${condensed.variable} ${mono.variable}`;
