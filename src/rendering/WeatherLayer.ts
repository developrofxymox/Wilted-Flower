import * as THREE from 'three';
import type { FrameContext, IRenderLayer } from '../core/types';
import type { WeatherMode } from '../core/LevelTheme';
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
  rainBase: 0.25,
  rainSquallAmp: 0.04,
  windBase: 0.28,
  windGustAmp: 0.1,
  fallSpeed: 11.5,
  particleStyle: 0,
  ascendMode: 0,
  sporeScale: 1.05,
  petalScale: 0.85,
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
  rainBase: 0.86,
  rainSquallAmp: 0.14,
  windBase: 0.7,
  windGustAmp: 0.25,
  fallSpeed: 18.5,
  particleStyle: 0,
  ascendMode: 0,
  sporeScale: 0.82,
  petalScale: 0.42,
  lightningEnabled: true,
  lightningMinInterval: 7.0,
  lightningMaxInterval: 14.0,
  lightningStrength: 1.0,
  lightningDistMin: 0.08,
  lightningDistMax: 0.95,
  firstStrikeMin: 3.2,
  firstStrikeMax: 6.2,
};

const PROFILE_ORCHARD: WeatherProfile = {
  rainBase: 0.57,
  rainSquallAmp: 0.15,
  windBase: 0.54,
  windGustAmp: 0.18,
  fallSpeed: 13.5,
  particleStyle: 0,
  ascendMode: 0,
  sporeScale: 1.18,
  petalScale: 0.65,
  lightningEnabled: true,
  lightningMinInterval: 11.0,
  lightningMaxInterval: 20.0,
  lightningStrength: 0.74,
  lightningDistMin: 0.28,
  lightningDistMax: 0.95,
  firstStrikeMin: 5.5,
  firstStrikeMax: 9.5,
};

const PROFILE_WHEATFIELD: WeatherProfile = {
  rainBase: 0.0,
  rainSquallAmp: 0.0,
  windBase: 0.65,
  windGustAmp: 0.2,
  fallSpeed: 3.4,
  particleStyle: 1,
  ascendMode: 0,
  sporeScale: 1.25,
  petalScale: 1.35,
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
  rainBase: 0.1,
  rainSquallAmp: 0.06,
  windBase: 0.75,
  windGustAmp: 0.2,
  fallSpeed: 14.2,
  particleStyle: 2,
  ascendMode: 0,
  sporeScale: 1.15,
  petalScale: 0.9,
  lightningEnabled: true,
  lightningMinInterval: 12.0,
  lightningMaxInterval: 22.0,
  lightningStrength: 0.78,
  lightningDistMin: 0.18,
  lightningDistMax: 0.95,
  firstStrikeMin: 6.0,
  firstStrikeMax: 11.0,
};

const PROFILE_CITADEL: WeatherProfile = {
  rainBase: 0.0,
  rainSquallAmp: 0.0,
  windBase: 0.475,
  windGustAmp: 0.125,
  fallSpeed: 2.2,
  particleStyle: 3,
  ascendMode: 1,
  sporeScale: 1.2,
  petalScale: 1.1,
  lightningEnabled: false,
  lightningMinInterval: 99,
  lightningMaxInterval: 99,
  lightningStrength: 0,
  lightningDistMin: 0.5,
  lightningDistMax: 0.9,
  firstStrikeMin: 99,
  firstStrikeMax: 99,
};

