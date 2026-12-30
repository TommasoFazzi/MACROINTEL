import StorylineLink from '@/components/storylines/StorylineLink';
import Copy from '@/components/ui/Copy';
import Emphasis from '@/components/ui/Emphasis';
import Row from '@/components/ui/Row';
import {
  cleanTitle,
  siteName,
  webLink,
  type Development,
  type TrackedStoryline,
} from '@/lib/briefing';
import { plural } from '@/lib/landing/text';
import type { ReportSection } from '@/lib/parseReport';
import type { BaseReport, ReportSource } from '@/types/dashboard';
import type { StorylineNode } from '@/types/stories';

export function SourceRow({ source, className }: { source: ReportSource; className?: string }) {
  const url = webLink(source.link);
  return url ? (
    <Row href={url} title={source.title} note={siteName(url)} className={className} />
  ) : (
    <p className="py-2.5">{source.title}</p>
  );
}

interface DevelopmentProps {
  development: Development;
  sources: ReportSource[];
  storylineByTitle: (title: string) => StorylineNode | undefined;
}

/** One development: the facts and their context, with sources and storyline beside them. */
export function DevelopmentArticle({ development: d, sources, storylineByTitle }: DevelopmentProps) {
  const storylines = d.storylines.flatMap((title) => storylineByTitle(title) ?? []);
  const cited = d.articles.flatMap((n) => sources[n - 1] ?? []);
  // Without a title of its own, the first sentence is the headline.
  const headline = d.title || d.facts[0] || d.context;
  const [first, ...others] = d.title ? d.facts : d.facts.slice(1);
  return (
    <article
      id={d.id}
      className="grid gap-x-10 gap-y-5 border-b border-line pb-10 [&:not(:first-of-type)]:pt-10 xl:grid-cols-[minmax(0,1fr)_18.75rem]"
    >
      <div className="max-w-[66ch]">
        <p className="text-sm font-medium text-next">{d.topic}</p>
        <h3 className="item mb-3 mt-1">{headline}</h3>
        {first && (
          <p className="lead">
            <Emphasis>{first}</Emphasis>
          </p>
        )}
        {others.length > 0 && (
          <p className="mt-3 leading-[1.68]">
            <Emphasis>{others.join(' ')}</Emphasis>
          </p>
        )}
        {d.context && d.context !== headline && (
          <div className="context mt-5">
            <h4>Context</h4>
            {d.context}
          </div>
        )}
      </div>
      <div className="space-y-4">
        {storylines.length > 0 && (
          <section>
            <h4 className="heading-3">Follow this storyline</h4>
            <ul className="hits">
              {storylines.map((n) => (
                <li key={n.id}>
                  <StorylineLink node={n} className="!py-2.5 text-[0.9375rem]" />
                </li>
              ))}
            </ul>
          </section>
        )}
        {cited.length > 0 && (
          <section>
            <h4 className="heading-3">Sources</h4>
            <ul className="hits">
              {cited.map((source, i) => (
                <li key={i}>
                  <SourceRow source={source} className="!py-2.5 text-[0.9375rem]" />
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </article>
  );
}

interface TextSectionProps {
  id: string;
  section: ReportSection;
  sources: ReportSource[];
  basedOn: BaseReport[];
}

/** Any other section of the report, as formatted text. */
export function TextSection({ id, section, sources, basedOn }: TextSectionProps) {
  return (
    <section id={id} className="border-b border-line py-9 first:pt-0">
      <h3 className="item mb-3">{cleanTitle(section.title)}</h3>
      {section.content && <Copy content={section.content} sources={sources} basedOn={basedOn} />}
      {section.children.map((child, i) => (
        <div key={i} className="mt-6">
          <h4 className="mb-2 text-lg">{cleanTitle(child.title)}</h4>
          <Copy content={child.content} sources={sources} basedOn={basedOn} />
        </div>
      ))}
    </section>
  );
}

/** The storylines the briefing says to keep an eye on. */
export function TrackedStorylines({
  id,
  tracked,
  storylineByTitle,
}: {
  id: string;
  tracked: TrackedStoryline[];
  storylineByTitle: DevelopmentProps['storylineByTitle'];
}) {
  return (
    <section id={id} className="border-b border-line py-9 first:pt-0">
      <h3 className="item mb-2">Storylines to follow</h3>
      <ul className="hits max-w-[72ch]">
        {tracked.map(({ title, text }) => {
          const node = storylineByTitle(title);
          return (
            <li key={title}>
              {node ? (
                <StorylineLink node={node} note={<span className="text-[0.9375rem] leading-relaxed text-foreground">{text}</span>} />
              ) : (
                <p className="py-3 font-medium leading-snug">
                  {title}
                  <span className="mt-0.5 block text-[0.9375rem] font-normal leading-relaxed">{text}</span>
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Every article the briefing cites, folded away until asked for. */
export function CitedArticles({ id, articles }: { id: string; articles: ReportSource[] }) {
  if (articles.length === 0) return null;
  return (
    <details id={id} className="group border-b border-line py-7">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-3 rounded-lg text-2xl font-[650] text-ink transition-colors duration-instant hover:text-primary [&::-webkit-details-marker]:hidden">
        <span
          aria-hidden
          className="h-2 w-2 rotate-45 border-r-2 border-t-2 border-fg-muted transition-transform group-open:rotate-[135deg]"
        />
        {plural(articles.length, 'article')} cited
      </summary>
      <ul className="hits mt-2 max-w-[72ch]">
        {articles.map((source, i) => (
          <li key={i}>
            <SourceRow source={source} className="!py-2.5 text-[0.9375rem]" />
          </li>
        ))}
      </ul>
    </details>
  );
}
