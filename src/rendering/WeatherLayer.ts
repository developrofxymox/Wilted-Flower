import * as THREE from 'three';
import type { FrameContext, IRenderLayer } from '../core/types';
import type { WeatherMode } from '../core/LevelTheme';
import type { TerrainGrid } from '../core/TerrainGrid';
import type { GlyphAtlas } from './GlyphAtlas';
import { V2_RENDER_DEFAULTS, type V2RenderConfig } from './V2RenderConfig';

interface WeatherProfile {
  readonly rainBase: number;
  readonly rainSquallAmp: number;
  readonly windBase: number;
  readonly windGustAmp: number;
  readonly fallSpeed: number;
  /** 0 = rain/drizzle streaks, 1 = twilight wind petals/pollen, 2 = viaduct dust + gust mist-spit, 3 = rising solar ash */
  readonly particleStyle: number;
  readonly ascendMode: number;
  readonly sporeScale: number;
  readonly petalScale: number;
  readonly lightningEnabled: boolean;
  readonly lightningMinInterval: number;
  readonly lightningMaxInterval: number;
  readonly lightningStrength: number;
  readonly lightningDistMin: number;
  readonly lightningDistMax: number;
  readonly firstStrikeMin: number;
  readonly firstStrikeMax: number;
}

const PROFILE_TUTORIAL: WeatherProfile = {
  rainBase: 0.14,
  rainSquallAmp: 0.03,
  windBase: 0.10,
  windGustAmp: 0.04,
  fallSpeed: 9.2,
  particleStyle: 0,
  ascendMode: 0,
  sporeScale: 1.0,
  petalScale: 0.78,
  lightningEnabled: false,
  lightningMinInterval: 99,
  lightningMaxInterval: 99,
  lightningStrength: 0,
  lightningDistMin: 0.5,
  lightningDistMax: 0.9,
  firstStrikeMin: 99,
  firstStrikeMax: 99,
};

const PROFILE_HOLLOW: WeatherProfile = {
  rainBase: 0.44,
  rainSquallAmp: 0.08,
  windBase: 0.18,
  windGustAmp: 0.07,
  fallSpeed: 12.4,
  particleStyle: 0,
  ascendMode: 0,
  sporeScale: 0.85,
  petalScale: 0.36,
  lightningEnabled: true,
  lightningMinInterval: 10.5,
  lightningMaxInterval: 19.5,
  lightningStrength: 0.74,
  lightningDistMin: 0.16,
  lightningDistMax: 0.95,
  firstStrikeMin: 5.0,
  firstStrikeMax: 9.5,
};

const PROFILE_ORCHARD: WeatherProfile = {
  rainBase: 0.32,
  rainSquallAmp: 0.07,
  windBase: 0.15,
  windGustAmp: 0.06,
  fallSpeed: 10.6,
  particleStyle: 0,
  ascendMode: 0,
  sporeScale: 1.05,
  petalScale: 0.55,
  lightningEnabled: true,
  lightningMinInterval: 14.0,
  lightningMaxInterval: 26.0,
  lightningStrength: 0.58,
  lightningDistMin: 0.32,
  lightningDistMax: 0.95,
  firstStrikeMin: 7.5,
  firstStrikeMax: 13.0,
};

const PROFILE_WHEATFIELD: WeatherProfile = {
  rainBase: 0.0,
  rainSquallAmp: 0.0,
  windBase: 0.22,
  windGustAmp: 0.07,
  fallSpeed: 2.2,
  particleStyle: 1,
  ascendMode: 0,
  sporeScale: 1.05,
  petalScale: 1.12,
  lightningEnabled: false,
  lightningMinInterval: 99,
  lightningMaxInterval: 99,
  lightningStrength: 0,
  lightningDistMin: 0.5,
  lightningDistMax: 0.9,
  firstStrikeMin: 99,
  firstStrikeMax: 99,
};

const PROFILE_COLONNADE: WeatherProfile = {
  rainBase: 0.08,
  rainSquallAmp: 0.04,
  windBase: 0.24,
  windGustAmp: 0.08,
  fallSpeed: 10.4,
  particleStyle: 2,
  ascendMode: 0,
  sporeScale: 0.95,
  petalScale: 0.72,
  lightningEnabled: true,
  lightningMinInterval: 15.0,
  lightningMaxInterval: 26.0,
  lightningStrength: 0.62,
  lightningDistMin: 0.24,
  lightningDistMax: 0.95,
  firstStrikeMin: 8.0,
  firstStrikeMax: 14.0,
};

const PROFILE_CITADEL: WeatherProfile = {
  rainBase: 0.0,
  rainSquallAmp: 0.0,
  windBase: 0.15,
  windGustAmp: 0.05,
  fallSpeed: 1.6,
  particleStyle: 3,
  ascendMode: 1,
  sporeScale: 1.05,
  petalScale: 0.92,
  lightningEnabled: false,
  lightningMinInterval: 99,
  lightningMaxInterval: 99,
  lightningStrength: 0,
  lightningDistMin: 0.5,
  lightningDistMax: 0.9,
  firstStrikeMin: 99,
  firstStrikeMax: 99,
};

const PROFILE_STORM_CRAGS: WeatherProfile = {
  rainBase: 0.48,
  rainSquallAmp: 0.08,
  windBase: 0.20,
  windGustAmp: 0.08,
  fallSpeed: 12.4,
  particleStyle: 0,
  ascendMode: 0,
  sporeScale: 0.72,
  petalScale: 0.36,
  lightningEnabled: true,
  lightningMinInterval: 2.2,
  lightningMaxInterval: 5.2,
  lightningStrength: 1.0,
  lightningDistMin: 0.08,
  lightningDistMax: 0.68,
  firstStrikeMin: 1.0,
  firstStrikeMax: 2.2,
};

