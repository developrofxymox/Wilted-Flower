import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { TerrainGrid } from '../core/TerrainGrid';
import {
  generateDungeonLayout,
  type DungeonEntrance,
  type DungeonLayout,
  type GeneratedLevel1World,
  type RoadPillarPlacement,
  type RuinPad,
  type StonePlacement,
} from '../world/ProceduralWorldGen';
import {
  applyV2SurfacePatch,
  untrackV2Materials,
  type ProceduralNormalKind,
} from './ProceduralNormals';

/** Shared coordinates for the flat (y = 0) 18 x 22 off-map Mini-Dungeon chamber. */
export const DUNGEON_CHAMBER = {
  centerX: 240,
  centerZ: 0,
  width: 18,
  length: 22,
  spawnX: 240,
  spawnZ: -7.5,
  exitArchX: 240,
  exitArchZ: -10.4,
  guardX: 240,
  guardZ: -1.2,
  loreX: 235.6,
  loreZ: 3.8,
  boonX: 240,
  boonZ: 5.4,
} as const;

export interface OutdoorTorchSocket {
  x: number;
  /** Gameplay North-South coordinate (`-worldZ` in Three.js). */
  z: number;
  /** World-space flame height above Y = 0. */
  y: number;
}

export interface ProceduralStructuresOptions {
  /** Extra outdoor dungeon entrance archway (used on non-valley Level 3 wheatfield). */
  extraDungeonEntrance?: DungeonEntrance | null;
  /** Whether to batch the off-map procedural dungeon into the same <= 5 draw calls. */
  includeOffMapChamber?: boolean;
  /** Pre-generated procedural dungeon layout (falls back to `generateDungeonLayout(seed, levelIndex)`). */
  dungeonLayout?: DungeonLayout | null;
  /** 1-based level index used for deterministic dungeon layout selection when `dungeonLayout` is omitted. */
  levelIndex?: number;
  /** Seed fallback when `world` is null (Level 3 wheatfield). */
  seed?: number;
}

export interface ProceduralWorldBuildResult {
  root: THREE.Group;
  colliders: Array<{ x: number; y: number; radius: number }>;
  grassExclusions: Array<{ x: number; y: number; radius: number }>;
  grassDarkSpots: Array<{ x: number; y: number; radius: number; strength: number }>;
  outdoorTorchSockets: OutdoorTorchSocket[];
  dispose: () => void;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function configureAntialiasedNormalMap(mat: THREE.MeshStandardMaterial): void {
  const map = mat.normalMap;
  if (!map) return;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.generateMipmaps = true;
  map.anisotropy = Math.max(map.anisotropy, 4);
  map.needsUpdate = true;
}

/**
 * Apply the locked V2.2 tonal compression (~0.16 readable dark floor, ~0.72 highlight shoulder)
 * so ruins, pillars, and river boulders render with crisp stepped ASCII relief and zero flicker.
 */
function applyV2TonalCompression(mat: THREE.MeshStandardMaterial): void {
  const prevCompile = mat.onBeforeCompile;
  const prevKey = mat.customProgramCacheKey;
  mat.customProgramCacheKey = () => `${prevKey.call(mat)}|v22-ruin-tonal-lod`;
  mat.onBeforeCompile = (shader, renderer) => {
    prevCompile.call(mat, shader, renderer);
    const snippet = `
      {
        vec3 assetCol = max(outgoingLight, vec3(0.0));
        vec3 baseTint = max(diffuseColor.rgb, vec3(0.14, 0.16, 0.18));
        vec3 shadowFloor = mix(vec3(0.0075, 0.0085, 0.0105), baseTint * 0.036, 0.45);
        assetCol = max(assetCol, shadowFloor);
        assetCol = assetCol / (vec3(1.0) + assetCol * 0.55);
        float assetLuma = dot(assetCol, vec3(0.299, 0.587, 0.114));
        if (assetLuma > 0.72) {
          assetCol *= 0.72 / max(assetLuma, 0.001);
        }
        outgoingLight = assetCol;
      }
    `;
    if (shader.fragmentShader.includes('#include <opaque_fragment>')) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `${snippet}\n#include <opaque_fragment>`,
      );
    }
  };
  mat.needsUpdate = true;
}

function createPatchedMaterial(
  colorHex: number,
  normalKind: ProceduralNormalKind,
  normalScale: number,
  roughness: number,
  metalness = 0.04,
  vertexColors = false,
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: colorHex,
    roughness,
    metalness,
    flatShading: true,
    vertexColors,
  });
  mat.userData.baseColor = mat.color.clone();
  applyV2SurfacePatch(mat, {
    normalKind,
    normalScale,
    isCharacter: false,
    isTreeCanopy: false,
  });
  configureAntialiasedNormalMap(mat);
  applyV2TonalCompression(mat);
  return mat;
}

/**
 * Normalize any procedural ruin geometry to a clean non-indexed layout with
 * identical attributes (`position`, `normal`, `uv`, RGB Float32 `color`) so
 * `mergeGeometries` always succeeds with zero attribute mismatches.
 */
function normalizeRuinGeometry(src: THREE.BufferGeometry): THREE.BufferGeometry {
  const geo = src.index ? src.toNonIndexed() : src.clone();

  // Strip any stray attributes outside the strict merge schema.
  for (const attrName of Object.keys(geo.attributes)) {
    if (
      attrName !== 'position' &&
      attrName !== 'normal' &&
      attrName !== 'uv' &&
      attrName !== 'color'
    ) {
      geo.deleteAttribute(attrName);
    }
  }

  const pos = geo.attributes.position as THREE.BufferAttribute;
  const count = pos.count;

  if (!geo.attributes.normal) {
    geo.computeVertexNormals();
  }

  if (!geo.attributes.uv) {
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  }

  const existingColor = geo.attributes.color as THREE.BufferAttribute | undefined;
  if (!existingColor || existingColor.itemSize !== 3 || existingColor.count !== count) {
    const colors = new Float32Array(count * 3);
    colors.fill(1.0);
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  }

  return geo;
}

/**
 * Bake subtle crevice ambient occlusion into vertex RGB colors across the bottom 25%
 * of `[yMin, yMax]` so ruin walls, plinths, buttresses, and columns sit grounded
 * in the hills and catch stepped ASCII shading.
 */
function applyCreviceAO(
  geo: THREE.BufferGeometry,
  yMin: number,
  yMax: number,
  baseDarkness = 0.42,
): void {
  const pos = geo.attributes.position as THREE.BufferAttribute | undefined;
  if (!pos || pos.count === 0) return;

  let colorAttr = geo.attributes.color as THREE.BufferAttribute | undefined;
  if (!colorAttr || colorAttr.itemSize !== 3 || colorAttr.count !== pos.count) {
    const arr = new Float32Array(pos.count * 3);
    arr.fill(1.0);
    colorAttr = new THREE.BufferAttribute(arr, 3);
    geo.setAttribute('color', colorAttr);
  }

  const span = Math.max(0.001, yMax - yMin);
  const aoBand = Math.max(0.001, span * 0.25);
  const darkClamp = clamp(baseDarkness, 0.0, 0.85);
  const colors = colorAttr.array as Float32Array;

  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const t = clamp((y - yMin) / aoBand, 0.0, 1.0);
    const smooth = t * t * (3.0 - 2.0 * t);
    const shade = 1.0 - darkClamp * (1.0 - smooth);
    const idx = i * 3;
    colors[idx] *= shade;
    colors[idx + 1] *= shade;
    colors[idx + 2] *= shade;
  }
  colorAttr.needsUpdate = true;
}

/** Uniformly darken vertex colors on recessed architectural interiors (arch reveals, alcoves). */
function applyUniformAO(geo: THREE.BufferGeometry, shade: number): void {
  const pos = geo.attributes.position as THREE.BufferAttribute | undefined;
  if (!pos || pos.count === 0) return;
  let colorAttr = geo.attributes.color as THREE.BufferAttribute | undefined;
  if (!colorAttr || colorAttr.itemSize !== 3 || colorAttr.count !== pos.count) {
    const arr = new Float32Array(pos.count * 3);
    arr.fill(1.0);
    colorAttr = new THREE.BufferAttribute(arr, 3);
    geo.setAttribute('color', colorAttr);
  }
  const s = clamp(shade, 0.15, 1.0);
  const colors = colorAttr.array as Float32Array;
  for (let i = 0; i < colors.length; i++) {
    colors[i] *= s;
  }
  colorAttr.needsUpdate = true;
}

/**
 * Darken upward-facing top cap vertices (`normal.y > 0.7`) by ~25-37% with a subtle
 * world-space patchy moss/weathering noise mask so flat horizontal wall tops,
 * battlements, and plinth ledges blend organically instead of glowing as bright stripes.
 */
function applyTopWeatheringAO(geo: THREE.BufferGeometry): void {
  const pos = geo.attributes.position as THREE.BufferAttribute | undefined;
  const norm = geo.attributes.normal as THREE.BufferAttribute | undefined;
  const colorAttr = geo.attributes.color as THREE.BufferAttribute | undefined;
  if (!pos || !norm || !colorAttr || pos.count === 0) return;

  const colors = colorAttr.array as Float32Array;
  for (let i = 0; i < pos.count; i++) {
    const ny = norm.getY(i);
    if (ny <= 0.7) continue;
    const upMask = clamp((ny - 0.7) / 0.25, 0.0, 1.0);
    const wx = pos.getX(i);
    const wz = pos.getZ(i);
    // Fast deterministic world-space patchy weathering/moss noise (0..1).
    const n1 = Math.sin(wx * 1.45 + wz * 1.15) * Math.cos(wx * 0.85 - wz * 1.85);
    const n2 = Math.sin(wx * 3.1 - wz * 2.6 + 1.3);
    const patch = clamp(0.5 + 0.30 * n1 + 0.20 * n2, 0.0, 1.0);

    // 25%..37% top-cap darkening with a subtle cool-moss tint bias.
    const darken = (0.25 + patch * 0.12) * upMask;
    const idx = i * 3;
    colors[idx] *= 1.0 - darken * 1.06;
    colors[idx + 1] *= 1.0 - darken * 0.96;
    colors[idx + 2] *= 1.0 - darken * 1.02;
  }
  colorAttr.needsUpdate = true;
}

/**
 * Create a clean non-indexed tapered/beveled box centered at the origin (`y` in `[-h/2, +h/2]`)
 * with metric UVs, flat facet normals, optional top-edge bevel chamfer (`topChamfer`),
 * and white vertex colors ready for crevice + top-weathering AO.
 */
