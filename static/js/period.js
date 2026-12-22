(() => {
  "use strict";

  const $id = id => document.getElementById(id);
  const DAY_MS = 86400000;

  // Dates are handled as "YYYY-MM-DD" strings; UTC maths avoids daylight-saving jumps
  const pad = n => String(n).padStart(2, "0");
  const localToday = () => {
    const d = new Date();
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  };
  const addDays = (iso, n) => new Date(Date.parse(iso) + n * DAY_MS).toISOString().slice(0, 10);
  const fmt = (iso, opts = { day: "numeric", month: "short" }) =>
    new Date(iso).toLocaleDateString("en-GB", { ...opts, timeZone: "UTC" });
  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

  let data = null;
  let today = localToday();
  let view = today.slice(0, 7);
  let marks = {};         // date -> Set of predicted states
  let editing = null;     // Set of period days while editing
  let selected = null;    // day open in the panel
  let busy = false;

  // ── Server ────────────────────────────────────────────────────
  async function request(url, body) {
    const csrf = document.cookie.match(/csrftoken=([^;]+)/)?.[1] || "";
    const res = await fetch(url, body && {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRFToken": csrf },
      body: JSON.stringify({ ...body, today }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error || "Something went wrong. Please try again.");
    return json;
  }

  async function save(url, body, message) {
    if (busy) return false;
    busy = true;
    try {
      data = await request(url, body);
      toast(message);
      return true;
    } catch (err) {
      toast(err.message);
      return false;
    } finally {
      busy = false;
    }
  }

  let toastTimer;
  function toast(text) {
    const el = $id("cycleToast");
    el.textContent = text;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 2800);
  }

  // ── Calendar ──────────────────────────────────────────────────
  const periodDays = () => Object.keys(data.days).filter(d => data.days[d].period);

  function buildMarks() {
    marks = {};
    const mark = (from, to, state) => {
      for (let d = from; d <= to; d = addDays(d, 1)) (marks[d] ||= new Set()).add(state);
    };
    [...data.history, ...data.upcoming].forEach(c => {
      if (c.ovulation) {
        mark(c.fertile_start, c.fertile_end, "fertile");
        mark(c.ovulation, c.ovulation, "ovulation");
      }
    });
    data.upcoming.forEach(c => mark(c.start, c.end, "predicted"));
    const until = data.status.ongoing_until;
    if (until && until > today) mark(addDays(today, 1), until, "predicted");
  }

  function dayState(iso) {
    const isPeriod = editing ? editing.has(iso) : !!data.days[iso]?.period;
    if (isPeriod) return "period";
    if (editing) return "";
    const m = marks[iso];
    if (!m) return "";
    if (m.has("predicted")) return "predicted";
    return m.has("ovulation") ? "ovulation" : "fertile";
  }

  const STATE_TEXT = {
    period: "period", predicted: "predicted period",
    ovulation: "estimated ovulation", fertile: "estimated fertile window",
  };

  function renderCalendar() {
    const grid = $id("cycleGrid");
    const first = `${view}-01`;
    $id("monthTitle").textContent = fmt(first, { month: "long", year: "numeric" });
    grid.replaceChildren();
    grid.classList.toggle("editing", !!editing);

    ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].forEach(w => {
      const el = document.createElement("div");
      el.className = "cycle-weekday";
      el.textContent = w;
      grid.append(el);
    });

    const offset = (new Date(first).getUTCDay() + 6) % 7;
    for (let d = first; d.slice(0, 7) === view; d = addDays(d, 1)) {
      const btn = document.createElement("button");
      const state = dayState(d);
      const log = data.days[d];
      const hasLog = !!log && (log.symptoms.length || log.moods.length || log.note || log.flow);
      btn.type = "button";
      btn.className = `cycle-day ${state}`;
      btn.classList.toggle("today", d === today);
      btn.classList.toggle("logged", !!hasLog);
      btn.classList.toggle("selected", d === selected && !editing);
      btn.textContent = Number(d.slice(8));
      btn.dataset.date = d;
      btn.disabled = !!editing && d > today;
      if (editing) btn.setAttribute("aria-pressed", String(editing.has(d)));
      btn.setAttribute("aria-label", [
        fmt(d, { weekday: "long", day: "numeric", month: "long" }),
        d === today && "today", STATE_TEXT[state], hasLog && "has notes",
      ].filter(Boolean).join(", "));
      if (d === first) btn.style.gridColumnStart = offset + 1;
      grid.append(btn);
    }
  }

  // Starting a new period fills in its usual length, like marking it by hand
  function toggleEditDay(iso) {
    if (editing.has(iso)) { editing.delete(iso); return; }
    const near = [-2, -1, 1, 2].some(n => editing.has(addDays(iso, n)));
    const count = near ? 1 : data.stats.period_length;
    for (let i = 0; i < count; i++) {
      const d = addDays(iso, i);
      if (d <= today) editing.add(d);
    }
  }

  function setEditing(on) {
    editing = on ? new Set(periodDays()) : null;
    if (on) closeDay();
    $id("editBtn").hidden = on;
    $id("saveEditBtn").hidden = !on;
    $id("cancelEditBtn").hidden = !on;
    $id("quickLogBtn").disabled = on;
    $id("calHint").textContent = on
      ? "Tap the first day of a period to fill it in, then tap any day to add or remove it."
      : "Tap a day to log flow, symptoms and mood.";
    renderCalendar();
  }

  // ── Day panel ─────────────────────────────────────────────────
  function openDay(iso) {
    if (iso > today) {
      const state = dayState(iso);
      toast(state ? `${fmt(iso)}: ${STATE_TEXT[state]}` : "You can't log days in the future.");
      return;
    }
    selected = iso;
    const log = data.days[iso] || { period: false, flow: "", symptoms: [], moods: [], note: "" };
    const state = dayState(iso);
    $id("dayTitle").textContent = fmt(iso, { weekday: "long", day: "numeric", month: "long" });
    $id("dayInfo").textContent = state && state !== "period" ? `Marked as ${STATE_TEXT[state]}.` : "";
    $id("dayPeriod").checked = log.period;
    $id("flowField").hidden = !log.period;
    $id("dayNote").value = log.note;
    document.querySelectorAll("#dayForm [name]").forEach(el => {
      el.checked = el.name === "flow" ? log.flow === el.value : log[el.name].includes(el.value);
    });
    $id("dayPanel").hidden = false;
    renderCalendar();
    $id("dayPanel").scrollIntoView({ behavior: "smooth", block: "nearest" });
    $id("dayTitle").focus({ preventScroll: true });
  }

  function closeDay() {
    selected = null;
    $id("dayPanel").hidden = true;
  }

  // ── Summary ───────────────────────────────────────────────────
  function renderStatus() {
    const s = data.status;
    const next = data.upcoming[0];
    const until = s.days_until;
    const text = {
      none: ["Period", "No data yet", "", "Log the first day of your last period to see predictions."],
      stale: ["Period", "Update needed", "", "It's been a while. Log your latest period to get predictions again."],
      period: ["Period", `Day ${s.period_day}`, "", "Log your flow and symptoms by tapping today in the calendar."],
      late: ["Period", `${plural(s.late_by, "day")} late`, "", "Cycles can vary. Log your period when it starts."],
      ovulation: ["Ovulation", "Today", "Estimated", "High chance of getting pregnant."],
      fertile: ["Period in", plural(until, "day"), "", "Estimated fertile window: higher chance of getting pregnant."],
    }[s.phase] || [
      "Period", until === 0 ? "Expected today" : `In ${plural(until, "day")}`, "",
      "Outside the estimated fertile window.",
    ];
    $id("cycleStatus").dataset.phase = s.phase;
    const done = s.phase === "late" ? 1 : Math.min(1, (s.phase === "stale" ? 0 : s.cycle_day || 0) / data.stats.cycle_length);
    $id("cycleStatus").style.setProperty("--progress", `${Math.round(done * 360)}deg`);
    $id("statusLabel").textContent = text[0];
    $id("statusMain").textContent = text[1];
    $id("statusSub").textContent = text[2] || (s.cycle_day && s.phase !== "stale" ? `Cycle day ${s.cycle_day}` : "");
    $id("statusHint").textContent = next && !["period", "late"].includes(s.phase)
      ? `${text[3]} Next period around ${fmt(next.start)}.` : text[3];

    const btn = $id("quickLogBtn");
    btn.hidden = !!data.days[today]?.period;
    btn.textContent = s.phase === "period" ? "Still on my period today" : "My period started today";
  }

  function row(left, right) {
    const li = document.createElement("li");
    const a = document.createElement("strong");
    const b = document.createElement("span");
    a.textContent = left;
    b.textContent = right;
    li.append(a, b);
    return li;
  }

  function renderLists() {
    const { stats, history, upcoming, settings } = data;
    $id("upcomingList").replaceChildren(...(upcoming.length
      ? upcoming.slice(0, 3).map(c => row(
          `${fmt(c.start)} – ${fmt(c.end)}`,
          c.ovulation ? `Ovulation around ${fmt(c.ovulation)}` : ""))
      : [row("No predictions yet", "Log a period first")]));

    $id("avgCycle").textContent = plural(stats.cycle_length, "day");
    $id("avgPeriod").textContent = plural(stats.period_length, "day");
    $id("cycleRange").textContent = stats.cycles_used > 1 ? `${stats.shortest}–${stats.longest} days` : "–";
    $id("statsNote").textContent = !stats.cycles_used
      ? "Based on your starting values. Log at least two periods to use your own cycle length."
      : `Average of your last ${plural(stats.cycles_used, "cycle")}.` + (stats.irregular
        ? " Your cycle varies by 8 days or more, so predictions are less precise."
        : stats.cycles_used < 3 ? " Predictions improve with three or more cycles." : "");

    $id("historyList").replaceChildren(...history.slice(0, 12).map(c => row(
      `${fmt(c.start, { day: "numeric", month: "short", year: "numeric" })}`,
      `${plural(c.period_length, "day")} of period · ` +
        (c.cycle_length ? `${c.cycle_length}-day cycle` : "current cycle"))));
    $id("setCycle").value = settings.cycle_length;
    $id("setPeriod").value = settings.period_length;
  }

  function render() {
    buildMarks();
    renderStatus();
    renderCalendar();
    renderLists();
  }

  // ── Events ────────────────────────────────────────────────────
  function moveMonth(n) {
    const [y, m] = view.split("-").map(Number);
    view = new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
    renderCalendar();
  }

  function bind() {
    $id("prevMonth").onclick = () => moveMonth(-1);
    $id("nextMonth").onclick = () => moveMonth(1);
    $id("todayBtn").onclick = () => { view = today.slice(0, 7); renderCalendar(); };

    $id("cycleGrid").onclick = e => {
      const iso = e.target.closest(".cycle-day")?.dataset.date;
      if (!iso) return;
      if (!editing) { openDay(iso); return; }
      toggleEditDay(iso);
      renderCalendar();
      document.querySelector(`[data-date="${iso}"]`)?.focus();
    };

    $id("editBtn").onclick = () => setEditing(true);
    $id("cancelEditBtn").onclick = () => setEditing(false);
    $id("saveEditBtn").onclick = async () => {
      const before = new Set(periodDays());
      const add = [...editing].filter(d => !before.has(d));
      const remove = [...before].filter(d => !editing.has(d));
      if (!add.length && !remove.length) { setEditing(false); return; }
      if (await save("/api/cycle/periods/", { add, remove }, "Period dates saved")) {
        setEditing(false);
        render();
      }
    };

    $id("quickLogBtn").onclick = async () => {
      if (await save("/api/cycle/periods/", { add: [today] }, "Period logged for today")) {
        closeDay();
        render();
      }
    };

    $id("dayPeriod").onchange = e => { $id("flowField").hidden = !e.target.checked; };
    $id("closeDay").onclick = () => { closeDay(); renderCalendar(); };
    $id("dayForm").onsubmit = async e => {
      e.preventDefault();
      const picked = name => [...document.querySelectorAll(`#dayForm [name="${name}"]:checked`)].map(x => x.value);
      const ok = await save("/api/cycle/day/", {
        date: selected,
        period: $id("dayPeriod").checked,
        flow: picked("flow")[0] || "",
        symptoms: picked("symptoms"),
        moods: picked("moods"),
        note: $id("dayNote").value,
      }, "Day saved");
      if (ok) { closeDay(); render(); }
    };

    $id("settingsForm").onsubmit = async e => {
      e.preventDefault();
      if (await save("/api/cycle/settings/", {
        cycle_length: $id("setCycle").value, period_length: $id("setPeriod").value,
      }, "Starting values saved")) render();
    };
  }

  request(`/api/cycle/?today=${today}`).then(json => {
    data = json;
    bind();
    render();
  }).catch(err => {
    $id("statusMain").textContent = "Couldn't load";
    $id("statusHint").textContent = err.message;
  });
})();
