import Link from 'next/link';
import { siteFonts } from '@/lib/landing/fonts';
import s from './landing.module.css';

/** Header of the public pages. */
export default function SiteHeader() {
  return (
    <header className={`${s.site} ${s.header} ${siteFonts}`}>
      <div className={s.wide}>
        <Link href="/" className={s.brand}>
          <svg viewBox="0 0 40 40" fill="none" aria-hidden="true">
            <circle cx="20" cy="20" r="17.5" stroke="#ff7d47" strokeWidth="3" />
            <circle cx="20" cy="20" r="10.5" stroke="#45bdf0" strokeWidth="2.4" />
            <circle cx="20" cy="20" r="4" fill="#ff7d47" />
          </svg>
          Macrointel
        </Link>
        <nav aria-label="Main">
          <Link href="/#how">How it works</Link>
          <Link href="/#sources">Sources</Link>
          <Link href="/dashboard">Open the app</Link>
        </nav>
      </div>
    </header>
  );
}
