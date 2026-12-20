import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { FrameContext, IRenderLayer } from '../core/types';
import type { TerrainGrid } from '../core/TerrainGrid';
import { buildGnarledBlightTreeGeometry } from './Nature';
import { applyV2SurfacePatch, untrackV2Material, untrackV2Materials, V2_SURFACE_UNIFORMS } from './ProceduralNormals';
import { V2_RENDER_DEFAULTS, type V2RenderConfig } from './V2RenderConfig';

export type TreeKind = 'pine' | 'oak' | 'wilted' | 'willow' | 'cypress' | 'birch';

export interface TreeCell {
  x: number;
  y: number;
  char: string;
  r: number;
  g: number;
  b: number;
  swayWeight: number; // 0 for trunk/roots, 0.2..1.0 for canopy
}

export interface TreeAsset {
  kind: TreeKind;
  width: number;
  height: number;
  cells: TreeCell[];
  trunkRadius: number;
}

export interface TreePlacement {
  kind: TreeKind;
  worldX: number; // Center base X
  worldY: number; // Base Y (gameplay North-South = -worldZ)
  scale?: number;
  /** Seated vertical world elevation (defaults to 0 on flat terrains). */
  elevation?: number;
  /** Optional world-space trunk lean tilt in radians (e.g. Level 2 Deadwood Tunnel). */
  leanX?: number;
  leanZ?: number;
}

function buildTreeAsset(kind: TreeKind, rows: string[], trunkHeight: number): TreeAsset {
  const height = rows.length;
  const width = rows[0].length;
  const cells: TreeCell[] = [];

  for (let r = 0; r < height; r++) {
    const line = rows[r];
    const y = height - 1 - r;
    const heightNorm = y / Math.max(height - 1, 1);

    for (let x = 0; x < line.length; x++) {
      const char = line[x];
      if (char === ' ') continue;

      const isTrunk = y < trunkHeight;
      const distFromCenter = Math.abs(x - (width - 1) / 2) / (width / 2);

      const bodyShade = 0.58 + heightNorm * 0.5;
      const rim = Math.max(heightNorm * heightNorm, distFromCenter * 0.85);

      let cr: number;
      let cg: number;
      let cb: number;

      if (kind === 'wilted') {
        cr = 0.32 * bodyShade + rim * 0.18;
        cg = 0.34 * bodyShade + rim * 0.2;
        cb = 0.36 * bodyShade + rim * 0.24;
      } else if (isTrunk) {
        const barkShade = 0.55 + (1.0 - distFromCenter) * 0.35;
        cr = 0.44 * barkShade + rim * 0.12;
        cg = 0.18 * barkShade + rim * 0.06;
        cb = 0.1 * barkShade + rim * 0.03;
      } else if (kind === 'pine') {
        cr = 0.22 * bodyShade + rim * 0.28;
        cg = 0.32 * bodyShade + rim * 0.16;
        cb = 0.24 * bodyShade + rim * 0.1;
      } else {
        const isMoss = char === ':' || char === ',' || char === ';';
        cr = (isMoss ? 0.32 : 0.24) * bodyShade + rim * 0.3;
        cg = (isMoss ? 0.32 : 0.28) * bodyShade + rim * 0.14;
        cb = (isMoss ? 0.2 : 0.18) * bodyShade + rim * 0.08;
      }

      const swayWeight = isTrunk
        ? 0.0
        : Math.max(0.15, (y - trunkHeight + 1) / (height - trunkHeight));
      cells.push({ x, y, char, r: cr, g: cg, b: cb, swayWeight });
    }
  }

  return {
    kind,
    width,
    height,
    cells,
    trunkRadius: kind === 'oak' ? 0.95 : 0.65,
  };
}

export function createAncientPine(): TreeAsset {
  return buildTreeAsset(
    'pine',
    [
      '       ^       ',
      '      /^\\      ',
      '     /#*#\\     ',
      '    /##%##\\    ',
      '     /#@#\\     ',
      '   /##%*%##\\   ',
      '  /##%@#@%##\\  ',
      '    /##%##\\    ',
      '  /##%@*@%##\\  ',
      ' /##%@###@%##\\ ',
      '/##%@##%##@%##\\',
      '  /##%@#@%##\\  ',
      ' /##%@###@%##\\ ',
      '   ~~~|#|~~~   ',
      '      |#|      ',
      '      |#|      ',
      '     /|#|\\     ',
    ],
    4,
  );
}

export function createGnarledOak(): TreeAsset {
  return buildTreeAsset(
    'oak',
    [
      '     .~~~~~.     ',
      '   .~#%@%@%#~.   ',
      '  /#%@#####@%#\\  ',
      ' /#%@##*#*##@%#\\ ',
      '(#%@##%@#@%##@%#)',
      '(#%@#########%@#)',
      ' \\#%@##%@%##@%#/ ',
      '  \\:#%#####%#:/  ',
      '   :,~\\|#|/~,:   ',
      '    :  |#|  ,    ',
      '       |#|       ',
      '      /|#|\\      ',
      '     //|#|\\\\     ',
    ],
    5,
  );
}

export function createWiltedTree(): TreeAsset {
  return buildTreeAsset(
    'wilted',
    [
      '   \\       /   ',
      '    \\  |  /    ',
      '  \\  \\ | /  /  ',
      '   \\__\\|/__/   ',
      '     : | :     ',
      '   \\  \\|/  /   ',
      '    \\__|__/    ',
      '      ,|       ',
      '       |       ',
      '      /|\\      ',
      '     / | \\     ',
    ],
    4,
  );
}

// ============================================================================
// PERFORATED ORGANIC ALPHANUMERIC CANOPY VOLUMES (ZERO STICKER DECALS)
// ============================================================================

const CANOPY_VOLUME_VERTEX_SHADER = /* glsl */ `
  attribute vec2 aCanopyMeta;     // (heightNorm, shellNorm)
  attribute vec4 aCanopyInstMeta; // (treePhase, speciesDensity, 0.0, 0.0)

  uniform float uTime;
  uniform float uWindSpeed;

  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  varying vec3 vViewNormal;
  varying vec3 vViewDir;
  varying vec3 vTreeTint;
  varying float vHeightNorm;
  varying float vShellNorm;
  varying float vSpeciesDensity;

  void main() {
    vec3 instPos = position;
    vec3 instNorm = normal;
    #ifdef USE_INSTANCING
      vec4 worldP4 = modelMatrix * instanceMatrix * vec4(instPos, 1.0);
      vec3 worldN3 = normalize(mat3(modelMatrix) * (mat3(instanceMatrix) * instNorm));
      vec3 treeOrigin = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
      #ifdef USE_INSTANCING_COLOR
        vTreeTint = instanceColor;
      #else
        vTreeTint = vec3(1.0);
      #endif
    #else
      vec4 worldP4 = modelMatrix * vec4(instPos, 1.0);
      vec3 worldN3 = normalize(mat3(modelMatrix) * instNorm);
      vec3 treeOrigin = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
      vTreeTint = vec3(1.0);
    #endif

    // Gentle, dignified forest canopy breath on upper bough volumes (restrained sway, zero frantic wobble).
    float hNorm = clamp(aCanopyMeta.x, 0.0, 1.0);
    float shellN = clamp(aCanopyMeta.y, 0.0, 1.0);
    float swayW = (0.35 + 0.65 * hNorm) * (0.45 + 0.55 * shellN);
    float wSpd = max(0.14, uWindSpeed * 0.55);
    float phase = uTime * wSpd * 1.05 + aCanopyInstMeta.x + treeOrigin.x * 0.09 + treeOrigin.z * 0.07;
    float gust = sin(phase) + 0.24 * sin(phase * 1.62 + 0.9);
    worldP4.x += gust * 0.055 * swayW;
    worldP4.y -= abs(gust) * 0.008 * swayW;
    worldP4.z += cos(phase * 0.78 + 1.2) * 0.036 * swayW;

    vec4 mvPos = viewMatrix * worldP4;
    vWorldPos = worldP4.xyz;
    vWorldNormal = worldN3;
    vViewNormal = normalize(mat3(viewMatrix) * worldN3);
    // Exact view direction in both Orthographic (projectionMatrix[3][3] == 1) and Perspective cameras.
    vViewDir = projectionMatrix[3][3] > 0.5 ? vec3(0.0, 0.0, 1.0) : normalize(-mvPos.xyz);
    vHeightNorm = hNorm;
    vShellNorm = shellN;
    vSpeciesDensity = aCanopyInstMeta.y;

    gl_Position = projectionMatrix * mvPos;
  }
`;

