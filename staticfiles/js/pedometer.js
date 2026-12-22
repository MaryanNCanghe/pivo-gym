/* Counts walking steps from the phone's motion sensor (samples in m/s²). */
(root => {
  "use strict";

  const MIN_GAP = 270;     // ms between steps: faster than this is shaking
  const MAX_GAP = 1500;    // slower than this ends the walk
  const MIN_SWING = 1.1;   // how far a step rises above the resting level
  const WARM_UP = 6;       // regular steps needed before counting starts

  class Pedometer {
    constructor(onSteps) {
      this.onSteps = onSteps;
      this.reset();
    }

    reset() {
      this.gravity = null;
      this.smooth = 0;
      this.lastTime = null;
      this.lastStep = null;
      this.pending = 0;
      this.armed = true;
    }

    // The strength of the movement is used, so the phone can point any way
    add(x, y, z, time) {
      const force = Math.hypot(x, y, z);
      if (this.gravity === null) { this.gravity = force; this.lastTime = time; return; }
      const dt = Math.min(Math.max((time - this.lastTime) / 1000, 0), 0.2);
      this.lastTime = time;
      this.gravity += (force - this.gravity) * (dt / (dt + 0.8));
      this.smooth += (force - this.gravity - this.smooth) * (dt / (dt + 0.05));

      if (this.smooth < 0) this.armed = true;
      if (!this.armed || this.smooth < MIN_SWING) return;
      this.armed = false;

      const gap = this.lastStep === null ? Infinity : time - this.lastStep;
      if (gap < MIN_GAP) { this.pending = 0; this.lastStep = time; return; }
      this.lastStep = time;
      if (gap > MAX_GAP) { this.pending = 1; return; }
      this.pending += 1;
      if (this.pending === WARM_UP) this.onSteps(WARM_UP);
      else if (this.pending > WARM_UP) this.onSteps(1);
    }
  }

  root.Pedometer = Pedometer;
})(typeof window === "undefined" ? globalThis : window);
