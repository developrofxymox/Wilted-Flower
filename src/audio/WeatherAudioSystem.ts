export interface WeatherAudioState {
  rainIntensity: number;  // 0..1 (0 = dry, 1 = heavy thunderstorm downpour)
  windIntensity: number;  // 0..1 (dynamic gusts)
  inDungeon: boolean;     // muffles rain & thunder through stone (low-pass ~380Hz + reduced gain)
  isPaused: boolean;
}

const STORAGE_KEY_AMBIENCE_VOL = 'ascii-engine.ambience-volume';
const STORAGE_KEY_MUTED = 'ascii-engine.audio-muted';
const DEFAULT_AMBIENCE_VOLUME = 0.48;

const LOOP_SECONDS = 4.0;
const LOOP_XFADE_SECONDS = 0.15;

const OUTDOOR_CUTOFF_HZ = 14000;
const DUNGEON_CUTOFF_HZ = 360;
const OUTDOOR_BUS_GAIN = 1.0;
const DUNGEON_BUS_GAIN = 0.56;
const PAUSE_DUCK_FACTOR = 0.68;

const PARAM_UPDATE_INTERVAL_SEC = 0.032; // ~30Hz smooth wind breathing without automation spam

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function readStoredNumber(key: string, fallback: number): number {
  try {
    if (typeof localStorage === 'undefined') return fallback;
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    const parsed = Number.parseFloat(raw);
    return Number.isFinite(parsed) ? clamp01(parsed) : fallback;
  } catch {
    return fallback;
  }
}

function writeStoredValue(key: string, value: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(key, value);
  } catch {
    // Ignore storage quota or private browsing errors.
  }
}

function readStoredMuted(): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    return localStorage.getItem(STORAGE_KEY_MUTED) === 'true';
  } catch {
    return false;
  }
}

export class WeatherAudioSystem {
  private ctx: AudioContext | null;
  private disposed: boolean;

  private ambienceVolume: number;
  private muted: boolean;

  // Pre-generated 4-second seamless stereo noise loops (created once in unlock)
  private pinkBuffer: AudioBuffer | null;
  private brownBuffer: AudioBuffer | null;

  // Continuous looping bed sources
  private rainPatterSource: AudioBufferSourceNode | null;
  private rainShowerSource: AudioBufferSourceNode | null;
  private windHowlSource: AudioBufferSourceNode | null;
  private windLowSource: AudioBufferSourceNode | null;

  // Rain bed nodes
  private rainPatterHpf: BiquadFilterNode | null;
  private rainPatterBpf: BiquadFilterNode | null;
  private rainPatterShelf: BiquadFilterNode | null;
  private rainPatterGain: GainNode | null;

  private rainShowerHpf: BiquadFilterNode | null;
  private rainShowerLpf: BiquadFilterNode | null;
  private rainShowerGain: GainNode | null;

  // Wind gust bed nodes
  private windHowlBpf: BiquadFilterNode | null;
  private windHowlGain: GainNode | null;
  private windLowBpf: BiquadFilterNode | null;
  private windLowGain: GainNode | null;

  // Shared weather & thunder mastering chain
  private thunderBusGain: GainNode | null;
  private weatherPreBus: GainNode | null;
  private dungeonFilter: BiquadFilterNode | null;
  private dungeonGain: GainNode | null;
  private limiter: DynamicsCompressorNode | null;
  private masterGain: GainNode | null;

  // Zero-allocation dynamic state for update()
  private windPhase: number;
  private paramAccum: number;
  private lastInDungeon: boolean;
  private lastPaused: boolean;
  private lastAppliedMasterGain: number;
  private lastAppliedDungeonCutoff: number;
  private lastAppliedDungeonGain: number;
  private rngState: number;