const CANOPY_VOLUME_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  uniform vec3 uKeyLightDir;
  uniform vec3 uOverallLightColor;
  uniform vec3 uAmbientColor;
  uniform float uKeyLightIntensity;
  uniform vec3 uPlayerPos;
  uniform float uPlayerAuraRadius;
  uniform float uPlayerAuraIntensity;
  uniform float uSilverTreeContour;
  uniform vec3 uFoliageColor;

  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  varying vec3 vViewNormal;
  varying vec3 vViewDir;
  varying vec3 vTreeTint;
  varying float vHeightNorm;
  varying float vShellNorm;
  varying float vSpeciesDensity;

  const vec3 LUMA = vec3(0.299, 0.587, 0.114);

  // Cheap 3D value noise for organic perforated foliage silhouettes & dappled leaf pockets (zero textures).
  float hash31(vec3 p) {
    return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453123);
  }

  float noise3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float n000 = hash31(i + vec3(0.0, 0.0, 0.0));
    float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
    float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
    float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
    float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
    float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
    float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
    float n111 = hash31(i + vec3(1.0, 1.0, 1.0));
    float nx00 = mix(n000, n100, f.x);
    float nx10 = mix(n010, n110, f.x);
    float nx01 = mix(n001, n101, f.x);
    float nx11 = mix(n011, n111, f.x);
    float nxy0 = mix(nx00, nx10, f.y);
    float nxy1 = mix(nx01, nx11, f.y);
    return mix(nxy0, nxy1, f.z);
  }

  void main() {
    vec3 viewN = normalize(vViewNormal);
    if (!gl_FrontFacing) viewN = -viewN;
    vec3 viewD = normalize(vViewDir);
    float rim = 1.0 - clamp(abs(dot(viewN, viewD)), 0.0, 1.0);

    // 2-octave world-space 3D foliage noise for ragged, wind-swept perforated edges & dappled clusters.
    float nMacro = noise3(vWorldPos * 2.55);
    float nFine  = noise3(vWorldPos * 6.20 + vec3(13.7, -5.3, 9.1));
    float leafField = nMacro * 0.56 + nFine * 0.44;

    // Perforated organic edge discard strictly on the outer ~20% silhouette shell of leaf clusters
    // so canopies keep solid, lush cores and never dissolve away as camera angle or sway shifts.
    float outerRim = smoothstep(0.72, 0.96, rim);
    float outerShell = smoothstep(0.65, 1.0, vShellNorm);
    float outerEdge = outerRim * (0.55 + 0.45 * outerShell);
    float speciesBias = (1.0 - clamp(vSpeciesDensity, 0.65, 1.15)) * 0.08;
    float cutThresh = (0.56 + speciesBias) * outerEdge;
    if (outerEdge > 0.001 && leafField < cutThresh) discard;

    // Unified world-space dappled shading + true directional curvature matching worldRT solids.
    vec3 worldN = normalize(vWorldNormal);
    if (!gl_FrontFacing) worldN = -worldN;
    vec3 lightDir = normalize(uKeyLightDir);
    float nDotL = dot(worldN, lightDir);
    float direct = clamp(nDotL, 0.0, 1.0);
    float wrap = clamp(nDotL * 0.5 + 0.5, 0.0, 1.0);

    // Rich linear-space canopy base driven live by uFoliageColor & subtle per-tree tint.
    vec3 baseFoliage = max(uFoliageColor, vec3(0.004)) * vTreeTint;
    float keyStrength = clamp(uKeyLightIntensity / 2.6, 0.55, 1.55);
    vec3 ambFill = mix(uAmbientColor, vec3(0.14, 0.16, 0.16), 0.30);

    // Dappled leaf-cluster modulation (0.46x deep pockets -> 1.32x sunlit leaf crests)
    // layered with directional curvature so clusters span multiple alphanumeric ink glyphs.
    float dapple = mix(0.46, 1.32, smoothstep(0.18, 0.86, leafField));
    float crownLift = mix(0.78, 1.22, vHeightNorm);
    float cylShade = mix(0.28, 1.16, pow(wrap, 1.65)) + 0.72 * pow(direct, 1.35) * keyStrength;

    vec3 col = baseFoliage * (
      ambFill * (0.42 + 0.54 * pow(wrap, 1.45)) +
      uOverallLightColor * (0.76 * cylShade)
    ) * dapple * crownLift;

    // Sunlit / moonlit crest lift on upward windward leaf clusters.
    float crest = pow(direct, 1.7) * smoothstep(0.50, 0.90, leafField) * (0.4 + 0.6 * vHeightNorm);
    col += (baseFoliage * 0.55 + uOverallLightColor * 0.18) * crest * (0.38 + 0.32 * clamp(uSilverTreeContour, 0.0, 1.2));

    // Inner backfacing leaves seen through perforated gaps sit in deep cool shade.
    if (!gl_FrontFacing) {
      col *= 0.48;
    }

    // Subtle local player proximity lift when standing beneath low boughs.
    float distP = length(vWorldPos.xz - uPlayerPos.xz);
    float pAura = 1.0 - smoothstep(0.6, max(1.6, uPlayerAuraRadius + 0.8), distP);
    col += baseFoliage * (pAura * pAura * uPlayerAuraIntensity * 0.24);

    // Gentle interior floor preserving live uFoliageColor hue without forcing a green bias.
    float foliageBaseL = dot(baseFoliage, LUMA);
    float floorScale = clamp(foliageBaseL * 5.0, 0.28, 1.15);
    float minFloor = mix(0.024, 0.115, pow(wrap, 1.45) * (0.35 + 0.65 * nMacro)) * floorScale;
    float curLuma = dot(col, LUMA);
    if (curLuma < minFloor) {
      vec3 floorHue = max(baseFoliage + ambFill * 0.08, vec3(0.012));
      float hueL = max(dot(floorHue, LUMA), 0.001);
      col = mix(floorHue * (minFloor / hueL), col * (minFloor / max(curLuma, 0.001)), smoothstep(0.008, minFloor, curLuma));
    }

    // Clamp linear luma safely <= 1.05 before applying the designated black silhouette contour.
    float outL = dot(col, LUMA);
    if (outL > 1.05) {
      col *= 1.05 / max(outL, 0.0001);
    }

    // Designated Fresnel black outer contour matching trunks so foliage pops cleanly off sky & stone.
    float edgeBlackMask = smoothstep(0.68, 0.90, rim);
    col *= (1.0 - edgeBlackMask * 0.96);

    gl_FragColor = vec4(col, 1.0);
  }
`;

/**
 * Create the procedural bark material for live tree trunks:
 * - World/object-space vertical fluted bark furrows (`sin(angle * 11.0 + noise)`),
 * - Driven live by `uBarkColor` with subtle multiplicative per-tree luminance variation (0.82–1.15)
 *   so every tree uses natural dark-wood bark tones with zero hardcoded white/silver overrides,
 * - Restrained ridge contrast (`<= 1.12x`) + grounded wood floor + crisp Fresnel `#000000`
 *   edge contour so trunks read as rich sculpted bark instead of washed-out bright slabs.
 */
