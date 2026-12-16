import { getLevelDefinition } from '../world/LevelDefinitions';

export type FogMode = 'micro-ascii' | 'fine-ascii' | 'smooth';
export type GridLockMode = 'entity-world' | 'screen';
export type WaterMode = 'true-ascii' | 'hybrid';
export type GrassStyleMode = 'typographic_strokes' | 'blades_3d';
export type AsciiStyleMode =
  | 'classic_fine'
  | 'edge_ink'
  | 'material_ramps'
  | 'bold_terminal'
  | 'alphanumeric_ink';

export interface V2RenderConfig {
  asciiStyleMode: AsciiStyleMode;
  asciiEdgeStrength: number;
  asciiToneSteps: number;
  asciiCellScale: number;
  asciiGlyphJitter: number;
  asciiUnifiedFoliage: boolean;
  grassStyleMode: GrassStyleMode;
  worldExposure: number;
  shadowBlackCrush: number;
  chiaroscuroContrast: number;
  specularGlint: number;
  keyLightElevation: number;
  keyLightAzimuth: number;
  worldCellSize: number;
  charDensity: number;
  groundDensity: number;
  groundDetail: number;
  grassFineness: number;
  grassPacking: number;
  fogMode: FogMode;
  fogMicroScale: number;
  gridLockMode: GridLockMode;
  glyphSmoothing: number;
  contrastBlackPoint: number;
  blackBloomStrength: number;
  blackBloomRadius: number;
  whiteBloomStrength: number;
  whiteBloomThreshold: number;
  keyLightAngle: number;
  keyLightIntensity: number;
  playerAuraRadius: number;
  playerAuraIntensity: number;
  /** Exponential player-proximity decay controlling how far masonry/brick detail reveals across the world. */
  proximityDecay: number;
  localShadowLift: number;
  normalBumpStrength: number;
  outerEdgeDarkening: number;
  silverTreeContour: number;
  windSpeed: number;
  fogOpacity: number;
  waterFlowSpeed: number;
  wakeStrength: number;
  waterMode: WaterMode;
  waterDensity: number;
  groundColor: string;
  grassBaseColor: string;
  grassTipColor: string;
  flowerColor: string;
  flowerAccentColor: string;
  overallLightColor: string;
  ambientTintColor: string;
}

/** Locked Engine V2.2 "Moonlit Ruins" default rendering configuration. */
export const V2_RENDER_DEFAULTS: Readonly<V2RenderConfig> = {
  asciiStyleMode: 'alphanumeric_ink',
  asciiEdgeStrength: 0.75,
  asciiToneSteps: 0,
  asciiCellScale: 0.9,
  asciiGlyphJitter: 0.14,
  asciiUnifiedFoliage: false,
  grassStyleMode: 'typographic_strokes',
  worldExposure: 1.05,
  shadowBlackCrush: 0.085,
  chiaroscuroContrast: 1.0,
  specularGlint: 0.35,
  keyLightElevation: 40,
  keyLightAzimuth: 148,
  worldCellSize: 6,
  charDensity: 2,
  groundDensity: 1.5,
  groundDetail: 1.5,
  grassFineness: 1.6,
  grassPacking: 5.5,
  fogMode: 'micro-ascii',
  fogMicroScale: 2,
  gridLockMode: 'entity-world',
  glyphSmoothing: 1,
  contrastBlackPoint: 0.028,
  blackBloomStrength: 0.9,
  blackBloomRadius: 2.4,
  whiteBloomStrength: 1.9,
  whiteBloomThreshold: 0.43,
  keyLightAngle: 148,
  keyLightIntensity: 2.7,
  playerAuraRadius: 2,
  playerAuraIntensity: 2.05,
  proximityDecay: 0.08,
  localShadowLift: 0.16,
  normalBumpStrength: 1.26,
  outerEdgeDarkening: 0.95,
  silverTreeContour: 0.78,
  windSpeed: 0.2,
  fogOpacity: 0.62,
  waterFlowSpeed: 0.1,
  wakeStrength: 0.45,
  waterMode: 'true-ascii',
  waterDensity: 0.5,
  groundColor: '#141e28',
  grassBaseColor: '#000502',
  grassTipColor: '#317d45',
  flowerColor: '#b8d0e6',
  flowerAccentColor: '#8ca6bd',
  overallLightColor: '#d4e2f6',
  ambientTintColor: '#5c7898',
};

/**
 * Curated per-biome woodcut/ASCII lookdev polish applied atop `LevelDefinition.renderOverrides`:
 * balances glyph crispness, ink halo grounding, stone relief, and bloom threshold across every act.
 */
