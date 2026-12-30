import Row from '@/components/ui/Row';
import { QUESTION_KINDS } from '@/lib/oracleQuestions';

const EXAMPLES_SHOWN = 5;

/** Opening screen: what Oracle does and a few questions to start from. */
export function OracleEmptyState({ onQuery }: { onQuery: (q: string) => void }) {
  return (
    <div className="rise mx-auto w-full max-w-2xl py-8 md:py-14">
      <h1 className="page-title">What do you want to understand?</h1>
      <p className="lead mt-4 max-w-[52ch]">
        Oracle searches the articles, briefings and storylines collected here and answers with its sources.
      </p>
      <h2 className="heading-3 mt-9">Start from an example</h2>
      <ul className="hits mt-1">
        {QUESTION_KINDS.slice(0, EXAMPLES_SHOWN).map((kind) => (
          <li key={kind.label}>
            <Row
              title={kind.example}
              meta={<span className="hidden sm:inline">{kind.label}</span>}
              onClick={() => onQuery(kind.example)}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}
