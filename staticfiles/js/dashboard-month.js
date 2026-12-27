document.addEventListener("DOMContentLoaded", () => {
  loadMonth();
  initWeightEdit();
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
        body: JSON.stringify({ weight: el("weightInput").value.trim(), date: el("weightDay").value === el("weightDay").max ? "" : el("weightDay").value })   // the server knows today,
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

function showAverageWorkout(data) {
  const el = id => document.getElementById(id);
  if (!data.sessions) return;

  const total = `${plural(data.sessions, "session")} on ${plural(data.workoutDays, "day")} (last 30 days)`;
  if (data.avgPerSession) {
    el("avg-workout-duration").textContent = `${data.avgPerSession} min`;
    el("avg-workout-unit").textContent = `about ${data.burnedPerSession.toLocaleString()} kcal per session`;
    el("avg-workout-days").textContent = `${data.avgPerDay} min per workout day · ${total}`;
  } else {
    // Days were marked complete without the timer, so there are no minutes to average
    el("avg-workout-duration").textContent = plural(data.workoutDays, "day");
    el("avg-workout-unit").textContent = "marked in the last 30 days";
    el("avg-workout-days").textContent = "Tap Start Session when you train to see your minutes";
  }
}

function showBurned(data) {
  const el = id => document.getElementById(id);
  const steps = Math.round(Number(el("steps-count").dataset.steps) * el("steps-kcal").dataset.perStep);
  // Apple Health may already include the workouts and the steps, so never add them to it
  const active = Number(el("steps-kcal").dataset.active);
  el("burned-today").textContent = `${Math.max(active, data.burnedToday + steps).toLocaleString()} kcal`;
  el("burned-month").textContent = active > data.burnedToday + steps ? "From Apple Health" : `Workouts ${data.burnedToday.toLocaleString()} · Steps ${steps.toLocaleString()}`;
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
  el("monthWeight").textContent = kg(now);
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

  el("monthWorkouts").textContent = plural(data.workoutDays, "workout day");
  el("monthWorkoutsNote").textContent = data.minutes ? `${plural(data.minutes, "minute")} in total`
    : data.workoutDays ? "Tap Start Session when you train to see your minutes" : "Your next workout will show here.";

  const walked = data.steps.filter(n => n > 0);
  const goal = Number(el("steps-count").dataset.goal);
  const reached = data.steps.filter(n => n >= goal).length;
  el("monthSteps").textContent = walked.length ? `${Math.round(walked.reduce((a, b) => a + b) / walked.length).toLocaleString()} a day` : "No steps yet";
  el("monthStepsNote").textContent = walked.length ? `Dashed line: your goal of ${goal.toLocaleString()}, reached on ${plural(reached, "day")}` : "Your steps will show here.";

  if (typeof Chart === "undefined") return;
  // A day marked complete without the timer has no minutes, and still gets a small bar
  draw("workoutsChart", days, { ...bar, data: data.workouts.map(v => v || null), minBarLength: 8 },
    { min: 0, suggestedMax: 30, ticks: { callback: v => `${v} min` } },
    v => v > 1 ? plural(v, "minute") : "Workout done");
  draw("stepsChart", days, { ...bar, data: data.steps.map(v => v || null) },
    { min: 0, suggestedMax: goal, ticks: { callback: v => v >= 1000 ? `${v / 1000}k` : v } },
    v => plural(v, "step"),
    [{ type: "line", data: days.map(() => goal), borderColor: "#9e6882", borderWidth: 1.5, borderDash: [5, 4], pointRadius: 0, pointHoverRadius: 0 }]);
}

async function loadMonth() {
  try {
    const res = await fetch("/api/dashboard/month/", { cache: "no-store" });
    if (!res.ok) throw new Error(res.status);
    const data = await res.json();
    showAverageWorkout(data);
    showBurned(data);
    showMonth(data);
  } catch (err) {
    console.error("Chart error:", err);
  }
}
