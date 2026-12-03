"""Build the Economy section's data: site/economy/data.json (indicators) and site/economy/news.json (headlines).

Everything comes from free public sources that need no key and charge nothing:
  * OECD (sdmx.oecd.org): GDP, unemployment, industrial production, retail sales, business and consumer
    confidence, long-term rates, wages, building permits, car sales and the leading indicator for the
    United States, Canada, Japan and Korea
  * BIS (stats.bis.org): inflation and central bank policy rates
  * U.S. Bureau of Labor Statistics (public API v1, no key): payrolls, unemployment, CPI, wages, job
    openings, quits and layoffs
  * U.S. Department of Labor: weekly jobless claims, summed from every state's report
  * Federal Reserve Board: credit card, consumer, business and property loan delinquency rates
  * U.S. Bureau of Transportation Statistics: freight index, rail carloads, intermodal and trucking
  * University of Michigan: consumer sentiment
  * New York Fed: Empire State manufacturing survey
  * Bank of Canada: Government of Canada bond yields
  * Yahoo (yfinance): daily U.S. Treasury yields, copper and oil
  * IMF World Economic Outlook (through DBnomics): growth, inflation and jobless forecasts, Taiwan included
  * News: Bloomberg, CNBC, central bank press releases and Google News searches (RSS)

Indicators change at most monthly, so they are fetched again only every DATA_EVERY hours (or when the
last file is missing or came from older code); in between only the news is refreshed. A source that
fails keeps its last good values. Run from the repo root: python scripts/build_economy.py
"""
from __future__ import annotations

import csv
import html
import io
import json
import math
import re
import sys
import time
import xml.etree.ElementTree as ET
from datetime import date, datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path
from urllib.parse import quote_plus

import requests

sys.path.insert(0, str(Path(__file__).resolve().parent))
from safe_io import read_json, write_json  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "site" / "economy"
DATA = OUT_DIR / "data.json"
NEWS = OUT_DIR / "news.json"
VERSION = 1                      # bump when the layout of data.json changes, to force a full refetch
DATA_EVERY = 6 * 3600
NOW = datetime.now(timezone.utc)
START_YEAR = NOW.year - 11
DEADLINE = time.time() + 9 * 60
BROWSER = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36",
           "Accept": "*/*", "Accept-Language": "en-US,en;q=0.9"}

COUNTRIES = [
    {"id": "us", "name": "United States", "short": "U.S.", "flag": "🇺🇸", "oecd": "USA", "bis": "US", "cb": "Federal Reserve"},
    {"id": "ca", "name": "Canada", "short": "Canada", "flag": "🇨🇦", "oecd": "CAN", "bis": "CA", "cb": "Bank of Canada"},
    {"id": "jp", "name": "Japan", "short": "Japan", "flag": "🇯🇵", "oecd": "JPN", "bis": "JP", "cb": "Bank of Japan"},
    {"id": "kr", "name": "South Korea", "short": "Korea", "flag": "🇰🇷", "oecd": "KOR", "bis": "KR", "cb": "Bank of Korea"},
]
BY_OECD = {c["oecd"]: c["id"] for c in COUNTRIES}
BY_BIS = {c["bis"]: c["id"] for c in COUNTRIES}


def log(*a):
    print(*a, file=sys.stderr, flush=True)


def get(url: str, tries: int = 2, timeout: int = 60, method: str = "GET", **kw) -> requests.Response | None:
    headers = {**BROWSER, **kw.pop("headers", {})}
    for i in range(tries):
        if time.time() > DEADLINE:
            log(f"  skipped {url[:120]}: out of time")
            return None
        t0 = time.time()
        try:
            r = requests.request(method, url, headers=headers, timeout=(15, timeout), **kw)
            if r.status_code == 200:
                log(f"  got {url[:140]} ({len(r.content) // 1024} KB, {time.time() - t0:.1f}s)")
                return r
            log(f"  {r.status_code} {url[:140]}")
            if r.status_code in (400, 403, 404, 410):
                return None
        except requests.RequestException as e:
            log(f"  retry {i + 1} {url[:140]}: {e}")
        time.sleep(2 + 3 * i)
    return None


def num(v):
    try:
        f = float(str(v).replace(",", "").strip())
        return f if math.isfinite(f) else None
    except (TypeError, ValueError):
        return None


def rnd(v, nd=2):
    return None if v is None else round(v, nd)


def label(p: str) -> str | None:
    """SDMX periods ("2026-09", "2026-Q3", "2026-09-30") as "YYYY-MM" (quarters as their first month)."""
    p = (p or "").strip()
    m = re.match(r"(\d{4})-Q([1-4])$", p)
    if m:
        return f"{m.group(1)}-{(int(m.group(2)) - 1) * 3 + 1:02d}"
    m = re.match(r"(\d{4})-(\d{2})", p)
    return f"{m.group(1)}-{m.group(2)}" if m else None


def safe(fn, fallback=None):
    try:
        return fn()
    except Exception as e:  # noqa: BLE001
        log(f"  {getattr(fn, '__name__', 'step')} failed: {e!r}")
        return fallback


def trim(pts, years=11):
    """Keep the last `years` years of a [[label, v]] list, sorted, with duplicate labels merged."""
    d = {}
    for l, v in pts:
        if l and v is not None:
            d[l] = v
    out = sorted(d.items())
    if out:
        cut = f"{int(out[-1][0][:4]) - years}{out[-1][0][4:]}"
        out = [p for p in out if p[0] >= cut]
    return [[l, rnd(v, 3)] for l, v in out]


