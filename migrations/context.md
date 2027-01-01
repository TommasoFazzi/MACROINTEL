# Migrations Context

## Purpose
SQL migration scripts that evolve the PostgreSQL database schema over time. Each migration is numbered sequentially. Migrations add new capabilities without losing existing data. The base schema is in `src/storage/database.py`; migrations add incremental enhancements.

## Architecture Role
Schema evolution layer that extends the core database as new features are added. **Migrations are applied manually** via `psql` or `load_to_database.py --init-only`. They must be run in order before using new functionality.

## Migration Reference

### Phase 2: Deduplication
- `001_add_content_hash.sql` — Adds `content_hash` (MD5) column to `articles` for content-based deduplication
- `001_add_content_hash_rollback.sql` — Removes the column

### Phase 3: Reporting
- `002_add_report_type.sql` — Adds `report_type` column (`daily`/`weekly`) to `reports` table
- `002_add_report_type_rollback.sql` — Removes the column

### Intelligence Map
- `003_add_entity_coordinates.sql` — Adds `latitude`, `longitude`, `geo_status` to `entities` table for geocoding
- `003_add_entity_coordinates_rollback.sql` — Removes coordinate columns

### Market Intelligence
- `004_add_market_intelligence_schema.sql` — Creates `ticker_mappings` and `market_data` tables; adds `ai_analysis` JSONB to `articles`
- `005_add_trade_signals.sql` — Adds trade signal storage and scoring tables

### RAG Enhancements
- `006_add_report_embeddings.sql` — Adds `content_embedding` vector column to `reports` for semantic search over historical reports
- `007_add_full_text_search.sql` — Adds `content_tsv` tsvector column and GIN index on `articles` for full-text keyword search (`ts_query`)

### Narrative Engine — Core Schema
- `008_add_storylines.sql` — Creates `storylines`, `article_storylines` tables; creates views `v_active_storylines`, `v_articles_with_storylines`
  - Dual embedding approach: `original_embedding` (snapshot) + `current_embedding` (drift tracking)
  - `momentum_score` float for activity decay
  - Initial `narrative_status` values: `emerging`, `active`
- `008_add_storylines_rollback.sql` — Drops storyline tables and views

### OpenBB / Financial
- `009_add_openbb_schema.sql` — Schema for OpenBB financial data: macro indicators, fundamentals caching tables
- `010_financial_intel_v2.sql` — Enhanced financial intelligence tables: `ticker_fundamentals`, `macro_indicators` improvements

### Audit & Oracle
- `011_add_audit_trail.sql` — Adds `audit_log` table for tracking article/report mutations
- `013_add_oracle_query_log.sql` (also `013_oracle_query_log.sql`) — Creates `oracle_query_log` table for logging Oracle 2.0 queries with intent, tools used, latency, session_id. `DatabaseManager.log_oracle_query()` silently no-ops if table doesn't exist.
- `014_oracle_users_stub.sql` — Oracle user management stub table (future multi-user support)

### Narrative Engine — Graph
- `012_narrative_graph.sql` — Creates `storyline_edges` table: `source_story_id`, `target_story_id`, `weight` (float), `relation_type` (default `"relates_to"`), timestamps
- `015_tfidf_graph_community.sql` — Three changes:
  1. Creates `entity_idf` materialized view (TF-IDF inverse document frequency for entities; used by NarrativeProcessor graph builder for weighted Jaccard)
  2. Adds `community_id` column to `storylines` (populated by `scripts/compute_communities.py` Louvain algorithm)
  3. Adds `last_graph_update` timestamp to `storylines`
- `016_graph_cleanup.sql` — Removes bidirectional edge duplicates (keeps higher-weight direction); archives stale edges (storylines archived >30 days); also runs `REFRESH MATERIALIZED VIEW entity_idf`
- `017_views_include_stabilized.sql` — Updates `v_active_storylines` and `v_storyline_graph` to include `narrative_status = 'stabilized'` (previously only `emerging` and `active`). **Required for stories API and narrative context to include stabilized storylines.**

