/**
 * Deterministic per-biome architectural world landmarks, 2-layer sub-floor parallax depth,
 * dynamic ground lighting pools, and persistent fading battle scorch decals.
 *
 * Strictly frustum-culled for locked 60fps, zero per-frame allocations on hot paths,
 * and 100% headless-safe in Node / Vitest environments.
 */

import type { BiomeId } from '../types';
import type { ShockwaveEffect } from '../systems/WeaponSystem';

export type LandmarkKind =
  // neon_ruins
  | 'overpass_slab'
  | 'derelict_mecha'
  | 'server_trench'
  | 'holo_sector'
  | 'cyber_medallion'
  // plasma_reactor
  | 'cooling_turbine'
  | 'catwalk_bridge'
  | 'coolant_manifold'
  | 'blast_plate'
  // cryo_datastream
  | 'ice_glacier'
  | 'quantum_mainframe'
  | 'cryo_supply_cluster'
  // void_singularity
  | 'astral_astrolabe'
  | 'obsidian_plaza'
  | 'rune_obelisk';

type PoolColorKey =
  | 'cyan'
  | 'magenta'
  | 'orange'
  | 'amber'
  | 'ice'
  | 'mint'
  | 'purple'
  | 'gold'
  | 'shadow';

export interface WorldLandmark {
  id: number;
  biome: BiomeId;
  kind: LandmarkKind;
  x: number;
  y: number;
  radius: number;
  cullRadius: number;
  rotation: number;
  scale: number;
  seed: number;
  phase: number;
  lightColor: PoolColorKey;
  lightRadius: number;
  lightAlpha: number;
  label?: string;
}

export interface ScorchDecal {
  active: boolean;
  x: number;
  y: number;
  radius: number;
  createdAt: number;
  rotation: number;
  variant: number;
  emberColor: PoolColorKey;
}

const MAX_SCORCHES = 36;
const SCORCH_LIFETIME_SEC = 14;
const LANDMARK_TARGET_COUNT = 60;

const HOLO_LABELS = [
  'SEC-07',
  'ZONE-A',
  'CAUTION',
  'SEC-09',
  'BAY-04',
  'SECTOR-X',
  'RESTRICTED',
];

const BLAST_LABELS = ['CORE-04', 'VENT-07', 'FORGE-B', 'THERM-9', 'EXHAUST'];

/** Fast deterministic PRNG (Mulberry32) */
function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2(x: number, y: number, seed = 0): number {
  const n = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453123;
  return n - Math.floor(n);
}

