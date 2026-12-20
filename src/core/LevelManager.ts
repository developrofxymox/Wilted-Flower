import * as THREE from 'three';
import { TerrainGrid } from './TerrainGrid';
import type { Engine } from './Engine';
import { deriveLevelSeed } from './SaveSystem';
import { GroundLayer } from '../rendering/GroundLayer';
import { GrassLayer } from '../rendering/GrassLayer';
import type { GrassDarkSpot, GrassExclusion } from '../rendering/GrassLayer';
import { WaterLayer } from '../rendering/WaterLayer';
import type { WaterLight, WaterRock } from '../rendering/WaterLayer';
import { getLevelV2Defaults, type V2RenderConfig } from '../rendering/V2RenderConfig';
import { WeatherLayer } from '../rendering/WeatherLayer';
import { ForestLayer, generateRiversideForest } from '../rendering/ForestLayer';
import type { TreeKind, TreePlacement } from '../rendering/ForestLayer';
import { BuildingLayer } from '../rendering/BuildingLayer';
import type { BuildingPlacement } from '../rendering/BuildingLayer';
import { WorldModelsLayer } from '../rendering/WorldModelsLayer';
import type { WorldModelPlacement } from '../rendering/WorldModelsLayer';
import { SunSealPortal } from '../rendering/SunSealPortal';
import { EmberBrazier } from '../rendering/EmberBrazier';
import { PuzzleSystem } from '../world/PuzzleSystem';
import { AssetRegistry } from '../data/AssetRegistry';
import type { LevelData, PlacedEntity } from '../data/levelTypes';
import { getLevelTheme, clonePalette, hexToColor, type LevelTheme } from './LevelTheme';
import {
  getLevelDefinition,
  LEVEL_DEFINITIONS,
  type LevelDefinition,
} from '../world/LevelDefinitions';
import {
  generateDungeonLayout,
  generateGuidedValley,
  generateTerracedCrags,
  type BossArena,
  type DungeonEntrance,
  type DungeonLayout,
  type ExtraExclusionZone,
  type GeneratedGuidedValley,
  type PortalPos,
  type RuinPad,
} from '../world/ProceduralWorldGen';

/**
 * Owns the active level: its `LevelData`, `TerrainGrid`, active `LevelDefinition`,
 * Sun Seal Portal, and world render layers (ground, grass, water, forest, legacy
 * ASCII buildings, unified 3D models + batched ruins/rocks). Keeps CollisionSystem
 * synchronized with every placed entity and natural valley boundary.
 */
export class LevelManager {
  private data!: LevelData;
  private terrain!: TerrainGrid;
  private theme: LevelTheme = getLevelTheme('act1_hollow');
  private activeDef: LevelDefinition | null = getLevelDefinition('act1_hollow') ?? LEVEL_DEFINITIONS[0];
  private readonly engine: Engine;
  private valleyWorld: GeneratedGuidedValley | null = null;
  private dungeonLayout: DungeonLayout | null = null;
  private interactableCache: PlacedEntity[] = [];
  private npcEntitiesCache: PlacedEntity[] = [];
  private readonly valleyBoundsCache = { halfWidth: 0, halfLength: 0 };
  private readonly standaloneBossArenaCache: BossArena = { x: 0, z: 0, radius: 17.5 };
  private readonly brazierPosCache = { x: 0, z: 0 };

  /** Custom levels loaded via the Level Loader (selectable from the UI). */
  private readonly customLevels = new Map<string, LevelData>();

  private ground: GroundLayer | null = null;
  private grass: GrassLayer | null = null;
  private water: WaterLayer | null = null;
  private weather: WeatherLayer | null = null;
  private forest: ForestLayer | null = null;
  private building: BuildingLayer | null = null;
  private worldModels: WorldModelsLayer | null = null;
  private portal: SunSealPortal | null = null;
  private brazier: EmberBrazier | null = null;
  private puzzles: PuzzleSystem | null = null;

  constructor(engine: Engine) {
    this.engine = engine;
  }

  private static buildEntityTreeExclusions(entities: readonly PlacedEntity[]): ExtraExclusionZone[] {
    const out: ExtraExclusionZone[] = [];
    for (const e of entities) {
      if (e.kind === 'enemy' || e.kind === 'tree') continue;
      const radius =
        e.kind === 'building'
          ? 4.4
          : e.kind === 'npc'
            ? 2.8
            : e.kind === 'shrine' || e.kind === 'node'
              ? 3.0
              : 2.6;
      out.push({ x: e.x, y: e.y, radius });
    }
    return out;
  }