### Narrative Engine — Orphan Buffer & Intelligence Scores
- `018_orphan_buffer_pool.sql` — Creates `orphan_events` table for retry mechanism: events that couldn't be matched or clustered are stored here and retried on the next pipeline run (`NarrativeProcessor._retry_orphan_pool()`). Includes `expires_at` for 14-day TTL.
- `019_entity_storyline_bridge.sql` — Two changes:
  1. Creates `mv_entity_storyline_bridge` materialized view: pre-aggregates per-entity storyline count, max momentum, bridge score
  2. Adds `intelligence_score` float column to `entities` table (populated by `DatabaseManager.compute_intelligence_scores()` via the materialized view)

### Public Access & Community
- `020_waitlist.sql` — Creates `waitlist` table for early access registrations (email, created_at, status)
- `021_reports_public.sql` — Adds `is_public` boolean column to `reports` for public-facing access control; adds `published_at` timestamp
- `022_community_name.sql` — Adds `community_name` text column to `storylines`; used for Louvain community labeling in API responses

### Geo & Sources
- `023_geo_gazetteer.sql` — Creates `geo_gazetteer` reference table for geographic name lookup (country codes, canonical coordinates)
- `024_intelligence_sources.sql` — Creates `intelligence_sources` table (anagrafica fonti): `name`, `domain`, `source_type`, `authority_score` (1–5), `llm_context`, `feed_names[]`, `has_rss`. Adds `source_id` FK and `domain` denormalized text column to `articles`.
- `025_chunks_source_id.sql` — Adds `source_id` FK column to `chunks` table (mirrors `articles.source_id` for source-aware RAG retrieval)

### Knowledge Base Expansion (PostGIS & Reference Data)
- `026_postgis.sql` — Enables PostGIS extension (`CREATE EXTENSION IF NOT EXISTS postgis`). Prerequisite for all spatial tables.
  - `026_postgis_rollback.sql` — Drops PostGIS extension (CASCADE: drops all spatial tables)
- `027_country_profiles.sql` — Creates `country_profiles` reference table (ISO3 PK, macro data, governance score). Populated by `scripts/load_world_bank.py`.
- `028_country_boundaries.sql` — Creates `country_boundaries` table with `GEOMETRY(MultiPolygon, 4326)` + GIST index. Populated by `scripts/load_natural_earth.sh` (50m resolution via ephemeral GDAL container).
- `029_conflict_events.sql` — Creates `conflict_events` table with `GEOMETRY(Point, 4326)` + GIST/temporal indexes. Populated by `scripts/load_ucdp.py` (UCDP GED API: stable 26.1 = 1989–2025, candidate versions after it). `source` distinguishes `UCDP_GED` (verified) from `UCDP_GED_CANDIDATE` (provisional, fatality counts subject to revision).
- `030_sanctions_registry.sql` — Creates `sanctions_registry` table with GIN indexes on `countries[]` and `datasets[]`. Replaced every month by `scripts/load_opensanctions.py`, sanctions only.
- `031_strategic_infra.sql` — Creates `strategic_infrastructure` table with `Point` + `LineString` geometries, GIST indexes, and `infra_type` CHECK constraint (11 types). Populated by TeleGeography data.
- `032_macro_forecasts.sql` — Creates `macro_forecasts` table for IMF WEO forward-looking projections, one set of rows per edition (`vintage`, see 054). Populated by `scripts/load_imf_weo.py`.
- `033_trade_flow_indicators.sql` — Creates `trade_flow_indicators` table for bilateral trade data with commodity classification.
- `034_sanctions_view.sql` (view redefined by 055) — Creates `v_sanctions_public` view over `sanctions_registry`. Strips PII fields from `properties` JSONB (`birthDate`, `birthPlace`, `address`, `idNumber`, `taxNumber`, `passportNumber`, `nationalId`, `registrationNumber`, `phone`, `email`) using JSONB `-` operator. Rationale: pseudo Row-Level Security without PostgreSQL roles — all Oracle 2.0 tools (`SQLTool`, `ReferenceTool`) must query this view instead of the base table. Base table remains writable by data loaders.

