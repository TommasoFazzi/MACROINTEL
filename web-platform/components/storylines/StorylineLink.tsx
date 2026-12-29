'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import Row from '@/components/ui/Row';
import { useStorylineDetail } from '@/hooks/useStories';
import { shorten } from '@/lib/briefing';
import { storylineHref, summaryPoints } from '@/lib/storylines';
import type { StorylineNode } from '@/types/stories';

const PREVIEW_DELAY_MS = 180;
const PREVIEW_WIDTH = 320;
const PREVIEW_GAP = 14;

/** Where the preview fits beside the row, left first; null when it would cover the row. */
function placeBeside(row: DOMRect): number | null {
  const left = row.left - PREVIEW_WIDTH - PREVIEW_GAP;
  if (left > 8) return left;
  const right = row.right + PREVIEW_GAP;
  return right + PREVIEW_WIDTH < window.innerWidth - 8 ? right : null;
}

function Preview({ node, anchor }: { node: StorylineNode; anchor: DOMRect }) {
  const { detail } = useStorylineDetail(node.id);
  const left = placeBeside(anchor);
  const [first] = summaryPoints(detail?.storyline.summary ?? node.summary);
  if (left === null) return null;
  return (
    <span
      aria-hidden
      style={{
        width: PREVIEW_WIDTH,
        left,
        top: Math.max(72, Math.min(window.innerHeight - 240, anchor.top - 10)),
      }}
      className="pointer-events-none fixed z-40 rounded-xl border border-edge bg-panel-raised p-4 text-[0.9375rem] leading-normal shadow-2xl"
    >
      <span className="block text-sm text-fg-muted">{node.community_name}</span>
      <span className="mb-1.5 mt-0.5 block font-semibold leading-snug text-ink">{node.title}</span>
      {first ? shorten(first, 170) : `${node.article_count} articles`}
    </span>
  );
}

/** A link to a storyline that shows a short preview while pointed at or focused. */
export default function StorylineLink({ node, note, className }: { node: StorylineNode; note?: ReactNode; className?: string }) {
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const show = (element: HTMLElement) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setAnchor(element.getBoundingClientRect()), PREVIEW_DELAY_MS);
  };
  const hide = () => {
    clearTimeout(timer.current);
    setAnchor(null);
  };

  return (
    <div
      onPointerEnter={(e) => e.pointerType === 'mouse' && show(e.currentTarget)}
      onPointerLeave={hide}
      onFocus={(e) => show(e.currentTarget)}
      onBlur={hide}
    >
      <Row href={storylineHref(node.id)} title={node.title} note={note} className={className} />
      {anchor && <Preview node={node} anchor={anchor} />}
    </div>
  );
}
