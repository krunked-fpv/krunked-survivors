export type VoicePool = 'sfx' | 'music';

export interface VoiceRequest {
  readonly id: string;
  /** Optional shared bucket key for cross-cue cooldown throttling (defaults to `id`). */
  readonly cooldownKey?: string;
  readonly pool: VoicePool;
  readonly priority: number;
  readonly cooldownSec: number;
  readonly nowSec: number;
  readonly durSec: number;
  /** When the voice becomes audible; later than `nowSec` for look-ahead music (defaults to `nowSec`). */
  readonly startSec?: number;
  /** Number of simultaneous source nodes this voice owns (defaults to 1). */
  readonly cost?: number;
}

export interface VoiceTicket {
  readonly id: string;
  readonly pool: VoicePool;
  readonly priority: number;
  readonly cost: number;
  readonly startSec: number;
  readonly endSec: number;
  /** Assigned by the caller; invoked when a higher-priority cue steals this voice. */
  stop: (() => void) | null;
}

export interface VoiceLimits {
  readonly maxTotal: number;
  readonly maxSfx: number;
  readonly maxMusic: number;
  /** Stolen voices keep sounding this long while they fade out... */
  readonly stealTailSec?: number;
  /** ...so at most this many may be fading at once (default unlimited). */
  readonly maxStealTails?: number;
}

/**
 * Global polyphony governor. Everything audible asks here first, so a 300-enemy
 * horde can never push more than `maxTotal` source nodes into the audio thread.
 */
export class VoiceBudget {
  peak = 0;
  droppedByCooldown = 0;
  droppedByCap = 0;
  stolen = 0;

  private readonly limits: VoiceLimits;
  private active: VoiceTicket[] = [];
  private stealTailEnds: number[] = [];
  private readonly lastStart = new Map<string, number>();

  constructor(limits: VoiceLimits) {
    this.limits = limits;
  }

  activeCount(nowSec: number, pool?: VoicePool): number {
    this.prune(nowSec);
    return this.sum(nowSec, pool);
  }

  request(req: VoiceRequest): VoiceTicket | null {
    const cdKey = req.cooldownKey ?? req.id;
    const last = this.lastStart.get(cdKey);
    if (last !== undefined && req.cooldownSec > 0 && req.nowSec - last < req.cooldownSec) {
      this.droppedByCooldown += 1;
      return null;
    }
    this.prune(req.nowSec);
    const cost = req.cost ?? 1;
    const startSec = req.startSec ?? req.nowSec;
    if (!this.makeRoom(req, cost, startSec)) {
      this.droppedByCap += 1;
      return null;
    }
    const ticket: VoiceTicket = {
      id: req.id,
      pool: req.pool,
      priority: req.priority,
      cost,
      startSec,
      endSec: startSec + req.durSec,
      stop: null,
    };
    this.active.push(ticket);
    this.lastStart.set(cdKey, req.nowSec);
    this.peak = Math.max(this.peak, this.sum(startSec));
    return ticket;
  }

  private fits(pool: VoicePool, cost: number, atSec: number): boolean {
    const poolCap = pool === 'sfx' ? this.limits.maxSfx : this.limits.maxMusic;
    return this.sum(atSec, pool) + cost <= poolCap && this.sum(atSec) + cost <= this.limits.maxTotal;
  }

  private makeRoom(req: VoiceRequest, cost: number, startSec: number): boolean {
    if (this.fits(req.pool, cost, startSec)) return true;
    if (req.pool === 'music') return false;
    this.stealTailEnds = this.stealTailEnds.filter((endSec) => endSec > req.nowSec);
    const stealsLeft = (this.limits.maxStealTails ?? Number.POSITIVE_INFINITY) - this.stealTailEnds.length;
    // Plan the steals first so a request that still cannot fit never kills innocent voices.
    const victims: VoiceTicket[] = [];
    const before = this.active;
    while (!this.fits(req.pool, cost, startSec)) {
      let victim: VoiceTicket | null = null;
      for (const v of this.active) {
        if (v.pool !== 'sfx' || v.priority >= req.priority) continue;
        if (!victim || v.priority < victim.priority || (v.priority === victim.priority && v.endSec < victim.endSec)) {
          victim = v;
        }
      }
      if (!victim || victims.length >= stealsLeft) {
        this.active = before;
        return false;
      }
      const chosen = victim;
      victims.push(chosen);
      this.active = this.active.filter((v) => v !== chosen);
    }
    for (const v of victims) {
      v.stop?.();
      this.stealTailEnds.push(req.nowSec + (this.limits.stealTailSec ?? 0));
    }
    this.stolen += victims.length;
    return true;
  }

  /** Voices sounding at `atSec`. */
  private sum(atSec: number, pool?: VoicePool): number {
    let total = 0;
    for (let i = 0; i < this.active.length; i += 1) {
      const v = this.active[i]!;
      if (v.startSec > atSec || v.endSec <= atSec) continue;
      if (pool === undefined || v.pool === pool) total += v.cost;
    }
    return total;
  }

  private prune(nowSec: number): void {
    let keep = 0;
    for (let i = 0; i < this.active.length; i += 1) {
      const v = this.active[i]!;
      if (v.endSec > nowSec) {
        this.active[keep] = v;
        keep += 1;
      }
    }
    this.active.length = keep;
  }
}