### Ontological Layer (no migration required)

The **OntologyManager** (`src/knowledge/ontology_manager.py`) loads `config/asset_theory_library.yaml` at application boot — singleton pattern, pure application-layer. Provides JIT theoretical context for the top anomalous macro indicators during report generation via `_generate_macro_analysis()`. No DB schema changes; reads existing `macro_indicators` table. Active indicators: 30 (removed TED_SPREAD, EPU_GLOBAL, USD_RUB in Phase 1; ALUMINUM→ALI=F daily, WHEAT→ZW=F daily, USD_GBP/USD_CNY→yfinance daily).

### Strategic Intelligence Layer — Phase 1 (2026-04-10)

- `035_macro_intelligence_layer.sql` — Creates two tables:
  1. `macro_indicator_metadata` — per-indicator data quality tracking: real data date (`last_updated`), `is_stale`, `staleness_days`, `expected_frequency`, `reliability`. Populated by `_upsert_indicator_metadata()` after every fetch. Fixes the NICKEL/monthly mislabeling bug (monthly FRED data was saved with fetch date, not real data date). Indexed: `(is_stale, expected_frequency)`, `(reliability)`.
  2. `macro_regime_history` — 60-day rolling macro regime history. Populated by `MacroRegimePersistence` singleton in Phase 4. Columns: `risk_regime`, `regime_confidence`, `active_convergence_ids[]`, `active_sc_sectors[]`, `macro_narrative`, `analysis_json` (full JSONB), `data_quality_snapshot`, `data_freshness_gap_days`. GIN indexes on arrays for Oracle 2.0 queries.

### Strategic Intelligence Layer — Phase 3 fix (2026-04-16)

- `036_add_previous_value_macro_indicators.sql` — Adds `previous_value NUMERIC(20,6)` column to `macro_indicators` + one-time backfill via correlated UPDATE. The Phase 3 screening function (`_get_macro_indicators_for_screening`) and `market_tool.py` both SELECT this column; it was never added to the schema, causing the entire v2 analysis path to bypass on every pipeline run since the merge. `_save_macro_indicator()` in `openbb_service.py` now populates this column at insert time via inline scalar subquery. Rollback: `ALTER TABLE macro_indicators DROP COLUMN IF EXISTS previous_value`.

### Romania Vertical PoC (2026-05-07)

- `037_romania_vertical.sql` — Geo-focus tagging + per-source cadence metadata for Romania vertical:
  1. Adds `geo_focus TEXT[] DEFAULT '{}'` to `articles` with GIN index (`idx_articles_geo_focus`). Backfills from `entities->'by_type'->'GPE'`.
  2. Adds `geo_region TEXT DEFAULT 'global'` to `intelligence_sources`. Values: `romania`, `cee`, `eu`, `italy`, `global`.
  3. Adds `cadence_use TEXT[]`, `cadence_weight JSONB`, `retrieval_profile TEXT`, `languages TEXT[]` to `intelligence_sources`. Populated by `scripts/seed_sources.py` from `config/sources_romania.yaml`.
  4. Adds `country_code VARCHAR(10) DEFAULT 'US'` to `macro_indicators` with index. Enables `/api/v1/romania/macro` to filter `country_code='RO'`.
  - `database.py:save_article()` now populates `geo_focus` at insert time from NLP entity data.
  - Rollback: DROP the four `intelligence_sources` columns + `articles.geo_focus` + `macro_indicators.country_code`.

### Historical Context Columns (2026-05-14)

