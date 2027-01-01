/* "Connect your steps", on the home and Steps pages.
   iPhone: a ready-made Shortcut sends the all-day total from Apple Health.
   Android: the motion sensor counts while Pivo is open. */
(() => {
  "use strict";

  const KEY = "pivo_steps_connected";   // per device, like the sensor permission
  const STEP_KEY = "pivo_step_key";     // iPhone: only lets this phone send steps
  const ADDED = "pivo_walk_added";  // iPhone: the first of the two taps is done
  const TRIED = "pivo_walk_tried";   // iPhone: Connect was tapped, but no steps came yet
  const UNSENT = "pivo_steps_unsent";
  const boxes = document.querySelectorAll("[data-step-counter]");
  const offBtn = document.getElementById("stepsOff");
  const isPhone = window.matchMedia("(pointer: coarse)").matches && "DeviceMotionEvent" in window;
  let counting = false, unsaved = 0, saving = false, gotMotion = false, saveTimer = null, wakeLock = null;

  /** Shows the newest steps Pivo has. Resolves to them, or null without a connection. */
  async function refresh() {
    const el = document.getElementById("steps-count");
    if (!el || saving) return null;
    try {
      const res = await fetch("/api/steps/today/", { cache: "no-store" });
      if (!res.ok || saving) return null;
      const now = await res.json();
      const kcal = document.getElementById("steps-kcal");
      if (kcal) kcal.dataset.active = now.active;
      showSteps(now.steps + unsaved);
      boxes.forEach(box => {
        if (box.dataset.synced && now.synced) box.querySelector("[data-status]").textContent = `✓ ${box.dataset.synced = now.synced}`;
      });
      return now;
    } catch {
      return null;   // the next time will do
    }
  }
  document.addEventListener("pivo:refresh", refresh);

  // ── iPhone ───────────────────────────────────────────────────
  function startIPhone() {
    const RUN = "shortcuts://run-shortcut?name=PivoWalk";
    const installed = navigator.standalone || matchMedia("(display-mode: standalone)").matches;

    // The home-screen app shows a downloaded file as a dead-end white page, so Pivo's own page opens in Safari
    function openShortcut(url) {
      const target = new URL(url, location.href);
      location.href = installed && target.origin === location.origin ? `x-safari-${target.href}` : target.href;
    }

    const run = key => { location.href = `${RUN}&input=text&text=${encodeURIComponent(key)}`; };

    let away = false;   // the Shortcuts app was opened from here

    // The new total arrives while the user is in Shortcuts, so show it when they return
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && away) location.reload();
    });

    // On the Steps page: how to let the iPhone send them by itself
    function showAutomatic(key) {
      const section = document.getElementById("auto");
      if (!section) return;
      section.hidden = false;
      if (location.hash === "#auto") section.scrollIntoView();
      document.getElementById("autoSend").onclick = () => { away = true; run(key); };
      const copy = document.getElementById("autoCopy");
      copy.onclick = async () => {
        try { await navigator.clipboard.writeText(key); copy.textContent = "Copied ✓"; } catch { copy.textContent = "Couldn't copy. Try again"; }
        setTimeout(() => { copy.textContent = "Copy my code"; }, 2500);
      };
    }

    boxes.forEach(box => {
      const main = box.querySelector("[data-connect]");
      const status = box.querySelector("[data-status]");
      box.hidden = false;

      const key = localStorage.getItem(STEP_KEY);
      if (box.dataset.synced && key) {
        main.textContent = "Update steps";
        status.textContent = `✓ ${box.dataset.synced}`;
        localStorage.removeItem(TRIED);
        // Stays in Pivo. Only the iPhone itself can send newer steps: a web app can't read Apple Health
        main.onclick = async () => {
          main.disabled = true;
          main.textContent = "Updating…";
          const now = await refresh();
          main.textContent = now ? "Updated ✓" : "No connection";
          const stale = box.querySelector("[data-stale]");
          stale.hidden = !(now?.minutes_ago > 15);
          if (now) stale.querySelector("[data-sent]").textContent = now.synced;
          setTimeout(() => { main.textContent = "Update steps"; main.disabled = false; }, 1500);
        };
        showAutomatic(key);
        return;
      }
      // Second tap: hands the key to the shortcut, which remembers it
      async function connect() {
        main.disabled = true;
        try {
          const { key } = await jsonPost("/api/steps/key/");
          localStorage.setItem(STEP_KEY, key);
          localStorage.setItem(TRIED, "1");
          away = true;
          run(key);
        } catch {
          status.textContent = "Couldn't connect. Please try again.";
        }
        main.disabled = false;
      }

      function showConnect() {
        main.textContent = "Connect";
        main.onclick = connect;
        if (!localStorage.getItem(TRIED)) return;
        // Help only when it didn't work. With two of the same name, the iPhone finds neither
        status.textContent = "Not working? Keep only one PivoWalk in Shortcuts";
        box.querySelector("[data-help]").hidden = false;
      }

      box.querySelector("[data-again]").onclick = e => {
        e.preventDefault();
        openShortcut(box.dataset.shortcut);
      };
      if (localStorage.getItem(ADDED)) { showConnect(); return; }
      // First tap: opens the shortcut, so the user can add it
      main.onclick = () => {
        localStorage.setItem(ADDED, "1");
        showConnect();
        openShortcut(box.dataset.shortcut);
      };
    });

    if (offBtn && boxes[0]?.dataset.synced) {
      offBtn.hidden = false;
      offBtn.onclick = async () => {
        if (!confirm("Stop receiving steps from your iPhone?")) return;
        await jsonPost("/api/steps/key/delete/").catch(() => {});
        localStorage.removeItem(STEP_KEY);
        localStorage.removeItem(TRIED);
        location.reload();
      };
    }
  }

  if (/iPhone/.test(navigator.userAgent)) { startIPhone(); return; }

  // ── Other phones ─────────────────────────────────────────────
  function show(button, status) {
    boxes.forEach(box => {
      box.hidden = !button && !status;
      box.querySelector("[data-connect]").hidden = !button;
      box.querySelector("[data-connect]").textContent = button;
      box.querySelector("[data-status]").textContent = status;
    });
    if (offBtn) offBtn.hidden = !counting;
  }

  // Steps not sent yet survive a page change, and go out from the next page
  const keep = () => localStorage.setItem(UNSENT, JSON.stringify({ day: localISODate(), steps: unsaved }));

  const pedometer = new Pedometer(n => {
    unsaved += n;
    keep();
    const el = document.getElementById("steps-count");
    if (el) showSteps(Number(el.dataset.steps) + n);
  });

  function onMotion(e) {
    const a = e.accelerationIncludingGravity;
    if (!a || a.x === null) return;
    gotMotion = true;
    pedometer.add(a.x, a.y, a.z, e.timeStamp);
  }

  async function save() {
    if (!unsaved || saving) return;
    saving = true;
    const sent = unsaved;
    try {
      const res = await fetch("/steps/add/", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-CSRFToken": getCSRFToken() || "" },
        body: JSON.stringify({ add: sent }),
      });
      if (!res.ok) throw new Error();
      unsaved -= sent;
      keep();
    } catch { /* kept, and sent with the next save */ }
    saving = false;
  }

  // On the Steps page the screen stays on, so a walk isn't cut short
  async function keepAwake() {
    if (!offBtn) return;
    try { wakeLock = await navigator.wakeLock?.request("screen"); } catch {}
  }

  function start() {
    counting = true;
    gotMotion = false;
    pedometer.reset();
    window.addEventListener("devicemotion", onMotion);
    saveTimer = setInterval(save, 5000);
    keepAwake();
    show("", offBtn ? "✓ Counting. Keep this page open while you walk." : "✓ Counting while Pivo is open");
    setTimeout(() => {
      if (counting && !gotMotion) {
        stop();
        show("Try again", "Your phone isn't sharing its motion sensor. You can type your steps on the Steps page.");
      }
    }, 3000);
  }

  function stop() {
    counting = false;
    window.removeEventListener("devicemotion", onMotion);
    clearInterval(saveTimer);
    wakeLock?.release().catch(() => {});
    wakeLock = null;
    save();
  }

  if (!isPhone) {
    if (offBtn) show("", "Open Pivo on your phone to count steps as you walk.");
    return;
  }

  boxes.forEach(box => {
    box.querySelector("[data-connect]").onclick = () => {
      localStorage.setItem(KEY, "1");
      start();
    };
  });
  if (offBtn) offBtn.onclick = () => {
    localStorage.removeItem(KEY);
    stop();
    show("Connect your steps", "");
  };

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && counting) { pedometer.reset(); keepAwake(); }
  });

  try {
    const kept = JSON.parse(localStorage.getItem(UNSENT));
    if (kept?.steps && kept.day === localISODate()) {
      unsaved = kept.steps;
      const el = document.getElementById("steps-count");
      if (el) showSteps(Number(el.dataset.steps) + unsaved);
      save();
    }
  } catch {}

  if (localStorage.getItem(KEY)) start();
  else show("Connect your steps", "");
})();
