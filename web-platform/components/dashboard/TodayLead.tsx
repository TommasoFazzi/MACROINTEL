import HoverLink from '@/components/ui/HoverLink';
import Row from '@/components/ui/Row';
import { developmentName, shorten, splitFirstSentence, type Briefing } from '@/lib/briefing';
import { formatDay } from '@/lib/storylines';
import type { ReportDetail } from '@/types/dashboard';

const DEVELOPMENTS_SHOWN = 5;

/** The day's briefing at a glance: headline, one sentence, and a way into each development. */
export default function TodayLead({ report, briefing }: { report: ReportDetail; briefing: Briefing }) {
  const href = `/dashboard/report/${report.id}`;
  const [firstSentence] = splitFirstSentence(briefing.summary);
  return (
    <section aria-labelledby="today" className="rings rise self-center px-4 py-7 md:px-8 md:py-10 lg:self-stretch lg:content-center lg:pr-12">
      <p className="text-fg-muted">
        <time dateTime={report.report_date}>{formatDay(report.report_date, 'long')}</time>
      </p>
      <h1 id="today" className="page-title mb-4 mt-2">
        {report.content.title}
      </h1>
      {firstSentence && <p className="lead max-w-[56ch]">{firstSentence}</p>}
      {briefing.developments.length > 0 && (
        <>
          <h2 className="heading-3 mt-7">In this briefing</h2>
          <ul className="hits mt-1">
            {briefing.developments.slice(0, DEVELOPMENTS_SHOWN).map((d) => (
              <li key={d.id}>
                <Row href={`${href}#${d.id}`} title={shorten(developmentName(d), 78)} meta={<span className="hidden sm:inline">{d.topic}</span>} className="!py-2.5" />
              </li>
            ))}
          </ul>
        </>
      )}
      <HoverLink href={href} className="action mt-5">
        Read the full briefing
      </HoverLink>
    </section>
  );
}
