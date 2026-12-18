import type { TreeKind } from '../rendering/ForestLayer';
import {
  getLevelDefinition,
  LEVEL_DEFINITIONS,
  type BossRunUpStyle,
  type LevelDefinition,
  type RuinKitWeights,
} from './LevelDefinitions';

export interface Level1GenConfig {
  seed: number;
  hillMaxHeight: number;
  hillWavelength: number;
  maxSlopeDeg: number;
  riverMeanderAmp: number;
  riverBaseWidth: number;
  riverWidthVar: number;
  riverDepth: number;
  pathWidth: number;
  pathFrayStrength: number;
  groveDensity: number;
  minTreeSpacing: number;
}

export const DEFAULT_LEVEL1_GEN_CONFIG: Level1GenConfig = {
  seed: 1337,
  hillMaxHeight: 2.6,
  hillWavelength: 28.0,
  maxSlopeDeg: 20,
  riverMeanderAmp: 9.0,
  riverBaseWidth: 5.4,
  riverWidthVar: 2.0,
  riverDepth: 1.55,
  pathWidth: 2.6,
  pathFrayStrength: 0.85,
  groveDensity: 0.78,
  minTreeSpacing: 3.3,
};

export type RuinPadKind =
  | 'keep'
  | 'wreck'
  | 'pillars'
  | 'arch'
  | 'dungeon_gate'
  | 'monument_viaduct'
  | 'monument_bastion'
  | 'monument_obelisk';

/**
 * Reserved flattened terrain pad for modular ruins.
 * Coordinates `(x, z)` live in TerrainGrid 2D horizontal space
 * (`x` = East-West world X, `z` = North-South gameplay Y, i.e. `-worldZ` in Three.js).
 */
export interface RuinPad {
  x: number;
  z: number;
  radius: number;
  kind: RuinPadKind;
  /** Optional orientation in radians (used for viaduct arches & dungeon gate archways). */
  rotY?: number;
}

/** Deterministic tree placement emitted by the ecological valley generator. */
export interface TreePlacement {
  kind: TreeKind;
  worldX: number;
  worldY: number;
  scale?: number;
  /** Optional trunk lean tilt in radians (e.g. Level 2 Deadwood Tunnel). */
  leanX?: number;
  leanZ?: number;
}

export interface ExtraExclusionZone {
  x: number;
  y: number;
  radius: number;
}

/** Natural stone / boulder / rock outcrop placement in TerrainGrid 2D horizontal space. */
export interface StonePlacement {
  x: number;
  z: number;
  radius: number;
  height: number;
  rotY: number;
}

/** Trailside weathered column / waystone / fallen pillar placement. */
export interface RoadPillarPlacement {
  x: number;
  z: number;
  rotY: number;
  brokenHeight: number;
  fallen: boolean;
}

/** Open flattened clearing along the main path for a 2–3 enemy skirmish pack. */
export interface SkirmishNode {
  x: number;
  /** Gameplay North-South coordinate (`-worldZ` in Three.js). */
  z: number;
  radius: number;
  packSize: number;
}

/** Recessed gothic archway pad branching off mid-path (ready for Pass 2 mini-dungeons). */
export interface DungeonEntrance {
  x: number;
  /** Gameplay North-South coordinate (`-worldZ` in Three.js). */
  z: number;
  rotY: number;
}

/** Flattened circular north boss arena clearing. */
export interface BossArena {
  x: number;
  /** Gameplay North-South coordinate (`-worldZ` in Three.js). */
  z: number;
  radius: number;
}

/** Dedicated quiet, enemy-free 26-32u pre-boss approach leading into the south gate of `bossArena`. */
export interface BossRunUp {
  startX: number;
  /** Gameplay North-South start coordinate (south mouth of the approach). */
  startZ: number;
  endX: number;
  /** Gameplay North-South end coordinate (south arena threshold). */
  endZ: number;
  /** Playable approach width in world units. */
  width: number;
  style: BossRunUpStyle;
}

/** Coordinates slightly north of the boss arena center where the Sun Seal Portal activates. */
export interface PortalPos {
  x: number;
  /** Gameplay North-South coordinate (`-worldZ` in Three.js). */
  z: number;
}

/** 2D collider anchoring the steep rocky cliff shoulders along valley boundaries. */
export interface BoundaryCollider {
  x: number;
  y: number;
  radius: number;
}

export interface GeneratedLevel1World {
  levelId: string;
  config: Level1GenConfig;
  resolution: number;
  worldSize: number;
  valleyLength: number;
  valleyWidth: number;
  hasRiver: boolean;
  flowerDensity: number;
  /** Row-major Float32 elevation field aligned with TerrainGrid texels. */
  heightMap: Float32Array;
  /** RGBA terrain bytes: R=river SDF, G=blight, B=frayed path mask, A=neutral grass override (128). */
  terrainData: Uint8Array;
  spawn: { x: number; y: number };
  fordPoint: { x: number; y: number };
  skirmishNodes: SkirmishNode[];
  dungeonEntrance: DungeonEntrance | null;
  bossArena: BossArena;
  bossRunUp: BossRunUp;
  portalPos: PortalPos;
  boundaryColliders: BoundaryCollider[];
  ruinPads: RuinPad[];
  trees: TreePlacement[];
  bankStones: StonePlacement[];
  riverBoulders: StonePlacement[];
  hillOutcrops: StonePlacement[];
  roadPillars: RoadPillarPlacement[];
}

export type GeneratedGuidedValley = GeneratedLevel1World;

const SDF_RANGE = 8.0;
const GRASS_OVERRIDE_NEUTRAL = 128;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge0 === edge1) return x < edge0 ? 0 : 1;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Deterministic Mulberry32 PRNG returning floats in [0, 1). */
function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Seeded 2D value noise + FBM backed by a permutation table from Mulberry32. */
interface Noise2D {
  sample(x: number, y: number): number;
  fbm2(x: number, y: number): number;
  fbm3(x: number, y: number): number;
}

function createNoise2D(seed: number): Noise2D {
  const rand = createMulberry32(seed);
  const perm = new Uint8Array(512);
  const vals = new Float32Array(256);
  const base = new Uint8Array(256);
  for (let i = 0; i < 256; i++) {
    base[i] = i;
    vals[i] = rand();
  }
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = base[i];
    base[i] = base[j];
    base[j] = tmp;
  }
  for (let i = 0; i < 512; i++) {
    perm[i] = base[i & 255];
  }

  const hash = (ix: number, iy: number): number => {
    const h = perm[(perm[ix & 255] + (iy & 255)) & 255];
    return vals[h];
  };

  const sample = (x: number, y: number): number => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
    const uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);

    const a = hash(ix, iy);
    const b = hash(ix + 1, iy);
    const c = hash(ix, iy + 1);
    const d = hash(ix + 1, iy + 1);
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
  };

  const fbm2 = (x: number, y: number): number => {
    const o1 = sample(x, y);
    const o2 = sample(x * 2.03 + 17.3, y * 2.03 - 9.7);
    return o1 * 0.68 + o2 * 0.32;
  };

  const fbm3 = (x: number, y: number): number => {
    const o1 = sample(x, y);
    const o2 = sample(x * 2.03 + 17.3, y * 2.03 - 9.7);
    const o3 = sample(x * 4.07 - 11.1, y * 4.07 + 23.5);
    return o1 * 0.56 + o2 * 0.30 + o3 * 0.14;
  };

  return { sample, fbm2, fbm3 };
}

interface CrossRiverSample {
  x: number;
  y: number;
  tx: number;
  ty: number;
  halfWidth: number;
  /** Signed curvature: positive = bending toward +Y (north), negative = bending toward -Y (south). */
  curvature: number;
}

/**
 * Build a meandering West→East river crossing the guided valley near `baseY`,
 * with organic bends and varying channel width (narrow rocky chutes + calmer wider pools).
 */
function buildCrossValleyRiver(
  config: Level1GenConfig,
  worldSize: number,
  baseY: number,
  noise: Noise2D,
): CrossRiverSample[] {
  const count = 256;
  const half = worldSize * 0.5;
  const rawX = new Float32Array(count);
  const rawY = new Float32Array(count);
  const halfWidths = new Float32Array(count);

  const phaseA = noise.sample(3.7, 1.9) * Math.PI * 2;
  const phaseB = noise.sample(11.2, 8.4) * Math.PI * 2;

  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    const x = -half + t * worldSize;
    // Gentle West→East S-curve staying cleanly centered around `baseY` near x = 0 (ford).
    const centerDamp = smoothstep(0.0, 22.0, Math.abs(x));
    const waveA = Math.sin(t * Math.PI * 2.4 + phaseA * 0.3) * 0.55;
    const waveB = (noise.fbm2(t * 2.8 + 4.1, phaseB) - 0.5) * 1.1;
    const meander = (waveA + waveB) * config.riverMeanderAmp * (0.35 + 0.65 * centerDamp);
    rawX[i] = x;
    rawY[i] = clamp(baseY + meander, -half + 14.0, half - 14.0);

    const wNoise = noise.fbm2(t * 5.2 + 19.4, 3.3) * 2.0 - 1.0;
    const fullWidth = clamp(
      config.riverBaseWidth + wNoise * config.riverWidthVar,
      3.0,
      config.riverBaseWidth + config.riverWidthVar,
    );
    halfWidths[i] = fullWidth * 0.5;
  }

  // Smooth centerline Y so bank curvature stays C2-clean.
  const smoothY = new Float32Array(count);
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 0; i < count; i++) {
      const ym = rawY[Math.max(0, i - 1)];
      const yc = rawY[i];
      const yp = rawY[Math.min(count - 1, i + 1)];
      smoothY[i] = ym * 0.25 + yc * 0.5 + yp * 0.25;
    }
    rawY.set(smoothY);
  }

  const samples: CrossRiverSample[] = new Array(count);
  for (let i = 0; i < count; i++) {
    const iPrev = Math.max(0, i - 1);
    const iNext = Math.min(count - 1, i + 1);
    const dx = rawX[iNext] - rawX[iPrev];
    const dy = rawY[iNext] - rawY[iPrev];
    const len = Math.hypot(dx, dy) || 1;
    const tx = dx / len;
    const ty = dy / len;

    const stepX = Math.max(0.01, (rawX[iNext] - rawX[iPrev]) * 0.5);
    const d2y = (rawY[iNext] - 2 * rawY[i] + rawY[iPrev]) / (stepX * stepX);

    samples[i] = {
      x: rawX[i],
      y: rawY[i],
      tx,
      ty,
      halfWidth: halfWidths[i],
      curvature: clamp(d2y * 18.0, -1.0, 1.0),
    };
  }
  return samples;
}

interface CrossRiverQueryResult {
  signedDist: number;
  absDist: number;
  halfWidth: number;
  curvature: number;
  centerX: number;
  centerY: number;
}

const riverQueryScratch: CrossRiverQueryResult = {
  signedDist: 0,
  absDist: 0,
  halfWidth: 0,
  curvature: 0,
  centerX: 0,
  centerY: 0,
};

/** Query signed perpendicular distance from the West→East cross-valley river (reuses scratch result). */
function queryCrossRiver(
  x: number,
  y: number,
  river: readonly CrossRiverSample[],
  worldSize: number,
): CrossRiverQueryResult {
  const half = worldSize * 0.5;
  const approxIdx = clamp(Math.round(((x + half) / worldSize) * (river.length - 1)), 0, river.length - 1);
  const lo = Math.max(0, approxIdx - 14);
  const hi = Math.min(river.length - 1, approxIdx + 14);

  let bestDistSq = Infinity;
  let bestIdx = approxIdx;
  for (let i = lo; i <= hi; i++) {
    const s = river[i];
    const dx = x - s.x;
    const dy = y - s.y;
    const d2 = dx * dx + dy * dy;
    if (d2 < bestDistSq) {
      bestDistSq = d2;
      bestIdx = i;
    }
  }

  let refinedDistSq = bestDistSq;
  let refinedX = river[bestIdx].x;
  let refinedY = river[bestIdx].y;
  let refinedHalfW = river[bestIdx].halfWidth;
  let refinedCurv = river[bestIdx].curvature;
  let refinedTx = river[bestIdx].tx;
  let refinedTy = river[bestIdx].ty;

  for (let seg = 0; seg < 2; seg++) {
    const i0 = seg === 0 ? bestIdx - 1 : bestIdx;
    const i1 = i0 + 1;
    if (i0 < 0 || i1 >= river.length) continue;
    const a = river[i0];
    const b = river[i1];
    const abx = b.x - a.x;
    const aby = b.y - a.y;
    const lenSq = abx * abx + aby * aby;
    const t = lenSq > 1e-8 ? clamp(((x - a.x) * abx + (y - a.y) * aby) / lenSq, 0, 1) : 0;
    const px = a.x + abx * t;
    const py = a.y + aby * t;
    const d2 = (x - px) * (x - px) + (y - py) * (y - py);
    if (d2 < refinedDistSq) {
      refinedDistSq = d2;
      refinedX = px;
      refinedY = py;
      refinedHalfW = a.halfWidth + (b.halfWidth - a.halfWidth) * t;
      refinedCurv = a.curvature + (b.curvature - a.curvature) * t;
      const tLen = Math.hypot(abx, aby) || 1;
      refinedTx = abx / tLen;
      refinedTy = aby / tLen;
    }
  }

  const dx = x - refinedX;
  const dy = y - refinedY;
  // Normal pointing north-ish: (-ty, tx) since tangent points east (+x).
  const signedProj = -dx * refinedTy + dy * refinedTx;
  const absDist = Math.sqrt(refinedDistSq);

  riverQueryScratch.signedDist = signedProj >= 0 ? absDist : -absDist;
  riverQueryScratch.absDist = absDist;
  riverQueryScratch.halfWidth = refinedHalfW;
  riverQueryScratch.curvature = refinedCurv;
  riverQueryScratch.centerX = refinedX;
  riverQueryScratch.centerY = refinedY;
  return riverQueryScratch;
}

