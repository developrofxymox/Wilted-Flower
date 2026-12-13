import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { createDarkSteelMaterial } from './Characters';
import {
  createArticulatedRig,
  getCrescentSlashArcGeometry,
  PLAYER_TRAVELER_RIG_STYLE,
  type ArticulatedRig,
  type RigAnimationParams,
  type RigAnimationState,
} from './ArticulatedRig';
import { disposeModelTree } from './modelUtils';
import { applyV2SurfacePatch } from './ProceduralNormals';

const PORTRAIT_SIZE = 64;
const DEFAULT_ARC_HALF_ANGLE = Math.PI / 2.4;
/** Cyan-white (#aef2ff, perceived luma ~0.875 <= 1.05) additive slash-arc crescent. */
const SLASH_ARC_COLOR_HEX = 0xaef2ff;

/**
 * Places the articulated Wilted Traveler / Moonlit Knight directly in the world
 * scene at `(worldX, groundY, -worldY)`, drives full-body procedural animation
 * + 3-segment damped cloak physics with zero per-frame allocations, and renders
 * a throttled 64x64 upper-body portrait for the HUD.
 *
 * If `public/models/player.glb` is present, it is silently swapped in with a
 * `GLTFLoader` + `AnimationMixer` hook and the procedural rig is hidden.
 */
export class Player3D {
  public readonly group = new THREE.Group();
  /** Right-hand weapon mount the sword attaches to (child of `rig.joints.rightHandSocket`). */
  public readonly handPivot: THREE.Group;

  private readonly rig: ArticulatedRig;
  private readonly portraitRig: ArticulatedRig;
  private readonly portraitScene = new THREE.Scene();
  private readonly portraitCamera: THREE.PerspectiveCamera;
  private readonly portraitRT: THREE.WebGLRenderTarget;
  private readonly portraitPixels = new Uint8Array(PORTRAIT_SIZE * PORTRAIT_SIZE * 4);
  private readonly portraitPrevColor = new THREE.Color();
  private readonly contactShadow: THREE.Mesh;
  /** Pre-allocated 3D flat tapered crescent slash-arc mesh (visible only during active slash frames). */
  private readonly slashArcMesh: THREE.Mesh;
  private readonly slashArcMat: THREE.MeshBasicMaterial;
  private combatReach = 1.9;
  private combatArcHalfAngle = DEFAULT_ARC_HALF_ANGLE;

  // Optional GLB hook state.
  private gltfRoot: THREE.Group | null = null;
  private mixer: THREE.AnimationMixer | null = null;
  private gltfActions: {
    idle: THREE.AnimationAction | null;
    run: THREE.AnimationAction | null;
    attack: THREE.AnimationAction | null;
  } = { idle: null, run: null, attack: null };
  private currentAction: THREE.AnimationAction | null = null;
  private attackTimer = 0;
  private wasSwinging = false;

  // Procedural locomotion & combat state (zero per-frame heap allocations).
  private facingAngle = 0;
  private legsYaw = 0;
  private smoothedTurnRate = 0;
  private lastPortraitTime = -1;
  private lastPortraitFacing = Number.NaN;
  private portraitDirty = true;
  private parrying = false;

  // Reusable animation parameter structs (never re-allocated per frame).
  private readonly animParams: RigAnimationParams = {
    dt: 1 / 60,
    speedRatio: 0,
    turnRate: 0,
    state: 'idle',
    stateProgress: 0,
    legsYawOffset: 0,
  };
  private readonly portraitAnimParams: RigAnimationParams = {
    dt: 1 / 60,
    speedRatio: 0,
    turnRate: 0,
    state: 'idle',
    stateProgress: 0,
    legsYawOffset: 0,
  };
  private portraitAnimAccumDt = 0;

  // Cached non-emissive traveler materials for subtle silver-cyan dodge i-frame rim shimmer (zero allocs).
  private readonly shimmerRefs: Array<{
    mat: THREE.MeshStandardMaterial;
    baseEmissive: THREE.Color;
    baseIntensity: number;
  }> = [];
  private shimmerActive = false;