const WEATHER_VERTEX_SHADER = /* glsl */ `
  attribute vec3 aOffset;
  attribute float aSpeed;
  attribute float aGlyphIndex;
  attribute vec3 aColor;
  attribute float aType; // 0.0 = primary weather, 1.0 = firefly/spore/ember, 2.0 = petal/ash/dust

  uniform float uTime;
  uniform vec2 uPlayerPos;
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
        // Act 4 (High-Altitude Viaduct Squall): marble dust & wind motes + light mist-spit streaks in gusts.
        if (aOffset.z < 0.24) {
          float mistGate = clamp(uRainIntensity * 1.45, 0.0, 0.24);
          if (uRainIntensity <= 0.02 || aOffset.z > mistGate) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }
          float fallVel = uFallSpeed * aSpeed * (0.85 + 0.25 * uWindGust);
          float windSlope = 0.28 + 0.34 * uWindGust;
          pos.x -= uTime * fallVel * windSlope;
          pos.y -= uTime * fallVel;
          worldY = 1.5 + aOffset.z * 8.5;
          float speedNorm = clamp((fallVel - 8.0) / 14.0, 0.0, 1.0);
          localPos.x *= mix(0.42, 0.30, speedNorm);
          localPos.y *= mix(1.05, 1.80, speedNorm);
          float tilt = atan(windSlope * 1.18, 1.0);
          float ca = cos(tilt);
          float sa = sin(tilt);
          localPos = vec2(localPos.x * ca + localPos.y * sa, -localPos.x * sa + localPos.y * ca);
          vStreakMode = 1.0;
          vAlpha = clamp(0.32 + uRainIntensity * 1.2 + uLightningFlash * 0.28, 0.0, 0.78);
        } else if (aOffset.z < 0.72) {
          float gustVel = (3.4 + 5.0 * uWindGust) * aSpeed;
          pos.x -= uTime * gustVel;
          pos.y -= uTime * gustVel * 0.34 + sin(uTime * 1.85 + aOffset.z * 19.0) * 1.45;
          worldY = 1.0 + fract(aOffset.z * 4.3) * 2.7;
          float tumble = uTime * (1.2 + aSpeed) + aOffset.z * 6.28318;
          float ct = cos(tumble);
          float st = sin(tumble);
          localPos *= vec2(0.68, 0.48);
          localPos = vec2(localPos.x * ct - localPos.y * st, localPos.x * st + localPos.y * ct);
          vAlpha = clamp(0.34 + 0.32 * uWindGust + 0.22 * uLightningFlash, 0.0, 0.85);
        } else {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }
      } else if (uParticleStyle > 0.5) {
        // Act 3 (Golden Twilight Wind): warm sweeping dusk pollen motes & drifting petals.
        if (aOffset.z > 0.62) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }
        float gustVel = (2.3 + 4.4 * uWindGust) * aSpeed;
        pos.x -= uTime * gustVel;
        pos.y -= uTime * gustVel * 0.30 + sin(uTime * 1.45 + aOffset.z * 15.0) * 1.75;
        worldY = 1.0 + fract(aOffset.z * 3.1) * 2.6;
        float sway = sin(uTime * 2.1 + aOffset.z * 12.0) * 0.45;
        float cs = cos(sway);
        float ss = sin(sway);
        localPos *= vec2(0.76, 0.54);
        localPos = vec2(localPos.x * cs - localPos.y * ss, localPos.x * ss + localPos.y * cs);
        vAlpha = 0.42 + 0.36 * (0.5 + 0.5 * sin(uTime * 2.2 + aOffset.z * 16.0));
      } else {
        // Acts 0, 1, 2 (Rain / Drizzle / Thunderstorm): crisp wind-slanted driving rain streaks.
        float densityGate = clamp(0.14 + uRainIntensity * 0.88, 0.0, 1.0);
        if (uRainIntensity <= 0.01 || aOffset.z > densityGate) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }
        float fallVel = uFallSpeed * aSpeed * (0.76 + 0.34 * uRainIntensity);
        float windSlope = 0.28 + 0.34 * uWindGust;
        pos.x -= uTime * fallVel * windSlope;
        pos.y -= uTime * fallVel;
        worldY = 1.4 + aOffset.z * 2.5;

        // Stretch taller & thinner when falling fast and slant along live wind gust vector.
        float speedNorm = clamp((fallVel - 8.0) / 14.0, 0.0, 1.0);
        localPos.x *= mix(0.46, 0.33, speedNorm);
        localPos.y *= mix(1.18, 2.08, speedNorm);
        float tiltAngle = atan(windSlope * 1.18, 1.0);
        float ca = cos(tiltAngle);
        float sa = sin(tiltAngle);
        localPos = vec2(localPos.x * ca + localPos.y * sa, -localPos.x * sa + localPos.y * ca);

        vStreakMode = 1.0;
        vAlpha = clamp(
          mix(0.36, 0.68, uRainIntensity) * (0.76 + 0.24 * aSpeed) + uLightningFlash * 0.28,
          0.0,
          0.95
        );
      }
    } else if (aType < 1.5) {
      // Drifting fireflies / ash spores / pollen motes / rising embers.
      if (uAscendMode > 0.5) {
        float cycle = fract(aOffset.z * 2.31 + uTime * 0.11 * aSpeed);
        worldY = 0.5 + cycle * 4.1;
        pos.x -= uTime * (0.45 + uWindGust * 0.9) * aSpeed - sin(uTime * 1.05 + aOffset.z * 9.0) * 1.3;
        pos.y += uTime * 0.65 * aSpeed + cos(uTime * 0.85 + aOffset.z * 11.0) * 1.0;
        float env = sin(cycle * 3.14159265);
        vAlpha = env * (0.45 + 0.55 * (0.5 + 0.5 * sin(uTime * 3.2 + aOffset.z * 14.0))) * uSporeScale;
        vEmberGlow = 0.95;
        localPos *= vec2(0.84, 0.62);
      } else {
        pos.x -= uTime * (0.35 + uWindGust * 1.25) * aSpeed;
        pos.x += sin(uTime * 0.85 + aOffset.z * 6.28318) * 1.45;
        pos.y += cos(uTime * 0.65 + aOffset.z * 6.28318) * 1.15;
        worldY = 1.1 + aOffset.z * 2.1;
        vAlpha = clamp(
          (0.32 + 0.62 * (0.5 + 0.5 * sin(uTime * 2.8 + aOffset.z * 12.0))) * uSporeScale,
          0.0,
          0.95
        );
        localPos *= vec2(0.88, 0.68);
      }
    } else {
      // Wilted petals / sunlit dusk petals / rising ash flakes.
      if (uAscendMode > 0.5) {
        float cycle = fract(aOffset.z * 1.87 + uTime * 0.095 * aSpeed);
        worldY = 0.6 + cycle * 4.4;
        pos.x -= uTime * (0.40 + uWindGust * 0.85) * aSpeed - sin(uTime * 1.1 + aOffset.z * 6.28318) * 1.5;
        pos.y += uTime * 0.55 * aSpeed;
        float tumble = uTime * 1.1 + aOffset.z * 6.28318;
        float ct = cos(tumble);
        float st = sin(tumble);
        localPos *= vec2(0.82, 0.64);
        localPos = vec2(localPos.x * ct - localPos.y * st, localPos.x * st + localPos.y * ct);
        vAlpha = clamp(sin(cycle * 3.14159265) * 0.84 * uPetalScale, 0.0, 0.92);
        vEmberGlow = 0.82;
      } else {
        pos.x -= uTime * (0.65 + 2.35 * uWindGust) * aSpeed;
        pos.y -= uTime * aSpeed * (0.55 + 0.35 * uWindGust);
        pos.x += sin(uTime * 1.25 + aOffset.z * 6.28318) * 1.85;
        worldY = 1.2 + aOffset.z * 2.6;
        float tumble = sin(uTime * 1.8 + aOffset.z * 10.0) * 0.55;
        float ct = cos(tumble);
        float st = sin(tumble);
        localPos *= vec2(0.92, 0.72);
        localPos = vec2(localPos.x * ct - localPos.y * st, localPos.x * st + localPos.y * ct);
        vAlpha = clamp(0.76 * uPetalScale, 0.0, 0.92);
      }
    }

    // Wrap particles seamlessly around the player so weather is infinite, then
    // map the 2D gameplay position into the tilted 3D world (x, height, -gy).
    vec2 rel = mod(pos - uPlayerPos + uBounds * 0.5, uBounds) - uBounds * 0.5;
    vec3 worldCenter = vec3(uPlayerPos.x + rel.x, worldY, -(uPlayerPos.y + rel.y));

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
    if (vStreakMode > 0.5) {
      // Crisp analytical tapered raindrop streak: razor-thin bright core + subtle leading drop.
      float dx = abs(vUv.x - 0.5) * 2.0;
      float core = exp(-dx * dx * 18.0) * smoothstep(1.0, 0.24, dx);
      float taper = smoothstep(0.0, 0.14, vUv.y) * pow(max(0.0001, 1.0 - vUv.y), 0.72);
      float streakAlpha = core * taper;
      if (streakAlpha < 0.03) discard;

      // Rain catches silver-blue sky flash cleanly in midair during lightning strikes.
      vec3 rainCol = mix(uWeatherTint * 1.06, vec3(0.84, 0.92, 1.0), 0.30 + 0.58 * uLightningFlash);
      rainCol *= (0.96 + 0.56 * uLightningFlash);
      gl_FragColor = vec4(rainCol, clamp(streakAlpha * vAlpha, 0.0, 0.92));
      return;
    }

    float idx = floor(vGlyphIndex + 0.5);
    float col = mod(idx, uAtlasGrid.x);
    float row = floor(idx / uAtlasGrid.x);

    vec2 atlasUv = vec2(
      (col + vUv.x) / uAtlasGrid.x,
      1.0 - ((row + 1.0 - vUv.y) / uAtlasGrid.y)
    );

    float glyphAlpha = texture2D(uAtlas, atlasUv).a;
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

// Ground-hugging raindrop impact ripple rings (y = 0.05 around player, zero CPU allocations).
const SPLASH_VERTEX_SHADER = /* glsl */ `
  attribute vec3 aSplashOffset;
  attribute float aSplashSpeed;

  uniform float uTime;
  uniform vec2 uPlayerPos;
  uniform vec2 uSplashBounds;
  uniform float uRainIntensity;
  uniform float uLightningFlash;

  varying float vRingT;
  varying float vAlpha;

  float sHash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
  }

  void main() {
    vRingT = 0.0;
    vAlpha = 0.0;
    // Only visible when rain/drizzle is active; smoothly scales ripple count with uRainIntensity.
    float activeCut = smoothstep(0.08, 0.92, uRainIntensity);
    if (uRainIntensity <= 0.08 || aSplashOffset.z > activeCut) {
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

    // RingGeometry(0.07, 0.14) rotated into XZ plane: normalize radial band 0..1 for fragment shader.
    float localR = length(position.xz);
    vRingT = clamp((localR - 0.07) / 0.07, 0.0, 1.0);

    float expandScale = 0.24 + pow(max(0.0001, life), 0.65) * 1.55;
    float popIn = smoothstep(0.0, 0.12, life);
    float fadeOut = pow(max(0.0001, 1.0 - life), 1.45);
    float rainGain = smoothstep(0.08, 0.48, uRainIntensity);
    vAlpha = popIn * fadeOut * rainGain * (1.0 + uLightningFlash * 0.85);

    vec3 worldCenter = vec3(uPlayerPos.x + rel.x, 0.05, -(uPlayerPos.y + rel.y));
    vec3 worldPos = worldCenter + vec3(position.x * expandScale, 0.0, position.z * expandScale);
    gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
  }
`;

const SPLASH_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;
  uniform vec3 uWeatherTint;
  uniform float uLightningFlash;

  varying float vRingT;
  varying float vAlpha;

  void main() {
    float band = sin(clamp(vRingT, 0.0, 1.0) * 3.14159265);
    float alpha = clamp(band * vAlpha * 0.58, 0.0, 0.85);
    if (alpha < 0.01) discard;

    vec3 col = mix(uWeatherTint * 1.08, vec3(0.84, 0.93, 1.0), 0.36 + 0.52 * uLightningFlash);
    col *= (1.0 + 0.42 * uLightningFlash);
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

  uniform float uTime;
  uniform float uWindSpeed;
  uniform float uWindGust;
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
    float gustMul = 0.78 + 0.48 * uWindGust;
    float t = uTime * 0.16 * max(0.20, uWindSpeed) * gustMul;

    // Smooth low-frequency world-space domain-warped FBM mist (composited unquantized).
    vec2 p1 = vWPos.xz * 0.11 + vec2(t, -t * 0.42);
    vec2 warp = vec2(fFbm(p1 + vec2(3.1, 1.7)), fFbm(p1 + vec2(-2.4, 4.3)));
    float ribbon = fFbm(vWPos.xz * 0.14 + warp * 1.25 - vec2(t * 0.95, t * 0.28));

    float distFromPlayer = length(vWPos.xz - uPlayerPos.xz);
    float edgeFade = 1.0 - smoothstep(18.0, 27.0, distFromPlayer);
    float playerPart = smoothstep(0.65, 2.6, distFromPlayer);

    float density = smoothstep(0.36, 0.80, ribbon) * edgeFade * (0.36 + 0.64 * playerPart);
    float flashLift = 1.0 + uLightningFlash * 0.28;
    float alpha = clamp(density * uFogOpacity * 0.24 * flashLift, 0.0, 0.38);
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
  private profile: WeatherProfile;
  private configWindSpeed: number;

  // Dynamic weather state (all scalar fields — zero per-frame heap allocations).
  private rainIntensity = 0;
  private windIntensity = 0;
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
  ) {
    this.defaultMode = mode;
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

    const dotIdx = atlas.getIndex('.');
    const commaIdx = atlas.getIndex(',');
    const aposIdx = atlas.getIndex("'");
    const petalIdx = atlas.getIndex('*');

    for (let i = 0; i < total; i++) {
      offsets[i * 3 + 0] = (Math.random() - 0.5) * boundsX;
      offsets[i * 3 + 1] = (Math.random() - 0.5) * boundsY;
      offsets[i * 3 + 2] = Math.random();

      if (i < rainCount) {
        types[i] = 0.0;
        // Normalized speed multiplier (actual fall/gust speed driven by biome profile uniforms).
        speeds[i] = 0.78 + Math.random() * 0.5;
        // Delicate varied glyphs used when primary slots render pollen/marble dust/ash embers.
        const gPick = i % 4;
        glyphIndices[i] =
          gPick === 0 ? dotIdx : gPick === 1 ? aposIdx : gPick === 2 ? commaIdx : petalIdx;
        colors[i * 3 + 0] = 0.78 + Math.random() * 0.2;
        colors[i * 3 + 1] = 0.8 + Math.random() * 0.18;
        colors[i * 3 + 2] = 0.84 + Math.random() * 0.16;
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
    this.splashMesh.visible = this.rainIntensity > 0.08;
    this.object3D.add(this.splashMesh);

    // Ground-hugging 2-tier drifting FBM fog planes (fed into atmoRT for unquantized mist).
    this.fogMaterial = new THREE.ShaderMaterial({
      vertexShader: FOG_VERTEX_SHADER,
      fragmentShader: FOG_FRAGMENT_SHADER,
      uniforms: {
        uTime: { value: 0 },
        uWindSpeed: { value: config.windSpeed },
        uWindGust: { value: this.windIntensity },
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
    this.fogObject3D.add(fogLow);

    const fogMid = new THREE.Mesh(this.fogGeometry, this.fogMaterial);
    fogMid.rotation.x = -Math.PI / 2;
    fogMid.position.y = 1.18;
    fogMid.frustumCulled = false;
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

    this.fogMaterial.uniforms.uWindGust.value = this.windIntensity;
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
    this.fogMaterial.uniforms.uWindSpeed.value = config.windSpeed;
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
    const pu = this.material.uniforms;
    pu.uTime.value = t;
    (pu.uPlayerPos.value as THREE.Vector2).set(ctx.playerPos.x, ctx.playerPos.y);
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

    // 5. Push live uniforms to drifting FBM mist planes.
    if (this.fogObject3D.visible) {
      const fu = this.fogMaterial.uniforms;
      fu.uTime.value = t;
      fu.uWindGust.value = this.windIntensity;
      fu.uLightningFlash.value = this.lightningFlash;
      (fu.uPlayerPos.value as THREE.Vector3).set(ctx.playerPos.x, 0, -ctx.playerPos.y);
      // Keep the 56x56 fog planes centered under the player while FBM stays world-anchored.
      this.fogObject3D.position.set(ctx.playerPos.x, 0, -ctx.playerPos.y);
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
  }
}
