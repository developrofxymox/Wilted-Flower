import * as THREE from 'three';
import type { FrameContext, IRenderLayer } from '../core/types';
import type { TerrainGrid } from '../core/TerrainGrid';
import { AssetRegistry } from '../data/AssetRegistry';
import type { ColliderSpec, EntityKind } from '../data/levelTypes';
import type {
  DungeonLayout,
  DungeonTorchSocket,
  GeneratedLevel1World,
} from '../world/ProceduralWorldGen';
import { setLightShrinePurified as applyShrinePurified } from './Progression';
import { disposeModelTree, setCastShadow, setReceiveShadow } from './modelUtils';
import { applyV2SurfacePatch, type ProceduralNormalKind } from './ProceduralNormals';
import {
  buildLevel1ProceduralStructures,
  DUNGEON_CHAMBER,
  type OutdoorTorchSocket,
  type ProceduralStructuresOptions,
  type ProceduralWorldBuildResult,
} from './RuinsAndRocks';

/** Fixed reusable pool of warm/toxic point lights shared by the whole world. */
const POOL_SIZE = 6;
/** Fixed reusable pool of up to 4 golden flickering dungeon torch lights (`castShadow = false`). */
const DUNGEON_TORCH_POOL_SIZE = 4;
const DUNGEON_TORCH_COLOR = 0xffbc66;
const DUNGEON_TORCH_BASE_INTENSITY = 38.0;
const DUNGEON_TORCH_DISTANCE = 26;
const DUNGEON_TORCH_DECAY = 1.2;
/** Rebind the 4 pooled dungeon torch PointLights only when the player moves > 1.5 units. */
const DUNGEON_TORCH_REBIND_DIST_SQ = 1.5 * 1.5;
/** Maximum emissive light points sampled per placed model. */
const MAX_SOURCES_PER_ENTRY = 6;

/** A single placed 3D model ready for the world layer. */
export interface WorldModelPlacement {
  id: string;
  kind: EntityKind;
  assetId: string;
  purified: boolean;
  x: number;
  y: number;
  /** Seated vertical world elevation (defaults to 0 on flat terrains). */
  elevation?: number;
  radius: number;
  /** Y-axis rotation in radians (custom PNG assets; 0 for native models). */
  rotation?: number;
  colliders?: ColliderSpec[];
}

/** A world-space emissive light point sampled from a model's glowing parts. */
interface LightSource {
  x: number;
  y: number;
  /** Height above the ground plane. */
  h: number;
  color: THREE.Color;
  intensity: number;
  distance: number;
}

interface WorldModelEntry {
  placement: WorldModelPlacement;
  model: THREE.Group;
  sources: LightSource[];
  absorbed: boolean;
}

/**
 * Instantiates real 3D `THREE.Group` models (buildings, NPCs, poison nodes and
 * light shrines, plus curated hero props) directly in the world scene at
 * `(x, 0, -y)`. Instead of spawning a light per emissive part, a fixed pool of
 * 6 `THREE.PointLight`s is reassigned each frame to the 6 closest active light
 * sources to the player, so the lighting budget never scales with the map.
 */
export class WorldModelsLayer implements IRenderLayer {
  public readonly object3D = new THREE.Group();

  private entries: WorldModelEntry[] = [];
  private readonly npcModelsCache: THREE.Object3D[] = [];
  private proceduralBuild: ProceduralWorldBuildResult | null = null;
  private dungeonAccents: THREE.Group | null = null;
  private outdoorTorchGroup: THREE.Group | null = null;
  private loreCrystalMesh: THREE.Mesh | null = null;
  private boonFlameMesh: THREE.Mesh | null = null;
  private exitSigilMesh: THREE.Mesh | null = null;
  private roadsideShrineAccent: THREE.Mesh | null = null;
  private readonly puzzleRuneMeshes: THREE.Mesh[] = [];
  private readonly dungeonFlameMeshes: THREE.Mesh[] = [];
  private readonly outdoorFlameMeshes: THREE.Mesh[] = [];
  private dungeonTorchSockets: readonly DungeonTorchSocket[] = [];
  private outdoorTorchSources: LightSource[] = [];
  private extraOutdoorSources: readonly LightSource[] = [];
  private dungeonTorchesActive = false;
  private activeDungeonTorchCount = 0;
  private boonClaimedVisual = false;
  private highlightId: string | null = null;
  private structureTintHex: string | null = null;
  private rockTintHex: string | null = null;
  private dungeonTorchHex: string | null = null;

  private readonly lightScene: THREE.Scene | null;
  private readonly pool: THREE.PointLight[] = [];
  private readonly dungeonTorchPool: THREE.PointLight[] = [];
  private readonly nearestTorchIndices = new Int32Array(DUNGEON_TORCH_POOL_SIZE);
  private readonly nearestTorchDistSq = new Float64Array(DUNGEON_TORCH_POOL_SIZE);
  private lastTorchPoolX = Number.POSITIVE_INFINITY;
  private lastTorchPoolY = Number.POSITIVE_INFINITY;
  private torchPoolDirty = true;
  private readonly poolIntensity: number[] = [];
  private readonly poolOwners: Array<LightSource | null> = [];
  // Pre-allocated top-POOL_SIZE light selection buffers (zero per-frame allocations).
  private readonly topSources: Array<LightSource | null> = Array.from({ length: POOL_SIZE }, () => null);
  private readonly topFactors = new Float64Array(POOL_SIZE);
  private readonly topDistSq = new Float64Array(POOL_SIZE);
  private readonly topClaimed = new Uint8Array(POOL_SIZE);

  constructor(
    placements: WorldModelPlacement[],
    proceduralWorld: GeneratedLevel1World | null = null,
    terrain: TerrainGrid | null = null,
    proceduralOptions?: ProceduralStructuresOptions,
    lightScene: THREE.Scene | null = null,
  ) {
    this.lightScene = lightScene;
    this.object3D.userData.isWorldReflection = true;

    for (let i = 0; i < POOL_SIZE; i++) {
      const light = new THREE.PointLight(0xff9900, 0, 5.5, 2);
      // Always visible so the WebGL point-light count (and therefore the shader
      // program) stays constant; unused slots simply fade to intensity 0.
      light.visible = true;
      light.castShadow = false;
      this.pool.push(light);
      this.poolIntensity.push(0);
      this.poolOwners.push(null);
      this.object3D.add(light);
    }

    // Reusable pool of 4 golden dungeon torch PointLights (castShadow = false, zero allocs on level switch).
    // Attached directly to the main Three.js scene when provided so AsciiPostProcess keeps them active
    // across BOTH the worldRT pass (crypt walls/floors) and the charRT pass (player & enemies).
    const torchParent = this.lightScene ?? this.object3D;
    for (let i = 0; i < DUNGEON_TORCH_POOL_SIZE; i++) {
      const torch = new THREE.PointLight(
        DUNGEON_TORCH_COLOR,
        0,
        DUNGEON_TORCH_DISTANCE,
        DUNGEON_TORCH_DECAY,
      );
      torch.visible = true;
      torch.castShadow = false;
      this.dungeonTorchPool.push(torch);
      torchParent.add(torch);
    }

    this.rebuild(placements, proceduralWorld, terrain, proceduralOptions);
  }

