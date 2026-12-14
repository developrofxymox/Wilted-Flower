import * as THREE from 'three';
import type { FrameContext, IRenderLayer } from '../core/types';
import type { TerrainGrid } from '../core/TerrainGrid';
import type { BossRunUp, DungeonLayout } from './ProceduralWorldGen';

export type SealKey = 'l1' | 'l2';

/** Compatible light-source record fed directly into WorldModelsLayer's existing 6-slot outdoor pool. */
export interface PuzzleOutdoorLight {
  x: number;
  y: number;
  h: number;
  color: THREE.Color;
  intensity: number;
  distance: number;
}

export interface PuzzleCallbacks {
  onRestoreFlask(): boolean;
  onToast(text: string): void;
  onLoreHint(title: string, text: string, anchorX: number, anchorZ: number, inDungeon: boolean): void;
  onSpawnShockwave(x: number, y: number, r: number, g: number, b: number): void;
  onSpawnHitSparks(x: number, y: number, h: number, dx: number, dy: number, count: number): void;
  onSpawnParryOrb(x: number, z: number, vx: number, vz: number): void;
  onSpawnCrimsonFan?: (x: number, z: number, dirX: number, dirZ: number) => void;
  onSpawnGroundHazard?: (x: number, z: number, radius: number) => void;
  onClearTrialOrbs(): void;
  onSealClaimed(seal: SealKey): void;
  onL2GloomPurged(): void;
  onChime(freqA: number, freqB?: number): void;
  onErrorBuzz(): void;
  onCameraPulse(dx: number, dy: number, amount: number): void;
}

type OutdoorPuzzleKind = 'none' | 'moon_lanterns' | 'blight_totems';
type DungeonPuzzleKind = 'none' | 'frostbound_seed' | 'waking_root';
type PillarChargeLevel = 0 | 1 | 2;

interface OutdoorNodeSlot {
  active: boolean;
  x: number;
  z: number;
  groundY: number;
  solvedState: boolean;
  burnTimer: number;
  hitFlash: number;
  reformFlash: number;
  lastSwingId: number;
  root: THREE.Group;
  lanternBody: THREE.Group;
  lanternCore: THREE.Mesh;
  lanternCoreMat: THREE.MeshBasicMaterial;
  lanternRing: THREE.Mesh;
  lanternRingMat: THREE.MeshBasicMaterial;
  totemBody: THREE.Group;
  totemCrystal: THREE.Mesh;
  totemCrystalMat: THREE.MeshBasicMaterial;
  totemRing: THREE.Mesh;
  totemRingMat: THREE.MeshBasicMaterial;
  lightSource: PuzzleOutdoorLight;
}

interface DungeonPillarSlot {
  index: number;
  active: boolean;
  x: number;
  z: number;
  chargeLevel: PillarChargeLevel;
  lockedPermanent: boolean;
  decayTimer: number;
  flashTimer: number;
  errorFlashTimer: number;
  lastSwingId: number;
  root: THREE.Group;
  crystal: THREE.Mesh;
  crystalMat: THREE.MeshBasicMaterial;
  ring: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
}

const OUTDOOR_NODE_COUNT = 5;
const DUNGEON_PILLAR_COUNT = 5;

// L1 Outdoor: The Five Moon-Lanterns (Wind-Snuff Trial).
const L1_LANTERN_FRACTIONS: readonly number[] = [0.14, 0.32, 0.50, 0.68, 0.86];
const L1_LANTERN_OFFSET_X = 2.45;
const TORCH_IGNITE_RANGE = 3.2;
const MOON_LANTERN_BURN_DURATION = 13.5;
const MOON_LANTERN_WARN_DURATION = 3.5;

// L2 Outdoor: The Four Resonance Blight Totems (Ordered Timed Purge — order shuffled per runSeed).
const L2_TOTEM_FRACTIONS: readonly number[] = [0.16, 0.38, 0.62, 0.84];
const L2_TOTEM_OFFSET_X = 2.28;
const BLIGHT_WINDOW_DURATION = 10.5;
const BLIGHT_BACKLASH_HAZARD_RADIUS = 2.35;

// L1 Wing B: Trial of the Frostbound Seed (5-Pillar Dual-Volley Conduit).
const DUNGEON_PILLAR_RADIUS = 5.0;
const DUNGEON_CHAMBER_ACTIVE_RANGE = 12.5;
const L1_VOLLEY_INTERVAL = 1.55;
const L1_ORB_SPEED = 7.4;
const L1_HALF_CHARGE_DECAY = 9.5;
const L1_HALF_CHARGE_WARN = 3.0;
const L1_PARRY_CHARGE_RANGE = 6.0;
/** Deflected cyan trial orbs have radius ~0.425 (0.36 * 1.18), while Ember Lance has radius 0.34. */
const DEFLECTED_ORB_RADIUS_THRESHOLD = 0.38;

// L2 Wing B: Trial of the Waking Root (5-Pillar 3-Round Escalating Sequence + Hazards — sequences seeded per run).
const L2_ROUND_FLASH_DURATION: readonly number[] = [0.60, 0.52, 0.44];
const L2_ROUND_GAP_DURATION: readonly number[] = [0.22, 0.19, 0.16];
const L2_ROUND_HAZARD_INTERVAL: readonly number[] = [0, 2.6, 2.1];
const L2_ROUND_ADVANCE_DELAY = 0.9;
const L2_GROUND_HAZARD_RADIUS = 2.35;
const L2_WRONG_PILLAR_HAZARD_RADIUS = 2.2;

const NODE_HIT_RADIUS = 0.85;
const PILLAR_HIT_RADIUS = 0.88;
const COLLIDER_RADIUS = 0.62;

/**
 * Pre-allocated, zero-per-frame-allocation mechanical puzzle layer for:
 * - Level 1 Run-Up (*The Five Moon-Lanterns — Wind-Snuff Trial*)
 *   & Wing B (*Trial of the Frostbound Seed — 5-Pillar Dual-Volley Conduit*)
 * - Level 2 Run-Up (*The Four Resonance Blight Totems — Ordered Timed Purge*)
 *   & Wing B (*Trial of the Waking Root — 5-Pillar 3-Round Escalating Sequence*)
 *
 * Uses zero extra THREE.PointLights (reuses WorldModelsLayer's existing 6-slot outdoor light pool
 * for ignited Moon-Lanterns & active Blight Totem beacon), so WebGL shader programs never recompile.
 */
export class PuzzleSystem implements IRenderLayer {
  public readonly object3D = new THREE.Group();

  private readonly callbacks: PuzzleCallbacks;

  // Shared pre-allocated geometries (created once, disposed once on dispose()).
  private readonly lanternPlinthGeo: THREE.CylinderGeometry;
  private readonly lanternCageGeo: THREE.CylinderGeometry;
  private readonly lanternCapGeo: THREE.ConeGeometry;
  private readonly lanternCoreGeo: THREE.OctahedronGeometry;
  private readonly groundRingGeo: THREE.RingGeometry;

  private readonly totemPostGeo: THREE.CylinderGeometry;
  private readonly totemCrossGeo: THREE.BoxGeometry;
  private readonly totemCrystalGeo: THREE.OctahedronGeometry;

  private readonly pillarBaseGeo: THREE.CylinderGeometry;
  private readonly pillarShaftGeo: THREE.CylinderGeometry;
  private readonly pillarCrystalGeo: THREE.OctahedronGeometry;
  private readonly sealCrystalGeo: THREE.OctahedronGeometry;
  private readonly sealHaloGeo: THREE.RingGeometry;

  // Shared non-emissive structural materials.
  private readonly stoneMat: THREE.MeshStandardMaterial;
  private readonly ironMat: THREE.MeshStandardMaterial;
  private readonly blightWoodMat: THREE.MeshStandardMaterial;

  private readonly outdoorGroup = new THREE.Group();
  private readonly dungeonGroup = new THREE.Group();
  private readonly outdoorSlots: OutdoorNodeSlot[] = [];
  private readonly dungeonPillars: DungeonPillarSlot[] = [];
  private readonly outdoorLightSources: PuzzleOutdoorLight[] = [];
  private readonly collidersCache: Array<{ x: number; y: number; radius: number }> = [];

  // Central Wing B seal crown hovering above the static puzzle pedestal.
  private readonly sealCrownGroup = new THREE.Group();
  private readonly sealCrystalMesh: THREE.Mesh;
  private readonly sealCrystalMat: THREE.MeshBasicMaterial;
  private readonly sealHaloMesh: THREE.Mesh;
  private readonly sealHaloMat: THREE.MeshBasicMaterial;

  // Active level & outdoor puzzle state.
  private inDungeon = false;
  private outdoorKind: OutdoorPuzzleKind = 'none';
  private outdoorSolved = false;
  private blightWindowTimer = 0;
  private l2TotemProgress = 0;

  // Active dungeon puzzle state.
  private dungeonKind: DungeonPuzzleKind = 'none';
  private dungeonSolved = false;
  private pedestalX = 0;
  private pedestalZ = 0;

  // L1 Wing B state (Trial of the Frostbound Seed).
  private l1TrialActive = false;
  private l1OrbTimer = 0;
  private l1VolleyCount = 0;
  private l1PedestalPulse = 0;
  private l1LastVolleyCrimson = false;

  // L2 Wing B state (Trial of the Waking Root — 3 escalating rounds).
  private l2RoundIndex = 0;
  private l2DemoPlaying = false;
  private l2AwaitingInput = false;
  private l2RoundAdvanceTimer = 0;
  private l2DemoStep = 0;
  private l2DemoTimer = 0;
  private l2InputIndex = 0;
  private l2HazardTimer = 0;