def yoy(pts, lag=12):
    """Year-on-year % change of a monthly (lag 12), quarterly (lag 4) or weekly (lag 52) series."""
    vals = [p[1] for p in pts]
    return [[pts[i][0], (vals[i] / vals[i - lag] - 1) * 100] for i in range(lag, len(pts)) if vals[i - lag]]


# ---------------------------------------------------------------- OECD
def sdmx_rows(url: str) -> list[dict]:
    r = get(url, timeout=120)
    if not r:
        return []
    rows = list(csv.DictReader(io.StringIO(r.content.decode("utf-8-sig"))))
    log(f"    {len(rows)} rows")
    return rows


# measure -> (transformation wanted, our key). Levels use _Z; growth rates GY (on a year before).
KEI_M = {"CP": ("GY", "cpi_oecd"), "UNEMP": ("_Z", "unemp"), "PRVM": ("GY", "indprod"), "TOVM": ("GY", "retail"),
         "IRLT": ("_Z", "y10"), "IR3TIB": ("_Z", "y3m"),
         "H_EARN": ("GY", "wages"), "NODW": ("GY", "permits"), "TOCAPA": ("GY", "cars")}
# From the OECD's leading indicator set: amplitude-adjusted (100 = each country's long-run average) confidence and the CLI
CLI_M = {"BCICP": ("IX", "bconf"), "CCICP": ("IX", "cconf"), "LI": ("IX", "cli")}
KEI_Q = {"B1GQ_Q": None, "CA_GDP": ("_Z", "cabal")}


def pick_series(cands: list[dict]) -> list:
    """Of several OECD series for one country and measure, the one that is most current, then longest,
    preferring seasonally adjusted, whole-economy (activity _Z or BTE, industry) versions."""
    def score(c):
        pref = (c["adj"] in ("Y", "AA"), c["act"] in ("_Z", "BTE"), c["act"] == "C")
        return (c["pts"][-1][0] if c["pts"] else "", pref, len(c["pts"]))
    cands = [c for c in cands if c["pts"]]
    return max(cands, key=score)["pts"] if cands else []


def oecd():
    areas = "+".join(c["oecd"] for c in COUNTRIES)
    base = "https://sdmx.oecd.org/public/rest/data/OECD.SDD.STES,DSD_KEI@DF_KEI,4.0/"
    tail = f"?startPeriod={START_YEAR}-01&dimensionAtObservation=AllDimensions&format=csvfilewithlabels"
    out: dict[str, dict[str, list]] = {}
    cli = "https://sdmx.oecd.org/public/rest/data/OECD.SDD.STES,DSD_STES@DF_CLI,4.1/"
    for flow, freq, measures in ((base, "M", KEI_M), (base, "Q", KEI_Q), (cli, "M", CLI_M)):
        rows = sdmx_rows(flow + f"{areas}.{freq}.{'+'.join(measures)}......" + tail.replace("-01&", "-Q1&" if freq == "Q" else "-01&"))
        if flow == cli:
            rows = [r for r in rows if r.get("ADJUSTMENT") == "AA"]
        groups: dict[tuple, dict] = {}
        for r in rows:
            c = BY_OECD.get(r.get("REF_AREA"))
            l, v = label(r.get("TIME_PERIOD")), num(r.get("OBS_VALUE"))
            if not c or not l or v is None:
                continue
            k = (c, r.get("MEASURE"), r.get("UNIT_MEASURE"), r.get("ACTIVITY"), r.get("ADJUSTMENT"), r.get("TRANSFORMATION"))
            g = groups.setdefault(k, {"adj": r.get("ADJUSTMENT"), "act": r.get("ACTIVITY"), "pts": []})
            g["pts"].append([l, v])
        for g in groups.values():
            g["pts"].sort()
        for (c, meas, unit, act, adj, tr), g in list(groups.items()):
            if meas == "B1GQ_Q":
                key = {"GY": "gdp", "G1": "gdpq"}.get(tr)
                if key and unit != "IX":
                    out.setdefault(c, {}).setdefault(key + "_c", []).append(g)
                continue
            want = (measures.get(meas) or (None, None))
            if want[0] is None or tr != want[0]:
                continue
            if meas == "UNEMP" and unit != "PT_LF":
                continue
            out.setdefault(c, {}).setdefault(want[1] + "_c", []).append(g)
    res = {}
    for c, d in out.items():
        res[c] = {k[:-2]: trim(pick_series(v)) for k, v in d.items()}
    log(f"  OECD: {', '.join(f'{c}: {len(v)}' for c, v in res.items())}")
    return res


# ---------------------------------------------------------------- BIS
def bis(flow: str, key: str) -> dict[str, list]:
    r = get(f"https://stats.bis.org/api/v1/data/{flow}/{key}/all?detail=dataonly&format=csv&startPeriod={START_YEAR}-01")
    out = {}
    for row in csv.DictReader(io.StringIO(r.content.decode("utf-8-sig"))) if r else []:
        c = BY_BIS.get(row.get("REF_AREA"))
        l, v = label(row.get("TIME_PERIOD")), num(row.get("OBS_VALUE"))
        if c and l and v is not None:
            out.setdefault(c, []).append([l, v])
    return {c: trim(p) for c, p in out.items()}