  /** Rebuild every placed model + optional procedural ruins, stones & batched off-map dungeon chamber. */
  public rebuild(
    placements: WorldModelPlacement[],
    proceduralWorld: GeneratedLevel1World | null = null,
    terrain: TerrainGrid | null = null,
    proceduralOptions?: ProceduralStructuresOptions,
  ): void {
    this.disposeEntries();
    this.disposeProcedural();
    this.disposeDungeonAccents();
    this.object3D.clear();
    this.entries = [];
    this.highlightId = null;

    // Re-add the light pools (cleared above) and reset slot ownership with zero allocations.
    for (let i = 0; i < this.pool.length; i++) {
      this.poolOwners[i] = null;
      this.poolIntensity[i] = 0;
      this.pool[i].intensity = 0;
      this.object3D.add(this.pool[i]);
    }
    this.dungeonTorchesActive = false;
    this.activeDungeonTorchCount = 0;
    this.torchPoolDirty = true;
    this.lastTorchPoolX = Number.POSITIVE_INFINITY;
    this.lastTorchPoolY = Number.POSITIVE_INFINITY;
    for (let i = 0; i < this.dungeonTorchPool.length; i++) {
      const torch = this.dungeonTorchPool[i];
      torch.intensity = 0;
      torch.position.set(DUNGEON_CHAMBER.centerX, 2.6, -DUNGEON_CHAMBER.centerZ);
      this.nearestTorchIndices[i] = -1;
      if (!this.lightScene) {
        this.object3D.add(torch);
      }
    }

    this.npcModelsCache.length = 0;
    for (const placement of placements) {
      const entry = this.buildEntry(placement);
      this.entries.push(entry);
      this.object3D.add(entry.model);
      if (placement.kind === 'npc') {
        this.npcModelsCache.push(entry.model);
      }
    }

    const shouldBuildProcedural =
      terrain !== null &&
      (proceduralWorld !== null ||
        proceduralOptions?.includeOffMapChamber === true ||
        Boolean(proceduralOptions?.extraDungeonEntrance) ||
        Boolean(proceduralOptions?.standaloneBossArena) ||
        Boolean(proceduralOptions?.roadsideShrine));

    if (shouldBuildProcedural && terrain) {
      this.proceduralBuild = buildLevel1ProceduralStructures(
        proceduralWorld,
        terrain,
        proceduralOptions,
      );
      this.object3D.add(this.proceduralBuild.root);
      if (this.proceduralBuild.outdoorTorchSockets.length > 0) {
        this.buildOutdoorTorches(this.proceduralBuild.outdoorTorchSockets);
      }
    }

    if (proceduralOptions?.includeOffMapChamber) {
      this.buildDungeonAccents(proceduralOptions.dungeonLayout ?? null);
    }

    if (proceduralOptions?.roadsideShrine) {
      this.buildRoadsideShrineAccent(
        proceduralOptions.roadsideShrine.x,
        proceduralOptions.roadsideShrine.z,
      );
    }

    if (this.structureTintHex || this.rockTintHex) this.applyStructureTint();
    if (this.dungeonTorchHex) this.applyDungeonTorchColor();
  }

  /** Toggle off-map dungeon emissive cues & pooled golden torch lights (enabled only while inDungeon). */
  public setDungeonAccentsVisible(
    visible: boolean,
    boonClaimed: boolean,
    playerX?: number,
    playerY?: number,
  ): void {
    this.boonClaimedVisual = boonClaimed;
    this.dungeonTorchesActive = visible;
    if (visible) {
      // Force immediate nearest-4 torch sync without waiting for player movement > 1.5u.
      this.lastTorchPoolX = Number.POSITIVE_INFINITY;
      this.lastTorchPoolY = Number.POSITIVE_INFINITY;
      this.torchPoolDirty = true;
      if (
        playerX !== undefined &&
        playerY !== undefined &&
        this.dungeonTorchSockets.length > 0
      ) {
        this.rebindNearestDungeonTorches(playerX, playerY);
      }
    }
    if (this.dungeonAccents) {
      this.dungeonAccents.visible = visible;
    }
    if (this.outdoorTorchGroup) {
      this.outdoorTorchGroup.visible = !visible;
    }
    if (this.roadsideShrineAccent) {
      this.roadsideShrineAccent.visible = !visible;
    }
    if (this.boonFlameMesh) {
      this.boonFlameMesh.visible = visible && !boonClaimed;
    }
    for (let i = 0; i < this.dungeonTorchPool.length; i++) {
      this.dungeonTorchPool[i].intensity =
        visible && i < this.activeDungeonTorchCount ? DUNGEON_TORCH_BASE_INTENSITY : 0;
    }
  }

  /** Update claimed state of the Boon Altar flame immediately on pickup. */
  public setDungeonBoonClaimed(claimed: boolean): void {
    this.boonClaimedVisual = claimed;
    if (this.boonFlameMesh) {
      this.boonFlameMesh.visible = (this.dungeonAccents?.visible ?? false) && !claimed;
    }
  }

  /** Colliders for every placed entity + intact ruin walls, towers, standing pillars, and large rocks. */
  public getColliders(): Array<{ x: number; y: number; radius: number }> {
    const colliders: Array<{ x: number; y: number; radius: number }> = [];
    for (const entry of this.entries) {
      const p = entry.placement;
      if (p.colliders && p.colliders.length > 0) {
        for (const c of p.colliders) {
          colliders.push({ x: p.x + c.offsetX, y: p.y + c.offsetY, radius: c.radius });
        }
      } else if (p.radius > 0) {
        colliders.push({ x: p.x, y: p.y, radius: p.radius });
      }
    }
    if (this.proceduralBuild) {
      for (const c of this.proceduralBuild.colliders) {
        colliders.push(c);
      }
    }
    return colliders;
  }

  /** Fine-grained solid-piece grass exclusions (walls, towers, rubble mounds; open courtyards stay grassy). */
  public getProceduralGrassExclusions(): Array<{ x: number; y: number; radius: number }> {
    return this.proceduralBuild?.grassExclusions ?? [];
  }

  /** Shadow dark-spots under procedural ruin walls, towers, outcrops, and standing pillars. */
  public getProceduralGrassDarkSpots(): Array<{ x: number; y: number; radius: number; strength: number }> {
    return this.proceduralBuild?.grassDarkSpots ?? [];
  }

  /** Swap a shrine between dormant cold stone and purified warm gold. */
  public setLightShrinePurified(id: string, purified: boolean): void {
    const entry = this.entries.find((e) => e.placement.id === id);
    if (!entry || entry.placement.purified === purified) return;

    entry.placement.purified = purified;
    applyShrinePurified(entry.model, purified);
    // Re-sample the emissive points so the pooled light picks up the warm-gold
    // purified glow instead of the dormant cold-stone colour.
    entry.sources = collectEmissiveSources(entry.model, MAX_SOURCES_PER_ENTRY);
  }

