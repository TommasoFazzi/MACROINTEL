#!/usr/bin/env python3
"""
Load the latest IMF World Economic Outlook (WEO) forecasts into macro_forecasts.

The edition comes from the IMF itself ("World Economic Outlook (October 2026)") and is stored
in `vintage` as "2026-10": readers take MAX(vintage), so the label must sort by date. The IMF
serves only its latest edition; loading it again rewrites the same rows, earlier editions stay.

Indicators:
    NGDP_RPCH   — Real GDP Growth (%)
    PCPIPCH     — Inflation, avg CPI (%)
    LUR         — Unemployment rate (%)
    GGXCNL_NGDP — Govt Net Lending/Borrowing (% GDP, fiscal balance proxy)
    GGXWDG_NGDP — Government Debt (% GDP)
    BCA_NGDPD   — Current Account Balance (% GDP)

Usage:
    python scripts/load_imf_weo.py
    python scripts/load_imf_weo.py --dry-run
"""

import re
import sys
import time
import argparse
from pathlib import Path
from datetime import datetime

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

# IMF WEO API — SDMX format
IMF_WEO_API = "https://www.imf.org/external/datamapper/api/v1"

# Kosovo and West Bank and Gaza: the IMF does not use the codes of country_profiles.
IMF_TO_ISO3 = {"UVK": "XKX", "WBG": "PSE"}

# Key macro indicators to fetch
WEO_INDICATORS = {
    'NGDP_RPCH': {'name': 'Real GDP Growth', 'unit': '%'},
    'PCPIPCH': {'name': 'Inflation (avg CPI)', 'unit': '%'},
    'LUR': {'name': 'Unemployment Rate', 'unit': '%'},
    'GGXWDG_NGDP': {'name': 'Government Debt', 'unit': '% GDP'},
    'BCA_NGDPD': {'name': 'Current Account Balance', 'unit': '% GDP'},
    'GGXCNL_NGDP': {'name': 'Govt Net Lending/Borrowing (fiscal balance)', 'unit': '% GDP'},
}


@retry(
    stop=stop_after_attempt(5),
    wait=wait_exponential(multiplier=1, min=2, max=30),
    retry=retry_if_exception_type((
        requests.exceptions.ConnectionError,
        requests.exceptions.Timeout,
        requests.exceptions.HTTPError,
    )),
)
def fetch_weo_indicator(indicator_code: str) -> dict:
    """Fetch a single WEO indicator for all countries.

    Returns: {iso3: {year: value, ...}, ...}
    """
    url = f"{IMF_WEO_API}/{indicator_code}"
    resp = requests.get(url, timeout=30)
    resp.raise_for_status()
    data = resp.json()

    # IMF API returns: {"values": {"NGDP_RPCH": {"USA": {"2023": "2.5", ...}, ...}}}
    values = data.get("values", {}).get(indicator_code, {})
    return {IMF_TO_ISO3.get(code, code): by_year for code, by_year in values.items()}


def fetch_edition() -> str:
    """Edition served by the IMF, as "YYYY-MM"."""
    resp = requests.get(f"{IMF_WEO_API}/indicators", timeout=30)
    resp.raise_for_status()
    source = resp.json()["indicators"]["NGDP_RPCH"]["source"]
    match = re.search(r"\((\w+ \d{4})\)", source)
    if not match:
        raise ValueError(f"IMF edition not found in {source!r}")
    return datetime.strptime(match.group(1), "%B %Y").strftime("%Y-%m")


def forecast_rows(indicator_code: str, country_data: dict, edition: str) -> list:
    """Rows from 6 years before the edition to 5 years after. Zero is a value, not a missing one."""
    meta, edition_year = WEO_INDICATORS[indicator_code], int(edition[:4])
    return [
        (iso3.upper(), indicator_code, meta["name"], int(year), float(value), meta["unit"], edition)
        for iso3, by_year in country_data.items() if len(iso3) == 3
        for year, value in by_year.items()
        if value not in (None, "") and edition_year - 6 <= int(year) <= edition_year + 5
    ]


INSERT_SQL = """
    INSERT INTO macro_forecasts (iso3, indicator_code, indicator_name, year, value, unit, vintage)
    VALUES %s
    ON CONFLICT (iso3, indicator_code, year, vintage) DO UPDATE SET
        value = EXCLUDED.value,
        indicator_name = EXCLUDED.indicator_name,
        last_updated = NOW()
"""


def main(argv=None):
    parser = argparse.ArgumentParser(description="Load IMF WEO macro forecasts")
    parser.add_argument('--dry-run', action='store_true', help='Preview without saving')
    args = parser.parse_args(argv)

    edition = fetch_edition()
    logger.info(f"IMF World Economic Outlook, edition {edition}")
    rows = []
    for indicator_code, meta in WEO_INDICATORS.items():
        # A failed indicator stops the run: an edition is saved whole or not at all.
        new = forecast_rows(indicator_code, fetch_weo_indicator(indicator_code), edition)
        logger.info(f"  {indicator_code} ({meta['name']}): {len(new)} values")
        if not new:
            logger.error(f"No values for {indicator_code}: nothing saved")
            return 1
        rows += new
        time.sleep(0.5)  # Rate limiting between indicators

    if args.dry_run:
        logger.info(f"[DRY RUN] {len(rows)} values, not saved")
        return 0

    db = DatabaseManager()
    with db.get_connection() as conn:
        with conn.cursor() as cur:
            execute_values(cur, INSERT_SQL, rows, page_size=1000)
        conn.commit()
    db.close()
    logger.info(f"✓ {len(rows)} values saved, edition {edition}")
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
