#!/usr/bin/env python3
"""
Recover the articles of a pipeline outage from publisher archives.

RSS feeds expose only their newest entries, so after an outage the daily run
recovers a few days at best. This script reads what publishers keep online
(paged WordPress feeds, WordPress REST API, sitemaps, dated archive pages) and
sends the articles through the normal steps: blocklist, link dedup, extraction,
NLP + relevance filter, database load.

Usage (dates are inclusive, UTC):
    python scripts/backfill_outage.py articles --from 2026-12-04 --to 2026-12-10 --list-only
    python scripts/backfill_outage.py articles --from 2026-12-04 --to 2026-12-10
    python scripts/backfill_outage.py narratives --from 2026-12-05 --to 2026-12-24

`narratives` replays storyline formation one day at a time with that day's clock.
Run it before the next daily pipeline run: with the wall clock, the time penalty
(0.05/day) stops new articles from matching any storyline older than the outage.

Both commands can be re-run: links are recorded after each batch is loaded, and
articles already in a storyline are skipped.
"""

import argparse
import asyncio
import csv
import html
import io
import json
import re
import subprocess
import sys
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Callable, Dict, List, Optional, Tuple

project_root = Path(__file__).parent.parent
sys.path.insert(0, str(project_root))

from dotenv import load_dotenv
load_dotenv(project_root / '.env')

import feedparser
from curl_cffi import requests as curl

from src.ingestion.feed_parser import FeedParser
from src.utils.logger import get_logger

logger = get_logger(__name__)

BATCH_SIZE = 300
MIN_EXTRACTED_SHARE = 0.5  # below this a batch counts as failed (healthy batches: above 0.9)
MAX_PAGES = 40
REPLAY_HOUR_UTC = 8  # the daily run clusters around 07:20 UTC

# WordPress feeds that answer ?paged=N (feed name in feeds.yaml)
PAGED_FEEDS = [
    'ASEAN Beat - The Diplomat', 'Asia Times', 'Bellingcat', 'Breaking Defense', 'CEPA',
    'CyberScoop', 'Diálogo Américas', 'European Council on Foreign Relations',
    'Semiconductor Engineering', 'Times of Israel', 'War on the Rocks',
]
WP_REST = {'SpaceNews': 'https://spacenews.com', 'The War Zone': 'https://www.twz.com'}
KOMMERSANT_RUBRICS = {
    'Kommersant - World': 5, 'Kommersant - Politics': 2, 'Kommersant - Economics': 3,
}
OILPRICE_SECTIONS = [
    'Latest-Energy-News/World-News', 'Energy/Energy-General', 'Energy/Crude-Oil',
    'Energy/Natural-Gas', 'Geopolitics/International', 'Geopolitics/Middle-East',
]
ALJAZEERA_SECTIONS = ('/news/', '/economy/', '/opinions/', '/features/')

Item = Dict
Window = Tuple[datetime, datetime]


def fetch(url: str, attempts: int = 3) -> str:
    """GET with a browser TLS fingerprint. Returns '' after the last failed attempt."""
    for attempt in range(1, attempts + 1):
        try:
            response = curl.get(url, impersonate='chrome', timeout=25)
            if response.status_code == 200:
                return response.text
            error = f"HTTP {response.status_code}"
        except Exception as e:
            error = type(e).__name__
        time.sleep(2 * attempt)
    logger.warning(f"fetch failed ({error}): {url}")
    return ''


def make_item(source: str, link: str, title: str, published: Optional[datetime], summary: str = '',
              date_from_page: bool = False) -> Item:
    """Same shape as FeedParser._extract_article_data. `published` is naive UTC."""
    return {
        'title': html.unescape(title).strip(), 'link': link, 'published': published, 'summary': summary,
        'source': source, 'authors': [], 'tags': [], 'fetched_at': datetime.now(),
        'date_from_page': date_from_page,
    }


def days_of(window: Window) -> List[date]:
    first, last = window[0].date(), window[1].date()
    return [first + timedelta(days=i) for i in range((last - first).days + 1)]


def title_from_slug(url: str) -> str:
    slug = re.sub(r'/\d+/?$', '', url).rstrip('/').rsplit('/', 1)[-1]  # Defense One: .../slug/417984/
    return slug.replace('-', ' ').capitalize()


