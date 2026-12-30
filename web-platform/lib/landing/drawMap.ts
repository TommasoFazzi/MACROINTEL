import type { ThemeMapData } from './frontPage';
import type { Flow } from './mapLayout';

/** Geometry and canvas helpers shared by the opening map and the scroll scene. */

/** The scroll scene reads the size of the opening map to end on the same picture. */
export const OPENING_MAP_ID = 'theme-map';

export const COLOR = {
  act: '#ff6b35',
  line: '#1f8fe6',
  lineOn: '#6cc6ff',
  disc: '#0a2c61',
  discOn: '#0b4aa8',
  rim: '#2f8fe0',
  dot: '#9fd4ff',
  hole: '#07162d',
} as const;

/** Links between two themes below which no line is drawn on the whole map. */
export const MIN_FLOW = 28;
/** The same, once a theme is chosen. */
export const MIN_FLOW_CHOSEN = 10;
/** On a phone only the largest themes are named. */
const NAMED_ON_PHONE = 5;
const PHONE = 480;

export interface Disc {
  x: number;
  y: number;
  r: number;
  /** Room taken by disc and name: half width, up and down from the centre. */
  half: number;
  up: number;
  down: number;
}

export interface Placed {
  width: number;
  height: number;
  phone: boolean;
  discs: Disc[];
}

export const isNamed = (placed: Pick<Placed, 'phone'>, theme: number) => !placed.phone || theme < NAMED_ON_PHONE;
export const clamp = (value: number) => Math.max(0, Math.min(1, value));
export const ease = (value: number) => value * value * (3 - 2 * value);
export const lineWidth = (links: number) => 0.6 + links * 0.055;

/** Lines a theme name takes under its disc, at about seven pixels a letter (six on a phone). */
function nameLines(name: string, width: number, phone: boolean): number {
  const room = width / (phone ? 6 : 7);
  let [lines, used] = [1, 0];
  for (const word of name.split(' ')) {
    if (used && used + 1 + word.length > room) [lines, used] = [lines + 1, word.length];
    else used += (used ? 1 : 0) + word.length;
  }
  return lines;
}

export function flowBetween(flows: Flow[], a: number, b: number): number {
  return flows.find((f) => (f[0] === a && f[1] === b) || (f[0] === b && f[1] === a))?.[2] ?? 0;
}

const ROUNDS = 600;
/** Below this size the discs would be too small to read. */
const MIN_SCALE = 0.45;

