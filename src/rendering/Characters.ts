import * as THREE from 'three';
import {
  V2_SURFACE_UNIFORMS,
  type CapeAnimUniformRefs,
  type CharMaterialKind,
} from './ProceduralNormals';
import type { CharGlyphMode } from './V2RenderConfig';

export type CharacterAssetId =
  | 'player_traveler'
  | 'npc_sibling'
  | 'npc_ferryman'
  | 'npc_lantern_keeper'
  | 'npc_herbalist'
  | 'npc_elder';

export type CapeFinishMode = 'velvet_smooth' | 'woven_knit' | 'ascii_cloth';

export interface SculptedCapeOptions {
  /** Horizontal subdivisions across the cloak width (default 14). */
  widthSegs?: number;
  /** Vertical subdivisions from collar to hem (default 12). */
  heightSegs?: number;
  /** Half-width pinned across upper shoulders/collar (default 0.21). */
  topHalfW?: number;
  /** Flared half-width along the lower hem (default 0.40). */
  botHalfW?: number;
  /** Hanging cloak length along -Y from collar y = 0 (default 1.04). */
  length?: number;
  /** Lower hem contour profile. */
  scallopStyle?: 'smooth' | 'tattered' | 'banner';
}

/**
 * Build a smooth curved 14x12 drapery cloak mesh pivoted at the upper shoulder collar (`y = 0`),
 * flaring gracefully toward a scalloped/tapered hem with 3 vertical drapery pleats and clean
 * `(u, v)` coordinates (`u` across width `0..1`, `v` from collar `0` to bottom hem `1`).
 * Allocated once in geometry caches (zero per-frame allocations).
 */
