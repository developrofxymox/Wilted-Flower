import * as THREE from 'three';
import type { TerrainGrid } from '../core/TerrainGrid';
import type { CollisionSystem } from '../core/CollisionSystem';

export const MAX_HAZARD_PROJECTILES = 96;
export const MAX_HAZARD_RINGS = 8;
export const MAX_HAZARD_ZONES = 20;
const ARENA_RING_SLOT = MAX_HAZARD_RINGS - 1;
/** Halved radial expansion speed (0.5x) so shockwave rings roll smoothly while keeping distance-scaling AOE. */
const SHOCKWAVE_RING_SPEED_MULT = 0.5;

export type FanParryMode = 'none' | 'center' | 'center_flanks' | 'two_cyan';
export type HazardProjectileStyle = 'orb' | 'ghostfire';

const DEFLECT_RANGE = 2.65;
const DEFLECT_SPEED_MULT = 1.8;
const DEFLECT_DAMAGE_MULT = 2.2;
const DEFLECT_MIN_DAMAGE = 32;
const DEFLECT_DEFAULT_POSTURE = 35;
const ZONE_FADE_OUT = 0.22;

// Color-coded luminance-clamped (<= 1.05 luma) hazard palette:
// Crimson-orange (#ff3b2f) = unparryable, Electric cyan (#7ef2ff) = parryable, Gold-white (#fff2a6) = deflected friendly.
const COL_CRIMSON_R = 1.0;
const COL_CRIMSON_G = 0.231;
const COL_CRIMSON_B = 0.184;

const COL_CYAN_R = 0.494;
const COL_CYAN_G = 0.949;
const COL_CYAN_B = 1.0;

const COL_GOLD_R = 1.0;
const COL_GOLD_G = 0.949;
const COL_GOLD_B = 0.651;

// Ghostfire bolt palette: cyan-teal (#5ef2e6) when parryable, violet-crimson (#ff4d6d) when unparryable.
const COL_GHOST_TEAL_R = 0.369;
const COL_GHOST_TEAL_G = 0.949;
const COL_GHOST_TEAL_B = 0.902;

const COL_GHOST_CRIMSON_R = 1.0;
const COL_GHOST_CRIMSON_G = 0.302;
const COL_GHOST_CRIMSON_B = 0.427;

const COL_GHOST_VIOLET_R = 0.82;
const COL_GHOST_VIOLET_G = 0.24;
const COL_GHOST_VIOLET_B = 0.66;

// Ground telegraph progression: warm amber (#ffae38) -> bright crimson (#ff3228) right before detonation.
const COL_TELE_AMBER_R = 1.0;
const COL_TELE_AMBER_G = 0.682;
const COL_TELE_AMBER_B = 0.22;

const COL_TELE_CRIMS_R = 1.0;
const COL_TELE_CRIMS_G = 0.196;
const COL_TELE_CRIMS_B = 0.157;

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

interface ProjectileSlot {
  active: boolean;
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

type GroundZoneKind = 'circle' | 'line';

interface GroundZoneSlot {
  active: boolean;
  kind: GroundZoneKind;
  x: number;
  z: number;
  rotY: number;
  radius: number;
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
  onParryDeflect: (projX: number, projZ: number, dirX: number, dirZ: number) => void;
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
  ): void;
}

/**
 * Self-contained, zero-allocation combat hazard & bullet-hell pool backed by
 * 3 `THREE.InstancedMesh` draw calls total:
 * 1. Color-coded projectiles (pool size 96): crimson unparryable, cyan parryable, gold deflected.
 * 2. Expanding ground-hugging shockwave rings (pool size 8): jump/dash-through ring hazard.
 * 3. Timed ground zones / brambles / line beams (pool size 12): telegraph pulse -> active -> fade.
 */
export class HazardPool {
  public readonly object3D = new THREE.Group();

  private readonly projectiles: ProjectileSlot[] = [];
  private readonly rings: ShockwaveRingSlot[] = [];
  private readonly zones: GroundZoneSlot[] = [];

  private readonly projectileGeo: THREE.SphereGeometry;
  private readonly projectileMat: THREE.MeshBasicMaterial;
  private readonly projectileMesh: THREE.InstancedMesh;

  private readonly ringGeo: THREE.RingGeometry;
  private readonly ringMat: THREE.MeshBasicMaterial;
  private readonly ringMesh: THREE.InstancedMesh;

  // Crisp instanced circular telegraphs: hollow outer ring + expanding inner fill + vertical burst.
  private readonly circleOuterGeo: THREE.RingGeometry;
  private readonly circleOuterMat: THREE.MeshBasicMaterial;
  private readonly circleOuterMesh: THREE.InstancedMesh;

  private readonly circleInnerGeo: THREE.CircleGeometry;
  private readonly circleInnerMat: THREE.MeshBasicMaterial;
  private readonly circleInnerMesh: THREE.InstancedMesh;

