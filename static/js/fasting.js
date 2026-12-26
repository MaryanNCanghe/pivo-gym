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
    let part = 0, label, time, below;

    if (running) {
      const start = Date.parse(running.start), passed = now() - start, goal = running.goal * HOUR;
      part = passed / goal;
      const reached = part >= 1;
      label = passed >= 24 * HOUR ? "Please eat" : reached ? "Goal reached 🎉" : "Fasting";
      time = clock(passed);
      below = reached ? `${span(passed - goal)} over` : `${span(goal - passed)} left`;
    } else {
      const next = last ? Date.parse(last.end) + (24 - last.goal) * HOUR : 0;
      if (next > now()) {
        part = 1 - (next - now()) / ((24 - last.goal) * HOUR);
        [label, time, below] = ["Eating time", clock(next - now()), `next fast ${when(next).replace("Today, ", "at ")}`];
      } else {
        [label, time, below] = ["Ready", `${state.goal}:${24 - state.goal}`, "start when you finish eating"];
      }
    }
    $id("fastLabel").textContent = label;
    $id("fastTime").textContent = time;
    $id("fastGoal").textContent = below;
    $id("fastRing").style.strokeDasharray = `${Math.min(100, part * 100)} 100`;
    drawBody();
  }

  let drawn = "";
  function drawBody() {
    const { running } = state;
    const start = running ? Date.parse(running.start) : 0;
    const hours = running ? (now() - start) / HOUR : null;
    const key = running ? `${start} ${running.goal} ${Math.floor(hours * 60)}` : "idle";
    if (key === drawn) return;   // once a minute is enough
    drawn = key;

    const stage = stageAt(hours ?? 0);
    const next = STAGES[STAGES.indexOf(stage) + 1];
    $id("fastStageWhen").textContent = running ? "Your body now" : "What happens in a fast";
    $id("fastStageName").textContent = running ? stage.name : "From food to fat";
    $id("fastStageText").textContent = running ? stage.text
      : "After you eat, your body first uses that food, then the sugar it has stored, and then more and more fat.";
    // Nobody is led on to a longer fast than the plan
    const show = running && next && next.from <= running.goal && hours < running.goal;
    $id("fastNext").textContent = show ? `Next: ${next.name}, about ${when(start + next.from * HOUR).replace("Today, ", "at ")}` : "";
    $id("fastInsulin").textContent = running ? insulinWord(hours) : "";
    $id("fastStages").querySelectorAll("li").forEach((li, i) => li.classList.toggle("now", Boolean(running) && STAGES[i] === stage));
    drawCurve(hours);
  }

  function drawCurve(hours) {
    const end = Math.max(state.running?.goal ?? state.goal, Math.min(hours ?? 0, 24));
    const x = h => 4 + h / end * 292, y = v => 74 - v * 0.68;
    const line = (from, to) => Array.from({ length: 81 }, (_, i) => from + (to - from) * i / 80)
      .map((h, i) => `${i ? "L" : "M"}${x(h).toFixed(1)} ${y(insulinAt(h)).toFixed(1)}`).join("");
    const at = hours === null ? null : Math.min(hours, end);
    const marks = STAGES.filter(s => s.from && s.from < end).map(s => s.from);
    $id("fastCurve").innerHTML = `
      ${marks.map(h => `<line class="grid" x1="${x(h)}" x2="${x(h)}" y1="6" y2="74"/>`).join("")}
      <path class="rest" d="${line(0, end)}"/>
      ${at === null ? "" : `
        <path class="area" d="${line(0, at)}L${x(at)} 74L4 74Z"/>
        <path class="done" d="${line(0, at)}"/>
        <circle cx="${Math.min(294, Math.max(6, x(at)))}" cy="${y(insulinAt(at))}" r="5"/>`}
      <line class="base" x1="4" x2="296" y1="74" y2="74"/>
      <text x="4" y="90">Ate</text>
      ${marks.filter(h => end - h >= 3).map(h => `<text x="${x(h)}" y="90" text-anchor="middle">${h} h</text>`).join("")}
      <text x="296" y="90" text-anchor="end">${Math.round(end)} h</text>`;
  }

  // ── What changes when something is saved ────────────────────
  function draw() {
    const { running, last, week } = state;
    const goal = running?.goal ?? state.goal;
    drawn = "";
    $id("fastPlan").textContent = `${goal}:${24 - goal}`;
    $id("fastTimes").hidden = !running;
    if (running) {
      $id("fastStarted").textContent = when(running.start);
      $id("fastEnds").textContent = when(Date.parse(running.start) + goal * HOUR);
    }
    $id("fastMarks").innerHTML = running ? STAGES.filter(s => s.from && s.from < goal).map(s =>
      `<circle r="2" cx="60" cy="8" transform="rotate(${s.from / goal * 360} 60 60)"/>`).join("") : "";
    $id("fastBlocked").textContent = running ? "" : state.blocked;
    $id("fastBlocked").hidden = running || !state.blocked;

    const main = $id("fastMainBtn");
    main.textContent = running ? "End fast" : "Start fast";
    main.hidden = !running && Boolean(state.blocked);
    $id("fastEditBtn").hidden = !running;

    $id("fastWeek").innerHTML = week.map((d, i) => `
      <li class="${d.reached ? "reached" : ""}${i === 6 ? " today" : ""}">
        <small>${d.hours ? Math.round(d.hours) : ""}</small>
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
    $id("fastWhenLabel").textContent = mode === "end" ? "When did you eat?" : "When did you finish eating?";
    const field = form.elements.when;
    field.value = local(mode === "edit" ? running.start : now());
    field.max = local(now());
    field.dataset.was = field.value;
    form.querySelector("[type=submit]").textContent = { start: "Start fast", edit: "Save", end: "End fast" }[mode];
    form.hidden = false;
    $id("fastButtons").hidden = true;
    form.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }

  function close() {
    form.hidden = true;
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
