/** Minimal deterministic Web Audio double for headless Node tests (never imported by the app). */

export class FakeParam {
  value: number;
  readonly events: { kind: string; value: number; time: number }[] = [];
  constructor(value = 0) {
    this.value = value;
  }
  private record(kind: string, value: number, time: number): this {
    this.events.push({ kind, value, time });
    this.value = value;
    return this;
  }
  setValueAtTime(v: number, t: number): this { return this.record('set', v, t); }
  linearRampToValueAtTime(v: number, t: number): this { return this.record('linear', v, t); }
  exponentialRampToValueAtTime(v: number, t: number): this { return this.record('exp', v, t); }
  setTargetAtTime(v: number, t: number): this { return this.record('target', v, t); }
  cancelScheduledValues(t: number): this {
    this.events.push({ kind: 'cancel', value: this.value, time: t });
    return this;
  }
}

export class FakeNode {
  readonly kind: string;
  readonly gain = new FakeParam(1);
  readonly frequency = new FakeParam(440);
  readonly detune = new FakeParam(0);
  readonly Q = new FakeParam(1);
  readonly pan = new FakeParam(0);
  readonly delayTime = new FakeParam(0);
  readonly playbackRate = new FakeParam(1);
  readonly threshold = new FakeParam(-24);
  readonly knee = new FakeParam(30);
  readonly ratio = new FakeParam(12);
  readonly attack = new FakeParam(0.003);
  readonly release = new FakeParam(0.25);
  type = '';
  buffer: FakeBuffer | null = null;
  curve: Float32Array | null = null;
  onended: (() => void) | null = null;
  connected: unknown[] = [];
  startAt = Number.POSITIVE_INFINITY;
  stopAt = Number.POSITIVE_INFINITY;
  constructor(kind: string) {
    this.kind = kind;
  }
  connect(target: unknown): unknown {
    this.connected.push(target);
    return target;
  }
  disconnect(): void {
    this.connected = [];
  }
  setPeriodicWave(): void {}
  start(t = 0): void {
    this.startAt = t;
    if (this.buffer) this.stopAt = t + this.buffer.length / this.buffer.sampleRate / this.playbackRate.value;
  }
  stop(t = 0): void {
    this.stopAt = Math.min(this.stopAt, t);
  }
}

export class FakeBuffer {
  readonly length: number;
  readonly sampleRate: number;
  readonly data: Float32Array;
  constructor(length: number, sampleRate: number) {
    this.length = length;
    this.sampleRate = sampleRate;
    this.data = new Float32Array(length);
  }
  getChannelData(): Float32Array {
    return this.data;
  }
}

export class FakeAudioContext {
  state = 'suspended';
  currentTime = 0;
  sampleRate = 48000;
  readonly destination = new FakeNode('destination');
  readonly nodes: FakeNode[] = [];
  resumeCalls = 0;
  suspendCalls = 0;
  resumeRejects = false;
  onstatechange: (() => void) | null = null;

  private make(kind: string): FakeNode {
    const node = new FakeNode(kind);
    this.nodes.push(node);
    return node;
  }
  createGain(): FakeNode { return this.make('gain'); }
  createOscillator(): FakeNode { return this.make('osc'); }
  createBufferSource(): FakeNode { return this.make('buffer'); }
  createBiquadFilter(): FakeNode { return this.make('biquad'); }
  createDynamicsCompressor(): FakeNode { return this.make('compressor'); }
  createWaveShaper(): FakeNode { return this.make('shaper'); }
  createDelay(): FakeNode { return this.make('delay'); }
  createPeriodicWave(): object { return {}; }
  createBuffer(_channels: number, length: number, rate: number): FakeBuffer { return new FakeBuffer(length, rate); }

  resume(): Promise<void> {
    this.resumeCalls += 1;
    if (this.resumeRejects) return Promise.reject(new Error('NotAllowedError'));
    this.state = 'running';
    this.onstatechange?.();
    return Promise.resolve();
  }
  suspend(): Promise<void> {
    this.suspendCalls += 1;
    this.state = 'suspended';
    this.onstatechange?.();
    return Promise.resolve();
  }

  /** Source nodes audible at `t`, excluding the always-on vibrato LFO and 1-sample unlock blip. */
  liveSources(t = this.currentTime): FakeNode[] {
    return this.nodes.filter(
      (n) =>
        (n.kind === 'osc' || (n.kind === 'buffer' && (n.buffer?.length ?? 0) > 1)) &&
        n.startAt <= t &&
        n.stopAt > t &&
        Number.isFinite(n.stopAt),
    );
  }
  started(kind: string): FakeNode[] {
    return this.nodes.filter((n) => n.kind === kind && Number.isFinite(n.startAt) && (kind !== 'buffer' || (n.buffer?.length ?? 0) > 1));
  }
}