# ---------------------------------------------------------------- U.S.: BLS, DOL, Fed, BTS, UMich, NY Fed
BLS = {"CES0000000001": "payrolls", "LNS14000000": "unemp", "CUSR0000SA0": "cpi_idx", "CUSR0000SA0L1E": "core_idx",
       "CES0500000003": "ahe", "JTS000000000000000JOL": "openings", "JTS000000000000000LDL": "layoffs",
       "JTS000000000000000QUL": "quits", "LNS11300060": "prime_lfpr", "LNS13327709": "u6"}


def bls() -> dict[str, list]:
    out: dict[str, list] = {}
    end = NOW.year
    # v1 of the public API needs no key and gives up to 10 years per request
    for start in (end - 9,):
        r = get("https://api.bls.gov/publicAPI/v1/timeseries/data/", method="POST", tries=2,
                json={"seriesid": list(BLS), "startyear": str(start), "endyear": str(end)})
        body = r.json() if r else {}
        if body.get("status") != "REQUEST_SUCCEEDED":
            log(f"  BLS: {body.get('status')} {body.get('message')}")
        for s in (body.get("Results") or {}).get("series") or []:
            key = BLS.get(s.get("seriesID"))
            for o in s.get("data") or []:
                p, v = o.get("period", ""), num(o.get("value"))
                if key and re.fullmatch(r"M(0[1-9]|1[0-2])", p) and v is not None:
                    out.setdefault(key, []).append([f"{o['year']}-{p[1:]}", v])
    out = {k: trim(v) for k, v in out.items()}
    if "payrolls" in out:      # monthly job gains in thousands
        p = out["payrolls"]
        out["jobs"] = [[p[i][0], rnd(p[i][1] - p[i - 1][1], 0)] for i in range(1, len(p))]
    for k, nk in (("cpi_idx", "cpi"), ("core_idx", "core"), ("ahe", "wages")):
        if k in out:
            out[nk] = [[l, rnd(v, 2)] for l, v in yoy(out[k])]
    log(f"  BLS: {sorted(out)}")
    return out


def claims() -> list:
    """Weekly initial jobless claims (not seasonally adjusted), summed over the states' ETA 539 reports."""
    r = get("https://oui.doleta.gov/unemploy/csv/ar539.csv", timeout=120)
    if not r:
        return []
    tot: dict[str, float] = {}
    cut = f"{NOW.year - 4}"
    for row in csv.DictReader(io.StringIO(r.content.decode("utf-8-sig", "replace"))):
        d = (row.get("rptdate") or "").strip()
        v = num(row.get("c3"))
        if d >= cut and v is not None:
            tot[d] = tot.get(d, 0) + v
    pts = sorted(tot.items())
    # The newest week can be missing a few states; drop it if it is well short of the week before
    if len(pts) > 2 and pts[-1][1] < 0.8 * pts[-2][1]:
        pts = pts[:-1]
    log(f"  claims: {len(pts)} weeks, last {pts[-1] if pts else None}")
    return [[d, round(v)] for d, v in pts]


def fed_delinquency() -> dict[str, list]:
    """Seasonally adjusted delinquency rates at all U.S. commercial banks (Federal Reserve Board)."""
    import pandas as pd
    r = get("https://www.federalreserve.gov/releases/chargeoff/delallsa.htm")
    if not r:
        return {}
    want = {"Credit cards": "cards", "Other": "consumer_other", "C&I loans": "business", "Commercial": "cre", "Residential": "mortgage",
            "Total loans and leases": "all_loans"}
    for t in pd.read_html(io.StringIO(r.text)):
        cols = [" ".join(str(x) for x in (c if isinstance(c, tuple) else (c,))) for c in t.columns]
        if not any("Credit cards" in c for c in cols):
            continue
        out = {}
        for i, c in enumerate(cols):
            parts = [re.sub(r"[\s\xa0]*\d+$", "", str(x)).strip() for x in (t.columns[i] if isinstance(t.columns[i], tuple) else (t.columns[i],))]
            name = parts[-1]
            key = want.get(name)
            if name == "Other" and "Consumer" not in " ".join(parts):
                key = None
            if not key or key in out:
                continue
            pts = []
            for per, v in zip(t.iloc[:, 0], t.iloc[:, i]):
                m = re.match(r"(\d{4}):([1-4])", str(per))
                if m and num(v) is not None:
                    pts.append([f"{m.group(1)}-{(int(m.group(2)) - 1) * 3 + 1:02d}", num(v)])
            out[key] = trim(pts)
        log(f"  Fed delinquency: {sorted(out)}")
        return out
    return {}


def bts() -> dict[str, list]:
    """Freight: the Transportation Services Index and rail, intermodal and truck volumes (seasonally adjusted)."""
    fields = {"tsi_freight": "freight", "rail_frt_carloads_d11": "rail", "rail_frt_intermodal_d11": "intermodal", "truck_d11": "trucks"}
    r = get("https://data.bts.gov/resource/bw6n-ddqk.json?$select=obs_date," + ",".join(fields)
            + f"&$where=obs_date>'{START_YEAR}-01-01'&$order=obs_date&$limit=2000")
    out: dict[str, list] = {}
    for row in (r.json() if r else []):
        l = label((row.get("obs_date") or "")[:7])
        for f, k in fields.items():
            v = num(row.get(f))
            if l and v is not None:
                out.setdefault(k, []).append([l, v])
    out = {k: trim(v) for k, v in out.items()}
    log(f"  BTS: {sorted(out)}")
    return out


