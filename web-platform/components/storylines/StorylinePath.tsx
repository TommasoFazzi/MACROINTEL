'use client';

import { Fragment, useEffect, useRef, useState } from 'react';
import Row from '@/components/ui/Row';
import { chainBetween, reasonFor, type Neighbours } from '@/lib/connections';
import type { StorylineNode } from '@/types/stories';
import StorylineCard from './StorylineCard';

const NEXT_SHOWN = 6;

interface StorylinePathProps {
  /** Storylines followed so far, in order. */
  path: number[];
  focusId: number;
  nodeById: Map<number, StorylineNode>;
  neighbours: Neighbours;
  now: string | undefined;
  onFocus: (id: number) => void;
  /** Adds storylines after `after` and moves to `to`. */
  onContinue: (after: number, added: number[], to: number) => void;
  onClose: (id: number) => void;
  onHighlight: (id: number | null) => void;
}

/** What joins one step to the next: a shared name, storylines in between, or nothing. */
function Joint({ from, to, ...props }: { from: number; to: number } & Pick<StorylinePathProps, 'nodeById' | 'neighbours' | 'onContinue'>) {
  const a = props.nodeById.get(from);
  const b = props.nodeById.get(to);
  if (!a || !b) return <div className="h-3" />;
  const chain = chainBetween(props.neighbours, from, to);
  return (
    <div
      className={`ml-[1.4rem] min-h-5 border-l-[3px] py-2 pl-4 text-sm text-fg-muted ${
        chain?.length === 0 ? 'border-dot' : 'border-dotted border-edge'
      }`}
    >
      {chain === null
        ? 'No connection between these two'
        : chain.length === 0
          ? reasonFor(a, b)
          : (
            <>
              Connected through {chain.length === 1 ? 'one storyline' : `${chain.length} storylines`}.{' '}
              <button
                type="button"
                className="font-medium text-next underline-offset-4 hover:underline"
                onClick={() => props.onContinue(from, chain, chain[0])}
              >
                Show {chain.length === 1 ? 'it' : 'them'}
              </button>
            </>
          )}
    </div>
  );
}

/**
 * The reader's path through connected storylines: numbered steps, why each follows the one
 * before, and where the current one leads. Colours match the map: orange so far, blue next.
 */
export default function StorylinePath({ path, focusId, nodeById, neighbours, now, ...on }: StorylinePathProps) {
  const [alsoOpen, setAlsoOpen] = useState<ReadonlySet<number>>(new Set());
  const allOpen = path.every((id) => id === focusId || alsoOpen.has(id));
  const position = path.indexOf(focusId);
  const focus = nodeById.get(focusId);
  const ahead = (neighbours.get(focusId) ?? []).filter((id) => !path.includes(id) && nodeById.has(id));

  // Bring the step just opened into view, but not when the page arrives with one already open.
  const shown = useRef(focusId);
  useEffect(() => {
    if (shown.current === focusId) return;
    shown.current = focusId;
    document.getElementById(`step-${focusId}`)?.scrollIntoView({ block: 'start' });
  }, [focusId]);

  return (
    <section aria-labelledby="path-title">
      <div className="mb-3 flex items-baseline justify-between gap-4">
        <h1 id="path-title" className="heading-2">
          Your path
        </h1>
        {path.length > 1 && (
          <button
            type="button"
            className="text-sm font-medium text-fg-muted underline-offset-4 hover:text-ink hover:underline"
            onClick={() => setAlsoOpen(allOpen ? new Set() : new Set(path))}
          >
            {allOpen ? 'Fold the others' : 'Read all together'}
          </button>
        )}
      </div>

      <ol className="-mx-2">
        {path.map((id, i) => (
          <Fragment key={id}>
            {i > 0 && (
              <li aria-label="Link between the two">
                <Joint from={path[i - 1]} to={id} nodeById={nodeById} neighbours={neighbours} onContinue={on.onContinue} />
              </li>
            )}
            <li id={`step-${id}`} className="scroll-mt-[calc(46dvh+0.75rem)] lg:scroll-mt-3">
              <StorylineCard
                id={id}
                step={i + 1}
                current={id === focusId}
                expanded={id === focusId || alsoOpen.has(id)}
                preview={nodeById.get(id)}
                connectionCount={neighbours.get(id)?.length ?? 0}
                now={now}
                onSelect={() => on.onFocus(id)}
                onClose={() => on.onClose(id)}
              />
            </li>
          </Fragment>
        ))}
      </ol>

      {focus && (
        <section aria-labelledby="next-title" className="mt-7">
          <h2 id="next-title" className="heading-2">
            {ahead.length ? 'Where it leads next' : 'The end of this thread'}
          </h2>
          <p className="mt-1 text-[0.9375rem] text-fg-muted">
            {ahead.length
              ? `Connected to “${focus.title}”, strongest link first. In blue on the map.`
              : 'Nothing else is connected here. Go back a step, or choose another storyline below.'}
          </p>
          <ul className="hits mt-2">
            {ahead.slice(0, NEXT_SHOWN).map((id) => {
              const node = nodeById.get(id)!;
              const isElsewhere = node.community_id !== focus.community_id && node.community_name;
              return (
                <li key={id}>
                  <Row
                    title={node.title}
                    note={isElsewhere ? `${reasonFor(focus, node)}. In ${node.community_name}` : reasonFor(focus, node)}
                    lead={<span aria-hidden className="h-2.5 w-2.5 shrink-0 translate-y-px rounded-full bg-next" />}
                    onClick={() => on.onContinue(focusId, [id], id)}
                    onPointerEnter={() => on.onHighlight(id)}
                    onPointerLeave={() => on.onHighlight(null)}
                    onFocus={() => on.onHighlight(id)}
                    onBlur={() => on.onHighlight(null)}
                    className="hit-next !gap-3"
                  />
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {path.length > 1 && (
        <nav aria-label="Steps of the path" className="mt-4 flex gap-2.5">
          <button type="button" className="action action-quiet flex-1" disabled={position <= 0} onClick={() => on.onFocus(path[position - 1])}>
            Previous step
          </button>
          <button
            type="button"
            className="action action-quiet flex-1"
            disabled={position >= path.length - 1}
            onClick={() => on.onFocus(path[position + 1])}
          >
            Next step
          </button>
        </nav>
      )}
    </section>
  );
}
