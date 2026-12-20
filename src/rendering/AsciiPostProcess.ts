import * as THREE from 'three';
import type { GlyphAtlas } from './GlyphAtlas';
import type { CapeAnimUniformRefs, CharMaterialKind } from './ProceduralNormals';
import {
  createV2RenderConfig,
  type CharGlyphMode,
  type V2RenderConfig,
} from './V2RenderConfig';
import type { CapeFinishMode } from './Characters';

const FULLSCREEN_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

// Mixed-Material Character Mask Pass (charMaskRT — ZERO extra passes):
// Encodes per-mesh material class in RGB (R=1 Metal ASCII, G=1 Smooth/Woven Cloth, B=1 Ribbed Leather)
// and Player vs NPC grid-lock identity in Alpha (A=1.0 Player, A=0.5 Enemy/NPC), while mirroring
// vertex-animated cape displacement so waving cloaks stay pixel-locked to charRT.
const CHAR_MASK_VERTEX_SHADER = /* glsl */ `
  uniform float uCapeActive;
  uniform float uCapeTime;
  uniform vec2 uCapeMoveVel;
  uniform float uCapeWindSpeed;
  uniform float uCapeFoldDepth;

  void main() {
    vec3 pos = position;
    if (uCapeActive > 0.5) {
      float u = uv.x;
      float v = uv.y;
      float flow = pow(clamp(v, 0.0, 1.0), 1.55);
      float foldMask = smoothstep(0.03, 0.90, v);
      float trailAmt = clamp(uCapeMoveVel.x, 0.0, 2.2);
      float swayLat = clamp(uCapeMoveVel.y, -1.6, 1.6);
      float wavePhase = uCapeTime * (2.6 + uCapeWindSpeed * 3.2 + trailAmt * 4.5) - v * 5.2 + u * 3.4;
      float windAmp = (0.024 + uCapeWindSpeed * 0.045 + trailAmt * 0.048) * flow;
      float rippleZ = sin(wavePhase) * windAmp + cos(wavePhase * 1.63 + u * 6.28318) * windAmp * 0.35;
      float rippleX = sin(wavePhase * 0.82 + 1.1) * windAmp * 0.45;
      float pleatWave = sin(u * 3.14159265 * 3.0 + sin(uCapeTime * 1.4 + v * 2.4) * 0.14 * flow);
      float pleatZ = -pleatWave * 0.068 * foldMask * uCapeFoldDepth;
      float backTrailZ = -(trailAmt * 0.24) * flow;
      float backTrailY = (trailAmt * 0.10) * flow * flow;
      float turnSwingX = swayLat * 0.18 * flow;
      pos.x += rippleX + turnSwingX;
      pos.y += backTrailY;
      pos.z += pleatZ + backTrailZ + rippleZ;
    }
    vec4 mvPosition = vec4(pos, 1.0);
    #ifdef USE_INSTANCING
      mvPosition = instanceMatrix * mvPosition;
    #endif
    gl_Position = projectionMatrix * modelViewMatrix * mvPosition;
  }
`;

const CHAR_MASK_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;
  uniform vec4 uMaskCode;
  void main() {
    gl_FragColor = uMaskCode;
  }
`;

// Black Bloom Seed: 4-tap box-downsampled solid world + unoccluded character silhouettes.
const BLACK_SEED_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D uWorldTex;
  uniform sampler2D uWorldMaskTex;
  uniform sampler2D uCharTex;
  uniform sampler2D uCharMaskTex;
  uniform vec2 uResolution;

  float sampleSeed(vec2 uv) {
    vec2 sUv = clamp(uv, vec2(0.0), vec2(1.0));
    float wSolid = texture2D(uWorldMaskTex, sUv).g * step(0.5, texture2D(uWorldTex, sUv).a);
    vec4 cM = texture2D(uCharMaskTex, sUv);
    float cPresent = step(0.22, max(cM.a, max(cM.r, max(cM.g, cM.b))));
    float cSolid = cPresent * step(0.25, texture2D(uCharTex, sUv).a);
    return max(wSolid, cSolid);
  }

  void main() {
    // 4-tap box downsample across the full 4x4 full-res footprint so silhouette halos never pulse.
    vec2 off = vec2(1.0) / max(uResolution, vec2(1.0));
    float m = (
      sampleSeed(vUv + vec2(-off.x, -off.y)) +
      sampleSeed(vUv + vec2( off.x, -off.y)) +
      sampleSeed(vUv + vec2(-off.x,  off.y)) +
      sampleSeed(vUv + vec2( off.x,  off.y))
    ) * 0.25;
    gl_FragColor = vec4(m, m, m, 1.0);
  }
`;

// Separable 9-tap Gaussian blur (shared by quarter-res Black Bloom and Optical White Bloom).
const BLUR_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D uInputTex;
  uniform vec2 uTexelSize;
  uniform vec2 uDirection;
  uniform float uRadius;

  void main() {
    vec2 stepUv = uTexelSize * uDirection * uRadius;
    vec3 sum = texture2D(uInputTex, vUv).rgb * 0.227027;
    sum += texture2D(uInputTex, vUv + stepUv * 1.0).rgb * 0.1945946;
    sum += texture2D(uInputTex, vUv - stepUv * 1.0).rgb * 0.1945946;
    sum += texture2D(uInputTex, vUv + stepUv * 2.0).rgb * 0.1216216;
    sum += texture2D(uInputTex, vUv - stepUv * 2.0).rgb * 0.1216216;
    sum += texture2D(uInputTex, vUv + stepUv * 3.0).rgb * 0.054054;
    sum += texture2D(uInputTex, vUv - stepUv * 3.0).rgb * 0.054054;
    sum += texture2D(uInputTex, vUv + stepUv * 4.0).rgb * 0.016216;
    sum += texture2D(uInputTex, vUv - stepUv * 4.0).rgb * 0.016216;
    gl_FragColor = vec4(sum, 1.0);
  }
