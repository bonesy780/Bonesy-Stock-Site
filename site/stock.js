// Point search engines at this exact page (canonical link and description), since the page is filled in by script.
function seoMeta(url, desc) {
  const set = (sel, make, attr, val) => {
    let el = document.head.querySelector(sel);
    if (!el) { el = make(); document.head.appendChild(el); }
    el.setAttribute(attr, val);
  };
  set('link[rel="canonical"]', () => Object.assign(document.createElement("link"), { rel: "canonical" }), "href", url);
  set('meta[property="og:url"]', () => { const m = document.createElement("meta"); m.setAttribute("property", "og:url"); return m; }, "content", url);
  set('meta[name="description"]', () => Object.assign(document.createElement("meta"), { name: "description" }), "content", desc);
  set('meta[property="og:description"]', () => { const m = document.createElement("meta"); m.setAttribute("property", "og:description"); return m; }, "content", desc);
}

// A stock's own search-friendly page (stocks/AAPL.html, made by build_stock_pages.py) names its stock here
const PAGE_T = (document.body && document.body.dataset.t) || "";

(async function () {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const money = (v, cur) => v == null ? "–" : new Intl.NumberFormat(undefined, {
    style: "currency", currency: cur, maximumFractionDigits: v >= 1000 || cur === "JPY" || cur === "KRW" ? 0 : 2,
  }).format(v);
  const plain = (v, cur) => v == null ? "–" : v.toLocaleString(undefined, { maximumFractionDigits: v >= 1000 || cur === "JPY" || cur === "KRW" ? 0 : 2 });
  const pct = (v) => v == null ? '<span class="num">–</span>' :
    `<span class="num ${v >= 0 ? "up" : "down"}">${v >= 0 ? "+" : ""}${v.toFixed(2)}%</span>`;
  const big = (v) => {
    if (v == null) return "–";
    for (const [n, s] of [[1e12, "T"], [1e9, "B"], [1e6, "M"]]) if (v >= n) return "$" + (v / n).toFixed(v / n >= 100 ? 0 : 1) + s;
    return "$" + Math.round(v);
  };

  let stocks, details = {};
  try {
    stocks = await (await fetch("stocks.json", { cache: "no-cache" })).json();
  } catch (e) {
    $("updated").textContent = "Stock list could not be loaded.";
    return;
  }
  // Extra facts (market cap, analysts, dividends) for stocks the main page covers
  fetch("data.json", { cache: "no-cache" }).then((r) => r.json()).then((d) => {
    if (!$("updated").querySelector(".live-dot")) UI.updated(d.generated);
    const all = d.indexes.flatMap((i) => i.top.concat(i.largest || [])).concat(d.buyIdeas, d.sellIdeas || [], d.watchlist);
    for (const s of all) details[s.ticker] = { ...details[s.ticker], ...s };
    if (current) renderQuote();
  }).catch(() => { $("updated").textContent = ""; });

  // ---- search
  const q = $("q"), list = $("results");
  let matches = [], active = -1;
  const norm = (s) => s.toLowerCase().normalize("NFKD").replace(/[^\w ]/g, "");
  function search(text) {
    const t = norm(text.trim());
    if (!t) return [];
    const scored = [];
    for (const s of stocks) {
      const sym = s.s.toLowerCase(), tick = s.t.toLowerCase(), name = norm(s.n);
      let score = sym === t || tick === t ? 0 : sym.startsWith(t) ? 1 : name.startsWith(t) ? 2
        : name.split(" ").some((w) => w.startsWith(t)) ? 3 : name.includes(t) || tick.includes(t) ? 4 : -1;
      if (score >= 0) scored.push([score, s.n.length, s]);
    }
    return scored.sort((a, b) => a[0] - b[0] || a[1] - b[1]).slice(0, 8).map((x) => x[2]);
  }
  let showingRecent = false;
  // Symbols the price service found that aren't in stocks.json, by ticker
  const found = {};
  const recentList = () => (window.UI ? UI.Recent.list() : []).filter((t) => !current || t !== current.t)
    .map((t) => stocks.find((x) => x.t === t)).filter(Boolean).slice(0, 6);
  function showResults() {
    list.hidden = !matches.length;
    q.setAttribute("aria-expanded", String(matches.length > 0));
    list.innerHTML = (showingRecent && matches.length ? `<li role="presentation" class="res-head">Recently viewed</li>` : "") + matches.map((s, n) => `
      <li role="option" id="opt${n}" aria-selected="${n === active}" data-t="${esc(s.t)}">
        <span class="nm">${esc(s.n)}</span>
        <span class="tk">${esc(s.s)}${UI.where(s) ? " · " + esc(UI.where(s)) : ""}${s.cur ? " · " + esc(s.cur) : ""}</span>
      </li>`).join("");
    if (active >= 0) q.setAttribute("aria-activedescendant", "opt" + active); else q.removeAttribute("aria-activedescendant");
  }
  // Symbols outside the site's lists (a new listing, say) come from the price service, after a pause in typing
  let liveSeq = 0;
  q.addEventListener("input", async () => {
    showingRecent = false; matches = search(q.value); active = matches.length ? 0 : -1; showResults();
    const mine = ++liveSeq, text = q.value, have = matches;
    // A typed ticker can belong to more than one listing (BB is BlackBerry in Toronto in CA$ and on the
    // NYSE in US$), so ask the price service even when the site's own list fills the drop-down
    const typed = text.trim().toUpperCase(), tickerLike = /^[A-Z][A-Z0-9.\-]{0,9}$/.test(typed);
    if ((have.length >= 8 && !tickerLike) || !(window.Live && Live.on)) return;
    await new Promise((r) => setTimeout(r, 250));
    if (mine !== liveSeq) return;
    let more = await UI.searchLive(text, have);
    if (mine !== liveSeq) return;
    if (have.length >= 8) {
      // Only the exact symbol is worth adding to a full list; it goes right after the site's own exact matches
      more = more.filter((m) => m.t.toUpperCase() === typed);
      if (!more.length) return;
      for (const m of more) found[m.t] = m;
      const exact = have.filter((h) => h.s.toUpperCase() === typed || h.t.toUpperCase() === typed);
      matches = exact.concat(more, have.filter((h) => !exact.includes(h))).slice(0, 10);
      if (active < 0) active = 0;
      showResults();
      return;
    }
    // Nothing anywhere yet (a ticker so new that search doesn't know it): offer to look the symbol up directly
    if (!have.length && !more.length) more.push(...UI.typedTicker(text));
    if (!more.length) return;
    for (const m of more) found[m.t] = m;
    matches = have.concat(more).slice(0, 10); if (active < 0) active = 0; showResults();
  });
  q.addEventListener("focus", () => { if (q.value.trim()) return; showingRecent = true; matches = recentList(); active = -1; showResults(); });
  q.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!matches.length) return;
      e.preventDefault();
      active = (active + (e.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length;
      showResults();
    } else if (e.key === "Enter" && matches[active]) {
      e.preventDefault();
      pick(matches[active].t);
    } else if (e.key === "Escape") {
      matches = []; showResults();
    }
  });
  list.addEventListener("pointerdown", (e) => {
    const li = e.target.closest("li[data-t]");
    if (li) { e.preventDefault(); pick(li.dataset.t); }
  });
  q.addEventListener("blur", () => { liveSeq++; matches = []; showResults(); });

  // ---- quote and chart
  const RANGES = [["1D", 1], ["5D", 5], ["1M", 30], ["3M", 91], ["6M", 182], ["YTD", "ytd"], ["1Y", 365], ["5Y", 1826], ["All", 0], ["Custom", "custom"]];
  let current = null, hist = null;
  let range = (() => { try { return localStorage.getItem("lookupRange"); } catch { return null; } })() || "1Y";
  if (!RANGES.some((x) => x[0] === range)) range = "1Y";
  // The reader's own start and end dates for the Custom range, as YYYY-MM-DD (empty means not chosen yet)
  let custom = (() => {
    try { const v = JSON.parse(localStorage.getItem("lookupCustom")); if (v && typeof v.from === "string" && typeof v.to === "string") return v; } catch {}
    return { from: "", to: "" };
  })();
  const isoDay = (ts) => new Date(ts * 1000).toISOString().slice(0, 10);
  const dayTs = (iso) => { const t = Date.parse(iso + "T00:00:00Z"); return isNaN(t) ? null : t / 1000; };
  const shortDate = (iso, withYear = true) => new Date(iso + "T12:00:00Z").toLocaleDateString(undefined, { month: "short", day: "numeric", ...(withYear ? { year: "numeric" } : {}), timeZone: "UTC" });
  // The custom window clamped to the history on hand: [from, to] as YYYY-MM-DD, earliest first
  function customSpan() {
    const d = hist && hist.d;
    if (!d || !d.length) return null;
    const first = isoDay(d[0][0]), last = isoDay(d[d.length - 1][0]);
    let from = custom.from || isoDay(d[d.length - 1][0] - 365 * 86400), to = custom.to || last;
    if (from > to) [from, to] = [to, from];
    if (from < first) from = first;
    if (from > last) from = last;
    if (to > last) to = last;
    if (to < first) to = first;
    if (from > to) from = to;
    return { from, to, first, last };
  }

  // ---- technical indicators, worked out in the browser from the closing prices
  function sma(c, n) {
    const out = Array(c.length).fill(null);
    let sum = 0;
    for (let i = 0; i < c.length; i++) {
      sum += c[i];
      if (i >= n) sum -= c[i - n];
      if (i >= n - 1) out[i] = sum / n;
    }
    return out;
  }
  // Exponential average, seeded with the plain average of the first n values; skips leading gaps
  function ema(c, n) {
    const out = Array(c.length).fill(null);
    const f = c.findIndex((v) => v != null);
    if (f < 0 || c.length - f < n) return out;
    const k = 2 / (n + 1);
    let e = 0;
    for (let i = f; i < f + n; i++) e += c[i] / n;
    out[f + n - 1] = e;
    for (let i = f + n; i < c.length; i++) out[i] = e = c[i] * k + e * (1 - k);
    return out;
  }
  function bollinger(c, n = 20, w = 2) {
    const mid = sma(c, n), up = Array(c.length).fill(null), lo = Array(c.length).fill(null);
    for (let i = n - 1; i < c.length; i++) {
      let v = 0;
      for (let j = i - n + 1; j <= i; j++) v += (c[j] - mid[i]) ** 2;
      const sd = Math.sqrt(v / n);
      up[i] = mid[i] + w * sd; lo[i] = mid[i] - w * sd;
    }
    return { mid, up, lo };
  }
  // Wilder's relative strength index
  function rsi(c, n = 14) {
    const out = Array(c.length).fill(null);
    let g = 0, l = 0;
    const val = () => (g === 0 && l === 0 ? 50 : l === 0 ? 100 : 100 - 100 / (1 + g / l));
    for (let i = 1; i < c.length; i++) {
      const ch = c[i] - c[i - 1], up = Math.max(ch, 0), dn = Math.max(-ch, 0);
      if (i <= n) {
        g += up / n; l += dn / n;
        if (i === n) out[i] = val();
      } else {
        g = (g * (n - 1) + up) / n; l = (l * (n - 1) + dn) / n;
        out[i] = val();
      }
    }
    return out;
  }
  function macd(c, fast = 12, slow = 26, sig = 9) {
    const a = ema(c, fast), b = ema(c, slow);
    const line = c.map((_, i) => (a[i] != null && b[i] != null ? a[i] - b[i] : null));
    const signal = ema(line, sig);
    const hist = line.map((v, i) => (v != null && signal[i] != null ? v - signal[i] : null));
    return { line, signal, hist };
  }

  // Overlays share the price scale; panels get their own strip under the chart.
  // The same period keeps the same color, solid for simple and dashed for exponential averages.
  const INDICATORS = [
    { id: "sma20", label: "SMA 20", color: "--ind-a", calc: (c) => sma(c, 20), help: "Simple moving average: the average close over the last 20 bars" },
    { id: "sma50", label: "SMA 50", color: "--ind-b", calc: (c) => sma(c, 50), help: "Simple moving average: the average close over the last 50 bars" },
    { id: "sma200", label: "SMA 200", color: "--ind-c", calc: (c) => sma(c, 200), help: "Simple moving average over 200 bars, the usual long-term trend line" },
    { id: "ema20", label: "EMA 20", color: "--ind-a", dash: true, calc: (c) => ema(c, 20), help: "Exponential moving average over 20 bars, weighted toward recent prices" },
    { id: "ema50", label: "EMA 50", color: "--ind-b", dash: true, calc: (c) => ema(c, 50), help: "Exponential moving average over 50 bars, weighted toward recent prices" },
    { id: "bb", label: "Bollinger", color: "--ind-band", help: "Bollinger Bands: a 20-bar average with bands two standard deviations above and below" },
    { id: "vol", label: "Volume", color: "--muted", panel: true, help: "Shares traded in each bar, green when the price closed up and red when it closed down" },
    { id: "rsi", label: "RSI 14", color: "--ind-b", panel: true, help: "Relative Strength Index over 14 bars: above 70 is often read as overbought, below 30 as oversold" },
    { id: "macd", label: "MACD", color: "--accent", panel: true, help: "MACD (12, 26, 9): the gap between 12- and 26-bar exponential averages, its 9-bar signal line, and the difference as bars" },
  ];
  const shown = new Set((() => {
    try { const v = JSON.parse(localStorage.getItem("lookupInd")); if (Array.isArray(v)) return v; } catch {}
    return ["vol"];
  })().filter((id) => INDICATORS.some((m) => m.id === id)));

  // Plain-language notes shown under the chart: what each tool is and why traders use it.
  // `ids` are the toggles each note covers, so the notes for what's switched on stand out.
  const EXPLAIN = [
    { ids: ["cmp"], title: "Compare with an index",
      what: "Draws one of the eight market indexes on the same chart. Every line then shows its % change from the start of the chart, so a $20 stock and a 40,000-point index can sit side by side.",
      why: "It answers \u201cdid this stock beat the market?\u201d A stock that rose 10% while its index rose 20% actually lagged. Traders call this relative strength, and fund managers judge themselves against an index (their benchmark)." },
    { ids: ["sma20", "sma50", "sma200"], title: "SMA: simple moving average (20, 50, 200)",
      what: "The average closing price over the last 20, 50 or 200 bars, redrawn for every bar. It smooths out the day-to-day noise so the trend is easier to see. 20 is roughly a month of trading days, 50 a quarter, and 200 most of a year.",
      why: "A price above its average suggests an uptrend, and below suggests a downtrend. The 200-day is the line many big investors watch. When the 50-day crosses above the 200-day, traders call it a \u201cgolden cross\u201d (bullish), and the reverse is a \u201cdeath cross\u201d (bearish). The averages also often act as support or resistance, levels where the price tends to pause or bounce." },
    { ids: ["ema20", "ema50"], title: "EMA: exponential moving average (20, 50)",
      what: "Like the SMA, but recent prices count more than older ones, so it turns faster when the price changes direction. It's drawn dashed, in the same color as the SMA with the same period.",
      why: "Short-term traders like it because it reacts sooner than an SMA. The price crossing its EMA, or a fast EMA crossing a slow one, is a common entry or exit signal. The catch is more false signals when the market moves sideways." },
    { ids: ["bb"], title: "Bollinger Bands (20, 2)",
      what: "A 20-bar average with a band two standard deviations above and below it. The bands widen when the price swings a lot and narrow when it's calm. Most closes land inside the bands.",
      why: "A price pushing the upper band is stretched to the upside, and the lower band to the downside. Traders watch for it to snap back toward the middle. A \u201csqueeze\u201d (very narrow bands) often comes before a big move, though it doesn't tell you which way." },
    { ids: ["vol"], title: "Volume",
      what: "How many shares changed hands in each bar. Green bars are bars where the price closed up, and red where it closed down.",
      why: "Volume shows how much conviction is behind a move. A breakout on heavy volume is taken more seriously than one on light volume, and a rally on shrinking volume can mean buyers are running out. Unusual spikes often come with news or earnings." },
    { ids: ["rsi"], title: "RSI: Relative Strength Index (14)",
      what: "A score from 0 to 100 comparing the size of recent gains with recent losses over 14 bars. The shaded zone runs from 30 to 70.",
      why: "Above 70 is often read as overbought (it may have run up too fast), and below 30 as oversold (it may have dropped too far). Traders also look for divergence: the price makes a new high but RSI doesn't, a hint that momentum is fading. In a strong trend RSI can stay high or low for a long time, so it's best used with other signals." },
    { ids: ["macd"], title: "MACD (12, 26, 9)",
      what: "The gap between a fast (12-bar) and a slow (26-bar) EMA, drawn as the blue line. The orange signal line is a 9-bar average of the blue line, and the bars show the difference between the two.",
      why: "It tracks momentum and trend changes. The blue line crossing above the signal line is a common buy signal, and crossing below is a common sell signal. The line crossing zero means the short-term trend has moved above or below the longer one. Growing bars mean momentum is building, and shrinking bars mean it's fading." },
  ];

  // ---- compare with the eight market indexes from the main page
  const COMPARE = [
    ["^GSPTSE", "TSX"], ["^GSPC", "S&P 500"], ["^NDX", "Nasdaq-100"], ["^DJI", "Dow"],
    ["^N225", "Nikkei 225"], ["^KS200", "KOSPI 200"], ["^TWII", "Taiwan 50"],
  ].map(([t, label], k) => ({ t, label, color: `--cmp-${k + 1}` }));
  const compare = new Set((() => {
    try { const v = JSON.parse(localStorage.getItem("lookupCmp")); if (Array.isArray(v)) return v; } catch {}
    return [];
  })().filter((t) => COMPARE.some((c) => c.t === t)));
  const cmpHist = {};
  let explainOpen = (() => { try { return localStorage.getItem("lookupExplain") !== "0"; } catch { return true; } })();
  async function loadCmp(t) {
    if (cmpHist[t]) return;
    cmpHist[t] = "loading";
    let h;
    try {
      h = await (await fetch(`hist/${encodeURIComponent(t.replace("^", "_"))}.json`, { cache: "no-cache" })).json();
    } catch (e) {
      h = { d: [], i: [] };
    }
    if (window.Live && Live.on) {
      try { const live = await Live.chart(t, "5d"); if (live.i && live.i.length) h.i = cleanVolume(live.i); } catch (e) { /* keep saved prices */ }
    }
    cmpHist[t] = h;
    if (!current || !hist || document.querySelector("#chart .tip:not([hidden])")) return;
    // Redraw without losing keyboard focus on the toggle that was pressed
    const f = document.activeElement && document.activeElement.closest && document.activeElement.closest(".chip");
    const sel = f ? (f.dataset.c ? `.chip[data-c="${CSS.escape(f.dataset.c)}"]` : `.chip[data-i="${f.dataset.i}"]`) : null;
    renderQuote();
    if (sel) { const again = $("quote").querySelector(sel); if (again) again.focus(); }
  }
  // Indexes ready to draw against the stock on screen
  const comparing = () => COMPARE.filter((c) => compare.has(c.t) && c.t !== current.t
    && cmpHist[c.t] && cmpHist[c.t] !== "loading" && cmpHist[c.t].d && cmpHist[c.t].d.length);
  // For each time, the index's latest close at or before it (markets close at different hours)
  function align(src, times) {
    const out = [];
    let k = -1;
    for (const t of times) {
      while (k + 1 < src.length && src[k + 1][0] <= t) k++;
      out.push(k >= 0 ? src[k][1] : null);
    }
    return out;
  }

  // ---- drawings: lines, zones and notes the reader adds to the chart, kept per stock in this browser.
  // Each point is [unix time, price], so drawings stay put when the range or overlays change.
  const DRAW_TOOLS = [
    ["hline", "Level", "Click to draw a horizontal line at a price, e.g. a high, low, support or resistance"],
    ["trend", "Trend line", "Drag from one point to another to draw a line; its label shows the move between the two ends (choose what it shows under Label)"],
    ["rect", "Zone", "Drag to shade a box over a stretch of time and prices"],
    ["text", "Note", "Click where you want a text note, type it and press Enter"],
    ["erase", "Erase", "Click a drawing to remove it"],
  ];
  // What the label at the end of a trend line shows
  const LINE_LABELS = [
    ["pct", "% change", "How far the price moved between the two ends, in percent"],
    ["price", "Price change", "The move in the stock's own currency, per share"],
    ["both", "Price and %", "The move per share and in percent"],
    ["yearly", "% per year", "The move as a yearly rate, so short and long lines can be compared"],
    ["perday", "Per day", "The average move per calendar day (or per week for slow, cheap moves), per share and in percent"],
    ["span", "Time span", "The % move and how long it took"],
    ["k10", "$10,000 becomes", "What $10,000 put in at the start of the line would be worth at the end (before fees and dividends)"],
    ["all", "Everything", "Price change, %, time span and yearly rate together"],
  ];
  let lineLabel = (() => { try { return localStorage.getItem("lineLabel") || "pct"; } catch { return "pct"; } })();
  if (!LINE_LABELS.some((x) => x[0] === lineLabel)) lineLabel = "pct";
  let tool = null, drawings = [], lastS = null, dragging = false;
  const drawKey = (t) => "lookupDraw:" + t;
  const loadDraw = (t) => { try { const v = JSON.parse(localStorage.getItem(drawKey(t))); return Array.isArray(v) ? v : []; } catch { return []; } };
  const saveDraw = () => { try { localStorage.setItem(drawKey(current.t), JSON.stringify(drawings)); } catch {} };

  // Chips under the search box for the stocks looked up lately
  function renderRecent() {
    const el = $("recent");
    if (!el) return;
    const l = recentList();
    el.hidden = !l.length;
    el.innerHTML = l.length ? `<span class="muted">Recent:</span>` + l.map((x) => `<a class="chip" href="?t=${encodeURIComponent(x.t)}" data-t="${esc(x.t)}">${esc(x.s)}</a>`).join("") : "";
  }
  // The other-listing links open in place (they work as plain links too, e.g. opened in a new tab)
  $("quote").addEventListener("click", (e) => {
    const a = e.target.closest(".other-listings a[data-t]");
    if (!a || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    pick(a.dataset.t);
  });
  $("recent")?.addEventListener("click", (e) => {
    const a = e.target.closest("a[data-t]");
    if (!a || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    pick(a.dataset.t);
    window.scrollTo({ top: 0 });
  });

  // A symbol outside the site's lists: chart it from the price service's full history
  async function pickLive(t, push) {
    if (!(window.Live && Live.on)) return false;
    let h;
    try { h = await Live.history(t); } catch (e) { return false; }
    // A symbol Yahoo knows but that hasn't traded yet (an IPO before its first trade) still gets its page
    if (!h || !Array.isArray(h.d) || (!h.d.length && !h.n)) return false;
    const f = found[t] || {};
    const first = h.first != null ? new Date(h.first * 1000).toISOString().slice(0, 10) : null;
    const s = { t, s: t, n: h.n || f.n || t, x: h.x || f.x, cur: h.cur || "USD", region: "", ix: [], live: true,
      // A stock that started trading within the last few months shows as a new listing
      ...(first && Date.now() - Date.parse(first) < 183 * 86400000 ? { ipo: { d: first } } : {}) };
    stocks.push(s);
    await pick(t, push, { d: h.d, df: h.df, i: h.i || [], post: h.post || null, hi52: h.hi52, lo52: h.lo52 });
    return true;
  }

  async function pick(t, push = true, preloaded = null) {
    const s = stocks.find((x) => x.t === t);
    if (!s) {
      matches = []; showResults(); q.blur();
      $("quote").innerHTML = `<div class="panel quote"><div class="empty">Looking up ${esc(t)}…</div></div>`;
      if (await pickLive(t, push)) return;
      $("quote").innerHTML = `<div class="panel quote"><div class="empty">${esc(t)} isn't a stock TopTicker can find${window.Live && Live.on ? "" : " (it only covers the stocks in its markets and new listings it adds by hand)"}. Check the symbol, or search by company name above.</div></div>`;
      return;
    }
    matches = []; showResults();
    q.value = ""; q.blur();
    current = s; hist = null;
    drawings = loadDraw(t);
    // On a stock's own page (stocks/AAPL.html) the address stays; elsewhere it becomes stock.html?t=...
    if (push && t !== PAGE_T) history.replaceState(null, "", (PAGE_T ? "stock.html" : "") + "?t=" + encodeURIComponent(t));
    document.title = `${s.s}${s.n && s.n !== s.s ? " (" + s.n + ")" : ""} Stock Price and Chart · TopTicker`;
    seoMeta(s.index || s.live ? `https://www.topticker.ca/stock.html?t=${encodeURIComponent(t)}` : `https://www.topticker.ca/stocks/${encodeURIComponent(t)}.html`, `${s.n || s.s} (${s.s}) stock price, chart from one day to all time, returns, financials, analyst ratings and price targets on TopTicker.`);
    // the default stock shown on a bare visit doesn't count as looked up
    if (window.UI && (push || (new URLSearchParams(location.search).get("t") || PAGE_T) === t)) UI.Recent.add(t);
    renderRecent();
    renderQuote();
    if (window.renderFund) window.renderFund(t, s);
    if (preloaded) hist = preloaded;
    else {
      try {
        hist = await (await fetch(`hist/${encodeURIComponent(t.replace("^", "_"))}.json`, { cache: "no-cache" })).json();
      } catch (e) {
        hist = { d: [], i: [] };
      }
    }
    if (hist && Array.isArray(hist.i)) hist.i = cleanVolume(hist.i);
    if (current === s) renderQuote();
    if (current === s && !preloaded) await goLive(s);
  }

  // Yahoo sometimes reports a 5-minute bar with a huge volume that never happened (191.6M shares in
  // one bar of ANT on Dec 23, 2026, more than its whole day's 151M). Blank a bar's volume when it is
  // over 30 times the day's typical bar and more than all the day's other bars together.
  function cleanVolume(i) {
    const byDay = {};
    for (const p of i) (byDay[dayOf(p[0])] ||= []).push(p);
    const bad = new Set();
    for (const bars of Object.values(byDay)) {
      const v = bars.map((p) => p[2]).filter((x) => x > 0).sort((a, b) => a - b);
      if (v.length < 10) continue;
      const mid = v[v.length >> 1], sum = v.reduce((a, x) => a + x, 0);
      for (const p of bars) if (p[2] > 30 * mid && p[2] > sum - p[2]) bad.add(p);
    }
    return bad.size ? i.map((p) => (bad.has(p) ? [p[0], p[1], null] : p)) : i;
  }

  // Swap in today's live prices from the price service, keeping the saved history for longer ranges
  async function goLive(s) {
    if (!(window.Live && Live.on) || !hist) return;
    let live;
    let quote = {};
    try { [live, quote] = await Promise.all([Live.chart(s.t, "5d"), Live.quotes([s.t]).catch(() => ({}))]); } catch (e) { return; }
    if (current !== s || !live.i || !live.i.length) return;
    // The quote's previous close is yesterday's; the 5-day chart's is the close before its first day
    const prevClose = quote[s.t] && quote[s.t].prevClose;
    hist.i = live.i = cleanVolume(live.i);
    hist.post = live.post || null;
    // The last 5-minute bar can lag the latest trade, so end the line on the live price
    const lastBar = live.i[live.i.length - 1];
    if (live.price != null) live.i[live.i.length - 1] = [lastBar[0], live.price, lastBar[2]];
    const [ts, price] = live.i[live.i.length - 1];
    const day = (t) => new Date(t * 1000).toISOString().slice(0, 10);
    // Today's volume so far, from the 5-minute bars, for the daily volume bar
    const today = live.i.filter((p) => day(p[0]) === day(ts) && p[2] != null);
    const vol = today.length ? today.reduce((a, p) => a + p[2], 0) : null;
    const d = hist.d;
    // Yahoo's daily closes can skip a day (Dec 22, 2026 went missing for every US stock), and the
    // saved file can trail by a day or two. Add each day of 5-minute prices before today that the
    // daily closes lack, ending on its last bar, and end the day before today on the quote's
    // previous close. Otherwise the 1D change is measured from an older close.
    const have = new Set(d.map((p) => day(p[0])));
    const first = d.length ? day(d[0][0]) : "";
    for (const x of [...new Set(live.i.map((p) => day(p[0])))]) {
      if (x >= day(ts) || x < first || have.has(x)) continue;
      const bars = live.i.filter((p) => day(p[0]) === x);
      const v = bars.reduce((a, p) => a + (p[2] || 0), 0);
      const at = Date.parse(x + "T00:00:00Z") / 1000;
      let k = d.length;
      while (k > 0 && d[k - 1][0] > at) k--;
      d.splice(k, 0, [at, bars[bars.length - 1][1], v || null]);
    }
    let y = d.length - 1;
    while (y >= 0 && day(d[y][0]) >= day(ts)) y--;
    if (prevClose > 0 && y >= 0 && Math.abs(d[y][1] / prevClose - 1) < 0.2) d[y] = [d[y][0], prevClose, d[y][2]];
    if (!d.length || day(d[d.length - 1][0]) < day(ts)) d.push([ts, price, vol]);
    else d[d.length - 1] = [d[d.length - 1][0], price, vol ?? d[d.length - 1][2]];
    const open = Date.now() / 1000 - ts < 30 * 60;
    $("updated").innerHTML = `<span class="live-dot ${open ? "on" : ""}" aria-hidden="true"></span>${open ? "Live" : "Market closed"} · ${Live.stamp(new Date())}`;
    // Keep the hover tooltip steady: only redraw when no one is pointing at the chart
    if (!dragging && !document.querySelector("#chart .tip:not([hidden])") && !document.querySelector("#chart .draw-note")) renderQuote();
  }
  if (window.Live && Live.on) {
    let first = true;
    Live.every(60000, () => { if (first) { first = false; return; } return current && hist && goLive(current); });
  }

  // The bars behind the chart. `all` runs at one steady pace (5-minute, daily,
  // weekly or monthly) and starts before the visible window when it can, so
  // moving averages are already warmed up at the left edge. `start` is where
  // the visible window begins.
  const DAY = 86400;
  const dayOf = (ts) => new Date(ts * 1000).toISOString().slice(0, 10);
  // The saved history is daily for the last couple of years and thinner before that
  // (newer builds say where the daily stretch starts; older ones are worked out from the gaps)
  function dailyFrom(d) {
    if (Number.isInteger(hist.df) && hist.df >= 0 && hist.df < d.length) return hist.df;
    let k = d.length - 1;
    while (k > 0 && d[k][0] - d[k - 1][0] < 6.5 * DAY) k--;
    return k;
  }
  const addVol = (a, b) => (a == null && b == null ? null : (a || 0) + (b || 0));
  // One bar per week or month: [time, last close, volume, extremes], where extremes
  // holds the highest and lowest closes inside the bar as [time, close] (in date
  // order, leaving out the last close itself) so the line still reaches the real peaks.
  function bucket(d, key) {
    const out = [];
    let last, hi, lo;
    const finish = () => {
      const b = out[out.length - 1];
      if (b) b[3] = [hi, lo].filter((p, n, a) => p[0] !== b[0] && a.indexOf(p) === n).sort((x, y) => x[0] - y[0]);
    };
    for (const p of d) {
      const k = key(p[0]);
      if (out.length && k === last) {
        const prev = out[out.length - 1];
        out[out.length - 1] = [p[0], p[1], addVol(prev[2], p[2])];
        if (p[1] > hi[1]) hi = [p[0], p[1]];
        if (p[1] < lo[1]) lo = [p[0], p[1]];
      } else {
        finish();
        out.push([p[0], p[1], p[2] ?? null]);
        last = k; hi = lo = [p[0], p[1]];
      }
    }
    finish();
    return out;
  }
  const weekOf = (ts) => Math.floor((ts / DAY + 3) / 7);
  const monthOf = (ts) => { const t = new Date(ts * 1000); return t.getUTCFullYear() * 12 + t.getUTCMonth(); };

  // Ranges the saved history reaches: a new listing only has the short ones, plus All.
  // The days each range needs, less a week of slack, must lie between the first and last close.
  function reaches(r) {
    const d = hist && hist.d;
    if (!d || !d.length || r === "1D" || r === "5D" || r === "All" || r === "Custom") return true;
    const n = RANGES.find((x) => x[0] === r)[1];
    if (n === "ytd") return true;
    return d[d.length - 1][0] - d[0][0] >= (n - 7) * DAY;
  }
  // The range on screen: the reader's choice, or All when the history is shorter than it
  const shownRange = () => (reaches(range) ? range : "All");

  // The price a new listing's change is measured from on its first days: the IPO price when known
  const ipoBase = () => (current && current.ipo && current.ipo.p) || null;

  function series() {
    const d = hist.d, intra = hist.i, range = shownRange();
    if (!d.length) return { pts: [], all: [], start: 0, base: null };
    const done = (all, start, base, more) => ({ all, start, pts: all.slice(start), base: base ?? all[start][1], ...more });
    // Fewer than two daily closes (a stock's first day or two): draw its 5-minute prices
    // for every range, measured from the IPO price, since one or two dots make no chart
    const early = d.length < 3 && intra.length > 1;
    if (range === "1D" || range === "5D" || early) {
      if (intra.length) {
        const days = [...new Set(intra.map((p) => dayOf(p[0])))];
        const keep = early && range !== "1D" ? days : days.slice(range === "1D" ? -1 : -5);
        const start = intra.findIndex((p) => dayOf(p[0]) >= keep[0]);
        const before = d.filter((p) => dayOf(p[0]) < keep[0]);
        const base = before.length ? before[before.length - 1][1] : ipoBase() ?? intra[start][1];
        return done(intra, start, base, { intraday: true, unit: "5-minute", early });
      }
      const all = d.slice(dailyFrom(d));
      return done(all, Math.max(0, all.length - (range === "1D" ? 2 : 6)), all.length < 2 ? ipoBase() : null, { unit: "daily" });
    }
    let end = d[d.length - 1][0];
    const r = RANGES.find((x) => x[0] === range)[1];
    let from = 0, src = d;
    if (r === "custom") {
      // A window the reader picked: bars after the end date are dropped before anything
      // else, so the line, indicators and change all stop on that day
      const c = customSpan();
      from = dayTs(c.from);
      const to = dayTs(c.to) + DAY - 1;
      src = d.filter((p) => p[0] <= to);
      end = src[src.length - 1][0];
    } else if (r === "ytd") from = Date.UTC(new Date(end * 1000).getUTCFullYear(), 0, 1) / 1000;
    else if (r) from = end - r * DAY;
    const df = Math.min(dailyFrom(d), src.length - 1);
    // A listing too new for a line (one close and no 5-minute prices): measure from the IPO price
    if (d.length < 2) return done(d, 0, ipoBase(), { unit: "daily" });
    let all, unit;
    if (df === 0 || from >= src[df][0] - 5 * DAY) { all = src.slice(df); unit = "daily"; }
    else if (end - Math.max(from, src[0][0]) <= 6.5 * 365 * DAY) { all = bucket(src, weekOf); unit = "weekly"; }
    else { all = bucket(src, monthOf); unit = "monthly"; }
    let idx = all.findIndex((p) => p[0] >= from);
    if (idx < 0) idx = all.length - 1;
    // A custom window of a single day still needs a line, so reach back one more bar
    if (r === "custom" && idx === all.length - 1 && idx > 0) idx--;
    // A new listing's whole history on screen: measure from the IPO price, as the note above the chart does
    const ipo = current && current.ipo;
    if (idx === 0 && ipoBase() && ipo.d && dayOf(all[0][0]) <= ipo.d) return done(all, 0, ipoBase(), { unit, from, end });
    // start from the last close before the window so the change matches the usual definition
    return done(all, idx > 0 ? idx - 1 : 0, null, { unit, from, end });
  }

  // A new listing's first trading day, IPO price and move since
  function ipoNote(s) {
    if (!s.ipo || !s.ipo.d) return "";
    const day = new Date(s.ipo.d + "T12:00:00Z").toLocaleDateString(undefined, { dateStyle: "medium" });
    const d = hist && hist.d, last = d && d.length ? d[d.length - 1][1] : null;
    const days = d && d.length ? new Set(d.map((p) => dayOf(p[0]))).size : 0;
    return `<div class="ipo-note"><span class="ipo-tag">New listing</span> Started trading ${esc(day)}${s.ipo.p
      ? ` · IPO price ${money(s.ipo.p, s.cur)}${last != null ? ` · ${pct((last / s.ipo.p - 1) * 100)} since` : ""}` : ""}${days && days < 60
      ? ` · ${days} trading day${days === 1 ? "" : "s"} of history so far` : ""}</div>`;
  }

  // The same company's other listings (BlackBerry trades as BB.TO in Toronto in CA$ and as BB on the NYSE
  // in US$), so a reader who knows the price in one currency can find it. Asked of the price service once per stock.
  const listings = {};
  const coName = (n) => norm(String(n || "")).replace(/\b(inc|corp|corporation|ltd|limited|plc|co|company|class [a-z]|the)\b/g, " ").replace(/\s+/g, " ").trim();
  function otherListings(s) {
    if (s.index || !(window.Live && Live.on)) return "";
    const l = listings[s.t];
    if (l === undefined) {
      listings[s.t] = null;
      const want = coName(s.n), base = s.t.split(".")[0].toUpperCase();
      Live.search(s.n).then((res) => {
        listings[s.t] = (res || []).filter((r) => r.t !== s.t && r.type !== "ETF"
          // the same company: its name matches, or it shares the ticker's root on another exchange
          && (coName(r.n) === want || r.t.split(".")[0].toUpperCase() === base)
          // keep to the main US and Canadian exchanges (no OTC or foreign duplicates in other currencies)
          && /^(NYSE|NasdaqGS|NasdaqGM|NasdaqCM|Nasdaq|NYSEArca|NYSE American|Toronto|TSXV|NEO|Cboe CA)$/i.test(r.x || "")).slice(0, 3);
        if (current === s) renderQuote();
      }).catch(() => { listings[s.t] = []; });
      return "";
    }
    if (!l || !l.length) return "";
    const cur = (r) => (/\.(TO|V|NE|CN)$/i.test(r.t) ? "CA$" : r.t.includes(".") ? "" : "US$");
    return `<div class="tk other-listings">Also trades as ${l.map((r) => `<a href="stock.html?t=${encodeURIComponent(r.t)}" data-t="${esc(r.t)}">${esc(r.t)}</a> on ${esc(r.x)}${cur(r) ? ` (${cur(r)})` : ""}`).join(", ")}</div>`;
  }

  function renderQuote() {
    const s = current, x = details[s.t] || {};
    const head = `
      <div class="quote-head">
        <div>
          <h2>${esc(x.name || s.n)}${s.index || s.live ? "" : " " + UI.star(s.t, "Watch")} ${UI.shareBtn()}</h2>
          <div class="region">${esc(s.s)} · ${esc(s.index ? s.region + " market index" : UI.where({ ...s, ipo: null }) || "Outside TopTicker's markets")} · ${esc(s.cur)}</div>
          ${ipoNote(s)}
          ${otherListings(s)}
        </div>
        <div class="quote-price" id="qp"></div>
      </div>`;
    if (!hist) {
      $("quote").innerHTML = `<div class="panel quote">${head}<div class="empty">Loading prices…</div></div>`;
      return;
    }
    if (!hist.d.length) {
      const fresh = s.ipo || s.live;
      $("quote").innerHTML = `<div class="panel quote">${head}<div class="empty">${fresh
        ? "No trades yet. A new listing's price and chart show up here within a few minutes of its first trade (IPOs often open late in the morning)."
        : "No price history for this stock yet."}</div></div>`;
      return;
    }
    // Price change over standard periods, with the yearly rate for 3 years and longer
    const returnsRow = (d) => {
      const end = d[d.length - 1], at = (ts) => { let i = d.length - 1; while (i > 0 && d[i][0] > ts) i--; return d[i][0] <= ts ? d[i] : null; };
      const yStart = Date.UTC(new Date(end[0] * 1000).getUTCFullYear(), 0, 1) / 1000;
      const P = [["1M", 30], ["3M", 91], ["6M", 182], ["YTD", null], ["1Y", 365], ["3Y", 1096], ["5Y", 1826], ["10Y", 3652]];
      const cells = P.map(([l, days]) => {
        const from = at(days == null ? yStart - 1 : end[0] - days * 86400);
        if (!from || from[0] < d[0][0] || (days && end[0] - from[0] < days * 86400 * 0.9)) return null;
        const r = (end[1] / from[1] - 1) * 100;
        const yrs = days && days >= 1000 ? days / 365.25 : null;
        return `<div class="stat"${yrs ? ` title="${((Math.pow(end[1] / from[1], 1 / yrs) - 1) * 100).toFixed(1)}% a year"` : ""}><div class="label">${l}</div><div class="value">${pct(r)}${yrs ? `<span class="tk"> ${((Math.pow(end[1] / from[1], 1 / yrs) - 1) * 100).toFixed(1)}%/yr</span>` : ""}</div></div>`;
      }).filter(Boolean);
      return cells.length ? `<div class="stats quote-stats returns-row"><div class="stat ret-head"><div class="label">Returns</div><div class="value tk">price only</div></div>${cells.join("")}</div>` : "";
    };
    const cs = shownRange() === "Custom" ? customSpan() : null;
    const S = series(), { pts, base } = S;
    lastS = S;
    const last = pts[pts.length - 1][1];
    const chg = base ? (last / base - 1) * 100 : null;
    const year = hist.d.filter((p) => p[0] >= hist.d[hist.d.length - 1][0] - 365 * 86400).map((p) => p[1]);
    const stats = [
      ["52W high", plain(Math.max(hist.hi52 || -Infinity, ...year), s.cur)],
      ["52W low", plain(Math.min(hist.lo52 || Infinity, ...year), s.cur)],
      ["Mkt cap (USD)", big(x.mcapUsd)],
      ["Analysts", x.rating ? esc(x.rating) + (x.analysts ? ` (${x.analysts})` : "") : "–"],
      ["Target", x.target ? plain(x.target, s.cur) : "–"],
      ["Div yield", x.divYield != null ? x.divYield.toFixed(2) + "%" : x.divFreq === "None" ? "None" : "–"],
      ["Pays", x.divFreq && x.divFreq !== "None" ? esc(x.divFreq) : "–"],
    ];
    $("quote").innerHTML = `
      <div class="panel quote">
        ${head}
        <div class="ranges" role="tablist" aria-label="Chart range">${RANGES.map(([r]) =>
          `<button class="tab" role="tab" aria-selected="${r === shownRange()}" data-r="${r}"${reaches(r) ? "" : ` disabled title="This stock hasn't traded that long yet"`}>${r}</button>`).join("")}</div>
        ${cs ? `<div class="custom-range" role="group" aria-label="Custom date range">
          <label>From <input class="field" type="date" id="cr-from" value="${cs.from}" min="${cs.first}" max="${cs.last}"></label>
          <label>To <input class="field" type="date" id="cr-to" value="${cs.to}" min="${cs.first}" max="${cs.last}"></label>
          <span class="custom-presets">${[["Since 2020", "2020-01-01"], ["Last 2Y", 730], ["Last 10Y", 3652]].map(([l, v]) => `<button class="chip" data-p="${v}">${l}</button>`).join("")}</span>
        </div>` : ""}
        <div class="ind-bar cmp-bar" role="group" aria-label="Compare with a market index">
          <span class="ind-group">Compare</span>
          ${COMPARE.filter((c) => c.t !== s.t).map((c) => `<button class="chip" aria-pressed="${compare.has(c.t)}" data-c="${esc(c.t)}" title="Overlay the ${esc(c.label)} as % change from the start of the chart"><i class="sw" style="--c:var(${c.color})"></i>${esc(c.label)}</button>`).join("")}
        </div>
        <div class="ind-bar" role="group" aria-label="Technical indicators">
          ${INDICATORS.map((m, k) => `${k === 0 || m.panel !== INDICATORS[k - 1].panel ? `<span class="ind-group">${m.panel ? "Panels" : "Overlays"}</span>` : ""}
            <button class="chip" aria-pressed="${shown.has(m.id)}" data-i="${m.id}" title="${esc(m.help)}"><i class="sw ${m.dash ? "dash" : ""}" style="--c:var(${m.color})"></i>${esc(m.label)}</button>`).join("")}
        </div>
        <div class="ind-bar draw-bar" role="group" aria-label="Drawing tools">
          <span class="ind-group">Draw</span>
          ${DRAW_TOOLS.map(([id, label, help]) => `<button class="chip" aria-pressed="${tool === id}" data-d="${id}" title="${esc(help)}">${esc(label)}</button>`).join("")}
          <button class="chip" data-a="hilo" title="Add level lines at the highest and lowest prices in this range">High / low</button>
          <button class="chip" data-a="undo" title="Remove the last drawing" ${drawings.length ? "" : "disabled"}>Undo</button>
          <button class="chip" data-a="clear" title="Remove every drawing on this stock" ${drawings.length ? "" : "disabled"}>Clear</button>
          <label class="line-label" title="What the label on trend lines shows">Label <select class="field" id="line-label">${LINE_LABELS.map(([id, l, h]) => `<option value="${id}" title="${esc(h)}" ${id === lineLabel ? "selected" : ""}>${esc(l)}</option>`).join("")}</select></label>
        </div>
        <div class="legend" id="legend"></div>
        <div class="chart" id="chart"></div>
        <div class="ind-note">${comparing().length ? "Showing % change from the start of the chart so the stock and indexes line up. " : ""}Indicator periods count ${S.unit} bars.</div>
        <div class="stats quote-stats">${stats.map(([l, v]) => `<div class="stat"><div class="label">${l}</div><div class="value num">${v}</div></div>`).join("")}</div>
        ${returnsRow(hist.d)}
      </div>
      <details class="panel explain" ${explainOpen ? "open" : ""}>
        <summary>What the chart tools mean</summary>
        <p class="explain-intro">Each toggle above the chart adds a tool that traders and brokers use to read price moves. None of them predicts the future on its own. Traders combine several and look for them to agree. The tools you have switched on are highlighted.</p>
        <div class="explain-grid">${EXPLAIN.map((x) => {
          const isOn = x.ids.some((id) => (id === "cmp" ? compare.size > 0 : shown.has(id)));
          return `<section class="explain-card ${isOn ? "on" : ""}"><h3>${esc(x.title)}</h3><p><strong>What it is.</strong> ${esc(x.what)}</p><p><strong>Why traders use it.</strong> ${esc(x.why)}</p></section>`;
        }).join("")}</div>
      </details>`;
    $("quote").querySelector(".explain").addEventListener("toggle", (e) => {
      explainOpen = e.target.open;
      try { localStorage.setItem("lookupExplain", explainOpen ? "1" : "0"); } catch {}
    });
    $("qp").innerHTML = `<div class="value num big">${s.index ? plain(last, s.cur) : money(last, s.cur)}</div><div>${pct(chg)} <span class="tk">${base != null && base === ipoBase() ? "since IPO price" : S.early ? "since listing" : shownRange() === "All" ? (s.ipo ? "since listing" : "all time") : cs ? (cs.from === cs.to ? shortDate(cs.to) : `${shortDate(cs.from, cs.from.slice(0, 4) !== cs.to.slice(0, 4))} – ${shortDate(cs.to)}`) : shownRange()}</span></div>${afterHours(s)}`;
    $("quote").querySelector(".ranges").addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b || b.disabled) return;
      range = b.dataset.r;
      try { localStorage.setItem("lookupRange", range); } catch {}
      renderQuote();
      if (range === "Custom" && $("cr-from")) $("cr-from").focus();
    });
    const cr = $("quote").querySelector(".custom-range");
    if (cr) {
      const setCustom = (from, to, focusSel) => {
        custom = { from, to };
        try { localStorage.setItem("lookupCustom", JSON.stringify(custom)); } catch {}
        renderQuote();
        const again = focusSel && $("quote").querySelector(focusSel);
        if (again) again.focus();
      };
      cr.addEventListener("change", (e) => {
        let f = $("cr-from").value, t = $("cr-to").value;
        if (!f || !t) return; // half-typed date: wait for the rest
        // Moving one end past the other drags the other end along with it
        if (f > t) { if (e.target.id === "cr-from") t = f; else f = t; }
        setCustom(f, t, "#" + e.target.id);
      });
      cr.querySelector(".custom-presets").addEventListener("click", (e) => {
        const b = e.target.closest("button");
        if (!b) return;
        const v = b.dataset.p;
        const from = /^\d{4}-/.test(v) ? v : isoDay(dayTs(cs.last) - Number(v) * DAY);
        setCustom(from, cs.last, `.custom-presets [data-p="${v}"]`);
      });
    }
    $("quote").querySelector(".cmp-bar").addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      const t = b.dataset.c;
      if (compare.has(t)) compare.delete(t); else { compare.add(t); loadCmp(t); }
      try { localStorage.setItem("lookupCmp", JSON.stringify([...compare])); } catch {}
      renderQuote();
      $("quote").querySelector(`.chip[data-c="${CSS.escape(t)}"]`).focus();
    });
    for (const t of compare) loadCmp(t);
    $("quote").querySelector(".ind-bar:not(.cmp-bar)").addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      const id = b.dataset.i;
      if (shown.has(id)) shown.delete(id); else shown.add(id);
      try { localStorage.setItem("lookupInd", JSON.stringify([...shown])); } catch {}
      renderQuote();
      $("quote").querySelector(`.chip[data-i="${id}"]`).focus();
    });
    $("line-label").addEventListener("change", (e) => {
      lineLabel = e.target.value;
      try { localStorage.setItem("lineLabel", lineLabel); } catch {}
      renderQuote();
      const again = $("line-label");
      if (again) again.focus();
    });
    $("quote").querySelector(".draw-bar").addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      if (b.dataset.d) tool = tool === b.dataset.d ? null : b.dataset.d;
      else if (b.dataset.a === "undo") drawings.pop();
      else if (b.dataset.a === "clear") drawings = [];
      else if (b.dataset.a === "hilo") {
        // Highest and lowest prices on screen, counting the peaks inside weekly and monthly bars
        const all = lastS.pts.flatMap((p) => [[p[0], p[1]], ...(p[3] || [])]);
        const hi = all.reduce((a, p) => (p[1] > a[1] ? p : a)), lo = all.reduce((a, p) => (p[1] < a[1] ? p : a));
        drawings = drawings.filter((d) => !d.auto).concat([
          { type: "hline", a: hi, auto: "hi" },
          { type: "hline", a: lo, auto: "lo" },
        ]);
      }
      saveDraw();
      const sel = b.dataset.d ? `[data-d="${b.dataset.d}"]` : `[data-a="${b.dataset.a}"]`;
      renderQuote();
      const again = $("quote").querySelector(`.draw-bar ${sel}`);
      if (again && !again.disabled) again.focus();
    });
    drawChart($("chart"), S, chg, s.cur);
  }

  // After-hours trade since the close, from the price service (US listings only;
  // other exchanges have no after-hours session, so nothing shows)
  function afterHours(s) {
    const p = hist && hist.post;
    if (s.index || !p || p.price == null) return "";
    const at = new Date(p.time * 1000).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
    return `<div class="after-hours"><span class="tk">After hours</span> <span class="num">${money(p.price, s.cur)}</span> ${pct(p.chg)} <span class="tk">${at}</span></div>`;
  }

  const compact = (v) => v == null ? "–" : new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 }).format(v);
  const small = (v) => v == null ? "–" : v.toFixed(Math.abs(v) >= 100 ? 0 : Math.abs(v) >= 1 ? 2 : 3);

  function drawChart(el, S, chg, cur) {
    const { pts, base, intraday } = S;
    const W = el.clientWidth || 800, narrow = W < 500;
    const pad = { l: 8, r: 64, t: 12, b: 28 };
    const mainB = (narrow ? 240 : 320) - pad.b;
    const closes = S.all.map((p) => p[1]);
    const cut = (a) => a.slice(S.start);
    const on = (id) => shown.has(id);

    // Work out what to draw before sizing anything
    const lines = INDICATORS.filter((m) => m.calc && on(m.id)).map((m) => ({ ...m, v: cut(m.calc(closes)) }));
    const bb = on("bb") ? (() => { const b = bollinger(closes); return { mid: cut(b.mid), up: cut(b.up), lo: cut(b.lo) }; })() : null;
    const vols = cut(S.all.map((p) => p[2] ?? null));
    const hasVol = vols.some((v) => v > 0);
    const rs = on("rsi") ? cut(rsi(closes)) : null;
    const md = on("macd") ? (() => { const m = macd(closes); return { line: cut(m.line), signal: cut(m.signal), hist: cut(m.hist) }; })() : null;

    // Comparing with indexes switches the price area to % change from the first bar
    const b0 = pts[0][1];
    const cmps = comparing().map((c) => {
      const h = cmpHist[c.t];
      const src = intraday && h.i && h.i.length ? h.i : h.d;
      const raw = align(src, pts.map((p) => p[0]));
      const first = raw.find((v) => v != null);
      return { ...c, v: raw.map((v) => (v == null || !first ? null : (v / first - 1) * 100)) };
    });
    const pctMode = cmps.length > 0;
    const P = (v) => (v == null ? null : pctMode ? (v / b0 - 1) * 100 : v);

    const PH = narrow ? 64 : 80, LBL = 22;
    const panels = [];
    let y0 = mainB;
    for (const id of ["vol", "rsi", "macd"]) {
      if (!on(id)) continue;
      panels.push({ id, top: y0 + LBL, bot: y0 + LBL + PH });
      y0 += LBL + PH;
    }
    const H = y0 + pad.b;

    const ys = pts.flatMap((p) => [p[1], ...(p[3] || []).map((e) => e[1])]);
    for (const l of lines) ys.push(...l.v);
    if (bb) ys.push(...bb.up, ...bb.lo);
    const fin = ys.map(P).concat(...cmps.map((c) => c.v)).filter((v) => v != null && isFinite(v));
    // The line the change is measured from: the last close for intraday charts, or the IPO price on a new listing's first days
    const fromIpo = !pctMode && base != null && base === ipoBase();
    const ref = pctMode ? 0 : intraday || fromIpo ? base : null;
    let lo = Math.min(...fin, ref ?? Infinity), hi = Math.max(...fin, ref ?? -Infinity);
    if (hi === lo) { hi += 1; lo -= 1; }
    const span = hi - lo; lo -= span * 0.06; hi += span * 0.06;
    // Even spacing by point index, so nights and weekends don't leave gaps
    const X = (n) => pad.l + (n / Math.max(1, pts.length - 1)) * (W - pad.l - pad.r);
    const Y = (v) => pad.t + (1 - (v - lo) / (hi - lo)) * (mainB - pad.t);
    const Yp = (v) => Y(P(v)); // a price, placed on the chart's scale
    const fmtPct = (v) => (v == null ? "–" : `${v >= 0 ? "+" : ""}${v.toFixed(Math.abs(v) >= 100 ? 0 : Math.abs(v) >= 10 ? 1 : 2)}%`);
    const color = chg == null || chg >= 0 ? "var(--up)" : "var(--down)";
    // Weekly and monthly bars also pass through their highest and lowest closes,
    // placed between the bar and the one before it by date
    const prevT = (n) => (n > 0 ? pts[n - 1][0] : S.start > 0 ? S.all[S.start - 1][0] : null);
    const line = pts.flatMap((p, n) => {
      const out = [];
      const t0 = prevT(n);
      for (const [t, v] of p[3] || []) {
        if (t0 == null && n === 0) continue; // nothing to the left of the first bar
        const f = Math.min(1, Math.max(0, (t - t0) / Math.max(1, p[0] - t0)));
        out.push(`${X(n - 1 + f).toFixed(1)},${Yp(v).toFixed(1)}`);
      }
      out.push(`${X(n).toFixed(1)},${Yp(p[1]).toFixed(1)}`);
      return out;
    }).join(" ");
    // A path that breaks wherever the values have a gap (indicators still warming up)
    const path = (vals, yf) => {
      let dd = "", pen = false;
      vals.forEach((v, n) => {
        if (v == null || !isFinite(v)) { pen = false; return; }
        dd += `${pen ? "L" : "M"}${X(n).toFixed(1)},${yf(v).toFixed(1)}`;
        pen = true;
      });
      return dd;
    };
    const barW = Math.max(1, ((W - pad.l - pad.r) / Math.max(1, pts.length)) * 0.7);

    // y gridlines at round numbers
    const step = (() => {
      const raw = (hi - lo) / 4, mag = 10 ** Math.floor(Math.log10(raw));
      return [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw);
    })();
    const grid = [];
    for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) grid.push(v);

    // x labels: about one per 120px
    const range = shownRange();
    const oneDay = intraday && dayOf(pts[0][0]) === dayOf(pts[pts.length - 1][0]);
    const fmtX = (ts) => {
      const dt = new Date(ts * 1000);
      if (oneDay) return dt.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
      if (intraday) return dt.toLocaleDateString(undefined, { weekday: "short" });
      if (range === "1D") return dt.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
      if (range === "5D") return dt.toLocaleDateString(undefined, { weekday: "short" });
      if (["1M", "3M", "6M", "YTD", "1Y"].includes(range)) return dt.toLocaleDateString(undefined, { month: "short", day: "numeric" });
      if (range === "Custom") {
        const days = (S.end - Math.max(S.from, pts[0][0])) / DAY;
        if (days <= 14) return dt.toLocaleDateString(undefined, { weekday: "short", day: "numeric" });
        if (days <= 400) return dt.toLocaleDateString(undefined, { month: "short", day: "numeric" });
      }
      return dt.toLocaleDateString(undefined, { month: "short", year: "numeric" });
    };
    const nLabels = Math.min(pts.length, Math.max(2, Math.floor((W - pad.r) / 120)));
    const xl = [...new Set(Array.from({ length: nLabels }, (_, k) => Math.round((k / Math.max(1, nLabels - 1)) * (pts.length - 1))))];

    // Bollinger band shading: the upper edge forwards, then the lower edge back
    let band = "";
    if (bb) {
      const idx = bb.up.map((v, n) => (v == null ? null : n)).filter((n) => n != null);
      if (idx.length > 1) band = `<polygon class="bb-fill" points="${idx.map((n) => `${X(n).toFixed(1)},${Yp(bb.up[n]).toFixed(1)}`).join(" ")} ${idx.slice().reverse().map((n) => `${X(n).toFixed(1)},${Yp(bb.lo[n]).toFixed(1)}`).join(" ")}"/>`;
    }

    const panelSvg = panels.map((P) => {
      const h = P.bot - P.top;
      let body = "";
      if (P.id === "vol") {
        if (!hasVol) {
          body = `<text class="axis" x="${(W - pad.r) / 2}" y="${P.top + h / 2 + 4}" text-anchor="middle">No volume data for this range yet</text>`;
        } else {
          const max = Math.max(...vols.filter((v) => v != null));
          const V = (v) => P.bot - (v / max) * h;
          body = vols.map((v, n) => {
            if (!v) return "";
            const prev = n > 0 ? pts[n - 1][1] : S.start > 0 ? S.all[S.start - 1][1] : pts[n][1];
            return `<rect class="vbar ${pts[n][1] >= prev ? "up" : "down"}" x="${(X(n) - barW / 2).toFixed(1)}" y="${V(v).toFixed(1)}" width="${barW.toFixed(1)}" height="${(P.bot - V(v)).toFixed(1)}"/>`;
          }).join("") + `<text class="axis" x="${W - pad.r + 8}" y="${P.top + 8}">${compact(max)}</text>`;
        }
      } else if (P.id === "rsi") {
        const R = (v) => P.top + (1 - v / 100) * h;
        body = `<rect class="rsi-zone" x="${pad.l}" width="${W - pad.l - pad.r}" y="${R(70)}" height="${R(30) - R(70)}"/>
          ${[70, 30].map((v) => `<line class="base" x1="${pad.l}" x2="${W - pad.r}" y1="${R(v)}" y2="${R(v)}"/><text class="axis" x="${W - pad.r + 8}" y="${R(v) + 4}">${v}</text>`).join("")}
          <path class="ind" style="--c:var(--ind-b)" d="${path(rs, R)}"/>`;
      } else {
        const all = [...md.line, ...md.signal, ...md.hist].filter((v) => v != null);
        const m = Math.max(1e-9, ...all.map(Math.abs)) * 1.1;
        const M = (v) => P.top + (1 - (v + m) / (2 * m)) * h;
        body = `<line class="base" x1="${pad.l}" x2="${W - pad.r}" y1="${M(0)}" y2="${M(0)}"/><text class="axis" x="${W - pad.r + 8}" y="${M(0) + 4}">0</text>
          ${md.hist.map((v, n) => v == null ? "" : `<rect class="vbar ${v >= 0 ? "up" : "down"}" x="${(X(n) - barW / 2).toFixed(1)}" y="${Math.min(M(v), M(0)).toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.abs(M(v) - M(0)).toFixed(1)}"/>`).join("")}
          <path class="ind" style="--c:var(--accent)" d="${path(md.line, M)}"/>
          <path class="ind" style="--c:var(--ind-a)" d="${path(md.signal, M)}"/>`;
      }
      return `<line class="grid" x1="${pad.l}" x2="${W - pad.r}" y1="${P.top - LBL + 4}" y2="${P.top - LBL + 4}"/>
        <text class="plabel" x="${pad.l}" y="${P.top - 5}" data-p="${P.id}"></text>${body}`;
    }).join("");

    el.innerHTML = `
      <svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Price chart, ${range}${cmps.length ? ", compared with " + cmps.map((c) => c.label).join(", ") : ""}${shown.size ? ", with " + INDICATORS.filter((m) => on(m.id)).map((m) => m.label).join(", ") : ""}">
        <defs><linearGradient id="fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="${color}" stop-opacity=".18"/><stop offset="1" stop-color="${color}" stop-opacity="0"/>
        </linearGradient></defs>
        ${grid.map((v) => `<line class="grid" x1="${pad.l}" x2="${W - pad.r}" y1="${Y(v)}" y2="${Y(v)}"/>
          <text class="axis" x="${W - pad.r + 8}" y="${Y(v) + 4}">${pctMode ? fmtPct(v) : plain(v, cur)}</text>`).join("")}
        ${ref != null ? `<line class="base" x1="${pad.l}" x2="${W - pad.r}" y1="${Y(ref)}" y2="${Y(ref)}"/>` : ""}
        ${fromIpo ? `<text class="axis" x="${pad.l + 4}" y="${Y(ref) - 5}">IPO price ${money(ref, cur)}</text>` : ""}
        ${band}
        <polygon fill="url(#fill)" points="${X(0)},${mainB} ${line} ${X(pts.length - 1)},${mainB}"/>
        <polyline fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" points="${line}"/>
        ${bb ? ["up", "mid", "lo"].map((k) => `<path class="ind bb ${k}" d="${path(bb[k], Yp)}"/>`).join("") : ""}
        ${lines.map((l) => `<path class="ind ${l.dash ? "dash" : ""}" style="--c:var(${l.color})" d="${path(l.v, Yp)}"/>`).join("")}
        ${cmps.map((c) => `<path class="ind cmp" style="--c:var(${c.color})" d="${path(c.v, Y)}"/>`).join("")}
        ${panelSvg}
        <clipPath id="draw-clip"><rect x="${pad.l}" y="${pad.t}" width="${W - pad.l - pad.r}" height="${mainB - pad.t}"/></clipPath>
        <g class="drawings"></g>
        ${xl.map((n, k) => `<text class="axis" x="${X(n)}" y="${H - 8}" text-anchor="${k === 0 ? "start" : k === xl.length - 1 ? "end" : "middle"}">${fmtX(pts[n][0])}</text>`).join("")}
        <g class="hover" visibility="hidden">
          <line class="cross" y1="${pad.t}" y2="${H - pad.b}"/>
          <circle r="4.5" fill="${color}" stroke="var(--surface)" stroke-width="2"/>
        </g>
      </svg>
      <div class="tip" hidden></div>`;

    // Legend over the chart and labels on each panel show the values at the hovered bar, or the latest one
    const fmtP = (v) => (v == null ? "–" : pctMode ? fmtPct(P(v)) : plain(v, cur));
    const legend = $("legend");
    const items = [
      ...(pctMode ? [{ html: `<i class="sw" style="--c:${color}"></i>${esc(current.s)}`, val: (n) => fmtPct(P(pts[n][1])) },
        ...cmps.map((c) => ({ html: `<i class="sw" style="--c:var(${c.color})"></i>${esc(c.label)}`, val: (n) => fmtPct(c.v[n]) }))] : []),
      ...lines.map((l) => ({ html: `<i class="sw ${l.dash ? "dash" : ""}" style="--c:var(${l.color})"></i>${l.label}`, val: (n) => fmtP(l.v[n]) })),
      ...(bb ? [{ html: `<i class="sw" style="--c:var(--ind-band)"></i>Bollinger 20, 2`, val: (n) => `${fmtP(bb.lo[n])} – ${fmtP(bb.up[n])}` }] : []),
    ];
    legend.innerHTML = items.map((it) => `<span class="leg">${it.html} <b class="num"></b></span>`).join("");
    legend.hidden = !items.length;
    const legVals = [...legend.querySelectorAll("b")];
    const plabels = {
      vol: (n) => `Volume  ${hasVol ? compact(vols[n]) : ""}`,
      rsi: (n) => `RSI 14  ${rs && rs[n] != null ? rs[n].toFixed(1) : "–"}`,
      macd: (n) => md ? `MACD 12, 26, 9  ${small(md.line[n])}  signal ${small(md.signal[n])}  hist ${small(md.hist[n])}` : "",
    };
    const show = (n) => {
      items.forEach((it, k) => { legVals[k].textContent = it.val(n); });
      el.querySelectorAll(".plabel").forEach((t) => { t.textContent = plabels[t.dataset.p](n); });
    };
    show(pts.length - 1);

    const svg = el.querySelector("svg"), g = svg.querySelector(".hover"), tip = el.querySelector(".tip");
    const move = (e) => {
      const r = svg.getBoundingClientRect();
      const n = Math.round(((e.clientX - r.left - pad.l) / (W - pad.l - pad.r)) * (pts.length - 1));
      if (n < 0 || n >= pts.length) return hide();
      const [ts, v] = pts[n], x = X(n), y = Yp(v);
      g.setAttribute("visibility", "visible");
      g.querySelector("line").setAttribute("x1", x); g.querySelector("line").setAttribute("x2", x);
      g.querySelector("circle").setAttribute("cx", x); g.querySelector("circle").setAttribute("cy", y);
      const dt = new Date(ts * 1000);
      const when = intraday ? dt.toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" })
        : dt.toLocaleDateString(undefined, { dateStyle: "medium" });
      const fmtV = (x) => (current.index ? plain(x, current.cur) : money(x, current.cur));
      const ex = pts[n][3] && pts[n][3].length ? [v, ...pts[n][3].map((e) => e[1])] : null;
      tip.innerHTML = `<div class="tk">${when}</div><div class="num">${fmtV(v)}</div><div>${pct(base ? (v / base - 1) * 100 : null)}</div>${ex ? `<div class="tk">Range ${fmtV(Math.min(...ex))} – ${fmtV(Math.max(...ex))}</div>` : ""}`;
      tip.hidden = false;
      const tw = tip.offsetWidth;
      tip.style.left = Math.min(Math.max(0, x - tw / 2), W - tw) + "px";
      tip.style.top = Math.max(0, y - tip.offsetHeight - 14) + "px";
      show(n);
    };
    const hide = () => { g.setAttribute("visibility", "hidden"); tip.hidden = true; show(pts.length - 1); };
    svg.addEventListener("pointermove", move);
    svg.addEventListener("pointerdown", move);
    svg.addEventListener("pointerleave", hide);

    // ---- drawings
    const n1 = Math.max(1, pts.length - 1), plotW = W - pad.l - pad.r;
    const avgStep = pts.length > 1 ? (pts[pts.length - 1][0] - pts[0][0]) / n1 : DAY;
    // A time as a fractional bar position (beyond the ends, at the average bar spacing)
    const tPos = (t) => {
      if (pts.length < 2 || t <= pts[0][0]) return (t - pts[0][0]) / (avgStep || DAY);
      if (t >= pts[pts.length - 1][0]) return n1 + (t - pts[pts.length - 1][0]) / (avgStep || DAY);
      let a = 0, b = pts.length - 1;
      while (b - a > 1) { const m = (a + b) >> 1; if (pts[m][0] <= t) a = m; else b = m; }
      return a + (t - pts[a][0]) / Math.max(1, pts[b][0] - pts[a][0]);
    };
    const posT = (f) => {
      if (pts.length < 2 || f <= 0) return pts[0][0] + f * (avgStep || DAY);
      if (f >= n1) return pts[pts.length - 1][0] + (f - n1) * (avgStep || DAY);
      const a = Math.floor(f);
      return pts[a][0] + (f - a) * (pts[a + 1][0] - pts[a][0]);
    };
    const px = (t) => pad.l + (tPos(t) / n1) * plotW;
    const yPrice = (y) => {
      const v = lo + (1 - (y - pad.t) / (mainB - pad.t)) * (hi - lo);
      return pctMode ? b0 * (1 + v / 100) : v;
    };
    const fmtD = (v) => (current.index ? plain(v, cur) : money(v, cur));
    const chgTxt = (a, b) => (a ? `${b >= a ? "+" : ""}${((b / a - 1) * 100).toFixed(2)}%` : "");
    // Label for a line from point a to point b ([unix time, price]) in the chosen style
    const sign = (v) => (v >= 0 ? "+" : "\u2212");
    const fmtAbs = (v) => sign(v) + fmtD(Math.abs(v));
    const spanTxt = (secs) => {
      const days = secs / 86400;
      if (days < 1.5) return `${Math.max(1, Math.round(secs / 3600))}h`;
      if (days < 60) return `${Math.round(days)} days`;
      if (days < 730) return `${(days / 30.44).toFixed(days < 365 ? 0 : 1)} months`;
      return `${(days / 365.25).toFixed(1)} years`;
    };
    const lineTxt = (a, b) => {
      if (!a[1]) return "";
      const move = b[1] - a[1], p = (b[1] / a[1] - 1) * 100, secs = Math.abs(b[0] - a[0]), days = Math.max(secs / 86400, 1 / 24);
      const pctS = chgTxt(a[1], b[1]);
      const yearly = days >= 7 && b[1] > 0 ? (Math.pow(b[1] / a[1], 365.25 / days) - 1) * 100 : null;
      const yearlyS = yearly == null ? "" : yearly >= 10000 ? "over +10,000%/yr" : `${sign(yearly)}${Math.abs(yearly).toFixed(1)}%/yr`;
      switch (lineLabel) {
        case "price": return fmtAbs(move);
        case "both": return `${fmtAbs(move)} (${pctS})`;
        case "yearly": return yearlyS || `${pctS} (under a week)`;
        case "perday": return Math.abs(move / days) >= 0.01 || days < 7
          ? `${fmtAbs(move / days)} (${sign(p)}${Math.abs(p / days).toFixed(2)}%) a day`
          : `${fmtAbs(move / days * 7)} (${sign(p)}${Math.abs(p / days * 7).toFixed(2)}%) a week`;
        case "span": return `${pctS} in ${spanTxt(secs)}`;
        case "k10": return `$10,000 \u2192 $${Math.round(10000 * b[1] / a[1]).toLocaleString()}`;
        case "all": return [fmtAbs(move), pctS, spanTxt(secs), yearlyS].filter(Boolean).join(" \u00b7 ");
        default: return pctS;
      }
    };
    const tag = (x, y, text, cls, anchor = "start") => {
      const w = text.length * 6.6 + 10;
      const left = Math.max(pad.l, Math.min(W - w - 2, anchor === "end" ? x - w : x));
      return `<rect class="dtag-bg ${cls}" x="${left.toFixed(1)}" y="${(y - 9).toFixed(1)}" width="${w.toFixed(1)}" height="18" rx="4"/>
        <text class="dtag ${cls}" x="${(left + 5).toFixed(1)}" y="${(y + 4).toFixed(1)}">${esc(text)}</text>`;
    };
    const shape = (d, k) => {
      const cls = d.auto === "hi" ? "hi" : d.auto === "lo" ? "lo" : "";
      const key = k == null ? "" : `data-k="${k}"`;
      if (d.type === "hline") {
        const y = Yp(d.a[1]);
        if (y < pad.t - 1 || y > mainB + 1) return "";
        const name = d.auto === "hi" ? "High " : d.auto === "lo" ? "Low " : "";
        return `<g class="dr ${cls}" ${key}><line class="hit" x1="${pad.l}" x2="${W - pad.r}" y1="${y}" y2="${y}"/>
          <line class="dl" x1="${pad.l}" x2="${W - pad.r}" y1="${y}" y2="${y}"/>
          ${tag(W - pad.r - 4, y, name + fmtD(d.a[1]), cls, "end")}</g>`;
      }
      if (d.type === "text") {
        const x = px(d.a[0]), y = Yp(d.a[1]);
        return `<g class="dr" ${key}>${tag(x, y, d.text || "", "note")}<circle class="dot" cx="${x}" cy="${y}" r="3"/></g>`;
      }
      const x1 = px(d.a[0]), y1 = Yp(d.a[1]), x2 = px(d.b[0]), y2 = Yp(d.b[1]);
      if (d.type === "trend") {
        return `<g class="dr" ${key}><g clip-path="url(#draw-clip)"><line class="hit" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>
          <line class="dl" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>
          <circle class="dot" cx="${x1}" cy="${y1}" r="3"/><circle class="dot" cx="${x2}" cy="${y2}" r="3"/></g>
          ${tag(x2 + (x2 >= x1 ? 6 : -6), y2, d.a[0] <= d.b[0] ? lineTxt(d.a, d.b) : lineTxt(d.b, d.a), "", x2 >= x1 ? "start" : "end")}</g>`;
      }
      const [lx, rx] = [Math.min(x1, x2), Math.max(x1, x2)], [ty, by] = [Math.min(y1, y2), Math.max(y1, y2)];
      const [pl, ph] = [Math.min(d.a[1], d.b[1]), Math.max(d.a[1], d.b[1])];
      return `<g class="dr" ${key}><rect class="dz" clip-path="url(#draw-clip)" x="${lx}" y="${ty}" width="${rx - lx}" height="${by - ty}"/>
        ${tag(lx + 4, ty + 12, `${fmtD(pl)} – ${fmtD(ph)} (${chgTxt(pl, ph)})`, "")}</g>`;
    };
    const layer = svg.querySelector(".drawings");
    let draft = null;
    const paint = () => { layer.innerHTML = drawings.map((d, k) => shape(d, k)).join("") + (draft ? shape(draft) : ""); };
    paint();
    el.classList.toggle("drawing", !!tool);
    el.classList.toggle("erasing", tool === "erase");
    if (!tool) return;

    const at = (e) => {
      const r = svg.getBoundingClientRect();
      const x = (e.clientX - r.left) * (W / r.width), y = (e.clientY - r.top) * (H / r.height);
      return { x, y, p: [Math.round(posT(((x - pad.l) / plotW) * n1)), yPrice(y)] };
    };
    const commit = () => { saveDraw(); renderQuote(); };
    svg.addEventListener("pointerdown", (e) => {
      const q = at(e);
      if (tool === "erase") {
        const g = e.target.closest("[data-k]");
        if (g) { drawings.splice(+g.dataset.k, 1); commit(); }
        return;
      }
      if (q.y < pad.t || q.y > mainB || q.x < pad.l || q.x > W - pad.r) return;
      e.preventDefault();
      if (tool === "hline") { drawings.push({ type: "hline", a: q.p }); commit(); return; }
      if (tool === "text") {
        const input = document.createElement("input");
        input.className = "draw-note";
        input.placeholder = "Type a note, then Enter";
        input.maxLength = 80;
        input.style.left = Math.min(q.x, W - 200) + "px";
        input.style.top = Math.max(0, q.y - 14) + "px";
        el.appendChild(input);
        let done = false;
        const finish = (keep) => {
          if (done) return;
          done = true;
          const text = input.value.trim();
          input.remove();
          if (keep && text) { drawings.push({ type: "text", a: q.p, text }); commit(); }
        };
        input.addEventListener("keydown", (k) => { if (k.key === "Enter") finish(true); else if (k.key === "Escape") finish(false); });
        input.addEventListener("blur", () => finish(true));
        input.focus();
        setTimeout(() => input.focus(), 0);
        return;
      }
      // trend line or zone: drag from the first corner to the second
      dragging = true;
      draft = { type: tool, a: q.p, b: q.p };
      const start = q;
      svg.setPointerCapture(e.pointerId);
      const onMove = (m) => { draft.b = at(m).p; paint(); };
      const onUp = (u) => {
        svg.removeEventListener("pointermove", onMove);
        svg.removeEventListener("pointerup", onUp);
        svg.removeEventListener("pointercancel", onUp);
        dragging = false;
        const end = at(u);
        const moved = Math.hypot(end.x - start.x, end.y - start.y) > 6;
        if (moved && u.type === "pointerup") { draft.b = end.p; drawings.push(draft); draft = null; commit(); }
        else { draft = null; paint(); }
      };
      svg.addEventListener("pointermove", onMove);
      svg.addEventListener("pointerup", onUp);
      svg.addEventListener("pointercancel", onUp);
    });
  }

  let resizeTimer;
  window.addEventListener("resize", () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => current && hist && renderQuote(), 150); });

  const start = (new URLSearchParams(location.search).get("t") || PAGE_T || "").trim();
  const fallback = (stocks.find((s) => s.t === "^GSPTSE") || stocks[0]).t;
  if (stocks.some((s) => s.t === start)) pick(start, false);
  else if (start) {
    // A symbol outside the saved list, such as a stock that listed today: the price service can still chart it
    const want = start.toUpperCase(), hit = stocks.find((s) => s.t.toUpperCase() === want || s.s.toUpperCase() === want);
    if (hit) pick(hit.t, false);
    else if (/^[\^A-Za-z0-9.\-=]{1,20}$/.test(start)) pick(want, false);
    else pick(fallback, false);
  } else pick(fallback, false);
})();