export function createSculptedDrapeCapeGeometry(
  opts: SculptedCapeOptions = {},
): THREE.BufferGeometry {
  const widthSegs = opts.widthSegs ?? 14;
  const heightSegs = opts.heightSegs ?? 12;
  const topHalfW = opts.topHalfW ?? 0.21;
  const botHalfW = opts.botHalfW ?? 0.40;
  const length = opts.length ?? 1.04;
  const scallopStyle = opts.scallopStyle ?? 'smooth';

  const cols = widthSegs + 1;
  const rows = heightSegs + 1;
  const positions = new Float32Array(cols * rows * 3);
  const uvs = new Float32Array(cols * rows * 2);
  const indices: number[] = [];

  let pIdx = 0;
  let uvIdx = 0;

  for (let iy = 0; iy <= heightSegs; iy++) {
    const v = iy / heightSegs; // 0 = pinned collar, 1 = bottom hem
    const halfW = topHalfW + (botHalfW - topHalfW) * Math.pow(v, 0.84);
    const hemBlend = Math.pow(v, 1.35);

    for (let ix = 0; ix <= widthSegs; ix++) {
      const u = ix / widthSegs; // 0..1 across cloak width
      const uC = u * 2.0 - 1.0; // -1..+1 centered

      let hemFactor = 1.0;
      if (scallopStyle === 'tattered') {
        hemFactor =
          1.0 +
          0.105 * Math.cos(uC * Math.PI * 3.0) -
          0.085 * Math.abs(Math.sin(uC * Math.PI * 4.5)) -
          0.045 * uC * uC;
      } else if (scallopStyle === 'banner') {
        hemFactor =
          1.0 -
          0.15 * (1.0 - Math.abs(uC)) * v +
          0.035 * Math.cos(uC * Math.PI * 3.0);
      } else {
        // Gentle 3-crest scalloped/tapered dark-fantasy hemline matching the 3 vertical pleats.
        hemFactor = 1.0 + 0.042 * Math.cos(uC * Math.PI * 3.0) - 0.062 * uC * uC;
      }

      const x = uC * halfW;
      const y = -v * length * (1.0 + (hemFactor - 1.0) * hemBlend);

      // Narrow shoulder-collar forward wrap near v=0, sweeping cleanly backward behind the back & heels.
      const shoulderWrap = 0.068 * uC * uC * (1.0 - v * 0.78);
      const backArch = -0.026 - 0.102 * Math.pow(v, 1.12);
      // Subtle static pleat seed (full fold depth + wind wave are driven analytically in the vertex shader).
      const basePleat = -Math.sin(u * Math.PI * 3.0) * 0.012 * v;
      const z = backArch + shoulderWrap + basePleat;

      positions[pIdx++] = x;
      positions[pIdx++] = y;
      positions[pIdx++] = z;

      uvs[uvIdx++] = u;
      uvs[uvIdx++] = v;
    }
  }

  // CCW winding facing -Z (outward from the character's back).
  for (let iy = 0; iy < heightSegs; iy++) {
    const row0 = iy * cols;
    const row1 = (iy + 1) * cols;
    for (let ix = 0; ix < widthSegs; ix++) {
      const a = row0 + ix;
      const b = row0 + ix + 1;
      const c = row1 + ix;
      const d = row1 + ix + 1;
      indices.push(a, b, c);
      indices.push(b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Build a deeply pleated, ragged-hem gothic surcoat / long-robe front apron (`12x10` subdivisions)
 * hanging from the waist belt (`y = 0`) down to mid-shin (`-length`), curving gracefully around
 * the front thighs/hips so gleaming metallic sabaton boots peek cleanly out beneath the dark cloth.
 */
export function createSculptedSurcoatFrontGeometry(
  length = 0.74,
  topHalfW = 0.165,
  botHalfW = 0.255,
): THREE.BufferGeometry {
  const widthSegs = 12;
  const heightSegs = 10;
  const cols = widthSegs + 1;
  const rows = heightSegs + 1;
  const positions = new Float32Array(cols * rows * 3);
  const uvs = new Float32Array(cols * rows * 2);
  const indices: number[] = [];

  let pi = 0;
  let ui = 0;
  for (let iy = 0; iy <= heightSegs; iy++) {
    const v = iy / heightSegs; // 0 = waist belt, 1 = ragged lower hem
    const flare = Math.pow(v, 0.85);
    const halfW = topHalfW + (botHalfW - topHalfW) * flare;
    const hemBlend = Math.pow(v, 1.35);

    for (let ix = 0; ix <= widthSegs; ix++) {
      const u = ix / widthSegs;
      const uC = u * 2.0 - 1.0; // -1..+1
      // Asymmetric ragged gothic hem matching tattered dark-fantasy robes.
      const hemFactor =
        1.0 +
        0.072 * Math.sin(uC * Math.PI * 2.5 + 0.55) -
        0.058 * Math.abs(Math.sin(uC * Math.PI * 4.0)) -
        0.035 * uC * uC;

      // Wrap smoothly around the front thighs (+Z center curving back toward the hips at +-X).
      const wrapAng = uC * 1.18;
      const rX = halfW * 1.05;
      const rZ = 0.118 + 0.088 * flare;
      const pleat = Math.sin(u * Math.PI * 5.0) * 0.024 * Math.pow(v, 0.72);

      const x = Math.sin(wrapAng) * (rX + pleat * 0.55);
      const y = -v * length * (1.0 + (hemFactor - 1.0) * hemBlend);
      const z = Math.cos(wrapAng) * rZ + pleat + 0.022 * (1.0 - v * 0.35);

      positions[pi++] = x;
      positions[pi++] = y;
      positions[pi++] = z;
      uvs[ui++] = u;
      uvs[ui++] = v;
    }
  }

  // Outward winding (+Z front face)
  for (let iy = 0; iy < heightSegs; iy++) {
    const r0 = iy * cols;
    const r1 = (iy + 1) * cols;
    for (let ix = 0; ix < widthSegs; ix++) {
      const a = r0 + ix;
      const b = r0 + ix + 1;
      const c = r1 + ix;
      const d = r1 + ix + 1;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Build a deeply pleated side-and-back wrap gothic coat skirt (`16x10` subdivisions)
 * pivoted at waist `y = 0`, designed for the `capeMat` vertex shader so the side and rear
 * tattered panels billow organically behind strides and dashes.
 */
export function createSculptedSurcoatBackWrapGeometry(
  length = 0.78,
): THREE.BufferGeometry {
  const widthSegs = 16;
  const heightSegs = 10;
  const cols = widthSegs + 1;
  const rows = heightSegs + 1;
  const positions = new Float32Array(cols * rows * 3);
  const uvs = new Float32Array(cols * rows * 2);
  const indices: number[] = [];

  let pi = 0;
  let ui = 0;
  // Sweeps from right-front hip (+0.92 rad) around the entire back (PI) to left-front hip (2*PI - 0.92 rad).
  const startAng = 0.92;
  const endAng = Math.PI * 2 - 0.92;

  for (let iy = 0; iy <= heightSegs; iy++) {
    const v = iy / heightSegs;
    const flare = Math.pow(v, 0.86);
    const hemBlend = Math.pow(v, 1.35);

    for (let ix = 0; ix <= widthSegs; ix++) {
      const u = ix / widthSegs;
      const uC = u * 2.0 - 1.0;
      const ang = startAng + (endAng - startAng) * u;
      const hemFactor =
        1.0 +
        0.075 * Math.cos(uC * Math.PI * 3.5) -
        0.062 * Math.abs(Math.sin(uC * Math.PI * 5.0));

      const rX = 0.168 + 0.118 * flare;
      const rZ = 0.145 + 0.125 * flare;
      const pleat = Math.sin(u * Math.PI * 7.0) * 0.022 * Math.pow(v, 0.75);

      const x = Math.sin(ang) * (rX + pleat);
      const y = -v * length * (1.0 + (hemFactor - 1.0) * hemBlend);
      const z = Math.cos(ang) * (rZ + pleat) - 0.035 * flare;

      positions[pi++] = x;
      positions[pi++] = y;
      positions[pi++] = z;
      uvs[ui++] = u;
      uvs[ui++] = v;
    }
  }

  for (let iy = 0; iy < heightSegs; iy++) {
    const r0 = iy * cols;
    const r1 = (iy + 1) * cols;
    for (let ix = 0; ix < widthSegs; ix++) {
      const a = r0 + ix;
      const b = r0 + ix + 1;
      const c = r1 + ix;
      const d = r1 + ix + 1;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export interface VelvetClothUniforms {
  uVelvetSheenColor: { value: THREE.Color };
  uVelvetRimSheen: { value: number };
  uWeaveStrength: { value: number };
  uCapeFoldDepth: { value: number };
  uMoveVel: { value: THREE.Vector2 };
  uTime: { value: number };
  uWindSpeed: { value: number };
}

/** Create a shared per-rig cloth uniform bank (allocated once per character, zero per-frame allocs). */
export function createVelvetClothUniforms(
  sheenColorHex = 0x4a4470,
  velvetRimSheen = 0.55,
  weaveStrength = 1.0,
  capeFoldDepth = 1.15,
): VelvetClothUniforms {
  return {
    uVelvetSheenColor: { value: new THREE.Color(sheenColorHex) },
    uVelvetRimSheen: { value: velvetRimSheen },
    uWeaveStrength: { value: weaveStrength },
    uCapeFoldDepth: { value: capeFoldDepth },
    uMoveVel: { value: new THREE.Vector2(0, 0) },
    uTime: V2_SURFACE_UNIFORMS.uTime,
    uWindSpeed: V2_SURFACE_UNIFORMS.uWindSpeed,
  };
}

/** Extract the lightweight `CapeAnimUniformRefs` view for `charMaskRT` silhouette syncing. */
export function toCapeAnimRefs(u: VelvetClothUniforms): CapeAnimUniformRefs {
  return {
    uTime: u.uTime,
    uMoveVel: u.uMoveVel,
    uWindSpeed: u.uWindSpeed,
    uCapeFoldDepth: u.uCapeFoldDepth,
  };
}

/**
 * Patch a character cloth or cape material with:
 * - Optional vertex-shader 3-pleat vertical drapery folds + velocity-reactive sway & wind ripples
 *   with analytical normal perturbation (`animateCape = true`, zero CPU loops, zero allocations).
 * - Rich view-space Fresnel velvet rim sheen (`pow(1 - abs(dot(N, V)), 2.2)`) + lower-hem grazing highlight.
 * - Procedural UV-space woven knit / chain-weave surface texture (`sin(uv.x * 70 + sin(uv.y * 35))`).
 * Tags `mat.userData.charMaterialKind = 'cloth'` for `charMaskRT` Green-channel separation.
 */
export function applyVelvetClothShader(
  mat: THREE.MeshPhongMaterial | THREE.MeshStandardMaterial,
  uniforms: VelvetClothUniforms,
  animateCape: boolean,
): void {
  mat.userData.charMaterialKind = 'cloth' satisfies CharMaterialKind;
  mat.side = THREE.DoubleSide;

  const prevCompile = mat.onBeforeCompile;
  const prevKey = mat.customProgramCacheKey;
  const tag = animateCape ? 'velvet-cape-v1' : 'velvet-hood-v1';
  mat.customProgramCacheKey = () => `${prevKey.call(mat)}|${tag}`;

  mat.onBeforeCompile = (shader, renderer) => {
    prevCompile.call(mat, shader, renderer);
    shader.uniforms.uVelvetSheenColor = uniforms.uVelvetSheenColor;
    shader.uniforms.uVelvetRimSheen = uniforms.uVelvetRimSheen;
    shader.uniforms.uWeaveStrength = uniforms.uWeaveStrength;
    shader.uniforms.uCapeFoldDepth = uniforms.uCapeFoldDepth;
    shader.uniforms.uCapeMoveVel = uniforms.uMoveVel;
    shader.uniforms.uCapeTime = uniforms.uTime;
    shader.uniforms.uCapeWindSpeed = uniforms.uWindSpeed;

    shader.vertexShader = shader.vertexShader.replace(
      '#include <common>',
      `#include <common>
      varying vec2 vClothUv;
      varying float vCapePleat;
      uniform float uCapeTime;
      uniform vec2 uCapeMoveVel;
      uniform float uCapeWindSpeed;
      uniform float uCapeFoldDepth;`,
    );

    if (animateCape) {
      shader.vertexShader = shader.vertexShader.replace(
        '#include <beginnormal_vertex>',
        `#include <beginnormal_vertex>
        {
          float cU = uv.x;
          float cV = uv.y;
          float cFlow = pow(clamp(cV, 0.0, 1.0), 1.55);
          float cFoldMask = smoothstep(0.03, 0.90, cV);
          float cTrail = clamp(uCapeMoveVel.x, 0.0, 2.2);
          float cWavePhase = uCapeTime * (2.6 + uCapeWindSpeed * 3.2 + cTrail * 4.5) - cV * 5.2 + cU * 3.4;
          float cWindAmp = (0.024 + uCapeWindSpeed * 0.045 + cTrail * 0.048) * cFlow;
          float cPleatPhase = cU * 3.14159265 * 3.0 + sin(uCapeTime * 1.4 + cV * 2.4) * 0.14 * cFlow;
          // Analytical pleat + ripple normal gradient so moonlight & torchlight carve deep ridges/valleys.
          float dPleatDu = -cos(cPleatPhase) * 3.14159265 * 3.0 * 0.068 * cFoldMask * uCapeFoldDepth;
          float dRippleDv = -cos(cWavePhase) * 5.2 * cWindAmp;
          objectNormal = normalize(objectNormal + vec3(-dPleatDu * 1.55, dRippleDv * 0.75, 0.0));
        }`,
      );

      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        {
          float cU = uv.x;
          float cV = uv.y;
          float cFlow = pow(clamp(cV, 0.0, 1.0), 1.55);
          float cFoldMask = smoothstep(0.03, 0.90, cV);
          float cTrail = clamp(uCapeMoveVel.x, 0.0, 2.2);
          float cSway = clamp(uCapeMoveVel.y, -1.6, 1.6);
          float cWavePhase = uCapeTime * (2.6 + uCapeWindSpeed * 3.2 + cTrail * 4.5) - cV * 5.2 + cU * 3.4;
          float cWindAmp = (0.024 + uCapeWindSpeed * 0.045 + cTrail * 0.048) * cFlow;
          float cRippleZ = sin(cWavePhase) * cWindAmp + cos(cWavePhase * 1.63 + cU * 6.28318) * cWindAmp * 0.35;
          float cRippleX = sin(cWavePhase * 0.82 + 1.1) * cWindAmp * 0.45;
          float cPleatWave = sin(cU * 3.14159265 * 3.0 + sin(uCapeTime * 1.4 + cV * 2.4) * 0.14 * cFlow);
          float cPleatZ = -cPleatWave * 0.068 * cFoldMask * uCapeFoldDepth;
          float cBackZ = -(cTrail * 0.24) * cFlow;
          float cBackY = (cTrail * 0.10) * cFlow * cFlow;
          float cTurnX = cSway * 0.18 * cFlow;
          transformed.x += cRippleX + cTurnX;
          transformed.y += cBackY;
          transformed.z += cPleatZ + cBackZ + cRippleZ;
          vClothUv = uv;
          vCapePleat = cPleatWave * cFoldMask;
        }`,
      );
    } else {
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vClothUv = uv;
        vCapePleat = 0.0;`,
      );
    }

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      `#include <common>
      varying vec2 vClothUv;
      varying float vCapePleat;
      uniform vec3 uVelvetSheenColor;
      uniform float uVelvetRimSheen;
      uniform float uWeaveStrength;`,
    );

    const isCapeLit = animateCape ? '1.0' : '0.0';
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <color_fragment>',
      `#include <color_fragment>
      {
        // Fine diagonal velvet twill / chain-weave surface texture that curves smoothly with 3D folds
        // without creating coarse polka-dot artifacts at 3/4 gameplay distance.
        float wWarp = sin(vClothUv.x * 110.0 + vClothUv.y * 55.0 + sin(vClothUv.y * 42.0) * 0.85);
        float wWeft = sin(vClothUv.y * 124.0 - vClothUv.x * 48.0);
        float wKnit = (wWarp * 0.60 + wWeft * 0.40) * 0.5 + 0.5;
        float wMod = mix(1.0, mix(0.91, 1.09, wKnit), clamp(uWeaveStrength, 0.0, 1.0));
        // Deep fold-valley chiaroscuro AO carves the 3 vertical pleats on sculpted capes.
        float pleatAo = mix(1.0, mix(0.62, 1.16, clamp(vCapePleat * 0.5 + 0.5, 0.0, 1.0)), ${isCapeLit});
        diffuseColor.rgb *= wMod * pleatAo;
      }`,
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      `{
        vec3 vN = normalize(normal);
        vec3 vV = normalize(vViewPosition);
        // View-space Fresnel velvet rim sheen along vertical fold crests and silhouette edges.
        float vFresnel = pow(1.0 - clamp(abs(dot(vN, vV)), 0.0, 1.0), 2.35);
        float wThread = sin(vClothUv.x * 110.0 + vClothUv.y * 55.0) * 0.5 + 0.5;
        float wSheenMod = mix(1.0, mix(0.93, 1.07, wThread), clamp(uWeaveStrength, 0.0, 1.0));
        float ridgeBoost = mix(1.0, mix(0.52, 1.42, clamp(vCapePleat * 0.5 + 0.5, 0.0, 1.0)), ${isCapeLit});
        float hemGraze = smoothstep(0.62, 1.0, vClothUv.y) * ${isCapeLit};
        vec3 velvetGlow = uVelvetSheenColor * (vFresnel * ridgeBoost * 0.62 + hemGraze * 0.20) * uVelvetRimSheen * wSheenMod;
        outgoingLight = outgoingLight * 0.88 + velvetGlow;
        float clLuma = dot(max(outgoingLight, vec3(0.0)), vec3(0.299, 0.587, 0.114));
        if (clLuma > 1.05) {
          outgoingLight *= 1.05 / max(clLuma, 0.0001);
        }
      }
      #include <opaque_fragment>`,
    );
  };
  mat.needsUpdate = true;
}

/**
 * Patch a character leather leg/arm/boot material with deep obsidian/charcoal leather (`#0e1015`),
 * tight horizontal ribbing (`sin(vUv.y * 64.0)`), and narrow grazing specular highlights.
 * Tags `mat.userData.charMaterialKind = 'leather'` for `charMaskRT` Blue-channel separation.
 */
export function applyRibbedLeatherShader(
  mat: THREE.MeshPhongMaterial | THREE.MeshStandardMaterial,
  rimBrightnessUniform?: { value: number },
): void {
  mat.userData.charMaterialKind = 'leather' satisfies CharMaterialKind;

  const prevCompile = mat.onBeforeCompile;
  const prevKey = mat.customProgramCacheKey;
  mat.customProgramCacheKey = () => `${prevKey.call(mat)}|ribbed-leather-v2`;

  mat.onBeforeCompile = (shader, renderer) => {
    prevCompile.call(mat, shader, renderer);
    shader.uniforms.uLeatherRimBright = rimBrightnessUniform ?? { value: 1.0 };

    shader.vertexShader = shader.vertexShader.replace(
      '#include <common>',
      `#include <common>
      varying vec2 vLeatherUv;`,
    );
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      vLeatherUv = uv;`,
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      `#include <common>
      varying vec2 vLeatherUv;
      uniform float uLeatherRimBright;`,
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <color_fragment>',
      `#include <color_fragment>
      {
        float ribWave = sin(vLeatherUv.y * 64.0);
        diffuseColor.rgb *= mix(0.68, 1.08, ribWave * 0.5 + 0.5);
      }`,
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      `{
        float ribWave = sin(vLeatherUv.y * 64.0);
        vec3 lNorm = normalize(normal + vec3(0.0, ribWave * 0.24, 0.0));
        vec3 lView = normalize(vViewPosition);
        // Tight, sharp grazing specular rim so obsidian leather stays deep #0e1015 with sleek edge gleam.
        float lFresnel = pow(1.0 - clamp(abs(dot(lNorm, lView)), 0.0, 1.0), 4.4);
        float ribCrest = smoothstep(-0.1, 0.92, ribWave);
        vec3 leatherSheen = vec3(0.20, 0.25, 0.34) * (lFresnel * (0.38 + 0.62 * ribCrest) + ribCrest * 0.018) * uLeatherRimBright;
        outgoingLight = outgoingLight * 0.44 + leatherSheen;
        float ltLuma = dot(max(outgoingLight, vec3(0.0)), vec3(0.299, 0.587, 0.114));
        if (ltLuma > 1.05) {
          outgoingLight *= 1.05 / max(ltLuma, 0.0001);
        }
      }
      #include <opaque_fragment>`,
    );
  };
  mat.needsUpdate = true;
}

// High-contrast palette tuned for luminance-to-ASCII glyph ramps
const PALETTE = {
  charcoal: 0x1c2026,
  deepSlate: 0x2b323c,
  midSlate: 0x4b5563,
  warmUmber: 0x5c4433,
  weatheredOchre: 0x9c7a4c,
  paleStone: 0xcbd2d9,
  warmIvory: 0xe6dfd3,
  brightHighlight: 0xf4f1ea,
  cloakWhite: 0xf0f4fa,
  lanternWarm: 0xff9900,
  staffWarm: 0xffb84d,
  herbGreen: 0x48b85a,
} as const;

type Vec3Tuple = readonly [number, number, number];

function createFlatMaterial(
  color: number,
  roughness = 0.85,
  charKind: CharMaterialKind = 'metal',
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color,
    roughness,
    metalness: charKind === 'metal' ? 0.25 : 0.05,
    flatShading: charKind === 'metal',
  });
  mat.userData.charMaterialKind = charKind;
  if (charKind === 'cloth') {
    const sheenCol = new THREE.Color(color).lerp(new THREE.Color(0x6c7296), 0.45);
    const u = createVelvetClothUniforms(sheenCol.getHex(), 0.46, 0.85, 1.0);
    applyVelvetClothShader(mat, u, false);
  } else if (charKind === 'leather') {
    applyRibbedLeatherShader(mat);
  }
  return mat;
}

function createEmissiveMaterial(color: number, emissive: number): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color,
    emissive,
    emissiveIntensity: 1.5,
    roughness: 0.4,
    metalness: 0.0,
    flatShading: true,
  });
  mat.userData.charMaterialKind = 'metal';
  return mat;
}

/**
 * Readable gunmetal armor surface. `MeshPhongMaterial` yields crisp pure-white
 * curved specular highlights against deep shadow without needing a PBR
 * `scene.environment` cubemap (which leaves high-metalness
 * `MeshStandardMaterial` flat black). A lowered `shininess` spreads the
 * highlight across several ASCII cells, and an injected Fresnel rim keeps the
 * silhouette's outer edge gleaming silver-white.
 */
export function createDarkSteelMaterial(): THREE.MeshPhongMaterial {
  const material = new THREE.MeshPhongMaterial({
    color: 0x445064,
    specular: 0xffffff,
    shininess: 24,
    flatShading: false,
  });
  material.userData.charMaterialKind = 'metal';
  addFresnelRim(material);
  return material;
}

/** Darker, softer inner cloak/tunic velvet fabric so metal reads sharply against cloth. */
export function createDarkClothMaterial(): THREE.MeshPhongMaterial {
  const material = new THREE.MeshPhongMaterial({
    color: 0x241f3d,
    specular: 0x4a4470,
    shininess: 14,
    flatShading: false,
    side: THREE.DoubleSide,
  });
  const clothUniforms = createVelvetClothUniforms(0x4a4470, 0.55, 1.0, 1.15);
  applyVelvetClothShader(material, clothUniforms, false);
  return material;
}

/**
 * Injects a clean Fresnel rim highlight into a Phong material's fragment shader
 * (`pow(1 - max(dot(normalize(vNormal), normalize(vViewPosition)), 0), 2.4)`),
 * so the outer edges of the head, shoulders, arms and striding legs always
 * gleam silver-white against dark grass, earth and water.
 */
function addFresnelRim(material: THREE.MeshPhongMaterial): void {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uRimColor = { value: new THREE.Color(0.55, 0.62, 0.75) };
    shader.fragmentShader = 'uniform vec3 uRimColor;\n' + shader.fragmentShader;
    shader.fragmentShader = shader.fragmentShader.replace(
      'vec3 totalEmissiveRadiance = emissive;',
      'vec3 totalEmissiveRadiance = emissive;\n'
        + 'totalEmissiveRadiance += pow(1.0 - max(dot(normalize(vNormal), normalize(vViewPosition)), 0.0), 2.4) * uRimColor;',
    );
  };
}

