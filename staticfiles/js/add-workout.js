let exercises = [];
let results = [];   // what the search found
let workoutId = null;

async function searchExercises(q) {
  if (!q.trim()) return;

  const res = await fetch(`/api/exercises/search/?q=${encodeURIComponent(q)}`);
  const data = await res.json();

  renderSearchResults(data.items || []);
}

function renderSearchResults(items) {
  const container = document.getElementById("exercise-results");
  closeSets();

  if (!items.length) {
    container.innerHTML = `<p style="color:var(--muted);font-size:.85rem;padding:.5rem 0;">No results found.</p>`;
    return;
  }

  container.innerHTML = `<ul class="ex-result-list">${items.map((ex, i) => `
    <li class="ex-result-item">
      <div class="ex-result-text">
        <span class="ex-result-name">${esc(ex.name)}</span>
        <span class="added-note" data-name="${esc(ex.name)}"></span>
      </div>
      <div class="ex-result-actions">
        ${eyeButton(ex, `toggleResult(${i}, this)`)}
        <button type="button" class="ex-add-btn" onclick="addExercise(${i})">Add</button>
      </div>
      <div class="exercise-guide" id="preview-${i}" hidden></div>
      <div class="ex-result-form" id="form-${i}"></div>
    </li>
  `).join("")}</ul>`;

  results = items;
  showAdded();
}

function toggleResult(i, eye) {
  toggleGuide(document.getElementById(`preview-${i}`), eye, results[i]);
}

function addExercise(index) {
  const ex = results[index];
  askSets(document.getElementById(`form-${index}`), ex, sets => {
    exercises.push({
      api_id: ex.id,
      name: ex.name,
      category: ex.category,
      equipment: ex.equipment,
      target: ex.target,
      media_url: ex.animation,
      instructions: ex.instructions,
      timed: ex.timed,
      sets
    });
    renderSelectedExercises();
    // The list above grew: stay at the exercise just added
    setTimeout(() => byId(`form-${index}`)?.parentElement.scrollIntoView({ block: "nearest" }));
  });
}

// The sets under each exercise, in the workout and in the search results
function showAdded() {
  document.querySelectorAll("#selected-exercises .added-note").forEach(note => {
    note.textContent = setsText(exercises[note.dataset.sets].sets) || "No sets yet";
  });
  document.querySelectorAll("#exercise-results .added-note").forEach(note => {
    const added = exercises.filter(ex => ex.name === note.dataset.name);
    note.textContent = added.length
      ? `✓ Added${added[0].sets.length ? ` · ${setsText(added[0].sets)}` : ""}` : "";
  });
}

function setInput(i, si, field, value, unit) {
  return `<input type="number" inputmode="decimal" min="0" step="any" value="${value}" aria-label="${unit}"
    onchange="updateSet(${i}, ${si}, '${field}', this)"><span>${unit}</span>`;
}

function setInputs(s, i, si) {
  if (!s.minutes && !s.timed) {
    return setInput(i, si, "reps", s.reps, "to") + setInput(i, si, "reps_max", s.reps_max || s.reps, "reps") + setInput(i, si, "weight_value", s.weight_value, esc(s.weight_unit || "kg"));
  }
  s.timed = true;   // stays a timed set while its time is being changed
  const seconds = Math.round(s.minutes * 60);
  return setInput(i, si, "min", Math.floor(seconds / 60), "min") + setInput(i, si, "sec", seconds % 60, "sec");
}

function renderSelectedExercises() {
  const ul = document.getElementById("selected-exercises");

  byId("workout-exercises").hidden = !exercises.length;
  ul.innerHTML = exercises.map((ex, i) => `
    <li class="exercise-item">
      <div class="exercise-header">
        <div class="ex-result-text">
          <strong>${esc(ex.name)}</strong>
          <span class="added-note" data-sets="${i}"></span>
        </div>
        <div class="exercise-actions">
          ${eyeButton(ex, `toggleAdded(${i}, this)`, ex.seen)}
          <button type="button" class="remove-ex-btn" aria-label="Remove ${esc(ex.name)}" onclick="removeExercise(${i})">✕</button>
        </div>
      </div>
      <ul class="exercise-sets">
        ${ex.sets.map((s, si) => `
          <li>
            ${setInputs(s, i, si)}
            <button type="button" aria-label="Remove set" onclick="removeSet(${i}, ${si})">✕</button>
          </li>
        `).join("")}
      </ul>
      <button type="button" class="add-set-btn" onclick="addSet(${i})">Add set</button>
      <button type="button" class="guide-more" aria-label="${isTimed(ex) ? "Use reps" : "Use timer"} for ${esc(ex.name)}" onclick="switchTimer(${i})">${isTimed(ex) ? "Use reps" : "Use timer"}</button>
      <div class="exercise-guide"${ex.seen ? "" : " hidden"}>${ex.seen ? guideHTML(ex) : ""}</div>
    </li>
  `).join("");
  showAdded();
}

function toggleAdded(i, eye) {
  exercises[i].seen = !exercises[i].seen;   // stays open while the sets are changed
  toggleGuide(eye.closest(".exercise-item").querySelector(".exercise-guide"), eye, exercises[i]);
}

const REPS_SET = { reps: 12, reps_max: 0, minutes: 0, weight_value: 0, weight_unit: "kg" };
const TIMED_SET = { reps: 0, reps_max: 0, minutes: 0.5, weight_value: 0, weight_unit: "kg", timed: true };

// Holds like a plank are timed; an exercise with sets goes by what they are
const isTimed = ex => ex.sets.length ? ex.sets.some(s => s.minutes || s.timed) : Boolean(ex.timed);

