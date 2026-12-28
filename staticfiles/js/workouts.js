/* The weekly goal: tap a day of this week to mark the workout as done. Starts again every Monday. */
document.addEventListener("DOMContentLoaded", () => {
  "use strict";
  const $id = id => document.getElementById(id);
  const input = $id("goal-input"), saveBtn = $id("goal-save"), toggleBtn = $id("goal-toggle"), hint = $id("goal-hint");
  const HINT = hint.textContent;
  let week = null;

  function render() {
    const goal = weeklyGoal(), left = goal - week.done;
    $id("goal-done").textContent = week.done;
    $id("goal-target").textContent = goal;
    $id("goal-message").textContent = left <= 0 ? "Goal reached, well done!" : `${left} more workout${left === 1 ? "" : "s"} to go`;
    $id("goal-ring-fg").style.strokeDasharray = `${Math.min(100, week.done / goal * 100)} 100`;

    $id("goal-week").replaceChildren(...week.days.map(day => {
      const row = document.createElement("li");
      row.classList.toggle("done", day.done);
      row.classList.toggle("today", day.today);
      const button = Object.assign(document.createElement("button"), { type: "button", disabled: day.future });
      button.setAttribute("aria-pressed", String(day.done));
      button.setAttribute("aria-label", `${day.name}, workout done`);
      const dot = document.createElement("span");
      dot.textContent = day.done ? "✓" : "";
      button.append(dot, day.label);
      button.onclick = () => mark(day);
      row.append(button);
      return row;
    }));
  }

  async function mark(day) {
    const before = week;
    // Shown at once, and put back if it can't be saved
    week = { done: week.done + (day.done ? -1 : 1), days: week.days.map(d => d === day ? { ...d, done: !d.done } : d) };
    render();
    $id("goal-week").querySelectorAll("button").forEach(b => { b.disabled = true; });
    hint.textContent = HINT;
    try {
      week = await jsonPost("/api/workouts/mark-day/", { date: day.date, done: !day.done });
    } catch (err) {
      week = before;
      hint.textContent = "Couldn't save. Please try again.";
      try { hint.textContent = JSON.parse(err.message).error || hint.textContent; } catch {}
    }
    render();
    $id("goal-week").children[before.days.indexOf(day)].firstChild.focus({ preventScroll: true });
  }

  function editing(on) {
    input.hidden = saveBtn.hidden = !on;
    toggleBtn.textContent = on ? "Cancel" : "Edit";
    if (on) input.value = weeklyGoal();
  }
  toggleBtn.onclick = () => editing(input.hidden);
  saveBtn.onclick = () => {
    const goal = parseInt(input.value, 10);
    if (!(goal >= 1 && goal <= 7)) return;
    localStorage.setItem("weeklyGoalTarget", goal);
    editing(false);
    if (week) render();
  };

  async function load() {
    try {
      const res = await fetch("/api/workouts/weekly-summary/", { cache: "no-store" });
      if (!res.ok) throw new Error(res.status);
      week = await res.json();
      render();
    } catch {
      if (!week) hint.textContent = "Couldn't load your week. Please reload the page.";
    }
  }
  load();
  document.addEventListener("pivo:refresh", load);   // Pivo may stay open from Sunday to Monday
});