`;

// Multi-Tier V2.2 Compositor:
// Smooth Dark Floor (unquantized groundRT), 8px World-Locked Water (calm ink + dynamic wakes),
// Typographic Grass, Quarter-Res Black Bloom Halo, Row 0 World Solids (1x), Row 1 Split-Locked
// Characters (2x: Player=player-locked, Enemies/NPCs=world-locked), Static 8px Row 0 Mist Overlay,
// Smooth Unquantized Drifting Fog, plus combat burst & parry flashes.
const COMPOSITE_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;
  varying vec2 vUv;

  uniform sampler2D uGroundTex;
  uniform sampler2D uWaterBaseTex;
  uniform sampler2D uGrassTex;
  uniform sampler2D uCanopyTex;
  uniform sampler2D uCanopyDepthTex;
  uniform sampler2D uAtmoTex;
  uniform sampler2D uWorldTex;
  uniform sampler2D uWorldDepthTex;
  uniform sampler2D uWorldMaskTex;
  uniform sampler2D uCharTex;
  uniform sampler2D uCharMaskTex;
  uniform sampler2D uBlackBloomTex;
  uniform sampler2D uAtlasTex;
  uniform float uHasCanopy;

  uniform vec2 uResolution;
  uniform vec2 uWorldCell;
  uniform vec2 uGroundCell;
  uniform vec2 uWaterCell;
  uniform vec2 uCharCell;
  uniform vec2 uFogCell;
  uniform vec2 uWorldAnchorPx;
  uniform vec2 uWorldOriginPx;
  uniform vec2 uCharAnchorPx;
  uniform vec2 uCharOriginPx;
  uniform vec2 uGroundOriginXZ;
  uniform vec2 uGroundDxXZ;
  uniform vec2 uGroundDyXZ;
  uniform vec2 uAtlasGrid;

  uniform vec3 uBgColor;
  uniform vec3 uGroundColor;
  uniform vec3 uMistColor;
  uniform vec3 uWaterVoidColor;
  uniform float uGroundDetail;
  uniform float uBlackPoint;
  uniform float uWorldExposure;
  uniform float uShadowBlackCrush;
  uniform float uChiaroscuroContrast;
  uniform float uSpecularGlint;
  uniform float uOuterEdgeDarkening;
  uniform float uBlackBloomStrength;
  uniform float uGlyphSmoothing;
  uniform float uFogOpacity;
  uniform float uBurstGlow;
  uniform float uParryFlash;
  uniform float uLightningFlash;
  uniform int uWaterMode; // 1: true-ascii, 0: hybrid smooth
  uniform int uFogMode;   // 0/1: smooth mist + static 8px overlay, 2: smooth mist only
  uniform int uAsciiStyleMode; // 0: classic_fine, 1: edge_ink, 2: material_ramps, 3: bold_terminal, 4: alphanumeric_ink
  uniform int uCharGlyphMode;  // 0: forged_symbols (Row 11), 1: alphanumeric (Row 1/9)
  uniform int uCapeFinishMode; // 0: velvet_smooth, 1: woven_knit (flowing ASCII weave), 2: ascii_cloth (full ASCII drapery)
  uniform float uAsciiEdgeStrength;
  uniform float uAsciiToneSteps;
  uniform float uAsciiGlyphJitter;
  uniform float uUnifiedFoliage;
  uniform float uTime;
  uniform float uWindSpeed;

  const vec3 LUMA = vec3(0.299, 0.587, 0.114);

  // Soft ceiling for glyph-index selection so peak highlights settle smoothly on top glyphs
  // instead of flickering between the top 2-3 characters.
  float glyphShoulder(float luma) {
    return luma / (1.0 + luma * 0.25);
  }

  // Tightened highlight soft-shoulder for world solids: compresses peak non-emissive
  // luminance smoothly into [0.0, 0.86] so sunlit noon stone never slams into 1.0.
  float worldGlyphShoulder(float luma) {
    return 0.86 * (1.0 - exp(-1.55 * max(0.0, luma)));
  }

  // Chiaroscuro S-curve + contrast pivoted at 0.32 so midtones lift cleanly into legible letters
  // while deep shadow crevices stay crisp and dark.
  float applyChiaroscuroLuma(float luma) {
    float c = clamp(uChiaroscuroContrast, 0.8, 2.2);
    float pivoted = clamp((luma - 0.32) * c + 0.32, 0.0, 1.25);
    float s = pivoted * pivoted * (3.0 - 2.0 * clamp(pivoted, 0.0, 1.0));
    float mixAmt = clamp((c - 1.0) * 0.25, 0.0, 0.30);
    return clamp(mix(pivoted, s, mixAmt), 0.0, 1.12);
  }

  vec3 applyChiaroscuroRgb(vec3 col) {
    float l = dot(col, LUMA);
    if (l <= 0.0005) return vec3(0.0);
    return col * (applyChiaroscuroLuma(l) / l);
  }

  float staticHash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  float staticNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(staticHash(i), staticHash(i + vec2(1.0, 0.0)), f.x),
      mix(staticHash(i + vec2(0.0, 1.0)), staticHash(i + vec2(1.0, 1.0)), f.x),
      f.y
    );
  }

  float staticFbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 3; i++) {
      v += a * staticNoise(p);
      p *= 2.02;
      a *= 0.5;
    }
    return v;
  }

  vec3 tonemap(vec3 c) {
    c = max(c, vec3(0.0));
    vec3 perChan = c / (c + vec3(0.45));
    float l = dot(c, LUMA);
    vec3 lumaPres = c / (l + 0.45);
    vec3 mapped = clamp(mix(perChan, min(lumaPres, vec3(1.0)), 0.22), vec3(0.0), vec3(1.0));
    return pow(mapped, vec3(1.0 / 2.2));
  }

  vec2 clampPx(vec2 px) {
    return clamp(px / uResolution, vec2(0.5) / uResolution, vec2(1.0) - vec2(0.5) / uResolution);
  }

  // Exact texel-center UV for discrete directional alpha codes in waterBaseRT (zero linear bleed).
  vec2 snapPx(vec2 px) {
    vec2 clamped = floor(clamp(px, vec2(0.0), max(vec2(0.0), uResolution - vec2(1.0))));
    return (clamped + vec2(0.5)) / max(uResolution, vec2(1.0));
  }

  // Linear orthographic depth-discontinuity silhouette detector (4 cardinal 1-cell neighbors).
  // Fires ONLY when a foreground object sits meaningfully closer than its neighbor behind it,
  // carving a crisp 1-cell shadow seam between conjoined trees, pillars, arches & cliffs.
  float evalDepthSeam(sampler2D depthTex, vec2 centerPx, vec2 stepPx, float threshold) {
    float dc = texture2D(depthTex, snapPx(centerPx)).r;
    if (dc >= 0.9995) return 0.0;
    float dL = texture2D(depthTex, snapPx(centerPx + vec2(-stepPx.x, 0.0))).r;
    float dR = texture2D(depthTex, snapPx(centerPx + vec2( stepPx.x, 0.0))).r;
    float dD = texture2D(depthTex, snapPx(centerPx + vec2(0.0, -stepPx.y))).r;
    float dU = texture2D(depthTex, snapPx(centerPx + vec2(0.0,  stepPx.y))).r;
    float maxBackJump = max(max(dL - dc, dR - dc), max(dD - dc, dU - dc));
    return smoothstep(threshold, threshold * 2.2, maxBackJump);
  }

  // Quantize each tier's cell size to exact integer pixels (>= 2px) so grid
  // boundaries never swim across fractional pixels during movement.
  vec2 quantizeCell(vec2 rawCell) {
    return max(vec2(2.0), floor(rawCell + 0.5));
  }

  // Wrap the world/entity pixel anchor per tier inside the fragment shader using
  // consistent half-up rounding floor(anchorPx + 0.5) so grid phases stay exact
  // integer pixels and never flip sign or jump when player velocity drops to 0.
  void evalLockedGrid(
    vec2 anchorPx,
    vec2 cellSize,
    out vec2 cellUv,
    out vec2 cellCenterPx
  ) {
    vec2 snappedAnchor = floor(anchorPx + 0.5);
    vec2 offset = mod(snappedAnchor, cellSize);
    vec2 rel = gl_FragCoord.xy - offset;
    vec2 cell = floor(rel / cellSize);
    cellUv = clamp((rel - cell * cellSize) / cellSize, vec2(0.0), vec2(1.0));
    cellCenterPx = (cell + 0.5) * cellSize + offset;
  }

  float sampleGlyphRaw(float rowIdx, float colIdx, vec2 uv) {
    vec2 safeUv = clamp(uv, vec2(0.04, 0.03), vec2(0.96, 0.97));
    vec2 atlasUv = vec2(
      (colIdx + safeUv.x) / uAtlasGrid.x,
      1.0 - ((rowIdx + 1.0 - safeUv.y) / uAtlasGrid.y)
    );
    return texture2D(uAtlasTex, atlasUv).a;
  }

  // 2x2 sub-pixel MSAA integration eliminates stroke pulsing during continuous sub-pixel panning.
  float sampleGlyphAASmooth(float rowIdx, float colIdx, vec2 cellUv, vec2 cellSize, float smoothing) {
    vec2 d = 0.25 / max(cellSize, vec2(1.0));
    float rawA = (
      sampleGlyphRaw(rowIdx, colIdx, cellUv + vec2(-d.x, -d.y)) +
      sampleGlyphRaw(rowIdx, colIdx, cellUv + vec2( d.x, -d.y)) +
      sampleGlyphRaw(rowIdx, colIdx, cellUv + vec2(-d.x,  d.y)) +
      sampleGlyphRaw(rowIdx, colIdx, cellUv + vec2( d.x,  d.y))
    ) * 0.25;
    float crispA = smoothstep(0.38, 0.58, rawA);
    float smoothA = smoothstep(0.14, 0.76, rawA);
    return mix(crispA, smoothA, clamp(smoothing, 0.0, 1.0));
  }

  float sampleGlyphAA(float rowIdx, float colIdx, vec2 cellUv, vec2 cellSize) {
    return sampleGlyphAASmooth(rowIdx, colIdx, cellUv, cellSize, uGlyphSmoothing);
  }

  // Configurable anti-pop transition prevents single-frame character flickers when luminance crosses glyph steps.
  float sampleGlyphSmooth(
    float rowIdx,
    float mappedLuma,
    vec2 cellUv,
    vec2 cellSize,
    float smoothing,
    float bandLo,
    float bandHi
  ) {
    float f = clamp(mappedLuma, 0.0, 1.0) * (uAtlasGrid.x - 1.0);
    float c0 = floor(f);
    float c1 = min(uAtlasGrid.x - 1.0, c0 + 1.0);
    float edgeBlend = smoothstep(bandLo, bandHi, fract(f)) * clamp(smoothing, 0.0, 1.0);
    float a0 = sampleGlyphAASmooth(rowIdx, c0, cellUv, cellSize, smoothing);
    if (edgeBlend < 0.005) return a0;
    float a1 = sampleGlyphAASmooth(rowIdx, c1, cellUv, cellSize, smoothing);
    return mix(a0, a1, edgeBlend);
  }

  float sampleGlyph(float rowIdx, float mappedLuma, vec2 cellUv, vec2 cellSize) {
    return sampleGlyphSmooth(rowIdx, mappedLuma, cellUv, cellSize, uGlyphSmoothing, 0.36, 0.64);
  }

  float quantizeTone(float mapped, float steps) {
    if (steps < 2.0) return mapped;
    return clamp(floor(mapped * steps + 0.5) / steps, 0.0, 1.0);
  }

  float sampleEdgeScalar(sampler2D tex, vec2 px) {
    vec4 s = texture2D(tex, clampPx(px));
    float l = dot(tonemap(s.rgb * 1.18), LUMA);
    return l * s.a + s.a * 0.42;
  }

  // Lightweight 3x3 Sobel edge detector over the existing world/char render targets (zero extra passes).
  void evalSobelEdge(
    sampler2D tex,
    vec2 centerPx,
    vec2 stepPx,
    out float edgeMag,
    out float contourCol
  ) {
    float tl = sampleEdgeScalar(tex, centerPx + vec2(-stepPx.x,  stepPx.y));
    float tc = sampleEdgeScalar(tex, centerPx + vec2(      0.0,  stepPx.y));
    float tr = sampleEdgeScalar(tex, centerPx + vec2( stepPx.x,  stepPx.y));
    float ml = sampleEdgeScalar(tex, centerPx + vec2(-stepPx.x,       0.0));
    float mr = sampleEdgeScalar(tex, centerPx + vec2( stepPx.x,       0.0));
    float bl = sampleEdgeScalar(tex, centerPx + vec2(-stepPx.x, -stepPx.y));
    float bc = sampleEdgeScalar(tex, centerPx + vec2(      0.0, -stepPx.y));
    float br = sampleEdgeScalar(tex, centerPx + vec2( stepPx.x, -stepPx.y));

    float gx = (-tl - 2.0 * ml - bl) + (tr + 2.0 * mr + br);
    float gy = (-bl - 2.0 * bc - br) + (tl + 2.0 * tc + tr);
    edgeMag = sqrt(gx * gx + gy * gy) * 0.35;

    float agx = abs(gx);
    float agy = abs(gy);
    if (agy > agx * 2.15) {
      contourCol = gy > 0.0 ? 0.0 : 1.0; // '_' or '-'
    } else if (agx > agy * 2.15) {
      contourCol = 2.0; // '|'
    } else {
      contourCol = (gx * gy > 0.0) ? 4.0 : 3.0; // '\' or '/'
    }
  }

  vec2 applyTerminalPad(vec2 uv, out float inBounds) {
    vec2 p = (uv - vec2(0.5)) * 1.18 + vec2(0.5);
    inBounds = step(0.0, p.x) * step(p.x, 1.0) * step(0.0, p.y) * step(p.y, 1.0);
    return clamp(p, vec2(0.0), vec2(1.0));
  }

  // Sample the 18-glyph bold terminal ramp stored in Row 5 cols 8..25.
  float sampleBoldTerminal(float mappedLuma, vec2 cellUv, vec2 cellSize, float smoothing) {
    float inBounds;
    vec2 pUv = applyTerminalPad(cellUv, inBounds);
    if (inBounds < 0.5) return 0.0;
    float colF = 8.0 + clamp(mappedLuma, 0.0, 1.0) * (uAtlasGrid.x - 9.0);
    float c0 = floor(colF);
    float c1 = min(uAtlasGrid.x - 1.0, c0 + 1.0);
    float blend = smoothstep(0.42, 0.58, fract(colF)) * clamp(smoothing, 0.0, 1.0);
    float a0 = sampleGlyphAASmooth(5.0, c0, pUv, cellSize, smoothing);
    if (blend < 0.01) return a0;
    float a1 = sampleGlyphAASmooth(5.0, c1, pUv, cellSize, smoothing);
    return mix(a0, a1, blend);
  }

  // Sample curated unified ASCII foliage & canopy subset (Row 10, cols 0..22: . , ' ; / \ | v r J L T Y F).
  float sampleFoliageGlyph(float mappedLuma, vec2 cellUv, vec2 cellSize, float smoothing) {
    float colF = clamp(mappedLuma, 0.0, 1.0) * 22.0;
    float c0 = floor(colF);
    float c1 = min(22.0, c0 + 1.0);
    float blend = smoothstep(0.40, 0.60, fract(colF)) * clamp(smoothing, 0.0, 1.0);
    float a0 = sampleGlyphAASmooth(10.0, c0, cellUv, cellSize, smoothing);
    if (blend < 0.01) return a0;
    float a1 = sampleGlyphAASmooth(10.0, c1, cellUv, cellSize, smoothing);
    return mix(a0, a1, blend);
  }

  // Sample crisp wildflower glyphs (Row 10, cols 23..25: o, +, *).
  float sampleFlowerGlyph(float flowerPick, vec2 cellUv, vec2 cellSize, float smoothing) {
    float colIdx = 23.0 + clamp(floor(flowerPick * 3.0), 0.0, 2.0);
    return sampleGlyphAASmooth(10.0, colIdx, cellUv, cellSize, smoothing);
  }

  // Returns 1.0 when a charMaskRT texel belongs to forged-metal armor/weapons (R channel).
  // Cloth (G) and ribbed leather (B) are composited in dedicated pixel-exact branches to prevent
  // bright metallic plate highlights from bleeding across seams into dark flowing cloth.
  float evalAsciiCharMask(vec4 m) {
    return step(0.22, m.a) * m.r;
  }

  void main() {
    float activeToneSteps = (uAsciiStyleMode == 3 && uAsciiToneSteps < 2.0) ? 6.0 : uAsciiToneSteps;
    bool useEdgeOutline = (uAsciiStyleMode == 1 || uAsciiStyleMode == 3) && (uAsciiEdgeStrength > 0.01);
    float edgeThresh = mix(0.46, 0.12, clamp(uAsciiEdgeStrength, 0.0, 1.0));

    // ------------------------------------------------------------
    // 1. WORLD-LOCKED MONOSPACE ASCII PATH & GROUND FLOOR (groundRT)
    //    Lit flagstones & terrain render crisp monospace glyphs (Q 8 0 o d b)
    //    while cast directional shadows black-crush cleanly to empty #000000 space.
    // ------------------------------------------------------------
    vec2 wCellSize = quantizeCell(uWorldCell);
    vec2 wCellUv;
    vec2 wBase;
    evalLockedGrid(uWorldAnchorPx, wCellSize, wCellUv, wBase);
    vec2 wOff = wCellSize * 0.22;

    float expScale = clamp(uWorldExposure, 0.60, 2.40);
    vec4 gT0 = texture2D(uGroundTex, clampPx(wBase + vec2(-wOff.x, -wOff.y)));
    vec4 gT1 = texture2D(uGroundTex, clampPx(wBase + vec2( wOff.x, -wOff.y)));
    vec4 gT2 = texture2D(uGroundTex, clampPx(wBase + vec2(-wOff.x,  wOff.y)));
    vec4 gT3 = texture2D(uGroundTex, clampPx(wBase + vec2( wOff.x,  wOff.y)));
    vec3 gAvgCol = (gT0.rgb + gT1.rgb + gT2.rgb + gT3.rgb) * 0.25;
    float gAvgAlpha = (gT0.a + gT1.a + gT2.a + gT3.a) * 0.25;

    vec3 groundRaw = mix(uBgColor, gAvgCol * expScale, gAvgAlpha);
    vec3 groundTn = applyChiaroscuroRgb(tonemap(groundRaw * 1.15));
    float groundL = dot(groundTn, LUMA);
    float groundCutoff = max(uBlackPoint * 0.65, uShadowBlackCrush);
    vec3 groundBacking = mix(uBgColor * 0.36, vec3(0.0), smoothstep(0.0, 0.06, uShadowBlackCrush));
    vec3 groundSmoothOut = groundBacking;

    if (gAvgAlpha > 0.12 && groundL >= groundCutoff) {
      float gLGlyph = worldGlyphShoulder(groundL);
      if ((uAsciiStyleMode == 0 || uAsciiStyleMode == 1 || uAsciiStyleMode == 4) && uAsciiGlyphJitter > 0.0005) {
        vec2 gCellId = floor((wBase - uWorldOriginPx) / wCellSize);
        float gJitter = (staticHash(gCellId) - 0.5) * uAsciiGlyphJitter;
        gLGlyph = clamp(gLGlyph + gJitter, groundCutoff + 0.01, 0.86);
      }
      float gMapped = clamp((gLGlyph - groundCutoff) / max(0.05, 0.86 - groundCutoff), 0.0, 1.0);
      gMapped = quantizeTone(gMapped, activeToneSteps);

      float gGlyphAlpha;
      if (uAsciiStyleMode == 2) {
        gGlyphAlpha = sampleGlyphSmooth(6.0, gMapped, wCellUv, wCellSize, uGlyphSmoothing * 0.55, 0.36, 0.64);
      } else if (uAsciiStyleMode == 3) {
        gGlyphAlpha = sampleBoldTerminal(gMapped, wCellUv, wCellSize, uGlyphSmoothing * 0.22);
      } else if (uAsciiStyleMode == 4) {
        gGlyphAlpha = sampleGlyphSmooth(9.0, gMapped, wCellUv, wCellSize, uGlyphSmoothing * 0.28, 0.42, 0.58);
      } else {
        gGlyphAlpha = sampleGlyphSmooth(0.0, gMapped, wCellUv, wCellSize, uGlyphSmoothing * 0.60, 0.36, 0.64);
      }

      vec3 gChroma = groundTn / max(max(groundTn.r, max(groundTn.g, groundTn.b)), 0.001);
      vec3 gFg = mix(groundTn, gChroma, 0.32);
      gFg = mix(gFg, vec3(0.92, 0.96, 1.0), smoothstep(0.76, 0.96, groundL));
      gFg *= mix(0.32, 1.16, pow(gMapped, 1.04));
      if (uSpecularGlint > 0.001) {
        float pathGlint = smoothstep(0.78, 0.95, groundL) * uSpecularGlint;
        gFg += vec3(0.18, 0.24, 0.32) * pathGlint;
      }
      float gFgL = dot(gFg, LUMA);
      if (gFgL > 1.12) {
        gFg *= 1.12 / max(gFgL, 0.0001);
      }
      groundSmoothOut = mix(groundBacking, gFg, gGlyphAlpha);
    }

    // ------------------------------------------------------------
    // 2. COARSE WORLD-LOCKED DIRECTIONAL ASCII RIVER (11px) OVER NEAR-BLACK BASE (#03060a)
    // ------------------------------------------------------------
    float waterExp = mix(1.0, expScale, 0.68);
    vec4 waterBaseSample = texture2D(uWaterBaseTex, vUv);
    vec3 waterSmoothCol = applyChiaroscuroRgb(tonemap(waterBaseSample.rgb * 1.05 * waterExp));
    if (uSpecularGlint > 0.001) {
      float wsL = dot(waterSmoothCol, LUMA);
      waterSmoothCol += vec3(0.24, 0.30, 0.38) * (smoothstep(0.76, 0.94, wsL) * uSpecularGlint);
      float wsClamped = dot(waterSmoothCol, LUMA);
      if (wsClamped > 1.12) waterSmoothCol *= 1.12 / max(wsClamped, 0.0001);
    }
    bool isWaterPixel = waterBaseSample.a > 0.14;

    vec3 waterVoidBg = mix(uWaterVoidColor, vec3(0.0), smoothstep(0.0, 0.08, uShadowBlackCrush));
    vec3 waterBacking = mix(waterVoidBg, waterSmoothCol * 0.22, 0.28);
    vec3 waterAsciiOut = waterBacking;
    bool isWaterAsciiCell = false;

    if (uWaterMode == 1 && isWaterPixel) {
      vec2 waCellSize = quantizeCell(uWaterCell);
      vec2 waCellUv;
      vec2 waBase;
      evalLockedGrid(uWorldAnchorPx, waCellSize, waCellUv, waBase);
      vec2 waOff = waCellSize * 0.24;

      // Exact texel-center taps prevent LinearFilter from blending discrete directional alpha codes.
      vec4 wa0 = texture2D(uWaterBaseTex, snapPx(waBase + vec2(-waOff.x, -waOff.y)));
      vec4 wa1 = texture2D(uWaterBaseTex, snapPx(waBase + vec2( waOff.x, -waOff.y)));
      vec4 wa2 = texture2D(uWaterBaseTex, snapPx(waBase + vec2(-waOff.x,  waOff.y)));
      vec4 wa3 = texture2D(uWaterBaseTex, snapPx(waBase + vec2( waOff.x,  waOff.y)));

      float v0 = step(0.14, wa0.a);
      float v1 = step(0.14, wa1.a);
      float v2 = step(0.14, wa2.a);
      float v3 = step(0.14, wa3.a);
      float vSum = v0 + v1 + v2 + v3;

      isWaterAsciiCell = true;
      if (vSum >= 1.0) {
        vec3 waLin = (wa0.rgb * v0 + wa1.rgb * v1 + wa2.rgb * v2 + wa3.rgb * v3) / max(vSum, 1.0);

        // Pick the directional glyph code from the brightest valid tap inside the coarse cell
        // so curving rock/player wake arcs never break up across 10-12px cells.
        float l0 = v0 > 0.5 ? dot(wa0.rgb, LUMA) : -1.0;
        float l1 = v1 > 0.5 ? dot(wa1.rgb, LUMA) : -1.0;
        float l2 = v2 > 0.5 ? dot(wa2.rgb, LUMA) : -1.0;
        float l3 = v3 > 0.5 ? dot(wa3.rgb, LUMA) : -1.0;
        float bestL = l0;
        float bestAlpha = wa0.a;
        vec3 bestRgb = wa0.rgb;
        if (l1 > bestL) { bestL = l1; bestAlpha = wa1.a; bestRgb = wa1.rgb; }
        if (l2 > bestL) { bestL = l2; bestAlpha = wa2.a; bestRgb = wa2.rgb; }
        if (l3 > bestL) { bestL = l3; bestAlpha = wa3.a; bestRgb = wa3.rgb; }

        // Preserve peak wake energy while averaging calm pockets smoothly.
        vec3 waPeakLin = mix(waLin, max(waLin, bestRgb), 0.65);
        bool isHighDetailWater = bestAlpha > 0.90;

        vec3 waTn = applyChiaroscuroRgb(tonemap(waPeakLin * (isHighDetailWater ? 1.18 : 1.38) * waterExp));
        float waL = dot(waTn, LUMA);
        float dirCol = clamp(floor((bestAlpha - 0.155) / 0.09), 0.0, 7.0);
        bool isActiveWake = (!isHighDetailWater) && (dirCol >= 3.5);

        // Keep calm pockets dark & sparse; drop cells below shadowBlackCrush cleanly to empty space over #000000.
        float wBP = isHighDetailWater
          ? max(0.035, uBlackPoint * 0.65)
          : (isActiveWake ? 0.045 : 0.095);
        wBP = max(wBP, uShadowBlackCrush * (isActiveWake ? 0.72 : 0.92));
        float glyphVis = smoothstep(wBP, wBP + (isActiveWake ? 0.05 : 0.08), waL);

        if (glyphVis > 0.005) {
          float waLGlyph = glyphShoulder(waL);
          float wMapped = clamp((waLGlyph - wBP) / max(0.08, 0.72 - wBP), 0.0, 1.0);
          wMapped = quantizeTone(wMapped, activeToneSteps);
          float waGlyph;
          if (isHighDetailWater) {
            if (uAsciiStyleMode == 4) {
              waGlyph = sampleGlyphSmooth(9.0, wMapped, waCellUv, waCellSize, uGlyphSmoothing * 0.28, 0.42, 0.58);
            } else {
              waGlyph = sampleGlyph(1.0, wMapped, waCellUv, waCellSize);
            }
          } else if (uAsciiStyleMode == 2) {
            // Material Ramps: dedicated horizontal wave glyphs (_, -, ~, =) on Row 8.
            waGlyph = sampleGlyphSmooth(8.0, wMapped, waCellUv, waCellSize, uGlyphSmoothing * 0.45, 0.38, 0.62);
          } else if (uAsciiStyleMode == 3) {
            float waInBounds;
            vec2 waPadUv = applyTerminalPad(waCellUv, waInBounds);
            waGlyph = waInBounds * sampleGlyphAASmooth(2.0, dirCol, waPadUv, waCellSize, uGlyphSmoothing * 0.25);
          } else {
            waGlyph = sampleGlyphAA(2.0, dirCol, waCellUv, waCellSize);
          }
          vec3 chroma = waTn / max(max(waTn.r, max(waTn.g, waTn.b)), 0.001);
          vec3 fg = mix(waTn, chroma, isHighDetailWater ? 0.22 : 0.36);
          fg = mix(fg, vec3(0.92, 0.96, 1.0), smoothstep(isHighDetailWater ? 0.78 : 0.64, 0.95, waL));
          fg *= isHighDetailWater
            ? mix(0.40, 1.04, pow(wMapped, 1.08))
            : mix(0.32, 1.24, pow(wMapped, 1.02));
          if (uSpecularGlint > 0.001) {
            float waterGlint = smoothstep(0.76, 0.94, waL) * uSpecularGlint;
            fg += vec3(0.24, 0.30, 0.38) * waterGlint;
          }
          if (uLightningFlash > 0.001) {
            float rippleCatch = isActiveWake ? (0.34 + 0.46 * wMapped) : (0.14 + 0.34 * wMapped);
            fg += vec3(0.52, 0.68, 0.92) * uLightningFlash * rippleCatch;
          }
          float waFgL = dot(fg, LUMA);
          if (waFgL > 1.12) {
            fg *= 1.12 / max(waFgL, 0.0001);
          }
          float glyphOpacity = isHighDetailWater
            ? 0.86
            : (isActiveWake ? mix(0.55, 0.96, smoothstep(0.10, 0.55, wMapped)) : mix(0.22, 0.68, wMapped));
          waterAsciiOut = mix(waterBacking, fg, waGlyph * glyphVis * glyphOpacity);
        }
      }
    }

    vec3 baseCol = (uWaterMode == 1)
      ? (isWaterAsciiCell ? waterAsciiOut : groundSmoothOut)
      : (isWaterPixel ? waterSmoothCol + vec3(0.52, 0.68, 0.92) * uLightningFlash * (0.10 + 0.22 * dot(waterSmoothCol, LUMA)) : groundSmoothOut);

    // ------------------------------------------------------------
    // 3. FINE TYPOGRAPHIC GRASS & FLOWERS (\ | / ' , o * ·)
    //    When uUnifiedFoliage > 0.5, route grass & wildflowers strictly through the
    //    locked monospace uWorldCell grid using Row 10 foliage/flower glyphs.
    // ------------------------------------------------------------
    vec3 bg = baseCol;
    if (uUnifiedFoliage > 0.5) {
      if (!isWaterPixel) {
        vec2 gCellSize = quantizeCell(uWorldCell);
        vec2 gCellUv;
        vec2 gBase;
        evalLockedGrid(uWorldAnchorPx, gCellSize, gCellUv, gBase);
        vec2 gOff = gCellSize * 0.24;

        // 5-tap cell sample (4 corners + center) so pinpoint wildflowers never slip between taps.
        vec4 gSC = texture2D(uGrassTex, clampPx(gBase));
        vec4 gS0 = texture2D(uGrassTex, clampPx(gBase + vec2(-gOff.x, -gOff.y)));
        vec4 gS1 = texture2D(uGrassTex, clampPx(gBase + vec2( gOff.x, -gOff.y)));
        vec4 gS2 = texture2D(uGrassTex, clampPx(gBase + vec2(-gOff.x,  gOff.y)));
        vec4 gS3 = texture2D(uGrassTex, clampPx(gBase + vec2( gOff.x,  gOff.y)));

        // GrassLayer tags flowers with alpha = 1.0 (> 0.88) and grass blades with alpha = 0.70.
        float flBestL = -1.0;
        vec3 flCol = vec3(0.0);
        if (gSC.a > 0.88) { float l = dot(gSC.rgb, LUMA); if (l > flBestL) { flBestL = l; flCol = gSC.rgb; } }
        if (gS0.a > 0.88) { float l = dot(gS0.rgb, LUMA); if (l > flBestL) { flBestL = l; flCol = gS0.rgb; } }
        if (gS1.a > 0.88) { float l = dot(gS1.rgb, LUMA); if (l > flBestL) { flBestL = l; flCol = gS1.rgb; } }
        if (gS2.a > 0.88) { float l = dot(gS2.rgb, LUMA); if (l > flBestL) { flBestL = l; flCol = gS2.rgb; } }
        if (gS3.a > 0.88) { float l = dot(gS3.rgb, LUMA); if (l > flBestL) { flBestL = l; flCol = gS3.rgb; } }

        float gWeightC = gSC.a > 0.15 ? 1.0 : 0.0;
        float gWeight0 = gS0.a > 0.15 ? 1.0 : 0.0;
        float gWeight1 = gS1.a > 0.15 ? 1.0 : 0.0;
        float gWeight2 = gS2.a > 0.15 ? 1.0 : 0.0;
        float gWeight3 = gS3.a > 0.15 ? 1.0 : 0.0;
        float gWeightSum = gWeightC + gWeight0 + gWeight1 + gWeight2 + gWeight3;

        if (flBestL >= 0.0 || gWeightSum >= 1.0) {
          vec2 gCellId = floor((gBase - uWorldOriginPx) / gCellSize);
          float gCellHash = staticHash(gCellId);
          vec2 gGlyphUv = gCellUv;
          float gPadMask = 1.0;
          if (uAsciiStyleMode == 3) {
            gGlyphUv = applyTerminalPad(gCellUv, gPadMask);
          }

          if (flBestL >= 0.0) {
            // Crisp high-contrast wildflower glyph (*, +, o) with vivid wildflower tint preserved.
            float flGlyph = gPadMask * sampleFlowerGlyph(gCellHash, gGlyphUv, gCellSize, uGlyphSmoothing * 0.22);
            vec3 flInk = flCol * 1.18;
            float flInkL = dot(flInk, LUMA);
            if (flInkL > 1.08) flInk *= 1.08 / max(flInkL, 0.0001);
            vec3 flBacking = mix(baseCol, groundSmoothOut * 0.72, 0.45);
            bg = mix(flBacking, flInk, flGlyph);
          } else {
            vec3 gAvg = ((
              gSC.rgb * gWeightC +
              gS0.rgb * gWeight0 +
              gS1.rgb * gWeight1 +
              gS2.rgb * gWeight2 +
              gS3.rgb * gWeight3
            ) / max(gWeightSum, 1.0)) * expScale;
            float gAvgL = dot(gAvg, LUMA);
            if (gAvgL > 1.10) gAvg *= 1.10 / max(gAvgL, 0.0001);
            float gCov = gWeightSum * 0.20;
            float fL = dot(gAvg, LUMA);
            if (fL < uShadowBlackCrush * 0.50) {
              bg = mix(baseCol, vec3(0.0), clamp(gCov * 1.35, 0.0, 1.0));
            } else {
              float windWave = sin(
                uTime * max(0.25, uWindSpeed) * 2.35 +
                gCellId.x * 0.21 +
                gCellId.y * 0.16 +
                gCellHash * 6.28318
              );
              float baseMapped = clamp((fL - uBlackPoint * 0.45) / max(0.08, 0.62 - uBlackPoint * 0.45), 0.04, 0.96);
              float jitterAmt = (uAsciiStyleMode == 4) ? max(0.14, uAsciiGlyphJitter) : 0.14;
              float fMapped = clamp(baseMapped + windWave * 0.085 + (gCellHash - 0.5) * jitterAmt, 0.02, 1.0);
              fMapped = quantizeTone(fMapped, activeToneSteps);

              float fGlyph = gPadMask * sampleFoliageGlyph(fMapped, gGlyphUv, gCellSize, uGlyphSmoothing * 0.28);
              vec3 fInk = gAvg * (1.14 + max(0.0, windWave) * 0.08);
              vec3 gBacking = mix(baseCol * 0.74, groundSmoothOut * 0.58, 0.45);
              vec3 grassCellCol = mix(gBacking, fInk, fGlyph);
              bg = mix(baseCol, grassCellCol, clamp(gCov * 1.35, 0.0, 1.0));
            }
          }
        }
      }
    } else {
      vec4 grassSample = texture2D(uGrassTex, vUv);
      vec3 grassExposed = grassSample.rgb * mix(1.0, expScale, 0.72);
      float grassL = dot(grassExposed, LUMA);
      if (grassL > 1.12) {
        grassExposed *= 1.12 / max(grassL, 0.0001);
        grassL = 1.12;
      }
      float grassCrush = uShadowBlackCrush > 0.001
        ? smoothstep(uShadowBlackCrush * 0.35, uShadowBlackCrush * 0.70, grassL)
        : 1.0;
      bg = mix(baseCol, grassExposed * grassCrush, grassSample.a);
      if ((uAsciiStyleMode == 2 || uAsciiStyleMode == 3) && !isWaterPixel) {
        vec2 gCellSize = quantizeCell(uWorldCell);
        vec2 gCellUv;
        vec2 gBase;
        evalLockedGrid(uWorldAnchorPx, gCellSize, gCellUv, gBase);
        vec2 gOff = gCellSize * 0.24;
        vec4 gS0 = texture2D(uGrassTex, clampPx(gBase + vec2(-gOff.x, -gOff.y)));
        vec4 gS1 = texture2D(uGrassTex, clampPx(gBase + vec2( gOff.x, -gOff.y)));
        vec4 gS2 = texture2D(uGrassTex, clampPx(gBase + vec2(-gOff.x,  gOff.y)));
        vec4 gS3 = texture2D(uGrassTex, clampPx(gBase + vec2( gOff.x,  gOff.y)));
        float gAlphaSum = gS0.a + gS1.a + gS2.a + gS3.a;
        if (gAlphaSum > 0.35) {
          vec3 gAvg = (gS0.rgb * gS0.a + gS1.rgb * gS1.a + gS2.rgb * gS2.a + gS3.rgb * gS3.a) / gAlphaSum;
          // Preserve crisp wildflower blooms if any tap in the cell is a bright floral pop.
          vec3 gPeak = max(max(gS0.rgb, gS1.rgb), max(gS2.rgb, gS3.rgb));
          float peakL = dot(gPeak, LUMA);
          float avgL = dot(gAvg, LUMA);
          bool isFlowerCell = (peakL > avgL * 1.48 && peakL > 0.36);
          vec3 foliageCol = isFlowerCell ? gPeak : gAvg;
          float fL = dot(foliageCol, LUMA);
          float fMapped = quantizeTone(clamp((fL - uBlackPoint * 0.5) / max(0.08, 0.85 - uBlackPoint * 0.5), 0.08, 1.0), activeToneSteps);
          float fGlyph;
          if (uAsciiStyleMode == 2) {
            // Material Ramps: organic foliage strokes (, ' ; " v *) on Row 7.
            fGlyph = sampleGlyphSmooth(7.0, isFlowerCell ? 0.96 : fMapped, gCellUv, gCellSize, uGlyphSmoothing * 0.35, 0.38, 0.62);
          } else {
            // Bold Terminal: crisp padded organic/terminal ink strokes.
            float fInBounds;
            vec2 fPadUv = applyTerminalPad(gCellUv, fInBounds);
            fGlyph = fInBounds * sampleGlyphSmooth(7.0, isFlowerCell ? 0.96 : fMapped, fPadUv, gCellSize, uGlyphSmoothing * 0.20, 0.42, 0.58);
          }
          vec3 fInk = isFlowerCell ? foliageCol * 1.12 : foliageCol * (uAsciiStyleMode == 3 ? 1.16 : 1.06);
          vec3 grassCellCol = mix(groundSmoothOut * 0.78, fInk, fGlyph);
          bg = mix(baseCol, grassCellCol, clamp(gAlphaSum * 0.35, 0.0, 1.0));
        }
      }
    }

    // ------------------------------------------------------------
    // 4. BLACK BLOOM DARK HALO (Softly darkens ground, grass & water behind solids/chars)
    // ------------------------------------------------------------
    float blackHalo = texture2D(uBlackBloomTex, vUv).r;
    float haloDarken = clamp(blackHalo * uBlackBloomStrength, 0.0, 0.94);
    bg = mix(bg * (1.0 - haloDarken), vec3(0.007, 0.010, 0.018) * (1.0 - haloDarken * 0.72), haloDarken * 0.16);

    // ------------------------------------------------------------
    // 5. WORLD ASSETS (1x Coarse Ruins/Buildings/Trees on Row 0/9, Continuous World-Locked)
    // ------------------------------------------------------------
    vec4 wS0 = texture2D(uWorldTex, clampPx(wBase + vec2(-wOff.x, -wOff.y)));
    vec4 wS1 = texture2D(uWorldTex, clampPx(wBase + vec2( wOff.x, -wOff.y)));
    vec4 wS2 = texture2D(uWorldTex, clampPx(wBase + vec2(-wOff.x,  wOff.y)));
    vec4 wS3 = texture2D(uWorldTex, clampPx(wBase + vec2( wOff.x,  wOff.y)));
    vec3 wCol = (wS0.rgb + wS1.rgb + wS2.rgb + wS3.rgb) * 0.25;
    float wAlpha = (wS0.a + wS1.a + wS2.a + wS3.a) * 0.25;

    // Sample all 4 symmetric corners of the world mask (matching wS0..wS3) so diagonal
    // building & tree edges never flicker between solid and translucent during panning.
    float wMaskB = max(
      texture2D(uWorldMaskTex, clampPx(wBase)).b,
      max(
        max(
          texture2D(uWorldMaskTex, clampPx(wBase + vec2(-wOff.x, -wOff.y))).b,
          texture2D(uWorldMaskTex, clampPx(wBase + vec2( wOff.x, -wOff.y))).b
        ),
        max(
          texture2D(uWorldMaskTex, clampPx(wBase + vec2(-wOff.x,  wOff.y))).b,
          texture2D(uWorldMaskTex, clampPx(wBase + vec2( wOff.x,  wOff.y))).b
        )
      )
    );

    // Solid world geometry has both worldMask.b and opaque alpha; translucent canopy
    // (skipDepthPrepass) has wMask.b == 0 and partial alpha so it blends see-through.
    bool isSolidWorld = (wMaskB > 0.2) && (wAlpha > 0.22);
    bool isTranslucentWorld = (!isSolidWorld) && (wAlpha > 0.03);

    vec3 comp = bg;
    if (isSolidWorld || isTranslucentWorld) {
      vec3 wTn = applyChiaroscuroRgb(tonemap(wCol * 1.18 * expScale));
      float wL = dot(wTn, LUMA);
      // Only keep the legacy 0.16 floor lift when Shadow Black-Crush is dialed fully off.
      if (isSolidWorld && uShadowBlackCrush < 0.01 && wL < 0.16 && wAlpha > 0.35) {
        float liftFactor = 0.16 / max(wL, 0.04);
        wTn = mix(vec3(0.14, 0.16, 0.18), wTn * liftFactor, smoothstep(0.02, 0.10, wL));
        wL = dot(wTn, LUMA);
      }
      vec3 baseBacking = uAsciiStyleMode == 3
        ? mix(vec3(0.005, 0.007, 0.012), uBgColor * 0.62, 0.44)
        : mix(vec3(0.009, 0.012, 0.019), uBgColor * 0.90, 0.50);
      vec3 cellBacking = isSolidWorld
        ? mix(baseBacking, vec3(0.0), smoothstep(0.0, 0.06, uShadowBlackCrush))
        : bg;
      vec3 worldAsciiOut = cellBacking;

      // Zero-extra-tap architectural silhouette & bevel relief rim-pop from the 4 already-sampled corners.
      float wRimEdge = isSolidWorld ? smoothstep(0.96, 0.42, wAlpha) : 0.0;
      float wl0 = dot(wS0.rgb, LUMA);
      float wl1 = dot(wS1.rgb, LUMA);
      float wl2 = dot(wS2.rgb, LUMA);
      float wl3 = dot(wS3.rgb, LUMA);
      float wCornerSpan = max(max(wl0, wl1), max(wl2, wl3)) - min(min(wl0, wl1), min(wl2, wl3));
      float wLitGate = smoothstep(0.10, 0.38, wL) * (1.0 - smoothstep(0.72, 0.94, wL));
      float wReliefPop = isSolidWorld
        ? clamp(wRimEdge * 0.14 + smoothstep(0.06, 0.36, wCornerSpan) * 0.09, 0.0, 0.20) * wLitGate
        : 0.0;

      bool wEdgeHit = false;
      float wContourCol = 0.0;
      if (useEdgeOutline && isSolidWorld) {
        float wEdgeMag;
        evalSobelEdge(uWorldTex, wBase, wCellSize, wEdgeMag, wContourCol);
        wEdgeHit = wEdgeMag > edgeThresh;
      }

      float worldCutoff = max(uBlackPoint * 0.65, uShadowBlackCrush);
      if (wL >= worldCutoff || wEdgeHit) {
        float wLGlyph = worldGlyphShoulder(wL);
        if ((uAsciiStyleMode == 0 || uAsciiStyleMode == 1 || uAsciiStyleMode == 4) && uAsciiGlyphJitter > 0.0005) {
          // World-anchored per-cell deterministic hash (zero swimming during camera motion).
          vec2 wCellId = floor((wBase - uWorldOriginPx) / wCellSize);
          float wJitter = (staticHash(wCellId) - 0.5) * uAsciiGlyphJitter;
          wLGlyph = clamp(wLGlyph + wJitter, worldCutoff + 0.01, 0.86);
        }
        float mapped = clamp((wLGlyph - worldCutoff) / max(0.05, 0.86 - worldCutoff), 0.0, 1.0);
        mapped = quantizeTone(mapped, activeToneSteps);
        // Increase glyphSmoothing specifically in the top luminance band (wL > 0.65) so bright
        // Level 5 sunlit stone blends smoothly instead of shimmering between the brightest glyphs.
        float hiBand = smoothstep(0.65, 0.92, wL);
        float worldSmooth = clamp(uGlyphSmoothing + hiBand * 0.28, 0.0, 1.0);
        float bandLo = mix(0.36, 0.16, hiBand);
        float bandHi = mix(0.64, 0.84, hiBand);

        float gAlpha;
        if (wEdgeHit) {
          if (uAsciiStyleMode == 3) {
            float eInBounds;
            vec2 ePadUv = applyTerminalPad(wCellUv, eInBounds);
            gAlpha = eInBounds * sampleGlyphAASmooth(5.0, wContourCol, ePadUv, wCellSize, uGlyphSmoothing * 0.22);
          } else {
            gAlpha = sampleGlyphAASmooth(5.0, wContourCol, wCellUv, wCellSize, uGlyphSmoothing * 0.35);
          }
        } else if (uAsciiStyleMode == 2) {
          // Material Ramps: structural stone/ruin glyphs (# = [ ] + : .) on Row 6.
          gAlpha = sampleGlyphSmooth(6.0, mapped, wCellUv, wCellSize, worldSmooth * 0.65, 0.36, 0.64);
        } else if (uAsciiStyleMode == 3) {
          // Bold Terminal: stepped ink bands + crisp cell border breathing room.
          gAlpha = sampleBoldTerminal(mapped, wCellUv, wCellSize, uGlyphSmoothing * 0.22);
        } else if (uAsciiStyleMode == 4) {
          // Alphanumeric Ink: crisp luminance-ordered monospace letterforms on Row 9.
          gAlpha = sampleGlyphSmooth(9.0, mapped, wCellUv, wCellSize, uGlyphSmoothing * 0.28, 0.42, 0.58);
        } else {
          gAlpha = sampleGlyphSmooth(0.0, mapped, wCellUv, wCellSize, worldSmooth, bandLo, bandHi);
        }

        vec3 chroma = wTn / max(max(wTn.r, max(wTn.g, wTn.b)), 0.001);
        vec3 fg = mix(wTn, chroma, uAsciiStyleMode == 3 ? 0.42 : (uAsciiStyleMode == 4 ? 0.38 : 0.34));
        fg = mix(fg, vec3(0.96, 0.98, 1.0), smoothstep(0.75, 0.96, wL));
        float gain = mix(0.24, 1.14, pow(mapped, 1.12));
        if (wEdgeHit) {
          // Keep directional contour strokes crisp and readable along silhouettes.
          gain = max(gain, mix(0.55, 1.08, clamp(uAsciiEdgeStrength, 0.0, 1.0)));
        } else if (uAsciiStyleMode == 3) {
          gain = mix(0.32, 1.18, pow(mapped, 1.0));
        } else if (uAsciiStyleMode == 4) {
          gain = mix(0.28, 1.18, pow(mapped, 1.06));
        }
        fg *= gain * (1.0 + wReliefPop);
        if (uSpecularGlint > 0.001) {
          float stoneGlint = smoothstep(0.76, 0.95, wL) * uSpecularGlint;
          fg += vec3(0.22, 0.28, 0.36) * stoneGlint;
        }
        if (uLightningFlash > 0.001) {
          float wFlashCatch = (0.14 + 0.38 * mapped + wRimEdge * 0.22);
          fg = min(fg + vec3(0.52, 0.68, 0.92) * uLightningFlash * wFlashCatch, vec3(0.96, 0.98, 1.0));
        }
        float wFgL = dot(fg, LUMA);
        if (wFgL > 1.12) {
          fg *= 1.12 / max(wFgL, 0.0001);
        }
        worldAsciiOut = mix(cellBacking, fg, gAlpha);
      }

      if (isSolidWorld) {
        if (uOuterEdgeDarkening > 0.01) {
          float wDepthSeam = evalDepthSeam(uWorldDepthTex, wBase, wCellSize, 0.0082);
          float wSeamMix = wDepthSeam * clamp(uOuterEdgeDarkening * 0.86, 0.0, 0.90);
          worldAsciiOut = mix(worldAsciiOut, vec3(0.003, 0.005, 0.009), wSeamMix);
        }
        comp = worldAsciiOut;
      } else {
        comp = mix(bg, worldAsciiOut, clamp(wAlpha * 1.45, 0.0, 0.55));
      }
    }

    // ------------------------------------------------------------
    // 6. MIXED-MATERIAL 2x CHARACTER COMPOSITING (Zero Extra Passes!)
    //    charMaskRT channels:
    //      R = 1.0 -> Metal / Armor / Helm / Sabatons / Weapons (2x Forged-Symbol ASCII)
    //      G = 1.0 -> Cloth Cape / Hood / Chest Stole / Pleated Surcoat
    //                 (uCapeFinishMode 0 = Velvet Smooth, 1 = Flowing ASCII Weave, 2 = Full ASCII Drapery)
    //      B = 1.0 -> Obsidian Ribbed Leather Limbs (Smooth High-Res Shaded 3D Leather)
    //      A = 1.0 -> Player (player-locked uCharAnchorPx), A = 0.5 -> Enemies/NPCs (world-locked)
    // ------------------------------------------------------------
    vec4 pxCharMask = texture2D(uCharMaskTex, snapPx(gl_FragCoord.xy));
    float pxMaskMax = max(pxCharMask.r, max(pxCharMask.g, pxCharMask.b));
    bool pxIsSolidChar = (pxCharMask.a > 0.22) && (pxMaskMax > 0.22);
    bool pxIsCloth = pxIsSolidChar && (pxCharMask.g > pxCharMask.r) && (pxCharMask.g >= pxCharMask.b);
    bool pxIsLeather = pxIsSolidChar && (pxCharMask.b > pxCharMask.r) && (pxCharMask.b > pxCharMask.g);

    vec2 cCellSize = quantizeCell(uCharCell);
    vec2 cOff = cCellSize * 0.25;

    vec2 pCellUv;
    vec2 pBase;
    evalLockedGrid(uCharAnchorPx, cCellSize, pCellUv, pBase);

    float pMaskA = max(
      texture2D(uCharMaskTex, clampPx(pBase)).a,
      max(
        max(
          texture2D(uCharMaskTex, clampPx(pBase + vec2(-cOff.x, -cOff.y))).a,
          texture2D(uCharMaskTex, clampPx(pBase + vec2( cOff.x, -cOff.y))).a
        ),
        max(
          texture2D(uCharMaskTex, clampPx(pBase + vec2(-cOff.x,  cOff.y))).a,
          texture2D(uCharMaskTex, clampPx(pBase + vec2( cOff.x,  cOff.y))).a
        )
      )
    );

    bool isPlayerChar = pMaskA > 0.75;
    vec2 cCellUv;
    vec2 cBase;
    if (isPlayerChar) {
      cCellUv = pCellUv;
      cBase = pBase;
    } else {
      evalLockedGrid(uWorldAnchorPx, cCellSize, cCellUv, cBase);
    }

    vec4 mC = texture2D(uCharMaskTex, clampPx(cBase));
    vec4 m0 = texture2D(uCharMaskTex, clampPx(cBase + vec2(-cOff.x, -cOff.y)));
    vec4 m1 = texture2D(uCharMaskTex, clampPx(cBase + vec2( cOff.x, -cOff.y)));
    vec4 m2 = texture2D(uCharMaskTex, clampPx(cBase + vec2(-cOff.x,  cOff.y)));
    vec4 m3 = texture2D(uCharMaskTex, clampPx(cBase + vec2( cOff.x,  cOff.y)));
    float amC = evalAsciiCharMask(mC);
    float am0 = evalAsciiCharMask(m0);
    float am1 = evalAsciiCharMask(m1);
    float am2 = evalAsciiCharMask(m2);
    float am3 = evalAsciiCharMask(m3);
    float cMaskPresent = max(amC, max(max(am0, am1), max(am2, am3)));

    // 2x2 sub-cell box filter across charRT (LinearFilter) to smooth sharp moving highlights.
    vec4 cS0 = texture2D(uCharTex, clampPx(cBase + vec2(-cOff.x, -cOff.y)));
    vec4 cS1 = texture2D(uCharTex, clampPx(cBase + vec2( cOff.x, -cOff.y)));
    vec4 cS2 = texture2D(uCharTex, clampPx(cBase + vec2(-cOff.x,  cOff.y)));
    vec4 cS3 = texture2D(uCharTex, clampPx(cBase + vec2( cOff.x,  cOff.y)));
    vec3 cSum = cS0.rgb + cS1.rgb + cS2.rgb + cS3.rgb;
    float cAlpha = (cS0.a + cS1.a + cS2.a + cS3.a) * 0.25;

    bool isSolidCharAscii = (!pxIsCloth) && (!pxIsLeather) && (cMaskPresent > 0.22) && (cAlpha > 0.12);
    bool isSolidChar = isSolidCharAscii || pxIsCloth || pxIsLeather;
    // Prevent translucent VFX branch from firing on opaque cloth or leather cape/leg edge cells.
    float anyMaskInCell = max(mC.a, max(max(m0.a, m1.a), max(m2.a, m3.a)));
    bool isCharVfx = (!isSolidChar) && (!pxIsSolidChar) && (anyMaskInCell < 0.22) && (cAlpha > 0.04);
    float charSmooth = clamp(uGlyphSmoothing + 0.20, 0.0, 1.0);

    if (pxIsCloth || pxIsLeather) {
      // Pixel-exact Cloth (cape/hood/stole/pleated surcoat) OR deep obsidian Ribbed Leather limbs.
      // Preserves the quarter-res black bloom outer silhouette halo already applied to bg underneath.
      vec4 rawChar = texture2D(uCharTex, vUv);
      vec3 smoothLin = rawChar.rgb * (pxIsLeather ? 0.78 : 1.18);
      vec3 smoothTn = tonemap(smoothLin);
      float sL = dot(smoothTn, LUMA);
      float sCurveL = pxIsLeather
        ? pow(clamp(sL, 0.0, 1.0), 1.38)
        : mix(sL, sL * sL * (3.0 - 2.0 * clamp(sL, 0.0, 1.0)), 0.22);
      vec3 smoothCol = smoothTn * (sCurveL / max(sL, 0.0005));
      // Keep deep indigo/charcoal cloth rich and dark obsidian leather grounded & sleek.
      vec3 sGray = vec3(dot(smoothCol, LUMA));
      smoothCol = mix(sGray, smoothCol, pxIsCloth ? 1.22 : 1.04);

      if (pxIsCloth && uCapeFinishMode >= 1) {
        // Flowing ASCII-based cloth compositing (Row 12 drapery ramp: ' :;|/\|!iIl|+=-=#%88##@@##')
        // locked cleanly to the character's screen anchor at full legible character cell resolution
        // so vertical drapery glyphs trace every 3D fold without collapsing into tiny dots.
        bool isFullAsciiCloth = (uCapeFinishMode == 2);
        vec2 clCellSize = cCellSize;
        vec2 clAnchor = (pxCharMask.a > 0.75) ? uCharAnchorPx : uWorldAnchorPx;
        vec2 clCellUv;
        vec2 clBase;
        evalLockedGrid(clAnchor, clCellSize, clCellUv, clBase);

        // Blend cell-center shading (only when cell center is also cloth, preventing armor bleed)
        // with pixel-local fold shading so deep vertical drapery pleats remain razor-sharp.
        vec4 clCenterMask = texture2D(uCharMaskTex, clampPx(clBase));
        bool clCenterIsCloth = (clCenterMask.a > 0.22) && (clCenterMask.g > clCenterMask.r);
        vec3 clSampleCol = smoothCol;
        if (clCenterIsCloth) {
          vec3 clCellTn = tonemap(texture2D(uCharTex, clampPx(clBase)).rgb * 1.18);
          clSampleCol = mix(smoothCol, clCellTn, isFullAsciiCloth ? 0.65 : 0.42);
        }
        float clL = dot(clSampleCol, LUMA);
        float clMapped = clamp(pow(clamp(clL * 1.55, 0.0, 1.0), 0.86), 0.14, 0.96);
        clMapped = quantizeTone(clMapped, activeToneSteps);
        float clGlyph = sampleGlyphSmooth(
          12.0,
          clMapped,
          clCellUv,
          clCellSize,
          uGlyphSmoothing * 0.24,
          0.36,
          0.64
        );

        vec3 clChroma = clSampleCol / max(max(clSampleCol.r, max(clSampleCol.g, clSampleCol.b)), 0.001);
        vec3 clInk = mix(clSampleCol * 1.44, clChroma * clamp(clL * 1.42 + 0.08, 0.14, 0.86), 0.22);
        clInk *= mix(0.46, 1.18, clMapped);
        vec3 clBacking = isFullAsciiCloth
          ? vec3(0.006, 0.008, 0.014)
          : smoothCol * 0.38;
        smoothCol = mix(clBacking, clInk, clGlyph * (isFullAsciiCloth ? 0.96 : 0.84));
      }

      if (uLightningFlash > 0.001) {
        float lCatch = pxIsLeather ? (0.08 + 0.24 * sL) : (0.10 + 0.22 * sL);
        smoothCol = min(smoothCol + vec3(0.52, 0.68, 0.92) * uLightningFlash * lCatch, vec3(0.96, 0.98, 1.0));
      }
      float smOutL = dot(smoothCol, LUMA);
      if (smOutL > 1.05) {
        smoothCol *= 1.05 / max(smOutL, 0.0001);
      }
      comp = mix(comp, smoothCol, smoothstep(0.06, 0.86, rawChar.a));
    } else if (isSolidCharAscii) {
      // Weight ASCII color taps by ASCII-masked corners so adjacent dark cloth never dims silver armor edges.
      float mwSum = am0 + am1 + am2 + am3;
      vec3 cAvg = mwSum > 0.5
        ? (cS0.rgb * am0 + cS1.rgb * am1 + cS2.rgb * am2 + cS3.rgb * am3) / mwSum
        : cSum * 0.25;
      // Gentle specular shoulder on enemy/NPC armor (e.g. The Ronin) so moving blades and
      // shoulders transition smoothly across 2x world-locked cells without glyph popping.
      if (!isPlayerChar) {
        float rawLuma = dot(cAvg, LUMA);
        if (rawLuma > 0.001) {
          float shoulderLuma = rawLuma / (1.0 + rawLuma * 0.35);
          cAvg *= shoulderLuma / rawLuma;
        }
      }

      vec3 cTn = tonemap(cAvg * (uCharGlyphMode == 0 ? 1.54 : 1.40));
      float cL = dot(cTn, LUMA);
      vec3 inkBg = uAsciiStyleMode == 3 ? vec3(0.004, 0.006, 0.011) : vec3(0.007, 0.009, 0.015);
      float cBP = uBlackPoint * 0.72;
      // Subtle character contour rim-pop along weapon & armor silhouettes (zero extra taps).
      float cRimEdge = smoothstep(0.95, 0.36, cAlpha);
      float cRimLift = cRimEdge * smoothstep(0.14, 0.52, cL) * (1.0 - smoothstep(0.76, 0.96, cL)) * 0.18;

      bool cEdgeHit = false;
      float cContourCol = 0.0;
      if (useEdgeOutline && uCharGlyphMode != 0) {
        float cEdgeMag;
        evalSobelEdge(uCharTex, cBase, cCellSize, cEdgeMag, cContourCol);
        cEdgeHit = cEdgeMag > edgeThresh * 1.15;
      }

      if (cL >= cBP || cEdgeHit) {
        float cLGlyph = glyphShoulder(cL);
        if (uAsciiStyleMode == 4 && uAsciiGlyphJitter > 0.0005) {
          vec2 cOrigin = isPlayerChar ? uCharOriginPx : uWorldOriginPx;
          vec2 cCellId = floor((cBase - cOrigin) / cCellSize);
          float cJitter = (staticHash(cCellId) - 0.5) * uAsciiGlyphJitter * (uCharGlyphMode == 0 ? 0.35 : 0.70);
          cLGlyph = clamp(cLGlyph + cJitter, cBP + 0.01, 0.74);
        }
        float ceilingL = (uCharGlyphMode == 0) ? 0.66 : 0.74;
        float mapped = clamp((cLGlyph - cBP) / max(0.05, ceilingL - cBP), 0.0, 1.0);
        if (uCharGlyphMode == 0) {
          mapped = pow(mapped, 0.84);
        }
        mapped = quantizeTone(mapped, activeToneSteps);

        float gAlpha;
        if (cEdgeHit) {
          if (uAsciiStyleMode == 3) {
            float ceInBounds;
            vec2 cePadUv = applyTerminalPad(cCellUv, ceInBounds);
            gAlpha = ceInBounds * sampleGlyphAASmooth(5.0, cContourCol, cePadUv, cCellSize, uGlyphSmoothing * 0.20);
          } else {
            gAlpha = sampleGlyphAASmooth(5.0, cContourCol, cCellUv, cCellSize, uGlyphSmoothing * 0.30);
          }
        } else if (uCharGlyphMode == 0) {
          // Forged-Metal Symbol Ramp (Row 11: ' .:-/\()680&%@#') for gleaming plate, helms & blades.
          if (uAsciiStyleMode == 3) {
            float fmInBounds;
            vec2 fmPadUv = applyTerminalPad(cCellUv, fmInBounds);
            gAlpha = fmInBounds * sampleGlyphSmooth(11.0, mapped, fmPadUv, cCellSize, uGlyphSmoothing * 0.20, 0.38, 0.62);
          } else {
            gAlpha = sampleGlyphSmooth(11.0, mapped, cCellUv, cCellSize, uGlyphSmoothing * 0.24, 0.38, 0.62);
          }
        } else if (uAsciiStyleMode == 2) {
          // Material Ramps: crisp high-contrast character & weapon silhouettes on Row 1.
          gAlpha = sampleGlyphSmooth(1.0, mapped, cCellUv, cCellSize, charSmooth * 0.45, 0.32, 0.68);
        } else if (uAsciiStyleMode == 3) {
          // Bold Terminal: crisp padded character ink.
          gAlpha = sampleBoldTerminal(mapped, cCellUv, cCellSize, uGlyphSmoothing * 0.20);
        } else if (uAsciiStyleMode == 4) {
          // Alphanumeric Ink: crisp monospace alphanumeric character ink on Row 9.
          gAlpha = sampleGlyphSmooth(9.0, mapped, cCellUv, cCellSize, uGlyphSmoothing * 0.24, 0.40, 0.60);
        } else {
          gAlpha = sampleGlyphSmooth(1.0, mapped, cCellUv, cCellSize, charSmooth, 0.22, 0.78);
        }

        vec3 chroma = cTn / max(max(cTn.r, max(cTn.g, cTn.b)), 0.001);
        vec3 fg = mix(cTn, chroma, uAsciiStyleMode == 2 || uAsciiStyleMode == 3 ? 0.38 : (uAsciiStyleMode == 4 ? 0.36 : 0.28));
        fg = mix(fg, vec3(1.0), smoothstep(isPlayerChar ? 0.64 : 0.72, 0.94, cL));
        float cGain = mix(0.28, 1.24, pow(mapped, 1.06));
        if (cEdgeHit) {
          cGain = max(cGain, mix(0.65, 1.18, clamp(uAsciiEdgeStrength, 0.0, 1.0)));
        } else if (uCharGlyphMode == 0) {
          cGain = mix(0.34, 1.30, pow(mapped, 0.98));
        } else if (uAsciiStyleMode == 2 || uAsciiStyleMode == 3) {
          cGain = mix(0.36, 1.26, pow(mapped, 1.0));
        } else if (uAsciiStyleMode == 4) {
          cGain = mix(0.32, 1.24, pow(mapped, 1.02));
        }
        fg *= cGain * (1.0 + cRimLift);
        if (uLightningFlash > 0.001) {
          float cFlashCatch = 0.12 + 0.28 * mapped + cRimEdge * 0.24;
          fg = min(fg + vec3(0.52, 0.68, 0.92) * uLightningFlash * cFlashCatch, vec3(0.98, 0.99, 1.0));
        }
        comp = mix(inkBg, fg, gAlpha);
      } else {
        comp = inkBg;
      }
    } else if (isCharVfx) {
      // Translucent combat projectiles / rings / telegraphs: preserve unmistakable crimson (#ff3b2f)
      // vs electric cyan (#7ef2ff) saturation even over bright sunlit Level 4/5 flagstones or lightning.
      vec3 vfxLin = cSum * 0.25;
      vec3 vfxTn = tonemap(vfxLin * 1.45);
      float vfxPeak = max(vfxTn.r, max(vfxTn.g, vfxTn.b));
      vec3 vfxChroma = vfxTn / max(vfxPeak, 0.001);
      vec3 vfxVivid = mix(vfxTn, vfxChroma * min(vfxPeak * 1.06, 1.0), 0.28);
      float vfxL = dot(vfxVivid, LUMA);
      float mapped = quantizeTone(clamp(glyphShoulder(vfxL) / 0.80, 0.0, 1.0), activeToneSteps);
      float gAlpha = (uAsciiStyleMode == 3)
        ? sampleBoldTerminal(mapped, cCellUv, cCellSize, uGlyphSmoothing * 0.25)
        : (uAsciiStyleMode == 4
            ? sampleGlyphSmooth(9.0, mapped, cCellUv, cCellSize, uGlyphSmoothing * 0.26, 0.40, 0.60)
            : sampleGlyphSmooth(1.0, mapped, cCellUv, cCellSize, charSmooth, 0.22, 0.78));
      vec3 vfxBlend = mix(comp * 0.18 + vfxVivid * 1.12, vfxVivid * 1.16, clamp(cAlpha * 1.15, 0.0, 1.0));
      comp = mix(comp, vfxBlend, clamp(cAlpha * (0.60 + 0.40 * gAlpha), 0.0, 0.96));
    }

    // ------------------------------------------------------------
    // 6B. COHESIVE ALPHANUMERIC CANOPY FOLIAGE (depth-tested over world & chars)
    //     Quantizes perforated 3D organic canopy volumes through the EXACT same locked 1:2
    //     world cell grid & alphanumeric ink ramp (Row 9: ' .:-rczsvpqdb8BQM#W@') as worldRT,
    //     preserving designated #000000 Fresnel silhouette contours & ragged perforated edges.
    // ------------------------------------------------------------
    float canopyAlpha = 0.0;
    if (uHasCanopy > 0.5) {
      vec2 tOff = wCellSize * 0.22;
      vec4 tS0 = texture2D(uCanopyTex, clampPx(wBase + vec2(-tOff.x, -tOff.y)));
      vec4 tS1 = texture2D(uCanopyTex, clampPx(wBase + vec2( tOff.x, -tOff.y)));
      vec4 tS2 = texture2D(uCanopyTex, clampPx(wBase + vec2(-tOff.x,  tOff.y)));
      vec4 tS3 = texture2D(uCanopyTex, clampPx(wBase + vec2( tOff.x,  tOff.y)));
      float tAlphaSum = tS0.a + tS1.a + tS2.a + tS3.a;
      float tCov = tAlphaSum * 0.25;

      // Only cover cells where perforated canopy clusters actually land (clean ragged holes).
      if (tCov > 0.24) {
        vec3 tLin = (
          tS0.rgb * tS0.a +
          tS1.rgb * tS1.a +
          tS2.rgb * tS2.a +
          tS3.rgb * tS3.a
        ) / max(tAlphaSum, 0.0001);

        vec3 tTn = applyChiaroscuroRgb(tonemap(tLin * 1.18 * expScale));
        float tL = dot(tTn, LUMA);
        float canopyCutoff = max(uBlackPoint * 0.65, uShadowBlackCrush * 0.72);
        vec3 canopyBacking = mix(vec3(0.006, 0.009, 0.014), vec3(0.0), smoothstep(0.0, 0.06, uShadowBlackCrush));
        vec3 canopyCellCol = canopyBacking;

        // Lit canopy interior renders cohesive 1:2 alphanumeric ink glyphs;
        // Fresnel black outer contours (tL < canopyCutoff) collapse cleanly to #000000 ink!
        if (tL >= canopyCutoff) {
          float tLGlyph = worldGlyphShoulder(tL);
          vec2 tCellId = floor((wBase - uWorldOriginPx) / wCellSize);
          float tHash = staticHash(tCellId);
          float tWind = sin(
            uTime * max(0.20, uWindSpeed) * 1.65 +
            tCellId.x * 0.19 -
            tCellId.y * 0.27 +
            tHash * 6.28318
          );
          if ((uAsciiStyleMode == 0 || uAsciiStyleMode == 1 || uAsciiStyleMode == 4) && uAsciiGlyphJitter > 0.0005) {
            float tJit = (tHash - 0.5) * uAsciiGlyphJitter + tWind * 0.035;
            tLGlyph = clamp(tLGlyph + tJit, canopyCutoff + 0.01, 0.86);
          }
          float tMapped = clamp((tLGlyph - canopyCutoff) / max(0.05, 0.86 - canopyCutoff), 0.0, 1.0);
          tMapped = quantizeTone(tMapped, activeToneSteps);

          float tHiBand = smoothstep(0.65, 0.92, tL);
          float tSmooth = clamp(uGlyphSmoothing + tHiBand * 0.24, 0.0, 1.0);
          float tBandLo = mix(0.36, 0.18, tHiBand);
          float tBandHi = mix(0.64, 0.82, tHiBand);

          float tGlyph;
          if (uAsciiStyleMode == 2) {
            tGlyph = sampleGlyphSmooth(7.0, tMapped, wCellUv, wCellSize, uGlyphSmoothing * 0.35, 0.38, 0.62);
          } else if (uAsciiStyleMode == 3) {
            tGlyph = sampleBoldTerminal(tMapped, wCellUv, wCellSize, uGlyphSmoothing * 0.22);
          } else if (uAsciiStyleMode == 4) {
            // Alphanumeric Ink: exact same 1:2 alphanumeric ramp ( .:-rczsvpqdb8BQM#W@) as trunks & ruins!
            tGlyph = sampleGlyphSmooth(9.0, tMapped, wCellUv, wCellSize, uGlyphSmoothing * 0.28, 0.42, 0.58);
          } else {
            tGlyph = sampleGlyphSmooth(0.0, tMapped, wCellUv, wCellSize, tSmooth, tBandLo, tBandHi);
          }

          vec3 tChroma = tTn / max(max(tTn.r, max(tTn.g, tTn.b)), 0.001);
          vec3 tFg = mix(tTn, tChroma, uAsciiStyleMode == 3 ? 0.42 : (uAsciiStyleMode == 4 ? 0.38 : 0.34));
          tFg = mix(tFg, vec3(0.95, 0.98, 1.0), smoothstep(0.76, 0.96, tL));
          float tGain = uAsciiStyleMode == 4
            ? mix(0.28, 1.18, pow(tMapped, 1.06))
            : mix(0.26, 1.16, pow(tMapped, 1.10));
          tFg *= tGain * (1.0 + max(0.0, tWind) * 0.05);
          if (uLightningFlash > 0.001) {
            float tFlashCatch = 0.14 + 0.36 * tMapped;
            tFg = min(tFg + vec3(0.52, 0.68, 0.92) * uLightningFlash * tFlashCatch, vec3(0.96, 0.98, 1.0));
          }
          float tFgL = dot(tFg, LUMA);
          if (tFgL > 1.10) {
            tFg *= 1.10 / max(tFgL, 0.0001);
          }
          canopyCellCol = mix(canopyBacking, tFg, tGlyph);
        }

        if (uOuterEdgeDarkening > 0.01) {
          float cDepthSeam = evalDepthSeam(uCanopyDepthTex, wBase, wCellSize, 0.0100);
          float cSeamMix = cDepthSeam * clamp(uOuterEdgeDarkening * 0.78, 0.0, 0.85);
          canopyCellCol = mix(canopyCellCol, vec3(0.0), cSeamMix);
        }
        canopyAlpha = 1.0;
        comp = canopyCellCol;
      }
    }

    // ------------------------------------------------------------
    // 7A. STATIC WORLD-LOCKED 8px ASCII MOSS/MIST OVERLAY (Row 0: Q/8/B/0/d/a)
    //     Non-animated world-space FBM mask — zero glyph flipping or flashing.
    // ------------------------------------------------------------
    bool isMeadow = (!isSolidWorld) && (!isSolidChar) && (!isWaterPixel) && (canopyAlpha < 0.25);
    if (uFogMode != 2 && isMeadow && uFogOpacity > 0.01) {
      vec2 mCellSize = quantizeCell(uFogCell);
      vec2 mCellUv;
      vec2 mBase;
      evalLockedGrid(uWorldAnchorPx, mCellSize, mCellUv, mBase);

      vec2 mNdc = (mBase / uResolution) * 2.0 - 1.0;
      vec2 mWorldXZ = uGroundOriginXZ + mNdc.x * uGroundDxXZ + mNdc.y * uGroundDyXZ;
      float mistField = staticFbm(mWorldXZ * 0.11 + vec2(4.2, -3.7));
      float mistPatch = smoothstep(0.47, 0.75, mistField);

      if (mistPatch > 0.01) {
        // Integer world-anchored cell index has +/-0.5 safety margin -> glyphs never flip on pan.
        vec2 mCellId = floor((mBase - uWorldOriginPx) / mCellSize);
        float colNorm = mix(0.56, 0.86, staticHash(mCellId));
        float colIdx = floor(colNorm * (uAtlasGrid.x - 1.0) + 0.5);
        float mGlyph = sampleGlyphAA(0.0, colIdx, mCellUv, mCellSize);
        float mOpacity = clamp(uFogOpacity / 0.7, 0.0, 1.2) * 0.28 * mistPatch * (1.0 - haloDarken * 0.65);
        vec3 litMist = min(uMistColor + vec3(0.52, 0.68, 0.92) * uLightningFlash * 0.42, vec3(0.95));
        comp = mix(comp, max(comp, litMist), clamp(mGlyph * mOpacity, 0.0, 0.36));
      }
    }

    // ------------------------------------------------------------
    // 7B. SMOOTH, UNQUANTIZED DRIFTING FBM MIST (atmoRT, zero micro-ASCII flashing)
    //     Softly hazes shadows toward fogColor without ever painting dark cloud bands over lit stone/grass.
    // ------------------------------------------------------------
    vec4 at = texture2D(uAtmoTex, vUv);
    if (at.a > 0.004) {
      float fogAtten = (1.0 - haloDarken * 0.50) * (isSolidChar ? 0.25 : 1.0);
      vec3 atLit = min(at.rgb + vec3(0.52, 0.68, 0.92) * uLightningFlash * 0.34, vec3(0.96, 0.98, 1.0));
      comp = mix(comp, max(comp, atLit), clamp(at.a * fogAtten, 0.0, 0.44));
    }

    // 7C. Overhead Sheet-Lightning Sky-Flash Illumination (clamped cleanly; preserves combat VFX contrast).
    if (uLightningFlash > 0.001) {
      float compL = dot(comp, LUMA);
      float skyWeight = (0.065 + 0.165 * smoothstep(0.04, 0.65, compL)) * (1.0 - haloDarken * 0.45);
      // Protect vivid crimson/cyan combat telegraphs from lightning washout.
      skyWeight *= isCharVfx ? 0.10 : 1.0;
      // Soft-headroom attenuation so bright sunlit scenes or peaks never clip into white mush.
      skyWeight *= (1.0 - smoothstep(0.72, 0.98, compL));
      comp = min(comp + vec3(0.52, 0.68, 0.92) * uLightningFlash * skyWeight, vec3(0.96, 0.98, 1.0));
    }

    // Combat feedback pulses: warm Radiant Burst / Flask glow + bright-white Parry flash.
    comp += vec3(0.30, 0.16, 0.04) * uBurstGlow;
    comp += vec3(0.90, 0.94, 1.00) * uParryFlash;

    gl_FragColor = vec4(comp, 1.0);
  }
`;

