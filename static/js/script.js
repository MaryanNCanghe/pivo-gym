if (!window.$) {
  window.$ = (sel) => document.querySelector(sel);
}

if (!window.$$) {
  window.$$ = (sel) => document.querySelectorAll(sel);
}

// Tells the server the user's time zone, so days change at their midnight
document.cookie = `tz=${encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone || "")}` +
  "; path=/; max-age=31536000; samesite=lax";

function getCSRFToken() {
  const cookie = document.cookie
    .split("; ")
    .find(row => row.startsWith("csrftoken="));
  return cookie ? cookie.split("=")[1] : null;
}

async function jsonPost(url, body) {
  const csrf = getCSRFToken();
  const resp = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(csrf ? { "X-CSRFToken": csrf } : {})
    },
    body: JSON.stringify(body || {})
  });
  if (!resp.ok) throw new Error(await resp.text());
  return resp.json();
}

// Phone photos are too large to upload as they are. Gives a JPEG data URL, without the place it was taken
async function shrinkPhoto(file, size = 1024, quality = 0.85) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(1, size / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";   // see-through pictures would turn black
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", quality);
  } finally {
    URL.revokeObjectURL(url);
  }
}

// What is left to eat today: burned calories come off the food. Used on Home and Meals
function showCaloriesLeft({ goal, summary, burned }) {
  const eaten = summary.calories || 0;
  const budget = goal.calories ? goal.calories + burned : 0;
  document.getElementById("calories-left").textContent = Math.max(0, budget - eaten);
  document.getElementById("calories-sum").textContent = budget
    ? `${eaten.toLocaleString()} / ${budget.toLocaleString()}` : eaten.toLocaleString();
  const bar = document.getElementById("calories-bar");   // not on Home
  if (bar) bar.style.width = budget ? `${Math.min(100, eaten / budget * 100)}%` : "0%";
}

function localISODate() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const isChartReady = () =>
  typeof window !== "undefined" &&
  typeof window.Chart !== "undefined";

(function midnightReset(){
  function msToMidnight(){
    const now = new Date();
    const midnight = new Date(now);
    midnight.setHours(24,0,0,0);
    return midnight - now;
  }
  setTimeout(() => location.reload(), msToMidnight() + 500);
})();

// Updates every place on the page that shows today's steps or the goal
function showSteps(steps, goal) {
  const el = document.getElementById('steps-count');
  if (!el) return;
  if (steps !== undefined) el.dataset.steps = steps;
  if (goal !== undefined) el.dataset.goal = goal;
  const now = Number(el.dataset.steps) || 0;
  const target = Number(el.dataset.goal) || 10000;

  el.textContent = now.toLocaleString();
  const label = document.getElementById('steps-goal-end');
  if (label) label.textContent = target.toLocaleString();
  const bar = document.getElementById('steps-progress');
  if (bar) bar.style.width = Math.min(100, Math.round(now / target * 100)) + '%';
  const kcal = document.getElementById('steps-kcal');
  if (kcal) {
    const active = Number(kcal.dataset.active);   // from Apple Health
    const burned = active || Math.round(now * kcal.dataset.perStep);
    kcal.textContent = `${active || !burned ? "" : "~"}${burned.toLocaleString()} kcal`;
    // Full when you burned what your whole step goal would burn
    const full = target * kcal.dataset.perStep;
    const kcalBar = document.getElementById('steps-kcal-bar');
    if (kcalBar) kcalBar.style.width = full ? `${Math.min(100, burned / full * 100)}%` : '0%';
  }
  document.dispatchEvent(new Event('pivo:steps'));
}
showSteps();

// An icon from _icons.html, as an element
function icon(name) {
  const box = document.createElement('template');
  box.innerHTML = `<svg class="icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;
  return box.content.firstChild;
}

// Workout days per week, chosen on the Workouts page and kept on this device
const weeklyGoal = () => Math.min(7, Number(localStorage.getItem('weeklyGoalTarget')) || 3);

// Pages that stay open ask for new numbers every 10 minutes, and when the user comes back to Pivo
(() => {
  const EVERY = 10 * 60 * 1000;
  let last = Date.now();
  const refresh = () => {
    if (document.hidden) return;
    last = Date.now();
    document.dispatchEvent(new Event('pivo:refresh'));
  };
  setInterval(refresh, EVERY);
  document.addEventListener('visibilitychange', () => { if (Date.now() - last > 5000) refresh(); });
  // A page brought back by the Back button still shows its old numbers
  window.addEventListener('pageshow', e => { if (e.persisted) refresh(); });
})();
