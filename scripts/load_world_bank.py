#!/usr/bin/env python3
"""
Load country profiles: World Bank figures, government debt from the IMF.

Fetches key macroeconomic indicators for ~217 countries and upserts them into the
country_profiles table. Debt is from the IMF because the World Bank has it for 70 countries only.
Each figure is the latest the source has, with its own year in figure_years.

Uses tenacity exponential backoff for API resilience.

Usage:
    python scripts/load_world_bank.py
    python scripts/load_world_bank.py --dry-run
"""

import sys
import json
import time
import argparse
from functools import partial
from pathlib import Path
from datetime import datetime

# Add project root to path
project_root = Path(__file__).parent.parent
sys.path.insert(0, str(project_root))

from dotenv import load_dotenv
load_dotenv(project_root / '.env')

import requests
from tenacity import retry, stop_after_attempt, wait_exponential, retry_if_exception_type

from scripts import load_imf_weo
from src.storage.database import DatabaseManager
from src.utils.logger import get_logger

logger = get_logger(__name__)

# World Bank indicator codes → country_profiles columns
WB_INDICATORS = {
    'NY.GDP.MKTP.CD':     'gdp_usd',           # GDP (current US$)
    'NY.GDP.PCAP.CD':     'gdp_per_capita',     # GDP per capita (current US$)
    'NY.GDP.MKTP.KD.ZG':  'gdp_growth',         # GDP growth (annual %)
    'FP.CPI.TOTL.ZG':     'inflation',          # Inflation, consumer prices (annual %)
    'SL.UEM.TOTL.ZS':     'unemployment',        # Unemployment, total (% of labor force)
    'BN.CAB.XOKA.GD.ZS':  'current_account_pct', # Current account balance (% of GDP)
    'IT.NET.USER.ZS':     'internet_access_pct', # Individuals using Internet (%)
    'SP.POP.TOTL':        'population',          # Population, total
}

WB_API_BASE = "https://api.worldbank.org/v2"
YEARS_BACK = 10             # older figures are left out
PER_PAGE = 5000             # one indicator for all economies and years is about 2,900 rows
MIN_COUNTRIES_WITH_GDP = 150    # fewer means a broken download: nothing is saved


@retry(
    stop=stop_after_attempt(5),
    wait=wait_exponential(multiplier=1, min=2, max=30),
    retry=retry_if_exception_type((
        requests.exceptions.ConnectionError,
        requests.exceptions.Timeout,
        requests.exceptions.HTTPError,
    )),
)
def fetch_wb_page(indicator_code: str, page: int, last_year: int) -> tuple:
    """Rows of one page of an indicator, and the number of pages."""
    resp = requests.get(
        f"{WB_API_BASE}/country/all/indicator/{indicator_code}",
        params={
            "format": "json",
            "per_page": PER_PAGE,
            "page": page,
            "date": f"{last_year - YEARS_BACK}:{last_year}",
            "source": 2,                    # World Development Indicators
        },
        timeout=90,
    )
    resp.raise_for_status()
    data = resp.json()
    if len(data) < 2:
        return [], 0
    return data[1] or [], data[0]["pages"]


def latest_figures(rows: list) -> dict:
    """ISO3 -> (value, year) of the most recent year that has a value."""
    latest = {}
    for row in rows:
        iso3, value, year = row.get("countryiso3code"), row.get("value"), int(row["date"])
        if iso3 and value is not None and (iso3 not in latest or year > latest[iso3][1]):
            latest[iso3] = (value, year)
    return latest


def fetch_wb_indicator(indicator_code: str, last_year: int) -> dict:
    """ISO3 -> (value, year) for every economy, all pages."""
    rows, pages = fetch_wb_page(indicator_code, 1, last_year)
    for page in range(2, pages + 1):
        rows += fetch_wb_page(indicator_code, page, last_year)[0]
    return latest_figures(rows)


@retry(
    stop=stop_after_attempt(3),
    wait=wait_exponential(multiplier=1, min=2, max=15),
    retry=retry_if_exception_type((
        requests.exceptions.ConnectionError,
        requests.exceptions.Timeout,
    )),
)
def fetch_country_metadata() -> list:
    """Fetch country metadata (iso3, iso2, name, capital, region, income group)."""
    url = f"{WB_API_BASE}/country/all"
    params = {"format": "json", "per_page": 300}
    resp = requests.get(url, params=params, timeout=30)
    resp.raise_for_status()

    data = resp.json()
    if len(data) < 2:
        return []

    countries = []
    for entry in data[1]:
        # Filter out aggregates (regions, world, etc.)
        if entry.get('region', {}).get('value') == 'Aggregates':
            continue
        countries.append({
            'iso3': entry.get('id', ''),
            'iso2': entry.get('iso2Code', ''),
            'name': entry.get('name', ''),
            'capital': entry.get('capitalCity', ''),
            'region': entry.get('region', {}).get('value', ''),
            'income_group': entry.get('incomeLevel', {}).get('value', ''),
        })
    return countries


