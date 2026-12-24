"""
Main ingestion pipeline that orchestrates feed parsing and content extraction.
"""

import json
import hashlib
import asyncio
import os
import re
import time
from pathlib import Path
from datetime import datetime, timedelta, timezone
from typing import List, Dict, Optional, Set, Tuple

from .feed_parser import FeedParser
from .content_extractor import ContentExtractor
from ..utils.logger import get_logger
from ..utils.ingestion_logger import IngestionRunStats
from ..utils.run_summary import report_run_warning

logger = get_logger(__name__)

# ---------------------------------------------------------------------------
# Feed item selection (change ingestion-freshness-fix)
# An item is extracted when its link was never attempted (not in articles,
# not in ingestion_seen_links) and it was published within the window.
# Selecting by publication age alone lost late-posted items: RAND and
# EveryCRSReport stamp a nominal time and add the entry to the feed hours later.
# ---------------------------------------------------------------------------
DEFAULT_WINDOW_DAYS = 7
MAX_SELECTED_PER_RUN = 600  # first-run backfill bound (~4 min extraction, step timeout 900s)
SEEN_LINKS_RETENTION_DAYS = 30
LEGACY_WINDOW_DAYS = 1  # fallback rule when the attempted-links lookup fails


def _as_utc(dt: datetime) -> datetime:
    """Naive datetimes are UTC (feedparser *_parsed values are UTC)."""
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt.astimezone(timezone.utc)


def _parse_page_date(value) -> Optional[datetime]:
    """Parse an extracted page date (trafilatura 'YYYY-MM-DD', newspaper isoformat)."""
    if not value:
        return None
    try:
        return _as_utc(datetime.fromisoformat(str(value)))
    except ValueError:
        return None


def select_new_items(
    items: List[Dict],
    attempted_links: Set[str],
    now: datetime,
    window_days: int = DEFAULT_WINDOW_DAYS,
    max_items: int = MAX_SELECTED_PER_RUN,
) -> List[Dict]:
    """
    Pure selection rule: new link, published within `window_days` of `now` (or undated).

    Undated items are returned as copies with `published = fetched_at`, so they
    stay inside downstream published_date windows. Result is newest first,
    undated last, at most `max_items` long. Input items are not modified.
    """
    cutoff = _as_utc(now) - timedelta(days=window_days)
    dated, undated = [], []
    for item in items:
        if item.get('link') in attempted_links:
            continue
        published = item.get('published')
        if published is None:
            undated.append({**item, 'published': item.get('fetched_at') or now})
        elif _as_utc(published) >= cutoff:
            dated.append(item)
    dated.sort(key=lambda a: _as_utc(a['published']), reverse=True)
    return (dated + undated)[:max_items]


def _legacy_age_filter(items: List[Dict], now: datetime, days: int = LEGACY_WINDOW_DAYS) -> List[Dict]:
    """Pre-change rule, used only when the DB lookup fails: dated and within `days`."""
    cutoff = _as_utc(now) - timedelta(days=days)
    return [a for a in items if a.get('published') and _as_utc(a['published']) >= cutoff]


def _is_retry_run() -> bool:
    return os.environ.get("INGESTION_RETRY_RUN", "").strip().lower() in ("1", "true", "yes")