  constructor() {
    this.rig = createArticulatedRig(PLAYER_TRAVELER_RIG_STYLE);
    this.handPivot = this.rig.joints.weaponMount;
    this.group.add(this.rig.root);
    this.collectShimmerMaterials();

    // Dedicated HUD portrait rig sharing the exact same cached GPU geometries.
    this.portraitRig = createArticulatedRig({
      ...PLAYER_TRAVELER_RIG_STYLE,
      hasHipLantern: false,
      attachOdachi: false,
    });
    this.portraitScene.add(this.portraitRig.root);

    const key = new THREE.DirectionalLight(0xffffff, 3.4);
    key.position.set(-2.5, 4.0, 3.0);
    this.portraitScene.add(key);

    const rim = new THREE.DirectionalLight(0x88b4ff, 1.2);
    rim.position.set(-3.0, 2.0, -2.5);
    this.portraitScene.add(rim);

    this.portraitScene.add(new THREE.AmbientLight(0x3a4252, 0.35));

    this.portraitCamera = new THREE.PerspectiveCamera(30, 1, 0.1, 20);
    this.portraitCamera.position.set(0, 1.56, 3.05);
    this.portraitCamera.lookAt(0, 1.25, 0);

    this.portraitRT = new THREE.WebGLRenderTarget(PORTRAIT_SIZE, PORTRAIT_SIZE, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.NearestFilter,
      format: THREE.RGBAFormat,
    });

    // Dark translucent grounding contact shadow beneath the traveler's boots.
    const contactGeo = new THREE.CircleGeometry(0.65, 24);
    const contactMat = new THREE.MeshBasicMaterial({
      color: 0x000000,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    });
    this.contactShadow = new THREE.Mesh(contactGeo, contactMat);
    this.contactShadow.rotation.x = -Math.PI / 2;
    this.contactShadow.position.set(0, 0.03, 0);
    this.group.add(this.contactShadow);

    // Pre-allocated flat tapered crescent slash-arc mesh backed by the shared ArticulatedRig cache.
    // Peak opacity is clamped < 0.85 so AsciiPostProcess always renders it as translucent VFX.
    this.slashArcMat = new THREE.MeshBasicMaterial({
      color: SLASH_ARC_COLOR_HEX,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
      vertexColors: true,
    });
    this.slashArcMesh = new THREE.Mesh(getCrescentSlashArcGeometry(), this.slashArcMat);
    this.slashArcMesh.name = 'player_crescent_slash_arc';
    this.slashArcMesh.position.set(0, 1.02, 0.06);
    this.slashArcMesh.castShadow = false;
    this.slashArcMesh.receiveShadow = false;
    this.slashArcMesh.frustumCulled = false;
    this.slashArcMesh.visible = false;
    this.slashArcMesh.userData.sharedGeometry = true;
    this.rig.root.add(this.slashArcMesh);
    this.syncBladeTipAnchor();