# ---------------------------------------------------------------------------
# Collectors: each returns items; run() applies the window
# ---------------------------------------------------------------------------

def collect_paged_feed(parser: FeedParser, name: str, url: str, window: Window) -> List[Item]:
    items, seen = [], set()
    for page in range(1, MAX_PAGES + 1):
        sep = '&' if '?' in url else '?'
        entries = feedparser.parse(fetch(url if page == 1 else f"{url}{sep}paged={page}")).entries
        batch = [a for a in (parser._extract_article_data(e, name) for e in entries) if a]
        fresh = [a for a in batch if a['link'] not in seen]
        if not fresh:
            break
        seen.update(a['link'] for a in fresh)
        items.extend(fresh)
        dates = [a['published'] for a in fresh if a['published']]
        if dates and max(dates) < window[0]:
            break
        time.sleep(0.5)
    return items


def collect_wp_rest(name: str, base: str, window: Window) -> List[Item]:
    items = []
    for page in range(1, MAX_PAGES + 1):
        body = fetch(f"{base}/wp-json/wp/v2/posts?after={window[0].isoformat()}&before={window[1].isoformat()}"
                     f"&per_page=100&page={page}&_fields=link,date_gmt,title,excerpt", attempts=2)
        posts = json.loads(body) if body else []
        items.extend(make_item(name, p['link'], p['title']['rendered'], datetime.fromisoformat(p['date_gmt']),
                               p.get('excerpt', {}).get('rendered', '')) for p in posts)
        if len(posts) < 100:
            break
    return items


def collect_aljazeera(window: Window) -> List[Item]:
    items = []
    for day in days_of(window):
        body = fetch(f"https://www.aljazeera.com/sitemap.xml?yyyy={day:%Y}&mm={day:%m}&dd={day:%d}")
        for link, lastmod in re.findall(r'<url><loc>([^<]+)</loc><lastmod>([^<]+)</lastmod>', body):
            path = link.removeprefix('https://www.aljazeera.com')
            if not path.startswith(ALJAZEERA_SECTIONS) or '/liveblog/' in path:
                continue
            modified = datetime.fromisoformat(lastmod).astimezone(timezone.utc).replace(tzinfo=None)
            published = modified if modified.date() == day else datetime(day.year, day.month, day.day, 12)
            # The RSS feed appends this parameter: keep it so link dedup matches
            items.append(make_item('Al Jazeera English', f"{link}?traffic_source=rss", title_from_slug(link), published))
    return items


def collect_kommersant(window: Window) -> List[Item]:
    """Each archive page holds the last 20 items of a section for that day (no paging without JS)."""
    items = []
    for day in days_of(window):
        for source, rubric in KOMMERSANT_RUBRICS.items():
            body = fetch(f"https://www.kommersant.ru/archive/rubric/{rubric}/day/{day.isoformat()}")
            for block in body.split('rubric_lenta__item js-article')[1:]:
                doc = re.search(r'data-article-docsid="(\d+)"', block)
                title = re.search(r'data-article-title="([^"]*)"', block)
                stamp = re.search(r'(\d\d\.\d\d\.\d{4}, \d\d:\d\d)', block)
                if doc and title and stamp:
                    moscow = datetime.strptime(stamp.group(1), '%d.%m.%Y, %H:%M')
                    items.append(make_item(source, f"https://www.kommersant.ru/doc/{doc.group(1)}",
                                           title.group(1), moscow - timedelta(hours=3)))
            time.sleep(1.0)  # drops connections under parallel requests
    return items


def collect_oilprice(window: Window) -> List[Item]:
    pattern = re.compile(
        r'categoryArticle__content">\s*<a href="([^"]+)">\s*<h2[^>]*>(.*?)</h2>.*?'
        r'categoryArticle__meta">\s*(\w{3} \d\d, \d{4} at \d\d:\d\d).*?categoryArticle__excerpt">(.*?)</p>', re.S)
    items = []
    for section in OILPRICE_SECTIONS:
        for page in range(1, MAX_PAGES + 1):
            body = fetch(f"https://oilprice.com/{section}/Page-{page}.html")
            found = [make_item('OilPrice', link, title, datetime.strptime(stamp, '%b %d, %Y at %H:%M') + timedelta(hours=6),
                               summary) for link, title, stamp, summary in pattern.findall(body)]
            items.extend(found)
            if not found or max(i['published'] for i in found) < window[0]:
                break
            time.sleep(0.5)
    return items


