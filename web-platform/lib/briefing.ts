import type { BaseReport, ReportDetail, ReportSource } from '@/types/dashboard';
import { formatDay } from './storylines';
import { leadSummary, parseReport, type MacroDashboard, type ReportSection } from './parseReport';

/**
 * Turns the markdown of a report into the pieces the briefing page lays out: what happened
 * (developments with their sources and storylines), then the remaining sections as text.
 */

export interface Development {
  /** Anchor and React key, e.g. "d2". */
  id: string;
  topic: string;
  /** Older briefings have no headline per development. */
  title: string | null;
  facts: string[];
  /** Where the briefing steps back from the facts: what they mean for the markets. */
  context: string | null;
  /** Positions in the report's source list, starting from 1 as in the text. */
  articles: number[];
  /** Titles of the storylines this development belongs to. */
  storylines: string[];
}

export interface TrackedStoryline {
  title: string;
  text: string;
}

export interface Briefing {
  summary: string;
  macro: MacroDashboard | null;
  developments: Development[];
  tracked: TrackedStoryline[];
  sections: ReportSection[];
}

/** "[Article 3, Article 8]", "[Article 5](https://…)", "[Storyline 1, Article 2]" … */
const REFERENCE = /\s*\[((?:Storyline|Articles?)\s+\d+(?:\s*,\s*(?:(?:Storyline|Articles?)\s+)?\d+)*)\](?:\([^)\s]*\))?/gi;
/** "[Briefing 2026-12-27]" in a weekly, "[Weekly 2026-12-27]" in a recap: the report a statement comes from. */
const BASE_REFERENCE = /\s*\[(Briefing|Weekly)\s+(\d{4}-\d{2}-\d{2})\]/gi;
/** Where a development or a tracked storyline turns from the facts to the markets. */
const MACRO_LABEL = /\s*Macro connection:\s*/i;
const MAX_SUMMARY = 1200;

/** Expands "Article 1, 2, Storyline 3" into [kind, number] pairs. */
function readReference(inner: string): Array<['article' | 'storyline', number]> {
  let kind: 'article' | 'storyline' = 'article';
  return inner.split(',').map((part) => {
    if (/storyline/i.test(part)) kind = 'storyline';
    else if (/article/i.test(part)) kind = 'article';
    return [kind, Number(part.match(/\d+/)?.[0])];
  });
}

function references(text: string) {
  return [...text.matchAll(REFERENCE)].flatMap((m) => readReference(m[1]));
}

