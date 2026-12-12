/**
 * Pre-rendered 2x offscreen Canvas 2D sprite atlas for NEON REAPER.
 *
 * Replaces bare geometric primitives with expressive, dark-outlined Chibi
 * Cyber-Mecha Heroes & Cyber-Monsters (2 animation frames + pure-white
 * silhouette hit-flash variant per frame).
 *
 * Safely degrades to a no-op in headless Node / Vitest environments.
 */

import type { CharacterId, EnemyArchetypeId } from '../types';

export type HeroSpriteKey = CharacterId;

export type EnemySpriteKey =
  | EnemyArchetypeId
  | 'golden_runner'
  | 'hive_core';

export interface SpriteEntry {
  frames: [HTMLCanvasElement, HTMLCanvasElement];
  flashFrames: [HTMLCanvasElement, HTMLCanvasElement];
  logicalWidth: number;
  logicalHeight: number;
}

const SPRITE_SCALE = 2;
const OUTLINE_COLOR = '#050811';

type DrawFn = (ctx: CanvasRenderingContext2D, frame: 0 | 1) => void;

function roundRectPath(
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

function drawPolygon(
  ctx: CanvasRenderingContext2D,
  pts: Array<[number, number]>,
): void {
  if (pts.length === 0) return;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) {
    ctx.lineTo(pts[i][0], pts[i][1]);
  }
  ctx.closePath();
}

export class SpriteAtlas {
  private heroes = new Map<HeroSpriteKey, SpriteEntry>();
  private enemies = new Map<EnemySpriteKey, SpriteEntry>();
  private initialized = false;

  public init(): void {
    if (this.initialized) return;
    this.initialized = true;
    if (typeof document === 'undefined') return;

    // 3 Playable Chibi Cyber-Mecha Heroes
    this.registerHero('nightblade', 56, 56, 3.0, drawNightblade);
    this.registerHero('volt', 56, 56, 3.0, drawVolt);
    this.registerHero('aegis', 60, 58, 3.2, drawAegis);

    // Distinct Cyber-Monster Enemies
    this.registerEnemy('swarmer', 40, 40, 2.6, drawSwarmer);
    this.registerEnemy('charger', 48, 46, 2.8, drawCharger);
    this.registerEnemy('assassin', 46, 46, 2.8, drawAssassin);
    this.registerEnemy('shooter', 48, 46, 2.8, drawShooter);
    this.registerEnemy('splitter', 50, 50, 2.8, drawSplitter);
    this.registerEnemy('tank', 62, 60, 3.1, drawTankShielder);
    this.registerEnemy('mini_boss', 84, 84, 3.4, drawMiniBoss);
    this.registerEnemy('golden_runner', 56, 54, 3.0, drawGoldenRunner);
    this.registerEnemy('hive_core', 64, 64, 3.2, drawHiveCore);
    this.registerEnemy('boss', 124, 116, 3.6, drawBossOmegaNexus);
  }

  public getHero(id: HeroSpriteKey): SpriteEntry | null {
    if (!this.initialized) this.init();
    return this.heroes.get(id) ?? null;
  }

  public getEnemy(key: EnemySpriteKey | string): SpriteEntry | null {
    if (!this.initialized) this.init();
    // Friendly aliases in case callers request rusher / shielder / turret
    const normalized: EnemySpriteKey =
      key === 'rusher'
        ? 'charger'
        : key === 'shielder'
          ? 'tank'
          : key === 'turret'
            ? 'shooter'
            : (key as EnemySpriteKey);
    return this.enemies.get(normalized) ?? this.enemies.get('swarmer') ?? null;
  }

  private registerHero(
    key: HeroSpriteKey,
    logicalW: number,
    logicalH: number,
    outlinePx: number,
    drawFn: DrawFn,
  ): void {
    const entry = this.bakeEntry(logicalW, logicalH, outlinePx, drawFn);
    if (entry) this.heroes.set(key, entry);
  }

  private registerEnemy(
    key: EnemySpriteKey,
    logicalW: number,
    logicalH: number,
    outlinePx: number,
    drawFn: DrawFn,
  ): void {
    const entry = this.bakeEntry(logicalW, logicalH, outlinePx, drawFn);
    if (entry) this.enemies.set(key, entry);
  }

  /**
   * Bakes both animation frames + pure-white silhouette hit-flash frames at 2x
   * resolution, wrapping every sprite in a crisp unbroken #050811 outer border
   * so entities stand out sharply against any neon grid or combat VFX.
   */
  private bakeEntry(
    logicalW: number,
    logicalH: number,
    outlinePx: number,
    drawFn: DrawFn,
  ): SpriteEntry | null {
    try {
      const f0 = this.bakeFrame(logicalW, logicalH, outlinePx, drawFn, 0);
      const f1 = this.bakeFrame(logicalW, logicalH, outlinePx, drawFn, 1);
      if (!f0 || !f1) return null;
      return {
        frames: [f0.normal, f1.normal],
        flashFrames: [f0.flash, f1.flash],
        logicalWidth: logicalW,
        logicalHeight: logicalH,
      };
    } catch {
      return null;
    }
  }

  private bakeFrame(
    logicalW: number,
    logicalH: number,
    outlinePx: number,
    drawFn: DrawFn,
    frame: 0 | 1,
  ): { normal: HTMLCanvasElement; flash: HTMLCanvasElement } | null {
    const pxW = Math.round(logicalW * SPRITE_SCALE);
    const pxH = Math.round(logicalH * SPRITE_SCALE);

    // 1. Render crisp art layer at 2x
    const art = document.createElement('canvas');
    art.width = pxW;
    art.height = pxH;
    const artCtx = art.getContext('2d');
    if (!artCtx) return null;

    artCtx.save();
    artCtx.scale(SPRITE_SCALE, SPRITE_SCALE);
    artCtx.translate(logicalW * 0.5, logicalH * 0.5);
    artCtx.lineJoin = 'round';
    artCtx.lineCap = 'round';
    drawFn(artCtx, frame);
    artCtx.restore();

    // 2. Create solid dark silhouette mask for outer outline
    const darkMask = document.createElement('canvas');
    darkMask.width = pxW;
    darkMask.height = pxH;
    const darkCtx = darkMask.getContext('2d');
    if (!darkCtx) return null;
    darkCtx.drawImage(art, 0, 0);
    darkCtx.globalCompositeOperation = 'source-in';
    darkCtx.fillStyle = OUTLINE_COLOR;
    darkCtx.fillRect(0, 0, pxW, pxH);

    // 3. Composite final normal sprite: dark outline halo + crisp art on top
    const normal = document.createElement('canvas');
    normal.width = pxW;
    normal.height = pxH;
    const normCtx = normal.getContext('2d');
    if (!normCtx) return null;

    const r = outlinePx * SPRITE_SCALE;
    const steps = 16;
    for (let i = 0; i < steps; i++) {
      const ang = (i / steps) * Math.PI * 2;
      normCtx.drawImage(darkMask, Math.cos(ang) * r, Math.sin(ang) * r);
    }
    // Inner seal pass to avoid gaps at sharp corners
    const rInner = r * 0.55;
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2;
      normCtx.drawImage(darkMask, Math.cos(ang) * rInner, Math.sin(ang) * rInner);
    }
    normCtx.drawImage(art, 0, 0);