// Optical White Bloom bright-pass extract (Karis-weighted 4-tap downsample + 1.15 peak clamp + soft knee).
const WHITE_BRIGHT_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D uInputTex;
  uniform vec2 uResolution;
  uniform float uThreshold;
  const vec3 LUMA = vec3(0.299, 0.587, 0.114);

  vec3 clampTapLuma(vec3 col) {
    float l = dot(col, LUMA);
    return l > 1.15 ? col * (1.15 / l) : col;
  }

  void main() {
    // Karis-weighted 4-tap downsample across the 4x4 full-res block: clamping each tap to
    // <= 1.15 luma and weighting by 1/(1+luma) stops single bright white pixels or dewdrops
    // from flashing quarter-res bloom blocks during movement.
    vec2 off = vec2(1.0) / max(uResolution, vec2(1.0));
    vec3 c0 = clampTapLuma(texture2D(uInputTex, clamp(vUv + vec2(-off.x, -off.y), vec2(0.0), vec2(1.0))).rgb);
    vec3 c1 = clampTapLuma(texture2D(uInputTex, clamp(vUv + vec2( off.x, -off.y), vec2(0.0), vec2(1.0))).rgb);
    vec3 c2 = clampTapLuma(texture2D(uInputTex, clamp(vUv + vec2(-off.x,  off.y), vec2(0.0), vec2(1.0))).rgb);
    vec3 c3 = clampTapLuma(texture2D(uInputTex, clamp(vUv + vec2( off.x,  off.y), vec2(0.0), vec2(1.0))).rgb);

    float w0 = 1.0 / (1.0 + dot(c0, LUMA));
    float w1 = 1.0 / (1.0 + dot(c1, LUMA));
    float w2 = 1.0 / (1.0 + dot(c2, LUMA));
    float w3 = 1.0 / (1.0 + dot(c3, LUMA));
    vec3 c = (c0 * w0 + c1 * w1 + c2 * w2 + c3 * w3) / max(w0 + w1 + w2 + w3, 0.0001);

    float luma = dot(c, LUMA);
    float knee = smoothstep(max(0.0, uThreshold - 0.12), uThreshold + 0.18, luma);
    gl_FragColor = vec4(c * knee, 1.0);
  }
