# LLM Context

## Purpose
Large Language Model integration layer for intelligence report generation, RAG-based Q&A, and query analysis. Uses a **5-tier native factory pattern** (`LLMFactory`) spanning Google Gemini, Anthropic Claude, and OpenAI-compatible providers (DeepSeek, Mistral). Reports are enriched with **narrative storyline context** from the Narrative Engine.

## LLM Factory (llm_factory.py)

`LLMFactory.get(tier)` reads `config/llm_routing.yaml` and returns a typed `BaseLLMClient`:

| Tier | Model | Provider | Call Sites |
|------|-------|----------|-----------|
| T1 | Gemini 3.1 Pro (`gemini-3.1-pro-preview`) | google-generativeai | macro_analysis, strategic_report, weekly and recap reports, report_compare |
| T2 | Claude Sonnet 4.6 | anthropic | Oracle agentic loop + synthesis |
| T3 | DeepSeek V3.2 | openai-compatible | structured_analysis, macro_signals, article_signals, citation_verifier |
| T4a | Gemini 2.5 Flash-Lite | google-generativeai | geocode_geonames (entity disambiguation) |
| T4b | Mistral Codestral 2 | openai-compatible | sql_generation (query_router) |
| T5 | Gemini 2.5 Flash-Lite | google-generativeai | relevance_filter, bullet_generator, report_title, communities |
| T6 | gpt-6-luna (`request_params`: low reasoning, `flex` tier) | openai | `src/nlp/affair_cards.py`. A tier with `request_params` sends `max_completion_tokens` and no sampling params (OpenAI reasoning models reject them). When `flex` has no capacity (429) the call is repeated on the standard tier, at double the price |

`LLMFactory.get(tier, timeout=None)` — optional `timeout` overrides the tier's configured value for callers with long outputs (the citation verifier uses T3 with 180s; the T3 default is 45s). `BaseLLMClient.model_name` returns the provider model id (used for `generation_context.writer_model`).

`GeminiClient.generate_content_raw(prompt, generation_config)` — compatibility shim for `report_generator.py` call sites that pass raw `generation_config` dicts. Remove once full migration to `generate()` is complete.

**T1 fallback:** `fallback_model` in `llm_routing.yaml` (Gemini tiers only). `GeminiClient` calls it once when the main model is not found, unavailable, timed out or out of quota; `model_name` then reports the model that really answered. T1 is a preview model and can be withdrawn without a stable successor.

**Cut texts:** Gemini counts its reasoning in `max_tokens`. `GeminiClient.generate()` logs an error when a text stops at the limit; the daily briefing uses 16384 because 8192 cut a test one.

**API keys are always `.strip()`-ped on read** (all 4 clients: `GeminiClient`, `ClaudeClient`, `OpenAICompatibleClient`) — GitHub Actions secrets can carry trailing whitespace/newlines when pasted, which silently produces a "key looks right but 401s" failure. Fixed 2026-07-08 for `OpenAICompatibleClient` (was root-causing a T3/DeepSeek 401 in `extract_macro_signals()`); `GeminiClient`/`ClaudeClient` also patched preventively (only 5 older standalone files had been covered by the 2026-02-23 fix, not this factory). Any new client added here must follow the same pattern.

**T3 JSON schema tradeoff**: DeepSeek V3.2 via OpenAI-compatible API has no `response_schema` enforcement. Mitigation: schema injected as JSON example in prompt + single Pydantic retry via `OpenAICompatibleClient.generate_with_schema_retry()`. Monitor `ValidationError` rate in logs (target < 5%).

**T3 censorship risk — TODO: test and monitor**: DeepSeek V3.2 is trained by a Chinese company and may refuse, truncate, or produce politically filtered output on topics sensitive to the Chinese government (Taiwan sovereignty, Xinjiang/Tibet, Tiananmen, CCP leadership, Hong Kong protests, China-Russia cooperation, PLA military operations). This platform processes exactly this kind of geopolitical content. Observed behaviors to watch for:
- Silent truncation: response ends abruptly without error, Pydantic validation passes but signal fields are empty
- Soft refusal: model returns a generic "I cannot provide analysis on this topic" that passes JSON schema but has zero intelligence value
- Selective omission: China-related signals systematically absent from `extract_article_signals_with_context()` and `generate_structured_analysis()` output

**Required validation before relying on T3 for production**: Run a targeted eval on a batch of China/Taiwan/HK articles and compare structured signal output against a ground-truth baseline (manually annotated or Claude Sonnet output). If refusal rate or omission rate exceeds 5% on sensitive geopolitical topics, migrate T3 to an uncensored alternative (e.g., Mistral Large, Claude Haiku 4.5, or self-hosted Qwen). Log the comparison in `tests/evals/` as `eval_t3_censorship`.

