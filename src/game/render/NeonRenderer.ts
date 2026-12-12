import { BIOMES, CHARACTERS } from '../data/catalog';
import { GlowSprites, type GlowColorKey } from './GlowSprites';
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

export class NeonRenderer {
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private width = 430;
  private height = 760;
  private dpr = 1;
  private glows = new GlowSprites();

  public attach(canvas: HTMLCanvasElement): void {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.glows.init();
    this.resize();
  }

  public detach(): void {
    this.canvas = null;
    this.ctx = null;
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

    // 1. Cyber grid floor & arena boundary
    this.drawBiomeGrid(ctx, camX, camY, w, h, scene.time, pal);
    this.drawArenaBoundary(ctx, scene.arenaRadius, pal.primary, scene.time);

    // 2. Biome hazards
    this.drawHazards(ctx, scene.hazards, camX, camY, w, h, scene.time);

    // 3. Dynamic objective marker on ground
    if (scene.activeObjective && !scene.activeObjective.completed && !scene.activeObjective.failed) {
      this.drawObjectiveGround(ctx, scene.activeObjective, scene.time);
    }

    // 4. Boss red telegraphs (under entities so clearly readable)
    this.drawTelegraphs(ctx, scene.bossTelegraphs);

    // 5. Pickups
    this.drawPickups(ctx, scene.pickups, camX, camY, w, h, scene.time);

    // 6. Shockwaves (ground layer)
    this.drawShockwaves(ctx, scene.shockwaves);

    // 7. Enemies
    this.drawEnemies(ctx, scene.enemies, camX, camY, w, h, scene.time);

    // 8. Player + Sawblades + Drones
    this.drawSawblades(ctx, scene.sawblades, scene.time);
    this.drawPlayer(ctx, scene.player, scene.time);
    this.drawDrones(ctx, scene.drones, scene.time);

    // 9. Combat VFX (slashes, projectiles, lightning, lasers, enemy bullets)
    this.drawSlashArcs(ctx, scene.slashArcs);
    this.drawProjectiles(ctx, scene.projectiles);
    this.drawEnemyBullets(ctx, scene.enemyBullets);
    this.drawLaserBeams(ctx, scene.laserBeams);
    this.drawLightningArcs(ctx, scene.lightningArcs);

    // 10. Additive glow particles
    this.drawParticles(ctx, scene.particles, camX, camY, w, h);

    // 11. Spring-popping damage numbers
    this.drawDamageTexts(ctx, scene.damageTexts);

    ctx.restore();

    // 12. Off-screen directional arrows (objectives & bosses)
    this.drawOffscreenIndicators(ctx, scene, camX, camY, w, h);

    // 13. Floating virtual joystick indicator
    if (scene.joystick.active) {
      this.drawVirtualJoystick(ctx, scene.joystick);
    }

    // 14. Screen-space Juice FX (Overdrive speedlines, vignette, flash)
    this.drawScreenFx(ctx, scene, w, h);

    ctx.restore();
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

    ctx.strokeStyle = pal.grid;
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
    ctx.save();
    ctx.strokeStyle = pal.gridAccent;
    ctx.globalAlpha = 0.14 + Math.sin(time * 2) * 0.03;
    ctx.lineWidth = 1.5;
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
    ctx.globalAlpha = 0.28;
    for (let x = mStartX; x <= endX; x += major) {
      for (let y = mStartY; y <= endY; y += major) {
        ctx.fillRect(x - 2, y - 2, 4, 4);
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
    ctx.globalAlpha = 0.45 + Math.sin(time * 3) * 0.12;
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
        this.glows.draw(ctx, 'cyan', 0, 0, hz.radius * 1.9, 0.32, true);
        ctx.fillStyle = '#0e1d3a';
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2.5;
        this.tracePolygon(ctx, 8, hz.radius, Math.PI / 8);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#00f0ff';
        ctx.globalAlpha = 0.75 + Math.sin(time * 4 + hz.x) * 0.2;
        this.tracePolygon(ctx, 8, hz.radius * 0.42, -time * 0.5);
        ctx.fill();
      } else if (hz.type === 'lava_fissure') {
        if (hz.isActive) {
          this.glows.draw(ctx, 'orange', 0, 0, hz.radius * 1.25, 0.52, true);
          ctx.fillStyle = 'rgba(255, 61, 0, 0.34)';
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
          ctx.strokeStyle = 'rgba(255, 109, 0, 0.22)';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(0, 0, hz.radius, 0, Math.PI * 2);
          ctx.stroke();
        }
      } else if (hz.type === 'cryo_boost') {
        ctx.fillStyle = 'rgba(56, 249, 215, 0.12)';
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
        ctx.fillStyle = 'rgba(118, 228, 255, 0.13)';
        ctx.strokeStyle = 'rgba(165, 243, 252, 0.65)';
        ctx.lineWidth = 2;
        this.tracePolygon(ctx, 6, hz.radius, time * 0.15);
        ctx.fill();
        ctx.stroke();
      } else if (hz.type === 'void_vortex') {
        if (hz.isActive) {
          this.glows.draw(ctx, 'purple', 0, 0, hz.radius * 1.15, 0.45, true);
          ctx.rotate(hz.angle);
          ctx.strokeStyle = '#d946ef';
          ctx.lineWidth = 2.5;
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
          ctx.strokeStyle = 'rgba(180, 76, 255, 0.18)';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(0, 0, hz.radius, 0, Math.PI * 2);
          ctx.stroke();
        }
      } else if (hz.type === 'overclock_ring') {
        this.glows.draw(ctx, 'gold', 0, 0, hz.radius * 1.1, 0.25, true);
        ctx.fillStyle = 'rgba(255, 213, 79, 0.09)';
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
      this.glows.draw(ctx, 'cyan', 0, 0, obj.radius * 1.35, 0.35, true);
      ctx.fillStyle = 'rgba(0, 240, 255, 0.12)';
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
      this.glows.draw(ctx, 'magenta', 0, 0, obj.radius * 2.4, 0.45, true);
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
        ctx.fillStyle = `rgba(255, 23, 68, ${0.14 + pulse * 0.22})`;
        ctx.fillRect(0, -t.width * 0.5, t.length, t.width);
        ctx.strokeStyle = t.color;
        ctx.lineWidth = 2;
        ctx.setLineDash([12, 8]);
        ctx.strokeRect(0, -t.width * 0.5, t.length, t.width);

        // Filling danger core bar
        ctx.setLineDash([]);
        ctx.fillStyle = 'rgba(255, 234, 0, 0.45)';
        ctx.fillRect(0, -2, t.length * progress, 4);
      } else {
        ctx.fillStyle = `rgba(255, 23, 68, ${0.15 + pulse * 0.2})`;
        ctx.beginPath();
        ctx.arc(0, 0, t.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = t.color;
        ctx.lineWidth = 2.5;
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

      const bob = Math.sin(time * 5 + p.x * 0.05) * 2.5;
      const px = p.x;
      const py = p.y + bob;

      if (p.type === 'xp_small' || p.type === 'xp_med' || p.type === 'xp_large') {
        const key: GlowColorKey =
          p.type === 'xp_large' ? 'gold' : p.type === 'xp_med' ? 'green' : 'cyan';
        const r = p.type === 'xp_large' ? 7 : p.type === 'xp_med' ? 5.5 : 4.2;
        this.glows.draw(ctx, key, px, py, r * 2.5, 0.65);
        ctx.fillStyle =
          p.type === 'xp_large' ? '#ffd54f' : p.type === 'xp_med' ? '#34d399' : '#00f0ff';
        ctx.beginPath();
        ctx.moveTo(px, py - r);
        ctx.lineTo(px + r * 0.78, py);
        ctx.lineTo(px, py + r);
        ctx.lineTo(px - r * 0.78, py);
        ctx.closePath();
        ctx.fill();
      } else if (p.type === 'gold') {
        this.glows.draw(ctx, 'gold', px, py, 16, 0.75);
        ctx.fillStyle = '#ffd54f';
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.2;
        ctx.fillRect(px - 5, py - 5, 10, 10);
        ctx.strokeRect(px - 5, py - 5, 10, 10);
      } else if (p.type === 'medkit') {
        this.glows.draw(ctx, 'green', px, py, 20, 0.75);
        ctx.fillStyle = '#2cff88';
        ctx.fillRect(px - 3, py - 8, 6, 16);
        ctx.fillRect(px - 8, py - 3, 16, 6);
      } else if (p.type === 'magnet') {
        this.glows.draw(ctx, 'cyan', px, py, 24, 0.85);
        ctx.strokeStyle = '#00f0ff';
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.arc(px, py, 8, Math.PI, 0);
        ctx.stroke();
        ctx.fillStyle = '#ff2e7a';
        ctx.fillRect(px - 9.5, py, 3.5, 6);
        ctx.fillRect(px + 6, py, 3.5, 6);
      } else if (p.type === 'nuke') {
        this.glows.draw(ctx, 'orange', px, py, 26, 0.85);
        ctx.fillStyle = '#ff6d00';
        ctx.strokeStyle = '#ffea00';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(px, py, 9, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else if (p.type === 'chest') {
        // Golden Supply Chest with vertical beacon beam!
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const beamGrad = ctx.createLinearGradient(px, py - 140, px, py);
        beamGrad.addColorStop(0, 'rgba(255, 213, 79, 0)');
        beamGrad.addColorStop(1, 'rgba(255, 213, 79, 0.5)');
        ctx.fillStyle = beamGrad;
        ctx.fillRect(px - 14, py - 140, 28, 140);
        ctx.restore();

        this.glows.draw(ctx, 'gold', px, py, 34, 0.9);
        ctx.fillStyle = '#f59e0b';
        ctx.strokeStyle = '#fffbeb';
        ctx.lineWidth = 2.2;
        ctx.fillRect(px - 12, py - 9, 24, 18);
        ctx.strokeRect(px - 12, py - 9, 24, 18);
        ctx.fillStyle = '#ff2e7a';
        ctx.fillRect(px - 3, py - 4, 6, 8);
      }
    }
  }

  private drawEnemies(
    ctx: CanvasRenderingContext2D,
    enemies: EnemyEntity[],
    camX: number,
    camY: number,
    w: number,
    h: number,
    time: number,
  ): void {
    const padX = w * 0.58 + 80;
    const padY = h * 0.58 + 80;

    for (let i = 0; i < enemies.length; i++) {
      const e = enemies[i];
      if (!e.alive) continue;
      if (Math.abs(e.x - camX) > padX || Math.abs(e.y - camY) > padY) continue;

      ctx.save();
      ctx.translate(e.x, e.y);

      // Elite / Boss halo
      if (e.isBoss || e.isElite || e.isObjectiveTarget) {
        const key: GlowColorKey = e.isBoss
          ? 'red'
          : e.objectiveType === 'hunt_golden'
            ? 'gold'
            : 'magenta';
        this.glows.draw(ctx, key, 0, 0, e.radius * 2.1, 0.58, true);
      }

      // Vulnerability indicator ring (Thunder 4pc)
      if (e.vulnerableTimer > 0) {
        ctx.strokeStyle = '#00f0ff';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(0, 0, e.radius + 5, 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.scale(e.squashX, e.squashY);

      const isFlashing = e.hitFlash > 0;
      const isFrozen = e.freezeTimer > 0;
      const bodyColor = isFlashing
        ? '#ffffff'
        : isFrozen
          ? '#a5f3fc'
          : e.color;
      const coreColor = isFlashing ? '#ffffff' : e.coreColor;

      ctx.fillStyle = bodyColor;
      ctx.strokeStyle = isFlashing ? '#ffffff' : '#060714';
      ctx.lineWidth = e.isBoss ? 3 : 1.8;

      if (e.archetype === 'boss') {
        // Giant spinning cyber core OMEGA NEXUS
        ctx.save();
        ctx.rotate(time * 0.9);
        this.tracePolygon(ctx, 8, e.radius, 0);
        ctx.fill();
        ctx.stroke();
        ctx.restore();

        ctx.save();
        ctx.rotate(-time * 1.8);
        ctx.fillStyle = coreColor;
        this.tracePolygon(ctx, 4, e.radius * 0.55, 0);
        ctx.fill();
        ctx.restore();
      } else if (e.archetype === 'mini_boss') {
        ctx.save();
        ctx.rotate(time * 1.4);
        this.tracePolygon(ctx, 6, e.radius, 0);
        ctx.fill();
        ctx.stroke();
        ctx.restore();

        ctx.fillStyle = coreColor;
        ctx.beginPath();
        ctx.arc(0, 0, e.radius * 0.42, 0, Math.PI * 2);
        ctx.fill();
      } else if (e.archetype === 'tank') {
        this.tracePolygon(ctx, 6, e.radius, Math.PI / 6);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = coreColor;
        ctx.fillRect(-e.radius * 0.35, -e.radius * 0.35, e.radius * 0.7, e.radius * 0.7);
      } else if (e.archetype === 'assassin' || e.archetype === 'charger') {
        const ang = Math.atan2(e.vy, e.vx);
        ctx.rotate(ang);
        ctx.beginPath();
        ctx.moveTo(e.radius * 1.25, 0);
        ctx.lineTo(-e.radius * 0.9, -e.radius * 0.85);
        ctx.lineTo(-e.radius * 0.45, 0);
        ctx.lineTo(-e.radius * 0.9, e.radius * 0.85);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else if (e.archetype === 'shooter') {
        this.tracePolygon(ctx, 4, e.radius * 1.15, time * 1.5);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = coreColor;
        ctx.beginPath();
        ctx.arc(0, 0, e.radius * 0.36, 0, Math.PI * 2);
        ctx.fill();
      } else if (e.archetype === 'splitter') {
        this.tracePolygon(ctx, 5, e.radius, -time);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = coreColor;
        ctx.beginPath();
        ctx.arc(0, 0, e.radius * 0.4, 0, Math.PI * 2);
        ctx.fill();
      } else {
        // Swarmer neon drone-bug
        ctx.beginPath();
        ctx.arc(0, 0, e.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = coreColor;
        ctx.beginPath();
        ctx.arc(0, 0, e.radius * 0.42, 0, Math.PI * 2);
        ctx.fill();
      }

      // Freeze crystal overlay or shock jitter
      if (isFrozen && !isFlashing) {
        ctx.strokeStyle = '#e0faff';
        ctx.lineWidth = 2;
        this.tracePolygon(ctx, 6, e.radius * 1.15, 0);
        ctx.stroke();
      }

      ctx.restore();

      // Local HP bar for elites, objective targets, or damaged tanks
      if ((e.isElite && !e.isBoss) || e.isObjectiveTarget || (e.archetype === 'tank' && e.hp < e.maxHp)) {
        const bw = e.radius * 2.2;
        const bh = 4.5;
        const bx = e.x - bw * 0.5;
        const by = e.y - e.radius - 11;
        ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
        ctx.fillRect(bx, by, bw, bh);
        ctx.fillStyle = e.isObjectiveTarget ? '#ffd54f' : '#ff2e7a';
        ctx.fillRect(bx, by, bw * Math.max(0, Math.min(1, e.hp / e.maxHp)), bh);
      }
    }
  }

  private drawPlayer(
    ctx: CanvasRenderingContext2D,
    player: PlayerRuntime,
    time: number,
  ): void {
    const charDef = CHARACTERS[player.characterId];
    const glowKey = GlowSprites.resolveColorKey(charDef.color);

    ctx.save();
    ctx.translate(player.x, player.y);

    // Overdrive glowing energy aura
    if (player.overdriveActive) {
      this.glows.draw(ctx, glowKey, 0, 0, 62 + Math.sin(time * 18) * 8, 0.72, true);
      ctx.strokeStyle = charDef.accentColor;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, 0, player.radius + 14 + Math.sin(time * 16) * 3, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      this.glows.draw(ctx, glowKey, 0, 0, 36, 0.48, true);
    }

    // Shield bubble
    if (player.shield > 0) {
      ctx.strokeStyle = '#38bdf8';
      ctx.fillStyle = 'rgba(56, 189, 248, 0.14)';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(0, 0, player.radius + 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Mech chevron oriented along facing direction
    const facingAng = Math.atan2(player.facingY, player.facingX);
    ctx.rotate(facingAng);

    const flash = player.hitFlash > 0;
    ctx.fillStyle = flash ? '#ffffff' : charDef.color;
    ctx.strokeStyle = flash ? '#ffffff' : charDef.accentColor;
    ctx.lineWidth = 2.2;

    ctx.beginPath();
    ctx.moveTo(player.radius + 5, 0);
    ctx.lineTo(-player.radius * 0.75, -player.radius * 0.92);
    ctx.lineTo(-player.radius * 0.35, 0);
    ctx.lineTo(-player.radius * 0.75, player.radius * 0.92);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Inner bright cockpit core
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(2, 0, 4.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();

    // Compact world-space player HP bar below feet
    const bw = 42;
    const bh = 4.5;
    const bx = player.x - bw * 0.5;
    const by = player.y + player.radius + 10;
    ctx.fillStyle = 'rgba(6, 7, 20, 0.8)';
    ctx.fillRect(bx - 1, by - 1, bw + 2, bh + 2);
    const ratio = Math.max(0, Math.min(1, player.hp / Math.max(1, player.maxHp)));
    ctx.fillStyle = ratio < 0.3 ? '#ff1744' : '#2cff88';
    ctx.fillRect(bx, by, bw * ratio, bh);
  }

  private drawSawblades(
    ctx: CanvasRenderingContext2D,
    sawblades: SawbladeOrb[],
    time: number,
  ): void {
    for (let i = 0; i < sawblades.length; i++) {
      const s = sawblades[i];
      ctx.save();
      ctx.translate(s.x, s.y);
      this.glows.draw(ctx, s.evolved ? 'gold' : 'magenta', 0, 0, s.radius * 1.9, 0.55);
      ctx.rotate(time * (s.ring === 0 ? 16 : -14));

      const teeth = s.evolved ? 8 : 6;
      ctx.fillStyle = s.evolved ? '#ffea00' : '#ff52a8';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.6;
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

      ctx.fillStyle = '#060714';
      ctx.beginPath();
      ctx.arc(0, 0, s.radius * 0.28, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  private drawDrones(
    ctx: CanvasRenderingContext2D,
    drones: DroneUnit[],
    time: number,
  ): void {
    for (let i = 0; i < drones.length; i++) {
      const d = drones[i];
      if (d.beamLife > 0) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.strokeStyle = '#38f9d7';
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.moveTo(d.x, d.y);
        ctx.lineTo(d.targetX, d.targetY);
        ctx.stroke();
        ctx.restore();
      }
      ctx.save();
      ctx.translate(d.x, d.y);
      this.glows.draw(ctx, 'cyan', 0, 0, 16, 0.6);
      ctx.rotate(time * 4 + i);
      ctx.fillStyle = '#38f9d7';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.4;
      this.tracePolygon(ctx, 3, 8, 0);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawSlashArcs(ctx: CanvasRenderingContext2D, arcs: SlashArcEffect[]): void {
    if (arcs.length === 0) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    for (let i = 0; i < arcs.length; i++) {
      const a = arcs[i];
      const alpha = Math.max(0, a.life / Math.max(0.01, a.maxLife));
      const start = a.angle - a.arcSpread * 0.5;
      const end = a.angle + a.arcSpread * 0.5;

      // Outer glowing crescent
      ctx.globalAlpha = alpha * 0.78;
      ctx.strokeStyle = a.color;
      ctx.lineWidth = (a.isCrossUlt ? 34 : a.evolved ? 22 : 16) * (0.5 + alpha * 0.5);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(a.x, a.y, a.radius * (1.03 - alpha * 0.08), start, end);
      ctx.stroke();

      // White-hot inner edge
      ctx.globalAlpha = alpha * 0.95;
      ctx.strokeStyle = a.accentColor;
      ctx.lineWidth = (a.isCrossUlt ? 10 : 6) * alpha;
      ctx.beginPath();
      ctx.arc(a.x, a.y, a.radius * (1.05 - alpha * 0.08), start, end);
      ctx.stroke();
    }

    ctx.restore();
  }

  private drawProjectiles(ctx: CanvasRenderingContext2D, projectiles: ProjectileEntity[]): void {
    for (let i = 0; i < projectiles.length; i++) {
      const p = projectiles[i];
      if (!p.active) continue;
      const glowKey = GlowSprites.resolveColorKey(p.color);
      this.glows.draw(ctx, glowKey, p.x, p.y, p.radius * 2.2, 0.72);

      ctx.save();
      if (p.kind === 'boomerang') {
        ctx.translate(p.x, p.y);
        ctx.rotate(p.spinAngle);
        ctx.strokeStyle = p.color;
        ctx.lineWidth = p.evolved ? 6 : 4;
        ctx.beginPath();
        ctx.arc(0, 0, p.radius, -Math.PI * 0.4, Math.PI * 0.65);
        ctx.stroke();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
        ctx.stroke();
      } else {
        // Motion trail line
        ctx.strokeStyle = p.color;
        ctx.lineWidth = Math.max(2, p.radius * 0.85);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(p.prevX - p.vx * 0.015, p.prevY - p.vy * 0.015);
        ctx.lineTo(p.x, p.y);
        ctx.stroke();

        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(p.x, p.y, Math.max(2.5, p.radius * 0.48), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  private drawEnemyBullets(ctx: CanvasRenderingContext2D, bullets: EnemyBulletEntity[]): void {
    for (let i = 0; i < bullets.length; i++) {
      const b = bullets[i];
      this.glows.draw(ctx, 'red', b.x, b.y, b.radius * 2.4, 0.85);
      ctx.fillStyle = b.color;
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.radius * 0.45, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private drawLaserBeams(ctx: CanvasRenderingContext2D, beams: LaserBeamEffect[]): void {
    if (beams.length === 0) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';

    for (let i = 0; i < beams.length; i++) {
      const b = beams[i];
      const alpha = Math.max(0, b.life / Math.max(0.01, b.maxLife));
      const wScale = b.evolved ? 0.85 + Math.sin(alpha * 25) * 0.15 : alpha;

      // Outer bloom
      ctx.globalAlpha = Math.min(1, alpha * 1.4) * 0.45;
      ctx.strokeStyle = b.color;
      ctx.lineWidth = b.width * 1.9 * wScale;
      ctx.beginPath();
      ctx.moveTo(b.x1, b.y1);
      ctx.lineTo(b.x2, b.y2);
      ctx.stroke();

      // Core beam
      ctx.globalAlpha = Math.min(1, alpha * 1.8);
      ctx.strokeStyle = b.accentColor;
      ctx.lineWidth = b.width * 0.72 * wScale;
      ctx.beginPath();
      ctx.moveTo(b.x1, b.y1);
      ctx.lineTo(b.x2, b.y2);
      ctx.stroke();

      // White hot spine
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = Math.max(2, b.width * 0.28 * wScale);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawLightningArcs(ctx: CanvasRenderingContext2D, arcs: LightningArcEffect[]): void {
    if (arcs.length === 0) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    for (let i = 0; i < arcs.length; i++) {
      const a = arcs[i];
      if (a.points.length < 2) continue;
      const alpha = Math.max(0, a.life / Math.max(0.01, a.maxLife));

      ctx.globalAlpha = alpha * 0.55;
      ctx.strokeStyle = a.color;
      ctx.lineWidth = a.width * 2.8;
      ctx.beginPath();
      ctx.moveTo(a.points[0].x, a.points[0].y);
      for (let p = 1; p < a.points.length; p++) {
        ctx.lineTo(a.points[p].x, a.points[p].y);
      }
      ctx.stroke();

      ctx.globalAlpha = alpha;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = a.width * 0.9;
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawShockwaves(ctx: CanvasRenderingContext2D, rings: ShockwaveEffect[]): void {
    if (rings.length === 0) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < rings.length; i++) {
      const s = rings[i];
      const alpha = Math.max(0, s.life / Math.max(0.01, s.maxLife));
      ctx.globalAlpha = alpha * 0.85;
      ctx.strokeStyle = s.color;
      ctx.lineWidth = Math.max(1.5, s.lineWidth * alpha);
      ctx.beginPath();
      ctx.arc(s.x, s.y, Math.max(2, s.radius), 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawParticles(
    ctx: CanvasRenderingContext2D,
    particles: ParticleEntity[],
    camX: number,
    camY: number,
    w: number,
    h: number,
  ): void {
    if (particles.length === 0) return;
    const padX = w * 0.6 + 40;
    const padY = h * 0.6 + 40;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < particles.length; i++) {
      const pt = particles[i];
      if (!pt.active) continue;
      if (Math.abs(pt.x - camX) > padX || Math.abs(pt.y - camY) > padY) continue;
      const alpha = Math.max(0, pt.life / Math.max(0.01, pt.maxLife));

      if (pt.glow) {
        const key = GlowSprites.resolveColorKey(pt.color);
        this.glows.draw(ctx, key, pt.x, pt.y, pt.size * 2.4, alpha * 0.9);
      } else {
        ctx.globalAlpha = alpha;
        ctx.fillStyle = pt.color;
        ctx.fillRect(pt.x - pt.size * 0.5, pt.y - pt.size * 0.5, pt.size, pt.size);
      }
    }
    ctx.restore();
  }

  private drawDamageTexts(
    ctx: CanvasRenderingContext2D,
    texts: DamageTextEntity[],
  ): void {
    if (texts.length === 0) return;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (let i = 0; i < texts.length; i++) {
      const d = texts[i];
      if (!d.active) continue;
      const progress = 1 - d.life / Math.max(0.01, d.maxLife);
      // Spring pop curve: overshoots to 1.35x then settles smoothly
      const pop =
        progress < 0.18
          ? 0.55 + (progress / 0.18) * 0.82
          : progress < 0.36
            ? 1.37 - ((progress - 0.18) / 0.18) * 0.37
            : 1.0;
      const alpha = progress > 0.68 ? Math.max(0, (1 - progress) / 0.32) : 1;
      const fontSize = Math.round((d.isCrit ? 19 : 13) * d.scale * pop);

      ctx.globalAlpha = alpha;
      ctx.font = `900 ${fontSize}px "Inter", system-ui, sans-serif`;
      ctx.lineWidth = d.isCrit ? 4 : 3;
      ctx.strokeStyle = 'rgba(5, 6, 18, 0.92)';
      ctx.strokeText(d.text, d.x, d.y);
      ctx.fillStyle = d.color;
      ctx.fillText(d.text, d.x, d.y);
    }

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
      ctx.strokeStyle = '#060714';
      ctx.lineWidth = 2;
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
  ): void {
    const { fx, time } = scene;

    // Overdrive neon speed-lines along edges
    if (fx.overdriveActive) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = CHARACTERS[scene.player.characterId].color;
      ctx.globalAlpha = 0.28;
      ctx.lineWidth = 2;
      for (let i = 0; i < 16; i++) {
        const ang = (i / 16) * Math.PI * 2 + time * 1.4;
        const inner = Math.min(w, h) * 0.42;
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
        Math.min(w, h) * 0.28,
        w * 0.5,
        h * 0.5,
        Math.max(w, h) * 0.72,
      );
      grad.addColorStop(0, 'rgba(0,0,0,0)');
      grad.addColorStop(1, fx.vignetteColor);
      ctx.globalAlpha = fx.vignetteAlpha;
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    }

    // Subtle chromatic side bars on big impacts
    if (fx.chromaticPulse > 0.02) {
      ctx.save();
      ctx.globalAlpha = fx.chromaticPulse * 0.22;
      ctx.fillStyle = '#00f0ff';
      ctx.fillRect(0, 0, 5, h);
      ctx.fillStyle = '#ff2e7a';
      ctx.fillRect(w - 5, 0, 5, h);
      ctx.restore();
    }

    // Screen flash
    if (fx.flashAlpha > 0.01) {
      ctx.save();
      ctx.globalAlpha = fx.flashAlpha;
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
