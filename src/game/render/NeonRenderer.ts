import { BIOMES, CHARACTERS } from '../data/catalog';
import { BiomeTiles } from './BiomeTiles';
import { GlowSprites, type GlowColorKey } from './GlowSprites';
import { SpriteAtlas, type AnimFrame, type EnemySpriteKey } from './SpriteAtlas';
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
  private biomeTiles = new BiomeTiles();
  private heroTrail: Array<{ x: number; y: number; t: number }> = [];
  private lastTrailTime = -1;
  private lastPlayerFacingSign = 1;

  public attach(canvas: HTMLCanvasElement): void {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.glows.init();
    this.sprites.init();
    this.biomeTiles.init();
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

    // World camera transform (STRICTLY NO camera rotation for anti-dizziness)
    const camX = scene.camera.x - scene.camera.shakeX;
    const camY = scene.camera.y - scene.camera.shakeY;

    ctx.save();
    ctx.translate(w * 0.5, h * 0.5);
    ctx.translate(-camX, -camY);

    // =========================================================================
    // LAYER 1: Textured Biome Floor, Atmospheric Motes, Energy Fence, Hazards, Objectives, Telegraphs
    // =========================================================================
    this.biomeTiles.drawFloor(ctx, scene.biome, camX, camY, w, h, scene.time, pal);
    this.drawAmbientMotes(ctx, scene.biome, camX, camY, w, h, scene.time, vfx);
    this.drawBossFightPerimeter(ctx, scene.enemies, scene.time);
    this.drawArenaBoundary(ctx, scene.arenaRadius, pal.primary, pal.secondary, camX, camY, w, h, scene.time);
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
      }

      ctx.restore();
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
