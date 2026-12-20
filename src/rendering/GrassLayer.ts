import * as THREE from 'three';
import type { FrameContext, IRenderLayer } from '../core/types';
import { SDF_RANGE, type TerrainGrid } from '../core/TerrainGrid';
import { V2_RENDER_DEFAULTS, type V2RenderConfig } from './V2RenderConfig';

/** A shadow footprint (tree / building) that darkens the grass beneath it. */
export interface GrassDarkSpot {
  x: number;
  y: number;
  radius: number;
  strength: number;
  /** Kept for API compatibility; culling is handled by building exclusions. */
  cull?: boolean;
}

/** A building footprint whose grass blades + wildflowers are fully hidden. */
export interface GrassExclusion {
  x: number;
  y: number;
  radius: number;
}

/** Theme values baked into a freshly-built GrassLayer for the active level. */
export interface GrassOptions {
  foliageBase?: THREE.Color;
  foliageTip?: THREE.Color;
  overallLightColor?: THREE.Color;
  ambientTintColor?: THREE.Color;
  flowerColor?: THREE.Color;
  flowerAccentColor?: THREE.Color;
  heightScale?: number;
  /** Per-level stalk height multiplier (1.0 on Level 1, 1.55 on Level 2 wheatfield). */
  grassHeightScale?: number;
  swayAmp?: number;
  clearingCenter?: { x: number; y: number };
  clearingRadius?: number;
  /** Level 3 swaps wildflowers to warm cream pollen heads / crimson poppies. */
  warmWildflowers?: boolean;
  /** Pinpoint wildflower density multiplier (scales progressively from Level 1 to Level 5). */
  flowerDensity?: number;
  /** Pinpoint wildflower scale multiplier (0.75 wilted specks -> 1.30 full sunlit blooms). */
  flowerScale?: number;
  /** Primary wildflower tint (wilted silver-grey -> pale blue -> ember-gold -> ivory-white). */
  flowerTint?: THREE.Color;
  /** Strict cliff-face (`slope > 0.36`) & underwater (`height < 0.35`) grass culling for terraced crags. */
  strictCliffExclusion?: boolean;
  config?: Readonly<V2RenderConfig>;
}

const MAX_DARK_SPOTS = 24;
const MAX_EXCLUSIONS = 32;
export const MAX_GRASS_ACTORS = 24;
const GRASS_RING = 36;
const MAX_FLOWER_INSTANCES = 1600;
// 156 x 156 jittered + FBM-clumped grid = 24,336 7-blade interlocking tufts (single draw call),
// scaling smoothly across grassPacking 1.0..8.0 with clip-space frustum culling skipping off-screen tufts.
const GRASS_GRID_SIDE = 156;
const MAX_GRASS_BLADES = GRASS_GRID_SIDE * GRASS_GRID_SIDE;

interface BladeStroke {
  char: string;
  dx: number;
  dy: number;
  fontPx: number;
  rot: number;
}