function createTrunkMaterial(barkColorUniform: { value: THREE.Color }): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: barkColorUniform.value.clone(),
    roughness: 0.90,
    metalness: 0.02,
    flatShading: false,
  });
  applyV2SurfacePatch(mat, {
    normalKind: 'bark',
    normalScale: 1.85,
    isCharacter: false,
    isTreeCanopy: false,
  });

  const prevCompile = mat.onBeforeCompile;
  const prevKey = mat.customProgramCacheKey;
  mat.customProgramCacheKey = () => `${prevKey.call(mat)}|v22-proc-bark-uniform-contour-v3`;
  mat.onBeforeCompile = (shader, renderer) => {
    prevCompile.call(mat, shader, renderer);
    shader.uniforms.uBarkColor = barkColorUniform;

    shader.vertexShader = shader.vertexShader.replace(
      '#include <common>',
      `#include <common>
      attribute vec4 aTrunkMeta; // (barkLuminanceMul, treeHash, speciesCode, 0.0)
      varying vec3 vTrunkLocalPos;
      varying vec3 vTrunkViewNormal;
      varying vec4 vTrunkMeta;`,
    );
    shader.vertexShader = shader.vertexShader.replace(
      '#include <beginnormal_vertex>',
      `#include <beginnormal_vertex>
      vec3 v22TrunkNormInst = objectNormal;
      #ifdef USE_INSTANCING
        v22TrunkNormInst = mat3( instanceMatrix ) * v22TrunkNormInst;
      #endif
      vTrunkViewNormal = normalize( normalMatrix * v22TrunkNormInst );`,
    );
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      vTrunkLocalPos = position;
      vTrunkMeta = aTrunkMeta;`,
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      `#include <common>
      uniform vec3 uBarkColor;
      varying vec3 vTrunkLocalPos;
      varying vec3 vTrunkViewNormal;
      varying vec4 vTrunkMeta;
      float v22BarkHash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }
      float v22BarkNoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(v22BarkHash(i), v22BarkHash(i + vec2(1.0, 0.0)), f.x),
          mix(v22BarkHash(i + vec2(0.0, 1.0)), v22BarkHash(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }`,
    );

    // Procedural sculpted dark-wood bark albedo driven live by uBarkColor * per-tree scalar (0.82..1.15).
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <color_fragment>',
      `#include <color_fragment>
      {
        float tAngle = atan(vTrunkLocalPos.z, vTrunkLocalPos.x);
        float tYNorm = clamp((vTrunkLocalPos.y + 0.22) / 5.75, 0.0, 1.0);
        float tSeed = vTrunkMeta.y * 17.3;
        float tNoise = v22BarkNoise(vec2(tAngle * 2.4 + tSeed, vV22WorldPos.y * 1.55 + tSeed * 0.5));
        float tFineNoise = v22BarkNoise(vec2(tAngle * 6.5 - tSeed, vV22WorldPos.y * 4.2));
        float tFbm = tNoise * 0.65 + tFineNoise * 0.35;

        float primaryFlute = sin(tAngle * 11.0 + tFbm * 2.5 + tSeed) * 0.5 + 0.5;
        float secondaryCrack = sin(tAngle * 23.0 - tFineNoise * 3.6 + vV22WorldPos.y * 2.1 + tSeed * 0.7) * 0.5 + 0.5;
        float knotBand = smoothstep(0.68, 0.90, v22BarkNoise(vec2(tAngle * 2.1 + tSeed * 0.4, vV22WorldPos.y * 2.7)));
        float ridgeProfile = clamp(
          pow(primaryFlute, 1.40) * 0.70 +
          pow(secondaryCrack, 1.75) * 0.22 +
          knotBand * 0.14,
          0.0,
          1.0
        );
        float barkLumMul = clamp(vTrunkMeta.x, 0.82, 1.15);
        vec3 baseWood = max(uBarkColor, vec3(0.004)) * barkLumMul;
        vec3 litWood = baseWood * mix(0.46, 1.12, ridgeProfile) * mix(0.86, 1.08, tYNorm);
        float rootMoss = smoothstep(0.14, 0.0, tYNorm) * (0.40 + 0.60 * tNoise);
        vec3 mossTint = mix(baseWood * vec3(0.75, 1.15, 0.68), vec3(0.036, 0.064, 0.030), 0.45);
        diffuseColor.rgb = mix(litWood, mossTint, clamp(rootMoss * 0.34, 0.0, 0.38));
      }`,
    );

    // Cylindrical curvature shading anchored to live uBarkColor + restrained ridge contrast (<= 1.12x)
    // + designated view-space Fresnel #000000 black edge contour.
    const trunkWrapSnippet = `
      {
        vec3 tWorldN = normalize(vV22WorldNormal);
        vec3 tLightDir = normalize(uKeyLightDir);
        float tNdotL = dot(tWorldN, tLightDir);
        float tDirect = clamp(tNdotL, 0.0, 1.0);
        float tWrap = clamp(tNdotL * 0.5 + 0.5, 0.0, 1.0);

        // Restrained vertical fluted bark ridge modulation (0.56x deep fissures -> 1.12x lit ridges).
        float tAngleO = atan(vTrunkLocalPos.z, vTrunkLocalPos.x);
        float tSeedO = vTrunkMeta.y * 17.3;
        float tNoiseO = v22BarkNoise(vec2(tAngleO * 2.4 + tSeedO, vV22WorldPos.y * 1.55 + tSeedO * 0.5));
        float tFineO = v22BarkNoise(vec2(tAngleO * 6.5 - tSeedO, vV22WorldPos.y * 4.2));
        float tFbmO = tNoiseO * 0.65 + tFineO * 0.35;
        float tFluteO = pow(sin(tAngleO * 11.0 + tFbmO * 2.5 + tSeedO) * 0.5 + 0.5, 1.40);
        float tCrackO = pow(sin(tAngleO * 23.0 - tFineO * 3.6 + vV22WorldPos.y * 2.1 + tSeedO * 0.7) * 0.5 + 0.5, 1.75);
        float tKnotO = smoothstep(0.68, 0.90, v22BarkNoise(vec2(tAngleO * 2.1 + tSeedO * 0.4, vV22WorldPos.y * 2.7)));
        float tRidgeO = clamp(tFluteO * 0.70 + tCrackO * 0.22 + tKnotO * 0.14, 0.0, 1.0);
        float tBarkContrast = mix(0.56, 1.12, tRidgeO);

        // Grounded cylindrical curvature: shadowed bark holds deep crevices while lit ridges read as rich wood.
        float tCylShade = mix(0.20, 0.96, pow(tWrap, 1.75)) + 0.48 * pow(tDirect, 1.50);
        vec3 tAmbFill = mix(uAmbientTintColor, vec3(0.09, 0.11, 0.13), 0.28);
        vec3 tCylBounce = diffuseColor.rgb * (
          tAmbFill * (0.24 + 0.38 * pow(tWrap, 1.55)) +
          uOverallLightColor * (0.58 * tCylShade)
        );
        vec3 tCol = (max(outgoingLight, vec3(0.0)) * 0.34 + tCylBounce * 0.80) * tBarkContrast;

        // Subtle wood-tinted ridge highlight on windward bark crests (never washes out into pale white).
        float tCrestLift = pow(tDirect, 2.0) * smoothstep(0.54, 0.96, tRidgeO);
        tCol += diffuseColor.rgb * (0.22 * tCrestLift) * (0.55 + 0.45 * uOverallLightColor);

        // Proportional interior wood floor preserving dark fissures and respecting live uBarkColor brightness.
        float uBarkL = dot(max(uBarkColor, vec3(0.004)), vec3(0.299, 0.587, 0.114));
        float tFloorScale = clamp(uBarkL * 4.5, 0.25, 1.25);
        float tMinLuma = mix(0.016, 0.072, pow(tWrap, 1.5) * (0.35 + 0.65 * tRidgeO)) * tFloorScale;
        float tCurLuma = dot(tCol, vec3(0.299, 0.587, 0.114));
        if (tCurLuma < tMinLuma) {
          vec3 tFloorHue = max(diffuseColor.rgb + tAmbFill * 0.04, vec3(0.010));
          float tHueL = max(dot(tFloorHue, vec3(0.299, 0.587, 0.114)), 0.001);
          tCol = mix(tFloorHue * (tMinLuma / tHueL), tCol * (tMinLuma / max(tCurLuma, 0.001)), smoothstep(0.005, tMinLuma, tCurLuma));
        }

        // Clamp safely <= 0.88 linear luma so trunks stay grounded bark framed by black contour.
        float tOutL = dot(tCol, vec3(0.299, 0.587, 0.114));
        if (tOutL > 0.88) {
          tCol *= 0.88 / max(tOutL, 0.001);
        }

        // Designated black silhouette contour right where the trunk/branches meet their outer edge.
        float tRim = 1.0 - clamp(abs(dot(normalize(vTrunkViewNormal), normalize(geometryViewDir))), 0.0, 1.0);
        float tEdgeBlackMask = smoothstep(0.64, 0.88, tRim);
        tCol *= (1.0 - tEdgeBlackMask);
        outgoingLight = tCol;
      }
    `;
    if (shader.fragmentShader.includes('#include <opaque_fragment>')) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `${trunkWrapSnippet}\n#include <opaque_fragment>`,
      );
    }
  };
  mat.needsUpdate = true;
  return mat;
}

