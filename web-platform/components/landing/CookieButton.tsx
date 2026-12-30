'use client';

/** Reopens the consent panel (see `components/CookieConsent.tsx`). */
export default function CookieButton() {
  return (
    <button type="button" onClick={() => window.dispatchEvent(new Event('open-cookie-preferences'))}>
      Manage cookies
    </button>
  );
}
