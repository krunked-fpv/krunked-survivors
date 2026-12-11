export interface StepSchedulerOptions {
  readonly bpm: number;
  readonly lookaheadSec: number;
  readonly onStep: (step: number, timeSec: number) => void;
}

/** Steps later than this are treated as a stall (tab hide, GC, throttled timer) and resynced. */
const MAX_LATE_SEC = 0.1;
const RESYNC_LEAD_SEC = 0.03;

/**
 * Sixteenth-note lookahead scheduler driven by the audio clock. Step times are
 * derived from a fixed origin (never accumulated), so grooves cannot drift, and a
 * stall shifts the origin so the song continues in place instead of bursting.
 */
export class StepScheduler {
  readonly stepSec: number;
  private readonly opts: StepSchedulerOptions;
  private origin = 0;
  private step = 0;
  private active = false;

  constructor(opts: StepSchedulerOptions) {
    this.opts = opts;
    this.stepSec = 60 / opts.bpm / 4;
  }

  get nextStep(): number {
    return this.step;
  }

  start(atSec: number): void {
    this.origin = atSec;
    this.step = 0;
    this.active = true;
  }

  stop(): void {
    this.active = false;
  }

  pump(nowSec: number): void {
    if (!this.active) return;
    let next = this.origin + this.step * this.stepSec;
    if (next < nowSec - MAX_LATE_SEC) {
      this.origin += nowSec + RESYNC_LEAD_SEC - next;
      next = this.origin + this.step * this.stepSec;
    }
    while (next < nowSec + this.opts.lookaheadSec) {
      this.opts.onStep(this.step, next);
      this.step += 1;
      next = this.origin + this.step * this.stepSec;
    }
  }
}
