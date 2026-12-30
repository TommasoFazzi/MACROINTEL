'use client';

import { useEffect, useRef, useState } from 'react';
import type { ThemeMapData } from '@/lib/landing/frontPage';
import {
  clamp, COLOR, curve, ease, fillDot, fitCanvas, flowBetween, isNamed, keepClear, lineWidth, MIN_FLOW, MIN_FLOW_CHOSEN,
  OPENING_MAP_ID, placeDiscs, prefersCalm, ring, type Placed,
} from '@/lib/landing/drawMap';
import { plural } from '@/lib/landing/text';
import s from './landing.module.css';

const ENTRANCE_MS = 1900;

/** The opening map: each disc is a theme, each dot a storyline. Hover, tap or focus a theme to see its links. */
export default function ThemeMap({ map }: { map: ThemeMapData }) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const tag = useRef<HTMLSpanElement>(null);
  const [placed, setPlaced] = useState<Placed | null>(null);
  const [held, setHeld] = useState<number | null>(null);
  const [hovered, setHovered] = useState<number | null>(null);
  const chosen = hovered ?? held;
  const chosenNow = useRef(chosen);
  const redraw = useRef(() => {});

  useEffect(() => {
    // Whole pixels, as the scroll scene reads them: a fraction is enough to end on other positions.
    const observer = new ResizeObserver(([{ target }]) => {
      const { clientWidth: width, clientHeight: height } = target;
      if (width && height) setPlaced(placeDiscs(map, width, height));
    });
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, [map]);

  useEffect(() => {
    chosenNow.current = chosen;
    redraw.current();
  }, [chosen]);

  useEffect(() => {
    if (!placed) return;
    const { width, height, phone, discs } = placed;
    const context = fitCanvas(canvas.current!, width, height);
    const calm = prefersCalm();
    const scatter = Math.hypot(width, height);
    // Each theme is a dome of storylines that turns slightly with the pointer.
    const dots = map.dots.map((dot, k) => ({
      ...dot,
      depth: Math.sqrt(Math.max(0, 1 - dot.at[0] ** 2 - dot.at[1] ** 2)),
      fromX: Math.sin(k * 12.9) * scatter * 0.6,
      fromY: Math.cos(k * 7.7) * scatter * 0.5,
    }));
    const start = performance.now();
    let [turn, tilt, turnTo, tiltTo, frame] = [0, 0, 0, 0, 0];
    let visible = true;

    const paint = (now: number) => {
      const c = chosenNow.current;
      const shown = calm ? 1 : ease(clamp((now - start) / ENTRANCE_MS));
      const near = (theme: number) => c === null || c === theme || flowBetween(map.flows, c, theme) >= MIN_FLOW_CHOSEN;
      context.clearRect(0, 0, width, height);
      const labels = [...box.current!.querySelectorAll('button')].flatMap((label, i) =>
        isNamed(placed, i) || c === i
          ? [{ x: discs[i].x - label.offsetWidth / 2, y: discs[i].y + discs[i].r + 4, width: label.offsetWidth, height: label.offsetHeight - 4 }]
          : []
      );
      context.save();
      keepClear(context, labels, width, height);

      map.flows.forEach(([a, b, links], k) => {
        const on = c === a || c === b;
        if (c === null ? links < MIN_FLOW : !on || links < MIN_FLOW_CHOSEN) return;
        const [from, to] = [discs[a], discs[b]];
        context.strokeStyle = on ? COLOR.lineOn : COLOR.line;
        context.globalAlpha = shown * (on ? 0.9 : 0.55);
        context.lineWidth = lineWidth(links);
        const [cx, cy] = curve(context, from.x, from.y, to.x, to.y);
        if (calm || shown < 1 || (!on && links < 70)) return;
        const t = ((now / 1000) * 0.11 + k * 0.37) % 1;
        context.globalAlpha = Math.min(1, t * 5, (1 - t) * 5);
        context.fillStyle = '#fff';
        const at = (p: number, q: number, r: number) => (1 - t) ** 2 * p + 2 * t * (1 - t) * q + t * t * r;
        fillDot(context, at(from.x, cx, to.x), at(from.y, cy, to.y), 2.2);
      });
      context.restore();

      discs.forEach((disc, i) => {
        const on = c === i;
        context.globalAlpha = shown;
        context.fillStyle = COLOR.hole;
        fillDot(context, disc.x, disc.y, disc.r + 3);
        context.globalAlpha = shown * (near(i) ? 1 : 0.35);
        context.fillStyle = on ? COLOR.discOn : COLOR.disc;
        fillDot(context, disc.x, disc.y, disc.r + 3);
        context.strokeStyle = on ? '#fff' : COLOR.rim;
        context.lineWidth = on ? 2 : 1.2;
        context.stroke();
      });

      const drawDots = (updated: boolean) => dots.forEach((dot, k) => {
        if (dot.updated !== updated) return;
        const disc = discs[dot.theme];
        const r = disc.r - 3;
        const x = disc.x + (dot.at[0] * Math.cos(turn) + dot.depth * Math.sin(turn)) * r + dot.fromX * (1 - shown);
        const y = disc.y + (dot.at[1] * Math.cos(tilt) - dot.depth * Math.sin(tilt)) * r + dot.fromY * (1 - shown);
        context.globalAlpha = (near(dot.theme) ? 1 : 0.35) * (updated ? 1 : 0.55 + 0.45 * dot.depth);
        context.fillStyle = updated ? COLOR.act : COLOR.dot;
        fillDot(context, x, y, updated ? (phone ? 3 : 4) : phone ? 1.5 : 1.9);
        if (k !== map.lead || !tag.current) return;
        ring(context, x, y, phone ? 6 : 8);
        const room = tag.current.offsetWidth + 13;
        tag.current.style.left = `${x + room + 3 < width && (phone || x - room < 0) ? x + 13 : x - room}px`;
        tag.current.style.top = `${y - 13}px`;
        tag.current.style.opacity = String(c === null || c === dot.theme ? clamp((shown - 0.8) * 5) : 0);
      });
      drawDots(false);
      drawDots(true);
      context.globalAlpha = 1;
    };

    const loop = (now: number) => {
      frame = 0;
      if (!visible) return;
      turn += (turnTo + (calm ? 0 : Math.sin(now / 4200) * 0.16) - turn) * 0.05;
      tilt += (tiltTo - tilt) * 0.05;
      paint(now);
      if (!calm) request();
    };
    const request = () => {
      frame ||= requestAnimationFrame(loop);
    };
    redraw.current = request;

    const onMove = (event: PointerEvent) => {
      if (calm || event.pointerType !== 'mouse') return;
      const area = box.current!.getBoundingClientRect();
      turnTo = ((event.clientX - area.left) / area.width - 0.5) * 0.9;
      tiltTo = ((event.clientY - area.top) / area.height - 0.5) * -0.6;
    };
    const onLeave = () => {
      turnTo = tiltTo = 0;
    };
    const element = box.current!;
    element.addEventListener('pointermove', onMove);
    element.addEventListener('pointerleave', onLeave);
    const watcher = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      if (visible) request();
    });
    watcher.observe(element);
    return () => {
      cancelAnimationFrame(frame);
      watcher.disconnect();
      element.removeEventListener('pointermove', onMove);
      element.removeEventListener('pointerleave', onLeave);
      redraw.current = () => {};
    };
  }, [map, placed]);

  const themeAt = (event: React.MouseEvent) => {
    const area = canvas.current!.getBoundingClientRect();
    const [x, y] = [event.clientX - area.left, event.clientY - area.top];
    const index = placed?.discs.findIndex((d) => Math.hypot(d.x - x, d.y - y) < d.r + 4) ?? -1;
    return index < 0 ? null : index;
  };
  const toggle = (theme: number | null) => setHeld((current) => (current === theme ? null : theme));
  const theme = chosen === null ? null : map.themes[chosen];

  const note = (i: number) => {
    if (chosen === null) return !placed?.phone && map.themes[i].updated ? `${map.themes[i].updated} updated` : '';
    if (chosen === i) return placed?.phone ? '' : plural(map.themes[i].storylines, 'storyline');
    const links = flowBetween(map.flows, chosen, i);
    return links >= MIN_FLOW_CHOSEN ? plural(links, 'link') : '';
  };

  return (
    <>
      <div className={s.graph} id={OPENING_MAP_ID} ref={box}>
        <canvas
          ref={canvas}
          role="img"
          aria-label={`Map of ${map.dots.length} storylines in ${map.themes.length} themes`}
          style={{ cursor: hovered === null ? undefined : 'pointer' }}
          onMouseMove={(event) => setHovered(themeAt(event))}
          onMouseLeave={() => setHovered(null)}
          onClick={(event) => toggle(themeAt(event))}
        />
        {placed && map.themes.map(({ name }, i) => {
          const disc = placed.discs[i];
          const dim = chosen !== null && chosen !== i && flowBetween(map.flows, chosen, i) < MIN_FLOW_CHOSEN;
          return (
            <button
              key={name + i}
              type="button"
              className={s.themeName}
              aria-pressed={chosen === i}
              data-unnamed={!isNamed(placed, i) && chosen !== i ? '' : undefined}
              data-dim={dim ? '' : undefined}
              style={{ left: disc.x, top: disc.y + disc.r + 2, maxWidth: Math.max(disc.half * 2 - 8, 60) }}
              onMouseEnter={() => setHovered(i)}
              onMouseLeave={() => setHovered(null)}
              onClick={() => toggle(i)}
            >
              {name}
              <small data-links={chosen !== null ? '' : undefined}>{note(i)}</small>
            </button>
          );
        })}
        {map.lead !== null && <span ref={tag} className={s.tag} style={{ opacity: 0 }}>Today’s lead</span>}
      </div>
      <div className={s.under} aria-live="polite">
        {theme ? (
          <>
            <strong>{theme.name}</strong>, {plural(theme.storylines, 'storyline')}
            {theme.updated > 0 && `, ${theme.updated} updated`}
            <ul>{theme.top.map((title) => <li key={title}>{title}</li>)}</ul>
          </>
        ) : (
          <>
            {map.dots.some((d) => d.updated) && <><span className={s.key} />Updated in the last run. </>}
            Each dot is a storyline; thicker lines mean more links between themes. Choose a theme to see its links.
          </>
        )}
      </div>
    </>
  );
}
