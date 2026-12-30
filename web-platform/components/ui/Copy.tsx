import Link from 'next/link';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { readableMarkdown } from '@/lib/briefing';
import type { BaseReport, ReportSource } from '@/types/dashboard';

const NO_SOURCES: ReportSource[] = [];
const NO_REPORTS: BaseReport[] = [];

interface CopyProps {
  content: string;
  /** Articles the text cites by number. */
  sources?: ReportSource[];
  /** Reports the text cites by date. */
  basedOn?: BaseReport[];
  components?: Components;
}

/** Text written in markdown by the pipeline or by Oracle. The look is `.copy` in shell/app.css. */
export default function Copy({ content, sources = NO_SOURCES, basedOn = NO_REPORTS, components }: CopyProps) {
  const defaults: Components = {
    a: ({ href, children }) => {
      const base = basedOn.find((r) => href === `/dashboard/report/${r.id}`);
      if (base)
        return (
          <Link href={href!} prefetch={false} className="cite" title={base.title ?? undefined} aria-label={`Briefing of ${String(children)}`}>
            {children}
          </Link>
        );
      const number = typeof children === 'string' && /^\d+$/.test(children) ? Number(children) : null;
      const title = number ? sources[number - 1]?.title : undefined;
      return (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className={title ? 'cite' : undefined}
          title={title}
          aria-label={title ? `Source ${number}: ${title}` : undefined}
        >
          {children}
        </a>
      );
    },
    table: ({ children }) => (
      <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Table">
        <table>{children}</table>
      </div>
    ),
  };
  return (
    <div className="copy">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={{ ...defaults, ...components }}>
        {readableMarkdown(content, sources, basedOn)}
      </ReactMarkdown>
    </div>
  );
}