/**
 * Build a single merged non-indexed BufferGeometry of sparse, ragged, irregular layered
 * canopy bough volumes perched organically around the upper fork branch tips (`TRUNK_BRANCH_TIPS`).
 * Covers strictly the top ~25-30% of tree height (`y = 4.25..6.15`), keeping ~70-75% pure
 * sculpted bark trunk and branches open for sightlines. Allocated ONCE -> 1 InstancedMesh draw call.
 */
function buildOrganicCanopyClusterGeometry(): THREE.BufferGeometry {
  const pieces: THREE.BufferGeometry[] = [];
  const tmpVec = new THREE.Vector3();

  // Layered irregular bough puffs perched directly on each of the 4 upper fork branch tips.
  const clusterSpecs: ReadonlyArray<{
    cx: number;
    cy: number;
    cz: number;
    rx: number;
    ry: number;
    rz: number;
    seed: number;
  }> = [
    // Fork 1 (lower-right gnarled limb tip: [1.08, 4.78, 0.44])
    { cx: 1.02, cy: 4.86, cz: 0.42, rx: 0.68, ry: 0.36, rz: 0.62, seed: 1.7 },
    { cx: 1.34, cy: 4.68, cz: 0.56, rx: 0.48, ry: 0.28, rz: 0.44, seed: 3.1 },
    // Fork 2 (mid-left sweeping bough tip: [-0.96, 5.18, 0.72])
    { cx: -0.92, cy: 5.24, cz: 0.68, rx: 0.66, ry: 0.35, rz: 0.60, seed: 5.3 },
    { cx: -1.22, cy: 5.04, cz: 0.86, rx: 0.46, ry: 0.27, rz: 0.46, seed: 7.9 },
    // Fork 3 (high rear gnarled fork tip: [0.14, 5.42, -1.04])
    { cx: 0.14, cy: 5.48, cz: -0.98, rx: 0.64, ry: 0.34, rz: 0.58, seed: 11.4 },
    { cx: 0.36, cy: 5.30, cz: -1.24, rx: 0.44, ry: 0.26, rz: 0.44, seed: 13.8 },
    // Apex leader crown ([-0.18, 5.72, -0.06])
    { cx: -0.14, cy: 5.78, cz: -0.04, rx: 0.72, ry: 0.38, rz: 0.68, seed: 17.2 },
    { cx: 0.24, cy: 5.58, cz: 0.14, rx: 0.52, ry: 0.30, rz: 0.48, seed: 19.6 },
    { cx: -0.34, cy: 5.96, cz: -0.18, rx: 0.46, ry: 0.28, rz: 0.42, seed: 23.1 },
  ];

  for (let sIdx = 0; sIdx < clusterSpecs.length; sIdx++) {
    const sp = clusterSpecs[sIdx];
    const raw = new THREE.IcosahedronGeometry(1.0, 1);
    const pos = raw.attributes.position as THREE.BufferAttribute;
    const shellMeta = new Float32Array(pos.count * 2);

    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vy = pos.getY(i);
      const vz = pos.getZ(i);

      // Deterministic multi-frequency jagged bough displacement so clusters never look like smooth ovals.
      const w1 = Math.sin(vx * 3.7 + sp.seed) * Math.cos(vz * 3.3 - sp.seed * 0.7);
      const w2 = Math.sin((vx + vz) * 5.2 + vy * 4.1 + sp.seed * 1.9);
      const radialWarp = 0.80 + 0.28 * (0.5 + 0.5 * w1) + 0.18 * (0.5 + 0.5 * w2);
      // Slight windswept flat underside / stepped shelf feel.
      const undersideFlatten = vy < 0 ? 0.74 : 1.04;

      const lx = sp.cx + vx * sp.rx * radialWarp;
      const ly = sp.cy + vy * sp.ry * radialWarp * undersideFlatten;
      const lz = sp.cz + vz * sp.rz * radialWarp;
      pos.setXYZ(i, lx, ly, lz);

      const heightNorm = Math.max(0, Math.min(1, (ly - 4.35) / 1.85));
      // Vertices further out radially or near underside tips carry higher shellNorm for feathery perforation.
      tmpVec.set(vx * radialWarp, vy * 0.65, vz * radialWarp);
      const shellNorm = Math.max(0, Math.min(1, (tmpVec.length() - 0.55) / 0.65));
      shellMeta[i * 2 + 0] = heightNorm;
      shellMeta[i * 2 + 1] = shellNorm;
    }

    pos.needsUpdate = true;
    raw.setAttribute('aCanopyMeta', new THREE.BufferAttribute(shellMeta, 2));
    // Compute smooth outward normals BEFORE toNonIndexed so curvature + Fresnel contour wrap seamlessly.
    raw.computeVertexNormals();
    const nonIdx = raw.index ? raw.toNonIndexed() : raw;
    if (nonIdx !== raw) raw.dispose();
    if (!nonIdx.attributes.uv) {
      const c = nonIdx.attributes.position.count;
      nonIdx.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(c * 2), 2));
    }
    pieces.push(nonIdx);
  }

  const merged = mergeGeometries(pieces, false);
  for (let i = 0; i < pieces.length; i++) pieces[i].dispose();
  if (!merged) {
    throw new Error('Failed to merge organic canopy cluster geometry');
  }
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Create the gnarled deadwood material for `wilted` blight trees:
 * uses `ProceduralNormals.ts` (`bark`), `vertexColors: true` for branch-fork crevice AO,
 * live `uBarkColor` uniform, procedural twisted bark grain, sparse pale-lichen &
 * warm-ember knot accents, and crisp Fresnel `#000000` outer silhouette contour.
 */