  public constructor() {
    this.ctx = null;
    this.disposed = false;

    this.ambienceVolume = readStoredNumber(STORAGE_KEY_AMBIENCE_VOL, DEFAULT_AMBIENCE_VOLUME);
    this.muted = readStoredMuted();

    this.pinkBuffer = null;
    this.brownBuffer = null;

    this.rainPatterSource = null;
    this.rainShowerSource = null;
    this.windHowlSource = null;
    this.windLowSource = null;

    this.rainPatterHpf = null;
    this.rainPatterBpf = null;
    this.rainPatterShelf = null;
    this.rainPatterGain = null;

    this.rainShowerHpf = null;
    this.rainShowerLpf = null;
    this.rainShowerGain = null;

    this.windHowlBpf = null;
    this.windHowlGain = null;
    this.windLowBpf = null;
    this.windLowGain = null;

    this.thunderBusGain = null;
    this.weatherPreBus = null;
    this.dungeonFilter = null;
    this.dungeonGain = null;
    this.limiter = null;
    this.masterGain = null;

    this.windPhase = 0;
    this.paramAccum = PARAM_UPDATE_INTERVAL_SEC;
    this.lastInDungeon = false;
    this.lastPaused = false;
    this.lastAppliedMasterGain = -1;
    this.lastAppliedDungeonCutoff = -1;
    this.lastAppliedDungeonGain = -1;
    this.rngState = 0x2f6e2b1d;
  }