const WEATHER_VERTEX_SHADER = /* glsl */ `
  attribute vec3 aOffset;
  attribute float aSpeed;
  attribute float aGlyphIndex;
  attribute vec3 aColor;
  attribute float aType; // 0.0 = primary weather, 1.0 = firefly/spore/ember, 2.0 = petal/ash/dust

  uniform float uTime;
  uniform vec2 uPlayerPos;
  uniform float uBaseY;
  uniform vec2 uBounds;
  uniform float uWindGust;
  uniform float uRainIntensity;
  uniform float uLightningFlash;
  uniform float uAscendMode;
  uniform float uFallSpeed;
  uniform float uParticleStyle;
  uniform float uSporeScale;
  uniform float uPetalScale;

  varying vec2 vUv;
  varying float vGlyphIndex;
  varying vec3 vColor;
  varying float vAlpha;
  varying float vStreakMode;
  varying float vEmberGlow;

  void main() {
    vUv = uv;
    vGlyphIndex = aGlyphIndex;
    vColor = aColor;
    vAlpha = 0.0;
    vStreakMode = 0.0;
    vEmberGlow = 0.0;

    vec2 pos = aOffset.xy;
    vec2 localPos = position.xy;
    float worldY = 2.0 + aOffset.z * 1.8;

    if (aType < 0.5) {
      if (uAscendMode > 0.5) {
        // Act 5 (High-Noon Celestial Ash): solemn rising incandescent gold-white ash embers.
        if (aOffset.z > 0.46) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }
        float riseRate = 0.85 + aSpeed * 0.65;
        float cycle = fract(aOffset.z * 3.71 + uTime * riseRate * 0.14);
        worldY = 0.45 + cycle * 4.35;
        pos.x -= uTime * (0.50 + uWindGust * 1.15) * aSpeed - sin(uTime * 1.25 + aOffset.z * 18.0) * 1.25;
        pos.y += uTime * (0.75 + 0.45 * aSpeed) + cos(uTime * 0.95 + aOffset.z * 14.0) * 0.85;
        float env = sin(cycle * 3.14159265);
        float flicker = 0.62 + 0.38 * sin(uTime * 3.6 + aOffset.z * 25.0);
        vAlpha = env * flicker * 0.86;
        vEmberGlow = 1.0;
        localPos *= vec2(0.72, 0.52);
      } else if (uParticleStyle > 1.5 && uParticleStyle < 2.5) {
        // Act 4 (High-Altitude Viaduct): calm mist-spit ASCII drops & quiet marble dust motes.
        if (aOffset.z < 0.24) {
          float mistGate = clamp(uRainIntensity * 1.4, 0.0, 0.24);
          if (uRainIntensity <= 0.02 || aOffset.z > mistGate) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }
          float fallVel = uFallSpeed * aSpeed;
          const float steadySlope = 0.055;
          pos.x -= uTime * fallVel * steadySlope;
          pos.y -= uTime * fallVel;
          worldY = 1.5 + aOffset.z * 8.5;
          localPos *= vec2(0.58, 0.92);
          vStreakMode = 1.0;
          vAlpha = clamp(0.14 + uRainIntensity * 0.46 + uLightningFlash * 0.16, 0.0, 0.42);
        } else if (aOffset.z < 0.62) {
          float driftVel = 0.72 * aSpeed;
          pos.x -= uTime * driftVel;
          pos.y -= uTime * driftVel * 0.22 + sin(uTime * 0.65 + aOffset.z * 19.0) * 0.55;
          worldY = 1.0 + fract(aOffset.z * 4.3) * 2.7;
          localPos *= vec2(0.58, 0.44);
          vAlpha = clamp(0.20 + 0.12 * uWindGust + 0.14 * uLightningFlash, 0.0, 0.52);
        } else {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }
      } else if (uParticleStyle > 0.5) {
        // Act 3 (Golden Twilight): calm drifting dusk pollen motes & gentle petals.
        if (aOffset.z > 0.48) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }
        float driftVel = 0.68 * aSpeed;
        pos.x -= uTime * driftVel;
        pos.y -= uTime * driftVel * 0.20 + sin(uTime * 0.62 + aOffset.z * 15.0) * 0.65;
        worldY = 1.0 + fract(aOffset.z * 3.1) * 2.6;
        localPos *= vec2(0.66, 0.50);
        vAlpha = 0.30 + 0.24 * (0.5 + 0.5 * sin(uTime * 1.2 + aOffset.z * 16.0));
      } else {
        // Acts 0, 1, 2 & TESTLVL1 (Subtle Grounded ASCII Rain): consistent, calm, nearly-vertical
        // typographic drops (zero sideways flying streaks across the camera).
        float densityGate = clamp(0.10 + uRainIntensity * 0.68, 0.0, 0.78);
        if (uRainIntensity <= 0.01 || aOffset.z > densityGate) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }
        // Steady consistent fall cadence & subtle fixed ~3.2 deg calligraphic slant (matches Act 1).
        float fallVel = uFallSpeed * aSpeed;
        const float steadySlope = 0.055;
        pos.x -= uTime * fallVel * steadySlope;
        pos.y -= uTime * fallVel;
        worldY = 1.4 + aOffset.z * 2.5;

        // Crisp slender ASCII character silhouette matching the world's typographic scale.
        localPos.x *= 0.64;
        localPos.y *= 1.05;
        const float tiltAngle = 0.055;
        float ca = cos(tiltAngle);
        float sa = sin(tiltAngle);
        localPos = vec2(localPos.x * ca + localPos.y * sa, -localPos.x * sa + localPos.y * ca);

        vStreakMode = 1.0;
        vAlpha = clamp(
          mix(0.16, 0.34, uRainIntensity) * (0.78 + 0.22 * aSpeed) + uLightningFlash * 0.20,
          0.0,
          0.54
        );
      }
    } else if (aType < 1.5) {
      // Drifting fireflies / ash spores / pollen motes / rising embers (calm drift).
      if (uAscendMode > 0.5) {
        float cycle = fract(aOffset.z * 2.31 + uTime * 0.09 * aSpeed);
        worldY = 0.5 + cycle * 4.1;
        pos.x -= uTime * 0.24 * aSpeed - sin(uTime * 0.65 + aOffset.z * 9.0) * 0.65;
        pos.y += uTime * 0.52 * aSpeed + cos(uTime * 0.55 + aOffset.z * 11.0) * 0.55;
        float env = sin(cycle * 3.14159265);
        vAlpha = env * (0.42 + 0.50 * (0.5 + 0.5 * sin(uTime * 2.2 + aOffset.z * 14.0))) * uSporeScale;
        vEmberGlow = 0.95;
        localPos *= vec2(0.76, 0.56);
      } else {
        pos.x -= uTime * 0.16 * aSpeed;
        pos.x += sin(uTime * 0.50 + aOffset.z * 6.28318) * 0.72;
        pos.y += cos(uTime * 0.42 + aOffset.z * 6.28318) * 0.60;
        worldY = 1.1 + aOffset.z * 2.1;
        vAlpha = clamp(
          (0.24 + 0.48 * (0.5 + 0.5 * sin(uTime * 1.9 + aOffset.z * 12.0))) * uSporeScale,
          0.0,
          0.78
        );
        localPos *= vec2(0.78, 0.62);
      }
    } else {
      // Wilted petals / sunlit dusk petals / rising ash flakes (minimal sway).
      if (uAscendMode > 0.5) {
        float cycle = fract(aOffset.z * 1.87 + uTime * 0.08 * aSpeed);
        worldY = 0.6 + cycle * 4.4;
        pos.x -= uTime * 0.22 * aSpeed - sin(uTime * 0.70 + aOffset.z * 6.28318) * 0.70;
        pos.y += uTime * 0.44 * aSpeed;
        float tumble = uTime * 0.65 + aOffset.z * 6.28318;
        float ct = cos(tumble);
        float st = sin(tumble);
        localPos *= vec2(0.74, 0.58);
        localPos = vec2(localPos.x * ct - localPos.y * st, localPos.x * st + localPos.y * ct);
        vAlpha = clamp(sin(cycle * 3.14159265) * 0.72 * uPetalScale, 0.0, 0.82);
        vEmberGlow = 0.82;
      } else {
        pos.x -= uTime * 0.32 * aSpeed;
        pos.y -= uTime * 0.34 * aSpeed;
        pos.x += sin(uTime * 0.65 + aOffset.z * 6.28318) * 0.70;
        worldY = 1.2 + aOffset.z * 2.6;
        float tumble = sin(uTime * 0.90 + aOffset.z * 10.0) * 0.28;
        float ct = cos(tumble);
        float st = sin(tumble);
        localPos *= vec2(0.80, 0.64);
        localPos = vec2(localPos.x * ct - localPos.y * st, localPos.x * st + localPos.y * ct);
        vAlpha = clamp(0.54 * uPetalScale, 0.0, 0.74);
      }
    }

    // Wrap particles seamlessly around the player so weather is infinite, then
    // map the 2D gameplay position into the tilted 3D world (x, height, -gy).
    vec2 rel = mod(pos - uPlayerPos + uBounds * 0.5, uBounds) - uBounds * 0.5;
    vec3 worldCenter = vec3(uPlayerPos.x + rel.x, uBaseY + worldY, -(uPlayerPos.y + rel.y));

    vec4 worldPosition = vec4(worldCenter + vec3(localPos.x, localPos.y, 0.0), 1.0);
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`;