def imf_debt() -> dict:
    """ISO3 -> (general government debt in % of GDP, year), up to the year before the IMF
    edition: later years are forecasts."""
    last_year = int(load_imf_weo.fetch_edition()[:4]) - 1
    return latest_figures([
        {"countryiso3code": iso3, "value": value, "date": year}
        for iso3, by_year in load_imf_weo.fetch_weo_indicator('GGXWDG_NGDP').items()
        for year, value in by_year.items() if last_year - YEARS_BACK <= int(year) <= last_year
    ])


def main(argv=None):
    parser = argparse.ArgumentParser(description="Load World Bank country profiles")
    parser.add_argument('--dry-run', action='store_true', help='Fetch but do not save')
    args = parser.parse_args(argv)

    logger.info("=" * 80)
    logger.info("WORLD BANK COUNTRY PROFILES LOADER")
    logger.info("=" * 80)

    # Step 1: Fetch country metadata
    logger.info("\n[STEP 1] Fetching country metadata...")
    countries = fetch_country_metadata()
    logger.info(f"  ✓ {len(countries)} countries found")

    if not countries:
        logger.error("No countries returned from API")
        return 1

    # Build profiles dict keyed by iso3
    profiles = {c['iso3']: {**c, 'figure_years': {}} for c in countries}

    # Step 2: Fetch each indicator
    logger.info(f"\n[STEP 2] Fetching figures...")
    sources = {column: partial(fetch_wb_indicator, code, datetime.now().year) for code, column in WB_INDICATORS.items()}
    sources['debt_to_gdp'] = imf_debt
    for column_name, fetch in sources.items():
        # A failed indicator stops the run: saving would empty that column for every country.
        figures = fetch()
        found = 0
        for iso3, (value, year) in figures.items():
            if iso3 in profiles:
                profiles[iso3][column_name] = value
                profiles[iso3]['figure_years'][column_name] = year
                found += 1
        logger.info(f"  {column_name}: {found} countries")
        time.sleep(0.5)  # Base rate limit between indicators

    with_gdp = sum('gdp_usd' in p for p in profiles.values())
    if with_gdp < MIN_COUNTRIES_WITH_GDP:
        logger.error(f"Only {with_gdp} countries have a GDP figure: incomplete download, nothing saved")
        return 1

    # Step 3: Upsert to database
    if args.dry_run:
        logger.info(f"\n[DRY RUN] Would upsert {len(profiles)} country profiles")
        for iso3, p in list(profiles.items())[:5]:
            logger.info(f"  {iso3}: {p.get('name', '?')} — GDP: ${p.get('gdp_usd', 0):,.0f}, years {p['figure_years']}")
        return 0

    logger.info(f"\n[STEP 3] Upserting {len(profiles)} profiles to database...")
    db = DatabaseManager()

    upsert_sql = """
        INSERT INTO country_profiles (iso3, iso2, name, capital, region, income_group,
            population, gdp_usd, gdp_per_capita, gdp_growth, inflation, unemployment,
            debt_to_gdp, current_account_pct, internet_access_pct, figure_years, last_updated)
        VALUES (%(iso3)s, %(iso2)s, %(name)s, %(capital)s, %(region)s, %(income_group)s,
            %(population)s, %(gdp_usd)s, %(gdp_per_capita)s, %(gdp_growth)s, %(inflation)s,
            %(unemployment)s, %(debt_to_gdp)s, %(current_account_pct)s, %(internet_access_pct)s,
            %(figure_years)s, NOW())
        ON CONFLICT (iso3) DO UPDATE SET
            iso2 = EXCLUDED.iso2,
            name = EXCLUDED.name,
            capital = EXCLUDED.capital,
            region = EXCLUDED.region,
            income_group = EXCLUDED.income_group,
            population = EXCLUDED.population,
            gdp_usd = EXCLUDED.gdp_usd,
            gdp_per_capita = EXCLUDED.gdp_per_capita,
            gdp_growth = EXCLUDED.gdp_growth,
            inflation = EXCLUDED.inflation,
            unemployment = EXCLUDED.unemployment,
            debt_to_gdp = EXCLUDED.debt_to_gdp,
            current_account_pct = EXCLUDED.current_account_pct,
            internet_access_pct = EXCLUDED.internet_access_pct,
            figure_years = EXCLUDED.figure_years,
            data_year = NULL,
            last_updated = NOW()
    """

    columns = ['iso2', 'name', 'capital', 'region', 'income_group', *sources]
    rows = [{'iso3': iso3, 'figure_years': json.dumps(p['figure_years']), **{c: p.get(c) for c in columns}}
            for iso3, p in profiles.items()]
    with db.get_connection() as conn:       # one transaction: an error saves nothing and stops the run
        with conn.cursor() as cur:
            cur.executemany(upsert_sql, rows)
        conn.commit()
    db.close()

    logger.info(f"✓ {len(rows)} country profiles saved, {with_gdp} with a GDP figure")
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
