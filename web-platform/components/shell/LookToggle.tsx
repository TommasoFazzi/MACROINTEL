'use client';

import { useSyncExternalStore } from 'react';

const LOOKS = [
  { value: 'navy', label: 'Navy' },
  { value: 'graphite', label: 'Graphite' },
] as const;

type Look = (typeof LOOKS)[number]['value'];

/** The look lives on <html data-look>, set before first paint by the script in app/layout.tsx. */
function subscribe(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-look'] });
  return () => observer.disconnect();
}

const currentLook = (): Look => (document.documentElement.dataset.look === 'graphite' ? 'graphite' : 'navy');

function setLook(look: Look) {
  document.documentElement.dataset.look = look;
  try {
    localStorage.setItem('look', look);
  } catch {
    // Storage can be blocked: the choice then lasts for this visit only.
  }
}

export default function LookToggle() {
  const look = useSyncExternalStore(subscribe, currentLook, () => 'navy' as Look);
  return (
    <div role="group" aria-label="Colours" className="flex text-sm">
      {LOOKS.map(({ value, label }) => (
        <button
          key={value}
          type="button"
          aria-pressed={look === value}
          onClick={() => setLook(value)}
          className={`min-h-9 rounded-md px-2.5 transition-colors duration-instant ${
            look === value ? 'bg-panel-raised text-ink' : 'text-fg-muted hover:text-ink'
          }`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
