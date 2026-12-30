import Link from 'next/link';
import { ROMANIA_ENABLED } from '@/lib/features';
import { siteFonts } from '@/lib/landing/fonts';
import CookieButton from './CookieButton';
import s from './landing.module.css';

const LINKS: Array<[label: string, href: string]> = [
  ['Briefings', '/dashboard'],
  ['Storylines', '/stories'],
  ['Oracle', '/oracle'],
  ['Insights', '/insights'],
  ...(ROMANIA_ENABLED ? ([['Romania', '/romania']] as Array<[string, string]>) : []),
  ['Sources', '/#sources'],
  ['About', '/about'],
];

/** Footer of the public pages. */
export default function SiteFooter() {
  return (
    <footer className={`${s.site} ${s.footer} ${siteFonts}`}>
      <div className={s.wide}>
        <Link href="/" className={s.brand}>Macrointel</Link>
        {LINKS.map(([label, href]) => <Link key={href} href={href}>{label}</Link>)}
        <CookieButton />
        <a href="https://github.com/TommasoFazzi" target="_blank" rel="noopener noreferrer me" className={s.maker}>
          Made by Tommaso Fazzi<span aria-hidden="true"> ↗</span>
        </a>
      </div>
    </footer>
  );
}
