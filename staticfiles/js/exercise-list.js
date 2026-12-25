const SEARCH_URL = "/api/exercises/search/";
const PAGE_SIZE = 50;

let exercises = [];   // everything on the page so far
let filters = new URLSearchParams();
let page = 0;
let request = 0;      // a newer search makes older answers useless

const byId = id => document.getElementById(id);
const esc = text => String(text).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const tags = (values, cls = "") => [...new Set(values.filter(Boolean))]
  .map(v => `<span${cls && ` class="${cls}"`}>${esc(v)}</span>`).join("");

document.addEventListener("DOMContentLoaded", () => {
  const form = byId("exercise-search-form");
  form.addEventListener("submit", e => {
    e.preventDefault();
    filters = new URLSearchParams(new FormData(form));
    startList();
  });
  byId("exercise-more").addEventListener("click", loadPage);

  const results = byId("exercise-results");
  results.addEventListener("click", e => {
    const card = e.target.closest(".exercise-card");
    if (card) openExercise(exercises[card.dataset.index]);
  });
  // No photo is better than a broken one. "error" does not bubble, so catch it on the way down
  results.addEventListener("error", e => e.target.closest(".exercise-media")?.remove(), true);

  byId("close-exercise").addEventListener("click", closeModal);
  byId("exercise-modal").addEventListener("click", e => {
    if (e.target === e.currentTarget) closeModal();
  });
  startList();
});

function startList() {
  exercises = [];
  page = 0;
  byId("exercise-count").textContent = "";
  byId("exercise-results").innerHTML = "<p>Loading…</p>";
  byId("exercise-more").hidden = true;
  loadPage();
}

async function loadPage() {
  const mine = ++request;
  const more = byId("exercise-more");
  const results = byId("exercise-results");
  more.disabled = true;
  try {
    const params = new URLSearchParams(filters);
    params.set("limit", PAGE_SIZE);
    params.set("page", page + 1);
    const res = await fetch(`${SEARCH_URL}?${params}`);
    if (!res.ok) throw new Error(res.status);
    const data = await res.json();
    if (mine !== request) return;

    if (!page) {
      results.innerHTML = data.items.length ? '<div class="exercise-grid"></div>'
        : `<p class="text-muted-pivo">${data.seeded === false
            ? "Exercise library is loading. Check back in a minute." : "No exercises found."}</p>`;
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
      </div>
    </div>`;
}

function openExercise(ex) {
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
    ${steps.length ? `<div class="ex-steps-label">How to do it</div>
      <ol class="ex-steps-list">${steps.map(s => `<li>${esc(s)}</li>`).join("")}</ol>` : ""}`;
  const demo = byId("exercise-demo");
  demo?.querySelector("img").addEventListener("error", () => demo.remove());
  byId("exercise-modal").classList.remove("hidden");
}

function closeModal() {
  byId("exercise-modal").classList.add("hidden");
  byId("exercise-full").innerHTML = "";   // stops the animation
}