/** Self-lit warm glow (no specular) for the hip lantern. */
function createEmissivePhongMaterial(color: number, emissive: number): THREE.MeshPhongMaterial {
  return new THREE.MeshPhongMaterial({
    color,
    emissive,
    specular: 0x000000,
    shininess: 0,
    flatShading: false,
  });
}

/** Pivot groups exposed for per-limb procedural animation. */
export interface PlayerRig {
  hips: THREE.Group;
  torso: THREE.Group;
  head: THREE.Group;
  cape: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  leftKnee: THREE.Group;
  rightKnee: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  leftElbow: THREE.Group;
  rightElbow: THREE.Group;
  weaponSocket: THREE.Group;
}

function addPart(
  parent: THREE.Object3D,
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  position: Vec3Tuple = [0, 0, 0],
  rotation: Vec3Tuple = [0, 0, 0],
  isEmissive = false,
): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(position[0], position[1], position[2]);
  mesh.rotation.set(rotation[0], rotation[1], rotation[2]);
  if (isEmissive) {
    mesh.userData.isEmissive = true;
  }
  parent.add(mesh);
  return mesh;
}

/**
 * player_traveler
 * Height: ~1.90 | Sleek dark glossy articulated humanoid: armored cuirass,
 * hooded helm with a pointed ridge, broad pauldrons, a trailing back cape and a
 * warm emissive hip lantern (#FF9900). The root stores a typed `PlayerRig` on
 * `userData.rig` for per-limb animation.
 */
