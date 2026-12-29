/**
 * Shared community color palette.
 *
 * Used by the landing page and TacticalMap (/map), so that community colors are consistent
 * between them. The storylines map (/stories) uses position instead of colour.
 *
 * Every view assigns colours with `buildCommunityColorMap`. Theme ids are persistent
 * and grow over time (1, 2, 7, … 29), so a plain `id % 15` would give two themes the
 * same colour.
 *
 * Mirrored 1:1 as CSS custom properties `--data-1`..`--data-15` (+ `--data-other`,
 * `--data-singleton`) in app/globals.css, so the landing page's live-graph scene
 * (canvas) reads the same colors. Keep both in sync manually —
 * mapbox/canvas consumers need literal JS color strings, not CSS var() refs.
 */

export const COMMUNITY_PALETTE: readonly string[] = [
  '#FF6B35', // 0  orange
  '#00A8E8', // 1  cyan
  '#39D353', // 2  green
  '#FFD700', // 3  gold
  '#FF4081', // 4  pink
  '#7B61FF', // 5  purple
  '#00E5CC', // 6  teal
  '#FF7043', // 7  deep-orange
  '#E040FB', // 8  magenta
  '#00BFA5', // 9  emerald
  '#FFAB40', // 10 amber
  '#448AFF', // 11 blue
  '#FF5252', // 12 red
  '#69F0AE', // 13 mint
  '#40C4FF', // 14 light-blue
] as const;

// "Others" bucket — a real community that fell outside the top-N palette.
export const COMMUNITY_OTHER = '#2A3A4A';

// Singleton / isolated storyline (community_id === null, degree=0). Distinct
// neutral gray so isolated nodes read differently from the "Others" bucket.
// See Phase 1F task 1.23 / design.md § Decision 12.
export const SINGLETON_COLOR = '#6B7280';

/**
 * Assign a distinct colour to each community id: `id % palette` when that slot is free,
 * otherwise the next free slot. Ids are taken in ascending order, so a theme keeps its
 * colour when others grow or shrink. Beyond the palette size, ids get COMMUNITY_OTHER.
 */
export function buildCommunityColorMap(ids: Iterable<number | null | undefined>): Map<number, string> {
  const size = COMMUNITY_PALETTE.length;
  const unique = [...new Set(ids)].filter((id): id is number => id != null).sort((a, b) => a - b);
  const taken = new Set<number>();
  const colors = new Map<number, string>();
  for (const id of unique) {
    if (taken.size === size) {
      colors.set(id, COMMUNITY_OTHER);
      continue;
    }
    let slot = id % size;
    while (taken.has(slot)) slot = (slot + 1) % size;
    taken.add(slot);
    colors.set(id, COMMUNITY_PALETTE[slot]);
  }
  return colors;
}

/** Colour of one storyline: neutral gray when it belongs to no community. */
export function communityColor(colors: Map<number, string>, id: number | null | undefined): string {
  if (id == null) return SINGLETON_COLOR;
  return colors.get(id) ?? COMMUNITY_OTHER;
}

/** Mapbox GL paint value that maps `primary_community_id` to its colour. */
export function buildCommunityColorExpr(colors: Map<number, string>): mapboxgl.Expression | string {
  if (colors.size === 0) return COMMUNITY_OTHER; // 'match' needs at least one branch
  return [
    'match',
    ['coalesce', ['get', 'primary_community_id'], -1],
    ...[...colors].flat(),
    COMMUNITY_OTHER,
  ] as mapboxgl.Expression;
}
