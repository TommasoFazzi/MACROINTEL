#!/usr/bin/env python3
"""
Load UCDP GED conflict events from the UCDP API into conflict_events.

Two kinds of data (https://ucdp.uu.se/apidocs/, Candidate codebook v1.5):
  - Stable: verified, once a year. 26.1 covers 1989 to 2025.
  - Candidate: provisional, for the time after it. Published versions are either cumulative from
    January (`26.01.26.09` = January-September, at 3, 6, 9 and 12 months) or one month only
    (`26.0.10` = October; an event can appear in two consecutive months).

Without options the script finds the published candidate versions by itself, loads them and
removes the provisional events that UCDP has withdrawn. It runs every month (reference_data.yml).

Usage:
    python scripts/load_ucdp.py                               # update, see above
    python scripts/load_ucdp.py --dry-run                     # the same, without saving
    python scripts/load_ucdp.py --version 26.0.10             # one version, nothing removed
    python scripts/load_ucdp.py --version 26.1                # stable release, about 420 requests

When a new annual version comes out the update says so in the run summary: change
STABLE_LAST_YEAR, then load it with --version.

Unknown parameters are silently ignored by the UCDP API, not rejected.
"""

import re
import sys
import time
import argparse
from pathlib import Path
from datetime import date

# Add project root to path
project_root = Path(__file__).parent.parent
sys.path.insert(0, str(project_root))

from dotenv import load_dotenv
load_dotenv(project_root / '.env')

import os
import requests
from psycopg2.extras import execute_values
from tenacity import retry, stop_after_attempt, wait_exponential, retry_if_exception_type

from src.storage.database import DatabaseManager
from src.utils.logger import get_logger
from src.utils.run_summary import report_run_warning

logger = get_logger(__name__)

UCDP_API_BASE = "https://ucdpapi.pcr.uu.se/api/gedevents/"
STABLE_LAST_YEAR = 2025     # last year of the stable release loaded, 26.1
# Stable `26.1`, monthly `26.0.8`, cumulative `26.01.26.06`.
VERSION_RE = re.compile(r"^\d{2}\.1$|^\d{2}\.0\.\d{1,2}$|^\d{2}\.01\.\d{2}\.\d{2}$")
SOURCE_STABLE, SOURCE_CANDIDATE = "UCDP_GED", "UCDP_GED_CANDIDATE"


def _get_headers() -> dict:
    """Build request headers. UCDP now requires an API token (free registration).
    Set UCDP_API_TOKEN in .env — obtain at: https://ucdp.uu.se/apidocs/
    """
    token = os.environ.get("UCDP_API_TOKEN", "").strip()
    if not token:
        raise EnvironmentError(
            "UCDP_API_TOKEN not set. Register at https://ucdp.uu.se/apidocs/ "
            "and add UCDP_API_TOKEN=<your_token> to .env"
        )
    return {"x-ucdp-access-token": token}


@retry(
    stop=stop_after_attempt(5),
    wait=wait_exponential(multiplier=1, min=2, max=60),
    retry=retry_if_exception_type(requests.exceptions.RequestException),
)
def _get(url: str, **params):
    """Parsed answer, or None when the version is not published (400 or 404)."""
    response = requests.get(url, params=params, headers=_get_headers(), timeout=60)
    if response.status_code in (400, 404):
        return None
    if response.status_code == 429:
        logger.warning("UCDP rate limit (5,000 requests a day): waiting one minute")
        time.sleep(60)
    response.raise_for_status()
    return response.json()      # under load the API can answer 200 without JSON: tried again


def published(version: str) -> bool:
    return _get(UCDP_API_BASE + version, pagesize=1) is not None


def candidate_versions(today: date) -> list:
    """Published versions for the time after the stable release: in each year the longest
    cumulative one, then the single months after it."""
    versions = []
    for year in range(STABLE_LAST_YEAR + 1, today.year + 1):
        yy = f"{year % 100:02d}"
        covered = next((m for m in (12, 9, 6, 3) if published(f"{yy}.01.{yy}.{m:02d}")), 0)
        if covered:
            versions.append(f"{yy}.01.{yy}.{covered:02d}")
        for month in range(covered + 1, 13):
            if not published(f"{yy}.0.{month}"):
                break
            versions.append(f"{yy}.0.{month}")
    return versions


def fetch_pages(version: str):
    """Rows of conflict_events, page by page. Raises at the end when some are missing."""
    source = SOURCE_STABLE if version.endswith('.1') and version.count('.') == 1 else SOURCE_CANDIDATE
    page, count = _get(UCDP_API_BASE + version, pagesize=1000), 0
    if page is None:
        raise ValueError(f"UCDP {version} is not published")
    while True:
        count += len(page["Result"])
        yield [transform_event(raw, source) for raw in page["Result"]]
        if not page.get("NextPageUrl"):
            break
        time.sleep(0.3)
        page = _get(page["NextPageUrl"])
    if count != page["TotalCount"]:
        raise ValueError(f"UCDP {version}: {count:,} events of {page['TotalCount']:,}")
    logger.info(f"  {version}: {count:,} events")