  /** Dim + desaturate a poison node so it clearly reads as spent/absorbed. */
  public setPoisonNodeAbsorbed(id: string, absorbed: boolean): void {
    const entry = this.entries.find((e) => e.placement.id === id);
    if (!entry) return;
    entry.absorbed = absorbed;

    entry.model.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return;
      const mat = node.material;
      if (mat instanceof THREE.MeshStandardMaterial && node.userData.isEmissive) {
        mat.emissiveIntensity = absorbed ? 0.15 : 1.5;
      }
    });
  }

  /** Brighten the glow of the nearest in-range interactable (or clear it). */
  public setInteractableHighlight(entityId: string | null): void {
    this.highlightId = entityId;
  }

  /** NPC model roots (cached, zero per-frame allocations). */
  public getNpcModels(): readonly THREE.Object3D[] {
    return this.npcModelsCache;
  }

  /**
   * Palette Structure channel: multiply each non-emissive structural albedo by a
   * tint, always re-derived from the cached original so live edits never stack.
   * Emissive windows / lanterns / shrine glows and the pooled PointLights are
   * never touched.
   */
  public setStructureTint(hex: string): void {
    this.structureTintHex = hex;
    this.applyStructureTint();
  }

  /** Palette Rock / Cliff channel: tint sculpted rock outcrops, boulders & rubble live. */
  public setRockTint(hex: string): void {
    this.rockTintHex = hex;
    this.applyStructureTint();
  }

  /** Register external pre-allocated outdoor light sources (e.g. Level 1 Moon-Lanterns) into the existing 6-slot light pool. */
  public setExtraOutdoorLightSources(sources: readonly LightSource[]): void {
    this.extraOutdoorSources = sources;
  }

  /** Palette Dungeon Torch channel: tint pooled dungeon & archway torch lights + flame cores live. */
  public setDungeonTorchColor(hex: string): void {
    this.dungeonTorchHex = hex;
    this.applyDungeonTorchColor();
  }

  public update(ctx: FrameContext): void {
    const px = ctx.playerPos.x;
    const py = ctx.playerPos.y;
    const dt = ctx.dt > 0 ? ctx.dt : 1 / 60;

    // Zero-allocation insertion of the closest POOL_SIZE emissive light sources.
    let topCount = 0;
    const topSources = this.topSources;
    const topFactors = this.topFactors;
    const topDistSq = this.topDistSq;

    for (let eIdx = 0; eIdx < this.entries.length; eIdx++) {
      const entry = this.entries[eIdx];
      const sources = entry.sources;
      if (sources.length === 0) continue;

      const p = entry.placement;
      let factor = 1;
      if (p.kind === 'node' && !entry.absorbed) {
        factor *= 0.8 + 0.2 * Math.sin(ctx.elapsed * 2.5 + p.x * 1.1);
      } else if (p.kind === 'shrine' && p.purified) {
        factor *= 0.92 + 0.08 * Math.sin(ctx.elapsed * 2.2);
      } else if (p.kind === 'npc') {
        factor *= 0.94 + 0.06 * Math.sin(ctx.elapsed * 3.1 + p.y * 0.7);
      }
      if (this.highlightId === p.id) factor *= 1.6;

      for (let sIdx = 0; sIdx < sources.length; sIdx++) {
        const source = sources[sIdx];
        const dx = source.x - px;
        const dy = source.y - py;
        const dSq = dx * dx + dy * dy;

        if (topCount < POOL_SIZE) {
          let pos = topCount;
          while (pos > 0 && dSq < topDistSq[pos - 1]) {
            topSources[pos] = topSources[pos - 1];
            topFactors[pos] = topFactors[pos - 1];
            topDistSq[pos] = topDistSq[pos - 1];
            pos--;
          }
          topSources[pos] = source;
          topFactors[pos] = factor;
          topDistSq[pos] = dSq;
          topCount++;
        } else if (dSq < topDistSq[POOL_SIZE - 1]) {
          let pos = POOL_SIZE - 1;
          while (pos > 0 && dSq < topDistSq[pos - 1]) {
            topSources[pos] = topSources[pos - 1];
            topFactors[pos] = topFactors[pos - 1];
            topDistSq[pos] = topDistSq[pos - 1];
            pos--;
          }
          topSources[pos] = source;
          topFactors[pos] = factor;
          topDistSq[pos] = dSq;
        }
      }
    }

    // Include outdoor dungeon-entrance torch sconces in the existing outdoor light pool (zero extra lights).
    if (!this.dungeonTorchesActive && this.outdoorTorchSources.length > 0) {
      for (let sIdx = 0; sIdx < this.outdoorTorchSources.length; sIdx++) {
        const source = this.outdoorTorchSources[sIdx];
        const flicker = Math.sin(ctx.elapsed * 7.3 + (sIdx + 4)) * 0.14 + Math.sin(ctx.elapsed * 13.1) * 0.07;
        const factor = 1.0 + flicker;
        const dx = source.x - px;
        const dy = source.y - py;
        const dSq = dx * dx + dy * dy;

        if (topCount < POOL_SIZE) {
          let pos = topCount;
          while (pos > 0 && dSq < topDistSq[pos - 1]) {
            topSources[pos] = topSources[pos - 1];
            topFactors[pos] = topFactors[pos - 1];
            topDistSq[pos] = topDistSq[pos - 1];
            pos--;
          }
          topSources[pos] = source;
          topFactors[pos] = factor;
          topDistSq[pos] = dSq;
          topCount++;
        } else if (dSq < topDistSq[POOL_SIZE - 1]) {
          let pos = POOL_SIZE - 1;
          while (pos > 0 && dSq < topDistSq[pos - 1]) {
            topSources[pos] = topSources[pos - 1];
            topFactors[pos] = topFactors[pos - 1];
            topDistSq[pos] = topDistSq[pos - 1];
            pos--;
          }
          topSources[pos] = source;
          topFactors[pos] = factor;
          topDistSq[pos] = dSq;
        }
      }
    }

    // Include ignited outdoor puzzle lights (e.g. Level 1 Moon-Lanterns) in the same 6-slot pool (zero extra lights).
    if (!this.dungeonTorchesActive && this.extraOutdoorSources.length > 0) {
      for (let sIdx = 0; sIdx < this.extraOutdoorSources.length; sIdx++) {
        const source = this.extraOutdoorSources[sIdx];
        if (source.intensity <= 0.01) continue;
        const dx = source.x - px;
        const dy = source.y - py;
        const dSq = dx * dx + dy * dy;

        if (topCount < POOL_SIZE) {
          let pos = topCount;
          while (pos > 0 && dSq < topDistSq[pos - 1]) {
            topSources[pos] = topSources[pos - 1];
            topFactors[pos] = topFactors[pos - 1];
            topDistSq[pos] = topDistSq[pos - 1];
            pos--;
          }
          topSources[pos] = source;
          topFactors[pos] = 1.0;
          topDistSq[pos] = dSq;
          topCount++;
        } else if (dSq < topDistSq[POOL_SIZE - 1]) {
          let pos = POOL_SIZE - 1;
          while (pos > 0 && dSq < topDistSq[pos - 1]) {
            topSources[pos] = topSources[pos - 1];
            topFactors[pos] = topFactors[pos - 1];
            topDistSq[pos] = topDistSq[pos - 1];
            pos--;
          }
          topSources[pos] = source;
          topFactors[pos] = 1.0;
          topDistSq[pos] = dSq;
        }
      }
    }

    // Keep persistent slot assignments for sources that remain in the active set.
    const topClaimed = this.topClaimed;
    for (let i = 0; i < POOL_SIZE; i++) topClaimed[i] = 0;

    for (let i = 0; i < POOL_SIZE; i++) {
      const owner = this.poolOwners[i];
      if (!owner) continue;
      let matchIdx = -1;
      for (let t = 0; t < topCount; t++) {
        if (topSources[t] === owner) {
          matchIdx = t;
          break;
        }
      }
      if (matchIdx >= 0) {
        topClaimed[matchIdx] = 1;
      } else {
        this.poolOwners[i] = null;
      }
    }

    let nextUnclaimed = 0;
    const fadeK = 1 - Math.exp(-8 * dt);

    for (let i = 0; i < POOL_SIZE; i++) {
      const light = this.pool[i];
      let owner = this.poolOwners[i];
      let topIdx = -1;

      if (owner) {
        for (let t = 0; t < topCount; t++) {
          if (topSources[t] === owner) {
            topIdx = t;
            break;
          }
        }
      } else {
        while (nextUnclaimed < topCount && topClaimed[nextUnclaimed] === 1) {
          nextUnclaimed++;
        }
        if (nextUnclaimed < topCount) {
          topIdx = nextUnclaimed;
          topClaimed[topIdx] = 1;
          owner = topSources[topIdx];
          this.poolOwners[i] = owner;
          this.poolIntensity[i] = 0;
          if (owner) {
            light.color.copy(owner.color);
            light.distance = owner.distance;
            light.position.set(owner.x, owner.h, -owner.y);
          }
        }
      }

      const target = topIdx >= 0 && owner ? owner.intensity * topFactors[topIdx] : 0;
      this.poolIntensity[i] += (target - this.poolIntensity[i]) * fadeK;

      if (topIdx >= 0 && owner) {
        light.color.copy(owner.color);
        light.distance = owner.distance;
        light.position.set(owner.x, owner.h, -owner.y);
      }

      light.intensity = this.poolIntensity[i];
    }

    // Gentle wind sway for models exposing a `swayGroup` (the great tree).
    for (let i = 0; i < this.entries.length; i++) {
      const entry = this.entries[i];
      const sway = entry.model.userData.swayGroup as THREE.Group | undefined;
      if (!sway) continue;
      const amp = (entry.model.userData.swayAmp as number | undefined) ?? 0.03;
      const speed = (entry.model.userData.swaySpeed as number | undefined) ?? 0.7;
      sway.rotation.z = Math.sin(ctx.elapsed * speed) * amp;
      sway.rotation.x = Math.cos(ctx.elapsed * speed * 0.8) * amp * 0.5;
    }

    // Gentle hover/rotation + golden flickering dungeon torch lights & flame cores (zero allocs).
    const t = ctx.elapsed;
    if (this.dungeonAccents && this.dungeonAccents.visible) {
      if (this.loreCrystalMesh) {
        this.loreCrystalMesh.position.y = 2.65 + Math.sin(t * 2.4) * 0.12;
        this.loreCrystalMesh.rotation.y = t * 0.85;
      }
      if (this.boonFlameMesh && !this.boonClaimedVisual) {
        this.boonFlameMesh.position.y = 1.92 + Math.sin(t * 3.1 + 1.1) * 0.10;
        this.boonFlameMesh.rotation.y = -t * 1.15;
      }
      if (this.exitSigilMesh) {
        this.exitSigilMesh.rotation.z = t * 0.45;
      }
      for (let i = 0; i < this.puzzleRuneMeshes.length; i++) {
        const rune = this.puzzleRuneMeshes[i];
        rune.position.y = 1.94 + Math.sin(t * 1.8 + i * 2.09) * 0.05;
        rune.rotation.y = t * 0.55 + i * 1.05;
      }
    }

    if (this.roadsideShrineAccent && this.roadsideShrineAccent.visible) {
      this.roadsideShrineAccent.position.y = 2.95 + Math.sin(t * 2.1) * 0.10;
      this.roadsideShrineAccent.rotation.y = t * 0.72;
    }

    // Dynamic nearest-4 torch pooling (recomputed only when player moves > 1.5u, zero allocs).
    if (this.dungeonTorchesActive && this.dungeonTorchSockets.length > 0) {
      const dxMove = px - this.lastTorchPoolX;
      const dyMove = py - this.lastTorchPoolY;
      const movedSq = dxMove * dxMove + dyMove * dyMove;
      if (this.torchPoolDirty || !(movedSq <= DUNGEON_TORCH_REBIND_DIST_SQ)) {
        this.rebindNearestDungeonTorches(px, py);
      }

      // Flicker ALL room torch flame core meshes so every sconce glows visibly across the crypt.
      for (let i = 0; i < this.dungeonFlameMeshes.length; i++) {
        const flicker = Math.sin(t * 7.3 + i) * 0.14 + Math.sin(t * 13.1) * 0.07;
        applyFlameCoreFlicker(this.dungeonFlameMeshes[i], flicker);
      }

      // Update the 4 pooled golden PointLights with the flicker phase of their bound sconces.
      for (let i = 0; i < this.dungeonTorchPool.length; i++) {
        const torchLight = this.dungeonTorchPool[i];
        if (i < this.activeDungeonTorchCount) {
          const sockIdx = this.nearestTorchIndices[i];
          const phaseIdx = sockIdx >= 0 ? sockIdx : i;
          const flicker = Math.sin(t * 7.3 + phaseIdx) * 0.14 + Math.sin(t * 13.1) * 0.07;
          torchLight.intensity = DUNGEON_TORCH_BASE_INTENSITY * (1.0 + flicker);
        } else {
          torchLight.intensity = 0;
        }
      }
    } else {
      for (let i = 0; i < this.dungeonTorchPool.length; i++) {
        this.dungeonTorchPool[i].intensity = 0;
      }
    }

    // Outdoor dungeon-entrance archway flame cores (only while outdoors).
    if (!this.dungeonTorchesActive && this.outdoorFlameMeshes.length > 0) {
      for (let i = 0; i < this.outdoorFlameMeshes.length; i++) {
        const flicker = Math.sin(t * 7.3 + (i + 4)) * 0.14 + Math.sin(t * 13.1) * 0.07;
        applyFlameCoreFlicker(this.outdoorFlameMeshes[i], flicker);
      }
    }
  }

  public dispose(): void {
    this.disposeEntries();
    this.disposeProcedural();
    this.disposeDungeonAccents();
    for (const light of this.pool) light.dispose();
    for (const light of this.dungeonTorchPool) {
      light.removeFromParent();
      light.dispose();
    }
    this.object3D.clear();
  }

  // --- Internal -------------------------------------------------------------

  private buildEntry(placement: WorldModelPlacement): WorldModelEntry {
    const model = AssetRegistry.getModel(placement.assetId, placement.purified);
    model.position.set(placement.x, placement.elevation ?? 0, -placement.y);
    model.rotation.y = placement.rotation ?? 0;
    setCastShadow(model, true);
    setReceiveShadow(model, true);
    liftWorldModelMaterials(model, placement.kind, placement.assetId);
    cacheStructuralBaseColors(model);

    return {
      placement,
      model,
      sources: collectEmissiveSources(model, MAX_SOURCES_PER_ENTRY),
      absorbed: false,
    };
  }

  private applyStructureTint(): void {
    if (!this.structureTintHex && !this.rockTintHex) return;
    const structureTint = this.structureTintHex ? new THREE.Color(this.structureTintHex) : new THREE.Color(0xffffff);
    const rockTint = this.rockTintHex ? new THREE.Color(this.rockTintHex) : structureTint;
    const applyOnRoot = (root: THREE.Object3D, isBoulderEntry = false): void => {
      root.traverse((node) => {
        if (!(node instanceof THREE.Mesh)) return;
        const mat = node.material;
        if (!(mat instanceof THREE.MeshStandardMaterial)) return;
        if (isStructuralEmissive(mat, node)) return;
        const base = mat.userData.baseColor as THREE.Color | undefined;
        if (!base) return;
        const isRock = isBoulderEntry || mat.userData.isRockMaterial === true;
        mat.color.copy(base).multiply(isRock ? rockTint : structureTint);
      });
    };
    for (const entry of this.entries) {
      applyOnRoot(entry.model, entry.placement.kind === 'boulder');
    }
    if (this.proceduralBuild) {
      applyOnRoot(this.proceduralBuild.root, false);
    }
  }

  private applyDungeonTorchColor(): void {
    if (!this.dungeonTorchHex) return;
    const col = new THREE.Color(this.dungeonTorchHex);
    for (let i = 0; i < this.dungeonTorchPool.length; i++) {
      this.dungeonTorchPool[i].color.copy(col);
    }
    for (let i = 0; i < this.outdoorTorchSources.length; i++) {
      this.outdoorTorchSources[i].color.copy(col);
    }
    const tintFlame = (mesh: THREE.Mesh): void => {
      const mat = mesh.material;
      if (mat instanceof THREE.MeshStandardMaterial) {
        mat.color.copy(col);
        mat.emissive.copy(col);
      } else if (mat instanceof THREE.MeshBasicMaterial) {
        mat.color.copy(col);
      }
    };
    for (let i = 0; i < this.dungeonFlameMeshes.length; i++) {
      tintFlame(this.dungeonFlameMeshes[i]);
    }
    for (let i = 0; i < this.outdoorFlameMeshes.length; i++) {
      tintFlame(this.outdoorFlameMeshes[i]);
    }
  }

  private disposeEntries(): void {
    for (const entry of this.entries) {
      disposeModelTree(entry.model);
    }
    this.entries = [];
  }

  private disposeProcedural(): void {
    if (this.proceduralBuild) {
      this.proceduralBuild.dispose();
      this.proceduralBuild = null;
    }
  }

  private buildOutdoorTorches(sockets: readonly OutdoorTorchSocket[]): void {
    const group = new THREE.Group();
    group.name = 'outdoor_dungeon_torches';
    group.visible = !this.dungeonTorchesActive;
    const warmColor = new THREE.Color(DUNGEON_TORCH_COLOR);

    for (let i = 0; i < sockets.length; i++) {
      const s = sockets[i];
      const flame = createTorchFlameCoreMesh(s.x, s.y, -s.z);
      group.add(flame);
      this.outdoorFlameMeshes.push(flame);
      this.outdoorTorchSources.push({
        x: s.x,
        y: s.z,
        h: s.y + 0.15,
        color: warmColor.clone(),
        intensity: 6.5,
        distance: 9.5,
      });
    }

    this.outdoorTorchGroup = group;
    this.object3D.add(group);
  }

  private buildDungeonAccents(layout: DungeonLayout | null): void {
    const group = new THREE.Group();
    group.name = 'dungeon_chamber_accents';
    group.visible = false;

    const loreX = layout ? layout.loreX : DUNGEON_CHAMBER.loreX;
    const loreZ = layout ? layout.loreZ : DUNGEON_CHAMBER.loreZ;
    const boonX = layout ? layout.boonX : DUNGEON_CHAMBER.boonX;
    const boonZ = layout ? layout.boonZ : DUNGEON_CHAMBER.boonZ;
    const exitArchX = layout ? layout.exitArchX : DUNGEON_CHAMBER.exitArchX;
    const exitArchZ = layout ? layout.exitArchZ : DUNGEON_CHAMBER.exitArchZ;

    // 1. Pale-silver/blue Lore Echo floating crystal above the waystone.
    const loreGeo = new THREE.OctahedronGeometry(0.24, 0);
    const loreMat = new THREE.MeshStandardMaterial({
      color: 0x9ec8f0,
      emissive: 0x7cb4e8,
      emissiveIntensity: 1.8,
      roughness: 0.25,
      flatShading: true,
    });
    const loreMesh = new THREE.Mesh(loreGeo, loreMat);
    loreMesh.position.set(loreX, 2.65, -loreZ);
    loreMesh.userData.isEmissive = true;
    group.add(loreMesh);
    this.loreCrystalMesh = loreMesh;

    // 2. Warm ivory-gold Boon Altar sigil flame above the central pedestal.
    const boonGeo = new THREE.OctahedronGeometry(0.30, 0);
    const boonMat = new THREE.MeshStandardMaterial({
      color: 0xffebb8,
      emissive: 0xffd072,
      emissiveIntensity: 2.2,
      roughness: 0.2,
      flatShading: true,
    });
    const boonMesh = new THREE.Mesh(boonGeo, boonMat);
    boonMesh.position.set(boonX, 1.92, -boonZ);
    boonMesh.userData.isEmissive = true;
    group.add(boonMesh);
    this.boonFlameMesh = boonMesh;

    // 3. Subtle ground threshold rune at the south exit archway.
    const exitGeo = new THREE.RingGeometry(0.72, 0.96, 16);
    const exitMat = new THREE.MeshBasicMaterial({
      color: 0xc8dcf0,
      transparent: true,
      opacity: 0.65,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });
    const exitMesh = new THREE.Mesh(exitGeo, exitMat);
    exitMesh.rotation.x = -Math.PI / 2;
    exitMesh.position.set(exitArchX, 0.06, -(exitArchZ + 0.9));
    exitMesh.userData.isEmissive = true;
    exitMesh.userData.skipDepthPrepass = true;
    group.add(exitMesh);
    this.exitSigilMesh = exitMesh;

    // 4. Room 4 Sealed Puzzle Chamber — 3 tiny dormant rune glints above the seal pedestal.
    const puzzleX = layout ? layout.puzzlePedestalPos.x : DUNGEON_CHAMBER.puzzleX;
    const puzzleZ = layout ? layout.puzzlePedestalPos.z : DUNGEON_CHAMBER.puzzleZ;
    const runeGeo = new THREE.OctahedronGeometry(0.11, 0);
    const runeMat = new THREE.MeshStandardMaterial({
      color: 0x8ea9c4,
      emissive: 0x5c7c9e,
      emissiveIntensity: 1.05,
      roughness: 0.35,
      flatShading: true,
    });
    for (let r = 0; r < 3; r++) {
      const a = (r * Math.PI * 2) / 3 + Math.PI * 0.5;
      const rx = puzzleX + Math.cos(a) * 0.44;
      const rz = puzzleZ + Math.sin(a) * 0.44;
      const runeMesh = new THREE.Mesh(runeGeo, runeMat);
      runeMesh.position.set(rx, 1.94, -rz);
      runeMesh.userData.isEmissive = true;
      group.add(runeMesh);
      this.puzzleRuneMeshes.push(runeMesh);
    }

    // 5. Build flickering flame core meshes for ALL dungeon sconces (8-12 across rooms)
    //    and seed the reusable 4-light pool (dynamically bound to nearest 4 torches).
    const torches: readonly DungeonTorchSocket[] = layout?.torches ?? [];
    this.dungeonTorchSockets = torches;
    const activeCount = Math.min(DUNGEON_TORCH_POOL_SIZE, torches.length);
    this.activeDungeonTorchCount = activeCount;
    for (let i = 0; i < torches.length; i++) {
      const ts = torches[i];
      const flame = createTorchFlameCoreMesh(ts.x, ts.y, -ts.z);
      group.add(flame);
      this.dungeonFlameMeshes.push(flame);
    }
    for (let i = 0; i < activeCount; i++) {
      const ts = torches[i];
      const light = this.dungeonTorchPool[i];
      light.position.set(ts.x, ts.y, -ts.z);
      light.intensity = 0;
      this.nearestTorchIndices[i] = i;
    }
    this.torchPoolDirty = true;
    this.lastTorchPoolX = Number.POSITIVE_INFINITY;
    this.lastTorchPoolY = Number.POSITIVE_INFINITY;

    this.dungeonAccents = group;
    this.object3D.add(group);
  }

  /** Zero-allocation top-4 nearest torch selection over all crypt sconces. */
  private rebindNearestDungeonTorches(px: number, py: number): void {
    const sockets = this.dungeonTorchSockets;
    const n = sockets.length;
    const k = Math.min(DUNGEON_TORCH_POOL_SIZE, n);
    const indices = this.nearestTorchIndices;
    const dists = this.nearestTorchDistSq;
    let found = 0;

    for (let i = 0; i < n; i++) {
      const s = sockets[i];
      const dx = s.x - px;
      const dz = s.z - py;
      const dSq = dx * dx + dz * dz;

      if (found < k) {
        let pos = found;
        while (pos > 0 && dSq < dists[pos - 1]) {
          dists[pos] = dists[pos - 1];
          indices[pos] = indices[pos - 1];
          pos--;
        }
        dists[pos] = dSq;
        indices[pos] = i;
        found++;
      } else if (dSq < dists[k - 1]) {
        let pos = k - 1;
        while (pos > 0 && dSq < dists[pos - 1]) {
          dists[pos] = dists[pos - 1];
          indices[pos] = indices[pos - 1];
          pos--;
        }
        dists[pos] = dSq;
        indices[pos] = i;
      }
    }

    this.activeDungeonTorchCount = found;
    for (let i = 0; i < found; i++) {
      const ts = sockets[indices[i]];
      this.dungeonTorchPool[i].position.set(ts.x, ts.y, -ts.z);
    }
    this.lastTorchPoolX = px;
    this.lastTorchPoolY = py;
    this.torchPoolDirty = false;
  }

  /** Subtle pale-amber floating glint above Level 3's weathered roadside Buried Shrine Waystone. */
  private buildRoadsideShrineAccent(wx: number, wz: number): void {
    const geo = new THREE.OctahedronGeometry(0.18, 0);
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffe4a8,
      emissive: 0xd9a85a,
      emissiveIntensity: 1.4,
      roughness: 0.28,
      flatShading: true,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(wx, 2.95, -wz);
    mesh.visible = !this.dungeonTorchesActive;
    mesh.userData.isEmissive = true;
    this.roadsideShrineAccent = mesh;
    this.object3D.add(mesh);
  }

  private disposeDungeonAccents(): void {
    if (this.dungeonAccents) {
      disposeModelTree(this.dungeonAccents);
      this.dungeonAccents = null;
      this.loreCrystalMesh = null;
      this.boonFlameMesh = null;
      this.exitSigilMesh = null;
    }
    if (this.outdoorTorchGroup) {
      disposeModelTree(this.outdoorTorchGroup);
      this.outdoorTorchGroup = null;
    }
    if (this.roadsideShrineAccent) {
      disposeModelTree(this.roadsideShrineAccent);
      this.roadsideShrineAccent = null;
    }
    this.puzzleRuneMeshes.length = 0;
    this.dungeonFlameMeshes.length = 0;
    this.outdoorFlameMeshes.length = 0;
    this.dungeonTorchSockets = [];
    this.outdoorTorchSources = [];
    this.activeDungeonTorchCount = 0;
    this.dungeonTorchesActive = false;
    this.torchPoolDirty = true;
    this.lastTorchPoolX = Number.POSITIVE_INFINITY;
    this.lastTorchPoolY = Number.POSITIVE_INFINITY;
  }
}

