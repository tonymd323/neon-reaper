import { BIOMES, CHARACTERS } from '../data/catalog';
import { BiomeTiles } from './BiomeTiles';
import { GlowSprites, type GlowColorKey } from './GlowSprites';
import { SpriteAtlas, type AnimFrame, type EnemySpriteKey, type PickupSpriteKey } from './SpriteAtlas';
import { WorldLandmarks } from './WorldLandmarks';
import type { VirtualJoystickState } from '../systems/InputController';
import type {
  BiomeId,
  StageHazard,
  StageObjective,
  WarpPortal,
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
export type DamageTextMode = 'compact' | 'full' | 'off';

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
  warpPortals?: WarpPortal[];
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
  damageTextMode?: DamageTextMode;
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
  private biomeTiles = new BiomeTiles();
  private worldLandmarks = new WorldLandmarks();
  private heroTrail: Array<{ x: number; y: number; t: number }> = [];
  private lastTrailTime = -1;
  private lastPlayerFacingSign = 1;

  public attach(canvas: HTMLCanvasElement): void {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.glows.init();
    this.sprites.init();
    this.biomeTiles.init();
    this.worldLandmarks.init();
    this.resize();
  }

  public detach(): void {
    this.canvas = null;
    this.ctx = null;
    this.heroTrail.length = 0;
    this.worldLandmarks.reset();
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

    // World camera transform (STRICTLY NO camera rotation for anti-dizziness)
    const camX = scene.camera.x - scene.camera.shakeX;
    const camY = scene.camera.y - scene.camera.shakeY;

    ctx.save();
    ctx.translate(w * 0.5, h * 0.5);
    ctx.translate(-camX, -camY);

    // =========================================================================
    // LAYER 1: Base Biome Floor, 2-Layer Sub-Floor Parallax Depth, Architectural
    // Landmarks & Ground Light Pools, Persistent Battle Scorch Decals,
    // Atmospheric Motes, Energy Fence, Hazards, Objectives, Warp Portals, Telegraphs
    // =========================================================================
    this.biomeTiles.drawFloor(ctx, scene.biome, camX, camY, w, h, scene.time, pal);
    this.worldLandmarks.drawParallaxDepth(ctx, scene.biome, camX, camY, w, h, scene.time);
    this.worldLandmarks.drawLandmarks(
      ctx,
      scene.biome,
      scene.arenaRadius,
      camX,
      camY,
      w,
      h,
      scene.time,
    );
    this.worldLandmarks.syncShockwaves(scene.shockwaves, scene.time, scene.biome);
    this.worldLandmarks.drawScorchDecals(ctx, camX, camY, w, h, scene.time);

    this.drawAmbientMotes(ctx, scene.biome, camX, camY, w, h, scene.time, vfx);
    this.drawBossFightPerimeter(ctx, scene.enemies, scene.time);
    this.drawArenaBoundary(ctx, scene.arenaRadius, pal.primary, pal.secondary, camX, camY, w, h, scene.time);
    this.drawHazards(ctx, scene.hazards, camX, camY, w, h, scene.time);

    const objTarget = this.resolveObjectiveTarget(scene);
    if (scene.activeObjective && !scene.activeObjective.completed && !scene.activeObjective.failed) {
      this.drawObjectiveGround(ctx, scene.activeObjective, scene.enemies, scene.time);
      if (objTarget) {
        this.drawObjectiveGroundChevrons(ctx, scene.player, objTarget, scene.time);
      }
    }

    if (scene.warpPortals && scene.warpPortals.length > 0) {
      this.drawWarpPortals(ctx, scene.warpPortals, camX, camY, w, h, scene.time);
    }

    this.drawTelegraphs(ctx, scene.bossTelegraphs);

    // =========================================================================
    // LAYER 2: Pickups (Iconic illustrated XP crystals, coins, medkits, magnets, EMP nukes, chests)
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
    // LAYER 3.5: High-Contrast Trap Danger Overlay (ALWAYS ABOVE Friendly VFX!)
    // =========================================================================
    this.drawHazardDangerOverlay(ctx, scene.hazards, camX, camY, w, h, scene.time);

    // =========================================================================
    // LAYER 4: HIGH-CONTRAST FOREGROUND ENTITIES (ALWAYS CRISP & UNOBSCURED)
    // =========================================================================
    this.drawEnemies(ctx, scene.enemies, scene.player, camX, camY, w, h, scene.time);
    this.drawPlayer(ctx, scene.player, scene.time);
    this.drawDrones(ctx, scene.drones, scene.time, vfx);

    // Diegetic Player-Orbiting Objective Compass Arrow (always crisp above combat clutter!)
    if (objTarget && scene.activeObjective) {
      this.drawObjectivePlayerCompass(ctx, scene.player, scene.activeObjective, objTarget, scene.time);
    }

    // Enemy lethal projectiles & boss beams ALWAYS drawn ABOVE friendly VFX & entities!
    this.drawLaserBeams(ctx, scene.laserBeams, true, vfx);
    this.drawEnemyBullets(ctx, scene.enemyBullets, scene.time);

    // =========================================================================
    // LAYER 5: Restrained Sparks & Smart Damage Texts
    // =========================================================================
    this.drawParticles(ctx, scene.particles, camX, camY, w, h, vfx);
    this.drawDamageTexts(ctx, scene.damageTexts, vfx, scene.damageTextMode ?? 'compact');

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

  private drawAmbientMotes(
    ctx: CanvasRenderingContext2D,
    biome: BiomeId,
    camX: number,
    camY: number,
    w: number,
    h: number,
    time: number,
    vfx: VfxBudgetProfile,
  ): void {
    if (vfx.minimalOnly) return;

    const cell = 128;
    const halfW = w * 0.56 + cell;
    const halfH = h * 0.56 + cell;
    const minCX = Math.floor((camX - halfW) / cell);
    const maxCX = Math.ceil((camX + halfW) / cell);
    const minCY = Math.floor((camY - halfH) / cell);
    const maxCY = Math.ceil((camY + halfH) / cell);

    ctx.save();
    for (let cx = minCX; cx <= maxCX; cx++) {
      for (let cy = minCY; cy <= maxCY; cy++) {
        // Deterministic fast hash per world cell (zero allocations)
        const h1 = Math.sin(cx * 127.1 + cy * 311.7) * 43758.5453;
        const r1 = h1 - Math.floor(h1);
        if (r1 > 0.62) continue;

        const h2 = Math.sin(cx * 269.5 + cy * 183.3) * 43758.5453;
        const r2 = h2 - Math.floor(h2);
        const h3 = Math.sin(cx * 419.2 + cy * 371.9) * 43758.5453;
        const r3 = h3 - Math.floor(h3);

        const baseX = cx * cell + r1 * cell;
        const baseY = cy * cell + r2 * cell;
        const twinkle = 0.45 + 0.55 * Math.sin(time * (2.2 + r3 * 2.5) + r1 * 12);

        if (biome === 'plasma_reactor') {
          // Rising warm embers drifting upward
          const driftY = -((time * (24 + r3 * 18) + r2 * cell) % cell);
          const driftX = Math.sin(time * 2.4 + r1 * 10) * 10;
          const x = baseX + driftX;
          const y = baseY + driftY + cell * 0.5;
          ctx.globalAlpha = 0.24 * twinkle;
          ctx.fillStyle = r3 > 0.5 ? '#ffab00' : '#ff6d00';
          ctx.beginPath();
          ctx.arc(x, y, 1.3 + r3 * 1.4, 0, Math.PI * 2);
          ctx.fill();
        } else if (biome === 'cryo_datastream') {
          // Drifting translucent frost & snow flecks
          const driftX = ((time * (14 + r3 * 10) + r1 * cell) % cell) - cell * 0.5;
          const driftY = ((time * (12 + r2 * 8) + r2 * cell) % cell) - cell * 0.5;
          const x = baseX + driftX;
          const y = baseY + driftY;
          ctx.globalAlpha = 0.2 * twinkle;
          ctx.fillStyle = '#d8f9ff';
          const sz = 1.4 + r3 * 1.4;
          ctx.beginPath();
          ctx.moveTo(x, y - sz);
          ctx.lineTo(x + sz, y);
          ctx.lineTo(x, y + sz);
          ctx.lineTo(x - sz, y);
          ctx.closePath();
          ctx.fill();
        } else if (biome === 'void_singularity') {
          // Softly twinkling violet & astral-gold cosmic starlight motes
          const orbit = time * (0.4 + r3 * 0.5) + r1 * 6.28;
          const x = baseX + Math.cos(orbit) * 8;
          const y = baseY + Math.sin(orbit) * 8;
          ctx.globalAlpha = 0.24 * twinkle;
          ctx.fillStyle = r3 > 0.72 ? '#ffd54f' : '#d8b4fe';
          const sz = 1.1 + r3 * 1.3;
          ctx.beginPath();
          ctx.arc(x, y, sz, 0, Math.PI * 2);
          ctx.fill();
        } else {
          // neon_ruins: subtle floating cyan cyber-dust & tiny data-specks
          const x = baseX + Math.sin(time * 1.1 + r2 * 8) * 9;
          const y = baseY + Math.cos(time * 0.9 + r1 * 8) * 9;
          ctx.globalAlpha = 0.18 * twinkle;
          ctx.fillStyle = r3 > 0.8 ? '#ff2e7a' : '#00f0ff';
          const sz = 1.4 + r3 * 1.2;
          ctx.fillRect(x - sz * 0.5, y - sz * 0.5, sz, sz);
        }
      }
    }
    ctx.restore();
  }

  private drawBossFightPerimeter(
    ctx: CanvasRenderingContext2D,
    enemies: EnemyEntity[],
    time: number,
  ): void {
    let activeBoss: EnemyEntity | null = null;
    for (let i = 0; i < enemies.length; i++) {
      const e = enemies[i];
      if (e.alive && e.isBoss) {
        activeBoss = e;
        break;
      }
    }
    if (!activeBoss) return;

    const bossExt = activeBoss as EnemyEntity & { bossPhase?: number };
    const hpRatio = activeBoss.hp / Math.max(1, activeBoss.maxHp);
    const phase =
      typeof bossExt.bossPhase === 'number'
        ? bossExt.bossPhase
        : hpRatio <= 0.35
          ? 3
          : hpRatio <= 0.68
            ? 2
            : 1;

    const ringR = 260;
    const pulse = 0.5 + 0.5 * Math.sin(time * (phase >= 3 ? 8 : 4.5));
    const ringColor = phase >= 3 ? '#ffea00' : '#ff1744';

    ctx.save();
    ctx.translate(activeBoss.x, activeBoss.y);

    // Subtle outer tactical boss engagement ring
    ctx.strokeStyle = ringColor;
    ctx.globalAlpha = 0.12 + pulse * 0.08;
    ctx.lineWidth = 2.4;
    ctx.setLineDash([18, 14]);
    ctx.beginPath();
    ctx.arc(0, 0, ringR, 0, Math.PI * 2);
    ctx.stroke();

    // Slowly rotating cardinal warning brackets
    ctx.setLineDash([]);
    ctx.rotate(time * (phase >= 3 ? 0.5 : 0.25));
    ctx.globalAlpha = 0.22 + pulse * 0.12;
    ctx.lineWidth = 2.8;
    for (let k = 0; k < 4; k++) {
      const a = (k * Math.PI) / 2;
      ctx.beginPath();
      ctx.arc(0, 0, ringR + 6, a - 0.16, a + 0.16);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawArenaBoundary(
    ctx: CanvasRenderingContext2D,
    arenaRadius: number,
    primaryColor: string,
    secondaryColor: string,
    camX: number,
    camY: number,
    w: number,
    h: number,
    time: number,
  ): void {
    // Quick radial culling: skip if entire viewport is well inside the arena
    const camDist = Math.hypot(camX, camY);
    const viewDiag = Math.hypot(w, h) * 0.58 + 90;
    if (camDist + viewDiag < arenaRadius - 30) return;

    const pylonCount = Math.max(24, Math.round((Math.PI * 2 * arenaRadius) / 140));
    const step = (Math.PI * 2) / pylonCount;
    const pulse = 0.5 + 0.5 * Math.sin(time * 4.5);

    ctx.save();

    // Subtle danger haze just outside the fence
    ctx.strokeStyle = secondaryColor;
    ctx.globalAlpha = 0.12 + pulse * 0.06;
    ctx.lineWidth = 24;
    ctx.beginPath();
    ctx.arc(0, 0, arenaRadius + 14, 0, Math.PI * 2);
    ctx.stroke();

    const padX = w * 0.6 + 160;
    const padY = h * 0.6 + 160;

    // Segmented energy fence beams + warning pylons (frustum culled per segment)
    for (let i = 0; i < pylonCount; i++) {
      const a1 = i * step;
      const a2 = (i + 1) * step;
      const x1 = Math.cos(a1) * arenaRadius;
      const y1 = Math.sin(a1) * arenaRadius;
      const x2 = Math.cos(a2) * arenaRadius;
      const y2 = Math.sin(a2) * arenaRadius;

      const midX = (x1 + x2) * 0.5;
      const midY = (y1 + y2) * 0.5;
      if (Math.abs(midX - camX) > padX || Math.abs(midY - camY) > padY) continue;

      // Outer energy glow beam
      ctx.globalAlpha = 0.24 + pulse * 0.12;
      ctx.strokeStyle = primaryColor;
      ctx.lineWidth = 9;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();

      // Dual parallel crisp fence laser rails
      const nx = Math.cos((a1 + a2) * 0.5) * 3.5;
      const ny = Math.sin((a1 + a2) * 0.5) * 3.5;
      ctx.globalAlpha = 0.72 + pulse * 0.2;
      ctx.strokeStyle = primaryColor;
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      ctx.moveTo(x1 + nx, y1 + ny);
      ctx.lineTo(x2 + nx, y2 + ny);
      ctx.moveTo(x1 - nx, y1 - ny);
      ctx.lineTo(x2 - nx, y2 - ny);
      ctx.stroke();

      // Animated traveling energy pulse packet along the fence segment
      const t = (time * 1.4 + i * 0.27) % 1;
      const px = x1 + (x2 - x1) * t;
      const py = y1 + (y2 - y1) * t;
      ctx.globalAlpha = 0.85;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(px, py, 2.6, 0, Math.PI * 2);
      ctx.fill();

      // Armored octagonal Warning Pylon at vertex (x1, y1)
      ctx.save();
      ctx.translate(x1, y1);
      ctx.globalAlpha = 1;

      // Ground drop shadow
      ctx.fillStyle = 'rgba(2, 4, 12, 0.72)';
      ctx.beginPath();
      ctx.arc(3, 5, 11.5, 0, Math.PI * 2);
      ctx.fill();

      // Dark metallic octagonal pylon base
      this.tracePolygon(ctx, 8, 10.5, Math.PI / 8);
      ctx.fillStyle = '#141e33';
      ctx.fill();
      ctx.strokeStyle = '#050811';
      ctx.lineWidth = 2;
      ctx.stroke();

      // Beveled upper pylon cap + hazard rim
      this.tracePolygon(ctx, 8, 7.2, Math.PI / 8);
      ctx.fillStyle = '#263654';
      ctx.fill();
      ctx.strokeStyle = primaryColor;
      ctx.lineWidth = 1.4;
      ctx.stroke();

      // Pulsing warning beacon light on top
      const beaconOn = Math.sin(time * 6 + i * 0.9) > 0;
      ctx.fillStyle = beaconOn ? secondaryColor : primaryColor;
      ctx.beginPath();
      ctx.arc(0, 0, 3.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(-0.8, -0.8, 1.1, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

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
    const padX = w * 0.65 + 180;
    const padY = h * 0.65 + 180;

    for (let i = 0; i < hazards.length; i++) {
      const hz = hazards[i];
      if (Math.abs(hz.x - camX) > padX || Math.abs(hz.y - camY) > padY) continue;

      ctx.save();
      ctx.translate(hz.x, hz.y);

      if (hz.type === 'energy_pillar') {
        this.drawEnergyPillarHazard(ctx, hz, time);
      } else if (hz.type === 'lava_fissure') {
        this.drawLavaFissureHazard(ctx, hz, time);
      } else if (hz.type === 'cryo_boost') {
        this.drawCryoBoostHazard(ctx, hz, time);
      } else if (hz.type === 'cryo_slow') {
        this.drawCryoSlowHazard(ctx, hz, time);
      } else if (hz.type === 'void_vortex') {
        this.drawVoidVortexHazard(ctx, hz, time);
      } else if (hz.type === 'overclock_ring') {
        this.drawOverclockAltarHazard(ctx, hz, time);
      } else if (hz.type === 'plasma_mine') {
        this.drawPlasmaMineHazard(ctx, hz, time);
      } else if (hz.type === 'laser_gate') {
        this.drawLaserGateHazard(ctx, hz, time);
      }

      ctx.restore();
    }
  }

  /**
   * High-contrast danger overlay rendered AFTER all friendly projectiles/slashes/lasers/shockwaves
   * (right before enemies & enemy bullets) so friendly bullet storms can NEVER cover traps!
   */
  private drawHazardDangerOverlay(
    ctx: CanvasRenderingContext2D,
    hazards: StageHazard[],
    camX: number,
    camY: number,
    w: number,
    h: number,
    time: number,
  ): void {
    if (hazards.length === 0) return;
    const padX = w * 0.65 + 180;
    const padY = h * 0.65 + 180;

    for (let i = 0; i < hazards.length; i++) {
      const hz = hazards[i];
      if (Math.abs(hz.x - camX) > padX || Math.abs(hz.y - camY) > padY) continue;

      const r = hz.radius;

      if (hz.type === 'lava_fissure' && (hz.isActive || hz.isTelegraphing)) {
        const pulse = 0.5 + 0.5 * Math.sin(time * (hz.isActive ? 11 : 18));
        ctx.save();
        ctx.translate(hz.x, hz.y);

        // Dark contrast ring + pulsing orange/red danger perimeter
        ctx.strokeStyle = 'rgba(5, 8, 17, 0.86)';
        ctx.lineWidth = hz.isActive ? 5.2 : 4.2;
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = hz.isActive
          ? pulse > 0.5
            ? '#ffea00'
            : '#ff3d00'
          : pulse > 0.5
            ? '#ffab00'
            : '#ff6d00';
        ctx.lineWidth = hz.isActive ? 2.6 : 2.2;
        if (hz.isTelegraphing) ctx.setLineDash([12, 7]);
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);

        // 4 crisp warning chevrons pointing inward around perimeter
        const chevDist = r + 5 - pulse * 3;
        ctx.strokeStyle = '#ffea00';
        ctx.lineWidth = 2.2;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        for (let k = 0; k < 4; k++) {
          ctx.save();
          ctx.rotate((k * Math.PI) / 2 + Math.PI / 4);
          ctx.beginPath();
          ctx.moveTo(chevDist + 6, -5);
          ctx.lineTo(chevDist, 0);
          ctx.lineTo(chevDist + 6, 5);
          ctx.stroke();
          ctx.restore();
        }
        ctx.restore();
      } else if (hz.type === 'plasma_mine') {
        const isCooling = !hz.isActive && !hz.isTelegraphing && (hz.cooldownTimer ?? 0) > 0;
        if (isCooling) continue;

        ctx.save();
        ctx.translate(hz.x, hz.y);

        if (hz.isActive) {
          // Detonating blast perimeter ring
          ctx.strokeStyle = '#050811';
          ctx.lineWidth = 5.4;
          ctx.beginPath();
          ctx.arc(0, 0, r, 0, Math.PI * 2);
          ctx.stroke();

          ctx.strokeStyle = '#ffea00';
          ctx.lineWidth = 3.0;
          ctx.beginPath();
          ctx.arc(0, 0, r, 0, Math.PI * 2);
          ctx.stroke();
        } else {
          const armed = hz.isTelegraphing;
          const pulse = 0.5 + 0.5 * Math.sin(time * (armed ? 24 : 6) + hz.x * 0.05);

          // Crisp armed trigger ring above friendly VFX
          ctx.strokeStyle = 'rgba(5, 8, 17, 0.78)';
          ctx.lineWidth = armed ? 4.4 : 3.2;
          ctx.setLineDash(armed ? [10, 6] : [8, 8]);
          ctx.beginPath();
          ctx.arc(0, 0, r, 0, Math.PI * 2);
          ctx.stroke();

          ctx.strokeStyle = armed
            ? pulse > 0.5
              ? '#ffea00'
              : '#ff3d00'
            : `rgba(255, 56, 92, ${0.62 + pulse * 0.28})`;
          ctx.lineWidth = armed ? 2.4 : 1.7;
          ctx.stroke();
          ctx.setLineDash([]);

          // Bold countdown progress arc when armed
          if (armed) {
            const armedDuration = Math.max(0.15, hz.telegraphDuration || 0.85);
            const rem = hz.armedTimer !== undefined ? Math.max(0, hz.armedTimer) : armedDuration * 0.5;
            const fillFrac = Math.max(0, Math.min(1, 1 - rem / armedDuration));
            ctx.strokeStyle = '#ff1744';
            ctx.lineWidth = 3.8;
            ctx.beginPath();
            ctx.arc(0, 0, r + 3, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * fillFrac);
            ctx.stroke();
          }

          // Unmistakable dark-rimmed crimson/alert mine core beacon
          ctx.fillStyle = '#050811';
          ctx.beginPath();
          ctx.arc(0, 0, armed ? 7.8 : 6.4, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = armed ? (pulse > 0.5 ? '#ffffff' : '#ffea00') : '#ff1744';
          ctx.beginPath();
          ctx.arc(0, 0, armed ? 5.2 : 4.2, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      } else if (hz.type === 'laser_gate' && (hz.isActive || hz.isTelegraphing)) {
        const active = hz.isActive;
        const pulse = 0.5 + 0.5 * Math.sin(time * (active ? 30 : 22));
        const beamSpan = Math.max(10, r - 14);

        ctx.save();
        ctx.translate(hz.x, hz.y);
        ctx.rotate(hz.angle);

        if (active) {
          // Crisp dark-edged crimson laser beam + white-hot core
          ctx.lineCap = 'round';
          ctx.strokeStyle = '#050811';
          ctx.lineWidth = 11.5;
          ctx.beginPath();
          ctx.moveTo(-beamSpan, 0);
          ctx.lineTo(beamSpan, 0);
          ctx.stroke();

          ctx.strokeStyle = '#ff1744';
          ctx.lineWidth = 7.4 + pulse * 1.4;
          ctx.stroke();

          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 2.2;
          ctx.stroke();
        } else {
          // Crisp telegraph dashed sightline
          ctx.strokeStyle = 'rgba(5, 8, 17, 0.85)';
          ctx.lineWidth = 5.0;
          ctx.setLineDash([12, 8]);
          ctx.lineDashOffset = -time * 75;
          ctx.beginPath();
          ctx.moveTo(-beamSpan, 0);
          ctx.lineTo(beamSpan, 0);
          ctx.stroke();

          ctx.strokeStyle = pulse > 0.5 ? '#ffea00' : '#ff3d00';
          ctx.lineWidth = 2.6;
          ctx.stroke();
          ctx.setLineDash([]);
        }

        // High-contrast pylon emitter beacons at (-r, 0) and (+r, 0)
        for (const side of [-1, 1]) {
          const px = side * r;
          ctx.fillStyle = '#050811';
          ctx.beginPath();
          ctx.arc(px, 0, 7.5, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = active ? '#ff1744' : pulse > 0.5 ? '#ffea00' : '#ff6d00';
          ctx.beginPath();
          ctx.arc(px, 0, 4.8, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.arc(px, 0, 2.0, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      } else if (hz.type === 'cryo_slow') {
        ctx.save();
        ctx.translate(hz.x, hz.y);
        this.tracePolygon(ctx, 6, r, time * 0.08);
        ctx.strokeStyle = 'rgba(5, 8, 17, 0.65)';
        ctx.lineWidth = 3.6;
        ctx.stroke();
        ctx.strokeStyle = 'rgba(125, 232, 255, 0.78)';
        ctx.lineWidth = 1.8;
        ctx.stroke();
        ctx.restore();
      } else if (hz.type === 'void_vortex' && (hz.isActive || hz.isTelegraphing)) {
        const pulse = 0.5 + 0.5 * Math.sin(time * 14);
        ctx.save();
        ctx.translate(hz.x, hz.y);

        if (hz.isActive) {
          // Crisp outer pull boundary + unmistakable event horizon rim
          ctx.strokeStyle = 'rgba(5, 8, 17, 0.72)';
          ctx.lineWidth = 3.8;
          ctx.beginPath();
          ctx.arc(0, 0, r, 0, Math.PI * 2);
          ctx.stroke();

          ctx.strokeStyle = 'rgba(217, 70, 239, 0.8)';
          ctx.lineWidth = 1.9;
          ctx.stroke();

          const coreR = Math.max(12, r * 0.22);
          ctx.fillStyle = '#020107';
          ctx.beginPath();
          ctx.arc(0, 0, coreR, 0, Math.PI * 2);
          ctx.fill();

          ctx.strokeStyle = '#f0abfc';
          ctx.lineWidth = 2.4;
          ctx.beginPath();
          ctx.arc(0, 0, coreR + 1.5, 0, Math.PI * 2);
          ctx.stroke();
        } else {
          ctx.strokeStyle = 'rgba(5, 8, 17, 0.75)';
          ctx.lineWidth = 4.0;
          ctx.setLineDash([10, 8]);
          ctx.beginPath();
          ctx.arc(0, 0, r * (1.0 - pulse * 0.06), 0, Math.PI * 2);
          ctx.stroke();

          ctx.strokeStyle = '#d946ef';
          ctx.lineWidth = 2.2;
          ctx.stroke();
          ctx.setLineDash([]);
        }
        ctx.restore();
      }
    }
  }

  /**
   * 1. ENERGY PILLAR: 2.5D extruded cyber monolith with ground drop shadow,
   * vertical side wall with glowing vents, beveled top cap, corner bolts & reactor core.
   */
  private drawEnergyPillarHazard(
    ctx: CanvasRenderingContext2D,
    hz: StageHazard,
    time: number,
  ): void {
    const r = hz.radius;
    const extrudeH = Math.max(12, Math.min(20, r * 0.42));
    const pulse = 0.5 + 0.5 * Math.sin(time * 4.2 + hz.x * 0.03);

    // Subtle floor aura
    this.glows.draw(ctx, 'cyan', 0, 2, r * 1.65, 0.22 + pulse * 0.06, true);

    // 1. Ground drop shadow offset down-right
    ctx.fillStyle = 'rgba(2, 5, 14, 0.68)';
    ctx.beginPath();
    ctx.ellipse(6, 7, r * 1.08, r * 0.86, 0, 0, Math.PI * 2);
    ctx.fill();

    // 2. Base mounting plinth resting on floor
    this.tracePolygon(ctx, 8, r * 1.04, Math.PI / 8);
    ctx.fillStyle = '#091122';
    ctx.fill();
    ctx.strokeStyle = '#040710';
    ctx.lineWidth = 2.2;
    ctx.stroke();

    // 3. Extruded 2.5D vertical side walls (connecting lower front faces to raised top cap)
    const basePts: Array<[number, number]> = [];
    const topPts: Array<[number, number]> = [];
    for (let k = 0; k < 8; k++) {
      const ang = Math.PI / 8 + (k / 8) * Math.PI * 2;
      basePts.push([Math.cos(ang) * r, Math.sin(ang) * r]);
      topPts.push([Math.cos(ang) * r * 0.94, Math.sin(ang) * r * 0.94 - extrudeH]);
    }

    // Front-facing side facets (k = 0..3 are bottom/front in screen space)
    for (let k = 0; k < 4; k++) {
      const next = (k + 1) % 8;
      const faceShade = k === 1 || k === 2 ? '#162747' : '#0f1c36';
      ctx.beginPath();
      ctx.moveTo(basePts[k][0], basePts[k][1]);
      ctx.lineTo(basePts[next][0], basePts[next][1]);
      ctx.lineTo(topPts[next][0], topPts[next][1]);
      ctx.lineTo(topPts[k][0], topPts[k][1]);
      ctx.closePath();
      ctx.fillStyle = faceShade;
      ctx.fill();
      ctx.strokeStyle = '#050811';
      ctx.lineWidth = 1.6;
      ctx.stroke();

      // Glowing vertical cyan cooling vent slit on each visible side wall
      const mx = (basePts[k][0] + basePts[next][0]) * 0.5;
      const myBot = (basePts[k][1] + basePts[next][1]) * 0.5;
      const myTop = (topPts[k][1] + topPts[next][1]) * 0.5;
      ctx.strokeStyle = `rgba(0, 240, 255, ${0.42 + pulse * 0.35})`;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(mx, myTop + 3);
      ctx.lineTo(mx, myBot - 3);
      ctx.stroke();
    }

    // 4. Raised beveled octagonal top cap
    ctx.save();
    ctx.translate(0, -extrudeH);
    const capGrad = ctx.createLinearGradient(-r, -r, r, r);
    capGrad.addColorStop(0, '#334e7a');
    capGrad.addColorStop(0.5, '#192a4d');
    capGrad.addColorStop(1, '#0b1428');
    this.tracePolygon(ctx, 8, r * 0.94, Math.PI / 8);
    ctx.fillStyle = capGrad;
    ctx.fill();
    ctx.strokeStyle = '#050811';
    ctx.lineWidth = 2.0;
    ctx.stroke();

    // Inner beveled rim highlight
    this.tracePolygon(ctx, 8, r * 0.82, Math.PI / 8);
    ctx.strokeStyle = 'rgba(125, 211, 252, 0.42)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // 4 Metallic corner bolts on top cap
    for (let k = 0; k < 4; k++) {
      const ang = (k * Math.PI) / 2 + Math.PI / 4;
      const bx = Math.cos(ang) * r * 0.68;
      const by = Math.sin(ang) * r * 0.68;
      ctx.fillStyle = '#050811';
      ctx.beginPath();
      ctx.arc(bx, by, 2.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#94a3b8';
      ctx.beginPath();
      ctx.arc(bx - 0.5, by - 0.5, 1.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Recessed energy reactor housing & rotating glowing crystal core
    this.tracePolygon(ctx, 8, r * 0.5, Math.PI / 8);
    ctx.fillStyle = '#060c1a';
    ctx.fill();
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.4;
    ctx.stroke();

    ctx.fillStyle = '#00f0ff';
    ctx.globalAlpha = 0.72 + pulse * 0.25;
    this.tracePolygon(ctx, 4, r * 0.36, time * 0.8);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.14, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  /**
   * 2. LAVA FISSURE: Jagged fractured volcanic crust cracks; glowing telegraph
   * with caution corner brackets & rising smoke/embers; active churning magma core!
   */
  private drawLavaFissureHazard(
    ctx: CanvasRenderingContext2D,
    hz: StageHazard,
    time: number,
  ): void {
    const r = hz.radius;
    const seed = Math.abs(Math.sin(hz.x * 0.13 + hz.y * 0.29)) * 100;

    // Helper: trace jagged fractured volcanic crater polygon
    const traceCrater = (radScale: number) => {
      const pts = 12;
      ctx.beginPath();
      for (let k = 0; k < pts; k++) {
        const ang = (k / pts) * Math.PI * 2;
        const jag = 0.86 + 0.22 * Math.sin(k * 3.7 + seed);
        const px = Math.cos(ang) * r * radScale * jag;
        const py = Math.sin(ang) * r * radScale * jag;
        if (k === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
    };

    // Helper: draw 6 branching fractured volcanic floor cracks
    const drawCracks = (color: string, lw: number) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = lw;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (let c = 0; c < 6; c++) {
        const baseA = (c / 6) * Math.PI * 2 + (seed % 1);
        const r1 = r * 0.34;
        const r2 = r * 0.68;
        const r3 = r * 0.96;
        const j1 = Math.sin(c * 2.1 + seed) * 0.24;
        const j2 = Math.cos(c * 1.7 + seed) * 0.22;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(Math.cos(baseA + j1) * r1, Math.sin(baseA + j1) * r1);
        ctx.lineTo(Math.cos(baseA - j2) * r2, Math.sin(baseA - j2) * r2);
        ctx.lineTo(Math.cos(baseA + j1 * 0.5) * r3, Math.sin(baseA + j1 * 0.5) * r3);
        ctx.stroke();
      }
    };

    if (hz.isActive) {
      // ACTIVE: Layered churning molten magma core + bright lava veins + erupting flame sparks!
      const boil = Math.sin(time * 9 + seed) * 0.05;
      this.glows.draw(ctx, 'orange', 0, 0, r * 1.28, 0.42, true);

      // Scorched volcanic crust rim
      traceCrater(1.04);
      ctx.fillStyle = '#1b080a';
      ctx.fill();
      ctx.strokeStyle = '#ff6d00';
      ctx.lineWidth = 2.4;
      ctx.stroke();

      // Churning layered molten magma interior
      traceCrater(0.92 + boil);
      const magmaGrad = ctx.createRadialGradient(
        Math.cos(time * 3) * r * 0.12,
        Math.sin(time * 2.5) * r * 0.12,
        r * 0.08,
        0,
        0,
        r * 0.95,
      );
      magmaGrad.addColorStop(0, '#fff7cc');
      magmaGrad.addColorStop(0.28, '#ffab00');
      magmaGrad.addColorStop(0.65, '#ff3d00');
      magmaGrad.addColorStop(1, '#7f1d1d');
      ctx.fillStyle = magmaGrad;
      ctx.fill();

      // Floating dark charred crust islands churning over the magma
      ctx.fillStyle = 'rgba(28, 8, 10, 0.72)';
      for (let k = 0; k < 4; k++) {
        const a = time * 0.45 + k * 1.57 + seed;
        const dist = r * (0.42 + (k % 2) * 0.16);
        ctx.beginPath();
        ctx.ellipse(
          Math.cos(a) * dist,
          Math.sin(a) * dist,
          r * 0.16,
          r * 0.1,
          a,
          0,
          Math.PI * 2,
        );
        ctx.fill();
      }

      // Bright incandescent lava veins
      drawCracks('#fff3b0', 2.4);

      // Erupting flame sparks rising upward
      for (let s = 0; s < 7; s++) {
        const t = (time * 1.7 + s * 0.19 + seed * 0.1) % 1;
        const sx = Math.cos(s * 2.3 + seed) * r * 0.65;
        const sy = Math.sin(s * 2.3 + seed) * r * 0.45 - t * 34;
        ctx.globalAlpha = (1 - t) * 0.9;
        ctx.fillStyle = t < 0.4 ? '#fffbeb' : '#ff8a1e';
        ctx.beginPath();
        ctx.arc(sx, sy, (1 - t) * 3.4 + 1, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    } else if (hz.isTelegraphing) {
      // TELEGRAPH: Bright pulsing orange cracks + caution corner brackets + rising smoke/embers
      const pulse = 0.5 + 0.5 * Math.sin(time * 18);

      traceCrater(1.0);
      ctx.fillStyle = `rgba(38, 10, 8, ${0.55 + pulse * 0.2})`;
      ctx.fill();
      ctx.strokeStyle = `rgba(255, 109, 0, ${0.55 + pulse * 0.4})`;
      ctx.lineWidth = 2.2;
      ctx.stroke();

      // Bright glowing fractured cracks pulsing with magma pressure
      drawCracks(`rgba(255, 138, 30, ${0.55 + pulse * 0.45})`, 3.6);
      drawCracks(`rgba(255, 240, 160, ${0.4 + pulse * 0.55})`, 1.4);

      // 4 crisp industrial caution corner brackets ([  ]) pulsing inward
      const bDist = r * (1.06 - pulse * 0.08);
      const bLen = Math.max(12, r * 0.28);
      ctx.strokeStyle = pulse > 0.5 ? '#ffea00' : '#ff6d00';
      ctx.lineWidth = 2.8;
      for (const sx of [-1, 1]) {
        for (const sy of [-1, 1]) {
          ctx.beginPath();
          ctx.moveTo(sx * bDist, sy * (bDist - bLen));
          ctx.lineTo(sx * bDist, sy * bDist);
          ctx.lineTo(sx * (bDist - bLen), sy * bDist);
          ctx.stroke();
        }
      }

      // Rising warning smoke wisps & orange ember sparks
      for (let e = 0; e < 5; e++) {
        const t = (time * 1.2 + e * 0.23) % 1;
        const ex = Math.cos(e * 1.9 + seed) * r * 0.5;
        const ey = Math.sin(e * 1.9 + seed) * r * 0.35 - t * 26;
        ctx.globalAlpha = (1 - t) * 0.35;
        ctx.fillStyle = '#78350f';
        ctx.beginPath();
        ctx.arc(ex, ey, 4 + t * 5, 0, Math.PI * 2);
        ctx.fill();

        ctx.globalAlpha = (1 - t) * 0.85;
        ctx.fillStyle = '#ffab00';
        ctx.beginPath();
        ctx.arc(ex + 3, ey - 2, 1.8, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    } else {
      // DORMANT: Charred dark volcanic crust with faint smoldering cracks
      traceCrater(1.0);
      ctx.fillStyle = 'rgba(20, 7, 10, 0.45)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(180, 65, 25, 0.25)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      drawCracks('rgba(255, 90, 20, 0.22)', 1.8);
    }
  }

  /**
   * 3. CRYO BOOST: Metallic industrial speed-pad deck with glowing rim rails,
   * animated scrolling bright cyan chevrons (>>>) & frosty slipstream streaks.
   */
  private drawCryoBoostHazard(
    ctx: CanvasRenderingContext2D,
    hz: StageHazard,
    time: number,
  ): void {
    const r = hz.radius;
    ctx.rotate(hz.angle);

    const padW = r * 1.86;
    const padH = r * 1.32;
    const halfW = padW * 0.5;
    const halfH = padH * 0.5;
    const cut = 14;

    // Chamfered industrial speed-pad metallic deck path
    const traceDeck = (inset: number) => {
      const hw = halfW - inset;
      const hh = halfH - inset;
      const c = Math.max(4, cut - inset * 0.5);
      ctx.beginPath();
      ctx.moveTo(-hw + c, -hh);
      ctx.lineTo(hw - c, -hh);
      ctx.lineTo(hw, -hh + c);
      ctx.lineTo(hw, hh - c);
      ctx.lineTo(hw - c, hh);
      ctx.lineTo(-hw + c, hh);
      ctx.lineTo(-hw, hh - c);
      ctx.lineTo(-hw, -hh + c);
      ctx.closePath();
    };

    // Dark recessed steel deck frame
    traceDeck(0);
    const deckGrad = ctx.createLinearGradient(0, -halfH, 0, halfH);
    deckGrad.addColorStop(0, '#102940');
    deckGrad.addColorStop(0.5, '#071728');
    deckGrad.addColorStop(1, '#102940');
    ctx.fillStyle = deckGrad;
    ctx.fill();
    ctx.strokeStyle = '#050811';
    ctx.lineWidth = 2.4;
    ctx.stroke();

    // Inner translucent icy track
    traceDeck(5);
    ctx.fillStyle = 'rgba(56, 249, 215, 0.08)';
    ctx.fill();

    // Twin glowing cyan/teal rim guide rails along top & bottom edges
    for (const side of [-1, 1]) {
      const ry = side * (halfH - 3.5);
      ctx.strokeStyle = '#38f9d7';
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(-halfW + cut, ry);
      ctx.lineTo(halfW - cut, ry);
      ctx.stroke();

      ctx.strokeStyle = '#e0fffa';
      ctx.lineWidth = 1.1;
      ctx.stroke();
    }

    // Clip scrolling chevrons & frosty slipstream streaks inside the pad
    ctx.save();
    traceDeck(6);
    ctx.clip();

    // Frosty translucent slipstream speed streaks
    ctx.strokeStyle = 'rgba(165, 243, 252, 0.28)';
    ctx.lineWidth = 1.4;
    for (let s = 0; s < 5; s++) {
      const sy = -halfH + 12 + (s / 4) * (padH - 24);
      const sx = ((time * 130 + s * 41) % (padW + 40)) - halfW - 20;
      ctx.beginPath();
      ctx.moveTo(sx - 18, sy);
      ctx.lineTo(sx + 10, sy);
      ctx.stroke();
    }

    // Animated scrolling bright cyan chevrons (>>>)
    const spacing = 26;
    const shift = (time * 68) % spacing;
    const chevH = Math.min(22, halfH * 0.56);
    for (let ox = -halfW - spacing + shift; ox <= halfW + spacing; ox += spacing) {
      const distNorm = Math.max(0, 1 - Math.abs(ox) / (halfW + 10));
      ctx.globalAlpha = 0.25 + distNorm * 0.7;

      // Outer glow stroke
      ctx.strokeStyle = '#00f0ff';
      ctx.lineWidth = 5.2;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(ox - 10, -chevH);
      ctx.lineTo(ox + 7, 0);
      ctx.lineTo(ox - 10, chevH);
      ctx.stroke();

      // Crisp bright core chevron
      ctx.strokeStyle = '#e6fbff';
      ctx.lineWidth = 2.0;
      ctx.stroke();
    }
    ctx.restore();
  }

  /**
   * 4. CRYO SLOW: Detailed crystalline ice-ring trap with jagged translucent
   * ice shards around perimeter, geometric frost-star lattice & drifting cold mist.
   */
  private drawCryoSlowHazard(
    ctx: CanvasRenderingContext2D,
    hz: StageHazard,
    time: number,
  ): void {
    const r = hz.radius;

    // Frosted translucent hexagonal ice field base
    const iceGrad = ctx.createRadialGradient(0, 0, r * 0.1, 0, 0, r);
    iceGrad.addColorStop(0, 'rgba(186, 230, 253, 0.22)');
    iceGrad.addColorStop(0.65, 'rgba(56, 189, 248, 0.12)');
    iceGrad.addColorStop(1, 'rgba(14, 116, 144, 0.04)');
    this.tracePolygon(ctx, 6, r, time * 0.08);
    ctx.fillStyle = iceGrad;
    ctx.fill();
    ctx.strokeStyle = 'rgba(165, 243, 252, 0.5)';
    ctx.lineWidth = 2.0;
    ctx.stroke();

    // Inner geometric frost-star / snowflake crystal lattice
    ctx.save();
    ctx.rotate(-time * 0.14);
    ctx.strokeStyle = 'rgba(186, 230, 253, 0.42)';
    ctx.lineWidth = 1.6;
    for (let k = 0; k < 6; k++) {
      const ang = (k / 6) * Math.PI * 2;
      const cos = Math.cos(ang);
      const sin = Math.sin(ang);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(cos * r * 0.84, sin * r * 0.84);
      // Snowflake branch barbs
      const bx = cos * r * 0.54;
      const by = sin * r * 0.54;
      const b1 = ang + 0.65;
      const b2 = ang - 0.65;
      ctx.moveTo(bx, by);
      ctx.lineTo(bx + Math.cos(b1) * r * 0.2, by + Math.sin(b1) * r * 0.2);
      ctx.moveTo(bx, by);
      ctx.lineTo(bx + Math.cos(b2) * r * 0.2, by + Math.sin(b2) * r * 0.2);
      ctx.stroke();
    }
    this.tracePolygon(ctx, 6, r * 0.46, Math.PI / 6);
    ctx.stroke();
    ctx.restore();

    // Ring of jagged translucent 2.5D perimeter ice crystal shards!
    const shardCount = 8;
    for (let k = 0; k < shardCount; k++) {
      const ang = (k / shardCount) * Math.PI * 2 + 0.2;
      const sx = Math.cos(ang) * r * 0.9;
      const sy = Math.sin(ang) * r * 0.9;
      const shardH = 11 + (k % 3) * 4;

      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate(ang + Math.PI * 0.5);

      const sg = ctx.createLinearGradient(0, -shardH, 0, 4);
      sg.addColorStop(0, 'rgba(224, 248, 255, 0.85)');
      sg.addColorStop(0.5, 'rgba(118, 228, 255, 0.55)');
      sg.addColorStop(1, 'rgba(14, 116, 144, 0.72)');
      ctx.beginPath();
      ctx.moveTo(-5.5, 3);
      ctx.lineTo(0, -shardH);
      ctx.lineTo(5.5, 3);
      ctx.lineTo(0, 6);
      ctx.closePath();
      ctx.fillStyle = sg;
      ctx.fill();
      ctx.strokeStyle = '#050811';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      // Bright ice crystal ridge highlight
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.78)';
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.moveTo(0, -shardH + 1);
      ctx.lineTo(0, 4);
      ctx.stroke();
      ctx.restore();
    }

    // Gently drifting cold mist puffs inside ring
    for (let m = 0; m < 4; m++) {
      const a = time * 0.55 + m * 1.57;
      const mx = Math.cos(a) * r * 0.42;
      const my = Math.sin(a) * r * 0.36;
      ctx.fillStyle = 'rgba(205, 248, 255, 0.1)';
      ctx.beginPath();
      ctx.arc(mx, my, r * 0.26, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  /**
   * 5. VOID VORTEX: Dramatic rotating black-hole accretion disk with pitch-black
   * event horizon center, glowing violet-magenta spiral arms, warped lensing ring
   * and inward-pulled light specks!
   */
  private drawVoidVortexHazard(
    ctx: CanvasRenderingContext2D,
    hz: StageHazard,
    time: number,
  ): void {
    const r = hz.radius;

    if (hz.isActive) {
      this.glows.draw(ctx, 'purple', 0, 0, r * 1.22, 0.38, true);

      // Warped outer accretion disk halo
      const diskGrad = ctx.createRadialGradient(0, 0, r * 0.18, 0, 0, r);
      diskGrad.addColorStop(0, 'rgba(2, 1, 8, 0.96)');
      diskGrad.addColorStop(0.28, 'rgba(88, 28, 135, 0.46)');
      diskGrad.addColorStop(0.65, 'rgba(180, 76, 255, 0.18)');
      diskGrad.addColorStop(1, 'rgba(180, 76, 255, 0)');
      ctx.fillStyle = diskGrad;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();

      // Warped elliptical gravitational lensing ring
      ctx.save();
      ctx.rotate(time * 0.9);
      ctx.strokeStyle = 'rgba(232, 121, 249, 0.52)';
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      ctx.ellipse(0, 0, r * 0.95, r * 0.78, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      // 4 glowing violet-magenta logarithmic spiral arms swirling inward
      ctx.save();
      ctx.rotate(hz.angle + time * 2.2);
      for (let arm = 0; arm < 4; arm++) {
        const baseA = (arm * Math.PI * 2) / 4;
        ctx.strokeStyle = arm % 2 === 0 ? '#d946ef' : '#a855f7';
        ctx.lineWidth = arm % 2 === 0 ? 2.8 : 2.0;
        ctx.globalAlpha = 0.78;
        ctx.beginPath();
        for (let s = 0; s <= 14; s++) {
          const t = s / 14;
          const ang = baseA + t * 2.6;
          const rad = r * (0.94 - t * 0.76);
          const px = Math.cos(ang) * rad;
          const py = Math.sin(ang) * rad;
          if (s === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();
      }
      ctx.restore();

      // Inward-pulled light specks streaming into the singularity
      for (let p = 0; p < 10; p++) {
        const t = (time * 1.15 + p * 0.13) % 1;
        const dist = r * (1 - t * 0.82);
        const ang = p * 1.7 + t * 3.1;
        const px = Math.cos(ang) * dist;
        const py = Math.sin(ang) * dist;
        ctx.globalAlpha = Math.sin(t * Math.PI) * 0.9;
        ctx.fillStyle = p % 3 === 0 ? '#ffd54f' : '#f5d0fe';
        ctx.beginPath();
        ctx.arc(px, py, 1.5 + (1 - t) * 1.4, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      // Bright photon-ring rim around pitch-black event horizon
      const coreR = Math.max(12, r * 0.22);
      ctx.strokeStyle = '#f0abfc';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.arc(0, 0, coreR + 2, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = '#020107';
      ctx.beginPath();
      ctx.arc(0, 0, coreR, 0, Math.PI * 2);
      ctx.fill();
    } else if (hz.isTelegraphing) {
      const pulse = 0.5 + 0.5 * Math.sin(time * 16);
      ctx.strokeStyle = '#c084fc';
      ctx.setLineDash([10, 8]);
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(0, 0, r * (1.0 - pulse * 0.08), 0, Math.PI * 2);
      ctx.stroke();

      ctx.setLineDash([]);
      ctx.strokeStyle = `rgba(217, 70, 239, ${0.4 + pulse * 0.4})`;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(0, 0, r * (0.45 + (1 - pulse) * 0.35), 0, Math.PI * 2);
      ctx.stroke();
    } else {
      ctx.strokeStyle = 'rgba(180, 76, 255, 0.2)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = 'rgba(20, 6, 36, 0.55)';
      ctx.beginPath();
      ctx.arc(0, 0, Math.max(8, r * 0.16), 0, Math.PI * 2);
      ctx.fill();
    }
  }

  /**
   * 6. OVERCLOCK ALTAR (overclock_ring): High-tech circular pedestal with 4 glowing
   * perimeter pylons, counter-rotating geometric rune rings & rising golden energy column.
   */
  private drawOverclockAltarHazard(
    ctx: CanvasRenderingContext2D,
    hz: StageHazard,
    time: number,
  ): void {
    const r = hz.radius;
    const pulse = 0.5 + 0.5 * Math.sin(time * 5.2 + hz.x * 0.02);
    const energized = hz.isActive;

    this.glows.draw(ctx, 'gold', 0, 0, r * 1.18, 0.22 + pulse * 0.08, true);

    // 1. High-tech dark metallic circular pedestal base with golden trim
    ctx.fillStyle = 'rgba(18, 12, 28, 0.62)';
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = '#050811';
    ctx.lineWidth = 4.5;
    ctx.stroke();
    ctx.strokeStyle = '#ffd54f';
    ctx.lineWidth = 2.2;
    ctx.stroke();

    // Inner bevel track
    ctx.strokeStyle = 'rgba(255, 213, 79, 0.32)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.86, 0, Math.PI * 2);
    ctx.stroke();

    // 2. Counter-rotating geometric rune rings inside altar
    ctx.save();
    ctx.rotate(-time * 0.85);
    ctx.strokeStyle = 'rgba(255, 46, 122, 0.68)';
    ctx.lineWidth = 1.8;
    this.tracePolygon(ctx, 6, r * 0.72, 0);
    ctx.stroke();
    ctx.restore();

    ctx.save();
    ctx.rotate(time * 1.1);
    ctx.strokeStyle = 'rgba(255, 213, 79, 0.65)';
    ctx.lineWidth = 1.6;
    this.tracePolygon(ctx, 3, r * 0.56, 0);
    ctx.stroke();
    this.tracePolygon(ctx, 3, r * 0.56, Math.PI);
    ctx.stroke();
    ctx.restore();

    // 3. Rising golden energy column shimmer in center when active
    if (energized) {
      const colH = Math.min(72, r * 0.95);
      const colW = r * 0.38;
      const colGrad = ctx.createLinearGradient(0, 4, 0, -colH);
      colGrad.addColorStop(0, `rgba(255, 213, 79, ${0.26 + pulse * 0.14})`);
      colGrad.addColorStop(0.55, `rgba(255, 171, 0, ${0.12 + pulse * 0.06})`);
      colGrad.addColorStop(1, 'rgba(255, 213, 79, 0)');
      ctx.fillStyle = colGrad;
      ctx.fillRect(-colW * 0.5, -colH, colW, colH + 4);

      // Rising horizontal energy rings inside column
      for (let k = 0; k < 3; k++) {
        const t = (time * 0.85 + k * 0.33) % 1;
        const ry = -t * colH;
        ctx.strokeStyle = `rgba(255, 245, 190, ${(1 - t) * 0.55})`;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.ellipse(0, ry, colW * 0.5, colW * 0.18, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    // 4. Four glowing armored perimeter pylons at diagonal corners
    for (let k = 0; k < 4; k++) {
      const ang = (k * Math.PI) / 2 + Math.PI / 4;
      const px = Math.cos(ang) * r * 0.96;
      const py = Math.sin(ang) * r * 0.96;

      // Energy tether from pylon to altar center
      ctx.strokeStyle = `rgba(255, 213, 79, ${0.22 + pulse * 0.18})`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(px, py - 8);
      ctx.lineTo(0, -10);
      ctx.stroke();

      // Pylon shadow & 2.5D body
      ctx.fillStyle = 'rgba(2, 4, 12, 0.65)';
      ctx.beginPath();
      ctx.ellipse(px + 2, py + 3, 7, 4.5, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#1e293b';
      ctx.strokeStyle = '#050811';
      ctx.lineWidth = 1.6;
      ctx.fillRect(px - 4.5, py - 11, 9, 13);
      ctx.strokeRect(px - 4.5, py - 11, 9, 13);

      // Glowing golden crystal pylon tip
      ctx.fillStyle = '#ffd54f';
      ctx.beginPath();
      ctx.moveTo(px, py - 17);
      ctx.lineTo(px + 4, py - 10);
      ctx.lineTo(px, py - 7);
      ctx.lineTo(px - 4, py - 10);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(px, py - 12, 1.3, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  /**
   * 7. PLASMA MINE: Dark metallic armored spider-mine with 4 prongs, glowing crimson LED,
   * crisp dashed trigger radius ring; armed rapid-pulse countdown arc + fiery detonation flash!
   */
  private drawPlasmaMineHazard(
    ctx: CanvasRenderingContext2D,
    hz: StageHazard,
    time: number,
  ): void {
    const r = hz.radius;
    const isCooling = !hz.isActive && !hz.isTelegraphing && (hz.cooldownTimer ?? 0) > 0;

    if (hz.isActive) {
      // DETONATING: Crisp fiery plasma blast wave!
      const pulse = 0.5 + 0.5 * Math.sin(time * 40);
      this.glows.draw(ctx, 'orange', 0, 0, r * 1.4, 0.72, true);

      const blastGrad = ctx.createRadialGradient(0, 0, r * 0.08, 0, 0, r);
      blastGrad.addColorStop(0, 'rgba(255, 255, 235, 0.92)');
      blastGrad.addColorStop(0.32, 'rgba(255, 213, 79, 0.72)');
      blastGrad.addColorStop(0.68, 'rgba(255, 61, 0, 0.45)');
      blastGrad.addColorStop(1, 'rgba(255, 23, 68, 0.08)');
      ctx.fillStyle = blastGrad;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();

      // Crisp shockwave rim
      ctx.strokeStyle = '#ffea00';
      ctx.lineWidth = 4.0;
      ctx.beginPath();
      ctx.arc(0, 0, r * (0.94 + pulse * 0.06), 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = '#ff1744';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.64, 0, Math.PI * 2);
      ctx.stroke();
      return;
    }

    if (isCooling) {
      // Spent/recharging scorched husk on floor
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
      ctx.setLineDash([6, 8]);
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = '#0f172a';
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(0, 0, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      return;
    }

    const armed = hz.isTelegraphing;
    const pulse = 0.5 + 0.5 * Math.sin(time * (armed ? 24 : 5.5) + hz.x * 0.05);

    // 1. Trigger radius floor ring (dashed warning ring; rapid red-orange fill + countdown when armed)
    if (armed) {
      const armedDuration = Math.max(0.15, hz.telegraphDuration || 0.85);
      const rem = hz.armedTimer !== undefined ? Math.max(0, hz.armedTimer) : armedDuration * 0.5;
      const fillFrac = Math.max(0, Math.min(1, 1 - rem / armedDuration));

      // Expanding danger zone tint
      ctx.fillStyle = `rgba(255, 45, 32, ${0.14 + pulse * 0.16})`;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();

      // Shrinking lock-on detonation ring
      ctx.strokeStyle = `rgba(255, 234, 0, ${0.55 + pulse * 0.4})`;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(0, 0, Math.max(14, r * (1 - fillFrac * 0.85)), 0, Math.PI * 2);
      ctx.stroke();

      // Outer pulsing dashed red-orange border
      ctx.strokeStyle = pulse > 0.5 ? '#ffea00' : '#ff3d00';
      ctx.lineWidth = 2.8;
      ctx.setLineDash([10, 6]);
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      // Bold countdown progress arc around trigger perimeter
      ctx.strokeStyle = '#ff1744';
      ctx.lineWidth = 4.2;
      ctx.beginPath();
      ctx.arc(0, 0, r + 3, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * fillFrac);
      ctx.stroke();
    } else {
      // Idle armed-ready dashed trigger circle
      ctx.fillStyle = 'rgba(255, 23, 68, 0.045)';
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = `rgba(255, 72, 96, ${0.34 + pulse * 0.18})`;
      ctx.lineWidth = 1.8;
      ctx.setLineDash([8, 8]);
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      // 4 subtle perimeter sensor ticks
      ctx.strokeStyle = 'rgba(255, 138, 30, 0.55)';
      ctx.lineWidth = 2.0;
      for (let k = 0; k < 4; k++) {
        const a = (k * Math.PI) / 2;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * (r - 5), Math.sin(a) * (r - 5));
        ctx.lineTo(Math.cos(a) * (r + 3), Math.sin(a) * (r + 3));
        ctx.stroke();
      }
    }

    // 2. Armored 2.5D Spider-Mine Chassis at center
    this.glows.draw(ctx, armed ? 'orange' : 'red', 0, 0, armed ? 36 : 24, armed ? 0.55 : 0.3, true);

    // Contact shadow
    ctx.fillStyle = 'rgba(2, 4, 12, 0.72)';
    ctx.beginPath();
    ctx.ellipse(2, 5, 17, 11, 0, 0, Math.PI * 2);
    ctx.fill();

    // 4 Articulated metallic spider prongs radiating diagonally
    for (let k = 0; k < 4; k++) {
      const a = (k * Math.PI) / 2 + Math.PI / 4;
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      const px = -sin;
      const py = cos;

      ctx.beginPath();
      ctx.moveTo(cos * 8 + px * 3.2, sin * 8 + py * 3.2);
      ctx.lineTo(cos * 19 + px * 1.4, sin * 19 + py * 1.4);
      ctx.lineTo(cos * 21, sin * 21);
      ctx.lineTo(cos * 19 - px * 1.4, sin * 19 - py * 1.4);
      ctx.lineTo(cos * 8 - px * 3.2, sin * 8 - py * 3.2);
      ctx.closePath();
      ctx.fillStyle = '#334155';
      ctx.fill();
      ctx.strokeStyle = '#050811';
      ctx.lineWidth = 1.6;
      ctx.stroke();

      // Hazard claw tip LED
      ctx.fillStyle = armed ? '#ffea00' : '#ff6d00';
      ctx.beginPath();
      ctx.arc(cos * 19.2, sin * 19.2, 2.0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Octagonal dark gunmetal mine shell
    const shellGrad = ctx.createRadialGradient(-3, -4, 1.5, 0, 0, 14);
    shellGrad.addColorStop(0, '#475569');
    shellGrad.addColorStop(0.55, '#1e293b');
    shellGrad.addColorStop(1, '#090e1c');
    this.tracePolygon(ctx, 8, 13.5, Math.PI / 8);
    ctx.fillStyle = shellGrad;
    ctx.fill();
    ctx.strokeStyle = '#050811';
    ctx.lineWidth = 2.2;
    ctx.stroke();

    // Inner beveled caution collar
    ctx.strokeStyle = armed ? '#ffea00' : '#ff5252';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(0, 0, 8.6, 0, Math.PI * 2);
    ctx.stroke();

    // Central dark lens bezel + glowing crimson/alert blinking LED core
    ctx.fillStyle = '#050811';
    ctx.beginPath();
    ctx.arc(0, 0, 6.2, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = armed
      ? pulse > 0.5
        ? '#ffffff'
        : '#ffea00'
      : pulse > 0.4
        ? '#ff1744'
        : '#991b1b';
    ctx.beginPath();
    ctx.arc(0, 0, armed ? 4.8 + pulse * 1.1 : 4.2, 0, Math.PI * 2);
    ctx.fill();

    // Specular glint on dome
    ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.beginPath();
    ctx.arc(-1.4, -1.4, 1.4, 0, Math.PI * 2);
    ctx.fill();
  }

  /**
   * 8. LASER GATE: Two detailed 2.5D emitter pylons at opposite ends of `radius` along `angle`;
   * pulsing dashed warning laser line + charging cores during telegraph; high-energy crimson-white
   * barrier beam + muzzle sparks during active!
   */
  private drawLaserGateHazard(
    ctx: CanvasRenderingContext2D,
    hz: StageHazard,
    time: number,
  ): void {
    const r = hz.radius;
    const active = hz.isActive;
    const telegraph = hz.isTelegraphing;
    const pulse = 0.5 + 0.5 * Math.sin(time * (telegraph ? 22 : active ? 30 : 4));

    ctx.save();
    ctx.rotate(hz.angle);

    const beamSpan = Math.max(10, r - 14);

    // 1. Beam layer between the two emitter pylons
    if (active) {
      // High-energy crimson-white lethal laser barrier!
      // Outer red plasma haze
      ctx.strokeStyle = 'rgba(255, 23, 68, 0.36)';
      ctx.lineWidth = 22 + pulse * 6;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-beamSpan, 0);
      ctx.lineTo(beamSpan, 0);
      ctx.stroke();

      // Dark contrast edge for crisp readability
      ctx.strokeStyle = '#050811';
      ctx.lineWidth = 14;
      ctx.stroke();

      // Intense crimson beam body
      ctx.strokeStyle = '#ff1744';
      ctx.lineWidth = 10 + pulse * 2;
      ctx.stroke();

      // Hot orange-pink inner plasma
      ctx.strokeStyle = '#ff7096';
      ctx.lineWidth = 5.4;
      ctx.stroke();

      // Razor white-hot core
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.4;
      ctx.stroke();

      // Crackling electric wave running along the beam
      ctx.strokeStyle = 'rgba(255, 234, 0, 0.8)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      const segs = 12;
      for (let s = 0; s <= segs; s++) {
        const t = s / segs;
        const bx = -beamSpan + t * beamSpan * 2;
        const by =
          s === 0 || s === segs
            ? 0
            : Math.sin(time * 48 + s * 2.1 + hz.x) * 4.5;
        if (s === 0) ctx.moveTo(bx, by);
        else ctx.lineTo(bx, by);
      }
      ctx.stroke();
    } else if (telegraph) {
      // Pulsing dashed warning laser sightline!
      ctx.fillStyle = `rgba(255, 23, 68, ${0.1 + pulse * 0.14})`;
      ctx.fillRect(-beamSpan, -7, beamSpan * 2, 14);

      ctx.strokeStyle = pulse > 0.5 ? '#ffea00' : '#ff3d00';
      ctx.lineWidth = 2.8;
      ctx.setLineDash([12, 8]);
      ctx.lineDashOffset = -time * 75;
      ctx.beginPath();
      ctx.moveTo(-beamSpan, 0);
      ctx.lineTo(beamSpan, 0);
      ctx.stroke();
      ctx.setLineDash([]);

      // Thin white sightline center
      ctx.strokeStyle = `rgba(255, 255, 255, ${0.4 + pulse * 0.45})`;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(-beamSpan, 0);
      ctx.lineTo(beamSpan, 0);
      ctx.stroke();
    } else {
      // Dormant faint guide track so players read gate placement before it fires
      ctx.strokeStyle = 'rgba(255, 64, 108, 0.18)';
      ctx.lineWidth = 1.4;
      ctx.setLineDash([5, 11]);
      ctx.beginPath();
      ctx.moveTo(-beamSpan, 0);
      ctx.lineTo(beamSpan, 0);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // 2. Two detailed 2.5D Emitter Pylons at (-r, 0) and (+r, 0)
    for (const side of [-1, 1]) {
      const px = side * r;
      const inward = -side; // points toward gate center

      ctx.save();
      ctx.translate(px, 0);

      // Pylon glow
      if (active || telegraph) {
        this.glows.draw(
          ctx,
          active ? 'red' : 'orange',
          0,
          0,
          active ? 34 : 26,
          active ? 0.65 : 0.42 + pulse * 0.18,
          true,
        );
      }

      // Ground drop shadow
      ctx.fillStyle = 'rgba(2, 4, 12, 0.72)';
      ctx.beginPath();
      ctx.ellipse(2, 4, 15, 12, 0, 0, Math.PI * 2);
      ctx.fill();

      // Armored octagonal pylon base plinth
      this.tracePolygon(ctx, 8, 13.5, Math.PI / 8);
      ctx.fillStyle = '#0f172a';
      ctx.fill();
      ctx.strokeStyle = '#050811';
      ctx.lineWidth = 2.2;
      ctx.stroke();

      // Emitter barrel housing pointing inward toward the opposing pylon
      ctx.fillStyle = '#334155';
      ctx.strokeStyle = '#050811';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.rect(inward > 0 ? 0 : -15, -6, 15, 12);
      ctx.fill();
      ctx.stroke();

      // Glowing muzzle aperture rings
      ctx.fillStyle = active ? '#ffffff' : telegraph ? '#ffea00' : '#475569';
      ctx.fillRect(inward > 0 ? 11 : -14, -4.2, 3, 8.4);

      // Raised beveled upper pylon cap
      const capGrad = ctx.createLinearGradient(-10, -10, 10, 10);
      capGrad.addColorStop(0, '#475c82');
      capGrad.addColorStop(0.55, '#1e293b');
      capGrad.addColorStop(1, '#0b1121');
      this.tracePolygon(ctx, 6, 10.2, 0);
      ctx.fillStyle = capGrad;
      ctx.fill();
      ctx.strokeStyle = '#050811';
      ctx.lineWidth = 1.8;
      ctx.stroke();

      // Charging / firing core crystal on pylon crown
      ctx.fillStyle = active
        ? '#ff1744'
        : telegraph
          ? pulse > 0.5
            ? '#ffea00'
            : '#ff6d00'
          : '#64748b';
      ctx.beginPath();
      ctx.arc(0, 0, active ? 5.2 : 4.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#050811';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      ctx.fillStyle = active || telegraph ? '#ffffff' : '#94a3b8';
      ctx.beginPath();
      ctx.arc(0, 0, 2.0, 0, Math.PI * 2);
      ctx.fill();

      // Muzzle sparks on active laser gate
      if (active) {
        const mx = inward * 14;
        for (let k = 0; k < 4; k++) {
          const sa = (k - 1.5) * 0.65 + Math.sin(time * 36 + k * 2 + side) * 0.25;
          const sl = 6 + ((time * 55 + k * 7) % 10);
          ctx.strokeStyle = k % 2 === 0 ? '#ffea00' : '#ffffff';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(mx, 0);
          ctx.lineTo(mx + Math.cos(sa) * inward * sl, Math.sin(sa) * sl);
          ctx.stroke();
        }
      }

      ctx.restore();
    }

    ctx.restore();
  }

  /**
   * MID-RANGE WARP AMBUSH PORTALS: Swirling crimson-magenta dimensional rift vortex
   * with spinning geometric runes, contracting countdown ring & crisp '⚠' burst warning!
   */
  private drawWarpPortals(
    ctx: CanvasRenderingContext2D,
    portals: WarpPortal[],
    camX: number,
    camY: number,
    w: number,
    h: number,
    time: number,
  ): void {
    const padX = w * 0.6 + 140;
    const padY = h * 0.6 + 140;

    for (let i = 0; i < portals.length; i++) {
      const wp = portals[i];
      if (Math.abs(wp.x - camX) > padX || Math.abs(wp.y - camY) > padY) continue;

      const r = Math.max(24, wp.radius);
      const maxT = Math.max(0.05, wp.maxTimer);
      const progress = Math.max(0, Math.min(1, 1 - wp.timer / maxT)); // 0 -> 1 at burst
      const pulse = 0.5 + 0.5 * Math.sin(time * (10 + progress * 16) + i);

      ctx.save();
      ctx.translate(wp.x, wp.y);

      // 1. Vibrant crimson-magenta dimensional rift glow
      this.glows.draw(ctx, 'magenta', 0, 0, r * (1.55 + progress * 0.35), 0.36 + progress * 0.25, true);
      this.glows.draw(ctx, 'red', 0, 0, r * 1.1, 0.28 + pulse * 0.16, true);

      // 2. Dark rift abyss base
      const riftGrad = ctx.createRadialGradient(0, 0, r * 0.08, 0, 0, r);
      riftGrad.addColorStop(0, 'rgba(6, 2, 14, 0.96)');
      riftGrad.addColorStop(0.45, 'rgba(136, 19, 55, 0.52)');
      riftGrad.addColorStop(0.82, 'rgba(255, 23, 68, 0.24)');
      riftGrad.addColorStop(1, 'rgba(217, 70, 239, 0)');
      ctx.fillStyle = riftGrad;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();

      // 3. Swirling crimson-magenta vortex spiral arms
      ctx.save();
      ctx.rotate(time * (3.2 + progress * 3.0) + i);
      for (let arm = 0; arm < 4; arm++) {
        const baseA = (arm * Math.PI) / 2;
        ctx.strokeStyle = arm % 2 === 0 ? '#ff1744' : '#e879f9';
        ctx.lineWidth = arm % 2 === 0 ? 3.0 : 2.2;
        ctx.globalAlpha = 0.72 + progress * 0.25;
        ctx.beginPath();
        for (let s = 0; s <= 12; s++) {
          const t = s / 12;
          const a = baseA + t * 2.5;
          const rad = r * (0.94 - t * 0.78);
          const vx = Math.cos(a) * rad;
          const vy = Math.sin(a) * rad;
          if (s === 0) ctx.moveTo(vx, vy);
          else ctx.lineTo(vx, vy);
        }
        ctx.stroke();
      }
      ctx.restore();
      ctx.globalAlpha = 1;

      // 4. Counter-rotating geometric rune polygons around portal rim
      ctx.save();
      ctx.rotate(-time * 1.8 - i);
      ctx.strokeStyle = 'rgba(255, 82, 168, 0.78)';
      ctx.lineWidth = 1.8;
      this.tracePolygon(ctx, 6, r * 0.88, 0);
      ctx.stroke();
      ctx.restore();

      ctx.save();
      ctx.rotate(time * 2.4 + i);
      ctx.strokeStyle = 'rgba(255, 213, 79, 0.55)';
      ctx.lineWidth = 1.5;
      this.tracePolygon(ctx, 3, r * 0.68, 0);
      ctx.stroke();
      this.tracePolygon(ctx, 3, r * 0.68, Math.PI);
      ctx.stroke();
      ctx.restore();

      // 5. Contracting countdown ring showing exact burst timing
      const contractR = Math.max(8, r * (1.28 - progress * 1.05));
      ctx.strokeStyle = progress > 0.7 ? '#ffea00' : '#ff2e7a';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.arc(0, 0, contractR, 0, Math.PI * 2);
      ctx.stroke();

      // Outer circular countdown progress arc
      ctx.strokeStyle = '#ff1744';
      ctx.lineWidth = 3.4;
      ctx.beginPath();
      ctx.arc(0, 0, r + 3, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * progress);
      ctx.stroke();

      // 6. Crisp '⚠' center flash right before enemies burst out!
      if (progress >= 0.55 || wp.timer <= 0.65) {
        const warnAlpha = 0.6 + pulse * 0.4;
        ctx.save();
        ctx.globalAlpha = warnAlpha;
        // Dark badge backdrop for razor readability
        ctx.fillStyle = 'rgba(5, 8, 17, 0.85)';
        ctx.beginPath();
        ctx.arc(0, 0, 14 + pulse * 2, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#ffea00';
        ctx.lineWidth = 2.0;
        ctx.stroke();

        ctx.font = '900 17px "Inter", system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = pulse > 0.45 ? '#ffea00' : '#ffffff';
        ctx.fillText('⚠', 0, 1);
        ctx.restore();
      }

      ctx.restore();
    }
  }

  private resolveObjectiveTarget(
    scene: RenderScene,
  ): {
    x: number;
    y: number;
    icon: string;
    label: string;
    color: string;
  } | null {
    const obj = scene.activeObjective;
    if (!obj || obj.completed || obj.failed) return null;

    if (obj.type === 'capture_beacon') {
      return {
        x: obj.x,
        y: obj.y,
        icon: '📡',
        label: '占领信标',
        color: '#00f0ff',
      };
    }

    // Track nearest living objective enemy for destroy_hive / hunt_golden
    const wantType = obj.type === 'destroy_hive' ? 'destroy_hive' : 'hunt_golden';
    let bestX = obj.x;
    let bestY = obj.y;
    let bestDistSq = Infinity;
    for (let i = 0; i < scene.enemies.length; i++) {
      const e = scene.enemies[i];
      if (!e.alive || !e.isObjectiveTarget) continue;
      if (e.objectiveType && e.objectiveType !== wantType) continue;
      const dSq = (e.x - scene.player.x) ** 2 + (e.y - scene.player.y) ** 2;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestX = e.x;
        bestY = e.y;
      }
    }

    if (obj.type === 'destroy_hive') {
      return {
        x: bestX,
        y: bestY,
        icon: '💠',
        label: '摧毁虫巢',
        color: '#ff2e7a',
      };
    }

    return {
      x: bestX,
      y: bestY,
      icon: '💰',
      label: '追击金怪',
      color: '#ffd54f',
    };
  }

  private drawObjectiveGround(
    ctx: CanvasRenderingContext2D,
    obj: StageObjective,
    enemies: EnemyEntity[],
    time: number,
  ): void {
    const pulse = 0.5 + 0.5 * Math.sin(time * 5.5);

    if (obj.type === 'capture_beacon') {
      ctx.save();
      ctx.translate(obj.x, obj.y);

      // Ambient cyan-gold beacon glow
      this.glows.draw(ctx, 'cyan', 0, 0, obj.radius * 1.38, 0.3 + pulse * 0.08, true);

      // Translucent capture pad fill
      const padGrad = ctx.createRadialGradient(0, 0, obj.radius * 0.1, 0, 0, obj.radius);
      padGrad.addColorStop(0, 'rgba(0, 240, 255, 0.22)');
      padGrad.addColorStop(0.75, 'rgba(0, 240, 255, 0.08)');
      padGrad.addColorStop(1, 'rgba(0, 240, 255, 0.16)');
      ctx.fillStyle = padGrad;
      ctx.beginPath();
      ctx.arc(0, 0, obj.radius, 0, Math.PI * 2);
      ctx.fill();

      // 2 Expanding pulsing radar rings rippling outward
      for (let rIdx = 0; rIdx < 2; rIdx++) {
        const wave = (time * 0.65 + rIdx * 0.5) % 1;
        const wr = obj.radius * (0.2 + wave * 0.8);
        ctx.strokeStyle = `rgba(0, 240, 255, ${(1 - wave) * 0.55})`;
        ctx.lineWidth = 2.0;
        ctx.beginPath();
        ctx.arc(0, 0, wr, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Crisp segmented capture circle perimeter
      ctx.strokeStyle = '#050811';
      ctx.lineWidth = 5.0;
      ctx.beginPath();
      ctx.arc(0, 0, obj.radius, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(0, 240, 255, 0.82)';
      ctx.lineWidth = 2.4;
      ctx.setLineDash([18, 8]);
      ctx.lineDashOffset = -time * 28;
      ctx.beginPath();
      ctx.arc(0, 0, obj.radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      // Bold golden capture progress arc
      const prog = Math.max(0, Math.min(1, obj.progress));
      if (prog > 0.005) {
        ctx.strokeStyle = '#050811';
        ctx.lineWidth = 9;
        ctx.beginPath();
        ctx.arc(0, 0, obj.radius + 7, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * prog);
        ctx.stroke();

        ctx.strokeStyle = '#ffd54f';
        ctx.lineWidth = 5.2;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(0, 0, obj.radius + 7, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * prog);
        ctx.stroke();
      }

      // Vertical translucent beacon light pillar so zone is visible from afar
      const pillarGrad = ctx.createLinearGradient(0, -96, 0, 0);
      pillarGrad.addColorStop(0, 'rgba(0, 240, 255, 0)');
      pillarGrad.addColorStop(1, `rgba(0, 240, 255, ${0.22 + pulse * 0.1})`);
      ctx.fillStyle = pillarGrad;
      ctx.fillRect(-16, -96, 32, 96);

      // Center holographic beacon emitter diamond
      ctx.save();
      ctx.rotate(time * 2.0);
      ctx.fillStyle = '#00f0ff';
      ctx.strokeStyle = '#050811';
      ctx.lineWidth = 2.4;
      ctx.fillRect(-10, -10, 20, 20);
      ctx.strokeRect(-10, -10, 20, 20);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(-4, -4, 8, 8);
      ctx.restore();

      // Clear diegetic capture percentage label
      ctx.font = '900 12px "Inter", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const labelTxt = prog > 0 ? `📡 占领 ${Math.round(prog * 100)}%` : '📡 站入占领';
      ctx.strokeStyle = '#050811';
      ctx.lineWidth = 4;
      ctx.strokeText(labelTxt, 0, -obj.radius - 14);
      ctx.fillStyle = prog > 0 ? '#ffd54f' : '#a5f3fc';
      ctx.fillText(labelTxt, 0, -obj.radius - 14);

      ctx.restore();
      return;
    }

    // For destroy_hive / hunt_golden: draw crisp pulsing target reticles around objective targets!
    const reticleColor = obj.type === 'hunt_golden' ? '#ffd54f' : '#ff2e7a';
    let drewAny = false;
    for (let i = 0; i < enemies.length; i++) {
      const e = enemies[i];
      if (!e.alive || !e.isObjectiveTarget) continue;
      drewAny = true;
      this.drawObjectiveTargetReticle(ctx, e.x, e.y, e.radius + 16, reticleColor, time);
    }

    if (!drewAny) {
      this.drawObjectiveTargetReticle(ctx, obj.x, obj.y, Math.max(36, obj.radius), reticleColor, time);
    }
  }

  private drawObjectiveTargetReticle(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    rad: number,
    color: string,
    time: number,
  ): void {
    const pulse = 0.5 + 0.5 * Math.sin(time * 8);
    const r = rad + pulse * 5;

    ctx.save();
    ctx.translate(x, y);

    this.glows.draw(
      ctx,
      color === '#ffd54f' ? 'gold' : 'magenta',
      0,
      0,
      r * 1.45,
      0.26 + pulse * 0.1,
      true,
    );

    // Outer dashed lock-on circle
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.65 + pulse * 0.3;
    ctx.lineWidth = 2.2;
    ctx.setLineDash([8, 6]);
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    // 4 Rotating tactical target corner brackets
    ctx.rotate(time * 1.2);
    ctx.strokeStyle = color;
    ctx.lineWidth = 3.2;
    ctx.globalAlpha = 0.92;
    for (let k = 0; k < 4; k++) {
      const a = (k * Math.PI) / 2;
      ctx.beginPath();
      ctx.arc(0, 0, r + 5, a - 0.24, a + 0.24);
      ctx.stroke();

      // Inward tick mark
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * (r + 9), Math.sin(a) * (r + 9));
      ctx.lineTo(Math.cos(a) * (r - 2), Math.sin(a) * (r - 2));
      ctx.stroke();
    }

    ctx.restore();
  }

  /**
   * 3 subtle animated ground guide chevrons flowing from player toward the active objective!
   */
  private drawObjectiveGroundChevrons(
    ctx: CanvasRenderingContext2D,
    player: PlayerRuntime,
    target: { x: number; y: number; color: string },
    time: number,
  ): void {
    const dx = target.x - player.x;
    const dy = target.y - player.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 115) return;

    const angle = Math.atan2(dy, dx);
    const flow = (time * 1.65) % 1;

    ctx.save();
    ctx.translate(player.x, player.y);
    ctx.rotate(angle);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    for (let i = 0; i < 3; i++) {
      const phase = (i + flow) / 3;
      const offset = 88 + phase * 105;
      if (offset > dist - 42) continue;

      const alpha = Math.sin(phase * Math.PI) * 0.42;
      ctx.globalAlpha = alpha;

      ctx.strokeStyle = '#050811';
      ctx.lineWidth = 5.2;
      ctx.beginPath();
      ctx.moveTo(offset - 7, -9);
      ctx.lineTo(offset + 5, 0);
      ctx.lineTo(offset - 7, 9);
      ctx.stroke();

      ctx.strokeStyle = target.color;
      ctx.lineWidth = 2.4;
      ctx.stroke();
    }

    ctx.restore();
  }

  /**
   * Diegetic Player-Orbiting Holographic Compass Arrow (radius = 66px)
   * with crisp icon + live distance in meters so players always know where to run!
   */
  private drawObjectivePlayerCompass(
    ctx: CanvasRenderingContext2D,
    player: PlayerRuntime,
    obj: StageObjective,
    target: { x: number; y: number; icon: string; color: string },
    time: number,
  ): void {
    const dx = target.x - player.x;
    const dy = target.y - player.y;
    const dist = Math.hypot(dx, dy);
    const hideRadius = obj.type === 'capture_beacon' ? Math.max(60, obj.radius * 0.85) : 92;
    if (dist <= hideRadius) return;

    const angle = Math.atan2(dy, dx);
    const pulse = 0.5 + 0.5 * Math.sin(time * 7.5);
    const orbitR = 66;
    const ax = player.x + Math.cos(angle) * orbitR;
    const ay = player.y + Math.sin(angle) * orbitR;
    const meters = Math.max(1, Math.round(dist / 10));

    ctx.save();

    // Subtle partial holographic compass arc flanking the player
    ctx.strokeStyle = target.color;
    ctx.globalAlpha = 0.34 + pulse * 0.2;
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    ctx.arc(player.x, player.y, orbitR - 8, angle - 0.55, angle + 0.55);
    ctx.stroke();
    ctx.globalAlpha = 1;

    // Glowing triangular chevron arrow orbiting at radius = 66px
    ctx.save();
    ctx.translate(ax, ay);
    ctx.rotate(angle);

    this.glows.draw(
      ctx,
      target.color === '#00f0ff' ? 'cyan' : target.color === '#ff2e7a' ? 'magenta' : 'gold',
      0,
      0,
      24 + pulse * 4,
      0.48,
      true,
    );

    ctx.beginPath();
    ctx.moveTo(14, 0);
    ctx.lineTo(-9, -10);
    ctx.lineTo(-4, 0);
    ctx.lineTo(-9, 10);
    ctx.closePath();

    ctx.fillStyle = target.color;
    ctx.fill();
    ctx.strokeStyle = '#050811';
    ctx.lineWidth = 2.8;
    ctx.stroke();

    // Crisp inner golden-white directional core
    ctx.beginPath();
    ctx.moveTo(8, 0);
    ctx.lineTo(-4, -4.5);
    ctx.lineTo(-1.5, 0);
    ctx.lineTo(-4, 4.5);
    ctx.closePath();
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.restore();

    // Compact upright distance + icon pill badge just outside the arrow
    const badgeR = orbitR + 24;
    const bx = player.x + Math.cos(angle) * badgeR;
    const by = player.y + Math.sin(angle) * badgeR;
    const text = `${target.icon} ${meters}m`;

    ctx.font = '900 11px "JetBrains Mono", "Inter", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const tw = ctx.measureText(text).width;
    const pw = tw + 12;
    const ph = 18;

    this.traceRoundedRect(ctx, bx - pw * 0.5, by - ph * 0.5, pw, ph, 9);
    ctx.fillStyle = 'rgba(5, 8, 17, 0.88)';
    ctx.fill();
    ctx.strokeStyle = target.color;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.fillText(text, bx, by + 0.5);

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
    const padX = w * 0.58 + 70;
    const padY = h * 0.58 + 70;

    for (let i = 0; i < pickups.length; i++) {
      const p = pickups[i];
      if (!p.active) continue;
      if (Math.abs(p.x - camX) > padX || Math.abs(p.y - camY) > padY) continue;

      const seed = (i * 1.37 + p.value * 0.23) % 6.283;
      const bob = Math.sin(time * 4 + seed) * 2.5;
      const px = p.x;
      const py = p.y + bob;

      // Resolve iconic sprite key, visual size, glow & beacon metadata
      let spriteKey: PickupSpriteKey;
      let drawSize: number;
      let glowKey: GlowColorKey;
      let glowRadius: number;
      let glowAlpha: number;
      let beaconColor: string | null = null;
      let pillarColorRgb: string | null = null;
      let pillarHeight = 0;

      if (p.type === 'xp_small' || p.type === 'xp_med' || p.type === 'xp_large') {
        if (p.type === 'xp_large' || p.value >= 25) {
          spriteKey = 'xp_large';
          drawSize = 26;
          glowKey = 'purple';
          glowRadius = 20;
          glowAlpha = 0.5;
        } else if (p.type === 'xp_med' || p.value >= 10) {
          spriteKey = 'xp_mid';
          drawSize = 21;
          glowKey = 'green';
          glowRadius = 15;
          glowAlpha = 0.44;
        } else {
          spriteKey = 'xp_small';
          drawSize = 17;
          glowKey = 'cyan';
          glowRadius = 12;
          glowAlpha = 0.38;
        }
      } else if (p.type === 'gold') {
        spriteKey = 'gold';
        drawSize = 21;
        glowKey = 'gold';
        glowRadius = 16;
        glowAlpha = 0.5;
      } else if (p.type === 'medkit') {
        spriteKey = 'medkit';
        drawSize = 28;
        glowKey = 'green';
        glowRadius = 22;
        glowAlpha = 0.58;
        beaconColor = '#2cff88';
      } else if (p.type === 'magnet') {
        spriteKey = 'magnet';
        drawSize = 29;
        glowKey = 'cyan';
        glowRadius = 24;
        glowAlpha = 0.62;
        beaconColor = '#00f0ff';
        pillarColorRgb = '0, 240, 255';
        pillarHeight = 86;
      } else if (p.type === 'nuke') {
        spriteKey = 'emp_nuke';
        drawSize = 30;
        glowKey = 'orange';
        glowRadius = 25;
        glowAlpha = 0.65;
        beaconColor = '#ffea00';
        pillarColorRgb = '255, 196, 0';
        pillarHeight = 94;
      } else {
        // chest
        spriteKey = 'chest';
        drawSize = 35;
        glowKey = 'gold';
        glowRadius = 32;
        glowAlpha = 0.72;
        beaconColor = '#ffd54f';
        pillarColorRgb = '255, 213, 79';
        pillarHeight = 132;
      }

      const groundY = p.y + drawSize * 0.36;

      // 1. Sleek vertical translucent light pillar for ultra-high-value drops (chest / magnet / emp_nuke)
      if (pillarColorRgb && pillarHeight > 0) {
        const pPulse = 0.5 + 0.5 * Math.sin(time * 5.2 + seed);
        const pillarW = spriteKey === 'chest' ? 28 : 20;
        ctx.save();
        const beamGrad = ctx.createLinearGradient(px, groundY - pillarHeight, px, groundY);
        beamGrad.addColorStop(0, `rgba(${pillarColorRgb}, 0)`);
        beamGrad.addColorStop(0.65, `rgba(${pillarColorRgb}, ${0.12 + pPulse * 0.08})`);
        beamGrad.addColorStop(1, `rgba(${pillarColorRgb}, ${0.34 + pPulse * 0.14})`);
        ctx.fillStyle = beamGrad;
        ctx.fillRect(px - pillarW * 0.5, groundY - pillarHeight, pillarW, pillarHeight);

        // Crisp slender inner beam core
        const coreGrad = ctx.createLinearGradient(px, groundY - pillarHeight * 0.85, px, groundY);
        coreGrad.addColorStop(0, `rgba(255, 255, 255, 0)`);
        coreGrad.addColorStop(1, `rgba(255, 255, 255, ${0.28 + pPulse * 0.16})`);
        ctx.fillStyle = coreGrad;
        ctx.fillRect(px - 2.2, groundY - pillarHeight * 0.85, 4.4, pillarHeight * 0.85);
        ctx.restore();
      }

      // 2. Pulsing colored ground beacon ring for high-value drops (chest, magnet, emp_nuke, medkit)
      if (beaconColor) {
        const ringWave = (time * 1.45 + seed * 0.16) % 1;
        const baseR = drawSize * 0.52;
        const ringR = baseR + ringWave * 14;
        ctx.save();
        ctx.strokeStyle = beaconColor;
        ctx.globalAlpha = (1 - ringWave) * 0.78;
        ctx.lineWidth = 2.0;
        ctx.beginPath();
        ctx.ellipse(px, groundY, ringR, ringR * 0.48, 0, 0, Math.PI * 2);
        ctx.stroke();

        // Crisp inner resting locator ring
        ctx.globalAlpha = 0.55;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.ellipse(px, groundY, baseR, baseR * 0.46, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // 3. Crisp dark ground contact shadow (shrinks slightly as pickup bobs upward)
      const shadowScale = 1 - bob * 0.03;
      ctx.fillStyle = 'rgba(3, 6, 16, 0.58)';
      ctx.beginPath();
      ctx.ellipse(
        px,
        groundY,
        drawSize * 0.34 * shadowScale,
        drawSize * 0.15 * shadowScale,
        0,
        0,
        Math.PI * 2,
      );
      ctx.fill();

      // 4. Soft colored aura halo
      this.glows.draw(ctx, glowKey, px, py, glowRadius, glowAlpha);

      // 5. Crisp supersampled iconic pickup sprite (with safe headless fallback)
      const sprite = this.sprites.getPickupSprite(spriteKey);
      if (sprite) {
        ctx.drawImage(sprite, px - drawSize * 0.5, py - drawSize * 0.5, drawSize, drawSize);
      } else {
        // Headless fallback
        ctx.fillStyle = beaconColor ?? (glowKey === 'gold' ? '#ffd54f' : glowKey === 'green' ? '#2dff92' : '#00f0ff');
        ctx.strokeStyle = '#050811';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(px, py, drawSize * 0.34, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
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
    const count = projectiles.length;
    if (count === 0) return;

    // Dynamic projectile density auto-fade so bullet storms never obscure monsters or traps
    const densityT = count <= 18 ? 0 : Math.min(1, (count - 18) / 48);
    const projAlpha =
      vfx.mode === 'minimal'
        ? 0.4 - densityT * 0.12
        : vfx.mode === 'vivid'
          ? 0.78 - densityT * 0.13
          : 0.55 - densityT * 0.19;
    const drawGlow = vfx.mode === 'vivid';

    ctx.save();
    for (let i = 0; i < count; i++) {
      const p = projectiles[i];
      if (!p.active) continue;

      const r = p.radius * 0.75;
      if (drawGlow) {
        const glowKey = GlowSprites.resolveColorKey(p.color);
        this.glows.draw(
          ctx,
          glowKey,
          p.x,
          p.y,
          r * 1.45 * vfx.glowScale,
          0.32 * projAlpha,
        );
      }

      ctx.globalAlpha = projAlpha;
      if (p.kind === 'boomerang') {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.spinAngle);
        ctx.strokeStyle = '#050811';
        ctx.lineWidth = (p.evolved ? 4.2 : 3.2) + 1.4;
        ctx.beginPath();
        ctx.arc(0, 0, r, -Math.PI * 0.4, Math.PI * 0.65);
        ctx.stroke();

        ctx.strokeStyle = p.color;
        ctx.lineWidth = p.evolved ? 3.8 : 2.8;
        ctx.stroke();

        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.restore();
      } else {
        // Short clamped sleek motion trail (<= 14px) so enemies & traps stay sharp underneath
        let dx = p.x - (p.prevX - p.vx * 0.008);
        let dy = p.y - (p.prevY - p.vy * 0.008);
        const len = Math.hypot(dx, dy);
        if (len > 14) {
          const s = 14 / len;
          dx *= s;
          dy *= s;
        }
        ctx.strokeStyle = p.color;
        ctx.lineWidth = Math.max(1.6, r * 0.62);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(p.x - dx, p.y - dy);
        ctx.lineTo(p.x, p.y);
        ctx.stroke();

        // Compact crisp bright core
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(p.x, p.y, Math.max(1.8, r * 0.42), 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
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

    // Safely read optional Boss phase & invulnerability fields (added by combat/boss system)
    const bossExt = e as EnemyEntity & {
      bossPhase?: number;
      entranceShieldTimer?: number;
      phaseInvulnTimer?: number;
    };
    const hpRatio = e.hp / Math.max(1, e.maxHp);
    const bossPhase = e.isBoss
      ? typeof bossExt.bossPhase === 'number'
        ? bossExt.bossPhase
        : hpRatio <= 0.35
          ? 3
          : hpRatio <= 0.68
            ? 2
            : 1
      : 1;
    const shieldTimer = Math.max(
      bossExt.entranceShieldTimer ?? 0,
      bossExt.phaseInvulnTimer ?? 0,
    );
    const hasBossInvulnShield = e.isBoss && shieldTimer > 0;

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

    // 2. Boss Phase 2/3 Rage Aura & crisp ground indicator ring for elites, bosses & golden runner
    if (e.isBoss && bossPhase >= 2) {
      const ragePulse = 0.5 + 0.5 * Math.sin(time * (bossPhase >= 3 ? 12 : 7.5));
      this.glows.draw(
        ctx,
        bossPhase >= 3 ? 'gold' : 'red',
        0,
        0,
        e.radius * (bossPhase >= 3 ? 2.45 : 2.05) + ragePulse * 8,
        bossPhase >= 3 ? 0.42 : 0.32,
        true,
      );
      if (bossPhase >= 3) {
        this.glows.draw(ctx, 'red', 0, 0, e.radius * 1.9, 0.28 + ragePulse * 0.12, true);
      }
    }

    if (e.isBoss || e.isElite || e.isObjectiveTarget) {
      const ringColor = e.isBoss
        ? bossPhase >= 3
          ? '#ffea00'
          : '#ff1744'
        : e.objectiveType === 'hunt_golden'
          ? '#ffd54f'
          : '#ff2e7a';
      ctx.strokeStyle = ringColor;
      ctx.globalAlpha = 0.65 + Math.sin(time * 7 + e.id) * 0.2;
      ctx.lineWidth = e.isBoss ? (bossPhase >= 2 ? 3.8 : 3.2) : 2.2;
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
    const scaleFactor = this.getEnemySpriteScale(e, spriteKey);

    // Boss Phase 2/3 under-layer (molten gold-red overdrive wings / crimson halo)
    if (e.isBoss && bossPhase >= 2) {
      this.sprites.drawBossPhaseLayer(ctx, bossPhase, time, scaleFactor, isFlashing, 'under');
    }

    if (sprite) {
      const animRate =
        spriteKey === 'swarmer' || spriteKey === 'golden_runner'
          ? 10
          : spriteKey === 'boss' || spriteKey === 'mini_boss'
            ? 6.5
            : 8;
      const frameIdx = (Math.floor(time * animRate + e.id * 0.73) & 3) as AnimFrame;
      const img = isFlashing ? sprite.flashFrames[frameIdx] : sprite.frames[frameIdx];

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

    // Boss Phase 2/3 over-layer (glowing crimson/gold hull cracks + orbiting Phase 3 cannons)
    if (e.isBoss && bossPhase >= 2) {
      this.sprites.drawBossPhaseLayer(ctx, bossPhase, time, scaleFactor, isFlashing, 'over');
    }

    ctx.restore();

    // 5. Gleaming Hexagonal Entrance / Phase Invulnerability Shield Dome on Boss
    if (hasBossInvulnShield) {
      this.drawBossInvulnShieldDome(ctx, e.radius, time, bossPhase);
    }

    // 6. Status overlays (Freeze crystal rim / Shock crackle)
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

    // 7. Crisp HP bar for elites, objective targets, or damaged heavy mobs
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

  private drawBossInvulnShieldDome(
    ctx: CanvasRenderingContext2D,
    bossRadius: number,
    time: number,
    bossPhase: number,
  ): void {
    const domeR = bossRadius * 1.56;
    const pulse = 0.5 + 0.5 * Math.sin(time * 14);
    const primary = bossPhase >= 3 ? '#ffea00' : '#00f0ff';
    const secondary = bossPhase >= 3 ? 'rgba(255, 190, 40, ' : 'rgba(56, 224, 255, ';

    ctx.save();

    // Translucent gleaming dome fill
    const domeGrad = ctx.createRadialGradient(-domeR * 0.25, -domeR * 0.25, domeR * 0.12, 0, 0, domeR);
    domeGrad.addColorStop(0, 'rgba(255, 255, 255, 0.08)');
    domeGrad.addColorStop(0.62, `${secondary}0.12)`);
    domeGrad.addColorStop(0.92, `${secondary}${0.32 + pulse * 0.16})`);
    domeGrad.addColorStop(1, `${secondary}0.55)`);
    ctx.fillStyle = domeGrad;
    ctx.beginPath();
    ctx.arc(0, 0, domeR, 0, Math.PI * 2);
    ctx.fill();

    // Rotating hexagonal shield lattice
    ctx.save();
    ctx.rotate(time * 0.75);
    ctx.strokeStyle = primary;
    ctx.globalAlpha = 0.58 + pulse * 0.3;
    ctx.lineWidth = 2.2;
    this.tracePolygon(ctx, 6, domeR, 0);
    ctx.stroke();

    // Inner counter-angled hex facets
    ctx.globalAlpha = 0.26 + pulse * 0.16;
    ctx.lineWidth = 1.4;
    this.tracePolygon(ctx, 6, domeR * 0.7, Math.PI / 6);
    ctx.stroke();
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * domeR * 0.7, Math.sin(a) * domeR * 0.7);
      ctx.lineTo(Math.cos(a) * domeR, Math.sin(a) * domeR);
      ctx.stroke();
    }

    // 6 glowing emitter nodes on hex vertices
    ctx.globalAlpha = 0.95;
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(Math.cos(a) * domeR, Math.sin(a) * domeR, 2.8, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // Crisp outer rim + glossy top-left specular arc
    ctx.strokeStyle = primary;
    ctx.lineWidth = 2.4;
    ctx.globalAlpha = 0.75 + pulse * 0.2;
    ctx.beginPath();
    ctx.arc(0, 0, domeR, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(0, 0, domeR * 0.92, -Math.PI * 0.82, -Math.PI * 0.42);
    ctx.stroke();

    ctx.restore();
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

    // 4. Draw 2.5D Cyber-Mecha Hero Sprite with 4-frame animation, facing flip & subtle stride tilt
    const flash = player.hitFlash > 0;
    const isMoving = speed > 18;
    const animRate = isMoving ? 10 : 4.5;
    const frameIdx = (Math.floor(time * animRate) & 3) as AnimFrame;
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
    const pulse = 1 + Math.sin(time * 20) * 0.1;
    for (let i = 0; i < bullets.length; i++) {
      const b = bullets[i];
      const r = b.radius * pulse;

      // Bold dark outer rim (NO oversized blurry aura covering nearby enemies)
      ctx.fillStyle = '#050811';
      ctx.beginPath();
      ctx.arc(b.x, b.y, r + 2.6, 0, Math.PI * 2);
      ctx.fill();

      // Tight high-contrast crimson/amber core
      ctx.fillStyle = b.homing ? '#ff9100' : '#ff2a4b';
      ctx.beginPath();
      ctx.arc(b.x, b.y, r + 0.4, 0, Math.PI * 2);
      ctx.fill();

      // Hot glowing center dot
      ctx.fillStyle = '#fff3b0';
      ctx.beginPath();
      ctx.arc(b.x, b.y, Math.max(2.0, r * 0.46), 0, Math.PI * 2);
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
    damageTextMode: DamageTextMode = 'compact',
  ): void {
    if (texts.length === 0 || damageTextMode === 'off') return;

    const isCompact = damageTextMode === 'compact' || vfx.minimalOnly;
    const maxRender = vfx.minimalOnly ? 4 : isCompact ? 8 : 14;

    // Prioritize crits first (in minimal mode, only big crits)
    const crits: DamageTextEntity[] = [];
    const normals: DamageTextEntity[] = [];
    for (let i = texts.length - 1; i >= 0; i--) {
      const d = texts[i];
      if (!d.active) continue;
      if (d.isCrit) {
        if (crits.length < maxRender) crits.push(d);
      } else if (!vfx.minimalOnly) {
        normals.push(d);
      }
    }

    const normalQuota = Math.max(0, maxRender - crits.length);
    const selectedNormals = normals.slice(0, normalQuota);
    if (selectedNormals.length === 0 && crits.length === 0) return;

    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(5, 8, 17, 0.92)';

    const drawList = (list: DamageTextEntity[]) => {
      for (let i = 0; i < list.length; i++) {
        const d = list[i];
        const progress = 1 - d.life / Math.max(0.01, d.maxLife);
        const pop =
          progress < 0.16
            ? 0.8 + (progress / 0.16) * 0.34
            : progress < 0.34
              ? 1.14 - ((progress - 0.16) / 0.18) * 0.14
              : 1.0;
        const fadeAlpha = progress > 0.62 ? Math.max(0, (1 - progress) / 0.38) : 1;
        const baseAlpha = isCompact ? (d.isCrit ? 0.86 : 0.68) : d.isCrit ? 0.94 : 0.82;
        const baseFont = isCompact ? (d.isCrit ? 13.5 : 10.5) : d.isCrit ? 16 : 12;
        const clampedScale = isCompact ? Math.min(1.16, d.scale) : d.scale;
        const fontSize = Math.round(baseFont * clampedScale * pop);

        ctx.globalAlpha = fadeAlpha * baseAlpha;
        ctx.font = `800 ${fontSize}px "Inter", system-ui, sans-serif`;
        ctx.lineWidth = isCompact ? 2 : d.isCrit ? 3.2 : 2.5;
        ctx.strokeText(d.text, d.x, d.y);
        ctx.fillStyle = d.color;
        ctx.fillText(d.text, d.x, d.y);
      }
    };

    // Draw non-crits underneath, crits crisp on top
    drawList(selectedNormals);
    drawList(crits);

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
    const targets: Array<{
      x: number;
      y: number;
      color: string;
      icon: string;
      prominent: boolean;
    }> = [];

    const objTarget = this.resolveObjectiveTarget(scene);
    if (objTarget) {
      targets.push({
        x: objTarget.x,
        y: objTarget.y,
        color: objTarget.color,
        icon: objTarget.icon,
        prominent: true,
      });
    }

    for (let i = 0; i < scene.enemies.length; i++) {
      const e = scene.enemies[i];
      if (e.alive && (e.isBoss || e.isElite)) {
        targets.push({
          x: e.x,
          y: e.y,
          color: e.isBoss ? '#ff1744' : '#ffea00',
          icon: e.isBoss ? '☠' : '★',
          prominent: e.isBoss,
        });
      }
    }

    const padX = 48;
    const topPad = 104;
    const botPad = 56;
    const pulse = 0.5 + 0.5 * Math.sin(scene.time * 7.5);

    for (const t of targets) {
      const sx = w * 0.5 + (t.x - camX);
      const sy = h * 0.5 + (t.y - camY);
      if (sx >= 26 && sx <= w - 26 && sy >= 74 && sy <= h - 26) {
        continue;
      }

      const dx = sx - w * 0.5;
      const dy = sy - h * 0.5;
      const ang = Math.atan2(dy, dx);
      const distMeters = Math.max(
        1,
        Math.round(Math.hypot(t.x - scene.player.x, t.y - scene.player.y) / 10),
      );

      // Intersect ray from screen center with padded viewport edges cleanly
      const halfW = Math.max(40, w * 0.5 - padX);
      const maxTop = Math.max(40, h * 0.5 - topPad);
      const maxBot = Math.max(40, h * 0.5 - botPad);
      const cos = Math.cos(ang);
      const sin = Math.sin(ang);

      let scale = Infinity;
      if (Math.abs(cos) > 1e-4) {
        scale = Math.min(scale, halfW / Math.abs(cos));
      }
      if (sin < -1e-4) {
        scale = Math.min(scale, maxTop / Math.abs(sin));
      } else if (sin > 1e-4) {
        scale = Math.min(scale, maxBot / Math.abs(sin));
      }

      const bx = w * 0.5 + cos * scale;
      const by = h * 0.5 + sin * scale;

      if (t.prominent) {
        // Bold pulsing pill beacon with arrow + icon + distance ('180m')
        const label = `${t.icon} ${distMeters}m`;
        ctx.save();
        ctx.font = '900 12px "JetBrains Mono", "Inter", system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const tw = ctx.measureText(label).width;
        const pw = tw + 18;
        const ph = 24;

        // Directional pointer triangle extending toward target edge
        const tipX = bx + cos * (pw * 0.36 + 10);
        const tipY = by + sin * (ph * 0.5 + 10);
        ctx.save();
        ctx.translate(tipX, tipY);
        ctx.rotate(ang);
        ctx.beginPath();
        ctx.moveTo(7, 0);
        ctx.lineTo(-5, -6.5);
        ctx.lineTo(-2.5, 0);
        ctx.lineTo(-5, 6.5);
        ctx.closePath();
        ctx.fillStyle = t.color;
        ctx.fill();
        ctx.strokeStyle = '#050811';
        ctx.lineWidth = 2.0;
        ctx.stroke();
        ctx.restore();

        // Pulsing outer glow ring on pill
        this.traceRoundedRect(ctx, bx - pw * 0.5 - 2, by - ph * 0.5 - 2, pw + 4, ph + 4, 14);
        ctx.strokeStyle = t.color;
        ctx.globalAlpha = 0.28 + pulse * 0.32;
        ctx.lineWidth = 3.5;
        ctx.stroke();
        ctx.globalAlpha = 1;

        // Crisp dark pill body
        this.traceRoundedRect(ctx, bx - pw * 0.5, by - ph * 0.5, pw, ph, 12);
        ctx.fillStyle = 'rgba(6, 11, 24, 0.92)';
        ctx.fill();
        ctx.strokeStyle = t.color;
        ctx.lineWidth = 2.0;
        ctx.stroke();

        // High-contrast label text
        ctx.fillStyle = '#ffffff';
        ctx.fillText(label, bx, by + 0.5);
        ctx.restore();
      } else {
        // Compact crisp elite chevron
        ctx.save();
        ctx.translate(bx, by);
        ctx.rotate(ang);
        ctx.fillStyle = t.color;
        ctx.strokeStyle = '#050811';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(12, 0);
        ctx.lineTo(-8, -7.5);
        ctx.lineTo(-4, 0);
        ctx.lineTo(-8, 7.5);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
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

  private traceRoundedRect(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number,
  ): void {
    const rad = Math.min(r, w * 0.5, h * 0.5);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.lineTo(x + w - rad, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
    ctx.lineTo(x + w, y + h - rad);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
    ctx.lineTo(x + rad, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
    ctx.lineTo(x, y + rad);
    ctx.quadraticCurveTo(x, y, x + rad, y);
    ctx.closePath();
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
