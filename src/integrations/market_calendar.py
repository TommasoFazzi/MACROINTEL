"""
Market calendar utilities for holiday-aware fetch scheduling.

Weekend skip (weekday >= 5) is handled upstream by fetch scripts.
This module adds NYSE holiday detection on weekdays, enabling:
  - Logging when fetching on a US market holiday
  - Backfill logic that skips weekdays where NYSE was closed

Usage:
    from src.integrations.market_calendar import fetch_mode, is_nyse_open, last_nyse_trading_day, get_market_close_date
"""
from datetime import date, datetime, time as dtime, timedelta, timezone
from typing import List, Optional
from zoneinfo import ZoneInfo

# NYSE closes at 16:00 ET = 21:00 UTC (summer EDT). Using 21:00 UTC as the cutoff:
# any fetch after this hour has access to today's closing data.
_NYSE_CLOSE_UTC = dtime(21, 0)
_NEW_YORK = ZoneInfo('America/New_York')

import pandas_market_calendars as mcal

_NYSE = mcal.get_calendar('NYSE')


def is_nyse_open(target_date: date) -> bool:
    """Return True if NYSE is open on target_date (False for weekends AND US holidays)."""
    schedule = _NYSE.schedule(
        start_date=target_date.strftime('%Y-%m-%d'),
        end_date=target_date.strftime('%Y-%m-%d'),
    )
    return not schedule.empty


def nyse_sessions(start: date, end: date) -> List[date]:
    """NYSE trading days in [start, end], oldest first."""
    schedule = _NYSE.schedule(start_date=start.isoformat(), end_date=end.isoformat())
    return [ts.date() for ts in schedule.index]


def session_is_final(session: date, read_at: Optional[datetime] = None) -> bool:
    """True when a Yahoo daily close of `session` read at `read_at` (default: now) can no longer move.

    Futures reopen at 18:00 in New York and Yahoo keeps writing the new trades into the bar of the
    day until midnight there. Measured on 60 evening runs: read before midnight almost every
    futures close was wrong, read after it none was.
    """
    return (read_at or datetime.now(timezone.utc)).astimezone(_NEW_YORK).date() > session


def last_nyse_trading_day(before: date) -> Optional[date]:
    """
    Return the most recent NYSE trading day strictly before `before`.

    Used as a reference date for equity/commodity indicators when fetching
    on a US market holiday (weekday, NYSE closed).

    Returns None only in pathological cases (e.g. no trading days in last 10 days).
    """
    start = before - timedelta(days=10)
    schedule = _NYSE.schedule(
        start_date=start.strftime('%Y-%m-%d'),
        end_date=(before - timedelta(days=1)).strftime('%Y-%m-%d'),
    )
    if schedule.empty:
        return None
    return schedule.index[-1].date()


def get_market_close_date() -> date:
    """
    Return the date of the most recently closed NYSE session.

    If the current UTC time is past 21:00 (NYSE close + 1h margin) AND today
    is an NYSE trading day, today's closing data is available → return today.
    Otherwise return the last NYSE trading day before today (handles weekends,
    holidays, and fetches that run after midnight UTC).
    """
    now_utc = datetime.now(timezone.utc)
    today = now_utc.date()
    if now_utc.time() >= _NYSE_CLOSE_UTC and is_nyse_open(today):
        return today
    return last_nyse_trading_day(before=today)


def fetch_mode(target_date: date) -> str:
    """
    Classify the fetch mode for a given date:

      'skip'    — Saturday or Sunday (markets globally closed, no fetch)
      'normal'  — weekday, NYSE open
      'holiday' — weekday, NYSE closed (US market holiday)

    Note: yfinance already returns the last available close on holidays via
    ticker.history(period='5d'), so equity/commodity data is still collected
    with acceptable 1-2 day staleness. FRED and FX are unaffected.
    """
    if target_date.weekday() >= 5:
        return 'skip'
    if is_nyse_open(target_date):
        return 'normal'
    return 'holiday'
