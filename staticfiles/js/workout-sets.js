// Sets of an exercise: how they are written, and the small form that asks for them.
// Used by the Exercise Library, the workout builder and Your workouts.

const byId = id => document.getElementById(id);
const esc = text => String(text).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

// People who turned on reduced motion get the still image
function demoImage(animation, name) {
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const src = still ? animation.replace("/small/", "/still/").replace(".webp", ".png") : animation;
  return `<img src="${src}" alt="${esc(name)}" loading="lazy" onerror="this.remove()">`;
}

// The eye beside an exercise: shows how it is done, right under it
function eyeButton(ex, onclick, open = false) {
  if (!(ex.media_url || ex.animation || ex.instructions?.length)) return "";
  return `<button type="button" class="ex-preview-btn" aria-expanded="${open}" aria-label="How to do ${esc(ex.name)}" onclick="${onclick}">
    <svg width="16" height="16" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
      <g class="eye-closed"><path d="M2 9s4 6 10 6 10-6 10-6"/><path d="M12 15v4M6 13.4l-2 3M18 13.4l2 3"/></g>
      <g class="eye-open" opacity="0"><circle cx="12" cy="12" r="3"/><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7z"/></g>
    </svg>
  </button>`;
}

const SHORT = 80;   // letters of the first step that show before "View more"
const shorten = text => text.length > SHORT ? `${text.slice(0, SHORT).replace(/[\s.,;:]+\S*$/, "")}…` : text;

function guideHTML(ex) {
  const animation = ex.media_url || ex.animation;
  const steps = ex.instructions || [];
  return (animation ? `<div class="ex-preview-media">${demoImage(animation, `How to do ${ex.name}`)}</div>` : "")
    + (steps.length ? `<p class="guide-short">${esc(shorten(steps[0]))}</p><ol hidden>${steps.map(step => `<li>${esc(step)}</li>`).join("")}</ol>` : "")
    + (steps.length > 1 || steps[0]?.length > SHORT ? `<button type="button" class="guide-more" aria-expanded="false" onclick="toggleSteps(this)">View more</button>` : "");
}

// The steps start as the beginning of the first one; "View more" shows them all
function toggleSteps(button) {
  const all = button.previousElementSibling;
  const short = !all.hidden;
  all.hidden = short;
  all.previousElementSibling.hidden = !short;
  button.setAttribute("aria-expanded", !short);
  button.textContent = short ? "View more" : "View less";
}

// Slides the exercise open or closed while the eye does the same. A second tap on the way turns it around.
function toggleGuide(guide, eye, ex) {
  const open = eye.getAttribute("aria-expanded") !== "true";
  const from = guide.hidden ? 0 : guide.offsetHeight;
  guide.getAnimations().forEach(a => a.cancel());
  eye.setAttribute("aria-expanded", open);
  if (open) {
    guide.innerHTML = guideHTML(ex);
    guide.hidden = false;
  }
  const close = () => { guide.hidden = true; guide.innerHTML = ""; };
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return open || close();
  const size = (height, opacity) => ({ height: `${height}px`, opacity, overflow: "hidden" });
  guide.animate([size(from, open ? 0 : 1), size(open ? guide.offsetHeight : 0, open ? 1 : 0)], { duration: 280, easing: "ease" })
    .onfinish = () => { if (!open) close(); };
}

function setText(s) {
  if (s.minutes) {
    const seconds = Math.round(s.minutes * 60);
    const time = [[Math.floor(seconds / 60), "min"], [seconds % 60, "sec"]];
    return time.filter(([n]) => n).map(part => part.join(" ")).join(" ");
  }
  return `${s.reps}${s.reps_max > s.reps ? `–${s.reps_max}` : ""} reps${s.weight_value ? ` · ${s.weight_value} ${s.weight_unit || "kg"}` : ""}`;
}

// "3 × 12 reps · 20 kg", or each set when they differ
function setsText(sets) {
  const each = sets.map(setText);
  return each.length > 1 && new Set(each).size === 1 ? `${each.length} × ${each[0]}` : each.join(", ");
}

const NEW_WORKOUT = "new";
let onAddSets = null;

// Puts the form away. Call it before redrawing a list the form may be in.
function closeSets() {
  byId("set-form-home").append(byId("set-form"));
}

