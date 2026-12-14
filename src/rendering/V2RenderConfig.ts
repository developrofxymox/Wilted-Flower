import { getLevelDefinition } from '../world/LevelDefinitions';

export type FogMode = 'micro-ascii' | 'fine-ascii' | 'smooth';
export type GridLockMode = 'entity-world' | 'screen';
export type WaterMode = 'true-ascii' | 'hybrid';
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
  asciiStyleMode: 'classic_fine',
  asciiEdgeStrength: 0.55,
  asciiToneSteps: 0,
  asciiCellScale: 1.0,
  asciiGlyphJitter: 0.12,
  asciiUnifiedFoliage: false,
  worldCellSize: 4,
  charDensity: 2,
  groundDensity: 1.5,
  groundDetail: 1.5,
  grassFineness: 1.55,
  grassPacking: 2.8,
  fogMode: 'micro-ascii',
  fogMicroScale: 2,
  gridLockMode: 'entity-world',
  glyphSmoothing: 0.55,
  contrastBlackPoint: 0.055,
  blackBloomStrength: 0.65,
  blackBloomRadius: 1.35,
  whiteBloomStrength: 0.96,
  whiteBloomThreshold: 0.22,
  keyLightAngle: 156,
  keyLightIntensity: 3.8,
  playerAuraRadius: 2,
  playerAuraIntensity: 2.05,
  proximityDecay: 0.18,
  localShadowLift: 0.14,
  normalBumpStrength: 1.15,
  outerEdgeDarkening: 0.95,
  silverTreeContour: 0.62,
  windSpeed: 0.65,
  fogOpacity: 0.7,
  waterFlowSpeed: 0.1,
  wakeStrength: 0.45,
  waterMode: 'true-ascii',
  waterDensity: 0.5,
  groundColor: '#020504',
  grassBaseColor: '#3f8c54',
  grassTipColor: '#0f2918',
  flowerColor: '#e8f4ff',
  flowerAccentColor: '#9fb4c8',
  overallLightColor: '#e4eefc',
  ambientTintColor: '#6d88a8',
};

export function createV2RenderConfig(overrides?: Partial<V2RenderConfig>): V2RenderConfig {
  return { ...V2_RENDER_DEFAULTS, ...overrides };
}

/** Locked V2.2 lookdev defaults for the active level (all 5 darkness-to-sun acts + legacy aliases). */
export function getLevelV2Defaults(levelId: string): V2RenderConfig {
  const def = getLevelDefinition(levelId);
  if (def) {
    return { ...V2_RENDER_DEFAULTS, ...def.renderOverrides };
  }
  return { ...V2_RENDER_DEFAULTS };
}
