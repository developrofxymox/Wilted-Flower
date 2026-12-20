import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import {
  CHARACTER_BODY_PRESETS,
  cloneBodyConfig,
  createDarkSteelMaterial,
  type BodyPresetId,
  type CharacterBodyConfig,
} from './Characters';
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
import type { PlayerWeaponId } from './Weapon';

const PORTRAIT_SIZE = 64;
const DEFAULT_ARC_HALF_ANGLE = Math.PI / 2.4;
/** Cyan-white (#aef2ff, perceived luma ~0.875 <= 1.05) additive slash-arc crescent. */
const SLASH_ARC_COLOR_HEX = 0xaef2ff;
/** Handheld torch warm amber PointLight constants (castShadow = false). */
const TORCH_LIGHT_COLOR_HEX = 0xffae4a;
const TORCH_LIGHT_BASE_INTENSITY = 26.0;
const TORCH_LIGHT_DISTANCE = 17.0;
const TORCH_LIGHT_DECAY = 1.35;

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
  /** Right-hand weapon mount the main-hand weapon attaches to (child of `rig.joints.rightHandSocket`). */
  public readonly handPivot: THREE.Group;
  /** Left-hand weapon mount dual-wielded off-hand weapons attach to (child of `rig.joints.leftHandSocket`). */
  public readonly leftHandPivot: THREE.Group;
  /** Pre-allocated warm amber PointLight for the handheld torch (added to world scene by Engine). */
  public readonly torchLight: THREE.PointLight;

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
  /** Pre-allocated compact wooden/iron handheld torch attached to `rig.joints.leftHandSocket`. */
  private readonly torchGroup: THREE.Group;
  private readonly torchFlameTip: THREE.Mesh;
  private torchActive = false;
  private torchClock = 0;
  private torchFlickerNorm = 0;
  private equippedWeaponId: PlayerWeaponId = 'moonlit_blade';
  private combatReach = 1.9;
  private combatArcHalfAngle = DEFAULT_ARC_HALF_ANGLE;
  private bodyConfig: CharacterBodyConfig = cloneBodyConfig(CHARACTER_BODY_PRESETS.traveler_cloak);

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
  private previewYawDeg = 0;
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
    this.rig = createArticulatedRig({
      ...PLAYER_TRAVELER_RIG_STYLE,
      enableModularBody: true,
    });
    this.handPivot = this.rig.joints.weaponMount;
    this.leftHandPivot = this.rig.joints.leftWeaponMount;
    this.group.add(this.rig.root);
    this.collectShimmerMaterials();

    // Pre-allocate compact wooden/iron handheld torch + warm amber PointLight once at init.
    this.torchGroup = new THREE.Group();
    this.torchGroup.name = 'player_handheld_torch';
    this.torchGroup.position.set(0, -0.04, 0.05);
    this.torchGroup.rotation.x = Math.PI * 0.42;

    const woodMat = new THREE.MeshStandardMaterial({
      color: 0x472e1c,
      roughness: 0.88,
      metalness: 0.08,
      flatShading: true,
    });
    const ironMat = new THREE.MeshStandardMaterial({
      color: 0x4e5662,
      roughness: 0.46,
      metalness: 0.52,
      flatShading: true,
    });
    // Warm ember head (#ffbe5c, perceived luma ~0.777 <= 1.08 clamped cleanly).
    const emberMat = new THREE.MeshStandardMaterial({
      color: 0xffbe5c,
      emissive: 0xffa63a,
      emissiveIntensity: 0.88,
      roughness: 0.25,
      metalness: 0.05,
      flatShading: true,
    });

    const shaftMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.036, 0.56, 6), woodMat);
    shaftMesh.position.set(0, 0.14, 0);
    shaftMesh.castShadow = true;
    this.torchGroup.add(shaftMesh);

    const collarMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.044, 0.11, 6), ironMat);
    collarMesh.position.set(0, 0.43, 0);
    collarMesh.castShadow = true;
    this.torchGroup.add(collarMesh);

    const emberCore = new THREE.Mesh(new THREE.DodecahedronGeometry(0.088, 0), emberMat);
    emberCore.position.set(0, 0.51, 0);
    emberCore.castShadow = false;
    emberCore.userData.isEmissive = true;
    this.torchGroup.add(emberCore);

    this.torchFlameTip = new THREE.Mesh(new THREE.ConeGeometry(0.062, 0.19, 6), emberMat);
    this.torchFlameTip.position.set(0, 0.62, 0);
    this.torchFlameTip.castShadow = false;
    this.torchFlameTip.userData.isEmissive = true;
    this.torchGroup.add(this.torchFlameTip);

    this.torchGroup.visible = false;
    this.rig.joints.leftHandSocket.add(this.torchGroup);

    this.torchLight = new THREE.PointLight(
      TORCH_LIGHT_COLOR_HEX,
      0,
      TORCH_LIGHT_DISTANCE,
      TORCH_LIGHT_DECAY,
    );
    this.torchLight.castShadow = false;
    // Keep permanently visible so Three.js NUM_POINT_LIGHTS stays constant and never recompiles
    // WebGL shaders on toggle; intensity drives lit (26 + flicker) vs stowed (0).
    this.torchLight.visible = true;
    this.torchLight.position.set(0, 1.38, 0);

    // Dedicated HUD portrait rig sharing the exact same cached GPU geometries.
    this.portraitRig = createArticulatedRig({
      ...PLAYER_TRAVELER_RIG_STYLE,
      hasHipLantern: false,
      attachOdachi: false,
      enableModularBody: true,
    });
    this.portraitScene.add(this.portraitRig.root);
    this.rig.applyBodyConfig(this.bodyConfig);
    this.portraitRig.applyBodyConfig(this.bodyConfig);

    const key = new THREE.DirectionalLight(0xffffff, 3.4);
    key.position.set(-2.5, 4.0, 3.0);
    this.portraitScene.add(key);

    const rim = new THREE.DirectionalLight(0x88b4ff, 1.2);
    rim.position.set(-3.0, 2.0, -2.5);
    this.portraitScene.add(rim);

    this.portraitScene.add(new THREE.AmbientLight(0x3a4252, 0.35));

    this.portraitCamera = new THREE.PerspectiveCamera(30, 1, 0.1, 20);
    this.portraitCamera.position.set(0, 1.62, 3.05);
    this.portraitCamera.lookAt(0, 1.38, 0);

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

  /** Sync active main-hand weapon posture, slash-arc tint, and strike reach (zero allocations). */
  public setEquippedWeapon(
    id: PlayerWeaponId,
    reach: number,
    arcHalfAngle: number,
    slashArcColorHex: number,
  ): void {
    this.equippedWeaponId = id;
    this.slashArcMat.color.setHex(slashArcColorHex);
    this.setCombatArc(reach, arcHalfAngle);
  }

  /** Return a readonly view of the current modular character body configuration. */
  public getBodyConfig(): Readonly<CharacterBodyConfig> {
    return this.bodyConfig;
  }

  /** Live-update any subset of Body Maker fields on both world and portrait rigs (zero runtime allocs). */
  public setBodyConfig(patch: Partial<CharacterBodyConfig>): Readonly<CharacterBodyConfig> {
    Object.assign(this.bodyConfig, patch);
    this.rig.applyBodyConfig(this.bodyConfig);
    this.portraitRig.applyBodyConfig(this.bodyConfig);
    this.portraitDirty = true;
    return this.bodyConfig;
  }

  /** Load one of the 5 built-in character body mesh presets live onto the player rig. */
  public applyBodyPreset(presetId: BodyPresetId): Readonly<CharacterBodyConfig> {
    const preset = CHARACTER_BODY_PRESETS[presetId];
    Object.assign(this.bodyConfig, preset);
    this.rig.applyBodyConfig(this.bodyConfig);
    this.portraitRig.applyBodyConfig(this.bodyConfig);
    this.portraitDirty = true;
    return this.bodyConfig;
  }

  /** Reset custom body edits back to the default `traveler_cloak` preset. */
  public resetBodyConfig(): Readonly<CharacterBodyConfig> {
    this.setPreviewYawDeg(0);
    return this.applyBodyPreset('traveler_cloak');
  }

  /** Return the live Body Maker 360° preview yaw offset in degrees (0 when unrotated). */
  public getPreviewYawDeg(): number {
    return this.previewYawDeg;
  }

  /** Rotate the player rig live while paused in the Body Maker drawer (zero allocations). */
  public setPreviewYawDeg(deg: number): void {
    const wrapped = ((deg % 360) + 360) % 360;
    this.previewYawDeg = wrapped;
    const totalYaw = this.facingAngle + THREE.MathUtils.degToRad(wrapped);
    this.rig.root.rotation.y = totalYaw;
    if (this.gltfRoot) {
      this.gltfRoot.rotation.y = totalYaw;
    }
    this.portraitDirty = true;
  }

  /** Toggle the pre-allocated off-hand handheld torch mesh and warm PointLight intensity (zero allocations, no shader recompile). */
  public setTorchActive(active: boolean): void {
    this.torchActive = active;
    this.torchGroup.visible = active;
    // Never toggle torchLight.visible (keeps NUM_POINT_LIGHTS constant in WebGL shaders).
    if (!active) {
      this.torchLight.intensity = 0;
      this.torchFlickerNorm = 0;
    } else {
      this.torchLight.intensity = TORCH_LIGHT_BASE_INTENSITY;
      this.torchFlickerNorm = 1.0;
    }
  }

  /** True when the handheld off-hand torch is lit. */
  public get isTorchActive(): boolean {
    return this.torchActive;
  }

  /** Current normalized torch flicker strength (`0` when inactive, `~0.87..1.13` when lit). */
  public get torchLightStrength(): number {
    return this.torchActive ? this.torchFlickerNorm : 0;
  }

  private syncBladeTipAnchor(): void {
    // True-scale tip reaches ~88% of effective 2D melee hit radius (reach + avg enemy radius ~0.72).
    const tipFromHand = Math.max(1.05, (this.combatReach + 0.72) * 0.88 - 0.46);
    this.rig.joints.bladeTipAnchor.position.set(0, 0, -tipFromHand);
  }

  /** Temporarily expose the additive crescent slash arc & torch during shader warm-up (zero hitch). */
  public setWarmupVisible(warmup: boolean): void {
    if (warmup) {
      this.slashArcMat.opacity = 0.01;
      this.slashArcMesh.scale.setScalar(0.001);
      this.slashArcMesh.visible = true;
      this.torchGroup.visible = true;
    } else {
      this.slashArcMesh.visible = false;
      this.slashArcMat.opacity = 0;
      this.torchGroup.visible = this.torchActive;
    }
  }

  /** Exposed right-hand socket joint for external VFX / trail hooks. */
  public get rightHandSocket(): THREE.Group {
    return this.rig.joints.rightHandSocket;
  }

  /** Exposed left-hand socket joint for off-hand weapon/torch hooks. */
  public get leftHandSocket(): THREE.Group {
    return this.rig.joints.leftHandSocket;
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
    swingDir: 1 | -1 = 1,
    emberCastProgress = 0,
    comboStep = 0,
    isChainedSwing = false,
  ): void {
    this.group.position.set(worldX, groundY, -worldY);
    this.torchClock += dt;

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
    this.rig.root.rotation.y = this.facingAngle + THREE.MathUtils.degToRad(this.previewYawDeg);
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
    } else if (emberCastProgress > 0) {
      state = 'ember_cast';
      stateProgress = emberCastProgress;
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
    ap.swingDir = swingDir;
    ap.comboStep = comboStep;
    ap.isChainedSwing = isChainedSwing;
    ap.holdingTorch = this.torchActive;
    ap.heavyWeapon = this.equippedWeaponId === 'sentinel_greatsword';
    ap.dualWield = this.equippedWeaponId === 'ash_twin_sickles';
    this.rig.updateAnimation(ap);

    // Zero-allocation handheld torch flame flicker + world-space PointLight sync.
    // torchLight.visible remains permanently true to prevent WebGL shader recompilation hitches.
    if (this.torchActive) {
      const flicker =
        Math.sin(this.torchClock * 9.5) + 0.5 * Math.sin(this.torchClock * 21.3);
      const norm = 1.0 + 0.085 * flicker;
      this.torchFlickerNorm = norm;
      this.torchLight.intensity = TORCH_LIGHT_BASE_INTENSITY * norm;
      const sinF = Math.sin(this.facingAngle);
      const cosF = Math.cos(this.facingAngle);
      this.torchLight.position.set(
        worldX + (-0.38 * cosF + 0.52 * sinF),
        groundY + sink + 1.38,
        -worldY + (0.38 * sinF + 0.52 * cosF),
      );
      this.torchFlameTip.scale.set(
        1.0 + 0.04 * flicker,
        1.0 + 0.11 * flicker,
        1.0 + 0.04 * flicker,
      );
    } else if (this.torchLight.intensity > 0) {
      this.torchLight.intensity = 0;
      this.torchFlickerNorm = 0;
    }

    // Sweep & fade the pre-allocated 3D crescent slash arc across the full horizontal carry-through
    // during active slash frames (visible = false when idle; zero per-frame allocations).
    if (state === 'slash' && swingProgress >= 0.20 && swingProgress <= 0.72) {
      const activeStart = 0.21;
      const activeEnd = 0.58;
      const fadeEnd = 0.72;
      const sweepT = Math.max(0, Math.min(1, (swingProgress - activeStart) / (activeEnd - activeStart)));
      let alpha: number;
      if (swingProgress < 0.27) {
        alpha = (swingProgress - 0.20) / 0.07;
      } else if (swingProgress <= 0.54) {
        alpha = 1.0;
      } else {
        alpha = Math.max(0, 1 - (swingProgress - 0.54) / (fadeEnd - 0.54));
      }
      // Keep peak opacity <= 0.82 (< 0.85) so AsciiPostProcess always renders as luminous VFX.
      this.slashArcMat.opacity = alpha * 0.82;
      const arcRadius = this.combatReach + 0.36;
      const radScale = arcRadius * (0.86 + 0.16 * Math.sin(sweepT * Math.PI * 0.65));
      const arcWidthRatio = this.combatArcHalfAngle / DEFAULT_ARC_HALF_ANGLE;
      this.slashArcMesh.scale.set(radScale * arcWidthRatio * swingDir, 1, radScale);
      this.slashArcMesh.rotation.y = swingDir * (-0.48 + sweepT * 0.94) * this.combatArcHalfAngle;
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
    this.rig.joints.leftHandSocket.remove(this.torchGroup);
    disposeModelTree(this.torchGroup);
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
