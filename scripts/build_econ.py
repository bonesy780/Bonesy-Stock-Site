"""Build site/econ.json: the economic calendar for the past week and the next two weeks.

Central bank rate decisions (the Fed, Bank of Canada, Bank of Japan, ECB and others), inflation, jobs,
GDP, retail sales, factory surveys and the like, with the forecast (consensus) where there is one, the
previous reading and, once out, the actual figure. From Yahoo Finance's economic calendar, kept to the
economies that move this site's markets. Events that tend to move markets most are flagged `key`.
(Until December 2026 this came from Nasdaq's calendar, which stopped answering GitHub's runners.)

Every run calls this, but it only asks Yahoo again for the whole window every 3 hours; in between it
refreshes yesterday to tomorrow, which is when actual figures come out. If Yahoo can't be reached the last
file is kept. Run from the repo root: python scripts/build_econ.py
"""
from __future__ import annotations

import math
import re
import sys
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from safe_io import read_json, write_json  # noqa: E402
from yahoo_cal import econ as yahoo_econ  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "site" / "econ.json"
SOURCE = "yahoo"
BACK, AHEAD = 7, 14
FULL_EVERY = 3 * 3600

# Yahoo's country codes -> [code, flag]
COUNTRIES = {
    "US": ["US", "🇺🇸"], "CA": ["CA", "🇨🇦"], "JP": ["JP", "🇯🇵"], "KR": ["KR", "🇰🇷"], "TW": ["TW", "🇹🇼"],
    "EU": ["EU", "🇪🇺"], "DE": ["DE", "🇩🇪"], "GB": ["UK", "🇬🇧"], "UK": ["UK", "🇬🇧"], "CN": ["CN", "🇨🇳"],
}
# Events that tend to move markets the most
KEY = re.compile(
    r"interest rate|rate decision|fed funds|refinancing rate|deposit (facility )?rate|bank rate|policy rate|loan prime rate|"
    r"rate statement|fomc (statement|meeting minutes|economic projections)|fed chair .*(testifies|speaks)|"
    r"monetary policy (statement|report)|boj press conference|ecb press conference|"
    r"non-?farm payrolls|unemployment rate|employment change|jobless cl|"
    r"^(core )?cpi|consumer price index|^(core )?pce|^(core )?ppi|"
    r"gdp|retail sales|ism (manufacturing|non-manufacturing|n-mfg|services) pmi|jolts|michigan consumer sentiment|u mich sentiment|"
    r"cb consumer confidence|consumer confidence|tankan|trade balance", re.I)
# Minor variants of key events that would crowd the list
MINOR = re.compile(r"n\.s\.a|\bex (tobacco|gas)|weekly|gdpnow|4-week|\(tentative\)|gdp (price index|sales|capital|external|private|implicit)|"
                   r"full employment|part time|private nonfarm|\bu6\b|large scale|brc |core ppi output|ppi (input|output)|"
                   r"continuing|jobless clm 4wk|ex[- ]autos|ex[- ]gas|control|deflator|(fed|interest) rate (min|max)|"
                   r"overnight|tankan (sm|small|med|all|non)|big non-mfg|outlook|capex", re.I)
# Readings quoted in percent: changes (month on month, year on year, quarter on quarter) and rates
PCT = re.compile(r"\b(MM|YY|QQ|SAAR|QQ Annualized)\b|\brate\b|inflation", re.I)
# A line on why the main releases matter, shown under the name on the calendar
WHY = [
    (r"fed funds|interest rate|rate decision|refinancing|deposit|bank rate|policy rate|loan prime",
     "The central bank's benchmark rate, which sets borrowing costs across the economy and moves stocks, bonds and the currency."),
    (r"non-?farm payrolls|employment change", "How many jobs the economy added last month: the main read on the labour market."),
    (r"unemployment rate", "The share of people looking for work who can't find a job."),
    (r"jobless cl", "New claims for unemployment benefits last week: an early sign of layoffs."),
    (r"cpi|consumer price", "Consumer price inflation, which drives central bank rate decisions."),
    (r"pce", "The Fed's preferred inflation measure."),
    (r"ppi|producer price", "Prices businesses charge, an early hint of where consumer prices are heading."),
    (r"gdp", "The economy's total output: the broadest measure of growth."),
    (r"retail sales", "Spending at stores and online, a read on consumer demand."),
    (r"ism|pmi", "A survey of purchasing managers; above 50 means activity is growing."),
    (r"jolts", "Job openings, a read on how much employers want to hire."),
    (r"sentiment|confidence", "How households feel about the economy and their finances."),
    (r"tankan", "The Bank of Japan's survey of business conditions."),
    (r"trade balance", "Exports minus imports."),
]


