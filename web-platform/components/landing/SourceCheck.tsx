'use client';

import { Fragment, useState } from 'react';
import type { Claim } from '@/lib/landing/frontPage';
import { formatDay } from '@/lib/storylines';
import s from './landing.module.css';

/** The API gives UTC timestamps, with or without an offset. */
const utcTime = (iso: string) => iso.slice(11, 16);

function Source({ claim, rows }: { claim: Claim; rows: number }) {
  return (
    // One row more than the sentences: a tall source grows that row, not the sentences.
    <div className={s.source} style={{ gridRow: `1 / span ${rows + 1}` }} aria-live="polite">
      <p className={s.data}>
        Source {claim.number}, {claim.outlet}
        {claim.publishedAt && `, ${formatDay(claim.publishedAt, 'short')}, ${utcTime(claim.publishedAt)} UTC`}
      </p>
      <h3 lang={claim.language}>{claim.title}</h3>
      {claim.language === 'ru' && <p className={s.original}>Original title in Russian.</p>}
      {claim.report && <p>What it reports: {claim.report}</p>}
      <a className={s.link} href={claim.link} target="_blank" rel="noopener noreferrer">
        Open the article at {claim.outlet} <span aria-hidden="true">↗</span>
      </a>
    </div>
  );
}

/** Sentences of the briefing: choosing one shows the article it cites. */
export default function SourceCheck({ claims, today }: { claims: Claim[]; today: boolean }) {
  const [chosen, setChosen] = useState(0);
  return (
    <section className={`${s.section} ${s.light}`} aria-labelledby="check-title">
      <div className={s.wide}>
        <h2 id="check-title">Check a sentence against its source</h2>
        <p className={s.lead}>
          These sentences are from {today ? 'this morning’s' : 'the latest'} briefing. Choose one to see the article it cites.
        </p>
        <div className={s.check}>
          {claims.map((claim, i) => (
            <Fragment key={claim.number}>
              <button type="button" className={s.claim} aria-pressed={chosen === i} onClick={() => setChosen(i)}>
                {claim.text}&nbsp;<span>[{claim.number}]</span>
              </button>
              {chosen === i && <Source claim={claim} rows={claims.length} />}
            </Fragment>
          ))}
        </div>
      </div>
    </section>
  );
}