  private readonly circleBurstGeo: THREE.CylinderGeometry;
  private readonly circleBurstMat: THREE.MeshBasicMaterial;
  private readonly circleBurstMesh: THREE.InstancedMesh;

  // Crisp instanced linear beam lanes: bordered danger corridor + glowing center charge line.
  private readonly beamCorridorGeo: THREE.BufferGeometry;
  private readonly beamCorridorMat: THREE.MeshBasicMaterial;
  private readonly beamCorridorMesh: THREE.InstancedMesh;

  private readonly beamCoreGeo: THREE.PlaneGeometry;
  private readonly beamCoreMat: THREE.MeshBasicMaterial;
  private readonly beamCoreMesh: THREE.InstancedMesh;

  private hadActiveProjectiles = false;
  private hadActiveRings = false;
  private hadActiveCircleZones = false;
  private hadActiveCircleBursts = false;
  private hadActiveBeamZones = false;
  private pulseClock = 0;

  // Pre-allocated scratch math objects (zero per-frame heap allocations).
  private readonly matScratch = new THREE.Matrix4();
  private readonly posScratch = new THREE.Vector3();
  private readonly quatScratch = new THREE.Quaternion();
  private readonly eulerScratch = new THREE.Euler();
  private readonly scaleScratch = new THREE.Vector3();
  private readonly colorScratch = new THREE.Color();