# ---------------------------------------------------------------------------
# Off-topic keyword blocklist
# Articles whose title matches any of these patterns are discarded early
# to avoid wasting bandwidth and processing on irrelevant content.
# Patterns are case-insensitive and match whole words (word boundaries).
# ---------------------------------------------------------------------------
_BLOCKLIST_PATTERNS: List[re.Pattern] = [
    re.compile(p, re.IGNORECASE) for p in [
        # --- Sports ---
        # NOTE: ICC excluded — ambiguous with International Criminal Court (geopolitical entity)
        # NOTE: UFC excluded — appears in sanctions/geopolitical contexts (e.g. "ex-UFC fighter sanctioned")
        r'\b(?:NBA|NFL|NHL|MLB|MLS|ATP|WTA|FIFA|UEFA)\b',
        r'\b(?:Premier League|La Liga|Serie A|Bundesliga|Ligue 1|Champions League)\b',
        r'\b(?:Super Bowl|World Series|Grand Slam|Grand Prix|MotoGP|Formula [12])\b',
        r'\b(?:Australian Open|Roland Garros|Wimbledon|US Open Tennis)\b',
        r'\b(?:T20|ODI|Test cricket|IPL|Ashes)\b',
        r'\b(?:Lakers|Warriors|Celtics|Yankees|Cowboys|Patriots)\b',
        # Arsenal omitted: too ambiguous with military "arsenal" — only block explicit "Arsenal FC"
        r'\b(?:Real Madrid|Barcelona|Man(?:chester)? (?:United|City)|Arsenal\s+F\.?C\.?|Liverpool|Chelsea|Tottenham|Juventus|PSG|Bayern)\b',
        r'\b(?:Ronaldo|Messi|Guardiola|Mourinho|Klopp)\b',
        # --- Entertainment ---
        r'\b(?:Grammy|Oscar|Emmy|Golden Globe|BAFTA|Cannes Film)\b',
        r'\b(?:Netflix|Spotify|Disney\+|Hulu|HBO Max|streaming wars)\b',
        r'\b(?:box office|blockbuster|sequel|franchise|Marvel|DC Comics)\b',
        r'\b(?:K-pop|BTS|Taylor Swift|Beyonc[eé]|Drake)\b',
        # --- Lifestyle / Tabloid ---
        r'\b(?:celebrity|gossip|red carpet|fashion week|Met Gala)\b',
        r'\b(?:Kardashian|reality TV|Love Island)\b',
        r'\b(?:Fontana di Trevi|tourist ticket|travel guide)\b',
        # --- Спорт / Sport (Russian-language sources: Kommersant, etc.) ---
        r'\bфутбол',        # футбол, футбола, футбольный
        r'\bхоккей',        # хоккей, хоккея, хоккейный
        r'\bбаскетбол',     # баскетбол, баскетбольный
        r'\bволейбол',      # волейбол, волейбольный
        r'\b(?:НХЛ|КХЛ|НБА|РПЛ|ФНЛ)\b',
        r'\b(?:ЦСКА|Спартак|Зенит|Локомотив|Динамо)\b',
        r'\bОлимпиад',      # Олимпиада, Олимпийские
        r'\bПаралимпи',     # Паралимпийский
        r'Формула.?1\b',    # Формула-1
        # --- Развлечения / Entertainment ---
        r'\bкинофестивал',  # кинофестиваль, кинофестивалей
        r'\bшоу-бизнес',
        r'\bНеделя моды\b',
        r'\bфэшн',          # фэшн-неделя, фэшн-индустрия
    ]
]