    // 4. Create pure-white silhouette hit-flash variant (matches outlined shape)
    const flash = document.createElement('canvas');
    flash.width = pxW;
    flash.height = pxH;
    const flashCtx = flash.getContext('2d');
    if (!flashCtx) return null;
    flashCtx.drawImage(normal, 0, 0);
    flashCtx.globalCompositeOperation = 'source-in';
    flashCtx.fillStyle = '#ffffff';
    flashCtx.fillRect(0, 0, pxW, pxH);

    return { normal, flash };
  }
}

// ============================================================================
// HERO SPRITES (Facing RIGHT by default; NeonRenderer flips horizontally when left)
// ============================================================================

/**
 * NIGHTBLADE: Sleek cyber-ninja mech
 * - Dark charcoal/navy armor, bright cyan glowing anime visor
 * - Dual energy scarf/cape ribbon fluttering in 2 frames
 * - Twin katana hilts angled behind back & compact jetpack thrusters
 */
function drawNightblade(ctx: CanvasRenderingContext2D, frame: 0 | 1): void {
  const bob = frame === 0 ? -0.8 : 0.9;
  const scarfWave = frame === 0 ? -3.2 : 2.8;
  const legSwing = frame === 0 ? 2.8 : -2.6;

  // Dual flowing neon energy scarf/cape ribbon behind character
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(-4, -2 + bob);
  ctx.quadraticCurveTo(-15, -7 + scarfWave, -23, -2 + scarfWave * 1.1);
  ctx.lineTo(-19, 3 + scarfWave * 0.8);
  ctx.quadraticCurveTo(-11, 0 + bob, -3, 3 + bob);
  ctx.closePath();
  ctx.fillStyle = '#ff2e7a';
  ctx.fill();
  ctx.strokeStyle = '#050811';
  ctx.lineWidth = 1.4;
  ctx.stroke();

  // Secondary lower cyan scarf ribbon
  ctx.beginPath();
  ctx.moveTo(-4, 1 + bob);
  ctx.quadraticCurveTo(-13, 6 - scarfWave * 0.6, -21, 9 - scarfWave * 0.7);
  ctx.lineTo(-17, 12 - scarfWave * 0.5);
  ctx.quadraticCurveTo(-10, 8 + bob, -3, 5 + bob);
  ctx.closePath();
  ctx.fillStyle = '#00f0ff';
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  // Compact jetpack thruster pack + thruster flame
  roundRectPath(ctx, -12, -3 + bob, 7, 11, 2.5);
  ctx.fillStyle = '#1e2942';
  ctx.fill();
  ctx.strokeStyle = '#050811';
  ctx.lineWidth = 1.4;
  ctx.stroke();
  // Thruster glow nozzle
  ctx.fillStyle = frame === 0 ? '#00f0ff' : '#76e4ff';
  drawPolygon(ctx, [
    [-11, 8 + bob],
    [-7, 8 + bob],
    [-9.5, 13.5 + (frame === 0 ? 2 : 0)],
  ]);
  ctx.fill();

  // Twin katana hilts angled behind shoulders
  ctx.save();
  ctx.strokeStyle = '#050811';
  ctx.lineWidth = 3.6;
  ctx.beginPath();
  ctx.moveTo(-5, -8 + bob);
  ctx.lineTo(-15, -18 + bob);
  ctx.moveTo(-2, -9 + bob);
  ctx.lineTo(-9, -20 + bob);
  ctx.stroke();
  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 1.8;
  ctx.stroke();
  // Glowing crimson tsuba guards
  ctx.fillStyle = '#ff2e7a';
  ctx.fillRect(-13, -16 + bob, 4, 2.2);
  ctx.fillRect(-8, -18 + bob, 4, 2.2);
  ctx.restore();

  // Chibi cyber boots (stride cycle)
  ctx.fillStyle = '#162038';
  ctx.strokeStyle = '#050811';
  ctx.lineWidth = 1.4;
  roundRectPath(ctx, -6 - legSwing * 0.5, 11, 6, 7.5, 2.5);
  ctx.fill();
  ctx.stroke();
  roundRectPath(ctx, 1 + legSwing * 0.5, 11, 6, 7.5, 2.5);
  ctx.fill();
  ctx.stroke();
  // Cyan toe accents
  ctx.fillStyle = '#00f0ff';
  ctx.fillRect(-2.5 - legSwing * 0.5, 16, 2.5, 1.8);
  ctx.fillRect(4.5 + legSwing * 0.5, 16, 2.5, 1.8);

  // Armored ninja torso
  roundRectPath(ctx, -7, 0 + bob, 14, 12, 4);
  const torsoGrad = ctx.createLinearGradient(0, 0, 0, 12);
  torsoGrad.addColorStop(0, '#233152');
  torsoGrad.addColorStop(1, '#10172b');
  ctx.fillStyle = torsoGrad;
  ctx.fill();
  ctx.strokeStyle = '#050811';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Chest V-trim & cyan core diamond
  ctx.strokeStyle = '#ff2e7a';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(-5, 2 + bob);
  ctx.lineTo(1, 6.5 + bob);
  ctx.lineTo(6, 2 + bob);
  ctx.stroke();
  ctx.fillStyle = '#00f0ff';
  drawPolygon(ctx, [
    [1, 4.5 + bob],
    [3.2, 6.8 + bob],
    [1, 9 + bob],
    [-1.2, 6.8 + bob],
  ]);
  ctx.fill();

  // Forward energy katana arm
  ctx.save();
  ctx.translate(6, 5 + bob);
  ctx.rotate(frame === 0 ? -0.18 : 0.08);
  roundRectPath(ctx, -2, -2.5, 7, 5, 2);
  ctx.fillStyle = '#253456';
  ctx.fill();
  ctx.strokeStyle = '#050811';
  ctx.lineWidth = 1.3;
  ctx.stroke();
  // Mini glowing katana blade tip
  drawPolygon(ctx, [
    [4, -1.6],
    [14, -4.2],
    [12, 0.5],
    [4, 1.2],
  ]);
  ctx.fillStyle = '#00f0ff';
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 0.8;
  ctx.stroke();
  ctx.restore();

  // Chibi Cyber-Ninja Helmet (large expressive head)
  const headGrad = ctx.createLinearGradient(-10, -17 + bob, 10, 1 + bob);
  headGrad.addColorStop(0, '#334670');
  headGrad.addColorStop(0.55, '#192440');
  headGrad.addColorStop(1, '#0d1426');
  roundRectPath(ctx, -10, -16 + bob, 20, 17, 7);
  ctx.fillStyle = headGrad;
  ctx.fill();
  ctx.strokeStyle = '#050811';
  ctx.lineWidth = 1.6;
  ctx.stroke();

  // Swept cyber ear-fins / crest
  drawPolygon(ctx, [
    [-7, -14 + bob],
    [-13, -19 + bob],
    [-4, -16 + bob],
  ]);
  ctx.fillStyle = '#ff2e7a';
  ctx.fill();
  ctx.strokeStyle = '#050811';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // Helmet top highlight
  ctx.strokeStyle = 'rgba(180, 225, 255, 0.45)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(-5, -14 + bob);
  ctx.lineTo(4, -14 + bob);
  ctx.stroke();

  // Dark visor housing
  roundRectPath(ctx, -2, -11.5 + bob, 12, 8.5, 3);
  ctx.fillStyle = '#060a14';
  ctx.fill();

  // Bright cyan glowing anime visor slit
  drawPolygon(ctx, [
    [-0.5, -9.8 + bob],
    [9.2, -10.5 + bob],
    [8.2, -4.6 + bob],
    [0.5, -5.2 + bob],
  ]);
  ctx.fillStyle = '#00f0ff';
  ctx.fill();

  // Crisp white eye gleam
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(4.5, -9.2 + bob, 3.4, 2.2);
  ctx.fillRect(1.2, -8.4 + bob, 1.8, 1.5);
}