function createBlightDeadwoodMaterial(
  barkColorUniform: { value: THREE.Color },
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: barkColorUniform.value.clone(),
    roughness: 0.90,
    metalness: 0.03,
    flatShading: false,
    vertexColors: true,
  });
  applyV2SurfacePatch(mat, {
    normalKind: 'bark',
    normalScale: 1.75,
    isCharacter: false,
    isTreeCanopy: false,
  });

  const prevCompile = mat.onBeforeCompile;
  const prevKey = mat.customProgramCacheKey;
  mat.customProgramCacheKey = () => `${prevKey.call(mat)}|v22-blight-deadwood-uniform-contour-v4`;
  mat.onBeforeCompile = (shader, renderer) => {
    prevCompile.call(mat, shader, renderer);
    shader.uniforms.uBarkColor = barkColorUniform;

    shader.vertexShader = shader.vertexShader.replace(
      '#include <common>',
      `#include <common>
      varying vec3 vBlightViewNormal;`,
    );
    shader.vertexShader = shader.vertexShader.replace(
      '#include <beginnormal_vertex>',
      `#include <beginnormal_vertex>
      vBlightViewNormal = normalize( normalMatrix * objectNormal );`,
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      `#include <common>
      uniform vec3 uBarkColor;
      varying vec3 vBlightViewNormal;
      float v22BlightHash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }
      float v22BlightNoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(v22BlightHash(i), v22BlightHash(i + vec2(1.0, 0.0)), f.x),
          mix(v22BlightHash(i + vec2(0.0, 1.0)), v22BlightHash(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }`,
    );

    const blightSnippet = `
      {
        vec3 bWorldN = normalize(vV22WorldNormal);
        vec3 bLightDir = normalize(uKeyLightDir);
        float bDirect = clamp(dot(bWorldN, bLightDir), 0.0, 1.0);
        float bWrap = clamp(dot(bWorldN, bLightDir) * 0.5 + 0.5, 0.0, 1.0);
        float bCylShade = mix(0.22, 1.02, pow(bWrap, 1.75)) + 0.48 * pow(bDirect, 1.45);

        // Twisted deadwood bark furrows driven live by uBarkColor (modulated by baked vertex crevice AO).
        float bNoise = v22BlightNoise(vV22WorldPos.xz * 1.65 + vec2(vV22WorldPos.y * 0.85, -vV22WorldPos.y * 0.55));
        float bGrain = pow(sin((vV22WorldPos.x * 7.8 + vV22WorldPos.z * 7.8) + vV22WorldPos.y * 2.6 + bNoise * 4.5) * 0.5 + 0.5, 1.4);
        float bAo = clamp(dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114)) / max(dot(max(uBarkColor, vec3(0.004)), vec3(0.299, 0.587, 0.114)), 0.004), 0.35, 1.05);
        vec3 ashBase = max(uBarkColor, vec3(0.004)) * bAo * mix(0.48, 1.12, bGrain);
        vec3 ashAmb = mix(uAmbientTintColor, vec3(0.11, 0.13, 0.15), 0.32);
        vec3 barkCol = max(outgoingLight, vec3(0.0)) * 0.36
          + ashBase * (ashAmb * (0.28 + 0.42 * pow(bWrap, 1.5)) + uOverallLightColor * (0.58 * bCylShade));

        // Sparse pale-sage lichen flecks on upward branch shoulders & faint ember knots on upper deadwood.
        float patchN = v22BlightNoise(vV22WorldPos.xz * 2.8 + vec2(vV22WorldPos.y * 2.4, 3.1));
        float lichenMask = smoothstep(0.70, 0.86, patchN) * smoothstep(0.32, 0.72, bWorldN.y) * smoothstep(0.65, 2.2, vV22WorldPos.y);
        vec3 lichenCol = vec3(0.22, 0.28, 0.23) * (0.65 + 0.45 * bWrap);
        barkCol = mix(barkCol, lichenCol, lichenMask * 0.58);

        float emberN = v22BlightNoise(vV22WorldPos.xz * 4.4 - vec2(vV22WorldPos.y * 3.8, -7.2));
        float emberMask = smoothstep(0.84, 0.94, emberN) * smoothstep(1.35, 3.0, vV22WorldPos.y);
        barkCol += vec3(0.56, 0.22, 0.06) * emberMask * 0.48;

        // Proportional interior deadwood floor respecting live uBarkColor brightness.
        float bBarkL = dot(max(uBarkColor, vec3(0.004)), vec3(0.299, 0.587, 0.114));
        float bFloorScale = clamp(bBarkL * 4.5, 0.25, 1.25);
        float bMinFloor = mix(0.018, 0.076, pow(bWrap, 1.45) * (0.35 + 0.65 * bGrain)) * bFloorScale;
        float bCurL = dot(barkCol, vec3(0.299, 0.587, 0.114));
        if (bCurL < bMinFloor) {
          vec3 bFloorHue = max(ashBase + ashAmb * 0.05, vec3(0.010));
          float bHueL = max(dot(bFloorHue, vec3(0.299, 0.587, 0.114)), 0.001);
          barkCol = mix(bFloorHue * (bMinFloor / bHueL), barkCol * (bMinFloor / max(bCurL, 0.001)), smoothstep(0.005, bMinFloor, bCurL));
        }
        barkCol = barkCol / (vec3(1.0) + barkCol * 0.42);
        float barkLuma = dot(barkCol, vec3(0.299, 0.587, 0.114));
        if (barkLuma > 0.88) {
          barkCol *= 0.88 / max(barkLuma, 0.001);
        }

        // Designated black silhouette contour at gnarled deadwood outer edges.
        float bRim = 1.0 - clamp(abs(dot(normalize(vBlightViewNormal), normalize(geometryViewDir))), 0.0, 1.0);
        float bEdgeBlack = smoothstep(0.64, 0.88, bRim);
        barkCol *= (1.0 - bEdgeBlack);
        outgoingLight = barkCol;
      }
    `;
    if (shader.fragmentShader.includes('#include <opaque_fragment>')) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `${blightSnippet}\n#include <opaque_fragment>`,
      );
    }
  };
  mat.needsUpdate = true;
  return mat;
}

/**
 * Build a single merged non-indexed BufferGeometry for towering, majority-trunk trees:
 * - Thick flared root-buttress base (y = -0.22..0.75) + 3 ground-gripping root spurs,
 * - Tall organically tapered column rising to y = 5.55 (1.45x-1.65x scaled per species),
 * - 3 crooked angled upper fork branches extending out from the upper third (y = 3.4..5.5).
 * Allocated ONCE per ForestLayer -> 1 single InstancedMesh draw call.
 */
function buildMajorityTrunkGeometry(): THREE.BufferGeometry {
  const pieces: THREE.BufferGeometry[] = [];

  const pushPart = (raw: THREE.BufferGeometry, mat?: THREE.Matrix4): void => {
    // Compute smooth cylindrical vertex normals BEFORE converting to non-indexed so
    // directional curvature dot(N, L) and view-space Fresnel black contours wrap cleanly!
    raw.computeVertexNormals();
    const g = raw.index ? raw.toNonIndexed() : raw;
    if (g !== raw) raw.dispose();
    if (mat) g.applyMatrix4(mat);
    // Ensure consistent position/normal/uv attributes for clean mergeGeometries().
    if (!g.attributes.uv) {
      const count = g.attributes.position.count;
      g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(count * 2), 2));
    }
    pieces.push(g);
  };

  // 1. Tall flared column trunk (y = -0.22 -> y = 5.55) with subtle organic swell & taper.
  const mainLathe = new THREE.LatheGeometry(
    [
      new THREE.Vector2(0.60, -0.22),
      new THREE.Vector2(0.49, 0.14),
      new THREE.Vector2(0.36, 0.68),
      new THREE.Vector2(0.30, 1.55),
      new THREE.Vector2(0.26, 2.55),
      new THREE.Vector2(0.22, 3.55),
      new THREE.Vector2(0.16, 4.45),
      new THREE.Vector2(0.10, 5.15),
      new THREE.Vector2(0.055, 5.58),
    ],
    10,
  );
  // Subtle organic S-bend along the upper trunk so towers feel weathered rather than lathe-perfect.
  const mPos = mainLathe.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < mPos.count; i++) {
    const y = mPos.getY(i);
    const t = Math.max(0, (y + 0.22) / 5.8);
    mPos.setX(i, mPos.getX(i) + Math.sin(t * Math.PI * 1.15) * 0.10 * t);
    mPos.setZ(i, mPos.getZ(i) - Math.sin(t * Math.PI * 0.85) * 0.08 * t);
  }
  mPos.needsUpdate = true;
  pushPart(mainLathe);

  // Helper to orient a tapered limb segment from point A to point B.
  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vDir = new THREE.Vector3();
  const vMid = new THREE.Vector3();
  const vUp = new THREE.Vector3(0, 1, 0);
  const qSeg = new THREE.Quaternion();
  const mSeg = new THREE.Matrix4();
  const sOne = new THREE.Vector3(1, 1, 1);

  const addLimbSegment = (
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    rBase: number,
    rTip: number,
    radialSegs = 6,
  ): void => {
    vA.set(ax, ay, az);
    vB.set(bx, by, bz);
    vDir.subVectors(vB, vA);
    const len = vDir.length();
    if (len < 0.02) return;
    vMid.addVectors(vA, vB).multiplyScalar(0.5);
    qSeg.setFromUnitVectors(vUp, vDir.normalize());
    mSeg.compose(vMid, qSeg, sOne);
    const cyl = new THREE.CylinderGeometry(rTip, rBase, len, radialSegs, 1, false);
    pushPart(cyl, mSeg);
  };

  // 2. Three sculpted ground-gripping root buttress spurs flaring from the base.
  const rootAngles = [0.25, 2.32, 4.42];
  for (let r = 0; r < rootAngles.length; r++) {
    const a = rootAngles[r];
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    addLimbSegment(ca * 0.26, 0.72, sa * 0.26, ca * 0.78, -0.20, sa * 0.78, 0.21, 0.11, 5);
  }

  // 3. Three gnarled angled upper fork branches extending out from the upper third (y = 3.4..5.5).
  // Fork 1 (lower-right gnarled limb)
  addLimbSegment(0.08, 3.45, 0.02, 0.62, 4.18, 0.24, 0.16, 0.11, 6);
  addLimbSegment(0.62, 4.18, 0.24, 1.08, 4.78, 0.44, 0.11, 0.048, 5);
  // Fork 2 (mid-left sweeping bough)
  addLimbSegment(-0.04, 3.92, 0.05, -0.54, 4.58, 0.40, 0.145, 0.095, 6);
  addLimbSegment(-0.54, 4.58, 0.40, -0.96, 5.18, 0.72, 0.095, 0.044, 5);
  // Fork 3 (high rear gnarled fork)
  addLimbSegment(0.02, 4.32, -0.06, 0.09, 4.92, -0.58, 0.125, 0.08, 6);
  addLimbSegment(0.09, 4.92, -0.58, 0.14, 5.42, -1.04, 0.08, 0.04, 5);
  // Apex crooked leader twig
  addLimbSegment(0.0, 5.08, -0.02, -0.18, 5.72, -0.06, 0.09, 0.036, 5);

  const merged = mergeGeometries(pieces, false);
  for (let i = 0; i < pieces.length; i++) pieces[i].dispose();
  if (!merged) {
    throw new Error('Failed to merge majority-trunk tree geometry');
  }
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Sculpted majority-trunk forest layer:
 * - `object3D` (in `worldScene` / `worldRT`): towering fluted-bark trunks with smooth cylindrical
 *   normals, Fresnel `#000000` black edge contours, flared root buttresses & gnarled upper fork
 *   branches (`castShadow = true`), plus tall crooked deadwood blight trees.
 * - `canopyObject3D` (in `canopyScene` / `canopyRT`): single instanced draw call of sparse, ragged,
 *   alpha-perforated 3D foliage bough volumes perched strictly on the upper 25–30% fork branches
 *   and quantized through the world's `1:2` alphanumeric ink ramp (` .:-rczsvpqdb8BQM#W@`).
 */