/**
 * Tiny warm golden flame core mesh sitting atop an iron torch sconce.
 * Color luma is clamped <= 1.05 so it glows warmly without triggering bloom fireflies.
 */
function createTorchFlameCoreMesh(worldX: number, worldY: number, worldZ: number): THREE.Mesh {
  const geo = new THREE.OctahedronGeometry(0.11, 0);
  const mat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(1.04, 0.72, 0.28),
    toneMapped: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(worldX, worldY, worldZ);
  mesh.scale.set(0.85, 1.45, 0.85);
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.userData.isEmissive = true;
  mesh.userData.skipDepthPrepass = true;
  return mesh;
}

/** Update a torch flame core's gentle scale + golden RGB flicker (clamped <= 1.05 luma, zero allocs). */
function applyFlameCoreFlicker(mesh: THREE.Mesh, flicker: number): void {
  const mul = 1.0 + flicker;
  const s = 0.94 + flicker * 0.55;
  mesh.scale.set(0.85 * s, 1.45 * (1.0 + flicker * 0.85), 0.85 * s);
  const mat = mesh.material as THREE.MeshBasicMaterial;
  let r = 1.04 * mul;
  let g = 0.72 * mul;
  let b = 0.28 * mul;
  const luma = 0.299 * r + 0.587 * g + 0.114 * b;
  if (luma > 1.05) {
    const scale = 1.05 / luma;
    r *= scale;
    g *= scale;
    b *= scale;
  }
  mat.color.setRGB(r, g, b);
}