# ---------------------------------------------------------------------------
# Romania thematic allowlist
# Applied as a pre-LLM gate for articles from sources with geo_region='romania'.
# Reduces T5 volume from ~9k to ~1.5k/month for Romanian sources.
# OR-logic: at least one keyword match → article proceeds. No match → dropped.
# ---------------------------------------------------------------------------
_ROMANIA_ALLOWLIST_PATTERN: re.Pattern = re.compile(
    r'\b(?:'
    # Macro / fiscal (Romanian + English)
    r'infla[tț]i[ei]|dobând[aă]|BNR|deficit|buget|PIB|datorie|taxe?|impozit|investi[tț]i[ei]|'
    r'economie|economici?|cre[șș]tere|recesiune|[șș]omaj|salariu?|pensie|pensii|'
    r'inflation|interest rate|GDP|fiscal|budget|debt|tax|investment|economy|growth|'
    r'recession|unemployment|wage|pension|'
    # Energy (Romanian + English)
    r'energie|electricitate|gaz|petrol|regenerabil|ANRE|Transelectrica|Transgaz|'
    r'central[aă]|reactor|fotovoltaic|eolian|hidrocarburi|'
    r'energy|electricity|natural gas|oil|renewable|nuclear|solar|wind|power plant|'
    # Infrastructure (Romanian + English)
    r'autostrad[aă]|infrastructur[aă]|construc[tț]i[ei]|cale ferat[aă]|metrou|'
    r'port|aeroport|CNADNR|CFR|fonduri europene|PNRR|'
    r'motorway|highway|infrastructure|railway|metro|airport|EU funds|cohesion|'
    # Politics / legislation (Romanian + English)
    r'guvern|parlament|lege|ordonan[tț][aă]|ministerul?|premier|ministru|'
    r'coali[tț]ie|alegeri|partid|PSD|PNL|USR|'
    r'government|parliament|law|ordinance|ministry|prime minister|minister|'
    r'coalition|election|party|legislation|regulation|'
    # Italian companies / bilateral
    r'companie italian[aă]|italian[aă]|Confindustria|investitor italian|'
    r'Italian company|Italian investor|Italian firm|Made in Italy|'
    # Banking / finance (Romanian + English)
    r'banc[aă]|credit|finan[tț]are|burs[aă]|dividende|profit|pierdere|'
    r'bank|credit|financing|stock exchange|dividend|'
    # Trade routes / geopolitics relevant to Romania
    r'Constan[tț]a|portul|coridorul|tranzit|'
    r'Marea Neagr[aă]|Black Sea|Caspian|Middle Corridor'
    r')\b',
    re.IGNORECASE,
)

# Set of source names with geo_region='romania' — loaded lazily from sources_romania.yaml
_ROMANIA_SOURCE_NAMES: Optional[set] = None


def _load_romania_source_names() -> set:
    """Load source names with geo_region='romania' from config/sources_romania.yaml."""
    global _ROMANIA_SOURCE_NAMES
    if _ROMANIA_SOURCE_NAMES is not None:
        return _ROMANIA_SOURCE_NAMES

    names: set = set()
    config_path = Path("config/sources_romania.yaml")
    if config_path.exists():
        try:
            import yaml
            with open(config_path) as f:
                sources = yaml.safe_load(f) or []
            for s in sources:
                if s.get('geo_region') == 'romania':
                    names.add(s['name'])
        except Exception as e:
            logger.warning(f"Could not load sources_romania.yaml: {e}")

    _ROMANIA_SOURCE_NAMES = names
    return names


def _passes_romania_allowlist(title: str) -> bool:
    """Return True if article title matches at least one Romania thematic keyword."""
    return bool(_ROMANIA_ALLOWLIST_PATTERN.search(title))


def _is_off_topic(title: str) -> Optional[str]:
    """
    Check if an article title matches any off-topic blocklist pattern.

    Returns:
        The matched pattern string (for logging/debugging) if off-topic,
        or None if the article should be kept.
    """
    for pattern in _BLOCKLIST_PATTERNS:
        if pattern.search(title):
            return pattern.pattern
    return None