export function createPlayerTravelerModel(): THREE.Group {
  const root = new THREE.Group();
  root.name = 'player_traveler';

  const steelMat = createDarkSteelMaterial();
  const clothMat = createDarkClothMaterial();
  const lanternGlowMat = createEmissivePhongMaterial(PALETTE.lanternWarm, PALETTE.lanternWarm);

  // --- Hips (pelvis + belt + warm hip lantern), origin at y = 0.92 ---
  const hips = new THREE.Group();
  hips.position.set(0, 0.92, 0);
  addPart(hips, new THREE.CylinderGeometry(0.19, 0.22, 0.24, 10), steelMat, [0, 0.04, 0]);
  addPart(hips, new THREE.CylinderGeometry(0.22, 0.22, 0.1, 10), clothMat, [0, 0.17, 0]);

  const lantern = new THREE.Group();
  lantern.position.set(0.24, -0.05, 0.13);
  addPart(lantern, new THREE.CylinderGeometry(0.05, 0.07, 0.07, 8), steelMat, [0, 0.06, 0]);
  addPart(lantern, new THREE.CylinderGeometry(0.06, 0.05, 0.07, 8), steelMat, [0, -0.06, 0]);
  addPart(lantern, new THREE.DodecahedronGeometry(0.07, 0), lanternGlowMat, [0, 0, 0], [0, 0, 0], true);
  hips.add(lantern);
  root.add(hips);

  // --- Torso (sculpted V-tapered LatheGeometry cuirass + layered curved pauldrons), child of hips ---
  const torso = new THREE.Group();
  torso.position.set(0, 0.14, 0);
  const torsoLathePts = [
    new THREE.Vector2(0.13, 0.0),
    new THREE.Vector2(0.16, 0.14),
    new THREE.Vector2(0.21, 0.30),
    new THREE.Vector2(0.22, 0.38),
    new THREE.Vector2(0.14, 0.43),
  ];
  const torsoGeo = new THREE.LatheGeometry(torsoLathePts, 12);
  torsoGeo.scale(1.0, 1.0, 0.76);
  torsoGeo.computeVertexNormals();
  addPart(torso, torsoGeo, steelMat, [0, 0, 0]);
  const pauldronShape = new THREE.Shape();
  pauldronShape.moveTo(-0.11, 0.06);
  pauldronShape.lineTo(0.11, 0.08);
  pauldronShape.lineTo(0.14, -0.07);
  pauldronShape.lineTo(0.0, -0.11);
  pauldronShape.lineTo(-0.13, -0.06);
  pauldronShape.closePath();
  const pauldronGeo = new THREE.ExtrudeGeometry(pauldronShape, {
    depth: 0.13,
    bevelEnabled: true,
    bevelThickness: 0.025,
    bevelSize: 0.02,
    bevelSegments: 2,
  });
  pauldronGeo.translate(0, 0, -0.065);
  addPart(torso, pauldronGeo, steelMat, [-0.27, 0.39, 0.01], [0, 0, 0.24]);
  addPart(torso, pauldronGeo, steelMat, [0.27, 0.39, 0.01], [0, 0, -0.24]);
  hips.add(torso);

  // --- Head (sculpted narrow gothic draped hood cowl, zero spheres) ---
  const head = new THREE.Group();
  head.position.set(0, 0.44, 0);
  const cowlGeo = new THREE.LatheGeometry(
    [
      new THREE.Vector2(0.135, -0.02),
      new THREE.Vector2(0.155, 0.08),
      new THREE.Vector2(0.138, 0.20),
      new THREE.Vector2(0.078, 0.27),
      new THREE.Vector2(0.012, 0.30),
    ],
    10,
  );
  cowlGeo.scale(0.84, 1.0, 1.08);
  cowlGeo.computeVertexNormals();
  addPart(head, cowlGeo, clothMat, [0, 0.0, 0.0]);
  addPart(head, new THREE.ConeGeometry(0.11, 0.28, 7), clothMat, [0, 0.26, -0.10], [-0.42, 0, 0]);
  torso.add(head);

  // --- Cape (sculpted 14x12 curved drapery cloak hanging down the back) ---
  const cape = new THREE.Group();
  cape.position.set(0, 0.34, -0.14);
  const capeUniforms = createVelvetClothUniforms(0x4a4470, 0.55, 1.0, 1.15);
  const capeMat = new THREE.MeshPhongMaterial({
    color: 0x241f3d,
    specular: 0x4a4470,
    shininess: 14,
    flatShading: false,
    side: THREE.DoubleSide,
  });
  applyVelvetClothShader(capeMat, capeUniforms, true);
  const capeMesh = addPart(cape, createSculptedDrapeCapeGeometry(), capeMat, [0, 0, 0]);
  capeMesh.userData.capeAnimUniforms = toCapeAnimRefs(capeUniforms);
  torso.add(cape);

  // --- Legs (hip + knee pivots, deep obsidian ribbed leather) ---
  const leatherMat = new THREE.MeshPhongMaterial({
    color: 0x0e1015,
    specular: 0x2e3646,
    shininess: 96,
    flatShading: false,
  });
  applyRibbedLeatherShader(leatherMat);
  const leftLeg = buildLeg(-1, leatherMat, steelMat);
  const rightLeg = buildLeg(1, leatherMat, steelMat);
  hips.add(leftLeg.thigh);
  hips.add(rightLeg.thigh);

  // --- Arms (shoulder + elbow pivots, x = +-0.34) ---
  const leftArm = buildArm(-1, steelMat, clothMat);
  const rightArm = buildArm(1, steelMat, clothMat);
  torso.add(leftArm.upperArm);
  torso.add(rightArm.upperArm);

  // Sword socket at the right hand (child of the forearm so the blade follows
  // the wrist); the laid-flat blade is flipped to +Z (forward).
  const weaponSocket = new THREE.Group();
  weaponSocket.position.set(0.03, -0.31, 0.1);
  weaponSocket.rotation.x = Math.PI;
  rightArm.elbow.add(weaponSocket);

  const rig: PlayerRig = {
    hips,
    torso,
    head,
    cape,
    leftLeg: leftLeg.thigh,
    rightLeg: rightLeg.thigh,
    leftKnee: leftLeg.knee,
    rightKnee: rightLeg.knee,
    leftArm: leftArm.upperArm,
    rightArm: rightArm.upperArm,
    leftElbow: leftArm.elbow,
    rightElbow: rightArm.elbow,
    weaponSocket,
  };
  root.userData.rig = rig;

  return root;
}