export class ForestLayer implements IRenderLayer {
  public readonly object3D = new THREE.Group();
  public readonly canopyObject3D = new THREE.Group();

  private readonly trunkGeo: THREE.BufferGeometry;
  private readonly skirtGeo: THREE.ConeGeometry;
  private readonly canopyClusterGeo: THREE.BufferGeometry;
  private readonly trunkMat: THREE.MeshStandardMaterial;
  private readonly skirtMat: THREE.MeshStandardMaterial;
  private readonly blightMat: THREE.MeshStandardMaterial;
  private readonly canopyMaterial: THREE.ShaderMaterial;
  private readonly uBarkColor = { value: new THREE.Color('#28231f') };
  private readonly uFoliageColor = { value: new THREE.Color('#2c5c3e') };

  private blightMesh: THREE.Mesh | null = null;
  private blightGeo: THREE.BufferGeometry | null = null;
  private trunkInstanced: THREE.InstancedMesh | null = null;
  private skirtInstanced: THREE.InstancedMesh | null = null;
  private canopyInstanced: THREE.InstancedMesh | null = null;
  private colliders: Array<{ x: number; y: number; radius: number }> = [];

  constructor(
    placements: TreePlacement[],
    config: Readonly<V2RenderConfig> = V2_RENDER_DEFAULTS,
  ) {
    this.object3D.userData.isWorldReflection = true;

    // Towering majority-trunk column with flared root buttresses & 3 gnarled upper fork branches.
    this.trunkGeo = buildMajorityTrunkGeometry();

    this.skirtGeo = new THREE.ConeGeometry(0.84, 0.22, 9);
    this.skirtGeo.translate(0, 0.07, 0);

    // Sparse, ragged, irregular layered 3D bough volumes perched around the upper fork branch tips.
    this.canopyClusterGeo = buildOrganicCanopyClusterGeometry();

    this.trunkMat = createTrunkMaterial(this.uBarkColor);

    this.skirtMat = new THREE.MeshStandardMaterial({
      color: 0x1e261c,
      roughness: 0.96,
      metalness: 0.0,
      flatShading: true,
    });

    this.blightMat = createBlightDeadwoodMaterial(this.uBarkColor);

    const elevRad = THREE.MathUtils.degToRad(config.keyLightElevation);
    const azimRad = THREE.MathUtils.degToRad(config.keyLightAzimuth);
    const keyDir = new THREE.Vector3(
      Math.cos(elevRad) * Math.sin(azimRad),
      Math.sin(elevRad),
      Math.cos(elevRad) * Math.cos(azimRad),
    ).normalize();

    this.canopyMaterial = new THREE.ShaderMaterial({
      vertexShader: CANOPY_VOLUME_VERTEX_SHADER,
      fragmentShader: CANOPY_VOLUME_FRAGMENT_SHADER,
      uniforms: {
        uTime: { value: 0 },
        uWindSpeed: { value: config.windSpeed },
        uKeyLightDir: { value: keyDir },
        uOverallLightColor: { value: new THREE.Color(config.overallLightColor) },
        uAmbientColor: V2_SURFACE_UNIFORMS.uAmbientTintColor,
        uKeyLightIntensity: { value: config.keyLightIntensity },
        uPlayerPos: { value: new THREE.Vector3(0, 0, 0) },
        uPlayerAuraRadius: { value: config.playerAuraRadius },
        uPlayerAuraIntensity: { value: config.playerAuraIntensity },
        uSilverTreeContour: { value: config.silverTreeContour },
        uFoliageColor: this.uFoliageColor,
      },
      side: THREE.DoubleSide,
      transparent: false,
      depthTest: true,
      depthWrite: true,
    });

    this.build(placements);
  }

  /** Rebuild the forest trunks and instanced perforated organic canopy clusters. */
  public rebuild(placements: TreePlacement[]): void {
    this.disposeDynamicResources();
    this.object3D.clear();
    this.canopyObject3D.clear();
    this.colliders = [];
    this.build(placements);
  }

  public getColliders(): Array<{ x: number; y: number; radius: number }> {
    return this.colliders;
  }

  public setConfig(config: Readonly<V2RenderConfig>): void {
    this.canopyMaterial.uniforms.uWindSpeed.value = config.windSpeed;
    this.canopyMaterial.uniforms.uKeyLightIntensity.value = config.keyLightIntensity;
    this.canopyMaterial.uniforms.uPlayerAuraRadius.value = config.playerAuraRadius;
    this.canopyMaterial.uniforms.uPlayerAuraIntensity.value = config.playerAuraIntensity;
    this.canopyMaterial.uniforms.uSilverTreeContour.value = config.silverTreeContour;
  }

  public setLightingColors(overall: THREE.Color, ambient?: THREE.Color): void {
    (this.canopyMaterial.uniforms.uOverallLightColor.value as THREE.Color).copy(overall);
    if (ambient) {
      (this.canopyMaterial.uniforms.uAmbientColor.value as THREE.Color).copy(ambient);
    }
  }

  public setKeyLightDir(dir: THREE.Vector3): void {
    (this.canopyMaterial.uniforms.uKeyLightDir.value as THREE.Vector3).copy(dir).normalize();
  }

  /** Live-update Tree Bark / Trunk and Tree Foliage / Canopy colours (Palette Studio). */
  public setTreeColors(barkHex: string, foliageHex: string): void {
    this.uBarkColor.value.set(barkHex);
    this.uFoliageColor.value.set(foliageHex);
    this.trunkMat.color.copy(this.uBarkColor.value);
    this.blightMat.color.copy(this.uBarkColor.value);
    this.skirtMat.color
      .copy(this.uBarkColor.value)
      .lerp(this.uFoliageColor.value, 0.35)
      .multiplyScalar(0.55);
  }

  public update(ctx: FrameContext): void {
    this.canopyMaterial.uniforms.uTime.value = ctx.elapsed;
    (this.canopyMaterial.uniforms.uPlayerPos.value as THREE.Vector3).set(
      ctx.playerPos.x,
      0,
      -ctx.playerPos.y,
    );
  }

  public dispose(): void {
    untrackV2Materials(this.object3D);
    untrackV2Material(this.trunkMat);
    untrackV2Material(this.blightMat);
    this.disposeDynamicResources();
    this.object3D.clear();
    this.canopyObject3D.clear();
    this.trunkGeo.dispose();
    this.skirtGeo.dispose();
    this.canopyClusterGeo.dispose();
    this.trunkMat.dispose();
    this.skirtMat.dispose();
    this.blightMat.dispose();
    this.canopyMaterial.dispose();
  }