  /**
   * Build any canonical level (`act0_tutorial` + `act1_hollow` through `act5_citadel`,
   * plus legacy aliases `act1_harbor` and `act2_wheatfield`) from `LevelDefinitions`.
   * When `runSeed` is provided, derives a deterministic per-run seed for valleys,
   * run-ups, trees, catacomb dungeons, and puzzle trials.
   */
  public static createLevel(id: string, runSeed?: number): LevelData {
    const def = getLevelDefinition(id) ?? getLevelDefinition('act1_hollow') ?? LEVEL_DEFINITIONS[0];
    if (def.generatorKind === 'tutorial') {
      return LevelManager.createTutorialLevel();
    }
    if (def.generatorKind === 'wheatfield') {
      return LevelManager.createSunsetWheatfieldLevel();
    }
    if (def.generatorKind === 'terraced_crags') {
      const levelSeed =
        runSeed !== undefined ? deriveLevelSeed(def.seed, runSeed, def.index) : def.seed;
      const world = generateTerracedCrags(def, [], { seed: levelSeed });
      const entities: PlacedEntity[] = [];
      const roamSpots = world.roamingSpots ?? [];
      for (let i = 0; i < roamSpots.length; i++) {
        const spot = roamSpots[i];
        entities.push({
          id: `${def.id}_roam_${i + 1}`,
          kind: 'enemy',
          assetId: spot.assetId,
          x: spot.x,
          y: spot.z,
          group: `roam_${i + 1}`,
        });
      }
      const terrain = TerrainGrid.fromGeneratedLevel1(world);
      const heightPayload = terrain.heightMapToBase64();
      return {
        id: def.id,
        name: def.name,
        worldSize: terrain.worldSize,
        gridResolution: terrain.resolution,
        terrainBase64: terrain.toBase64(),
        heightMapBase64: heightPayload?.base64,
        heightMin: heightPayload?.heightMin,
        heightMax: heightPayload?.heightMax,
        forestSeed: levelSeed,
        spawn: world.spawn,
        entities,
      };
    }

    const levelSeed =
      runSeed !== undefined ? deriveLevelSeed(def.seed, runSeed, def.index) : def.seed;
    const world = generateGuidedValley(def, [], { seed: levelSeed });
    const entities: PlacedEntity[] = [];

    // 1. Structured skirmish enemy packs inside open mid-path clearings (L1/L2/L4; 0 on L5).
    //    Level 1: hollow_husk + ash_caster | Level 2: blight_stalker + hollow_husk + ash_caster
    //    Level 4: colonnade_lancer + blight_stalker + ash_caster | Level 5: clear solemn climb.
    const packRoster: ReadonlyArray<readonly [number, number, string]> =
      def.index === 1
        ? [
            [-2.4, -1.2, 'hollow_husk'],
            [2.6, 0.8, 'hollow_husk'],
            [0.4, 3.0, 'ash_caster'],
          ]
        : def.index === 2
          ? [
              [-2.5, -1.0, 'blight_stalker'],
              [2.4, 0.8, 'hollow_husk'],
              [0.3, 3.2, 'ash_caster'],
            ]
          : [
              [-2.6, -1.0, 'colonnade_lancer'],
              [2.6, 0.8, 'blight_stalker'],
              [0.2, 3.4, 'ash_caster'],
            ];

    for (let sIdx = 0; sIdx < world.skirmishNodes.length; sIdx++) {
      const sk = world.skirmishNodes[sIdx];
      const group = `skirmish_${sIdx + 1}`;
      const count = Math.min(sk.packSize, packRoster.length);
      for (let k = 0; k < count; k++) {
        const [ox, oy, assetId] = packRoster[k];
        entities.push({
          id: `${def.id}_${group}_${k + 1}`,
          kind: 'enemy',
          assetId,
          x: sk.x + ox,
          y: sk.z + oy,
          group,
        });
      }
    }

    // 2. Progression shrine & poison node along early/mid valleys (Levels 1 & 2) so Virtue / Corruption stay playable.
    if (def.index <= 2 && world.skirmishNodes.length > 0) {
      const firstSk = world.skirmishNodes[0];
      const shrineSide = firstSk.x >= 0 ? -1 : 1;
      entities.push({
        id: `${def.id}_light_shrine`,
        kind: 'shrine',
        assetId: 'light_shrine',
        x: firstSk.x + shrineSide * 4.8,
        y: firstSk.z - 5.2,
      });
      entities.push({
        id: `${def.id}_poison_node`,
        kind: 'node',
        assetId: 'poison_node',
        x: -shrineSide * 4.2,
        y: firstSk.z + 9.5,
      });
    }

    // 3. Off-map Multi-Room Crypt guards (Levels 1 & 2 only): 11 guards across 7 rooms
    if (def.dungeon && def.dungeon.guard) {
      const dungeonLayout = generateDungeonLayout(levelSeed, def.index);
      for (let gIdx = 0; gIdx < dungeonLayout.guards.length; gIdx++) {
        const g = dungeonLayout.guards[gIdx];
        entities.push({
          id: `${def.id}_dungeon_guard_${gIdx + 1}`,
          kind: 'enemy',
          assetId: g.assetId,
          x: g.x,
          y: g.z,
          group: g.elite ? 'dungeon_guard' : 'dungeon_patrol',
          bossMaxHp: g.maxHp,
          bossScale: g.scale,
          bossDamage: g.damage,
        });
      }
    }

    // 4. Multi-stage boss encounter poised calmly at the exact center of the flattened boss arena.
    const b = def.boss;
    entities.push({
      id: b.id,
      kind: 'enemy',
      assetId: b.assetId,
      x: world.bossArena.x,
      y: world.bossArena.z,
      group: 'boss',
      bossId: b.bossId,
      bossArenaX: world.bossArena.x,
      bossArenaZ: world.bossArena.z,
      bossArenaRadius: world.bossArena.radius,
      bossName: b.barTitle,
      bossSubtitle: b.barSubtitle,
      bossMaxHp: b.maxHp,
      bossScale: b.scale,
      bossTint: b.tintHex,
      bossEmissive: b.emissiveHex,
      bossDamage: b.damage,
      bossSpeed: b.speed,
    });

    const terrain = TerrainGrid.fromGeneratedLevel1(world);
    const heightPayload = terrain.heightMapToBase64();

    return {
      id: def.id,
      name: def.name,
      worldSize: terrain.worldSize,
      gridResolution: terrain.resolution,
      terrainBase64: terrain.toBase64(),
      heightMapBase64: heightPayload?.base64,
      heightMin: heightPayload?.heightMin,
      heightMax: heightPayload?.heightMax,
      forestSeed: levelSeed,
      spawn: world.spawn,
      entities,
    };
  }

  /** Backwards-compatible entry point returning Level 1 (`act1_hollow`). */
  public static createDefaultVillageLevel(): LevelData {
    return LevelManager.createLevel('act1_hollow');
  }

  /** Tutorial Level (`act0_tutorial`): serene twilight Proving Glade teaching all core mechanics. */
  public static createTutorialLevel(): LevelData {
    const def = getLevelDefinition('act0_tutorial') ?? LEVEL_DEFINITIONS[0];
    const terrain = TerrainGrid.bakeTutorialGlade(def.terrain.resolution, def.terrain.worldSize);

    const entities: PlacedEntity[] = [
      // Friendly NPC mentors standing directly in the meadow grass.
      { id: 'tutorial_keeper', kind: 'npc', assetId: 'npc_lantern_keeper', x: -3.2, y: -22.5 },
      { id: 'tutorial_herbalist', kind: 'npc', assetId: 'npc_herbalist', x: 3.8, y: -13.0 },

      // Alignment interactables: Light Shrine (+Virtue / Radiant Burst) & optional Poison Node (+Corruption / Blight Dash).
      { id: 'tutorial_light_shrine', kind: 'shrine', assetId: 'light_shrine', x: -4.2, y: -13.0 },
      { id: 'tutorial_poison_node', kind: 'node', assetId: 'poison_node', x: 5.4, y: -19.5 },

      // Gentle training foes spaced along the north glade so each combat lesson stays clear and isolated.
      {
        id: 'tutorial_husk',
        kind: 'enemy',
        assetId: 'hollow_husk',
        x: 0,
        y: -1.5,
        group: 'tutorial_melee',
        bossMaxHp: 60,
        bossDamage: 8,
        bossSpeed: 2.7,
      },
      {
        id: 'tutorial_caster',
        kind: 'enemy',
        assetId: 'ash_caster',
        x: 0,
        y: 18.5,
        group: 'tutorial_ranged',
        bossMaxHp: 55,
        bossDamage: 8,
        bossSpeed: 2.8,
      },

      // Stone lanterns illuminating each training station & framing the north Sun Seal Portal.
      { id: 'tut_lantern_s1', kind: 'prop', assetId: 'stone_lantern', x: -3.6, y: -27.5 },
      { id: 'tut_lantern_s2', kind: 'prop', assetId: 'stone_lantern', x: 3.6, y: -27.5 },
      { id: 'tut_lantern_m1', kind: 'prop', assetId: 'stone_lantern', x: -6.8, y: -1.5 },
      { id: 'tut_lantern_m2', kind: 'prop', assetId: 'stone_lantern', x: 6.8, y: -1.5 },
      { id: 'tut_lantern_r1', kind: 'prop', assetId: 'stone_lantern', x: -6.8, y: 17.5 },
      { id: 'tut_lantern_r2', kind: 'prop', assetId: 'stone_lantern', x: 6.8, y: 17.5 },
      { id: 'tut_lantern_p1', kind: 'prop', assetId: 'stone_lantern', x: -4.0, y: 27.5 },
      { id: 'tut_lantern_p2', kind: 'prop', assetId: 'stone_lantern', x: 4.0, y: 27.5 },

      // Hand-framed twilight trees lining the east & west borders of the Proving Glade.
      { id: 'tut_tree_w1', kind: 'tree', assetId: 'ancient_pine', x: -14.5, y: -27.0 },
      { id: 'tut_tree_w2', kind: 'tree', assetId: 'gnarled_oak', x: -15.5, y: -15.5 },
      { id: 'tut_tree_w3', kind: 'tree', assetId: 'ancient_pine', x: -14.8, y: -3.0 },
      { id: 'tut_tree_w4', kind: 'tree', assetId: 'gnarled_oak', x: -15.2, y: 10.5 },
      { id: 'tut_tree_w5', kind: 'tree', assetId: 'ancient_pine', x: -14.2, y: 23.0 },
      { id: 'tut_tree_e1', kind: 'tree', assetId: 'gnarled_oak', x: 14.5, y: -26.0 },
      { id: 'tut_tree_e2', kind: 'tree', assetId: 'ancient_pine', x: 15.2, y: -14.0 },
      { id: 'tut_tree_e3', kind: 'tree', assetId: 'gnarled_oak', x: 14.8, y: -1.5 },
      { id: 'tut_tree_e4', kind: 'tree', assetId: 'ancient_pine', x: 15.4, y: 12.0 },
      { id: 'tut_tree_e5', kind: 'tree', assetId: 'gnarled_oak', x: 14.2, y: 24.0 },
    ];

    return {
      id: def.id,
      name: def.name,
      worldSize: terrain.worldSize,
      gridResolution: terrain.resolution,
      terrainBase64: terrain.toBase64(),
      forestSeed: def.seed,
      spawn: { x: 0, y: -29.5 },
      entities,
    };
  }

