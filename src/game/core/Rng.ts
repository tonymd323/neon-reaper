/**
 * Deterministic Mulberry32 PRNG with string seed hashing and utility helpers.
 */
export function hashSeed(seed: string | number): number {
  if (typeof seed === 'number' && Number.isFinite(seed)) {
    return (seed >>> 0) || 0x9e3779b9;
  }
  const str = String(seed);
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) || 0x9e3779b9;
}

export function createRandomSeedCode(length = 6): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < length; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

export class SeededRng {
  private state: number;

  constructor(seed: string | number = Date.now()) {
    this.state = hashSeed(seed);
  }

  /** Returns a float in [0, 1). */
  next(): number {
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Returns a float in [min, max). */
  range(min: number, max: number): number {
    return min + this.next() * (max - min);
  }

  /** Returns an integer in [min, max] inclusive. */
  int(min: number, max: number): number {
    const lo = Math.ceil(min);
    const hi = Math.floor(max);
    if (hi <= lo) return lo;
    return lo + Math.floor(this.next() * (hi - lo + 1));
  }

  /** Returns true with probability p in [0, 1]. */
  chance(p: number): boolean {
    return this.next() < p;
  }

  /** Picks one item uniformly from a non-empty array. */
  pick<T>(items: readonly T[]): T {
    if (items.length === 0) {
      throw new Error('SeededRng.pick called with empty array');
    }
    return items[Math.floor(this.next() * items.length)];
  }

  /** Picks one item according to positive weights. */
  weightedPick<T>(items: readonly T[], getWeight: (item: T) => number): T {
    if (items.length === 0) {
      throw new Error('SeededRng.weightedPick called with empty array');
    }
    let total = 0;
    for (let i = 0; i < items.length; i++) {
      total += Math.max(0, getWeight(items[i]));
    }
    if (total <= 0) {
      return this.pick(items);
    }
    let r = this.next() * total;
    for (let i = 0; i < items.length; i++) {
      r -= Math.max(0, getWeight(items[i]));
      if (r <= 0) {
        return items[i];
      }
    }
    return items[items.length - 1];
  }

  /** Returns a new shuffled copy of the array. */
  shuffle<T>(items: readonly T[]): T[] {
    const copy = items.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy;
  }

  /** Creates an independent child RNG derived from current state + salt. */
  fork(salt: string | number): SeededRng {
    const mixed = (this.state ^ hashSeed(salt)) >>> 0;
    return new SeededRng(mixed);
  }
}
