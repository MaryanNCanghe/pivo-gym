/* The cycle circle, shown on the home page and the Period page. */
const CycleStatus = (() => {
  "use strict";

  const $id = id => document.getElementById(id);
  const fmt = iso => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

  const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 864e5);
  const COLOURS = { rest: "#fbe6ef", period: "#cf3f7c", fertile: "#c9acdf", ovulation: "#7d46a0" };

  // The ring is the whole cycle: period, fertile window and ovulation, with a dot on today
  function drawRing(data) {
    const ring = document.querySelector("#cycleStatus .cycle-ring");
    const s = data.status;
    const known = !["none", "stale"].includes(s.phase);
    ring.classList.toggle("has-today", known);
    if (!known) {
      ring.style.removeProperty("--segments");
      return;
    }
    const start = data.history[0].start;
    const length = Math.max(data.stats.cycle_length, s.cycle_day);
    const { ovulation, fertile_start, fertile_end } = data.upcoming[0];
    const within = (day, a, b) => a && day >= daysBetween(start, a) && day <= daysBetween(start, b);
    const parts = [];
    for (let day = 0; day < length; day++) {
      const kind = within(day, start, s.ongoing_until || data.history[0].end) ? "period"
        : within(day, ovulation, ovulation) ? "ovulation"
        : within(day, fertile_start, fertile_end) ? "fertile" : "rest";
      parts.push(`${COLOURS[kind]} ${day / length * 360}deg ${(day + 1) / length * 360}deg`);
    }
    ring.style.setProperty("--segments", parts.join(","));
    ring.style.setProperty("--today", `${(s.cycle_day - .5) / length * 360}deg`);
  }

  // The next thing to expect, under the cycle day
  function comingUp(data, today) {
    const s = data.status;
    const { ovulation, fertile_start } = data.upcoming[0] || {};
    const inDays = date => plural(daysBetween(today, date), "day");
    if (["none", "stale", "late"].includes(s.phase)) return "";
    if (s.phase === "period" && fertile_start > today) return `Fertile in ${inDays(fertile_start)}`;
    if (["period", "fertile"].includes(s.phase) && ovulation > today) return `Ovulation in ${inDays(ovulation)}`;
    if (s.phase === "luteal") {
      const later = data.upcoming[1]?.fertile_start;
      return later ? `Next fertile ${fmt(later)}` : "";
    }
    return s.days_until > 0 ? `Period in ${plural(s.days_until, "day")}` : "";
  }

  function render(data, today) {
    const s = data.status;
    const next = data.upcoming[0];
    const until = s.days_until;
    const fertileFrom = next?.fertile_start;
    const text = {
      none: ["Period", "No data yet", "", "Log the first day of your last period to see predictions."],
      stale: ["Period", "Update needed", "", "It's been a while. Log your latest period to get predictions again."],
      period: ["Period", `Day ${s.period_day}`, "", "Days are marked for you. Fix them in the calendar if needed."],
      late: ["Period", `${plural(s.late_by, "day")} late`, "", "Cycles can vary. Log your period when it starts, and the rest is marked for you."],
      ovulation: ["Ovulation", "Today", "", "High chance of getting pregnant."],
      fertile: ["Fertile window", `Day ${daysBetween(fertileFrom, today) + 1}`, "", "Estimated fertile window: higher chance of getting pregnant."],
      follicular: fertileFrom > today && ["Fertile in", plural(daysBetween(today, fertileFrom), "day"), "",
        "Outside the estimated fertile window."],
    }[s.phase] || [
      "Period", until === 0 ? "Expected today" : `In ${plural(until, "day")}`, "",
      "Outside the estimated fertile window.",
    ];
    $id("cycleStatus").dataset.phase = s.phase;
    drawRing(data);
    $id("statusLabel").textContent = text[0];
    $id("statusMain").textContent = text[1];
    $id("statusSub").textContent = text[2] || (s.cycle_day && s.phase !== "stale" ? `Cycle day ${s.cycle_day}` : "");
    $id("statusNext").textContent = comingUp(data, today);
    // The home page shows only the circle
    if ($id("statusHint")) $id("statusHint").textContent = next && !["period", "late"].includes(s.phase)
      ? `${text[3]} Next period around ${fmt(next.start)}.` : text[3];

    const btn = $id("quickLogBtn");
    btn.hidden = !!data.days[today]?.period;
    btn.textContent = s.phase === "period" ? "Still on my period today" : "My period started today";
  }

  // On the home page the card works on its own; on the Period page period.js drives it
  async function startAlone() {
    const today = localISODate();
    try {
      const res = await fetch(`/api/cycle/?today=${today}`);
      if (!res.ok) throw new Error();
      render(await res.json(), today);
    } catch {
      $id("statusMain").textContent = "Couldn't load";
    }
    $id("quickLogBtn").onclick = async () => {
      try {
        render(await jsonPost("/api/cycle/periods/", { add: [today], today }), today);
      } catch {
        $id("statusSub").textContent = "Couldn't save, try again";
      }
    };
  }

  if ($id("cycleStatus") && !$id("cycleGrid")) startAlone();
  return { render };
})();