  constructor() {
    this.object3D.name = 'combat_hazard_pool';

    // 1. Pre-allocate 96 projectile slots + 1 InstancedMesh draw call.
    for (let i = 0; i < MAX_HAZARD_PROJECTILES; i++) {
      this.projectiles.push({
        active: false,
        style: 'orb',
        x: 0,
        z: 0,
        vx: 0,
        vz: 0,
        speed: 0,
        radius: 0.34,
        damage: 12,
        postureDamage: DEFLECT_DEFAULT_POSTURE,
        life: 0,
        maxLife: 3.5,
        parryable: false,
        friendly: false,
        sourceEnemyId: null,
      });
    }
    this.projectileGeo = new THREE.SphereGeometry(0.32, 10, 8);
    this.projectileMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      toneMapped: false,
    });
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

    // 3. Pre-allocate 12 timed ground hazard zones (crisp circular rings + vertical burst, bordered beam lanes).
    for (let i = 0; i < MAX_HAZARD_ZONES; i++) {
      this.zones.push({
        active: false,
        kind: 'circle',
        x: 0,
        z: 0,
        rotY: 0,
        radius: 2.0,
        width: 1.5,
        length: 8.0,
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

    // Circular Zone Part A: Crisp hollow outer danger ring.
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

    // Circular Zone Part B: Smoothly expanding 0% -> 100% inner fill disk.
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

    // Circular Zone Part C: Vertical detonation flash cylinder on activeTime.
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

    // Linear Beam Part A: Narrow bordered danger corridor rails (never a solid square).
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
      MAX_HAZARD_ZONES,
    );
    this.initInstancedMesh(this.beamCorridorMesh, MAX_HAZARD_ZONES);
    this.object3D.add(this.beamCorridorMesh);

    // Linear Beam Part B: Glowing center charge line that snaps bright on detonation.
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
      MAX_HAZARD_ZONES,
    );
    this.initInstancedMesh(this.beamCoreMesh, MAX_HAZARD_ZONES);
    this.object3D.add(this.beamCoreMesh);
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
    if (idx < 0 || idx >= mesh.count) return;
    const e = mat.elements;
    if (!Number.isFinite(e[12]) || !Number.isFinite(e[13]) || !Number.isFinite(e[14])) return;
    mesh.setMatrixAt(idx, mat);
  }

  private safeSetColorAt(mesh: THREE.InstancedMesh, idx: number, col: THREE.Color): void {
    if (idx < 0 || idx >= mesh.count) return;
    if (!mesh.instanceColor) {
      mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(mesh.count * 3), 3);
    }
    if (!Number.isFinite(col.r) || !Number.isFinite(col.g) || !Number.isFinite(col.b)) {
      col.setRGB(1, 1, 1);
    }
    mesh.setColorAt(idx, col);
  }

  // --- Zero-allocation Emitters ----------------------------------------------

  /** Spawn a single color-coded projectile from the 96-slot pool (recycles oldest if full). */
  public spawnProjectile(
    x: number,
    z: number,
    vx: number,
    vz: number,
    parryable: boolean,
    damage = 12,
    radius = 0.34,
    life = 3.6,
    sourceEnemyId: string | null = null,
    postureDamage = DEFLECT_DEFAULT_POSTURE,
    style: HazardProjectileStyle = 'orb',
  ): void {
    if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(vx) || !Number.isFinite(vz)) {
      return;
    }
    let slot = this.projectiles[0];
    let lowestLife = Infinity;
    for (let i = 0; i < MAX_HAZARD_PROJECTILES; i++) {
      const s = this.projectiles[i];
      if (!s.active) {
        slot = s;
        break;
      }
      if (s.life < lowestLife) {
        lowestLife = s.life;
        slot = s;
      }
    }
    const rawSpeed = Math.hypot(vx, vz);
    const speed = rawSpeed > 0.0001 ? rawSpeed : 1;
    slot.active = true;
    slot.style = style;
    slot.x = x;
    slot.z = z;
    slot.vx = rawSpeed > 0.0001 ? vx : 0;
    slot.vz = rawSpeed > 0.0001 ? vz : 1;
    slot.speed = speed;
    slot.radius = parryable ? radius * 1.14 : radius;
    slot.damage = damage;
    slot.postureDamage = postureDamage;
    slot.life = life;
    slot.maxLife = life;
    slot.parryable = parryable;
    slot.friendly = false;
    slot.sourceEnemyId = sourceEnemyId;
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
    damage = 14,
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
    damage = 14,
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
    damage = 12,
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
    damage = 13,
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
    damage = 15,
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

  /** Spawn an expanding ground-hugging shockwave ring (or non-damaging AOE pushback wave). */
  public spawnShockwaveRing(
    x: number,
    z: number,
    maxRadius = 11.0,
    expandSpeed = 9.0,
    thickness = 0.65,
    damage = 18,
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
    damage = 14,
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
    damage = 16,
    colorHex = 0xff3b2f,
  ): void {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return;
    const slot = this.acquireZoneSlot();
    slot.active = true;
    slot.kind = 'circle';
    slot.x = x;
    slot.z = z;
    slot.rotY = 0;
    slot.radius = Math.max(0.5, Number.isFinite(radius) ? radius : 2.2);
    slot.width = slot.radius * 2;
    slot.length = slot.radius * 2;
    slot.telegraphTime = Math.max(0.1, Number.isFinite(telegraphTime) ? telegraphTime : 0.75);
    slot.activeTime = Math.max(0.1, Number.isFinite(activeTime) ? activeTime : 0.55);
    slot.elapsed = 0;
    slot.damage = Number.isFinite(damage) ? damage : 16;
    slot.hasHitPlayer = false;
    slot.hitCooldown = 0;
    this.colorScratch.setHex(Number.isFinite(colorHex) ? colorHex : 0xff3b2f);
    slot.r = this.colorScratch.r;
    slot.g = this.colorScratch.g;
    slot.b = this.colorScratch.b;
  }

  /** Spawn a telegraphed oriented ground beam / line strip hazard. */
  public spawnGroundLine(
    x: number,
    z: number,
    rotY: number,
    width = 1.6,
    length = 10.0,
    telegraphTime = 0.7,
    activeTime = 0.45,
    damage = 18,
    colorHex = 0xffd268,
  ): void {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return;
    const slot = this.acquireZoneSlot();
    slot.active = true;
    slot.kind = 'line';
    slot.x = x;
    slot.z = z;
    slot.rotY = Number.isFinite(rotY) ? rotY : 0;
    slot.radius = width * 0.5;
    slot.width = Math.max(0.4, Number.isFinite(width) ? width : 1.6);
    slot.length = Math.max(1.0, Number.isFinite(length) ? length : 10.0);
    slot.telegraphTime = Math.max(0.1, Number.isFinite(telegraphTime) ? telegraphTime : 0.7);
    slot.activeTime = Math.max(0.1, Number.isFinite(activeTime) ? activeTime : 0.45);
    slot.elapsed = 0;
    slot.damage = Number.isFinite(damage) ? damage : 18;
    slot.hasHitPlayer = false;
    slot.hitCooldown = 0;
    this.colorScratch.setHex(Number.isFinite(colorHex) ? colorHex : 0xffd268);
    slot.r = this.colorScratch.r;
    slot.g = this.colorScratch.g;
    slot.b = this.colorScratch.b;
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
    damage = 20,
    colorHex = 0xffd45c,
  ): void {
    const clampedTele = Math.max(1.45, Math.min(1.75, Number.isFinite(telegraphTime) ? telegraphTime : 1.58));
    const clampedActive = Math.max(0.16, Math.min(0.32, Number.isFinite(activeTime) ? activeTime : 0.22));
    this.spawnGroundLine(x, z, rotY, width, length, clampedTele, clampedActive, damage, colorHex);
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

  /** Clear only hostile (non-friendly) projectiles (e.g. during boss phase shifts). */
  public clearHostileProjectiles(): void {
    for (let i = 0; i < MAX_HAZARD_PROJECTILES; i++) {
      if (!this.projectiles[i].friendly) {
        this.projectiles[i].active = false;
      }
    }
  }

  /** Immediately clear every active projectile, shockwave ring, and ground zone. */
  public clear(): void {
    for (let i = 0; i < MAX_HAZARD_PROJECTILES; i++) this.projectiles[i].active = false;
    for (let i = 0; i < MAX_HAZARD_RINGS; i++) {
      this.rings[i].active = false;
      this.rings[i].persistent = false;
    }
    for (let i = 0; i < MAX_HAZARD_ZONES; i++) this.zones[i].active = false;

    this.posScratch.set(0, -100, 0);
    this.quatScratch.identity();
    this.scaleScratch.set(0, 0, 0);
    this.matScratch.compose(this.posScratch, this.quatScratch, this.scaleScratch);

    if (this.hadActiveProjectiles) {
      for (let i = 0; i < MAX_HAZARD_PROJECTILES; i++) {
        this.projectileMesh.setMatrixAt(i, this.matScratch);
      }
      this.projectileMesh.instanceMatrix.needsUpdate = true;
      this.projectileMesh.visible = false;
      this.hadActiveProjectiles = false;
    }
    if (this.hadActiveRings) {
      for (let i = 0; i < MAX_HAZARD_RINGS; i++) {
        this.ringMesh.setMatrixAt(i, this.matScratch);
      }
      this.ringMesh.instanceMatrix.needsUpdate = true;
      this.ringMesh.visible = false;
      this.hadActiveRings = false;
    }
    if (this.hadActiveCircleZones) {
      for (let i = 0; i < MAX_HAZARD_ZONES; i++) {
        this.circleOuterMesh.setMatrixAt(i, this.matScratch);
        this.circleInnerMesh.setMatrixAt(i, this.matScratch);
      }
      this.circleOuterMesh.instanceMatrix.needsUpdate = true;
      this.circleInnerMesh.instanceMatrix.needsUpdate = true;
      this.circleOuterMesh.visible = false;
      this.circleInnerMesh.visible = false;
      this.hadActiveCircleZones = false;
    }
    if (this.hadActiveCircleBursts) {
      for (let i = 0; i < MAX_HAZARD_ZONES; i++) {
        this.circleBurstMesh.setMatrixAt(i, this.matScratch);
      }
      this.circleBurstMesh.instanceMatrix.needsUpdate = true;
      this.circleBurstMesh.visible = false;
      this.hadActiveCircleBursts = false;
    }
    if (this.hadActiveBeamZones) {
      for (let i = 0; i < MAX_HAZARD_ZONES; i++) {
        this.beamCorridorMesh.setMatrixAt(i, this.matScratch);
        this.beamCoreMesh.setMatrixAt(i, this.matScratch);
      }
      this.beamCorridorMesh.instanceMatrix.needsUpdate = true;
      this.beamCoreMesh.instanceMatrix.needsUpdate = true;
      this.beamCorridorMesh.visible = false;
      this.beamCoreMesh.visible = false;
      this.hadActiveBeamZones = false;
    }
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

    for (let i = 0; i < MAX_HAZARD_PROJECTILES; i++) {
      const p = this.projectiles[i];
      if (!p.active) {
        if (this.hadActiveProjectiles) {
          pos.set(0, -100, 0);
          scl.set(0, 0, 0);
          mat.compose(pos, quat, scl);
          this.projectileMesh.setMatrixAt(i, mat);
        }
        continue;
      }

      p.x += p.vx * dt;
      p.z += p.vz * dt;
      p.life -= dt;

      if (p.life <= 0 || collision.overlaps(p.x, p.z, p.radius * 0.55)) {
        p.active = false;
        pos.set(0, -100, 0);
        scl.set(0, 0, 0);
        mat.compose(pos, quat, scl);
        this.projectileMesh.setMatrixAt(i, mat);
        continue;
      }

      if (!p.friendly) {
        const dx = px - p.x;
        const dz = pz - p.z;
        const dist = Math.hypot(dx, dz);

        // Parryable electric cyan orb: deflect straight back at the firing enemy at 1.8x speed!
        if (p.parryable && player.isParryActive && dist < DEFLECT_RANGE) {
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
          p.speed = p.speed * DEFLECT_SPEED_MULT;
          p.vx = dirX * p.speed;
          p.vz = dirZ * p.speed;
          p.life = 2.6;
          p.maxLife = 2.6;
          p.damage = Math.max(DEFLECT_MIN_DAMAGE, Math.round(p.damage * DEFLECT_DAMAGE_MULT));
          p.postureDamage = Math.max(DEFLECT_DEFAULT_POSTURE, p.postureDamage);
          player.onParryDeflect(p.x, p.z, dirX, dirZ);
        } else if (!player.isDashing && dist < player.radius + p.radius) {
          p.active = false;
          const kx = dist > 0.0001 ? dx / dist : 0;
          const kz = dist > 0.0001 ? dz / dist : 1;
          player.onDamage(p.damage, kx, kz);
          pos.set(0, -100, 0);
          scl.set(0, 0, 0);
          mat.compose(pos, quat, scl);
          this.safeSetMatrixAt(this.projectileMesh, i, mat);
          continue;
        }
      } else {
        // Deflected friendly gold-white projectile seeks enemies & deals HP + posture damage.
        let hit = false;
        for (let eIdx = 0; eIdx < enemyList.length; eIdx++) {
          const e = enemyList[eIdx];
          if (e.hp <= 0) continue;
          if (e.roninInvuln !== undefined && e.roninInvuln > 0) continue;
          const eRad = enemies.getEnemyRadius(e.assetId);
          const dx = e.x - p.x;
          const dz = e.y - p.z;
          const hitR = eRad + p.radius + 0.15;
          if (dx * dx + dz * dz <= hitR * hitR) {
            const vLen = Math.hypot(p.vx, p.vz);
            const hDirX = vLen > 0.0001 ? p.vx / vLen : 0;
            const hDirZ = vLen > 0.0001 ? p.vz / vLen : 1;
            enemies.onDeflectedHazardHit(
              e.id,
              p.damage,
              p.postureDamage,
              hDirX,
              hDirZ,
            );
            p.active = false;
            hit = true;
            break;
          }
        }
        if (hit) {
          pos.set(0, -100, 0);
          scl.set(0, 0, 0);
          mat.compose(pos, quat, scl);
          this.safeSetMatrixAt(this.projectileMesh, i, mat);
          continue;
        }
      }

      // Sync visual transform + color-coded instance color (clamped <= 1.05 luma).
      activeCount++;
      const groundY = this.sampleGroundY(terrain, p.x, p.z);
      pos.set(p.x, groundY + 0.72, -p.z);

      if (p.style === 'ghostfire') {
        // Oblong flickering ghostfire bolt oriented cleanly along travel direction (+Z in local space).
        const yaw = Math.atan2(p.vx, -p.vz);
        this.eulerScratch.set(0, yaw, 0);
        quat.setFromEuler(this.eulerScratch);

        const flicker = Math.sin(this.pulseClock * 22 + i * 2.13);
        const wobble = Math.cos(this.pulseClock * 31 + i * 1.47);
        const baseScale = p.friendly ? 1.15 : p.parryable ? 1.08 : 1.02;
        const radial = 0.65 * baseScale * (1.0 + 0.12 * wobble);
        const stretch = 2.4 * baseScale * (1.0 + 0.14 * flicker);
        scl.set(radial, radial, stretch);
        mat.compose(pos, quat, scl);
        this.safeSetMatrixAt(this.projectileMesh, i, mat);

        if (p.friendly) {
          col.setRGB(COL_GOLD_R, COL_GOLD_G, COL_GOLD_B);
        } else if (p.parryable) {
          // Spectral cyan-teal core (#5ef2e6) with lively flame shimmer.
          const lum = 0.88 + 0.12 * flicker;
          col.setRGB(COL_GHOST_TEAL_R * lum, COL_GHOST_TEAL_G * lum, COL_GHOST_TEAL_B * lum);
        } else {
          // Flickering violet-crimson (#ff4d6d <-> eerie spectral violet) when unparryable.
          const blend = 0.5 + 0.5 * flicker;
          col.setRGB(
            COL_GHOST_CRIMSON_R * blend + COL_GHOST_VIOLET_R * (1 - blend),
            COL_GHOST_CRIMSON_G * blend + COL_GHOST_VIOLET_G * (1 - blend),
            COL_GHOST_CRIMSON_B * blend + COL_GHOST_VIOLET_B * (1 - blend),
          );
        }
        this.safeSetColorAt(this.projectileMesh, i, col);
      } else {
        quat.identity();
        const pulse = 0.92 + 0.12 * Math.sin(this.pulseClock * 18 + i * 1.3);
        const baseScale = p.friendly ? 1.18 : p.parryable ? 1.26 : 0.96;
        scl.setScalar(baseScale * pulse);
        mat.compose(pos, quat, scl);
        this.safeSetMatrixAt(this.projectileMesh, i, mat);

        if (p.friendly) {
          col.setRGB(COL_GOLD_R, COL_GOLD_G, COL_GOLD_B);
        } else if (p.parryable) {
          col.setRGB(COL_CYAN_R, COL_CYAN_G, COL_CYAN_B);
        } else {
          col.setRGB(COL_CRIMSON_R, COL_CRIMSON_G, COL_CRIMSON_B);
        }
        this.safeSetColorAt(this.projectileMesh, i, col);
      }
    }

    if (activeCount > 0 || this.hadActiveProjectiles) {
      this.projectileMesh.instanceMatrix.needsUpdate = true;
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
      if (!r.active) {
        if (this.hadActiveRings) {
          pos.set(0, -100, 0);
          scl.set(0, 0, 0);
          mat.compose(pos, quat, scl);
          this.ringMesh.setMatrixAt(i, mat);
        }
        continue;
      }

      if (r.persistent) {
        // Persistent arena perimeter constriction hazard (Pale Sovereign Phase 3 Sunlit Haze).
        if (r.hitCooldown > 0) r.hitCooldown = Math.max(0, r.hitCooldown - dt);
        if (!player.isDashing && r.hitCooldown <= 0 && r.damage > 0) {
          const dx = px - r.x;
          const dz = pz - r.z;
          const dist = Math.hypot(dx, dz);
          if (dist > r.safeRadius) {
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
        pos.set(0, -100, 0);
        scl.set(0, 0, 0);
        mat.compose(pos, quat, scl);
        this.safeSetMatrixAt(this.ringMesh, i, mat);
        continue;
      }

      // Ring band hit test:
      // - Non-damaging AOE pushback wave (`damage === 0 && pushbackImpulse > 0`) smoothly pushes
      //   any player caught inside the expanding front (`dist <= radius + thickness`) strictly ONCE.
      // - Damaging shockwave rings hit once inside `[radius - thickness, radius + thickness]` unless dashing.
      if (!r.hasHitPlayer && !player.isDashing) {
        const dx = px - r.x;
        const dz = pz - r.z;
        const dist = Math.hypot(dx, dz);
        const dirX = dist > 0.0001 ? dx / dist : 0;
        const dirZ = dist > 0.0001 ? dz / dist : 1;
        if (r.pushbackImpulse > 0 && r.damage <= 0) {
          if (dist <= r.radius + r.thickness) {
            r.hasHitPlayer = true;
            player.onPushback?.(dirX * r.pushbackImpulse, dirZ * r.pushbackImpulse);
          }
        } else if (r.damage > 0 && dist >= r.radius - r.thickness && dist <= r.radius + r.thickness) {
          r.hasHitPlayer = true;
          player.onDamage(r.damage, dirX, dirZ);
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
    this.posScratch.set(0, -100, 0);
    this.quatScratch.identity();
    this.scaleScratch.set(0, 0, 0);
    this.matScratch.compose(this.posScratch, this.quatScratch, this.scaleScratch);
    this.safeSetMatrixAt(mesh, idx, this.matScratch);
  }

  private updateZones(
    dt: number,
    player: HazardPlayerState,
    terrain: TerrainGrid | null,
  ): void {
    let activeCircles = 0;
    let activeBursts = 0;
    let activeBeams = 0;
    const mat = this.matScratch;
    const pos = this.posScratch;
    const quat = this.quatScratch;
    const euler = this.eulerScratch;
    const scl = this.scaleScratch;
    const col = this.colorScratch;

    const px = player.x;
    const pz = player.z;

    for (let i = 0; i < MAX_HAZARD_ZONES; i++) {
      const z = this.zones[i];
      if (!z.active) {
        this.hideZoneInstance(this.circleOuterMesh, i);
        this.hideZoneInstance(this.circleInnerMesh, i);
        this.hideZoneInstance(this.circleBurstMesh, i);
        this.hideZoneInstance(this.beamCorridorMesh, i);
        this.hideZoneInstance(this.beamCoreMesh, i);
        continue;
      }

      z.elapsed += dt;
      const totalLife = z.telegraphTime + z.activeTime + ZONE_FADE_OUT;
      if (z.elapsed >= totalLife) {
        z.active = false;
        this.hideZoneInstance(this.circleOuterMesh, i);
        this.hideZoneInstance(this.circleInnerMesh, i);
        this.hideZoneInstance(this.circleBurstMesh, i);
        this.hideZoneInstance(this.beamCorridorMesh, i);
        this.hideZoneInstance(this.beamCoreMesh, i);
        continue;
      }

      const isTelegraph = z.elapsed < z.telegraphTime;
      const isLive = !isTelegraph && z.elapsed < z.telegraphTime + z.activeTime;
      const isPersistentZone = z.activeTime > 1.2;
      if (z.hitCooldown > 0) z.hitCooldown = Math.max(0, z.hitCooldown - dt);

      // Active damage window: respects dash i-frames; short bursts hit once, persistent brambles tick on cooldown.
      const canHit = isPersistentZone ? z.hitCooldown <= 0 : !z.hasHitPlayer;
      if (isLive && canHit && !player.isDashing) {
        const dx = px - z.x;
        const dz = pz - z.z;
        let inside = false;
        if (z.kind === 'circle') {
          const hitR = z.radius + player.radius * 0.65;
          inside = dx * dx + dz * dz <= hitR * hitR;
        } else {
          // Rotate player delta into Three.js line-strip local space (gameplay Z = -Three Z).
          const c = Math.cos(z.rotY);
          const s = Math.sin(z.rotY);
          const lx = dx * c + dz * s;
          const lz = dx * s - dz * c;
          inside =
            Math.abs(lx) <= z.width * 0.5 + player.radius * 0.5 &&
            Math.abs(lz) <= z.length * 0.5 + player.radius * 0.5;
        }
        if (inside) {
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

      const groundY = this.sampleGroundY(terrain, z.x, z.z);

      if (z.kind === 'circle') {
        activeCircles++;
        this.hideZoneInstance(this.beamCorridorMesh, i);
        this.hideZoneInstance(this.beamCoreMesh, i);
        quat.identity();

        if (isTelegraph) {
          const prog = Math.max(0, Math.min(1, z.elapsed / z.telegraphTime));
          // Escalating pulse frequency as detonation approaches; shifts warm amber -> bright crimson.
          const pulse = 0.72 + 0.28 * Math.sin(this.pulseClock * (14 + prog * 18) + i);
          const cr = (COL_TELE_AMBER_R + (COL_TELE_CRIMS_R - COL_TELE_AMBER_R) * prog) * pulse;
          const cg = (COL_TELE_AMBER_G + (COL_TELE_CRIMS_G - COL_TELE_AMBER_G) * prog) * pulse;
          const cb = (COL_TELE_AMBER_B + (COL_TELE_CRIMS_B - COL_TELE_AMBER_B) * prog) * pulse;

          // 1. Crisp hollow outer danger ring fixed at exact full radius.
          pos.set(z.x, groundY + 0.11, -z.z);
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
        } else if (isLive) {
          const liveElapsed = z.elapsed - z.telegraphTime;
          const liveFrac = Math.min(1, liveElapsed / Math.max(0.08, z.activeTime));
          const flash = liveElapsed < 0.18 ? 1.0 - liveElapsed / 0.18 : 0;
          const livePulse = isPersistentZone ? 0.82 + 0.18 * Math.sin(this.pulseClock * 9 + i) : 1.0;

          // Outer danger ring snaps bright on detonation, then settles into zone color for persistent brambles.
          pos.set(z.x, groundY + 0.12, -z.z);
          scl.set(z.radius * (1.0 + 0.06 * flash), 1, z.radius * (1.0 + 0.06 * flash));
          mat.compose(pos, quat, scl);
          this.safeSetMatrixAt(this.circleOuterMesh, i, mat);
          col.setRGB(
            Math.min(1.0, z.r * livePulse + flash * 0.5),
            Math.min(1.0, z.g * livePulse + flash * 0.48),
            Math.min(1.0, z.b * livePulse + flash * 0.42),
          );
          this.safeSetColorAt(this.circleOuterMesh, i, col);

          // Full inner fill flashing at detonation.
          pos.set(z.x, groundY + 0.08, -z.z);
          scl.set(z.radius, 1, z.radius);
          mat.compose(pos, quat, scl);
          this.safeSetMatrixAt(this.circleInnerMesh, i, mat);
          col.setRGB(
            Math.min(1.0, z.r * 0.85 + flash * 0.45),
            Math.min(1.0, z.g * 0.85 + flash * 0.42),
            Math.min(1.0, z.b * 0.85 + flash * 0.38),
          );
          this.safeSetColorAt(this.circleInnerMesh, i, col);

          // Vertical flash burst cylinder on detonation (tall snap for plunge, low crackling perimeter for bramble).
          activeBursts++;
          const burstH = isPersistentZone
            ? liveElapsed < 0.24
              ? 2.2 * (1.0 - liveElapsed / 0.24) + 0.42
              : 0.42 + 0.12 * Math.sin(this.pulseClock * 11 + i)
            : Math.max(0.15, 2.8 * (1.0 - liveFrac));
          pos.set(z.x, groundY + 0.06, -z.z);
          scl.set(z.radius * (1.0 - 0.06 * liveFrac), burstH, z.radius * (1.0 - 0.06 * liveFrac));
          mat.compose(pos, quat, scl);
          this.safeSetMatrixAt(this.circleBurstMesh, i, mat);
          const burstLum = isPersistentZone ? 0.72 + 0.28 * flash : Math.max(0.25, 1.0 - liveFrac * 0.75);
          col.setRGB(
            Math.min(1.0, (z.r + flash * 0.55) * burstLum),
            Math.min(1.0, (z.g + flash * 0.52) * burstLum),
            Math.min(1.0, (z.b + flash * 0.48) * burstLum),
          );
          this.safeSetColorAt(this.circleBurstMesh, i, col);
        } else {
          const fade = Math.max(0, 1 - (z.elapsed - (z.telegraphTime + z.activeTime)) / ZONE_FADE_OUT);
          pos.set(z.x, groundY + 0.11, -z.z);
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
      } else {
        // Linear Beam Lane: sharp bordered danger corridor + glowing center charge line.
        activeBeams++;
        this.hideZoneInstance(this.circleOuterMesh, i);
        this.hideZoneInstance(this.circleInnerMesh, i);
        this.hideZoneInstance(this.circleBurstMesh, i);

        euler.set(0, z.rotY, 0);
        quat.setFromEuler(euler);

        if (isTelegraph) {
          const prog = Math.max(0, Math.min(1, z.elapsed / z.telegraphTime));
          const finalSnap = prog > 0.82 ? (prog - 0.82) / 0.18 : 0;
          const pulse = 0.72 + 0.28 * Math.sin(this.pulseClock * (16 + prog * 22) + i);
          const cr = Math.min(1.0, (COL_TELE_AMBER_R + (COL_TELE_CRIMS_R - COL_TELE_AMBER_R) * prog) * pulse + finalSnap * 0.18);
          const cg = Math.min(1.0, (COL_TELE_AMBER_G + (COL_TELE_CRIMS_G - COL_TELE_AMBER_G) * prog) * pulse + finalSnap * 0.14);
          const cb = Math.min(1.0, (COL_TELE_AMBER_B + (COL_TELE_CRIMS_B - COL_TELE_AMBER_B) * prog) * pulse + finalSnap * 0.12);

          // 1. Bordered corridor outline showing exact beam width & length.
          pos.set(z.x, groundY + 0.10, -z.z);
          scl.set(z.width, 1, z.length);
          mat.compose(pos, quat, scl);
          this.safeSetMatrixAt(this.beamCorridorMesh, i, mat);
          col.setRGB(cr, cg, cb);
          this.safeSetColorAt(this.beamCorridorMesh, i, col);

          // 2. Thin glowing center charge line thickening subtly toward detonation.
          pos.set(z.x, groundY + 0.12, -z.z);
          scl.set(z.width * (0.07 + 0.18 * prog + 0.10 * finalSnap), 1, z.length * (0.35 + 0.65 * prog));
          mat.compose(pos, quat, scl);
          this.safeSetMatrixAt(this.beamCoreMesh, i, mat);
          col.setRGB(
            Math.min(1.0, cr * 0.9 + 0.18 + finalSnap * 0.12),
            Math.min(1.0, cg * 0.9 + 0.14 + finalSnap * 0.12),
            Math.min(1.0, cb * 0.9 + 0.10 + finalSnap * 0.10),
          );
          this.safeSetColorAt(this.beamCoreMesh, i, col);
        } else if (isLive) {
          const liveElapsed = z.elapsed - z.telegraphTime;
          const flash = liveElapsed < 0.16 ? 1.0 - liveElapsed / 0.16 : 0;

          // Crisp corridor border lit brightly.
          pos.set(z.x, groundY + 0.10, -z.z);
          scl.set(z.width, 1, z.length);
          mat.compose(pos, quat, scl);
          this.safeSetMatrixAt(this.beamCorridorMesh, i, mat);
          col.setRGB(
            Math.min(1.0, z.r + flash * 0.35),
            Math.min(1.0, z.g + flash * 0.35),
            Math.min(1.0, z.b + flash * 0.35),
          );
          this.safeSetColorAt(this.beamCorridorMesh, i, col);

          // Center beam snaps bright across the corridor interior on detonation.
          pos.set(z.x, groundY + 0.13, -z.z);
          scl.set(z.width * (0.92 - 0.16 * (1 - flash)), 1, z.length);
          mat.compose(pos, quat, scl);
          this.safeSetMatrixAt(this.beamCoreMesh, i, mat);
          col.setRGB(
            Math.min(1.0, z.r + 0.28 + flash * 0.42),
            Math.min(1.0, z.g + 0.25 + flash * 0.42),
            Math.min(1.0, z.b + 0.20 + flash * 0.42),
          );
          this.safeSetColorAt(this.beamCoreMesh, i, col);
        } else {
          const fade = Math.max(0, 1 - (z.elapsed - (z.telegraphTime + z.activeTime)) / ZONE_FADE_OUT);
          pos.set(z.x, groundY + 0.10, -z.z);
          scl.set(z.width, 1, z.length);
          mat.compose(pos, quat, scl);
          this.safeSetMatrixAt(this.beamCorridorMesh, i, mat);
          col.setRGB(z.r * fade * 0.75, z.g * fade * 0.72, z.b * fade * 0.7);
          this.safeSetColorAt(this.beamCorridorMesh, i, col);

          pos.set(z.x, groundY + 0.12, -z.z);
          scl.set(z.width * 0.65 * fade, 1, z.length);
          mat.compose(pos, quat, scl);
          this.safeSetMatrixAt(this.beamCoreMesh, i, mat);
          col.setRGB(z.r * fade, z.g * fade, z.b * fade);
          this.safeSetColorAt(this.beamCoreMesh, i, col);
        }
      }
    }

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
   * Temporarily toggle all 7 pooled InstancedMeshes visible during `Engine.warmupShaders()`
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
    } else {
      this.projectileMesh.visible = this.hadActiveProjectiles;
      this.ringMesh.visible = this.hadActiveRings;
      this.circleOuterMesh.visible = this.hadActiveCircleZones;
      this.circleInnerMesh.visible = this.hadActiveCircleZones;
      this.circleBurstMesh.visible = this.hadActiveCircleBursts;
      this.beamCorridorMesh.visible = this.hadActiveBeamZones;
      this.beamCoreMesh.visible = this.hadActiveBeamZones;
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
    this.object3D.clear();
  }
}
