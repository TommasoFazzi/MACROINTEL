# Integrations Context

## Purpose
External service wrappers for market data and financial APIs. Provides unified interfaces for Yahoo Finance (price data) and OpenBB (fundamentals, macro indicators) with caching and database persistence.

## Architecture Role
Data acquisition layer for financial intelligence. Used by `src/finance/` for trade signal scoring and by `src/llm/report_generator.py` for macro context injection. All data persisted to PostgreSQL via `src/storage/`.

## Key Files

- `market_data.py` - Yahoo Finance integration
  - `MarketDataService` class - Price and technical data
  - `fetch_ticker_data(ticker, period)` - OHLCV with derived metrics
    - 7-day volatility (std dev of daily returns)
    - Relative volume (volume / 30-day average)
  - `fetch_batch(tickers)` - Batch fetching with rate limiting
  - `fetch_with_sma200(ticker)` - Price with 200-day SMA for technical analysis
  - 1-hour in-memory cache to avoid rate limits
  - Database persistence to `market_data` table
  - Uses yfinance 0.2.66+ with curl_cffi for anti-bot protection

- `openbb_service.py` - OpenBB v4+ integration
  - `OpenBBMarketService` class - Macro and fundamentals
  - **Macro Indicators** — 34 global + 8 Romania indicators (stored daily):
    - FRED daily: US_10Y_YIELD, US_2Y_YIELD, YIELD_CURVE_10Y_2Y, YIELD_CURVE_10Y_3M (T10Y3M — Fed NY recession indicator), REAL_RATE_10Y, BREAKEVEN_10Y, INFLATION_EXPECTATION_5Y, US_HY_SPREAD
    - FRED weekly: FIN_STRESS_INDEX
    - FRED monthly (structural context): NICKEL, US_CPI, US_UNEMPLOYMENT, US_INDUSTRIAL_PROD, CASS_FREIGHT_INDEX
    - yfinance daily futures: BRENT_OIL, WTI_OIL, GOLD, COPPER, SILVER, NATURAL_GAS, TTF_GAS (TTF=F — European gas benchmark, EUR/MWh), URANIUM, ALUMINUM (ALI=F), WHEAT (ZW=F)
    - yfinance equity/indices: SP500, NASDAQ, VIX
    - **ECB FX (`fetch_category: 'ecb'`, macro-fetch-settlement-fx-fix)**: EUR_USD, USD_JPY, USD_GBP (USD per GBP), USD_CNY (CNY per USD) from the ECB reference rates (14:15 CET, dated by the ECB, no value on TARGET holidays). Module-level `fetch_ecb_fx(start, end)` + `ecb_cross_rates()` (shared with `scripts/redate_macro_history.py`); saved by `_save_ecb_fx(target_date)`, which re-saves the last 5 ECB dates so missed runs within a trading week are filled. Timeouts are retried 3 times. Before this, Yahoo `=X` bars were used, and the bar dated D held the price of the evening of D−1.
    - yfinance FX: DOLLAR_INDEX (DX-Y.NYB); USD_CNH (`fetch_mode: 'quote'` — Yahoo serves no history for USDCNH=X, so it is the OpenBB live quote at fetch time stored under the target date: a quote, not a close; excluded from the settlement refresh)
    - yfinance crypto: BITCOIN
    - **Removed**: TED_SPREAD (LIBOR→SOFR degraded), EPU_GLOBAL (4-6w lag), USD_RUB (bimodal post-sanctions)
    - **Fixed (Phase 1)**: ALUMINUM and WHEAT switched from FRED monthly to daily CME futures; USD_GBP and USD_CNY switched from FRED to yfinance daily
    - **Added (B2)**: TTF_GAS (European energy benchmark, separato da Henry Hub NG=F) and YIELD_CURVE_10Y_3M (Fed NY recession probability indicator). CFETS_RMB deferred to B3 — no public API found.
    - **Romania vertical (country_code='RO'; not fetched while disabled in `config/verticals.yaml`)**: EUR_RON (yfinance daily), BNR_RATE (**Trading Economics policy_rate 6.50%**; fallback OECD IRSTCI), ROBOR_3M (**cursbnr.ro HTML scrape, daily**), RO_CPI_YOY (**Trading Economics cpi_yoy, lag ~1-2d**; fallback FRED HICP), RO_CDS_5Y (WGB via scrapling StealthyFetcher, graceful None), RO_DEFICIT_GDP (Eurostat gov_10dd_edpt1, annual), BET_INDEX (Stooq ^bet CSV, daily)
  - `ensure_daily_macro_data()` - Fetch and persist FRED, ECB, crypto, quote series and URANIUM. Session closes (futures, indices, VIX, DXY) are **not** written here: see `settle_sessions()`. Only `scripts/fetch_daily_market_data.py` writes macro rows; the report only reads.
    - NYSE holiday: no session close and no URANIUM row is written. ECB, FRED and crypto unaffected.
    - No OpenBB fallback for Yahoo keys: when Yahoo has no bar the key is logged at ERROR and not saved (the fallback was a live quote stamped with `target_date`). Exception: keys declared `fetch_mode: 'quote'` (USD_CNH).
  - `settle_sessions(target_date, lookback=3, dry_run=False)` - **Only writer of `_session_keys()`** (futures, indices, VIX, DXY). Stores the closes of the last NYSE sessions that are **final**, i.e. the New York calendar day is over (`market_calendar.session_is_final`): Yahoo keeps writing next-session trades into the bar until then. Measured on 60 evening runs: read before midnight in New York 8.8 of 9 futures were wrong on average, read after it none.
    - `settle_decision()`: missing → insert; read too early or unknown (`read_at`, migration 052) → replaced whatever the size (a 10% cap used to refuse real moves, e.g. copper +10.1% on 2026-12-31); read when final and different now → kept, warning in the run summary.
    - Contract changes: `roll_ratio()` finds the contract behind a close by comparing it with the single contracts (`contract_symbols()`; Yahoo's `underlyingSymbol` is wrong for metals) and stores new/old on the first session of a new contract. `_recompute_derived_columns()` multiplies earlier values by `macro_roll_factor()`, so `previous_value`, averages, percentiles and 7/30-session changes stay on one contract. `value` is never changed. Contracts expired long ago are not listed by Yahoo: their rolls stay unmarked.
    - Returns `SettleResult(changes, missing)`; `missing` = keys without the newest final session.
    - FRED branch now uses `_fetch_indicator_openbb_fixed()` — saves with real `data_date` (not `target_date`). Fixes NICKEL/monthly mislabeling bug.
    - All fetch paths call `_upsert_indicator_metadata()` to track staleness and reliability.
    - **Weekend skip**: Both Saturday and Sunday are skipped — market data is fetched by the evening workflow (`.github/workflows/evening_market_fetch.yml`) at 23:00 UTC Mon-Fri. Timing chosen to be after NYSE close (~21:00 UTC), FX NY session close (~22:00 UTC), and FRED US_HY_SPREAD publication (~22:30 UTC). Session closes are stored by the pipeline step `market_close`, right before the report.
    - FRED series save with `data_date` (unchanged — already correct). yfinance saves with `store_date`.
  - `get_macro_context_text(date)` - **Phase 2 enhanced + historical context (migration 038)**. Reads `DatabaseManager.get_latest_macro_rows()`: the newest row of **each** indicator in the last 5 days. The header carries `latest_session()` (the date of most rows), older values carry their own date (`[24/12]`), the daily change uses `previous_value`. Formatted text for LLM prompt injection with:
    - Delta_type annotation (DoD/WoW/MoM) derived from `expected_frequency` in metadata (not gap days)
    - Freshness headers per category ("NICKEL: Feb 2026 (structural)", etc.)
    - ⚠️ warning for USD_CNH (restricted reliability, PBoC fixing)
    - Loads `macro_indicator_metadata` table for staleness + frequency context
    - **Historical context suffix** (migrations 038+039): each indicator line appends `MA7d:X | MA30d:X | σ:X | Δ7d:+X% | Δ30d:+X% | P30:NN°[⚠️H/⚠️L]` when data is available. Label suffix (`d`/`w`/`m`) reflects indicator frequency. **Frequency-appropriate change window**: daily → `Δ7d` + `Δ30d`; weekly → `Δ7w` + `Δ12w` (~quarterly); monthly → `Δ7m` + `Δ12m(YoY)` — the standard economic comparison. `pct_change_30d` is NOT shown for non-daily (2.5yr window is non-standard; replaced by YoY). `P30 >= 90` → `⚠️H`, `P30 <= 10` → `⚠️L`. `std_30d` shown only when > 0.001. All parts omitted when NULL (graceful degradation).
  - **New methods (Phase 1)**:
    - `_fetch_indicator_openbb_fixed(fred_series, target_date)` → `(value, data_date, frequency) | None` — extracts real FRED data date; staleness check before saving
    - `_upsert_indicator_metadata(key, frequency, last_updated, ...)` — writes to `macro_indicator_metadata` table (migration 035)
    - `_fred_series_to_key(fred_series)` — reverse lookup FRED series → MACRO_INDICATORS key
  - **New methods (Phase 2)**:
    - `_last_date_with_fresh_data(key, before)` → `Optional[date]` — queries `macro_indicator_metadata` for most recent non-stale date
  - **Phase 3 fix (migration 036)**:
    - `previous_value` (session before, same contract for futures) is written by `_recompute_derived_columns()`; Phase 3 deltas and the prompt text use it.
  - **Migrations 038+039 — Historical context columns**:
    - `_save_macro_indicator()` runs a second `cur.execute()` in the same transaction (Step 2) computing 7 derived columns: `ma_7d`, `ma_30d`, `std_30d`, `pct_change_7d`, `pct_change_30d`, `percentile_rank_30d`, `pct_change_12m` via correlated subqueries bounded to LIMIT 7/30. ~10ms overhead per indicator. **Deployment order**: migrations 038+039 must be applied BEFORE this code runs — missing columns cause full transaction rollback.
    - `get_macro_context_text()` inner `format_value()` appends historical context suffix (see above).
  - **History caveat (macro_indicators daily rows)**: until 2026-05-10 (`a06de73`, weekend skip) and 2026-05-20 (`619055e`, save under the bar's `actual_date`) daily rows were stored under the fetch date — row t often held the close of t−1, and weekend rows exist. `scripts/redate_macro_history.py` corrects 2026-01-12 → 2026-05-31 series by series, after verification, with a snapshot table `macro_indicators_redate_<YYYYMMDD>`. Check `scripts/context.md` and the snapshot tables for which series were corrected. Even after 05-20 two value issues remained in the live fetch: CME futures read during the next Globex session can hold next-session ticks instead of the settlement (fixed by `settle_sessions`), and Yahoo `=X` FX bars are one day late (fixed by the switch to ECB). Rows written before those fixes are corrected by batch B of the redate.
  - **Class-level constants**:
    - `FRED_SERIES_FREQUENCY` — maps FRED series ID to frequency (daily/weekly/monthly)
    - `MAX_STALENESS_BY_FREQUENCY` — max acceptable gap per frequency: `daily=2, weekly=10, monthly=75, 24_7=1`
      - Monthly raised from 45→75 to account for FRED publication lag (Cass Freight, Nickel: up to 60d lag)
      - Daily staleness for `frequency='daily'` uses NYSE business days (not calendar days) to avoid false stale flags on weekends/US holidays. Uses `last_nyse_trading_day(target_date)` from `market_calendar.py` as reference.
  - **Company Fundamentals** (7-day cache):
    - P/E ratio, forward P/E
    - Debt/Equity ratio
    - Sector classification
    - Profit margins
  - `fetch_fundamentals(ticker)` - Cached fundamental data
  - API key configuration via environment variables:
    - `FRED_API_KEY` - Federal Reserve Economic Data
    - `FMP_API_KEY` - Financial Modeling Prep (optional)
    - `INTRINIO_API_KEY` - Intrinio (optional)

- `market_calendar.py` - NYSE holiday-aware scheduling utility
  - `is_nyse_open(target_date)` — True if NYSE is open that day (False for weekends AND US holidays)
  - `last_nyse_trading_day(before)` — most recent NYSE trading day before a given date; used as reference when fetching on a holiday
  - `fetch_mode(target_date)` — returns `'normal'` | `'holiday'` | `'skip'` (weekend)
  - Backed by `pandas_market_calendars` NYSE calendar (accurate US holiday schedule)
  - Used by `scripts/fetch_daily_market_data.py` backfill logic and `ensure_daily_macro_data()` for holiday logging
  - **MACRO_INDICATORS `fetch_category` field**: each indicator has a `fetch_category` key:
    - `equity_etf` — NYSE/OTC-listed (SP500, VIX, NASDAQ, SRUUF — Sprott Physical Uranium Trust)
    - `commodities` — CME futures that follow NYSE holidays (Oil, Gold, Copper, Gas, Silver)
    - `fred` — Federal Reserve data (available every weekday regardless of holidays)
    - `fx` — Forex 24/5 (EUR/USD, DXY, CNH; EUR_RON via yfinance)
    - `crypto` — Always available (BTC)
    - `fred_hicp_yoy` — FRED index series with YoY computation (RO_CPI_YOY via `_fetch_fred_hicp_yoy()`)
    - `trading_economics` — Trading Economics via cloudscraper (Cloudflare bypass). `_fetch_trading_economics(te_path, value_type)`. `value_type='policy_rate'` (BNR_RATE, 6.50%) or `'cpi_yoy'` (RO_CPI_YOY, ~1-2d lag). Falls back to OECD/FRED if cloudscraper unavailable or pattern breaks. ⚠️ Page structure may change — monitor.
    - `oecd` — OECD MEI_FIN SDMX-JSON API via `_fetch_oecd_mei_fin(measure, country)`. No API key. Fallback for BNR_RATE (IRSTCI). Accepts `country` param (ROU/DEU). Dynamic area_idx lookup.
    - `cursbnr` — cursbnr.ro HTML table via `_fetch_cursbnr_robor()`. No API key. ROBOR_3M (daily). Romanian date parsing via hardcoded `_RO_MONTHS` dict.
    - `stooq` — Stooq CSV endpoint via `_fetch_stooq(symbol)`. No API key. BET_INDEX=^bet (daily).
    - `wgb_cds` — World Government Bonds CDS 5Y via scrapling StealthyFetcher; gracefully returns None if Chromium unavailable
    - `eurostat` — Eurostat REST API JSON via `_fetch_eurostat_fiscal()` (RO_DEFICIT_GDP, annual data)

## Dependencies

- **Internal**: `src/storage/database`, `src/utils/logger`
- **External**:
  - `yfinance` (0.2.66+) - Yahoo Finance with curl_cffi
  - `openbb` (v4+) - OpenBB unified API
  - `pandas` - Data manipulation (also used for `read_html` on cursbnr.ro)
  - `pandas-market-calendars` (>=4.3) - NYSE holiday calendar
  - `cloudscraper==1.2.71` - Cloudflare JS challenge bypass for Trading Economics
  - `python-dotenv` - Environment configuration

## Data Flow

- **Input**:
  - Ticker symbols from trade signals
  - API requests with caching

- **Output**:
  - `market_data` table - OHLCV time series
  - `macro_indicators` table - Daily macro snapshots
  - `ticker_fundamentals` table - Cached fundamentals
  - In-memory cache for rate limit protection