  /** Level 3 (`act3_wheatfield`): preserved Sunset Wheatfield + great_sunset_tree + The Ronin duel. */
  public static createSunsetWheatfieldLevel(): LevelData {
    const def = getLevelDefinition('act3_wheatfield') ?? LEVEL_DEFINITIONS[0];
    const terrain = TerrainGrid.bakeAct2Wheatfield(256, def.terrain.worldSize);

    const entities: PlacedEntity[] = [
      // The great tree anchors the north side of the expanded dueling clearing (skipDepthPrepass preserved).
      { id: 'great_tree', kind: 'building', assetId: 'great_sunset_tree', x: 0, y: 16.0 },

      // Weathered stone lanterns framing the expanded Great Tree Clearing & Lantern Walk threshold.
      { id: 'lantern_1', kind: 'prop', assetId: 'stone_lantern', x: -12.5, y: -3.5 },
      { id: 'lantern_2', kind: 'prop', assetId: 'stone_lantern', x: 12.5, y: -3.5 },
      { id: 'lantern_3', kind: 'prop', assetId: 'stone_lantern', x: -10.8, y: 9.2 },
      { id: 'lantern_4', kind: 'prop', assetId: 'stone_lantern', x: 10.8, y: 9.2 },
      { id: 'boundary_1', kind: 'prop', assetId: 'stone_lantern', x: -5.8, y: -15.4 },
      { id: 'boundary_2', kind: 'prop', assetId: 'stone_lantern', x: 5.8, y: -15.4 },

      // The Ronin, standing calmly at the exact center of the Great Sunset Tree dueling clearing.
      {
        id: 'the_ronin',
        kind: 'enemy',
        assetId: 'the_ronin',
        x: 0,
        y: 0,
        group: 'boss',
        bossId: def.boss.bossId,
        bossArenaX: 0,
        bossArenaZ: 0,
        bossArenaRadius: def.terrain.bossArenaRadius,
        bossName: def.boss.barTitle,
        bossSubtitle: def.boss.barSubtitle,
        bossMaxHp: def.boss.maxHp,
        bossScale: def.boss.scale,
        bossDamage: def.boss.damage,
        bossSpeed: def.boss.speed,
      },
    ];

    return {
      id: def.id,
      name: def.name,
      worldSize: terrain.worldSize,
      gridResolution: terrain.resolution,
      terrainBase64: terrain.toBase64(),
      forestSeed: def.seed,
      spawn: { x: 0, y: -45 },
      entities,
    };
  }

  public getTerrain(): TerrainGrid {
    return this.terrain;
  }

  /** Active canonical LevelDefinition (or null for custom loaded JSON levels). */
  public getActiveDefinition(): LevelDefinition | null {
    return this.activeDef;
  }

  /** Reserved flattened ruin pads generated for the active guided valley. */
  public getRuinPads(): readonly RuinPad[] {
    return this.valleyWorld?.ruinPads ?? [];
  }

  /** Mid-path recessed gothic dungeon archway socket (Levels 1 & 2 only; null on L3–L5). */
  public getDungeonEntrance(): DungeonEntrance | null {
    if (this.activeDef && !this.activeDef.dungeon) return null;
    return this.valleyWorld?.dungeonEntrance ?? this.activeDef?.dungeon?.fixedEntrance ?? null;
  }

  /** Active biome WeatherLayer (exposes live lightning flash, rain/wind intensity & delayed thunder events). */
  public getWeatherLayer(): WeatherLayer | null {
    return this.weather;
  }

  /** Active seeded procedural off-map mini-dungeon layout (archetype, bounds, sockets, torches). */
  public getDungeonLayout(): DungeonLayout | null {
    return this.dungeonLayout;
  }

  /**
   * Toggle outdoor layers off while inside the off-map Mini-Dungeon chamber
   * (zero wasted GPU work underground) and reveal dungeon Lore/Boon accents.
   */
  public setDungeonMode(
    inDungeon: boolean,
    boonClaimed: boolean,
    playerX?: number,
    playerY?: number,
  ): void {
    const showOutdoor = !inDungeon;
    if (this.grass) this.grass.object3D.visible = showOutdoor;
    if (this.forest) {
      this.forest.object3D.visible = showOutdoor;
      this.forest.canopyObject3D.visible = showOutdoor;
    }
    if (this.water) this.water.object3D.visible = showOutdoor;
    if (this.weather) {
      this.weather.object3D.visible = showOutdoor;
      this.weather.fogObject3D.visible = showOutdoor;
    }
    if (this.portal) {
      this.portal.setVisualVisible(showOutdoor);
    }
    if (this.brazier) {
      this.brazier.object3D.visible = showOutdoor;
    }
    this.puzzles?.setDungeonMode(inDungeon);
    this.worldModels?.setDungeonAccentsVisible(inDungeon, boonClaimed, playerX, playerY);
    this.engine.invalidatePostProcessCache();
  }

  /** Pre-allocated mechanical puzzle system for L1/L2 outdoor run-ups & Wing B rune trials. */
  public getPuzzleSystem(): PuzzleSystem | null {
    return this.puzzles;
  }

  /** Dim the Boon Altar flame immediately after the player claims this chamber's boon. */
  public setDungeonBoonClaimed(claimed: boolean): void {
    this.worldModels?.setDungeonBoonClaimed(claimed);
  }

