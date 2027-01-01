#!/usr/bin/env python3
"""
Replace sanctions_registry with today's OpenSanctions list.

The full OpenSanctions file also holds politicians, their relatives, tender exclusions and
company registers: about 96% of it is not sanctioned. Only entries with a sanction topic are
kept (see v_sanctions_public, migration 055, for what each topic means).

The file (2.6 GB) is read as a stream, nothing is written to disk. The table is replaced in one
transaction, so a name removed from the lists disappears; an incomplete download saves nothing.

Usage:
    python scripts/load_opensanctions.py
    python scripts/load_opensanctions.py --dry-run
"""

import sys
import json
import argparse
from collections import Counter
from pathlib import Path

# Add project root to path
project_root = Path(__file__).parent.parent
sys.path.insert(0, str(project_root))

from dotenv import load_dotenv
load_dotenv(project_root / '.env')

import requests
from psycopg2.extras import execute_values
from tenacity import retry, stop_after_attempt, wait_exponential, retry_if_exception_type

from src.storage.database import DatabaseManager
from src.utils.logger import get_logger

logger = get_logger(__name__)

INDEX_URL = "https://data.opensanctions.org/datasets/latest/default/index.json"
SCHEMAS = {'Person', 'Company', 'Organization', 'LegalEntity', 'PublicBody', 'Vessel', 'Airplane'}
TOPICS = {'sanction', 'sanction.counter', 'sanction.control', 'sanction.linked'}
# The only properties stored: no birth dates, addresses, documents, tax numbers or relatives.
PROPERTIES = ('topics', 'programId', 'position', 'sector', 'type', 'flag', 'imoNumber', 'mmsi', 'sourceUrl')
MIN_SANCTIONED = 40_000     # 53,000 on 2027-01-01; fewer means the source changed its labels


def registry_row(entity: dict):
    """Row of sanctions_registry, or None when the entry has nothing to do with sanctions."""
    properties = entity['properties']
    if entity['schema'] not in SCHEMAS or not TOPICS & set(properties.get('topics', [])):
        return None
    aliases = properties.get('alias', []) + properties.get('weakAlias', [])
    countries = sorted({
        code.upper()
        for field in ('country', 'nationality', 'citizenship', 'jurisdiction')
        for code in properties.get(field, []) if len(code) == 2
    })
    # Company and bank registers used only to enrich an entry say nothing about who sanctions it.
    lists = [d for d in entity.get('datasets', []) if not d.startswith(('ext_', 'ann_'))]
    return (
        entity['id'], entity['caption'], entity['schema'], aliases[:50] or None, countries or None,
        lists[:10] or None,
        json.dumps({name: properties[name] for name in PROPERTIES if name in properties}),
        entity.get('first_seen'), entity.get('last_seen'),
    )


@retry(
    stop=stop_after_attempt(3),
    wait=wait_exponential(multiplier=1, min=5, max=60),
    retry=retry_if_exception_type(requests.exceptions.RequestException),
)
def fetch_rows() -> list:
    """Every entry to keep. Raises when the file is shorter than its index says."""
    index = requests.get(INDEX_URL, timeout=60).json()
    url = next(r['url'] for r in index['resources'] if r['name'] == 'entities.ftm.json')
    rows, lines = [], 0
    with requests.get(url, stream=True, timeout=60) as response:
        response.raise_for_status()
        for line in response.iter_lines(chunk_size=1 << 20):
            lines += 1
            if b'"sanction' in line and (row := registry_row(json.loads(line))):    # cheap test first
                rows.append(row)
    if lines != index['entity_count']:
        raise ValueError(f"Incomplete file: {lines:,} entries of {index['entity_count']:,}")
    return rows


COLUMNS = "id, caption, schema_type, aliases, countries, datasets, properties, first_seen, last_seen"


def replace_registry(conn, rows: list) -> None:
    """The new list is prepared aside: readers wait only for the final copy."""
    with conn.cursor() as cur:
        cur.execute("CREATE TEMP TABLE new_registry (LIKE sanctions_registry INCLUDING DEFAULTS) ON COMMIT DROP")
        execute_values(cur, f"INSERT INTO new_registry ({COLUMNS}) VALUES %s", rows, page_size=1000)
        cur.execute("TRUNCATE sanctions_registry")
        cur.execute("INSERT INTO sanctions_registry SELECT * FROM new_registry")
    conn.commit()


def main(argv=None):
    parser = argparse.ArgumentParser(description="Replace the sanctions registry with today's OpenSanctions list")
    parser.add_argument('--dry-run', action='store_true', help='Count without saving')
    args = parser.parse_args(argv)

    rows = fetch_rows()
    topics = Counter(topic for row in rows for topic in json.loads(row[6])['topics'] if topic in TOPICS)
    logger.info(f"OpenSanctions: {len(rows):,} entries to keep, {dict(topics)}")
    if topics['sanction'] < MIN_SANCTIONED:
        logger.error(f"Only {topics['sanction']:,} sanctioned entries, at least {MIN_SANCTIONED:,} expected: nothing saved")
        return 1
    if args.dry_run:
        logger.info("[DRY RUN] Nothing saved")
        return 0

    db = DatabaseManager()
    with db.get_connection() as conn:
        replace_registry(conn, rows)
    db.close()
    logger.info(f"✓ Sanctions registry replaced: {len(rows):,} entries")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        logger.info("\n\nInterrupted by user")
        sys.exit(130)
    except Exception as e:
        logger.error(f"Unexpected error: {e}", exc_info=True)
        sys.exit(1)
