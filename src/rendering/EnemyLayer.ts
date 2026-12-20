import * as THREE from 'three';
import type { FrameContext, IRenderLayer } from '../core/types';
import type { TerrainGrid } from '../core/TerrainGrid';
import {
  CLASH_SPARK_DURATION,
  ENEMY_HIT_FLASH_DURATION,
  ENEMY_HIT_FLINCH_DURATION,
  MAX_BLIGHT_CLONES,
  MAX_CLASH_RINGS,
  MAX_PARRY_SPARKS,
  MAX_SHOCKWAVES,
  MELEE_TELEGRAPH_GLINT_WINDOW,
} from '../core/EnemyManager';
import type { Enemy, EnemyManager } from '../core/EnemyManager';
import { ENEMY_MODEL_FACTORIES, type EnemyAssetId } from './Enemies';
import {
  getRoninCrescentSlashArcGeometry,
  type ArticulatedRig,
  type RigAnimationParams,
  type RigAnimationState,
} from './ArticulatedRig';
import type { RoninRig } from './Lvl2';
import { disposeModelTree, setCastShadow } from './modelUtils';
import { applyV2SurfacePatch, type ProceduralNormalKind } from './ProceduralNormals';

/** Unified Electric Cyan (#7ef2ff, ~0.86 luma <= 1.1) parryable telegraph cue for ALL enemies & bosses. */
const GLINT_PARRY_CYAN_HEX = 0x7ef2ff;
/** Bright Electric Cyan-White (#d6fbff) parry clash spark/ring core. */
const PARRY_CLASH_BRIGHT_HEX = 0xd6fbff;
/** Unified Deep Crimson (#ff3b2f) unparryable gap-closer / slam / beam / cast telegraph cue. */
const TELEGRAPH_CRIMSON_HEX = 0xff3b2f;
/** Bright orange-crimson detonation accent (#ff6338) for high-spectacle unparryable casts. */
const TELEGRAPH_CRIMSON_CORE_HEX = 0xff6338;
/** Cool Silver-White (#dce8f5) non-damaging utility pushback cue (pushback_pulse / Pommel Shove). */
const UTILITY_SILVER_HEX = 0xdce8f5;
/** Desaturated ash-grey (#5a6360) silhouette & dull blade color for Blind Gardener Blight Clones. */
const CLONE_ASH_COLOR = new THREE.Color(0x5a6360);
const CLONE_ASH_EMISSIVE = new THREE.Color(0x161c1a);
const HIT_FLASH_ALBEDO = new THREE.Color(0xf0f7ff);
const PARRY_SPARK_COLOR = new THREE.Color(GLINT_PARRY_CYAN_HEX);
const PARRY_CLASH_COLOR_A = new THREE.Color(GLINT_PARRY_CYAN_HEX);
const PARRY_CLASH_COLOR_B = new THREE.Color(PARRY_CLASH_BRIGHT_HEX);
/** High-contrast cyan-silver melee hit spark color (#dcf7ff, luma <= 1.0). */
const HIT_SPARK_COLOR = new THREE.Color(0xdcf7ff);

/** Build a sharp 4-point crossed star geometry readable at 2x ASCII character density. */
function createWindupGlintStarGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const pushDiamond = (
    rx: number,
    ry: number,
    rz: number,
    ux: number,
    uy: number,
    uz: number,
    len: number,
    halfW: number,
  ): void => {
    // 2 triangles forming a diamond spike along ±r, width along ±u
    const tipAx = rx * len;
    const tipAy = ry * len;
    const tipAz = rz * len;
    const tipBx = -tipAx;
    const tipBy = -tipAy;
    const tipBz = -tipAz;
    const sideAx = ux * halfW;
    const sideAy = uy * halfW;
    const sideAz = uz * halfW;
    const sideBx = -sideAx;
    const sideBy = -sideAy;
    const sideBz = -sideAz;
    positions.push(
      tipAx, tipAy, tipAz,
      sideAx, sideAy, sideAz,
      sideBx, sideBy, sideBz,
      tipBx, tipBy, tipBz,
      sideBx, sideBy, sideBz,
      sideAx, sideAy, sideAz,
    );
  };

  // XY vertical & horizontal spikes + XZ depth cross so the star reads from the tilted 3/4 camera.
  pushDiamond(1, 0, 0, 0, 1, 0, 0.56, 0.11);
  pushDiamond(0, 1, 0, 1, 0, 0, 0.56, 0.11);
  pushDiamond(0, 0, 1, 0, 1, 0, 0.44, 0.10);
  pushDiamond(0.707, 0.707, 0, -0.707, 0.707, 0, 0.34, 0.08);
  pushDiamond(-0.707, 0.707, 0, 0.707, 0.707, 0, 0.34, 0.08);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  return geo;
}

/** Per-archetype local weapon/shoulder anchor offset for the windup glint star. */
function setWeaponGlintOffset(assetId: string, out: THREE.Vector3): void {
  switch (assetId) {
    case 'hollow_husk':
      out.set(0.42, 1.38, 0.42);
      break;
    case 'blight_stalker':
      out.set(0.32, 1.32, 0.46);
      break;
    case 'ash_caster':
      out.set(0.36, 1.62, 0.42);
      break;
    case 'colonnade_lancer':
      out.set(0.38, 1.56, 0.52);
      break;
    case 'hollow_sentinel':
      out.set(0.58, 1.66, 0.52);
      break;
    case 'blind_gardener':
      out.set(0.42, 1.54, 0.56);
      break;
    case 'spire_vanguard':
      out.set(0.48, 1.74, 0.60);
      break;
    case 'pale_sovereign':
      out.set(0.54, 1.76, 0.56);
      break;
    case 'castle_warden':
      out.set(0.62, 1.54, 0.44);
      break;
    case 'the_ronin':
      out.set(0.42, 1.38, 0.44);
      break;
    case 'blight_sentinel':
      out.set(0.46, 1.32, 0.34);
      break;
    case 'spore_spitter':
      out.set(0, 1.46, 0.14);
      break;
    default:
      out.set(0.35, 1.15, 0.32);
      break;
  }
}

interface EnemyMaterialRef {
  mat: THREE.MeshStandardMaterial | THREE.MeshPhongMaterial;
  baseColor: THREE.Color;
  baseEmissive: THREE.Color;
  baseIntensity: number;
  isBlade?: boolean;
}

interface EnemyModelEntry {
  id: string;
  assetId: string;
  model: THREE.Group;
  rig?: ArticulatedRig;
  prevYaw: number;
  hasYawInit: boolean;
  materials: EnemyMaterialRef[];
  glintRing: THREE.Mesh;
  glintStar: THREE.Mesh;
}

interface BlightCloneVisual {
  model: THREE.Group;
  rig?: ArticulatedRig;
  materials: Array<THREE.MeshStandardMaterial | THREE.MeshPhongMaterial>;
  glintRing: THREE.Mesh;
  prevYaw: number;
  hasYawInit: boolean;
}

interface SunBannerVisual {
  group: THREE.Group;
  pennant: THREE.Mesh;
  baseRing: THREE.Mesh;
  materials: EnemyMaterialRef[];
}

/**
 * Spawns real 3D enemy models directly in the world scene, facing their
 * movement/target direction, with ASCII-readable windup glint stars, coiled
 * pullback poses, 2-frame hit flashes, and pre-allocated parry spark bursts.
 */
export class EnemyLayer implements IRenderLayer {
  public readonly object3D = new THREE.Group();

  private readonly manager: EnemyManager;
  private terrain: TerrainGrid | null = null;
  private readonly entries = new Map<string, EnemyModelEntry>();
  private readonly seenIds = new Set<string>();
  private readonly staleIds: string[] = [];

  private readonly projectileGeometry = new THREE.SphereGeometry(0.32, 8, 6);
  private readonly projectileMeshes: THREE.Mesh[] = [];
  private readonly friendlyProjectileGeometry = new THREE.SphereGeometry(0.22, 8, 6);
  private readonly friendlyProjectileMeshes: THREE.Mesh[] = [];
  private readonly ringGeometry = new THREE.RingGeometry(0.46, 0.62, 24);
  private readonly glintStarGeometry = createWindupGlintStarGeometry();
  private readonly clashMeshes: THREE.Mesh[] = [];
  private readonly shockwaveMeshes: THREE.Mesh[] = [];
  // Pre-allocated Boss 2 (Blind Gardener) 3-clone ash-grey pool & Boss 4/5 Sun-Banner (zero runtime allocs).
  private readonly blightCloneVisuals: BlightCloneVisual[] = [];
  private readonly sunBannerVisual: SunBannerVisual;
  // Pre-allocated Boss 3 (The Ronin) crimson-amber crescent slash-arc mesh (#ff6b4a outer, #ffd28a inner, 0 allocs).
  private readonly roninSlashArcMat: THREE.MeshBasicMaterial;
  private readonly roninSlashArcMesh: THREE.Mesh;
  private roninSlashArcActiveThisFrame = false;

