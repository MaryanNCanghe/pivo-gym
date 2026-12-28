const SEARCH_URL = "/api/exercises/search/";
const PAGE_SIZE = 50;

let exercises = [];   // everything on the page so far
let filters = new URLSearchParams();
let page = 0;
let request = 0;      // a newer search makes older answers useless
let onlyAdded = "";
let workouts = [];    // the user's workouts, to show where an exercise was added
let loaded = null;    // the first load of the workouts

const tags = (values, cls = "") => [...new Set(values.filter(Boolean))]
  .map(v => `<span${cls && ` class="${cls}"`}>${esc(v)}</span>`).join("");

document.addEventListener("DOMContentLoaded", () => {
  const form = byId("exercise-search-form");
  form.addEventListener("submit", e => {
    e.preventDefault();
    filters = new URLSearchParams(new FormData(form));
    startList();
    keepList();
  });
  byId("exercise-more").addEventListener("click", () => loadPage().then(keepList));

  const results = byId("exercise-results");
  results.addEventListener("click", e => {
    const card = e.target.closest(".exercise-card");
    if (!card || e.target.closest("#set-form")) return;
    const ex = exercises[card.dataset.index];
    if (e.target.closest(".card-add")) addToWorkout(ex, card.querySelector(".card-form"));
    else openExercise(ex);
  });
  // No photo is better than a broken one. "error" does not bubble, so catch it on the way down
  results.addEventListener("error", e => e.target.closest(".exercise-media")?.remove(), true);

  byId("close-exercise").addEventListener("click", closeModal);
  byId("exercise-modal").addEventListener("click", e => {
    if (e.target === e.currentTarget) closeModal();
  });
  byId("exercise-full").addEventListener("click", e => {
    if (e.target.closest(".modal-add")) addToWorkout(openedExercise, byId("modal-form"));
  });

  const tabs = document.querySelectorAll(".list-tabs button");
  const showTab = () => tabs.forEach(t => {
    t.classList.toggle("active", t.dataset.added === onlyAdded);
    t.setAttribute("aria-pressed", t.dataset.added === onlyAdded);
  });
  tabs.forEach(tab => tab.addEventListener("click", () => {
    onlyAdded = tab.dataset.added;
    showTab();
    startList();
    keepList();
  }));

  loaded = loadWorkouts().catch(() => {});
  openKeptList(form, showTab);
});

const keepList = () => Keep.set("list", { filters: filters.toString(), onlyAdded, pages: Math.max(1, page) });

// The search, the tab and as many exercises as before
async function openKeptList(form, showTab) {
  const kept = Keep.get("list");
  if (kept) {
    filters = new URLSearchParams(kept.filters);
    filters.forEach((value, name) => { if (form.elements[name]) form.elements[name].value = value; });
    onlyAdded = kept.onlyAdded;
    showTab();
  }
  await startList();
  const mine = request;
  while (kept && page && page < kept.pages && request - mine < kept.pages && !byId("exercise-more").hidden) {
    const before = page;
    await loadPage();
    if (page === before) break;   // no connection, or the user searched for something else
  }
}

// Coming back with the browser's Back button: the workouts may have changed
window.addEventListener("pageshow", e => { if (e.persisted) loadWorkouts().catch(() => {}); });

async function loadWorkouts() {
  const res = await fetch("/api/workouts/list/", { cache: "no-store" });
  if (!res.ok) throw new Error(res.status);
  workouts = (await res.json()).workouts;
  showAdded();
}

// [{workout, sets}] for every workout that has this exercise
const addedTo = ex => workouts.flatMap(w => w.exercises.filter(e => e.name === ex.name).map(e => ({ workout: w, sets: e.sets })));

const addedNotes = ex => addedTo(ex).map(({ workout, sets }) =>
  `<span class="added-note">✓ Added to ${esc(workout.name)}${sets.length ? ` · ${esc(setsText(sets))}` : ""}</span>`).join("");

function showAdded() {
  document.querySelectorAll(".exercise-card").forEach(card => {
    card.querySelector(".card-added").innerHTML = addedNotes(exercises[card.dataset.index]);
  });
  const inModal = byId("modal-added");
  if (inModal) inModal.innerHTML = modalAdded(openedExercise);
}

async function addToWorkout(ex, place) {
  await loaded;
  askSets(place, ex, async (sets, workout) => {
    const exercise = {
      api_id: ex.id, name: ex.name, category: ex.category, target: ex.target,
      equipment: ex.equipment, media_url: ex.animation, sets,
    };
    const saved = workout.id
      ? await jsonPost(`/api/workouts/add/${workout.id}/`, exercise)
      : await jsonPost("/api/workouts/save/", { ...workout, exercises: [exercise] });
    localStorage.setItem("lastWorkout", saved.id);
    await loadWorkouts().catch(() => {});   // it is saved, even if this fails
  }, workouts);
}

