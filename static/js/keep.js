/* Brings the user back to where they were: the place on the page, work that isn't saved yet, and the last page.
   Fields take part with data-keep, or data-keep on their form. Kept on this device only and gone after logging out.
   Never add period, reminder or password fields: health data and secrets don't belong here. */
const Keep = (() => {
  "use strict";
  const HOUR = 3600000, PLACE = 2 * HOUR, DRAFT = 24 * HOUR, REOPEN = HOUR / 6;   // 10 minutes
  const PREFIX = "pivo_keep_";
  const user = document.body.dataset.user;
  const key = PREFIX + user;

  // Someone else logged in, or nobody
  Object.keys(localStorage).filter(k => k.startsWith(PREFIX) && (!user || k !== key)).forEach(k => localStorage.removeItem(k));
  if (!user) return { get: () => null, set() {}, draft: () => null, watch() {}, finish() {} };

  const here = location.pathname + location.search;
  let all = {};
  try { all = JSON.parse(localStorage.getItem(key)) || {}; } catch {}
  const fresh = (group, age) => Object.fromEntries(Object.entries(all[group] || {}).filter(([, v]) => Date.now() - v.at < age));
  const places = fresh("places", PLACE), drafts = fresh("drafts", DRAFT);
  const place = places[here] || {}, draft = drafts[here]?.data || {};

  // ── The last page, when the home-screen app starts again soon; later it starts at Home ──
  const standalone = navigator.standalone || matchMedia("(display-mode: standalone)").matches;
  const starting = !sessionStorage.getItem("pivo_open");
  sessionStorage.setItem("pivo_open", "1");
  if (standalone && starting && here === "/" && !location.hash
      && all.last && all.last.url !== "/" && Date.now() - all.last.at < REOPEN) {
    location.replace(all.last.url);
    return { get: () => null, set() {}, draft: () => null, watch() {}, finish() {} };
  }

  // ── Saving ───────────────────────────────────────────────────
  const scroller = () => matchMedia("(max-width: 767px), (pointer: coarse)").matches
    ? document.getElementById("appScroll") : document.documentElement;
  const watched = {};   // name -> what is unsaved now, or null
  let finished = false, restoring = false, timer = null;

  function save() {
    clearTimeout(timer);
    timer = null;
    if (!restoring) place.top = Math.round(scroller().scrollTop);
    places[here] = { ...place, at: Date.now() };
    const data = {};
    if (!finished) {
      // What a slow page hasn't put back yet stays kept
      for (const name of Object.keys(draft)) if (!watched[name]) data[name] = draft[name];
      for (const [name, read] of Object.entries(watched)) {
        const value = read();
        if (value) data[name] = value;
      }
    }
    if (Object.keys(data).length) drafts[here] = { at: Date.now(), data }; else delete drafts[here];
    const last = here.startsWith("/profile/delete/") ? all.last : { url: here, at: Date.now() };
    try { localStorage.setItem(key, JSON.stringify({ places, drafts, last })); } catch { /* full: nothing is kept */ }
  }
  const soon = () => { timer ??= setTimeout(save, 300); };
  document.addEventListener("scroll", soon, { capture: true, passive: true });
  ["input", "change", "click"].forEach(type => document.addEventListener(type, soon));
  window.addEventListener("pagehide", save);
  document.addEventListener("visibilitychange", () => { if (document.hidden) save(); });

  // ── Form fields ──────────────────────────────────────────────
  function fields() {
    const found = {};
    document.querySelectorAll("[data-keep]").forEach(box => {
      const list = box.matches("form, div") ? box.querySelectorAll("input, textarea, select") : [box];
      list.forEach(el => {
        if (["hidden", "password", "file"].includes(el.type)) return;
        (found[`${box.id || "form"}:${el.name || el.id}`] ||= []).push(el);
      });
    });
    return found;
  }
  const read = els => els[0].type === "radio" ? els.find(el => el.checked)?.value ?? "" : els[0].value;

  function startFields() {
    const kept = draft.fields || {}, found = fields();
    const before = Object.fromEntries(Object.entries(found).map(([name, els]) => [name, read(els)]));
    for (const [name, [was, value]] of Object.entries(kept)) {
      const els = found[name];
      if (!els || before[name] !== was) continue;   // it was changed elsewhere meanwhile
      const closed = els[0].closest("[hidden]");
      if (closed) {
        const opener = document.querySelector(`[aria-controls="${closed.id}"]`);
        if (opener) opener.click(); else closed.hidden = false;
      }
      if (els[0].type === "radio") els.forEach(el => { el.checked = el.value === value; });
      else els[0].value = value;
      els[0].dispatchEvent(new Event("input", { bubbles: true }));
    }
    if (Object.keys(kept).length) document.activeElement?.blur();
    watched.fields = () => {
      const now = {};
      for (const [name, els] of Object.entries(found)) {
        const value = read(els);
        if (value !== before[name] && !els[0].closest("[hidden]")) now[name] = [before[name], value];
      }
      return Object.keys(now).length ? now : null;
    };
    // A form the browser sends itself is done; the others empty their fields when it worked
    document.addEventListener("submit", e => { if (!e.defaultPrevented && e.target.matches("[data-keep]")) finish(); });
  }

  // ── The place on the page ────────────────────────────────────
  function startPlace() {
    history.scrollRestoration = "manual";   // the browser doesn't know about #appScroll
    const top = place.top;
    if (!top || location.hash || here.startsWith("/community/groups/")) return;   // chats open at the newest message
    restoring = true;
    // Lists load later, so try again as the page grows, until the user takes over
    const go = () => {
      scroller().scrollTop = top;
      if (Math.abs(scroller().scrollTop - top) < 2 && document.readyState === "complete") setTimeout(stop, 800);
    };
    const grown = new ResizeObserver(go);
    const stop = () => { restoring = false; grown.disconnect(); };
    grown.observe(document.querySelector("main"));
    go();
    ["touchstart", "wheel", "keydown", "mousedown"].forEach(type => window.addEventListener(type, stop, { once: true, passive: true }));
    setTimeout(stop, 6000);
  }

  function finish() {
    finished = true;
    save();
  }

  // After the page's own scripts
  window.addEventListener("load", startFields);
  document.addEventListener("DOMContentLoaded", startPlace);

  return {
    /** Small things about this page, such as the chosen filters */
    get: name => place[name] ?? null,
    set(name, value) { place[name] = value; soon(); },
    /** Unsaved work that isn't in form fields: what was kept, and a function that reads it */
    draft: name => draft[name] ?? null,
    watch(name, read) { watched[name] = read; },
    /** Everything on this page is saved now */
    finish,
  };
})();
