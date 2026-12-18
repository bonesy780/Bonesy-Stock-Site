"""ClaudeGames: one stock a week, $1,000 in on Monday's open, out by the week's last close, a $10 fee to beat.

Every Sunday (any run from Saturday noon UTC until the Monday open) Claude's rules pick one stock from the
S&P 500 or the TSX for the week ahead and save it in data/games/<Monday>.json, committed to the repo by the
workflow so the record survives cache clears. Once picked, a week's stock never changes.

After the week's first session opens, the run records the opening price. The buy is that opening price, or
Bonesy's real fill when one is recorded (never Friday's close, so a gap up at the open doesn't count toward the
win). Record a fill with the "Record a ClaudeGames fill" workflow, or:
    python scripts/build_games.py --buy 20.41 [--shares 49] [--sell 20.80] [--week 2026-12-14]
$1,000 buys as many whole shares as it can at the buy price, unless the real number of shares is given. After the week's last close it records the closing price (the sell) and scores the round:
  lost      the shares are worth less than they cost (or the same)
  under     they made money, but $10 or less, so the fee ate it
  won       they made more than $10, so the trade paid for its fee
Prices are in the stock's own currency ($1,000 US for an S&P 500 pick, $1,000 CA for a TSX pick).

How the pick is made (all from market.json, which build_market.py writes, plus a year of daily prices):
  - S&P 500 and TSX stocks that $1,000 can buy whole shares of without leaving much cash unspent, that
    trade at least US$25M a day, and that have no earnings report or ex-dividend date during the week
  - in an uptrend (above the 50-day average, which is above the 200-day), up over the last month, not
    overbought (RSI 45 to 70), within 12% of the 52-week high, with analysts rating it a buy
  - scored on momentum, trend, RSI, analyst views, chart signals and a weekly swing big enough to clear the
    fee; the top 15 are then checked against the last year: how often a Monday-open-to-Friday-close trade in
    that stock beat the fee. The best total wins.

Writes site/games.json for site/games.html. Run after build_market.py (any run: it only calls Yahoo when a
pick or a price is due):
    python scripts/build_games.py
"""
from __future__ import annotations

import argparse
import json
import math
import sys
from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).resolve().parent))
from safe_io import read_json, write_json  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
SITE = ROOT / "site"
GAMES = ROOT / "data" / "games"
STAKE = 1000.0
FEE = 10.0
ET = ZoneInfo("America/New_York")
POOL = ("sp500", "tsx")

# Exchange holidays and early closes (New York and Toronto), from the NYSE and TMX calendars, as in common.js.
# Add the next year's dates each autumn.
CLOSED = {
    "us": {"2026-01-01", "2026-01-19", "2026-02-16", "2026-04-03", "2026-05-25", "2026-06-19", "2026-07-03",
           "2026-09-07", "2026-11-26", "2026-12-25", "2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26",
           "2027-05-31", "2027-06-18", "2027-07-05", "2027-09-06", "2027-11-25", "2027-12-24"},
    "ca": {"2026-01-01", "2026-02-16", "2026-04-03", "2026-05-18", "2026-07-01", "2026-08-03", "2026-09-07",
           "2026-10-12", "2026-12-25", "2026-12-28", "2027-01-01", "2027-02-15", "2027-03-26", "2027-05-24",
           "2027-07-01", "2027-08-02", "2027-09-06", "2027-10-11", "2027-12-27", "2027-12-28"},
}
EARLY = {"us": {"2026-11-27": "13:00", "2026-12-24": "13:00", "2027-11-26": "13:00"},
         "ca": {"2026-12-24": "13:00", "2027-12-24": "13:00"}}


def log(*a):
    print(*a, file=sys.stderr, flush=True)


def cal(ix: str) -> str:
    return "ca" if ix == "tsx" else "us"


def sessions(week: date, ix: str) -> list[date]:
    """The trading days of the week that starts on Monday `week`, on the pick's exchange."""
    days = [week + timedelta(days=i) for i in range(5)]
    return [d for d in days if d.isoformat() not in CLOSED[cal(ix)]]


def at(d: date, hm: str) -> datetime:
    """A New York / Toronto wall-clock time on day d, in UTC."""
    h, m = map(int, hm.split(":"))
    return datetime.combine(d, time(h, m), ET).astimezone(timezone.utc)


