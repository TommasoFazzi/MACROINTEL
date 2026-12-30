import type { Theme } from '@/lib/storylines';
import type { StorylineEdge, StorylineNode } from '@/types/stories';

export interface Point {
  x: number;
  y: number;
}

export interface MapTheme extends Point {
  id: number;
  name: string;
  radius: number;
}

export type MapNode = StorylineNode & Point;

export interface MapData {
  themes: MapTheme[];
  nodes: MapNode[];
  links: Array<[MapNode, MapNode]>;
  /** How many links join each pair of themes. */
  bridges: Array<[MapTheme, MapTheme, number]>;
  /** Connected storylines, strongest link first. */
  neighbours: Map<number, MapNode[]>;
}

const NODE_GAP = 27;
const THEME_GAP = 74; // room for the theme's name
const ASPECT = 1.35; // width / height the themes are arranged for
const ARRANGEMENTS = 40;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

/** Seeded, so the same storylines always give the same map. */
function randomFrom(seed: number) {
  return () => (seed = (seed * 16807) % 2147483647) / 2147483647;
}

/** Push two points towards the distance they should have, half each. */
function nudge(a: Point, b: Point, amount: number, dx: number, dy: number) {
  a.x += dx * amount;
  a.y += dy * amount;
  b.x -= dx * amount;
  b.y -= dy * amount;
}

/** Themes are discs that attract each other when linked and never overlap. */
function arrangeThemes(radii: number[], weight: (i: number, j: number) => number): Point[] {
  const random = randomFrom(1);
  let best: { cost: number; points: Point[] } | null = null;
  const total = radii.reduce((sum, _, i) => sum + radii.reduce((s, _r, j) => (j > i ? s + weight(i, j) : s), 0), 0) || 1;

  for (let attempt = 0; attempt < ARRANGEMENTS; attempt++) {
    const points = radii.map(() => ({ x: (random() - 0.5) * 900, y: (random() - 0.5) * 700 }));
    for (let step = 0; step < 500; step++) {
      const strength = 0.05 * (1 - step / 640);
      points.forEach((a, i) => {
        a.x -= (a.x * strength * 0.5) / ASPECT;
        a.y -= a.y * strength * 0.5 * ASPECT;
        for (let j = i + 1; j < points.length; j++) {
          const b = points[j];
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const distance = Math.hypot(dx, dy) || 1;
          const excess = distance - (radii[i] + radii[j] + THEME_GAP);
          nudge(a, b, (excess < 0 ? excess / 2 : (strength * weight(i, j) * excess) / 25) / distance, dx, dy);
        }
      });
    }
    const left = Math.min(...points.map((p, i) => p.x - radii[i]));
    const right = Math.max(...points.map((p, i) => p.x + radii[i]));
    const top = Math.min(...points.map((p, i) => p.y - radii[i]));
    const bottom = Math.max(...points.map((p, i) => p.y + radii[i]));
    let linkLength = 0;
    points.forEach((a, i) => {
      for (let j = i + 1; j < points.length; j++) linkLength += weight(i, j) * Math.hypot(a.x - points[j].x, a.y - points[j].y);
    });
    // Short links between related themes, in a shape that fills the screen.
    const cost = linkLength / total + Math.max((right - left) / ASPECT, bottom - top) * 1.6;
    if (!best || cost < best.cost) {
      best = { cost, points: points.map((p) => ({ x: p.x - (left + right) / 2, y: p.y - (top + bottom) / 2 })) };
    }
  }
  return best?.points ?? [];
}