/** World-space emissive light points sampled from a model's `userData.isEmissive` meshes. */
function collectEmissiveSources(model: THREE.Group, maxCount: number): LightSource[] {
  model.updateMatrixWorld(true);
  const world = new THREE.Vector3();
  const out: LightSource[] = [];

  model.traverse((node) => {
    if (out.length >= maxCount) return;
    if (!(node instanceof THREE.Mesh) || !node.userData.isEmissive) return;
    const mat = node.material;
    if (!(mat instanceof THREE.MeshStandardMaterial)) return;

    node.getWorldPosition(world);
    const color = mat.emissive.getHex() !== 0x000000 ? mat.emissive : mat.color;
    out.push({
      x: world.x,
      y: -world.z,
      h: world.y,
      color: color.clone(),
      intensity: 1.4,
      distance: 5.5,
    });
  });

  return out;
}

/**
 * Give world-model surfaces clean directional contrast. Non-emissive materials
 * get no flat ambient lift; instead only the already-bright stone / plaster /
 * roof-trim albedos are lifted moderately so moonlit roofs read silver-slate
 * while shaded walls and dark timber stay deep charcoal. Emissive cottage
 * windows and doorway lanterns are boosted to warm amber so they glow out of
 * the dark walls. Pitched roofs and tree canopies stop receiving shadows so
 * they cast crisp ground shadows without self-shadowing themselves black.
 */
