/* Lists and edits reminders, and turns on notifications for this phone. */
(() => {
  "use strict";

  const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const DEFAULTS = { water: ["10:00", "13:00", "16:00", "19:00"], workout: ["08:00"] };
  const boxes = document.querySelectorAll("[data-reminders]");
  let data = null;

  function el(tag, props = {}, ...children) {
    const { aria = {}, ...rest } = props;
    const node = Object.assign(document.createElement(tag), rest);
    Object.entries(aria).forEach(([k, v]) => node.setAttribute(`aria-${k}`, v));
    node.append(...children);
    return node;
  }

  async function save(body) {
    try {
      await jsonPost("/api/reminders/save/", body);
      return true;
    } catch (err) {
      let text = "Couldn't save. Please try again.";
      try { text = JSON.parse(err.message).error || text; } catch {}
      alert(text);
      return false;
    }
  }

  async function refresh() {
    try { data = await PivoAlarm.load(); } catch { return; }
    render();
  }

  function toggle(r) {
    const input = el("input", { type: "checkbox", className: "rem-switch", checked: r.enabled,
      aria: { label: `${r.name || r.kind} at ${r.time}` } });
    input.onchange = async () => { await save({ id: r.id, enabled: input.checked }); refresh(); };
    return input;
  }

  function remove(r) {
    const btn = el("button", { type: "button", className: "rem-remove", textContent: "×",
      aria: { label: `Remove ${r.name || r.kind} at ${r.time}` } });
    btn.onclick = async () => {
      if (r.kind === "medication" && !confirm(`Remove the reminder for ${r.name}?`)) return;
      await jsonPost(`/api/reminders/${r.id}/delete/`).catch(() => alert("Couldn't remove it. Please try again."));
      refresh();
    };
    return btn;
  }

  // ── One list open at a time; it closes when the user taps elsewhere ──
  let openBox = null;            // the open list of times
  let openForm = null;           // the open medication form
  let saving = Promise.resolve();

  function open(box) {
    openBox = box;
    render();
  }

  async function closeOpen() {
    document.activeElement?.blur();   // saves a time that is still being edited
    openBox = null;
    await saving;
    refresh();
  }

  document.addEventListener("click", e => {
    // A list that was just redrawn no longer contains the button that was tapped
    if (!e.target.isConnected) return;
    if (openBox && !openBox.contains(e.target)) closeOpen();
    if (openForm && !openForm.contains(e.target) && !openForm.changed()) openForm.cancel();
  });

  function timeEditor(kind, list) {
    const items = list.map(r => {
      const time = el("input", { type: "time", className: "rem-time", value: r.time, required: true, aria: { label: "Time" } });
      // Saved when leaving the field: phones report every turn of the time wheel as a change
      time.onblur = () => {
        if (!time.value) time.value = r.time;
        if (time.value === r.time) return;
        r.time = time.value;
        saving = save({ id: r.id, time: r.time }).then(() => PivoAlarm.load()).catch(() => {});
      };
      return el("li", {}, time, toggle(r), remove(r));
    });

    // Nothing is saved until the user taps Add
    const time = el("input", { type: "time", className: "rem-time", required: true, aria: { label: "New time" } });
    const form = el("form", { className: "rem-new", hidden: true }, time,
      el("button", { type: "submit", className: "rem-save", textContent: "Add" }));
    form.onsubmit = async e => { e.preventDefault(); if (await save({ kind, time: time.value })) refresh(); };
    const add = el("button", { type: "button", className: "rem-add", textContent: "＋ Add time" });
    add.onclick = () => { add.hidden = true; form.hidden = false; time.focus(); };
    return el("div", {}, el("ul", { className: "rem-list" }, ...items), form, add);
  }

  // ── Water and workout: just times ─────────────────────────────
  function renderTimes(box, kind, list) {
    if (!list.length) {
      const on = el("button", { type: "button", className: "rem-add", textContent: `Turn on ${kind} reminders` });
      on.onclick = async () => {
        on.disabled = true;
        const asked = Push.turnOn();   // must start during the tap
        for (const time of DEFAULTS[kind]) if (!await save({ kind, time })) break;
        await asked;
        refresh();
      };
      box.replaceChildren(on);
    } else {
      const isOpen = openBox === box;
      const on = list.filter(r => r.enabled).map(r => r.time);
      const head = el("button", { type: "button", className: "rem-head", aria: { expanded: String(isOpen) } },
        el("strong", { textContent: on.length ? on.join(", ") : "Off" }),
        el("span", { textContent: isOpen ? "Close" : "Edit" }));
      head.onclick = () => (isOpen ? closeOpen() : open(box));
      box.replaceChildren(head);
      if (isOpen) box.append(timeEditor(kind, list));
    }
    if (kind === "workout") {
      const days = data.workout_days;
      const note = el("p", { className: "rem-note", textContent: days.length ? `Sent the same day you have a workout: ${days.join(", ")}.` : "No workout days yet. " });
      if (!days.length) note.append(el("a", { href: "/workouts/", textContent: "Add days to a workout" }), " to get these reminders.");
      box.append(note);
    }
  }

  // ── Medication: name, time, days and alarm sound ──────────────
  function renderMedication(box, list) {
    const form = medicationForm(() => { form.hidden = true; add.hidden = false; openForm = null; });
    const add = el("button", { type: "button", className: "rem-add", textContent: "＋ Add reminder" });
    add.onclick = e => { e.stopPropagation(); add.hidden = true; form.edit(null); };
    const items = list.map(r => {
      const when = r.days.length === 7 ? "every day" : r.days.join(", ");
      const info = el("button", { type: "button", className: "rem-info", aria: { label: `Edit ${r.name}` } },
        el("strong", { textContent: r.name }), el("small", { textContent: `${r.time}, ${when}` }));
      info.onclick = e => { e.stopPropagation(); add.hidden = true; form.edit(r); };
      return el("li", {}, info, toggle(r), remove(r));
    });
    box.replaceChildren(el("ul", { className: "rem-list" }, ...items), form, add);
    if (!list.length) box.prepend(el("p", { className: "rem-note", textContent: "Get an alarm for your pill, supplements or medication." }));
  }

  function medicationForm(close) {
    let id = null;
    const name = el("input", { className: "form-control", maxLength: 80, required: true, placeholder: "e.g. Iron, birth control pill" });
    const time = el("input", { className: "form-control", type: "time", required: true });
    const days = DAYS.map(d => {
      const btn = el("button", { type: "button", textContent: d });
      btn.dataset.day = d;
      btn.onclick = () => btn.setAttribute("aria-pressed", String(btn.getAttribute("aria-pressed") !== "true"));
      return btn;
    });
    const sound = el("select", { className: "form-control" },
      ...Object.entries(PivoAlarm.SOUNDS).map(([key, s]) => new Option(s.label, key)),
      new Option("My own song", PivoAlarm.OWN), new Option("No sound", ""));
    const file = el("input", { type: "file", accept: "audio/*", className: "form-control" });
    const songNote = el("p", { className: "rem-note" });
    const songBox = el("div", {}, el("label", {}, "Choose a song from your phone", file), songNote);
    const listen = el("button", { type: "button", className: "rem-add", textContent: "Listen" });
    let playing = false;

    const silence = () => { PivoAlarm.stop(); playing = false; listen.textContent = "Listen"; };
    async function showSong() {
      songBox.hidden = sound.value !== PivoAlarm.OWN;
      listen.hidden = !sound.value;
      const song = songBox.hidden ? null : await PivoAlarm.getSong().catch(() => null);
      songNote.textContent = song ? `Current song: ${song.name}` : "The song stays on this phone and is used for all your own-song alarms.";
    }
    sound.onchange = () => { silence(); showSong(); };
    file.onchange = async () => {
      if (!file.files[0]) return;
      try { await PivoAlarm.setSong(file.files[0]); } catch { alert("This song couldn't be saved. Try a smaller file."); }
      silence();
      showSong();
    };
    listen.onclick = async () => {
      if (playing) { silence(); return; }
      playing = await PivoAlarm.play(sound.value);
      if (playing) listen.textContent = "Stop";
    };

    const cancel = el("button", { type: "button", className: "rem-add", textContent: "Cancel" });
    cancel.onclick = () => { silence(); close(); };
    const form = el("form", { className: "rem-form", hidden: true },
      el("label", {}, "Name", name), el("label", {}, "Time", time),
      el("fieldset", { className: "rem-days" }, el("legend", { textContent: "Days" }), ...days),
      el("label", {}, "Alarm sound", sound), songBox,
      el("p", { className: "rem-note", textContent: "If Pivo is closed, your phone notifies you up to 3 times, about 5 minutes apart, until you tap Done. It uses the phone’s own sound. Your chosen sound plays when you open the notification, or while Pivo is open." }),
      el("div", { className: "rem-row" }, el("button", { type: "submit", className: "rem-save", textContent: "Save" }), listen, cancel));

    const values = () => JSON.stringify([name.value, time.value, sound.value, days.map(b => b.getAttribute("aria-pressed"))]);
    let before = "";
    form.changed = () => values() !== before;
    form.cancel = cancel.onclick;
    form.edit = r => {
      id = r?.id || null;
      name.value = r?.name || "";
      time.value = r?.time || "08:00";
      sound.value = r ? r.sound : "bells";
      days.forEach(b => b.setAttribute("aria-pressed", String(!r || r.days.includes(b.dataset.day))));
      form.hidden = false;
      showSong();
      before = values();
      openForm = form;
      name.focus();
    };
    form.onsubmit = async e => {
      e.preventDefault();
      silence();
      const asked = Push.turnOn();   // must start during the tap
      const chosen = days.filter(b => b.getAttribute("aria-pressed") === "true").map(b => b.dataset.day);
      const ok = await save({ ...(id && { id }), kind: "medication", name: name.value, time: time.value, days: chosen, sound: sound.value });
      await asked;
      if (ok) refresh();
    };
    return form;
  }

  function render() {
    if (openForm) { PivoAlarm.stop(); openForm = null; }
    boxes.forEach(box => {
      const kind = box.dataset.reminders;
      const list = data.reminders.filter(r => r.kind === kind);
      if (kind === "medication") renderMedication(box, list); else renderTimes(box, kind, list);
    });
  }

  // ── Notifications on this phone ───────────────────────────────
  const Push = (() => {
    const places = document.querySelectorAll("[data-push]");
    const supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
    const installed = matchMedia("(display-mode: standalone)").matches || navigator.standalone;

    function show(text, button) {
      places.forEach(place => {
        place.replaceChildren(el("p", { className: "rem-note", textContent: text }));
        if (!button) return;
        const btn = el("button", { type: "button", className: "rem-save", textContent: button });
        btn.onclick = turnOn;
        place.prepend(btn);
      });
    }

    const bytes = key => Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));

    async function register(welcome) {
      const reg = await navigator.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        const { key } = await (await fetch("/api/reminders/push-key/")).json();
        sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) });
      }
      await jsonPost("/api/reminders/subscribe/", { ...sub.toJSON(), welcome });
    }

    async function turnOn() {
      if (!supported) return;
      const first = Notification.permission !== "granted";
      try {
        if (await Notification.requestPermission() === "granted") await register(first);
        state();
      } catch {
        show("Notifications couldn't be turned on. Please try again.", "Turn on notifications");
      }
    }

    function state() {
      if (!supported) {
        show(/iPhone|iPad/.test(navigator.userAgent) && !installed
          ? "To get reminders on your iPhone, add Pivo to your home screen first: in Safari, tap Share, then Add to Home Screen. Then open Pivo from there."
          : "This browser can't show notifications.");
      } else if (Notification.permission === "granted") show("✓ Notifications are on for this device. With Pivo closed you hear your phone's own short sound, and nothing when it is on silent.");
      else if (Notification.permission === "denied") show("Notifications are blocked. Allow them for Pivo in your phone's settings.");
      else show("Pivo needs your permission to send reminders.", "Turn on notifications");
    }

    state();
    if (supported && Notification.permission === "granted") register(false).catch(() => {});
    return { turnOn };
  })();

  PivoAlarm.ready.then(d => { data = d; render(); }).catch(() => boxes.forEach(box => {
    box.textContent = "Couldn't load your reminders. Please reload the page.";
  }));
})();
