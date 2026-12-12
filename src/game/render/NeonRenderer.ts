import { BIOMES, CHARACTERS } from '../data/catalog';
import { GlowSprites, type GlowColorKey } from './GlowSprites';
import { SpriteAtlas, type EnemySpriteKey } from './SpriteAtlas';
import type { VirtualJoystickState } from '../systems/InputController';
import type {
  BiomeId,
  StageHazard,
  StageObjective,
} from '../types';
import type {
  BossTelegraph,
  DamageTextEntity,
  DroneUnit,
  EnemyBulletEntity,
  EnemyEntity,
  LaserBeamEffect,
  LightningArcEffect,
  ParticleEntity,
  PickupEntity,
  PlayerRuntime,
  ProjectileEntity,
  SawbladeOrb,
  ShockwaveEffect,
  SlashArcEffect,
} from '../systems/WeaponSystem';

export type VfxMode = 'clear' | 'vivid' | 'minimal';

export interface PlasmaFieldVisual {
  x: number;
  y: number;
  radius: number;
  life: number;
}

export interface RenderScene {
  time: number;
  biome: BiomeId;
  arenaRadius: number;
  hazards: StageHazard[];
  activeObjective: StageObjective | null;
  player: PlayerRuntime;
  enemies: EnemyEntity[];
  projectiles: ProjectileEntity[];
  enemyBullets: EnemyBulletEntity[];
  pickups: PickupEntity[];
  slashArcs: SlashArcEffect[];
  lightningArcs: LightningArcEffect[];
  laserBeams: LaserBeamEffect[];
  shockwaves: ShockwaveEffect[];
  sawblades: SawbladeOrb[];
  drones: DroneUnit[];
  bossTelegraphs: BossTelegraph[];
  particles: ParticleEntity[];
  damageTexts: DamageTextEntity[];
  plasmaFields?: PlasmaFieldVisual[];
  vfxMode?: VfxMode;
  showMoveHint?: boolean;
  joystick: VirtualJoystickState;
  camera: {
    x: number;
    y: number;
    shakeX: number;
    shakeY: number;
    shakeAngle: number;
  };
  fx: {
    flashAlpha: number;
    flashColor: string;
    vignetteAlpha: number;
    vignetteColor: string;
    chromaticPulse: number;
    overdriveActive: boolean;
  };
}

interface VfxBudgetProfile {
  mode: VfxMode;
  vfxAlpha: number;
  particleAlpha: number;
  particleSize: number;
  glowScale: number;
  flashCap: number;
  useAdditive: boolean;
  minimalOnly: boolean;
}

export class NeonRenderer {
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private width = 430;
  private height = 760;
  private dpr = 1;
  private glows = new GlowSprites();
  private sprites = new SpriteAtlas();
  private heroTrail: Array<{ x: number; y: number; t: number }> = [];
  private lastTrailTime = -1;
  private lastPlayerFacingSign = 1;

  public attach(canvas: HTMLCanvasElement): void {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.glows.init();
    this.sprites.init();
    this.resize();
  }

  public detach(): void {
    this.canvas = null;
    this.ctx = null;
    this.heroTrail.length = 0;
  }

