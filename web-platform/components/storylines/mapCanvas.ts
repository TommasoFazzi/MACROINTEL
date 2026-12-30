import { byAttention } from '@/lib/storylines';
import type { MapData, MapNode, MapTheme, Point } from './mapLayout';

/**
 * Draws the storyline map and handles its gestures. Framework-free: StorylineMap.tsx owns the
 * React side.
 *
 * Far away only themes have names; past CLOSE storylines get theirs, most followed first and
 * only where there is free room, so text never piles up.
 *
 * While a path is followed the map unfolds around the storyline being read: the steps before it
 * line up on its left and the storylines it leads to come beside it on the right, each with its
 * full name. The map itself stays faintly behind; "whole map" folds everything back.
 */

const CLOSE = 1.5; // zoom, as a multiple of "everything fits"
const ENTER_THEME = 1.7;
const LEAVE_THEME = 1.35; // lower than ENTER_THEME, so the map does not flicker between the two
const MIN_ZOOM = 0.9;
const MAX_ZOOM = 12;
const MIN_BRIDGE = 8; // links two themes need before a line joins them
const ANIMATION_MS = 450;
const STEP_MS = 650; // the line to a new step of the path being drawn
const UNFOLD_ZOOM = 2.2;
const UNFOLD_MAX = 9; // storylines listed beside the one being read
const STEPS_BEHIND = 2; // earlier steps kept in view on its left
const PULSE_MS = 7200; // three slow pulses, then the still map rests
const WHEEL_SPEED = 0.0065;
const PINCH_SPEED = 0.022; // trackpads report a pinch as a wheel with ctrlKey and small deltas

export interface MapOptions {
  data: MapData;
  /** A still picture with these storylines marked: no zooming, a press calls onPick or onTheme. */
  lit?: ReadonlySet<number>;
  onPick: (id: number) => void;
  /** `zoomed`: the reader got there by zooming, so the view must stay where it is. */
  onTheme: (id: number | null, zoomed: boolean) => void;
}

export interface MapController {
  /** `path`: the storylines followed so far, in order. `focusId`: the one being read. */
  show: (path: number[], focusId: number | null, themeId: number | null, keepView: boolean) => void;
  highlight: (id: number | null) => void;
  zoomBy: (factor: number) => void;
  showAll: () => void;
  /** Back to the storyline being read, after showAll or after moving around. */
  showPath: () => void;
  destroy: () => void;
}

type View = Point & { k: number };
type Box = [left: number, top: number, right: number, bottom: number];

function wrap(text: string, max: number, maxLines: number): string[] {
  const lines = [''];
  for (const word of text.split(' ')) {
    const longer = `${lines.at(-1)} ${word}`.trim();
    if (longer.length > max && lines.at(-1)) lines.push(word);
    else lines[lines.length - 1] = longer;
  }
  if (lines.length > maxLines) {
    lines.length = maxLines;
    lines[maxLines - 1] = lines[maxLines - 1].replace(/[\s,;:]+(and|of|to|on|the|in|for)?$/i, '') + '…';
  }
  return lines;
}

