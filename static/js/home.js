/* The Macros and Reminders cards on the home page. */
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

(async () => {
  "use strict";
  const ICONS = { workout: "💪", medication: "💊", water: "💧" };
  const SHOWN = 3;
  const list = document.getElementById("todayList"), note = document.getElementById("todayNote");
  try {
    const res = await fetch("/api/reminders/today/", { cache: "no-store" });
    if (!res.ok) throw new Error(res.status);
    const { day, items } = await res.json();   // day is empty for today
    list.replaceChildren(...items.slice(0, SHOWN).map(item => {
      const make = (tag, text) => Object.assign(document.createElement(tag), { textContent: text });
      const icon = make("span", item.done ? "✅" : ICONS[item.kind]);
      icon.ariaHidden = "true";
      const text = document.createElement("div");
      text.append(make("b", item.name), make("small", item.done ? "Done" : [day, item.time].filter(Boolean).join(", ") || "Today"));
      const row = make("li", "");
      row.className = item.done ? "done" : "";
      row.append(icon, text);
      return row;
    }));
    const more = items.length - SHOWN;
    note.textContent = !items.length ? "No reminders yet. Tap to add one." : more > 0 ? `+${more} more` : "";
  } catch (err) {
    note.textContent = "Couldn't load your reminders.";
    console.error("Reminders error:", err);
  }
})();
