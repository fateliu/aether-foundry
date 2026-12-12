/**
 * 《星核产线 / Aether Foundry》— 程序化音频引擎：全部音效由 Web Audio API 实时合成，
 * 无音频文件 / 无 base64 采样 / 无项目内导入；SSR 安全，模块顶层不触碰 window / AudioContext。
 * 音色：place 金属咔嗒+上滑 / remove 反向低咔嗒+气声 / rotate 齿轮吱呀 / click 高频 tick /
 * error 双降音 / research 钟形琶音 / tech 三音和弦长尾 / blueprint 机械落位 / alarm 中频方波脉冲 / night 呼呼风声。
 */

export type SoundId =
  | 'place' | 'remove' | 'rotate' | 'click' | 'error'
  | 'research' | 'tech' | 'blueprint' | 'alarm' | 'night';

export interface AudioOptions {
  enabled: boolean;
}

type AudioCtor = typeof AudioContext;

interface ToneSpec {
  t0: number; dur: number; wave: OscillatorType; freq: number; peak: number; attack: number; dest: AudioNode;
  freqTo?: number; detune?: number; pan?: number;
}

interface NoiseSpec {
  t0: number; dur: number; type: BiquadFilterType; freq: number; peak: number; dest: AudioNode;
  attack?: number; q?: number; freqTo?: number; brown?: boolean;
}

const MASTER_LEVEL = 0.5; const MAX_VOICES = 28;
const SILENCE = 0.0001;

/** 同类音效最小间隔（秒）：连点 / 连续建造时避免削波 */
const THROTTLE: Readonly<Record<SoundId, number>> = {
  place: 0.03, remove: 0.04, rotate: 0.03, click: 0.02, error: 0.12,
  research: 0.1, tech: 0.25, blueprint: 0.12, alarm: 0.35, night: 0.4,
};

function clamp01(v: number): number {
  return Number.isFinite(v) ? (v < 0 ? 0 : v > 1 ? 1 : v) : 0;
}

export class AudioEngine {
  private options: AudioOptions;
  private ctx: AudioContext | null = null; private master: GainNode | null = null;
  private white: AudioBuffer | null = null; private brown: AudioBuffer | null = null;
  private humGain: GainNode | null = null; private humDepth: GainNode | null = null;
  private humFilter: BiquadFilterNode | null = null;
  private humA: OscillatorNode | null = null; private humB: OscillatorNode | null = null;
  private humSine: OscillatorNode | null = null; private humLfo: OscillatorNode | null = null;
  private windGain: GainNode | null = null; private windFilter: BiquadFilterNode | null = null;
  private windSrc: AudioBufferSourceNode | null = null;
  private voices = 0;
  private lastAt = new Map<SoundId, number>();

  constructor(options?: Partial<AudioOptions>) {
    this.options = { enabled: options?.enabled ?? true };
  }