  /** North portal coordinates where the Sun Seal activates upon boss defeat. */
  public getPortalPos(): PortalPos | null {
    if (this.valleyWorld) {
      return this.valleyWorld.hasBossArena === false ? null : this.valleyWorld.portalPos;
    }
    if (this.activeDef?.fixedPortalPos) return this.activeDef.fixedPortalPos;
    return null;
  }

  /** Active boss arena center and radius (used for camera breathing & threshold alignment). */
  public getBossArena(): BossArena | null {
    if (this.valleyWorld) {
      return this.valleyWorld.hasBossArena === false ? null : this.valleyWorld.bossArena;
    }
    if (this.activeDef?.id === 'act3_wheatfield') {
      this.standaloneBossArenaCache.x = 0;
      this.standaloneBossArenaCache.z = 0;
      this.standaloneBossArenaCache.radius = this.activeDef.terrain.bossArenaRadius;
      return this.standaloneBossArenaCache;
    }
    return null;
  }

  /** Playable valley / tutorial glade / open-world half-extents for soft boundary backstop in Engine. */
  public getValleyBounds(): { halfWidth: number; halfLength: number } | null {
    if (this.activeDef?.worldBounds) {
      this.valleyBoundsCache.halfWidth = this.activeDef.worldBounds.width * 0.5 - 3.5;
      this.valleyBoundsCache.halfLength = this.activeDef.worldBounds.depth * 0.5 - 3.5;
      return this.valleyBoundsCache;
    }
    if (this.valleyWorld) {
      this.valleyBoundsCache.halfWidth = this.valleyWorld.valleyWidth * 0.5 + 3.5;
      this.valleyBoundsCache.halfLength = this.valleyWorld.valleyLength * 0.5 + 3.5;
      return this.valleyBoundsCache;
    }
    if (this.activeDef?.generatorKind === 'tutorial') {
      this.valleyBoundsCache.halfWidth = 15.5;
      this.valleyBoundsCache.halfLength = 34.0;
      return this.valleyBoundsCache;
    }
    return null;
  }

  /** Pre-boss Ember Brazier checkpoint position (zero allocations, null on tutorial/non-boss levels). */
  public getCheckpointBrazierPos(): { x: number; z: number } | null {
    if (!this.brazier) return null;
    this.brazierPosCache.x = this.brazier.worldX;
    this.brazierPosCache.z = this.brazier.worldZ;
    return this.brazierPosCache;
  }

  public isCheckpointBrazierLit(): boolean {
    return this.brazier?.isLit ?? false;
  }

  public setCheckpointBrazierLit(lit: boolean): void {
    this.brazier?.setLit(lit);
  }

  /** Awaken the glowing Sun Seal Portal after the current level's boss falls. */
  public activatePortal(): void {
    if (!this.portal || this.portal.isActive) return;
    this.portal.activate();
    this.engine.invalidatePostProcessCache();
  }

  public isPortalActive(): boolean {
    return this.portal?.isActive ?? false;
  }

  public isPlayerInPortal(px: number, py: number): boolean {
    return this.portal?.isPlayerInside(px, py) ?? false;
  }

  /** NPCs, poison nodes and light shrines the player can interact with (cached, zero per-frame allocs). */
  public getInteractableEntities(): readonly PlacedEntity[] {
    return this.interactableCache;
  }

  /** Placed NPC entities (cached, zero per-frame allocs — used for grass parting). */
  public getNpcEntities(): readonly PlacedEntity[] {
    return this.npcEntitiesCache;
  }

  /** Push dynamic actor positions (player, NPCs, enemies, bosses, clones) into GrassLayer. */
  public setGrassActors(packed: Float32Array, count: number): void {
    this.grass?.setActors(packed, count);
  }

  private refreshInteractableCache(): void {
    this.interactableCache.length = 0;
    this.npcEntitiesCache.length = 0;
    for (let i = 0; i < this.data.entities.length; i++) {
      const e = this.data.entities[i];
      if (e.kind === 'npc' || e.kind === 'node' || e.kind === 'shrine') {
        this.interactableCache.push(e);
      }
      if (e.kind === 'npc') {
        this.npcEntitiesCache.push(e);
      }
    }
  }

  /** Mark a poison node visually spent (dimmed) after the player absorbs it. */
  public absorbPoisonNode(id: string): void {
    const entity = this.data.entities.find((e) => e.id === id);
    if (!entity || entity.kind !== 'node') return;
    this.worldModels?.setPoisonNodeAbsorbed(id, true);
  }

  /** Brighten the glow of the nearest in-range interactable (or clear it). */
  public setInteractableHighlight(entityId: string | null): void {
    this.worldModels?.setInteractableHighlight(entityId);
  }

  /** Ignite a light shrine in warm gold after the player purifies it. */
  public purifyShrine(id: string): void {
    this.setShrinePurified(id, true);
  }

  public loadLevel(data: LevelData, announce = true): void {
    this.data = data;
    this.refreshInteractableCache();
    this.activeDef = getLevelDefinition(data.id) ?? null;
    this.theme = getLevelTheme(data.id);
    if (data.palette) {
      this.theme = { ...this.theme, palette: clonePalette(data.palette) };
    }
    if (data.customAssets) {
      for (const asset of data.customAssets) {
        AssetRegistry.registerCustomPng(asset);
      }
    }

    if (this.terrain) {
      this.terrain.dispose();
    }
    this.terrain = TerrainGrid.fromBase64(data.terrainBase64, data.gridResolution, data.worldSize);
    if (
      data.heightMapBase64 !== undefined &&
      data.heightMin !== undefined &&
      data.heightMax !== undefined
    ) {
      this.terrain.setHeightMapFromBase64(data.heightMapBase64, data.heightMin, data.heightMax);
    }

    if (
      this.activeDef?.generatorKind === 'guided_valley' ||
      this.activeDef?.generatorKind === 'terraced_crags'
    ) {
      const seed = data.forestSeed || this.activeDef.seed;
      const defForGen: LevelDefinition =
        data.gridResolution !== this.activeDef.terrain.resolution ||
        data.worldSize !== this.activeDef.terrain.worldSize
          ? {
              ...this.activeDef,
              terrain: {
                ...this.activeDef.terrain,
                resolution: data.gridResolution,
                worldSize: data.worldSize,
              },
            }
          : this.activeDef;
      const exclusions = LevelManager.buildEntityTreeExclusions(data.entities);
      this.valleyWorld =
        this.activeDef.generatorKind === 'terraced_crags'
          ? generateTerracedCrags(defForGen, exclusions, { seed })
          : generateGuidedValley(defForGen, exclusions, { seed });
      if (!this.terrain.hasElevation) {
        this.terrain.setHeightMap(this.valleyWorld.heightMap);
      }
    } else {
      this.valleyWorld = null;
    }

    this.dungeonLayout =
      this.activeDef && this.activeDef.dungeon
        ? generateDungeonLayout(data.forestSeed || this.activeDef.seed, this.activeDef.index)
        : null;

    // Seed engine renderConfig with the active level's V2.2 lighting defaults BEFORE layer construction
    // (unless the user enabled "Hold Settings Across Levels" in the Tuning Drawer for incremental tuning).
    const holdSettings = this.engine.isHoldSettingsAcrossLevels();
    if (!holdSettings) {
      Object.assign(this.engine.renderConfig, getLevelV2Defaults(this.theme.id));
    }

    this.engine.setTerrain(this.terrain);
    this.engine.setSpawnPoint(data.spawn.x, data.spawn.y);
    this.engine.setPlayerPosition(data.spawn.x, data.spawn.y);
    this.engine.resetCombatState();
    this.engine.progression.reset();

    this.rebuildWorldModels();
    this.rebuildWater();
    this.rebuildBrazier();
    this.rebuildPuzzles();
    this.rebuildGroundAndGrass();
    this.rebuildForest();
    this.rebuildBuilding();
    this.rebuildWeather();
    this.rebuildPortal();
    this.rebuildColliders();
    this.rebuildEnemies();

    // Push the full theme (lights, palette, V2 post-process, shadow camera) onto the engine,
    // preserving held palette & render overrides when "Hold Settings Across Levels" is active.
    this.engine.applyTheme(this.theme, holdSettings);

    if (announce && this.activeDef) {
      this.engine.showArrivalWhisper(this.activeDef.arrivalWhisper);
    }
  }