def collect_bleepingcomputer(window: Window) -> List[Item]:
    pattern = re.compile(r'<h4><a href="(https://www\.bleepingcomputer\.com/news/[^"]+)">(.*?)</a></h4>\s*<p>(.*?)</p>'
                         r'.*?bc_news_date">([^<]+)</li>\s*<li class="bc_news_time">([^<]+)</li>', re.S)
    items = []
    for page in range(1, MAX_PAGES + 1):
        found = [make_item('BleepingComputer', link, title,
                           datetime.strptime(f"{day.strip()} {clock.strip()}", '%B %d, %Y %I:%M %p') + timedelta(hours=5),
                           summary)
                 for link, title, summary, day, clock in
                 pattern.findall(fetch("https://www.bleepingcomputer.com/news/" + (f"page/{page}/" if page > 1 else "")))]
        items.extend(found)
        if not found or max(i['published'] for i in found) < window[0]:
            break
        time.sleep(0.5)
    return items


def collect_middleeasteye(window: Window) -> List[Item]:
    """The listing has no dates: the page date, read at extraction, decides."""
    links: Dict[str, None] = {}
    pages_back = (datetime.now() - window[0]).days * 2 + 2
    for page in range(min(pages_back, MAX_PAGES)):
        body = fetch(f"https://www.middleeasteye.net/news?page={page}")
        links.update(dict.fromkeys(re.findall(r'href="(/(?:news|opinion|explainers)/[a-z0-9-]{20,})"', body)))
        time.sleep(0.5)
    return [make_item('Middle East Eye', f"https://www.middleeasteye.net{p}", title_from_slug(p), None,
                      date_from_page=True) for p in links]


def collect_defenseone(window: Window) -> List[Item]:
    body = fetch('https://www.defenseone.com/sitemap-posts.xml')
    return [make_item('Defense One - All Content', link, title_from_slug(link),
                      datetime.fromisoformat(day) + timedelta(hours=12))
            for link, day in re.findall(r'<loc>([^<]+)</loc>\s*<lastmod>(\d{4}-\d\d-\d\d)', body)
            if re.search(r'/20\d\d/\d\d/', link)]


def collect_isw(window: Window) -> List[Item]:
    """ISW daily assessments have predictable URLs. A missing day is a 404 and is dropped at extraction."""
    series = {
        'ISW - Ukraine Conflict': ('russia-ukraine/russian-offensive-campaign-assessment', 'Russian Offensive Campaign Assessment'),
        'ISW - Iran Update': ('middle-east/iran-update', 'Iran Update'),
    }
    return [make_item(source, f"https://understandingwar.org/research/{slug}-{day:%B}-{day.day}-{day.year}/".lower(),
                      f"{title}, {day:%B} {day.day}, {day.year}", datetime(day.year, day.month, day.day, 23))
            for source, (slug, title) in series.items() for day in days_of(window)]


def collect_crs(window: Window) -> List[Item]:
    rows = csv.DictReader(io.StringIO(fetch('https://www.everycrsreport.com/reports.csv')))
    return [make_item('EveryCRSReport - Congressional Research',
                      f"https://www.everycrsreport.com/reports/{r['number']}.html", r['title'],
                      datetime.fromisoformat(r['latestPubDate']) + timedelta(hours=5))
            for r in rows if r['latestPubDate'] >= window[0].date().isoformat()]