  // Run-seeded deterministic sequences & offsets (reset only on new run / refresh).
  private activeTotemOrder: number[] = [0, 2, 1, 3];
  private activeL2Rounds: number[][] = [
    [0, 3, 1],
    [2, 4, 0, 3],
    [4, 1, 3, 0, 2],
  ];
  private activeRunSeed = 1337;

  // Scratch player state fed by Engine each frame.
  private playerX = 0;
  private playerY = 0;
  private torchActive = false;

  constructor(callbacks: PuzzleCallbacks) {
    this.callbacks = callbacks;
    this.object3D.name = 'puzzle_system_layer';
    this.outdoorGroup.name = 'puzzle_outdoor_group';
    this.dungeonGroup.name = 'puzzle_dungeon_group';
    this.object3D.add(this.outdoorGroup, this.dungeonGroup);

    // Pre-allocate shared geometries once.
    this.lanternPlinthGeo = new THREE.CylinderGeometry(0.28, 0.38, 0.96, 6);
    this.lanternCageGeo = new THREE.CylinderGeometry(0.32, 0.25, 0.56, 6);
    this.lanternCapGeo = new THREE.ConeGeometry(0.42, 0.32, 6);
    this.lanternCoreGeo = new THREE.OctahedronGeometry(0.20, 0);

    this.groundRingGeo = new THREE.RingGeometry(0.64, 0.94, 18);
    this.groundRingGeo.rotateX(-Math.PI / 2);

    this.totemPostGeo = new THREE.CylinderGeometry(0.18, 0.32, 1.56, 6);
    this.totemCrossGeo = new THREE.BoxGeometry(0.88, 0.14, 0.18);
    this.totemCrystalGeo = new THREE.OctahedronGeometry(0.30, 0);

    this.pillarBaseGeo = new THREE.CylinderGeometry(0.48, 0.62, 0.34, 8);
    this.pillarShaftGeo = new THREE.CylinderGeometry(0.27, 0.39, 1.72, 6);
    this.pillarCrystalGeo = new THREE.OctahedronGeometry(0.25, 0);

    this.sealCrystalGeo = new THREE.OctahedronGeometry(0.34, 0);
    this.sealHaloGeo = new THREE.RingGeometry(0.96, 1.24, 24);
    this.sealHaloGeo.rotateX(-Math.PI / 2);

    this.stoneMat = new THREE.MeshStandardMaterial({
      color: 0x5c6876,
      roughness: 0.86,
      metalness: 0.06,
      flatShading: true,
    });
    this.ironMat = new THREE.MeshStandardMaterial({
      color: 0x262c34,
      roughness: 0.58,
      metalness: 0.55,
      flatShading: true,
    });
    this.blightWoodMat = new THREE.MeshStandardMaterial({
      color: 0x2b242c,
      roughness: 0.9,
      metalness: 0.06,
      flatShading: true,
    });

    // Pre-allocate 5 outdoor puzzle node slots (each holds both a Moon-Lantern & a Blight Totem kit).
    for (let i = 0; i < OUTDOOR_NODE_COUNT; i++) {
      const root = new THREE.Group();
      root.visible = false;

      // --- Moon-Lantern sub-kit (L1) ---
      const lanternBody = new THREE.Group();
      const plinth = new THREE.Mesh(this.lanternPlinthGeo, this.stoneMat);
      plinth.position.y = 0.48;
      plinth.castShadow = true;
      plinth.receiveShadow = true;

      const cage = new THREE.Mesh(this.lanternCageGeo, this.ironMat);
      cage.position.y = 1.24;
      cage.castShadow = true;

      const cap = new THREE.Mesh(this.lanternCapGeo, this.ironMat);
      cap.position.y = 1.66;
      cap.castShadow = true;

      const lanternCoreMat = new THREE.MeshBasicMaterial({
        color: 0x5a7088,
        toneMapped: false,
      });
      const lanternCore = new THREE.Mesh(this.lanternCoreGeo, lanternCoreMat);
      lanternCore.position.y = 1.24;
      lanternCore.userData.isEmissive = true;

      const lanternRingMat = new THREE.MeshBasicMaterial({
        color: 0x5a7088,
        transparent: true,
        opacity: 0.35,
        side: THREE.DoubleSide,
        depthWrite: false,
        toneMapped: false,
      });
      const lanternRing = new THREE.Mesh(this.groundRingGeo, lanternRingMat);
      lanternRing.position.y = 0.06;
      lanternRing.userData.isEmissive = true;
      lanternRing.userData.skipDepthPrepass = true;

      lanternBody.add(plinth, cage, cap, lanternCore, lanternRing);
      root.add(lanternBody);

      // --- Blight Totem sub-kit (L2) ---
      const totemBody = new THREE.Group();
      const post = new THREE.Mesh(this.totemPostGeo, this.blightWoodMat);
      post.position.y = 0.78;
      post.castShadow = true;
      post.receiveShadow = true;

      const cross = new THREE.Mesh(this.totemCrossGeo, this.blightWoodMat);
      cross.position.y = 1.32;
      cross.rotation.z = (i % 2 === 0 ? 1 : -1) * 0.14;
      cross.castShadow = true;

      const totemCrystalMat = new THREE.MeshBasicMaterial({
        color: 0xd94862,
        toneMapped: false,
      });
      const totemCrystal = new THREE.Mesh(this.totemCrystalGeo, totemCrystalMat);
      totemCrystal.position.y = 1.88;
      totemCrystal.userData.isEmissive = true;

      const totemRingMat = new THREE.MeshBasicMaterial({
        color: 0xc24060,
        transparent: true,
        opacity: 0.52,
        side: THREE.DoubleSide,
        depthWrite: false,
        toneMapped: false,
      });
      const totemRing = new THREE.Mesh(this.groundRingGeo, totemRingMat);
      totemRing.position.y = 0.06;
      totemRing.userData.isEmissive = true;
      totemRing.userData.skipDepthPrepass = true;

      totemBody.add(post, cross, totemCrystal, totemRing);
      root.add(totemBody);

      this.outdoorGroup.add(root);

      const lightSource: PuzzleOutdoorLight = {
        x: 0,
        y: 0,
        h: 1.45,
        color: new THREE.Color(0xffb454),
        intensity: 0,
        distance: 14.5,
      };
      this.outdoorLightSources.push(lightSource);

      this.outdoorSlots.push({
        active: false,
        x: 0,
        z: 0,
        groundY: 0,
        solvedState: false,
        burnTimer: 0,
        hitFlash: 0,
        reformFlash: 0,
        lastSwingId: -1,
        root,
        lanternBody,
        lanternCore,
        lanternCoreMat,
        lanternRing,
        lanternRingMat,
        totemBody,
        totemCrystal,
        totemCrystalMat,
        totemRing,
        totemRingMat,
        lightSource,
      });
    }

    // Pre-allocate 5 Wing B dungeon rune pillars (grand pentagram layout).
    for (let i = 0; i < DUNGEON_PILLAR_COUNT; i++) {
      const root = new THREE.Group();
      root.visible = false;

      const base = new THREE.Mesh(this.pillarBaseGeo, this.ironMat);
      base.position.y = 0.17;
      base.castShadow = true;
      base.receiveShadow = true;

      const shaft = new THREE.Mesh(this.pillarShaftGeo, this.stoneMat);
      shaft.position.y = 1.18;
      shaft.castShadow = true;
      shaft.receiveShadow = true;

      const crystalMat = new THREE.MeshBasicMaterial({
        color: 0x628098,
        toneMapped: false,
      });
      const crystal = new THREE.Mesh(this.pillarCrystalGeo, crystalMat);
      crystal.position.y = 2.38;
      crystal.userData.isEmissive = true;

      const ringMat = new THREE.MeshBasicMaterial({
        color: 0x628098,
        transparent: true,
        opacity: 0.42,
        side: THREE.DoubleSide,
        depthWrite: false,
        toneMapped: false,
      });
      const ring = new THREE.Mesh(this.groundRingGeo, ringMat);
      ring.position.y = 0.08;
      ring.userData.isEmissive = true;
      ring.userData.skipDepthPrepass = true;

      root.add(base, shaft, crystal, ring);
      this.dungeonGroup.add(root);

      this.dungeonPillars.push({
        index: i,
        active: false,
        x: 0,
        z: 0,
        chargeLevel: 0,
        lockedPermanent: false,
        decayTimer: 0,
        flashTimer: 0,
        errorFlashTimer: 0,
        lastSwingId: -1,
        root,
        crystal,
        crystalMat,
        ring,
        ringMat,
      });
    }

    // Pre-allocate Wing B central seal crystal crown above puzzlePedestalPos.
    this.sealCrystalMat = new THREE.MeshBasicMaterial({
      color: 0x6a849c,
      toneMapped: false,
    });
    this.sealCrystalMesh = new THREE.Mesh(this.sealCrystalGeo, this.sealCrystalMat);
    this.sealCrystalMesh.position.y = 2.42;
    this.sealCrystalMesh.userData.isEmissive = true;

    this.sealHaloMat = new THREE.MeshBasicMaterial({
      color: 0x6a849c,
      transparent: true,
      opacity: 0.35,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });
    this.sealHaloMesh = new THREE.Mesh(this.sealHaloGeo, this.sealHaloMat);
    this.sealHaloMesh.position.y = 0.08;
    this.sealHaloMesh.userData.isEmissive = true;
    this.sealHaloMesh.userData.skipDepthPrepass = true;

    this.sealCrownGroup.add(this.sealCrystalMesh, this.sealHaloMesh);
    this.sealCrownGroup.visible = false;
    this.dungeonGroup.add(this.sealCrownGroup);
    this.dungeonGroup.visible = false;
  }

