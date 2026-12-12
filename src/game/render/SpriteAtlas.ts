/**
 * Supersampled high-detail 2.5D offscreen Canvas 2D sprite atlas for NEON REAPER.
 *
 * - Regular heroes & enemies baked onto 128x128 supersampled offscreen canvases
 * - Mini-boss baked onto 192x192 supersampled offscreen canvas
 * - Boss (OMEGA NEXUS) baked onto 280x280 supersampled offscreen canvas
 * - 4 smooth animation frames (walk / hover / bob / limb / wing / scarf cycle)
 * - Pure-white silhouette hit-flash variant per frame
 * - Crisp unbroken #050811 outer outline, multi-stop metallic/organic gradients,
 *   top-left specular rim highlights, recessed panel seams & glowing optics.
 *
 * Safely degrades to a no-op in headless Node / Vitest environments.
 */

import type { CharacterId, EnemyArchetypeId } from '../types';

export type HeroSpriteKey = CharacterId;

export type EnemySpriteKey =
  | EnemyArchetypeId
  | 'golden_runner'
  | 'hive_core';

export type PickupSpriteKey =
  | 'xp_small'
  | 'xp_mid'
  | 'xp_large'
  | 'gold'
  | 'medkit'
  | 'magnet'
  | 'emp_nuke'
  | 'chest';

export type AnimFrame = 0 | 1 | 2 | 3;

export interface SpriteEntry {
  frames: [HTMLCanvasElement, HTMLCanvasElement, HTMLCanvasElement, HTMLCanvasElement];
  flashFrames: [HTMLCanvasElement, HTMLCanvasElement, HTMLCanvasElement, HTMLCanvasElement];
  logicalWidth: number;
  logicalHeight: number;
  pixelWidth: number;
  pixelHeight: number;
}

const OUTLINE_COLOR = '#050811';

type DrawFn = (ctx: CanvasRenderingContext2D, frame: AnimFrame) => void;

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

function drawSpecularArc(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  alpha = 0.45,
  width = 1.2,
): void {
  ctx.save();
  ctx.strokeStyle = `rgba(215, 240, 255, ${alpha})`;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.restore();
}

