import HoverLink from '@/components/ui/HoverLink';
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
        <HoverLink href="/" className={s.brand}>Macrointel</HoverLink>
        {LINKS.map(([label, href]) => <HoverLink key={href} href={href}>{label}</HoverLink>)}
        <CookieButton />
        <a href="https://github.com/TommasoFazzi" target="_blank" rel="noopener noreferrer me" className={s.maker}>
          Made by Tommaso Fazzi<span aria-hidden="true"> ↗</span>
        </a>
      </div>
    </footer>
  );
}
