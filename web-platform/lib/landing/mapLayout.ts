import type { StorylineEdge } from '@/types/stories';
import type { Theme } from '@/lib/storylines';

/**
 * Where themes and storylines sit on the front page map, computed from the links between them.
 * Runs on the server; the same graph always gives the same map.
 */

export type Point = [x: number, y: number];
/** Two themes and the number of links between their storylines. */
export type Flow = [a: number, b: number, links: number];

export interface MapLayout {
  /** Theme positions, each axis from −1 to 1. */
  centres: Point[];
  /** Storyline positions inside their theme's unit disc, by storyline id. */
  dots: Map<number, Point>;
  /** Heaviest first. */
  flows: Flow[];
}

/** Small seeded generator (mulberry32): starting positions must not change between requests. */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function countFlows(links: StorylineEdge[], themeOf: Map<number, number>): Flow[] {
  const counts = new Map<string, Flow>();
  for (const { source, target } of links) {
    const a = themeOf.get(source);
    const b = themeOf.get(target);
    if (a === undefined || b === undefined || a === b) continue;
    const [low, high] = a < b ? [a, b] : [b, a];
    const flow = counts.get(`${low}-${high}`);
    if (flow) flow[2]++;
    else counts.set(`${low}-${high}`, [low, high, 1]);
  }
  return [...counts.values()].sort((x, y) => y[2] - x[2]);
}

/** Linked themes attract each other, all themes repel. */
function placeThemes(count: number, flows: Flow[]): Point[] {
  const strength = Array.from({ length: count }, () => new Float64Array(count));
  for (const [a, b, links] of flows) strength[a][b] = strength[b][a] = links;
  const at = Array.from({ length: count }, (_, i): Point => {
    const reach = Math.sqrt(i + 1);
    return [Math.cos(i * 2.4) * reach, Math.sin(i * 2.4) * reach];
  });
  const STEPS = 3000;
  for (let step = 0; step < STEPS; step++) {
    const pace = 0.05 * (1 - step / STEPS) + 0.002;
    const pull = at.map((): Point => [0, 0]);
    for (let i = 0; i < count; i++) {
      for (let j = 0; j < count; j++) {
        if (i === j) continue;
        const dx = at[i][0] - at[j][0];
        const dy = at[i][1] - at[j][1];
        const distance = Math.hypot(dx, dy) + 1e-6;
        const force = 2.2 / distance - distance * (0.005 * strength[i][j] + 0.02);
        pull[i][0] += (dx / distance) * force;
        pull[i][1] += (dy / distance) * force;
      }
    }
    at.forEach((p, i) => {
      p[0] += pull[i][0] * pace;
      p[1] += pull[i][1] * pace;
    });
  }
  const width = Math.max(...at.map((p) => Math.abs(p[0])), 1e-6);
  const height = Math.max(...at.map((p) => Math.abs(p[1])), 1e-6);
  return at.map(([x, y]) => [x / width, y / height]);
}

const EDGE = 0.96;

/**
 * Storylines of one theme. Linked ones pull together and links to another theme pull towards
 * it; then the disc is filled evenly, keeping each storyline's direction from the centre.
 */
