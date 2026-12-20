import * as THREE from 'three';
import type { TerrainGrid } from '../core/TerrainGrid';
import type { CollisionSystem } from '../core/CollisionSystem';

export const MAX_HAZARD_PROJECTILES = 256;
export const MAX_HAZARD_RINGS = 8;
export const MAX_HAZARD_ZONES = 40;
export const MAX_BEAM_LANES = 32;
export const MAX_ROTATING_BEAMS = 4;
const ROTATING_BEAM_SLOT_START = MAX_BEAM_LANES - MAX_ROTATING_BEAMS;
const ROTATING_BEAM_HIT_COOLDOWN = 0.45;
export const MAX_HAZARD_METEORS = 32;
const ARENA_RING_SLOT = MAX_HAZARD_RINGS - 1;
/** Halved radial expansion speed (0.5x) so shockwave rings roll smoothly while keeping distance-scaling AOE. */
const SHOCKWAVE_RING_SPEED_MULT = 0.5;
/** Tightened Touhou-style core hitbox ratio (hitRadius = visualRadius * 0.68) for crisp, fair curtain weaving. */
const TOUHOU_CORE_HITBOX_RATIO = 0.68;
const DELAYED_BLOOM_STOP_DIST = 3.5;
const DELAYED_BLOOM_HANG_TIME = 0.45;
const DELAYED_BLOOM_MIN_SPEED = 0.08;

export type FanParryMode = 'none' | 'center' | 'center_flanks' | 'two_cyan';
export type HazardProjectileStyle = 'orb' | 'ghostfire' | 'ember_lance';

const DEFLECT_RANGE = 2.65;
const DEFLECT_SPEED_MULT = 1.8;
const DEFLECT_DAMAGE_MULT = 2.2;
const DEFLECT_MIN_DAMAGE = 32;
const DEFLECT_DEFAULT_POSTURE = 35;
const ZONE_FADE_OUT = 0.22;
const PROJECTILE_LIFE_FADE_WINDOW = 0.50;
const PROJECTILE_IMPACT_FADE_TIME = 0.26;
const PROJECTILE_CLEAR_FADE_TIME = 0.34;
const PROJECTILE_FADE_DRAG = 9.0;
const METEOR_FALL_WINDOW = 0.28;
const METEOR_FALL_HEIGHT = 18.0;
const METEOR_IMPACT_BURST_TIME = 0.22;
const METEOR_CAMERA_PUNCH = 0.08;
const MAX_HAZARD_LUMA = 1.1;

// Linear-space luminance-clamped (<= 1.1 luma) unified hazard palette:
// Calibrated in true linear RGB so AsciiPostProcess tonemapping renders unmistakable
// Deep Crimson-Orange (#ff3b2f) for unparryable, Electric Cyan (#5ceeff / #7ef2ff) for parryable,
// and Solar Gold-White (#fff2a6) for deflected friendly projectiles.
const COL_CRIMSON_R = 1.0;
const COL_CRIMSON_G = 0.042;
const COL_CRIMSON_B = 0.025;

const COL_CYAN_R = 0.045;
const COL_CYAN_G = 0.84;
const COL_CYAN_B = 1.05;

const COL_GOLD_R = 1.05;
const COL_GOLD_G = 0.88;
const COL_GOLD_B = 0.30;

// Ember Lance player ability palette (#9ef6ff solar-cyan core <-> #ffe49e warm solar trail, clamped <= 1.1 luma).
const COL_EMBER_CORE_R = 0.38;
const COL_EMBER_CORE_G = 0.94;
const COL_EMBER_CORE_B = 1.06;
const COL_EMBER_TRAIL_R = 1.05;
const COL_EMBER_TRAIL_G = 0.86;
const COL_EMBER_TRAIL_B = 0.42;

// Ghostfire bolt palette matched to unified language:
// Electric Cyan (#5ceeff / #7ef2ff) when parryable, Deep Crimson-Orange (#ff3b2f <-> #ff5a32) when unparryable.
const COL_GHOST_TEAL_R = COL_CYAN_R;
const COL_GHOST_TEAL_G = COL_CYAN_G;
const COL_GHOST_TEAL_B = COL_CYAN_B;

const COL_GHOST_CRIMSON_R = COL_CRIMSON_R;
const COL_GHOST_CRIMSON_G = COL_CRIMSON_G;
const COL_GHOST_CRIMSON_B = COL_CRIMSON_B;

const COL_GHOST_CORE_R = 1.02;
const COL_GHOST_CORE_G = 0.095;
const COL_GHOST_CORE_B = 0.032;

// Ground telegraph progression: Deep Crimson (#ff3b2f) -> bright orange-crimson (#ff6338) right before detonation.
const COL_TELE_AMBER_R = COL_CRIMSON_R;
const COL_TELE_AMBER_G = 0.075;
const COL_TELE_AMBER_B = 0.035;

const COL_TELE_CRIMS_R = 1.0;
const COL_TELE_CRIMS_G = 0.145;
const COL_TELE_CRIMS_B = 0.048;

// Falling meteor lance palette (clamped <= 1.1 luma): Deep Crimson (#ff3b2f) -> bright orange-crimson (#ff6338).
const COL_METEOR_GOLD_R = 1.0;
const COL_METEOR_GOLD_G = 0.16;
const COL_METEOR_GOLD_B = 0.05;

const COL_METEOR_CRIMS_R = COL_CRIMSON_R;
const COL_METEOR_CRIMS_G = COL_CRIMSON_G;
const COL_METEOR_CRIMS_B = COL_CRIMSON_B;

/**
 * Build a crisp bordered corridor outline geometry in the XZ plane (1x1 unit footprint, y = 0):
 * left/right danger rails + front/back end-caps, so linear beam lanes never render as solid squares.
 */
function createBeamCorridorGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const pushQuadXZ = (x0: number, x1: number, z0: number, z1: number): void => {
    positions.push(
      x0, 0, z0,
      x1, 0, z0,
      x1, 0, z1,
      x0, 0, z0,
      x1, 0, z1,
      x0, 0, z1,
    );
  };
  // Crisp left & right border rails along the full corridor length.
  pushQuadXZ(-0.5, -0.40, -0.5, 0.5);
  pushQuadXZ(0.40, 0.5, -0.5, 0.5);
  // Crisp front & rear end-cap bars framing the exact lane endpoints.
  pushQuadXZ(-0.40, 0.40, -0.5, -0.475);
  pushQuadXZ(-0.40, 0.40, 0.475, 0.5);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Build a sleek tapered vertical shard/lance geometry pointing straight down (`y = 0` spear tip,
 * flaring to radius `0.38` at `y = 0.9`, then tapering into a radiant tail up to `y = 4.6`).
 */
function createMeteorLanceGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const sides = 6;
  const midY = 0.92;
  const midR = 0.38;
  const topY = 4.6;
  const topR = 0.03;

  for (let i = 0; i < sides; i++) {
    const a0 = (i / sides) * Math.PI * 2;
    const a1 = ((i + 1) / sides) * Math.PI * 2;
    const c0 = Math.cos(a0);
    const s0 = Math.sin(a0);
    const c1 = Math.cos(a1);
    const s1 = Math.sin(a1);

    const mx0 = c0 * midR;
    const mz0 = s0 * midR;
    const mx1 = c1 * midR;
    const mz1 = s1 * midR;

    const tx0 = c0 * topR;
    const tz0 = s0 * topR;
    const tx1 = c1 * topR;
    const tz1 = s1 * topR;

    // Sharp downward spearhead cone (tip at origin -> mid collar).
    positions.push(
      0, 0, 0,
      mx1, midY, mz1,
      mx0, midY, mz0,
    );
    // Elongated tapered upper shard tail (mid collar -> needle spire).
    positions.push(
      mx0, midY, mz0,
      mx1, midY, mz1,
      tx1, topY, tz1,
      mx0, midY, mz0,
      tx1, topY, tz1,
      tx0, topY, tz0,
    );
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

const PROJECTILE_VERTEX_SHADER = /* glsl */ `
  attribute float aOpacity;
  varying vec3 vColor;
  varying float vAlpha;
  varying vec3 vViewNormal;

  void main() {
    vAlpha = aOpacity;
    #ifdef USE_INSTANCING_COLOR
      vColor = instanceColor;
    #else
      vColor = vec3(1.0);
    #endif
    vec4 mvPos = vec4(position, 1.0);
    vec3 instNormal = normal;
    #ifdef USE_INSTANCING
      mvPos = instanceMatrix * mvPos;
      instNormal = mat3(instanceMatrix) * normal;
    #endif
    vViewNormal = normalize(normalMatrix * instNormal);
    gl_Position = projectionMatrix * modelViewMatrix * mvPos;
  }
`;

const PROJECTILE_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;
  uniform vec3 uBaseColor;
  varying vec3 vColor;
  varying float vAlpha;
  varying vec3 vViewNormal;

  void main() {
    if (vAlpha <= 0.005) discard;
    // Neutral white uBaseColor (0xffffff) multiplied by per-instance color with crisp core shading.
    float facing = clamp(abs(vViewNormal.z), 0.0, 1.0);
    float coreLift = 0.88 + 0.18 * facing;
    vec3 col = vColor * uBaseColor * coreLift;
    float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
    if (lum > 1.1) {
      col *= 1.1 / max(lum, 0.0001);
    }
    gl_FragColor = vec4(col, vAlpha);
  }
`;

interface ProjectileSlot {
  active: boolean;
  fading: boolean;
  fadeTimer: number;
  fadeDuration: number;
  style: HazardProjectileStyle;
  x: number;
  z: number;
  vx: number;
  vz: number;
  speed: number;
  radius: number;
  damage: number;
  postureDamage: number;
  life: number;
  maxLife: number;
  parryable: boolean;
  friendly: boolean;
  sourceEnemyId: string | null;
  // Touhou danmaku per-bullet kinematics (pre-allocated scalar fields, zero per-frame allocations).
  angularVel: number;
  accel: number;
  minSpeed: number;
  maxSpeed: number;
  age: number;
  bloomDelay: number;
  bloomBurstSpeed: number;
  bloomShiftAngle: number;
  bloomTriggered: boolean;
}

interface ShockwaveRingSlot {
  active: boolean;
  persistent: boolean;
  x: number;
  z: number;
  radius: number;
  maxRadius: number;
  safeRadius: number;
  expandSpeed: number;
  thickness: number;
  damage: number;
  pushbackImpulse: number;
  hasHitPlayer: boolean;
  hitCooldown: number;
  r: number;
  g: number;
  b: number;
}

interface GroundZoneSlot {
  active: boolean;
  isMeteor: boolean;
  isBlightPool: boolean;
  impactTriggered: boolean;
  x: number;
  z: number;
  radius: number;
  telegraphTime: number;
  activeTime: number;
  elapsed: number;
  damage: number;
  hasHitPlayer: boolean;
  hitCooldown: number;
  r: number;
  g: number;
  b: number;
}

interface BeamLaneSlot {
  active: boolean;
  rotating: boolean;
  anchorX: number;
  anchorZ: number;
  angularSpeed: number;
  beamAngle: number;
  x: number;
  z: number;
  rotY: number;
  width: number;
  length: number;
  telegraphTime: number;
  activeTime: number;
  elapsed: number;
  damage: number;
  hasHitPlayer: boolean;
  hitCooldown: number;
  r: number;
  g: number;
  b: number;
}

/** Pre-allocated player snapshot passed into `HazardPool.update()` (zero allocations). */
export interface HazardPlayerState {
  x: number;
  z: number;
  aimX: number;
  aimZ: number;
  radius: number;
  isDashing: boolean;
  isParryActive: boolean;
  onDamage: (damage: number, knockDirX: number, knockDirZ: number) => void;
  onPushback?: (impulseX: number, impulseZ: number) => void;
  onBlightSlow?: (duration: number) => void;
  onParryDeflect: (projX: number, projZ: number, dirX: number, dirZ: number) => void;
  onCameraPunch?: (dirX: number, dirZ: number, amount: number) => void;
}

/** Lightweight enemy read/damage bridge so `HazardPool` stays decoupled from `Engine`. */
export interface HazardEnemyBridge {
  getEnemies(): readonly {
    id: string;
    assetId: string;
    x: number;
    y: number;
    hp: number;
    roninInvuln?: number;
  }[];
  getEnemyRadius(assetId: string): number;
  findEnemyById(id: string): { x: number; y: number; hp: number } | null;
  onDeflectedHazardHit(
    enemyId: string,
    damage: number,
    postureDamage: number,
    hitDirX: number,
    hitDirZ: number,
    isEmberLance?: boolean,
  ): void;
  checkFriendlyHazardSpecialHits?(
    px: number,
    pz: number,
    radius: number,
    damage: number,
    hitDirX: number,
    hitDirZ: number,
    isEmberLance: boolean,
  ): boolean;
}

/**
 * Self-contained, zero-allocation combat hazard & Touhou danmaku pool backed by
 * pooled `THREE.InstancedMesh` draw calls:
 * 1. Color-coded projectiles (pool size 256): crimson unparryable, cyan parryable, gold deflected.
 * 2. Expanding ground-hugging shockwave rings (pool size 8): jump/dash-through ring hazard.
 * 3. Circular ground zones / meteor targets (pool size 40): crisp outer ring + inner fill + burst.
 * 4. Linear beam lanes / razor blade-flurry / criss-cross webs (pool size 32, top 4 rotating Sun-Clock).
 * 5. Falling meteor lances (pool size 32, 1 draw call): tapered vertical gold-crimson shards.
 */
export class HazardPool {
  public readonly object3D = new THREE.Group();

  private readonly projectiles: ProjectileSlot[] = [];
  private readonly rings: ShockwaveRingSlot[] = [];
  private readonly zones: GroundZoneSlot[] = [];
  private readonly beamLanes: BeamLaneSlot[] = [];

  private readonly projectileGeo: THREE.SphereGeometry;
  private readonly projectileOpacities: Float32Array;
  private readonly projectileOpacityAttr: THREE.InstancedBufferAttribute;
  private readonly projectileMat: THREE.ShaderMaterial;
  private readonly projectileMesh: THREE.InstancedMesh;

  private readonly ringGeo: THREE.RingGeometry;
  private readonly ringMat: THREE.MeshBasicMaterial;
  private readonly ringMesh: THREE.InstancedMesh;

  // Crisp instanced circular telegraphs (capacity 36): hollow outer ring + expanding inner fill + vertical burst.
  private readonly circleOuterGeo: THREE.RingGeometry;
  private readonly circleOuterMat: THREE.MeshBasicMaterial;
  private readonly circleOuterMesh: THREE.InstancedMesh;

  private readonly circleInnerGeo: THREE.CircleGeometry;
  private readonly circleInnerMat: THREE.MeshBasicMaterial;
  private readonly circleInnerMesh: THREE.InstancedMesh;

  private readonly circleBurstGeo: THREE.CylinderGeometry;
  private readonly circleBurstMat: THREE.MeshBasicMaterial;
  private readonly circleBurstMesh: THREE.InstancedMesh;

  // Crisp instanced linear beam lanes (capacity 24): bordered danger corridor + glowing center charge line.
  private readonly beamCorridorGeo: THREE.BufferGeometry;
  private readonly beamCorridorMat: THREE.MeshBasicMaterial;
  private readonly beamCorridorMesh: THREE.InstancedMesh;

  private readonly beamCoreGeo: THREE.PlaneGeometry;
  private readonly beamCoreMat: THREE.MeshBasicMaterial;
  private readonly beamCoreMesh: THREE.InstancedMesh;

  // Instanced falling meteor lances (capacity 24, 1 draw call): tapered vertical gold-crimson shard.
  private readonly meteorGeo: THREE.BufferGeometry;
  private readonly meteorMat: THREE.MeshBasicMaterial;
  private readonly meteorMesh: THREE.InstancedMesh;

  private hadActiveProjectiles = false;
  private hadActiveRings = false;
  private hadActiveCircleZones = false;
  private hadActiveCircleBursts = false;
  private hadActiveBeamZones = false;
  private hadActiveMeteors = false;
  private prevActiveMeteors = 0;
  private pulseClock = 0;

  // Pre-allocated scratch math objects (zero per-frame heap allocations).
  private readonly matScratch = new THREE.Matrix4();
  private readonly hiddenMatrix = new THREE.Matrix4().compose(
    new THREE.Vector3(0, -100, 0),
    new THREE.Quaternion(),
    new THREE.Vector3(0, 0, 0),
  );
  private readonly posScratch = new THREE.Vector3();
  private readonly quatScratch = new THREE.Quaternion();
  private readonly eulerScratch = new THREE.Euler();
  private readonly scaleScratch = new THREE.Vector3();
  private readonly colorScratch = new THREE.Color();

  constructor() {
    this.object3D.name = 'combat_hazard_pool';

    // 1. Pre-allocate 256 projectile slots + 1 InstancedMesh draw call (per-instance fade alpha).
    for (let i = 0; i < MAX_HAZARD_PROJECTILES; i++) {
      this.projectiles.push({
        active: false,
        fading: false,
        fadeTimer: 0,
        fadeDuration: PROJECTILE_IMPACT_FADE_TIME,
        style: 'orb',
        x: 0,
        z: 0,
        vx: 0,
        vz: 0,
        speed: 0,
        radius: 0.34,
        damage: 13,
        postureDamage: DEFLECT_DEFAULT_POSTURE,
        life: 0,
        maxLife: 3.5,
        parryable: false,
        friendly: false,
        sourceEnemyId: null,
        angularVel: 0,
        accel: 0,
        minSpeed: 0,
        maxSpeed: 20,
        age: 0,
        bloomDelay: 0,
        bloomBurstSpeed: 0,
        bloomShiftAngle: 0,
        bloomTriggered: false,
      });
    }
    this.projectileGeo = new THREE.SphereGeometry(0.56, 10, 8);
    this.projectileOpacities = new Float32Array(MAX_HAZARD_PROJECTILES);
    this.projectileOpacityAttr = new THREE.InstancedBufferAttribute(this.projectileOpacities, 1);
    this.projectileGeo.setAttribute('aOpacity', this.projectileOpacityAttr);
    this.projectileMat = new THREE.ShaderMaterial({
      vertexShader: PROJECTILE_VERTEX_SHADER,
      fragmentShader: PROJECTILE_FRAGMENT_SHADER,
      uniforms: {
        // Neutral pure white base color (0xffffff) so instanceColor is never darkened or hue-shifted.
        uBaseColor: { value: new THREE.Color(0xffffff) },
      },
      transparent: true,
      depthWrite: false,
      toneMapped: false,
    });
    // Keep material.opacity < 0.85 so AsciiPostProcess routes projectiles through the
    // translucent isCharVfx path and never leaves an opaque black mask box while fading out.
    this.projectileMat.opacity = 0.84;
    this.projectileMesh = new THREE.InstancedMesh(
      this.projectileGeo,
      this.projectileMat,
      MAX_HAZARD_PROJECTILES,
    );
    this.initInstancedMesh(this.projectileMesh, MAX_HAZARD_PROJECTILES);
    this.object3D.add(this.projectileMesh);

    // 2. Pre-allocate 8 shockwave/arena ring slots + 1 InstancedMesh draw call.
    for (let i = 0; i < MAX_HAZARD_RINGS; i++) {
      this.rings.push({
        active: false,
        persistent: false,
        x: 0,
        z: 0,
        radius: 0.5,
        maxRadius: 8,
        safeRadius: 0,
        expandSpeed: 8,
        thickness: 0.55,
        damage: 18,
        pushbackImpulse: 0,
        hasHitPlayer: false,
        hitCooldown: 0,
        r: COL_CRIMSON_R,
        g: 0.42,
        b: 0.24,
      });
    }
    this.ringGeo = new THREE.RingGeometry(0.84, 1.0, 32);
    this.ringGeo.rotateX(-Math.PI / 2);
    this.ringMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.8,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });
    this.ringMesh = new THREE.InstancedMesh(this.ringGeo, this.ringMat, MAX_HAZARD_RINGS);
    this.initInstancedMesh(this.ringMesh, MAX_HAZARD_RINGS);
    this.object3D.add(this.ringMesh);

    // 3. Pre-allocate 36 circular ground zones / meteor target telegraphs (outer ring + inner fill + burst).
    for (let i = 0; i < MAX_HAZARD_ZONES; i++) {
      this.zones.push({
        active: false,
        isMeteor: false,
        isBlightPool: false,
        impactTriggered: false,
        x: 0,
        z: 0,
        radius: 2.0,
        telegraphTime: 0.75,
        activeTime: 0.5,
        elapsed: 0,
        damage: 16,
        hasHitPlayer: false,
        hitCooldown: 0,
        r: COL_CRIMSON_R,
        g: 0.34,
        b: 0.22,
      });
    }

    // Circular Zone Part A: Crisp hollow outer danger ring (capacity 36).
    this.circleOuterGeo = new THREE.RingGeometry(0.86, 1.0, 32);
    this.circleOuterGeo.rotateX(-Math.PI / 2);
    this.circleOuterMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });
    this.circleOuterMesh = new THREE.InstancedMesh(
      this.circleOuterGeo,
      this.circleOuterMat,
      MAX_HAZARD_ZONES,
    );
    this.initInstancedMesh(this.circleOuterMesh, MAX_HAZARD_ZONES);
    this.object3D.add(this.circleOuterMesh);

    // Circular Zone Part B: Smoothly expanding 0% -> 100% inner fill disk (capacity 36).
    this.circleInnerGeo = new THREE.CircleGeometry(1.0, 28);
    this.circleInnerGeo.rotateX(-Math.PI / 2);
    this.circleInnerMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.42,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });
    this.circleInnerMesh = new THREE.InstancedMesh(
      this.circleInnerGeo,
      this.circleInnerMat,
      MAX_HAZARD_ZONES,
    );
    this.initInstancedMesh(this.circleInnerMesh, MAX_HAZARD_ZONES);
    this.object3D.add(this.circleInnerMesh);

    // Circular Zone Part C: Vertical detonation flash cylinder on activeTime (capacity 36).
    this.circleBurstGeo = new THREE.CylinderGeometry(0.92, 1.0, 1.0, 20, 1, true);
    this.circleBurstGeo.translate(0, 0.5, 0);
    this.circleBurstMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });
    this.circleBurstMesh = new THREE.InstancedMesh(
      this.circleBurstGeo,
      this.circleBurstMat,
      MAX_HAZARD_ZONES,
    );
    this.initInstancedMesh(this.circleBurstMesh, MAX_HAZARD_ZONES);
    this.object3D.add(this.circleBurstMesh);

    // 4. Pre-allocate 24 linear beam lanes / criss-cross webs (top 4 reserved for rotating Sun-Clock beams).
    for (let i = 0; i < MAX_BEAM_LANES; i++) {
      this.beamLanes.push({
        active: false,
        rotating: false,
        anchorX: 0,
        anchorZ: 0,
        angularSpeed: 0,
        beamAngle: 0,
        x: 0,
        z: 0,
        rotY: 0,
        width: 1.5,
        length: 10.0,
        telegraphTime: 1.55,
        activeTime: 0.24,
        elapsed: 0,
        damage: 18,
        hasHitPlayer: false,
        hitCooldown: 0,
        r: COL_GOLD_R,
        g: 0.82,
        b: 0.42,
      });
    }

    // Linear Beam Part A: Narrow bordered danger corridor rails (capacity 24).
    this.beamCorridorGeo = createBeamCorridorGeometry();
    this.beamCorridorMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.88,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });
    this.beamCorridorMesh = new THREE.InstancedMesh(
      this.beamCorridorGeo,
      this.beamCorridorMat,
      MAX_BEAM_LANES,
    );
    this.initInstancedMesh(this.beamCorridorMesh, MAX_BEAM_LANES);
    this.object3D.add(this.beamCorridorMesh);

    // Linear Beam Part B: Glowing center charge line that snaps bright on detonation (capacity 24).
    this.beamCoreGeo = new THREE.PlaneGeometry(1, 1);
    this.beamCoreGeo.rotateX(-Math.PI / 2);
    this.beamCoreMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.86,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });
    this.beamCoreMesh = new THREE.InstancedMesh(
      this.beamCoreGeo,
      this.beamCoreMat,
      MAX_BEAM_LANES,
    );
    this.initInstancedMesh(this.beamCoreMesh, MAX_BEAM_LANES);
    this.object3D.add(this.beamCoreMesh);

    // 5. Pre-allocate 24 falling meteor lances (1 InstancedMesh draw call, radiant gold-crimson shards).
    this.meteorGeo = createMeteorLanceGeometry();
    this.meteorMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.94,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });
    this.meteorMesh = new THREE.InstancedMesh(
      this.meteorGeo,
      this.meteorMat,
      MAX_HAZARD_METEORS,
    );
    this.initInstancedMesh(this.meteorMesh, MAX_HAZARD_METEORS);
    this.object3D.add(this.meteorMesh);
  }

  private initInstancedMesh(mesh: THREE.InstancedMesh, count: number): void {
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.frustumCulled = false;
    mesh.visible = false;
    mesh.userData.isEmissive = true;
    mesh.userData.skipDepthPrepass = true;

    // Pre-allocate instanceColor explicitly so setColorAt can never hit an uninitialized buffer.
    if (!mesh.instanceColor) {
      mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3);
    }

    this.posScratch.set(0, -100, 0);
    this.quatScratch.identity();
    this.scaleScratch.set(0, 0, 0);
    this.matScratch.compose(this.posScratch, this.quatScratch, this.scaleScratch);
    this.colorScratch.setRGB(1, 1, 1);
    const limit = Math.min(count, mesh.count);
    for (let i = 0; i < limit; i++) {
      mesh.setMatrixAt(i, this.matScratch);
      mesh.setColorAt(i, this.colorScratch);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }

  private safeSetMatrixAt(mesh: THREE.InstancedMesh, idx: number, mat: THREE.Matrix4): void {
    const cap = mesh.instanceMatrix.count;
    if (idx < 0 || idx >= cap) return;
    const e = mat.elements;
    if (!Number.isFinite(e[12]) || !Number.isFinite(e[13]) || !Number.isFinite(e[14])) return;
    mesh.setMatrixAt(idx, mat);
  }

  private clampColorLuminance(col: THREE.Color, maxLuma = MAX_HAZARD_LUMA): void {
    if (!Number.isFinite(col.r) || !Number.isFinite(col.g) || !Number.isFinite(col.b)) {
      col.setRGB(1.0, 0.65, 0.25);
      return;
    }
    const r = Math.max(0, col.r);
    const g = Math.max(0, col.g);
    const b = Math.max(0, col.b);
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if (luma > maxLuma && luma > 0.0001) {
      const s = maxLuma / luma;
      col.setRGB(Math.min(1.1, r * s), Math.min(1.1, g * s), Math.min(1.1, b * s));
    } else {
      col.setRGB(Math.min(1.1, r), Math.min(1.1, g), Math.min(1.1, b));
    }
  }

  private safeSetColorAt(mesh: THREE.InstancedMesh, idx: number, col: THREE.Color): void {
    const cap = mesh.instanceMatrix.count;
    if (idx < 0 || idx >= cap) return;
    if (!mesh.instanceColor) {
      mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
    }
    this.clampColorLuminance(col, MAX_HAZARD_LUMA);
    mesh.setColorAt(idx, col);
  }

  // --- Zero-allocation Emitters ----------------------------------------------

  /** Spawn a single color-coded projectile from the 256-slot pool (recycles oldest if full). */
  public spawnProjectile(
    x: number,
    z: number,
    vx: number,
    vz: number,
    parryable: boolean,
    damage = 13,
    radius = 0.34,
    life = 3.6,
    sourceEnemyId: string | null = null,
    postureDamage = DEFLECT_DEFAULT_POSTURE,
    style: HazardProjectileStyle = 'orb',
    friendly = false,
  ): ProjectileSlot | null {
    if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(vx) || !Number.isFinite(vz)) {
      return null;
    }
    let slotIdx = 0;
    let lowestLife = Infinity;
    let bestFadingIdx = -1;
    let lowestFade = Infinity;
    for (let i = 0; i < MAX_HAZARD_PROJECTILES; i++) {
      const s = this.projectiles[i];
      if (!s.active) {
        slotIdx = i;
        bestFadingIdx = -1;
        break;
      }
      if (s.fading && s.fadeTimer < lowestFade) {
        lowestFade = s.fadeTimer;
        bestFadingIdx = i;
      } else if (!s.fading && s.life < lowestLife) {
        lowestLife = s.life;
        slotIdx = i;
      }
    }
    if (bestFadingIdx >= 0) slotIdx = bestFadingIdx;
    const slot = this.projectiles[slotIdx];
    const rawSpeed = Math.hypot(vx, vz);
    const speed = rawSpeed > 0.0001 ? rawSpeed : 1;
    slot.active = true;
    slot.fading = false;
    slot.fadeTimer = 0;
    slot.fadeDuration = PROJECTILE_IMPACT_FADE_TIME;
    slot.style = style;
    slot.x = x;
    slot.z = z;
    slot.vx = rawSpeed > 0.0001 ? vx : 0;
    slot.vz = rawSpeed > 0.0001 ? vz : 1;
    slot.speed = speed;
    slot.radius = parryable ? radius * 1.18 : radius;
    slot.damage = damage;
    slot.postureDamage = postureDamage;
    slot.life = life;
    slot.maxLife = life;
    slot.parryable = parryable;
    slot.friendly = friendly;
    slot.sourceEnemyId = sourceEnemyId;
    slot.angularVel = 0;
    slot.accel = 0;
    slot.minSpeed = 0;
    slot.maxSpeed = Math.max(speed, 28);
    slot.age = 0;
    slot.bloomDelay = 0;
    slot.bloomBurstSpeed = 0;
    slot.bloomShiftAngle = 0;
    slot.bloomTriggered = false;

    // Immediately write instanceColor on spawn so the first rendered frame never flashes stale color.
    if (style === 'ember_lance') {
      this.colorScratch.setRGB(COL_EMBER_CORE_R, COL_EMBER_CORE_G, COL_EMBER_CORE_B);
    } else if (friendly) {
      this.colorScratch.setRGB(COL_GOLD_R, COL_GOLD_G, COL_GOLD_B);
    } else if (parryable) {
      this.colorScratch.setRGB(COL_CYAN_R, COL_CYAN_G, COL_CYAN_B);
    } else {
      this.colorScratch.setRGB(COL_CRIMSON_R, COL_CRIMSON_G, COL_CRIMSON_B);
    }
    this.safeSetColorAt(this.projectileMesh, slotIdx, this.colorScratch);
    if (this.projectileMesh.instanceColor) {
      this.projectileMesh.instanceColor.needsUpdate = true;
    }
    return slot;
  }

  /**
   * Player ranged ability — Ember Lance: spawns a fast solar-cyan friendly bolt stretched
   * along its travel axis using the existing 256-slot projectile InstancedMesh (0 draw calls, 0 allocs).
   */
  public spawnEmberLance(
    x: number,
    z: number,
    vx: number,
    vz: number,
    damage = 22,
    postureDamage = 12,
    radius = 0.34,
    life = 1.65,
  ): ProjectileSlot | null {
    return this.spawnProjectile(
      x,
      z,
      vx,
      vz,
      false,
      damage,
      radius,
      life,
      null,
      postureDamage,
      'ember_lance',
      true,
    );
  }

  /**
   * Bullet-hell emitter: spawns a 360-degree ring of `count` crimson orbs with
   * every `parryEveryN`-th orb marked electric cyan / parryable.
   */
  public spawnRadialBurst(
    x: number,
    z: number,
    count: number,
    speed: number,
    startAngle: number,
    parryEveryN: number,
    damage = 15,
    sourceEnemyId: string | null = null,
    postureDamage = DEFLECT_DEFAULT_POSTURE,
  ): void {
    const n = Math.max(1, Math.min(MAX_HAZARD_PROJECTILES, count | 0));
    const step = (Math.PI * 2) / n;
    for (let i = 0; i < n; i++) {
      const ang = startAngle + i * step;
      const parryable = parryEveryN > 0 && i % parryEveryN === 0;
      this.spawnProjectile(
        x,
        z,
        Math.cos(ang) * speed,
        Math.sin(ang) * speed,
        parryable,
        damage,
        0.34,
        3.8,
        sourceEnemyId,
        postureDamage,
      );
    }
  }

  /**
   * Bullet-hell emitter: spawns a directional spread of `count` projectiles centered on
   * `aimAngle` across `spreadRad`. Supports exact cyan/crimson parry patterns:
   * - `false` / `'none'`: all crimson (unparryable)
   * - `true` / `'center'`: center orb cyan, flanking crimson
   * - `'center_flanks'`: center + flanking alternating cyan orbs (e.g. indices 1, 3, 5 in 7-orb fan)
   * - `'two_cyan'`: two symmetrical cyan orbs (e.g. indices 1 & 3 in 5-orb fan)
   */
  public spawnFanVolley(
    x: number,
    z: number,
    aimAngle: number,
    spreadRad: number,
    count: number,
    speed: number,
    parrySpec: boolean | FanParryMode,
    damage = 15,
    sourceEnemyId: string | null = null,
    postureDamage = DEFLECT_DEFAULT_POSTURE,
  ): void {
    const n = Math.max(1, Math.min(MAX_HAZARD_PROJECTILES, count | 0));
    const half = (n - 1) * 0.5;
    const mode: FanParryMode =
      parrySpec === true ? 'center' : parrySpec === false ? 'none' : parrySpec;

    for (let i = 0; i < n; i++) {
      const frac = n === 1 ? 0 : (i - half) / half;
      const ang = aimAngle + frac * (spreadRad * 0.5);
      let parryable = false;
      if (mode === 'center') {
        parryable = n === 1 || Math.abs(i - half) <= 0.51;
      } else if (mode === 'center_flanks') {
        // Center orb + symmetrical inner flanking orbs (e.g. for n=7 -> 1, 3, 5).
        const distFromMid = Math.abs(i - half);
        parryable = distFromMid <= 0.51 || Math.abs(distFromMid - 2) <= 0.51;
      } else if (mode === 'two_cyan') {
        // Two symmetrical cyan orbs flanking the center (e.g. for n=5 -> 1 and 3).
        const distFromMid = Math.abs(i - half);
        parryable = Math.abs(distFromMid - 1) <= 0.51;
      }
      this.spawnProjectile(
        x,
        z,
        Math.cos(ang) * speed,
        Math.sin(ang) * speed,
        parryable,
        damage,
        0.34,
        3.6,
        sourceEnemyId,
        postureDamage,
      );
    }
  }

  /** Single-step emitter for sustained rotating Phase 2/3 boss bullet spirals. */
  public spawnSpiralStep(
    x: number,
    z: number,
    angle: number,
    speed: number,
    parryable: boolean,
    damage = 13,
    sourceEnemyId: string | null = null,
    postureDamage = DEFLECT_DEFAULT_POSTURE,
  ): void {
    this.spawnProjectile(
      x,
      z,
      Math.cos(angle) * speed,
      Math.sin(angle) * speed,
      parryable,
      damage,
      0.32,
      4.2,
      sourceEnemyId,
      postureDamage,
    );
  }

  /**
   * Zero-allocation counter-rotating double-spiral step: emits 4 orbs per step
   * (`angleCW`, `angleCW + PI`, `angleCCW`, `angleCCW + PI`) so players weave through
   * crossing crimson lanes while watching for periodic electric-cyan deflect orbs.
   */
  public spawnDoubleSpiralStep(
    x: number,
    z: number,
    angleCW: number,
    angleCCW: number,
    speed: number,
    parryable: boolean,
    damage = 14,
    sourceEnemyId: string | null = null,
    postureDamage = DEFLECT_DEFAULT_POSTURE,
  ): void {
    const cwX = Math.cos(angleCW) * speed;
    const cwZ = Math.sin(angleCW) * speed;
    const ccwX = Math.cos(angleCCW) * speed;
    const ccwZ = Math.sin(angleCCW) * speed;

    this.spawnProjectile(x, z, cwX, cwZ, parryable, damage, 0.31, 4.0, sourceEnemyId, postureDamage);
    this.spawnProjectile(x, z, -cwX, -cwZ, false, damage, 0.31, 4.0, sourceEnemyId, postureDamage);
    this.spawnProjectile(x, z, ccwX, ccwZ, false, damage, 0.31, 4.0, sourceEnemyId, postureDamage);
    this.spawnProjectile(x, z, -ccwX, -ccwZ, parryable, damage, 0.31, 4.0, sourceEnemyId, postureDamage);
  }

  /**
   * Zero-allocation sweeping wall emitter: spawns `count` orbs in a straight line
   * perpendicular to `aimAngle` marching forward in unison — deep crimson except
   * `parryIndex` (and optional `secondParryIndex`) marked electric cyan (`parryable: true`).
   */
  public spawnSweepingWall(
    x: number,
    z: number,
    aimAngle: number,
    wallWidth: number,
    count: number,
    speed: number,
    parryIndex: number,
    secondParryIndex = -1,
    damage = 17,
    sourceEnemyId: string | null = null,
    postureDamage = DEFLECT_DEFAULT_POSTURE,
  ): void {
    const n = Math.max(1, Math.min(MAX_HAZARD_PROJECTILES, count | 0));
    const fwdX = Math.cos(aimAngle);
    const fwdZ = Math.sin(aimAngle);
    const perpX = -fwdZ;
    const perpZ = fwdX;
    const vx = fwdX * speed;
    const vz = fwdZ * speed;
    const spawnFwd = 0.85;

    for (let i = 0; i < n; i++) {
      const frac = n === 1 ? 0 : i / (n - 1) - 0.5;
      const offset = frac * wallWidth;
      const ox = x + fwdX * spawnFwd + perpX * offset;
      const oz = z + fwdZ * spawnFwd + perpZ * offset;
      const isParryable =
        i === parryIndex || (secondParryIndex >= 0 && i === secondParryIndex);
      this.spawnProjectile(
        ox,
        oz,
        vx,
        vz,
        isParryable,
        damage,
        0.34,
        3.8,
        sourceEnemyId,
        postureDamage,
      );
    }
  }

  /**
   * Touhou Danmaku Emitter 1 — Lotus Ring:
   * Emits `count` (`14–24`) orbs whose speed modulates sinusoidally by petal count
   * (`baseSpeed * (0.72 + 0.36 * cos(petals * theta))`) and gently curves (`curveRate`),
   * unfolding into a spinning lotus flower curtain with periodic bright cyan parryable orbs.
   */
  public spawnLotusRing(
    x: number,
    z: number,
    count: number,
    baseSpeed: number,
    phaseOffset: number,
    curveRate: number,
    parryEveryN: number,
    damage = 18,
    sourceEnemyId: string | null = null,
    postureDamage = DEFLECT_DEFAULT_POSTURE,
    petals = 5,
  ): void {
    const n = Math.max(4, Math.min(MAX_HAZARD_PROJECTILES, count | 0));
    const step = (Math.PI * 2) / n;
    const safeSpeed = Math.max(1.5, Number.isFinite(baseSpeed) ? baseSpeed : 7.0);
    const safeCurve = Number.isFinite(curveRate) ? curveRate : 0;
    const safePetals = Math.max(3, petals | 0);

    for (let i = 0; i < n; i++) {
      const theta = i * step;
      const ang = phaseOffset + theta;
      const petalSpeed = safeSpeed * (0.72 + 0.36 * Math.cos(safePetals * theta));
      const parryable = parryEveryN > 0 && i % parryEveryN === 0;
      const slot = this.spawnProjectile(
        x,
        z,
        Math.cos(ang) * petalSpeed,
        Math.sin(ang) * petalSpeed,
        parryable,
        damage,
        0.28,
        5.0,
        sourceEnemyId,
        postureDamage,
      );
      if (slot) {
        slot.angularVel = safeCurve;
        slot.minSpeed = petalSpeed * 0.65;
        slot.maxSpeed = petalSpeed * 1.35;
      }
    }
  }

  /**
   * Touhou Danmaku Emitter 2 — Curving Ribbons:
   * Emits `arms` (`4` or `6`) simultaneous curving crimson streams (with optional bright cyan
   * `parryArmIndex`) whose `curveRate` bends them into braided Touhou ribbons.
   */
  public spawnCurvingStream(
    x: number,
    z: number,
    angle: number,
    arms: number,
    speed: number,
    curveRate: number,
    parryArmIndex: number,
    damage = 17,
    sourceEnemyId: string | null = null,
    postureDamage = DEFLECT_DEFAULT_POSTURE,
  ): void {
    const n = Math.max(1, Math.min(12, arms | 0));
    const step = (Math.PI * 2) / n;
    const safeSpeed = Math.max(1.5, Number.isFinite(speed) ? speed : 8.2);
    const safeCurve = Number.isFinite(curveRate) ? curveRate : 0;

    for (let i = 0; i < n; i++) {
      const ang = angle + i * step;
      const parryable = parryArmIndex >= 0 && i === parryArmIndex;
      const slot = this.spawnProjectile(
        x,
        z,
        Math.cos(ang) * safeSpeed,
        Math.sin(ang) * safeSpeed,
        parryable,
        damage,
        0.27,
        4.6,
        sourceEnemyId,
        postureDamage,
      );
      if (slot) {
        slot.angularVel = safeCurve;
        slot.minSpeed = safeSpeed * 0.7;
        slot.maxSpeed = safeSpeed * 1.4;
      }
    }
  }

  /**
   * Touhou Danmaku Emitter 3 — Delayed Bloom:
   * Fires a ring of `count` orbs that rapidly decelerate (`accel < 0`) to a near-halt
   * `~3.5` units out, hang suspended for `0.45s` so the player can read the gaps, then
   * snap forward at `burstSpeed` along a slightly shifted angle.
   */
  public spawnDelayedBloom(
    x: number,
    z: number,
    count: number,
    initialSpeed: number,
    burstSpeed: number,
    startAngle: number,
    parryEveryN: number,
    damage = 18,
    sourceEnemyId: string | null = null,
    postureDamage = DEFLECT_DEFAULT_POSTURE,
    shiftAngle = 0.28,
  ): void {
    const n = Math.max(4, Math.min(MAX_HAZARD_PROJECTILES, count | 0));
    const step = (Math.PI * 2) / n;
    const initSpd = Math.max(3.5, Number.isFinite(initialSpeed) ? initialSpeed : 10.8);
    const burstSpd = Math.max(4.0, Number.isFinite(burstSpeed) ? burstSpeed : 11.2);
    // Decelerate cleanly to DELAYED_BLOOM_MIN_SPEED right at ~3.5 units from origin.
    const decel = (initSpd * initSpd) / (2 * DELAYED_BLOOM_STOP_DIST);
    const stopTime = Math.max(0.22, (initSpd - DELAYED_BLOOM_MIN_SPEED) / decel);
    const bloomDelay = stopTime + DELAYED_BLOOM_HANG_TIME;
    const safeShift = Number.isFinite(shiftAngle) ? shiftAngle : 0.28;

    for (let i = 0; i < n; i++) {
      const ang = startAngle + i * step;
      const parryable = parryEveryN > 0 && i % parryEveryN === 0;
      const slot = this.spawnProjectile(
        x,
        z,
        Math.cos(ang) * initSpd,
        Math.sin(ang) * initSpd,
        parryable,
        damage,
        0.28,
        5.4,
        sourceEnemyId,
        postureDamage,
      );
      if (slot) {
        slot.accel = -decel;
        slot.minSpeed = DELAYED_BLOOM_MIN_SPEED;
        slot.maxSpeed = Math.max(initSpd, burstSpd);
        slot.bloomDelay = bloomDelay;
        slot.bloomBurstSpeed = burstSpd;
        slot.bloomShiftAngle = safeShift;
        slot.bloomTriggered = false;
      }
    }
  }

  /** Spawn an expanding ground-hugging shockwave ring (or non-damaging AOE pushback wave). */
  public spawnShockwaveRing(
    x: number,
    z: number,
    maxRadius = 11.0,
    expandSpeed = 9.0,
    thickness = 0.65,
    damage = 20,
    colorHex = 0xff6238,
    pushbackImpulse = 0,
  ): void {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return;
    // Reserve the final slot for an active persistent arena perimeter ring when present.
    const limit = this.rings[ARENA_RING_SLOT].persistent ? ARENA_RING_SLOT : MAX_HAZARD_RINGS;
    let slot = this.rings[0];
    let bestProgress = -1;
    for (let i = 0; i < limit; i++) {
      const s = this.rings[i];
      if (!s.active) {
        slot = s;
        break;
      }
      const p = s.radius / Math.max(0.1, s.maxRadius);
      if (p > bestProgress) {
        bestProgress = p;
        slot = s;
      }
    }
    slot.active = true;
    slot.persistent = false;
    slot.x = x;
    slot.z = z;
    slot.radius = 0.6;
    slot.maxRadius = Math.max(1.5, Number.isFinite(maxRadius) ? maxRadius : 11.0);
    slot.safeRadius = 0;
    const rawSpeed = Number.isFinite(expandSpeed) ? expandSpeed : 9.0;
    slot.expandSpeed = Math.max(0.8, rawSpeed * SHOCKWAVE_RING_SPEED_MULT);
    slot.thickness = Math.max(0.25, Number.isFinite(thickness) ? thickness : 0.65);
    slot.damage = Number.isFinite(damage) ? damage : 0;
    slot.pushbackImpulse = Number.isFinite(pushbackImpulse) ? pushbackImpulse : 0;
    slot.hasHitPlayer = false;
    slot.hitCooldown = 0;
    this.colorScratch.setHex(Number.isFinite(colorHex) ? colorHex : 0xff6238);
    slot.r = this.colorScratch.r;
    slot.g = this.colorScratch.g;
    slot.b = this.colorScratch.b;
  }

  /**
   * Toggle a persistent outer perimeter hazard ring (e.g. Pale Sovereign Phase 3
   * Sunlit Haze Arena Ring constricting the outer 3.5 units of the boss clearing).
   * Uses the reserved ring slot inside `ringMesh` (zero extra draw calls).
   */
  public setArenaRingHazard(
    active: boolean,
    x = 0,
    z = 0,
    safeRadius = 13.5,
    outerRadius = 17.0,
    damage = 15,
    colorHex = 0xffe494,
  ): void {
    const slot = this.rings[ARENA_RING_SLOT];
    if (!active || !Number.isFinite(x) || !Number.isFinite(z)) {
      slot.active = false;
      slot.persistent = false;
      return;
    }
    slot.active = true;
    slot.persistent = true;
    slot.x = x;
    slot.z = z;
    slot.radius = outerRadius;
    slot.maxRadius = outerRadius;
    slot.safeRadius = Math.max(4.0, safeRadius);
    slot.expandSpeed = 0;
    slot.thickness = Math.max(1.0, outerRadius - safeRadius);
    slot.damage = damage;
    slot.pushbackImpulse = 0;
    slot.hasHitPlayer = false;
    slot.hitCooldown = 0;
    this.colorScratch.setHex(Number.isFinite(colorHex) ? colorHex : 0xffe494);
    slot.r = this.colorScratch.r;
    slot.g = this.colorScratch.g;
    slot.b = this.colorScratch.b;
  }

  /** Spawn a telegraphed circular ground hazard / bramble patch. */
  public spawnGroundCircle(
    x: number,
    z: number,
    radius = 2.2,
    telegraphTime = 0.75,
    activeTime = 0.55,
    damage = 18,
    colorHex = 0xff3b2f,
  ): void {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return;
    const slot = this.acquireZoneSlot();
    slot.active = true;
    slot.isMeteor = false;
    slot.isBlightPool = false;
    slot.impactTriggered = false;
    slot.x = x;
    slot.z = z;
    slot.radius = Math.max(0.5, Number.isFinite(radius) ? radius : 2.2);
    slot.telegraphTime = Math.max(0.1, Number.isFinite(telegraphTime) ? telegraphTime : 0.75);
    slot.activeTime = Math.max(0.1, Number.isFinite(activeTime) ? activeTime : 0.55);
    slot.elapsed = 0;
    slot.damage = Number.isFinite(damage) ? damage : 18;
    slot.hasHitPlayer = false;
    slot.hitCooldown = 0;
    this.colorScratch.setHex(Number.isFinite(colorHex) ? colorHex : 0xff3b2f);
    this.clampColorLuminance(this.colorScratch, MAX_HAZARD_LUMA);
    slot.r = this.colorScratch.r;
    slot.g = this.colorScratch.g;
    slot.b = this.colorScratch.b;
  }

  /**
   * Spawn a Blind Gardener Blight Pool (radius 2.8, duration 4.0s): deals 0 tick damage,
   * instead refreshing a 0.6s Blight Slow (30% move speed penalty + paused dash recharge)
   * while the player stands inside.
   */
  public spawnBlightPool(
    x: number,
    z: number,
    radius = 2.8,
    duration = 4.0,
    colorHex = 0x4ca86a,
  ): void {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return;
    const slot = this.acquireZoneSlot();
    slot.active = true;
    slot.isMeteor = false;
    slot.isBlightPool = true;
    slot.impactTriggered = false;
    slot.x = x;
    slot.z = z;
    slot.radius = Math.max(0.8, Number.isFinite(radius) ? radius : 2.8);
    slot.telegraphTime = 0.16;
    slot.activeTime = Math.max(0.5, Number.isFinite(duration) ? duration : 4.0);
    slot.elapsed = 0;
    slot.damage = 0;
    slot.hasHitPlayer = false;
    slot.hitCooldown = 0;
    this.colorScratch.setHex(Number.isFinite(colorHex) ? colorHex : 0x4ca86a);
    this.clampColorLuminance(this.colorScratch, MAX_HAZARD_LUMA);
    slot.r = this.colorScratch.r;
    slot.g = this.colorScratch.g;
    slot.b = this.colorScratch.b;
  }

  /**
   * Spawn a stacking meteor strike: places a crisp expanding circular ground target ring
   * (`y = terrain + 0.10`), streaks a tapered gold-crimson vertical meteor lance down from
   * `y + 18` during the final `0.28s` of `telegraphTime`, then detonates with a `0.22s`
   * bright burst ring (`hasHitPlayer` guarded) and a `0.08`-unit micro camera punch.
   */
  public spawnMeteor(
    x: number,
    z: number,
    radius = 2.15,
    telegraphTime = 1.22,
    colorHex = 0xffcf66,
    damage = 23,
  ): void {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return;
    const slot = this.acquireZoneSlot();
    slot.active = true;
    slot.isMeteor = true;
    slot.isBlightPool = false;
    slot.impactTriggered = false;
    slot.x = x;
    slot.z = z;
    slot.radius = Math.max(0.6, Number.isFinite(radius) ? radius : 2.15);
    slot.telegraphTime = Math.max(0.32, Number.isFinite(telegraphTime) ? telegraphTime : 1.22);
    slot.activeTime = METEOR_IMPACT_BURST_TIME;
    slot.elapsed = 0;
    slot.damage = Number.isFinite(damage) ? damage : 23;
    slot.hasHitPlayer = false;
    slot.hitCooldown = 0;
    this.colorScratch.setHex(Number.isFinite(colorHex) ? colorHex : 0xffcf66);
    this.clampColorLuminance(this.colorScratch, MAX_HAZARD_LUMA);
    slot.r = this.colorScratch.r;
    slot.g = this.colorScratch.g;
    slot.b = this.colorScratch.b;
  }

  /** Spawn a telegraphed oriented ground beam / line strip hazard (non-rotating slots). */
  public spawnGroundLine(
    x: number,
    z: number,
    rotY: number,
    width = 1.6,
    length = 10.0,
    telegraphTime = 0.7,
    activeTime = 0.45,
    damage = 20,
    colorHex = 0xffd268,
  ): void {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return;
    const slot = this.acquireBeamSlot();
    slot.active = true;
    slot.rotating = false;
    slot.anchorX = 0;
    slot.anchorZ = 0;
    slot.angularSpeed = 0;
    slot.beamAngle = 0;
    slot.x = x;
    slot.z = z;
    slot.rotY = Number.isFinite(rotY) ? rotY : 0;
    slot.width = Math.max(0.24, Number.isFinite(width) ? width : 1.6);
    slot.length = Math.max(1.0, Number.isFinite(length) ? length : 10.0);
    slot.telegraphTime = Math.max(0.1, Number.isFinite(telegraphTime) ? telegraphTime : 0.7);
    slot.activeTime = Math.max(0.1, Number.isFinite(activeTime) ? activeTime : 0.45);
    slot.elapsed = 0;
    slot.damage = Number.isFinite(damage) ? damage : 20;
    slot.hasHitPlayer = false;
    slot.hitCooldown = 0;
    this.colorScratch.setHex(Number.isFinite(colorHex) ? colorHex : 0xffd268);
    this.clampColorLuminance(this.colorScratch, MAX_HAZARD_LUMA);
    slot.r = this.colorScratch.r;
    slot.g = this.colorScratch.g;
    slot.b = this.colorScratch.b;
  }

  /**
   * Configure up to `4` rotating laser beams pivoting around `(anchorX, anchorZ)` at `angularSpeed`
   * (Spire Vanguard Phase 2 Sun-Clock: 2 -> 3 beams; Pale Sovereign Phase 2/3 Overcharged Sun-Clock: 3 -> 4 beams).
   * Reuses the top 4 reserved slots of the instanced beam-lane mesh (zero extra draw calls / allocations).
   */
  public setRotatingBeams(
    active: boolean,
    anchorX = 0,
    anchorZ = 0,
    count = 2,
    length = 16.5,
    width = 1.05,
    angularSpeed = 0.42,
    damage = 20,
    colorHex = 0xffd45c,
    telegraphTime = 0.95,
    initialAngle?: number,
  ): void {
    if (!active || !Number.isFinite(anchorX) || !Number.isFinite(anchorZ)) {
      this.clearRotatingBeams();
      return;
    }

    const clampedCount = Math.max(1, Math.min(MAX_ROTATING_BEAMS, count | 0));
    const safeLen = Math.max(4.0, Number.isFinite(length) ? length : 16.5);
    const safeWidth = Math.max(0.55, Number.isFinite(width) ? width : 1.05);
    const safeSpeed = Number.isFinite(angularSpeed) ? angularSpeed : 0.42;
    const safeTele = Math.max(0.25, Number.isFinite(telegraphTime) ? telegraphTime : 0.95);
    const safeDmg = Number.isFinite(damage) ? damage : 20;

    // Count previously active rotating beams so upgrading count (2->3 or 3->4) cleanly re-telegraphs all arms in sync.
    let prevActiveCount = 0;
    for (let k = 0; k < MAX_ROTATING_BEAMS; k++) {
      const s = this.beamLanes[ROTATING_BEAM_SLOT_START + k];
      if (s.active && s.rotating) prevActiveCount += 1;
    }
    const countChanged = prevActiveCount !== clampedCount;

    // Preserve live sweep phase when escalating beam count (e.g. 2 -> 3 or 3 -> 4 beams).
    const firstSlot = this.beamLanes[ROTATING_BEAM_SLOT_START];
    const baseAngle =
      initialAngle !== undefined && Number.isFinite(initialAngle)
        ? initialAngle
        : firstSlot.active && firstSlot.rotating
          ? firstSlot.beamAngle
          : 0;

    this.colorScratch.setHex(Number.isFinite(colorHex) ? colorHex : 0xffd45c);
    this.clampColorLuminance(this.colorScratch, MAX_HAZARD_LUMA);
    const cr = this.colorScratch.r;
    const cg = this.colorScratch.g;
    const cb = this.colorScratch.b;

    const step = (Math.PI * 2) / clampedCount;
    for (let k = 0; k < MAX_ROTATING_BEAMS; k++) {
      const slot = this.beamLanes[ROTATING_BEAM_SLOT_START + k];
      if (k >= clampedCount) {
        slot.active = false;
        slot.rotating = false;
        continue;
      }
      const ang = baseAngle + k * step;
      const dirX = Math.cos(ang);
      const dirZ = Math.sin(ang);
      const wasActive = slot.active && slot.rotating;
      slot.active = true;
      slot.rotating = true;
      slot.anchorX = anchorX;
      slot.anchorZ = anchorZ;
      slot.angularSpeed = safeSpeed;
      slot.beamAngle = ang;
      slot.x = anchorX + dirX * (safeLen * 0.5);
      slot.z = anchorZ + dirZ * (safeLen * 0.5);
      slot.rotY = Math.atan2(dirX, -dirZ);
      slot.width = safeWidth;
      slot.length = safeLen;
      slot.telegraphTime = safeTele;
      slot.activeTime = 9999;
      slot.elapsed = wasActive && !countChanged ? slot.elapsed : 0;
      slot.damage = safeDmg;
      slot.hasHitPlayer = false;
      slot.hitCooldown = 0;
      slot.r = cr;
      slot.g = cg;
      slot.b = cb;
    }
  }

  /** Immediately extinguish all rotating Sun-Clock laser beams. */
  public clearRotatingBeams(): void {
    let clearedAny = false;
    for (let k = 0; k < MAX_ROTATING_BEAMS; k++) {
      const idx = ROTATING_BEAM_SLOT_START + k;
      const slot = this.beamLanes[idx];
      if (slot.active) {
        this.beamCorridorMesh.setMatrixAt(idx, this.hiddenMatrix);
        this.beamCoreMesh.setMatrixAt(idx, this.hiddenMatrix);
        clearedAny = true;
      }
      slot.active = false;
      slot.rotating = false;
      slot.hasHitPlayer = false;
      slot.hitCooldown = 0;
    }
    if (clearedAny) {
      this.beamCorridorMesh.instanceMatrix.needsUpdate = true;
      this.beamCoreMesh.instanceMatrix.needsUpdate = true;
    }
  }

  /**
   * Spawn a crisp multi-point beam strike: locks onto a world center & heading angle,
   * pulses a bordered danger-lane telegraph for `1.45s-1.75s`, then snaps into a fast
   * `0.22s` beam detonation (`hasHitPlayer` guarded, zero heap allocations).
   */
  public spawnBeamStrike(
    x: number,
    z: number,
    rotY: number,
    width = 1.7,
    length = 18.0,
    telegraphTime = 1.58,
    activeTime = 0.22,
    damage = 22,
    colorHex = 0xff3b2f,
  ): void {
    const clampedTele = Math.max(1.45, Math.min(1.75, Number.isFinite(telegraphTime) ? telegraphTime : 1.58));
    const clampedActive = Math.max(0.16, Math.min(0.32, Number.isFinite(activeTime) ? activeTime : 0.22));
    this.spawnGroundLine(x, z, rotY, width, length, clampedTele, clampedActive, damage, colorHex);
  }

  /**
   * Cancel any active circular ground telegraph near `(x, z)` (e.g. when the player parries
   * the electric-cyan core of The Ronin's Crimson Domain Cleave). Zero allocations.
   */
  public cancelGroundCirclesNear(x: number, z: number, maxDist = 2.4): void {
    const maxDistSq = maxDist * maxDist;
    let cancelled = false;
    for (let i = 0; i < MAX_HAZARD_ZONES; i++) {
      const slot = this.zones[i];
      if (!slot.active || slot.isMeteor || slot.isBlightPool) continue;
      const dx = slot.x - x;
      const dz = slot.z - z;
      if (dx * dx + dz * dz <= maxDistSq) {
        slot.active = false;
        slot.hasHitPlayer = true;
        this.circleOuterMesh.setMatrixAt(i, this.hiddenMatrix);
        this.circleInnerMesh.setMatrixAt(i, this.hiddenMatrix);
        this.circleBurstMesh.setMatrixAt(i, this.hiddenMatrix);
        cancelled = true;
      }
    }
    if (cancelled) {
      this.circleOuterMesh.instanceMatrix.needsUpdate = true;
      this.circleInnerMesh.instanceMatrix.needsUpdate = true;
      this.circleBurstMesh.instanceMatrix.needsUpdate = true;
    }
  }

  /**
   * Spawn a razor-thin fast iaido blade-flurry slash line (`width ~0.38..1.15`, `telegraph 0.85s-1.55s`,
   * unified Deep Crimson `#ff3b2f` blade sheen). Reuses the instanced beam-lane pool (zero extra draw calls).
   */
  public spawnBladeFlurryLine(
    x: number,
    z: number,
    rotY: number,
    width = 0.38,
    length = 18.0,
    telegraphTime = 0.90,
    activeTime = 0.16,
    damage = 20,
    colorHex = 0xff3b2f,
  ): void {
    const clampedWidth = Math.max(0.28, Math.min(1.25, Number.isFinite(width) ? width : 0.38));
    const clampedTele = Math.max(0.82, Math.min(1.65, Number.isFinite(telegraphTime) ? telegraphTime : 0.90));
    const clampedActive = Math.max(0.12, Math.min(0.28, Number.isFinite(activeTime) ? activeTime : 0.16));
    this.spawnGroundLine(x, z, rotY, clampedWidth, length, clampedTele, clampedActive, damage, colorHex);
  }

  /**
   * Zero-allocation criss-cross arena web helper: stamps `laneCount` (4 to 8) sharp bordered
   * danger lanes across `(centerX, centerZ)` that pulse for `telegraphTime` (default `1.55s`)
   * before detonating simultaneously—leaving clear safe diamonds & wedges to double-dash into.
   */
  public spawnCrissCrossLanes(
    centerX: number,
    centerZ: number,
    laneCount: number,
    length = 22.0,
    width = 1.55,
    baseAngle = 0,
    telegraphTime = 1.55,
    colorHex = 0xff3b2f,
    damage = 22,
  ): void {
    if (!Number.isFinite(centerX) || !Number.isFinite(centerZ)) return;
    const count = Math.max(2, Math.min(MAX_BEAM_LANES, laneCount | 0));
    const safeLen = Math.max(6.0, Number.isFinite(length) ? length : 22.0);
    const safeWidth = Math.max(0.75, Number.isFinite(width) ? width : 1.55);
    const safeAngle = Number.isFinite(baseAngle) ? baseAngle : 0;
    const safeTele = Math.max(0.9, Number.isFinite(telegraphTime) ? telegraphTime : 1.55);
    const activeTime = 0.24;

    if (count === 4) {
      // 2x2 rotated diamond grid: crisp safe center diamond + 4 wide outer wedges.
      const offset = 2.95;
      for (let axis = 0; axis < 2; axis++) {
        const ang = safeAngle + axis * (Math.PI * 0.5);
        const dirX = Math.cos(ang);
        const dirZ = Math.sin(ang);
        const perpX = -dirZ;
        const perpZ = dirX;
        const rotY = Math.atan2(dirX, -dirZ);
        this.spawnGroundLine(
          centerX + perpX * offset,
          centerZ + perpZ * offset,
          rotY,
          safeWidth,
          safeLen,
          safeTele,
          activeTime,
          damage,
          colorHex,
        );
        this.spawnGroundLine(
          centerX - perpX * offset,
          centerZ - perpZ * offset,
          rotY,
          safeWidth,
          safeLen,
          safeTele,
          activeTime,
          damage,
          colorHex,
        );
      }
      return;
    }

    if (count === 6) {
      // 3x3 orthogonal Sun-Grid: 6 intersecting laser lanes with 4 crisp inner safe cells.
      const spacing = 4.25;
      for (let axis = 0; axis < 2; axis++) {
        const ang = safeAngle + axis * (Math.PI * 0.5);
        const dirX = Math.cos(ang);
        const dirZ = Math.sin(ang);
        const perpX = -dirZ;
        const perpZ = dirX;
        const rotY = Math.atan2(dirX, -dirZ);
        for (let k = -1; k <= 1; k++) {
          const off = k * spacing;
          this.spawnGroundLine(
            centerX + perpX * off,
            centerZ + perpZ * off,
            rotY,
            safeWidth,
            safeLen,
            safeTele,
            activeTime,
            damage,
            colorHex,
          );
        }
      }
      return;
    }

    // Radial star-lattice (5, 7, 8, etc.): evenly spaced chord lines tangent to a safe inner core,
    // forming a dramatic star-web with a readable center sanctuary and wide outer wedges.
    const step = Math.PI / count;
    const chordRadius = count >= 7 ? 2.55 : 2.35;
    for (let i = 0; i < count; i++) {
      const ang = safeAngle + i * step;
      const dirX = Math.cos(ang);
      const dirZ = Math.sin(ang);
      const perpX = -dirZ;
      const perpZ = dirX;
      const side = i % 2 === 0 ? 1 : -1;
      const rotY = Math.atan2(dirX, -dirZ);
      this.spawnGroundLine(
        centerX + perpX * chordRadius * side,
        centerZ + perpZ * chordRadius * side,
        rotY,
        safeWidth,
        safeLen,
        safeTele,
        activeTime,
        damage,
        colorHex,
      );
    }
  }

  private acquireZoneSlot(): GroundZoneSlot {
    let slot = this.zones[0];
    let oldest = -1;
    for (let i = 0; i < MAX_HAZARD_ZONES; i++) {
      const s = this.zones[i];
      if (!s.active) return s;
      if (s.elapsed > oldest) {
        oldest = s.elapsed;
        slot = s;
      }
    }
    return slot;
  }

  private acquireBeamSlot(): BeamLaneSlot {
    let slot = this.beamLanes[0];
    let oldest = -1;
    // Keep top 4 slots reserved strictly for rotating Sun-Clock beams so normal lanes never evict them.
    for (let i = 0; i < ROTATING_BEAM_SLOT_START; i++) {
      const s = this.beamLanes[i];
      if (!s.active) return s;
      if (s.elapsed > oldest) {
        oldest = s.elapsed;
        slot = s;
      }
    }
    return slot;
  }

  private beginProjectileFade(
    p: ProjectileSlot,
    duration = PROJECTILE_IMPACT_FADE_TIME,
    velScale = 0.25,
  ): void {
    if (p.fading) return;
    p.fading = true;
    p.fadeDuration = Math.max(0.08, duration);
    p.fadeTimer = p.fadeDuration;
    p.parryable = false;
    p.angularVel = 0;
    p.accel = 0;
    p.bloomDelay = 0;
    p.bloomTriggered = true;
    p.vx *= velScale;
    p.vz *= velScale;
    p.speed *= velScale;
  }

  /** Smoothly dissolve only hostile (non-friendly) projectiles (e.g. during boss phase shifts). */
  public clearHostileProjectiles(): void {
    for (let i = 0; i < MAX_HAZARD_PROJECTILES; i++) {
      const p = this.projectiles[i];
      if (p.active && !p.friendly && !p.fading) {
        this.beginProjectileFade(p, PROJECTILE_CLEAR_FADE_TIME, 0.35);
      }
    }
  }

  /** Immediately clear every active projectile, shockwave ring, ground zone, beam lane, and meteor. */
  public clear(): void {
    for (let i = 0; i < MAX_HAZARD_PROJECTILES; i++) {
      const p = this.projectiles[i];
      p.active = false;
      p.fading = false;
      p.fadeTimer = 0;
      p.parryable = false;
      p.friendly = false;
      p.sourceEnemyId = null;
      this.projectileOpacities[i] = 0;
      this.projectileMesh.setMatrixAt(i, this.hiddenMatrix);
    }
    this.projectileOpacityAttr.needsUpdate = true;
    this.projectileMesh.instanceMatrix.needsUpdate = true;
    this.projectileMesh.visible = false;
    this.hadActiveProjectiles = false;

    for (let i = 0; i < MAX_HAZARD_RINGS; i++) {
      const r = this.rings[i];
      r.active = false;
      r.persistent = false;
      r.hasHitPlayer = false;
      r.hitCooldown = 0;
      this.ringMesh.setMatrixAt(i, this.hiddenMatrix);
    }
    this.ringMesh.instanceMatrix.needsUpdate = true;
    this.ringMesh.visible = false;
    this.hadActiveRings = false;

    for (let i = 0; i < MAX_HAZARD_ZONES; i++) {
      const z = this.zones[i];
      z.active = false;
      z.isMeteor = false;
      z.isBlightPool = false;
      z.impactTriggered = false;
      z.hasHitPlayer = false;
      z.hitCooldown = 0;
      z.elapsed = 0;
      this.circleOuterMesh.setMatrixAt(i, this.hiddenMatrix);
      this.circleInnerMesh.setMatrixAt(i, this.hiddenMatrix);
      this.circleBurstMesh.setMatrixAt(i, this.hiddenMatrix);
    }
    this.circleOuterMesh.instanceMatrix.needsUpdate = true;
    this.circleInnerMesh.instanceMatrix.needsUpdate = true;
    this.circleBurstMesh.instanceMatrix.needsUpdate = true;
    this.circleOuterMesh.visible = false;
    this.circleInnerMesh.visible = false;
    this.circleBurstMesh.visible = false;
    this.hadActiveCircleZones = false;
    this.hadActiveCircleBursts = false;

    for (let i = 0; i < MAX_BEAM_LANES; i++) {
      const b = this.beamLanes[i];
      b.active = false;
      b.rotating = false;
      b.hasHitPlayer = false;
      b.hitCooldown = 0;
      b.elapsed = 0;
      this.beamCorridorMesh.setMatrixAt(i, this.hiddenMatrix);
      this.beamCoreMesh.setMatrixAt(i, this.hiddenMatrix);
    }
    this.beamCorridorMesh.instanceMatrix.needsUpdate = true;
    this.beamCoreMesh.instanceMatrix.needsUpdate = true;
    this.beamCorridorMesh.visible = false;
    this.beamCoreMesh.visible = false;
    this.hadActiveBeamZones = false;

    for (let i = 0; i < MAX_HAZARD_METEORS; i++) {
      this.meteorMesh.setMatrixAt(i, this.hiddenMatrix);
    }
    this.meteorMesh.count = 0;
    this.meteorMesh.instanceMatrix.needsUpdate = true;
    this.meteorMesh.visible = false;
    this.prevActiveMeteors = 0;
    this.hadActiveMeteors = false;
  }

  // --- Per-frame Zero-Allocation Simulation & InstancedMesh Sync ------------

  public update(
    dt: number,
    player: HazardPlayerState,
    enemies: HazardEnemyBridge,
    terrain: TerrainGrid | null,
    collision: CollisionSystem,
  ): void {
    this.pulseClock += dt;
    this.updateProjectiles(dt, player, enemies, terrain, collision);
    this.updateRings(dt, player, terrain);
    this.updateZones(dt, player, terrain);
    this.updateBeamLanes(dt, player, terrain);
  }

  private sampleGroundY(terrain: TerrainGrid | null, x: number, z: number): number {
    if (!terrain) return 0;
    return Math.max(-0.48, terrain.getHeightAt(x, z));
  }

  private updateProjectiles(
    dt: number,
    player: HazardPlayerState,
    enemies: HazardEnemyBridge,
    terrain: TerrainGrid | null,
    collision: CollisionSystem,
  ): void {
    let activeCount = 0;
    const mat = this.matScratch;
    const pos = this.posScratch;
    const quat = this.quatScratch;
    const scl = this.scaleScratch;
    const col = this.colorScratch;
    quat.identity();

    const enemyList = enemies.getEnemies();
    const px = player.x;
    const pz = player.z;

    const deflectRangeSq = DEFLECT_RANGE * DEFLECT_RANGE;

    for (let i = 0; i < MAX_HAZARD_PROJECTILES; i++) {
      const p = this.projectiles[i];
      if (!p.active) continue;

      let fade = 1.0;

      if (p.fading) {
        p.fadeTimer -= dt;
        if (p.fadeTimer <= 0) {
          p.active = false;
          p.fading = false;
          this.projectileOpacities[i] = 0;
          this.projectileMesh.setMatrixAt(i, this.hiddenMatrix);
          continue;
        }
        const drag = Math.exp(-PROJECTILE_FADE_DRAG * dt);
        p.vx *= drag;
        p.vz *= drag;
        p.x += p.vx * dt;
        p.z += p.vz * dt;
        const linearFade = Math.max(0, Math.min(1, p.fadeTimer / p.fadeDuration));
        fade = linearFade * linearFade;
      } else {
        p.age += dt;
        if (!p.friendly) {
          // Touhou per-bullet kinematics: delayed bloom snap, smooth curving arcs, and speed ramp/slowdown (zero allocs).
          if (p.bloomDelay > 0 && !p.bloomTriggered && p.age >= p.bloomDelay) {
            p.bloomTriggered = true;
            const curAng = Math.atan2(p.vz, p.vx) + p.bloomShiftAngle;
            p.speed = p.bloomBurstSpeed;
            p.vx = Math.cos(curAng) * p.speed;
            p.vz = Math.sin(curAng) * p.speed;
            p.accel = 0;
          } else {
            if (p.angularVel !== 0) {
              const dAng = p.angularVel * dt;
              const c = Math.cos(dAng);
              const s = Math.sin(dAng);
              const nvx = p.vx * c - p.vz * s;
              const nvz = p.vx * s + p.vz * c;
              p.vx = nvx;
              p.vz = nvz;
            }
            if (p.accel !== 0) {
              const newSpeed = Math.max(p.minSpeed, Math.min(p.maxSpeed, p.speed + p.accel * dt));
              if (p.speed > 0.0001) {
                const ratio = newSpeed / p.speed;
                p.vx *= ratio;
                p.vz *= ratio;
              }
              p.speed = newSpeed;
            }
          }
        }

        p.x += p.vx * dt;
        p.z += p.vz * dt;
        p.life -= dt;

        if (p.life <= 0) {
          p.active = false;
          this.projectileOpacities[i] = 0;
          this.projectileMesh.setMatrixAt(i, this.hiddenMatrix);
          continue;
        }

        const fadeWindow = Math.min(PROJECTILE_LIFE_FADE_WINDOW, p.maxLife * 0.35);
        if (fadeWindow > 0.001 && p.life < fadeWindow) {
          const t = Math.max(0, Math.min(1, p.life / fadeWindow));
          fade = t * t * (3 - 2 * t);
        }

        if (collision.overlaps(p.x, p.z, p.radius * 0.50)) {
          this.beginProjectileFade(p, PROJECTILE_IMPACT_FADE_TIME, 0.22);
          fade = Math.min(fade, 1.0);
        } else if (fade > 0.22) {
          if (!p.friendly) {
            const dx = px - p.x;
            const dz = pz - p.z;
            const distSq = dx * dx + dz * dz;
            const coreHitRadius = p.radius * TOUHOU_CORE_HITBOX_RATIO;
            const playerHitR = player.radius + coreHitRadius;

            // Parryable electric cyan orb: deflect straight back at the firing enemy at 1.8x speed!
            if (p.parryable && player.isParryActive && distSq < deflectRangeSq) {
              let dirX = player.aimX;
              let dirZ = player.aimZ;
              const shooter = p.sourceEnemyId ? enemies.findEnemyById(p.sourceEnemyId) : null;
              if (shooter && shooter.hp > 0) {
                dirX = shooter.x - p.x;
                dirZ = shooter.y - p.z;
              }
              const len = Math.hypot(dirX, dirZ);
              if (len > 0.0001) {
                dirX /= len;
                dirZ /= len;
              } else {
                const pLen = Math.hypot(p.vx, p.vz);
                if (pLen > 0.0001) {
                  dirX = -p.vx / pLen;
                  dirZ = -p.vz / pLen;
                } else {
                  dirX = 0;
                  dirZ = 1;
                }
              }

              p.friendly = true;
              p.parryable = false;
              p.angularVel = 0;
              p.accel = 0;
              p.bloomDelay = 0;
              p.bloomTriggered = true;
              p.speed = Math.max(8.5, p.speed) * DEFLECT_SPEED_MULT;
              p.vx = dirX * p.speed;
              p.vz = dirZ * p.speed;
              p.life = 2.6;
              p.maxLife = 2.6;
              p.damage = Math.max(DEFLECT_MIN_DAMAGE, Math.round(p.damage * DEFLECT_DAMAGE_MULT));
              p.postureDamage = Math.max(DEFLECT_DEFAULT_POSTURE, p.postureDamage);
              fade = 1.0;
              player.onParryDeflect(p.x, p.z, dirX, dirZ);
            } else if (!player.isDashing && distSq < playerHitR * playerHitR) {
              const dist = Math.sqrt(distSq);
              const kx = dist > 0.0001 ? dx / dist : 0;
              const kz = dist > 0.0001 ? dz / dist : 1;
              player.onDamage(p.damage, kx, kz);
              this.beginProjectileFade(p, PROJECTILE_IMPACT_FADE_TIME, 0.16);
            }
          } else {
            // Friendly projectile (deflected bolt or Ember Lance): check Boss 2 Blight Clones,
            // Boss 4/5 Sun-Banners, and live enemies/bosses cleanly (zero allocations).
            const isEmberLance = p.style === 'ember_lance';
            const vLen = Math.hypot(p.vx, p.vz);
            const hDirX = vLen > 0.0001 ? p.vx / vLen : 0;
            const hDirZ = vLen > 0.0001 ? p.vz / vLen : 1;

            if (
              enemies.checkFriendlyHazardSpecialHits?.(
                p.x,
                p.z,
                p.radius,
                p.damage,
                hDirX,
                hDirZ,
                isEmberLance,
              )
            ) {
              this.beginProjectileFade(p, PROJECTILE_IMPACT_FADE_TIME, 0.15);
            } else {
              for (let eIdx = 0; eIdx < enemyList.length; eIdx++) {
                const e = enemyList[eIdx];
                if (e.hp <= 0) continue;
                if (e.roninInvuln !== undefined && e.roninInvuln > 0) continue;
                const eRad = enemies.getEnemyRadius(e.assetId);
                const dx = e.x - p.x;
                const dz = e.y - p.z;
                const hitR = eRad + p.radius + 0.15;
                if (dx * dx + dz * dz <= hitR * hitR) {
                  enemies.onDeflectedHazardHit(
                    e.id,
                    p.damage,
                    p.postureDamage,
                    hDirX,
                    hDirZ,
                    isEmberLance,
                  );
                  this.beginProjectileFade(p, PROJECTILE_IMPACT_FADE_TIME, 0.15);
                  break;
                }
              }
            }
          }
        }
      }

      // Sync visual transform + per-instance fade alpha & color (clamped <= 1.05 luma).
      activeCount++;
      this.projectileOpacities[i] = fade;
      const scaleFade = 0.48 + 0.52 * fade;
      const colFade = 0.25 + 0.75 * fade;
      const groundY = this.sampleGroundY(terrain, p.x, p.z);
      pos.set(p.x, groundY + 0.72, -p.z);

      if (p.style === 'ember_lance') {
        // Crisp solar-cyan Ember Lance stretched cleanly along its travel direction (+Z local).
        const yaw = Math.atan2(p.vx, -p.vz);
        this.eulerScratch.set(0, yaw, 0);
        quat.setFromEuler(this.eulerScratch);

        const shimmer = 0.5 + 0.5 * Math.sin(this.pulseClock * 36 + i * 1.9);
        const pulse = 0.94 + 0.10 * shimmer;
        const radial = 0.34 * scaleFade * pulse;
        const stretch = 2.15 * scaleFade;
        scl.set(radial, radial, stretch);
        mat.compose(pos, quat, scl);
        this.safeSetMatrixAt(this.projectileMesh, i, mat);

        // Bright #9ef6ff solar-cyan lance core shimmering with #ffe49e warm trail highlight.
        const trailMix = 0.16 + 0.22 * shimmer;
        col.setRGB(
          (COL_EMBER_CORE_R * (1 - trailMix) + COL_EMBER_TRAIL_R * trailMix) * colFade,
          (COL_EMBER_CORE_G * (1 - trailMix) + COL_EMBER_TRAIL_G * trailMix) * colFade,
          (COL_EMBER_CORE_B * (1 - trailMix) + COL_EMBER_TRAIL_B * trailMix) * colFade,
        );
        this.safeSetColorAt(this.projectileMesh, i, col);
      } else if (p.style === 'ghostfire') {
        // Oblong flickering ghostfire bolt oriented cleanly along travel direction (+Z in local space).
        const yaw = Math.atan2(p.vx, -p.vz);
        this.eulerScratch.set(0, yaw, 0);
        quat.setFromEuler(this.eulerScratch);

        const flicker = Math.sin(this.pulseClock * 22 + i * 2.13);
        const wobble = Math.cos(this.pulseClock * 31 + i * 1.47);
        const geoNorm = 0.32 / 0.56;
        // Parryable ghostfire bolts scale 1.22x larger than crimson bolts with an electric cyan pulse.
        const baseScale = (p.friendly ? 1.22 : p.parryable ? 1.22 : 1.00) * geoNorm * scaleFade;
        const parryPulse = p.parryable ? 1.0 + 0.08 * Math.sin(this.pulseClock * 18 + i * 1.3) : 1.0;
        const radial = 0.65 * baseScale * parryPulse * (1.0 + 0.12 * wobble);
        const stretch = 2.4 * baseScale * (1.0 + 0.14 * flicker);
        scl.set(radial, radial, stretch);
        mat.compose(pos, quat, scl);
        this.safeSetMatrixAt(this.projectileMesh, i, mat);

        if (p.friendly) {
          col.setRGB(COL_GOLD_R * colFade, COL_GOLD_G * colFade, COL_GOLD_B * colFade);
        } else if (p.parryable) {
          // Unified Electric Cyan (#5ceeff / #7ef2ff) parryable ghostfire bolt with lively flame shimmer.
          const lum = (0.92 + 0.10 * flicker) * colFade;
          col.setRGB(COL_GHOST_TEAL_R * lum, COL_GHOST_TEAL_G * lum, COL_GHOST_TEAL_B * lum);
        } else {
          // Unified Deep Crimson-Orange (#ff3b2f <-> #ff5a32) when unparryable.
          const blend = 0.5 + 0.5 * flicker;
          col.setRGB(
            (COL_GHOST_CRIMSON_R * blend + COL_GHOST_CORE_R * (1 - blend)) * colFade,
            (COL_GHOST_CRIMSON_G * blend + COL_GHOST_CORE_G * (1 - blend)) * colFade,
            (COL_GHOST_CRIMSON_B * blend + COL_GHOST_CORE_B * (1 - blend)) * colFade,
          );
        }
        this.safeSetColorAt(this.projectileMesh, i, col);
      } else {
        quat.identity();
        const isHangingBloom = !p.fading && p.bloomDelay > 0 && !p.bloomTriggered && p.speed <= 0.25;
        const pulse = isHangingBloom
          ? 0.96 + 0.14 * Math.sin(this.pulseClock * 28 + i * 1.1)
          : p.parryable
            ? 0.95 + 0.10 * Math.sin(this.pulseClock * 20 + i * 1.3)
            : 0.95 + 0.06 * Math.sin(this.pulseClock * 16 + i * 1.3);
        // Parryable electric cyan orbs are 1.22x larger (0.537 vs 0.44) so they stand out in dense curtains.
        const baseScale = (p.friendly ? 0.56 : p.parryable ? 0.44 * 1.22 : 0.44) * scaleFade;
        scl.setScalar(baseScale * pulse);
        mat.compose(pos, quat, scl);
        this.safeSetMatrixAt(this.projectileMesh, i, mat);

        if (p.friendly) {
          col.setRGB(COL_GOLD_R * colFade, COL_GOLD_G * colFade, COL_GOLD_B * colFade);
        } else if (p.parryable) {
          const cyanPulse = (0.94 + 0.08 * Math.sin(this.pulseClock * 18 + i)) * colFade;
          col.setRGB(COL_CYAN_R * cyanPulse, COL_CYAN_G * cyanPulse, COL_CYAN_B * cyanPulse);
        } else if (isHangingBloom) {
          // Suspended Delayed Bloom orbs gleam warm amber-crimson right before snapping outward!
          const gleam = 0.5 + 0.5 * Math.sin(this.pulseClock * 24 + i);
          col.setRGB(
            COL_CRIMSON_R * colFade,
            (COL_CRIMSON_G + 0.11 * gleam) * colFade,
            (COL_CRIMSON_B + 0.03 * gleam) * colFade,
          );
        } else {
          col.setRGB(COL_CRIMSON_R * colFade, COL_CRIMSON_G * colFade, COL_CRIMSON_B * colFade);
        }
        this.safeSetColorAt(this.projectileMesh, i, col);
      }
    }

    if (activeCount > 0 || this.hadActiveProjectiles) {
      this.projectileMesh.instanceMatrix.needsUpdate = true;
      this.projectileOpacityAttr.needsUpdate = true;
      if (this.projectileMesh.instanceColor) this.projectileMesh.instanceColor.needsUpdate = true;
    }
    this.projectileMesh.visible = activeCount > 0;
    this.hadActiveProjectiles = activeCount > 0;
  }

  private updateRings(
    dt: number,
    player: HazardPlayerState,
    terrain: TerrainGrid | null,
  ): void {
    let activeCount = 0;
    const mat = this.matScratch;
    const pos = this.posScratch;
    const quat = this.quatScratch;
    const scl = this.scaleScratch;
    const col = this.colorScratch;
    quat.identity();

    const px = player.x;
    const pz = player.z;

    for (let i = 0; i < MAX_HAZARD_RINGS; i++) {
      const r = this.rings[i];
      if (!r.active) continue;

      if (r.persistent) {
        // Persistent arena perimeter constriction hazard (Pale Sovereign Phase 3 Sunlit Haze).
        if (r.hitCooldown > 0) r.hitCooldown = Math.max(0, r.hitCooldown - dt);
        if (!player.isDashing && r.hitCooldown <= 0 && r.damage > 0) {
          const dx = px - r.x;
          const dz = pz - r.z;
          const distSq = dx * dx + dz * dz;
          if (distSq > r.safeRadius * r.safeRadius) {
            const dist = Math.sqrt(distSq);
            r.hitCooldown = 0.72;
            const kx = dist > 0.0001 ? -dx / dist : 0;
            const kz = dist > 0.0001 ? -dz / dist : 1;
            // Push player inward back toward the safe center of the duel clearing.
            player.onDamage(r.damage, kx, kz);
          }
        }
        activeCount++;
        const pulse = 0.72 + 0.24 * Math.sin(this.pulseClock * 6.5);
        const groundY = this.sampleGroundY(terrain, r.x, r.z);
        pos.set(r.x, groundY + 0.14, -r.z);
        scl.set(r.radius, 1, r.radius);
        mat.compose(pos, quat, scl);
        this.safeSetMatrixAt(this.ringMesh, i, mat);
        col.setRGB(r.r * pulse, r.g * pulse, r.b * pulse);
        this.safeSetColorAt(this.ringMesh, i, col);
        continue;
      }

      r.radius += r.expandSpeed * dt;
      if (r.radius >= r.maxRadius) {
        r.active = false;
        this.ringMesh.setMatrixAt(i, this.hiddenMatrix);
        continue;
      }

      // Ring band hit test:
      // - Non-damaging AOE pushback wave (`damage === 0 && pushbackImpulse > 0`) smoothly pushes
      //   any player caught inside the expanding front (`dist <= radius + thickness`) strictly ONCE.
      // - Damaging shockwave rings hit once inside `[radius - thickness, radius + thickness]` unless dashing.
      if (!r.hasHitPlayer && !player.isDashing) {
        const dx = px - r.x;
        const dz = pz - r.z;
        const distSq = dx * dx + dz * dz;
        const outerR = r.radius + r.thickness;
        if (distSq <= outerR * outerR) {
          if (r.pushbackImpulse > 0 && r.damage <= 0) {
            const dist = Math.sqrt(distSq);
            const dirX = dist > 0.0001 ? dx / dist : 0;
            const dirZ = dist > 0.0001 ? dz / dist : 1;
            r.hasHitPlayer = true;
            player.onPushback?.(dirX * r.pushbackImpulse, dirZ * r.pushbackImpulse);
          } else if (r.damage > 0) {
            const innerR = Math.max(0, r.radius - r.thickness);
            if (distSq >= innerR * innerR) {
              const dist = Math.sqrt(distSq);
              const dirX = dist > 0.0001 ? dx / dist : 0;
              const dirZ = dist > 0.0001 ? dz / dist : 1;
              r.hasHitPlayer = true;
              player.onDamage(r.damage, dirX, dirZ);
            }
          }
        }
      }

      activeCount++;
      const fade = Math.max(0.15, 1.0 - r.radius / r.maxRadius);
      const groundY = this.sampleGroundY(terrain, r.x, r.z);
      pos.set(r.x, groundY + 0.12, -r.z);
      scl.set(r.radius, 1, r.radius);
      mat.compose(pos, quat, scl);
      this.safeSetMatrixAt(this.ringMesh, i, mat);
      col.setRGB(r.r * fade, r.g * fade, r.b * fade);
      this.safeSetColorAt(this.ringMesh, i, col);
    }

    if (activeCount > 0 || this.hadActiveRings) {
      this.ringMesh.instanceMatrix.needsUpdate = true;
      if (this.ringMesh.instanceColor) this.ringMesh.instanceColor.needsUpdate = true;
    }
    this.ringMesh.visible = activeCount > 0;
    this.hadActiveRings = activeCount > 0;
  }

  private hideZoneInstance(mesh: THREE.InstancedMesh, idx: number): void {
    mesh.setMatrixAt(idx, this.hiddenMatrix);
  }

  private updateZones(
    dt: number,
    player: HazardPlayerState,
    terrain: TerrainGrid | null,
  ): void {
    let activeCircles = 0;
    let activeBursts = 0;
    let activeMeteors = 0;
    const mat = this.matScratch;
    const pos = this.posScratch;
    const quat = this.quatScratch;
    const scl = this.scaleScratch;
    const col = this.colorScratch;

    const px = player.x;
    const pz = player.z;

    for (let i = 0; i < MAX_HAZARD_ZONES; i++) {
      const z = this.zones[i];
      if (!z.active) continue;

      z.elapsed += dt;
      const totalLife = z.telegraphTime + z.activeTime + ZONE_FADE_OUT;
      if (z.elapsed >= totalLife) {
        z.active = false;
        this.hideZoneInstance(this.circleOuterMesh, i);
        this.hideZoneInstance(this.circleInnerMesh, i);
        this.hideZoneInstance(this.circleBurstMesh, i);
        continue;
      }

      const isTelegraph = z.elapsed < z.telegraphTime;
      const isLive = !isTelegraph && z.elapsed < z.telegraphTime + z.activeTime;
      const isPersistentZone = !z.isMeteor && z.activeTime > 1.2;
      if (z.hitCooldown > 0) z.hitCooldown = Math.max(0, z.hitCooldown - dt);

      // Meteor impact beat: fire tiny damped micro camera punch (0.08 units) exactly once on touchdown.
      if (z.isMeteor && !isTelegraph && !z.impactTriggered) {
        z.impactTriggered = true;
        const pdx = px - z.x;
        const pdz = pz - z.z;
        const pd = Math.hypot(pdx, pdz);
        const dirX = pd > 0.01 ? (pdx / pd) * 0.45 : 0;
        const dirZ = pd > 0.01 ? (pdz / pd) * 0.45 - 0.85 : -1;
        const norm = Math.hypot(dirX, dirZ) || 1;
        player.onCameraPunch?.(dirX / norm, dirZ / norm, METEOR_CAMERA_PUNCH);
      }

      // Active effect window:
      // - Blight Pools deal 0 tick damage, refreshing a 0.6s Blight Slow (30% move slow + paused dash recharge).
      // - Damaging circles respect dash i-frames; meteors & short bursts hit once, persistent brambles tick on cooldown.
      if (z.isBlightPool) {
        if (isLive && !player.isDashing) {
          const dx = px - z.x;
          const dz = pz - z.z;
          const hitR = z.radius + player.radius * 0.55;
          if (dx * dx + dz * dz <= hitR * hitR) {
            player.onBlightSlow?.(0.6);
          }
        }
      } else {
        const canHit = isPersistentZone ? z.hitCooldown <= 0 : !z.hasHitPlayer;
        if (isLive && canHit && !player.isDashing) {
          const dx = px - z.x;
          const dz = pz - z.z;
          const hitR = z.radius + player.radius * 0.65;
          if (dx * dx + dz * dz <= hitR * hitR) {
            if (isPersistentZone) {
              z.hitCooldown = 0.85;
            } else {
              z.hasHitPlayer = true;
            }
            const d = Math.hypot(dx, dz);
            const kx = d > 0.0001 ? dx / d : 0;
            const kz = d > 0.0001 ? dz / d : 1;
            player.onDamage(z.damage, kx, kz);
          }
        }
      }

      const groundY = this.sampleGroundY(terrain, z.x, z.z);
      const ringBaseY = z.isMeteor ? groundY + 0.10 : groundY + 0.11;
      activeCircles++;
      quat.identity();

      if (isTelegraph) {
        const prog = Math.max(0, Math.min(1, z.elapsed / z.telegraphTime));
        const remaining = z.telegraphTime - z.elapsed;
        // Escalating pulse frequency as detonation approaches; shifts warm amber -> bright crimson.
        const pulse = 0.74 + 0.26 * Math.sin(this.pulseClock * (14 + prog * 20) + i);
        const cr = (COL_TELE_AMBER_R + (COL_TELE_CRIMS_R - COL_TELE_AMBER_R) * prog) * pulse;
        const cg = (COL_TELE_AMBER_G + (COL_TELE_CRIMS_G - COL_TELE_AMBER_G) * prog) * pulse;
        const cb = (COL_TELE_AMBER_B + (COL_TELE_CRIMS_B - COL_TELE_AMBER_B) * prog) * pulse;

        // 1. Crisp hollow outer danger ring fixed at exact full radius (`y = terrain + 0.10` for meteors).
        pos.set(z.x, ringBaseY, -z.z);
        scl.set(z.radius, 1, z.radius);
        mat.compose(pos, quat, scl);
        this.safeSetMatrixAt(this.circleOuterMesh, i, mat);
        col.setRGB(cr, cg, cb);
        this.safeSetColorAt(this.circleOuterMesh, i, col);

        // 2. Smoothly expanding inner fill ring/disk growing from 0% -> 100% over telegraphTime.
        const innerR = Math.max(0.06, z.radius * prog);
        pos.set(z.x, groundY + 0.08, -z.z);
        scl.set(innerR, 1, innerR);
        mat.compose(pos, quat, scl);
        this.safeSetMatrixAt(this.circleInnerMesh, i, mat);
        col.setRGB(cr * 0.85, cg * 0.82, cb * 0.82);
        this.safeSetColorAt(this.circleInnerMesh, i, col);

        // No vertical burst until detonation.
        this.hideZoneInstance(this.circleBurstMesh, i);

        // 3. Falling vertical meteor lance during final 0.28s: streaks down from y + 18 straight into (x, z).
        if (z.isMeteor && remaining <= METEOR_FALL_WINDOW && activeMeteors < MAX_HAZARD_METEORS) {
          const fallProg = Math.max(0, Math.min(1, 1 - remaining / METEOR_FALL_WINDOW));
          const eased = 0.22 * fallProg + 0.78 * fallProg * fallProg;
          const lanceY = groundY + METEOR_FALL_HEIGHT * (1 - eased) + 0.04;
          const radialScale = (0.72 + 0.42 * fallProg) * Math.max(0.75, z.radius * 0.48);
          const heightScale = 1.05 + 0.55 * fallProg;

          pos.set(z.x, lanceY, -z.z);
          scl.set(radialScale, heightScale, radialScale);
          mat.compose(pos, quat, scl);
          this.safeSetMatrixAt(this.meteorMesh, activeMeteors, mat);

          const blend = 0.25 + 0.75 * fallProg;
          col.setRGB(
            COL_METEOR_GOLD_R * (1 - blend) + COL_METEOR_CRIMS_R * blend,
            COL_METEOR_GOLD_G * (1 - blend) + COL_METEOR_CRIMS_G * blend,
            COL_METEOR_GOLD_B * (1 - blend) + COL_METEOR_CRIMS_B * blend,
          );
          this.safeSetColorAt(this.meteorMesh, activeMeteors, col);
          activeMeteors++;
        }
      } else if (isLive) {
        const liveElapsed = z.elapsed - z.telegraphTime;
        const liveFrac = Math.min(1, liveElapsed / Math.max(0.08, z.activeTime));
        const flash = liveElapsed < 0.18 ? 1.0 - liveElapsed / 0.18 : 0;
        const livePulse = isPersistentZone ? 0.82 + 0.18 * Math.sin(this.pulseClock * 9 + i) : 1.0;

        // Outer danger ring snaps bright & expands cleanly on meteor/circle impact.
        const ringExpand = z.isMeteor ? 1.0 + 0.18 * liveFrac : 1.0 + 0.06 * flash;
        pos.set(z.x, z.isMeteor ? groundY + 0.12 : groundY + 0.12, -z.z);
        scl.set(z.radius * ringExpand, 1, z.radius * ringExpand);
        mat.compose(pos, quat, scl);
        this.safeSetMatrixAt(this.circleOuterMesh, i, mat);
        col.setRGB(
          Math.min(1.0, z.r * livePulse + flash * 0.48),
          Math.min(1.0, z.g * livePulse + flash * 0.42),
          Math.min(1.0, z.b * livePulse + flash * 0.34),
        );
        this.safeSetColorAt(this.circleOuterMesh, i, col);

        // Full inner fill flashing at detonation.
        pos.set(z.x, groundY + 0.08, -z.z);
        scl.set(z.radius, 1, z.radius);
        mat.compose(pos, quat, scl);
        this.safeSetMatrixAt(this.circleInnerMesh, i, mat);
        col.setRGB(
          Math.min(1.0, z.r * 0.85 + flash * 0.42),
          Math.min(1.0, z.g * 0.85 + flash * 0.38),
          Math.min(1.0, z.b * 0.85 + flash * 0.32),
        );
        this.safeSetColorAt(this.circleInnerMesh, i, col);

        // Vertical flash burst cylinder on detonation (soft low mist for Blight Pools; dramatic column for meteors).
        activeBursts++;
        const burstH = z.isBlightPool
          ? 0.28 + 0.08 * Math.sin(this.pulseClock * 9 + i)
          : isPersistentZone
            ? liveElapsed < 0.24
              ? 2.2 * (1.0 - liveElapsed / 0.24) + 0.42
              : 0.42 + 0.12 * Math.sin(this.pulseClock * 11 + i)
            : Math.max(0.18, (z.isMeteor ? 3.2 : 2.8) * (1.0 - liveFrac));
        const burstR = z.isMeteor ? z.radius * (0.94 + 0.14 * liveFrac) : z.radius * (1.0 - 0.06 * liveFrac);
        pos.set(z.x, groundY + 0.06, -z.z);
        scl.set(burstR, burstH, burstR);
        mat.compose(pos, quat, scl);
        this.safeSetMatrixAt(this.circleBurstMesh, i, mat);
        const burstLum = isPersistentZone ? 0.72 + 0.28 * flash : Math.max(0.28, 1.0 - liveFrac * 0.72);
        col.setRGB(
          Math.min(1.0, (z.r + flash * 0.5) * burstLum),
          Math.min(1.0, (z.g + flash * 0.44) * burstLum),
          Math.min(1.0, (z.b + flash * 0.36) * burstLum),
        );
        this.safeSetColorAt(this.circleBurstMesh, i, col);
      } else {
        const fade = Math.max(0, 1 - (z.elapsed - (z.telegraphTime + z.activeTime)) / ZONE_FADE_OUT);
        pos.set(z.x, ringBaseY, -z.z);
        scl.set(z.radius * (0.94 + 0.06 * fade), 1, z.radius * (0.94 + 0.06 * fade));
        mat.compose(pos, quat, scl);
        this.safeSetMatrixAt(this.circleOuterMesh, i, mat);
        col.setRGB(z.r * fade * 0.8, z.g * fade * 0.75, z.b * fade * 0.75);
        this.safeSetColorAt(this.circleOuterMesh, i, col);

        pos.set(z.x, groundY + 0.08, -z.z);
        scl.set(z.radius * fade, 1, z.radius * fade);
        mat.compose(pos, quat, scl);
        this.safeSetMatrixAt(this.circleInnerMesh, i, mat);
        col.setRGB(z.r * fade * 0.55, z.g * fade * 0.55, z.b * fade * 0.55);
        this.safeSetColorAt(this.circleInnerMesh, i, col);

        this.hideZoneInstance(this.circleBurstMesh, i);
      }
    }

    // Hide only trailing previously-active meteor lance slots so zero ghost lances remain in flight.
    if (this.hadActiveMeteors || activeMeteors > 0) {
      for (let m = activeMeteors; m < this.prevActiveMeteors; m++) {
        this.hideZoneInstance(this.meteorMesh, m);
      }
      this.meteorMesh.count = activeMeteors;
      this.meteorMesh.instanceMatrix.needsUpdate = true;
      if (this.meteorMesh.instanceColor) this.meteorMesh.instanceColor.needsUpdate = true;
    }
    this.prevActiveMeteors = activeMeteors;
    this.meteorMesh.visible = activeMeteors > 0;
    this.hadActiveMeteors = activeMeteors > 0;

    if (activeCircles > 0 || this.hadActiveCircleZones) {
      this.circleOuterMesh.instanceMatrix.needsUpdate = true;
      this.circleInnerMesh.instanceMatrix.needsUpdate = true;
      if (this.circleOuterMesh.instanceColor) this.circleOuterMesh.instanceColor.needsUpdate = true;
      if (this.circleInnerMesh.instanceColor) this.circleInnerMesh.instanceColor.needsUpdate = true;
    }
    this.circleOuterMesh.visible = activeCircles > 0;
    this.circleInnerMesh.visible = activeCircles > 0;
    this.hadActiveCircleZones = activeCircles > 0;

    if (activeBursts > 0 || this.hadActiveCircleBursts) {
      this.circleBurstMesh.instanceMatrix.needsUpdate = true;
      if (this.circleBurstMesh.instanceColor) this.circleBurstMesh.instanceColor.needsUpdate = true;
    }
    this.circleBurstMesh.visible = activeBursts > 0;
    this.hadActiveCircleBursts = activeBursts > 0;
  }

  private updateBeamLanes(
    dt: number,
    player: HazardPlayerState,
    terrain: TerrainGrid | null,
  ): void {
    let activeBeams = 0;
    const mat = this.matScratch;
    const pos = this.posScratch;
    const quat = this.quatScratch;
    const euler = this.eulerScratch;
    const scl = this.scaleScratch;
    const col = this.colorScratch;

    const px = player.x;
    const pz = player.z;

    for (let i = 0; i < MAX_BEAM_LANES; i++) {
      const b = this.beamLanes[i];
      if (!b.active) continue;

      b.elapsed += dt;
      if (!b.rotating) {
        const totalLife = b.telegraphTime + b.activeTime + ZONE_FADE_OUT;
        if (b.elapsed >= totalLife) {
          b.active = false;
          this.hideZoneInstance(this.beamCorridorMesh, i);
          this.hideZoneInstance(this.beamCoreMesh, i);
          continue;
        }
      }

      const isTelegraph = b.elapsed < b.telegraphTime;
      const isLive = b.rotating ? !isTelegraph : !isTelegraph && b.elapsed < b.telegraphTime + b.activeTime;

      if (b.rotating) {
        if (isLive) {
          b.beamAngle += b.angularSpeed * dt;
        }
        const dirX = Math.cos(b.beamAngle);
        const dirZ = Math.sin(b.beamAngle);
        b.x = b.anchorX + dirX * (b.length * 0.5);
        b.z = b.anchorZ + dirZ * (b.length * 0.5);
        b.rotY = Math.atan2(dirX, -dirZ);
      }

      if (b.hitCooldown > 0) {
        b.hitCooldown = Math.max(0, b.hitCooldown - dt);
        if (b.rotating && b.hitCooldown <= 0) {
          b.hasHitPlayer = false;
        }
      }

      // Active damage window: strictly guarded per instance (`hasHitPlayer` / 0.45s cooldown for rotating beams) & respects dash i-frames.
      if (isLive && !b.hasHitPlayer && !player.isDashing) {
        const dx = px - b.x;
        const dz = pz - b.z;
        // Rotate player delta into Three.js line-strip local space (gameplay Z = -Three Z).
        const c = Math.cos(b.rotY);
        const s = Math.sin(b.rotY);
        const lx = dx * c + dz * s;
        const lz = dx * s - dz * c;
        const inside =
          Math.abs(lx) <= b.width * 0.5 + player.radius * 0.5 &&
          Math.abs(lz) <= b.length * 0.5 + player.radius * 0.5;
        if (inside) {
          b.hasHitPlayer = true;
          if (b.rotating) {
            b.hitCooldown = ROTATING_BEAM_HIT_COOLDOWN;
          }
          const d = Math.hypot(dx, dz);
          const kx = d > 0.0001 ? dx / d : 0;
          const kz = d > 0.0001 ? dz / d : 1;
          player.onDamage(b.damage, kx, kz);
        }
      }

      const groundY = this.sampleGroundY(terrain, b.x, b.z);
      activeBeams++;
      euler.set(0, b.rotY, 0);
      quat.setFromEuler(euler);

      if (isTelegraph) {
        const prog = Math.max(0, Math.min(1, b.elapsed / b.telegraphTime));
        const finalSnap = prog > 0.82 ? (prog - 0.82) / 0.18 : 0;
        const isRazorBlade = !b.rotating && b.width <= 0.55;
        const pulse = 0.72 + 0.28 * Math.sin(this.pulseClock * (isRazorBlade ? 26 + prog * 28 : 16 + prog * 22) + i);
        const cr = isRazorBlade
          ? Math.min(1.0, (b.r * 0.78 + 0.22 * prog) * pulse + finalSnap * 0.28)
          : Math.min(1.0, (COL_TELE_AMBER_R + (COL_TELE_CRIMS_R - COL_TELE_AMBER_R) * prog) * pulse + finalSnap * 0.18);
        const cg = isRazorBlade
          ? Math.min(1.0, (b.g * 0.72 + 0.34 * prog) * pulse + finalSnap * 0.36)
          : Math.min(1.0, (COL_TELE_AMBER_G + (COL_TELE_CRIMS_G - COL_TELE_AMBER_G) * prog) * pulse + finalSnap * 0.14);
        const cb = isRazorBlade
          ? Math.min(1.0, (b.b * 0.72 + 0.42 * prog) * pulse + finalSnap * 0.42)
          : Math.min(1.0, (COL_TELE_AMBER_B + (COL_TELE_CRIMS_B - COL_TELE_AMBER_B) * prog) * pulse + finalSnap * 0.12);

        // 1. Bordered corridor outline showing exact beam width & length.
        pos.set(b.x, groundY + 0.10, -b.z);
        scl.set(b.width, 1, b.length);
        mat.compose(pos, quat, scl);
        this.safeSetMatrixAt(this.beamCorridorMesh, i, mat);
        col.setRGB(cr, cg, cb);
        this.safeSetColorAt(this.beamCorridorMesh, i, col);

        // 2. Thin glowing center charge line thickening subtly toward detonation (high-contrast crimson-white sheen on razor blade lines).
        pos.set(b.x, groundY + 0.12, -b.z);
        const coreWidthFrac = isRazorBlade
          ? 0.24 + 0.34 * prog + 0.26 * finalSnap
          : 0.07 + 0.18 * prog + 0.10 * finalSnap;
        const coreLenFrac = isRazorBlade ? 0.55 + 0.45 * prog : 0.35 + 0.65 * prog;
        scl.set(b.width * coreWidthFrac, 1, b.length * coreLenFrac);
        mat.compose(pos, quat, scl);
        this.safeSetMatrixAt(this.beamCoreMesh, i, mat);
        col.setRGB(
          Math.min(1.0, cr * 0.92 + (isRazorBlade ? 0.26 : 0.16) + finalSnap * 0.14),
          Math.min(1.0, cg * 0.92 + (isRazorBlade ? 0.28 : 0.12) + finalSnap * 0.20),
          Math.min(1.0, cb * 0.92 + (isRazorBlade ? 0.28 : 0.08) + finalSnap * 0.24),
        );
        this.safeSetColorAt(this.beamCoreMesh, i, col);
      } else if (isLive) {
        const liveElapsed = b.elapsed - b.telegraphTime;
        const flash = liveElapsed < 0.16 ? 1.0 - liveElapsed / 0.16 : 0;
        const rotPulse = b.rotating ? 0.86 + 0.12 * Math.sin(this.pulseClock * 14 + i * 1.7) : 1.0;
        const isRazorBlade = !b.rotating && b.width <= 0.55;

        // Crisp corridor border lit brightly (luminance clamped <= 1.05 in safeSetColorAt).
        pos.set(b.x, groundY + 0.10, -b.z);
        scl.set(b.width, 1, b.length);
        mat.compose(pos, quat, scl);
        this.safeSetMatrixAt(this.beamCorridorMesh, i, mat);
        col.setRGB(
          Math.min(1.0, b.r * rotPulse + flash * (isRazorBlade ? 0.42 : 0.32)),
          Math.min(1.0, b.g * rotPulse + flash * (isRazorBlade ? 0.45 : 0.32)),
          Math.min(1.0, b.b * rotPulse + flash * (isRazorBlade ? 0.48 : 0.32)),
        );
        this.safeSetColorAt(this.beamCorridorMesh, i, col);

        // Center beam snaps bright across the corridor interior on detonation.
        pos.set(b.x, groundY + 0.13, -b.z);
        scl.set(b.width * (b.rotating ? 0.82 : isRazorBlade ? 1.0 : 0.92 - 0.16 * (1 - flash)), 1, b.length);
        mat.compose(pos, quat, scl);
        this.safeSetMatrixAt(this.beamCoreMesh, i, mat);
        col.setRGB(
          Math.min(1.0, (b.r + (isRazorBlade ? 0.30 : 0.20)) * rotPulse + flash * 0.42),
          Math.min(1.0, (b.g + (isRazorBlade ? 0.38 : 0.18)) * rotPulse + flash * 0.44),
          Math.min(1.0, (b.b + (isRazorBlade ? 0.42 : 0.14)) * rotPulse + flash * 0.46),
        );
        this.safeSetColorAt(this.beamCoreMesh, i, col);
      } else {
        const fade = Math.max(0, 1 - (b.elapsed - (b.telegraphTime + b.activeTime)) / ZONE_FADE_OUT);
        pos.set(b.x, groundY + 0.10, -b.z);
        scl.set(b.width, 1, b.length);
        mat.compose(pos, quat, scl);
        this.safeSetMatrixAt(this.beamCorridorMesh, i, mat);
        col.setRGB(b.r * fade * 0.75, b.g * fade * 0.72, b.b * fade * 0.7);
        this.safeSetColorAt(this.beamCorridorMesh, i, col);

        pos.set(b.x, groundY + 0.12, -b.z);
        scl.set(b.width * 0.65 * fade, 1, b.length);
        mat.compose(pos, quat, scl);
        this.safeSetMatrixAt(this.beamCoreMesh, i, mat);
        col.setRGB(b.r * fade, b.g * fade, b.b * fade);
        this.safeSetColorAt(this.beamCoreMesh, i, col);
      }
    }

    if (activeBeams > 0 || this.hadActiveBeamZones) {
      this.beamCorridorMesh.instanceMatrix.needsUpdate = true;
      this.beamCoreMesh.instanceMatrix.needsUpdate = true;
      if (this.beamCorridorMesh.instanceColor) this.beamCorridorMesh.instanceColor.needsUpdate = true;
      if (this.beamCoreMesh.instanceColor) this.beamCoreMesh.instanceColor.needsUpdate = true;
    }
    this.beamCorridorMesh.visible = activeBeams > 0;
    this.beamCoreMesh.visible = activeBeams > 0;
    this.hadActiveBeamZones = activeBeams > 0;
  }

  /**
   * Temporarily toggle all 8 pooled InstancedMeshes visible during `Engine.warmupShaders()`
   * (inactive slots sit at scale 0, y = -100) so WebGL/ANGLE compiles every instanced shader
   * and overrideMaterial variant behind the loading curtain instead of freezing mid-combat.
   */
  public setWarmupVisible(warmup: boolean): void {
    if (warmup) {
      this.projectileMesh.visible = true;
      this.ringMesh.visible = true;
      this.circleOuterMesh.visible = true;
      this.circleInnerMesh.visible = true;
      this.circleBurstMesh.visible = true;
      this.beamCorridorMesh.visible = true;
      this.beamCoreMesh.visible = true;
      this.meteorMesh.count = Math.max(1, this.prevActiveMeteors);
      this.meteorMesh.visible = true;
    } else {
      this.projectileMesh.visible = this.hadActiveProjectiles;
      this.ringMesh.visible = this.hadActiveRings;
      this.circleOuterMesh.visible = this.hadActiveCircleZones;
      this.circleInnerMesh.visible = this.hadActiveCircleZones;
      this.circleBurstMesh.visible = this.hadActiveCircleBursts;
      this.beamCorridorMesh.visible = this.hadActiveBeamZones;
      this.beamCoreMesh.visible = this.hadActiveBeamZones;
      this.meteorMesh.count = this.prevActiveMeteors;
      this.meteorMesh.visible = this.hadActiveMeteors;
    }
  }

  public dispose(): void {
    this.projectileMesh.dispose();
    this.projectileGeo.dispose();
    this.projectileMat.dispose();
    this.ringMesh.dispose();
    this.ringGeo.dispose();
    this.ringMat.dispose();
    this.circleOuterMesh.dispose();
    this.circleOuterGeo.dispose();
    this.circleOuterMat.dispose();
    this.circleInnerMesh.dispose();
    this.circleInnerGeo.dispose();
    this.circleInnerMat.dispose();
    this.circleBurstMesh.dispose();
    this.circleBurstGeo.dispose();
    this.circleBurstMat.dispose();
    this.beamCorridorMesh.dispose();
    this.beamCorridorGeo.dispose();
    this.beamCorridorMat.dispose();
    this.beamCoreMesh.dispose();
    this.beamCoreGeo.dispose();
    this.beamCoreMat.dispose();
    this.meteorMesh.dispose();
    this.meteorGeo.dispose();
    this.meteorMat.dispose();
    this.object3D.clear();
  }
}