  /** 必须在用户手势(click/keydown)里调用一次；重复调用安全 */
  init(): void {
    const scope = globalThis as typeof globalThis & { webkitAudioContext?: AudioCtor };
    const Ctor: AudioCtor | undefined = typeof AudioContext !== 'undefined' ? AudioContext : scope.webkitAudioContext;
    if (!Ctor) return;
    if (!this.ctx) {
      let made: AudioContext;
      try { made = new Ctor({ latencyHint: 'interactive' }); } catch { return; }
      this.ctx = made;
      this.buildGraph(made);
    }
    const ctx = this.ctx;
    if (ctx && ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
    this.applyMaster();
  }

  get ready(): boolean { return this.ctx !== null && this.ctx.state === 'running'; }

  setEnabled(on: boolean): void {
    this.options.enabled = on;
    if (on) this.init();
    this.applyMaster();
  }

  get enabled(): boolean { return this.options.enabled; }

  play(id: SoundId): void {
    const ctx = this.ctx;
    const dest = this.master;
    if (!ctx || !dest || ctx.state === 'closed' || !this.options.enabled) return;
    const t0 = ctx.currentTime;
    const prev = this.lastAt.get(id);
    if (prev !== undefined && t0 - prev < THROTTLE[id]) return;
    if (this.voices >= MAX_VOICES) return;
    this.lastAt.set(id, t0);
    switch (id) {
      case 'place': return this.sfxPlace(dest, t0);
      case 'remove': return this.sfxRemove(dest, t0);
      case 'rotate': return this.sfxRotate(dest, t0);
      case 'click': return this.sfxClick(dest, t0);
      case 'error': return this.sfxError(dest, t0);
      case 'research': return this.sfxResearch(dest, t0);
      case 'tech': return this.sfxTech(dest, t0);
      case 'blueprint': return this.sfxBlueprint(dest, t0);
      case 'alarm': return this.sfxAlarm(dest, t0);
      case 'night': return this.sfxNight(dest, t0);
    }
  }

  /** 低频运转底噪：satisfaction 决定音高/亮度，intensity01 决定音量与晃动（每帧调用，禁止建节点） */
  setFactoryHum(satisfaction: number, intensity01: number): void {
    const ctx = this.ctx;
    const gain = this.humGain;
    const filter = this.humFilter;
    if (!ctx || !gain || !filter) return;
    const sat = clamp01(satisfaction);
    const inten = clamp01(intensity01);
    const now = ctx.currentTime;
    gain.gain.setTargetAtTime(this.options.enabled ? 0.02 + 0.05 * inten : 0, now, 0.15);
    filter.frequency.setTargetAtTime(240 + 900 * sat, now, 0.2);
    filter.Q.setTargetAtTime(0.7 + 2.2 * sat, now, 0.2);
    this.humDepth?.gain.setTargetAtTime(0.001 + 0.012 * inten, now, 0.3);
    this.humB?.detune.setTargetAtTime(6 + 14 * inten, now, 0.3);
    this.humSine?.frequency.setTargetAtTime(110 + 8 * sat, now, 0.3);
  }

  /** 环境风声（夜晚）0..1 */
  setWind(amount01: number): void {
    const ctx = this.ctx;
    const gain = this.windGain;
    const filter = this.windFilter;
    if (!ctx || !gain || !filter) return;
    const amount = clamp01(amount01);
    const now = ctx.currentTime;
    gain.gain.setTargetAtTime(this.options.enabled ? 0.06 * amount : 0, now, 0.25);
    filter.frequency.setTargetAtTime(260 + 520 * amount, now, 0.3);
    filter.Q.setTargetAtTime(0.5 + 1.1 * amount, now, 0.3);
  }

  dispose(): void {
    const ctx = this.ctx;
    for (const src of [this.humA, this.humB, this.humSine, this.humLfo, this.windSrc]) {
      if (!src) continue;
      try { src.stop(); } catch { /* 未启动或已停止 */ }
      try { src.disconnect(); } catch { /* 已断开 */ }
    }
    for (const node of [this.humGain, this.humFilter, this.humDepth, this.windGain, this.windFilter, this.master]) {
      try { node?.disconnect(); } catch { /* 已断开 */ }
    }
    this.humA = null; this.humB = null; this.humSine = null; this.humLfo = null;
    this.humDepth = null; this.humFilter = null; this.humGain = null;
    this.windSrc = null; this.windFilter = null; this.windGain = null;
    this.master = null; this.white = null; this.brown = null;
    this.voices = 0;
    this.lastAt.clear();
    this.ctx = null;
    if (ctx) void ctx.close().catch(() => undefined);
  }

  // ------------------------------------------------------------------ 音频图

  private buildGraph(ctx: AudioContext): void {
    const master = ctx.createGain();
    master.gain.value = this.options.enabled ? MASTER_LEVEL : 0;
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -14; limiter.knee.value = 8; limiter.ratio.value = 4;
    limiter.attack.value = 0.004; limiter.release.value = 0.18;
    master.connect(limiter);
    limiter.connect(ctx.destination);
    this.master = master;
    this.white = this.makeNoise(ctx, 1.2, false);
    this.brown = this.makeNoise(ctx, 3, true);

    const mkOsc = (wave: OscillatorType, freq: number, detune: number, out: AudioNode): OscillatorNode => {
      const osc = ctx.createOscillator();
      osc.type = wave; osc.frequency.value = freq; osc.detune.value = detune;
      osc.connect(out);
      osc.start();
      return osc;
    };
    // 运转底噪：双 sawtooth(≈55Hz 失谐) + 110Hz 正弦 → lowpass → gain → master
    const humGain = ctx.createGain();
    humGain.gain.value = 0;
    humGain.connect(master);
    const humFilter = ctx.createBiquadFilter();
    humFilter.type = 'lowpass'; humFilter.frequency.value = 420; humFilter.Q.value = 0.8;
    humFilter.connect(humGain);
    const humDepth = ctx.createGain();
    humDepth.gain.value = 0.006;
    humDepth.connect(humGain.gain);
    this.humA = mkOsc('sawtooth', 55, 0, humFilter);
    this.humB = mkOsc('sawtooth', 55.15, 6, humFilter);
    this.humSine = mkOsc('sine', 110, -6, humFilter);
    this.humLfo = mkOsc('sine', 0.37, 0, humDepth);
    this.humGain = humGain; this.humFilter = humFilter; this.humDepth = humDepth;

    // 夜晚风：循环棕噪 → lowpass → gain → master
    const windGain = ctx.createGain();
    windGain.gain.value = 0;
    windGain.connect(master);
    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'lowpass'; windFilter.frequency.value = 360; windFilter.Q.value = 0.6;
    windFilter.connect(windGain);
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = this.brown;
    windSrc.loop = true;
    windSrc.connect(windFilter);
    windSrc.start();
    this.windGain = windGain; this.windFilter = windFilter; this.windSrc = windSrc;
  }

  private applyMaster(): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) return;
    master.gain.setTargetAtTime(this.options.enabled ? MASTER_LEVEL : 0, ctx.currentTime, 0.02);
  }

  private makeNoise(ctx: AudioContext, seconds: number, brown: boolean): AudioBuffer {
    const rate = ctx.sampleRate > 0 ? ctx.sampleRate : 44100;
    const len = Math.max(1, Math.floor(rate * seconds));
    const buffer = ctx.createBuffer(1, len, rate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i += 1) {
      const w = Math.random() * 2 - 1;
      if (brown) last = (last + 0.02 * w) / 1.02;
      data[i] = brown ? last * 3.2 : w;
    }
    return buffer;
  }

  // ----------------------------------------------------------------- 发声部

  private track(source: AudioScheduledSourceNode, ...nodes: AudioNode[]): void {
    this.voices += 1;
    source.onended = () => {
      this.voices = Math.max(0, this.voices - 1);
      for (const node of [...nodes, source]) {
        try { node.disconnect(); } catch { /* 已断开 */ }
      }
    };
  }

  private tone(s: ToneSpec): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const osc = ctx.createOscillator();
    osc.type = s.wave;
    osc.frequency.setValueAtTime(Math.max(20, s.freq), s.t0);
    if (s.freqTo !== undefined) osc.frequency.exponentialRampToValueAtTime(Math.max(20, s.freqTo), s.t0 + s.dur);
    if (s.detune !== undefined) osc.detune.setValueAtTime(s.detune, s.t0);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(SILENCE, s.t0);
    gain.gain.linearRampToValueAtTime(s.peak, s.t0 + s.attack);
    gain.gain.exponentialRampToValueAtTime(SILENCE, s.t0 + s.attack + s.dur);
    let tail: AudioNode = gain;
    if (s.pan !== undefined) {
      const panner = ctx.createStereoPanner();
      panner.pan.value = s.pan;
      gain.connect(panner);
      tail = panner;
    }
    osc.connect(gain); tail.connect(s.dest);
    osc.start(s.t0);
    osc.stop(s.t0 + s.attack + s.dur + 0.03);
    this.track(osc, gain, tail);
  }

  private noise(s: NoiseSpec): void {
    const ctx = this.ctx;
    const buffer = s.brown === true ? this.brown : this.white;
    if (!ctx || !buffer) return;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = s.type;
    filter.frequency.setValueAtTime(Math.max(40, s.freq), s.t0);
    filter.Q.value = s.q ?? 0.9;
    if (s.freqTo !== undefined) filter.frequency.exponentialRampToValueAtTime(Math.max(40, s.freqTo), s.t0 + s.dur);
    const attack = s.attack ?? 0.004;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(SILENCE, s.t0);
    gain.gain.linearRampToValueAtTime(s.peak, s.t0 + attack);
    gain.gain.exponentialRampToValueAtTime(SILENCE, s.t0 + attack + s.dur);
    src.connect(filter); filter.connect(gain); gain.connect(s.dest);
    src.start(s.t0);
    src.stop(s.t0 + attack + s.dur + 0.03);
    this.track(src, filter, gain);
  }

  // ------------------------------------------------------------------- 音效

  private sfxPlace(d: AudioNode, t: number): void {
    this.noise({ t0: t, dur: 0.03, type: 'bandpass', freq: 2600, q: 1.6, peak: 0.34, dest: d });
    this.tone({ t0: t, dur: 0.06, wave: 'sine', freq: 220, freqTo: 180, peak: 0.24, attack: 0.003, dest: d });
    this.noise({ t0: t, dur: 0.02, type: 'highpass', freq: 5200, peak: 0.1, dest: d });
  }
  private sfxRemove(d: AudioNode, t: number): void {
    this.noise({ t0: t, dur: 0.07, type: 'lowpass', freq: 400, freqTo: 190, peak: 0.3, dest: d });
    this.tone({ t0: t + 0.01, dur: 0.1, wave: 'sine', freq: 150, freqTo: 60, peak: 0.26, attack: 0.004, dest: d });
    this.noise({ t0: t + 0.04, dur: 0.14, type: 'highpass', freq: 2200, peak: 0.06, attack: 0.01, dest: d });
  }
  private sfxRotate(d: AudioNode, t: number): void {
    this.tone({ t0: t, dur: 0.028, wave: 'square', freq: 1420, freqTo: 1580, peak: 0.1, attack: 0.002, dest: d });
    this.tone({ t0: t + 0.012, dur: 0.03, wave: 'square', freq: 1880, freqTo: 1700, peak: 0.07, attack: 0.002, pan: 0.15, dest: d });
    this.noise({ t0: t, dur: 0.05, type: 'highpass', freq: 3400, peak: 0.05, dest: d });
  }
  private sfxClick(d: AudioNode, t: number): void {
    this.noise({ t0: t, dur: 0.012, type: 'highpass', freq: 4400, peak: 0.18, dest: d });
    this.tone({ t0: t, dur: 0.018, wave: 'square', freq: 3400, freqTo: 2900, peak: 0.08, attack: 0.001, dest: d });
  }
  private sfxError(d: AudioNode, t: number): void {
    this.tone({ t0: t, dur: 0.11, wave: 'square', freq: 180, freqTo: 120, peak: 0.16, attack: 0.004, dest: d });
    this.tone({ t0: t + 0.13, dur: 0.12, wave: 'square', freq: 180, freqTo: 120, peak: 0.13, attack: 0.004, dest: d });
  }
  private sfxResearch(d: AudioNode, t: number): void {
    const notes = [523.25, 659.25, 783.99];
    for (let i = 0; i < notes.length; i += 1) {
      const at = t + i * 0.09;
      this.tone({ t0: at, dur: 0.35, wave: 'triangle', freq: notes[i], peak: 0.13, attack: 0.012, pan: -0.25 + i * 0.25, dest: d });
      this.tone({ t0: at, dur: 0.3, wave: 'sine', freq: notes[i], detune: 9, peak: 0.07, attack: 0.02, dest: d });
    }
    this.noise({ t0: t + 0.02, dur: 0.5, type: 'highpass', freq: 5200, peak: 0.035, attack: 0.06, dest: d });
  }
  private sfxTech(d: AudioNode, t: number): void {
    const triad = [392, 466.16, 587.33];
    for (let i = 0; i < triad.length; i += 1) {
      this.tone({ t0: t + i * 0.02, dur: 1.2, wave: 'triangle', freq: triad[i], peak: 0.11, attack: 0.022, pan: -0.3 + i * 0.3, dest: d });
    }
    this.tone({ t0: t, dur: 1.4, wave: 'sine', freq: 98, peak: 0.12, attack: 0.03, dest: d });
    this.noise({ t0: t, dur: 0.6, type: 'highpass', freq: 3600, peak: 0.03, attack: 0.02, dest: d });
  }
  private sfxBlueprint(d: AudioNode, t: number): void {
    for (let i = 0; i < 5; i += 1) {
      const at = t + i * 0.025;
      this.tone({ t0: at, dur: 0.03, wave: 'square', freq: 880 * Math.pow(1.12, i), peak: 0.09, attack: 0.002, dest: d });
      this.noise({ t0: at, dur: 0.012, type: 'highpass', freq: 3800, peak: 0.09, dest: d });
    }
  }
  private sfxAlarm(d: AudioNode, t: number): void {
    this.tone({ t0: t, dur: 0.09, wave: 'square', freq: 660, peak: 0.14, attack: 0.004, dest: d });
    this.tone({ t0: t + 0.19, dur: 0.09, wave: 'square', freq: 660, peak: 0.14, attack: 0.004, dest: d });
    this.noise({ t0: t, dur: 0.3, type: 'bandpass', freq: 1200, q: 2, peak: 0.05, dest: d });
  }
  private sfxNight(d: AudioNode, t: number): void {
    this.noise({ t0: t, dur: 1.5, type: 'lowpass', freq: 700, freqTo: 90, q: 0.7, peak: 0.3, attack: 0.35, brown: true, dest: d });
    this.tone({ t0: t + 0.1, dur: 1.2, wave: 'sine', freq: 70, freqTo: 46, peak: 0.1, attack: 0.4, dest: d });
  }
}
