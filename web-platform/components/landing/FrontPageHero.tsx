import HoverLink from '@/components/ui/HoverLink';
import type { FrontPage } from '@/lib/landing/frontPage';
import { FEED_COUNT } from '@/lib/constants';
import { plural } from '@/lib/landing/text';
import { formatDay } from '@/lib/storylines';
import ThemeMap from './ThemeMap';
import s from './landing.module.css';

/** Beyond this many characters the headline gets the smaller size. */
const LONG_HEADLINE = 48;

/** The day's headline next to the map of open storylines. */
export default function FrontPageHero({ page, today }: { page: FrontPage; today: boolean }) {
  const { daily, map, newArticles } = page;
  return (
    <div className={s.open}>
      <div className={s.wide}>
        <div className={`${s.dateline} ${s.data}`}>
          {daily && <b>{formatDay(daily.day, 'long')}</b>}
          {newArticles && (
            <span>{plural(newArticles.total, 'article')} added to {plural(newArticles.storylines, 'storyline')}</span>
          )}
          {page.openStorylines !== null && <span>{plural(page.openStorylines, 'storyline')} open</span>}
        </div>
        <div className={s.front}>
          <div className={s.words}>
            {daily && (
              <p className={s.eyebrow}>
                {today ? 'Today’s briefing' : 'Latest briefing'}
                {daily.publishedAt && <span> published {daily.publishedAt.slice(11, 16)} UTC</span>}
              </p>
            )}
            <h1 className={s.headline} data-long={(daily?.headline.length ?? 0) > LONG_HEADLINE ? '' : undefined}>
              {daily?.headline ?? 'A daily world briefing you can check'}
            </h1>
            {daily?.second && <p className={s.second}>{daily.second}</p>}
            <p className={s.say}>
              Macrointel reads {FEED_COUNT} chosen feeds every night and writes a briefing with numbered sources you can
              open. Storylines stay open while news keeps arriving, and you can ask the archive questions. Free, no account.
            </p>
            <div className={s.actions}>
              <HoverLink className={s.button} href={daily ? `/dashboard/report/${daily.id}` : '/dashboard'}>
                {daily ? `Read ${today ? 'today’s' : 'the latest'} briefing` : 'Open the app'}
              </HoverLink>
              <a className={s.link} href={page.scene ? '#how' : '#sources'}>How it works</a>
            </div>
          </div>
          {map && <ThemeMap map={map} />}
        </div>
      </div>
    </div>
  );
}
