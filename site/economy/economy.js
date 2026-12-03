// Economy section: headline numbers by country, a chart for any indicator, recession warning lights, a country
// scorecard, the U.S. jobs, consumer, business and rates detail, the IMF outlook, the economic calendar and news.
// Data: economy/data.json and economy/news.json (scripts/build_economy.py), ../econ.json (calendar) and
// ../surprises.json (earnings beats), all built by the site's scheduled workflow.
(function () {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const store = {
    get(k, d) { try { const v = JSON.parse(localStorage.getItem("ec-" + k)); return v ?? d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem("ec-" + k, JSON.stringify(v)); } catch {} },
  };
  const load = (f) => fetch(f, { cache: "no-cache" }).then((r) => r.ok ? r.json() : null).catch(() => null);
  const COLORS = { us: "var(--c-us)", ca: "var(--c-ca)", jp: "var(--c-jp)", kr: "var(--c-kr)" };
  const PALETTE = ["var(--cmp-2)", "var(--cmp-1)", "var(--cmp-4)", "var(--cmp-3)", "var(--cmp-5)", "var(--cmp-6)"];

  // ---- header menu: jump to each part of the page, then the other sections of the site
  const SECTIONS = [["overview", "Overview"], ["signals", "Recession watch"], ["compare", "Countries"], ["jobs", "Jobs"], ["consumers", "Consumers"],
    ["business", "Business"], ["rates", "Rates"], ["outlook", "Outlook"], ["calendar", "Calendar"], ["news", "News"]];
  const row = SECTIONS.map(([id, n], i) => `<a href="#${id}"${i ? "" : ' aria-current="page"'}>${n}</a>`).join("")
    + `<a class="menu-switch" href="../news.html">Stocks ↗</a><a class="menu-switch" href="../re/">Real Estate ↗</a><a class="menu-switch" href="../daily/">Daily News ↗</a>`;
  $("menu-row").innerHTML = row;
  $("menu-flat").innerHTML = row;
  // Highlight the part of the page being read
  const links = () => document.querySelectorAll("#menu a[href^='#']");
  const spy = new IntersectionObserver((ents) => {
    for (const e of ents) if (e.isIntersecting) {
      for (const a of links()) a.toggleAttribute("aria-current", a.getAttribute("href") === "#" + e.target.id);
      const on = document.querySelector("#menu-flat a[aria-current]");
      if (on && getComputedStyle($("menu-flat")).display !== "none") on.scrollIntoView({ block: "nearest", inline: "center" });
    }
  }, { rootMargin: "-40% 0px -55% 0px" });
  for (const [id] of SECTIONS) if ($(id)) spy.observe($(id));

  // ---- formatting
  const fmtV = (v, ind, withUnit = true) => {
    if (v == null) return "–";
    const d = ind ? ind.d : 1;
    if (Math.abs(v) < 0.5 / 10 ** d) v = 0;   // no "-0.0"
    if (ind && ind.u === "K") return (v >= 0 ? "+" : "") + Math.round(v).toLocaleString() + (withUnit ? "K" : "");
    const s = v.toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d });
    if (!withUnit || !ind) return s;
    return ind.u.startsWith("%") ? s + "%" : s;
  };
  const unitNote = (ind) => ind.u === "% y/y" ? "vs a year ago" : ind.u === "% q/q" ? "vs prior quarter" : ind.u === "index" ? "index" : ind.u === "K" ? "jobs" : "";
  const period = (l, quarterly) => {
    if (!l) return "";
    if (l.length > 7) return new Date(l + "T12:00:00Z").toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
    return quarterly ? `Q${Math.floor((+l.slice(5, 7) - 1) / 3) + 1} ${l.slice(0, 4)}` : new Date(l + "-15T12:00:00Z").toLocaleDateString(undefined, { month: "short", year: "numeric" });
  };
  const isQ = (pts) => pts && pts.length > 2 && (+pts.at(-1)[0].slice(5, 7) - +pts.at(-2)[0].slice(5, 7) + 12) % 12 === 3;
  // Is a change good, bad or neither? For inflation, closer to 2% is better
  function judge(ind, from, to) {
    if (from == null || to == null || !ind) return "meh";
    const d = to - from;
    if (Math.abs(d) < (ind.u === "K" ? 1 : 0.05)) return "meh";
    if (ind.good === "up") return d > 0 ? "good" : "bad";
    if (ind.good === "down") return d < 0 ? "good" : "bad";
    if (ind.good === "target") return Math.abs(to - 2) < Math.abs(from - 2) ? "good" : "bad";
    return "meh";
  }
  const signed = (v, d = 1) => {
    if (v == null) return "–";
    if (Math.abs(v) < 0.5 / 10 ** d) return (0).toFixed(d);
    return (v > 0 ? "+" : "−") + Math.abs(v).toFixed(d);
  };
  const tms = (l) => Date.parse(l.length > 7 ? l + "T00:00:00Z" : l + "-01T00:00:00Z");

  // ---- line and bar charts. series: [{ name, color, pts: [[label, v]], dash, bars }]
  function niceStep(raw) {
    const p = 10 ** Math.floor(Math.log10(raw || 1)), f = raw / p;
    return (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * p;
  }
  function chart(el, series, opts = {}) {
    series = series.filter((s) => s.pts && s.pts.length > 1);
    if (!series.length) { el.innerHTML = `<div class="empty">No data yet. It fills in after the next data refresh.</div>`; return; }
    const W = Math.max(280, Math.round(el.clientWidth || 600)), H = opts.height || (W < 500 ? 200 : 240), L = 6, R = 54, T = 10, B = 24;
    const all = series.flatMap((s) => s.pts.map((p) => [tms(p[0]), p[1]])).filter((p) => p[1] != null);
    let x0 = Math.min(...all.map((p) => p[0])), x1 = Math.max(...all.map((p) => p[0]));
    const bars = series.some((s) => s.bars);
    if (bars) { const pad = (x1 - x0) / (series[0].pts.length * 2); x0 -= pad; x1 += pad; }
    let lo = Math.min(...all.map((p) => p[1])), hi = Math.max(...all.map((p) => p[1]));
    if (opts.zero || bars) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
    if (opts.base != null) { lo = Math.min(lo, opts.base); hi = Math.max(hi, opts.base); }
    const pad = (hi - lo) * 0.08 || 1; lo -= pad; hi += pad;
    const x = (t) => L + (x1 === x0 ? 0 : (t - x0) / (x1 - x0)) * (W - L - R);
    const y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
    const fmt = opts.fmt || ((v) => v.toFixed(1));
    const step = niceStep((hi - lo) / 4), ticks = [];
    for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) ticks.push(+v.toFixed(10));
    // x labels: years, or months for short spans
    const spanY = (x1 - x0) / 3.156e10, xt = [];
    const d0 = new Date(x0), d1 = new Date(x1);
    if (spanY > 2.5) {
      const every = Math.max(1, Math.ceil(spanY / Math.max(3, Math.floor(W / 70))));
      for (let yy = d0.getUTCFullYear() + 1; yy <= d1.getUTCFullYear(); yy++) if ((yy % every) === 0) xt.push([Date.UTC(yy, 0, 1), String(yy)]);
    } else {
      const every = spanY > 1.2 ? 6 : 3;
      for (let t = Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth() + 1, 1); t <= x1; t = Date.UTC(new Date(t).getUTCFullYear(), new Date(t).getUTCMonth() + 1, 1)) {
        const m = new Date(t).getUTCMonth();
        if (m % every === 0) xt.push([t, m === 0 ? String(new Date(t).getUTCFullYear()) : new Date(t).toLocaleDateString(undefined, { month: "short", timeZone: "UTC" })]);
      }
    }
    const path = (s) => s.pts.filter((p) => p[1] != null).map((p, i) => `${i ? "L" : "M"}${x(tms(p[0])).toFixed(1)},${y(p[1]).toFixed(1)}`).join("");
    const bw = bars ? Math.max(1.5, (W - L - R) / (series[0].pts.length + 1) * 0.7) : 0;
    const y0 = y(0);
    el.innerHTML = `<div class="chart ec-chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(opts.label || series.map((s) => s.name).join(", "))}">
      ${ticks.map((v) => `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text class="axis" x="${W - R + 6}" y="${y(v) + 4}">${esc(fmt(v))}</text>`).join("")}
      ${(opts.zero || bars) && lo < 0 && hi > 0 ? `<line class="zero" x1="${L}" x2="${W - R}" y1="${y0}" y2="${y0}"/>` : ""}
      ${opts.base != null ? `<line class="base" x1="${L}" x2="${W - R}" y1="${y(opts.base)}" y2="${y(opts.base)}"/>${opts.baseLabel ? `<text class="note" x="${L + 4}" y="${y(opts.base) - 4}">${esc(opts.baseLabel)}</text>` : ""}` : ""}
      ${xt.map(([t, l]) => `<text class="axis" x="${x(t)}" y="${H - 6}" text-anchor="middle">${esc(l)}</text>`).join("")}
      ${series.map((s) => s.bars
        ? s.pts.filter((p) => p[1] != null).map((p) => `<rect class="${p[1] >= 0 ? "bar-up" : "bar-down"}" x="${(x(tms(p[0])) - bw / 2).toFixed(1)}" y="${Math.min(y(p[1]), y0).toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(1, Math.abs(y(p[1]) - y0)).toFixed(1)}" rx="1"/>`).join("")
        : `${opts.area && series.length === 1 ? `<path d="${path(s)}L${x(tms(s.pts.at(-1)[0]))},${H - B}L${x(tms(s.pts[0][0]))},${H - B}Z" fill="${s.color}" fill-opacity=".1"/>` : ""}<path d="${path(s)}" fill="none" stroke="${s.color}" stroke-width="${s.thin ? 1.5 : 2}" stroke-linejoin="round"${s.dash ? ' stroke-dasharray="5 4"' : ""}/>`).join("")}
      <line class="cross" x1="0" x2="0" y1="${T}" y2="${H - B}" visibility="hidden"/>
    </svg><div class="tip" hidden></div></div>
    ${series.length > 1 ? `<div class="legend">${series.map((s) => `<span class="leg"><i style="background:${s.color}${s.dash ? ";opacity:.6" : ""}"></i>${esc(s.name)}</span>`).join("")}</div>` : ""}`;
    const svg = el.querySelector("svg"), tip = el.querySelector(".tip"), cross = el.querySelector(".cross");
    const times = [...new Set(all.map((p) => p[0]))].sort((a, b) => a - b);
    const near = (s, t) => {
      let best = null, bd = Infinity;
      for (const p of s.pts) { const d = Math.abs(tms(p[0]) - t); if (d < bd) { bd = d; best = p; } }
      return bd < 50 * 864e5 ? best : null;
    };
    const move = (e) => {
      const r = svg.getBoundingClientRect();
      const px = (e.clientX - r.left) / r.width * W;
      const tt = x0 + (px - L) / (W - L - R) * (x1 - x0);
      let t = times[0];
      for (const z of times) if (Math.abs(z - tt) < Math.abs(t - tt)) t = z;
      cross.setAttribute("x1", x(t)); cross.setAttribute("x2", x(t)); cross.setAttribute("visibility", "visible");
      const lines = series.map((s) => { const p = near(s, t); return p && p[1] != null ? `<div><i class="dot" style="background:${s.color}"></i>${series.length > 1 ? esc(s.name) + ": " : ""}<b>${esc(fmt(p[1]))}</b></div>` : ""; }).join("");
      const lab = new Date(t).toISOString().slice(0, opts.daily ? 10 : 7);
      tip.innerHTML = `<div class="tk">${esc(period(lab, opts.quarterly))}</div>` + lines;
      tip.hidden = false;
      tip.style.left = Math.min(r.width - tip.offsetWidth - 4, Math.max(4, x(t) / W * r.width + 12)) + "px";
      tip.style.top = "6px";
    };
    svg.addEventListener("pointermove", move);
    svg.addEventListener("pointerleave", () => { tip.hidden = true; cross.setAttribute("visibility", "hidden"); });
  }
  // Yields by maturity: today against a year ago
  function curveChart(el, tenors, now, ago, agoLabel) {
    if (!tenors || !now || now.filter((v) => v != null).length < 2) { el.innerHTML = `<div class="empty">No data yet.</div>`; return; }
    const W = Math.max(280, Math.round(el.clientWidth || 600)), H = W < 500 ? 190 : 220, L = 10, R = 54, T = 14, B = 26;
    const vals = [...now, ...(ago || [])].filter((v) => v != null);
    let lo = Math.min(...vals), hi = Math.max(...vals); const pad = (hi - lo) * 0.15 || 0.5; lo -= pad; hi += pad;
    const x = (i) => L + 20 + i / (tenors.length - 1) * (W - L - R - 40);
    const y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
    const step = niceStep((hi - lo) / 4), ticks = [];
    for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) ticks.push(v);
    const line = (arr) => arr.map((v, i) => v == null ? "" : `${i && arr[i - 1] != null ? "L" : "M"}${x(i)},${y(v)}`).join("");
    el.innerHTML = `<div class="chart ec-chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Yield curve">
      ${ticks.map((v) => `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text class="axis" x="${W - R + 6}" y="${y(v) + 4}">${v.toFixed(1)}%</text>`).join("")}
      ${tenors.map((t, i) => `<text class="axis" x="${x(i)}" y="${H - 6}" text-anchor="middle">${esc(t)}</text>`).join("")}
      ${ago ? `<path d="${line(ago)}" fill="none" stroke="var(--muted)" stroke-width="2" stroke-dasharray="5 4"/>` : ""}
      <path d="${line(now)}" fill="none" stroke="var(--accent)" stroke-width="2.5"/>
      ${now.map((v, i) => v == null ? "" : `<circle cx="${x(i)}" cy="${y(v)}" r="3.5" fill="var(--accent)"/><text class="axis" x="${x(i)}" y="${y(v) - 8}" text-anchor="middle">${v.toFixed(2)}</text>`).join("")}
    </svg></div><div class="legend"><span class="leg"><i style="background:var(--accent)"></i>Now</span>${ago ? `<span class="leg"><i style="background:var(--muted)"></i>${esc(agoLabel || "A year ago")}</span>` : ""}</div>`;
  }
  const since = (pts, years) => {
    if (!years || !pts || !pts.length) return pts || [];
    const last = pts.at(-1)[0], cut = `${+last.slice(0, 4) - years}${last.slice(4)}`;
    return pts.filter((p) => p[0] >= cut);
  };
  const avg3 = (pts) => pts.map((p, i) => i >= 2 ? [p[0], (pts[i][1] + pts[i - 1][1] + pts[i - 2][1]) / 3] : null).filter(Boolean);
  const yoy = (pts, lag = 12) => pts.map((p, i) => i >= lag && pts[i - lag][1] ? [p[0], (p[1] / pts[i - lag][1] - 1) * 100] : null).filter(Boolean);
  // Redraw charts when the width changes enough to matter
  const redraws = [];
  let lastW = innerWidth;
  addEventListener("resize", () => { if (Math.abs(innerWidth - lastW) > 40) { lastW = innerWidth; for (const f of redraws) f(); } });
  const draw = (f) => { redraws.push(f); f(); };

  // ---- state
  let D = null;
  const S = { c: store.get("c", "us"), k: store.get("k", "cpi"), mode: store.get("mode", "one"), yrs: store.get("yrs", 5) };
  const IND = () => Object.fromEntries((D.indicators || []).map((i) => [i.k, i]));
  const C = (id) => (D.countries || []).find((c) => c.id === id);

  function countrySeg() {
    const html = (D.countries || []).map((c) => `<button role="tab" data-c="${c.id}" aria-selected="${c.id === S.c}"><span aria-hidden="true">${c.flag}</span> ${esc(c.short)}</button>`).join("");
    for (const id of ["ec-country", "ec-country-m"]) {
      const el = $(id); if (!el) continue;
      el.innerHTML = html;
      el.onclick = (e) => { const b = e.target.closest("button"); if (!b) return; S.c = b.dataset.c; store.set("c", S.c); countrySeg(); tiles(); mainChart(); };
    }
  }

  function tiles() {
    const c = C(S.c) || D.countries[0], I = IND();
    $("ec-title").textContent = `${c.name}: the economy at a glance`;
    const order = ["gdp", "cpi", "core", "policy", "unemp", "jobs", "y10", "wages", "retail", "indprod", "bconf", "cconf", "permits", "cli", "gdpq"];
    $("ec-tiles").innerHTML = order.filter((k) => c.ind[k] && I[k]).map((k) => {
      const s = c.ind[k], ind = I[k], q = isQ(s.pts);
      const cls1 = judge(ind, s.prev, s.v), cls2 = judge(ind, s.y1, s.v);
      const d1 = s.prev == null ? null : s.v - s.prev, d2 = s.y1 == null ? null : s.v - s.y1;
      const pts = since(s.pts, 2).map((p) => p[1]);
      return `<button class="ec-tile" type="button" data-k="${k}" aria-pressed="${k === S.k}" title="${esc(ind.why)}">
        <span class="lab">${esc(ind.n)}</span>
        <span class="row"><span class="val">${esc(fmtV(s.v, ind, false))}<small>${ind.u === "K" ? "K" : ind.u.startsWith("%") ? "%" : ""}</small></span>${spark(pts)}</span>
        <span class="chg">${k === "jobs" && s.pts.length > 3 ? `<span>3-month average <b>${signed(s.pts.slice(-3).reduce((a, p) => a + p[1], 0) / 3, 0)}K</b></span>` : d1 != null ? `<span>${q ? "q/q" : "m/m"} <b class="${cls1}">${signed(d1, ind.u === "K" ? 0 : ind.d)}</b></span>` : ""}${d2 != null ? `<span>y/y <b class="${cls2}">${signed(d2, ind.u === "K" ? 0 : ind.d)}</b></span>` : ""}</span>
        <span class="when">${esc(period(s.at, q))}${unitNote(ind) ? " · " + esc(unitNote(ind)) : ""}</span>
      </button>`;
    }).join("");
    $("ec-tiles").onclick = (e) => {
      const b = e.target.closest(".ec-tile"); if (!b) return;
      S.k = b.dataset.k; store.set("k", S.k); tiles(); mainChart();
      $("chart-sec").scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "nearest" });
    };
  }
  function spark(pts, w = 74, h = 26) {
    if (!pts || pts.length < 2) return "";
    const lo = Math.min(...pts), hi = Math.max(...pts), span = hi - lo || 1;
    const d = pts.map((p, i) => `${(i / (pts.length - 1) * w).toFixed(1)},${(h - 2 - (p - lo) / span * (h - 4)).toFixed(1)}`).join(" ");
    return `<svg class="spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true"><polyline fill="none" stroke="var(--accent)" stroke-width="1.6" points="${d}"/></svg>`;
  }

  function mainChart() {
    const I = IND(), ind = I[S.k] || I.cpi;
    if (!ind) return;
    const have = (D.indicators || []).filter((i) => D.countries.some((c) => c.ind[i.k]));
    $("ch-pick").innerHTML = have.map((i) => `<option value="${i.k}"${i.k === ind.k ? " selected" : ""}>${esc(i.n)}</option>`).join("");
    $("ch-mode").innerHTML = [["one", (C(S.c) || {}).short || "Country"], ["all", "All countries"]].map(([k, l]) => `<button role="tab" data-m="${k}" aria-selected="${k === S.mode}">${esc(l)}</button>`).join("");
    $("ch-range").innerHTML = [[2, "2Y"], [5, "5Y"], [10, "10Y"]].map(([k, l]) => `<button role="tab" data-y="${k}" aria-selected="${k === S.yrs}">${l}</button>`).join("");
    const list = S.mode === "all" ? D.countries : [C(S.c)].filter(Boolean);
    const series = list.filter((c) => c.ind[ind.k]).map((c) => ({ name: c.short, color: COLORS[c.id], pts: since(c.ind[ind.k].pts, S.yrs) }));
    $("ch-title").textContent = ind.n + (S.mode === "all" ? "" : ` · ${(C(S.c) || {}).name || ""}`);
    $("ch-why").textContent = ind.why;
    const fmt = (v) => ind.u === "K" ? Math.round(v) + "K" : v.toFixed(ind.u === "index" ? 0 : Math.abs(v) < 10 ? 1 : 0) + (ind.u.startsWith("%") ? "%" : "");
    const q = series.length && isQ(series[0].pts);
    draw.main = () => chart($("ch"), series.length === 1 && ind.u === "K" ? [{ ...series[0], bars: true }] : series, {
      fmt, zero: ind.u.includes("y/y") || ind.u.includes("q/q"), quarterly: q, area: series.length === 1 && ind.u !== "K",
      base: ind.good === "target" ? 2 : ind.u === "index" ? 100 : null, baseLabel: ind.good === "target" ? "2% target" : ind.u === "index" ? "100 = average" : "",
      label: ind.n,
    });
    draw.main();
    const src = { gdp: "OECD", gdpq: "OECD", cpi: "BIS (U.S.: Bureau of Labor Statistics)", core: "Bureau of Labor Statistics", policy: "Bank for International Settlements",
      y10: "OECD", unemp: "OECD (U.S.: Bureau of Labor Statistics)", jobs: "Bureau of Labor Statistics", wages: "OECD (U.S.: Bureau of Labor Statistics, average hourly earnings)",
      retail: "OECD", indprod: "OECD", bconf: "OECD", cconf: "OECD", permits: "OECD", cli: "OECD" }[ind.k];
    $("ch-src").textContent = src ? "Source: " + src + "." : "";
  }
  redraws.push(() => draw.main && draw.main());
  $("ch-pick").onchange = (e) => { S.k = e.target.value; store.set("k", S.k); tiles(); mainChart(); };
  $("ch-mode").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; S.mode = b.dataset.m; store.set("mode", S.mode); mainChart(); };
  $("ch-range").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; S.yrs = +b.dataset.y; store.set("yrs", S.yrs); mainChart(); };

  function signals() {
    const sig = D.signals || [];
    if (!sig.length) { $("ec-signals").innerHTML = `<div class="empty">No data yet.</div>`; return; }
    const WORD = { green: "Calm", amber: "Watch", red: "Warning" };
    $("ec-signals").innerHTML = sig.map((s) => `<div class="panel ec-sig ${s.s}">
      <div class="top-line"><span class="ec-light ${s.s}"><i></i>${WORD[s.s]}</span><span class="v">${esc(s.v)}</span></div>
      <span class="nm">${esc(s.n)}</span><p>${esc(s.note)}</p></div>`).join("");
    const n = { green: 0, amber: 0, red: 0 };
    for (const s of sig) n[s.s]++;
    const word = n.red >= 3 ? "Several warning lights are on" : n.red + n.amber >= Math.ceil(sig.length / 2) ? "Mixed: some signs of cooling" : "Mostly calm";
    const v = $("ec-verdict");
    v.hidden = false;
    v.innerHTML = `<h2>U.S. recession watch</h2><div class="big">${esc(word)}</div>
      <div class="ec-meter" aria-hidden="true">${sig.map((s) => `<i class="${s.s}" title="${esc(s.n)}"></i>`).join("")}</div>
      <span class="muted ec-small">${n.green} calm · ${n.amber} to watch · ${n.red} warning, of ${sig.length} signals. <a href="#signals">See them all</a></span>`;
  }

  function compare() {
    const I = IND(), cs = D.countries || [];
    const keys = (D.indicators || []).map((i) => i.k).filter((k) => cs.some((c) => c.ind[k]));
    $("ec-compare").innerHTML = `<table class="ec-table"><thead><tr><th>Indicator</th>${cs.map((c) => `<th><span class="ec-flag">${c.flag}</span>${esc(c.short)}</th>`).join("")}</tr></thead><tbody>
      ${keys.map((k) => `<tr data-k="${k}"><td><span class="g">${esc(I[k].g)}</span>${esc(I[k].n)}</td>${cs.map((c) => {
        const s = c.ind[k];
        if (!s) return `<td class="muted">–</td>`;
        const j = judge(I[k], s.y1, s.v);
        return `<td class="${j === "good" ? "up-soft" : j === "bad" ? "down-soft" : ""}"><span class="cell"><span class="num">${esc(fmtV(s.v, I[k]))}</span><small>${esc(period(s.at, isQ(s.pts)))}${s.y1 != null ? " · y/y " + signed(s.v - s.y1, I[k].u === "K" ? 0 : I[k].d) : ""}</small></span></td>`;
      }).join("")}</tr>`).join("")}</tbody></table>`;
    $("ec-compare").onclick = (e) => {
      const tr = e.target.closest("tr[data-k]"); if (!tr) return;
      S.k = tr.dataset.k; S.mode = "all"; store.set("k", S.k); store.set("mode", "all"); tiles(); mainChart();
      $("chart-sec").scrollIntoView({ behavior: "smooth", block: "start" });
    };
  }

  // ---- U.S. detail and cross-country small multiples
  function details() {
    const U = D.us || {}, us = C("us") || { ind: {} };
    const multi = (k, yrs = 5, smooth = false) => D.countries.filter((c) => c.ind[k]).map((c) => ({ name: c.short, color: COLORS[c.id], pts: since(smooth ? avg3(c.ind[k].pts) : c.ind[k].pts, yrs) }));
    const pct = (d = 1) => (v) => v.toFixed(d) + "%";

    draw(() => chart($("g-jobs"), [{ name: "Jobs added", color: "var(--up)", bars: true, pts: since((us.ind.jobs || {}).pts || [], 3) }], { fmt: (v) => Math.round(v) + "K" }));
    // Weekly claims: 4-week average, and the same weeks a year earlier
    const cl = U.claims || [];
    const avg = cl.map((p, i) => i >= 3 ? [p[0], (cl[i][1] + cl[i - 1][1] + cl[i - 2][1] + cl[i - 3][1]) / 4] : null).filter(Boolean);
    const recent = avg.slice(-104);
    const ago = recent.map((p) => { const t = tms(p[0]) - 364 * 864e5; const q = avg.find((a) => Math.abs(tms(a[0]) - t) < 4 * 864e5); return q ? [p[0], q[1]] : null; }).filter(Boolean);
    draw(() => chart($("g-claims"), [{ name: "4-week average", color: "var(--accent)", pts: recent.map((p) => [p[0], p[1] / 1000]) },
      { name: "Same weeks a year earlier", color: "var(--muted)", dash: true, thin: true, pts: ago.map((p) => [p[0], p[1] / 1000]) }], { fmt: (v) => Math.round(v) + "K", daily: true }));
    const J = U.jolts || {};
    draw(() => chart($("g-jolts"), [["openings", "Job openings", "var(--cmp-2)"], ["quits", "Quits", "var(--cmp-4)"], ["layoffs", "Layoffs", "var(--down)"]]
      .filter(([k]) => J[k]).map(([k, n, c]) => ({ name: n, color: c, pts: since(J[k], 6).map((p) => [p[0], p[1] / 1000]) })), { fmt: (v) => v.toFixed(1) + "M" }));
    draw(() => chart($("g-unemp"), [{ name: "Unemployment rate", color: "var(--accent)", pts: since((us.ind.unemp || {}).pts || [], 6) },
      { name: "U-6 (broad)", color: "var(--cmp-5)", pts: since(U.u6 || [], 6) }], { fmt: pct() }));

    draw(() => chart($("g-sent"), [{ name: "Sentiment", color: "var(--accent)", pts: since(U.sentiment || [], 8) }], { fmt: (v) => v.toFixed(0), base: 85, baseLabel: "long-run average", area: true }));
    const DQ = U.delinq || {};
    draw(() => chart($("g-delinq"), [["cards", "Credit cards", "var(--down)"], ["consumer_other", "Other consumer loans (incl. auto)", "var(--cmp-4)"], ["mortgage", "Home mortgages", "var(--cmp-2)"],
      ["cre", "Commercial property", "var(--cmp-5)"], ["business", "Business loans", "var(--cmp-3)"]].filter(([k]) => DQ[k]).map(([k, n, c]) => ({ name: n, color: c, pts: since(DQ[k], 10) })), { fmt: pct(1), quarterly: true }));
    draw(() => chart($("g-retail"), multi("retail", 5, true), { fmt: pct(0), zero: true }));
    draw(() => chart($("g-cconf"), multi("cconf", 5), { fmt: (v) => v.toFixed(0), base: 100 }));

    const F = U.freight || {};
    draw(() => chart($("g-freight"), [["freight", "Freight index", "var(--accent)"], ["rail", "Rail carloads", "var(--cmp-4)"], ["intermodal", "Intermodal", "var(--cmp-3)"], ["trucks", "Truck tonnage", "var(--cmp-5)"]]
      .filter(([k]) => F[k]).map(([k, n, c]) => ({ name: n, color: c, thin: k !== "freight", pts: since(avg3(yoy(F[k])), 5) })), { fmt: pct(0), zero: true }));
    draw(() => chart($("g-empire"), [{ name: "Empire State business conditions", color: "var(--accent)", pts: since(U.empire || [], 5) }], { fmt: (v) => v.toFixed(0), zero: true, area: true }));
    const bc = D.countries.filter((c) => c.ind.bconf).map((c) => `<span>${c.flag} ${esc(c.short)} <b>${c.ind.bconf.v.toFixed(1)}</b></span>`).join("");
    if (bc) $("g-empire").insertAdjacentHTML("afterend", `<div class="ec-stat-row" id="bconf-row"><span>OECD business confidence (100 = average):</span>${bc}</div>`);
    const reb = (pts) => { const b = pts.find((p) => p[1]); return b ? pts.map((p) => [p[0], p[1] / b[1] * 100]) : pts; };
    draw(() => chart($("g-cmd"), [{ name: "Copper", color: "var(--cmp-4)", pts: reb(since(U.copper || [], 2)) }, { name: "Oil (WTI)", color: "var(--cmp-6)", pts: reb(since(U.oil || [], 2)) }],
      { fmt: (v) => v.toFixed(0), base: 100, baseLabel: "2 years ago = 100", daily: true }));

    draw(() => chart($("g-policy"), multi("policy", 10), { fmt: pct(1) }));
    const cv = U.curve || {};
    const sp = (cv.t10y || []).map((p) => { const q = (cv.t3m || []).find((z) => z[0] === p[0]); return q ? [p[0], p[1] - q[1]] : null; }).filter(Boolean);
    draw(() => chart($("g-spread"), [{ name: "10-year minus 3-month", color: "var(--accent)", pts: sp }], { fmt: (v) => v.toFixed(1), zero: true, area: true, daily: true }));
    const now = U.curveNow || {}, tk = ["t3m", "t5y", "t10y", "t30y"];
    const agoV = tk.map((k) => { const s = cv[k] || []; return s.length > 52 ? s[s.length - 53][1] : null; });
    draw(() => curveChart($("g-uscurve"), ["3M", "5Y", "10Y", "30Y"], tk.map((k) => (now[k] || [])[1] ?? null), agoV));
    const ca = U.ca_curve || {};
    draw(() => curveChart($("g-cacurve"), ca.tenors, ca.now, ca.ago, ca.agoAt ? "On " + period(ca.agoAt) : null));
  }

  // ---- earnings beats by sector, from the stock side's latest results
  async function earnings() {
    const R = await load("../surprises.json");
    const cut = new Date(Date.now() - 100 * 864e5).toISOString().slice(0, 10);
    const rows = ((R && R.stocks) || []).filter((r) => r.sp != null && (r.rd || r.q || "") >= cut);
    if (rows.length < 20) { $("g-earn").innerHTML = `<div class="empty">Not enough recent reports yet.</div>`; return; }
    const by = {};
    for (const r of rows) { const k = r.sector || "Other"; (by[k] ||= { n: 0, b: 0 }); by[k].n++; if (r.sp > 0) by[k].b++; }
    const beats = rows.filter((r) => r.sp > 0).length;
    const list = Object.entries(by).filter(([, v]) => v.n >= 5).sort((a, b) => b[1].b / b[1].n - a[1].b / a[1].n);
    const med = rows.map((r) => r.sp).sort((a, b) => a - b)[Math.floor(rows.length / 2)];
    $("g-earn").innerHTML = `<div class="ec-stat-row"><span>Beat estimates: <b>${Math.round(beats / rows.length * 100)}%</b> of ${rows.length} companies</span><span>Typical surprise: <b>${signed(med, 1)}%</b></span><span>Line marks the usual ~75%</span></div>
      <div class="ec-bars">${list.map(([k, v]) => { const p = v.b / v.n * 100; return `<div class="ec-bar"><span title="${esc(k)}">${esc(k)}</span><div><i class="${p < 65 ? "low" : ""}" style="width:${p.toFixed(0)}%"></i><em></em></div><b>${p.toFixed(0)}%</b></div>`; }).join("")}</div>
      <p class="muted ec-small" style="margin-top:8px"><a href="../earnings.html">Every company's results ↗</a></p>`;
  }

  // ---- IMF outlook
  function outlook() {
    const O = D.outlook || {};
    if (!O.rows || !O.rows.length) { $("outlook").hidden = true; return; }
    $("outlook-sub").textContent = `The International Monetary Fund's World Economic Outlook (${O.vintage} edition): forecasts for growth, inflation and unemployment, Taiwan included. Later years are forecasts.`;
    const M = [["gdp", "Growth"], ["cpi", "Inflation"], ["unemp", "Unemployment"], ["debt", "Gov. debt % of GDP"], ["ca", "Current account % of GDP"]];
    let k = store.get("ol", "gdp");
    const render = () => {
      $("ol-pick").innerHTML = M.map(([m, l]) => `<button role="tab" data-m="${m}" aria-selected="${m === k}">${l}</button>`).join("");
      const yr = new Date().getFullYear();
      $("ec-outlook").innerHTML = `<table class="ec-table"><thead><tr><th>Economy</th>${O.years.map((y) => `<th>${y}${+y >= yr ? " (f)" : ""}</th>`).join("")}<th>Change</th></tr></thead><tbody>
        ${O.rows.map((r) => { const v = r[k] || []; const d = v[v.length - 1] != null && v[0] != null ? v[v.length - 1] - v[0] : null;
          return `<tr><td><span class="ec-flag">${r.flag}</span>${esc(r.name)}</td>${v.map((x) => `<td class="num">${x == null ? "–" : x.toFixed(1) + "%"}</td>`).join("")}<td class="num ${d == null ? "" : (k === "unemp" ? d < 0 : k === "cpi" ? Math.abs(v.at(-1) - 2) < Math.abs(v[0] - 2) : d > 0) ? "good" : "bad"}">${signed(d)}</td></tr>`; }).join("")}</tbody></table>`;
    };
    render();
    $("ol-pick").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; k = b.dataset.m; store.set("ol", k); render(); };
  }

  // ---- calendar from ../econ.json
  async function calendar() {
    const E = await load("../econ.json");
    const evs = (E && E.events) || [];
    if (!evs.length) { $("calendar").hidden = true; return; }
    const iso = (d) => d.toISOString().slice(0, 10);
    const today = new Date(); today.setUTCHours(0, 0, 0, 0);
    const monday = new Date(today); monday.setUTCDate(today.getUTCDate() - ((today.getUTCDay() + 6) % 7));
    const W = [["past", "Past week", -7, 0], ["week", "This week", 0, 7], ["next", "Next week", 7, 14]];
    let w = "week";
    const render = () => {
      $("cal-when").innerHTML = W.map(([k, l]) => `<button role="tab" data-w="${k}" aria-selected="${k === w}">${l}</button>`).join("");
      const [, , a, b] = W.find((x) => x[0] === w);
      const from = new Date(monday); from.setUTCDate(monday.getUTCDate() + a);
      const to = new Date(monday); to.setUTCDate(monday.getUTCDate() + b);
      let list = evs.filter((e) => e.d >= iso(from) && e.d < iso(to));
      const key = list.filter((e) => e.key);
      if (key.length >= 6) list = key;
      const days = [...new Set(list.map((e) => e.d))];
      $("ec-cal").innerHTML = days.length ? days.map((d) => `<div class="ec-day"><h3>${new Date(d + "T12:00:00Z").toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" })}</h3>
        <div class="panel">${list.filter((e) => e.d === d).map((e) => `<div class="ec-ev${e.key ? " key" : ""}">
          <span class="t">${e.at ? new Date(e.at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : "All day"}</span>
          <span class="f" title="${esc(e.c)}">${e.f || ""}</span>
          <span class="n"><b>${esc(e.n)}</b>${e.key ? '<span class="star" title="Tends to move markets">★</span>' : ""}${e.why ? `<span class="why">${esc(e.why)}</span>` : ""}</span>
          <span class="nums"><span>Actual<b>${esc(e.a || "–")}</b></span><span>Forecast<b>${esc(e.fc || "–")}</b></span><span>Previous<b>${esc(e.pv || "–")}</b></span></span>
        </div>`).join("")}</div></div>`).join("") : `<div class="empty">Nothing scheduled.</div>`;
    };
    render();
    $("cal-when").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; w = b.dataset.w; render(); };
  }

  // ---- news
  async function news() {
    const N = await load("news.json");
    const items = (N && N.items) || [];
    if (!items.length) { $("ec-news").innerHTML = `<div class="empty">Headlines load after the next refresh.</div>`; return; }
    const TOP = [["", "All topics"], ["cb", "🏛️ Central banks"], ["inflation", "Inflation"], ["rates", "Rates"], ["jobs", "Jobs"], ["layoffs", "Layoffs"], ["growth", "Growth & recession"],
      ["trade", "Trade & tariffs"], ["consumers", "Consumers"], ["business", "Business"], ["housing", "Housing"]];
    const CTY = [["", "🌐 Everywhere"], ["us", "🇺🇸 U.S."], ["ca", "🇨🇦 Canada"], ["jp", "🇯🇵 Japan"], ["kr", "🇰🇷 Korea"], ["tw", "🇹🇼 Taiwan"], ["cn", "🇨🇳 China"], ["eu", "🇪🇺 Europe"]];
    const F = { tp: store.get("ntp", ""), c: store.get("nc", ""), n: 24 };
    const ago = (iso) => {
      if (!iso) return "";
      const m = (Date.now() - Date.parse(iso)) / 6e4;
      return m < 60 ? Math.max(1, Math.round(m)) + " min ago" : m < 1440 ? Math.round(m / 60) + " h ago" : Math.round(m / 1440) + " d ago";
    };
    const NAMES = Object.fromEntries(TOP.slice(1));
    const FLAGS = { us: "🇺🇸", ca: "🇨🇦", jp: "🇯🇵", kr: "🇰🇷", tw: "🇹🇼", cn: "🇨🇳", eu: "🇪🇺" };
    const render = () => {
      $("nw-topic").innerHTML = TOP.filter(([k]) => !k || items.some((x) => k === "cb" ? x.cb : (x.tp || []).includes(k))).map(([k, l]) => `<button class="chip" type="button" data-k="${k}" aria-pressed="${k === F.tp}">${l}</button>`).join("");
      $("nw-country").innerHTML = CTY.filter(([k]) => !k || items.some((x) => (x.c || []).includes(k))).map(([k, l]) => `<button class="chip" type="button" data-k="${k}" aria-pressed="${k === F.c}">${l}</button>`).join("");
      const list = items.filter((x) => (!F.tp || (F.tp === "cb" ? x.cb : (x.tp || []).includes(F.tp))) && (!F.c || (x.c || []).includes(F.c)));
      $("ec-news").innerHTML = list.slice(0, F.n).map((x) => `<a class="panel ec-story${x.cb ? " cb" : ""}" href="${esc(x.u)}" target="_blank" rel="noopener">
        <span class="meta"><b>${esc(x.s || "")}</b><span>${esc(ago(x.at))}</span>${(x.c || []).map((c) => FLAGS[c] ? `<span title="${esc(c)}">${FLAGS[c]}</span>` : "").join("")}</span>
        <h3>${esc(x.t)}</h3>${x.d ? `<p>${esc(x.d)}</p>` : ""}
        ${(x.tp || []).length ? `<span class="meta">${x.tp.map((t) => `<span class="tagx">${esc(NAMES[t] || t)}</span>`).join("")}</span>` : ""}</a>`).join("") || `<div class="empty">No headlines match. Try another topic or country.</div>`;
      $("nw-more").hidden = list.length <= F.n;
    };
    render();
    $("nw-topic").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; F.tp = b.dataset.k; F.n = 24; store.set("ntp", F.tp); render(); };
    $("nw-country").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; F.c = b.dataset.k; F.n = 24; store.set("nc", F.c); render(); };
    $("nw-more").onclick = () => { F.n += 24; render(); };
  }

  // ---- start
  (async function () {
    D = await load("data.json");
    news();
    calendar();
    if (!D || !D.countries) {
      $("updated").textContent = "Data not built yet";
      $("ec-tiles").innerHTML = `<div class="empty">The economic data is gathered by the site's next refresh. Check back shortly.</div>`;
      return;
    }
    if (!C(S.c)) S.c = D.countries[0].id;
    if (!IND()[S.k]) S.k = "cpi";
    const at = new Date(D.updated);
    $("updated").textContent = "Data updated " + at.toLocaleDateString(undefined, { month: "short", day: "numeric" }) + ", " + at.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
    countrySeg(); tiles(); mainChart(); signals(); compare(); details(); outlook(); earnings();
  })();
})();