/** Starts from the computed theme positions, then moves discs apart until they and their names are clear. */
export function placeDiscs(map: ThemeMapData, width: number, height: number, scale = 1): Placed {
  const phone = width < PHONE;
  const unit = Math.sqrt(width * height) * (phone ? 0.0125 : 0.0122) * scale;
  const discs = map.themes.map((theme, i): Disc => {
    const r = unit * Math.sqrt(theme.storylines) + 4;
    const named = isNamed({ phone }, i);
    const half = Math.max(r, named ? (phone ? 48 : 64) : 0) + 6;
    const text = nameLines(theme.name, half * 2 - 22, phone) * (phone ? 15 : 17) + (phone ? 10 : 26);
    return {
      r,
      x: width * (0.5 + map.centres[i][0] * 0.36),
      y: height * (0.5 + map.centres[i][1] * 0.36),
      half,
      up: r + 7,
      down: r + (named ? text : 7),
    };
  });

  let overlap = true;
  for (let round = 0; round < ROUNDS && overlap; round++) {
    // Discs held between neighbours or against an edge get free by sliding along the other axis for a while.
    const swap = round % 90 >= 60;
    overlap = false;
    for (let i = 0; i < discs.length; i++) {
      for (let j = i + 1; j < discs.length; j++) {
        const [a, b] = [discs[i], discs[j]];
        const overX = a.half + b.half - Math.abs(a.x - b.x);
        const overY = a.y < b.y ? a.y + a.down - (b.y - b.up) : b.y + b.down - (a.y - a.up);
        if (overX <= 0.5 || overY <= 0.5) continue;
        overlap = true;
        if (overX / width < overY / height !== swap) {
          const shift = (a.x < b.x ? -1 : 1) * overX * 0.27;
          a.x += shift;
          b.x -= shift;
        } else {
          const shift = (a.y < b.y ? -1 : 1) * overY * 0.27;
          a.y += shift;
          b.y -= shift;
        }
      }
    }
    for (const d of discs) {
      d.x = Math.min(width - d.half, Math.max(d.half, d.x));
      d.y = Math.min(height - d.down, Math.max(d.up, d.y));
    }
  }
  return overlap && scale > MIN_SCALE ? placeDiscs(map, width, height, scale * 0.96) : { width, height, phone, discs };
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

const covers = (a: Box, b: Box) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/**
 * Finds a free spot next to each point for its label, trying eight sides, and returns the
 * offset from point to label corner. Null when every side is taken: that label stays hidden.
 */
export function placeLabels(
  points: Array<[x: number, y: number]>,
  sizes: Array<[width: number, height: number]>,
  taken: Box[],
  area: { width: number; height: number }
): Array<[dx: number, dy: number] | null> {
  const GAP = 12;
  const used = [...taken, ...points.map(([x, y]) => ({ x: x - 5, y: y - 5, width: 10, height: 10 }))];
  return points.map(([x, y], i) => {
    const [w, h] = sizes[i];
    const [left, right, above, below] = [-w - GAP, GAP, -h - GAP, GAP];
    const sides: Array<[number, number]> = [
      [-w / 2, below], [-w / 2, above], [right, -h / 2], [left, -h / 2],
      [right, below], [right, above], [left, below], [left, above],
    ];
    const free = sides.find(([dx, dy]) => {
      const box = { x: x + dx, y: y + dy, width: w, height: h };
      const inside = box.x >= 0 && box.y >= 0 && box.x + w <= area.width && box.y + h <= area.height;
      return inside && !used.some((other) => covers(box, other));
    });
    if (!free) return null;
    used.push({ x: x + free[0] - 4, y: y + free[1] - 4, width: w + 8, height: h + 8 });
    return free;
  });
}

export function fitCanvas(canvas: HTMLCanvasElement, width: number, height: number): CanvasRenderingContext2D {
  const ratio = window.devicePixelRatio || 1;
  canvas.width = width * ratio;
  canvas.height = height * ratio;
  const context = canvas.getContext('2d')!;
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  return context;
}

/** Until the next `restore()`, nothing is drawn behind the given labels, so lines never run through words. */
export function keepClear(context: CanvasRenderingContext2D, labels: Box[], width: number, height: number) {
  context.beginPath();
  context.rect(0, 0, width, height);
  for (const label of labels) context.rect(label.x, label.y, label.width, label.height);
  context.clip('evenodd');
}

/** Fades the drawing out towards its four edges, so discs leaving the picture are not cut by a straight line. */
export function fadeEdges(context: CanvasRenderingContext2D, width: number, height: number, amount: number) {
  const DEPTH = 70;
  context.save();
  context.globalCompositeOperation = 'destination-out';
  context.globalAlpha = amount;
  for (const [x0, y0, x1, y1] of [[0, 0, DEPTH, 0], [width, 0, width - DEPTH, 0], [0, 0, 0, DEPTH], [0, height, 0, height - DEPTH]]) {
    const fade = context.createLinearGradient(x0, y0, x1, y1);
    fade.addColorStop(0, '#000');
    fade.addColorStop(1, 'transparent');
    context.fillStyle = fade;
    context.fillRect(0, 0, width, height);
  }
  context.restore();
}

export function fillDot(context: CanvasRenderingContext2D, x: number, y: number, radius: number) {
  context.beginPath();
  context.arc(x, y, radius, 0, Math.PI * 2);
  context.fill();
}

export function ring(context: CanvasRenderingContext2D, x: number, y: number, radius: number) {
  context.strokeStyle = '#fff';
  context.lineWidth = 2;
  context.beginPath();
  context.arc(x, y, radius, 0, Math.PI * 2);
  context.stroke();
}

/** Draws a bent line and returns its control point. */
export function curve(context: CanvasRenderingContext2D, ax: number, ay: number, bx: number, by: number): [number, number] {
  const cx = (ax + bx) / 2 + (by - ay) * 0.16;
  const cy = (ay + by) / 2 - (bx - ax) * 0.16;
  context.beginPath();
  context.moveTo(ax, ay);
  context.quadraticCurveTo(cx, cy, bx, by);
  context.stroke();
  return [cx, cy];
}

export const prefersCalm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