`;

// Final Screen Output: subtle filmic micro-smoothing + optical bloom + painterly split-tone + woodcut vignette.
const FINAL_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D uCompositeTex;
  uniform sampler2D uWhiteBloomTex;
  uniform vec2 uResolution;
  uniform float uWhiteBloomStrength;
  uniform float uGlyphSmoothing;
  uniform vec3 uBloomTint;
  const vec3 LUMA = vec3(0.299, 0.587, 0.114);

  void main() {
    vec3 center = texture2D(uCompositeTex, vUv).rgb;
    vec2 px = 0.65 / max(uResolution, vec2(1.0));
    vec3 soft = (
      center * 4.0
      + texture2D(uCompositeTex, vUv + vec2( px.x,  0.0)).rgb
      + texture2D(uCompositeTex, vUv + vec2(-px.x,  0.0)).rgb
      + texture2D(uCompositeTex, vUv + vec2( 0.0,  px.y)).rgb
      + texture2D(uCompositeTex, vUv + vec2( 0.0, -px.y)).rgb
    ) / 8.0;
    vec3 base = mix(center, soft, clamp(uGlyphSmoothing, 0.0, 1.0) * 0.42);
    vec3 bloom = texture2D(uWhiteBloomTex, vUv).rgb;

    // 1. Combine composite + tinted optical bloom with a silky highlight shoulder
    //    so torches, shrines, lightning & noon stone stay luminous without harsh clipping.
    vec3 combined = base + bloom * uWhiteBloomStrength * uBloomTint;
    float combLuma = dot(combined, LUMA);
    if (combLuma > 0.82) {
      float softPeak = 0.82 + (combLuma - 0.82) / (1.0 + (combLuma - 0.82) * 1.35);
      combined *= softPeak / max(combLuma, 0.0001);
    }

    // 2. Painterly filmic contrast & split-toning:
    //    Deep obsidian-indigo ink shadows, crisp warm-lit midtones, vivid perceptual hue preserve.
    vec3 clamped = clamp(combined, vec3(0.0), vec3(1.0));
    float l = dot(clamped, LUMA);
    float sCurve = l * l * (3.0 - 2.0 * l);
    float gradedL = mix(l, sCurve, 0.22);
    gradedL = max(0.0, gradedL - 0.012 * (1.0 - smoothstep(0.0, 0.18, l)));
    vec3 graded = clamped * (gradedL / max(l, 0.0005));

    // Gentle midtone perceptual saturation preserve (keeps teal, amber, blight, gold, cyan/crimson rich).
    float satWeight = smoothstep(0.04, 0.28, l) * (1.0 - smoothstep(0.84, 1.0, l));
    vec3 lumaGray = vec3(dot(graded, LUMA));
    graded = mix(lumaGray, graded, 1.0 + 0.11 * satWeight);

    // Subtle woodcut split-tone: obsidian-indigo ink toe, warm illuminated midtone lift.
    float shadowMask = (1.0 - smoothstep(0.04, 0.34, l)) * smoothstep(0.005, 0.05, l);
    float hiMidMask = smoothstep(0.32, 0.72, l) * (1.0 - smoothstep(0.82, 1.0, l));
    graded += vec3(-0.006, -0.002, 0.010) * shadowMask;
    graded += vec3(0.010, 0.006, -0.004) * hiMidMask;

    // 3. Refined illuminated-woodcut radial vignette (~18% corner darkening, clean edges & HUD).
    vec2 vPos = vUv * 2.0 - 1.0;
    float r2 = dot(vPos * vec2(0.88, 1.0), vPos * vec2(0.88, 1.0));
    float vig = 1.0 - smoothstep(0.58, 1.78, r2) * 0.185;
    vec3 outCol = clamp(graded * vig, vec3(0.0), vec3(1.0));

    gl_FragColor = vec4(outCol, 1.0);
  }
`;

