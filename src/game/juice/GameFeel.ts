/**
 * GameFeel ("Juice") Controller for NEON REAPER:
 * - Smart hitstop (18-55ms) with cooldown so rapid crits feel meaty without stuttering
 * - Dramatic slow-mo timeScale (boss kills, overdrive finishers)
 * - Anti-dizziness Trauma^2 camera shake (ZERO rotation, tight 8.5px amplitude, rapid 4.4/s decay)
 * - Screen flash & chromatic/damage vignette pulses
 * - Combo counter + decay timer + milestone events
 * - Priority-aware differentiated haptic vibration engine ('strong' | 'medium' | 'off')
 */

export type HapticsLevel = 'strong' | 'medium' | 'off';

export type HapticPriority = 'light' | 'medium' | 'heavy';

export type HapticImpactKind =
  | 'hit'
  | 'crit'
  | 'kill'
  | 'combo'
  | 'hurt'
  | 'overdrive'
  | 'boss_warn'
  | 'boss_phase'
  | 'boss_kill'
  | 'tick'
  | 'jackpot';

export interface GameFeelStepResult {
  simDt: number;
  hitstopped: boolean;
  shakeX: number;
  shakeY: number;
  shakeAngle: number;
}

const HAPTICS_STORAGE_KEY = 'neon_reaper_haptics';

const PRIORITY_RANK: Record<HapticPriority, number> = {
  light: 1,
  medium: 2,
  heavy: 3,
};

const PRIORITY_COOLDOWN_MS: Record<HapticPriority, number> = {
  light: 48,
  medium: 36,
  heavy: 20,
};

const HAPTIC_PATTERNS: Record<
  HapticImpactKind,
  { pattern: number | number[]; priority: HapticPriority }
> = {
  hit: { pattern: 10, priority: 'light' },
  crit: { pattern: 16, priority: 'medium' },
  kill: { pattern: [14, 16, 18], priority: 'medium' },
  combo: { pattern: [14, 18, 22], priority: 'medium' },
  hurt: { pattern: [40, 22, 40], priority: 'heavy' },
  overdrive: { pattern: [26, 18, 52], priority: 'heavy' },
  boss_warn: { pattern: [45, 40, 45, 40, 75], priority: 'heavy' },
  boss_phase: { pattern: [35, 25, 65, 25, 45], priority: 'heavy' },
  boss_kill: { pattern: [45, 25, 60, 25, 110], priority: 'heavy' },
  tick: { pattern: 9, priority: 'light' },
  jackpot: { pattern: [28, 22, 42, 22, 75], priority: 'heavy' },
};

function loadPersistedHapticsLevel(): HapticsLevel {
  if (typeof localStorage === 'undefined') return 'strong';
  try {
    const raw = localStorage.getItem(HAPTICS_STORAGE_KEY);
    if (raw === 'strong' || raw === 'medium' || raw === 'off') {
      return raw;
    }
  } catch {
    // Ignore storage access errors in restricted contexts
  }
  return 'strong';
}

function persistHapticsLevel(level: HapticsLevel): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(HAPTICS_STORAGE_KEY, level);
  } catch {
    // Ignore storage write errors
  }
}

function scalePattern(pattern: number | number[], scale: number): number | number[] {
  if (scale >= 0.999) return pattern;
  if (typeof pattern === 'number') {
    return Math.max(6, Math.round(pattern * scale));
  }
  return pattern.map((ms) => Math.max(6, Math.round(ms * scale)));
}

function patternTotalMs(pattern: number | number[]): number {
  if (typeof pattern === 'number') return pattern;
  let sum = 0;
  for (let i = 0; i < pattern.length; i++) {
    sum += pattern[i];
  }
  return sum;
}

export class GameFeel {
  public hitstopTimer = 0;
  public hitstopCooldown = 0;
  public slowMoScale = 1;
  public slowMoTimer = 0;

  public trauma = 0;
  public kickX = 0;
  public kickY = 0;
  public shakeX = 0;
  public shakeY = 0;
  public shakeAngle = 0;

  public flashAlpha = 0;
  public flashColor = '#ffffff';
  public vignetteAlpha = 0;
  public vignetteColor = '#ff2255';
  public chromaticPulse = 0;

  public combo = 0;
  public maxCombo = 0;
  public comboTimer = 0;
  public readonly comboMaxDuration = 3.4;

  public hapticsEnabled = true;

  private hapticsLevel: HapticsLevel = 'strong';
  private elapsed = 0;
  private lastVibrateMs = -Infinity;
  private lastVibratePriority = 0;
  private heavyBusyUntilMs = -Infinity;
  private lastMilestone = 0;

