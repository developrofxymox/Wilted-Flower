import * as THREE from 'three';
import type { Engine } from './Engine';
import type { PlacedEntity } from '../data/levelTypes';
import { AssetRegistry } from '../data/AssetRegistry';
import type { EnemyArchetype } from '../data/AssetRegistry';
import type { HazardEnemyBridge } from '../combat/HazardPool';
import { BossController, type BossCombatContext } from '../enemies/BossController';
import { BOSS_ROSTER } from '../enemies/BossRoster';
import { PLAYER_RADIUS } from './world';

export type EnemyState =
  | 'idle'
  | 'chase'
  | 'telegraph'
  | 'attack'
  | 'backstep'
  | 'blink_out'
  | 'recover'
  | 'pre_fight'
  | 'phase_transition';

export interface Enemy {
  id: string;
  assetId: string;
  x: number;
  y: number;
  /** Current movement velocity (chase / lunge impulse). */
  vx: number;
  vy: number;
  /** Separate knockback velocity that decays far faster than movement. */
  kbx: number;
  kby: number;
  hp: number;
  maxHp: number;
  state: EnemyState;
  stateTimer: number;
  hitFlashTimer: number;
  /** Remaining seconds of the non-interrupting 0.09s melee torso flinch/recoil twist. */
  hitFlinchTimer: number;
  /** Signed direction (-1 | +1) of the torso flinch twist. */
  hitFlinchDir: number;
  /** Remaining seconds of a Radiant Burst stun; pauses AI while > 0. */
  stunTimer: number;
  /** Remaining seconds of a parry stagger (silver tint, pauses AI while > 0). */
  staggerTimer: number;
  /** The last weapon swing that already connected, so a swing hits once. */
  lastHitSwingId: number;
  /** Boss only: alternates between forward lunge (0) and wide sweep (1). */
  attackVariant: number;
  /** Effective melee contact radius for the current attack. */
  attackHitRadius: number;
  /** Distance at which a melee enemy coils for its joust lunge. */
  strikeRange: number;
  /** Combo step tracker for multi-hit regular archetypes (e.g. colonnade_lancer 2-hit cadence). */
  comboStep?: number;
  /** Alternating swing direction (+1 forehand / -1 backhand) for smooth melee combos. */
  swingDir?: 1 | -1;
  /** True when winding up straight out of a chained strike follow-through. */
  isChainedSwing?: boolean;
  /** Last melee/cast animation kind (drives smooth follow-through during recovery). */
  lastAttackAnim?: 'slash' | 'thrust' | 'spiral_cast';
  /** Duration of the active recovery window (drives smooth follow-through progress). */
  recoverDuration?: number;
  /** Cast counter for ash_caster (alternates occasional crimson bolts on Level 4). */
  castCount?: number;
  /** True when the current queued ranged cast (ash_caster) is parryable Electric Cyan vs unparryable Deep Crimson. */
  nextCastParryable?: boolean;
  /** Per-mage blink-teleport cooldown (max 1 blink every 5.0s for ash_caster). */
  teleportCooldown?: number;
  /** Duration of the active telegraph windup (drives smooth ArticulatedRig windup progress). */
  telegraphDuration?: number;
  /** Duration of the active attack window (drives smooth ArticulatedRig swing progress). */
  attackDuration?: number;
  /** Optional data-driven multi-phase boss controller (Pass 2 bosses). */
  bossController?: BossController;
  /** Optional quest grouping, e.g. 'alley', 'patrol', 'boss'. */
  group?: string;
  /** Ronin boss phase: 0 = pre-fight, 1 = phase one, 2 = phase two (Unsheathed). */
  roninPhase?: number;
  /** Ronin current move key (draw / crescent / twin / combo / wave / whirlwind). */
  roninMove?: string;
  /** Ronin combo hit index within a multi-hit attack. */
  roninComboStep?: number;
  /** Remaining invulnerability seconds (phase transition stance-shift). */
  roninInvuln?: number;
  /** Blade glow brightness (0..1), boosted in phase two. */
  roninGlow?: number;
  /** Ronin anti-spam: consecutive player sword hits on him. */
  roninHits?: number;
  /** Ronin anti-spam decay timer; a clean back-off resets the greed counter. */
  roninHitsTimer?: number;
  /** Ronin Phase 2: crescent waves remaining in the current barrage volley. */
  roninBarrage?: number;
  /** Ronin Phase 2: remaining punish-pause seconds (sheathing/breathing stance). */
  roninPunish?: number;
  /** Optional per-boss presentation & stat overrides (Levels 1, 2, 4, 5 placeholders). */
  displayName?: string;
  displaySubtitle?: string;
  scaleOverride?: number;
  tintHex?: number;
  emissiveHex?: number;
  damageOverride?: number;
  speedOverride?: number;
}

/** A transient expanding shockwave ring (Gale pushback / phase transition). */
export interface Shockwave {
  active: boolean;
  x: number;
  y: number;
  age: number;
  life: number;
  r: number;
  g: number;
  b: number;
}

export interface EnemyProjectile {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  damage: number;
  radius: number;
  /** True for the Ronin's golden crescent wave (rendered as a slash). */
  golden?: boolean;
  /** Smooth dissipation fade on impact/expiry instead of popping away. */
  fading?: boolean;
  fadeTimer?: number;
  fadeDuration?: number;
}

export interface FriendlyProjectile {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  damage: number;
  radius: number;
  fading?: boolean;
  fadeTimer?: number;
  fadeDuration?: number;
}

/** A transient bright parry clash ring centered on the blade clash point. */
export interface ClashSpark {
  active: boolean;
  x: number;
  y: number;
  age: number;
}

/** A pre-allocated metallic spark particle emitted on perfect parry or melee blade hit. */
export interface ParrySpark {
  active: boolean;
  kind: 'parry' | 'hit';
  x: number;
  y: number;
  h: number;
  vx: number;
  vy: number;
  vh: number;
  age: number;
  life: number;
  len: number;
}

/** Pre-allocated Blind Gardener Blight Clone slot (max 3 active, zero runtime allocations). */
export interface BlightClone {
  active: boolean;
  index: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  aimX: number;
  aimY: number;
  state: 'stalk' | 'windup' | 'lunge' | 'recover';
  stateTimer: number;
  attackCooldown: number;
  attackKind: 'lunge' | 'bolt';
  orbitAngle: number;
  orbitRadius: number;
  orbitDir: number;
  arenaX: number;
  arenaZ: number;
  arenaRadius: number;
  moveSpeed: number;
  telegraphDuration: number;
  attackDuration: number;
  attackHitRadius: number;
  damage: number;
  boltDamage: number;
  hasHitPlayer: boolean;
  lastHitSwingId: number;
  lifeTimer: number;
  shimmerPhase: number;
}

/** Pre-allocated Spire Vanguard Phase 2 destructible Sun-Banner state (zero allocations). */
export interface SunBannerState {
  active: boolean;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  hitFlashTimer: number;
  lastHitSwingId: number;
  beamCount: number;
  pulseAge: number;
}

const PLAYER_KNOCKBACK = 3.2;
const ENEMY_KNOCKBACK = 11.5;
const ENEMY_KNOCKBACK_HEAVY = 16.5;
/** Crisp 2-frame (~85ms) bright silver-white rim/emissive hit flash on struck enemies. */
export const ENEMY_HIT_FLASH_DURATION = 0.085;
/** Subtle 0.09s non-interrupting torso flinch/recoil twist on struck enemies & bosses. */
export const ENEMY_HIT_FLINCH_DURATION = 0.09;
const LUNGE_SPEED = 16;
const LUNGE_DURATION = 0.18;

// Melee "joust" cadence: approach to strike range, coil (telegraph) with a
// bright silver-amber glint in the final 0.26s, forward lunge, then recovery.
const TELEGRAPH_COIL_DURATION = 0.48;
const RECOVERY_DURATION = 0.65;
/** Backward settle impulse that pulls the enemy ~0.25 units during the coil. */
const COIL_PULLBACK_IMPULSE = 3.5;
/** Final seconds of the coil where the enemy flashes its silver-amber parry cue. */
export const MELEE_TELEGRAPH_GLINT_WINDOW = 0.26;
/** High-friction exponential knockback decay rate (snappy impact shove, zero slide). */
const KNOCKBACK_FRICTION = 16;
/** Parry knockback impulse (~1.38 units with the high-friction decay). */
const PARRY_KNOCKBACK = 22;
export const CLASH_SPARK_DURATION = 0.22;
export const MAX_CLASH_RINGS = 8;
export const MAX_PARRY_SPARKS = 48;
export const MAX_SHOCKWAVES = 8;
export const MAX_BLIGHT_CLONES = 3;
const BLIGHT_POOL_RADIUS = 2.8;
const BLIGHT_POOL_DURATION = 4.0;
const SUN_BANNER_MAX_HITS = 4;
const SUN_BANNER_HIT_RADIUS = 1.15;
const PARRY_BURST_COUNT = 14;
const PROJECTILE_SPEED = 6.5;
const PROJECTILE_LIFE = 3.5;
const PROJECTILE_RADIUS = 0.35;

const PARRY_STAGGER_DURATION = 1.6;
const BOSS_STAGGER_DURATION = 2.0;
const RONIN_STAGGER_DURATION = 1.8;
const DEFLECT_RANGE = 2.4;
const DEFLECT_DAMAGE = 30;
const FRIENDLY_PROJECTILE_SPEED = 14;
const FRIENDLY_PROJECTILE_LIFE = 2.5;
const FRIENDLY_PROJECTILE_RADIUS = 0.3;

// --- The Ronin boss tuning ----------------------------------------------------
const RONIN_LUNGE_SPEED = 22;
const RONIN_TRANSITION_DURATION = 0.9;
const RONIN_RECOVERY = 0.55;
const RONIN_PHASE2_SPEED_MULT = 1.35;
const RONIN_WAVE_SPEED = 12;
const RONIN_WAVE_LIFE = 3.2;
const RONIN_WAVE_RADIUS = 0.55;
const RONIN_WAVE_DAMAGE = 22;
const SHOCKWAVE_LIFE = 0.55;

// Phase 2 zone-of-control + anti-spam tuning.
const RONIN_HITS_DECAY = 1.8;
const RONIN_ZONE_MIN = 6.5;
const RONIN_ZONE_MAX = 9.5;
const RONIN_PUNISH_PAUSE = 1.9;
const RONIN_BACKSTEP_SPEED = 24;

/**
 * Owns every live enemy and enemy projectile. Enemy AI reads the player position
 * from the engine, resolves movement against the world colliders, and reports
 * sword hits / player damage back through the engine's combat feedback hooks.
 * Right-click parries negate incoming melee/projectile hits, stagger attackers
 * and deflect spore orbs back as friendly projectiles.
 */
export class EnemyManager implements HazardEnemyBridge {
  private readonly engine: Engine;
  private enemies: Enemy[] = [];
  private projectiles: EnemyProjectile[] = [];
  private friendly: FriendlyProjectile[] = [];
  /** Pre-allocated fixed-size pools (zero allocations on parry/clash/shockwave/clones/banner). */
  private readonly clashes: ClashSpark[] = [];
  private readonly parrySparks: ParrySpark[] = [];
  private readonly shockwaves: Shockwave[] = [];
  private readonly blightClones: BlightClone[] = [];
  private readonly sunBanner: SunBannerState = {
    active: false,
    x: 0,
    y: 0,
    hp: 0,
    maxHp: SUN_BANNER_MAX_HITS,
    hitFlashTimer: 0,
    lastHitSwingId: -1,
    beamCount: 2,
    pulseAge: 0,
  };
  private readonly bladeTipScratch = new THREE.Vector3();
  private readonly bossCtxScratch: BossCombatContext;
  private spawns: Array<{
    assetId: string;
    x: number;
    y: number;
    group?: string;
    bossId?: string;
    bossArenaX?: number;
    bossArenaZ?: number;
    bossArenaRadius?: number;
    bossName?: string;
    bossSubtitle?: string;
    bossMaxHp?: number;
    bossScale?: number;
    bossTint?: number;
    bossEmissive?: number;
    bossDamage?: number;
    bossSpeed?: number;
  }> = [];
  private idCounter = 0;
  private sparkSeed = 1;
  /** True while the Ronin's half-health speech is pending (pauses the sim). */
  private roninPhase2Pending = false;

  /** Live sword damage, wired from the player's equipped weapon each frame. */
  public swordDamage = 20;

  constructor(engine: Engine) {
    this.engine = engine;
    for (let i = 0; i < MAX_CLASH_RINGS; i++) {
      this.clashes.push({ active: false, x: 0, y: 0, age: 0 });
    }
    for (let i = 0; i < MAX_PARRY_SPARKS; i++) {
      this.parrySparks.push({
        active: false,
        kind: 'parry',
        x: 0,
        y: 0,
        h: 0,
        vx: 0,
        vy: 0,
        vh: 0,
        age: 0,
        life: 0.22,
        len: 0.35,
      });
    }
    for (let i = 0; i < MAX_SHOCKWAVES; i++) {
      this.shockwaves.push({ active: false, x: 0, y: 0, age: 0, life: SHOCKWAVE_LIFE, r: 1, g: 1, b: 1 });
    }
    for (let i = 0; i < MAX_BLIGHT_CLONES; i++) {
      this.blightClones.push({
        active: false,
        index: i,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        aimX: 0,
        aimY: 1,
        state: 'stalk',
        stateTimer: 0,
        attackCooldown: 1.6,
        attackKind: 'lunge',
        orbitAngle: 0,
        orbitRadius: 6.4,
        orbitDir: 1,
        arenaX: 0,
        arenaZ: 0,
        arenaRadius: 17.5,
        moveSpeed: 5.4,
        telegraphDuration: 0.55,
        attackDuration: 0.22,
        attackHitRadius: 2.05,
        damage: 17,
        boltDamage: 14,
        hasHitPlayer: false,
        lastHitSwingId: -1,
        lifeTimer: 0,
        shimmerPhase: i * 2.1,
      });
    }
    this.bossCtxScratch = {
      playerX: 0,
      playerZ: 0,
      playerAimX: 0,
      playerAimZ: 1,
      foundRoninShrine: false,
      hazardPool: engine.hazardPool,
      onOpeningLine: (speaker, line) => {
        this.engine.showBossDialogue(speaker, line);
      },
      onStandoffLine: (speaker, line) => {
        this.engine.showBossDialogue(speaker, line, 0);
      },
      onStandoffEnd: () => {
        this.engine.hideBossDialogue();
      },
      onStandoffReadyBeat: (bx, bz) => {
        this.spawnShockwave(bx, bz, 0.96, 0.90, 0.68);
        this.engine.playClang();
      },
      onStandoffCombatStart: (boss) => {
        if (boss.assetId === 'the_ronin') {
          boss.roninPhase = 1;
          boss.roninGlow = 0.35;
          this.engine.showToast('The Ronin accepts your challenge.');
        }
      },
      onPhaseShiftPulse: (bx, bz, speaker, line) => {
        this.spawnShockwave(bx, bz, 1.0, 0.72, 0.35);
        const dx = this.engine.playerPos.x - bx;
        const dy = this.engine.playerPos.y - bz;
        const d = Math.hypot(dx, dy);
        if (d > 0.01 && d < 4.5) {
          this.engine.applyPlayerKnockback((dx / d) * 18, (dy / d) * 18);
        }
        this.engine.triggerShake(0.28);
        this.engine.showBossDialogue(speaker, line);
      },
      onStaggerTriggered: (bx, bz) => {
        this.spawnShockwave(bx, bz, 0.82, 0.94, 1.0);
        this.engine.triggerHitstop(0.095);
        this.engine.triggerShake(0.24, 0.22);
        this.engine.playClang();
      },
      onCloneVanishPuff: (bx, bz) => {
        this.spawnShockwave(bx, bz, 0.56, 0.72, 0.62);
      },
      onShadowStepVanish: (bx, bz) => {
        // Brief crimson-white slash afterimage burst as The Ronin dissolves.
        this.spawnShockwave(bx, bz, 1.0, 0.34, 0.30);
        this.spawnHitSparks(bx, bz, 1.15, 0, 1, 8);
      },
      onShadowStepTeleport: (boss, tx, tz) => {
        boss.x = tx;
        boss.y = tz;
        const arch = AssetRegistry.getEnemyArchetype(boss.assetId);
        this.engine.collision.resolve(boss, arch.radius);
        // Arrival crimson-cyan slash flash behind the player.
        this.spawnShockwave(boss.x, boss.y, 0.55, 0.92, 1.0);
        this.spawnHitSparks(boss.x, boss.y, 1.15, this.engine.playerPos.x - boss.x, this.engine.playerPos.y - boss.y, 7);
      },
      onRoninBackstabChime: (bx, bz) => {
        this.spawnClashSpark(bx, bz, this.engine.playerPos.x, this.engine.playerPos.y);
        this.engine.playClang();
      },
      onSpawnBlightClones: (boss, cloneCount, px, pz, arenaX, arenaZ, arenaRadius, phaseIndex, baseAngle) => {
        this.spawnBlightCloneRing(boss, cloneCount, px, pz, arenaX, arenaZ, arenaRadius, phaseIndex, baseAngle);
      },
      onShatterBlightClones: (spawnPools) => {
        this.shatterAllBlightClones(spawnPools);
      },
      hasActiveBlightClones: () => this.hasActiveBlightClones(),
      onPlantSunBanner: (bx, bz, beamCount, arenaRadius, maxHits, angularSpeed, damage, colorHex) => {
        this.plantSunBanner(bx, bz, beamCount, arenaRadius, maxHits, angularSpeed, damage, colorHex);
      },
      onUpdateSunBannerBeams: (beamCount, arenaRadius, angularSpeed, damage, colorHex) => {
        this.updateSunBannerBeams(beamCount, arenaRadius, angularSpeed, damage, colorHex);
      },
      onShatterSunBanner: (dealBossPosture) => {
        this.shatterSunBanner(dealBossPosture);
      },
      isSunBannerActive: () => this.sunBanner.active,
      onSkyJoustPass: (bx, bz) => {
        this.spawnShockwave(bx, bz, 1.0, 0.85, 0.42);
      },
    };
  }