const WEATHER_FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D uAtlas;
  uniform vec2 uAtlasGrid;
  uniform vec3 uWeatherTint;
  uniform float uLightningFlash;

  varying vec2 vUv;
  varying float vGlyphIndex;
  varying vec3 vColor;
  varying float vAlpha;
  varying float vStreakMode;
  varying float vEmberGlow;

  void main() {
    float idx = floor(vGlyphIndex + 0.5);
    float col = mod(idx, uAtlasGrid.x);
    float row = floor(idx / uAtlasGrid.x);

    vec2 atlasUv = vec2(
      (col + vUv.x) / uAtlasGrid.x,
      1.0 - ((row + 1.0 - vUv.y) / uAtlasGrid.y)
    );

    float glyphAlpha = texture2D(uAtlas, atlasUv).a;

    if (vStreakMode > 0.5) {
      // Subtle ASCII-themed raindrops: crisp typographic glyph ('|', ':', ';', ''', ',')
      // with delicate moonlight tint and restrained opacity.
      if (glyphAlpha < 0.22) discard;
      float crispGlyph = smoothstep(0.22, 0.78, glyphAlpha);
      vec3 rainCol = mix(uWeatherTint * 0.96, vec3(0.82, 0.90, 0.98), 0.24 + 0.56 * uLightningFlash);
      rainCol *= (0.88 + 0.52 * uLightningFlash);
      gl_FragColor = vec4(rainCol, clamp(crispGlyph * vAlpha, 0.0, 0.46));
      return;
    }

    if (vEmberGlow > 0.5) {
      // Rising solar ash embers blend crisp ASCII glyph + warm incandescent center spark.
      vec2 d = vUv - vec2(0.5);
      float spark = exp(-dot(d, d) * 20.0) * 0.55;
      float combinedAlpha = max(glyphAlpha, spark);
      if (combinedAlpha < 0.12) discard;

      vec3 emberCol = mix(vec3(1.0, 0.74, 0.30), vec3(1.0, 0.97, 0.86), clamp(spark + 0.45, 0.0, 1.0));
      vec3 tinted = mix(uWeatherTint, emberCol, 0.74);
      gl_FragColor = vec4(tinted, clamp(combinedAlpha * vAlpha, 0.0, 0.94));
      return;
    }

    if (glyphAlpha < 0.15) discard;

    float particleLum = clamp(dot(vColor, vec3(0.299, 0.587, 0.114)), 0.35, 1.0);
    vec3 tinted = mix(vColor, uWeatherTint * (0.68 + 0.52 * particleLum), 0.78);
    tinted = mix(tinted, vec3(0.84, 0.92, 1.0), uLightningFlash * 0.38);
    gl_FragColor = vec4(tinted, clamp(glyphAlpha * vAlpha, 0.0, 0.92));
  }
