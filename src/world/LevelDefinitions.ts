import type { PaletteConfig, WeatherMode } from '../core/LevelTheme';
import type { BossRosterId } from '../enemies/BossRoster';
import type { V2RenderConfig } from '../rendering/V2RenderConfig';

export type LevelId =
  | 'act0_tutorial'
  | 'act1_hollow'
  | 'act2_orchard'
  | 'act3_wheatfield'
  | 'act4_colonnade'
  | 'act5_citadel'
  | 'test_lvl1';

export type LevelGeneratorKind = 'guided_valley' | 'wheatfield' | 'tutorial' | 'terraced_crags';

export type BossRunUpStyle =
  | 'sunken_causeway'
  | 'deadwood_tunnel'
  | 'lantern_walk'
  | 'viaduct_promenade'
  | 'the_ascent';

export type DungeonBoonKind = 'flask' | 'parry' | 'damage' | 'stamina' | 'ember';

export interface DungeonDefinition {
  name: string;
  guard: boolean;
  boon: DungeonBoonKind;
  boonName: string;
  boonDescription: string;
  lore: string;
  /** Optional fixed outdoor archway for non-valley levels (e.g. Act 3 wheatfield). */
  fixedEntrance?: { x: number; z: number; rotY: number };
}

export interface RuinKitWeights {
  keep: number;
  wreck: number;
  pillars: number;
  arch: number;
}

export interface ValleyTerrainRules {
  /** North-South playable valley length in world units. */
  length: number;
  /** East-West playable valley floor width in world units. */
  width: number;
  /** Square TerrainGrid world extent (must exceed max(length, width) + margin). */
  worldSize: number;
  /** TerrainGrid texture resolution (512 for valleys, 256 for flat wheatfield). */
  resolution: number;
  hillMaxHeight: number;
  hillWavelength: number;
  maxSlopeDeg: number;
  /** Steep outer cliff height enclosing the east/west valley shoulders. */
  cliffHeight: number;
  hasRiver: boolean;
  riverMeanderAmp: number;
  riverBaseWidth: number;
  riverWidthVar: number;
  riverDepth: number;
  pathWidth: number;
  pathFrayStrength: number;
  /** Radius of the north boss arena clearing (17..18 across all 5 acts). */
  bossArenaRadius: number;
  /** Length of the quiet, enemy-free pre-boss run-up approach (26..32 units). */
  bossRunUpLength: number;
  /** Architectural / natural framing style for the pre-boss run-up and arena. */
  bossRunUpStyle: BossRunUpStyle;
  /** Number of mid-path skirmish clearings (2 on L1/L2/L4, 0 on L3/L5). */
  skirmishCount: number;
  /** Whether to carve a mid-path spur to a recessed gothic dungeon archway pad. */
  hasDungeonEntrance: boolean;
  /** Blight channel (G) intensity multiplier (0 on clean sunlit levels). */
  blightIntensity: number;
  /** Level 5 solemn ascending twin-colonnade approach into the sunlit arena. */
  twinColonnadeApproach?: boolean;
}

export interface LevelFloraRules {
  groveDensity: number;
  minTreeSpacing: number;
  /** Ratio of gnarled deadwood blight trees vs pine/oak spires (0..1). */
  blightTreeRatio: number;
  /** Pinpoint wildflower density multiplier scaling progressively from L1 to L5. */
  flowerDensity: number;
  /** Flower bloom quad scale multiplier (0.75 wilted specks -> 1.30 full sunlit blooms). */
  flowerScale: number;
  /** Primary flower tint hex progressing from wilted silver-grey to sunlit ivory-white. */
  flowerTint: string;
  /** GrassLayer shader stalk height multiplier (`uGrassHeightScale`). */
  grassHeightScale: number;
  /** Base blade scale multiplier (`uHeightScale`). */
  foliageHeightScale: number;
  /** Wind sway amplitude multiplier (`uSwayAmp`). */
  foliageSwayAmp: number;
  /** Level 3 golden pollen / crimson poppy wildflowers. */
  warmWildflowers: boolean;
}

export interface LevelBossDefinition {
  id: string;
  /** Key into `BOSS_ROSTER` driving `BossController`. */
  bossId: BossRosterId;
  assetId:
    | 'hollow_sentinel'
    | 'blind_gardener'
    | 'the_ronin'
    | 'spire_vanguard'
    | 'pale_sovereign'
    | 'castle_warden'
    | 'blight_sentinel';
  name: string;
  barTitle: string;
  barSubtitle: string;
  maxHp: number;
  scale: number;
  /** Optional albedo multiplier tint (undefined preserves bespoke rig palette). */
  tintHex?: number;
  /** Optional subtle emissive accent color. */
  emissiveHex?: number;
  damage?: number;
  speed?: number;
}

export interface LevelAtmosphereRules {
  palette: PaletteConfig;
  sunIntensity: number;
  skyFillIntensity: number;
  hemiGroundColor?: string;
  sunPosition: { x: number; y: number; z: number };
  weatherMode: WeatherMode;
  clearingRadius: number;
  groundTint: { r: number; g: number; b: number };
}

export interface RoadsideShrineDefinition {
  x: number;
  z: number;
  title: string;
  lore: string;
}