  // Pre-allocated 1-draw-call InstancedMesh for parry & directional melee hit sparks (zero allocations).
  private readonly sparkGeometry = new THREE.BoxGeometry(0.06, 0.06, 1.0);
  private readonly sparkMaterial = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    toneMapped: false,
  });
  private readonly parrySparkMesh: THREE.InstancedMesh;
  private hadActiveSparks = false;

  // Scratch math objects for zero-allocation spark matrix updates.
  private readonly sparkMatScratch = new THREE.Matrix4();
  private readonly sparkPosScratch = new THREE.Vector3();
  private readonly sparkQuatScratch = new THREE.Quaternion();
  private readonly sparkScaleScratch = new THREE.Vector3();
  private readonly sparkDirScratch = new THREE.Vector3();
  private readonly sparkAxisZ = new THREE.Vector3(0, 0, 1);
  private readonly rigAnimScratch: RigAnimationParams = {
    dt: 1 / 60,
    speedRatio: 0,
    turnRate: 0,
    state: 'idle',
    stateProgress: 0,
  };
  private readonly bossRigStateScratch: { state: RigAnimationState; progress: number } = {
    state: 'idle',
    progress: 0,
  };

  constructor(manager: EnemyManager) {
    this.manager = manager;

    // Pre-allocate clash ring & shockwave meshes so parries/bosses allocate zero meshes mid-combat.
    for (let i = 0; i < MAX_CLASH_RINGS; i++) {
      this.clashMeshes.push(this.createRingMesh(GLINT_PARRY_CYAN_HEX));
    }
    for (let i = 0; i < MAX_SHOCKWAVES; i++) {
      this.shockwaveMeshes.push(this.createRingMesh(0xffffff));
    }

    this.parrySparkMesh = new THREE.InstancedMesh(
      this.sparkGeometry,
      this.sparkMaterial,
      MAX_PARRY_SPARKS,
    );
    this.parrySparkMesh.castShadow = false;
    this.parrySparkMesh.receiveShadow = false;
    this.parrySparkMesh.frustumCulled = false;
    this.parrySparkMesh.visible = false;
    this.sparkScaleScratch.set(0, 0, 0);
    this.sparkPosScratch.set(0, -100, 0);
    this.sparkQuatScratch.identity();
    this.sparkMatScratch.compose(
      this.sparkPosScratch,
      this.sparkQuatScratch,
      this.sparkScaleScratch,
    );
    for (let i = 0; i < MAX_PARRY_SPARKS; i++) {
      this.parrySparkMesh.setMatrixAt(i, this.sparkMatScratch);
      this.parrySparkMesh.setColorAt(i, PARRY_SPARK_COLOR);
    }
    this.parrySparkMesh.instanceMatrix.needsUpdate = true;
    if (this.parrySparkMesh.instanceColor) {
      this.parrySparkMesh.instanceColor.needsUpdate = true;
    }
    this.object3D.add(this.parrySparkMesh);

    // Pre-allocate 3 desaturated ash-grey Blind Gardener clone rigs (shared cached geometries, 0 runtime allocs).
    for (let i = 0; i < MAX_BLIGHT_CLONES; i++) {
      this.blightCloneVisuals.push(this.createBlightCloneVisual(i));
    }

    // Pre-allocate 1 destructible golden Sun-Banner visual for Spire Vanguard / Pale Sovereign (0 runtime allocs).
    this.sunBannerVisual = this.createSunBannerVisual();

    // Pre-allocate The Ronin's sweeping crimson-amber crescent slash-arc mesh (#ff6b4a outer / #ffd28a inner, <= 1.05 luma).
    this.roninSlashArcMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      vertexColors: true,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    this.roninSlashArcMesh = new THREE.Mesh(
      getRoninCrescentSlashArcGeometry(),
      this.roninSlashArcMat,
    );
    this.roninSlashArcMesh.name = 'ronin_crescent_slash_arc';
    this.roninSlashArcMesh.castShadow = false;
    this.roninSlashArcMesh.receiveShadow = false;
    this.roninSlashArcMesh.frustumCulled = false;
    this.roninSlashArcMesh.visible = false;
    this.roninSlashArcMesh.userData.sharedGeometry = true;
    this.roninSlashArcMesh.userData.isEmissive = true;
    this.roninSlashArcMesh.userData.skipDepthPrepass = true;
    this.object3D.add(this.roninSlashArcMesh);
  }

  public setTerrain(terrain: TerrainGrid | null): void {
    this.terrain = terrain;
  }

  private sampleGroundY(x: number, y: number): number {
    if (!this.terrain) return 0;
    return Math.max(-0.48, this.terrain.getHeightAt(x, y));
  }

  public update(ctx: FrameContext): void {
    this.updateEnemies(ctx);
    this.updateBlightClones(ctx);
    this.updateSunBanner(ctx);
    this.updateProjectiles(ctx);
    this.updateFriendlyProjectiles(ctx);
    this.updateClashes();
    this.updateParrySparks();
    this.updateShockwaves();
  }

  /**
   * Temporarily expose pooled combat VFX meshes (`parrySparkMesh`, 1 clash ring, 1 shockwave,
   * 1 pre-allocated Blight Clone, and the Sun-Banner) during `Engine.warmupShaders()` so WebGL
   * compiles their instanced & overrideMaterial shaders behind the black transition curtain.
   */
  public setWarmupVisible(warmup: boolean): void {
    if (warmup) {
      this.parrySparkMesh.count = Math.max(1, this.parrySparkMesh.count);
      this.parrySparkMesh.visible = true;
      if (this.clashMeshes.length > 0) {
        this.clashMeshes[0].position.set(0, -100, 0);
        this.clashMeshes[0].scale.setScalar(0.001);
        this.clashMeshes[0].visible = true;
      }
      if (this.shockwaveMeshes.length > 0) {
        this.shockwaveMeshes[0].position.set(0, -100, 0);
        this.shockwaveMeshes[0].scale.setScalar(0.001);
        this.shockwaveMeshes[0].visible = true;
      }
      if (this.blightCloneVisuals.length > 0) {
        this.blightCloneVisuals[0].model.position.set(0, -100, 0);
        this.blightCloneVisuals[0].model.scale.setScalar(0.001);
        this.blightCloneVisuals[0].model.visible = true;
      }
      this.sunBannerVisual.group.position.set(0, -100, 0);
      this.sunBannerVisual.group.scale.setScalar(0.001);
      this.sunBannerVisual.group.visible = true;
      this.roninSlashArcMat.opacity = 0.01;
      this.roninSlashArcMesh.position.set(0, -100, 0);
      this.roninSlashArcMesh.scale.setScalar(0.001);
      this.roninSlashArcMesh.visible = true;
    } else {
      if (!this.hadActiveSparks) this.parrySparkMesh.count = 0;
      this.parrySparkMesh.visible = this.hadActiveSparks;
      if (this.clashMeshes.length > 0) this.clashMeshes[0].visible = false;
      if (this.shockwaveMeshes.length > 0) this.shockwaveMeshes[0].visible = false;
      if (this.blightCloneVisuals.length > 0) {
        this.blightCloneVisuals[0].model.visible = false;
        this.blightCloneVisuals[0].model.scale.setScalar(1.24);
      }
      this.sunBannerVisual.group.visible = this.manager.getSunBanner().active;
      this.sunBannerVisual.group.scale.setScalar(1);
      this.roninSlashArcMesh.visible = false;
      this.roninSlashArcMat.opacity = 0;
    }
  }

  public dispose(): void {
    for (const entry of this.entries.values()) {
      this.disposeEntry(entry);
    }
    this.entries.clear();
    for (let i = 0; i < this.blightCloneVisuals.length; i++) {
      const cv = this.blightCloneVisuals[i];
      this.object3D.remove(cv.model);
      this.object3D.remove(cv.glintRing);
      (cv.glintRing.material as THREE.Material).dispose();
      disposeModelTree(cv.model);
    }
    this.blightCloneVisuals.length = 0;
    this.object3D.remove(this.sunBannerVisual.group);
    disposeModelTree(this.sunBannerVisual.group);
    this.object3D.remove(this.roninSlashArcMesh);
    this.roninSlashArcMat.dispose();
    for (const mesh of this.projectileMeshes) {
      (mesh.material as THREE.Material).dispose();
    }
    this.projectileMeshes.length = 0;
    for (const mesh of this.friendlyProjectileMeshes) {
      (mesh.material as THREE.Material).dispose();
    }
    this.friendlyProjectileMeshes.length = 0;
    for (const mesh of this.clashMeshes) {
      (mesh.material as THREE.Material).dispose();
    }
    this.clashMeshes.length = 0;
    for (const mesh of this.shockwaveMeshes) {
      (mesh.material as THREE.Material).dispose();
    }
    this.shockwaveMeshes.length = 0;
    this.parrySparkMesh.dispose();
    this.sparkGeometry.dispose();
    this.sparkMaterial.dispose();
    this.projectileGeometry.dispose();
    this.friendlyProjectileGeometry.dispose();
    this.ringGeometry.dispose();
    this.glintStarGeometry.dispose();
    this.object3D.clear();
  }

  // --- Per-frame updates -----------------------------------------------------

  private updateEnemies(ctx: FrameContext): void {
    const enemies = this.manager.getEnemies();
    const seen = this.seenIds;
    seen.clear();
    this.roninSlashArcActiveThisFrame = false;

    for (let i = 0; i < enemies.length; i++) {
      const enemy = enemies[i];
      if (enemy.hp <= 0) continue;
      seen.add(enemy.id);
      let entry = this.entries.get(enemy.id);
      if (!entry) {
        entry = this.createEntry(enemy.id, enemy.assetId, enemy.tintHex, enemy.emissiveHex);
        this.entries.set(enemy.id, entry);
      } else if (entry.assetId !== enemy.assetId) {
        this.disposeEntry(entry);
        entry = this.createEntry(enemy.id, enemy.assetId, enemy.tintHex, enemy.emissiveHex);
        this.entries.set(enemy.id, entry);
      }
      this.applyEnemy(entry, enemy, ctx);
    }

    if (!this.roninSlashArcActiveThisFrame && this.roninSlashArcMesh.visible) {
      this.roninSlashArcMesh.visible = false;
      this.roninSlashArcMat.opacity = 0;
    }

    if (this.entries.size > seen.size) {
      const stale = this.staleIds;
      stale.length = 0;
      for (const id of this.entries.keys()) {
        if (!seen.has(id)) stale.push(id);
      }
      for (let i = 0; i < stale.length; i++) {
        const id = stale[i];
        const entry = this.entries.get(id);
        if (entry) this.disposeEntry(entry);
        this.entries.delete(id);
      }
    }
  }

  private applyEnemy(entry: EnemyModelEntry, enemy: Enemy, ctx: FrameContext): void {
    const model = entry.model;
    const groundY = this.sampleGroundY(enemy.x, enemy.y);

    // Face movement, south during composed pre-arena standoff, or the player when stationary.
    let fx = enemy.vx;
    let fy = enemy.vy;
    let fLen = Math.hypot(fx, fy);
    if (fLen < 0.001) {
      if (enemy.bossController?.isWaitingAtCenter) {
        // Calmly face south toward the approaching player (-Y in 2D => +Z in Three.js).
        fx = 0;
        fy = -1;
        fLen = 1;
      } else {
        fx = ctx.playerPos.x - enemy.x;
        fy = ctx.playerPos.y - enemy.y;
        fLen = Math.hypot(fx, fy) || 1;
      }
    }
    const fwdX = fx / fLen;
    const fwdY = fy / fLen;
    const targetYaw = Math.atan2(fx, -fy);
    const dt = ctx.dt > 0 ? Math.min(ctx.dt, 0.05) : 1 / 60;
    if (!entry.hasYawInit) {
      model.rotation.y = targetYaw;
      entry.prevYaw = targetYaw;
      entry.hasYawInit = true;
    } else {
      let yawDelta = targetYaw - model.rotation.y;
      while (yawDelta > Math.PI) yawDelta -= Math.PI * 2;
      while (yawDelta < -Math.PI) yawDelta += Math.PI * 2;
      const yawRate = enemy.state === 'attack' ? 18 : 12;
      model.rotation.y += yawDelta * (1 - Math.exp(-yawRate * dt));
    }

    // Unified Telegraph Color Language (all clamped safely <= 1.1 luminance):
    // - PARRYABLE = Electric Cyan (#7ef2ff)
    // - UNPARRYABLE = Deep Crimson (#ff3b2f)
    // - NON-DAMAGING UTILITY = Cool Silver-White (#dce8f5)
    const telegraph = enemy.state === 'telegraph';
    const attacking = enemy.state === 'attack';
    const cloneVanishing = enemy.bossController?.isCloneVanishing === true;
    const shadowStepVanishing = enemy.bossController?.isShadowStepVanishing === true;
    const inQteClash = enemy.bossController?.isInQteClash === true;
    const blinking = enemy.state === 'blink_out' || cloneVanishing || shadowStepVanishing;
    const phaseTransition = enemy.state === 'phase_transition';
    const isUtilityPulse = enemy.bossController?.isCurrentMoveUtilityPulse === true;
    const isParryableMove = enemy.bossController
      ? enemy.bossController.isCurrentMoveParryable
      : enemy.nextCastParryable !== false;
    const isCrimsonToAmber = enemy.bossController ? enemy.bossController.isCurrentMoveCrimsonToAmber : false;
    const isCrimsonGoldCast =
      (telegraph || attacking) && enemy.bossController?.isCurrentMoveCrimsonGoldCast === true;
    const isSkyJoustCyan = enemy.bossController?.isSkyJoustCyanGlint === true;
    const isCounterRiposte = enemy.bossController?.isCurrentMoveCounterRiposte === true;
    const isBackstabGlint = enemy.bossController?.isCurrentMoveBackstabGlint === true;
    const telegraphPulse = 0.5 + 0.5 * Math.sin(ctx.elapsed * 24);
    const glintWindow =
      isCounterRiposte || isBackstabGlint
        ? Math.max(MELEE_TELEGRAPH_GLINT_WINDOW, enemy.telegraphDuration ?? 0.44)
        : MELEE_TELEGRAPH_GLINT_WINDOW;
    const glint =
      !blinking &&
      !inQteClash &&
      !isSkyJoustCyan &&
      !isUtilityPulse &&
      telegraph &&
      isParryableMove &&
      enemy.stateTimer <= glintWindow;
    const utilityTelegraph = !blinking && !inQteClash && !isSkyJoustCyan && isUtilityPulse && (telegraph || attacking);
    const unparryableTelegraph =
      !blinking &&
      !inQteClash &&
      !isSkyJoustCyan &&
      !isUtilityPulse &&
      telegraph &&
      (!isParryableMove || (isCrimsonToAmber && !glint));
    const glintNorm = glint
      ? Math.max(0, Math.min(1, 1 - enemy.stateTimer / glintWindow))
      : 0;
    // Build smoothly to full crescendo right at the peak of windup (glintNorm -> 1.0).
    const glintBuild = glint ? Math.sin(glintNorm * Math.PI * 0.5) : 0;
    const coilDur = Math.max(0.18, enemy.telegraphDuration ?? 0.48);
    const coilNorm = telegraph ? Math.max(0, Math.min(1, 1 - enemy.stateTimer / coilDur)) : 0;
    const blinkNorm = blinking
      ? Math.max(0, Math.min(1, 1 - enemy.stateTimer / Math.max(0.08, enemy.telegraphDuration ?? 0.22)))
      : 0;

    // Slight coiled pull-back pose along -facing during windup, forward lunge pitch on attack,
    // airborne elevation for Spire Vanguard Sky-Joust / Sun-Clock leap, and relaxed slouch in punish windows.
    const isRonin = enemy.assetId === 'the_ronin';
    const isBoss = enemy.bossController !== undefined || enemy.group === 'boss';
    const inPunishWindow = enemy.bossController?.isInPunishWindow === true;
    const hasRig = entry.rig !== undefined;
    const airY = enemy.bossController ? enemy.bossController.airHeightOffset : 0;
    const pullBack = telegraph && airY <= 0.1 ? coilNorm * (isRonin || hasRig ? 0.11 : 0.16) : 0;
    model.position.set(enemy.x - fwdX * pullBack, groundY + airY, -(enemy.y - fwdY * pullBack));
    model.rotation.x = hasRig
      ? 0
      : telegraph
        ? -(isRonin ? 0.08 : 0.22) * coilNorm
        : attacking
          ? isRonin
            ? 0.08
            : 0.24
          : inPunishWindow
            ? 0.16
            : 0;

    let baseScale = enemy.scaleOverride ?? 1.0;
    if (enemy.scaleOverride === undefined) {
      if (enemy.assetId === 'castle_warden') baseScale = 1.35;
    }
    if (blinking) {
      // Spectral vanish pinch-and-stretch during the 0.22s blink-out telegraph.
      const pinchXZ = Math.max(0.12, 1.0 - blinkNorm * 0.84);
      const stretchY = 1.0 + blinkNorm * 0.45;
      model.scale.set(baseScale * pinchXZ, baseScale * stretchY, baseScale * pinchXZ);
    } else if (telegraph && !hasRig) {
      // Subtle athletic crouch-coil compression before springing forward.
      const squashY = 1.0 - 0.08 * coilNorm;
      const expandXZ = 1.0 + 0.06 * coilNorm;
      model.scale.set(baseScale * expandXZ, baseScale * squashY, baseScale * expandXZ);
    } else {
      model.scale.setScalar(baseScale);
    }

    // 2-frame (~0.07s) silver-white hit flash / clamped #ffe6a8 telegraph glint / stagger / stun.
    const flash =
      enemy.hitFlashTimer > 0
        ? Math.min(1, enemy.hitFlashTimer / ENEMY_HIT_FLASH_DURATION)
        : 0;
    const staggered = enemy.staggerTimer > 0;
    const stunned = enemy.stunTimer > 0;
    const stunPulse = 0.6 + 0.4 * Math.sin(ctx.elapsed * 22);

    for (let i = 0; i < entry.materials.length; i++) {
      const ref = entry.materials[i];
      const mat = ref.mat;
      if (flash > 0) {
        // Crisp 2-frame (0.085s) bright silver-white rim/emissive flash readable even in dark ruins.
        mat.color.copy(ref.baseColor).lerp(HIT_FLASH_ALBEDO, flash * 0.88);
        mat.emissive.setRGB(0.92, 0.96, 1.0);
        mat.emissiveIntensity = Math.min(1.08, ref.baseIntensity + flash * 1.05);
      } else {
        mat.color.copy(ref.baseColor);
        if (phaseTransition) {
          // Invulnerable 0.85s phase-shift eruption aura (clamped <= 1.05 luminance).
          const pulse = 0.55 + 0.45 * Math.sin(ctx.elapsed * 26);
          mat.emissive.setRGB(1.0, 0.90, 0.62);
          mat.emissiveIntensity = Math.min(1.02, ref.baseIntensity + 0.45 + 0.48 * pulse);
        } else if (inQteClash) {
          // Slow-motion Iaido Clash QTE blade-lock electric-cyan / white pulse (clamped <= 1.06 luma).
          const qtePulse = 0.5 + 0.5 * Math.sin(ctx.elapsed * 32);
          mat.emissive.setRGB(0.55 + 0.40 * qtePulse, 0.94, 1.0);
          mat.emissiveIntensity = Math.min(1.06, ref.baseIntensity + (ref.isBlade ? 0.72 + 0.32 * qtePulse : 0.38 + 0.36 * qtePulse));
        } else if (blinking) {
          // Spectral ghostfire cyan-teal (ash caster), jade-ash (Blind Gardener), or crimson-white slash afterimage (Ronin Shadow-Step).
          if (shadowStepVanishing) {
            mat.emissive.setRGB(1.0, 0.36 + 0.58 * blinkNorm, 0.32 + 0.62 * blinkNorm);
          } else if (cloneVanishing) {
            mat.emissive.setRGB(0.36, 0.90, 0.60);
          } else {
            mat.emissive.setRGB(0.37, 0.95, 0.90);
          }
          mat.emissiveIntensity = Math.min(1.04, ref.baseIntensity + 0.45 + 0.58 * blinkNorm);
        } else if (isSkyJoustCyan) {
          // Unified Electric Cyan (#7ef2ff) anti-air parryable dive glint (clamped <= 1.06 luma).
          const cyanPulse = 0.72 + 0.28 * Math.sin(ctx.elapsed * 28);
          mat.emissive.setRGB(0.494, 0.949, 1.0);
          const boost = ref.isBlade ? 0.58 + 0.44 * cyanPulse : 0.36 + 0.42 * cyanPulse;
          mat.emissiveIntensity = Math.min(1.06, ref.baseIntensity + boost);
        } else if (utilityTelegraph) {
          // Cool Silver-White (#dce8f5) non-damaging utility pushback cue (pushback_pulse / Pommel Shove).
          const utilPulse = 0.65 + 0.35 * Math.sin(ctx.elapsed * 22);
          mat.emissive.setRGB(0.863, 0.910, 0.961);
          mat.emissiveIntensity = Math.min(1.02, ref.baseIntensity + 0.34 + 0.48 * utilPulse);
        } else if (isCrimsonGoldCast) {
          // Unified Deep Crimson (#ff3b2f) with bright orange-crimson core for lane_web & meteor_shower (clamped <= 1.04 luma).
          const cgMix = 0.5 + 0.5 * Math.sin(ctx.elapsed * 20);
          mat.emissive.setRGB(
            1.0,
            0.231 + 0.16 * cgMix,
            0.184 + 0.04 * cgMix,
          );
          mat.emissiveIntensity = Math.min(1.04, ref.baseIntensity + 0.42 + 0.46 * cgMix);
        } else if (telegraph) {
          if (unparryableTelegraph) {
            // Unified Deep Crimson (#ff3b2f) telegraph pulse on unparryable slams / gap-closers / casts.
            mat.emissive.setRGB(1.0, 0.231, 0.184);
            mat.emissiveIntensity = Math.min(1.02, ref.baseIntensity + 0.36 + telegraphPulse * 0.58);
          } else if (glint) {
            // Unified Electric Cyan (#7ef2ff) pre-zenith parry cue for ALL regular enemies & bosses (clamped <= 1.08 luma).
            mat.emissive.setRGB(0.494, 0.949, 1.0);
            const glintBoost = isBoss
              ? ref.isBlade
                ? 0.54 + 0.54 * glintBuild
                : 0.34 + 0.64 * glintBuild
              : 0.34 + 0.64 * glintBuild;
            mat.emissiveIntensity = Math.min(isBoss ? 1.08 : 1.04, ref.baseIntensity + glintBoost);
          } else {
            // Subtle Electric Cyan anticipation shimmer before the peak parry window opens.
            mat.emissive.setRGB(0.494, 0.949, 1.0);
            mat.emissiveIntensity = Math.min(0.58, ref.baseIntensity + telegraphPulse * 0.34);
          }
        } else if (staggered) {
          mat.emissive.setRGB(0.82, 0.88, 0.98);
          mat.emissiveIntensity = ref.baseIntensity + stunPulse * 0.55;
        } else if (stunned) {
          mat.emissive.setRGB(1.0, 0.8, 0.3);
          mat.emissiveIntensity = ref.baseIntensity + stunPulse * 0.6;
        } else {
          mat.emissive.copy(ref.baseEmissive);
          mat.emissiveIntensity = ref.baseIntensity;
          // The Ronin's burning crimson-amber blade intensifies slightly in Phase 2 (clamped <= 1.02).
          if (ref.isBlade && enemy.assetId === 'the_ronin') {
            const glow = enemy.roninGlow ?? 0;
            mat.emissiveIntensity = Math.min(1.02, ref.baseIntensity + glow * 0.22);
          } else if (ref.isBlade && enemy.assetId === 'blind_gardener') {
            // Readable visual tell: the REAL Blind Gardener retains bright jade-emerald glowing shears (#5cf29c, <= 1.02 luma).
            mat.emissive.setRGB(0.361, 0.949, 0.612);
            mat.emissiveIntensity = Math.min(1.02, Math.max(ref.baseIntensity, 0.88));
          } else if (
            ref.isBlade &&
            enemy.assetId === 'spire_vanguard' &&
            (enemy.bossController?.currentPhaseIndex ?? 0) >= 1
          ) {
            // The Spire Vanguard's celestial winged spearhead escalates cleanly across Phase 2 & 3 (<= 1.05 luma).
            const pIdx = enemy.bossController?.currentPhaseIndex ?? 0;
            mat.emissiveIntensity = Math.min(1.05, ref.baseIntensity + (pIdx >= 2 ? 0.44 : 0.28));
          } else if (
            ref.isBlade &&
            enemy.assetId === 'pale_sovereign' &&
            (enemy.bossController?.currentPhaseIndex ?? 0) >= 1
          ) {
            // The Pale Sovereign's fractured greatsword brightens across Phase 2 & 3 (clamped <= 1.05).
            const boost = (enemy.bossController?.currentPhaseIndex ?? 0) >= 2 ? 0.32 : 0.18;
            mat.emissiveIntensity = Math.min(1.05, ref.baseIntensity + boost);
          }
        }
      }
    }

    // Articulated pose animation for ArticulatedRig-backed enemies/bosses (and legacy Ronin fallback).
    if (entry.rig) {
      this.applyArticulatedEnemyRig(entry, enemy, ctx);
    } else if (enemy.assetId === 'the_ronin') {
      this.applyRoninRig(entry, enemy, ctx);
    }

    // Pre-allocated Ronin sweeping crimson-amber crescent slash-arc mesh (#ff6b4a outer / #ffd28a inner, <= 1.05 luma).
    // Whips smoothly across his exact melee strike arc, flipping cleanly with swingDir and scaling 1.45x in Phase 2!
    if (isRonin && enemy.bossController) {
      const bc = enemy.bossController;
      const move = bc.currentMove;
      const isMeleeArcMove =
        bc.currentState === 'active' &&
        move !== null &&
        (move.attackKind === 'arc' || move.attackKind === 'dash_slash' || move.attackKind === 'aoe_slash') &&
        (move.hitRadius ?? 0) > 0.1;
      if (isMeleeArcMove) {
        const p = bc.activeProgress;
        if (p >= 0.05 && p <= 0.96) {
          this.roninSlashArcActiveThisFrame = true;
          const dir = bc.currentSwingDir;
          const isPhase2 = bc.currentPhaseIndex >= 1;
          const isAoeSlash = move.attackKind === 'aoe_slash';
          const phaseScale = isAoeSlash ? 1.0 : isPhase2 ? 1.45 : 1.0;
          const baseRadius = isAoeSlash
            ? (isPhase2 ? (move.aoeRadiusP2 ?? 8.9) : (move.aoeRadius ?? 8.1)) * 0.72
            : Math.max(2.35, (move.hitRadius ?? 2.55) * 1.04) * phaseScale;
          const sweepU = Math.max(0, Math.min(1, (p - 0.05) / 0.78));
          const alpha =
            p < 0.18
              ? (p - 0.05) / 0.13
              : p <= 0.68
                ? 1.0
                : Math.max(0, 1 - (p - 0.68) / 0.28);
          const radScale = baseRadius * (0.86 + 0.18 * Math.sin(sweepU * Math.PI * 0.72));
          // Keep opacity <= 0.82 so AsciiPostProcess always renders the crescent as translucent emissive VFX.
          this.roninSlashArcMat.opacity = alpha * (isPhase2 ? 0.82 : 0.74);
          this.roninSlashArcMesh.position.set(enemy.x, groundY + 1.04, -enemy.y);
          // Mirror X by swingDir so leading-tip-to-tail crescent flips seamlessly between forehand (+1) and backhand (-1).
          this.roninSlashArcMesh.scale.set(radScale * dir, 1, radScale);
          const sweepOffset = (-0.42 + sweepU * 0.84) * Math.PI * 0.45 * dir;
          this.roninSlashArcMesh.rotation.set(0, model.rotation.y + sweepOffset, 0);
          this.roninSlashArcMesh.visible = true;
        }
      }
    }

    // Weapon/shoulder windup glint star:
    // - Electric Cyan (#7ef2ff) for ALL parryable attacks (melee glints, Ronin Riposte, Sky-Joust dive)
    // - Deep Crimson (#ff3b2f) for ALL unparryable slams / leaps / casts
    // - Cool Silver-White (#dce8f5) for non-damaging utility pushbacks
    const star = entry.glintStar;
    const starMat = star.material as THREE.MeshBasicMaterial;
    if (isSkyJoustCyan) {
      const pulse = 0.65 + 0.35 * Math.sin(ctx.elapsed * 30);
      starMat.color.setHex(GLINT_PARRY_CYAN_HEX);
      star.visible = true;
      star.scale.setScalar((0.88 + pulse * 0.96) / baseScale);
      star.rotation.z = ctx.elapsed * 7.5;
      starMat.opacity = 0.72 + 0.28 * pulse;
    } else if (glint) {
      const pop = Math.pow(Math.max(0.05, glintBuild), 0.7);
      starMat.color.setHex(GLINT_PARRY_CYAN_HEX);
      star.visible = true;
      star.scale.setScalar((isBoss ? 0.52 + pop * 1.14 : 0.36 + pop * 0.82) / baseScale);
      star.rotation.z = glintNorm * Math.PI * 0.75;
      starMat.opacity = isBoss ? 0.62 + 0.38 * pop : 0.45 + 0.55 * pop;
    } else if (utilityTelegraph) {
      const pulse = 0.5 + 0.5 * Math.sin(ctx.elapsed * 22);
      starMat.color.setHex(UTILITY_SILVER_HEX);
      star.visible = true;
      star.scale.setScalar((0.36 + pulse * 0.46) / baseScale);
      star.rotation.z = ctx.elapsed * 4.5;
      starMat.opacity = 0.46 + 0.42 * pulse;
    } else if (blinking) {
      starMat.color.setHex(cloneVanishing ? 0x5cf29c : GLINT_PARRY_CYAN_HEX);
      star.visible = true;
      star.scale.setScalar((0.55 + blinkNorm * 0.95) / baseScale);
      star.rotation.z = ctx.elapsed * 9.0;
      starMat.opacity = 0.55 + 0.45 * Math.sin(blinkNorm * Math.PI);
    } else if (isCrimsonGoldCast) {
      const pulse = 0.5 + 0.5 * Math.sin(ctx.elapsed * 22);
      starMat.color.setHex(pulse > 0.5 ? TELEGRAPH_CRIMSON_CORE_HEX : TELEGRAPH_CRIMSON_HEX);
      star.visible = true;
      star.scale.setScalar((0.46 + pulse * 0.58) / baseScale);
      star.rotation.z = ctx.elapsed * 5.2;
      starMat.opacity = 0.56 + 0.40 * pulse;
    } else if (unparryableTelegraph) {
      const pulse = 0.5 + 0.5 * Math.sin(ctx.elapsed * 28);
      starMat.color.setHex(TELEGRAPH_CRIMSON_HEX);
      star.visible = true;
      star.scale.setScalar((0.32 + pulse * 0.48) / baseScale);
      star.rotation.z = ctx.elapsed * 3.8;
      starMat.opacity = 0.42 + 0.46 * pulse;
    } else {
      star.visible = false;
    }

    // Ground telegraph ring: Electric Cyan for parryable cues, Deep Crimson for unparryable, Silver-White for utility.
    const ring = entry.glintRing;
    const ringMat = ring.material as THREE.MeshBasicMaterial;
    if (isSkyJoustCyan && enemy.bossController) {
      const pulse = 0.6 + 0.4 * Math.sin(ctx.elapsed * 26);
      const tx = enemy.bossController.skyJoustTargetX;
      const tz = enemy.bossController.skyJoustTargetZ;
      const tGroundY = this.sampleGroundY(tx, tz);
      ringMat.color.setHex(GLINT_PARRY_CYAN_HEX);
      ring.visible = true;
      ring.position.set(tx, tGroundY + 0.16, -tz);
      ring.scale.setScalar(2.4 + pulse * 1.15);
      ringMat.opacity = 0.52 + 0.40 * pulse;
    } else if (glint) {
      ringMat.color.setHex(GLINT_PARRY_CYAN_HEX);
      ring.visible = true;
      ring.position.set(enemy.x, groundY + 0.15, -enemy.y);
      ring.scale.setScalar(isBoss ? 0.62 + glintNorm * 1.28 : 0.55 + glintNorm * 1.15);
      ringMat.opacity = isBoss ? 0.36 + 0.56 * glintBuild : 0.28 + 0.54 * glintBuild;
    } else if (utilityTelegraph) {
      const pulse = 0.5 + 0.5 * Math.sin(ctx.elapsed * 22);
      ringMat.color.setHex(UTILITY_SILVER_HEX);
      ring.visible = true;
      ring.position.set(enemy.x, groundY + 0.15, -enemy.y);
      ring.scale.setScalar(0.85 + pulse * 0.95);
      ringMat.opacity = 0.38 + 0.40 * pulse;
    } else if (blinking) {
      ringMat.color.setHex(cloneVanishing ? 0x5cf29c : GLINT_PARRY_CYAN_HEX);
      ring.visible = true;
      ring.position.set(enemy.x, groundY + 0.15, -enemy.y);
      ring.scale.setScalar(1.25 - blinkNorm * 0.85);
      ringMat.opacity = 0.78 * (1 - blinkNorm * 0.35);
    } else if (isCrimsonGoldCast) {
      const pulse = 0.5 + 0.5 * Math.sin(ctx.elapsed * 22);
      ringMat.color.setHex(pulse > 0.5 ? TELEGRAPH_CRIMSON_CORE_HEX : TELEGRAPH_CRIMSON_HEX);
      ring.visible = true;
      ring.position.set(enemy.x, groundY + 0.15, -enemy.y);
      ring.scale.setScalar(1.05 + pulse * 0.85);
      ringMat.opacity = 0.44 + 0.40 * pulse;
    } else if (unparryableTelegraph) {
      ringMat.color.setHex(TELEGRAPH_CRIMSON_HEX);
      ring.visible = true;
      ring.position.set(enemy.x, groundY + 0.15, -enemy.y);
      ring.scale.setScalar(0.85 + coilNorm * 1.35);
      ringMat.opacity = 0.35 + 0.42 * telegraphPulse;
    } else {
      ring.visible = false;
    }
  }

  /** Update the 3 pre-allocated Blind Gardener ash-grey Blight Clones with vertical shimmer (zero allocs). */
  private updateBlightClones(ctx: FrameContext): void {
    const clones = this.manager.getBlightClones();
    const dt = ctx.dt > 0 ? Math.min(ctx.dt, 0.05) : 1 / 60;
    const anim = this.rigAnimScratch;

    for (let i = 0; i < this.blightCloneVisuals.length; i++) {
      const vis = this.blightCloneVisuals[i];
      const clone = clones[i];
      if (!clone || !clone.active) {
        vis.model.visible = false;
        vis.glintRing.visible = false;
        continue;
      }

      const groundY = this.sampleGroundY(clone.x, clone.y);
      const shimmer = Math.sin(ctx.elapsed * 28 + clone.shimmerPhase);
      const yJitter = shimmer * 0.065;
      const opacity = 0.62 + shimmer * 0.14;

      vis.model.visible = true;
      vis.model.position.set(clone.x, groundY + yJitter, -clone.y);
      vis.model.scale.setScalar(1.24);

      const cloneSpeed = Math.hypot(clone.vx, clone.vy);
      const fx = cloneSpeed > 0.1 ? clone.vx : clone.aimX;
      const fy = cloneSpeed > 0.1 ? clone.vy : clone.aimY;
      const targetYaw = Math.atan2(fx, -fy);
      if (!vis.hasYawInit) {
        vis.model.rotation.y = targetYaw;
        vis.prevYaw = targetYaw;
        vis.hasYawInit = true;
      } else {
        let yawDelta = targetYaw - vis.model.rotation.y;
        while (yawDelta > Math.PI) yawDelta -= Math.PI * 2;
        while (yawDelta < -Math.PI) yawDelta += Math.PI * 2;
        vis.model.rotation.y += yawDelta * (1 - Math.exp(-14 * dt));
      }
      const yaw = vis.model.rotation.y;

      for (let m = 0; m < vis.materials.length; m++) {
        vis.materials[m].opacity = opacity;
      }

      if (vis.rig) {
        let dYaw = yaw - vis.prevYaw;
        while (dYaw > Math.PI) dYaw -= Math.PI * 2;
        while (dYaw < -Math.PI) dYaw += Math.PI * 2;
        vis.prevYaw = yaw;

        anim.dt = dt;
        anim.turnRate = dt > 0 ? dYaw / dt : 0;
        anim.speedRatio = Math.min(1.5, cloneSpeed / 4.8);
        anim.hitFlinch = 0;
        anim.swingDir = i % 2 === 0 ? 1 : -1;
        anim.comboStep = 0;
        anim.isChainedSwing = false;

        if (clone.state === 'windup') {
          const dur = Math.max(0.15, clone.telegraphDuration);
          const u = Math.max(0, Math.min(1, 1 - clone.stateTimer / dur));
          anim.state = clone.attackKind === 'bolt' ? 'spiral_cast' : 'slash';
          anim.stateProgress = clone.attackKind === 'bolt' ? u * 0.32 : u * 0.23;
        } else if (clone.state === 'lunge') {
          const dur = Math.max(0.1, clone.attackDuration);
          const u = Math.max(0, Math.min(1, 1 - clone.stateTimer / dur));
          anim.state = 'slash';
          anim.stateProgress = 0.23 + u * 0.31;
        } else if (clone.state === 'recover') {
          const dur = clone.attackKind === 'bolt' ? 0.42 : 0.46;
          const u = Math.max(0, Math.min(1, 1 - clone.stateTimer / dur));
          anim.state = clone.attackKind === 'bolt' ? 'spiral_cast' : 'slash';
          anim.stateProgress = clone.attackKind === 'bolt' ? 0.78 + u * 0.22 : 0.54 + u * 0.46;
        } else if (clone.state === 'stalk' && cloneSpeed > 0.35) {
          anim.state = 'run';
          anim.stateProgress = 0;
        } else {
          anim.state = 'idle';
          anim.stateProgress = 0;
        }
        vis.rig.updateAnimation(anim);
      }

      // Telegraph ground ring on clone windup: Electric Cyan for parryable lunge, Deep Crimson for unparryable bolt.
      const ring = vis.glintRing;
      const ringMat = ring.material as THREE.MeshBasicMaterial;
      if (clone.state === 'windup') {
        const dur = Math.max(0.15, clone.telegraphDuration);
        const u = Math.max(0, Math.min(1, 1 - clone.stateTimer / dur));
        ring.visible = true;
        ring.position.set(clone.x, groundY + 0.14, -clone.y);
        ring.scale.setScalar(0.65 + u * 0.85);
        ringMat.color.setHex(clone.attackKind === 'bolt' ? TELEGRAPH_CRIMSON_HEX : GLINT_PARRY_CYAN_HEX);
        ringMat.opacity = 0.28 + 0.34 * u;
      } else {
        ring.visible = false;
      }
    }
  }

  /** Update the pre-allocated Spire Vanguard Phase 2 destructible Sun-Banner visual (zero allocs). */
  private updateSunBanner(ctx: FrameContext): void {
    const banner = this.manager.getSunBanner();
    const vis = this.sunBannerVisual;
    if (!banner.active) {
      vis.group.visible = false;
      return;
    }

    const groundY = this.sampleGroundY(banner.x, banner.y);
    const flash =
      banner.hitFlashTimer > 0
        ? Math.min(1, banner.hitFlashTimer / ENEMY_HIT_FLASH_DURATION)
        : 0;
    const pulse = 0.78 + 0.22 * Math.sin(ctx.elapsed * 9.0);

    vis.group.visible = true;
    vis.group.position.set(banner.x, groundY, -banner.y);
    vis.group.rotation.z = flash > 0 ? Math.sin(ctx.elapsed * 55) * 0.14 * flash : 0;
    vis.group.scale.setScalar(1.0);

    // Gentle golden pennant flutter (faster & brighter on Pale Sovereign's overcharged 4-beam Crown-Banner).
    const isOvercharged = banner.beamCount >= 4;
    vis.pennant.rotation.y = Math.sin(ctx.elapsed * (isOvercharged ? 9.5 : 6.5)) * 0.18;
    vis.baseRing.rotation.y = ctx.elapsed * (isOvercharged ? 0.84 : 0.42);

    for (let i = 0; i < vis.materials.length; i++) {
      const ref = vis.materials[i];
      const mat = ref.mat;
      if (flash > 0) {
        mat.color.copy(ref.baseColor).lerp(HIT_FLASH_ALBEDO, flash * 0.9);
        mat.emissive.setRGB(0.95, 0.98, 1.0);
        mat.emissiveIntensity = Math.min(1.08, ref.baseIntensity + flash * 1.0);
      } else {
        mat.color.copy(ref.baseColor);
        mat.emissive.copy(ref.baseEmissive);
        const noonBoost = isOvercharged ? 0.14 : banner.maxHp >= 5 ? 0.08 : 0;
        mat.emissiveIntensity = Math.min(1.04, (ref.baseIntensity + noonBoost) * pulse);
      }
    }
  }

  private updateProjectiles(ctx: FrameContext): void {
    const projectiles = this.manager.getProjectiles();

    while (this.projectileMeshes.length < projectiles.length) {
      const mat = new THREE.MeshStandardMaterial({
        color: 0x000000,
        emissive: 0x44ff66,
        emissiveIntensity: 2.0,
        roughness: 0.3,
        transparent: true,
        opacity: 0.84,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.projectileGeometry, mat);
      mesh.castShadow = false;
      mesh.userData.isEmissive = true;
      mesh.userData.skipDepthPrepass = true;
      this.object3D.add(mesh);
      this.projectileMeshes.push(mesh);
    }

    for (let i = 0; i < this.projectileMeshes.length; i++) {
      const mesh = this.projectileMeshes[i];
      const proj = projectiles[i];
      if (!proj) {
        mesh.visible = false;
        continue;
      }
      mesh.visible = true;
      mesh.position.set(proj.x, this.sampleGroundY(proj.x, proj.y) + 0.6, -proj.y);

      let fade = 1.0;
      if (proj.fading) {
        const dur = Math.max(0.05, proj.fadeDuration ?? 0.24);
        const t = Math.max(0, Math.min(1, (proj.fadeTimer ?? 0) / dur));
        fade = t * t;
      } else {
        const fadeWindow = Math.min(0.45, proj.maxLife * 0.35);
        if (fadeWindow > 0.001 && proj.life < fadeWindow) {
          const t = Math.max(0, Math.min(1, proj.life / fadeWindow));
          fade = t * t * (3 - 2 * t);
        }
      }
      const scaleFade = 0.45 + 0.55 * fade;

      const mat = mesh.material as THREE.MeshStandardMaterial;
      mat.opacity = 0.84 * fade;
      const pulse = 0.75 + 0.25 * Math.sin(ctx.elapsed * 18 + i * 1.7);
      const golden = proj.golden === true;
      if (golden) {
        // Ronin crescent wave: a wide flat golden slash.
        mat.emissive.setRGB(1.0, 0.72, 0.2);
        mat.emissiveIntensity = 2.6 * pulse * fade;
        const size = (1.1 + Math.sin(ctx.elapsed * 24 + i * 1.9) * 0.12) * scaleFade;
        mesh.scale.set(size * 1.5, size * 0.22, size * 1.5);
      } else {
        const violet = i % 2 === 0;
        mat.emissive.setRGB(violet ? 0.7 : 0.35, violet ? 0.4 : 0.95, violet ? 0.95 : 0.5);
        mat.emissiveIntensity = 2.0 * pulse * fade;

        const size = (0.72 + Math.sin(ctx.elapsed * 20 + i * 1.3) * 0.14) * scaleFade;
        mesh.scale.setScalar(size);
      }
    }
  }

  private updateFriendlyProjectiles(ctx: FrameContext): void {
    const projectiles = this.manager.getFriendlyProjectiles();

    while (this.friendlyProjectileMeshes.length < projectiles.length) {
      const mat = new THREE.MeshStandardMaterial({
        color: 0x000000,
        emissive: 0xffffff,
        emissiveIntensity: 2.6,
        roughness: 0.25,
        transparent: true,
        opacity: 0.84,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.friendlyProjectileGeometry, mat);
      mesh.castShadow = false;
      mesh.userData.isEmissive = true;
      mesh.userData.skipDepthPrepass = true;
      this.object3D.add(mesh);
      this.friendlyProjectileMeshes.push(mesh);
    }

    for (let i = 0; i < this.friendlyProjectileMeshes.length; i++) {
      const mesh = this.friendlyProjectileMeshes[i];
      const proj = projectiles[i];
      if (!proj) {
        mesh.visible = false;
        continue;
      }
      mesh.visible = true;
      mesh.position.set(proj.x, this.sampleGroundY(proj.x, proj.y) + 0.6, -proj.y);

      let fade = 1.0;
      if (proj.fading) {
        const dur = Math.max(0.05, proj.fadeDuration ?? 0.22);
        const t = Math.max(0, Math.min(1, (proj.fadeTimer ?? 0) / dur));
        fade = t * t;
      } else {
        const fadeWindow = Math.min(0.45, proj.maxLife * 0.35);
        if (fadeWindow > 0.001 && proj.life < fadeWindow) {
          const t = Math.max(0, Math.min(1, proj.life / fadeWindow));
          fade = t * t * (3 - 2 * t);
        }
      }
      const scaleFade = 0.45 + 0.55 * fade;

      const mat = mesh.material as THREE.MeshStandardMaterial;
      mat.opacity = 0.84 * fade;
      mat.emissive.setRGB(0.9, 0.96, 1.0);
      const pulse = 0.85 + 0.15 * Math.sin(ctx.elapsed * 24 + i * 1.3);
      mat.emissiveIntensity = 2.6 * pulse * fade;

      const size = (0.6 + Math.sin(ctx.elapsed * 22 + i * 1.7) * 0.1) * scaleFade;
      mesh.scale.setScalar(size);
    }
  }

  private updateClashes(): void {
    const clashes = this.manager.getClashes();

    for (let i = 0; i < this.clashMeshes.length; i++) {
      const mesh = this.clashMeshes[i];
      const clash = clashes[i];
      if (!clash || !clash.active) {
        mesh.visible = false;
        continue;
      }
      mesh.visible = true;
      // Centered on the blade clash height: Electric Cyan -> bright white flash (#7ef2ff -> #d6fbff).
      mesh.position.set(clash.x, this.sampleGroundY(clash.x, clash.y) + 0.96, -clash.y);
      const p = Math.min(1, clash.age / CLASH_SPARK_DURATION);
      mesh.scale.setScalar(0.28 + Math.pow(p, 0.65) * 1.75);
      const mat = mesh.material as THREE.MeshBasicMaterial;
      mat.color.copy(PARRY_CLASH_COLOR_B).lerp(PARRY_CLASH_COLOR_A, Math.min(1, p * 1.6));
      mat.opacity = (1 - p) * 0.92;
    }
  }

  private updateParrySparks(): void {
    const sparks = this.manager.getParrySparks();
    let activeCount = 0;
    const matScratch = this.sparkMatScratch;
    const posScratch = this.sparkPosScratch;
    const quatScratch = this.sparkQuatScratch;
    const scaleScratch = this.sparkScaleScratch;
    const dirScratch = this.sparkDirScratch;

    for (let i = 0; i < MAX_PARRY_SPARKS; i++) {
      const sp = sparks[i];
      if (!sp || !sp.active) continue;
      if (activeCount >= MAX_PARRY_SPARKS) break;

      const idx = activeCount++;
      const p = Math.min(1, sp.age / sp.life);
      const fade = 1 - p;
      const groundY = this.sampleGroundY(sp.x, sp.y);
      posScratch.set(sp.x, groundY + sp.h, -sp.y);

      const vLen = Math.hypot(sp.vx, sp.vh, -sp.vy);
      if (vLen > 0.001) {
        dirScratch.set(sp.vx / vLen, sp.vh / vLen, -sp.vy / vLen);
        quatScratch.setFromUnitVectors(this.sparkAxisZ, dirScratch);
      } else {
        quatScratch.identity();
      }
      const thick = sp.kind === 'hit' ? 0.78 + 0.62 * fade : 0.65 + 0.55 * fade;
      scaleScratch.set(thick, thick, sp.len * (0.35 + 0.65 * fade));
      matScratch.compose(posScratch, quatScratch, scaleScratch);
      this.parrySparkMesh.setMatrixAt(idx, matScratch);
      // Parry clash sparks flare Electric Cyan -> bright white core on initial burst.
      this.parrySparkMesh.setColorAt(
        idx,
        sp.kind === 'hit' ? HIT_SPARK_COLOR : p < 0.35 ? PARRY_CLASH_COLOR_B : PARRY_SPARK_COLOR,
      );
    }

    this.parrySparkMesh.count = activeCount;
    if (activeCount > 0) {
      this.parrySparkMesh.instanceMatrix.needsUpdate = true;
      if (this.parrySparkMesh.instanceColor) {
        this.parrySparkMesh.instanceColor.needsUpdate = true;
      }
    }
    this.parrySparkMesh.visible = activeCount > 0;
    this.hadActiveSparks = activeCount > 0;
  }

  private updateShockwaves(): void {
    const waves = this.manager.getShockwaves();

    for (let i = 0; i < this.shockwaveMeshes.length; i++) {
      const mesh = this.shockwaveMeshes[i];
      const wave = waves[i];
      if (!wave || !wave.active) {
        mesh.visible = false;
        continue;
      }
      mesh.visible = true;
      mesh.position.set(wave.x, this.sampleGroundY(wave.x, wave.y) + 0.2, -wave.y);
      const p = Math.min(1, wave.age / wave.life);
      mesh.scale.setScalar(0.5 + p * 5.5);
      const mat = mesh.material as THREE.MeshBasicMaterial;
      mat.opacity = (1 - p) * 0.85;
      mat.color.setRGB(wave.r, wave.g, wave.b);
    }
  }

  // --- Helpers ---------------------------------------------------------------

  /** Drive shared ArticulatedRig animation for regular archetypes & BossController bosses (zero allocs). */
  private applyArticulatedEnemyRig(entry: EnemyModelEntry, enemy: Enemy, ctx: FrameContext): void {
    const rig = entry.rig;
    if (!rig) return;

    const dt = ctx.dt > 0 ? Math.min(ctx.dt, 0.05) : 1 / 60;
    const yaw = entry.model.rotation.y;
    let dYaw = yaw - entry.prevYaw;
    while (dYaw > Math.PI) dYaw -= Math.PI * 2;
    while (dYaw < -Math.PI) dYaw += Math.PI * 2;
    entry.prevYaw = yaw;

    const speed = Math.hypot(enemy.vx, enemy.vy);
    const anim = this.rigAnimScratch;
    anim.dt = dt;
    anim.turnRate = dt > 0 ? dYaw / dt : 0;
    anim.speedRatio = Math.min(1.5, speed / 4.8);
    const flinchNorm =
      enemy.hitFlinchTimer > 0
        ? Math.min(1, enemy.hitFlinchTimer / ENEMY_HIT_FLINCH_DURATION)
        : 0;
    anim.hitFlinch = flinchNorm > 0 ? Math.sin(flinchNorm * Math.PI) * (enemy.hitFlinchDir || 1) : 0;

    if (enemy.bossController) {
      const bc = enemy.bossController;
      rig.setPhaseVisual(bc.currentPhaseIndex);
      bc.fillRigAnimState(this.bossRigStateScratch);
      anim.state = this.bossRigStateScratch.state;
      anim.stateProgress = this.bossRigStateScratch.progress;
      anim.swingDir = bc.currentSwingDir;
      anim.comboStep = bc.currentComboChainIndex;
      anim.isChainedSwing = bc.isChainedComboWindup;
      anim.airHeight = bc.airHeightOffset;
      anim.isAirDiving = bc.isSkyJoustDiving;
      anim.hasMaterialOverride =
        enemy.hitFlashTimer > 0 ||
        bc.currentState === 'windup' ||
        bc.currentState === 'stagger' ||
        bc.isSkyJoustCyanGlint;
    } else if (enemy.staggerTimer > 0 || enemy.stunTimer > 0) {
      anim.state = 'stagger';
      anim.stateProgress = 0.5;
      anim.swingDir = 1;
      anim.comboStep = 0;
      anim.isChainedSwing = false;
      anim.airHeight = 0;
      anim.isAirDiving = false;
      anim.hasMaterialOverride = true;
    } else if (enemy.state === 'blink_out') {
      anim.state = 'spiral_cast';
      const dur = Math.max(0.08, enemy.telegraphDuration ?? 0.22);
      anim.stateProgress = Math.max(0, Math.min(1, 1 - enemy.stateTimer / dur)) * 0.45;
      anim.swingDir = 1;
      anim.comboStep = 0;
      anim.isChainedSwing = false;
      anim.airHeight = 0;
      anim.isAirDiving = false;
      anim.hasMaterialOverride = false;
    } else if (enemy.state === 'backstep') {
      anim.state = 'dash';
      anim.stateProgress = Math.max(0, Math.min(1, 1 - enemy.stateTimer / 0.2));
      anim.swingDir = enemy.swingDir ?? 1;
      anim.comboStep = 0;
      anim.isChainedSwing = false;
      anim.airHeight = 0;
      anim.isAirDiving = false;
      anim.hasMaterialOverride = false;
    } else if (enemy.state === 'telegraph') {
      const dur = Math.max(0.15, enemy.telegraphDuration ?? 0.48);
      const u = Math.max(0, Math.min(1, 1 - enemy.stateTimer / dur));
      const isCaster = enemy.assetId === 'ash_caster' || enemy.lastAttackAnim === 'spiral_cast';
      const isThrust = enemy.assetId === 'colonnade_lancer' || enemy.lastAttackAnim === 'thrust';
      anim.swingDir = enemy.swingDir ?? 1;
      anim.comboStep = enemy.comboStep ?? 0;
      anim.isChainedSwing = enemy.isChainedSwing === true;
      anim.airHeight = 0;
      anim.isAirDiving = false;
      anim.hasMaterialOverride = true;
      if (isCaster) {
        // Graceful staff raise into aloft hold before firing ghostfire bolt.
        anim.state = 'spiral_cast';
        anim.stateProgress = u * 0.56;
      } else if (isThrust) {
        anim.state = 'thrust';
        anim.stateProgress = u * 0.30;
      } else {
        anim.state = 'slash';
        anim.stateProgress = u * 0.23;
      }
    } else if (enemy.state === 'attack') {
      const dur = Math.max(0.12, enemy.attackDuration ?? 0.2);
      const u = Math.max(0, Math.min(1, 1 - enemy.stateTimer / dur));
      const isThrust = enemy.assetId === 'colonnade_lancer' || enemy.lastAttackAnim === 'thrust';
      anim.swingDir = enemy.swingDir ?? 1;
      anim.comboStep = enemy.comboStep ?? 0;
      anim.isChainedSwing = enemy.isChainedSwing === true;
      anim.airHeight = 0;
      anim.isAirDiving = false;
      anim.hasMaterialOverride = enemy.hitFlashTimer > 0;
      if (isThrust) {
        anim.state = 'thrust';
        anim.stateProgress = 0.30 + u * 0.38;
      } else {
        anim.state = 'slash';
        anim.stateProgress = 0.23 + u * 0.31;
      }
    } else if (enemy.state === 'recover' && enemy.lastAttackAnim) {
      const dur = Math.max(0.25, enemy.recoverDuration ?? 0.65);
      const u = Math.max(0, Math.min(1, 1 - enemy.stateTimer / dur));
      anim.swingDir = enemy.swingDir ?? 1;
      anim.comboStep = 0;
      anim.isChainedSwing = false;
      anim.airHeight = 0;
      anim.isAirDiving = false;
      anim.hasMaterialOverride = enemy.hitFlashTimer > 0;
      if (enemy.lastAttackAnim === 'spiral_cast') {
        anim.state = 'spiral_cast';
        anim.stateProgress = 0.64 + u * 0.36;
      } else if (enemy.lastAttackAnim === 'thrust') {
        anim.state = 'thrust';
        anim.stateProgress = 0.68 + u * 0.32;
      } else {
        anim.state = 'slash';
        anim.stateProgress = 0.54 + u * 0.46;
      }
    } else if (speed > 0.35) {
      anim.state = 'run';
      anim.stateProgress = 0;
      anim.swingDir = 1;
      anim.comboStep = 0;
      anim.isChainedSwing = false;
      anim.airHeight = 0;
      anim.isAirDiving = false;
      anim.hasMaterialOverride = enemy.hitFlashTimer > 0;
    } else {
      anim.state = 'idle';
      anim.stateProgress = 0;
      anim.swingDir = 1;
      anim.comboStep = 0;
      anim.isChainedSwing = false;
      anim.airHeight = 0;
      anim.isAirDiving = false;
      anim.hasMaterialOverride = enemy.hitFlashTimer > 0;
    }

    rig.updateAnimation(anim);
  }

  /** Procedurally pose the Ronin's articulated rig from its current state. */
  private applyRoninRig(entry: EnemyModelEntry, enemy: Enemy, ctx: FrameContext): void {
    const rig = entry.model.userData.roninRig as RoninRig | undefined;
    if (!rig) return;

    const t = ctx.elapsed;
    const move = enemy.roninMove ?? 'idle';
    const state = enemy.state;

    // Neutral idle stance, re-asserted every frame.
    const breathe = Math.sin(t * 2.2) * 0.015;
    rig.hips.position.y = 0.92 + breathe;
    rig.torso.rotation.set(0, 0, 0);
    rig.head.rotation.set(0, 0, 0);
    rig.hat.rotation.set(0, 0, 0);
    rig.leftArm.rotation.set(0, 0, 0.14);
    rig.rightArm.rotation.set(0, 0, -0.14);
    rig.leftElbow.rotation.set(0, 0, -0.35);
    rig.rightElbow.rotation.set(0, 0, -0.35);
    rig.leftLeg.rotation.set(0, 0, 0);
    rig.rightLeg.rotation.set(0, 0, 0);
    rig.leftKnee.rotation.set(0, 0, 0);
    rig.rightKnee.rotation.set(0, 0, 0);
    rig.weaponPivot.rotation.set(Math.PI, 0, 0);

    if (enemy.staggerTimer > 0) {
      // Stagger: recoil backward, arms thrown wide.
      rig.torso.rotation.x = -0.24;
      rig.leftArm.rotation.x = -1.25;
      rig.rightArm.rotation.x = -1.25;
      rig.leftArm.rotation.z = 0.35;
      rig.rightArm.rotation.z = -0.35;
      rig.hips.position.y = 0.88;
      return;
    }

    // Punish pause (BossController punish window or legacy Phase 2 punish): lowered blade, calm breath.
    if (
      enemy.bossController?.isInPunishWindow ||
      (enemy.roninPunish !== undefined && enemy.roninPunish > 0)
    ) {
      const breathe = Math.sin(t * 2.6) * 0.02;
      rig.hips.position.y = 0.92 + breathe;
      rig.torso.rotation.x = 0.08;
      rig.head.rotation.x = -0.08;
      rig.leftArm.rotation.x = 0.12;
      rig.rightArm.rotation.x = -0.25;
      rig.rightArm.rotation.y = 0.3;
      rig.weaponPivot.rotation.set(Math.PI, -0.25, 0.1);
      return;
    }

    if (state === 'telegraph') {
      if (move === 'draw') {
        // Iaijutsu draw-coil: deep crouch, hilt forward.
        rig.hips.position.y = 0.74;
        rig.torso.rotation.x = 0.34;
        rig.rightArm.rotation.x = -0.55;
        rig.rightArm.rotation.y = 0.35;
        rig.weaponPivot.rotation.set(Math.PI, -0.55, 0.15);
      } else if (move === 'wave') {
        rig.hips.position.y = 0.84;
        rig.torso.rotation.y = -0.4;
        rig.rightArm.rotation.x = -0.85;
        rig.rightArm.rotation.y = 0.5;
        rig.weaponPivot.rotation.set(Math.PI, -0.7, 0);
      } else {
        // Shoulder draw-back for crescent / twin / combo / whirlwind.
        rig.torso.rotation.y = -0.45;
        rig.rightArm.rotation.y = -0.55;
        rig.rightArm.rotation.x = -0.4;
        rig.weaponPivot.rotation.set(Math.PI, -0.35, 0);
      }
      return;
    }

    if (state === 'attack') {
      // Broad sweeping cut: swing the torso + sword across the body.
      const swing = Math.sin(t * 18.0) * (move === 'whirlwind' ? 1.6 : 1.0);
      rig.torso.rotation.y = move === 'whirlwind' ? Math.sin(t * 22.0) * Math.PI : swing;
      rig.torso.rotation.x = move === 'draw' ? 0.25 : 0.1;
      rig.rightArm.rotation.y = swing;
      rig.rightArm.rotation.x = -0.5 + Math.abs(Math.sin(t * 18.0)) * 0.4;
      rig.weaponPivot.rotation.set(Math.PI, swing * 0.6, 0);
    }
  }

  private createEntry(
    id: string,
    assetId: string,
    tintHex?: number,
    emissiveHex?: number,
  ): EnemyModelEntry {
    const factory = ENEMY_MODEL_FACTORIES[assetId as EnemyAssetId];
    const model = factory ? factory() : new THREE.Group();
    model.name = id;
    setCastShadow(model, true);
    this.object3D.add(model);

    const normalKind: ProceduralNormalKind =
      assetId === 'blight_sentinel' || assetId === 'castle_warden' ? 'bark' : 'armor';
    const normalScale = normalKind === 'bark' ? 1.55 : 1.05;
    const tintColor = tintHex !== undefined ? new THREE.Color(tintHex) : null;
    const emissiveColor = emissiveHex !== undefined ? new THREE.Color(emissiveHex) : null;

    const materials: EnemyMaterialRef[] = [];
    const seenMats = new Map<
      THREE.MeshStandardMaterial | THREE.MeshPhongMaterial,
      EnemyMaterialRef
    >();
    model.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return;
      const mat = node.material;
      if (mat instanceof THREE.MeshStandardMaterial || mat instanceof THREE.MeshPhongMaterial) {
        const isBlade = node.userData.isBlade === true;
        const existing = seenMats.get(mat);
        if (existing) {
          if (isBlade) existing.isBlade = true;
          return;
        }
        const isEmissive =
          node.userData.isEmissive === true ||
          ((mat.emissive.r > 0.01 || mat.emissive.g > 0.01 || mat.emissive.b > 0.01) &&
            mat.emissiveIntensity > 0.5);

        if (isBlade) {
          // Preserve vibrant per-boss blade colors without washing them out via level tint overrides.
          if (mat.userData.v2Patched !== true) {
            applyV2SurfacePatch(mat, {
              normalKind: null,
              normalScale,
              isCharacter: true,
            });
          }
        } else if (isEmissive) {
          if (emissiveColor) {
            mat.color.copy(emissiveColor);
            mat.emissive.copy(emissiveColor);
          }
        } else {
          if (tintColor) {
            mat.color.lerp(tintColor, 0.52);
          }
          if (mat.userData.v2Patched !== true) {
            applyV2SurfacePatch(mat, {
              normalKind,
              normalScale,
              isCharacter: true,
            });
          }
        }

        const ref: EnemyMaterialRef = {
          mat,
          baseColor: mat.color.clone(),
          baseEmissive: mat.emissive.clone(),
          baseIntensity: mat.emissiveIntensity,
          isBlade,
        };
        seenMats.set(mat, ref);
        materials.push(ref);
      }
    });

    const glintRing = this.createRingMesh(GLINT_PARRY_CYAN_HEX);

    // Pre-allocated Electric Cyan (#7ef2ff) weapon/shoulder glint star attached directly to the enemy model.
    const glintStarMat = new THREE.MeshBasicMaterial({
      color: GLINT_PARRY_CYAN_HEX,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const glintStar = new THREE.Mesh(this.glintStarGeometry, glintStarMat);
    setWeaponGlintOffset(assetId, glintStar.position);
    glintStar.frustumCulled = false;
    glintStar.visible = false;
    model.add(glintStar);

    const rig = model.userData.articulatedRig as ArticulatedRig | undefined;
    return { id, assetId, model, rig, prevYaw: 0, hasYawInit: false, materials, glintRing, glintStar };
  }

  /** Build one pre-allocated desaturated ash-grey Blind Gardener clone visual (0 runtime allocations). */
  private createBlightCloneVisual(index: number): BlightCloneVisual {
    const model = ENEMY_MODEL_FACTORIES.blind_gardener();
    model.name = `blight_clone_${index}`;
    setCastShadow(model, false);
    model.visible = false;
    this.object3D.add(model);

    const materials: Array<THREE.MeshStandardMaterial | THREE.MeshPhongMaterial> = [];
    const seenCloneMats = new Set<THREE.MeshStandardMaterial | THREE.MeshPhongMaterial>();
    model.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return;
      const mat = node.material;
      if (mat instanceof THREE.MeshStandardMaterial || mat instanceof THREE.MeshPhongMaterial) {
        if (seenCloneMats.has(mat)) return;
        seenCloneMats.add(mat);
        // Desaturated ash-grey silhouette (#5a6360) with dull non-glowing shears so the real Gardener stands out!
        mat.color.copy(CLONE_ASH_COLOR);
        mat.emissive.copy(CLONE_ASH_EMISSIVE);
        mat.emissiveIntensity = node.userData.isBlade === true ? 0.10 : 0.06;
        mat.transparent = true;
        mat.opacity = 0.72;
        mat.depthWrite = false;
        materials.push(mat);
      }
    });

    const glintRing = this.createRingMesh(GLINT_PARRY_CYAN_HEX);
    const rig = model.userData.articulatedRig as ArticulatedRig | undefined;
    return { model, rig, materials, glintRing, prevYaw: 0, hasYawInit: false };
  }

  /** Build the single pre-allocated Spire Vanguard Phase 2 destructible Sun-Banner mesh (0 runtime allocs). */
  private createSunBannerVisual(): SunBannerVisual {
    const group = new THREE.Group();
    group.name = 'spire_sun_banner';
    group.visible = false;
    this.object3D.add(group);

    const materials: EnemyMaterialRef[] = [];

    const shaftMat = new THREE.MeshStandardMaterial({
      color: 0x3b3428,
      emissive: 0x6b5220,
      emissiveIntensity: 0.35,
      roughness: 0.55,
      metalness: 0.35,
      flatShading: true,
    });
    const goldMat = new THREE.MeshStandardMaterial({
      color: 0xffd45c,
      emissive: 0xffc848,
      emissiveIntensity: 0.92,
      roughness: 0.3,
      metalness: 0.2,
      flatShading: true,
    });
    const pennantMat = new THREE.MeshStandardMaterial({
      color: 0xffe08a,
      emissive: 0xe6a832,
      emissiveIntensity: 0.72,
      roughness: 0.5,
      side: THREE.DoubleSide,
      flatShading: true,
    });

    // Tall spear-banner pole planted firmly at arena center.
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.11, 3.8, 7), shaftMat);
    pole.position.set(0, 1.9, 0);
    group.add(pole);

    // Radiant winged sun-spear finial at the crown.
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.95, 4), goldMat);
    tip.position.set(0, 4.15, 0);
    tip.userData.isEmissive = true;
    group.add(tip);

    const crossBar = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.14, 0.14), goldMat);
    crossBar.position.set(0, 3.45, 0);
    crossBar.userData.isEmissive = true;
    group.add(crossBar);

    const sunOrb = new THREE.Mesh(new THREE.OctahedronGeometry(0.32, 0), goldMat);
    sunOrb.position.set(0, 3.45, 0);
    sunOrb.userData.isEmissive = true;
    group.add(sunOrb);

    // Tall golden swallowtail banner cloth hanging below the crossbar.
    const pennant = new THREE.Mesh(new THREE.BoxGeometry(0.92, 1.95, 0.06), pennantMat);
    pennant.position.set(0, 2.38, 0.06);
    pennant.userData.isEmissive = true;
    group.add(pennant);

    // Ground pedestal target halo ring showing destructible melee footprint.
    const baseRingGeo = new THREE.RingGeometry(0.95, 1.22, 24);
    baseRingGeo.rotateX(-Math.PI / 2);
    const baseRingMat = new THREE.MeshBasicMaterial({
      color: 0xffd45c,
      transparent: true,
      opacity: 0.76,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });
    const baseRing = new THREE.Mesh(baseRingGeo, baseRingMat);
    baseRing.position.set(0, 0.14, 0);
    baseRing.frustumCulled = false;
    group.add(baseRing);

    const trackMats = [shaftMat, goldMat, pennantMat];
    for (let i = 0; i < trackMats.length; i++) {
      const m = trackMats[i];
      materials.push({
        mat: m,
        baseColor: m.color.clone(),
        baseEmissive: m.emissive.clone(),
        baseIntensity: m.emissiveIntensity,
      });
    }

    return { group, pennant, baseRing, materials };
  }

  private createRingMesh(colorHex = 0xffffff): THREE.Mesh {
    const material = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const mesh = new THREE.Mesh(this.ringGeometry, material);
    mesh.rotation.x = -Math.PI / 2;
    mesh.frustumCulled = false;
    mesh.visible = false;
    this.object3D.add(mesh);
    return mesh;
  }

  private disposeEntry(entry: EnemyModelEntry): void {
    entry.model.remove(entry.glintStar);
    (entry.glintStar.material as THREE.Material).dispose();
    this.object3D.remove(entry.model);
    this.object3D.remove(entry.glintRing);
    (entry.glintRing.material as THREE.Material).dispose();
    disposeModelTree(entry.model);
  }
}