const plain = (markdown: string) =>
  markdown
    .replace(REFERENCE, '')
    .replace(BASE_REFERENCE, '')
    // Keep `__CITE__3__` whole: it is one of Oracle's citations, drawn by OracleMessage.
    .replace(/`([^`]*)`/g, (span, code: string) => (code.startsWith('__CITE__') ? span : code.replace(/_/g, ' ')))
    .replace(/\*+/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/** "1. 🚨 THE BIG PICTURE" or "🚨 1. THE BIG PICTURE" → "The big picture". Short all-caps names (TECH aside) are acronyms. */
export function cleanTitle(raw: string): string {
  const text = raw
    .replace(/\p{Extended_Pictographic}|\uFE0F/gu, '')
    .replace(/^\s*\d+\.\s*/, '')
    .replace(/[*_]/g, '')
    .replace(/:\s*$/, '')
    .trim();
  const isAcronym = text.length < 4;
  return text === text.toUpperCase() && !isAcronym ? text.charAt(0) + text.slice(1).toLowerCase() : text;
}

/** Splits "**Title** rest-of-line \n body" blocks. */
function titledBlocks(markdown: string): Array<{ title: string; body: string }> {
  return [...markdown.matchAll(/^\*\*(.+?)\*\*[^\n]*\n([\s\S]*?)(?=^\*\*[^\n]+\*\*|$(?![\s\S]))/gm)].map((m) => ({
    title: m[1],
    body: m[2],
  }));
}

function readTracker(section: ReportSection | undefined) {
  const byReference = new Map<string, string>();
  const tracked: TrackedStoryline[] = [];
  const content = section?.content ?? '';
  // Entry titles, in bold or not, sit at the start of a line and are followed by "| Momentum…".
  for (const m of content.matchAll(/^([^|\n]+)\|\s*Momentum[^\n]*\n([\s\S]*?)(?=^[^|\n]+\|\s*Momentum|$(?![\s\S]))/gm)) {
    const title = plain(m[1]);
    const [first] = references(m[2]);
    // Reference numbers have no legend; the first one in an entry is that entry's own.
    if (first && !byReference.has(first.join())) byReference.set(first.join(), title);
    const text = plain(m[2].replace(/^\s*[*-]\s+/gm, ''))
      .replace(/^Status:\s*/i, '')
      .replace(MACRO_LABEL, ' ');
    tracked.push({ title, text });
  }
  return { tracked, byReference };
}

function readDevelopments(section: ReportSection | undefined, byReference: Map<string, string>): Development[] {
  const developments: Development[] = [];
  const topics = section ? [section, ...section.children] : [];
  // Older briefings do not label the context: there it is the closing sentence.
  const isLabelled = topics.some(({ content }) => MACRO_LABEL.test(plain(content)));
  for (const { title: topic, content } of topics) {
    const titled = titledBlocks(content);
    const blocks = titled.length
      ? titled
      : content
          .split(/\n\s*\n/)
          .filter((p) => p.trim().length > 60)
          .map((body) => ({ title: '', body }));
    for (const { title, body } of blocks) {
      const refs = references(body);
      const [text, labelled] = plain(body).split(MACRO_LABEL);
      const sentences = splitSentences(text);
      const context = isLabelled ? (labelled ?? null) : sentences.length > 1 ? sentences.pop()! : null;
      developments.push({
        id: `d${developments.length}`,
        topic: topic === section?.title ? 'Developments' : cleanTitle(topic),
        title: title ? plain(title) : null,
        facts: sentences,
        context,
        articles: [...new Set(refs.filter(([kind]) => kind === 'article').map(([, n]) => n))],
        storylines: [...new Set(refs.flatMap((ref) => byReference.get(ref.join()) ?? []))],
      });
    }
  }
  return developments;
}

export function readBriefing(report: ReportDetail): Briefing {
  const { macro, sections } = parseReport(report.content.full_text);
  const find = (name: RegExp) => sections.find((s) => name.test(s.title));

  const lead = leadSummary(sections);
  const summary = lead.length <= MAX_SUMMARY ? plain(lead) : '';
  const { tracked, byReference } = readTracker(find(/storyline tracker/i));
  const developments = readDevelopments(find(/key developments/i), byReference);

  // Whatever was not turned into its own layout is still shown, as text.
  const consumed = [
    summary && /summary/i,
    developments.length > 0 && /key developments/i,
    tracked.length > 0 && /storyline tracker/i,
  ].filter((name): name is RegExp => name instanceof RegExp);
  return {
    summary,
    macro,
    developments,
    tracked,
    sections: sections.filter((s) => !consumed.some((name) => name.test(s.title))),
  };
}

/**
 * The articles the text cites, in source order. The stored list is longer: it also holds
 * articles that were selected but never given to the writer, so it must not be shown as "sources".
 */
export function citedArticles({ content, sources }: ReportDetail): ReportSource[] {
  const cited = new Set(references(content.full_text).flatMap(([kind, n]) => (kind === 'article' ? [n] : [])));
  return sources.filter((_, i) => cited.has(i + 1));
}

export interface CitedSentence {
  text: string;
  /** Position in the report's source list, starting from 1 as in the text. */
  article: number;
}

/** Adverbs that lean on the previous sentence, which is not shown with a sentence on its own. */
const CONNECTIVE = /^(?:Concurrently|Meanwhile|Additionally|Furthermore|Moreover|Simultaneously|Separately|In parallel), (\w)/;
/** Sentences that cannot be read without the one before. */
const DEPENDENT = /^(?:This|These|Those|That|It|They|Such|However)\b/;

/** Sentences of the key developments that rest on exactly one article. */
export function citedSentences(report: ReportDetail): CitedSentence[] {
  const { sections } = parseReport(report.content.full_text);
  const section = sections.find((s) => /key developments/i.test(s.title));
  const paragraphs = (section ? [section, ...section.children] : []).flatMap((s) => s.content.split(/\n+/));
  return paragraphs.flatMap((paragraph) =>
    // The mark survives `plain`, so each sentence keeps its own references.
    splitSentences(plain(paragraph.split(/\*{0,2}Macro connection/i)[0].replace(REFERENCE, (_, inner: string) =>
      readReference(inner).map(([kind, n]) => (kind === 'article' ? `\u27e6${n}\u27e7` : '')).join('')
    ))).flatMap((sentence) => {
      const articles = new Set([...sentence.matchAll(/\u27e6(\d+)\u27e7/g)].map((m) => Number(m[1])));
      if (articles.size !== 1 || DEPENDENT.test(sentence)) return [];
      const text = sentence
        .replace(/\s*\u27e6\d+\u27e7/g, '')
        .replace(CONNECTIVE, (_, first: string) => first.toUpperCase())
        .replace(/[.\s]+$/, '');
      return [{ text, article: [...articles][0] }];
    })
  );
}

/** The name of a development in lists: its headline, or the start of its first sentence. */
export function developmentName({ title, facts, context }: Development): string {
  if (title) return title;
  const first = (facts[0] ?? context ?? '').replace(/^In [^,]{3,24}, /, '').replace(/\.$/, '');
  return first.charAt(0).toUpperCase() + first.slice(1);
}

export function shorten(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, text.lastIndexOf(' ', max))}…`;
}