const BIOME_LOOKDEV_POLISH: Readonly<Record<string, Partial<V2RenderConfig>>> = {
  act0_tutorial: {
    glyphSmoothing: 0.46,
    asciiEdgeStrength: 0.5,
    blackBloomStrength: 0.56,
    blackBloomRadius: 1.32,
    whiteBloomStrength: 0.86,
    whiteBloomThreshold: 0.3,
    normalBumpStrength: 1.2,
    worldExposure: 1.35,
    keyLightElevation: 42,
    keyLightAzimuth: 172,
    shadowBlackCrush: 0.025,
    chiaroscuroContrast: 1.08,
    specularGlint: 0.42,
    proximityDecay: 0.05,
  },
  // Act I tuned preset lives directly in LevelDefinitions.ts `act1_hollow.renderOverrides` (never overwritten).
  act1_hollow: {},
  act2_orchard: {
    glyphSmoothing: 0.46,
    asciiEdgeStrength: 0.56,
    blackBloomStrength: 0.56,
    blackBloomRadius: 1.38,
    whiteBloomStrength: 0.86,
    whiteBloomThreshold: 0.32,
    silverTreeContour: 0.84,
    normalBumpStrength: 1.24,
    worldExposure: 1.35,
    keyLightElevation: 38,
    keyLightAzimuth: 176,
    shadowBlackCrush: 0.025,
    chiaroscuroContrast: 1.08,
    specularGlint: 0.45,
    proximityDecay: 0.06,
  },
  act3_wheatfield: {
    glyphSmoothing: 0.46,
    asciiEdgeStrength: 0.56,
    blackBloomStrength: 0.72,
    blackBloomRadius: 1.4,
    whiteBloomStrength: 1.12,
    whiteBloomThreshold: 0.44,
    normalBumpStrength: 1.2,
    worldExposure: 1.30,
    keyLightElevation: 36,
    keyLightAzimuth: 235,
    shadowBlackCrush: 0.025,
    chiaroscuroContrast: 1.08,
    specularGlint: 0.40,
    proximityDecay: 0.05,
  },
  act4_colonnade: {
    glyphSmoothing: 0.44,
    asciiEdgeStrength: 0.54,
    blackBloomStrength: 0.52,
    blackBloomRadius: 1.35,
    whiteBloomStrength: 0.94,
    whiteBloomThreshold: 0.38,
    normalBumpStrength: 1.28,
    worldExposure: 1.25,
    keyLightElevation: 44,
    keyLightAzimuth: 214,
    shadowBlackCrush: 0.020,
    chiaroscuroContrast: 1.06,
    specularGlint: 0.44,
    proximityDecay: 0.04,
  },
  act5_citadel: {
    glyphSmoothing: 0.46,
    asciiEdgeStrength: 0.5,
    contrastBlackPoint: 0.025,
    blackBloomStrength: 0.44,
    blackBloomRadius: 1.3,
    whiteBloomStrength: 0.92,
    whiteBloomThreshold: 0.48,
    normalBumpStrength: 1.25,
    worldExposure: 1.20,
    keyLightElevation: 56,
    keyLightAzimuth: 196,
    shadowBlackCrush: 0.018,
    chiaroscuroContrast: 1.05,
    specularGlint: 0.48,
    proximityDecay: 0.03,
  },
};

export function createV2RenderConfig(overrides?: Partial<V2RenderConfig>): V2RenderConfig {
  return { ...V2_RENDER_DEFAULTS, ...overrides };
}

/** Locked V2.2 lookdev defaults for the active level (all 5 darkness-to-sun acts + legacy aliases). */
export function getLevelV2Defaults(levelId: string): V2RenderConfig {
  const def = getLevelDefinition(levelId);
  if (def) {
    const polish = BIOME_LOOKDEV_POLISH[def.id];
    const merged: V2RenderConfig = polish
      ? { ...V2_RENDER_DEFAULTS, ...def.renderOverrides, ...polish }
      : { ...V2_RENDER_DEFAULTS, ...def.renderOverrides };
    // Unify keyLightAzimuth as the single source of truth (mirroring keyLightAngle for legacy presets).
    const resolvedAzimuth =
      polish?.keyLightAzimuth ??
      def.renderOverrides.keyLightAzimuth ??
      def.renderOverrides.keyLightAngle ??
      V2_RENDER_DEFAULTS.keyLightAzimuth;
    merged.keyLightAzimuth = resolvedAzimuth;
    merged.keyLightAngle = resolvedAzimuth;
    return merged;
  }
  return { ...V2_RENDER_DEFAULTS };
}