  /** Active level id, read by the Settings Level Selector. */
  public getActiveThemeId(): string {
    return this.theme.id;
  }

  /** Add a custom level (from the Level Loader) to the selectable list. */
  public addCustomLevel(data: LevelData): void {
    this.customLevels.set(data.id, data);
  }

  public getCustomLevel(id: string): LevelData | undefined {
    return this.customLevels.get(id);
  }

  public getCustomLevels(): LevelData[] {
    return [...this.customLevels.values()];
  }

  /** The live level data (used by the Death Screen retry + Level Exporter). */
  public getLevelData(): LevelData {
    return this.exportLevelData();
  }

  /** Live-update the wheat/grass foliage colours (Palette Studio). */
  public setFoliageColors(base: THREE.Color, tip: THREE.Color): void {
    this.grass?.setFoliageColors(base, tip);
  }

  /** Live-update wildflower primary & accent colours (Palette Studio). */
  public setFlowerColors(primary: THREE.Color, accent: THREE.Color): void {
    this.grass?.setFlowerColors(primary, accent);
  }

  /** Live-update the earth/path hue from the palette Ground channel. */
  public setGroundColor(color: THREE.Color): void {
    this.ground?.setGroundColor(color);
  }

  /** Live-update the road/path dirt tint from the palette Path channel. */
  public setPathColor(color: THREE.Color): void {
    this.ground?.setPathColor(color);
  }

  /** Live-update directional & ambient light tints across ground, foliage, forest, water & fog. */
  public setLightingColors(overall: THREE.Color, ambient: THREE.Color): void {
    this.ground?.setLightingColors(overall, ambient);
    this.grass?.setLightingColors(overall, ambient);
    this.forest?.setLightingColors(overall);
    this.water?.setLightingColors(overall);
    this.weather?.setLightingColors(overall, ambient);
  }

  /** Live-update atmospheric fog & drifting weather particle tints. */
  public setFogAndWeatherColors(fog: THREE.Color, weatherTint: THREE.Color): void {
    this.weather?.setFogColor(fog);
    this.weather?.setWeatherTint(weatherTint);
  }

  /** Live-update tree bark/trunk and foliage/canopy colours. */
  public setTreeColors(barkHex: string, foliageHex: string): void {
    this.forest?.setTreeColors(barkHex, foliageHex);
  }

  /** Keep ground, grass tip-glints, forest silver contours & water reflections aligned with live moon direction. */
  public setKeyLightDir(dir: THREE.Vector3): void {
    this.ground?.setKeyLightDir(dir);
    this.grass?.setKeyLightDir(dir);
    this.forest?.setKeyLightDir(dir);
    this.water?.setKeyLightDir(dir);
  }

  /** Live-update water surface/shallow and deep/edge tints. */
  public setWaterColors(shallowHex: string, deepHex: string): void {
    this.water?.setWaterColors(shallowHex, deepHex);
  }

  /** Live-update the structural albedo tint from the palette Structure channel. */
  public setStructureColor(hex: string): void {
    this.worldModels?.setStructureTint(hex);
    this.ground?.setStructureColor(hexToColor(hex));
  }

  /** Live-update sculpted rock/boulder/cliff tint. */
  public setRockColor(hex: string): void {
    this.worldModels?.setRockTint(hex);
    this.ground?.setRockColor(hexToColor(hex));
  }

  /** Live-update dungeon & archway torch light + flame core colour. */
  public setDungeonTorchColor(hex: string): void {
    this.worldModels?.setDungeonTorchColor(hex);
  }

  /** Push live V2.2 lookdev config into ground, foliage, forest spires, fog, and water layers. */
  public setRenderConfig(config: Readonly<V2RenderConfig>): void {
    this.ground?.setConfig(config);
    this.grass?.setConfig(config);
    this.forest?.setConfig(config);
    this.weather?.setConfig(config);
    this.water?.setConfig(config);
  }

  /** Spawn an expanding creek/river splash wave (e.g. dashing in water). */
  public triggerWaterSplash(x: number, y: number, dirX: number, dirY: number): void {
    this.water?.triggerSplash(x, y, dirX, dirY);
  }

  /** Forward dynamic handheld torch world position & flicker intensity into GrassLayer (zero allocs). */
  public setTorchLight(wx: number, wy: number, wz: number, strength: number): void {
    this.grass?.setTorchLight(wx, wy, wz, strength);
  }

  /** Character roots owned by this level (NPC models for ASCII isolation). */
  public getCharacterObjects(): readonly THREE.Object3D[] {
    return this.worldModels?.getNpcModels() ?? [];
  }

  // --- Editor-ready mutations -------------------------------------------------

  public addEntity(entity: PlacedEntity): void {
    this.data.entities.push(entity);
    this.refreshInteractableCache();
    this.applyEntityChange(entity);
  }

  public removeEntity(id: string): void {
    const idx = this.data.entities.findIndex((e) => e.id === id);
    if (idx < 0) return;
    const [removed] = this.data.entities.splice(idx, 1);
    this.refreshInteractableCache();
    this.applyEntityChange(removed);
  }

  public moveEntity(id: string, x: number, y: number): void {
    const entity = this.data.entities.find((e) => e.id === id);
    if (!entity) return;
    entity.x = x;
    entity.y = y;
    this.applyEntityChange(entity);
  }

  /** Rotate a placed entity (custom PNG assets) around its Y axis. */
  public rotateEntity(id: string, deltaRadians: number): void {
    const entity = this.data.entities.find((e) => e.id === id);
    if (!entity) return;
    entity.rotation = ((entity.rotation ?? 0) + deltaRadians) % (Math.PI * 2);
    this.applyEntityChange(entity);
  }

  /** Swap a placed Light Shrine between dormant and purified states. */
  public setShrinePurified(id: string, purified: boolean): void {
    const entity = this.data.entities.find((e) => e.id === id);
    if (!entity || entity.kind !== 'shrine') return;
    entity.purified = purified;
    this.worldModels?.setLightShrinePurified(id, purified);
  }

