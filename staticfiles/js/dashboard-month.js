document.addEventListener("DOMContentLoaded", () => {
  loadMonth();
  initWeightEdit();
  loadFasting();
  document.addEventListener("pivo:refresh", () => { loadMonth(); loadFasting(); });
});

const charts = {};

function initWeightEdit() {
  const el = id => document.getElementById(id);
  const form = el("weightForm");
  if (!form) return;

  const toggle = editing => {
    el("weightView").hidden = editing;
    form.hidden = !editing;
    el("weightError").textContent = "";
  };

  el("weightEdit").addEventListener("click", () => {
    const current = el("weightValue").textContent.trim();
    el("weightInput").value = current === "--" ? "" : current;
    // Her own day, not the one in Greenwich
    const now = new Date();
    el("weightDay").value = el("weightDay").max = new Date(now - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    toggle(true);
    el("weightInput").select();
  });

  el("weightCancel").addEventListener("click", () => {
    toggle(false);
    el("weightEdit").focus();
  });

  form.addEventListener("submit", async e => {
    e.preventDefault();
    try {
      const res = await fetch("/api/profile/weight/", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRFToken": document.cookie.match(/csrftoken=([^;]+)/)?.[1] || "",
        },
        // No date means today, which the server knows
        body: JSON.stringify({ weight: el("weightInput").value.trim(), date: el("weightDay").value === el("weightDay").max ? "" : el("weightDay").value }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not save. Please try again.");

      el("weightValue").textContent = data.weight;
      toggle(false);
      el("weightEdit").focus();
      loadMonth();
    } catch (err) {
      el("weightError").textContent = err.message;
    }
  });
}

const kg = n => `${+n.toFixed(1)} kg`;
const plural = (n, word) => `${n.toLocaleString()} ${word}${n === 1 ? "" : "s"}`;

/* One chart for each thing, each with its own scale */
function draw(id, days, dataset, y, tip, extra = []) {
  charts[id]?.destroy();
  charts[id] = new Chart(document.getElementById(id), {
    type: dataset.type,
    data: { labels: days, datasets: [dataset, ...extra] },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: { duration: matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 500 },
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: "#fff", titleColor: "#3d1535", bodyColor: "#3d1535", borderColor: "#f5c6dc", borderWidth: 1,
          displayColors: false,
          filter: item => item.datasetIndex === 0,
          callbacks: { label: item => tip(item.raw, item.dataIndex) },
        },
      },
      scales: {
        y: { border: { display: false }, grid: { color: "#f9e6ef" }, ...y, ticks: { color: "#9e6882", maxTicksLimit: 4, ...y.ticks } },
        x: { grid: { display: false }, ticks: { color: "#9e6882", maxRotation: 0, autoSkip: true, maxTicksLimit: 5 } },
      },
    },
  });
}

function showWeight(data, days) {
  const el = id => document.getElementById(id);
  const entered = data.weighed.filter(v => v !== null);
  const now = entered.at(-1) ?? data.weight.at(-1);
  if (!now) {
    el("monthWeightNote").textContent = "Add your weight above to start.";
    return;
  }
  const change = entered.length > 1 ? +(now - entered[0]).toFixed(1) : 0;
  const since = days[data.weighed.findIndex(v => v !== null)];
  el("monthWeightNote").textContent =
    entered.length < 2 ? "Add your weight on another day to see it go up or down."
    : change ? `${change > 0 ? "▲ Up" : "▼ Down"} ${kg(Math.abs(change))} since ${since}`
    : `Same as on ${since}`;
  if (typeof Chart === "undefined") return;

  const line = [...data.weighed];
  line[line.length - 1] ??= now;   // the line goes on until today
  const known = line.filter(v => v !== null);
  draw("weightChart", days, {
    type: "line", data: line, spanGaps: true, borderColor: "#e91e8c", borderWidth: 2, tension: 0,
    pointRadius: data.weighed.map((v, i) => v !== null || (known.length === 1 && i === line.length - 1) ? 4 : 0), pointHoverRadius: 6,
    pointBackgroundColor: "#e91e8c", pointBorderColor: "#fff", pointBorderWidth: 2, clip: 8,
  }, {
    // Close around her weights, so half a kilo can be seen
    suggestedMin: Math.floor(Math.min(...known) - 1), suggestedMax: Math.ceil(Math.max(...known) + 1),
    ticks: { callback: v => kg(v) },
  }, kg);
}

