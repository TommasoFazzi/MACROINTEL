'use client';

import { useEffect, useRef, useState } from 'react';
import type { SceneData, ThemeMapData } from '@/lib/landing/frontPage';
import {
  clamp, COLOR, curve, ease, fadeEdges, fillDot, fitCanvas, isNamed, keepClear, lineWidth, MIN_FLOW, OPENING_MAP_ID,
  placeDiscs, placeLabels, prefersCalm, ring, type Disc,
} from '@/lib/landing/drawMap';
import { spelled } from '@/lib/landing/text';
import s from './landing.module.css';

const HEADER = 60;
/** Scroll progress at which each of the four steps takes over. */
const STEP_AT = [0, 0.24, 0.5, 0.8];

/**
 * Scrolling pulls the camera back from one storyline to its theme, then to the whole map of the
 * opening. The camera never moves in again, and it is still whenever lines or names appear.
 */
export default function MapScene({ map, scene }: { map: ThemeMapData; scene: SceneData }) {
  const stage = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const self = useRef<HTMLSpanElement>(null);
  const lead = useRef<HTMLSpanElement>(null);
  const names = useRef<Array<HTMLSpanElement | null>>([]);
  const [step, setStep] = useState(0);
  const theme = map.themes[map.dots[scene.dot].theme];
  const showsLead = map.lead !== null && map.lead !== scene.dot;

  useEffect(() => {
    const calm = prefersCalm();
    const element = box.current!;
    let draw = () => {};
    let frame = 0;

    const setUp = () => {
      const [width, height] = [element.clientWidth, element.clientHeight];
      if (!width || !height) return;
      const context = fitCanvas(canvas.current!, width, height);
      const phone = width < 480;
      const own = map.dots[scene.dot].theme;

      // The opening map, scaled to this box as a whole so that every position matches.
      const opening = document.getElementById(OPENING_MAP_ID);
      const original = placeDiscs(map, opening?.clientWidth || width, opening?.clientHeight || height);
      const left = Math.min(...original.discs.map((d) => d.x - d.half));
      const right = Math.max(...original.discs.map((d) => d.x + d.half));
      const top = Math.min(...original.discs.map((d) => d.y - d.up));
      const bottom = Math.max(...original.discs.map((d) => d.y + d.down));
      const fit = Math.min(width / (right - left), height / (bottom - top), 1.15);
      const discs = original.discs.map((d): Disc => ({
        ...d,
        x: (d.x - (left + right) / 2) * fit + width / 2,
        y: (d.y - (top + bottom) / 2) * fit + height / 2,
        r: d.r * fit,
        half: d.half * fit,
      }));
      const points = map.dots.map((dot) => {
        const d = discs[dot.theme];
        return [d.x + dot.at[0] * (d.r - 3 * fit), d.y + dot.at[1] * (d.r - 3 * fit)] as const;
      });

      const me = points[scene.dot];
      const themeZoom = Math.max((Math.min(width, height) * 0.42) / (discs[own].r + 4), 1.5);
      const zooms = [themeZoom * 2.4, themeZoom, 1].map(Math.log);
      const neighbours = new Set(scene.neighbours.map((n) => n.dot));
      names.current.forEach((name, i) => {
        if (!name) return;
        name.style.maxWidth = `${Math.max(discs[i].half * 2 - 8, 60)}px`;
      });

      const labels = names.current.flatMap((name, i) =>
        name && isNamed({ phone }, i)
          ? [{ x: discs[i].x - name.offsetWidth / 2, y: discs[i].y + discs[i].r + 4, width: name.offsetWidth, height: name.offsetHeight - 4 }]
          : []
      );
      // The tag goes where it covers neither a name nor one of the storyline's links.
      const links = scene.neighbours.flatMap(({ dot }) =>
        [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1].map((t) => ({
          x: me[0] + (points[dot][0] - me[0]) * t - 4, y: me[1] + (points[dot][1] - me[1]) * t - 4, width: 8, height: 8,
        }))
      );
      const tagSize: [number, number] = [self.current?.offsetWidth ?? 0, self.current?.offsetHeight ?? 0];
      const [tagX, tagY] = placeLabels([[me[0], me[1]]], [tagSize], [...labels, ...links], { width, height })[0]
        ?? [me[0] + tagSize[0] + 16 < width ? 14 : -tagSize[0] - 14, -tagSize[1] / 2];

      const show = (label: HTMLElement | null, opacity: number, x: number, y: number) => {
        if (!label) return;
        label.style.opacity = String(opacity);
        label.style.visibility = opacity ? 'visible' : 'hidden';
        label.style.left = `${x}px`;
        label.style.top = `${y}px`;
      };
      const inside = (label: HTMLElement | null, x: number) => {
        const half = (label?.offsetWidth ?? 0) / 2;
        return Math.min(width - half, Math.max(half, x));
      };

      draw = () => {
        const area = stage.current!.getBoundingClientRect();
        const progress = calm ? 1 : clamp((HEADER - area.top) / (area.height - window.innerHeight));
        const themed = ease(clamp((progress - 0.16) / 0.2));
        const whole = ease(clamp((progress - 0.4) / 0.24));
        const named = clamp((progress - 0.62) / 0.05);
        const linked = ease(clamp((progress - 0.62) / 0.1));
        const mapped = ease(clamp((progress - 0.78) / 0.1));
        const zoom = Math.exp(zooms[0] + (zooms[1] - zooms[0]) * themed + (zooms[2] - zooms[1]) * whole);
        // One fixed point per move, so the picture shrinks around it instead of sliding sideways.
        const centre = (axis: 0 | 1, size: number) => {
          const disc = axis ? discs[own].y : discs[own].x;
          const pull = (from: number, to: number) => (1 / zoom - 1 / Math.exp(from)) / (1 / Math.exp(to) - 1 / Math.exp(from));
          return whole
            ? disc + (size / 2 - disc) * pull(zooms[1], zooms[2])
            : me[axis] + (disc - me[axis]) * pull(zooms[0], zooms[1]);
        };
        const [cx, cy] = [centre(0, width), centre(1, height)];
        const swell = zoom ** 0.62;
        const X = (x: number) => (x - cx) * zoom + width / 2;
        const Y = (y: number) => (y - cy) * zoom + height / 2;

        context.clearRect(0, 0, width, height);
        context.save();
        if (named) keepClear(context, labels, width, height);
        if (mapped) {
          context.strokeStyle = COLOR.line;
          context.globalAlpha = 0.55 * mapped;
          for (const [a, b, count] of map.flows) {
            if (count < MIN_FLOW) continue;
            context.lineWidth = lineWidth(count);
            curve(context, discs[a].x, discs[a].y, discs[b].x, discs[b].y);
          }
        }
        context.restore();
        discs.forEach((d) => {
          context.globalAlpha = themed;
          context.fillStyle = COLOR.disc;
          fillDot(context, X(d.x), Y(d.y), (d.r + 3) * zoom);
          context.strokeStyle = COLOR.rim;
          context.lineWidth = 1.2;
          context.stroke();
        });
        if (themed && whole < 1) {
          context.strokeStyle = '#38a5f5';
          context.lineWidth = 0.8;
          context.globalAlpha = 0.4 * themed * (1 - whole);
          context.beginPath();
          for (const [a, b] of scene.themeLinks) {
            context.moveTo(X(points[a][0]), Y(points[a][1]));
            context.lineTo(X(points[b][0]), Y(points[b][1]));
          }
          context.stroke();
        }
        const [mx, my] = [X(me[0]), Y(me[1])];
        if (linked && mapped < 1) {
          context.save();
          keepClear(context, labels, width, height);
          context.strokeStyle = '#ff8a5c';
          context.lineWidth = 2.2;
          context.globalAlpha = 1 - mapped;
          for (const { dot } of scene.neighbours) {
            context.beginPath();
            context.moveTo(mx, my);
            context.lineTo(mx + (X(points[dot][0]) - mx) * linked, my + (Y(points[dot][1]) - my) * linked);
            context.stroke();
          }
          context.restore();
        }
        points.forEach(([px, py], i) => {
          if (i === scene.dot) return;
          const [x, y] = [X(px), Y(py)];
          const lit = neighbours.has(i) ? linked * (1 - mapped) : 0;
          context.globalAlpha = 0.25 + 0.65 * themed;
          context.fillStyle = lit ? '#fff' : COLOR.dot;
          fillDot(context, x, y, 1.8 * swell + 2.4 * lit);
          if (!map.dots[i].updated || !mapped) return;
          context.globalAlpha = mapped;
          context.fillStyle = COLOR.act;
          fillDot(context, x, y, phone ? 3 : 4);
        });
        if (whole < 1) fadeEdges(context, width, height, 1 - whole);
        context.globalAlpha = 1;
        context.fillStyle = COLOR.act;
        fillDot(context, mx, my, 3.4 * swell);
        if (named) {
          context.globalAlpha = named;
          ring(context, mx, my, phone ? 6 : 8);
          context.globalAlpha = mapped;
          if (showsLead) ring(context, X(points[map.lead!][0]), Y(points[map.lead!][1]), phone ? 6 : 8);
          context.globalAlpha = 1;
        }

        show(card.current, 1 - clamp(themed * 3), inside(card.current, mx), my + 3.4 * swell);
        show(self.current, Math.max(clamp(themed * 3 - 2) * (1 - clamp(whole * 4)), named), mx + tagX, my + tagY);
        if (showsLead) {
          const [x, y] = points[map.lead!];
          const w = (lead.current?.offsetWidth ?? 0) + 13;
          show(lead.current, mapped, X(x) - w > 0 ? X(x) - w : X(x) + 13, Y(y) - 13);
        }
        names.current.forEach((name, i) => {
          show(name, isNamed({ phone }, i) ? named : 0, discs[i].x, discs[i].y + discs[i].r + 2);
        });
        setStep(STEP_AT.findLastIndex((at) => progress >= at));
      };
      draw();
    };

    const onScroll = () => {
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        draw();
      });
    };
    const observer = new ResizeObserver(setUp);
    observer.observe(element);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener('scroll', onScroll);
    };
  }, [map, scene, showsLead]);

  const shownLinks = scene.neighbours.length;
  const LINKS_STEP = 2;
  const steps = [
    ['One storyline', 'Articles about the same developing event are grouped into one storyline. This one received new articles in the last run.'],
    ['One theme', `Storylines with many links between them form a theme. This one, ${theme.name}, has ${theme.storylines}.`],
    [
      `${spelled(scene.linkCount)} links`,
      `${spelled(scene.linkCount)} other storylines name some of the same people, places or organisations, so they are linked to this one.${shownLinks < scene.linkCount ? ` These are the ${shownLinks} strongest.` : ''}`,
    ],
    [
      'The whole map',
      `The map from the top of the page. ${scene.linksAcross.toLocaleString('en-GB')} of its ${scene.linksTotal.toLocaleString('en-GB')} links join different themes. The closest pair, ${map.themes[map.flows[0][0]].name} and ${map.themes[map.flows[0][1]].name}, shares ${map.flows[0][2]}.`,
    ],
  ];

  return (
    <section className={s.form} id="how" aria-labelledby="how-title">
      <div className={s.stage} ref={stage}>
        <div className={`${s.wide} ${s.pin}`}>
          <div>
            <h2 id="how-title">From one article to the map</h2>
            <ol className={s.steps}>
              {steps.map(([title, text], i) => (
                <li key={title} data-on={step === i ? '' : undefined}>
                  <b>{title}</b>
                  <p>{text}</p>
                  {i === LINKS_STEP && (
                    <ul>{scene.neighbours.map(({ dot, title: linkedTitle }) => <li key={dot}>{linkedTitle}</li>)}</ul>
                  )}
                </li>
              ))}
            </ol>
            <p className={s.note}>
              Positions are computed from all links at once, so two linked storylines can still sit apart.
            </p>
          </div>
          <div className={s.view} ref={box}>
            <canvas ref={canvas} role="img" aria-label="Storylines grouping into themes, then into the whole map" />
            {map.themes.map(({ name }, i) => (
              <span key={name + i} ref={(e) => { names.current[i] = e; }} className={s.themeName} style={{ opacity: 0 }}>{name}</span>
            ))}
            <div ref={card} className={s.card} style={{ visibility: 'hidden' }}>
              {scene.title}
              {scene.articles.map((title) => <small key={title}>{title}</small>)}
            </div>
            <span ref={self} className={s.tag} style={{ visibility: 'hidden' }}>This storyline</span>
            {showsLead && <span ref={lead} className={s.tag} style={{ visibility: 'hidden' }}>Today’s lead</span>}
          </div>
        </div>
      </div>
    </section>
  );
}
