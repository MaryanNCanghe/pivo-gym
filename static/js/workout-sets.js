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
    <svg width="18" height="18" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7z"/></svg>
  </button>`;
}

function guideHTML(ex) {
  const animation = ex.media_url || ex.animation;
  const steps = ex.instructions || [];
  return (animation ? `<div class="ex-preview-media">${demoImage(animation, `How to do ${ex.name}`)}</div>` : "")
    + (steps.length ? `<ol>${steps.map(step => `<li>${esc(step)}</li>`).join("")}</ol>` : "");
}

function toggleGuide(guide, eye, ex) {
  guide.hidden = !guide.hidden;
  guide.innerHTML = guide.hidden ? "" : guideHTML(ex);
  eye.setAttribute("aria-expanded", !guide.hidden);
}

function setText(s) {
  if (s.minutes) {
    const seconds = Math.round(s.minutes * 60);
    const time = [[Math.floor(seconds / 60), "min"], [seconds % 60, "sec"]];
    return time.filter(([n]) => n).map(part => part.join(" ")).join(" ");
  }
  return `${s.reps} reps${s.weight_value ? ` · ${s.weight_value} ${s.weight_unit || "kg"}` : ""}`;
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
    ? { reps: 0, minutes: number("min") + number("sec") / 60, weight_value: 0, weight_unit: "kg" }
    : { reps: Math.round(number("reps")), minutes: 0, weight_value: number("kg"), weight_unit: "kg" };
  if (timed && !set.minutes) throw new Error("Choose a time first.");
  if (!timed && !set.reps) throw new Error("Choose the reps first.");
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
