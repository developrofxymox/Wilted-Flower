import * as THREE from 'three';
import { V2_RENDER_DEFAULTS, type V2RenderConfig } from './V2RenderConfig';

export type ProceduralNormalKind = 'stone' | 'rock' | 'bark' | 'armor';
export type CharMaterialKind = 'metal' | 'cloth' | 'leather';

/** Uniform references shared between a sculpted cape's shaded material and `charMaskRT`'s override shader. */
export interface CapeAnimUniformRefs {
  uTime: { value: number };
  uMoveVel: { value: THREE.Vector2 };
  uWindSpeed: { value: number };
  uCapeFoldDepth: { value: number };
}

export interface ProceduralNormalMaps {
  stone: THREE.CanvasTexture;
  rock: THREE.CanvasTexture;
  bark: THREE.CanvasTexture;
  armor: THREE.CanvasTexture;
}

export interface V2SurfaceUniforms {
  uPlayerPos: { value: THREE.Vector3 };
  uPlayerViewPos: { value: THREE.Vector3 };
  uPlayerAuraRadius: { value: number };
  uPlayerAuraIntensity: { value: number };
  uProximityDecay: { value: number };
  uLocalShadowLift: { value: number };
  uOuterEdgeDarkening: { value: number };
  uNormalBumpStrength: { value: number };
  uSilverTreeContour: { value: number };
  uKeyLightDir: { value: THREE.Vector3 };
  uOverallLightColor: { value: THREE.Color };
  uAmbientTintColor: { value: THREE.Color };
  uTime: { value: number };
  uWindSpeed: { value: number };
}

export interface V2SurfacePatchOptions {
  normalKind?: ProceduralNormalKind | null;
  normalScale?: number;
  isCharacter?: boolean;
  isTreeCanopy?: boolean;
  charMaterialKind?: CharMaterialKind;
}

type PatchableMaterial = THREE.MeshStandardMaterial | THREE.MeshPhongMaterial;

let cachedNormals: ProceduralNormalMaps | null = null;
let currentBumpStrength = V2_RENDER_DEFAULTS.normalBumpStrength;
const trackedMaterials = new Set<PatchableMaterial>();

const defaultElevRad = THREE.MathUtils.degToRad(V2_RENDER_DEFAULTS.keyLightElevation);
const defaultAzimRad = THREE.MathUtils.degToRad(V2_RENDER_DEFAULTS.keyLightAzimuth);

/** Shared V2.2 uniform bank bound into every patched world & character material. */
export const V2_SURFACE_UNIFORMS: V2SurfaceUniforms = {
  uPlayerPos: { value: new THREE.Vector3(0, 0, 0) },
  uPlayerViewPos: { value: new THREE.Vector3(0, 0, -10) },
  uPlayerAuraRadius: { value: V2_RENDER_DEFAULTS.playerAuraRadius },
  uPlayerAuraIntensity: { value: V2_RENDER_DEFAULTS.playerAuraIntensity },
  uProximityDecay: { value: V2_RENDER_DEFAULTS.proximityDecay },
  uLocalShadowLift: { value: V2_RENDER_DEFAULTS.localShadowLift },
  uOuterEdgeDarkening: { value: V2_RENDER_DEFAULTS.outerEdgeDarkening },
  uNormalBumpStrength: { value: V2_RENDER_DEFAULTS.normalBumpStrength },
  uSilverTreeContour: { value: V2_RENDER_DEFAULTS.silverTreeContour },
  uKeyLightDir: {
    value: new THREE.Vector3(
      Math.cos(defaultElevRad) * Math.sin(defaultAzimRad),
      Math.sin(defaultElevRad),
      Math.cos(defaultElevRad) * Math.cos(defaultAzimRad),
    ).normalize(),
  },
  uOverallLightColor: { value: new THREE.Color(V2_RENDER_DEFAULTS.overallLightColor) },
  uAmbientTintColor: { value: new THREE.Color(V2_RENDER_DEFAULTS.ambientTintColor) },
  uTime: { value: 0 },
  uWindSpeed: { value: V2_RENDER_DEFAULTS.windSpeed },
};

// --- Tileable value noise & FBM for mipmapped procedural normal maps --------

