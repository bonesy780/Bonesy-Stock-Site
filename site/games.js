// ClaudeGames: this week's pick (games.json from build_games.py), a countdown to Monday's bell and Friday's
// close, a live "survival meter" for the $1,000 trade against the $10 fee, and every round's result.
(async function () {
  const { esc, money, stockUrl } = UI;
  const $ = (id) => document.getElementById(id);
  const IX = { sp500: "S&P 500", tsx: "TSX" };
  const OUT = { won: "Beat the fee", under: "Made money, under $10", lost: "Lost money" };
  const SHAPE = { won: "circle", under: "tri", lost: "sq" };
  const day = (iso, o = { weekday: "long", month: "short", day: "numeric" }) =>
    new Date(iso + "T12:00:00Z").toLocaleDateString(undefined, { timeZone: "UTC", ...o });
  const when = (iso) => new Date(iso).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });
  const signed = (v, cur) => (v > 0 ? "+" : v < 0 ? "−" : "") + money(Math.abs(v), cur);

  let G;
  try { G = await UI.load("games.json"); }
  catch {
    $("updated").textContent = "";
    $("cg-clock-label").textContent = "The arena opens Sunday";
    $("cg-pick").innerHTML = `<div class="cg-card cg-empty">The first pick is made in Sunday's data run. Check back soon.</div>`;
    return;
  }
  UI.updated(new Date(G.generated));
  const fee = G.fee || 10;
  const rounds = G.rounds || [];   // newest first
  const cur = rounds[0];

  // Fresher prices than games.json: pulse.json is rewritten every 15 minutes while markets trade
  let pulse = {};
  try { pulse = (await UI.load("pulse.json")).s || {}; } catch {}

  // ---------------------------------------------------------------- this week's pick
  let liveQ = null, liveBars = null, liveAt = null;   // the live price service's latest quote and today's 5-minute prices
  function livePrice(g) {
    if (g.exit) return g.exit.price;
    if (g === cur && liveQ && liveQ.price) return liveQ.price;
    const p = pulse[g.t];
    return (p && p[0]) || (g.last && g.last.price) || g.ref;
  }
  function state(g) {
    const buyP = g.entry ? g.entry.price : g.ref;
    const shares = g.entry ? g.entry.shares : g.estShares;
    const now = livePrice(g);
    const gain = g.result ? g.result.gross : shares * (now - buyP);
    const outcome = g.result ? g.result.outcome : gain > fee ? "won" : gain > 0 ? "under" : "lost";
    return { buyP, shares, now, gain, outcome, pct: (now / buyP - 1) * 100, target: buyP + fee / shares };
  }

  function sparkline(pts) {
    if (!pts || pts.length < 2) return "";
    const w = 400, h = 70, lo = Math.min(...pts), hi = Math.max(...pts), span = hi - lo || 1;
    const xy = pts.map((p, i) => [i / (pts.length - 1) * w, h - 6 - (p - lo) / span * (h - 12)]);
    const line = xy.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
    return `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">
      <defs><linearGradient id="cgsp" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#12e3c2" stop-opacity=".35"/><stop offset="1" stop-color="#12e3c2" stop-opacity="0"/></linearGradient></defs>
      <polygon fill="url(#cgsp)" points="0,${h} ${line} ${w},${h}"/>
      <polyline fill="none" stroke="#12e3c2" stroke-width="2.5" vector-effect="non-scaling-stroke" points="${line}"/></svg>`;
  }

  function meter(g) {
    const s = state(g);
    const R = Math.max(50, Math.ceil(Math.abs(s.gain) * 1.25 / 10) * 10);   // the bar spans -R to +R dollars
    const at = Math.min(98, Math.max(2, (s.gain + R) / (2 * R) * 100));
    const live = g.entry && !g.result;
    const head = g.result ? "Final result" : live ? "If sold now" : "Waiting for Monday's bell";
    const big = g.entry || g.result
      ? `<span class="cg-big ${s.outcome}">${signed(s.gain, g.cur)}</span>`
      : `<span class="cg-big">${s.shares} shares</span>`;
    const src = (e) => e.src === "fill" ? "Bonesy's real fill" : "the opening price";
    const openNote = (e) => e.src === "fill" && e.open ? ` (the open was ${money(e.open, g.cur)})` : "";
    const note = g.result
      ? `Bought ${g.entry.shares} shares at ${money(g.entry.price, g.cur)}, ${src(g.entry)}${openNote(g.entry)}, on ${day(g.entry.day)}. Sold at ${money(g.exit.price, g.cur)} on ${day(g.exit.day)} (${g.result.pct >= 0 ? "+" : ""}${g.result.pct.toFixed(2)}%). After the $${fee} fee: <b>${signed(g.result.net, g.cur)}</b>.`
      : g.entry
        ? `Bought ${s.shares} shares at ${money(s.buyP, g.cur)}, ${src(g.entry)}${openNote(g.entry)}. Now ${money(s.now, g.cur)}, ${s.pct >= 0 ? "+" : ""}${s.pct.toFixed(2)}%. To beat the fee it has to close above <b>${money(s.target, g.cur)}</b> on ${day(g.sellDay, { weekday: "long" })}.`
        : `Friday's close was ${money(g.ref, g.cur)}, but that doesn't count: the round is scored from the price really paid on Monday (Bonesy's fill, or the opening price), so a jump at the open doesn't count toward the win. From there it has to gain about <b>${g.hurdle.toFixed(2)}%</b> by ${day(g.sellDay, { weekday: "long" })}'s close to beat the $${fee} fee.`;
    return `<div class="cg-meter">
      <div class="cg-meter-head"><div><p class="cg-label">${head}</p>${big}</div>
        ${g.entry || g.result ? `<span class="cg-out ${g.result ? s.outcome : "live"}">${g.result ? OUT[s.outcome] : "Live · " + OUT[s.outcome]}</span>` : ""}</div>
      <div class="cg-bar" style="--l:50%;--u:${(fee / (2 * R) * 100).toFixed(2)}%" role="img" aria-label="Gain of ${signed(s.gain, g.cur)}: under $0 loses, $0 to $${fee} doesn't cover the fee, over $${fee} wins">
        <i></i><i></i><i></i>${g.entry || g.result ? `<span class="cg-mark" style="left:${at.toFixed(1)}%"></span>` : ""}
      </div>
      <div class="cg-scale"><span>−$${R} · lost</span><span>$0</span><span>+$${fee} fee</span><span>won · +$${R}</span></div>
      <p class="cg-meter-note">${note}</p>
    </div>`;
  }


  // ---- live tracker: the price now against the buy and the win line, with the moves since the buy
  function trackChart(g, s, win) {
    const since = Date.parse(g.buyAt) / 1000;
    const pts = (liveBars || []).filter((b) => b[0] >= since && b[1] > 0);
    if (pts.length < 2) return `<p class="cg-meter-note">The chart since the buy fills in as the week trades.</p>`;
    const w = 800, h = 190, pad = 8;
    const ys = pts.map((b) => b[1]).concat([s.buyP, win, s.now]);
    const lo = Math.min(...ys), hi = Math.max(...ys), span = (hi - lo) || 1;
    const t0 = pts[0][0], t1 = pts[pts.length - 1][0], tspan = (t1 - t0) || 1;
    const X = (t) => pad + (t - t0) / tspan * (w - 2 * pad), Y = (v) => h - pad - (v - lo) / span * (h - 2 * pad);
    const line = pts.map((b) => `${X(b[0]).toFixed(1)},${Y(b[1]).toFixed(1)}`).join(" ");
    const last = pts[pts.length - 1];
    const color = s.gain > fee ? "#12e3c2" : s.gain > 0 ? "#ffc23d" : "#ff4d5e";
    return `<svg class="cg-trackchart" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img" aria-label="Price since the buy">
      <rect x="0" y="0" width="${w}" height="${Y(win).toFixed(1)}" fill="rgba(18,227,194,.07)"/>
      <line x1="0" x2="${w}" y1="${Y(win).toFixed(1)}" y2="${Y(win).toFixed(1)}" stroke="#12e3c2" stroke-dasharray="6 5" stroke-width="1.5" vector-effect="non-scaling-stroke"/>
      <line x1="0" x2="${w}" y1="${Y(s.buyP).toFixed(1)}" y2="${Y(s.buyP).toFixed(1)}" stroke="#ff2e88" stroke-dasharray="3 5" stroke-width="1.5" vector-effect="non-scaling-stroke"/>
      <polyline fill="none" stroke="${color}" stroke-width="2.5" vector-effect="non-scaling-stroke" points="${line}"/>
      <circle cx="${X(last[0]).toFixed(1)}" cy="${Y(last[1]).toFixed(1)}" r="5" fill="${color}"/>
    </svg>
    <div class="cg-trackleg"><span><i style="background:#12e3c2"></i>Win line ${money(win, g.cur)}</span><span><i style="background:#ff2e88"></i>Buy ${money(s.buyP, g.cur)}</span><span>5-minute prices since the buy</span></div>`;
  }
  function tracker(g) {
    const s = state(g);
    const win = s.target, d = win - s.buyP;
    const net = s.gain - fee;
    // The track runs from three "fee distances" below the buy to three above it, wider if the price is outside
    const lo = Math.min(s.buyP - 3 * d, s.now - d * .5), hi = Math.max(s.buyP + 3 * d, s.now + d * .5);
    const at = (v) => ((v - lo) / (hi - lo) * 100).toFixed(2);
    const toGo = win - s.now;
    const progress = s.now >= win ? `Past the win line by <b>${money(-toGo, g.cur)}</b> a share right now.`
      : s.now > s.buyP ? `<b>${Math.round((s.now - s.buyP) / d * 100)}%</b> of the way to the win line: <b>${money(toGo, g.cur)}</b> a share to go.`
      : `<b>${money(toGo, g.cur)}</b> a share below the win line, and ${money(s.buyP - s.now, g.cur)} under the buy.`;
    const src = g.entry.src === "fill" ? "your fill" : "the open";
    const q = liveQ && liveQ.price ? liveQ : null;
    const when = q ? `Live · ${Live.stamp(liveAt)}` : `Delayed · as of ${UI.esc(new Date(G.generated).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }))}`;
    return `<div class="cg-meter cg-tracker">
      <div class="cg-meter-head">
        <div><p class="cg-label">Live tracker <span class="cg-livedot ${q ? "on" : ""}"></span> <span class="cg-when">${when}</span></p>
          <span class="cg-big">${money(s.now, g.cur)}</span> <span class="cg-pct ${s.pct >= 0 ? "up" : "down"}">${s.pct >= 0 ? "+" : ""}${s.pct.toFixed(2)}% since the buy</span></div>
        <span class="cg-out live">Live · ${OUT[s.outcome]}</span>
      </div>
      <div class="cg-trackstats">
        <div class="cg-fact"><small>Bought</small><b>${s.shares} @ ${money(s.buyP, g.cur)}</b><em>${src}</em></div>
        <div class="cg-fact"><small>Gain before fee</small><b class="${s.gain >= 0 ? "teal" : "pink"}">${signed(s.gain, g.cur)}</b><em>${money(s.shares * s.now, g.cur)} now</em></div>
        <div class="cg-fact"><small>After the $${fee} fee</small><b class="${net > 0 ? "teal" : "pink"}">${signed(net, g.cur)}</b><em>${net > 0 ? "winning" : "not there yet"}</em></div>
        <div class="cg-fact"><small>Win line</small><b>${money(win, g.cur)}</b><em>+${(d / s.buyP * 100).toFixed(2)}% from the buy</em></div>
      </div>
      <div class="cg-track" role="img" aria-label="Price ${money(s.now, g.cur)}; buy ${money(s.buyP, g.cur)}; win line ${money(win, g.cur)}">
        <span class="cg-zone lost" style="left:0;width:${at(s.buyP)}%"></span>
        <span class="cg-zone under" style="left:${at(s.buyP)}%;width:${(at(win) - at(s.buyP)).toFixed(2)}%"></span>
        <span class="cg-zone won" style="left:${at(win)}%;right:0"></span>
        <span class="cg-tick" style="left:${at(s.buyP)}%"><small>Buy</small></span>
        <span class="cg-tick win" style="left:${at(win)}%"><small>Win line</small></span>
        <span class="cg-mark" style="left:${at(s.now)}%"></span>
      </div>
      <p class="cg-meter-note">${progress} The round ends at ${day(g.sellDay, { weekday: "long" })}'s close.</p>
      ${trackChart(g, s, win)}
    </div>`;
  }

  function drawPick() {
    if (!cur) {
      $("cg-pick").innerHTML = `<div class="cg-card cg-empty">No pick yet. The first one is made in Sunday's data run.</div>`;
      return;
    }
    const g = cur, f = g.facts || {};
    $("cg-round").textContent = `Round ${rounds.length} · week of ${day(g.week, { month: "long", day: "numeric", year: "numeric" })}`;
    const runners = (g.runnersUp || []).map((r) => `<a href="${stockUrl(r.t)}">${esc(r.s)}</a>`).join(", ");
    $("cg-pick").innerHTML = `<article class="cg-card cg-pick">
      <div>
        <p class="cg-label">Claude's pick</p>
        <div class="cg-ticker"><a href="${stockUrl(g.t)}">${esc(g.s)}</a><span class="cg-ex">${IX[g.ix] || esc(g.ix)} · ${esc(g.cur)}</span></div>
        <p class="cg-name">${esc(g.n)}</p>
        <p class="cg-sub">${esc([g.sector, g.industry].filter(Boolean).join(" · "))}</p>
        <div class="cg-facts">
          <div class="cg-fact"><small>Friday close</small><b>${money(g.ref, g.cur)}</b></div>
          <div class="cg-fact"><small>Needs to gain</small><b class="pink">+${g.hurdle.toFixed(2)}%</b></div>
          <div class="cg-fact"><small>3-month move</small><b class="teal">${f.m3 != null ? (f.m3 >= 0 ? "+" : "") + f.m3.toFixed(0) + "%" : "–"}</b></div>
          <div class="cg-fact"><small>Buy</small><b>${esc(day(g.buyDay, { weekday: "short", month: "short", day: "numeric" }))}</b></div>
          <div class="cg-fact"><small>Sell by</small><b>${esc(day(g.sellDay, { weekday: "short", month: "short", day: "numeric" }))}</b></div>
          <div class="cg-fact"><small>Past-year wins</small><b class="teal">${g.record ? `${g.record.won}/${g.record.weeks}` : "–"}</b></div>
        </div>
        <div class="cg-spark">${sparkline(g.spark)}</div>
      </div>
      <div>
        <p class="cg-label">Why this one</p>
        <ul class="cg-why">${(g.why || []).map((w) => `<li>${esc(w)}</li>`).join("")}</ul>
        ${runners ? `<p class="cg-runners">Runners-up: ${runners}. Out of ${g.pool} stocks that passed every rule.</p>` : ""}
      </div>
      ${g.entry && !g.result ? tracker(g) : meter(g)}
    </article>`;
  }

  // ---------------------------------------------------------------- countdown
  function nextSunday() {
    // Picks are made in Sunday's data run, about 12:00 UTC
    const d = new Date(); d.setUTCHours(12, 0, 0, 0);
    let add = (7 - d.getUTCDay()) % 7;
    if (add === 0 && Date.now() >= +d) add = 7;
    d.setUTCDate(d.getUTCDate() + add);
    return d;
  }
  function tick() {
    const now = Date.now();
    let target, label, sub, over = false;
    if (cur && now < Date.parse(cur.buyAt)) {
      target = Date.parse(cur.buyAt); label = "The opening bell rings in";
      sub = `Buy ${esc(cur.s)} at the open, ${when(cur.buyAt)}`;
    } else if (cur && !cur.result && now < Date.parse(cur.sellBy)) {
      target = Date.parse(cur.sellBy); label = "Time left to survive";
      sub = `Sell ${esc(cur.s)} by the close, ${when(cur.sellBy)}`;
    } else {
      target = +nextSunday(); over = true;
      label = cur && !cur.result ? "Round over · scoring the close" : cur && cur.result && cur.exit.src === "fill" && now < Date.parse(cur.sellBy) ? "Sold · round over · next pick drops in" : "Next pick drops in";
      sub = cur && cur.result ? `Last round: ${OUT[cur.result.outcome]}. A new stock is picked Sunday.` : "A new stock is picked Sunday.";
    }
    const left = Math.max(0, target - now);
    const d = Math.floor(left / 864e5), h = Math.floor(left / 36e5) % 24, m = Math.floor(left / 6e4) % 60, s = Math.floor(left / 1e3) % 60;
    const unit = (v, n) => `<div class="cg-unit"><b>${String(v).padStart(2, "0")}</b><span>${n}</span></div>`;
    const colon = `<span class="cg-colon" aria-hidden="true">:</span>`;
    $("cg-digits").innerHTML = [unit(d, "days"), unit(h, "hours"), unit(m, "min"), unit(s, "sec")].join(colon);
    $("cg-clock-label").textContent = label;
    $("cg-clock-sub").innerHTML = sub;
    $("cg-clock").className = "cg-clock" + (over ? " over" : left < 36e5 ? " urgent" : "");
  }

  // ---------------------------------------------------------------- scorecard and history
  function drawScore() {
    const t = G.tally || { won: 0, under: 0, lost: 0, played: 0 };
    const tile = (k, sub) => `<div class="cg-tile ${k}"><i class="sh ${SHAPE[k]}" aria-hidden="true"></i><b>${t[k] || 0}</b><span>${OUT[k]}</span><small>${sub}</small></div>`;
    const tot = Object.entries(G.money || {}).map(([c, v]) => `<span>${c === "CAD" ? "TSX rounds" : "S&P 500 rounds"} (${v.rounds}): <b class="${v.net >= 0 ? "up" : "down"}">${signed(v.net, c)}</b> after fees</span>`);
    const st = G.streak && G.streak.n > 1 ? `<span>Streak: <b>${G.streak.n} ${G.streak.won ? "wins" : "rounds without a win"}</b> in a row</span>` : "";
    $("cg-score").innerHTML = `<div class="cg-tally">
        ${tile("won", `Gained more than $${fee}`)}${tile("under", `Up, but the $${fee} fee ate it`)}${tile("lost", "Shares worth less than they cost")}
      </div>
      <div class="cg-totals"><span>Rounds played: <b>${t.played}</b></span>${t.played ? `<span>Win rate: <b>${Math.round((t.won || 0) / t.played * 100)}%</b></span>` : ""}${tot.join("")}${st}
        ${t.played ? "" : `<span>The first result comes in after ${cur ? day(cur.sellDay, { weekday: "long", month: "short", day: "numeric" }) : "Friday"}'s close.</span>`}</div>`;
  }
  function drawHistory() {
    if (!rounds.length) { $("cg-history").innerHTML = `<div class="cg-card cg-empty">No rounds yet.</div>`; return; }
    const rows = rounds.map((g, i) => {
      const s = state(g);
      const res = g.result ? `<span class="cg-out ${g.result.outcome}">${OUT[g.result.outcome]}</span>`
        : g.entry ? `<span class="cg-out live">Live</span>` : `<span class="cg-out live">Picked</span>`;
      return `<tr>
        <td>${rounds.length - i}</td>
        <td>${esc(day(g.week, { month: "short", day: "numeric", year: "numeric" }))}</td>
        <td><a href="${stockUrl(g.t)}">${esc(g.s)}</a> <span class="hide-sm" style="color:var(--cg-dim)">${esc(g.n)}</span></td>
        <td class="n hide-sm">${g.entry ? money(g.entry.price, g.cur) + (g.entry.src === "fill" ? "†" : "") : "–"}</td>
        <td class="n hide-sm">${g.exit ? money(g.exit.price, g.cur) : g.entry ? money(s.now, g.cur) + "*" : "–"}</td>
        <td class="n hide-sm">${g.entry ? g.entry.shares : "–"}</td>
        <td class="n ${g.entry ? (s.gain > 0 ? "up" : "down") : ""}">${g.entry ? signed(s.gain, g.cur) : "–"}</td>
        <td>${res}</td></tr>`;
    }).join("");
    const fills = rounds.some((g) => g.entry && g.entry.src === "fill") ? " † Bonesy's real fill." : "";
    $("cg-history").innerHTML = `<div style="overflow-x:auto"><table class="cg-table">
      <thead><tr><th>#</th><th>Week of</th><th>Stock</th><th class="n hide-sm">Buy</th><th class="n hide-sm">Sell</th><th class="n hide-sm">Shares</th><th class="n">Gain</th><th>Result</th></tr></thead>
      <tbody>${rows}</tbody></table></div>
      ${rounds.some((g) => g.entry && !g.exit) ? `<p class="cg-meter-note">* Latest price while the round is still on. Gains are before the $${fee} fee.${fills}</p>` : `<p class="cg-meter-note">Gains are before the $${fee} fee.${fills}</p>`}`;
  }

  drawPick(); drawScore(); drawHistory(); tick();
  setInterval(tick, 1000);
  // While a round is live: the live price service every 30 seconds (with today's 5-minute prices every
  // 2 minutes), or the site's own prices every 5 minutes when the service isn't set up
  if (cur && cur.entry && !cur.result) {
    if (window.Live && Live.on) {
      let n = 0;
      Live.every(30 * 1000, async () => {
        const q = (await Live.quotes([cur.t]))[cur.t];
        if (q) { liveQ = q; liveAt = new Date(); }
        if (n++ % 4 === 0) { try { liveBars = (await Live.chart(cur.t, "5d")).i || liveBars; } catch {} }
        drawPick(); drawHistory();
      });
    } else {
      setInterval(async () => {
        try { pulse = (await fetch("pulse.json", { cache: "no-cache" }).then((r) => r.json())).s || pulse; drawPick(); drawHistory(); } catch {}
      }, 5 * 60 * 1000);
    }
  }
})();