function placeStorylines(count: number, inner: Array<[number, number, number]>, outward: Point[], random: () => number): Point[] {
  const at = Array.from({ length: count }, (): Point => [random() * 1.2 - 0.6, random() * 1.2 - 0.6]);
  const near = 1.4 / Math.sqrt(count);
  const STEPS = 450;
  for (let step = 0; step < STEPS; step++) {
    const pace = (0.12 * (1 - step / STEPS) + 0.01) * 3;
    const pull = at.map((): Point => [0, 0]);
    for (let i = 0; i < count; i++) {
      for (let j = i + 1; j < count; j++) {
        const dx = at[i][0] - at[j][0];
        const dy = at[i][1] - at[j][1];
        const distance = Math.sqrt(dx * dx + dy * dy) + 1e-6;
        const force = (0.0025 / distance + Math.max(0, near - distance) * 1.2) / distance;
        pull[i][0] += dx * force;
        pull[i][1] += dy * force;
        pull[j][0] -= dx * force;
        pull[j][1] -= dy * force;
      }
    }
    for (const [a, b, weight] of inner) {
      const dx = (at[a][0] - at[b][0]) * weight * 0.25;
      const dy = (at[a][1] - at[b][1]) * weight * 0.25;
      pull[a][0] -= dx;
      pull[a][1] -= dy;
      pull[b][0] += dx;
      pull[b][1] += dy;
    }
    at.forEach((p, i) => {
      const out = Math.hypot(...outward[i]);
      p[0] += (pull[i][0] + (out ? (outward[i][0] / out) * 0.05 : 0)) * pace;
      p[1] += (pull[i][1] + (out ? (outward[i][1] / out) * 0.05 : 0)) * pace;
      const reach = Math.hypot(...p);
      if (reach > EDGE) {
        p[0] *= EDGE / reach;
        p[1] *= EDGE / reach;
      }
    });
  }

  const middle: Point = [0, 1].map((axis) => at.reduce((sum, p) => sum + p[axis], 0) / count) as Point;
  const fromCentre = at
    .map(([x, y], i) => ({ i, x: x - middle[0], y: y - middle[1], reach: Math.hypot(x - middle[0], y - middle[1]) + 1e-9 }))
    .sort((a, b) => a.reach - b.reach);
  const even: Point[] = new Array(count);
  fromCentre.forEach(({ i, x, y, reach }, rank) => {
    const radius = EDGE * Math.sqrt((rank + 0.5) / count);
    even[i] = [(x / reach) * radius, (y / reach) * radius];
  });

  const spacing = 1.72 / Math.sqrt(count);
  for (let step = 0; step < 500; step++) {
    let moved = false;
    for (let i = 0; i < count; i++) {
      for (let j = i + 1; j < count; j++) {
        const dx = even[i][0] - even[j][0];
        const dy = even[i][1] - even[j][1];
        const squared = dx * dx + dy * dy;
        if (squared >= spacing * spacing) continue;
        const distance = Math.sqrt(squared) + 1e-9;
        const push = ((spacing - distance) * 0.3) / distance;
        even[i][0] += dx * push;
        even[i][1] += dy * push;
        even[j][0] -= dx * push;
        even[j][1] -= dy * push;
        moved = true;
      }
    }
    for (const p of even) {
      const reach = Math.hypot(...p);
      if (reach > EDGE) {
        p[0] *= EDGE / reach;
        p[1] *= EDGE / reach;
      }
    }
    if (!moved) break;
  }
  return even.map(([x, y]) => [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000]);
}

export function layoutMap(themes: Theme[], links: StorylineEdge[]): MapLayout {
  const themeOf = new Map(themes.flatMap((theme, t) => theme.storylines.map((s) => [s.id, t] as const)));
  const flows = countFlows(links, themeOf);
  const centres = placeThemes(themes.length, flows);
  const random = seeded(3);

  const dots = new Map<number, Point>();
  themes.forEach((theme, t) => {
    // By id: the order of the list follows momentum, which must not move the map by itself.
    const ids = theme.storylines.map((s) => s.id).sort((a, b) => a - b);
    const index = new Map(ids.map((id, i) => [id, i]));
    const inner: Array<[number, number, number]> = [];
    const outward = ids.map((): Point => [0, 0]);
    for (const { source, target, weight } of links) {
      const a = index.get(source);
      const b = index.get(target);
      if (a !== undefined && b !== undefined) inner.push([a, b, weight]);
      else if (a !== undefined || b !== undefined) {
        const other = themeOf.get(a === undefined ? source : target);
        if (other === undefined) continue;
        const dx = centres[other][0] - centres[t][0];
        const dy = centres[other][1] - centres[t][1];
        const distance = Math.hypot(dx, dy) || 1;
        const pull = outward[(a ?? b)!];
        pull[0] += dx / distance;
        pull[1] += dy / distance;
      }
    }
    placeStorylines(ids.length, inner, outward, random).forEach((point, i) => dots.set(ids[i], point));
  });
  return { centres, dots, flows };
}