  /** Rebuild the layers that bake terrain into their geometry after a brush stroke. */
  public rebuildTerrainDependents(): void {
    this.rebuildWorldModels();
    this.rebuildGroundAndGrass();
    this.rebuildForest();
    this.water?.setRocks(this.collectWaterRocks());
    this.rebuildColliders();
  }

  public exportLevelData(): LevelData {
    const referenced = new Set<string>();
    for (const e of this.data.entities) {
      if (AssetRegistry.isCustomPng(e.assetId)) referenced.add(e.assetId);
    }
    const customAssets = AssetRegistry.getCustomPngAssets().filter((a) => referenced.has(a.id));

    const heightPayload = this.terrain.heightMapToBase64();

    return {
      ...this.data,
      worldSize: this.terrain.worldSize,
      gridResolution: this.terrain.resolution,
      terrainBase64: this.terrain.toBase64(),
      heightMapBase64: heightPayload?.base64,
      heightMin: heightPayload?.heightMin,
      heightMax: heightPayload?.heightMax,
      entities: this.data.entities.map((e) => ({ ...e })),
      palette: clonePalette(this.theme.palette),
      customAssets,
    };
  }

  // --- Internal rebuild helpers ----------------------------------------------

  private applyEntityChange(entity: PlacedEntity): void {
    if (entity.kind === 'enemy') {
      this.rebuildEnemies();
    } else {
      this.rebuildWorldModels();
      this.rebuildForest();
      this.rebuildBuilding();
    }
    this.water?.setLights(this.collectWaterLights());
    this.water?.setRocks(this.collectWaterRocks());
    this.grass?.setDarkSpots(this.collectGrassDarkSpots());
    this.grass?.setBuildingExclusions(this.collectBuildingExclusions());
    this.rebuildColliders();
  }

  private rebuildEnemies(): void {
    this.engine.enemies.spawnFromEntities(this.data.entities);
  }

  private rebuildWater(): void {
    if (this.water) {
      this.engine.removeLayer(this.water);
      this.water.dispose();
      this.water = null;
    }
    // Disable WaterLayer cleanly on riverless levels (Levels 2, 3, 4, 5) to save GPU.
    if (!this.theme.hasWater) {
      this.engine.waterObject = null;
      return;
    }
    this.water = new WaterLayer(this.terrain, this.terrain.worldSize, this.engine.renderConfig);
    this.engine.addLayer(this.water);
    this.engine.waterObject = this.water.object3D;
    this.water.setLights(this.collectWaterLights());
    this.water.setRocks(this.collectWaterRocks());
    this.water.setKeyLightDir(this.engine.getKeyLightDir());
  }

  private rebuildWeather(): void {
    if (this.weather) {
      this.engine.removeLayer(this.weather);
      this.weather.dispose();
      this.weather = null;
    }
    this.weather = new WeatherLayer(
      this.engine.atlas,
      this.theme.weatherMode,
      760,
      170,
      85,
      this.engine.renderConfig,
      this.terrain,
    );
    const weatherPalette = this.engine.isHoldSettingsAcrossLevels()
      ? this.engine.getActivePalette()
      : this.theme.palette;
    this.weather.setWeatherProfile(this.theme.id);
    this.weather.setLightingColors(
      hexToColor(weatherPalette.sunColor),
      hexToColor(weatherPalette.skyFillColor),
    );
    this.engine.addWeatherLayer(this.weather);
  }

  private rebuildPortal(): void {
    if (this.portal) {
      this.engine.removeLayer(this.portal);
      this.portal.dispose();
      this.portal = null;
    }
    const pos = this.getPortalPos();
    if (!pos) return;
    const groundY = this.terrain.hasElevation ? this.terrain.getHeightAt(pos.x, pos.z) : 0;
    this.portal = new SunSealPortal(pos.x, pos.z, groundY);
    this.engine.addLayer(this.portal);
  }

  private rebuildBrazier(): void {
    if (this.brazier) {
      this.engine.removeLayer(this.brazier);
      this.brazier.dispose();
      this.brazier = null;
    }
    const arena = this.getBossArena();
    if (!arena) return;
    // Place off-center right outside the south threshold of the boss arena along the run-up.
    // (In 2D gameplay coords, south is negative Z; flip to +4.2 if the left offset lands in water.)
    let bx = arena.x - 4.2;
    const bz = arena.z - arena.radius - 4.0;
    if (this.terrain.isInRiver(bx, bz)) {
      bx = arena.x + 4.2;
    }
    const groundY = this.terrain.hasElevation ? this.terrain.getHeightAt(bx, bz) : 0;
    this.brazier = new EmberBrazier(bx, bz, groundY);
    this.engine.addLayer(this.brazier);
  }

  private rebuildGroundAndGrass(): void {
    if (this.ground) {
      this.engine.removeLayer(this.ground);
      this.ground.dispose();
    }
    if (this.grass) {
      this.engine.removeLayer(this.grass);
      this.grass.dispose();
    }

    const palette = this.engine.isHoldSettingsAcrossLevels()
      ? this.engine.getActivePalette()
      : this.theme.palette;
    const sunColor = hexToColor(palette.sunColor);
    const ambientColor = hexToColor(palette.ambientColor);
    const def = this.activeDef;
    const isWheatfield = def?.generatorKind === 'wheatfield' || this.theme.id === 'act3_wheatfield';
    const grassHeightScale = def?.flora.grassHeightScale ?? (isWheatfield ? 1.55 : 1.0);
    const flowerDensity = def?.flora.flowerDensity ?? 1.0;
    const flowerScale = def?.flora.flowerScale ?? 1.0;
    const flowerTint = def ? hexToColor(def.flora.flowerTint) : undefined;
    const warmWildflowers = def?.flora.warmWildflowers ?? isWheatfield;
    const cfg = this.engine.renderConfig;

    this.ground = new GroundLayer(this.terrain, this.terrain.worldSize, cfg);
    this.ground.setBaseTint(
      new THREE.Color(this.theme.groundTint.r, this.theme.groundTint.g, this.theme.groundTint.b),
    );
    this.ground.setGroundColor(hexToColor(palette.groundColor));
    this.ground.setPathColor(hexToColor(palette.pathColor));
    this.ground.setRockColor(hexToColor(palette.rockColor));
    this.ground.setStructureColor(hexToColor(palette.structureColor));
    this.ground.setLightingColors(sunColor, ambientColor);
    this.ground.setKeyLightDir(this.engine.getKeyLightDir());

    this.grass = new GrassLayer(this.terrain, {
      foliageBase: hexToColor(palette.foliageBase),
      foliageTip: hexToColor(palette.foliageTip),
      overallLightColor: sunColor,
      ambientTintColor: ambientColor,
      flowerColor: hexToColor(palette.flowerColor),
      flowerAccentColor: hexToColor(palette.flowerAccentColor),
      flowerTint,
      flowerScale,
      heightScale: this.theme.foliageHeightScale,
      grassHeightScale,
      swayAmp: this.theme.foliageSwayAmp,
      clearingCenter: { x: 0, y: 0 },
      clearingRadius: this.theme.clearingRadius,
      warmWildflowers,
      flowerDensity,
      strictCliffExclusion: def?.generatorKind === 'terraced_crags',
      config: cfg,
    });
    this.engine.addLayer(this.ground);
    this.engine.groundObject = this.ground.object3D;
    this.engine.addGrassLayer(this.grass);
    this.grass.setDarkSpots(this.collectGrassDarkSpots());
    this.grass.setBuildingExclusions(this.collectBuildingExclusions());
    this.grass.setKeyLightDir(this.engine.getKeyLightDir());
  }

