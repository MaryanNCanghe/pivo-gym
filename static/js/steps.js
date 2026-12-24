document.addEventListener("DOMContentLoaded", () => {
  const stepsEl   = document.getElementById("steps-count");
  const barEl     = document.getElementById("steps-progress");
  const goalEndEl = document.getElementById("steps-goal-end");
  const goalOut   = document.getElementById("stepsGoalOut");
  const logForm   = document.getElementById("stepsLogForm");
  const goalForm  = document.getElementById("stepsGoalForm");
  const stepsSaved = document.getElementById("stepsSaved");

  const goalError = document.getElementById("stepsGoalError");

  if (!stepsEl) return;

  const csrf = () =>
    document.cookie.match(/csrftoken=([^;]+)/)?.[1] || "";

  let stepsToday = parseInt(stepsEl.dataset.steps || "0", 10);
  let stepsGoal  = parseInt(stepsEl.dataset.goal  || "10000", 10);

  function updateUI(steps, goal) {
    stepsToday = steps;
    stepsGoal  = goal || stepsGoal;

    stepsEl.textContent = stepsToday.toLocaleString();
    if (goalOut)   goalOut.textContent   = stepsGoal.toLocaleString();
    if (goalEndEl) goalEndEl.textContent = stepsGoal.toLocaleString();

    const pct = Math.min(100, Math.round((stepsToday / Math.max(1, stepsGoal)) * 100));
    if (barEl) barEl.style.width = pct + "%";
  }

  let savedTimer;
  function showSaved(text) {
    stepsSaved.textContent = text;
    stepsSaved.hidden = false;
    clearTimeout(savedTimer);
    savedTimer = setTimeout(() => { stepsSaved.hidden = true; }, 4000);
  }

  // Initial render from server-rendered values
  updateUI(stepsToday, stepsGoal);

  // ── Log steps ─────────────────────────────────────────────────────
  logForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = document.getElementById("stepsInput");
    const val = parseInt(input.value || "0", 10);
    if (!val || val < 1) return;

    try {
      const res = await fetch("/steps/add/", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-CSRFToken": csrf() },
        body: JSON.stringify({ steps: val }),
      });
      const data = await res.json();
      if (data.ok) {
        updateUI(data.steps, stepsGoal);
        input.value = "";
        showSaved(data.steps > val ? "Saved ✓ Showing your higher Apple Health total." : "Saved ✓");
      }
      else throw new Error(data.error);
    } catch {
      showSaved("Couldn't save your steps. Please try again.");
    }
  });

  // ── Count a walk with the motion sensor (phones only) ─────────────
  const walkSection = document.getElementById("walkSection");
  const isPhone = window.matchMedia("(pointer: coarse)").matches;
  if (walkSection && isPhone && window.DeviceMotionEvent && window.Pedometer) {
    walkSection.hidden = false;
    const walkBtn = document.getElementById("walkBtn");
    const walkStatus = document.getElementById("walkStatus");
    let walking = false, walked = 0, unsaved = 0, saving = false, gotMotion = false;
    let wakeLock = null, saveTimer = null;

    const say = text => { walkStatus.textContent = text; };
    const pedometer = new Pedometer(n => {
      walked += n;
      unsaved += n;
      updateUI(stepsToday + n, stepsGoal);
      say(`${walked.toLocaleString()} steps on this walk`);
    });

    const onMotion = e => {
      const a = e.accelerationIncludingGravity;
      if (!a || a.x === null) return;
      gotMotion = true;
      pedometer.add(a.x, a.y, a.z, e.timeStamp);
    };

    const saveWalk = async () => {
      if (!unsaved || saving) return;
      saving = true;
      const sent = unsaved;
      try {
        const res = await fetch("/steps/add/", {
          method: "POST",
          keepalive: true,   // finishes even if the page is being closed
          headers: { "Content-Type": "application/json", "X-CSRFToken": csrf() },
          body: JSON.stringify({ add: sent }),
        });
        if (!res.ok) throw new Error();
        unsaved -= sent;
      } catch {
        say(`${walked.toLocaleString()} steps on this walk. Not saved yet, trying again soon.`);
      } finally {
        saving = false;
      }
    };

    const keepAwake = async () => {
      try { wakeLock = await navigator.wakeLock?.request("screen"); } catch {}
    };

    const stopWalk = async () => {
      walking = false;
      window.removeEventListener("devicemotion", onMotion);
      clearInterval(saveTimer);
      wakeLock?.release().catch(() => {});
      wakeLock = null;
      walkBtn.textContent = "Start walking";
      await saveWalk();
      if (!unsaved) say(walked ? `Walk saved: ${walked.toLocaleString()} steps` : "No steps counted.");
    };

    walkBtn.addEventListener("click", async () => {
      if (walking) { stopWalk(); return; }
      try {
        // iPhones ask for permission, and only after a tap
        const ask = DeviceMotionEvent.requestPermission;
        if (ask && await ask.call(DeviceMotionEvent) !== "granted") throw new Error();
      } catch {
        say("Motion access is off. Allow it for this site in your browser settings, or type your steps below.");
        return;
      }
      walking = true;
      walked = 0;
      gotMotion = false;
      pedometer.reset();
      window.addEventListener("devicemotion", onMotion);
      saveTimer = setInterval(saveWalk, 15000);
      keepAwake();
      walkBtn.textContent = "Finish walk";
      say("Start walking. Counting begins after a few steps.");
      setTimeout(() => {
        if (walking && !gotMotion) {
          stopWalk();
          say("This phone isn't sharing its motion sensor. You can type your steps below.");
        }
      }, 3000);
    });

    document.addEventListener("visibilitychange", () => {
      if (document.hidden) saveWalk();
      else if (walking) { pedometer.reset(); keepAwake(); }
    });
    window.addEventListener("pagehide", saveWalk);
  }

  // ── Save goal (persists to DB via meal_goals endpoint) ────────────
  goalForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const val = parseInt(new FormData(goalForm).get("goal") || "0", 10);
    if (!val || val < 1000) return;

    try {
      const res = await fetch("/meals/goals/", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-CSRFToken": csrf() },
        body: JSON.stringify({ steps: val }),
      });
      if (!res.ok) throw new Error();
      updateUI(stepsToday, val);
      goalForm.reset();
      goalError.hidden = true;
    } catch {
      goalError.hidden = false;
    }
  });
});
