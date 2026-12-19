"""Build site/earncal.json: the day each company actually reported, for the month calendar on the Earnings page.

The month calendar used to place past reports on the day the stock moved most (build_ratings.py guesses
that from trading volume), which is often not the report day: a busy options-expiry Friday pulled many
stocks onto the wrong date. This file holds real report days instead, from two places:

  * Yahoo Finance's earnings calendar (US listings): report day in New York time, before open or after
    close, and the surprise once results are out. The last 45 days and the next 75.
  * Every company in market.json whose next earnings date has arrived: market.json keeps that date until
    Yahoo moves it to the next quarter, so a date seen on or before its day is the day they reported. This
    covers Canada, Japan, Korea and Taiwan, which Yahoo's calendar leaves out. Saved run to run.

If Yahoo can't be reached the dates already saved are kept. Run after build_market.py, from the repo root:
python scripts/build_earn_cal.py
"""
from __future__ import annotations

import math
import sys
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).resolve().parent))
from safe_io import read_json, write_json  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "site" / "earncal.json"
MARKET = ROOT / "site" / "market.json"
BACK, AHEAD, KEEP = 45, 75, 120
PAGE, MAX_ROWS = 100, 4000
NY = ZoneInfo("America/New_York")
TIMING = {"BMO": "pre", "AMC": "post", "TAS": "mid", "TNS": None}


def log(*a):
    print(*a, file=sys.stderr, flush=True)


def num(v):
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return None if math.isnan(f) else f


def yahoo(start: date, end: date, known: set[str]) -> dict[str, dict]:
    """{ticker|day: row} from Yahoo's US earnings calendar, for tickers on this site."""
    import yfinance as yf
    cal = yf.Calendars()
    out: dict[str, dict] = {}
    for offset in range(0, MAX_ROWS, PAGE):
        df = cal.get_earnings_calendar(start=start.isoformat(), end=(end + timedelta(days=1)).isoformat(),
                                       market_cap=5e8, filter_most_active=False, limit=PAGE, offset=offset, force=True)
        if df is None or df.empty:
            break
        for t, r in df.reset_index().set_index("Symbol").iterrows():
            t = str(t).strip().upper()
            at = r.get("Event Start Date")
            if t not in known or at is None or (isinstance(at, float) and math.isnan(at)):
                continue
            at = at.tz_localize("UTC") if at.tzinfo is None else at
            d = at.tz_convert(NY).date().isoformat()
            row = {"t": t, "d": d}
            w = TIMING.get(str(r.get("Timing") or "").upper())
            if w:
                row["w"] = w
            sp, a, e = num(r.get("Surprise(%)")), num(r.get("Reported EPS")), num(r.get("EPS Estimate"))
            if a is not None:
                row["a"] = round(a, 4)
            if e is not None:
                row["e"] = round(e, 4)
            if sp is not None and a is not None:
                row["sp"] = round(sp, 1)
            out[f"{t}|{d}"] = row
        if len(df) < PAGE:
            break
    return out


def main() -> None:
    today = datetime.now(timezone.utc).date()
    prev = read_json(OUT, {}) or {}
    rows: dict[str, dict] = {f"{r['t']}|{r['d']}": r for r in prev.get("rows", []) if r.get("t") and r.get("d")}
    m = read_json(MARKET, {}) or {}
    stocks = m.get("stocks") or []
    known = {s["t"] for s in stocks if s.get("t")}

    # Dates from market.json that have arrived: those companies reported that day
    seen = 0
    for s in stocks:
        d = s.get("earnings")
        if d and d <= today.isoformat() and not s.get("earnEst"):
            rows.setdefault(f"{s['t']}|{d}", {"t": s["t"], "d": d, "src": "m"})
            seen += 1

    # Yahoo's calendar replaces what it covers in its window, so a moved date doesn't stay behind
    start, end = today - timedelta(days=BACK), today + timedelta(days=AHEAD)
    try:
        y = yahoo(start, end, known)
    except Exception as e:  # noqa: BLE001 - keep the saved dates
        log(f"Yahoo earnings calendar failed, keeping saved dates: {e}")
        y = None
    if y:
        ytk = {r["t"] for r in y.values()}
        rows = {k: r for k, r in rows.items()
                if not (r["t"] in ytk and start.isoformat() <= r["d"] <= end.isoformat() and r.get("src") != "m")}
        for k, r in y.items():
            if k in rows:
                rows[k] = {**rows[k], **r}
                rows[k].pop("src", None)
            else:
                rows[k] = r
        # A Yahoo date for a company replaces a different market.json date in the same week (a late correction)
        for k, r in list(rows.items()):
            if r.get("src") == "m" and r["t"] in ytk:
                d = date.fromisoformat(r["d"])
                if any(x["t"] == r["t"] and abs((date.fromisoformat(x["d"]) - d).days) <= 6 for x in y.values()):
                    rows.pop(k)

    cut = (today - timedelta(days=KEEP)).isoformat()
    keep = sorted((r for r in rows.values() if r["d"] >= cut), key=lambda r: (r["d"], r["t"]))
    write_json(OUT, {"generated": datetime.now(timezone.utc).isoformat(timespec="seconds"), "rows": keep})
    log(f"earncal.json: {len(keep)} report dates ({len(y or {})} from Yahoo, {seen} arrived in market.json)")


if __name__ == "__main__":
    main()
