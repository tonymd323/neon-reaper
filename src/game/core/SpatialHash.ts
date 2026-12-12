export interface SpatialEntity {
  x: number;
  y: number;
  radius?: number;
}

/**
 * Uniform 2D Spatial Hash Grid (default cellSize = 72) for O(1) neighbor & radius queries.
 * Reuses internal bucket arrays across frames to minimize GC churn.
 */
export class SpatialHash<T extends SpatialEntity> {
  public readonly cellSize: number;
  private readonly invCellSize: number;
  private readonly cells = new Map<number, T[]>();
  private readonly activeBuckets: T[][] = [];
  private count = 0;

  constructor(cellSize = 72) {
    this.cellSize = Math.max(8, cellSize);
    this.invCellSize = 1 / this.cellSize;
  }

  private hashCell(cx: number, cy: number): number {
    // Supports grid coordinates in [-32768, 32767] without string allocation
    return ((cx + 32768) << 16) ^ (cy + 32768);
  }

  clear(): void {
    for (let i = 0; i < this.activeBuckets.length; i++) {
      this.activeBuckets[i].length = 0;
    }
    this.activeBuckets.length = 0;
    this.count = 0;
  }

  get size(): number {
    return this.count;
  }

  insert(entity: T): void {
    const cx = Math.floor(entity.x * this.invCellSize);
    const cy = Math.floor(entity.y * this.invCellSize);
    const key = this.hashCell(cx, cy);
    let bucket = this.cells.get(key);
    if (!bucket) {
      bucket = [];
      this.cells.set(key, bucket);
    }
    if (bucket.length === 0) {
      this.activeBuckets.push(bucket);
    }
    bucket.push(entity);
    this.count++;
  }

  insertAll(entities: readonly T[]): void {
    for (let i = 0; i < entities.length; i++) {
      this.insert(entities[i]);
    }
  }

  /**
   * Returns all entities whose center is within `radius` (+ entity.radius if includeEntityRadius) of (x, y).
   * Pass an optional `out` array to reuse allocations in hot loops.
   */
  queryRadius(
    x: number,
    y: number,
    radius: number,
    out: T[] = [],
    includeEntityRadius = false,
  ): T[] {
    out.length = 0;
    const pad = includeEntityRadius ? radius + 48 : radius;
    const minCx = Math.floor((x - pad) * this.invCellSize);
    const maxCx = Math.floor((x + pad) * this.invCellSize);
    const minCy = Math.floor((y - pad) * this.invCellSize);
    const maxCy = Math.floor((y + pad) * this.invCellSize);
    const rSq = radius * radius;

    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cy = minCy; cy <= maxCy; cy++) {
        const bucket = this.cells.get(this.hashCell(cx, cy));
        if (!bucket || bucket.length === 0) continue;
        for (let i = 0; i < bucket.length; i++) {
          const item = bucket[i];
          const dx = item.x - x;
          const dy = item.y - y;
          const distSq = dx * dx + dy * dy;
          if (includeEntityRadius) {
            const eff = radius + (item.radius ?? 0);
            if (distSq <= eff * eff) {
              out.push(item);
            }
          } else if (distSq <= rSq) {
            out.push(item);
          }
        }
      }
    }
    return out;
  }

  /**
   * Finds the nearest entity within `maxRadius`, optionally filtered by `predicate`.
   */
  queryNearest(
    x: number,
    y: number,
    maxRadius: number,
    predicate?: (entity: T) => boolean,
  ): T | null {
    const minCx = Math.floor((x - maxRadius) * this.invCellSize);
    const maxCx = Math.floor((x + maxRadius) * this.invCellSize);
    const minCy = Math.floor((y - maxRadius) * this.invCellSize);
    const maxCy = Math.floor((y + maxRadius) * this.invCellSize);

    let best: T | null = null;
    let bestDistSq = maxRadius * maxRadius;

    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cy = minCy; cy <= maxCy; cy++) {
        const bucket = this.cells.get(this.hashCell(cx, cy));
        if (!bucket || bucket.length === 0) continue;
        for (let i = 0; i < bucket.length; i++) {
          const item = bucket[i];
          if (predicate && !predicate(item)) continue;
          const dx = item.x - x;
          const dy = item.y - y;
          const distSq = dx * dx + dy * dy;
          if (distSq <= bestDistSq) {
            bestDistSq = distSq;
            best = item;
          }
        }
      }
    }
    return best;
  }
}
