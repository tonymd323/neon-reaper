/**
 * Pre-rendered offscreen radial glow sprites to avoid expensive per-frame
 * ctx.shadowBlur calls at 60 FPS with 500+ neon entities & particles.
 * Safely degrades to null in headless Node/Vitest environments.
 */

export type GlowColorKey =
  | 'cyan'
  | 'magenta'
  | 'gold'
  | 'purple'
  | 'green'
  | 'orange'
  | 'ice'
  | 'white'
  | 'red';

interface GlowPaletteSpec {
  core: string;
  mid: string;
  outer: string;
}

const GLOW_PALETTE: Record<GlowColorKey, GlowPaletteSpec> = {
  cyan: {
    core: 'rgba(225, 255, 255, 0.88)',
    mid: 'rgba(0, 245, 255, 0.52)',
    outer: 'rgba(0, 140, 255, 0)',
  },
  magenta: {
    core: 'rgba(255, 230, 250, 0.88)',
    mid: 'rgba(255, 42, 164, 0.54)',
    outer: 'rgba(190, 0, 130, 0)',
  },
  gold: {
    core: 'rgba(255, 252, 220, 0.88)',
    mid: 'rgba(255, 204, 41, 0.56)',
    outer: 'rgba(255, 120, 0, 0)',
  },
  purple: {
    core: 'rgba(242, 224, 255, 0.86)',
    mid: 'rgba(178, 75, 255, 0.52)',
    outer: 'rgba(92, 0, 210, 0)',
  },
  green: {
    core: 'rgba(225, 255, 234, 0.86)',
    mid: 'rgba(44, 255, 136, 0.52)',
    outer: 'rgba(0, 168, 84, 0)',
  },
  orange: {
    core: 'rgba(255, 240, 215, 0.88)',
    mid: 'rgba(255, 118, 34, 0.54)',
    outer: 'rgba(220, 35, 0, 0)',
  },
  ice: {
    core: 'rgba(240, 252, 255, 0.86)',
    mid: 'rgba(105, 220, 255, 0.50)',
    outer: 'rgba(30, 110, 230, 0)',
  },
  white: {
    core: 'rgba(255, 255, 255, 0.85)',
    mid: 'rgba(230, 245, 255, 0.42)',
    outer: 'rgba(180, 220, 255, 0)',
  },
  red: {
    core: 'rgba(255, 228, 228, 0.92)',
    mid: 'rgba(255, 45, 72, 0.62)',
    outer: 'rgba(180, 0, 28, 0)',
  },
};

export class GlowSprites {
  private sprites = new Map<GlowColorKey, HTMLCanvasElement>();
  private softHalos = new Map<GlowColorKey, HTMLCanvasElement>();
  private initialized = false;

  public init(): void {
    if (this.initialized) return;
    this.initialized = true;
    if (typeof document === 'undefined') return;

    (Object.keys(GLOW_PALETTE) as GlowColorKey[]).forEach((key) => {
      const spec = GLOW_PALETTE[key];
      const sprite = this.bakeRadial(64, spec, false);
      const halo = this.bakeRadial(96, spec, true);
      if (sprite) this.sprites.set(key, sprite);
      if (halo) this.softHalos.set(key, halo);
    });
  }

  private bakeRadial(
    size: number,
    spec: GlowPaletteSpec,
    softHalo: boolean,
  ): HTMLCanvasElement | null {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;

      const half = size / 2;
      const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
      if (softHalo) {
        grad.addColorStop(0, spec.mid.replace(/0\.\d+\)/, '0.42)'));
        grad.addColorStop(0.42, spec.mid.replace(/0\.\d+\)/, '0.14)'));
        grad.addColorStop(1, spec.outer);
      } else {
        grad.addColorStop(0, spec.core);
        grad.addColorStop(0.2, spec.mid);
        grad.addColorStop(0.46, spec.mid.replace(/0\.\d+\)/, '0.14)'));
        grad.addColorStop(1, spec.outer);
      }

      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);
      return canvas;
    } catch {
      return null;
    }
  }

  public get(color: GlowColorKey, softHalo = false): HTMLCanvasElement | null {
    if (!this.initialized) this.init();
    return (softHalo ? this.softHalos.get(color) : this.sprites.get(color)) ?? null;
  }

  public draw(
    ctx: CanvasRenderingContext2D,
    color: GlowColorKey,
    x: number,
    y: number,
    radius: number,
    alpha = 1,
    softHalo = false,
  ): void {
    const img = this.get(color, softHalo);
    if (!img || radius <= 0.5 || alpha <= 0.01) return;
    const prevAlpha = ctx.globalAlpha;
    ctx.globalAlpha = prevAlpha * Math.max(0, Math.min(1, alpha));
    const d = radius * 2;
    ctx.drawImage(img, x - radius, y - radius, d, d);
    ctx.globalAlpha = prevAlpha;
  }

  public static resolveColorKey(hexOrName: string): GlowColorKey {
    const c = hexOrName.toLowerCase();
    if (c in GLOW_PALETTE) return c as GlowColorKey;
    if (c.includes('00f') || c.includes('0ff') || c.includes('22d3') || c.includes('38bd')) return 'cyan';
    if (c.includes('ff2') || c.includes('f47') || c.includes('ec4') || c.includes('e11')) return 'magenta';
    if (c.includes('ffd') || c.includes('fbbf') || c.includes('f59') || c.includes('ffca')) return 'gold';
    if (c.includes('a85') || c.includes('c08') || c.includes('933') || c.includes('b24')) return 'purple';
    if (c.includes('22c') || c.includes('34d') || c.includes('2cf') || c.includes('4ad')) return 'green';
    if (c.includes('ff6') || c.includes('ff7') || c.includes('f97') || c.includes('ea5')) return 'orange';
    if (c.includes('7dd') || c.includes('93c') || c.includes('67e') || c.includes('bae')) return 'ice';
    if (c.includes('ff3') || c.includes('ef4') || c.includes('dc2')) return 'red';
    return 'white';
  }
}