MONTHS = {m: i for i, m in enumerate(["january", "february", "march", "april", "may", "june", "july", "august", "september",
                                      "october", "november", "december"], 1)}


def umich() -> list:
    r = get("https://www.sca.isr.umich.edu/files/tbmics.csv")
    pts = []
    for row in csv.DictReader(io.StringIO(r.text)) if r else []:
        m, y, v = MONTHS.get((row.get("Month") or "").strip().lower()), row.get("YYYY"), num(row.get("ICS_ALL"))
        if m and y and v is not None:
            pts.append([f"{int(y)}-{m:02d}", v])
    return trim(pts)


def empire() -> list:
    r = get("https://www.newyorkfed.org/medialibrary/media/survey/empire/data/ESMS_SeasonallyAdjusted_Diffusion.csv")
    pts = []
    for row in csv.DictReader(io.StringIO(r.text)) if r else []:
        l, v = label(row.get("surveyDate")), num(row.get("GACDISA"))
        if l and v is not None:
            pts.append([l, v])
    return trim(pts)


def boc_curve() -> dict:
    """Government of Canada benchmark yields: today's curve and a year ago."""
    r = get("https://www.bankofcanada.ca/valet/observations/group/bond_yields_benchmark/json?recent_weeks=56")
    if not r:
        return {}
    body = r.json()
    labels = {k: (v.get("label") or "") for k, v in (body.get("seriesDetail") or {}).items()}
    tenors = []
    for k, lab in labels.items():
        if re.search(r"real|RRB", lab, re.I):
            continue
        m = re.search(r"(\d+)[- ]year", lab, re.I)
        yrs = int(m.group(1)) if m else (30 if "long" in lab.lower() else None)
        if yrs:
            tenors.append((yrs, k))
    tenors = sorted({y: k for y, k in sorted(tenors, reverse=True)}.items())
    obs = [o for o in body.get("observations") or [] if o.get("d")]
    if not obs or not tenors:
        return {}
    obs.sort(key=lambda o: o["d"])
    def row(o):
        return [rnd(num((o.get(k) or {}).get("v")), 3) for _, k in tenors]
    last = obs[-1]
    target = (date.fromisoformat(last["d"]) - timedelta(days=365)).isoformat()
    ago = min(obs, key=lambda o: abs((date.fromisoformat(o["d"]) - date.fromisoformat(target)).days))
    return {"tenors": [f"{y}Y" for y, _ in tenors], "now": row(last), "at": last["d"], "ago": row(ago), "agoAt": ago["d"]}


def yahoo() -> dict:
    """Daily U.S. Treasury yields (3-month, 5, 10 and 30 years), copper and oil for the past ~3 years."""
    import yfinance as yf
    syms = {"^IRX": "t3m", "^FVX": "t5y", "^TNX": "t10y", "^TYX": "t30y", "HG=F": "copper", "CL=F": "oil"}
    d = yf.download(list(syms), period="3y", interval="1d", progress=False, auto_adjust=True, threads=False)
    if d is None or d.empty:
        return {}
    close = d["Close"]
    out = {}
    for s, k in syms.items():
        if s not in close:
            continue
        ser = close[s].dropna()
        out[k] = [[i.strftime("%Y-%m-%d"), rnd(float(v), 3)] for i, v in ser.items()]
    log(f"  Yahoo: {', '.join(f'{k} {len(v)}' for k, v in out.items())}")
    return out


def weekly(pts):
    """Daily points down to one a week (the last of each week) to keep the file small."""
    seen, out = set(), []
    for d, v in reversed(pts):
        wk = date.fromisoformat(d).isocalendar()[:2]
        if wk not in seen:
            seen.add(wk)
            out.append([d, v])
    return out[::-1]


# ---------------------------------------------------------------- IMF outlook (DBnomics)
WEO_C = [("USA", "United States", "🇺🇸"), ("CAN", "Canada", "🇨🇦"), ("JPN", "Japan", "🇯🇵"), ("KOR", "South Korea", "🇰🇷"),
         ("TWN", "Taiwan", "🇹🇼"), ("CHN", "China", "🇨🇳"), ("DEU", "Germany", "🇩🇪"), ("GBR", "United Kingdom", "🇬🇧"),
         ("FRA", "France", "🇫🇷"), ("IND", "India", "🇮🇳"), ("MEX", "Mexico", "🇲🇽"), ("BRA", "Brazil", "🇧🇷")]
WEO_S = {"NGDP_RPCH": "gdp", "PCPIPCH": "cpi", "LUR": "unemp", "GGXWDG_NGDP": "debt", "BCA_NGDPD": "ca"}