export interface LevelDefinition {
  id: LevelId;
  /** 1-based act number (1..5). */
  index: number;
  /** Full display name, e.g. "I. The Hollow Crossing". */
  name: string;
  /** Compact dev-selector label, e.g. "1. Hollow Crossing". */
  shortLabel: string;
  /** Visual lighting phase across the midnight-to-noon arc. */
  timeOfDay: string;
  /** Atmospheric whisper shown on entering the level. */
  arrivalWhisper: string;
  generatorKind: LevelGeneratorKind;
  seed: number;
  terrain: ValleyTerrainRules;
  flora: LevelFloraRules;
  ruinKitWeights: RuinKitWeights;
  renderOverrides: Partial<V2RenderConfig>;
  atmosphere: LevelAtmosphereRules;
  boss: LevelBossDefinition;
  /** Optional multi-room procedural crypt (restricted strictly to Levels 1 & 2). */
  dungeon: DungeonDefinition | null;
  /** Optional lone weathered roadside shrine waystone (Level 3 Ronin lore hook). */
  roadsideShrine?: RoadsideShrineDefinition;
  /** Optional portal override for non-valley levels (e.g. Act 3 wheatfield). */
  fixedPortalPos?: { x: number; z: number };
  /** Optional explicit per-level playable world footprint (defaults to standard campaign bounds). */
  worldBounds?: { width: number; depth: number };
}

function sunPosFromAngle(angleDeg: number, elevationY: number, radius = 24): { x: number; y: number; z: number } {
  const rad = (angleDeg * Math.PI) / 180;
  return {
    x: Math.sin(rad) * radius,
    y: elevationY,
    z: Math.cos(rad) * radius,
  };
}

/**
 * All 5 playable levels of the boss-rush arc, ordered from pitch-black midnight
 * (`act1_hollow`, `proximityDecay: 0.24`) to blinding high noon (`act5_citadel`,
 * `proximityDecay: 0.04`).
 */