def transform_event(raw: dict, source: str) -> dict:
    """Transform UCDP API event to conflict_events row.

    'source' records the dataset vintage ('UCDP_GED' stable vs
    'UCDP_GED_CANDIDATE' provisional) so downstream consumers can tell verified
    rows from provisional ones — provisional fatality counts get revised.
    """
    return {
        'source': source,
        'event_date': raw.get('date_start'),
        'event_type': str(raw.get('type_of_violence', '')),
        'country': raw.get('country'),
        'location': raw.get('where_description', raw.get('adm_1', '')),
        'latitude': raw.get('latitude'),
        'longitude': raw.get('longitude'),
        'actor1': raw.get('side_a'),
        'actor2': raw.get('side_b', ''),
        'fatalities': raw.get('best'),
        'fatalities_low': raw.get('low'),
        'fatalities_high': raw.get('high'),
        'notes': '; '.join(filter(None, [
            raw.get('source_article', ''),
            raw.get('source_office', ''),
        ])),
        'data_source_id': str(raw.get('id', '')),
    }


UPSERT_SQL = """
    INSERT INTO conflict_events (event_date, event_type, country, location, geom,
        actor1, actor2, fatalities, fatalities_low, fatalities_high, notes,
        source, data_source_id)
    VALUES %s
    ON CONFLICT (data_source_id) DO UPDATE SET
        event_date = EXCLUDED.event_date,
        event_type = EXCLUDED.event_type,
        country = EXCLUDED.country,
        location = EXCLUDED.location,
        geom = EXCLUDED.geom,
        actor1 = EXCLUDED.actor1,
        actor2 = EXCLUDED.actor2,
        fatalities = EXCLUDED.fatalities,
        fatalities_low = EXCLUDED.fatalities_low,
        fatalities_high = EXCLUDED.fatalities_high,
        notes = EXCLUDED.notes,
        source = EXCLUDED.source
"""
ROW_TEMPLATE = """(%(event_date)s, %(event_type)s, %(country)s, %(location)s,
    CASE WHEN %(latitude)s IS NOT NULL AND %(longitude)s IS NOT NULL
         THEN ST_SetSRID(ST_Point(%(longitude)s, %(latitude)s), 4326) END,
    %(actor1)s, %(actor2)s, %(fatalities)s, %(fatalities_low)s, %(fatalities_high)s,
    %(notes)s, %(source)s, %(data_source_id)s)"""


def remove_withdrawn(cur, events: list) -> int:
    """Delete the provisional events that are in no published version any more."""
    cur.execute("SELECT max(event_date) FROM conflict_events WHERE source = %s", (SOURCE_CANDIDATE,))
    latest = cur.fetchone()[0]
    newest = max(e['event_date'] for e in events)[:10]
    if latest and newest < latest.isoformat():
        raise ValueError(f"UCDP data end on {newest}, the table on {latest}: a version is missing, nothing saved")
    cur.execute(
        "DELETE FROM conflict_events WHERE source = %s AND NOT data_source_id = ANY(%s)",
        (SOURCE_CANDIDATE, [e['data_source_id'] for e in events]),
    )
    return cur.rowcount


def update_candidates(dry_run: bool) -> int:
    """Load every version after the stable release and drop withdrawn events, in one transaction."""
    today = date.today()
    versions = candidate_versions(today)
    logger.info(f"UCDP candidate versions: {', '.join(versions) or 'none'}")
    if not versions:
        logger.error("No candidate version found: nothing saved")
        return 1
    next_stable = f"{(STABLE_LAST_YEAR + 2) % 100:02d}.1"
    if published(next_stable):
        report_run_warning("UCDP", f"new annual version {next_stable}: update STABLE_LAST_YEAR in scripts/load_ucdp.py and load it")
    # By id: an event can be in two months, the later version wins.
    events = list({e['data_source_id']: e for v in versions for page in fetch_pages(v) for e in page}.values())
    if dry_run:
        logger.info(f"[DRY RUN] {len(events):,} events, not saved")
        return 0
    db = DatabaseManager()
    with db.get_connection() as conn:
        with conn.cursor() as cur:
            execute_values(cur, UPSERT_SQL, events, template=ROW_TEMPLATE, page_size=1000)
            removed = remove_withdrawn(cur, events)
        conn.commit()
    db.close()
    logger.info(f"✓ {len(events):,} provisional events saved, {removed:,} withdrawn by UCDP removed")
    return 0


def load_version(version: str, dry_run: bool) -> int:
    """Load one version, page by page: the stable one is too large to hold in memory."""
    db, count = None if dry_run else DatabaseManager(), 0
    for page in fetch_pages(version):
        if db:
            with db.get_connection() as conn:
                with conn.cursor() as cur:
                    execute_values(cur, UPSERT_SQL, page, template=ROW_TEMPLATE, page_size=1000)
                conn.commit()
        count += len(page)
    if db:
        db.close()
    logger.info(f"{'[DRY RUN] not saved' if dry_run else '✓ saved'}: {count:,} events of {version}")
    return 0


def main(argv=None):
    parser = argparse.ArgumentParser(description="Load UCDP GED conflict events")
    parser.add_argument('--dry-run', action='store_true', help='Download and count without saving')
    parser.add_argument('--version', metavar='VER', help='Load only this version, e.g. 26.0.10 or 26.1')
    args = parser.parse_args(argv)
    if not args.version:
        return update_candidates(args.dry_run)
    if not VERSION_RE.match(args.version):
        parser.error(f"invalid --version {args.version!r} (expected e.g. 26.1, 26.0.7 or 26.01.26.06)")
    return load_version(args.version, args.dry_run)


if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        logger.info("\n\nInterrupted by user")
        sys.exit(130)
    except Exception as e:
        logger.error(f"Unexpected error: {e}", exc_info=True)
        sys.exit(1)