const WOOD_ASSET_IDS = new Set<string>([
  'village_dock',
  'fishing_boat',
  'alley_barricade',
  'prop_drying_fish_rack',
  'prop_barrels_crates',
  'prop_corrupted_reeds',
  'great_sunset_tree',
]);

function chooseWorldNormalKind(kind: EntityKind, assetId: string): {
  normalKind: ProceduralNormalKind;
  normalScale: number;
} {
  if (kind === 'boulder') return { normalKind: 'rock', normalScale: 1.2 };
  if (kind === 'tree' || assetId === 'great_sunset_tree') {
    return { normalKind: 'bark', normalScale: 1.15 };
  }
  if (kind === 'npc') return { normalKind: 'armor', normalScale: 0.65 };
  if (WOOD_ASSET_IDS.has(assetId)) return { normalKind: 'bark', normalScale: 1.05 };
  return { normalKind: 'stone', normalScale: 1.15 };
}

function configureAntialiasedNormalMap(
  mat: THREE.MeshStandardMaterial | THREE.MeshPhongMaterial,
): void {
  const map = mat.normalMap;
  if (!map) return;
  let dirty = false;
  if (map.minFilter !== THREE.LinearMipmapLinearFilter) {
    map.minFilter = THREE.LinearMipmapLinearFilter;
    dirty = true;
  }
  if (map.magFilter !== THREE.LinearFilter) {
    map.magFilter = THREE.LinearFilter;
    dirty = true;
  }
  if (!map.generateMipmaps) {
    map.generateMipmaps = true;
    dirty = true;
  }
  if (map.anisotropy < 4) {
    map.anisotropy = 4;
    dirty = true;
  }
  if (dirty) map.needsUpdate = true;
}