- `038_macro_historical_context.sql` — Adds 6 pre-computed statistical columns to `macro_indicators`:
  - `ma_7d`, `ma_30d` — simple moving averages (last 7 / 30 observations per indicator+country_code)
  - `std_30d` — population std deviation over last 30 observations (`STDDEV_POP`; 0 if N=1, not NULL)
  - `pct_change_7d`, `pct_change_30d` — % change vs 7th / 30th prior observation (`LIMIT 1 OFFSET 6/29`)
  - `percentile_rank_30d` — percentile rank of current value within last 30 observations (0–100)
  - All columns NULLABLE — NULL = insufficient history (graceful degradation)
  - Populated by `_save_macro_indicator()` in `openbb_service.py` via SQL subqueries at upsert time (same transaction, Step 2)
  - Backfilled for existing rows by `scripts/backfill_macro_history.py --compute`
  - FRED daily raw history seeded by `scripts/backfill_macro_history.py --seed-fred`
  - **Deployment order**: apply migration 038 BEFORE deploying Task 3 code; if column missing, the UPDATE in Step 2 rolls back the entire transaction (including the INSERT)
  - Rollback: `ALTER TABLE macro_indicators DROP COLUMN IF EXISTS ma_7d, ma_30d, std_30d, pct_change_7d, pct_change_30d, percentile_rank_30d`

- `039_macro_pct_change_12m.sql` — Adds frequency-appropriate YoY change column to `macro_indicators`:
  - `pct_change_12m` — % change vs 12th prior observation (`LIMIT 1 OFFSET 11`), NULLABLE
  - Semantic meaning by frequency: **monthly → true YoY** (12 months), **weekly → ~quarterly** (12 weeks), daily → 12 days (computed but not displayed)
  - Displayed in `get_macro_context_text()` as `Δ12m(YoY)` for monthly, `Δ12w` for weekly; hidden for daily
  - Replaces `Δ30d/w/m` for non-daily indicators (YoY is the standard economic metric; 30 observations = 2.5 years for monthly is non-standard)
  - Backfill: `docker compose -p app exec backend python scripts/backfill_macro_history.py --compute`

### Narrative Clustering Upgrade (2026-06-15 / Phase 1B)

- `043_narrative_run_metrics.sql` — Observability tables + shadow community + NIS score for the clustering upgrade (`openspec/changes/upgrade-narrative-clustering-algorithms/`):
  1. `narrative_run_metrics` — one row per pipeline step run (`narrative_processing`, `community_detection`, `consolidation`, `orphan_consolidation`). Tracks population counts, quality metrics (`silhouette`, `community_coherence_med`, `cpm_quality`, `modularity`, `tcs`, `epr`), adaptive parameters (`hdbscan_mcs_smoothed`, `gamma_sweep_range`, `backbone_weight_p50/p75`), stage stats JSONB (`decay_stats`, `match_stats`, `consolidation_stats`, `shadow_diff_report`, `drift_signals`), and `runtime_seconds`. `run_id UUID UNIQUE` enables joins with `storyline_community_history`. Includes `tcs_overlap_size` + `tcs_unreliable` flag for intersection-based TCS (Phase 1C task 1.11).
  2. `storyline_community_history` — partition snapshot per run for TCS/EPR intersection (PK `(run_id, storyline_id)`). Source-of-truth for Hungarian cross-run matching (Phase 4A).
  3. `storylines.community_id_shadow INTEGER` — Leiden+CPM shadow partition destination (Phase 1E task 1.20).
  4. `storylines.nis_score FLOAT` — Narrative Identity Stability per storyline, `cos(original_embedding, current_embedding)` (Phase 1C task 1.12).
  - **Type correction vs design.md**: § Decision 6 declared `storyline_id UUID`; corrected to `INTEGER` to match `storylines.id` (SERIAL, migration 008). Same correction will apply to migration 045 (`community_lineage.anchor_storylines INTEGER[]`).
  - **Note on numbering gap**: migrations 040/041/042 reserved for later phases (`entity_canonical_map`, `storyline_edges_decay_view`, `community_color_persistence`). Runner uses sorted glob + `schema_migrations` tracking → gaps are safe.
  - Rollback: see commented section at bottom of the migration file.

### Narrative Clustering Upgrade (2026-06-17 / Phase 1E)

