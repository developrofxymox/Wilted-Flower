import * as THREE from 'three';
import { getLevelDefinition, LEVEL_DEFINITIONS, type LevelDefinition } from '../world/LevelDefinitions';

/**
 * Live-editable palette for a level. Every field is a hex string so the
 * Settings "Palette Studio" can read / mutate / copy the exact colors without
 * any colour-space ambiguity.
 */
export interface PaletteConfig {
  foliageBase: string;
  foliageTip: string;
  sunColor: string;
  skyFillColor: string;
  groundColor: string;
  asciiVoidColor: string;
  bloomTint: string;
  /** Base tint for river / bay water (river levels only). */
  waterColor: string;
  /** Tint multiplied into non-emissive building / prop / stone albedos. */
  structureColor: string;
}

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

export const ACT1_THEME: LevelTheme = buildThemeFromDefinition(LEVEL_DEFINITIONS[0]);
export const ACT2_THEME: LevelTheme = buildThemeFromDefinition(LEVEL_DEFINITIONS[2]);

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
export function clonePalette(palette: PaletteConfig): PaletteConfig {
  return { ...palette };
}