export interface AsciiPostRenderParams {
  renderer: THREE.WebGLRenderer;
  worldScene: THREE.Scene;
  worldCamera: THREE.OrthographicCamera;
  groundObject: THREE.Object3D | null;
  waterObject: THREE.Object3D | null;
  characterObjects: THREE.Object3D[];
  /** Player root encoded with G=1.0 in charMaskRT (player-locked); all other characterObjects get G=0.5 (world-locked). */
  playerObject?: THREE.Object3D | null;
  grassScene: THREE.Scene | null;
  /** Depth-tested Level 1 typographic spire canopy cards (empty/skipped on Level 2). */
  canopyScene?: THREE.Scene | null;
  atmoScene: THREE.Scene | null;
  weatherScene: THREE.Scene | null;
  overlayScene: THREE.Scene | null;
  playerPos: THREE.Vector2;
  /** Elapsed simulation seconds for wind-synced unified ASCII foliage flicker (zero allocations). */
  elapsed?: number;
}

export class AsciiPostProcess {
  private readonly groundRT: THREE.WebGLRenderTarget;
  private readonly waterBaseRT: THREE.WebGLRenderTarget;
  private readonly worldRT: THREE.WebGLRenderTarget;
  private readonly worldMaskRT: THREE.WebGLRenderTarget;
  private readonly charRT: THREE.WebGLRenderTarget;
  private readonly charMaskRT: THREE.WebGLRenderTarget;
  private readonly grassRT: THREE.WebGLRenderTarget;
  private readonly canopyRT: THREE.WebGLRenderTarget;
  private readonly worldDepthTex: THREE.DepthTexture;
  private readonly canopyDepthTex: THREE.DepthTexture;
  private readonly atmoRT: THREE.WebGLRenderTarget;
  private readonly compositeRT: THREE.WebGLRenderTarget;
  private readonly blackBloomA: THREE.WebGLRenderTarget;
  private readonly blackBloomB: THREE.WebGLRenderTarget;
  private readonly whiteBloomA: THREE.WebGLRenderTarget;
  private readonly whiteBloomB: THREE.WebGLRenderTarget;

  private readonly blackSeedScene = new THREE.Scene();
  private readonly blurScene = new THREE.Scene();
  private readonly compositeScene = new THREE.Scene();
  private readonly whiteBrightScene = new THREE.Scene();
  private readonly finalScene = new THREE.Scene();

  private readonly postCamera: THREE.OrthographicCamera;
  private readonly fullscreenGeometry: THREE.PlaneGeometry;

  private readonly blackSeedMaterial: THREE.ShaderMaterial;
  private readonly blurMaterial: THREE.ShaderMaterial;
  private readonly compositeMaterial: THREE.ShaderMaterial;
  private readonly whiteBrightMaterial: THREE.ShaderMaterial;
  private readonly finalMaterial: THREE.ShaderMaterial;

  private readonly depthOnlyMaterial: THREE.MeshBasicMaterial;
  private readonly worldSolidMaskMaterial: THREE.MeshBasicMaterial;
  private readonly playerCharMaskMaterial: THREE.ShaderMaterial;
  private readonly npcCharMaskMaterial: THREE.ShaderMaterial;

  private readonly projVec = new THREE.Vector3();
  private readonly rayNear = new THREE.Vector3();
  private readonly rayFar = new THREE.Vector3();
  private readonly groundOriginScratch = new THREE.Vector2();
  private readonly groundXScratch = new THREE.Vector2();
  private readonly groundYScratch = new THREE.Vector2();
  private readonly drawSize = new THREE.Vector2();
  private readonly clearColorScratch = new THREE.Color();

  // Cached scene visibility partition (rebuilt only on level load / entity add-remove)
  // and reusable scratch arrays so render() performs zero per-frame allocations or full traversals.
  private sceneCacheValid = false;
  private cachedScene: THREE.Scene | null = null;
  private cachedTopChildCount = -1;
  private cachedGroundObj: THREE.Object3D | null = null;
  private cachedWaterObj: THREE.Object3D | null = null;
  private readonly cachedCharObjs: THREE.Object3D[] = [];
  private readonly cachedWorldTopRoots: THREE.Object3D[] = [];
  private readonly cachedWorldTopChildCounts: number[] = [];
  private readonly cachedNonCharRoots: THREE.Object3D[] = [];
  private readonly cachedCharAncestors: THREE.Object3D[] = [];
  private readonly cachedCharAncestorCounts: number[] = [];
  private readonly cachedCharAncestorFirst: Array<THREE.Object3D | null> = [];
  private readonly cachedCharAncestorLast: Array<THREE.Object3D | null> = [];
  private readonly charRootSet = new Set<THREE.Object3D>();
  private readonly charAncestorSet = new Set<THREE.Object3D>();