  /** Configure pre-allocated outdoor & Wing B puzzle props for the loaded level (zero new geometries). */
  public configureLevel(
    levelId: string,
    runUp: BossRunUp | null,
    dungeonLayout: DungeonLayout | null,
    terrain: TerrainGrid | null,
    sealL1Claimed: boolean,
    sealL2Claimed: boolean,
    runSeed = 1337,
  ): void {
    this.activeRunSeed = runSeed >>> 0;
    let rng = (this.activeRunSeed ^ 0x6d2b79f5) >>> 0;
    const nextRand = (): number => {
      rng = (rng + 0x6d2b79f5) >>> 0;
      let t = Math.imul(rng ^ (rng >>> 15), 1 | rng);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };

    // Deterministic per-run shuffle for L2 Blight Totem order (4 totems) & Wing B 3-round memory patterns.
    const totemPerm = [0, 1, 2, 3];
    for (let i = totemPerm.length - 1; i > 0; i--) {
      const j = Math.floor(nextRand() * (i + 1));
      const tmp = totemPerm[i];
      totemPerm[i] = totemPerm[j];
      totemPerm[j] = tmp;
    }
    this.activeTotemOrder = totemPerm;

    const roundLengths = [3, 4, 5];
    for (let r = 0; r < roundLengths.length; r++) {
      const seq: number[] = [];
      let prev = -1;
      for (let k = 0; k < roundLengths[r]; k++) {
        let pick = Math.floor(nextRand() * DUNGEON_PILLAR_COUNT);
        if (pick === prev) pick = (pick + 1 + Math.floor(nextRand() * 3)) % DUNGEON_PILLAR_COUNT;
        seq.push(pick);
        prev = pick;
      }
      this.activeL2Rounds[r] = seq;
    }

    this.inDungeon = false;
    this.outdoorSolved = false;
    this.blightWindowTimer = 0;
    this.l2TotemProgress = 0;

    this.l1TrialActive = false;
    this.l1OrbTimer = 0;
    this.l1VolleyCount = 0;
    this.l1PedestalPulse = 0;
    this.l1LastVolleyCrimson = false;

    this.l2RoundIndex = 0;
    this.l2DemoPlaying = false;
    this.l2AwaitingInput = false;
    this.l2RoundAdvanceTimer = 0;
    this.l2DemoStep = 0;
    this.l2DemoTimer = 0;
    this.l2InputIndex = 0;
    this.l2HazardTimer = 0;

    this.collidersCache.length = 0;

    if (levelId === 'act1_hollow') {
      this.outdoorKind = runUp ? 'moon_lanterns' : 'none';
      this.dungeonKind = dungeonLayout ? 'frostbound_seed' : 'none';
      this.dungeonSolved = sealL1Claimed;
    } else if (levelId === 'act2_orchard') {
      this.outdoorKind = runUp ? 'blight_totems' : 'none';
      this.dungeonKind = dungeonLayout ? 'waking_root' : 'none';
      this.dungeonSolved = sealL2Claimed;
    } else {
      this.outdoorKind = 'none';
      this.dungeonKind = 'none';
      this.dungeonSolved = false;
    }

    // 1. Place outdoor run-up nodes (L1: 5 Moon-Lanterns, L2: 4 Resonance Blight Totems) with run-seeded stagger.
    const spanLen = runUp ? Math.max(12, runUp.endZ - runUp.startZ) : 40;
    const cx = runUp ? runUp.startX : 0;
    const isLanterns = this.outdoorKind === 'moon_lanterns';
    const fractions = isLanterns ? L1_LANTERN_FRACTIONS : L2_TOTEM_FRACTIONS;
    const activeCount = this.outdoorKind === 'none' || !runUp ? 0 : fractions.length;
    const sideFlip: 1 | -1 = nextRand() < 0.5 ? 1 : -1;

    for (let i = 0; i < OUTDOOR_NODE_COUNT; i++) {
      const slot = this.outdoorSlots[i];
      slot.solvedState = false;
      slot.burnTimer = 0;
      slot.hitFlash = 0;
      slot.reformFlash = 0;
      slot.lastSwingId = -1;
      slot.lightSource.intensity = 0;
      slot.lightSource.color.setHex(isLanterns ? 0xffb454 : 0x7eff7a);

      if (i < activeCount && runUp) {
        const side = (isLanterns ? (i % 2 === 0 ? -1 : 1) : (i % 2 === 0 ? 1 : -1)) * sideFlip;
        const offsetX = (isLanterns ? L1_LANTERN_OFFSET_X : L2_TOTEM_OFFSET_X) + (nextRand() - 0.5) * 0.42;
        const fracJitter = (nextRand() - 0.5) * 0.045;
        const wx = cx + side * offsetX;
        const wz = runUp.startZ + spanLen * Math.max(0.10, Math.min(0.90, fractions[i] + fracJitter));
        const gy = terrain ? terrain.getHeightAt(wx, wz) : 0;

        slot.active = true;
        slot.x = wx;
        slot.z = wz;
        slot.groundY = gy;
        slot.root.position.set(wx, gy, -wz);
        slot.root.visible = true;
        slot.lanternBody.visible = isLanterns;
        slot.totemBody.visible = !isLanterns;
        slot.totemCrystal.visible = true;

        slot.lightSource.x = wx;
        slot.lightSource.y = wz;
        slot.lightSource.h = gy + (isLanterns ? 1.45 : 1.9);
        slot.lightSource.intensity = 0;

        this.collidersCache.push({ x: wx, y: wz, radius: COLLIDER_RADIUS });
      } else {
        slot.active = false;
        slot.root.visible = false;
      }
    }

    // 2. Place Wing B 5-Pillar Pentagram Rune Trial (radius = 5.0) around puzzlePedestalPos.
    if (this.dungeonKind !== 'none' && dungeonLayout) {
      this.pedestalX = dungeonLayout.puzzlePedestalPos.x;
      this.pedestalZ = dungeonLayout.puzzlePedestalPos.z;
      this.sealCrownGroup.position.set(this.pedestalX, 0, -this.pedestalZ);
      this.sealCrownGroup.visible = true;

      for (let i = 0; i < DUNGEON_PILLAR_COUNT; i++) {
        const p = this.dungeonPillars[i];
        const angle = Math.PI * 0.5 + (i * Math.PI * 2) / DUNGEON_PILLAR_COUNT;
        const px = this.pedestalX + Math.cos(angle) * DUNGEON_PILLAR_RADIUS;
        const pz = this.pedestalZ + Math.sin(angle) * DUNGEON_PILLAR_RADIUS;

        p.active = true;
        p.x = px;
        p.z = pz;
        p.chargeLevel = this.dungeonSolved ? 2 : 0;
        p.lockedPermanent = this.dungeonSolved;
        p.decayTimer = 0;
        p.flashTimer = 0;
        p.errorFlashTimer = 0;
        p.lastSwingId = -1;
        p.root.position.set(px, 0, -pz);
        p.root.visible = true;

        this.collidersCache.push({ x: px, y: pz, radius: COLLIDER_RADIUS });
      }
    } else {
      this.sealCrownGroup.visible = false;
      for (let i = 0; i < DUNGEON_PILLAR_COUNT; i++) {
        this.dungeonPillars[i].active = false;
        this.dungeonPillars[i].root.visible = false;
      }
    }

    this.outdoorGroup.visible = true;
    this.dungeonGroup.visible = false;
  }

  /** Sync outdoor vs dungeon visibility without allocations. */
  public setDungeonMode(inDungeon: boolean): void {
    this.inDungeon = inDungeon;
    this.outdoorGroup.visible = !inDungeon;
    this.dungeonGroup.visible = inDungeon && this.dungeonKind !== 'none';
    if (!inDungeon && (this.l1TrialActive || this.l2DemoPlaying || this.l2AwaitingInput)) {
      this.l2DemoPlaying = false;
      this.l2RoundAdvanceTimer = 0;
      this.callbacks.onClearTrialOrbs();
    }
  }

  /** Sync live player coordinates & handheld torch state each frame (zero allocations). */
  public setPlayerState(px: number, py: number, torchActive: boolean): void {
    this.playerX = px;
    this.playerY = py;
    this.torchActive = torchActive;
  }

  /** Pre-allocated outdoor light sources fed into WorldModelsLayer's existing 6-slot light pool. */
  public getOutdoorLightSources(): readonly PuzzleOutdoorLight[] {
    return this.outdoorLightSources;
  }

  /** Tight circular colliders for active outdoor lanterns/totems & Wing B rune pillars. */
  public getColliders(): readonly { x: number; y: number; radius: number }[] {
    return this.collidersCache;
  }

  /** Whether this level has an active Wing B Rune Trial at puzzlePedestalPos. */
  public hasDungeonTrial(): boolean {
    return this.dungeonKind !== 'none';
  }

  /** Context-aware `[E]` prompt string for the Wing B Seal Pedestal. */
  public getDungeonPedestalPrompt(interactKey: string): string {
    if (this.dungeonKind === 'frostbound_seed') {
      if (this.dungeonSolved) return `[${interactKey}] Inspect — Seal I Claimed`;
      if (this.l1TrialActive) return `[${interactKey}] Trial Active — Lock All 5 Pillars`;
      return `[${interactKey}] Awaken — Trial of the Frostbound Seed`;
    }
    if (this.dungeonKind === 'waking_root') {
      if (this.dungeonSolved) return `[${interactKey}] Inspect — Seal II Claimed`;
      const roundNum = this.l2RoundIndex + 1;
      if (this.l2DemoPlaying) return `[${interactKey}] Replay Round ${roundNum}/3 Sequence`;
      if (this.l2AwaitingInput || this.l2RoundIndex > 0) {
        return `[${interactKey}] Replay Round ${roundNum}/3 — Trial of the Waking Root`;
      }
      return `[${interactKey}] Awaken — Trial of the Waking Root`;
    }
    return `[${interactKey}] Inspect`;
  }