    this.tryLoadGltf();
  }

  /** Sync true-scale blade tip anchor & crescent strike-zone dimensions (zero allocations). */
  public setCombatArc(reach: number, arcHalfAngle: number): void {
    if (reach === this.combatReach && arcHalfAngle === this.combatArcHalfAngle) return;
    this.combatReach = reach;
    this.combatArcHalfAngle = arcHalfAngle;
    this.syncBladeTipAnchor();
  }

  private syncBladeTipAnchor(): void {
    // True-scale tip reaches ~88% of effective 2D melee hit radius (reach + avg enemy radius ~0.72).
    const tipFromHand = Math.max(1.2, (this.combatReach + 0.72) * 0.88 - 0.46);
    this.rig.joints.bladeTipAnchor.position.set(0, 0, -tipFromHand);
  }

  /** Temporarily expose the additive crescent slash arc during shader warm-up (zero hitch on first swing). */
  public setWarmupVisible(warmup: boolean): void {
    if (warmup) {
      this.slashArcMat.opacity = 0.01;
      this.slashArcMesh.scale.setScalar(0.001);
      this.slashArcMesh.visible = true;
    } else {
      this.slashArcMesh.visible = false;
      this.slashArcMat.opacity = 0;
    }
  }

  /** Exposed right-hand socket joint for external VFX / trail hooks. */
  public get rightHandSocket(): THREE.Group {
    return this.rig.joints.rightHandSocket;
  }

  /** Zero-allocation world-space blade base position (updates ancestor chain only). */
  public getBladeBaseWorldPosition(out: THREE.Vector3): THREE.Vector3 {
    this.rig.joints.bladeBaseAnchor.updateWorldMatrix(true, false);
    return this.rig.joints.bladeBaseAnchor.getWorldPosition(out);
  }

  /** Zero-allocation world-space blade tip position (updates ancestor chain only). */
  public getBladeTipWorldPosition(out: THREE.Vector3): THREE.Vector3 {
    this.rig.joints.bladeTipAnchor.updateWorldMatrix(true, false);
    return this.rig.joints.bladeTipAnchor.getWorldPosition(out);
  }

  /** Asynchronously try to swap in `public/models/player.glb` (silent on failure). */
  private tryLoadGltf(): void {
    const url = `${import.meta.env.BASE_URL}models/player.glb`;
    const loader = new GLTFLoader();
    loader.load(
      url,
      (gltf) => this.onGltfLoaded(gltf),
      undefined,
      () => {
        // 404 / parse failure: keep the procedural articulated humanoid silently.
      },
    );
  }

  private onGltfLoaded(gltf: GLTF): void {
    const scene = gltf.scene;

    // Normalize: uniform 1.90-unit height, feet anchored at y = 0.
    const box = new THREE.Box3().setFromObject(scene);
    const height = box.max.y - box.min.y;
    if (height <= 0.001) return;

    const scale = 1.9 / height;
    scene.scale.setScalar(scale);
    scene.updateMatrixWorld(true);
    const fit = new THREE.Box3().setFromObject(scene);
    scene.position.y -= fit.min.y;

    const steel = createDarkSteelMaterial();
    applyV2SurfacePatch(steel, {
      normalKind: 'armor',
      normalScale: 1.15,
      isCharacter: true,
    });
    scene.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return;
      node.castShadow = true;
      const mats = node.material;
      if (Array.isArray(mats)) {
        for (let i = 0; i < mats.length; i++) {
          if (!this.isEmissive(mats[i])) {
            mats[i].dispose();
            mats[i] = steel;
          }
        }
      } else if (!this.isEmissive(mats)) {
        mats.dispose();
        node.material = steel;
      }
    });

    const clips = gltf.animations ?? [];
    const mixer = new THREE.AnimationMixer(scene);
    this.gltfActions = {
      idle: this.clipToAction(mixer, this.findClip(clips, ['idle'])),
      run: this.clipToAction(mixer, this.findClip(clips, ['run', 'walk'])),
      attack: this.clipToAction(mixer, this.findClip(clips, ['attack', 'slash'])),
    };
    this.mixer = mixer;

    this.rig.root.visible = false;
    this.gltfRoot = scene;
    this.group.add(scene);
  }

  private clipToAction(
    mixer: THREE.AnimationMixer,
    clip: THREE.AnimationClip | null,
  ): THREE.AnimationAction | null {
    return clip ? mixer.clipAction(clip) : null;
  }

  private findClip(clips: THREE.AnimationClip[], keywords: string[]): THREE.AnimationClip | null {
    for (const clip of clips) {
      const name = clip.name.toLowerCase();
      for (const keyword of keywords) {
        if (name.includes(keyword)) return clip;
      }
    }
    return null;
  }

  private collectShimmerMaterials(): void {
    const seen = new Set<THREE.MeshStandardMaterial>();
    this.rig.root.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return;
      // Skip the weapon mount subtree and emissive lantern core so their colors stay untouched.
      if (node.userData.isEmissive || node.userData.isBlade) return;
      const mat = node.material;
      if (!(mat instanceof THREE.MeshStandardMaterial)) return;
      if (seen.has(mat)) return;
      seen.add(mat);
      if (this.isEmissive(mat)) return;
      this.shimmerRefs.push({
        mat,
        baseEmissive: mat.emissive.clone(),
        baseIntensity: mat.emissiveIntensity,
      });
    });
  }

  private applyDodgeIFrameShimmer(ratio: number): void {
    if (ratio > 0.005) {
      // Smooth silver-cyan rim shimmer (#9cecff) clamped cleanly <= 0.42 so ASCII silhouette stays crisp.
      const strength = Math.pow(Math.min(1, ratio), 0.72) * 0.42;
      for (let i = 0; i < this.shimmerRefs.length; i++) {
        const ref = this.shimmerRefs[i];
        ref.mat.emissive.setRGB(0.56, 0.91, 1.0);
        ref.mat.emissiveIntensity = ref.baseIntensity + strength;
      }
      this.shimmerActive = true;
    } else if (this.shimmerActive) {
      for (let i = 0; i < this.shimmerRefs.length; i++) {
        const ref = this.shimmerRefs[i];
        ref.mat.emissive.copy(ref.baseEmissive);
        ref.mat.emissiveIntensity = ref.baseIntensity;
      }
      this.shimmerActive = false;
    }
  }

  private isEmissive(mat: THREE.Material): boolean {
    if (!('emissive' in mat)) return false;
    const emissive = (mat as THREE.MeshStandardMaterial).emissive;
    if (!emissive) return false;
    const intensity = (mat as THREE.MeshStandardMaterial).emissiveIntensity ?? 1;
    return (emissive.r > 0.01 || emissive.g > 0.01 || emissive.b > 0.01) && intensity > 0.01;
  }

  public update(
    dt: number,
    moveX: number,
    moveY: number,
    sprint: boolean,
    wading: boolean,
    aimX: number,
    aimY: number,
    worldX: number,
    worldY: number,
    dashing: boolean,
    swinging: boolean,
    groundY = 0,
    swingProgress = 0,
    parryProgress = 0,
    dashProgress = 0,
    staggerProgress = 0,
    dodgeIFrameRatio = 0,
  ): void {
    this.group.position.set(worldX, groundY, -worldY);

    const speed = Math.hypot(moveX, moveY);
    const moving = speed > 0.05;
    const prevFacing = this.facingAngle;

    // Smoothly face the aim direction (upper body + blade).
    const aimLen = Math.hypot(aimX, aimY);
    if (aimLen > 0.001) {
      const target = Math.atan2(aimX, -aimY);
      let diff = target - this.facingAngle;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      this.facingAngle += diff * Math.min(1, dt * 14);
    }

    // Compute signed yaw angular velocity for damped cloak centrifugal trailing.
    let deltaYaw = this.facingAngle - prevFacing;
    while (deltaYaw > Math.PI) deltaYaw -= Math.PI * 2;
    while (deltaYaw < -Math.PI) deltaYaw += Math.PI * 2;
    const rawTurnRate = dt > 0.0001 ? deltaYaw / dt : 0;
    this.smoothedTurnRate += (rawTurnRate - this.smoothedTurnRate) * Math.min(1, dt * 12);

    // Legs orient toward travel when moving, toward aim when idle.
    const legsTarget = moving ? Math.atan2(moveX, -moveY) : this.facingAngle;
    let offset = legsTarget - this.facingAngle;
    while (offset > Math.PI) offset -= Math.PI * 2;
    while (offset < -Math.PI) offset += Math.PI * 2;
    this.legsYaw += (offset - this.legsYaw) * Math.min(1, dt * 10);

    // Avoid double-sinking when riverbed elevation already dips below water level (y = 0).
    const sink = wading ? Math.min(0, -0.24 - Math.min(0, groundY)) : 0;
    this.rig.root.rotation.y = this.facingAngle;
    this.rig.root.position.y = sink;

    // Select active procedural animation state & normalized progress.
    let state: RigAnimationState = 'idle';
    let stateProgress = 0;
    if (staggerProgress > 0) {
      state = 'stagger';
      stateProgress = staggerProgress;
    } else if (this.parrying || parryProgress > 0) {
      state = 'parry';
      stateProgress = parryProgress > 0 ? parryProgress : 0.5;
    } else if (swinging || swingProgress > 0) {
      state = 'slash';
      stateProgress = swingProgress;
    } else if (dashing) {
      state = 'dash';
      stateProgress = dashProgress;
    } else if (moving) {
      state = 'run';
      stateProgress = 0;
    }

    const speedRatio = dashing
      ? 1.85
      : moving
        ? Math.min(1.2, speed * (sprint ? 1.05 : 0.62) * (wading ? 0.55 : 1.0))
        : 0;

    const ap = this.animParams;
    ap.dt = dt;
    ap.speedRatio = speedRatio;
    ap.turnRate = this.smoothedTurnRate;
    ap.state = state;
    ap.stateProgress = stateProgress;
    ap.legsYawOffset = this.legsYaw;
    this.rig.updateAnimation(ap);

    // Sweep & fade the pre-allocated 3D crescent slash arc across the exact horizontal strike zone
    // during active slash frames (visible = false when idle; zero per-frame allocations).
    if (state === 'slash' && swingProgress >= 0.20 && swingProgress <= 0.68) {
      const activeStart = 0.21;
      const activeEnd = 0.56;
      const fadeEnd = 0.68;
      const sweepT = Math.max(0, Math.min(1, (swingProgress - activeStart) / (activeEnd - activeStart)));
      let alpha: number;
      if (swingProgress < 0.28) {
        alpha = (swingProgress - 0.20) / 0.08;
      } else if (swingProgress <= 0.50) {
        alpha = 1.0;
      } else {
        alpha = Math.max(0, 1 - (swingProgress - 0.50) / (fadeEnd - 0.50));
      }
      // Keep peak opacity <= 0.82 (< 0.85) so AsciiPostProcess always renders as luminous VFX.
      this.slashArcMat.opacity = alpha * 0.82;
      const arcRadius = this.combatReach + 0.36;
      const radScale = arcRadius * (0.86 + 0.16 * Math.sin(sweepT * Math.PI * 0.65));
      const arcWidthRatio = this.combatArcHalfAngle / DEFAULT_ARC_HALF_ANGLE;
      this.slashArcMesh.scale.set(radScale * arcWidthRatio, 1, radScale);
      this.slashArcMesh.rotation.y = (-0.36 + sweepT * 0.64) * this.combatArcHalfAngle;
      this.slashArcMesh.visible = true;
    } else if (this.slashArcMesh.visible) {
      this.slashArcMesh.visible = false;
      this.slashArcMat.opacity = 0;
    }

    this.applyDodgeIFrameShimmer(dodgeIFrameRatio);
    this.updateGltf(dt, moving, swinging, sink);

    // Accumulate elapsed dt for the throttled HUD portrait rig (avoids 60 Hz idle updates when hidden/throttled).
    this.portraitAnimAccumDt += dt;
  }

  private updateGltf(dt: number, moving: boolean, swinging: boolean, sink: number): void {
    if (!this.mixer || !this.gltfRoot) return;

    this.gltfRoot.rotation.y = this.facingAngle;
    this.gltfRoot.position.y = sink;

    if (swinging && !this.wasSwinging) {
      this.attackTimer = Math.max(this.attackTimer, 0.28);
    }
    this.wasSwinging = swinging;
    this.attackTimer = Math.max(0, this.attackTimer - dt);

    let action: THREE.AnimationAction | null;
    if (this.attackTimer > 0) action = this.gltfActions.attack;
    else if (moving) action = this.gltfActions.run;
    else action = this.gltfActions.idle;

    if (action && action !== this.currentAction) {
      action.reset();
      action.fadeIn(0.25);
      action.play();
      if (this.currentAction) this.currentAction.fadeOut(0.25);
      this.currentAction = action;
    }

    this.mixer.update(dt);
  }

  public renderPortrait(
    renderer: THREE.WebGLRenderer,
    elapsed: number,
    hudVisible = true,
  ): void {
    if (!hudVisible) return;
    // Steady 4 Hz throttle (~0.25s) so synchronous GPU readback (`readRenderTargetPixels`)
    // never stalls the WebGL/ANGLE command queue during rapid combat turning.
    const turned =
      Number.isNaN(this.lastPortraitFacing) ||
      Math.abs(this.facingAngle - this.lastPortraitFacing) > 0.08;
    const minInterval = turned ? 0.25 : 0.45;
    if (elapsed - this.lastPortraitTime < minInterval) return;
    this.lastPortraitTime = elapsed;
    this.lastPortraitFacing = this.facingAngle;

    // Advance the HUD portrait rig only when a throttled portrait render actually fires.
    this.portraitRig.root.rotation.y = this.facingAngle;
    const pp = this.portraitAnimParams;
    pp.dt = Math.min(0.5, this.portraitAnimAccumDt || 1 / 60);
    this.portraitAnimAccumDt = 0;
    pp.speedRatio = 0;
    pp.turnRate = 0;
    pp.state = 'idle';
    pp.stateProgress = 0;
    pp.legsYawOffset = 0;
    this.portraitRig.updateAnimation(pp);

    const prevTarget = renderer.getRenderTarget();
    renderer.getClearColor(this.portraitPrevColor);
    const prevAlpha = renderer.getClearAlpha();

    renderer.setRenderTarget(this.portraitRT);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    renderer.render(this.portraitScene, this.portraitCamera);
    renderer.readRenderTargetPixels(
      this.portraitRT,
      0,
      0,
      PORTRAIT_SIZE,
      PORTRAIT_SIZE,
      this.portraitPixels,
    );

    renderer.setRenderTarget(prevTarget);
    renderer.setClearColor(this.portraitPrevColor, prevAlpha);
    this.portraitDirty = true;
  }

  /** Returns true once whenever fresh portrait pixels are ready for the HUD canvas. */
  public consumePortraitDirty(): boolean {
    if (!this.portraitDirty) return false;
    this.portraitDirty = false;
    return true;
  }

  public getPortraitPixels(): Uint8Array {
    return this.portraitPixels;
  }

  /** Drive the parry guard pose from the engine while the parry window is open. */
  public setParrying(parrying: boolean): void {
    this.parrying = parrying;
  }

  public dispose(): void {
    // Dispose per-instance rig materials ONLY (never the shared cached GPU geometries).
    this.rig.dispose();
    this.portraitRig.dispose();
    this.slashArcMat.dispose();
    this.contactShadow.geometry.dispose();
    (this.contactShadow.material as THREE.Material).dispose();
    this.portraitRT.dispose();

    if (this.mixer) {
      this.mixer.stopAllAction();
      this.mixer = null;
    }
    if (this.gltfRoot) {
      disposeModelTree(this.gltfRoot);
      this.gltfRoot = null;
    }
  }
}
