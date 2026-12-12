import { describe, expect, it } from 'vitest';
import { SeededRng } from '../core/Rng';
import { SpatialHash, type SpatialEntity } from '../core/SpatialHash';

interface TestUnit extends SpatialEntity {
  id: number;
  tag?: string;
}

describe('SpatialHash', () => {
  it('returns exact entities within queryRadius and supports reusable output buffer', () => {
    const hash = new SpatialHash<TestUnit>(72);
    const units: TestUnit[] = [
      { id: 1, x: 0, y: 0, radius: 10 },
      { id: 2, x: 50, y: 0, radius: 10 },
      { id: 3, x: -70, y: -70, radius: 10 }, // dist ~ 98.99
      { id: 4, x: 100, y: 0, radius: 10 }, // dist = 100 (exact boundary)
      { id: 5, x: 101, y: 0, radius: 10 }, // dist = 101 (outside 100, inside with entity radius)
      { id: 6, x: -400, y: 400, radius: 12 },
    ];

    hash.insertAll(units);
    expect(hash.size).toBe(6);

    const out: TestUnit[] = [{ id: 999, x: 0, y: 0 }];
    const within100 = hash.queryRadius(0, 0, 100, out, false);
    expect(within100).toBe(out); // reuses output array
    expect(within100.map((u) => u.id).sort((a, b) => a - b)).toEqual([1, 2, 3, 4]);

    // With includeEntityRadius = true, id 5 (dist 101 <= 100 + 10) is included
    const withRadius = hash.queryRadius(0, 0, 100, [], true);
    expect(withRadius.map((u) => u.id).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5]);
  });

  it('finds the exact nearest entity and respects optional predicate', () => {
    const hash = new SpatialHash<TestUnit>(72);
    hash.insertAll([
      { id: 1, x: 15, y: 15, tag: 'ignore' },
      { id: 2, x: -20, y: 30, tag: 'enemy' }, // dist ~ 36.05
      { id: 3, x: 40, y: 0, tag: 'enemy' }, // dist = 40
      { id: 4, x: 300, y: 300, tag: 'enemy' },
    ]);

    const closestAny = hash.queryNearest(0, 0, 100);
    expect(closestAny?.id).toBe(1);

    const closestEnemy = hash.queryNearest(0, 0, 100, (u) => u.tag === 'enemy');
    expect(closestEnemy?.id).toBe(2);

    const noneInSmallRadius = hash.queryNearest(0, 0, 10);
    expect(noneInSmallRadius).toBeNull();
  });

  it('handles clearing, re-inserting moved entities, and negative coordinates accurately', () => {
    const hash = new SpatialHash<TestUnit>(72);
    const mover: TestUnit = { id: 10, x: -250, y: -250 };
    hash.insert(mover);
    expect(hash.size).toBe(1);
    expect(hash.queryRadius(-250, -250, 10)).toHaveLength(1);

    // Move entity and rebuild grid
    hash.clear();
    expect(hash.size).toBe(0);
    expect(hash.queryRadius(-250, -250, 50)).toHaveLength(0);

    mover.x = 520;
    mover.y = -480;
    hash.insert(mover);
    expect(hash.size).toBe(1);
    expect(hash.queryRadius(-250, -250, 50)).toHaveLength(0);
    expect(hash.queryNearest(515, -475, 20)?.id).toBe(10);
  });

  it('matches brute-force results and stays fast with 500 entities', () => {
    const rng = new SeededRng('SPATIAL-HASH-BENCH');
    const hash = new SpatialHash<TestUnit>(72);
    const units: TestUnit[] = [];

    for (let i = 0; i < 500; i++) {
      units.push({
        id: i,
        x: rng.range(-1500, 1500),
        y: rng.range(-1500, 1500),
        radius: 14,
      });
    }

    hash.insertAll(units);
    expect(hash.size).toBe(500);

    // Verify accuracy against brute-force across 25 random queries
    const reusable: TestUnit[] = [];
    for (let q = 0; q < 25; q++) {
      const qx = rng.range(-1200, 1200);
      const qy = rng.range(-1200, 1200);
      const r = rng.range(60, 260);

      const gridIds = hash
        .queryRadius(qx, qy, r, reusable, false)
        .map((u) => u.id)
        .sort((a, b) => a - b);

      const bruteIds = units
        .filter((u) => {
          const dx = u.x - qx;
          const dy = u.y - qy;
          return dx * dx + dy * dy <= r * r;
        })
        .map((u) => u.id)
        .sort((a, b) => a - b);

      expect(gridIds).toEqual(bruteIds);
    }

    // Performance sanity check: 10 full rebuild + 500 neighbor query frames
    const startMs = performance.now();
    for (let frame = 0; frame < 10; frame++) {
      hash.clear();
      hash.insertAll(units);
      for (let i = 0; i < units.length; i++) {
        hash.queryRadius(units[i].x, units[i].y, 48, reusable, false);
      }
    }
    const elapsedMs = performance.now() - startMs;
    expect(elapsedMs).toBeLessThan(1000);
  });
});