def collect(window: Window, feeds: Dict[str, Dict], parser: FeedParser) -> List[Item]:
    """Run every collector plus the current feeds; attach the feeds.yaml category; keep the window."""
    crs_name = next((n for n in feeds if n.startswith('EveryCRSReport')), None)
    jobs: Dict[str, Callable[[], List[Item]]] = {
        'Al Jazeera': lambda: collect_aljazeera(window),
        'Kommersant': lambda: collect_kommersant(window),
        'OilPrice': lambda: collect_oilprice(window),
        'BleepingComputer': lambda: collect_bleepingcomputer(window),
        'Middle East Eye': lambda: collect_middleeasteye(window),
        'Defense One': lambda: collect_defenseone(window),
        'ISW': lambda: collect_isw(window),
        'CRS': lambda: [{**i, 'source': crs_name} for i in collect_crs(window)],
        'current feeds': lambda: [a for a in asyncio.run(parser._parse_all_feeds_async()) if not a.get('scraped')],
    }
    jobs.update({n: (lambda n=n: collect_paged_feed(parser, n, feeds[n]['url'], window)) for n in PAGED_FEEDS if n in feeds})
    jobs.update({n: (lambda n=n, b=b: collect_wp_rest(n, b, window)) for n, b in WP_REST.items() if n in feeds})

    items: Dict[str, Item] = {}
    with ThreadPoolExecutor(max_workers=8) as pool:
        futures = {name: pool.submit(job) for name, job in jobs.items()}
        for name, future in futures.items():
            try:
                found = future.result()
            except Exception as e:  # one publisher changing its page must not stop the others
                logger.error(f"Collector {name} failed: {type(e).__name__}: {e}")
                continue
            kept = [i for i in found if i['link'] and i['source'] in feeds
                    and (i.get('date_from_page') or (i['published'] and window[0] <= i['published'] <= window[1]))]
            logger.info(f"Collector {name}: {len(found)} found, {len(kept)} in window")
            for i in kept:
                feed = feeds[i['source']]
                items.setdefault(i['link'], {**i, 'category': feed.get('category'), 'subcategory': feed.get('subcategory')})
    return sorted(items.values(), key=lambda i: i['published'] or window[1])


# ---------------------------------------------------------------------------
# Commands
# ---------------------------------------------------------------------------

def settle_page_metadata(article: Item, window: Window) -> bool:
    """Use the page's own title and date where the archive gave none. False = drop the article."""
    page = article.get('full_content') or {}
    if article['source'].startswith('ISW') and not page:
        return False  # no assessment that day
    if article['title'] == title_from_slug(article['link'].split('?')[0]) and page.get('title'):
        article['title'] = page['title']
    if article.pop('date_from_page', False):
        try:
            article['published'] = datetime.fromisoformat(str(page.get('date'))[:10]) + timedelta(hours=12)
        except ValueError:
            return False
    return window[0] <= article['published'] <= window[1]


def run_step(command: List[str]) -> None:
    logger.info(f"$ {' '.join(command)}")
    subprocess.run([sys.executable, *command], cwd=project_root, check=True)


def newest(pattern: str) -> Path:
    return max((project_root / 'data').glob(pattern), key=lambda p: p.stat().st_mtime)


def forget_failed_run(db, links: List[str], run: Window) -> None:
    """Undo what a faulty recovery run left behind, so that this one retries it.

    Only for `links`, and only rows written during `run` (UTC): articles saved without an
    extracted page (extraction_method IS NULL, i.e. the feed summary instead of the text)
    and attempted links that never became an article.
    """
    with db.get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute("DELETE FROM articles WHERE link = ANY(%s) AND extraction_method IS NULL "
                        "AND created_at BETWEEN %s AND %s", (links, *run))
            articles = cur.rowcount
            cur.execute("DELETE FROM ingestion_seen_links s WHERE link = ANY(%s) "
                        "AND first_seen_at BETWEEN %s AND %s "
                        "AND NOT EXISTS (SELECT 1 FROM articles a WHERE a.link = s.link)", (links, *run))
            logger.info(f"Redo: removed {articles} summary-only articles and {cur.rowcount} attempted links")