def week_times(week: date, ix: str) -> tuple[datetime, datetime, date, date]:
    days = sessions(week, ix) or [week]
    first, last = days[0], days[-1]
    close = EARLY[cal(ix)].get(last.isoformat(), "16:00")
    return at(first, "09:30"), at(last, close), first, last


def iso(t: datetime) -> str:
    return t.isoformat(timespec="minutes").replace("+00:00", "Z")


def num(v, nd=2):
    try:
        v = float(v)
    except (TypeError, ValueError):
        return None
    return None if math.isnan(v) or math.isinf(v) else round(v, nd)


def clamp(v, lo, hi):
    return max(lo, min(hi, v))


# ------------------------------------------------------------------------------------------- the pick
def eligible(s: dict, week: date, strict: int) -> bool:
    """Whether a stock can be picked. strict 2 is the full rule set; 1 and 0 relax the softer rules, used
    only if no stock passes them all (a sharp sell-off can leave nothing in an uptrend)."""
    ix = [i for i in s.get("ix") or [] if i in POOL]
    p = s.get("p")
    if not ix or not p or p <= 0:
        return False
    shares = math.floor(STAKE / p)
    if shares < 1 or shares * p < STAKE * 0.9:
        return False                                   # too pricey to put most of the $1,000 to work
    if (s.get("dollarVolUsd") or 0) < 25e6:
        return False
    mon, fri = week.isoformat(), (week + timedelta(days=4)).isoformat()
    for key in ("earnings", "exDiv"):
        if s.get(key) and mon <= s[key] <= fri:
            return False                               # no earnings coin-flips, no dividend price drops
    sma50, sma200, rsi = s.get("sma50"), s.get("sma200"), s.get("rsi")
    if not (sma50 and p > sma50):
        return False
    if strict >= 1:
        if not (sma200 and sma50 > sma200) or (s.get("m1") or 0) <= 0:
            return False
        if rsi is None or not 45 <= rsi <= 70:
            return False
        if (s.get("w1") or 0) > 7 or (s.get("w1") or 0) < -4:
            return False                               # no chasing a spike, no catching a slide
    if strict >= 2:
        if (s.get("fromHi") or -100) < -12:
            return False
        if s.get("rec") not in ("buy", "strong_buy") or (s.get("analysts") or 0) < 5:
            return False
        if (s.get("upside") or 0) < 3:
            return False
        if not 14 <= (s.get("volat") or 0) <= 60:
            return False
    return True


def score(s: dict) -> float:
    """Points for a stock's setup going into the week (roughly 0 to 100)."""
    p = s["p"]
    pts = 0.0
    pts += clamp(s.get("m3") or 0, -10, 40) / 40 * 18              # 3-month momentum
    pts += clamp(s.get("m1") or 0, 0, 15) / 15 * 14                # last month
    trend = (p / s["sma50"] - 1) * 100 if s.get("sma50") else 0
    pts += max(0, 10 - abs(trend - 4) * 1.5)                       # above the 50-day, but not stretched
    rsi = s.get("rsi") or 50
    pts += max(0, 10 - abs(rsi - 58) * 0.8)                        # rising, not overbought
    rm = s.get("recMean")
    pts += clamp(3 - rm, 0, 2) / 2 * 12 if rm else 0               # analysts: 1 = strong buy, 3 = hold
    pts += clamp(s.get("upside") or 0, 0, 30) / 30 * 8             # room to the average target
    swing = (s.get("volat") or 0) / math.sqrt(52)                  # typical weekly move, %
    pts += max(0, 10 - abs(swing - 4) * 3)                         # big enough to clear $10, not wild
    sig = set(s.get("sig") or [])
    pts += 4 * bool(sig & {"high20"}) + 3 * bool(sig & {"macdBull"}) + 3 * bool(sig & {"goldenCross"}) \
        + 2 * bool(sig & {"volUp", "above50"}) - 6 * bool(sig & {"macdBear", "volDown", "below50"})
    return round(pts, 2)


