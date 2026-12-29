import type { MacroDashboard } from '@/lib/parseReport';

/** No green or red: a rise is not always good news. */
function Change({ label }: { label: string }) {
  if (!/^[+-]/.test(label)) return <>{label}</>;
  const up = label.startsWith('+');
  return (
    <>
      <span aria-hidden>{up ? '▲' : '▼'}</span>
      <span className="sr-only">{up ? 'up' : 'down'}</span> {label.slice(1)}
    </>
  );
}

/** Market figures at the time of a briefing, in one quiet line under the top bar. */
export default function MarketStrip({ macro }: { macro: MacroDashboard | null }) {
  if (!macro || macro.tickers.length === 0) return null;
  const mood = macro.riskRegime.replace(/_/g, ' ').toLowerCase();
  return (
    <section aria-label="Markets" tabIndex={0} className="relative overflow-x-auto border-b [scrollbar-width:none] border-line bg-panel px-4 text-sm md:px-8">
      <dl className="flex w-max divide-x divide-line text-fg-muted">
        <div className="flex gap-1.5 py-2.5 pr-5">
          <dt>Markets</dt>
          <dd className="font-medium text-ink">{mood.charAt(0).toUpperCase() + mood.slice(1)}</dd>
        </div>
        {macro.tickers.map((t, i) => (
          <div key={`${t.symbol}-${i}`} className="flex gap-1.5 px-5 py-2.5 last:pr-0">
            <dt>{t.symbol}</dt>
            <dd>
              <span className="mr-1.5 font-medium text-ink">{t.value}</span>
              <Change label={t.label} />
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