  constructor() {
    this.hapticsLevel = loadPersistedHapticsLevel();
    this.hapticsEnabled = this.hapticsLevel !== 'off';
  }

  public reset(): void {
    this.hitstopTimer = 0;
    this.hitstopCooldown = 0;
    this.slowMoScale = 1;
    this.slowMoTimer = 0;
    this.trauma = 0;
    this.kickX = 0;
    this.kickY = 0;
    this.shakeX = 0;
    this.shakeY = 0;
    this.shakeAngle = 0;
    this.flashAlpha = 0;
    this.vignetteAlpha = 0;
    this.chromaticPulse = 0;
    this.combo = 0;
    this.maxCombo = 0;
    this.comboTimer = 0;
    this.elapsed = 0;
    this.lastMilestone = 0;
  }

  public getHapticsLevel(): HapticsLevel {
    return this.hapticsLevel;
  }

  public setHapticsLevel(level: HapticsLevel): void {
    this.hapticsLevel = level;
    this.hapticsEnabled = level !== 'off';
    persistHapticsLevel(level);
  }

  public cycleHapticsLevel(): HapticsLevel {
    const next: HapticsLevel =
      this.hapticsLevel === 'strong'
        ? 'medium'
        : this.hapticsLevel === 'medium'
          ? 'off'
          : 'strong';
    this.setHapticsLevel(next);
    if (next === 'strong') {
      this.vibrate([18, 18, 28], 'heavy');
    } else if (next === 'medium') {
      this.vibrate(20, 'heavy');
    }
    return next;
  }

  /**
   * Request a micro-hitstop in seconds (clamped to 18-55ms for normal hits, up to 110ms when forced).
   */
  public triggerHitstop(durationSec: number, force = false): void {
    if (!force && this.hitstopCooldown > 0) return;
    const clamped = force
      ? Math.max(0.025, Math.min(0.11, durationSec))
      : Math.max(0.018, Math.min(0.055, durationSec));
    if (clamped > this.hitstopTimer) {
      this.hitstopTimer = clamped;
    }
    this.hitstopCooldown = force ? 0.05 : 0.085;
  }

  public triggerSlowMo(scale: number, durationSec: number): void {
    this.slowMoScale = Math.max(0.12, Math.min(1, scale));
    this.slowMoTimer = Math.max(this.slowMoTimer, durationSec);
  }

  /**
   * Add capped trauma so rapid weapon hits stay at a subtle crisp micro-jolt
   * while rare big moments deliver a punchy thump without sustained dizziness.
   */
  public addTrauma(amount: number, maxCap = 0.42): void {
    const delta = Math.max(0, amount);
    if (delta <= 0) return;
    const cap = Math.max(0, Math.min(0.85, maxCap));
    if (this.trauma >= cap) return;
    this.trauma = Math.min(cap, this.trauma + delta);
  }

  public addKick(dirX: number, dirY: number, strength: number): void {
    const len = Math.hypot(dirX, dirY) || 1;
    this.kickX = Math.max(-6, Math.min(6, this.kickX + (dirX / len) * strength));
    this.kickY = Math.max(-6, Math.min(6, this.kickY + (dirY / len) * strength));
  }

  public triggerFlash(color: string, alpha = 0.28): void {
    if (alpha >= this.flashAlpha * 0.85) {
      this.flashColor = color;
      this.flashAlpha = Math.min(0.75, Math.max(this.flashAlpha, alpha));
    }
  }

  public triggerVignette(color: string, alpha = 0.48, chromatic = 0.35): void {
    this.vignetteColor = color;
    this.vignetteAlpha = Math.min(0.85, Math.max(this.vignetteAlpha, alpha));
    this.chromaticPulse = Math.min(1, Math.max(this.chromaticPulse, chromatic));
  }

  /**
   * Register kills for combo tracking. Returns milestone info (every 25 kills).
   */
  public registerKill(count = 1): { combo: number; hit25Milestone: boolean; tier: number } {
    const prev = this.combo;
    this.combo += count;
    if (this.combo > this.maxCombo) {
      this.maxCombo = this.combo;
    }
    this.comboTimer = this.comboMaxDuration;

    const prevBucket = Math.floor(prev / 25);
    const nextBucket = Math.floor(this.combo / 25);
    const hit25Milestone = nextBucket > prevBucket && nextBucket > this.lastMilestone;
    if (hit25Milestone) {
      this.lastMilestone = nextBucket;
    }
    return {
      combo: this.combo,
      hit25Milestone,
      tier: this.getComboTier(),
    };
  }

  public getComboTier(): number {
    if (this.combo >= 200) return 4;
    if (this.combo >= 100) return 3;
    if (this.combo >= 50) return 2;
    if (this.combo >= 20) return 1;
    return 0;
  }