  private readonly activeSkipDepthMeshes: THREE.Object3D[] = [];
  private readonly prevCharVisible: boolean[] = [];
  private readonly npcRoots: THREE.Object3D[] = [];
  private readonly npcVis: boolean[] = [];
  private readonly hiddenScratch: THREE.Object3D[] = [];
  private readonly hiddenTransChar: THREE.Object3D[] = [];
  private readonly traverseStack: THREE.Object3D[] = [];

  private config: V2RenderConfig;
  private cachedLcmX = 1;
  private cachedLcmY = 1;
  private lastCellDpr = -1;
  private lastWorldCellSize = -1;
  private lastCharDensity = -1;
  private lastGroundDensity = -1;
  private lastAsciiCellScale = -1;
  private blackBloomCleared = false;
  private whiteBloomCleared = false;

  constructor(atlas: GlyphAtlas, initialConfig?: Partial<V2RenderConfig>) {
    this.config = createV2RenderConfig(initialConfig);

    const linearDepth: THREE.RenderTargetOptions = {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      format: THREE.RGBAFormat,
      depthBuffer: true,
    };
    const flatLinear: THREE.RenderTargetOptions = {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      format: THREE.RGBAFormat,
      depthBuffer: false,
    };

    this.worldDepthTex = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType);
    this.worldDepthTex.minFilter = THREE.NearestFilter;
    this.worldDepthTex.magFilter = THREE.NearestFilter;
    this.canopyDepthTex = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType);
    this.canopyDepthTex.minFilter = THREE.NearestFilter;
    this.canopyDepthTex.magFilter = THREE.NearestFilter;

    this.groundRT = new THREE.WebGLRenderTarget(1, 1, linearDepth);
    this.waterBaseRT = new THREE.WebGLRenderTarget(1, 1, linearDepth);
    this.worldRT = new THREE.WebGLRenderTarget(1, 1, { ...linearDepth, depthTexture: this.worldDepthTex });
    this.worldMaskRT = new THREE.WebGLRenderTarget(1, 1, linearDepth);
    this.charRT = new THREE.WebGLRenderTarget(1, 1, linearDepth);
    // NearestFilter guarantees discrete one-hot RGB material IDs (Metal/Cloth/Leather) never bleed across edges.
    this.charMaskRT = new THREE.WebGLRenderTarget(1, 1, {
      ...linearDepth,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
    });
    this.grassRT = new THREE.WebGLRenderTarget(1, 1, linearDepth);
    this.canopyRT = new THREE.WebGLRenderTarget(1, 1, { ...linearDepth, depthTexture: this.canopyDepthTex });
    this.atmoRT = new THREE.WebGLRenderTarget(1, 1, linearDepth);
    this.compositeRT = new THREE.WebGLRenderTarget(1, 1, linearDepth);
    this.blackBloomA = new THREE.WebGLRenderTarget(1, 1, flatLinear);
    this.blackBloomB = new THREE.WebGLRenderTarget(1, 1, flatLinear);
    this.whiteBloomA = new THREE.WebGLRenderTarget(1, 1, flatLinear);
    this.whiteBloomB = new THREE.WebGLRenderTarget(1, 1, flatLinear);

    this.postCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.fullscreenGeometry = new THREE.PlaneGeometry(2, 2);

    this.blackSeedMaterial = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERTEX_SHADER,
      fragmentShader: BLACK_SEED_FRAGMENT_SHADER,
      uniforms: {
        uWorldTex: { value: this.worldRT.texture },
        uWorldMaskTex: { value: this.worldMaskRT.texture },
        uCharTex: { value: this.charRT.texture },
        uCharMaskTex: { value: this.charMaskRT.texture },
        uResolution: { value: new THREE.Vector2(1, 1) },
      },
      depthTest: false,
      depthWrite: false,
    });
    const blackSeedQuad = new THREE.Mesh(this.fullscreenGeometry, this.blackSeedMaterial);
    blackSeedQuad.frustumCulled = false;
    this.blackSeedScene.add(blackSeedQuad);

    this.blurMaterial = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERTEX_SHADER,
      fragmentShader: BLUR_FRAGMENT_SHADER,
      uniforms: {
        uInputTex: { value: this.blackBloomA.texture },
        uTexelSize: { value: new THREE.Vector2(1, 1) },
        uDirection: { value: new THREE.Vector2(1, 0) },
        uRadius: { value: this.config.blackBloomRadius },
      },
      depthTest: false,
      depthWrite: false,
    });
    const blurQuad = new THREE.Mesh(this.fullscreenGeometry, this.blurMaterial);
    blurQuad.frustumCulled = false;
    this.blurScene.add(blurQuad);

    this.compositeMaterial = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERTEX_SHADER,
      fragmentShader: COMPOSITE_FRAGMENT_SHADER,
      uniforms: {
        uGroundTex: { value: this.groundRT.texture },
        uWaterBaseTex: { value: this.waterBaseRT.texture },
        uGrassTex: { value: this.grassRT.texture },
        uCanopyTex: { value: this.canopyRT.texture },
        uCanopyDepthTex: { value: this.canopyDepthTex },
        uHasCanopy: { value: 0.0 },
        uAtmoTex: { value: this.atmoRT.texture },
        uWorldTex: { value: this.worldRT.texture },
        uWorldDepthTex: { value: this.worldDepthTex },
        uWorldMaskTex: { value: this.worldMaskRT.texture },
        uCharTex: { value: this.charRT.texture },
        uCharMaskTex: { value: this.charMaskRT.texture },
        uBlackBloomTex: { value: this.blackBloomA.texture },
        uAtlasTex: { value: atlas.texture },
        uResolution: { value: new THREE.Vector2(1, 1) },
        uWorldCell: { value: new THREE.Vector2(4, 8) },
        uGroundCell: { value: new THREE.Vector2(3, 5) },
        uWaterCell: { value: new THREE.Vector2(9, 17) },
        uCharCell: { value: new THREE.Vector2(2, 4) },
        uFogCell: { value: new THREE.Vector2(6, 12) },
        uWorldAnchorPx: { value: new THREE.Vector2(0, 0) },
        uWorldOriginPx: { value: new THREE.Vector2(0, 0) },
        uCharAnchorPx: { value: new THREE.Vector2(0, 0) },
        uCharOriginPx: { value: new THREE.Vector2(0, 0) },
        uGroundOriginXZ: { value: new THREE.Vector2(0, 0) },
        uGroundDxXZ: { value: new THREE.Vector2(1, 0) },
        uGroundDyXZ: { value: new THREE.Vector2(0, 1) },
        uAtlasGrid: { value: new THREE.Vector2(atlas.cols, atlas.rows) },
        uBgColor: { value: new THREE.Color('#060a10') },
        uGroundColor: { value: new THREE.Color(this.config.groundColor) },
        uMistColor: { value: new THREE.Color('#6c7a82') },
        uWaterVoidColor: { value: new THREE.Color('#03060a') },
        uGroundDetail: { value: this.config.groundDetail },
        uBlackPoint: { value: this.config.contrastBlackPoint },
        uWorldExposure: { value: this.config.worldExposure },
        uShadowBlackCrush: { value: this.config.shadowBlackCrush },
        uChiaroscuroContrast: { value: this.config.chiaroscuroContrast },
        uSpecularGlint: { value: this.config.specularGlint },
        uOuterEdgeDarkening: { value: this.config.outerEdgeDarkening },
        uBlackBloomStrength: { value: this.config.blackBloomStrength },
        uGlyphSmoothing: { value: this.config.glyphSmoothing },
        uFogOpacity: { value: this.config.fogOpacity },
        uBurstGlow: { value: 0 },
        uParryFlash: { value: 0 },
        uLightningFlash: { value: 0 },
        uWaterMode: { value: this.config.waterMode === 'true-ascii' ? 1 : 0 },
        uFogMode: { value: this.fogModeToInt(this.config.fogMode) },
        uAsciiStyleMode: { value: this.asciiStyleModeToInt(this.config.asciiStyleMode) },
        uCharGlyphMode: { value: this.config.charGlyphMode === 'alphanumeric' ? 1 : 0 },
        uCapeFinishMode: { value: 1 },
        uAsciiEdgeStrength: { value: this.config.asciiEdgeStrength },
        uAsciiToneSteps: { value: this.config.asciiToneSteps },
        uAsciiGlyphJitter: { value: this.config.asciiGlyphJitter },
        uUnifiedFoliage: { value: this.config.asciiUnifiedFoliage ? 1.0 : 0.0 },
        uTime: { value: 0.0 },
        uWindSpeed: { value: this.config.windSpeed },
      },
      depthTest: false,
      depthWrite: false,
    });
    const compositeQuad = new THREE.Mesh(this.fullscreenGeometry, this.compositeMaterial);
    compositeQuad.frustumCulled = false;
    this.compositeScene.add(compositeQuad);

    this.whiteBrightMaterial = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERTEX_SHADER,
      fragmentShader: WHITE_BRIGHT_FRAGMENT_SHADER,
      uniforms: {
        uInputTex: { value: this.compositeRT.texture },
        uResolution: { value: new THREE.Vector2(1, 1) },
        uThreshold: { value: this.config.whiteBloomThreshold },
      },
      depthTest: false,
      depthWrite: false,
    });
    const whiteBrightQuad = new THREE.Mesh(this.fullscreenGeometry, this.whiteBrightMaterial);
    whiteBrightQuad.frustumCulled = false;
    this.whiteBrightScene.add(whiteBrightQuad);

    this.finalMaterial = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERTEX_SHADER,
      fragmentShader: FINAL_FRAGMENT_SHADER,
      uniforms: {
        uCompositeTex: { value: this.compositeRT.texture },
        uWhiteBloomTex: { value: this.whiteBloomA.texture },
        uResolution: { value: new THREE.Vector2(1, 1) },
        uWhiteBloomStrength: { value: this.config.whiteBloomStrength },
        uGlyphSmoothing: { value: this.config.glyphSmoothing },
        uBloomTint: { value: new THREE.Color('#cfe2ff') },
      },
      depthTest: false,
      depthWrite: false,
    });
    const finalQuad = new THREE.Mesh(this.fullscreenGeometry, this.finalMaterial);
    finalQuad.frustumCulled = false;
    this.finalScene.add(finalQuad);

    this.depthOnlyMaterial = new THREE.MeshBasicMaterial({
      colorWrite: false,
      depthWrite: true,
      side: THREE.DoubleSide,
    });
    this.worldSolidMaskMaterial = new THREE.MeshBasicMaterial({
      color: 0x00ffff,
      side: THREE.DoubleSide,
    });
    // Mixed-material RGBA channels in charMaskRT (zero extra render passes):
    //   RGB = one-hot material tag (R=1 Metal ASCII, G=1 Smooth/Woven Cloth, B=1 Ribbed Leather)
    //   A   = grid-lock identity (1.0 = Player-locked, 0.5 = Enemy/NPC world-locked)
    this.playerCharMaskMaterial = this.createCharMaskMaterial(1.0);
    this.npcCharMaskMaterial = this.createCharMaskMaterial(0.5);
  }

  private createCharMaskMaterial(playerAlpha: number): THREE.ShaderMaterial {
    const maskVec = new THREE.Vector4(1.0, 0.0, 0.0, playerAlpha);
    const moveVel = new THREE.Vector2(0, 0);
    const mat = new THREE.ShaderMaterial({
      vertexShader: CHAR_MASK_VERTEX_SHADER,
      fragmentShader: CHAR_MASK_FRAGMENT_SHADER,
      uniforms: {
        uMaskCode: { value: maskVec },
        uCapeActive: { value: 0.0 },
        uCapeTime: { value: 0.0 },
        uCapeMoveVel: { value: moveVel },
        uCapeWindSpeed: { value: 0.2 },
        uCapeFoldDepth: { value: 1.15 },
      },
      side: THREE.DoubleSide,
      blending: THREE.NoBlending,
      transparent: false,
      depthTest: true,
      depthWrite: true,
    });

    mat.onBeforeRender = (_renderer, _scene, _camera, _geometry, object) => {
      let kind = object.userData.charMaterialKind as CharMaterialKind | undefined;
      if (!kind) {
        const meshMat = (object as THREE.Mesh).material;
        if (meshMat && !Array.isArray(meshMat)) {
          kind = meshMat.userData.charMaterialKind as CharMaterialKind | undefined;
        }
      }
      const r = kind === 'cloth' || kind === 'leather' ? 0.0 : 1.0;
      const g = kind === 'cloth' ? 1.0 : 0.0;
      const b = kind === 'leather' ? 1.0 : 0.0;

      const u = mat.uniforms;
      const capeRefs = object.userData.capeAnimUniforms as CapeAnimUniformRefs | undefined;

      maskVec.set(r, g, b, playerAlpha);

      if (capeRefs) {
        u.uCapeActive.value = 1.0;
        u.uCapeTime.value = capeRefs.uTime.value;
        moveVel.copy(capeRefs.uMoveVel.value);
        u.uCapeWindSpeed.value = capeRefs.uWindSpeed.value;
        u.uCapeFoldDepth.value = capeRefs.uCapeFoldDepth.value;
      } else {
        u.uCapeActive.value = 0.0;
      }

      // Always mark uniformsNeedUpdate (WebGLUniforms.upload has its own per-program value cache,
      // preventing stale cross-material uniform caches when player & NPC masks share one program).
      mat.uniformsNeedUpdate = true;
    };

    return mat;
  }

  /** Switch character armor/weapon ASCII glyph set between Forged Symbols (Row 11) and Alphanumeric (Row 1/9). */
  public setCharGlyphMode(mode: CharGlyphMode): void {
    this.config.charGlyphMode = mode;
    this.compositeMaterial.uniforms.uCharGlyphMode.value = mode === 'alphanumeric' ? 1 : 0;
  }

  /** Switch character cloth compositing between Velvet Smooth (0), Flowing ASCII Weave (1), and Full ASCII Drapery (2). */
  public setCapeFinishMode(finish: CapeFinishMode): void {
    this.compositeMaterial.uniforms.uCapeFinishMode.value =
      finish === 'velvet_smooth' ? 0 : finish === 'ascii_cloth' ? 2 : 1;
  }

  private fogModeToInt(mode: V2RenderConfig['fogMode']): number {
    if (mode === 'micro-ascii') return 0;
    if (mode === 'fine-ascii') return 1;
    return 2;
  }

  private asciiStyleModeToInt(mode: V2RenderConfig['asciiStyleMode']): number {
    if (mode === 'edge_ink') return 1;
    if (mode === 'material_ramps') return 2;
    if (mode === 'bold_terminal') return 3;
    if (mode === 'alphanumeric_ink') return 4;
    return 0;
  }

  public setConfig(config: V2RenderConfig, renderer?: THREE.WebGLRenderer): void {
    this.config = { ...config };
    const u = this.compositeMaterial.uniforms;
    u.uGroundDetail.value = config.groundDetail;
    u.uBlackPoint.value = config.contrastBlackPoint;
    u.uWorldExposure.value = config.worldExposure;
    u.uShadowBlackCrush.value = config.shadowBlackCrush;
    u.uChiaroscuroContrast.value = config.chiaroscuroContrast;
    u.uSpecularGlint.value = config.specularGlint;
    u.uOuterEdgeDarkening.value = config.outerEdgeDarkening;
    u.uBlackBloomStrength.value = config.blackBloomStrength;
    u.uGlyphSmoothing.value = config.glyphSmoothing;
    u.uFogOpacity.value = config.fogOpacity;
    u.uWaterMode.value = config.waterMode === 'true-ascii' ? 1 : 0;
    u.uFogMode.value = this.fogModeToInt(config.fogMode);
    u.uAsciiStyleMode.value = this.asciiStyleModeToInt(config.asciiStyleMode);
    u.uCharGlyphMode.value = config.charGlyphMode === 'alphanumeric' ? 1 : 0;
    u.uAsciiEdgeStrength.value = config.asciiEdgeStrength;
    u.uAsciiToneSteps.value = config.asciiToneSteps;
    u.uAsciiGlyphJitter.value = config.asciiGlyphJitter;
    u.uUnifiedFoliage.value = config.asciiUnifiedFoliage ? 1.0 : 0.0;
    u.uWindSpeed.value = config.windSpeed;

    this.whiteBrightMaterial.uniforms.uThreshold.value = config.whiteBloomThreshold;
    this.finalMaterial.uniforms.uWhiteBloomStrength.value = config.whiteBloomStrength;
    this.finalMaterial.uniforms.uGlyphSmoothing.value = config.glyphSmoothing;

    if (renderer) {
      const dpr = renderer.getPixelRatio();
      const cellScale = THREE.MathUtils.clamp(config.asciiCellScale ?? 1.0, 0.85, 1.85);
      if (
        dpr !== this.lastCellDpr ||
        config.worldCellSize !== this.lastWorldCellSize ||
        config.charDensity !== this.lastCharDensity ||
        config.groundDensity !== this.lastGroundDensity ||
        cellScale !== this.lastAsciiCellScale
      ) {
        this.updateCellSizes(dpr);
      }
    }
  }

  private static gcd(a: number, b: number): number {
    let x = Math.abs(Math.floor(a + 0.5));
    let y = Math.abs(Math.floor(b + 0.5));
    while (y !== 0) {
      const t = x % y;
      x = y;
      y = t;
    }
    return x || 1;
  }

  private static lcm(a: number, b: number): number {
    const ia = Math.max(1, Math.floor(a + 0.5));
    const ib = Math.max(1, Math.floor(b + 0.5));
    return (ia / AsciiPostProcess.gcd(ia, ib)) * ib;
  }

  private static posIntMod(px: number, period: number): number {
    const m = px % period;
    return m < 0 ? m + period : m === 0 ? 0 : m;
  }

  private static hasVisibleRenderables(scene: THREE.Scene | null | undefined): boolean {
    if (!scene) return false;
    const ch = scene.children;
    for (let i = 0; i < ch.length; i++) {
      const c = ch[i];
      if (!c.visible) continue;
      if ((c as THREE.Mesh).isMesh || c.children.length > 0) return true;
    }
    return false;
  }

  private updateCellSizes(dpr: number): void {
    const c = this.config;
    const cellScale = THREE.MathUtils.clamp(c.asciiCellScale ?? 1.0, 0.85, 1.85);
    this.lastCellDpr = dpr;
    this.lastWorldCellSize = c.worldCellSize;
    this.lastCharDensity = c.charDensity;
    this.lastGroundDensity = c.groundDensity;
    this.lastAsciiCellScale = cellScale;

    // Quantize every tier to clean integer pixel dimensions (>= 2px) matching
    // GLSL `max(2.0, floor(cellSize + 0.5))` with classic narrow 1:2 terminal proportions
    // (`cellW ~= round(cellH * 0.52)`) so glyphs weave tightly with zero grid swimming.
    const quantize = (value: number, minPx = 2): number =>
      Math.max(minPx, Math.floor(value + 0.5));

    const wY = quantize(c.worldCellSize * cellScale * 1.92 * dpr, 8);
    const wX = quantize(wY * 0.52, 4);

    // Keep character cells large enough (>= 4x8 logical px) so forged-metal armor symbols
    // (# @ % & 8 6 0) and vertical cloth drapery glyphs (| / \ : ; #) remain razor-sharp and readable.
    const minCharY = quantize(8 * dpr, 8);
    const minCharX = quantize(4 * dpr, 4);
    const cY = quantize(Math.max(wY * 0.74, wY / c.charDensity), minCharY);
    const cX = quantize(cY * 0.54, minCharX);

    const gY = quantize(wY / c.groundDensity, 4);
    const gX = quantize(gY * 0.52, 2);

    // Coarse world-locked directional ASCII water grid in matching narrow 1:2 terminal proportions.
    const waterCellSize = 11.0 * cellScale;
    const waY = quantize(waterCellSize * 1.55 * dpr, 14);
    const waX = quantize(waY * 0.52, 7);

    const staticMistCellSize = 8.0 * cellScale;
    const fY = quantize(staticMistCellSize * 1.55 * dpr, 10);
    const fX = quantize(fY * 0.52, 5);

    const u = this.compositeMaterial.uniforms;
    (u.uWorldCell.value as THREE.Vector2).set(wX, wY);
    (u.uCharCell.value as THREE.Vector2).set(cX, cY);
    (u.uGroundCell.value as THREE.Vector2).set(gX, gY);
    (u.uWaterCell.value as THREE.Vector2).set(waX, waY);
    (u.uFogCell.value as THREE.Vector2).set(fX, fY);

    this.cachedLcmX = AsciiPostProcess.lcm(
      AsciiPostProcess.lcm(AsciiPostProcess.lcm(wX, gX), AsciiPostProcess.lcm(waX, fX)),
      cX,
    );
    this.cachedLcmY = AsciiPostProcess.lcm(
      AsciiPostProcess.lcm(AsciiPostProcess.lcm(wY, gY), AsciiPostProcess.lcm(waY, fY)),
      cY,
    );
  }

  public setSize(renderer: THREE.WebGLRenderer): void {
    renderer.getDrawingBufferSize(this.drawSize);
    const width = this.drawSize.x;
    const height = this.drawSize.y;
    if (width <= 0 || height <= 0) return;

    this.groundRT.setSize(width, height);
    this.waterBaseRT.setSize(width, height);
    this.worldRT.setSize(width, height);
    this.worldMaskRT.setSize(width, height);
    this.charRT.setSize(width, height);
    this.charMaskRT.setSize(width, height);
    this.grassRT.setSize(width, height);
    this.canopyRT.setSize(width, height);
    // Smooth unquantized drifting fog runs at half-res (0.5x), cutting its fill-rate by 75%.
    const halfWidth = Math.max(1, Math.floor(width / 2));
    const halfHeight = Math.max(1, Math.floor(height / 2));
    this.atmoRT.setSize(halfWidth, halfHeight);
    this.compositeRT.setSize(width, height);

    const bloomWidth = Math.max(1, Math.floor(width / 4));
    const bloomHeight = Math.max(1, Math.floor(height / 4));
    this.blackBloomA.setSize(bloomWidth, bloomHeight);
    this.blackBloomB.setSize(bloomWidth, bloomHeight);
    this.whiteBloomA.setSize(bloomWidth, bloomHeight);
    this.whiteBloomB.setSize(bloomWidth, bloomHeight);

    (this.blurMaterial.uniforms.uTexelSize.value as THREE.Vector2).set(
      1 / bloomWidth,
      1 / bloomHeight,
    );
    (this.blackSeedMaterial.uniforms.uResolution.value as THREE.Vector2).set(width, height);
    (this.whiteBrightMaterial.uniforms.uResolution.value as THREE.Vector2).set(width, height);
    (this.compositeMaterial.uniforms.uResolution.value as THREE.Vector2).set(width, height);
    (this.finalMaterial.uniforms.uResolution.value as THREE.Vector2).set(width, height);

    this.updateCellSizes(renderer.getPixelRatio());
  }

  public setBurstGlow(amount: number): void {
    this.compositeMaterial.uniforms.uBurstGlow.value = amount;
  }

  public setParryFlash(amount: number): void {
    this.compositeMaterial.uniforms.uParryFlash.value = amount;
  }

  /** Sheet-lightning sky flash illumination (`0..1`), synchronized from WeatherLayer. */
  public setLightningFlash(flash: number): void {
    this.compositeMaterial.uniforms.uLightningFlash.value =
      flash > 0 ? (flash < 1 ? flash : 1) : 0;
  }

  /** Void colour shown below the black point and between glyphs (Settings Color Wheel). */
  public setBgColor(color: THREE.Color): void {
    (this.compositeMaterial.uniforms.uBgColor.value as THREE.Color).copy(color);
  }

  /** Ground tint used for micro-ASCII ground void floor (Settings Color Wheel). */
  public setGroundColor(color: THREE.Color): void {
    (this.compositeMaterial.uniforms.uGroundColor.value as THREE.Color).copy(color);
  }

  /** Tint applied to the quarter-res optical white bloom pass (Settings Color Wheel). */
  public setBloomTint(color: THREE.Color): void {
    (this.finalMaterial.uniforms.uBloomTint.value as THREE.Color).copy(color);
  }

  /** Static 8px mist overlay tint (synchronized with Fog Color picker). */
  public setMistColor(color: THREE.Color): void {
    (this.compositeMaterial.uniforms.uMistColor.value as THREE.Color).copy(color);
  }

  /** Deep/edge water void backing tint (synchronized with Water Deep Color picker). */
  public setWaterVoidColor(color: THREE.Color): void {
    (this.compositeMaterial.uniforms.uWaterVoidColor.value as THREE.Color).copy(color);
  }

  /**
   * Continuous floating-point world/entity grid lock (zero discrete Math.floor snaps).
   * Projects fixed world origin (0, 0, 0) into exact WebGL framebuffer pixel coordinates
   * `(ndc * 0.5 + 0.5) * uResolution`. When the camera moves north (world -Z), projected
   * `wPy` decreases by the exact same pixel delta as `gl_FragCoord.y`, keeping glyphs
   * glued to ground/water with zero sliding. Never pre-modulos by a single tier's cell
   * size: wraps only by the exact integer common multiple of all world-locked tier sizes
   * (for float32 precision) and lets the fragment shader apply `mod(uWorldAnchorPx, tierCell)`
   * independently per tier.
   */
  /** Mark the cached scene visibility partition dirty (call after level load or entity add/remove). */
  public invalidateSceneCache(): void {
    this.sceneCacheValid = false;
  }

  /** Intersect an orthographic camera NDC coordinate with the y = 0 ground plane (zero allocations). */
  private intersectGroundXZ(
    camera: THREE.OrthographicCamera,
    ndcX: number,
    ndcY: number,
    out: THREE.Vector2,
  ): void {
    this.rayNear.set(ndcX, ndcY, -1).unproject(camera);
    this.rayFar.set(ndcX, ndcY, 1).unproject(camera);
    const dy = this.rayFar.y - this.rayNear.y;
    const t = Math.abs(dy) > 1e-6 ? -this.rayNear.y / dy : 0;
    out.set(
      this.rayNear.x + t * (this.rayFar.x - this.rayNear.x),
      this.rayNear.z + t * (this.rayFar.z - this.rayNear.z),
    );
  }

  private updateGridLockOffsets(
    renderer: THREE.WebGLRenderer,
    worldCamera: THREE.OrthographicCamera,
    playerPos: THREE.Vector2,
    playerY = 0,
  ): void {
    const u = this.compositeMaterial.uniforms;

    // Always update orthographic screen->ground XZ affine basis for the static 8px mist mask.
    this.intersectGroundXZ(worldCamera, 0, 0, this.groundOriginScratch);
    this.intersectGroundXZ(worldCamera, 1, 0, this.groundXScratch);
    this.intersectGroundXZ(worldCamera, 0, 1, this.groundYScratch);
    const ox = this.groundOriginScratch.x;
    const oz = this.groundOriginScratch.y;
    (u.uGroundOriginXZ.value as THREE.Vector2).set(ox, oz);
    (u.uGroundDxXZ.value as THREE.Vector2).set(this.groundXScratch.x - ox, this.groundXScratch.y - oz);
    (u.uGroundDyXZ.value as THREE.Vector2).set(this.groundYScratch.x - ox, this.groundYScratch.y - oz);

    if (this.config.gridLockMode !== 'entity-world') {
      (u.uWorldAnchorPx.value as THREE.Vector2).set(0, 0);
      (u.uWorldOriginPx.value as THREE.Vector2).set(0, 0);
      (u.uCharAnchorPx.value as THREE.Vector2).set(0, 0);
      (u.uCharOriginPx.value as THREE.Vector2).set(0, 0);
      return;
    }

    renderer.getDrawingBufferSize(this.drawSize);
    const width = this.drawSize.x;
    const height = this.drawSize.y;
    if (width <= 0 || height <= 0) return;

    // 1. World / Ground / Water / Fog / World-Locked Enemies anchored to world origin (0, 0, 0),
    //    rounded consistently with `Math.floor(anchorPx + 0.5)` so grid offsets never flip sign or jump at rest.
    this.projVec.set(0, 0, 0).project(worldCamera);
    const wPx = Math.floor((this.projVec.x * 0.5 + 0.5) * width + 0.5);
    const wPy = Math.floor((this.projVec.y * 0.5 + 0.5) * height + 0.5);
    (u.uWorldOriginPx.value as THREE.Vector2).set(wPx, wPy);

    const cc = u.uCharCell.value as THREE.Vector2;
    const anchorX = this.cachedLcmX <= 65536 ? AsciiPostProcess.posIntMod(wPx, this.cachedLcmX) : wPx;
    const anchorY = this.cachedLcmY <= 65536 ? AsciiPostProcess.posIntMod(wPy, this.cachedLcmY) : wPy;
    (u.uWorldAnchorPx.value as THREE.Vector2).set(anchorX, anchorY);

    // 2. Player 2x ASCII grid anchored consistently to the player's projected torso.
    this.projVec.set(playerPos.x, playerY + 0.9, -playerPos.y).project(worldCamera);
    const cPx = Math.floor((this.projVec.x * 0.5 + 0.5) * width + 0.5);
    const cPy = Math.floor((this.projVec.y * 0.5 + 0.5) * height + 0.5);
    (u.uCharOriginPx.value as THREE.Vector2).set(cPx, cPy);
    (u.uCharAnchorPx.value as THREE.Vector2).set(
      AsciiPostProcess.posIntMod(cPx, cc.x),
      AsciiPostProcess.posIntMod(cPy, cc.y),
    );
  }

  /** O(1) check whether the cached scene visibility lists are still in sync with `worldScene`. */
  private isSceneCacheCurrent(
    worldScene: THREE.Scene,
    groundObject: THREE.Object3D | null,
    waterObject: THREE.Object3D | null,
    characterObjects: THREE.Object3D[],
  ): boolean {
    if (!this.sceneCacheValid) return false;
    if (this.cachedScene !== worldScene) return false;
    if (this.cachedTopChildCount !== worldScene.children.length) return false;
    if (this.cachedGroundObj !== groundObject || this.cachedWaterObj !== waterObject) return false;
    if (this.cachedCharObjs.length !== characterObjects.length) return false;
    for (let i = 0; i < characterObjects.length; i++) {
      if (this.cachedCharObjs[i] !== characterObjects[i]) return false;
    }
    for (let i = 0; i < this.cachedCharAncestors.length; i++) {
      const anc = this.cachedCharAncestors[i];
      const len = anc.children.length;
      if (len !== this.cachedCharAncestorCounts[i]) return false;
      const first = len > 0 ? anc.children[0] : null;
      const last = len > 0 ? anc.children[len - 1] : null;
      if (first !== this.cachedCharAncestorFirst[i] || last !== this.cachedCharAncestorLast[i]) {
        return false;
      }
    }
    for (let i = 0; i < this.cachedWorldTopRoots.length; i++) {
      if (this.cachedWorldTopRoots[i].children.length !== this.cachedWorldTopChildCounts[i]) {
        return false;
      }
    }
    return true;
  }

  /**
   * Rebuild cached visibility lists once after level load / entity edits.
   * Eliminates 5+ full-scene `.traverse()` calls and temporary Set/Array allocations every frame.
   */
  private rebuildSceneCache(
    worldScene: THREE.Scene,
    groundObject: THREE.Object3D | null,
    waterObject: THREE.Object3D | null,
    characterObjects: THREE.Object3D[],
  ): void {
    this.cachedScene = worldScene;
    this.cachedTopChildCount = worldScene.children.length;
    this.cachedGroundObj = groundObject;
    this.cachedWaterObj = waterObject;

    this.cachedCharObjs.length = characterObjects.length;
    this.charRootSet.clear();
    this.charAncestorSet.clear();
    for (let i = 0; i < characterObjects.length; i++) {
      const co = characterObjects[i];
      this.cachedCharObjs[i] = co;
      this.charRootSet.add(co);
      let p = co.parent;
      while (p && p !== worldScene) {
        this.charAncestorSet.add(p);
        p = p.parent;
      }
    }

    this.cachedCharAncestors.length = 0;
    this.cachedCharAncestorCounts.length = 0;
    this.cachedCharAncestorFirst.length = 0;
    this.cachedCharAncestorLast.length = 0;
    for (const anc of this.charAncestorSet) {
      this.cachedCharAncestors.push(anc);
      const len = anc.children.length;
      this.cachedCharAncestorCounts.push(len);
      this.cachedCharAncestorFirst.push(len > 0 ? anc.children[0] : null);
      this.cachedCharAncestorLast.push(len > 0 ? anc.children[len - 1] : null);
    }

    // 1. Minimal top-level non-light world roots (excluding ground/water/direct character roots).
    //    Hiding these isolates groundRT / waterBaseRT in O(top-level children) instead of traversing.
    this.cachedWorldTopRoots.length = 0;
    this.cachedWorldTopChildCounts.length = 0;
    const topChildren = worldScene.children;
    for (let i = 0; i < topChildren.length; i++) {
      const child = topChildren[i];
      if ((child as THREE.Light).isLight) continue;
      if (child === groundObject || child === waterObject) continue;
      if (this.charRootSet.has(child)) continue;
      this.cachedWorldTopRoots.push(child);
      this.cachedWorldTopChildCounts.push(child.children.length);
    }

    // 2. Minimal non-character world roots: stop descending as soon as a subtree contains no characters.
    //    For e.g. worldModels.object3D (which contains NPCs), descends one level to collect non-NPC models.
    this.cachedNonCharRoots.length = 0;
    const stack = this.traverseStack;
    stack.length = 0;
    for (let i = 0; i < topChildren.length; i++) {
      const child = topChildren[i];
      if ((child as THREE.Light).isLight) continue;
      if (child === groundObject || child === waterObject) continue;
      if (this.charRootSet.has(child)) continue;
      stack.push(child);
    }
    while (stack.length > 0) {
      const node = stack.pop()!;
      if (this.charAncestorSet.has(node)) {
        const ch = node.children;
        for (let i = 0; i < ch.length; i++) {
          const c = ch[i];
          if ((c as THREE.Light).isLight) continue;
          if (c === groundObject || c === waterObject) continue;
          if (this.charRootSet.has(c)) continue;
          stack.push(c);
        }
      } else {
        this.cachedNonCharRoots.push(node);
      }
    }

    this.collectActiveSkipDepthMeshes();
    this.sceneCacheValid = true;
  }

  /**
   * Collect all currently-visible world nodes flagged `userData.skipDepthPrepass === true`
   * (e.g. Level 2's overhead sunset tree canopy) so they are excluded from `worldMaskRT`,
   * black bloom, and depth prepasses even if added or toggled dynamically.
   */
  private collectActiveSkipDepthMeshes(): void {
    this.activeSkipDepthMeshes.length = 0;
    const stack = this.traverseStack;
    stack.length = 0;
    for (let i = 0; i < this.cachedNonCharRoots.length; i++) {
      const root = this.cachedNonCharRoots[i];
      if (root.visible) stack.push(root);
    }
    while (stack.length > 0) {
      const node = stack.pop()!;
      if (!node.visible) continue;
      if (node.userData.skipDepthPrepass === true) {
        this.activeSkipDepthMeshes.push(node);
        continue;
      }
      const ch = node.children;
      for (let i = 0; i < ch.length; i++) {
        if (ch[i].visible) stack.push(ch[i]);
      }
    }
  }

  /** Hide currently-visible entries in `nodes`, recording them in `this.hiddenScratch` for restore. */
  private hideList(nodes: THREE.Object3D[]): void {
    this.hiddenScratch.length = 0;
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      if (node.visible) {
        node.visible = false;
        this.hiddenScratch.push(node);
      }
    }
  }

  /** Restore all entries hidden by the last `hideList()` call. */
  private restoreHidden(): void {
    for (let i = 0; i < this.hiddenScratch.length; i++) {
      this.hiddenScratch[i].visible = true;
    }
    this.hiddenScratch.length = 0;
  }

  /** Hide transparent meshes inside `roots` during opaque silhouette mask pass (iterative, zero allocs). */
  private hideTransparentInRoots(roots: THREE.Object3D[]): void {
    this.hiddenTransChar.length = 0;
    const stack = this.traverseStack;
    stack.length = 0;
    for (let i = 0; i < roots.length; i++) {
      const r = roots[i];
      if (r.visible) stack.push(r);
    }
    while (stack.length > 0) {
      const obj = stack.pop()!;
      if (!obj.visible) continue;
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh) {
        const mat = mesh.material;
        let isTransparent = false;
        if (Array.isArray(mat)) {
          isTransparent = mat.length > 0;
          for (let m = 0; m < mat.length; m++) {
            if (!(mat[m].transparent && mat[m].opacity < 0.85)) {
              isTransparent = false;
              break;
            }
          }
        } else {
          isTransparent = mat.transparent && mat.opacity < 0.85;
        }
        if (isTransparent) {
          obj.visible = false;
          this.hiddenTransChar.push(obj);
          continue;
        }
      }
      const ch = obj.children;
      for (let i = 0; i < ch.length; i++) {
        if (ch[i].visible) stack.push(ch[i]);
      }
    }
  }

  public render(params: AsciiPostRenderParams): void {
    const {
      renderer,
      worldScene,
      worldCamera,
      groundObject,
      waterObject,
      characterObjects,
      playerObject,
      grassScene,
      canopyScene,
      atmoScene,
      weatherScene,
      overlayScene,
      playerPos,
      elapsed,
    } = params;

    if (elapsed !== undefined) {
      this.compositeMaterial.uniforms.uTime.value = elapsed;
    }

    // Guarantee all offscreen RTs and uResolution uniforms match the exact WebGL drawing buffer
    // dimensions (critical on DPR != 1 displays so half/quarter-res targets never offset or clip).
    renderer.getDrawingBufferSize(this.drawSize);
    if (
      this.drawSize.x > 0 &&
      this.drawSize.y > 0 &&
      (this.compositeRT.width !== this.drawSize.x || this.compositeRT.height !== this.drawSize.y)
    ) {
      this.setSize(renderer);
      this.blackBloomCleared = false;
      this.whiteBloomCleared = false;
    }

    if (!this.isSceneCacheCurrent(worldScene, groundObject, waterObject, characterObjects)) {
      this.rebuildSceneCache(worldScene, groundObject, waterObject, characterObjects);
    }

    const prevTarget = renderer.getRenderTarget();
    renderer.getClearColor(this.clearColorScratch);
    const prevAlpha = renderer.getClearAlpha();
    const prevOverride = worldScene.overrideMaterial;
    const prevBackground = worldScene.background;
    const prevMatrixAutoUpdate = worldScene.matrixWorldAutoUpdate;

    const prevGroundVisible = groundObject ? groundObject.visible : false;
    const prevWaterVisible = waterObject ? waterObject.visible : false;
    this.prevCharVisible.length = characterObjects.length;
    for (let i = 0; i < characterObjects.length; i++) {
      this.prevCharVisible[i] = characterObjects[i].visible;
    }

    // Update all worldScene and camera world matrices ONCE per frame, then freeze auto-updates
    // across all multi-pass renders (eliminates 12 redundant full-scene graph traversals/frame).
    worldCamera.updateMatrixWorld(true);
    worldScene.updateMatrixWorld(false);
    worldScene.matrixWorldAutoUpdate = false;
    this.updateGridLockOffsets(renderer, worldCamera, playerPos, playerObject ? playerObject.position.y : 0);

    worldScene.background = null;
    renderer.shadowMap.autoUpdate = false;

    // ------------------------------------------------------------------
    // 1. WORLD SOLIDS (+ translucent canopy) -> worldRT
    //    Updates directional shadow map once per frame.
    // ------------------------------------------------------------------
    if (groundObject) groundObject.visible = false;
    if (waterObject) waterObject.visible = false;
    for (let i = 0; i < characterObjects.length; i++) characterObjects[i].visible = false;

    renderer.shadowMap.needsUpdate = true;
    renderer.setRenderTarget(this.worldRT);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, true, true);
    renderer.render(worldScene, worldCamera);
    renderer.shadowMap.needsUpdate = false;

    // ------------------------------------------------------------------
    // 2. WORLD SOLID MASK -> worldMaskRT (skipping see-through canopy)
    // ------------------------------------------------------------------
    for (let i = 0; i < this.activeSkipDepthMeshes.length; i++) {
      this.activeSkipDepthMeshes[i].visible = false;
    }

    worldScene.overrideMaterial = this.worldSolidMaskMaterial;
    renderer.setRenderTarget(this.worldMaskRT);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, true, true);
    renderer.render(worldScene, worldCamera);
    worldScene.overrideMaterial = prevOverride;

    for (let i = 0; i < this.activeSkipDepthMeshes.length; i++) {
      this.activeSkipDepthMeshes[i].visible = true;
    }

    // ------------------------------------------------------------------
    // 3A. SMOOTH DARK FLOOR -> groundRT (receives exact texel-snapped PCF shadows!)
    // ------------------------------------------------------------------
    renderer.setRenderTarget(this.groundRT);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, true, true);
    if (groundObject && prevGroundVisible) {
      groundObject.visible = true;
      this.hideList(this.cachedWorldTopRoots);
      renderer.render(worldScene, worldCamera);
      this.restoreHidden();
      groundObject.visible = false;
    }

    // ------------------------------------------------------------------
    // 3B. WATER SURFACE -> waterBaseRT
    // ------------------------------------------------------------------
    renderer.setRenderTarget(this.waterBaseRT);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, true, true);
    if (waterObject && prevWaterVisible) {
      waterObject.visible = true;
      this.hideList(this.cachedWorldTopRoots);
      renderer.render(worldScene, worldCamera);
      this.restoreHidden();
      waterObject.visible = false;
    }

    // ------------------------------------------------------------------
    // 4. DEPTH-OCCLUDED 2x-FINE CHARACTERS -> charRT & charMaskRT
    //    Opaque world blockers write depth only (preserving skipDepthPrepass).
    // ------------------------------------------------------------------
    // 4a. Lit character RGB + alpha into charRT.
    renderer.setRenderTarget(this.charRT);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, true, true);

    for (let i = 0; i < this.activeSkipDepthMeshes.length; i++) {
      this.activeSkipDepthMeshes[i].visible = false;
    }
    worldScene.overrideMaterial = this.depthOnlyMaterial;
    renderer.render(worldScene, worldCamera);
    worldScene.overrideMaterial = prevOverride;
    for (let i = 0; i < this.activeSkipDepthMeshes.length; i++) {
      this.activeSkipDepthMeshes[i].visible = true;
    }

    for (let i = 0; i < characterObjects.length; i++) {
      characterObjects[i].visible = this.prevCharVisible[i];
    }
    this.hideList(this.cachedNonCharRoots);
    renderer.render(worldScene, worldCamera);
    this.restoreHidden();

    // 4b. Solid character silhouette mask into charMaskRT (Player G=1.0, Enemies/NPCs G=0.5).
    for (let i = 0; i < characterObjects.length; i++) characterObjects[i].visible = false;
    renderer.setRenderTarget(this.charMaskRT);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, true, true);

    for (let i = 0; i < this.activeSkipDepthMeshes.length; i++) {
      this.activeSkipDepthMeshes[i].visible = false;
    }
    worldScene.overrideMaterial = this.depthOnlyMaterial;
    renderer.render(worldScene, worldCamera);
    worldScene.overrideMaterial = prevOverride;
    for (let i = 0; i < this.activeSkipDepthMeshes.length; i++) {
      this.activeSkipDepthMeshes[i].visible = true;
    }

    for (let i = 0; i < characterObjects.length; i++) {
      characterObjects[i].visible = this.prevCharVisible[i];
    }
    this.hideList(this.cachedNonCharRoots);
    this.hideTransparentInRoots(characterObjects);

    const playerRoot = playerObject ?? characterObjects[0] ?? null;
    this.npcRoots.length = 0;
    for (let i = 0; i < characterObjects.length; i++) {
      const obj = characterObjects[i];
      if (obj !== playerRoot) this.npcRoots.push(obj);
    }

    // Draw player mask (R=1.0, G=1.0) first, then depth-tested enemies/NPCs (R=1.0, G=0.5).
    if (playerRoot && playerRoot.visible) {
      this.npcVis.length = this.npcRoots.length;
      for (let i = 0; i < this.npcRoots.length; i++) {
        this.npcVis[i] = this.npcRoots[i].visible;
        this.npcRoots[i].visible = false;
      }
      worldScene.overrideMaterial = this.playerCharMaskMaterial;
      renderer.render(worldScene, worldCamera);
      for (let i = 0; i < this.npcRoots.length; i++) {
        this.npcRoots[i].visible = this.npcVis[i];
      }
    }
    let hasVisibleNpc = false;
    for (let i = 0; i < this.npcRoots.length; i++) {
      if (this.npcRoots[i].visible) {
        hasVisibleNpc = true;
        break;
      }
    }
    if (hasVisibleNpc) {
      const pVis = playerRoot ? playerRoot.visible : false;
      if (playerRoot) playerRoot.visible = false;
      worldScene.overrideMaterial = this.npcCharMaskMaterial;
      renderer.render(worldScene, worldCamera);
      if (playerRoot) playerRoot.visible = pVis;
    }

    worldScene.overrideMaterial = prevOverride;
    for (let i = 0; i < this.hiddenTransChar.length; i++) {
      this.hiddenTransChar[i].visible = true;
    }
    this.hiddenTransChar.length = 0;
    this.restoreHidden();

    // ------------------------------------------------------------------
    // 5. QUARTER-RES GAUSSIAN BLACK BLOOM DARK HALO (blackBloomA/B)
    // ------------------------------------------------------------------
    if (this.config.blackBloomStrength > 0.001) {
      this.blackBloomCleared = false;
      renderer.setRenderTarget(this.blackBloomA);
      renderer.setClearColor(0x000000, 1);
      renderer.clear(true, false, false);
      renderer.render(this.blackSeedScene, this.postCamera);

      this.blurMaterial.uniforms.uRadius.value = this.config.blackBloomRadius;
      this.blurMaterial.uniforms.uInputTex.value = this.blackBloomA.texture;
      (this.blurMaterial.uniforms.uDirection.value as THREE.Vector2).set(1, 0);
      renderer.setRenderTarget(this.blackBloomB);
      renderer.clear(true, false, false);
      renderer.render(this.blurScene, this.postCamera);

      this.blurMaterial.uniforms.uInputTex.value = this.blackBloomB.texture;
      (this.blurMaterial.uniforms.uDirection.value as THREE.Vector2).set(0, 1);
      renderer.setRenderTarget(this.blackBloomA);
      renderer.clear(true, false, false);
      renderer.render(this.blurScene, this.postCamera);
    } else if (!this.blackBloomCleared) {
      renderer.setRenderTarget(this.blackBloomA);
      renderer.setClearColor(0x000000, 1);
      renderer.clear(true, false, false);
      this.blackBloomCleared = true;
    }

    // ------------------------------------------------------------------
    // 6. TYPOGRAPHIC GRASS & FLOWERS -> grassRT (depth-tested against world & chars)
    // ------------------------------------------------------------------
    renderer.setRenderTarget(this.grassRT);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, true, true);
    if (AsciiPostProcess.hasVisibleRenderables(grassScene) && grassScene) {
      for (let i = 0; i < this.activeSkipDepthMeshes.length; i++) {
        this.activeSkipDepthMeshes[i].visible = false;
      }
      worldScene.overrideMaterial = this.depthOnlyMaterial;
      renderer.render(worldScene, worldCamera);
      worldScene.overrideMaterial = prevOverride;
      for (let i = 0; i < this.activeSkipDepthMeshes.length; i++) {
        this.activeSkipDepthMeshes[i].visible = true;
      }
      renderer.render(grassScene, worldCamera);
    }

    // ------------------------------------------------------------------
    // 6B. TYPOGRAPHIC \ | / SPIRE CANOPY -> canopyRT (Level 1 only; skipped on Level 2)
    // ------------------------------------------------------------------
    let hasCanopy = false;
    if (canopyScene) {
      for (let i = 0; i < canopyScene.children.length; i++) {
        const ch = canopyScene.children[i];
        if (!ch.visible) continue;
        if ((ch as THREE.Mesh).isMesh || ch.children.length > 0) {
          hasCanopy = true;
          break;
        }
      }
    }
    this.compositeMaterial.uniforms.uHasCanopy.value = hasCanopy ? 1.0 : 0.0;
    if (hasCanopy && canopyScene) {
      renderer.setRenderTarget(this.canopyRT);
      renderer.setClearColor(0x000000, 0);
      renderer.clear(true, true, true);
      if (groundObject && prevGroundVisible) groundObject.visible = true;
      for (let i = 0; i < this.activeSkipDepthMeshes.length; i++) {
        this.activeSkipDepthMeshes[i].visible = false;
      }
      worldScene.overrideMaterial = this.depthOnlyMaterial;
      renderer.render(worldScene, worldCamera);
      worldScene.overrideMaterial = prevOverride;
      for (let i = 0; i < this.activeSkipDepthMeshes.length; i++) {
        this.activeSkipDepthMeshes[i].visible = true;
      }
      if (groundObject) groundObject.visible = false;
      renderer.render(canopyScene, worldCamera);
    }

    // ------------------------------------------------------------------
    // 7. HALF-RES SMOOTH DRIFTING FOG -> atmoRT (depth-tested against world solids)
    // ------------------------------------------------------------------
    renderer.setRenderTarget(this.atmoRT);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, true, true);
    if (atmoScene && this.config.fogOpacity > 0.005) {
      for (let i = 0; i < characterObjects.length; i++) characterObjects[i].visible = false;
      for (let i = 0; i < this.activeSkipDepthMeshes.length; i++) {
        this.activeSkipDepthMeshes[i].visible = false;
      }
      worldScene.overrideMaterial = this.depthOnlyMaterial;
      renderer.render(worldScene, worldCamera);
      worldScene.overrideMaterial = prevOverride;
      for (let i = 0; i < this.activeSkipDepthMeshes.length; i++) {
        this.activeSkipDepthMeshes[i].visible = true;
      }
      for (let i = 0; i < characterObjects.length; i++) {
        characterObjects[i].visible = this.prevCharVisible[i];
      }
      renderer.render(atmoScene, worldCamera);
    }

    // ------------------------------------------------------------------
    // 8. MULTI-TIER V2.2 COMPOSITE -> compositeRT
    // ------------------------------------------------------------------
    renderer.setRenderTarget(this.compositeRT);
    renderer.setClearColor(0x000000, 1);
    renderer.clear(true, true, true);
    renderer.render(this.compositeScene, this.postCamera);

    // 8B. Weather particles (Level 1 rain/spores, Level 2 sunset petals) + Editor overlay
    //     depth-tested against opaque world blockers (skipping see-through canopy).
    const hasWeather = AsciiPostProcess.hasVisibleRenderables(weatherScene);
    const hasOverlay = AsciiPostProcess.hasVisibleRenderables(overlayScene);
    if (hasWeather || hasOverlay) {
      renderer.clearDepth();
      for (let i = 0; i < this.activeSkipDepthMeshes.length; i++) {
        this.activeSkipDepthMeshes[i].visible = false;
      }
      worldScene.overrideMaterial = this.depthOnlyMaterial;
      renderer.render(worldScene, worldCamera);
      worldScene.overrideMaterial = prevOverride;
      for (let i = 0; i < this.activeSkipDepthMeshes.length; i++) {
        this.activeSkipDepthMeshes[i].visible = true;
      }

      if (hasWeather && weatherScene) renderer.render(weatherScene, worldCamera);
      if (hasOverlay && overlayScene) renderer.render(overlayScene, worldCamera);
    }

    // Restore scene visibility & state cleanly before bloom passes (keep cached skip-depth list intact).
    if (groundObject) groundObject.visible = prevGroundVisible;
    if (waterObject) waterObject.visible = prevWaterVisible;
    for (let i = 0; i < characterObjects.length; i++) {
      characterObjects[i].visible = this.prevCharVisible[i];
    }
    worldScene.overrideMaterial = prevOverride;
    worldScene.background = prevBackground;
    worldScene.matrixWorldAutoUpdate = prevMatrixAutoUpdate;

    // ------------------------------------------------------------------
    // 9. QUARTER-RES OPTICAL WHITE BLOOM (whiteBloomA/B) -> FINAL SCREEN OUTPUT
    // ------------------------------------------------------------------
    if (this.config.whiteBloomStrength > 0.001) {
      this.whiteBloomCleared = false;
      renderer.setRenderTarget(this.whiteBloomA);
      renderer.setClearColor(0x000000, 1);
      renderer.clear(true, false, false);
      renderer.render(this.whiteBrightScene, this.postCamera);

      this.blurMaterial.uniforms.uRadius.value = 1.65;
      this.blurMaterial.uniforms.uInputTex.value = this.whiteBloomA.texture;
      (this.blurMaterial.uniforms.uDirection.value as THREE.Vector2).set(1, 0);
      renderer.setRenderTarget(this.whiteBloomB);
      renderer.clear(true, false, false);
      renderer.render(this.blurScene, this.postCamera);

      this.blurMaterial.uniforms.uInputTex.value = this.whiteBloomB.texture;
      (this.blurMaterial.uniforms.uDirection.value as THREE.Vector2).set(0, 1);
      renderer.setRenderTarget(this.whiteBloomA);
      renderer.clear(true, false, false);
      renderer.render(this.blurScene, this.postCamera);
    } else if (!this.whiteBloomCleared) {
      renderer.setRenderTarget(this.whiteBloomA);
      renderer.setClearColor(0x000000, 1);
      renderer.clear(true, false, false);
      this.whiteBloomCleared = true;
    }

    renderer.setRenderTarget(null);
    renderer.setClearColor(this.clearColorScratch, prevAlpha);
    renderer.clear(true, true, true);
    renderer.render(this.finalScene, this.postCamera);

    if (prevTarget !== null) renderer.setRenderTarget(prevTarget);
  }

  public dispose(): void {
    this.groundRT.dispose();
    this.waterBaseRT.dispose();
    this.worldRT.dispose();
    this.worldMaskRT.dispose();
    this.charRT.dispose();
    this.charMaskRT.dispose();
    this.grassRT.dispose();
    this.canopyRT.dispose();
    this.worldDepthTex.dispose();
    this.canopyDepthTex.dispose();
    this.atmoRT.dispose();
    this.compositeRT.dispose();
    this.blackBloomA.dispose();
    this.blackBloomB.dispose();
    this.whiteBloomA.dispose();
    this.whiteBloomB.dispose();

    this.blackSeedMaterial.dispose();
    this.blurMaterial.dispose();
    this.compositeMaterial.dispose();
    this.whiteBrightMaterial.dispose();
    this.finalMaterial.dispose();
    this.fullscreenGeometry.dispose();
    this.depthOnlyMaterial.dispose();
    this.worldSolidMaskMaterial.dispose();
    this.playerCharMaskMaterial.dispose();
    this.npcCharMaskMaterial.dispose();
  }
}