  public getEnemyRadius(assetId: string): number {
    return AssetRegistry.getEnemyArchetype(assetId).radius;
  }

  public findEnemyById(id: string): Enemy | null {
    for (let i = 0; i < this.enemies.length; i++) {
      if (this.enemies[i].id === id) return this.enemies[i];
    }
    return null;
  }

  /** Called by HazardPool when a deflected cyan bolt or player Ember Lance impacts an enemy/boss. */
  public onDeflectedHazardHit(
    enemyId: string,
    damage: number,
    postureDamage: number,
    hitDirX: number,
    hitDirZ: number,
    isEmberLance = false,
  ): void {
    const enemy = this.findEnemyById(enemyId);
    if (!enemy || enemy.hp <= 0) return;
    if (enemy.roninInvuln !== undefined && enemy.roninInvuln > 0) return;

    // Preserve The Ronin's pre-fight standoff draw counter & interrupt other bosses' standoff cleanly.
    if (enemy.assetId === 'the_ronin' && (enemy.roninPhase === 0 || enemy.bossController?.isInStandoff)) {
      this.engine.hideBossDialogue();
      this.roninDrawCounter(enemy, this.engine.playerPos.x, this.engine.playerPos.y);
      return;
    }
    if (enemy.bossController?.isInStandoff) {
      this.bossCtxScratch.playerX = this.engine.playerPos.x;
      this.bossCtxScratch.playerZ = this.engine.playerPos.y;
      this.bossCtxScratch.foundRoninShrine = this.engine.hasFoundRoninShrine();
      enemy.bossController.interruptStandoffToCombat(enemy, this.bossCtxScratch);
    }

    const dmgMult = enemy.bossController ? enemy.bossController.getIncomingDamageMultiplier() : 1.0;
    if (dmgMult <= 0) return;

    // Catching a blinking ash_caster mid-vanish punishes cleanly with bonus damage & full cast/blink cancel.
    const caughtBlinkingMage =
      isEmberLance && enemy.assetId === 'ash_caster' && enemy.state === 'blink_out';
    const finalDamage = Math.round(damage * dmgMult * (caughtBlinkingMage ? 1.25 : 1.0));

    enemy.hp -= finalDamage;
    enemy.hitFlashTimer = ENEMY_HIT_FLASH_DURATION;
    enemy.hitFlinchTimer = ENEMY_HIT_FLINCH_DURATION;
    enemy.hitFlinchDir = enemy.hitFlinchDir >= 0 ? -1 : 1;
    const kb = isEmberLance ? ENEMY_KNOCKBACK * 0.68 : ENEMY_KNOCKBACK;
    enemy.kbx += hitDirX * kb;
    enemy.kby += hitDirZ * kb;

    // Hitting the real Blind Gardener shatters active clones cleanly without spawning Blight Pools.
    if (enemy.bossController?.def.id === 'blind_gardener' && this.hasActiveBlightClones()) {
      this.shatterAllBlightClones(false);
    }

    if (enemy.hp > 0) {
      if (enemy.bossController) {
        this.bossCtxScratch.playerX = this.engine.playerPos.x;
        this.bossCtxScratch.playerZ = this.engine.playerPos.y;
        this.bossCtxScratch.foundRoninShrine = this.engine.hasFoundRoninShrine();
        enemy.bossController.addPostureDamage(
          postureDamage,
          enemy,
          enemy.x - hitDirX,
          enemy.y - hitDirZ,
          this.bossCtxScratch,
        );
      } else if (enemy.assetId === 'the_ronin') {
        enemy.staggerTimer = Math.max(enemy.staggerTimer, isEmberLance ? 0.25 : 0.45);
        enemy.vx = 0;
        enemy.vy = 0;
      } else if (enemy.assetId === 'ash_caster') {
        // Ember Lance cleanly punishes & interrupts blinking or casting Ash Casters.
        enemy.staggerTimer = Math.max(
          enemy.staggerTimer,
          caughtBlinkingMage ? 0.95 : isEmberLance ? 0.55 : 1.2,
        );
        enemy.state = 'idle';
        enemy.vx = 0;
        enemy.vy = 0;
      } else {
        // Deflected bolts & Ember Lances stagger regular mobs & interrupt casts.
        enemy.staggerTimer = Math.max(enemy.staggerTimer, isEmberLance ? 0.35 : 1.2);
        enemy.state = 'idle';
        enemy.vx = 0;
        enemy.vy = 0;
      }
    }

    if (isEmberLance) {
      this.spawnHitSparks(enemy.x, enemy.y, 1.05, hitDirX, hitDirZ, 6);
      this.engine.onMeleeHit(hitDirX, hitDirZ, enemy.hp <= 0, false);
    } else {
      this.spawnClashSpark(enemy.x, enemy.y, enemy.x - hitDirX * 0.4, enemy.y - hitDirZ * 0.4);
      this.engine.onMeleeHit(hitDirX, hitDirZ, true, false);
    }
  }

  /**
   * Check friendly projectiles (Ember Lance / deflected bolts) against Boss 2 Blight Clones
   * (1-hit shatter) and Boss 4/5 Sun-Banners (damages & shatters cleanly). Zero allocations.
   */
  public checkFriendlyHazardSpecialHits(
    px: number,
    pz: number,
    radius: number,
    _damage: number,
    hitDirX: number,
    hitDirZ: number,
    _isEmberLance: boolean,
  ): boolean {
    // 1. Boss 2 (Blind Gardener) Blight Clones: shatter in 1 hit!
    for (let i = 0; i < MAX_BLIGHT_CLONES; i++) {
      const clone = this.blightClones[i];
      if (!clone.active) continue;
      const dx = clone.x - px;
      const dz = clone.y - pz;
      const hitR = 0.92 + radius + 0.16;
      if (dx * dx + dz * dz <= hitR * hitR) {
        clone.active = false;
        this.spawnHitSparks(clone.x, clone.y, 1.0, hitDirX, hitDirZ, 6);
        this.spawnShockwave(clone.x, clone.y, 0.42, 0.88, 0.72);
        this.engine.hazardPool.spawnBlightPool(
          clone.x,
          clone.y,
          BLIGHT_POOL_RADIUS,
          BLIGHT_POOL_DURATION,
        );
        this.engine.triggerCameraPunch(hitDirX, hitDirZ, 0.14);
        this.engine.triggerShake(0.10, 0.10);
        return true;
      }
    }

    // 2. Boss 4/5 Destructible Sun-Banner / Crown-Banner: damages cleanly from range!
    if (this.sunBanner.active) {
      const dx = this.sunBanner.x - px;
      const dz = this.sunBanner.y - pz;
      const hitR = SUN_BANNER_HIT_RADIUS + radius + 0.14;
      if (dx * dx + dz * dz <= hitR * hitR) {
        this.sunBanner.hp -= 1;
        this.sunBanner.hitFlashTimer = ENEMY_HIT_FLASH_DURATION;
        this.spawnHitSparks(this.sunBanner.x, this.sunBanner.y, 1.25, hitDirX, hitDirZ, 6);
        this.engine.playClang();
        this.engine.onMeleeHit(hitDirX, hitDirZ, this.sunBanner.hp <= 0, false);
        if (this.sunBanner.hp <= 0) {
          this.shatterSunBanner(true);
        }
        return true;
      }
    }

    // 3. Outdoor run-up puzzles (Moon-Lanterns / Blight Totems) & Wing B dungeon rune pillars.
    if (this.engine.checkPuzzleFriendlyProjectileHit(px, pz, radius, hitDirX, hitDirZ)) {
      return true;
    }

    return false;
  }

  getEnemies(): readonly Enemy[] {
    return this.enemies;
  }

  getProjectiles(): readonly EnemyProjectile[] {
    return this.projectiles;
  }

  getFriendlyProjectiles(): readonly FriendlyProjectile[] {
    return this.friendly;
  }

  /** Pre-allocated parry clash ring pool, rendered by EnemyLayer. */
  getClashes(): readonly ClashSpark[] {
    return this.clashes;
  }

  /** Pre-allocated radial parry spark burst pool, rendered by EnemyLayer. */
  getParrySparks(): readonly ParrySpark[] {
    return this.parrySparks;
  }

  /** Pre-allocated shockwave ring pool (Gale pushback + phase transition). */
  getShockwaves(): readonly Shockwave[] {
    return this.shockwaves;
  }

  /** Pre-allocated Blind Gardener Blight Clone pool (max 3 active, zero allocations). */
  getBlightClones(): readonly BlightClone[] {
    return this.blightClones;
  }

  /** Pre-allocated Spire Vanguard Phase 2 destructible Sun-Banner state. */
  getSunBanner(): Readonly<SunBannerState> {
    return this.sunBanner;
  }

  public hasActiveBlightClones(): boolean {
    for (let i = 0; i < MAX_BLIGHT_CLONES; i++) {
      if (this.blightClones[i].active) return true;
    }
    return false;
  }

  /** Immediately clear any active Boss 2 Blight Clones and Boss 4 Sun-Banner / rotating beams. */
  public clearBossSummons(): void {
    for (let i = 0; i < MAX_BLIGHT_CLONES; i++) {
      this.blightClones[i].active = false;
    }
    this.sunBanner.active = false;
    this.sunBanner.hp = 0;
    this.sunBanner.hitFlashTimer = 0;
    this.engine.hazardPool.clearRotatingBeams();
  }

  /** Trigger explosive electric-cyan clash burst + instant 1.6s Stagger on Ronin QTE success. */
  public resolveRoninQteSuccess(boss: Enemy, px: number, py: number): void {
    this.spawnClashSpark(px, py, boss.x, boss.y);
    this.spawnShockwave((px + boss.x) * 0.5, (py + boss.y) * 0.5, 0.49, 0.95, 1.0);
    if (boss.bossController) {
      this.bossCtxScratch.playerX = px;
      this.bossCtxScratch.playerZ = py;
      this.bossCtxScratch.playerAimX = this.engine.playerAimX;
      this.bossCtxScratch.playerAimZ = this.engine.playerAimY;
      this.bossCtxScratch.foundRoninShrine = this.engine.hasFoundRoninShrine();
      boss.bossController.resolveQteClashSuccess(boss, px, py, this.bossCtxScratch);
    }
  }

  /** Ronin wins the QTE lock: crimson clash burst + settle cleanly into brief recovery. */
  public resolveRoninQteFailure(boss: Enemy, px: number, py: number): void {
    this.spawnClashSpark(px, py, boss.x, boss.y);
    this.spawnShockwave(boss.x, boss.y, 1.0, 0.24, 0.19);
    boss.bossController?.resolveQteClashFailure(boss);
  }

  /** Cleanly exit QTE lock on pause/death/level-reload. */
  public cancelRoninQte(boss: Enemy): void {
    boss.bossController?.cancelQteClash(boss);
  }

  /** Spawn crisp blade-lock sparks between player and Ronin during QTE beats. */
  public spawnRoninQteClashSparks(boss: Enemy, px: number, py: number): void {
    this.spawnClashSpark(px, py, boss.x, boss.y);
  }

  /** True when the current level's boss is alive and engaged/aggroed in combat (used for per-boss death tracking). */
  public isBossAggroed(): boolean {
    const boss = this.getBoss();
    if (!boss || boss.hp <= 0) return false;
    if (boss.bossController) {
      const st = boss.bossController.currentState;
      return st !== 'standoff' && st !== 'idle';
    }
    if (boss.assetId === 'the_ronin') {
      return (boss.roninPhase ?? 0) > 0;
    }
    return boss.state !== 'idle';
  }

  /**
   * Cleanly reset the active level's boss back to its center-arena `'standoff'` state at full HP
   * for instant Ember Brazier boss-door respawns (zero level rebuild, keeps claimed boons intact).
   */
  public resetBossToStandoff(arenaX: number, arenaZ: number): void {
    this.clearBossSummons();
    this.projectiles.length = 0;
    this.friendly.length = 0;
    for (let i = 0; i < this.shockwaves.length; i++) {
      this.shockwaves[i].active = false;
    }
    const boss = this.getBoss();
    if (!boss) return;
    boss.x = arenaX;
    boss.y = arenaZ;
    boss.vx = 0;
    boss.vy = 0;
    boss.kbx = 0;
    boss.kby = 0;
    boss.hp = boss.maxHp;
    boss.state = 'idle';
    boss.stateTimer = 0;
    boss.staggerTimer = 0;
    boss.stunTimer = 0;
    boss.hitFlashTimer = 0;
    boss.hitFlinchTimer = 0;
    boss.attackHitRadius = 0;
    boss.lastHitSwingId = -1;
    boss.comboStep = 0;
    boss.roninHits = 0;
    boss.roninHitsTimer = 0;
    boss.roninInvuln = 0;
    boss.roninBarrage = 0;
    boss.roninPunish = 0;
    if (boss.bossController) {
      boss.bossController.reset();
    } else if (boss.assetId === 'the_ronin') {
      boss.roninPhase = 0;
      boss.roninMove = undefined;
      boss.roninGlow = 0;
    }
  }