- `046_shadow_partitions.sql` — 4-way shadow comparison framework persistence (design.md § Decision 22):
  1. `narrative_run_metrics.shadow_partitions JSONB` — array of partition score dicts (`louvain_full`, `louvain_backbone`, `leiden_full`, `leiden_backbone`) per `community_detection` run. Pure observation metrics — only `louvain_full` is applied to `storylines.community_id`. Each dict: `{name, n_edges, n_communities, n_singletons, max_community_size, avg_community_size, modularity, silhouette, coherence_med, runtime_ms, gamma_used, gamma_sweep_range}`. Replaces the legacy `shadow_diff_report` (043) single-shadow approach.
  2. GIN index `idx_narrative_run_metrics_shadow_partitions` for dashboard JSONB queries.
  3. View `v_shadow_partitions_unnested` — flattens the JSONB array to one row per `(run, partition)` via `CROSS JOIN LATERAL jsonb_to_recordset`, for the Phase 1E Streamlit dashboard (task 1.22a).
  - Additive only (`ADD COLUMN IF NOT EXISTS` / `CREATE OR REPLACE VIEW`); validated end-to-end in a ROLLBACK transaction on `pgvector:pg17`.
  - Rollback: see commented section at bottom of the migration file.

### Narrative Clustering Embedding-Based (2026-07-07)

- `045_narrative_themes.sql` — Persistent centroid registry for k-means-on-embedding theme clustering (`openspec/changes/narrative-clustering-embedding-based/`, design.md § Decision 3):
  1. `narrative_themes` — one row per k-means centroid, with `persistent_id SERIAL PRIMARY KEY` surviving active-window rotation and periodic re-fits (unlike `storylines.community_id`, which is window-scoped). Columns: `centroid vector(384)`, `lifecycle_status` (`emerging`/`active`/`dormant`/`retired`), `label` (LLM name, propagated to `storylines.community_name`), `first_seen`/`last_seen`, `last_refit_run_id` (logical FK to `narrative_run_metrics.run_id`, same non-physical-FK pattern as 043), `n_members_last_refit`, `source_persistent_ids INTEGER[]` (merge lineage), `split_from_persistent_id` (split lineage, self-FK).
  2. Index on `lifecycle_status` for the daily nearest-centroid path's "active centroids" query.
  3. `storylines.community_id_kmeans_shadow INTEGER` — **temporary** shadow-period sink (design.md § Open Question 1, resolved): k-means writes here before promotion; `community_id_shadow` (043) stays HDBSCAN's column throughout — no role inversion. Dropped in a future migration once promoted.
  - **Migration 046 explicitly NOT touched**: the predecessor design (`redesign-narrative-clustering-signal`) had assumed `shadow_partitions` was never created, but it already exists and is complete (verified by reading the file) — this change only adds 045.
  - Rollback: see commented section at bottom of the migration file.

### Emerging Lifecycle Leak (2026-09-03)

- `047_archive_stuck_emerging.sql` — One-off cleanup of storylines stuck in the `emerging` dead-end (`openspec/changes/fix-emerging-storyline-lifecycle-leak/`):
  1. `storylines_047_backfill_snapshot` — snapshot table created **inside** the migration so cleanup and rollback are self-contained rather than depending on hand-run commands. Drop it manually once the change is confirmed.
  2. `UPDATE storylines SET narrative_status='archived'` filtered on `narrative_status='emerging'` **and `last_update` older than 30 days ONLY**. Expected ~1828 rows in prod (measured 2026-08-23).
  3. `REFRESH MATERIALIZED VIEW CONCURRENTLY entity_idf` — the view filters on `narrative_status` in both its `FROM` and its corpus-size subquery, so archiving leaves it stale with inflated `doc_freq`/N, and its weights drive the TF-IDF weighted Jaccard of every subsequent edge. Same reason migration 016 step 4 did it. Runs outside the transaction (`CONCURRENTLY` requires it; `idx_entity_idf_unique` already exists).
  - **NO `article_count` predicate — this is the whole point.** `016_graph_cleanup.sql` step 1 attempted the same cleanup but copied `rule_4`'s `article_count < 3` verbatim, so it selected only rows `rule_4` already archived and never touched a stuck one. The bug survived the cleanup meant to fix it.
  - **Pairs with `rule_5`** in `NarrativeProcessor._apply_decay()`. Both are required: the migration clears the backlog, `rule_5` stops it rebuilding (~370 rows/month at the observed rate). The migration's 30-day threshold is written in the SQL and deliberately **independent** of `decay.emerging_ttl_days` — a migration is a historical fact and must produce the same effect if re-run under a different config.
  - ⚠️ **`scripts/rebuild_graph_edges.py` makes this irreversible.** Its step 0 hard-deletes `storyline_edges` whose endpoints are archived and stale by >30 days — a predicate every archived row satisfies *at the moment of archival*. Running it deletes ~40k edges that the rollback cannot restore (the rebuild pass only regenerates edges for emerging/active/stabilized rows). Do not run it until the change is confirmed good.
  - Deploy order: apply → restart backend (the graph endpoint holds a 1h in-memory cache; without a restart the effect is invisible) → verify → then re-run `compute_communities.py`.
  - Rollback: `047_archive_stuck_emerging_rollback.sql` (restores from the snapshot; the `sync_narrative_status` trigger is symmetric and restores the legacy `status` column on its own).

