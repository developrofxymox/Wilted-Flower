import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { TerrainGrid } from '../core/TerrainGrid';
import {
  generateDungeonLayout,
  type BossArena,
  type BossRunUp,
  type DungeonEntrance,
  type DungeonLayout,
  type GeneratedLevel1World,
  type RoadPillarPlacement,
  type RuinPad,
  type StonePlacement,
} from '../world/ProceduralWorldGen';
import {
  applyV2SurfacePatch,
  applyWorldAssetTonalCompression,
  untrackV2Material,
  untrackV2Materials,
  type ProceduralNormalKind,
} from './ProceduralNormals';

/** Shared fallback coordinates for the flat (y = 0) off-map Multi-Room Crypt at `(260, 0)`. */
export const DUNGEON_CHAMBER = {
  centerX: 260,
  centerZ: 0,
  width: 56,
  length: 58,
  spawnX: 260,
  spawnZ: -26.5,
  exitArchX: 260,
  exitArchZ: -30.2,
  guardX: 281.6,
  guardZ: 3.4,
  loreX: 283.2,
  loreZ: -4.6,
  boonX: 282.0,
  boonZ: 10.2,
  puzzleX: 237.5,
  puzzleZ: 2.0,
} as const;

export interface OutdoorTorchSocket {
  x: number;
  /** Gameplay North-South coordinate (`-worldZ` in Three.js). */
  z: number;
  /** World-space flame height above Y = 0. */
  y: number;
}

export interface ProceduralStructuresOptions {
  /** Extra outdoor dungeon entrance archway (used on non-valley layouts when a dungeon exists). */
  extraDungeonEntrance?: DungeonEntrance | null;
  /** Whether to batch the off-map procedural dungeon into the same <= 5 draw calls. */
  includeOffMapChamber?: boolean;
  /** Pre-generated procedural dungeon layout (falls back to `generateDungeonLayout(seed, levelIndex)`). */
  dungeonLayout?: DungeonLayout | null;
  /** 1-based level index used for deterministic dungeon layout selection when `dungeonLayout` is omitted. */
  levelIndex?: number;
  /** Seed fallback when `world` is null (Level 3 wheatfield). */
  seed?: number;
  /** Optional standalone boss arena + run-up spec when `world` is null (Level 3 wheatfield). */
  standaloneBossArena?: {
    arena: BossArena;
    runUp: BossRunUp;
    dungeonEntrance?: DungeonEntrance | null;
  } | null;
  /** Optional lone weathered roadside Buried Shrine Waystone (Level 3 Ronin secret lore). */
  roadsideShrine?: {
    x: number;
    z: number;
  } | null;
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
  let dirty = false;
  if (map.minFilter !== THREE.LinearMipmapLinearFilter) {
    map.minFilter = THREE.LinearMipmapLinearFilter;
    dirty = true;
  }
  if (map.magFilter !== THREE.LinearFilter) {
    map.magFilter = THREE.LinearFilter;
    dirty = true;
  }
  if (!map.generateMipmaps) {
    map.generateMipmaps = true;
    dirty = true;
  }
  if (map.anisotropy < 4) {
    map.anisotropy = 4;
    dirty = true;
  }
  if (dirty) map.needsUpdate = true;
}

function createPatchedMaterial(
  colorHex: number,
  normalKind: ProceduralNormalKind,
  normalScale: number,
  roughness: number,
  metalness = 0.04,
  vertexColors = false,
  usePolygonOffset = false,
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: colorHex,
    roughness,
    metalness,
    flatShading: true,
    vertexColors,
    polygonOffset: usePolygonOffset,
    polygonOffsetFactor: usePolygonOffset ? -2 : 0,
    polygonOffsetUnits: usePolygonOffset ? -2 : 0,
  });
  mat.userData.baseColor = mat.color.clone();
  applyV2SurfacePatch(mat, {
    normalKind,
    normalScale,
    isCharacter: false,
    isTreeCanopy: false,
  });
  configureAntialiasedNormalMap(mat);
  // Enable procedural triplanar running-bond brick masonry strictly on cut stone ('stone');
  // keep natural boulders/rubble ('rock') and timber ('bark') organic with zero brick seams.
  applyWorldAssetTonalCompression(mat, 0.72, normalKind === 'stone');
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

    // 25%..37% top-cap darkening with a subtle cool-moss tint bias, plus a <= 0.76
    // ceiling on upward-facing floor/dais planes (`ny > 0.85`) to stop bright-slab shudder.
    const darken = (0.25 + patch * 0.12) * upMask;
    const idx = i * 3;
    let r = colors[idx] * (1.0 - darken * 1.06);
    let g = colors[idx + 1] * (1.0 - darken * 0.96);
    let b = colors[idx + 2] * (1.0 - darken * 1.02);
    if (ny > 0.85) {
      if (r > 0.76) r = 0.76;
      if (g > 0.76) g = 0.76;
      if (b > 0.76) b = 0.76;
    }
    colors[idx] = r;
    colors[idx + 1] = g;
    colors[idx + 2] = b;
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
 * Build the seeded procedural off-map Multi-Room Crypt at `(260, 0)` from a
 * `DungeonLayout` (4 interconnected rooms: Entry Antechamber, Main Nave / Crossroads,
 * Boon & Lore Sanctum, and Octagonal Sealed Puzzle Chamber).
 * Every slab, wall, arch, pillar, rubble pile, altar, waystone, puzzle seal pedestal,
 * and iron torch sconce bracket is pushed directly into `ctx.mergedBuckets` so total
 * static ruin draw calls remain <= 5.
 */