// Dense 8-cell monospace typographic grass carpet & wildflower atlas:
// Cells 0..4: 4-6 evenly spaced straight (\, |, /) blades across the full quad width (never pinched).
// Cells 5..7: crisp pinpoint wildflowers / dewdrops ('o', '*', '·').
function buildTypographicFoliageAtlas(): { texture: THREE.CanvasTexture; count: number } {
  const strips: readonly (readonly BladeStroke[])[] = [
    // Cell 0: 5 evenly spaced strokes (| / | \ |)
    [
      { char: '|', dx: -46, dy: 2, fontPx: 46, rot: -0.02 },
      { char: '/', dx: -23, dy: -2, fontPx: 48, rot: 0.02 },
      { char: '|', dx: 0, dy: 1, fontPx: 50, rot: 0.0 },
      { char: '\\', dx: 23, dy: -1, fontPx: 48, rot: -0.02 },
      { char: '|', dx: 46, dy: 2, fontPx: 46, rot: 0.02 },
    ],
    // Cell 1: 5 evenly spaced strokes (\ | / | \)
    [
      { char: '\\', dx: -45, dy: 1, fontPx: 46, rot: -0.02 },
      { char: '|', dx: -22, dy: -2, fontPx: 50, rot: 0.01 },
      { char: '/', dx: 1, dy: 2, fontPx: 46, rot: 0.02 },
      { char: '|', dx: 24, dy: -1, fontPx: 49, rot: -0.01 },
      { char: '\\', dx: 46, dy: 1, fontPx: 47, rot: -0.02 },
    ],
    // Cell 2: 6 densely packed evenly spaced strokes (| \ | / | /)
    [
      { char: '|', dx: -49, dy: 2, fontPx: 44, rot: 0.0 },
      { char: '\\', dx: -29, dy: -1, fontPx: 46, rot: -0.02 },
      { char: '|', dx: -10, dy: 1, fontPx: 48, rot: 0.01 },
      { char: '/', dx: 10, dy: -2, fontPx: 47, rot: 0.02 },
      { char: '|', dx: 29, dy: 1, fontPx: 46, rot: -0.01 },
      { char: '/', dx: 49, dy: 2, fontPx: 44, rot: 0.02 },
    ],
    // Cell 3: 5 evenly spaced strokes (/ | \ | /)
    [
      { char: '/', dx: -46, dy: 1, fontPx: 47, rot: 0.02 },
      { char: '|', dx: -23, dy: -1, fontPx: 49, rot: -0.01 },
      { char: '\\', dx: 0, dy: 2, fontPx: 46, rot: -0.02 },
      { char: '|', dx: 23, dy: -2, fontPx: 50, rot: 0.01 },
      { char: '/', dx: 46, dy: 1, fontPx: 46, rot: 0.02 },
    ],
    // Cell 4: 4 crisp fuller evenly spaced strokes (\ | / |)
    [
      { char: '\\', dx: -42, dy: 1, fontPx: 50, rot: -0.02 },
      { char: '|', dx: -14, dy: -2, fontPx: 52, rot: 0.0 },
      { char: '/', dx: 14, dy: 2, fontPx: 50, rot: 0.02 },
      { char: '|', dx: 42, dy: -1, fontPx: 50, rot: 0.01 },
    ],
  ];
  const flowerChars = ['o', '*', '\u00b7'];
  const totalCells = strips.length + flowerChars.length;
  const tileW = 128;
  const tileH = 64;
  const canvas = document.createElement('canvas');
  canvas.width = totalCells * tileW;
  canvas.height = tileH;
  const ctx = canvas.getContext('2d');

  if (!ctx) {
    throw new Error('Failed to acquire 2D context for typographic foliage atlas');
  }

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  for (let i = 0; i < strips.length; i++) {
    const cx = i * tileW + tileW * 0.5;
    const cy = tileH * 0.53;
    const strokes = strips[i];
    for (let s = 0; s < strokes.length; s++) {
      const st = strokes[s];
      ctx.save();
      ctx.translate(cx + st.dx, cy + st.dy);
      if (st.rot !== 0) ctx.rotate(st.rot);
      ctx.font = `600 ${st.fontPx}px "JetBrains Mono", "Fira Code", Consolas, monospace`;
      ctx.fillText(st.char, 0, 0);
      ctx.restore();
    }
  }

  ctx.font = '700 48px "JetBrains Mono", "Fira Code", Consolas, monospace';
  for (let f = 0; f < flowerChars.length; f++) {
    const cellIdx = strips.length + f;
    const cx = cellIdx * tileW + tileW * 0.5;
    const cy = tileH * 0.52;
    if (f === 2) {
      // Draw a crisp solid blossom dot for '·' so mipmaps never dissolve tiny petals.
      ctx.beginPath();
      ctx.arc(cx, cy, 11.5, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillText(flowerChars[f], cx, cy);
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;

  return { texture, count: totalCells };
}

/** 1x1 white fallback shadow texture used before the directional shadow map is allocated on frame 1. */
function createFallbackShadowTexture(): THREE.DataTexture {
  const data = new Uint8Array([255, 255, 255, 255]);
  const tex = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.needsUpdate = true;
  return tex;
}

interface TuftBladeSpec {
  offsetX: number;
  offsetZ: number;
  leanDeg: number;
  heightMul: number;
  widthMul: number;
}

// 7 staggered, overlapping slender vertical blades (-22°, -13°, -5°, 0°, +6°, +14°, +23°) across a
// wider interlocking footprint (±0.42u) with varied heights (0.62x..1.18x) — 7x density per instance.
const TUFT_BLADES: readonly TuftBladeSpec[] = [
  { offsetX: -0.39, offsetZ: -0.18, leanDeg: -22, heightMul: 0.74, widthMul: 0.92 },
  { offsetX: -0.24, offsetZ: 0.31, leanDeg: -13, heightMul: 0.96, widthMul: 0.98 },
  { offsetX: -0.10, offsetZ: -0.34, leanDeg: -5, heightMul: 1.14, widthMul: 1.02 },
  { offsetX: 0.02, offsetZ: 0.06, leanDeg: 0, heightMul: 1.18, widthMul: 1.04 },
  { offsetX: 0.14, offsetZ: -0.26, leanDeg: 6, heightMul: 0.90, widthMul: 0.98 },
  { offsetX: 0.28, offsetZ: 0.34, leanDeg: 14, heightMul: 0.82, widthMul: 0.95 },
  { offsetX: 0.41, offsetZ: -0.11, leanDeg: 23, heightMul: 0.62, widthMul: 0.90 },
];

/**
 * Build a 4-blade staggered grass tuft BufferGeometry with 2 vertical segments per blade
 * (24 vertices, 16 triangles) so tips bend smoothly in the wind with zero extra draw calls.
 */
function buildStaggeredTuftGeometry(): THREE.BufferGeometry {
  const segsY = 2;
  const rowsPerBlade = segsY + 1;
  const vertsPerBlade = rowsPerBlade * 2;
  const bladeCount = TUFT_BLADES.length;
  const totalVerts = bladeCount * vertsPerBlade;
  const totalIndices = bladeCount * segsY * 6;

  const positions = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const bladeMeta = new Float32Array(totalVerts * 4);
  const indices = new Uint16Array(totalIndices);

  const baseHalfW = 0.024;
  const baseH = 0.38;
  const rowWidths: readonly number[] = [1.0, 0.94, 0.74];

  let vCursor = 0;
  let iCursor = 0;

  for (let b = 0; b < bladeCount; b++) {
    const spec = TUFT_BLADES[b];
    const leanRad = (spec.leanDeg * Math.PI) / 180;
    const h = baseH * spec.heightMul;
    const halfW = baseHalfW * spec.widthMul;
    const baseVertex = vCursor;

    for (let r = 0; r <= segsY; r++) {
      const t = r / segsY;
      const y = t * h;
      const w = halfW * rowWidths[r];

      // Left edge vertex
      positions[vCursor * 3 + 0] = -w;
      positions[vCursor * 3 + 1] = y;
      positions[vCursor * 3 + 2] = 0;
      uvs[vCursor * 2 + 0] = 0;
      uvs[vCursor * 2 + 1] = t;
      bladeMeta[vCursor * 4 + 0] = spec.offsetX;
      bladeMeta[vCursor * 4 + 1] = spec.offsetZ;
      bladeMeta[vCursor * 4 + 2] = leanRad;
      bladeMeta[vCursor * 4 + 3] = b;
      vCursor++;

      // Right edge vertex
      positions[vCursor * 3 + 0] = w;
      positions[vCursor * 3 + 1] = y;
      positions[vCursor * 3 + 2] = 0;
      uvs[vCursor * 2 + 0] = 1;
      uvs[vCursor * 2 + 1] = t;
      bladeMeta[vCursor * 4 + 0] = spec.offsetX;
      bladeMeta[vCursor * 4 + 1] = spec.offsetZ;
      bladeMeta[vCursor * 4 + 2] = leanRad;
      bladeMeta[vCursor * 4 + 3] = b;
      vCursor++;
    }

    for (let s = 0; s < segsY; s++) {
      const bl = baseVertex + s * 2;
      const br = bl + 1;
      const tl = bl + 2;
      const tr = bl + 3;
      indices[iCursor++] = bl;
      indices[iCursor++] = br;
      indices[iCursor++] = tr;
      indices[iCursor++] = bl;
      indices[iCursor++] = tr;
      indices[iCursor++] = tl;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('aBladeMeta', new THREE.BufferAttribute(bladeMeta, 4));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  return geo;
}

/** Deterministic 2D value noise for CPU-side FBM grass tuft clumping (zero per-frame allocs). */
function cpuHash2(ix: number, iy: number): number {
  const s = Math.sin(ix * 127.1 + iy * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function cpuFbm2(x: number, y: number): number {
  let sum = 0;
  let amp = 0.65;
  let fx = x;
  let fy = y;
  for (let o = 0; o < 2; o++) {
    const ix = Math.floor(fx);
    const iy = Math.floor(fy);
    const tx = fx - ix;
    const ty = fy - iy;
    const ux = tx * tx * (3 - 2 * tx);
    const uy = ty * ty * (3 - 2 * ty);
    const a = cpuHash2(ix, iy);
    const b = cpuHash2(ix + 1, iy);
    const c = cpuHash2(ix, iy + 1);
    const d = cpuHash2(ix + 1, iy + 1);
    const n = a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
    sum += n * amp;
    fx = fx * 2.03 + 13.7;
    fy = fy * 2.03 + 7.3;
    amp *= 0.35;
  }
  return sum;
}

const VORONOI_WIND_GLSL = /* glsl */ `
  float gHash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  vec2 gHash2(vec2 p) {
    p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
    return fract(sin(p) * 43758.5453123);
  }

  float gNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(gHash(i), gHash(i + vec2(1.0, 0.0)), f.x),
      mix(gHash(i + vec2(0.0, 1.0)), gHash(i + vec2(1.0, 1.0)), f.x),
      f.y
    );
  }

  float gFbm(vec2 p) {
    float v = 0.65 * gNoise(p);
    p = p * 2.02 + vec2(13.7, 7.3);
    v += 0.35 * gNoise(p);
    return v;
  }

  // Domain-warped 3x3 2D Voronoi cellular wind zones:
  // Partitions the meadow into organic interlocking puzzle-piece blobs where every blade
  // inside the same cellId shares the exact same wind phase & tilt, with a subtle seam blend.
  float evalVoronoiBlobWind(vec2 worldXZ, float time, float windSpeed) {
    vec2 p = worldXZ * 0.22;
    vec2 fbmOffset = vec2(
      gFbm(p * 0.85 + vec2(3.1, 7.4)) - 0.5,
      gFbm(p * 0.85 + vec2(17.9, -5.2)) - 0.5
    ) * 2.0;
    vec2 warpedP = p + fbmOffset * 0.65;

    vec2 cellBase = floor(warpedP);
    vec2 cellFrac = fract(warpedP);
    float f1 = 8.0;
    float f2 = 8.0;
    vec2 bestCell = cellBase;
    vec2 secondCell = cellBase;

    for (int j = -1; j <= 1; j++) {
      for (int i = -1; i <= 1; i++) {
        vec2 neighbor = vec2(float(i), float(j));
        vec2 cellId = cellBase + neighbor;
        vec2 jitter = 0.12 + 0.76 * gHash2(cellId);
        vec2 diff = neighbor + jitter - cellFrac;
        float d = length(diff);
        if (d < f1) {
          f2 = f1;
          secondCell = bestCell;
          f1 = d;
          bestCell = cellId;
        } else if (d < f2) {
          f2 = d;
          secondCell = cellId;
        }
      }
    }

    float cellHash = gHash(bestCell);
    float neighborHash = gHash(secondCell);
    float globalWindPhase = dot(worldXZ, vec2(0.11, 0.07));
    float blobPhase1 = globalWindPhase + cellHash * 1.15;
    float blobPhase2 = globalWindPhase + neighborHash * 1.15;
    float wSpd = max(0.15, windSpeed);
    float blobTilt1 = sin(time * wSpd * 2.0 + blobPhase1);
    float blobTilt2 = sin(time * wSpd * 2.0 + blobPhase2);

    // Subtle C0 seam blend right at the Voronoi boundary so adjacent blobs never snap.
    float seamMix = 0.5 * (1.0 - smoothstep(0.0, 0.14, f2 - f1));
    return mix(blobTilt1, blobTilt2, seamMix);
  }
`;

const GRASS_VERTEX_SHADER = /* glsl */ `
  attribute vec4 aBladeMeta;
  attribute vec3 aOffset;
  attribute float aScale;
  attribute float aVariety;
  attribute float aLean;
  attribute vec2 aSizeVar;

  uniform float uTime;
  uniform vec2 uPlayerPos;
  uniform float uRing;
  uniform highp sampler2D uTerrainMap;
  uniform highp sampler2D uHeightMap;
  uniform float uHeightMin;
  uniform float uHeightMax;
  uniform float uHasElevation;
  uniform float uWorldSize;
  uniform float uSdfRange;
  uniform vec4 uCull[${MAX_EXCLUSIONS}];
  uniform float uCullCount;
  uniform vec4 uDarkSpots[${MAX_DARK_SPOTS}];
  uniform float uDarkCount;
  uniform vec4 uGrassActors[${MAX_GRASS_ACTORS}];
  uniform float uGrassActorCount;
  uniform float uHeightScale;
  uniform float uGrassHeightScale;
  uniform float uSwayAmp;
  uniform vec2 uClearingCenter;
  uniform float uClearingRadius;
  uniform float uWindSpeed;
  uniform float uGrassFineness;
  uniform float uGrassPacking;
  uniform float uPlayerAuraRadius;
  uniform float uGrassStyleMode;
  uniform float uStrictCliffGrass;

  varying vec2 vUv;
  varying float vGlyphIdx;
  varying float vGlyphVar;
  varying float vBladeId;
  varying float vSpotShadow;
  varying float vPlayerAura;
  varying float vGustSheen;
  varying vec3 vWorldPos;
  varying vec3 vBladeNormal;
  varying float vElevNorm;

  ${VORONOI_WIND_GLSL}

  void main() {
    vUv = uv;
    vBladeId = aBladeMeta.w;
    vBladeNormal = vec3(0.0, 1.0, 0.0);
    vElevNorm = 0.35;

    // Wrap/tile the tuft into a 36x36 ring centered on the player so it stays
    // anchored in world space without sliding, and budget never scales with map size.
    vec2 basePos2D = vec2(aOffset.x, -aOffset.z);
    vec2 rel = mod(basePos2D - uPlayerPos + uRing * 0.5, uRing) - uRing * 0.5;
    vec2 wrapped = uPlayerPos + rel;

    // Sample terrain + elevation before frustum cull so elevated hilltops never clip prematurely.
    vec2 terrainUv = (wrapped + uWorldSize * 0.5) / uWorldSize;
    float groundH = uHasElevation > 0.5
      ? mix(uHeightMin, uHeightMax, texture2D(uHeightMap, terrainUv).r)
      : 0.0;

    // Fast clip-space frustum cull before terrain/dark-spot/wind work so off-screen tufts cost near zero.
    vec4 anchorClip = projectionMatrix * viewMatrix * vec4(wrapped.x, groundH, -wrapped.y, 1.0);
    if (abs(anchorClip.x) > anchorClip.w * 1.14 || abs(anchorClip.y) > anchorClip.w * 1.18) {
      vGlyphIdx = 0.0;
      vGlyphVar = 1.0;
      vSpotShadow = 1.0;
      vPlayerAura = 0.0;
      vGustSheen = 0.0;
      vWorldPos = vec3(0.0);
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }

    // Hide tufts inside water, below wet riverbank level, inside buildings, or in Level 3's clearing.
    // Along dirt/stone paths, modulate exclusion with world-space noise (+/-0.9u) so grass encroaches
    // organically along the border and stray tufts poke up between worn flagstones.
    vec4 t = texture2D(uTerrainMap, terrainUv);
    float edgeDist = (t.r * 255.0 - 128.0) / 128.0 * uSdfRange;
    float minDryHeight = uStrictCliffGrass > 0.5 ? 0.35 : 0.14;
    float underwater = (edgeDist < 0.35 || (uHasElevation > 0.5 && groundH < minDryHeight)) ? 1.0 : 0.0;
    float hide = underwater;
    float pathHeightMul = 1.0;
    float slopeHeightMul = 1.0;
    float elevNorm = 0.35;

    // Sample local hillside slope gradient & normalized elevation from uHeightMap:
    // - On terraced crags (uStrictCliffGrass > 0.5): strictly exclude sheer cliff faces (slope > 0.36)
    //   with a natural slight overhang fringe right at plateau lips while keeping rock faces bare.
    // - On guided valleys: thin & shorten grass gradually on rocky shoulders (slope > 0.34).
    if (uHasElevation > 0.5 && underwater < 0.5) {
      float stepWorld = uStrictCliffGrass > 0.5 ? 0.90 : 1.50;
      float hStep = stepWorld / max(uWorldSize, 1.0);
      float hL = mix(uHeightMin, uHeightMax, texture2D(uHeightMap, clamp(terrainUv - vec2(hStep, 0.0), vec2(0.0), vec2(1.0))).r);
      float hR = mix(uHeightMin, uHeightMax, texture2D(uHeightMap, clamp(terrainUv + vec2(hStep, 0.0), vec2(0.0), vec2(1.0))).r);
      float hD = mix(uHeightMin, uHeightMax, texture2D(uHeightMap, clamp(terrainUv - vec2(0.0, hStep), vec2(0.0), vec2(1.0))).r);
      float hU = mix(uHeightMin, uHeightMax, texture2D(uHeightMap, clamp(terrainUv + vec2(0.0, hStep), vec2(0.0), vec2(1.0))).r);
      float dhdx = (hR - hL) / (2.0 * stepWorld);
      float dhdy = (hU - hD) / (2.0 * stepWorld);
      float slopeMag = sqrt(dhdx * dhdx + dhdy * dhdy);
      elevNorm = clamp((groundH - 0.32) / max(1.6, uHeightMax * 0.68), 0.0, 1.0);
      if (uStrictCliffGrass > 0.5 && t.a <= 0.72) {
        // Organic lip jitter lets lush plateau grass form a slight overhang fringe right at the cliff rim
        // before cutting off strictly across sheer vertical rock faces (slope > 0.36).
        float lipJitter = (gNoise(wrapped * 1.15) - 0.5) * 0.06;
        float effSlope = slopeMag + lipJitter;
        if (slopeMag > 0.36 || effSlope > 0.36) {
          hide = 1.0;
        } else if (slopeMag > 0.25) {
          float lipFringe = smoothstep(0.25, 0.36, slopeMag);
          if (aVariety < lipFringe * 0.42) hide = 1.0;
          slopeHeightMul = mix(1.08, 0.86, lipFringe);
        }
      } else if (slopeMag > 0.34 && t.a <= 0.72) {
        float rockThin = smoothstep(0.34, 0.62, slopeMag + (gNoise(wrapped * 0.95) - 0.5) * 0.08);
        if (aVariety < rockThin * 0.94) hide = 1.0;
        slopeHeightMul = 1.0 - 0.45 * rockThin;
      }
    }
    vElevNorm = elevNorm;

    // F2 Grass Override Paint Mask (A channel): 128 == neutral, > 180 (0.72) == force
    // grass ON (even across paths/clearings, never underwater), < 75 (0.30) == force OFF.
    if (underwater < 0.5) {
      float grassOff = t.a < 0.30 ? 1.0 : 0.0;
      float grassOn = t.a > 0.72 ? 1.0 : 0.0;
      if (grassOff > 0.5) {
        hide = 1.0;
      } else if (grassOn < 0.5) {
        vec2 featherShift = vec2(
          gFbm(wrapped * 0.42 + vec2(3.7, -5.1)) - 0.5,
          gFbm(wrapped * 0.42 + vec2(-8.3, 6.4)) - 0.5
        ) * 1.8;
        vec2 featheredUv = clamp((wrapped + featherShift + uWorldSize * 0.5) / uWorldSize, vec2(0.0), vec2(1.0));
        float featheredPath = texture2D(uTerrainMap, featheredUv).b;
        float pathBlend = mix(t.b, featheredPath, 0.68);
        float edgeJitter = (gNoise(wrapped * 1.45) - 0.5) * 0.24;
        float effPath = clamp(pathBlend + edgeJitter, 0.0, 1.0);
        if (effPath > 0.10) {
          float thinProb = smoothstep(0.10, 0.86, effPath);
          float maxThin = effPath > 0.84 ? 0.955 : 0.92;
          if (aVariety < thinProb * maxThin) hide = 1.0;
          pathHeightMul = 1.0 - 0.42 * thinProb;
        }
      }
    }

    if (hide < 0.999) {
      for (int i = 0; i < ${MAX_EXCLUSIONS}; i++) {
        if (float(i) >= uCullCount) break;
        vec4 c = uCull[i];
        vec2 cd = wrapped - c.xy;
        if (dot(cd, cd) < c.z * c.z) {
          hide = 1.0;
          break;
        }
      }
    }

    if (uClearingRadius > 0.01 && t.a <= 0.72) {
      float clear = 1.0 - smoothstep(uClearingRadius, uClearingRadius + 2.0, distance(wrapped, uClearingCenter));
      hide = max(hide, clear);
    }

    vec2 toBlade = wrapped - uPlayerPos;
    float distP = length(toBlade);
    float rimDist = max(abs(rel.x), abs(rel.y));
    float rimFade = 1.0 - smoothstep(uRing * 0.46, uRing * 0.50, rimDist);
    float visibleScale = rimFade * (1.0 - hide);

    if (visibleScale < 0.002) {
      vGlyphIdx = 0.0;
      vGlyphVar = 1.0;
      vSpotShadow = 1.0;
      vPlayerAura = 0.0;
      vGustSheen = 0.0;
      vWorldPos = vec3(0.0);
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }

    // Rotate the 4 staggered blades of this tuft around Y per instance so zero stencil repeats appear.
    float tuftYaw = aVariety * 6.2831853 + aScale * 3.7;
    float cy = cos(tuftYaw);
    float sy = sin(tuftYaw);
    vec2 bladeLocalXZ = vec2(
      aBladeMeta.x * cy - aBladeMeta.y * sy,
      aBladeMeta.x * sy + aBladeMeta.y * cy
    );
    vec2 bladePos2D = wrapped + bladeLocalXZ;

    // Domain-warped 2D Voronoi cellular wind blobs: blades inside the same organic cell
    // sway and ripple in unison, with subtle transitions at cell seams.
    vec2 worldXZ = vec2(bladePos2D.x, -bladePos2D.y);
    float blobTilt = evalVoronoiBlobWind(worldXZ, uTime, uWindSpeed);
    float windAmpMul = mix(1.0, 0.58, uGrassStyleMode) * mix(0.88, 1.35, elevNorm);
    float windAngle = blobTilt * 0.24 * mix(0.85, uSwayAmp, 0.45) * windAmpMul;

    vGlyphIdx = min(4.0, floor(aVariety * 5.0));

    // Tree / building dark-spot shadow footprints (combined with live directional shadow map in fragment shader).
    float spotShadow = 1.0;
    for (int i = 0; i < ${MAX_DARK_SPOTS}; i++) {
      if (float(i) >= uDarkCount) break;
      vec4 s = uDarkSpots[i];
      float d = distance(bladePos2D, s.xy);
      spotShadow *= 1.0 - s.w * (1.0 - smoothstep(0.0, s.z, d));
    }

    float pAura = 1.0 - smoothstep(0.45, max(1.3, uPlayerAuraRadius), distP);
    pAura *= pAura;

    // Tight, subtle grass parting around player, NPCs, enemies, bosses, and clones.
    vec2 totalPush = vec2(0.0);
    float totalFlatten = 0.0;
    float actorRadiusMul = mix(1.0, 0.65, uGrassStyleMode);
    float actorStrengthMul = mix(1.0, 0.55, uGrassStyleMode);
    for (int i = 0; i < ${MAX_GRASS_ACTORS}; i++) {
      if (float(i) >= uGrassActorCount) break;
      vec4 actor = uGrassActors[i];
      vec2 toBladeA = bladePos2D - actor.xy;
      float dA = length(toBladeA);
      float effRadius = actor.z * actorRadiusMul;
      if (dA < effRadius) {
        float m = 1.0 - smoothstep(0.08, effRadius, dA);
        vec2 dirA = dA > 0.001 ? toBladeA / dA : vec2(1.0, 0.0);
        float effW = actor.w * actorStrengthMul;
        totalPush += dirA * (m * effW);
        totalFlatten = max(totalFlatten, m * clamp(effW * 1.35, 0.0, 1.0));
      }
    }
    float maxPush = mix(0.92, 0.46, uGrassStyleMode);
    float pushLen = length(totalPush);
    if (pushLen > maxPush) {
      totalPush *= maxPush / pushLen;
    }
    vec2 push2D = totalPush * uv.y;

    vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
    vec3 camUp    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    vec3 pushWorld = vec3(totalPush.x, 0.0, -totalPush.y);
    float actorLean = clamp(
      dot(pushWorld, camRight) * mix(0.65, 0.34, uGrassStyleMode),
      -mix(0.58, 0.28, uGrassStyleMode),
      mix(0.58, 0.28, uGrassStyleMode)
    );
    // Combine each blade's staggered lean (-18°, -4°, +5°, +19°) with gentle tuft variance, wind & parting.
    float bladeLean = aBladeMeta.z + aLean * 0.55 + windAngle + actorLean;

    // Lush meadow proportions (~0.78x..0.92x original 3D height) with slender crisp stroke width.
    float packWidth = mix(0.95, 1.08, clamp((uGrassPacking - 0.5) / 7.5, 0.0, 1.0));
    float fineScale = (aScale * packWidth) / max(0.5, uGrassFineness);
    float totalHeightScale = uHeightScale * uGrassHeightScale;
    float wheatWidthBoost = mix(1.0, 1.20, clamp((totalHeightScale - 1.0) * 0.65, 0.0, 1.0));
    float flattenHeight = mix(1.0, mix(0.56, 0.78, uGrassStyleMode), totalFlatten);
    float lushHeightMul = mix(1.0, 0.78 + 0.14 * fract(aVariety * 5.7 + aBladeMeta.w * 0.31), uGrassStyleMode);
    float elevHeightMul = uHasElevation > 0.5 ? mix(1.18, 0.72, elevNorm) : 1.0;
    float strokeWidthMul = mix(1.45, 1.0, uGrassStyleMode);
    float scaleX = fineScale * aSizeVar.x * wheatWidthBoost * strokeWidthMul * visibleScale;
    float scaleY = fineScale * aSizeVar.y * totalHeightScale * pathHeightMul * slopeHeightMul * elevHeightMul * flattenHeight * lushHeightMul * visibleScale;

    // 2-segment curved vertical blade: root rises upright while mid & tip curve smoothly with lean & wind.
    float tSeg = clamp(uv.y, 0.0, 1.0);
    float lx = position.x * scaleX;
    float ly = position.y * scaleY;
    float curveFrac = tSeg * (0.42 + 0.58 * tSeg);
    float tipSway = blobTilt * 0.070 * windAmpMul * (tSeg * tSeg) * scaleY;
    float rx = lx + sin(bladeLean) * (ly * curveFrac) + tipSway;
    float ry = ly * (1.0 - 0.16 * (1.0 - cos(bladeLean)) * tSeg);

    vec3 anchor = vec3(bladePos2D.x + push2D.x, groundH, -(bladePos2D.y + push2D.y));
    vec3 worldPos = anchor + camRight * rx + camUp * ry;

    // World-space blade normal fanned outward around each 7-blade tuft + wind tilt so
    // directional moonlight tip-glints sweep organically across the meadow with Moon Azimuth.
    vec2 radialXZ = vec2(bladeLocalXZ.x, -bladeLocalXZ.y);
    float radLen = length(radialXZ);
    vec2 radialDir = radLen > 0.001 ? radialXZ / radLen : vec2(cy, sy);
    float tiltHoriz = mix(0.42, 0.88, tSeg);
    vec3 bladeNorm = normalize(vec3(
      radialDir.x * tiltHoriz + sin(bladeLean) * 0.32,
      0.56 + 0.24 * (1.0 - tSeg),
      radialDir.y * tiltHoriz + cos(bladeLean) * 0.12 * sy
    ));

    vGlyphVar = 0.86 + 0.28 * aVariety;
    vSpotShadow = spotShadow;
    vPlayerAura = pAura;
    vGustSheen = smoothstep(-0.15, 0.95, blobTilt) * 0.16;
    vWorldPos = worldPos;
    vBladeNormal = bladeNorm;

    gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
  }
`;

const GRASS_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;
  #include <packing>

  uniform sampler2D uGlyphTex;
  uniform float uGlyphCount;
  uniform vec3 uGrassBaseColor;
  uniform vec3 uGrassTipColor;
  uniform vec3 uOverallLightColor;
  uniform vec3 uAmbientTintColor;
  uniform vec3 uLightDir;
  uniform float uKeyLightIntensity;
  uniform float uPlayerAuraIntensity;
  uniform float uLocalShadowLift;
  uniform float uUnifiedFoliage;
  uniform float uGrassStyleMode;
  uniform vec4 uTorchLight;

  uniform sampler2D uDirShadowMap;
  uniform mat4 uDirShadowMatrix;
  uniform vec2 uDirShadowMapSize;
  uniform float uShadowBias;
  uniform float uHasDirShadow;

  varying vec2 vUv;
  varying float vGlyphIdx;
  varying float vGlyphVar;
  varying float vBladeId;
  varying float vSpotShadow;
  varying float vPlayerAura;
  varying float vGustSheen;
  varying vec3 vWorldPos;
  varying vec3 vBladeNormal;
  varying float vElevNorm;

  // 4-tap PCF lookup against the primary directional light's shadow map.
  // Explicitly rejects UV outside [0.02, 0.98] or depth > 1.0 and smoothly fades
  // shadowFactor back to 1.0 (unshadowed) near the frustum border.
  float sampleDirectionalShadow(vec3 worldPos) {
    if (uHasDirShadow < 0.5) return 1.0;
    vec4 sc = uDirShadowMatrix * vec4(worldPos, 1.0);
    if (sc.w <= 0.0) return 1.0;
    vec3 proj = sc.xyz / sc.w;
    if (
      proj.x <= 0.02 || proj.x >= 0.98 ||
      proj.y <= 0.02 || proj.y >= 0.98 ||
      proj.z <= 0.0 || proj.z > 1.0
    ) {
      return 1.0;
    }
    float z = proj.z + uShadowBias;
    vec2 texel = 1.0 / max(uDirShadowMapSize, vec2(1.0));
    vec2 o = texel * 1.15;
    float s0 = step(z, unpackRGBAToDepth(texture2D(uDirShadowMap, proj.xy + vec2(-o.x, -o.y))));
    float s1 = step(z, unpackRGBAToDepth(texture2D(uDirShadowMap, proj.xy + vec2( o.x, -o.y))));
    float s2 = step(z, unpackRGBAToDepth(texture2D(uDirShadowMap, proj.xy + vec2(-o.x,  o.y))));
    float s3 = step(z, unpackRGBAToDepth(texture2D(uDirShadowMap, proj.xy + vec2( o.x,  o.y))));
    float rawShadow = (s0 + s1 + s2 + s3) * 0.25;
    float edgeDist = min(min(proj.x - 0.02, 0.98 - proj.x), min(proj.y - 0.02, 0.98 - proj.y));
    float frustumFade = smoothstep(0.0, 0.05, edgeDist) * (1.0 - smoothstep(0.95, 1.0, proj.z));
    return mix(1.0, rawShadow, frustumFade);
  }

  void main() {
    float yNorm = clamp(vUv.y, 0.0, 1.0);
    // In blades_3d fallback mode, taper the upper tip cleanly for classic 3D leaf silhouette.
    if (uGrassStyleMode < 0.5) {
      float edgeDist = abs(vUv.x - 0.5) * 2.0;
      float maxHalf = mix(1.0, 0.14, yNorm * yNorm);
      if (edgeDist > maxHalf) discard;
    }

    // Combine real directional shadow map (trees, canopies, buildings, pillars) with soft dark spots.
    // Shadowed grass drops cleanly to ~0.14 luminance while lit grass stays lush and vibrant.
    float dirShadow = sampleDirectionalShadow(vWorldPos);
    float sharpDirShadow = uGrassStyleMode > 0.5
      ? smoothstep(0.14, 0.86, dirShadow)
      : dirShadow;
    float shadowFactor = min(vSpotShadow, sharpDirShadow);
    float liftMax = uGrassStyleMode > 0.5 ? 0.05 : 0.08;
    float shadowLiftCap = min(uLocalShadowLift, liftMax) * vPlayerAura;
    float effectiveShadow = min(1.0, shadowFactor + (1.0 - shadowFactor) * shadowLiftCap);
    float shadowFloor = uGrassStyleMode > 0.5 ? 0.14 : 0.24;
    float shadowMult = mix(shadowFloor, 1.0, effectiveShadow);

    vec3 lightMul = mix(vec3(1.0), uOverallLightColor, 0.42);
    // Dark-root -> bright-tip depth gradient: bottom 30% darkens steeply toward #030805
    // so bright upper blade tips pop crisply in front of dark roots behind them.
    float baseLum = dot(uGrassBaseColor, vec3(0.299, 0.587, 0.114));
    float tipLum  = dot(uGrassTipColor,  vec3(0.299, 0.587, 0.114));
    vec3 darkCol   = baseLum <= tipLum ? uGrassBaseColor : uGrassTipColor;
    vec3 brightCol = baseLum <= tipLum ? uGrassTipColor  : uGrassBaseColor;

    vec3 bladeCol;
    if (uGrassStyleMode > 0.5) {
      vec3 rootBlack = min(darkCol * 0.35, vec3(0.008, 0.020, 0.012));
      float rootRise = smoothstep(0.0, 0.30, yNorm);
      float tipRise = smoothstep(0.26, 0.96, yNorm);
      vec3 midCol = mix(darkCol * 1.25, brightCol * 0.84, 0.48) * lightMul;
      vec3 tipCol = brightCol * 1.24 * lightMul;
      vec3 gradCol = mix(rootBlack, mix(midCol, tipCol, tipRise), rootRise);
      // Subtle per-blade brightness variance (0.82..1.18) so individual strokes read clearly in dense carpets.
      float bladeHash = fract(vGlyphVar * 17.31 + vBladeId * 0.381966 + vGlyphIdx * 0.19);
      float bladeVar = 0.82 + 0.36 * bladeHash;
      bladeCol = gradCol * bladeVar;
    } else {
      vec3 baseCol = uGrassBaseColor * lightMul;
      vec3 tipCol  = mix(uGrassTipColor * lightMul, uAmbientTintColor * 0.22, 0.08);
      bladeCol = mix(baseCol, tipCol, yNorm) * vGlyphVar;
    }

    // Subtle elevation-driven tint modulation: deeper shadowed greens in low swales,
    // slightly brighter/warmer moonlit tips on exposed hill crests.
    float elevTintMul = mix(0.86, 1.12, vElevNorm);
    vec3 crestTipWarmth = mix(vec3(1.0), vec3(1.06, 1.04, 0.96), vElevNorm * smoothstep(0.45, 0.95, yNorm));
    bladeCol *= elevTintMul * crestTipWarmth;

    // Directional moonlight shading & crisp moonlight tip-glint obeying directional shadows.
    vec3 moonDir = normalize(uLightDir);
    float moonDot = max(dot(normalize(vBladeNormal), moonDir), 0.0);
    float keyStrength = clamp(uKeyLightIntensity / 2.7, 0.35, 1.85);
    float dirShade = mix(0.76, 1.16, moonDot);
    vec3 ink = bladeCol * dirShade * shadowMult;
    float tipGlint = pow(moonDot, 3.0) * smoothstep(0.38, 0.98, yNorm) * effectiveShadow * keyStrength;
    ink += uOverallLightColor * tipGlint * (uGrassStyleMode > 0.5 ? 0.36 : 0.26);

    float auraShadowMask = mix(uGrassStyleMode > 0.5 ? 0.12 : 0.30, 1.0, shadowFactor);
    ink += uOverallLightColor * (
      vGustSheen * (uGrassStyleMode > 0.5 ? 0.12 : 0.16) * effectiveShadow * smoothstep(0.25, 0.9, yNorm) +
      vPlayerAura * uPlayerAuraIntensity * (uGrassStyleMode > 0.5 ? 0.09 : 0.12) * auraShadowMask * smoothstep(0.15, 0.85, yNorm)
    );
    if (uTorchLight.w > 0.001) {
      float tDist = length(vWorldPos - uTorchLight.xyz);
      float tAtten = pow(clamp(1.0 - tDist / 17.0, 0.0, 1.0), 1.65) * uTorchLight.w;
      vec3 torchWarm = vec3(1.0, 0.68, 0.29);
      ink += (bladeCol * 0.55 + vec3(0.24, 0.16, 0.06)) * torchWarm * (tAtten * 0.92);
    }
    // In Unified ASCII Foliage mode, tag grass pixels with alpha = 0.70 so AsciiPostProcess
    // distinguishes grass from 1.0-alpha wildflowers cleanly with zero extra render passes.
    float outAlpha = uUnifiedFoliage > 0.5 ? 0.70 : 1.0;
    gl_FragColor = vec4(ink, outAlpha);
  }
`;

const FLOWER_VERTEX_SHADER = /* glsl */ `
  attribute vec3 aOffset;
  attribute float aGlyph;
  attribute float aIsAccent;
  attribute float aBright;

  uniform float uTime;
  uniform float uWindSpeed;
  uniform float uGrassFineness;
  uniform float uHeightScale;
  uniform float uGrassHeightScale;
  uniform float uSwayAmp;
  uniform vec2 uPlayerPos;
  uniform float uRing;
  uniform highp sampler2D uTerrainMap;
  uniform highp sampler2D uHeightMap;
  uniform float uHeightMin;
  uniform float uHeightMax;
  uniform float uHasElevation;
  uniform float uWorldSize;
  uniform float uSdfRange;
  uniform vec4 uCull[${MAX_EXCLUSIONS}];
  uniform float uCullCount;
  uniform vec4 uGrassActors[${MAX_GRASS_ACTORS}];
  uniform float uGrassActorCount;
  uniform vec2 uClearingCenter;
  uniform float uClearingRadius;
  uniform vec3 uFlowerColor;
  uniform vec3 uFlowerAccentColor;
  uniform vec3 uFlowerTint;
  uniform float uFlowerScale;
  uniform float uFlowerDensity;
  uniform float uPlayerAuraRadius;
  uniform float uGrassStyleMode;
  uniform float uStrictCliffGrass;

  varying vec2 vUv;
  varying float vGlyph;
  varying float vFlowerKind;
  varying vec3 vCol;
  varying vec3 vWorldPos;
  varying float vPlayerAura;

  ${VORONOI_WIND_GLSL}

  void main() {
    vUv = uv;
    vGlyph = aGlyph;
    vFlowerKind = fract(aBright * 37.13 + aGlyph * 0.317);

    vec2 basePos2D = vec2(aOffset.x, -aOffset.z);
    vec2 rel = mod(basePos2D - uPlayerPos + uRing * 0.5, uRing) - uRing * 0.5;
    vec2 wrapped = uPlayerPos + rel;

    vec2 terrainUv = (wrapped + uWorldSize * 0.5) / uWorldSize;
    float groundH = uHasElevation > 0.5
      ? mix(uHeightMin, uHeightMax, texture2D(uHeightMap, terrainUv).r)
      : 0.0;

    vec4 fClip = projectionMatrix * viewMatrix * vec4(wrapped.x, groundH + 0.35, -wrapped.y, 1.0);
    if (abs(fClip.x) > fClip.w * 1.12 || abs(fClip.y) > fClip.w * 1.16) {
      vCol = vec3(0.0);
      vWorldPos = vec3(0.0);
      vPlayerAura = 0.0;
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }

    float rimDist = max(abs(rel.x), abs(rel.y));
    float rimFade = 1.0 - smoothstep(uRing * 0.46, uRing * 0.50, rimDist);

    vec4 t = texture2D(uTerrainMap, terrainUv);
    float edgeDist = (t.r * 255.0 - 128.0) / 128.0 * uSdfRange;
    float minDryHeight = uStrictCliffGrass > 0.5 ? 0.35 : 0.14;
    float underwater = (edgeDist < 0.35 || (uHasElevation > 0.5 && groundH < minDryHeight)) ? 1.0 : 0.0;
    float hide = underwater;
    float flowerElevMul = 1.0;

    if (uHasElevation > 0.5 && underwater < 0.5) {
      float stepWorld = uStrictCliffGrass > 0.5 ? 0.90 : 1.50;
      float hStep = stepWorld / max(uWorldSize, 1.0);
      float hL = mix(uHeightMin, uHeightMax, texture2D(uHeightMap, clamp(terrainUv - vec2(hStep, 0.0), vec2(0.0), vec2(1.0))).r);
      float hR = mix(uHeightMin, uHeightMax, texture2D(uHeightMap, clamp(terrainUv + vec2(hStep, 0.0), vec2(0.0), vec2(1.0))).r);
      float hD = mix(uHeightMin, uHeightMax, texture2D(uHeightMap, clamp(terrainUv - vec2(0.0, hStep), vec2(0.0), vec2(1.0))).r);
      float hU = mix(uHeightMin, uHeightMax, texture2D(uHeightMap, clamp(terrainUv + vec2(0.0, hStep), vec2(0.0), vec2(1.0))).r);
      float dhdx = (hR - hL) / (2.0 * stepWorld);
      float dhdy = (hU - hD) / (2.0 * stepWorld);
      float slopeMag = sqrt(dhdx * dhdx + dhdy * dhdy);
      float fElevNorm = clamp((groundH - 0.32) / max(1.6, uHeightMax * 0.68), 0.0, 1.0);
      flowerElevMul = mix(1.18, 0.72, fElevNorm);
      if (uStrictCliffGrass > 0.5 && t.a <= 0.72) {
        if (slopeMag > 0.34) hide = 1.0;
      } else if (slopeMag > 0.34 && t.a <= 0.72) {
        float rockThin = smoothstep(0.34, 0.58, slopeMag);
        if (vFlowerKind < rockThin * 0.96) hide = 1.0;
      }
    }

    if (underwater < 0.5) {
      float grassOff = t.a < 0.30 ? 1.0 : 0.0;
      float grassOn = t.a > 0.72 ? 1.0 : 0.0;
      if (grassOff > 0.5) {
        hide = 1.0;
      } else if (grassOn < 0.5) {
        // Match the grass feathered path border (+/-0.9u noise feather) so flowers nestle naturally along edges.
        vec2 featherShift = vec2(
          gFbm(wrapped * 0.42 + vec2(3.7, -5.1)) - 0.5,
          gFbm(wrapped * 0.42 + vec2(-8.3, 6.4)) - 0.5
        ) * 1.8;
        vec2 featheredUv = clamp((wrapped + featherShift + uWorldSize * 0.5) / uWorldSize, vec2(0.0), vec2(1.0));
        float pathBlend = mix(t.b, texture2D(uTerrainMap, featheredUv).b, 0.68);
        float pathLimit = uHasElevation > 0.5 ? 0.32 : 0.52;
        if (pathBlend > pathLimit) {
          float thinProb = smoothstep(pathLimit, 0.78, pathBlend);
          if (vFlowerKind < thinProb * 0.96) hide = 1.0;
        }
      }
    }

    if (hide < 0.999) {
      for (int i = 0; i < ${MAX_EXCLUSIONS}; i++) {
        if (float(i) >= uCullCount) break;
        vec4 c = uCull[i];
        vec2 cd = wrapped - c.xy;
        if (dot(cd, cd) < c.z * c.z) {
          hide = 1.0;
          break;
        }
      }
    }

    if (uClearingRadius > 0.01 && t.a <= 0.72) {
      float clear = 1.0 - smoothstep(uClearingRadius, uClearingRadius + 2.0, distance(wrapped, uClearingCenter));
      hide = max(hide, clear);
    }

    float visibleScale = rimFade * (1.0 - hide);
    if (visibleScale < 0.002) {
      vCol = vec3(0.0);
      vWorldPos = vec3(0.0);
      vPlayerAura = 0.0;
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }

    vec2 worldXZ = vec2(wrapped.x, -wrapped.y);
    // In typographic_strokes mode, organically cluster micro-blossom pockets across lit meadows.
    if (uGrassStyleMode > 0.5) {
      float clusterMask = gFbm(worldXZ * 0.32 + vec2(5.1, -2.7));
      if (clusterMask < 0.41) {
        vCol = vec3(0.0);
        vWorldPos = vec3(0.0);
        vPlayerAura = 0.0;
        gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        return;
      }
    }

    float blobTilt = evalVoronoiBlobWind(worldXZ, uTime, uWindSpeed);
    float sway = blobTilt * 0.075 * mix(0.85, uSwayAmp, 0.45) * mix(1.0, 0.55, uGrassStyleMode);
    float tw = 0.88 + 0.16 * sin(wrapped.x * 3.7 - wrapped.y * 2.9 + uTime * 2.1);
    vec3 baseCol = mix(uFlowerColor, uFlowerAccentColor, aIsAccent);
    // In typographic_strokes mode, keep crisp pale dew/blossom contrast while respecting live color pickers.
    if (uGrassStyleMode > 0.5) {
      baseCol = mix(baseCol, vec3(0.90, 0.96, 1.0), 0.24) * 0.96;
    }
    // Keep live-edited uFlowerColor / uFlowerAccentColor faithful across all biomes.
    float bloomLift = mix(0.92, 1.12, clamp((uFlowerDensity - 0.30) / 0.95, 0.0, 1.0));
    vCol = baseCol * aBright * tw * bloomLift;

    float distP = length(wrapped - uPlayerPos);
    float pAura = 1.0 - smoothstep(0.45, max(1.3, uPlayerAuraRadius), distP);
    vPlayerAura = pAura * pAura;

    // Part & dip wildflowers cleanly around the player, NPCs, enemies, bosses, and clones.
    vec2 fPush = vec2(0.0);
    float fFlatten = 0.0;
    float fRadiusMul = mix(1.0, 0.65, uGrassStyleMode);
    float fStrengthMul = mix(1.0, 0.55, uGrassStyleMode);
    for (int i = 0; i < ${MAX_GRASS_ACTORS}; i++) {
      if (float(i) >= uGrassActorCount) break;
      vec4 actor = uGrassActors[i];
      vec2 toFlower = wrapped - actor.xy;
      float dA = length(toFlower);
      float effRadius = actor.z * fRadiusMul;
      if (dA < effRadius) {
        float m = 1.0 - smoothstep(0.08, effRadius, dA);
        vec2 dirA = dA > 0.001 ? toFlower / dA : vec2(1.0, 0.0);
        float effW = actor.w * fStrengthMul;
        fPush += dirA * (m * effW * 0.85);
        fFlatten = max(fFlatten, m * clamp(effW * 1.25, 0.0, 1.0));
      }
    }
    float fPushLen = length(fPush);
    float fMaxPush = mix(0.80, 0.42, uGrassStyleMode);
    if (fPushLen > fMaxPush) {
      fPush *= fMaxPush / fPushLen;
    }

    // Place micro-blossoms at mid-to-upper grass height (0.75x..1.05x lush tuft height).
    float flowerHeightScale = uHeightScale * uGrassHeightScale;
    float avgTuftH = (0.38 * 0.88 / max(0.75, uGrassFineness)) * flowerHeightScale * flowerElevMul;
    float heightHash = clamp((aBright - 0.86) / 0.34, 0.0, 1.0);
    float liftH = uGrassStyleMode > 0.5
      ? avgTuftH * mix(0.75, 1.05, heightHash) * mix(1.0, 0.60, fFlatten)
      : ((0.38 / max(0.75, uGrassFineness)) * flowerHeightScale + mix(0.12, 0.22, heightHash)) * mix(1.0, 0.55, fFlatten);
    float styleSc = mix(1.0, 0.56, uGrassStyleMode);
    float sc = (uFlowerScale * styleSc / max(0.75, uGrassFineness * 0.72)) * visibleScale;
    vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
    vec3 camUp    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    vec3 anchor = vec3(wrapped.x + fPush.x, groundH + liftH, -(wrapped.y + fPush.y));
    vec3 wp = anchor + camRight * (position.x * sc + sway) + camUp * (position.y * sc * mix(1.0, 0.72, fFlatten));
    vWorldPos = wp;
    gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
  }
`;

const FLOWER_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;
  #include <packing>

  uniform sampler2D uGlyphTex;
  uniform float uGlyphCount;
  uniform float uLocalShadowLift;
  uniform float uGrassStyleMode;
  uniform vec4 uTorchLight;
  uniform sampler2D uDirShadowMap;
  uniform mat4 uDirShadowMatrix;
  uniform vec2 uDirShadowMapSize;
  uniform float uShadowBias;
  uniform float uHasDirShadow;

  varying vec2 vUv;
  varying float vGlyph;
  varying float vFlowerKind;
  varying vec3 vCol;
  varying vec3 vWorldPos;
  varying float vPlayerAura;

  float sampleDirectionalShadow(vec3 worldPos) {
    if (uHasDirShadow < 0.5) return 1.0;
    vec4 sc = uDirShadowMatrix * vec4(worldPos, 1.0);
    if (sc.w <= 0.0) return 1.0;
    vec3 proj = sc.xyz / sc.w;
    if (
      proj.x <= 0.02 || proj.x >= 0.98 ||
      proj.y <= 0.02 || proj.y >= 0.98 ||
      proj.z <= 0.0 || proj.z > 1.0
    ) {
      return 1.0;
    }
    float z = proj.z + uShadowBias;
    vec2 texel = 1.0 / max(uDirShadowMapSize, vec2(1.0));
    vec2 o = texel * 1.15;
    float s0 = step(z, unpackRGBAToDepth(texture2D(uDirShadowMap, proj.xy + vec2(-o.x, -o.y))));
    float s1 = step(z, unpackRGBAToDepth(texture2D(uDirShadowMap, proj.xy + vec2( o.x, -o.y))));
    float s2 = step(z, unpackRGBAToDepth(texture2D(uDirShadowMap, proj.xy + vec2(-o.x,  o.y))));
    float s3 = step(z, unpackRGBAToDepth(texture2D(uDirShadowMap, proj.xy + vec2( o.x,  o.y))));
    float rawShadow = (s0 + s1 + s2 + s3) * 0.25;
    float edgeDist = min(min(proj.x - 0.02, 0.98 - proj.x), min(proj.y - 0.02, 0.98 - proj.y));
    float frustumFade = smoothstep(0.0, 0.05, edgeDist) * (1.0 - smoothstep(0.95, 1.0, proj.z));
    return mix(1.0, rawShadow, frustumFade);
  }

  void main() {
    if (uGrassStyleMode > 0.5) {
      // Procedural SDF micro-blossoms: ~60% crisp hollow 'o' ring, ~40% crisp '·' pinpoint dot.
      float dist = length(vUv - vec2(0.5));
      if (vFlowerKind < 0.60) {
        if (abs(dist - 0.34) > 0.12) discard;
      } else {
        if (dist > 0.22) discard;
      }
    } else {
      vec2 atlasUv = vec2((vGlyph + vUv.x) / uGlyphCount, vUv.y);
      float a = texture2D(uGlyphTex, atlasUv).a;
      if (a < 0.32) discard;
    }

    float dirShadow = sampleDirectionalShadow(vWorldPos);
    float sharpDirShadow = uGrassStyleMode > 0.5
      ? smoothstep(0.14, 0.86, dirShadow)
      : dirShadow;
    float shadowLiftCap = min(uLocalShadowLift, 0.10) * vPlayerAura;
    float effectiveShadow = min(1.0, sharpDirShadow + (1.0 - sharpDirShadow) * shadowLiftCap);
    float shadowMult = mix(uGrassStyleMode > 0.5 ? 0.14 : 0.45, 1.0, effectiveShadow);
    vec3 outCol = vCol * shadowMult;
    if (uTorchLight.w > 0.001) {
      float tDist = length(vWorldPos - uTorchLight.xyz);
      float tAtten = pow(clamp(1.0 - tDist / 17.0, 0.0, 1.0), 1.65) * uTorchLight.w;
      outCol += vec3(1.0, 0.68, 0.29) * (tAtten * 0.52);
    }
    // Clamp blossom luminance safely <= 1.05 luma so flower pops read crisply without bloom blowout.
    float fLum = dot(outCol, vec3(0.299, 0.587, 0.114));
    if (fLum > 1.05) {
      outCol *= 1.05 / max(fLum, 0.0001);
    }
    gl_FragColor = vec4(outCol, 1.0);
  }
`;

/**
 * Engine V2.2 dense typographic grass carpet (4-6 straight \ | / blades per quad on a
 * jittered uniform grid, domain-warped Voronoi cellular wind blobs, inverted base-to-tip
 * gradient, and real directional shadow-map 4-tap PCF reception) plus o * · wildflowers.
 */
export class GrassLayer implements IRenderLayer {
  public readonly object3D = new THREE.Group();
  private readonly foliageAtlas: THREE.CanvasTexture;
  private readonly fallbackShadowTex: THREE.DataTexture;
  private readonly mesh: THREE.Mesh;
  private readonly flowers: THREE.Mesh;
  private readonly grassGeo: THREE.InstancedBufferGeometry;
  private readonly flowerGeo: THREE.InstancedBufferGeometry;
  private readonly material: THREE.ShaderMaterial;
  private readonly flowerMaterial: THREE.ShaderMaterial;
  private readonly maxPlaced: number;

  // Full-map exclusion / dark-spot lists with zero-allocation top-K spatial selection around the player.
  private allDarkSpots: GrassDarkSpot[] = [];
  private allExclusions: GrassExclusion[] = [];
  private readonly nearestDarkSpots: GrassDarkSpot[] = [];
  private readonly nearestDarkDistSq = new Float64Array(MAX_DARK_SPOTS);
  private readonly nearestExclusions: GrassExclusion[] = [];
  private readonly nearestExclDistSq = new Float64Array(MAX_EXCLUSIONS);
  private lastSpatialX = Number.POSITIVE_INFINITY;
  private lastSpatialY = Number.POSITIVE_INFINITY;
  private spatialDirty = true;

  constructor(terrain: TerrainGrid, options: GrassOptions = {}, count = MAX_GRASS_BLADES, areaSize = GRASS_RING) {
    const cfg = options.config ?? V2_RENDER_DEFAULTS;
    const atlas = buildTypographicFoliageAtlas();
    this.foliageAtlas = atlas.texture;
    this.fallbackShadowTex = createFallbackShadowTexture();

    // Keep performant 126x126 uniform grid budget (~14,817 active quads at packing 2.8, up to 15,876).
    const totalBlades = Math.min(MAX_GRASS_BLADES, Math.max(count, MAX_GRASS_BLADES));

    // 1. 4-blade staggered curved grass tufts (4x visual density at the same instance count)
    const tuftGeo = buildStaggeredTuftGeometry();
    this.grassGeo = new THREE.InstancedBufferGeometry();
    this.grassGeo.index = tuftGeo.index;
    this.grassGeo.attributes.position = tuftGeo.attributes.position;
    this.grassGeo.attributes.uv = tuftGeo.attributes.uv;
    this.grassGeo.attributes.aBladeMeta = tuftGeo.attributes.aBladeMeta;

    const offsets = new Float32Array(totalBlades * 3);
    const scales = new Float32Array(totalBlades);
    const varieties = new Float32Array(totalBlades);
    const leans = new Float32Array(totalBlades);
    const sizeVars = new Float32Array(totalBlades * 2);

    let seed = 2026;
    const rand = (): number => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    const halfArea = areaSize * 0.5;
    const wrapCoord = (v: number): number => {
      const r = (((v + halfArea) % areaSize) + areaSize) % areaSize;
      return r - halfArea;
    };

    // Build strongly jittered + FBM-clumped scatter indices and Fisher-Yates shuffle them so any
    // instanceCount slice covers the entire ring evenly with zero horizontal or vertical grid rows.
    const gridSide = Math.ceil(Math.sqrt(totalBlades));
    const cellStep = areaSize / gridSide;
    const order = new Uint32Array(totalBlades);
    for (let i = 0; i < totalBlades; i++) order[i] = i;
    for (let i = totalBlades - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const tmp = order[i];
      order[i] = order[j];
      order[j] = tmp;
    }

    const maxLeanRad = (10 * Math.PI) / 180;
    for (let idx = 0; idx < totalBlades; idx++) {
      const cell = order[idx];
      const gxi = cell % gridSide;
      const gyi = Math.floor(cell / gridSide);
      const baseX = -halfArea + (gxi + 0.5 + (rand() - 0.5) * 0.96) * cellStep;
      const baseY = -halfArea + (gyi + 0.5 + (rand() - 0.5) * 0.96) * cellStep;
      const clumpDx = (cpuFbm2(baseX * 0.19 + 4.1, baseY * 0.19 - 2.3) - 0.5) * cellStep * 1.15;
      const clumpDy = (cpuFbm2(baseX * 0.19 - 6.7, baseY * 0.19 + 5.9) - 0.5) * cellStep * 1.15;
      const gx = wrapCoord(baseX + clumpDx);
      const gy = wrapCoord(baseY + clumpDy);

      offsets[idx * 3 + 0] = gx;
      offsets[idx * 3 + 1] = 0.0;
      offsets[idx * 3 + 2] = -gy;

      scales[idx] = 0.86 + rand() * 0.34;
      varieties[idx] = rand();
      leans[idx] = (rand() * 2.0 - 1.0) * maxLeanRad;
      sizeVars[idx * 2 + 0] = 0.92 + rand() * 0.28;
      sizeVars[idx * 2 + 1] = 0.82 + rand() * 0.42;
    }

    this.grassGeo.setAttribute('aOffset', new THREE.InstancedBufferAttribute(offsets, 3));
    this.grassGeo.setAttribute('aScale', new THREE.InstancedBufferAttribute(scales, 1));
    this.grassGeo.setAttribute('aVariety', new THREE.InstancedBufferAttribute(varieties, 1));
    this.grassGeo.setAttribute('aLean', new THREE.InstancedBufferAttribute(leans, 1));
    this.grassGeo.setAttribute('aSizeVar', new THREE.InstancedBufferAttribute(sizeVars, 2));
    this.maxPlaced = totalBlades;
    this.grassGeo.instanceCount = this.computeInstanceCount(cfg.grassPacking);

    const darkSpotUniforms = new Float32Array(MAX_DARK_SPOTS * 4);
    const cullUniforms = new Float32Array(MAX_EXCLUSIONS * 4);
    const actorUniforms = new Float32Array(MAX_GRASS_ACTORS * 4);
    actorUniforms[2] = 1.65;
    actorUniforms[3] = 0.46;

    this.material = new THREE.ShaderMaterial({
      vertexShader: GRASS_VERTEX_SHADER,
      fragmentShader: GRASS_FRAGMENT_SHADER,
      uniforms: {
        uGlyphTex: { value: this.foliageAtlas },
        uGlyphCount: { value: atlas.count },
        uTime: { value: 0 },
        uPlayerPos: { value: new THREE.Vector2(0, 0) },
        uRing: { value: areaSize },
        uTerrainMap: { value: terrain.texture },
        uHeightMap: { value: terrain.heightTex },
        uHeightMin: { value: terrain.heightMin },
        uHeightMax: { value: terrain.heightMax },
        uHasElevation: { value: terrain.hasElevation ? 1.0 : 0.0 },
        uWorldSize: { value: terrain.worldSize },
        uSdfRange: { value: SDF_RANGE },
        uCull: { value: cullUniforms },
        uCullCount: { value: 0 },
        uDarkSpots: { value: darkSpotUniforms },
        uDarkCount: { value: 0 },
        uGrassActors: { value: actorUniforms },
        uGrassActorCount: { value: 1 },
        uGrassBaseColor: { value: options.foliageBase?.clone() ?? new THREE.Color(cfg.grassBaseColor) },
        uGrassTipColor: { value: options.foliageTip?.clone() ?? new THREE.Color(cfg.grassTipColor) },
        uOverallLightColor: {
          value: options.overallLightColor?.clone() ?? new THREE.Color(cfg.overallLightColor),
        },
        uAmbientTintColor: {
          value: options.ambientTintColor?.clone() ?? new THREE.Color(cfg.ambientTintColor),
        },
        uLightDir: {
          value: new THREE.Vector3(
            Math.cos(THREE.MathUtils.degToRad(cfg.keyLightElevation)) *
              Math.sin(THREE.MathUtils.degToRad(cfg.keyLightAzimuth)),
            Math.sin(THREE.MathUtils.degToRad(cfg.keyLightElevation)),
            Math.cos(THREE.MathUtils.degToRad(cfg.keyLightElevation)) *
              Math.cos(THREE.MathUtils.degToRad(cfg.keyLightAzimuth)),
          ).normalize(),
        },
        uKeyLightIntensity: { value: cfg.keyLightIntensity },
        uHeightScale: { value: options.heightScale ?? 1.0 },
        uGrassHeightScale: { value: options.grassHeightScale ?? 1.0 },
        uSwayAmp: { value: options.swayAmp ?? 1.0 },
        uClearingCenter: {
          value: new THREE.Vector2(options.clearingCenter?.x ?? 0, options.clearingCenter?.y ?? 0),
        },
        uClearingRadius: { value: options.clearingRadius ?? 0 },
        uWindSpeed: { value: cfg.windSpeed },
        uGrassFineness: { value: cfg.grassFineness },
        uGrassPacking: { value: cfg.grassPacking },
        uPlayerAuraRadius: { value: cfg.playerAuraRadius },
        uPlayerAuraIntensity: { value: cfg.playerAuraIntensity },
        uLocalShadowLift: { value: cfg.localShadowLift },
        uUnifiedFoliage: { value: cfg.asciiUnifiedFoliage ? 1.0 : 0.0 },
        uGrassStyleMode: { value: cfg.grassStyleMode === 'typographic_strokes' ? 1.0 : 0.0 },
        uStrictCliffGrass: { value: options.strictCliffExclusion ? 1.0 : 0.0 },
        uTorchLight: { value: new THREE.Vector4(0, 1.38, 0, 0) },
        uDirShadowMap: { value: this.fallbackShadowTex },
        uDirShadowMatrix: { value: new THREE.Matrix4() },
        uDirShadowMapSize: { value: new THREE.Vector2(2048, 2048) },
        uShadowBias: { value: -0.00045 },
        uHasDirShadow: { value: 0.0 },
      },
      transparent: false,
      depthTest: true,
      depthWrite: true,
    });

    this.mesh = new THREE.Mesh(this.grassGeo, this.material);
    this.mesh.frustumCulled = false;
    this.object3D.add(this.mesh);

    // 2. Tiny Pinpoint Wildflowers & Dewdrops (o · o) — fixed Fisher-Yates shuffled pool
    //    with subtle pairing/clumping so micro-blossoms scatter naturally across lit meadows.
    const flowerDensity = options.flowerDensity ?? 1.0;
    const flowerScale = options.flowerScale ?? 1.0;
    const flowerCount = MAX_FLOWER_INSTANCES;
    const fQuad = new THREE.PlaneGeometry(0.24, 0.24);
    this.flowerGeo = new THREE.InstancedBufferGeometry();
    this.flowerGeo.index = fQuad.index;
    this.flowerGeo.attributes.position = fQuad.attributes.position;
    this.flowerGeo.attributes.uv = fQuad.attributes.uv;

    const fOffsets = new Float32Array(flowerCount * 3);
    const fGlyph = new Float32Array(flowerCount);
    const fAccent = new Float32Array(flowerCount);
    const fBright = new Float32Array(flowerCount);

    const warm = options.warmWildflowers === true;
    const accentChance = warm ? 0.48 : 0.28;

    const fGridSide = Math.ceil(Math.sqrt(flowerCount));
    const fCellStep = areaSize / fGridSide;
    const fOrder = new Uint32Array(flowerCount);
    for (let i = 0; i < flowerCount; i++) fOrder[i] = i;
    for (let i = flowerCount - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const tmp = fOrder[i];
      fOrder[i] = fOrder[j];
      fOrder[j] = tmp;
    }

    let prevFx = 0;
    let prevFy = 0;
    for (let idx = 0; idx < flowerCount; idx++) {
      let fx: number;
      let fy: number;
      if (idx > 0 && rand() < 0.45) {
        // Pair/clump cleanly beside the previous blossom (o · o clusters).
        const ang = rand() * Math.PI * 2;
        const rad = 0.28 + rand() * 0.50;
        fx = wrapCoord(prevFx + Math.cos(ang) * rad);
        fy = wrapCoord(prevFy + Math.sin(ang) * rad);
      } else {
        const cell = fOrder[idx];
        const gxi = cell % fGridSide;
        const gyi = Math.floor(cell / fGridSide);
        const fBaseX = -halfArea + (gxi + 0.5 + (rand() - 0.5) * 0.96) * fCellStep;
        const fBaseY = -halfArea + (gyi + 0.5 + (rand() - 0.5) * 0.96) * fCellStep;
        fx = wrapCoord(fBaseX);
        fy = wrapCoord(fBaseY);
      }
      prevFx = fx;
      prevFy = fy;

      fOffsets[idx * 3 + 0] = fx;
      fOffsets[idx * 3 + 1] = 0.03;
      fOffsets[idx * 3 + 2] = -fy;

      const rt = rand();
      if (warm) {
        fGlyph[idx] = rt < 0.36 ? 5.0 : rt < 0.72 ? 6.0 : 7.0;
      } else {
        fGlyph[idx] = rt < 0.52 ? 7.0 : rt < 0.84 ? 5.0 : 6.0;
      }
      fAccent[idx] = rand() < accentChance ? 1.0 : 0.0;
      fBright[idx] = 0.86 + rand() * 0.34;
    }

    this.flowerGeo.setAttribute('aOffset', new THREE.InstancedBufferAttribute(fOffsets, 3));
    this.flowerGeo.setAttribute('aGlyph', new THREE.InstancedBufferAttribute(fGlyph, 1));
    this.flowerGeo.setAttribute('aIsAccent', new THREE.InstancedBufferAttribute(fAccent, 1));
    this.flowerGeo.setAttribute('aBright', new THREE.InstancedBufferAttribute(fBright, 1));
    this.flowerGeo.instanceCount = this.computeFlowerCount(flowerDensity);

    const defaultFlowerPrimary = warm
      ? new THREE.Color('#ffcf86')
      : new THREE.Color(cfg.flowerColor);
    const defaultFlowerAccent = warm
      ? new THREE.Color('#c02e2a')
      : new THREE.Color(cfg.flowerAccentColor);
    const defaultFlowerTint = options.flowerTint?.clone() ?? defaultFlowerPrimary.clone();

    const flowerCullUniforms = new Float32Array(MAX_EXCLUSIONS * 4);
    const flowerActorUniforms = new Float32Array(MAX_GRASS_ACTORS * 4);
    flowerActorUniforms[2] = 1.65;
    flowerActorUniforms[3] = 0.46;
    this.flowerMaterial = new THREE.ShaderMaterial({
      vertexShader: FLOWER_VERTEX_SHADER,
      fragmentShader: FLOWER_FRAGMENT_SHADER,
      uniforms: {
        uGlyphTex: { value: this.foliageAtlas },
        uGlyphCount: { value: atlas.count },
        uTime: { value: 0 },
        uWindSpeed: { value: cfg.windSpeed },
        uGrassFineness: { value: cfg.grassFineness },
        uHeightScale: { value: options.heightScale ?? 1.0 },
        uGrassHeightScale: { value: options.grassHeightScale ?? 1.0 },
        uSwayAmp: { value: options.swayAmp ?? 1.0 },
        uPlayerPos: { value: new THREE.Vector2(0, 0) },
        uRing: { value: areaSize },
        uTerrainMap: { value: terrain.texture },
        uHeightMap: { value: terrain.heightTex },
        uHeightMin: { value: terrain.heightMin },
        uHeightMax: { value: terrain.heightMax },
        uHasElevation: { value: terrain.hasElevation ? 1.0 : 0.0 },
        uWorldSize: { value: terrain.worldSize },
        uSdfRange: { value: SDF_RANGE },
        uCull: { value: flowerCullUniforms },
        uCullCount: { value: 0 },
        uGrassActors: { value: flowerActorUniforms },
        uGrassActorCount: { value: 1 },
        uClearingCenter: {
          value: new THREE.Vector2(options.clearingCenter?.x ?? 0, options.clearingCenter?.y ?? 0),
        },
        uClearingRadius: { value: options.clearingRadius ?? 0 },
        uFlowerColor: { value: options.flowerColor?.clone() ?? defaultFlowerPrimary },
        uFlowerAccentColor: { value: options.flowerAccentColor?.clone() ?? defaultFlowerAccent },
        uFlowerTint: { value: defaultFlowerTint },
        uFlowerScale: { value: flowerScale },
        uFlowerDensity: { value: flowerDensity },
        uPlayerAuraRadius: { value: cfg.playerAuraRadius },
        uLocalShadowLift: { value: cfg.localShadowLift },
        uGrassStyleMode: { value: cfg.grassStyleMode === 'typographic_strokes' ? 1.0 : 0.0 },
        uStrictCliffGrass: { value: options.strictCliffExclusion ? 1.0 : 0.0 },
        uTorchLight: { value: new THREE.Vector4(0, 1.38, 0, 0) },
        uDirShadowMap: { value: this.fallbackShadowTex },
        uDirShadowMatrix: { value: new THREE.Matrix4() },
        uDirShadowMapSize: { value: new THREE.Vector2(2048, 2048) },
        uShadowBias: { value: -0.00045 },
        uHasDirShadow: { value: 0.0 },
      },
      transparent: false,
      depthTest: true,
      depthWrite: false,
    });

    this.flowers = new THREE.Mesh(this.flowerGeo, this.flowerMaterial);
    this.flowers.frustumCulled = false;
    this.object3D.add(this.flowers);
  }

  /** Bind the primary directional light's shadow map, projection matrix, map size, and bias. */
  public setDirectionalShadow(
    shadowMap: THREE.Texture | null,
    shadowMatrix: THREE.Matrix4,
    mapSize: THREE.Vector2,
    bias: number,
  ): void {
    const tex = shadowMap ?? this.fallbackShadowTex;
    const hasShadow = shadowMap ? 1.0 : 0.0;

    const gu = this.material.uniforms;
    gu.uDirShadowMap.value = tex;
    gu.uDirShadowMatrix.value = shadowMatrix;
    (gu.uDirShadowMapSize.value as THREE.Vector2).copy(mapSize);
    gu.uShadowBias.value = bias;
    gu.uHasDirShadow.value = hasShadow;

    const fu = this.flowerMaterial.uniforms;
    fu.uDirShadowMap.value = tex;
    fu.uDirShadowMatrix.value = shadowMatrix;
    (fu.uDirShadowMapSize.value as THREE.Vector2).copy(mapSize);
    fu.uShadowBias.value = bias;
    fu.uHasDirShadow.value = hasShadow;
  }

  /** Shadow footprints that darken the grass (trees, ruin walls, props). */
  public setDarkSpots(spots: GrassDarkSpot[]): void {
    this.allDarkSpots = spots;
    this.spatialDirty = true;
    this.refreshNearestSpatial(
      (this.material.uniforms.uPlayerPos.value as THREE.Vector2).x,
      (this.material.uniforms.uPlayerPos.value as THREE.Vector2).y,
    );
  }

  /** Solid structural footprints whose grass blades + wildflowers are hidden (open courtyards stay grassy). */
  public setBuildingExclusions(exclusions: GrassExclusion[]): void {
    this.allExclusions = exclusions;
    this.spatialDirty = true;
    this.refreshNearestSpatial(
      (this.material.uniforms.uPlayerPos.value as THREE.Vector2).x,
      (this.material.uniforms.uPlayerPos.value as THREE.Vector2).y,
    );
  }

  /** Zero-allocation top-K selection of nearest exclusions & dark spots around the player's 36x36 grass ring. */
  private refreshNearestSpatial(px: number, py: number): void {
    const spots = this.nearestDarkSpots;
    const spotDists = this.nearestDarkDistSq;
    spots.length = 0;
    for (let i = 0; i < this.allDarkSpots.length; i++) {
      const s = this.allDarkSpots[i];
      const dx = s.x - px;
      const dy = s.y - py;
      const dSq = dx * dx + dy * dy;
      const count = spots.length;
      if (count < MAX_DARK_SPOTS) {
        let pos = count;
        while (pos > 0 && dSq < spotDists[pos - 1]) {
          spots[pos] = spots[pos - 1];
          spotDists[pos] = spotDists[pos - 1];
          pos--;
        }
        spots[pos] = s;
        spotDists[pos] = dSq;
      } else if (dSq < spotDists[MAX_DARK_SPOTS - 1]) {
        let pos = MAX_DARK_SPOTS - 1;
        while (pos > 0 && dSq < spotDists[pos - 1]) {
          spots[pos] = spots[pos - 1];
          spotDists[pos] = spotDists[pos - 1];
          pos--;
        }
        spots[pos] = s;
        spotDists[pos] = dSq;
      }
    }

    const darkVal = this.material.uniforms.uDarkSpots.value as Float32Array;
    for (let i = 0; i < spots.length; i++) {
      const s = spots[i];
      darkVal[i * 4 + 0] = s.x;
      darkVal[i * 4 + 1] = s.y;
      darkVal[i * 4 + 2] = s.radius;
      darkVal[i * 4 + 3] = s.strength;
    }
    this.material.uniforms.uDarkCount.value = spots.length;

    const excls = this.nearestExclusions;
    const exclDists = this.nearestExclDistSq;
    excls.length = 0;
    for (let i = 0; i < this.allExclusions.length; i++) {
      const e = this.allExclusions[i];
      const dx = e.x - px;
      const dy = e.y - py;
      const dSq = dx * dx + dy * dy;
      const count = excls.length;
      if (count < MAX_EXCLUSIONS) {
        let pos = count;
        while (pos > 0 && dSq < exclDists[pos - 1]) {
          excls[pos] = excls[pos - 1];
          exclDists[pos] = exclDists[pos - 1];
          pos--;
        }
        excls[pos] = e;
        exclDists[pos] = dSq;
      } else if (dSq < exclDists[MAX_EXCLUSIONS - 1]) {
        let pos = MAX_EXCLUSIONS - 1;
        while (pos > 0 && dSq < exclDists[pos - 1]) {
          excls[pos] = excls[pos - 1];
          exclDists[pos] = exclDists[pos - 1];
          pos--;
        }
        excls[pos] = e;
        exclDists[pos] = dSq;
      }
    }

    this.writeExclusions(this.material, excls);
    this.writeExclusions(this.flowerMaterial, excls);
    this.lastSpatialX = px;
    this.lastSpatialY = py;
    this.spatialDirty = false;
  }

  /** Live-update the blade base/tip colours (Palette Studio). */
  public setFoliageColors(base: THREE.Color, tip: THREE.Color): void {
    (this.material.uniforms.uGrassBaseColor.value as THREE.Color).copy(base);
    (this.material.uniforms.uGrassTipColor.value as THREE.Color).copy(tip);
  }

  /** Live-update wildflower primary & accent colours (Palette Studio). */
  public setFlowerColors(primary: THREE.Color, accent: THREE.Color): void {
    (this.flowerMaterial.uniforms.uFlowerColor.value as THREE.Color).copy(primary);
    (this.flowerMaterial.uniforms.uFlowerAccentColor.value as THREE.Color).copy(accent);
    (this.flowerMaterial.uniforms.uFlowerTint.value as THREE.Color).copy(primary);
  }

  /** Live-update directional & ambient light tints from the active theme/palette. */
  public setLightingColors(overall: THREE.Color, ambient: THREE.Color): void {
    (this.material.uniforms.uOverallLightColor.value as THREE.Color).copy(overall);
    (this.material.uniforms.uAmbientTintColor.value as THREE.Color).copy(ambient);
  }

  /** Live-update normalized directional moonlight vector for grass-tip glints (zero allocations). */
  public setKeyLightDir(dir: THREE.Vector3): void {
    (this.material.uniforms.uLightDir.value as THREE.Vector3).copy(dir).normalize();
  }

  private computeInstanceCount(packing: number): number {
    const norm = THREE.MathUtils.clamp(packing / 8.0, 0.08, 1.0);
    const t = Math.pow(norm, 0.86);
    return Math.min(this.maxPlaced, Math.max(1200, Math.floor(this.maxPlaced * t)));
  }

  private computeFlowerCount(density: number): number {
    return Math.min(MAX_FLOWER_INSTANCES, Math.max(120, Math.round(1100 * density)));
  }

  /** Update progressive "Wilted Flower" bloom uniforms with zero geometry rebuilds. */
  public setFlowerBloom(density: number, scale: number, tint: THREE.Color): void {
    this.flowerMaterial.uniforms.uFlowerDensity.value = density;
    this.flowerMaterial.uniforms.uFlowerScale.value = scale;
    (this.flowerMaterial.uniforms.uFlowerTint.value as THREE.Color).copy(tint);
    this.flowerGeo.instanceCount = this.computeFlowerCount(density);
  }

  public setConfig(config: Readonly<V2RenderConfig>): void {
    this.material.uniforms.uWindSpeed.value = config.windSpeed;
    this.material.uniforms.uGrassFineness.value = config.grassFineness;
    this.material.uniforms.uGrassPacking.value = config.grassPacking;
    this.material.uniforms.uKeyLightIntensity.value = config.keyLightIntensity;
    this.material.uniforms.uPlayerAuraRadius.value = config.playerAuraRadius;
    this.material.uniforms.uPlayerAuraIntensity.value = config.playerAuraIntensity;
    this.material.uniforms.uLocalShadowLift.value = config.localShadowLift;
    this.material.uniforms.uUnifiedFoliage.value = config.asciiUnifiedFoliage ? 1.0 : 0.0;
    const isTypoStrokes = config.grassStyleMode === 'typographic_strokes' ? 1.0 : 0.0;
    this.material.uniforms.uGrassStyleMode.value = isTypoStrokes;

    this.flowerMaterial.uniforms.uWindSpeed.value = config.windSpeed;
    this.flowerMaterial.uniforms.uGrassFineness.value = config.grassFineness;
    this.flowerMaterial.uniforms.uPlayerAuraRadius.value = config.playerAuraRadius;
    this.flowerMaterial.uniforms.uLocalShadowLift.value = config.localShadowLift;
    this.flowerMaterial.uniforms.uGrassStyleMode.value = isTypoStrokes;
    (this.flowerMaterial.uniforms.uFlowerColor.value as THREE.Color).set(config.flowerColor);
    (this.flowerMaterial.uniforms.uFlowerAccentColor.value as THREE.Color).set(config.flowerAccentColor);

    this.grassGeo.instanceCount = this.computeInstanceCount(config.grassPacking);
  }

  private writeExclusions(material: THREE.ShaderMaterial, exclusions: GrassExclusion[]): void {
    const value = material.uniforms.uCull.value as Float32Array;
    const count = Math.min(exclusions.length, MAX_EXCLUSIONS);
    for (let i = 0; i < count; i++) {
      const e = exclusions[i];
      value[i * 4 + 0] = e.x;
      value[i * 4 + 1] = e.y;
      value[i * 4 + 2] = e.radius;
      value[i * 4 + 3] = 0;
    }
    material.uniforms.uCullCount.value = count;
  }

  /** Update dynamic grass-parting actors (player, NPCs, enemies, bosses, clones) with zero allocations. */
  public setActors(packed: Float32Array, count: number): void {
    const clamped = Math.max(0, Math.min(MAX_GRASS_ACTORS, count | 0));
    const grassArr = this.material.uniforms.uGrassActors.value as Float32Array;
    const flowerArr = this.flowerMaterial.uniforms.uGrassActors.value as Float32Array;
    const len = clamped * 4;
    for (let i = 0; i < len; i++) {
      const v = packed[i];
      grassArr[i] = v;
      flowerArr[i] = v;
    }
    this.material.uniforms.uGrassActorCount.value = clamped;
    this.flowerMaterial.uniforms.uGrassActorCount.value = clamped;
  }

  /** Sync dynamic handheld torch world position & flicker intensity (`0` when stowed, zero allocs). */
  public setTorchLight(wx: number, wy: number, wz: number, strength: number): void {
    (this.material.uniforms.uTorchLight.value as THREE.Vector4).set(wx, wy, wz, strength);
    (this.flowerMaterial.uniforms.uTorchLight.value as THREE.Vector4).set(wx, wy, wz, strength);
  }

  public update(ctx: FrameContext): void {
    const px = ctx.playerPos.x;
    const py = ctx.playerPos.y;
    (this.material.uniforms.uPlayerPos.value as THREE.Vector2).set(px, py);
    this.material.uniforms.uTime.value = ctx.elapsed;
    (this.flowerMaterial.uniforms.uPlayerPos.value as THREE.Vector2).set(px, py);
    this.flowerMaterial.uniforms.uTime.value = ctx.elapsed;

    const dx = px - this.lastSpatialX;
    const dy = py - this.lastSpatialY;
    if (this.spatialDirty || dx * dx + dy * dy > 1.0) {
      this.refreshNearestSpatial(px, py);
    }
  }

  public dispose(): void {
    this.grassGeo.dispose();
    this.material.dispose();
    this.flowerGeo.dispose();
    this.flowerMaterial.dispose();
    this.foliageAtlas.dispose();
    this.fallbackShadowTex.dispose();
  }
}