### Report Faithfulness Guardrails (2026-10-09)

- `048_report_generation_context.sql` — `report_generation_context` table (`openspec/changes/report-faithfulness-guardrails/`). One row per daily report (`report_id` PK/FK → `reports.id`, `ON DELETE CASCADE`) holding exactly what the writer LLM saw: `writer_path` (v1/v2), `writer_model`, `system_prompt`, `user_prompt`, `articles_in_prompt` / `storylines_in_prompt` (JSONB, ordered; `n` = `[Article N]`, `rank` = `[Storyline N]`), `macro_context_text`, `macro_snapshot` (JSONB, macro rows read at generation time — the evening fetch later overwrites the same-date `macro_indicators` rows with closes).
  - Written by `DatabaseManager.save_report()` in the report's transaction under a savepoint: if the table is missing, the report still saves and an error is logged. Separate table (not `reports.metadata`) because prompts are 30–150 KB/day and the reports API reads `metadata`; ~50 MB/year.
  - Not in `SQLTool.ALLOWED_TABLES` / `ReferenceTool` — prompts are internal.
  - Applied in prod automatically by the deploy (backend entrypoint, 2026-10-10). Idempotent (`CREATE TABLE IF NOT EXISTS`), additive.
  - Rollback: `048_report_generation_context_rollback.sql` (drops the table — lossy, captured prompts cannot be regenerated).

### Shadow Storylines (2026-12-26)

- `050_storyline_shadow.sql` — `article_affair_cards` (LLM card per article + its `vector(384)`), `storyline_shadow`, `storyline_shadow_articles` (one storyline per article), `storyline_shadow_waiting`. Written only by `scripts/storyline_shadow.py`; nothing reads them yet, not exposed to Oracle. Idempotent, additive.
  - Rollback: `050_storyline_shadow_rollback.sql` (lossy: cards cost about $0.13 per 1,000 articles to make again).

### Register of Dated Facts (2026-12-30)

- `051_fact_register.sql` — `facts` (text, `event_date` with precision or NULL, `first_reported`, `claimed_by`, `corrects`, `vector(384)`), `fact_articles` (sources; `other_affair`), `fact_read_articles`. Written only by `scripts/fact_register.py`; nothing reads them yet, not exposed to Oracle. Idempotent, additive.
  - Rollback: `051_fact_register_rollback.sql` (lossy: about $0.10 per 1,000 articles to extract again).
- `052_macro_final_values.sql` — `macro_indicators.read_at` (when the value was read; NULL = older rows, unknown), `macro_indicators.roll_ratio` (first session of a new futures contract: previous close of the new contract / of the old one) and the function `macro_roll_factor(key, country, from, to)` used by the derived columns. Without ratios the derived columns are identical to before (checked on 7,284 rows).
  - Rollback: `052_macro_final_values_rollback.sql`, only after deploying the previous code.
- `053_country_figure_years.sql` — `country_profiles.figure_years` (JSONB, the year of each figure); empties `data_year`, which was 2023 on every row whatever the real year. Widens four percentage columns (one value above 999.999 cancelled the whole load). Run `scripts/load_world_bank.py` after it.
  - Rollback: `053_country_figure_years_rollback.sql`, only after deploying the previous code.