def imf() -> dict:
    dims = json.dumps({"weo-country": [c for c, _, _ in WEO_C], "weo-subject": list(WEO_S)}, separators=(",", ":"))
    # The IMF publishes a new outlook each April and October; DBnomics' "latest" alias can lag, so the newest
    # edition is asked for by name first
    body = {}
    eds = [f"WEO:{y}-{m}" for y in (NOW.year, NOW.year - 1) for m in ("10", "04")] + ["WEO:latest"]
    for ed in eds:
        if ed[4].isdigit() and ed[4:11] > NOW.strftime("%Y-%m"):
            continue
        r = None
        for wait in (0, 15, 40):          # DBnomics answers 429 when it is busy; wait and ask again
            time.sleep(wait)
            try:
                r = requests.get(f"https://api.db.nomics.world/v22/series/IMF/{ed}?dimensions={quote_plus(dims)}&observations=1&limit=200",
                                 headers=BROWSER, timeout=(15, 90))
            except requests.RequestException as e:
                log(f"  DBnomics {ed}: {e}")
                continue
            log(f"  DBnomics {ed}: HTTP {r.status_code}")
            if r.status_code != 429:
                break
        body = r.json() if r is not None and r.status_code == 200 else {}
        if ((body.get("series") or {}).get("docs")):
            break
    vintage = ((body.get("_meta") or {}).get("args") or {}).get("dataset_code", "") or (body.get("dataset") or {}).get("code", "")
    m = re.search(r"(\d{4})-(\d{2})", vintage)
    rows: dict[str, dict] = {}
    for doc in (body.get("series") or {}).get("docs") or []:
        dims_ = doc.get("dimensions") or {}
        c, s = dims_.get("weo-country"), dims_.get("weo-subject")
        if c not in dict((x[0], 1) for x in WEO_C) or s not in WEO_S:
            continue
        vals = {str(p)[:4]: num(v) for p, v in zip(doc.get("period") or [], doc.get("value") or [])}
        rows.setdefault(c, {})[WEO_S[s]] = {y: rnd(v, 1) for y, v in vals.items() if v is not None and NOW.year - 3 <= int(y) <= NOW.year + 2}
    years = [str(y) for y in range(NOW.year - 1, NOW.year + 2)]
    out = []
    for code, name, flag in WEO_C:
        if code in rows:
            out.append({"c": code, "name": name, "flag": flag, **{k: [rows[code].get(k, {}).get(y) for y in years] for k in WEO_S.values()}})
    log(f"  IMF WEO {vintage}: {len(out)} countries")
    return {"vintage": f"{['', 'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][int(m.group(2))]} {m.group(1)}" if m else vintage,
            "years": years, "rows": out} if out else {}


# ---------------------------------------------------------------- assembling
# Indicator catalogue: key, group, name, unit, decimals, which way is good ("up", "down" or None), what it tells you
IND = [
    ("gdp", "Growth", "GDP growth", "% y/y", 1, "up", "Real (inflation-adjusted) output against the same quarter a year earlier. Two quarters of shrinking output is the rough rule of thumb for a recession."),
    ("gdpq", "Growth", "GDP, latest quarter", "% q/q", 1, "up", "Real output against the quarter before (not annualised). The quickest read on whether the economy is speeding up or slowing."),
    ("cpi", "Prices", "Inflation (CPI)", "% y/y", 1, "target", "How much consumer prices rose over the past year. Most central banks aim for about 2%; well above that keeps interest rates high."),
    ("core", "Prices", "Core inflation", "% y/y", 1, "target", "Inflation without volatile food and energy prices (U.S. only here): what central banks watch for the underlying trend."),
    ("policy", "Rates", "Policy interest rate", "%", 2, None, "The overnight rate the central bank sets. Cuts make borrowing cheaper and usually help stocks and housing; hikes do the opposite."),
    ("y10", "Rates", "10-year bond yield", "%", 2, None, "What the government pays to borrow for 10 years. Mortgage rates and stock valuations follow it closely."),
    ("unemp", "Jobs", "Unemployment rate", "%", 1, "down", "Share of people looking for work who can't find it. A quick rise (half a point or more from the low) has come before every U.S. recession since 1970."),
    ("jobs", "Jobs", "Jobs added", "K", 0, "up", "Nonfarm payrolls: how many jobs U.S. employers added last month, in thousands. Under about 100K a month is too slow to keep unemployment from creeping up."),
    ("wages", "Jobs", "Wage growth", "% y/y", 1, "up", "How fast hourly pay is rising. Above inflation means real raises; very fast wage growth can keep inflation sticky."),
    ("retail", "Spending", "Retail sales volume", "% y/y", 1, "up", "Shoppers' spending in stores and online after inflation, against a year ago. Consumers drive about two-thirds of the U.S. economy."),
    ("indprod", "Business", "Industrial production", "% y/y", 1, "up", "Output of factories, mines and utilities against a year ago."),
    ("bconf", "Business", "Business confidence", "index", 1, "up", "OECD's survey-based composite of manufacturers' views (like a PMI). Above 100 is better than the long-run average, below 100 worse."),
    ("cconf", "Spending", "Consumer confidence", "index", 1, "up", "OECD's composite of household surveys. Above 100 means households feel better than usual about jobs and spending."),
    ("permits", "Housing", "Building permits", "% y/y", 1, "up", "Permits for new homes against a year ago: a lead on housing starts and construction jobs."),
    ("cli", "Outlook", "Leading indicator", "index", 1, "up", "OECD's composite leading indicator, built to turn about 6 to 9 months before the economy does. Above 100 and rising means growth ahead of trend."),
]


def latest(pts):
    return pts[-1] if pts else None


def summary(pts, dec=2):
    """Latest value, the one before, a year earlier, and a short history for sparklines."""
    if not pts:
        return None
    last = pts[-1]
    # A series that stopped being updated (Korea's building permits end in 2018) is left out
    if (NOW.date() - date(int(last[0][:4]), int(last[0][5:7]), 1)).days > 540:
        return None
    prev = pts[-2] if len(pts) > 1 else None
    ly = f"{int(last[0][:4]) - 1}{last[0][4:]}"
    ago = next((p for p in reversed(pts) if p[0] <= ly), None)
    return {"v": rnd(last[1], dec), "at": last[0], "prev": rnd(prev[1], dec) if prev else None,
            "y1": rnd(ago[1], dec) if ago else None, "pts": pts}


