import * as THREE from 'three';
import type { FrameContext, IRenderLayer } from '../core/types';
import type { TerrainGrid } from '../core/TerrainGrid';
import {
  CLASH_SPARK_DURATION,
  ENEMY_HIT_FLASH_DURATION,
  ENEMY_HIT_FLINCH_DURATION,
  MAX_CLASH_RINGS,
  MAX_PARRY_SPARKS,
  MAX_SHOCKWAVES,
  MELEE_TELEGRAPH_GLINT_WINDOW,
} from '../core/EnemyManager';
import type { Enemy, EnemyManager } from '../core/EnemyManager';
import { ENEMY_MODEL_FACTORIES, type EnemyAssetId } from './Enemies';
import type { ArticulatedRig, RigAnimationParams, RigAnimationState } from './ArticulatedRig';
import type { RoninRig } from './Lvl2';
import { disposeModelTree, setCastShadow } from './modelUtils';
import { applyV2SurfacePatch, type ProceduralNormalKind } from './ProceduralNormals';

/** Silver-amber (#ffe6a8) parry cue & spark color (clamped <= 1.1 luminance, zero bloom fireflies). */
const GLINT_AMBER_HEX = 0xffe6a8;
/** Crisper warm-gold (#fff0b8, ~0.93 luma <= 1.1) pre-zenith boss weapon parry glint. */
const GLINT_BOSS_PARRY_HEX = 0xfff0b8;
/** Deep crimson (#ff4a3d) unparryable gap-closer / slam / bullet-hell telegraph cue. */
const TELEGRAPH_CRIMSON_HEX = 0xff4a3d;
const HIT_FLASH_ALBEDO = new THREE.Color(0xf0f7ff);
const PARRY_SPARK_COLOR = new THREE.Color(GLINT_AMBER_HEX);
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
  materials: EnemyMaterialRef[];
  glintRing: THREE.Mesh;
  glintStar: THREE.Mesh;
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
      this.clashMeshes.push(this.createRingMesh(GLINT_AMBER_HEX));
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
    this.updateProjectiles(ctx);
    this.updateFriendlyProjectiles(ctx);
    this.updateClashes();
    this.updateParrySparks();
    this.updateShockwaves();
  }

  /**
   * Temporarily expose pooled combat VFX meshes (`parrySparkMesh`, 1 clash ring, 1 shockwave)
   * during `Engine.warmupShaders()` so WebGL compiles their instanced & overrideMaterial shaders
   * behind the black transition curtain instead of stalling on the first parry/blink/hit.
   */
  public setWarmupVisible(warmup: boolean): void {
    if (warmup) {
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
    } else {
      this.parrySparkMesh.visible = this.hadActiveSparks;
      if (this.clashMeshes.length > 0) this.clashMeshes[0].visible = false;
      if (this.shockwaveMeshes.length > 0) this.shockwaveMeshes[0].visible = false;
    }
  }

  public dispose(): void {
    for (const entry of this.entries.values()) {
      this.disposeEntry(entry);
    }
    this.entries.clear();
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

    for (let i = 0; i < enemies.length; i++) {
      const enemy = enemies[i];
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
    model.rotation.y = Math.atan2(fx, -fy);

    // Telegraph wind-up: 0.26s silver-amber (#ffe6a8) parry glint building right at the peak
    // of windup on parryable moves, or distinct deep crimson (#ff4a3d) pulse on unparryable moves.
    const telegraph = enemy.state === 'telegraph';
    const attacking = enemy.state === 'attack';
    const blinking = enemy.state === 'blink_out';
    const phaseTransition = enemy.state === 'phase_transition';
    const isParryableMove = enemy.bossController ? enemy.bossController.isCurrentMoveParryable : true;
    const isCrimsonToAmber = enemy.bossController ? enemy.bossController.isCurrentMoveCrimsonToAmber : false;
    const isCrimsonGoldCast =
      (telegraph || attacking) && enemy.bossController?.isCurrentMoveCrimsonGoldCast === true;
    const telegraphPulse = 0.5 + 0.5 * Math.sin(ctx.elapsed * 24);
    const glint = telegraph && isParryableMove && enemy.stateTimer <= MELEE_TELEGRAPH_GLINT_WINDOW;
    const unparryableTelegraph = telegraph && (!isParryableMove || (isCrimsonToAmber && !glint));
    const glintNorm = glint
      ? Math.max(0, Math.min(1, 1 - enemy.stateTimer / MELEE_TELEGRAPH_GLINT_WINDOW))
      : 0;
    // Build smoothly to full crescendo right at the peak of windup (glintNorm -> 1.0).
    const glintBuild = glint ? Math.sin(glintNorm * Math.PI * 0.5) : 0;
    const coilDur = Math.max(0.18, enemy.telegraphDuration ?? 0.48);
    const coilNorm = telegraph ? Math.max(0, Math.min(1, 1 - enemy.stateTimer / coilDur)) : 0;
    const blinkNorm = blinking
      ? Math.max(0, Math.min(1, 1 - enemy.stateTimer / Math.max(0.08, enemy.telegraphDuration ?? 0.22)))
      : 0;

    // Slight coiled pull-back pose along -facing during windup, forward lunge pitch on attack,
    // and subtle relaxed slouch on non-rigged fallbacks during punish windows.
    const isRonin = enemy.assetId === 'the_ronin';
    const isBoss = enemy.bossController !== undefined || enemy.group === 'boss';
    const inPunishWindow = enemy.bossController?.isInPunishWindow === true;
    const hasRig = entry.rig !== undefined;
    const pullBack = telegraph ? coilNorm * (isRonin || hasRig ? 0.11 : 0.16) : 0;
    model.position.set(enemy.x - fwdX * pullBack, groundY, -(enemy.y - fwdY * pullBack));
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
        } else if (blinking) {
          // Eerie spectral ghostfire cyan-teal shimmer during mage blink telegraph.
          mat.emissive.setRGB(0.37, 0.95, 0.90);
          mat.emissiveIntensity = Math.min(1.02, ref.baseIntensity + 0.42 + 0.56 * blinkNorm);
        } else if (isCrimsonGoldCast) {
          // Radiant crimson-gold cast glow for lane_web & meteor_shower (clamped <= 1.05 luma).
          const cgMix = 0.5 + 0.5 * Math.sin(ctx.elapsed * 20);
          mat.emissive.setRGB(
            1.0,
            0.30 + 0.50 * cgMix,
            0.22 + 0.16 * cgMix,
          );
          mat.emissiveIntensity = Math.min(1.04, ref.baseIntensity + 0.42 + 0.46 * cgMix);
        } else if (telegraph) {
          if (unparryableTelegraph) {
            // Distinct deep crimson (#ff4a3d) telegraph pulse on unparryable slams / gap-closers / casts.
            mat.emissive.setRGB(1.0, 0.290, 0.239);
            mat.emissiveIntensity = Math.min(1.02, ref.baseIntensity + 0.36 + telegraphPulse * 0.58);
          } else if (glint) {
            if (isBoss) {
              // Crisper #fff0b8 pre-zenith weapon parry cue (clamped safely <= 1.1 luma).
              mat.emissive.setRGB(1.0, 0.941, 0.722);
              const glintBoost = ref.isBlade ? 0.52 + 0.56 * glintBuild : 0.34 + 0.66 * glintBuild;
              mat.emissiveIntensity = Math.min(1.08, ref.baseIntensity + glintBoost);
            } else {
              // Silver-amber #ffe6a8 windup cue building right at windup peak (clamped <= 1.05 luma).
              mat.emissive.setRGB(1.0, 0.902, 0.659);
              mat.emissiveIntensity = Math.min(1.02, ref.baseIntensity + (0.34 + 0.66 * glintBuild));
            }
          } else {
            mat.emissive.setRGB(0.95, 0.82, 0.48);
            mat.emissiveIntensity = Math.min(0.65, ref.baseIntensity + telegraphPulse * 0.42);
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
          } else if (
            ref.isBlade &&
            enemy.assetId === 'spire_vanguard' &&
            (enemy.bossController?.currentPhaseIndex ?? 0) >= 1
          ) {
            // The Spire Vanguard's morning-gold winged spearhead brightens distinctly in Phase 2.
            mat.emissiveIntensity = Math.min(1.04, ref.baseIntensity + 0.36);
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

    // Weapon/shoulder windup glint star: #ffe6a8 parry glint building right at windup peak,
    // vs #ff3b2f crimson unparryable cue, vs spectral cyan during mage blink vanish.
    const star = entry.glintStar;
    const starMat = star.material as THREE.MeshBasicMaterial;
    if (glint) {
      const pop = Math.pow(Math.max(0.05, glintBuild), 0.7);
      starMat.color.setHex(isBoss ? GLINT_BOSS_PARRY_HEX : GLINT_AMBER_HEX);
      star.visible = true;
      star.scale.setScalar((isBoss ? 0.52 + pop * 1.14 : 0.36 + pop * 0.82) / baseScale);
      star.rotation.z = glintNorm * Math.PI * 0.75;
      starMat.opacity = isBoss ? 0.62 + 0.38 * pop : 0.45 + 0.55 * pop;
    } else if (blinking) {
      starMat.color.setHex(0x5ef2e6);
      star.visible = true;
      star.scale.setScalar((0.55 + blinkNorm * 0.95) / baseScale);
      star.rotation.z = ctx.elapsed * 9.0;
      starMat.opacity = 0.55 + 0.45 * Math.sin(blinkNorm * Math.PI);
    } else if (isCrimsonGoldCast) {
      const pulse = 0.5 + 0.5 * Math.sin(ctx.elapsed * 22);
      starMat.color.setHex(pulse > 0.5 ? 0xffcf66 : 0xff6b3d);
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

    // Ground telegraph ring: silver-amber during final 0.26s parry cue, crimson pulse for unparryable moves.
    const ring = entry.glintRing;
    const ringMat = ring.material as THREE.MeshBasicMaterial;
    if (glint) {
      ringMat.color.setHex(isBoss ? GLINT_BOSS_PARRY_HEX : GLINT_AMBER_HEX);
      ring.visible = true;
      ring.position.set(enemy.x, groundY + 0.15, -enemy.y);
      ring.scale.setScalar(isBoss ? 0.62 + glintNorm * 1.28 : 0.55 + glintNorm * 1.15);
      ringMat.opacity = isBoss ? 0.36 + 0.56 * glintBuild : 0.28 + 0.54 * glintBuild;
    } else if (blinking) {
      ringMat.color.setHex(0x5ef2e6);
      ring.visible = true;
      ring.position.set(enemy.x, groundY + 0.15, -enemy.y);
      ring.scale.setScalar(1.25 - blinkNorm * 0.85);
      ringMat.opacity = 0.78 * (1 - blinkNorm * 0.35);
    } else if (isCrimsonGoldCast) {
      const pulse = 0.5 + 0.5 * Math.sin(ctx.elapsed * 22);
      ringMat.color.setHex(pulse > 0.5 ? 0xffcf66 : 0xff6b3d);
      ring.visible = true;
      ring.position.set(enemy.x, groundY + 0.15, -enemy.y);
      ring.scale.setScalar(1.05 + pulse * 0.85);
      ringMat.opacity = 0.44 + 0.40 * pulse;
    } else if (unparryableTelegraph) {
      ringMat.color.setHex(TELEGRAPH_CRIMSON_HEX);
      ring.visible = true;
      ring.position.set(enemy.x, groundY + 0.15, -enemy.y);
      ring.scale.setScalar(0.85 + coilNorm * 1.35);
      ringMat.opacity = (0.35 + 0.42 * telegraphPulse);
    } else {
      ring.visible = false;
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
      });
      const mesh = new THREE.Mesh(this.projectileGeometry, mat);
      mesh.castShadow = false;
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

      const mat = mesh.material as THREE.MeshStandardMaterial;
      const pulse = 0.75 + 0.25 * Math.sin(ctx.elapsed * 18 + i * 1.7);
      const golden = proj.golden === true;
      if (golden) {
        // Ronin crescent wave: a wide flat golden slash.
        mat.emissive.setRGB(1.0, 0.72, 0.2);
        mat.emissiveIntensity = 2.6 * pulse;
        const size = 1.1 + Math.sin(ctx.elapsed * 24 + i * 1.9) * 0.12;
        mesh.scale.set(size * 1.5, size * 0.22, size * 1.5);
      } else {
        const violet = i % 2 === 0;
        mat.emissive.setRGB(violet ? 0.7 : 0.35, violet ? 0.4 : 0.95, violet ? 0.95 : 0.5);
        mat.emissiveIntensity = 2.0 * pulse;

        const size = 0.72 + Math.sin(ctx.elapsed * 20 + i * 1.3) * 0.14;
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
      });
      const mesh = new THREE.Mesh(this.friendlyProjectileGeometry, mat);
      mesh.castShadow = false;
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

      const mat = mesh.material as THREE.MeshStandardMaterial;
      mat.emissive.setRGB(0.9, 0.96, 1.0);
      const pulse = 0.85 + 0.15 * Math.sin(ctx.elapsed * 24 + i * 1.3);
      mat.emissiveIntensity = 2.6 * pulse;

      const size = 0.6 + Math.sin(ctx.elapsed * 22 + i * 1.7) * 0.1;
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
      // Centered on the blade clash height so the parry ring frames the steel impact cleanly.
      mesh.position.set(clash.x, this.sampleGroundY(clash.x, clash.y) + 0.96, -clash.y);
      const p = Math.min(1, clash.age / CLASH_SPARK_DURATION);
      mesh.scale.setScalar(0.28 + Math.pow(p, 0.65) * 1.75);
      (mesh.material as THREE.MeshBasicMaterial).opacity = (1 - p) * 0.92;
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
      if (!sp || !sp.active) {
        if (this.hadActiveSparks) {
          scaleScratch.set(0, 0, 0);
          posScratch.set(0, -100, 0);
          quatScratch.identity();
          matScratch.compose(posScratch, quatScratch, scaleScratch);
          this.parrySparkMesh.setMatrixAt(i, matScratch);
        }
        continue;
      }
      activeCount++;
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
      this.parrySparkMesh.setMatrixAt(i, matScratch);
      this.parrySparkMesh.setColorAt(i, sp.kind === 'hit' ? HIT_SPARK_COLOR : PARRY_SPARK_COLOR);
    }

    if (activeCount > 0 || this.hadActiveSparks) {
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
      rig.setPhaseVisual(enemy.bossController.currentPhaseIndex);
      enemy.bossController.fillRigAnimState(this.bossRigStateScratch);
      anim.state = this.bossRigStateScratch.state;
      anim.stateProgress = this.bossRigStateScratch.progress;
    } else if (enemy.staggerTimer > 0 || enemy.stunTimer > 0) {
      anim.state = 'stagger';
      anim.stateProgress = 0.5;
    } else if (enemy.state === 'blink_out') {
      anim.state = 'spiral_cast';
      const dur = Math.max(0.08, enemy.telegraphDuration ?? 0.22);
      anim.stateProgress = Math.max(0, Math.min(1, 1 - enemy.stateTimer / dur));
    } else if (enemy.state === 'backstep') {
      anim.state = 'dash';
      anim.stateProgress = Math.max(0, Math.min(1, 1 - enemy.stateTimer / 0.2));
    } else if (enemy.state === 'telegraph') {
      anim.state = 'slash';
      const dur = Math.max(0.15, enemy.telegraphDuration ?? 0.48);
      const u = Math.max(0, Math.min(1, 1 - enemy.stateTimer / dur));
      anim.stateProgress = u * 0.22;
    } else if (enemy.state === 'attack') {
      anim.state = 'slash';
      const dur = Math.max(0.12, enemy.attackDuration ?? 0.2);
      const u = Math.max(0, Math.min(1, 1 - enemy.stateTimer / dur));
      anim.stateProgress = 0.23 + u * 0.40;
    } else if (speed > 0.35) {
      anim.state = 'run';
      anim.stateProgress = 0;
    } else {
      anim.state = 'idle';
      anim.stateProgress = 0;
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
    model.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return;
      const mat = node.material;
      if (mat instanceof THREE.MeshStandardMaterial || mat instanceof THREE.MeshPhongMaterial) {
        const isBlade = node.userData.isBlade === true;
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

        materials.push({
          mat,
          baseColor: mat.color.clone(),
          baseEmissive: mat.emissive.clone(),
          baseIntensity: mat.emissiveIntensity,
          isBlade,
        });
      }
    });

    const glintRing = this.createRingMesh(GLINT_AMBER_HEX);

    // Pre-allocated #ffe6a8 weapon/shoulder glint star attached directly to the enemy model.
    const glintStarMat = new THREE.MeshBasicMaterial({
      color: GLINT_AMBER_HEX,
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
    return { id, assetId, model, rig, prevYaw: 0, materials, glintRing, glintStar };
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