interface LegParts {
  thigh: THREE.Group;
  knee: THREE.Group;
}

function createTaperedBootGeometry(scale = 1.0): THREE.BufferGeometry {
  const pts = [
    new THREE.Vector2(0.056 * scale, 0.0),
    new THREE.Vector2(0.062 * scale, 0.05 * scale),
    new THREE.Vector2(0.052 * scale, 0.14 * scale),
    new THREE.Vector2(0.048 * scale, 0.22 * scale),
  ];
  const geo = new THREE.LatheGeometry(pts, 10);
  // Stretch forward along +Z with a smooth almond toe taper (zero rectangular brick feet).
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    let z = pos.getZ(i);
    const lowT = Math.max(0, 1.0 - y / (0.14 * scale));
    if (z > 0) {
      z *= 1.0 + lowT * 1.45;
    }
    const toeNarrow = z > 0.03 * scale ? Math.max(0.45, 1.0 - (z / (0.18 * scale)) * 0.55) : 1.0;
    pos.setXYZ(i, x * toeNarrow, y, z);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

function buildLeg(side: number, leather: THREE.Material, steel: THREE.Material): LegParts {
  const thigh = new THREE.Group();
  thigh.position.set(side * 0.13, 0, 0);
  // Sculpted anatomical LatheGeometry thigh.
  const thighGeo = new THREE.LatheGeometry(
    [
      new THREE.Vector2(0.058, -0.42),
      new THREE.Vector2(0.078, -0.22),
      new THREE.Vector2(0.094, -0.07),
      new THREE.Vector2(0.078, 0.0),
    ],
    10,
  );
  addPart(thigh, thighGeo, leather, [0, 0, 0]);

  // Knee joint with teardrop poleyn + anatomical calf + tapered medieval boot (zero BoxGeometry feet).
  const knee = new THREE.Group();
  knee.position.set(0, -0.42, 0);
  const shinGeo = new THREE.LatheGeometry(
    [
      new THREE.Vector2(0.042, -0.42),
      new THREE.Vector2(0.072, -0.14),
      new THREE.Vector2(0.058, 0.0),
    ],
    10,
  );
  addPart(knee, shinGeo, leather, [0, 0, 0]);
  addPart(knee, new THREE.ConeGeometry(0.056, 0.11, 5), steel, [0, -0.01, 0.048], [0.22, 0, 0]);
  addPart(knee, createTaperedBootGeometry(0.95), steel, [0, -0.48, 0.01]);
  thigh.add(knee);

  return { thigh, knee };
}

interface ArmParts {
  upperArm: THREE.Group;
  elbow: THREE.Group;
}

function buildArm(side: number, steel: THREE.Material, cloth: THREE.Material): ArmParts {
  const upperArm = new THREE.Group();
  upperArm.position.set(side * 0.30, 0.39, 0);
  const bicepGeo = new THREE.LatheGeometry(
    [
      new THREE.Vector2(0.044, -0.29),
      new THREE.Vector2(0.062, -0.12),
      new THREE.Vector2(0.056, 0.0),
    ],
    10,
  );
  addPart(upperArm, bicepGeo, cloth, [0, 0, 0]);

  const elbow = new THREE.Group();
  elbow.position.set(0, -0.29, 0);
  const forearmGeo = new THREE.LatheGeometry(
    [
      new THREE.Vector2(0.036, -0.27),
      new THREE.Vector2(0.052, -0.09),
      new THREE.Vector2(0.045, 0.0),
    ],
    10,
  );
  addPart(elbow, forearmGeo, cloth, [0, 0, 0]);
  const vambraceGeo = new THREE.LatheGeometry(
    [
      new THREE.Vector2(0.042, -0.26),
      new THREE.Vector2(0.058, -0.10),
    ],
    10,
  );
  addPart(elbow, vambraceGeo, steel, [0, 0, 0]);
  const gauntletGeo = new THREE.LatheGeometry(
    [
      new THREE.Vector2(0.036, 0.02),
      new THREE.Vector2(0.046, -0.04),
      new THREE.Vector2(0.022, -0.09),
      new THREE.Vector2(0.005, -0.10),
    ],
    8,
  );
  addPart(elbow, gauntletGeo, steel, [0, -0.26, 0.02]);
  upperArm.add(elbow);

  return { upperArm, elbow };
}

/**
 * npc_sibling
 * Height: ~1.58 (staff to ~1.96) | Shorter cloak/scarf silhouette, tall staff with warm tip light.
 */
export function createSiblingModel(): THREE.Group {
  const root = new THREE.Group();
  root.name = 'npc_sibling';

  const darkMat = createFlatMaterial(PALETTE.charcoal, 0.65, 'leather');
  const cloakMat = createFlatMaterial(PALETTE.midSlate, 0.88, 'cloth');
  const scarfMat = createFlatMaterial(PALETTE.warmIvory, 0.85, 'cloth');
  const woodMat = createFlatMaterial(PALETTE.warmUmber, 0.80, 'metal');
  const staffGlowMat = createEmissiveMaterial(PALETTE.staffWarm, PALETTE.staffWarm);

  // Visible chunky legs & boots (shorter cloak exposes lower legs)
  const legGeo = new THREE.CylinderGeometry(0.085, 0.09, 0.56, 6);
  addPart(root, legGeo, darkMat, [-0.14, 0.28, 0]);
  addPart(root, legGeo, darkMat, [0.14, 0.28, 0]);

  // Short flared cloak stopping mid-thigh
  addPart(root, new THREE.CylinderGeometry(0.22, 0.42, 0.72, 8), cloakMat, [0, 0.84, 0]);

  // Arms (right arm extended forward to hold tall staff)
  addPart(root, new THREE.CylinderGeometry(0.08, 0.075, 0.48, 6), cloakMat, [-0.32, 0.94, 0.02], [0, 0, 0.22]);
  addPart(root, new THREE.CylinderGeometry(0.08, 0.075, 0.52, 6), cloakMat, [0.32, 0.96, 0.16], [0.65, 0, -0.18]);

  // Oversized wrapped scarf collar + trailing tail (ExtrudeGeometry)
  addPart(root, new THREE.CylinderGeometry(0.27, 0.3, 0.2, 8), scarfMat, [0, 1.22, 0.02]);

  const tailShape = new THREE.Shape();
  tailShape.moveTo(0, 0);
  tailShape.lineTo(0.22, 0);
  tailShape.lineTo(0.18, -0.58);
  tailShape.lineTo(-0.04, -0.52);
  tailShape.closePath();
  const tailGeo = new THREE.ExtrudeGeometry(tailShape, { depth: 0.12, bevelEnabled: false });
  addPart(root, tailGeo, scarfMat, [-0.18, 1.2, -0.22], [0.35, 0.18, -0.15]);

  // Head + windswept hair cap
  addPart(root, new THREE.DodecahedronGeometry(0.2, 0), darkMat, [0, 1.42, 0.03]);
  addPart(root, new THREE.SphereGeometry(0.22, 7, 5, 0, Math.PI * 2, 0, Math.PI * 0.62), cloakMat, [0, 1.44, 0], [-0.25, 0, 0]);

  // Tall staff on right side (+X, +Z) with glowing tip
  const staffGroup = new THREE.Group();
  staffGroup.position.set(0.42, 0, 0.28);
  addPart(staffGroup, new THREE.CylinderGeometry(0.065, 0.07, 1.82, 6), woodMat, [0, 0.91, 0]);
  // Chunky wooden cradle framing the glowing orb
  addPart(staffGroup, new THREE.BoxGeometry(0.26, 0.12, 0.14), woodMat, [0, 1.78, 0]);
  addPart(staffGroup, new THREE.DodecahedronGeometry(0.13, 0), staffGlowMat, [0, 1.94, 0], [0, 0, 0], true);
  root.add(staffGroup);

  return root;
}

/**
 * npc_ferryman
 * Height: ~1.88 (oar to ~2.18) | Wide-brimmed fisherman hat, heavy coat, holding an oar. No emissives.
 */
export function createFerrymanModel(): THREE.Group {
  const root = new THREE.Group();
  root.name = 'npc_ferryman';

  const darkMat = createFlatMaterial(PALETTE.charcoal, 0.65, 'leather');
  const coatMat = createFlatMaterial(PALETTE.deepSlate, 0.88, 'cloth');
  const oilskinMat = createFlatMaterial(PALETTE.weatheredOchre, 0.82, 'cloth');
  const paleMat = createFlatMaterial(PALETTE.paleStone, 0.78, 'metal');
  const woodMat = createFlatMaterial(PALETTE.warmUmber, 0.80, 'metal');

  // Heavy tapered sea boots in wide dock stance
  const bootGeo = createTaperedBootGeometry(1.25);
  addPart(root, bootGeo, darkMat, [-0.2, 0.0, 0.02]);
  addPart(root, bootGeo, darkMat, [0.2, 0.0, 0.02]);

  // Bulky heavy coat (boxy lower skirt + wide torso)
  const coatPoints = [
    new THREE.Vector2(0.48, 0.22),
    new THREE.Vector2(0.45, 0.8),
    new THREE.Vector2(0.42, 1.38),
    new THREE.Vector2(0.32, 1.5),
  ];
  addPart(root, new THREE.LatheGeometry(coatPoints, 8), coatMat);

  // High-contrast rain capelet / collar over shoulders
  addPart(root, new THREE.CylinderGeometry(0.28, 0.52, 0.34, 8), oilskinMat, [0, 1.34, 0]);

  // Chunky arms
  addPart(root, new THREE.CylinderGeometry(0.11, 0.1, 0.64, 6), coatMat, [-0.46, 1.0, 0.04], [0.1, 0, 0.16]);
  addPart(root, new THREE.CylinderGeometry(0.11, 0.1, 0.64, 6), coatMat, [0.46, 1.04, 0.18], [0.55, 0, -0.14]);

  // Shadowed head
  addPart(root, new THREE.DodecahedronGeometry(0.2, 0), darkMat, [0, 1.56, 0.04]);

  // Oversized wide-brimmed sou'wester / fisherman hat (solid thick LatheGeometry brim)
  const hatPoints = [
    new THREE.Vector2(0.52, 0.0),
    new THREE.Vector2(0.5, 0.12),
    new THREE.Vector2(0.26, 0.18),
    new THREE.Vector2(0.24, 0.36),
    new THREE.Vector2(0.14, 0.42),
    new THREE.Vector2(0.0, 0.42),
  ];
  addPart(root, new THREE.LatheGeometry(hatPoints, 9), paleMat, [0, 1.58, 0.02], [0.12, 0, 0]);

  // Heavy upright wooden oar held on right side (+X, +Z)
  const oarGroup = new THREE.Group();
  oarGroup.position.set(0.54, 0, 0.28);
  oarGroup.rotation.set(-0.08, 0, -0.05);
  addPart(oarGroup, new THREE.CylinderGeometry(0.065, 0.065, 1.54, 6), woodMat, [0, 0.77, 0]);
  // Wide paddle blade at top for unmistakable silhouette
  const bladeShape = new THREE.Shape();
  bladeShape.moveTo(-0.07, 0);
  bladeShape.lineTo(0.07, 0);
  bladeShape.lineTo(0.2, 0.56);
  bladeShape.lineTo(0.14, 0.72);
  bladeShape.lineTo(-0.14, 0.72);
  bladeShape.lineTo(-0.2, 0.56);
  bladeShape.closePath();
  const bladeGeo = new THREE.ExtrudeGeometry(bladeShape, { depth: 0.12, bevelEnabled: false });
  addPart(oarGroup, bladeGeo, paleMat, [0, 1.48, -0.06]);
  root.add(oarGroup);

  return root;
}

/**
 * npc_lantern_keeper
 * Height: ~1.92 (pole to ~2.36) | Tall coat, hooked pole with bright hanging lantern (#FF9900).
 */
export function createLanternKeeperModel(): THREE.Group {
  const root = new THREE.Group();
  root.name = 'npc_lantern_keeper';

  const darkMat = createFlatMaterial(PALETTE.charcoal, 0.65, 'leather');
  const coatMat = createFlatMaterial(PALETTE.deepSlate, 0.88, 'cloth');
  const trimMat = createFlatMaterial(PALETTE.paleStone, 0.78, 'cloth');
  const metalMat = createFlatMaterial(PALETTE.midSlate, 0.55, 'metal');
  const lanternGlowMat = createEmissiveMaterial(PALETTE.lanternWarm, PALETTE.lanternWarm);

  // Sculpted tapered leather boots at y = 0 (zero BoxGeometry feet)
  const bootGeo = createTaperedBootGeometry(1.15);
  addPart(root, bootGeo, darkMat, [-0.14, 0.0, 0.02]);
  addPart(root, bootGeo, darkMat, [0.14, 0.0, 0.02]);

  // Tall, narrow dramatic trench coat
  const coatPoints = [
    new THREE.Vector2(0.42, 0.12),
    new THREE.Vector2(0.32, 0.72),
    new THREE.Vector2(0.28, 1.18),
    new THREE.Vector2(0.36, 1.52),
    new THREE.Vector2(0.24, 1.6),
  ];
  addPart(root, new THREE.LatheGeometry(coatPoints, 8), coatMat);

  // High upturned coat collar
  addPart(root, new THREE.CylinderGeometry(0.28, 0.24, 0.26, 7), trimMat, [0, 1.56, -0.02]);

  // Arms (right arm raised to grip tall hooked pole)
  addPart(root, new THREE.CylinderGeometry(0.095, 0.085, 0.66, 6), coatMat, [-0.38, 1.12, 0.02], [0.06, 0, 0.12]);
  addPart(root, new THREE.CylinderGeometry(0.095, 0.085, 0.64, 6), coatMat, [0.38, 1.24, 0.18], [0.85, 0, -0.1]);

  // Head + tall keeper cap
  addPart(root, new THREE.SphereGeometry(0.18, 7, 6), darkMat, [0, 1.68, 0.04]);
  addPart(root, new THREE.CylinderGeometry(0.22, 0.2, 0.28, 8), darkMat, [0, 1.84, 0.02]);
  addPart(root, new THREE.BoxGeometry(0.32, 0.12, 0.24), trimMat, [0, 1.74, 0.14]);

  // Hooked pole held on right side (+X) extending forward (+Z)
  const poleGroup = new THREE.Group();
  poleGroup.position.set(0.44, 0, 0.24);
  // Main vertical shaft
  addPart(poleGroup, new THREE.CylinderGeometry(0.065, 0.07, 2.26, 6), metalMat, [0, 1.13, 0]);
  // Chunky upper hook arm jutting forward (+Z)
  addPart(poleGroup, new THREE.BoxGeometry(0.13, 0.13, 0.56), metalMat, [0, 2.26, 0.24]);
  // Downward hook tip
  addPart(poleGroup, new THREE.BoxGeometry(0.13, 0.22, 0.13), metalMat, [0, 2.12, 0.48]);

  // Large bright hanging lantern suspended from hook tip
  const lanternGroup = new THREE.Group();
  lanternGroup.position.set(0, 1.84, 0.48);
  addPart(lanternGroup, new THREE.ConeGeometry(0.18, 0.16, 6), darkMat, [0, 0.22, 0]);
  addPart(lanternGroup, new THREE.CylinderGeometry(0.15, 0.12, 0.12, 6), darkMat, [0, -0.2, 0]);
  addPart(lanternGroup, new THREE.DodecahedronGeometry(0.15, 0), lanternGlowMat, [0, 0.02, 0], [0, 0, 0], true);
  poleGroup.add(lanternGroup);

  root.add(poleGroup);

  return root;
}

/**
 * npc_herbalist
 * Height: ~1.62 | Hunched silhouette, woven backpack basket, wide hood, faint green herb accents.
 */
export function createHerbalistModel(): THREE.Group {
  const root = new THREE.Group();
  root.name = 'npc_herbalist';

  const darkMat = createFlatMaterial(PALETTE.charcoal, 0.65, 'leather');
  const robeMat = createFlatMaterial(PALETTE.deepSlate, 0.88, 'cloth');
  const hoodMat = createFlatMaterial(PALETTE.paleStone, 0.84, 'cloth');
  const basketMat = createFlatMaterial(PALETTE.weatheredOchre, 0.80, 'metal');
  const herbGlowMat = createEmissiveMaterial(PALETTE.herbGreen, PALETTE.herbGreen);

  // Grounded tapered boots & lower robe (zero BoxGeometry feet)
  const bootGeo = createTaperedBootGeometry(1.05);
  addPart(root, new THREE.CylinderGeometry(0.32, 0.44, 0.68, 8), robeMat, [0, 0.34, 0]);
  addPart(root, bootGeo, darkMat, [-0.15, 0.0, 0.08]);
  addPart(root, bootGeo, darkMat, [0.15, 0.0, 0.08]);

  // Hunched upper torso group pitched forward (+X rotation)
  const hunchGroup = new THREE.Group();
  hunchGroup.position.set(0, 0.66, 0.04);
  hunchGroup.rotation.set(0.38, 0, 0);

  // Rounded hunched back & shoulders
  addPart(hunchGroup, new THREE.DodecahedronGeometry(0.38, 0), robeMat, [0, 0.32, 0]);

  // Arms clasping forward
  const armGeo = new THREE.CylinderGeometry(0.095, 0.085, 0.52, 6);
  addPart(hunchGroup, armGeo, robeMat, [-0.34, 0.2, 0.18], [0.45, 0, 0.25]);
  addPart(hunchGroup, armGeo, robeMat, [0.34, 0.2, 0.18], [0.45, 0, -0.25]);

  // Wide flared hood pitched forward over shadowed face
  addPart(hunchGroup, new THREE.SphereGeometry(0.18, 7, 6), darkMat, [0, 0.62, 0.14]);
  addPart(hunchGroup, new THREE.ConeGeometry(0.38, 0.52, 7), hoodMat, [0, 0.66, 0.02], [-1.05, 0, 0]);
  addPart(hunchGroup, new THREE.CylinderGeometry(0.34, 0.38, 0.24, 7), hoodMat, [0, 0.58, 0.08], [0.25, 0, 0]);

  // Oversized woven backpack basket on the back (-Z)
  const basketGroup = new THREE.Group();
  basketGroup.position.set(0, 0.36, -0.42);
  basketGroup.rotation.set(-0.22, 0, 0);
  addPart(basketGroup, new THREE.CylinderGeometry(0.34, 0.24, 0.64, 8), basketMat, [0, 0, 0]);
  // Thick woven rim
  addPart(basketGroup, new THREE.CylinderGeometry(0.37, 0.35, 0.12, 8), darkMat, [0, 0.3, 0]);

  // Chunky glowing reed / herb stalks poking out of the basket
  addPart(basketGroup, new THREE.ConeGeometry(0.09, 0.42, 5), herbGlowMat, [-0.14, 0.48, -0.04], [-0.18, 0, 0.22], true);
  addPart(basketGroup, new THREE.ConeGeometry(0.1, 0.48, 5), herbGlowMat, [0.06, 0.52, 0.04], [0.12, 0, -0.14], true);
  addPart(basketGroup, new THREE.ConeGeometry(0.08, 0.36, 5), herbGlowMat, [0.18, 0.44, -0.08], [-0.2, 0, -0.28], true);

  hunchGroup.add(basketGroup);
  root.add(hunchGroup);

  return root;
}

/**
 * npc_elder
 * Height: ~1.68 | Draped shawl, slightly stooped posture, walking cane. No emissives.
 */
export function createElderModel(): THREE.Group {
  const root = new THREE.Group();
  root.name = 'npc_elder';

  const darkMat = createFlatMaterial(PALETTE.charcoal, 0.65, 'leather');
  const robeMat = createFlatMaterial(PALETTE.deepSlate, 0.88, 'cloth');
  const shawlMat = createFlatMaterial(PALETTE.brightHighlight, 0.85, 'cloth');
  const woodMat = createFlatMaterial(PALETTE.warmUmber, 0.80, 'metal');

  // Full grounded robe base reaching y = 0
  const robePoints = [
    new THREE.Vector2(0.44, 0.0),
    new THREE.Vector2(0.4, 0.45),
    new THREE.Vector2(0.32, 0.92),
    new THREE.Vector2(0.28, 1.15),
  ];
  addPart(root, new THREE.LatheGeometry(robePoints, 8), robeMat);

  // Slightly stooped upper body
  const upperGroup = new THREE.Group();
  upperGroup.position.set(0, 0.96, 0.02);
  upperGroup.rotation.set(0.24, 0, 0);

  // Broad draped shawl (high-value ivory/pale highlight for strong ASCII contrast)
  const shawlPoints = [
    new THREE.Vector2(0.46, -0.16),
    new THREE.Vector2(0.44, 0.14),
    new THREE.Vector2(0.36, 0.36),
    new THREE.Vector2(0.22, 0.44),
  ];
  addPart(upperGroup, new THREE.LatheGeometry(shawlPoints, 8), shawlMat);
  // Asymmetrical front drape fold
  addPart(upperGroup, new THREE.BoxGeometry(0.34, 0.48, 0.16), shawlMat, [-0.14, 0.04, 0.32], [0.1, 0.18, 0.08]);

  // Arms tucked under shawl / reaching for cane
  addPart(upperGroup, new THREE.CylinderGeometry(0.09, 0.08, 0.46, 6), robeMat, [-0.34, 0.06, 0.14], [0.35, 0, 0.18]);
  addPart(upperGroup, new THREE.CylinderGeometry(0.09, 0.08, 0.48, 6), robeMat, [0.34, 0.06, 0.2], [0.55, 0, -0.12]);

  // Bowed head with soft kerchief / bun
  addPart(upperGroup, new THREE.DodecahedronGeometry(0.19, 0), darkMat, [0, 0.54, 0.06]);
  addPart(upperGroup, new THREE.SphereGeometry(0.21, 7, 6), shawlMat, [0, 0.56, -0.02]);
  addPart(upperGroup, new THREE.DodecahedronGeometry(0.12, 0), shawlMat, [0, 0.54, -0.2]);

  root.add(upperGroup);

  // Chunky walking cane planted firmly at y = 0 on right side (+X, +Z)
  const caneGroup = new THREE.Group();
  caneGroup.position.set(0.38, 0, 0.34);
  addPart(caneGroup, new THREE.CylinderGeometry(0.065, 0.065, 1.04, 6), woodMat, [0, 0.52, 0]);
  // Curved crook handle (thick segments >= 0.12)
  addPart(caneGroup, new THREE.BoxGeometry(0.13, 0.13, 0.24), woodMat, [0, 1.06, -0.06]);
  addPart(caneGroup, new THREE.BoxGeometry(0.13, 0.18, 0.13), woodMat, [0, 0.96, -0.14]);
  root.add(caneGroup);

  return root;
}

export const CHARACTER_MODEL_FACTORIES: Record<CharacterAssetId, () => THREE.Group> = {
  player_traveler: createPlayerTravelerModel,
  npc_sibling: createSiblingModel,
  npc_ferryman: createFerrymanModel,
  npc_lantern_keeper: createLanternKeeperModel,
  npc_herbalist: createHerbalistModel,
  npc_elder: createElderModel,
};

// ============================================================================
// MODULAR CHARACTER BODY SCHEMA & 5 CURATED PRESETS (JSON-SERIALIZABLE)
// ============================================================================

export type BodyPresetId =
  | 'traveler_cloak'
  | 'heavy_sentinel'
  | 'ronin_duelist'
  | 'ashen_stalker'
  | 'pale_sovereign';

export type BodyHeadVariant = 'hood' | 'greathelm' | 'kasa_hat' | 'pointed_cowl' | 'crown';

export type BodyShoulderVariant =
  | 'none'
  | 'cloak_mantle'
  | 'broad_pauldrons'
  | 'sode_plates'
  | 'jagged_shawl';

export type BodyLowerVariant = 'tunic' | 'flowing_cape' | 'hakama_skirt' | 'split_robes';

export interface CharacterBodyConfig {
  presetId: BodyPresetId;
  head: BodyHeadVariant;
  shoulders: BodyShoulderVariant;
  lowerBody: BodyLowerVariant;
  /** Cape & cloth compositing finish (`velvet_smooth`, `woven_knit`, or `ascii_cloth`). */
  capeFinish: CapeFinishMode;
  /** Armor & weapon 2x ASCII glyph set (`forged_symbols` or `alphanumeric`). */
  armorGlyphMode: CharGlyphMode;
  /** Sculpted vertical drapery pleat depth (0.40–1.80). */
  capeFoldDepth: number;
  /** Velvet Fresnel rim & lower-hem sheen intensity (0.00–1.00). */
  velvetRimSheen: number;
  /** Overall character scale multiplier (0.75–1.50). */
  overallScale: number;
  /** Shoulder breadth multiplier (0.70–1.60). */
  shoulderWidth: number;
  /** Torso bulk / chest width multiplier (0.70–1.50). */
  torsoBulk: number;
  /** Arm & leg thickness multiplier (0.70–1.50). */
  limbThickness: number;
  /** Trailing cloak / cape / robe tail length multiplier (0.50–1.60). */
  cloakLength: number;
  /** Head & headwear scale multiplier (0.75–1.35). */
  headScale: number;
  /** Directional armor rim & metallic highlight brightness (0.50–1.40). */
  armorRimBrightness: number;
  /** Primary cloak / cloth / under-tunic hex color (#rrggbb). */
  primaryColor: string;
  /** Velvet rim & hem grazing sheen hex color (#rrggbb). */
  capeSheenColor: string;
  /** Secondary armor / helm / pauldron hex color (#rrggbb). */
  secondaryColor: string;
  /** Trim / sash / crest accent hex color (#rrggbb). */
  accentColor: string;
}

export const BODY_PRESET_ORDER: readonly BodyPresetId[] = [
  'traveler_cloak',
  'heavy_sentinel',
  'ronin_duelist',
  'ashen_stalker',
  'pale_sovereign',
];

export const BODY_PRESET_LABELS: Readonly<Record<BodyPresetId, string>> = {
  traveler_cloak: 'Traveler',
  heavy_sentinel: 'Sentinel',
  ronin_duelist: 'Ronin',
  ashen_stalker: 'Stalker',
  pale_sovereign: 'Sovereign',
};

export const CHARACTER_BODY_PRESETS: Readonly<Record<BodyPresetId, Readonly<CharacterBodyConfig>>> = {
  traveler_cloak: {
    presetId: 'traveler_cloak',
    head: 'hood',
    shoulders: 'cloak_mantle',
    lowerBody: 'flowing_cape',
    capeFinish: 'woven_knit',
    armorGlyphMode: 'forged_symbols',
    capeFoldDepth: 1.15,
    velvetRimSheen: 0.55,
    overallScale: 1.0,
    shoulderWidth: 1.0,
    torsoBulk: 1.0,
    limbThickness: 1.0,
    cloakLength: 1.12,
    headScale: 1.0,
    armorRimBrightness: 1.0,
    primaryColor: '#241f3d',
    capeSheenColor: '#4a4470',
    secondaryColor: '#d0dff2',
    accentColor: '#6c8aa8',
  },
  heavy_sentinel: {
    presetId: 'heavy_sentinel',
    head: 'greathelm',
    shoulders: 'broad_pauldrons',
    lowerBody: 'flowing_cape',
    capeFinish: 'woven_knit',
    armorGlyphMode: 'forged_symbols',
    capeFoldDepth: 1.30,
    velvetRimSheen: 0.48,
    overallScale: 1.18,
    shoulderWidth: 1.42,
    torsoBulk: 1.36,
    limbThickness: 1.32,
    cloakLength: 1.18,
    headScale: 1.08,
    armorRimBrightness: 1.18,
    primaryColor: '#1d2230',
    capeSheenColor: '#43536e',
    secondaryColor: '#a8bdd4',
    accentColor: '#66b8f0',
  },
  ronin_duelist: {
    presetId: 'ronin_duelist',
    head: 'kasa_hat',
    shoulders: 'sode_plates',
    lowerBody: 'hakama_skirt',
    capeFinish: 'woven_knit',
    armorGlyphMode: 'forged_symbols',
    capeFoldDepth: 1.05,
    velvetRimSheen: 0.58,
    overallScale: 1.02,
    shoulderWidth: 1.06,
    torsoBulk: 0.90,
    limbThickness: 0.92,
    cloakLength: 0.95,
    headScale: 1.04,
    armorRimBrightness: 1.05,
    primaryColor: '#251a24',
    capeSheenColor: '#6b3a44',
    secondaryColor: '#d0c2a8',
    accentColor: '#c94c3a',
  },
  ashen_stalker: {
    presetId: 'ashen_stalker',
    head: 'pointed_cowl',
    shoulders: 'jagged_shawl',
    lowerBody: 'tunic',
    capeFinish: 'velvet_smooth',
    armorGlyphMode: 'forged_symbols',
    capeFoldDepth: 0.95,
    velvetRimSheen: 0.52,
    overallScale: 0.96,
    shoulderWidth: 0.84,
    torsoBulk: 0.82,
    limbThickness: 0.82,
    cloakLength: 0.85,
    headScale: 1.02,
    armorRimBrightness: 0.92,
    primaryColor: '#1b2622',
    capeSheenColor: '#3f5e53',
    secondaryColor: '#98aba0',
    accentColor: '#6db588',
  },
  pale_sovereign: {
    presetId: 'pale_sovereign',
    head: 'crown',
    shoulders: 'cloak_mantle',
    lowerBody: 'split_robes',
    capeFinish: 'velvet_smooth',
    armorGlyphMode: 'forged_symbols',
    capeFoldDepth: 1.40,
    velvetRimSheen: 0.68,
    overallScale: 1.24,
    shoulderWidth: 1.14,
    torsoBulk: 0.96,
    limbThickness: 0.94,
    cloakLength: 1.42,
    headScale: 1.06,
    armorRimBrightness: 1.28,
    primaryColor: '#271e30',
    capeSheenColor: '#6e5c78',
    secondaryColor: '#e2dccb',
    accentColor: '#e6bc5c',
  },
};

export function cloneBodyConfig(cfg: Readonly<CharacterBodyConfig>): CharacterBodyConfig {
  return { ...cfg };
}