// The Weekend page: the week in review (recap.json from build_recap.py, plus a heat map of the week's moves
// from market.json) and the week ahead (economic calendar from econ.json, earnings dates from market.json and
// the stocks to watch from data.json). On weekdays the same page shows the past five sessions and the rest of
// the current week.
(async function () {
  const { esc, money, pct, big, stockUrl, store } = UI;
  const $ = (id) => document.getElementById(id);

  const now = new Date();
  const weekend = now.getDay() === 0 || now.getDay() === 6;
  const iso = (d) => d.toISOString().slice(0, 10);
  const utcDay = (d) => new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const addDays = (d, n) => { const x = new Date(d); x.setUTCDate(x.getUTCDate() + n); return x; };
  const today = utcDay(now);
  // The week ahead: next week on weekends, the current week on weekdays
  const monday = addDays(today, weekend ? (now.getDay() === 6 ? 2 : 1) : -((now.getDay() + 6) % 7));
  const days = [0, 1, 2, 3, 4].map((i) => addDays(monday, i));
  const fmt = (d, o) => d.toLocaleDateString(undefined, { timeZone: "UTC", ...o });
  const wk = (isoDate) => fmt(new Date(isoDate + "T12:00:00Z"), { month: "long", day: "numeric" });
  const span = `${fmt(days[0], { month: "short", day: "numeric" })} – ${fmt(days[4], { month: "short", day: "numeric" })}`;

  if (!weekend) {
    $("wk-title").textContent = "The week in review and the week ahead";
    $("wk-lede").textContent = "The past five sessions across the eight markets, how the latest picks are doing, and what's still to come this week. On weekends this page becomes the weekend edition.";
    $("review-title").textContent = "The past five sessions";
    $("ahead-title").textContent = `The rest of this week (${span})`;
  } else {
    $("ahead-title").textContent = `The week ahead (${span})`;
  }

  const [R, M, D, E, S] = await Promise.all([
    UI.load("recap.json").catch(() => null),
    UI.market().catch(() => null),
    UI.load("data.json").catch(() => null),
    UI.load("econ.json").catch(() => null),
    UI.load("scorecard.json").catch(() => null),
  ]);
  const gen = (R && R.generated) || (M && M.generated);
  if (gen) UI.updated(new Date(gen));
  else $("updated").textContent = "";
  const by = M ? M.byTicker : {};
  const link = (s) => `<a href="${stockUrl(s.t)}" title="${esc(s.n || "")}"><b>${esc(s.s || s.t)}</b> <span class="muted">${esc(s.n || "")}</span></a>`;
  const short = (n) => String(n || "").replace(/ \(.*\)/, "");

  // =============== The week in review
  const out = [];
  const sec = (title, body, cls = "", id = "") => out.push(`<section class="panel recap-sec ${cls}"${id ? ` id="${id}"` : ""}><h2>${title}</h2>${body}</section>`);
  if (R && R.weekOf && weekend) $("review-lede").textContent = `The week of ${wk(R.weekOf)}: how each market did, its best and worst stocks, and the week's heat map.`;

  // ---- each market's week
  const ix = ((R && R.indexes) || []).filter((i) => i.w1 != null).sort((a, b) => b.w1 - a.w1);
  if (ix.length) {
    const up = ix.filter((i) => i.w1 > 0).length;
    sec("The markets", `<p class="brief-lead">${up === ix.length ? "Every market rose" : up === 0 ? "Every market fell" : `${up} of ${ix.length} markets rose`} ${weekend ? "this week" : "over the past five sessions"}. ${esc(short(ix[0].n))} did best at ${pct(ix[0].w1)}${ix.length > 1 ? `, ${esc(short(ix[ix.length - 1].n))} worst at ${pct(ix[ix.length - 1].w1)}` : ""}.</p>
      <div class="recap-ix">${ix.map((i) => `<div class="recap-card"><span class="muted">${esc(short(i.n))}</span><b class="num">${i.level != null ? i.level.toLocaleString(undefined, { maximumFractionDigits: 0 }) : "–"}</b><span>Week ${pct(i.w1)}</span><span class="muted small">Month ${pct(i.m1)} · YTD ${pct(i.ytd)}</span></div>`).join("")}</div>`);
  }

  // ---- best and worst stocks and the heat map, one market at a time
  const byIx = (R && R.byIndex) || [];
  const markets = byIx.length ? byIx.map((x) => ({ id: x.id, n: x.n })) : (M ? M.indexes.map((i) => ({ id: i.id, n: i.name })) : []);
  const state = { market: "sp500", ...store.get("weekend", {}) };
  if (!markets.some((m) => m.id === state.market) && markets.length) state.market = markets[0].id;
  if (markets.length) {
    sec("Best and worst by market", `<div class="tabs" id="wk-markets" role="tablist" aria-label="Market"></div>
      <div id="wk-movers"></div>
      <h3 class="wk-heat-title">The week's heat map <span class="hint" id="wk-heat-note"></span></h3>
      <div class="heat wk-heat" id="wk-heat"></div>
      <div class="wk-heat-foot"><div class="heat-legend" id="wk-legend"></div><a class="btn" id="wk-heat-open" href="heatmap.html">Open the full heat map →</a></div>`, "", "wk-movers-sec");
  }

  // ---- big moves across every market, sectors, rates and earnings reactions
  const mv = (rows) => `<ol class="recap-list">${rows.map((s) => `<li>${link(s)}<span>${pct(s.w1)}</span></li>`).join("")}</ol>`;
  if (R && (R.gainers || []).length) {
    sec("Biggest moves anywhere", `<p class="hint">Companies worth $2 billion or more, all eight markets together.</p>
      <div class="recap-two"><div><h3>Gainers</h3>${mv(R.gainers)}</div><div><h3>Losers</h3>${mv(R.losers || [])}</div></div>`);
  }
  if (R && (R.sectors || []).length) {
    const max = Math.max(...R.sectors.map((x) => Math.abs(x.w1)), 0.1);
    sec("Sectors", `<p class="hint">Each sector's move, weighted by company size, all eight markets together.</p>
      <ul class="recap-bars">${R.sectors.map((x) => `<li><span>${esc(x.n)}</span><span class="rb"><i class="${x.w1 >= 0 ? "pos" : "neg"}" style="width:${(Math.abs(x.w1) / max * 50).toFixed(1)}%"></i></span>${pct(x.w1)}</li>`).join("")}</ul>`);
  }
  const mac = ((R && R.macro) || []).filter((m) => m.w1 != null);
  if (mac.length || (R && (R.earnings || []).length)) {
    sec("Rates, commodities and earnings", `<div class="recap-two">
      ${mac.length ? `<div><h3>Rates, commodities and crypto</h3><ul class="recap-list plain">${mac.map((m) => `<li><a href="${stockUrl(m.t)}"><b>${esc(m.n)}</b></a><span>${pct(m.w1)}</span></li>`).join("")}</ul></div>` : ""}
      ${(R.earnings || []).length ? `<div><h3>Biggest earnings reactions</h3><ul class="recap-list plain">${R.earnings.map((e) => `<li>${link(e)}<span>${e.sp != null ? `<span class="pill ${e.sp > 0 ? "buy" : "sell"}">${e.sp > 0 ? "Beat" : "Missed"}</span> ` : ""}${pct(e.mv)}</span></li>`).join("")}</ul></div>` : ""}
    </div>`);
  }

  // ---- how the latest closed week's picks did (the open week's, so far, until one has closed)
  const weeks = (S && S.weeks) || [];
  const last = weeks.find((w) => w.closed) || weeks[0];
  if (last) {
    const closed = last.closed;
    const key = closed ? "wk" : "ret", bkey = closed ? "bwk" : "bret";
    const buys = last.picks.filter((p) => p.k === "buy" && p[key] != null).sort((a, b) => b[key] - a[key]);
    const sells = last.picks.filter((p) => p.k === "sell" && p[key] != null);
    const beat = buys.filter((p) => p[bkey] != null && p[key] > p[bkey]).length;
    const lagged = sells.filter((p) => p[bkey] != null && p[key] < p[bkey]).length;
    const avg = (a, k) => (a.length ? a.reduce((s, p) => s + p[k], 0) / a.length : null);
    const vsB = buys.filter((p) => p[bkey] != null);
    const row = (p) => `<li>${link(p)}<span>${pct(p[key])} <span class="muted small">vs ${pct(p[bkey])}</span></span></li>`;
    sec(closed ? `How the picks for the week of ${esc(wk(last.week))} did` : `How this week's picks are doing so far`, `
      <div class="track-stats">
        <div><span class="muted">Buy ideas</span><b>${pct(avg(buys, key))}</b><span class="muted small">their markets ${pct(avg(vsB, bkey))}</span></div>
        <div><span class="muted">Beat their market</span><b class="num">${vsB.length ? `${beat} of ${vsB.length}` : "–"}</b><span class="muted small">buy ideas</span></div>
        <div><span class="muted">Sell ideas</span><b>${pct(avg(sells, key))}</b><span class="muted small">${sells.length ? `${lagged} of ${sells.length} lagged their market` : ""}</span></div>
      </div>
      ${buys.length ? `<div class="recap-two"><div><h3>Best buy ideas</h3><ol class="recap-list">${buys.slice(0, 5).map(row).join("")}</ol></div>
        <div><h3>Worst buy ideas</h3><ol class="recap-list">${buys.slice(-5).reverse().map(row).join("")}</ol></div></div>` : ""}
      <p class="hint">${closed ? "From the close before the picks were saved to that Friday's close" : "From the close before the picks were saved to the latest close"}, against each stock's own market. <a href="scorecard.html">Every pick since ${esc(wk(S.since))} on the scorecard →</a></p>`, "recap-picks");
  } else {
    sec("How the picks did", `<p>Each week's buy and sell ideas are saved when they're published. Their results show here and on the <a href="scorecard.html">pick scorecard</a> once the first week has closed.</p>`);
  }
  $("recap").innerHTML = out.length ? out.join("") : `<div class="panel empty">The week in review hasn't been built yet. It's written after each weekday's US close.</div>`;

  // ---- market tabs: movers and the heat map
  function drawMarket() {
    store.set("weekend", state);
    const tabs = $("wk-markets");
    if (!tabs) return;
    tabs.innerHTML = markets.map((m) => `<button class="tab" role="tab" aria-selected="${m.id === state.market}" data-id="${m.id}">${esc(short(m.n))}</button>`).join("");
    const x = byIx.find((b) => b.id === state.market);
    $("wk-movers").innerHTML = x ? `<p class="hint">${x.up} of ${x.count} stocks rose${x.w1 != null ? `; the index moved ${pct(x.w1)}` : ""}.</p>
      <div class="recap-two"><div><h3>Best</h3>${x.gainers.length ? mv(x.gainers) : `<p class="muted">No stock rose.</p>`}</div>
      <div><h3>Worst</h3>${x.losers.length ? mv(x.losers) : `<p class="muted">No stock fell.</p>`}</div></div>` : "";
    $("wk-heat-open").href = `heatmap.html?m=${encodeURIComponent(state.market)}&p=w1`;
    heat();
  }
  if ($("wk-markets")) {
    $("wk-markets").addEventListener("click", (e) => { const b = e.target.closest("button[data-id]"); if (b) { state.market = b.dataset.id; drawMarket(); } });
    let rw = 0;
    addEventListener("resize", () => { const w = $("wk-heat").clientWidth; if (w !== rw) { rw = w; heat(); } });
  }

  // Squarified treemap, as on the Heatmap page: lays out items (with .w weights) in the box x, y, w, h
  function squarify(items, x, y, w, h) {
    const res = [];
    const total = items.reduce((a, it) => a + it.w, 0);
    if (!total || w <= 0 || h <= 0) return res;
    const scale = (w * h) / total;
    let rest = items.map((it) => ({ it, a: it.w * scale }));
    while (rest.length) {
      const sh = Math.min(w, h);
      let row = [], best = Infinity;
      for (const r of rest) {
        const next = row.concat(r);
        const sum = next.reduce((a, q) => a + q.a, 0);
        const max = Math.max(...next.map((q) => q.a)), min = Math.min(...next.map((q) => q.a));
        const worst = Math.max((sh * sh * max) / (sum * sum), (sum * sum) / (sh * sh * min));
        if (worst > best) break;
        best = worst;
        row = next;
      }
      const sum = row.reduce((a, q) => a + q.a, 0);
      const thick = sum / sh;
      let off = 0;
      for (const q of row) {
        const len = q.a / thick;
        if (w >= h) res.push({ ...q.it, x, y: y + off, w: thick, h: len });
        else res.push({ ...q.it, x: x + off, y, w: len, h: thick });
        off += len;
      }
      if (w >= h) { x += thick; w -= thick; } else { y += thick; h -= thick; }
      rest = rest.slice(row.length);
    }
    return res;
  }
  const CAP = 6; // full color at a 6% weekly move, as on the Heatmap page
  const color = (v) => {
    if (v == null) return "var(--surface-2)";
    const mix = Math.round(18 + Math.min(1, Math.abs(v) / CAP) * 82);
    return `color-mix(in srgb, ${v >= 0 ? "var(--heat-up)" : "var(--heat-down)"} ${mix}%, var(--heat-flat))`;
  };
  function heat() {
    const el = $("wk-heat");
    if (!el) return;
    if (!M) { el.innerHTML = `<div class="empty">Stock data could not be loaded.</div>`; return; }
    $("wk-legend").innerHTML = [-CAP, -CAP / 2, 0, CAP / 2, CAP].map((v) => `<span style="background:${color(v)}">${v > 0 ? "+" : ""}${v}%</span>`).join("");
    const list = M.stocks.filter((s) => s.ix.includes(state.market) && s.mcapUsd > 0);
    const secs = {};
    for (const s of list) (secs[s.sector || "Other"] ||= []).push(s);
    const groups = Object.entries(secs).map(([name, st]) => {
      const moved = st.filter((s) => s.w1 != null), cap = moved.reduce((a, s) => a + s.mcapUsd, 0);
      return { name, w: st.reduce((a, s) => a + s.mcapUsd, 0), stocks: st.sort((a, b) => b.mcapUsd - a.mcapUsd),
        chg: cap ? moved.reduce((a, s) => a + s.w1 * s.mcapUsd, 0) / cap : null };
    }).sort((a, b) => b.w - a.w);
    const W = el.clientWidth, H = Math.round(Math.max(320, Math.min(560, W * 0.58)));
    el.style.height = H + "px";
    let html = "";
    for (const g of squarify(groups, 0, 0, W, H)) {
      const head = g.h > 40 && g.w > 60;
      html += `<div class="heat-sec" style="left:${g.x}px;top:${g.y}px;width:${g.w}px;height:${g.h}px">${head ? `<span class="heat-sec-name">${esc(g.name)} ${g.chg == null ? "" : (g.chg >= 0 ? "+" : "") + g.chg.toFixed(1) + "%"}</span>` : ""}</div>`;
      const top = head ? 18 : 0;
      for (const b of squarify(g.stocks.map((s) => ({ s, w: s.mcapUsd })), g.x + 1, g.y + top + 1, g.w - 2, g.h - top - 2)) {
        const v = b.s.w1, large = b.w > 54 && b.h > 34, small = b.w > 30 && b.h > 16;
        const fs = Math.max(10, Math.min(20, Math.sqrt(b.w * b.h) / 5));
        html += `<a class="heat-box" href="${stockUrl(b.s.t)}" title="${esc(b.s.n)} ${v == null ? "" : (v >= 0 ? "+" : "") + v.toFixed(1) + "%"}" style="left:${b.x}px;top:${b.y}px;width:${b.w}px;height:${b.h}px;background:${color(v)};font-size:${fs.toFixed(0)}px">${large || small ? `<span class="hb-sym">${esc(b.s.s)}</span>` : ""}${large ? `<span class="hb-chg">${v == null ? "–" : (v >= 0 ? "+" : "") + v.toFixed(1) + "%"}</span>` : ""}</a>`;
      }
    }
    el.innerHTML = list.length ? html : `<div class="empty">No company sizes for this market yet.</div>`;
    $("wk-heat-note").textContent = `· ${list.length} stocks, sized by company value`;
  }
  drawMarket();

  // =============== The week ahead
  const ahead = [];
  const box = (title, body, cls = "") => ahead.push(`<section class="panel recap-sec ${cls}"><h2>${title}</h2>${body}</section>`);
  const todayIso = iso(today);
  const dayCols = (byDay, item, empty) => `<div class="cal-week wk-week">${days.map((d) => {
    const k = iso(d), items = byDay[k] || [];
    return `<div class="cal-day ${k === todayIso ? "today" : ""} ${k < todayIso ? "past" : ""}">
      <h3>${fmt(d, { weekday: "short" })} <span>${fmt(d, { month: "short", day: "numeric" })}</span>${items.length ? `<em>${items.total || items.length}</em>` : ""}</h3>
      ${items.length ? `<ul>${items.map(item).join("")}</ul>` : `<p class="muted">${empty}</p>`}
      ${items.total > items.length ? `<p class="hint">+${items.total - items.length} more</p>` : ""}
    </div>`;
  }).join("")}</div>`;

  // ---- economic events
  const from = iso(days[0]), to = iso(days[4]);
  const events = ((E && E.events) || []).filter((e) => e.key && e.d >= from && e.d <= to);
  if (E) {
    const byDay = {};
    for (const e of events) (byDay[e.d] ||= []).push(e);
    const time = (e) => e.at ? new Date(e.at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : "All day";
    const central = events.filter((e) => /rate decision|rate statement|fomc statement/i.test(e.n));
    box("Economic calendar", `<p class="hint">The releases and central bank decisions that move markets most${central.length ? `, including ${central.map((e) => `${e.f} ${esc(e.n)} (${fmt(new Date(e.d + "T12:00:00Z"), { weekday: "long" })})`).join(", ")}` : ""}. Times are in your time zone; hover for what each one measures.</p>
      ${dayCols(byDay, (e) => `<li class="econ-li"><span title="${esc(e.why || e.n)}"><b>${e.f} ${esc(e.n)}</b><span>${esc(time(e))}${e.a ? ` · actual ${esc(e.a)}` : e.fc ? ` · forecast ${esc(e.fc)}` : ""}${e.pv ? ` · last ${esc(e.pv)}` : ""}</span></span></li>`, "No major releases")}
      <p class="hint"><a href="earnings.html?k=econ#cal">Every release on the economic calendar →</a></p>`);
  }

  // ---- earnings
  if (M) {
    const rep = M.stocks.filter((s) => s.earnings && s.earnings >= from && s.earnings <= to);
    const byDay = {};
    for (const s of rep) (byDay[s.earnings] ||= []).push(s);
    for (const k of Object.keys(byDay)) {
      const all = byDay[k].sort((a, b) => (b.mcapUsd || 0) - (a.mcapUsd || 0));
      byDay[k] = all.slice(0, 8);
      byDay[k].total = all.length;
    }
    const biggest = rep.slice().sort((a, b) => (b.mcapUsd || 0) - (a.mcapUsd || 0)).slice(0, 5);
    box("Earnings", `<p class="hint">${rep.length ? `${rep.length} companies across the eight markets report${biggest.length ? `, the biggest being ${biggest.map((s) => `<a href="${stockUrl(s.t)}">${esc(s.n)}</a>`).join(", ")}` : ""}.` : "No earnings dates are known for these days yet."} Biggest companies first.</p>
      ${dayCols(byDay, (s) => `<li><a href="${stockUrl(s.t)}" title="${esc(s.n)} · ${big(s.mcapUsd)}"><b>${esc(s.s)}</b><span>${esc(s.n)}</span></a></li>`, "None scheduled")}
      <p class="hint"><a href="earnings.html#cal">The full earnings calendar →</a></p>`);
  }

  // ---- stocks to watch Monday
  const watch = ((D && D.watchlist) || []).slice(0, 8);
  if (watch.length) {
    box(weekend ? "Stocks to watch Monday" : "Stocks to watch", `<p class="hint">Earnings coming up, a breakout near the 52-week high, or a big move last week. Automatic screens, not advice.</p>
      <div class="wk-watch">${watch.map((r) => {
        const s = by[r.ticker] || {};
        return `<a class="panel wk-watch-card" href="${stockUrl(r.ticker)}">
          <span class="wk-watch-top"><b>${esc(r.symbol || r.ticker)}</b><span class="num">${money(r.price, r.currency || "USD")}</span></span>
          <span class="muted wk-watch-name">${esc(r.name || "")}</span>
          <span class="small">Week ${pct(r.chg1w)}${s.sector ? ` · <span class="muted">${esc(s.sector)}</span>` : ""}</span>
          <ul>${(r.why || []).map((w) => `<li>${esc(w)}</li>`).join("")}</ul>
        </a>`;
      }).join("")}</div>
      <p class="hint">${weekend ? "Next week's buy and sell ideas are saved with Sunday's update and added to the scorecard. " : ""}<a href="markets.html">This week's top 10 and buy ideas →</a></p>`);
  }
  $("ahead-box").innerHTML = ahead.length ? ahead.join("") : `<div class="panel empty">The week ahead couldn't be loaded. Try again after the next data refresh.</div>`;

  // Weekdays lead with the review; old links to a section land on it once drawn
  if (location.hash) setTimeout(() => { const el = document.getElementById(location.hash.slice(1)); if (el) el.scrollIntoView(); }, 300);
})();