function drawRivet(ctx: CanvasRenderingContext2D, x: number, y: number, r = 0.9): void {
  ctx.fillStyle = '#050811';
  ctx.beginPath();
  ctx.arc(x, y, r + 0.3, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(210, 232, 255, 0.55)';
  ctx.beginPath();
  ctx.arc(x - 0.25, y - 0.25, r * 0.65, 0, Math.PI * 2);
  ctx.fill();
}

/** Returns smooth 4-frame cyclic trigonometry helpers */
function cycle4(frame: AnimFrame): { s: number; c: number; s2: number; t: number } {
  const angle = (frame / 4) * Math.PI * 2;
  return {
    s: Math.sin(angle), // 0, 1, 0, -1
    c: Math.cos(angle), // 1, 0, -1, 0
    s2: Math.sin(angle * 2), // double frequency bounce (0, 0, 0, 0) -> use cos(2a): 1, -1, 1, -1
    t: Math.cos(angle * 2), // 1, -1, 1, -1 (two bobs per walk cycle!)
  };
}

export class SpriteAtlas {
  private heroes = new Map<HeroSpriteKey, SpriteEntry>();
  private enemies = new Map<EnemySpriteKey, SpriteEntry>();
  private pickups = new Map<PickupSpriteKey, HTMLCanvasElement>();
  private initialized = false;

  public init(): void {
    if (this.initialized) return;
    this.initialized = true;
    if (typeof document === 'undefined') return;

    // 3 Playable 2.5D Cyber-Mecha Heroes (128x128 supersampled, 4 frames)
    this.registerHero('nightblade', 60, 128, 2.4, drawNightblade);
    this.registerHero('volt', 60, 128, 2.4, drawVolt);
    this.registerHero('aegis', 64, 128, 2.6, drawAegis);

    // Distinct 2.5D Cyber-Monster Enemies (128px regular, 192px mini-boss, 280px boss)
    this.registerEnemy('swarmer', 44, 128, 2.0, drawSwarmer);
    this.registerEnemy('charger', 52, 128, 2.2, drawCharger);
    this.registerEnemy('assassin', 50, 128, 2.2, drawAssassin);
    this.registerEnemy('shooter', 52, 128, 2.2, drawShooter);
    this.registerEnemy('splitter', 54, 128, 2.2, drawSplitter);
    this.registerEnemy('tank', 66, 128, 2.6, drawTankShielder);
    this.registerEnemy('golden_runner', 60, 128, 2.4, drawGoldenRunner);
    this.registerEnemy('hive_core', 68, 128, 2.6, drawHiveCore);
    this.registerEnemy('mini_boss', 92, 192, 3.0, drawMiniBoss);
    this.registerEnemy('boss', 136, 280, 3.4, drawBossOmegaNexus);

    // 8 Iconic Supersampled Pickup Sprites (64x64 with crisp #050811 outer outline)
    this.registerPickup('xp_small', 32, 64, 1.9, drawPickupXpSmall);
    this.registerPickup('xp_mid', 32, 64, 1.9, drawPickupXpMid);
    this.registerPickup('xp_large', 32, 64, 1.9, drawPickupXpLarge);
    this.registerPickup('gold', 32, 64, 1.9, drawPickupGold);
    this.registerPickup('medkit', 32, 64, 2.0, drawPickupMedkit);
    this.registerPickup('magnet', 32, 64, 2.0, drawPickupMagnet);
    this.registerPickup('emp_nuke', 32, 64, 2.0, drawPickupEmpNuke);
    this.registerPickup('chest', 32, 64, 2.0, drawPickupChest);
  }

  public getHero(id: HeroSpriteKey): SpriteEntry | null {
    if (!this.initialized) this.init();
    return this.heroes.get(id) ?? null;
  }

  public getEnemy(key: EnemySpriteKey | string): SpriteEntry | null {
    if (!this.initialized) this.init();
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

  public getPickupSprite(
    kind: PickupSpriteKey | 'xp_med' | 'nuke',
  ): HTMLCanvasElement | null {
    if (!this.initialized) this.init();
    const normalized: PickupSpriteKey =
      kind === 'xp_med'
        ? 'xp_mid'
        : kind === 'nuke'
          ? 'emp_nuke'
          : kind;
    return this.pickups.get(normalized) ?? null;
  }

  /**
   * Renders dynamic multi-layer Boss Phase 2 (crimson cracks/aura) and
   * Phase 3 (molten gold-red overdrive wings + orbiting side cannons) directly
   * in the Boss's local coordinate frame so NeonRenderer stays crisp and cohesive.
   */
  public drawBossPhaseLayer(
    ctx: CanvasRenderingContext2D,
    bossPhase: number,
    time: number,
    scale: number,
    isFlashing: boolean,
    layer: 'under' | 'over',
  ): void {
    drawBossPhaseOverlay(ctx, bossPhase, time, scale, isFlashing, layer);
  }

  private registerHero(
    key: HeroSpriteKey,
    logicalSize: number,
    pixelSize: number,
    outlineLogicalPx: number,
    drawFn: DrawFn,
  ): void {
    const entry = this.bakeEntry(logicalSize, pixelSize, outlineLogicalPx, drawFn);
    if (entry) this.heroes.set(key, entry);
  }

  private registerEnemy(
    key: EnemySpriteKey,
    logicalSize: number,
    pixelSize: number,
    outlineLogicalPx: number,
    drawFn: DrawFn,
  ): void {
    const entry = this.bakeEntry(logicalSize, pixelSize, outlineLogicalPx, drawFn);
    if (entry) this.enemies.set(key, entry);
  }

  private registerPickup(
    key: PickupSpriteKey,
    logicalSize: number,
    pixelSize: number,
    outlineLogicalPx: number,
    drawFn: (ctx: CanvasRenderingContext2D) => void,
  ): void {
    try {
      const baked = this.bakeFrame(
        logicalSize,
        pixelSize,
        outlineLogicalPx,
        (ctx) => drawFn(ctx),
        0,
      );
      if (baked) this.pickups.set(key, baked.normal);
    } catch {
      // Safe no-op in headless environments
    }
  }

  private bakeEntry(
    logicalSize: number,
    pixelSize: number,
    outlineLogicalPx: number,
    drawFn: DrawFn,
  ): SpriteEntry | null {
    try {
      const f0 = this.bakeFrame(logicalSize, pixelSize, outlineLogicalPx, drawFn, 0);
      const f1 = this.bakeFrame(logicalSize, pixelSize, outlineLogicalPx, drawFn, 1);
      const f2 = this.bakeFrame(logicalSize, pixelSize, outlineLogicalPx, drawFn, 2);
      const f3 = this.bakeFrame(logicalSize, pixelSize, outlineLogicalPx, drawFn, 3);
      if (!f0 || !f1 || !f2 || !f3) return null;
      return {
        frames: [f0.normal, f1.normal, f2.normal, f3.normal],
        flashFrames: [f0.flash, f1.flash, f2.flash, f3.flash],
        logicalWidth: logicalSize,
        logicalHeight: logicalSize,
        pixelWidth: pixelSize,
        pixelHeight: pixelSize,
      };
    } catch {
      return null;
    }
  }

  private bakeFrame(
    logicalSize: number,
    pixelSize: number,
    outlineLogicalPx: number,
    drawFn: DrawFn,
    frame: AnimFrame,
  ): { normal: HTMLCanvasElement; flash: HTMLCanvasElement } | null {
    const scale = pixelSize / logicalSize;

    // 1. Render supersampled crisp 2.5D art layer
    const art = document.createElement('canvas');
    art.width = pixelSize;
    art.height = pixelSize;
    const artCtx = art.getContext('2d');
    if (!artCtx) return null;

    artCtx.save();
    artCtx.scale(scale, scale);
    artCtx.translate(logicalSize * 0.5, logicalSize * 0.5);
    artCtx.lineJoin = 'round';
    artCtx.lineCap = 'round';
    drawFn(artCtx, frame);
    artCtx.restore();

    // 2. Create solid dark silhouette mask for unbroken outer border
    const darkMask = document.createElement('canvas');
    darkMask.width = pixelSize;
    darkMask.height = pixelSize;
    const darkCtx = darkMask.getContext('2d');
    if (!darkCtx) return null;
    darkCtx.drawImage(art, 0, 0);
    darkCtx.globalCompositeOperation = 'source-in';
    darkCtx.fillStyle = OUTLINE_COLOR;
    darkCtx.fillRect(0, 0, pixelSize, pixelSize);

    // 3. Composite normal sprite: multi-angle dark outline + crisp shaded art
    const normal = document.createElement('canvas');
    normal.width = pixelSize;
    normal.height = pixelSize;
    const normCtx = normal.getContext('2d');
    if (!normCtx) return null;

    const r = outlineLogicalPx * scale;
    const steps = 16;
    for (let i = 0; i < steps; i++) {
      const ang = (i / steps) * Math.PI * 2;
      normCtx.drawImage(darkMask, Math.cos(ang) * r, Math.sin(ang) * r);
    }
    const rInner = r * 0.52;
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2;
      normCtx.drawImage(darkMask, Math.cos(ang) * rInner, Math.sin(ang) * rInner);
    }
    normCtx.drawImage(art, 0, 0);

    // 4. Pure-white silhouette hit-flash variant matching outlined shape
    const flash = document.createElement('canvas');
    flash.width = pixelSize;
    flash.height = pixelSize;
    const flashCtx = flash.getContext('2d');
    if (!flashCtx) return null;
    flashCtx.drawImage(normal, 0, 0);
    flashCtx.globalCompositeOperation = 'source-in';
    flashCtx.fillStyle = '#ffffff';
    flashCtx.fillRect(0, 0, pixelSize, pixelSize);

    return { normal, flash };
  }
}

// ============================================================================
// HERO 1: NIGHTBLADE (60x60 logical -> 128x128 supersampled, 4 frames)
// Layered tactical cyber-ninja armor, shoulder guards, glowing cyan V-visor,
// dual fluttering cyan scarf tails (4-frame traveling wave), gleaming plasma
// katana with hilt & tsuba guard, twin micro-thruster pack.
// ============================================================================
function drawNightblade(ctx: CanvasRenderingContext2D, frame: AnimFrame): void {
  const { s, c, t } = cycle4(frame);
  const bob = t * 0.9;
  const legStride = s * 3.2;
  const scarf1Mid = s * 3.4;
  const scarf1Tip = c * 3.8;
  const scarf2Mid = -c * 2.8;
  const scarf2Tip = -s * 3.2;

  // 1. Dual fluttering cyan cyber-scarf tails (4-frame smooth traveling wave!)
  ctx.save();
  // Upper cyan scarf tail
  const scarfGrad1 = ctx.createLinearGradient(-4, -2, -25, -4);
  scarfGrad1.addColorStop(0, '#00f0ff');
  scarfGrad1.addColorStop(0.65, '#06b6d4');
  scarfGrad1.addColorStop(1, '#0e7490');
  ctx.beginPath();
  ctx.moveTo(-4, -2.5 + bob);
  ctx.bezierCurveTo(
    -11,
    -6.5 + scarf1Mid,
    -18,
    -5.5 + scarf1Tip,
    -25.5,
    -1.5 + scarf1Tip,
  );
  ctx.lineTo(-21.5, 3.2 + scarf1Tip * 0.8);
  ctx.bezierCurveTo(-15, 0.2 + scarf1Mid * 0.7, -9, 1.5 + bob, -3.5, 2.5 + bob);
  ctx.closePath();
  ctx.fillStyle = scarfGrad1;
  ctx.fill();
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 1.25;
  ctx.stroke();
  // Top glowing highlight thread on scarf
  ctx.strokeStyle = 'rgba(205, 252, 255, 0.72)';
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  ctx.moveTo(-5, -1.6 + bob);
  ctx.quadraticCurveTo(-15, -4.6 + scarf1Mid * 0.8, -23.5, -0.8 + scarf1Tip);
  ctx.stroke();

  // Lower secondary cyan-magenta accent scarf tail
  const scarfGrad2 = ctx.createLinearGradient(-4, 2, -23, 10);
  scarfGrad2.addColorStop(0, '#38f9d7');
  scarfGrad2.addColorStop(0.55, '#00d8f5');
  scarfGrad2.addColorStop(1, '#ff2e7a');
  ctx.beginPath();
  ctx.moveTo(-4, 1.5 + bob);
  ctx.bezierCurveTo(
    -10,
    5.5 + scarf2Mid,
    -16,
    7.5 + scarf2Tip,
    -23,
    10 + scarf2Tip,
  );
  ctx.lineTo(-18.5, 13 + scarf2Tip * 0.85);
  ctx.bezierCurveTo(-13, 10 + scarf2Mid * 0.7, -8, 6.5 + bob, -3.5, 5 + bob);
  ctx.closePath();
  ctx.fillStyle = scarfGrad2;
  ctx.fill();
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.restore();

  // 2. Twin micro-thruster jetpack on back + 4-frame pulsing exhaust plumes
  ctx.save();
  const packGrad = ctx.createLinearGradient(-14, -4 + bob, -6, 9 + bob);
  packGrad.addColorStop(0, '#475569');
  packGrad.addColorStop(0.5, '#1e293b');
  packGrad.addColorStop(1, '#0f172a');
  roundRectPath(ctx, -13.5, -3.5 + bob, 7.5, 11.5, 2.2);
  ctx.fillStyle = packGrad;
  ctx.fill();
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 1.25;
  ctx.stroke();
  // Thruster vents
  ctx.fillStyle = '#050811';
  ctx.fillRect(-12.5, 6.5 + bob, 2.4, 2);
  ctx.fillRect(-9.2, 6.5 + bob, 2.4, 2);
  drawSpecularArc(ctx, -12.2, -2 + bob, -7.8, -2 + bob, 0.45, 0.9);
  // Twin animated micro-thruster flames
  const flameLen = 4.5 + (frame % 2) * 2.2 + (frame === 1 ? 1.2 : 0);
  for (const fx of [-11.3, -8.0]) {
    drawPolygon(ctx, [
      [fx - 1.3, 8.2 + bob],
      [fx + 1.3, 8.2 + bob],
      [fx - 0.5, 8.2 + flameLen + bob],
    ]);
    ctx.fillStyle = frame % 2 === 0 ? '#00f0ff' : '#a5f3fc';
    ctx.fill();
  }
  ctx.restore();

  // 3. Back katana scabbard hilt protruding behind shoulder
  ctx.save();
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 3.4;
  ctx.beginPath();
  ctx.moveTo(-4, -8 + bob);
  ctx.lineTo(-14.5, -19 + bob);
  ctx.stroke();
  ctx.strokeStyle = '#64748b';
  ctx.lineWidth = 1.8;
  ctx.stroke();
  ctx.fillStyle = '#ff2e7a';
  ctx.fillRect(-13.5, -17 + bob, 4.2, 2.0);
  ctx.restore();

  // 4. Articulated cyber-ninja boots (4-frame stride cycle)
  const drawBoot = (x: number, y: number, isFront: boolean) => {
    const bg = ctx.createLinearGradient(x, y, x + 6, y + 8);
    bg.addColorStop(0, isFront ? '#334155' : '#1e293b');
    bg.addColorStop(1, '#0c1324');
    roundRectPath(ctx, x, y, 6.4, 8, 2.2);
    ctx.fillStyle = bg;
    ctx.fill();
    ctx.strokeStyle = OUTLINE_COLOR;
    ctx.lineWidth = 1.25;
    ctx.stroke();
    // Shin knee plate + glowing cyan toe accent
    ctx.fillStyle = isFront ? '#475569' : '#28354d';
    ctx.fillRect(x + 1.2, y + 1.2, 4, 2.4);
    ctx.fillStyle = '#00f0ff';
    ctx.fillRect(x + 3.2, y + 5.6, 2.6, 1.5);
  };
  drawBoot(-6.2 - legStride * 0.55, 11.2 + Math.max(0, c * 1.1), false);
  drawBoot(0.8 + legStride * 0.55, 11.2 + Math.max(0, -c * 1.1), true);

  // 5. Layered tactical cyber-ninja torso
  const torsoGrad = ctx.createLinearGradient(-8, -1 + bob, 8, 12 + bob);
  torsoGrad.addColorStop(0, '#33476b');
  torsoGrad.addColorStop(0.5, '#1b2742');
  torsoGrad.addColorStop(1, '#0b1121');
  roundRectPath(ctx, -7.5, -0.5 + bob, 15, 12.8, 3.8);
  ctx.fillStyle = torsoGrad;
  ctx.fill();
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 1.35;
  ctx.stroke();

  // Recessed armored sternum plates & crimson V-harness
  ctx.strokeStyle = '#070b15';
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.moveTo(-6, 5.5 + bob);
  ctx.lineTo(6.5, 5.5 + bob);
  ctx.stroke();
  ctx.strokeStyle = '#ff2e7a';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(-5.5, 1.2 + bob);
  ctx.lineTo(1.2, 6.2 + bob);
  ctx.lineTo(6.5, 1.2 + bob);
  ctx.stroke();
  // Glowing cyan micro-core diamond
  ctx.fillStyle = '#00f0ff';
  drawPolygon(ctx, [
    [1.2, 3.8 + bob],
    [3.4, 6.2 + bob],
    [1.2, 8.6 + bob],
    [-1.0, 6.2 + bob],
  ]);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(1.2, 6.0 + bob, 0.9, 0, Math.PI * 2);
  ctx.fill();

  // Rear beveled shoulder guard
  drawPolygon(ctx, [
    [-10, -1.5 + bob],
    [-4.5, -3 + bob],
    [-4.5, 4 + bob],
    [-11, 2.8 + bob],
  ]);
  ctx.fillStyle = '#263654';
  ctx.fill();
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // 6. Front armored shoulder guard + plasma katana arm with gleaming blade & hilt
  ctx.save();
  ctx.translate(6.2, 4.2 + bob);
  ctx.rotate(-0.18 + s * 0.14);

  // Armored forearm & shoulder pauldron
  roundRectPath(ctx, -3.2, -3.4, 7.6, 5.4, 2);
  const armGrad = ctx.createLinearGradient(-3, -3, 4, 2);
  armGrad.addColorStop(0, '#475c82');
  armGrad.addColorStop(1, '#1a253d');
  ctx.fillStyle = armGrad;
  ctx.fill();
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 1.2;
  ctx.stroke();
  drawSpecularArc(ctx, -2, -2.3, 2.5, -2.3, 0.5, 0.85);

  // Katana wrapped hilt & crimson tsuba guard
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(1.5, -0.8, 4.6, 2.2);
  ctx.fillStyle = '#ff2e7a';
  ctx.fillRect(5.2, -2.6, 1.8, 5.8);
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 0.8;
  ctx.strokeRect(5.2, -2.6, 1.8, 5.8);

  // Gleaming curved plasma katana blade
  const bladeGrad = ctx.createLinearGradient(7, -2, 20, -6);
  bladeGrad.addColorStop(0, '#00f0ff');
  bladeGrad.addColorStop(0.55, '#a5f3fc');
  bladeGrad.addColorStop(1, '#ffffff');
  drawPolygon(ctx, [
    [7, -1.6],
    [19.5, -6.2],
    [17.8, -1.6],
    [7, 1.2],
  ]);
  ctx.fillStyle = bladeGrad;
  ctx.fill();
  ctx.strokeStyle = '#0891b2';
  ctx.lineWidth = 0.9;
  ctx.stroke();
  // Razor white specular fuller edge
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 0.9;
  ctx.beginPath();
  ctx.moveTo(8, -1.2);
  ctx.lineTo(18.6, -5.3);
  ctx.stroke();
  ctx.restore();

  // 7. 2.5D Sculpted Cyber-Ninja Helmet with top-left specular rim & glowing cyan V-visor
  const headGrad = ctx.createLinearGradient(-10, -17.5 + bob, 10, 1 + bob);
  headGrad.addColorStop(0, '#4a628f');
  headGrad.addColorStop(0.35, '#253559');
  headGrad.addColorStop(0.75, '#141e36');
  headGrad.addColorStop(1, '#090e1c');
  roundRectPath(ctx, -10.5, -17 + bob, 21, 17.5, 7.2);
  ctx.fillStyle = headGrad;
  ctx.fill();
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 1.45;
  ctx.stroke();

  // Swept cyber ear-fin crest
  drawPolygon(ctx, [
    [-7.5, -14.5 + bob],
    [-14.5, -20.5 + bob],
    [-4.5, -16.8 + bob],
  ]);
  ctx.fillStyle = '#ff2e7a';
  ctx.fill();
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 1.15;
  ctx.stroke();
  drawSpecularArc(ctx, -12, -18.5 + bob, -6.5, -15.5 + bob, 0.45, 0.8);

  // Recessed helmet crown panel seam & top-left specular rim highlight
  ctx.strokeStyle = 'rgba(5, 8, 17, 0.6)';
  ctx.lineWidth = 1.0;
  ctx.beginPath();
  ctx.moveTo(-4, -17 + bob);
  ctx.lineTo(-4, -12 + bob);
  ctx.stroke();
  drawSpecularArc(ctx, -6.5, -15.2 + bob, 4.5, -15.2 + bob, 0.58, 1.35);

  // Armored dark visor recess
  roundRectPath(ctx, -2.2, -12.2 + bob, 12.6, 8.8, 3);
  ctx.fillStyle = '#040710';
  ctx.fill();
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 0.8;
  ctx.stroke();

  // Sharp glowing cyan V-visor
  const visorGrad = ctx.createLinearGradient(-1, -10 + bob, 10, -5 + bob);
  visorGrad.addColorStop(0, '#00c4ff');
  visorGrad.addColorStop(0.6, '#00f0ff');
  visorGrad.addColorStop(1, '#d0fbff');
  drawPolygon(ctx, [
    [-0.8, -10.4 + bob],
    [4.4, -8.5 + bob],
    [9.6, -10.8 + bob],
    [8.8, -5.2 + bob],
    [4.2, -4.4 + bob],
    [0.2, -5.8 + bob],
  ]);
  ctx.fillStyle = visorGrad;
  ctx.fill();

  // Crisp twin eye specular gleams
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(5.2, -9.2 + bob, 3.2, 1.9);
  ctx.fillRect(0.8, -8.6 + bob, 2.0, 1.4);
}

// ============================================================================
// HERO 2: VOLT (60x60 logical -> 128x128 supersampled, 4 frames)
// Tech-archmage exo-suit, layered cobalt plates, golden twin-lens visor,
// orbiting/mounted copper-cyan Tesla coils with arcing sparks, chest arc-reactor,
// and energy volt-staff / carbine.
// ============================================================================
function drawVolt(ctx: CanvasRenderingContext2D, frame: AnimFrame): void {
  const { s, c, t } = cycle4(frame);
  const hover = s * 1.4;
  const coilBob = c * 1.8;

  // 1. Back hovering copper-cyan Tesla coil
  drawTeslaCoil(ctx, -14.5, -6.5 + coilBob, frame, true);

  // 2. Layered cobalt archmage thruster coat-tails
  const coatGrad = ctx.createLinearGradient(0, 2 + hover, 0, 16 + hover);
  coatGrad.addColorStop(0, '#3730a3');
  coatGrad.addColorStop(0.55, '#1e1b4b');
  coatGrad.addColorStop(1, '#0f0e2c');
  drawPolygon(ctx, [
    [-9.5, 2.5 + hover],
    [9.5, 2.5 + hover],
    [11.8, 14.5 + hover],
    [5.2, 12.2 + hover],
    [0, 16.2 + hover],
    [-5.2, 12.2 + hover],
    [-11.8, 14.5 + hover],
  ]);
  ctx.fillStyle = coatGrad;
  ctx.fill();
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 1.35;
  ctx.stroke();
  // Gold hem trim
  ctx.strokeStyle = '#f59e0b';
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.moveTo(-9.8, 12.8 + hover);
  ctx.lineTo(-5.2, 10.6 + hover);
  ctx.lineTo(0, 14.2 + hover);
  ctx.lineTo(5.2, 10.6 + hover);
  ctx.lineTo(9.8, 12.8 + hover);
  ctx.stroke();

  // Pulsing twin ion hover-jets underneath
  const rL = 2.4 + (t > 0 ? 0.8 : 0);
  const rR = 2.4 + (t < 0 ? 0.8 : 0);
  ctx.fillStyle = frame % 2 === 0 ? '#00f0ff' : '#ffe600';
  ctx.beginPath();
  ctx.arc(-4.8, 17 + hover, rL, 0, Math.PI * 2);
  ctx.arc(4.8, 17 + hover, rR, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(-4.8, 16.8 + hover, rL * 0.45, 0, Math.PI * 2);
  ctx.arc(4.8, 16.8 + hover, rR * 0.45, 0, Math.PI * 2);
  ctx.fill();

  // 3. Layered cobalt exo-torso with metallic bevels
  const torsoGrad = ctx.createLinearGradient(-8, -1 + hover, 8, 12 + hover);
  torsoGrad.addColorStop(0, '#4f46e5');
  torsoGrad.addColorStop(0.5, '#2b2574');
  torsoGrad.addColorStop(1, '#14113d');
  roundRectPath(ctx, -8, -1 + hover, 16, 12.5, 4);
  ctx.fillStyle = torsoGrad;
  ctx.fill();
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 1.4;
  ctx.stroke();
  drawSpecularArc(ctx, -5.5, 0.4 + hover, 4.5, 0.4 + hover, 0.42, 1.0);

  // Chest arc-reactor housing + glowing cyan plasma core
  ctx.fillStyle = '#090b1d';
  ctx.beginPath();
  ctx.arc(1.2, 5.2 + hover, 4.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#d97706';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  const coreGrad = ctx.createRadialGradient(1.2, 5.2 + hover, 0.5, 1.2, 5.2 + hover, 3.6);
  coreGrad.addColorStop(0, '#ffffff');
  coreGrad.addColorStop(0.45, '#00f0ff');
  coreGrad.addColorStop(1, '#0284c7');
  ctx.fillStyle = coreGrad;
  ctx.beginPath();
  ctx.arc(1.2, 5.2 + hover, 3.3, 0, Math.PI * 2);
  ctx.fill();

  // 4. Forward Energy Carbine / Volt-Staff held ready
  ctx.save();
  ctx.translate(6.5, 5.5 + hover);
  ctx.rotate(s * 0.08);
  roundRectPath(ctx, -2, -2.4, 13, 4.6, 1.8);
  const gunGrad = ctx.createLinearGradient(0, -2.4, 0, 2.2);
  gunGrad.addColorStop(0, '#64748b');
  gunGrad.addColorStop(1, '#1e293b');
  ctx.fillStyle = gunGrad;
  ctx.fill();
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 1.15;
  ctx.stroke();
  // Copper coil bands on carbine
  ctx.fillStyle = '#f59e0b';
  ctx.fillRect(3.5, -2.2, 1.8, 4.4);
  ctx.fillRect(6.8, -2.2, 1.8, 4.4);
  // Glowing cyan volt emitter tip
  ctx.fillStyle = frame % 2 === 0 ? '#00f0ff' : '#ffffff';
  ctx.beginPath();
  ctx.arc(12.2, 0, 2.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#0284c7';
  ctx.lineWidth = 0.8;
  ctx.stroke();
  ctx.restore();

  // 5. Armored Archmage Hood / Helmet
  const headGrad = ctx.createLinearGradient(-11, -18.5 + hover, 11, 0 + hover);
  headGrad.addColorStop(0, '#6366f1');
  headGrad.addColorStop(0.45, '#312e81');
  headGrad.addColorStop(0.85, '#1b184a');
  headGrad.addColorStop(1, '#0e0c29');
  roundRectPath(ctx, -11, -17.5 + hover, 22, 17.5, 8);
  ctx.fillStyle = headGrad;
  ctx.fill();
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 1.45;
  ctx.stroke();
  drawSpecularArc(ctx, -6.5, -15.6 + hover, 4.5, -15.6 + hover, 0.55, 1.3);

  // Golden lightning crest antenna on crown
  drawPolygon(ctx, [
    [-2.5, -17 + hover],
    [2.5, -24 + hover],
    [1.2, -19 + hover],
    [5.2, -21 + hover],
    [1.5, -15.8 + hover],
  ]);
  ctx.fillStyle = '#ffe600';
  ctx.fill();
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 1.1;
  ctx.stroke();

  // Recessed face cavity
  roundRectPath(ctx, -2.2, -12.5 + hover, 12.6, 9.6, 3.6);
  ctx.fillStyle = '#060816';
  ctx.fill();

  // Glowing golden twin-lens goggles/visor with brass rims
  for (const gx of [1.4, 7.6]) {
    const lensGrad = ctx.createRadialGradient(gx + 0.5, -8.2 + hover, 0.4, gx, -7.4 + hover, 3.4);
    lensGrad.addColorStop(0, '#ffffff');
    lensGrad.addColorStop(0.35, '#ffe600');
    lensGrad.addColorStop(1, '#d97706');
    ctx.fillStyle = lensGrad;
    ctx.beginPath();
    ctx.arc(gx, -7.4 + hover, 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = OUTLINE_COLOR;
    ctx.lineWidth = 1.15;
    ctx.stroke();
  }

  // 6. Front orbiting copper-cyan Tesla coil
  drawTeslaCoil(ctx, 13.8, -3.5 - coilBob, frame, false);

  // 7. 4-frame crackling electric arcs linking Tesla coils to suit
  ctx.save();
  ctx.strokeStyle = frame % 2 === 0 ? '#00f0ff' : '#ffe600';
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.moveTo(8.2, 3.2 + hover);
  ctx.lineTo(10.8, 0.6 + s * 1.8);
  ctx.lineTo(13.8, -2 - coilBob);
  ctx.stroke();

  // Crown-to-back-coil spark on alternating frames
  ctx.strokeStyle = frame % 2 === 1 ? '#00f0ff' : '#a5f3fc';
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.moveTo(-14.5, -10.5 + coilBob);
  ctx.lineTo(-9.5, -15 + c * 1.8);
  ctx.lineTo(-3, -17.5 + hover);
  ctx.stroke();
  ctx.restore();
}

function drawTeslaCoil(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  frame: AnimFrame,
  isBack: boolean,
): void {
  ctx.save();
  ctx.translate(x, y);
  // Metallic housing
  roundRectPath(ctx, -3.2, -2, 6.4, 9.6, 2);
  const g = ctx.createLinearGradient(-3, -2, 3, 7);
  g.addColorStop(0, isBack ? '#475569' : '#64748b');
  g.addColorStop(1, '#1e293b');
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 1.15;
  ctx.stroke();

  // Wound copper coil rings
  ctx.strokeStyle = '#f59e0b';
  ctx.lineWidth = 1.3;
  for (const ry of [0.8, 3.2, 5.6]) {
    ctx.beginPath();
    ctx.moveTo(-2.8, ry);
    ctx.lineTo(2.8, ry);
    ctx.stroke();
  }

  // Glowing cyan Tesla capacitor sphere
  const orbGrad = ctx.createRadialGradient(-0.8, -5.2, 0.5, 0, -4.4, 3.5);
  orbGrad.addColorStop(0, '#ffffff');
  orbGrad.addColorStop(0.45, frame % 2 === 0 ? '#00f0ff' : '#76e4ff');
  orbGrad.addColorStop(1, '#0284c7');
  ctx.fillStyle = orbGrad;
  ctx.beginPath();
  ctx.arc(0, -4.4, 3.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 1.05;
  ctx.stroke();
  ctx.restore();
}

// ============================================================================
// HERO 3: AEGIS (64x64 logical -> 128x128 supersampled, 4 frames)
// Heavy dreadnought assault mech, beveled crimson-gunmetal pauldrons, armored
// helm with glowing amber T-visor, dual shoulder missile pods, heavy chest
// plating, twin jet boosters & heavy underslung plasma cannon gauntlet.
// ============================================================================
function drawAegis(ctx: CanvasRenderingContext2D, frame: AnimFrame): void {
  const { s, c, t } = cycle4(frame);
  const stomp = t * 0.9;
  const leg = s * 2.6;

  // 1. Twin heavy back jet boosters + alternating amber exhaust flames
  ctx.save();
  const packGrad = ctx.createLinearGradient(-17, -6 + stomp, -8, 11 + stomp);
  packGrad.addColorStop(0, '#64748b');
  packGrad.addColorStop(0.5, '#334155');
  packGrad.addColorStop(1, '#0f172a');
  roundRectPath(ctx, -17.5, -5.5 + stomp, 9, 16, 2.5);
  ctx.fillStyle = packGrad;
  ctx.fill();
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 1.35;
  ctx.stroke();
  // Vent divider line
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(-13, -4 + stomp);
  ctx.lineTo(-13, 10 + stomp);
  ctx.stroke();

  // Twin jet thrust plumes
  const jetA = 5.5 + (frame % 2) * 2.2;
  const jetB = 5.5 + ((frame + 1) % 2) * 2.2;
  for (const [jx, jLen] of [
    [-15.2, jetA],
    [-10.8, jetB],
  ]) {
    drawPolygon(ctx, [
      [jx - 1.8, 10.2 + stomp],
      [jx + 1.8, 10.2 + stomp],
      [jx, 10.2 + jLen + stomp],
    ]);
    ctx.fillStyle = '#ff8a1e';
    ctx.fill();
    drawPolygon(ctx, [
      [jx - 0.9, 10.2 + stomp],
      [jx + 0.9, 10.2 + stomp],
      [jx, 10.2 + jLen * 0.55 + stomp],
    ]);
    ctx.fillStyle = '#fffbeb';
    ctx.fill();
  }
  ctx.restore();

  // 2. Dual shoulder missile pods (rear & upper mounted)
  for (const [mx, my] of [
    [-14.5, -19.5 + stomp],
    [5.5, -19 + stomp],
  ]) {
    const podGrad = ctx.createLinearGradient(mx, my, mx + 9, my + 8);
    podGrad.addColorStop(0, '#64748b');
    podGrad.addColorStop(1, '#1e293b');
    roundRectPath(ctx, mx, my, 9.2, 8.2, 2);
    ctx.fillStyle = podGrad;
    ctx.fill();
    ctx.strokeStyle = OUTLINE_COLOR;
    ctx.lineWidth = 1.25;
    ctx.stroke();
    // Missile warhead tubes (2x2)
    for (const [dx, dy] of [
      [2.6, 2.5],
      [6.4, 2.5],
      [2.6, 5.7],
      [6.4, 5.7],
    ]) {
      ctx.fillStyle = '#050811';
      ctx.beginPath();
      ctx.arc(mx + dx, my + dy, 1.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ff3d00';
      ctx.beginPath();
      ctx.arc(mx + dx, my + dy, 1.0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // 3. Heavy armored dreadnought legs (4-frame march)
  const drawHeavyLeg = (x: number, y: number, isFront: boolean) => {
    const lg = ctx.createLinearGradient(x, y, x + 8, y + 10);
    lg.addColorStop(0, isFront ? '#475569' : '#334155');
    lg.addColorStop(1, '#0f172a');
    roundRectPath(ctx, x, y, 8.2, 9.8, 2.4);
    ctx.fillStyle = lg;
    ctx.fill();
    ctx.strokeStyle = OUTLINE_COLOR;
    ctx.lineWidth = 1.35;
    ctx.stroke();
    // Crimson armored knee guard
    roundRectPath(ctx, x + 1.2, y + 1.4, 5.8, 3.6, 1.2);
    ctx.fillStyle = isFront ? '#dc2626' : '#991b1b';
    ctx.fill();
    ctx.strokeStyle = OUTLINE_COLOR;
    ctx.lineWidth = 0.9;
    ctx.stroke();
  };
  drawHeavyLeg(-9.5 - leg * 0.45, 10.5 + Math.max(0, c * 0.9), false);
  drawHeavyLeg(2 + leg * 0.45, 10.5 + Math.max(0, -c * 0.9), true);

  // 4. Heavy layered crimson-gunmetal torso armor
  const bodyGrad = ctx.createLinearGradient(-11, -3 + stomp, 11, 13 + stomp);
  bodyGrad.addColorStop(0, '#ef4444');
  bodyGrad.addColorStop(0.42, '#991b1b');
  bodyGrad.addColorStop(1, '#3b0b12');
  roundRectPath(ctx, -10.8, -2.5 + stomp, 21.6, 15, 4);
  ctx.fillStyle = bodyGrad;
  ctx.fill();
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 1.45;
  ctx.stroke();
  drawSpecularArc(ctx, -7, -1 + stomp, 6, -1 + stomp, 0.42, 1.1);

  // Recessed armored chest furnace core & grill bars
  roundRectPath(ctx, -3.8, 1.6 + stomp, 9.6, 6.8, 1.8);
  ctx.fillStyle = '#090d1a';
  ctx.fill();
  ctx.strokeStyle = '#475569';
  ctx.lineWidth = 0.9;
  ctx.stroke();
  const furnGrad = ctx.createLinearGradient(-2, 2 + stomp, 4, 7 + stomp);
  furnGrad.addColorStop(0, '#fffbeb');
  furnGrad.addColorStop(0.5, '#ffab00');
  furnGrad.addColorStop(1, '#ea580c');
  ctx.fillStyle = furnGrad;
  ctx.fillRect(-2.4, 3 + stomp, 6.8, 4);
  ctx.fillStyle = '#090d1a';
  ctx.fillRect(0.4, 3 + stomp, 1.1, 4);

  // 5. Rear beveled crimson-gunmetal shoulder pauldron
  const rearP = ctx.createLinearGradient(-16, -8 + stomp, -6, 4 + stomp);
  rearP.addColorStop(0, '#b91c1c');
  rearP.addColorStop(0.6, '#7f1d1d');
  rearP.addColorStop(1, '#334155');
  roundRectPath(ctx, -16.2, -7.8 + stomp, 10.6, 11.4, 3.6);
  ctx.fillStyle = rearP;
  ctx.fill();
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 1.35;
  ctx.stroke();
  ctx.fillStyle = '#ffab00';
  ctx.fillRect(-14.2, -4.6 + stomp, 5.6, 2.0);
  drawRivet(ctx, -14.2, 1.2 + stomp, 0.8);

  // 6. Armored Juggernaut Helm with glowing amber T-visor
  const helmGrad = ctx.createLinearGradient(-9, -17.5 + stomp, 9, -1 + stomp);
  helmGrad.addColorStop(0, '#94a3b8');
  helmGrad.addColorStop(0.4, '#475569');
  helmGrad.addColorStop(0.8, '#1e293b');
  helmGrad.addColorStop(1, '#0f172a');
  roundRectPath(ctx, -9.2, -16.8 + stomp, 18.4, 15.5, 4.8);
  ctx.fillStyle = helmGrad;
  ctx.fill();
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 1.45;
  ctx.stroke();
  drawSpecularArc(ctx, -6, -15.2 + stomp, 4.5, -15.2 + stomp, 0.55, 1.25);

  // Crimson forehead armor crest
  drawPolygon(ctx, [
    [-4.5, -16.8 + stomp],
    [5.5, -16.8 + stomp],
    [3.5, -12.4 + stomp],
    [-2.5, -12.4 + stomp],
  ]);
  ctx.fillStyle = '#ef4444';
  ctx.fill();
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 0.9;
  ctx.stroke();

  // Glowing amber T-visor
  roundRectPath(ctx, -1.2, -12 + stomp, 10.6, 8.8, 2);
  ctx.fillStyle = '#050811';
  ctx.fill();
  ctx.fillStyle = '#ffab00';
  ctx.fillRect(0, -10.8 + stomp, 8.6, 2.8);
  ctx.fillRect(3.2, -8.2 + stomp, 2.5, 4.4);
  ctx.fillStyle = '#fffbeb';
  ctx.fillRect(4.2, -10.4 + stomp, 3.6, 1.4);

  // 7. Front beveled crimson-gunmetal pauldron & heavy plasma cannon gauntlet
  const frontP = ctx.createLinearGradient(5, -6 + stomp, 17, 5 + stomp);
  frontP.addColorStop(0, '#ef4444');
  frontP.addColorStop(0.55, '#b91c1c');
  frontP.addColorStop(1, '#450a0a');
  roundRectPath(ctx, 5.5, -6 + stomp, 11.2, 10.6, 3.5);
  ctx.fillStyle = frontP;
  ctx.fill();
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 1.35;
  ctx.stroke();
  drawSpecularArc(ctx, 7.2, -4.4 + stomp, 14.2, -4.4 + stomp, 0.45, 1.0);
  drawRivet(ctx, 8, 2.2 + stomp, 0.85);
  drawRivet(ctx, 14.2, 2.2 + stomp, 0.85);

  // Heavy underslung plasma rotary cannon
  ctx.save();
  ctx.translate(8, 3.5 + stomp);
  ctx.rotate(s * 0.05);
  const canGrad = ctx.createLinearGradient(0, -1, 0, 6);
  canGrad.addColorStop(0, '#64748b');
  canGrad.addColorStop(0.5, '#334155');
  canGrad.addColorStop(1, '#0f172a');
  roundRectPath(ctx, 0, -0.5, 13.5, 6.8, 2);
  ctx.fillStyle = canGrad;
  ctx.fill();
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 1.25;
  ctx.stroke();
  // Barrel cooling vents
  ctx.fillStyle = '#050811';
  ctx.fillRect(3.2, 0.8, 5.5, 1.3);
  ctx.fillRect(3.2, 3.6, 5.5, 1.3);
  // Glowing hot orange muzzle
  ctx.fillStyle = frame % 2 === 0 ? '#ff8a1e' : '#ffe082';
  ctx.fillRect(10.8, 0.8, 2.6, 4.2);
  ctx.restore();
}

// ============================================================================
// ENEMY 1: SWARMER (44x44 logical -> 128x128 supersampled, 4 frames)
// Segmented 2.5D cyber-beetle with jointed legs, snapping pincers, glowing ribs
// ============================================================================
function drawSwarmer(ctx: CanvasRenderingContext2D, frame: AnimFrame): void {
  const { s, c } = cycle4(frame);
  const legA = s * 2.8;
  const legB = c * 2.8;

  // 6 articulated jointed cyber legs
  const legSpecs: Array<[number, number, number, number, number, number]> = [
    [-6, -5.5, -10.5, -10 + legA * 0.5, -14, -13.5 + legA],
    [0, -6.5, -1, -12 + legB * 0.5, 0.5, -16 + legB],
    [5.5, -5.5, 9.5, -10.5 - legA * 0.5, 12.5, -13.5 - legA],
    [-6, 5.5, -10.5, 10 - legB * 0.5, -14, 13.5 - legB],
    [0, 6.5, -1, 12 - legA * 0.5, 0.5, 16 - legA],
    [5.5, 5.5, 9.5, 10.5 + legB * 0.5, 12.5, 13.5 + legB],
  ];
  for (const [x0, y0, xm, ym, x1, y1] of legSpecs) {
    ctx.strokeStyle = OUTLINE_COLOR;
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(xm, ym);
    ctx.lineTo(x1, y1);
    ctx.stroke();

    ctx.strokeStyle = '#ff2e7a';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // Knee joint pin
    ctx.fillStyle = '#ff9ec4';
    ctx.beginPath();
    ctx.arc(xm, ym, 1.0, 0, Math.PI * 2);
    ctx.fill();
  }

  // Serrated snapping front cyber-mandibles
  const pinch = s * 1.4;
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 3.4;
  ctx.beginPath();
  ctx.moveTo(9, -3.5);
  ctx.quadraticCurveTo(14.5, -7.2 + pinch, 17, -2 + pinch);
  ctx.moveTo(9, 3.5);
  ctx.quadraticCurveTo(14.5, 7.2 - pinch, 17, 2 - pinch);
  ctx.stroke();
  ctx.strokeStyle = '#ff9ec4';
  ctx.lineWidth = 1.8;
  ctx.stroke();

  // Rear glowing venom abdomen pod
  const abdGrad = ctx.createRadialGradient(-9, -1, 1, -9, 0, 6);
  abdGrad.addColorStop(0, '#ff9ec4');
  abdGrad.addColorStop(0.5, '#ff2e7a');
  abdGrad.addColorStop(1, '#58112d');
  ctx.fillStyle = abdGrad;
  ctx.beginPath();
  ctx.ellipse(-9.5, 0, 5.2, 4.4, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // Main segmented 2.5D carapace dome
  const bodyGrad = ctx.createRadialGradient(1, -3.5, 1.5, -0.5, 0, 12.5);
  bodyGrad.addColorStop(0, '#831843');
  bodyGrad.addColorStop(0.45, '#430d2b');
  bodyGrad.addColorStop(0.85, '#1d0719');
  bodyGrad.addColorStop(1, '#0d0410');
  ctx.fillStyle = bodyGrad;
  ctx.beginPath();
  ctx.ellipse(0, 0, 11.2, 8.6, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 1.4;
  ctx.stroke();

  // Layered armored carapace segment grooves + glowing ribs
  for (const rx of [-5.2, -1.2, 2.8]) {
    ctx.strokeStyle = OUTLINE_COLOR;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(rx, 0, 6.4, -0.88, 0.88);
    ctx.stroke();

    ctx.strokeStyle = '#ff2e7a';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.arc(rx + 0.6, 0, 6.2, -0.8, 0.8);
    ctx.stroke();
  }

  // Top-left chitin specular sheen
  ctx.strokeStyle = 'rgba(255, 195, 225, 0.42)';
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.arc(-1, -1.5, 6.8, -2.5, -1.4);
  ctx.stroke();

  // Twin luminous amber compound eyes
  for (const ey of [-3.3, 3.3]) {
    ctx.fillStyle = '#050811';
    ctx.beginPath();
    ctx.arc(7.2, ey, 2.9, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffea00';
    ctx.beginPath();
    ctx.arc(7.4, ey, 2.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(8.0, ey - 0.5, 0.85, 0, Math.PI * 2);
    ctx.fill();
  }
}

// ============================================================================
// ENEMY 2: CHARGER / RUSHER (52x52 logical -> 128x128 supersampled, 4 frames)
// Sleek crouched cyber-hound/raptor with 4-frame gallop legs, dorsal blade fins
// ============================================================================
function drawCharger(ctx: CanvasRenderingContext2D, frame: AnimFrame): void {
  const { s, c, t } = cycle4(frame);
  const stride = s * 4.2;
  const crouch = t * 1.1;

  // Articulated hydraulic hind & front legs (4-frame bounding gallop)
  const drawLeg = (pts: Array<[number, number]>, isFront: boolean) => {
    drawPolygon(ctx, pts);
    ctx.fillStyle = isFront ? '#3b1d17' : '#24110f';
    ctx.fill();
    ctx.strokeStyle = OUTLINE_COLOR;
    ctx.lineWidth = 1.3;
    ctx.stroke();
  };
  drawLeg(
    [
      [-11, 3.5 + crouch],
      [-18 - stride * 0.65, 12.5 + Math.max(0, c * 1.5)],
      [-12 - stride * 0.65, 13.5],
      [-6.5, 5.8 + crouch],
    ],
    false,
  );
  drawLeg(
    [
      [5, 3.5 + crouch],
      [14 + stride * 0.65, 12.5 + Math.max(0, -c * 1.5)],
      [8.5 + stride * 0.65, 13.5],
      [1.5, 5.8 + crouch],
    ],
    true,
  );
  // Glowing orange claw tips
  ctx.fillStyle = '#ffab00';
  ctx.fillRect(10.5 + stride * 0.65, 12, 3.6, 1.8);

  // Swept blazing-orange blade dorsal fins
  const finGrad1 = ctx.createLinearGradient(-18, -15, -6, -3);
  finGrad1.addColorStop(0, '#ffe082');
  finGrad1.addColorStop(0.5, '#ff6d00');
  finGrad1.addColorStop(1, '#9a3412');
  drawPolygon(ctx, [
    [-6, -5.5 + crouch],
    [-19.5, -15.5 + crouch],
    [-12.5, -1.5 + crouch],
  ]);
  ctx.fillStyle = finGrad1;
  ctx.fill();
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 1.25;
  ctx.stroke();

  drawPolygon(ctx, [
    [2, -6.5 + crouch],
    [-9.5, -16.5 + crouch],
    [-4, -3.5 + crouch],
  ]);
  ctx.fillStyle = '#ffab00';
  ctx.fill();
  ctx.stroke();

  // Sleek layered cyber-hound armored hull
  const hullGrad = ctx.createLinearGradient(-14, -8 + crouch, 16, 8 + crouch);
  hullGrad.addColorStop(0, '#6b2514');
  hullGrad.addColorStop(0.45, '#3b150e');
  hullGrad.addColorStop(1, '#160709');
  drawPolygon(ctx, [
    [-15, 0.5 + crouch],
    [-8, -7.8 + crouch],
    [8.5, -7.8 + crouch],
    [18.5, -1 + crouch],
    [13, 6.2 + crouch],
    [-10, 6.2 + crouch],
  ]);
  ctx.fillStyle = hullGrad;
  ctx.fill();
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 1.4;
  ctx.stroke();
  drawSpecularArc(ctx, -6.5, -6.4 + crouch, 7, -6.4 + crouch, 0.45, 1.1);

  // Glowing reactor vent slits along flank
  for (let k = 0; k < 3; k++) {
    ctx.fillStyle = k === frame % 3 ? '#fff3b0' : '#ff6d00';
    ctx.fillRect(-10 + k * 4.5, -1.5 + crouch, 3, 2.2);
  }

  // Predatory glowing visor eye
  ctx.fillStyle = '#050811';
  drawPolygon(ctx, [
    [5, -5.4 + crouch],
    [15.8, -2.2 + crouch],
    [9, 1.2 + crouch],
  ]);
  ctx.fill();
  drawPolygon(ctx, [
    [6.5, -4.4 + crouch],
    [14.5, -2 + crouch],
    [9.2, 0.4 + crouch],
  ]);
  ctx.fillStyle = '#ffe082';
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(10.5, -3 + crouch, 2.6, 1.3);

  // Metallic lower jaw & serrated cyber-fangs
  ctx.fillStyle = '#ffd54f';
  drawPolygon(ctx, [
    [9.5, 3.2 + crouch],
    [12.5, 7.6 + crouch],
    [14.2, 3 + crouch],
  ]);
  ctx.fill();
  drawPolygon(ctx, [
    [13.5, 2.8 + crouch],
    [15.8, 6.4 + crouch],
    [16.8, 2.4 + crouch],
  ]);
  ctx.fill();
}

// ============================================================================
// ENEMY 3: ASSASSIN (50x50 logical -> 128x128 supersampled, 4 frames)
// Agile cyber-mantis phantom hunter with beating cryo-wings & plasma scythes
// ============================================================================
function drawAssassin(ctx: CanvasRenderingContext2D, frame: AnimFrame): void {
  const { s, c } = cycle4(frame);
  const wingBeat = s * 3.4;
  const hover = c * 1.1;

  // Dual translucent photonic cryo-mantis wings (4-frame beat)
  drawPolygon(ctx, [
    [-2, -4 + hover],
    [-18, -16 + wingBeat + hover],
    [-13, -1 + wingBeat * 0.4 + hover],
  ]);
  const wGrad = ctx.createLinearGradient(-18, -16, -2, -1);
  wGrad.addColorStop(0, '#5eead4');
  wGrad.addColorStop(0.55, '#0d9488');
  wGrad.addColorStop(1, '#115e59');
  ctx.fillStyle = wGrad;
  ctx.fill();
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // Secondary lower wing fin
  drawPolygon(ctx, [
    [-4, 1 + hover],
    [-16, -4 - wingBeat * 0.5 + hover],
    [-12, 6 + hover],
  ]);
  ctx.fillStyle = '#14b8a6';
  ctx.fill();
  ctx.stroke();

  // Agile jointed mantis legs
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 3.2;
  ctx.beginPath();
  ctx.moveTo(-4, 5.5 + hover);
  ctx.lineTo(-9, 10.5 + hover);
  ctx.lineTo(-11.5, 15.5 + s * 1.6);
  ctx.moveTo(2, 5.5 + hover);
  ctx.lineTo(-1, 11 + hover);
  ctx.lineTo(-3, 15.5 - s * 1.6);
  ctx.stroke();
  ctx.strokeStyle = '#38f9d7';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Faceted dark-teal obsidian phantom chassis
  drawPolygon(ctx, [
    [-11, 0 + hover],
    [-3.5, -10.8 + hover],
    [9.5, -7.8 + hover],
    [13.5, 1 + hover],
    [5.5, 8.2 + hover],
    [-7.5, 6.2 + hover],
  ]);
  const bodyGrad = ctx.createLinearGradient(-10, -10 + hover, 12, 8 + hover);
  bodyGrad.addColorStop(0, '#1e5c6b');
  bodyGrad.addColorStop(0.5, '#0f3342');
  bodyGrad.addColorStop(1, '#071722');
  ctx.fillStyle = bodyGrad;
  ctx.fill();
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 1.4;
  ctx.stroke();
  drawSpecularArc(ctx, -3, -9.2 + hover, 7.5, -7 + hover, 0.55, 1.1);

  // Articulated plasma scythe forearm blade
  ctx.save();
  ctx.translate(4.5, 2.2 + hover);
  ctx.rotate(-0.18 + s * 0.2);
  const scytheGrad = ctx.createLinearGradient(0, -4, 17, -2);
  scytheGrad.addColorStop(0, '#0d9488');
  scytheGrad.addColorStop(0.5, '#38f9d7');
  scytheGrad.addColorStop(1, '#ffffff');
  drawPolygon(ctx, [
    [-1, -2.4],
    [14, -7.8],
    [17.5, -2],
    [7.5, 3.2],
  ]);
  ctx.fillStyle = scytheGrad;
  ctx.fill();
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 0.85;
  ctx.beginPath();
  ctx.moveTo(2, -2.5);
  ctx.lineTo(15.5, -5.2);
  ctx.stroke();
  ctx.restore();

  // Sharp glowing mint crescent visor eye
  drawPolygon(ctx, [
    [1.8, -6.4 + hover],
    [11.6, -4.6 + hover],
    [9.8, -0.8 + hover],
    [3.4, -2.5 + hover],
  ]);
  ctx.fillStyle = '#38f9d7';
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(6.4, -4.8 + hover, 3.0, 1.6);
}

// ============================================================================
// ENEMY 4: SHOOTER / TURRET (52x52 logical -> 128x128 supersampled, 4 frames)
// Mechanical hornet eye-drone with 4-frame spinning side rotors, red targeting
// aperture eye, and detailed twin-rail underslung pulse cannon.
// ============================================================================
function drawShooter(ctx: CanvasRenderingContext2D, frame: AnimFrame): void {
  const { s, c } = cycle4(frame);
  const hover = s * 1.4;
  const rotorWidths = [10, 5.5, 2.2, 6.8];
  const rotorW = rotorWidths[frame];

  // Twin side rotor-thruster pods
  for (const side of [-1, 1]) {
    const ry = side * 12.5 + hover * 0.5;
    // Articulated strut
    ctx.strokeStyle = OUTLINE_COLOR;
    ctx.lineWidth = 3.8;
    ctx.beginPath();
    ctx.moveTo(-2, side * 5 + hover);
    ctx.lineTo(-4, ry);
    ctx.stroke();
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 2.0;
    ctx.stroke();

    // Rotor housing pod
    roundRectPath(ctx, -9.5, ry - 3.2, 11, 6.4, 2.4);
    const podGrad = ctx.createLinearGradient(-9, ry - 3, -9, ry + 3);
    podGrad.addColorStop(0, '#475569');
    podGrad.addColorStop(1, '#1e293b');
    ctx.fillStyle = podGrad;
    ctx.fill();
    ctx.strokeStyle = OUTLINE_COLOR;
    ctx.lineWidth = 1.25;
    ctx.stroke();

    // Spinning cyan rotor blade blur
    ctx.fillStyle = frame % 2 === 0 ? '#00e5ff' : '#a5f3fc';
    ctx.fillRect(-4 - rotorW * 0.5, ry - 5.2, rotorW, 2.0);
  }

  // Underslung twin-rail pulse cannon
  roundRectPath(ctx, 1.5, 5.2 + hover, 15.5, 5.8, 2);
  const barrelGrad = ctx.createLinearGradient(2, 5 + hover, 2, 11 + hover);
  barrelGrad.addColorStop(0, '#64748b');
  barrelGrad.addColorStop(1, '#1e293b');
  ctx.fillStyle = barrelGrad;
  ctx.fill();
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 1.25;
  ctx.stroke();
  ctx.fillStyle = '#050811';
  ctx.fillRect(5, 7.2 + hover, 7.5, 1.5);
  // Glowing cyan plasma muzzle
  ctx.fillStyle = c > 0 ? '#00e5ff' : '#e0f7ff';
  ctx.fillRect(14.2, 6.4 + hover, 3.2, 3.4);

  // Armored spherical eye-drone chassis
  const hullGrad = ctx.createRadialGradient(-3.5, -4 + hover, 1.5, 0, hover, 12.5);
  hullGrad.addColorStop(0, '#366894');
  hullGrad.addColorStop(0.5, '#173454');
  hullGrad.addColorStop(1, '#081324');
  ctx.fillStyle = hullGrad;
  ctx.beginPath();
  ctx.arc(0, hover, 11.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 1.45;
  ctx.stroke();

  // Recessed armor panel seam + cyan telemetry arc
  ctx.strokeStyle = 'rgba(5, 8, 17, 0.75)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.arc(0, hover, 8.6, Math.PI * 0.55, Math.PI * 1.45);
  ctx.stroke();
  ctx.strokeStyle = '#00e5ff';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(0, hover, 8.8, Math.PI * 0.68, Math.PI * 1.32);
  ctx.stroke();

  // Menacing multi-ring red targeting lens eye
  ctx.fillStyle = '#050811';
  ctx.beginPath();
  ctx.arc(4.8, -0.5 + hover, 5.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#475569';
  ctx.lineWidth = 1.0;
  ctx.stroke();

  const eyeGrad = ctx.createRadialGradient(5.6, -1 + hover, 0.6, 5.2, -0.5 + hover, 4.2);
  eyeGrad.addColorStop(0, '#fffbeb');
  eyeGrad.addColorStop(0.35, '#ffea00');
  eyeGrad.addColorStop(0.75, '#ff1744');
  eyeGrad.addColorStop(1, '#880e4f');
  ctx.fillStyle = eyeGrad;
  ctx.beginPath();
  ctx.arc(5.2, -0.5 + hover, 3.9, 0, Math.PI * 2);
  ctx.fill();
}

// ============================================================================
// ENEMY 5: SPLITTER (54x54 logical -> 128x128 supersampled, 4 frames)
// Multi-layered translucent bio-cyber plasma slime with inner circuit hexes,
// splitting twin glowing nuclei eyes & 4-frame wiggling tendrils.
// ============================================================================
function drawSplitter(ctx: CanvasRenderingContext2D, frame: AnimFrame): void {
  const { s, c } = cycle4(frame);
  const sx = 1 + s * 0.065;
  const sy = 1 - s * 0.065;

  ctx.save();
  ctx.scale(sx, sy);

  // 4-frame wiggling bottom plasma tendrils
  const w1 = s * 3.0;
  const w2 = c * 2.8;
  ctx.fillStyle = '#7e22ce';
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 1.25;
  for (let i = -1; i <= 1; i++) {
    const ww = i === 0 ? w2 : w1 * (i < 0 ? 1 : -1);
    ctx.beginPath();
    ctx.moveTo(i * 6.5 - 3, 9);
    ctx.quadraticCurveTo(i * 7 + ww, 15.5, i * 6.5 + ww * 0.7, 19);
    ctx.quadraticCurveTo(i * 6.5 + 3, 14.5, i * 6.5 + 3, 9);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  // Outer bio-cyber dome membrane
  const slimeGrad = ctx.createRadialGradient(-4, -6, 2, 0, 1, 17);
  slimeGrad.addColorStop(0, '#d8b4fe');
  slimeGrad.addColorStop(0.4, '#9333ea');
  slimeGrad.addColorStop(0.8, '#581c87');
  slimeGrad.addColorStop(1, '#2e1065');
  ctx.beginPath();
  ctx.moveTo(-14.5, 8);
  ctx.quadraticCurveTo(-16.5, -9.5, -4.5, -14.8);
  ctx.quadraticCurveTo(8.5, -16.8, 14.8, -4);
  ctx.quadraticCurveTo(16.5, 9.5, 10.5, 12.5);
  ctx.quadraticCurveTo(0, 14.5, -10.5, 12.5);
  ctx.quadraticCurveTo(-14.5, 11.2, -14.5, 8);
  ctx.closePath();
  ctx.fillStyle = slimeGrad;
  ctx.fill();
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 1.45;
  ctx.stroke();

  // Inner suspended plasma bubbles & cyber-hex nodes
  ctx.fillStyle = 'rgba(245, 208, 254, 0.36)';
  ctx.beginPath();
  ctx.arc(-7.5, -4.5 + c * 0.8, 2.8, 0, Math.PI * 2);
  ctx.arc(-4.2, 5.2 - c * 0.8, 2.0, 0, Math.PI * 2);
  ctx.fill();

  // Glossy curved specular gel highlight on upper-left dome
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.52)';
  ctx.lineWidth = 2.0;
  ctx.beginPath();
  ctx.arc(-2.5, -3.5, 9.5, -2.5, -1.65);
  ctx.stroke();

  // Twin glowing nuclei eyes
  const sep = s * 0.6;
  for (const [ex, er] of [
    [0.5 - sep, 3.6],
    [8.4 + sep, 3.3],
  ]) {
    ctx.fillStyle = '#090414';
    ctx.beginPath();
    ctx.ellipse(ex, -1, er, er * 1.18, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#f0abfc';
    ctx.beginPath();
    ctx.arc(ex + 0.5, -1, er * 0.62, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(ex + 1.1, -1.8, er * 0.28, 0, Math.PI * 2);
    ctx.fill();
  }

  // Zig-zag energy grin
  ctx.strokeStyle = '#f0abfc';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(0, 5.5);
  ctx.lineTo(3, 7.2);
  ctx.lineTo(5.8, 5.5);
  ctx.lineTo(8.8, 7.2);
  ctx.stroke();

  ctx.restore();
}

// ============================================================================
// ENEMY 6: TANK / SHIELDER (66x66 logical -> 128x128 supersampled, 4 frames)
// Armored riot-dreadnought bot with beveled crimson-steel plates, angry crimson
// visor, marching hydraulic legs, and curved multi-layered front riot-shield.
// ============================================================================
function drawTankShielder(ctx: CanvasRenderingContext2D, frame: AnimFrame): void {
  const { s, c, t } = cycle4(frame);
  const march = t * 0.9;
  const leg = s * 2.8;

  // Back power-cell battery pack
  roundRectPath(ctx, -18.5, -6 + march, 7, 15, 2.2);
  ctx.fillStyle = '#1e293b';
  ctx.fill();
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 1.3;
  ctx.stroke();
  ctx.fillStyle = '#ff3d57';
  ctx.fillRect(-16.8, -3 + march, 3.2, 8.5);

  // Heavy marching hydraulic boots
  for (const [bx, by, front] of [
    [-11.5 - leg * 0.45, 12.2 + Math.max(0, c * 0.9), false] as const,
    [1.2 + leg * 0.45, 12.2 + Math.max(0, -c * 0.9), true] as const,
  ]) {
    roundRectPath(ctx, bx, by, 8.5, 10, 2.5);
    ctx.fillStyle = front ? '#334155' : '#1f2937';
    ctx.fill();
    ctx.strokeStyle = OUTLINE_COLOR;
    ctx.lineWidth = 1.35;
    ctx.stroke();
    ctx.fillStyle = '#991b1b';
    ctx.fillRect(bx + 1.5, by + 1.5, 5.5, 3);
  }

  // Broad armored riot torso
  const bodyGrad = ctx.createLinearGradient(-13, -5 + march, 10, 14 + march);
  bodyGrad.addColorStop(0, '#991b1b');
  bodyGrad.addColorStop(0.5, '#4c1422');
  bodyGrad.addColorStop(1, '#1b0b15');
  roundRectPath(ctx, -13.5, -5.5 + march, 23, 19.5, 5);
  ctx.fillStyle = bodyGrad;
  ctx.fill();
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 1.45;
  ctx.stroke();
  drawSpecularArc(ctx, -10, -4 + march, 5, -4 + march, 0.35, 1.0);
  drawRivet(ctx, -10.5, 10.5 + march, 0.85);
  drawRivet(ctx, 5.5, 10.5 + march, 0.85);

  // Heavy rear shoulder plate
  roundRectPath(ctx, -16.8, -9.5 + march, 9.5, 10.8, 3);
  ctx.fillStyle = '#475569';
  ctx.fill();
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 1.35;
  ctx.stroke();

  // Armored riot helmet
  const helmGrad = ctx.createLinearGradient(-10, -19.5 + march, 8, -4 + march);
  helmGrad.addColorStop(0, '#64748b');
  helmGrad.addColorStop(0.55, '#334155');
  helmGrad.addColorStop(1, '#1e293b');
  roundRectPath(ctx, -10.2, -19.5 + march, 18.6, 15.2, 5);
  ctx.fillStyle = helmGrad;
  ctx.fill();
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 1.4;
  ctx.stroke();
  drawSpecularArc(ctx, -6.5, -18 + march, 4.5, -18 + march, 0.5, 1.15);

  // Crimson angry visor
  roundRectPath(ctx, -2.2, -14.2 + march, 10.6, 5.8, 2);
  ctx.fillStyle = '#050811';
  ctx.fill();
  ctx.fillStyle = '#ff3d57';
  ctx.fillRect(-0.8, -12.8 + march, 8.0, 3.0);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(4.2, -12.5 + march, 2.4, 1.4);

  // Curved multi-layered holographic/armored front riot-shield!
  ctx.save();
  ctx.translate(15.2, 1 + march);
  drawPolygon(ctx, [
    [-2.5, -17.5],
    [4.5, -14],
    [6.8, 0],
    [4.5, 14],
    [-2.5, 17.5],
    [-5.8, 12],
    [-3.6, 0],
    [-5.8, -12],
  ]);
  const shieldGrad = ctx.createLinearGradient(-5, -17, 7, 17);
  shieldGrad.addColorStop(0, '#ff3d57');
  shieldGrad.addColorStop(0.45, '#ff8fa3');
  shieldGrad.addColorStop(0.8, '#e11d48');
  shieldGrad.addColorStop(1, '#881337');
  ctx.fillStyle = shieldGrad;
  ctx.fill();
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Metallic vertical frame ribs + bright energy viewport slit
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(-3.2, -11);
  ctx.lineTo(3.5, -9);
  ctx.moveTo(-3.2, 11);
  ctx.lineTo(3.5, 9);
  ctx.stroke();

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0.6, -7.2, 2.8, 14.4);
  ctx.restore();
}

// ============================================================================
// ENEMY 7: GOLDEN RUNNER (60x60 logical -> 128x128 supersampled, 4 frames)
// Mischievous hooded cyber-goblin carrying a bulging shaded golden loot sack
// with tied rope, spilling gold coins & 4-frame twinkling coin glints!
// ============================================================================
function drawGoldenRunner(ctx: CanvasRenderingContext2D, frame: AnimFrame): void {
  const { s, c, t } = cycle4(frame);
  const hop = t * 1.4;
  const run = s * 4.5;

  // 1. Bulging shaded golden loot sack strapped to back!
  ctx.save();
  ctx.translate(-9.5, -3 + hop);
  ctx.rotate(-0.1 + s * 0.08);
  const sackGrad = ctx.createRadialGradient(-3.5, -4, 1.8, 0, 0, 15);
  sackGrad.addColorStop(0, '#fffbeb');
  sackGrad.addColorStop(0.38, '#ffd54f');
  sackGrad.addColorStop(0.78, '#d97706');
  sackGrad.addColorStop(1, '#78350f');
  ctx.beginPath();
  ctx.ellipse(0, 0, 13.2, 11.6, 0, 0, Math.PI * 2);
  ctx.fillStyle = sackGrad;
  ctx.fill();
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 1.45;
  ctx.stroke();

  // Sack seam & tied rope knot
  ctx.strokeStyle = '#78350f';
  ctx.lineWidth = 2.0;
  ctx.beginPath();
  ctx.moveTo(6.2, -6.5);
  ctx.lineTo(10.8, -2);
  ctx.stroke();
  // Spilling gold coins peeking out near knot
  for (const [cx, cy] of [
    [9.8, -6.5],
    [12.2, -4.5],
  ]) {
    ctx.fillStyle = '#ffea00';
    ctx.beginPath();
    ctx.arc(cx, cy, 2.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = OUTLINE_COLOR;
    ctx.lineWidth = 0.8;
    ctx.stroke();
  }
  // 4-frame animated 4-point twinkling coin glint star!
  const starScale = frame % 2 === 0 ? 1.0 : 0.65;
  const glintX = frame < 2 ? -4.2 : -1.5;
  const glintY = frame < 2 ? -2.2 : 2.0;
  ctx.save();
  ctx.translate(glintX, glintY);
  ctx.scale(starScale, starScale);
  ctx.fillStyle = '#ffffff';
  drawPolygon(ctx, [
    [0, -4.8],
    [1.4, -1.4],
    [4.8, 0],
    [1.4, 1.4],
    [0, 4.8],
    [-1.4, 1.4],
    [-4.8, 0],
    [-1.4, -1.4],
  ]);
  ctx.fill();
  ctx.restore();
  ctx.restore();

  // 2. Scampering sprint boots
  for (const [fx, fy] of [
    [-4.5 - run * 0.62, 11.2 + Math.max(0, c * 1.4)],
    [4.2 + run * 0.62, 11.2 + Math.max(0, -c * 1.4)],
  ]) {
    roundRectPath(ctx, fx, fy, 6.8, 6.8, 2.4);
    ctx.fillStyle = '#452b14';
    ctx.fill();
    ctx.strokeStyle = OUTLINE_COLOR;
    ctx.lineWidth = 1.25;
    ctx.stroke();
    ctx.fillStyle = '#facc15';
    ctx.fillRect(fx + 3.4, fy + 4.4, 2.6, 1.5);
  }

  // 3. Indigo-gold cyber-goblin cloak torso
  const cloakGrad = ctx.createLinearGradient(-5, -2 + hop, 10, 12 + hop);
  cloakGrad.addColorStop(0, '#4338ca');
  cloakGrad.addColorStop(1, '#1e1b4b');
  drawPolygon(ctx, [
    [-5.5, -2 + hop],
    [9.5, -2 + hop],
    [11.5, 12.5 + hop],
    [-6.5, 12.5 + hop],
  ]);
  ctx.fillStyle = cloakGrad;
  ctx.fill();
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 1.35;
  ctx.stroke();
  // Gold belt buckle
  ctx.fillStyle = '#ffd54f';
  ctx.fillRect(-4.5, 6.5 + hop, 14, 2.2);

  // 4. Pointed cyber-goblin hood
  const hoodGrad = ctx.createLinearGradient(-4, -15 + hop, 15, 2 + hop);
  hoodGrad.addColorStop(0, '#6366f1');
  hoodGrad.addColorStop(0.55, '#3730a3');
  hoodGrad.addColorStop(1, '#1e1b4b');
  drawPolygon(ctx, [
    [-4.5, -14.8 + hop],
    [12.5, -13.5 + hop],
    [15.8, -3 + hop],
    [10.2, 2.2 + hop],
    [-3.2, 1.2 + hop],
  ]);
  ctx.fillStyle = hoodGrad;
  ctx.fill();
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 1.35;
  ctx.stroke();

  // Pointed golden goblin ear poking through hood
  drawPolygon(ctx, [
    [0, -9 + hop],
    [-7.8, -14.8 + hop],
    [1.2, -5 + hop],
  ]);
  ctx.fillStyle = '#facc15';
  ctx.fill();
  ctx.stroke();

  // Dark hood face shadow + mischievous golden eyes & cheeky grin
  roundRectPath(ctx, 3, -10.8 + hop, 10.4, 9.8, 3);
  ctx.fillStyle = '#060714';
  ctx.fill();

  ctx.fillStyle = '#ffea00';
  drawPolygon(ctx, [
    [4.5, -8.4 + hop],
    [8.4, -6.5 + hop],
    [5.2, -5.2 + hop],
  ]);
  drawPolygon(ctx, [
    [12.4, -8.4 + hop],
    [9.4, -6.5 + hop],
    [11.8, -5.2 + hop],
  ]);
  ctx.fill();

  ctx.strokeStyle = '#ffd54f';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.arc(8.6, -4 + hop, 2.8, 0.15, Math.PI - 0.15);
  ctx.stroke();
}

// ============================================================================
// ENEMY 8: HIVE CORE (68x68 logical -> 128x128 supersampled, 4 frames)
// Jagged armored crystal spire with dark metallic base plates, beveled ribs,
// pulsing glowing magenta crystal shards, and watchful central hive eye.
// ============================================================================
function drawHiveCore(ctx: CanvasRenderingContext2D, frame: AnimFrame): void {
  const { s, c } = cycle4(frame);
  const pulse = 1 + s * 0.045;

  ctx.save();
  ctx.scale(pulse, pulse);

  // Outer jagged armored spire crystal petals (6 directions)
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 - Math.PI / 6;
    ctx.save();
    ctx.rotate(a);
    const spireGrad = ctx.createLinearGradient(12, -5, 29, 5);
    spireGrad.addColorStop(0, '#ff2e7a');
    spireGrad.addColorStop(0.55, '#be185d');
    spireGrad.addColorStop(1, '#4c0519');
    drawPolygon(ctx, [
      [14, -5.5],
      [28.5 + (i % 2 === 0 ? c * 1.2 : -c * 1.2), 0],
      [14, 5.5],
    ]);
    ctx.fillStyle = spireGrad;
    ctx.fill();
    ctx.strokeStyle = OUTLINE_COLOR;
    ctx.lineWidth = 1.35;
    ctx.stroke();
    // Specular facet edge
    ctx.strokeStyle = 'rgba(255, 210, 235, 0.6)';
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(15, -3.5);
    ctx.lineTo(26.5, 0);
    ctx.stroke();
    ctx.restore();
  }

  // Heavy dark hexagonal metallic fortress base
  const outerPts: Array<[number, number]> = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    outerPts.push([Math.cos(a) * 21.5, Math.sin(a) * 21.5]);
  }
  drawPolygon(ctx, outerPts);
  const baseGrad = ctx.createRadialGradient(-5, -5, 3, 0, 0, 22);
  baseGrad.addColorStop(0, '#4c1d45');
  baseGrad.addColorStop(0.6, '#240b2c');
  baseGrad.addColorStop(1, '#100419');
  ctx.fillStyle = baseGrad;
  ctx.fill();
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 1.8;
  ctx.stroke();

  // Inner faceted glowing magenta crystal core
  const innerPts: Array<[number, number]> = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
    innerPts.push([Math.cos(a) * 13.5, Math.sin(a) * 13.5]);
  }
  drawPolygon(ctx, innerPts);
  const crysGrad = ctx.createRadialGradient(-3, -3, 1, 0, 0, 14);
  crysGrad.addColorStop(0, '#ffd1e8');
  crysGrad.addColorStop(0.45, '#ff2e7a');
  crysGrad.addColorStop(1, '#831843');
  ctx.fillStyle = crysGrad;
  ctx.fill();
  ctx.strokeStyle = '#ff9ec4';
  ctx.lineWidth = 1.3;
  ctx.stroke();

  // Watchful central hive eye
  ctx.fillStyle = '#050811';
  ctx.beginPath();
  ctx.arc(0, 0, 6.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffea00';
  ctx.beginPath();
  ctx.arc(0, 0, 4.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#050811';
  ctx.beginPath();
  ctx.ellipse(0, 0, 1.3, 3.2, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(1.6, -1.4, 1.1, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

// ============================================================================
// ENEMY 9: MINI-BOSS (92x92 logical -> 192x192 supersampled, 4 frames)
// Towering horned siege-mech juggernaut with spiked gold pauldrons, grated
// chest plasma furnace, swept bull horns, crimson-gold V-eyes & siege gauntlets
// ============================================================================
function drawMiniBoss(ctx: CanvasRenderingContext2D, frame: AnimFrame): void {
  const { s, c, t } = cycle4(frame);
  const stomp = t * 1.3;
  const armPump = s * 2.8;

  // Massive stomping hydraulic legs
  for (const side of [-1, 1]) {
    const ly = 16.5 + side * c * 1.4;
    const lx = side < 0 ? -19 : 5.5;
    const legGrad = ctx.createLinearGradient(lx, ly, lx + 13.5, ly + 15);
    legGrad.addColorStop(0, '#3b3355');
    legGrad.addColorStop(1, '#141122');
    roundRectPath(ctx, lx, ly, 13.5, 15, 3.2);
    ctx.fillStyle = legGrad;
    ctx.fill();
    ctx.strokeStyle = OUTLINE_COLOR;
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // Burnished gold armored shin plate
    const shinGrad = ctx.createLinearGradient(lx + 2, ly + 3, lx + 11, ly + 10);
    shinGrad.addColorStop(0, '#fde047');
    shinGrad.addColorStop(0.55, '#ca8a04');
    shinGrad.addColorStop(1, '#713f12');
    roundRectPath(ctx, lx + 2.5, ly + 3.5, 8.5, 6.2, 1.5);
    ctx.fillStyle = shinGrad;
    ctx.fill();
    ctx.strokeStyle = OUTLINE_COLOR;
    ctx.lineWidth = 1.0;
    ctx.stroke();
  }

  // Heavy siege chassis torso
  const torsoGrad = ctx.createLinearGradient(-19, -12 + stomp, 19, 20 + stomp);
  torsoGrad.addColorStop(0, '#6b2154');
  torsoGrad.addColorStop(0.45, '#351435');
  torsoGrad.addColorStop(1, '#14081a');
  roundRectPath(ctx, -19.5, -11 + stomp, 39, 30.5, 7);
  ctx.fillStyle = torsoGrad;
  ctx.fill();
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 1.8;
  ctx.stroke();
  drawSpecularArc(ctx, -14, -9 + stomp, 12, -9 + stomp, 0.42, 1.4);

  // Recessed glowing chest plasma furnace behind iron grate
  roundRectPath(ctx, -10, -1.5 + stomp, 20, 14, 4);
  ctx.fillStyle = '#070510';
  ctx.fill();
  ctx.strokeStyle = '#ca8a04';
  ctx.lineWidth = 1.3;
  ctx.stroke();

  const furnGrad = ctx.createRadialGradient(0, 5.5 + stomp, 1, 0, 5.5 + stomp, 8.5);
  furnGrad.addColorStop(0, '#ffffff');
  furnGrad.addColorStop(0.4, '#ffea00');
  furnGrad.addColorStop(0.8, '#ff3d00');
  furnGrad.addColorStop(1, '#7f1d1d');
  ctx.fillStyle = furnGrad;
  ctx.beginPath();
  ctx.arc(0, 5.5 + stomp, 6.8 + (frame % 2) * 0.4, 0, Math.PI * 2);
  ctx.fill();
  // Furnace iron cross-grate
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(-7, 5.5 + stomp);
  ctx.lineTo(7, 5.5 + stomp);
  ctx.moveTo(0, -1.2 + stomp);
  ctx.lineTo(0, 12.2 + stomp);
  ctx.stroke();

  // Spiked massive burnished-gold shoulder pauldrons & piston gauntlets
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.translate(side * 24, -6.5 + stomp);
    const pGrad = ctx.createLinearGradient(-9, -9, 9, 9);
    pGrad.addColorStop(0, '#fde047');
    pGrad.addColorStop(0.45, '#ca8a04');
    pGrad.addColorStop(1, '#713f12');
    roundRectPath(ctx, -9.5, -9.5, 19, 17.5, 5);
    ctx.fillStyle = pGrad;
    ctx.fill();
    ctx.strokeStyle = OUTLINE_COLOR;
    ctx.lineWidth = 1.65;
    ctx.stroke();
    drawSpecularArc(ctx, -6, -7.5, 5, -7.5, 0.55, 1.2);
    drawRivet(ctx, -5.5, 4.5, 1.0);
    drawRivet(ctx, 5.5, 4.5, 1.0);

    // Pauldron battle spike
    drawPolygon(ctx, [
      [side * 2.5, -9.5],
      [side * 13.5, -18.5],
      [side * 8.5, -3],
    ]);
    ctx.fillStyle = '#fef08a';
    ctx.fill();
    ctx.strokeStyle = OUTLINE_COLOR;
    ctx.lineWidth = 1.4;
    ctx.stroke();

    // Heavy hydraulic siege gauntlet
    const gy = 8 + side * armPump * 0.7;
    const gGrad = ctx.createLinearGradient(-7, gy, 8, gy + 14);
    gGrad.addColorStop(0, '#475569');
    gGrad.addColorStop(1, '#1e293b');
    roundRectPath(ctx, -7.5, gy, 15.5, 13.5, 4);
    ctx.fillStyle = gGrad;
    ctx.fill();
    ctx.stroke();
    // Glowing molten knuckle bar
    ctx.fillStyle = '#ff3d00';
    ctx.fillRect(-4.5, gy + 7.5, 9.5, 3.6);
    ctx.fillStyle = '#ffea00';
    ctx.fillRect(-2.5, gy + 8.3, 5.5, 1.8);
    ctx.restore();
  }

  // Horned siege helmet
  const helmGrad = ctx.createLinearGradient(-13, -27 + stomp, 13, -9 + stomp);
  helmGrad.addColorStop(0, '#4c2c63');
  helmGrad.addColorStop(0.55, '#261436');
  helmGrad.addColorStop(1, '#12081c');
  roundRectPath(ctx, -13, -27.5 + stomp, 26, 18, 6);
  ctx.fillStyle = helmGrad;
  ctx.fill();
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 1.7;
  ctx.stroke();
  drawSpecularArc(ctx, -8, -25.5 + stomp, 8, -25.5 + stomp, 0.45, 1.2);

  // Twin swept golden bull horns
  for (const side of [-1, 1]) {
    const hGrad = ctx.createLinearGradient(
      side * 9,
      -20 + stomp,
      side * 22,
      -36 + stomp,
    );
    hGrad.addColorStop(0, '#b45309');
    hGrad.addColorStop(0.5, '#facc15');
    hGrad.addColorStop(1, '#fffbeb');
    drawPolygon(ctx, [
      [side * 9.5, -23 + stomp],
      [side * 22.5, -35.5 + stomp],
      [side * 14, -15 + stomp],
    ]);
    ctx.fillStyle = hGrad;
    ctx.fill();
    ctx.strokeStyle = OUTLINE_COLOR;
    ctx.lineWidth = 1.45;
    ctx.stroke();
  }

  // Angry glowing crimson-gold V-visor eyes
  roundRectPath(ctx, -8.8, -21 + stomp, 17.6, 7.2, 2.2);
  ctx.fillStyle = '#050811';
  ctx.fill();
  drawPolygon(ctx, [
    [-7.2, -19.5 + stomp],
    [-1.2, -16.5 + stomp],
    [-6.6, -15.4 + stomp],
  ]);
  ctx.fillStyle = '#ff1744';
  ctx.fill();
  drawPolygon(ctx, [
    [7.2, -19.5 + stomp],
    [1.2, -16.5 + stomp],
    [6.6, -15.4 + stomp],
  ]);
  ctx.fill();
  ctx.fillStyle = '#ffea00';
  ctx.fillRect(-4.5, -18 + stomp, 2.2, 1.6);
  ctx.fillRect(2.3, -18 + stomp, 2.2, 1.6);
}

// ============================================================================
// ENEMY 10: BOSS — OMEGA NEXUS (136x136 logical -> 280x280 supersampled, 4 frames)
// Epic multi-layered Cyber Leviathan Dreadnought:
// - Articulated metallic winged hull (4-frame flare)
// - Recessed panel seams, rivets, top-left specular bevels
// - Golden crown horns & crimson crest spire
// - Glowing multi-ring central eye reactor + vertical slit pupil
// - Articulated side cannon pods & lower armored mandibles
// ============================================================================
function drawBossOmegaNexus(ctx: CanvasRenderingContext2D, frame: AnimFrame): void {
  const { s, c } = cycle4(frame);
  const wingFlare = s * 4.2;
  const hover = c * 1.6;

  // 1. Multi-layered articulated metallic Leviathan wings (left & right)
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.scale(side, 1);

    // Upper primary armored wing blade
    drawPolygon(ctx, [
      [16, -9 + hover],
      [53, -36 - wingFlare + hover],
      [60, -14 - wingFlare * 0.65 + hover],
      [44, -2 - wingFlare * 0.3 + hover],
      [25, 4 + hover],
    ]);
    const upperWingGrad = ctx.createLinearGradient(16, -36, 58, 4);
    upperWingGrad.addColorStop(0, '#7a1940');
    upperWingGrad.addColorStop(0.45, '#3b0e2a');
    upperWingGrad.addColorStop(0.85, '#19081b');
    upperWingGrad.addColorStop(1, '#0b0512');
    ctx.fillStyle = upperWingGrad;
    ctx.fill();
    ctx.strokeStyle = OUTLINE_COLOR;
    ctx.lineWidth = 2.0;
    ctx.stroke();

    // Recessed armored feather ribs inside upper wing
    ctx.strokeStyle = 'rgba(5, 8, 17, 0.8)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(26, -12 + hover);
    ctx.lineTo(52, -23 - wingFlare * 0.8 + hover);
    ctx.moveTo(27, -5 + hover);
    ctx.lineTo(48, -11 - wingFlare * 0.5 + hover);
    ctx.stroke();

    // Glowing crimson neon wing leading edge
    ctx.strokeStyle = '#ff2e7a';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(22, -11 + hover);
    ctx.lineTo(51, -32 - wingFlare + hover);
    ctx.lineTo(56, -14 - wingFlare * 0.65 + hover);
    ctx.stroke();
    // Bright white-pink highlight along leading tip
    ctx.strokeStyle = 'rgba(255, 220, 235, 0.72)';
    ctx.lineWidth = 1.0;
    ctx.beginPath();
    ctx.moveTo(32, -18 + hover);
    ctx.lineTo(51, -32 - wingFlare + hover);
    ctx.stroke();

    // Lower secondary wing blade
    drawPolygon(ctx, [
      [19, 6 + hover],
      [51, 13 + wingFlare * 0.5 + hover],
      [40, 32 + wingFlare * 0.75 + hover],
      [16, 20 + hover],
    ]);
    const lowerWingGrad = ctx.createLinearGradient(18, 6, 48, 30);
    lowerWingGrad.addColorStop(0, '#4a1130');
    lowerWingGrad.addColorStop(1, '#160618');
    ctx.fillStyle = lowerWingGrad;
    ctx.fill();
    ctx.strokeStyle = OUTLINE_COLOR;
    ctx.lineWidth = 1.8;
    ctx.stroke();

    // Articulated side rail-cannon pod
    const podGrad = ctx.createLinearGradient(28, 3 + hover, 42, 23 + hover);
    podGrad.addColorStop(0, '#64748b');
    podGrad.addColorStop(0.5, '#334155');
    podGrad.addColorStop(1, '#0f172a');
    roundRectPath(ctx, 28, 3 + hover, 14, 21, 4);
    ctx.fillStyle = podGrad;
    ctx.fill();
    ctx.strokeStyle = OUTLINE_COLOR;
    ctx.lineWidth = 1.8;
    ctx.stroke();
    drawRivet(ctx, 31.5, 6.5 + hover, 1.0);
    drawRivet(ctx, 38.5, 6.5 + hover, 1.0);
    // Cannon charging muzzle
    ctx.fillStyle = frame % 2 === 0 ? '#ffea00' : '#ff1744';
    ctx.fillRect(31.2, 20.5 + hover, 7.6, 4.2);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(33.2, 21.5 + hover, 3.6, 2.0);

    ctx.restore();
  }

  // 2. Central Cyber Leviathan Dreadnought Armored Hull
  drawPolygon(ctx, [
    [0, -37 + hover],
    [24, -24 + hover],
    [31, 2 + hover],
    [20, 30 + hover],
    [0, 42 + hover],
    [-20, 30 + hover],
    [-31, 2 + hover],
    [-24, -24 + hover],
  ]);
  const hullGrad = ctx.createLinearGradient(-24, -36 + hover, 24, 42 + hover);
  hullGrad.addColorStop(0, '#6e193d');
  hullGrad.addColorStop(0.38, '#380e28');
  hullGrad.addColorStop(0.75, '#1c081b');
  hullGrad.addColorStop(1, '#0c0412');
  ctx.fillStyle = hullGrad;
  ctx.fill();
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 2.2;
  ctx.stroke();

  // Layered beveled dorsal carapace plates & rivets
  ctx.strokeStyle = 'rgba(255, 195, 225, 0.35)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(-21, -22 + hover);
  ctx.lineTo(0, -34 + hover);
  ctx.lineTo(21, -22 + hover);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(5, 8, 17, 0.8)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(-27, 2 + hover);
  ctx.lineTo(-18, -7 + hover);
  ctx.moveTo(27, 2 + hover);
  ctx.lineTo(18, -7 + hover);
  ctx.moveTo(-18, 25 + hover);
  ctx.lineTo(0, 35 + hover);
  ctx.lineTo(18, 25 + hover);
  ctx.stroke();
  drawRivet(ctx, -20, -14 + hover, 1.2);
  drawRivet(ctx, 20, -14 + hover, 1.2);
  drawRivet(ctx, -23, 9 + hover, 1.2);
  drawRivet(ctx, 23, 9 + hover, 1.2);

  // 3. Gleaming Golden Crown Horns & Crimson Crest Spire
  for (const side of [-1, 1]) {
    const hornGrad = ctx.createLinearGradient(
      side * 8,
      -26 + hover,
      side * 24,
      -52 + hover,
    );
    hornGrad.addColorStop(0, '#b45309');
    hornGrad.addColorStop(0.5, '#ffea00');
    hornGrad.addColorStop(1, '#fffbeb');
    drawPolygon(ctx, [
      [side * 8, -30 + hover],
      [side * 25, -51 + hover],
      [side * 18, -23 + hover],
    ]);
    ctx.fillStyle = hornGrad;
    ctx.fill();
    ctx.strokeStyle = OUTLINE_COLOR;
    ctx.lineWidth = 1.8;
    ctx.stroke();
  }
  drawPolygon(ctx, [
    [0, -54 + hover],
    [7.2, -31 + hover],
    [0, -25 + hover],
    [-7.2, -31 + hover],
  ]);
  const spireGrad = ctx.createLinearGradient(0, -54 + hover, 0, -25 + hover);
  spireGrad.addColorStop(0, '#ffea00');
  spireGrad.addColorStop(0.45, '#ff1744');
  spireGrad.addColorStop(1, '#880e4f');
  ctx.fillStyle = spireGrad;
  ctx.fill();
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 1.7;
  ctx.stroke();

  // 4. Recessed Dark Visor Cavity & Glowing Multi-Ring Central Eye Reactor
  drawPolygon(ctx, [
    [-20, -7 + hover],
    [0, -16 + hover],
    [20, -7 + hover],
    [15, 13 + hover],
    [0, 19 + hover],
    [-15, 13 + hover],
  ]);
  ctx.fillStyle = '#040610';
  ctx.fill();
  ctx.strokeStyle = '#ff2e7a';
  ctx.lineWidth = 1.8;
  ctx.stroke();

  // Outer reactor mechanical ring
  ctx.strokeStyle = 'rgba(255, 234, 0, 0.55)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(0, 1.5 + hover, 13.5, 0, Math.PI * 2);
  ctx.stroke();

  // Glowing multi-ring Leviathan eye
  const eyeRy = 8.4 + Math.abs(s) * 1.4;
  const eyeGrad = ctx.createRadialGradient(0, 1.5 + hover, 1.5, 0, 1.5 + hover, 14);
  eyeGrad.addColorStop(0, '#ffffff');
  eyeGrad.addColorStop(0.3, '#ffea00');
  eyeGrad.addColorStop(0.68, '#ff1744');
  eyeGrad.addColorStop(1, '#880e4f');
  ctx.fillStyle = eyeGrad;
  ctx.beginPath();
  ctx.ellipse(0, 1.5 + hover, 13.2, eyeRy, 0, 0, Math.PI * 2);
  ctx.fill();

  // Inner reactor aperture ring
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.arc(0, 1.5 + hover, 6.2, 0, Math.PI * 2);
  ctx.stroke();

  // Vertical cyber-dragon slit pupil & crisp specular gleam
  ctx.fillStyle = '#050811';
  ctx.beginPath();
  ctx.ellipse(0, 1.5 + hover, 2.7, 6.8, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(4.2, -1.6 + hover, 2.2, 0, Math.PI * 2);
  ctx.fill();

  // 5. Lower jaw armored mandibles / fangs
  for (const side of [-1, 1]) {
    drawPolygon(ctx, [
      [side * 13, 22 + hover],
      [side * 8.5, 34 + hover],
      [side * 3.5, 24 + hover],
    ]);
    ctx.fillStyle = '#ffea00';
    ctx.fill();
    ctx.strokeStyle = OUTLINE_COLOR;
    ctx.lineWidth = 1.3;
    ctx.stroke();
  }
}

// ============================================================================
// DYNAMIC BOSS PHASE 2 & PHASE 3 LAYER HELPER
// Called by NeonRenderer so OMEGA NEXUS visually escalates across phases!
// ============================================================================
export function drawBossPhaseOverlay(
  ctx: CanvasRenderingContext2D,
  bossPhase: number,
  time: number,
  scale: number,
  isFlashing: boolean,
  layer: 'under' | 'over',
): void {
  if (bossPhase < 2 || isFlashing) return;

  ctx.save();
  ctx.scale(scale, scale);
  const pulse = 0.5 + 0.5 * Math.sin(time * 9.5);

  if (layer === 'under') {
    if (bossPhase >= 3) {
      // PHASE 3: Blazing molten gold-red overdrive energy wings flaring outward!
      const wingSpread = 6 + Math.sin(time * 12) * 5;
      for (const side of [-1, 1]) {
        ctx.save();
        ctx.scale(side, 1);
        const wGrad = ctx.createLinearGradient(22, -10, 82, -52);
        wGrad.addColorStop(0, 'rgba(255, 234, 0, 0.78)');
        wGrad.addColorStop(0.45, 'rgba(255, 82, 24, 0.58)');
        wGrad.addColorStop(1, 'rgba(255, 23, 68, 0)');

        // Upper plasma overdrive wing feather
        drawPolygon(ctx, [
          [24, -14],
          [76 + wingSpread, -56 - wingSpread * 0.6],
          [86 + wingSpread, -22 - wingSpread * 0.3],
          [52, -4],
        ]);
        ctx.fillStyle = wGrad;
        ctx.fill();
        ctx.strokeStyle = `rgba(255, 240, 140, ${0.55 + pulse * 0.35})`;
        ctx.lineWidth = 2.0;
        ctx.stroke();

        // Lower overdrive energy plume wing
        drawPolygon(ctx, [
          [24, 10],
          [74 + wingSpread * 0.7, 16 + wingSpread * 0.5],
          [54 + wingSpread * 0.5, 44 + wingSpread * 0.6],
          [20, 24],
        ]);
        ctx.fillStyle = wGrad;
        ctx.fill();
        ctx.restore();
      }
    } else if (bossPhase === 2) {
      // PHASE 2: Pulsing crimson rage wing halo
      ctx.strokeStyle = `rgba(255, 23, 68, ${0.42 + pulse * 0.35})`;
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.arc(0, 0, 56 + pulse * 5, 0, Math.PI * 2);
      ctx.stroke();
    }
  } else {
    // 'over' layer: crimson fracture cracks on hull (Phase 2 & 3) + orbiting cannons (Phase 3)
    const crackColor =
      bossPhase >= 3
        ? `rgba(255, 234, 0, ${0.72 + pulse * 0.28})`
        : `rgba(255, 42, 92, ${0.65 + pulse * 0.32})`;

    ctx.strokeStyle = crackColor;
    ctx.lineWidth = bossPhase >= 3 ? 2.4 : 2.0;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    // Glowing armor fracture cracks radiating across hull & wings
    ctx.beginPath();
    ctx.moveTo(-22, -18);
    ctx.lineTo(-12, -10);
    ctx.lineTo(-16, 4);
    ctx.lineTo(-8, 16);

    ctx.moveTo(22, -18);
    ctx.lineTo(12, -10);
    ctx.lineTo(16, 4);
    ctx.lineTo(8, 16);

    ctx.moveTo(-30, -14);
    ctx.lineTo(-44, -22);
    ctx.moveTo(30, -14);
    ctx.lineTo(44, -22);
    ctx.stroke();

    // Hot white inner core on cracks
    ctx.strokeStyle = `rgba(255, 255, 255, ${0.4 + pulse * 0.4})`;
    ctx.lineWidth = 0.9;
    ctx.stroke();

    if (bossPhase >= 3) {
      // PHASE 3: Orbiting articulated twin side plasma cannons!
      for (let i = 0; i < 2; i++) {
        const ang = time * 2.1 + i * Math.PI;
        const ox = Math.cos(ang) * 66;
        const oy = Math.sin(ang) * 44;

        ctx.save();
        ctx.translate(ox, oy);
        ctx.rotate(ang + Math.PI * 0.5);

        // Energy tether beam to Boss core
        ctx.strokeStyle = 'rgba(255, 190, 40, 0.36)';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(0, 26);
        ctx.stroke();

        // Armored orbiting cannon drone
        roundRectPath(ctx, -6.5, -10, 13, 20, 3.5);
        ctx.fillStyle = '#1e1b2e';
        ctx.fill();
        ctx.strokeStyle = OUTLINE_COLOR;
        ctx.lineWidth = 1.8;
        ctx.stroke();

        // Gold trim & glowing molten cannon core
        ctx.strokeStyle = '#ffea00';
        ctx.lineWidth = 1.4;
        ctx.strokeRect(-4.5, -7, 9, 14);
        ctx.fillStyle = pulse > 0.5 ? '#ffffff' : '#ff3d00';
        ctx.beginPath();
        ctx.arc(0, -10, 3.8 + pulse * 1.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }
  }

  ctx.restore();
}

// ============================================================================
// ICONIC PICKUP SPRITES (32x32 logical -> 64x64 supersampled, crisp #050811 outline)
// High-contrast silhouettes & faceted highlights so every drop reads instantly!
// ============================================================================

/** 1. Tier 1 XP: Sharp faceted cyan diamond energy crystal shard */
function drawPickupXpSmall(ctx: CanvasRenderingContext2D): void {
  // Base diamond silhouette
  const top: [number, number] = [0, -12.5];
  const right: [number, number] = [9.2, 0];
  const bottom: [number, number] = [0, 12.5];
  const left: [number, number] = [-9.2, 0];

  // Upper-left bright facet
  drawPolygon(ctx, [top, [0, 0], left]);
  ctx.fillStyle = '#a5f3fc';
  ctx.fill();

  // Upper-right radiant cyan facet
  drawPolygon(ctx, [top, right, [0, 0]]);
  ctx.fillStyle = '#00f0ff';
  ctx.fill();

  // Lower-left mid-teal facet
  drawPolygon(ctx, [left, [0, 0], bottom]);
  ctx.fillStyle = '#06b6d4';
  ctx.fill();

  // Lower-right deep shaded facet
  drawPolygon(ctx, [[0, 0], right, bottom]);
  ctx.fillStyle = '#0369a1';
  ctx.fill();

  // Inner bright core lozenge
  drawPolygon(ctx, [
    [0, -6.4],
    [4.4, 0],
    [0, 6.4],
    [-4.4, 0],
  ]);
  ctx.fillStyle = '#e0faff';
  ctx.fill();

  // Outer crystal seam & crisp central specular glint
  drawPolygon(ctx, [top, right, bottom, left]);
  ctx.strokeStyle = '#0c4a6e';
  ctx.lineWidth = 1.0;
  ctx.stroke();

  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  ctx.moveTo(-4.8, -4.4);
  ctx.lineTo(0, -10.4);
  ctx.stroke();

  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(-1.2, -3.2, 1.4, 0, Math.PI * 2);
  ctx.fill();
}

/** 2. Tier 2 XP: Bright emerald hexagonal energy prism with white inner core facet */
function drawPickupXpMid(ctx: CanvasRenderingContext2D): void {
  const r = 11.8;
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < 6; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 3;
    pts.push([Math.cos(a) * r, Math.sin(a) * r]);
  }

  // Faceted hexagonal bevel triangles
  const facetColors = [
    '#6ee7b7',
    '#2dff92',
    '#10b981',
    '#047857',
    '#059669',
    '#a7f3d0',
  ];
  for (let i = 0; i < 6; i++) {
    const next = (i + 1) % 6;
    drawPolygon(ctx, [[0, 0], pts[i], pts[next]]);
    ctx.fillStyle = facetColors[i];
    ctx.fill();
  }

  // Crisp inner elevated hexagonal table
  const innerPts: Array<[number, number]> = [];
  for (let i = 0; i < 6; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 3;
    innerPts.push([Math.cos(a) * 6.5, Math.sin(a) * 6.5]);
  }
  const coreGrad = ctx.createLinearGradient(-5, -6, 5, 6);
  coreGrad.addColorStop(0, '#ffffff');
  coreGrad.addColorStop(0.5, '#6ee7b7');
  coreGrad.addColorStop(1, '#10b981');
  drawPolygon(ctx, innerPts);
  ctx.fillStyle = coreGrad;
  ctx.fill();
  ctx.strokeStyle = '#065f46';
  ctx.lineWidth = 0.9;
  ctx.stroke();

  // Pure white inner diamond core glint
  drawPolygon(ctx, [
    [0, -4.4],
    [3.6, 0],
    [0, 4.4],
    [-3.6, 0],
  ]);
  ctx.fillStyle = '#ffffff';
  ctx.fill();

  // Outer emerald rim & top-left specular arc
  drawPolygon(ctx, pts);
  ctx.strokeStyle = '#064e3b';
  ctx.lineWidth = 1.0;
  ctx.stroke();

  drawSpecularArc(ctx, pts[5][0] * 0.85, pts[5][1] * 0.85, pts[0][0] * 0.85, pts[0][1] * 0.85, 0.9, 1.35);
}

/** 3. Tier 3 XP: Radiant violet-gold 4-point star crystal */
function drawPickupXpLarge(ctx: CanvasRenderingContext2D): void {
  // Diagonal secondary gold crystal spikes behind main star
  const diagR = 9.0;
  const diagIn = 3.2;
  const diagPts: Array<[number, number]> = [];
  for (let i = 0; i < 8; i++) {
    const a = Math.PI / 4 + (i * Math.PI) / 4;
    const rad = i % 2 === 0 ? diagR : diagIn;
    diagPts.push([Math.cos(a) * rad, Math.sin(a) * rad]);
  }
  drawPolygon(ctx, diagPts);
  const goldGrad = ctx.createLinearGradient(-8, -8, 8, 8);
  goldGrad.addColorStop(0, '#fff7cc');
  goldGrad.addColorStop(0.5, '#ffd54f');
  goldGrad.addColorStop(1, '#d97706');
  ctx.fillStyle = goldGrad;
  ctx.fill();
  ctx.strokeStyle = '#78350f';
  ctx.lineWidth = 0.8;
  ctx.stroke();

  // Primary 4-point radiant violet-gold star crystal
  const outer = 13.0;
  const inner = 4.5;
  const starPts: Array<[number, number]> = [];
  for (let i = 0; i < 8; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 4;
    const rad = i % 2 === 0 ? outer : inner;
    starPts.push([Math.cos(a) * rad, Math.sin(a) * rad]);
  }

  // Faceted star quadrants (bright violet-gold top-left -> rich amethyst bottom-right)
  const qColors = ['#f5d0fe', '#e879f9', '#d946ef', '#a21caf', '#9333ea', '#c084fc', '#fde68a', '#ffd54f'];
  for (let i = 0; i < 8; i++) {
    const next = (i + 1) % 8;
    drawPolygon(ctx, [[0, 0], starPts[i], starPts[next]]);
    ctx.fillStyle = qColors[i];
    ctx.fill();
  }

  drawPolygon(ctx, starPts);
  ctx.strokeStyle = '#4a044e';
  ctx.lineWidth = 0.9;
  ctx.stroke();

  // Golden halo ring around core
  ctx.strokeStyle = '#ffd54f';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(0, 0, 4.4, 0, Math.PI * 2);
  ctx.stroke();

  // Blazing white diamond core
  drawPolygon(ctx, [
    [0, -4.2],
    [4.2, 0],
    [0, 4.2],
    [-4.2, 0],
  ]);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
}

/** 4. Gold: Thick embossed golden cyber-coin with dark metallic rim, inner ring & crisp ¥ emblem */
function drawPickupGold(ctx: CanvasRenderingContext2D): void {
  // 2.5D thick coin lower edge depth
  ctx.fillStyle = '#92400e';
  ctx.beginPath();
  ctx.arc(0, 1.8, 11.2, 0, Math.PI * 2);
  ctx.fill();

  // Outer golden coin face
  const coinGrad = ctx.createLinearGradient(-9, -11, 9, 10);
  coinGrad.addColorStop(0, '#fff7cc');
  coinGrad.addColorStop(0.32, '#ffd54f');
  coinGrad.addColorStop(0.72, '#f59e0b');
  coinGrad.addColorStop(1, '#b45309');
  ctx.fillStyle = coinGrad;
  ctx.beginPath();
  ctx.arc(0, -0.4, 11.2, 0, Math.PI * 2);
  ctx.fill();

  // Dark metallic rim seam
  ctx.strokeStyle = '#451a03';
  ctx.lineWidth = 1.3;
  ctx.stroke();

  // Recessed inner metallic coin ring
  const innerGrad = ctx.createRadialGradient(-2.5, -3.5, 1.5, 0, -0.4, 8.6);
  innerGrad.addColorStop(0, '#fef08a');
  innerGrad.addColorStop(0.6, '#eab308');
  innerGrad.addColorStop(1, '#a16207');
  ctx.fillStyle = innerGrad;
  ctx.beginPath();
  ctx.arc(0, -0.4, 8.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#713f12';
  ctx.lineWidth = 1.1;
  ctx.stroke();

  // Crisp embossed dark shadow + bright gold-white '¥' cyber-credit emblem
  const drawYen = (ox: number, oy: number, color: string, lw: number) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = lw;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    // V top arms
    ctx.moveTo(-4.0 + ox, -5.2 + oy);
    ctx.lineTo(0 + ox, -0.4 + oy);
    ctx.lineTo(4.0 + ox, -5.2 + oy);
    // Vertical stem
    ctx.moveTo(0 + ox, -0.4 + oy);
    ctx.lineTo(0 + ox, 5.4 + oy);
    // Twin horizontal currency bars
    ctx.moveTo(-3.8 + ox, 0.8 + oy);
    ctx.lineTo(3.8 + ox, 0.8 + oy);
    ctx.moveTo(-3.4 + ox, 3.2 + oy);
    ctx.lineTo(3.4 + ox, 3.2 + oy);
    ctx.stroke();
  };
  drawYen(0.6, 0.8, '#713f12', 2.3);
  drawYen(0, 0, '#fffbeb', 1.8);

  // Top-left glossy coin rim highlight
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.arc(0, -0.4, 9.8, -Math.PI * 0.82, -Math.PI * 0.28);
  ctx.stroke();
}

/** 5. Medkit: Crisp white-and-emerald tactical medical crate with bold glowing green '+' cross */
function drawPickupMedkit(ctx: CanvasRenderingContext2D): void {
  // Top metallic carry handle
  roundRectPath(ctx, -5.0, -12.6, 10.0, 4.6, 1.8);
  ctx.fillStyle = '#334155';
  ctx.fill();
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.fillStyle = '#050811';
  ctx.fillRect(-2.6, -11.0, 5.2, 2.0);

  // 2.5D lower armored base shadow lip
  roundRectPath(ctx, -12.2, -7.2, 24.4, 19.6, 3.8);
  ctx.fillStyle = '#475569';
  ctx.fill();

  // Crisp white/silver tactical medical crate body
  const crateGrad = ctx.createLinearGradient(-12, -9, 12, 11);
  crateGrad.addColorStop(0, '#ffffff');
  crateGrad.addColorStop(0.55, '#e2e8f0');
  crateGrad.addColorStop(1, '#94a3b8');
  roundRectPath(ctx, -12.2, -9.0, 24.4, 19.2, 3.8);
  ctx.fillStyle = crateGrad;
  ctx.fill();
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // Tactical emerald corner bumper bands
  ctx.fillStyle = '#059669';
  ctx.fillRect(-11.8, -8.5, 4.2, 3.0);
  ctx.fillRect(7.6, -8.5, 4.2, 3.0);
  ctx.fillRect(-11.8, 6.8, 4.2, 3.0);
  ctx.fillRect(7.6, 6.8, 4.2, 3.0);

  // Dark recessed center badge behind medical cross
  roundRectPath(ctx, -8.4, -6.2, 16.8, 13.6, 2.8);
  ctx.fillStyle = '#0b1926';
  ctx.fill();

  // Bold glowing emerald '+' medical cross
  ctx.fillStyle = '#047857';
  ctx.fillRect(-2.8, -5.0, 5.6, 11.4);
  ctx.fillRect(-6.0, -1.8, 12.0, 5.0);

  ctx.fillStyle = '#2cff88';
  ctx.fillRect(-2.1, -4.6, 4.2, 10.2);
  ctx.fillRect(-5.3, -1.4, 10.6, 3.8);

  // Crisp white specular cross highlight
  ctx.fillStyle = '#d1fae5';
  ctx.fillRect(-1.4, -3.9, 1.5, 8.2);
  ctx.fillRect(-4.6, -0.9, 8.4, 1.3);

  // Top edge specular highlight on crate lid
  drawSpecularArc(ctx, -8.0, -7.8, 8.0, -7.8, 0.9, 1.2);
}

/** 6. Magnet: Iconic U-shaped Horseshoe Magnet (red arch + silver tips + electric-blue arc) */
function drawPickupMagnet(ctx: CanvasRenderingContext2D): void {
  ctx.save();
  ctx.translate(0, 1.2);

  // Outer red horseshoe U-arch (arms pointing upward for unmistakable magnetic pull silhouette)
  const archGrad = ctx.createLinearGradient(-11, -6, 11, 11);
  archGrad.addColorStop(0, '#ff4d6d');
  archGrad.addColorStop(0.45, '#ef233c');
  archGrad.addColorStop(1, '#991b1b');

  // Draw thick U-shaped polygon via stroked open path? Use filled path so bevel & tips stay ultra-crisp!
  ctx.beginPath();
  ctx.arc(0, 0.5, 11.2, 0, Math.PI, false); // outer bottom semicircle
  ctx.lineTo(-11.2, -5.0);
  ctx.lineTo(-5.4, -5.0);
  ctx.lineTo(-5.4, 0.5);
  ctx.arc(0, 0.5, 5.4, Math.PI, 0, true); // inner bottom semicircle
  ctx.lineTo(5.4, -5.0);
  ctx.lineTo(11.2, -5.0);
  ctx.closePath();
  ctx.fillStyle = archGrad;
  ctx.fill();
  ctx.strokeStyle = '#450a0a';
  ctx.lineWidth = 1.1;
  ctx.stroke();

  // Glossy specular ridge along outer red horseshoe curve
  ctx.strokeStyle = 'rgba(255, 200, 210, 0.65)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.arc(0, 0.5, 9.2, Math.PI * 0.18, Math.PI * 0.82);
  ctx.stroke();

  // Gleaming silver-chrome magnetic pole tips (left & right)
  for (const side of [-1, 1]) {
    const tx = side < 0 ? -11.4 : 5.2;
    const tipGrad = ctx.createLinearGradient(tx, -11.5, tx + 6.2, -4.5);
    tipGrad.addColorStop(0, '#ffffff');
    tipGrad.addColorStop(0.5, '#cbd5e1');
    tipGrad.addColorStop(1, '#64748b');
    roundRectPath(ctx, tx, -11.2, 6.2, 6.6, 1.3);
    ctx.fillStyle = tipGrad;
    ctx.fill();
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 1.1;
    ctx.stroke();

    // Metallic bevel highlight on pole tip
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(tx + 1.1, -10.0, 2.0, 4.2);
  }

  // Crackling electric-blue energy arc leaping between the two silver tips!
  ctx.strokeStyle = '#00f0ff';
  ctx.lineWidth = 3.2;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-6.2, -9.2);
  ctx.lineTo(-2.4, -12.6);
  ctx.lineTo(0.2, -8.2);
  ctx.lineTo(3.2, -12.4);
  ctx.lineTo(6.2, -9.2);
  ctx.stroke();

  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1.3;
  ctx.stroke();

  ctx.restore();
}

/** 7. EMP Nuke: Bold black-and-yellow hazard EMP Bomb orb with lightning core & red detonator cap */
function drawPickupEmpNuke(ctx: CanvasRenderingContext2D): void {
  // Side metallic stabilizer fins
  for (const side of [-1, 1]) {
    drawPolygon(ctx, [
      [side * 9.5, -2.5],
      [side * 13.0, -5.0],
      [side * 13.0, 4.5],
      [side * 9.5, 3.0],
    ]);
    ctx.fillStyle = '#334155';
    ctx.fill();
    ctx.strokeStyle = OUTLINE_COLOR;
    ctx.lineWidth = 1.0;
    ctx.stroke();
  }

  // Top metallic collar + glowing crimson detonator cap
  roundRectPath(ctx, -4.6, -12.0, 9.2, 4.2, 1.2);
  ctx.fillStyle = '#475569';
  ctx.fill();
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 1.1;
  ctx.stroke();

  const capGrad = ctx.createRadialGradient(-1, -12.5, 0.5, 0, -11.8, 4.2);
  capGrad.addColorStop(0, '#fff1f2');
  capGrad.addColorStop(0.35, '#ff1744');
  capGrad.addColorStop(1, '#991b1b');
  ctx.fillStyle = capGrad;
  ctx.beginPath();
  ctx.arc(0, -11.5, 3.3, Math.PI, 0, false);
  ctx.lineTo(3.3, -10.8);
  ctx.lineTo(-3.3, -10.8);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.lineWidth = 0.9;
  ctx.stroke();

  // Main black-steel EMP bomb sphere
  const orbGrad = ctx.createRadialGradient(-3.5, -3.0, 1.5, 0, 1.2, 11.4);
  orbGrad.addColorStop(0, '#475569');
  orbGrad.addColorStop(0.45, '#1e293b');
  orbGrad.addColorStop(1, '#090e1c');
  ctx.fillStyle = orbGrad;
  ctx.beginPath();
  ctx.arc(0, 1.2, 10.8, 0, Math.PI * 2);
  ctx.fill();

  // Bold yellow-and-black hazard stripe band clipped inside sphere
  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 1.2, 10.4, 0, Math.PI * 2);
  ctx.clip();

  ctx.fillStyle = '#ffe600';
  ctx.fillRect(-12, -2.6, 24, 7.6);
  ctx.fillStyle = '#090e1c';
  for (let x = -14; x <= 14; x += 6.2) {
    drawPolygon(ctx, [
      [x, -2.8],
      [x + 3.0, -2.8],
      [x + 0.4, 5.2],
      [x - 2.6, 5.2],
    ]);
    ctx.fill();
  }
  ctx.restore();

  // Outer sphere border
  ctx.strokeStyle = '#050811';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.arc(0, 1.2, 10.8, 0, Math.PI * 2);
  ctx.stroke();

  // Glowing central EMP lightning emblem disc
  ctx.fillStyle = '#090e1c';
  ctx.beginPath();
  ctx.arc(0, 1.2, 5.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#ffe600';
  ctx.lineWidth = 1.4;
  ctx.stroke();

  // Sharp lightning bolt inside core
  drawPolygon(ctx, [
    [1.0, -3.4],
    [-2.8, 1.4],
    [0.2, 1.4],
    [-1.2, 5.8],
    [3.0, 0.8],
    [0.0, 0.8],
  ]);
  ctx.fillStyle = '#fffbeb';
  ctx.fill();
}

/** 8. Chest: Ornate Golden Cyber Treasure Chest with dark armored straps & cyan gem clasp */
function drawPickupChest(ctx: CanvasRenderingContext2D): void {
  // Lower armored chest base
  const baseGrad = ctx.createLinearGradient(-12, -1, 12, 11);
  baseGrad.addColorStop(0, '#d97706');
  baseGrad.addColorStop(0.5, '#92400e');
  baseGrad.addColorStop(1, '#451a03');
  roundRectPath(ctx, -12.6, -1.0, 25.2, 12.2, 2.4);
  ctx.fillStyle = baseGrad;
  ctx.fill();
  ctx.strokeStyle = '#451a03';
  ctx.lineWidth = 1.1;
  ctx.stroke();

  // Vaulted golden cyber chest lid
  const lidGrad = ctx.createLinearGradient(0, -11.5, 0, 0.5);
  lidGrad.addColorStop(0, '#fff7cc');
  lidGrad.addColorStop(0.35, '#ffd54f');
  lidGrad.addColorStop(0.75, '#f59e0b');
  lidGrad.addColorStop(1, '#b45309');
  ctx.beginPath();
  ctx.moveTo(-13.0, -1.0);
  ctx.lineTo(-11.4, -9.2);
  ctx.quadraticCurveTo(0, -13.0, 11.4, -9.2);
  ctx.lineTo(13.0, -1.0);
  ctx.closePath();
  ctx.fillStyle = lidGrad;
  ctx.fill();
  ctx.strokeStyle = '#451a03';
  ctx.lineWidth = 1.1;
  ctx.stroke();

  // Gleaming lid highlight bar
  drawSpecularArc(ctx, -8.2, -8.4, 8.2, -8.4, 0.92, 1.6);

  // Dark gunmetal armored vertical reinforcing straps with rivets
  for (const sx of [-8.8, 5.4]) {
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(sx, -10.2, 3.4, 21.0);
    ctx.strokeStyle = '#050811';
    ctx.lineWidth = 0.9;
    ctx.strokeRect(sx, -10.2, 3.4, 21.0);

    // Metallic strap highlights / rivets
    drawRivet(ctx, sx + 1.7, -6.5, 0.85);
    drawRivet(ctx, sx + 1.7, 7.2, 0.85);
  }

  // Thick horizontal gold seam lip between lid and base
  ctx.fillStyle = '#ffd54f';
  ctx.fillRect(-13.0, -2.0, 26.0, 2.6);
  ctx.strokeStyle = '#451a03';
  ctx.lineWidth = 0.9;
  ctx.strokeRect(-13.0, -2.0, 26.0, 2.6);

  // Ornate central lock plate + glowing faceted cyan gem clasp!
  roundRectPath(ctx, -4.4, -4.8, 8.8, 8.8, 2.2);
  ctx.fillStyle = '#0f172a';
  ctx.fill();
  ctx.strokeStyle = '#ffd54f';
  ctx.lineWidth = 1.4;
  ctx.stroke();

  // Faceted cyan diamond gem in center of lock
  drawPolygon(ctx, [
    [0, -3.4],
    [3.0, -0.4],
    [0, 2.6],
    [-3.0, -0.4],
  ]);
  ctx.fillStyle = '#00f0ff';
  ctx.fill();

  drawPolygon(ctx, [
    [0, -3.4],
    [1.6, -0.4],
    [0, 0.4],
    [-1.6, -0.4],
  ]);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
}