export function applyWorldAssetTonalCompression(
  mat: THREE.MeshStandardMaterial | THREE.MeshPhongMaterial,
  lumaCap = 0.72,
): void {
  if (mat.userData.v2TonalPatched) return;
  mat.userData.v2TonalPatched = true;
  const prevCompile = mat.onBeforeCompile;
  const prevKey = mat.customProgramCacheKey;
  const capLiteral = lumaCap.toFixed(2);
  const floorCapLiteral = Math.min(lumaCap, 0.58).toFixed(2);
  mat.customProgramCacheKey = () => `${prevKey.call(mat)}|v22-asset-tonal-lod-v3-${capLiteral}`;
  mat.onBeforeCompile = (shader, renderer) => {
    prevCompile.call(mat, shader, renderer);

    // Ensure world-space position & normal varyings exist even if applyV2SurfacePatch was skipped.
    if (!shader.vertexShader.includes('vV22WorldPos')) {
      shader.vertexShader = shader.vertexShader.replace(
        '#include <common>',
        `#include <common>
        varying vec3 vV22WorldPos;
        varying vec3 vV22WorldNormal;`,
      );
      shader.vertexShader = shader.vertexShader.replace(
        '#include <beginnormal_vertex>',
        `#include <beginnormal_vertex>
        vec3 v22TonalNormLocal = objectNormal;
        #ifdef USE_INSTANCING
          v22TonalNormLocal = mat3( instanceMatrix ) * v22TonalNormLocal;
        #endif
        vV22WorldNormal = normalize( mat3( modelMatrix ) * v22TonalNormLocal );`,
      );
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec4 v22TonalInstPos = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          v22TonalInstPos = instanceMatrix * v22TonalInstPos;
        #endif
        vV22WorldPos = (modelMatrix * v22TonalInstPos).xyz;`,
      );
    }

    if (!shader.fragmentShader.includes('vV22WorldPos')) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <common>',
        `#include <common>
        varying vec3 vV22WorldPos;
        varying vec3 vV22WorldNormal;`,
      );
    }

    // Two-octave world-space stone weathering (pure cheap trig/hash value noise, zero texture lookups).
    if (!shader.fragmentShader.includes('v22StoneWeather')) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <common>',
        `#include <common>
        float v22StoneHash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
        }
        float v22StoneNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(v22StoneHash(i), v22StoneHash(i + vec2(1.0, 0.0)), f.x),
            mix(v22StoneHash(i + vec2(0.0, 1.0)), v22StoneHash(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }
        float v22StoneWeather(vec2 xz) {
          float o1 = v22StoneNoise(xz * 0.44 + vec2(3.7, -2.1));
          float o2 = v22StoneNoise(xz * 1.18 + vec2(-5.3, 8.9));
          return (o1 * 0.62 + o2 * 0.38) * 2.0 - 1.0;
        }`,
      );
    }

    // Modulate base albedo luminance by +/-16% (1.0x on upward-facing tops, 0.35x on vertical walls,
    // clamped safely <= 1.05 luma) so flat flagstones & pillar caps never look sterile or shudder.
    const weatherAlbedoSnippet = `
      {
        float v22WeatherUp = smoothstep(0.65, 0.90, normalize(vV22WorldNormal).y);
        float v22WeatherWeight = mix(0.35, 1.0, v22WeatherUp);
        vec2 v22WeatherCoord = vV22WorldPos.xz + vec2(vV22WorldPos.y * 0.22, -vV22WorldPos.y * 0.17) * (1.0 - v22WeatherUp);
        float v22WeatherN = v22StoneWeather(v22WeatherCoord);
        diffuseColor.rgb *= (1.0 + v22WeatherN * 0.16 * v22WeatherWeight);
        float v22AlbedoLuma = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
        if (v22AlbedoLuma > 1.05) {
          diffuseColor.rgb *= 1.05 / max(v22AlbedoLuma, 0.0001);
        }
      }
    `;
    if (shader.fragmentShader.includes('#include <alphamap_fragment>')) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <alphamap_fragment>',
        `${weatherAlbedoSnippet}\n#include <alphamap_fragment>`,
      );
    } else if (shader.fragmentShader.includes('#include <color_fragment>')) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>\n${weatherAlbedoSnippet}`,
      );
    }

    const tonalSnippet = `
      {
        vec3 assetCol = max(outgoingLight, vec3(0.0));
        // Lift minimum shadow/backside floor so dark asset surfaces never crush below ~0.16 tonemapped luma.
        vec3 baseTint = max(diffuseColor.rgb, vec3(0.14, 0.16, 0.18));
        vec3 shadowFloor = mix(vec3(0.0075, 0.0085, 0.0105), baseTint * 0.036, 0.45);
        assetCol = max(assetCol, shadowFloor);
        // Soft highlight shoulder + linear luma cap modulated gently by world-space stone wear
        // so even brightly sunlit horizontal slabs keep organic ASCII texture with zero shudder.
        assetCol = assetCol / (vec3(1.0) + assetCol * 0.55);
        float assetUpFace = smoothstep(0.75, 0.92, normalize(vV22WorldNormal).y);
        float capUpW = smoothstep(0.65, 0.90, normalize(vV22WorldNormal).y);
        float capWeatherN = v22StoneWeather(vV22WorldPos.xz + vec2(vV22WorldPos.y * 0.22, -vV22WorldPos.y * 0.17) * (1.0 - capUpW));
        float capWeatherMul = 1.0 + capWeatherN * 0.14 * mix(0.35, 1.0, capUpW);
        float effectiveCap = min(1.05, mix(${capLiteral}, ${floorCapLiteral}, assetUpFace) * capWeatherMul);
        float assetLuma = dot(assetCol, vec3(0.299, 0.587, 0.114));
        if (assetLuma > effectiveCap) {
          assetCol *= effectiveCap / max(assetLuma, 0.001);
        }
        outgoingLight = assetCol;
      }
    `;
    if (shader.fragmentShader.includes('#include <opaque_fragment>')) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `${tonalSnippet}\n#include <opaque_fragment>`,
      );
    } else {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <dithering_fragment>',
        `${tonalSnippet}\n#include <dithering_fragment>`,
      );
    }
  };
  mat.needsUpdate = true;
}

