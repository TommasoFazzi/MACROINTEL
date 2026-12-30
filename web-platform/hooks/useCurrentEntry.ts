import { useEffect, useState } from 'react';

/** The entry being read: the last one whose start has passed the upper third of the window. */
export function useCurrentEntry(ids: string[]): string {
  const [current, setCurrent] = useState(ids[0]);
  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const passed = ids.filter((id) => {
        const element = document.getElementById(id);
        return element && element.getBoundingClientRect().top < window.innerHeight * 0.35;
      });
      setCurrent(passed.at(-1) ?? ids[0]);
    };
    const onScroll = () => {
      frame ||= requestAnimationFrame(update);
    };
    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      cancelAnimationFrame(frame);
    };
  }, [ids]);
  return current;
}
