/**
 * Offscreen-cached 256x256 seamless textured biome floor tiles using CanvasPattern.
 *
 * Each biome floor is carefully calibrated to low-luminance / controlled contrast so
 * dark-outlined heroes, enemies, pickups, and red enemy bullets ALWAYS pop cleanly.
 * Safely degrades to a no-op in headless Node / Vitest environments.
 */

import type { BiomeId } from '../types';

const TILE_SIZE = 256;

/** Deterministic pseudo-random helper in [0, 1) */
function hash2(x: number, y: number, seed = 0): number {
  const n = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453123;
  return n - Math.floor(n);
}

/** Draw callback wrapped across 3x3 tile neighbors for guaranteed seamless edges */
function drawWrapped(
  ctx: CanvasRenderingContext2D,
  draw: (ox: number, oy: number) => void,
): void {
  for (let ox = -TILE_SIZE; ox <= TILE_SIZE; ox += TILE_SIZE) {
    for (let oy = -TILE_SIZE; oy <= TILE_SIZE; oy += TILE_SIZE) {
      draw(ox, oy);
    }
  }
}

export class BiomeTiles {
  private tiles = new Map<BiomeId, HTMLCanvasElement>();
  private patternCache = new WeakMap<
    CanvasRenderingContext2D,
    Map<BiomeId, CanvasPattern | null>
  >();
  private initialized = false;

  public init(): void {
    if (this.initialized) return;
    this.initialized = true;
    if (typeof document === 'undefined') return;

    this.bake('neon_ruins', paintNeonRuinsTile);
    this.bake('plasma_reactor', paintPlasmaReactorTile);
    this.bake('cryo_datastream', paintCryoDatastreamTile);
    this.bake('void_singularity', paintVoidSingularityTile);
  }