def build_data(old: dict) -> dict:
    o = safe(oecd, {}) or {}
    pol = safe(lambda: bis("WS_CBPOL", "M." + "+".join(c["bis"] for c in COUNTRIES)), {}) or {}
    cpi = safe(lambda: bis("WS_LONG_CPI", "M." + "+".join(c["bis"] for c in COUNTRIES) + ".771"), {}) or {}
    b = safe(bls, {}) or {}
    oldc = {c["id"]: c for c in (old.get("countries") or [])}

    countries = []
    for c in COUNTRIES:
        cid, oc = c["id"], o.get(c["id"], {})
        series = {
            "gdp": oc.get("gdp"), "gdpq": oc.get("gdpq"),
            "cpi": cpi.get(cid) or oc.get("cpi_oecd"),
            "policy": pol.get(cid), "y10": oc.get("y10"),
            "unemp": oc.get("unemp"), "wages": oc.get("wages"), "retail": oc.get("retail"), "indprod": oc.get("indprod"),
            "bconf": oc.get("bconf"), "cconf": oc.get("cconf"), "permits": oc.get("permits"), "cli": oc.get("cli"),
        }
        if cid == "us":
            # BLS is the original source and comes out first; OECD and BIS copy it a few weeks later
            for k in ("unemp", "cpi", "wages"):
                if b.get(k) and (not series[k] or b[k][-1][0] >= series[k][-1][0]):
                    series[k] = b[k]
            series["core"], series["jobs"] = b.get("core"), b.get("jobs")
        ind = {}
        for key, *_rest in IND:
            dec = next(x[4] for x in IND if x[0] == key)
            s = summary(trim(series.get(key) or []), max(dec, 1) + 1)
            if s:
                ind[key] = s
            elif (oldc.get(cid) or {}).get("ind", {}).get(key):
                ind[key] = oldc[cid]["ind"][key]           # keep the last good values
        countries.append({**{k: c[k] for k in ("id", "name", "short", "flag", "cb")}, "ind": ind})

    us_old = old.get("us") or {}
    def keep(name, value):
        return value if value else us_old.get(name)
    y = safe(yahoo, {}) or {}
    cl = safe(claims, []) or []
    us = {
        "claims": keep("claims", cl[-160:]),
        "jolts": keep("jolts", {k: b[k] for k in ("openings", "layoffs", "quits") if b.get(k)}),
        "u6": keep("u6", b.get("u6")),
        "prime": keep("prime", b.get("prime_lfpr")),
        "delinq": keep("delinq", safe(fed_delinquency, {})),
        "freight": keep("freight", safe(bts, {})),
        "sentiment": keep("sentiment", safe(umich, [])),
        "empire": keep("empire", safe(empire, [])),
        "curve": keep("curve", {k: weekly(y[k]) for k in ("t3m", "t5y", "t10y", "t30y") if y.get(k)}),
        "curveNow": keep("curveNow", {k: y[k][-1] for k in ("t3m", "t5y", "t10y", "t30y") if y.get(k)}),
        "copper": keep("copper", weekly(y["copper"]) if y.get("copper") else None),
        "oil": keep("oil", weekly(y["oil"]) if y.get("oil") else None),
        "ca_curve": keep("ca_curve", safe(boc_curve, {})),
    }
    outlook = safe(imf, {}) or old.get("outlook") or {}
    us_c = next(c for c in countries if c["id"] == "us")
    return {"v": VERSION, "updated": NOW.isoformat(timespec="minutes"), "countries": countries,
            "indicators": [{"k": k, "g": g, "n": n, "u": u, "d": d, "good": good, "why": why} for k, g, n, u, d, good, why in IND],
            "us": us, "outlook": outlook, "signals": signals(us_c, us)}


