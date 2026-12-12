/**
 * Pure Web Audio API procedural synthesizer for NEON REAPER.
 * Zero external audio assets; auto-unlocks on user gesture; compresses & throttles
 * rapid impacts so 50+ hits/sec stay punchy and clean without clipping.
 * Safely no-ops in headless Node/Vitest environments.
 */

const PENTATONIC_HZ = [
  523.25, // C5
  587.33, // D5
  659.25, // E5
  783.99, // G5
  880.0, // A5
  1046.5, // C6
  1174.66, // D6
  1318.51, // E6
  1567.98, // G6
  1760.0, // A6
];

type AudioCtxCtor = typeof AudioContext;

function getAudioContextCtor(): AudioCtxCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    AudioContext?: AudioCtxCtor;
    webkitAudioContext?: AudioCtxCtor;
  };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

export class SynthAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private muted = false;
  private volume = 0.65;
  private lastPlayed = new Map<string, number>();
  private unlockBound = false;
  private unlockHandler: (() => void) | null = null;

  constructor(initialMuted = false) {
    this.muted = initialMuted;
  }

  public attachAutoUnlock(): void {
    if (this.unlockBound || typeof window === 'undefined') return;
    this.unlockBound = true;
    this.unlockHandler = () => {
      this.unlock();
    };
    window.addEventListener('pointerdown', this.unlockHandler, { passive: true });
    window.addEventListener('touchstart', this.unlockHandler, { passive: true });
    window.addEventListener('keydown', this.unlockHandler, { passive: true });
  }

  public detachAutoUnlock(): void {
    if (!this.unlockBound || !this.unlockHandler || typeof window === 'undefined') return;
    window.removeEventListener('pointerdown', this.unlockHandler);
    window.removeEventListener('touchstart', this.unlockHandler);
    window.removeEventListener('keydown', this.unlockHandler);
    this.unlockBound = false;
    this.unlockHandler = null;
  }

  public unlock(): void {
    const Ctor = getAudioContextCtor();
    if (!Ctor) return;
    if (!this.ctx) {
      try {
        this.ctx = new Ctor();
        this.compressor = this.ctx.createDynamicsCompressor();
        this.compressor.threshold.value = -12;
        this.compressor.knee.value = 10;
        this.compressor.ratio.value = 10;
        this.compressor.attack.value = 0.002;
        this.compressor.release.value = 0.11;

        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = this.muted ? 0 : this.volume;

        this.masterGain.connect(this.compressor);
        this.compressor.connect(this.ctx.destination);
        this.noiseBuffer = this.createNoiseBuffer(this.ctx);
      } catch {
        this.ctx = null;
        return;
      }
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {
        // Ignore browser autoplay rejection until next gesture
      });
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(
        muted ? 0 : this.volume,
        this.ctx.currentTime,
        0.015,
      );
    }
  }

  public toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  public setVolume(vol: number): void {
    this.volume = Math.max(0, Math.min(1, vol));
    if (this.masterGain && this.ctx && !this.muted) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.015);
    }
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * 0.6);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private canPlay(key: string, minIntervalMs: number): AudioContext | null {
    if (this.muted) return null;
    if (!this.ctx) this.unlock();
    if (!this.ctx || !this.masterGain || this.ctx.state !== 'running') return null;

    const nowMs = this.ctx.currentTime * 1000;
    const prev = this.lastPlayed.get(key) ?? -Infinity;
    if (nowMs - prev < minIntervalMs) return null;
    this.lastPlayed.set(key, nowMs);
    return this.ctx;
  }

  /**
   * Tight sub-bass tactile punch (sine pitch drop ~95Hz -> 38Hz over 55-110ms)
   * routed through masterGain -> DynamicsCompressorNode for clean physical impact.
   */
  private playSubThump(
    ctx: AudioContext,
    startTime: number,
    startHz = 95,
    endHz = 38,
    durationSec = 0.075,
    peakGain = 0.24,
  ): void {
    if (!this.masterGain) return;
    const dur = Math.max(0.05, Math.min(0.12, durationSec));
    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(startHz, startTime);
    sub.frequency.exponentialRampToValueAtTime(Math.max(28, endHz), startTime + dur);

    subGain.gain.setValueAtTime(0.001, startTime);
    subGain.gain.linearRampToValueAtTime(peakGain, startTime + 0.003);
    subGain.gain.exponentialRampToValueAtTime(0.001, startTime + dur);

    sub.connect(subGain).connect(this.masterGain);
    sub.start(startTime);
    sub.stop(startTime + dur + 0.01);
  }

  public playHit(isCrit = false): void {
    const ctx = this.canPlay(isCrit ? 'crit' : 'hit', isCrit ? 34 : 28);
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    if (isCrit) {
      osc.type = 'triangle';
      const base = 620 + Math.random() * 140;
      osc.frequency.setValueAtTime(base, now);
      osc.frequency.exponentialRampToValueAtTime(base * 1.85, now + 0.045);
      osc.frequency.exponentialRampToValueAtTime(240, now + 0.11);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.22, now + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.115);

      // Add sharp metallic overtone
      const ping = ctx.createOscillator();
      const pingGain = ctx.createGain();
      ping.type = 'sine';
      ping.frequency.setValueAtTime(1480 + Math.random() * 220, now);
      ping.frequency.exponentialRampToValueAtTime(980, now + 0.08);
      pingGain.gain.setValueAtTime(0.13, now);
      pingGain.gain.exponentialRampToValueAtTime(0.001, now + 0.085);
      ping.connect(pingGain).connect(this.masterGain);
      ping.start(now);
      ping.stop(now + 0.09);

      // Crisp tactile chest thump for crits
      this.playSubThump(ctx, now, 95, 38, 0.072, 0.24);
    } else {
      osc.type = 'square';
      const base = 180 + Math.random() * 75;
      osc.frequency.setValueAtTime(base, now);
      osc.frequency.exponentialRampToValueAtTime(70, now + 0.055);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.1, now + 0.004);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);

      // Subtle throttled low-end body on rapid normal hits
      const nowMs = now * 1000;
      const lastHitSub = this.lastPlayed.get('hit_sub') ?? -Infinity;
      if (nowMs - lastHitSub >= 68) {
        this.lastPlayed.set('hit_sub', nowMs);
        this.playSubThump(ctx, now, 92, 42, 0.055, 0.095);
      }
    }

    osc.connect(gain).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + (isCrit ? 0.12 : 0.065));
  }

  public playSlash(heavy = false): void {
    const ctx = this.canPlay('slash', heavy ? 55 : 70);
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    const dur = heavy ? 0.19 : 0.12;

    if (this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.Q.value = heavy ? 2.4 : 3.2;
      filter.frequency.setValueAtTime(heavy ? 2400 : 3200, now);
      filter.frequency.exponentialRampToValueAtTime(heavy ? 380 : 620, now + dur);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(heavy ? 0.28 : 0.18, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

      noise.connect(filter).connect(gain).connect(this.masterGain);
      noise.start(now);
      noise.stop(now + dur + 0.01);
    }

    const osc = ctx.createOscillator();
    const oscGain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(heavy ? 520 : 680, now);
    osc.frequency.exponentialRampToValueAtTime(heavy ? 110 : 190, now + dur);

    oscGain.gain.setValueAtTime(0.001, now);
    oscGain.gain.linearRampToValueAtTime(heavy ? 0.16 : 0.1, now + 0.01);
    oscGain.gain.exponentialRampToValueAtTime(0.001, now + dur);

    osc.connect(oscGain).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + dur + 0.01);
  }

  public playLightning(): void {
    const ctx = this.canPlay('lightning', 55);
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'highpass';
      filter.frequency.setValueAtTime(2200, now);
      filter.frequency.exponentialRampToValueAtTime(700, now + 0.13);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.24, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);

      noise.connect(filter).connect(gain).connect(this.masterGain);
      noise.start(now);
      noise.stop(now + 0.15);
    }

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(1100, now);
    osc.frequency.setValueAtTime(420, now + 0.02);
    osc.frequency.setValueAtTime(1600, now + 0.04);
    osc.frequency.exponentialRampToValueAtTime(220, now + 0.12);

    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.125);

    osc.connect(gain).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.13);
  }

  public playLaser(heavy = false): void {
    const ctx = this.canPlay('laser', 80);
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    const dur = heavy ? 0.3 : 0.18;
    const osc = ctx.createOscillator();
    const sub = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(heavy ? 1280 : 1560, now);
    osc.frequency.exponentialRampToValueAtTime(heavy ? 160 : 280, now + dur);

    sub.type = 'sine';
    sub.frequency.setValueAtTime(heavy ? 140 : 200, now);
    sub.frequency.exponentialRampToValueAtTime(55, now + dur);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(heavy ? 0.24 : 0.16, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(3400, now);
    filter.frequency.exponentialRampToValueAtTime(600, now + dur);

    osc.connect(filter);
    sub.connect(filter);
    filter.connect(gain).connect(this.masterGain);

    osc.start(now);
    sub.start(now);
    osc.stop(now + dur + 0.01);
    sub.stop(now + dur + 0.01);
  }

  public playShotgun(): void {
    const ctx = this.canPlay('shotgun', 70);
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    const punch = ctx.createOscillator();
    const punchGain = ctx.createGain();
    punch.type = 'sine';
    punch.frequency.setValueAtTime(165, now);
    punch.frequency.exponentialRampToValueAtTime(42, now + 0.11);
    punchGain.gain.setValueAtTime(0.28, now);
    punchGain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    punch.connect(punchGain).connect(this.masterGain);
    punch.start(now);
    punch.stop(now + 0.13);

    if (this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(2600, now);
      filter.frequency.exponentialRampToValueAtTime(420, now + 0.13);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.22, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
      noise.connect(filter).connect(gain).connect(this.masterGain);
      noise.start(now);
      noise.stop(now + 0.15);
    }
  }

  public playExplosion(scale = 1): void {
    const clamped = Math.max(0.4, Math.min(2.5, scale));
    const ctx = this.canPlay('explosion', clamped > 1.3 ? 60 : 85);
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    const dur = 0.22 + clamped * 0.14;

    // Tight tactile sub-bass transient punch
    this.playSubThump(
      ctx,
      now,
      95,
      38,
      Math.min(0.11, 0.068 + clamped * 0.022),
      Math.min(0.32, 0.19 + clamped * 0.07),
    );

    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(110 + clamped * 25, now);
    sub.frequency.exponentialRampToValueAtTime(28, now + dur);
    subGain.gain.setValueAtTime(Math.min(0.34, 0.2 * clamped), now);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + dur);
    sub.connect(subGain).connect(this.masterGain);
    sub.start(now);
    sub.stop(now + dur + 0.02);

    if (this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(1100 * clamped, now);
      filter.frequency.exponentialRampToValueAtTime(140, now + dur);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(Math.min(0.35, 0.2 * clamped), now);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + dur);

      noise.connect(filter).connect(nGain).connect(this.masterGain);
      noise.start(now);
      noise.stop(now + dur + 0.02);
    }
  }

  public playXpPickup(streak = 0): void {
    const ctx = this.canPlay('xp', 26);
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    const idx = Math.min(
      PENTATONIC_HZ.length - 1,
      Math.max(0, Math.floor(streak) % PENTATONIC_HZ.length + (streak >= PENTATONIC_HZ.length ? 3 : 0)),
    );
    const freq = PENTATONIC_HZ[Math.min(PENTATONIC_HZ.length - 1, idx)];

    const osc = ctx.createOscillator();
    const shimmer = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(freq * 1.03, now + 0.09);

    shimmer.type = 'sine';
    shimmer.frequency.setValueAtTime(freq * 2, now);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.14, now + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);

    const shimmerGain = ctx.createGain();
    shimmerGain.gain.setValueAtTime(0.045, now);
    shimmerGain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);

    osc.connect(gain).connect(this.masterGain);
    shimmer.connect(shimmerGain).connect(this.masterGain);

    osc.start(now);
    shimmer.start(now);
    osc.stop(now + 0.12);
    shimmer.stop(now + 0.09);
  }

  public playPickupSpecial(): void {
    const ctx = this.canPlay('special', 60);
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    const notes = [659.25, 880, 1318.51];
    notes.forEach((f, i) => {
      const t = now + i * 0.045;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, t);
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.18, t + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
      osc.connect(gain).connect(this.masterGain!);
      osc.start(t);
      osc.stop(t + 0.17);
    });
  }

  public playLevelUp(): void {
    const ctx = this.canPlay('levelup', 150);
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5, 1318.51];
    notes.forEach((freq, i) => {
      const t = now + i * 0.055;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = i === notes.length - 1 ? 'sawtooth' : 'triangle';
      osc.frequency.setValueAtTime(freq, t);

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 3200;

      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.18, t + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.28);

      osc.connect(filter).connect(gain).connect(this.masterGain!);
      osc.start(t);
      osc.stop(t + 0.3);
    });
  }

  public playEvo(): void {
    const ctx = this.canPlay('evo', 200);
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    const chord = [440, 554.37, 659.25, 880, 1108.73, 1318.51];
    chord.forEach((freq, i) => {
      const t = now + i * 0.04;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, t);

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(1200, t);
      filter.frequency.exponentialRampToValueAtTime(4800, t + 0.25);

      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.16, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.55);

      osc.connect(filter).connect(gain).connect(this.masterGain!);
      osc.start(t);
      osc.stop(t + 0.58);
    });
  }

  public playRouletteTick(pitchFactor = 1): void {
    const ctx = this.canPlay('roulette', 28);
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    const base = 760 * Math.max(0.6, Math.min(2.2, pitchFactor));
    osc.frequency.setValueAtTime(base, now);
    osc.frequency.exponentialRampToValueAtTime(base * 0.5, now + 0.032);

    gain.gain.setValueAtTime(0.16, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.036);

    osc.connect(gain).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.04);
  }

  public playJackpot(): void {
    const ctx = this.canPlay('jackpot', 200);
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    const fanfare = [523.25, 659.25, 783.99, 1046.5, 783.99, 1046.5, 1567.98];
    const times = [0, 0.06, 0.12, 0.18, 0.27, 0.34, 0.42];
    fanfare.forEach((freq, i) => {
      const t = now + times[i];
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = i >= 5 ? 'sawtooth' : 'triangle';
      osc.frequency.setValueAtTime(freq, t);

      const dur = i === fanfare.length - 1 ? 0.55 : 0.18;
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.2, t + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, t + dur);

      osc.connect(gain).connect(this.masterGain!);
      osc.start(t);
      osc.stop(t + dur + 0.02);
    });
  }

  public playOverdrive(): void {
    const ctx = this.canPlay('overdrive', 250);
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    // Cyber riser + impact bass
    const riser = ctx.createOscillator();
    const riserGain = ctx.createGain();
    riser.type = 'sawtooth';
    riser.frequency.setValueAtTime(140, now);
    riser.frequency.exponentialRampToValueAtTime(1120, now + 0.24);
    riser.frequency.exponentialRampToValueAtTime(440, now + 0.55);

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 2.0;
    filter.frequency.setValueAtTime(400, now);
    filter.frequency.exponentialRampToValueAtTime(3600, now + 0.24);

    riserGain.gain.setValueAtTime(0.001, now);
    riserGain.gain.linearRampToValueAtTime(0.28, now + 0.08);
    riserGain.gain.exponentialRampToValueAtTime(0.001, now + 0.58);

    riser.connect(filter).connect(riserGain).connect(this.masterGain);
    riser.start(now);
    riser.stop(now + 0.6);

    // Dual tactile sub-bass chest thump + sustained impact drop
    this.playSubThump(ctx, now, 95, 38, 0.09, 0.28);
    this.playSubThump(ctx, now + 0.085, 92, 36, 0.11, 0.3);

    const bass = ctx.createOscillator();
    const bassGain = ctx.createGain();
    bass.type = 'sine';
    bass.frequency.setValueAtTime(135, now + 0.06);
    bass.frequency.exponentialRampToValueAtTime(34, now + 0.45);
    bassGain.gain.setValueAtTime(0.28, now + 0.06);
    bassGain.gain.exponentialRampToValueAtTime(0.001, now + 0.48);
    bass.connect(bassGain).connect(this.masterGain);
    bass.start(now + 0.06);
    bass.stop(now + 0.5);
  }

  public playBossWarning(): void {
    const ctx = this.canPlay('boss_warn', 350);
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    for (let i = 0; i < 3; i++) {
      const t = now + i * 0.26;
      // Heartbeat sub-bass chest thump on each warning pulse
      this.playSubThump(ctx, t, 95, 38, i === 2 ? 0.11 : 0.095, i === 2 ? 0.32 : 0.26);

      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(220, t);
      osc.frequency.linearRampToValueAtTime(340, t + 0.14);
      osc.frequency.linearRampToValueAtTime(180, t + 0.22);

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 1100;

      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.2, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.23);

      osc.connect(filter).connect(gain).connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.24);
    }
  }

  public playHurt(): void {
    const ctx = this.canPlay('hurt', 110);
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    // Heavy sub-bass danger thump
    this.playSubThump(ctx, now, 95, 38, 0.105, 0.34);

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(190, now);
    osc.frequency.exponentialRampToValueAtTime(52, now + 0.18);

    gain.gain.setValueAtTime(0.22, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.19);

    osc.connect(gain).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.2);
  }
}