  public unlock(ctx: AudioContext): void {
    if (this.disposed) return;

    try {
      if (this.ctx) {
        if (this.ctx.state === 'suspended') {
          void this.ctx.resume().catch(() => {});
        }
        return;
      }

      this.ctx = ctx;
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }

      this.pinkBuffer = this.buildPinkNoiseBuffer(ctx);
      this.brownBuffer = this.buildBrownNoiseBuffer(ctx);

      this.buildWeatherGraph(ctx);
      this.applyMasterGain(ctx.currentTime, true);
    } catch {
      // Defensive catch if Web Audio is restricted or unavailable.
    }
  }

  public setVolume(v: number): void {
    this.ambienceVolume = clamp01(v);
    writeStoredValue(STORAGE_KEY_AMBIENCE_VOL, this.ambienceVolume.toFixed(3));
    if (this.ctx && !this.disposed) {
      this.applyMasterGain(this.ctx.currentTime, false);
    }
  }

  public getVolume(): number {
    return this.ambienceVolume;
  }

  public setMuted(muted: boolean): void {
    this.muted = Boolean(muted);
    writeStoredValue(STORAGE_KEY_MUTED, this.muted ? 'true' : 'false');
    if (this.ctx && !this.disposed) {
      this.applyMasterGain(this.ctx.currentTime, false);
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public update(dt: number, state: Readonly<WeatherAudioState>): void {
    const ctx = this.ctx;
    if (!ctx || this.disposed) return;
    if (ctx.state !== 'running') return;

    const safeDt = dt > 0 && Number.isFinite(dt) ? (dt < 0.25 ? dt : 0.25) : 0;
    const rain = clamp01(state.rainIntensity);
    const wind = clamp01(state.windIntensity);

    // Advance organic multi-harmonic wind gust phase (zero heap allocations).
    this.windPhase += safeDt * (0.42 + wind * 0.68);
    if (this.windPhase > 6283.185) {
      this.windPhase -= 6283.185;
    }

    const stateToggled =
      state.inDungeon !== this.lastInDungeon || state.isPaused !== this.lastPaused;
    this.lastInDungeon = state.inDungeon;
    this.lastPaused = state.isPaused;

    this.paramAccum += safeDt;
    if (!stateToggled && this.paramAccum < PARAM_UPDATE_INTERVAL_SEC) {
      return;
    }
    this.paramAccum = 0;

    const now = ctx.currentTime;

    try {
      // 1. Rain bed: meditative patter on standard acts, fuller heavy storm wash when rain > 0.65
      if (this.rainPatterGain && this.rainPatterBpf && this.rainShowerGain) {
        const stormSurge = rain > 0.65 ? (rain - 0.65) / 0.35 : 0;
        const patterTarget = rain > 0.002 ? Math.pow(rain, 0.85) * (0.24 + stormSurge * 0.10) : 0;
        const patterCenterHz = lerp(1650, 2850, rain);
        const showerTarget = rain > 0.002 ? Math.pow(rain, 1.35) * (0.27 + stormSurge * 0.16) : 0;

        this.rainPatterGain.gain.setTargetAtTime(patterTarget, now, 0.24);
        this.rainPatterBpf.frequency.setTargetAtTime(patterCenterHz, now, 0.28);
        this.rainShowerGain.gain.setTargetAtTime(showerTarget, now, 0.28);
      }

      // 2. Atmospheric breeze (calm sigh on standard acts; fuller mountain gale howl when wind > 0.55)
      if (this.windHowlBpf && this.windHowlGain && this.windLowBpf && this.windLowGain) {
        const gSlow = 0.5 + 0.5 * Math.sin(this.windPhase * 0.48);
        const gMid = 0.5 + 0.5 * Math.sin(this.windPhase * 1.12 + 1.25);
        const gFast = 0.5 + 0.5 * Math.sin(this.windPhase * 2.05 + 2.6);
        const gust = gSlow * 0.58 + gMid * 0.30 + gFast * 0.12;
        const galeSurge = wind > 0.55 ? (wind - 0.55) / 0.45 : 0;

        const howlFreq = 155 + (wind * 0.55 + gust * 0.45) * (210 + galeSurge * 120);
        const lowFreq = 125 + (wind * 0.50 + gust * 0.50) * (145 + galeSurge * 65);

        const gustEnvelope = 0.45 + 0.55 * gust;
        const howlTarget = wind > 0.002 ? Math.pow(wind, 1.15) * (0.075 + galeSurge * 0.085) * gustEnvelope : 0;
        const lowTarget = wind > 0.002 ? Math.pow(wind, 1.0) * (0.095 + galeSurge * 0.095) * (0.50 + 0.50 * gSlow) : 0;

        this.windHowlBpf.frequency.setTargetAtTime(howlFreq, now, 0.24);
        this.windHowlGain.gain.setTargetAtTime(howlTarget, now, 0.26);
        this.windLowBpf.frequency.setTargetAtTime(lowFreq, now, 0.28);
        this.windLowGain.gain.setTargetAtTime(lowTarget, now, 0.30);
      }

      // 3. Dungeon stone-muffle filter (14000Hz outdoors <-> 360Hz in dungeons)
      if (this.dungeonFilter && this.dungeonGain) {
        const targetCutoff = state.inDungeon ? DUNGEON_CUTOFF_HZ : OUTDOOR_CUTOFF_HZ;
        const targetGain = state.inDungeon ? DUNGEON_BUS_GAIN : OUTDOOR_BUS_GAIN;

        if (Math.abs(targetCutoff - this.lastAppliedDungeonCutoff) > 1) {
          this.dungeonFilter.frequency.setTargetAtTime(targetCutoff, now, 0.28);
          this.lastAppliedDungeonCutoff = targetCutoff;
        }
        if (Math.abs(targetGain - this.lastAppliedDungeonGain) > 0.002) {
          this.dungeonGain.gain.setTargetAtTime(targetGain, now, 0.28);
          this.lastAppliedDungeonGain = targetGain;
        }
      }

      // 4. Master ambience volume + pause ducking
      this.applyMasterGain(now, false);
    } catch {
      // Defensive catch for audio parameter scheduling.
    }
  }

  public triggerThunder(distance01: number): void {
    const ctx = this.ctx;
    if (!ctx || this.disposed || !this.thunderBusGain) return;
    if (!this.pinkBuffer || !this.brownBuffer) return;
    if (ctx.state !== 'running') return;

    try {
      const d = clamp01(distance01);
      const now = ctx.currentTime;
      const distScale = 1.0 - d * 0.56;
      const stereoPan = (this.nextRand() * 2 - 1) * lerp(0.28, 0.62, d);

      // ======================================================================
      // LAYER 1: Lightning Crack / Whip Snap (strongest when distance01 < 0.45)
      // Rapid staccato burst of bandpassed crackle (600-2400Hz) with 2-3 micro-peaks over 0.0-0.45s
      // ======================================================================
      const crackWeight =
        d < 0.45
          ? (1.0 - d / 0.45) * 0.85 + 0.15
          : Math.max(0, (0.72 - d) / 0.27) * 0.15;

      if (crackWeight > 0.02) {
        const crackSrc = ctx.createBufferSource();
        crackSrc.buffer = this.pinkBuffer;
        crackSrc.loop = true;

        const crackBp = ctx.createBiquadFilter();
        crackBp.type = 'bandpass';
        const crackStartHz = lerp(2350, 1250, d) * (0.9 + this.nextRand() * 0.2);
        const crackEndHz = lerp(850, 600, d);
        crackBp.frequency.setValueAtTime(crackStartHz, now);
        crackBp.frequency.exponentialRampToValueAtTime(crackEndHz, now + 0.44);
        crackBp.Q.setValueAtTime(1.35, now);

        const crackEnv = ctx.createGain();
        const peak1 = 0.85 * crackWeight * distScale;
        const peak2 = peak1 * (0.64 + this.nextRand() * 0.24);
        const peak3 = peak1 * (0.38 + this.nextRand() * 0.2);

        const p2Time = now + 0.11 + this.nextRand() * 0.05;
        const p3Time = now + 0.24 + this.nextRand() * 0.07;

        crackEnv.gain.setValueAtTime(0.0001, now);
        crackEnv.gain.linearRampToValueAtTime(peak1, now + 0.006);
        crackEnv.gain.exponentialRampToValueAtTime(Math.max(0.001, peak1 * 0.16), p2Time - 0.015);
        crackEnv.gain.linearRampToValueAtTime(peak2, p2Time);
        crackEnv.gain.exponentialRampToValueAtTime(Math.max(0.001, peak2 * 0.2), p3Time - 0.018);
        crackEnv.gain.linearRampToValueAtTime(peak3, p3Time);
        crackEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.46);

        crackSrc.connect(crackBp);
        crackBp.connect(crackEnv);
        this.connectWithPan(ctx, crackEnv, this.thunderBusGain, stereoPan, now);

        const offset1 = this.nextRand() * (LOOP_SECONDS - 0.5);
        crackSrc.start(now, offset1);
        crackSrc.stop(now + 0.5);
      }

      // ======================================================================
      // LAYER 2: Mid-Band Rolling Crackling Body (0.15s - 3.2s)
      // Modulated low-passed noise (220-650Hz scaled by distance) with irregular thunder-echo surges
      // ======================================================================
      const bodyStart = now + 0.12 + d * 0.06;
      const bodyEnd = now + 2.95 + this.nextRand() * 0.35; // ~3.0-3.3s

      const bodySrc = ctx.createBufferSource();
      bodySrc.buffer = this.pinkBuffer;
      bodySrc.loop = true;

      const bodyLpf = ctx.createBiquadFilter();
      bodyLpf.type = 'lowpass';
      const baseBodyHz = lerp(650, 235, d);
      bodyLpf.frequency.setValueAtTime(baseBodyHz, bodyStart);
      bodyLpf.frequency.linearRampToValueAtTime(baseBodyHz * 0.72, bodyStart + 0.75);
      bodyLpf.frequency.linearRampToValueAtTime(baseBodyHz * 0.94, bodyStart + 1.25);
      bodyLpf.frequency.exponentialRampToValueAtTime(Math.max(150, baseBodyHz * 0.42), bodyEnd);
      bodyLpf.Q.setValueAtTime(1.15, bodyStart);

      const bodyEnv = ctx.createGain();
      const bodyPeak = 0.78 * distScale;
      const surge1T = bodyStart + 0.24 + this.nextRand() * 0.12;
      const dip1T = surge1T + 0.38 + this.nextRand() * 0.12;
      const surge2T = dip1T + 0.28 + this.nextRand() * 0.18;
      const dip2T = surge2T + 0.42 + this.nextRand() * 0.14;
      const surge3T = Math.min(bodyEnd - 0.55, dip2T + 0.25 + this.nextRand() * 0.15);

      bodyEnv.gain.setValueAtTime(0.0001, bodyStart);
      bodyEnv.gain.linearRampToValueAtTime(bodyPeak, surge1T);
      bodyEnv.gain.linearRampToValueAtTime(bodyPeak * 0.36, dip1T);
      bodyEnv.gain.linearRampToValueAtTime(bodyPeak * (0.62 + this.nextRand() * 0.18), surge2T);
      bodyEnv.gain.linearRampToValueAtTime(bodyPeak * 0.22, dip2T);
      bodyEnv.gain.linearRampToValueAtTime(bodyPeak * (0.38 + this.nextRand() * 0.14), surge3T);
      bodyEnv.gain.exponentialRampToValueAtTime(0.0001, bodyEnd);

      bodySrc.connect(bodyLpf);
      bodyLpf.connect(bodyEnv);
      this.connectWithPan(ctx, bodyEnv, this.thunderBusGain, stereoPan * 0.65, bodyStart);

      const offset2 = this.nextRand() * (LOOP_SECONDS - 0.5);
      bodySrc.start(bodyStart, offset2);
      bodySrc.stop(bodyEnd + 0.08);

      // ======================================================================
      // LAYER 3: Deep Sub-Bass Tectonic Boom (3.5s - 6.5s)
      // Warm low-passed brown noise (38-110Hz) + subtle sub-sine swell
      // ======================================================================
      const boomStart = now + 0.06 + d * 0.1;
      const rawBoomDuration = lerp(3.8, 6.2, d) + (this.nextRand() - 0.5) * 0.4;
      const boomLen = Math.max(3.5, Math.min(6.5, rawBoomDuration));
      const boomEnd = boomStart + boomLen;

      const subNoiseSrc = ctx.createBufferSource();
      subNoiseSrc.buffer = this.brownBuffer;
      subNoiseSrc.loop = true;

      const subLpf = ctx.createBiquadFilter();
      subLpf.type = 'lowpass';
      const subStartHz = lerp(110, 62, d);
      subLpf.frequency.setValueAtTime(subStartHz, boomStart);
      subLpf.frequency.exponentialRampToValueAtTime(38, boomEnd);
      subLpf.Q.setValueAtTime(1.25, boomStart);

      const subEnv = ctx.createGain();
      const subPeak = 1.1 * distScale;
      const rumbleDipT = boomStart + boomLen * 0.24;
      const rumbleSwellT = boomStart + boomLen * 0.38;

      subEnv.gain.setValueAtTime(0.0001, boomStart);
      subEnv.gain.linearRampToValueAtTime(subPeak, boomStart + 0.34);
      subEnv.gain.linearRampToValueAtTime(subPeak * 0.52, rumbleDipT);
      subEnv.gain.linearRampToValueAtTime(subPeak * 0.68, rumbleSwellT);
      subEnv.gain.exponentialRampToValueAtTime(0.0001, boomEnd);

      subNoiseSrc.connect(subLpf);
      subLpf.connect(subEnv);
      subEnv.connect(this.thunderBusGain);

      const offset3 = this.nextRand() * (LOOP_SECONDS - 0.5);
      subNoiseSrc.start(boomStart, offset3);
      subNoiseSrc.stop(boomEnd + 0.08);

      // Subtle chest-vibrating sub-sine tectonic swell
      const subOsc = ctx.createOscillator();
      subOsc.type = 'sine';
      subOsc.frequency.setValueAtTime(lerp(66, 52, d), boomStart);
      subOsc.frequency.exponentialRampToValueAtTime(36, boomStart + 2.2);

      const subOscEnv = ctx.createGain();
      const oscPeak = 0.26 * distScale;
      const subOscDur = Math.min(4.2, boomLen * 0.8);
      subOscEnv.gain.setValueAtTime(0.0001, boomStart);
      subOscEnv.gain.linearRampToValueAtTime(oscPeak, boomStart + 0.26);
      subOscEnv.gain.exponentialRampToValueAtTime(0.0001, boomStart + subOscDur);

      subOsc.connect(subOscEnv);
      subOscEnv.connect(this.thunderBusGain);
      subOsc.start(boomStart);
      subOsc.stop(boomStart + subOscDur + 0.08);
    } catch {
      // Never throw on thunder trigger.
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    try {
      this.stopSource(this.rainPatterSource);
      this.stopSource(this.rainShowerSource);
      this.stopSource(this.windHowlSource);
      this.stopSource(this.windLowSource);

      this.disconnectNode(this.rainPatterHpf);
      this.disconnectNode(this.rainPatterBpf);
      this.disconnectNode(this.rainPatterShelf);
      this.disconnectNode(this.rainPatterGain);

      this.disconnectNode(this.rainShowerHpf);
      this.disconnectNode(this.rainShowerLpf);
      this.disconnectNode(this.rainShowerGain);

      this.disconnectNode(this.windHowlBpf);
      this.disconnectNode(this.windHowlGain);
      this.disconnectNode(this.windLowBpf);
      this.disconnectNode(this.windLowGain);

      this.disconnectNode(this.thunderBusGain);
      this.disconnectNode(this.weatherPreBus);
      this.disconnectNode(this.dungeonFilter);
      this.disconnectNode(this.dungeonGain);
      this.disconnectNode(this.limiter);
      this.disconnectNode(this.masterGain);
    } catch {
      // Ignore cleanup errors.
    }

    this.ctx = null;
    this.pinkBuffer = null;
    this.brownBuffer = null;

    this.rainPatterSource = null;
    this.rainShowerSource = null;
    this.windHowlSource = null;
    this.windLowSource = null;

    this.rainPatterHpf = null;
    this.rainPatterBpf = null;
    this.rainPatterShelf = null;
    this.rainPatterGain = null;

    this.rainShowerHpf = null;
    this.rainShowerLpf = null;
    this.rainShowerGain = null;

    this.windHowlBpf = null;
    this.windHowlGain = null;
    this.windLowBpf = null;
    this.windLowGain = null;

    this.thunderBusGain = null;
    this.weatherPreBus = null;
    this.dungeonFilter = null;
    this.dungeonGain = null;
    this.limiter = null;
    this.masterGain = null;
  }

  // ==========================================================================
  // GRAPH & NOISE BUFFER INITIALIZATION (runs once in unlock)
  // ==========================================================================

  private buildWeatherGraph(ctx: AudioContext): void {
    if (!this.pinkBuffer || !this.brownBuffer) return;
    const now = ctx.currentTime;

    // Master weather bus: PreBus -> Dungeon Muffle LPF -> Dungeon Gain -> Soft Limiter -> Master Gain
    const weatherPreBus = ctx.createGain();
    weatherPreBus.gain.setValueAtTime(1.0, now);

    const dungeonFilter = ctx.createBiquadFilter();
    dungeonFilter.type = 'lowpass';
    dungeonFilter.frequency.setValueAtTime(OUTDOOR_CUTOFF_HZ, now);
    dungeonFilter.Q.setValueAtTime(0.85, now);

    const dungeonGain = ctx.createGain();
    dungeonGain.gain.setValueAtTime(OUTDOOR_BUS_GAIN, now);

    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.setValueAtTime(-10, now);
    limiter.knee.setValueAtTime(14, now);
    limiter.ratio.setValueAtTime(4.5, now);
    limiter.attack.setValueAtTime(0.006, now);
    limiter.release.setValueAtTime(0.16, now);

    const masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(this.muted ? 0 : this.ambienceVolume, now);

    const thunderBusGain = ctx.createGain();
    thunderBusGain.gain.setValueAtTime(1.0, now);
    thunderBusGain.connect(weatherPreBus);

    weatherPreBus.connect(dungeonFilter);
    dungeonFilter.connect(dungeonGain);
    dungeonGain.connect(limiter);
    limiter.connect(masterGain);
    masterGain.connect(ctx.destination);

    // ------------------------------------------------------------------------
    // RAIN BED — Layer A: Crisp pink-noise rain patter (bandpassed + high-shelved)
    // ------------------------------------------------------------------------
    const rainPatterSource = ctx.createBufferSource();
    rainPatterSource.buffer = this.pinkBuffer;
    rainPatterSource.loop = true;

    const rainPatterHpf = ctx.createBiquadFilter();
    rainPatterHpf.type = 'highpass';
    rainPatterHpf.frequency.setValueAtTime(520, now);
    rainPatterHpf.Q.setValueAtTime(0.7, now);

    const rainPatterBpf = ctx.createBiquadFilter();
    rainPatterBpf.type = 'bandpass';
    rainPatterBpf.frequency.setValueAtTime(2200, now);
    rainPatterBpf.Q.setValueAtTime(0.55, now);

    const rainPatterShelf = ctx.createBiquadFilter();
    rainPatterShelf.type = 'highshelf';
    rainPatterShelf.frequency.setValueAtTime(4800, now);
    rainPatterShelf.gain.setValueAtTime(3.2, now);

    const rainPatterGain = ctx.createGain();
    rainPatterGain.gain.setValueAtTime(0, now);

    rainPatterSource.connect(rainPatterHpf);
    rainPatterHpf.connect(rainPatterBpf);
    rainPatterBpf.connect(rainPatterShelf);
    rainPatterShelf.connect(rainPatterGain);
    rainPatterGain.connect(weatherPreBus);
    rainPatterSource.start(now, 0);

    // ------------------------------------------------------------------------
    // RAIN BED — Layer B: Deep brown-noise downpour shower wash
    // ------------------------------------------------------------------------
    const rainShowerSource = ctx.createBufferSource();
    rainShowerSource.buffer = this.brownBuffer;
    rainShowerSource.loop = true;

    const rainShowerHpf = ctx.createBiquadFilter();
    rainShowerHpf.type = 'highpass';
    rainShowerHpf.frequency.setValueAtTime(140, now);

    const rainShowerLpf = ctx.createBiquadFilter();
    rainShowerLpf.type = 'lowpass';
    rainShowerLpf.frequency.setValueAtTime(980, now);
    rainShowerLpf.Q.setValueAtTime(0.7, now);

    const rainShowerGain = ctx.createGain();
    rainShowerGain.gain.setValueAtTime(0, now);

    rainShowerSource.connect(rainShowerHpf);
    rainShowerHpf.connect(rainShowerLpf);
    rainShowerLpf.connect(rainShowerGain);
    rainShowerGain.connect(weatherPreBus);
    rainShowerSource.start(now, 0.9);

    // ------------------------------------------------------------------------
    // WIND GUST BED — Resonant sweeping bandpass pink & brown layers
    // ------------------------------------------------------------------------
    const windHowlSource = ctx.createBufferSource();
    windHowlSource.buffer = this.pinkBuffer;
    windHowlSource.loop = true;

    const windHowlBpf = ctx.createBiquadFilter();
    windHowlBpf.type = 'bandpass';
    windHowlBpf.frequency.setValueAtTime(260, now);
    windHowlBpf.Q.setValueAtTime(4.0, now);

    const windHowlGain = ctx.createGain();
    windHowlGain.gain.setValueAtTime(0, now);

    windHowlSource.connect(windHowlBpf);
    windHowlBpf.connect(windHowlGain);
    windHowlGain.connect(weatherPreBus);
    windHowlSource.start(now, 1.85);

    const windLowSource = ctx.createBufferSource();
    windLowSource.buffer = this.brownBuffer;
    windLowSource.loop = true;

    const windLowBpf = ctx.createBiquadFilter();
    windLowBpf.type = 'bandpass';
    windLowBpf.frequency.setValueAtTime(210, now);
    windLowBpf.Q.setValueAtTime(2.3, now);

    const windLowGain = ctx.createGain();
    windLowGain.gain.setValueAtTime(0, now);

    windLowSource.connect(windLowBpf);
    windLowBpf.connect(windLowGain);
    windLowGain.connect(weatherPreBus);
    windLowSource.start(now, 2.7);

    // Store references
    this.weatherPreBus = weatherPreBus;
    this.dungeonFilter = dungeonFilter;
    this.dungeonGain = dungeonGain;
    this.limiter = limiter;
    this.masterGain = masterGain;
    this.thunderBusGain = thunderBusGain;

    this.rainPatterSource = rainPatterSource;
    this.rainPatterHpf = rainPatterHpf;
    this.rainPatterBpf = rainPatterBpf;
    this.rainPatterShelf = rainPatterShelf;
    this.rainPatterGain = rainPatterGain;

    this.rainShowerSource = rainShowerSource;
    this.rainShowerHpf = rainShowerHpf;
    this.rainShowerLpf = rainShowerLpf;
    this.rainShowerGain = rainShowerGain;

    this.windHowlSource = windHowlSource;
    this.windHowlBpf = windHowlBpf;
    this.windHowlGain = windHowlGain;

    this.windLowSource = windLowSource;
    this.windLowBpf = windLowBpf;
    this.windLowGain = windLowGain;

    this.lastAppliedDungeonCutoff = OUTDOOR_CUTOFF_HZ;
    this.lastAppliedDungeonGain = OUTDOOR_BUS_GAIN;
  }

  private buildPinkNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const sampleRate = ctx.sampleRate;
    const frameCount = Math.max(1024, Math.floor(sampleRate * LOOP_SECONDS));
    const fadeCount = Math.min(Math.floor(sampleRate * LOOP_XFADE_SECONDS), frameCount >> 2);
    const buffer = ctx.createBuffer(2, frameCount, sampleRate);
    const tail = new Float32Array(fadeCount);

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      // Paul Kellet's 7-stage IIR pink noise filter (-3 dB/octave)
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      let b3 = 0;
      let b4 = 0;
      let b5 = 0;
      let b6 = 0;
      let peak = 0.0001;

      const total = frameCount + fadeCount;
      for (let i = 0; i < total; i++) {
        const white = this.nextRand() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        const pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
        b6 = white * 0.115926;

        if (i < frameCount) {
          data[i] = pink;
          const a = pink < 0 ? -pink : pink;
          if (a > peak) peak = a;
        } else {
          tail[i - frameCount] = pink;
        }
      }

      // Equal-power seamless loop crossfade
      for (let i = 0; i < fadeCount; i++) {
        const t = i / fadeCount;
        const fadeIn = Math.sin(t * Math.PI * 0.5);
        const fadeOut = Math.cos(t * Math.PI * 0.5);
        data[i] = data[i] * fadeIn + tail[i] * fadeOut;
      }

      const norm = 0.85 / peak;
      for (let i = 0; i < frameCount; i++) {
        data[i] *= norm;
      }
    }

    return buffer;
  }

  private buildBrownNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const sampleRate = ctx.sampleRate;
    const frameCount = Math.max(1024, Math.floor(sampleRate * LOOP_SECONDS));
    const fadeCount = Math.min(Math.floor(sampleRate * LOOP_XFADE_SECONDS), frameCount >> 2);
    const buffer = ctx.createBuffer(2, frameCount, sampleRate);
    const tail = new Float32Array(fadeCount);

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let lastOut = 0;
      let dcPrevIn = 0;
      let dcPrevOut = 0;
      let peak = 0.0001;

      const total = frameCount + fadeCount;
      for (let i = 0; i < total; i++) {
        const white = this.nextRand() * 2 - 1;
        lastOut = (lastOut + 0.024 * white) / 1.024;
        // High-pass DC blocker (~18Hz) to keep sub-bass centered & clean
        const dcBlocked = lastOut - dcPrevIn + 0.997 * dcPrevOut;
        dcPrevIn = lastOut;
        dcPrevOut = dcBlocked;

        if (i < frameCount) {
          data[i] = dcBlocked;
          const a = dcBlocked < 0 ? -dcBlocked : dcBlocked;
          if (a > peak) peak = a;
        } else {
          tail[i - frameCount] = dcBlocked;
        }
      }

      // Equal-power seamless loop crossfade
      for (let i = 0; i < fadeCount; i++) {
        const t = i / fadeCount;
        const fadeIn = Math.sin(t * Math.PI * 0.5);
        const fadeOut = Math.cos(t * Math.PI * 0.5);
        data[i] = data[i] * fadeIn + tail[i] * fadeOut;
      }

      const norm = 0.85 / peak;
      for (let i = 0; i < frameCount; i++) {
        data[i] *= norm;
      }
    }

    return buffer;
  }

  // ==========================================================================
  // INTERNAL HELPERS
  // ==========================================================================

  private applyMasterGain(now: number, immediate: boolean): void {
    if (!this.masterGain) return;
    const pauseFactor = this.lastPaused ? PAUSE_DUCK_FACTOR : 1.0;
    const target = this.muted ? 0 : this.ambienceVolume * pauseFactor;

    if (!immediate && Math.abs(target - this.lastAppliedMasterGain) <= 0.001) {
      return;
    }

    try {
      if (immediate) {
        this.masterGain.gain.setValueAtTime(target, now);
      } else {
        this.masterGain.gain.setTargetAtTime(target, now, 0.08);
      }
      this.lastAppliedMasterGain = target;
    } catch {
      // Ignore automation errors.
    }
  }

  private connectWithPan(
    ctx: AudioContext,
    source: AudioNode,
    dest: AudioNode,
    pan: number,
    time: number,
  ): void {
    try {
      if (typeof ctx.createStereoPanner === 'function') {
        const panner = ctx.createStereoPanner();
        const clamped = pan < -1 ? -1 : pan > 1 ? 1 : pan;
        panner.pan.setValueAtTime(clamped, time);
        source.connect(panner);
        panner.connect(dest);
        return;
      }
    } catch {
      // Fallback to direct routing.
    }
    source.connect(dest);
  }

  private nextRand(): number {
    // Fast allocation-free xorshift32 PRNG returning [0, 1)
    let x = this.rngState;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rngState = x;
    return (x >>> 0) / 4294967296;
  }

  private stopSource(src: AudioBufferSourceNode | null): void {
    if (!src) return;
    try {
      src.stop();
    } catch {
      // Already stopped.
    }
    try {
      src.disconnect();
    } catch {
      // Already disconnected.
    }
  }

  private disconnectNode(node: AudioNode | null): void {
    if (!node) return;
    try {
      node.disconnect();
    } catch {
      // Ignore already disconnected nodes.
    }
  }
}