export function createStorylineMap(canvas: HTMLCanvasElement, options: MapOptions): MapController {
  const { data, lit, onPick, onTheme } = options;
  const { themes, neighbours } = data;
  const ctx = canvas.getContext('2d')!;
  const nodeById = new Map(data.nodes.map((n) => [n.id, n]));
  const ranked = [...data.nodes].sort(byAttention);

  let width = 0;
  let height = 0;
  let view: View = { x: 0, y: 0, k: 1 };
  let fit = 1; // the zoom at which everything fits
  let path: MapNode[] = [];
  let focus: MapNode | null = null;
  let theme: MapTheme | null = null;
  let hoveredNode: MapNode | null = null;
  let hoveredTheme: MapTheme | null = null;
  let frame = 0;
  let animation = 0;
  let effect = 0;
  let effectStart = -Infinity;
  let unfolded = false;
  /** Where moved storylines are drawn now, on their way to `goal` (their own place when absent). */
  const placed = new Map<number, Point>();
  let origin = new Map<number, Point>();
  let goal = new Map<number, Point>();

  const isSmall = () => width < 600;
  const isClose = () => view.k / fit > CLOSE;
  const placeOf = (p: Point): Point => ('id' in p && 'title' in p ? (placed.get(p.id as number) ?? p) : p);
  const screenX = (p: Point) => (placeOf(p).x - view.x) * view.k + width / 2;
  const screenY = (p: Point) => (placeOf(p).y - view.y) * view.k + height / 2;

  // ── Drawing ──────────────────────────────────────────────────────────

  function draw() {
    const style = getComputedStyle(canvas);
    const color = (name: string) => style.getPropertyValue(`--${name}`);
    const [ink, node, link, disc, dot, next] = ['ink', 'map-node', 'map-link', 'map-disc', 'dot', 'next'].map(color);
    const onAccent = color('on-accent');
    const [line, raised, ground] = ['line', 'panel-raised', lit ? 'panel' : 'background'].map(color);
    const small = isSmall();
    const close = isClose();
    const zoom = view.k / fit;

    // Orange: the path followed so far. Blue: where the storyline being read leads next.
    const stepOf = new Map(path.map((n, i) => [n.id, i + 1]));
    const centre = focus ?? hoveredNode;
    const ahead = new Set((centre ? aheadOf(centre) : []).map((n) => n.id));
    const isLit = (n: MapNode) => stepOf.has(n.id) || n === hoveredNode;

    const stroke = (from: [number, number], to: [number, number], style: string, w: number) => {
      ctx.beginPath();
      ctx.moveTo(...from);
      ctx.lineTo(...to);
      ctx.strokeStyle = style;
      ctx.lineWidth = w;
      ctx.stroke();
    };
    const circle = (x: number, y: number, r: number) => {
      ctx.beginPath();
      ctx.arc(x, y, r, 0, 2 * Math.PI);
    };

    ctx.clearRect(0, 0, width, height);

    ctx.globalAlpha = unfolded ? 0.35 : 1;
    if (!close) {
      for (const [a, b, count] of data.bridges) {
        if (count >= MIN_BRIDGE) stroke([screenX(a), screenY(a)], [screenX(b), screenY(b)], link, 1 + count / 9);
      }
    }
    // Discs cover the lines: one that merely passes behind a theme never seems to belong to it.
    for (const t of themes) {
      circle(screenX(t), screenY(t), t.radius * view.k);
      ctx.fillStyle = t === hoveredTheme ? raised : disc;
      ctx.fill();
      ctx.strokeStyle = t === hoveredTheme ? dot : line;
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    for (const [a, b] of data.links) {
      if (a.community_id !== b.community_id) continue;
      if (unfolded && (placed.has(a.id) || placed.has(b.id))) continue;
      ctx.globalAlpha = unfolded ? 0.22 : path.length ? 0.45 : 1;
      stroke([screenX(a), screenY(a)], [screenX(b), screenY(b)], link, close ? 1.2 : 0.8);
    }
    ctx.globalAlpha = 1;
    if (centre) {
      for (const n of neighbours.get(centre.id)!) {
        if (ahead.has(n.id)) stroke([screenX(centre), screenY(centre)], [screenX(n), screenY(n)], next, n === hoveredNode ? 3 : 1.5);
      }
    }
    const progress = Math.min(1, Math.max(0, (performance.now() - effectStart) / STEP_MS));
    path.slice(1).forEach((to, i) => {
      const from = path[i];
      if (unfolded && !placed.has(to.id)) return;
      const isLinked = neighbours.get(from.id)!.includes(to);
      const reach = to === focus ? 1 - (1 - progress) ** 3 : 1;
      const start: [number, number] = [screenX(from), screenY(from)];
      if (!isLinked) {
        // Read one after the other, but not connected.
        ctx.setLineDash([2, 7]);
        stroke(start, [screenX(to), screenY(to)], node, 2);
        ctx.setLineDash([]);
        return;
      }
      stroke(start, [start[0] + (screenX(to) - start[0]) * reach, start[1] + (screenY(to) - start[1]) * reach], dot, 4);
    });

    const growth = Math.min(1.9, Math.sqrt(zoom));
    const radiusOf = (n: MapNode) =>
      stepOf.has(n.id)
        ? n === focus ? 15 : 11
        : (small ? 1.7 : 2.3 + n.momentum_score * 2.6) * growth + (n === hoveredNode || lit?.has(n.id) ? 3 : ahead.has(n.id) ? 3 : 0);
    const visible = data.nodes.filter((n) => {
      const x = screenX(n);
      const y = screenY(n);
      return x > 0 && y > 0 && x < width && y < height;
    });
    const pulse = ((performance.now() - effectStart) / 2400) % 1;
    const pulsing = lit && performance.now() - effectStart < PULSE_MS;
    const drawingOrder = (n: MapNode) => (isLit(n) || lit?.has(n.id) ? 2 : ahead.has(n.id) ? 1 : 0);
    for (const n of [...visible].sort((a, b) => drawingOrder(a) - drawingOrder(b))) {
      const x = screenX(n);
      const y = screenY(n);
      const radius = radiusOf(n);
      const step = stepOf.get(n.id);
      if (n === focus || (pulsing && lit.has(n.id))) {
        // The rings of the brand mark, around what matters now.
        circle(x, y, radius + (pulsing ? 4 + pulse * 16 : 6));
        ctx.strokeStyle = dot;
        ctx.globalAlpha = pulsing ? 0.7 * (1 - pulse) : 1;
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      circle(x, y, radius);
      ctx.fillStyle = step || lit?.has(n.id) ? dot : ahead.has(n.id) || n === hoveredNode ? next : node;
      const elsewhere = theme && n.community_id !== theme.id;
      const isBackground = !step && !ahead.has(n.id) && n !== hoveredNode && !lit?.has(n.id);
      ctx.globalAlpha = !isBackground ? 1 : unfolded ? 0.16 : path.length ? 0.4 : lit ? 0.6 : elsewhere ? 0.5 : 1;
      ctx.fill();
      ctx.globalAlpha = 1;
      if (step) {
        ctx.font = `700 13px ${style.fontFamily}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = onAccent;
        ctx.fillText(String(step), x, y + 0.5);
      }
    }

    // ── Names ──
    const fontSize = small ? 12 : 14;
    const lineHeight = fontSize + 4;
    // Keep clear of the controls lying on the map (see StorylineMap.tsx and the dashboard).
    const taken: Box[] = lit
      ? [[0, height - 76, width, height]]
      : [
          [0, 0, small ? width : Math.min(width, 420), 44],
          [0, height - 76, 240, height],
        ];
    const dots = (lit ? visible.filter((n) => lit.has(n.id)) : visible).map((n): [number, number] => [
      screenX(n),
      screenY(n),
    ]);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.lineJoin = 'round';

    const write = (lines: string[], cx: number, top: number, weight: number, avoidDots: boolean): boolean => {
      ctx.font = `${weight} ${fontSize}px ${style.fontFamily}`;
      const half = Math.max(...lines.map((l) => ctx.measureText(l).width)) / 2 + 8;
      const h = lines.length * lineHeight;
      const x = Math.max(half, Math.min(width - half, cx));
      const y = Math.max(4, Math.min(height - h - 4, top));
      const box: Box = [x - half, y, x + half, y + h];
      if (taken.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] - 5 < b[3] && box[3] + 5 > b[1])) return false;
      if (avoidDots && dots.some(([dx, dy]) => dx > box[0] && dx < box[2] && dy > y - 3 && dy < box[3] + 3)) return false;
      taken.push(box);
      ctx.strokeStyle = ground;
      ctx.lineWidth = 5;
      ctx.fillStyle = ink;
      lines.forEach((l, i) => {
        ctx.strokeText(l, x, y + i * lineHeight);
        ctx.fillText(l, x, y + i * lineHeight);
      });
      return true;
    };
    /** Below the dot if there is room, otherwise above it. */
    const nameNode = (n: MapNode, max: number, lines: number, weight: number, avoidDots: boolean) => {
      const text = wrap(n.title, max, lines);
      const gap = radiusOf(n) + 6;
      return (
        write(text, screenX(n), screenY(n) + gap, weight, avoidDots) ||
        write(text, screenX(n), screenY(n) - gap - text.length * lineHeight, weight, avoidDots)
      );
    };

    /** Steps have their name below, the storylines ahead beside them with the theme if it changes. */
    const nameUnfolded = () => {
      const steps = path.slice(0, path.indexOf(focus!) + 1);
      for (const n of small ? steps.slice(-1) : steps.filter((s) => screenX(s) > 40)) nameNode(n, small ? 14 : n === focus ? 24 : 18, 4, n === focus ? 700 : 500, false);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      const muted = color('fg-muted');
      for (const n of beside(focus!)) {
        const x = screenX(n) + radiusOf(n) + 10;
        const room = Math.floor((width - x - 12) / (fontSize * 0.54));
        const lines = wrap(n.title, Math.max(14, Math.min(44, room)), 2);
        const theirTheme = n.community_id !== focus!.community_id && !small ? n.community_name : null;
        const total = lines.length + (theirTheme ? 1 : 0);
        const put = (text: string, i: number, weight: number, fill: string, size = fontSize) => {
          const y = screenY(n) + (i - (total - 1) / 2) * lineHeight;
          ctx.font = `${weight} ${size}px ${style.fontFamily}`;
          ctx.strokeStyle = ground;
          ctx.lineWidth = 5;
          ctx.strokeText(text, x, y);
          ctx.fillStyle = fill;
          ctx.fillText(text, x, y);
        };
        const isStep = stepOf.has(n.id);
        lines.forEach((l, i) => put(l, i, n === hoveredNode || isStep ? 700 : 500, ink));
        if (theirTheme) put(theirTheme, lines.length, 400, muted, fontSize - 1);
      }
    };

    if (lit) {
      for (const n of ranked) if (lit.has(n.id)) nameNode(n, small ? 20 : 26, 2, 600, true);
      return;
    }
    const onScreen = new Set(visible);
    const named = [hoveredNode, focus, ...[...path].reverse()].filter((n) => n && onScreen.has(n)) as MapNode[];
    if (unfolded) {
      nameUnfolded();
      return;
    }
    for (const n of new Set(named)) nameNode(n, 28, 3, 700, false);
    if (centre) {
      for (const n of neighbours.get(centre.id)!) {
        if (ahead.has(n.id) && n !== hoveredNode && onScreen.has(n)) nameNode(n, 24, 3, 500, false);
      }
    }
    if (path.length) return; // only the path and what comes next have names
    if (!close) {
      for (const t of themes) {
        const lines = wrap(t.name, small ? 14 : 20, small ? 3 : 2);
        const h = lines.length * lineHeight;
        const edge = t.radius * view.k;
        // Above the disc; on a narrow screen below or inside it when that is taken.
        const tops = [screenY(t) - edge - h - 4, ...(small ? [screenY(t) + edge + 4, screenY(t) - h / 2] : [])];
        tops.some((top) => write(lines, screenX(t), top, 600, false));
      }
      return;
    }
    const isElsewhere = (n: MapNode) => (theme && n.community_id !== theme.id ? 1 : 0);
    ranked
      .filter((n) => onScreen.has(n) && !ahead.has(n.id) && n !== hoveredNode)
      .sort((a, b) => isElsewhere(a) - isElsewhere(b))
      .forEach((n, i) => nameNode(n, 24, 2, 500, i > 7 || centre !== null));
  }

  function paint() {
    frame ||= requestAnimationFrame(() => {
      frame = 0;
      draw();
    });
  }

  const stillness = matchMedia('(prefers-reduced-motion: reduce)');
  /** Moves the unfolded storylines along; `t` goes from 0 to 1. */
  function advance(t: number) {
    const eased = 1 - (1 - t) ** 3;
    for (const [id, from] of origin) {
      const to = goal.get(id) ?? nodeById.get(id)!;
      if (t >= 1 && !goal.has(id)) placed.delete(id);
      else placed.set(id, { x: from.x + (to.x - from.x) * eased, y: from.y + (to.y - from.y) * eased });
    }
  }
  /** Redraws for a while, for the effects that depend on the time. */
  function startEffect(duration: number) {
    cancelAnimationFrame(effect);
    if (stillness.matches) {
      advance(1);
      paint();
      return;
    }
    effectStart = performance.now();
    const tick = () => {
      if (!lit) advance(Math.min(1, (performance.now() - effectStart) / duration));
      draw();
      if (performance.now() - effectStart < duration) effect = requestAnimationFrame(tick);
    };
    effect = requestAnimationFrame(tick);
  }

  // ── Camera ───────────────────────────────────────────────────────────

  function fitting(discs: Array<Point & { radius: number }>): View {
    if (discs.length === 0) return { x: 0, y: 0, k: 1 };
    const left = Math.min(...discs.map((t) => t.x - t.radius));
    const right = Math.max(...discs.map((t) => t.x + t.radius));
    const top = Math.min(...discs.map((t) => t.y - t.radius));
    const bottom = Math.max(...discs.map((t) => t.y + t.radius));
    const marginX = isSmall() ? 40 : 80;
    const marginY = isSmall() ? 110 : 170;
    return {
      x: (left + right) / 2,
      y: (top + bottom) / 2,
      k: Math.max(0.02, Math.min((width - marginX) / (right - left), (height - marginY) / (bottom - top))),
    };
  }

  function moveTo(target: View, instant = false) {
    cancelAnimationFrame(animation);
    if (instant || stillness.matches) {
      view = target;
      paint();
      return;
    }
    const from = view;
    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - start) / ANIMATION_MS));
      const eased = 1 - (1 - t) ** 3;
      view = {
        x: from.x + (target.x - from.x) * eased,
        y: from.y + (target.y - from.y) * eased,
        k: from.k * (target.k / from.k) ** eased,
      };
      draw();
      if (t < 1) animation = requestAnimationFrame(step);
    };
    animation = requestAnimationFrame(step);
  }

  const aheadOf = (node: MapNode) => {
    const isStep = new Set(path);
    return neighbours.get(node.id)!.filter((n) => !isStep.has(n)).slice(0, UNFOLD_MAX);
  };
  /** What stands on the right of the storyline being read: the next step, if any, and the others. */
  const beside = (node: MapNode) => {
    const following = path[path.indexOf(node) + 1];
    return [...(following ? [following] : []), ...aheadOf(node)];
  };

  /** Lines the path up around the storyline being read and returns the camera for it. */
  function unfold(node: MapNode): View {
    const small = isSmall();
    const k = fit * UNFOLD_ZOOM;
    const step = Math.min(230, width * 0.27) / k;
    const targets = new Map<number, Point>([[node.id, { x: node.x, y: node.y }]]);
    const index = path.indexOf(node);
    const focusAt = width * (small ? 0.26 : 0.34);
    const behind = Math.min(step, (focusAt - (small ? 20 : 72)) / k / Math.min(small ? 1 : STEPS_BEHIND, index || 1));
    path.slice(0, index).forEach((n, i) => targets.set(n.id, { x: node.x - (index - i) * behind, y: node.y }));
    const column = beside(node);
    const gap = Math.min(96, (height * (small ? 0.64 : 0.8)) / Math.max(1, column.length)) / k;
    column.forEach((n, i) => {
      const offset = i - (column.length - 1) / 2;
      const bend = column.length > 1 ? 1 - 0.22 * (offset / ((column.length - 1) / 2)) ** 2 : 1; // a shallow arc
      targets.set(n.id, { x: node.x + step * (small ? 0.95 : 1.25) * bend, y: node.y + offset * gap });
    });
    goal = targets;
    unfolded = true;
    startMoving();
    // The path is on the left third, so that names on the right have room; on a phone also a little
    // higher, clear of the zoom buttons.
    return { x: node.x + (width / 2 - focusAt) / k, y: node.y + (small ? 12 / k : 0), k };
  }
  function fold() {
    goal = new Map();
    unfolded = false;
    startMoving();
  }
  function startMoving() {
    origin = new Map(
      [...new Set([...placed.keys(), ...goal.keys()])].map((id) => {
        const { x, y } = placed.get(id) ?? nodeById.get(id)!;
        return [id, { x, y }];
      })
    );
    startEffect(STEP_MS);
  }

  const themeAt = (x: number, y: number) =>
    themes.find((t) => Math.hypot(screenX(t) - x, screenY(t) - y) < t.radius * view.k) ?? null;

  /** Zooming into a theme enters it and zooming out leaves it, unless storylines are open. */
  function followZoom(x: number, y: number) {
    if (path.length > 0) return;
    const zoom = view.k / fit;
    if (zoom < LEAVE_THEME) {
      if (theme) onTheme(null, true);
    } else if (zoom > ENTER_THEME) {
      const target = themeAt(x, y);
      if (target && target !== theme) onTheme(target.id, true);
    }
  }

  function zoomAt(factor: number, x = width / 2, y = height / 2) {
    cancelAnimationFrame(animation);
    const k = Math.max(fit * MIN_ZOOM, Math.min(fit * MAX_ZOOM, view.k * factor));
    // Keep the point under the pointer where it is.
    view = {
      x: view.x + (x - width / 2) * (1 / view.k - 1 / k),
      y: view.y + (y - height / 2) * (1 / view.k - 1 / k),
      k,
    };
    paint();
    followZoom(x, y);
  }

  // ── Gestures ─────────────────────────────────────────────────────────

  const pointers = new Map<number, [number, number]>();
  let travelled = 0;
  let pinch = 0;
  const listeners = new AbortController();
  const on = <K extends keyof HTMLElementEventMap>(type: K, handler: (e: HTMLElementEventMap[K]) => void) =>
    canvas.addEventListener(type, handler, { signal: listeners.signal, passive: false });

  function under(e: MouseEvent) {
    const box = canvas.getBoundingClientRect();
    const x = e.clientX - box.left;
    const y = e.clientY - box.top;
    let nearest: MapNode | null = null;
    let distance = 18;
    if (isClose() || lit || path.length) {
      for (const n of data.nodes) {
        if ((lit && !lit.has(n.id)) || (unfolded && !placed.has(n.id))) continue;
        const d = Math.hypot(screenX(n) - x, screenY(n) - y);
        if (d < distance) {
          distance = d;
          nearest = n;
        }
      }
    }
    return { x, y, node: nearest, theme: themeAt(x, y) };
  }

  function hover(node: MapNode | null, over: MapTheme | null) {
    if (node === hoveredNode && over === hoveredTheme) return;
    hoveredNode = node;
    hoveredTheme = over;
    paint();
  }

  if (!lit) {
    on('wheel', (e) => {
      e.preventDefault();
      const lines = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? 30 : 1;
      const amount = e.deltaY * lines * (e.ctrlKey ? PINCH_SPEED : WHEEL_SPEED);
      const { x, y } = under(e);
      zoomAt(Math.exp(-Math.max(-0.75, Math.min(0.75, amount))), x, y);
    });
    on('dblclick', (e) => {
      const { x, y, node } = under(e);
      if (!node) zoomAt(2, x, y);
    });
  }
  on('pointerdown', (e) => {
    if (e.button !== 0) return;
    if (!lit) canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, [e.clientX, e.clientY]);
    if (pointers.size === 1) travelled = 0;
    pinch = 0;
  });
  on('pointermove', (e) => {
    const last = pointers.get(e.pointerId);
    if (!last) {
      const target = under(e);
      canvas.style.cursor = target.node || (!unfolded && target.theme && target.theme !== theme) ? 'pointer' : lit ? '' : 'grab';
      hover(lit ? null : target.node, isClose() ? null : target.theme);
      return;
    }
    const dx = e.clientX - last[0];
    const dy = e.clientY - last[1];
    pointers.set(e.pointerId, [e.clientX, e.clientY]);
    travelled += Math.abs(dx) + Math.abs(dy);
    if (lit) return;
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const spread = Math.hypot(a[0] - b[0], a[1] - b[1]);
      const box = canvas.getBoundingClientRect();
      if (pinch) zoomAt(spread / pinch, (a[0] + b[0]) / 2 - box.left, (a[1] + b[1]) / 2 - box.top);
      pinch = spread;
    } else {
      cancelAnimationFrame(animation);
      view = { ...view, x: view.x - dx / view.k, y: view.y - dy / view.k };
      paint();
      if (travelled > 30) followZoom(width / 2, height / 2);
    }
  });
  on('pointerup', (e) => {
    const wasPressed = pointers.delete(e.pointerId);
    if (!wasPressed || pointers.size > 0 || travelled > 8) return;
    const target = under(e);
    if (target.node) onPick(target.node.id);
    else if (!unfolded && target.theme && target.theme !== theme) onTheme(target.theme.id, false);
  });
  on('pointercancel', (e) => void pointers.delete(e.pointerId));
  on('pointerleave', (e) => {
    if (lit) pointers.delete(e.pointerId);
    hover(null, null);
  });

  // ── Size, fonts and colours ──────────────────────────────────────────

  const target = () => (focus ? unfold(focus) : fitting(theme ? [theme] : themes));
  const resize = new ResizeObserver(() => {
    const box = canvas.getBoundingClientRect();
    if (!box.width || !box.height) return;
    const ratio = window.devicePixelRatio || 1;
    width = box.width;
    height = box.height;
    canvas.width = width * ratio;
    canvas.height = height * ratio;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    if (lit && fit === 1) startEffect(PULSE_MS);
    fit = fitting(themes).k;
    view = target();
    draw(); // at once: resizing cleared the canvas
  });
  resize.observe(canvas);
  const look = new MutationObserver(paint);
  look.observe(document.documentElement, { attributes: true, attributeFilter: ['data-look'] });
  let destroyed = false;
  document.fonts?.ready.then(() => !destroyed && width && paint());

  return {
    show(openIds, focusId, themeId, keepView) {
      const nextTheme = themes.find((t) => t.id === themeId) ?? null;
      const nextFocus = focusId === null ? null : (nodeById.get(focusId) ?? null);
      const moved = nextTheme !== theme || nextFocus !== focus;
      const pathChanged = openIds.join() !== path.map((n) => n.id).join();
      path = openIds.flatMap((id) => nodeById.get(id) ?? []);
      focus = nextFocus;
      theme = nextTheme;
      hoveredNode = null;
      hoveredTheme = null;
      if (!width) return;
      if (unfolded && !focus) fold();
      if (!keepView && (moved || (focus && pathChanged))) moveTo(target());
      else paint();
    },
    highlight(id) {
      hover(id === null ? null : (nodeById.get(id) ?? null), null);
    },
    zoomBy: (factor) => zoomAt(factor),
    showAll() {
      if (unfolded) fold();
      moveTo(fitting(themes));
    },
    showPath: () => moveTo(target()),
    destroy() {
      destroyed = true;
      listeners.abort();
      resize.disconnect();
      look.disconnect();
      cancelAnimationFrame(frame);
      cancelAnimationFrame(animation);
      cancelAnimationFrame(effect);
    },
  };
}
