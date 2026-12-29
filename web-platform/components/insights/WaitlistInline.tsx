'use client';

import { useState } from 'react';

type FormState = 'idle' | 'loading' | 'success' | 'error';

export default function WaitlistInline() {
  const [email, setEmail] = useState('');
  const [state, setState] = useState<FormState>('idle');
  const [errorMsg, setErrorMsg] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email) return;

    setState('loading');
    setErrorMsg('');

    try {
      const res = await fetch('/api/proxy/waitlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });

      if (res.ok) {
        setState('success');
        setEmail('');
      } else if (res.status === 409) {
        setErrorMsg("You're already on the list — check your inbox.");
        setState('error');
      } else {
        setErrorMsg('Something went wrong. Please try again.');
        setState('error');
      }
    } catch {
      setErrorMsg('Cannot reach server. Please try again later.');
      setState('error');
    }
  };

  if (state === 'success') {
    return (
      <p role="status" className="font-medium text-ink">
        You&apos;re on the list. Your access code is on its way.
      </p>
    );
  }

  return (
    <div>
      <form onSubmit={handleSubmit} className="flex flex-col gap-2.5 sm:flex-row">
        <input
          type="email"
          required
          autoComplete="email"
          aria-label="Your email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="you@example.com"
          className="field"
        />
        <button type="submit" disabled={state === 'loading'} className="action shrink-0">
          {state === 'loading' ? 'Sending…' : 'Get access'}
        </button>
      </form>
      {state === 'error' && (
        <p role="alert" className="mt-2 text-sm text-ink">
          {errorMsg}
        </p>
      )}
    </div>
  );
}