  /** Handle `[E]` interaction at Wing B's central puzzle pedestal. */
  public interactDungeonPedestal(): void {
    if (this.dungeonKind === 'frostbound_seed') {
      if (this.dungeonSolved) {
        this.callbacks.onLoreHint(
          'SEAL I — THE FROSTBOUND SEED',
          'The pale seed sleeps warmly in your grasp. Carry both seals to the Pale Sovereign’s throne.',
          this.pedestalX,
          this.pedestalZ,
          true,
        );
        return;
      }
      if (!this.l1TrialActive) {
        this.l1TrialActive = true;
        this.l1OrbTimer = 0.85;
        this.l1VolleyCount = 0;
        this.l1PedestalPulse = 0.45;
        this.l1LastVolleyCrimson = false;
        this.callbacks.onSpawnShockwave(this.pedestalX, this.pedestalZ, 0.49, 0.95, 1.0);
        this.callbacks.onChime(660, 990);
        this.callbacks.onToast(
          'Trial of the Frostbound Seed — Lock all 5 pillars (Parry cyan orbs to full-lock, or strike twice within 9.5s; dodge crimson fans!)',
        );
      } else {
        this.l1PedestalPulse = 0.35;
        this.callbacks.onSpawnShockwave(this.pedestalX, this.pedestalZ, 0.49, 0.95, 1.0);
        this.callbacks.onToast(
          'Parry cyan orbs within 6u or deflect into a pillar to lock instantly; Melee / Ember Lance adds +1 charge (decays in 9.5s).',
        );
      }
      return;
    }

    if (this.dungeonKind === 'waking_root') {
      if (this.dungeonSolved) {
        this.callbacks.onLoreHint(
          'SEAL II — THE WAKING ROOT',
          'The waking root answers beneath your tread. Carry both seals to the Pale Sovereign’s throne.',
          this.pedestalX,
          this.pedestalZ,
          true,
        );
        return;
      }
      this.l2RoundAdvanceTimer = 0;
      this.startL2RoundDemo(this.l2RoundIndex, true);
    }
  }

  /** Called when the player lands a successful Parry (instantly full-charges & locks nearest L1 pillar within 6.0u). */
  public onPlayerParry(px: number, py: number): void {
    if (!this.inDungeon || this.dungeonKind !== 'frostbound_seed' || this.dungeonSolved) return;
    if (!this.l1TrialActive) return;

    let bestIdx = -1;
    let bestDistSq = L1_PARRY_CHARGE_RANGE * L1_PARRY_CHARGE_RANGE;
    for (let i = 0; i < DUNGEON_PILLAR_COUNT; i++) {
      const p = this.dungeonPillars[i];
      if (!p.active || p.chargeLevel >= 2) continue;
      const dx = p.x - px;
      const dy = p.z - py;
      const dSq = dx * dx + dy * dy;
      if (dSq <= bestDistSq) {
        bestDistSq = dSq;
        bestIdx = i;
      }
    }

    if (bestIdx >= 0) {
      this.applyL1PillarCharge(bestIdx, true);
    }
  }

  /**
   * Check an active player melee sword swing against outdoor lanterns/totems or Wing B rune pillars.
   * Returns true if any puzzle node was struck (zero allocations).
   */
  public checkMeleeHit(
    px: number,
    py: number,
    reach: number,
    aimAngle: number,
    arcHalfAngle: number,
    swingId: number,
  ): boolean {
    let hitAny = false;

    if (!this.inDungeon) {
      if (this.outdoorKind === 'none' || this.outdoorSolved) return false;
      for (let i = 0; i < OUTDOOR_NODE_COUNT; i++) {
        const slot = this.outdoorSlots[i];
        if (!slot.active || slot.lastSwingId === swingId) continue;
        // Blight totems skip already-shattered slots; Moon-Lanterns allow re-hitting lit lanterns to refresh burnTimer.
        if (this.outdoorKind === 'blight_totems' && slot.solvedState) continue;
        const dx = slot.x - px;
        const dy = slot.z - py;
        const dist = Math.hypot(dx, dy);
        if (dist > reach + NODE_HIT_RADIUS) continue;
        const angle = Math.atan2(dx, dy);
        let diff = angle - aimAngle;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        if (Math.abs(diff) > arcHalfAngle) continue;

        slot.lastSwingId = swingId;
        const nx = dist > 0.001 ? dx / dist : Math.sin(aimAngle);
        const ny = dist > 0.001 ? dy / dist : Math.cos(aimAngle);
        this.triggerOutdoorNodeHit(i, nx, ny);
        hitAny = true;
      }
      return hitAny;
    }

    // Inside Wing B Grand Octagonal Seal Chamber.
    if (this.dungeonKind === 'none' || this.dungeonSolved) return false;
    for (let i = 0; i < DUNGEON_PILLAR_COUNT; i++) {
      const p = this.dungeonPillars[i];
      if (!p.active || p.lastSwingId === swingId) continue;
      if (this.dungeonKind === 'frostbound_seed' && p.chargeLevel >= 2) continue;
      const dx = p.x - px;
      const dy = p.z - py;
      const dist = Math.hypot(dx, dy);
      if (dist > reach + PILLAR_HIT_RADIUS) continue;
      const angle = Math.atan2(dx, dy);
      let diff = angle - aimAngle;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      if (Math.abs(diff) > arcHalfAngle) continue;

      p.lastSwingId = swingId;
      const nx = dist > 0.001 ? dx / dist : Math.sin(aimAngle);
      const ny = dist > 0.001 ? dy / dist : Math.cos(aimAngle);
      this.triggerDungeonPillarHit(i, nx, ny, false);
      hitAny = true;
    }
    return hitAny;
  }

  /**
   * Check a friendly projectile (`Ember Lance [Q]` or parried cyan orb) against outdoor puzzle nodes
   * and Wing B dungeon rune pillars. Returns true if the projectile was consumed (zero allocations).
   */
  public checkFriendlyProjectileHit(
    px: number,
    pz: number,
    radius: number,
    hitDirX: number,
    hitDirZ: number,
  ): boolean {
    if (!this.inDungeon) {
      if (this.outdoorKind === 'none' || this.outdoorSolved) return false;
      const hitR = NODE_HIT_RADIUS + radius + 0.16;
      const hitRSq = hitR * hitR;
      for (let i = 0; i < OUTDOOR_NODE_COUNT; i++) {
        const slot = this.outdoorSlots[i];
        if (!slot.active) continue;
        // Moon-Lanterns allow Ember Lance to refresh burning lanterns; Blight Totems skip already-shattered slots.
        if (this.outdoorKind === 'blight_totems' && slot.solvedState) continue;
        const dx = slot.x - px;
        const dz = slot.z - pz;
        if (dx * dx + dz * dz <= hitRSq) {
          this.triggerOutdoorNodeHit(i, hitDirX, hitDirZ);
          return true;
        }
      }
      return false;
    }

    if (this.dungeonKind === 'none' || this.dungeonSolved) return false;
    const hitR = PILLAR_HIT_RADIUS + radius + 0.18;
    const hitRSq = hitR * hitR;
    const isDeflectedOrb = radius > DEFLECTED_ORB_RADIUS_THRESHOLD;

    for (let i = 0; i < DUNGEON_PILLAR_COUNT; i++) {
      const p = this.dungeonPillars[i];
      if (!p.active) continue;
      if (this.dungeonKind === 'frostbound_seed' && p.chargeLevel >= 2) continue;
      const dx = p.x - px;
      const dz = p.z - pz;
      if (dx * dx + dz * dz <= hitRSq) {
        this.triggerDungeonPillarHit(i, hitDirX, hitDirZ, isDeflectedOrb);
        return true;
      }
    }
    return false;
  }

