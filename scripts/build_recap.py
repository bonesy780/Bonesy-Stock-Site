"""Build site/recap.json for the Weekend page and site/scorecard.json for the Pick Scorecard, and keep a weekly
record of the site's picks.

Each week's buy ideas, sell ideas and stocks to watch are saved once, the first time a full run sees
that week, in data/picks/<Monday>.json (committed to the repo by the workflow, so the record survives
cache clears). The recap then checks how every saved week's picks have done since: the price when they
were picked against the latest price, and against the S&P 500 (or the pick's own market) over the same
time. The first full run after each Friday's close also saves every pick's closing price for that week (the
"end" record), so the scorecard can show how each week's picks did in their own week as well as since. It also
sums up the latest week: each market's move, the biggest gainers and losers, sectors,
rates and commodities, and the biggest earnings reactions.

Run after build_data.py, build_market.py, build_ratings.py and build_macro.py:
    python scripts/build_recap.py
"""
from __future__ import annotations

import sys
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from safe_io import read_json, write_json  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
SITE = ROOT / "site"
PICKS = ROOT / "data" / "picks"
WEEKS = 12          # weeks of picks shown on the recap (the scorecard shows every week)
MOVERS = 10
IX_MOVERS = 5       # best and worst stocks shown for each market


def log(*a):
    print(*a, file=sys.stderr, flush=True)


def monday(d: date) -> date:
    return d - timedelta(days=d.weekday())


def snapshot(data: dict, now: datetime) -> None:
    """Save this week's picks once. A Sunday run counts toward the week it looks ahead to."""
    today = now.date()
    wk = monday(today + timedelta(days=1)) if today.weekday() == 6 else monday(today)
    f = PICKS / f"{wk.isoformat()}.json"
    if f.exists():
        return
    def pick(r, kind):
        return {"t": r["ticker"], "s": r.get("symbol"), "n": r.get("name"), "k": kind, "p": r.get("price"),
                "cur": r.get("currency"), "why": r.get("why"), "ix": r.get("index")}
    picks = [pick(r, "buy") for r in data.get("buyIdeas") or []] + \
            [pick(r, "sell") for r in data.get("sellIdeas") or []] + \
            [pick(r, "watch") for r in data.get("watchlist") or []]
    picks = [p for p in picks if p["t"] and p["p"]]
    if not picks:
        return
    bench = {ix["id"]: ix.get("level") for ix in data.get("indexes") or [] if ix.get("level")}
    write_json(f, {"week": wk.isoformat(), "savedAt": now.isoformat(timespec="minutes"), "bench": bench,
                   "picks": [{k: v for k, v in p.items() if v is not None} for p in picks]}, indent=1, ensure_ascii=False)
    log(f"saved this week's {len(picks)} picks to {f.relative_to(ROOT)}")


def week_end(data: dict, market: dict, now: datetime) -> None:
    """Save the closing prices of the week's picks once that week has closed: from Friday after the US close
    (21:15 UTC) until Tokyo opens on Monday (00:00 UTC), the first full run writes them into the week's file."""
    wk = monday(now.date())
    if now < datetime.combine(wk + timedelta(days=4), datetime.min.time(), timezone.utc) + timedelta(hours=21, minutes=15):
        return
    f = PICKS / f"{wk.isoformat()}.json"
    snap = read_json(f, None)
    if not snap or snap.get("end"):
        return
    by = {s["t"]: s for s in market.get("stocks") or []}
    prices = {p["t"]: by[p["t"]]["p"] for p in snap.get("picks") or [] if by.get(p["t"], {}).get("p")}
    if not prices:
        return
    bench = {ix["id"]: ix.get("level") for ix in data.get("indexes") or [] if ix.get("level")}
    snap["end"] = {"at": now.isoformat(timespec="minutes"), "bench": bench, "p": prices}
    write_json(f, snap, indent=1, ensure_ascii=False)
    log(f"saved the closing prices of {len(prices)} picks for the week of {wk}")


def score_week(snap: dict, by: dict, level: dict) -> dict | None:
    """Every pick of one saved week with its move in its own week (when the week's close was saved) and since."""
    end = snap.get("end") or {}
    rows = []
    for p in snap.get("picks") or []:
        s = by.get(p["t"]) or {}
        if not p.get("p"):
            continue
        ix = p.get("ix") if p.get("ix") in level else (s.get("ix") or ["sp500"])[0]
        b0 = (snap.get("bench") or {}).get(ix)
        r = {**p, "bix": ix}
        now_p = s.get("p")
        if now_p:
            b1 = level.get(ix)
            r.update(now=now_p, ret=round((now_p / p["p"] - 1) * 100, 2),
                     bret=round((b1 / b0 - 1) * 100, 2) if b0 and b1 else None)
        e, eb = (end.get("p") or {}).get(p["t"]), (end.get("bench") or {}).get(ix)
        if e:
            r.update(wk=round((e / p["p"] - 1) * 100, 2), bwk=round((eb / b0 - 1) * 100, 2) if b0 and eb else None)
        if "ret" in r or "wk" in r:
            rows.append(r)
    if not rows:
        return None

    def avg(kind, key="ret"):
        v = [r[key] for r in rows if r["k"] == kind and r.get(key) is not None]
        return round(sum(v) / len(v), 2) if v else None

    def wins(kind, key, bkey):
        # A buy idea (or one to watch) wins when it beats its market; a sell idea when it lags it
        v = [r for r in rows if r["k"] == kind and r.get(key) is not None and r.get(bkey) is not None]
        return sum(1 for r in v if (r[key] < r[bkey] if kind == "sell" else r[key] > r[bkey])), len(v)
    out = {"week": snap["week"], "closed": bool(end), "picks": rows}
    for kind in ("buy", "sell", "watch"):
        out[kind] = avg(kind)
        out[kind + "Bench"] = avg(kind, "bret")
        out[kind + "Wk"] = avg(kind, "wk")
        out[kind + "WkBench"] = avg(kind, "bwk")
        out[kind + "Wins"], out[kind + "N"] = wins(kind, "ret", "bret")
        out[kind + "WkWins"], out[kind + "WkN"] = wins(kind, "wk", "bwk")
    return out


