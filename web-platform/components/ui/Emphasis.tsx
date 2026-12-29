import { Fragment } from 'react';

/** Amounts worth finding at a glance: money, percentages and counts with a unit. */
const FIGURE =
  /((?:[$€£]\s?\d[\d,.]*\d|[$€£]\s?\d)(?:\s?(?:million|billion|trillion|bn|tn|[mbk])\b)?|[+-]?\d[\d,.]*\s?(?:%|percent\b)|\d[\d,.]*\s?(?:million|billion|trillion|bn|tn)\b|\d{1,3}(?:,\d{3})+)/gi;

/** Text with its key figures in bold, so that numbers stand out while skimming. */
export default function Emphasis({ children }: { children: string }) {
  return (
    <>
      {children.split(FIGURE).map((part, i) =>
        i % 2 ? (
          <strong key={i} className="font-semibold text-ink">
            {part}
          </strong>
        ) : (
          <Fragment key={i}>{part}</Fragment>
        )
      )}
    </>
  );
}
