/* Rings medication reminders while Pivo is open. When it is closed, the server sends a notification. */
const PivoAlarm = (() => {
  "use strict";

  // Short melodies: [frequency in Hz, start, length] in seconds, repeated every `loop` seconds
  const SOUNDS = {
    bells:   { label: "Soft bells", wave: "sine", loop: 3.2, notes: [[880, 0, 1.4], [1109, .5, 1.4], [1319, 1, 1.8]] },
    sunrise: { label: "Sunrise", wave: "triangle", loop: 4, notes: [[392, 0, .7], [494, .5, .7], [587, 1, .7], [784, 1.5, 1.8]] },
    marimba: { label: "Marimba", wave: "sine", loop: 2.4, notes: [[523, 0, .3], [659, .2, .3], [784, .4, .3], [659, .8, .3], [1047, 1, .6]] },
    beeps:   { label: "Loud beeps", wave: "square", loop: 1.2, notes: [[988, 0, .15], [988, .25, .15], [988, .5, .15]] },
  };
  const OWN = "own";
  let ctx = null, timer = null, song = null;

  // ── The user's own song, kept on this phone only ──────────────
  function store(mode, action) {
    return new Promise((resolve, reject) => {
      const open = indexedDB.open("pivo-alarm", 1);
      open.onupgradeneeded = () => open.result.createObjectStore("songs");
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const tx = open.result.transaction("songs", mode);
        const req = action(tx.objectStore("songs"));
        tx.oncomplete = () => { open.result.close(); resolve(req.result); };
        tx.onerror = () => { open.result.close(); reject(tx.error); };
      };
    });
  }
  const getSong = () => store("readonly", s => s.get(OWN));
  const setSong = file => store("readwrite", s => s.put({ name: file.name, blob: file }, OWN));

  // ── Playing ───────────────────────────────────────────────────
  function audio() {
    ctx ||= new (window.AudioContext || window.webkitAudioContext)();
    return ctx;
  }
  // Browsers allow sound only after a tap. A phone counts it when the finger lifts, and pauses sound again
  // when the user leaves Pivo, so every tap makes sure
  document.addEventListener("click", () => { if (audio().state !== "running") ctx.resume().catch(() => {}); }, true);

  /** An alarm is also heard with the iPhone on silent; afterwards other apps' music is left alone. */
  function aloud(on) {
    try { if (navigator.audioSession) navigator.audioSession.type = on ? "playback" : "auto"; } catch {}
  }

  function melody({ wave, notes }) {
    const now = audio().currentTime + .05;
    notes.forEach(([hz, at, length]) => {
      const osc = ctx.createOscillator(), gain = ctx.createGain();
      osc.type = wave;
      osc.frequency.value = hz;
      gain.gain.setValueAtTime(0, now + at);
      gain.gain.linearRampToValueAtTime(wave === "square" ? .12 : .4, now + at + .02);
      gain.gain.exponentialRampToValueAtTime(.001, now + at + length);
      osc.connect(gain).connect(ctx.destination);
      osc.start(now + at);
      osc.stop(now + at + length);
    });
  }

  function stop() {
    clearInterval(timer);
    timer = null;
    if (song) { song.pause(); URL.revokeObjectURL(song.src); song = null; }
    aloud(false);
  }

  /** Plays until stop(). Resolves to false if the browser wants a tap first. */
  async function play(name) {
    stop();
    aloud(true);
    if (name === OWN) {
      const saved = await getSong().catch(() => null);
      if (saved) {
        song = new Audio(URL.createObjectURL(saved.blob));
        song.loop = true;
        try { await song.play(); return true; } catch { return false; }
      }
    }
    const sound = SOUNDS[name] || SOUNDS.bells;
    // resume() can stay pending until a tap, so don't wait for it for long
    await Promise.race([audio().resume(), new Promise(r => setTimeout(r, 300))]).catch(() => {});
    if (ctx.state !== "running") return false;
    melody(sound);
    timer = setInterval(() => melody(sound), sound.loop * 1000);
    return true;
  }

  // ── Ringing ───────────────────────────────────────────────────
  let dialog = null;
  async function ring(reminder) {
    if (dialog) return;
    const make = (tag, text, className = "") =>
      Object.assign(document.createElement(tag), { textContent: text, className });
    dialog = make("dialog", "", "alarm-dialog");
    const listen = make("button", "Play sound", "btn-outline-min");
    const done = make("button", "Done", "btn-primary-min");
    listen.hidden = true;
    listen.onclick = async () => { listen.hidden = await play(reminder.sound); };
    done.onclick = () => {
      dialog.close();
      jsonPost(`/api/reminders/${reminder.id}/done/`).catch(() => {});   // stops the repeats
    };
    dialog.onclick = e => { if (!listen.hidden && e.target !== done && e.target !== listen) listen.click(); };   // any tap will do
    dialog.onclose = () => { stop(); dialog.remove(); dialog = null; };
    const symbol = make("div", "", "alarm-icon");
    symbol.append(icon("alarm"));
    dialog.append(symbol, make("h2", reminder.name), make("p", `It's ${reminder.time}`), done, listen);
    document.body.append(dialog);
    dialog.showModal();
    if (reminder.sound) listen.hidden = await play(reminder.sound);
    if (!dialog) stop();   // closed while the sound was loading
  }

  let reminders = [];
  async function load() {
    const res = await fetch("/api/reminders/");
    if (!res.ok) throw new Error();
    const data = await res.json();
    reminders = data.reminders;
    return data;
  }

  function check() {
    const now = new Date();
    const time = now.toTimeString().slice(0, 5);
    const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][now.getDay()];
    const due = reminders.find(r => r.kind === "medication" && r.enabled && (r.waiting || r.time === time && r.days.includes(day))
      && localStorage.getItem(`pivo_rang_${r.id}`) !== `${localISODate()} ${r.time}`);
    if (!due || dialog) return;
    localStorage.setItem(`pivo_rang_${due.id}`, `${localISODate()} ${due.time}`);
    ring(due);
  }

  const ready = load().then(data => {
    const id = Number(new URLSearchParams(location.search).get("ring"));   // opened from a notification
    const tapped = reminders.find(r => r.id === id);
    if (tapped) {
      history.replaceState(null, "", location.pathname);
      localStorage.setItem(`pivo_rang_${tapped.id}`, `${localISODate()} ${tapped.time}`);
      ring(tapped);
    }
    check();
    setInterval(check, 5000);
    return data;
  });
  ready.catch(() => {});
  // Back in Pivo a little after the time: the alarm still rings
  document.addEventListener("pivo:refresh", () => load().then(check).catch(() => {}));

  return { SOUNDS, OWN, play, stop, getSong, setSong, load, ready };
})();