function hash2(ix: number, iy: number): number {
  const n = Math.sin(ix * 127.1 + iy * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function tileNoise(x: number, y: number, period: number): number {
  const px = ((x % period) + period) % period;
  const py = ((y % period) + period) % period;
  const ix = Math.floor(px);
  const iy = Math.floor(py);
  const fx = px - ix;
  const fy = py - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const ix1 = (ix + 1) % period;
  const iy1 = (iy + 1) % period;
  const a = hash2(ix, iy);
  const b = hash2(ix1, iy);
  const c = hash2(ix, iy1);
  const d = hash2(ix1, iy1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function tileFbm(u: number, v: number, baseFreq: number): number {
  let val = 0;
  let amp = 0.5;
  let freq = baseFreq;
  for (let o = 0; o < 4; o++) {
    val += amp * tileNoise(u * freq, v * freq, freq);
    freq *= 2;
    amp *= 0.5;
  }
  return val;
}

function createMipmappedNormalMap(
  size: number,
  heightFn: (u: number, v: number) => number,
  bumpScale: number,
  maxAniso: number,
): THREE.CanvasTexture {
  const hField = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      hField[y * size + x] = heightFn(x / size, y / size);
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to acquire 2D context for procedural normal map');
  }

  const img = ctx.createImageData(size, size);
  const data = img.data;

  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;

      const dx = (hField[y * size + xm] - hField[y * size + xp]) * bumpScale;
      const dy = (hField[ym * size + x] - hField[yp * size + x]) * bumpScale;
      const dz = 1.0;
      const invLen = 1.0 / Math.hypot(dx, dy, dz);

      const idx = (y * size + x) * 4;
      data[idx + 0] = Math.round((dx * invLen * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((dy * invLen * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((dz * invLen * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = Math.min(8, maxAniso || 4);
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function buildProceduralNormalMaps(maxAniso: number): ProceduralNormalMaps {
  // 1. Weathered gothic stone masonry
  const stone = createMipmappedNormalMap(
    256,
    (u, v) => {
      const row = Math.floor(v * 8);
      const shift = (row % 2) * 0.5;
      const bu = (u * 4 + shift) % 1.0;
      const bv = (v * 8) % 1.0;
      const seam = Math.min(1, Math.min(Math.min(bu, 1 - bu) * 13, Math.min(bv, 1 - bv) * 11));
      const rough = tileFbm(u, v, 8);
      const crack = Math.abs(tileFbm(u + 0.31, v + 0.17, 10) - 0.5);
      const fissure = crack < 0.042 ? crack / 0.042 : 1.0;
      return seam * (0.64 + 0.36 * rough) * (0.58 + 0.42 * fissure);
    },
    5.5,
    maxAniso,
  );
  stone.repeat.set(2, 2);

  // 2. River rock facets
  const rock = createMipmappedNormalMap(
    256,
    (u, v) => {
      const r1 = 1.0 - Math.abs(tileFbm(u, v, 6) * 2.0 - 1.0);
      const r2 = 1.0 - Math.abs(tileFbm(u + 0.41, v + 0.27, 10) * 2.0 - 1.0);
      return r1 * 0.68 + r2 * 0.32;
    },
    5.8,
    maxAniso,
  );

  // 3. Ancient gnarled bark
  const bark = createMipmappedNormalMap(
    256,
    (u, v) => {
      const warp = tileFbm(u, v, 4) * 0.14;
      const groove = Math.sin((u + warp) * Math.PI * 22) * 0.5 + 0.5;
      const grain = tileFbm(u * 2, v * 0.5, 8);
      return groove * 0.68 + grain * 0.32;
    },
    6.0,
    maxAniso,
  );
  bark.repeat.set(2, 2);

  // 4. Smoothly brushed knight armor (filtered gently to avoid pixel strobing during stride)
  const armor = createMipmappedNormalMap(
    256,
    (u, v) => {
      const dent = tileFbm(u, v, 5);
      const brush = tileFbm(u * 0.5, v * 3.0, 8);
      const bevel = Math.min(1, Math.sin(v * Math.PI * 4) * 0.22 + 0.78);
      return dent * 0.55 + brush * 0.25 + bevel * 0.2;
    },
    3.2,
    maxAniso,
  );

  return { stone, rock, bark, armor };
}

/** Generate once (or update anisotropy) and return the cached procedural normal maps. */
export function initProceduralNormals(maxAniso = 4): ProceduralNormalMaps {
  if (!cachedNormals) {
    cachedNormals = buildProceduralNormalMaps(maxAniso);
  } else {
    const clamped = Math.min(8, maxAniso || 4);
    cachedNormals.stone.anisotropy = clamped;
    cachedNormals.rock.anisotropy = clamped;
    cachedNormals.bark.anisotropy = clamped;
    cachedNormals.armor.anisotropy = clamped;
  }
  return cachedNormals;
}

/** Lazily fetch the shared cached procedural normal maps. */
export function getProceduralNormals(): ProceduralNormalMaps {
  if (!cachedNormals) {
    cachedNormals = buildProceduralNormalMaps(4);
  }
  return cachedNormals;
}

/** Dispose the cached procedural normal map textures and clear tracked materials. */
export function disposeProceduralNormals(): void {
  if (cachedNormals) {
    cachedNormals.stone.dispose();
    cachedNormals.rock.dispose();
    cachedNormals.bark.dispose();
    cachedNormals.armor.dispose();
    cachedNormals = null;
  }
  trackedMaterials.clear();
}

/** Remove a single disposed material from the live bump-scale tracker. */
export function untrackV2Material(mat: THREE.Material): void {
  if (mat instanceof THREE.MeshStandardMaterial || mat instanceof THREE.MeshPhongMaterial) {
    trackedMaterials.delete(mat);
  }
}

/** Remove materials belonging to a disposed model subtree from the live bump-scale tracker. */
export function untrackV2Materials(object: THREE.Object3D): void {
  object.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    const mats = Array.isArray(node.material) ? node.material : [node.material];
    for (const mat of mats) {
      if (mat instanceof THREE.MeshStandardMaterial || mat instanceof THREE.MeshPhongMaterial) {
        trackedMaterials.delete(mat);
      }
    }
  });
}

/** Update shared V2.2 surface uniforms and normal bump scales from the active render config. */
export function syncV2SurfaceConfig(config: Readonly<V2RenderConfig>): void {
  V2_SURFACE_UNIFORMS.uPlayerAuraRadius.value = config.playerAuraRadius;
  V2_SURFACE_UNIFORMS.uPlayerAuraIntensity.value = config.playerAuraIntensity;
  V2_SURFACE_UNIFORMS.uProximityDecay.value = config.proximityDecay;
  V2_SURFACE_UNIFORMS.uLocalShadowLift.value = config.localShadowLift;
  V2_SURFACE_UNIFORMS.uOuterEdgeDarkening.value = config.outerEdgeDarkening;
  V2_SURFACE_UNIFORMS.uNormalBumpStrength.value = config.normalBumpStrength;
  V2_SURFACE_UNIFORMS.uSilverTreeContour.value = config.silverTreeContour;
  V2_SURFACE_UNIFORMS.uWindSpeed.value = config.windSpeed;

  currentBumpStrength = config.normalBumpStrength;
  const scaleMul = currentBumpStrength / 1.95;
  for (const mat of trackedMaterials) {
    const base = (mat.userData.baseNormalScale as number | undefined) ?? 1.5;
    const s = base * scaleMul;
    mat.normalScale.set(s, s);
  }
}

/** Sync directional / ambient light colors and normalized key-light direction into surface shaders. */
export function syncV2SurfaceLighting(
  overall: THREE.Color,
  ambient: THREE.Color,
  keyDir?: THREE.Vector3,
): void {
  V2_SURFACE_UNIFORMS.uOverallLightColor.value.copy(overall);
  V2_SURFACE_UNIFORMS.uAmbientTintColor.value.copy(ambient);
  if (keyDir) {
    V2_SURFACE_UNIFORMS.uKeyLightDir.value.copy(keyDir).normalize();
  }
}

const playerViewScratch = new THREE.Vector3();

/** Update the decoupled player aura world + view-space positions and shared shader clock each frame. */
export function syncV2SurfacePlayer(
  playerPos: THREE.Vector2,
  camera: THREE.Camera,
  playerY = 0,
  elapsed?: number,
): void {
  const wx = playerPos.x;
  const wz = -playerPos.y;
  V2_SURFACE_UNIFORMS.uPlayerPos.value.set(wx, playerY, wz);
  playerViewScratch.set(wx, playerY + 1.0, wz).applyMatrix4(camera.matrixWorldInverse);
  V2_SURFACE_UNIFORMS.uPlayerViewPos.value.copy(playerViewScratch);
  if (elapsed !== undefined) {
    V2_SURFACE_UNIFORMS.uTime.value = elapsed;
  }
}

/**
 * Attach a cached procedural normal map and the V2.2 `onBeforeCompile` shader patch
 * (outer-edge darkening with 0.22 sky-bounce backside fill floor, decoupled player
 * local aura, character Fresnel rim, and optional silver-moonlight tree canopy contour).
 */
export function applyV2SurfacePatch(
  mat: PatchableMaterial,
  opts: V2SurfacePatchOptions = {},
): void {
  if (mat.userData.v2Patched === true) return;

  const isCharacter = opts.isCharacter === true;
  const isTreeCanopy = opts.isTreeCanopy === true;
  const charMatKind: CharMaterialKind = opts.charMaterialKind ?? 'metal';
  const normalKind = opts.normalKind ?? null;
  const baseNormalScale = opts.normalScale ?? (isCharacter ? 1.05 : 1.85);

  if (isCharacter) {
    mat.userData.charMaterialKind = charMatKind;
  }

  if (normalKind !== null) {
    const maps = getProceduralNormals();
    mat.normalMap = maps[normalKind];
    const scaled = baseNormalScale * (currentBumpStrength / 1.95);
    mat.normalScale.set(scaled, scaled);
    mat.userData.baseNormalScale = baseNormalScale;
    trackedMaterials.add(mat);
  }

  mat.userData.v2Patched = true;

  const isCharU = { value: isCharacter ? 1.0 : 0.0 };
  const isCanopyU = { value: isTreeCanopy ? 1.0 : 0.0 };
  const charRimScaleU = {
    value: charMatKind === 'metal' ? 0.76 : 0.0,
  };
  const cacheTag = `v22-proxnorm-v4-${mat.type}-${isCharacter ? `char-${charMatKind}` : isTreeCanopy ? 'canopy' : 'world'}-${normalKind ?? 'none'}`;

  mat.customProgramCacheKey = () => cacheTag;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uPlayerPos = V2_SURFACE_UNIFORMS.uPlayerPos;
    shader.uniforms.uPlayerViewPos = V2_SURFACE_UNIFORMS.uPlayerViewPos;
    shader.uniforms.uPlayerAuraRadius = V2_SURFACE_UNIFORMS.uPlayerAuraRadius;
    shader.uniforms.uPlayerAuraIntensity = V2_SURFACE_UNIFORMS.uPlayerAuraIntensity;
    shader.uniforms.uProximityDecay = V2_SURFACE_UNIFORMS.uProximityDecay;
    shader.uniforms.uLocalShadowLift = V2_SURFACE_UNIFORMS.uLocalShadowLift;
    shader.uniforms.uOuterEdgeDarkening = V2_SURFACE_UNIFORMS.uOuterEdgeDarkening;
    shader.uniforms.uSilverTreeContour = V2_SURFACE_UNIFORMS.uSilverTreeContour;
    shader.uniforms.uKeyLightDir = V2_SURFACE_UNIFORMS.uKeyLightDir;
    shader.uniforms.uOverallLightColor = V2_SURFACE_UNIFORMS.uOverallLightColor;
    shader.uniforms.uAmbientTintColor = V2_SURFACE_UNIFORMS.uAmbientTintColor;
    shader.uniforms.uIsCharacter = isCharU;
    shader.uniforms.uIsTreeCanopy = isCanopyU;
    shader.uniforms.uCharRimScale = charRimScaleU;

    shader.vertexShader = shader.vertexShader.replace(
      '#include <common>',
      `#include <common>
      varying vec3 vV22WorldPos;
      varying vec3 vV22WorldNormal;`,
    );
    shader.vertexShader = shader.vertexShader.replace(
      '#include <beginnormal_vertex>',
      `#include <beginnormal_vertex>
      vec3 v22WorldNormLocal = objectNormal;
      #ifdef USE_INSTANCING
        v22WorldNormLocal = mat3( instanceMatrix ) * v22WorldNormLocal;
      #endif
      vV22WorldNormal = normalize( mat3( modelMatrix ) * v22WorldNormLocal );`,
    );
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      vec4 v22InstPos = vec4(transformed, 1.0);
      #ifdef USE_INSTANCING
        v22InstPos = instanceMatrix * v22InstPos;
      #endif
      vV22WorldPos = (modelMatrix * v22InstPos).xyz;`,
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      `#include <common>
      varying vec3 vV22WorldPos;
      varying vec3 vV22WorldNormal;
      uniform vec3 uPlayerPos;
      uniform vec3 uPlayerViewPos;
      uniform float uPlayerAuraRadius;
      uniform float uPlayerAuraIntensity;
      uniform float uProximityDecay;
      uniform float uLocalShadowLift;
      uniform float uOuterEdgeDarkening;
      uniform float uSilverTreeContour;
      uniform vec3 uKeyLightDir;
      uniform vec3 uOverallLightColor;
      uniform vec3 uAmbientTintColor;
      uniform float uIsCharacter;
      uniform float uIsTreeCanopy;
      uniform float uCharRimScale;`,
    );

    // Clamp bright upward-facing floor/dais albedo slightly (<= 0.76) so horizontal limestone
    // & ivory sun-dial slabs stay steady without high-luminance ASCII cell shuddering.
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <color_fragment>',
      `#include <color_fragment>
      if (uIsCharacter < 0.5) {
        float v22FloorUp = smoothstep(0.75, 0.92, normalize(vV22WorldNormal).y);
        if (v22FloorUp > 0.001) {
          float v22MaxC = max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b));
          if (v22MaxC > 0.76) {
            float v22Clamped = mix(v22MaxC, 0.76, v22FloorUp);
            diffuseColor.rgb *= v22Clamped / max(v22MaxC, 0.0001);
          }
        }
      }`,
    );

    // Modulate tangent-space normal-map brick/stone relief near the player via proxReveal
    // (0.45 far -> 1.35 near) while damping upward-facing arena floor/dais normals by ~62%
    // (`mix(1.0, 0.38, smoothstep(0.75, 0.92, vWorldNormal.y))`) to stop bright floor shuddering.
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <normal_fragment_maps>',
      `float v22DistToPlayer = length((uPlayerPos + vec3(0.0, 1.0, 0.0)) - vV22WorldPos);
      float v22ProxReveal = exp(-v22DistToPlayer * max(0.01, uProximityDecay));
      float v22UpNormalMask = smoothstep(0.75, 0.92, normalize(vV22WorldNormal).y);
      float v22UpNormalDamp = mix(1.0, 0.38, v22UpNormalMask);
      #ifdef USE_NORMALMAP_TANGENTSPACE
        vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
        #if defined( USE_PACKED_NORMALMAP )
          mapN = vec3( mapN.xy, sqrt( saturate( 1.0 - dot( mapN.xy, mapN.xy ) ) ) );
        #endif
        // World-fixed normal relief (never shifts with player movement); damp upward floor slabs to stop shimmer.
        float v22NormalBoost = (uIsCharacter < 0.5) ? (0.95 * v22UpNormalDamp) : 1.0;
        mapN.xy *= normalScale * v22NormalBoost;
        normal = normalize( tbn * mapN );
      #else
        #include <normal_fragment_maps>
      #endif`,
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      `vec3 v22View = geometryViewDir;
      // Blend geometric and normal-mapped normals on world solids; use smooth geometric normal
      // on characters so Fresnel rims never strobe during walk/attack animations.
      vec3 v22EdgeNorm = normalize(mix(nonPerturbedNormal, normal, uIsCharacter > 0.5 ? 0.0 : 0.35));
      float v22GeoNdotV = clamp(abs(dot(v22EdgeNorm, v22View)), 0.0, 1.0);

      if (uIsCharacter < 0.5) {
        // Outer Edge Cavity Darkening with readable backside fill floor (~0.28 on Level 1, 0.22 on Level 2).
        float edgeProfile = smoothstep(0.03, 0.58, v22GeoNdotV);
        float edgeMask = mix(
          1.0,
          pow(edgeProfile, max(0.35, uOuterEdgeDarkening * 0.85)),
          clamp(uOuterEdgeDarkening * 0.55, 0.0, 0.88)
        );
        float edgeFloor = mix(0.28, 0.22, smoothstep(1.3, 1.9, uOuterEdgeDarkening));
        edgeMask = max(edgeFloor, edgeMask);

        // World-fixed directional moonlight bounce & specular sheen (strictly world normal + uKeyLightDir;
        // never shifts specular reflections with player position).
        vec3 v22WorldN = normalize(vV22WorldNormal);
        vec3 v22MoonDir = normalize(uKeyLightDir);
        float v22MoonHemi = clamp(dot(v22WorldN, v22MoonDir) * 0.5 + 0.5, 0.0, 1.0);
        float normalUp = clamp(normal.y * 0.5 + 0.5, 0.0, 1.0);
        float backScale = mix(0.24, 0.72, v22MoonHemi) + uLocalShadowLift * 0.35;
        vec3 backBounce = diffuseColor.rgb
          * (uAmbientTintColor * 0.52 + vec3(0.036, 0.048, 0.068))
          * (0.42 + 0.58 * normalUp)
          * backScale;

        // Subtle local non-specular shadow lift strictly within uPlayerAuraRadius (matches Ground & Grass).
        float v22AuraDist = length(vV22WorldPos.xz - uPlayerPos.xz);
        float v22LocalAura = 1.0 - smoothstep(0.45, max(1.4, uPlayerAuraRadius), v22AuraDist);
        v22LocalAura *= v22LocalAura;
        vec3 auraTint = mix(vec3(1.0), uOverallLightColor, 0.55);
        vec3 localLight = diffuseColor.rgb * auraTint * (uPlayerAuraIntensity * 0.16 + uLocalShadowLift * 0.22) * v22LocalAura;

        outgoingLight = (outgoingLight + backBounce + localLight) * edgeMask;

        // World-fixed directional moonlight specular & cool-silver grazing rim on upward/moon-facing masonry & rocks.
        vec3 keyDirView = normalize((viewMatrix * vec4(uKeyLightDir, 0.0)).xyz);
        vec3 moonHalfV = normalize(keyDirView + v22View);
        float v22MoonSpec = pow(max(dot(normalize(normal), moonHalfV), 0.0), 24.0) * smoothstep(0.08, 0.55, max(dot(v22WorldN, v22MoonDir), 0.0));
        float v22MoonFace = max(dot(v22WorldN, v22MoonDir), 0.0);
        float v22UpMask = 0.42 + 0.58 * smoothstep(0.15, 0.85, v22WorldN.y);
        float v22MoonGrazing = pow(v22MoonFace, 1.65) * pow(1.0 - v22GeoNdotV, 2.05) * v22UpMask;
        vec3 v22SilverRim = mix(vec3(0.76, 0.86, 0.98), uOverallLightColor, 0.55) * (v22MoonGrazing * 0.46 + v22MoonSpec * 0.18);
        outgoingLight += v22SilverRim;

        // Typographic silver-moonlight contour rim for pine & oak canopies.
        if (uIsTreeCanopy > 0.5) {
          float cNdotL = max(dot(normalize(normal), keyDirView), 0.0);
          float cRim = pow(1.0 - v22GeoNdotV, 1.55);
          float silverEdge = smoothstep(0.30, 0.80, cNdotL) * (0.48 + 0.98 * cRim) * uSilverTreeContour;
          outgoingLight += uOverallLightColor * 1.08 * silverEdge * 0.85;
        }
        float v22OutLuma = dot(outgoingLight, vec3(0.299, 0.587, 0.114));
        if (v22OutLuma > 1.10) {
          outgoingLight *= 1.10 / max(v22OutLuma, 0.0001);
        }
      } else {
        // Glossy dark-steel Fresnel rim tinted by overall scene light + gentle backside fill.
        // Cloth & obsidian leather skip the bright steel rim (uCharRimScale == 0.0) and keep a
        // deep grounded shadow floor so their dedicated velvet/leather shaders control sheen cleanly.
        float fresnel = pow(1.0 - v22GeoNdotV, 2.2);
        vec3 rimTint = mix(vec3(0.92, 0.96, 1.0), uOverallLightColor, 0.52);
        float normalUp = clamp(normal.y * 0.5 + 0.5, 0.0, 1.0);
        float backFillWeight = mix(0.10, 0.32, step(0.5, uCharRimScale));
        vec3 backFloorTint = mix(vec3(0.008, 0.010, 0.014), vec3(0.025, 0.032, 0.044), step(0.5, uCharRimScale));
        vec3 charBackBounce = diffuseColor.rgb * (uAmbientTintColor * backFillWeight + backFloorTint) * (0.5 + 0.5 * normalUp);
        outgoingLight += charBackBounce + rimTint * fresnel * uCharRimScale;
      }
      #include <opaque_fragment>`,
    );
  };

  mat.needsUpdate = true;
}

/**
 * Shared V2.2 architectural tonal compression + procedural exterior running-bond ashlar/brick
 * masonry shader (`enableMasonry = true` for cut stone walls, bastions, viaducts, obelisks &
 * ruins; `false` for organic rocks/boulders and timber). Preserves the `v2TonalPatched = true`
 * single-patch guard with zero extra textures, zero extra draw calls, and zero shader duplication.
 */
export function applyWorldAssetTonalCompression(
  mat: PatchableMaterial,
  lumaCap = 0.72,
  enableMasonry = false,
): void {
  if (mat.userData.v2TonalPatched) return;
  mat.userData.v2TonalPatched = true;
  const prevCompile = mat.onBeforeCompile;
  const prevKey = mat.customProgramCacheKey;
  const capLiteral = lumaCap.toFixed(2);
  const floorCapLiteral = Math.min(lumaCap, 0.62).toFixed(2);
  const masonryTag = enableMasonry ? 'masonry-v1' : 'organic-v1';
  mat.customProgramCacheKey = () =>
    `${prevKey.call(mat)}|v22-asset-tonal-lod-v4-${capLiteral}-${masonryTag}`;

  mat.onBeforeCompile = (shader, renderer) => {
    prevCompile.call(mat, shader, renderer);

    // Ensure world-space position & normal varyings exist even if applyV2SurfacePatch was skipped.
    if (!shader.vertexShader.includes('vV22WorldPos')) {
      shader.vertexShader = shader.vertexShader.replace(
        '#include <common>',
        `#include <common>
        varying vec3 vV22WorldPos;
        varying vec3 vV22WorldNormal;`,
      );
      shader.vertexShader = shader.vertexShader.replace(
        '#include <beginnormal_vertex>',
        `#include <beginnormal_vertex>
        vec3 v22TonalNormLocal = objectNormal;
        #ifdef USE_INSTANCING
          v22TonalNormLocal = mat3( instanceMatrix ) * v22TonalNormLocal;
        #endif
        vV22WorldNormal = normalize( mat3( modelMatrix ) * v22TonalNormLocal );`,
      );
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec4 v22TonalInstPos = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          v22TonalInstPos = instanceMatrix * v22TonalInstPos;
        #endif
        vV22WorldPos = (modelMatrix * v22TonalInstPos).xyz;`,
      );
    }

    if (!shader.fragmentShader.includes('vV22WorldPos')) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <common>',
        `#include <common>
        varying vec3 vV22WorldPos;
        varying vec3 vV22WorldNormal;`,
      );
    }

    // Bind live directional moonlight uniforms if not already bound by applyV2SurfacePatch.
    if (!shader.uniforms.uKeyLightDir) {
      shader.uniforms.uKeyLightDir = V2_SURFACE_UNIFORMS.uKeyLightDir;
    }
    if (!shader.uniforms.uOverallLightColor) {
      shader.uniforms.uOverallLightColor = V2_SURFACE_UNIFORMS.uOverallLightColor;
    }
    if (!shader.fragmentShader.includes('uniform vec3 uKeyLightDir;')) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uKeyLightDir;
        uniform vec3 uOverallLightColor;`,
      );
    }

    // Two-octave world-space stone weathering + triplanar running-bond ashlar masonry evaluator
    // (pure cheap trig/hash noise, zero texture lookups).
    if (!shader.fragmentShader.includes('v22StoneWeather')) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <common>',
        `#include <common>
        float v22StoneHash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
        }
        float v22StoneNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(v22StoneHash(i), v22StoneHash(i + vec2(1.0, 0.0)), f.x),
            mix(v22StoneHash(i + vec2(0.0, 1.0)), v22StoneHash(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }
        float v22StoneWeather(vec2 xz) {
          float o1 = v22StoneNoise(xz * 0.44 + vec2(3.7, -2.1));
          float o2 = v22StoneNoise(xz * 1.18 + vec2(-5.3, 8.9));
          return (o1 * 0.62 + o2 * 0.38) * 2.0 - 1.0;
        }
        // Returns vec4(brickMask, blockTone, topBevel, isTopFace) for triplanar running-bond ashlar.
        vec4 v22EvalAshlarMasonry(vec3 worldPos, vec3 worldNorm) {
          vec3 mNorm = normalize(worldNorm);
          vec3 absN = abs(mNorm);
          float isTopFace = smoothstep(0.65, 0.85, absN.y);
          const float BRICK_W = 1.45;
          const float BRICK_H = 0.62;

          float wallU = (absN.x > absN.z) ? worldPos.z : worldPos.x;
          float wallV = worldPos.y;
          vec2 brickCoord = mix(
            vec2(wallU / BRICK_W, wallV / BRICK_H),
            vec2(worldPos.x / BRICK_W, worldPos.z / BRICK_H),
            isTopFace
          );

          // Running-bond stagger: shift odd rows by +0.5 brickWidth (sign-safe for negative coords).
          float brickRow = floor(brickCoord.y);
          float rowStagger = step(0.5, fract(brickRow * 0.5)) * 0.5;
          float shiftedX = brickCoord.x + rowStagger;
          float brickCol = floor(shiftedX);
          vec2 brickUv = vec2(fract(shiftedX), fract(brickCoord.y));

          // Deep recessed mortar seams (~0.08..0.11 UV thickness) with subtle organic chipping wear.
          float wearChip = (v22StoneNoise(vec2(shiftedX * 3.8 + 4.1, brickCoord.y * 3.8 - 2.7)) - 0.5) * 0.032;
          float distX = min(brickUv.x, 1.0 - brickUv.x) + wearChip;
          float distY = min(brickUv.y, 1.0 - brickUv.y) + wearChip;
          float seamX = smoothstep(0.038, 0.072, distX);
          float seamY = smoothstep(0.052, 0.100, distY);
          float brickMask = seamX * seamY;

          // Deterministic per-brick luminance variance (±24%) + gentle face weathering.
          float planeSeed = (isTopFace > 0.5) ? 31.7 : ((absN.x > absN.z) ? 11.3 : 23.9);
          float blockHash = v22StoneHash(vec2(brickCol + planeSeed, brickRow * 1.37 - planeSeed));
          float blockTone = mix(0.76, 1.24, blockHash);

          // Crisp top-edge bevel along upper 14% of each wall course & horizontal parapet/cap rims.
          float courseTopBevel = smoothstep(0.84, 0.94, brickUv.y) * smoothstep(0.995, 0.945, brickUv.y) * (1.0 - isTopFace);
          float capRimBevel = smoothstep(0.65, 0.85, mNorm.y) * (1.0 - smoothstep(0.08, 0.22, min(distX, distY)));
          float topBevel = max(courseTopBevel, capRimBevel * 0.85) * brickMask;

          return vec4(brickMask, blockTone, topBevel, isTopFace);
        }`,
      );
    }

    const albedoSnippet = enableMasonry
      ? `
      {
        vec4 v22M = v22EvalAshlarMasonry(vV22WorldPos, vV22WorldNormal);
        float v22BrickMask = v22M.x;
        float v22BlockTone = v22M.y;
        float v22TopFace = v22M.w;
        vec2 v22WeatherCoord = vV22WorldPos.xz + vec2(vV22WorldPos.y * 0.22, -vV22WorldPos.y * 0.17) * (1.0 - v22TopFace);
        float v22WeatherN = v22StoneWeather(v22WeatherCoord);
        // Darken recessed mortar seams cleanly to ~0.20x so joints survive 6px ASCII quantization.
        float v22MortarMul = mix(0.20, 1.0, v22BrickMask);
        float v22SurfaceMul = v22MortarMul * v22BlockTone * (1.0 + v22WeatherN * mix(0.08, 0.14, v22TopFace));
        diffuseColor.rgb *= v22SurfaceMul;
        float v22AlbedoLuma = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
        if (v22AlbedoLuma > 1.05) {
          diffuseColor.rgb *= 1.05 / max(v22AlbedoLuma, 0.0001);
        }
      }
    `
      : `
      {
        float v22WeatherUp = smoothstep(0.65, 0.90, normalize(vV22WorldNormal).y);
        float v22WeatherWeight = mix(0.35, 1.0, v22WeatherUp);
        vec2 v22WeatherCoord = vV22WorldPos.xz + vec2(vV22WorldPos.y * 0.22, -vV22WorldPos.y * 0.17) * (1.0 - v22WeatherUp);
        float v22WeatherN = v22StoneWeather(v22WeatherCoord);
        diffuseColor.rgb *= (1.0 + v22WeatherN * 0.16 * v22WeatherWeight);
        float v22AlbedoLuma = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
        if (v22AlbedoLuma > 1.05) {
          diffuseColor.rgb *= 1.05 / max(v22AlbedoLuma, 0.0001);
        }
      }
    `;

    if (shader.fragmentShader.includes('#include <alphamap_fragment>')) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <alphamap_fragment>',
        `${albedoSnippet}\n#include <alphamap_fragment>`,
      );
    } else if (shader.fragmentShader.includes('#include <color_fragment>')) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>\n${albedoSnippet}`,
      );
    }

    const tonalSnippet = enableMasonry
      ? `
      {
        vec4 v22M = v22EvalAshlarMasonry(vV22WorldPos, vV22WorldNormal);
        float v22BrickMask = v22M.x;
        float v22BlockTone = v22M.y;
        float v22TopBevel = v22M.z;
        float v22TopFace = v22M.w;
        vec3 v22Norm = normalize(vV22WorldNormal);

        vec3 assetCol = max(outgoingLight, vec3(0.0));
        float rawLitLuma = dot(assetCol, vec3(0.299, 0.587, 0.114));
        // Gate vertical wall lift & moonlit top-edge bevel strictly on lit faces (keep cast shadows deep).
        float litFaceGate = smoothstep(0.028, 0.15, rawLitLuma);
        float moonFace = max(dot(v22Norm, normalize(uKeyLightDir)), 0.0);

        // Gently lift lit exterior vertical stone walls (+18%) while keeping deep recessed mortar dark.
        float vertWallLift = 1.0 + 0.18 * (1.0 - v22TopFace) * litFaceGate * v22BrickMask;
        assetCol *= vertWallLift;

        // Crisp +22% top-edge moonlit bevel highlight along upper 14% of brick courses & parapet rims.
        float bevelWeight = v22TopBevel * litFaceGate * (0.45 + 0.55 * moonFace);
        assetCol = assetCol * (1.0 + 0.22 * bevelWeight)
          + mix(vec3(0.75, 0.84, 0.96), uOverallLightColor, 0.55) * (0.095 * bevelWeight);

        // Keep mortar joints recessed even in shadow while preserving readable dark-stone floor on faces.
        vec3 baseTint = max(diffuseColor.rgb, vec3(0.14, 0.16, 0.18));
        vec3 shadowFloor = mix(vec3(0.0070, 0.0082, 0.0102), baseTint * 0.036, 0.45) * mix(0.22, 1.0, v22BrickMask);
        assetCol = max(assetCol, shadowFloor);

        // Soft highlight shoulder + per-brick modulated ceiling (clamped strictly <= 1.08 linear luma).
        assetCol = assetCol / (vec3(1.0) + assetCol * 0.48);
        float assetUpFace = smoothstep(0.75, 0.92, v22Norm.y);
        float masonryWallCap = min(1.08, ${capLiteral} * 1.18);
        float effectiveCap = min(1.08, mix(masonryWallCap, ${floorCapLiteral}, assetUpFace) * mix(0.88, 1.14, clamp((v22BlockTone - 0.76) / 0.48, 0.0, 1.0)) + 0.12 * bevelWeight);
        float assetLuma = dot(assetCol, vec3(0.299, 0.587, 0.114));
        if (assetLuma > effectiveCap) {
          assetCol *= effectiveCap / max(assetLuma, 0.001);
        }
        if (dot(assetCol, vec3(0.299, 0.587, 0.114)) > 1.08) {
          assetCol *= 1.08 / max(dot(assetCol, vec3(0.299, 0.587, 0.114)), 0.001);
        }
        outgoingLight = assetCol;
      }
    `
      : `
      {
        vec3 assetCol = max(outgoingLight, vec3(0.0));
        // Lift minimum shadow/backside floor so dark asset surfaces never crush below ~0.16 tonemapped luma.
        vec3 baseTint = max(diffuseColor.rgb, vec3(0.14, 0.16, 0.18));
        vec3 shadowFloor = mix(vec3(0.0075, 0.0085, 0.0105), baseTint * 0.036, 0.45);
        assetCol = max(assetCol, shadowFloor);
        // Soft highlight shoulder + linear luma cap modulated gently by world-space stone wear
        // so even brightly sunlit horizontal slabs keep organic ASCII texture with zero shudder.
        assetCol = assetCol / (vec3(1.0) + assetCol * 0.55);
        float assetUpFace = smoothstep(0.75, 0.92, normalize(vV22WorldNormal).y);
        float capUpW = smoothstep(0.65, 0.90, normalize(vV22WorldNormal).y);
        float capWeatherN = v22StoneWeather(vV22WorldPos.xz + vec2(vV22WorldPos.y * 0.22, -vV22WorldPos.y * 0.17) * (1.0 - capUpW));
        float capWeatherMul = 1.0 + capWeatherN * 0.14 * mix(0.35, 1.0, capUpW);
        float effectiveCap = min(1.05, mix(${capLiteral}, ${floorCapLiteral}, assetUpFace) * capWeatherMul);
        float assetLuma = dot(assetCol, vec3(0.299, 0.587, 0.114));
        if (assetLuma > effectiveCap) {
          assetCol *= effectiveCap / max(assetLuma, 0.001);
        }
        outgoingLight = assetCol;
      }
    `;

    if (shader.fragmentShader.includes('#include <opaque_fragment>')) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `${tonalSnippet}\n#include <opaque_fragment>`,
      );
    } else {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <dithering_fragment>',
        `${tonalSnippet}\n#include <dithering_fragment>`,
      );
    }
  };
  mat.needsUpdate = true;
}
