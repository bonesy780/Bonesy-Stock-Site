// Light or dark on wider screens: follows the device until the reader picks one with the header button.
// Phone-size screens are always dark. A small script in each page's <head> applies the saved choice before
// the page paints; this file adds the button and keeps the choice in step when the window is resized.
// It also adds a "back to top" button that appears after scrolling down a long page, and the parts that make the
// site an installable app: the service worker (sw.js) and a small "Add to home screen" offer.
(function () {
  const ME = document.currentScript && document.currentScript.src;
  const root = document.documentElement;
  const narrow = matchMedia("(max-width: 640px)");
  const osDark = matchMedia("(prefers-color-scheme: dark)");
  const saved = () => { try { return localStorage.getItem("theme"); } catch { return null; } };
  const save = (v) => { try { v ? localStorage.setItem("theme", v) : localStorage.removeItem("theme"); } catch {} };
  const dark = () => narrow.matches || (root.dataset.theme ? root.dataset.theme === "dark" : osDark.matches);

  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "theme-btn";
  const MOON = '<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>';
  const SUN = '<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><circle cx="12" cy="12" r="4.2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
  function sync() {
    const d = dark();
    btn.innerHTML = d ? SUN : MOON;
    btn.title = d ? "Switch to the light theme" : "Switch to the dark theme";
    btn.setAttribute("aria-label", btn.title);
  }
  function apply() {
    const t = saved();
    if (t && !narrow.matches) root.dataset.theme = t; else delete root.dataset.theme;
    sync();
  }
  btn.addEventListener("click", () => {
    const next = dark() ? "light" : "dark";
    // Picking what the device already uses means "follow the device" again
    save(next === (osDark.matches ? "dark" : "light") ? null : next);
    if (next === (osDark.matches ? "dark" : "light")) delete root.dataset.theme; else root.dataset.theme = next;
    sync();
  });
  narrow.addEventListener("change", apply);
  osDark.addEventListener("change", sync);
  window.addEventListener("storage", (e) => { if (e.key === "theme") apply(); });

  function place() {
    const home = document.querySelector(".hm-head");
    const bar = document.querySelector(".top-inner");
    if (home) home.appendChild(btn);
    else if (bar) bar.appendChild(btn);
    else return;
    apply();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", place); else place();
  // ---- back to top, once the reader is well down a long page
  const top = document.createElement("button");
  top.type = "button";
  top.className = "to-top";
  top.hidden = true;
  top.setAttribute("aria-label", "Back to top");
  top.title = "Back to top";
  top.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  top.addEventListener("click", () => {
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollTo({ top: 0, behavior: still ? "auto" : "smooth" });
    const skip = document.querySelector(".skip");
    if (skip) skip.focus({ preventScroll: true });
  });
  let ticking = false;
  window.addEventListener("scroll", () => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => { top.hidden = window.scrollY < window.innerHeight * 1.5; ticking = false; });
  }, { passive: true });
  const addTop = () => document.body.appendChild(top);
  if (document.body) addTop(); else document.addEventListener("DOMContentLoaded", addTop);

  // ---- installable app. sw.js sits beside this file, at the top of the site, so it covers every page.
  if ("serviceWorker" in navigator && ME && location.protocol !== "file:") {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register(new URL("sw.js", ME).href).catch(() => {});
    });
  }
  const ls = {
    get(k) { try { return JSON.parse(localStorage.getItem("app." + k)); } catch { return null; } },
    set(k, v) { try { localStorage.setItem("app." + k, JSON.stringify(v)); } catch {} },
  };
  const installed = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const iconUrl = ME ? new URL("icon-192.png", ME).href : "icon-192.png";
  let ask = null; // Android and desktop Chrome/Edge hand over their install prompt here
  const forced = /[?&]install\b/.test(location.search);
  // Offer it from the second page a visitor opens, not on a first look, and leave it alone for 3 weeks after "Not now"
  const views = (ls.get("views") || 0) + 1;
  ls.set("views", views);
  const snoozed = () => !forced && (ls.get("installed") || Date.now() < (ls.get("snooze") || 0));

  const DL = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M12 4v11M7 10.5l5 5 5-5M5 19.5h14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const SHARE = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M12 3v12M8 7l4-4 4 4M6 11H5v10h14V11h-1" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const PLUS = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="4" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 8.5v7M8.5 12h7" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';

  let card = null, head = null;
  function close(snooze) {
    if (card) { card.remove(); card = null; }
    if (snooze) ls.set("snooze", Date.now() + 21 * 864e5);
  }
  // The iPhone and iPad have no install prompt a page can show, so explain the two taps instead
  function iosSteps() {
    close(false);
    const sheet = document.createElement("div");
    sheet.className = "app-sheet";
    sheet.setAttribute("role", "dialog");
    sheet.setAttribute("aria-modal", "true");
    sheet.setAttribute("aria-label", "Add TopTicker to your home screen");
    sheet.innerHTML = `<div class="app-sheet-box">
      <div class="app-row"><img src="${iconUrl}" alt="" width="44" height="44"><div><b>Add TopTicker to your home screen</b><span>It opens full screen, like an app.</span></div></div>
      <ol>
        <li><i>${SHARE}</i><span>Tap the <b>Share</b> button${/CriOS|EdgiOS|FxiOS/.test(ua) ? " in the address bar" : " in Safari's toolbar"}.</span></li>
        <li><i>${PLUS}</i><span>Scroll down and tap <b>Add to Home Screen</b>.</span></li>
        <li><i><b>Add</b></i><span>Tap <b>Add</b> in the top corner. TopTicker is now on your home screen.</span></li>
      </ol>
      <button type="button" class="app-btn app-wide">Got it</button>
    </div>`;
    const done = () => { sheet.remove(); document.removeEventListener("keydown", esc); ls.set("snooze", Date.now() + 21 * 864e5); };
    const esc = (e) => { if (e.key === "Escape") done(); };
    sheet.addEventListener("click", (e) => { if (e.target === sheet) done(); });
    sheet.querySelector("button").addEventListener("click", done);
    document.addEventListener("keydown", esc);
    document.body.appendChild(sheet);
    sheet.querySelector("button").focus();
  }
  async function install() {
    if (ask) {
      const p = ask; ask = null;
      close(false);
      p.prompt();
      const { outcome } = await p.userChoice.catch(() => ({}));
      if (outcome === "accepted") ls.set("installed", true); else ls.set("snooze", Date.now() + 21 * 864e5);
      if (head) head.hidden = true;
    } else if (ios) iosSteps();
  }
  window.TopTickerApp = { install, available: () => !installed() && (!!ask || ios) };

  // Phones: a small card above the bottom edge. Wider screens: a quiet "Install app" button in the header.
  function offer() {
    if (installed() || card || snoozed() || !(ask || ios)) return;
    if (!forced && (views < 2 || !narrow.matches)) return;
    card = document.createElement("div");
    card.className = "app-card";
    card.setAttribute("role", "region");
    card.setAttribute("aria-label", "Install the TopTicker app");
    card.innerHTML = `<img src="${iconUrl}" alt="" width="40" height="40">
      <div class="app-txt"><b>Get the TopTicker app</b><span>Put it on your home screen: one tap to the latest prices.</span></div>
      <button type="button" class="app-btn">${ios ? "How" : "Install"}</button>
      <button type="button" class="app-x" aria-label="Not now" title="Not now"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg></button>`;
    card.querySelector(".app-btn").addEventListener("click", install);
    card.querySelector(".app-x").addEventListener("click", () => close(true));
    document.body.appendChild(card);
  }
  function headBtn() {
    if (head || installed() || !ask) return;
    const bar = document.querySelector(".hm-head") || document.querySelector(".top-inner");
    if (!bar) return;
    head = document.createElement("button");
    head.type = "button";
    head.className = "app-head";
    head.title = "Install TopTicker as an app";
    head.innerHTML = DL + "<span>Install app</span>";
    head.addEventListener("click", install);
    bar.insertBefore(head, btn.parentNode === bar ? btn : null);
  }
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    ask = e;
    headBtn();
    setTimeout(offer, forced ? 300 : 4000);
  });
  window.addEventListener("appinstalled", () => {
    ls.set("installed", true);
    ask = null;
    close(false);
    if (head) head.hidden = true;
  });
  if (ios) window.addEventListener("load", () => setTimeout(offer, forced ? 300 : 4000));
})();
