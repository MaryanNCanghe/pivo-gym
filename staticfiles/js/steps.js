document.addEventListener("DOMContentLoaded", () => {
  const $id = id => document.getElementById(id);
  const stepsEl = $id("steps-count");
  const goalForm = $id("stepsGoalForm");
  const logForm = $id("stepsLogForm");

  function renderExtras() {
    const steps = Number(stepsEl.dataset.steps);
    const goal = Number(stepsEl.dataset.goal);
    $id("stepsLeft").textContent = steps >= goal
      ? "Goal reached. Well done!" : `${(goal - steps).toLocaleString()} to go`;
    document.querySelectorAll("#goalOptions button").forEach(b =>
      b.setAttribute("aria-pressed", String(Number(b.dataset.goal) === goal)));
  }
  document.addEventListener("pivo:steps", renderExtras);
  renderExtras();

  function say(id, text) {
    $id(id).textContent = text;
    clearTimeout(say[id]);
    say[id] = setTimeout(() => { $id(id).textContent = ""; }, 4000);
  }

  async function saveGoal(goal) {
    try {
      await jsonPost("/meals/goals/", { steps: goal });
      showSteps(undefined, goal);
      goalForm.reset();
      say("goalStatus", `Goal set to ${goal.toLocaleString()} steps`);
    } catch {
      say("goalStatus", "Couldn't save your goal. Please try again.");
    }
  }

  $id("goalOptions").addEventListener("click", e => {
    const goal = Number(e.target.closest("button")?.dataset.goal);
    if (goal) saveGoal(goal);
  });
  goalForm.addEventListener("submit", e => {
    e.preventDefault();
    saveGoal(parseInt(goalForm.elements.goal.value, 10));
  });

  logForm.addEventListener("submit", async e => {
    e.preventDefault();
    const typed = parseInt($id("stepsInput").value, 10);
    try {
      const data = await jsonPost("/steps/add/", { steps: typed });
      showSteps(data.steps);
      logForm.reset();
      say("stepsStatus", data.steps > typed ? "Saved ✓ Your phone's total is higher, so that one is shown." : "Saved ✓");
    } catch {
      say("stepsStatus", "Couldn't save your steps. Please try again.");
    }
  });
});
