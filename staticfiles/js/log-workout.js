document.addEventListener("DOMContentLoaded", async () => {

  console.log("✅ log-workout.js running");

  const container = document.getElementById("workout-list");
  if (!container) return;

  container.innerHTML = `<p>Loading workouts...</p>`;

  try {
    const res = await fetch("/api/workouts/list/");
    const data = await res.json();

    if (!data.workouts || !data.workouts.length) {
      container.innerHTML = `<p>No workouts yet. <a href="/add-workout/">Create your first one</a></p>`;
      return;
    }

    container.innerHTML = data.workouts.map(w => `
      <div class="workout-card">

        <div class="workout-top">

          <div class="workout-info">
            <h4>${esc(w.name)}</h4>
            <span>Days: ${esc(w.days.join(", "))}</span>
          </div>

          <div class="workout-actions">

            <button class="btn-view"
              onclick="toggleWorkout(${w.id}, this)">
              View
            </button>

            <a href="/add-workout/?id=${w.id}" class="btn-outline-min workout-edit" onclick="editWorkout(event, ${w.id})">
              Edit
            </a>

            <button class="btn-delete"
              onclick="deleteWorkout(${w.id})">
              Delete
            </button>

          </div>

        </div>

        <div id="workout-expand-${w.id}" class="workout-expand"></div>

      </div>
    `).join("");

  } catch (err) {
    console.error(err);
    container.innerHTML = `Failed to load workouts.`;
  }
});

const opened = {};   // workout id -> its exercises

function toggleRow(id, i, eye) {
  toggleGuide(eye.closest(".exercise-row").querySelector(".exercise-guide"), eye, opened[id][i]);
}

const liftText = l => `${l.kg ? `${l.kg} kg × ` : ""}${l.reps} reps`;
const liftDay = l => new Date(`${l.date}T12:00`).toLocaleDateString("en", { month: "short", day: "numeric" });

// What was lifted last time, and two inputs for today that wait for "Edit".
// The grey numbers are last time's: they are used when only one of the two is filled in.
function liftsHTML(ex) {
  const plan = ex.sets.find(s => !s.minutes);
  if (!plan) return "";   // only timed sets
  const [last, ...older] = ex.lifts;
  const top = plan.reps_max || plan.reps;
  const input = (name, mode, grey) =>
    `<input data-lift="${name}" type="number" inputmode="${mode}" step="any" min="0" max="1000" placeholder="${grey}" aria-label="${name} for ${esc(ex.name)}"><span>${name}</span>`;
  return `
    ${last ? `<p class="lift-last">Last time: <strong>${liftText(last)}</strong> (${liftDay(last)})
      ${last.kg && last.reps >= top ? `<span class="lift-up">Ready for more weight</span>` : ""}</p>` : ""}
    <div class="lift-today">
      <div class="lift-form">${input("kg", "decimal", last ? last.kg : plan.weight_value)}${input("reps", "numeric", last ? last.reps : plan.reps)}</div>
      <p class="lift-error" role="alert"></p>
      ${older.length ? `<ul class="lift-older">${older.map(l => `<li>${liftDay(l)}: ${liftText(l)}</li>`).join("")}</ul>` : ""}
    </div>`;
}

// Edit on a closed workout opens the builder. On an open one it opens the weights, and is then Save.
function editWorkout(e, id) {
  const card = e.currentTarget.closest(".workout-card");
  if (!card.querySelector(".lift-today")) return;   // closed, or nothing to lift: follow the link
  e.preventDefault();
  if (card.classList.contains("editing-lifts")) saveLifts(card, id);
  else setEditing(card, true);
}

function setEditing(card, on) {
  card.classList.toggle("editing-lifts", on);
  card.querySelector(".workout-edit").textContent = on ? "Save" : "Edit";
}

// Saves the exercises that were filled in, then closes the inputs; the others stay as they are
async function saveLifts(card, id) {
  if (card.classList.contains("saving-lifts")) return;
  const filled = [...card.querySelectorAll(".lifts")].map((box, i) => {
    const [kg, reps] = box.querySelectorAll("input");
    return { box, i, kg, reps };
  }).filter(({ kg, reps }) => kg && (kg.value || reps.value || kg.validity.badInput || reps.validity.badInput));
  card.classList.add("saving-lifts");
  let failed = 0;
  for (const { box, i, kg, reps } of filled) {
    const ex = opened[id][i];
    const error = box.querySelector(".lift-error");
    error.textContent = "";
    try {
      if (kg.validity.badInput || reps.validity.badInput) throw new Error("Please enter valid numbers.");
      const res = await fetch("/api/lifts/", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-CSRFToken": getCSRFToken() },
        body: JSON.stringify({ name: ex.name, kg: kg.value || kg.placeholder, reps: reps.value || reps.placeholder }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not save. Please try again.");
      ex.lifts = data.lifts;
      box.innerHTML = liftsHTML(ex);
    } catch (err) {
      failed++;
      error.textContent = err instanceof TypeError ? "Could not save. Please try again." : err.message;
    }
  }
  card.classList.remove("saving-lifts");
  if (failed) return;   // stays open at the ones to correct
  setEditing(card, false);
}

async function toggleWorkout(id, btn) {

  const el = document.getElementById(`workout-expand-${id}`);

  if (el.classList.contains("open")) {
    setEditing(el.closest(".workout-card"), false);
    el.classList.remove("open");
    el.innerHTML = "";
    btn.textContent = "View";
    return;
  }

  btn.textContent = "Hide";
  el.classList.add("open");
  el.innerHTML = "Loading...";

  try {
    const res = await fetch(`/api/workouts/get/${id}/`);
    const data = await res.json();
    opened[id] = data.exercises;

    el.innerHTML = `
      <div class="workout-details">

        <p class="lift-label">What did you lift today? Fill in what you did.</p>

        ${data.exercises.map((ex, i) => `
          <div class="exercise-row">

            <div class="exercise-row-head">
              <strong>${esc(ex.name)}</strong>
              ${eyeButton(ex, `toggleRow(${id}, ${i}, this)`)}
            </div>

            <div class="exercise-sets-view">
              ${(ex.sets || []).map(s => `
                <span class="set-pill">
                  ${esc(setText(s))}
                </span>
              `).join("")}
            </div>

            <div class="lifts">${liftsHTML(ex)}</div>

            <div class="exercise-guide" hidden></div>

          </div>
        `).join("")}

      </div>
    `;

  } catch (err) {
    console.error(err);
    el.innerHTML = "Failed to load workout.";
  }
}

async function deleteWorkout(id) {
  if (!confirm("Delete this workout?")) return;

  await fetch(`/api/workouts/delete/${id}/`, {
    method: "POST",
    headers: {
      "X-CSRFToken": getCSRFToken()
    }
  });

  window.location.reload();
}

function getCSRFToken() {
  return document.cookie
    .split("; ")
    .find(row => row.startsWith("csrftoken="))
    ?.split("=")[1];
}