function liftWorldModelMaterials(model: THREE.Group, kind: EntityKind, assetId: string): void {
  const { normalKind, normalScale } = chooseWorldNormalKind(kind, assetId);
  const isNpc = kind === 'npc';

  model.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    const mat = node.material;
    const geo = node.geometry;

    // Tree canopies (hero pine / oak foliage; never translucent great_sunset_tree overhead branches).
    const isTranslucentCanopy =
      node.userData.skipDepthPrepass === true ||
      (mat instanceof THREE.Material && mat.transparent && mat.opacity < 0.85);
    const canopy =
      !isTranslucentCanopy &&
      (geo instanceof THREE.ConeGeometry || geo instanceof THREE.DodecahedronGeometry) &&
      node.position.y > 1.0 &&
      (kind === 'tree' && assetId !== 'tree_wilted');

    // Pitched roof planes on cottages, boathouses and dock awnings.
    const pitchedRoof =
      geo instanceof THREE.BoxGeometry &&
      (Math.abs(node.rotation.x) > 0.25 || Math.abs(node.rotation.z) > 0.25);
    if (canopy || pitchedRoof) node.receiveShadow = false;

    if (mat instanceof THREE.MeshStandardMaterial) {
      if (node.userData.isEmissive) {
        // Warm amber windows / lanterns glow unmistakably out of dark walls.
        if (kind === 'building') {
          mat.emissive.setHex(0xffaa22);
          mat.emissiveIntensity = 3.2;
        }
      } else if (!isStructuralEmissive(mat, node) && !isTranslucentCanopy) {
        // Lift only the bright stone / plaster / roof-trim albedos; leave the
        // dark walls, timber and roof slate in deep shadow.
        const hsl = { h: 0, s: 0, l: 0 };
        mat.color.getHSL(hsl);
        if (hsl.l > 0.4) {
          mat.color.offsetHSL(0, -0.05, 0.1);
        }
        if (!isNpc) {
          mat.roughness = Math.max(mat.roughness, 0.62);
        }

        // Apply V2.2 procedural normal map + outer-edge darkening + sky-bounce backside fill
        // + decoupled player proximity aura (skipping all emissive & translucent meshes).
        applyV2SurfacePatch(mat, {
          normalKind,
          normalScale: canopy ? 0.78 : normalScale,
          isCharacter: isNpc,
          isTreeCanopy: canopy,
        });
        configureAntialiasedNormalMap(mat);
        if (!isNpc) {
          applyWorldAssetTonalCompression(mat, assetId === 'tree_wilted' ? 0.65 : 0.72);
        }
      }
    } else if (mat instanceof THREE.MeshPhongMaterial && !node.userData.isEmissive && !isTranslucentCanopy) {
      applyV2SurfacePatch(mat, {
        normalKind,
        normalScale,
        isCharacter: isNpc,
        isTreeCanopy: false,
      });
      configureAntialiasedNormalMap(mat);
      if (!isNpc) {
        applyWorldAssetTonalCompression(mat);
      }
    }
  });
}

/**
 * True for materials that read as emissive light (windows, lanterns, shrine
 * glows, braziers). The structure tint must never touch these so they stay
 * fully independent of the palette's Structure channel. Non-emissive materials
 * (black emissive) are always eligible, regardless of the default intensity 1.0.
 */
function isStructuralEmissive(mat: THREE.MeshStandardMaterial, node: THREE.Mesh): boolean {
  if (node.userData.isEmissive === true) return true;
  const e = mat.emissive;
  const emissiveBright = e.r > 0.01 || e.g > 0.01 || e.b > 0.01;
  if (!emissiveBright) return false;
  if (mat.emissiveIntensity > 0.5) return true;
  return e.r > 0.25 && e.g > 0.12 && e.r + e.g + e.b > 0.5;
}

/** Cache each non-emissive structural albedo so tints can be re-derived cleanly. */
function cacheStructuralBaseColors(model: THREE.Group): void {
  model.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    const mat = node.material;
    if (!(mat instanceof THREE.MeshStandardMaterial)) return;
    if (isStructuralEmissive(mat, node)) return;
    mat.userData.baseColor = mat.color.clone();
  });
}