  public update(ctx: FrameContext): void {
    const dt = ctx.dt;
    const t = ctx.elapsed;

    // --- 1. Outdoor Run-Up Puzzles ---
    if (!this.inDungeon && this.outdoorKind !== 'none') {
      // L1: The Five Moon-Lanterns — torch ignite/refresh + 13.5s wind-snuff countdown.
      if (this.outdoorKind === 'moon_lanterns' && !this.outdoorSolved) {
        const rangeSq = TORCH_IGNITE_RANGE * TORCH_IGNITE_RANGE;
        for (let i = 0; i < OUTDOOR_NODE_COUNT; i++) {
          const slot = this.outdoorSlots[i];
          if (!slot.active) continue;

          let refreshedByTorch = false;
          if (this.torchActive) {
            const dx = slot.x - this.playerX;
            const dz = slot.z - this.playerY;
            if (dx * dx + dz * dz <= rangeSq) {
              if (!slot.solvedState) {
                this.triggerOutdoorNodeHit(i, 0, 1);
                refreshedByTorch = true;
              } else {
                // Re-approaching with handheld torch silently keeps the flame stoked; chime if rescued from low burn.
                const wasLow = slot.burnTimer < MOON_LANTERN_BURN_DURATION - 3.0;
                slot.burnTimer = MOON_LANTERN_BURN_DURATION;
                refreshedByTorch = true;
                if (wasLow) {
                  slot.hitFlash = 0.28;
                  this.callbacks.onSpawnShockwave(slot.x, slot.z, 1.0, 0.78, 0.36);
                  this.callbacks.onChime(580);
                }
              }
            }
          }

          if (!this.outdoorSolved && slot.solvedState && !refreshedByTorch) {
            slot.burnTimer -= dt;
            if (slot.burnTimer <= 0) {
              slot.burnTimer = 0;
              slot.solvedState = false;
              slot.lightSource.intensity = 0;
              this.callbacks.onSpawnShockwave(slot.x, slot.z, 0.38, 0.58, 0.80);
              this.callbacks.onErrorBuzz();
              this.callbacks.onToast('The midnight gale snuffs a Moon-Lantern!');
            }
          }
        }
      }

      // L2: The Four Resonance Blight Totems — 10.5s ordered purge window.
      if (this.outdoorKind === 'blight_totems' && !this.outdoorSolved && this.blightWindowTimer > 0) {
        this.blightWindowTimer -= dt;
        if (this.blightWindowTimer <= 0) {
          this.blightWindowTimer = 0;
          const nextIdx =
            this.l2TotemProgress < this.activeTotemOrder.length ? this.activeTotemOrder[this.l2TotemProgress] : 0;
          const anchorSlot = this.outdoorSlots[nextIdx];
          if (anchorSlot && anchorSlot.active) {
            this.callbacks.onSpawnShockwave(anchorSlot.x, anchorSlot.z, 1.0, 0.22, 0.24);
            this.callbacks.onSpawnGroundHazard?.(
              anchorSlot.x,
              anchorSlot.z,
              BLIGHT_BACKLASH_HAZARD_RADIUS,
            );
          }
          this.reformBlightTotems('Too slow — crimson backlash reforms the Blight Totems!');
        }
      }

      // Animate outdoor visuals (zero allocations).
      const nextRequiredTotemIdx =
        this.outdoorKind === 'blight_totems' &&
        !this.outdoorSolved &&
        this.l2TotemProgress < this.activeTotemOrder.length
          ? this.activeTotemOrder[this.l2TotemProgress]
          : -1;
      // Traveling harmonic preview phase cycling smoothly in [0, 2, 1, 3] order.
      const harmonicOrderPos = Math.floor(t * 1.45) % this.activeTotemOrder.length;
      const harmonicSweepIdx = this.activeTotemOrder[harmonicOrderPos];

      for (let i = 0; i < OUTDOOR_NODE_COUNT; i++) {
        const slot = this.outdoorSlots[i];
        if (!slot.active) continue;
        if (slot.hitFlash > 0) slot.hitFlash = Math.max(0, slot.hitFlash - dt);
        if (slot.reformFlash > 0) slot.reformFlash = Math.max(0, slot.reformFlash - dt);

        if (this.outdoorKind === 'moon_lanterns') {
          if (slot.solvedState) {
            const isWarning = !this.outdoorSolved && slot.burnTimer <= MOON_LANTERN_WARN_DURATION;
            if (isWarning) {
              const warnRatio = 1.0 - Math.max(0, slot.burnTimer) / MOON_LANTERN_WARN_DURATION;
              const rapidFlick =
                Math.sin(t * (22.0 + warnRatio * 18.0) + i * 2.1) * (0.24 + warnRatio * 0.20);
              const shrink = 1.0 - warnRatio * 0.46;
              const s = Math.max(0.45, (1.06 * shrink) + rapidFlick * 0.35);
              slot.lanternCore.scale.set(s, s * 1.16, s);
              slot.lanternCore.rotation.y = t * 3.2 + i;
              slot.lanternCoreMat.color.setRGB(
                1.04 - warnRatio * 0.34,
                Math.max(0.32, 0.72 - warnRatio * 0.24 + rapidFlick * 0.16),
                0.34 + warnRatio * 0.28,
              );
              slot.lanternRingMat.color.setRGB(1.0 - warnRatio * 0.3, 0.66 - warnRatio * 0.18, 0.32 + warnRatio * 0.24);
              slot.lanternRingMat.opacity = Math.max(0.16, 0.44 * shrink + rapidFlick * 0.24);
              const ringScale = Math.max(0.70, 1.02 * shrink + rapidFlick * 0.12);
              slot.lanternRing.scale.set(ringScale, ringScale, 1);
              slot.lightSource.intensity = Math.max(2.5, 13.5 * shrink * (1.0 + rapidFlick));
            } else {
              const flick = Math.sin(t * 8.4 + i * 2.1) * 0.10 + Math.sin(t * 17.3 + i) * 0.05;
              const s = 1.08 + flick * 0.55;
              slot.lanternCore.scale.set(s, s * 1.18, s);
              slot.lanternCore.rotation.y = t * 1.4 + i;
              // Warm amber clamped <= 1.05 luma.
              slot.lanternCoreMat.color.setRGB(1.04, 0.74 + flick * 0.18, 0.34);
              slot.lanternRingMat.color.setRGB(1.0, 0.72, 0.32);
              slot.lanternRingMat.opacity = this.outdoorSolved ? 0.68 + flick * 0.3 : 0.48 + flick * 0.25;
              const ringScale = this.outdoorSolved ? 1.24 + flick * 0.14 : 1.05 + flick * 0.10;
              slot.lanternRing.scale.set(ringScale, ringScale, 1);
              slot.lightSource.intensity = (this.outdoorSolved ? 19.0 : 14.0) * (1.0 + flick);
            }
          } else {
            const pulse = 0.5 + 0.5 * Math.sin(t * 2.2 + i * 1.7);
            slot.lanternCore.scale.setScalar(0.76);
            slot.lanternCore.rotation.y = t * 0.4 + i;
            slot.lanternCoreMat.color.setRGB(0.28 + pulse * 0.10, 0.38 + pulse * 0.12, 0.50 + pulse * 0.14);
            slot.lanternRingMat.color.setRGB(0.36, 0.48, 0.62);
            slot.lanternRingMat.opacity = 0.22 + pulse * 0.12;
            slot.lanternRing.scale.set(0.92, 0.92, 1);
            slot.lightSource.intensity = 0;
          }
        } else if (this.outdoorKind === 'blight_totems') {
          if (slot.solvedState) {
            slot.totemCrystal.visible = false;
            slot.lightSource.intensity = 0;
            const pulse = 0.5 + 0.5 * Math.sin(t * 2.4 + i);
            slot.totemRingMat.color.setRGB(0.56, 0.88, 0.62);
            slot.totemRingMat.opacity = this.outdoorSolved ? 0.44 + pulse * 0.14 : 0.24;
            slot.totemRing.scale.set(0.86, 0.86, 1);
          } else {
            slot.totemCrystal.visible = true;
            const isNextTarget = i === nextRequiredTotemIdx;
            const isSweepNode = i === harmonicSweepIdx;
            const urgent = this.blightWindowTimer > 0;

            if (slot.reformFlash > 0) {
              // Crimson backlash reform flash.
              slot.totemCrystalMat.color.setRGB(1.04, 0.20, 0.24);
              slot.totemRingMat.color.setRGB(1.04, 0.20, 0.24);
              slot.totemCrystal.scale.setScalar(1.26);
              slot.totemCrystal.position.y = 1.90;
              slot.totemCrystal.rotation.y = t * 3.8 + i;
              slot.totemRingMat.opacity = 0.84;
              slot.totemRing.scale.set(1.24, 1.24, 1);
              slot.lightSource.intensity = 0;
            } else if (isNextTarget) {
              // Unmistakable bright pulsing emerald-gold harmonic beacon for the NEXT required totem.
              const wave = 0.5 + 0.5 * Math.sin(t * (urgent ? 8.2 : 5.4));
              const r = 0.56 + wave * 0.44;
              const g = 1.04;
              const b = 0.34 + wave * 0.26;
              slot.totemCrystalMat.color.setRGB(r, g, b);
              slot.totemRingMat.color.setRGB(r, g, b);
              const s = 1.22 + wave * 0.24;
              slot.totemCrystal.scale.setScalar(s);
              slot.totemCrystal.position.y = 1.94 + Math.sin(t * 4.4) * 0.11;
              slot.totemCrystal.rotation.y = t * 2.6 + i;
              slot.totemRingMat.opacity = 0.74 + wave * 0.20;
              const rs = 1.24 + wave * 0.20;
              slot.totemRing.scale.set(rs, rs, 1);
              slot.lightSource.intensity = 10.5 + wave * 4.5;
            } else {
              // Out-of-order totem pulses menacing crimson (with subtle gold-jade traveling preview glint).
              const speed = urgent ? 7.0 : 3.4;
              const wave = 0.5 + 0.5 * Math.sin(t * speed + i * 1.57);
              const sweepLift = isSweepNode ? 0.26 : 0;
              const r = 0.96 + wave * 0.08 - sweepLift * 0.35;
              const g = 0.18 + wave * 0.12 + sweepLift * 0.55;
              const b = 0.24 + wave * 0.08 + sweepLift * 0.14;
              slot.totemCrystalMat.color.setRGB(r, g, b);
              slot.totemRingMat.color.setRGB(r, g, b);
              const s = (urgent ? 1.04 : 0.92) + wave * 0.14 + sweepLift * 0.18;
              slot.totemCrystal.scale.setScalar(s);
              slot.totemCrystal.position.y = 1.84 + Math.sin(t * 3.0 + i * 1.9) * 0.07;
              slot.totemCrystal.rotation.y = t * (urgent ? 2.0 : 1.0) + i;
              slot.totemRingMat.opacity = (urgent ? 0.58 : 0.42) + wave * 0.18;
              const rs = 0.96 + wave * 0.14 + sweepLift * 0.14;
              slot.totemRing.scale.set(rs, rs, 1);
              slot.lightSource.intensity = 0;
            }
          }
        }
      }
    }

    // --- 2. Wing B Grand Octagonal Seal Chamber Rune Trials ---
    if (this.inDungeon && this.dungeonKind !== 'none') {
      if (this.l1PedestalPulse > 0) this.l1PedestalPulse = Math.max(0, this.l1PedestalPulse - dt);

      const dxP = this.playerX - this.pedestalX;
      const dzP = this.playerY - this.pedestalZ;
      const playerInChamber =
        dxP * dxP + dzP * dzP <= DUNGEON_CHAMBER_ACTIVE_RANGE * DUNGEON_CHAMBER_ACTIVE_RANGE;

      // L1: Trial of the Frostbound Seed — alternating cyan orb / 3-orb crimson fan + half-charge 9.5s decay.
      if (this.dungeonKind === 'frostbound_seed' && this.l1TrialActive && !this.dungeonSolved) {
        if (playerInChamber) {
          this.l1OrbTimer -= dt;
          if (this.l1OrbTimer <= 0) {
            this.l1OrbTimer = L1_VOLLEY_INTERVAL;
            this.l1PedestalPulse = 0.44;
            this.l1VolleyCount++;
            const dist = Math.hypot(dxP, dzP) || 1;
            const nx = dxP / dist;
            const nz = dzP / dist;
            const spawnX = this.pedestalX + nx * 1.25;
            const spawnZ = this.pedestalZ + nz * 1.25;

            if (this.l1VolleyCount % 2 === 1) {
              // Odd volleys: fast Electric Cyan parryable orb.
              this.l1LastVolleyCrimson = false;
              this.callbacks.onSpawnParryOrb(
                spawnX,
                spawnZ,
                nx * L1_ORB_SPEED,
                nz * L1_ORB_SPEED,
              );
              this.callbacks.onChime(760);
            } else {
              // Even volleys: 3-orb Unparryable Crimson sweep fan.
              this.l1LastVolleyCrimson = true;
              this.callbacks.onSpawnCrimsonFan?.(spawnX, spawnZ, nx, nz);
              this.callbacks.onSpawnShockwave(this.pedestalX, this.pedestalZ, 1.0, 0.28, 0.24);
              this.callbacks.onChime(390, 520);
            }
          }
        }

        // Half-charged (chargeLevel === 1) pillars decay back to 0 after 9.5s unless finished.
        for (let i = 0; i < DUNGEON_PILLAR_COUNT; i++) {
          const p = this.dungeonPillars[i];
          if (!p.active || p.chargeLevel !== 1 || p.lockedPermanent) continue;
          p.decayTimer -= dt;
          if (p.decayTimer <= 0) {
            p.decayTimer = 0;
            p.chargeLevel = 0;
            p.errorFlashTimer = 0.40;
            this.callbacks.onSpawnShockwave(p.x, p.z, 0.36, 0.56, 0.78);
            this.callbacks.onErrorBuzz();
            this.callbacks.onToast('A half-charged rune pillar cools back to ice!');
          }
        }
      }

      // L2: Trial of the Waking Root — 3 escalating rounds with auto-advance & ground hazards.
      if (this.dungeonKind === 'waking_root' && !this.dungeonSolved) {
        if (this.l2RoundAdvanceTimer > 0) {
          this.l2RoundAdvanceTimer -= dt;
          if (this.l2RoundAdvanceTimer <= 0) {
            this.l2RoundAdvanceTimer = 0;
            this.startL2RoundDemo(this.l2RoundIndex, false);
          }
        } else if (this.l2DemoPlaying) {
          const seq = this.activeL2Rounds[this.l2RoundIndex];
          const flashDur = L2_ROUND_FLASH_DURATION[this.l2RoundIndex];
          const gapDur = L2_ROUND_GAP_DURATION[this.l2RoundIndex];
          this.l2DemoTimer -= dt;
          if (this.l2DemoTimer <= 0) {
            if (this.l2DemoStep < seq.length) {
              const targetIdx = seq[this.l2DemoStep];
              const pillar = this.dungeonPillars[targetIdx];
              if (pillar) {
                pillar.flashTimer = flashDur;
                this.callbacks.onSpawnShockwave(pillar.x, pillar.z, 0.65, 1.0, 0.62);
                this.callbacks.onChime(500 + this.l2DemoStep * 115 + this.l2RoundIndex * 45);
              }
              this.l2DemoStep++;
              this.l2DemoTimer = flashDur + gapDur;
            } else {
              this.l2DemoPlaying = false;
              this.l2AwaitingInput = true;
              const hazardInterval = L2_ROUND_HAZARD_INTERVAL[this.l2RoundIndex];
              this.l2HazardTimer = hazardInterval > 0 ? hazardInterval * 0.65 : 0;
            }
          }
        } else if (this.l2AwaitingInput && playerInChamber) {
          const hazardInterval = L2_ROUND_HAZARD_INTERVAL[this.l2RoundIndex];
          if (hazardInterval > 0) {
            this.l2HazardTimer -= dt;
            if (this.l2HazardTimer <= 0) {
              this.l2HazardTimer = hazardInterval;
              this.callbacks.onSpawnGroundHazard?.(
                this.playerX,
                this.playerY,
                L2_GROUND_HAZARD_RADIUS,
              );
              this.callbacks.onSpawnShockwave(this.playerX, this.playerY, 1.0, 0.24, 0.28);
              this.callbacks.onChime(320);
            }
          }
        }
      }

      // Animate central seal crystal crown & all 5 rune pillars (zero allocations).
      this.sealCrystalMesh.position.y = 2.42 + Math.sin(t * 2.2) * 0.11;
      this.sealCrystalMesh.rotation.y = t * 0.95;
      this.sealHaloMesh.rotation.z = t * 0.35;

      if (this.dungeonSolved) {
        const glow = 0.94 + 0.06 * Math.sin(t * 3.0);
        if (this.dungeonKind === 'frostbound_seed') {
          // Pale silver-gold seal glow.
          this.sealCrystalMat.color.setRGB(1.0 * glow, 0.94 * glow, 0.78 * glow);
          this.sealHaloMat.color.setRGB(0.92, 0.90, 0.76);
        } else {
          // Luminous emerald-gold seal glow.
          this.sealCrystalMat.color.setRGB(0.74 * glow, 1.0 * glow, 0.68 * glow);
          this.sealHaloMat.color.setRGB(0.68, 0.98, 0.64);
        }
        this.sealCrystalMesh.scale.setScalar(1.22);
        this.sealHaloMat.opacity = 0.72;
      } else if (this.l1TrialActive || this.l2DemoPlaying || this.l2AwaitingInput || this.l2RoundAdvanceTimer > 0) {
        const pulse = this.l1PedestalPulse > 0 ? 1.0 : 0.6 + 0.4 * Math.sin(t * 4.2);
        if (this.dungeonKind === 'frostbound_seed') {
          if (this.l1LastVolleyCrimson && this.l1PedestalPulse > 0) {
            // Brief crimson flash on even 3-orb crimson fan volleys.
            this.sealCrystalMat.color.setRGB(1.04, 0.28, 0.24);
            this.sealHaloMat.color.setRGB(1.0, 0.26, 0.24);
          } else {
            this.sealCrystalMat.color.setRGB(0.49 * pulse + 0.3, 0.94 * pulse + 0.08, 1.0);
            this.sealHaloMat.color.setRGB(0.49, 0.95, 1.0);
          }
        } else {
          this.sealCrystalMat.color.setRGB(0.78, 0.94 * pulse + 0.1, 0.56);
          this.sealHaloMat.color.setRGB(0.76, 0.96, 0.56);
        }
        this.sealCrystalMesh.scale.setScalar(1.0 + this.l1PedestalPulse * 0.45);
        this.sealHaloMat.opacity = 0.52 + this.l1PedestalPulse * 0.35;
      } else {
        const idle = 0.5 + 0.5 * Math.sin(t * 1.8);
        this.sealCrystalMat.color.setRGB(0.42 + idle * 0.12, 0.56 + idle * 0.14, 0.70 + idle * 0.14);
        this.sealHaloMat.color.setRGB(0.46, 0.60, 0.74);
        this.sealCrystalMesh.scale.setScalar(0.88);
        this.sealHaloMat.opacity = 0.32;
      }

      for (let i = 0; i < DUNGEON_PILLAR_COUNT; i++) {
        const p = this.dungeonPillars[i];
        if (!p.active) continue;
        if (p.flashTimer > 0) p.flashTimer = Math.max(0, p.flashTimer - dt);
        if (p.errorFlashTimer > 0) p.errorFlashTimer = Math.max(0, p.errorFlashTimer - dt);

        p.crystal.position.y = 2.38 + Math.sin(t * 2.4 + i * 1.256) * 0.09;
        const rotSpeed =
          p.chargeLevel === 2 || p.flashTimer > 0 ? 2.3 : p.chargeLevel === 1 ? 1.45 : 0.65;
        p.crystal.rotation.y = t * rotSpeed + i;

        if (p.errorFlashTimer > 0) {
          p.crystalMat.color.setRGB(1.04, 0.24, 0.28);
          p.ringMat.color.setRGB(1.0, 0.24, 0.28);
          p.ringMat.opacity = 0.85;
          p.crystal.scale.setScalar(1.26);
          p.ring.scale.set(1.22, 1.22, 1);
        } else if (p.flashTimer > 0) {
          // Bright gold-emerald sequence flash (L2) or cyan-silver charge burst (L1).
          if (this.dungeonKind === 'waking_root') {
            p.crystalMat.color.setRGB(0.96, 1.04, 0.58);
            p.ringMat.color.setRGB(0.76, 1.0, 0.58);
          } else {
            p.crystalMat.color.setRGB(0.68, 1.0, 1.04);
            p.ringMat.color.setRGB(0.56, 0.96, 1.0);
          }
          p.ringMat.opacity = 0.9;
          p.crystal.scale.setScalar(1.38);
          p.ring.scale.set(1.32, 1.32, 1);
        } else if (this.dungeonSolved || p.chargeLevel === 2) {
          const glow = 0.92 + 0.08 * Math.sin(t * 3.6 + i);
          if (this.dungeonKind === 'frostbound_seed') {
            if (this.dungeonSolved) {
              p.crystalMat.color.setRGB(1.0 * glow, 0.94 * glow, 0.78 * glow);
              p.ringMat.color.setRGB(0.96, 0.90, 0.74);
            } else {
              // Full-charged locked pillar: radiant electric cyan-white.
              p.crystalMat.color.setRGB(0.68 * glow, 0.98 * glow, 1.04 * glow);
              p.ringMat.color.setRGB(0.56, 0.96, 1.0);
            }
          } else {
            p.crystalMat.color.setRGB(0.74 * glow, 1.02 * glow, 0.64 * glow);
            p.ringMat.color.setRGB(0.66, 0.98, 0.58);
          }
          p.ringMat.opacity = 0.78;
          p.crystal.scale.setScalar(1.22);
          p.ring.scale.set(1.18, 1.18, 1);
        } else if (p.chargeLevel === 1) {
          // Half-charged pale cyan (flickers & shrinks rapidly in final 3.0s before decaying).
          const isWarn = p.decayTimer <= L1_HALF_CHARGE_WARN;
          if (isWarn) {
            const warnRatio = 1.0 - Math.max(0, p.decayTimer) / L1_HALF_CHARGE_WARN;
            const flick = Math.sin(t * (20.0 + warnRatio * 16.0) + i * 1.9) * 0.22;
            const shrink = 1.0 - warnRatio * 0.30;
            p.crystalMat.color.setRGB(0.36 + flick * 0.25, 0.74 * shrink + flick * 0.2, 0.86 * shrink + flick * 0.2);
            p.ringMat.color.setRGB(0.42, 0.76, 0.88);
            p.ringMat.opacity = Math.max(0.24, 0.54 * shrink + flick * 0.2);
            p.crystal.scale.setScalar(Math.max(0.76, 1.04 * shrink + flick * 0.14));
            const rs = Math.max(0.86, 1.06 * shrink);
            p.ring.scale.set(rs, rs, 1);
          } else {
            const pulse = 0.5 + 0.5 * Math.sin(t * 5.0 + i);
            p.crystalMat.color.setRGB(0.40 + pulse * 0.12, 0.78 + pulse * 0.10, 0.90 + pulse * 0.08);
            p.ringMat.color.setRGB(0.44, 0.80, 0.92);
            p.ringMat.opacity = 0.54 + pulse * 0.12;
            p.crystal.scale.setScalar(1.04);
            p.ring.scale.set(1.06, 1.06, 1);
          }
        } else {
          const idle = 0.5 + 0.5 * Math.sin(t * 2.1 + i * 1.256);
          if (this.l1TrialActive) {
            p.crystalMat.color.setRGB(0.28 + idle * 0.16, 0.56 + idle * 0.24, 0.68 + idle * 0.26);
            p.ringMat.color.setRGB(0.38, 0.74, 0.88);
            p.ringMat.opacity = 0.36 + idle * 0.16;
          } else {
            p.crystalMat.color.setRGB(0.34 + idle * 0.10, 0.44 + idle * 0.12, 0.56 + idle * 0.12);
            p.ringMat.color.setRGB(0.40, 0.52, 0.64);
            p.ringMat.opacity = 0.26 + idle * 0.10;
          }
          p.crystal.scale.setScalar(0.88);
          p.ring.scale.set(0.95, 0.95, 1);
        }
      }
    }
  }

