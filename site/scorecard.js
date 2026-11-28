// The Pick Scorecard: every saved week of buy ideas, sell ideas and stocks to watch (scorecard.json from
// build_recap.py), with each pick's move in its own week and since, against its own market.
(async function () {
  const { esc, money, pct, stockUrl, store } = UI;
  const $ = (id) => document.getElementById(id);
  let S;
  try { S = await UI.load("scorecard.json"); }
  catch {
    $("updated").textContent = "";
    $("sc-stats").innerHTML = `<div class="panel empty">The scorecard hasn't been built yet. It's written after each weekday's US close.</div>`;
    return;
  }
  UI.updated(new Date(S.generated));
  const weeks = S.weeks || [];
  if (!weeks.length) {
    $("sc-stats").innerHTML = `<div class="panel empty">Each week's picks are saved when they're published; the first results show here once they've traded.</div>`;
    return;
  }
  const wk = (iso, o = { month: "short", day: "numeric", year: "numeric" }) => new Date(iso + "T12:00:00Z").toLocaleDateString(undefined, { timeZone: "UTC", ...o });
  const KIND = { buy: "Buy idea", sell: "Sell idea", watch: "To watch" };
  const pill = (k) => `<span class="pill ${k === "buy" ? "buy" : k === "sell" ? "sell" : ""}">${KIND[k]}</span>`;
  const won = (p, key, bkey) => p[key] == null || p[bkey] == null ? null : p.k === "sell" ? p[key] < p[bkey] : p[key] > p[bkey];
  $("sc-lede").innerHTML = `Every buy idea, sell idea and stock to watch the site has published since the week of ${esc(wk(S.since, { month: "long", day: "numeric", year: "numeric" }))}, and how each has done against its own market. Nothing is left out or picked after the fact.`;

  // ---- headline numbers
  const T = S.totals || {};
  const tile = (label, big, sub) => `<div><span class="muted">${label}</span><b class="num">${big}</b><span class="muted small">${sub}</span></div>`;
  const rate = (t) => t && t.vs ? `${t.wins} of ${t.vs}` : "–";
  const share = (t) => t && t.vs ? `${Math.round(t.wins / t.vs * 100)}%` : "";
  const b = T.buy || {}, s = T.sell || {}, w = T.watch || {};
  const closedWeeks = weeks.filter((x) => x.closed).length;
  $("sc-stats").innerHTML = `<div class="panel track">
    <div class="track-stats">
      ${tile("Buy ideas that beat their market", rate(b.since), `${share(b.since)} since picked`)}
      ${tile("Average buy idea", pct(b.since && b.since.avg), `their markets ${pct(b.since && b.since.bench)}`)}
      ${tile("Sell ideas that lagged their market", rate(s.since), `${share(s.since)} · average ${pct(s.since && s.since.avg)}`)}
      ${tile("Average stock to watch", pct(w.since && w.since.avg), `their markets ${pct(w.since && w.since.bench)}`)}
    </div>
    <p class="hint">${weeks.length} week${weeks.length === 1 ? "" : "s"} of picks, ${closedWeeks} closed. ${b.week && b.week.vs ? `In the week they were picked, ${b.week.wins} of ${b.week.vs} buy ideas beat their market (average ${pct(b.week.avg)} against ${pct(b.week.bench)}).` : "Results within each pick's own week show once its Friday close is saved."}</p>
  </div>`;

  // ---- week by week
  const wsort = { key: "week", dir: -1 };
  const score = (r, k, key, bkey) => r[k + key] == null ? "–" : `${pct(r[k + key])} <span class="muted small">vs ${pct(r[k + bkey])}</span>`;
  UI.table($("sc-weeks"), [
    { key: "week", label: "Week of", left: true, sm: true, val: (r) => r.week, html: (r) => `<button type="button" class="linkish" data-week="${r.week}"><b>${esc(wk(r.week))}</b></button>${r.closed ? "" : ` <span class="pill">Open</span>`}` },
    { key: "buyWk", label: "Buy ideas, in its week", val: (r) => r.buyWk, html: (r) => score(r, "buy", "Wk", "WkBench") },
    { key: "buyWkWins", label: "Beat market", val: (r) => r.buyWkN ? r.buyWkWins / r.buyWkN : null, html: (r) => r.buyWkN ? `<span class="num">${r.buyWkWins} of ${r.buyWkN}</span>` : "–" },
    { key: "buy", label: "Buy ideas, since", sm: true, val: (r) => r.buy, html: (r) => score(r, "buy", "", "Bench") },
    { key: "sell", label: "Sell ideas, since", val: (r) => r.sell, html: (r) => score(r, "sell", "", "Bench") },
    { key: "watch", label: "To watch, since", val: (r) => r.watch, html: (r) => score(r, "watch", "", "Bench") },
  ], weeks, wsort);

  // ---- every pick
  const all = weeks.flatMap((x) => x.picks.map((p) => ({ ...p, week: x.week })));
  const state = { kind: "buy", week: "", ...store.get("scorecard", {}) };
  $("sc-week").innerHTML = `<option value="">Every week</option>` + weeks.map((x) => `<option value="${x.week}">Week of ${esc(wk(x.week))}</option>`).join("");
  if (!weeks.some((x) => x.week === state.week)) state.week = "";
  const sort = { key: "ret", dir: -1 };
  const mark = (v) => v == null ? "" : v ? ` <span class="sc-win" title="Won">✓</span>` : ` <span class="sc-loss" title="Lost">✗</span>`;
  function render() {
    store.set("scorecard", state);
    $("sc-kind").innerHTML = [["", "All"], ["buy", "Buy ideas"], ["sell", "Sell ideas"], ["watch", "To watch"]]
      .map(([k, l]) => `<button role="tab" aria-selected="${k === state.kind}" data-k="${k}">${l}</button>`).join("");
    $("sc-week").value = state.week;
    const rows = all.filter((p) => (!state.kind || p.k === state.kind) && (!state.week || p.week === state.week));
    UI.table($("sc-table"), [
      { key: "name", label: "Stock", left: true, sm: true, val: (p) => p.n || p.t,
        html: (p) => `<div class="co"><span class="nm"><a href="${stockUrl(p.t)}">${esc(p.n || p.t)}</a></span><span class="tk">${esc(p.s || p.t)}</span>${p.why && p.why.length ? `<span class="sc-why">${esc(p.why.join(", "))}</span>` : ""}</div>` },
      { key: "week", label: "Week of", val: (p) => p.week, html: (p) => `<span class="num">${esc(wk(p.week, { month: "short", day: "numeric" }))}</span>` },
      { key: "k", label: "Type", val: (p) => p.k, html: (p) => pill(p.k) },
      { key: "p", label: "Picked at", html: (p) => `<span class="num">${money(p.p, p.cur || "USD")}</span>` },
      { key: "wk", label: "In its week", val: (p) => p.wk, html: (p) => `${pct(p.wk)}${mark(won(p, "wk", "bwk"))}` },
      { key: "now", label: "Now", html: (p) => `<span class="num">${money(p.now, p.cur || "USD")}</span>` },
      { key: "ret", label: "Since", sm: true, val: (p) => p.ret, html: (p) => `${pct(p.ret)}${mark(won(p, "ret", "bret"))}` },
      { key: "bret", label: "Its market", val: (p) => p.bret, html: (p) => pct(p.bret) },
    ], rows, sort, { empty: "No picks match." });
  }
  $("sc-kind").addEventListener("click", (e) => { const x = e.target.closest("button[data-k]"); if (x) { state.kind = x.dataset.k; render(); } });
  $("sc-week").addEventListener("change", () => { state.week = $("sc-week").value; render(); });
  $("sc-weeks").addEventListener("click", (e) => {
    const x = e.target.closest("button[data-week]");
    if (!x) return;
    state.week = x.dataset.week;
    render();
    $("sc-all-sec").scrollIntoView({ behavior: "smooth" });
  });
  render();
})();
