/** Minimal hand-written AudioContext stand-in: records nodes, never makes sound. */

export class FakeParam {
  value: number;
  calls: string[] = [];
  constructor(v = 0) { this.value = v; }
  setValueAtTime(v: number, _t: number): this { this.value = v; this.calls.push('set'); return this; }
  linearRampToValueAtTime(v: number, _t: number): this { this.value = v; this.calls.push('lin'); return this; }
  exponentialRampToValueAtTime(v: number, _t: number): this {
    if (!(v > 0)) throw new Error('exponentialRamp to non-positive value');
    this.value = v; this.calls.push('exp'); return this;
  }
  setTargetAtTime(v: number, _t: number, _tc: number): this { this.value = v; this.calls.push('target'); return this; }
  cancelScheduledValues(_t: number): this { this.calls.push('cancel'); return this; }
}

export class FakeNode {
  readonly outputs: FakeNode[] = [];
  disconnected = false;
  started = false;
  stopped = false;
  onended: (() => void) | null = null;
  [key: string]: unknown;
  constructor(readonly kind: string, readonly ctx: FakeContext, params: Record<string, number> = {}) {
    for (const [k, v] of Object.entries(params)) this[k] = new FakeParam(v);
    ctx.created.push(this);
    ctx.count[kind] = (ctx.count[kind] ?? 0) + 1;
  }
  connect(n: FakeNode | FakeParam): FakeNode | FakeParam { if (n instanceof FakeNode) this.outputs.push(n); return n; }
  disconnect(): void { this.disconnected = true; }
  start(): void { this.started = true; }
  stop(): void { this.stopped = true; }
}

export class FakeContext {
  currentTime = 0;
  sampleRate = 8000;
  state: 'suspended' | 'running' | 'closed' = 'suspended';
  onstatechange: (() => void) | null = null;
  readonly created: FakeNode[] = [];
  readonly count: Record<string, number> = {};
  readonly destination = new FakeNode('destination', this);
  resumeCalls = 0;
  suspendCalls = 0;
  closeCalls = 0;

  async resume(): Promise<void> { this.resumeCalls++; this.state = 'running'; this.onstatechange?.(); }
  async suspend(): Promise<void> { this.suspendCalls++; this.state = 'suspended'; this.onstatechange?.(); }
  async close(): Promise<void> { this.closeCalls++; this.state = 'closed'; }

  createGain() { return new FakeNode('gain', this, { gain: 1 }); }
  createOscillator() { return new FakeNode('osc', this, { frequency: 440, detune: 0 }); }
  createBiquadFilter() { return new FakeNode('filter', this, { frequency: 350, Q: 1, gain: 0, detune: 0 }); }
  createBufferSource() { return new FakeNode('bufsrc', this, { playbackRate: 1, detune: 0 }); }
  createConvolver() { return new FakeNode('convolver', this); }
  createDynamicsCompressor() {
    return new FakeNode('comp', this, { threshold: -24, knee: 30, ratio: 12, attack: 0.003, release: 0.25 });
  }
  createAnalyser() { return new FakeNode('analyser', this); }
  createMediaElementSource(el: unknown) { const n = new FakeNode('mediasrc', this); n.el = el; return n; }
  createStereoPanner() { return new FakeNode('panner', this, { pan: 0 }); }
  createDelay() { return new FakeNode('delay', this, { delayTime: 0 }); }
  createWaveShaper() { const n = new FakeNode('shaper', this); n.curve = null; n.oversample = 'none'; return n; }
  createBuffer(channels: number, length: number, sampleRate: number) {
    const data = Array.from({ length: channels }, () => new Float32Array(length));
    return {
      numberOfChannels: channels, length, sampleRate, duration: length / sampleRate,
      getChannelData: (i: number) => data[i] as Float32Array,
    };
  }

  /** All nodes of a kind. */
  of(kind: string): FakeNode[] { return this.created.filter((n) => n.kind === kind); }
}

export function fakeFactory(): { make: () => AudioContext; ctx: () => FakeContext } {
  let last: FakeContext | null = null;
  return {
    make: () => { last = new FakeContext(); return last as unknown as AudioContext; },
    ctx: () => { if (!last) throw new Error('no context created yet'); return last; },
  };
}