**Required env vars**: `GEMINI_API_KEY`, `ANTHROPIC_API_KEY`, `DEEPSEEK_API_KEY`, `MISTRAL_API_KEY`.

## Architecture Role
Intelligence synthesis layer that consumes context from the vector database and narrative graph, then produces human-readable reports. Sits between `src/storage/` (RAG retrieval), `src/nlp/narrative_processor.py` (storyline context), and `src/hitl/` (human review).

## Key Files

- `report_generator.py` - Daily/weekly report generation (~4250 lines)
  - `ReportGenerator` class - Main report generation engine
  - RAG pipeline: Query expansion → Semantic search → Reranking → LLM synthesis (`_retrieve_history()`). **Only for the v1 fallback and the Romania report**: the v2 prompt has no history section, so v2 retrieves nothing and stores an empty `historical_context`
  - **Article selection** (`article_selection.py`, `config/report_selection.yaml`, `config/focus_areas.yaml`): `mode: embedding` uses `filter_relevant_articles()` (five areas joined, cosine >= 0.30); `mode: balanced` uses `select_articles()`, rules only and no model calls: closest focus area, `area_reserve` places per area in turn, then best score (area similarity + coverage by other publishers + authority), publisher cap on each block of `writer_articles`. Both are computed every day and compared in the run summary; a failure of the balanced one never stops the report
  - `sources.recent_articles` = the articles in the prompt, in prompt order (`[Article N]` = position N; the web pages rely on it)
  - **Narrative context** (`_get_narrative_context()`): Fetches top 10 storylines by momentum, their graph edges, and recent linked articles
  - **XML formatting** (`_format_narrative_xml()`): Formats storyline data as structured XML for the LLM prompt
  - Report structure includes 5 sections: Executive Summary, Key Developments, Trend Analysis, Investment Implications, **Strategic Storyline Tracker**
  - Cross-encoder reranking (multilingual, `RERANKER_MODEL` in `rag_tool.py`) for precision
  - Trade signal extraction with ticker whitelist
  - Macro-first pipeline (`--macro-first` flag)
    - **Degraded reasons** (report-faithfulness-guardrails): `run_macro_first_pipeline()` returns `degraded_reasons: list[str]` — `condensation_failed`, `signals_extraction_failed`, `signals_zero`, `verifier_failed`, `verifier_incomplete`. The report is still saved with `success=True`; `scripts/generate_report.py` turns a non-empty list into exit 3. Before this, a T3 401 produced 0 signals for three months on a green run.
    - **Condensation** (`condense_macro_context()`): Gemini 2.5 Flash with `response_schema=MACRO_CONDENSED_SCHEMA` (plain dict; length limits stay in Pydantic `MacroCondensedContext`), `CONDENSE_TIMEOUT_S=90` (observed 5-16 s), `CONDENSE_MAX_ATTEMPTS=2`; on failure logs the first 2000 chars of the raw reply. JSON mode without a schema produced malformed JSON in 4 of 14 runs (2026-10-17, 26-28) → `condensation_failed`.
    - **Citation verifier**: `_verify_citations(report)` runs `CitationVerifier` (see `citation_verifier.py`) before `save_report()` and stores the result in `metadata.faithfulness` (`status: ok` or `incomplete` + metrics, or `status: error`). Skipped for reports without `generation_context` (Romania).
  - **Generation context** (`report['generation_context']`, daily global reports, v1 and v2): exactly what the writer saw — `writer_path`, `writer_model`, `system_prompt`, `user_prompt`, `articles_in_prompt` (`{n, article_id, link, title, source, date, excerpt}`; v2 = the first `writer_articles` (30) with `summary[:500]`, v1 = all with summary + `full_text[:2000]`), `storylines_in_prompt` (`{rank, storyline_id, title, summary}` — `[Storyline N]` = `rank`), `macro_context_text`, `macro_snapshot` (`_capture_macro_snapshot()`: `_get_macro_indicators()` rows as read at report time (the report no longer fetches or writes macro rows), same 5-day lookback as `get_macro_context_text()`, so what the writer saw survives the next evening's fetch and settlement refresh). Made JSON-safe by `_json_safe()`; persisted by `DatabaseManager.save_report()` into `report_generation_context` (migration 048).
  - **Cite-or-omit rule**: the v1 prompt embeds `CITE_OR_OMIT_RULE` from `src/macro/strategic_intelligence_prompt.py` (same constant as v2).
  - Output metadata includes `narrative_context` (storylines used, edges count)
  - **Citation linkification** (Phase 2): Converts `[Article N]` references in report to Markdown links `[Article N](url)` using article URLs from `recent_articles` list. Applied post-generation before header prepend.
  - **Earlier briefings** (`_fetch_earlier_briefings()`): the v2 writer gets title and Key Developments of the last three dailies, without citation markers, and must date events and not present a covered one as new. Stopgap until the register of dated facts (`dated-fact-memory`). If the query fails the section says "None available".
  - **LLM title generation** (`_generate_report_title()`, `_extract_bluf_from_text()`): T5 writes one headline (max 80 chars) about one event. The daily gives it only the first sentence of the Executive Summary (`_lead_sentence()`), so it cannot join two stories; weekly and recap give it their opening. `_split_mixed_markers()` turns `[Article 5, Storyline 4]` into two markers, the form `CitationVerifier` reads. Stored in `metadata['title']`. Non-critical — falls back to `""` on failure.
  - **Phase 3 — Convergence + SC**: After `build_jit_context()`, calls `match_convergences()` and `build_sc_signals_context()` from `src/macro/`. Results encapsulated in `SimpleNamespace p3` and returned via `_phase3` key in result dict.
  - **`_get_macro_metadata()`**: Reads `macro_indicator_metadata` from DB, returns `{key: {staleness_days, expected_frequency, is_stale, reliability, last_updated}}`. Used by Phase 3 for staleness-aware convergence scoring.
  - **Macro rows**: the prompt text, `_capture_macro_snapshot()` and the movers screening all read `DatabaseManager.get_latest_macro_rows()` (newest row of each indicator in 5 days, with its date). Reading one date for all lost the FRED rates that arrive a day late (10Y, 2Y, real rate, credit spread). Deltas use `previous_value`, never the calendar day before.
  - **Phase 4 — Macro Analysis LLM call #1**: `_generate_macro_analysis_v2(macro_context_raw, jit_context_block, active_convergences, sc_signals, sc_prompt_block, metadata, target_date)` — calls T1 (`gemini-3.1-pro-preview`) with `timeout=180s` override (T1 default is 120s — overridden here to handle large JSON prompts). Includes 1 retry with 10s backoff for transient 504/network errors. Validates against `MacroAnalysisResultV2` (7 Literal-constrained regime labels + new optional fields `asset_state_map`, `causal_hypotheses`, `macro_state_narrative`), persists to `macro_regime_history` via `get_macro_regime_persistence_singleton()`. Called from `generate_report()` using `_phase3` data. Returns `{'success': True, 'result': validated.model_dump()}` or `{'success': False, 'error': ...}`.
  - **Phase 5 — Strategic Report LLM call #2 (active)**: `_generate_strategic_report(macro_analysis_json, articles, storylines_xml, target_date, data_quality_flags, macro_context_raw="")` — assembles prompt via `build_strategic_intelligence_prompt()`, fetches 60-day regime history XML, calls `gemini-2.5-flash` with `system_instruction`. `macro_context_raw` is the raw indicator text passed from `generate_report()` so call #2 can cross-check P30/MA/σ values directly. In `generate_report()`: if v2 analysis succeeded (`use_strategic_v2=True`), uses this path and produces 7-section strategic report; otherwise falls back silently to v1 5-section prompt. 4 module-level helpers: `_format_regime_history_xml`, `_build_data_quality_flags`, `_adapt_articles_for_strategic_prompt`, `_linkify_citations`. `metadata['macro_analysis']['strategic_v2']` tracks which path was used.
  - **V2 Macro Dashboard (Option B)**: `_format_macro_dashboard_v2(macro_v2, target_date)` — Python-only rendering of `MacroAnalysisResultV2` as a visual pre-report header, mirroring v1 style. Class-level maps: `_KEY_UNIT_FORMAT` (indicator key → format type), `_REGIME_EMOJI`, `_SEVERITY_PREFIX`. Helper `_fmt_v2_value(key, value)` formats `float` → `"$78.5"` / `"4.12%"` / `"1.0823"` / `"14.2"` based on unit type. Ticker bar: skips `noise` items, bolds `significant` items. Regime rendered with confidence % and top-2 drivers. Divergences sorted by severity (critical → significant → notable). SC signals filtered to medium/high confidence only. Wired into V2 path at `generate_report()` line ~2270 — prepended before the 7-section body, after the H1 title. V1 path (`_format_macro_dashboard()`) remains unchanged as fallback.
  - **Romania Vertical** (`report_type` parameter on `generate_report()`): `"global"` (default, unchanged), `"romania-daily"`, `"romania-weekly"`. When Romania, `generate_report()` applies Romania-specific cadence weights to article filtering, then branches into `_generate_romania_report()` after narrative context is fetched.
    - `_generate_romania_report(ctx: RomaniaReportContext)` — accepts a `RomaniaReportContext` dataclass (replaces 6 positional params). Dispatches to `ROMANIA_DAILY_SYSTEM_PROMPT` or `ROMANIA_WEEKLY_SYSTEM_PROMPT`, calls `_generate_romania_macro_analysis()` for structured macro header, builds prompt with articles + RAG + narrative XML. `format_recent_articles()` called with `fresh_cutoff` so articles from last 24h get `[FRESH]` tag. Model: T1 with `timeout=240s`, `temperature=0.35`.
    - `_generate_romania_macro_analysis()` — T5 (Flash-Lite) call that reads 5 RO indicators from DB (single `DISTINCT ON` query including `ma_7d`, `ma_30d`, `pct_change_7d`, `pct_change_30d`, `percentile_rank_30d` from migration 038), produces a 120-word Italian interpretive paragraph (monetary regime, inflation, fiscal risk, EUR/RON). Trend context now derived from pre-computed columns (`Δ7m`, `Δ30m`, `MA30m`, `P30: HIGH/LOW ⚠️`) instead of the old 60-day raw series query — cheaper and more consistent. Returns `_format_romania_macro_header() + "\n\n**Analisi macro:**\n" + paragraph`. Falls back to plain header on any failure — report never blocked.
    - **`BET_INDEX` removed from the prompt's `_LABELS` dict (2026-07-16)**: its only source (Stooq CSV endpoint) is permanently down — legacy `/q/l/` 404s for any symbol, the new `/q/d/l/` requires a JS proof-of-work challenge, no free alternative found on yfinance/TradingView. The fetch (`_fetch_stooq` in `openbb_service.py`) is left as-is (fails silently, RO indicator count stays 6/8) per explicit decision, but the LLM prompt no longer lists it — previously it always rendered as a dead "BET Index: n/d (nessun dato)" line every run. `src/api/routers/romania.py`'s `_RO_INDICATOR_KEYS` still includes it (harmless — the API loop only emits indicators that have DB rows, so it simply never appears in the response).
    - `RomaniaReportContext` — `@dataclass` defined at module level (before `ReportGenerator` class), encapsulates the 6 fields passed into `_generate_romania_report()`.
    - `_format_romania_macro_header()` — queries `macro_indicators LEFT JOIN macro_indicator_metadata WHERE country_code='RO'` for 5 keys (BNR_RATE, RO_CPI_YOY, EUR_RON, RO_DEFICIT_GDP, RO_10Y_YIELD), formats as single-line: `"Contesto macro [YYYY-MM-DD]: BNR X% · CPI YoY X% · EUR/RON X · Deficit/PIL X% · 10Y RON X%"`. Staleness threshold is **dynamic per `expected_frequency`** (`_FREQUENCY_STALE_DAYS` class-level dict): daily→3d, weekly→14d, monthly→75d, quarterly→120d, annual→400d. Previously hardcoded at 30d which caused all monthly FRED series (BNR_RATE, CPI, yield) to always show `n/d`.
    - `_get_source_geo_regions()` — queries `intelligence_sources` for `{name: geo_region}` mapping; used by `filter_storylines_for_report()` inside `_get_narrative_context()` for Romania report types.
    - `_get_source_cadence_weights(cadence_key)` — queries `intelligence_sources WHERE geo_region IN ('romania','cee')` for `{name: cadence_weight[cadence_key]}` flat dict; used by `filter_relevant_articles()` to boost article ordering.
    - `_get_narrative_context()` accepts `report_type` — fetches 30 storylines for Romania (vs 10 for global), applies `filter_storylines_for_report()` with Romania scoring, returns sorted + scored storylines with `romania_score` breakdown.
    - `filter_relevant_articles()` accepts `cadence_weight_key` and `source_cadence_weights` — when both provided, multiplies each article's similarity score by its source's cadence weight before sorting (0-weight sources rank last).
    - **Romania default focus areas** (2026-05-10): When `report_type.startswith("romania-")` and `focus_areas is None`, `generate_report()` auto-sets 10 Romania-specific focus areas written in English with specific entities (Neptun Deep, OMV Petrom, Via Carpathia, Mihail Kogalniceanu, etc.). These drive both article relevance filtering and RAG queries.
    - **Romania graph expansion** (2026-05-10): After Romania storyline scoring, `_get_narrative_context()` performs a 1-hop graph traversal on `storyline_edges` to find storylines *connected to* Romania storylines (edge weight ≥ 0.25) that are not themselves Romania-qualified. These `global_connected` storylines capture global dynamics (NATO, ECB, EU energy) that affect Romania indirectly. Returned as `global_connected` key in narrative context dict, formatted as `<global_context_via_graph>` XML block by `_format_narrative_xml()`. System prompts instruct the LLM to use this section for the geopolitical deep-dive with explicit causal framing.
  - **`storyline_scoring.py`** — `_entity_set()` fix (2026-05-10): `key_entities` from `v_active_storylines` is a **flat list**, not a dict. Added `isinstance(entities, list)` branch before the dict branch so entity scoring returns non-empty sets and `compute_romania_relevance_score()` works correctly. Without this fix, all Romania relevance scores were 0.0 (fallback to top-3 global).

- `citation_verifier.py` - **Post-generation citation verifier** (report-faithfulness-guardrails)
  - `CitationVerifier(client=None).verify(report_text, generation_context) -> FaithfulnessReport`. T3 only (DeepSeek: a different vendor from the T1 writer, so no self-grading), `timeout=180`.
  - Call 1 extracts ≤40 claims with `kind` (event/numeric/inference) and their `[Article N]` / `[Storyline N]` markers. Then event claims with resolvable refs are judged in batches of 10 against exactly the writer's evidence (`articles_in_prompt[n].excerpt`, `storylines_in_prompt[rank]`). Refs not in the prompt go to `invalid_refs` / `invalid_storyline_refs` and are not judged.
  - Split sentences (v1.1): when the extractor splits "A and B both said X [Article 7, 8]" into one claim per actor, it can give each claim a single number, sometimes swapped. Report 604 got two false NOT_SUPPORTED this way. The prompt now says every part keeps all the sentence's markers. `_restore_split_refs()` also enforces it in code: a claim's refs are widened to the full combined marker, but only when those refs never appear as a marker of their own and exactly one combined marker in the text contains them.
  - Output: `event_citation_coverage`, `verdict_counts`/`verdict_shares` (SUPPORTED/PARTIAL/NOT_SUPPORTED/CONTRADICTED), `flagged` (≤30 non-SUPPORTED, worst first). Advisory only — never edits the report. Bump `VERIFIER_VERSION` when prompts/scoring change.
  - Prompts are ported from the 2026-10 audit (judge vs 100 human labels: 88% agreement, κ 0.83; it over-calls CONTRADICTED). Live smoke test: ~10 s and ~$0.005 per report. Malformed JSON is retried once (`_JSON_ATTEMPTS`). Claims the judge skips are asked once more; those still missing are counted in `n_unjudged`, and above 20% (`MAX_UNJUDGED_SHARE`) the caller stores `status: incomplete` and marks `verifier_incomplete` (report 722: 9 of 10 verdicts missing on a green run). Raises on T3 failure or a second bad reply → caller marks `verifier_failed`.

- `oracle_orchestrator.py` - **Oracle 2.0 agentic coordinator** (v4 — Claude Sonnet 4.6)
  - `OracleOrchestrator` class — Entry point for all Oracle 2.0 queries
  - **Architecture**: Anthropic Messages API with iterative `tool_use`/`tool_result` loop (max 4 iterations). State managed via explicit messages list (not ChatSession). History via `ctx.to_messages_history()`.
  - `_build_system_prompt()` — encodes 9 Standard Operating Procedures (PATH FACTUAL / ANALYTICAL / OVERVIEW / MARKET / REFERENCE / NARRATIVE / TICKER / SPATIAL / COMPARATIVE) with intent-based time decay K values (note: PATH ANALYTICAL routes to `sql_query`; COMPARATIVE is the RAG path with k=0.015). Sourcing rules: **REGOLA FONTI — CITA O OMETTI** (a concrete claim cites the `[N]` whose block contains it, else the detail is omitted; inference exempt but flagged; source strength preserved; analyses/recommendations attributed to their source) and **REGOLA ASSENZA** (a "the DB lacks X" claim only when no returned block is relevant). Same principle as the report pipeline's `CITE_OR_OMIT_RULE`, adapted to the `[N]` registry
  - `_process_agentic()` — builds messages list from history, calls `ClaudeClient.generate_with_tools()`, loops on `tool_use` blocks; appends `_serialize_content(response.content)` as assistant message; tool results as user message with `tool_result` blocks
  - `_serialize_content()` — converts Anthropic `TextBlock`/`ToolUseBlock` objects to plain dicts for messages history
  - `_make_fn_response(tool_use_id, content)` — returns `{"type": "tool_result", "tool_use_id": ..., "content": ...}` dict
  - `_rag_tool_result(...)` — **`rag_search` path** (change `oracle-rag-attribution-fix`, 2026-10): `tool.select_context_documents()` → registers each rendered doc in `sources` with a global `[N]` (insertion order; a `(type, id)` seen in an earlier call keeps its N) → `rag_evidence.digest_rag_result()` builds the tool_result text. Only rendered documents become citable; the `REGISTRO FONTI` block and the sidebar use the same numbers. Appends one `rag_calls` entry per call for the query log
  - `_summarize_for_history(tool_name, content)` — **non-RAG tools only**: if `len(content) > _SUMMARY_THRESHOLD` (1500 chars), calls T5 (Flash-Lite) to produce a ≤400-word free-text summary; falls back to hard truncation on LLM error. Never use it for results whose attribution matters — it drops titles/sources/numbering (root cause of the 2026-10-18 query-285 failure)
  - `_t5_client` — `LLMFactory.get("t5")` instance, initialized in `__init__` alongside `_claude_client`
  - `_extract_text_from_response(response)` — extracts text from `response.content` blocks where `block.type == "text"`
  - Forced synthesis on max-iterations: calls `ClaudeClient.generate()` directly (no tool_choice manipulation)
  - **Language policy (2026-10-28):** prompts, tool descriptions and canned messages are English. The system prompt's `## LANGUAGE` section makes the final answer follow the language of the user's question, and forces tool arguments (`rag_search.query`, `gpe_filter`, `rationale`) into English because the corpus is mostly English and FTS (`websearch_to_tsquery('multilingual')`) matches lexically. Not yet A/B-evaluated: compare `oracle_query_log.metadata->'rag_calls'` before/after 2026-10-28 once enough queries accumulate.
  - The system prompt is written in English (since 2026-10-28) and asks for a `<DOCUMENT>…</DOCUMENT>` wrapper; `_DOCUMENT_TAG_RE` (also accepts the legacy `<DOCUMENTO>`) strips it from the final answer (before memory/logging/response), since react-markdown in `OracleMessage.tsx` escapes raw HTML and would show the tags as literal text
  - **BYOK removed**: Oracle uses server-side `ANTHROPIC_API_KEY` exclusively (breaking change 2026-04-17)
  - Session management with TTL cleanup daemon thread (2h TTL, 10min cleanup interval)
  - `TTLCache` for SQL results (5min) preserved
  - Logs queries to `oracle_query_log` with `intent="agentic"`, `complexity="dynamic"`. `metadata` also holds `rag_calls` (`query`, JSON-safe `filters`, effective `time_decay_k`, `n_chunks`, `n_reports_rendered`, `digest_mode` llm|fallback|verbatim, `fallback_docs`) and `sources` (`n`, `type`, `id`, `title`, `source`) — enough to reconstruct what Sonnet read: `SELECT metadata->'rag_calls' FROM oracle_query_log WHERE id = …`
  - `get_oracle_orchestrator_singleton()` — lazy thread-safe singleton; no longer requires `GEMINI_API_KEY`

- `query_router.py` - **Legacy config constants** (refactored — no longer used in production)
  - `QueryRouter` class removed; all routing logic migrated to SOPs in orchestrator system prompt
  - Remaining: `INTENT_EXAMPLES`, `SQL_EXAMPLES` / `_SQL_EXAMPLES` (alias), keyword sets (`ANALYTICAL_KEYWORDS`, `OVERVIEW_KEYWORDS`, etc.) — kept for eval script backward-compat
  - SQL few-shot examples migrated into `SQLTool.description` for LLM access via function declaration

- `conversation_memory.py` - **Oracle 2.0 conversation context**
  - `ConversationContext` class — deque buffer (maxlen=10), entity tracking, follow-up detection
  - `to_messages_history()` — serializes to `[{"role": "user"|"assistant", "content": str}]` plain dicts compatible with Anthropic and OpenAI APIs. Assistant messages truncated to 2000 chars.
  - `to_gemini_history()` — legacy serializer to `genai.protos.Content[]` (kept for backward-compat until Oracle 1.0 fully removed)
  - In-memory only, TTL managed by OracleOrchestrator cleanup thread

- `tools/` - **Oracle 2.0 tool registry**
  - `base.py` - `BaseTool` ABC + `ToolResult` Pydantic model
    - `format_for_history()` — compresses tool output to max `HISTORY_MAX_CHARS` chars for chat history (default 8000; overridden to 50000 in RAGTool)
    - `to_anthropic_tool()` — classmethod returns `{"name": ..., "description": ..., "input_schema": cls.parameters}` dict for Anthropic `messages.create(tools=[...])`
    - `to_function_declaration()` — legacy classmethod for Gemini `genai.protos.FunctionDeclaration` (kept for Oracle 1.0 backward-compat)
    - `_json_schema_to_genai_schema()` — legacy Gemini schema converter (kept for Oracle 1.0)
    - All tools have mandatory `rationale` as first parameter (CoT forcing; empirical +20-35% SQL accuracy on Spider/BIRD)
  - `registry.py` - `ToolRegistry` with lazy instantiation
    - `get_anthropic_tools()` — returns list of Anthropic tool dicts for all registered tools (used by OracleOrchestrator)
    - `get_function_declarations()` — legacy: returns `genai.protos.FunctionDeclaration` list (Gemini format)
  - `rag_tool.py` - `RAGTool` - hybrid search with **time-weighted decay**: `score * exp(-k * days_old)` post-retrieval. Over-fetch 3x to avoid Top-K bias, K dinamico per intent (FACTUAL=0.03, MARKET=0.04, COMPARATIVE=0.015, OVERVIEW=0.005), time-shifting for historical queries (reference_date = end_date). **Source-type override** `SOURCE_TYPE_DECAY_K` is keyed by the exact `intelligence_sources.source_type` labels (`Think Tank` 0.002, `Accademia` 0.002, `Ufficiale/Gov` 0.003, `Think Tank/Media` 0.005); effective k = `min(intent_k, override)` — it only ever slows decay. A test asserts every key is a label in `scripts/seed_sources.py` (the original English keys matched nothing, so the override was dead until 2026-10). **Reranking pipeline**: RRF (multi-query) → cross-encoder (`rerank_score` = raw logit) → `rerank_prob = sigmoid(logit)` → time-decay on `rerank_prob` → authority rerank (alpha=0.15). Decay must run on a [0, 1] score: on raw logits (mostly negative for long queries) it raised old chunks. `MIN_DECAYED_SCORE` is the reports' floor only. **Context assembly**: `select_context_documents()` (→ `rag_evidence`) is the single source of what is rendered — articles first, then reports within `REPORT_BUDGET`, whole documents only, total ≤ min(`DEFAULT_CONTEXT_MAX_CHARS`, `HISTORY_MAX_CHARS`) so `format_for_history` never truncates; `_format_success` renders it with local numbering.
  - `../rag_evidence.py` - **Attributed `rag_search` evidence** (2026-10). `EvidenceDoc` (+ `to_source()` sidebar entry, `header(n)`: `[N] ARTICOLO — source (auth/5) — dd/mm/yyyy — title` / `[N] REPORT — Briefing interno #id — dd/mm/yyyy`), `select_context_documents()`, `digest_rag_result()`: ≤1500 chars → verbatim; else T5 writes ≤4 points per doc keyed by `n` with `response_schema=RAG_DIGEST_SCHEMA` (plain dict — `google-generativeai` 0.8.5 rejects Pydantic constraint keywords such as `maxItems`; `RagDigest` validates the reply). Headers are always written by code; unknown `n` dropped; a doc without points gets an `(estratto)` snippet; any T5 failure → all snippets, `mode="fallback"`.
  - `sql_tool.py` - `SQLTool` - LLM-generated SQL with 5-layer safety (sqlparse, forbidden keywords, max 3 JOINs, LIMIT enforcement, EXPLAIN cost check ≤10000, 5s timeout). `ALLOWED_TABLES` includes knowledge base expansion tables; uses `v_sanctions_public` (not raw `sanctions_registry`; only `status = 'sanctioned'` means sanctioned).
  - `aggregation_tool.py` - `AggregationTool` - pre-parametrized stats (trend_over_time, top_n, distribution, statistics)
  - `graph_tool.py` - `GraphTool` - recursive CTE graph traversal on `storyline_edges`
  - `market_tool.py` - `MarketTool` - trade_signals and macro_indicators analysis
  - `ticker_themes_tool.py` - **`TickerThemesTool`** — Finds storylines correlated to a market ticker (Milestone B)
  - `report_compare_tool.py` - **`ReportCompareTool`** — Compares two reports via `compare_reports()` service, returns Gemini-synthesized delta (Milestone C)
  - `reference_tool.py` - **`ReferenceTool`** — Hardcoded parameterized lookups for structured reference data. 8 lookup types (country figures are shown each with its own year): `country_profile`, `country_by_name`, `country_by_region`, `sanctions_search`, `sanctions_by_country`, `macro_forecast` (IMF WEO, latest vintage auto-selected), `macro_forecast_indicator` (cross-country comparison), `trade_flow`. All sanctions queries use `v_sanctions_public` (sanctions only, no personal data) and give each entry its status: sanctioned, counter-sanctions list, controlled by or linked to a sanctioned party. 10s statement timeout (vs 5s for SQLTool, needed for JOINs with country_profiles).
  - `spatial_tool.py` - **`SpatialTool`** — PostGIS spatial queries with pre-approved template whitelist. No LLM SQL generation. `SpatialQuerySpec` Pydantic model validates params (radius_km 1–2000, ALLOWED_INFRA_TYPES, ALLOWED_EVENT_TYPES). Bypasses SQLTool EXPLAIN cost check. 30s statement timeout. Returns layered results: infrastructure / conflict_events / country_boundaries.

- `schemas.py` - Pydantic schemas for structured LLM output
  - `IntelligenceReportMVP`, `IntelligenceReport`, `TradeSignal`, `ImpactScore`
  - `MacroCondensedContext`, `MacroDashboardItem`
  - **Phase 4 schemas**: `MacroAnalysisResultV2` + nested (`RiskRegimeV2`, `ActiveConvergenceItemV2`, `KeyDivergenceItemV2`, `SCSignalItemV2`, `DashboardItemV2`). `RiskRegimeV2.label` is `Literal`-constrained to 7 values — prevents LLM label drift.
  - **Oracle 2.0 schemas**: `QueryIntent` (enum, used for logging), `QueryComplexity`, `ExecutionStep`, `QueryPlan` (retained for Oracle 1.0 compat and logging)
  - **Romania vertical schemas**: `RomaniaStorylineSignal` (per-storyline relevance breakdown), `RomaniaReportResult` (full output with `report_type`, `is_short_form`, `relevance_signal_breakdown`)
  - **Citation verifier schemas**: `ExtractedClaim`, `ClaimVerdict`, `FaithfulnessReport` (stored as `reports.metadata.faithfulness`)

- `storyline_scoring.py` - Romania vertical storyline relevance scoring
  - `compute_romania_relevance_score(storyline, source_geo_regions)` — 5-component weighted score: direct (0.35) + regional (0.25) + trade_route (0.15) + source (0.15) + thematic (0.10). Weights and sets loaded from `config/romania_geo_scope.yaml` (lru_cache).
  - `filter_storylines_for_report(storylines, report_type, source_geo_regions)` — scores, sorts, applies threshold from YAML config, returns top-N with `romania_score` key added. Falls back to top-3 global with `_fallback=True` when no storyline meets threshold.
  - `_jaccard(set_a, set_b)` — Jaccard similarity used by regional and trade_route signals
  - Signals: `_direct_signal` (Romania in GPE entities), `_regional_signal` (neighbor Jaccard), `_trade_route_signal` (Caspian/SGC/Middle Corridor Jaccard), `_source_signal` (fraction of geo_region=romania/cee sources), `_thematic_signal` (keyword match in title/summary)

## Dependencies

- **Internal**: `src/storage/database`, `src/nlp/processing`, `src/utils/logger`, `src/finance/`
- **External**:
  - `google-generativeai` — T1 (Gemini 3.1 Pro), T4a/T5 (Flash-Lite), narrative_processor exception (2.5 Flash)
  - `anthropic>=0.40,<2` — T2 (Claude Sonnet 4.6) — Oracle agentic loop. `ClaudeClient` sends `temperature`/`top_p` via `extra_body` (`_sampling_body()`), because SDK 1.x removed them from `messages.create()`
  - `openai>=1.35` — T3 (DeepSeek V3.2, base_url=api.deepseek.com), T4b (Mistral Codestral 2, base_url=api.mistral.ai)
  - `pydantic` — Structured output validation
  - `sentence-transformers` — Embeddings and Cross-Encoder reranking
  - `numpy` — Vector operations
  - `sqlparse` — Safe SQL parsing for SQLTool (token-level keyword detection)
  - `cachetools` — TTLCache for SQL/embedding caching

## Data Flow

- **Input**:
  - Recent articles from database (last 24h-7d)
  - RAG context from semantic search on chunks
  - **Narrative storyline context** from `v_active_storylines` and `v_storyline_graph`
  - Historical reports for Oracle context

- **Output**:
  - `reports/intelligence_report_{timestamp}.json` - Structured report
  - `reports/intelligence_report_{timestamp}.md` - Markdown report (now includes Storyline Tracker section)
  - `reports/WEEKLY_REPORT_{date}.md` - Weekly meta-analysis
  - Trade signals with intelligence scores
