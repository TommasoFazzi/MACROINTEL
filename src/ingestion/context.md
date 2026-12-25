# Ingestion Context

## Purpose
Data collection pipeline that fetches news articles from RSS/Atom feeds, extracts full-text content from URLs, and prepares data for NLP processing. This is Phase 1 of the intelligence pipeline.

## Architecture Role
Entry point for all external data. Reads feed configurations from `config/feeds.yaml`, fetches all RSS feeds in parallel via aiohttp, extracts full article text concurrently using Trafilatura/Newspaper3k/Cloudscraper, and outputs JSON files to `data/` directory for downstream processing by `src/nlp/`.

A single `asyncio.run()` in `pipeline.run()` orchestrates both feed parsing and content extraction. Sync libraries (feedparser, trafilatura, newspaper3k) are executed via `asyncio.to_thread()` to avoid blocking the event loop.

## Key Files

- `feed_parser.py` - RSS/Atom feed parsing with fallback scraping
  - `FeedParser` class - Loads feeds from YAML config
  - `parse_feed(url, name)` - Parse single feed using `feedparser` (sync)
  - `_fetch_and_parse_feed(session, url, name, category, subcategory)` - Async: fetch RSS via aiohttp, parse with `asyncio.to_thread(feedparser.parse, ...)`
  - `_scrape_fallback_async(feed_name, session)` - Async fallback scraper (cloudscraper via to_thread, aiohttp for simple gets)
  - `_parse_all_feeds_async(category)` - Async: `aiohttp.ClientSession` with `TCPConnector(limit=20, limit_per_host=3)`, launches all feeds via `asyncio.gather()`
  - `parse_all_feeds(category)` - Sync wrapper (`asyncio.run()`) for standalone use only
  - `scrape_fallback(feed_name)` - Sync BeautifulSoup fallback for broken RSS
  - `_articles_from_listing(soup, config, feed_name)` - Shared by both scrapers: applies `link_filter` **before** any cap, then keeps at most `MAX_SCRAPED_ARTICLES` (20); without a filter it reads the first `MAX_LISTING_ELEMENTS` (50) DOM elements. Until 2026-10-26 a "first 500 elements" cap ran before the filter, so CSIS's article links (DOM position ~1160) were always dropped, and the sync scraper ignored `link_filter` entirely
  - **Scraped items** carry `scraped: True` and `published = fetched_at` (fetch time, on purpose: ISW/CFR must stay inside the 1-day clustering and report windows). The pipeline drops them after extraction if the page date is older than the window
  - **Stale-feed trigger** (`STALE_FEED_DAYS = 60`, `_is_stale_feed`): a feed whose newest dated entry is older than 60 days counts as failed and its fallback runs (fallback items replace the feed items when it returns any). Before 2026-10-26 the fallback ran only on 0 entries, so CSIS `rss.xml` serving 2016 events never reached it
  - **`status: unsupported`** in `feeds.yaml`: `_load_config` skips the feed (logged once per run); `scripts/check_source_freshness.py` still lists it. Optional `max_stale_days` per feed is read only by that script
  - `FALLBACK_SCRAPERS` - Config for sites needing HTML scraping (Defense One, CFR, CSIS, ECFR, ISS Africa, Times of Israel)
    - **Think-tank feeds repaired 2026-10-26** (change `ingestion-freshness-fix`): CSIS → `feeds.yaml` points at the `/analysis` HTML listing (rss.xml serves 2016 events; last real article 2026-07-08), scraper `link_based` with `link_filter ^/analysis/[a-z0-9-]+$` (~8 current items); RUSI → `rss/latest-publications.xml` (0 articles ever from the JS listing); Chatham House → `path/whatsnew.xml` (the HTML listing 403s to the GitHub runner since 2026-10-07; article pages also 403 to curl_cffi's newest `chrome` fingerprint but pass with Scrapling `Fetcher`); ECFR → `feed/atom/` (`/feed/` 403s; the `/publications/` scraper listed ~10 slowly changing items). The RUSI/Chatham/ECFR scrapers stay as backup
    - **CFR selector fixed 2026-07-09**: CFR restructured their site, retiring `/article/`, `/blog/`, `/report/` paths in favor of a single `/articles/` (plural) path for all content types. Selector updated accordingly. The RSS URL in `feeds.yaml` (`cfr.org/feed/all`) 404s — CFR has no public RSS anymore — so this fallback is the *only* path for CFR content, triggered on every run via the RSS-failure branch in `parse_feed`/`_fetch_and_parse_feed`. This is expected, not a bug.
    - **ISW (`ISW - Ukraine Conflict`, `ISW - Iran Update`) intentionally has no RSS**: `feeds.yaml` points directly at the HTML analysis page (`understandingwar.org/analysis/...`), which `feedparser` always fails to parse as XML ("not well-formed" warning is expected noise on every run) before falling through to the Scrapling Tier-1 fallback configured here. See also `content_extractor.py`'s `SCRAPLING_TIER1_DOMAINS` comment.
    - **Janes Defence Weekly and Americas Quarterly are `status: unsupported`** (2026-11-04): Janes answers 404 with no public replacement; `as-coa.org` answers a Cloudflare 403 and never produced a saved article.
    - **Feed triage 2026-11-04:** The Jerusalem Post moved to `rss.jpost.com/rss/rssfeedsfrontpage.aspx` (the old URL froze in 2025-06). Times of Israel RSS works locally but the runner gets an HTML page (0 entries since 2026-07), so a homepage scraper is its backup; whether Scrapling passes from the runner is checked on the first run. China Power and Security (The Diplomat) have `max_stale_days: 365`: every recent item is also in `/feed/`, parsed first and credited to `ASEAN Beat - The Diplomat`, so their stale rows were false alarms.
  - `cloudscraper` support for anti-bot protected sites (403 bypass)
  - User-Agent rotation on every request to avoid blocks

- `content_extractor.py` - Full-text extraction from URLs
  - `ContentExtractor` class - Multi-method extraction with a global semaphore (`INGESTION_MAX_CONCURRENT`, default 4)
  - **`LXML_PARSE_LOCK` (2026-10-13)**: libxml2 is not thread-safe under concurrent parsing and can abort the whole process (`double free or corruption`, `free(): invalid pointer` — uncatchable). Lowering concurrency 10→4 (April) only made it rarer; it hit again on 2026-10-13. Every lxml parse (`trafilatura.extract`, `newspaper.Article.parse`, Scrapling `.get`, which builds its lxml tree while fetching) now runs under one `threading.Lock`: downloads stay concurrent, parsing is serial. Any new lxml/BeautifulSoup(`lxml`) parse called from the extraction threads must take this lock. `daily_pipeline.py` also retries ingestion once if it dies from a signal.
  - **Per-domain concurrency control** (Fix 3, 2026-04-09): `_domain_semaphores` dict limits max 2 concurrent requests per domain. Reduces anti-bot triggering (e.g., Chatham House rate limiting). Async method `_get_domain_semaphore(url)` lazily creates semaphores.
  - **Per-article timeout** (Fix 1, 2026-04-09): `PER_ARTICLE_TIMEOUT = 30s`. Each extraction wrapped in `asyncio.wait_for(..., timeout)` to escape indefinite hangs on Cloudflare challenges or unresponsive servers. If timeout fires → `asyncio.TimeoutError` caught, article marked failed, pipeline continues.
  - `extract_with_trafilatura(url)` - Primary method (fast, news-optimized). Note: `trafilatura.fetch_url()` called without explicit timeout; per-article timeout wrapper provides safety.
  - `extract_with_newspaper(url)` - Newspaper3k fallback. Now passes `request_timeout=self.timeout` to `NewspaperArticle` constructor.
  - `extract_with_cloudscraper(url)` - For anti-bot sites (e.g., politico.com)
  - `_extract_content_async(semaphore, article, idx, total)` - Async: acquires global semaphore → per-domain semaphore → wraps extraction with `asyncio.wait_for(..., timeout=PER_ARTICLE_TIMEOUT)` → delegates to `asyncio.to_thread(self.extract_content, url)`. Catches `asyncio.TimeoutError` separately.
  - `_extract_batch_async(articles)` - Async: concurrent extraction via `asyncio.gather()` with per-task timeouts (no global timeout on gather itself)
  - `extract_batch(articles)` - Sync wrapper (`asyncio.run()`) for standalone use only
  - `SCRAPLING_TIER1_DOMAINS` - curl_cffi WAF bypass: understandingwar.org, chathamhouse.org, kcl.ac.uk, **timesofisrael.com** (Fix 2, 2026-04-09: added for Cloudflare anti-bot)
  - Extraction strategy: Trafilatura → Newspaper3k → Cloudscraper → Scrapling Tier 1 (fallback)
  - **2-level PDF auto-detection** (integrated into RSS flow):
    - Level 1: Direct `.pdf` URL → routes to `PDFIngestor.extract_text()`
    - Level 2: Landing page scan → `_try_level2_pdf()` → `_find_pdf_link()` (think tank pattern: landing page → PDF download)
  - `_find_pdf_link(html, base_url)` - Scans HTML for `<a href="*.pdf">` with keyword-only matching (download, full report, etc.). The `len>5` fallback was removed to prevent footnote/citation PDFs from triggering.
  - `_try_level2_pdf(url, html_content, raw_html)` - Level 2 gated by domain allowlist only. If domain is in `PDF_LANDING_PAGE_DOMAINS` AND a PDF download link is found → PDF is the primary document, returned directly. If no PDF found → HTML content returned as fallback. No text-length gate: on known research domains a PDF download button always takes precedence over the HTML abstract.
  - `PDF_LANDING_PAGE_DOMAINS` - Allowlist: rand.org, ecb.europa.eu, imf.org, worldbank.org, oecd.org, brookings.edu, iiss.org, sipri.org, chathamhouse.org, rusi.org, csis.org, cfr.org, etc. + **Romanian institutional** (Romania vertical): bnr.ro, anre.ro, mfinante.gov.ro, insse.ro, energie.gov.ro, transelectrica.ro, transgaz.ro
  - `_extract_pdf_content_sync(url)` - Downloads and extracts PDF text, uses same User-Agent as HTML crawler
  - Level 2 combines HTML abstract + PDF full text with `---` separator

- `pipeline.py` - Main orchestration
  - `IngestionPipeline` class - End-to-end workflow
  - `_run_async(category, extract_content, window_days)` - Async core: calls `_parse_all_feeds_async()` and `_extract_batch_async()` directly (no sync wrappers)
  - `run(category, window_days=7)` - Single `asyncio.run(self._run_async(...))` entry point
  - **Selection, stage 1.7 (2026-10-26, change `ingestion-freshness-fix`)** — replaced the 24h publication-date filter, which lost ~60% of RAND reports and every EveryCRSReport item (they stamp a nominal time and post later):
    - `select_new_items(items, attempted_links, now, window_days=7, max_items=600)` - pure rule: link not attempted, published within the window (naive datetimes = UTC). Undated items are kept as copies with `published = fetched_at`. Newest first, undated last
    - "Attempted" = in `articles.link` or `ingestion_seen_links` (migration 049), one query via `DatabaseManager.get_attempted_links`, run **before** extraction
    - `MAX_SELECTED_PER_RUN = 600` bounds the first-run backfill (~4 min extraction vs the 900 s step timeout); items over the cap are not recorded, so the next run takes them
    - Inside `daily_pipeline.py` the links go to the manifest and `load_to_database.py` records them after the articles are stored; standalone runs record them here
    - Links are recorded **after** extraction (`_record_attempted`), never before: `daily_pipeline.py` retries ingestion once after a libxml2 abort, and a pre-extraction record would make the retry select nothing. Recording covers every selected link, including old scraped pages dropped at step 2.1, so they are not retried. Nothing is recorded when `extract_content=False`
    - Rows older than 30 days are pruned at the start of each run. `INGESTION_RETRY_RUN=true` (workflow input `retry_ingestion`) first deletes today's (UTC) rows, for a same-day manual re-run
    - DB failure: lookup error → `report_run_warning` + legacy 24h filter (`_legacy_age_filter`); insert error → warning, items kept. Ingestion never fails because of `ingestion_seen_links`
    - Step 2.1 `_drop_old_scraped_pages`: a `scraped` item whose extracted page date (`full_content['date']`) is older than the window is dropped (`stats.scraped_too_old`); `published` is never overwritten
    - Funnel counters in `IngestionRunStats`: `already_attempted`, `age_filtered`, `over_cap`, `scraped_too_old`
  - `deduplicate_by_quick_hash()` - MD5 hash(link + title) deduplication (Phase 1)
  - `get_summary()` - Statistics by category/source
  - Auto-saves JSON to `data/articles_{timestamp}.json`
  - `_BLOCKLIST_PATTERNS` - Filtro 1: regex compilate per bloccare articoli off-topic a livello di titolo.
    - **ICC escluso** dal gruppo sport: ambiguo con International Criminal Court.
    - **UFC escluso** dal gruppo sport: compare in contesti sanzionatori/geopolitici ("ex-UFC fighter + sanctions").
    - **Arsenal** non è nel pattern semplice: richiede esplicitamente "Arsenal F.C." / "Arsenal FC" per evitare falsi positivi con uso militare del termine ("arsenal of weapons", "The Arsenal as the Battlefield").
    - `_is_off_topic(title)` — restituisce il pattern che ha fatto match (per logging) o None se l'articolo va tenuto.
  - **Disabled verticals**: feeds with `vertical: <name>` in `feeds.yaml` are skipped when that vertical is `enabled: false` in `config/verticals.yaml` (Romania, off since 2026-12-24; CEPA and OSW are regional and stay on)
  - **Romania thematic allowlist** (Romania vertical, Step 1.6b): After blocklist, sources with `geo_region='romania'` are filtered via `_passes_romania_allowlist(title)`. Articles not matching any keyword (macro/fiscal/energy/infra/politics/banking in RO+EN) are dropped without LLM call. Reduces T5 volume from ~9k to ~1.5k/month for Romanian sources.
    - `_ROMANIA_ALLOWLIST_PATTERN` — Compiled regex with Romanian + English keywords
    - `_load_romania_source_names()` — Lazy-loads Romania source names from `config/sources_romania.yaml`
    - `_passes_romania_allowlist(title)` — OR-logic: one keyword match → passes
    - Log: `"[Romania allowlist] {blocked}/{total} filtered (source: {source_name})"`

- **`pdf_ingestor.py`** - **PDF document ingestion** (rewritten for pymupdf4llm)
  - `PDFIngestor` class - Extracts text from PDF files as clean Markdown
  - Uses `pymupdf4llm.to_markdown()` (preferred) with fallback to raw PyMuPDF `fitz`
  - `extract_text(pdf_bytes, max_pages)` - Converts PDF bytes to Markdown via pymupdf4llm (headers, tables, no artifacts)
  - `download_pdf(url, headers)` - Downloads PDF bytes; accepts optional `headers` dict for User-Agent consistency with HTML crawler
  - `build_article_dict(...)` - Creates article dict with `is_long_document: True` and `extraction_method` field
  - `ingest_from_file(pdf_path, ...)` - Extract from local PDF file
  - `ingest_from_url_async(pdf_url, ...)` - Async download + extract from URL
  - Outputs article dicts compatible with existing NLP pipeline
  - **No longer uses `config/pdf_sources.yaml`** — PDFs enter via RSS flow (2-level auto-detection in content_extractor.py)

## Dependencies

- **Internal**: `src/utils/logger`
- **External**:
  - `aiohttp` - Async HTTP client for parallel feed fetching
  - `feedparser` - RSS/Atom parsing (sync, run via `asyncio.to_thread`)
  - `trafilatura` - News article extraction (primary, sync via `to_thread`)
  - `newspaper3k` - Fallback extraction (sync via `to_thread`)
  - `cloudscraper` - Anti-bot bypass (optional, sync via `to_thread`)
  - `beautifulsoup4` - HTML parsing for fallback scraping
  - `pyyaml` - Config loading
  - `requests` - HTTP client (sync session for standalone use)

## Data Flow

- **Input**:
  - `config/feeds.yaml` - RSS feed URLs and metadata (56 feeds, includes think tank RSS: RAND, EveryCRSReport)
  - Live RSS/Atom feeds from web
  - Article URLs for full-text extraction

- **Output**:
  - `data/articles_{timestamp}.json` - Extracted articles with:
    - `title`, `link`, `published`, `source`, `category`, `subcategory`
    - `full_content.text` - Full article text
    - `extraction_success`, `extraction_method`
  - Statistics: total articles, by category, by source, extraction success rate
