/* The Macros card on the home page. */
(async () => {
  "use strict";
  const COLOURS = { protein: "#e91e8c", carbs: "#f8bbd9", fat: "#9c27b0" };
  try {
    const res = await fetch("/meals/day/", { cache: "no-store" });
    if (!res.ok) throw new Error(res.status);
    const data = await res.json();
    showCaloriesLeft(data);

    const grams = Object.keys(COLOURS).map(name => Number(data.summary?.[name]) || 0);
    const total = grams.reduce((a, b) => a + b, 0);
    let from = 0;
    const parts = Object.entries(COLOURS).map(([name, colour], i) => {
      document.getElementById(`${name}-g`).textContent = `${Math.round(grams[i])} g`;
      const to = from + grams[i] / total * 100;
      const part = `${colour} ${from}% ${to}%`;
      from = to;
      return part;
    });
    // Nothing eaten yet: the ring stays pale
    if (total) document.getElementById("macros-ring").style.setProperty("--ring", `conic-gradient(${parts})`);
  } catch (err) {
    console.error("Macros error:", err);
  }
})();