def log(*a):
    print(*a, file=sys.stderr, flush=True)


def num(v) -> float | None:
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return None if math.isnan(f) else f


def show(v, pct: bool) -> str | None:
    f = num(v)
    if f is None:
        return None
    s = f"{f:,.2f}".rstrip("0").rstrip(".") if abs(f) < 1e6 else f"{f:,.0f}"
    return s + "%" if pct else s


def why(name: str) -> str | None:
    for pat, text in WHY:
        if re.search(pat, name, re.I):
            return text
    return None


def tidy(df) -> list[dict]:
    out = []
    for r in df.to_dict("records"):
        c = COUNTRIES.get(str(r.get("Region") or "").upper())
        name = str(r.get("Event") or "").strip().rstrip("*").strip()
        when = r.get("Event Time")
        if not c or not name or when is None or str(when) == "NaT":
            continue
        when = when.tz_convert("UTC") if getattr(when, "tzinfo", None) else when.tz_localize("UTC")
        d = when.date().isoformat()
        # Yahoo dates releases with no set time at midnight UTC
        at = None if (when.hour, when.minute) == (0, 0) else when.strftime("%Y-%m-%dT%H:%M:00Z")
        period = str(r.get("For") or "").strip()
        if period and period.lower() not in ("nan", "none"):
            name = f"{name} ({period})"
        pct = bool(PCT.search(name))
        key = bool(KEY.search(name)) and not MINOR.search(name)
        ev = {"d": d, "at": at, "c": c[0], "f": c[1], "n": name,
              "a": show(r.get("Actual"), pct), "fc": show(r.get("Expected"), pct),
              "pv": show(r.get("Revised"), pct) or show(r.get("Last"), pct),
              "key": key or None, "why": why(name) if key else None}
        out.append({k: v for k, v in ev.items() if v is not None})
    # The same release often comes twice (month-on-month and year-on-year); flag only the first as key
    seen = set()
    for ev in sorted(out, key=lambda e: (e["d"], e.get("at") or "")):
        if ev.get("key"):
            k = (ev["c"], re.sub(r"\b(MM|YY|QQ)\b.*", "", ev["n"]).strip())
            if k in seen:
                ev.pop("key", None)
                ev.pop("why", None)
            seen.add(k)
    return out


def build():
    now = datetime.now(timezone.utc)
    old = read_json(OUT, {}) or {}
    last_full = old.get("fullAt")
    full = (not old.get("events") or not last_full or old.get("source") != SOURCE
            or (now - datetime.fromisoformat(last_full)).total_seconds() > FULL_EVERY)
    today = now.date()
    days = [(today + timedelta(days=i)).isoformat() for i in range(-BACK, AHEAD + 1)]
    start, end = (date.fromisoformat(days[0]), date.fromisoformat(days[-1])) if full else (today - timedelta(days=1), today + timedelta(days=1))
    try:
        df = yahoo_econ(start, end)
    except Exception as e:  # noqa: BLE001
        df = None
        log(f"Yahoo's economic calendar failed: {e}")
    events = tidy(df) if df is not None and not df.empty else []
    if not events:
        log("::warning::Yahoo's economic calendar sent nothing back; keeping the last econ.json")
        # Fail the step (the run carries on) so the site health check notices if this lasts
        sys.exit(1)
    asked = {(start + timedelta(days=i)).isoformat() for i in range((end - start).days + 1)}
    keep = [e for e in old.get("events", []) if e.get("d") in days and e.get("d") not in asked] if old.get("source") == SOURCE else []
    events = [e for e in keep + events if e["d"] in days]
    events.sort(key=lambda e: (e["d"], e.get("at") or e["d"] + "T99"))
    body = {"generated": now.isoformat(timespec="minutes"), "source": SOURCE,
            "fullAt": now.isoformat(timespec="minutes") if full else last_full,
            "from": days[0], "to": days[-1], "events": events}
    write_json(OUT, body, ensure_ascii=False)
    log(f"econ.json: {len(events)} events ({sum(1 for e in events if e.get('key'))} key), {len(df)} rows from Yahoo for {start} to {end}")


if __name__ == "__main__":
    build()