// Opens the form inside `place`, under the exercise; a second tap closes it. `workouts` is left out in the builder, where the workout is already known.
// `onAdd(sets, workout)` saves; if it fails the form stays open.
function askSets(place, ex, onAdd, workouts) {
  const form = byId("set-form");
  if (form.querySelector("[type=submit]").disabled) return;   // still saving
  if (form.parentElement === place) return closeSets();
  form.reset();
  form.elements.mode.value = ex.timed ? "time" : "reps";
  form.setAttribute("aria-label", `Add ${ex.name}`);
  byId("set-form-error").textContent = "";
  onAddSets = onAdd;

  byId("set-form-where").hidden = !workouts;
  if (workouts) {
    const select = form.elements.workout;
    const has = w => w.exercises.some(e => e.name === ex.name);
    select.innerHTML = workouts.map(w =>
      `<option value="${w.id}"${has(w) ? " disabled" : ""}>${esc(w.name)}${has(w) ? " (already added)" : ""}</option>`
    ).join("") + `<option value="${NEW_WORKOUT}">+ New workout</option>`;
    const free = workouts.filter(w => !has(w));
    const last = localStorage.getItem("lastWorkout");
    select.value = (free.find(w => String(w.id) === last) || free[0])?.id ?? NEW_WORKOUT;
    const today = (new Date().getDay() + 6) % 7;
    form.querySelectorAll("[name=day]").forEach((day, i) => { day.checked = i === today; });
  }
  showSetFields();
  place.append(form);
  form.scrollIntoView({ block: "nearest", behavior: "smooth" });
}

function showSetFields() {
  const form = byId("set-form");
  const timed = form.elements.mode.value === "time";
  form.querySelectorAll("[data-mode]").forEach(el => { el.hidden = (el.dataset.mode === "time") !== timed; });
  byId("set-form-new").hidden = byId("set-form-where").hidden || form.elements.workout.value !== NEW_WORKOUT;
}

function readSets(form) {
  const number = name => Math.max(0, parseFloat(form.elements[name].value) || 0);
  const timed = form.elements.mode.value === "time";
  const set = timed
    ? { reps: 0, reps_max: 0, minutes: number("min") + number("sec") / 60, weight_value: 0, weight_unit: "kg" }
    : { reps: Math.round(number("reps")), reps_max: Math.round(number("repsMax")), minutes: 0, weight_value: number("kg"), weight_unit: "kg" };
  if (timed && !set.minutes) throw new Error("Choose a time first.");
  if (!timed && !set.reps) throw new Error("Choose the reps first.");
  if (set.reps_max <= set.reps) set.reps_max = 0;
  const count = Math.min(20, Math.max(1, Math.round(number("sets"))));
  return Array.from({ length: count }, () => ({ ...set }));
}

function readWorkout(form) {
  if (byId("set-form-where").hidden) return null;
  if (form.elements.workout.value !== NEW_WORKOUT) return { id: Number(form.elements.workout.value) };
  const days = [...form.querySelectorAll("[name=day]:checked")].map(day => day.value);
  if (!days.length) throw new Error("Choose at least one day.");
  return { name: form.elements.workoutName.value.trim() || "My workout", days };
}

document.addEventListener("DOMContentLoaded", () => {
  const form = byId("set-form");
  if (!form) return;
  form.addEventListener("change", showSetFields);

  form.addEventListener("click", e => {
    if (e.target.closest("[data-close]")) closeSets();
    const step = e.target.closest("[data-step]");
    if (!step) return;
    const input = step.parentElement.querySelector("input");
    const value = (parseFloat(input.value) || 0) + Number(step.dataset.step);
    input.value = Math.min(Number(input.max), Math.max(Number(input.min), value));
  });

  form.addEventListener("submit", e => {
    e.preventDefault();
    submitOpenSets();
  });
});

// Adds what is in the form. True when it was added, or when no form was open.
async function submitOpenSets() {
  const form = byId("set-form");
  if (form.parentElement.id === "set-form-home") return true;
  const button = form.querySelector("[type=submit]");
  if (button.disabled) return false;   // already saving
  const error = byId("set-form-error");
  error.textContent = "";
  let sets, workout;
  try {
    sets = readSets(form);
    workout = readWorkout(form);
  } catch (err) {
    error.textContent = err.message;
    form.scrollIntoView({ block: "nearest" });
    return false;
  }
  let saved = false;
  button.disabled = true;
  try {
    await onAddSets(sets, workout);
    saved = true;
  } catch {
    error.textContent = "Could not add it. Please try again.";
  } finally {
    button.disabled = false;
  }
  if (saved) closeSets();
  return saved;
}