  public dispose(): void {
    this.lanternPlinthGeo.dispose();
    this.lanternCageGeo.dispose();
    this.lanternCapGeo.dispose();
    this.lanternCoreGeo.dispose();
    this.groundRingGeo.dispose();
    this.totemPostGeo.dispose();
    this.totemCrossGeo.dispose();
    this.totemCrystalGeo.dispose();
    this.pillarBaseGeo.dispose();
    this.pillarShaftGeo.dispose();
    this.pillarCrystalGeo.dispose();
    this.sealCrystalGeo.dispose();
    this.sealHaloGeo.dispose();
    this.stoneMat.dispose();
    this.ironMat.dispose();
    this.blightWoodMat.dispose();
    for (let i = 0; i < this.outdoorSlots.length; i++) {
      const s = this.outdoorSlots[i];
      s.lanternCoreMat.dispose();
      s.lanternRingMat.dispose();
      s.totemCrystalMat.dispose();
      s.totemRingMat.dispose();
    }
    for (let i = 0; i < this.dungeonPillars.length; i++) {
      const p = this.dungeonPillars[i];
      p.crystalMat.dispose();
      p.ringMat.dispose();
    }
    this.sealCrystalMat.dispose();
    this.sealHaloMat.dispose();
    this.object3D.clear();
  }