/** Storylines inside a theme: linked ones close together, evenly spread in the disc. */
function arrangeNodes(count: number, links: Array<[number, number]>, radius: number): Point[] {
  const points = Array.from({ length: count }, (_, i) => {
    const r = radius * Math.sqrt((i + 0.5) / count);
    return { x: r * Math.cos(i * GOLDEN_ANGLE), y: r * Math.sin(i * GOLDEN_ANGLE) };
  });
  const keepInside = (p: Point) => {
    const distance = Math.hypot(p.x, p.y);
    if (distance > radius) {
      p.x *= radius / distance;
      p.y *= radius / distance;
    }
  };
  for (let step = 0; step < 300; step++) {
    const strength = 0.2 * (1 - step / 300);
    for (const [i, j] of links) {
      const dx = points[j].x - points[i].x;
      const dy = points[j].y - points[i].y;
      const distance = Math.hypot(dx, dy) || 1;
      nudge(points[i], points[j], (strength * (distance - NODE_GAP - 5)) / distance, dx, dy);
    }
    for (let i = 0; i < count; i++) {
      for (let j = i + 1; j < count; j++) {
        const dx = points[j].x - points[i].x;
        const dy = points[j].y - points[i].y;
        const distance = Math.hypot(dx, dy) || 0.1;
        if (distance < NODE_GAP) nudge(points[i], points[j], (0.4 * (distance - NODE_GAP)) / distance, dx, dy);
      }
    }
    points.forEach(keepInside);
  }
  // Fill the disc: ignore the few outliers when measuring how far the group reaches.
  const reach = points.map((p) => Math.hypot(p.x, p.y)).sort((a, b) => a - b)[Math.floor(count * 0.92)] || radius;
  const scale = Math.min(1.6, radius / reach);
  for (const p of points) {
    p.x *= scale;
    p.y *= scale;
    keepInside(p);
  }
  return points;
}

export function layoutMap(groups: Theme[], edges: StorylineEdge[]): MapData {
  const themeOf = new Map<number, number>();
  groups.forEach((g, i) => g.storylines.forEach((n) => themeOf.set(n.id, i)));
  const known = edges.filter((e) => themeOf.has(e.source) && themeOf.has(e.target));

  const pairs = new Map<string, number>();
  const key = (i: number, j: number) => (i < j ? `${i}-${j}` : `${j}-${i}`);
  for (const { source, target } of known) {
    const i = themeOf.get(source)!;
    const j = themeOf.get(target)!;
    if (i !== j) pairs.set(key(i, j), (pairs.get(key(i, j)) ?? 0) + 1);
  }

  const radii = groups.map((g) => 20 * Math.sqrt(g.storylines.length) + 14);
  const centres = arrangeThemes(radii, (i, j) => pairs.get(key(i, j)) ?? 0);
  const themes = groups.map((g, i) => ({ id: g.id, name: g.name, radius: radii[i], ...centres[i] }));

  const nodeById = new Map<number, MapNode>();
  groups.forEach((group, g) => {
    // By id, not by momentum: a new score must not move the dots around.
    const members = [...group.storylines].sort((a, b) => a.id - b.id);
    const index = new Map(members.map((n, i) => [n.id, i]));
    const inner = known
      .filter((e) => index.has(e.source) && index.has(e.target))
      .map((e): [number, number] => [index.get(e.source)!, index.get(e.target)!]);
    arrangeNodes(members.length, inner, radii[g] - 10).forEach((p, i) =>
      nodeById.set(members[i].id, { ...members[i], x: centres[g].x + p.x, y: centres[g].y + p.y })
    );
  });

  const neighbours = new Map<number, MapNode[]>([...nodeById.keys()].map((id) => [id, []]));
  const links = [...known]
    .sort((a, b) => b.weight - a.weight)
    .map((e): [MapNode, MapNode] => {
      const a = nodeById.get(e.source)!;
      const b = nodeById.get(e.target)!;
      neighbours.get(a.id)!.push(b);
      neighbours.get(b.id)!.push(a);
      return [a, b];
    });

  return {
    themes,
    nodes: [...nodeById.values()],
    links,
    bridges: [...pairs].map(([pair, count]) => {
      const [i, j] = pair.split('-').map(Number);
      return [themes[i], themes[j], count];
    }),
    neighbours,
  };
}