interface PolylineBounds {
  pts: ReadonlyArray<readonly [number, number]>;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

function wrapPolyline(pts: ReadonlyArray<readonly [number, number]>): PolylineBounds {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < pts.length; i++) {
    const [x, y] = pts[i];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return { pts, minX, maxX, minY, maxY };
}

function polylineDistFast(px: number, py: number, poly: PolylineBounds, maxCheckDist = 12): number {
  if (
    px < poly.minX - maxCheckDist ||
    px > poly.maxX + maxCheckDist ||
    py < poly.minY - maxCheckDist ||
    py > poly.maxY + maxCheckDist
  ) {
    return maxCheckDist + 1;
  }
  const pts = poly.pts;
  let bestSq = (maxCheckDist + 1) * (maxCheckDist + 1);
  for (let i = 1; i < pts.length; i++) {
    const ax = pts[i - 1][0];
    const ay = pts[i - 1][1];
    const bx = pts[i][0];
    const by = pts[i][1];
    const abx = bx - ax;
    const aby = by - ay;
    const lenSq = abx * abx + aby * aby;
    const t = lenSq > 0 ? clamp(((px - ax) * abx + (py - ay) * aby) / lenSq, 0, 1) : 0;
    const dx = px - (ax + abx * t);
    const dy = py - (ay + aby * t);
    const d2 = dx * dx + dy * dy;
    if (d2 < bestSq) bestSq = d2;
  }
  return Math.sqrt(bestSq);
}

/** Sample a smooth Catmull-Rom polyline through control waypoints. */
function sampleSmoothPolyline(
  control: ReadonlyArray<readonly [number, number]>,
  stepsPerSeg = 6,
): Array<readonly [number, number]> {
  const out: Array<readonly [number, number]> = [];
  const n = control.length;
  for (let i = 0; i < n - 1; i++) {
    const p0 = control[Math.max(0, i - 1)];
    const p1 = control[i];
    const p2 = control[i + 1];
    const p3 = control[Math.min(n - 1, i + 2)];

    for (let s = 0; s < stepsPerSeg; s++) {
      const t = s / stepsPerSeg;
      const t2 = t * t;
      const t3 = t2 * t;
      const x =
        0.5 *
        (2 * p1[0] +
          (-p0[0] + p2[0]) * t +
          (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 +
          (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3);
      const y =
        0.5 *
        (2 * p1[1] +
          (-p0[1] + p2[1]) * t +
          (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 +
          (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3);
      out.push([x, y]);
    }
  }
  out.push(control[n - 1]);
  return out;
}

/** 1D squared Euclidean distance transform (Felzenszwalb & Huttenlocher, O(n)). */
function edt1D(
  f: Float32Array,
  n: number,
  out: Float32Array,
  v: Int32Array,
  z: Float32Array,
): void {
  let k = 0;
  v[0] = 0;
  z[0] = -Infinity;
  z[1] = Infinity;

  for (let q = 1; q < n; q++) {
    let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) {
      k--;
      s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = Infinity;
  }

  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const d = q - v[k];
    out[q] = d * d + f[v[k]];
  }
}

/** Exact 2D Euclidean distance transform in texel units for a binary mask. */
function computeDistanceField2D(mask: Uint8Array, size: number, targetValue: number): Float32Array {
  const INF = 1e12;
  const grid = new Float32Array(size * size);
  const tmp = new Float32Array(size * size);
  const f = new Float32Array(size);
  const d = new Float32Array(size);
  const v = new Int32Array(size);
  const z = new Float32Array(size + 1);

  for (let i = 0; i < size * size; i++) {
    grid[i] = mask[i] === targetValue ? 0 : INF;
  }

  for (let x = 0; x < size; x++) {
    for (let y = 0; y < size; y++) f[y] = grid[y * size + x];
    edt1D(f, size, d, v, z);
    for (let y = 0; y < size; y++) tmp[y * size + x] = d[y];
  }

  for (let y = 0; y < size; y++) {
    const rowOff = y * size;
    for (let x = 0; x < size; x++) f[x] = tmp[rowOff + x];
    edt1D(f, size, d, v, z);
    for (let x = 0; x < size; x++) grid[rowOff + x] = Math.sqrt(d[x]);
  }

  return grid;
}

/** Clamp interior valley floor slopes to `maxSlopeDeg` using neighbor relaxation passes. */
function clampLandSlopes(
  heights: Float32Array,
  resolution: number,
  worldSize: number,
  maxSlopeDeg: number,
): void {
  const cellStep = worldSize / resolution;
  const maxStep = Math.tan((clamp(maxSlopeDeg, 4, 60) * Math.PI) / 180) * cellStep;
  const maxDiag = maxStep * Math.SQRT2;
  const next = new Float32Array(heights.length);

  for (let pass = 0; pass < 4; pass++) {
    next.set(heights);
    for (let iy = 1; iy < resolution - 1; iy++) {
      const row = iy * resolution;
      for (let ix = 1; ix < resolution - 1; ix++) {
        const idx = row + ix;
        let h = heights[idx];
        const nL = heights[idx - 1];
        const nR = heights[idx + 1];
        const nD = heights[idx - resolution];
        const nU = heights[idx + resolution];

        const lo = Math.max(nL, nR, nD, nU) - maxStep;
        const hi = Math.min(nL, nR, nD, nU) + maxStep;
        if (h < lo) h = (h + lo) * 0.5;
        else if (h > hi) h = (h + hi) * 0.5;

        const d0 = heights[idx - resolution - 1];
        const d1 = heights[idx - resolution + 1];
        const d2 = heights[idx + resolution - 1];
        const d3 = heights[idx + resolution + 1];
        const dLo = Math.max(d0, d1, d2, d3) - maxDiag;
        const dHi = Math.min(d0, d1, d2, d3) + maxDiag;
        if (h < dLo) h = (h + dLo) * 0.5;
        else if (h > dHi) h = (h + dHi) * 0.5;

        next[idx] = h;
      }
    }
    heights.set(next);
  }
}

/** Deterministic weighted pick from `RuinKitWeights`. */
function pickRuinKind(weights: RuinKitWeights, rand: () => number): RuinPadKind {
  const total = weights.keep + weights.wreck + weights.pillars + weights.arch;
  if (total <= 1e-6) return 'pillars';
  let r = rand() * total;
  if ((r -= weights.keep) < 0) return 'keep';
  if ((r -= weights.wreck) < 0) return 'wreck';
  if ((r -= weights.pillars) < 0) return 'pillars';
  return 'arch';
}

interface ValleyTreeOpts {
  levelIndex: number;
  config: Level1GenConfig;
  blightTreeRatio: number;
  resolution: number;
  worldSize: number;
  valleyHalfLen: number;
  valleyHalfWid: number;
  heightMap: Float32Array;
  terrainData: Uint8Array;
  groveNoise: Noise2D;
  spawn: { x: number; y: number };
  bossArena: BossArena;
  bossRunUp: BossRunUp;
  skirmishNodes: readonly SkirmishNode[];
  dungeonEntrance: DungeonEntrance | null;
  ruinPads: readonly RuinPad[];
  extraExclusions: readonly ExtraExclusionZone[];
  evalCorridorHalfW: (wy: number) => number;
}

/**
 * Deterministic Bridson Poisson-disc sampling across the guided valley:
 * forms tight natural pine/blight walls along east/west rocky cliff shoulders
 * while leaving clearings, paths, skirmish pads, and the north boss arena open.
 */
function generateValleyTrees(opts: ValleyTreeOpts): TreePlacement[] {
  const {
    levelIndex,
    config,
    blightTreeRatio,
    resolution,
    worldSize,
    valleyHalfLen,
    valleyHalfWid,
    heightMap,
    terrainData,
    groveNoise,
    spawn,
    bossArena,
    bossRunUp,
    skirmishNodes,
    dungeonEntrance,
    ruinPads,
    extraExclusions,
    evalCorridorHalfW,
  } = opts;

  const rand = createMulberry32(config.seed ^ 0x9e3779b9);
  const half = worldSize * 0.5;
  const extentX = Math.min(half - 3.5, valleyHalfWid + 12.0);
  const extentY = Math.min(half - 3.5, valleyHalfLen + 9.0);
  const minDist = Math.max(2.0, config.minTreeSpacing);
  const cellSize = minDist / Math.SQRT2;
  const gridW = Math.ceil((extentX * 2) / cellSize);
  const gridH = Math.ceil((extentY * 2) / cellSize);
  const grid = new Int32Array(gridW * gridH);
  grid.fill(-1);

  const sampleHeight = (wx: number, wy: number): number => {
    const gx = clamp(((wx + half) / worldSize) * resolution - 0.5, 0, resolution - 1);
    const gy = clamp(((wy + half) / worldSize) * resolution - 0.5, 0, resolution - 1);
    const x0 = Math.floor(gx);
    const y0 = Math.floor(gy);
    const x1 = Math.min(x0 + 1, resolution - 1);
    const y1 = Math.min(y0 + 1, resolution - 1);
    const tx = gx - x0;
    const ty = gy - y0;
    const top = heightMap[y0 * resolution + x0] * (1 - tx) + heightMap[y0 * resolution + x1] * tx;
    const bot = heightMap[y1 * resolution + x0] * (1 - tx) + heightMap[y1 * resolution + x1] * tx;
    return top * (1 - ty) + bot * ty;
  };

  const sampleChannel = (wx: number, wy: number, ch: number): number => {
    const ix = clamp(Math.floor(((wx + half) / worldSize) * resolution), 0, resolution - 1);
    const iy = clamp(Math.floor(((wy + half) / worldSize) * resolution), 0, resolution - 1);
    return terrainData[(iy * resolution + ix) * 4 + ch] / 255;
  };

  const isExcluded = (wx: number, wy: number): boolean => {
    if (Math.abs(wx) > extentX || Math.abs(wy) > extentY) return true;
    const h = sampleHeight(wx, wy);
    if (h < 0.32) return true;

    const pathMask = sampleChannel(wx, wy, 2);
    if (pathMask > 0.22) return true;

    if (Math.hypot(wx - spawn.x, wy - spawn.y) < 7.2) return true;
    if (Math.hypot(wx - bossArena.x, wy - bossArena.z) < bossArena.radius + 3.2) return true;
    // Keep Poisson forest clear of the dedicated pre-boss run-up framing corridor.
    if (
      wy >= bossRunUp.startZ - 2.0 &&
      wy <= bossRunUp.endZ + 2.5 &&
      Math.abs(wx - bossRunUp.startX) < bossRunUp.width * 0.5 + 4.4
    ) {
      return true;
    }

    for (let i = 0; i < skirmishNodes.length; i++) {
      const sk = skirmishNodes[i];
      if (Math.hypot(wx - sk.x, wy - sk.z) < sk.radius + 1.4) return true;
    }

    if (dungeonEntrance && Math.hypot(wx - dungeonEntrance.x, wy - dungeonEntrance.z) < 6.4) {
      return true;
    }

    for (let i = 0; i < ruinPads.length; i++) {
      const pad = ruinPads[i];
      if (Math.hypot(wx - pad.x, wy - pad.z) < pad.radius + 1.6) return true;
    }

    for (let i = 0; i < extraExclusions.length; i++) {
      const ex = extraExclusions[i];
      if (Math.hypot(wx - ex.x, wy - ex.y) < ex.radius) return true;
    }

    return false;
  };

  const ptsX: number[] = [];
  const ptsY: number[] = [];
  const active: number[] = [];

  const gridCoordX = (w: number): number => clamp(Math.floor((w + extentX) / cellSize), 0, gridW - 1);
  const gridCoordY = (w: number): number => clamp(Math.floor((w + extentY) / cellSize), 0, gridH - 1);

  const fitsPoisson = (wx: number, wy: number): boolean => {
    const cx = gridCoordX(wx);
    const cy = gridCoordY(wy);
    const minDistSq = minDist * minDist;
    for (let ny = Math.max(0, cy - 2); ny <= Math.min(gridH - 1, cy + 2); ny++) {
      const row = ny * gridW;
      for (let nx = Math.max(0, cx - 2); nx <= Math.min(gridW - 1, cx + 2); nx++) {
        const idx = grid[row + nx];
        if (idx < 0) continue;
        const dx = wx - ptsX[idx];
        const dy = wy - ptsY[idx];
        if (dx * dx + dy * dy < minDistSq) return false;
      }
    }
    return true;
  };

  const pushPoint = (wx: number, wy: number): void => {
    const idx = ptsX.length;
    ptsX.push(wx);
    ptsY.push(wy);
    active.push(idx);
    grid[gridCoordY(wy) * gridW + gridCoordX(wx)] = idx;
  };

  // Seed along both valley cliff flanks + interior groves so every disconnected band fills evenly.
  for (let sy = -extentY + 4; sy <= extentY - 4; sy += 16) {
    const cW = evalCorridorHalfW(sy);
    const seeds: ReadonlyArray<readonly [number, number]> = [
      [-cW - 3.5, sy],
      [cW + 3.5, sy],
      [-cW * 0.55, sy + 4],
      [cW * 0.55, sy - 4],
    ];
    for (const [sx, py] of seeds) {
      if (!isExcluded(sx, py) && fitsPoisson(sx, py)) {
        pushPoint(sx, py);
      }
    }
  }

  const kAttempts = 20;
  while (active.length > 0 && ptsX.length < 1850) {
    const pick = Math.floor(rand() * active.length);
    const idx = active[pick];
    const ox = ptsX[idx];
    const oy = ptsY[idx];
    let found = false;

    for (let a = 0; a < kAttempts; a++) {
      const angle = rand() * Math.PI * 2;
      const radius = minDist * (1.0 + rand());
      const cx = ox + Math.cos(angle) * radius;
      const cy = oy + Math.sin(angle) * radius;
      if (Math.abs(cx) > extentX || Math.abs(cy) > extentY) continue;
      if (!fitsPoisson(cx, cy)) continue;
      pushPoint(cx, cy);
      found = true;
      break;
    }

    if (!found) {
      active[pick] = active[active.length - 1];
      active.pop();
    }
  }

  const placements: TreePlacement[] = [];
  const threshold = clamp(1.0 - config.groveDensity * 0.68, 0.24, 0.88);
  const elevSpan = Math.max(0.5, config.hillMaxHeight - 0.32);

  for (let i = 0; i < ptsX.length; i++) {
    const wx = ptsX[i];
    const wy = ptsY[i];
    if (isExcluded(wx, wy)) continue;

    const h = sampleHeight(wx, wy);
    const elevNorm = clamp((h - 0.32) / elevSpan, 0, 1);
    const rawGrove = groveNoise.fbm2(wx * 0.048 + 6.4, wy * 0.048 - 3.9);
    const groveField = smoothstep(0.28, 0.72, rawGrove);

    // Strong tree-wall framing along the east/west rocky cliff shoulders and north/south caps.
    const corridorHalfW = evalCorridorHalfW(wy);
    const wallFracX = Math.abs(wx) / Math.max(6.0, corridorHalfW);
    const wallFracY = Math.abs(wy) / Math.max(10.0, valleyHalfLen);
    const wallBoost = Math.max(
      smoothstep(0.76, 1.12, wallFracX),
      smoothstep(0.86, 1.08, wallFracY),
    );
    const shoulderBonus = wallBoost * (config.groveDensity < 0.48 ? 0.44 : 0.68);

    const groveScore = clamp(groveField * 0.60 + elevNorm * 0.26 + shoulderBonus, 0, 1);
    if (groveScore < threshold - 0.06) continue;

    const edgeProb = smoothstep(threshold - 0.06, threshold + 0.16, groveScore);
    if (rand() > edgeProb) continue;

    const maturity = smoothstep(threshold, 0.94, groveScore);
    let scale = 0.78 + maturity * 0.68 + (rand() - 0.5) * 0.18;

    // 15–20% "Ancient / Elder" tree tier (1.65x..2.15x taller & broader trunks + sprawling canopies)
    // creating heroic foreground/midground/background scale hierarchy and bold sweeping shadows.
    const ancientChance = wallBoost > 0.28 || maturity > 0.42 ? 0.19 : 0.14;
    if (rand() < ancientChance) {
      scale = 1.65 + rand() * 0.50;
    }

    const blight = sampleChannel(wx, wy, 1);
    // Keep Act II's orchard unmistakably blighted while reserving ~40-48% living willows/pines/birches
    // so every grove vista mixes 3-4 biome-appropriate species cleanly.
    const baseBlight = levelIndex === 2 ? Math.min(blightTreeRatio, 0.52) : blightTreeRatio;
    const effectiveBlightProb = clamp(baseBlight + blight * (levelIndex === 2 ? 0.10 : 0.16), 0, 0.72);
    const roll = rand();
    let kind: TreeKind;
    if (roll < effectiveBlightProb) {
      kind = 'wilted';
    } else {
      const rem = (roll - effectiveBlightProb) / Math.max(0.05, 1 - effectiveBlightProb);
      const nearWater = h < 0.78 && elevNorm < 0.30;

      if (levelIndex === 1) {
        // Act I (Hollow Crossing): Pines + Birches + Oaks + riverside Willows (+ sentinel Cypress)
        if (nearWater && rem < 0.42) {
          kind = 'willow';
        } else if (rem < 0.36) {
          kind = 'pine';
        } else if (rem < 0.62) {
          kind = 'birch';
        } else if (rem < 0.86) {
          kind = 'oak';
        } else {
          kind = wallBoost > 0.25 ? 'cypress' : 'willow';
        }
      } else if (levelIndex === 2) {
        // Act II (Ashen Orchard): Wilted + drooping Willows + dark Pines + pale Birches/Oaks
        if (rem < 0.40) {
          kind = 'willow';
        } else if (rem < 0.76) {
          kind = 'pine';
        } else if (rem < 0.90) {
          kind = 'birch';
        } else {
          kind = 'oak';
        }
      } else if (levelIndex === 4 || levelIndex === 5) {
        // Acts IV–V (High Colonnade & Sunlit Citadel): Golden Oaks + flame Cypress + silver Birches + Pines
        if (wallBoost > 0.32 && rem < 0.42) {
          kind = 'cypress';
        } else if (rem < 0.34) {
          kind = 'oak';
        } else if (rem < 0.66) {
          kind = 'cypress';
        } else if (rem < 0.90) {
          kind = 'birch';
        } else {
          kind = 'pine';
        }
      } else {
        // Balanced fallback multi-species forest mix
        if (nearWater && rem < 0.36) {
          kind = 'willow';
        } else if (rem < 0.30) {
          kind = 'pine';
        } else if (rem < 0.56) {
          kind = 'birch';
        } else if (rem < 0.80) {
          kind = 'oak';
        } else {
          kind = 'cypress';
        }
      }
    }

    placements.push({
      kind,
      worldX: wx,
      worldY: wy,
      scale: clamp(scale, 0.68, 2.15),
    });
  }

  return placements;
}

/**
 * Guided linear South→North valley world generator driven by a `LevelDefinition`.
 *
 * Coordinate convention:
 * - Gameplay `(x, y)` maps to Three.js `(x, height, -y)`.
 * - South Spawn Clearing sits at `y = -length * 0.42` (Three.js `z = +length * 0.42`).
 * - Main dirt path snakes North (+y / -worldZ) through optional skirmish clearings,
 *   a mid-path dungeon spur, a 10-unit breathing approach (with river ford on Level 1),
 *   into the flattened North Boss Arena (`y = +length * 0.38`, Three.js `z = -length * 0.38`).
 * - Steep rocky cliff shoulders + dense hill outcrops + tree walls + 2D boundary colliders
 *   naturally enclose the valley without invisible box walls.
 */
export function generateGuidedValley(
  def: LevelDefinition,
  extraExclusions: readonly ExtraExclusionZone[] = [],
  configOverrides?: Partial<Level1GenConfig>,
): GeneratedGuidedValley {
  const t = def.terrain;
  const f = def.flora;
  const config: Level1GenConfig = {
    seed: def.seed,
    hillMaxHeight: t.hillMaxHeight,
    hillWavelength: t.hillWavelength,
    maxSlopeDeg: t.maxSlopeDeg,
    riverMeanderAmp: t.riverMeanderAmp,
    riverBaseWidth: t.riverBaseWidth,
    riverWidthVar: t.riverWidthVar,
    riverDepth: t.riverDepth,
    pathWidth: t.pathWidth,
    pathFrayStrength: t.pathFrayStrength,
    groveDensity: f.groveDensity,
    minTreeSpacing: f.minTreeSpacing,
    ...configOverrides,
  };

  const resolution = t.resolution;
  const worldSize = t.worldSize;
  const half = worldSize * 0.5;
  const valleyLength = t.length;
  const valleyWidth = t.width;
  const halfLen = valleyLength * 0.5;
  const halfWid = valleyWidth * 0.5;
  const isSolemnApproach = t.twinColonnadeApproach === true;

  const hillNoise = createNoise2D(config.seed + 101);
  const riverNoise = createNoise2D(config.seed + 307);
  const pathNoise = createNoise2D(config.seed + 613);
  const groveNoise = createNoise2D(config.seed + 919);
  const wallNoise = createNoise2D(config.seed + 1217);
  const layoutRand = createMulberry32(config.seed ^ 0x4f1bbcdc);

  // 1. Key South→North landmarks (gameplay Y: south = -length*0.42, north boss arena + 26-32u run-up).
  const spawn = { x: 0, y: -valleyLength * 0.42 };
  const bossArena: BossArena = {
    x: 0,
    z: isSolemnApproach ? 34.0 : Math.round(valleyLength * 0.34),
    radius: t.bossArenaRadius,
  };
  // North breach / north dais focal point of each boss arena.
  const portalPos: PortalPos = {
    x: bossArena.x,
    z: bossArena.z + bossArena.radius * 0.72,
  };

  // Dedicated 26-44u quiet, enemy-free pre-boss run-up leading straight into the south arena gate.
  // Run-seeded micro-variation (+/- 2.2u length, +/- 0.45u width) keeps each run's approach distinct.
  const runUpLen = clamp(t.bossRunUpLength + (layoutRand() - 0.5) * 4.4, 26, 44);
  const approachEndY = bossArena.z - bossArena.radius;
  const approachStartY = approachEndY - runUpLen;
  const baseRunUpWidth =
    t.bossRunUpStyle === 'sunken_causeway'
      ? 6.2
      : t.bossRunUpStyle === 'deadwood_tunnel'
        ? 5.2
        : t.bossRunUpStyle === 'viaduct_promenade'
          ? 7.6
          : 7.4;
  const runUpWidth = baseRunUpWidth + (layoutRand() - 0.5) * 0.9;
  const bossRunUp: BossRunUp = {
    startX: 0,
    startZ: approachStartY,
    endX: bossArena.x,
    endZ: approachEndY,
    width: runUpWidth,
    style: t.bossRunUpStyle,
  };

  // Optional meandering West→East river crossing just south of the Sunken Causeway mouth (Level 1).
  const riverBaseY = approachStartY - 5.5;
  const river = t.hasRiver ? buildCrossValleyRiver(config, worldSize, riverBaseY, riverNoise) : null;
  const fordQuery = river ? queryCrossRiver(0, riverBaseY, river, worldSize) : null;
  const fordPoint = fordQuery
    ? { x: fordQuery.centerX, y: fordQuery.centerY }
    : { x: 0, y: approachStartY - 3.5 };

  // 2. Structured skirmish nodes (2 open clearings on L1/L2/L4; empty on L5).
  //    Guaranteed strictly south of `bossRunUp.startZ` so ZERO skirmish enemies spawn in the run-up.
  const skirmishNodes: SkirmishNode[] = [];
  const lateralAmp = Math.min(8.5, halfWid * 0.28);
  const seedParity = ((config.seed >>> 0) ^ ((config.seed >>> 13) & 0xff)) & 1;
  const firstSide = (def.index + seedParity) % 2 === 1 ? -1 : 1;
  const maxSafeSkirmishZ = (t.hasRiver ? riverBaseY - 12.0 : approachStartY - 14.5);

  if (t.skirmishCount >= 1) {
    const s1y = Math.min(-valleyLength * (0.22 + layoutRand() * 0.05), maxSafeSkirmishZ - 23.0);
    const s1x = firstSide * (lateralAmp * (0.56 + layoutRand() * 0.34));
    skirmishNodes.push({ x: s1x, z: s1y, radius: 7.4, packSize: 3 });
  }
  if (t.skirmishCount >= 2) {
    const s2y = Math.min(-valleyLength * (0.06 + layoutRand() * 0.05), maxSafeSkirmishZ);
    const s2x = -firstSide * (lateralAmp * (0.54 + layoutRand() * 0.34));
    skirmishNodes.push({ x: s2x, z: s2y, radius: 7.8, packSize: 3 });
  }

  // 3. Mid-path dungeon spur socket branching laterally to a recessed gothic archway pad.
  //    On Level 5 (The Ascent), tuck Chamber of the First Seed gently off the mid-ascent.
  const dungeonSide = isSolemnApproach ? (layoutRand() < 0.5 ? -1 : 1) : (layoutRand() < 0.5 ? firstSide : -firstSide);
  const spurJunctionY = isSolemnApproach
    ? approachStartY + runUpLen * (0.40 + layoutRand() * 0.12)
    : skirmishNodes.length >= 2
      ? (skirmishNodes[0].z + skirmishNodes[1].z) * 0.5 + (layoutRand() - 0.5) * 3.2
      : -valleyLength * 0.14;
  const spurJunctionX = isSolemnApproach ? 0 : -dungeonSide * (1.4 + layoutRand() * 1.1);

  const dungeonEntrance: DungeonEntrance | null = t.hasDungeonEntrance
    ? {
        x: dungeonSide * (isSolemnApproach ? 13.8 : Math.min(halfWid * 0.56, 15.2)),
        z: spurJunctionY + (isSolemnApproach ? 1.0 : 2.5),
        // Archway faces back toward the spur path (Math.PI/2 rotates an X-aligned arch to face ±X).
        rotY: dungeonSide > 0 ? Math.PI * 0.5 : -Math.PI * 0.5,
      }
    : null;

  // Dynamic organic corridor half-width along gameplay Y (widens around boss arena & dungeon spur).
  const evalCorridorHalfW = (wy: number): number => {
    const baseHalfW = halfWid * 0.68;
    const wobble = (wallNoise.fbm2(wy * 0.045 + 3.1, 7.7) - 0.5) * 6.0;
    let w = baseHalfW + wobble;

    // Widen cleanly around the north boss arena so its perimeter ring breathes.
    const dBossY = Math.abs(wy - bossArena.z);
    if (dBossY < bossArena.radius + 9.0) {
      const bW = 1.0 - smoothstep(bossArena.radius * 0.7, bossArena.radius + 9.0, dBossY);
      w = Math.max(w, bossArena.radius + 5.2 * bW + 2.4);
    }

    // Widen cleanly around the dungeon entrance spur pad.
    if (dungeonEntrance) {
      const dDungY = Math.abs(wy - dungeonEntrance.z);
      if (dDungY < 9.5) {
        const dW = 1.0 - smoothstep(4.2, 9.5, dDungY);
        w = Math.max(w, Math.abs(dungeonEntrance.x) + 5.8 * dW);
      }
    }

    return clamp(w, 13.0, half - 10.0);
  };

  // 4. Main South→North winding dirt trail + dungeon spur polyline.
  const mainControl: Array<readonly [number, number]> = [[spawn.x, spawn.y]];

  if (isSolemnApproach) {
    // Level 5: solemn, straight ascending ceremonial approach into the sunlit citadel arena.
    mainControl.push(
      [0, -valleyLength * 0.25],
      [0, spurJunctionY],
      [0, approachStartY],
      [0, approachEndY],
      [bossArena.x, bossArena.z - bossArena.radius * 0.35],
    );
  } else {
    mainControl.push([firstSide * 2.2, -valleyLength * 0.31]);
    if (skirmishNodes[0]) {
      mainControl.push([skirmishNodes[0].x, skirmishNodes[0].z]);
    }
    mainControl.push([spurJunctionX, spurJunctionY]);
    if (skirmishNodes[1]) {
      mainControl.push([skirmishNodes[1].x, skirmishNodes[1].z]);
    }
    if (river) {
      mainControl.push(
        [fordPoint.x, fordPoint.y - 5.2],
        [fordPoint.x, fordPoint.y],
        [fordPoint.x, fordPoint.y + 4.8],
      );
    }
    mainControl.push(
      [0, approachStartY],
      [0, approachEndY],
      [bossArena.x, bossArena.z - bossArena.radius * 0.35],
    );
  }

  const mainTrailPts = sampleSmoothPolyline(mainControl, 6);
  const mainTrail = wrapPolyline(mainTrailPts);

  const spurPts = dungeonEntrance
    ? sampleSmoothPolyline(
        [
          [spurJunctionX, spurJunctionY],
          [(spurJunctionX + dungeonEntrance.x) * 0.5, (spurJunctionY + dungeonEntrance.z) * 0.52],
          [dungeonEntrance.x - dungeonSide * 1.4, dungeonEntrance.z],
        ],
        5,
      )
    : [];
  const spurPoly = spurPts.length > 1 ? wrapPolyline(spurPts) : null;

  // 5. Place biome-appropriate modular RuinPads (skirmish flanks, dungeon gate, approach arches, boss rim).
  const ruinPads: RuinPad[] = [];
  const canPlacePad = (px: number, pz: number, r: number): boolean => {
    if (Math.hypot(px - spawn.x, pz - spawn.y) < r + 7.0) return false;
    if (Math.hypot(px - bossArena.x, pz - bossArena.z) < bossArena.radius + r + 3.0) return false;
    // Keep the bespoke 26-32u pre-boss run-up corridor completely clear of generic ruin pads.
    if (
      pz >= approachStartY - r - 2.0 &&
      pz <= approachEndY + r + 2.0 &&
      Math.abs(px) < runUpWidth * 0.5 + r + 4.5
    ) {
      return false;
    }
    if (river) {
      const rq = queryCrossRiver(px, pz, river, worldSize);
      if (rq.absDist < rq.halfWidth + r + 2.4) return false;
    }
    for (let i = 0; i < ruinPads.length; i++) {
      const o = ruinPads[i];
      if (Math.hypot(px - o.x, pz - o.z) < r + o.radius + 2.0) return false;
    }
    return true;
  };

  // 5A. Recessed gothic dungeon archway pad at the end of the mid-path spur.
  if (dungeonEntrance) {
    ruinPads.push({
      x: dungeonEntrance.x,
      z: dungeonEntrance.z,
      radius: 4.8,
      kind: 'dungeon_gate',
      rotY: dungeonEntrance.rotY,
    });
  }

  // 5B. Scenic ruins flanking each skirmish clearing (keeps combat interior wide open).
  for (let i = 0; i < skirmishNodes.length; i++) {
    const sk = skirmishNodes[i];
    const flankSide = sk.x >= 0 ? -1 : 1;
    const rx = clamp(sk.x + flankSide * (sk.radius + 3.2), -halfWid * 0.58, halfWid * 0.58);
    const rz = sk.z + (i === 0 ? 1.8 : -1.5);
    const kind = pickRuinKind(def.ruinKitWeights, layoutRand);
    const radius = kind === 'keep' ? 6.4 : kind === 'wreck' ? 5.2 : 5.4;
    if (canPlacePad(rx, rz, radius)) {
      ruinPads.push({ x: rx, z: rz, radius, kind, rotY: (layoutRand() - 0.5) * 0.4 });
    }
  }

  // 5C. Scenic valley landmarks along the lower/mid approach (bespoke run-ups & arenas are built in RuinsAndRocks.ts).
  if (isSolemnApproach) {
    // Level 5: solemn ruined sun-temple arch framing the southern entry before The Ascent.
    const southArchY = spawn.y + 13.5;
    ruinPads.push({
      x: 0,
      z: southArchY,
      radius: 5.2,
      kind: 'arch',
      rotY: 0,
    });
  } else if (def.ruinKitWeights.arch > 0.15) {
    // Level 4: mid-ridge viaduct arch along the lower valley approach.
    const midArchY = -valleyLength * 0.30;
    if (canPlacePad(firstSide * 2.2, midArchY, 5.2)) {
      ruinPads.push({
        x: firstSide * 2.2,
        z: midArchY,
        radius: 5.2,
        kind: 'arch',
        rotY: (layoutRand() - 0.5) * 0.22,
      });
    }
  } else {
    // Level 1 & 2: ruined abbey / keep landmark framing the lower valley flank.
    const flankX = -firstSide * 10.5;
    const flankY = river ? fordPoint.y - 14.5 : approachStartY - 18.0;
    const kind: RuinPadKind = def.index === 1 ? 'keep' : 'wreck';
    if (canPlacePad(flankX, flankY, 6.4)) {
      ruinPads.push({ x: flankX, z: flankY, radius: 6.4, kind });
    }
  }

  // 5D. Additional trailside biome ruins on Levels 1, 2, 4 (strictly south of the run-up).
  if (!isSolemnApproach) {
    const scenicSpots: ReadonlyArray<readonly [number, number]> = [
      [-firstSide * 11.5, -valleyLength * 0.31],
      [firstSide * 11.2, -valleyLength * 0.14],
      [-firstSide * 10.8, approachStartY - 12.0],
    ];
    for (let i = 0; i < scenicSpots.length; i++) {
      const [sx, sz] = scenicSpots[i];
      const kind = pickRuinKind(def.ruinKitWeights, layoutRand);
      const r = kind === 'keep' ? 6.2 : kind === 'wreck' ? 5.0 : 5.2;
      if (canPlacePad(sx, sz, r)) {
        ruinPads.push({ x: sx, z: sz, radius: r, kind, rotY: (layoutRand() - 0.5) * 0.5 });
      }
    }
  }

  // 5E. Heroic Monumental Landmarks (Viaduct Span, Sunken Keep Bastion, Ancient Obelisk Spires)
  //     placed deterministically via runSeed along valley flanks, river crossings & boss sightlines
  //     while keeping all walkable trails, skirmish clearings, boss run-up & boss arena unobstructed.
  const canPlaceMonument = (px: number, pz: number, r: number, allowNearRiver = false): boolean => {
    if (Math.hypot(px - spawn.x, pz - spawn.y) < r + 9.0) return false;
    if (Math.hypot(px - bossArena.x, pz - bossArena.z) < bossArena.radius + r + 3.8) return false;
    if (
      pz >= approachStartY - r - 1.5 &&
      pz <= approachEndY + r + 1.5 &&
      Math.abs(px) < runUpWidth * 0.5 + r + 3.2
    ) {
      return false;
    }
    const dTrail = polylineDistFast(px, pz, mainTrail, r + config.pathWidth + 4.0);
    if (dTrail < config.pathWidth * 0.5 + r * 0.72 + 2.2) return false;
    if (spurPoly) {
      const dSp = polylineDistFast(px, pz, spurPoly, r + config.pathWidth + 3.5);
      if (dSp < config.pathWidth * 0.5 + r * 0.72 + 1.8) return false;
    }
    for (let i = 0; i < skirmishNodes.length; i++) {
      const sk = skirmishNodes[i];
      if (Math.hypot(px - sk.x, pz - sk.z) < sk.radius + r + 1.8) return false;
    }
    if (!allowNearRiver && river) {
      const rq = queryCrossRiver(px, pz, river, worldSize);
      if (rq.absDist < rq.halfWidth + r + 1.8) return false;
    }
    for (let i = 0; i < ruinPads.length; i++) {
      const o = ruinPads[i];
      if (Math.hypot(px - o.x, pz - o.z) < r + o.radius + 1.6) return false;
    }
    return true;
  };

  // Landmark A: Colossal Broken Viaduct / Aqueduct Span (14–18u tall piers & massive arches)
  // framing the river flank or mid-valley gully.
  const viaductSide = layoutRand() < 0.5 ? -1 : 1;
  const viaductCandidates: ReadonlyArray<readonly [number, number, number]> = river
    ? [
        [viaductSide * 13.8, fordPoint.y + (layoutRand() - 0.5) * 3.5, (layoutRand() - 0.5) * 0.25],
        [-viaductSide * 13.8, fordPoint.y + (layoutRand() - 0.5) * 3.5, (layoutRand() - 0.5) * 0.25],
        [viaductSide * 14.5, -valleyLength * 0.12, (layoutRand() - 0.5) * 0.3],
      ]
    : [
        [viaductSide * 14.4, -valleyLength * 0.14 + (layoutRand() - 0.5) * 5.0, (layoutRand() - 0.5) * 0.28],
        [-viaductSide * 14.4, -valleyLength * 0.24 + (layoutRand() - 0.5) * 4.0, (layoutRand() - 0.5) * 0.28],
        [viaductSide * 14.8, approachStartY - 9.0, (layoutRand() - 0.5) * 0.25],
      ];
  for (let i = 0; i < viaductCandidates.length; i++) {
    const [vx, vz, vrot] = viaductCandidates[i];
    if (canPlaceMonument(vx, vz, 6.8, Boolean(river))) {
      ruinPads.push({ x: vx, z: vz, radius: 6.8, kind: 'monument_viaduct', rotY: vrot });
      break;
    }
  }

  // Landmark B: Sunken Keep Bastion / Monolith Wall (10–16u tall fortified masonry plane)
  // anchoring the opposite valley flank.
  const bastionSide = -viaductSide;
  const bastionCandidates: ReadonlyArray<readonly [number, number, number]> = [
    [bastionSide * 14.6, -valleyLength * 0.27 + (layoutRand() - 0.5) * 4.5, bastionSide * -0.24],
    [bastionSide * 15.0, -valleyLength * 0.08 + (layoutRand() - 0.5) * 4.5, bastionSide * -0.22],
    [-bastionSide * 14.8, -valleyLength * 0.34 + (layoutRand() - 0.5) * 3.5, -bastionSide * -0.24],
  ];
  for (let i = 0; i < bastionCandidates.length; i++) {
    const [bx, bz, brot] = bastionCandidates[i];
    if (canPlaceMonument(bx, bz, 6.2, false)) {
      ruinPads.push({ x: bx, z: bz, radius: 6.2, kind: 'monument_bastion', rotY: brot });
      break;
    }
  }

  // Landmarks C & D: Ancient Weathered Obelisks / Ruined Bell-Spires (14–20u tall sightline monoliths)
  // flanking mid-valley ridges and standing sentinel outside the boss approach threshold.
  const obeliskCandidates: ReadonlyArray<readonly [number, number]> = [
    [firstSide * 13.6, approachStartY + runUpLen * 0.32],
    [-firstSide * 13.6, approachStartY + runUpLen * 0.58],
    [firstSide * 14.0, -valleyLength * 0.34],
    [-firstSide * 14.0, -valleyLength * 0.16],
  ];
  let obelisksPlaced = 0;
  for (let i = 0; i < obeliskCandidates.length && obelisksPlaced < 2; i++) {
    const [ox, oz] = obeliskCandidates[i];
    if (canPlaceMonument(ox, oz, 3.6, false)) {
      ruinPads.push({
        x: ox,
        z: oz,
        radius: 3.6,
        kind: 'monument_obelisk',
        rotY: (layoutRand() - 0.5) * 0.45,
      });
      obelisksPlaced++;
    }
  }

  // 6. Generate multi-octave rolling meadow relief (knolls, shallow swales & terraced hillside shelves)
  //    so directional moonlight catches windward hill faces and carves deep shadow into leeward swales.
  const totalTexels = resolution * resolution;
  const heightMap = new Float32Array(totalTexels);
  const hillFreq = 1.0 / Math.max(8.0, config.hillWavelength);
  const knollFreq = hillFreq * 2.15;

  for (let iy = 0; iy < resolution; iy++) {
    const wy = ((iy + 0.5) / resolution) * worldSize - half;
    const row = iy * resolution;
    // Gentle solemn ascent from south to north on Level 5 (and subtle ridge climb on Level 4).
    const southToNorth = smoothstep(-halfLen, halfLen, wy);
    const climbOffset = isSolemnApproach ? southToNorth * 1.15 : def.index === 4 ? southToNorth * 0.65 : 0;

    for (let ix = 0; ix < resolution; ix++) {
      const wx = ((ix + 0.5) / resolution) * worldSize - half;
      const macroN = hillNoise.fbm2(wx * hillFreq + 12.7, wy * hillFreq - 8.3);
      const shapedMacro = smoothstep(0.10, 0.90, macroN);
      // Secondary rolling knolls & shallow swales (±1.35u undulation) breaking up flat carpets.
      const knollN = hillNoise.fbm3(wx * knollFreq - 19.4, wy * knollFreq + 14.2) - 0.5;
      const swellAmp = isSolemnApproach ? 0.58 : 1.18;
      const knollAmp = isSolemnApproach ? 0.55 : 1.48;
      const hillSpan = Math.max(0.25, config.hillMaxHeight - 0.25);
      let rawH = 0.28 + shapedMacro * hillSpan * swellAmp + knollN * knollAmp + climbOffset;
      // Subtle terraced hillside shelves on upper slopes (22% blend keeps traversal smooth).
      if (rawH > 1.05) {
        const shelfH = Math.floor(rawH * 1.18 + 0.5) / 1.18;
        const shelfMix = smoothstep(1.05, 2.55, rawH) * 0.22;
        rawH = rawH * (1.0 - shelfMix) + shelfH * shelfMix;
      }
      heightMap[row + ix] = Math.max(0.24, rawH);
    }
  }

  // Enforce walkable slopes while preserving expressive rolling knoll & rocky shoulder relief.
  clampLandSlopes(heightMap, resolution, worldSize, Math.max(config.maxSlopeDeg, 26));

  // Sample target heights for flattened pads.
  const sampleRawHeight = (wx: number, wy: number): number => {
    const ix = clamp(Math.floor(((wx + half) / worldSize) * resolution), 0, resolution - 1);
    const iy = clamp(Math.floor(((wy + half) / worldSize) * resolution), 0, resolution - 1);
    return heightMap[iy * resolution + ix];
  };

  const spawnTargetH = clamp(sampleRawHeight(spawn.x, spawn.y), 0.55, 1.35);
  const runUpStartH = clamp(sampleRawHeight(0, approachStartY), 0.55, 1.32);
  const bossTargetH = isSolemnApproach
    ? clamp(Math.max(runUpStartH + 1.15, 1.95), 1.5, 2.35)
    : def.index === 4
      ? clamp(Math.max(runUpStartH + 0.55, 1.55), 1.15, 2.45)
      : clamp(sampleRawHeight(bossArena.x, bossArena.z), 0.78, Math.max(1.25, config.hillMaxHeight * 0.84));
  const skirmishTargets = skirmishNodes.map((sk) => ({
    sk,
    targetH: clamp(sampleRawHeight(sk.x, sk.z), 0.62, Math.max(0.95, config.hillMaxHeight * 0.82)),
  }));
  const padTargets = ruinPads.map((pad) => ({
    pad,
    targetH: clamp(sampleRawHeight(pad.x, pad.z), 0.68, Math.max(0.95, config.hillMaxHeight * 0.85)),
  }));

  // 7. Carve flattened clearings, frayed dirt paths, optional cross-valley river,
  //    and raise steep natural rocky cliff shoulders outside the valley corridor.
  const terrainData = new Uint8Array(totalTexels * 4);
  const waterMask = new Uint8Array(totalTexels);
  const pathHalfW = Math.max(0.9, config.pathWidth * 0.5);
  const cliffH = Math.max(config.hillMaxHeight + 1.4, t.cliffHeight);

  for (let iy = 0; iy < resolution; iy++) {
    const wy = ((iy + 0.5) / resolution) * worldSize - half;
    const row = iy * resolution;
    const corridorHalfW = evalCorridorHalfW(wy);
    const northCapDist = wy - (bossArena.z + bossArena.radius + 3.5);
    const southCapDist = (spawn.y - 8.5) - wy;

    for (let ix = 0; ix < resolution; ix++) {
      const wx = ((ix + 0.5) / resolution) * worldSize - half;
      const idx = row + ix;
      let h = heightMap[idx];

      // 7A. Flatten South Spawn Clearing.
      const dSpawn = Math.hypot(wx - spawn.x, wy - spawn.y);
      if (dSpawn < 9.5) {
        const wSpawn = 1.0 - smoothstep(4.2, 9.5, dSpawn);
        h = h + (spawnTargetH - h) * wSpawn * 0.85;
      }

      // 7B. Gently ramp heightMap along the 26-32u pre-boss run-up so paved decks and feet stay flush.
      const runUpHalfW = bossRunUp.width * 0.5;
      if (wy >= approachStartY - 4.5 && wy <= approachEndY + 3.0) {
        const ax = Math.abs(wx - bossRunUp.startX);
        const rampOuterX = runUpHalfW + 6.5;
        if (ax < rampOuterX) {
          const wX = 1.0 - smoothstep(runUpHalfW + 1.2, rampOuterX, ax);
          const wY =
            smoothstep(approachStartY - 4.5, approachStartY + 1.5, wy) *
            (1.0 - smoothstep(approachEndY - 1.5, approachEndY + 3.0, wy));
          const rampT = smoothstep(approachStartY, approachEndY, wy);
          const rampH = runUpStartH + (bossTargetH - runUpStartH) * rampT;
          h = h + (rampH - h) * wX * wY;
        }
      }

      // 7B2. Flatten North Boss Arena clearing completely across the full combat radius + rim apron.
      const dBoss = Math.hypot(wx - bossArena.x, wy - bossArena.z);
      const bossOuter = bossArena.radius + 7.5;
      if (dBoss < bossOuter) {
        const wBoss = 1.0 - smoothstep(bossArena.radius + 1.2, bossOuter, dBoss);
        h = h + (bossTargetH - h) * wBoss;
      }

      // 7C. Flatten Skirmish clearings.
      for (let s = 0; s < skirmishTargets.length; s++) {
        const { sk, targetH } = skirmishTargets[s];
        const ds = Math.hypot(wx - sk.x, wy - sk.z);
        const outer = sk.radius + 4.5;
        if (ds < outer) {
          const wSk = 1.0 - smoothstep(sk.radius * 0.78, outer, ds);
          h = h + (targetH - h) * wSk * 0.88;
        }
      }

      // 7D. Flatten RuinPads.
      for (let p = 0; p < padTargets.length; p++) {
        const { pad, targetH } = padTargets[p];
        const dp = Math.hypot(wx - pad.x, wy - pad.z);
        const outerR = pad.radius * 1.65;
        if (dp < outerR) {
          const wPad = 1.0 - smoothstep(pad.radius * 0.82, outerR, dp);
          h = h + (targetH - h) * wPad;
        }
      }

      // 7E. Compute frayed dirt path mask (main trail + dungeon spur + soft boss arena ring floor).
      const dMain = polylineDistFast(wx, wy, mainTrail, pathHalfW * 3.5 + 3.0);
      const dSpur = spurPoly ? polylineDistFast(wx, wy, spurPoly, pathHalfW * 3.0 + 3.0) : 99;
      const dPath = Math.min(dMain, dSpur * 1.12);
      const frayNoise = pathNoise.fbm3(wx * 0.24 + 5.1, wy * 0.24 - 7.3) - 0.5;
      const frayDelta = frayNoise * config.pathFrayStrength * 1.35;
      let pathMask = 1.0 - smoothstep(pathHalfW * 0.42, pathHalfW * 1.48, dPath + frayDelta);

      // Keep the boss arena floor lightly worn near its central combat ring and portal stone.
      if (dBoss < bossArena.radius * 0.85) {
        const arenaWear = (1.0 - smoothstep(bossArena.radius * 0.35, bossArena.radius * 0.85, dBoss + frayDelta * 1.6)) * 0.45;
        if (arenaWear > pathMask) pathMask = arenaWear;
      }

      if (pathMask > 0.05) {
        const pathSoft = pathMask * 0.16;
        h = h * (1.0 - pathSoft) + clamp(h, 0.48, config.hillMaxHeight * 0.85) * pathSoft;
      }

      // 7F. Steep rocky valley cliff shoulders (east/west walls + north/south caps).
      const edgeExcessX = Math.abs(wx) - corridorHalfW;
      const edgeExcess = Math.max(edgeExcessX, northCapDist, southCapDist);
      if (edgeExcess > -1.5) {
        const cliffRamp = smoothstep(-1.5, 7.5, edgeExcess);
        const ridgeNoise = wallNoise.fbm2(wx * 0.12 - 4.2, wy * 0.12 + 9.6);
        const targetCliff = cliffH * (0.78 + ridgeNoise * 0.48);
        h = Math.max(h, h + (targetCliff - h) * cliffRamp);
      }

      // 7G. Optional meandering cross-valley river with asymmetric banks & shallow ford (Level 1).
      let riverNearFactor = 0;
      if (river) {
        const rq = queryCrossRiver(wx, wy, river, worldSize);
        const outerFactor = clamp((rq.signedDist >= 0 ? 1 : -1) * rq.curvature, -1, 1);
        const bankSpread = (2.4 + rq.halfWidth * 0.52) * (1.0 - outerFactor * 0.36);
        const valleyOuter = rq.halfWidth + bankSpread * 2.1;

        if (rq.absDist < valleyOuter) {
          const thalwegShift = outerFactor * rq.halfWidth * 0.22;
          const channelOffset = Math.abs(rq.signedDist - thalwegShift);
          const channelNorm = channelOffset / Math.max(0.8, rq.halfWidth);

          const fordDist = Math.hypot(wx - fordPoint.x, wy - fordPoint.y);
          const fordBlend = 1.0 - smoothstep(2.6, 6.4, fordDist);

          if (rq.absDist < rq.halfWidth) {
            const profilePower = outerFactor > 0 ? 1.55 : 2.15;
            const baseDepth = Math.max(0.0, 1.0 - Math.pow(clamp(channelNorm, 0, 1), profilePower));
            const carvedDepth = -config.riverDepth * baseDepth;
            const fordBed = -0.18 * (0.55 + 0.45 * baseDepth);
            h = carvedDepth * (1.0 - fordBlend) + fordBed * fordBlend;
          } else {
            const bankDist = rq.absDist - rq.halfWidth;
            const effectiveBankSpread = bankSpread * (1.0 + fordBlend * 0.55);
            const bankT = smoothstep(0.0, effectiveBankSpread * 1.85, bankDist);
            const bankCurve = outerFactor > 0 ? Math.pow(bankT, 0.78) : Math.pow(bankT, 1.25);
            h = h * bankCurve;
          }
        }
        riverNearFactor = 1.0 - smoothstep(2.0, 9.0, Math.max(0, rq.absDist - rq.halfWidth));
      }

      heightMap[idx] = h;
      waterMask[idx] = river && h <= 0.0 ? 1 : 0;

      // Blight (G channel): driven by biome `blightIntensity`.
      let blightVal = 0;
      if (t.blightIntensity > 0.01) {
        const northProg = smoothstep(-halfLen * 0.15, halfLen * 0.65, wy);
        blightVal =
          t.blightIntensity *
          (0.25 + 0.75 * northProg) *
          (0.65 + 0.35 * riverNearFactor) *
          (0.88 + 0.12 * Math.sin(wx * 0.35 - wy * 0.28));
      }

      // Channel A grass override mask: keep boss arenas crisp while letting sparse grass tufts
      // peek naturally through broken flagstone gaps & dirt seams along the weathered boss run-ups.
      let grassOverride = GRASS_OVERRIDE_NEUTRAL;
      const inRunUpY = wy >= approachStartY - 0.8 && wy <= approachEndY + 1.4;
      const absRunUpX = Math.abs(wx - bossRunUp.startX);

      if (t.bossRunUpStyle === 'sunken_causeway') {
        if (inRunUpY && absRunUpX <= 3.15) {
          // Leave grassOverride neutral with patchy pathMask so short tufts sprout in flagstone gaps/seams.
          const seamNoise = pathNoise.fbm2(wx * 0.52 + 2.3, wy * 0.52 - 4.1);
          pathMask = Math.max(pathMask, 0.44 + seamNoise * 0.34);
        } else if (dBoss < 11.8) {
          grassOverride = 0;
        }
      } else if (t.bossRunUpStyle === 'deadwood_tunnel') {
        if (inRunUpY && absRunUpX <= 2.65) {
          const seamNoise = pathNoise.fbm2(wx * 0.48 - 1.7, wy * 0.48 + 3.4);
          pathMask = Math.max(pathMask, 0.38 + seamNoise * 0.34);
        } else if (dBoss < 14.2) {
          grassOverride = 0;
        }
      } else if (t.bossRunUpStyle === 'viaduct_promenade') {
        const adx = Math.abs(wx - bossArena.x);
        const adz = Math.abs(wy - bossArena.z);
        const octDist = Math.max(adx, adz, (adx + adz) * Math.SQRT1_2);
        if (octDist <= bossArena.radius + 0.5) {
          grassOverride = 0;
        } else if (inRunUpY && absRunUpX <= 3.95) {
          // Sparse weathered tufts in broken viaduct flagstone gaps & seams.
          const seamNoise = pathNoise.fbm2(wx * 0.55 + 4.7, wy * 0.55 - 2.9);
          pathMask = Math.max(pathMask, 0.48 + seamNoise * 0.32);
        }
      } else if (t.bossRunUpStyle === 'the_ascent') {
        if (dBoss <= bossArena.radius + 0.6) {
          grassOverride = 0;
        } else if (inRunUpY && absRunUpX <= 3.55) {
          // Sparse weathered tufts in broken ceremonial flagstone seams; lush flower borders flank outside.
          const seamNoise = pathNoise.fbm2(wx * 0.54 - 3.2, wy * 0.54 + 5.1);
          pathMask = Math.max(pathMask, 0.50 + seamNoise * 0.30);
        } else if (
          wy >= approachStartY + 1.0 &&
          wy <= approachEndY - 1.5 &&
          absRunUpX >= 3.85 &&
          absRunUpX <= 7.8
        ) {
          grassOverride = 255;
        }
      }

      const bIdx = idx * 4;
      terrainData[bIdx + 0] = 255;
      terrainData[bIdx + 1] = Math.round(clamp(blightVal, 0, 1) * 255);
      terrainData[bIdx + 2] = Math.round(clamp(pathMask, 0, 1) * 255);
      terrainData[bIdx + 3] = grassOverride;
    }
  }

  // 8. Exact signed distance field into TerrainGrid R channel only when the level has a river.
  if (river) {
    const distToWater = computeDistanceField2D(waterMask, resolution, 1);
    const distToLand = computeDistanceField2D(waterMask, resolution, 0);
    const worldPerTexel = worldSize / resolution;

    for (let i = 0; i < totalTexels; i++) {
      const sdf =
        waterMask[i] === 1
          ? -distToLand[i] * worldPerTexel
          : distToWater[i] * worldPerTexel;
      terrainData[i * 4 + 0] = clamp(Math.round(128 + (sdf / SDF_RANGE) * 128), 0, 255);
    }
  }

  // 9. Deterministic natural stones, cliff outcrops, boss arena rim pillars, & trailside columns.
  const sampleHeightAt = (wx: number, wy: number): number => {
    const gx = clamp(((wx + half) / worldSize) * resolution - 0.5, 0, resolution - 1);
    const gy = clamp(((wy + half) / worldSize) * resolution - 0.5, 0, resolution - 1);
    const x0 = Math.floor(gx);
    const y0 = Math.floor(gy);
    const x1 = Math.min(x0 + 1, resolution - 1);
    const y1 = Math.min(y0 + 1, resolution - 1);
    const tx = gx - x0;
    const ty = gy - y0;
    const top = heightMap[y0 * resolution + x0] * (1 - tx) + heightMap[y0 * resolution + x1] * tx;
    const bot = heightMap[y1 * resolution + x0] * (1 - tx) + heightMap[y1 * resolution + x1] * tx;
    return top * (1 - ty) + bot * ty;
  };

  const samplePathAt = (wx: number, wy: number): number => {
    const ix = clamp(Math.floor(((wx + half) / worldSize) * resolution), 0, resolution - 1);
    const iy = clamp(Math.floor(((wy + half) / worldSize) * resolution), 0, resolution - 1);
    return terrainData[(iy * resolution + ix) * 4 + 2] / 255;
  };

  const slopeGradScratch = { dx: 0, dy: 0, mag: 0 };
  const sampleSlopeGrad = (wx: number, wy: number): { dx: number; dy: number; mag: number } => {
    const eps = Math.max(0.5, worldSize / resolution);
    const dx = (sampleHeightAt(wx + eps, wy) - sampleHeightAt(wx - eps, wy)) / (2 * eps);
    const dy = (sampleHeightAt(wx, wy + eps) - sampleHeightAt(wx, wy - eps)) / (2 * eps);
    slopeGradScratch.dx = dx;
    slopeGradScratch.dy = dy;
    slopeGradScratch.mag = Math.hypot(dx, dy);
    return slopeGradScratch;
  };

  const hitsExtra = (wx: number, wy: number, pad = 0): boolean => {
    for (let i = 0; i < extraExclusions.length; i++) {
      const ex = extraExclusions[i];
      if (Math.hypot(wx - ex.x, wy - ex.y) < ex.radius + pad) return true;
    }
    return false;
  };

  const hitsRuinPad = (wx: number, wy: number, margin = 1.2): boolean => {
    for (let i = 0; i < ruinPads.length; i++) {
      const p = ruinPads[i];
      if (Math.hypot(wx - p.x, wy - p.z) < p.radius + margin) return true;
    }
    return false;
  };

  const stoneRand = createMulberry32(config.seed ^ 0x517cc1b7);
  const extent = half - 4.0;

  // 9A. River boulders & bank stones (only on river levels).
  const riverBoulders: StonePlacement[] = [];
  const bankStones: StonePlacement[] = [];

  if (river) {
    const chuteWidthThresh = config.riverBaseWidth * 0.48;
    for (let i = 4; i < river.length - 4; i += 2) {
      const s = river[i];
      if (Math.abs(s.x) > halfWid + 6.0 || Math.abs(s.y) > extent) continue;
      const isChute = s.halfWidth < chuteWidthThresh;
      const attempts = isChute ? 3 : 2;
      const acceptProb = isChute ? 0.56 : 0.30;

      for (let a = 0; a < attempts; a++) {
        if (stoneRand() > acceptProb) continue;
        const nx = -s.ty;
        const ny = s.tx;
        const lateralMax = Math.max(0.4, s.halfWidth - 0.85);
        const lat = (stoneRand() * 2 - 1) * lateralMax;
        const along = (stoneRand() - 0.5) * 1.4;
        const bx = s.x + nx * lat + s.tx * along;
        const bz = s.y + ny * lat + s.ty * along;
        if (Math.abs(bx) > extent || Math.abs(bz) > extent) continue;
        if (Math.hypot(bx - fordPoint.x, bz - fordPoint.y) < 5.6) continue;
        if (sampleHeightAt(bx, bz) >= -0.25) continue;
        if (hitsExtra(bx, bz, 0.8)) continue;

        const sizeRoll = stoneRand();
        const radius =
          sizeRoll < 0.35
            ? 0.55 + stoneRand() * 0.28
            : sizeRoll < 0.78
              ? 0.84 + stoneRand() * 0.30
              : 1.15 + stoneRand() * 0.32;
        const height = radius * (0.72 + stoneRand() * 0.38);

        let overlaps = false;
        for (let j = 0; j < riverBoulders.length; j++) {
          const other = riverBoulders[j];
          if (Math.hypot(bx - other.x, bz - other.z) < radius + other.radius + 1.4) {
            overlaps = true;
            break;
          }
        }
        if (overlaps) continue;

        riverBoulders.push({ x: bx, z: bz, radius, height, rotY: stoneRand() * Math.PI * 2 });
      }
    }

    const tryPushBankStone = (
      sx: number,
      sz: number,
      radius: number,
      height: number,
      allowFordEdge = false,
    ): boolean => {
      if (Math.abs(sx) > extent || Math.abs(sz) > extent) return false;
      const h = sampleHeightAt(sx, sz);
      if (h < -0.18 || h > 0.28) return false;
      const pm = samplePathAt(sx, sz);
      const nearFord = Math.hypot(sx - fordPoint.x, sz - fordPoint.y) < 5.6;
      if (nearFord && pm > (allowFordEdge ? 0.48 : 0.28)) return false;
      if (!nearFord && pm > 0.55) return false;
      if (hitsExtra(sx, sz, 0.4)) return false;

      for (let j = 0; j < bankStones.length; j++) {
        const o = bankStones[j];
        if (Math.hypot(sx - o.x, sz - o.z) < (radius + o.radius) * 0.78) return false;
      }
      for (let j = 0; j < riverBoulders.length; j++) {
        const b = riverBoulders[j];
        if (Math.hypot(sx - b.x, sz - b.z) < radius + b.radius + 0.45) return false;
      }
      bankStones.push({ x: sx, z: sz, radius, height, rotY: stoneRand() * Math.PI * 2 });
      return true;
    };

    for (let i = 4; i < river.length - 4; i += 3) {
      const s = river[i];
      if (Math.abs(s.x) > halfWid + 6.0 || Math.abs(s.y) > extent) continue;
      const nx = -s.ty;
      const ny = s.tx;

      for (const side of [-1, 1] as const) {
        const outerFactor = clamp(side * s.curvature, -1, 1);
        const nearFord = Math.hypot(s.x - fordPoint.x, s.y - fordPoint.y) < 7.5;
        const clusterProb = nearFord ? 0.68 : outerFactor > 0.12 ? 0.52 : 0.26;
        if (stoneRand() > clusterProb) continue;

        const baseOff = side * (s.halfWidth + (stoneRand() - 0.35) * 1.15);
        const anchorX = s.x + nx * baseOff;
        const anchorZ = s.y + ny * baseOff;
        const clusterSize = nearFord ? 3 : outerFactor > 0.15 ? 2 + Math.floor(stoneRand() * 3) : 1 + Math.floor(stoneRand() * 2);

        for (let c = 0; c < clusterSize; c++) {
          const ang = stoneRand() * Math.PI * 2;
          const spread = c === 0 ? 0 : 0.38 + stoneRand() * 1.25;
          const cx = anchorX + Math.cos(ang) * spread;
          const cz = anchorZ + Math.sin(ang) * spread;
          const r =
            c === 0 && outerFactor > 0.12
              ? 0.44 + stoneRand() * 0.34
              : 0.22 + stoneRand() * 0.32;
          tryPushBankStone(cx, cz, r, r * (0.58 + stoneRand() * 0.42), nearFord);
        }
      }
    }

    const fordRiver = queryCrossRiver(fordPoint.x, fordPoint.y, river, worldSize);
    for (const bankSide of [-1, 1] as const) {
      for (const trailSide of [-1, 1] as const) {
        const fx = fordPoint.x + trailSide * 2.35 + (stoneRand() - 0.5) * 0.5;
        const fz = fordPoint.y + bankSide * (fordRiver.halfWidth * 0.72) + trailSide * 1.1;
        tryPushBankStone(fx, fz, 0.38 + stoneRand() * 0.2, 0.2 + stoneRand() * 0.12, true);
      }
    }
  }

  // 9B. Natural rocky cliff-shoulder outcrops + hillside outcrops + 2D boundary colliders.
  const hillOutcrops: StonePlacement[] = [];
  const boundaryColliders: BoundaryCollider[] = [];
  const outcropRand = createMulberry32(config.seed ^ 0x243f6a88);

  // Place continuous natural cliff-shoulder colliders and rocky outcrop clusters along E/W/N/S rims.
  const minBoundY = spawn.y - 8.2;
  const maxBoundY = bossArena.z + bossArena.radius + 3.8;

  for (let wy = minBoundY; wy <= maxBoundY; wy += 2.35) {
    const cW = evalCorridorHalfW(wy);
    for (const side of [-1, 1] as const) {
      const bx = side * (cW + 0.8);
      // Leave river channel visually open while still blocking player from walking off-map.
      boundaryColliders.push({ x: bx, y: wy, radius: 1.65 });

      // Dense rocky ledges crowning the east/west cliff shoulders.
      if (outcropRand() < 0.72) {
        const ox = side * (cW + 1.6 + outcropRand() * 3.8);
        const oz = wy + (outcropRand() - 0.5) * 1.8;
        if (Math.abs(ox) < extent && Math.abs(oz) < extent && sampleHeightAt(ox, oz) > 0.35) {
          const r = 1.05 + outcropRand() * 1.15;
          const h = 0.85 + outcropRand() * 1.05;
          hillOutcrops.push({
            x: ox,
            z: oz,
            radius: r,
            height: h,
            rotY: (side > 0 ? Math.PI : 0) + (outcropRand() - 0.5) * 0.7,
          });
        }
      }
    }
  }

  // South and north valley boundary caps (behind spawn and behind north boss arena).
  const southCapW = evalCorridorHalfW(minBoundY) + 1.0;
  for (let wx = -southCapW; wx <= southCapW; wx += 2.4) {
    boundaryColliders.push({ x: wx, y: minBoundY, radius: 1.65 });
    if (outcropRand() < 0.65) {
      hillOutcrops.push({
        x: wx + (outcropRand() - 0.5) * 1.2,
        z: minBoundY - 1.5 - outcropRand() * 2.4,
        radius: 1.0 + outcropRand() * 1.0,
        height: 0.8 + outcropRand() * 0.9,
        rotY: outcropRand() * Math.PI * 2,
      });
    }
  }
  const northCapW = evalCorridorHalfW(maxBoundY) + 1.0;
  for (let wx = -northCapW; wx <= northCapW; wx += 2.4) {
    boundaryColliders.push({ x: wx, y: maxBoundY, radius: 1.65 });
    if (outcropRand() < 0.65) {
      hillOutcrops.push({
        x: wx + (outcropRand() - 0.5) * 1.2,
        z: maxBoundY + 1.5 + outcropRand() * 2.4,
        radius: 1.0 + outcropRand() * 1.0,
        height: 0.8 + outcropRand() * 0.9,
        rotY: outcropRand() * Math.PI * 2,
      });
    }
  }

  // Interior hillside rock outcrops where slope > 11 deg.
  const slopeThreshold = Math.tan((11 * Math.PI) / 180);
  const scanStep = 2.8;
  for (let wy = minBoundY + 3; wy <= maxBoundY - 3; wy += scanStep) {
    const cW = evalCorridorHalfW(wy);
    for (let wx = -cW + 1.5; wx <= cW - 1.5; wx += scanStep) {
      const cx = wx + (outcropRand() - 0.5) * scanStep * 0.8;
      const cz = wy + (outcropRand() - 0.5) * scanStep * 0.8;
      if (Math.abs(cx) > extent || Math.abs(cz) > extent) continue;
      if (sampleHeightAt(cx, cz) <= 0.65) continue;
      const grad = sampleSlopeGrad(cx, cz);
      if (grad.mag <= slopeThreshold) continue;
      if (samplePathAt(cx, cz) > 0.14) continue;
      if (hitsRuinPad(cx, cz, 2.2)) continue;
      if (Math.hypot(cx - spawn.x, cz - spawn.y) < 7.5) continue;
      if (Math.hypot(cx - bossArena.x, cz - bossArena.z) < bossArena.radius + 2.0) continue;
      if (hitsExtra(cx, cz, 1.4)) continue;

      let hitsSkirmish = false;
      for (let s = 0; s < skirmishNodes.length; s++) {
        if (Math.hypot(cx - skirmishNodes[s].x, cz - skirmishNodes[s].z) < skirmishNodes[s].radius + 1.2) {
          hitsSkirmish = true;
          break;
        }
      }
      if (hitsSkirmish) continue;

      const steepBoost = smoothstep(slopeThreshold, slopeThreshold * 1.65, grad.mag);
      if (outcropRand() > 0.28 + steepBoost * 0.42) continue;

      const radius = 0.78 + outcropRand() * 0.78;
      const height = 0.52 + outcropRand() * 0.68;

      let overlaps = false;
      for (let j = 0; j < hillOutcrops.length; j++) {
        const o = hillOutcrops[j];
        if (Math.hypot(cx - o.x, cz - o.z) < radius + o.radius + 2.4) {
          overlaps = true;
          break;
        }
      }
      if (overlaps) continue;

      hillOutcrops.push({
        x: cx,
        z: cz,
        radius,
        height,
        rotY: Math.atan2(grad.dx, grad.dy) + (outcropRand() - 0.5) * 0.55,
      });
    }
  }

  // 9C. Trailside weathered columns along the lower/mid valley trails (strictly south of bossRunUp;
  //     each biome's bespoke run-up & boss arena stonework is built in RuinsAndRocks.ts).
  const roadPillars: RoadPillarPlacement[] = [];
  const pillarRand = createMulberry32(config.seed ^ 0x85ebca6b);

  if (!isSolemnApproach) {
    const pillarDensityHigh = def.ruinKitWeights.pillars >= 0.45;
    const minPillarSpacing = pillarDensityHigh ? 5.0 : 7.6;

    const tryPushRoadPillar = (
      px: number,
      pz: number,
      minSpacing: number,
      forceStanding = false,
    ): boolean => {
      if (Math.abs(px) > extent || Math.abs(pz) > extent) return false;
      // Keep random trailside pillars strictly south of the dedicated pre-boss run-up & arena.
      if (pz >= approachStartY - 2.2) return false;
      if (sampleHeightAt(px, pz) < 0.35) return false;
      const pm = samplePathAt(px, pz);
      if (pm < 0.12 || pm > 0.46) return false;
      if (hitsRuinPad(px, pz, 1.8)) return false;
      if (Math.hypot(px - spawn.x, pz - spawn.y) < 5.8) return false;
      if (Math.hypot(px - bossArena.x, pz - bossArena.z) < bossArena.radius + 2.5) return false;
      if (hitsExtra(px, pz, 1.2)) return false;

      for (let j = 0; j < roadPillars.length; j++) {
        if (Math.hypot(px - roadPillars[j].x, pz - roadPillars[j].z) < minSpacing) return false;
      }
      for (let j = 0; j < hillOutcrops.length; j++) {
        if (Math.hypot(px - hillOutcrops[j].x, pz - hillOutcrops[j].z) < hillOutcrops[j].radius + 1.1) {
          return false;
        }
      }

      const fallen = forceStanding ? false : pillarRand() < (pillarDensityHigh ? 0.36 : 0.32);
      roadPillars.push({
        x: px,
        z: pz,
        rotY: pillarRand() * Math.PI * 2,
        brokenHeight: fallen ? 1.6 + pillarRand() * 0.95 : 1.25 + pillarRand() * 1.85,
        fallen,
      });
      return true;
    };

    // Flanking waystones at the river ford approaches (Level 1).
    if (river) {
      const fordRiver = queryCrossRiver(fordPoint.x, fordPoint.y, river, worldSize);
      for (const side of [-1, 1] as const) {
        const approachZ = fordPoint.y + side * (fordRiver.halfWidth + 3.2);
        const approachX = fordPoint.x + (side > 0 ? 2.4 : -2.4);
        for (let attempt = 0; attempt < 12; attempt++) {
          const a = pillarRand() * Math.PI * 2;
          const dist = 0.6 + pillarRand() * 1.8;
          if (tryPushRoadPillar(approachX + Math.cos(a) * dist, approachZ + Math.sin(a) * dist, 5.2, true)) {
            break;
          }
        }
      }
    }

    const trailLists = spurPts.length > 1 ? [mainTrailPts, spurPts] : [mainTrailPts];
    for (let tIdx = 0; tIdx < trailLists.length; tIdx++) {
      const poly = trailLists[tIdx];
      const step = pillarDensityHigh ? 1 : 2;
      for (let i = 2; i < poly.length - 2; i += step) {
        const [ax, ay] = poly[i - 1];
        const [bx, by] = poly[i];
        const dx = bx - ax;
        const dy = by - ay;
        const len = Math.hypot(dx, dy);
        if (len < 0.01) continue;
        const sx = -dy / len;
        const sy = dx / len;
        const sides = pillarDensityHigh ? ([-1, 1] as const) : ([(i + tIdx) % 4 === 0 ? 1 : -1] as const);

        for (const side of sides) {
          for (let off = 0; off < 3; off++) {
            const shoulderDist = pathHalfW * (0.95 + off * 0.22);
            const cx = bx + sx * side * shoulderDist + (pillarRand() - 0.5) * 0.55;
            const cz = by + sy * side * shoulderDist + (pillarRand() - 0.5) * 0.55;
            if (tryPushRoadPillar(cx, cz, minPillarSpacing)) break;
          }
        }
      }
    }
  }

  // 10. Ecological Poisson-disc tree placement (respects blightTreeRatio, cliff walls, and all clearings).
  const treeExclusions: ExtraExclusionZone[] = [...extraExclusions];
  for (let i = 0; i < hillOutcrops.length; i++) {
    treeExclusions.push({ x: hillOutcrops[i].x, y: hillOutcrops[i].z, radius: hillOutcrops[i].radius + 1.0 });
  }
  for (let i = 0; i < roadPillars.length; i++) {
    treeExclusions.push({ x: roadPillars[i].x, y: roadPillars[i].z, radius: 1.5 });
  }

  const trees = generateValleyTrees({
    levelIndex: def.index,
    config,
    blightTreeRatio: f.blightTreeRatio,
    resolution,
    worldSize,
    valleyHalfLen: halfLen,
    valleyHalfWid: halfWid,
    heightMap,
    terrainData,
    groveNoise,
    spawn,
    bossArena,
    bossRunUp,
    skirmishNodes,
    dungeonEntrance,
    ruinPads,
    extraExclusions: treeExclusions,
    evalCorridorHalfW,
  });

  // 10B. Level 2 (The Ashen Orchard): Deadwood Tunnel leaning gnarled blight trees +
  //      Blight Amphitheater perimeter ring of 10 oversized charred blight trunks.
  if (t.bossRunUpStyle === 'deadwood_tunnel') {
    const deadwoodRand = createMulberry32(config.seed ^ 0x6b9d3123);
    // Dense leaning gnarled blight trees flanking both sides of the 28u Deadwood Tunnel.
    for (let z = approachStartY + 1.5; z <= approachEndY - 1.5; z += 3.2) {
      const progress = (z - approachStartY) / Math.max(1, approachEndY - approachStartY);
      // Narrowing dark track: trees crowd slightly closer as the tunnel deepens.
      const corridorHalf = 4.4 - progress * 0.85;
      for (const side of [-1, 1] as const) {
        const tx = side * (corridorHalf + deadwoodRand() * 1.35);
        const tz = z + (deadwoodRand() - 0.5) * 1.2;
        trees.push({
          kind: 'wilted',
          worldX: tx,
          worldY: tz,
          scale: 1.15 + deadwoodRand() * 0.42,
          // Angle trunks inward over the track (+Z lean bends -X right / +X left).
          leanZ: side * (0.24 + deadwoodRand() * 0.16),
          leanX: (deadwoodRand() - 0.5) * 0.12,
        });
      }
    }

    // 10 oversized charred blight tree trunks ringing the wide oval Blight Amphitheater
    // (leaving the south entrance and north portal breach cleanly open).
    const ampCount = 10;
    for (let i = 0; i < ampCount; i++) {
      const frac = i / (ampCount - 1);
      // Sweep around East -> North-East, skip North breach, then North-West -> West.
      const ang =
        i < 5
          ? -Math.PI * 0.34 + (i / 4) * (Math.PI * 0.72)
          : Math.PI * 0.62 + ((i - 5) / 4) * (Math.PI * 0.72);
      const rx = bossArena.radius + 1.8 + (deadwoodRand() - 0.5) * 0.9;
      const rz = bossArena.radius + 1.2 + (deadwoodRand() - 0.5) * 0.9;
      const tx = bossArena.x + Math.cos(ang) * rx;
      const tz = bossArena.z + Math.sin(ang) * rz;
      trees.push({
        kind: 'wilted',
        worldX: tx,
        worldY: tz,
        scale: 1.55 + deadwoodRand() * 0.38,
        // Gentle inward lean framing the amphitheater bowl.
        leanZ: Math.cos(ang) * (0.14 + frac * 0.04),
        leanX: Math.sin(ang) * 0.10,
      });
    }
  }

  return {
    levelId: def.id,
    config,
    resolution,
    worldSize,
    valleyLength,
    valleyWidth,
    hasRiver: t.hasRiver,
    flowerDensity: f.flowerDensity,
    heightMap,
    terrainData,
    spawn,
    fordPoint,
    skirmishNodes,
    dungeonEntrance,
    bossArena,
    bossRunUp,
    portalPos,
    boundaryColliders,
    ruinPads,
    trees,
    bankStones,
    riverBoulders,
    hillOutcrops,
    roadPillars,
  };
}

/**
 * Backwards-compatible wrapper around `generateGuidedValley` for Level 1 (`act1_hollow`).
 */
export function generateLevel1World(
  configInput: Partial<Level1GenConfig> = DEFAULT_LEVEL1_GEN_CONFIG,
  resolution?: number,
  worldSize?: number,
  extraExclusions: readonly ExtraExclusionZone[] = [],
): GeneratedLevel1World {
  const baseDef = getLevelDefinition('act1_hollow') ?? LEVEL_DEFINITIONS[0];
  const def: LevelDefinition =
    resolution !== undefined || worldSize !== undefined
      ? {
          ...baseDef,
          terrain: {
            ...baseDef.terrain,
            resolution: resolution ?? baseDef.terrain.resolution,
            worldSize: worldSize ?? baseDef.terrain.worldSize,
          },
        }
      : baseDef;
  return generateGuidedValley(def, extraExclusions, configInput);
}

// ---------------------------------------------------------------------------
// Seeded Procedural Off-Map Multi-Room Crypt Generator (centered at x = 260, z = 0)
// ---------------------------------------------------------------------------

export type DungeonArchetype =
  | 'pillared_nave'
  | 'l_catacomb'
  | 'cross_vault'
  | 'split_cloister';

export interface DungeonFloorRect {
  x: number;
  z: number;
  width: number;
  length: number;
  yOffset?: number;
  material?: 'dark' | 'wall' | 'trim';
  rotY?: number;
}

export interface DungeonWallSegment {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  thickness?: number;
  minH?: number;
  maxH?: number;
  buttresses?: boolean;
  buttressSide?: 1 | -1;
  capStartBroken?: boolean;
  capEndBroken?: boolean;
}

export interface DungeonArchPlacement {
  x: number;
  z: number;
  rotY: number;
  openingW: number;
  height: number;
  depth: number;
  sealed?: boolean;
  /** Direction of the dark backing slab relative to arch normal (`-1` south/west, `1` north/east). */
  sealSide?: 1 | -1;
}

export interface DungeonPillarPlacement {
  x: number;
  z: number;
  radius: number;
  height: number;
  intact: boolean;
}

export interface DungeonRubblePlacement {
  x: number;
  z: number;
  count: number;
  spread: number;
}

export interface DungeonTorchSocket {
  x: number;
  /** Gameplay North-South coordinate (`-worldZ` in Three.js). */
  z: number;
  /** Flame height above the y = 0 dungeon floor. */
  y: number;
  /** Y-axis orientation of the iron wall/pillar sconce bracket. */
  rotY: number;
}

export interface DungeonGuardSocket {
  x: number;
  z: number;
  assetId: 'hollow_husk' | 'ash_caster' | 'blight_stalker' | 'colonnade_lancer';
  elite?: boolean;
  maxHp?: number;
  scale?: number;
  damage?: number;
}

export interface DungeonLayout {
  archetype: DungeonArchetype;
  centerX: number;
  centerZ: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  spawnX: number;
  spawnZ: number;
  exitArchX: number;
  exitArchZ: number;
  /** Primary elite guard socket (Room 3 Boon & Lore Sanctum). */
  guardX: number;
  guardZ: number;
  /** Full multi-room guard roster (2-3 guards in Room 2 Main Nave + 1 elite in Room 3). */
  guards: DungeonGuardSocket[];
  loreX: number;
  loreZ: number;
  boonX: number;
  boonZ: number;
  /** Room 4 (Sealed Puzzle Chamber) Dormant Seal Pedestal socket for future alt-ending puzzles. */
  puzzlePedestalPos: { x: number; z: number };
  floors: DungeonFloorRect[];
  walls: DungeonWallSegment[];
  arches: DungeonArchPlacement[];
  pillars: DungeonPillarPlacement[];
  rubble: DungeonRubblePlacement[];
  torches: DungeonTorchSocket[];
}

const DUNGEON_ORIGIN_X = 260;
const DUNGEON_ORIGIN_Z = 0;

/**
 * Deterministic seeded multi-room procedural crypt generator (~80 x 75 units off-map at
 * `x = 260, z = 0`, spanning `x` in `[220..300]` and `z` in `[-40..+35]`) used exclusively
 * by Levels 1 & 2.
 *
 * Generates a grand 7-room interconnected Gothic catacomb with true Souls-like looping
 * architecture and >= 4.8u walkable clear corridors:
 * - Room 1: Entry Antechamber (south exit archway, flanking fluted columns, golden torches)
 * - Room 2: Grand Catacomb Nave (central 4-way crossroads, pillared nave or cross-vault, 3 guards)
 * - Room 3: Wing A Ossuary Hall (recessed south chapel Lore Echo waystone + 2 guards)
 * - Room 4: Wing A Grand Boon Sanctum (stepped dais Boon Altar, Elite Warden + acolyte, loops to Room 5)
 * - Room 5: North Reliquary Crossing (links Room 2, Room 4, and Room 7 + sealed North Vault + 2 guards)
 * - Room 6: Wing B Conduit Vestibule (pillared sentinel gallery + 2 vigilant guards)
 * - Room 7: Wing B Grand Octagonal Seal Chamber (massive 20.6 x 22.0 octagonal 5-pillar trial arena)
 * Emits 22 wall/pillar-mounted iron torch sconces for nearest-4 dynamic PointLight pooling.
 */
export function generateDungeonLayout(seed: number, levelIndex: number): DungeonLayout {
  const mixedSeed = ((seed >>> 0) ^ Math.imul((levelIndex + 1) >>> 0, 0x9e3779b1)) >>> 0;
  const rand = createMulberry32(mixedSeed);
  // Seeded architectural style + handedness flip: every run varies both nave architecture & wing side.
  const archetype: DungeonArchetype =
    ((levelIndex + ((mixedSeed >>> 3) & 1)) & 1) === 1 ? 'pillared_nave' : 'cross_vault';
  const cx = DUNGEON_ORIGIN_X;
  const cy = DUNGEON_ORIGIN_Z;

  // Deterministic handedness flip: mirrors Wing A (Ossuary & Boon Sanctum) vs Wing B (Vestibule & Seal Chamber).
  const wingA: 1 | -1 = (levelIndex + (mixedSeed & 1)) % 2 === 0 ? 1 : -1;
  const wingB: 1 | -1 = wingA === 1 ? -1 : 1;
  const ax = (lx: number): number => cx + wingA * lx;
  const bx = (lx: number): number => cx + wingB * lx;

  const floors: DungeonFloorRect[] = [];
  const walls: DungeonWallSegment[] = [];
  const arches: DungeonArchPlacement[] = [];
  const pillars: DungeonPillarPlacement[] = [];
  const rubble: DungeonRubblePlacement[] = [];
  const torches: DungeonTorchSocket[] = [];
  const guards: DungeonGuardSocket[] = [];

  // -------------------------------------------------------------------------
  // 1. FLOOR SLABS, STONE RUNNERS & RAISED DAISES ACROSS ALL 7 ROOMS
  // -------------------------------------------------------------------------
  floors.push(
    // Room 1: Entry Antechamber (17 x 16, z: -40..-24) + central stone runner
    { x: cx, z: cy - 32.0, width: 17.6, length: 16.6, yOffset: 0.08, material: 'dark' },
    { x: cx, z: cy - 31.8, width: 4.4, length: 14.2, yOffset: 0.20, material: 'wall' },
    // South Corridor (Room 1 <-> Room 2, z: -24..-16)
    { x: cx, z: cy - 20.0, width: 7.4, length: 8.6, yOffset: 0.08, material: 'dark' },
    { x: cx, z: cy - 20.0, width: 4.2, length: 8.0, yOffset: 0.20, material: 'wall' },

    // Room 2: Grand Catacomb Nave (26 x 28, z: -16..+12) + N-S / E-W ceremonial runners
    { x: cx, z: cy - 2.0, width: 26.6, length: 28.6, yOffset: 0.08, material: 'dark' },
    { x: cx, z: cy - 2.0, width: 5.4, length: 25.4, yOffset: 0.20, material: 'wall' },
    { x: cx, z: cy - 2.0, width: 24.4, length: 4.8, yOffset: 0.21, material: 'wall' },

    // North Corridor (Room 2 <-> Room 5, z: +12..+18)
    { x: cx, z: cy + 15.0, width: 7.4, length: 6.8, yOffset: 0.08, material: 'dark' },
    { x: cx, z: cy + 15.0, width: 4.2, length: 6.4, yOffset: 0.20, material: 'wall' },

    // Room 5: North Reliquary Crossing (26 x 17, z: +18..+35) + vault crossing runners & trim dais
    { x: cx, z: cy + 26.5, width: 26.6, length: 17.6, yOffset: 0.08, material: 'dark' },
    { x: cx, z: cy + 23.0, width: 24.4, length: 4.6, yOffset: 0.20, material: 'wall' },
    { x: cx, z: cy + 26.8, width: 4.8, length: 14.4, yOffset: 0.21, material: 'wall' },
    { x: cx, z: cy + 31.4, width: 7.2, length: 4.6, yOffset: 0.24, material: 'trim' },

    // Wing A Lower Corridor (Room 2 <-> Room 3, lx: 13..18, z: -5.2..+1.2)
    { x: ax(15.5), z: cy - 2.0, width: 5.8, length: 7.0, yOffset: 0.08, material: 'dark' },
    { x: ax(15.5), z: cy - 2.0, width: 5.2, length: 4.0, yOffset: 0.20, material: 'wall' },

    // Room 3: Wing A Ossuary Hall (16 x 20, lx: 18..34, z: -14..+6) + south chapel Lore dais
    { x: ax(26.0), z: cy - 4.0, width: 16.6, length: 20.6, yOffset: 0.08, material: 'dark' },
    { x: ax(26.2), z: cy - 2.0, width: 4.2, length: 15.4, yOffset: 0.20, material: 'wall' },
    { x: ax(23.5), z: cy - 2.0, width: 9.6, length: 4.2, yOffset: 0.20, material: 'wall' },
    { x: ax(30.5), z: cy - 9.5, width: 5.0, length: 5.0, yOffset: 0.23, material: 'trim' },

    // Wing A North Corridor (Room 3 <-> Room 4, lx: 22.9..29.5, z: +6..+13)
    { x: ax(26.2), z: cy + 9.5, width: 7.2, length: 7.6, yOffset: 0.08, material: 'dark' },
    { x: ax(26.2), z: cy + 9.5, width: 4.0, length: 7.0, yOffset: 0.20, material: 'wall' },

    // Room 4: Wing A Grand Boon Sanctum (19 x 20, lx: 18..37, z: +13..+33) + stepped altar dais
    { x: ax(27.5), z: cy + 23.0, width: 19.6, length: 20.6, yOffset: 0.08, material: 'dark' },
    { x: ax(27.5), z: cy + 21.8, width: 4.6, length: 16.4, yOffset: 0.20, material: 'wall' },
    { x: ax(23.2), z: cy + 23.0, width: 9.8, length: 4.2, yOffset: 0.20, material: 'wall' },
    { x: ax(27.5), z: cy + 28.5, width: 10.0, length: 6.8, yOffset: 0.21, material: 'wall' },
    { x: ax(27.5), z: cy + 28.5, width: 7.8, length: 5.2, yOffset: 0.26, material: 'trim' },

    // Upper Wing A Loop Bridge (Room 4 <-> Room 5, lx: 13..18, z: +19.8..+26.2)
    { x: ax(15.5), z: cy + 23.0, width: 5.8, length: 7.0, yOffset: 0.08, material: 'dark' },
    { x: ax(15.5), z: cy + 23.0, width: 5.2, length: 4.0, yOffset: 0.20, material: 'wall' },

    // Wing B Lower Corridor (Room 2 <-> Room 6, lx: 13..18, z: -5.2..+1.2)
    { x: bx(15.5), z: cy - 2.0, width: 5.8, length: 7.0, yOffset: 0.08, material: 'dark' },
    { x: bx(15.5), z: cy - 2.0, width: 5.2, length: 4.0, yOffset: 0.20, material: 'wall' },

    // Room 6: Wing B Conduit Vestibule (15.5 x 20, lx: 18..33.5, z: -14..+6)
    { x: bx(25.75), z: cy - 4.0, width: 16.1, length: 20.6, yOffset: 0.08, material: 'dark' },
    { x: bx(24.0), z: cy - 2.0, width: 10.6, length: 4.2, yOffset: 0.20, material: 'wall' },
    { x: bx(28.0), z: cy - 1.5, width: 4.4, length: 14.4, yOffset: 0.20, material: 'wall' },

    // Wing B Grand Approach Corridor (Room 6 <-> Room 7, lx: 24.6..31.4, z: +6..+12)
    { x: bx(28.0), z: cy + 9.0, width: 7.4, length: 6.8, yOffset: 0.08, material: 'dark' },
    { x: bx(28.0), z: cy + 9.0, width: 4.4, length: 6.4, yOffset: 0.20, material: 'wall' },

    // Upper Wing B Loop Bridge (Room 5 <-> Room 7, lx: 13..17.7, z: +19.8..+26.2)
    { x: bx(15.35), z: cy + 23.0, width: 5.5, length: 7.0, yOffset: 0.08, material: 'dark' },
    { x: bx(15.35), z: cy + 23.0, width: 4.9, length: 4.0, yOffset: 0.20, material: 'wall' },

    // Room 7: Wing B Grand Octagonal Seal Chamber (20.6 x 22.0 octagon centered at bx(28.0), +23.0)
    // Five nested dark base slabs hug the exact octagonal footprint cleanly underneath wall footings.
    { x: bx(28.0), z: cy + 23.0, width: 20.8, length: 7.6, yOffset: 0.08, material: 'dark' },
    { x: bx(28.0), z: cy + 23.0, width: 7.6, length: 22.2, yOffset: 0.08, material: 'dark' },
    { x: bx(28.0), z: cy + 23.0, width: 17.2, length: 11.0, yOffset: 0.08, material: 'dark' },
    { x: bx(28.0), z: cy + 23.0, width: 10.8, length: 18.4, yOffset: 0.08, material: 'dark' },
    { x: bx(28.0), z: cy + 23.0, width: 14.0, length: 14.8, yOffset: 0.08, material: 'dark' },
    // Concentric ritual star inlay + raised central Seal Pedestal trim dais
    { x: bx(28.0), z: cy + 23.0, width: 12.6, length: 12.6, yOffset: 0.19, material: 'wall', rotY: Math.PI * 0.25 },
    { x: bx(28.0), z: cy + 23.0, width: 10.6, length: 10.6, yOffset: 0.20, material: 'wall' },
    { x: bx(28.0), z: cy + 23.0, width: 5.4, length: 5.4, yOffset: 0.25, material: 'trim' },
  );

  // -------------------------------------------------------------------------
  // 2. ROOM 1 — ENTRY ANTECHAMBER + SOUTH CORRIDOR WALLS
  // -------------------------------------------------------------------------
  walls.push(
    // South wall framing sealed exit archway at (cx, -40.0)
    { ax: cx - 8.5, az: cy - 40.0, bx: cx - 2.0, bz: cy - 40.0, buttresses: false },
    { ax: cx + 2.0, az: cy - 40.0, bx: cx + 8.5, bz: cy - 40.0, buttresses: false },
    // West & East antechamber walls (z: -40..-24)
    { ax: cx - 8.5, az: cy - 40.0, bx: cx - 8.5, bz: cy - 24.0, buttresses: true, buttressSide: 1 },
    { ax: cx + 8.5, az: cy - 24.0, bx: cx + 8.5, bz: cy - 40.0, buttresses: true, buttressSide: 1 },
    // North antechamber shoulders framing South Corridor opening (cx ± 3.4)
    { ax: cx - 8.5, az: cy - 24.0, bx: cx - 3.4, bz: cy - 24.0, buttresses: false },
    { ax: cx + 3.4, az: cy - 24.0, bx: cx + 8.5, bz: cy - 24.0, buttresses: false },
    // South Corridor side walls (z: -24..-16, >= 4.9u clear)
    { ax: cx - 3.4, az: cy - 24.0, bx: cx - 3.4, bz: cy - 16.0, buttresses: false },
    { ax: cx + 3.4, az: cy - 16.0, bx: cx + 3.4, bz: cy - 24.0, buttresses: false },
  );

  // -------------------------------------------------------------------------
  // 3. ROOM 2 — GRAND CATACOMB NAVE (4-WAY CENTRAL CROSSROADS)
  // -------------------------------------------------------------------------
  walls.push(
    // South Nave shoulders (cx ± 3.4)
    { ax: cx - 13.0, az: cy - 16.0, bx: cx - 3.4, bz: cy - 16.0, buttresses: false },
    { ax: cx + 3.4, az: cy - 16.0, bx: cx + 13.0, bz: cy - 16.0, buttresses: false },
    // West Nave perimeter (opening at z in [-5.2, +1.2] for West Wing Corridor)
    { ax: cx - 13.0, az: cy - 16.0, bx: cx - 13.0, bz: cy - 5.2, buttresses: true, buttressSide: 1 },
    { ax: cx - 13.0, az: cy + 1.2, bx: cx - 13.0, bz: cy + 12.0, buttresses: true, buttressSide: 1 },
    // East Nave perimeter (opening at z in [-5.2, +1.2] for East Wing Corridor)
    { ax: cx + 13.0, az: cy + 12.0, bx: cx + 13.0, bz: cy + 1.2, buttresses: true, buttressSide: 1 },
    { ax: cx + 13.0, az: cy - 5.2, bx: cx + 13.0, bz: cy - 16.0, buttresses: true, buttressSide: 1 },
    // North Nave shoulders framing North Corridor opening (cx ± 3.4)
    { ax: cx - 13.0, az: cy + 12.0, bx: cx - 3.4, bz: cy + 12.0, buttresses: false },
    { ax: cx + 3.4, az: cy + 12.0, bx: cx + 13.0, bz: cy + 12.0, buttresses: false },
  );

  // Level 2 (Cross Vault) frames the central nave with symmetrical broken ruin partition walls
  // well off the N-S and E-W thoroughfares so all 4 avenues stay wide open.
  if (archetype === 'cross_vault') {
    walls.push(
      {
        ax: cx - 5.4,
        az: cy - 12.0,
        bx: cx - 5.4,
        bz: cy - 7.2,
        thickness: 1.1,
        minH: 2.0,
        maxH: 2.9,
        buttresses: false,
        capStartBroken: true,
        capEndBroken: true,
      },
      {
        ax: cx + 5.4,
        az: cy + 3.2,
        bx: cx + 5.4,
        bz: cy + 8.0,
        thickness: 1.1,
        minH: 2.0,
        maxH: 2.9,
        buttresses: false,
        capStartBroken: true,
        capEndBroken: true,
      },
    );
  }

  // -------------------------------------------------------------------------
  // 4. NORTH CORRIDOR + ROOM 5 — NORTH RELIQUARY CROSSING (LOOP HUB)
  // -------------------------------------------------------------------------
  walls.push(
    // North Corridor side walls (z: +12..+18, >= 4.9u clear)
    { ax: cx - 3.4, az: cy + 12.0, bx: cx - 3.4, bz: cy + 18.0, buttresses: false },
    { ax: cx + 3.4, az: cy + 18.0, bx: cx + 3.4, bz: cy + 12.0, buttresses: false },
    // Room 5 South shoulders (cx ± 3.4)
    { ax: cx - 13.0, az: cy + 18.0, bx: cx - 3.4, bz: cy + 18.0, buttresses: false },
    { ax: cx + 3.4, az: cy + 18.0, bx: cx + 13.0, bz: cy + 18.0, buttresses: false },
    // Room 5 West perimeter (opening at z in [+19.8, +26.2] for West Upper Loop Bridge)
    { ax: cx - 13.0, az: cy + 18.0, bx: cx - 13.0, bz: cy + 19.8, buttresses: false },
    { ax: cx - 13.0, az: cy + 26.2, bx: cx - 13.0, bz: cy + 35.0, buttresses: true, buttressSide: 1 },
    // Room 5 East perimeter (opening at z in [+19.8, +26.2] for East Upper Loop Bridge)
    { ax: cx + 13.0, az: cy + 35.0, bx: cx + 13.0, bz: cy + 26.2, buttresses: true, buttressSide: 1 },
    { ax: cx + 13.0, az: cy + 19.8, bx: cx + 13.0, bz: cy + 18.0, buttresses: false },
    // Room 5 North wall framing monumental Sealed North Vault Arch at (cx, +35.0)
    { ax: cx - 13.0, az: cy + 35.0, bx: cx - 2.1, bz: cy + 35.0, buttresses: true, buttressSide: 1 },
    { ax: cx + 2.1, az: cy + 35.0, bx: cx + 13.0, bz: cy + 35.0, buttresses: true, buttressSide: 1 },
  );

  // -------------------------------------------------------------------------
  // 5. WING A — ROOM 3 (OSSUARY HALL) & ROOM 4 (GRAND BOON SANCTUM) + BRIDGES
  // -------------------------------------------------------------------------
  walls.push(
    // Wing A Lower Corridor walls (lx: 13..18, z = -5.2 and +1.2)
    { ax: ax(13.0), az: cy - 5.2, bx: ax(18.0), bz: cy - 5.2, buttresses: false },
    { ax: ax(13.0), az: cy + 1.2, bx: ax(18.0), bz: cy + 1.2, buttresses: false },

    // Room 3 Inner wall (lx = 18.0, leaves z in [-5.2, +1.2] open)
    { ax: ax(18.0), az: cy - 14.0, bx: ax(18.0), bz: cy - 5.2, buttresses: false },
    { ax: ax(18.0), az: cy + 1.2, bx: ax(18.0), bz: cy + 6.0, buttresses: false },
    // Room 3 South & Outer walls (buttresses projecting inward)
    { ax: ax(18.0), az: cy - 14.0, bx: ax(34.0), bz: cy - 14.0, buttresses: true, buttressSide: -wingA as 1 | -1 },
    { ax: ax(34.0), az: cy - 14.0, bx: ax(34.0), bz: cy + 6.0, buttresses: true, buttressSide: -wingA as 1 | -1 },
    // Room 3 North shoulders framing Wing A North Corridor (lx: 22.9..29.5)
    { ax: ax(18.0), az: cy + 6.0, bx: ax(22.9), bz: cy + 6.0, buttresses: false },
    { ax: ax(29.5), az: cy + 6.0, bx: ax(34.0), bz: cy + 6.0, buttresses: false },

    // Wing A North Corridor walls (lx = 22.9 and 29.5, z: +6..+13, >= 4.9u clear)
    { ax: ax(22.9), az: cy + 6.0, bx: ax(22.9), bz: cy + 13.0, buttresses: false },
    { ax: ax(29.5), az: cy + 6.0, bx: ax(29.5), bz: cy + 13.0, buttresses: false },

    // Room 4 South shoulders (lx: 18..22.9 and 29.5..37)
    { ax: ax(18.0), az: cy + 13.0, bx: ax(22.9), bz: cy + 13.0, buttresses: false },
    { ax: ax(29.5), az: cy + 13.0, bx: ax(37.0), bz: cy + 13.0, buttresses: false },
    // Room 4 Inner wall (lx = 18.0, leaves z in [+19.8, +26.2] open for Upper Wing A Loop Bridge)
    { ax: ax(18.0), az: cy + 13.0, bx: ax(18.0), bz: cy + 19.8, buttresses: false },
    { ax: ax(18.0), az: cy + 26.2, bx: ax(18.0), bz: cy + 33.0, buttresses: false },
    // Room 4 Outer & North Altar Sanctuary walls (sealed arch at ax(27.5), +33.0)
    { ax: ax(37.0), az: cy + 13.0, bx: ax(37.0), bz: cy + 33.0, buttresses: true, buttressSide: -wingA as 1 | -1 },
    { ax: ax(18.0), az: cy + 33.0, bx: ax(25.4), bz: cy + 33.0, buttresses: false },
    { ax: ax(29.6), az: cy + 33.0, bx: ax(37.0), bz: cy + 33.0, buttresses: false },

    // Upper Wing A Loop Bridge walls (Room 4 <-> Room 5, lx: 13..18, z = +19.8 and +26.2)
    { ax: ax(13.0), az: cy + 19.8, bx: ax(18.0), bz: cy + 19.8, buttresses: false },
    { ax: ax(13.0), az: cy + 26.2, bx: ax(18.0), bz: cy + 26.2, buttresses: false },
  );

  // -------------------------------------------------------------------------
  // 6. WING B — ROOM 6 (CONDUIT VESTIBULE) & ROOM 7 (GRAND OCTAGONAL SEAL CHAMBER)
  // -------------------------------------------------------------------------
  walls.push(
    // Wing B Lower Corridor walls (lx: 13..18, z = -5.2 and +1.2)
    { ax: bx(13.0), az: cy - 5.2, bx: bx(18.0), bz: cy - 5.2, buttresses: false },
    { ax: bx(13.0), az: cy + 1.2, bx: bx(18.0), bz: cy + 1.2, buttresses: false },

    // Room 6 Inner wall (lx = 18.0, leaves z in [-5.2, +1.2] open)
    { ax: bx(18.0), az: cy - 14.0, bx: bx(18.0), bz: cy - 5.2, buttresses: false },
    { ax: bx(18.0), az: cy + 1.2, bx: bx(18.0), bz: cy + 6.0, buttresses: false },
    // Room 6 South & Outer walls (lx: 18..33.5, z: -14..+6)
    { ax: bx(18.0), az: cy - 14.0, bx: bx(33.5), bz: cy - 14.0, buttresses: true, buttressSide: -wingB as 1 | -1 },
    { ax: bx(33.5), az: cy - 14.0, bx: bx(33.5), bz: cy + 6.0, buttresses: true, buttressSide: -wingB as 1 | -1 },
    // Room 6 North shoulders framing Wing B Grand Approach Corridor (lx: 24.6..31.4, centered at 28.0)
    { ax: bx(18.0), az: cy + 6.0, bx: bx(24.6), bz: cy + 6.0, buttresses: false },
    { ax: bx(31.4), az: cy + 6.0, bx: bx(33.5), bz: cy + 6.0, buttresses: false },

    // Wing B Grand Approach Corridor walls (lx = 24.6 and 31.4, z: +6..+12, >= 4.9u clear)
    { ax: bx(24.6), az: cy + 6.0, bx: bx(24.6), bz: cy + 12.0, buttresses: false },
    { ax: bx(31.4), az: cy + 6.0, bx: bx(31.4), bz: cy + 12.0, buttresses: false },

    // Upper Wing B Loop Bridge walls (Room 5 <-> Room 7, lx: 13..17.7, z = +19.8 and +26.2, >= 4.9u clear)
    { ax: bx(13.0), az: cy + 19.8, bx: bx(17.7), bz: cy + 19.8, buttresses: false },
    { ax: bx(13.0), az: cy + 26.2, bx: bx(17.7), bz: cy + 26.2, buttresses: false },

    // Room 7 Grand Octagonal Seal Chamber — 6 solid perimeter faces framing the open South & Inner arches
    // South-Outer chamfer -> Outer vertical -> North-Outer chamfer -> North horizontal -> North-Inner chamfer -> South-Inner chamfer
    { ax: bx(31.4), az: cy + 12.0, bx: bx(38.3), bz: cy + 19.5, buttresses: false },
    { ax: bx(38.3), az: cy + 19.5, bx: bx(38.3), bz: cy + 26.5, buttresses: true, buttressSide: -wingB as 1 | -1 },
    { ax: bx(38.3), az: cy + 26.5, bx: bx(31.4), bz: cy + 34.0, buttresses: false },
    { ax: bx(31.4), az: cy + 34.0, bx: bx(24.6), bz: cy + 34.0, buttresses: true, buttressSide: -wingB as 1 | -1 },
    { ax: bx(24.6), az: cy + 34.0, bx: bx(17.7), bz: cy + 26.2, buttresses: false },
    { ax: bx(17.7), az: cy + 19.8, bx: bx(24.6), bz: cy + 12.0, buttresses: false },
  );

  // -------------------------------------------------------------------------
  // 7. GOTHIC ARCHWAYS (SEALED ENDS + WALKABLE INTER-ROOM CORRIDOR PORTALS)
  // -------------------------------------------------------------------------
  arches.push(
    // Sealed Room 1 South Exit Archway
    { x: cx, z: cy - 40.0, rotY: 0, openingW: 2.8, height: 2.9, depth: 1.15, sealed: true, sealSide: -1 },
    // Walkable South Corridor Arches (Room 1 <-> Room 2)
    { x: cx, z: cy - 24.0, rotY: 0, openingW: 5.0, height: 3.1, depth: 1.12, sealed: false },
    { x: cx, z: cy - 16.0, rotY: 0, openingW: 5.0, height: 3.1, depth: 1.12, sealed: false },
    // Walkable North Corridor Arches (Room 2 <-> Room 5) + Sealed North Reliquary Vault Arch
    { x: cx, z: cy + 12.0, rotY: 0, openingW: 5.0, height: 3.1, depth: 1.12, sealed: false },
    { x: cx, z: cy + 18.0, rotY: 0, openingW: 5.0, height: 3.1, depth: 1.12, sealed: false },
    { x: cx, z: cy + 35.0, rotY: 0, openingW: 3.0, height: 3.2, depth: 1.18, sealed: true, sealSide: 1 },
    // Walkable Wing A Lower Corridor Arches (Room 2 <-> Room 3)
    { x: ax(13.0), z: cy - 2.0, rotY: Math.PI * 0.5, openingW: 5.0, height: 3.0, depth: 1.12, sealed: false },
    { x: ax(18.0), z: cy - 2.0, rotY: Math.PI * 0.5, openingW: 5.0, height: 3.0, depth: 1.12, sealed: false },
    // Walkable Wing A North Corridor Arches (Room 3 <-> Room 4)
    { x: ax(26.2), z: cy + 6.0, rotY: 0, openingW: 5.0, height: 3.0, depth: 1.12, sealed: false },
    { x: ax(26.2), z: cy + 13.0, rotY: 0, openingW: 5.0, height: 3.0, depth: 1.12, sealed: false },
    // Walkable Upper Wing A Loop Bridge Arches (Room 4 <-> Room 5) + Sealed Boon Sanctuary Arch
    { x: ax(13.0), z: cy + 23.0, rotY: Math.PI * 0.5, openingW: 5.0, height: 3.0, depth: 1.12, sealed: false },
    { x: ax(18.0), z: cy + 23.0, rotY: Math.PI * 0.5, openingW: 5.0, height: 3.0, depth: 1.12, sealed: false },
    { x: ax(27.5), z: cy + 33.0, rotY: 0, openingW: 3.0, height: 3.2, depth: 1.15, sealed: true, sealSide: 1 },
    // Walkable Wing B Lower Corridor Arches (Room 2 <-> Room 6)
    { x: bx(13.0), z: cy - 2.0, rotY: Math.PI * 0.5, openingW: 5.0, height: 3.0, depth: 1.12, sealed: false },
    { x: bx(18.0), z: cy - 2.0, rotY: Math.PI * 0.5, openingW: 5.0, height: 3.0, depth: 1.12, sealed: false },
    // Walkable Wing B Grand Approach Arches (Room 6 <-> Room 7)
    { x: bx(28.0), z: cy + 6.0, rotY: 0, openingW: 5.0, height: 3.1, depth: 1.12, sealed: false },
    { x: bx(28.0), z: cy + 12.0, rotY: 0, openingW: 5.0, height: 3.15, depth: 1.15, sealed: false },
    // Walkable Upper Wing B Loop Bridge Arches (Room 5 <-> Room 7)
    { x: bx(13.0), z: cy + 23.0, rotY: Math.PI * 0.5, openingW: 5.0, height: 3.0, depth: 1.12, sealed: false },
    { x: bx(17.7), z: cy + 23.0, rotY: Math.PI * 0.5, openingW: 5.0, height: 3.1, depth: 1.12, sealed: false },
  );

  // -------------------------------------------------------------------------
  // 8. FLUTED CRYPT COLONNADES & RUBBLE PILES ACROSS ALL 7 ROOMS
  // -------------------------------------------------------------------------
  // Room 1 twin flanking fluted columns
  pillars.push(
    { x: cx - 5.2, z: cy - 35.2, radius: 0.44, height: 3.85, intact: true },
    { x: cx + 5.2, z: cy - 35.2, radius: 0.44, height: 3.85, intact: true },
    { x: cx - 5.2, z: cy - 28.6, radius: 0.42, height: 2.15 + rand() * 0.8, intact: false },
    { x: cx + 5.2, z: cy - 28.6, radius: 0.42, height: 2.25 + rand() * 0.8, intact: false },
  );

  // Room 2 Grand Catacomb Nave colonnades (framing N-S and E-W avenues without obstruction)
  if (archetype === 'pillared_nave') {
    const naveZ = [-11.0, -6.2, 2.4, 7.2];
    for (let i = 0; i < naveZ.length; i++) {
      for (const sx of [-1, 1] as const) {
        const intact = i === 0 || i === 3 || rand() < 0.72;
        pillars.push({
          x: cx + sx * 6.4,
          z: cy + naveZ[i],
          radius: 0.46,
          height: intact ? 4.15 : 2.4 + rand() * 0.75,
          intact,
        });
      }
    }
  } else {
    for (const sx of [-1, 1] as const) {
      for (const sz of [-10.0, 6.2] as const) {
        pillars.push({ x: cx + sx * 7.2, z: cy + sz, radius: 0.52, height: 4.25, intact: true });
      }
    }
  }

  // Room 5 North Reliquary Crossing columns (framing North Vault while keeping E-W loop wide open)
  pillars.push(
    { x: cx - 7.4, z: cy + 28.4, radius: 0.46, height: 4.0, intact: true },
    { x: cx + 7.4, z: cy + 28.4, radius: 0.46, height: 4.0, intact: true },
    { x: cx - 4.0, z: cy + 31.4, radius: 0.44, height: 3.9, intact: true },
    { x: cx + 4.0, z: cy + 31.4, radius: 0.44, height: 3.9, intact: true },
  );

  // Room 3 Wing A Ossuary Hall flanking columns
  pillars.push(
    { x: ax(23.0), z: cy - 9.6, radius: 0.42, height: 2.3 + rand() * 0.7, intact: false },
    { x: ax(22.2), z: cy + 2.2, radius: 0.44, height: 3.9, intact: true },
    { x: ax(30.2), z: cy + 2.2, radius: 0.42, height: 2.35 + rand() * 0.7, intact: false },
  );

  // Room 4 Wing A Grand Boon Sanctum vaulted columns
  pillars.push(
    { x: ax(22.2), z: cy + 27.5, radius: 0.46, height: 4.1, intact: true },
    { x: ax(32.8), z: cy + 27.5, radius: 0.46, height: 4.1, intact: true },
    { x: ax(22.2), z: cy + 17.5, radius: 0.45, height: 4.0, intact: true },
    { x: ax(32.8), z: cy + 17.5, radius: 0.45, height: 4.0, intact: true },
  );

  // Room 6 Wing B Conduit Vestibule sentinel gallery columns
  pillars.push(
    { x: bx(22.4), z: cy - 8.6, radius: 0.44, height: 3.95, intact: true },
    { x: bx(29.8), z: cy - 8.6, radius: 0.44, height: 3.95, intact: true },
    { x: bx(22.4), z: cy + 2.2, radius: 0.42, height: 2.4 + rand() * 0.7, intact: false },
    { x: bx(29.8), z: cy + 2.2, radius: 0.44, height: 3.95, intact: true },
  );

  // Room 7 Grand Octagonal Seal Chamber — 4 perimeter columns pushed well outside the r=5.0 pentagram
  const sealCenterX = bx(28.0);
  const sealCenterZ = cy + 23.0;
  const octColOffsets: readonly [number, number][] = [
    [-5.6, -5.8],
    [5.6, -5.8],
    [-5.6, 5.8],
    [5.6, 5.8],
  ];
  for (let i = 0; i < octColOffsets.length; i++) {
    pillars.push({
      x: sealCenterX + octColOffsets[i][0],
      z: sealCenterZ + octColOffsets[i][1],
      radius: 0.46,
      height: 4.15,
      intact: true,
    });
  }

  // Atmospheric spilled masonry rubble tucked cleanly into corners (never blocking doors)
  rubble.push(
    { x: cx - 6.8, z: cy - 38.0, count: 4, spread: 1.1 },
    { x: cx + 6.8, z: cy - 25.8, count: 4, spread: 1.0 },
    { x: cx - 10.8, z: cy - 14.0, count: 5, spread: 1.3 },
    { x: cx + 10.8, z: cy - 14.0, count: 4, spread: 1.2 },
    { x: cx - 10.8, z: cy + 10.0, count: 4, spread: 1.2 },
    { x: cx + 10.8, z: cy + 10.0, count: 5, spread: 1.3 },
    { x: cx - 11.0, z: cy + 33.0, count: 5, spread: 1.2 },
    { x: cx + 11.0, z: cy + 33.0, count: 5, spread: 1.2 },
    { x: ax(20.0), z: cy - 12.2, count: 4, spread: 1.0 },
    { x: ax(32.2), z: cy + 4.0, count: 4, spread: 1.0 },
    { x: ax(35.0), z: cy + 15.0, count: 4, spread: 1.1 },
    { x: ax(35.0), z: cy + 31.0, count: 4, spread: 1.1 },
    { x: ax(20.0), z: cy + 31.0, count: 4, spread: 1.0 },
    { x: bx(20.0), z: cy - 12.0, count: 4, spread: 1.1 },
    { x: bx(31.6), z: cy - 12.0, count: 4, spread: 1.0 },
  );
  if (archetype === 'cross_vault') {
    rubble.push(
      { x: cx - 5.6, z: cy - 6.2, count: 3, spread: 0.85 },
      { x: cx + 5.6, z: cy + 2.2, count: 3, spread: 0.85 },
    );
  }

  // -------------------------------------------------------------------------
  // 9. 22 IRON TORCH SCONCES ACROSS ALL 7 ROOMS AT y = 2.6 (NEAREST-4 POOLED)
  // -------------------------------------------------------------------------
  const naveTorchOffX = archetype === 'pillared_nave' ? 5.72 : 6.46;
  const naveTorchSouthZ = archetype === 'pillared_nave' ? -11.0 : -10.0;
  const naveTorchNorthZ = archetype === 'pillared_nave' ? 7.2 : 6.2;

  torches.push(
    // Room 1 Entry Antechamber (2)
    { x: cx - 4.54, z: cy - 35.2, y: 2.6, rotY: 0 },
    { x: cx + 4.54, z: cy - 35.2, y: 2.6, rotY: Math.PI },
    // South Corridor (1)
    { x: cx - 2.65, z: cy - 20.0, y: 2.6, rotY: 0 },
    // Room 2 Grand Catacomb Nave (4 — flush on nave columns or cross-vault piers)
    { x: cx - naveTorchOffX, z: cy + naveTorchSouthZ, y: 2.6, rotY: 0 },
    { x: cx + naveTorchOffX, z: cy + naveTorchSouthZ, y: 2.6, rotY: Math.PI },
    { x: cx - naveTorchOffX, z: cy + naveTorchNorthZ, y: 2.6, rotY: 0 },
    { x: cx + naveTorchOffX, z: cy + naveTorchNorthZ, y: 2.6, rotY: Math.PI },
    // Room 5 North Reliquary Crossing (4 — 2 on reliquary columns + 2 flanking North Vault Arch)
    { x: cx - 6.74, z: cy + 28.4, y: 2.6, rotY: 0 },
    { x: cx + 6.74, z: cy + 28.4, y: 2.6, rotY: Math.PI },
    { x: cx - 3.6, z: cy + 34.25, y: 2.6, rotY: -Math.PI * 0.5 },
    { x: cx + 3.6, z: cy + 34.25, y: 2.6, rotY: -Math.PI * 0.5 },
    // Room 3 Wing A Ossuary Hall (2)
    { x: ax(33.25), z: cy - 9.5, y: 2.6, rotY: wingA > 0 ? Math.PI : 0 },
    { x: ax(22.86), z: cy + 2.2, y: 2.6, rotY: wingA > 0 ? 0 : Math.PI },
    // Room 4 Wing A Grand Boon Sanctum (3)
    { x: ax(22.86), z: cy + 27.5, y: 2.6, rotY: wingA > 0 ? 0 : Math.PI },
    { x: ax(32.14), z: cy + 27.5, y: 2.6, rotY: wingA > 0 ? Math.PI : 0 },
    { x: ax(36.25), z: cy + 20.0, y: 2.6, rotY: wingA > 0 ? Math.PI : 0 },
    // Room 6 Wing B Conduit Vestibule (2)
    { x: bx(23.06), z: cy - 8.6, y: 2.6, rotY: wingB > 0 ? 0 : Math.PI },
    { x: bx(32.75), z: cy - 2.0, y: 2.6, rotY: wingB > 0 ? Math.PI : 0 },
  );
  // Room 7 Grand Octagonal Seal Chamber (4 — mounted on perimeter columns aiming at Seal Pedestal)
  for (let i = 0; i < octColOffsets.length; i++) {
    const colX = sealCenterX + octColOffsets[i][0];
    const colZ = sealCenterZ + octColOffsets[i][1];
    const dx = sealCenterX - colX;
    const dz = sealCenterZ - colZ;
    const len = Math.hypot(dx, dz) || 1;
    const nx = dx / len;
    const nz = dz / len;
    torches.push({
      x: colX + nx * 0.66,
      z: colZ + nz * 0.66,
      y: 2.6,
      rotY: Math.atan2(nz, nx),
    });
  }

  // -------------------------------------------------------------------------
  // 10. MULTI-ROOM GUARD ROSTER ACROSS ROOMS 2, 3, 4, 5 & 6 (11 TOTAL, RUN-SEEDED)
  // -------------------------------------------------------------------------
  const isL1 = levelIndex === 1;
  const gOff = (amp: number): number => (rand() - 0.5) * 2 * amp;
  const guardFlip: 1 | -1 = rand() < 0.5 ? 1 : -1;
  const guardX = ax(27.0 + gOff(0.8));
  const guardZ = cy + 21.5 + gOff(0.8);

  guards.push(
    // Room 2 Grand Catacomb Nave (3 — mirrored/jittered per run)
    {
      x: cx - 3.6 * guardFlip + gOff(0.7),
      z: cy - 7.8 + gOff(1.0),
      assetId: isL1 ? 'hollow_husk' : 'blight_stalker',
    },
    {
      x: cx + 3.8 * guardFlip + gOff(0.7),
      z: cy - 1.6 + gOff(1.2),
      assetId: rand() < 0.35 && !isL1 ? 'blight_stalker' : 'hollow_husk',
    },
    {
      x: cx - 2.6 * guardFlip + gOff(0.8),
      z: cy + 6.4 + gOff(0.9),
      assetId: 'ash_caster',
    },
    // Room 3 Wing A Ossuary Hall (2)
    {
      x: ax(24.2 + gOff(1.1)),
      z: cy - 2.2 + gOff(1.2),
      assetId: isL1 ? 'hollow_husk' : 'blight_stalker',
    },
    {
      x: ax(28.0 + gOff(1.0)),
      z: cy - 6.5 + gOff(1.0),
      assetId: 'ash_caster',
    },
    // Room 4 Wing A Grand Boon Sanctum (Elite Sanctuary Warden + ranged acolyte)
    {
      x: guardX,
      z: guardZ,
      assetId: isL1 ? 'hollow_husk' : 'colonnade_lancer',
      elite: true,
      maxHp: isL1 ? 155 : 185,
      scale: 1.26,
      damage: isL1 ? 20 : 23,
    },
    {
      x: ax(31.8 + gOff(0.9)),
      z: cy + 23.2 + gOff(1.1),
      assetId: 'ash_caster',
    },
    // Room 5 North Reliquary Crossing (2)
    {
      x: cx - 2.8 * guardFlip + gOff(0.9),
      z: cy + 24.8 + gOff(1.0),
      assetId: isL1 ? 'hollow_husk' : 'colonnade_lancer',
    },
    {
      x: cx + 3.2 * guardFlip + gOff(0.9),
      z: cy + 27.6 + gOff(0.9),
      assetId: 'ash_caster',
    },
    // Room 6 Wing B Conduit Vestibule (2)
    {
      x: bx(24.2 + gOff(1.0)),
      z: cy - 3.2 + gOff(1.2),
      assetId: isL1 ? 'hollow_husk' : 'blight_stalker',
    },
    {
      x: bx(26.2 + gOff(1.0)),
      z: cy + 1.0 + gOff(1.1),
      assetId: isL1 ? 'ash_caster' : 'colonnade_lancer',
    },
  );

  const puzzlePedestalPos = { x: sealCenterX, z: sealCenterZ };
  const boonX = ax(27.5);
  const boonZ = cy + 28.5;
  const loreX = ax(30.5);
  const loreZ = cy - 9.5;

  return {
    archetype,
    centerX: cx,
    centerZ: cy,
    minX: cx - 40.0,
    maxX: cx + 40.0,
    minZ: cy - 39.5,
    maxZ: cy + 34.5,
    spawnX: cx,
    spawnZ: cy - 35.5,
    exitArchX: cx,
    exitArchZ: cy - 39.2,
    guardX,
    guardZ,
    guards,
    loreX,
    loreZ,
    boonX,
    boonZ,
    puzzlePedestalPos,
    floors,
    walls,
    arches,
    pillars,
    rubble,
    torches,
  };
}
