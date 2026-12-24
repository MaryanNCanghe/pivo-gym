/* The cycle circle, shown on the home page and the Period page. */
const CycleStatus = (() => {
  "use strict";

  const $id = id => document.getElementById(id);
  const fmt = iso => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

  function render(data, today) {
    const s = data.status;
    const next = data.upcoming[0];
    const until = s.days_until;
    const text = {
      none: ["Period", "No data yet", "", "Log the first day of your last period to see predictions."],
      stale: ["Period", "Update needed", "", "It's been a while. Log your latest period to get predictions again."],
      period: ["Period", `Day ${s.period_day}`, "", "Days are marked for you. Fix them in the calendar if needed."],
      late: ["Period", `${plural(s.late_by, "day")} late`, "", "Cycles can vary. Log your period when it starts, and the rest is marked for you."],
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
        $id("statusHint").textContent = "Couldn't save. Please try again.";
      }
    };
  }

  if ($id("cycleStatus") && !$id("cycleGrid")) startAlone();
  return { render };
})();
