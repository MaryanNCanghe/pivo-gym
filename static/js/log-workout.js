document.addEventListener("DOMContentLoaded", async () => {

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
    // Those that were open before
    (Keep.get("opened") || []).forEach(id => {
      const btn = document.getElementById(`workout-expand-${id}`)?.closest(".workout-card").querySelector(".btn-view");
      if (btn) toggleWorkout(id, btn);
    });

  } catch (err) {
    console.error(err);
    container.innerHTML = `Failed to load workouts.`;
  }
});

const opened = {};   // workout id -> its exercises

function toggleRow(id, i, eye) {
  toggleGuide(eye.closest(".exercise-row").querySelector(".exercise-guide"), eye, opened[id][i]);
}

// The weight before the one in use now. Weights are kept when a workout is saved with a new one.
function weightsText([, before]) {
  if (!before) return "";
  const day = new Date(`${before.date}T12:00`).toLocaleDateString("en", { month: "short", day: "numeric" });
  return `<p class="lift-last">Before: ${before.kg} kg (${day})</p>`;
}

async function toggleWorkout(id, btn) {

  const el = document.getElementById(`workout-expand-${id}`);
  const others = (Keep.get("opened") || []).filter(other => other !== id);
  Keep.set("opened", el.classList.contains("open") ? others : [...others, id]);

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

            ${weightsText(ex.lifts)}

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