function showMonth(data) {
  const el = id => document.getElementById(id);
  const [y, m, d] = data.start.split("-").map(Number);
  const days = data.labels.map((_, i) => new Date(y, m - 1, d + i).toLocaleDateString("en", { month: "short", day: "numeric" }));
  const bar = { type: "bar", backgroundColor: "#e91e8c", borderRadius: { topLeft: 4, topRight: 4 }, categoryPercentage: 1, barPercentage: .75 };

  showWeight(data, days);

  const target = weeklyGoal();
  el("monthWorkouts").textContent = `${data.weeks.at(-1)} of ${target} this week`;
  el("monthWorkoutsNote").textContent = `${plural(data.workoutDays, "workout day")} in the last 30 days. Dashed line: your weekly goal.`;

  const walked = data.steps.filter(n => n > 0);
  const goal = Number(el("stepsChart").dataset.goal);
  const reached = data.steps.filter(n => n >= goal).length;
  const average = Math.round(walked.reduce((a, b) => a + b, 0) / walked.length);
  el("monthSteps").textContent = `${data.steps.at(-1).toLocaleString()} today`;
  el("monthStepsNote").textContent = walked.length ? `${average.toLocaleString()} a day on average. Dashed line: your goal of ${goal.toLocaleString()}, reached on ${plural(reached, "day")}` : "Your steps will show here.";

  const { workouts, steps, total } = data.burnedToday;
  el("monthBurned").textContent = `${total.toLocaleString()} kcal today`;
  el("monthBurnedNote").textContent = total > workouts + steps ? "From Apple Health"
    : `Workouts ${workouts.toLocaleString()}, steps ${steps.toLocaleString()}. Estimated from your minutes and weight.`;

  if (typeof Chart === "undefined") return;
  const dashed = (value, count) => ({ type: "line", data: Array(count).fill(value), borderColor: "#9e6882", borderWidth: 1.5, borderDash: [5, 4], pointRadius: 0, pointHoverRadius: 0 });
  const [wy, wm, wd] = data.monday.split("-").map(Number);
  const weeks = data.weeks.map((_, i) => i === 4 ? "This week" : new Date(wy, wm - 1, wd - 7 * (4 - i)).toLocaleDateString("en", { month: "short", day: "numeric" }));
  draw("workoutsChart", weeks, { ...bar, barPercentage: .5, data: data.weeks },
    { min: 0, suggestedMax: Math.max(4, target + 1), ticks: { precision: 0 } }, v => plural(v, "workout day"), [dashed(target, 5)]);
  draw("stepsChart", days, { ...bar, data: data.steps.map(v => v || null) },
    { min: 0, suggestedMax: goal, ticks: { callback: v => v >= 1000 ? `${v / 1000}k` : v } },
    v => plural(v, "step"),
    [dashed(goal, days.length)]);
  draw("burnedChart", days, { ...bar, data: data.burned.map(v => v || null) },
    { min: 0, suggestedMax: 200, ticks: { callback: v => `${v} kcal` } }, v => `${v.toLocaleString()} kcal`);
}

async function loadMonth() {
  try {
    const res = await fetch("/api/dashboard/month/", { cache: "no-store" });
    if (!res.ok) throw new Error(res.status);
    const data = await res.json();
    showMonth(data);
  } catch (err) {
    console.error("Chart error:", err);
  }
}

// ── Fasting ───────────────────────────────────────────────────
const FEW_FASTS = 5;
let allFasts = false;

const length = hours => {
  const minutes = Math.round(hours * 60), h = Math.floor(minutes / 60), m = minutes % 60;
  return [h && `${h} h`, (m || !h) && `${m} min`].filter(Boolean).join(" ");
};

async function loadFasting() {
  const el = id => document.getElementById(id);
  let data;
  try {
    const res = await fetch("/api/fasting/history/", { cache: "no-store" });
    if (!res.ok) throw new Error(res.status);
    data = await res.json();
  } catch {
    if (!el("fastHistory").children.length) el("monthFastingNote").textContent = "Couldn't load your fasts. Please reload the page.";
    return;
  }
  el("monthFasting").textContent = data.fasts.length ? `${data.streak} day streak` : "No fasts yet";
  el("monthFastingNote").textContent = data.count ? `${plural(data.count, "fast")} done. Average ${length(data.average)}, longest ${length(data.longest)}.`
    : data.fasts.length ? "Your first fast is running." : "Start one on the home page and it will show here.";
  el("fastingChartBox").hidden = !data.fasts.length;

  const day = date => date.toLocaleDateString("en", { weekday: "short", month: "short", day: "numeric" });
  const time = date => date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const make = (tag, text, className = "") => Object.assign(document.createElement(tag), { textContent: text, className });
  function list() {
    el("fastHistory").replaceChildren(...data.fasts.slice(0, allFasts ? undefined : FEW_FASTS).map(f => {
      const start = new Date(f.start), end = f.end ? new Date(f.end) : null;
      const row = make("li", ""), when = make("div", ""), hours = make("div", "", "hours"), done = icon("check");
      when.append(make("b", day(end || start)), make("small", `${start.toDateString() === (end || start).toDateString() ? "" : `${start.toLocaleDateString("en", { weekday: "short" })} `}${time(start)} to ${end ? time(end) : "now"}`));
      hours.append(make("b", end ? length((end - start) / 3600000) : "Running"), make("small", `goal ${length(f.goal)}`));
      if (f.reached) { done.removeAttribute("aria-hidden"); done.setAttribute("role", "img"); done.setAttribute("aria-label", "Goal reached"); }
      else done.classList.add("none");
      row.append(when, hours, done);
      return row;
    }));
    el("fastHistoryAll").hidden = allFasts || data.fasts.length <= FEW_FASTS;
  }
  el("fastHistoryAll").onclick = () => { allFasts = true; list(); };
  list();

  if (typeof Chart === "undefined" || !data.fasts.length) return;
  const now = new Date();
  const days = data.days.map((_, i) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29 + i).toLocaleDateString("en", { month: "short", day: "numeric" }));
  draw("fastingChart", days, { type: "bar", backgroundColor: "#e91e8c", borderRadius: { topLeft: 4, topRight: 4 }, categoryPercentage: 1, barPercentage: .75, data: data.days.map(h => h || null) },
    { min: 0, suggestedMax: 16, ticks: { stepSize: 8, callback: h => `${h} h` } }, length);
}
