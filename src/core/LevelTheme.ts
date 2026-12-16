import * as THREE from 'three';
import { getLevelDefinition, LEVEL_DEFINITIONS, type LevelDefinition } from '../world/LevelDefinitions';

/**
 * Live-editable palette for a level. Every field is a hex string so the
 * Settings "Palette Studio" can read / mutate / copy the exact colors without
 * any colour-space ambiguity.
 */
export interface PaletteConfig {
  // Sky, Fog & Ground
  asciiVoidColor: string;
  fogColor: string;
  groundColor: string;
  pathColor: string;
  // Lighting
  sunColor: string;
  ambientColor: string;
  skyFillColor: string;
  hemiGroundColor: string;
  bloomTint: string;
  dungeonTorchColor: string;
  dungeonAmbientColor: string;
  // Flora & Grass
  foliageBase: string;
  foliageTip: string;
  flowerColor: string;
  flowerAccentColor: string;
  treeFoliageColor: string;
  treeBarkColor: string;
  // Water & Weather
  waterColor: string;
  waterDeepColor: string;
  weatherTintColor: string;
  // Architecture & Stone
  structureColor: string;
  rockColor: string;
}

const DEFAULT_PALETTE_FALLBACKS: PaletteConfig = {
  asciiVoidColor: '#04070c',
  fogColor: '#1e2c3e',
  groundColor: '#141e28',
  pathColor: '#667486',
  sunColor: '#d0dff4',
  ambientColor: '#5c7898',
  skyFillColor: '#5c7898',
  hemiGroundColor: '#1c2b38',
  bloomTint: '#c8dcf8',
  dungeonTorchColor: '#ff7a2e',
  dungeonAmbientColor: '#48526a',
  foliageBase: '#000502',
  foliageTip: '#317d45',
  flowerColor: '#b8d0e6',
  flowerAccentColor: '#8ca6bd',
  treeFoliageColor: '#2c5c3e',
  treeBarkColor: '#28231f',
  waterColor: '#122233',
  waterDeepColor: '#060e18',
  weatherTintColor: '#8ca6c4',
  structureColor: '#8c96a1',
  rockColor: '#40474f',
};

/** The palette channel keys exposed by the HSV colour wheel. */
export type PaletteChannel = keyof PaletteConfig;

export type WeatherMode = 'rain' | 'petals';

/** Level-wide atmosphere + biome toggles that sit *beside* the palette. */
export interface LevelTheme {
  id: string;
  palette: PaletteConfig;
  /** Directional light (moon / sun) intensity. */
  sunIntensity: number;
  /** Hemisphere fill intensity. */
  skyFillIntensity: number;
  /** Optional HemisphereLight ground-bounce colour (falls back to palette.groundColor). */
  hemiGroundColor?: string;
  /** Offset of the key light from the player. */
  sunPosition: { x: number; y: number; z: number };
  hasWater: boolean;
  weatherMode: WeatherMode;
  /** Grass / wheat blade height multiplier. */
  foliageHeightScale: number;
  /** Grass / wheat wind-sway amplitude multiplier. */
  foliageSwayAmp: number;
  /** Radius of the circular dueling clearing (0 disables it on guided valleys). */
  clearingRadius: number;
  /** Warm multiplier tint for the dry-earth ground shader (white = no change). */
  groundTint: { r: number; g: number; b: number };
}

/** Build a runtime LevelTheme directly from a canonical LevelDefinition. */
export function buildThemeFromDefinition(def: LevelDefinition): LevelTheme {
  return {
    id: def.id,
    palette: clonePalette(def.atmosphere.palette),
    sunIntensity: def.atmosphere.sunIntensity,
    skyFillIntensity: def.atmosphere.skyFillIntensity,
    hemiGroundColor: def.atmosphere.hemiGroundColor,
    sunPosition: { ...def.atmosphere.sunPosition },
    hasWater: def.terrain.hasRiver,
    weatherMode: def.atmosphere.weatherMode,
    foliageHeightScale: def.flora.foliageHeightScale,
    foliageSwayAmp: def.flora.foliageSwayAmp,
    clearingRadius: def.atmosphere.clearingRadius,
    groundTint: { ...def.atmosphere.groundTint },
  };
}

export const ACT1_THEME: LevelTheme = buildThemeFromDefinition(
  getLevelDefinition('act1_hollow') ?? LEVEL_DEFINITIONS[0],
);
export const ACT2_THEME: LevelTheme = buildThemeFromDefinition(
  getLevelDefinition('act3_wheatfield') ?? LEVEL_DEFINITIONS[0],
);

export function getLevelTheme(id: string): LevelTheme {
  const def = getLevelDefinition(id);
  if (def) {
    return buildThemeFromDefinition(def);
  }
  // Custom levels default to Act 1 midnight atmosphere while keeping their own id.
  return { ...ACT1_THEME, id, palette: clonePalette(ACT1_THEME.palette) };
}

/** Convert a `#rrggbb` hex string into a fresh THREE.Color (no shared state). */
export function hexToColor(hex: string, out?: THREE.Color): THREE.Color {
  const target = out ?? new THREE.Color();
  target.set(hex);
  return target;
}

/** Deep-clone a palette so live edits never mutate the immutable presets. */
export function clonePalette(palette: Partial<PaletteConfig>): PaletteConfig {
  return {
    ...DEFAULT_PALETTE_FALLBACKS,
    ...palette,
  };
}