`;

// Ground-hugging ASCII-dotted raindrop impact ripple rings (y = 0.05 around player, zero CPU allocations).
const SPLASH_VERTEX_SHADER = /* glsl */ `
  attribute vec3 aSplashOffset;
  attribute float aSplashSpeed;

  uniform float uTime;
  uniform vec2 uPlayerPos;
  uniform vec2 uSplashBounds;
  uniform float uRainIntensity;
  uniform float uLightningFlash;
  uniform highp sampler2D uHeightMap;
  uniform float uHeightMin;
  uniform float uHeightMax;
  uniform float uHasElevation;
  uniform float uWorldSize;

  varying float vRingT;
  varying float vRingAngle;
  varying float vAlpha;

  float sHash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
  }

  void main() {
    vRingT = 0.0;
    vRingAngle = 0.0;
    vAlpha = 0.0;
    // Only visible when rain/drizzle is active; reaches 100% ripple density in heavy storm.
    float activeCut = smoothstep(0.10, 0.88, uRainIntensity) * mix(0.75, 1.0, smoothstep(0.62, 0.85, uRainIntensity));
    if (uRainIntensity <= 0.10 || aSplashOffset.z > activeCut) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }

    float cycle = uTime * aSplashSpeed + aSplashOffset.z * 19.73;
    float life = fract(cycle);
    float cycleId = floor(cycle);

    // Deterministic per-cycle scatter so raindrops patter naturally across new ground spots.
    vec2 jitter = vec2(
      sHash(vec2(cycleId, aSplashOffset.z * 97.1)) - 0.5,
      sHash(vec2(cycleId + 13.7, aSplashOffset.z * 53.3)) - 0.5
    ) * 5.2;

    vec2 basePos = aSplashOffset.xy + jitter;
    vec2 rel = mod(basePos - uPlayerPos + uSplashBounds * 0.5, uSplashBounds) - uSplashBounds * 0.5;
    vec2 world2D = uPlayerPos + rel;

    // Seat splash ripples cleanly onto both water surface (y = 0.05) and elevated stone/plateaus,
    // hiding splashes on sheer vertical cliff faces.
    float splashY = 0.05;
    if (uHasElevation > 0.5) {
      vec2 hUv = clamp((world2D + uWorldSize * 0.5) / max(uWorldSize, 1.0), vec2(0.0), vec2(1.0));
      float hC = mix(uHeightMin, uHeightMax, texture2D(uHeightMap, hUv).r);
      float hStep = 0.9 / max(uWorldSize, 1.0);
      float hR = mix(uHeightMin, uHeightMax, texture2D(uHeightMap, clamp(hUv + vec2(hStep, 0.0), vec2(0.0), vec2(1.0))).r);
      float hU = mix(uHeightMin, uHeightMax, texture2D(uHeightMap, clamp(hUv + vec2(0.0, hStep), vec2(0.0), vec2(1.0))).r);
      float localSlope = length(vec2(hR - hC, hU - hC)) / 0.9;
      if (localSlope > 0.42 && hC > 0.1) {
        gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        return;
      }
      splashY = max(0.05, hC + 0.05);
    }

    // RingGeometry(0.07, 0.14) rotated into XZ plane: normalize radial band 0..1 & angle for ASCII stipple.
    float localR = length(position.xz);
    vRingT = clamp((localR - 0.07) / 0.07, 0.0, 1.0);
    vRingAngle = atan(position.z, position.x);

    float expandScale = 0.22 + pow(max(0.0001, life), 0.70) * 1.25;
    float popIn = smoothstep(0.0, 0.14, life);
    float fadeOut = pow(max(0.0001, 1.0 - life), 1.55);
    float rainGain = smoothstep(0.10, 0.50, uRainIntensity) * mix(1.0, 1.32, smoothstep(0.62, 0.88, uRainIntensity));
    vAlpha = popIn * fadeOut * rainGain * (1.0 + uLightningFlash * 0.65);

    vec3 worldCenter = vec3(world2D.x, splashY, -world2D.y);
    vec3 worldPos = worldCenter + vec3(position.x * expandScale, 0.0, position.z * expandScale);
    gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
  }
`;

const SPLASH_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;
  uniform vec3 uWeatherTint;
  uniform float uLightningFlash;

  varying float vRingT;
  varying float vRingAngle;
  varying float vAlpha;

  void main() {
    float band = sin(clamp(vRingT, 0.0, 1.0) * 3.14159265);
    // Crisp 8-dot ASCII-stippled puddle ring instead of a solid smooth vector circle.
    float dotPattern = step(0.18, cos(vRingAngle * 8.0));
    float alpha = clamp(band * dotPattern * vAlpha * 0.30, 0.0, 0.36);
    if (alpha < 0.01) discard;

    vec3 col = mix(uWeatherTint * 1.02, vec3(0.82, 0.90, 0.98), 0.30 + 0.48 * uLightningFlash);
    col *= (0.94 + 0.36 * uLightningFlash);
    gl_FragColor = vec4(col, alpha);
  }
`;

const FOG_VERTEX_SHADER = /* glsl */ `
  varying vec3 vWPos;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const FOG_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;
  varying vec3 vWPos;

  uniform float uFogPhase;
  uniform float uFogOpacity;
  uniform float uLightningFlash;
  uniform vec3 uPlayerPos;
  uniform vec3 uOverallLightColor;
  uniform vec3 uAmbientTintColor;
  uniform vec3 uFogColor;

  float fHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float fNoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(fHash(i), fHash(i + vec2(1.0, 0.0)), f.x),
      mix(fHash(i + vec2(0.0, 1.0)), fHash(i + vec2(1.0, 1.0)), f.x),
      f.y
    );
  }
  float fFbm(vec2 p) {
    float v = 0.0, a = 0.54;
    for (int i = 0; i < 3; i++) {
      v += a * fNoise(p);
      p *= 2.03;
      a *= 0.5;
    }
    return v;
  }

  void main() {
    if (uFogOpacity <= 0.005) discard;
    // Monotonic CPU-accumulated atmospheric crawl (~0.015..0.030 world-units/sec);
    // never multiplies elapsed time by oscillating wind gusts so mist never whips across screen.
    vec2 drift = vec2(uFogPhase, -uFogPhase * 0.42);
    vec2 p1 = (vWPos.xz + drift) * 0.11;
    vec2 warp = vec2(fFbm(p1 + vec2(3.1, 1.7)), fFbm(p1 + vec2(-2.4, 4.3)));
    float ribbon = fFbm((vWPos.xz - drift * 0.85) * 0.14 + warp * 1.25);

    float distFromPlayer = length(vWPos.xz - uPlayerPos.xz);
    float edgeFade = 1.0 - smoothstep(18.0, 27.0, distFromPlayer);
    float playerPart = smoothstep(0.65, 2.6, distFromPlayer);

    float density = smoothstep(0.36, 0.80, ribbon) * edgeFade * (0.36 + 0.64 * playerPart);
    float flashLift = 1.0 + uLightningFlash * 0.28;
    float heavyStormBoost = smoothstep(0.68, 0.86, uFogOpacity);
    float alpha = clamp(
      density * uFogOpacity * mix(0.24, 0.38, heavyStormBoost) * flashLift,
      0.0,
      mix(0.38, 0.52, heavyStormBoost)
    );
    if (alpha < 0.003) discard;

    vec3 lowFog = mix(uFogColor * 1.15 + vec3(0.06), uAmbientTintColor * 0.95 + vec3(0.08), 0.25);
    vec3 hiFog  = mix(uFogColor * 1.85 + vec3(0.14), uOverallLightColor * 0.85, 0.38);
    vec3 fogCol = mix(lowFog, hiFog, density);

    // Overhead sheet-lightning illumination scattering through upper cloud/mist banks.
    vec3 skyScatter = vec3(0.56, 0.72, 0.96) * uLightningFlash * (0.28 + 0.62 * density);
    fogCol = min(fogCol + skyScatter, vec3(0.92, 0.96, 1.0));

    gl_FragColor = vec4(fogCol, alpha);
  }
`;

