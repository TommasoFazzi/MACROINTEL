import type { ComparisonDelta as Delta } from '@/types/dashboard';

const GROUPS: Array<[keyof Delta, string]> = [
  ['new_developments', 'New since then'],
  ['trend_shifts', 'Changed direction'],
  ['persistent_themes', 'Still going on'],
  ['resolved_topics', 'No longer reported'],
];

/** What changed between two briefings. */
export function ComparisonDelta({ delta }: { delta: Delta }) {
  const groups = GROUPS.filter(([key]) => delta[key]?.length > 0);
  if (groups.length === 0) return <p className="text-fg-muted">No significant change between the two briefings.</p>;
  return (
    <div className="space-y-6">
      {groups.map(([key, title]) => (
        <section key={key}>
          <h4 className="heading-3">{title}</h4>
          <ul className="copy mt-2">
            {delta[key].map((item, i) => (
              <li key={i}>{item}</li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
