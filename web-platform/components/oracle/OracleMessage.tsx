import Copy from '@/components/ui/Copy';
import { preprocessCitations } from '@/lib/oracleCitations';
import type { OracleChatMessage } from '@/types/oracle';

export function UserBubble({ msg }: { msg: OracleChatMessage }) {
  return (
    <div className="mx-auto mb-6 flex w-full max-w-2xl justify-end">
      <p className="max-w-[80%] whitespace-pre-wrap rounded-xl bg-panel-raised px-4 py-2.5 leading-relaxed text-ink">
        <span className="sr-only">You asked: </span>
        {msg.content}
      </p>
    </div>
  );
}

export function AssistantBubble({ msg, onCitationClick }: { msg: OracleChatMessage; onCitationClick: (n: number) => void }) {
  const seconds = typeof msg.metadata?.execution_time === 'number' ? msg.metadata.execution_time : null;
  const sourceCount = msg.sources?.length ?? 0;
  const steps = msg.query_plan?.execution_steps ?? [];
  const facts = [
    sourceCount > 0 && `${sourceCount} ${sourceCount === 1 ? 'source' : 'sources'}`,
    seconds !== null && `${Math.round(seconds)} seconds`,
  ].filter(Boolean);

  return (
    <article aria-label="Oracle's answer" className="mx-auto mb-9 w-full max-w-2xl">
      <Copy
        content={preprocessCitations(msg.content, msg.sourceOffset ?? 0)}
        components={{
          // preprocessCitations turns "[3]" into the code span `__CITE__3__`.
          code: ({ children }) => {
            const number = /^__CITE__(\d+)__$/.exec(String(children))?.[1];
            if (!number) return <code>{children}</code>;
            return (
              <button type="button" className="cite" aria-label={`Show source ${number}`} onClick={() => onCitationClick(Number(number))}>
                {number}
              </button>
            );
          },
        }}
      />
      {facts.length > 0 && <p className="mt-3 text-sm text-fg-muted">{facts.join(', ')}</p>}
      {steps.length > 0 && (
        <details className="mt-1 text-sm text-fg-muted">
          <summary className="w-fit cursor-pointer py-1.5 hover:text-ink">How it searched</summary>
          <ol className="list-decimal space-y-1 pl-5">
            {steps.map((step, i) => (
              <li key={i}>{step.description}</li>
            ))}
          </ol>
        </details>
      )}
    </article>
  );
}
