"""Read Yahoo Finance's calendars (economic releases and IPOs) through yfinance.

Nasdaq's calendar API stopped answering requests from GitHub's runners in December 2026, so the
economic and IPO calendars come from Yahoo, which the price steps already reach every run.
Yahoo sends at most 100 rows a request, so this pages through the results.
"""
from __future__ import annotations

from datetime import date, timedelta

import pandas as pd

PAGE = 100


def _pages(fetch, max_rows: int) -> pd.DataFrame:
    parts = []
    for offset in range(0, max_rows, PAGE):
        df = fetch(offset)
        if df is None or df.empty:
            break
        parts.append(df.reset_index())
        if len(df) < PAGE:
            break
    return pd.concat(parts, ignore_index=True) if parts else pd.DataFrame()


def econ(start: date, end: date, max_rows: int = 3000) -> pd.DataFrame:
    """Economic releases from start to end (both included): Event, Region, Event Time (UTC), For, Actual,
    Expected, Last, Revised."""
    import yfinance as yf
    cal = yf.Calendars()
    last = (end + timedelta(days=1)).isoformat()
    return _pages(lambda o: cal.get_economic_events_calendar(start=start.isoformat(), end=last, limit=PAGE, offset=o, force=True),
                  max_rows)


def ipos(start: date, end: date, max_rows: int = 1000) -> pd.DataFrame:
    """IPOs dated, filed or amended from start to end: Symbol, Company, Exchange, Date, Price, Shares, Action."""
    import yfinance as yf
    cal = yf.Calendars()
    last = (end + timedelta(days=1)).isoformat()
    return _pages(lambda o: cal.get_ipo_info_calendar(start=start.isoformat(), end=last, limit=PAGE, offset=o, force=True),
                  max_rows)