  /** The living Castle Warden / Ronin boss, or undefined when dead / absent. */
  getBoss(): Enemy | undefined {
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (e.group === 'boss' && e.hp > 0) return e;
    }
    return undefined;
  }

  /** Notify the active boss that the player drank a healing flask (enables reactive punishers). */
  public notifyPlayerFlask(): void {
    const boss = this.getBoss();
    if (!boss || !boss.bossController) return;
    if (boss.bossController.isInStandoff) return;
    boss.bossController.notifyPlayerFlask();
  }

  /** True while the level's boss is displaying its 2-line pre-fight standoff dialogue. */
  public isBossInStandoffDialogue(): boolean {
    const boss = this.getBoss();
    return boss?.bossController?.isInStandoffDialogue === true;
  }

  /** Advance the boss's 2-line pre-fight standoff dialogue (triggered by E or Space). */
  public advanceBossStandoffDialogue(): boolean {
    const boss = this.getBoss();
    if (!boss || !boss.bossController || !boss.bossController.isInStandoffDialogue) {
      return false;
    }
    this.bossCtxScratch.playerX = this.engine.playerPos.x;
    this.bossCtxScratch.playerZ = this.engine.playerPos.y;
    this.bossCtxScratch.foundRoninShrine = this.engine.hasFoundRoninShrine();
    return boss.bossController.advanceStandoffDialogue(boss, this.bossCtxScratch);
  }

  /** True while any enemy in the given quest group is still alive. */
  hasAliveGroup(group: string): boolean {
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (e.group === group && e.hp > 0) return true;
    }
    return false;
  }

  /** (Re)build the live enemy list from placed `enemy` entities (level load / editor). */
  spawnFromEntities(entities: PlacedEntity[]): void {
    this.clear();
    this.spawns = [];
    for (const e of entities) {
      if (e.kind !== 'enemy') continue;
      const spec = {
        assetId: e.assetId,
        x: e.x,
        y: e.y,
        group: e.group,
        bossId: e.bossId,
        bossArenaX: e.bossArenaX,
        bossArenaZ: e.bossArenaZ,
        bossArenaRadius: e.bossArenaRadius,
        bossName: e.bossName,
        bossSubtitle: e.bossSubtitle,
        bossMaxHp: e.bossMaxHp,
        bossScale: e.bossScale,
        bossTint: e.bossTint,
        bossEmissive: e.bossEmissive,
        bossDamage: e.bossDamage,
        bossSpeed: e.bossSpeed,
      };
      this.spawns.push(spec);
      this.spawn(spec);
    }
  }

  clear(): void {
    this.enemies.length = 0;
    this.projectiles.length = 0;
    this.friendly.length = 0;
    for (let i = 0; i < this.clashes.length; i++) this.clashes[i].active = false;
    for (let i = 0; i < this.parrySparks.length; i++) this.parrySparks[i].active = false;
    for (let i = 0; i < this.shockwaves.length; i++) this.shockwaves[i].active = false;
    this.clearBossSummons();
    this.roninPhase2Pending = false;
  }

  /** Spawn a golden-white (or tinted) expanding shockwave ring from the pre-allocated pool. */
  public spawnShockwave(x: number, y: number, r = 1, g = 0.92, b = 0.6): void {
    let slot = this.shockwaves[0];
    let oldestAge = -1;
    for (let i = 0; i < this.shockwaves.length; i++) {
      const s = this.shockwaves[i];
      if (!s.active) {
        slot = s;
        break;
      }
      if (s.age > oldestAge) {
        oldestAge = s.age;
        slot = s;
      }
    }
    slot.active = true;
    slot.x = x;
    slot.y = y;
    slot.age = 0;
    slot.life = SHOCKWAVE_LIFE;
    slot.r = r;
    slot.g = g;
    slot.b = b;
  }

  /** Respawn every enemy at its original position with full health (player respawn). */
  reset(): void {
    this.clear();
    for (const s of this.spawns) this.spawn(s);
  }

  /** Tick only transient impact effects (parry sparks, clash rings, shockwaves) during hit-stop. */
  public updateEffectsOnly(dt: number): void {
    this.updateClashes(dt);
    this.updateParrySparks(dt);
    this.updateShockwaves(dt);
  }

  update(dt: number): void {
    const px = this.engine.playerPos.x;
    const py = this.engine.playerPos.y;

    this.updateEnemies(dt, px, py);
    this.updateBlightClones(dt, px, py);
    this.updateSunBanner(dt);
    this.resolveSwordHits(px, py);
    this.updateProjectiles(dt, px, py);
    this.updateFriendlyProjectiles(dt);
    this.updateEffectsOnly(dt);

    this.compactDeadEnemies();
  }

  /** Compact any enemies whose HP reached <= 0 in-place (zero heap allocations). */
  public compactDeadEnemies(): void {
    let write = 0;
    for (let i = 0; i < this.enemies.length; i++) {
      if (this.enemies[i].hp > 0) {
        if (write !== i) this.enemies[write] = this.enemies[i];
        write++;
      }
    }
    this.enemies.length = write;
  }

  // --- Spawning --------------------------------------------------------------

  private spawn(spec: {
    assetId: string;
    x: number;
    y: number;
    group?: string;
    bossId?: string;
    bossArenaX?: number;
    bossArenaZ?: number;
    bossArenaRadius?: number;
    bossName?: string;
    bossSubtitle?: string;
    bossMaxHp?: number;
    bossScale?: number;
    bossTint?: number;
    bossEmissive?: number;
    bossDamage?: number;
    bossSpeed?: number;
  }): Enemy {
    const { assetId, x, y, group } = spec;
    const archetype = AssetRegistry.getEnemyArchetype(assetId);
    const bossDef = spec.bossId ? BOSS_ROSTER[spec.bossId] : undefined;
    const maxHp = spec.bossMaxHp ?? bossDef?.maxHp ?? archetype.maxHp;
    this.idCounter += 1;

    let bossController: BossController | undefined;
    if (bossDef) {
      bossController = new BossController(bossDef, (this.idCounter * 2654435761) >>> 0);
      bossController.setArenaBounds(
        spec.bossArenaX ?? x,
        spec.bossArenaZ ?? y,
        spec.bossArenaRadius ?? 16.0,
      );
    }

    this.enemies.push({
      id: `enemy_${this.idCounter}`,
      assetId,
      x,
      y,
      vx: 0,
      vy: 0,
      kbx: 0,
      kby: 0,
      hp: maxHp,
      maxHp,
      state: 'idle',
      stateTimer: 0,
      hitFlashTimer: 0,
      hitFlinchTimer: 0,
      hitFlinchDir: 1,
      stunTimer: 0,
      staggerTimer: 0,
      lastHitSwingId: -1,
      attackVariant: 0,
      attackHitRadius: archetype.radius,
      strikeRange: this.meleeStrikeRange(assetId),
      comboStep: 0,
      castCount: 0,
      teleportCooldown: 0,
      telegraphDuration: archetype.telegraphTime,
      attackDuration: LUNGE_DURATION,
      bossController,
      group,
      roninPhase: assetId === 'the_ronin' ? 0 : undefined,
      roninMove: undefined,
      roninComboStep: 0,
      roninInvuln: 0,
      roninGlow: 0,
      roninHits: 0,
      roninHitsTimer: 0,
      roninBarrage: 0,
      roninPunish: 0,
      displayName: spec.bossName ?? bossDef?.barTitle,
      displaySubtitle: spec.bossSubtitle,
      scaleOverride: spec.bossScale ?? bossDef?.scale,
      tintHex: spec.bossTint,
      emissiveHex: spec.bossEmissive,
      damageOverride: spec.bossDamage,
      speedOverride: spec.bossSpeed ?? bossDef?.baseSpeed,
    });
    return this.enemies[this.enemies.length - 1];
  }

  /** Readiness distance for the melee "joust" coil, per archetype. */
  private meleeStrikeRange(assetId: string): number {
    switch (assetId) {
      case 'hollow_husk':
        return 2.85;
      case 'blight_stalker':
        return 3.1;
      case 'colonnade_lancer':
        return 3.6;
      case 'castle_warden':
        return 3.4;
      case 'the_ronin':
        return 3.4;
      case 'blight_sentinel':
        return 3.0;
      default:
        return 2.8;
    }
  }

  private spawnProjectile(x: number, y: number, targetX: number, targetY: number, damage: number): void {
    const dx = targetX - x;
    const dy = targetY - y;
    const d = Math.hypot(dx, dy) || 1;
    this.projectiles.push({
      x,
      y,
      vx: (dx / d) * PROJECTILE_SPEED,
      vy: (dy / d) * PROJECTILE_SPEED,
      life: PROJECTILE_LIFE,
      maxLife: PROJECTILE_LIFE,
      damage,
      radius: PROJECTILE_RADIUS,
    });
  }

  // --- AI --------------------------------------------------------------------

  private updateEnemies(dt: number, px: number, py: number): void {
    const friction = Math.exp(-5 * dt);
    const kbDecay = Math.exp(-KNOCKBACK_FRICTION * dt);
    for (const enemy of this.enemies) {
      const archetype = AssetRegistry.getEnemyArchetype(enemy.assetId);
      if (enemy.hitFlashTimer > 0) enemy.hitFlashTimer = Math.max(0, enemy.hitFlashTimer - dt);
      if (enemy.hitFlinchTimer > 0) enemy.hitFlinchTimer = Math.max(0, enemy.hitFlinchTimer - dt);

      const dx = px - enemy.x;
      const dy = py - enemy.y;
      const rawDist = Math.hypot(dx, dy);
      const dist = Number.isFinite(rawDist) ? rawDist : 0;
      const nx = rawDist > 0.0001 ? dx / rawDist : 0;
      const ny = rawDist > 0.0001 ? dy / rawDist : 1;

      if (enemy.bossController) {
        if (enemy.assetId === 'the_ronin' && (enemy.roninHitsTimer ?? 0) > 0) {
          enemy.roninHitsTimer = Math.max(0, (enemy.roninHitsTimer ?? 0) - dt);
          if (enemy.roninHitsTimer === 0) enemy.roninHits = 0;
        }
        this.bossCtxScratch.playerX = px;
        this.bossCtxScratch.playerZ = py;
        this.bossCtxScratch.playerAimX = this.engine.playerAimX;
        this.bossCtxScratch.playerAimZ = this.engine.playerAimY;
        this.bossCtxScratch.foundRoninShrine = this.engine.hasFoundRoninShrine();
        const baseSpeed = enemy.speedOverride ?? enemy.bossController.def.baseSpeed;
        const aggro = enemy.bossController.def.aggroRange;
        enemy.bossController.update(dt, enemy, baseSpeed, aggro, this.bossCtxScratch);
        if (enemy.assetId === 'the_ronin') {
          if (enemy.bossController.isInStandoff) {
            enemy.roninPhase = 0;
            enemy.roninGlow = 0;
          } else {
            enemy.roninPhase = enemy.bossController.currentPhaseIndex + 1;
            enemy.roninGlow = enemy.bossController.currentPhaseIndex >= 1 ? 1.0 : 0.35;
          }
          if (enemy.bossController.isStaggered) {
            enemy.roninHits = 0;
            enemy.roninHitsTimer = 0;
          }
        }
      } else if (enemy.staggerTimer > 0) {
        // Staggered: freeze AI and momentum (backward knockback still decays).
        enemy.staggerTimer = Math.max(0, enemy.staggerTimer - dt);
        // Finishing a stagger/pause cycle resets the Ronin's anti-spam counter.
        if (enemy.assetId === 'the_ronin' && enemy.staggerTimer === 0) {
          enemy.roninHits = 0;
          enemy.roninHitsTimer = 0;
        }
        enemy.vx = 0;
        enemy.vy = 0;
      } else if (enemy.stunTimer > 0) {
        // Stunned: freeze AI and momentum, then count down.
        enemy.stunTimer = Math.max(0, enemy.stunTimer - dt);
        enemy.vx = 0;
        enemy.vy = 0;
      } else if (enemy.assetId === 'the_ronin') {
        this.updateRoninEnemy(enemy, archetype, dt, dist, nx, ny, px, py);
      } else if (enemy.assetId === 'ash_caster') {
        this.updateAshCasterEnemy(enemy, archetype, dt, dist, nx, ny, px, py);
      } else if (archetype.kind === 'melee') {
        this.updateMeleeEnemy(enemy, archetype, dt, dist, nx, ny);
      } else {
        this.updateRangedEnemy(enemy, archetype, dt, dist, nx, ny, px, py);
      }

      // Move and settle against trees / buildings / boulders directly in-place (zero allocation).
      // Skip velocity integration & ground wall collision while Sky-Joust / Sun-Clock leap controls position directly.
      if (!enemy.bossController?.controlsPositionDirectly) {
        const prevX = enemy.x;
        const prevY = enemy.y;
        enemy.x += (enemy.vx + enemy.kbx) * dt;
        enemy.y += (enemy.vy + enemy.kby) * dt;

        // No dash-through phasing for The Ronin's melee lunges/dash-cuts: clamp cleanly at melee spacing (>= 1.65u).
        if (enemy.bossController?.shouldPreventPassThrough) {
          const minSpacing = 1.65;
          const relX = enemy.x - px;
          const relY = enemy.y - py;
          const postDist = Math.hypot(relX, relY);
          const stepX = enemy.x - prevX;
          const stepY = enemy.y - prevY;
          const prevToPlayerX = px - prevX;
          const prevToPlayerY = py - prevY;
          const prevDist = Math.hypot(prevToPlayerX, prevToPlayerY);
          const crossedPast =
            prevDist > 0.001 &&
            stepX * prevToPlayerX + stepY * prevToPlayerY > 0 &&
            (px - enemy.x) * prevToPlayerX + (py - enemy.y) * prevToPlayerY < 0;

          if (postDist < minSpacing || crossedPast) {
            let awayX: number;
            let awayY: number;
            if (prevDist > 0.001) {
              awayX = (prevX - px) / prevDist;
              awayY = (prevY - py) / prevDist;
            } else if (postDist > 0.001) {
              awayX = relX / postDist;
              awayY = relY / postDist;
            } else {
              awayX = 0;
              awayY = 1;
            }
            enemy.x = px + awayX * minSpacing;
            enemy.y = py + awayY * minSpacing;
            // Zero out any remaining velocity component driving inward toward the player.
            const inwardVel = enemy.vx * -awayX + enemy.vy * -awayY;
            if (inwardVel > 0) {
              enemy.vx += awayX * inwardVel;
              enemy.vy += awayY * inwardVel;
            }
          }
        }

        this.engine.collision.resolve(enemy, archetype.radius);

        // Friction so lunge / chase velocities ease out instead of sliding forever.
        enemy.vx *= friction;
        enemy.vy *= friction;

        // High-friction exponential knockback decay: crisp directional shove, clean stop.
        enemy.kbx *= kbDecay;
        enemy.kby *= kbDecay;
        if (Math.abs(enemy.kbx) < 0.01 && Math.abs(enemy.kby) < 0.01) {
          enemy.kbx = 0;
          enemy.kby = 0;
        }
      }

      // Melee contact: only an active lunge bites (boss melee fires strictly at swing zenith 0.35..0.65).
      const bossHitSpent = enemy.bossController ? enemy.bossController.isMoveHitConsumed : false;
      if (
        archetype.kind === 'melee' &&
        enemy.state === 'attack' &&
        enemy.attackHitRadius > 0.05 &&
        !bossHitSpent &&
        enemy.stunTimer <= 0 &&
        enemy.staggerTimer <= 0
      ) {
        const d = Math.hypot(px - enemy.x, py - enemy.y);
        if (d < enemy.attackHitRadius + PLAYER_RADIUS) {
          const moveParryable = enemy.bossController
            ? enemy.bossController.isCurrentMoveParryable
            : true;
          const parryAccepted = enemy.bossController
            ? this.engine.isParryActive(true)
            : this.engine.isParryActive(false);
          if (moveParryable && parryAccepted) {
            this.engine.onParrySuccess();
            const rdx = px - enemy.x;
            const rdy = py - enemy.y;
            const rd = Math.hypot(rdx, rdy);
            const rnx = rd > 0.0001 ? rdx / rd : 0;
            const rny = rd > 0.0001 ? rdy / rd : 1;
            // Ronin steel clash drives the player cleanly back ~4.6 units across the clearing.
            const parryPush = enemy.bossController?.def.id === 'ronin' ? 30.0 : 0;
            this.engine.onMeleeParry(rnx, rny, parryPush);
            this.spawnClashSpark(px, py, enemy.x, enemy.y);
            if (enemy.bossController) {
              this.bossCtxScratch.playerX = px;
              this.bossCtxScratch.playerZ = py;
              this.bossCtxScratch.foundRoninShrine = this.engine.hasFoundRoninShrine();
              const hadClones =
                enemy.bossController.def.id === 'blind_gardener' && this.hasActiveBlightClones();
              const parryPosture = enemy.bossController.meleeParryPostureDamage;
              const broke = enemy.bossController.onMeleeAttackParried(
                parryPosture,
                enemy,
                px,
                py,
                this.bossCtxScratch,
              );
              if (hadClones) {
                // High-reward Boss 2 counterplay: parrying the real Gardener shatters ALL clones (no pools) + opens punish window!
                this.shatterAllBlightClones(false);
                if (!broke) {
                  enemy.bossController.openPunishWindow(enemy, 1.15);
                }
              }
            } else {
              enemy.comboStep = 0;
              this.staggerEnemy(
                enemy,
                enemy.assetId === 'castle_warden'
                  ? BOSS_STAGGER_DURATION
                  : enemy.assetId === 'the_ronin'
                    ? RONIN_STAGGER_DURATION
                    : PARRY_STAGGER_DURATION,
                px,
                py,
              );
            }
          } else if (!enemy.bossController || enemy.bossController.isMeleeZenithDamageWindow) {
            const shove = enemy.bossController?.activeMoveShoveImpulse ?? 0;
            const moveDmg = enemy.bossController?.currentMove?.damage;
            if (shove > 0 && (moveDmg ?? 0) <= 0) {
              // Non-damaging close-range shove (e.g. Ronin Pommel Shove -> Riposte).
              enemy.bossController?.consumeActiveMeleeHit();
              if (!this.engine.stats.isDodgeInvulnerable) {
                const sdx = px - enemy.x;
                const sdy = py - enemy.y;
                const sd = Math.hypot(sdx, sdy);
                const snx = sd > 0.0001 ? sdx / sd : 0;
                const sny = sd > 0.0001 ? sdy / sd : 1;
                this.engine.applyPlayerPushback(snx * shove, sny * shove);
                this.engine.triggerShake(0.14, 0.14);
                this.spawnClashSpark(px, py, enemy.x, enemy.y);
              }
            } else {
              enemy.bossController?.consumeActiveMeleeHit();
              this.hitPlayer(enemy, archetype);
            }
          }
        }
      }
    }
  }

  // --- Boss 2 (Blind Gardener) Pre-Allocated Blight Clone Pool (Zero Allocations) ---

  private spawnBlightCloneRing(
    boss: Enemy,
    cloneCount: number,
    px: number,
    pz: number,
    arenaX: number,
    arenaZ: number,
    arenaRadius: number,
    phaseIndex: number,
    baseAngle: number,
  ): void {
    const clampedClones = Math.max(1, Math.min(MAX_BLIGHT_CLONES, cloneCount | 0));
    const totalSlots = clampedClones + 1;
    const realSlot = Math.floor(this.nextSparkRand() * totalSlots) % totalSlots;
    const safeArenaR = Math.max(5.5, arenaRadius - 1.6);
    const step = (Math.PI * 2) / totalSlots;
    let cloneCursor = 0;

    for (let i = 0; i < MAX_BLIGHT_CLONES; i++) {
      this.blightClones[i].active = false;
    }

    for (let s = 0; s < totalSlots; s++) {
      const ang = baseAngle + s * step + (this.nextSparkRand() - 0.5) * 0.24;
      const ringDist = 7.4 + this.nextSparkRand() * 1.4; // 7.4 - 8.8 units around the player
      let tx = px + Math.cos(ang) * ringDist;
      let tz = pz + Math.sin(ang) * ringDist;

      // Clamp cleanly inside boss arena bounds.
      const ox = tx - arenaX;
      const oz = tz - arenaZ;
      const od = Math.hypot(ox, oz);
      if (od > safeArenaR && od > 0.0001) {
        const scale = safeArenaR / od;
        tx = arenaX + ox * scale;
        tz = arenaZ + oz * scale;
      }

      if (s === realSlot) {
        boss.x = tx;
        boss.y = tz;
        boss.vx = 0;
        boss.vy = 0;
        boss.kbx = 0;
        boss.kby = 0;
        this.engine.collision.resolve(boss, 0.92);
        this.spawnShockwave(boss.x, boss.y, 0.36, 0.95, 0.62);
      } else if (cloneCursor < MAX_BLIGHT_CLONES) {
        const clone = this.blightClones[cloneCursor];
        const slotIdx = cloneCursor;
        cloneCursor += 1;
        clone.active = true;
        clone.x = tx;
        clone.y = tz;
        clone.vx = 0;
        clone.vy = 0;
        const toPx = px - tx;
        const toPz = pz - tz;
        const toPLen = Math.hypot(toPx, toPz) || 1;
        clone.aimX = toPx / toPLen;
        clone.aimY = toPz / toPLen;
        clone.state = 'stalk';
        clone.stateTimer = 0;
        // Stagger initial attack cooldown per clone index so they flank & pressure without firing on the exact same frame.
        clone.attackCooldown = 0.72 + slotIdx * 0.58 + this.nextSparkRand() * 0.14;
        clone.attackKind = slotIdx % 2 === 0 ? 'lunge' : 'bolt';
        clone.orbitAngle = Math.atan2(tz - pz, tx - px);
        clone.orbitRadius = 5.6 + (slotIdx % 3) * 0.9; // 5.6 - 7.4 units (within 5.5 - 7.5 flanking band)
        clone.orbitDir = phaseIndex >= 1 ? 1 : -1;
        clone.arenaX = arenaX;
        clone.arenaZ = arenaZ;
        clone.arenaRadius = arenaRadius;
        clone.moveSpeed = phaseIndex >= 1 ? 6.2 : 5.4;
        clone.telegraphDuration = 0.55;
        clone.attackDuration = 0.22;
        clone.attackHitRadius = 2.05;
        clone.damage = phaseIndex >= 1 ? 19 : 17;
        clone.boltDamage = phaseIndex >= 1 ? 16 : 14;
        clone.hasHitPlayer = false;
        clone.lastHitSwingId = -1;
        clone.lifeTimer = 11.0;
        clone.shimmerPhase = s * 1.9 + this.nextSparkRand() * Math.PI;
        this.engine.collision.resolve(clone, 0.85);
        this.spawnShockwave(clone.x, clone.y, 0.44, 0.50, 0.48);
      }
    }
  }

  /** Shatter all active Blight Clones (spawnPools = false when the real Gardener is hit/parried). */
  public shatterAllBlightClones(spawnPools: boolean): void {
    for (let i = 0; i < MAX_BLIGHT_CLONES; i++) {
      const c = this.blightClones[i];
      if (!c.active) continue;
      c.active = false;
      this.spawnShockwave(c.x, c.y, 0.52, 0.62, 0.58);
      this.spawnHitSparks(c.x, c.y, 1.0, c.aimX, c.aimY, 4);
      if (spawnPools) {
        this.engine.hazardPool.spawnBlightPool(c.x, c.y, BLIGHT_POOL_RADIUS, BLIGHT_POOL_DURATION);
      }
    }
  }

  /**
   * Advance pre-allocated Blight Clones with persistent 11.0s lifetime and active flanking AI
   * (`'stalk' | 'windup' | 'lunge' | 'recover'`, zero runtime allocations):
   * - Circle-flanks player at 5.5-7.5 units, spreading out radially to surround them.
   * - Every 1.6s-2.2s (staggered per clone index), executes a telegraphed Scissor-Lunge (0.55s windup)
   *   or fires a slow crimson blight bolt via HazardPool.
   */
  private updateBlightClones(dt: number, px: number, py: number): void {
    let friction = -1;
    for (let i = 0; i < MAX_BLIGHT_CLONES; i++) {
      const c = this.blightClones[i];
      if (!c.active) continue;
      if (friction < 0) friction = Math.exp(-5 * dt);

      c.lifeTimer -= dt;
      if (c.lifeTimer <= 0) {
        c.active = false;
        this.spawnShockwave(c.x, c.y, 0.45, 0.52, 0.48);
        continue;
      }

      const dx = px - c.x;
      const dy = py - c.y;
      const dist = Math.hypot(dx, dy);
      const nx = dist > 0.0001 ? dx / dist : c.aimX;
      const ny = dist > 0.0001 ? dy / dist : c.aimY;

      if (c.state === 'stalk') {
        // Actively circle-flank the player at 5.5-7.5 units, spreading radially from sibling clones.
        c.orbitAngle += c.orbitDir * 0.68 * dt;
        for (let j = 0; j < MAX_BLIGHT_CLONES; j++) {
          if (j === i) continue;
          const other = this.blightClones[j];
          if (!other.active) continue;
          let dAng = c.orbitAngle - other.orbitAngle;
          while (dAng > Math.PI) dAng -= Math.PI * 2;
          while (dAng < -Math.PI) dAng += Math.PI * 2;
          if (Math.abs(dAng) < 1.85) {
            const pushDir = dAng >= 0 ? 1 : -1;
            c.orbitAngle += pushDir * 1.45 * dt;
          }
        }

        let targetX = px + Math.cos(c.orbitAngle) * c.orbitRadius;
        let targetY = py + Math.sin(c.orbitAngle) * c.orbitRadius;
        const safeArenaR = Math.max(5.5, c.arenaRadius - 1.5);
        const aox = targetX - c.arenaX;
        const aoy = targetY - c.arenaZ;
        const aod = Math.hypot(aox, aoy);
        if (aod > safeArenaR && aod > 0.0001) {
          const s = safeArenaR / aod;
          targetX = c.arenaX + aox * s;
          targetY = c.arenaZ + aoy * s;
        }

        const tdx = targetX - c.x;
        const tdy = targetY - c.y;
        const tDist = Math.hypot(tdx, tdy);
        if (tDist > 0.25) {
          const spd = Math.min(c.moveSpeed, tDist * 4.0);
          c.vx = (tdx / tDist) * spd;
          c.vy = (tdy / tDist) * spd;
        } else {
          c.vx *= friction;
          c.vy *= friction;
        }
        c.aimX = nx;
        c.aimY = ny;

        c.attackCooldown -= dt;
        if (c.attackCooldown <= 0) {
          // Alternate/roll between telegraphed Scissor-Lunge (0.55s windup) and slow crimson blight bolt.
          const preferLunge = dist <= 8.8 && this.nextSparkRand() < 0.56;
          c.attackKind = preferLunge ? 'lunge' : 'bolt';
          c.state = 'windup';
          c.telegraphDuration = c.attackKind === 'lunge' ? 0.55 : 0.50;
          c.stateTimer = c.telegraphDuration;
          c.vx = 0;
          c.vy = 0;
        }
      } else if (c.state === 'windup') {
        c.stateTimer -= dt;
        c.vx = 0;
        c.vy = 0;
        c.aimX = nx;
        c.aimY = ny;
        if (c.stateTimer <= 0) {
          if (c.attackKind === 'lunge') {
            c.state = 'lunge';
            c.stateTimer = c.attackDuration;
            c.hasHitPlayer = false;
            c.vx = nx * 21.5;
            c.vy = ny * 21.5;
          } else {
            // Fire a slow crimson blight bolt via HazardPool (unparryable crimson orb).
            const boltSpeed = 6.8;
            this.engine.hazardPool.spawnProjectile(
              c.x + nx * 0.55,
              c.y + ny * 0.55,
              nx * boltSpeed,
              ny * boltSpeed,
              false,
              c.boltDamage,
              0.34,
              4.0,
              null,
              35,
              'orb',
            );
            c.state = 'recover';
            c.stateTimer = 0.42;
            c.vx = 0;
            c.vy = 0;
          }
        }
      } else if (c.state === 'lunge') {
        c.stateTimer -= dt;
        if (!c.hasHitPlayer && dist < c.attackHitRadius + PLAYER_RADIUS) {
          if (this.engine.isParryActive(true)) {
            // Parrying a clone's lunge shatters that clone cleanly without spawning a Blight Pool!
            c.hasHitPlayer = true;
            c.active = false;
            this.engine.onParrySuccess();
            this.engine.onMeleeParry(nx, ny);
            this.spawnClashSpark(px, py, c.x, c.y);
            this.spawnShockwave(c.x, c.y, 0.52, 0.60, 0.56);
            continue;
          } else {
            c.hasHitPlayer = true;
            if (this.engine.stats.takeDamage(c.damage)) {
              this.engine.applyPlayerKnockback(nx * PLAYER_KNOCKBACK, ny * PLAYER_KNOCKBACK);
              this.engine.triggerShake(0.20);
            }
          }
        }
        if (c.stateTimer <= 0) {
          c.state = 'recover';
          c.stateTimer = 0.46;
          c.vx = 0;
          c.vy = 0;
        }
      } else {
        // 'recover': brief pause, then resume circle-flanking stalk with staggered 1.6s-2.2s attack cadence!
        c.stateTimer -= dt;
        c.vx = 0;
        c.vy = 0;
        c.aimX = nx;
        c.aimY = ny;
        if (c.stateTimer <= 0) {
          c.state = 'stalk';
          c.orbitAngle = Math.atan2(c.y - py, c.x - px);
          c.attackCooldown = 1.60 + c.index * 0.22 + this.nextSparkRand() * 0.16;
        }
      }

      c.x += c.vx * dt;
      c.y += c.vy * dt;
      this.engine.collision.resolve(c, 0.85);
      if (c.state !== 'stalk') {
        c.vx *= friction;
        c.vy *= friction;
      }
    }
  }

  // --- Boss 4 (Spire Vanguard) & Boss 5 (Pale Sovereign) Destructible Sun-Clock / Crown-Banner ---

  private plantSunBanner(
    x: number,
    z: number,
    beamCount: number,
    arenaRadius: number,
    maxHits = SUN_BANNER_MAX_HITS,
    angularSpeed = 0.42,
    damage = 20,
    colorHex = 0xffd45c,
  ): void {
    this.sunBanner.active = true;
    this.sunBanner.x = x;
    this.sunBanner.y = z;
    this.sunBanner.hp = maxHits;
    this.sunBanner.maxHp = maxHits;
    this.sunBanner.hitFlashTimer = 0;
    this.sunBanner.lastHitSwingId = -1;
    this.sunBanner.beamCount = beamCount;
    this.sunBanner.pulseAge = 0;

    const beamLen = Math.max(15.0, arenaRadius);
    this.engine.hazardPool.setRotatingBeams(
      true,
      x,
      z,
      beamCount,
      beamLen,
      1.05,
      angularSpeed,
      damage,
      colorHex,
      0.95,
    );
    this.spawnShockwave(x, z, 1.0, 0.88, 0.45);
    this.engine.triggerShake(0.20, 0.18);
    this.engine.playClang();
  }

  private updateSunBannerBeams(
    beamCount: number,
    arenaRadius: number,
    angularSpeed = 0.42,
    damage = 20,
    colorHex = 0xffd45c,
  ): void {
    if (!this.sunBanner.active) return;
    this.sunBanner.beamCount = beamCount;
    const beamLen = Math.max(15.0, arenaRadius);
    this.engine.hazardPool.setRotatingBeams(
      true,
      this.sunBanner.x,
      this.sunBanner.y,
      beamCount,
      beamLen,
      1.05,
      angularSpeed,
      damage,
      colorHex,
      0.85,
    );
    this.spawnShockwave(this.sunBanner.x, this.sunBanner.y, 1.0, 0.90, 0.50);
  }

  /** Shatter the active Sun-Banner / Crown-Banner, extinguish all rotating beams, and deal heavy posture damage. */
  public shatterSunBanner(dealBossPosture: boolean): void {
    if (!this.sunBanner.active) return;
    const bx = this.sunBanner.x;
    const bz = this.sunBanner.y;
    this.sunBanner.active = false;
    this.sunBanner.hp = 0;
    this.sunBanner.hitFlashTimer = 0;

    this.engine.hazardPool.clearRotatingBeams();
    this.spawnShockwave(bx, bz, 1.0, 0.88, 0.44);
    this.spawnClashSpark(bx, bz, bx, bz);
    this.engine.triggerScreenFlash(0.10);
    this.engine.triggerShake(0.24, 0.22);
    this.engine.playClang();

    const boss = this.getBoss();
    if (
      boss &&
      boss.bossController &&
      (boss.bossController.def.id === 'spire_vanguard' ||
        boss.bossController.def.id === 'pale_sovereign')
    ) {
      boss.bossController.notifySunBannerDestroyed();
      if (dealBossPosture) {
        this.bossCtxScratch.playerX = this.engine.playerPos.x;
        this.bossCtxScratch.playerZ = this.engine.playerPos.y;
        this.bossCtxScratch.foundRoninShrine = this.engine.hasFoundRoninShrine();
        const postureChunk = Math.round(boss.bossController.def.maxPosture * 0.45);
        boss.bossController.addPostureDamage(postureChunk, boss, bx, bz, this.bossCtxScratch);
        this.engine.showToast(
          boss.bossController.def.id === 'pale_sovereign'
            ? 'Crown-Banner shattered!'
            : 'Sun-Banner shattered!',
        );
      }
    }
  }

  private updateSunBanner(dt: number): void {
    if (!this.sunBanner.active) return;
    this.sunBanner.pulseAge += dt;
    if (this.sunBanner.hitFlashTimer > 0) {
      this.sunBanner.hitFlashTimer = Math.max(0, this.sunBanner.hitFlashTimer - dt);
    }
  }

  private updateMeleeEnemy(
    enemy: Enemy,
    archetype: EnemyArchetype,
    dt: number,
    dist: number,
    nx: number,
    ny: number
  ): void {
    const id = enemy.assetId;
    switch (enemy.state) {
      case 'idle':
        enemy.vx = 0;
        enemy.vy = 0;
        enemy.comboStep = 0;
        if (dist <= archetype.aggroRange) enemy.state = 'chase';
        break;

      case 'chase':
        if (dist > archetype.aggroRange * 1.45) {
          enemy.state = 'idle';
          enemy.comboStep = 0;
          enemy.vx = 0;
          enemy.vy = 0;
        } else if (dist <= enemy.strikeRange) {
          // Archetype-tuned coil windup:
          // hollow_husk = slow 0.55s overhead sweep, blight_stalker = snappy 0.36s lunge,
          // colonnade_lancer = crisp 0.42s initial thrust windup.
          const windup =
            id === 'hollow_husk'
              ? 0.55
              : id === 'blight_stalker'
                ? 0.36
                : id === 'colonnade_lancer'
                  ? 0.42
                  : TELEGRAPH_COIL_DURATION;
          enemy.state = 'telegraph';
          enemy.stateTimer = windup;
          enemy.telegraphDuration = windup;
          enemy.comboStep = 0;
          // Alternate forehand/backhand swingDir between consecutive attacks for lively fluid swordplay.
          enemy.swingDir = enemy.swingDir === 1 ? -1 : 1;
          enemy.isChainedSwing = false;
          enemy.lastAttackAnim = id === 'colonnade_lancer' ? 'thrust' : 'slash';
          enemy.vx = 0;
          enemy.vy = 0;
          enemy.kbx = -nx * COIL_PULLBACK_IMPULSE;
          enemy.kby = -ny * COIL_PULLBACK_IMPULSE;
        } else {
          const moveSpeed = enemy.speedOverride ?? archetype.speed;
          enemy.vx = nx * moveSpeed;
          enemy.vy = ny * moveSpeed;
        }
        break;

      case 'telegraph':
        enemy.vx = 0;
        enemy.vy = 0;
        enemy.stateTimer -= dt;
        if (enemy.stateTimer <= 0) {
          this.beginMeleeAttack(enemy, archetype, nx, ny);
        }
        break;

      case 'attack':
        enemy.stateTimer -= dt;
        if (enemy.stateTimer <= 0) {
          if (id === 'blight_stalker') {
            // Blight Stalker: immediately follows its forward lunge with an agile retreating backstep.
            enemy.state = 'backstep';
            enemy.stateTimer = 0.20;
            enemy.attackHitRadius = 0;
            enemy.vx = -nx * 14.5;
            enemy.vy = -ny * 14.5;
          } else if (id === 'colonnade_lancer' && (enemy.comboStep ?? 0) === 0) {
            // Colonnade Lancer 2-hit thrust cadence: stab -> 0.22s beat -> deep chained lunge!
            enemy.comboStep = 1;
            enemy.swingDir = enemy.swingDir === 1 ? -1 : 1;
            enemy.isChainedSwing = true;
            enemy.lastAttackAnim = 'thrust';
            enemy.state = 'telegraph';
            enemy.stateTimer = 0.22;
            enemy.telegraphDuration = 0.22;
            enemy.vx = 0;
            enemy.vy = 0;
          } else {
            enemy.comboStep = 0;
            enemy.isChainedSwing = false;
            enemy.state = 'recover';
            const recDur =
              id === 'hollow_husk'
                ? 0.78
                : id === 'colonnade_lancer'
                  ? 0.72
                  : RECOVERY_DURATION;
            enemy.stateTimer = recDur;
            enemy.recoverDuration = recDur;
            enemy.vx = 0;
            enemy.vy = 0;
          }
        }
        break;

      case 'backstep':
        enemy.stateTimer -= dt;
        if (enemy.stateTimer <= 0) {
          enemy.state = 'recover';
          enemy.stateTimer = 0.48;
          enemy.recoverDuration = 0.48;
          enemy.vx = 0;
          enemy.vy = 0;
        }
        break;

      case 'recover':
        enemy.vx = 0;
        enemy.vy = 0;
        enemy.stateTimer -= dt;
        if (enemy.stateTimer <= 0) {
          enemy.state = dist <= archetype.aggroRange ? 'chase' : 'idle';
        }
        break;
    }
  }

  /** Start a melee attack tuned per regular archetype (or Castle Warden boss). */
  private beginMeleeAttack(
    enemy: Enemy,
    archetype: EnemyArchetype,
    nx: number,
    ny: number,
  ): void {
    const id = archetype.id;

    if (id === 'hollow_husk') {
      // Broad overhead cleaver sweep (parryable, teaches parry timing).
      enemy.attackHitRadius = 1.65;
      enemy.vx = nx * 11.5;
      enemy.vy = ny * 11.5;
      enemy.state = 'attack';
      enemy.stateTimer = 0.22;
      enemy.attackDuration = 0.22;
      return;
    }

    if (id === 'blight_stalker') {
      // Fast twin-sickle lunge strike before immediate retreating backstep.
      enemy.attackHitRadius = archetype.radius + 0.42;
      enemy.vx = nx * 18.5;
      enemy.vy = ny * 18.5;
      enemy.state = 'attack';
      enemy.stateTimer = 0.17;
      enemy.attackDuration = 0.17;
      return;
    }

    if (id === 'colonnade_lancer') {
      const isSecondThrust = (enemy.comboStep ?? 0) >= 1;
      enemy.attackHitRadius = isSecondThrust ? 1.55 : 1.38;
      const spd = isSecondThrust ? 20.0 : 14.5;
      const dur = isSecondThrust ? 0.19 : 0.15;
      enemy.vx = nx * spd;
      enemy.vy = ny * spd;
      enemy.state = 'attack';
      enemy.stateTimer = dur;
      enemy.attackDuration = dur;
      return;
    }

    const isBoss = id === 'castle_warden';
    let variant = 0;
    if (isBoss) {
      enemy.attackVariant = (enemy.attackVariant + 1) % 2;
      variant = enemy.attackVariant;
    }

    if (variant === 1) {
      // Wide sweep: broader contact radius, slightly slower.
      enemy.attackHitRadius = archetype.radius * 1.9;
      enemy.vx = nx * LUNGE_SPEED * 0.85;
      enemy.vy = ny * LUNGE_SPEED * 0.85;
    } else {
      // Forward lunge: extended reach, faster.
      enemy.attackHitRadius = archetype.radius + 0.35;
      enemy.vx = nx * LUNGE_SPEED * 1.15;
      enemy.vy = ny * LUNGE_SPEED * 1.15;
    }

    enemy.state = 'attack';
    enemy.stateTimer = LUNGE_DURATION;
    enemy.attackDuration = LUNGE_DURATION;
  }

  /**
   * Ash Caster backline AI: holds ground and fires oblong flickering ghostfire bolts via HazardPool.
   * When the player closes within 5.0 units and `teleportCooldown <= 0`, triggers a 0.22s vanish
   * telegraph and blink-teleports to a collision-free spot 8.5-11.5 units away (max 1 blink / 5.0s).
   */
  private updateAshCasterEnemy(
    enemy: Enemy,
    archetype: EnemyArchetype,
    dt: number,
    dist: number,
    nx: number,
    ny: number,
    px: number,
    py: number,
  ): void {
    const moveSpeed = enemy.speedOverride ?? archetype.speed;
    const maxBand = 13.0;
    const blinkTriggerDist = 5.0;

    if ((enemy.teleportCooldown ?? 0) > 0) {
      enemy.teleportCooldown = Math.max(0, (enemy.teleportCooldown ?? 0) - dt);
    }

    // Trigger 0.22s vanish/spark telegraph if player closes within 5.0u and blink is off cooldown.
    if (
      enemy.state !== 'idle' &&
      enemy.state !== 'blink_out' &&
      dist <= blinkTriggerDist &&
      (enemy.teleportCooldown ?? 0) <= 0
    ) {
      enemy.state = 'blink_out';
      enemy.stateTimer = 0.22;
      enemy.telegraphDuration = 0.22;
      enemy.vx = 0;
      enemy.vy = 0;
      this.spawnShockwave(enemy.x, enemy.y, 0.494, 0.949, 1.0);
      return;
    }

    switch (enemy.state) {
      case 'idle':
        enemy.vx = 0;
        enemy.vy = 0;
        if (dist <= archetype.aggroRange) enemy.state = 'chase';
        break;

      case 'blink_out':
        enemy.vx = 0;
        enemy.vy = 0;
        enemy.stateTimer -= dt;
        if (enemy.stateTimer <= 0) {
          this.executeAshCasterBlink(enemy, archetype, px, py);
        }
        break;

      case 'chase':
        if (dist > archetype.aggroRange * 1.5) {
          enemy.state = 'idle';
          enemy.vx = 0;
          enemy.vy = 0;
          break;
        }
        if (dist > maxBand) {
          enemy.vx = nx * moveSpeed;
          enemy.vy = ny * moveSpeed;
        } else {
          // Hold ground (no backward kiting) and begin casting an oblong ghostfire bolt.
          const nextCastIdx = (enemy.castCount ?? 0) + 1;
          const isLevel4 = this.engine.getActiveLevelId() === 'act4_colonnade';
          enemy.nextCastParryable = !(isLevel4 && nextCastIdx % 3 === 0);
          enemy.state = 'telegraph';
          enemy.stateTimer = archetype.telegraphTime;
          enemy.telegraphDuration = archetype.telegraphTime;
          enemy.lastAttackAnim = 'spiral_cast';
          enemy.vx = 0;
          enemy.vy = 0;
        }
        break;

      case 'telegraph':
        enemy.stateTimer -= dt;
        enemy.vx = 0;
        enemy.vy = 0;
        if (dist > archetype.aggroRange * 1.65) {
          enemy.state = 'idle';
          enemy.stateTimer = 0;
          break;
        }
        if (enemy.stateTimer <= 0) {
          const castIdx = (enemy.castCount ?? 0) + 1;
          enemy.castCount = castIdx;
          const isLevel4 = this.engine.getActiveLevelId() === 'act4_colonnade';
          // Cyan-teal parryable ghostfire by default; violet-crimson unparryable every 3rd cast on L4.
          const parryable = !(isLevel4 && castIdx % 3 === 0);
          const dx = px - enemy.x;
          const dy = py - enemy.y;
          const d = Math.hypot(dx, dy) || 1;
          const boltSpeed = parryable ? 8.8 : 10.2;
          this.engine.hazardPool.spawnProjectile(
            enemy.x + (dx / d) * 0.45,
            enemy.y + (dy / d) * 0.45,
            (dx / d) * boltSpeed,
            (dy / d) * boltSpeed,
            parryable,
            enemy.damageOverride ?? archetype.damage,
            0.34,
            3.8,
            enemy.id,
            35,
            'ghostfire',
          );
          enemy.state = 'recover';
          enemy.stateTimer = archetype.attackCooldown;
          enemy.recoverDuration = archetype.attackCooldown;
          enemy.lastAttackAnim = 'spiral_cast';
        }
        break;

      case 'recover':
        enemy.stateTimer -= dt;
        enemy.vx = 0;
        enemy.vy = 0;
        if (enemy.stateTimer <= 0) {
          enemy.state = dist <= archetype.aggroRange ? 'chase' : 'idle';
        }
        break;

      default:
        enemy.vx = 0;
        enemy.vy = 0;
        enemy.state = 'chase';
        break;
    }
  }

  /**
   * Find a valid collision-free blink destination 8.5-11.5 units from the player inside
   * playable valley/dungeon bounds (zero allocations), teleport the mage, and cast immediately.
   */
  private executeAshCasterBlink(
    enemy: Enemy,
    archetype: EnemyArchetype,
    px: number,
    py: number,
  ): void {
    const awayX = enemy.x - px;
    const awayY = enemy.y - py;
    const baseAngle = Math.hypot(awayX, awayY) > 0.01 ? Math.atan2(awayY, awayX) : 0;
    const clearance = archetype.radius + 0.4;

    let bestX = enemy.x;
    let bestY = enemy.y;
    let found = false;

    // Test 3 radii (10.0, 11.2, 8.8) x 12 fanned angles around the escape heading (zero allocs).
    for (let rPass = 0; rPass < 3 && !found; rPass++) {
      const targetDist = rPass === 0 ? 10.0 : rPass === 1 ? 11.2 : 8.8;
      for (let aIdx = 0; aIdx < 12; aIdx++) {
        // Fan out symmetrically: 0, +30, -30, +60, -60, ..., 180 deg.
        const step = Math.ceil(aIdx / 2);
        const sign = aIdx % 2 === 1 ? 1 : -1;
        const ang = baseAngle + sign * step * (Math.PI / 6);
        const cx = px + Math.cos(ang) * targetDist;
        const cy = py + Math.sin(ang) * targetDist;

        if (!this.engine.isPointInPlayableBounds(cx, cy, 1.4)) continue;
        if (this.engine.collision.overlaps(cx, cy, clearance)) continue;
        if (rPass < 2 && this.engine.isPointInWater(cx, cy)) continue;

        bestX = cx;
        bestY = cy;
        found = true;
        break;
      }
    }

    enemy.x = bestX;
    enemy.y = bestY;
    enemy.kbx = 0;
    enemy.kby = 0;
    this.engine.collision.resolve(enemy, archetype.radius);

    // Arrival Electric Cyan spectral burst + 5.0s blink cooldown -> immediately begin casting.
    this.spawnShockwave(enemy.x, enemy.y, 0.494, 0.949, 1.0);
    this.spawnClashSpark(enemy.x, enemy.y, enemy.x, enemy.y);
    enemy.teleportCooldown = 5.0;
    const nextCastIdx = (enemy.castCount ?? 0) + 1;
    const isLevel4 = this.engine.getActiveLevelId() === 'act4_colonnade';
    enemy.nextCastParryable = !(isLevel4 && nextCastIdx % 3 === 0);
    enemy.state = 'telegraph';
    enemy.stateTimer = archetype.telegraphTime;
    enemy.telegraphDuration = archetype.telegraphTime;
    enemy.lastAttackAnim = 'spiral_cast';
  }

  private updateRangedEnemy(
    enemy: Enemy,
    archetype: EnemyArchetype,
    dt: number,
    dist: number,
    nx: number,
    ny: number,
    px: number,
    py: number
  ): void {
    const minRange = archetype.attackRange * 0.35;

    switch (enemy.state) {
      case 'idle':
        enemy.vx = 0;
        enemy.vy = 0;
        if (dist <= archetype.aggroRange) {
          enemy.state = 'telegraph';
          enemy.stateTimer = archetype.telegraphTime;
        }
        break;

      case 'telegraph':
        enemy.stateTimer -= dt;
        // Cancel if the player slips well out of reach.
        if (dist > archetype.aggroRange * 1.6) {
          enemy.state = 'idle';
          enemy.stateTimer = 0;
          enemy.vx = 0;
          enemy.vy = 0;
          break;
        }
        // Keep a little distance while winding up.
        if (dist < minRange) {
          enemy.vx = -nx * archetype.speed;
          enemy.vy = -ny * archetype.speed;
        } else {
          enemy.vx = 0;
          enemy.vy = 0;
        }
        if (enemy.stateTimer <= 0) {
          this.spawnProjectile(enemy.x, enemy.y, px, py, archetype.damage);
          enemy.state = 'recover';
          enemy.stateTimer = archetype.attackCooldown;
          enemy.recoverDuration = archetype.attackCooldown;
          enemy.lastAttackAnim = 'spiral_cast';
        }
        break;

      case 'recover':
        enemy.vx = 0;
        enemy.vy = 0;
        enemy.stateTimer -= dt;
        if (enemy.stateTimer <= 0) {
          enemy.state = dist <= archetype.aggroRange ? 'telegraph' : 'idle';
          if (enemy.state === 'telegraph') enemy.stateTimer = archetype.telegraphTime;
        }
        break;

      default:
        enemy.vx = 0;
        enemy.vy = 0;
        break;
    }
  }

  // --- The Ronin -----------------------------------------------------------

  /** Kick the Ronin out of pre-fight idle and into phase one (after dialogue). */
  public beginRoninFight(): void {
    const ronin = this.enemies.find((e) => e.assetId === 'the_ronin');
    if (!ronin) return;
    ronin.roninPhase = 1;
    ronin.state = 'idle';
    ronin.roninMove = undefined;
    ronin.roninInvuln = 0;
    ronin.roninGlow = 0.35;
    ronin.stateTimer = 0;
    ronin.vx = 0;
    ronin.vy = 0;
    ronin.roninHits = 0;
    ronin.roninHitsTimer = 0;
    ronin.roninBarrage = 0;
    ronin.roninPunish = 0;
    if (ronin.bossController) {
      ronin.bossController.markOpeningSpoken();
      const line = ronin.bossController.getOpeningLine(this.engine.hasFoundRoninShrine());
      this.engine.showBossDialogue(ronin.bossController.def.displayName, line);
    }
  }

  private updateRoninEnemy(
    enemy: Enemy,
    archetype: EnemyArchetype,
    dt: number,
    dist: number,
    nx: number,
    ny: number,
    px: number,
    py: number,
  ): void {
    // Phase two transition via screen-freeze speech when crossing half health.
    if (enemy.roninPhase === 1 && enemy.hp <= enemy.maxHp * 0.5) {
      if (!this.roninPhase2Pending) {
        this.roninPhase2Pending = true;
        enemy.hp = enemy.maxHp * 0.5; // clamp for the transition beat
        this.projectiles.length = 0; // clear active hostile projectiles
        enemy.vx = 0;
        enemy.vy = 0;
        enemy.state = 'phase_transition';
        enemy.stateTimer = RONIN_TRANSITION_DURATION;
        this.engine.beginRoninPhase2Dialogue();
      }
      return;
    }

    if (enemy.roninInvuln !== undefined && enemy.roninInvuln > 0) {
      enemy.roninInvuln = Math.max(0, enemy.roninInvuln - dt);
    }

    // Pre-fight: stands calmly and never attacks.
    if (enemy.roninPhase === 0) {
      enemy.vx = 0;
      enemy.vy = 0;
      enemy.roninGlow = 0;
      return;
    }

    // Anti-spam decay: backing off cleanly forgives the greed counter.
    if ((enemy.roninHitsTimer ?? 0) > 0) {
      enemy.roninHitsTimer = Math.max(0, (enemy.roninHitsTimer ?? 0) - dt);
      if (enemy.roninHitsTimer === 0) enemy.roninHits = 0;
    }

    if (enemy.roninPhase === 2) {
      this.updateRoninPhase2(enemy, archetype, dt, dist, nx, ny, px, py);
      return;
    }

    // Phase 1: a tight melee mix (draw / crescent / twin).
    const speed = archetype.speed;
    enemy.roninGlow = 0.35;

    switch (enemy.state) {
      case 'idle':
        enemy.vx = 0;
        enemy.vy = 0;
        if (dist <= archetype.aggroRange) enemy.state = 'chase';
        break;

      case 'chase':
        if (dist > archetype.aggroRange * 1.6) {
          enemy.state = 'idle';
          enemy.vx = 0;
          enemy.vy = 0;
        } else if (dist <= enemy.strikeRange) {
          this.beginRoninAttack(enemy);
        } else {
          enemy.vx = nx * speed;
          enemy.vy = ny * speed;
        }
        break;

      case 'telegraph':
        enemy.vx = 0;
        enemy.vy = 0;
        enemy.stateTimer -= dt;
        if (enemy.stateTimer <= 0) {
          this.beginRoninAttackHit(enemy, nx, ny);
        }
        break;

      case 'attack':
        enemy.stateTimer -= dt;
        this.updateRoninAttack(enemy, nx, ny);
        break;

      case 'recover':
        enemy.vx = 0;
        enemy.vy = 0;
        enemy.stateTimer -= dt;
        if (enemy.stateTimer <= 0) {
          enemy.state = dist <= archetype.aggroRange ? 'chase' : 'idle';
        }
        break;

      default:
        enemy.vx = 0;
        enemy.vy = 0;
        break;
    }
  }

  /** Finish the half-health speech: erupt + shift to Unsheathed Phase 2. */
  public completeRoninPhase2Dialogue(): void {
    this.roninPhase2Pending = false;
    const ronin = this.enemies.find((e) => e.assetId === 'the_ronin');
    if (!ronin) return;

    ronin.roninPhase = 2;
    ronin.state = 'phase_transition';
    ronin.stateTimer = RONIN_TRANSITION_DURATION;
    ronin.roninInvuln = RONIN_TRANSITION_DURATION + 0.1;
    ronin.vx = 0;
    ronin.vy = 0;
    ronin.roninHits = 0;
    ronin.roninHitsTimer = 0;
    ronin.roninBarrage = 0;
    ronin.roninPunish = 0;

    // Golden-crimson shockwave burst + gentle nudge if the player is crowding.
    this.spawnShockwave(ronin.x, ronin.y, 1.0, 0.45, 0.18);
    const px = this.engine.playerPos.x;
    const py = this.engine.playerPos.y;
    const dx = px - ronin.x;
    const dy = py - ronin.y;
    const d = Math.hypot(dx, dy);
    if (d > 0.01 && d < 3.0) {
      this.engine.applyPlayerKnockback((dx / d) * 3.5, (dy / d) * 3.5);
    }
    this.engine.triggerShake(0.28);
  }

  /**
   * Phase 2: a deliberate, readable Zone of Control. The Ronin holds mid-to-long
   * distance, backsteps/glides when rushed, unleashes 2-3 deflectable crescent
   * barrages, then pauses in a sheathing stance inviting a disciplined punish.
   */
  private updateRoninPhase2(
    enemy: Enemy,
    archetype: EnemyArchetype,
    dt: number,
    dist: number,
    nx: number,
    ny: number,
    px: number,
    py: number,
  ): void {
    const speed = archetype.speed * RONIN_PHASE2_SPEED_MULT;

    // Deliberate punish pause: lowered blade, calm breath, vulnerable.
    if ((enemy.roninPunish ?? 0) > 0) {
      enemy.roninPunish = Math.max(0, (enemy.roninPunish ?? 0) - dt);
      enemy.vx = 0;
      enemy.vy = 0;
      enemy.roninMove = 'sheath';
      enemy.roninGlow = 0.55;
      if (enemy.roninPunish <= 0) enemy.state = 'chase';
      return;
    }

    enemy.roninGlow = 1.0;

    switch (enemy.state) {
      case 'idle':
        enemy.vx = 0;
        enemy.vy = 0;
        enemy.state = 'chase';
        break;

      case 'chase': {
        if (dist < RONIN_ZONE_MIN) {
          // Cornered at the clearing edge / tree: reclaim space with a parryable
          // Whirlwind Cut instead of sliding out of bounds.
          if (Math.hypot(enemy.x, enemy.y) > 30) {
            this.beginRoninWhirlwind(enemy);
          } else {
            enemy.roninMove = 'backstep';
            enemy.state = 'attack';
            enemy.stateTimer = 0.22;
            enemy.attackHitRadius = 0;
            enemy.vx = -nx * RONIN_BACKSTEP_SPEED;
            enemy.vy = -ny * RONIN_BACKSTEP_SPEED;
          }
        } else if (dist > RONIN_ZONE_MAX) {
          enemy.vx = nx * speed;
          enemy.vy = ny * speed;
        } else {
          // In the zone: begin a rhythmic barrage (2-3 waves), forgiving old hits.
          this.resetRoninHits(enemy);
          enemy.roninBarrage = 2 + (Math.random() < 0.5 ? 1 : 0);
          enemy.roninComboStep = 0;
          this.beginRoninWaveTelegraph(enemy);
        }
        break;
      }

      case 'telegraph': {
        enemy.vx = 0;
        enemy.vy = 0;
        enemy.stateTimer -= dt;
        if (enemy.stateTimer <= 0) {
          if (enemy.roninMove === 'whirlwind') {
            this.beginRoninAttackHit(enemy, nx, ny);
          } else {
            const step = enemy.roninComboStep ?? 0;
            // Middle wave of a 3-wave barrage (remaining == 2 at step 1) fires a
            // double alternating diagonal instead of a single vertical wave.
            if ((enemy.roninBarrage ?? 0) === 2 && step === 1) {
              this.fireRoninWave(enemy, px, py, -0.35);
              this.fireRoninWave(enemy, px, py, 0.35);
            } else {
              this.fireRoninWave(enemy, px, py);
            }
            enemy.roninComboStep = step + 1;
            enemy.roninBarrage = (enemy.roninBarrage ?? 0) - 1;
            if ((enemy.roninBarrage ?? 0) > 0) {
              this.beginRoninWaveTelegraph(enemy);
            } else {
              // Barrage complete: invite a single disciplined punish.
              enemy.state = 'recover';
              enemy.stateTimer = 0;
              enemy.roninPunish = RONIN_PUNISH_PAUSE;
              enemy.roninMove = 'sheath';
            }
          }
        }
        break;
      }

      case 'attack':
        enemy.stateTimer -= dt;
        if (enemy.stateTimer <= 0) {
          enemy.state = 'recover';
          enemy.stateTimer = RONIN_RECOVERY;
          enemy.vx = 0;
          enemy.vy = 0;
        }
        break;

      case 'recover':
        enemy.vx = 0;
        enemy.vy = 0;
        enemy.stateTimer -= dt;
        if (enemy.stateTimer <= 0) enemy.state = 'chase';
        break;

      case 'phase_transition':
        enemy.vx = 0;
        enemy.vy = 0;
        enemy.stateTimer -= dt;
        if (enemy.stateTimer <= 0) {
          enemy.state = 'recover';
          enemy.stateTimer = RONIN_RECOVERY;
        }
        break;

      default:
        enemy.vx = 0;
        enemy.vy = 0;
        break;
    }
  }

  private static readonly RONIN_P1_MOVES = ['draw', 'crescent', 'twin'] as const;

  /** Choose the next phase-1 move and begin its telegraph (resets anti-spam). */
  private beginRoninAttack(enemy: Enemy): void {
    this.resetRoninHits(enemy);
    const moves = EnemyManager.RONIN_P1_MOVES;
    enemy.attackVariant = ((enemy.attackVariant ?? 0) + 1) % moves.length;
    const move = moves[enemy.attackVariant];

    enemy.roninMove = move;
    enemy.state = 'telegraph';
    enemy.vx = 0;
    enemy.vy = 0;
    switch (move) {
      case 'draw':
        enemy.stateTimer = 0.5;
        break;
      case 'crescent':
        enemy.stateTimer = 0.45;
        break;
      case 'twin':
        enemy.stateTimer = 0.42;
        break;
      default:
        enemy.stateTimer = 0.45;
        break;
    }
  }

  /** Begin a single crescent-wave telegraph within a phase-2 barrage. */
  private beginRoninWaveTelegraph(enemy: Enemy): void {
    enemy.roninMove = 'wave';
    enemy.state = 'telegraph';
    enemy.vx = 0;
    enemy.vy = 0;
    enemy.stateTimer = 0.42;
  }

  /** Cornered phase-2 answer: a telegraphed, parryable close-range Whirlwind. */
  private beginRoninWhirlwind(enemy: Enemy): void {
    this.resetRoninHits(enemy);
    enemy.roninMove = 'whirlwind';
    enemy.state = 'telegraph';
    enemy.stateTimer = 0.46;
    enemy.vx = 0;
    enemy.vy = 0;
  }

  private resetRoninHits(enemy: Enemy): void {
    enemy.roninHits = 0;
    enemy.roninHitsTimer = 0;
  }

  /** Start the damaging window for the telegraphed move. */
  private beginRoninAttackHit(enemy: Enemy, nx: number, ny: number): void {
    enemy.state = 'attack';
    enemy.roninComboStep = 0;
    switch (enemy.roninMove) {
      case 'draw':
        enemy.attackHitRadius = 3.5;
        enemy.stateTimer = 0.22;
        enemy.vx = nx * RONIN_LUNGE_SPEED;
        enemy.vy = ny * RONIN_LUNGE_SPEED;
        break;
      case 'crescent':
        enemy.attackHitRadius = 3.8;
        enemy.stateTimer = 0.3;
        enemy.vx = nx * 6;
        enemy.vy = ny * 6;
        break;
      case 'twin':
        enemy.attackHitRadius = 3.3;
        enemy.stateTimer = 0.18;
        enemy.vx = nx * 5;
        enemy.vy = ny * 5;
        break;
      case 'whirlwind':
        enemy.attackHitRadius = 3.8;
        enemy.stateTimer = 0.4;
        enemy.vx = 0;
        enemy.vy = 0;
        break;
      default:
        enemy.attackHitRadius = 3.3;
        enemy.stateTimer = 0.2;
        break;
    }
  }

  /** Advance a multi-hit combo or close the attack into recovery. */
  private updateRoninAttack(enemy: Enemy, nx: number, ny: number): void {
    const move = enemy.roninMove ?? '';
    if (enemy.stateTimer > 0) return;

    const isCombo = move === 'twin';
    const maxHits = move === 'twin' ? 2 : 1;
    const step = (enemy.roninComboStep ?? 0) + 1;
    if (isCombo && step < maxHits) {
      enemy.roninComboStep = step;
      enemy.stateTimer = 0.18;
      enemy.vx = nx * 5;
      enemy.vy = ny * 5;
      return;
    }

    enemy.state = 'recover';
    enemy.stateTimer = RONIN_RECOVERY;
    enemy.vx = 0;
    enemy.vy = 0;
  }

  /** Launch the Ronin's golden crescent energy slash wave (parry-deflectable). */
  private fireRoninWave(enemy: Enemy, px: number, py: number, angleOffset = 0): void {
    const dx = px - enemy.x;
    const dy = py - enemy.y;
    const d = Math.hypot(dx, dy) || 1;
    const cos = Math.cos(angleOffset);
    const sin = Math.sin(angleOffset);
    const dirX = (dx / d) * cos - (dy / d) * sin;
    const dirY = (dx / d) * sin + (dy / d) * cos;
    this.projectiles.push({
      x: enemy.x,
      y: enemy.y,
      vx: dirX * RONIN_WAVE_SPEED,
      vy: dirY * RONIN_WAVE_SPEED,
      life: RONIN_WAVE_LIFE,
      maxLife: RONIN_WAVE_LIFE,
      damage: RONIN_WAVE_DAMAGE,
      radius: RONIN_WAVE_RADIUS,
      golden: true,
    });
    this.engine.triggerShake(0.1);
  }

  // --- Combat ----------------------------------------------------------------

  /** Put an enemy into a staggered state with a small backward shove. */
  private staggerEnemy(enemy: Enemy, duration: number, px: number, py: number): void {
    enemy.staggerTimer = Math.max(enemy.staggerTimer, duration);
    enemy.state = 'idle';
    enemy.vx = 0;
    enemy.vy = 0;

    const dx = enemy.x - px;
    const dy = enemy.y - py;
    const d = Math.hypot(dx, dy) || 1;
    enemy.kbx += (dx / d) * PARRY_KNOCKBACK;
    enemy.kby += (dy / d) * PARRY_KNOCKBACK;
  }

  /**
   * Radiant Burst: deal light damage and stun every enemy within `radius` of
   * the player. Dead enemies are filtered out by the next `update()` pass.
   */
  public radiantBurst(x: number, y: number, radius: number, damage: number, stunDuration: number): void {
    for (const enemy of this.enemies) {
      const d = Math.hypot(enemy.x - x, enemy.y - y);
      if (d > radius) continue;
      if (enemy.roninInvuln !== undefined && enemy.roninInvuln > 0) continue;
      if (enemy.bossController?.isInvulnerable) continue;
      if (enemy.assetId === 'the_ronin' && (enemy.roninPhase === 0 || enemy.bossController?.isInStandoff)) {
        this.engine.hideBossDialogue();
        this.roninDrawCounter(enemy, x, y);
        continue;
      }
      if (enemy.bossController?.isInStandoff) {
        this.bossCtxScratch.playerX = x;
        this.bossCtxScratch.playerZ = y;
        this.bossCtxScratch.foundRoninShrine = this.engine.hasFoundRoninShrine();
        enemy.bossController.interruptStandoffToCombat(enemy, this.bossCtxScratch);
      }
      const mult = enemy.bossController ? enemy.bossController.getIncomingDamageMultiplier() : 1.0;
      enemy.hp -= Math.round(damage * mult);
      if (!enemy.bossController) {
        enemy.stunTimer = Math.max(enemy.stunTimer, stunDuration);
      }
    }
  }

  /** Player sword sweeps damage each enemy, clone, or Sun-Banner at most once per swing during active frames. */
  private resolveSwordHits(px: number, py: number): void {
    const weapon = this.engine.weapon;
    if (!weapon.isAttackActive) return;

    const aimDirX = Math.sin(weapon.aimAngle);
    const aimDirY = Math.cos(weapon.aimAngle);

    // 1. Check hits against Boss 2 (Blind Gardener) Blight Clones: 1 hit shatters into a 4.0s Blight Pool!
    for (let cIdx = 0; cIdx < MAX_BLIGHT_CLONES; cIdx++) {
      const clone = this.blightClones[cIdx];
      if (!clone.active || clone.lastHitSwingId === weapon.swingId) continue;
      const cdx = clone.x - px;
      const cdy = clone.y - py;
      const cdist = Math.hypot(cdx, cdy);
      if (cdist > weapon.reach + 0.92) continue;

      const cAngle = Math.atan2(cdx, cdy);
      let cDiff = cAngle - weapon.aimAngle;
      while (cDiff > Math.PI) cDiff -= Math.PI * 2;
      while (cDiff < -Math.PI) cDiff += Math.PI * 2;
      if (Math.abs(cDiff) > weapon.arcHalfAngle) continue;

      clone.lastHitSwingId = weapon.swingId;
      clone.active = false;
      const csx = cdist > 0.001 ? cdx / cdist : aimDirX;
      const csy = cdist > 0.001 ? cdy / cdist : aimDirY;
      this.spawnHitSparks(clone.x, clone.y, 1.0, csx, csy, 6);
      this.spawnShockwave(clone.x, clone.y, 0.36, 0.72, 0.48);
      this.engine.hazardPool.spawnBlightPool(
        clone.x,
        clone.y,
        BLIGHT_POOL_RADIUS,
        BLIGHT_POOL_DURATION,
      );
      this.engine.onMeleeHit(csx, csy, false);
    }

    // 2. Check hits against Boss 4 (Spire Vanguard) destructible Sun-Banner (3-4 sword hits to shatter!).
    if (this.sunBanner.active && this.sunBanner.lastHitSwingId !== weapon.swingId) {
      const bdx = this.sunBanner.x - px;
      const bdy = this.sunBanner.y - py;
      const bdist = Math.hypot(bdx, bdy);
      if (bdist <= weapon.reach + SUN_BANNER_HIT_RADIUS) {
        const bAngle = Math.atan2(bdx, bdy);
        let bDiff = bAngle - weapon.aimAngle;
        while (bDiff > Math.PI) bDiff -= Math.PI * 2;
        while (bDiff < -Math.PI) bDiff += Math.PI * 2;
        if (Math.abs(bDiff) <= weapon.arcHalfAngle) {
          this.sunBanner.lastHitSwingId = weapon.swingId;
          const hitWeight = Math.max(weapon.spec.bannerHitWeight, weapon.isHeavyFinisher ? 2 : 1);
          this.sunBanner.hp -= hitWeight;
          this.sunBanner.hitFlashTimer = ENEMY_HIT_FLASH_DURATION;
          const bsx = bdist > 0.001 ? bdx / bdist : aimDirX;
          const bsy = bdist > 0.001 ? bdy / bdist : aimDirY;
          this.spawnHitSparks(this.sunBanner.x, this.sunBanner.y, 1.25, bsx, bsy, 6);
          this.engine.playClang();
          this.engine.onMeleeHit(bsx, bsy, this.sunBanner.hp <= 0 || weapon.isHeavyFinisher);
          if (this.sunBanner.hp <= 0) {
            this.shatterSunBanner(true);
          }
        }
      }
    }

    // 3. Check hits against outdoor run-up puzzles (Moon-Lanterns / Blight Totems) & Wing B rune pillars.
    this.engine.checkPuzzleMeleeHit(
      px,
      py,
      weapon.reach,
      weapon.aimAngle,
      weapon.arcHalfAngle,
      weapon.swingId,
    );

    for (let i = 0; i < this.enemies.length; i++) {
      const enemy = this.enemies[i];
      if (enemy.lastHitSwingId === weapon.swingId) continue;
      if (enemy.roninInvuln !== undefined && enemy.roninInvuln > 0) continue;

      const archetype = AssetRegistry.getEnemyArchetype(enemy.assetId);
      const dx = enemy.x - px;
      const dy = enemy.y - py;
      const dist = Math.hypot(dx, dy);
      if (dist > weapon.reach + archetype.radius) continue;

      const angle = Math.atan2(dx, dy);
      let diff = angle - weapon.aimAngle;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      if (Math.abs(diff) > weapon.arcHalfAngle) continue;

      enemy.lastHitSwingId = weapon.swingId;

      // Level 3 (The Ronin): preserve his dishonorable-strike instakill counter during standoff!
      if (enemy.assetId === 'the_ronin' && (enemy.roninPhase === 0 || enemy.bossController?.isInStandoff)) {
        this.engine.hideBossDialogue();
        this.roninDrawCounter(enemy, px, py);
        continue;
      }

      // Levels 1, 2, 4, 5: striking a boss during standoff immediately cancels dialogue and begins combat!
      if (enemy.bossController?.isInStandoff) {
        this.bossCtxScratch.playerX = px;
        this.bossCtxScratch.playerZ = py;
        this.bossCtxScratch.foundRoninShrine = this.engine.hasFoundRoninShrine();
        enemy.bossController.interruptStandoffToCombat(enemy, this.bossCtxScratch);
      }

      // Level 3 (The Ronin): Anti-spam Shadow-Step Ambush, Slow-Motion Iaido Clash QTE, & Sekiro Deflect-Riposte!
      if (enemy.assetId === 'the_ronin' && enemy.bossController) {
        if (!enemy.bossController.isStaggered && !enemy.bossController.isInPunishWindow) {
          this.bossCtxScratch.playerX = px;
          this.bossCtxScratch.playerZ = py;
          this.bossCtxScratch.playerAimX = this.engine.playerAimX;
          this.bossCtxScratch.playerAimZ = this.engine.playerAimY;
          this.bossCtxScratch.foundRoninShrine = this.engine.hasFoundRoninShrine();

          const closeReaction = enemy.bossController.recordRoninCloseHit(
            enemy,
            dist,
            this.bossCtxScratch,
          );
          if (closeReaction === 'qte_clash') {
            enemy.roninHits = 0;
            enemy.roninHitsTimer = 0;
            enemy.hitFlashTimer = 0;
            this.spawnClashSpark(px, py, enemy.x, enemy.y);
            this.engine.startRoninQteClash(enemy);
            continue;
          }
          if (closeReaction === 'shadow_step') {
            enemy.roninHits = 0;
            enemy.roninHitsTimer = 0;
            enemy.hitFlashTimer = 0;
            this.spawnClashSpark(px, py, enemy.x, enemy.y);
            this.engine.playClang();
            this.engine.triggerHitstop(0.055);
            continue;
          }

          // When anti-spam cooldown is ready and player is hugging close, allow the 3rd close hit
          // to reach the Shadow-Step / QTE trigger; otherwise roll Sekiro Deflect Counter-Riposte.
          const deferForAntiSpam =
            dist < 3.0 &&
            enemy.bossController.canTriggerRoninAntiSpam &&
            enemy.bossController.roninCloseSpamHits >= 2;
          if (!deferForAntiSpam && (enemy.roninHits ?? 0) >= 2) {
            if (enemy.bossController.tryRoninDeflect(enemy, px, py, this.bossCtxScratch)) {
              enemy.roninHits = 0;
              enemy.roninHitsTimer = 0;
              enemy.hitFlashTimer = 0;
              this.spawnClashSpark(px, py, enemy.x, enemy.y);
              this.engine.playClang();
              this.engine.triggerHitstop(0.06);
              this.engine.triggerScreenFlash(0.08);
              const rdx = px - enemy.x;
              const rdy = py - enemy.y;
              const rd = Math.hypot(rdx, rdy) || 1;
              this.engine.applyPlayerPushback((rdx / rd) * 30.0, (rdy / rd) * 30.0);
              this.engine.triggerCameraPunch(rdx / rd, rdy / rd, 0.22);
              continue;
            }
          }
          enemy.roninHits = (enemy.roninHits ?? 0) + 1;
          enemy.roninHitsTimer = 2.2;
        }
      } else if (enemy.assetId === 'the_ronin' && enemy.staggerTimer <= 0) {
        // Legacy non-BossController Ronin fallback.
        enemy.roninHits = (enemy.roninHits ?? 0) + 1;
        enemy.roninHitsTimer = RONIN_HITS_DECAY;
        if ((enemy.roninHits ?? 0) >= 2) {
          this.roninParryCounter(enemy, px, py);
          continue;
        }
      }

      // Riposte: a swing against a staggered regular enemy deals 2x damage; BossController applies 1.5x (or 0 invuln).
      const dmgMult = enemy.bossController
        ? enemy.bossController.getIncomingDamageMultiplier()
        : enemy.staggerTimer > 0
          ? 2
          : 1;
      if (dmgMult <= 0) continue;
      const weaponSpec = weapon.spec;
      enemy.hp -= Math.round(this.swordDamage * dmgMult);
      enemy.hitFlashTimer = ENEMY_HIT_FLASH_DURATION;
      enemy.hitFlinchTimer = ENEMY_HIT_FLINCH_DURATION;
      enemy.hitFlinchDir = (weapon.swingId & 1) === 0 ? 1 : -1;

      // Apply weapon posture pressure to bosses (heavy Sentinel's Greatsword builds stagger swiftly).
      if (enemy.hp > 0 && enemy.bossController && !enemy.bossController.isStaggered) {
        this.bossCtxScratch.playerX = px;
        this.bossCtxScratch.playerZ = py;
        this.bossCtxScratch.foundRoninShrine = this.engine.hasFoundRoninShrine();
        const postureGain =
          weaponSpec.postureDamage + (weapon.isHeavyFinisher ? 4 : 0);
        enemy.bossController.addPostureDamage(
          postureGain,
          enemy,
          px,
          py,
          this.bossCtxScratch,
        );
      } else if (
        enemy.hp > 0 &&
        weaponSpec.heavyImpact &&
        !enemy.bossController &&
        enemy.assetId !== 'the_ronin'
      ) {
        // Heavy greatsword strikes briefly interrupt & stagger regular foes.
        enemy.staggerTimer = Math.max(enemy.staggerTimer, 0.28);
        if (enemy.state === 'telegraph' || enemy.state === 'chase') {
          enemy.state = 'idle';
          enemy.vx = 0;
          enemy.vy = 0;
        }
      }

      // High-reward Boss 2 counterplay: hitting the REAL Gardener shatters ALL active clones (no pools) + opens punish window!
      if (
        enemy.bossController?.def.id === 'blind_gardener' &&
        this.hasActiveBlightClones()
      ) {
        this.shatterAllBlightClones(false);
        enemy.bossController.openPunishWindow(enemy, 1.15);
      }

      const isHeavyOrKill =
        weaponSpec.heavyImpact || weapon.isHeavyFinisher || dmgMult > 1 || enemy.hp <= 0;
      const sx = dist > 0.001 ? dx / dist : aimDirX;
      const sy = dist > 0.001 ? dy / dist : aimDirY;
      const kbImpulse =
        (isHeavyOrKill ? ENEMY_KNOCKBACK_HEAVY : ENEMY_KNOCKBACK) * weaponSpec.knockbackMult;
      enemy.kbx += sx * kbImpulse;
      enemy.kby += sy * kbImpulse;

      // Emit 5-7 directional impact sparks from the exact midpoint between player blade tip
      // and enemy center, spraying outward along the swing direction (reuses spark pool, 0 allocs).
      this.engine.getPlayerBladeTipWorld(this.bladeTipScratch);
      const tipX = this.bladeTipScratch.x;
      const tipY = -this.bladeTipScratch.z;
      const midX = (tipX + enemy.x) * 0.5;
      const midY = (tipY + enemy.y) * 0.5;
      const groundY = this.engine.getGroundHeightAt(midX, midY);
      const midH = Math.max(0.75, Math.min(1.38, this.bladeTipScratch.y - groundY));
      // Horizontal slash tangent (sweeping from -arc to +arc across aimDir) blended with impact push.
      const swingTanX = aimDirY;
      const swingTanY = -aimDirX;
      let sprayX = swingTanX * 0.82 + sx * 0.52;
      let sprayY = swingTanY * 0.82 + sy * 0.52;
      const sprayLen = Math.hypot(sprayX, sprayY);
      if (sprayLen > 0.001) {
        sprayX /= sprayLen;
        sprayY /= sprayLen;
      } else {
        sprayX = sx;
        sprayY = sy;
      }
      this.spawnHitSparks(midX, midY, midH, sprayX, sprayY, isHeavyOrKill ? 7 : 5);

      this.engine.onMeleeHit(sx, sy, isHeavyOrKill);
    }
  }

  /** Pre-fight disrespect: a blinding draw-counter that kills the player on hit. */
  private roninDrawCounter(enemy: Enemy, px: number, py: number): void {
    this.engine.triggerHitstop(0.12);
    this.engine.triggerScreenFlash(0.16);
    this.spawnClashSpark(px, py, enemy.x, enemy.y);
    this.spawnShockwave(enemy.x, enemy.y, 1.0, 0.95, 0.72);
    this.engine.playClang();
    this.engine.setDeathContext('You drew before a word was spoken.');
    this.engine.stats.health = 0;
    this.engine.showToast('You drew before a word was spoken.');
  }

  /** 2nd+ consecutive hit: the Ronin parries and answers with a 50%-HP slash. */
  private roninParryCounter(enemy: Enemy, px: number, py: number): void {
    this.engine.triggerHitstop(0.09);
    this.engine.triggerScreenFlash(0.12);
    this.spawnClashSpark(px, py, enemy.x, enemy.y);
    this.engine.playClang();

    // Cancel his flinch and answer instantly.
    enemy.hitFlashTimer = 0;
    enemy.staggerTimer = 0;

    const damage = Math.round(this.engine.stats.maxHealth * 0.5);
    this.engine.stats.health = Math.max(0, this.engine.stats.health - damage);

    const dx = px - enemy.x;
    const dy = py - enemy.y;
    const d = Math.hypot(dx, dy) || 1;
    this.engine.applyPlayerKnockback((dx / d) * 38, (dy / d) * 38);
    this.engine.triggerCameraPunch(dx / d, dy / d, 0.5);
    this.engine.showToast('PARRIED! Watch your greed.');

    enemy.roninHits = 0;
    enemy.roninHitsTimer = 0;
  }

  private updateProjectiles(dt: number, px: number, py: number): void {
    const fadeDrag = Math.exp(-9.0 * dt);
    let write = 0;
    for (let i = 0; i < this.projectiles.length; i++) {
      const p = this.projectiles[i];
      let consumed = false;

      if (p.fading) {
        p.vx *= fadeDrag;
        p.vy *= fadeDrag;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.fadeTimer = (p.fadeTimer ?? 0) - dt;
        if (p.fadeTimer <= 0) consumed = true;
      } else {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.life -= dt;

        if (p.life <= 0) {
          consumed = true;
        } else if (this.engine.collision.overlaps(p.x, p.y, p.radius * 0.5)) {
          p.fading = true;
          p.fadeDuration = 0.24;
          p.fadeTimer = 0.24;
          p.vx *= 0.22;
          p.vy *= 0.22;
        } else {
          const fadeWindow = Math.min(0.45, p.maxLife * 0.35);
          const lifeFade = fadeWindow > 0.001 && p.life < fadeWindow ? p.life / fadeWindow : 1.0;
          if (lifeFade > 0.22) {
            const d = Math.hypot(px - p.x, py - p.y);
            if (this.engine.isParryActive() && d < DEFLECT_RANGE) {
              this.deflectProjectile(p);
              consumed = true;
            } else if (!this.engine.stats.isDodgeInvulnerable && d < PLAYER_RADIUS + p.radius) {
              p.fading = true;
              p.fadeDuration = 0.22;
              p.fadeTimer = 0.22;
              p.vx *= 0.18;
              p.vy *= 0.18;
              if (this.engine.stats.takeDamage(p.damage)) {
                const kd = d || 1;
                this.engine.applyPlayerKnockback(((px - p.x) / kd) * PLAYER_KNOCKBACK, ((py - p.y) / kd) * PLAYER_KNOCKBACK);
                this.engine.triggerShake(0.22);
              }
            }
          }
        }
      }

      if (!consumed) {
        if (write !== i) this.projectiles[write] = p;
        write++;
      }
    }
    this.projectiles.length = write;
  }

  /** Reverse a spore orb into a fast friendly projectile along the player aim. */
  private deflectProjectile(p: EnemyProjectile): void {
    let dx = this.engine.aimX;
    let dy = this.engine.aimY;
    const len = Math.hypot(dx, dy);
    if (len < 0.001) {
      dx = 0;
      dy = 1;
    } else {
      dx /= len;
      dy /= len;
    }

    this.friendly.push({
      x: p.x,
      y: p.y,
      vx: dx * FRIENDLY_PROJECTILE_SPEED,
      vy: dy * FRIENDLY_PROJECTILE_SPEED,
      life: FRIENDLY_PROJECTILE_LIFE,
      maxLife: FRIENDLY_PROJECTILE_LIFE,
      damage: DEFLECT_DAMAGE,
      radius: FRIENDLY_PROJECTILE_RADIUS,
    });
    this.spawnClashSpark(this.engine.playerPos.x, this.engine.playerPos.y, p.x, p.y);
    this.engine.onParrySuccess();
    this.engine.triggerCameraPunch(-dx, -dy, 0.22);
    this.engine.playClang();
  }

  private updateFriendlyProjectiles(dt: number): void {
    const fadeDrag = Math.exp(-9.0 * dt);
    let write = 0;
    for (let i = 0; i < this.friendly.length; i++) {
      const f = this.friendly[i];
      let consumed = false;

      if (f.fading) {
        f.vx *= fadeDrag;
        f.vy *= fadeDrag;
        f.x += f.vx * dt;
        f.y += f.vy * dt;
        f.fadeTimer = (f.fadeTimer ?? 0) - dt;
        if (f.fadeTimer <= 0) consumed = true;
      } else {
        f.x += f.vx * dt;
        f.y += f.vy * dt;
        f.life -= dt;

        if (f.life <= 0) {
          consumed = true;
        } else if (this.engine.collision.overlaps(f.x, f.y, f.radius * 0.5)) {
          f.fading = true;
          f.fadeDuration = 0.22;
          f.fadeTimer = 0.22;
          f.vx *= 0.2;
          f.vy *= 0.2;
        } else {
          for (let eIdx = 0; eIdx < this.enemies.length; eIdx++) {
            const enemy = this.enemies[eIdx];
            if (enemy.roninInvuln !== undefined && enemy.roninInvuln > 0) continue;
            const archetype = AssetRegistry.getEnemyArchetype(enemy.assetId);
            const d = Math.hypot(enemy.x - f.x, enemy.y - f.y);
            if (d < archetype.radius + f.radius) {
              enemy.hp -= f.damage;
              enemy.hitFlashTimer = ENEMY_HIT_FLASH_DURATION;
              // A deflected crescent briefly interrupts the Ronin's rhythm.
              if (enemy.assetId === 'the_ronin') {
                enemy.staggerTimer = Math.max(enemy.staggerTimer, 0.35);
                enemy.vx = 0;
                enemy.vy = 0;
              }
              f.fading = true;
              f.fadeDuration = 0.22;
              f.fadeTimer = 0.22;
              f.vx *= 0.16;
              f.vy *= 0.16;
              break;
            }
          }
        }
      }

      if (!consumed) {
        if (write !== i) this.friendly[write] = f;
        write++;
      }
    }
    this.friendly.length = write;
  }

  /** Fast deterministic PRNG step (zero allocations) for radial spark jitter. */
  private nextSparkRand(): number {
    let x = (this.sparkSeed = (this.sparkSeed + 0x6d2b79f5) | 0);
    x = Math.imul(x ^ (x >>> 15), 1 | x);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  }

  /**
   * Emit a parry ring flash + radial burst of short bright sparks centered on the
   * blade clash midpoint using pre-allocated pools (zero heap allocations).
   */
  public spawnClashSpark(px: number, py: number, ex: number, ey: number): void {
    const mx = (px + ex) * 0.5;
    const my = (py + ey) * 0.5;

    // 1. Parry ring slot.
    let ringSlot = this.clashes[0];
    let oldestRingAge = -1;
    for (let i = 0; i < this.clashes.length; i++) {
      const c = this.clashes[i];
      if (!c.active) {
        ringSlot = c;
        break;
      }
      if (c.age > oldestRingAge) {
        oldestRingAge = c.age;
        ringSlot = c;
      }
    }
    ringSlot.active = true;
    ringSlot.x = mx;
    ringSlot.y = my;
    ringSlot.age = 0;

    // 2. Radial burst of crisp metallic sparks.
    const baseAngle = this.nextSparkRand() * Math.PI * 2;
    for (let s = 0; s < PARRY_BURST_COUNT; s++) {
      let sparkSlot = this.parrySparks[0];
      let oldestSparkAge = -1;
      for (let i = 0; i < this.parrySparks.length; i++) {
        const sp = this.parrySparks[i];
        if (!sp.active) {
          sparkSlot = sp;
          break;
        }
        if (sp.age > oldestSparkAge) {
          oldestSparkAge = sp.age;
          sparkSlot = sp;
        }
      }
      const ang =
        baseAngle +
        (s / PARRY_BURST_COUNT) * Math.PI * 2 +
        (this.nextSparkRand() - 0.5) * 0.34;
      const speed = 5.5 + this.nextSparkRand() * 6.0;
      sparkSlot.active = true;
      sparkSlot.kind = 'parry';
      sparkSlot.x = mx;
      sparkSlot.y = my;
      sparkSlot.h = 1.0 + (this.nextSparkRand() - 0.5) * 0.22;
      sparkSlot.vx = Math.cos(ang) * speed;
      sparkSlot.vy = Math.sin(ang) * speed;
      sparkSlot.vh = 1.4 + this.nextSparkRand() * 3.4;
      sparkSlot.age = 0;
      sparkSlot.life = 0.17 + this.nextSparkRand() * 0.11;
      sparkSlot.len = 0.26 + this.nextSparkRand() * 0.22;
    }
  }

  /**
   * Emit a directional burst of 5-7 high-contrast impact sparks from the exact blade-contact
   * midpoint spraying outward along the swing direction (reuses pre-allocated spark pool, zero allocs).
   */
  public spawnHitSparks(
    originX: number,
    originY: number,
    originH: number,
    dirX: number,
    dirY: number,
    count = 6,
  ): void {
    const baseAngle = Math.atan2(dirY, dirX);
    for (let s = 0; s < count; s++) {
      let sparkSlot = this.parrySparks[0];
      let oldestSparkAge = -1;
      for (let i = 0; i < this.parrySparks.length; i++) {
        const sp = this.parrySparks[i];
        if (!sp.active) {
          sparkSlot = sp;
          break;
        }
        if (sp.age > oldestSparkAge) {
          oldestSparkAge = sp.age;
          sparkSlot = sp;
        }
      }
      const spreadNorm = count > 1 ? s / (count - 1) - 0.5 : 0;
      const ang = baseAngle + spreadNorm * 0.96 + (this.nextSparkRand() - 0.5) * 0.24;
      const speed = 6.8 + this.nextSparkRand() * 5.2;
      sparkSlot.active = true;
      sparkSlot.kind = 'hit';
      sparkSlot.x = originX;
      sparkSlot.y = originY;
      sparkSlot.h = originH + (this.nextSparkRand() - 0.5) * 0.16;
      sparkSlot.vx = Math.cos(ang) * speed;
      sparkSlot.vy = Math.sin(ang) * speed;
      sparkSlot.vh = 1.2 + this.nextSparkRand() * 3.0;
      sparkSlot.age = 0;
      sparkSlot.life = 0.13 + this.nextSparkRand() * 0.08;
      sparkSlot.len = 0.34 + this.nextSparkRand() * 0.22;
    }
  }

  /** Age and retire clash rings in-place (zero allocations). */
  private updateClashes(dt: number): void {
    for (let i = 0; i < this.clashes.length; i++) {
      const c = this.clashes[i];
      if (!c.active) continue;
      c.age += dt;
      if (c.age >= CLASH_SPARK_DURATION) {
        c.active = false;
      }
    }
  }

  /** Advance pre-allocated radial parry sparks with crisp air drag + gravity (zero allocations). */
  private updateParrySparks(dt: number): void {
    let drag = -1;
    for (let i = 0; i < this.parrySparks.length; i++) {
      const sp = this.parrySparks[i];
      if (!sp.active) continue;
      if (drag < 0) drag = Math.exp(-6.5 * dt);
      sp.age += dt;
      if (sp.age >= sp.life) {
        sp.active = false;
        continue;
      }
      sp.x += sp.vx * dt;
      sp.y += sp.vy * dt;
      sp.h = Math.max(0.06, sp.h + sp.vh * dt);
      sp.vx *= drag;
      sp.vy *= drag;
      sp.vh -= 14.0 * dt;
    }
  }

  /** Age and retire shockwave rings in-place (zero allocations). */
  private updateShockwaves(dt: number): void {
    for (let i = 0; i < this.shockwaves.length; i++) {
      const s = this.shockwaves[i];
      if (!s.active) continue;
      s.age += dt;
      if (s.age >= s.life) {
        s.active = false;
      }
    }
  }

  private hitPlayer(enemy: Enemy, archetype: EnemyArchetype): void {
    const moveDamage = enemy.bossController?.currentMove?.damage;
    const damage = moveDamage !== undefined ? moveDamage : (enemy.damageOverride ?? archetype.damage);
    if (damage <= 0) return;
    if (!this.engine.stats.takeDamage(damage)) return;

    const dx = this.engine.playerPos.x - enemy.x;
    const dy = this.engine.playerPos.y - enemy.y;
    const d = Math.hypot(dx, dy);
    const nx = d > 0.0001 ? dx / d : 0;
    const ny = d > 0.0001 ? dy / d : 1;
    const roninKnockback =
      enemy.bossController?.activeMoveKnockbackImpulse ||
      (enemy.bossController?.def.id === 'ronin' ? 35.0 : 0);
    if (roninKnockback > 0) {
      // Heavy steel knockback impulse (~4.9-5.85 units away from Ronin, resolved cleanly via CollisionSystem).
      this.engine.applyPlayerPushback(nx * roninKnockback, ny * roninKnockback);
    } else {
      this.engine.applyPlayerKnockback(nx * PLAYER_KNOCKBACK, ny * PLAYER_KNOCKBACK);
    }
    this.engine.triggerShake(0.25);
  }
}