  public resize(forcedW?: number, forcedH?: number): { width: number; height: number } {
    if (!this.canvas) {
      return { width: this.width, height: this.height };
    }
    const rect = this.canvas.getBoundingClientRect();
    const cssW = Math.max(240, Math.round(forcedW ?? (rect.width || this.canvas.clientWidth || 430)));
    const cssH = Math.max(320, Math.round(forcedH ?? (rect.height || this.canvas.clientHeight || 760)));
    const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;

    this.width = cssW;
    this.height = cssH;
    this.dpr = dpr;

    const targetW = Math.round(cssW * dpr);
    const targetH = Math.round(cssH * dpr);
    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
    }
    return { width: cssW, height: cssH };
  }

  public getViewportSize(): { width: number; height: number } {
    return { width: this.width, height: this.height };
  }

  public render(scene: RenderScene): void {
    const ctx = this.ctx;
    if (!ctx) return;

    const w = this.width;
    const h = this.height;
    const biomeDef = BIOMES[scene.biome];
    const pal = biomeDef.palette;
    const vfx = this.computeVfxProfile(scene);

    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    // Background fill
    ctx.fillStyle = pal.bg;
    ctx.fillRect(0, 0, w, h);

    // World camera transform
    const camX = scene.camera.x - scene.camera.shakeX;
    const camY = scene.camera.y - scene.camera.shakeY;

    ctx.save();
    ctx.translate(w * 0.5, h * 0.5);
    if (Math.abs(scene.camera.shakeAngle) > 0.0005) {
      ctx.rotate(scene.camera.shakeAngle);
    }
    ctx.translate(-camX, -camY);

    // =========================================================================
    // LAYER 1: Dimmer Biome Grid Floor, Arena Boundary, Hazards, Objectives, Telegraphs
    // =========================================================================
    this.drawBiomeGrid(ctx, camX, camY, w, h, scene.time, pal);
    this.drawArenaBoundary(ctx, scene.arenaRadius, pal.primary, scene.time);
    this.drawHazards(ctx, scene.hazards, camX, camY, w, h, scene.time);

    if (scene.activeObjective && !scene.activeObjective.completed && !scene.activeObjective.failed) {
      this.drawObjectiveGround(ctx, scene.activeObjective, scene.time);
    }

    this.drawTelegraphs(ctx, scene.bossTelegraphs);

    // =========================================================================
    // LAYER 2: Pickups (XP gems, gold, magnets, medkits, chests)
    // =========================================================================
    this.drawPickups(ctx, scene.pickups, camX, camY, w, h, scene.time);

    // =========================================================================
    // LAYER 3: Friendly Combat VFX UNDER Entities (controlled transparency)
    // =========================================================================
    if (scene.plasmaFields && scene.plasmaFields.length > 0) {
      this.drawPlasmaFields(ctx, scene.plasmaFields, scene.time, vfx);
    }
    this.drawShockwaves(ctx, scene.shockwaves, vfx);
    this.drawSlashArcs(ctx, scene.slashArcs, vfx);
    this.drawSawblades(ctx, scene.sawblades, scene.time, vfx);
    this.drawLaserBeams(ctx, scene.laserBeams, false, vfx);
    this.drawLightningArcs(ctx, scene.lightningArcs, vfx);
    this.drawProjectiles(ctx, scene.projectiles, vfx);

    // =========================================================================
    // LAYER 4: HIGH-CONTRAST FOREGROUND ENTITIES (ALWAYS CRISP & UNOBSCURED)
    // =========================================================================
    this.drawEnemies(ctx, scene.enemies, scene.player, camX, camY, w, h, scene.time);
    this.drawPlayer(ctx, scene.player, scene.time);
    this.drawDrones(ctx, scene.drones, scene.time, vfx);

    // Enemy lethal projectiles & boss beams ALWAYS drawn ABOVE friendly VFX & entities!
    this.drawLaserBeams(ctx, scene.laserBeams, true, vfx);
    this.drawEnemyBullets(ctx, scene.enemyBullets, scene.time);

    // =========================================================================
    // LAYER 5: Restrained Sparks & Smart Damage Texts
    // =========================================================================
    this.drawParticles(ctx, scene.particles, camX, camY, w, h, vfx);
    this.drawDamageTexts(ctx, scene.damageTexts, vfx);

    ctx.restore();

    // =========================================================================
    // LAYER 6: Screen-Space Indicators, Onboarding Cue & Juice FX
    // =========================================================================
    this.drawOffscreenIndicators(ctx, scene, camX, camY, w, h);

    if (scene.joystick.active) {
      this.drawVirtualJoystick(ctx, scene.joystick);
    }

    if (scene.showMoveHint && !scene.joystick.active) {
      this.drawMoveHint(ctx, w, h, scene.time);
    }

    this.drawScreenFx(ctx, scene, w, h, vfx);

    ctx.restore();
  }

  private computeVfxProfile(scene: RenderScene): VfxBudgetProfile {
    const mode: VfxMode = scene.vfxMode ?? 'clear';

    // Measure current on-screen VFX load so 6 evolved weapons stay crisp
    const activeVfxLoad =
      scene.slashArcs.length * 1.4 +
      scene.laserBeams.length * 2.2 +
      scene.lightningArcs.length * 1.1 +
      scene.shockwaves.length * 1.0 +
      scene.projectiles.length * 0.12;

    const densityScale =
      activeVfxLoad <= 10
        ? 1.0
        : Math.max(0.54, 1.0 - (activeVfxLoad - 10) * 0.018);

    if (mode === 'minimal') {
      return {
        mode,
        vfxAlpha: 0.34 * densityScale,
        particleAlpha: 0.25,
        particleSize: 0.68,
        glowScale: 0.5,
        flashCap: 0.1,
        useAdditive: false,
        minimalOnly: true,
      };
    }

    if (mode === 'vivid') {
      return {
        mode,
        vfxAlpha: 0.86 * densityScale,
        particleAlpha: 0.82,
        particleSize: 0.94,
        glowScale: 0.92,
        flashCap: 0.32,
        useAdditive: true,
        minimalOnly: false,
      };
    }

    // Default: 'clear' — vibrant neon silhouette with crisp enemy readability
    return {
      mode: 'clear',
      vfxAlpha: 0.62 * densityScale,
      particleAlpha: 0.55,
      particleSize: 0.8,
      glowScale: 0.72,
      flashCap: 0.2,
      useAdditive: false,
      minimalOnly: false,
    };
  }

  private drawBiomeGrid(
    ctx: CanvasRenderingContext2D,
    camX: number,
    camY: number,
    w: number,
    h: number,
    time: number,
    pal: { grid: string; gridAccent: string; primary: string },
  ): void {
    const cell = 64;
    const halfW = w * 0.62;
    const halfH = h * 0.62;
    const startX = Math.floor((camX - halfW) / cell) * cell;
    const endX = Math.ceil((camX + halfW) / cell) * cell;
    const startY = Math.floor((camY - halfH) / cell) * cell;
    const endY = Math.ceil((camY + halfH) / cell) * cell;

    // Slightly lower-contrast floor grid so dark-outlined characters pop cleanly
    ctx.save();
    ctx.strokeStyle = pal.grid;
    ctx.globalAlpha = 0.58;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = startX; x <= endX; x += cell) {
      ctx.moveTo(x, startY);
      ctx.lineTo(x, endY);
    }
    for (let y = startY; y <= endY; y += cell) {
      ctx.moveTo(startX, y);
      ctx.lineTo(endX, y);
    }
    ctx.stroke();

    // Major cyber grid accents every 4 cells
    const major = cell * 4;
    const mStartX = Math.floor((camX - halfW) / major) * major;
    const mStartY = Math.floor((camY - halfH) / major) * major;
    ctx.strokeStyle = pal.gridAccent;
    ctx.globalAlpha = 0.09 + Math.sin(time * 2) * 0.02;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    for (let x = mStartX; x <= endX; x += major) {
      ctx.moveTo(x, startY);
      ctx.lineTo(x, endY);
    }
    for (let y = mStartY; y <= endY; y += major) {
      ctx.moveTo(startX, y);
      ctx.lineTo(endX, y);
    }
    ctx.stroke();

    // Subtle neon intersection nodes
    ctx.fillStyle = pal.primary;
    ctx.globalAlpha = 0.18;
    for (let x = mStartX; x <= endX; x += major) {
      for (let y = mStartY; y <= endY; y += major) {
        ctx.fillRect(x - 1.5, y - 1.5, 3, 3);
      }
    }
    ctx.restore();
  }

  private drawArenaBoundary(
    ctx: CanvasRenderingContext2D,
    arenaRadius: number,
    color: string,
    time: number,
  ): void {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 4;
    ctx.globalAlpha = 0.42 + Math.sin(time * 3) * 0.1;
    ctx.setLineDash([22, 14]);
    ctx.beginPath();
    ctx.arc(0, 0, arenaRadius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  private drawHazards(
    ctx: CanvasRenderingContext2D,
    hazards: StageHazard[],
    camX: number,
    camY: number,
    w: number,
    h: number,
    time: number,
  ): void {
    const padX = w * 0.65 + 160;
    const padY = h * 0.65 + 160;

    for (let i = 0; i < hazards.length; i++) {
      const hz = hazards[i];
      if (Math.abs(hz.x - camX) > padX || Math.abs(hz.y - camY) > padY) continue;

      ctx.save();
      ctx.translate(hz.x, hz.y);

      if (hz.type === 'energy_pillar') {
        this.glows.draw(ctx, 'cyan', 0, 0, hz.radius * 1.65, 0.24, true);
        ctx.fillStyle = '#0e1d3a';
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2.5;
        this.tracePolygon(ctx, 8, hz.radius, Math.PI / 8);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#00f0ff';
        ctx.globalAlpha = 0.68 + Math.sin(time * 4 + hz.x) * 0.16;
        this.tracePolygon(ctx, 8, hz.radius * 0.42, -time * 0.5);
        ctx.fill();
      } else if (hz.type === 'lava_fissure') {
        if (hz.isActive) {
          this.glows.draw(ctx, 'orange', 0, 0, hz.radius * 1.15, 0.36, true);
          ctx.fillStyle = 'rgba(255, 61, 0, 0.28)';
          ctx.beginPath();
          ctx.arc(0, 0, hz.radius, 0, Math.PI * 2);
          ctx.fill();

          ctx.strokeStyle = '#ffab00';
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.arc(0, 0, hz.radius * (0.94 + Math.sin(time * 10) * 0.04), 0, Math.PI * 2);
          ctx.stroke();
        } else if (hz.isTelegraphing) {
          const pulse = 0.5 + 0.5 * Math.sin(time * 18);
          ctx.fillStyle = `rgba(255, 80, 0, ${0.12 + pulse * 0.14})`;
          ctx.beginPath();
          ctx.arc(0, 0, hz.radius, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#ff6d00';
          ctx.setLineDash([10, 8]);
          ctx.lineWidth = 2.5;
          ctx.stroke();
        } else {
          ctx.strokeStyle = 'rgba(255, 109, 0, 0.2)';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(0, 0, hz.radius, 0, Math.PI * 2);
          ctx.stroke();
        }
      } else if (hz.type === 'cryo_boost') {
        ctx.fillStyle = 'rgba(56, 249, 215, 0.1)';
        ctx.strokeStyle = '#38f9d7';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(0, 0, hz.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.rotate(hz.angle);
        ctx.strokeStyle = '#a5f3fc';
        ctx.lineWidth = 3;
        const shift = ((time * 48) % 36) - 18;
        for (let k = -1; k <= 1; k++) {
          const ox = k * 24 + shift * 0.5;
          ctx.beginPath();
          ctx.moveTo(ox - 10, -14);
          ctx.lineTo(ox + 6, 0);
          ctx.lineTo(ox - 10, 14);
          ctx.stroke();
        }
      } else if (hz.type === 'cryo_slow') {
        ctx.fillStyle = 'rgba(118, 228, 255, 0.11)';
        ctx.strokeStyle = 'rgba(165, 243, 252, 0.55)';
        ctx.lineWidth = 2;
        this.tracePolygon(ctx, 6, hz.radius, time * 0.15);
        ctx.fill();
        ctx.stroke();
      } else if (hz.type === 'void_vortex') {
        if (hz.isActive) {
          this.glows.draw(ctx, 'purple', 0, 0, hz.radius * 1.1, 0.34, true);
          ctx.rotate(hz.angle);
          ctx.strokeStyle = '#d946ef';
          ctx.lineWidth = 2.4;
          for (let arm = 0; arm < 3; arm++) {
            ctx.beginPath();
            for (let s = 0; s <= 12; s++) {
              const t = s / 12;
              const ang = (arm * Math.PI * 2) / 3 + t * 2.2;
              const r = hz.radius * (1 - t * 0.85);
              if (s === 0) ctx.moveTo(Math.cos(ang) * r, Math.sin(ang) * r);
              else ctx.lineTo(Math.cos(ang) * r, Math.sin(ang) * r);
            }
            ctx.stroke();
          }
        } else if (hz.isTelegraphing) {
          ctx.strokeStyle = '#c084fc';
          ctx.setLineDash([8, 8]);
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(0, 0, hz.radius, 0, Math.PI * 2);
          ctx.stroke();
        } else {
          ctx.strokeStyle = 'rgba(180, 76, 255, 0.16)';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(0, 0, hz.radius, 0, Math.PI * 2);
          ctx.stroke();
        }
      } else if (hz.type === 'overclock_ring') {
        this.glows.draw(ctx, 'gold', 0, 0, hz.radius * 1.05, 0.2, true);
        ctx.fillStyle = 'rgba(255, 213, 79, 0.08)';
        ctx.strokeStyle = '#ffd54f';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.arc(0, 0, hz.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.strokeStyle = '#ff2e7a';
        ctx.lineWidth = 1.6;
        this.tracePolygon(ctx, 6, hz.radius * 0.72, -time * 0.9);
        ctx.stroke();
      }

      ctx.restore();
    }
  }

  private drawObjectiveGround(
    ctx: CanvasRenderingContext2D,
    obj: StageObjective,
    time: number,
  ): void {
    ctx.save();
    ctx.translate(obj.x, obj.y);
    if (obj.type === 'capture_beacon') {
      this.glows.draw(ctx, 'cyan', 0, 0, obj.radius * 1.25, 0.28, true);
      ctx.fillStyle = 'rgba(0, 240, 255, 0.1)';
      ctx.beginPath();
      ctx.arc(0, 0, obj.radius, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = 'rgba(0, 240, 255, 0.45)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, 0, obj.radius, 0, Math.PI * 2);
      ctx.stroke();

      // Progress arc
      ctx.strokeStyle = '#ffd54f';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.arc(
        0,
        0,
        obj.radius + 5,
        -Math.PI / 2,
        -Math.PI / 2 + Math.PI * 2 * Math.max(0, Math.min(1, obj.progress)),
      );
      ctx.stroke();

      // Center beacon diamond
      ctx.fillStyle = '#00f0ff';
      ctx.rotate(time * 1.8);
      ctx.fillRect(-8, -8, 16, 16);
    } else if (obj.type === 'destroy_hive') {
      this.glows.draw(ctx, 'magenta', 0, 0, obj.radius * 2.0, 0.34, true);
    }
    ctx.restore();
  }

  private drawTelegraphs(ctx: CanvasRenderingContext2D, telegraphs: BossTelegraph[]): void {
    for (let i = 0; i < telegraphs.length; i++) {
      const t = telegraphs[i];
      const progress = 1 - t.life / Math.max(0.01, t.maxLife);
      const pulse = 0.5 + 0.5 * Math.sin(progress * 26);

      ctx.save();
      ctx.translate(t.x, t.y);
      if (t.kind === 'line') {
        ctx.rotate(t.angle);
        ctx.fillStyle = `rgba(255, 23, 68, ${0.16 + pulse * 0.24})`;
        ctx.fillRect(0, -t.width * 0.5, t.length, t.width);
        ctx.strokeStyle = t.color;
        ctx.lineWidth = 2.2;
        ctx.setLineDash([12, 8]);
        ctx.strokeRect(0, -t.width * 0.5, t.length, t.width);

        // Filling danger core bar
        ctx.setLineDash([]);
        ctx.fillStyle = 'rgba(255, 234, 0, 0.58)';
        ctx.fillRect(0, -2.2, t.length * progress, 4.4);
      } else {
        ctx.fillStyle = `rgba(255, 23, 68, ${0.16 + pulse * 0.22})`;
        ctx.beginPath();
        ctx.arc(0, 0, t.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = t.color;
        ctx.lineWidth = 2.6;
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  private drawPickups(
    ctx: CanvasRenderingContext2D,
    pickups: PickupEntity[],
    camX: number,
    camY: number,
    w: number,
    h: number,
    time: number,
  ): void {
    const padX = w * 0.58 + 50;
    const padY = h * 0.58 + 50;

    for (let i = 0; i < pickups.length; i++) {
      const p = pickups[i];
      if (!p.active) continue;
      if (Math.abs(p.x - camX) > padX || Math.abs(p.y - camY) > padY) continue;

      const bob = Math.sin(time * 5 + p.x * 0.05) * 2.2;
      const px = p.x;
      const py = p.y + bob;

      if (p.type === 'xp_small' || p.type === 'xp_med' || p.type === 'xp_large') {
        const key: GlowColorKey =
          p.type === 'xp_large' ? 'gold' : p.type === 'xp_med' ? 'green' : 'cyan';
        const r = p.type === 'xp_large' ? 7 : p.type === 'xp_med' ? 5.5 : 4.2;
        this.glows.draw(ctx, key, px, py, r * 2.0, 0.45);
        ctx.fillStyle =
          p.type === 'xp_large' ? '#ffd54f' : p.type === 'xp_med' ? '#34d399' : '#00f0ff';
        ctx.strokeStyle = '#050811';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(px, py - r);
        ctx.lineTo(px + r * 0.78, py);
        ctx.lineTo(px, py + r);
        ctx.lineTo(px - r * 0.78, py);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else if (p.type === 'gold') {
        this.glows.draw(ctx, 'gold', px, py, 14, 0.55);
        ctx.fillStyle = '#ffd54f';
        ctx.strokeStyle = '#050811';
        ctx.lineWidth = 1.6;
        ctx.fillRect(px - 5, py - 5, 10, 10);
        ctx.strokeRect(px - 5, py - 5, 10, 10);
      } else if (p.type === 'medkit') {
        this.glows.draw(ctx, 'green', px, py, 18, 0.6);
        ctx.fillStyle = '#050811';
        ctx.fillRect(px - 4.5, py - 9.5, 9, 19);
        ctx.fillRect(px - 9.5, py - 4.5, 19, 9);
        ctx.fillStyle = '#2cff88';
        ctx.fillRect(px - 3, py - 8, 6, 16);
        ctx.fillRect(px - 8, py - 3, 16, 6);
      } else if (p.type === 'magnet') {
        this.glows.draw(ctx, 'cyan', px, py, 20, 0.65);
        ctx.strokeStyle = '#00f0ff';
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.arc(px, py, 8, Math.PI, 0);
        ctx.stroke();
        ctx.fillStyle = '#ff2e7a';
        ctx.fillRect(px - 9.5, py, 3.5, 6);
        ctx.fillRect(px + 6, py, 3.5, 6);
      } else if (p.type === 'nuke') {
        this.glows.draw(ctx, 'orange', px, py, 22, 0.65);
        ctx.fillStyle = '#ff6d00';
        ctx.strokeStyle = '#ffea00';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(px, py, 9, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else if (p.type === 'chest') {
        ctx.save();
        const beamGrad = ctx.createLinearGradient(px, py - 120, px, py);
        beamGrad.addColorStop(0, 'rgba(255, 213, 79, 0)');
        beamGrad.addColorStop(1, 'rgba(255, 213, 79, 0.34)');
        ctx.fillStyle = beamGrad;
        ctx.fillRect(px - 13, py - 120, 26, 120);
        ctx.restore();

        this.glows.draw(ctx, 'gold', px, py, 28, 0.72);
        ctx.fillStyle = '#f59e0b';
        ctx.strokeStyle = '#050811';
        ctx.lineWidth = 2.4;
        ctx.fillRect(px - 12, py - 9, 24, 18);
        ctx.strokeRect(px - 12, py - 9, 24, 18);
        ctx.strokeStyle = '#fffbeb';
        ctx.lineWidth = 1.2;
        ctx.strokeRect(px - 10, py - 7, 20, 14);
        ctx.fillStyle = '#ff2e7a';
        ctx.fillRect(px - 3, py - 4, 6, 8);
      }
    }
  }

  private drawPlasmaFields(
    ctx: CanvasRenderingContext2D,
    fields: PlasmaFieldVisual[],
    time: number,
    vfx: VfxBudgetProfile,
  ): void {
    ctx.save();
    for (let i = 0; i < fields.length; i++) {
      const z = fields[i];
      const fade = Math.min(1, z.life / 0.45);
      const pulse = 0.94 + Math.sin(time * 10 + i) * 0.06;

      ctx.globalAlpha = fade * vfx.vfxAlpha * 0.22;
      ctx.fillStyle = '#00f0ff';
      ctx.beginPath();
      ctx.arc(z.x, z.y, z.radius * pulse, 0, Math.PI * 2);
      ctx.fill();

      ctx.globalAlpha = fade * vfx.vfxAlpha * 0.65;
      ctx.strokeStyle = '#76e4ff';
      ctx.lineWidth = 2;
      ctx.setLineDash([10, 8]);
      ctx.beginPath();
      ctx.arc(z.x, z.y, z.radius * pulse, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawShockwaves(
    ctx: CanvasRenderingContext2D,
    rings: ShockwaveEffect[],
    vfx: VfxBudgetProfile,
  ): void {
    if (rings.length === 0) return;
    ctx.save();
    if (vfx.useAdditive) {
      ctx.globalCompositeOperation = 'lighter';
    }
    for (let i = 0; i < rings.length; i++) {
      const s = rings[i];
      const alpha = Math.max(0, s.life / Math.max(0.01, s.maxLife));
      const r = Math.max(2, s.radius);

      // Subtle translucent interior wash (very restrained so ground/enemies stay clear)
      if (!vfx.minimalOnly) {
        ctx.globalAlpha = alpha * vfx.vfxAlpha * 0.14;
        ctx.fillStyle = s.color;
        ctx.beginPath();
        ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
        ctx.fill();
      }

      // Crisp thin hollow outer ring
      ctx.globalAlpha = alpha * Math.min(0.88, vfx.vfxAlpha * 1.15);
      ctx.strokeStyle = s.color;
      ctx.lineWidth = Math.max(1.5, Math.min(4.2, s.lineWidth * 0.72) * (0.4 + alpha * 0.6));
      ctx.beginPath();
      ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawSlashArcs(
    ctx: CanvasRenderingContext2D,
    arcs: SlashArcEffect[],
    vfx: VfxBudgetProfile,
  ): void {
    if (arcs.length === 0) return;
    ctx.save();
    if (vfx.useAdditive) {
      ctx.globalCompositeOperation = 'lighter';
    }
    ctx.lineCap = 'round';

    for (let i = 0; i < arcs.length; i++) {
      const a = arcs[i];
      const alpha = Math.max(0, a.life / Math.max(0.01, a.maxLife));
      const start = a.angle - a.arcSpread * 0.5;
      const end = a.angle + a.arcSpread * 0.5;
      const rad = a.radius * (1.02 - alpha * 0.06);

      // Translucent inner crescent sweep (NEVER an opaque blinding sheet!)
      if (!vfx.minimalOnly) {
        ctx.globalAlpha = alpha * vfx.vfxAlpha * (a.isCrossUlt ? 0.3 : 0.24);
        ctx.strokeStyle = a.color;
        ctx.lineWidth = (a.isCrossUlt ? 24 : a.evolved ? 16 : 12) * (0.55 + alpha * 0.45);
        ctx.beginPath();
        ctx.arc(a.x, a.y, rad * 0.94, start, end);
        ctx.stroke();
      }

      // Crisp glowing outer cutting edge
      ctx.globalAlpha = alpha * Math.min(0.92, vfx.vfxAlpha * 1.25);
      ctx.strokeStyle = a.color;
      ctx.lineWidth = (a.isCrossUlt ? 6.5 : a.evolved ? 5 : 4) * (0.5 + alpha * 0.5);
      ctx.beginPath();
      ctx.arc(a.x, a.y, rad, start, end);
      ctx.stroke();

      // Razor-thin bright highlight tip
      ctx.globalAlpha = alpha * Math.min(0.95, vfx.vfxAlpha * 1.3);
      ctx.strokeStyle = a.accentColor;
      ctx.lineWidth = (a.isCrossUlt ? 2.8 : 2.0) * alpha;
      ctx.beginPath();
      ctx.arc(a.x, a.y, rad * 1.015, start, end);
      ctx.stroke();
    }

    ctx.restore();
  }

  private drawSawblades(
    ctx: CanvasRenderingContext2D,
    sawblades: SawbladeOrb[],
    time: number,
    vfx: VfxBudgetProfile,
  ): void {
    for (let i = 0; i < sawblades.length; i++) {
      const s = sawblades[i];
      ctx.save();
      ctx.translate(s.x, s.y);
      this.glows.draw(
        ctx,
        s.evolved ? 'gold' : 'magenta',
        0,
        0,
        s.radius * 1.55 * vfx.glowScale,
        0.38 * vfx.vfxAlpha,
      );
      ctx.rotate(time * (s.ring === 0 ? 16 : -14));

      const teeth = s.evolved ? 8 : 6;
      ctx.fillStyle = s.evolved ? '#ffea00' : '#ff52a8';
      ctx.strokeStyle = '#050811';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      for (let t = 0; t < teeth * 2; t++) {
        const ang = (t / (teeth * 2)) * Math.PI * 2;
        const r = t % 2 === 0 ? s.radius : s.radius * 0.58;
        if (t === 0) ctx.moveTo(Math.cos(ang) * r, Math.sin(ang) * r);
        else ctx.lineTo(Math.cos(ang) * r, Math.sin(ang) * r);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#050811';
      ctx.beginPath();
      ctx.arc(0, 0, s.radius * 0.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  private drawLaserBeams(
    ctx: CanvasRenderingContext2D,
    beams: LaserBeamEffect[],
    enemyOnly: boolean,
    vfx: VfxBudgetProfile,
  ): void {
    if (beams.length === 0) return;
    ctx.save();
    if (!enemyOnly && vfx.useAdditive) {
      ctx.globalCompositeOperation = 'lighter';
    }
    ctx.lineCap = 'round';

    for (let i = 0; i < beams.length; i++) {
      const b = beams[i];
      const isEnemy = Boolean(b.isEnemyBeam);
      if (isEnemy !== enemyOnly) continue;

      const alpha = Math.max(0, b.life / Math.max(0.01, b.maxLife));
      const wScale = b.evolved ? 0.88 + Math.sin(alpha * 25) * 0.12 : alpha;

      if (isEnemy) {
        // Enemy boss beam: dark border + high-contrast crimson/orange core
        ctx.globalAlpha = Math.min(1, alpha * 1.4);
        ctx.strokeStyle = '#050811';
        ctx.lineWidth = b.width * 1.25 * wScale + 4;
        ctx.beginPath();
        ctx.moveTo(b.x1, b.y1);
        ctx.lineTo(b.x2, b.y2);
        ctx.stroke();

        ctx.strokeStyle = '#ff1744';
        ctx.lineWidth = b.width * 1.0 * wScale;
        ctx.stroke();

        ctx.strokeStyle = '#ffe082';
        ctx.lineWidth = Math.max(3, b.width * 0.38 * wScale);
        ctx.stroke();
      } else {
        // Friendly laser beam: tight controlled glow under entities
        const baseAlpha = Math.min(1, alpha * 1.4) * vfx.vfxAlpha;

        ctx.globalAlpha = baseAlpha * 0.34;
        ctx.strokeStyle = b.color;
        ctx.lineWidth = b.width * 1.35 * wScale;
        ctx.beginPath();
        ctx.moveTo(b.x1, b.y1);
        ctx.lineTo(b.x2, b.y2);
        ctx.stroke();

        ctx.globalAlpha = Math.min(0.9, baseAlpha * 0.95);
        ctx.strokeStyle = b.accentColor;
        ctx.lineWidth = Math.max(3, b.width * 0.48 * wScale);
        ctx.stroke();

        ctx.globalAlpha = Math.min(0.95, baseAlpha * 1.1);
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = Math.max(1.8, b.width * 0.18 * wScale);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  private drawLightningArcs(
    ctx: CanvasRenderingContext2D,
    arcs: LightningArcEffect[],
    vfx: VfxBudgetProfile,
  ): void {
    if (arcs.length === 0) return;
    ctx.save();
    if (vfx.useAdditive) {
      ctx.globalCompositeOperation = 'lighter';
    }
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    for (let i = 0; i < arcs.length; i++) {
      const a = arcs[i];
      if (a.points.length < 2) continue;
      const alpha = Math.max(0, a.life / Math.max(0.01, a.maxLife));

      ctx.globalAlpha = alpha * vfx.vfxAlpha * 0.55;
      ctx.strokeStyle = a.color;
      ctx.lineWidth = a.width * 2.1;
      ctx.beginPath();
      ctx.moveTo(a.points[0].x, a.points[0].y);
      for (let p = 1; p < a.points.length; p++) {
        ctx.lineTo(a.points[p].x, a.points[p].y);
      }
      ctx.stroke();

      ctx.globalAlpha = alpha * Math.min(0.95, vfx.vfxAlpha * 1.35);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = Math.max(1.2, a.width * 0.72);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawProjectiles(
    ctx: CanvasRenderingContext2D,
    projectiles: ProjectileEntity[],
    vfx: VfxBudgetProfile,
  ): void {
    for (let i = 0; i < projectiles.length; i++) {
      const p = projectiles[i];
      if (!p.active) continue;
      const glowKey = GlowSprites.resolveColorKey(p.color);
      this.glows.draw(
        ctx,
        glowKey,
        p.x,
        p.y,
        p.radius * 1.65 * vfx.glowScale,
        0.52 * vfx.vfxAlpha,
      );

      ctx.save();
      ctx.globalAlpha = Math.min(0.95, 0.35 + vfx.vfxAlpha * 0.78);
      if (p.kind === 'boomerang') {
        ctx.translate(p.x, p.y);
        ctx.rotate(p.spinAngle);
        ctx.strokeStyle = '#050811';
        ctx.lineWidth = (p.evolved ? 6 : 4.5) + 2;
        ctx.beginPath();
        ctx.arc(0, 0, p.radius, -Math.PI * 0.4, Math.PI * 0.65);
        ctx.stroke();

        ctx.strokeStyle = p.color;
        ctx.lineWidth = p.evolved ? 5.2 : 3.8;
        ctx.stroke();

        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.6;
        ctx.stroke();
      } else {
        // Short clean motion trail
        ctx.strokeStyle = p.color;
        ctx.lineWidth = Math.max(2, p.radius * 0.72);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(p.prevX - p.vx * 0.011, p.prevY - p.vy * 0.011);
        ctx.lineTo(p.x, p.y);
        ctx.stroke();

        // Compact bright core
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(p.x, p.y, Math.max(2.2, p.radius * 0.44), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  private drawEnemies(
    ctx: CanvasRenderingContext2D,
    enemies: EnemyEntity[],
    player: PlayerRuntime,
    camX: number,
    camY: number,
    w: number,
    h: number,
    time: number,
  ): void {
    const padX = w * 0.58 + 90;
    const padY = h * 0.58 + 90;

    // Two-pass order: regular enemies first, then elites/bosses/objectives on top so bosses never get buried
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < enemies.length; i++) {
        const e = enemies[i];
        if (!e.alive) continue;
        const isPriority = e.isBoss || e.isElite || e.isObjectiveTarget;
        if ((pass === 0 && isPriority) || (pass === 1 && !isPriority)) continue;
        if (Math.abs(e.x - camX) > padX || Math.abs(e.y - camY) > padY) continue;

        this.drawSingleEnemy(ctx, e, player, time);
      }
    }
  }

  private drawSingleEnemy(
    ctx: CanvasRenderingContext2D,
    e: EnemyEntity,
    player: PlayerRuntime,
    time: number,
  ): void {
    const spriteKey = this.resolveEnemySpriteKey(e);
    const sprite = this.sprites.getEnemy(spriteKey);

    // Determine horizontal facing direction (prefer velocity, fallback to player side)
    const dirX = Math.abs(e.vx) > 6 ? e.vx : player.x - e.x;
    const flipX = spriteKey !== 'boss' && spriteKey !== 'hive_core' && dirX < -1;

    ctx.save();
    ctx.translate(e.x, e.y);

    // 1. Soft dark ground contact shadow (anchors entity visually above VFX!)
    ctx.fillStyle = 'rgba(3, 5, 14, 0.56)';
    ctx.beginPath();
    ctx.ellipse(0, e.radius * 0.78, e.radius * 0.92, e.radius * 0.42, 0, 0, Math.PI * 2);
    ctx.fill();

    // 2. Crisp ground indicator ring for elites, bosses & golden runner
    if (e.isBoss || e.isElite || e.isObjectiveTarget) {
      const ringColor = e.isBoss
        ? '#ff1744'
        : e.objectiveType === 'hunt_golden'
          ? '#ffd54f'
          : '#ff2e7a';
      ctx.strokeStyle = ringColor;
      ctx.globalAlpha = 0.65 + Math.sin(time * 7 + e.id) * 0.2;
      ctx.lineWidth = e.isBoss ? 3.2 : 2.2;
      ctx.beginPath();
      ctx.ellipse(0, e.radius * 0.65, e.radius * 1.18, e.radius * 0.55, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // 3. Vulnerability ring (Thunder 4pc)
    if (e.vulnerableTimer > 0) {
      ctx.strokeStyle = '#00f0ff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, e.radius + 5, 0, Math.PI * 2);
      ctx.stroke();
    }

    // 4. Elastic squash/stretch + directional facing flip
    ctx.save();
    ctx.scale((flipX ? -1 : 1) * e.squashX, e.squashY);

    const isFlashing = e.hitFlash > 0;
    const isFrozen = e.freezeTimer > 0;

    if (sprite) {
      const animRate =
        spriteKey === 'swarmer' || spriteKey === 'golden_runner'
          ? 9
          : spriteKey === 'boss' || spriteKey === 'mini_boss'
            ? 4.2
            : 6.5;
      const frameIdx: 0 | 1 = (Math.floor(time * animRate + e.id * 0.37) & 1) as 0 | 1;
      const img = isFlashing ? sprite.flashFrames[frameIdx] : sprite.frames[frameIdx];

      // Scale smoothly if objective target or split child differs from base archetype radius
      const scaleFactor = this.getEnemySpriteScale(e, spriteKey);
      const drawW = sprite.logicalWidth * scaleFactor;
      const drawH = sprite.logicalHeight * scaleFactor;

      ctx.drawImage(img, -drawW * 0.5, -drawH * 0.5, drawW, drawH);

      // Curved holographic front shield shimmer on tank (shielder) enemies
      if (spriteKey === 'tank' && !isFlashing) {
        ctx.strokeStyle = 'rgba(255, 92, 130, 0.78)';
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.arc(e.radius * 0.35, 0, e.radius * 0.82, -0.78, 0.78);
        ctx.stroke();
      }
    } else {
      // Headless fallback primitive (only if offscreen canvas unavailable)
      ctx.fillStyle = isFlashing ? '#ffffff' : isFrozen ? '#a5f3fc' : e.color;
      ctx.strokeStyle = '#050811';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(0, 0, e.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    ctx.restore();

    // 5. Status overlays (Freeze crystal rim / Shock crackle)
    if (isFrozen && !isFlashing) {
      ctx.strokeStyle = '#a5f3fc';
      ctx.fillStyle = 'rgba(118, 228, 255, 0.22)';
      ctx.lineWidth = 2;
      this.tracePolygon(ctx, 6, e.radius * 1.12, 0);
      ctx.fill();
      ctx.stroke();
    } else if (e.shockTimer > 0 && !isFlashing) {
      ctx.strokeStyle = '#ffe600';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      const j = Math.sin(time * 55 + e.id) * 3;
      ctx.moveTo(-e.radius * 0.8, -e.radius * 0.4);
      ctx.lineTo(0, -e.radius * 0.9 + j);
      ctx.lineTo(e.radius * 0.8, -e.radius * 0.3);
      ctx.stroke();
    }

    ctx.restore();

    // 6. Crisp HP bar for elites, objective targets, or damaged heavy mobs
    const showHpBar =
      (e.isElite && !e.isBoss) ||
      e.isObjectiveTarget ||
      ((e.archetype === 'tank' || e.archetype === 'splitter') && e.hp < e.maxHp);

    if (showHpBar) {
      const bw = Math.max(28, e.radius * 2.15);
      const bh = 4.5;
      const bx = e.x - bw * 0.5;
      const by = e.y - e.radius - 13;
      ctx.fillStyle = 'rgba(5, 8, 17, 0.88)';
      ctx.fillRect(bx - 1, by - 1, bw + 2, bh + 2);
      ctx.fillStyle = e.objectiveType === 'hunt_golden' ? '#ffd54f' : '#ff2e7a';
      ctx.fillRect(bx, by, bw * Math.max(0, Math.min(1, e.hp / Math.max(1, e.maxHp))), bh);
    }
  }

  private resolveEnemySpriteKey(e: EnemyEntity): EnemySpriteKey {
    if (e.objectiveType === 'hunt_golden') return 'golden_runner';
    if (e.objectiveType === 'destroy_hive') return 'hive_core';
    return e.archetype;
  }

  private getEnemySpriteScale(e: EnemyEntity, key: EnemySpriteKey): number {
    if (e.isSplitChild) return 0.82;
    if (key === 'golden_runner') return Math.max(0.95, e.radius / 18);
    if (key === 'hive_core') return Math.max(0.95, e.radius / 24);
    return 1.0;
  }

  private drawPlayer(
    ctx: CanvasRenderingContext2D,
    player: PlayerRuntime,
    time: number,
  ): void {
    const charDef = CHARACTERS[player.characterId];
    const glowKey = GlowSprites.resolveColorKey(charDef.color);
    const sprite = this.sprites.getHero(player.characterId);

    // Update animated neon scarf/thruster trail
    if (this.lastTrailTime < 0 || time < this.lastTrailTime || time - this.lastTrailTime > 0.25) {
      this.heroTrail.length = 0;
    }
    this.lastTrailTime = time;

    const speed = Math.hypot(player.vx, player.vy);
    if (speed > 20) {
      const last = this.heroTrail[this.heroTrail.length - 1];
      if (!last || Math.hypot(player.x - last.x, player.y - last.y) > 5) {
        this.heroTrail.push({ x: player.x, y: player.y + 4, t: time });
        if (this.heroTrail.length > 9) this.heroTrail.shift();
      }
    }
    while (this.heroTrail.length > 0 && time - this.heroTrail[0].t > 0.22) {
      this.heroTrail.shift();
    }

    // Draw sleek neon scarf/thruster motion ribbon behind hero
    if (this.heroTrail.length >= 2) {
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (let i = 1; i < this.heroTrail.length; i++) {
        const a = this.heroTrail[i - 1];
        const b = this.heroTrail[i];
        const frac = i / this.heroTrail.length;
        ctx.globalAlpha = frac * (player.overdriveActive ? 0.55 : 0.34);
        ctx.strokeStyle = player.overdriveActive ? charDef.accentColor : charDef.color;
        ctx.lineWidth = 2 + frac * 6;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
      ctx.restore();
    }

    if (Math.abs(player.facingX) > 0.12) {
      this.lastPlayerFacingSign = player.facingX >= 0 ? 1 : -1;
    }
    const flipX = this.lastPlayerFacingSign < 0;

    ctx.save();
    ctx.translate(player.x, player.y);

    // 1. Soft dark contact shadow under hero
    ctx.fillStyle = 'rgba(3, 5, 14, 0.62)';
    ctx.beginPath();
    ctx.ellipse(0, player.radius + 4, player.radius * 1.15, player.radius * 0.48, 0, 0, Math.PI * 2);
    ctx.fill();

    // 2. Crisp Overdrive aura rim or subtle player locator ring
    if (player.overdriveActive) {
      this.glows.draw(ctx, glowKey, 0, 0, 44 + Math.sin(time * 16) * 5, 0.46, true);
      ctx.strokeStyle = charDef.accentColor;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, 0, player.radius + 13 + Math.sin(time * 16) * 2.5, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      // Subtle high-readability feet ring so player can always locate themselves instantly
      ctx.strokeStyle = charDef.accentColor;
      ctx.globalAlpha = 0.42;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.ellipse(0, player.radius + 2, player.radius * 1.25, player.radius * 0.52, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // 3. Shield ring
    if (player.shield > 0) {
      ctx.strokeStyle = '#38bdf8';
      ctx.fillStyle = 'rgba(56, 189, 248, 0.12)';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(0, 0, player.radius + 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // 4. Draw Chibi Cyber-Mecha Hero Sprite with facing flip + subtle stride tilt
    const flash = player.hitFlash > 0;
    const isMoving = speed > 18;
    const animRate = isMoving ? 9.5 : 3.5;
    const frameIdx: 0 | 1 = (Math.floor(time * animRate) & 1) as 0 | 1;
    const leanTilt = isMoving ? Math.max(-0.14, Math.min(0.14, player.vx / 1400)) : 0;

    ctx.save();
    ctx.rotate(leanTilt);
    if (flipX) ctx.scale(-1, 1);

    if (sprite) {
      const img = flash ? sprite.flashFrames[frameIdx] : sprite.frames[frameIdx];
      ctx.drawImage(
        img,
        -sprite.logicalWidth * 0.5,
        -sprite.logicalHeight * 0.5 - 3,
        sprite.logicalWidth,
        sprite.logicalHeight,
      );
    } else {
      // Headless fallback
      ctx.fillStyle = flash ? '#ffffff' : charDef.color;
      ctx.strokeStyle = '#050811';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(0, 0, player.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();

    ctx.restore();

    // 5. Compact crisp world-space player HP & Shield bar below feet
    const bw = 44;
    const bh = 5;
    const bx = player.x - bw * 0.5;
    const by = player.y + player.radius + 12;
    ctx.fillStyle = 'rgba(5, 8, 17, 0.9)';
    ctx.fillRect(bx - 1.5, by - 1.5, bw + 3, bh + 3);
    const ratio = Math.max(0, Math.min(1, player.hp / Math.max(1, player.maxHp)));
    ctx.fillStyle = ratio < 0.3 ? '#ff1744' : '#2cff88';
    ctx.fillRect(bx, by, bw * ratio, bh);

    if (player.shield > 0) {
      const shieldRatio = Math.max(0, Math.min(1, player.shield / Math.max(1, player.maxHp)));
      ctx.fillStyle = '#38bdf8';
      ctx.fillRect(bx, by - 3, bw * shieldRatio, 2);
    }
  }

  private drawDrones(
    ctx: CanvasRenderingContext2D,
    drones: DroneUnit[],
    time: number,
    vfx: VfxBudgetProfile,
  ): void {
    for (let i = 0; i < drones.length; i++) {
      const d = drones[i];
      if (d.beamLife > 0) {
        ctx.save();
        ctx.globalAlpha = Math.min(0.85, vfx.vfxAlpha * 1.1);
        ctx.strokeStyle = '#38f9d7';
        ctx.lineWidth = 2.0;
        ctx.beginPath();
        ctx.moveTo(d.x, d.y);
        ctx.lineTo(d.targetX, d.targetY);
        ctx.stroke();
        ctx.restore();
      }
      ctx.save();
      ctx.translate(d.x, d.y);
      this.glows.draw(ctx, 'cyan', 0, 0, 12 * vfx.glowScale, 0.4);
      ctx.rotate(time * 4 + i);
      ctx.fillStyle = '#38f9d7';
      ctx.strokeStyle = '#050811';
      ctx.lineWidth = 2.2;
      this.tracePolygon(ctx, 3, 7.5, 0);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(0, 0, 2.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  private drawEnemyBullets(
    ctx: CanvasRenderingContext2D,
    bullets: EnemyBulletEntity[],
    time: number,
  ): void {
    const pulse = 1 + Math.sin(time * 20) * 0.12;
    for (let i = 0; i < bullets.length; i++) {
      const b = bullets[i];
      const r = b.radius * pulse;

      // Subtle danger halo
      this.glows.draw(ctx, 'red', b.x, b.y, r * 2.1, 0.72);

      // Bold dark outer rim so enemy bullets NEVER blend into neon VFX
      ctx.fillStyle = '#050811';
      ctx.beginPath();
      ctx.arc(b.x, b.y, r + 2.6, 0, Math.PI * 2);
      ctx.fill();

      // Bright red/orange lethal core
      ctx.fillStyle = '#ff2a4b';
      ctx.beginPath();
      ctx.arc(b.x, b.y, r + 0.5, 0, Math.PI * 2);
      ctx.fill();

      // Hot glowing center dot
      ctx.fillStyle = '#fff3b0';
      ctx.beginPath();
      ctx.arc(b.x, b.y, Math.max(2.2, r * 0.48), 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private drawParticles(
    ctx: CanvasRenderingContext2D,
    particles: ParticleEntity[],
    camX: number,
    camY: number,
    w: number,
    h: number,
    vfx: VfxBudgetProfile,
  ): void {
    if (particles.length === 0) return;
    const padX = w * 0.6 + 40;
    const padY = h * 0.6 + 40;

    ctx.save();
    // Avoid full-screen additive whiteout in 'clear' and 'minimal' modes
    if (vfx.useAdditive) {
      ctx.globalCompositeOperation = 'lighter';
    }

    for (let i = 0; i < particles.length; i++) {
      const pt = particles[i];
      if (!pt.active) continue;
      if (vfx.minimalOnly && pt.size < 3.4) continue;
      if (Math.abs(pt.x - camX) > padX || Math.abs(pt.y - camY) > padY) continue;

      const alpha = Math.max(0, pt.life / Math.max(0.01, pt.maxLife)) * vfx.particleAlpha;
      const sz = pt.size * vfx.particleSize;

      if (pt.glow && !vfx.minimalOnly) {
        const key = GlowSprites.resolveColorKey(pt.color);
        this.glows.draw(ctx, key, pt.x, pt.y, sz * 1.85, alpha);
      } else {
        ctx.globalAlpha = alpha;
        ctx.fillStyle = pt.color;
        ctx.fillRect(pt.x - sz * 0.5, pt.y - sz * 0.5, sz, sz);
      }
    }
    ctx.restore();
  }

  private drawDamageTexts(
    ctx: CanvasRenderingContext2D,
    texts: DamageTextEntity[],
    vfx: VfxBudgetProfile,
  ): void {
    if (texts.length === 0) return;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // Cap rendered count cleanly (crit texts always prioritized)
    const maxRender = vfx.minimalOnly ? 16 : 36;
    let rendered = 0;

    for (let pass = 0; pass < 2; pass++) {
      for (let i = texts.length - 1; i >= 0 && rendered < maxRender; i--) {
        const d = texts[i];
        if (!d.active) continue;
        // Pass 0: non-crits (under), Pass 1: crits (on top) — wait, draw non-crits first then crits on top!
        if ((pass === 0 && d.isCrit) || (pass === 1 && !d.isCrit)) continue;
        if (vfx.minimalOnly && !d.isCrit && d.scale <= 1.05) continue;

        rendered += 1;
        const progress = 1 - d.life / Math.max(0.01, d.maxLife);
        const pop =
          progress < 0.18
            ? 0.55 + (progress / 0.18) * 0.8
            : progress < 0.36
              ? 1.35 - ((progress - 0.18) / 0.18) * 0.35
              : 1.0;
        const alpha = progress > 0.68 ? Math.max(0, (1 - progress) / 0.32) : 1;
        const fontSize = Math.round((d.isCrit ? 18 : 12.5) * d.scale * pop);

        ctx.globalAlpha = alpha;
        ctx.font = `900 ${fontSize}px "Inter", system-ui, sans-serif`;
        ctx.lineWidth = d.isCrit ? 4 : 3;
        ctx.lineJoin = 'round';
        ctx.strokeStyle = 'rgba(5, 8, 17, 0.95)';
        ctx.strokeText(d.text, d.x, d.y);
        ctx.fillStyle = d.color;
        ctx.fillText(d.text, d.x, d.y);
      }
    }

    ctx.restore();
  }

  private drawMoveHint(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    time: number,
  ): void {
    const fadeIn = Math.min(1, time / 0.35);
    const fadeOut = time > 5.0 ? Math.max(0, 1 - (time - 5.0)) : 1;
    const alpha = fadeIn * fadeOut;
    if (alpha <= 0.02) return;

    const cx = w * 0.5;
    const cy = Math.min(h - 118, h * 0.8);
    const pulse = 0.5 + 0.5 * Math.sin(time * 5.2);
    const orbOffsetX = Math.cos(time * 3.1) * 6;
    const orbOffsetY = Math.sin(time * 3.1) * 4;

    ctx.save();
    ctx.globalAlpha = alpha * 0.92;

    // Translucent dark cyber pill
    const pillW = 204;
    const pillH = 44;
    const px = cx - pillW * 0.5;
    const py = cy - pillH * 0.5;
    const r = 22;

    ctx.beginPath();
    ctx.moveTo(px + r, py);
    ctx.lineTo(px + pillW - r, py);
    ctx.quadraticCurveTo(px + pillW, py, px + pillW, py + r);
    ctx.lineTo(px + pillW, py + pillH - r);
    ctx.quadraticCurveTo(px + pillW, py + pillH, px + pillW - r, py + pillH);
    ctx.lineTo(px + r, py + pillH);
    ctx.quadraticCurveTo(px, py + pillH, px, py + pillH - r);
    ctx.lineTo(px, py + r);
    ctx.quadraticCurveTo(px, py, px + r, py);
    ctx.closePath();

    ctx.fillStyle = 'rgba(8, 13, 28, 0.72)';
    ctx.fill();
    ctx.strokeStyle = `rgba(0, 240, 255, ${0.42 + pulse * 0.32})`;
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // Subtle pulsing mini joystick ring icon on the left side of the pill
    const jx = px + 26;
    const jy = cy;
    ctx.strokeStyle = `rgba(0, 240, 255, ${0.55 + pulse * 0.35})`;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(jx, jy, 12, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = '#00f0ff';
    ctx.beginPath();
    ctx.arc(jx + orbOffsetX * 0.55, jy + orbOffsetY * 0.55, 4.8, 0, Math.PI * 2);
    ctx.fill();

    // Crisp onboarding text
    ctx.font = '700 13px "Inter", system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#e6f7ff';
    ctx.fillText('拖动移动 · 自动攻击', jx + 20, cy + 0.5);

    ctx.restore();
  }

  private drawOffscreenIndicators(
    ctx: CanvasRenderingContext2D,
    scene: RenderScene,
    camX: number,
    camY: number,
    w: number,
    h: number,
  ): void {
    const targets: Array<{ x: number; y: number; color: string; label: string }> = [];
    if (
      scene.activeObjective &&
      !scene.activeObjective.completed &&
      !scene.activeObjective.failed
    ) {
      targets.push({
        x: scene.activeObjective.x,
        y: scene.activeObjective.y,
        color: '#ffd54f',
        label: '事件',
      });
    }
    for (let i = 0; i < scene.enemies.length; i++) {
      const e = scene.enemies[i];
      if (e.alive && (e.isBoss || e.isElite)) {
        targets.push({
          x: e.x,
          y: e.y,
          color: e.isBoss ? '#ff1744' : '#ffea00',
          label: e.isBoss ? 'BOSS' : '精英',
        });
      }
    }

    const margin = 34;
    for (const t of targets) {
      const sx = w * 0.5 + (t.x - camX);
      const sy = h * 0.5 + (t.y - camY);
      if (sx >= margin && sx <= w - margin && sy >= margin + 60 && sy <= h - margin) {
        continue;
      }
      const ang = Math.atan2(sy - h * 0.5, sx - w * 0.5);
      const clampedX = Math.max(margin, Math.min(w - margin, sx));
      const clampedY = Math.max(margin + 66, Math.min(h - margin, sy));

      ctx.save();
      ctx.translate(clampedX, clampedY);
      ctx.rotate(ang);
      ctx.fillStyle = t.color;
      ctx.strokeStyle = '#050811';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(13, 0);
      ctx.lineTo(-9, -8);
      ctx.lineTo(-5, 0);
      ctx.lineTo(-9, 8);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawVirtualJoystick(
    ctx: CanvasRenderingContext2D,
    joy: VirtualJoystickState,
  ): void {
    ctx.save();
    ctx.strokeStyle = 'rgba(0, 240, 255, 0.42)';
    ctx.fillStyle = 'rgba(0, 240, 255, 0.08)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(joy.originX, joy.originY, joy.maxRadius, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = 'rgba(0, 240, 255, 0.72)';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(joy.currentX, joy.currentY, 20, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  private drawScreenFx(
    ctx: CanvasRenderingContext2D,
    scene: RenderScene,
    w: number,
    h: number,
    vfx: VfxBudgetProfile,
  ): void {
    const { fx, time } = scene;

    // Overdrive neon speed-lines along edges
    if (fx.overdriveActive && !vfx.minimalOnly) {
      ctx.save();
      if (vfx.useAdditive) ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = CHARACTERS[scene.player.characterId].color;
      ctx.globalAlpha = 0.2 * vfx.vfxAlpha;
      ctx.lineWidth = 2;
      for (let i = 0; i < 16; i++) {
        const ang = (i / 16) * Math.PI * 2 + time * 1.4;
        const inner = Math.min(w, h) * 0.44;
        const outer = Math.max(w, h) * 0.72;
        ctx.beginPath();
        ctx.moveTo(w * 0.5 + Math.cos(ang) * inner, h * 0.5 + Math.sin(ang) * inner);
        ctx.lineTo(w * 0.5 + Math.cos(ang) * outer, h * 0.5 + Math.sin(ang) * outer);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Vignette pulse (damage or overdrive)
    if (fx.vignetteAlpha > 0.01) {
      ctx.save();
      const grad = ctx.createRadialGradient(
        w * 0.5,
        h * 0.5,
        Math.min(w, h) * 0.3,
        w * 0.5,
        h * 0.5,
        Math.max(w, h) * 0.72,
      );
      grad.addColorStop(0, 'rgba(0,0,0,0)');
      grad.addColorStop(1, fx.vignetteColor);
      ctx.globalAlpha = Math.min(0.45, fx.vignetteAlpha);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    }

    // Subtle chromatic side bars on big impacts
    if (fx.chromaticPulse > 0.02 && !vfx.minimalOnly) {
      ctx.save();
      ctx.globalAlpha = fx.chromaticPulse * 0.18;
      ctx.fillStyle = '#00f0ff';
      ctx.fillRect(0, 0, 4, h);
      ctx.fillStyle = '#ff2e7a';
      ctx.fillRect(w - 4, 0, 4, h);
      ctx.restore();
    }

    // Screen flash (capped by VFX mode so screen never blinds player)
    if (fx.flashAlpha > 0.01) {
      ctx.save();
      ctx.globalAlpha = Math.min(vfx.flashCap, fx.flashAlpha);
      ctx.fillStyle = fx.flashColor;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    }
  }

  private tracePolygon(
    ctx: CanvasRenderingContext2D,
    sides: number,
    radius: number,
    rotation: number,
  ): void {
    ctx.beginPath();
    for (let i = 0; i < sides; i++) {
      const ang = rotation + (i / sides) * Math.PI * 2;
      const x = Math.cos(ang) * radius;
      const y = Math.sin(ang) * radius;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
  }
}