  private bake(
    biome: BiomeId,
    painter: (ctx: CanvasRenderingContext2D, size: number) => void,
  ): void {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = TILE_SIZE;
      canvas.height = TILE_SIZE;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      painter(ctx, TILE_SIZE);
      this.tiles.set(biome, canvas);
    } catch {
      // Safe headless fallback
    }
  }

  public getTileCanvas(biome: BiomeId): HTMLCanvasElement | null {
    if (!this.initialized) this.init();
    return this.tiles.get(biome) ?? null;
  }

  public getPattern(
    ctx: CanvasRenderingContext2D,
    biome: BiomeId,
  ): CanvasPattern | null {
    if (!this.initialized) this.init();

    let ctxMap = this.patternCache.get(ctx);
    if (!ctxMap) {
      ctxMap = new Map<BiomeId, CanvasPattern | null>();
      this.patternCache.set(ctx, ctxMap);
    }

    if (ctxMap.has(biome)) {
      return ctxMap.get(biome) ?? null;
    }

    const tile = this.tiles.get(biome);
    if (!tile) {
      ctxMap.set(biome, null);
      return null;
    }

    try {
      const pattern = ctx.createPattern(tile, 'repeat');
      ctxMap.set(biome, pattern);
      return pattern;
    } catch {
      ctxMap.set(biome, null);
      return null;
    }
  }

  /**
   * Renders the seamless world-anchored biome floor using the cached CanvasPattern.
   * Falls back to a clean low-contrast grid if headless / pattern unavailable.
   */
  public drawFloor(
    ctx: CanvasRenderingContext2D,
    biome: BiomeId,
    camX: number,
    camY: number,
    viewW: number,
    viewH: number,
    time: number,
    fallbackPalette?: { bg: string; grid: string; primary: string },
  ): void {
    const padX = viewW * 0.62 + 64;
    const padY = viewH * 0.62 + 64;
    const minX = Math.floor((camX - padX) / TILE_SIZE) * TILE_SIZE;
    const minY = Math.floor((camY - padY) / TILE_SIZE) * TILE_SIZE;
    const width = Math.ceil((camX + padX - minX) / TILE_SIZE) * TILE_SIZE;
    const height = Math.ceil((camY + padY - minY) / TILE_SIZE) * TILE_SIZE;

    const pattern = this.getPattern(ctx, biome);

    ctx.save();
    if (pattern) {
      ctx.fillStyle = pattern;
      ctx.fillRect(minX, minY, width, height);

      // Subtle living pulse on major tile intersections (keeps environment alive without clutter)
      const pulse = 0.045 + Math.sin(time * 2.1) * 0.02;
      const accentColor =
        biome === 'neon_ruins'
          ? '#00f0ff'
          : biome === 'plasma_reactor'
            ? '#ff6d00'
            : biome === 'cryo_datastream'
              ? '#76e4ff'
              : '#b44cff';

      ctx.fillStyle = accentColor;
      ctx.globalAlpha = pulse;
      for (let x = minX; x <= minX + width; x += TILE_SIZE) {
        for (let y = minY; y <= minY + height; y += TILE_SIZE) {
          ctx.beginPath();
          ctx.arc(x, y, 5, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    } else if (fallbackPalette) {
      // Headless / no-pattern fallback
      const cell = 64;
      ctx.strokeStyle = fallbackPalette.grid;
      ctx.globalAlpha = 0.5;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = minX; x <= minX + width; x += cell) {
        ctx.moveTo(x, minY);
        ctx.lineTo(x, minY + height);
      }
      for (let y = minY; y <= minY + height; y += cell) {
        ctx.moveTo(minX, y);
        ctx.lineTo(minX + width, y);
      }
      ctx.stroke();
    }
    ctx.restore();
  }
}

// ============================================================================
// BIOME 1: NEON RUINS (霓虹废墟)
// Dark brushed gunmetal floor plates, beveled seams, recessed cyan micro-circuits,
// bolted corner vents, subtle weathered scratches & faint sector markings.
// ============================================================================
function paintNeonRuinsTile(ctx: CanvasRenderingContext2D, S: number): void {
  // Base dark gunmetal steel
  ctx.fillStyle = '#070b18';
  ctx.fillRect(0, 0, S, S);

  // Subtle brushed metal horizontal micro-grain
  for (let i = 0; i < 180; i++) {
    const x = hash2(i, 1, 11) * S;
    const y = hash2(i, 2, 11) * S;
    const len = 14 + hash2(i, 3, 11) * 34;
    const light = hash2(i, 4, 11) > 0.5;
    ctx.fillStyle = light ? 'rgba(130, 175, 235, 0.028)' : 'rgba(2, 4, 10, 0.25)';
    ctx.fillRect(x, y, len, 1);
    if (x + len > S) {
      ctx.fillRect(x - S, y, len, 1);
    }
  }

  // 2x2 beveled floor armor plates (128x128 each) with multi-tone material contrast
  const plate = S / 2;
  for (let gx = 0; gx < 2; gx++) {
    for (let gy = 0; gy < 2; gy++) {
      const px = gx * plate;
      const py = gy * plate;
      const shadeShift = (gx + gy) % 2 === 0 ? 1 : 0;

      // Plate metallic multi-tone gradient (deep gunmetal vs slightly cooler titanium-slate)
      const pg = ctx.createLinearGradient(px, py, px + plate, py + plate);
      pg.addColorStop(0, shadeShift ? '#101831' : '#0d1428');
      pg.addColorStop(0.45, shadeShift ? '#0b1124' : '#090e1f');
      pg.addColorStop(1, '#050914');
      ctx.fillStyle = pg;
      ctx.fillRect(px + 2, py + 2, plate - 4, plate - 4);

      // Subtle darker inner recessed deck pocket for tactile depth contrast
      ctx.fillStyle = shadeShift ? 'rgba(3, 6, 14, 0.28)' : 'rgba(18, 28, 54, 0.14)';
      ctx.fillRect(px + 14, py + 14, plate - 28, plate - 28);

      // Top-left specular metallic bevel (double-layered crisp catchlight)
      ctx.strokeStyle = 'rgba(135, 195, 255, 0.13)';
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(px + 2.5, py + plate - 3);
      ctx.lineTo(px + 2.5, py + 2.5);
      ctx.lineTo(px + plate - 3, py + 2.5);
      ctx.stroke();

      // Bottom-right dark recessed bevel
      ctx.strokeStyle = 'rgba(1, 3, 9, 0.92)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(px + plate - 2.5, py + 3);
      ctx.lineTo(px + plate - 2.5, py + plate - 2.5);
      ctx.lineTo(px + 3, py + plate - 2.5);
      ctx.stroke();

      // Inner sub-panel chamfered double-bevel seam
      ctx.strokeStyle = 'rgba(2, 5, 12, 0.72)';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(px + 12.5, py + 12.5, plate - 25, plate - 25);
      ctx.strokeStyle = 'rgba(110, 165, 230, 0.08)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(px + 13.5, py + plate - 13.5);
      ctx.lineTo(px + 13.5, py + 13.5);
      ctx.lineTo(px + plate - 13.5, py + 13.5);
      ctx.stroke();

      // Corner hex bolts with recessed mounting sockets (4 corners)
      const boltOffsets: Array<[number, number]> = [
        [px + 8, py + 8],
        [px + plate - 8, py + 8],
        [px + 8, py + plate - 8],
        [px + plate - 8, py + plate - 8],
      ];
      for (const [bx, by] of boltOffsets) {
        ctx.fillStyle = '#03060e';
        ctx.beginPath();
        ctx.arc(bx, by, 2.7, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(135, 185, 240, 0.3)';
        ctx.beginPath();
        ctx.arc(bx - 0.5, by - 0.5, 1.15, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // Subtle grime, oil-stain & weathered industrial wear pockets (seamless wrapped)
  const grimeSpots: Array<[number, number, number, number]> = [
    [34, 118, 38, 0.34],
    [132, 134, 46, 0.36],
    [224, 24, 34, 0.28],
    [98, 224, 42, 0.32],
  ];
  for (const [gx, gy, gr, ga] of grimeSpots) {
    drawWrapped(ctx, (ox, oy) => {
      const cx = gx + ox;
      const cy = gy + oy;
      if (cx + gr < 0 || cx - gr > S || cy + gr < 0 || cy - gr > S) return;
      const gg = ctx.createRadialGradient(cx, cy, 2, cx, cy, gr);
      gg.addColorStop(0, `rgba(2, 4, 10, ${ga})`);
      gg.addColorStop(0.6, `rgba(4, 7, 15, ${ga * 0.45})`);
      gg.addColorStop(1, 'rgba(4, 7, 15, 0)');
      ctx.fillStyle = gg;
      ctx.beginPath();
      ctx.arc(cx, cy, gr, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  // Deep seam channels along major boundaries
  ctx.strokeStyle = '#03050c';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(S, 0);
  ctx.moveTo(0, S / 2);
  ctx.lineTo(S, S / 2);
  ctx.moveTo(0, 0);
  ctx.lineTo(0, S);
  ctx.moveTo(S / 2, 0);
  ctx.lineTo(S / 2, S);
  ctx.stroke();

  // Recessed bolted corner cooling vents (on alternating plates)
  const vents: Array<[number, number, number, number]> = [
    [18, 86, 36, 22],
    [146, 20, 36, 22],
  ];
  for (const [vx, vy, vw, vh] of vents) {
    ctx.fillStyle = '#040712';
    ctx.fillRect(vx, vy, vw, vh);
    ctx.strokeStyle = 'rgba(70, 120, 180, 0.22)';
    ctx.lineWidth = 1;
    ctx.strokeRect(vx + 0.5, vy + 0.5, vw - 1, vh - 1);
    // Recessed vent louvers
    for (let ly = vy + 4; ly < vy + vh - 3; ly += 4) {
      ctx.fillStyle = '#0c162d';
      ctx.fillRect(vx + 3, ly, vw - 6, 1.5);
      ctx.fillStyle = 'rgba(0, 240, 255, 0.08)';
      ctx.fillRect(vx + 4, ly + 1.5, vw - 8, 1);
    }
  }

  // Recessed glowing cyan micro-circuit traces (seamless across edges)
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const drawCircuits = (color: string, width: number) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    // Horizontal continuous data bus across tile
    ctx.moveTo(0, 64);
    ctx.lineTo(44, 64);
    ctx.lineTo(58, 50);
    ctx.lineTo(106, 50);
    ctx.lineTo(120, 64);
    ctx.lineTo(188, 64);
    ctx.lineTo(202, 78);
    ctx.lineTo(242, 78);
    ctx.lineTo(256, 64);

    // Vertical continuous micro-trace
    ctx.moveTo(192, 0);
    ctx.lineTo(192, 34);
    ctx.lineTo(206, 48);
    ctx.lineTo(206, 114);
    ctx.lineTo(192, 128);
    ctx.lineTo(192, 200);
    ctx.lineTo(178, 214);
    ctx.lineTo(178, 242);
    ctx.lineTo(192, 256);

    // Secondary branch trace
    ctx.moveTo(64, 128);
    ctx.lineTo(64, 168);
    ctx.lineTo(84, 188);
    ctx.lineTo(114, 188);
    ctx.stroke();
  };

  // Dark recessed trench under circuit
  drawCircuits('rgba(2, 6, 14, 0.9)', 3.6);
  // Soft cyan glow
  drawCircuits('rgba(0, 240, 255, 0.09)', 2.4);
  // Crisp cyan trace core
  drawCircuits('rgba(0, 240, 255, 0.2)', 1.0);

  // Micro solder pads along circuit nodes
  const pads: Array<[number, number]> = [
    [44, 64],
    [106, 50],
    [188, 64],
    [206, 114],
    [178, 214],
    [114, 188],
    [64, 168],
  ];
  for (const [nx, ny] of pads) {
    ctx.fillStyle = 'rgba(0, 240, 255, 0.34)';
    ctx.beginPath();
    ctx.arc(nx, ny, 2.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#070b18';
    ctx.beginPath();
    ctx.arc(nx, ny, 0.9, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // Subtle weathered surface scratches & battle scuffs
  ctx.save();
  for (let i = 0; i < 24; i++) {
    const sx = hash2(i, 7, 19) * S;
    const sy = hash2(i, 8, 19) * S;
    const ang = (hash2(i, 9, 19) - 0.5) * 1.4;
    const len = 8 + hash2(i, 10, 19) * 18;
    ctx.strokeStyle =
      i % 3 === 0 ? 'rgba(155, 205, 255, 0.055)' : 'rgba(2, 4, 10, 0.32)';
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(sx + Math.cos(ang) * len, sy + Math.sin(ang) * len);
    ctx.stroke();
  }
  ctx.restore();

  // Faint stenciled industrial sector markings
  ctx.save();
  ctx.font = '700 10px "Inter", monospace';
  ctx.fillStyle = 'rgba(125, 211, 252, 0.085)';
  ctx.fillText('SEC-04', 20, 30);
  ctx.fillText('//NR-88', 152, 238);
  // Subtle alignment chevron ticks
  ctx.strokeStyle = 'rgba(255, 46, 122, 0.1)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(228, 146);
  ctx.lineTo(238, 146);
  ctx.lineTo(238, 156);
  ctx.moveTo(26, 234);
  ctx.lineTo(16, 234);
  ctx.lineTo(16, 224);
  ctx.stroke();
  ctx.restore();
}

// ============================================================================
// BIOME 2: PLASMA REACTOR (熔岩反应堆)
// Deep glowing molten magma channels beneath hexagonal perforated steel grating,
// angled yellow/orange hazard stripes (////) along deck beams & heat rivets.
// ============================================================================
function paintPlasmaReactorTile(ctx: CanvasRenderingContext2D, S: number): void {
  // 1. Deep molten magma bed underneath (controlled luminance so red enemy bullets stay unmistakable)
  ctx.fillStyle = '#17060a';
  ctx.fillRect(0, 0, S, S);

  // Seamless glowing molten magma pockets underneath
  const magmaPockets: Array<[number, number, number, string, string]> = [
    [64, 64, 72, 'rgba(234, 88, 12, 0.34)', 'rgba(124, 18, 12, 0.08)'],
    [192, 188, 78, 'rgba(249, 115, 22, 0.32)', 'rgba(124, 18, 12, 0.08)'],
    [190, 62, 54, 'rgba(217, 70, 15, 0.24)', 'rgba(90, 12, 14, 0.04)'],
    [64, 196, 58, 'rgba(245, 158, 11, 0.24)', 'rgba(100, 16, 12, 0.04)'],
  ];
  for (const [mx, my, mr, c0, c1] of magmaPockets) {
    drawWrapped(ctx, (ox, oy) => {
      const gx = mx + ox;
      const gy = my + oy;
      if (gx + mr < 0 || gx - mr > S || gy + mr < 0 || gy - mr > S) return;
      const g = ctx.createRadialGradient(gx, gy, 4, gx, gy, mr);
      g.addColorStop(0, c0);
      g.addColorStop(0.55, c1);
      g.addColorStop(1, 'rgba(20, 6, 10, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(gx, gy, mr, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  // Hot glowing magma veins meandering seamlessly underneath
  ctx.save();
  ctx.strokeStyle = 'rgba(255, 145, 36, 0.32)';
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(0, 68);
  ctx.bezierCurveTo(64, 40, 120, 96, 184, 58);
  ctx.bezierCurveTo(218, 38, 238, 78, 256, 68);
  ctx.moveTo(0, 196);
  ctx.bezierCurveTo(72, 224, 136, 168, 200, 198);
  ctx.bezierCurveTo(226, 212, 240, 188, 256, 196);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(255, 220, 120, 0.22)';
  ctx.lineWidth = 1.4;
  ctx.stroke();
  ctx.restore();

  // 2. Industrial hexagonal perforated steel grating overlaid cleanly over the magma
  // Use an offscreen layer so we punch true hex perforations out of the brushed dark iron deck!
  const grate = document.createElement('canvas');
  grate.width = S;
  grate.height = S;
  const gctx = grate.getContext('2d');
  if (gctx) {
    // Dark industrial iron grating metal
    gctx.fillStyle = '#180d12';
    gctx.fillRect(0, 0, S, S);

    // Subtle steel diagonal texture
    for (let i = 0; i < 120; i++) {
      const x = hash2(i, 3, 27) * S;
      const y = hash2(i, 4, 27) * S;
      gctx.fillStyle = 'rgba(255, 190, 150, 0.03)';
      gctx.fillRect(x, y, 16, 1);
    }

    // Punch seamless hexagonal perforations (exact tile-aligned hex grid!)
    // cols = 8 (stepX = 32), rows = 8 (stepY = 32), offset every odd row by 16
    const cols = 8;
    const rows = 8;
    const stepX = S / cols; // 32
    const stepY = S / rows; // 32
    const hexR = 11.2;

    gctx.globalCompositeOperation = 'destination-out';
    for (let r = -1; r <= rows + 1; r++) {
      for (let c = -1; c <= cols + 1; c++) {
        const cx = c * stepX + (r & 1 ? stepX * 0.5 : 0);
        const cy = r * stepY;
        gctx.beginPath();
        for (let k = 0; k < 6; k++) {
          const ang = (k / 6) * Math.PI * 2 + Math.PI / 6;
          const hx = cx + Math.cos(ang) * hexR;
          const hy = cy + Math.sin(ang) * hexR;
          if (k === 0) gctx.moveTo(hx, hy);
          else gctx.lineTo(hx, hy);
        }
        gctx.closePath();
        gctx.fill();
      }
    }

    // Dark inner thickness lip (upper-left shadow) + warm molten bounce rim (bottom-right)
    gctx.globalCompositeOperation = 'source-atop';
    for (let r = -1; r <= rows + 1; r++) {
      for (let c = -1; c <= cols + 1; c++) {
        const cx = c * stepX + (r & 1 ? stepX * 0.5 : 0);
        const cy = r * stepY;

        // Upper-left metallic highlight catch
        gctx.strokeStyle = 'rgba(255, 175, 125, 0.17)';
        gctx.lineWidth = 1.4;
        gctx.beginPath();
        for (let k = 0; k < 6; k++) {
          const ang = (k / 6) * Math.PI * 2 + Math.PI / 6;
          const hx = cx + Math.cos(ang) * (hexR + 1.2) - 0.5;
          const hy = cy + Math.sin(ang) * (hexR + 1.2) - 0.5;
          if (k === 0) gctx.moveTo(hx, hy);
          else gctx.lineTo(hx, hy);
        }
        gctx.closePath();
        gctx.stroke();

        // Deep iron bevel edge
        gctx.strokeStyle = 'rgba(6, 2, 4, 0.72)';
        gctx.lineWidth = 1.2;
        gctx.beginPath();
        for (let k = 0; k < 6; k++) {
          const ang = (k / 6) * Math.PI * 2 + Math.PI / 6;
          const hx = cx + Math.cos(ang) * (hexR + 2.4) + 0.6;
          const hy = cy + Math.sin(ang) * (hexR + 2.4) + 0.6;
          if (k === 0) gctx.moveTo(hx, hy);
          else gctx.lineTo(hx, hy);
        }
        gctx.closePath();
        gctx.stroke();
      }
    }

    // Subtle soot & heat-blued patina contrast pockets on the steel grate
    const sootSpots: Array<[number, number, number]> = [
      [54, 184, 48],
      [204, 72, 44],
      [196, 212, 38],
    ];
    for (const [sx, sy, sr] of sootSpots) {
      drawWrapped(gctx, (ox, oy) => {
        const cx = sx + ox;
        const cy = sy + oy;
        if (cx + sr < 0 || cx - sr > S || cy + sr < 0 || cy - sr > S) return;
        const sg = gctx.createRadialGradient(cx, cy, 4, cx, cy, sr);
        sg.addColorStop(0, 'rgba(6, 2, 4, 0.52)');
        sg.addColorStop(1, 'rgba(6, 2, 4, 0)');
        gctx.fillStyle = sg;
        gctx.beginPath();
        gctx.arc(cx, cy, sr, 0, Math.PI * 2);
        gctx.fill();
      });
    }

    ctx.drawImage(grate, 0, 0);
  }

  // 3. Heavy riveted structural deck beams along tile border (y = 0..20 and x = 0..20 wrapped cleanly)
  const beamW = 20;
  // Horizontal deck beam (top & wrapped bottom half)
  const drawBeam = (x: number, y: number, w: number, h: number, horizontal: boolean) => {
    const bg = horizontal
      ? ctx.createLinearGradient(x, y, x, y + h)
      : ctx.createLinearGradient(x, y, x + w, y);
    bg.addColorStop(0, '#2a161c');
    bg.addColorStop(0.5, '#1d0f14');
    bg.addColorStop(1, '#10070a');
    ctx.fillStyle = bg;
    ctx.fillRect(x, y, w, h);

    // Hazard stripe band (////) clipped inside beam center
    ctx.save();
    ctx.beginPath();
    if (horizontal) ctx.rect(x, y + 4, w, h - 8);
    else ctx.rect(x + 4, y, w - 8, h);
    ctx.clip();

    ctx.fillStyle = '#12080b';
    ctx.fillRect(x, y, w, h);

    ctx.strokeStyle = 'rgba(245, 158, 11, 0.28)';
    ctx.lineWidth = 5;
    ctx.beginPath();
    for (let d = -S; d <= S * 2; d += 16) {
      ctx.moveTo(d, 0);
      ctx.lineTo(d + S, S);
    }
    ctx.stroke();
    ctx.restore();

    // Crisp dark beam borders + top highlight
    ctx.strokeStyle = '#070305';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    ctx.strokeStyle = 'rgba(255, 175, 120, 0.14)';
    ctx.lineWidth = 1;
    if (horizontal) {
      ctx.beginPath();
      ctx.moveTo(x, y + 1.5);
      ctx.lineTo(x + w, y + 1.5);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.moveTo(x + 1.5, y);
      ctx.lineTo(x + 1.5, y + h);
      ctx.stroke();
    }
  };

  // Place structural beams at y = 118..138 and x = 118..138 (dead center -> 100% seamless!)
  const bPos = S / 2 - beamW / 2;
  drawBeam(0, bPos, S, beamW, true);
  drawBeam(bPos, 0, beamW, S, false);

  // Reinforced junction hub at beam intersection
  ctx.fillStyle = '#241218';
  ctx.fillRect(bPos - 3, bPos - 3, beamW + 6, beamW + 6);
  ctx.strokeStyle = '#080306';
  ctx.lineWidth = 1.8;
  ctx.strokeRect(bPos - 3, bPos - 3, beamW + 6, beamW + 6);
  ctx.strokeStyle = 'rgba(255, 138, 30, 0.25)';
  ctx.lineWidth = 1;
  ctx.strokeRect(bPos + 1, bPos + 1, beamW - 2, beamW - 2);

  // Heat rivets along beams
  const drawRivet = (rx: number, ry: number) => {
    ctx.fillStyle = '#080305';
    ctx.beginPath();
    ctx.arc(rx, ry, 2.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255, 185, 130, 0.34)';
    ctx.beginPath();
    ctx.arc(rx - 0.5, ry - 0.5, 1.0, 0, Math.PI * 2);
    ctx.fill();
  };

  for (let p = 16; p < S; p += 32) {
    if (Math.abs(p - S / 2) < 18) continue;
    drawRivet(p, bPos + 2.5);
    drawRivet(p, bPos + beamW - 2.5);
    drawRivet(bPos + 2.5, p);
    drawRivet(bPos + beamW - 2.5, p);
  }
  // Hub corner rivets
  drawRivet(bPos, bPos);
  drawRivet(bPos + beamW, bPos);
  drawRivet(bPos, bPos + beamW);
  drawRivet(bPos + beamW, bPos + beamW);
}

// ============================================================================
// BIOME 3: CRYO DATASTREAM (极寒数据海)
// Translucent frosted crystalline hex-ice tiles with specular ice facets,
// glowing blue submerged data conduits, snow-dust flecks, and frozen cracks.
// ============================================================================
function paintCryoDatastreamTile(ctx: CanvasRenderingContext2D, S: number): void {
  // 1. Deep sub-zero oceanic abyss base
  ctx.fillStyle = '#040e1c';
  ctx.fillRect(0, 0, S, S);

  // Soft depth ice patches underneath
  const pools: Array<[number, number, number]> = [
    [60, 70, 90],
    [195, 180, 95],
    [180, 50, 70],
  ];
  for (const [px, py, pr] of pools) {
    drawWrapped(ctx, (ox, oy) => {
      const gx = px + ox;
      const gy = py + oy;
      if (gx + pr < 0 || gx - pr > S || gy + pr < 0 || gy - pr > S) return;
      const g = ctx.createRadialGradient(gx, gy, 5, gx, gy, pr);
      g.addColorStop(0, 'rgba(14, 65, 118, 0.28)');
      g.addColorStop(1, 'rgba(4, 14, 28, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(gx, gy, pr, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  // 2. Submerged glowing blue data conduits running seamlessly beneath the ice
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const drawConduits = (stroke: string, lw: number) => {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lw;
    ctx.beginPath();
    // Main horizontal submerged data bus
    ctx.moveTo(0, 88);
    ctx.lineTo(74, 88);
    ctx.lineTo(106, 120);
    ctx.lineTo(176, 120);
    ctx.lineTo(208, 88);
    ctx.lineTo(256, 88);

    // Parallel secondary fiber line
    ctx.moveTo(0, 96);
    ctx.lineTo(70, 96);
    ctx.lineTo(102, 128);
    ctx.lineTo(180, 128);
    ctx.lineTo(212, 96);
    ctx.lineTo(256, 96);

    // Vertical submerged conduit
    ctx.moveTo(144, 0);
    ctx.lineTo(144, 62);
    ctx.lineTo(126, 80);
    ctx.lineTo(126, 186);
    ctx.lineTo(144, 204);
    ctx.lineTo(144, 256);
    ctx.stroke();
  };
  drawConduits('rgba(0, 195, 255, 0.1)', 7);
  drawConduits('rgba(56, 249, 215, 0.18)', 2.4);
  drawConduits('rgba(190, 248, 255, 0.24)', 1.0);

  // Submerged fiber data packets (subtle glowing dots)
  const nodes: Array<[number, number]> = [
    [36, 88],
    [140, 120],
    [230, 88],
    [144, 34],
    [126, 152],
    [144, 228],
  ];
  for (const [nx, ny] of nodes) {
    ctx.fillStyle = 'rgba(118, 228, 255, 0.34)';
    ctx.beginPath();
    ctx.arc(nx, ny, 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(230, 252, 255, 0.5)';
    ctx.beginPath();
    ctx.arc(nx, ny, 1.3, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // 3. Seamless translucent crystalline hex-ice tiles with specular facets
  // Tile-aligned flat-top/pointy-top hexes: 4 cols (stepX=64), 4 rows (stepY=64), radius ~ 35
  const cols = 4;
  const rows = 4;
  const stepX = S / cols; // 64
  const stepY = S / rows; // 64
  const rX = 36;
  const rY = 36;

  for (let r = -1; r <= rows + 1; r++) {
    for (let c = -1; c <= cols + 1; c++) {
      const cx = c * stepX + (r & 1 ? stepX * 0.5 : 0);
      const cy = r * stepY;
      // Wrap indices for seamless deterministic shading!
      const wc = ((c % cols) + cols) % cols;
      const wr = ((r % rows) + rows) % rows;
      const hVal = hash2(wc, wr, 41);

      const pts: Array<[number, number]> = [];
      for (let k = 0; k < 6; k++) {
        const ang = (k / 6) * Math.PI * 2 + Math.PI / 6;
        pts.push([cx + Math.cos(ang) * rX, cy + Math.sin(ang) * rY]);
      }

      // Translucent frosted ice fill with deeper glacial contrast pockets
      const fg = ctx.createLinearGradient(cx - rX, cy - rY, cx + rX, cy + rY);
      fg.addColorStop(0, `rgba(155, 234, 255, ${0.068 + hVal * 0.052})`);
      fg.addColorStop(0.5, `rgba(20, 70, 124, ${0.14 + hVal * 0.07})`);
      fg.addColorStop(1, `rgba(3, 14, 34, ${0.28 + (1 - hVal) * 0.14})`);

      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let k = 1; k < 6; k++) ctx.lineTo(pts[k][0], pts[k][1]);
      ctx.closePath();
      ctx.fillStyle = fg;
      ctx.fill();

      // Top-left crystal specular facet triangle
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(pts[3][0], pts[3][1]);
      ctx.lineTo(pts[4][0], pts[4][1]);
      ctx.closePath();
      ctx.fillStyle = `rgba(200, 248, 255, ${0.045 + hVal * 0.045})`;
      ctx.fill();

      // Subtle opposing dark glacial shadow facet (adds crisp 3D crystalline depth)
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(pts[0][0], pts[0][1]);
      ctx.lineTo(pts[1][0], pts[1][1]);
      ctx.closePath();
      ctx.fillStyle = `rgba(2, 10, 26, ${0.14 + (1 - hVal) * 0.12})`;
      ctx.fill();

      // Internal glacial striation micro-line & trapped micro-bubble
      if (hVal > 0.42) {
        ctx.strokeStyle = 'rgba(185, 244, 255, 0.09)';
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.moveTo(cx - 10, cy - 8);
        ctx.lineTo(cx + 12, cy + 4);
        ctx.stroke();
      }
      if (hVal > 0.62) {
        ctx.fillStyle = 'rgba(215, 250, 255, 0.18)';
        ctx.beginPath();
        ctx.arc(cx + 6, cy - 7, 1.4, 0, Math.PI * 2);
        ctx.fill();
      }

      // Crisp frosted crystalline edge seam + dark recessed sub-seam
      ctx.strokeStyle = 'rgba(2, 10, 22, 0.42)';
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let k = 1; k < 6; k++) ctx.lineTo(pts[k][0], pts[k][1]);
      ctx.closePath();
      ctx.stroke();

      ctx.strokeStyle = 'rgba(135, 230, 255, 0.18)';
      ctx.lineWidth = 1.0;
      ctx.stroke();
    }
  }

  // 4. Delicate frozen stress cracks
  ctx.save();
  ctx.strokeStyle = 'rgba(205, 248, 255, 0.22)';
  ctx.lineWidth = 0.9;
  const cracks: Array<Array<[number, number]>> = [
    [
      [42, 34],
      [58, 48],
      [76, 44],
      [90, 58],
    ],
    [
      [58, 48],
      [54, 68],
    ],
    [
      [172, 166],
      [190, 182],
      [212, 176],
      [224, 194],
    ],
    [
      [190, 182],
      [182, 206],
    ],
  ];
  for (const chain of cracks) {
    ctx.beginPath();
    ctx.moveTo(chain[0][0], chain[0][1]);
    for (let i = 1; i < chain.length; i++) {
      ctx.lineTo(chain[i][0], chain[i][1]);
    }
    ctx.stroke();
  }
  ctx.restore();

  // 5. Fine snow-dust flecks
  for (let i = 0; i < 70; i++) {
    const fx = hash2(i, 1, 53) * S;
    const fy = hash2(i, 2, 53) * S;
    const fr = 0.7 + hash2(i, 3, 53) * 1.1;
    ctx.fillStyle = `rgba(220, 248, 255, ${0.08 + hash2(i, 4, 53) * 0.16})`;
    ctx.beginPath();
    ctx.arc(fx, fy, fr, 0, Math.PI * 2);
    ctx.fill();
  }
}

// ============================================================================
// BIOME 4: VOID SINGULARITY (虚空重力井)
// Deep obsidian cosmic nebula tile with subtle stardust, dark-matter purple/gold
// energy veins, and faint ancient geometric floor runes.
// ============================================================================
function paintVoidSingularityTile(ctx: CanvasRenderingContext2D, S: number): void {
  // Deep obsidian void canvas
  ctx.fillStyle = '#070412';
  ctx.fillRect(0, 0, S, S);

  // Subtle seamless dark-matter nebula clouds
  const clouds: Array<[number, number, number, string]> = [
    [68, 72, 100, 'rgba(92, 34, 168, 0.2)'],
    [192, 184, 108, 'rgba(130, 38, 175, 0.18)'],
    [196, 62, 76, 'rgba(56, 22, 118, 0.22)'],
    [62, 198, 82, 'rgba(168, 85, 247, 0.11)'],
  ];
  for (const [cx, cy, cr, col] of clouds) {
    drawWrapped(ctx, (ox, oy) => {
      const gx = cx + ox;
      const gy = cy + oy;
      if (gx + cr < 0 || gx - cr > S || gy + cr < 0 || gy - cr > S) return;
      const g = ctx.createRadialGradient(gx, gy, 4, gx, gy, cr);
      g.addColorStop(0, col);
      g.addColorStop(1, 'rgba(7, 4, 18, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(gx, gy, cr, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  // Dark carved obsidian slate slabs with subtle beveled contrast pockets
  const slab = S / 2;
  for (let gx = 0; gx < 2; gx++) {
    for (let gy = 0; gy < 2; gy++) {
      const px = gx * slab;
      const py = gy * slab;
      const alt = (gx + gy) % 2 === 0;
      const sg = ctx.createLinearGradient(px, py, px + slab, py + slab);
      sg.addColorStop(0, alt ? 'rgba(28, 15, 52, 0.26)' : 'rgba(18, 10, 36, 0.22)');
      sg.addColorStop(1, 'rgba(4, 2, 12, 0.42)');
      ctx.fillStyle = sg;
      ctx.fillRect(px + 3, py + 3, slab - 6, slab - 6);

      // Subtle carved specular top-left edge bevel
      ctx.strokeStyle = 'rgba(192, 132, 252, 0.1)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(px + 3.5, py + slab - 4);
      ctx.lineTo(px + 3.5, py + 3.5);
      ctx.lineTo(px + slab - 4, py + 3.5);
      ctx.stroke();

      // Inner dark obsidian recess border
      ctx.strokeStyle = 'rgba(2, 0, 8, 0.72)';
      ctx.lineWidth = 1.4;
      ctx.strokeRect(px + 10.5, py + 10.5, slab - 21, slab - 21);
    }
  }

  // Deep abyssal obsidian tile seams
  ctx.strokeStyle = 'rgba(2, 0, 8, 0.9)';
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(S, 0);
  ctx.moveTo(0, S / 2);
  ctx.lineTo(S, S / 2);
  ctx.moveTo(0, 0);
  ctx.lineTo(0, S);
  ctx.moveTo(S / 2, 0);
  ctx.lineTo(S / 2, S);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(139, 92, 246, 0.09)';
  ctx.lineWidth = 1;
  ctx.strokeRect(0.5, 0.5, S - 1, S - 1);

  // Seamless dark-matter purple & astral-gold energy veins
  ctx.save();
  ctx.lineCap = 'round';
  // Purple vein
  ctx.strokeStyle = 'rgba(180, 76, 255, 0.16)';
  ctx.lineWidth = 3.2;
  ctx.beginPath();
  ctx.moveTo(0, 52);
  ctx.bezierCurveTo(64, 24, 124, 92, 188, 66);
  ctx.bezierCurveTo(222, 52, 240, 60, 256, 52);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(216, 180, 254, 0.22)';
  ctx.lineWidth = 1.0;
  ctx.stroke();

  // Faint astral-gold vein
  ctx.strokeStyle = 'rgba(255, 213, 79, 0.12)';
  ctx.lineWidth = 2.0;
  ctx.beginPath();
  ctx.moveTo(74, 0);
  ctx.bezierCurveTo(96, 76, 48, 162, 86, 214);
  ctx.bezierCurveTo(98, 232, 80, 246, 74, 256);
  ctx.stroke();
  ctx.restore();

  // Faint ancient geometric floor runes (centered at tile center 128, 128)
  ctx.save();
  ctx.translate(S / 2, S / 2);
  // Outer dashed arcane ring
  ctx.strokeStyle = 'rgba(192, 132, 252, 0.13)';
  ctx.lineWidth = 1.1;
  ctx.setLineDash([12, 8]);
  ctx.beginPath();
  ctx.arc(0, 0, 74, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);

  // Inner solid golden geometric rune circle
  ctx.strokeStyle = 'rgba(255, 213, 79, 0.1)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(0, 0, 52, 0, Math.PI * 2);
  ctx.stroke();

  // Inscribed dual rotated squares (octagram star)
  for (let rot = 0; rot < 2; rot++) {
    ctx.save();
    ctx.rotate((rot * Math.PI) / 4);
    ctx.strokeStyle =
      rot === 0 ? 'rgba(180, 76, 255, 0.12)' : 'rgba(255, 213, 79, 0.085)';
    ctx.lineWidth = 1;
    ctx.strokeRect(-36.5, -36.5, 73, 73);
    ctx.restore();
  }

  // Cardinal rune diamonds
  for (let k = 0; k < 4; k++) {
    const a = (k * Math.PI) / 2;
    const rx = Math.cos(a) * 63;
    const ry = Math.sin(a) * 63;
    ctx.fillStyle = 'rgba(255, 213, 79, 0.16)';
    ctx.beginPath();
    ctx.moveTo(rx, ry - 4);
    ctx.lineTo(rx + 3.5, ry);
    ctx.lineTo(rx, ry + 4);
    ctx.lineTo(rx - 3.5, ry);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // Corner minor rune crosshairs (seamless at 0,0)
  drawWrapped(ctx, (ox, oy) => {
    const cx = ox;
    const cy = oy;
    if (cx < -24 || cx > S + 24 || cy < -24 || cy > S + 24) return;
    ctx.strokeStyle = 'rgba(180, 76, 255, 0.14)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(cx, cy, 18, 0, Math.PI * 2);
    ctx.stroke();
  });

  // Cosmic stardust flecks (violet, ice-white, faint gold)
  for (let i = 0; i < 85; i++) {
    const sx = hash2(i, 1, 71) * S;
    const sy = hash2(i, 2, 71) * S;
    const sr = 0.55 + hash2(i, 3, 71) * 1.15;
    const pick = hash2(i, 4, 71);
    const alpha = 0.1 + hash2(i, 5, 71) * 0.24;
    ctx.fillStyle =
      pick > 0.8
        ? `rgba(255, 213, 79, ${alpha})`
        : pick > 0.4
          ? `rgba(216, 180, 254, ${alpha})`
          : `rgba(226, 232, 240, ${alpha * 0.8})`;
    ctx.beginPath();
    ctx.arc(sx, sy, sr, 0, Math.PI * 2);
    ctx.fill();
  }
}