  // --- Internal puzzle state transitions ------------------------------------

  private triggerOutdoorNodeHit(idx: number, dirX: number, dirZ: number): void {
    const slot = this.outdoorSlots[idx];
    if (!slot || !slot.active) return;

    if (this.outdoorKind === 'moon_lanterns') {
      if (this.outdoorSolved) return;

      const wasAlreadyLit = slot.solvedState;
      slot.solvedState = true;
      slot.burnTimer = MOON_LANTERN_BURN_DURATION;
      slot.hitFlash = 0.35;
      slot.lightSource.intensity = 15.0;
      this.callbacks.onSpawnShockwave(slot.x, slot.z, 1.0, 0.76, 0.34);
      this.callbacks.onSpawnHitSparks(slot.x, slot.z, 1.35, dirX, dirZ, 6);
      this.callbacks.onCameraPulse(dirX, dirZ, 0.10);

      if (wasAlreadyLit) {
        this.callbacks.onChime(600);
        this.callbacks.onToast('Moon-Lantern stoked — burn timer refreshed (13.5s)!');
        return;
      }

      let litCount = 0;
      for (let i = 0; i < L1_LANTERN_FRACTIONS.length; i++) {
        if (this.outdoorSlots[i].solvedState) litCount++;
      }

      if (litCount >= L1_LANTERN_FRACTIONS.length) {
        this.outdoorSolved = true;
        const restored = this.callbacks.onRestoreFlask();
        this.callbacks.onChime(660, 1046);
        this.callbacks.onToast(
          restored
            ? 'The Five Moon-Lanterns burn as one (+1 Flask) — "The frostbound seal stirs beneath the keep."'
            : 'The Five Moon-Lanterns burn as one — "The frostbound seal stirs beneath the keep."',
        );
        this.callbacks.onLoreHint(
          'THE FIVE MOON-LANTERNS',
          'Steady amber defies the midnight gale. "The frostbound seal stirs beneath the keep."',
          slot.x,
          slot.z,
          false,
        );
      } else {
        this.callbacks.onChime(500 + litCount * 95);
        this.callbacks.onToast(`Moon-Lantern lit (${litCount}/5) — light all 5 before the wind snuffs them!`);
      }
      return;
    }

    if (this.outdoorKind === 'blight_totems') {
      if (this.outdoorSolved || slot.solvedState) return;

      const expectedIdx = this.activeTotemOrder[this.l2TotemProgress];
      if (idx !== expectedIdx) {
        // Out-of-order strike: crimson backlash shockwave + ground hazard + reform all 4 totems.
        this.callbacks.onSpawnShockwave(slot.x, slot.z, 1.0, 0.20, 0.22);
        this.callbacks.onSpawnHitSparks(slot.x, slot.z, 1.75, dirX, dirZ, 7);
        this.callbacks.onSpawnGroundHazard?.(slot.x, slot.z, BLIGHT_BACKLASH_HAZARD_RADIUS);
        this.callbacks.onCameraPulse(dirX, dirZ, 0.18);
        this.reformBlightTotems('Wrong resonance order — crimson backlash reforms the Blight Totems!');
        return;
      }

      slot.solvedState = true;
      slot.totemCrystal.visible = false;
      slot.lightSource.intensity = 0;
      slot.hitFlash = 0.35;
      if (this.l2TotemProgress === 0) {
        this.blightWindowTimer = BLIGHT_WINDOW_DURATION;
      }
      this.l2TotemProgress++;

      this.callbacks.onSpawnShockwave(slot.x, slot.z, 0.48, 0.98, 0.56);
      this.callbacks.onSpawnHitSparks(slot.x, slot.z, 1.75, dirX, dirZ, 7);
      this.callbacks.onCameraPulse(dirX, dirZ, 0.14);

      if (this.l2TotemProgress >= this.activeTotemOrder.length) {
        this.outdoorSolved = true;
        this.blightWindowTimer = 0;
        this.callbacks.onL2GloomPurged();
        const restored = this.callbacks.onRestoreFlask();
        this.callbacks.onChime(700, 1120);
        this.callbacks.onToast(
          restored
            ? 'Resonance Blight Totems purged (+1 Flask) — "The waking root answers beneath the orchard."'
            : 'Resonance Blight Totems purged — "The waking root answers beneath the orchard."',
        );
        this.callbacks.onLoreHint(
          'THE FOUR RESONANCE TOTEMS',
          'The deadwood gloom recedes. "The waking root answers beneath the orchard."',
          slot.x,
          slot.z,
          false,
        );
      } else {
        this.callbacks.onChime(560 + this.l2TotemProgress * 125);
        this.callbacks.onToast(
          `Resonance Totem purged (${this.l2TotemProgress}/4) — ${this.blightWindowTimer.toFixed(1)}s left! Strike the emerald beacon!`,
        );
      }
    }
  }