function buildOffMapDungeonChamber(
  ctx: RuinBuildCtx,
  layout: DungeonLayout,
  rand: () => number,
): void {
  // 1. Floor slabs, stone runners & raised sanctuary/octagonal puzzle dais.
  for (let i = 0; i < layout.floors.length; i++) {
    const fl = layout.floors[i];
    const isTrim = fl.material === 'trim';
    const isWall = fl.material === 'wall';
    const slabH = isTrim ? 0.16 : isWall ? 0.08 : 0.24;
    const topW = isTrim ? fl.width - 0.5 : isWall ? fl.width - 0.2 : fl.width;
    const topL = isTrim ? fl.length - 0.5 : isWall ? fl.length - 0.3 : fl.length;
    const floorGeo = createTaperedBoxGeometry(fl.width, fl.length, topW, topL, slabH);
    const mat = isTrim ? ctx.stoneTrimMat : isWall ? ctx.stoneWallMat : ctx.stoneDarkMat;
    addSeatedMesh(ctx, floorGeo, mat, fl.x, fl.z, fl.yOffset ?? 0.08, fl.rotY ?? 0, 0, 0, 1, 1, 1, {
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

  // 8. Room 4 Sealed Puzzle Chamber — Dormant Seal Pedestal (future alt-ending offering hook).
  const px = layout.puzzlePedestalPos.x;
  const py = layout.puzzlePedestalPos.z;
  // Two crossed octagonal stepped base slabs.
  for (let m = 0; m < 2; m++) {
    const baseGeo = createTaperedBoxGeometry(2.15, 2.15, 1.88, 1.88, 0.34);
    addSeatedMesh(ctx, baseGeo, ctx.stoneDarkMat, px, py, 0.36 + m * 0.004, (m * Math.PI) / 4, 0, 0, 1, 1, 1, {
      baseDarkness: 0.44,
    });
  }
  const sealPillar = createTaperedBoxGeometry(1.18, 1.18, 0.96, 0.96, 0.98);
  addSeatedMesh(ctx, sealPillar, ctx.stoneWallMat, px, py, 0.98, Math.PI * 0.125, 0, 0, 1, 1, 1, {
    baseDarkness: 0.34,
  });
  const sealCap = createTaperedBoxGeometry(1.48, 1.48, 1.56, 1.56, 0.24, 0, 0.05);
  addSeatedMesh(ctx, sealCap, ctx.stoneTrimMat, px, py, 1.56, Math.PI * 0.125, 0, 0, 1, 1, 1, {
    baseDarkness: 0.18,
  });
  // Three recessed dormant offering sockets arranged in a triangle atop the seal slab.
  for (let r = 0; r < 3; r++) {
    const a = (r * Math.PI * 2) / 3 + Math.PI * 0.5;
    const rx = px + Math.cos(a) * 0.44;
    const ry = py + Math.sin(a) * 0.44;
    const sockGeo = createTaperedBoxGeometry(0.24, 0.24, 0.18, 0.18, 0.12);
    addSeatedMesh(ctx, sockGeo, ctx.stoneDarkMat, rx, ry, 1.72, a, 0, 0, 1, 1, 1, {
      baseDarkness: 0.2,
      uniformShade: 0.46,
    });
  }
  ctx.colliders.push({ x: px, y: py, radius: 1.05 });

  // 9. Wall/pillar-mounted iron torch sconces (merged into the same <= 5 draw-call static batch).
  for (let i = 0; i < layout.torches.length; i++) {
    const t = layout.torches[i];
    addTorchSconceBracket(ctx, t.x, t.z, t.y, t.rotY);
  }
}

/**
 * Weathered carved roadside Buried Shrine Waystone (Level 3 Lantern Walk secret Ronin lore).
 * Merged directly into `ctx.mergedBuckets` (zero extra draw calls).
 */
function addRoadsideShrineWaystone(
  ctx: RuinBuildCtx,
  wx: number,
  wy: number,
  rand: () => number,
): void {
  const rotY = 0.42;
  // Low mossy stone base & stepped plinth.
  const stepGeo = createTaperedBoxGeometry(2.1, 1.9, 1.85, 1.65, 0.24);
  addSeatedMesh(ctx, stepGeo, ctx.stoneDarkMat, wx, wy, 0.12, rotY, 0, 0, 1, 1, 1, {
    baseDarkness: 0.48,
  });
  const plinthGeo = createTaperedBoxGeometry(1.32, 1.12, 1.12, 0.96, 0.34);
  addSeatedMesh(ctx, plinthGeo, ctx.stoneWallMat, wx, wy, 0.38, rotY, 0, 0, 1, 1, 1, {
    baseDarkness: 0.42,
  });
  // Tall weathered inscribed stele monolith slightly leaning with age.
  const steleGeo = createTaperedBoxGeometry(0.76, 0.44, 0.54, 0.32, 2.25, 0.06, 0.055);
  addSeatedMesh(ctx, steleGeo, ctx.stoneTrimMat, wx, wy, 1.56, rotY, 0.03, -0.05, 1, 1, 1, {
    baseDarkness: 0.30,
  });
  // Dark carved inscription tablet face on the path-facing side.
  const tabletGeo = createTaperedBoxGeometry(0.46, 0.10, 0.40, 0.08, 1.18);
  addSeatedMesh(
    ctx,
    tabletGeo,
    ctx.stoneDarkMat,
    wx + Math.cos(rotY) * 0.06 + Math.sin(rotY) * 0.20,
    wy + Math.sin(rotY) * 0.06 - Math.cos(rotY) * 0.20,
    1.50,
    rotY,
    0.03,
    -0.05,
    1,
    1,
    1,
    { baseDarkness: 0.18, uniformShade: 0.46 },
  );
  // Small weathered stone offering basin + scattered shrine rubble beside the plinth.
  const bowlGeo = createTaperedBoxGeometry(0.42, 0.42, 0.56, 0.56, 0.30);
  addSeatedMesh(ctx, bowlGeo, ctx.stoneWallMat, wx + 0.85, wy - 0.42, 0.24, rotY + 0.3, 0, 0, 1, 1, 1, {
    baseDarkness: 0.40,
  });
  addRubblePile(ctx, wx - 0.95, wy + 0.55, 3, 0.72, rand, true);

  ctx.colliders.push({ x: wx, y: wy, radius: 0.78 });
  ctx.grassExclusions.push({ x: wx, y: wy, radius: 1.45 });
  ctx.grassDarkSpots.push({ x: wx, y: wy, radius: 2.35, strength: 0.40 });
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
 * Flush decorative stone paving slab seated `>= +0.08` above the flattened
 * terrain pad (deeply skirted below ground so ramped approaches never show gaps
 * and horizontal inlays never z-fight with `GroundLayer`).
 */
function addFlushSlab(
  ctx: RuinBuildCtx,
  wx: number,
  wy: number,
  width: number,
  depth: number,
  rotY: number,
  mat: THREE.Material,
  topLift = 0.08,
): void {
  const effectiveLift = Math.max(0.08, topLift);
  const slabH = 0.2 + effectiveLift;
  const geo = createTaperedBoxGeometry(width, depth, width * 0.985, depth * 0.985, slabH, 0, 0.025);
  addSeatedMesh(ctx, geo, mat, wx, wy, slabH * 0.5, rotY, 0, 0, 1, 1, 1, {
    baseDarkness: 0.14,
  });
}

/**
 * Build an individual weathered rectangular/trapezoidal flagstone slab with
 * darkened beveled perimeter edges and per-stone vertex-color luminance variation
 * (`0.68..0.95`) so boss lead-ups read with rich masonry texture in ASCII without
 * uniform dot-grids or movement shuddering.
 */
function createWeatheredFlagstoneGeometry(
  w: number,
  d: number,
  h: number,
  lumaMul: number,
  rand: () => number,
): THREE.BufferGeometry {
  const bevel = Math.min(0.11, Math.min(w, d) * 0.10);
  const hwB = w * 0.5;
  const hdB = d * 0.5;
  const hwT = Math.max(0.22, hwB - bevel);
  const hdT = Math.max(0.22, hdB - bevel);
  const hh = h * 0.5;

  // Subtle hand-cut trapezoidal corner jitter so stones never align into a rigid grid.
  const jX0 = (rand() - 0.5) * Math.min(0.18, w * 0.10);
  const jX1 = (rand() - 0.5) * Math.min(0.18, w * 0.10);
  const jZ0 = (rand() - 0.5) * Math.min(0.14, d * 0.09);
  const jZ1 = (rand() - 0.5) * Math.min(0.14, d * 0.09);

  // Bottom 4 corners (0..3) and beveled top 4 corners (4..7)
  const v: Array<[number, number, number]> = [
    [-hwB + jX0, -hh, -hdB + jZ0],
    [hwB + jX1, -hh, -hdB - jZ0],
    [hwB - jX0, -hh, hdB + jZ1],
    [-hwB - jX1, -hh, hdB - jZ1],
    [-hwT + jX0, hh, -hdT + jZ0],
    [hwT + jX1, hh, -hdT - jZ0],
    [hwT - jX0, hh, hdT + jZ1],
    [-hwT - jX1, hh, hdT - jZ1],
  ];

  // Center vertex on top face gives subtle radial bevel darkening toward slab edges.
  const topCenter: [number, number, number] = [0, hh + 0.008, 0];

  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];

  const pushTri = (
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
    shadeA: number,
    shadeB: number,
    shadeC: number,
  ): void => {
    positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    uvs.push(
      a[0] * 0.55 + 0.5, a[2] * 0.55 + 0.5,
      b[0] * 0.55 + 0.5, b[2] * 0.55 + 0.5,
      c[0] * 0.55 + 0.5, c[2] * 0.55 + 0.5,
    );
    colors.push(
      shadeA, shadeA, shadeA,
      shadeB, shadeB, shadeB,
      shadeC, shadeC, shadeC,
    );
  };

  // Top face split into 4 triangles meeting at topCenter: bright center, darkened beveled rim.
  const centerShade = clamp(lumaMul, 0.68, 0.95);
  const edgeShade = clamp(lumaMul * 0.78, 0.52, 0.80);
  const skirtTopShade = clamp(lumaMul * 0.64, 0.42, 0.68);
  const skirtBotShade = clamp(lumaMul * 0.46, 0.30, 0.52);

  pushTri(topCenter, v[4], v[7], centerShade, edgeShade, edgeShade);
  pushTri(topCenter, v[7], v[6], centerShade, edgeShade, edgeShade);
  pushTri(topCenter, v[6], v[5], centerShade, edgeShade, edgeShade);
  pushTri(topCenter, v[5], v[4], centerShade, edgeShade, edgeShade);

  // 4 darkened beveled perimeter skirts framing the dirt seams cleanly.
  const sides: Array<[number, number, number, number]> = [
    [0, 1, 5, 4],
    [1, 2, 6, 5],
    [2, 3, 7, 6],
    [3, 0, 4, 7],
  ];
  for (let s = 0; s < sides.length; s++) {
    const [b0, b1, t1, t0] = sides[s];
    pushTri(v[b0], v[b1], v[t1], skirtBotShade, skirtBotShade, skirtTopShade);
    pushTri(v[b0], v[t1], v[t0], skirtBotShade, skirtTopShade, skirtTopShade);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Replace flat grey paving rectangles along a boss lead-up with staggered,
 * weathered flagstone masonry (`1.4-2.8`u wide x `1.0-1.8`u long), `0.15-0.32`u
 * dark dirt seams, `~18-25%` omitted stones (with slightly fractured/tilted
 * outer-edge slabs), broken shoulder curbs, and scattered masonry rubble chunks.
 * Merges directly into `ctx.mergedBuckets` (zero extra draw calls).
 */
function addWeatheredFlagstoneRunUp(
  ctx: RuinBuildCtx,
  runUp: BossRunUp,
  rand: () => number,
  opts: {
    paveWidth: number;
    omitRate: number;
    primaryMat: THREE.Material;
    secondaryMat: THREE.Material;
    accentMat?: THREE.Material;
    centerRunnerMat?: THREE.Material;
    curbOffset: number;
    addCurbs: boolean;
    curbHeightMin?: number;
    curbHeightMax?: number;
    curbColliders?: boolean;
    rubbleDensity?: number;
    skipLeftCurbNearZ?: number;
  },
): void {
  const spanLen = Math.max(6, runUp.endZ - runUp.startZ);
  const halfPaveW = opts.paveWidth * 0.5;
  let zCursor = runUp.startZ + 0.15;
  let rowIdx = 0;

  while (zCursor < runUp.endZ - 0.55) {
    const rowLen = 1.0 + rand() * 0.8; // 1.0..1.8 units long
    const rowSeam = 0.15 + rand() * 0.17; // 0.15..0.32 units dirt seam
    const remaining = runUp.endZ - zCursor;
    const actualLen = Math.min(rowLen, Math.max(0.85, remaining));
    const rowMidZ = zCursor + actualLen * 0.5;
    const tAlong = clamp((rowMidZ - runUp.startZ) / spanLen, 0, 1);
    const centerX = runUp.startX + (runUp.endX - runUp.startX) * tAlong;

    // Stagger alternate rows so vertical joints never line up into a grid.
    const stagger = rowIdx % 2 === 0 ? 0 : 0.45 + rand() * 0.55;
    let xCursor = -halfPaveW + (rowIdx % 2 === 0 ? (rand() - 0.5) * 0.25 : -stagger * 0.45);

    while (xCursor < halfPaveW - 0.65) {
      const colSeam = 0.15 + rand() * 0.17; // 0.15..0.32 units lateral dirt seam
      const rawW = 1.4 + rand() * 1.4; // 1.4..2.8 units wide
      const maxFit = halfPaveW - xCursor;
      const stoneW = Math.min(rawW, maxFit);
      if (stoneW < 0.85) break;

      const localMidX = xCursor + stoneW * 0.5;
      const stoneX = centerX + localMidX;
      const isOuterEdge = Math.abs(localMidX) + stoneW * 0.45 >= halfPaveW - 0.45;
      const isCenterStone = Math.abs(localMidX) <= stoneW * 0.55;

      // Intentionally omit ~18-25% of flagstones (slightly higher on worn outer shoulders).
      const effectiveOmit = clamp(opts.omitRate + (isOuterEdge ? 0.06 : -0.04), 0.12, 0.55);
      const omitted = rand() < effectiveOmit;

      if (!omitted) {
        const lumaMul = 0.68 + rand() * 0.27; // 0.68..0.95 per-stone luminance variation
        const topLift = 0.08 + rand() * 0.035;
        const slabH = 0.22 + topLift;
        const geo = createWeatheredFlagstoneGeometry(stoneW, actualLen, slabH, lumaMul, rand);

        let mat: THREE.Material =
          rand() < 0.58
            ? opts.primaryMat
            : opts.accentMat && rand() < 0.36
              ? opts.accentMat
              : opts.secondaryMat;
        if (opts.centerRunnerMat && isCenterStone && rand() < 0.65) {
          mat = opts.centerRunnerMat;
        }

        // Slightly fracture/tilt a few outer-edge stones so shoulders feel organically broken.
        const fractureTilt = isOuterEdge && rand() < 0.34;
        const rotY = (rand() - 0.5) * (fractureTilt ? 0.16 : 0.05);
        const rotX = fractureTilt ? (rand() - 0.5) * 0.09 : 0;
        const rotZ = fractureTilt ? (localMidX >= 0 ? -1 : 1) * (0.04 + rand() * 0.07) : 0;

        addSeatedMesh(
          ctx,
          geo,
          mat,
          stoneX,
          rowMidZ + (rand() - 0.5) * 0.07,
          slabH * 0.5 - (fractureTilt ? 0.015 : 0),
          rotY,
          rotX,
          rotZ,
          1,
          1,
          1,
          { baseDarkness: 0 },
        );
      }

      xCursor += stoneW + colSeam;
    }

    // Broken weathered stone curb blocks & small masonry rubble chunks along outer shoulders.
    if (opts.addCurbs && rowMidZ < runUp.endZ - 1.8) {
      for (let side = -1; side <= 1; side += 2) {
        if (
          side < 0 &&
          opts.skipLeftCurbNearZ !== undefined &&
          Math.abs(rowMidZ - opts.skipLeftCurbNearZ) < 4.5
        ) {
          continue;
        }
        const curbX = centerX + side * opts.curbOffset;
        if (rand() < 0.70) {
          const curbW = 0.44 + rand() * 0.22;
          const curbL = actualLen * (0.72 + rand() * 0.28);
          const minH = opts.curbHeightMin ?? 0.32;
          const maxH = opts.curbHeightMax ?? 0.58;
          const curbH = minH + rand() * (maxH - minH);
          const curbGeo = createTaperedBoxGeometry(
            curbW,
            curbL,
            curbW * 0.84,
            curbL * 0.88,
            curbH,
            (rand() - 0.5) * 0.04,
            0.04,
          );
          addSeatedMesh(
            ctx,
            curbGeo,
            rand() < 0.55 ? ctx.stoneDarkMat : opts.primaryMat,
            curbX + (rand() - 0.5) * 0.12,
            rowMidZ,
            curbH * 0.5,
            (rand() - 0.5) * 0.14,
            (rand() - 0.5) * 0.08,
            side * (0.02 + rand() * 0.08),
            1,
            1,
            1,
            { baseDarkness: 0.44, uniformShade: 0.72 + rand() * 0.22 },
          );
          if (opts.curbColliders) {
            ctx.colliders.push({ x: curbX, y: rowMidZ, radius: 0.42 });
          }
        }
        // Scatter small masonry rubble chunks along outer shoulders.
        const rubbleProb = opts.rubbleDensity ?? 0.42;
        if (rand() < rubbleProb) {
          const rX = curbX + side * (0.45 + rand() * 0.85);
          const rZ = rowMidZ + (rand() - 0.5) * actualLen;
          addRubblePile(ctx, rX, rZ, 1 + (rand() < 0.45 ? 1 : 0), 0.55, rand, false);
        }
      }
    }

    zCursor += actualLen + rowSeam;
    rowIdx++;
  }
}

/**
 * Weathered carved stone waystone / road marker (L1 Sunken Causeway & L3 Lantern Walk).
 */
function addWaystone(
  ctx: RuinBuildCtx,
  wx: number,
  wy: number,
  rotY: number,
  rand: () => number,
): void {
  const plinthGeo = createTaperedBoxGeometry(0.84, 0.72, 0.74, 0.62, 0.26);
  addSeatedMesh(ctx, plinthGeo, ctx.stoneDarkMat, wx, wy, 0.13, rotY, 0, 0, 1, 1, 1, {
    baseDarkness: 0.46,
  });
  const h = 1.15 + rand() * 0.45;
  const shaftGeo = createTaperedBoxGeometry(0.56, 0.42, 0.44, 0.34, h, (rand() - 0.5) * 0.04, 0.05);
  addSeatedMesh(
    ctx,
    shaftGeo,
    rand() < 0.5 ? ctx.stoneWallMat : ctx.stoneTrimMat,
    wx,
    wy,
    0.24 + h * 0.5,
    rotY,
    (rand() - 0.5) * 0.06,
    (rand() - 0.5) * 0.07,
    1,
    1,
    1,
    { baseDarkness: 0.38 },
  );
  // Subtle recessed dark lantern niche on the inward-facing side.
  const nicheGeo = createTaperedBoxGeometry(0.24, 0.12, 0.22, 0.10, 0.28);
  addSeatedMesh(
    ctx,
    nicheGeo,
    ctx.stoneDarkMat,
    wx,
    wy,
    0.24 + h * 0.62,
    rotY,
    0,
    0,
    1,
    1,
    1,
    { baseDarkness: 0.2, uniformShade: 0.52 },
  );
  ctx.colliders.push({ x: wx, y: wy, radius: 0.44 });
  ctx.grassExclusions.push({ x: wx, y: wy, radius: 0.72 });
  ctx.grassDarkSpots.push({ x: wx, y: wy, radius: 1.5, strength: 0.32 });
}

/**
 * Broken gatehouse watchtower framing the south gate of Level 1's Ruined Keep Courtyard.
 */
function addBrokenGateTower(
  ctx: RuinBuildCtx,
  wx: number,
  wy: number,
  rotY: number,
  side: -1 | 1,
  rand: () => number,
): void {
  const towerW = 2.75;
  const towerH = 4.6 + rand() * 0.85;

  // 1. Broad beveled stone footing.
  const footGeo = createTaperedBoxGeometry(towerW + 0.55, towerW + 0.55, towerW + 0.2, towerW + 0.2, 0.65);
  addSeatedMesh(ctx, footGeo, ctx.stoneDarkMat, wx, wy, 0.325, rotY, 0, 0, 1, 1, 1, {
    baseDarkness: 0.50,
  });

  // 2. Main tapered watchtower body.
  const bodyGeo = createTaperedBoxGeometry(towerW, towerW, towerW * 0.88, towerW * 0.88, towerH, 0, 0.08);
  addSeatedMesh(ctx, bodyGeo, ctx.stoneWallMat, wx, wy, 0.45 + towerH * 0.5, rotY, 0, 0, 1, 1, 1, {
    baseDarkness: 0.42,
  });

  // 3. Projecting buttress on outer & south-facing faces.
  addWallButtress(ctx, wx, wy, rotY, -1, towerW * 0.82, towerH * 0.86);
  addWallButtress(ctx, wx, wy, rotY + side * Math.PI * 0.5, -1, towerW * 0.82, towerH * 0.82);

  // 4. Recessed dark arrow slit facing south down the Sunken Causeway.
  const slitGeo = createTaperedBoxGeometry(0.28, 0.28, 0.24, 0.24, 1.25);
  addSeatedMesh(ctx, slitGeo, ctx.stoneDarkMat, wx, wy - towerW * 0.46, 2.7, rotY, 0, 0, 1, 1, 1, {
    baseDarkness: 0.2,
    uniformShade: 0.42,
  });

  // 5. Broken crenellated parapet crown (3 staggered corner merlons, leaving one corner collapsed).
  const cornerOff = towerW * 0.34;
  const corners: Array<[number, number, number]> = [
    [-cornerOff, -cornerOff, 0.82],
    [cornerOff, -cornerOff, 0.65],
    [side * cornerOff, cornerOff, 0.92],
  ];
  for (let c = 0; c < corners.length; c++) {
    const [cx, cy, mh] = corners[c];
    const mGeo = createTaperedBoxGeometry(0.76, 0.76, 0.68, 0.68, mh, (rand() - 0.5) * 0.06, 0.05);
    addSeatedMesh(
      ctx,
      mGeo,
      c % 2 === 0 ? ctx.stoneTrimMat : ctx.stoneWallMat,
      wx + cx,
      wy + cy,
      0.45 + towerH + mh * 0.44,
      rotY + (rand() - 0.5) * 0.1,
      (rand() - 0.5) * 0.1,
      (rand() - 0.5) * 0.1,
      1,
      1,
      1,
      { baseDarkness: 0.24 },
    );
  }
  addOffsetAshlarTop(ctx, wx, wy, 1, 0, rotY, towerW * 0.78, towerW * 0.72, 0.45 + towerH, 4, rand);
  addRubblePile(ctx, wx + side * 1.4, wy - 1.3, 6, 1.35, rand);

  ctx.colliders.push({ x: wx, y: wy, radius: 1.72 });
  ctx.grassExclusions.push({ x: wx, y: wy, radius: 2.15 });
  ctx.grassDarkSpots.push({ x: wx, y: wy, radius: 3.4, strength: 0.48 });
}

/**
 * Dramatic angled fallen stone/iron greatsword planted along Level 5's The Ascent.
 */
function addFallenBlade(
  ctx: RuinBuildCtx,
  wx: number,
  wy: number,
  rotY: number,
  tiltX: number,
  tiltZ: number,
  scale: number,
  rand: () => number,
): void {
  const bladeH = 2.65 * scale;
  // Wide flat tapered blade plunging into the stone verge.
  const bladeGeo = createTaperedBoxGeometry(0.38 * scale, 0.09 * scale, 0.22 * scale, 0.07 * scale, bladeH, 0, 0.02);
  addSeatedMesh(ctx, bladeGeo, ctx.stoneDarkMat, wx, wy, bladeH * 0.46, rotY, tiltX, tiltZ, 1, 1, 1, {
    baseDarkness: 0.46,
    aoSpace: 'world',
  });
  // Flared crossguard near the upper third of the tilted sword.
  const guardLocalY = bladeH * 0.88;
  const gOffX = Math.sin(tiltZ) * -guardLocalY;
  const gOffZ = Math.sin(tiltX) * guardLocalY;
  const gx = wx + Math.cos(rotY) * gOffX + Math.sin(rotY) * gOffZ;
  const gy = wy + Math.sin(rotY) * gOffX - Math.cos(rotY) * gOffZ;
  const guardGeo = createTaperedBoxGeometry(0.96 * scale, 0.16 * scale, 0.84 * scale, 0.14 * scale, 0.16 * scale);
  addSeatedMesh(ctx, guardGeo, ctx.stoneTrimMat, gx, gy, guardLocalY * Math.cos(tiltX) * Math.cos(tiltZ) + 0.06, rotY, tiltX, tiltZ, 1, 1, 1, {
    baseDarkness: 0.22,
    aoSpace: 'world',
  });
  // Hilt grip + pommel above guard.
  const hiltGeo = createTaperedBoxGeometry(0.11 * scale, 0.11 * scale, 0.15 * scale, 0.15 * scale, 0.62 * scale);
  addSeatedMesh(
    ctx,
    hiltGeo,
    ctx.timberMat,
    gx,
    gy,
    (guardLocalY + 0.34 * scale) * Math.cos(tiltX) * Math.cos(tiltZ) + 0.06,
    rotY,
    tiltX,
    tiltZ,
    1,
    1,
    1,
    { baseDarkness: 0.26, aoSpace: 'world' },
  );
  // Small collar of shattered stone at the blade's impact base.
  addRubblePile(ctx, wx, wy, 3, 0.55, rand, false);
  ctx.colliders.push({ x: wx, y: wy, radius: 0.42 * scale });
}

/**
 * Towering perimeter stone obelisk ringing Level 5's Sun-Dial Sanctum.
 */
function addStoneObelisk(
  ctx: RuinBuildCtx,
  wx: number,
  wy: number,
  rotY: number,
  height: number,
): void {
  // Two-tier stepped plinth.
  const p1Geo = createTaperedBoxGeometry(2.15, 2.15, 1.98, 1.98, 0.42);
  addSeatedMesh(ctx, p1Geo, ctx.stoneDarkMat, wx, wy, 0.21, rotY, 0, 0, 1, 1, 1, {
    baseDarkness: 0.48,
  });
  const p2Geo = createTaperedBoxGeometry(1.72, 1.72, 1.56, 1.56, 0.34);
  addSeatedMesh(ctx, p2Geo, ctx.stoneWallMat, wx, wy, 0.40 + 0.17, rotY, 0, 0, 1, 1, 1, {
    baseDarkness: 0.32,
  });
  // Tall tapered 4-sided obelisk shaft.
  const shaftGeo = createTaperedBoxGeometry(1.26, 1.26, 0.72, 0.72, height, 0, 0.06);
  addSeatedMesh(ctx, shaftGeo, ctx.stoneTrimMat, wx, wy, 0.72 + height * 0.5, rotY, 0, 0, 1, 1, 1, {
    baseDarkness: 0.36,
  });
  // Sharp pyramidion crown.
  const capH = 0.88;
  const capGeo = createTaperedBoxGeometry(0.74, 0.74, 0.08, 0.08, capH);
  addSeatedMesh(ctx, capGeo, ctx.stoneTrimMat, wx, wy, 0.72 + height + capH * 0.48, rotY, 0, 0, 1, 1, 1, {
    baseDarkness: 0.14,
  });
  ctx.colliders.push({ x: wx, y: wy, radius: 1.12 });
  ctx.grassExclusions.push({ x: wx, y: wy, radius: 1.45 });
  ctx.grassDarkSpots.push({ x: wx, y: wy, radius: 2.6, strength: 0.40 });
}

/**
 * Construct the biome-specific Boss Run-Up (28–32 units) and Bespoke Boss Arena for
 * Levels 1–5. Every piece routes through `addSeatedMesh` into the exact same 5-material
 * merge buckets so total static ruin draw calls remain <= 5 across the entire world.
 */
function buildBossRunUpAndArena(
  ctx: RuinBuildCtx,
  arena: BossArena,
  runUp: BossRunUp,
  dungeonEntrance: DungeonEntrance | null,
  rand: () => number,
): void {
  const cx = arena.x;
  const cz = arena.z;
  const r = arena.radius;

  if (runUp.style === 'sunken_causeway') {
    // --- LEVEL 1: SUNKEN CAUSEWAY (28u) -> RUINED KEEP COURTYARD (r=17) ---
    const spanLen = Math.max(8, runUp.endZ - runUp.startZ);
    addWeatheredFlagstoneRunUp(ctx, runUp, rand, {
      paveWidth: 5.8,
      omitRate: 0.22,
      primaryMat: ctx.stoneWallMat,
      secondaryMat: ctx.stoneDarkMat,
      accentMat: ctx.stoneTrimMat,
      curbOffset: 3.2,
      addCurbs: true,
      curbHeightMin: 0.36,
      curbHeightMax: 0.64,
      curbColliders: true,
      rubbleDensity: 0.48,
    });

    // 5 paired dim waystones lining the extended Sunken Causeway (leaving clear pockets for the 3 Moon-Lanterns).
    const waystoneCount = spanLen >= 35 ? 5 : 4;
    for (let w = 0; w < waystoneCount; w++) {
      const frac = waystoneCount === 5 ? 0.08 + w * 0.21 : 0.14 + w * 0.22;
      const wz = runUp.startZ + spanLen * frac;
      for (let side = -1; side <= 1; side += 2) {
        addWaystone(ctx, cx + side * 3.85, wz, side < 0 ? Math.PI * 0.5 : -Math.PI * 0.5, rand);
      }
    }

    // Twin broken gatehouse watchtowers framing the courtyard south gate.
    const gateZ = runUp.endZ + 0.5;
    addBrokenGateTower(ctx, cx - 5.2, gateZ, 0, -1, rand);
    addBrokenGateTower(ctx, cx + 5.2, gateZ, 0, 1, rand);

    // Ruined Keep Courtyard: 10-segment high-relief jagged battlement ring (r = 17.6),
    // keeping South Gate (-PI/2) and North Portal Breach (+PI/2) cleanly open.
    const wallR = r + 0.65;
    const sides = 10;
    for (let k = 0; k < sides; k++) {
      const a0 = -Math.PI * 0.5 + ((k + 0.5) / sides) * Math.PI * 2;
      const a1 = -Math.PI * 0.5 + ((k + 1.5) / sides) * Math.PI * 2;
      const midA = (a0 + a1) * 0.5;
      // Leave South Gate (k = sides-1 / wrapped around -PI/2) and North Breach (around +PI/2) open.
      const dSouth = Math.abs(Math.atan2(Math.sin(midA + Math.PI * 0.5), Math.cos(midA + Math.PI * 0.5)));
      const dNorth = Math.abs(Math.atan2(Math.sin(midA - Math.PI * 0.5), Math.cos(midA - Math.PI * 0.5)));
      if (dSouth < 0.36 || dNorth < 0.36) continue;

      const ax = cx + Math.cos(a0) * wallR;
      const az = cz + Math.sin(a0) * wallR;
      const bx = cx + Math.cos(a1) * wallR;
      const bz = cz + Math.sin(a1) * wallR;
      addRuinedWallRun(ctx, ax, az, bx, bz, 1.15, 2.8, 4.3, true, rand, {
        buttresses: true,
        buttressSide: 1,
        capStartBroken: dSouth < 0.95 || dNorth < 0.95,
        capEndBroken: dSouth < 0.95 || dNorth < 0.95,
      });
    }

    // 4 weathered corner fluted pillars + spilled corner rubble inside the keep courtyard.
    for (let c = 0; c < 4; c++) {
      const ang = Math.PI * 0.25 + c * Math.PI * 0.5;
      const px = cx + Math.cos(ang) * (r * 0.72);
      const pz = cz + Math.sin(ang) * (r * 0.72);
      addSculptedColumn(
        ctx,
        px,
        pz,
        0.46,
        3.4 + rand() * 1.4,
        ang,
        c % 2 === 0 ? ctx.stoneTrimMat : ctx.stoneWallMat,
        false,
        rand,
        (rand() - 0.5) * 0.04,
        (rand() - 0.5) * 0.04,
      );
      ctx.colliders.push({ x: px, y: pz, radius: 0.62 });
      ctx.grassExclusions.push({ x: px, y: pz, radius: 0.95 });
      // Spilled rubble tucked near the outer keep corner behind the pillar.
      addRubblePile(ctx, cx + Math.cos(ang) * (r - 1.6), cz + Math.sin(ang) * (r - 1.6), 7, 1.8, rand);
    }

    // Flanking broken rubble outside the collapsed north breach (keeps portal clear).
    addRubblePile(ctx, cx - 5.4, cz + r - 0.8, 6, 1.5, rand);
    addRubblePile(ctx, cx + 5.4, cz + r - 0.8, 6, 1.5, rand);
    return;
  }

  if (runUp.style === 'deadwood_tunnel') {
    // --- LEVEL 2: DEADWOOD TUNNEL (28u) -> BLIGHT AMPHITHEATER (r=17.5) ---
    // (Dense inward-leaning gnarled blight trees & 10 amphitheater trunks are placed by ForestLayer.)
    const spanLen = Math.max(8, runUp.endZ - runUp.startZ);

    // Sparse broken abbey flagstones & shoulder rubble half-buried in the dark deadwood track.
    addWeatheredFlagstoneRunUp(ctx, runUp, rand, {
      paveWidth: 4.8,
      omitRate: 0.36,
      primaryMat: ctx.stoneDarkMat,
      secondaryMat: ctx.stoneWallMat,
      curbOffset: 2.9,
      addCurbs: true,
      curbHeightMin: 0.24,
      curbHeightMax: 0.42,
      curbColliders: false,
      rubbleDensity: 0.46,
    });

    // 3 broken abbey wall stubs alternating along the outer Deadwood Tunnel shoulders.
    const stubs: Array<{ side: -1 | 1; frac: number; len: number }> = [
      { side: -1, frac: 0.22, len: 4.6 },
      { side: 1, frac: 0.54, len: 5.0 },
      { side: -1, frac: 0.80, len: 4.2 },
    ];
    for (let s = 0; s < stubs.length; s++) {
      const st = stubs[s];
      const sz = runUp.startZ + spanLen * st.frac;
      const sx = cx + st.side * 5.6;
      addRuinedWallRun(ctx, sx, sz - st.len * 0.5, sx, sz + st.len * 0.5, 0.92, 1.45, 2.65, false, rand, {
        buttresses: true,
        buttressSide: st.side,
        capStartBroken: true,
        capEndBroken: true,
      });
      addRubblePile(ctx, sx - st.side * 0.9, sz, 4, 1.2, rand);
    }
    // Fallen grooved abbey column drums near the tunnel mouth into the amphitheater.
    addFallenFlutedDrums(ctx, cx - 5.2, runUp.endZ - 1.6, 0.36, 2.2, 0.45, ctx.stoneDarkMat, rand);
    addFallenFlutedDrums(ctx, cx + 5.3, runUp.endZ - 2.4, 0.34, 1.9, -0.52, ctx.stoneWallMat, rand);

    // Blight Amphitheater: low broken abbey foundation walls + outer stone/root mounds
    // around r = 18.2 (wide open south entrance & north breach, clean ash-meadow center).
    const ringR = r + 0.85;
    const arcs = 8;
    for (let k = 0; k < arcs; k++) {
      const a0 = -Math.PI * 0.5 + ((k + 0.5) / arcs) * Math.PI * 2;
      const a1 = -Math.PI * 0.5 + ((k + 1.5) / arcs) * Math.PI * 2;
      const midA = (a0 + a1) * 0.5;
      const dSouth = Math.abs(Math.atan2(Math.sin(midA + Math.PI * 0.5), Math.cos(midA + Math.PI * 0.5)));
      const dNorth = Math.abs(Math.atan2(Math.sin(midA - Math.PI * 0.5), Math.cos(midA - Math.PI * 0.5)));
      if (dSouth < 0.42 || dNorth < 0.42) continue;

      // Shorten each arc slightly to create organic broken foundation gaps between trees.
      const trimA0 = a0 + 0.08;
      const trimA1 = a1 - 0.08;
      addRuinedWallRun(
        ctx,
        cx + Math.cos(trimA0) * ringR,
        cz + Math.sin(trimA0) * ringR,
        cx + Math.cos(trimA1) * ringR,
        cz + Math.sin(trimA1) * ringR,
        0.95,
        0.95,
        2.0,
        false,
        rand,
        {
          buttresses: true,
          buttressSide: 1,
          capStartBroken: true,
          capEndBroken: true,
        },
      );
      addRubblePile(ctx, cx + Math.cos(midA) * (r - 0.4), cz + Math.sin(midA) * (r - 0.4), 5, 1.5, rand);
    }
    return;
  }

  if (runUp.style === 'lantern_walk') {
    // --- LEVEL 3: LANTERN WALK (28u) -> GREAT TREE CLEARING (r=17.5) ---
    // Sparse weathered flagstone stepping slabs peeking through the golden wheat path.
    addWeatheredFlagstoneRunUp(ctx, runUp, rand, {
      paveWidth: 4.4,
      omitRate: 0.34,
      primaryMat: ctx.stoneWallMat,
      secondaryMat: ctx.stoneDarkMat,
      accentMat: ctx.stoneTrimMat,
      curbOffset: 2.8,
      addCurbs: false,
      rubbleDensity: 0.25,
    });

    // 6 weathered stone waystones lining the wheatfield cut.
    const waystonePairs: Array<[number, number, number]> = [
      [-3.45, -39.5, Math.PI * 0.5],
      [3.45, -39.5, -Math.PI * 0.5],
      [-3.55, -28.8, Math.PI * 0.5],
      [3.45, -31.5, -Math.PI * 0.5],
      [-3.45, -22.8, Math.PI * 0.5],
      [3.45, -22.8, -Math.PI * 0.5],
    ];
    for (let i = 0; i < waystonePairs.length; i++) {
      const [wx, wz, rotY] = waystonePairs[i];
      addWaystone(ctx, wx, wz, rotY, rand);
    }

    // 2 toppled fluted shrine pillars half-buried beside the Lantern Walk.
    addFallenFlutedDrums(ctx, -5.5, -36.5, 0.36, 2.3, 0.35, ctx.stoneWallMat, rand);
    addFallenFlutedDrums(ctx, 5.6, -26.2, 0.38, 2.5, -0.48, ctx.stoneTrimMat, rand);

    // North edge of Great Tree Clearing behind The Ronin: low weathered shrine stone steps
    // leading to the Sun Seal Portal at (0, 12.6) and Great Sunset Tree at (0, 16.0).
    addFlushSlab(ctx, cx, cz + 11.4, 9.6, 2.5, 0, ctx.stoneWallMat, 0.08);
    addFlushSlab(ctx, cx, cz + 13.4, 8.2, 2.4, 0, ctx.stoneTrimMat, 0.11);

    // Twin broken torii-like stone lintel pillars framing the north edge behind The Ronin.
    for (let side = -1; side <= 1; side += 2) {
      const px = cx + side * 4.65;
      const pz = cz + 13.8;
      const pillarH = side < 0 ? 4.5 : 4.25;
      addSculptedColumn(
        ctx,
        px,
        pz,
        0.44,
        pillarH,
        0,
        ctx.stoneWallMat,
        true,
        rand,
      );
      // Cantilevered broken stone crossbeam lintel stub overhanging inward toward the center.
      const stubLen = side < 0 ? 2.55 : 2.15;
      const lintelX = px - side * (stubLen * 0.42);
      const lintelY = 0.72 + pillarH + 0.42;
      const lintelGeo = createTaperedBoxGeometry(stubLen, 0.82, stubLen * 0.94, 0.74, 0.52, -side * 0.08, 0.05);
      addSeatedMesh(ctx, lintelGeo, ctx.stoneTrimMat, lintelX, pz, lintelY, 0, 0, side * 0.05, 1, 1, 1, {
        baseDarkness: 0.22,
      });
      // Upper overhanging stone cap beam.
      const capLen = stubLen * 1.12;
      const capGeo = createTaperedBoxGeometry(capLen, 0.96, capLen * 1.05, 1.02, 0.28, -side * 0.06, 0.04);
      addSeatedMesh(ctx, capGeo, ctx.stoneDarkMat, lintelX + side * 0.15, pz, lintelY + 0.38, 0, 0, side * 0.04, 1, 1, 1, {
        baseDarkness: 0.18,
      });
      ctx.colliders.push({ x: px, y: pz, radius: 0.68 });
      ctx.grassExclusions.push({ x: px, y: pz, radius: 1.05 });
    }
    return;
  }

  if (runUp.style === 'viaduct_promenade') {
    // --- LEVEL 4: VIADUCT PROMENADE (30u) -> OCTAGONAL LIMESTONE TEMPLE TERRACE (r=17.5) ---
    const spanLen = Math.max(10, runUp.endZ - runUp.startZ);
    addWeatheredFlagstoneRunUp(ctx, runUp, rand, {
      paveWidth: 7.1,
      omitRate: 0.20,
      primaryMat: ctx.stoneTrimMat,
      secondaryMat: ctx.stoneWallMat,
      accentMat: ctx.stoneDarkMat,
      curbOffset: 3.75,
      addCurbs: true,
      curbHeightMin: 0.26,
      curbHeightMax: 0.46,
      curbColliders: false,
      rubbleDensity: 0.44,
    });

    // Twin rows of tall 12-flute columns alternating intact capitals & snapped jagged shafts,
    // with fallen grooved drums resting on the outer shoulders.
    const colPairs = 6;
    for (let i = 0; i < colPairs; i++) {
      const czCol = runUp.startZ + spanLen * ((i + 0.45) / colPairs);
      for (let side = -1; side <= 1; side += 2) {
        const intact = (i + (side > 0 ? 1 : 0)) % 2 === 0;
        const colH = intact ? 4.85 : 2.35 + rand() * 1.45;
        const colX = cx + side * 4.55;
        addSculptedColumn(
          ctx,
          colX,
          czCol,
          0.44,
          colH,
          side * 0.2,
          intact ? ctx.stoneTrimMat : ctx.stoneWallMat,
          intact,
          rand,
          intact ? 0 : (rand() - 0.5) * 0.05,
          intact ? 0 : (rand() - 0.5) * 0.05,
        );
        ctx.colliders.push({ x: colX, y: czCol, radius: 0.58 });
        if (!intact) {
          addFallenFlutedDrums(
            ctx,
            cx + side * 7.05,
            czCol + (rand() - 0.5) * 1.4,
            0.39,
            2.1 + rand() * 0.9,
            rand() * Math.PI,
            ctx.stoneWallMat,
            rand,
          );
        }
      }
    }

    // Octagonal Limestone Temple Terrace: flush floor inlay (center hub + 8 radial ribs + 8 outer border beams).
    const octRadius = r - 0.5;
    // Central octagonal medallion (4 rotated slabs staggered by 4mm so overlapping tops never z-fight).
    for (let m = 0; m < 4; m++) {
      addFlushSlab(ctx, cx, cz, 7.6, 3.2, (m * Math.PI) / 4, ctx.stoneTrimMat, 0.08 + m * 0.004);
    }
    addFlushSlab(ctx, cx, cz, 4.4, 4.4, Math.PI * 0.25, ctx.stoneDarkMat, 0.105);

    for (let k = 0; k < 8; k++) {
      const faceAngle = -Math.PI * 0.5 + (k * Math.PI) / 4;
      const v0Angle = faceAngle - Math.PI / 8;
      const v1Angle = faceAngle + Math.PI / 8;
      const vx0 = cx + Math.cos(v0Angle) * octRadius;
      const vz0 = cz + Math.sin(v0Angle) * octRadius;
      const vx1 = cx + Math.cos(v1Angle) * octRadius;
      const vz1 = cz + Math.sin(v1Angle) * octRadius;
      const mx = (vx0 + vx1) * 0.5;
      const mz = (vz0 + vz1) * 0.5;
      const edgeLen = Math.hypot(vx1 - vx0, vz1 - vz0);
      const tangentRotY = Math.atan2(vz1 - vz0, vx1 - vx0);

      // Flush octagonal perimeter border slab (stagger alternating sides by 4mm at mitered corners).
      addFlushSlab(ctx, mx, mz, edgeLen + 0.6, 2.3, tangentRotY, ctx.stoneTrimMat, 0.08 + (k % 2) * 0.004);
      // Radial inlay rib from center hub to octagon vertex.
      const ribMidR = octRadius * 0.58;
      addFlushSlab(
        ctx,
        cx + Math.cos(v0Angle) * ribMidR,
        cz + Math.sin(v0Angle) * ribMidR,
        octRadius * 0.72,
        1.15,
        v0Angle,
        ctx.stoneWallMat,
        0.092,
      );

      // 8 perimeter buttressed broken viaduct arches!
      // Face 0 (-PI/2 South Entrance) & Face 4 (+PI/2 North Portal Breach) are wide open walkable grand arches.
      const isSouthOrNorth = k === 0 || k === 4;
      const archR = r + 0.6;
      const ax = cx + Math.cos(faceAngle) * archR;
      const az = cz + Math.sin(faceAngle) * archR;
      addGothicArchway(
        ctx,
        ax,
        az,
        tangentRotY,
        isSouthOrNorth ? 7.4 : 5.4,
        isSouthOrNorth ? 4.6 : 4.2,
        1.2,
        k === 0 || (!isSouthOrNorth && k % 2 === 1),
        rand,
      );
      // Buttressed corner piers at every octagon vertex tying the viaduct arcade together.
      const pierR = r + 0.75;
      const px = cx + Math.cos(v0Angle) * pierR;
      const pz = cz + Math.sin(v0Angle) * pierR;
      const pierH = 3.8 + rand() * 1.1;
      const pierGeo = createTaperedBoxGeometry(1.75, 1.75, 1.52, 1.52, pierH, 0, 0.07);
      addSeatedMesh(ctx, pierGeo, ctx.stoneWallMat, px, pz, pierH * 0.5, v0Angle, 0, 0, 1, 1, 1, {
        baseDarkness: 0.42,
      });
      addWallButtress(ctx, px, pz, v0Angle + Math.PI * 0.5, 1, 1.45, pierH * 0.84);
      addOffsetAshlarTop(ctx, px, pz, Math.cos(v0Angle), Math.sin(v0Angle), v0Angle, 1.4, 1.4, pierH, 3, rand);
      ctx.colliders.push({ x: px, y: pz, radius: 1.1 });

      // Short low broken parapet curb spanning the bottom of non-entrance/non-portal arches
      // so the arena perimeter feels tangibly enclosed while preserving vista sightlines.
      if (!isSouthOrNorth) {
        addRuinedWallRun(
          ctx,
          ax - Math.cos(tangentRotY) * 2.5,
          az - Math.sin(tangentRotY) * 2.5,
          ax + Math.cos(tangentRotY) * 2.5,
          az + Math.sin(tangentRotY) * 2.5,
          0.85,
          0.95,
          1.45,
          false,
          rand,
          { buttresses: false, capStartBroken: false, capEndBroken: false },
        );
      }
    }
    return;
  }

  if (runUp.style === 'the_ascent') {
    // --- LEVEL 5: THE ASCENT (32u) -> SUN-DIAL SANCTUM (r=18.0) ---
    const spanLen = Math.max(12, runUp.endZ - runUp.startZ);
    const spurZ = dungeonEntrance ? dungeonEntrance.z - 1.0 : -999;

    addWeatheredFlagstoneRunUp(ctx, runUp, rand, {
      paveWidth: 6.6,
      omitRate: 0.19,
      primaryMat: ctx.stoneTrimMat,
      secondaryMat: ctx.stoneWallMat,
      centerRunnerMat: ctx.stoneDarkMat,
      curbOffset: 3.55,
      addCurbs: true,
      curbHeightMin: 0.24,
      curbHeightMax: 0.44,
      curbColliders: false,
      rubbleDensity: 0.38,
      skipLeftCurbNearZ: dungeonEntrance ? spurZ : undefined,
    });

    // Twin rows of towering fluted columns + angled fallen stone/iron blades along road edges.
    const colPairs = 6;
    for (let i = 0; i < colPairs; i++) {
      const czCol = runUp.startZ + spanLen * ((i + 0.42) / colPairs);
      for (let side = -1; side <= 1; side += 2) {
        if (side < 0 && Math.abs(czCol - spurZ) < 4.6) continue;
        const intact = i % 3 !== 1;
        const colH = intact ? 5.6 : 3.2 + rand() * 1.3;
        const colX = cx + side * 4.55;
        addSculptedColumn(
          ctx,
          colX,
          czCol,
          0.46,
          colH,
          0,
          ctx.stoneTrimMat,
          intact,
          rand,
        );
        ctx.colliders.push({ x: colX, y: czCol, radius: 0.60 });
      }
    }

    // Planted fallen stone/iron blades flanking The Ascent between columns.
    const bladeCount = 10;
    for (let b = 0; b < bladeCount; b++) {
      const side: -1 | 1 = b % 2 === 0 ? -1 : 1;
      const bz = runUp.startZ + spanLen * (0.08 + (b / (bladeCount - 1)) * 0.84);
      if (side < 0 && Math.abs(bz - spurZ) < 4.8) continue;
      const bx = cx + side * (3.75 + (b % 3) * 0.55);
      addFallenBlade(
        ctx,
        bx,
        bz,
        (rand() - 0.5) * 0.85 + side * 0.35,
        (rand() - 0.5) * 0.32,
        -side * (0.24 + rand() * 0.22),
        0.95 + rand() * 0.35,
        rand,
      );
    }

    // Sun-Dial Sanctum (r = 18.0): concentric ivory-stone floor rings + 8 radial sun-spoke inlays.
    // Outer 3.5-unit ring (14.5..18.0) aligns directly with Pale Sovereign Phase 3 Noon Unbound!
    for (let m = 0; m < 4; m++) {
      addFlushSlab(ctx, cx, cz, 6.4, 2.8, (m * Math.PI) / 4, ctx.stoneTrimMat, 0.082 + m * 0.004);
    }
    addFlushSlab(ctx, cx, cz, 3.2, 3.2, Math.PI * 0.25, ctx.stoneDarkMat, 0.106);

    const addConcentricRing = (
      ringRadius: number,
      ringWidth: number,
      segs: number,
      mat: THREE.Material,
      lift: number,
    ): void => {
      const segArc = (Math.PI * 2 * ringRadius) / segs;
      for (let s = 0; s < segs; s++) {
        const ang = (s / segs) * Math.PI * 2;
        const rx = cx + Math.cos(ang) * ringRadius;
        const rz = cz + Math.sin(ang) * ringRadius;
        // Stagger alternating ring segments by 4mm so overlapping ends never z-fight.
        addFlushSlab(ctx, rx, rz, segArc + 0.16, ringWidth, ang + Math.PI * 0.5, mat, lift + (s % 2) * 0.004);
      }
    };

    addConcentricRing(7.4, 1.05, 16, ctx.stoneWallMat, 0.08);
    addConcentricRing(11.6, 1.05, 24, ctx.stoneWallMat, 0.08);
    // Inscribed Phase 3 Noon Unbound constriction border at r = 14.5 (18.0 - 3.5).
    addConcentricRing(14.5, 1.25, 28, ctx.stoneTrimMat, 0.105);
    addConcentricRing(17.7, 1.45, 32, ctx.stoneDarkMat, 0.08);

    // 8 radial sun-spoke inlays radiating from center medallion to outer curb.
    for (let k = 0; k < 8; k++) {
      const ang = (k * Math.PI) / 4;
      const spokeMid = 10.4;
      addFlushSlab(
        ctx,
        cx + Math.cos(ang) * spokeMid,
        cz + Math.sin(ang) * spokeMid,
        14.6,
        0.95,
        ang,
        k % 2 === 0 ? ctx.stoneTrimMat : ctx.stoneWallMat,
        0.094,
      );
    }

    // 8 tall perimeter stone obelisks (offset PI/8 so South Entrance & North Portal stay wide open).
    const obeliskR = r + 0.7;
    for (let k = 0; k < 8; k++) {
      const ang = -Math.PI * 0.5 + Math.PI / 8 + (k * Math.PI) / 4;
      const ox = cx + Math.cos(ang) * obeliskR;
      const oz = cz + Math.sin(ang) * obeliskR;
      addStoneObelisk(ctx, ox, oz, ang + Math.PI * 0.5, 5.8 + (k % 2) * 0.7);
    }

    // 6 recessed broken sun-arches bridging between the obelisks (skipping South Entrance & North Portal).
    const archR = r + 1.05;
    for (let k = 0; k < 8; k++) {
      const faceAng = -Math.PI * 0.5 + (k * Math.PI) / 4;
      if (k === 0 || k === 4) continue; // wide open South Ascent & North focal point
      const ax = cx + Math.cos(faceAng) * archR;
      const az = cz + Math.sin(faceAng) * archR;
      addGothicArchway(ctx, ax, az, faceAng + Math.PI * 0.5, 4.6, 3.9, 1.1, false, rand);
    }
  }
}

/**
 * Monumental Archetype 1 — `kind: 'monument_viaduct'` (Colossal Broken Viaduct / Aqueduct Span):
 * Towering 14–18 unit stone piers with deep buttresses, string-course moldings, one intact
 * soaring semicircular arch with spandrel masonry, and one dramatically collapsed half-arch
 * with fallen rubble blocks below — all merged into the same <= 5 static batched draw calls.
 */
function buildMonumentViaduct(ctx: RuinBuildCtx, pad: RuinPad, rand: () => number): void {
  const cx = pad.x;
  const cy = pad.z;
  const rotY = pad.rotY ?? 0;
  const dirX = Math.cos(rotY);
  const dirY = Math.sin(rotY);

  const span = 8.4;
  const pierHeight = 14.5 + rand() * 3.0; // 14.5..17.5 units tall
  const pierW = 2.55;
  const pierD = 2.45;
  const pierOffsets = [-span, 0, span];
  const pierHeights = [pierHeight, pierHeight * (0.96 + rand() * 0.06), pierHeight * (0.68 + rand() * 0.08)];

  // 1. Three colossal stepped stone piers with dual buttresses & horizontal string-course bands.
  for (let p = 0; p < 3; p++) {
    const px = cx + dirX * pierOffsets[p];
    const py = cy + dirY * pierOffsets[p];
    const h = pierHeights[p];

    // Two-tier weathered stone plinth footing.
    const plinth1 = createTaperedBoxGeometry(pierW + 1.1, pierD + 1.0, pierW + 0.72, pierD + 0.66, 0.95, 0, 0.06);
    addSeatedMesh(ctx, plinth1, ctx.stoneDarkMat, px, py, 0.48, rotY, 0, 0, 1, 1, 1, { baseDarkness: 0.52 });
    const plinth2 = createTaperedBoxGeometry(pierW + 0.58, pierD + 0.52, pierW + 0.24, pierD + 0.20, 0.85, 0, 0.05);
    addSeatedMesh(ctx, plinth2, ctx.stoneWallMat, px, py, 1.32, rotY, 0, 0, 1, 1, 1, { baseDarkness: 0.44 });

    // Towering main pier shaft.
    const shaftH = h - 1.5;
    const shaftGeo = createTaperedBoxGeometry(pierW, pierD, pierW * 0.84, pierD * 0.84, shaftH, 0, 0.08);
    addSeatedMesh(ctx, shaftGeo, ctx.stoneWallMat, px, py, 1.5 + shaftH * 0.5, rotY, 0, 0, 1, 1, 1, {
      baseDarkness: 0.42,
    });

    // Two horizontal molded string-course bands breaking up the tall vertical masonry face.
    for (let band = 0; band < 2; band++) {
      const bandY = h * (band === 0 ? 0.40 : 0.74);
      const bandScale = band === 0 ? 1.06 : 0.98;
      const bandGeo = createTaperedBoxGeometry(
        pierW * bandScale + 0.22,
        pierD * bandScale + 0.22,
        pierW * bandScale + 0.30,
        pierD * bandScale + 0.30,
        0.48,
        0,
        0.04,
      );
      addSeatedMesh(ctx, bandGeo, ctx.stoneTrimMat, px, py, bandY, rotY, 0, 0, 1, 1, 1, { baseDarkness: 0.24 });
    }

    // Twin deep projecting buttresses on front and back pier faces.
    addWallButtress(ctx, px, py, rotY, 1, pierD, h * 0.72);
    addWallButtress(ctx, px, py, rotY, -1, pierD, h * 0.72);

    // Jagged weathered ashlar crown on the sheared outer piers.
    if (p === 2) {
      addOffsetAshlarTop(ctx, px, py, dirX, dirY, rotY, pierW * 0.95, pierD * 0.92, h, 4, rand);
    }

    // Exact grounded pier collider (leaves open walkable passages beneath arches!).
    ctx.colliders.push({ x: px, y: py, radius: 1.65 });
    ctx.grassExclusions.push({ x: px, y: py, radius: 2.35 });
    ctx.grassDarkSpots.push({ x: px, y: py, radius: 5.4, strength: 0.46 });
  }

  // 2. Massive semicircular arches: Span 0 (intact soaring span) + Span 1 (dramatically collapsed half-arch).
  const springY = pierHeight * 0.54;
  const archR = span * 0.5 - pierW * 0.42;
  const archSteps = 9;
  const vArcLen = (Math.PI * archR) / archSteps;

  for (let sIdx = 0; sIdx < 2; sIdx++) {
    const midX = cx + dirX * (sIdx === 0 ? -span * 0.5 : span * 0.5);
    const midY = cy + dirY * (sIdx === 0 ? -span * 0.5 : span * 0.5);
    const intact = sIdx === 0;

    for (let k = 0; k < archSteps; k++) {
      // On the collapsed span, keep first 3 voussoirs cantilevering from center pier + 1 stub on far pier.
      if (!intact && k >= 3 && k < archSteps - 1) continue;
      const theta = Math.PI - ((k + 0.5) / archSteps) * Math.PI; // PI -> 0
      const lx = Math.cos(theta) * archR;
      const ly = springY + Math.sin(theta) * archR;
      const tiltZ = theta - Math.PI * 0.5;
      const vx = midX + dirX * lx;
      const vy = midY + dirY * lx;

      // Molded arch ring voussoir.
      const vGeo = createTaperedBoxGeometry(
        vArcLen * 1.18,
        pierD * 0.92,
        vArcLen * 1.08,
        pierD * 0.88,
        0.78,
        0,
        0.05,
      );
      addSeatedMesh(
        ctx,
        vGeo,
        k % 2 === 0 ? ctx.stoneTrimMat : ctx.stoneWallMat,
        vx,
        vy,
        ly,
        rotY,
        0,
        tiltZ,
        1,
        1,
        1,
        { baseDarkness: 0.22 },
      );

      // Recessed dark underside soffit stone for deep arch contrast.
      const sofGeo = createTaperedBoxGeometry(
        vArcLen * 1.12,
        pierD * 0.66,
        vArcLen * 1.04,
        pierD * 0.62,
        0.52,
        0,
        0.04,
      );
      addSeatedMesh(ctx, sofGeo, ctx.stoneDarkMat, vx, vy, ly - 0.28, rotY, 0, tiltZ, 1, 1, 1, {
        baseDarkness: 0.16,
        uniformShade: 0.46,
      });
    }

    if (intact) {
      // Massive spandrel masonry wall + crumbling aqueduct channel deck crowning the intact arch.
      const deckY = springY + archR + 0.85;
      const deckH = Math.max(1.6, pierHeight - deckY);
      const deckGeo = createTaperedBoxGeometry(
        span + pierW * 0.72,
        pierD * 0.82,
        span + pierW * 0.64,
        pierD * 0.78,
        deckH,
        0,
        0.06,
      );
      addSeatedMesh(ctx, deckGeo, ctx.stoneWallMat, midX, midY, deckY + deckH * 0.5, rotY, 0, 0, 1, 1, 1, {
        baseDarkness: 0.28,
      });
      // Projecting aqueduct cornice ledge + jagged broken parapet blocks along the crest.
      const ledgeGeo = createTaperedBoxGeometry(
        span + pierW * 0.95,
        pierD * 1.04,
        span + pierW * 0.98,
        pierD * 1.08,
        0.42,
        0,
        0.04,
      );
      addSeatedMesh(ctx, ledgeGeo, ctx.stoneTrimMat, midX, midY, deckY + deckH + 0.18, rotY, 0, 0, 1, 1, 1, {
        baseDarkness: 0.18,
      });
      addOffsetAshlarTop(ctx, midX, midY, dirX, dirY, rotY, span * 0.92, pierD * 0.78, deckY + deckH + 0.42, 6, rand);
    } else {
      // Spilled fallen arch blocks & rubble beneath the collapsed span.
      addRubblePile(ctx, midX + dirX * 0.8, midY + dirY * 0.8, 12, 2.8, rand, true);
    }
  }
}

/**
 * Monumental Archetype 2 — `kind: 'monument_bastion'` (Sunken Keep Bastion / Monolith Wall):
 * Broad, stepped 10–16 unit fortified stone wall with projecting buttresses, recessed shadowed
 * alcoves, string-course moldings, and broken crenellations — huge vertical masonry planes for
 * raking moonlight and sweeping chiaroscuro shadows (merged into <= 5 static batched draw calls).
 */
function buildMonumentBastion(ctx: RuinBuildCtx, pad: RuinPad, rand: () => number): void {
  const cx = pad.x;
  const cy = pad.z;
  const rotY = pad.rotY ?? 0;
  const dirX = Math.cos(rotY);
  const dirY = Math.sin(rotY);
  const perpX = Math.sin(rotY);
  const perpY = -Math.cos(rotY);

  const wallLen = 12.6 + rand() * 1.8;
  const wallThick = 2.3;
  const centerH = 12.2 + rand() * 3.6; // 12.2..15.8 units tall

  // 1. Broad battered foundation plinth.
  const plinthGeo = createTaperedBoxGeometry(
    wallLen + 1.2,
    wallThick + 0.95,
    wallLen + 0.65,
    wallThick + 0.48,
    1.65,
    0,
    0.07,
  );
  addSeatedMesh(ctx, plinthGeo, ctx.stoneDarkMat, cx, cy, 0.82, rotY, 0, 0, 1, 1, 1, { baseDarkness: 0.50 });

  // 2. Three stepped fortified masonry bays (central towering bastion + flanking stepped walls).
  const baySpecs: ReadonlyArray<{ offset: number; len: number; height: number; crenellated: boolean }> = [
    { offset: -wallLen * 0.34, len: wallLen * 0.34, height: centerH * (0.76 + rand() * 0.08), crenellated: true },
    { offset: 0, len: wallLen * 0.38, height: centerH, crenellated: true },
    { offset: wallLen * 0.35, len: wallLen * 0.32, height: centerH * (0.58 + rand() * 0.12), crenellated: false },
  ];

  for (let i = 0; i < baySpecs.length; i++) {
    const bay = baySpecs[i];
    const bx = cx + dirX * bay.offset;
    const by = cy + dirY * bay.offset;
    const bodyH = bay.height - 1.5;

    const wallGeo = createTaperedBoxGeometry(
      bay.len + 0.25,
      wallThick,
      bay.len + 0.12,
      wallThick * 0.86,
      bodyH,
      0,
      0.08,
    );
    addSeatedMesh(ctx, wallGeo, ctx.stoneWallMat, bx, by, 1.5 + bodyH * 0.5, rotY, 0, 0, 1, 1, 1, {
      baseDarkness: 0.40,
    });

    // Recessed dark shadowed gothic blind-alcove panel carved onto the front masonry face.
    const alcX = bx + perpX * (wallThick * 0.44);
    const alcY = by + perpY * (wallThick * 0.44);
    const alcH = Math.min(bodyH * 0.56, 5.2);
    const alcGeo = createTaperedBoxGeometry(bay.len * 0.48, 0.34, bay.len * 0.42, 0.28, alcH, 0, 0.03);
    addSeatedMesh(ctx, alcGeo, ctx.stoneDarkMat, alcX, alcY, 2.2 + alcH * 0.5, rotY, 0, 0, 1, 1, 1, {
      baseDarkness: 0.20,
      uniformShade: 0.44,
    });

    // Horizontal stone string-course band across upper face.
    const courseY = 1.5 + bodyH * 0.72;
    const courseGeo = createTaperedBoxGeometry(
      bay.len + 0.35,
      wallThick + 0.26,
      bay.len + 0.38,
      wallThick + 0.32,
      0.42,
      0,
      0.04,
    );
    addSeatedMesh(ctx, courseGeo, ctx.stoneTrimMat, bx, by, courseY, rotY, 0, 0, 1, 1, 1, {
      baseDarkness: 0.22,
    });

    if (bay.crenellated) {
      // Fortified stepped crenellation merlons with occasional broken tooth gaps.
      const merlonCount = i === 1 ? 4 : 3;
      const mStep = bay.len / merlonCount;
      for (let m = 0; m < merlonCount; m++) {
        if (i === 0 && m === 0 && rand() < 0.65) continue; // broken corner gap
        const mOff = (m - (merlonCount - 1) * 0.5) * mStep;
        const mx = bx + dirX * mOff;
        const my = by + dirY * mOff;
        const mh = 1.15 + rand() * 0.35;
        const mGeo = createTaperedBoxGeometry(mStep * 0.58, wallThick * 0.72, mStep * 0.52, wallThick * 0.64, mh, 0, 0.04);
        addSeatedMesh(ctx, mGeo, ctx.stoneTrimMat, mx, my, bay.height + mh * 0.48, rotY, 0, 0, 1, 1, 1, {
          baseDarkness: 0.22,
        });
      }
    } else {
      addOffsetAshlarTop(ctx, bx, by, dirX, dirY, rotY, bay.len * 0.92, wallThick * 0.85, bay.height, 4, rand);
    }
  }

  // 3. Four heavy projecting tapered buttresses + spilled rubble along the collapsed flank.
  const buttressFracs = [-0.46, -0.17, 0.17, 0.46];
  for (let b = 0; b < buttressFracs.length; b++) {
    const bx = cx + dirX * (buttressFracs[b] * wallLen);
    const by = cy + dirY * (buttressFracs[b] * wallLen);
    const bH = b === 1 || b === 2 ? centerH * 0.84 : centerH * 0.62;
    addWallButtress(ctx, bx, by, rotY, 1, wallThick, bH);
    if (b === 1 || b === 2) {
      addWallButtress(ctx, bx, by, rotY, -1, wallThick, bH * 0.88);
    }
  }
  addRubblePile(ctx, cx + dirX * (wallLen * 0.45), cy + dirY * (wallLen * 0.45), 10, 2.4, rand, true);

  // 4. Exact ground-footprint colliders along the bastion wall base.
  const colSteps = 5;
  for (let c = 0; c < colSteps; c++) {
    const frac = (c / (colSteps - 1) - 0.5) * (wallLen - 1.6);
    const lx = cx + dirX * frac;
    const ly = cy + dirY * frac;
    ctx.colliders.push({ x: lx, y: ly, radius: 1.45 });
    ctx.grassExclusions.push({ x: lx, y: ly, radius: 2.0 });
  }
  ctx.grassDarkSpots.push({ x: cx, y: cy, radius: wallLen * 0.62, strength: 0.52 });
}

/**
 * Monumental Archetype 3 — `kind: 'monument_obelisk'` (Ancient Weathered Obelisk / Ruined Bell-Spire):
 * Tall tapered 14–20 unit stone monolith rising from a two-tier dais with recessed belfry lancet
 * slits, stone collar rings, and either a weathered pyramidion apex or sheared jagged spire break.
 */
function buildMonumentObelisk(ctx: RuinBuildCtx, pad: RuinPad, rand: () => number): void {
  const cx = pad.x;
  const cy = pad.z;
  const rotY = pad.rotY ?? 0;
  const totalH = 14.8 + rand() * 4.6; // 14.8..19.4 units tall
  const intactApex = rand() < 0.58;

  // 1. Two-tier stepped stone dais.
  const d1 = createTaperedBoxGeometry(4.4, 4.4, 4.0, 4.0, 0.58, 0, 0.05);
  addSeatedMesh(ctx, d1, ctx.stoneDarkMat, cx, cy, 0.29, rotY, 0, 0, 1, 1, 1, { baseDarkness: 0.52 });
  const d2 = createTaperedBoxGeometry(3.4, 3.4, 3.0, 3.0, 0.56, 0, 0.05);
  addSeatedMesh(ctx, d2, ctx.stoneWallMat, cx, cy, 0.84, rotY, 0, 0, 1, 1, 1, { baseDarkness: 0.42 });

  // 2. Three stacked tapered monolith courses separated by projecting chamfered collar rings.
  const baseY = 1.1;
  const shaftH = totalH - (intactApex ? 3.2 : 1.8);
  const segCount = 3;
  const segH = shaftH / segCount;
  for (let s = 0; s < segCount; s++) {
    const t0 = s / segCount;
    const t1 = (s + 1) / segCount;
    const w0 = 2.45 * (1.0 - t0 * 0.44);
    const w1 = 2.45 * (1.0 - t1 * 0.44);
    const y0 = baseY + s * segH;

    const segGeo = createTaperedBoxGeometry(w0, w0, w1, w1, segH + 0.06, 0, 0.07);
    addSeatedMesh(
      ctx,
      segGeo,
      s === 1 ? ctx.stoneTrimMat : ctx.stoneWallMat,
      cx,
      cy,
      y0 + segH * 0.5,
      rotY,
      0,
      0,
      1,
      1,
      1,
      { baseDarkness: s === 0 ? 0.44 : 0.28 },
    );

    // Projecting stone collar ring molding between courses.
    const collarGeo = createTaperedBoxGeometry(w1 + 0.28, w1 + 0.28, w1 + 0.34, w1 + 0.34, 0.36, 0, 0.04);
    addSeatedMesh(ctx, collarGeo, ctx.stoneTrimMat, cx, cy, y0 + segH, rotY, 0, 0, 1, 1, 1, {
      baseDarkness: 0.22,
    });
  }

  // 3. Recessed dark vertical belfry lancet slits on all 4 upper spire faces for crisp architectural relief.
  const belfryY = baseY + shaftH * 0.72;
  const belfryW = 2.45 * (1.0 - 0.72 * 0.44);
  const slitH = segH * 0.68;
  for (let f = 0; f < 4; f++) {
    const ang = rotY + (f * Math.PI) / 2;
    const fx = cx + Math.cos(ang) * (belfryW * 0.46);
    const fy = cy + Math.sin(ang) * (belfryW * 0.46);
    const slitGeo = createTaperedBoxGeometry(0.26, 0.46, 0.22, 0.38, slitH, 0, 0.02);
    addSeatedMesh(ctx, slitGeo, ctx.stoneDarkMat, fx, fy, belfryY, ang, 0, 0, 1, 1, 1, {
      baseDarkness: 0.14,
      uniformShade: 0.38,
    });
  }

  // 4. Crown: weathered tapered pyramidion cap OR sheared jagged oblique break + fallen fragments.
  const topY = baseY + shaftH;
  const topW = 2.45 * 0.56;
  if (intactApex) {
    const capGeo = createTaperedBoxGeometry(topW * 1.04, topW * 1.04, 0.16, 0.16, 2.4, 0, 0.04);
    addSeatedMesh(ctx, capGeo, ctx.stoneTrimMat, cx, cy, topY + 1.2, rotY, 0, 0, 1, 1, 1, {
      baseDarkness: 0.18,
    });
  } else {
    const brokenGeo = createTaperedBoxGeometry(topW, topW, topW * 0.76, topW * 0.72, 1.35, 0.22, 0.06);
    addSeatedMesh(ctx, brokenGeo, ctx.stoneWallMat, cx, cy, topY + 0.62, rotY, 0.14, -0.18, 1, 1, 1, {
      baseDarkness: 0.24,
    });
    addRubblePile(ctx, cx + 2.4, cy - 1.6, 7, 1.8, rand, true);
  }

  // Ground footprint collider & sweeping shadow dark-spot.
  ctx.colliders.push({ x: cx, y: cy, radius: 1.75 });
  ctx.grassExclusions.push({ x: cx, y: cy, radius: 2.65 });
  ctx.grassDarkSpots.push({ x: cx, y: cy, radius: 5.2, strength: 0.48 });
}

/**
 * Construct all Level 1 modular ruins (`keep`, `wreck`, `pillars`, plus monumental landmarks)
 * and natural sculpted stones (`riverBoulders`, `bankStones`, `hillOutcrops`, `roadPillars`)
 * with V2.2 normal-mapped stone/rock relief, baked crevice vertex-color AO, exact 2D colliders,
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

  // 5 batched ruin & arena materials with vertex-color AO + polygonOffset (-2/-2) to prevent floor z-fighting.
  const stoneWallMat = createPatchedMaterial(0x5e6975, 'stone', 1.2, 0.86, 0.04, true, true);
  const stoneDarkMat = createPatchedMaterial(0x36404a, 'stone', 1.25, 0.90, 0.03, true, true);
  const stoneTrimMat = createPatchedMaterial(0x8895a3, 'stone', 1.05, 0.78, 0.05, true, true);
  const rubbleMat = createPatchedMaterial(0x46515c, 'rock', 1.25, 0.92, 0.03, true, true);
  rubbleMat.userData.isRockMaterial = true;
  const timberMat = createPatchedMaterial(0x412f22, 'bark', 1.15, 0.92, 0.02, true, true);

  // 2 instanced natural-rock materials (InstancedMesh rock geometries carry no vertex color attr).
  const mossRockMat = createPatchedMaterial(0x2f3e38, 'rock', 1.30, 0.88, 0.04, false);
  mossRockMat.userData.isRockMaterial = true;
  const wetBoulderMat = createPatchedMaterial(0x313e4b, 'rock', 1.22, 0.52, 0.14, false);
  wetBoulderMat.userData.isRockMaterial = true;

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
    // 1. Modular & Monumental Ruin Kits on every reserved RuinPad (all merged into <= 5 static draw calls).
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
      } else if (pad.kind === 'monument_viaduct') {
        buildMonumentViaduct(ctx, pad, rand);
      } else if (pad.kind === 'monument_bastion') {
        buildMonumentBastion(ctx, pad, rand);
      } else if (pad.kind === 'monument_obelisk') {
        buildMonumentObelisk(ctx, pad, rand);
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

    // 3A. Biome-specific Boss Run-Up (28-32u) & Bespoke Boss Arena (merged into <= 5 draw calls).
    //     Skipped cleanly on open-world exploration levels (`hasBossArena === false`).
    if (world.hasBossArena !== false) {
      buildBossRunUpAndArena(ctx, world.bossArena, world.bossRunUp, world.dungeonEntrance, rand);
    }
  } else if (options?.standaloneBossArena) {
    // 3A (Level 3 Wheatfield). Lantern Walk waystones + north shrine steps & broken torii lintel.
    buildBossRunUpAndArena(
      ctx,
      options.standaloneBossArena.arena,
      options.standaloneBossArena.runUp,
      options.standaloneBossArena.dungeonEntrance ?? options.extraDungeonEntrance ?? null,
      rand,
    );
  }

  // 3B. Optional standalone outdoor dungeon entrance archway (when a dungeon exists on a non-valley map).
  if (options?.extraDungeonEntrance) {
    const ent = options.extraDungeonEntrance;
    buildDungeonGateRuin(
      ctx,
      { x: ent.x, z: ent.z, radius: 4.8, kind: 'dungeon_gate', rotY: ent.rotY },
      rand,
    );
  }

  // 3B2. Optional roadside weathered Buried Shrine Waystone (Level 3 Ronin secret lore).
  if (options?.roadsideShrine) {
    addRoadsideShrineWaystone(ctx, options.roadsideShrine.x, options.roadsideShrine.z, rand);
  }

  // 3C. Seeded procedural off-map Multi-Room Crypt (Levels 1 & 2 only), merged into <= 5 draw calls.
  if (options?.includeOffMapChamber === true) {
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
      untrackV2Material(materials[i]);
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