# ---------------------------------------------------------------- big-picture signals
def signals(us_c: dict, us: dict) -> list:
    """A handful of well-known warning lights for the U.S. economy, each green, amber or red."""
    out = []
    ind = us_c.get("ind", {})

    def add(key, name, state, value, note):
        out.append({"k": key, "n": name, "s": state, "v": value, "note": note})

    t10, t3m = (us.get("curveNow") or {}).get("t10y"), (us.get("curveNow") or {}).get("t3m")
    if t10 and t3m:
        sp = t10[1] - t3m[1]
        add("curve", "Yield curve (10-year minus 3-month)", "red" if sp < 0 else "amber" if sp < 0.5 else "green", f"{sp:+.2f} pts",
            "Inverted (below zero) before each of the last eight U.S. recessions, usually 6 to 18 months ahead." if sp < 0 else
            "Positive: long rates above short ones, the normal shape for a growing economy.")
    u = (ind.get("unemp") or {}).get("pts") or []
    if len(u) >= 15:
        vals = [p[1] for p in u]
        avg3 = [sum(vals[i - 2:i + 1]) / 3 for i in range(2, len(vals))]
        sahm = avg3[-1] - min(avg3[-13:-1])
        add("sahm", "Sahm rule (unemployment)", "red" if sahm >= 0.5 else "amber" if sahm >= 0.3 else "green", f"{sahm:+.2f} pts",
            "The 3-month average jobless rate against its low of the past year. 0.5 or more has marked the start of every U.S. recession since 1970.")
    cl = us.get("claims") or []
    if len(cl) >= 60:
        vals = [p[1] for p in cl]
        now4 = sum(vals[-4:]) / 4
        ago4 = sum(vals[-56:-52]) / 4
        ch = (now4 / ago4 - 1) * 100 if ago4 else 0
        add("claims", "Jobless claims vs a year ago", "red" if ch > 20 else "amber" if ch > 8 else "green", f"{ch:+.0f}%",
            "New unemployment claims (4-week average) against the same weeks last year. A steady climb means layoffs are spreading.")
    cli = (ind.get("cli") or {}).get("pts") or []
    if len(cli) >= 4:
        v, d3 = cli[-1][1], cli[-1][1] - cli[-4][1]
        add("cli", "OECD leading indicator", "red" if v < 99.5 and d3 < 0 else "amber" if v < 100 or d3 < 0 else "green", f"{v:.1f} ({d3:+.1f} in 3 mo)",
            "Built to turn 6 to 9 months before the economy. Below 100 and falling points to slower growth ahead.")
    dq = (us.get("delinq") or {}).get("cards") or []
    if len(dq) >= 5:
        v, ch = dq[-1][1], dq[-1][1] - dq[-5][1]
        add("cards", "Credit card delinquencies", "red" if v >= 3.5 and ch > 0 else "amber" if ch > 0.15 or v >= 3.2 else "green", f"{v:.2f}% ({ch:+.2f} y/y)",
            "Share of bank credit card balances 30+ days late. Rising late payments are an early sign households are stretched.")
    fr = (us.get("freight") or {}).get("freight") or []
    if len(fr) >= 13:
        ch = (fr[-1][1] / fr[-13][1] - 1) * 100
        add("freight", "Freight volumes vs a year ago", "red" if ch < -2 else "amber" if ch < 0.5 else "green", f"{ch:+.1f}%",
            "The government's freight index (trucks, rail, pipelines, ships, air cargo). Goods move before they are sold, so freight often turns first.")
    s = us.get("sentiment") or []
    if s:
        v = s[-1][1]
        add("sentiment", "Consumer sentiment (U. Michigan)", "red" if v < 60 else "amber" if v < 75 else "green", f"{v:.1f}",
            "Long-run average is about 85. Very low readings show worried households, though spending doesn't always follow.")
    cp = us.get("copper") or []
    if len(cp) >= 53:
        ch = (cp[-1][1] / cp[-53][1] - 1) * 100
        add("copper", "Copper price vs a year ago", "green" if ch > 5 else "amber" if ch > -10 else "red", f"{ch:+.0f}%",
            "\"Dr. Copper\": used in building, cars and power grids, so its price tracks world industrial demand.")
    return out


# ---------------------------------------------------------------- news
FEEDS = [
    ("Bloomberg", "https://feeds.bloomberg.com/economics/news.rss", None),
    ("CNBC", "https://www.cnbc.com/id/20910258/device/rss/rss.html", None),
    ("Federal Reserve", "https://www.federalreserve.gov/feeds/press_monetary.xml", "us"),
    ("Bank of Canada", "https://www.bankofcanada.ca/content_type/press-releases/feed/", "ca"),
    ("Bank of Japan", "https://www.boj.or.jp/en/rss/whatsnew.xml", "jp"),
    ("ECB", "https://www.ecb.europa.eu/rss/press.html", "eu"),
]
GOOGLE = [
    ("U.S. economy inflation jobs Fed", "us"), ("Canada economy Bank of Canada", "ca"), ("Japan economy Bank of Japan", "jp"),
    ("South Korea economy Bank of Korea", "kr"), ("Taiwan economy exports", "tw"), ("layoffs job cuts", None),
    ("recession outlook economists", None), ("tariffs trade economy", None), ("consumer spending credit card debt", None),
]
TOPICS = [
    ("inflation", r"inflation|\bCPI\b|\bPCE\b|prices? (rise|rose|fall|fell)|deflation|cost of living"),
    ("rates", r"\brate (cut|hike|decision)|interest rates?|\bFed\b|Federal Reserve|central bank|Bank of (Canada|Japan|Korea|England)|\bECB\b|\bBoJ\b|\bBoC\b|Powell|yields?|Treasur"),
    ("jobs", r"\bjobs?\b|payroll|unemploy|jobless|labou?r market|hiring|wages?"),
    ("layoffs", r"layoff|job cuts|lay off|laid off|redundanc|furlough"),
    ("growth", r"\bGDP\b|recession|growth|economy (grew|shrank|contract)|slowdown|output"),
    ("trade", r"tariff|trade (war|deal|deficit|surplus)|exports?|imports?"),
    ("consumers", r"consumer|retail sales|spending|sentiment|credit card|household debt|delinquen"),
    ("housing", r"housing|home sales|mortgage|home prices|housing starts"),
    ("business", r"\bPMI\b|manufactur|factory|industrial|earnings|profits|business confidence|freight|shipping"),
]
COUNTRY_RE = [("us", r"\bU\.?S\.?\b|United States|America|Fed\b|Federal Reserve|Powell|Wall Street|Treasur"),
              ("ca", r"Canada|Canadian|Bank of Canada|Ottawa|Macklem"), ("jp", r"Japan|Japanese|BoJ|Bank of Japan|Tokyo|yen\b"),
              ("kr", r"Korea|Korean|Seoul|\bwon\b|Bank of Korea"), ("tw", r"Taiwan|Taipei|TSMC"), ("cn", r"China|Chinese|Beijing|yuan"),
              ("eu", r"Euro(pe|zone|pean)|\bECB\b|Germany|France|Lagarde")]


