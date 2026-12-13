import type { CircleCollider } from './types';

const CELL_SIZE = 4.0;
const INV_CELL_SIZE = 1 / CELL_SIZE;

/** Pack integer grid cell `(cx, cy)` into a unique 32-bit key (supports +/- 32,767 cells). */
function cellKey(cx: number, cy: number): number {
  return ((cx + 32768) << 16) | ((cy + 32768) & 0xffff);
}

export class CollisionSystem {
  private readonly colliders: CircleCollider[] = [];
  /** Multi-cell AABB spatial hash storing collider indices for tight 1x1–2x2 local lookups. */
  private readonly grid = new Map<number, number[]>();
  private seenStamp = new Uint32Array(256);
  private stampCounter = 0;
  private gridDirty = false;

  add(collider: CircleCollider): void {
    this.colliders.push(collider);
    this.gridDirty = true;
  }

  addMany(colliders: CircleCollider[]): void {
    for (let i = 0; i < colliders.length; i++) {
      this.colliders.push(colliders[i]);
    }
    if (colliders.length > 0) this.gridDirty = true;
  }

  clear(): void {
    this.colliders.length = 0;
    this.grid.clear();
    this.gridDirty = false;
  }

  get count(): number {
    return this.colliders.length;
  }

  /** Read-only snapshot of the registered colliders (used by the editor overlay). */
  getAll(): CircleCollider[] {
    return [...this.colliders];
  }

  private nextStamp(): number {
    this.stampCounter = (this.stampCounter + 1) >>> 0;
    if (this.stampCounter === 0) {
      this.seenStamp.fill(0);
      this.stampCounter = 1;
    }
    return this.stampCounter;
  }

  private rebuildGrid(): void {
    this.grid.clear();
    const list = this.colliders;
    if (this.seenStamp.length < list.length) {
      let nextSize = this.seenStamp.length || 256;
      while (nextSize < list.length) nextSize *= 2;
      this.seenStamp = new Uint32Array(nextSize);
      this.stampCounter = 0;
    }
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      const minCx = Math.floor((c.x - c.radius) * INV_CELL_SIZE);
      const maxCx = Math.floor((c.x + c.radius) * INV_CELL_SIZE);
      const minCy = Math.floor((c.y - c.radius) * INV_CELL_SIZE);
      const maxCy = Math.floor((c.y + c.radius) * INV_CELL_SIZE);
      for (let cy = minCy; cy <= maxCy; cy++) {
        for (let cx = minCx; cx <= maxCx; cx++) {
          const key = cellKey(cx, cy);
          let bucket = this.grid.get(key);
          if (!bucket) {
            bucket = [];
            this.grid.set(key, bucket);
          }
          bucket.push(i);
        }
      }
    }
    this.gridDirty = false;
  }

  /**
   * Push a moving circle out of every overlapping collider using a multi-cell AABB
   * 2D spatial hash grid (O(1) local neighborhood lookup, zero per-call heap allocations).
   */
  resolve(pos: { x: number; y: number }, radius: number, passes = 2): void {
    const list = this.colliders;
    if (list.length === 0) return;
    if (this.gridDirty) this.rebuildGrid();
    const stamps = this.seenStamp;

    for (let pass = 0; pass < passes; pass++) {
      const stamp = this.nextStamp();
      const minCx = Math.floor((pos.x - radius) * INV_CELL_SIZE);
      const maxCx = Math.floor((pos.x + radius) * INV_CELL_SIZE);
      const minCy = Math.floor((pos.y - radius) * INV_CELL_SIZE);
      const maxCy = Math.floor((pos.y + radius) * INV_CELL_SIZE);

      for (let cy = minCy; cy <= maxCy; cy++) {
        for (let cx = minCx; cx <= maxCx; cx++) {
          const bucket = this.grid.get(cellKey(cx, cy));
          if (!bucket) continue;

          for (let i = 0; i < bucket.length; i++) {
            const idx = bucket[i];
            if (stamps[idx] === stamp) continue;
            stamps[idx] = stamp;

            const c = list[idx];
            const dx = pos.x - c.x;
            const dy = pos.y - c.y;
            const minDist = c.radius + radius;
            const distSq = dx * dx + dy * dy;
            if (distSq >= minDist * minDist) continue;

            const dist = Math.sqrt(distSq);
            if (dist < 1e-5) {
              pos.y = c.y + minDist;
              continue;
            }

            const invDist = 1 / dist;
            pos.x = c.x + dx * invDist * minDist;
            pos.y = c.y + dy * invDist * minDist;
          }
        }
      }
    }
  }

  /**
   * Fast O(1) spatial-hash overlap test for projectiles against static walls/pillars
   * (zero heap allocations).
   */
  overlaps(x: number, y: number, radius: number): boolean {
    const list = this.colliders;
    if (list.length === 0) return false;
    if (this.gridDirty) this.rebuildGrid();

    const stamp = this.nextStamp();
    const stamps = this.seenStamp;
    const minCx = Math.floor((x - radius) * INV_CELL_SIZE);
    const maxCx = Math.floor((x + radius) * INV_CELL_SIZE);
    const minCy = Math.floor((y - radius) * INV_CELL_SIZE);
    const maxCy = Math.floor((y + radius) * INV_CELL_SIZE);

    for (let cy = minCy; cy <= maxCy; cy++) {
      for (let cx = minCx; cx <= maxCx; cx++) {
        const bucket = this.grid.get(cellKey(cx, cy));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const idx = bucket[i];
          if (stamps[idx] === stamp) continue;
          stamps[idx] = stamp;

          const c = list[idx];
          const dx = x - c.x;
          const dy = y - c.y;
          const minDist = c.radius + radius;
          if (dx * dx + dy * dy < minDist * minDist) return true;
        }
      }
    }
    return false;
  }
}
