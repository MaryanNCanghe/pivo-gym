/* "Start workout" in the video player: counts the minutes really watched.
   15 minutes, or a whole shorter video, is a finished workout in the same count as other sessions. */
const VideoWorkout = (() => {
  "use strict";

  const MIN_SECONDS = 15 * 60;
  const WHOLE = .95;                 // share of a video that counts as watching it fully
  const RULE = "Counts from 15 min, or the full video";
  const RATES = JSON.parse(document.getElementById("burnRates").textContent);   // kcal per minute
  const btn = document.getElementById("vidWorkout");
  const note = document.getElementById("vidWorkoutNote");
  const toast = document.getElementById("vidToast");

  let running = false, watched = 0;
  let category = null, burned = 0;
  let inVideo = 0, sawWhole = false; // seconds of the video on screen; a video was watched fully
  let frame = null, player = null, playing = false;
  let lastTime = 0, lastAt = 0;      // video position and clock at the last count
  let timer = null, saved = null, savedMinutes = 0;
  let noApi = false;                 // YouTube's controls couldn't be loaded

  // ── Following the video ──────────────────────────────────────
  let api = null;
  function loadApi() {
    return api ||= new Promise((resolve, reject) => {
      window.onYouTubeIframeAPIReady = () => resolve(window.YT);
      const script = document.createElement("script");
      script.src = "https://www.youtube.com/iframe_api";
      script.onerror = () => { api = null; reject(new Error("YouTube API")); };
      document.head.append(script);
    });
  }

  async function follow() {
    const target = frame;
    player = null;
    playing = false;
    try {
      const YT = await loadApi();
      if (!running || frame !== target) return;   // closed or changed meanwhile
      noApi = false;
      const p = new YT.Player(target, {
        host: "https://www.youtube-nocookie.com",
        events: {
          onReady: () => {
            if (player !== p) return;
            mark();
            setState(p.getPlayerState?.() === 1);
            if (!playing) p.playVideo?.();
          },
          onStateChange: e => {
            if (player !== p) return;
            count();
            setState(e.data === 1);
            if (e.data === 0) videoEnded();
          },
        },
      });
      player = p;
    } catch {
      noApi = true;
      setState(true);
    }
  }

  const position = () => player?.getCurrentTime?.() || 0;
  function mark() { lastTime = position(); lastAt = Date.now(); }
  function setState(isPlaying) {
    if (isPlaying && !playing) mark();
    playing = isPlaying;
    show();
  }

  const isDone = () => watched >= MIN_SECONDS || sawWhole;
  const minutesWatched = () => Math.floor(watched / 60);

  function add(seconds) {
    watched += seconds;
    inVideo += seconds;
    burned += seconds / 60 * (RATES[category] || 0);
    const length = player?.getDuration?.() || 0;
    if (length && inVideo >= length * WHOLE) sawWhole = true;
  }

  // Neither skipping ahead nor waiting adds time: only what the clock and the video agree on
  function count() {
    if (!running || !playing) return;
    const clock = (Date.now() - lastAt) / 1000;
    if (noApi) {
      add(Math.min(clock, 2));
      mark();
      return;
    }
    const moved = position() - lastTime;
    if (moved === 0) return;
    add(Math.max(0, Math.min(clock, moved)));
    mark();
  }

  // ── Saving ───────────────────────────────────────────────────
  // Saved as soon as it counts, so closing the app can't lose it; the end only updates the minutes
  function save(last = false) {
    const minutes = minutesWatched();
    if (!isDone() || (minutes === savedMinutes && !last)) return saved;
    const before = savedMinutes;
    savedMinutes = minutes;
    const send = async session => {
      const res = await fetch("/api/workouts/log-session/", {
        method: "POST",
        keepalive: true,
        headers: { "Content-Type": "application/json", "X-CSRFToken": getCSRFToken() || "" },
        body: JSON.stringify({ duration_minutes: minutes, calories: Math.round(burned), ...(session && { session }) }),
      });
      if (!res.ok) throw new Error();
      return (await res.json()).session;
    };
    const previous = saved;
    const attempt = previous ? previous.then(send) : send(null);
    saved = attempt.catch(() => {
      if (savedMinutes === minutes) savedMinutes = before;   // tried again on the next tick or at the end
      return previous;
    });
    return saved;
  }

  // ── Session ──────────────────────────────────────────────────
  function tick() {
    count();
    if (!saved || minutesWatched() >= savedMinutes + 5) save();
    show();
  }

  function start() {
    running = true;
    watched = inVideo = burned = 0;
    sawWhole = false;
    saved = null;
    savedMinutes = 0;
    timer = setInterval(tick, 1000);
    show();
    follow();
  }

  async function finish() {
    if (!running) return;
    count();
    running = false;
    clearInterval(timer);
    player = null;
    playing = false;
    const minutes = minutesWatched();
    show();
    if (!isDone()) {
      say(`${minutes} min watched. ${RULE}.`);
      return;
    }
    const kcal = Math.round(burned);
    const id = await save(true);
    say(id ? `Workout saved ✓ ${minutes} min · about ${kcal} kcal` : "Couldn't save your workout. Check your connection.");
  }

  function videoEnded() {
    if (isDone()) finish();
    else note.textContent = "Play another video to reach 15 min";
  }

  // ── On screen ────────────────────────────────────────────────
  function show() {
    btn.classList.toggle("running", running);
    if (!running) {
      btn.textContent = "Start workout";
      note.textContent = RULE;
      return;
    }
    const s = Math.floor(watched);
    btn.textContent = `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")} · ${Math.round(burned)} kcal · End`;
    if (isDone()) note.textContent = "Workout done ✓ Keep going if you like";
    else if (playing) note.textContent = RULE;
    else if (!note.textContent.startsWith("Play another")) note.textContent = "Press play to count";
  }

  let toastTimer = null;
  function say(text) {
    toast.textContent = text;
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.hidden = true; }, 5000);
  }

  btn.addEventListener("click", () => (running ? finish() : start()));
  const keep = () => { if (running) { count(); save(); } };
  window.addEventListener("pagehide", keep);
  document.addEventListener("visibilitychange", () => { if (document.hidden) keep(); });

  return {
    /** A video was opened, or changed while the workout goes on. A tutorial has no workout, so no category. */
    video(newFrame, newCategory) {
      if (!newCategory) finish();
      btn.parentElement.hidden = !newCategory;
      count();
      category = newCategory;
      inVideo = 0;
      frame = newFrame;
      note.textContent = "";
      if (running) follow();
      show();
    },
    finish,
  };
})();