  private disposeDynamicResources(): void {
    if (this.blightMesh) {
      this.object3D.remove(this.blightMesh);
      this.blightMesh = null;
    }
    if (this.blightGeo) {
      this.blightGeo.dispose();
      this.blightGeo = null;
    }
    this.trunkInstanced?.dispose();
    this.trunkInstanced = null;
    this.skirtInstanced?.dispose();
    this.skirtInstanced = null;
    this.canopyInstanced?.dispose();
    this.canopyInstanced = null;
  }

  private build(placements: TreePlacement[]): void {
    // Collect per-tree transforms (2 instanced worldRT draw calls + 1 instanced canopyRT draw call).
    const spireTrees: Array<{
      x: number;
      y: number;
      z: number;
      sx: number;
      sy: number;
      sz: number;
      canopySx: number;
      canopySy: number;
      canopySz: number;
      rotY: number;
      leanX: number;
      leanZ: number;
      kind: TreeKind;
      hash: number;
      barkLum: number;
      density: number;
      tintR: number;
      tintG: number;
      tintB: number;
    }> = [];

    // Deterministic per-tree hue, saturation & lightness variation (±15% brightness;
    // cool blue-spruce vs warm mossy-olive vs muted russet/golden-sage accents tuned to act palette).
    const computeFoliageTint = (
      kind: TreeKind,
      h1: number,
      h2: number,
      h3: number,
    ): readonly [number, number, number] => {
      const bright = 0.85 + h3 * 0.30; // ±15% lightness variance
      let tr: number;
      let tg: number;
      let tb: number;
      if (kind === 'pine') {
        if (h1 < 0.42) {
          tr = 0.85 + h2 * 0.08;
          tg = 0.98 + h2 * 0.06;
          tb = 1.14 + h2 * 0.08;
        } else if (h1 < 0.78) {
          tr = 0.94 + h2 * 0.08;
          tg = 1.03 + h2 * 0.05;
          tb = 0.95 + h2 * 0.08;
        } else {
          tr = 1.10 + h2 * 0.06;
          tg = 1.04 + h2 * 0.05;
          tb = 0.84 + h2 * 0.06;
        }
      } else if (kind === 'cypress') {
        if (h1 < 0.50) {
          tr = 0.84 + h2 * 0.08;
          tg = 0.97 + h2 * 0.06;
          tb = 1.13 + h2 * 0.07;
        } else if (h1 < 0.82) {
          tr = 0.95 + h2 * 0.07;
          tg = 1.02 + h2 * 0.05;
          tb = 1.02 + h2 * 0.06;
        } else {
          tr = 1.10 + h2 * 0.06;
          tg = 1.03 + h2 * 0.05;
          tb = 0.85 + h2 * 0.05;
        }
      } else if (kind === 'oak') {
        if (h1 < 0.45) {
          tr = 1.10 + h2 * 0.08;
          tg = 1.05 + h2 * 0.05;
          tb = 0.84 + h2 * 0.06;
        } else if (h1 < 0.76) {
          tr = 1.18 + h2 * 0.07;
          tg = 0.98 + h2 * 0.06;
          tb = 0.78 + h2 * 0.06;
        } else {
          tr = 0.93 + h2 * 0.07;
          tg = 1.05 + h2 * 0.05;
          tb = 0.91 + h2 * 0.07;
        }
      } else if (kind === 'willow') {
        if (h1 < 0.45) {
          tr = 1.01 + h2 * 0.07;
          tg = 1.07 + h2 * 0.05;
          tb = 0.89 + h2 * 0.06;
        } else if (h1 < 0.78) {
          tr = 0.89 + h2 * 0.07;
          tg = 1.04 + h2 * 0.05;
          tb = 1.08 + h2 * 0.07;
        } else {
          tr = 1.12 + h2 * 0.06;
          tg = 1.08 + h2 * 0.04;
          tb = 0.85 + h2 * 0.06;
        }
      } else {
        if (h1 < 0.50) {
          tr = 1.12 + h2 * 0.07;
          tg = 1.14 + h2 * 0.06;
          tb = 0.90 + h2 * 0.06;
        } else if (h1 < 0.82) {
          tr = 1.04 + h2 * 0.06;
          tg = 1.12 + h2 * 0.05;
          tb = 1.04 + h2 * 0.06;
        } else {
          tr = 1.18 + h2 * 0.06;
          tg = 1.07 + h2 * 0.05;
          tb = 0.82 + h2 * 0.05;
        }
      }
      return [tr * bright, tg * bright, tb * bright];
    };

    const blightPieces: THREE.BufferGeometry[] = [];
    const blightMat4 = new THREE.Matrix4();
    const blightPos = new THREE.Vector3();
    const blightQuat = new THREE.Quaternion();
    const blightEuler = new THREE.Euler();
    const blightScale = new THREE.Vector3();

    for (let tIdx = 0; tIdx < placements.length; tIdx++) {
      const p = placements[tIdx];
      const scale = p.scale ?? 1.0;
      const baseY = p.elevation ?? 0;

      // Deterministic per-tree hashes so every tree has distinct tint, lean, and asymmetric proportions.
      const h1 = Math.abs(Math.sin(p.worldX * 12.9898 + p.worldY * 78.233 + tIdx * 1.37) * 43758.5453) % 1;
      const h2 = Math.abs(Math.sin(p.worldX * 39.346 + p.worldY * 11.135 + tIdx * 2.91) * 28461.2193) % 1;
      const h3 = Math.abs(Math.sin(p.worldX * 73.156 + p.worldY * 52.235 + tIdx * 4.19) * 19731.7311) % 1;

      const hasExplicitLean = p.leanX !== undefined || p.leanZ !== undefined;
      const isUpright = p.kind === 'pine' || p.kind === 'cypress';
      const leanMag = isUpright ? 0.042 + h3 * 0.036 : 0.085 + h3 * 0.055;
      const leanAzim = h2 * Math.PI * 2;
      const leanX = hasExplicitLean ? (p.leanX ?? 0) : Math.cos(leanAzim) * leanMag;
      const leanZ = hasExplicitLean ? (p.leanZ ?? 0) : Math.sin(leanAzim) * leanMag;

      const stretchX = 0.86 + h1 * 0.32;
      const stretchZ = 0.86 + h2 * 0.32;

      if (p.kind === 'wilted') {
        const seed = Math.round(p.worldX * 73856093) ^ Math.round(p.worldY * 19349663) ^ (tIdx * 83492791);
        const geo = buildGnarledBlightTreeGeometry(seed);
        const yaw = ((Math.abs(seed) % 360) * Math.PI) / 180;
        blightPos.set(p.worldX, baseY, -p.worldY);
        blightEuler.set(leanX, yaw, leanZ, 'ZXY');
        blightQuat.setFromEuler(blightEuler);
        blightScale.set(scale * stretchX * 1.08, scale * (1.38 + h3 * 0.20), scale * stretchZ * 1.08);
        blightMat4.compose(blightPos, blightQuat, blightScale);
        geo.applyMatrix4(blightMat4);
        blightPieces.push(geo);

        this.colliders.push({
          x: p.worldX,
          y: p.worldY + 0.25 * scale,
          radius: 0.65 * Math.min(1.5, scale),
        });
        continue;
      }

      const kind = p.kind;
      const [tintR, tintG, tintB] = computeFoliageTint(kind, h1, h2, h3);

      const heightMul =
        kind === 'cypress'
          ? 1.54 + (h2 - 0.5) * 0.16
          : kind === 'pine'
            ? 1.46 + (h2 - 0.5) * 0.18
            : kind === 'birch'
              ? 1.40 + (h2 - 0.5) * 0.16
              : kind === 'oak'
                ? 1.36 + (h2 - 0.5) * 0.14
                : 1.34 + (h2 - 0.5) * 0.14;
      const trunkScaleXZ =
        kind === 'oak'
          ? 1.46
          : kind === 'willow'
            ? 1.24
            : kind === 'birch'
              ? 0.68
              : kind === 'cypress'
                ? 0.84
                : 1.04;
      const treePhase = h1 * Math.PI * 2;

      const isAncient = scale >= 1.55;
      const ancientTrunkBoost = isAncient ? 1.18 : 1.0;

      const trunkSx = scale * trunkScaleXZ * ancientTrunkBoost;
      const trunkSy = scale * heightMul;
      const trunkSz = scale * trunkScaleXZ * ancientTrunkBoost;

      // Species-tuned canopy cluster proportion keeping ~70–75% visible trunk & branches.
      const canopySpread =
        kind === 'oak'
          ? 1.18
          : kind === 'willow'
            ? 1.12
            : kind === 'cypress'
              ? 0.80
              : kind === 'birch'
                ? 1.08
                : 0.96;
      const canopyDensity =
        kind === 'oak'
          ? 1.06
          : kind === 'birch'
            ? 0.78
            : kind === 'willow'
              ? 0.86
              : kind === 'cypress'
                ? 1.02
                : 0.94;

      spireTrees.push({
        x: p.worldX,
        y: baseY,
        z: -p.worldY,
        sx: trunkSx,
        sy: trunkSy,
        sz: trunkSz,
        canopySx: trunkSx * canopySpread * stretchX,
        canopySy: trunkSy,
        canopySz: trunkSz * canopySpread * stretchZ,
        rotY: treePhase,
        leanX,
        leanZ,
        kind,
        hash: h3,
        barkLum: 0.82 + h2 * 0.33, // Subtle 0.82..1.15 multiplicative scalar on live uBarkColor
        density: canopyDensity,
        tintR,
        tintG,
        tintB,
      });

      this.colliders.push({
        x: p.worldX,
        y: p.worldY + 0.25 * scale,
        radius:
          (kind === 'oak' ? 0.66 : kind === 'willow' ? 0.58 : kind === 'birch' ? 0.38 : 0.48) *
          scale *
          (isAncient ? 1.14 : 1.0),
      });
    }

    // Merge all gnarled blight trees into a single batched worldRT mesh (1 draw call).
    if (blightPieces.length > 0) {
      const mergedBlight = mergeGeometries(blightPieces, false);
      for (let i = 0; i < blightPieces.length; i++) blightPieces[i].dispose();
      if (mergedBlight) {
        mergedBlight.computeBoundingSphere();
        this.blightGeo = mergedBlight;
        const bMesh = new THREE.Mesh(mergedBlight, this.blightMat);
        bMesh.castShadow = true;
        bMesh.receiveShadow = true;
        bMesh.frustumCulled = false;
        this.blightMesh = bMesh;
        this.object3D.add(bMesh);
      }
    }

    // Build 2 instanced worldRT meshes (trunks, mossy base skirts) + 1 instanced canopyRT foliage mesh.
    if (spireTrees.length > 0) {
      const count = spireTrees.length;
      const trunkMeta = new Float32Array(count * 4);
      const canopyInstMeta = new Float32Array(count * 4);
      for (let i = 0; i < count; i++) {
        const st = spireTrees[i];
        const off = i * 4;
        trunkMeta[off + 0] = st.barkLum;
        trunkMeta[off + 1] = st.hash;
        trunkMeta[off + 2] =
          st.kind === 'oak' ? 1.0 : st.kind === 'willow' ? 2.0 : st.kind === 'cypress' ? 3.0 : 0.0;
        trunkMeta[off + 3] = 0.0;

        canopyInstMeta[off + 0] = st.rotY;
        canopyInstMeta[off + 1] = st.density;
        canopyInstMeta[off + 2] = 0.0;
        canopyInstMeta[off + 3] = 0.0;
      }
      this.trunkGeo.setAttribute('aTrunkMeta', new THREE.InstancedBufferAttribute(trunkMeta, 4));
      this.canopyClusterGeo.setAttribute(
        'aCanopyInstMeta',
        new THREE.InstancedBufferAttribute(canopyInstMeta, 4),
      );

      const trunkMesh = new THREE.InstancedMesh(this.trunkGeo, this.trunkMat, count);
      trunkMesh.castShadow = true;
      trunkMesh.receiveShadow = true;
      trunkMesh.frustumCulled = false;

      const skirtMesh = new THREE.InstancedMesh(this.skirtGeo, this.skirtMat, count);
      skirtMesh.castShadow = false;
      skirtMesh.receiveShadow = true;
      skirtMesh.frustumCulled = false;

      const canopyMesh = new THREE.InstancedMesh(
        this.canopyClusterGeo,
        this.canopyMaterial,
        count,
      );
      canopyMesh.castShadow = false;
      canopyMesh.receiveShadow = false;
      canopyMesh.frustumCulled = false;

      const dummy = new THREE.Object3D();
      const tintScratch = new THREE.Color();
      for (let i = 0; i < count; i++) {
        const st = spireTrees[i];
        dummy.position.set(st.x, st.y, st.z);
        dummy.scale.set(st.sx, st.sy, st.sz);

        dummy.rotation.set(st.leanX, st.rotY, st.leanZ, 'ZXY');
        dummy.updateMatrix();
        trunkMesh.setMatrixAt(i, dummy.matrix);

        dummy.rotation.set(0, 0, 0, 'XYZ');
        dummy.scale.set(st.sx * 1.18, st.sy * 0.52, st.sz * 1.18);
        dummy.updateMatrix();
        skirtMesh.setMatrixAt(i, dummy.matrix);

        dummy.rotation.set(st.leanX, st.rotY, st.leanZ, 'ZXY');
        dummy.scale.set(st.canopySx, st.canopySy, st.canopySz);
        dummy.updateMatrix();
        canopyMesh.setMatrixAt(i, dummy.matrix);
        tintScratch.setRGB(st.tintR, st.tintG, st.tintB);
        canopyMesh.setColorAt(i, tintScratch);
      }
      trunkMesh.instanceMatrix.needsUpdate = true;
      skirtMesh.instanceMatrix.needsUpdate = true;
      canopyMesh.instanceMatrix.needsUpdate = true;
      if (canopyMesh.instanceColor) canopyMesh.instanceColor.needsUpdate = true;

      this.trunkInstanced = trunkMesh;
      this.skirtInstanced = skirtMesh;
      this.canopyInstanced = canopyMesh;
      this.object3D.add(trunkMesh, skirtMesh);
      this.canopyObject3D.add(canopyMesh);
    }
  }
}