export const LEVEL_DEFINITIONS: readonly LevelDefinition[] = [
  // ---------------------------------------------------------------------------
  // TUTORIAL — Twilight: The Proving Glade
  // ---------------------------------------------------------------------------
  {
    id: 'act0_tutorial',
    index: 0,
    name: 'Tutorial — The Proving Glade',
    shortLabel: '0. Tutorial (Basics)',
    timeOfDay: 'Twilight',
    arrivalWhisper: 'Before the hollow, remember how to stand.',
    generatorKind: 'tutorial',
    seed: 101,
    terrain: {
      length: 76,
      width: 44,
      worldSize: 112,
      resolution: 256,
      hillMaxHeight: 0,
      hillWavelength: 28,
      maxSlopeDeg: 0,
      cliffHeight: 0,
      hasRiver: false,
      riverMeanderAmp: 0,
      riverBaseWidth: 0,
      riverWidthVar: 0,
      riverDepth: 0,
      pathWidth: 2.3,
      pathFrayStrength: 0.6,
      bossArenaRadius: 12,
      bossRunUpLength: 0,
      bossRunUpStyle: 'lantern_walk',
      skirmishCount: 0,
      hasDungeonEntrance: false,
      blightIntensity: 0,
    },
    flora: {
      groveDensity: 0.5,
      minTreeSpacing: 3.6,
      blightTreeRatio: 0.05,
      flowerDensity: 0.78,
      flowerScale: 1.0,
      flowerTint: '#cfe6ff',
      grassHeightScale: 1.15,
      foliageHeightScale: 1.08,
      foliageSwayAmp: 1.08,
      warmWildflowers: false,
    },
    ruinKitWeights: {
      keep: 0,
      wreck: 0,
      pillars: 0,
      arch: 0,
    },
    renderOverrides: {
      groundColor: '#070c12',
      overallLightColor: '#d2e2f8',
      ambientTintColor: '#6c88ab',
      grassBaseColor: '#488c5e',
      grassTipColor: '#163524',
      flowerColor: '#cfe6ff',
      flowerAccentColor: '#98bde6',
      fogOpacity: 0.22,
      proximityDecay: 0.05,
      keyLightAngle: 172,
      keyLightIntensity: 5.95,
      windSpeed: 0.68,
      silverTreeContour: 0.78,
      contrastBlackPoint: 0.025,
      blackBloomStrength: 0.50,
      whiteBloomStrength: 0.92,
      whiteBloomThreshold: 0.28,
      localShadowLift: 0.16,
    },
    atmosphere: {
      palette: {
        asciiVoidColor: '#0b111b',
        fogColor: '#1a2738',
        groundColor: '#070c12',
        pathColor: '#3a3934',
        sunColor: '#d2e2f8',
        ambientColor: '#6c88ab',
        skyFillColor: '#6c88ab',
        hemiGroundColor: '#1e2c38',
        bloomTint: '#cfe2ff',
        dungeonTorchColor: '#ff7a2e',
        dungeonAmbientColor: '#48526a',
        foliageBase: '#488c5e',
        foliageTip: '#163524',
        flowerColor: '#cfe6ff',
        flowerAccentColor: '#98bde6',
        treeFoliageColor: '#3d7854',
        treeBarkColor: '#302924',
        waterColor: '#183044',
        waterDeepColor: '#0a1622',
        weatherTintColor: '#cde0f8',
        structureColor: '#cad8ea',
        rockColor: '#8898ab',
      },
      sunIntensity: 5.95,
      skyFillIntensity: 0.88,
      hemiGroundColor: '#1e2c38',
      sunPosition: sunPosFromAngle(172, 22, 24),
      weatherMode: 'petals',
      clearingRadius: 0,
      groundTint: { r: 1.0, g: 1.04, b: 1.08 },
    },
    boss: {
      id: 'tutorial_none',
      bossId: 'hollow_sentinel',
      assetId: 'hollow_sentinel',
      name: 'Basics Training',
      barTitle: 'PROVING GLADE',
      barSubtitle: '— Learn the Basics',
      maxHp: 100,
      scale: 1.0,
    },
    dungeon: null,
    fixedPortalPos: { x: 0, z: 30.0 },
  },

  // ---------------------------------------------------------------------------
  // LEVEL 1 — Midnight: The Hollow Crossing
  // ---------------------------------------------------------------------------
  {
    id: 'act1_hollow',
    index: 1,
    name: 'I. The Hollow Crossing',
    shortLabel: '1. Hollow Crossing',
    timeOfDay: 'Midnight',
    arrivalWhisper: 'The lowest hollow remembers no sun.',
    generatorKind: 'guided_valley',
    seed: 1337,
    terrain: {
      length: 174,
      width: 58,
      worldSize: 200,
      resolution: 512,
      hillMaxHeight: 2.6,
      hillWavelength: 28.0,
      maxSlopeDeg: 20,
      cliffHeight: 4.4,
      hasRiver: true,
      riverMeanderAmp: 9.0,
      riverBaseWidth: 5.4,
      riverWidthVar: 2.0,
      riverDepth: 1.55,
      pathWidth: 2.6,
      pathFrayStrength: 0.85,
      bossArenaRadius: 17.0,
      bossRunUpLength: 40,
      bossRunUpStyle: 'sunken_causeway',
      skirmishCount: 2,
      hasDungeonEntrance: true,
      blightIntensity: 0.85,
    },
    flora: {
      groveDensity: 0.78,
      minTreeSpacing: 3.3,
      blightTreeRatio: 0.15,
      flowerDensity: 0.48,
      flowerScale: 0.90,
      flowerTint: '#b8d0e6',
      grassHeightScale: 1.0,
      foliageHeightScale: 1.0,
      foliageSwayAmp: 1.0,
      warmWildflowers: false,
    },
    ruinKitWeights: {
      keep: 0.36,
      wreck: 0.42,
      pillars: 0.22,
      arch: 0.0,
    },
    renderOverrides: {
      asciiStyleMode: 'alphanumeric_ink',
      asciiEdgeStrength: 0.75,
      asciiToneSteps: 6,
      asciiCellScale: 0.9,
      asciiGlyphJitter: 0.14,
      asciiUnifiedFoliage: false,
      grassStyleMode: 'typographic_strokes',
      worldExposure: 0.6,
      shadowBlackCrush: 0.025,
      chiaroscuroContrast: 1.45,
      specularGlint: 0.3,
      keyLightElevation: 30,
      keyLightAzimuth: 116,
      keyLightAngle: 116,
      worldCellSize: 6,
      charDensity: 2,
      groundDensity: 1.5,
      groundDetail: 1.5,
      grassFineness: 2.45,
      grassPacking: 8,
      fogMode: 'micro-ascii',
      fogMicroScale: 2,
      gridLockMode: 'entity-world',
      glyphSmoothing: 1,
      contrastBlackPoint: 0.028,
      blackBloomStrength: 0.9,
      blackBloomRadius: 2.4,
      whiteBloomStrength: 1.9,
      whiteBloomThreshold: 0.43,
      keyLightIntensity: 6,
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
      overallLightColor: '#d4e2f6',
      ambientTintColor: '#5c7898',
      grassBaseColor: '#000502',
      grassTipColor: '#1d6230',
      flowerColor: '#b8d0e6',
      flowerAccentColor: '#8ca6bd',
    },
    atmosphere: {
      palette: {
        asciiVoidColor: '#04070c',
        fogColor: '#192434',
        groundColor: '#141e28',
        pathColor: '#667486',
        sunColor: '#d4e2f6',
        ambientColor: '#5c7898',
        skyFillColor: '#5c7898',
        hemiGroundColor: '#1a2836',
        bloomTint: '#c8dcf8',
        dungeonTorchColor: '#ff7a2e',
        dungeonAmbientColor: '#48526a',
        foliageBase: '#000502',
        foliageTip: '#1d6230',
        flowerColor: '#b8d0e6',
        flowerAccentColor: '#8ca6bd',
        treeFoliageColor: '#2c5c3e',
        treeBarkColor: '#28231f',
        waterColor: '#122233',
        waterDeepColor: '#060e18',
        weatherTintColor: '#8ca6c4',
        structureColor: '#8c96a1',
        rockColor: '#40474f',
      },
      sunIntensity: 6,
      skyFillIntensity: 0.78,
      hemiGroundColor: '#1a2836',
      sunPosition: sunPosFromAngle(116, 18, 26),
      weatherMode: 'rain',
      clearingRadius: 0,
      groundTint: { r: 1.0, g: 1.0, b: 1.0 },
    },
    boss: {
      id: 'boss_hollow_sentinel',
      bossId: 'hollow_sentinel',
      assetId: 'hollow_sentinel',
      name: 'The Hollow Sentinel',
      barTitle: 'THE HOLLOW SENTINEL',
      barSubtitle: '— Warden of the Crossing',
      maxHp: 380,
      scale: 1.32,
      damage: 20,
      speed: 3.1,
    },
    dungeon: {
      name: 'The Drowned Cellar',
      guard: true,
      boon: 'flask',
      boonName: 'Sunken Vessel',
      boonDescription: '+1 Max Flask Charge',
      lore: 'Before the Wilt, the valley prayed for dusk. The Keepers answered by locking the sky shut.',
    },
  },

  // ---------------------------------------------------------------------------
  // LEVEL 2 — Pre-Dawn: The Ashen Orchard
  // ---------------------------------------------------------------------------
  {
    id: 'act2_orchard',
    index: 2,
    name: 'II. The Ashen Orchard',
    shortLabel: '2. Ashen Orchard',
    timeOfDay: 'Pre-Dawn',
    arrivalWhisper: 'Charred boughs still wait for spring.',
    generatorKind: 'guided_valley',
    seed: 2441,
    terrain: {
      length: 174,
      width: 58,
      worldSize: 200,
      resolution: 512,
      hillMaxHeight: 2.4,
      hillWavelength: 26.0,
      maxSlopeDeg: 19,
      cliffHeight: 4.3,
      hasRiver: false,
      riverMeanderAmp: 0,
      riverBaseWidth: 0,
      riverWidthVar: 0,
      riverDepth: 0,
      pathWidth: 2.6,
      pathFrayStrength: 0.92,
      bossArenaRadius: 17.5,
      bossRunUpLength: 40,
      bossRunUpStyle: 'deadwood_tunnel',
      skirmishCount: 2,
      hasDungeonEntrance: true,
      blightIntensity: 0.55,
    },
    flora: {
      groveDensity: 0.74,
      minTreeSpacing: 3.4,
      blightTreeRatio: 0.70,
      flowerDensity: 0.62,
      flowerScale: 0.96,
      flowerTint: '#b8d0e6',
      grassHeightScale: 1.0,
      foliageHeightScale: 1.0,
      foliageSwayAmp: 0.92,
      warmWildflowers: false,
    },
    ruinKitWeights: {
      keep: 0.28,
      wreck: 0.36,
      pillars: 0.36,
      arch: 0.0,
    },
    renderOverrides: {
      asciiStyleMode: 'alphanumeric_ink',
      asciiEdgeStrength: 0.75,
      asciiToneSteps: 6,
      asciiCellScale: 0.9,
      asciiGlyphJitter: 0.14,
      asciiUnifiedFoliage: false,
      grassStyleMode: 'typographic_strokes',
      worldExposure: 1.1,
      shadowBlackCrush: 0.04,
      chiaroscuroContrast: 1.05,
      specularGlint: 0.3,
      keyLightElevation: 55,
      keyLightAzimuth: 210,
      keyLightAngle: 210,
      worldCellSize: 6,
      charDensity: 2,
      groundDensity: 1.5,
      groundDetail: 1.5,
      grassFineness: 2.35,
      grassPacking: 8,
      fogMode: 'micro-ascii',
      fogMicroScale: 2,
      gridLockMode: 'entity-world',
      glyphSmoothing: 1,
      contrastBlackPoint: 0.03,
      blackBloomStrength: 1.2,
      blackBloomRadius: 1.35,
      whiteBloomStrength: 1.05,
      whiteBloomThreshold: 0.99,
      keyLightIntensity: 2.5,
      playerAuraRadius: 2.4,
      playerAuraIntensity: 1.1,
      proximityDecay: 0.08,
      localShadowLift: 0.2,
      normalBumpStrength: 1.26,
      outerEdgeDarkening: 0.95,
      silverTreeContour: 0.78,
      windSpeed: 0.6,
      fogOpacity: 0.62,
      waterFlowSpeed: 0.1,
      wakeStrength: 0.45,
      waterMode: 'true-ascii',
      waterDensity: 0.5,
      groundColor: '#141e28',
      grassBaseColor: '#000502',
      grassTipColor: '#296b3c',
      flowerColor: '#b8d0e6',
      flowerAccentColor: '#8ca6bd',
      overallLightColor: '#adbfc7',
      ambientTintColor: '#544040',
    },
    atmosphere: {
      palette: {
        asciiVoidColor: '#323c4e',
        fogColor: '#192434',
        groundColor: '#141e28',
        pathColor: '#687482',
        sunColor: '#adbfc7',
        ambientColor: '#544040',
        skyFillColor: '#0d4687',
        hemiGroundColor: '#27425d',
        bloomTint: '#c8dcf8',
        dungeonTorchColor: '#ff7a2e',
        dungeonAmbientColor: '#48526a',
        foliageBase: '#000502',
        foliageTip: '#296b3c',
        flowerColor: '#b8d0e6',
        flowerAccentColor: '#8ca6bd',
        treeFoliageColor: '#2c5c3e',
        treeBarkColor: '#28231f',
        waterColor: '#122233',
        waterDeepColor: '#060e18',
        weatherTintColor: '#8ca6c4',
        structureColor: '#596169',
        rockColor: '#6a7581',
      },
      sunIntensity: 2.5,
      skyFillIntensity: 0.96,
      hemiGroundColor: '#27425d',
      sunPosition: sunPosFromAngle(210, 26, 20),
      weatherMode: 'rain',
      clearingRadius: 0,
      groundTint: { r: 0.98, g: 1.02, b: 1.12 },
    },
    boss: {
      id: 'boss_blind_gardener',
      bossId: 'blind_gardener',
      assetId: 'blind_gardener',
      name: 'The Blind Gardener',
      barTitle: 'THE BLIND GARDENER',
      barSubtitle: '— Keeper of Charred Boughs',
      maxHp: 420,
      scale: 1.24,
      damage: 18,
      speed: 3.8,
    },
    dungeon: {
      name: 'The Rooted Reliquary',
      guard: true,
      boon: 'parry',
      boonName: 'Briar Reflex',
      boonDescription: '+35ms Parry Window',
      lore: 'The Gardener bled the roots to keep one orchard from autumn. Even ash remembers green.',
    },
  },

  // ---------------------------------------------------------------------------
  // LEVEL 3 — Crimson Dawn: The Burning Field (Preserved Sunset Wheatfield + Ronin)
  // ---------------------------------------------------------------------------
  {
    id: 'act3_wheatfield',
    index: 3,
    name: 'III. The Burning Field',
    shortLabel: '3. Burning Field',
    timeOfDay: 'Crimson Dawn',
    arrivalWhisper: 'At first light, the blade holds still.',
    generatorKind: 'wheatfield',
    seed: 7,
    terrain: {
      length: 108,
      width: 108,
      worldSize: 108,
      resolution: 256,
      hillMaxHeight: 0,
      hillWavelength: 30,
      maxSlopeDeg: 0,
      cliffHeight: 0,
      hasRiver: false,
      riverMeanderAmp: 0,
      riverBaseWidth: 0,
      riverWidthVar: 0,
      riverDepth: 0,
      pathWidth: 2.6,
      pathFrayStrength: 0.5,
      bossArenaRadius: 17.5,
      bossRunUpLength: 28,
      bossRunUpStyle: 'lantern_walk',
      skirmishCount: 0,
      hasDungeonEntrance: false,
      blightIntensity: 0,
    },
    flora: {
      groveDensity: 0,
      minTreeSpacing: 4.0,
      blightTreeRatio: 0,
      flowerDensity: 0.72,
      flowerScale: 1.06,
      flowerTint: '#ffe4a0',
      grassHeightScale: 1.55,
      foliageHeightScale: 1.65,
      foliageSwayAmp: 1.85,
      warmWildflowers: true,
    },
    ruinKitWeights: {
      keep: 0,
      wreck: 0,
      pillars: 0,
      arch: 0,
    },
    renderOverrides: {
      asciiStyleMode: 'alphanumeric_ink',
      asciiEdgeStrength: 0.9,
      asciiToneSteps: 4,
      asciiCellScale: 0.85,
      asciiGlyphJitter: 0.3,
      asciiUnifiedFoliage: false,
      grassStyleMode: 'typographic_strokes',
      worldExposure: 0.7,
      shadowBlackCrush: 0.025,
      chiaroscuroContrast: 0.8,
      specularGlint: 0,
      keyLightElevation: 28,
      keyLightAzimuth: 150,
      keyLightAngle: 150,
      worldCellSize: 6,
      charDensity: 2,
      groundDensity: 1.5,
      groundDetail: 1.5,
      grassFineness: 1.85,
      grassPacking: 8,
      fogMode: 'micro-ascii',
      fogMicroScale: 2,
      gridLockMode: 'entity-world',
      glyphSmoothing: 0.46,
      contrastBlackPoint: 0.045,
      blackBloomStrength: 0.72,
      blackBloomRadius: 1.4,
      whiteBloomStrength: 1.12,
      whiteBloomThreshold: 0.44,
      keyLightIntensity: 0.5,
      playerAuraRadius: 2,
      playerAuraIntensity: 2.05,
      proximityDecay: 0.05,
      localShadowLift: 0.22,
      normalBumpStrength: 1.2,
      outerEdgeDarkening: 0.95,
      silverTreeContour: 1.05,
      windSpeed: 1,
      fogOpacity: 0.52,
      waterFlowSpeed: 0.1,
      wakeStrength: 0.45,
      waterMode: 'true-ascii',
      waterDensity: 0.5,
      groundColor: '#000000',
      grassBaseColor: '#c4a260',
      grassTipColor: '#d1d558',
      flowerColor: '#ffe4a0',
      flowerAccentColor: '#d9483b',
      overallLightColor: '#ff8800',
      ambientTintColor: '#d46a4c',
    },
    atmosphere: {
      palette: {
        asciiVoidColor: '#5a423a',
        fogColor: '#ff4400',
        groundColor: '#000000',
        pathColor: '#b7ab24',
        sunColor: '#ff8800',
        ambientColor: '#d46a4c',
        skyFillColor: '#d46a4c',
        hemiGroundColor: '#5c3124',
        bloomTint: '#ff6e4c',
        dungeonTorchColor: '#ff8a36',
        dungeonAmbientColor: '#5c463c',
        foliageBase: '#c4a260',
        foliageTip: '#d1d558',
        flowerColor: '#ffe4a0',
        flowerAccentColor: '#d9483b',
        treeFoliageColor: '#8c6e38',
        treeBarkColor: '#3d2a1e',
        waterColor: '#1b4566',
        waterDeepColor: '#0e2438',
        weatherTintColor: '#ffd2a8',
        structureColor: '#c7a086',
        rockColor: '#9c7c66',
      },
      sunIntensity: 0.5,
      skyFillIntensity: 0.54,
      sunPosition: sunPosFromAngle(150, 14, 26),
      weatherMode: 'petals',
      clearingRadius: 17.5,
      groundTint: { r: 1.22, g: 0.88, b: 0.62 },
    },
    boss: {
      id: 'the_ronin',
      bossId: 'ronin',
      assetId: 'the_ronin',
      name: 'The Ronin',
      barTitle: 'THE RONIN',
      barSubtitle: '— Wandering Blade',
      maxHp: 460,
      scale: 1.0,
      damage: 22,
      speed: 3.4,
    },
    dungeon: null,
    roadsideShrine: {
      x: -6.4,
      z: -31.8,
      title: 'BURIED SHRINE WAYSTONE',
      lore: 'He laid down his oath where the first light froze, waiting for someone steady enough to break it.',
    },
    fixedPortalPos: { x: 0, z: 12.6 },
  },

  // ---------------------------------------------------------------------------
  // LEVEL 4 — Morning Gold: The High Colonnade
  // ---------------------------------------------------------------------------
  {
    id: 'act4_colonnade',
    index: 4,
    name: 'IV. The High Colonnade',
    shortLabel: '4. High Colonnade',
    timeOfDay: 'Morning Gold',
    arrivalWhisper: 'Stone climbs toward a sky it cannot keep.',
    generatorKind: 'guided_valley',
    seed: 4813,
    terrain: {
      length: 164,
      width: 56,
      worldSize: 190,
      resolution: 512,
      hillMaxHeight: 3.2,
      hillWavelength: 27.0,
      maxSlopeDeg: 21,
      cliffHeight: 5.0,
      hasRiver: false,
      riverMeanderAmp: 0,
      riverBaseWidth: 0,
      riverWidthVar: 0,
      riverDepth: 0,
      pathWidth: 2.8,
      pathFrayStrength: 0.72,
      bossArenaRadius: 17.5,
      bossRunUpLength: 30,
      bossRunUpStyle: 'viaduct_promenade',
      skirmishCount: 2,
      hasDungeonEntrance: false,
      blightIntensity: 0.0,
    },
    flora: {
      groveDensity: 0.44,
      minTreeSpacing: 4.2,
      blightTreeRatio: 0.05,
      flowerDensity: 0.88,
      flowerScale: 1.18,
      flowerTint: '#ffeab8',
      grassHeightScale: 1.0,
      foliageHeightScale: 1.02,
      foliageSwayAmp: 1.38,
      warmWildflowers: false,
    },
    ruinKitWeights: {
      keep: 0.05,
      wreck: 0.10,
      pillars: 0.50,
      arch: 0.35,
    },
    renderOverrides: {
      asciiStyleMode: 'alphanumeric_ink',
      asciiEdgeStrength: 0.54,
      asciiToneSteps: 10,
      asciiCellScale: 0.9,
      asciiGlyphJitter: 0.3,
      asciiUnifiedFoliage: false,
      grassStyleMode: 'typographic_strokes',
      worldExposure: 1.6,
      shadowBlackCrush: 0.02,
      chiaroscuroContrast: 1.06,
      specularGlint: 0.44,
      keyLightElevation: 31,
      keyLightAzimuth: 138,
      keyLightAngle: 138,
      worldCellSize: 6,
      charDensity: 2,
      groundDensity: 1.5,
      groundDetail: 1.5,
      grassFineness: 1.6,
      grassPacking: 5.5,
      fogMode: 'micro-ascii',
      fogMicroScale: 2,
      gridLockMode: 'entity-world',
      glyphSmoothing: 0.44,
      contrastBlackPoint: 0.03,
      blackBloomStrength: 0.52,
      blackBloomRadius: 1.35,
      whiteBloomStrength: 0.94,
      whiteBloomThreshold: 0.38,
      keyLightIntensity: 4.2,
      playerAuraRadius: 2,
      playerAuraIntensity: 2.05,
      proximityDecay: 0.04,
      localShadowLift: 0.12,
      normalBumpStrength: 1.28,
      outerEdgeDarkening: 0.95,
      silverTreeContour: 0.85,
      windSpeed: 0.95,
      fogOpacity: 0.18,
      waterFlowSpeed: 0.1,
      wakeStrength: 0.45,
      waterMode: 'true-ascii',
      waterDensity: 0.5,
      groundColor: '#0d0d0b',
      grassBaseColor: '#748628',
      grassTipColor: '#919834',
      flowerColor: '#ffeab8',
      flowerAccentColor: '#f0cc78',
      overallLightColor: '#fbcc6f',
      ambientTintColor: '#8f846c',
    },
    atmosphere: {
      palette: {
        asciiVoidColor: '#1b1812',
        fogColor: '#363024',
        groundColor: '#0d0d0b',
        pathColor: '#4c4638',
        sunColor: '#fbcc6f',
        ambientColor: '#8f846c',
        skyFillColor: '#d2a441',
        hemiGroundColor: '#ffda6b',
        bloomTint: '#f5dc9f',
        dungeonTorchColor: '#ff8e38',
        dungeonAmbientColor: '#564e3e',
        foliageBase: '#748628',
        foliageTip: '#919834',
        flowerColor: '#ffeab8',
        flowerAccentColor: '#f0cc78',
        treeFoliageColor: '#5f7036',
        treeBarkColor: '#3d3326',
        waterColor: '#263844',
        waterDeepColor: '#121e26',
        weatherTintColor: '#f6e2ba',
        structureColor: '#dcd1b8',
        rockColor: '#a69a82',
      },
      sunIntensity: 4.2,
      skyFillIntensity: 0.82,
      hemiGroundColor: '#ffda6b',
      sunPosition: sunPosFromAngle(138, 17, 26),
      weatherMode: 'petals',
      clearingRadius: 0,
      groundTint: { r: 1.06, g: 1.02, b: 0.92 },
    },
    boss: {
      id: 'boss_spire_vanguard',
      bossId: 'spire_vanguard',
      assetId: 'spire_vanguard',
      name: 'The Spire Vanguard',
      barTitle: 'THE SPIRE VANGUARD',
      barSubtitle: '— Gilded Phalanx',
      maxHp: 640,
      scale: 1.32,
      damage: 24,
      speed: 3.95,
    },
    dungeon: null,
  },

  // ---------------------------------------------------------------------------
  // LEVEL 5 — Blinding Noon: The Sunlit Citadel
  // ---------------------------------------------------------------------------
  {
    id: 'act5_citadel',
    index: 5,
    name: 'V. The Sunlit Citadel',
    shortLabel: '5. Sunlit Citadel',
    timeOfDay: 'Blinding Noon',
    arrivalWhisper: 'At noon, nothing left in the valley can hide.',
    generatorKind: 'guided_valley',
    seed: 5903,
    terrain: {
      length: 116,
      width: 52,
      worldSize: 144,
      resolution: 512,
      hillMaxHeight: 1.85,
      hillWavelength: 26.0,
      maxSlopeDeg: 18,
      cliffHeight: 4.6,
      hasRiver: false,
      riverMeanderAmp: 0,
      riverBaseWidth: 0,
      riverWidthVar: 0,
      riverDepth: 0,
      pathWidth: 3.4,
      pathFrayStrength: 0.55,
      bossArenaRadius: 18.0,
      bossRunUpLength: 32,
      bossRunUpStyle: 'the_ascent',
      skirmishCount: 0,
      hasDungeonEntrance: false,
      blightIntensity: 0.0,
      twinColonnadeApproach: true,
    },
    flora: {
      groveDensity: 0.30,
      minTreeSpacing: 4.6,
      blightTreeRatio: 0.05,
      flowerDensity: 1.25,
      flowerScale: 1.30,
      flowerTint: '#ffffff',
      grassHeightScale: 1.0,
      foliageHeightScale: 0.98,
      foliageSwayAmp: 1.08,
      warmWildflowers: false,
    },
    ruinKitWeights: {
      keep: 0.0,
      wreck: 0.0,
      pillars: 0.55,
      arch: 0.45,
    },
    renderOverrides: {
      asciiStyleMode: 'alphanumeric_ink',
      asciiEdgeStrength: 0.5,
      asciiToneSteps: 0,
      asciiCellScale: 0.9,
      asciiGlyphJitter: 0.14,
      asciiUnifiedFoliage: false,
      grassStyleMode: 'typographic_strokes',
      worldExposure: 0.9,
      shadowBlackCrush: 0.225,
      chiaroscuroContrast: 1.5,
      specularGlint: 0.48,
      keyLightElevation: 75,
      keyLightAzimuth: 0,
      keyLightAngle: 0,
      worldCellSize: 6,
      charDensity: 2,
      groundDensity: 1.5,
      groundDetail: 1.5,
      grassFineness: 1.6,
      grassPacking: 5.5,
      fogMode: 'micro-ascii',
      fogMicroScale: 2,
      gridLockMode: 'entity-world',
      glyphSmoothing: 0.46,
      contrastBlackPoint: 0.025,
      blackBloomStrength: 0.65,
      blackBloomRadius: 1.85,
      whiteBloomStrength: 1.25,
      whiteBloomThreshold: 0.39,
      keyLightIntensity: 5.5,
      playerAuraRadius: 2,
      playerAuraIntensity: 2.05,
      proximityDecay: 0.03,
      localShadowLift: 0.08,
      normalBumpStrength: 1.25,
      outerEdgeDarkening: 0.95,
      silverTreeContour: 0.96,
      windSpeed: 0.72,
      fogOpacity: 0.04,
      waterFlowSpeed: 0.1,
      wakeStrength: 0.45,
      waterMode: 'true-ascii',
      waterDensity: 0.5,
      groundColor: '#12110e',
      grassBaseColor: '#c5ca96',
      grassTipColor: '#b5baa6',
      flowerColor: '#ffffff',
      flowerAccentColor: '#f4ecd6',
      overallLightColor: '#f1fbfe',
      ambientTintColor: '#ffb700',
    },
    atmosphere: {
      palette: {
        asciiVoidColor: '#26231c',
        fogColor: '#484236',
        groundColor: '#12110e',
        pathColor: '#5c5546',
        sunColor: '#f1fbfe',
        ambientColor: '#ffb700',
        skyFillColor: '#c2b9a3',
        hemiGroundColor: '#ecbc55',
        bloomTint: '#ffffff',
        dungeonTorchColor: '#ffa24c',
        dungeonAmbientColor: '#665e4d',
        foliageBase: '#c5ca96',
        foliageTip: '#b5baa6',
        flowerColor: '#ffffff',
        flowerAccentColor: '#f4ecd6',
        treeFoliageColor: '#7a8448',
        treeBarkColor: '#483f32',
        waterColor: '#354952',
        waterDeepColor: '#1a272e',
        weatherTintColor: '#fff8e8',
        structureColor: '#f2ead8',
        rockColor: '#bdb4a0',
      },
      sunIntensity: 5.5,
      skyFillIntensity: 0.86,
      hemiGroundColor: '#ecbc55',
      sunPosition: sunPosFromAngle(0, 32, 9),
      weatherMode: 'petals',
      clearingRadius: 0,
      groundTint: { r: 1.12, g: 1.09, b: 1.0 },
    },
    boss: {
      id: 'boss_pale_sovereign',
      bossId: 'pale_sovereign',
      assetId: 'pale_sovereign',
      name: 'The Pale Sovereign',
      barTitle: 'THE PALE SOVEREIGN',
      barSubtitle: '— The Frozen Monarch',
      maxHp: 640,
      scale: 1.36,
      damage: 26,
      speed: 3.7,
    },
    dungeon: null,
  },

  // ---------------------------------------------------------------------------
  // TESTLVL1 — Heavy Storm Open-World Prototype: The Storm Crags (240 x 240)
  // ---------------------------------------------------------------------------
  {
    id: 'test_lvl1',
    index: 6,
    name: 'TESTLVL1 — The Storm Crags',
    shortLabel: 'TESTLVL1',
    timeOfDay: 'Heavy Storm',
    arrivalWhisper: 'Storm-swept crags rise above dark waters.',
    generatorKind: 'terraced_crags',
    seed: 7331,
    worldBounds: {
      width: 240,
      depth: 240,
    },
    terrain: {
      length: 240,
      width: 240,
      worldSize: 240,
      resolution: 512,
      hillMaxHeight: 13.5,
      hillWavelength: 54.0,
      maxSlopeDeg: 78,
      cliffHeight: 13.5,
      hasRiver: true,
      riverMeanderAmp: 28.0,
      riverBaseWidth: 22.0,
      riverWidthVar: 5.0,
      riverDepth: 1.75,
      pathWidth: 2.6,
      pathFrayStrength: 0.9,
      bossArenaRadius: 0,
      bossRunUpLength: 0,
      bossRunUpStyle: 'sunken_causeway',
      skirmishCount: 0,
      hasDungeonEntrance: false,
      blightIntensity: 0.0,
    },
    flora: {
      groveDensity: 0.24,
      minTreeSpacing: 6.4,
      blightTreeRatio: 0.20,
      flowerDensity: 0.48,
      flowerScale: 0.96,
      flowerTint: '#b8d0e6',
      grassHeightScale: 1.0,
      foliageHeightScale: 1.0,
      foliageSwayAmp: 1.35,
      warmWildflowers: false,
    },
    ruinKitWeights: {
      keep: 0.0,
      wreck: 0.25,
      pillars: 0.50,
      arch: 0.25,
    },
    renderOverrides: {
      asciiStyleMode: 'alphanumeric_ink',
      asciiEdgeStrength: 0.75,
      asciiToneSteps: 6,
      asciiCellScale: 0.9,
      asciiGlyphJitter: 0.14,
      asciiUnifiedFoliage: false,
      grassStyleMode: 'typographic_strokes',
      worldExposure: 1.1,
      shadowBlackCrush: 0.04,
      chiaroscuroContrast: 1.32,
      specularGlint: 0.34,
      keyLightElevation: 38,
      keyLightAzimuth: 195,
      keyLightAngle: 195,
      worldCellSize: 6,
      charDensity: 2,
      groundDensity: 1.5,
      groundDetail: 1.5,
      grassFineness: 2.35,
      grassPacking: 8,
      fogMode: 'micro-ascii',
      fogMicroScale: 2,
      gridLockMode: 'entity-world',
      glyphSmoothing: 1,
      contrastBlackPoint: 0.03,
      blackBloomStrength: 1.2,
      blackBloomRadius: 1.35,
      whiteBloomStrength: 1.05,
      whiteBloomThreshold: 0.99,
      keyLightIntensity: 2.75,
      playerAuraRadius: 2.4,
      playerAuraIntensity: 1.1,
      proximityDecay: 0.08,
      localShadowLift: 0.2,
      normalBumpStrength: 1.26,
      outerEdgeDarkening: 0.95,
      silverTreeContour: 0.78,
      windSpeed: 1.35,
      fogOpacity: 0.82,
      waterFlowSpeed: 0.22,
      wakeStrength: 0.55,
      waterMode: 'true-ascii',
      waterDensity: 0.5,
      groundColor: '#141e28',
      grassBaseColor: '#000502',
      grassTipColor: '#296b3c',
      flowerColor: '#b8d0e6',
      flowerAccentColor: '#8ca6bd',
      overallLightColor: '#adbfc7',
      ambientTintColor: '#544040',
    },
    atmosphere: {
      palette: {
        asciiVoidColor: '#323c4e',
        fogColor: '#192434',
        groundColor: '#141e28',
        pathColor: '#687482',
        sunColor: '#adbfc7',
        ambientColor: '#544040',
        skyFillColor: '#0d4687',
        hemiGroundColor: '#27425d',
        bloomTint: '#c8dcf8',
        dungeonTorchColor: '#ff7a2e',
        dungeonAmbientColor: '#48526a',
        foliageBase: '#000502',
        foliageTip: '#296b3c',
        flowerColor: '#b8d0e6',
        flowerAccentColor: '#8ca6bd',
        treeFoliageColor: '#2c5c3e',
        treeBarkColor: '#28231f',
        waterColor: '#122233',
        waterDeepColor: '#060e18',
        weatherTintColor: '#8ca6c4',
        structureColor: '#596169',
        rockColor: '#6a7581',
      },
      sunIntensity: 2.75,
      skyFillIntensity: 0.96,
      hemiGroundColor: '#27425d',
      sunPosition: sunPosFromAngle(195, 22, 26),
      weatherMode: 'rain',
      clearingRadius: 0,
      groundTint: { r: 0.98, g: 1.02, b: 1.12 },
    },
    boss: {
      id: 'test_lvl1_none',
      bossId: 'hollow_sentinel',
      assetId: 'hollow_sentinel',
      name: 'Open Exploration',
      barTitle: 'THE STORM CRAGS',
      barSubtitle: '— Open-World Prototype',
      maxHp: 100,
      scale: 1.0,
    },
    dungeon: null,
  },
] as const;