  /** Warm light sources (buildings, shrines, nodes) reflected on the water. */
  private collectWaterLights(): WaterLight[] {
    const lights: WaterLight[] = [];
    for (const e of this.data.entities) {
      if (e.kind === 'building' || e.kind === 'shrine' || e.kind === 'node') {
        lights.push({ x: e.x, y: e.y, radius: 3.6, intensity: e.kind === 'node' ? 0.7 : 1.0 });
      }
    }
    return lights;
  }

  /** River boulders, shoreline stones, and water-adjacent props for 2D potential-flow deflection. */
  private collectWaterRocks(): WaterRock[] {
    const rocks: WaterRock[] = [];

    if (this.valleyWorld && this.valleyWorld.hasRiver) {
      for (const b of this.valleyWorld.riverBoulders) {
        rocks.push({
          x: b.x,
          y: b.z,
          radius: Math.max(0.5, b.radius),
          height: b.height,
        });
      }
      for (const s of this.valleyWorld.bankStones) {
        if (s.radius < 0.38) continue;
        if (this.terrain.getHeightAt(s.x, s.z) > 0.12) continue;
        rocks.push({
          x: s.x,
          y: s.z,
          radius: Math.max(0.38, s.radius),
          height: s.height,
        });
      }
    }

    for (const e of this.data.entities) {
      if (e.kind === 'enemy' || e.kind === 'npc') continue;
      if (e.kind === 'boulder') {
        const radius =
          e.radius ??
          (AssetRegistry.isModelAsset(e.assetId)
            ? AssetRegistry.getModelRadius(e.assetId)
            : AssetRegistry.getBoulderAsset(e.assetId).radius);
        rocks.push({ x: e.x, y: e.y, radius: Math.max(0.55, radius), height: radius * 0.9 });
        continue;
      }

      if (!AssetRegistry.isModelAsset(e.assetId)) continue;
      const colliders = AssetRegistry.getModelColliders(e.assetId);
      if (colliders && colliders.length > 0) {
        for (const c of colliders) {
          const cx = e.x + c.offsetX;
          const cy = e.y + c.offsetY;
          if (this.terrain.getRiverSDF(cx, cy) < 2.2) {
            rocks.push({ x: cx, y: cy, radius: Math.max(0.5, c.radius * 0.85), height: c.radius });
          }
        }
      } else {
        const radius = e.radius ?? AssetRegistry.getModelRadius(e.assetId);
        if (radius > 0.25 && this.terrain.getRiverSDF(e.x, e.y) < 2.2) {
          rocks.push({ x: e.x, y: e.y, radius: Math.max(0.5, radius * 0.85), height: radius });
        }
      }
    }
    return rocks;
  }

  /** Shadow footprints (trees, buildings, ruin walls, outcrops, props) that darken the grass. */
  private collectGrassDarkSpots(): GrassDarkSpot[] {
    const spots: GrassDarkSpot[] = [];
    if (this.worldModels) {
      for (const s of this.worldModels.getProceduralGrassDarkSpots()) {
        spots.push(s);
      }
    }
    for (const e of this.data.entities) {
      switch (e.kind) {
        case 'tree':
          spots.push({ x: e.x, y: e.y, radius: 2.4, strength: 0.45 });
          break;
        case 'building':
          spots.push({ x: e.x, y: e.y, radius: 3.6, strength: 0.5, cull: true });
          break;
        case 'prop':
          spots.push({ x: e.x, y: e.y, radius: 1.6, strength: 0.35 });
          break;
        case 'shrine':
        case 'node':
          spots.push({ x: e.x, y: e.y, radius: 1.8, strength: 0.35 });
          break;
        default:
          break;
      }
    }
    if (this.brazier) {
      spots.push({ x: this.brazier.worldX, y: this.brazier.worldZ, radius: 1.45, strength: 0.34 });
    }
    return spots;
  }

  /** Solid structural footprints whose grass blades + wildflowers are hidden. */
  private collectBuildingExclusions(): GrassExclusion[] {
    const exclusions: GrassExclusion[] = [];
    if (this.worldModels) {
      for (const ex of this.worldModels.getProceduralGrassExclusions()) {
        exclusions.push(ex);
      }
    }
    if (this.brazier) {
      exclusions.push({ x: this.brazier.worldX, y: this.brazier.worldZ, radius: 1.15 });
    }
    for (const e of this.data.entities) {
      if (e.kind !== 'building') continue;
      exclusions.push({ x: e.x, y: e.y, radius: 3.6 });
    }
    return exclusions;
  }

  private rebuildForest(): void {
    const placements = this.buildTreePlacements();
    if (this.forest) {
      this.forest.rebuild(placements);
    } else {
      this.forest = new ForestLayer(placements, this.engine.renderConfig);
      this.engine.addLayer(this.forest);
    }
    const palette = this.engine.isHoldSettingsAcrossLevels()
      ? this.engine.getActivePalette()
      : this.theme.palette;
    this.forest.setTreeColors(palette.treeBarkColor, palette.treeFoliageColor);
    this.forest.setLightingColors(hexToColor(palette.sunColor), hexToColor(palette.ambientColor));
    this.forest.setKeyLightDir(this.engine.getKeyLightDir());
  }

  private rebuildBuilding(): void {
    const placements = this.buildBuildingPlacements();
    if (this.building) {
      this.building.rebuild(placements);
    } else {
      this.building = new BuildingLayer(this.engine.atlas, placements);
      this.engine.addLayer(this.building);
    }
  }

  private rebuildWorldModels(): void {
    const placements = this.buildWorldModelPlacements();
    const procWorld = this.valleyWorld;
    const hasDungeon = Boolean(this.activeDef?.dungeon);
    const hasProceduralExtras =
      this.activeDef !== null &&
      (hasDungeon ||
        this.activeDef.id === 'act3_wheatfield' ||
        Boolean(this.activeDef.roadsideShrine));
    const procTerrain = procWorld || hasProceduralExtras ? this.terrain : null;
    const procOpts = hasProceduralExtras
      ? {
          extraDungeonEntrance: procWorld ? null : (this.activeDef?.dungeon?.fixedEntrance ?? null),
          includeOffMapChamber: hasDungeon,
          dungeonLayout: hasDungeon ? this.dungeonLayout : null,
          levelIndex: this.activeDef?.index ?? 1,
          seed: this.data.forestSeed || this.activeDef?.seed || 1337,
          standaloneBossArena:
            !procWorld && this.activeDef?.id === 'act3_wheatfield'
              ? {
                  arena: { x: 0, z: 0, radius: this.activeDef.terrain.bossArenaRadius },
                  runUp: {
                    startX: 0,
                    startZ: -45.5,
                    endX: 0,
                    endZ: -this.activeDef.terrain.bossArenaRadius,
                    width: 5.2,
                    style: 'lantern_walk' as const,
                  },
                  dungeonEntrance: this.activeDef.dungeon?.fixedEntrance ?? null,
                }
              : null,
          roadsideShrine: this.activeDef?.roadsideShrine
            ? {
                x: this.activeDef.roadsideShrine.x,
                z: this.activeDef.roadsideShrine.z,
              }
            : null,
        }
      : undefined;
    if (this.worldModels) {
      this.worldModels.rebuild(placements, procWorld, procTerrain, procOpts);
    } else {
      this.worldModels = new WorldModelsLayer(
        placements,
        procWorld,
        procTerrain,
        procOpts,
        this.engine.scene,
      );
      this.engine.addLayer(this.worldModels);
    }
  }