const FIELD_LINE =
  /^(Probability|Thesis|Assumes|Confirmed by|Denied by|Exposed sectors|Signal|OSINT|Watch|Status|Macro connection):/gm;

/**
 * Prepares a section for the markdown renderer: numbered links for articles, dated links for the
 * reports it is based on (a date that matches none is dropped), no internal
 * storyline numbers, no CODE_NAMES, and one paragraph per "Field: value" line instead of a
 * single block.
 */
export function readableMarkdown(content: string, sources: ReportSource[], basedOn: BaseReport[] = []): string {
  return content
    .replace(/^(#{1,6})\s+(.+)$/gm, (_, level: string, title: string) => `${level} ${cleanTitle(title)}`)
    .replace(/\p{Extended_Pictographic}\uFE0F? ?/gu, '')
    .replace(/(?<![\w/.-])[A-Z0-9]+(?:_[A-Z0-9]+)+(?![\w/])/g, (name) => name.replace(/_/g, ' '))
    .replace(/\n(?=\*{1,2}[^*\s])/g, '\n\n')
    .replace(REFERENCE, (_, inner: string) =>
      readReference(inner)
        .map(([kind, n]) => {
          const url = kind === 'article' ? webLink(sources[n - 1]?.link) : null;
          return url ? ` [${n}](<${url}>)` : '';
        })
        .join('')
    )
    .replace(BASE_REFERENCE, (_, kind: string, date: string) => {
      const type = /weekly/i.test(kind) ? 'weekly' : 'daily';
      const base = basedOn.find((r) => r.report_type === type && r.report_date === date);
      return base ? ` [${formatDay(date, 'short')}](/dashboard/report/${base.id})` : '';
    })
    .replace(/\\?\[(SIGNIFICANT|NOISE)\\?\]\s*/g, '')
    // Keep `__CITE__3__` whole: it is one of Oracle's citations, drawn by OracleMessage.
    .replace(/`([^`]*)`/g, (span, code: string) => (code.startsWith('__CITE__') ? span : code.replace(/_/g, ' ')))
    .replace(FIELD_LINE, '\n**$1.**');
}

/** Only web addresses: links come from feeds and must not carry another scheme. */
export function webLink(url: string | null | undefined): string | null {
  return url && /^https?:\/\//i.test(url) ? url : null;
}

export function siteName(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

/** Marks Cyrillic headlines so screen readers switch voice. */
export function languageOf(text: string): 'ru' | undefined {
  return /[\u0400-\u04ff]/.test(text) ? 'ru' : undefined;
}

/** Titles, initials and short forms whose dot does not end a sentence. */
const ABBREVIATION = /(?:^|[\s(“"'])(?:[A-Z]|St|Mr|Mrs|Ms|Dr|Gen|Lt|Col|Sgt|Sen|Rep|Gov|Prof|Jr|Sr|vs|No|Inc|Ltd|Corp|Co|approx|e\.g|i\.e|(?:[A-Z]\.)+[A-Z])\.$/;

export function splitSentences(text: string): string[] {
  const sentences: string[] = [];
  let open = false; // the last piece ended with an abbreviation: what follows belongs to it
  for (const piece of text.split(/(?<=[.!?][)”"']?)\s+(?=[A-Z0-9“"'(])/)) {
    if (open) sentences[sentences.length - 1] += ` ${piece}`;
    else if (piece.trim()) sentences.push(piece.trim());
    open = ABBREVIATION.test(piece);
  }
  return sentences;
}

export function splitFirstSentence(text: string): [first: string, rest: string] {
  const [first = '', ...rest] = splitSentences(text);
  return [first, rest.join(' ')];
}