function traceRegularPolygon(
  ctx: CanvasRenderingContext2D,
  sides: number,
  radius: number,
  rotation = 0,
): void {
  ctx.beginPath();
  for (let i = 0; i < sides; i++) {
    const a = rotation + (i / sides) * Math.PI * 2;
    const px = Math.cos(a) * radius;
    const py = Math.sin(a) * radius;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function traceRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rad = Math.max(0, Math.min(r, w * 0.5, h * 0.5));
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

function resolvePoolColorFromHex(hex: string): PoolColorKey {
  const c = hex.toLowerCase();
  if (c.includes('ff6') || c.includes('f97') || c.includes('ea5') || c.includes('ff3')) {
    return 'orange';
  }
  if (c.includes('ffd') || c.includes('fbbf') || c.includes('f59') || c.includes('ffea')) {
    return 'amber';
  }
  if (c.includes('ff2') || c.includes('f47') || c.includes('ec4')) return 'magenta';
  if (c.includes('b44') || c.includes('a85') || c.includes('c08') || c.includes('933')) {
    return 'purple';
  }
  if (c.includes('38f') || c.includes('34d') || c.includes('2cf')) return 'mint';
  if (c.includes('76e') || c.includes('7dd') || c.includes('bae')) return 'ice';
  return 'cyan';
}

export class WorldLandmarks {
  private initialized = false;
  private lightPools = new Map<PoolColorKey, HTMLCanvasElement>();
  private scorchStamps: HTMLCanvasElement[] = [];
  private layoutCache = new Map<string, WorldLandmark[]>();

  // Persistent battle scorch decal ring buffer
  private scorches: ScorchDecal[] = [];
  private scorchCursor = 0;
  private seenShockwaves = new WeakSet<ShockwaveEffect>();
  private lastSyncTime = -1;
  private lastBiome: BiomeId | null = null;

  constructor() {
    for (let i = 0; i < MAX_SCORCHES; i++) {
      this.scorches.push({
        active: false,
        x: 0,
        y: 0,
        radius: 40,
        createdAt: -999,
        rotation: 0,
        variant: i % 3,
        emberColor: 'orange',
      });
    }
  }

  public init(): void {
    if (this.initialized) return;
    this.initialized = true;
    if (typeof document === 'undefined') return;

    this.bakeLightPools();
    this.bakeScorchStamps();
  }

  public reset(): void {
    this.clearScorches();
    this.lastSyncTime = -1;
    this.lastBiome = null;
  }

  public clearScorches(): void {
    for (let i = 0; i < this.scorches.length; i++) {
      this.scorches[i].active = false;
    }
    this.scorchCursor = 0;
  }

  /**
   * Returns deterministic per-biome world landmarks (50-65 per biome) cached by biome & arena radius.
   */
  public getLandmarks(biome: BiomeId, arenaRadius = 2800): readonly WorldLandmark[] {
    const rBucket = Math.max(900, Math.round(arenaRadius / 100) * 100);
    const key = `${biome}:${rBucket}`;
    const existing = this.layoutCache.get(key);
    if (existing) return existing;

    const generated = buildBiomeLandmarks(biome, rBucket);
    this.layoutCache.set(key, generated);
    return generated;
  }

  /**
   * Automatically records persistent battle scorch decals when new big shockwaves appear.
   */
  public syncShockwaves(
    shockwaves: readonly ShockwaveEffect[],
    time: number,
    biome?: BiomeId,
  ): void {
    if (
      (this.lastSyncTime >= 0 && time < this.lastSyncTime - 0.5) ||
      (biome && this.lastBiome && biome !== this.lastBiome)
    ) {
      this.clearScorches();
      this.seenShockwaves = new WeakSet<ShockwaveEffect>();
    }
    this.lastSyncTime = time;
    if (biome) this.lastBiome = biome;

    for (let i = 0; i < shockwaves.length; i++) {
      const sw = shockwaves[i];
      if (this.seenShockwaves.has(sw)) continue;
      this.seenShockwaves.add(sw);

      // Only leave persistent blast scorches for substantial shockwaves / explosions
      if (sw.maxRadius < 52) continue;
      if (sw.implode && sw.maxRadius < 82) continue;

      this.addScorch(
        sw.x,
        sw.y,
        Math.max(30, Math.min(108, sw.maxRadius * 0.62)),
        sw.color,
        time,
      );
    }
  }

  public addScorch(
    x: number,
    y: number,
    radius: number,
    colorHex: string,
    time: number,
  ): void {
    // Deduplicate overlapping multi-hit explosions within 26px and 0.25s
    for (let i = 0; i < this.scorches.length; i++) {
      const existing = this.scorches[i];
      if (!existing.active) continue;
      if (time - existing.createdAt < 0.25) {
        const dx = existing.x - x;
        const dy = existing.y - y;
        if (dx * dx + dy * dy < 26 * 26) {
          existing.radius = Math.max(existing.radius, radius);
          return;
        }
      }
    }

    const slot = this.scorches[this.scorchCursor];
    this.scorchCursor = (this.scorchCursor + 1) % MAX_SCORCHES;
    slot.active = true;
    slot.x = x;
    slot.y = y;
    slot.radius = radius;
    slot.createdAt = time;
    slot.rotation = hash2(x * 0.17, y * 0.23, time) * Math.PI * 2;
    slot.variant = Math.floor(hash2(x * 0.31, y * 0.11, time * 7) * 3) % 3;
    slot.emberColor = resolvePoolColorFromHex(colorHex);
  }

  // ===========================================================================
  // LAYER A: 2-LAYER SUB-FLOOR PARALLAX DEPTH (0.74x & 0.85x camera offset)
  // ===========================================================================
  public drawParallaxDepth(
    ctx: CanvasRenderingContext2D,
    biome: BiomeId,
    camX: number,
    camY: number,
    viewW: number,
    viewH: number,
    time: number,
  ): void {
    if (!this.initialized) this.init();

    // Layer 1 (deeper: 0.74x camera parallax)
    this.drawParallaxPlane(ctx, biome, camX, camY, viewW, viewH, time, 0.74, 0);
    // Layer 2 (mid-subfloor: 0.85x camera parallax)
    this.drawParallaxPlane(ctx, biome, camX, camY, viewW, viewH, time, 0.85, 1);
  }

  private drawParallaxPlane(
    ctx: CanvasRenderingContext2D,
    biome: BiomeId,
    camX: number,
    camY: number,
    viewW: number,
    viewH: number,
    time: number,
    factor: number,
    layerIdx: 0 | 1,
  ): void {
    // In world-space ctx (already translated by -camX, -camY), translating by
    // +cam*(1 - factor) makes objects at local coord P render at screenCenter + P - cam*factor!
    const shiftX = camX * (1 - factor);
    const shiftY = camY * (1 - factor);
    const localCamX = camX * factor;
    const localCamY = camY * factor;

    const cell = layerIdx === 0 ? 520 : 380;
    const halfW = viewW * 0.58 + cell;
    const halfH = viewH * 0.58 + cell;
    const minCX = Math.floor((localCamX - halfW) / cell);
    const maxCX = Math.ceil((localCamX + halfW) / cell);
    const minCY = Math.floor((localCamY - halfH) / cell);
    const maxCY = Math.ceil((localCamY + halfH) / cell);

    ctx.save();
    ctx.translate(shiftX, shiftY);

    if (biome === 'neon_ruins') {
      this.drawNeonRuinsParallax(ctx, minCX, maxCX, minCY, maxCY, cell, time, layerIdx);
    } else if (biome === 'plasma_reactor') {
      this.drawPlasmaReactorParallax(ctx, minCX, maxCX, minCY, maxCY, cell, time, layerIdx);
    } else if (biome === 'cryo_datastream') {
      this.drawCryoParallax(ctx, minCX, maxCX, minCY, maxCY, cell, time, layerIdx);
    } else {
      this.drawVoidParallax(ctx, minCX, maxCX, minCY, maxCY, cell, time, layerIdx);
    }

    ctx.restore();
  }

  private drawNeonRuinsParallax(
    ctx: CanvasRenderingContext2D,
    minCX: number,
    maxCX: number,
    minCY: number,
    maxCY: number,
    cell: number,
    time: number,
    layerIdx: 0 | 1,
  ): void {
    if (layerIdx === 0) {
      // Deep subterranean city viaduct light shafts & distant megastructure silhouettes
      for (let cx = minCX; cx <= maxCX; cx++) {
        for (let cy = minCY; cy <= maxCY; cy++) {
          const h = hash2(cx, cy, 101);
          if (h < 0.35) continue;
          const x = cx * cell + hash2(cx, cy, 102) * cell * 0.65;
          const y = cy * cell + hash2(cx, cy, 103) * cell * 0.65;
          const bw = 90 + hash2(cx, cy, 104) * 140;
          const bh = 60 + hash2(cx, cy, 105) * 110;

          // Deep shadow shaft recess
          ctx.fillStyle = 'rgba(2, 4, 12, 0.24)';
          ctx.fillRect(x, y, bw, bh);

          // Distant cyan / magenta undercity window strips
          const pulse = 0.06 + 0.03 * Math.sin(time * 1.4 + h * 12);
          ctx.fillStyle =
            h > 0.72
              ? `rgba(255, 46, 122, ${pulse})`
              : `rgba(0, 240, 255, ${pulse})`;
          for (let row = 10; row < bh - 10; row += 18) {
            ctx.fillRect(x + 10, y + row, bw - 20, 2.5);
          }
        }
      }
    } else {
      // Sub-floor deep steel cross-girders & truss beams at 0.85x parallax
      ctx.strokeStyle = 'rgba(4, 8, 18, 0.34)';
      ctx.lineWidth = 14;
      ctx.beginPath();
      for (let cx = minCX; cx <= maxCX; cx++) {
        if ((cx & 1) !== 0) continue;
        const gx = cx * cell + 90;
        ctx.moveTo(gx, minCY * cell);
        ctx.lineTo(gx, (maxCY + 1) * cell);
      }
      for (let cy = minCY; cy <= maxCY; cy++) {
        if ((cy & 1) !== 0) continue;
        const gy = cy * cell + 140;
        ctx.moveTo(minCX * cell, gy);
        ctx.lineTo((maxCX + 1) * cell, gy);
      }
      ctx.stroke();

      // Subtle metallic cyan edge glint along sub-girders
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.055)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      for (let cx = minCX; cx <= maxCX; cx++) {
        if ((cx & 1) !== 0) continue;
        const gx = cx * cell + 84;
        ctx.moveTo(gx, minCY * cell);
        ctx.lineTo(gx, (maxCY + 1) * cell);
      }
      for (let cy = minCY; cy <= maxCY; cy++) {
        if ((cy & 1) !== 0) continue;
        const gy = cy * cell + 134;
        ctx.moveTo(minCX * cell, gy);
        ctx.lineTo((maxCX + 1) * cell, gy);
      }
      ctx.stroke();
    }
  }

  private drawPlasmaReactorParallax(
    ctx: CanvasRenderingContext2D,
    minCX: number,
    maxCX: number,
    minCY: number,
    maxCY: number,
    cell: number,
    time: number,
    layerIdx: 0 | 1,
  ): void {
    if (layerIdx === 0) {
      // Deep subterranean molten magma reservoirs glowing softly through the floor
      for (let cx = minCX; cx <= maxCX; cx++) {
        for (let cy = minCY; cy <= maxCY; cy++) {
          const h = hash2(cx, cy, 201);
          if (h < 0.25) continue;
          const x = cx * cell + hash2(cx, cy, 202) * cell * 0.75;
          const y = cy * cell + hash2(cx, cy, 203) * cell * 0.75;
          const r = 110 + hash2(cx, cy, 204) * 120;
          const breathe = 0.08 + 0.04 * Math.sin(time * 1.6 + h * 15);
          this.drawLightPool(ctx, h > 0.65 ? 'amber' : 'orange', x, y, r, breathe);
        }
      }
    } else {
      // Heavy sub-floor iron support struts & magma containment trusses at 0.85x
      ctx.strokeStyle = 'rgba(10, 3, 6, 0.36)';
      ctx.lineWidth = 18;
      ctx.beginPath();
      for (let cx = minCX; cx <= maxCX; cx++) {
        const gx = cx * cell + 120;
        ctx.moveTo(gx, minCY * cell);
        ctx.lineTo(gx, (maxCY + 1) * cell);
      }
      for (let cy = minCY; cy <= maxCY; cy++) {
        const gy = cy * cell + 160;
        ctx.moveTo(minCX * cell, gy);
        ctx.lineTo((maxCX + 1) * cell, gy);
      }
      ctx.stroke();

      // Warm rim reflection on sub-floor beams
      ctx.strokeStyle = 'rgba(255, 115, 22, 0.07)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let cx = minCX; cx <= maxCX; cx++) {
        const gx = cx * cell + 112;
        ctx.moveTo(gx, minCY * cell);
        ctx.lineTo(gx, (maxCY + 1) * cell);
      }
      ctx.stroke();
    }
  }

  private drawCryoParallax(
    ctx: CanvasRenderingContext2D,
    minCX: number,
    maxCX: number,
    minCY: number,
    maxCY: number,
    cell: number,
    time: number,
    layerIdx: 0 | 1,
  ): void {
    if (layerIdx === 0) {
      // Deep glacial blue abyss pools & slow drifting sub-ice aurora light currents
      for (let cx = minCX; cx <= maxCX; cx++) {
        for (let cy = minCY; cy <= maxCY; cy++) {
          const h = hash2(cx, cy, 301);
          if (h < 0.28) continue;
          const drift = Math.sin(time * 0.45 + h * 9) * 26;
          const x = cx * cell + hash2(cx, cy, 302) * cell * 0.7 + drift;
          const y = cy * cell + hash2(cx, cy, 303) * cell * 0.7;
          const r = 115 + hash2(cx, cy, 304) * 110;
          this.drawLightPool(ctx, h > 0.65 ? 'mint' : 'ice', x, y, r, 0.085);
        }
      }
    } else {
      // Deep submerged geometric ice ridges & ancient frozen mainframe struts (0.85x)
      for (let cx = minCX; cx <= maxCX; cx++) {
        for (let cy = minCY; cy <= maxCY; cy++) {
          const h = hash2(cx, cy, 311);
          if (h < 0.42) continue;
          const x = cx * cell + hash2(cx, cy, 312) * cell * 0.75;
          const y = cy * cell + hash2(cx, cy, 313) * cell * 0.75;
          const rad = 52 + hash2(cx, cy, 314) * 66;
          ctx.save();
          ctx.translate(x, y);
          traceRegularPolygon(ctx, 6, rad, Math.PI / 6);
          ctx.fillStyle = 'rgba(2, 10, 24, 0.22)';
          ctx.fill();
          ctx.strokeStyle = 'rgba(118, 228, 255, 0.075)';
          ctx.lineWidth = 1.6;
          ctx.stroke();
          ctx.restore();
        }
      }
    }
  }

  private drawVoidParallax(
    ctx: CanvasRenderingContext2D,
    minCX: number,
    maxCX: number,
    minCY: number,
    maxCY: number,
    cell: number,
    time: number,
    layerIdx: 0 | 1,
  ): void {
    if (layerIdx === 0) {
      // Deep cosmic nebula wisps & distant parallax starfield (0.74x)
      for (let cx = minCX; cx <= maxCX; cx++) {
        for (let cy = minCY; cy <= maxCY; cy++) {
          const h = hash2(cx, cy, 401);
          const baseX = cx * cell;
          const baseY = cy * cell;
          if (h > 0.32) {
            const nx = baseX + hash2(cx, cy, 402) * cell;
            const ny = baseY + hash2(cx, cy, 403) * cell;
            const nr = 135 + hash2(cx, cy, 404) * 130;
            this.drawLightPool(ctx, h > 0.78 ? 'gold' : 'purple', nx, ny, nr, 0.09);
          }

          // Distant twinkling parallax stars
          for (let s = 0; s < 5; s++) {
            const sx = baseX + hash2(cx * 7 + s, cy * 13, 409) * cell;
            const sy = baseY + hash2(cx * 11, cy * 5 + s, 411) * cell;
            const tw = 0.25 + 0.35 * Math.sin(time * (1.8 + s * 0.4) + sx * 0.01);
            ctx.fillStyle =
              s === 0
                ? `rgba(255, 213, 79, ${tw})`
                : `rgba(216, 180, 254, ${tw * 0.85})`;
            const r = s === 0 ? 1.8 : 1.1;
            ctx.beginPath();
            ctx.arc(sx, sy, r, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
    } else {
      // Vast faint distant celestial ring segments & drifting dark obsidian shards (0.85x)
      for (let cx = minCX; cx <= maxCX; cx++) {
        for (let cy = minCY; cy <= maxCY; cy++) {
          const h = hash2(cx, cy, 421);
          if (h < 0.48) continue;
          const x = cx * cell + hash2(cx, cy, 422) * cell * 0.8;
          const y = cy * cell + hash2(cx, cy, 423) * cell * 0.8;
          const r = 64 + hash2(cx, cy, 424) * 85;
          const ang = hash2(cx, cy, 425) * Math.PI * 2 + time * 0.04 * (h > 0.7 ? 1 : -1);
          ctx.strokeStyle =
            h > 0.76 ? 'rgba(255, 213, 79, 0.075)' : 'rgba(180, 76, 255, 0.09)';
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.arc(x, y, r, ang, ang + Math.PI * 0.72);
          ctx.stroke();
        }
      }
    }
  }

  // ===========================================================================
  // LAYER B: ARCHITECTURAL WORLD LANDMARKS + DYNAMIC GROUND LIGHTING POOLS
  // ===========================================================================
  public drawLandmarks(
    ctx: CanvasRenderingContext2D,
    biome: BiomeId,
    arenaRadius: number,
    camX: number,
    camY: number,
    viewW: number,
    viewH: number,
    time: number,
  ): void {
    if (!this.initialized) this.init();

    const landmarks = this.getLandmarks(biome, arenaRadius);
    const halfW = viewW * 0.56 + 48;
    const halfH = viewH * 0.56 + 48;

    for (let i = 0; i < landmarks.length; i++) {
      const lm = landmarks[i];
      if (
        Math.abs(lm.x - camX) > halfW + lm.cullRadius ||
        Math.abs(lm.y - camY) > halfH + lm.cullRadius
      ) {
        continue;
      }

      // 1. Subtle dynamic ground lighting & shadow pool (creates rich light-and-shadow rhythm!)
      const lightPulse = 0.88 + 0.12 * Math.sin(time * 1.8 + lm.phase);
      if (
        lm.kind === 'derelict_mecha' ||
        lm.kind === 'server_trench' ||
        lm.kind === 'obsidian_plaza' ||
        lm.kind === 'overpass_slab'
      ) {
        this.drawLightPool(ctx, 'shadow', lm.x + 8, lm.y + 10, lm.radius * 1.45, 0.34);
      }
      this.drawLightPool(
        ctx,
        lm.lightColor,
        lm.x,
        lm.y,
        lm.lightRadius,
        lm.lightAlpha * lightPulse,
      );

      // 2. Handcrafted biome set-piece
      ctx.save();
      ctx.translate(lm.x, lm.y);
      ctx.rotate(lm.rotation);
      ctx.scale(lm.scale, lm.scale);

      switch (lm.kind) {
        // NEON RUINS
        case 'overpass_slab':
          this.drawOverpassSlab(ctx, lm, time);
          break;
        case 'derelict_mecha':
          this.drawDerelictMecha(ctx, lm, time);
          break;
        case 'server_trench':
          this.drawServerTrench(ctx, lm, time);
          break;
        case 'holo_sector':
          this.drawHoloSector(ctx, lm, time);
          break;
        case 'cyber_medallion':
          this.drawCyberMedallion(ctx, lm, time);
          break;
        // PLASMA REACTOR
        case 'cooling_turbine':
          this.drawCoolingTurbine(ctx, lm, time);
          break;
        case 'catwalk_bridge':
          this.drawCatwalkBridge(ctx, lm, time);
          break;
        case 'coolant_manifold':
          this.drawCoolantManifold(ctx, lm, time);
          break;
        case 'blast_plate':
          this.drawBlastPlate(ctx, lm, time);
          break;
        // CRYO DATASTREAM
        case 'ice_glacier':
          this.drawIceGlacier(ctx, lm, time);
          break;
        case 'quantum_mainframe':
          this.drawQuantumMainframe(ctx, lm, time);
          break;
        case 'cryo_supply_cluster':
          this.drawCryoSupplyCluster(ctx, lm, time);
          break;
        // VOID SINGULARITY
        case 'astral_astrolabe':
          this.drawAstralAstrolabe(ctx, lm, time);
          break;
        case 'obsidian_plaza':
          this.drawObsidianPlaza(ctx, lm, time);
          break;
        case 'rune_obelisk':
          this.drawRuneObelisk(ctx, lm, time);
          break;
      }

      ctx.restore();
    }
  }

  // ===========================================================================
  // LAYER C: PERSISTENT FADING BATTLE SCORCH DECALS
  // ===========================================================================
  public drawScorchDecals(
    ctx: CanvasRenderingContext2D,
    camX: number,
    camY: number,
    viewW: number,
    viewH: number,
    time: number,
  ): void {
    if (!this.initialized) this.init();

    const halfW = viewW * 0.56 + 140;
    const halfH = viewH * 0.56 + 140;

    ctx.save();
    for (let i = 0; i < this.scorches.length; i++) {
      const sc = this.scorches[i];
      if (!sc.active) continue;

      const age = time - sc.createdAt;
      if (age < 0 || age >= SCORCH_LIFETIME_SEC) {
        sc.active = false;
        continue;
      }

      if (Math.abs(sc.x - camX) > halfW || Math.abs(sc.y - camY) > halfH) {
        continue;
      }

      // Smooth fade-out curve (stays visible for ~9s, smoothly fades to 0 by 14s)
      const remainRatio = 1 - age / SCORCH_LIFETIME_SEC;
      const fadeAlpha =
        remainRatio > 0.35 ? 1 : Math.max(0, remainRatio / 0.35);

      const stamp = this.scorchStamps[sc.variant % Math.max(1, this.scorchStamps.length)];
      if (stamp) {
        ctx.save();
        ctx.translate(sc.x, sc.y);
        ctx.rotate(sc.rotation);
        ctx.globalAlpha = 0.58 * fadeAlpha;
        const d = sc.radius * 2;
        ctx.drawImage(stamp, -sc.radius, -sc.radius, d, d);
        ctx.restore();
      } else {
        // Headless-safe crisp vector fallback
        ctx.globalAlpha = 0.36 * fadeAlpha;
        ctx.fillStyle = '#05070d';
        ctx.beginPath();
        ctx.arc(sc.x, sc.y, sc.radius * 0.72, 0, Math.PI * 2);
        ctx.fill();
      }

      // Cooling residual ember glow during the first 2.6 seconds after blast
      if (age < 2.6) {
        const cool = (1 - age / 2.6) * (1 - age / 2.6);
        this.drawLightPool(ctx, sc.emberColor, sc.x, sc.y, sc.radius * 0.78, 0.24 * cool);
      }
    }
    ctx.restore();
  }

  // ===========================================================================
  // BIOME 1: NEON RUINS SET-PIECES
  // ===========================================================================

  /** Shattered highway overpass floor slab with lane dashes, hazard chevrons & broken rebar */
  private drawOverpassSlab(
    ctx: CanvasRenderingContext2D,
    lm: WorldLandmark,
    _time: number,
  ): void {
    const w = lm.radius * 1.75;
    const h = lm.radius * 0.96;
    const hw = w * 0.5;
    const hh = h * 0.5;

    // Ground contact shadow
    ctx.fillStyle = 'rgba(2, 4, 12, 0.52)';
    ctx.beginPath();
    ctx.moveTo(-hw + 8, -hh + 10);
    ctx.lineTo(hw - 10, -hh + 6);
    ctx.lineTo(hw + 6, hh * 0.25 + 8);
    ctx.lineTo(hw - 16, hh + 9);
    ctx.lineTo(-hw + 16, hh + 7);
    ctx.lineTo(-hw - 4, 8);
    ctx.closePath();
    ctx.fill();

    // Jagged broken concrete/asphalt deck slab
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(-hw + 4, -hh);
    ctx.lineTo(hw - 14, -hh);
    ctx.lineTo(hw - 2, -hh * 0.4);
    ctx.lineTo(hw + 4, hh * 0.22);
    ctx.lineTo(hw - 18, hh);
    ctx.lineTo(-hw + 12, hh);
    ctx.lineTo(-hw - 6, hh * 0.35);
    ctx.lineTo(-hw + 6, -hh * 0.25);
    ctx.closePath();

    const slabGrad = ctx.createLinearGradient(-hw, -hh, hw, hh);
    slabGrad.addColorStop(0, '#182135');
    slabGrad.addColorStop(0.5, '#111829');
    slabGrad.addColorStop(1, '#0b101e');
    ctx.fillStyle = slabGrad;
    ctx.fill();

    ctx.strokeStyle = 'rgba(130, 175, 230, 0.16)';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.clip();

    // Concrete weathered shoulder curb strips
    ctx.fillStyle = 'rgba(38, 52, 78, 0.45)';
    ctx.fillRect(-hw - 10, -hh, w + 20, 14);
    ctx.fillRect(-hw - 10, hh - 14, w + 20, 14);

    // Angled yellow/black hazard chevrons along lower shoulder
    ctx.fillStyle = 'rgba(12, 16, 26, 0.85)';
    ctx.fillRect(-hw + 14, hh - 12, w * 0.52, 8);
    ctx.strokeStyle = 'rgba(245, 180, 24, 0.34)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    for (let cx = -hw + 10; cx < -hw + 14 + w * 0.56; cx += 14) {
      ctx.moveTo(cx, hh - 13);
      ctx.lineTo(cx + 8, hh - 3);
    }
    ctx.stroke();

    // Faded painted road lane dashes & double center stripe
    ctx.strokeStyle = 'rgba(245, 196, 66, 0.24)';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(-hw + 12, -3);
    ctx.lineTo(hw - 20, -3);
    ctx.moveTo(-hw + 12, 3);
    ctx.lineTo(hw - 20, 3);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(220, 234, 250, 0.22)';
    ctx.lineWidth = 3;
    ctx.setLineDash([18, 16]);
    ctx.beginPath();
    ctx.moveTo(-hw + 18, -hh * 0.52);
    ctx.lineTo(hw - 18, -hh * 0.52);
    ctx.moveTo(-hw + 18, hh * 0.52);
    ctx.lineTo(hw - 18, hh * 0.52);
    ctx.stroke();
    ctx.setLineDash([]);

    // Asphalt fracture cracks
    ctx.strokeStyle = 'rgba(3, 5, 12, 0.82)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(-hw * 0.3, -hh);
    ctx.lineTo(-hw * 0.12, -hh * 0.22);
    ctx.lineTo(hw * 0.08, hh * 0.18);
    ctx.lineTo(hw * 0.25, hh);
    ctx.moveTo(-hw * 0.12, -hh * 0.22);
    ctx.lineTo(-hw * 0.45, hh * 0.16);
    ctx.stroke();
    ctx.restore();

    // Exposed bent steel rebar rods jutting out of both shattered ends
    ctx.lineCap = 'round';
    const rebars: Array<[number, number, number, number]> = [
      [hw - 4, -hh * 0.58, hw + 22, -hh * 0.68],
      [hw + 1, -hh * 0.15, hw + 28, -hh * 0.08],
      [hw - 6, hh * 0.45, hw + 20, hh * 0.58],
      [-hw + 2, -hh * 0.46, -hw - 20, -hh * 0.36],
      [-hw - 3, hh * 0.28, -hw - 24, hh * 0.4],
    ];
    for (const [x1, y1, x2, y2] of rebars) {
      // Rebar drop shadow
      ctx.strokeStyle = 'rgba(2, 4, 10, 0.62)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(x1, y1 + 3);
      ctx.lineTo(x2, y2 + 4);
      ctx.stroke();

      // Rusted dark steel rod
      ctx.strokeStyle = '#5c4b4e';
      ctx.lineWidth = 2.1;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
  }

  /** Crashed derelict mecha chassis / abandoned turret wreck with flickering blue sparks */
  private drawDerelictMecha(
    ctx: CanvasRenderingContext2D,
    lm: WorldLandmark,
    time: number,
  ): void {
    const r = lm.radius;

    // 1. Scorched impact crater & drag skid marks
    ctx.fillStyle = 'rgba(3, 5, 11, 0.56)';
    ctx.beginPath();
    ctx.ellipse(-r * 0.14, r * 0.04, r * 0.92, r * 0.66, -0.15, 0, Math.PI * 2);
    ctx.fill();

    // Skid drag grooves leading into crater
    ctx.strokeStyle = 'rgba(5, 8, 16, 0.65)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(-r * 1.05, -r * 0.18);
    ctx.lineTo(-r * 0.32, -r * 0.06);
    ctx.moveTo(-r * 0.95, r * 0.22);
    ctx.lineTo(-r * 0.25, r * 0.16);
    ctx.stroke();

    // Dark oil slick puddle
    ctx.fillStyle = 'rgba(4, 10, 22, 0.68)';
    ctx.beginPath();
    ctx.ellipse(r * 0.22, r * 0.34, r * 0.42, r * 0.22, 0.3, 0, Math.PI * 2);
    ctx.fill();

    // 2. Broken twin cannon barrel lying angled beside chassis
    ctx.save();
    ctx.translate(r * 0.32, -r * 0.26);
    ctx.rotate(0.42);
    ctx.fillStyle = '#0d1526';
    ctx.fillRect(-r * 0.12, -8, r * 0.62, 16);
    ctx.strokeStyle = 'rgba(130, 180, 235, 0.24)';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(-r * 0.12, -8, r * 0.62, 16);
    ctx.fillStyle = '#1d2c48';
    ctx.fillRect(-r * 0.06, -5, r * 0.5, 4);
    ctx.restore();

    // 3. Dark armored mecha torso hull (beveled hexagon/polygon)
    ctx.save();
    ctx.translate(-r * 0.05, 0);
    // Drop shadow
    ctx.fillStyle = 'rgba(2, 4, 10, 0.72)';
    traceRoundedRect(ctx, -r * 0.44 + 5, -r * 0.36 + 6, r * 0.88, r * 0.72, 12);
    ctx.fill();

    const hullGrad = ctx.createLinearGradient(-r * 0.45, -r * 0.36, r * 0.45, r * 0.36);
    hullGrad.addColorStop(0, '#2a3c5e');
    hullGrad.addColorStop(0.45, '#17233b');
    hullGrad.addColorStop(1, '#0a1122');
    ctx.fillStyle = hullGrad;
    traceRoundedRect(ctx, -r * 0.44, -r * 0.36, r * 0.88, r * 0.72, 12);
    ctx.fill();
    ctx.strokeStyle = '#040710';
    ctx.lineWidth = 2.2;
    ctx.stroke();

    // Specular upper armor shoulder plate
    ctx.fillStyle = '#203152';
    traceRoundedRect(ctx, -r * 0.34, -r * 0.28, r * 0.42, r * 0.56, 6);
    ctx.fill();
    ctx.strokeStyle = 'rgba(148, 200, 255, 0.24)';
    ctx.lineWidth = 1.1;
    ctx.stroke();

    // Dimmed cracked cockpit visor slit
    ctx.fillStyle = '#060c18';
    ctx.fillRect(r * 0.12, -r * 0.2, r * 0.2, r * 0.4);
    const visorFlicker = Math.sin(time * 7.5 + lm.phase) > 0.55 ? 0.55 : 0.18;
    ctx.fillStyle = `rgba(0, 240, 255, ${visorFlicker})`;
    ctx.fillRect(r * 0.16, -r * 0.14, r * 0.12, r * 0.28);

    // Exposed severed cable ribs on left side
    ctx.strokeStyle = 'rgba(80, 125, 180, 0.45)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-r * 0.44, -8);
    ctx.quadraticCurveTo(-r * 0.62, -16, -r * 0.7, -4);
    ctx.moveTo(-r * 0.44, 6);
    ctx.quadraticCurveTo(-r * 0.6, 16, -r * 0.66, 20);
    ctx.stroke();

    // Periodic flickering electric-blue sparks (deterministic burst cycle)
    const sparkCycle = (time * 1.15 + lm.phase) % 2.4;
    if (sparkCycle < 0.26) {
      const intensity = Math.sin((sparkCycle / 0.26) * Math.PI);
      const sx = -r * 0.34;
      const sy = -r * 0.08;
      ctx.strokeStyle = `rgba(125, 245, 255, ${0.82 * intensity})`;
      ctx.lineWidth = 1.7;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx - 10, sy - 9);
      ctx.lineTo(sx - 5, sy - 18);
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx - 15, sy + 6);
      ctx.lineTo(sx - 22, sy + 2);
      ctx.stroke();

      ctx.fillStyle = `rgba(225, 252, 255, ${0.9 * intensity})`;
      ctx.beginPath();
      ctx.arc(sx, sy, 3.2 * intensity + 1, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  /** Recessed glowing server-rack floor trench under reinforced glass grating */
  private drawServerTrench(
    ctx: CanvasRenderingContext2D,
    lm: WorldLandmark,
    time: number,
  ): void {
    const w = lm.radius * 1.85;
    const h = lm.radius * 0.78;
    const hw = w * 0.5;
    const hh = h * 0.5;

    // Outer recessed bevel frame
    ctx.fillStyle = '#040710';
    ctx.fillRect(-hw - 5, -hh - 5, w + 10, h + 10);
    ctx.strokeStyle = 'rgba(110, 170, 235, 0.26)';
    ctx.lineWidth = 1.6;
    ctx.strokeRect(-hw - 5, -hh - 5, w + 10, h + 10);

    // Deep sunken pit background
    ctx.fillStyle = '#02050d';
    ctx.fillRect(-hw, -hh, w, h);

    // Blade-server rack modules recessed inside the pit
    const cols = 6;
    const pad = 8;
    const rackW = (w - pad * (cols + 1)) / cols;
    const rackH = h - 16;

    for (let c = 0; c < cols; c++) {
      const rx = -hw + pad + c * (rackW + pad);
      const ry = -hh + 8;

      ctx.fillStyle = '#0a1224';
      ctx.fillRect(rx, ry, rackW, rackH);
      ctx.strokeStyle = 'rgba(36, 62, 108, 0.5)';
      ctx.lineWidth = 1;
      ctx.strokeRect(rx + 0.5, ry + 0.5, rackW - 1, rackH - 1);

      // Blinking cyan / magenta LED strips on each blade module
      for (let row = 0; row < 4; row++) {
        const ly = ry + 6 + row * ((rackH - 12) / 3.4);
        const blink = Math.sin(time * (3.2 + ((c + row) % 3) * 1.4) + lm.phase + c * 1.7 + row * 2.3);
        const isMagenta = (c + row) % 4 === 0;
        const alpha = blink > 0.15 ? 0.62 : 0.14;
        ctx.fillStyle = isMagenta
          ? `rgba(255, 46, 122, ${alpha})`
          : `rgba(0, 240, 255, ${alpha})`;
        ctx.fillRect(rx + 4, ly, rackW - 12, 2.2);

        // Status indicator dot
        ctx.fillStyle = blink > 0.5 ? 'rgba(220, 252, 255, 0.8)' : 'rgba(0, 200, 255, 0.18)';
        ctx.fillRect(rx + rackW - 6, ly, 2.5, 2.2);
      }
    }

    // Translucent tinted glass floor pane + diagonal specular reflection streaks
    ctx.save();
    ctx.beginPath();
    ctx.rect(-hw, -hh, w, h);
    ctx.clip();

    ctx.fillStyle = 'rgba(56, 189, 248, 0.05)';
    ctx.fillRect(-hw, -hh, w, h);

    ctx.fillStyle = 'rgba(186, 230, 253, 0.065)';
    ctx.beginPath();
    ctx.moveTo(-hw + 16, -hh);
    ctx.lineTo(-hw + 46, -hh);
    ctx.lineTo(-hw + 12, hh);
    ctx.lineTo(-hw - 18, hh);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(hw * 0.15, -hh);
    ctx.lineTo(hw * 0.34, -hh);
    ctx.lineTo(hw * 0.04, hh);
    ctx.lineTo(-hw * 0.15, hh);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Heavy bolted steel cross-bars holding the glass floor grating
    ctx.fillStyle = '#131d33';
    for (let b = 1; b <= 2; b++) {
      const bx = -hw + (w * b) / 3;
      ctx.fillRect(bx - 3, -hh - 2, 6, h + 4);
      ctx.strokeStyle = 'rgba(120, 175, 235, 0.2)';
      ctx.lineWidth = 1;
      ctx.strokeRect(bx - 3, -hh - 2, 6, h + 4);
    }
  }

  /** Projected ground holographic sector marking (SEC-07, ZONE-A, CAUTION) with scanline flicker */
  private drawHoloSector(
    ctx: CanvasRenderingContext2D,
    lm: WorldLandmark,
    time: number,
  ): void {
    const w = lm.radius * 1.65;
    const h = lm.radius * 0.85;
    const hw = w * 0.5;
    const hh = h * 0.5;
    const isCaution = lm.label === 'CAUTION' || lm.label === 'RESTRICTED';
    const primary = isCaution ? '255, 190, 42' : '0, 240, 255';
    const flicker =
      0.84 +
      0.16 * Math.sin(time * 5.2 + lm.phase) * (Math.sin(time * 19 + lm.seed * 30) > -0.82 ? 1 : 0.45);

    // 4 embedded metallic floor projector emitter pads at corners
    const corners: Array<[number, number]> = [
      [-hw, -hh],
      [hw, -hh],
      [hw, hh],
      [-hw, hh],
    ];
    for (const [cx, cy] of corners) {
      ctx.fillStyle = '#0d1629';
      ctx.beginPath();
      ctx.arc(cx, cy, 5.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = `rgba(${primary}, ${0.55 * flicker})`;
      ctx.beginPath();
      ctx.arc(cx, cy, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Translucent holographic projection field
    ctx.fillStyle = `rgba(${primary}, ${0.045 * flicker})`;
    ctx.fillRect(-hw + 4, -hh + 4, w - 8, h - 8);

    // Crisp corner L-brackets
    const br = 16;
    ctx.strokeStyle = `rgba(${primary}, ${0.36 * flicker})`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-hw + br, -hh + 4);
    ctx.lineTo(-hw + 4, -hh + 4);
    ctx.lineTo(-hw + 4, -hh + br);
    ctx.moveTo(hw - br, -hh + 4);
    ctx.lineTo(hw - 4, -hh + 4);
    ctx.lineTo(hw - 4, -hh + br);
    ctx.moveTo(hw - br, hh - 4);
    ctx.lineTo(hw - 4, hh - 4);
    ctx.lineTo(hw - 4, hh - br);
    ctx.moveTo(-hw + br, hh - 4);
    ctx.lineTo(-hw + 4, hh - 4);
    ctx.lineTo(-hw + 4, hh - br);
    ctx.stroke();

    // Animated scrolling scanlines across holo projection
    const scanOffset = (time * 22 + lm.phase * 10) % 10;
    ctx.strokeStyle = `rgba(${primary}, ${0.08 * flicker})`;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let y = -hh + 8 + scanOffset; y < hh - 6; y += 10) {
      ctx.moveTo(-hw + 8, y);
      ctx.lineTo(hw - 8, y);
    }
    ctx.stroke();

    // Projected sector stencil text
    ctx.font = `800 ${Math.round(lm.radius * 0.28)}px "Inter", monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = `rgba(${primary}, ${0.28 * flicker})`;
    ctx.fillText(lm.label ?? 'SEC-07', 0, -3);

    // Telemetry micro-barcode underneath text
    const barY = hh * 0.44;
    ctx.fillStyle = `rgba(${primary}, ${0.22 * flicker})`;
    for (let b = -6; b <= 6; b++) {
      const bw = b % 3 === 0 ? 5 : 2;
      ctx.fillRect(b * 9 - bw * 0.5, barY, bw, 5);
    }
  }

  /** Reflective cracked cyber-plaza medallion with glowing neon ring inlays */
  private drawCyberMedallion(
    ctx: CanvasRenderingContext2D,
    lm: WorldLandmark,
    time: number,
  ): void {
    const r = lm.radius;
    const pulse = 0.65 + 0.35 * Math.sin(time * 2.2 + lm.phase);

    // Outer recessed octagonal plaza border
    traceRegularPolygon(ctx, 8, r * 1.02, Math.PI / 8);
    ctx.fillStyle = '#070d1c';
    ctx.fill();
    ctx.strokeStyle = 'rgba(105, 165, 225, 0.24)';
    ctx.lineWidth = 2.4;
    ctx.stroke();

    // Brushed metallic concentric medallion ring
    const ringGrad = ctx.createRadialGradient(-r * 0.25, -r * 0.25, r * 0.1, 0, 0, r);
    ringGrad.addColorStop(0, '#182644');
    ringGrad.addColorStop(0.6, '#0d162c');
    ringGrad.addColorStop(1, '#070c19');
    ctx.fillStyle = ringGrad;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.9, 0, Math.PI * 2);
    ctx.fill();

    // Outer recessed glowing cyan neon ring inlay
    ctx.strokeStyle = `rgba(0, 240, 255, ${0.22 * pulse})`;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.78, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = `rgba(140, 248, 255, ${0.42 * pulse})`;
    ctx.lineWidth = 1.4;
    ctx.stroke();

    // Segmented magenta inner inlay arcs
    ctx.strokeStyle = `rgba(255, 46, 122, ${0.28 * pulse})`;
    ctx.lineWidth = 2.6;
    for (let k = 0; k < 4; k++) {
      const a = k * (Math.PI / 2) + Math.PI / 8;
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.56, a, a + Math.PI * 0.26);
      ctx.stroke();
    }

    // Glossy dark reflective center disk
    ctx.fillStyle = '#050914';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.42, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(0, 240, 255, 0.26)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // Subtle reflective sheen crescent across core
    ctx.fillStyle = 'rgba(148, 226, 255, 0.05)';
    ctx.beginPath();
    ctx.ellipse(-r * 0.12, -r * 0.12, r * 0.26, r * 0.13, -0.5, 0, Math.PI * 2);
    ctx.fill();

    // Cardinal compass ticks
    ctx.strokeStyle = 'rgba(130, 195, 250, 0.26)';
    ctx.lineWidth = 1.5;
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2;
      const inner = k % 3 === 0 ? r * 0.62 : r * 0.69;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * inner, Math.sin(a) * inner);
      ctx.lineTo(Math.cos(a) * (r * 0.74), Math.sin(a) * (r * 0.74));
      ctx.stroke();
    }

    // Battle-worn fracture cracks slicing across the medallion
    ctx.strokeStyle = 'rgba(2, 4, 10, 0.88)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-r * 0.85, -r * 0.18);
    ctx.lineTo(-r * 0.32, -r * 0.04);
    ctx.lineTo(r * 0.14, r * 0.18);
    ctx.lineTo(r * 0.74, r * 0.42);
    ctx.moveTo(-r * 0.32, -r * 0.04);
    ctx.lineTo(-r * 0.08, -r * 0.56);
    ctx.stroke();
  }

  // ===========================================================================
  // BIOME 2: PLASMA REACTOR SET-PIECES
  // ===========================================================================

  /** Giant embedded circular Reactor Cooling Turbine with slowly rotating fan blades over glowing magma */
  private drawCoolingTurbine(
    ctx: CanvasRenderingContext2D,
    lm: WorldLandmark,
    time: number,
  ): void {
    const r = lm.radius;
    const furnace = 0.78 + 0.22 * Math.sin(time * 2.4 + lm.phase);
    const spinDir = lm.seed > 0.5 ? 1 : -1;
    const bladeAngle = time * (0.28 + lm.seed * 0.16) * spinDir + lm.phase;

    // 1. Heavy armored outer mounting flange
    traceRegularPolygon(ctx, 12, r * 1.05, Math.PI / 12);
    ctx.fillStyle = '#1b0d12';
    ctx.fill();
    ctx.strokeStyle = '#070305';
    ctx.lineWidth = 2.6;
    ctx.stroke();

    // Rim rivets
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2;
      const rx = Math.cos(a) * r * 0.96;
      const ry = Math.sin(a) * r * 0.96;
      ctx.fillStyle = '#090406';
      ctx.beginPath();
      ctx.arc(rx, ry, 2.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(255, 175, 115, 0.34)';
      ctx.beginPath();
      ctx.arc(rx - 0.6, ry - 0.6, 1.1, 0, Math.PI * 2);
      ctx.fill();
    }

    // 2. Deep magma pit underneath (clipped circle)
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.87, 0, Math.PI * 2);
    ctx.clip();

    const magmaGrad = ctx.createRadialGradient(0, 0, r * 0.08, 0, 0, r * 0.9);
    magmaGrad.addColorStop(0, `rgba(255, 180, 48, ${0.42 * furnace})`);
    magmaGrad.addColorStop(0.45, `rgba(234, 88, 12, ${0.34 * furnace})`);
    magmaGrad.addColorStop(0.8, 'rgba(92, 16, 12, 0.65)');
    magmaGrad.addColorStop(1, '#120508');
    ctx.fillStyle = magmaGrad;
    ctx.fillRect(-r, -r, r * 2, r * 2);

    // 3. Slowly rotating heavy beveled steel turbine blades
    ctx.save();
    ctx.rotate(bladeAngle);
    const bladeCount = 6;
    for (let b = 0; b < bladeCount; b++) {
      ctx.save();
      ctx.rotate((b / bladeCount) * Math.PI * 2);

      // Blade drop shadow onto magma pit
      ctx.fillStyle = 'rgba(8, 2, 4, 0.65)';
      ctx.beginPath();
      ctx.moveTo(r * 0.16, -6);
      ctx.lineTo(r * 0.86, -r * 0.22);
      ctx.lineTo(r * 0.86, r * 0.12);
      ctx.lineTo(r * 0.16, 10);
      ctx.closePath();
      ctx.fill();

      // Heavy angled steel fan blade
      const bGrad = ctx.createLinearGradient(0, -r * 0.2, 0, r * 0.16);
      bGrad.addColorStop(0, '#3a2228');
      bGrad.addColorStop(0.45, '#221318');
      bGrad.addColorStop(1, '#12080b');
      ctx.fillStyle = bGrad;
      ctx.beginPath();
      ctx.moveTo(r * 0.14, -9);
      ctx.lineTo(r * 0.85, -r * 0.24);
      ctx.lineTo(r * 0.85, r * 0.08);
      ctx.lineTo(r * 0.14, 7);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 165, 105, 0.2)';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      ctx.restore();
    }

    // Central riveted turbine hub cap
    ctx.fillStyle = '#26141a';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.22, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#090305';
    ctx.lineWidth = 2.2;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255, 145, 50, 0.34)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.14, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // 4. Protective dark industrial floor grate spanning over the turbine
    ctx.strokeStyle = 'rgba(18, 9, 13, 0.88)';
    ctx.lineWidth = 5;
    ctx.beginPath();
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI;
      ctx.moveTo(Math.cos(a) * -r, Math.sin(a) * -r);
      ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    ctx.stroke();

    // Concentric protective grate rings
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.48, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.72, 0, Math.PI * 2);
    ctx.stroke();

    // Specular edge glint on protective grate
    ctx.strokeStyle = 'rgba(255, 175, 120, 0.16)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.48, 0, Math.PI * 2);
    ctx.stroke();

    ctx.restore();

    // Crisp recessed rim shadow around turbine opening
    ctx.strokeStyle = 'rgba(255, 125, 36, 0.34)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.88, 0, Math.PI * 2);
    ctx.stroke();
  }

  /** Raised steel industrial catwalk bridge with yellow/black safety rails over glowing molten fissure */
  private drawCatwalkBridge(
    ctx: CanvasRenderingContext2D,
    lm: WorldLandmark,
    time: number,
  ): void {
    const r = lm.radius;
    const glow = 0.82 + 0.18 * Math.sin(time * 3.1 + lm.phase);

    // 1. Jagged glowing molten lava channel running vertically underneath the bridge
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(-r * 0.32, -r * 0.92);
    ctx.lineTo(r * 0.18, -r * 0.96);
    ctx.lineTo(r * 0.38, -r * 0.34);
    ctx.lineTo(r * 0.22, r * 0.32);
    ctx.lineTo(r * 0.36, r * 0.94);
    ctx.lineTo(-r * 0.24, r * 0.92);
    ctx.lineTo(-r * 0.38, r * 0.25);
    ctx.lineTo(-r * 0.2, -r * 0.36);
    ctx.closePath();

    ctx.fillStyle = '#190609';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 110, 24, 0.38)';
    ctx.lineWidth = 2.2;
    ctx.stroke();

    // Inner glowing magma stream
    ctx.clip();
    const lavaGrad = ctx.createLinearGradient(-r * 0.36, 0, r * 0.36, 0);
    lavaGrad.addColorStop(0, 'rgba(120, 18, 12, 0.65)');
    lavaGrad.addColorStop(0.5, `rgba(249, 115, 22, ${0.46 * glow})`);
    lavaGrad.addColorStop(1, 'rgba(120, 18, 12, 0.65)');
    ctx.fillStyle = lavaGrad;
    ctx.fillRect(-r, -r, r * 2, r * 2);

    // Meandering bright amber lava vein
    ctx.strokeStyle = `rgba(255, 214, 92, ${0.42 * glow})`;
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(-4, -r);
    ctx.bezierCurveTo(14, -r * 0.35, -16, r * 0.35, 6, r);
    ctx.stroke();
    ctx.restore();

    // 2. Raised steel catwalk bridge crossing horizontally over the lava
    const bw = r * 1.72;
    const bh = r * 0.64;
    const hbw = bw * 0.5;
    const hbh = bh * 0.5;

    // Bridge drop shadow cast onto lava channel below
    ctx.fillStyle = 'rgba(5, 2, 4, 0.72)';
    ctx.fillRect(-hbw + 5, -hbh + 8, bw, bh);

    // Metallic deck plate
    const deckGrad = ctx.createLinearGradient(0, -hbh, 0, hbh);
    deckGrad.addColorStop(0, '#2e1b22');
    deckGrad.addColorStop(0.5, '#1e1116');
    deckGrad.addColorStop(1, '#12080c');
    ctx.fillStyle = deckGrad;
    ctx.fillRect(-hbw, -hbh, bw, bh);
    ctx.strokeStyle = '#070305';
    ctx.lineWidth = 2;
    ctx.strokeRect(-hbw, -hbh, bw, bh);

    // Deck grate slats
    ctx.strokeStyle = 'rgba(255, 175, 120, 0.12)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    for (let x = -hbw + 14; x < hbw - 10; x += 14) {
      ctx.moveTo(x, -hbh + 8);
      ctx.lineTo(x, hbh - 8);
    }
    ctx.stroke();

    // Top & bottom yellow/black hazard safety rails
    const drawRail = (ry: number) => {
      ctx.save();
      ctx.beginPath();
      ctx.rect(-hbw, ry, bw, 7);
      ctx.clip();
      ctx.fillStyle = '#11070a';
      ctx.fillRect(-hbw, ry, bw, 7);
      ctx.strokeStyle = 'rgba(245, 175, 20, 0.55)';
      ctx.lineWidth = 4.2;
      ctx.beginPath();
      for (let d = -hbw - 10; d < hbw + 20; d += 13) {
        ctx.moveTo(d, ry - 2);
        ctx.lineTo(d + 7, ry + 9);
      }
      ctx.stroke();
      ctx.restore();
      ctx.strokeStyle = '#060204';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(-hbw, ry, bw, 7);
    };
    drawRail(-hbh);
    drawRail(hbh - 7);

    // Side stanchion bolts along rails
    for (let x = -hbw + 12; x <= hbw - 12; x += bw * 0.24) {
      ctx.fillStyle = '#3b242c';
      ctx.fillRect(x - 3, -hbh - 2, 6, 4);
      ctx.fillRect(x - 3, hbh - 2, 6, 4);
    }
  }

  /** Heavy coolant pipe manifolds & pressure junctions with pulsing heat gauges & drifting steam */
  private drawCoolantManifold(
    ctx: CanvasRenderingContext2D,
    lm: WorldLandmark,
    time: number,
  ): void {
    const r = lm.radius;

    // Ground shadow
    ctx.fillStyle = 'rgba(5, 2, 4, 0.58)';
    ctx.beginPath();
    ctx.ellipse(4, 6, r * 0.9, r * 0.62, 0, 0, Math.PI * 2);
    ctx.fill();

    // Helper: heavy cylindrical iron pipe with highlight ridge
    const drawPipe = (x1: number, y1: number, x2: number, y2: number, width: number) => {
      ctx.lineCap = 'butt';
      ctx.strokeStyle = '#090305';
      ctx.lineWidth = width + 4;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();

      ctx.strokeStyle = '#28171d';
      ctx.lineWidth = width;
      ctx.stroke();

      ctx.strokeStyle = 'rgba(255, 190, 145, 0.22)';
      ctx.lineWidth = Math.max(2, width * 0.22);
      ctx.beginPath();
      ctx.moveTo(x1, y1 - width * 0.16);
      ctx.lineTo(x2, y2 - width * 0.16);
      ctx.stroke();
    };

    // Main intersecting manifold pipes
    drawPipe(-r * 0.88, -r * 0.16, r * 0.88, -r * 0.16, 15);
    drawPipe(-r * 0.82, r * 0.22, r * 0.82, r * 0.22, 13);
    drawPipe(-r * 0.26, -r * 0.66, -r * 0.26, r * 0.66, 14);
    drawPipe(r * 0.34, -r * 0.54, r * 0.34, r * 0.56, 12);

    // Bolted flange collars
    ctx.fillStyle = '#382028';
    ctx.strokeStyle = '#090305';
    ctx.lineWidth = 1.4;
    const flanges: Array<[number, number, number, number]> = [
      [-r * 0.62, -r * 0.16 - 10, 7, 20],
      [r * 0.58, -r * 0.16 - 10, 7, 20],
      [-r * 0.56, r * 0.22 - 9, 7, 18],
      [r * 0.54, r * 0.22 - 9, 7, 18],
    ];
    for (const [fx, fy, fw, fh] of flanges) {
      ctx.fillRect(fx, fy, fw, fh);
      ctx.strokeRect(fx, fy, fw, fh);
    }

    // Central hexagonal pressure junction valve
    traceRegularPolygon(ctx, 6, r * 0.32, Math.PI / 6);
    ctx.fillStyle = '#221218';
    ctx.fill();
    ctx.strokeStyle = '#070204';
    ctx.lineWidth = 2.2;
    ctx.stroke();

    // Pulsing heat pressure gauge dial
    const heatPulse = 0.55 + 0.45 * Math.sin(time * 3.8 + lm.phase);
    ctx.fillStyle = '#0d0608';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.18, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = `rgba(255, 165, 38, ${0.45 + 0.35 * heatPulse})`;
    ctx.lineWidth = 2;
    ctx.stroke();

    // Animated pressure needle
    const needleA = -Math.PI * 0.75 + heatPulse * Math.PI * 1.1;
    ctx.strokeStyle = '#ff6d00';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(needleA) * r * 0.13, Math.sin(needleA) * r * 0.13);
    ctx.stroke();

    // Secondary glowing gauge on right junction
    ctx.fillStyle = `rgba(56, 235, 160, ${0.35 + 0.3 * Math.cos(time * 2.5 + lm.phase)})`;
    ctx.beginPath();
    ctx.arc(r * 0.34, -r * 0.16, 4.2, 0, Math.PI * 2);
    ctx.fill();

    // Soft drifting translucent steam wisps venting from relief valve
    for (let s = 0; s < 3; s++) {
      const cycle = (time * 0.48 + lm.phase + s * 0.33) % 1;
      const sx = -r * 0.26 + Math.sin(cycle * 4 + s) * 10 + cycle * 24;
      const sy = -r * 0.16 - cycle * 38;
      const sr = 7 + cycle * 18;
      const alpha = Math.sin(cycle * Math.PI) * 0.16;
      ctx.fillStyle = `rgba(255, 224, 200, ${alpha})`;
      ctx.beginPath();
      ctx.arc(sx, sy, sr, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  /** Scorched foundry blast plate with glowing furnace vent grates */
  private drawBlastPlate(
    ctx: CanvasRenderingContext2D,
    lm: WorldLandmark,
    time: number,
  ): void {
    const w = lm.radius * 1.65;
    const h = lm.radius * 1.15;
    const hw = w * 0.5;
    const hh = h * 0.5;
    const glow = 0.65 + 0.35 * Math.sin(time * 2.2 + lm.phase);

    // Chamfered octagonal steel forge plate
    const ch = 18;
    ctx.beginPath();
    ctx.moveTo(-hw + ch, -hh);
    ctx.lineTo(hw - ch, -hh);
    ctx.lineTo(hw, -hh + ch);
    ctx.lineTo(hw, hh - ch);
    ctx.lineTo(hw - ch, hh);
    ctx.lineTo(-hw + ch, hh);
    ctx.lineTo(-hw, hh - ch);
    ctx.lineTo(-hw, -hh + ch);
    ctx.closePath();

    const pGrad = ctx.createLinearGradient(-hw, -hh, hw, hh);
    pGrad.addColorStop(0, '#2a161c');
    pGrad.addColorStop(0.5, '#190d12');
    pGrad.addColorStop(1, '#0e0609');
    ctx.fillStyle = pGrad;
    ctx.fill();
    ctx.strokeStyle = '#070305';
    ctx.lineWidth = 2.4;
    ctx.stroke();

    // Inner specular bevel
    ctx.strokeStyle = 'rgba(255, 165, 110, 0.16)';
    ctx.lineWidth = 1.1;
    ctx.strokeRect(-hw + 12, -hh + 12, w - 24, h - 24);

    // Carbonized scorch patch in corner
    ctx.fillStyle = 'rgba(5, 2, 3, 0.55)';
    ctx.beginPath();
    ctx.ellipse(hw * 0.36, -hh * 0.25, rClamp(w * 0.24), rClamp(h * 0.22), 0.4, 0, Math.PI * 2);
    ctx.fill();

    // Twin recessed glowing furnace vent grates
    const drawVent = (vx: number, vy: number, vw: number, vh: number) => {
      ctx.fillStyle = '#0a0305';
      ctx.fillRect(vx, vy, vw, vh);
      ctx.fillStyle = `rgba(255, 115, 22, ${0.28 * glow})`;
      ctx.fillRect(vx + 3, vy + 3, vw - 6, vh - 6);

      // Louver bars
      ctx.fillStyle = '#1b0d12';
      for (let ly = vy + 6; ly < vy + vh - 4; ly += 8) {
        ctx.fillRect(vx + 2, ly, vw - 4, 3.5);
      }
      ctx.strokeStyle = 'rgba(255, 160, 95, 0.24)';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(vx, vy, vw, vh);
    };

    const vw = w * 0.34;
    const vh = h * 0.56;
    drawVent(-hw + 18, -vh * 0.5, vw, vh);
    drawVent(hw - 18 - vw, -vh * 0.5, vw, vh);

    // Stenciled industrial code
    ctx.font = '700 10px "Inter", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(255, 185, 115, 0.28)';
    ctx.fillText(lm.label ?? 'CORE-04', 0, hh - 19);
  }

  // ===========================================================================
  // BIOME 3: CRYO DATASTREAM SET-PIECES
  // ===========================================================================

  /** Translucent Crystalline Ice Glaciers & Shattered Frost Spires jutting from cracked ice */
  private drawIceGlacier(
    ctx: CanvasRenderingContext2D,
    lm: WorldLandmark,
    time: number,
  ): void {
    const r = lm.radius;
    const shimmer = 0.78 + 0.22 * Math.sin(time * 2.1 + lm.phase);

    // 1. Radial fractured ice pressure cracks on the floor
    ctx.strokeStyle = 'rgba(186, 240, 255, 0.26)';
    ctx.lineWidth = 1.2;
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2 + lm.seed * 1.4;
      const len = r * (0.72 + ((k * 37) % 10) * 0.035);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(a + 0.14) * len * 0.48, Math.sin(a + 0.14) * len * 0.48);
      ctx.lineTo(Math.cos(a) * len, Math.sin(a) * len);
      ctx.stroke();
    }

    // 2. Soft frosted snow base drift around glacier cluster
    ctx.fillStyle = 'rgba(148, 224, 255, 0.11)';
    ctx.beginPath();
    ctx.ellipse(0, 4, r * 0.78, r * 0.58, 0.2, 0, Math.PI * 2);
    ctx.fill();

    // 3. Multi-faceted translucent crystal spires jutting outward
    const drawCrystal = (
      ox: number,
      oy: number,
      ang: number,
      len: number,
      wid: number,
    ) => {
      ctx.save();
      ctx.translate(ox, oy);
      ctx.rotate(ang);

      // Ice cast shadow
      ctx.fillStyle = 'rgba(2, 10, 24, 0.56)';
      ctx.beginPath();
      ctx.moveTo(4, -wid * 0.55 + 5);
      ctx.lineTo(len + 6, 6);
      ctx.lineTo(4, wid * 0.55 + 5);
      ctx.lineTo(-wid * 0.45 + 4, 5);
      ctx.closePath();
      ctx.fill();

      // Main translucent glacier body
      const cg = ctx.createLinearGradient(-wid * 0.4, -wid * 0.6, len, wid * 0.6);
      cg.addColorStop(0, 'rgba(165, 240, 255, 0.46)');
      cg.addColorStop(0.5, 'rgba(34, 138, 198, 0.42)');
      cg.addColorStop(1, 'rgba(10, 46, 88, 0.55)');
      ctx.fillStyle = cg;
      ctx.beginPath();
      ctx.moveTo(0, -wid * 0.55);
      ctx.lineTo(len, 0);
      ctx.lineTo(0, wid * 0.55);
      ctx.lineTo(-wid * 0.42, 0);
      ctx.closePath();
      ctx.fill();

      // Bright top-left specular crystal facet
      ctx.fillStyle = `rgba(225, 252, 255, ${0.34 * shimmer})`;
      ctx.beginPath();
      ctx.moveTo(-wid * 0.42, 0);
      ctx.lineTo(0, -wid * 0.55);
      ctx.lineTo(len, 0);
      ctx.lineTo(len * 0.25, -wid * 0.06);
      ctx.closePath();
      ctx.fill();

      // Crisp refractive crystal edges
      ctx.strokeStyle = `rgba(195, 246, 255, ${0.46 * shimmer})`;
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(0, -wid * 0.55);
      ctx.lineTo(len, 0);
      ctx.lineTo(0, wid * 0.55);
      ctx.lineTo(-wid * 0.42, 0);
      ctx.closePath();
      ctx.stroke();

      // Inner spine ridge
      ctx.strokeStyle = 'rgba(235, 254, 255, 0.4)';
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.moveTo(-wid * 0.42, 0);
      ctx.lineTo(len, 0);
      ctx.stroke();

      ctx.restore();
    };

    drawCrystal(-r * 0.16, r * 0.08, -2.2, r * 0.62, r * 0.34);
    drawCrystal(r * 0.12, r * 0.16, 0.55, r * 0.68, r * 0.38);
    drawCrystal(-r * 0.04, -r * 0.06, -0.78, r * 0.86, r * 0.44);
  }

  /** Submerged glowing Hexagonal Quantum Mainframe Pad frozen under thick crystal ice */
  private drawQuantumMainframe(
    ctx: CanvasRenderingContext2D,
    lm: WorldLandmark,
    time: number,
  ): void {
    const r = lm.radius;
    const pulse = 0.72 + 0.28 * Math.sin(time * 2.5 + lm.phase);

    // Outer recessed frost-rimmed hex basin
    traceRegularPolygon(ctx, 6, r, Math.PI / 6);
    ctx.fillStyle = '#041224';
    ctx.fill();
    ctx.strokeStyle = 'rgba(125, 226, 255, 0.34)';
    ctx.lineWidth = 2.4;
    ctx.stroke();

    // Inner hexagonal quantum circuit rings
    traceRegularPolygon(ctx, 6, r * 0.78, Math.PI / 6);
    ctx.strokeStyle = `rgba(56, 249, 215, ${0.24 * pulse})`;
    ctx.lineWidth = 2;
    ctx.stroke();

    traceRegularPolygon(ctx, 6, r * 0.52, Math.PI / 6);
    ctx.fillStyle = 'rgba(8, 34, 68, 0.65)';
    ctx.fill();
    ctx.strokeStyle = `rgba(0, 210, 255, ${0.36 * pulse})`;
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // 6 radial submerged data conduits + animated flowing light pulses!
    for (let k = 0; k < 6; k++) {
      const a = Math.PI / 6 + (k / 6) * Math.PI * 2;
      const x1 = Math.cos(a) * r * 0.24;
      const y1 = Math.sin(a) * r * 0.24;
      const x2 = Math.cos(a) * r * 0.92;
      const y2 = Math.sin(a) * r * 0.92;

      ctx.strokeStyle = 'rgba(0, 215, 255, 0.22)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();

      // Animated data packet traveling outward/inward along conduit
      const t = (time * 0.55 + lm.phase + k * 0.167) % 1;
      const px = x1 + (x2 - x1) * t;
      const py = y1 + (y2 - y1) * t;
      ctx.fillStyle = 'rgba(180, 252, 255, 0.78)';
      ctx.beginPath();
      ctx.arc(px, py, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Glowing submerged quantum core
    ctx.fillStyle = `rgba(56, 249, 215, ${0.32 * pulse})`;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = `rgba(210, 252, 255, ${0.6 * pulse})`;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Thick translucent frozen ice sheet glazing over the mainframe
    ctx.save();
    traceRegularPolygon(ctx, 6, r * 0.96, Math.PI / 6);
    ctx.clip();
    ctx.fillStyle = 'rgba(165, 235, 255, 0.065)';
    ctx.beginPath();
    ctx.moveTo(-r, -r * 0.45);
    ctx.lineTo(r * 0.35, -r);
    ctx.lineTo(r * 0.72, -r);
    ctx.lineTo(-r, r * 0.15);
    ctx.closePath();
    ctx.fill();

    // Surface ice hairline fracture
    ctx.strokeStyle = 'rgba(218, 250, 255, 0.24)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(-r * 0.65, -r * 0.3);
    ctx.lineTo(-r * 0.12, -r * 0.08);
    ctx.lineTo(r * 0.32, r * 0.26);
    ctx.stroke();
    ctx.restore();
  }

  /** Layered snowdrifts, frosted supply crate clusters & glowing frozen cryo-pods */
  private drawCryoSupplyCluster(
    ctx: CanvasRenderingContext2D,
    lm: WorldLandmark,
    time: number,
  ): void {
    const r = lm.radius;
    const podGlow = 0.65 + 0.35 * Math.sin(time * 2.3 + lm.phase);

    // 1. Soft layered snowdrifts
    ctx.fillStyle = 'rgba(165, 228, 250, 0.12)';
    ctx.beginPath();
    ctx.ellipse(-r * 0.18, r * 0.12, r * 0.82, r * 0.56, -0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(205, 244, 255, 0.1)';
    ctx.beginPath();
    ctx.ellipse(r * 0.2, -r * 0.08, r * 0.62, r * 0.42, 0.35, 0, Math.PI * 2);
    ctx.fill();

    // 2. Frosted supply crate cluster (2 angled beveled crates)
    const drawCrate = (cx: number, cy: number, cw: number, ch: number, rot: number) => {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(rot);
      // Shadow
      ctx.fillStyle = 'rgba(2, 10, 24, 0.58)';
      ctx.fillRect(-cw * 0.5 + 4, -ch * 0.5 + 5, cw, ch);
      // Crate hull
      ctx.fillStyle = '#142a44';
      ctx.fillRect(-cw * 0.5, -ch * 0.5, cw, ch);
      ctx.strokeStyle = '#071220';
      ctx.lineWidth = 1.8;
      ctx.strokeRect(-cw * 0.5, -ch * 0.5, cw, ch);
      // Recessed lid panel & cyan latch band
      ctx.strokeStyle = 'rgba(125, 211, 252, 0.3)';
      ctx.lineWidth = 1;
      ctx.strokeRect(-cw * 0.38, -ch * 0.36, cw * 0.76, ch * 0.72);
      ctx.fillStyle = 'rgba(56, 249, 215, 0.25)';
      ctx.fillRect(-cw * 0.42, -2, cw * 0.84, 4);
      // Snow-dusted top-left edge
      ctx.fillStyle = 'rgba(220, 248, 255, 0.36)';
      ctx.beginPath();
      ctx.ellipse(-cw * 0.2, -ch * 0.25, cw * 0.26, ch * 0.16, -0.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    };

    drawCrate(-r * 0.34, -r * 0.18, r * 0.42, r * 0.34, -0.22);
    drawCrate(-r * 0.22, r * 0.26, r * 0.34, r * 0.28, 0.35);

    // 3. Glowing frozen cryo-stasis pod
    ctx.save();
    ctx.translate(r * 0.26, 0);
    ctx.rotate(0.18);
    const pw = r * 0.46;
    const ph = r * 0.92;

    // Shadow
    ctx.fillStyle = 'rgba(2, 10, 24, 0.62)';
    traceRoundedRect(ctx, -pw * 0.5 + 5, -ph * 0.5 + 6, pw, ph, pw * 0.46);
    ctx.fill();

    // Metallic capsule housing
    ctx.fillStyle = '#12263e';
    traceRoundedRect(ctx, -pw * 0.5, -ph * 0.5, pw, ph, pw * 0.46);
    ctx.fill();
    ctx.strokeStyle = 'rgba(130, 224, 255, 0.36)';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // Glowing frozen bio-stasis glass window
    const podGrad = ctx.createLinearGradient(-pw * 0.3, 0, pw * 0.3, 0);
    podGrad.addColorStop(0, `rgba(56, 249, 215, ${0.22 * podGlow})`);
    podGrad.addColorStop(0.5, `rgba(175, 250, 255, ${0.42 * podGlow})`);
    podGrad.addColorStop(1, `rgba(14, 165, 233, ${0.22 * podGlow})`);
    ctx.fillStyle = podGrad;
    traceRoundedRect(ctx, -pw * 0.32, -ph * 0.32, pw * 0.64, ph * 0.64, pw * 0.28);
    ctx.fill();

    // Steel end-cap bands
    ctx.fillStyle = '#203b5c';
    ctx.fillRect(-pw * 0.44, -ph * 0.35, pw * 0.88, 6);
    ctx.fillRect(-pw * 0.44, ph * 0.35 - 6, pw * 0.88, 6);
    ctx.restore();
  }

  // ===========================================================================
  // BIOME 4: VOID SINGULARITY SET-PIECES
  // ===========================================================================

  /** Giant rotating Astral Astrolabe / Constellation Magic Circle etched in purple-gold geometry */
  private drawAstralAstrolabe(
    ctx: CanvasRenderingContext2D,
    lm: WorldLandmark,
    time: number,
  ): void {
    const r = lm.radius;
    const pulse = 0.72 + 0.28 * Math.sin(time * 1.9 + lm.phase);
    const outerRot = time * 0.085 + lm.phase;
    const innerRot = -time * 0.14 - lm.phase;

    // Outer rotating degree & zodiac ring
    ctx.save();
    ctx.rotate(outerRot);
    ctx.strokeStyle = `rgba(180, 76, 255, ${0.28 * pulse})`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.96, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = `rgba(255, 213, 79, ${0.24 * pulse})`;
    ctx.lineWidth = 1.2;
    ctx.setLineDash([14, 10]);
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.86, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    // Degree tick marks & orbital pips
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2;
      const major = k % 3 === 0;
      const r0 = major ? r * 0.82 : r * 0.89;
      ctx.strokeStyle = major
        ? `rgba(255, 213, 79, ${0.32 * pulse})`
        : `rgba(192, 132, 252, ${0.2 * pulse})`;
      ctx.lineWidth = major ? 1.6 : 1;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
      ctx.lineTo(Math.cos(a) * r * 0.96, Math.sin(a) * r * 0.96);
      ctx.stroke();

      if (k % 6 === 0) {
        const px = Math.cos(a) * r * 0.91;
        const py = Math.sin(a) * r * 0.91;
        ctx.fillStyle = `rgba(255, 224, 115, ${0.55 * pulse})`;
        ctx.beginPath();
        ctx.arc(px, py, 3.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();

    // Inner counter-rotating sacred hexagram & constellation geometry
    ctx.save();
    ctx.rotate(innerRot);
    ctx.strokeStyle = `rgba(216, 180, 254, ${0.24 * pulse})`;
    ctx.lineWidth = 1.4;
    traceRegularPolygon(ctx, 3, r * 0.72, 0);
    ctx.stroke();
    ctx.strokeStyle = `rgba(255, 213, 79, ${0.22 * pulse})`;
    traceRegularPolygon(ctx, 3, r * 0.72, Math.PI);
    ctx.stroke();

    // Inner arcane circle
    ctx.strokeStyle = `rgba(180, 76, 255, ${0.32 * pulse})`;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.42, 0, Math.PI * 2);
    ctx.stroke();

    // Constellation star nodes connected by thin golden threads
    const stars: Array<[number, number]> = [
      [-r * 0.34, -r * 0.16],
      [-r * 0.08, -r * 0.32],
      [r * 0.24, -r * 0.14],
      [r * 0.12, r * 0.26],
      [-r * 0.22, r * 0.22],
    ];
    ctx.strokeStyle = `rgba(255, 213, 79, ${0.24 * pulse})`;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i < stars.length; i++) {
      const [sx, sy] = stars[i];
      if (i === 0) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    }
    ctx.stroke();

    for (const [sx, sy] of stars) {
      ctx.fillStyle = `rgba(255, 232, 145, ${0.6 * pulse})`;
      ctx.beginPath();
      ctx.arc(sx, sy, 2.6, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // Subtle glowing central singularity eye
    ctx.fillStyle = `rgba(180, 76, 255, ${0.25 * pulse})`;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.12, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = `rgba(255, 224, 130, ${0.55 * pulse})`;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.045, 0, Math.PI * 2);
    ctx.fill();
  }

  /** Floating Shattered Obsidian Temple Plaza separated by dark star-filled cosmic floor rifts */
  private drawObsidianPlaza(
    ctx: CanvasRenderingContext2D,
    lm: WorldLandmark,
    time: number,
  ): void {
    const r = lm.radius;

    // 1. Dark star-filled cosmic floor rift torn open underneath
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(-r * 0.88, -r * 0.28);
    ctx.lineTo(-r * 0.22, -r * 0.72);
    ctx.lineTo(r * 0.58, -r * 0.56);
    ctx.lineTo(r * 0.92, r * 0.14);
    ctx.lineTo(r * 0.34, r * 0.74);
    ctx.lineTo(-r * 0.54, r * 0.62);
    ctx.closePath();

    ctx.fillStyle = '#030109';
    ctx.fill();
    ctx.strokeStyle = 'rgba(180, 76, 255, 0.34)';
    ctx.lineWidth = 2.2;
    ctx.stroke();

    // Twinkling deep-space stars inside the cosmic floor rift!
    ctx.clip();
    const riftNebula = ctx.createRadialGradient(0, 0, 4, 0, 0, r * 0.85);
    riftNebula.addColorStop(0, 'rgba(98, 28, 175, 0.32)');
    riftNebula.addColorStop(0.6, 'rgba(34, 10, 72, 0.22)');
    riftNebula.addColorStop(1, 'rgba(3, 1, 9, 0)');
    ctx.fillStyle = riftNebula;
    ctx.fillRect(-r, -r, r * 2, r * 2);

    for (let s = 0; s < 22; s++) {
      const sx = (hash2(s, 1, lm.id) - 0.5) * r * 1.65;
      const sy = (hash2(s, 2, lm.id) - 0.5) * r * 1.35;
      const tw = 0.35 + 0.65 * Math.sin(time * (2.2 + (s % 4) * 0.7) + s * 2.1 + lm.phase);
      ctx.fillStyle =
        s % 4 === 0
          ? `rgba(255, 213, 79, ${0.75 * tw})`
          : `rgba(235, 220, 255, ${0.75 * tw})`;
      ctx.beginPath();
      ctx.arc(sx, sy, s % 5 === 0 ? 1.8 : 1.1, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // 2. Shattered floating obsidian temple stone slabs suspended over the cosmic rift
    const drawObsidianSlab = (pts: Array<[number, number]>, goldAccent: boolean) => {
      // Soft drop depth onto rift
      ctx.fillStyle = 'rgba(2, 0, 8, 0.78)';
      ctx.beginPath();
      pts.forEach(([px, py], idx) => {
        if (idx === 0) ctx.moveTo(px + 4, py + 6);
        else ctx.lineTo(px + 4, py + 6);
      });
      ctx.closePath();
      ctx.fill();

      // Beveled obsidian slab face
      ctx.fillStyle = '#140c24';
      ctx.beginPath();
      pts.forEach(([px, py], idx) => {
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = goldAccent
        ? 'rgba(255, 213, 79, 0.36)'
        : 'rgba(180, 120, 255, 0.3)';
      ctx.lineWidth = 1.6;
      ctx.stroke();
    };

    // Left main temple slab
    drawObsidianSlab(
      [
        [-r * 0.82, -r * 0.38],
        [-r * 0.14, -r * 0.58],
        [-r * 0.06, r * 0.24],
        [-r * 0.72, r * 0.44],
      ],
      true,
    );

    // Right fractured temple slab (separated by the glowing star-filled rift!)
    drawObsidianSlab(
      [
        [r * 0.16, -r * 0.46],
        [r * 0.78, -r * 0.26],
        [r * 0.72, r * 0.48],
        [r * 0.08, r * 0.56],
      ],
      false,
    );

    // Small detached hovering stone splinter
    const drift = Math.sin(time * 1.4 + lm.phase) * 3;
    drawObsidianSlab(
      [
        [-r * 0.12, r * 0.38 + drift],
        [r * 0.12, r * 0.32 + drift],
        [r * 0.04, r * 0.64 + drift],
      ],
      true,
    );
  }

  /** Hovering crystalline rune obelisk casting soft shadows & glowing violet-gold energy arcs */
  private drawRuneObelisk(
    ctx: CanvasRenderingContext2D,
    lm: WorldLandmark,
    time: number,
  ): void {
    const r = lm.radius;
    const bob = Math.sin(time * 1.8 + lm.phase) * 4.5;
    const pulse = 0.68 + 0.32 * Math.sin(time * 3.0 + lm.phase);

    // 1. Etched floor containment dais
    traceRegularPolygon(ctx, 8, r * 0.82, Math.PI / 8);
    ctx.fillStyle = 'rgba(14, 7, 28, 0.72)';
    ctx.fill();
    ctx.strokeStyle = `rgba(180, 76, 255, ${0.28 * pulse})`;
    ctx.lineWidth = 1.8;
    ctx.stroke();

    // 4 floor anchor pylons
    const anchors: Array<[number, number]> = [];
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2 + Math.PI / 4;
      const ax = Math.cos(a) * r * 0.74;
      const ay = Math.sin(a) * r * 0.74;
      anchors.push([ax, ay]);
      ctx.fillStyle = '#1b1033';
      ctx.beginPath();
      ctx.arc(ax, ay, 5.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = `rgba(255, 213, 79, ${0.55 * pulse})`;
      ctx.beginPath();
      ctx.arc(ax, ay, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // 2. Soft hovering shadow cast onto dais below
    ctx.fillStyle = 'rgba(2, 0, 8, 0.62)';
    ctx.beginPath();
    ctx.ellipse(4, 12, r * 0.34, r * 0.2, 0, 0, Math.PI * 2);
    ctx.fill();

    // 3. Glowing violet-gold energy arcs crackling between obelisk & floor anchors
    const activeAnchor = Math.floor((time * 1.4 + lm.phase) % 4);
    const [ax, ay] = anchors[activeAnchor];
    const midX = ax * 0.5 + Math.sin(time * 16 + lm.phase) * 6;
    const midY = ay * 0.5 + Math.cos(time * 14 + lm.phase) * 6;
    ctx.strokeStyle = `rgba(216, 180, 254, ${0.52 * pulse})`;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(0, -6 + bob);
    ctx.lineTo(midX, midY);
    ctx.lineTo(ax, ay);
    ctx.stroke();
    ctx.strokeStyle = `rgba(255, 224, 120, ${0.65 * pulse})`;
    ctx.lineWidth = 1;
    ctx.stroke();

    // 4. Hovering faceted crystalline rune obelisk
    ctx.save();
    ctx.translate(0, -8 + bob);
    const ow = r * 0.34;
    const oh = r * 0.62;

    const obGrad = ctx.createLinearGradient(-ow, -oh, ow, oh);
    obGrad.addColorStop(0, '#4a2678');
    obGrad.addColorStop(0.5, '#1e1038');
    obGrad.addColorStop(1, '#0c051a');
    ctx.fillStyle = obGrad;
    ctx.beginPath();
    ctx.moveTo(0, -oh);
    ctx.lineTo(ow, -oh * 0.12);
    ctx.lineTo(ow * 0.56, oh * 0.72);
    ctx.lineTo(0, oh);
    ctx.lineTo(-ow * 0.56, oh * 0.72);
    ctx.lineTo(-ow, -oh * 0.12);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(216, 180, 254, 0.5)';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // Specular crystal left facet
    ctx.fillStyle = 'rgba(216, 180, 254, 0.14)';
    ctx.beginPath();
    ctx.moveTo(0, -oh);
    ctx.lineTo(-ow, -oh * 0.12);
    ctx.lineTo(-ow * 0.56, oh * 0.72);
    ctx.lineTo(0, oh);
    ctx.closePath();
    ctx.fill();

    // Glowing etched violet-gold spine runes
    ctx.strokeStyle = `rgba(255, 213, 79, ${0.72 * pulse})`;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(0, -oh * 0.55);
    ctx.lineTo(0, oh * 0.45);
    ctx.moveTo(-ow * 0.28, -oh * 0.18);
    ctx.lineTo(ow * 0.28, -oh * 0.18);
    ctx.moveTo(-ow * 0.22, oh * 0.14);
    ctx.lineTo(ow * 0.22, oh * 0.14);
    ctx.stroke();
    ctx.restore();
  }

  // ===========================================================================
  // PRE-BAKED LIGHT POOLS & SCORCH STAMPS (FAST + HEADLESS SAFE)
  // ===========================================================================
  private drawLightPool(
    ctx: CanvasRenderingContext2D,
    color: PoolColorKey,
    x: number,
    y: number,
    radius: number,
    alpha: number,
  ): void {
    if (radius <= 2 || alpha <= 0.005) return;
    const sprite = this.lightPools.get(color);
    if (sprite) {
      const prevAlpha = ctx.globalAlpha;
      ctx.globalAlpha = prevAlpha * Math.min(1, alpha);
      ctx.drawImage(sprite, x - radius, y - radius, radius * 2, radius * 2);
      ctx.globalAlpha = prevAlpha;
    }
  }

  private bakeLightPools(): void {
    const specs: Record<PoolColorKey, [string, string]> = {
      cyan: ['rgba(0, 240, 255, 0.65)', 'rgba(0, 140, 255, 0)'],
      magenta: ['rgba(255, 46, 122, 0.6)', 'rgba(180, 10, 96, 0)'],
      orange: ['rgba(255, 110, 24, 0.68)', 'rgba(160, 28, 8, 0)'],
      amber: ['rgba(255, 185, 36, 0.62)', 'rgba(180, 75, 8, 0)'],
      ice: ['rgba(118, 228, 255, 0.6)', 'rgba(18, 92, 180, 0)'],
      mint: ['rgba(56, 249, 215, 0.58)', 'rgba(12, 130, 140, 0)'],
      purple: ['rgba(180, 76, 255, 0.64)', 'rgba(72, 14, 150, 0)'],
      gold: ['rgba(255, 213, 79, 0.58)', 'rgba(180, 110, 18, 0)'],
      shadow: ['rgba(2, 4, 10, 0.85)', 'rgba(2, 4, 10, 0)'],
    };

    const size = 64;
    const half = size * 0.5;
    (Object.keys(specs) as PoolColorKey[]).forEach((key) => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const c = canvas.getContext('2d');
        if (!c) return;
        const [inner, outer] = specs[key];
        const g = c.createRadialGradient(half, half, 0, half, half, half);
        g.addColorStop(0, inner);
        g.addColorStop(0.45, inner.replace(/0\.\d+\)/, '0.24)'));
        g.addColorStop(1, outer);
        c.fillStyle = g;
        c.fillRect(0, 0, size, size);
        this.lightPools.set(key, canvas);
      } catch {
        // Safe headless fallback
      }
    });
  }

  private bakeScorchStamps(): void {
    const size = 96;
    const half = size * 0.5;

    for (let variant = 0; variant < 3; variant++) {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const c = canvas.getContext('2d');
        if (!c) continue;

        const rng = createRng(9100 + variant * 313);

        // Soft charred soot gradient base
        const base = c.createRadialGradient(half, half, 4, half, half, half * 0.92);
        base.addColorStop(0, 'rgba(3, 4, 8, 0.95)');
        base.addColorStop(0.42, 'rgba(8, 10, 16, 0.65)');
        base.addColorStop(0.75, 'rgba(12, 12, 18, 0.22)');
        base.addColorStop(1, 'rgba(5, 6, 10, 0)');
        c.fillStyle = base;
        c.beginPath();
        c.arc(half, half, half * 0.92, 0, Math.PI * 2);
        c.fill();

        // Irregular radial blast soot streaks
        c.save();
        c.translate(half, half);
        const rays = 14 + variant * 3;
        for (let k = 0; k < rays; k++) {
          const ang = (k / rays) * Math.PI * 2 + (rng() - 0.5) * 0.28;
          const len = half * (0.48 + rng() * 0.42);
          const wid = 2 + rng() * 4.5;
          c.strokeStyle = `rgba(3, 4, 9, ${0.35 + rng() * 0.4})`;
          c.lineWidth = wid;
          c.lineCap = 'round';
          c.beginPath();
          c.moveTo(Math.cos(ang) * 5, Math.sin(ang) * 5);
          c.lineTo(Math.cos(ang) * len, Math.sin(ang) * len);
          c.stroke();
        }

        // Faint charred ring lip
        c.strokeStyle = 'rgba(42, 46, 58, 0.22)';
        c.lineWidth = 1.4;
        c.beginPath();
        c.arc(0, 0, half * 0.52, 0, Math.PI * 2);
        c.stroke();
        c.restore();

        this.scorchStamps.push(canvas);
      } catch {
        // Safe headless fallback
      }
    }
  }
}

function rClamp(v: number): number {
  return Math.max(4, v);
}

// ============================================================================
// DETERMINISTIC PER-BIOME WORLD LANDMARK GENERATOR (60 SET-PIECES PER BIOME)
// ============================================================================
interface BiomeLandmarkBlueprint {
  kind: LandmarkKind;
  minRadius: number;
  maxRadius: number;
  lightColor: PoolColorKey;
  lightAlpha: number;
  rotateFree: boolean;
}

const BIOME_BLUEPRINTS: Record<BiomeId, BiomeLandmarkBlueprint[]> = {
  neon_ruins: [
    { kind: 'overpass_slab', minRadius: 88, maxRadius: 122, lightColor: 'cyan', lightAlpha: 0.12, rotateFree: true },
    { kind: 'derelict_mecha', minRadius: 72, maxRadius: 96, lightColor: 'cyan', lightAlpha: 0.16, rotateFree: true },
    { kind: 'server_trench', minRadius: 84, maxRadius: 112, lightColor: 'magenta', lightAlpha: 0.16, rotateFree: false },
    { kind: 'holo_sector', minRadius: 74, maxRadius: 98, lightColor: 'cyan', lightAlpha: 0.17, rotateFree: false },
    { kind: 'cyber_medallion', minRadius: 96, maxRadius: 138, lightColor: 'cyan', lightAlpha: 0.18, rotateFree: true },
  ],
  plasma_reactor: [
    { kind: 'cooling_turbine', minRadius: 92, maxRadius: 132, lightColor: 'orange', lightAlpha: 0.21, rotateFree: true },
    { kind: 'catwalk_bridge', minRadius: 94, maxRadius: 126, lightColor: 'amber', lightAlpha: 0.18, rotateFree: true },
    { kind: 'coolant_manifold', minRadius: 76, maxRadius: 102, lightColor: 'orange', lightAlpha: 0.15, rotateFree: false },
    { kind: 'blast_plate', minRadius: 80, maxRadius: 108, lightColor: 'amber', lightAlpha: 0.16, rotateFree: false },
  ],
  cryo_datastream: [
    { kind: 'ice_glacier', minRadius: 78, maxRadius: 114, lightColor: 'ice', lightAlpha: 0.17, rotateFree: true },
    { kind: 'quantum_mainframe', minRadius: 96, maxRadius: 134, lightColor: 'mint', lightAlpha: 0.2, rotateFree: true },
    { kind: 'cryo_supply_cluster', minRadius: 76, maxRadius: 102, lightColor: 'ice', lightAlpha: 0.16, rotateFree: true },
  ],
  void_singularity: [
    { kind: 'astral_astrolabe', minRadius: 106, maxRadius: 152, lightColor: 'purple', lightAlpha: 0.2, rotateFree: true },
    { kind: 'obsidian_plaza', minRadius: 92, maxRadius: 126, lightColor: 'purple', lightAlpha: 0.17, rotateFree: true },
    { kind: 'rune_obelisk', minRadius: 74, maxRadius: 98, lightColor: 'gold', lightAlpha: 0.19, rotateFree: true },
  ],
};

const BIOME_SEEDS: Record<BiomeId, number> = {
  neon_ruins: 0x1a7f3c91,
  plasma_reactor: 0x2b8e4d17,
  cryo_datastream: 0x3c9d5e29,
  void_singularity: 0x4dae6f3b,
};

function buildBiomeLandmarks(biome: BiomeId, arenaRadius: number): WorldLandmark[] {
  const rng = createRng(BIOME_SEEDS[biome] ^ Math.round(arenaRadius));
  const specs = BIOME_BLUEPRINTS[biome];
  const result: WorldLandmark[] = [];

  // 1. Iconic Spawn-Origin Centerpiece Landmark so Frame 1 immediately looks rich & handcrafted!
  const centerpieceKind: LandmarkKind =
    biome === 'neon_ruins'
      ? 'cyber_medallion'
      : biome === 'plasma_reactor'
        ? 'cooling_turbine'
        : biome === 'cryo_datastream'
          ? 'quantum_mainframe'
          : 'astral_astrolabe';
  const centerSpec = specs.find((s) => s.kind === centerpieceKind) ?? specs[0];
  const centerR = Math.round(centerSpec.maxRadius * 1.18);
  result.push({
    id: 0,
    biome,
    kind: centerSpec.kind,
    x: 0,
    y: 0,
    radius: centerR,
    cullRadius: centerR * 1.55,
    rotation: 0,
    scale: 1,
    seed: rng(),
    phase: rng() * Math.PI * 2,
    lightColor: centerSpec.lightColor,
    lightRadius: centerR * 1.85,
    lightAlpha: centerSpec.lightAlpha * 1.05,
  });

  // 2. Stratified rings spanning the full 2800-radius arena (total = 60 landmarks)
  const rings: Array<{ count: number; minR: number; maxR: number }> = [
    { count: 8, minR: 320, maxR: 720 },
    { count: 23, minR: 720, maxR: 1620 },
    { count: LANDMARK_TARGET_COUNT - 1 - 8 - 23, minR: 1620, maxR: Math.max(1800, arenaRadius - 180) },
  ];

  let idCounter = 1;
  let specIdx = 0;

  for (const ring of rings) {
    const sectorStep = (Math.PI * 2) / ring.count;
    for (let i = 0; i < ring.count; i++) {
      const spec = specs[specIdx % specs.length];
      specIdx++;

      const radius = spec.minRadius + rng() * (spec.maxRadius - spec.minRadius);
      let placed = false;

      for (let attempt = 0; attempt < 18; attempt++) {
        const baseAngle = i * sectorStep + (rng() - 0.5) * sectorStep * 0.85;
        const dist = ring.minR + rng() * (ring.maxR - ring.minR);
        const x = Math.cos(baseAngle) * dist;
        const y = Math.sin(baseAngle) * dist;

        let overlaps = false;
        for (let j = 0; j < result.length; j++) {
          const other = result[j];
          const minGap = radius + other.radius + 54;
          const dx = other.x - x;
          const dy = other.y - y;
          if (dx * dx + dy * dy < minGap * minGap) {
            overlaps = true;
            break;
          }
        }
        if (overlaps) continue;

        const rotation = spec.rotateFree
          ? rng() * Math.PI * 2
          : (Math.floor(rng() * 4) * Math.PI) / 2 + (rng() - 0.5) * 0.12;

        const label =
          spec.kind === 'holo_sector'
            ? HOLO_LABELS[idCounter % HOLO_LABELS.length]
            : spec.kind === 'blast_plate'
              ? BLAST_LABELS[idCounter % BLAST_LABELS.length]
              : undefined;

        result.push({
          id: idCounter++,
          biome,
          kind: spec.kind,
          x,
          y,
          radius,
          cullRadius: radius * 1.55,
          rotation,
          scale: 0.94 + rng() * 0.14,
          seed: rng(),
          phase: rng() * Math.PI * 2,
          lightColor:
            spec.kind === 'holo_sector' && (label === 'CAUTION' || label === 'RESTRICTED')
              ? 'amber'
              : spec.lightColor,
          lightRadius: radius * 1.75,
          lightAlpha: spec.lightAlpha,
          label,
        });
        placed = true;
        break;
      }

      // Guaranteed fallback placement if crowded so we always stay strictly in 50-65 landmarks
      if (!placed) {
        const ang = i * sectorStep + rng() * 0.4;
        const dist = ring.minR + rng() * (ring.maxR - ring.minR);
        result.push({
          id: idCounter++,
          biome,
          kind: spec.kind,
          x: Math.cos(ang) * dist,
          y: Math.sin(ang) * dist,
          radius,
          cullRadius: radius * 1.55,
          rotation: spec.rotateFree ? rng() * Math.PI * 2 : 0,
          scale: 0.96,
          seed: rng(),
          phase: rng() * Math.PI * 2,
          lightColor: spec.lightColor,
          lightRadius: radius * 1.7,
          lightAlpha: spec.lightAlpha,
          label: spec.kind === 'holo_sector' ? HOLO_LABELS[idCounter % HOLO_LABELS.length] : undefined,
        });
      }
    }
  }

  return result;
}
