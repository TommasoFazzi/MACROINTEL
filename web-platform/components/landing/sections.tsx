import HoverLink from '@/components/ui/HoverLink';
import type { BriefingLink, FrontPage, LongStories as LongStoriesData, NewArticles as NewArticlesData } from '@/lib/landing/frontPage';
import { FEED_COUNT, SOURCE_COUNT } from '@/lib/constants';
import { ORACLE_EXAMPLES, QUESTIONS, SOURCES } from '@/lib/landing/content';
import { plural, spelled } from '@/lib/landing/text';
import { formatDay, storylineHref } from '@/lib/storylines';
import s from './landing.module.css';

/** The front page sections that need no browser code, in page order. */

export function NewArticles({ news, today }: { news: NewArticlesData; today: boolean }) {
  return (
    <section className={s.moved} aria-labelledby="new-title">
      <div className={s.wide}>
        <h2 id="new-title">New articles {today ? 'this morning' : `on ${formatDay(news.day, 'short')}`}</h2>
        {news.top.map((story) => (
          <HoverLink key={story.id} className={s.gain} href={storylineHref(story.id)}>
            <p className={s.number}>+{story.added}</p>
            <p className={s.data}>
              {story.isNew ? 'articles, new storyline' : `articles, ${story.articles} in ${plural(Math.max(1, story.days), 'day')}`}
              {story.theme && <><br />{story.theme}</>}
            </p>
            <h3>{story.title}</h3>
          </HoverLink>
        ))}
      </div>
    </section>
  );
}

export function LongStories({ data }: { data: LongStoriesData }) {
  return (
    <section className={`${s.wide} ${s.long}`} aria-labelledby="long-title">
      <div>
        <h2 id="long-title">A story stays open while it lasts</h2>
        <p className={s.lead}>
          Articles about the same events are added to one storyline, from the first report to the latest.{' '}
          {spelled(data.count)} open storylines have grown for a week or more.
        </p>
      </div>
      <ul className={s.bars}>
        {data.stories.map((story) => (
          <li key={story.id}>
            <HoverLink href={storylineHref(story.id)}>
              {story.title} <span>{plural(story.days, 'day')}, {plural(story.articles, 'article')}</span>
            </HoverLink>
            <i style={{ marginLeft: `${story.start * 100}%`, width: `${(story.end - story.start) * 100}%` }} />
          </li>
        ))}
        <li className={`${s.axis} ${s.data}`} aria-hidden="true">
          <span>{formatDay(data.from, 'short')}</span>
          <span>{formatDay(data.to, 'short')}</span>
        </li>
      </ul>
    </section>
  );
}

export function Briefings({ editions }: { editions: BriefingLink[] }) {
  return (
    <section className={`${s.wide} ${s.editions}`} aria-labelledby="editions-title">
      <h2 id="editions-title">A briefing for the day, the week and the month</h2>
      <p className={s.lead}>The latest edition of each.</p>
      {editions.map((edition) => (
        <article key={edition.kind} className={s.edition}>
          <div>
            <h3>{edition.kind}</h3>
            <p className={s.data}>{edition.period}<br />{edition.detail}</p>
          </div>
          <p className={s.title}>{edition.title}</p>
          <HoverLink className={s.link} href={`/dashboard/report/${edition.id}`}>Read the {edition.kind.toLowerCase()}</HoverLink>
        </article>
      ))}
    </section>
  );
}

export function AskArchive({ archive }: { archive: FrontPage['archive'] }) {
  return (
    <section className={`${s.section} ${s.oracle}`} aria-labelledby="oracle-title">
      <div className={`${s.wide} ${s.halves}`}>
        <div>
          <h2 id="oracle-title">Ask the archive</h2>
          <p className={s.lead}>
            Oracle searches {archive ? plural(archive.articles, 'article') : 'the article archive'} and the open
            storylines, then answers with the articles it used. It can also look up OpenSanctions, UCDP conflict events,
            IMF forecasts, World Bank country data and daily market prices. A question can take a minute.
          </p>
        </div>
        <div className={s.examples}>
          {ORACLE_EXAMPLES.map((question) => (
            <HoverLink key={question} href={`/oracle?q=${encodeURIComponent(question)}`}>
              {question}<span aria-hidden="true">›</span>
            </HoverLink>
          ))}
        </div>
      </div>
    </section>
  );
}

export function Sources({ archive }: { archive: FrontPage['archive'] }) {
  const since = archive?.since
    ? new Date(archive.since).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
    : null;
  return (
    <section className={`${s.light} ${s.sources}`} id="sources" aria-labelledby="sources-title">
      <div className={s.wide}>
        <h2 id="sources-title">{FEED_COUNT} chosen feeds from {SOURCE_COUNT} sources</h2>
        <p>
          Each source has a score from 1 to 5, set by hand. Research institutes and official bodies score highest, then
          specialist and investigative outlets, then general media. When two archive results are similar, the higher score
          goes first.
        </p>
        <div className={s.areas}>
          {SOURCES.map(({ area, names }) => (
            <div key={area}><h3>{area}</h3><p>{names.join(', ')}</p></div>
          ))}
        </div>
        <p>
          {archive && `${plural(archive.articles, 'article')} collected${since ? ` since ${since}` : ''}. `}
          Language models write the briefings; numbered sources let you check them. Seven sources have the top score:
          Chatham House, CSIS, RAND, RUSI, Council on Foreign Relations, Congressional Research Service and ECB.
        </p>
      </div>
    </section>
  );
}

export function Questions() {
  return (
    <section className={`${s.light} ${s.questions}`} id="faq" aria-labelledby="faq-title">
      <div className={`${s.wide} ${s.halves}`}>
        <h2 id="faq-title">Questions</h2>
        <div>
          {QUESTIONS.map(({ q, a }, i) => (
            <details key={q} open={i === 0}><summary>{q}</summary><p>{a}</p></details>
          ))}
        </div>
      </div>
    </section>
  );
}