- `054_imf_edition_labels.sql` — `macro_forecasts.vintage` becomes the IMF edition (`2025-10`, `2026-04`) instead of the download month. Needed because readers take `MAX(vintage)` and `auto_…` sorts after `2026-10`.
  - Rollback: `054_imf_edition_labels_rollback.sql`, together with the previous code.
- `055_sanctions_status.sql` — `v_sanctions_public` keeps only entries with a sanction topic and adds `status`: `sanctioned`, `counter` (only on lists of countries such as Russia or China), `controlled`, `linked`. Before it, about 96% of the rows were politicians, relatives and company registers, and Oracle called them sanctioned. View only, the table is not touched.
  - Rollback: `055_sanctions_status_rollback.sql`, together with the previous code.

### Ingestion Freshness (2026-10-26)

- `049_ingestion_seen_links.sql` — `ingestion_seen_links(link TEXT PK, source TEXT, first_seen_at TIMESTAMPTZ DEFAULT NOW())` + index on `first_seen_at` (`openspec/changes/ingestion-freshness-fix/`). Links ingestion has selected and extracted. Together with `articles.link` it defines "already attempted" for `select_new_items` in `src/ingestion/pipeline.py`, which replaced the 24h publication-date filter. Needed because links dropped after extraction (relevance filter, content-hash duplicate, failed extraction, old scraped page) never reach `articles`.
  - Written after extraction (never before: the crash retry must reselect the same items); rows older than 30 days pruned each run; `INGESTION_RETRY_RUN` deletes today's rows.
  - Not exposed to Oracle. Idempotent, additive.
  - Rollback: `049_ingestion_seen_links_rollback.sql` (drops the table; lossless for articles — ingestion then falls back to the 24h filter until the code is reverted).

## Applied in Production

> **How migrations reach prod:** `deploy/entrypoint.sh` runs `scripts/run_migrations.py` on every backend container start, so each deploy applies any new file automatically and records it in `schema_migrations`. A failing migration blocks the backend from starting (`set -euo pipefail`). `migrate.yml` runs the same script inside the running container. It is useful only *after* a deploy has finished: before that, the old image does not contain the new files. The source of truth is `SELECT * FROM schema_migrations`, not the list below.

