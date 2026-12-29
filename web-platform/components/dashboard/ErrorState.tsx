interface ErrorStateProps {
  /** `partial`: one part of a page failed; the others stand in for the whole page. */
  type?: 'offline' | 'server' | 'partial';
  message?: string;
  onRetry?: () => void;
}

const MESSAGES = {
  offline: 'Check your connection, then try again.',
  server: 'The service is not answering right now. Try again in a few minutes.',
  partial: 'This part could not be loaded.',
};

export default function ErrorState({ type = 'server', message, onRetry }: ErrorStateProps) {
  const text = message ?? MESSAGES[type];
  const retry = onRetry && (
    <button type="button" onClick={onRetry} className={`action ${type === 'partial' ? 'action-quiet' : ''}`}>
      Try again
    </button>
  );

  if (type === 'partial') {
    return (
      <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-panel p-4">
        <p>{text}</p>
        {retry}
      </div>
    );
  }
  return (
    <div role="alert" className="mx-auto flex min-h-[60dvh] max-w-md flex-col items-start justify-center gap-5 px-4">
      <div>
        <h1 className="text-2xl">{type === 'offline' ? 'You are offline' : 'This page could not be loaded'}</h1>
        <p className="mt-2 text-fg-muted">{text}</p>
      </div>
      {retry}
    </div>
  );
}