def run_articles(window: Window, list_only: bool, limit: Optional[int], redo: Optional[Window] = None) -> int:
    from src.ingestion.pipeline import IngestionPipeline, _is_off_topic, _load_romania_source_names

    parser = FeedParser(str(project_root / 'config/feeds.yaml'))
    # The Romania vertical is being retired: do not recover it (CEPA and OSW are regional, they stay)
    romania = _load_romania_source_names()
    feeds = {f['name']: f for f in parser.feeds_config if f['name'] not in romania}
    parser.feeds_config = list(feeds.values())

    items = [i for i in collect(window, feeds, parser) if not _is_off_topic(i['title'])]
    logger.info(f"Collected {len(items)} candidate articles")
    for source, n in Counter(i['source'] for i in items).most_common():
        logger.info(f"  {n:5d}  {source}")
    if list_only:
        return 0

    pipeline = IngestionPipeline(str(project_root / 'config/feeds.yaml'), str(project_root / 'data'))
    db = pipeline._get_db()
    if redo:
        forget_failed_run(db, [i['link'] for i in items], redo)
    attempted = db.get_attempted_links([i['link'] for i in items])
    todo = [i for i in items if i['link'] not in attempted][:limit]
    logger.info(f"{len(todo)} to process ({len(attempted)} links already attempted)")

    failed_batches = 0
    for start in range(0, len(todo), BATCH_SIZE):
        batch = todo[start:start + BATCH_SIZE]
        logger.info(f"=== Batch {start // BATCH_SIZE + 1}/{-(-len(todo) // BATCH_SIZE)} ===")
        extracted = asyncio.run(pipeline.content_extractor._extract_batch_async(batch))
        # A failed page is left out: saved from its feed summary, it would never be retried
        fetched = [a for a in extracted if a.get('extraction_success')]
        if len(fetched) < len(batch) * MIN_EXTRACTED_SHARE:
            failed_batches += 1
            logger.error(f"Only {len(fetched)}/{len(batch)} pages extracted: something is broken, see above")
        kept = [a for a in fetched if settle_page_metadata(a, window)]
        logger.info(f"{len(fetched)}/{len(batch)} pages extracted, {len(kept)} kept after page date check")
        try:
            if kept:
                raw = pipeline._save_output(kept)
                run_step(['scripts/process_nlp.py', '--input', str(raw)])
                run_step(['scripts/load_to_database.py', str(newest('articles_nlp_*.json'))])
            # Not the dropped ones: a page outside this window belongs to another window's run
            db.record_seen_links(kept)
        except subprocess.CalledProcessError as e:
            failed_batches += 1
            logger.error(f"Batch failed, its links stay unrecorded and a re-run retries them: {e}")
    logger.info(f"Done: {len(todo)} links processed, {failed_batches} failed batches")
    return 1 if failed_batches else 0


def run_narratives(window: Window) -> int:
    from src.nlp.narrative_processor import NarrativeProcessor
    from src.storage.database import DatabaseManager

    db = DatabaseManager()
    db.refresh_entity_idf()
    processor = NarrativeProcessor(db_manager=db)
    for day in days_of(window):
        as_of = datetime(day.year, day.month, day.day, REPLAY_HOUR_UTC, tzinfo=timezone.utc)
        if as_of > datetime.now(timezone.utc):
            break
        stats = processor.process_daily_batch(days=1, as_of=as_of)
        logger.info(f"{day}: {stats['articles_loaded']} articles, {stats['events_matched']} matched, "
                    f"{stats['new_storylines']} new storylines, decay {stats['decay_stats']}")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('command', choices=['articles', 'narratives'])
    parser.add_argument('--from', dest='start', type=date.fromisoformat, required=True, help='First day (YYYY-MM-DD)')
    parser.add_argument('--to', dest='end', type=date.fromisoformat, required=True, help='Last day (YYYY-MM-DD)')
    parser.add_argument('--list-only', action='store_true', help='Only count what the archives offer')
    parser.add_argument('--redo-run', nargs=2, type=datetime.fromisoformat, metavar=('START', 'END'),
                        help='Retry what a faulty run between these UTC times (YYYY-MM-DDTHH:MM) saved badly')
    parser.add_argument('--limit', type=int, help='Process at most N articles')
    args = parser.parse_args()
    if args.end < args.start:
        parser.error('--to is before --from')
    window = (datetime.combine(args.start, datetime.min.time()),
              datetime.combine(args.end, datetime.max.time()).replace(microsecond=0))
    if args.command == 'narratives':
        return run_narratives(window)
    redo = tuple(t.replace(tzinfo=timezone.utc) for t in args.redo_run) if args.redo_run else None
    return run_articles(window, args.list_only, args.limit, redo)


if __name__ == '__main__':
    sys.exit(main())