function createTaperedBoxGeometry(
  wBottom: number,
  dBottom: number,
  wTop: number,
  dTop: number,
  height: number,
  topSkewY = 0,
  topChamfer = 0,
): THREE.BufferGeometry {
  const hwB = wBottom * 0.5;
  const hdB = dBottom * 0.5;
  const hwT = wTop * 0.5;
  const hdT = dTop * 0.5;
  const hh = height * 0.5;

  const ch =
    topChamfer > 0
      ? Math.min(topChamfer, height * 0.22, wTop * 0.20, dTop * 0.20)
      : 0;

  const positions: number[] = [];
  const uvs: number[] = [];
  const uvScale = 0.5;
  const avgW = (wBottom + wTop) * 0.5 * uvScale;
  const avgD = (dBottom + dTop) * 0.5 * uvScale;

  if (ch > 0.008) {
    // 12 corners: bottom (0..3), chamfer shoulder (4..7), inset top cap (8..11)
    const sy = hh - ch;
    const hwC = hwT - ch * 0.88;
    const hdC = hdT - ch * 0.88;
    const v: Array<[number, number, number]> = [
      [-hwB, -hh, hdB],
      [hwB, -hh, hdB],
      [hwB, -hh, -hdB],
      [-hwB, -hh, -hdB],
      [-hwT, sy - topSkewY, hdT],
      [hwT, sy - topSkewY, hdT],
      [hwT, sy + topSkewY, -hdT],
      [-hwT, sy + topSkewY, -hdT],
      [-hwC, hh - topSkewY, hdC],
      [hwC, hh - topSkewY, hdC],
      [hwC, hh + topSkewY, -hdC],
      [-hwC, hh + topSkewY, -hdC],
    ];

    const pushQuad = (
      a: number,
      b: number,
      c: number,
      d: number,
      uSpan: number,
      vSpan: number,
    ): void => {
      const va = v[a];
      const vb = v[b];
      const vc = v[c];
      const vd = v[d];
      positions.push(
        va[0], va[1], va[2],
        vb[0], vb[1], vb[2],
        vc[0], vc[1], vc[2],
        va[0], va[1], va[2],
        vc[0], vc[1], vc[2],
        vd[0], vd[1], vd[2],
      );
      uvs.push(0, 0, uSpan, 0, uSpan, vSpan, 0, 0, uSpan, vSpan, 0, vSpan);
    };

    const bodyUvH = (height - ch) * uvScale;
    const chamUvH = ch * 1.35 * uvScale;
    // Main side walls
    pushQuad(0, 1, 5, 4, avgW, bodyUvH);
    pushQuad(2, 3, 7, 6, avgW, bodyUvH);
    pushQuad(1, 2, 6, 5, avgD, bodyUvH);
    pushQuad(3, 0, 4, 7, avgD, bodyUvH);
    // 4 beveled top-edge chamfer strips
    pushQuad(4, 5, 9, 8, avgW, chamUvH);
    pushQuad(6, 7, 11, 10, avgW, chamUvH);
    pushQuad(5, 6, 10, 9, avgD, chamUvH);
    pushQuad(7, 4, 8, 11, avgD, chamUvH);
    // Inset top cap + bottom cap
    pushQuad(8, 9, 10, 11, avgW * 0.85, avgD * 0.85);
    pushQuad(3, 2, 1, 0, avgW, avgD);
  } else {
    // 8 corners: bottom (-Y) 0..3, top (+Y) 4..7 (topSkewY slopes the +Z vs -Z top edge for caps)
    const v: Array<[number, number, number]> = [
      [-hwB, -hh, hdB],
      [hwB, -hh, hdB],
      [hwB, -hh, -hdB],
      [-hwB, -hh, -hdB],
      [-hwT, hh - topSkewY, hdT],
      [hwT, hh - topSkewY, hdT],
      [hwT, hh + topSkewY, -hdT],
      [-hwT, hh + topSkewY, -hdT],
    ];

    const pushQuad = (
      a: number,
      b: number,
      c: number,
      d: number,
      uSpan: number,
      vSpan: number,
    ): void => {
      const va = v[a];
      const vb = v[b];
      const vc = v[c];
      const vd = v[d];
      positions.push(
        va[0], va[1], va[2],
        vb[0], vb[1], vb[2],
        vc[0], vc[1], vc[2],
        va[0], va[1], va[2],
        vc[0], vc[1], vc[2],
        vd[0], vd[1], vd[2],
      );
      uvs.push(0, 0, uSpan, 0, uSpan, vSpan, 0, 0, uSpan, vSpan, 0, vSpan);
    };

    const uvH = height * uvScale;
    // +Z front, -Z back, +X right, -X left, +Y top, -Y bottom (CCW outward winding)
    pushQuad(0, 1, 5, 4, avgW, uvH);
    pushQuad(2, 3, 7, 6, avgW, uvH);
    pushQuad(1, 2, 6, 5, avgD, uvH);
    pushQuad(3, 0, 4, 7, avgD, uvH);
    pushQuad(4, 5, 6, 7, avgW, avgD);
    pushQuad(3, 2, 1, 0, avgW, avgD);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  const colors = new Float32Array((positions.length / 3) * 3);
  colors.fill(1.0);
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

interface FlutedFractureOpts {
  /** Sloped fracture shear angle in radians (`15..32 deg` = `0.26..0.56`). */
  tiltRad: number;
  /** Direction angle around Y of the highest rim edge. */
  tiltDir: number;
  /** Rim vertex jaggedness amplitude. */
  jagAmp: number;
  /** Deterministic PRNG for uneven rim vertices and faceted top shards. */
  rand: () => number;
  /** Optional fractured bottom face (for broken fallen drums). */
  fractureBottom?: boolean;
}

/**
 * Create a high-relief 12-flute grooved column shaft (24 radial segments alternating
 * outer ridges `r` and concave inner flutes `r * 0.88`) with crisp recalculated normals,
 * subtle inner-flute vertex-color relief, and optional multi-faceted angled fracture cap.
 */
function createFlutedShaftGeometry(
  radiusBottom: number,
  radiusTop: number,
  height: number,
  fluteCount = 12,
  fracture?: FlutedFractureOpts,
): THREE.BufferGeometry {
  const radialSegs = fluteCount * 2; // 24 alternating ridge/flute vertices
  const heightSegs = 3;
  const hh = height * 0.5;
  const fluteDepth = 0.88;

  const topOffsets = new Float32Array(radialSegs);
  const botOffsets = new Float32Array(radialSegs);

  if (fracture) {
    const slope = Math.tan(clamp(fracture.tiltRad, 0.26, 0.56));
    const maxShear = Math.min(height * 0.28, radiusTop * slope * 1.45);
    for (let k = 0; k < radialSegs; k++) {
      const theta = (k / radialSegs) * Math.PI * 2;
      const shear = Math.cos(theta - fracture.tiltDir) * maxShear;
      const jag = (fracture.rand() - 0.5) * 2.0 * fracture.jagAmp;
      topOffsets[k] = clamp(shear + jag, -height * 0.34, height * 0.34);
    }
    if (fracture.fractureBottom) {
      const botDir = fracture.tiltDir + Math.PI * 0.72;
      const botShearMax = Math.min(height * 0.20, radiusBottom * slope * 0.9);
      for (let k = 0; k < radialSegs; k++) {
        const theta = (k / radialSegs) * Math.PI * 2;
        const shear = Math.cos(theta - botDir) * botShearMax;
        const jag = (fracture.rand() - 0.5) * 1.4 * fracture.jagAmp;
        botOffsets[k] = clamp(shear + jag, -height * 0.22, height * 0.22);
      }
    }
  }

  // Ring vertices: ring[j][k] = [x, y, z, shade]
  const ringX: Float32Array[] = [];
  const ringY: Float32Array[] = [];
  const ringZ: Float32Array[] = [];
  const ringShade = new Float32Array(radialSegs);

  for (let k = 0; k < radialSegs; k++) {
    // Inner concave flutes get a subtle vertex-color drop so moonlight stripes pop in ASCII.
    ringShade[k] = k % 2 === 1 ? 0.80 : 1.0;
  }

  for (let j = 0; j <= heightSegs; j++) {
    const v = j / heightSegs;
    const baseR = radiusBottom + (radiusTop - radiusBottom) * v;
    const xs = new Float32Array(radialSegs);
    const ys = new Float32Array(radialSegs);
    const zs = new Float32Array(radialSegs);
    // Concentrate fracture modulation smoothly near the broken end(s) so flutes stay crisp.
    const topWeight = v * v;
    const botWeight = (1 - v) * (1 - v);

    for (let k = 0; k < radialSegs; k++) {
      const theta = (k / radialSegs) * Math.PI * 2;
      const r = baseR * (k % 2 === 1 ? fluteDepth : 1.0);
      xs[k] = Math.cos(theta) * r;
      zs[k] = Math.sin(theta) * r;
      ys[k] = -hh + v * height + topOffsets[k] * topWeight + botOffsets[k] * botWeight;
    }
    ringX.push(xs);
    ringY.push(ys);
    ringZ.push(zs);
  }

  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];

  const pushTri = (
    ax: number, ay: number, az: number, au: number, av: number, ac: number,
    bx: number, by: number, bz: number, bu: number, bv: number, bc: number,
    cx: number, cy: number, cz: number, cu: number, cv: number, cc: number,
  ): void => {
    positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    uvs.push(au, av, bu, bv, cu, cv);
    colors.push(ac, ac, ac, bc, bc, bc, cc, cc, cc);
  };

  const circumUV = Math.PI * (radiusBottom + radiusTop) * 0.5;

  // 1. Fluted side wall facets (outward CCW winding).
  for (let j = 0; j < heightSegs; j++) {
    const v0 = (j / heightSegs) * height * 0.5;
    const v1 = ((j + 1) / heightSegs) * height * 0.5;
    for (let k = 0; k < radialSegs; k++) {
      const kn = (k + 1) % radialSegs;
      const u0 = (k / radialSegs) * circumUV;
      const u1 = ((k + 1) / radialSegs) * circumUV;
      const s0 = ringShade[k];
      const s1 = ringShade[kn];

      const x00 = ringX[j][k];
      const y00 = ringY[j][k];
      const z00 = ringZ[j][k];
      const x10 = ringX[j][kn];
      const y10 = ringY[j][kn];
      const z10 = ringZ[j][kn];
      const x01 = ringX[j + 1][k];
      const y01 = ringY[j + 1][k];
      const z01 = ringZ[j + 1][k];
      const x11 = ringX[j + 1][kn];
      const y11 = ringY[j + 1][kn];
      const z11 = ringZ[j + 1][kn];

      // Note: theta increases CCW from +X toward +Z which is CW when viewed from +Y,
      // so outward normal uses (k -> k+1 on top? Check: cross((kn - k), (top - bot))).
      // At theta=0: pos=(r,0,0), theta+dt=(r,0,+dz) -> (kn - k) = (0,0,+1), (top - bot) = (0,+1,0).
      // cross((0,+1,0), (0,0,+1)) = (+1,0,0) outward! So tri order: (00, 01, 11) and (00, 11, 10).
      pushTri(
        x00, y00, z00, u0, v0, s0,
        x01, y01, z01, u0, v1, s0,
        x11, y11, z11, u1, v1, s1,
      );
      pushTri(
        x00, y00, z00, u0, v0, s0,
        x11, y11, z11, u1, v1, s1,
        x10, y10, z10, u1, v0, s1,
      );
    }
  }

  // 2. Bottom cap (downward normal -Y).
  const botCenterY = fracture?.fractureBottom ? -hh + (fracture.rand() - 0.5) * 0.08 : -hh;
  for (let k = 0; k < radialSegs; k++) {
    const kn = (k + 1) % radialSegs;
    const x0 = ringX[0][k];
    const y0 = ringY[0][k];
    const z0 = ringZ[0][k];
    const x1 = ringX[0][kn];
    const y1 = ringY[0][kn];
    const z1 = ringZ[0][kn];
    // Outward normal is -Y: cross((x0,z0), (x1,z1)) -> at (r,0) to (r,+dz) cross = (0,-r*dz,0) = -Y!
    pushTri(
      0, botCenterY, 0, 0.5, 0.5, 0.72,
      x0, y0, z0, x0 * 0.5 + 0.5, z0 * 0.5 + 0.5, 0.78,
      x1, y1, z1, x1 * 0.5 + 0.5, z1 * 0.5 + 0.5, 0.78,
    );
  }

  // 3. Top cap (upward normal +Y): either flat or multi-faceted jagged fracture top.
  const topRingX = ringX[heightSegs];
  const topRingY = ringY[heightSegs];
  const topRingZ = ringZ[heightSegs];

  if (fracture) {
    // Inner fractured core ring (6 radial facets) + off-center jagged fracture peak
    // so the broken top renders as bold angled stone fracture planes.
    const innerSegs = 6;
    const inX = new Float32Array(innerSegs);
    const inY = new Float32Array(innerSegs);
    const inZ = new Float32Array(innerSegs);
    const inShade = new Float32Array(innerSegs);
    let avgTopY = 0;
    for (let k = 0; k < radialSegs; k++) avgTopY += topRingY[k];
    avgTopY /= radialSegs;

    const peakOffX = Math.cos(fracture.tiltDir) * radiusTop * 0.14;
    const peakOffZ = Math.sin(fracture.tiltDir) * radiusTop * 0.14;
    const peakY = avgTopY + (fracture.rand() - 0.35) * fracture.jagAmp * 1.1;

    for (let m = 0; m < innerSegs; m++) {
      const rimIdx = (m * (radialSegs / innerSegs)) | 0;
      const theta = (rimIdx / radialSegs) * Math.PI * 2;
      const ir = radiusTop * (0.40 + fracture.rand() * 0.14);
      inX[m] = Math.cos(theta) * ir;
      inZ[m] = Math.sin(theta) * ir;
      inY[m] = (topRingY[rimIdx] + peakY) * 0.5 + (fracture.rand() - 0.5) * fracture.jagAmp * 0.85;
      inShade[m] = 0.86 + fracture.rand() * 0.14;
    }

    const perInner = radialSegs / innerSegs; // 4 outer segments per inner shard
    for (let k = 0; k < radialSegs; k++) {
      const kn = (k + 1) % radialSegs;
      const m = Math.floor(k / perInner);
      const mn = (m + 1) % innerSegs;
      const localStep = k % perInner;
      const sx0 = topRingX[k];
      const sy0 = topRingY[k];
      const sz0 = topRingZ[k];
      const sx1 = topRingX[kn];
      const sy1 = topRingY[kn];
      const sz1 = topRingZ[kn];

      // Upward normal (+Y): cross((p1 - p0), (p2 - p0)) has +Y when going (inner, rimNext, rimCurr).
      if (localStep < perInner - 1) {
        pushTri(
          inX[m], inY[m], inZ[m], inX[m] * 0.5 + 0.5, inZ[m] * 0.5 + 0.5, inShade[m],
          sx1, sy1, sz1, sx1 * 0.5 + 0.5, sz1 * 0.5 + 0.5, 0.94,
          sx0, sy0, sz0, sx0 * 0.5 + 0.5, sz0 * 0.5 + 0.5, 0.94,
        );
      } else {
        pushTri(
          inX[m], inY[m], inZ[m], inX[m] * 0.5 + 0.5, inZ[m] * 0.5 + 0.5, inShade[m],
          sx1, sy1, sz1, sx1 * 0.5 + 0.5, sz1 * 0.5 + 0.5, 0.94,
          sx0, sy0, sz0, sx0 * 0.5 + 0.5, sz0 * 0.5 + 0.5, 0.94,
        );
        pushTri(
          inX[m], inY[m], inZ[m], inX[m] * 0.5 + 0.5, inZ[m] * 0.5 + 0.5, inShade[m],
          inX[mn], inY[mn], inZ[mn], inX[mn] * 0.5 + 0.5, inZ[mn] * 0.5 + 0.5, inShade[mn],
          sx1, sy1, sz1, sx1 * 0.5 + 0.5, sz1 * 0.5 + 0.5, 0.94,
        );
      }
    }

    // Center fractured core triangles.
    for (let m = 0; m < innerSegs; m++) {
      const mn = (m + 1) % innerSegs;
      pushTri(
        peakOffX, peakY, peakOffZ, 0.5, 0.5, 0.96,
        inX[mn], inY[mn], inZ[mn], inX[mn] * 0.5 + 0.5, inZ[mn] * 0.5 + 0.5, inShade[mn],
        inX[m], inY[m], inZ[m], inX[m] * 0.5 + 0.5, inZ[m] * 0.5 + 0.5, inShade[m],
      );
    }
  } else {
    for (let k = 0; k < radialSegs; k++) {
      const kn = (k + 1) % radialSegs;
      const x0 = topRingX[k];
      const y0 = topRingY[k];
      const z0 = topRingZ[k];
      const x1 = topRingX[kn];
      const y1 = topRingY[kn];
      const z1 = topRingZ[kn];
      pushTri(
        0, hh, 0, 0.5, 0.5, 0.96,
        x1, y1, z1, x1 * 0.5 + 0.5, z1 * 0.5 + 0.5, 0.96,
        x0, y0, z0, x0 * 0.5 + 0.5, z0 * 0.5 + 0.5, 0.96,
      );
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Create a deterministic low-poly sculpted rock geometry with organic facets and a
 * slightly flattened underside so river boulders, bank stones, and outcrops read naturally.
 */
function createSculptedRockGeometry(
  seed: number,
  detail: number,
  flattenBottom: number,
  stretchX: number,
  stretchZ: number,
): THREE.BufferGeometry {
  const raw =
    detail === 0
      ? new THREE.DodecahedronGeometry(1.0, 0)
      : new THREE.IcosahedronGeometry(1.0, 1);
  const geo = raw.index ? raw.toNonIndexed() : raw;
  if (raw !== geo) raw.dispose();

  const pos = geo.attributes.position as THREE.BufferAttribute;
  const rand = createMulberry32(seed);
  // Deterministic directional lobes so vertices sharing the same spatial coordinate deform identically.
  const lobes: Array<{ nx: number; ny: number; nz: number; amp: number }> = [];
  for (let i = 0; i < 6; i++) {
    const a = rand() * Math.PI * 2;
    const u = rand() * 2 - 1;
    const r = Math.sqrt(Math.max(0, 1 - u * u));
    lobes.push({
      nx: Math.cos(a) * r,
      ny: u,
      nz: Math.sin(a) * r,
      amp: 0.14 + rand() * 0.18,
    });
  }

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    const len = Math.hypot(x, y, z) || 1;
    const dx = x / len;
    const dy = y / len;
    const dz = z / len;

    let disp = 0.88;
    for (let l = 0; l < lobes.length; l++) {
      const lb = lobes[l];
      const dot = dx * lb.nx + dy * lb.ny + dz * lb.nz;
      disp += Math.max(0, dot) * lb.amp;
    }

    x = dx * disp * stretchX;
    y = dy * disp;
    z = dz * disp * stretchZ;

    if (y < 0) {
      y *= flattenBottom;
    }

    pos.setXYZ(i, x, y, z);
  }

  // Re-normalize vertical span so local y runs cleanly from -0.5 to +0.5.
  geo.computeBoundingBox();
  const bb = geo.boundingBox;
  if (bb) {
    const h = Math.max(0.01, bb.max.y - bb.min.y);
    const midY = (bb.max.y + bb.min.y) * 0.5;
    for (let i = 0; i < pos.count; i++) {
      pos.setY(i, (pos.getY(i) - midY) / h);
    }
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

interface RuinBuildCtx {
  root: THREE.Group;
  terrain: TerrainGrid;
  geometries: THREE.BufferGeometry[];
  /** Per-material world-space geometry buckets merged into 1 draw call per material. */
  mergedBuckets: Map<THREE.Material, THREE.BufferGeometry[]>;
  colliders: Array<{ x: number; y: number; radius: number }>;
  grassExclusions: Array<{ x: number; y: number; radius: number }>;
  grassDarkSpots: Array<{ x: number; y: number; radius: number; strength: number }>;
  outdoorTorchSockets: OutdoorTorchSocket[];
  stoneWallMat: THREE.MeshStandardMaterial;
  stoneDarkMat: THREE.MeshStandardMaterial;
  stoneTrimMat: THREE.MeshStandardMaterial;
  rubbleMat: THREE.MeshStandardMaterial;
  timberMat: THREE.MeshStandardMaterial;
  rubbleRockGeo: THREE.BufferGeometry;
}

const mergePosScratch = new THREE.Vector3();
const mergeQuatScratch = new THREE.Quaternion();
const mergeEulerScratch = new THREE.Euler();
const mergeScaleScratch = new THREE.Vector3();
const mergeMatScratch = new THREE.Matrix4();

interface SeatedAOOptions {
  /** Crevice AO darkness at the bottom 25% (`0` disables vertical gradient). Default `0.42`. */
  baseDarkness?: number;
  /** Optional uniform AO multiplier for deeply recessed interiors (e.g. gothic arch reveals). */
  uniformShade?: number;
  /** Whether to compute crevice AO in local Y (before rotation) or world Y (after rotation). */
  aoSpace?: 'local' | 'world';
  /** Dispose `geo` immediately after baking into the merge bucket (default `true`). */
  disposeSource?: boolean;
}

function addSeatedMesh(
  ctx: RuinBuildCtx,
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  worldX: number,
  worldY: number,
  yOffset: number,
  rotY = 0,
  rotX = 0,
  rotZ = 0,
  scaleX = 1,
  scaleY = 1,
  scaleZ = 1,
  ao?: SeatedAOOptions,
): void {
  const baseH = ctx.terrain.getHeightAt(worldX, worldY) - 0.2;
  const baked = normalizeRuinGeometry(geo);
  const disposeSource = ao?.disposeSource ?? true;
  if (disposeSource) {
    geo.dispose();
  }

  const baseDarkness = ao?.baseDarkness ?? 0.42;
  const aoSpace = ao?.aoSpace ?? 'local';

  if (ao?.uniformShade !== undefined) {
    applyUniformAO(baked, ao.uniformShade);
  }

  if (baseDarkness > 0 && aoSpace === 'local') {
    baked.computeBoundingBox();
    const bb = baked.boundingBox;
    if (bb) {
      applyCreviceAO(baked, bb.min.y, bb.max.y, baseDarkness);
    }
  }

  mergePosScratch.set(worldX, baseH + yOffset, -worldY);
  mergeEulerScratch.set(rotX, rotY, rotZ);
  mergeQuatScratch.setFromEuler(mergeEulerScratch);
  mergeScaleScratch.set(scaleX, scaleY, scaleZ);
  mergeMatScratch.compose(mergePosScratch, mergeQuatScratch, mergeScaleScratch);
  baked.applyMatrix4(mergeMatScratch);

  if (baseDarkness > 0 && aoSpace === 'world') {
    baked.computeBoundingBox();
    const bb = baked.boundingBox;
    if (bb) {
      applyCreviceAO(baked, bb.min.y, bb.max.y, baseDarkness);
    }
  }

  // Darken upward-facing top cap vertices with patchy weathering so flat tops never glow as bright stripes.
  applyTopWeatheringAO(baked);

  let bucket = ctx.mergedBuckets.get(mat);
  if (!bucket) {
    bucket = [];
    ctx.mergedBuckets.set(mat, bucket);
  }
  bucket.push(baked);
}

/**
 * Scatter a tight spilled rubble pile pairing sculpted rock fragments with tilted
 * beveled ashlar masonry slabs resting embedded in the hillside.
 */
function addRubblePile(
  ctx: RuinBuildCtx,
  cx: number,
  cy: number,
  count: number,
  spread: number,
  rand: () => number,
  registerGrassExclude = true,
): void {
  for (let i = 0; i < count; i++) {
    const ang = rand() * Math.PI * 2;
    const dist = Math.sqrt(rand()) * spread;
    const rx = cx + Math.cos(ang) * dist;
    const ry = cy + Math.sin(ang) * dist;
    const s = 0.28 + rand() * 0.46;
    const isSlab = rand() < 0.52;
    const mat =
      isSlab && rand() < 0.45
        ? ctx.stoneWallMat
        : rand() < 0.5
          ? ctx.rubbleMat
          : ctx.stoneDarkMat;

    if (isSlab) {
      // Angled beveled masonry ashlar slab resting in the rubble spill.
      const slabW = s * (1.55 + rand() * 0.55);
      const slabH = s * (0.42 + rand() * 0.36);
      const slabD = s * (0.95 + rand() * 0.45);
      const geo = createTaperedBoxGeometry(
        slabW,
        slabD,
        slabW * 0.90,
        slabD * 0.90,
        slabH,
      );
      addSeatedMesh(
        ctx,
        geo,
        mat,
        rx,
        ry,
        slabH * 0.42 + 0.04,
        rand() * Math.PI * 2,
        (rand() - 0.5) * 0.65,
        (rand() - 0.5) * 0.65,
        1,
        1,
        1,
        { baseDarkness: 0.44, aoSpace: 'world' },
      );
    } else {
      addSeatedMesh(
        ctx,
        ctx.rubbleRockGeo,
        mat,
        rx,
        ry,
        s * 0.32,
        rand() * Math.PI * 2,
        (rand() - 0.5) * 0.35,
        (rand() - 0.5) * 0.35,
        s * 1.15,
        s * 0.78,
        s * 1.05,
        { baseDarkness: 0.42, aoSpace: 'world', disposeSource: false },
      );
    }
  }
  if (registerGrassExclude) {
    ctx.grassExclusions.push({ x: cx, y: cy, radius: Math.max(0.75, spread * 0.72) });
  }
}

/**
 * Add a high-relief classical/ruined column:
 * - Two-tier beveled square plinth (`stoneDarkMat`) + low torus molding ring (`stoneTrimMat`)
 * - 12-flute grooved shaft (`24` alternating ridge/flute segments)
 * - Either a beveled stepped capital (`intactCapital = true`) or an angled `15°–32°`
 *   multi-faceted jagged fracture top.
 */
function addSculptedColumn(
  ctx: RuinBuildCtx,
  wx: number,
  wy: number,
  radius: number,
  shaftHeight: number,
  rotY: number,
  shaftMat: THREE.Material,
  intactCapital: boolean,
  rand: () => number,
  leanX = 0,
  leanZ = 0,
): void {
  // 1. Two-tier beveled square plinth.
  const p1W = radius * 2.72;
  const p1H = 0.24;
  const plinthLower = createTaperedBoxGeometry(p1W, p1W, p1W * 0.94, p1W * 0.94, p1H);
  addSeatedMesh(ctx, plinthLower, ctx.stoneDarkMat, wx, wy, p1H * 0.5, rotY, 0, 0, 1, 1, 1, {
    baseDarkness: 0.48,
  });

  const p2W = radius * 2.26;
  const p2H = 0.20;
  const plinthUpper = createTaperedBoxGeometry(p2W, p2W, p2W * 0.90, p2W * 0.90, p2H);
  addSeatedMesh(ctx, plinthUpper, ctx.stoneDarkMat, wx, wy, p1H + p2H * 0.5 - 0.02, rotY, 0, 0, 1, 1, 1, {
    baseDarkness: 0.30,
  });

  // 2. Low torus molding ring wrapping the base of the fluted shaft.
  const torusTube = Math.max(0.055, radius * 0.17);
  const torusY = p1H + p2H + torusTube * 0.42 - 0.02;
  const torusGeo = new THREE.TorusGeometry(radius * 1.03, torusTube, 6, 16);
  addSeatedMesh(
    ctx,
    torusGeo,
    ctx.stoneTrimMat,
    wx,
    wy,
    torusY,
    rotY,
    Math.PI * 0.5,
    0,
    1,
    1,
    0.72,
    { baseDarkness: 0.34, aoSpace: 'world' },
  );

  // 3. 12-flute grooved shaft (either intact for a capital or fractured at 15°–32°).
  const shaftBaseY = torusY + torusTube * 0.35;
  const rTop = radius * 0.89;
  const fractureOpts: FlutedFractureOpts | undefined = intactCapital
    ? undefined
    : {
        tiltRad: 0.27 + rand() * 0.28, // 15.5 deg .. 31.5 deg
        tiltDir: rand() * Math.PI * 2,
        jagAmp: Math.min(0.14, Math.max(0.05, shaftHeight * 0.055)),
        rand,
      };
  const shaftGeo = createFlutedShaftGeometry(radius, rTop, shaftHeight, 12, fractureOpts);
  addSeatedMesh(
    ctx,
    shaftGeo,
    shaftMat,
    wx,
    wy,
    shaftBaseY + shaftHeight * 0.5,
    rotY,
    leanX,
    leanZ,
    1,
    1,
    1,
    { baseDarkness: 0.44 },
  );

  // 4. Stepped beveled classical capital on intact tall columns.
  if (intactCapital) {
    const capBaseY = shaftBaseY + shaftHeight;
    // Astragal necking collar.
    const neckGeo = new THREE.TorusGeometry(rTop * 0.98, Math.max(0.04, rTop * 0.13), 6, 14);
    addSeatedMesh(
      ctx,
      neckGeo,
      ctx.stoneDarkMat,
      wx,
      wy,
      capBaseY - 0.02,
      rotY,
      Math.PI * 0.5,
      0,
      1,
      1,
      0.7,
      { baseDarkness: 0.22, aoSpace: 'world' },
    );
    // Flaring beveled echinus.
    const echH = 0.24;
    const echGeo = createTaperedBoxGeometry(rTop * 1.85, rTop * 1.85, rTop * 2.48, rTop * 2.48, echH);
    addSeatedMesh(
      ctx,
      echGeo,
      ctx.stoneTrimMat,
      wx,
      wy,
      capBaseY + echH * 0.5,
      rotY,
      leanX,
      leanZ,
      1,
      1,
      1,
      { baseDarkness: 0.26 },
    );
    // Crown abacus slab.
    const abH = 0.18;
    const abW = rTop * 2.74;
    const abGeo = createTaperedBoxGeometry(abW * 0.96, abW * 0.96, abW, abW, abH);
    addSeatedMesh(
      ctx,
      abGeo,
      ctx.stoneTrimMat,
      wx,
      wy,
      capBaseY + echH + abH * 0.5 - 0.01,
      rotY,
      leanX,
      leanZ,
      1,
      1,
      1,
      { baseDarkness: 0.18 },
    );
  }
}

/**
 * Segment a toppled column into 1–2 short broken 12-flute drums resting slightly
 * embedded in the hillside with world-space bottom crevice AO.
 */
function addFallenFlutedDrums(
  ctx: RuinBuildCtx,
  wx: number,
  wy: number,
  radius: number,
  totalLen: number,
  rotY: number,
  mat: THREE.Material,
  rand: () => number,
): void {
  const drumCount = totalLen >= 1.35 ? 2 : 1;
  const dirX = Math.sin(rotY);
  const dirY = Math.cos(rotY);

  for (let d = 0; d < drumCount; d++) {
    const fracLen =
      drumCount === 1
        ? totalLen
        : d === 0
          ? totalLen * (0.48 + rand() * 0.08)
          : totalLen * (0.38 + rand() * 0.08);
    const offsetAlong = drumCount === 1 ? 0 : (d === 0 ? -0.52 : 0.56) * (totalLen * 0.48);
    const sideJitter = (rand() - 0.5) * 0.24;
    const dx = wx + dirX * offsetAlong - dirY * sideJitter;
    const dy = wy + dirY * offsetAlong + dirX * sideJitter;

    const drumGeo = createFlutedShaftGeometry(radius * 1.02, radius * 0.96, fracLen, 12, {
      tiltRad: 0.28 + rand() * 0.24,
      tiltDir: rand() * Math.PI * 2,
      jagAmp: 0.065,
      rand,
      fractureBottom: true,
    });

    addSeatedMesh(
      ctx,
      drumGeo,
      d === 0 ? mat : ctx.stoneWallMat,
      dx,
      dy,
      radius * 0.54,
      rotY + (rand() - 0.5) * 0.28,
      Math.PI * 0.5 + (rand() - 0.5) * 0.14,
      (rand() - 0.5) * 0.18,
      1,
      1,
      1,
      { baseDarkness: 0.46, aoSpace: 'world' },
    );
  }
}

/**
 * Add a thick projecting vertical stone buttress with tapered footing and sloped
 * weather-table cap along a wall face.
 */
function addWallButtress(
  ctx: RuinBuildCtx,
  wx: number,
  wy: number,
  rotY: number,
  outwardSign: 1 | -1,
  wallThickness: number,
  wallHeight: number,
): void {
  const proj = Math.max(0.46, wallThickness * 0.62);
  const bw = Math.max(0.56, wallThickness * 0.68);
  const bh = Math.max(0.85, wallHeight * 0.82);

  // Offset perpendicular to wall direction: local +Z is gameplay (sin(rotY), -cos(rotY)).
  const perpX = Math.sin(rotY) * outwardSign;
  const perpY = -Math.cos(rotY) * outwardSign;
  const distOut = wallThickness * 0.46 + proj * 0.34;
  const bx = wx + perpX * distOut;
  const by = wy + perpY * distOut;

  // Lower broad tapered buttress footing.
  const baseH = Math.min(0.68, bh * 0.38);
  const baseGeo = createTaperedBoxGeometry(bw + 0.18, proj + 0.22, bw + 0.06, proj + 0.08, baseH);
  addSeatedMesh(ctx, baseGeo, ctx.stoneDarkMat, bx, by, baseH * 0.5, rotY, 0, 0, 1, 1, 1, {
    baseDarkness: 0.48,
  });

  // Main stepped vertical buttress shaft tapering inward toward the wall.
  const shaftGeo = createTaperedBoxGeometry(bw, proj, bw * 0.82, proj * 0.66, bh);
  addSeatedMesh(ctx, shaftGeo, ctx.stoneWallMat, bx, by, bh * 0.5 + 0.04, rotY, 0, 0, 1, 1, 1, {
    baseDarkness: 0.42,
  });

  // Sloped weather-table cap stone shedding away from the wall face.
  const capH = 0.26;
  const skew = outwardSign * 0.085;
  const capGeo = createTaperedBoxGeometry(bw * 0.90, proj * 0.78, bw * 0.80, proj * 0.62, capH, skew);
  addSeatedMesh(ctx, capGeo, ctx.stoneTrimMat, bx, by, bh + capH * 0.44, rotY, 0, 0, 1, 1, 1, {
    baseDarkness: 0.22,
  });
}

/**
 * Cap a broken wall top or collapsed wall end with 3–5 staggered, protruding offset
 * rectangular beveled ashlar masonry blocks at subtle random tilts.
 */
function addOffsetAshlarTop(
  ctx: RuinBuildCtx,
  sx: number,
  sy: number,
  dirX: number,
  dirY: number,
  rotY: number,
  segLen: number,
  thickness: number,
  topY: number,
  blockCount: number,
  rand: () => number,
): void {
  const perpX = Math.sin(rotY);
  const perpY = -Math.cos(rotY);
  for (let b = 0; b < blockCount; b++) {
    const frac = blockCount === 1 ? 0 : (b / (blockCount - 1) - 0.5) * 0.86;
    const along = frac * segLen + (rand() - 0.5) * 0.14;
    const lateral = (rand() - 0.5) * thickness * 0.26;
    const bx = sx + dirX * along + perpX * lateral;
    const by = sy + dirY * along + perpY * lateral;

    const bw = (segLen / blockCount) * (0.95 + rand() * 0.42);
    const bh = 0.22 + rand() * 0.28;
    const bd = thickness * (0.76 + rand() * 0.30);
    const yStep = topY + bh * 0.42 + (rand() - 0.32) * 0.16;

    const geo = createTaperedBoxGeometry(bw, bd, bw * 0.92, bd * 0.92, bh, (rand() - 0.5) * 0.04, 0.055);
    const mat =
      b % 3 === 0 ? ctx.stoneTrimMat : b % 3 === 1 ? ctx.stoneWallMat : ctx.stoneDarkMat;
    addSeatedMesh(
      ctx,
      geo,
      mat,
      bx,
      by,
      yStep,
      rotY + (rand() - 0.5) * 0.16,
      (rand() - 0.5) * 0.14,
      (rand() - 0.5) * 0.16,
      1,
      1,
      1,
      { baseDarkness: 0.26 },
    );
  }
}

/**
 * Stair-step 3–4 protruding offset ashlar blocks down a collapsed wall end edge
 * so broken walls never terminate in a flat vertical cut.
 */
function addBrokenWallEndCourses(
  ctx: RuinBuildCtx,
  ex: number,
  ey: number,
  outDirX: number,
  outDirY: number,
  rotY: number,
  thickness: number,
  endHeight: number,
  rand: () => number,
): void {
  const courses = Math.max(3, Math.min(5, Math.round(endHeight / 0.52)));
  const perpX = Math.sin(rotY);
  const perpY = -Math.cos(rotY);

  for (let c = 0; c < courses; c++) {
    const frac = (c + 0.5) / courses;
    const yCenter = frac * endHeight * 0.88 + 0.12;
    // Lower courses protrude further out into the breach than upper broken courses.
    const protrude = (1.0 - frac * 0.72) * (0.28 + rand() * 0.36);
    const lateral = (rand() - 0.5) * thickness * 0.22;
    const bx = ex + outDirX * protrude + perpX * lateral;
    const by = ey + outDirY * protrude + perpY * lateral;

    const bw = 0.44 + rand() * 0.36;
    const bh = 0.28 + rand() * 0.22;
    const bd = thickness * (0.72 + rand() * 0.28);

    const geo = createTaperedBoxGeometry(bw, bd, bw * 0.92, bd * 0.92, bh);
    const mat = c === 0 ? ctx.stoneDarkMat : c % 2 === 0 ? ctx.stoneTrimMat : ctx.stoneWallMat;
    addSeatedMesh(
      ctx,
      geo,
      mat,
      bx,
      by,
      yCenter,
      rotY + (rand() - 0.5) * 0.12,
      (rand() - 0.5) * 0.08,
      (rand() - 0.5) * 0.12,
      1,
      1,
      1,
      { baseDarkness: c === 0 ? 0.46 : 0.24 },
    );
  }
}

interface WallRunOptions {
  buttresses?: boolean;
  /** Outward side for projecting buttresses (`-1` = local -Z, `1` = local +Z). */
  buttressSide?: 1 | -1;
  capStartBroken?: boolean;
  capEndBroken?: boolean;
  /** Skip registering grass exclusions / dark spots (e.g. off-map underground dungeon walls). */
  skipGrass?: boolean;
}

/**
 * Add a segmented tapered, buttressed ruined stone wall between `(ax, ay)` and `(bx, by)`
 * with wider beveled stone footing, offset ashlar breaks, and optional battlements,
 * registering tight colliders and grass exclusions ONLY along the solid wall body.
 */
function addRuinedWallRun(
  ctx: RuinBuildCtx,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  thickness: number,
  minH: number,
  maxH: number,
  battlements: boolean,
  rand: () => number,
  opts?: WallRunOptions,
): void {
  const dx = bx - ax;
  const dy = by - ay;
  const totalLen = Math.hypot(dx, dy);
  if (totalLen < 0.6) return;

  const dirX = dx / totalLen;
  const dirY = dy / totalLen;
  const rotY = Math.atan2(dy, dx);
  const segCount = Math.max(1, Math.round(totalLen / 1.85));
  const segLen = totalLen / segCount;
  const useButtresses = opts?.buttresses ?? true;
  const buttressSide = opts?.buttressSide ?? -1;

  let firstH = minH;
  let lastH = minH;

  for (let i = 0; i < segCount; i++) {
    const t = (i + 0.5) / segCount;
    const sx = ax + dx * t;
    const sy = ay + dy * t;

    // Taper height organically near broken wall ends.
    const endFactor = Math.min(i, segCount - 1 - i) === 0 && segCount > 2 ? 0.74 : 1.0;
    const h = (minH + rand() * (maxH - minH)) * endFactor;
    if (i === 0) firstH = h;
    if (i === segCount - 1) lastH = h;

    // 1. Wider beveled stone footing strip along the base (deep damp crevice AO).
    const baseH = Math.min(0.62, h * 0.36);
    const footingGeo = createTaperedBoxGeometry(
      segLen + 0.16,
      thickness + 0.30,
      segLen + 0.10,
      thickness + 0.12,
      baseH,
    );
    addSeatedMesh(ctx, footingGeo, ctx.stoneDarkMat, sx, sy, baseH * 0.5, rotY, 0, 0, 1, 1, 1, {
      baseDarkness: 0.48,
    });

    // 2. Tapered main weathered ashlar wall body with beveled top edge chamfer.
    const bodyGeo = createTaperedBoxGeometry(
      segLen + 0.08,
      thickness,
      segLen + 0.05,
      thickness * 0.86,
      h,
      (rand() - 0.5) * 0.05,
      0.075,
    );
    addSeatedMesh(ctx, bodyGeo, ctx.stoneWallMat, sx, sy, h * 0.5 + 0.06, rotY, 0, 0, 1, 1, 1, {
      baseDarkness: 0.42,
    });

    // 3. Projecting vertical buttresses at ends / regular intervals.
    if (useButtresses && (i === 0 || i === segCount - 1 || i % 2 === 1)) {
      const bOff = i === 0 && segCount > 1 ? -segLen * 0.25 : i === segCount - 1 && segCount > 1 ? segLen * 0.25 : 0;
      addWallButtress(
        ctx,
        sx + dirX * bOff,
        sy + dirY * bOff,
        rotY,
        buttressSide,
        thickness,
        h,
      );
    }

    // 4. Jagged battlements + offset protruding ashlar masonry blocks along broken wall tops.
    if (battlements && h > 1.8) {
      const merlonCount = rand() < 0.7 ? 2 : 1;
      for (let m = 0; m < merlonCount; m++) {
        if (rand() < 0.26) continue; // snapped missing tooth
        const frac = merlonCount === 1 ? 0 : m === 0 ? -0.27 : 0.27;
        const mx = sx + dirX * segLen * frac;
        const my = sy + dirY * segLen * frac;
        const mh = 0.38 + rand() * 0.54;
        const mSkew = (rand() - 0.5) * 0.07;
        const mGeo = createTaperedBoxGeometry(
          segLen * 0.40,
          thickness * 0.88,
          segLen * 0.35,
          thickness * 0.78,
          mh,
          mSkew,
          0.065,
        );
        addSeatedMesh(
          ctx,
          mGeo,
          m % 2 === 0 ? ctx.stoneTrimMat : ctx.stoneWallMat,
          mx,
          my,
          h + mh * 0.46 + (rand() - 0.5) * 0.09,
          rotY + (rand() - 0.5) * 0.08,
          (rand() - 0.5) * 0.13,
          (rand() - 0.5) * 0.15,
          1,
          1,
          1,
          { baseDarkness: 0.24 },
        );
      }
      // Subtle staggered coping stones bridging the broken parapet top.
      addOffsetAshlarTop(ctx, sx, sy, dirX, dirY, rotY, segLen, thickness * 0.88, h + 0.04, 3, rand);
    } else {
      // Non-crenellated broken wall tops get 3–4 staggered protruding offset ashlar blocks.
      const ashlarCount = 3 + (rand() < 0.45 ? 1 : 0);
      addOffsetAshlarTop(
        ctx,
        sx,
        sy,
        dirX,
        dirY,
        rotY,
        segLen,
        thickness * 0.90,
        h + 0.02,
        ashlarCount,
        rand,
      );
    }

    // Tight solid collider & grass exclusion ONLY under this wall segment.
    const colR = Math.max(thickness * 0.65, segLen * 0.46);
    ctx.colliders.push({ x: sx, y: sy, radius: colR });
    if (!opts?.skipGrass) {
      ctx.grassExclusions.push({ x: sx, y: sy, radius: colR + 0.32 });
      ctx.grassDarkSpots.push({ x: sx, y: sy, radius: colR + 1.4, strength: 0.42 });
    }
  }

  // 5. Offset protruding ashlar masonry stair-stepped down collapsed wall ends.
  if (opts?.capStartBroken) {
    addBrokenWallEndCourses(ctx, ax, ay, -dirX, -dirY, rotY, thickness, firstH, rand);
  }
  if (opts?.capEndBroken) {
    addBrokenWallEndCourses(ctx, bx, by, dirX, dirY, rotY, thickness, lastH, rand);
  }
}

/**
 * Construct a recessed pointed/Gothic archway framing a doorway or wall breach:
 * - Beveled stepped stone jambs flanking the open passage
 * - Deeply recessed dark inner arch reveal (`uniformShade = 0.50` + base AO)
 * - Angled pointed gothic voussoirs rising to a projecting keystone (or snapped half-arch)
 * - Offset broken ashlar masonry blocks along the arch spandrel crown.
 */
function addGothicArchway(
  ctx: RuinBuildCtx,
  cx: number,
  cy: number,
  rotY: number,
  openingWidth: number,
  jambHeight: number,
  wallThickness: number,
  intactArch: boolean,
  rand: () => number,
): void {
  const dirX = Math.cos(rotY);
  const dirY = Math.sin(rotY);
  const jambW = Math.max(0.42, wallThickness * 0.52);
  const halfSpan = openingWidth * 0.5;
  const jambOffset = halfSpan + jambW * 0.5;

  // 1. Left & right beveled stone jambs + stepped plinths + darkened inner reveals.
  for (let side = -1; side <= 1; side += 2) {
    const jx = cx + dirX * (side * jambOffset);
    const jy = cy + dirY * (side * jambOffset);
    const thisJambH = !intactArch && side > 0 ? jambHeight * 0.78 : jambHeight;

    // Jamb plinth base.
    const baseGeo = createTaperedBoxGeometry(
      jambW + 0.16,
      wallThickness + 0.20,
      jambW + 0.06,
      wallThickness + 0.08,
      0.38,
    );
    addSeatedMesh(ctx, baseGeo, ctx.stoneDarkMat, jx, jy, 0.19, rotY, 0, 0, 1, 1, 1, {
      baseDarkness: 0.48,
    });

    // Main beveled outer jamb pier.
    const jambGeo = createTaperedBoxGeometry(
      jambW,
      wallThickness + 0.08,
      jambW * 0.94,
      wallThickness + 0.02,
      thisJambH,
    );
    addSeatedMesh(
      ctx,
      jambGeo,
      side < 0 ? ctx.stoneTrimMat : ctx.stoneWallMat,
      jx,
      jy,
      thisJambH * 0.5 + 0.08,
      rotY,
      0,
      0,
      1,
      1,
      1,
      { baseDarkness: 0.44 },
    );

    // Impost molding cap at the arch springline.
    if (intactArch || side < 0) {
      const impGeo = createTaperedBoxGeometry(
        jambW + 0.12,
        wallThickness + 0.16,
        jambW + 0.20,
        wallThickness + 0.22,
        0.22,
      );
      addSeatedMesh(
        ctx,
        impGeo,
        ctx.stoneTrimMat,
        jx,
        jy,
        thisJambH + 0.16,
        rotY,
        0,
        0,
        1,
        1,
        1,
        { baseDarkness: 0.25 },
      );
    }

    // Recessed darker inner jamb reveal (gives deep shadowed frame inside the archway).
    const revW = 0.16;
    const rx = cx + dirX * (side * (halfSpan - revW * 0.35));
    const ry = cy + dirY * (side * (halfSpan - revW * 0.35));
    const revGeo = createTaperedBoxGeometry(
      revW,
      wallThickness * 0.72,
      revW,
      wallThickness * 0.72,
      thisJambH * 0.96,
    );
    addSeatedMesh(ctx, revGeo, ctx.stoneDarkMat, rx, ry, thisJambH * 0.48 + 0.08, rotY, 0, 0, 1, 1, 1, {
      baseDarkness: 0.40,
      uniformShade: 0.54,
    });
  }

  // 2. Pointed Gothic arch voussoirs curving up from both springlines toward the apex.
  const springY = jambHeight + 0.22;
  const archRise = Math.max(0.75, openingWidth * 0.44);
  const stepsPerSide = 4;

  for (let side = -1; side <= 1; side += 2) {
    // On a snapped half-arch, the right side stops after 1 broken haunch stone.
    const maxStep = !intactArch && side > 0 ? 1 : stepsPerSide;
    for (let s = 0; s < maxStep; s++) {
      const t0 = s / stepsPerSide;
      const t1 = (s + 1) / stepsPerSide;
      const tm = (t0 + t1) * 0.5;

      // Pointed gothic curve (quadratic ease-in toward the central apex).
      const xAlong = side * halfSpan * (1.0 - tm * 0.94);
      const yCurve = springY + archRise * Math.pow(tm, 0.72);
      const dxCurve = -side * halfSpan * 0.94;
      const dyCurve = archRise * 0.72 * Math.pow(Math.max(0.08, tm), -0.28);
      const slopeAngle = Math.atan2(dyCurve, dxCurve);
      // Local Z rotation tilts a horizontal block along the arch tangent.
      const tiltZ = side < 0 ? slopeAngle : slopeAngle - Math.PI;

      const vx = cx + dirX * xAlong;
      const vy = cy + dirY * xAlong;
      const vLen = (halfSpan / stepsPerSide) * 1.48;
      const vThick = 0.34;

      // Outer molded arch voussoir.
      const vGeo = createTaperedBoxGeometry(
        vLen,
        wallThickness + 0.14,
        vLen * 0.92,
        wallThickness + 0.08,
        vThick,
      );
      addSeatedMesh(
        ctx,
        vGeo,
        s % 2 === 0 ? ctx.stoneTrimMat : ctx.stoneWallMat,
        vx,
        vy,
        yCurve,
        rotY,
        0,
        tiltZ,
        1,
        1,
        1,
        { baseDarkness: 0.20 },
      );

      // Recessed dark underside soffit lining inside the gothic arch curve.
      const sofGeo = createTaperedBoxGeometry(
        vLen * 0.96,
        wallThickness * 0.68,
        vLen * 0.90,
        wallThickness * 0.64,
        vThick * 0.72,
      );
      addSeatedMesh(
        ctx,
        sofGeo,
        ctx.stoneDarkMat,
        vx - dirX * (side * 0.04),
        vy - dirY * (side * 0.04),
        yCurve - 0.11,
        rotY,
        0,
        tiltZ,
        1,
        1,
        1,
        { baseDarkness: 0.15, uniformShade: 0.48 },
      );
    }
  }

  // 3. Projecting pointed gothic keystone & broken spandrel masonry crown.
  const apexY = springY + archRise + 0.04;
  if (intactArch) {
    const keyGeo = createTaperedBoxGeometry(0.32, wallThickness + 0.24, 0.46, wallThickness + 0.28, 0.56);
    addSeatedMesh(ctx, keyGeo, ctx.stoneTrimMat, cx, cy, apexY + 0.04, rotY, 0, 0, 1, 1, 1, {
      baseDarkness: 0.24,
    });
    // Broken stepped masonry spandrel shoulders crowning the arch haunches.
    for (let side = -1; side <= 1; side += 2) {
      const spX = cx + dirX * (side * (halfSpan * 0.72));
      const spY = cy + dirY * (side * (halfSpan * 0.72));
      const spH = archRise * 0.58 + rand() * 0.22;
      const spGeo = createTaperedBoxGeometry(
        halfSpan * 0.74,
        wallThickness * 0.92,
        halfSpan * 0.66,
        wallThickness * 0.84,
        spH,
      );
      addSeatedMesh(ctx, spGeo, ctx.stoneWallMat, spX, spY, springY + spH * 0.52 + 0.10, rotY, 0, 0, 1, 1, 1, {
        baseDarkness: 0.30,
      });
    }
    // Offset ashlar stones along the broken arch crown.
    addOffsetAshlarTop(
      ctx,
      cx,
      cy,
      dirX,
      dirY,
      rotY,
      openingWidth * 0.95,
      wallThickness * 0.86,
      apexY + 0.22,
      4,
      rand,
    );
  } else {
    // Jagged broken spandrel ashlar on the surviving left shoulder of a fractured archway.
    const spX = cx - dirX * (halfSpan * 0.78);
    const spY = cy - dirY * (halfSpan * 0.78);
    addOffsetAshlarTop(
      ctx,
      spX,
      spY,
      dirX,
      dirY,
      rotY,
      halfSpan * 0.9,
      wallThickness * 0.86,
      springY + archRise * 0.55,
      3,
      rand,
    );
  }
}

/**
 * Kit 1 — `kind: 'keep'` (Ruined Castle / Keep):
 * Tapered buttressed U-shaped perimeter walls with a recessed Gothic breach gateway,
 * offset ashlar masonry breaks, 2 sculpted snapped corner watchtowers, and spilled
 * rubble + angled ashlar slabs. Open courtyard stays walkable for combat & grass regrowth.
 */
function buildKeepRuin(ctx: RuinBuildCtx, pad: RuinPad, rand: () => number): void {
  const cx = pad.x;
  const cy = pad.z;
  const halfW = Math.max(4.6, pad.radius * 0.78);
  const halfD = Math.max(4.4, pad.radius * 0.74);

  // Corner coordinates (south-west breach opens wide toward the approaching trail).
  const nwX = cx - halfW;
  const nwY = cy + halfD;
  const neX = cx + halfW;
  const neY = cy + halfD;
  const swX = cx - halfW;
  const swY = cy - halfD;
  const seX = cx + halfW;
  const seY = cy - halfD;

  // North curtain wall framing a grand recessed Gothic gatehouse archway across the central breach.
  addRuinedWallRun(ctx, nwX + 1.3, nwY, cx - 1.5, nwY, 1.05, 2.5, 3.6, true, rand, {
    buttressSide: -1,
    capEndBroken: true,
  });
  addRuinedWallRun(ctx, cx + 1.9, neY, neX - 1.2, neY, 1.05, 2.2, 3.4, true, rand, {
    buttressSide: -1,
    capStartBroken: true,
  });
  addGothicArchway(ctx, cx + 0.2, nwY, 0, 2.55, 2.35, 1.02, true, rand);
  addRubblePile(ctx, cx + 0.2, nwY - 0.65, 7, 1.65, rand);

  // East perimeter wall (mostly standing, buttressed outward to +X, broken stepping toward SE).
  addRuinedWallRun(ctx, neX, neY - 1.3, neX, cy - 0.6, 1.0, 2.3, 3.5, true, rand, {
    buttressSide: -1,
    capEndBroken: true,
  });
  addRuinedWallRun(ctx, neX, cy - 2.4, seX, seY + 0.4, 0.95, 1.1, 2.1, false, rand, {
    buttressSide: -1,
    capStartBroken: true,
  });
  addRubblePile(ctx, neX, cy - 1.5, 6, 1.4, rand);

  // West perimeter wall (partial northern half buttressed outward to -X + broken end).
  addRuinedWallRun(ctx, nwX, cy + 0.4, nwX, nwY - 1.3, 1.0, 2.0, 3.3, true, rand, {
    buttressSide: -1,
    capStartBroken: true,
  });
  addRubblePile(ctx, nwX, cy - 0.7, 6, 1.5, rand);

  // Short broken southern gate stub on the east side (wide open entrance from SW).
  addRuinedWallRun(ctx, seX - 0.5, seY, cx + 2.2, seY, 0.95, 1.3, 2.4, true, rand, {
    buttressSide: -1,
    capEndBroken: true,
  });
  addRubblePile(ctx, cx + 1.4, seY, 5, 1.3, rand);
  addRubblePile(ctx, swX + 0.8, swY + 0.6, 5, 1.4, rand);

  // Tower 1 (NW): Tapered cylindrical watchtower with projecting buttress pilasters,
  // recessed dark arrow slits, and staggered broken ashlar parapet rim.
  const t1H = 4.9;
  const t1Base = new THREE.CylinderGeometry(1.74, 2.02, 1.12, 12);
  addSeatedMesh(ctx, t1Base, ctx.stoneDarkMat, nwX, nwY, 0.56, 0, 0, 0, 1, 1, 1, {
    baseDarkness: 0.50,
  });
  const t1Shaft = new THREE.CylinderGeometry(1.44, 1.68, t1H, 12);
  addSeatedMesh(ctx, t1Shaft, ctx.stoneWallMat, nwX, nwY, t1H * 0.5 + 0.1, 0, 0, 0, 1, 1, 1, {
    baseDarkness: 0.42,
  });
  // 4 projecting stone buttress ribs around the watchtower perimeter.
  for (let b = 0; b < 4; b++) {
    const bang = (b / 4) * Math.PI * 2 + Math.PI * 0.25;
    const bx = nwX + Math.cos(bang) * 1.56;
    const by = nwY + Math.sin(bang) * 1.56;
    const ribH = 3.5 + (b % 2) * 0.6;
    const ribGeo = createTaperedBoxGeometry(0.46, 0.58, 0.36, 0.34, ribH);
    addSeatedMesh(
      ctx,
      ribGeo,
      ctx.stoneDarkMat,
      bx,
      by,
      ribH * 0.5 + 0.08,
      -bang + Math.PI * 0.5,
      0,
      0,
      1,
      1,
      1,
      { baseDarkness: 0.46 },
    );
  }
  // 2 recessed dark arrow-slit reveals on the tower face.
  for (let s = 0; s < 2; s++) {
    const sang = s === 0 ? -Math.PI * 0.25 : Math.PI * 0.75;
    const sx = nwX + Math.cos(sang) * 1.50;
    const sy = nwY + Math.sin(sang) * 1.50;
    const slitGeo = createTaperedBoxGeometry(0.20, 0.14, 0.18, 0.14, 1.15);
    addSeatedMesh(
      ctx,
      slitGeo,
      ctx.stoneDarkMat,
      sx,
      sy,
      3.15,
      -sang + Math.PI * 0.5,
      0,
      0,
      1,
      1,
      1,
      { baseDarkness: 0.20, uniformShade: 0.44 },
    );
  }
  // Broken toothed ashlar parapet ring with chamfered tilted merlons (no uniform flat crown).
  for (let m = 0; m < 8; m++) {
    const ang = (m / 8) * Math.PI * 2;
    if (m === 5 || m === 6) continue; // snapped missing rim section
    const mh = 0.38 + (m % 3) * 0.24 + rand() * 0.18;
    const mx = nwX + Math.cos(ang) * 1.32;
    const my = nwY + Math.sin(ang) * 1.32;
    const mGeo = createTaperedBoxGeometry(0.62, 0.42, 0.52, 0.34, mh, (rand() - 0.5) * 0.06, 0.06);
    addSeatedMesh(
      ctx,
      mGeo,
      m % 2 === 0 ? ctx.stoneTrimMat : ctx.stoneWallMat,
      mx,
      my,
      t1H + mh * 0.44 + (rand() - 0.5) * 0.08,
      -ang + Math.PI * 0.5 + (rand() - 0.5) * 0.10,
      (rand() - 0.5) * 0.13,
      (rand() - 0.5) * 0.13,
      1,
      1,
      1,
      { baseDarkness: 0.24 },
    );
  }
  ctx.colliders.push({ x: nwX, y: nwY, radius: 1.85 });
  ctx.grassExclusions.push({ x: nwX, y: nwY, radius: 2.25 });
  ctx.grassDarkSpots.push({ x: nwX, y: nwY, radius: 4.2, strength: 0.52 });

  // Tower 2 (NE): Tapered square corner bastion with corner buttresses & diagonal ashlar collapse.
  const t2H = 4.2;
  const t2Plinth = createTaperedBoxGeometry(3.05, 3.05, 2.78, 2.78, 0.92);
  addSeatedMesh(ctx, t2Plinth, ctx.stoneDarkMat, neX, neY, 0.46, 0.08, 0, 0, 1, 1, 1, {
    baseDarkness: 0.50,
  });
  const t2Lower = createTaperedBoxGeometry(2.60, 2.60, 2.40, 2.40, t2H * 0.68);
  addSeatedMesh(ctx, t2Lower, ctx.stoneWallMat, neX, neY, t2H * 0.34 + 0.12, 0.08, 0, 0, 1, 1, 1, {
    baseDarkness: 0.42,
  });
  // Surviving half-upper bastion corner + staggered ashlar break blocks.
  const t2Upper = createTaperedBoxGeometry(1.48, 2.34, 1.34, 2.18, t2H * 0.48);
  addSeatedMesh(
    ctx,
    t2Upper,
    ctx.stoneTrimMat,
    neX + 0.42,
    neY + 0.1,
    t2H * 0.78,
    0.08,
    0,
    0,
    1,
    1,
    1,
    { baseDarkness: 0.24 },
  );
  addOffsetAshlarTop(ctx, neX + 0.42, neY + 0.1, Math.cos(0.08), Math.sin(0.08), 0.08, 1.4, 2.0, t2H * 1.02, 4, rand);
  addWallButtress(ctx, neX + 0.45, neY + 1.22, 0.08, -1, 0.9, t2H * 0.85);
  addRubblePile(ctx, neX - 1.4, neY - 1.2, 5, 1.2, rand);
  ctx.colliders.push({ x: neX, y: neY, radius: 1.65 });
  ctx.grassExclusions.push({ x: neX, y: neY, radius: 2.05 });
  ctx.grassDarkSpots.push({ x: neX, y: neY, radius: 3.8, strength: 0.48 });
}

/**
 * Kit 2 — `kind: 'wreck'` (Wrecked House Foundation):
 * Low knee-high tapered buttressed stone foundation walls with offset ashlar breaks,
 * a tall weathered hearth chimney stack with a recessed firebox alcove, a recessed
 * pointed Gothic doorway arch, fallen timber beams, and spilled rubble slabs.
 */
function buildWreckRuin(ctx: RuinBuildCtx, pad: RuinPad, rand: () => number): void {
  const cx = pad.x;
  const cy = pad.z;
  const halfW = Math.max(3.1, pad.radius * 0.64);
  const halfD = Math.max(2.6, pad.radius * 0.54);

  // Low knee-high stone perimeter walls with open collapsed NW & SE corners + offset ashlar breaks.
  addRuinedWallRun(ctx, cx - halfW + 1.2, cy + halfD, cx + halfW, cy + halfD, 0.58, 0.68, 1.18, false, rand, {
    buttressSide: -1,
    capStartBroken: true,
  });
  addRuinedWallRun(ctx, cx + halfW, cy + halfD, cx + halfW, cy - halfD + 1.4, 0.58, 0.64, 1.08, false, rand, {
    buttressSide: -1,
    capEndBroken: true,
  });
  addRuinedWallRun(ctx, cx - halfW, cy - halfD, cx - 1.05, cy - halfD, 0.56, 0.62, 1.0, false, rand, {
    buttressSide: 1,
    buttresses: false,
  });
  addRuinedWallRun(ctx, cx + 1.15, cy - halfD, cx + halfW - 1.1, cy - halfD, 0.56, 0.60, 0.94, false, rand, {
    buttressSide: 1,
    buttresses: false,
    capEndBroken: true,
  });
  addRuinedWallRun(ctx, cx - halfW, cy - halfD, cx - halfW, cy + 0.5, 0.58, 0.70, 1.14, false, rand, {
    buttressSide: -1,
    capEndBroken: true,
  });

  // Surviving weathered stone chimney stack with tapered hearth, dark firebox alcove & corbeled crown.
  const chX = cx + halfW - 0.25;
  const chY = cy + halfD - 0.15;
  const hearthBase = createTaperedBoxGeometry(1.72, 1.42, 1.46, 1.22, 1.65);
  addSeatedMesh(ctx, hearthBase, ctx.stoneDarkMat, chX, chY, 0.82, 0.05, 0, 0, 1, 1, 1, {
    baseDarkness: 0.48,
  });
  // Dark recessed firebox opening facing inward (-Y / south-west into the wrecked house).
  const fireboxGeo = createTaperedBoxGeometry(0.76, 0.34, 0.64, 0.30, 0.96);
  addSeatedMesh(ctx, fireboxGeo, ctx.stoneDarkMat, chX - 0.08, chY - 0.54, 0.52, 0.05, 0, 0, 1, 1, 1, {
    baseDarkness: 0.35,
    uniformShade: 0.44,
  });
  const flueShaft = createTaperedBoxGeometry(1.16, 1.04, 0.92, 0.84, 2.48);
  addSeatedMesh(ctx, flueShaft, ctx.stoneWallMat, chX, chY, 2.55, 0.05, 0, 0, 1, 1, 1, {
    baseDarkness: 0.34,
  });
  const chimneyCorbel = createTaperedBoxGeometry(0.98, 0.90, 1.24, 1.12, 0.26);
  addSeatedMesh(ctx, chimneyCorbel, ctx.stoneTrimMat, chX, chY, 3.84, 0.05, 0.03, -0.04, 1, 1, 1, {
    baseDarkness: 0.22,
  });
  addOffsetAshlarTop(ctx, chX, chY, Math.cos(0.05), Math.sin(0.05), 0.05, 1.1, 0.96, 3.98, 3, rand);
  ctx.colliders.push({ x: chX, y: chY, radius: 0.92 });
  ctx.grassExclusions.push({ x: chX, y: chY, radius: 1.25 });
  ctx.grassDarkSpots.push({ x: chX, y: chY, radius: 2.8, strength: 0.48 });

  // Recessed pointed Gothic stone doorway archway on the south entrance (aligned with existing jamb colliders).
  addGothicArchway(ctx, cx + 0.035, cy - halfD, 0, 1.72, 1.95, 0.60, rand() < 0.65, rand);
  ctx.colliders.push({ x: cx - 1.05, y: cy - halfD, radius: 0.45 });
  ctx.colliders.push({ x: cx + 1.12, y: cy - halfD, radius: 0.45 });

  // Fallen charred timber beams resting across the collapsed NW corner (walkable/low).
  const beamA = createTaperedBoxGeometry(2.85, 0.24, 2.80, 0.22, 0.22);
  addSeatedMesh(ctx, beamA, ctx.timberMat, cx - 1.1, cy + 0.9, 0.34, 0.58, 0.06, -0.14, 1, 1, 1, {
    baseDarkness: 0.36,
    aoSpace: 'world',
  });
  const beamB = createTaperedBoxGeometry(2.85, 0.24, 2.80, 0.22, 0.22);
  addSeatedMesh(ctx, beamB, ctx.timberMat, cx + 0.95, cy + 0.55, 0.26, -0.78, -0.04, 0.08, 1, 1, 1, {
    baseDarkness: 0.36,
    aoSpace: 'world',
  });
  const shortBeam = createTaperedBoxGeometry(1.85, 0.22, 1.80, 0.20, 0.20);
  addSeatedMesh(ctx, shortBeam, ctx.timberMat, cx - 1.85, cy - 0.65, 0.22, 1.12, 0.04, -0.06, 1, 1, 1, {
    baseDarkness: 0.36,
    aoSpace: 'world',
  });

  // Scattered rubble & angled ashlar slabs at the collapsed corners (keeping interior open).
  addRubblePile(ctx, cx - halfW + 0.4, cy + halfD - 0.3, 5, 1.2, rand);
  addRubblePile(ctx, cx + halfW - 0.4, cy - halfD + 0.4, 5, 1.2, rand);
}

/**
 * Kit 3 — `kind: 'pillars'` (Broken Pillar Colonnade / Waystones):
 * Loose arc of 6 sculpted 12-flute stone columns (stepped plinth + torus molding + fluted shaft,
 * intact stepped capitals on tall survivors & jagged angled fractures on snapped shafts),
 * plus 2 sets of fallen broken 12-flute column drums resting half-buried in the meadow grass.
 */
function buildPillarsRuin(ctx: RuinBuildCtx, pad: RuinPad, rand: () => number): void {
  const cx = pad.x;
  const cy = pad.z;
  const arcR = Math.max(2.9, pad.radius * 0.66);
  const pillarCount = 6;
  const baseAngle = rand() * Math.PI * 2;
  const arcSpan = Math.PI * 1.45; // open arc so the player & grass flow freely through

  for (let i = 0; i < pillarCount; i++) {
    const t = i / (pillarCount - 1);
    const ang = baseAngle + t * arcSpan + (rand() - 0.5) * 0.12;
    const px = cx + Math.cos(ang) * arcR;
    const py = cy + Math.sin(ang) * arcR;
    const colH = 1.35 + rand() * 2.25;
    const isIntact = colH > 2.85;

    addSculptedColumn(
      ctx,
      px,
      py,
      0.41,
      colH,
      ang,
      i % 2 === 0 ? ctx.stoneWallMat : ctx.stoneTrimMat,
      isIntact,
      rand,
      (rand() - 0.5) * 0.04,
      (rand() - 0.5) * 0.04,
    );

    ctx.colliders.push({ x: px, y: py, radius: 0.58 });
    ctx.grassExclusions.push({ x: px, y: py, radius: 0.78 });
    ctx.grassDarkSpots.push({ x: px, y: py, radius: 2.1, strength: 0.38 });
  }

  // 2 toppled column runs segmented into 1-2 broken 12-flute drums resting embedded in the terrain.
  for (let f = 0; f < 2; f++) {
    const ang = baseAngle + arcSpan + 0.45 + f * 0.95;
    const fx = cx + Math.cos(ang) * (arcR * 0.84);
    const fy = cy + Math.sin(ang) * (arcR * 0.84);
    const drumTotalLen = 1.65 + rand() * 0.75;
    addFallenFlutedDrums(ctx, fx, fy, 0.37, drumTotalLen, ang + 0.4, ctx.stoneWallMat, rand);
    ctx.grassExclusions.push({ x: fx, y: fy, radius: 0.78 });
  }
}

/**
 * Kit 4 — `kind: 'arch'` (Broken Viaduct / Sun-Temple Archway):
 * Monumental walkable pointed stone arch spanning the valley approach, flanked by
 * twin heavy 12-flute columns and fallen column drums. Batched into the same <= 5
 * static ruin draw calls.
 */
function buildArchRuin(ctx: RuinBuildCtx, pad: RuinPad, rand: () => number): void {
  const cx = pad.x;
  const cy = pad.z;
  const rotY = pad.rotY ?? 0;
  const dirX = Math.cos(rotY);
  const dirY = Math.sin(rotY);
  const openingW = 4.6;
  const pierOffset = openingW * 0.5 + 0.65;

  // Grand spanning arch (intact or fractured depending on seed) leaving a wide 4.6u central passage.
  addGothicArchway(ctx, cx, cy, rotY, openingW, 3.1, 1.08, rand() < 0.78, rand);

  // Twin flanking sculpted 12-flute colonnade piers anchoring the viaduct shoulders.
  for (let side = -1; side <= 1; side += 2) {
    const px = cx + dirX * (side * (pierOffset + 1.05));
    const py = cy + dirY * (side * (pierOffset + 1.05));
    const colH = 2.6 + rand() * 1.45;
    addSculptedColumn(
      ctx,
      px,
      py,
      0.44,
      colH,
      rotY,
      side < 0 ? ctx.stoneTrimMat : ctx.stoneWallMat,
      colH > 3.2,
      rand,
    );
    // Colliders only on the flanking piers so the player walks smoothly through the archway.
    ctx.colliders.push({ x: cx + dirX * (side * pierOffset), y: cy + dirY * (side * pierOffset), radius: 0.88 });
    ctx.colliders.push({ x: px, y: py, radius: 0.65 });
    ctx.grassExclusions.push({ x: cx + dirX * (side * pierOffset), y: cy + dirY * (side * pierOffset), radius: 1.05 });
    ctx.grassDarkSpots.push({ x: cx + dirX * (side * pierOffset), y: cy + dirY * (side * pierOffset), radius: 2.8, strength: 0.44 });
  }

  // Fallen fluted drum resting beside one outer pier.
  const drumSide = rand() < 0.5 ? -1 : 1;
  const dx = cx + dirX * (drumSide * (pierOffset + 2.35));
  const dy = cy + dirY * (drumSide * (pierOffset + 2.35));
  addFallenFlutedDrums(ctx, dx, dy, 0.36, 1.85, rotY + 0.45, ctx.stoneWallMat, rand);
  ctx.grassExclusions.push({ x: dx, y: dy, radius: 0.8 });
}

/**
 * Kit 5 — `kind: 'dungeon_gate'` (Recessed Gothic Dungeon Entrance Pad):
 * Intact monumental pointed gothic archway framed by recessed dark alcove walls and
 * flanking waystone columns, ready for Pass 2 mini-dungeon teleportation.
 */
function buildDungeonGateRuin(ctx: RuinBuildCtx, pad: RuinPad, rand: () => number): void {
  const cx = pad.x;
  const cy = pad.z;
  const rotY = pad.rotY ?? 0;
  // Local arch span vector (along jambs) and outward/inward alcove normal.
  const dirX = Math.cos(rotY);
  const dirY = Math.sin(rotY);
  // Facing direction from the archway into the recessed alcove (away from the spur approach).
  const backX = Math.sin(rotY);
  const backY = -Math.cos(rotY);

  // Intact recessed gothic doorway archway.
  addGothicArchway(ctx, cx, cy, rotY, 2.5, 2.7, 1.12, true, rand);

  // Stepped stone threshold slab at the gate mouth.
  const slabGeo = createTaperedBoxGeometry(3.4, 2.4, 3.2, 2.2, 0.24);
  addSeatedMesh(ctx, slabGeo, ctx.stoneDarkMat, cx + backX * 0.4, cy + backY * 0.4, 0.12, rotY, 0, 0, 1, 1, 1, {
    baseDarkness: 0.35,
  });

  // Recessed back sanctuary wall closing the alcove behind the archway.
  const wallBackX = cx + backX * 2.15;
  const wallBackY = cy + backY * 2.15;
  addRuinedWallRun(
    ctx,
    wallBackX - dirX * 2.3,
    wallBackY - dirY * 2.3,
    wallBackX + dirX * 2.3,
    wallBackY + dirY * 2.3,
    0.95,
    2.4,
    3.4,
    true,
    rand,
    { buttresses: true, buttressSide: 1, capStartBroken: true, capEndBroken: true },
  );

  // Flanking jamb colliders + 2 iron torch sconces + weathered sentinel columns framing the dungeon spur mouth.
  for (let side = -1; side <= 1; side += 2) {
    const jx = cx + dirX * (side * 1.75);
    const jy = cy + dirY * (side * 1.75);
    ctx.colliders.push({ x: jx, y: jy, radius: 0.68 });
    ctx.grassExclusions.push({ x: jx, y: jy, radius: 0.95 });

    // Mount an iron torch sconce on the approach face of each archway jamb (merged into stoneDarkMat).
    const tx = cx + dirX * (side * 1.62) - backX * 0.68;
    const ty = cy + dirY * (side * 1.62) - backY * 0.68;
    const torchRotY = Math.atan2(-backY, -backX);
    addTorchSconceBracket(ctx, tx, ty, 2.15, torchRotY);
    ctx.outdoorTorchSockets.push({
      x: tx,
      z: ty,
      y: ctx.terrain.getHeightAt(tx, ty) + 2.15,
    });

    const fx = cx + dirX * (side * 2.45) - backX * 1.45;
    const fy = cy + dirY * (side * 2.45) - backY * 1.45;
    addSculptedColumn(ctx, fx, fy, 0.35, 1.85 + rand() * 0.85, rotY, ctx.stoneTrimMat, false, rand);
    ctx.colliders.push({ x: fx, y: fy, radius: 0.50 });
    ctx.grassExclusions.push({ x: fx, y: fy, radius: 0.72 });
    ctx.grassDarkSpots.push({ x: fx, y: fy, radius: 2.0, strength: 0.40 });
  }
  ctx.grassExclusions.push({ x: cx + backX * 0.6, y: cy + backY * 0.6, radius: 1.9 });
  ctx.grassDarkSpots.push({ x: cx + backX * 0.8, y: cy + backY * 0.8, radius: 3.4, strength: 0.52 });
  addRubblePile(ctx, wallBackX - dirX * 2.1, wallBackY - dirY * 2.1, 4, 1.1, rand);
  addRubblePile(ctx, wallBackX + dirX * 2.1, wallBackY + dirY * 2.1, 4, 1.1, rand);
}

/**
 * Add a wall/pillar-mounted iron torch sconce bracket directly into `ctx.stoneDarkMat`
 * inside `ctx.mergedBuckets` (zero extra draw calls). Flame sits cleanly above the cup
 * at `terrainHeight + flameLocalY`.
 */
function addTorchSconceBracket(
  ctx: RuinBuildCtx,
  wx: number,
  wy: number,
  flameLocalY: number,
  rotY: number,
): void {
  const baseOff = flameLocalY + 0.2; // cancels addSeatedMesh's -0.2 ground sink
  const backX = -Math.cos(rotY) * 0.16;
  const backY = -Math.sin(rotY) * 0.16;

  // Vertical iron wall plate
  const plateGeo = createTaperedBoxGeometry(0.10, 0.18, 0.08, 0.16, 0.42);
  addSeatedMesh(ctx, plateGeo, ctx.stoneDarkMat, wx + backX, wy + backY, baseOff - 0.34, rotY, 0, 0, 1, 1, 1, {
    baseDarkness: 0.35,
    uniformShade: 0.48,
  });

  // Angled iron torch handle shaft
  const shaftGeo = createTaperedBoxGeometry(0.08, 0.08, 0.11, 0.11, 0.42);
  addSeatedMesh(ctx, shaftGeo, ctx.stoneDarkMat, wx, wy, baseOff - 0.34, rotY, 0, -0.18, 1, 1, 1, {
    baseDarkness: 0.35,
    uniformShade: 0.52,
  });

  // Flared iron brazier cup right below the flame core
  const cupGeo = createTaperedBoxGeometry(0.13, 0.13, 0.22, 0.22, 0.15);
  addSeatedMesh(ctx, cupGeo, ctx.stoneDarkMat, wx, wy, baseOff - 0.14, rotY, 0, 0, 1, 1, 1, {
    baseDarkness: 0.20,
    uniformShade: 0.62,
  });
}

/**
 * Build the seeded procedural off-map Mini-Dungeon chamber at `(240, 0)` from a
 * `DungeonLayout` (Pillared Nave, L-Shaped Catacomb, Cross-Vault Crypt, or Split-Hall Cloister).
 * Every slab, wall, arch, pillar, rubble pile, altar, waystone, and iron torch sconce bracket
 * is pushed directly into `ctx.mergedBuckets` so total static ruin draw calls remain <= 5.
 */
function buildOffMapDungeonChamber(
  ctx: RuinBuildCtx,
  layout: DungeonLayout,
  rand: () => number,
): void {
  // 1. Floor slabs, stone runners & raised sanctuary dais.
  for (let i = 0; i < layout.floors.length; i++) {
    const fl = layout.floors[i];
    const isTrim = fl.material === 'trim';
    const isWall = fl.material === 'wall';
    const slabH = isTrim ? 0.16 : isWall ? 0.08 : 0.24;
    const topW = isTrim ? fl.width - 0.5 : isWall ? fl.width - 0.2 : fl.width;
    const topL = isTrim ? fl.length - 0.5 : isWall ? fl.length - 0.3 : fl.length;
    const floorGeo = createTaperedBoxGeometry(fl.width, fl.length, topW, topL, slabH);
    const mat = isTrim ? ctx.stoneTrimMat : isWall ? ctx.stoneWallMat : ctx.stoneDarkMat;
    addSeatedMesh(ctx, floorGeo, mat, fl.x, fl.z, fl.yOffset ?? 0.08, 0, 0, 0, 1, 1, 1, {
      baseDarkness: isTrim ? 0.15 : 0,
      uniformShade: isTrim ? 0.82 : isWall ? 0.78 : 0.70,
    });
  }

  // 2. Perimeter & interior divider crypt walls (all colliders registered in CollisionSystem).
  for (let i = 0; i < layout.walls.length; i++) {
    const w = layout.walls[i];
    addRuinedWallRun(
      ctx,
      w.ax,
      w.az,
      w.bx,
      w.bz,
      w.thickness ?? 1.15,
      w.minH ?? 3.25,
      w.maxH ?? 3.85,
      true,
      rand,
      {
        buttresses: w.buttresses ?? false,
        buttressSide: w.buttressSide ?? 1,
        capStartBroken: w.capStartBroken,
        capEndBroken: w.capEndBroken,
        skipGrass: true,
      },
    );
  }

  // 3. Gothic archways (sealed entrance/sanctuary alcoves + walkable interior turning/corridor arches).
  for (let i = 0; i < layout.arches.length; i++) {
    const arch = layout.arches[i];
    addGothicArchway(ctx, arch.x, arch.z, arch.rotY, arch.openingW, arch.height, arch.depth, true, rand);
    const dirX = Math.cos(arch.rotY);
    const dirY = Math.sin(arch.rotY);
    const normX = -Math.sin(arch.rotY);
    const normY = Math.cos(arch.rotY);

    if (arch.sealed) {
      const side = arch.sealSide ?? -1;
      const sealGeo = createTaperedBoxGeometry(arch.openingW + 0.4, 0.45, arch.openingW + 0.4, 0.45, arch.height + 0.75);
      addSeatedMesh(
        ctx,
        sealGeo,
        ctx.stoneDarkMat,
        arch.x + normX * (side * 0.72),
        arch.z + normY * (side * 0.72),
        (arch.height + 0.75) * 0.5 + 0.2,
        arch.rotY,
        0,
        0,
        1,
        1,
        1,
        { baseDarkness: 0.4, uniformShade: 0.35 },
      );
      ctx.colliders.push({
        x: arch.x + normX * (side * 0.3),
        y: arch.z + normY * (side * 0.3),
        radius: Math.max(1.6, arch.openingW * 0.62),
      });
    } else {
      // Walkable interior arch: register only the two flanking jamb piers in CollisionSystem.
      const jambOff = arch.openingW * 0.5 + 0.56;
      ctx.colliders.push({ x: arch.x - dirX * jambOff, y: arch.z - dirY * jambOff, radius: 0.56 });
      ctx.colliders.push({ x: arch.x + dirX * jambOff, y: arch.z + dirY * jambOff, radius: 0.56 });
    }
  }

  // 4. Sculpted 12-flute interior columns + colliders.
  for (let i = 0; i < layout.pillars.length; i++) {
    const p = layout.pillars[i];
    addSculptedColumn(
      ctx,
      p.x,
      p.z,
      p.radius,
      p.height,
      i * 0.7,
      i % 2 === 0 ? ctx.stoneTrimMat : ctx.stoneWallMat,
      p.intact,
      rand,
    );
    ctx.colliders.push({ x: p.x, y: p.z, radius: p.radius + 0.22 });
  }

  // 5. Interior rubble piles (skip grass exclusions off-map).
  for (let i = 0; i < layout.rubble.length; i++) {
    const r = layout.rubble[i];
    addRubblePile(ctx, r.x, r.z, r.count, r.spread, rand, false);
  }

  // 6. Boon Altar pedestal at dynamic layout socket.
  const ax = layout.boonX;
  const ay = layout.boonZ;
  const altarBase = createTaperedBoxGeometry(2.1, 1.6, 1.8, 1.35, 0.42);
  addSeatedMesh(ctx, altarBase, ctx.stoneDarkMat, ax, ay, 0.41, 0, 0, 0, 1, 1, 1, { baseDarkness: 0.42 });
  const altarBody = createTaperedBoxGeometry(1.42, 1.05, 1.24, 0.92, 0.92);
  addSeatedMesh(ctx, altarBody, ctx.stoneWallMat, ax, ay, 1.02, 0, 0, 0, 1, 1, 1, { baseDarkness: 0.32 });
  const altarTop = createTaperedBoxGeometry(1.65, 1.22, 1.72, 1.28, 0.22, 0, 0.05);
  addSeatedMesh(ctx, altarTop, ctx.stoneTrimMat, ax, ay, 1.56, 0, 0, 0, 1, 1, 1, { baseDarkness: 0.18 });
  ctx.colliders.push({ x: ax, y: ay, radius: 1.05 });

  // 7. Lore Echo Waystone stele at dynamic layout socket.
  const lx = layout.loreX;
  const ly = layout.loreZ;
  const stelePlinth = createTaperedBoxGeometry(1.18, 1.18, 0.98, 0.98, 0.36);
  addSeatedMesh(ctx, stelePlinth, ctx.stoneDarkMat, lx, ly, 0.38, 0.22, 0, 0, 1, 1, 1, { baseDarkness: 0.45 });
  const steleShaft = createTaperedBoxGeometry(0.68, 0.44, 0.48, 0.32, 2.05, 0.08, 0.05);
  addSeatedMesh(ctx, steleShaft, ctx.stoneTrimMat, lx, ly, 1.48, 0.22, 0, 0, 1, 1, 1, { baseDarkness: 0.30 });
  ctx.colliders.push({ x: lx, y: ly, radius: 0.72 });

  // 8. Wall/pillar-mounted iron torch sconces (merged into the same <= 5 draw-call static batch).
  for (let i = 0; i < layout.torches.length; i++) {
    const t = layout.torches[i];
    addTorchSconceBracket(ctx, t.x, t.z, t.y, t.rotY);
  }
}

/** Build instanced sculpted rock batches for riverBoulders, bankStones, and hillOutcrops. */
function buildInstancedStones(
  ctx: RuinBuildCtx,
  riverBoulders: readonly StonePlacement[],
  bankStones: readonly StonePlacement[],
  hillOutcrops: readonly StonePlacement[],
  wetBoulderMat: THREE.MeshStandardMaterial,
  mossRockMat: THREE.MeshStandardMaterial,
  rockGeos: readonly THREE.BufferGeometry[],
): void {
  const dummy = new THREE.Object3D();

  // Group instances into [variant 0..2] for wet river stones and mossy/dry stones.
  const wetBuckets: THREE.Matrix4[][] = [[], [], []];
  const dryBuckets: THREE.Matrix4[][] = [[], [], []];

  // 1. River boulders: seat so tops break y = 0.0 by 0.25..0.90 units with dark wet submerged bases.
  for (let i = 0; i < riverBoulders.length; i++) {
    const b = riverBoulders[i];
    const variant = i % rockGeos.length;
    const bedY = Math.min(-0.25, ctx.terrain.getHeightAt(b.x, b.z));
    const peekAboveWater = clamp(0.24 + (b.radius - 0.55) * 0.72, 0.25, 0.90);
    const bottomY = bedY - 0.28;
    const totalH = Math.max(0.55, peekAboveWater - bottomY);
    const centerY = bottomY + totalH * 0.5;

    dummy.position.set(b.x, centerY, -b.z);
    dummy.rotation.set(
      ((i * 17) % 11 - 5) * 0.035,
      b.rotY,
      ((i * 23) % 11 - 5) * 0.035,
    );
    dummy.scale.set(b.radius * 1.05, totalH, b.radius * 0.95);
    dummy.updateMatrix();
    wetBuckets[variant].push(dummy.matrix.clone());

    if (b.radius >= 0.85) {
      ctx.colliders.push({ x: b.x, y: b.z, radius: b.radius * 0.92 });
    }
  }

  // 2. Dynamic bank stones: half-submerged along the shoreline (-0.18..+0.28).
  for (let i = 0; i < bankStones.length; i++) {
    const s = bankStones[i];
    const variant = (i + 1) % rockGeos.length;
    const groundY = ctx.terrain.getHeightAt(s.x, s.z);
    const isWet = groundY <= 0.14;

    dummy.position.set(s.x, groundY + s.height * 0.14, -s.z);
    dummy.rotation.set(
      ((i * 13) % 9 - 4) * 0.05,
      s.rotY,
      ((i * 29) % 9 - 4) * 0.05,
    );
    dummy.scale.set(s.radius * 1.08, Math.max(0.24, s.height * 1.15), s.radius * 0.92);
    dummy.updateMatrix();
    (isWet ? wetBuckets : dryBuckets)[variant].push(dummy.matrix.clone());
  }

  // 3. Hillside rock outcrops: dark angled mossy rock ledges on slopes > 11 deg.
  for (let i = 0; i < hillOutcrops.length; i++) {
    const o = hillOutcrops[i];
    const variant = (i + 2) % rockGeos.length;
    const groundY = ctx.terrain.getHeightAt(o.x, o.z);

    dummy.position.set(o.x, groundY + o.height * 0.16 - 0.12, -o.z);
    dummy.rotation.set(0.18, o.rotY, -0.14);
    dummy.scale.set(o.radius * 1.18, o.height * 1.22, o.radius * 0.88);
    dummy.updateMatrix();
    dryBuckets[variant].push(dummy.matrix.clone());

    if (o.radius >= 0.85) {
      ctx.colliders.push({ x: o.x, y: o.z, radius: o.radius * 0.88 });
    }
    ctx.grassExclusions.push({ x: o.x, y: o.z, radius: o.radius * 0.82 });
    ctx.grassDarkSpots.push({ x: o.x, y: o.z, radius: o.radius * 1.8, strength: 0.38 });
  }

  const emitBatches = (buckets: THREE.Matrix4[][], mat: THREE.MeshStandardMaterial): void => {
    for (let v = 0; v < rockGeos.length; v++) {
      const list = buckets[v];
      if (list.length === 0) continue;
      const inst = new THREE.InstancedMesh(rockGeos[v], mat, list.length);
      inst.castShadow = true;
      inst.receiveShadow = true;
      inst.frustumCulled = false;
      for (let i = 0; i < list.length; i++) {
        inst.setMatrixAt(i, list[i]);
      }
      inst.instanceMatrix.needsUpdate = true;
      ctx.root.add(inst);
    }
  };

  emitBatches(wetBuckets, wetBoulderMat);
  emitBatches(dryBuckets, mossRockMat);
}

/**
 * Render weathered trailside standing broken 12-flute columns (with stepped plinth,
 * torus base, and jagged angled fracture caps) and half-buried fallen fluted drums.
 */
function buildRoadPillars(
  ctx: RuinBuildCtx,
  roadPillars: readonly RoadPillarPlacement[],
  rand: () => number,
): void {
  for (let i = 0; i < roadPillars.length; i++) {
    const p = roadPillars[i];
    if (p.fallen) {
      addFallenFlutedDrums(
        ctx,
        p.x,
        p.z,
        0.32,
        Math.max(0.95, p.brokenHeight),
        p.rotY,
        i % 2 === 0 ? ctx.stoneWallMat : ctx.stoneDarkMat,
        rand,
      );
      ctx.grassExclusions.push({ x: p.x, y: p.z, radius: 0.65 });
    } else {
      addSculptedColumn(
        ctx,
        p.x,
        p.z,
        0.33,
        Math.max(0.85, p.brokenHeight),
        p.rotY,
        i % 2 === 0 ? ctx.stoneTrimMat : ctx.stoneWallMat,
        false,
        rand,
        0.03,
        -0.02,
      );
      ctx.colliders.push({ x: p.x, y: p.z, radius: 0.46 });
      ctx.grassExclusions.push({ x: p.x, y: p.z, radius: 0.68 });
      ctx.grassDarkSpots.push({ x: p.x, y: p.z, radius: 1.7, strength: 0.34 });
    }
  }
}

/**
 * Construct all Level 1 modular ruins (`keep`, `wreck`, `pillars`) and natural sculpted
 * stones (`riverBoulders`, `bankStones`, `hillOutcrops`, `roadPillars`) with V2.2
 * normal-mapped stone/rock relief, baked crevice vertex-color AO, exact 2D colliders,
 * and fine-grained grass exclusions in <= 5 batched static ruin draw calls.
 */
export function buildLevel1ProceduralStructures(
  world: GeneratedLevel1World | null,
  terrain: TerrainGrid,
  options?: ProceduralStructuresOptions,
): ProceduralWorldBuildResult {
  const root = new THREE.Group();
  root.name = 'level1_procedural_ruins_and_rocks';
  const seed = world?.config.seed ?? options?.seed ?? 1337;

  // 5 batched ruin & road-pillar materials with vertex-color AO enabled.
  const stoneWallMat = createPatchedMaterial(0x5e6975, 'stone', 1.2, 0.86, 0.04, true);
  const stoneDarkMat = createPatchedMaterial(0x36404a, 'stone', 1.25, 0.90, 0.03, true);
  const stoneTrimMat = createPatchedMaterial(0x8895a3, 'stone', 1.05, 0.78, 0.05, true);
  const rubbleMat = createPatchedMaterial(0x46515c, 'rock', 1.25, 0.92, 0.03, true);
  const timberMat = createPatchedMaterial(0x412f22, 'bark', 1.15, 0.92, 0.02, true);

  // 2 instanced natural-rock materials (InstancedMesh rock geometries carry no vertex color attr).
  const mossRockMat = createPatchedMaterial(0x2f3e38, 'rock', 1.30, 0.88, 0.04, false);
  const wetBoulderMat = createPatchedMaterial(0x313e4b, 'rock', 1.22, 0.52, 0.14, false);

  const materials = [
    stoneWallMat,
    stoneDarkMat,
    stoneTrimMat,
    rubbleMat,
    mossRockMat,
    wetBoulderMat,
    timberMat,
  ];

  const rockGeos = [
    createSculptedRockGeometry(seed + 11, 1, 0.62, 1.08, 0.94),
    createSculptedRockGeometry(seed + 29, 1, 0.56, 0.92, 1.12),
    createSculptedRockGeometry(seed + 47, 0, 0.58, 1.16, 0.88),
  ];

  const ctx: RuinBuildCtx = {
    root,
    terrain,
    geometries: [...rockGeos],
    mergedBuckets: new Map(),
    colliders: [],
    grassExclusions: [],
    grassDarkSpots: [],
    outdoorTorchSockets: [],
    stoneWallMat,
    stoneDarkMat,
    stoneTrimMat,
    rubbleMat,
    timberMat,
    rubbleRockGeo: rockGeos[2],
  };

  const rand = createMulberry32(seed ^ 0x7f4a7c15);

  if (world) {
    // 1. Modular Ruin Kits on every reserved RuinPad (all merged into <= 5 static draw calls).
    for (let i = 0; i < world.ruinPads.length; i++) {
      const pad = world.ruinPads[i];
      if (pad.kind === 'keep') {
        buildKeepRuin(ctx, pad, rand);
      } else if (pad.kind === 'wreck') {
        buildWreckRuin(ctx, pad, rand);
      } else if (pad.kind === 'arch') {
        buildArchRuin(ctx, pad, rand);
      } else if (pad.kind === 'dungeon_gate') {
        buildDungeonGateRuin(ctx, pad, rand);
      } else {
        buildPillarsRuin(ctx, pad, rand);
      }
    }

    // 2. Sculpted instanced river boulders, dynamic bank stones, and hillside rock outcrops.
    buildInstancedStones(
      ctx,
      world.riverBoulders,
      world.bankStones,
      world.hillOutcrops,
      wetBoulderMat,
      mossRockMat,
      rockGeos,
    );

    // 3. Trailside broken 12-flute stone columns & half-buried fallen fluted drums.
    buildRoadPillars(ctx, world.roadPillars, rand);
  }

  // 3B. Optional standalone outdoor dungeon entrance archway (e.g. Level 3 wheatfield edge).
  if (options?.extraDungeonEntrance) {
    const ent = options.extraDungeonEntrance;
    buildDungeonGateRuin(
      ctx,
      { x: ent.x, z: ent.z, radius: 4.8, kind: 'dungeon_gate', rotY: ent.rotY },
      rand,
    );
  }

  // 3C. Seeded procedural off-map Mini-Dungeon merged into the exact same <= 5 draw calls.
  if (options?.includeOffMapChamber !== false) {
    const layout =
      options?.dungeonLayout ?? generateDungeonLayout(seed, options?.levelIndex ?? 1);
    buildOffMapDungeonChamber(ctx, layout, rand);
  }

  // 4. Merge all static ruin & road-pillar pieces by material into <= 5 batched draw calls
  //    (eliminates ~150+ individual meshes across 9 render passes per frame).
  for (const [mat, bucket] of ctx.mergedBuckets.entries()) {
    if (bucket.length === 0) continue;
    const merged = mergeGeometries(bucket, false);
    for (let i = 0; i < bucket.length; i++) bucket[i].dispose();
    if (!merged) continue;
    merged.computeBoundingSphere();
    ctx.geometries.push(merged);
    const mesh = new THREE.Mesh(merged, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    root.add(mesh);
  }
  ctx.mergedBuckets.clear();

  const dispose = (): void => {
    untrackV2Materials(root);
    root.traverse((node) => {
      if (node instanceof THREE.InstancedMesh) {
        node.dispose();
      }
    });
    for (let i = 0; i < ctx.geometries.length; i++) {
      ctx.geometries[i].dispose();
    }
    for (let i = 0; i < materials.length; i++) {
      materials[i].dispose();
    }
    root.clear();
  };

  return {
    root,
    colliders: ctx.colliders,
    grassExclusions: ctx.grassExclusions,
    grassDarkSpots: ctx.grassDarkSpots,
    outdoorTorchSockets: ctx.outdoorTorchSockets,
    dispose,
  };
}