def clean(s):
    s = html.unescape(re.sub(r"<[^>]+>", " ", s or ""))
    return re.sub(r"\s+", " ", s).strip()


def parse_feed(text: str, source: str | None, country: str | None, max_age=timedelta(days=5)) -> list[dict]:
    try:
        root = ET.fromstring(text.encode("utf-8") if isinstance(text, str) else text)
    except ET.ParseError:
        return []
    items = []
    ns = {"a": "http://www.w3.org/2005/Atom"}
    local = lambda el: el.tag.rsplit("}", 1)[-1]  # noqa: E731
    # RSS 2.0 and RSS 1.0 (RDF, used by the Federal Reserve and Bank of Canada) items, whatever their namespace
    for it in (el for el in root.iter() if local(el) == "item"):
        f = {}
        for ch in it:
            f.setdefault(local(ch), ch)
        txt = lambda k: (f[k].text or "") if k in f else ""  # noqa: E731
        title, link = clean(txt("title")), txt("link").strip()
        when = txt("pubDate") or txt("date") or ""
        src = source
        if "source" in f and f["source"].text:
            src = clean(f["source"].text)
            title = re.sub(r"\s+-\s+" + re.escape(src) + r"$", "", title)
        items.append((title, link, when, src, clean(txt("description"))[:240]))
    for it in root.iter("{http://www.w3.org/2005/Atom}entry"):
        l = it.find("a:link", ns)
        items.append((clean(it.findtext("a:title", namespaces=ns)), l.get("href") if l is not None else "",
                      it.findtext("a:updated", namespaces=ns) or it.findtext("a:published", namespaces=ns) or "", source,
                      clean(it.findtext("a:summary", namespaces=ns))[:240]))
    out = []
    for title, link, when, src, desc in items:
        if not title or not link.startswith("http"):
            continue
        try:
            t = parsedate_to_datetime(when) if "," in when else datetime.fromisoformat(when.replace("Z", "+00:00"))
            if t.tzinfo is None:
                t = t.replace(tzinfo=timezone.utc)
        except (TypeError, ValueError):
            t = None
        if t and NOW - t > max_age:
            continue
        text = f"{title} {desc}"
        topics = [k for k, rx in TOPICS if re.search(rx, text, re.I)]
        places = [k for k, rx in COUNTRY_RE if re.search(rx, title, re.I)]
        if country and country not in places:
            places.insert(0, country)
        if not topics and not country and source:
            continue                     # general feeds carry some off-topic stories
        if desc and (desc.lower().startswith(title.lower()[:40]) or "news.google" in link):
            desc = ""
        out.append({"t": title, "u": link, "s": src or "", "at": t.isoformat(timespec="minutes") if t else None,
                    "d": desc or None, "tp": topics[:3], "c": places[:3]})
    return out


def build_news(old: dict) -> dict | None:
    items = []
    for name, url, c in FEEDS:
        r = get(url, tries=1, timeout=30)
        if r:
            got = parse_feed(r.text, name, c, timedelta(days=45) if c else timedelta(days=4))
            log(f"    {name}: {len(got)}")
            items += [dict(x, cb=True) if c else x for x in got]
    for q, c in GOOGLE:
        r = get(f"https://news.google.com/rss/search?q={quote_plus(q + ' when:3d')}&hl=en-US&gl=US&ceid=US:en", tries=1, timeout=30)
        if r:
            got = parse_feed(r.text, None, c)
            items += got[:14]
    if len(items) < 15:
        log("::warning::economics news: too few headlines, keeping the last file")
        return None
    # One copy of each story, newest first; near-identical headlines from different outlets are merged
    seen, out = set(), []
    for x in sorted(items, key=lambda x: x.get("at") or "", reverse=True):
        k = re.sub(r"[^a-z0-9]", "", x["t"].lower())[:60]
        if k in seen or x["u"] in seen:
            continue
        seen.update((k, x["u"]))
        out.append({k2: v for k2, v in x.items() if v not in (None, [], "")})
    return {"updated": NOW.isoformat(timespec="minutes"), "items": out[:220]}


def main():
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    old = read_json(DATA, {}) or {}
    fresh = old.get("v") == VERSION and old.get("updated") and \
        (NOW - datetime.fromisoformat(old["updated"])).total_seconds() < DATA_EVERY
    if fresh:
        log("economy data: refreshed less than 6 hours ago, keeping it (news only)")
    else:
        d = build_data(old)
        n = sum(len(c["ind"]) for c in d["countries"])
        if n < 10 and old.get("countries"):
            log(f"::warning::economy data: only {n} indicators came back, keeping the last file")
        else:
            write_json(DATA, d, ensure_ascii=False)
            log(f"economy/data.json: {n} indicators over {len(d['countries'])} countries, {len(d['signals'])} signals")
    n = safe(lambda: build_news(read_json(NEWS, {}) or {}))
    if n:
        write_json(NEWS, n, ensure_ascii=False)
        log(f"economy/news.json: {len(n['items'])} headlines")


if __name__ == "__main__":
    main()
