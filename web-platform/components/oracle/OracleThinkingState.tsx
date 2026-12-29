/** Shown while waiting. The API does not report progress, so neither does this. */
export function OracleThinkingState() {
  return (
    <p role="status" className="mx-auto flex w-full max-w-2xl items-center gap-3 py-3 text-fg-muted">
      <span aria-hidden className="h-2.5 w-2.5 animate-pulse rounded-full bg-dot" />
      Searching the sources and writing the answer. This can take up to 30 seconds.
    </p>
  );
}