  private reformBlightTotems(toastMessage: string): void {
    this.blightWindowTimer = 0;
    this.l2TotemProgress = 0;
    for (let i = 0; i < L2_TOTEM_FRACTIONS.length; i++) {
      const s = this.outdoorSlots[i];
      if (!s.active) continue;
      s.solvedState = false;
      s.totemCrystal.visible = true;
      s.reformFlash = 0.65;
      s.lightSource.intensity = 0;
    }
    this.callbacks.onErrorBuzz();
    this.callbacks.onToast(toastMessage);
  }

  private triggerDungeonPillarHit(
    idx: number,
    dirX: number,
    dirZ: number,
    isDeflectedOrb: boolean,
  ): void {
    const pillar = this.dungeonPillars[idx];
    if (!pillar || !pillar.active || this.dungeonSolved) return;

    if (this.dungeonKind === 'frostbound_seed') {
      if (pillar.chargeLevel >= 2) return;
      if (!this.l1TrialActive) {
        this.l1TrialActive = true;
        this.l1OrbTimer = 0.85;
        this.l1VolleyCount = 0;
      }
      this.callbacks.onSpawnHitSparks(pillar.x, pillar.z, 1.8, dirX, dirZ, 6);
      this.callbacks.onCameraPulse(dirX, dirZ, 0.10);
      this.applyL1PillarCharge(idx, isDeflectedOrb);
      return;
    }

    if (this.dungeonKind === 'waking_root') {
      if (this.l2RoundAdvanceTimer > 0) return;

      if (!this.l2AwaitingInput && !this.l2DemoPlaying) {
        this.callbacks.onToast('Interact [E] with the central pedestal to awaken the rune sequence.');
        this.callbacks.onChime(440);
        return;
      }
      if (this.l2DemoPlaying) {
        this.l2DemoPlaying = false;
        this.l2AwaitingInput = true;
        const hazardInterval = L2_ROUND_HAZARD_INTERVAL[this.l2RoundIndex];
        if (hazardInterval > 0 && this.l2HazardTimer <= 0) {
          this.l2HazardTimer = hazardInterval * 0.65;
        }
      }

      this.callbacks.onSpawnHitSparks(pillar.x, pillar.z, 1.8, dirX, dirZ, 6);
      this.callbacks.onCameraPulse(dirX, dirZ, 0.10);

      const seq = this.activeL2Rounds[this.l2RoundIndex];
      const expectedIdx = seq[this.l2InputIndex];
      if (idx === expectedIdx) {
        pillar.chargeLevel = 2;
        pillar.lockedPermanent = true;
        pillar.flashTimer = 0.55;
        this.callbacks.onSpawnShockwave(pillar.x, pillar.z, 0.72, 1.0, 0.62);
        this.l2InputIndex++;

        if (this.l2InputIndex >= seq.length) {
          if (this.l2RoundIndex < this.activeL2Rounds.length - 1) {
            const completedRound = this.l2RoundIndex + 1;
            this.l2RoundIndex++;
            this.l2AwaitingInput = false;
            this.l2InputIndex = 0;
            this.l2HazardTimer = 0;
            this.l2RoundAdvanceTimer = L2_ROUND_ADVANCE_DELAY;
            this.callbacks.onClearTrialOrbs();

            for (let i = 0; i < DUNGEON_PILLAR_COUNT; i++) {
              this.dungeonPillars[i].flashTimer = 0.55;
            }
            this.callbacks.onSpawnShockwave(this.pedestalX, this.pedestalZ, 0.72, 1.0, 0.64);
            this.callbacks.onChime(680, 1046);
            this.callbacks.onToast(`Round ${completedRound}/3 complete — watch the next sequence!`);
          } else {
            this.solveDungeonChamber('l2');
          }
        } else {
          this.callbacks.onChime(560 + this.l2InputIndex * 115);
          this.callbacks.onToast(
            `Waking Root (Round ${this.l2RoundIndex + 1}/3) — Rune ${this.l2InputIndex}/${seq.length} attuned`,
          );
        }
      } else {
        // Wrong pillar: flash all 5 crimson, spawn warning hazard at wrong pillar, reset ONLY current round's input.
        for (let i = 0; i < DUNGEON_PILLAR_COUNT; i++) {
          const p = this.dungeonPillars[i];
          p.chargeLevel = 0;
          p.lockedPermanent = false;
          p.errorFlashTimer = 0.60;
        }
        this.l2InputIndex = 0;
        this.callbacks.onErrorBuzz();
        this.callbacks.onSpawnShockwave(pillar.x, pillar.z, 1.0, 0.24, 0.26);
        this.callbacks.onSpawnGroundHazard?.(pillar.x, pillar.z, L2_WRONG_PILLAR_HAZARD_RADIUS);
        this.callbacks.onToast(
          `Wrong rune (Round ${this.l2RoundIndex + 1}/3) — press [E] at the pedestal to replay this round's sequence.`,
        );
      }
    }
  }

  private applyL1PillarCharge(idx: number, instantFullLock: boolean): void {
    const pillar = this.dungeonPillars[idx];
    if (!pillar || !pillar.active || this.dungeonSolved || pillar.chargeLevel >= 2) return;

    if (instantFullLock || pillar.chargeLevel === 1) {
      pillar.chargeLevel = 2;
      pillar.lockedPermanent = true;
      pillar.decayTimer = 0;
      pillar.flashTimer = 0.58;
      this.callbacks.onSpawnShockwave(pillar.x, pillar.z, 0.60, 0.98, 1.0);
    } else {
      pillar.chargeLevel = 1;
      pillar.lockedPermanent = false;
      pillar.decayTimer = L1_HALF_CHARGE_DECAY;
      pillar.flashTimer = 0.36;
      this.callbacks.onSpawnShockwave(pillar.x, pillar.z, 0.42, 0.80, 0.92);
      this.callbacks.onChime(520);
      this.callbacks.onToast('Frostbound Pillar half-charged (1/2) — strike again within 9.5s or Parry to lock!');
      return;
    }

    let lockedCount = 0;
    for (let i = 0; i < DUNGEON_PILLAR_COUNT; i++) {
      if (this.dungeonPillars[i].chargeLevel >= 2) lockedCount++;
    }

    if (lockedCount >= DUNGEON_PILLAR_COUNT) {
      this.solveDungeonChamber('l1');
    } else {
      this.callbacks.onChime(600 + lockedCount * 105);
      this.callbacks.onToast(`Frostbound Rune locked (${lockedCount}/5)`);
    }
  }

  private startL2RoundDemo(roundIdx: number, showIntroToast: boolean): void {
    for (let i = 0; i < DUNGEON_PILLAR_COUNT; i++) {
      const p = this.dungeonPillars[i];
      p.chargeLevel = 0;
      p.lockedPermanent = false;
      p.decayTimer = 0;
      p.flashTimer = 0;
      p.errorFlashTimer = 0;
    }
    this.l2RoundIndex = roundIdx;
    this.l2DemoPlaying = true;
    this.l2AwaitingInput = false;
    this.l2DemoStep = 0;
    this.l2DemoTimer = 0.28;
    this.l2InputIndex = 0;
    this.l2HazardTimer = 0;
    this.callbacks.onSpawnShockwave(this.pedestalX, this.pedestalZ, 0.74, 0.98, 0.58);
    if (showIntroToast) {
      const seqLen = this.activeL2Rounds[roundIdx].length;
      const hazardNote = roundIdx > 0 ? ' Dodge blight eruptions while attuning!' : '';
      this.callbacks.onToast(
        `Trial of the Waking Root — Round ${roundIdx + 1}/3: Watch the ${seqLen}-pillar sequence...${hazardNote}`,
      );
    }
  }

  private solveDungeonChamber(seal: SealKey): void {
    this.dungeonSolved = true;
    this.l1TrialActive = false;
    this.l2DemoPlaying = false;
    this.l2AwaitingInput = false;
    this.l2RoundAdvanceTimer = 0;
    this.l2HazardTimer = 0;
    this.callbacks.onClearTrialOrbs();

    for (let i = 0; i < DUNGEON_PILLAR_COUNT; i++) {
      const p = this.dungeonPillars[i];
      p.chargeLevel = 2;
      p.lockedPermanent = true;
      p.decayTimer = 0;
      p.flashTimer = 0.65;
    }

    if (seal === 'l1') {
      this.callbacks.onSpawnShockwave(this.pedestalX, this.pedestalZ, 1.0, 0.94, 0.76);
      this.callbacks.onChime(784, 1175);
      this.callbacks.onSealClaimed('l1');
      this.callbacks.onToast('Seal I Claimed — The Frostbound Seed.');
    } else {
      this.callbacks.onSpawnShockwave(this.pedestalX, this.pedestalZ, 0.72, 1.0, 0.64);
      this.callbacks.onChime(784, 1318);
      this.callbacks.onSealClaimed('l2');
      this.callbacks.onToast('Seal II Claimed — The Waking Root.');
    }
  }
}
