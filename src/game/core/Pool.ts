/**
 * Lightweight reusable object pool to minimize GC pauses during 500+ entity hordes.
 */
export class ObjectPool<T> {
  private readonly freeList: T[] = [];
  private readonly factory: () => T;
  private readonly resetFn?: (item: T) => void;
  private readonly maxCapacity: number;

  constructor(
    factory: () => T,
    resetFn?: (item: T) => void,
    initialSize = 0,
    maxCapacity = 2048,
  ) {
    this.factory = factory;
    this.resetFn = resetFn;
    this.maxCapacity = maxCapacity;
    for (let i = 0; i < initialSize; i++) {
      this.freeList.push(this.factory());
    }
  }

  acquire(): T {
    if (this.freeList.length > 0) {
      return this.freeList.pop()!;
    }
    return this.factory();
  }

  release(item: T): void {
    if (this.resetFn) {
      this.resetFn(item);
    }
    if (this.freeList.length < this.maxCapacity) {
      this.freeList.push(item);
    }
  }

  releaseAll(items: T[]): void {
    for (let i = 0; i < items.length; i++) {
      this.release(items[i]);
    }
    items.length = 0;
  }

  get available(): number {
    return this.freeList.length;
  }

  clear(): void {
    this.freeList.length = 0;
  }
}
