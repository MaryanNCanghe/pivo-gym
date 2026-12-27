document.addEventListener("DOMContentLoaded", () => {
  loadMonthlyChart();
  initWeightEdit();
});

let monthlyChart = null;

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
        body: JSON.stringify({ weight: el("weightInput").value.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not save. Please try again.");

      el("weightValue").textContent = data.weight;
      toggle(false);
      el("weightEdit").focus();

      const line = monthlyChart?.data.datasets.find(d => d.label === "Weight");
      if (line) {
        line.data[line.data.length - 1] = data.weight;   // today; the days before keep theirs
        monthlyChart.update();
      }
    } catch (err) {
      el("weightError").textContent = err.message;
    }
  });
}

function showAverageWorkout(data) {
  const el = id => document.getElementById(id);
  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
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

async function loadMonthlyChart() {
  try {
    const res = await fetch("/api/dashboard/month/", { cache: "no-store" });
    const data = await res.json();
    showAverageWorkout(data);
    showBurned(data);
    if (typeof Chart === "undefined") return;

    const canvas = document.getElementById("dashboardChart");
    if (!canvas) return;

    monthlyChart = new Chart(canvas.getContext("2d"), {
      type: "bar",
      data: {
        labels: data.labels,
        datasets: [
          {
            type: "line",
            label: "Workout (min)",
            data: data.workouts,
            borderColor: "#e91e8c",
            backgroundColor: "rgba(233,30,140,0.12)",
            borderWidth: 2.5,
            tension: 0.4,
            pointRadius: data.workouts.map(v => v > 0 ? 3 : 0),
            pointBackgroundColor: "#e91e8c",
            fill: true,
            yAxisID: "yWork"
          },
          {
            type: "line",
            label: "Steps",
            data: data.steps,
            borderColor: "#f04aa0",
            backgroundColor: "rgba(240,74,160,0.07)",
            borderWidth: 2,
            tension: 0.35,
            pointRadius: 0,
            yAxisID: "ySteps"
          },
          {
            type: "line",
            label: "Weight",
            data: data.weight,
            borderColor: "#b98ea7",
            borderWidth: 1.8,
            borderDash: [4, 4],
            tension: 0.3,
            pointRadius: 0,
            yAxisID: "yWeight"
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: "index", intersect: false },
        plugins: {
          legend: {
            position: "bottom",
            labels: { usePointStyle: true, boxWidth: 6, padding: 12 }
          },
          tooltip: {
            backgroundColor: "#fff",
            titleColor: "#333",
            bodyColor: "#333",
            borderColor: "#f5c6dc",
            borderWidth: 1,
            callbacks: {
              label: function(ctx) {
                if (ctx.dataset.label === "Workout (min)") {
                  return ctx.raw > 0 ? `Workout: ${ctx.raw} min` : "";
                }
                if (ctx.dataset.label === "Steps") {
                  return `Steps: ${ctx.raw.toLocaleString()}`;
                }
                if (ctx.dataset.label === "Weight") {
                  return `Weight: ${ctx.raw} kg`;
                }
              }
            }
          }
        },
        scales: {
          yWork: {
            position: "left",
            min: 0,
            grid: { color: "rgba(0,0,0,0.04)" },
            ticks: { color: "#e91e8c", callback: v => v ? `${v}m` : "" },
            title: { display: true, text: "Workout (min)", color: "#e91e8c", font: { size: 11 } }
          },
          ySteps: {
            display: false
          },
          yWeight: {
            display: false
          },
          x: {
            grid: { display: false },
            ticks: { color: "#9a958f", maxRotation: 0, autoSkip: true, maxTicksLimit: 10 }
          }
        }
      }
    });
  } catch (err) {
    console.error("Chart error:", err);
  }
}