// Between reps and a timer. What was there before comes back when it is switched again.
function switchTimer(i) {
  const ex = exercises[i], timed = !isTimed(ex);
  ex.timed = timed;
  ex.sets = ex.sets.map(s => s.other || { ...(timed ? TIMED_SET : REPS_SET), other: s });
  renderSelectedExercises();
}

// A new set starts as a copy of the last one
function addSet(i) {
  const sets = exercises[i].sets;
  sets.push(sets.length ? { ...sets[sets.length - 1] } : { ...(exercises[i].timed ? TIMED_SET : REPS_SET) });
  renderSelectedExercises();
}

function updateSet(exIndex, setIndex, field, input) {
  const set = exercises[exIndex].sets[setIndex];
  const number = Math.min(field === "sec" ? 59 : 1000, Math.max(0, parseFloat(input.value) || 0));
  input.value = number;
  const seconds = Math.round((set.minutes || 0) * 60);
  if (field === "min") set.minutes = number + (seconds % 60) / 60;
  else if (field === "sec") set.minutes = Math.floor(seconds / 60) + number / 60;
  else set[field] = number;
  showAdded();
}

function removeSet(exIndex, setIndex) {
  exercises[exIndex].sets.splice(setIndex, 1);
  renderSelectedExercises();
}

function removeExercise(index) {
  exercises.splice(index, 1);
  renderSelectedExercises();
}


// ── Unsaved changes, kept until the workout is saved ──────────
let savedAs = null;   // the workout as it was loaded

const builderState = () => ({
  name: byId("workout-name").value,
  days: [...document.querySelectorAll(".day-btn.active")].map(b => b.dataset.day),
  exercises: exercises.map(({ seen, ...ex }) => ex),
});
// Only what the user can change
const builderKey = s => JSON.stringify([s.name, s.days, s.exercises.map(ex =>
  [ex.name, ex.sets.map(x => [x.reps || 0, x.reps_max || 0, x.minutes || 0, x.weight_value || 0])])]);

function keepChanges() {
  savedAs = builderKey(builderState());
  const kept = Keep.draft("workout");
  // When it was saved from somewhere else meanwhile, the saved one counts
  if (kept?.savedAs === savedAs) {
    byId("workout-name").value = kept.name;
    document.querySelectorAll(".day-btn").forEach(b => b.classList.toggle("active", kept.days.includes(b.dataset.day)));
    exercises = kept.exercises;
    byId("kept-note").hidden = false;
  }
  Keep.watch("workout", () => {
    const now = builderState();
    return builderKey(now) === savedAs ? null : { ...now, savedAs };
  });
}

async function loadWorkout(id) {
  try {
    const res = await fetch(`/api/workouts/get/${id}/`, { cache: "no-store" });
    if (!res.ok) throw new Error(res.status);
    const data = await res.json();

    document.getElementById("workout-name").value = data.name;

    document.querySelectorAll(".day-btn").forEach(btn => {
      if (data.days.includes(btn.dataset.day)) {
        btn.classList.add("active");
      }
    });

    exercises = data.exercises.map(ex => ({
      api_id: ex.api_id,
      name: ex.name,
      category: ex.category,
      equipment: ex.equipment,
      target: ex.target,
      media_url: ex.media_url,
      instructions: ex.instructions,
      timed: ex.timed,
      sets: ex.sets || []
    }));

    keepChanges();
    renderSelectedExercises();

  } catch (err) {
    console.error("Failed to load workout:", err);
    document.getElementById("save-workout-btn").disabled = true;   // saving now would empty it
    document.getElementById("selected-exercises").innerHTML = "<li>Could not load this workout. Please refresh the page.</li>";
  }
}

document.addEventListener("DOMContentLoaded", () => {

  const params = new URLSearchParams(window.location.search);
  workoutId = params.get("id");

  if (workoutId) {
    byId("builder-title").textContent = "Edit Workout";
    loadWorkout(workoutId);
    // Back button: exercises may have been added from the library meanwhile, and saving old ones would lose them
    window.addEventListener("pageshow", e => { if (e.persisted) location.reload(); });
  } else {
    keepChanges();
    renderSelectedExercises();
  }
  byId("kept-discard").addEventListener("click", () => {
    Keep.finish();
    location.reload();
  });

  document.querySelectorAll(".day-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      btn.classList.toggle("active");
    });
  });

  let searchTimeout;
  document.getElementById("exercise-search")
    ?.addEventListener("input", e => {
      clearTimeout(searchTimeout);
      searchTimeout = setTimeout(() => {
        searchExercises(e.target.value);
      }, 400);
    });

  document.getElementById("save-workout-btn")
    ?.addEventListener("click", async () => {

      const name = document.getElementById("workout-name").value.trim();
      const days = [...document.querySelectorAll(".day-btn.active")]
        .map(b => b.dataset.day);

      if (!name || !days.length) {
        alert("Workout name and days required");
        return;
      }
      // Sets chosen under an exercise count too, even without tapping "Add to workout"
      if (!await submitOpenSets()) return;

      const url = workoutId
        ? `/api/workouts/update/${workoutId}/`
        : `/api/workouts/save/`;

      try {
        await jsonPost(url, { name, days, exercises: exercises.map(ex => ({ ...ex, sets: ex.sets.map(({ other, ...s }) => s) })) });
      } catch {
        alert("Could not save. Please try again.");
        return;
      }

      Keep.finish();
      window.location.href = "/log-workout/";
    });

});