  private rebuildPuzzles(): void {
    if (!this.puzzles) {
      this.puzzles = new PuzzleSystem(this.engine.getPuzzleCallbacks());
      this.engine.addLayer(this.puzzles);
    }
    const seals = this.engine.getSealsClaimed();
    this.puzzles.configureLevel(
      this.theme.id,
      this.valleyWorld?.bossRunUp ?? null,
      this.dungeonLayout,
      this.terrain,
      seals.l1,
      seals.l2,
      this.data.forestSeed || this.activeDef?.seed || 1337,
    );
    this.worldModels?.setExtraOutdoorLightSources(this.puzzles.getOutdoorLightSources());
  }

  private rebuildColliders(): void {
    this.engine.collision.clear();
    if (this.forest) this.engine.collision.addMany(this.forest.getColliders());
    if (this.building) this.engine.collision.addMany(this.building.getColliders());
    if (this.worldModels) this.engine.collision.addMany(this.worldModels.getColliders());
    if (this.valleyWorld && this.valleyWorld.boundaryColliders.length > 0) {
      this.engine.collision.addMany(this.valleyWorld.boundaryColliders);
    }
    if (this.brazier) {
      this.engine.collision.add({ x: this.brazier.worldX, y: this.brazier.worldZ, radius: 0.68 });
    }
    if (this.puzzles) {
      const pCols = this.puzzles.getColliders();
      for (let i = 0; i < pCols.length; i++) {
        this.engine.collision.add(pCols[i]);
      }
    }
    for (const e of this.data.entities) {
      if (e.kind !== 'boulder') continue;
      if (AssetRegistry.isModelAsset(e.assetId)) continue;
      const radius = e.radius ?? AssetRegistry.getBoulderAsset(e.assetId).radius;
      this.engine.collision.add({ x: e.x, y: e.y, radius });
    }
  }

  private mapTreeEntityKind(assetId: string): TreeKind {
    if (assetId === 'tree_wilted' || assetId === 'wilted_tree') return 'wilted';
    if (assetId === 'tree_oak' || assetId === 'gnarled_oak') return 'oak';
    if (assetId === 'tree_pine' || assetId === 'ancient_pine') return 'pine';
    return AssetRegistry.getTreeAsset(assetId).kind;
  }

  private buildTreePlacements(): TreePlacement[] {
    // Level 3 (Burning Field) is an endless wheatfield with no perimeter forest ring (100% untouched).
    if (this.activeDef?.generatorKind === 'wheatfield' || this.theme.id === 'act3_wheatfield') {
      return [];
    }

    const isGuidedValley = this.valleyWorld !== null;
    const procedural: TreePlacement[] = [];

    if (this.valleyWorld) {
      for (const t of this.valleyWorld.trees) {
        const isCuratedRunUp = t.leanZ !== undefined || t.leanX !== undefined;
        if (!isCuratedRunUp && this.terrain.getHeightAt(t.worldX, t.worldY) < 0.32) continue;
        if (!isCuratedRunUp && this.terrain.getPathMask(t.worldX, t.worldY) > 0.25) continue;
        procedural.push({
          kind: t.kind,
          worldX: t.worldX,
          worldY: t.worldY,
          scale: t.scale,
          elevation: this.terrain.getHeightAt(t.worldX, t.worldY) - 0.18,
          leanX: t.leanX,
          leanZ: t.leanZ,
        });
      }
    } else {
      for (const t of generateRiversideForest(this.terrain, this.data.forestSeed)) {
        procedural.push({
          ...t,
          elevation: this.terrain.hasElevation
            ? this.terrain.getHeightAt(t.worldX, t.worldY) - 0.12
            : 0,
        });
      }
    }

    const manual: TreePlacement[] = [];
    for (const e of this.data.entities) {
      if (e.kind !== 'tree') continue;
      if (!isGuidedValley && AssetRegistry.isModelAsset(e.assetId)) continue;
      const elev = this.terrain.hasElevation ? this.terrain.getHeightAt(e.x, e.y) - 0.12 : 0;
      manual.push({
        kind: this.mapTreeEntityKind(e.assetId),
        worldX: e.x,
        worldY: e.y,
        scale: 1.05,
        elevation: elev,
      });
    }
    return [...procedural, ...manual];
  }

  private buildBuildingPlacements(): BuildingPlacement[] {
    const placements: BuildingPlacement[] = [];
    for (const e of this.data.entities) {
      if (e.kind !== 'building') continue;
      if (AssetRegistry.isModelAsset(e.assetId)) continue;
      placements.push({
        asset: AssetRegistry.getBuildingAsset(e.assetId),
        worldX: e.x,
        worldY: e.y,
        elevation: this.terrain.hasElevation ? this.terrain.getHeightAt(e.x, e.y) - 0.15 : 0,
      });
    }
    return placements;
  }

  private buildWorldModelPlacements(): WorldModelPlacement[] {
    const placements: WorldModelPlacement[] = [];
    const isGuidedValley = this.valleyWorld !== null;
    for (const e of this.data.entities) {
      if (e.kind === 'enemy') continue;
      if (isGuidedValley && e.kind === 'tree') continue;
      if (!AssetRegistry.isModelAsset(e.assetId)) continue;

      let elevation = 0;
      if (this.terrain.hasElevation) {
        const h = this.terrain.getHeightAt(e.x, e.y);
        if (e.kind === 'npc') {
          elevation = Math.max(-0.48, h);
        } else if (
          e.assetId === 'village_dock' ||
          e.assetId === 'stone_bridge' ||
          e.assetId === 'fishing_boat'
        ) {
          elevation = Math.max(0.0, h) - 0.15;
        } else {
          elevation = h - 0.15;
        }
      }

      placements.push({
        id: e.id,
        kind: e.kind,
        assetId: e.assetId,
        purified: e.purified ?? false,
        x: e.x,
        y: e.y,
        elevation,
        radius: e.radius ?? AssetRegistry.getModelRadius(e.assetId),
        rotation: e.rotation,
        colliders:
          e.radius === undefined
            ? (AssetRegistry.getModelColliders(e.assetId) ?? undefined)
            : undefined,
      });
    }
    return placements;
  }
}