const SPLASH_COUNT = 220;

export class WeatherLayer implements IRenderLayer {
  public readonly object3D = new THREE.Group();
  /** Ground-hugging smooth FBM mist planes rendered into `atmoRT` (unquantized). */
  public readonly fogObject3D = new THREE.Group();

  private readonly particleGeometry: THREE.PlaneGeometry;
  private readonly particleMesh: THREE.InstancedMesh;
  private readonly material: THREE.ShaderMaterial;

  private readonly splashGeometry: THREE.RingGeometry;
  private readonly splashMesh: THREE.InstancedMesh;
  private readonly splashMaterial: THREE.ShaderMaterial;

  private readonly fogMaterial: THREE.ShaderMaterial;
  private readonly fogGeometry: THREE.PlaneGeometry;

  private readonly defaultMode: WeatherMode;
  private readonly terrain: TerrainGrid | null;
  private readonly fallbackHeightTex: THREE.DataTexture;
  private profile: WeatherProfile;
  private configWindSpeed: number;

  // Dynamic weather state (all scalar fields — zero per-frame heap allocations).
  private rainIntensity = 0;
  private windIntensity = 0;
  private fogPhase = 0;
  private lightningFlash = 0;
  private strikeTimer = -1;
  private strikePeak = 0;
  private nextStrikeCountdown = 5.0;

  // Fixed 2-slot acoustic thunder delay queue (zero array allocations).
  private thunderDelay0 = -1;
  private thunderDist0 = 0;
  private thunderDelay1 = -1;
  private thunderDist1 = 0;
  private readyThunderDist = -1;