class IngestionPipeline:
    """Main pipeline for news data ingestion."""

    def __init__(
        self,
        config_path: str = "config/feeds.yaml",
        output_dir: str = "data",
        extract_full_content: bool = True,
        db=None
    ):
        """
        Initialize the ingestion pipeline.

        Args:
            config_path: Path to feeds configuration
            output_dir: Directory to save extracted data
            extract_full_content: Whether to extract full article content
            db: Optional DatabaseManager for attempted-link lookups; created
                lazily from DATABASE_URL when first needed
        """
        self.feed_parser = FeedParser(config_path)
        self.content_extractor = ContentExtractor() if extract_full_content else None
        self.output_dir = Path(output_dir)
        self.output_dir.mkdir(exist_ok=True)
        self._db = db
        self._links_to_record: List[Dict] = []  # handed to load_to_database.py via the manifest

        logger.info("Ingestion pipeline initialized")

    def _get_db(self):
        if self._db is None:
            from ..storage.database import DatabaseManager
            self._db = DatabaseManager()
        return self._db

    def _select_items(
        self, articles: List[Dict], stats: IngestionRunStats, window_days: int
    ) -> Tuple[List[Dict], bool]:
        """
        Stage 1.7: keep never-attempted links published within the window.

        Returns (selected, used_db). On any DB error, warns and applies the
        legacy 24h filter (used_db=False), so ingestion never fails on
        ingestion_seen_links.
        """
        now = datetime.now(timezone.utc)
        try:
            db = self._get_db()
            if _is_retry_run():
                day_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
                cleared = db.clear_seen_links_since(day_start)
                logger.info(f"INGESTION_RETRY_RUN: cleared {cleared} links first seen today (UTC)")
            pruned = db.prune_seen_links(SEEN_LINKS_RETENTION_DAYS)
            if pruned:
                logger.info(f"Pruned {pruned} attempted links older than {SEEN_LINKS_RETENTION_DAYS} days")
            attempted = db.get_attempted_links([a['link'] for a in articles if a.get('link')])
        except Exception as e:
            logger.error(f"Attempted-links lookup failed: {e}")
            report_run_warning(
                "Ingestion selection fallback",
                f"attempted-links lookup failed ({type(e).__name__}); used the 24h publication filter",
            )
            selected = _legacy_age_filter(articles, now)
            stats.age_filtered = len(articles) - len(selected)
            return selected, False

        eligible = select_new_items(articles, attempted, now, window_days, max_items=len(articles))
        selected = eligible[:MAX_SELECTED_PER_RUN]
        stats.already_attempted = sum(1 for a in articles if a.get('link') in attempted)
        stats.over_cap = len(eligible) - len(selected)
        stats.age_filtered = len(articles) - stats.already_attempted - len(eligible)
        logger.info(
            f"Selected {len(selected)} new items (already attempted {stats.already_attempted}, "
            f"older than {window_days}d {stats.age_filtered}, over cap {stats.over_cap})"
        )
        return selected, True

    def _record_attempted(self, selected: List[Dict]) -> None:
        """Record selected links after extraction. Never before: a crash must leave nothing recorded.

        Inside the daily pipeline they only go to the manifest, and load_to_database.py records
        them once the articles are stored. Recording them here lost the whole day's articles
        whenever the NLP or load step failed.
        """
        if os.environ.get("PIPELINE_MANIFEST_PATH"):
            self._links_to_record = [{'link': a['link'], 'source': a.get('source')} for a in selected if a.get('link')]
            return
        try:
            inserted = self._get_db().record_seen_links(selected)
            logger.info(f"Recorded {inserted} new attempted links")
        except Exception as e:
            logger.error(f"Recording attempted links failed: {e}")
            report_run_warning(
                "Ingestion attempted-links insert failed",
                f"{type(e).__name__}; these {len(selected)} links may be re-extracted next run",
            )

    @staticmethod
    def _drop_old_scraped_pages(
        articles: List[Dict], now: datetime, window_days: int
    ) -> Tuple[List[Dict], int]:
        """
        Drop scraped items whose extracted page date is older than the window.

        Scrapers list whatever a listing page shows, including old pages. Their
        `published` stays the fetch time (ISW/CFR must remain inside the 1-day
        clustering and report windows); the page date is used only to drop.
        """
        cutoff = _as_utc(now) - timedelta(days=window_days)
        kept, dropped = [], 0
        for a in articles:
            if a.get('scraped'):
                page_date = _parse_page_date((a.get('full_content') or {}).get('date'))
                if page_date is not None and page_date < cutoff:
                    dropped += 1
                    logger.debug(f"Dropped old scraped page ({page_date.date()}): {a.get('link')}")
                    continue
            kept.append(a)
        return kept, dropped

    def deduplicate_by_quick_hash(self, articles: List[Dict]) -> List[Dict]:
        """
        Quick deduplication based on hash(link + title).

        Uses MD5 hash of link + first 100 chars of title to detect duplicates.
        This is Phase 1 deduplication - in-memory, very fast.

        Args:
            articles: List of article dictionaries

        Returns:
            List of unique articles (duplicates removed)
        """
        if not articles:
            return []

        seen_hashes = set()
        unique = []
        skipped = 0

        for article in articles:
            # Create hash from link + title (first 100 chars)
            link = article.get('link', '')
            title = article.get('title', '')[:100]
            hash_key = f"{link}|{title}"
            quick_hash = hashlib.md5(hash_key.encode('utf-8')).hexdigest()

            if quick_hash not in seen_hashes:
                seen_hashes.add(quick_hash)
                unique.append(article)
            else:
                skipped += 1
                logger.debug(
                    f"Skipped duplicate (hash): {article.get('title', 'N/A')[:50]}... "
                    f"from {article.get('source', 'unknown')}"
                )

        if skipped > 0:
            logger.info(
                f"✓ Quick hash dedup: {len(articles)} → {len(unique)} "
                f"({skipped} duplicates removed, {(skipped/len(articles)*100):.1f}%)"
            )
        else:
            logger.info(f"✓ Quick hash dedup: No duplicates found ({len(articles)} unique)")

        return unique

    async def _run_async(
        self,
        category: Optional[str] = None,
        extract_content: bool = True,
        window_days: int = DEFAULT_WINDOW_DAYS
    ) -> Tuple[List[Dict], IngestionRunStats]:
        """
        Async core of the ingestion pipeline.

        Calls async methods directly to avoid nested asyncio.run() calls.
        A single event loop governs both feed parsing and content extraction.

        Returns:
            Tuple of (articles, stats) where stats contains structured metrics
            for the full run, suitable for logging and debugging.
        """
        stats = IngestionRunStats()

        # Step 1: Parse RSS feeds concurrently
        logger.info("\n[STEP 1] Parsing RSS feeds concurrently...")
        stats.stage_start("1_rss_parsing")
        articles = await self.feed_parser._parse_all_feeds_async(category=category)
        stats.stage_end("1_rss_parsing")

        if not articles:
            logger.warning("No articles found from RSS feeds")
            return [], stats

        stats.count_raw = len(articles)
        logger.info(f"Parsed {stats.count_raw} articles from RSS feeds")

        # Step 1.5: Quick hash deduplication (sync, pure computation)
        logger.info("\n[STEP 1.5] Deduplicating articles (quick hash)...")
        stats.stage_start("1.5_dedup")
        articles = self.deduplicate_by_quick_hash(articles)
        stats.stage_end("1.5_dedup")

        if not articles:
            logger.warning("No articles remaining after deduplication")
            return [], stats

        stats.count_post_dedup = len(articles)
        stats.duplicates_removed = stats.count_raw - stats.count_post_dedup

        # Step 1.6: Keyword blocklist filter (before content extraction to save bandwidth)
        logger.info("\n[STEP 1.6] Filtering off-topic articles (keyword blocklist)...")
        stats.stage_start("1.6_blocklist")
        pre_filter_count = len(articles)
        blocked = []
        filtered = []
        for a in articles:
            title = a.get('title', '')
            matched_pattern = _is_off_topic(title)
            if matched_pattern is not None:
                blocked.append(a)
                stats.record_blocked(matched_pattern, a.get('source', ''), title)
            else:
                filtered.append(a)
        stats.stage_end("1.6_blocklist")

        if blocked:
            for b in blocked:
                logger.debug(
                    f"Blocked (off-topic): [{b.get('source', '?')}] "
                    f"{b.get('title', 'N/A')[:60]}"
                )
            logger.info(
                f"✓ Keyword blocklist: {pre_filter_count} → {len(filtered)} "
                f"({len(blocked)} off-topic removed)"
            )
        else:
            logger.info(f"✓ Keyword blocklist: No off-topic articles found ({pre_filter_count} kept)")
        articles = filtered
        stats.count_post_blocklist = len(articles)

        # Step 1.6b: Romania thematic allowlist (post-blocklist, pre-LLM)
        # For sources with geo_region='romania', drop articles not matching any
        # thematic keyword. Avoids wasting T5 calls on sport/lifestyle content.
        romania_sources = _load_romania_source_names()
        if romania_sources:
            post_allowlist = []
            by_source: Dict[str, Tuple[int, int]] = {}  # source → (blocked, total)
            for a in articles:
                source_name = a.get('source', '')
                if source_name not in romania_sources:
                    post_allowlist.append(a)
                    continue
                total, blk = by_source.get(source_name, (0, 0))
                if _passes_romania_allowlist(a.get('title', '')):
                    post_allowlist.append(a)
                    by_source[source_name] = (total + 1, blk)
                else:
                    by_source[source_name] = (total + 1, blk + 1)
            for src, (total, blk) in by_source.items():
                if blk:
                    logger.info(f"[Romania allowlist] {blk}/{total} filtered (source: {src})")
            articles = post_allowlist

        # Step 1.7: Select new links within the window (DB lookup, before extraction)
        logger.info("\n[STEP 1.7] Selecting never-attempted items...")
        stats.stage_start("1.7_age_filter")
        articles, used_db = self._select_items(articles, stats, window_days)
        stats.stage_end("1.7_age_filter")
        stats.count_post_age = len(articles)
        selected = articles

        # Step 2: Extract full content concurrently
        if extract_content and self.content_extractor:
            logger.info("\n[STEP 2] Extracting full article content concurrently...")
            stats.stage_start("2_content_extraction")
            articles = await self.content_extractor._extract_batch_async(articles)
            stats.stage_end("2_content_extraction")

            # Aggregate extraction results into stats
            stats.extraction_attempted = len(articles)
            for a in articles:
                fc = a.get('full_content') or {}
                method = fc.get('extraction_method')
                if a.get('extraction_success') and method:
                    stats.extraction_ok += 1
                    # Detect PDF sub-types before normalising method key
                    if method in ('pymupdf4llm', 'pymupdf'):
                        stats.pdf_direct += 1
                    elif 'level2_pdf' in method:
                        stats.pdf_level2 += 1
                    stats.record_extraction_method(method)
                else:
                    stats.record_extraction_method('failed')
                    url = a.get('link', '')
                    if url:
                        stats.failed_urls.append(url)

            logger.info(
                f"Extracted full content for {stats.extraction_ok}/{stats.extraction_attempted} articles"
            )

            # Step 2.1: Drop scraped pages older than the window (by extracted page date)
            articles, stats.scraped_too_old = self._drop_old_scraped_pages(
                articles, datetime.now(timezone.utc), window_days
            )
            if stats.scraped_too_old:
                logger.info(f"Dropped {stats.scraped_too_old} scraped pages older than {window_days}d")

            # Step 2.2: Record every selected link (or hand it to the load step), including the pages dropped above.
            # Only after extraction completed: a crash mid-extraction (daily_pipeline
            # retries ingestion once) must leave nothing recorded.
            if used_db:
                self._record_attempted(selected)
        else:
            logger.info("\n[STEP 2] Skipping full content extraction")

        return articles, stats

    def run(
        self,
        category: Optional[str] = None,
        save_output: bool = True,
        extract_content: bool = True,
        window_days: int = DEFAULT_WINDOW_DAYS
    ) -> List[Dict]:
        """
        Run the complete ingestion pipeline.

        Uses a single asyncio.run() to orchestrate all async I/O
        (feed fetching + content extraction) under one event loop.

        Args:
            category: Optional category filter
            save_output: Whether to save output to file
            extract_content: Whether to extract full content from URLs.
                Links are recorded as attempted only when extraction runs.
            window_days: Publication window for never-attempted links (default: 7)

        Returns:
            List of processed articles
        """
        logger.info("=" * 80)
        logger.info("Starting news ingestion pipeline (async)")
        logger.info("=" * 80)

        articles, stats = asyncio.run(
            self._run_async(category, extract_content, window_days)
        )

        # Step 3: Save output (sync I/O, outside async loop)
        if save_output and articles:
            logger.info("\n[STEP 3] Saving results...")
            stats.stage_start("3_save_output")
            output_file = self._save_output(articles, category)
            stats.stage_end("3_save_output")
            logger.info(f"Results saved to: {output_file}")

            # Write to pipeline manifest if running inside orchestrator
            self._write_manifest(output_file, len(articles))

        # Emit structured run report (timings, funnel, method distribution, blocklist hits)
        stats.log_report()

        logger.info("\n" + "=" * 80)
        logger.info("Pipeline execution completed successfully")
        logger.info("=" * 80)

        return articles

    def _save_output(self, articles: List[Dict], category: Optional[str] = None) -> Path:
        """
        Save articles to JSON file.

        Args:
            articles: List of article dictionaries
            category: Optional category name for filename

        Returns:
            Path to output file
        """
        timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
        category_suffix = f"_{category}" if category else ""
        filename = f"articles{category_suffix}_{timestamp}.json"
        output_file = self.output_dir / filename

        # Convert datetime objects to strings for JSON serialization
        serializable_articles = []
        for article in articles:
            article_copy = article.copy()
            for key, value in article_copy.items():
                if isinstance(value, datetime):
                    article_copy[key] = value.isoformat()
            serializable_articles.append(article_copy)

        with open(output_file, 'w', encoding='utf-8') as f:
            json.dump(serializable_articles, f, indent=2, ensure_ascii=False)

        return output_file

    def _write_manifest(self, output_file: Path, article_count: int):
        """Write ingestion output to pipeline manifest if PIPELINE_MANIFEST_PATH is set."""
        manifest_path = os.environ.get("PIPELINE_MANIFEST_PATH")
        if not manifest_path:
            return

        try:
            from scripts.pipeline_manifest import write_step
            write_step("ingestion", {
                "output_file": str(output_file),
                "article_count": article_count,
                "links_to_record": self._links_to_record,
            })
            logger.info(f"Manifest updated: ingestion → {output_file.name}")
        except Exception as e:
            logger.warning(f"Failed to write manifest (non-blocking): {e}")

    def get_summary(self, articles: List[Dict]) -> Dict:
        """
        Get a summary of the ingested articles.

        Args:
            articles: List of article dictionaries

        Returns:
            Summary statistics dictionary
        """
        total = len(articles)
        by_category = {}
        by_source = {}
        extraction_success = 0

        for article in articles:
            # Category counts
            category = article.get('category', 'unknown')
            by_category[category] = by_category.get(category, 0) + 1

            # Source counts
            source = article.get('source', 'unknown')
            by_source[source] = by_source.get(source, 0) + 1

            # Extraction success
            if article.get('extraction_success'):
                extraction_success += 1

        return {
            'total_articles': total,
            'extraction_success_rate': f"{extraction_success}/{total}" if total > 0 else "0/0",
            'by_category': by_category,
            'by_source': by_source,
            'top_sources': sorted(by_source.items(), key=lambda x: x[1], reverse=True)[:5]
        }


if __name__ == "__main__":
    # Run the pipeline as a test
    pipeline = IngestionPipeline()

    # Run for all feeds (you can also filter by category)
    articles = pipeline.run(
        category=None,  # Use None for all categories, or specify: 'intelligence', 'tech_economy', etc.
        save_output=True,
        extract_content=True,  # Extract full article content (required for NLP analysis)
        window_days=DEFAULT_WINDOW_DAYS  # Never-attempted links published in the last 7 days
    )

    # Print summary
    summary = pipeline.get_summary(articles)
    print("\n" + "=" * 80)
    print("INGESTION SUMMARY")
    print("=" * 80)
    print(f"\nTotal articles: {summary['total_articles']}")
    print(f"Extraction success: {summary['extraction_success_rate']}")
    print(f"\nArticles by category:")
    for category, count in summary['by_category'].items():
        print(f"  {category}: {count}")
    print(f"\nTop 5 sources:")
    for source, count in summary['top_sources']:
        print(f"  {source}: {count}")
