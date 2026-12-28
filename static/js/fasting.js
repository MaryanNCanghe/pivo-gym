/* The fasting tracker on the home page. */
(() => {
  "use strict";

  const $id = id => document.getElementById(id);
  const form = $id("fastForm");
  if (!form) return;

  const HOUR = 3600000;
  // The hours are typical, not exact: see "How fasting works"
  const STAGES = [
    { from: 0, name: "Digesting", text: "Your body uses the food you just ate. Insulin goes up, then comes back down." },
    { from: 4, name: "Using stored sugar", text: "Insulin is close to its resting level. Your liver lets out stored sugar to keep you going." },
    { from: 12, name: "Switching to fat", text: "The sugar stored in your liver runs lower, so your body burns more and more fat." },
    { from: 18, name: "Making ketones", text: "Your liver turns more fat into ketones, a fuel for your brain and muscles." },
    { from: 24, name: "Time to eat", text: "You have fasted for a whole day. Please end your fast and eat something. Longer fasts need a doctor." },
  ];
  const stageAt = hours => STAGES.findLast(s => hours >= s.from) || STAGES[0];

  // The usual shape: a peak within the first hour, near resting by about 4 hours, then slowly lower
  const insulinAt = h => 10 + 12 * Math.exp(-h / 10) + 70 * (h / 0.75) * Math.exp(1 - h / 0.75);
  const insulinWord = h => h < 1 ? "High" : h < 4 ? "Going down" : h < 12 ? "Near resting" : "Low";

  const plan = goal => goal < 24 ? `${goal}:${24 - goal}` : "24 h";

  let state = null, clockError = 0, mode = "", tick = null;
  const now = () => Date.now() + clockError;

  const clock = ms => {
    const s = Math.max(0, Math.floor(ms / 1000));
    return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map(n => String(n).padStart(2, "0")).join(":");
  };
  const span = ms => {
    const minutes = Math.max(0, Math.ceil(ms / 60000));
    const h = Math.floor(minutes / 60), m = minutes % 60;
    return [h && `${h} h`, (m || !h) && `${m} min`].filter(Boolean).join(" ");
  };
  function when(time) {
    const date = new Date(time);
    const days = Math.round((new Date(date).setHours(0, 0, 0, 0) - new Date(now()).setHours(0, 0, 0, 0)) / 86400000);
    const day = { "-1": "Yesterday", 0: "Today", 1: "Tomorrow" }[days] || date.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
    return `${day}, ${date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
  }

  // ── What changes every second ───────────────────────────────
  function drawTime() {
    if (!state) return;
    const { running, last } = state;
    let part = 0, label, time, left, main, until = "", hours = null, wave = true;

    if (running) {
      const start = Date.parse(running.start), passed = now() - start, goal = Date.parse(running.goal_at) - start;
      part = passed / goal;
      hours = passed / HOUR;
      label = hours >= (goal < 24 * HOUR ? 24 : 25) ? "Please eat" : part >= 1 ? "Goal reached" : "Fasting";
      time = clock(passed);
      left = part >= 1 ? `${span(passed - goal)} over` : `${span(goal - passed)} left`;
      main = stageAt(hours).name;
      until = part >= 1 ? "" : `Goal ${when(start + goal).replace("Today, ", "at ")}`;
    } else {
      const eating = (24 - (last?.goal ?? 0) || 24) * HOUR;   // a day of eating after a day of fasting
      const next = last ? Date.parse(last.end) + eating : 0;
      if (next > now()) {
        part = 1 - (next - now()) / eating;
        wave = false;   // the circle is the eating time now
        [label, time, left, main] = ["Eating time", clock(next - now()), "left", `Next fast ${when(next).replace("Today, ", "at ")}`];
      } else {
        [label, time, left, main] = ["Ready", plan(state.goal), "your plan", "Start when you finish eating"];
      }
    }
    const texts = { fastLabel: label, fastTime: time, fastLeft: left, fastNow: main, fastUntil: until,
      fastInsulin: hours === null ? "" : insulinWord(hours) };
    for (const [id, text] of Object.entries(texts)) if ($id(id).textContent !== text) $id(id).textContent = text;
    $id("fastInsulinRow").hidden = !running;
    $id("fastRing").style.strokeDasharray = `${Math.min(100, part * 100)} 100`;
    drawBody(hours, wave);
  }

  let drawn = "";
  function drawBody(hours, wave) {
    const key = `${wave} ${hours === null ? "" : Math.floor(hours * 60)}`;
    if (key === drawn) return;   // once a minute is enough
    drawn = key;
    const { running } = state;
    const goal = running ? (Date.parse(running.goal_at) - Date.parse(running.start)) / HOUR : state.goal;
    $id("fastWave").setAttribute("d", wave ? waveTo(goal, goal) : "");
    $id("fastWaveDone").setAttribute("d", hours ? waveTo(Math.min(hours, goal), goal) : "");
    const stage = hours === null ? null : stageAt(hours);
    $id("fastStages").querySelectorAll("li").forEach((li, i) => li.classList.toggle("now", STAGES[i] === stage));
  }

  // The insulin curve bent around the timer: one turn is the whole fast, starting at the top
  function waveTo(hours, goal) {
    const point = (h, r) => {
      const angle = h / goal * 2 * Math.PI;
      return `${(70 + r * Math.sin(angle)).toFixed(1)} ${(70 - r * Math.cos(angle)).toFixed(1)}`;
    };
    const steps = Array.from({ length: 121 }, (_, i) => hours * i / 120);
    const outside = steps.map(h => point(h, 53 + insulinAt(h) * 0.17));
    const inside = steps.map(h => point(h, 53)).reverse();
    return `M${[...outside, ...inside].join("L")}Z`;
  }

  // ── What changes when something is saved ────────────────────
  function draw() {
    const { running, last, week } = state;
    const goal = running?.goal ?? state.goal;
    drawn = "";
    $id("fastPlan").textContent = running?.planned ? span(Date.parse(running.goal_at) - Date.parse(running.start)) : plan(goal);
    $id("fastStarted").textContent = running ? when(running.start) : "–";
    $id("fastBlocked").textContent = running ? "" : state.blocked;
    $id("fastBlocked").hidden = running || !state.blocked;

    const main = $id("fastMainBtn");
    main.textContent = running ? "End fast" : "Start fast";
    main.hidden = !running && Boolean(state.blocked);
    $id("fastEditBtn").hidden = !running;

    $id("fastWeek").innerHTML = week.map((d, i) => `
      <li class="${d.reached ? "reached" : ""}${i === 6 ? " today" : ""}" title="${d.hours} h">
        <span><i style="height:${Math.min(100, d.hours / 18 * 100)}%"></i></span>${d.day}
      </li>`).join("");
    $id("fastStreak").textContent = state.streak;
    $id("fastCount").textContent = state.count;
    $id("fastAverage").textContent = `${state.average} h`;
    $id("fastLast").hidden = !last;
    if (last) {
      $id("fastLast").firstElementChild.textContent =
        `Last fast: ${span(Date.parse(last.end) - Date.parse(last.start))}${last.reached ? ", goal reached ✓" : ""}`;
      $id("fastLast").classList.toggle("reached", last.reached);
    }
    $id("fastPush").hidden = !running || state.push;
    drawTime();
  }

  function take(data) {
    state = data;
    clockError = Date.parse(data.now) - Date.now();
    draw();
  }

  // ── The small form: start, change or end ────────────────────
  const local = time => {
    const date = new Date(time);
    return new Date(date - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  };

  function open(next) {
    mode = next;
    const { running } = state;
    form.reset();
    $id("fastError").textContent = "";
    $id("fastPlans").hidden = mode === "end";
    form.elements.goal.value = String(running?.goal ?? state.goal);
    showHint();
    $id("fastWhenLabel").textContent = mode === "end" ? "When did you eat?" : "When did you finish eating?";
    const field = form.elements.when;
    field.value = local(mode === "edit" ? running.start : now());
    field.max = local(now());
    field.dataset.was = field.value;
    const end = form.elements.planned;
    $id("fastEndRow").hidden = end.disabled = mode !== "edit";
    if (mode === "edit") {
      end.value = local(running.goal_at);
      end.dataset.typed = running.planned ? "1" : "";
    }
    form.querySelector("[type=submit]").textContent = { start: "Start fast", edit: "Save", end: "End fast" }[mode];
    form.hidden = false;
    $id("fastButtons").hidden = true;
    if (mode === "edit") big(true);
    else form.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }

  function showHint() {
    $id("fastHint").textContent = form.elements.goal.value === "24"
      ? "A whole day without food. Once or twice a week at most, and only if you're used to fasting."
      : "Hours fasting : hours for eating";
  }
  // The end follows the plan and the start, until she types her own
  const startOf = field => field.value === field.dataset.was ? Date.parse(state.running.start) : Date.parse(field.value);
  function followPlan() {
    const { when: field, planned, goal } = form.elements;
    if (mode === "edit" && field.value && !planned.dataset.typed) planned.value = local(startOf(field) + goal.value * HOUR);
  }
  $id("fastPlans").addEventListener("change", () => { showHint(); form.elements.planned.dataset.typed = ""; followPlan(); });
  form.elements.when.addEventListener("change", followPlan);
  form.elements.planned.addEventListener("input", e => { e.target.dataset.typed = "1"; });

  function close() {
    form.hidden = true;
    big(false);
    $id("fastButtons").hidden = false;
    $id("fastError").textContent = "";
  }

  async function send(action, body) {
    const res = await fetch(`/api/fasting/${action}/`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRFToken": getCSRFToken() },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "That didn't work. Please try again.");
    take(data);
  }

  form.addEventListener("submit", async e => {
    e.preventDefault();
    const { when: field, goal } = form.elements;
    const button = form.querySelector("[type=submit]");
    const body = {};
    // Untouched means "now", to the second, or the start as it was
    if (field.value !== field.dataset.was) body[mode === "end" ? "end" : "start"] = new Date(field.value).toISOString();
    if (mode !== "end") body.goal = Number(goal.value);
    const { planned } = form.elements;
    if (mode === "edit" && planned.dataset.typed) body.planned_end = new Date(planned.value).toISOString();
    const short = mode === "end" && Date.parse(body.end || new Date(now()).toISOString()) - Date.parse(state.running.start) < HOUR;
    button.disabled = true;
    $id("fastError").textContent = "";
    try {
      await send(mode, body);
      close();
      if (short) $id("fastError").textContent = "That was under an hour, so it wasn't saved.";
    } catch (err) {
      $id("fastError").textContent = err instanceof TypeError ? "No connection. Please try again." : err.message;
    }
    button.disabled = false;
  });

  $id("fastMainBtn").onclick = () => open(state.running ? "end" : "start");
  $id("fastEditBtn").onclick = () => open("edit");
  $id("fastCancel").onclick = close;

  // ── Editing fills the screen, with the circle large ─────────
  const panel = $id("fasting");
  function big(on) {
    panel.classList.toggle("big", on);
    document.documentElement.classList.toggle("fast-open", on);
    $id("fastCloseBtn").hidden = !on;
    panel.scrollTop = 0;
  }
  $id("fastCloseBtn").onclick = close;
  document.addEventListener("keydown", e => { if (e.key === "Escape" && panel.classList.contains("big")) close(); });

  $id("fastLast").querySelector("button").onclick = async () => {
    if (!confirm("Delete your last fast?")) return;
    try { await send("delete", { id: state.last.id }); } catch (err) { $id("fastError").textContent = err.message; }
  };

  $id("fastStages").innerHTML = STAGES.map((s, i) => `
    <li><b>${s.name}</b><small>${STAGES[i + 1] ? `${s.from} to ${STAGES[i + 1].from} hours` : `${s.from} hours and more`}</small>${s.text}</li>`).join("");

  async function load() {
    try {
      const res = await fetch("/api/fasting/", { cache: "no-store" });
      if (!res.ok) throw new Error();
      take(await res.json());
    } catch {
      if (!state) $id("fastLabel").textContent = "Couldn't load";
    }
  }
  // It may have been changed on another phone meanwhile
  document.addEventListener("visibilitychange", () => {
    clearInterval(tick);
    if (document.hidden) return;
    tick = setInterval(drawTime, 1000);
    if (form.hidden) load();
  });
  tick = setInterval(drawTime, 1000);
  load();
})();
