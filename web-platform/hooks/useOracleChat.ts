'use client';

import { useState, useCallback, useRef } from 'react';
import type {
  OracleChatMessage,
  OracleActiveFilters,
  OracleResponse,
  OracleSource,
} from '../types/oracle';

// Generate a stable session ID per browser session
let _sessionId: string | null = null;
function getSessionId(): string {
  if (!_sessionId) {
    _sessionId =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : Math.random().toString(36).slice(2);
  }
  return _sessionId;
}

export function useOracleChat() {
  const [messages, setMessages] = useState<OracleChatMessage[]>([]);
  const [allSources, setAllSources] = useState<OracleSource[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeFilters, setActiveFilters] = useState<OracleActiveFilters>({
    mode: 'both',
    search_type: 'hybrid',
  });
  const abortControllerRef = useRef<AbortController | null>(null);
  // Stable ref so sendMessage closure always reads current accumulated length
  const allSourcesLengthRef = useRef(0);

  const sendMessage = useCallback(
    async (query: string) => {
      if (!query.trim() || isLoading) return;

      setError(null);

      const userMsg: OracleChatMessage = {
        id: crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(),
        role: 'user',
        content: query.trim(),
        timestamp: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, userMsg]);
      setIsLoading(true);

      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      abortControllerRef.current = new AbortController();

      try {
        const timeoutId = setTimeout(
          () => abortControllerRef.current?.abort(),
          360000
        );

        const response = await fetch('/api/proxy/oracle/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            query: query.trim(),
            session_id: getSessionId(),
            mode: activeFilters.mode ?? 'both',
            search_type: activeFilters.search_type ?? 'hybrid',
            start_date: activeFilters.start_date ?? null,
            end_date: activeFilters.end_date ?? null,
            categories: null,
            gpe_filter: activeFilters.gpe_filter ?? null,
          }),
          signal: abortControllerRef.current.signal,
        });

        clearTimeout(timeoutId);

        if (!response.ok) {
          const err = await response.json().catch(() => ({}));
          throw new Error(typeof err.detail === 'string' ? err.detail : 'Oracle is not answering right now. Try again in a few minutes.');
        }

        const json = await response.json();
        const data: OracleResponse = json.data;

        // Capture offset before appending new sources
        const sourceOffset = allSourcesLengthRef.current;
        const newSources = data.sources ?? [];
        allSourcesLengthRef.current += newSources.length;
        setAllSources((prev) => [...prev, ...newSources]);

        const assistantMsg: OracleChatMessage = {
          id: crypto.randomUUID ? crypto.randomUUID() : Date.now().toString() + 'a',
          role: 'assistant',
          content: data.answer,
          timestamp: new Date().toISOString(),
          sources: newSources,
          sourceOffset,
          query_plan: data.query_plan,
          metadata: data.metadata,
        };
        setMessages((prev) => [...prev, assistantMsg]);
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') {
          setError('The answer took too long. Try again, or ask a narrower question.');
        } else {
          setError(err instanceof Error ? err.message : 'Something went wrong. Try again.');
        }
      } finally {
        setIsLoading(false);
        abortControllerRef.current = null;
      }
    },
    [isLoading, activeFilters]
  );

  const clearMessages = useCallback(() => {
    setMessages([]);
    setAllSources([]);
    allSourcesLengthRef.current = 0;
    setError(null);
    _sessionId = null;
  }, []);

  const lastAssistantMessage = messages
    .slice()
    .reverse()
    .find((m) => m.role === 'assistant');

  return {
    messages,
    allSources,
    isLoading,
    error,
    sendMessage,
    clearMessages,
    lastAssistantMessage,
    activeFilters,
    setActiveFilters,
  };
}
