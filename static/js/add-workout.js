// People who turned on reduced motion get the still image
function demoImage(animation, name) {
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const src = still ? animation.replace("/small/", "/still/").replace(".webp", ".png") : animation;
  return `<img src="${src}" alt="${esc(name)}" loading="lazy" onerror="this.remove()">`;
}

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
        <button type="button" class="ex-preview-btn" onclick="togglePreview(${i})" aria-label="Preview ${esc(ex.name)}">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7z"/></svg>
        </button>
        <button type="button" class="ex-add-btn" onclick="addExercise(${i})">Add</button>
      </div>
      <div class="ex-result-form" id="form-${i}"></div>
    </li>
    <li class="ex-preview-row hidden" id="preview-${i}">
      <div class="ex-preview-media">${ex.animation ? demoImage(ex.animation, ex.name) : '<span style="color:var(--muted);font-size:.8rem;">No preview</span>'}</div>
      <div class="ex-preview-tags">
        ${[...new Set([ex.category, ex.target, ex.equipment].filter(Boolean))].map(t => `<span>${esc(t)}</span>`).join("")}
      </div>
    </li>
  `).join("")}</ul>`;

  results = items;
  showAdded();
}

function togglePreview(index) {
  document.getElementById(`preview-${index}`)?.classList.toggle("hidden");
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
    return setInput(i, si, "reps", s.reps, "reps") + setInput(i, si, "weight_value", s.weight_value, esc(s.weight_unit || "kg"));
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
          <button type="button" aria-expanded="${Boolean(ex.open)}" onclick="toggleSets(${i})">${ex.open ? "Done" : "Edit"}</button>
          <button type="button" class="remove-ex-btn" aria-label="Remove ${esc(ex.name)}" onclick="removeExercise(${i})">✕</button>
        </div>
      </div>
      ${ex.open ? `
      <ul class="exercise-sets">
        ${ex.sets.map((s, si) => `
          <li>
            ${setInputs(s, i, si)}
            <button type="button" aria-label="Remove set" onclick="removeSet(${i}, ${si})">✕</button>
          </li>
        `).join("")}
      </ul>
      <button type="button" class="add-set-btn" onclick="addSet(${i})">Add set</button>
      ${ex.media_url ? `<button type="button" class="set-form-cancel" onclick="openMedia('${ex.media_url}')">Preview</button>` : ""}` : ""}
    </li>
  `).join("");
  showAdded();
}

function toggleSets(i) {
  exercises[i].open = !exercises[i].open;
  renderSelectedExercises();
}

// A new set starts as a copy of the last one
function addSet(i) {
  const sets = exercises[i].sets;
  sets.push(sets.length ? { ...sets[sets.length - 1] } : { reps: 12, minutes: 0, weight_value: 0, weight_unit: "kg" });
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


function renderMedia(url) {
  return url
    ? demoImage(url, "Exercise preview")
    : "<p>No preview available.</p>";
}

function openMedia(url) {
  document.getElementById("media-container").innerHTML = renderMedia(url);
  document.getElementById("media-modal").classList.remove("hidden");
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
      sets: ex.sets || []
    }));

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
    loadWorkout(workoutId);
    // Back button: exercises may have been added from the library meanwhile, and saving old ones would lose them
    window.addEventListener("pageshow", e => { if (e.persisted) location.reload(); });
  } else {
    renderSelectedExercises();
  }

  document.querySelectorAll(".day-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      btn.classList.toggle("active");
    });
  });

  document.getElementById("close-media")
    ?.addEventListener("click", () => {
      document.getElementById("media-modal").classList.add("hidden");
    });

  document.querySelector(".media-backdrop")
    ?.addEventListener("click", () => {
      document.getElementById("media-modal").classList.add("hidden");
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
        await jsonPost(url, { name, days, exercises });
      } catch {
        alert("Could not save. Please try again.");
        return;
      }

      window.location.href = "/log-workout/";
    });

});