/**
 * VOLT: Cyber tech-mage
 * - Deep indigo armor, bright electric-gold goggles/visor
 * - Twin hovering Tesla shoulder coils crackling with cyan arcs
 * - Glowing plasma chest core & hover jets
 */
function drawVolt(ctx: CanvasRenderingContext2D, frame: 0 | 1): void {
  const hover = frame === 0 ? -1.4 : 1.2;
  const coilBob = frame === 0 ? 1.5 : -1.5;

  // Back hovering Tesla shoulder coil
  drawTeslaCoil(ctx, -14, -7 + coilBob, frame, true);

  // Hovering cyber-mage coat tails / thruster skirt
  drawPolygon(ctx, [
    [-9, 3 + hover],
    [9, 3 + hover],
    [11, 14 + hover],
    [4, 12 + hover],
    [0, 15.5 + hover],
    [-4, 12 + hover],
    [-11, 14 + hover],
  ]);
  const coatGrad = ctx.createLinearGradient(0, 2, 0, 15);
  coatGrad.addColorStop(0, '#312e81');
  coatGrad.addColorStop(1, '#1e1b4b');
  ctx.fillStyle = coatGrad;
  ctx.fill();
  ctx.strokeStyle = '#050811';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Electric hover jets underneath
  ctx.fillStyle = frame === 0 ? '#00f0ff' : '#ffe600';
  ctx.beginPath();
  ctx.arc(-4.5, 16.5 + hover, frame === 0 ? 2.8 : 2.1, 0, Math.PI * 2);
  ctx.arc(4.5, 16.5 + hover, frame === 0 ? 2.1 : 2.8, 0, Math.PI * 2);
  ctx.fill();

  // Indigo torso armor
  roundRectPath(ctx, -7.5, -1 + hover, 15, 12, 4);
  ctx.fillStyle = '#28256b';
  ctx.fill();
  ctx.strokeStyle = '#050811';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Glowing chest plasma core
  ctx.fillStyle = '#00f0ff';
  ctx.beginPath();
  ctx.arc(1.5, 5 + hover, 3.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(1.5, 5 + hover, 1.6, 0, Math.PI * 2);
  ctx.fill();

  // Hooded Tech-Mage Chibi Head
  const headGrad = ctx.createLinearGradient(-10, -18 + hover, 10, 0 + hover);
  headGrad.addColorStop(0, '#4338ca');
  headGrad.addColorStop(0.6, '#272364');
  headGrad.addColorStop(1, '#151238');
  roundRectPath(ctx, -10.5, -17 + hover, 21, 17, 8);
  ctx.fillStyle = headGrad;
  ctx.fill();
  ctx.strokeStyle = '#050811';
  ctx.lineWidth = 1.6;
  ctx.stroke();

  // Lightning antenna horn on crown
  drawPolygon(ctx, [
    [-2, -16.5 + hover],
    [2, -23 + hover],
    [1, -18.5 + hover],
    [4.5, -20.5 + hover],
    [1.5, -15.5 + hover],
  ]);
  ctx.fillStyle = '#ffe600';
  ctx.fill();
  ctx.strokeStyle = '#050811';
  ctx.lineWidth = 1.1;
  ctx.stroke();

  // Dark face cavity under hood
  roundRectPath(ctx, -2, -12 + hover, 12, 9.5, 3.5);
  ctx.fillStyle = '#07091a';
  ctx.fill();

  // Bright electric-gold cyber goggles (2 expressive glowing lenses!)
  ctx.fillStyle = '#ffe600';
  ctx.strokeStyle = '#050811';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.arc(1.5, -7.2 + hover, 3.2, 0, Math.PI * 2);
  ctx.arc(7.6, -7.2 + hover, 3.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // White lens sparkles
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(2.3, -8.2 + hover, 1.2, 0, Math.PI * 2);
  ctx.arc(8.4, -8.2 + hover, 1.2, 0, Math.PI * 2);
  ctx.fill();

  // Front hovering Tesla shoulder coil
  drawTeslaCoil(ctx, 13.5, -3 - coilBob, frame, false);

  // Subtle electric arc linking front coil to hand
  ctx.strokeStyle = frame === 0 ? '#00f0ff' : '#ffe600';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(8, 3 + hover);
  ctx.lineTo(11, 1 + (frame === 0 ? -1 : 1));
  ctx.lineTo(13.5, -1 - coilBob);
  ctx.stroke();
}

function drawTeslaCoil(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  frame: 0 | 1,
  isBack: boolean,
): void {
  ctx.save();
  ctx.translate(x, y);
  // Metal coil stem
  roundRectPath(ctx, -3, -2, 6, 9, 2);
  ctx.fillStyle = isBack ? '#334155' : '#475569';
  ctx.fill();
  ctx.strokeStyle = '#050811';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // Copper/gold rings
  ctx.strokeStyle = '#ffe600';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(-2.5, 1.2);
  ctx.lineTo(2.5, 1.2);
  ctx.moveTo(-2.5, 4.2);
  ctx.lineTo(2.5, 4.2);
  ctx.stroke();

  // Glowing cyan Tesla orb on top
  ctx.fillStyle = frame === 0 ? '#00f0ff' : '#b8ffff';
  ctx.beginPath();
  ctx.arc(0, -4, 3.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#050811';
  ctx.lineWidth = 1.1;
  ctx.stroke();
  ctx.restore();
}

/**
 * AEGIS: Heavy juggernaut mech
 * - Crimson & gunmetal broad shoulder pauldrons
 * - Glowing amber T-visor helm
 * - Twin shoulder missile pods & heavy booster pack
 */
function drawAegis(ctx: CanvasRenderingContext2D, frame: 0 | 1): void {
  const stomp = frame === 0 ? -0.6 : 1.0;
  const leg = frame === 0 ? 2.2 : -2.2;

  // Heavy back booster pack + twin orange exhausts
  roundRectPath(ctx, -16, -5 + stomp, 8, 15, 2.5);
  ctx.fillStyle = '#334155';
  ctx.fill();
  ctx.strokeStyle = '#050811';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = frame === 0 ? '#ff8a1e' : '#ffe082';
  drawPolygon(ctx, [
    [-15, 10 + stomp],
    [-10, 10 + stomp],
    [-12.5, 16.5 + (frame === 0 ? 1.5 : 0)],
  ]);
  ctx.fill();

  // Twin shoulder missile pods protruding above pauldrons
  roundRectPath(ctx, -13, -18 + stomp, 8, 8, 2);
  ctx.fillStyle = '#475569';
  ctx.fill();
  ctx.strokeStyle = '#050811';
  ctx.lineWidth = 1.4;
  ctx.stroke();
  // Red/amber missile tips
  ctx.fillStyle = '#ff3d00';
  ctx.beginPath();
  ctx.arc(-10.5, -14.5 + stomp, 1.5, 0, Math.PI * 2);
  ctx.arc(-7.2, -14.5 + stomp, 1.5, 0, Math.PI * 2);
  ctx.fill();

  // Heavy armored legs
  ctx.fillStyle = '#1e293b';
  ctx.strokeStyle = '#050811';
  ctx.lineWidth = 1.5;
  roundRectPath(ctx, -9 - leg * 0.4, 10, 7.5, 9, 2.5);
  ctx.fill();
  ctx.stroke();
  roundRectPath(ctx, 2 + leg * 0.4, 10, 7.5, 9, 2.5);
  ctx.fill();
  ctx.stroke();
  // Crimson knee guards
  ctx.fillStyle = '#dc2626';
  ctx.fillRect(-7.5 - leg * 0.4, 11.5, 4.5, 3);
  ctx.fillRect(3.5 + leg * 0.4, 11.5, 4.5, 3);

  // Bulky armored torso
  roundRectPath(ctx, -10, -2 + stomp, 20, 14, 4);
  const bodyGrad = ctx.createLinearGradient(0, -2, 0, 12);
  bodyGrad.addColorStop(0, '#b91c1c');
  bodyGrad.addColorStop(1, '#58121b');
  ctx.fillStyle = bodyGrad;
  ctx.fill();
  ctx.strokeStyle = '#050811';
  ctx.lineWidth = 1.6;
  ctx.stroke();

  // Chest reactor furnace grill
  roundRectPath(ctx, -3, 2 + stomp, 8, 6, 1.5);
  ctx.fillStyle = '#0f172a';
  ctx.fill();
  ctx.fillStyle = '#ffab00';
  ctx.fillRect(-1.5, 3.4 + stomp, 5, 3.2);

  // Broad rear crimson/steel shoulder pauldron
  roundRectPath(ctx, -15, -7 + stomp, 10, 11, 4);
  ctx.fillStyle = '#991b1b';
  ctx.fill();
  ctx.strokeStyle = '#050811';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = '#ffab00';
  ctx.fillRect(-13.5, -4 + stomp, 5, 2);

  // Heavy chibi helmet
  const helmGrad = ctx.createLinearGradient(-8, -17 + stomp, 9, -2 + stomp);
  helmGrad.addColorStop(0, '#64748b');
  helmGrad.addColorStop(0.5, '#334155');
  helmGrad.addColorStop(1, '#1e293b');
  roundRectPath(ctx, -9, -16 + stomp, 18, 15, 5);
  ctx.fillStyle = helmGrad;
  ctx.fill();
  ctx.strokeStyle = '#050811';
  ctx.lineWidth = 1.6;
  ctx.stroke();

  // Crimson forehead crest
  drawPolygon(ctx, [
    [-4, -16 + stomp],
    [5, -16 + stomp],
    [3, -12 + stomp],
    [-2, -12 + stomp],
  ]);
  ctx.fillStyle = '#ef4444';
  ctx.fill();

  // Glowing amber T-visor
  ctx.fillStyle = '#050811';
  roundRectPath(ctx, -1, -11.5 + stomp, 10, 8.5, 2);
  ctx.fill();
  ctx.fillStyle = '#ffab00';
  // Horizontal brow bar
  ctx.fillRect(0.2, -10.3 + stomp, 8.2, 2.8);
  // Vertical T-stem
  ctx.fillRect(3.4, -7.8 + stomp, 2.4, 4.2);
  // Hot white highlight
  ctx.fillStyle = '#fffbeb';
  ctx.fillRect(4.5, -10 + stomp, 3.2, 1.4);

  // Front broad pauldron & heavy plasma cannon gauntlet
  roundRectPath(ctx, 6, -5 + stomp, 10, 10, 3.5);
  ctx.fillStyle = '#dc2626';
  ctx.fill();
  ctx.strokeStyle = '#050811';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Underslung heavy cannon barrel
  roundRectPath(ctx, 8, 3 + stomp, 12, 6, 2);
  ctx.fillStyle = '#475569';
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#ff8a1e';
  ctx.fillRect(17, 4.2 + stomp, 2.6, 3.6);
}

// ============================================================================
// ENEMY SPRITES (All facing RIGHT by default; NeonRenderer flips when moving left)
// ============================================================================

/**
 * SWARMER: Scuttling 6-legged cyber-beetle/mite with segmented carapace, pincers, glowing eyes
 */
function drawSwarmer(ctx: CanvasRenderingContext2D, frame: 0 | 1): void {
  const legA = frame === 0 ? 2.5 : -2.5;
  const legB = -legA;

  // 6 scuttling cyber legs
  ctx.strokeStyle = '#ff2e7a';
  ctx.lineWidth = 2.2;
  const legs: Array<[number, number, number, number]> = [
    [-6, -6, -12, -12 + legA],
    [0, -7, -1, -14 + legB],
    [6, -6, 10, -12 + legA],
    [-6, 6, -12, 12 + legB],
    [0, 7, -1, 14 + legA],
    [6, 6, 10, 12 + legB],
  ];
  for (const [x1, y1, x2, y2] of legs) {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }

  // Front cyber mandibles / pincers
  ctx.strokeStyle = '#ff9ec4';
  ctx.lineWidth = 2.4;
  const pinch = frame === 0 ? 1.2 : -1.2;
  ctx.beginPath();
  ctx.moveTo(9, -4);
  ctx.quadraticCurveTo(14, -7 + pinch, 15.5, -2.5 + pinch);
  ctx.moveTo(9, 4);
  ctx.quadraticCurveTo(14, 7 - pinch, 15.5, 2.5 - pinch);
  ctx.stroke();

  // Segmented dark carapace abdomen & thorax
  const bodyGrad = ctx.createRadialGradient(2, -2, 2, 0, 0, 12);
  bodyGrad.addColorStop(0, '#5a1238');
  bodyGrad.addColorStop(0.6, '#2a0b22');
  bodyGrad.addColorStop(1, '#120616');
  ctx.fillStyle = bodyGrad;
  ctx.beginPath();
  ctx.ellipse(-1, 0, 11, 8.5, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#050811';
  ctx.lineWidth = 1.4;
  ctx.stroke();

  // Glowing neon carapace ribs
  ctx.strokeStyle = '#ff2e7a';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(-4.5, 0, 6.2, -0.9, 0.9);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(-0.5, 0, 6.5, -0.9, 0.9);
  ctx.stroke();

  // Twin bright glowing neon beetle eyes
  ctx.fillStyle = '#ffea00';
  ctx.beginPath();
  ctx.arc(6.8, -3.2, 2.3, 0, Math.PI * 2);
  ctx.arc(6.8, 3.2, 2.3, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(7.4, -3.6, 0.9, 0, Math.PI * 2);
  ctx.arc(7.4, 2.8, 0.9, 0, Math.PI * 2);
  ctx.fill();
}

/**
 * CHARGER (Rusher): Sleek crouched cyber-hound/hunter with predatory visor eye & swept blade fins
 */
function drawCharger(ctx: CanvasRenderingContext2D, frame: 0 | 1): void {
  const stride = frame === 0 ? 3.5 : -3.2;
  const crouch = frame === 0 ? -1 : 1.2;

  // Back & front lunging mechanical legs
  ctx.fillStyle = '#291512';
  ctx.strokeStyle = '#050811';
  ctx.lineWidth = 1.4;
  drawPolygon(ctx, [
    [-11, 4 + crouch],
    [-17 - stride * 0.5, 13],
    [-11 - stride * 0.5, 13],
    [-6, 6 + crouch],
  ]);
  ctx.fill();
  ctx.stroke();

  drawPolygon(ctx, [
    [5, 4 + crouch],
    [13 + stride * 0.5, 13],
    [7 + stride * 0.5, 13],
    [1, 6 + crouch],
  ]);
  ctx.fill();
  ctx.stroke();

  // Swept orange blade dorsal fins
  drawPolygon(ctx, [
    [-6, -6 + crouch],
    [-18, -14 + crouch],
    [-12, -2 + crouch],
  ]);
  ctx.fillStyle = '#ff6d00';
  ctx.fill();
  ctx.strokeStyle = '#050811';
  ctx.lineWidth = 1.3;
  ctx.stroke();

  drawPolygon(ctx, [
    [1, -7 + crouch],
    [-9, -15 + crouch],
    [-4, -4 + crouch],
  ]);
  ctx.fillStyle = '#ffab00';
  ctx.fill();
  ctx.stroke();

  // Sleek crouched cyber-hound body
  const grad = ctx.createLinearGradient(-12, -8, 14, 8);
  grad.addColorStop(0, '#4a1b10');
  grad.addColorStop(0.55, '#2b100b');
  grad.addColorStop(1, '#16080a');
  drawPolygon(ctx, [
    [-14, 1 + crouch],
    [-7, -7 + crouch],
    [8, -7 + crouch],
    [17, -1 + crouch],
    [12, 6 + crouch],
    [-9, 6 + crouch],
  ]);
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.strokeStyle = '#050811';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Orange armored energy stripe
  ctx.strokeStyle = '#ff6d00';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-10, 0 + crouch);
  ctx.lineTo(4, -2 + crouch);
  ctx.stroke();

  // Predatory glowing visor eye + sharp cyber fangs
  drawPolygon(ctx, [
    [6, -4.5 + crouch],
    [14.5, -2 + crouch],
    [9, 0.5 + crouch],
  ]);
  ctx.fillStyle = '#ffe082';
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(10.5, -3.2 + crouch, 2.5, 1.4);

  // Fangs under snout
  ctx.fillStyle = '#ffab00';
  drawPolygon(ctx, [
    [10, 3 + crouch],
    [13, 7 + crouch],
    [14.5, 2.5 + crouch],
  ]);
  ctx.fill();
}

/**
 * ASSASSIN: Agile cyber-mantis phantom hunter with glowing teal crescent visor & swept cryo blade arms
 */
function drawAssassin(ctx: CanvasRenderingContext2D, frame: 0 | 1): void {
  const flutter = frame === 0 ? -2.2 : 2.2;

  // Translucent neon cryo-blade wings/fins
  drawPolygon(ctx, [
    [-2, -4],
    [-16, -15 + flutter * 0.5],
    [-11, -1],
  ]);
  ctx.fillStyle = '#0ea5a0';
  ctx.fill();
  ctx.strokeStyle = '#050811';
  ctx.lineWidth = 1.3;
  ctx.stroke();

  // Agile lower mantis legs
  ctx.strokeStyle = '#38f9d7';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-4, 6);
  ctx.lineTo(-10, 14 + flutter * 0.4);
  ctx.moveTo(2, 6);
  ctx.lineTo(-2, 14 - flutter * 0.4);
  ctx.stroke();

  // Sleek dark obsidian phantom torso & head
  drawPolygon(ctx, [
    [-10, 0],
    [-3, -10],
    [9, -7],
    [13, 1],
    [5, 8],
    [-7, 6],
  ]);
  const grad = ctx.createLinearGradient(-8, -10, 12, 8);
  grad.addColorStop(0, '#133a47');
  grad.addColorStop(1, '#091924');
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.strokeStyle = '#050811';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Twin swept glowing cryo-mantis scythe blades
  ctx.save();
  ctx.translate(4, 2);
  ctx.rotate(frame === 0 ? -0.15 : 0.18);
  drawPolygon(ctx, [
    [0, -2],
    [13, -7],
    [16, -2],
    [7, 3],
  ]);
  ctx.fillStyle = '#38f9d7';
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 0.9;
  ctx.stroke();
  ctx.restore();

  // Sharp glowing mint crescent visor eye
  drawPolygon(ctx, [
    [2, -6],
    [11, -4.5],
    [9.5, -1],
    [3.5, -2.5],
  ]);
  ctx.fillStyle = '#38f9d7';
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(6.5, -4.6, 2.8, 1.6);
}

/**
 * SHOOTER (Turret): Mechanical hornet/eye-drone with twin side rotors, red targeting lens eye, underslung cannon
 */
function drawShooter(ctx: CanvasRenderingContext2D, frame: 0 | 1): void {
  const hover = frame === 0 ? -1.4 : 1.4;
  const rotorW = frame === 0 ? 8 : 3.5;

  // Twin hovering side thruster pods + spinning rotor blur
  for (const side of [-1, 1]) {
    const ry = side * 12 + hover * 0.5;
    // Strut
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(-2, side * 5 + hover);
    ctx.lineTo(-4, ry);
    ctx.stroke();

    // Rotor pod
    roundRectPath(ctx, -9, ry - 3, 10, 6, 2.5);
    ctx.fillStyle = '#1e293b';
    ctx.fill();
    ctx.strokeStyle = '#050811';
    ctx.lineWidth = 1.3;
    ctx.stroke();

    // Spinning cyan rotor blade
    ctx.fillStyle = '#00e5ff';
    ctx.fillRect(-4 - rotorW * 0.5, ry - 4.8, rotorW, 2);
  }

  // Underslung pulse cannon barrel
  roundRectPath(ctx, 2, 5 + hover, 14, 5.5, 2);
  ctx.fillStyle = '#334155';
  ctx.fill();
  ctx.strokeStyle = '#050811';
  ctx.lineWidth = 1.3;
  ctx.stroke();
  ctx.fillStyle = '#00e5ff';
  ctx.fillRect(13.5, 6.2 + hover, 3, 3.2);

  // Armored spherical eye-drone chassis
  const hullGrad = ctx.createRadialGradient(-2, -3 + hover, 2, 0, hover, 12);
  hullGrad.addColorStop(0, '#1e4263');
  hullGrad.addColorStop(0.65, '#10233a');
  hullGrad.addColorStop(1, '#081221');
  ctx.fillStyle = hullGrad;
  ctx.beginPath();
  ctx.arc(0, hover, 11, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#050811';
  ctx.lineWidth = 1.6;
  ctx.stroke();

  // Cyan armor trim arc
  ctx.strokeStyle = '#00e5ff';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.arc(0, hover, 8.6, Math.PI * 0.65, Math.PI * 1.35);
  ctx.stroke();

  // Menacing red targeting lens eye
  ctx.fillStyle = '#050811';
  ctx.beginPath();
  ctx.arc(4.5, -0.5 + hover, 5.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ff1744';
  ctx.beginPath();
  ctx.arc(5.2, -0.5 + hover, 3.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffe082';
  ctx.beginPath();
  ctx.arc(6.0, -1.2 + hover, 1.5, 0, Math.PI * 2);
  ctx.fill();
}

/**
 * SPLITTER: Translucent pulsing bio-cyber plasma slime with cute/menacing twin glowing eyes/nuclei & wiggling tendrils
 */
function drawSplitter(ctx: CanvasRenderingContext2D, frame: 0 | 1): void {
  const sx = frame === 0 ? 1.07 : 0.94;
  const sy = frame === 0 ? 0.93 : 1.07;

  ctx.save();
  ctx.scale(sx, sy);

  // Wiggling bottom bio-plasma tendrils
  const w = frame === 0 ? 2.5 : -2.5;
  ctx.fillStyle = '#7e22ce';
  ctx.strokeStyle = '#050811';
  ctx.lineWidth = 1.3;
  for (let i = -1; i <= 1; i++) {
    ctx.beginPath();
    ctx.moveTo(i * 6 - 3, 9);
    ctx.quadraticCurveTo(i * 7 + w, 15, i * 6 + w * 0.6, 18);
    ctx.quadraticCurveTo(i * 6 + 3, 14, i * 6 + 3, 9);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  // Main domed bio-cyber slime blob
  const slimeGrad = ctx.createRadialGradient(-3, -5, 2, 0, 1, 16);
  slimeGrad.addColorStop(0, '#c084fc');
  slimeGrad.addColorStop(0.5, '#7e22ce');
  slimeGrad.addColorStop(1, '#3b0764');
  ctx.beginPath();
  ctx.moveTo(-14, 8);
  ctx.quadraticCurveTo(-16, -9, -4, -14);
  ctx.quadraticCurveTo(8, -16, 14, -4);
  ctx.quadraticCurveTo(16, 9, 10, 12);
  ctx.quadraticCurveTo(0, 14, -10, 12);
  ctx.quadraticCurveTo(-14, 11, -14, 8);
  ctx.closePath();
  ctx.fillStyle = slimeGrad;
  ctx.fill();
  ctx.strokeStyle = '#050811';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Inner floating cyber circuit bubbles
  ctx.fillStyle = 'rgba(243, 209, 255, 0.35)';
  ctx.beginPath();
  ctx.arc(-7, -5, 2.8, 0, Math.PI * 2);
  ctx.arc(-4, 5, 2.0, 0, Math.PI * 2);
  ctx.fill();

  // Twin glowing nuclei / expressive menacing eyes
  ctx.fillStyle = '#090414';
  ctx.beginPath();
  ctx.ellipse(0.5, -1, 3.6, 4.2, 0, 0, Math.PI * 2);
  ctx.ellipse(8.2, -1, 3.3, 4.0, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#f0abfc';
  ctx.beginPath();
  ctx.arc(1.2, -1, 2.2, 0, Math.PI * 2);
  ctx.arc(8.6, -1, 2.0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(1.8, -1.8, 1.0, 0, Math.PI * 2);
  ctx.arc(9.2, -1.8, 0.9, 0, Math.PI * 2);
  ctx.fill();

  // Cute/sinister zig-zag energy grin
  ctx.strokeStyle = '#e879f9';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(0, 5.5);
  ctx.lineTo(3, 7);
  ctx.lineTo(5.5, 5.5);
  ctx.lineTo(8.5, 7);
  ctx.stroke();

  ctx.restore();
}

/**
 * TANK (Shielder): Armored riot-bot humanoid with helmet visor, curved front energy shield & power baton/arm
 */
function drawTankShielder(ctx: CanvasRenderingContext2D, frame: 0 | 1): void {
  const march = frame === 0 ? -0.8 : 0.9;
  const leg = frame === 0 ? 2.5 : -2.5;

  // Heavy armored boots
  ctx.fillStyle = '#1f2937';
  ctx.strokeStyle = '#050811';
  ctx.lineWidth = 1.5;
  roundRectPath(ctx, -11 - leg * 0.4, 12, 8, 9.5, 2.5);
  ctx.fill();
  ctx.stroke();
  roundRectPath(ctx, 1 + leg * 0.4, 12, 8, 9.5, 2.5);
  ctx.fill();
  ctx.stroke();

  // Broad armored riot torso
  roundRectPath(ctx, -13, -5 + march, 22, 19, 5);
  const bodyGrad = ctx.createLinearGradient(-12, -5, 8, 14);
  bodyGrad.addColorStop(0, '#7f1d1d');
  bodyGrad.addColorStop(0.6, '#3f1522');
  bodyGrad.addColorStop(1, '#1b0d17');
  ctx.fillStyle = bodyGrad;
  ctx.fill();
  ctx.strokeStyle = '#050811';
  ctx.lineWidth = 1.6;
  ctx.stroke();

  // Rear heavy shoulder plate & stun baton raised behind
  roundRectPath(ctx, -16, -9 + march, 9, 10, 3);
  ctx.fillStyle = '#475569';
  ctx.fill();
  ctx.stroke();

  // Helmeted riot head
  roundRectPath(ctx, -10, -19 + march, 18, 15, 5);
  ctx.fillStyle = '#334155';
  ctx.fill();
  ctx.stroke();

  // Crimson angry visor
  roundRectPath(ctx, -2, -14 + march, 10, 5.5, 2);
  ctx.fillStyle = '#050811';
  ctx.fill();
  ctx.fillStyle = '#ff3d57';
  ctx.fillRect(-0.5, -12.6 + march, 7.6, 2.8);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(4, -12.3 + march, 2.2, 1.4);

  // Curved front energy riot-shield (distinctive silhouette!)
  ctx.save();
  ctx.translate(14, 1 + march);
  // Shield metallic spine
  drawPolygon(ctx, [
    [-2, -16],
    [4, -13],
    [6, 0],
    [4, 13],
    [-2, 16],
    [-5, 11],
    [-3, 0],
    [-5, -11],
  ]);
  const shieldGrad = ctx.createLinearGradient(-4, -16, 6, 16);
  shieldGrad.addColorStop(0, '#ff3d57');
  shieldGrad.addColorStop(0.5, '#ff8fa3');
  shieldGrad.addColorStop(1, '#be123c');
  ctx.fillStyle = shieldGrad;
  ctx.fill();
  ctx.strokeStyle = '#050811';
  ctx.lineWidth = 1.6;
  ctx.stroke();

  // Bright energy shield viewport bar
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0.5, -7, 2.6, 14);
  ctx.restore();
}

/**
 * MINI-BOSS: Towering horned siege-mech juggernaut with spiked pauldrons, chest furnace, angry visor, heavy gauntlets
 */
function drawMiniBoss(ctx: CanvasRenderingContext2D, frame: 0 | 1): void {
  const stomp = frame === 0 ? -1.2 : 1.4;
  const armPump = frame === 0 ? -2.2 : 2.2;

  // Massive stomping legs
  ctx.fillStyle = '#1e1b2e';
  ctx.strokeStyle = '#050811';
  ctx.lineWidth = 1.8;
  roundRectPath(ctx, -18, 16 - stomp * 0.5, 13, 14, 3);
  ctx.fill();
  ctx.stroke();
  roundRectPath(ctx, 5, 16 + stomp * 0.5, 13, 14, 3);
  ctx.fill();
  ctx.stroke();
  // Gold shin plates
  ctx.fillStyle = '#eab308';
  ctx.fillRect(-15, 20 - stomp * 0.5, 7, 5);
  ctx.fillRect(8, 20 + stomp * 0.5, 7, 5);

  // Heavy siege chassis
  const torsoGrad = ctx.createLinearGradient(0, -14, 0, 20);
  torsoGrad.addColorStop(0, '#4c1d3d');
  torsoGrad.addColorStop(0.55, '#271229');
  torsoGrad.addColorStop(1, '#120818');
  roundRectPath(ctx, -18, -10 + stomp, 36, 29, 7);
  ctx.fillStyle = torsoGrad;
  ctx.fill();
  ctx.strokeStyle = '#050811';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Glowing chest plasma furnace
  roundRectPath(ctx, -9, -1 + stomp, 18, 13, 4);
  ctx.fillStyle = '#0a0714';
  ctx.fill();
  const furnaceGrad = ctx.createRadialGradient(0, 5 + stomp, 1, 0, 5 + stomp, 8);
  furnaceGrad.addColorStop(0, '#ffffff');
  furnaceGrad.addColorStop(0.45, '#ffea00');
  furnaceGrad.addColorStop(1, '#ff3d00');
  ctx.fillStyle = furnaceGrad;
  ctx.beginPath();
  ctx.arc(0, 5.5 + stomp, 6.2, 0, Math.PI * 2);
  ctx.fill();
  // Furnace grate bars
  ctx.strokeStyle = '#050811';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(-6, 5.5 + stomp);
  ctx.lineTo(6, 5.5 + stomp);
  ctx.moveTo(0, -0.5 + stomp);
  ctx.lineTo(0, 11.5 + stomp);
  ctx.stroke();

  // Spiked massive shoulder pauldrons (left & right)
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.translate(side * 22, -6 + stomp);
    roundRectPath(ctx, -9, -9, 18, 17, 5);
    ctx.fillStyle = '#ca8a04';
    ctx.fill();
    ctx.strokeStyle = '#050811';
    ctx.lineWidth = 1.8;
    ctx.stroke();

    // Pauldron spikes
    drawPolygon(ctx, [
      [side * 3, -9],
      [side * 12, -17],
      [side * 8, -3],
    ]);
    ctx.fillStyle = '#fde047';
    ctx.fill();
    ctx.stroke();

    // Heavy siege gauntlet
    roundRectPath(ctx, -7, 8 + side * armPump * 0.6, 15, 13, 4);
    ctx.fillStyle = '#334155';
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#ff3d00';
    ctx.fillRect(-4, 15 + side * armPump * 0.6, 9, 3.5);
    ctx.restore();
  }

  // Horned siege helmet
  roundRectPath(ctx, -12, -26 + stomp, 24, 17, 6);
  ctx.fillStyle = '#2d1c38';
  ctx.fill();
  ctx.strokeStyle = '#050811';
  ctx.lineWidth = 1.8;
  ctx.stroke();

  // Swept golden bull horns
  for (const side of [-1, 1]) {
    drawPolygon(ctx, [
      [side * 9, -22 + stomp],
      [side * 20, -33 + stomp],
      [side * 13, -15 + stomp],
    ]);
    ctx.fillStyle = '#ffea00';
    ctx.fill();
    ctx.strokeStyle = '#050811';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  // Angry glowing red-gold visor eyes
  roundRectPath(ctx, -8, -20 + stomp, 16, 6.5, 2);
  ctx.fillStyle = '#050811';
  ctx.fill();
  drawPolygon(ctx, [
    [-6.5, -18.5 + stomp],
    [-1, -16 + stomp],
    [-6, -15 + stomp],
  ]);
  drawPolygon(ctx, [
    [6.5, -18.5 + stomp],
    [1, -16 + stomp],
    [6, -15 + stomp],
  ]);
  ctx.fillStyle = '#ff1744';
  ctx.fill();
  ctx.fillStyle = '#ffea00';
  ctx.fillRect(-4, -17.4 + stomp, 2, 1.5);
  ctx.fillRect(2, -17.4 + stomp, 2, 1.5);
}

/**
 * GOLDEN RUNNER: Mischievous hooded cyber-goblin carrying a bulging golden loot sack on its back!
 */
function drawGoldenRunner(ctx: CanvasRenderingContext2D, frame: 0 | 1): void {
  const hop = frame === 0 ? -1.8 : 1.0;
  const run = frame === 0 ? 4.2 : -4.0;

  // Bulging golden loot sack strapped to back!
  ctx.save();
  ctx.translate(-9, -3 + hop);
  ctx.rotate(frame === 0 ? -0.14 : -0.04);
  const sackGrad = ctx.createRadialGradient(-2, -3, 2, 0, 0, 14);
  sackGrad.addColorStop(0, '#fff7cc');
  sackGrad.addColorStop(0.45, '#ffd54f');
  sackGrad.addColorStop(1, '#b45309');
  ctx.beginPath();
  ctx.ellipse(0, 0, 12.5, 11, 0, 0, Math.PI * 2);
  ctx.fillStyle = sackGrad;
  ctx.fill();
  ctx.strokeStyle = '#050811';
  ctx.lineWidth = 1.6;
  ctx.stroke();
  // Sack knot & sparkling coin glint
  ctx.strokeStyle = '#78350f';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(6, -6);
  ctx.lineTo(10, -2);
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  drawPolygon(ctx, [
    [-4, -6],
    [-2.5, -3],
    [0.5, -1.5],
    [-2.5, 0],
    [-4, 3],
    [-5.5, 0],
    [-8.5, -1.5],
    [-5.5, -3],
  ]);
  ctx.fill();
  ctx.restore();

  // Scampering goblin feet
  ctx.fillStyle = '#3f2e18';
  ctx.strokeStyle = '#050811';
  ctx.lineWidth = 1.4;
  roundRectPath(ctx, -4 - run * 0.6, 11, 6.5, 6.5, 2.5);
  ctx.fill();
  ctx.stroke();
  roundRectPath(ctx, 4 + run * 0.6, 11, 6.5, 6.5, 2.5);
  ctx.fill();
  ctx.stroke();

  // Hooded cyber-goblin cloak torso
  drawPolygon(ctx, [
    [-5, -2 + hop],
    [9, -2 + hop],
    [11, 12 + hop],
    [-6, 12 + hop],
  ]);
  ctx.fillStyle = '#312e81';
  ctx.fill();
  ctx.strokeStyle = '#050811';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Pointed cyber-goblin hood & mischievous face
  drawPolygon(ctx, [
    [-4, -14 + hop],
    [12, -13 + hop],
    [15, -3 + hop],
    [10, 2 + hop],
    [-3, 1 + hop],
  ]);
  ctx.fillStyle = '#4338ca';
  ctx.fill();
  ctx.stroke();

  // Pointed goblin ears poking through hood
  drawPolygon(ctx, [
    [0, -9 + hop],
    [-7, -14 + hop],
    [1, -5 + hop],
  ]);
  ctx.fillStyle = '#facc15';
  ctx.fill();
  ctx.stroke();

  // Dark hood shadow & bright mischievous gold eyes
  roundRectPath(ctx, 3, -10.5 + hop, 10, 9.5, 3);
  ctx.fillStyle = '#060714';
  ctx.fill();

  ctx.fillStyle = '#ffea00';
  drawPolygon(ctx, [
    [4.5, -8.2 + hop],
    [8.2, -6.5 + hop],
    [5.2, -5.2 + hop],
  ]);
  drawPolygon(ctx, [
    [12.2, -8.2 + hop],
    [9.2, -6.5 + hop],
    [11.8, -5.2 + hop],
  ]);
  ctx.fill();

  // Cheeky glowing grin
  ctx.strokeStyle = '#ffd54f';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.arc(8.5, -4 + hop, 2.6, 0.15, Math.PI - 0.15);
  ctx.stroke();
}

/**
 * HIVE CORE: Cyber Nest Objective Target
 */
function drawHiveCore(ctx: CanvasRenderingContext2D, frame: 0 | 1): void {
  const pulse = frame === 0 ? 1.0 : 1.06;
  ctx.save();
  ctx.scale(pulse, pulse);

  // Outer hexagonal dark armor shell
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 - Math.PI / 6;
    pts.push([Math.cos(a) * 23, Math.sin(a) * 23]);
  }
  drawPolygon(ctx, pts);
  ctx.fillStyle = '#240b2c';
  ctx.fill();
  ctx.strokeStyle = '#050811';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Inner pulsing magenta hive crystal
  const inner: Array<[number, number]> = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    inner.push([Math.cos(a) * 13, Math.sin(a) * 13]);
  }
  drawPolygon(ctx, inner);
  ctx.fillStyle = '#ff2e7a';
  ctx.fill();
  ctx.strokeStyle = '#ff9ec4';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Central hive eye
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(0, 0, 4.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/**
 * BOSS (OMEGA NEXUS): Epic multi-layered Mecha-Leviathan / Cyber-Dragon core
 * - Armored mechanical wing plates (flaring across 2 frames)
 * - Articulated side cannon pods
 * - Glowing central crimson/magenta visor eye
 * - Crown horns & dark obsidian armor shading
 */
function drawBossOmegaNexus(ctx: CanvasRenderingContext2D, frame: 0 | 1): void {
  const wingFlare = frame === 0 ? 0 : 4.5;
  const hover = frame === 0 ? -1.5 : 1.5;

  // Armored mechanical dragon wing plates (left & right)
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.scale(side, 1);

    // Upper wing blade
    drawPolygon(ctx, [
      [16, -8 + hover],
      [48, -32 - wingFlare + hover],
      [54, -12 - wingFlare * 0.6 + hover],
      [26, 4 + hover],
    ]);
    const wingGrad = ctx.createLinearGradient(16, -30, 52, 4);
    wingGrad.addColorStop(0, '#58112d');
    wingGrad.addColorStop(0.6, '#260b21');
    wingGrad.addColorStop(1, '#120616');
    ctx.fillStyle = wingGrad;
    ctx.fill();
    ctx.strokeStyle = '#050811';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Wing neon energy edge
    ctx.strokeStyle = '#ff2e7a';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(22, -10 + hover);
    ctx.lineTo(46, -28 - wingFlare + hover);
    ctx.lineTo(50, -13 - wingFlare * 0.6 + hover);
    ctx.stroke();

    // Lower wing blade
    drawPolygon(ctx, [
      [18, 6 + hover],
      [46, 12 + wingFlare * 0.5 + hover],
      [36, 28 + wingFlare * 0.7 + hover],
      [15, 18 + hover],
    ]);
    ctx.fillStyle = '#2d0c24';
    ctx.fill();
    ctx.strokeStyle = '#050811';
    ctx.lineWidth = 1.8;
    ctx.stroke();

    // Articulated side cannon pod
    roundRectPath(ctx, 27, 4 + hover, 13, 18, 4);
    ctx.fillStyle = '#334155';
    ctx.fill();
    ctx.strokeStyle = '#050811';
    ctx.lineWidth = 1.8;
    ctx.stroke();
    // Cannon glowing muzzle
    ctx.fillStyle = frame === 0 ? '#ffea00' : '#ff1744';
    ctx.fillRect(30, 19 + hover, 7, 4);

    ctx.restore();
  }

  // Central Mecha-Leviathan armored dragon hull
  drawPolygon(ctx, [
    [0, -34 + hover],
    [22, -22 + hover],
    [28, 2 + hover],
    [18, 28 + hover],
    [0, 38 + hover],
    [-18, 28 + hover],
    [-28, 2 + hover],
    [-22, -22 + hover],
  ]);
  const hullGrad = ctx.createLinearGradient(0, -34, 0, 38);
  hullGrad.addColorStop(0, '#4c112a');
  hullGrad.addColorStop(0.5, '#22091c');
  hullGrad.addColorStop(1, '#100514');
  ctx.fillStyle = hullGrad;
  ctx.fill();
  ctx.strokeStyle = '#050811';
  ctx.lineWidth = 2.2;
  ctx.stroke();

  // Crown horns on top
  for (const side of [-1, 1]) {
    drawPolygon(ctx, [
      [side * 8, -28 + hover],
      [side * 22, -46 + hover],
      [side * 16, -22 + hover],
    ]);
    ctx.fillStyle = '#ffea00';
    ctx.fill();
    ctx.strokeStyle = '#050811';
    ctx.lineWidth = 1.8;
    ctx.stroke();
  }
  // Center crown crest spire
  drawPolygon(ctx, [
    [0, -48 + hover],
    [6, -29 + hover],
    [0, -24 + hover],
    [-6, -29 + hover],
  ]);
  ctx.fillStyle = '#ff1744';
  ctx.fill();
  ctx.stroke();

  // Dark inner visor cavity
  drawPolygon(ctx, [
    [-18, -6 + hover],
    [0, -14 + hover],
    [18, -6 + hover],
    [13, 12 + hover],
    [0, 17 + hover],
    [-13, 12 + hover],
  ]);
  ctx.fillStyle = '#050712';
  ctx.fill();
  ctx.strokeStyle = '#ff2e7a';
  ctx.lineWidth = 1.6;
  ctx.stroke();

  // Glowing central crimson/magenta/gold cyber-dragon eye!
  const eyeGrad = ctx.createRadialGradient(0, 1 + hover, 2, 0, 1 + hover, 13);
  eyeGrad.addColorStop(0, '#ffffff');
  eyeGrad.addColorStop(0.32, '#ffea00');
  eyeGrad.addColorStop(0.7, '#ff1744');
  eyeGrad.addColorStop(1, '#880e4f');
  ctx.fillStyle = eyeGrad;
  ctx.beginPath();
  ctx.ellipse(0, 1 + hover, 12, frame === 0 ? 7.5 : 8.8, 0, 0, Math.PI * 2);
  ctx.fill();

  // Vertical dragon slit pupil
  ctx.fillStyle = '#050811';
  ctx.beginPath();
  ctx.ellipse(0, 1 + hover, 2.6, 6.2, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(3.5, -1.5 + hover, 2.0, 0, Math.PI * 2);
  ctx.fill();

  // Lower jaw cyber fangs
  ctx.fillStyle = '#ffea00';
  drawPolygon(ctx, [
    [-11, 21 + hover],
    [-7, 30 + hover],
    [-3, 22 + hover],
  ]);
  ctx.fill();
  drawPolygon(ctx, [
    [11, 21 + hover],
    [7, 30 + hover],
    [3, 22 + hover],
  ]);
  ctx.fill();
}