> ⚠️ **This list is stale (baseline 2026-03-24, partial updates after) — re-verify against the prod DB before relying on it.** Several "Not yet applied" entries below are almost certainly outdated: the features depending on them have been live in production for months — 034 (`v_sanctions_public` is used by Oracle tools in prod), 036–039 (Romania vertical + macro historical columns power the daily RO briefing), 043/046 (the daily pipeline's shadow-clustering steps write `narrative_run_metrics.shadow_partitions`). Verify with a read-only query, e.g.:
> `docker compose -p app exec postgres psql -U intelligence_user -d intelligence_ita -c "\dt narrative_themes" -c "\dv v_sanctions_public"`

Migrations applied to the Hetzner production database (as of 2026-03-24):
- 001 through 019: Applied
- 020 through 025: Applied (confirmed via memory: 018, 019, 024)
- 026 through 033: **Applied** (2026-03-31) — PostGIS 3.6 confirmed; all reference data loaded
- 034: **Not yet applied** — apply with: `docker compose -p app exec postgres psql -U intelligence_user -d intelligence_ita < migrations/034_sanctions_view.sql`
- 035: **Applied** (2026-04-14)
- 036: **Not yet applied** — apply after deploy: `docker compose -p app exec -T postgres psql -U intelligence_user -d intelligence_ita < migrations/036_add_previous_value_macro_indicators.sql`
- 037: **Not yet applied** — apply after deploy: `docker compose -p app exec -T postgres psql -U intelligence_user -d intelligence_ita < migrations/037_romania_vertical.sql`
- 038: **Applied** (2026-05-14) — historical context columns. Backfill run: 378 rows seeded, 2413 rows updated.
- 039: **Not yet applied** — apply after deploy: `docker compose -p app exec -T postgres psql -U intelligence_user -d intelligence_ita < migrations/039_macro_pct_change_12m.sql`. Then re-run backfill: `docker compose -p app exec backend python scripts/backfill_macro_history.py --compute`
- 043: **Not yet applied** — clustering upgrade Phase 1B observability tables (additive only, no data migration). Apply via `migrate.yml` workflow or: `docker compose -p app exec -T postgres psql -U intelligence_user -d intelligence_ita < migrations/043_narrative_run_metrics.sql`. Producers (compute_communities.py, narrative_processor.py) start populating these in Phase 1C (tasks 1.8-1.13).
- 046: **Not yet applied** — clustering upgrade Phase 1E shadow_partitions JSONB + view (additive only, requires 043 applied first). Apply via `migrate.yml` workflow or: `docker compose -p app exec -T postgres psql -U intelligence_user -d intelligence_ita < migrations/046_shadow_partitions.sql`. Producer (compute_communities.py `compute_shadow_partitions`) populates it once both 043 and 046 are applied; until then `_persist_run_metrics` degrades gracefully (persists base metrics without the column).
- 045: **Applied to local dev DB only** (2026-07-07, via `scripts/run_migrations.py` against a fresh Docker Postgres on `127.0.0.1:5433` — see `docker-compose.override.yml`, local-only port remap since Homebrew Postgres@14 already holds 5432). **Not yet applied to prod.** Apply to prod via `migrate.yml` workflow or: `docker compose -p app exec -T postgres psql -U intelligence_user -d intelligence_ita < migrations/045_narrative_themes.sql`.

## Execution Order

```
001 → 002 → 003 → 004 → 005 → 006 → 007 → 008 → 009 → 010
  → 011 → 012 → 013 → 014 → 015 → 016 → 017 → 018 → 019
  → 020 → 021 → 022 → 023 → 024 → 025
  → 026 (PostGIS — MUST rebuild container first)
  → 027 (no spatial dependency)
  → 028 → 029 → 031 (require PostGIS)
  → 030 (no spatial dependency)
  → 032 → 033 (no spatial dependency)
  → 034 (view only — no spatial dependency, requires 030 applied first)
  → 035 (Strategic Intelligence Layer — no external dependencies)
  → 036 (Strategic Intelligence Layer Phase 3 fix — no external dependencies)
  → 037 (Romania Vertical PoC — no external dependencies)
  → 038 (Historical Context Columns — requires 037 applied first for country_code column)
  → 039 (pct_change_12m YoY column — no external dependencies, requires 038)
  → 043 (clustering upgrade observability — additive, no external dependencies; 040/041/042 reserved for later phases)
  → 046 (clustering upgrade Phase 1E shadow_partitions — additive, requires 043 first; 044 reserved)
  → 045 (narrative_themes centroid registry + community_id_kmeans_shadow — additive, numbered before 046 but written later; no dependency on 046)
  → 047 (one-off archive of stuck emerging storylines)
  → 048 (report_generation_context — additive, depends only on reports)
  → 049 (ingestion_seen_links — additive, no dependencies)
  → 050 (affair cards + shadow storylines — additive, depends only on articles)
  → 051 (register of dated facts — additive, depends only on articles)
  → 052 (final macro values and contract changes — additive, depends on macro_indicators)
  → 053 (year of each country figure — additive, depends on country_profiles)
  → 054 (IMF edition labels — renames two labels, depends on macro_forecasts)
  → 055 (sanctions view with status — view only, depends on 034)
```

Run a single migration:
```bash
psql -d intelligence_ita -f migrations/XXX_migration_name.sql
```

Rollback (only where rollback script exists):
```bash
psql -d intelligence_ita -f migrations/XXX_migration_name_rollback.sql
```

## Dependencies

- **Internal**: `src/storage/database.py` (base schema)
- **External**: PostgreSQL 14+ (tested on 17 in production with pgvector:pg17), pgvector extension, PostGIS 3 (required for migrations 026+)

