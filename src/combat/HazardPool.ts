import * as THREE from 'three';
import type { TerrainGrid } from '../core/TerrainGrid';
import type { CollisionSystem } from '../core/CollisionSystem';

export const MAX_HAZARD_PROJECTILES = 96;
export const MAX_HAZARD_RINGS = 8;
export const MAX_HAZARD_ZONES = 12;
const ARENA_RING_SLOT = MAX_HAZARD_RINGS - 1;

export type FanParryMode = 'none' | 'center' | 'center_flanks' | 'two_cyan';

const DEFLECT_RANGE = 2.65;
const DEFLECT_SPEED_MULT = 1.8;
const DEFLECT_DAMAGE_MULT = 2.2;
const DEFLECT_MIN_DAMAGE = 32;
const DEFLECT_DEFAULT_POSTURE = 35;
const ZONE_FADE_OUT = 0.22;

// Color-coded luminance-clamped (<= 1.1 luma) hazard palette:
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

interface ProjectileSlot {
  active: boolean;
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
  hitPlayer: boolean;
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
  hitPlayer: boolean;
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

  private readonly zoneGeo: THREE.PlaneGeometry;
  private readonly zoneMat: THREE.MeshBasicMaterial;
  private readonly zoneMesh: THREE.InstancedMesh;

  private hadActiveProjectiles = false;
  private hadActiveRings = false;
  private hadActiveZones = false;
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
        hitPlayer: false,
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

