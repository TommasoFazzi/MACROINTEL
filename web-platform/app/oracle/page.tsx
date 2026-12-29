'use client';

import { useState, useRef, useEffect, KeyboardEvent } from 'react';
import { ArrowUp } from 'lucide-react';
import { useOracleChat } from '../../hooks/useOracleChat';
import { OracleHeader } from '@/components/oracle/OracleHeader';
import { OracleGuideModal } from '@/components/oracle/OracleGuideModal';
import { OracleSettingsPanel } from '@/components/oracle/OracleSettingsPanel';
import { OracleEmptyState } from '@/components/oracle/OracleEmptyState';
import { OracleThinkingState } from '@/components/oracle/OracleThinkingState';
import { UserBubble, AssistantBubble } from '@/components/oracle/OracleMessage';
import { OracleSourcesList } from '@/components/oracle/OracleSourcesList';
import { AppShell } from '@/components/shell';
import Dialog from '@/components/ui/Dialog';

export default function OraclePage() {
  const {
    messages,
    allSources,
    isLoading,
    error,
    sendMessage,
    clearMessages,
    activeFilters,
    setActiveFilters,
  } = useOracleChat();

  const [input, setInput] = useState('');
  const [showGuide, setShowGuide] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showSourcesSheet, setShowSourcesSheet] = useState(false);
  const [highlightedSource, setHighlightedSource] = useState<number | null>(null);

  const bottomRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const hasMessages = messages.length > 0;

  useEffect(() => {
    if (messages.length > 0) bottomRef.current?.scrollIntoView({ block: 'nearest' });
  }, [messages, isLoading]);

  const handleInputChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setInput(e.target.value);
    e.target.style.height = 'auto';
    e.target.style.height = Math.min(e.target.scrollHeight, 200) + 'px';
  };

  const handleSend = () => {
    const q = input.trim();
    if (!q || isLoading) return;
    setInput('');
    setHighlightedSource(null);
    if (textareaRef.current) textareaRef.current.style.height = 'auto';
    sendMessage(q);
    textareaRef.current?.focus();
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const handleCitationClick = (n: number) => {
    setHighlightedSource(n);
    if (window.innerWidth < 1024) {
      setShowSourcesSheet(true);
    }
    setTimeout(() => setHighlightedSource(null), 3000);
  };

  // Prefill from `?q=` — the command palette's "Ask Oracle" entry routes here with the typed
  // text (task 4.3). Read from `location.search` rather than `useSearchParams()` on purpose:
  // this is a one-shot mount-time prefill, and `useSearchParams` would force the whole page
  // (one large client component) behind a Suspense boundary for no behavioural gain.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get('q');
    if (!q) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reads window.location (client-only); a render-time read would mismatch SSR
    setInput(q);
    // Left in the composer rather than auto-sent: the reader should see and be able to edit
    // the query before it costs an LLM call.
    textareaRef.current?.focus();
  }, []);

  const handleQueryInject = (q: string) => {
    setInput(q);
    textareaRef.current?.focus();
  };

  const handleClearSession = () => {
    clearMessages();
    setHighlightedSource(null);
  };

  const filterCount = [
    (activeFilters.mode ?? 'both') !== 'both',
    (activeFilters.search_type ?? 'hybrid') !== 'hybrid',
    activeFilters.start_date || activeFilters.end_date,
    activeFilters.gpe_filter?.length,
  ].filter(Boolean).length;

  return (
    <AppShell fullBleed>
      <main className="flex h-full flex-col">
        <OracleHeader
          onGuide={() => setShowGuide(true)}
          onFilters={() => setShowSettings(true)}
          onNewSession={handleClearSession}
          onSources={() => setShowSourcesSheet(true)}
          hasMessages={hasMessages}
          filterCount={filterCount}
        />

        <div className="flex min-h-0 flex-1">
          <div className="flex min-w-0 flex-1 flex-col">
            <div className="rings relative flex-1 overflow-y-auto px-4 py-6 md:px-8">
              {hasMessages ? <h1 className="sr-only">Ask Oracle</h1> : <OracleEmptyState onQuery={handleQueryInject} />}
              <div role="log" aria-label="Conversation">
                {messages.map((msg) =>
                  msg.role === 'user' ? (
                    <UserBubble key={msg.id} msg={msg} />
                  ) : (
                    <AssistantBubble key={msg.id} msg={msg} onCitationClick={handleCitationClick} />
                  )
                )}
              </div>
              {isLoading && <OracleThinkingState />}
              {error && (
                <p role="alert" className="context mx-auto max-w-2xl">
                  {error}
                </p>
              )}
              <div ref={bottomRef} />
            </div>

            <div className="shrink-0 border-t border-line px-4 py-4 md:px-8">
              <div className="mx-auto flex max-w-2xl items-end gap-2 rounded-xl border border-edge bg-panel py-2 pl-4 pr-2 transition-colors focus-within:border-primary">
                <textarea
                  ref={textareaRef}
                  value={input}
                  onChange={handleInputChange}
                  onKeyDown={handleKeyDown}
                  aria-label="Your question"
                  aria-describedby="composer-hint"
                  placeholder="Ask a question"
                  rows={1}
                  className="max-h-[200px] min-h-11 flex-1 resize-none bg-transparent py-2.5 leading-normal text-ink placeholder:text-fg-muted focus-visible:outline-none"
                />
                <button
                  type="button"
                  onClick={handleSend}
                  disabled={!input.trim() || isLoading}
                  aria-label="Send"
                  className="action h-11 w-11 shrink-0 !px-0"
                >
                  <ArrowUp aria-hidden className="h-5 w-5" />
                </button>
              </div>
              <p id="composer-hint" className="mt-2 hidden text-center text-sm text-fg-muted md:block">
                Enter to send, Shift + Enter for a new line
              </p>
            </div>
          </div>

          {hasMessages && (
            <aside aria-labelledby="sources-title" className="relative hidden w-96 shrink-0 overflow-y-auto border-l border-line bg-panel px-7 py-6 lg:block">
              <h2 id="sources-title" className="mb-2 text-lg">
                Sources
              </h2>
              <OracleSourcesList sources={allSources} highlighted={highlightedSource} />
            </aside>
          )}
        </div>
      </main>

      <Dialog open={showSourcesSheet} onClose={() => setShowSourcesSheet(false)} title="Sources" variant="side">
        <OracleSourcesList sources={allSources} highlighted={highlightedSource} />
      </Dialog>
      <OracleGuideModal
        open={showGuide}
        onClose={() => setShowGuide(false)}
        onQuerySelect={(q) => {
          setShowGuide(false);
          handleQueryInject(q);
        }}
      />
      <OracleSettingsPanel
        open={showSettings}
        onClose={() => setShowSettings(false)}
        activeFilters={activeFilters}
        setActiveFilters={setActiveFilters}
      />
    </AppShell>
  );
}
