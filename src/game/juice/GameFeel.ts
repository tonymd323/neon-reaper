/**
 * GameFeel ("Juice") Controller for NEON REAPER:
 * - Smart hitstop (18-55ms) with cooldown so rapid crits feel meaty without stuttering
 * - Dramatic slow-mo timeScale (boss kills, overdrive finishers)
 * - Trauma^2 camera shake + directional recoil kick
 * - Screen flash & chromatic/damage vignette pulses
 * - Combo counter + decay timer + milestone events
 * - Throttled micro-haptics via navigator.vibrate
 */

export interface GameFeelStepResult {
  simDt: number;
  hitstopped: boolean;
  shakeX: number;
  shakeY: number;
  shakeAngle: number;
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

  private elapsed = 0;
  private lastVibrateMs = 0;
  private lastMilestone = 0;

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

  public addTrauma(amount: number): void {
    this.trauma = Math.min(1, this.trauma + Math.max(0, amount));
  }

  public addKick(dirX: number, dirY: number, strength: number): void {
    const len = Math.hypot(dirX, dirY) || 1;
    this.kickX = Math.max(-28, Math.min(28, this.kickX + (dirX / len) * strength));
    this.kickY = Math.max(-28, Math.min(28, this.kickY + (dirY / len) * strength));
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

  public vibrate(pattern: number | number[]): void {
    if (!this.hapticsEnabled) return;
    if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (now - this.lastVibrateMs < 55) return;
    this.lastVibrateMs = now;
    try {
      navigator.vibrate(pattern);
    } catch {
      // Ignore browser permission/support errors
    }
  }

  /**
   * Advance juice state by realDt and return simulation dt + camera offsets.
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

    // Trauma^2 camera shake
    this.trauma = Math.max(0, this.trauma - dt * 1.9);
    const shakeMag = this.trauma * this.trauma;
    const maxOffset = 22;
    const t = this.elapsed * 58;
    const rawShakeX = (Math.sin(t * 1.13) + Math.cos(t * 2.41) * 0.5) * 0.67 * maxOffset * shakeMag;
    const rawShakeY = (Math.cos(t * 1.37) + Math.sin(t * 2.19) * 0.5) * 0.67 * maxOffset * shakeMag;

    // Exponential decay for recoil kick
    const kickDecay = Math.exp(-16 * dt);
    this.kickX *= kickDecay;
    this.kickY *= kickDecay;
    if (Math.abs(this.kickX) < 0.05) this.kickX = 0;
    if (Math.abs(this.kickY) < 0.05) this.kickY = 0;

    this.shakeX = rawShakeX + this.kickX;
    this.shakeY = rawShakeY + this.kickY;
    this.shakeAngle = Math.sin(t * 1.7) * 0.018 * shakeMag;

    // Screen FX decay
    this.flashAlpha = Math.max(0, this.flashAlpha - dt * 2.8);
    this.vignetteAlpha = Math.max(0, this.vignetteAlpha - dt * 1.8);
    this.chromaticPulse = Math.max(0, this.chromaticPulse - dt * 2.4);

    return {
      simDt,
      hitstopped,
      shakeX: this.shakeX,
      shakeY: this.shakeY,
      shakeAngle: this.shakeAngle,
    };
  }
}