function startList() {
  closeSets();
  exercises = [];
  page = 0;
  byId("exercise-count").textContent = "";
  byId("exercise-results").innerHTML = "<p>Loading…</p>";
  byId("exercise-more").hidden = true;
  return loadPage();
}

async function loadPage() {
  const mine = ++request;
  const more = byId("exercise-more");
  const results = byId("exercise-results");
  more.disabled = true;
  try {
    const params = new URLSearchParams(filters);
    if (onlyAdded) params.set("added", 1);
    params.set("limit", PAGE_SIZE);
    params.set("page", page + 1);
    const res = await fetch(`${SEARCH_URL}?${params}`);
    if (!res.ok) throw new Error(res.status);
    const data = await res.json();
    if (mine !== request) return;

    if (!page) {
      results.innerHTML = data.items.length ? '<div class="exercise-grid"></div>'
        : `<p class="text-muted-pivo">${data.seeded === false
            ? "Exercise library is loading. Check back in a minute."
            : onlyAdded && ![...filters.values()].some(Boolean) ? "Nothing added yet. Tap “Add” on an exercise to start."
            : "No exercises found."}</p>`;
    }
    page++;
    const first = exercises.length;
    exercises.push(...data.items);
    results.querySelector(".exercise-grid")?.insertAdjacentHTML("beforeend",
      data.items.map((ex, i) => cardHTML(ex, first + i)).join(""));
    const total = data.total || 0;
    byId("exercise-count").textContent = total ? `Showing ${exercises.length} of ${total} exercises` : "";
    more.textContent = "Load more";
    more.hidden = !data.items.length || exercises.length >= total;
  } catch {
    if (mine !== request) return;
    if (page) more.textContent = "Could not load. Try again";
    else results.innerHTML = "<p>Failed to load exercises.</p>";
  } finally {
    if (mine === request) more.disabled = false;
  }
}

function cardHTML(ex, index) {
  return `
    <div class="exercise-card" data-index="${index}">
      ${ex.still ? `<div class="exercise-media"><img src="${esc(ex.still)}" alt="${esc(ex.name)}" loading="lazy"></div>` : ""}
      <div class="card-body">
        <h6>${esc(ex.name)}</h6>
        <div class="exercise-tags">${tags([ex.target || ex.category, ex.equipment])}</div>
        <button type="button" class="card-add" aria-label="Add ${esc(ex.name)} to a workout">+ Add</button>
        <div class="card-form"></div>
        <div class="card-added">${addedNotes(ex)}</div>
      </div>
    </div>`;
}

let openedExercise = null;

const modalAdded = ex => addedTo(ex).map(({ workout, sets }) => `
  <div class="modal-added-row">
    <span class="added-note">✓ Added to ${esc(workout.name)}${sets.length ? `<br>${esc(setsText(sets))}` : ""}</span>
    <a href="/add-workout/?id=${workout.id}">Edit</a>
  </div>`).join("");

function openExercise(ex) {
  openedExercise = ex;
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const src = still ? ex.still : ex.animation;
  const steps = ex.instructions || [];

  byId("exercise-full").innerHTML = `
    <h5 class="ex-modal-title">${esc(ex.name)}</h5>
    <div class="ex-modal-badges">${tags([ex.target || ex.category, ex.equipment, ex.level], "badge")}</div>
    ${src ? `<div id="exercise-demo">
      ${still ? "" : '<div class="ex-demo-label">3D Demo</div>'}
      <div class="ex-demo-media"><img src="${esc(src)}" class="ex-modal-media" loading="lazy" alt="How to do ${esc(ex.name)}"></div>
    </div>` : ""}
    <div id="modal-added">${modalAdded(ex)}</div>
    <button type="button" class="btn-primary-min modal-add">+ Add to workout</button>
    <div id="modal-form"></div>
    ${steps.length ? `<div class="ex-steps-label">How to do it</div>
      <ol class="ex-steps-list">${steps.map(s => `<li>${esc(s)}</li>`).join("")}</ol>` : ""}`;
  const demo = byId("exercise-demo");
  demo?.querySelector("img").addEventListener("error", () => demo.remove());
  byId("exercise-modal").classList.remove("hidden");
}

function closeModal() {
  if (byId("modal-form")?.contains(byId("set-form"))) closeSets();
  byId("exercise-modal").classList.add("hidden");
  byId("exercise-full").innerHTML = "";   // stops the animation
}
