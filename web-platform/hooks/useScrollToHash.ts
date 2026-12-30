import { useEffect } from 'react';

const SETTLE_MS = 60; // the router writes the address and resets the scroll just after rendering

/**
 * Follows the #part of the address once the content is there: it arrives after the page, too late
 * for the browser to do it.
 */
export function useScrollToHash(isReady: boolean) {
  useEffect(() => {
    if (!isReady) return;
    const timer = setTimeout(() => {
      const id = window.location.hash.slice(1);
      if (id) document.getElementById(id)?.scrollIntoView();
    }, SETTLE_MS);
    return () => clearTimeout(timer);
  }, [isReady]);
}
