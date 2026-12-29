import type { StorylineEdge, StorylineNode } from '@/types/stories';

/** Connected storylines by id, strongest link first. */
export type Neighbours = Map<number, number[]>;

export function neighboursOf(links: StorylineEdge[]): Neighbours {
  const map: Neighbours = new Map();
  const add = (from: number, to: number) => {
    const list = map.get(from);
    if (list) list.push(to);
    else map.set(from, [to]);
  };
  for (const { source, target } of [...links].sort((a, b) => b.weight - a.weight)) {
    add(source, target);
    add(target, source);
  }
  return map;
}

/** Why two storylines are linked: the names both mention. */
export function reasonFor(a: StorylineNode, b: StorylineNode): string {
  const theirs = new Set(b.key_entities.map((e) => e.toLowerCase()));
  const shared = a.key_entities.filter((e) => theirs.has(e.toLowerCase())).slice(0, 3);
  return shared.length ? `Both mention ${shared.join(', ')}` : 'They share people or places';
}

/** The storylines in between on the shortest way from one to the other; null if none within reach. */
export function chainBetween(neighbours: Neighbours, from: number, to: number, maxBetween = 3): number[] | null {
  const cameFrom = new Map<number, number>([[from, from]]);
  let frontier = [from];
  for (let step = 0; step <= maxBetween && frontier.length; step++) {
    const next: number[] = [];
    for (const id of frontier) {
      for (const other of neighbours.get(id) ?? []) {
        if (cameFrom.has(other)) continue;
        cameFrom.set(other, id);
        if (other === to) {
          const chain: number[] = [];
          for (let at = id; at !== from; at = cameFrom.get(at)!) chain.unshift(at);
          return chain;
        }
        next.push(other);
      }
    }
    frontier = next;
  }
  return null;
}