def build():
    now = datetime.now(timezone.utc)
    data = read_json(SITE / "data.json", {}) or {}
    market = read_json(SITE / "market.json", {}) or {}
    if not data.get("indexes") or not market.get("stocks"):
        log("data.json or market.json missing; no recap this run")
        return
    PICKS.mkdir(parents=True, exist_ok=True)
    snapshot(data, now)

    by = {s["t"]: s for s in market["stocks"]}
    level = {ix["id"]: ix.get("level") for ix in data["indexes"]}
    names = {ix["id"]: ix["name"] for ix in data["indexes"]}

    # ---- how past weeks' picks have done, every saved week for the scorecard and the latest 12 for the recap
    week_end(data, market, now)
    weeks = []
    for f in sorted(PICKS.glob("*.json"), reverse=True):
        w = score_week(read_json(f, {}) or {}, by, level)
        if w:
            weeks.append(w)

    def total(kind, key, bkey):
        v = [r for w in weeks for r in w["picks"] if r["k"] == kind and r.get(key) is not None]
        vs = [r for r in v if r.get(bkey) is not None]
        win = sum(1 for r in vs if (r[key] < r[bkey] if kind == "sell" else r[key] > r[bkey]))
        return {"n": len(v), "avg": round(sum(r[key] for r in v) / len(v), 2) if v else None,
                "bench": round(sum(r[bkey] for r in vs) / len(vs), 2) if vs else None,
                "up": sum(1 for r in v if r[key] > 0), "wins": win, "vs": len(vs)}
    write_json(SITE / "scorecard.json", {
        "generated": now.isoformat(timespec="minutes"),
        "since": weeks[-1]["week"] if weeks else None,
        "totals": {kind: {"since": total(kind, "ret", "bret"), "week": total(kind, "wk", "bwk")} for kind in ("buy", "sell", "watch")},
        "weeks": weeks,
    }, allow_nan=False, ensure_ascii=False)

    # ---- the latest week in markets
    stocks = [s for s in market["stocks"] if s.get("w1") is not None and (s.get("mcapUsd") or 0) >= 2e9]
    stocks.sort(key=lambda s: s["w1"])
    slim = lambda s: {k: s.get(k) for k in ("t", "s", "n", "cur", "p", "w1", "d1", "ix", "sector") if s.get(k) is not None}
    sectors = defaultdict(list)
    for s in stocks:
        if s.get("sector") and s.get("mcapUsd"):
            sectors[s["sector"]].append(s)
    sector_rows = []
    for name, ss in sectors.items():
        cap = sum(s["mcapUsd"] for s in ss)
        sector_rows.append({"n": name, "w1": round(sum(s["w1"] * s["mcapUsd"] for s in ss) / cap, 2), "count": len(ss)})
    sector_rows.sort(key=lambda r: -r["w1"])

    week_ago = (now - timedelta(days=8)).date().isoformat()
    surprises = (read_json(SITE / "surprises.json", {}) or {}).get("stocks") or []
    reacts = [r for r in surprises if r.get("rd", "") >= week_ago and r.get("mv") is not None]
    reacts.sort(key=lambda r: -abs(r["mv"]))

    macro = (read_json(SITE / "macro.json", {}) or {}).get("items") or []
    # Each market's best and worst stocks of the week, any size
    by_ix = []
    for ix in data["indexes"]:
        mem = sorted((s for s in market["stocks"] if ix["id"] in (s.get("ix") or []) and s.get("w1") is not None), key=lambda s: s["w1"])
        if mem:
            by_ix.append({"id": ix["id"], "n": names[ix["id"]], "w1": ix.get("chg1w"), "count": len(mem),
                          "up": sum(1 for s in mem if s["w1"] > 0),
                          "gainers": [slim(s) for s in mem[::-1][:IX_MOVERS] if s["w1"] > 0],
                          "losers": [slim(s) for s in mem[:IX_MOVERS] if s["w1"] < 0]})

    out = {
        "generated": now.isoformat(timespec="minutes"),
        "weekOf": monday(now.date() - timedelta(days=1 if now.weekday() >= 5 else 0)).isoformat(),
        "indexes": [{"id": ix["id"], "n": names[ix["id"]], "level": ix.get("level"), "w1": ix.get("chg1w"),
                     "m1": ix.get("chg1m"), "ytd": ix.get("ytd")} for ix in data["indexes"]],
        "gainers": [slim(s) for s in stocks[::-1][:MOVERS]],
        "losers": [slim(s) for s in stocks[:MOVERS]],
        "sectors": sector_rows,
        "earnings": [{k: r.get(k) for k in ("t", "s", "n", "sp", "mv", "rd", "q")} for r in reacts[:MOVERS]],
        "macro": [{k: m.get(k) for k in ("t", "s", "n", "unit", "p", "w1")} for m in macro],
        "byIndex": by_ix,
        "weeks": weeks[:WEEKS],
    }
    write_json(SITE / "recap.json", out, allow_nan=False, ensure_ascii=False)
    log(f"recap.json and scorecard.json: {len(weeks)} weeks of picks tracked")


if __name__ == "__main__":
    build()
