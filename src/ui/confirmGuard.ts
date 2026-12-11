/** Two-tap guard for actions that end a run: the first press arms, a second one within the window confirms. */

export const CONFIRM_WINDOW_MS = 3000;

export interface ConfirmTimers {
  readonly setTimeout: (fn: () => void, ms: number) => number;
  readonly clearTimeout: (id: number) => void;
}

export class ConfirmGuard {
  private armed: string | null = null;
  private timer = 0;
  private readonly onChange: (armed: string | null) => void;
  private readonly timers: ConfirmTimers;

  constructor(onChange: (armed: string | null) => void, timers: ConfirmTimers) {
    this.onChange = onChange;
    this.timers = timers;
  }

  /** Returns `true` when this press confirms. Arming one action disarms any other. */
  press(action: string): boolean {
    if (this.armed === action) {
      this.disarm();
      return true;
    }
    this.timers.clearTimeout(this.timer);
    this.armed = action;
    this.timer = this.timers.setTimeout(() => this.disarm(), CONFIRM_WINDOW_MS);
    this.onChange(action);
    return false;
  }

  disarm(): void {
    if (this.armed === null) return;
    this.timers.clearTimeout(this.timer);
    this.armed = null;
    this.onChange(null);
  }
}
