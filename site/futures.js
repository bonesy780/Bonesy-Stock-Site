// Stock index futures (futures.json, build_macro.py): S&P 500, Nasdaq-100, Dow, Russell 2000 and Nikkei 225
// futures, a plain-words read on what they suggest for the open, and a short note on why futures matter.
// On the Today and Markets pages. Starts from the saved file and switches to live prices when the price service is on.
(function () {
  const el = document.getElementById("futures");
  if (!el) return;
  const { esc, pct, spark } = UI;

  // New York time now: weekday (0 = Sunday) and minutes after midnight
  function nyNow() {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", hour: "numeric", minute: "numeric", hourCycle: "h23" })
      .formatToParts(new Date()).map((x) => [x.type, x.value]));
    return { day: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday), min: (+p.hour % 24) * 60 + +p.minute };
  }

  // Where we are in the trading week, which changes what the futures are telling you
  function phase() {
    const { day, min } = nyNow();
    if (day === 6 || (day === 0 && min < 18 * 60) || (day === 5 && min >= 17 * 60)) return "weekend";
    if (day >= 1 && day <= 5 && min >= 9 * 60 + 30 && min < 16 * 60) return "open";
    if (day >= 1 && day <= 5 && min < 9 * 60 + 30) return "premarket";
    return "overnight"; // evening after the close, or Sunday evening
  }

  const level = (p) => p == null ? "–" : p.toLocaleString(undefined, { minimumFractionDigits: p >= 1000 ? 0 : 2, maximumFractionDigits: p >= 1000 ? 0 : 2 });

  function card(f) {
    return `<a class="macro-card fut-card" href="${UI.stockUrl(f.t)}" title="${esc(f.why || f.n)}">
      <span class="mc-name">${esc(f.s)}</span>
      <span class="mc-level num">${level(f.p)}</span>
      <span class="mc-moves">${pct(f.d1, 2)}<span class="muted"> · 1W </span>${pct(f.w1, 1)}</span>
      ${spark(f.spark, 84, 22)}
    </a>`;
  }

  const size = (v) => {
    const a = Math.abs(v);
    return a >= 1 ? "sharply" : a >= 0.3 ? "" : "slightly";
  };

  // A few plain sentences: where US futures point, what's leading, the week's trend and Asia
  function read(items) {
    const by = Object.fromEntries(items.map((f) => [f.t, f]));
    const us = ["ES=F", "NQ=F", "YM=F"].map((t) => by[t]).filter((f) => f && f.d1 != null);
    if (!us.length) return "";
    const avg = us.reduce((a, f) => a + f.d1, 0) / us.length;
    const ph = phase();
    const out = [];
    const dir = avg >= 0.3 ? "higher" : avg <= -0.3 ? "lower" : "about flat";
    const lead = avg >= 1 ? "a strong start" : avg <= -1 ? "a rough start" : null;
    const move = dir === "about flat" ? "about flat" : `${avg > 0 ? "up" : "down"} ${Math.abs(avg).toFixed(1)}%`;
    let s;
    if (ph === "premarket" || ph === "overnight") {
      s = dir === "about flat"
        ? `US futures are about flat, so stocks look set for a quiet open${ph === "overnight" ? " tomorrow" : ""}.`
        : `US futures are ${move} on average, pointing to a ${size(avg) ? size(avg) + " " : ""}${dir} open${ph === "overnight" ? " tomorrow" : ""}${lead ? `, ${lead}` : ""}.`;
    } else if (ph === "weekend") {
      s = `US futures ended the week's last session ${move}${dir === "about flat" ? "" : " on average"}.`;
    } else {
      s = `US futures are ${move}${dir === "about flat" ? "" : " on average"} since the last settle.`;
    }
    out.push(s);

    const nq = by["NQ=F"], ym = by["YM=F"], es = by["ES=F"], rty = by["RTY=F"], niy = by["NIY=F"];
    if (nq && ym && nq.d1 != null && ym.d1 != null) {
      const gap = nq.d1 - ym.d1;
      if (gap >= 0.5) out.push("Nasdaq futures are ahead of the Dow, so big tech is leading.");
      else if (gap <= -0.5) out.push("The Dow is ahead of the Nasdaq, a sign of money moving out of tech into older industries.");
    }
    if (rty && es && rty.d1 != null && es.d1 != null) {
      const gap = rty.d1 - es.d1;
      if (gap >= 0.6) out.push("Small companies are outrunning the big ones, often a sign of hope for lower rates or a stronger economy.");
      else if (gap <= -0.6) out.push("Small companies are lagging the big ones, often a sign of worry about rates or the economy.");
    }
    if (es && es.w1 != null) {
      const w = es.w1;
      out.push(Math.abs(w) < 0.5 ? "Over the past week S&P 500 futures have gone nowhere much."
        : `Over the past week S&P 500 futures are ${w > 0 ? "up" : "down"} ${Math.abs(w).toFixed(1)}%${es.m1 != null && Math.sign(es.m1) === Math.sign(w) && Math.abs(es.m1) >= 1 ? `, in line with a ${es.m1 > 0 ? "rising" : "falling"} month (${es.m1 > 0 ? "+" : ""}${es.m1.toFixed(1)}%)` : es.m1 != null && Math.abs(es.m1) >= 1 ? `, against a ${es.m1 > 0 ? "rising" : "falling"} month (${es.m1 > 0 ? "+" : ""}${es.m1.toFixed(1)}%)` : ""}.`);
    }
    if (niy && niy.d1 != null && Math.abs(niy.d1) >= 0.3) out.push(`Nikkei futures are ${niy.d1 > 0 ? "up" : "down"} ${Math.abs(niy.d1).toFixed(1)}%, a hint for Tokyo's next open.`);
    return out.join(" ");
  }

  const explainer = `<details class="panel explain fut-why">
    <summary>Why futures matter, and how to use them</summary>
    <div class="explain-grid">
      <div class="explain-card"><h3>What they are</h3><p>A futures contract is a bet on where an index will be on a set date. Traders buy and sell S&amp;P 500, Nasdaq and Dow futures almost around the clock, Sunday evening to Friday afternoon (New York time), long after the stock market has closed.</p></div>
      <div class="explain-card"><h3>The first reaction to news</h3><p>Earnings after the bell, a selloff in Asia, a war headline or an inflation number at 8:30 a.m. all hit futures first. Their move before 9:30 a.m. is the best guide to whether stocks will open up or down.</p></div>
      <div class="explain-card"><h3>Spotting a change in mood</h3><p>One big overnight drop can flag fear before it shows up in stocks. Watch the pattern across days: futures that keep fading overnight, or keep rallying, show which way big investors are leaning. Nasdaq ahead of the Dow means tech is in favour; small caps (Russell 2000) leading often means hope for lower rates.</p></div>
      <div class="explain-card"><h3>Don't lean on them too hard</h3><p>A strong pre-market often fades after the open, and a weak one often recovers. Treat futures as a weather forecast for the morning, not a promise. They're also used by big funds to hedge, so small moves can mean little.</p></div>
    </div>
  </details>`;

  async function render() {
    let d;
    try { d = await UI.load("futures.json"); } catch (e) { el.hidden = true; return; }
    const items = (d.items || []).filter((f) => f.p != null);
    if (!items.length) { el.hidden = true; return; }
    const note = () => {
      const ph = phase();
      return ph === "weekend" ? "Futures are closed for the weekend and reopen Sunday 6 p.m. New York time. Showing Friday's close."
        : ph === "open" ? "The US market is open, so futures now move with stocks. They say the most before 9:30 a.m. New York time."
        : "Futures are trading while the stock market is shut, so they show how investors are reacting overnight.";
    };
    const draw = () => {
      const r = read(items);
      el.innerHTML = `<div class="macro-head"><h2>Futures: where the open is heading</h2>
        <p class="hint">${note()} Change is since the last settle. Tap one for its chart.</p></div>
        <div class="macro-row">${items.map(card).join("")}</div>
        ${r ? `<p class="fut-read"><b>What it suggests:</b> ${esc(r)} <span class="muted">A hint, not a forecast.</span></p>` : ""}
        ${explainer}`;
    };
    draw();
    el.hidden = false;
    if (window.Live && Live.on && phase() !== "weekend") {
      Live.every(60000, async () => {
        const open = el.querySelector("details[open]");
        const q = await Live.quotes(items.map((f) => f.t));
        let changed = false;
        for (const f of items) {
          const y = q[f.t];
          if (y && y.price != null) {
            f.p = y.price;
            if (y.prevClose) { f.pc = y.prevClose; f.d1 = (y.price / y.prevClose - 1) * 100; }
            changed = true;
          }
        }
        if (changed) {
          draw();
          if (open) el.querySelector("details").open = true;
        }
      });
    }
  }

  window.Futures = { read, phase };
  render();
})();