  constructor(
    atlas: GlyphAtlas,
    mode: WeatherMode = 'rain',
    rainCount = 760,
    sporeCount = 170,
    petalCount = 85,
    config: Readonly<V2RenderConfig> = V2_RENDER_DEFAULTS,
    terrain: TerrainGrid | null = null,
  ) {
    this.defaultMode = mode;
    this.terrain = terrain;
    this.fallbackHeightTex = new THREE.DataTexture(new Uint8Array([0, 128, 128, 255]), 1, 1, THREE.RGBAFormat);
    this.fallbackHeightTex.needsUpdate = true;
    this.configWindSpeed = config.windSpeed;
    this.profile = mode === 'petals' ? PROFILE_WHEATFIELD : PROFILE_HOLLOW;
    this.rainIntensity = this.profile.rainBase;
    this.windIntensity = this.profile.windBase;
    this.nextStrikeCountdown = this.pickRange(
      this.profile.firstStrikeMin,
      this.profile.firstStrikeMax,
    );

    const total = rainCount + sporeCount + petalCount;
    const boundsX = 48;
    const boundsY = 48;
    const petals = mode === 'petals';

    this.particleGeometry = new THREE.PlaneGeometry(0.42, 0.72);
    const offsets = new Float32Array(total * 3);
    const speeds = new Float32Array(total);
    const glyphIndices = new Float32Array(total);
    const colors = new Float32Array(total * 3);
    const types = new Float32Array(total);

    const pipeIdx = atlas.getIndex('|');
    const colonIdx = atlas.getIndex(':');
    const semiIdx = atlas.getIndex(';');
    const dotIdx = atlas.getIndex('.');
    const commaIdx = atlas.getIndex(',');
    const aposIdx = atlas.getIndex("'");
    const petalIdx = atlas.getIndex('*');
    const rainGlyphs = [pipeIdx, colonIdx, aposIdx, semiIdx, pipeIdx, commaIdx];

    for (let i = 0; i < total; i++) {
      offsets[i * 3 + 0] = (Math.random() - 0.5) * boundsX;
      offsets[i * 3 + 1] = (Math.random() - 0.5) * boundsY;
      offsets[i * 3 + 2] = Math.random();

      if (i < rainCount) {
        types[i] = 0.0;
        // Tight, consistent rainfall cadence (calm uniform rhythm rather than erratic gusts).
        speeds[i] = 0.90 + Math.random() * 0.24;
        glyphIndices[i] = rainGlyphs[i % rainGlyphs.length];
        colors[i * 3 + 0] = 0.78 + Math.random() * 0.16;
        colors[i * 3 + 1] = 0.82 + Math.random() * 0.14;
        colors[i * 3 + 2] = 0.86 + Math.random() * 0.12;
      } else if (i < rainCount + sporeCount) {
        types[i] = 1.0;
        speeds[i] = 0.8 + Math.random() * 0.45;
        glyphIndices[i] = dotIdx;
        colors[i * 3 + 0] = petals ? 0.92 : 0.62;
        colors[i * 3 + 1] = petals ? 0.62 : 0.72;
        colors[i * 3 + 2] = petals ? 0.34 : 0.52;
      } else {
        types[i] = 2.0;
        speeds[i] = 0.65 + Math.random() * 0.75;
        glyphIndices[i] = petalIdx;
        colors[i * 3 + 0] = petals ? 0.88 : 0.66;
        colors[i * 3 + 1] = petals ? 0.42 : 0.46;
        colors[i * 3 + 2] = petals ? 0.28 : 0.42;
      }
    }

    this.particleGeometry.setAttribute('aOffset', new THREE.InstancedBufferAttribute(offsets, 3));
    this.particleGeometry.setAttribute('aSpeed', new THREE.InstancedBufferAttribute(speeds, 1));
    this.particleGeometry.setAttribute(
      'aGlyphIndex',
      new THREE.InstancedBufferAttribute(glyphIndices, 1),
    );
    this.particleGeometry.setAttribute('aColor', new THREE.InstancedBufferAttribute(colors, 3));
    this.particleGeometry.setAttribute('aType', new THREE.InstancedBufferAttribute(types, 1));

    const initialTint = new THREE.Color(petals ? '#ffd2a8' : '#8ca6c4');

    this.material = new THREE.ShaderMaterial({
      vertexShader: WEATHER_VERTEX_SHADER,
      fragmentShader: WEATHER_FRAGMENT_SHADER,
      uniforms: {
        uAtlas: { value: atlas.texture },
        uAtlasGrid: { value: new THREE.Vector2(atlas.cols, atlas.rows) },
        uTime: { value: 0 },
        uPlayerPos: { value: new THREE.Vector2(0, 0) },
        uBaseY: { value: 0 },
        uBounds: { value: new THREE.Vector2(boundsX, boundsY) },
        uWeatherTint: { value: initialTint.clone() },
        uWindGust: { value: this.windIntensity },
        uRainIntensity: { value: this.rainIntensity },
        uLightningFlash: { value: 0 },
        uAscendMode: { value: this.profile.ascendMode },
        uFallSpeed: { value: this.profile.fallSpeed },
        uParticleStyle: { value: this.profile.particleStyle },
        uSporeScale: { value: this.profile.sporeScale },
        uPetalScale: { value: this.profile.petalScale },
      },
      transparent: true,
      depthWrite: false,
    });

    this.particleMesh = new THREE.InstancedMesh(this.particleGeometry, this.material, total);
    this.particleMesh.frustumCulled = false;
    this.particleMesh.castShadow = false;
    this.particleMesh.receiveShadow = false;
    this.object3D.add(this.particleMesh);

    // Ground raindrop impact splash rings (y = 0.05, GPU-animated, hidden on dry biomes).
    this.splashGeometry = new THREE.RingGeometry(0.07, 0.14, 14);
    this.splashGeometry.rotateX(-Math.PI / 2);

    const splashBoundsX = 30;
    const splashBoundsY = 26;
    const splashOffsets = new Float32Array(SPLASH_COUNT * 3);
    const splashSpeeds = new Float32Array(SPLASH_COUNT);
    for (let i = 0; i < SPLASH_COUNT; i++) {
      splashOffsets[i * 3 + 0] = (Math.random() - 0.5) * splashBoundsX;
      splashOffsets[i * 3 + 1] = (Math.random() - 0.5) * splashBoundsY;
      // Evenly stratified 0..1 threshold so density scales smoothly with uRainIntensity.
      splashOffsets[i * 3 + 2] = (i + Math.random()) / SPLASH_COUNT;
      splashSpeeds[i] = 1.65 + Math.random() * 1.25;
    }

    this.splashGeometry.setAttribute(
      'aSplashOffset',
      new THREE.InstancedBufferAttribute(splashOffsets, 3),
    );
    this.splashGeometry.setAttribute(
      'aSplashSpeed',
      new THREE.InstancedBufferAttribute(splashSpeeds, 1),
    );

    this.splashMaterial = new THREE.ShaderMaterial({
      vertexShader: SPLASH_VERTEX_SHADER,
      fragmentShader: SPLASH_FRAGMENT_SHADER,
      uniforms: {
        uTime: { value: 0 },
        uPlayerPos: { value: new THREE.Vector2(0, 0) },
        uSplashBounds: { value: new THREE.Vector2(splashBoundsX, splashBoundsY) },
        uRainIntensity: { value: this.rainIntensity },
        uLightningFlash: { value: 0 },
        uWeatherTint: { value: initialTint.clone() },
        uHeightMap: { value: terrain ? terrain.heightTex : this.fallbackHeightTex },
        uHeightMin: { value: terrain ? terrain.heightMin : 0 },
        uHeightMax: { value: terrain ? terrain.heightMax : 1 },
        uHasElevation: { value: terrain && terrain.hasElevation ? 1.0 : 0.0 },
        uWorldSize: { value: terrain ? terrain.worldSize : 128 },
      },
      transparent: true,
      depthTest: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this.splashMesh = new THREE.InstancedMesh(
      this.splashGeometry,
      this.splashMaterial,
      SPLASH_COUNT,
    );
    this.splashMesh.frustumCulled = false;
    this.splashMesh.castShadow = false;
    this.splashMesh.receiveShadow = false;
    this.splashMesh.visible = this.rainIntensity > 0.08;
    this.object3D.add(this.splashMesh);

    // Ground-hugging 2-tier drifting FBM fog planes (fed into atmoRT for unquantized mist).
    this.fogMaterial = new THREE.ShaderMaterial({
      vertexShader: FOG_VERTEX_SHADER,
      fragmentShader: FOG_FRAGMENT_SHADER,
      uniforms: {
        uFogPhase: { value: 0 },
        uFogOpacity: { value: config.fogOpacity },
        uLightningFlash: { value: 0 },
        uPlayerPos: { value: new THREE.Vector3(0, 0, 0) },
        uOverallLightColor: { value: new THREE.Color(config.overallLightColor) },
        uAmbientTintColor: { value: new THREE.Color(config.ambientTintColor) },
        uFogColor: { value: new THREE.Color('#192434') },
      },
      transparent: true,
      depthTest: true,
      depthWrite: false,
    });

    this.fogGeometry = new THREE.PlaneGeometry(56, 56);
    const fogLow = new THREE.Mesh(this.fogGeometry, this.fogMaterial);
    fogLow.rotation.x = -Math.PI / 2;
    fogLow.position.y = 0.52;
    fogLow.frustumCulled = false;
    fogLow.castShadow = false;
    fogLow.receiveShadow = false;
    this.fogObject3D.add(fogLow);

    const fogMid = new THREE.Mesh(this.fogGeometry, this.fogMaterial);
    fogMid.rotation.x = -Math.PI / 2;
    fogMid.position.y = 1.18;
    fogMid.frustumCulled = false;
    fogMid.castShadow = false;
    fogMid.receiveShadow = false;
    this.fogObject3D.add(fogMid);
    this.fogObject3D.visible = config.fogOpacity > 0.005;
  }

  private pickRange(min: number, max: number): number {
    return min + Math.random() * Math.max(0, max - min);
  }

  private static evalLightningEnvelope(t: number): number {
    if (t < 0 || t >= 0.55) return 0;
    if (t < 0.06) {
      // Sharp initial strike spike (0.00..0.06s -> 0.95).
      const u = t / 0.06;
      return 0.95 * (1 - (1 - u) * (1 - u));
    }
    if (t < 0.11) {
      // Quick flicker dip (0.06..0.11s -> 0.30).
      const u = (t - 0.06) / 0.05;
      return 0.95 + (0.3 - 0.95) * u;
    }
    if (t < 0.18) {
      // Secondary fork re-strike (0.11..0.18s -> 0.80).
      const u = (t - 0.11) / 0.07;
      return 0.3 + (0.8 - 0.3) * (1 - (1 - u) * (1 - u));
    }
    // Smooth exponential afterglow (0.18..0.55s -> 0.0).
    const u = (t - 0.18) / (0.55 - 0.18);
    return 0.8 * Math.exp(-4.6 * u) * (1 - u);
  }

  private queueThunder(delaySeconds: number, distance01: number): void {
    if (this.thunderDelay0 < 0) {
      this.thunderDelay0 = delaySeconds;
      this.thunderDist0 = distance01;
    } else if (this.thunderDelay1 < 0) {
      this.thunderDelay1 = delaySeconds;
      this.thunderDist1 = distance01;
    } else if (this.thunderDelay0 <= this.thunderDelay1) {
      this.thunderDelay0 = delaySeconds;
      this.thunderDist0 = distance01;
    } else {
      this.thunderDelay1 = delaySeconds;
      this.thunderDist1 = distance01;
    }
  }

  /** Configure biome-specific weather, wind squalls, rain intensity, embers & storm lightning. */
  public setWeatherProfile(levelId: string): void {
    let next: WeatherProfile;
    switch (levelId) {
      case 'act0_tutorial':
        next = PROFILE_TUTORIAL;
        break;
      case 'act1_hollow':
      case 'act1_harbor':
        next = PROFILE_HOLLOW;
        break;
      case 'act2_orchard':
        next = PROFILE_ORCHARD;
        break;
      case 'act3_wheatfield':
      case 'act2_wheatfield':
        next = PROFILE_WHEATFIELD;
        break;
      case 'act4_colonnade':
        next = PROFILE_COLONNADE;
        break;
      case 'act5_citadel':
        next = PROFILE_CITADEL;
        break;
      case 'test_lvl1':
        next = PROFILE_STORM_CRAGS;
        break;
      default:
        next = this.defaultMode === 'petals' ? PROFILE_WHEATFIELD : PROFILE_HOLLOW;
        break;
    }

    this.profile = next;
    this.rainIntensity = next.rainBase;
    this.windIntensity = next.windBase;
    this.lightningFlash = 0;
    this.strikeTimer = -1;
    this.strikePeak = 0;
    this.thunderDelay0 = -1;
    this.thunderDelay1 = -1;
    this.readyThunderDist = -1;
    this.nextStrikeCountdown = next.lightningEnabled
      ? this.pickRange(next.firstStrikeMin, next.firstStrikeMax)
      : 99;

    const u = this.material.uniforms;
    u.uWindGust.value = this.windIntensity;
    u.uRainIntensity.value = this.rainIntensity;
    u.uLightningFlash.value = 0;
    u.uAscendMode.value = next.ascendMode;
    u.uFallSpeed.value = next.fallSpeed;
    u.uParticleStyle.value = next.particleStyle;
    u.uSporeScale.value = next.sporeScale;
    u.uPetalScale.value = next.petalScale;

    this.splashMaterial.uniforms.uRainIntensity.value = this.rainIntensity;
    this.splashMaterial.uniforms.uLightningFlash.value = 0;
    this.splashMesh.visible = this.rainIntensity > 0.08;

    this.fogPhase = 0;
    this.fogMaterial.uniforms.uFogPhase.value = 0;
    this.fogMaterial.uniforms.uLightningFlash.value = 0;
  }

  /** Live sheet-lightning sky flash intensity (`0..1`) for compositor & lighting sync. */
  public getLightningFlash(): number {
    return this.lightningFlash;
  }

  /** Live rain / drizzle squall intensity (`0..1`) for audio rainbed & VFX sync. */
  public getRainIntensity(): number {
    return this.rainIntensity;
  }

  /** Live wind gust intensity (`0..1`) for audio windbed & foliage sync. */
  public getWindIntensity(): number {
    return this.windIntensity;
  }

  /**
   * Returns `distance01` (`0..1`, 0 = overhead crack, 1 = distant rolling thunder) on the exact
   * frame a speed-of-sound delayed thunderclap matures, or `-1` when none is due.
   */
  public consumePendingThunder(): number {
    const dist = this.readyThunderDist;
    this.readyThunderDist = -1;
    return dist;
  }

  public setLightingColors(overall: THREE.Color, ambient: THREE.Color): void {
    (this.fogMaterial.uniforms.uOverallLightColor.value as THREE.Color).copy(overall);
    (this.fogMaterial.uniforms.uAmbientTintColor.value as THREE.Color).copy(ambient);
  }

  public setFogColor(color: THREE.Color): void {
    (this.fogMaterial.uniforms.uFogColor.value as THREE.Color).copy(color);
  }

  public setWeatherTint(color: THREE.Color): void {
    (this.material.uniforms.uWeatherTint.value as THREE.Color).copy(color);
    (this.splashMaterial.uniforms.uWeatherTint.value as THREE.Color).copy(color);
  }

  public setConfig(config: Readonly<V2RenderConfig>): void {
    this.configWindSpeed = config.windSpeed;
    this.fogMaterial.uniforms.uFogOpacity.value = config.fogOpacity;
    this.fogObject3D.visible = config.fogOpacity > 0.005;
  }

  public update(ctx: FrameContext): void {
    const dt = ctx.dt > 0 ? (ctx.dt < 0.1 ? ctx.dt : 0.1) : 0;
    const t = ctx.elapsed;

    // Pause outdoor storm flashes & thunder cleanly while hidden (e.g. underground dungeon).
    if (!this.object3D.visible) {
      this.lightningFlash = 0;
      this.strikeTimer = -1;
      this.thunderDelay0 = -1;
      this.thunderDelay1 = -1;
      this.readyThunderDist = -1;
      this.fogMaterial.uniforms.uLightningFlash.value = 0;
      return;
    }

    // 1. Dynamic organic wind gusts & rolling rain squalls (zero heap allocations).
    const windWave =
      0.55 * Math.sin(t * 0.31 + 1.1) +
      0.3 * Math.sin(t * 0.79 + 2.7) +
      0.15 * Math.sin(t * 1.43 + 0.3);
    const squallWave = 0.65 * Math.sin(t * 0.19 + 0.4) + 0.35 * Math.sin(t * 0.47 + 4.1);

    const windUserScale = THREE.MathUtils.clamp(0.55 + this.configWindSpeed * 0.65, 0.25, 1.35);
    const rawWind = (this.profile.windBase + windWave * this.profile.windGustAmp) * windUserScale;
    this.windIntensity = rawWind < 0 ? 0 : rawWind > 1 ? 1 : rawWind;

    if (this.profile.rainBase > 0 || this.profile.rainSquallAmp > 0) {
      // On Act 4 Colonnade, mist-spit swells right alongside high-altitude wind gusts.
      const rainMod = this.profile.particleStyle === 2 ? windWave : squallWave;
      const rawRain = this.profile.rainBase + rainMod * this.profile.rainSquallAmp;
      this.rainIntensity = rawRain < 0 ? 0 : rawRain > 1 ? 1 : rawRain;
    } else {
      this.rainIntensity = 0;
    }

    // 2. Sheet lightning multi-pulse envelope + speed-of-sound delayed thunder scheduler.
    if (this.profile.lightningEnabled) {
      if (this.strikeTimer >= 0) {
        this.strikeTimer += dt;
        const env = WeatherLayer.evalLightningEnvelope(this.strikeTimer);
        this.lightningFlash = env * this.strikePeak;
        if (this.strikeTimer >= 0.55) {
          this.strikeTimer = -1;
          this.lightningFlash = 0;
        }
      } else {
        this.lightningFlash = 0;
        this.nextStrikeCountdown -= dt;
        if (this.nextStrikeCountdown <= 0) {
          const dist01 = this.pickRange(
            this.profile.lightningDistMin,
            this.profile.lightningDistMax,
          );
          // Closer strikes flash brighter; distant bolts produce brooding silver sheet flashes.
          this.strikePeak = this.profile.lightningStrength * (1.0 - dist01 * 0.44);
          this.strikeTimer = 0;
          this.lightningFlash = 0.25 * this.strikePeak;
          const thunderLag = 0.22 + dist01 * 1.35;
          this.queueThunder(thunderLag, dist01);
          this.nextStrikeCountdown = this.pickRange(
            this.profile.lightningMinInterval,
            this.profile.lightningMaxInterval,
          );
        }
      }

      if (this.thunderDelay0 >= 0) {
        this.thunderDelay0 -= dt;
        if (this.thunderDelay0 <= 0) {
          this.readyThunderDist = this.thunderDist0;
          this.thunderDelay0 = -1;
        }
      }
      if (this.thunderDelay1 >= 0) {
        this.thunderDelay1 -= dt;
        if (this.thunderDelay1 <= 0) {
          this.readyThunderDist = this.thunderDist1;
          this.thunderDelay1 = -1;
        }
      }
    } else {
      this.lightningFlash = 0;
      this.strikeTimer = -1;
    }

    // 3. Push live uniforms to weather particles (zero allocations).
    const baseY =
      this.terrain && this.terrain.hasElevation
        ? Math.max(0, this.terrain.getHeightAt(ctx.playerPos.x, ctx.playerPos.y))
        : 0;
    const pu = this.material.uniforms;
    pu.uTime.value = t;
    (pu.uPlayerPos.value as THREE.Vector2).set(ctx.playerPos.x, ctx.playerPos.y);
    pu.uBaseY.value = baseY;
    pu.uWindGust.value = this.windIntensity;
    pu.uRainIntensity.value = this.rainIntensity;
    pu.uLightningFlash.value = this.lightningFlash;

    // 4. Push live uniforms to ground splash rings (hidden completely on dry biomes).
    const showSplashes = this.rainIntensity > 0.08;
    this.splashMesh.visible = showSplashes;
    if (showSplashes) {
      const su = this.splashMaterial.uniforms;
      su.uTime.value = t;
      (su.uPlayerPos.value as THREE.Vector2).set(ctx.playerPos.x, ctx.playerPos.y);
      su.uRainIntensity.value = this.rainIntensity;
      su.uLightningFlash.value = this.lightningFlash;
    }

    // 5. Push live uniforms to drifting FBM mist planes (calm ~0.015..0.030 world-units/sec crawl).
    if (this.fogObject3D.visible) {
      const clampedWind = this.configWindSpeed > 0 ? (this.configWindSpeed < 2.0 ? this.configWindSpeed : 2.0) : 0;
      const fogCrawlRate = 0.015 + clampedWind * 0.0075;
      this.fogPhase += dt * fogCrawlRate;
      const fu = this.fogMaterial.uniforms;
      fu.uFogPhase.value = this.fogPhase;
      fu.uLightningFlash.value = this.lightningFlash;
      (fu.uPlayerPos.value as THREE.Vector3).set(ctx.playerPos.x, baseY, -ctx.playerPos.y);
      // Keep the 56x56 fog planes centered under the player at active plateau height while FBM stays world-anchored.
      this.fogObject3D.position.set(ctx.playerPos.x, baseY, -ctx.playerPos.y);
    }
  }

  public dispose(): void {
    this.particleGeometry.dispose();
    this.particleMesh.dispose();
    this.material.dispose();
    this.splashGeometry.dispose();
    this.splashMesh.dispose();
    this.splashMaterial.dispose();
    this.fogGeometry.dispose();
    this.fogMaterial.dispose();
    this.fallbackHeightTex.dispose();
  }
}
