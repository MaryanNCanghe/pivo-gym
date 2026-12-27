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

            <a href="/add-workout/?id=${w.id}" class="btn-outline-min">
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

// What was lifted last time, and a small form for today
function liftsHTML(ex, id, i) {
  const plan = ex.sets.find(s => !s.minutes);
  if (!plan) return "";   // only timed sets
  const [last, ...older] = ex.lifts;
  const top = plan.reps_max || plan.reps;
  return `
    <p class="lift-last">${last ? `Last: <strong>${liftText(last)}</strong> (${liftDay(last)})` : "Nothing saved yet"}
      ${last && last.kg && last.reps >= top ? `<span class="lift-up">Ready for more weight</span>` : ""}</p>
    <form class="lift-form" onsubmit="saveLift(event, ${id}, ${i})" novalidate>
      <input name="kg" type="number" inputmode="decimal" step="any" min="0" max="1000" value="${last ? last.kg : plan.weight_value}" aria-label="Kg for ${esc(ex.name)}"><span>kg</span>
      <input name="reps" type="number" inputmode="numeric" min="1" max="1000" value="${last ? last.reps : plan.reps}" aria-label="Reps for ${esc(ex.name)}"><span>reps</span>
      <button type="submit">Save</button>
    </form>
    <p class="lift-error" role="alert"></p>
    ${older.length ? `<ul class="lift-older">${older.map(l => `<li>${liftDay(l)}: ${liftText(l)}</li>`).join("")}</ul>` : ""}`;
}

async function saveLift(e, id, i) {
  e.preventDefault();
  const form = e.target, box = form.closest(".lifts"), ex = opened[id][i];
  const button = form.querySelector("button");
  button.disabled = true;
  box.querySelector(".lift-error").textContent = "";
  try {
    const res = await fetch("/api/lifts/", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRFToken": getCSRFToken() },
      body: JSON.stringify({ name: ex.name, kg: form.elements.kg.value, reps: form.elements.reps.value }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error);
    ex.lifts = data.lifts;
    box.innerHTML = liftsHTML(ex, id, i);
    box.querySelector("button").textContent = "Saved ✓";
  } catch (err) {
    box.querySelector(".lift-error").textContent = err.message || "Could not save. Please try again.";
    button.disabled = false;
  }
}

async function toggleWorkout(id, btn) {

  const el = document.getElementById(`workout-expand-${id}`);

  if (el.classList.contains("open")) {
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

            <div class="lifts">${liftsHTML(ex, id, i)}</div>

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