    // 3. Pre-allocate 12 timed ground hazard zones (circles / line beams) + 1 InstancedMesh draw call.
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
        hitPlayer: false,
        hitCooldown: 0,
        r: COL_CRIMSON_R,
        g: 0.34,
        b: 0.22,
      });
    }
    this.zoneGeo = new THREE.PlaneGeometry(1, 1);
    this.zoneGeo.rotateX(-Math.PI / 2);
    this.zoneMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.68,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });
    this.zoneMesh = new THREE.InstancedMesh(this.zoneGeo, this.zoneMat, MAX_HAZARD_ZONES);
    this.initInstancedMesh(this.zoneMesh, MAX_HAZARD_ZONES);
    this.object3D.add(this.zoneMesh);
  }

  private initInstancedMesh(mesh: THREE.InstancedMesh, count: number): void {
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.frustumCulled = false;
    mesh.visible = false;
    mesh.userData.isEmissive = true;
    mesh.userData.skipDepthPrepass = true;

    this.posScratch.set(0, -100, 0);
    this.quatScratch.identity();
    this.scaleScratch.set(0, 0, 0);
    this.matScratch.compose(this.posScratch, this.quatScratch, this.scaleScratch);
    this.colorScratch.setRGB(1, 1, 1);
    for (let i = 0; i < count; i++) {
      mesh.setMatrixAt(i, this.matScratch);
      mesh.setColorAt(i, this.colorScratch);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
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
  ): void {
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
    const speed = Math.hypot(vx, vz) || 1;
    slot.active = true;
    slot.x = x;
    slot.z = z;
    slot.vx = vx;
    slot.vz = vz;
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

  /** Spawn an expanding ground-hugging shockwave ring (dash through to avoid). */
  public spawnShockwaveRing(
    x: number,
    z: number,
    maxRadius = 11.0,
    expandSpeed = 9.0,
    thickness = 0.65,
    damage = 18,
    colorHex = 0xff6238,
  ): void {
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
    slot.maxRadius = Math.max(1.5, maxRadius);
    slot.safeRadius = 0;
    slot.expandSpeed = Math.max(1.0, expandSpeed);
    slot.thickness = Math.max(0.25, thickness);
    slot.damage = damage;
    slot.hitPlayer = false;
    slot.hitCooldown = 0;
    this.colorScratch.setHex(colorHex);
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
    if (!active) {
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
    slot.hitPlayer = false;
    slot.hitCooldown = 0;
    this.colorScratch.setHex(colorHex);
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
    const slot = this.acquireZoneSlot();
    slot.active = true;
    slot.kind = 'circle';
    slot.x = x;
    slot.z = z;
    slot.rotY = 0;
    slot.radius = Math.max(0.5, radius);
    slot.width = slot.radius * 2;
    slot.length = slot.radius * 2;
    slot.telegraphTime = Math.max(0.1, telegraphTime);
    slot.activeTime = Math.max(0.1, activeTime);
    slot.elapsed = 0;
    slot.damage = damage;
    slot.hitPlayer = false;
    slot.hitCooldown = 0;
    this.colorScratch.setHex(colorHex);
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
    const slot = this.acquireZoneSlot();
    slot.active = true;
    slot.kind = 'line';
    slot.x = x;
    slot.z = z;
    slot.rotY = rotY;
    slot.radius = width * 0.5;
    slot.width = Math.max(0.4, width);
    slot.length = Math.max(1.0, length);
    slot.telegraphTime = Math.max(0.1, telegraphTime);
    slot.activeTime = Math.max(0.1, activeTime);
    slot.elapsed = 0;
    slot.damage = damage;
    slot.hitPlayer = false;
    slot.hitCooldown = 0;
    this.colorScratch.setHex(colorHex);
    slot.r = this.colorScratch.r;
    slot.g = this.colorScratch.g;
    slot.b = this.colorScratch.b;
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
    if (this.hadActiveZones) {
      for (let i = 0; i < MAX_HAZARD_ZONES; i++) {
        this.zoneMesh.setMatrixAt(i, this.matScratch);
      }
      this.zoneMesh.instanceMatrix.needsUpdate = true;
      this.zoneMesh.visible = false;
      this.hadActiveZones = false;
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
          if (len > 0.001) {
            dirX /= len;
            dirZ /= len;
          } else {
            const pLen = Math.hypot(p.vx, p.vz) || 1;
            dirX = -p.vx / pLen;
            dirZ = -p.vz / pLen;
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
          const invD = dist > 0.001 ? 1 / dist : 1;
          player.onDamage(p.damage, dx * invD, dz * invD);
          pos.set(0, -100, 0);
          scl.set(0, 0, 0);
          mat.compose(pos, quat, scl);
          this.projectileMesh.setMatrixAt(i, mat);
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
            const vLen = Math.hypot(p.vx, p.vz) || 1;
            enemies.onDeflectedHazardHit(
              e.id,
              p.damage,
              p.postureDamage,
              p.vx / vLen,
              p.vz / vLen,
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
          this.projectileMesh.setMatrixAt(i, mat);
          continue;
        }
      }

      // Sync visual transform + color-coded instance color (clamped <= 1.1 luma).
      activeCount++;
      const groundY = this.sampleGroundY(terrain, p.x, p.z);
      const pulse = 0.92 + 0.12 * Math.sin(this.pulseClock * 18 + i * 1.3);
      const baseScale = p.friendly ? 1.18 : p.parryable ? 1.26 : 0.96;
      pos.set(p.x, groundY + 0.72, -p.z);
      scl.setScalar(baseScale * pulse);
      mat.compose(pos, quat, scl);
      this.projectileMesh.setMatrixAt(i, mat);

      if (p.friendly) {
        col.setRGB(COL_GOLD_R, COL_GOLD_G, COL_GOLD_B);
      } else if (p.parryable) {
        col.setRGB(COL_CYAN_R, COL_CYAN_G, COL_CYAN_B);
      } else {
        col.setRGB(COL_CRIMSON_R, COL_CRIMSON_G, COL_CRIMSON_B);
      }
      this.projectileMesh.setColorAt(i, col);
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
            const invD = dist > 0.001 ? 1 / dist : 1;
            // Push player inward back toward the safe center of the duel clearing.
            player.onDamage(r.damage, -dx * invD, -dz * invD);
          }
        }
        activeCount++;
        const pulse = 0.72 + 0.24 * Math.sin(this.pulseClock * 6.5);
        const groundY = this.sampleGroundY(terrain, r.x, r.z);
        pos.set(r.x, groundY + 0.14, -r.z);
        scl.set(r.radius, 1, r.radius);
        mat.compose(pos, quat, scl);
        this.ringMesh.setMatrixAt(i, mat);
        col.setRGB(r.r * pulse, r.g * pulse, r.b * pulse);
        this.ringMesh.setColorAt(i, col);
        continue;
      }

      r.radius += r.expandSpeed * dt;
      if (r.radius >= r.maxRadius) {
        r.active = false;
        pos.set(0, -100, 0);
        scl.set(0, 0, 0);
        mat.compose(pos, quat, scl);
        this.ringMesh.setMatrixAt(i, mat);
        continue;
      }

      // Ring band hit test: damages only inside [radius - thickness, radius + thickness] and NOT dashing.
      if (!r.hitPlayer && !player.isDashing && r.damage > 0) {
        const dx = px - r.x;
        const dz = pz - r.z;
        const dist = Math.hypot(dx, dz);
        if (dist >= r.radius - r.thickness && dist <= r.radius + r.thickness) {
          r.hitPlayer = true;
          const invD = dist > 0.001 ? 1 / dist : 1;
          player.onDamage(r.damage, dx * invD, dz * invD);
        }
      }

      activeCount++;
      const fade = Math.max(0.15, 1.0 - r.radius / r.maxRadius);
      const groundY = this.sampleGroundY(terrain, r.x, r.z);
      pos.set(r.x, groundY + 0.12, -r.z);
      scl.set(r.radius, 1, r.radius);
      mat.compose(pos, quat, scl);
      this.ringMesh.setMatrixAt(i, mat);
      col.setRGB(r.r * fade, r.g * fade, r.b * fade);
      this.ringMesh.setColorAt(i, col);
    }

    if (activeCount > 0 || this.hadActiveRings) {
      this.ringMesh.instanceMatrix.needsUpdate = true;
      if (this.ringMesh.instanceColor) this.ringMesh.instanceColor.needsUpdate = true;
    }
    this.ringMesh.visible = activeCount > 0;
    this.hadActiveRings = activeCount > 0;
  }

  private updateZones(
    dt: number,
    player: HazardPlayerState,
    terrain: TerrainGrid | null,
  ): void {
    let activeCount = 0;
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
        if (this.hadActiveZones) {
          pos.set(0, -100, 0);
          quat.identity();
          scl.set(0, 0, 0);
          mat.compose(pos, quat, scl);
          this.zoneMesh.setMatrixAt(i, mat);
        }
        continue;
      }

      z.elapsed += dt;
      const totalLife = z.telegraphTime + z.activeTime + ZONE_FADE_OUT;
      if (z.elapsed >= totalLife) {
        z.active = false;
        pos.set(0, -100, 0);
        quat.identity();
        scl.set(0, 0, 0);
        mat.compose(pos, quat, scl);
        this.zoneMesh.setMatrixAt(i, mat);
        continue;
      }

      const isTelegraph = z.elapsed < z.telegraphTime;
      const isLive = !isTelegraph && z.elapsed < z.telegraphTime + z.activeTime;
      const isPersistentZone = z.activeTime > 1.2;
      if (z.hitCooldown > 0) z.hitCooldown = Math.max(0, z.hitCooldown - dt);

      // Active damage window: respects dash i-frames; short bursts hit once, persistent brambles tick on cooldown.
      const canHit = isPersistentZone ? z.hitCooldown <= 0 : !z.hitPlayer;
      if (isLive && canHit && !player.isDashing) {
        const dx = px - z.x;
        const dz = pz - z.z;
        let inside = false;
        if (z.kind === 'circle') {
          const hitR = z.radius + player.radius * 0.65;
          inside = dx * dx + dz * dz <= hitR * hitR;
        } else {
          // Rotate player delta into line-strip local space (rotY matches Three.js Y rotation).
          const c = Math.cos(z.rotY);
          const s = Math.sin(z.rotY);
          const lx = dx * c - dz * s;
          const lz = dx * s + dz * c;
          inside =
            Math.abs(lx) <= z.width * 0.5 + player.radius * 0.5 &&
            Math.abs(lz) <= z.length * 0.5 + player.radius * 0.5;
        }
        if (inside) {
          if (isPersistentZone) {
            z.hitCooldown = 0.85;
          } else {
            z.hitPlayer = true;
          }
          const d = Math.hypot(dx, dz) || 1;
          player.onDamage(z.damage, dx / d, dz / d);
        }
      }

      activeCount++;
      const groundY = this.sampleGroundY(terrain, z.x, z.z);
      pos.set(z.x, groundY + 0.08, -z.z);
      euler.set(0, z.rotY, 0);
      quat.setFromEuler(euler);

      if (isTelegraph) {
        const prog = z.elapsed / z.telegraphTime;
        const pulse = 0.55 + 0.45 * Math.sin(this.pulseClock * 20 + i);
        const sMul = 0.85 + 0.15 * prog;
        scl.set(z.width * sMul, 1, z.length * sMul);
        col.setRGB(z.r * 0.58 * pulse, z.g * 0.52 * pulse, z.b * 0.45 * pulse);
      } else if (isLive) {
        const livePulse = isPersistentZone ? 0.84 + 0.16 * Math.sin(this.pulseClock * 8 + i) : 1.0;
        scl.set(z.width, 1, z.length);
        col.setRGB(z.r * livePulse, z.g * livePulse, z.b * livePulse);
      } else {
        const fade = Math.max(0, 1 - (z.elapsed - (z.telegraphTime + z.activeTime)) / ZONE_FADE_OUT);
        scl.set(z.width * (0.9 + 0.1 * fade), 1, z.length * (0.9 + 0.1 * fade));
        col.setRGB(z.r * fade * 0.8, z.g * fade * 0.75, z.b * fade * 0.75);
      }

      mat.compose(pos, quat, scl);
      this.zoneMesh.setMatrixAt(i, mat);
      this.zoneMesh.setColorAt(i, col);
    }

    if (activeCount > 0 || this.hadActiveZones) {
      this.zoneMesh.instanceMatrix.needsUpdate = true;
      if (this.zoneMesh.instanceColor) this.zoneMesh.instanceColor.needsUpdate = true;
    }
    this.zoneMesh.visible = activeCount > 0;
    this.hadActiveZones = activeCount > 0;
  }

  public dispose(): void {
    this.projectileMesh.dispose();
    this.projectileGeo.dispose();
    this.projectileMat.dispose();
    this.ringMesh.dispose();
    this.ringGeo.dispose();
    this.ringMat.dispose();
    this.zoneMesh.dispose();
    this.zoneGeo.dispose();
    this.zoneMat.dispose();
    this.object3D.clear();
  }
}