  public getComboRatio(): number {
    return this.combo > 0 ? Math.max(0, Math.min(1, this.comboTimer / this.comboMaxDuration)) : 0;
  }

  /**
   * Priority-aware haptic vibration trigger.
   * Heavy priority interrupts light/medium cooldowns so Boss phase breaks, Player Hurt,
   * Overdrive, and Jackpots always vibrate immediately.
   */
  public vibrate(pattern: number | number[], priority: HapticPriority = 'medium'): void {
    if (!this.hapticsEnabled || this.hapticsLevel === 'off') return;
    if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;

    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const rank = PRIORITY_RANK[priority];
    const cooldown = PRIORITY_COOLDOWN_MS[priority];

    if (rank < 3 && now < this.heavyBusyUntilMs) {
      return;
    }

    if (rank <= this.lastVibratePriority && now - this.lastVibrateMs < cooldown) {
      return;
    }

    const scale = this.hapticsLevel === 'medium' ? 0.6 : 1.0;
    const scaled = scalePattern(pattern, scale);

    this.lastVibrateMs = now;
    this.lastVibratePriority = rank;
    if (rank === 3) {
      this.heavyBusyUntilMs = now + Math.min(260, patternTotalMs(scaled));
    }

    try {
      navigator.vibrate(scaled);
    } catch {
      // Ignore browser permission/support errors (e.g. iOS Safari / desktop)
    }
  }

  public hapticImpact(kind: HapticImpactKind): void {
    const spec = HAPTIC_PATTERNS[kind];
    if (!spec) return;
    this.vibrate(spec.pattern, spec.priority);
  }

  /**
   * Advance juice state by realDt and return simulation dt + anti-dizziness camera offsets.
   */
  public step(realDt: number): GameFeelStepResult {
    const dt = Math.max(0, Math.min(0.05, realDt));
    this.elapsed += dt;

    if (this.hitstopCooldown > 0) {
      this.hitstopCooldown = Math.max(0, this.hitstopCooldown - dt);
    }

    let hitstopped = false;
    let simDt = dt;

    if (this.hitstopTimer > 0) {
      this.hitstopTimer = Math.max(0, this.hitstopTimer - dt);
      hitstopped = true;
      simDt = 0;
    } else {
      if (this.slowMoTimer > 0) {
        this.slowMoTimer = Math.max(0, this.slowMoTimer - dt);
        if (this.slowMoTimer <= 0) {
          this.slowMoScale = 1;
        }
      } else if (this.slowMoScale < 0.999) {
        this.slowMoScale = Math.min(1, this.slowMoScale + dt * 3.5);
      }
      simDt = dt * this.slowMoScale;
    }

    // Decay combo only during active simulation
    if (this.combo > 0 && simDt > 0) {
      this.comboTimer -= simDt;
      if (this.comboTimer <= 0) {
        this.combo = 0;
        this.comboTimer = 0;
        this.lastMilestone = 0;
      }
    }

    // Anti-dizziness Trauma^2 camera shake: tight amplitude, rapid decay, zero rotation
    this.trauma = Math.max(0, this.trauma - dt * 4.4);
    const shakeMag = this.trauma * this.trauma;
    const maxOffset = 8.5;
    const t = this.elapsed * 58;
    const rawShakeX = (Math.sin(t * 1.13) + Math.cos(t * 2.41) * 0.5) * 0.67 * maxOffset * shakeMag;
    const rawShakeY = (Math.cos(t * 1.37) + Math.sin(t * 2.19) * 0.5) * 0.67 * maxOffset * shakeMag;

    // Snappy exponential decay for recoil kick
    const kickDecay = Math.exp(-20 * dt);
    this.kickX *= kickDecay;
    this.kickY *= kickDecay;
    if (Math.abs(this.kickX) < 0.05) this.kickX = 0;
    if (Math.abs(this.kickY) < 0.05) this.kickY = 0;

    this.shakeX = Math.max(-9, Math.min(9, rawShakeX + this.kickX));
    this.shakeY = Math.max(-9, Math.min(9, rawShakeY + this.kickY));
    this.shakeAngle = 0;

    // Screen FX decay
    this.flashAlpha = Math.max(0, this.flashAlpha - dt * 2.8);
    this.vignetteAlpha = Math.max(0, this.vignetteAlpha - dt * 1.8);
    this.chromaticPulse = Math.max(0, this.chromaticPulse - dt * 2.4);

    return {
      simDt,
      hitstopped,
      shakeX: this.shakeX,
      shakeY: this.shakeY,
      shakeAngle: 0,
    };
  }
}