/** Deterministic pseudo-random helper so legacy/custom forests stay consistent across reloads */
function seededRand(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

/** Generates a sparse perimeter forest ring for custom/legacy maps with rich multi-species mix */
export function generateRiversideForest(terrain: TerrainGrid, seed = 42): TreePlacement[] {
  const rand = seededRand(seed);
  const placements: TreePlacement[] = [];

  const isBlocked = (x: number, y: number): boolean => {
    if (terrain.getRiverSDF(x, y) < 2.4) return true;
    if (terrain.getPathMask(x, y) > 0.15) return true;
    for (const p of placements) {
      if (Math.hypot(x - p.worldX, y - p.worldY) < 3.0) return true;
    }
    return false;
  };

  const PERIMETER_MIN = 46;
  const PERIMETER_MAX = 60;

  for (let i = 0; i < 4000 && placements.length < 260; i++) {
    const r = Math.sqrt(rand()) * (PERIMETER_MAX - PERIMETER_MIN) + PERIMETER_MIN;
    const a = rand() * Math.PI * 2;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;

    if (isBlocked(x, y)) continue;

    const roll = rand();
    const nearWater = terrain.getRiverSDF(x, y) < 5.5;
    let kind: TreeKind;
    if (nearWater && roll < 0.36) {
      kind = 'willow';
    } else if (y > 14 && roll < 0.28) {
      kind = 'wilted';
    } else if (roll < 0.44) {
      kind = 'pine';
    } else if (roll < 0.66) {
      kind = 'birch';
    } else if (roll < 0.84) {
      kind = 'oak';
    } else if (roll < 0.94) {
      kind = 'cypress';
    } else {
      kind = 'wilted';
    }

    const elev = terrain.hasElevation ? terrain.getHeightAt(x, y) - 0.12 : 0;
    const treeScale = rand() < 0.17 ? 1.65 + rand() * 0.45 : 1.05 + rand() * 0.45;
    placements.push({
      kind,
      worldX: x,
      worldY: y,
      scale: treeScale,
      elevation: elev,
    });
  }

  return placements;
}