const LEVEL_MAP = new Map<string, LevelDefinition>(
  LEVEL_DEFINITIONS.map((def) => [def.id, def]),
);

const CAMPAIGN_LEVEL_IDS: readonly LevelId[] = [
  'act0_tutorial',
  'act1_hollow',
  'act2_orchard',
  'act3_wheatfield',
  'act4_colonnade',
  'act5_citadel',
];

/** Resolve any canonical LevelId (plus legacy aliases `act1_harbor` / `act2_wheatfield`). */
export function resolveLevelId(id: string): LevelId | null {
  if (id === 'act1_harbor') return 'act1_hollow';
  if (id === 'act2_wheatfield') return 'act3_wheatfield';
  return LEVEL_MAP.has(id) ? (id as LevelId) : null;
}

/** Fetch a LevelDefinition by id (or legacy alias), returning undefined for custom levels. */
export function getLevelDefinition(id: string): LevelDefinition | undefined {
  const canonical = resolveLevelId(id);
  return canonical ? LEVEL_MAP.get(canonical) : undefined;
}

/** Return the next sequential LevelDefinition in the 5-level campaign arc, or null after Level 5 / on test maps. */
export function getNextLevelDefinition(id: string): LevelDefinition | null {
  const current = getLevelDefinition(id);
  if (!current) return null;
  const campaignIdx = CAMPAIGN_LEVEL_IDS.indexOf(current.id);
  if (campaignIdx < 0 || campaignIdx + 1 >= CAMPAIGN_LEVEL_IDS.length) return null;
  return LEVEL_MAP.get(CAMPAIGN_LEVEL_IDS[campaignIdx + 1]) ?? null;
}
