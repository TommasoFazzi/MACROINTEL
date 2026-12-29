'use client';

import { useEffect, useEffectEvent, useImperativeHandle, useMemo, useRef, type Ref } from 'react';
import { groupByTheme } from '@/lib/storylines';
import type { GraphNetwork } from '@/types/stories';
import { createStorylineMap, type MapController, type MapOptions } from './mapCanvas';
import { layoutMap, type MapData } from './mapLayout';

export type StorylineMapHandle = Pick<MapController, 'highlight' | 'zoomBy' | 'showAll' | 'showPath'>;

interface StorylineMapProps extends Pick<MapOptions, 'lit' | 'onPick' | 'onTheme'> {
  graph: GraphNetwork;
  label: string;
  /** Storylines followed so far, in order. */
  path?: number[];
  focusId?: number | null;
  themeId?: number | null;
  ref?: Ref<StorylineMapHandle>;
}

const NONE: number[] = [];

// Laying out 500 storylines takes a moment, and the dashboard and the storylines page show the
// same ones: keep the last result.
let cached: { graph: GraphNetwork; data: MapData } | null = null;
function layoutOf(graph: GraphNetwork): MapData {
  if (cached?.graph !== graph) cached = { graph, data: layoutMap(groupByTheme(graph.nodes), graph.links) };
  return cached.data;
}

/** The map of all storylines. Everything on it can also be reached from the lists beside it. */
export default function StorylineMap({
  graph,
  label,
  lit,
  path = NONE,
  focusId = null,
  themeId = null,
  onPick,
  onTheme,
  ref,
}: StorylineMapProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const mapRef = useRef<MapController | null>(null);
  // The theme reached by zooming: the camera is already there and must not jump.
  const zoomedTo = useRef<number | null | undefined>(undefined);
  const data = useMemo(() => layoutOf(graph), [graph]);

  const pick = useEffectEvent(onPick);
  const enter = useEffectEvent((id: number | null, zoomed: boolean) => {
    if (zoomed) zoomedTo.current = id;
    onTheme(id, zoomed);
  });

  useEffect(() => {
    const map = createStorylineMap(canvasRef.current!, {
      data,
      lit,
      onPick: (id) => pick(id),
      onTheme: (id, zoomed) => enter(id, zoomed),
    });
    mapRef.current = map;
    return () => {
      mapRef.current = null;
      map.destroy();
    };
  }, [data, lit]);

  useEffect(() => {
    mapRef.current?.show(path, focusId, themeId, zoomedTo.current === themeId);
    zoomedTo.current = undefined;
  }, [path, focusId, themeId, data, lit]);

  useImperativeHandle(ref, () => ({
    highlight: (id) => mapRef.current?.highlight(id),
    zoomBy: (factor) => mapRef.current?.zoomBy(factor),
    showAll: () => mapRef.current?.showAll(),
    showPath: () => mapRef.current?.showPath(),
  }), []);

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={label}
      className={`absolute inset-0 h-full w-full ${lit ? '' : 'touch-none'}`}
    />
  );
}
