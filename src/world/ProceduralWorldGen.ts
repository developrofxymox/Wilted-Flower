import type { TreeKind } from '../rendering/ForestLayer';
import {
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

export type RuinPadKind = 'keep' | 'wreck' | 'pillars' | 'arch' | 'dungeon_gate';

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

/** Query signed perpendicular distance from the West→East cross-valley river. */
function queryCrossRiver(
  x: number,
  y: number,
  river: readonly CrossRiverSample[],
  worldSize: number,
): {
  signedDist: number;
  absDist: number;
  halfWidth: number;
  curvature: number;
  centerX: number;
  centerY: number;
} {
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

  const trySegment = (i0: number, i1: number): void => {
    if (i0 < 0 || i1 >= river.length) return;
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
  };

  trySegment(bestIdx - 1, bestIdx);
  trySegment(bestIdx, bestIdx + 1);

  const dx = x - refinedX;
  const dy = y - refinedY;
  // Normal pointing north-ish: (-ty, tx) since tangent points east (+x).
  const signedProj = -dx * refinedTy + dy * refinedTx;
  const absDist = Math.sqrt(refinedDistSq);

  return {
    signedDist: signedProj >= 0 ? absDist : -absDist,
    absDist,
    halfWidth: refinedHalfW,
    curvature: refinedCurv,
    centerX: refinedX,
    centerY: refinedY,
  };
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
    const scale = 0.78 + maturity * 0.70 + (rand() - 0.5) * 0.18;

    const blight = sampleChannel(wx, wy, 1);
    const effectiveBlightProb = clamp(blightTreeRatio + blight * 0.18, 0, 0.92);
    const roll = rand();
    let kind: TreeKind;
    if (roll < effectiveBlightProb) {
      kind = 'wilted';
    } else if (maturity > 0.70 && roll < effectiveBlightProb + (1 - effectiveBlightProb) * 0.24) {
      kind = 'oak';
    } else {
      kind = 'pine';
    }

    placements.push({
      kind,
      worldX: wx,
      worldY: wy,
      scale: clamp(scale, 0.68, 1.65),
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

  // Dedicated 26-32u quiet, enemy-free pre-boss run-up leading straight into the south arena gate.
  const runUpLen = clamp(t.bossRunUpLength, 26, 32);
  const approachEndY = bossArena.z - bossArena.radius;
  const approachStartY = approachEndY - runUpLen;
  const runUpWidth =
    t.bossRunUpStyle === 'sunken_causeway'
      ? 6.2
      : t.bossRunUpStyle === 'deadwood_tunnel'
        ? 5.2
        : t.bossRunUpStyle === 'viaduct_promenade'
          ? 7.6
          : 7.4;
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
  const firstSide = def.index % 2 === 1 ? -1 : 1;
  const maxSafeSkirmishZ = (t.hasRiver ? riverBaseY - 12.0 : approachStartY - 14.5);

  if (t.skirmishCount >= 1) {
    const s1y = Math.min(-valleyLength * 0.24, maxSafeSkirmishZ - 24.0);
    const s1x = firstSide * (lateralAmp * (0.62 + layoutRand() * 0.26));
    skirmishNodes.push({ x: s1x, z: s1y, radius: 7.4, packSize: 3 });
  }
  if (t.skirmishCount >= 2) {
    const s2y = Math.min(-valleyLength * 0.08, maxSafeSkirmishZ);
    const s2x = -firstSide * (lateralAmp * (0.58 + layoutRand() * 0.28));
    skirmishNodes.push({ x: s2x, z: s2y, radius: 7.8, packSize: 3 });
  }

  // 3. Mid-path dungeon spur socket branching laterally to a recessed gothic archway pad.
  //    On Level 5 (The Ascent), tuck Chamber of the First Seed gently off the mid-ascent.
  const dungeonSide = isSolemnApproach ? -1 : firstSide;
  const spurJunctionY = isSolemnApproach
    ? approachStartY + runUpLen * 0.44
    : skirmishNodes.length >= 2
      ? (skirmishNodes[0].z + skirmishNodes[1].z) * 0.5
      : -valleyLength * 0.14;
  const spurJunctionX = isSolemnApproach ? 0 : -dungeonSide * 1.8;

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

  // 6. Generate base rolling hills across the valley floor.
  const totalTexels = resolution * resolution;
  const heightMap = new Float32Array(totalTexels);
  const hillFreq = 1.0 / Math.max(8.0, config.hillWavelength);

  for (let iy = 0; iy < resolution; iy++) {
    const wy = ((iy + 0.5) / resolution) * worldSize - half;
    const row = iy * resolution;
    // Gentle solemn ascent from south to north on Level 5 (and subtle ridge climb on Level 4).
    const southToNorth = smoothstep(-halfLen, halfLen, wy);
    const climbOffset = isSolemnApproach ? southToNorth * 1.15 : def.index === 4 ? southToNorth * 0.65 : 0;

    for (let ix = 0; ix < resolution; ix++) {
      const wx = ((ix + 0.5) / resolution) * worldSize - half;
      const n = hillNoise.fbm2(wx * hillFreq + 12.7, wy * hillFreq - 8.3);
      const shaped = smoothstep(0.12, 0.88, n);
      const hillSpan = Math.max(0.25, config.hillMaxHeight - 0.25);
      heightMap[row + ix] = 0.28 + shaped * hillSpan * (isSolemnApproach ? 0.55 : 1.0) + climbOffset;
    }
  }

  // Enforce gentle walkable slopes across the interior valley floor.
  clampLandSlopes(heightMap, resolution, worldSize, config.maxSlopeDeg);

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

      // Channel A grass override mask: suppress grass crisply on paved stone causeways,
      // promenades, octagonal temple terraces, and the Sun-Dial Sanctum floor inlays.
      let grassOverride = GRASS_OVERRIDE_NEUTRAL;
      const inRunUpY = wy >= approachStartY - 0.8 && wy <= approachEndY + 1.4;
      const absRunUpX = Math.abs(wx - bossRunUp.startX);

      if (t.bossRunUpStyle === 'sunken_causeway') {
        // Level 1: grass-free causeway deck & gate stones; sparse perimeter meadow tufts in courtyard.
        if (inRunUpY && absRunUpX <= 3.15) {
          grassOverride = 0;
        } else if (dBoss < 11.8) {
          grassOverride = 0;
        }
      } else if (t.bossRunUpStyle === 'deadwood_tunnel') {
        // Level 2: clean dark ash-meadow floor in center of Blight Amphitheater for readable brambles.
        if (dBoss < 14.2) {
          grassOverride = 0;
        }
      } else if (t.bossRunUpStyle === 'viaduct_promenade') {
        // Level 4: grass-free elevated viaduct promenade + octagonal limestone temple terrace.
        const adx = Math.abs(wx - bossArena.x);
        const adz = Math.abs(wy - bossArena.z);
        const octDist = Math.max(adx, adz, (adx + adz) * Math.SQRT1_2);
        if ((inRunUpY && absRunUpX <= 4.1) || octDist <= bossArena.radius + 0.5) {
          grassOverride = 0;
        }
      } else if (t.bossRunUpStyle === 'the_ascent') {
        // Level 5: grass-free paved ceremonial avenue + Sun-Dial Sanctum floor; lush flower borders flanking The Ascent.
        if ((inRunUpY && absRunUpX <= 3.7) || dBoss <= bossArena.radius + 0.6) {
          grassOverride = 0;
        } else if (
          wy >= approachStartY + 1.0 &&
          wy <= approachEndY - 1.5 &&
          absRunUpX >= 3.95 &&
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

  const sampleSlopeGrad = (wx: number, wy: number): { dx: number; dy: number; mag: number } => {
    const eps = Math.max(0.5, worldSize / resolution);
    const dx = (sampleHeightAt(wx + eps, wy) - sampleHeightAt(wx - eps, wy)) / (2 * eps);
    const dy = (sampleHeightAt(wx, wy + eps) - sampleHeightAt(wx, wy - eps)) / (2 * eps);
    return { dx, dy, mag: Math.hypot(dx, dy) };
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
  const baseDef = LEVEL_DEFINITIONS[0];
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
// Seeded Procedural Off-Map Mini-Dungeon Generator (centered at x = 240, z = 0)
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
  guardX: number;
  guardZ: number;
  loreX: number;
  loreZ: number;
  boonX: number;
  boonZ: number;
  floors: DungeonFloorRect[];
  walls: DungeonWallSegment[];
  arches: DungeonArchPlacement[];
  pillars: DungeonPillarPlacement[];
  rubble: DungeonRubblePlacement[];
  torches: DungeonTorchSocket[];
}

const DUNGEON_ORIGIN_X = 240;
const DUNGEON_ORIGIN_Z = 0;

const DUNGEON_ARCHETYPES: readonly DungeonArchetype[] = [
  'pillared_nave',
  'l_catacomb',
  'cross_vault',
  'split_cloister',
];

/**
 * Deterministic seeded procedural mini-dungeon layout generator centered at `(240, 0)`.
 * Selects from 4 distinct architectural archetypes (`pillared_nave`, `l_catacomb`,
 * `cross_vault`, `split_cloister`), varying handedness, rubble, and column heights by seed,
 * and emits valid room sockets for entrance/exit, guard, Lore Echo waystone, Boon Altar,
 * and 4 wall/pillar-mounted golden torch sconces.
 */
export function generateDungeonLayout(seed: number, levelIndex: number): DungeonLayout {
  const mixedSeed = ((seed >>> 0) ^ Math.imul((levelIndex + 1) >>> 0, 0x9e3779b1)) >>> 0;
  const rand = createMulberry32(mixedSeed);
  const archetypeIdx = ((Math.max(0, levelIndex - 1) + (seed & 1) + 3) % DUNGEON_ARCHETYPES.length);
  const archetype = DUNGEON_ARCHETYPES[archetypeIdx];
  const cx = DUNGEON_ORIGIN_X;
  const cy = DUNGEON_ORIGIN_Z;
  const sideFlip: 1 | -1 = rand() < 0.5 ? 1 : -1;

  const floors: DungeonFloorRect[] = [];
  const walls: DungeonWallSegment[] = [];
  const arches: DungeonArchPlacement[] = [];
  const pillars: DungeonPillarPlacement[] = [];
  const rubble: DungeonRubblePlacement[] = [];
  const torches: DungeonTorchSocket[] = [];

  if (archetype === 'pillared_nave') {
    // Archetype 1: Pillared Nave — main hall with twin fluted colonnade rows & two recessed side alcoves.
    const halfW = 8.0;
    const halfL = 11.0;
    const alcDepth = 3.6;
    const alcHalfZ = 3.5;

    floors.push(
      { x: cx, z: cy, width: halfW * 2 + 1.2, length: halfL * 2 + 1.2, yOffset: 0.08, material: 'dark' },
      { x: cx - halfW - alcDepth * 0.5, z: cy, width: alcDepth + 0.8, length: alcHalfZ * 2 + 0.8, yOffset: 0.08, material: 'dark' },
      { x: cx + halfW + alcDepth * 0.5, z: cy, width: alcDepth + 0.8, length: alcHalfZ * 2 + 0.8, yOffset: 0.08, material: 'dark' },
      { x: cx, z: cy - 1.0, width: 3.4, length: 14.5, yOffset: 0.22, material: 'wall' },
      { x: cx, z: cy + 6.1, width: 6.8, length: 5.2, yOffset: 0.25, material: 'trim' },
    );

    // West wall + recessed West alcove
    walls.push(
      { ax: cx - halfW, az: cy - halfL, bx: cx - halfW, bz: cy - alcHalfZ, buttresses: true, buttressSide: 1 },
      { ax: cx - halfW, az: cy - alcHalfZ, bx: cx - halfW - alcDepth, bz: cy - alcHalfZ, buttresses: false },
      { ax: cx - halfW - alcDepth, az: cy - alcHalfZ, bx: cx - halfW - alcDepth, bz: cy + alcHalfZ, buttresses: true, buttressSide: 1 },
      { ax: cx - halfW - alcDepth, az: cy + alcHalfZ, bx: cx - halfW, bz: cy + alcHalfZ, buttresses: false },
      { ax: cx - halfW, az: cy + alcHalfZ, bx: cx - halfW, bz: cy + halfL, buttresses: true, buttressSide: 1 },
    );
    // East wall + recessed East alcove
    walls.push(
      { ax: cx + halfW, az: cy + halfL, bx: cx + halfW, bz: cy + alcHalfZ, buttresses: true, buttressSide: 1 },
      { ax: cx + halfW, az: cy + alcHalfZ, bx: cx + halfW + alcDepth, bz: cy + alcHalfZ, buttresses: false },
      { ax: cx + halfW + alcDepth, az: cy + alcHalfZ, bx: cx + halfW + alcDepth, bz: cy - alcHalfZ, buttresses: true, buttressSide: 1 },
      { ax: cx + halfW + alcDepth, az: cy - alcHalfZ, bx: cx + halfW, bz: cy - alcHalfZ, buttresses: false },
      { ax: cx + halfW, az: cy - alcHalfZ, bx: cx + halfW, bz: cy - halfL, buttresses: true, buttressSide: 1 },
    );
    // North & South walls flanking sealed gothic archways
    walls.push(
      { ax: cx - halfW, az: cy + halfL, bx: cx - 2.0, bz: cy + halfL, buttresses: false },
      { ax: cx + 2.0, az: cy + halfL, bx: cx + halfW, bz: cy + halfL, buttresses: false },
      { ax: cx - halfW, az: cy - halfL, bx: cx - 2.0, bz: cy - halfL, buttresses: false },
      { ax: cx + 2.0, az: cy - halfL, bx: cx + halfW, bz: cy - halfL, buttresses: false },
    );

    arches.push(
      { x: cx, z: cy - halfL, rotY: 0, openingW: 2.8, height: 2.75, depth: 1.12, sealed: true, sealSide: -1 },
      { x: cx, z: cy + halfL, rotY: 0, openingW: 2.8, height: 2.85, depth: 1.12, sealed: true, sealSide: 1 },
    );

    // Twin fluted colonnade rows (6 columns total)
    const rowZ = [-5.6, -0.2, 5.0];
    for (let r = 0; r < rowZ.length; r++) {
      for (const sx of [-1, 1] as const) {
        const intact = r !== 1 || rand() < 0.72;
        pillars.push({
          x: cx + sx * 4.2,
          z: cy + rowZ[r],
          radius: 0.44,
          height: intact ? 3.85 : 2.35 + rand() * 0.65,
          intact,
        });
      }
    }

    const loreSide = -sideFlip;
    rubble.push(
      { x: cx + sideFlip * (halfW + alcDepth - 1.0), z: cy + 1.8, count: 4, spread: 1.0 },
      { x: cx + sideFlip * (halfW + alcDepth - 1.0), z: cy - 1.8, count: 3, spread: 0.9 },
    );

    torches.push(
      { x: cx - 3.55, z: cy - 5.6, y: 2.25, rotY: 0 },
      { x: cx + 3.55, z: cy - 5.6, y: 2.25, rotY: Math.PI },
      { x: cx - 3.55, z: cy + 5.0, y: 2.25, rotY: 0 },
      { x: cx + 3.55, z: cy + 5.0, y: 2.25, rotY: Math.PI },
    );

    return {
      archetype,
      centerX: cx,
      centerZ: cy,
      minX: cx - halfW - alcDepth + 0.85,
      maxX: cx + halfW + alcDepth - 0.85,
      minZ: cy - halfL + 0.95,
      maxZ: cy + halfL - 0.95,
      spawnX: cx,
      spawnZ: cy - 7.8,
      exitArchX: cx,
      exitArchZ: cy - 10.4,
      guardX: cx,
      guardZ: cy - 0.8,
      loreX: cx + loreSide * (halfW + alcDepth * 0.5),
      loreZ: cy,
      boonX: cx,
      boonZ: cy + 6.4,
      floors,
      walls,
      arches,
      pillars,
      rubble,
      torches,
    };
  }

  if (archetype === 'l_catacomb') {
    // Archetype 2: L-Shaped Catacomb — entry vestibule turning 90 deg through a gothic arch into a sunken reliquary.
    const turnDir = sideFlip;
    const mx = (lx: number): number => cx + turnDir * lx;
    const vx = mx(-4.5);
    const rx = mx(6.0);

    floors.push(
      { x: vx, z: cy - 4.0, width: 12.2, length: 14.2, yOffset: 0.08, material: 'dark' },
      { x: rx, z: cy + 1.5, width: 11.2, length: 16.2, yOffset: 0.04, material: 'dark' },
      { x: vx, z: cy - 5.2, width: 3.0, length: 9.2, yOffset: 0.20, material: 'wall' },
      { x: rx, z: cy + 5.3, width: 6.4, length: 5.0, yOffset: 0.22, material: 'trim' },
    );

    // Vestibule perimeter
    walls.push(
      { ax: mx(-10.0), az: cy - 10.5, bx: mx(-6.5), bz: cy - 10.5, buttresses: false },
      { ax: mx(-2.5), az: cy - 10.5, bx: mx(1.0), bz: cy - 10.5, buttresses: false },
      { ax: mx(-10.0), az: cy - 10.5, bx: mx(-10.0), bz: cy + 2.5, buttresses: true, buttressSide: turnDir },
      { ax: mx(-10.0), az: cy + 2.5, bx: mx(1.0), bz: cy + 2.5, buttresses: false },
      // Shared spine wall at local x = +1 with open 4.2u turning archway at z in [-3.6, +0.6]
      { ax: mx(1.0), az: cy - 10.5, bx: mx(1.0), bz: cy - 4.0, buttresses: false },
      { ax: mx(1.0), az: cy + 1.0, bx: mx(1.0), bz: cy + 9.0, buttresses: true, buttressSide: turnDir },
    );
    // Sunken Reliquary perimeter
    walls.push(
      { ax: mx(1.0), az: cy - 6.0, bx: mx(11.0), bz: cy - 6.0, buttresses: false },
      { ax: mx(11.0), az: cy - 6.0, bx: mx(11.0), bz: cy + 9.0, buttresses: true, buttressSide: -turnDir as 1 | -1 },
      { ax: mx(1.0), az: cy + 9.0, bx: mx(4.0), bz: cy + 9.0, buttresses: false },
      { ax: mx(8.0), az: cy + 9.0, bx: mx(11.0), bz: cy + 9.0, buttresses: false },
    );

    arches.push(
      { x: vx, z: cy - 10.5, rotY: 0, openingW: 2.8, height: 2.75, depth: 1.12, sealed: true, sealSide: -1 },
      { x: mx(1.0), z: cy - 1.5, rotY: Math.PI * 0.5, openingW: 4.2, height: 2.85, depth: 1.15, sealed: false },
      { x: rx, z: cy + 9.0, rotY: 0, openingW: 2.8, height: 2.85, depth: 1.12, sealed: true, sealSide: 1 },
    );

    pillars.push(
      { x: mx(-7.4), z: cy - 5.6, radius: 0.44, height: 3.7, intact: true },
      { x: mx(-1.6), z: cy - 5.6, radius: 0.44, height: 3.7, intact: true },
      { x: mx(3.2), z: cy + 4.4, radius: 0.45, height: 3.85, intact: true },
      { x: mx(8.8), z: cy + 4.4, radius: 0.45, height: 3.85, intact: true },
    );

    rubble.push(
      { x: mx(-8.6), z: cy + 1.1, count: 4, spread: 1.0 },
      { x: mx(9.4), z: cy - 4.5, count: 5, spread: 1.1 },
    );

    torches.push(
      { x: mx(-2.25), z: cy - 5.6, y: 2.2, rotY: turnDir > 0 ? Math.PI : 0 },
      { x: mx(0.32), z: cy + 1.2, y: 2.25, rotY: turnDir > 0 ? Math.PI : 0 },
      { x: mx(3.85), z: cy + 4.4, y: 2.25, rotY: turnDir > 0 ? 0 : Math.PI },
      { x: mx(8.15), z: cy + 4.4, y: 2.25, rotY: turnDir > 0 ? Math.PI : 0 },
    );

    return {
      archetype,
      centerX: cx,
      centerZ: cy,
      minX: Math.min(mx(-10.0), mx(11.0)) + 0.85,
      maxX: Math.max(mx(-10.0), mx(11.0)) - 0.85,
      minZ: cy - 10.5 + 0.95,
      maxZ: cy + 9.0 - 0.95,
      spawnX: vx,
      spawnZ: cy - 7.3,
      exitArchX: vx,
      exitArchZ: cy - 9.9,
      guardX: rx,
      guardZ: cy - 1.4,
      loreX: mx(-6.2),
      loreZ: cy + 0.2,
      boonX: rx,
      boonZ: cy + 5.6,
      floors,
      walls,
      arches,
      pillars,
      rubble,
      torches,
    };
  }

  if (archetype === 'cross_vault') {
    // Archetype 3: Cross-Vault Crypt — central 4-pier crossing with east/west rubble niches and north altar apse.
    floors.push(
      { x: cx, z: cy, width: 13.0, length: 13.0, yOffset: 0.08, material: 'dark' },
      { x: cx, z: cy - 8.75, width: 9.4, length: 6.5, yOffset: 0.08, material: 'dark' },
      { x: cx, z: cy + 9.25, width: 10.6, length: 7.5, yOffset: 0.08, material: 'dark' },
      { x: cx - 8.6, z: cy, width: 6.2, length: 8.6, yOffset: 0.06, material: 'dark' },
      { x: cx + 8.6, z: cy, width: 6.2, length: 8.6, yOffset: 0.06, material: 'dark' },
      { x: cx, z: cy, width: 5.4, length: 5.4, yOffset: 0.20, material: 'wall' },
      { x: cx, z: cy + 9.0, width: 6.2, length: 4.8, yOffset: 0.24, material: 'trim' },
    );

    // South entry arm + shoulders
    walls.push(
      { ax: cx - 4.2, az: cy - 11.5, bx: cx - 2.0, bz: cy - 11.5, buttresses: false },
      { ax: cx + 2.0, az: cy - 11.5, bx: cx + 4.2, bz: cy - 11.5, buttresses: false },
      { ax: cx - 4.2, az: cy - 11.5, bx: cx - 4.2, bz: cy - 6.0, buttresses: false },
      { ax: cx + 4.2, az: cy - 11.5, bx: cx + 4.2, bz: cy - 6.0, buttresses: false },
      { ax: cx - 6.0, az: cy - 6.0, bx: cx - 4.2, bz: cy - 6.0, buttresses: false },
      { ax: cx + 4.2, az: cy - 6.0, bx: cx + 6.0, bz: cy - 6.0, buttresses: false },
    );
    // West flank + West rubble niche
    walls.push(
      { ax: cx - 6.0, az: cy - 6.0, bx: cx - 6.0, bz: cy - 3.8, buttresses: false },
      { ax: cx - 6.0, az: cy - 3.8, bx: cx - 11.2, bz: cy - 3.8, buttresses: false },
      { ax: cx - 11.2, az: cy - 3.8, bx: cx - 11.2, bz: cy + 3.8, buttresses: true, buttressSide: 1 },
      { ax: cx - 11.2, az: cy + 3.8, bx: cx - 6.0, bz: cy + 3.8, buttresses: false },
      { ax: cx - 6.0, az: cy + 3.8, bx: cx - 6.0, bz: cy + 6.0, buttresses: false },
    );
    // East flank + East rubble niche
    walls.push(
      { ax: cx + 6.0, az: cy + 6.0, bx: cx + 6.0, bz: cy + 3.8, buttresses: false },
      { ax: cx + 6.0, az: cy + 3.8, bx: cx + 11.2, bz: cy + 3.8, buttresses: false },
      { ax: cx + 11.2, az: cy + 3.8, bx: cx + 11.2, bz: cy - 3.8, buttresses: true, buttressSide: 1 },
      { ax: cx + 11.2, az: cy - 3.8, bx: cx + 6.0, bz: cy - 3.8, buttresses: false },
      { ax: cx + 6.0, az: cy - 3.8, bx: cx + 6.0, bz: cy - 6.0, buttresses: false },
    );
    // North apse + shoulders
    walls.push(
      { ax: cx - 6.0, az: cy + 6.0, bx: cx - 4.8, bz: cy + 6.0, buttresses: false },
      { ax: cx + 4.8, az: cy + 6.0, bx: cx + 6.0, bz: cy + 6.0, buttresses: false },
      { ax: cx - 4.8, az: cy + 6.0, bx: cx - 4.8, bz: cy + 12.5, buttresses: true, buttressSide: 1 },
      { ax: cx + 4.8, az: cy + 12.5, bx: cx + 4.8, bz: cy + 6.0, buttresses: true, buttressSide: 1 },
      { ax: cx - 4.8, az: cy + 12.5, bx: cx - 2.0, bz: cy + 12.5, buttresses: false },
      { ax: cx + 2.0, az: cy + 12.5, bx: cx + 4.8, bz: cy + 12.5, buttresses: false },
    );

    arches.push(
      { x: cx, z: cy - 11.5, rotY: 0, openingW: 2.8, height: 2.75, depth: 1.12, sealed: true, sealSide: -1 },
      { x: cx, z: cy + 12.5, rotY: 0, openingW: 2.8, height: 2.85, depth: 1.12, sealed: true, sealSide: 1 },
      { x: cx - 6.0, z: cy, rotY: Math.PI * 0.5, openingW: 3.8, height: 2.7, depth: 1.05, sealed: false },
      { x: cx + 6.0, z: cy, rotY: Math.PI * 0.5, openingW: 3.8, height: 2.7, depth: 1.05, sealed: false },
    );

    // 4 massive vaulted crossing piers
    for (const sx of [-1, 1] as const) {
      for (const sz of [-1, 1] as const) {
        pillars.push({
          x: cx + sx * 3.5,
          z: cy + sz * 3.5,
          radius: 0.50,
          height: 4.1,
          intact: true,
        });
      }
    }

    const loreSide = -sideFlip;
    rubble.push(
      { x: cx + sideFlip * 9.3, z: cy + 0.4, count: 6, spread: 1.4 },
      { x: cx + loreSide * 9.8, z: cy + 2.4, count: 3, spread: 0.8 },
    );

    torches.push(
      { x: cx - 2.82, z: cy - 2.82, y: 2.3, rotY: Math.PI * 0.25 },
      { x: cx + 2.82, z: cy - 2.82, y: 2.3, rotY: Math.PI * 0.75 },
      { x: cx - 2.82, z: cy + 2.82, y: 2.3, rotY: -Math.PI * 0.25 },
      { x: cx + 2.82, z: cy + 2.82, y: 2.3, rotY: -Math.PI * 0.75 },
    );

    return {
      archetype,
      centerX: cx,
      centerZ: cy,
      minX: cx - 11.2 + 0.85,
      maxX: cx + 11.2 - 0.85,
      minZ: cy - 11.5 + 0.95,
      maxZ: cy + 12.5 - 0.95,
      spawnX: cx,
      spawnZ: cy - 8.4,
      exitArchX: cx,
      exitArchZ: cy - 10.9,
      guardX: cx,
      guardZ: cy,
      loreX: cx + loreSide * 8.4,
      loreZ: cy - 0.3,
      boonX: cx,
      boonZ: cy + 9.2,
      floors,
      walls,
      arches,
      pillars,
      rubble,
      torches,
    };
  }

  // Archetype 4: Split-Hall Cloister — central broken wall divider with two arched flanking corridors converging on the altar.
  const halfW = 9.5;
  const halfL = 11.0;

  floors.push(
    { x: cx, z: cy, width: halfW * 2 + 1.2, length: halfL * 2 + 1.2, yOffset: 0.08, material: 'dark' },
    { x: cx - 5.0, z: cy - 1.0, width: 3.0, length: 12.0, yOffset: 0.20, material: 'wall' },
    { x: cx + 5.0, z: cy - 1.0, width: 3.0, length: 12.0, yOffset: 0.20, material: 'wall' },
    { x: cx, z: cy + 7.2, width: 7.4, length: 5.0, yOffset: 0.24, material: 'trim' },
  );

  // Outer perimeter walls
  walls.push(
    { ax: cx - halfW, az: cy - halfL, bx: cx - halfW, bz: cy + halfL, buttresses: true, buttressSide: 1 },
    { ax: cx + halfW, az: cy + halfL, bx: cx + halfW, bz: cy - halfL, buttresses: true, buttressSide: 1 },
    { ax: cx - halfW, az: cy + halfL, bx: cx - 2.0, bz: cy + halfL, buttresses: false },
    { ax: cx + 2.0, az: cy + halfL, bx: cx + halfW, bz: cy + halfL, buttresses: false },
    { ax: cx - halfW, az: cy - halfL, bx: cx - 2.0, bz: cy - halfL, buttresses: false },
    { ax: cx + 2.0, az: cy - halfL, bx: cx + halfW, bz: cy - halfL, buttresses: false },
    // Central broken stone divider bisecting the middle of the cloister
    {
      ax: cx,
      az: cy - 4.4,
      bx: cx,
      bz: cy + 2.6,
      thickness: 1.25,
      minH: 2.2,
      maxH: 3.25,
      buttresses: false,
      capStartBroken: true,
      capEndBroken: true,
    },
    // Transverse cloister wall stubs framing the two arched flanking corridors at z = -1.0
    { ax: cx - halfW, az: cy - 1.0, bx: cx - 7.1, bz: cy - 1.0, thickness: 1.05, minH: 2.8, maxH: 3.5, buttresses: false },
    { ax: cx - 2.9, az: cy - 1.0, bx: cx - 0.65, bz: cy - 1.0, thickness: 1.05, minH: 2.8, maxH: 3.5, buttresses: false },
    { ax: cx + 0.65, az: cy - 1.0, bx: cx + 2.9, bz: cy - 1.0, thickness: 1.05, minH: 2.8, maxH: 3.5, buttresses: false },
    { ax: cx + 7.1, az: cy - 1.0, bx: cx + halfW, bz: cy - 1.0, thickness: 1.05, minH: 2.8, maxH: 3.5, buttresses: false },
  );

  arches.push(
    { x: cx, z: cy - halfL, rotY: 0, openingW: 2.8, height: 2.75, depth: 1.12, sealed: true, sealSide: -1 },
    { x: cx, z: cy + halfL, rotY: 0, openingW: 2.8, height: 2.85, depth: 1.12, sealed: true, sealSide: 1 },
    { x: cx - 5.0, z: cy - 1.0, rotY: 0, openingW: 3.6, height: 2.7, depth: 1.08, sealed: false },
    { x: cx + 5.0, z: cy - 1.0, rotY: 0, openingW: 3.6, height: 2.7, depth: 1.08, sealed: false },
  );

  pillars.push(
    { x: cx - 5.2, z: cy - 6.8, radius: 0.44, height: 3.75, intact: true },
    { x: cx + 5.2, z: cy - 6.8, radius: 0.44, height: 3.75, intact: true },
    { x: cx - 5.0, z: cy + 6.4, radius: 0.46, height: 3.9, intact: true },
    { x: cx + 5.0, z: cy + 6.4, radius: 0.46, height: 3.9, intact: true },
  );

  rubble.push(
    { x: cx, z: cy - 5.1, count: 4, spread: 1.0 },
    { x: cx, z: cy + 3.2, count: 4, spread: 1.0 },
  );

  const loreSide = -sideFlip;
  torches.push(
    { x: cx - 1.9, z: cy - 1.75, y: 2.2, rotY: -Math.PI * 0.5 },
    { x: cx + 1.9, z: cy - 1.75, y: 2.2, rotY: -Math.PI * 0.5 },
    { x: cx - 4.35, z: cy + 6.4, y: 2.25, rotY: 0 },
    { x: cx + 4.35, z: cy + 6.4, y: 2.25, rotY: Math.PI },
  );

  return {
    archetype,
    centerX: cx,
    centerZ: cy,
    minX: cx - halfW + 0.85,
    maxX: cx + halfW - 0.85,
    minZ: cy - halfL + 0.95,
    maxZ: cy + halfL - 0.95,
    spawnX: cx,
    spawnZ: cy - 8.2,
    exitArchX: cx,
    exitArchZ: cy - 10.4,
    guardX: cx,
    guardZ: cy + 4.8,
    loreX: cx + loreSide * 5.0,
    loreZ: cy + 2.4,
    boonX: cx,
    boonZ: cy + 7.6,
    floors,
    walls,
    arches,
    pillars,
    rubble,
    torches,
  };
}