def past_weeks(tickers: list[str]) -> dict[str, dict]:
    """For each ticker: over the last year, how many Monday-open-to-Friday-close trades of $1,000 beat the
    $10 fee, made money or lost (using each week's first open and last close)."""
    out: dict[str, dict] = {}
    try:
        import yfinance as yf
        df = yf.download(tickers, period="1y", interval="1d", auto_adjust=False, group_by="ticker",
                         progress=False, threads=True)
    except Exception as e:  # noqa: BLE001 - Yahoo down: pick on the setup score alone
        log(f"games: couldn't load a year of prices ({e})")
        return out
    for t in tickers:
        try:
            f = (df[t] if len(tickers) > 1 else df)[["Open", "Close"]].dropna()
        except Exception:  # noqa: BLE001
            continue
        if len(f) < 120:
            continue
        idx = f.index.tz_localize(None) if f.index.tz is not None else f.index
        wk = idx.to_period("W-SUN")
        won = under = lost = 0
        moves = []
        for _, g in f.groupby(wk):
            if len(g) < 3:
                continue
            o, c = float(g["Open"].iloc[0]), float(g["Close"].iloc[-1])
            n = math.floor(STAKE / o)
            if n < 1:
                continue
            gain = n * (c - o)
            moves.append((c / o - 1) * 100)
            if gain > FEE:
                won += 1
            elif gain > 0:
                under += 1
            else:
                lost += 1
        n = won + under + lost
        if n >= 20:
            moves.sort()
            out[t] = {"weeks": n, "won": won, "under": under, "lost": lost,
                      "median": round(moves[len(moves) // 2], 2)}
    return out


def why(s: dict, hist: dict | None, hurdle: float) -> list[str]:
    out = []
    if s.get("m3") is not None and s.get("m1") is not None:
        out.append(f"Up {s['m3']:.0f}% in 3 months and {s['m1']:.1f}% in the last month")
    if s.get("sma50") and s.get("sma200") and s["p"] > s["sma50"] > s["sma200"]:
        out.append("Trading above its 50-day average, which is above its 200-day: a steady uptrend")
    if s.get("rsi") is not None:
        out.append(f"RSI {s['rsi']:.0f}: " + ("buyers in charge without being overbought" if s["rsi"] >= 55
                                              else "cooled off inside its uptrend, with room to run"))
    if s.get("analysts") and s.get("rec"):
        rec = {"strong_buy": "Strong Buy", "buy": "Buy"}.get(s["rec"], s["rec"].replace("_", " ").title())
        tail = f", average target {s['upside']:.0f}% above the price" if s.get("upside") else ""
        out.append(f"{s['analysts']} analysts rate it {rec}{tail}")
    sig = set(s.get("sig") or [])
    names = [n for k, n in (("high20", "a 20-day high"), ("macdBull", "a fresh MACD buy signal"),
                            ("goldenCross", "a golden cross"), ("volUp", "a jump on heavy volume")) if k in sig]
    if names:
        out.append("Just made " + " and ".join(names))
    swing = (s.get("volat") or 0) / math.sqrt(52)
    out.append(f"Typical weekly swing of about {swing:.1f}%, against the {hurdle:.2f}% it needs to clear the $10 fee")
    if hist:
        out.append(f"In the last year, a Monday-to-Friday trade beat the fee in {hist['won']} of {hist['weeks']} weeks")
    out.append("No earnings report or ex-dividend date this week")
    return out


def make_pick(market: dict, week: date, now: datetime) -> dict | None:
    stocks = market.get("stocks") or []
    pool = []
    for strict in (2, 1, 0):
        pool = [s for s in stocks if eligible(s, week, strict)]
        if len(pool) >= 3:
            break
    if not pool:
        log("games: no stock passed the rules this week")
        return None
    ranked = sorted(pool, key=score, reverse=True)[:15]
    hist = past_weeks([s["t"] for s in ranked])
    def total(s):
        h = hist.get(s["t"])
        # A stock's own record: share of weeks that beat the fee, worth up to 50 points
        return score(s) + ((h["won"] / h["weeks"]) * 50 if h else 15)
    ranked.sort(key=total, reverse=True)
    best = ranked[0]
    ix = next(i for i in best["ix"] if i in POOL)
    p = best["p"]
    shares = math.floor(STAKE / p)
    hurdle = FEE / (shares * p) * 100
    buy_at, sell_at, first, last = week_times(week, ix)
    return {
        "week": week.isoformat(), "pickedAt": iso(now),
        "t": best["t"], "s": best.get("s") or best["t"], "n": best.get("n"), "ix": ix, "cur": best.get("cur"),
        "sector": best.get("sector"), "industry": best.get("industry"),
        "ref": num(p, 4), "refDate": best.get("asOf"), "estShares": shares, "hurdle": round(hurdle, 2),
        "buyAt": iso(buy_at), "sellBy": iso(sell_at), "buyDay": first.isoformat(), "sellDay": last.isoformat(),
        "score": round(total(best), 1), "pool": len(pool),
        "facts": {k: num(best.get(k)) for k in ("m1", "m3", "rsi", "upside", "volat", "beta", "fromHi", "recMean")},
        "record": hist.get(best["t"]),
        "why": why(best, hist.get(best["t"]), hurdle),
        "spark": best.get("spark"),
        "runnersUp": [{"t": s["t"], "s": s.get("s") or s["t"], "n": s.get("n"), "score": round(total(s), 1)}
                      for s in ranked[1:4]],
    }


# ------------------------------------------------------------------------------------- buy, sell, score
def bars(t: str, first: date, last: date):
    try:
        import yfinance as yf
        f = yf.Ticker(t).history(start=first.isoformat(), end=(last + timedelta(days=1)).isoformat(),
                                 interval="1d", auto_adjust=False)
        f = f[["Open", "Close"]].dropna()
        return [(ix.date(), float(r["Open"]), float(r["Close"])) for ix, r in f.iterrows()]
    except Exception as e:  # noqa: BLE001
        log(f"games: couldn't load {t}'s prices ({e})")
        return []


def rescore(g: dict) -> None:
    """Work out the buy and the result from the market's prices and, where Bonesy recorded one, the real fill.

    The buy is never Friday's close: it is the real fill when one was recorded, otherwise the week's opening
    price. A gap up at the open therefore doesn't count toward the 1% the trade needs."""
    e, f = g.get("entry"), g.get("fill") or {}
    if not e and not f.get("buy"):
        return
    e = dict(e or {"day": g["buyDay"]})
    e.setdefault("open", e.get("price"))
    price = f.get("buy") or e["open"]
    shares = int(f.get("shares") or math.floor(STAKE / price))
    e.update(price=num(price, 4), shares=shares, cost=num(shares * price), src="fill" if f.get("buy") else "open")
    g["entry"] = e
    x = g.get("exit")
    if not x and f.get("sell"):
        # Sold before the week's close: the round ends with the real sale
        x = g["exit"] = {"day": min(date.today(), date.fromisoformat(g["sellDay"])).isoformat(), "price": f["sell"]}
    if x:
        sell = f.get("sell") or x.get("close") or x["price"]
        if not f.get("sell"):
            x.setdefault("close", x["price"])
        x.update(price=num(sell, 4), value=num(shares * sell), src="fill" if f.get("sell") else "close")
        gain = shares * (sell - price)
        g["result"] = {"gross": num(gain), "net": num(gain - FEE), "pct": num((sell / price - 1) * 100),
                       "outcome": "won" if gain > FEE else "under" if gain > 0 else "lost"}


def settle(g: dict, market: dict, now: datetime) -> bool:
    """Record the week's opening price once its first session has opened and the closing price once its last
    has closed, then score the round."""
    before = json.dumps(g, sort_keys=True)
    first, last = date.fromisoformat(g["buyDay"]), date.fromisoformat(g["sellDay"])
    m = next((s for s in market.get("stocks") or [] if s["t"] == g["t"]), {})
    if not (g.get("entry") or {}).get("open") and now >= datetime.fromisoformat(g["buyAt"].replace("Z", "+00:00")) + timedelta(minutes=20):
        b = bars(g["t"], first, last)
        o = b[0][1] if b and b[0][0] == first else (m.get("o") if m.get("asOf") == first.isoformat() else None)
        if o:
            g["entry"] = {**(g.get("entry") or {}), "day": first.isoformat(), "open": num(o, 4)}
            log(f"games: {g['s']} opened at {o:.2f}")
    if g.get("entry") and not g.get("exit") and now >= datetime.fromisoformat(g["sellBy"].replace("Z", "+00:00")) + timedelta(minutes=30):
        b = [x for x in bars(g["t"], first, last) if x[0] <= last]
        c = b[-1][2] if b and b[-1][0] == last else (m.get("p") if m.get("asOf") == last.isoformat() else None)
        if c:
            g["exit"] = {"day": last.isoformat(), "close": num(c, 4), "price": num(c, 4)}
            log(f"games: {g['s']} closed the week at {c:.2f}")
    rescore(g)
    if g.get("result") and '"result"' not in before:
        log(f"games: {g['s']} round scored: {g['result']['outcome']} ({g['result']['gross']:+.2f})")
    return json.dumps(g, sort_keys=True) != before


def record_fill(week: str | None, buy: float | None, shares: int | None, sell: float | None) -> None:
    """Save the real fill for a week (the latest week if none is given) and score it again."""
    files = sorted(GAMES.glob("*.json"))
    f = GAMES / f"{week}.json" if week else (files[-1] if files else None)
    g = read_json(f, None) if f else None
    if not g:
        sys.exit(f"games: no round for week {week or '(latest)'}")
    fill = dict(g.get("fill") or {})
    for k, v in (("buy", buy), ("shares", shares), ("sell", sell)):
        if v:
            fill[k] = v
    g["fill"] = fill
    rescore(g)
    write_json(f, g, indent=1, ensure_ascii=False)
    log(f"games: recorded the fill for the week of {g['week']}: {fill}")


# ------------------------------------------------------------------------------------------------ build
def upcoming_week(now: datetime) -> date | None:
    """The week to pick for, if now is pick time: Saturday noon UTC through Monday 13:00 UTC."""
    d, wd = now.date(), now.weekday()
    if wd == 5 and now.hour >= 12:
        return d + timedelta(days=2)
    if wd == 6:
        return d + timedelta(days=1)
    if wd == 0 and now.hour < 13:
        return d
    return None


def build():
    now = datetime.now(timezone.utc)
    market = read_json(SITE / "market.json", {}) or {}
    GAMES.mkdir(parents=True, exist_ok=True)

    wk = upcoming_week(now)
    if wk and not (GAMES / f"{wk.isoformat()}.json").exists():
        if market.get("stocks"):
            g = make_pick(market, wk, now)
            if g:
                write_json(GAMES / f"{wk.isoformat()}.json", g, indent=1, ensure_ascii=False)
                log(f"games: week of {wk}: {g['s']} ({g['n']}) at {g['ref']} {g['cur']}")
        else:
            log("games: market.json missing; no pick this run")

    rounds = []
    for f in sorted(GAMES.glob("*.json")):
        g = read_json(f, None)
        if not g or not g.get("t"):
            continue
        if not g.get("exit") and settle(g, market, now):
            write_json(f, g, indent=1, ensure_ascii=False)
        m = next((s for s in market.get("stocks") or [] if s["t"] == g["t"]), {})
        if not g.get("exit") and m.get("p"):
            g["last"] = {"price": num(m["p"], 4), "asOf": m.get("asOf")}
        rounds.append(g)

    done = [g for g in rounds if g.get("result")]
    tally = {k: sum(1 for g in done if g["result"]["outcome"] == k) for k in ("won", "under", "lost")}
    # Totals by currency, since S&P 500 rounds are in US$ and TSX rounds in CA$
    money: dict[str, dict] = {}
    for g in done:
        c = money.setdefault(g.get("cur") or "USD", {"gross": 0.0, "net": 0.0, "rounds": 0})
        c["gross"] += g["result"]["gross"]
        c["net"] += g["result"]["net"]
        c["rounds"] += 1
    streak, kind = 0, None
    for g in reversed(done):
        o = g["result"]["outcome"] == "won"
        if kind is None:
            kind = o
        if o != kind:
            break
        streak += 1
    write_json(SITE / "games.json", {
        "generated": iso(now), "stake": STAKE, "fee": FEE,
        "rounds": list(reversed(rounds)),
        "tally": {**tally, "played": len(done)},
        "money": {k: {kk: round(vv, 2) if isinstance(vv, float) else vv for kk, vv in v.items()} for k, v in money.items()},
        "streak": {"n": streak, "won": bool(kind)} if done else None,
    }, ensure_ascii=False)
    log(f"games.json: {len(rounds)} rounds, {len(done)} scored")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--week", help="Monday of the week, e.g. 2026-12-14 (default: the latest round)")
    ap.add_argument("--buy", type=float, help="the price the shares were really bought at")
    ap.add_argument("--shares", type=int, help="how many shares were really bought")
    ap.add_argument("--sell", type=float, help="the price the shares were really sold at")
    a = ap.parse_args()
    if a.buy or a.shares or a.sell:
        record_fill(a.week, a.buy, a.shares, a.sell)
    build()
