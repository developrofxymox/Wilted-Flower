import type { Enemy } from '../core/EnemyManager';
import type { FanParryMode, HazardPool } from '../combat/HazardPool';
import type { RigAnimationState } from '../rendering/ArticulatedRig';

export type BossAttackKind =
  | 'arc'
  | 'thrust'
  | 'slam_ring'
  | 'bramble'
  | 'radial_burst'
  | 'fan_volley'
  | 'spiral_barrage'
  | 'double_spiral'
  | 'sweeping_wall'
  | 'multi_beam'
  | 'lane_web'
  | 'meteor_shower'
  | 'leap_slam'
  | 'dash_slash'
  | 'pushback_pulse'
  | 'backstep_dash';

export interface BossComboBranch {
  moveId: string;
  weight: number;
  minPhase?: number;
  maxRange?: number;
}

export type BossWeaponKind =
  | 'greatsword'
  | 'broken_greatsword'
  | 'crescent_shears'
  | 'halberd'
  | 'cleaver'
  | 'staff'
  | 'spear'
  | 'odachi';

export type BossControllerState =
  | 'standoff'
  | 'ready_beat'
  | 'idle'
  | 'chase'
  | 'windup'
  | 'active'
  | 'recovery'
  | 'phase_shift'
  | 'stagger';

export interface BossMoveDef {
  id: string;
  minPhase: number;
  maxPhase?: number;
  minRange: number;
  maxRange: number;
  weight: number;
  windup: number;
  active: number;
  recovery: number;
  /** Signed movement speed along aim direction (negative = agile retreat / backstep). */
  lungeSpeed: number;
  attackKind: BossAttackKind;
  parryable: boolean;
  chainTo?: string;
  /** Minimum phase index required to follow `chainTo` (defaults to 0). */
  chainMinPhase?: number;
  /** Optional dynamic combo follow-up branches rolled at the end of `active` (zero allocations). */
  branches?: readonly BossComboBranch[];
  /** Probability of branching into `branches` in Phase 1 (boosted +0.20 in Phase 2/3). */
  branchChance?: number;
  /** Marks this move as an agile gap-closer used to punish kiting (`dist > 9.5` for `> 1.7s`). */
  isGapCloser?: boolean;
  /** Marks this move as a reactive punisher triggered when the player drinks a healing flask. */
  isFlaskPunisher?: boolean;
  /** Width of a `'sweeping_wall'` projectile line in world units. */
  wallWidth?: number;
  /** Primary electric-cyan parryable orb index inside a `'sweeping_wall'`. */
  wallParryIndex?: number;
  /** Optional secondary electric-cyan parryable orb index inside a `'sweeping_wall'`. */
  wallSecondParryIndex?: number;
  /** If true, `'bramble'` spawns its timed snare ring directly around the player's position. */
  brambleCenterOnPlayer?: boolean;
  /** If true, early windup pulses crimson before snapping to silver-amber in the final 0.26s parry cue. */
  crimsonToAmberFlash?: boolean;
  bulletCount?: number;
  bulletSpeed?: number;
  spreadRad?: number;
  parryEveryN?: number;
  fanParryMode?: FanParryMode;
  postureOnDeflect?: number;
  damage?: number;
  hitRadius?: number;
  ringMaxRadius?: number;
  brambleRadius?: number;
  brambleCount?: number;
  brambleActiveTime?: number;
  /** Angular offset in radians from player vector (e.g. zigzag graze dash / feint side-step). */
  dashAngleOffset?: number;
  /** If true (and `phaseIndex >= beamMinPhase`), leaves a delayed golden light-beam trail along thrust vector. */
  spawnBeamTrail?: boolean;
  beamMinPhase?: number;
  /** Explicit Souls-style post-attack punish window duration (0.95s-1.35s, uninterruptible). */
  punishRecovery?: number;
  /** Number of staggered telegraphed beam strikes for `'multi_beam'` (default 4). */
  beamCount?: number;
  /** Delay in seconds between stamped beam telegraphs during `'multi_beam'` (default 0.26s). */
  beamInterval?: number;
  /** Telegraph duration before each `'multi_beam'` strike detonates (default 1.58s; 1.45s-1.75s). */
  beamTelegraphTime?: number;
  /** Corridor width of each `'multi_beam'` lane in world units (default 1.75). */
  beamWidth?: number;
  /** Corridor length of each `'multi_beam'` or `'lane_web'` lane in world units (default 18.0 / 22.0). */
  beamLength?: number;
  /** Number of criss-crossing lanes for `'lane_web'` (4 to 8, plus 1 lane aimed through the player). */
  laneCount?: number;
  /** Number of staggered stacking meteors for `'meteor_shower'` (e.g. 10 in P2, 16 in P3). */
  meteorCount?: number;
  /** Delay in seconds between stamped meteor telegraphs during `'meteor_shower'` (default 0.14s). */
  meteorInterval?: number;
  /** Impact radius of each meteor circle during `'meteor_shower'` (default 2.15). */
  meteorRadius?: number;
  /** Telegraph duration before each meteor lance impacts (default 1.20s). */
  meteorTelegraphTime?: number;
  /** If true, places a telegraphed ground circle at the target landing spot during windup before slam_ring impact. */
  plungeTelegraph?: boolean;
  zoneColorHex?: number;
}

export interface BossPhaseDef {
  thresholdHpRatio: number;
  phaseName: string;
  dialogueLine: string;
  moveSpeedMult: number;
  attackRateMult: number;
  enableBulletHell?: boolean;
  /** Constricts the outer N units of the boss clearing with a glowing perimeter hazard ring. */
  constrictArenaInset?: number;
}

export interface BossArchetypeDef {
  id: string;
  displayName: string;
  barTitle: string;
  openingLine: string;
  shrineOpeningLine?: string;
  /** 2-line pre-fight standoff dialogue displayed upon entering the boss arena. */
  preFightDialogue: readonly [string, string];
  /** Optional alternate 2-line pre-fight dialogue (e.g. Level 3 Ronin shrine stone discovered). */
  shrinePreFightDialogue?: readonly [string, string];
  maxHp: number;
  maxPosture: number;
  scale: number;
  baseSpeed: number;
  aggroRange: number;
  primaryColor: number;
  trimColor: number;
  /** High-contrast vibrant blade/edge hex color (clamped <= 1.05 luma). */
  weaponColor: number;
  /** Optional glowing blade core hex color (e.g. Pale Sovereign's gold core). */
  weaponCoreColor?: number;
  weaponKind: BossWeaponKind;
  phases: readonly BossPhaseDef[];
  moves: readonly BossMoveDef[];
}

export interface BossCombatContext {
  playerX: number;
  playerZ: number;
  foundRoninShrine: boolean;
  hazardPool: HazardPool;
  onOpeningLine: (speaker: string, line: string) => void;
  onStandoffLine: (speaker: string, line: string) => void;
  onStandoffEnd: () => void;
  onStandoffReadyBeat: (x: number, z: number) => void;
  onStandoffCombatStart: (enemy: Enemy) => void;
  onPhaseShiftPulse: (x: number, z: number, speaker: string, line: string) => void;
  onStaggerTriggered: (x: number, z: number) => void;
}

const PHASE_SHIFT_DURATION = 0.85;
const STAGGER_DURATION = 1.6;
const STAGGER_DAMAGE_MULT = 1.5;
const POSTURE_DECAY_DELAY = 5.5;
const POSTURE_DECAY_RATIO_PER_SEC = 0.08;
const SPIRAL_STEP_INTERVAL = 0.085;
const SPIRAL_RAD_PER_STEP = 0.44;
const DOUBLE_SPIRAL_STEP_INTERVAL = 0.145;
const DOUBLE_SPIRAL_RAD_PER_STEP = 0.34;
const KITING_RANGE_THRESHOLD = 9.5;
const KITING_TRIGGER_SECONDS = 1.7;
const PUNISH_COOLDOWN_SECONDS = 2.6;

// Swing zenith hit/parry window (widened earlier before zenith and later after zenith for crisp visual sync).
const ZENITH_PARRY_START = 0.24;
const ZENITH_PARRY_END = 0.74;
const ZENITH_DAMAGE_START = 0.52;
const ZENITH_UNPARRYABLE_START = 0.42;

// Close-range anti-hug AI constants (Task 2).
const CLOSE_RANGE_THRESHOLD = 4.8;
const CLOSE_RANGE_TRIGGER_SECONDS = 3.2;
const PUSHBACK_COOLDOWN_SECONDS = 5.2;
/** Smooth ~6.5-unit pushback velocity (resolved cleanly through CollisionSystem). */
const PUSHBACK_RING_IMPULSE = 42.0;

// Center-arena standoff & pre-fight dialogue constants (Task 3).
const STANDOFF_LINE_HOLD_SECONDS = 2.8;
const STANDOFF_READY_BEAT_SECONDS = 0.45;

/** Pre-allocated synthetic non-damaging AOE pushback pulse shared across all bosses. */
const BOSS_PUSHBACK_PULSE_MOVE: BossMoveDef = {
  id: '__pushback_pulse',
  minPhase: 0,
  minRange: 0,
  maxRange: 6.2,
  weight: 0,
  windup: 0.42,
  active: 0.24,
  recovery: 0.20,
  lungeSpeed: 0,
  attackKind: 'pushback_pulse',
  parryable: false,
  damage: 0,
  hitRadius: 0,
  ringMaxRadius: 8.4,
  zoneColorHex: 0xe6f0ff,
};

/** Pre-allocated synthetic agile backstep-dash (6-8 units) shared across all bosses. */
const BOSS_BACKSTEP_DASH_MOVE: BossMoveDef = {
  id: '__backstep_dash',
  minPhase: 0,
  minRange: 0,
  maxRange: 10.5,
  weight: 0,
  windup: 0.18,
  active: 0.28,
  recovery: 0.14,
  lungeSpeed: -26.0,
  attackKind: 'backstep_dash',
  parryable: false,
  damage: 0,
  hitRadius: 0,
};

/**
 * Reusable data-driven multi-phase boss state machine (zero per-frame allocations).
 * Drives opening standoff captions, phase transitions (0.85s invulnerable knockback
 * pulse + non-blocking mid-fight dialogue + optional arena perimeter constriction),
 * posture accumulation & 1.6s Stagger vulnerability (1.5x incoming damage),
 * weighted move selection with `chainTo` combos, and `HazardPool` bullet-hell emission.
 */
export class BossController {
  public readonly def: BossArchetypeDef;

  private phaseIndex = 0;
  private state: BossControllerState = 'standoff';
  private stateTimer = 0;
  private stateDuration = 0;
  private posture = 0;
  private timeSincePostureHit = 0;
  private activeMove: BossMoveDef | null = null;
  private activeMoveHitRadius = 0;
  private moveFired = false;
  private moveHitConsumed = false;
  private hasSpokenOpening = false;
  private standoffDialogueActive = false;
  private standoffLineIndex = 0;
  private standoffLineTimer = 0;
  private spiralAngle = 0;
  private spiralAngleCCW = 0;
  private spiralAccum = 0;
  private spiralStepCount = 0;
  private inPunishWindow = false;
  private multiBeamRemaining = 0;
  private multiBeamAccum = 0;
  private multiBeamStamped = 0;
  private multiBeamBaseAngle = 0;
  private meteorRemaining = 0;
  private meteorAccum = 0;
  private meteorSpawned = 0;
  private meteorSeedAngle = 0;
  private prevPlayerX = 0;
  private prevPlayerZ = 0;
  private hasPrevPlayerPos = false;
  private playerVelX = 0;
  private playerVelZ = 0;
  private kitingTimer = 0;
  private closeRangeTimer = 0;
  private consecutiveMeleeCount = 0;
  private pushbackCooldown = 0;
  private postSpacingBias: 'none' | 'backstep_volley' | 'dash_attack' = 'none';
  private pendingFlaskPunish = false;
  private punishCooldown = 0;
  private aimDirX = 0;
  private aimDirZ = 1;
  private arenaX = 0;
  private arenaZ = 0;
  private arenaRadius = 16.0;
  private arenaConstricted = false;
  private rngState: number;

  constructor(def: BossArchetypeDef, seed = 1337) {
    this.def = def;
    this.rngState = (seed ^ 0x9e3779b9) >>> 0;
  }

  public setArenaBounds(x: number, z: number, radius: number): void {
    this.arenaX = x;
    this.arenaZ = z;
    this.arenaRadius = Math.max(8, radius);
  }

  public get arenaCenterX(): number {
    return this.arenaX;
  }

  public get arenaCenterZ(): number {
    return this.arenaZ;
  }

  public get arenaRadiusVal(): number {
    return this.arenaRadius;
  }

  public get currentPhaseIndex(): number {
    return this.phaseIndex;
  }

  public get currentPhase(): BossPhaseDef {
    return this.def.phases[this.phaseIndex] ?? this.def.phases[0];
  }

  public get currentState(): BossControllerState {
    return this.state;
  }

  public get currentMove(): BossMoveDef | null {
    return this.activeMove;
  }

  public get currentPosture(): number {
    return this.posture;
  }

  public get postureRatio(): number {
    return this.def.maxPosture > 0 ? Math.min(1, this.posture / this.def.maxPosture) : 0;
  }

  /** Normalized 0..1 remaining stagger window (drives pulsing white posture bar during Stagger). */
  public get staggerRatio(): number {
    if (this.state !== 'stagger' || this.stateDuration <= 0) return 0;
    return Math.max(0, Math.min(1, this.stateTimer / this.stateDuration));
  }

  public get isInvulnerable(): boolean {
    return this.state === 'phase_shift';
  }

  public get isStaggered(): boolean {
    return this.state === 'stagger';
  }

  /** True during an explicit Souls-style post-attack punish window (relaxed pose, never interrupted). */
  public get isInPunishWindow(): boolean {
    return this.state === 'recovery' && this.inPunishWindow;
  }

  /** Exact posture damage per clean melee parry so 2 parries reliably trigger the 1.6s Stagger. */
  public get meleeParryPostureDamage(): number {
    return Math.ceil(this.def.maxPosture / 2);
  }

  /** Default posture damage per deflected cyan projectile (~0.40 * maxPosture -> 2-3 deflections stagger). */
  public get deflectPostureDamage(): number {
    return Math.round(this.def.maxPosture * 0.40);
  }

  /** True while the boss stands poised at arena center before standoff dialogue starts. */
  public get isWaitingAtCenter(): boolean {
    return this.state === 'standoff' && !this.standoffDialogueActive;
  }

  /** True while the boss is in pre-fight standoff or drawing its weapon. */
  public get isInStandoff(): boolean {
    return this.state === 'standoff' || this.state === 'ready_beat';
  }

  /** True strictly while the 2-line pre-fight standoff dialogue is active (E/Space advances). */
  public get isInStandoffDialogue(): boolean {
    return this.state === 'standoff' && this.standoffDialogueActive;
  }

  /** Normalized 0..1 progress through the current active swing/attack window. */
  public get activeProgress(): number {
    if (this.state !== 'active' || this.stateDuration <= 0) return 0;
    return Math.max(0, Math.min(1, 1 - this.stateTimer / this.stateDuration));
  }

  /** True when the blade is crossing the player at the swing zenith (0.35..0.65). */
  public get isMeleeZenithParryWindow(): boolean {
    if (this.state !== 'active' || this.moveHitConsumed || this.activeMoveHitRadius <= 0.05) {
      return false;
    }
    const p = this.activeProgress;
    return p >= ZENITH_PARRY_START && p <= ZENITH_PARRY_END;
  }

  /** True when an unparried blade reaches zenith impact (0.50..0.65 parryable, 0.42..0.65 unparryable). */
  public get isMeleeZenithDamageWindow(): boolean {
    if (this.state !== 'active' || this.moveHitConsumed || this.activeMoveHitRadius <= 0.05) {
      return false;
    }
    const p = this.activeProgress;
    const minP = this.isCurrentMoveParryable ? ZENITH_DAMAGE_START : ZENITH_UNPARRYABLE_START;
    return p >= minP && p <= ZENITH_PARRY_END;
  }

  public get isCurrentMoveParryable(): boolean {
    return this.activeMove ? this.activeMove.parryable : true;
  }

  public get isCurrentMoveCrimsonToAmber(): boolean {
    return this.activeMove?.crimsonToAmberFlash === true;
  }

  /** True when executing a high-spectacle crimson-gold cast (`lane_web` or `meteor_shower`). */
  public get isCurrentMoveCrimsonGoldCast(): boolean {
    const k = this.activeMove?.attackKind;
    return k === 'lane_web' || k === 'meteor_shower';
  }

  /** Notify the boss that the player just drank a healing flask so it can queue a punisher. */
  public notifyPlayerFlask(): void {
    if (
      this.state === 'standoff' ||
      this.state === 'ready_beat' ||
      this.state === 'idle' ||
      this.state === 'stagger' ||
      this.state === 'phase_shift'
    ) {
      return;
    }
    this.pendingFlaskPunish = true;
  }

  public get isMoveHitConsumed(): boolean {
    return this.moveHitConsumed;
  }

  /** Mark the opening line as already delivered (e.g. after pre-fight standoff). */
  public markOpeningSpoken(): void {
    this.hasSpokenOpening = true;
  }

  /** Resolve the boss's 2-line pre-fight dialogue (respects Level 3 Buried Shrine flag). */
  public getPreFightDialogue(foundRoninShrine: boolean): readonly [string, string] {
    if (foundRoninShrine && this.def.shrinePreFightDialogue) {
      return this.def.shrinePreFightDialogue;
    }
    return this.def.preFightDialogue;
  }

  /** Resolve the boss's opening standoff line (respects Level 3 Buried Shrine flag). */
  public getOpeningLine(foundRoninShrine: boolean): string {
    if (foundRoninShrine && this.def.shrineOpeningLine) {
      return this.def.shrineOpeningLine;
    }
    return this.def.openingLine;
  }

  /** Advance the 2-line pre-fight standoff dialogue (called by timer or player pressing E/Space). */
  public advanceStandoffDialogue(enemy: Enemy, ctx: BossCombatContext): boolean {
    if (this.state !== 'standoff' || !this.standoffDialogueActive) return false;
    const lines = this.getPreFightDialogue(ctx.foundRoninShrine);
    this.standoffLineIndex += 1;
    if (this.standoffLineIndex < lines.length) {
      this.standoffLineTimer = STANDOFF_LINE_HOLD_SECONDS;
      ctx.onStandoffLine(this.def.displayName, lines[this.standoffLineIndex]);
      return true;
    }
    // Final line finished -> hide caption and enter the 0.45s weapon-draw ready beat!
    this.standoffDialogueActive = false;
    this.hasSpokenOpening = true;
    this.state = 'ready_beat';
    this.stateDuration = STANDOFF_READY_BEAT_SECONDS;
    this.stateTimer = STANDOFF_READY_BEAT_SECONDS;
    enemy.state = 'pre_fight';
    enemy.vx = 0;
    enemy.vy = 0;
    ctx.onStandoffEnd();
    ctx.onStandoffReadyBeat(enemy.x, enemy.y);
    return true;
  }

  /**
   * Immediately cancel standoff dialogue and snap into active combat when the player
   * lands an opening strike on Levels 1, 2, 4, or 5.
   */
  public interruptStandoffToCombat(enemy: Enemy, ctx: BossCombatContext): void {
    if (!this.isInStandoff) return;
    this.standoffDialogueActive = false;
    this.hasSpokenOpening = true;
    this.state = 'chase';
    this.stateTimer = 0;
    this.stateDuration = 0;
    enemy.state = 'chase';
    ctx.onStandoffEnd();
    ctx.onStandoffCombatStart(enemy);
  }

  /** Incoming damage multiplier: 0 during invulnerable phase shift, 1.5x while staggered, 1.0x otherwise. */
  public getIncomingDamageMultiplier(): number {
    if (this.state === 'phase_shift') return 0;
    if (this.state === 'stagger') return STAGGER_DAMAGE_MULT;
    return 1.0;
  }

  /** Mark a melee strike as having landed on the player so it cannot double-hit within one active window. */
  public consumeActiveMeleeHit(): void {
    this.moveHitConsumed = true;
  }

  /** Reset controller cleanly for a fresh encounter / retry. */
  public reset(): void {
    this.phaseIndex = 0;
    this.state = 'standoff';
    this.stateTimer = 0;
    this.stateDuration = 0;
    this.posture = 0;
    this.timeSincePostureHit = 0;
    this.activeMove = null;
    this.activeMoveHitRadius = 0;
    this.moveFired = false;
    this.moveHitConsumed = false;
    this.hasSpokenOpening = false;
    this.standoffDialogueActive = false;
    this.standoffLineIndex = 0;
    this.standoffLineTimer = 0;
    this.spiralAngle = 0;
    this.spiralAngleCCW = 0;
    this.spiralAccum = 0;
    this.spiralStepCount = 0;
    this.inPunishWindow = false;
    this.multiBeamRemaining = 0;
    this.multiBeamAccum = 0;
    this.multiBeamStamped = 0;
    this.multiBeamBaseAngle = 0;
    this.meteorRemaining = 0;
    this.meteorAccum = 0;
    this.meteorSpawned = 0;
    this.meteorSeedAngle = 0;
    this.prevPlayerX = 0;
    this.prevPlayerZ = 0;
    this.hasPrevPlayerPos = false;
    this.playerVelX = 0;
    this.playerVelZ = 0;
    this.kitingTimer = 0;
    this.closeRangeTimer = 0;
    this.consecutiveMeleeCount = 0;
    this.pushbackCooldown = 0;
    this.postSpacingBias = 'none';
    this.pendingFlaskPunish = false;
    this.punishCooldown = 0;
    this.arenaConstricted = false;
  }

  /**
   * Handle a successful player melee parry against the boss's current parryable move:
   * negates this hit's active hitbox (preserving multi-hit combo chains unless posture breaks)
   * and applies posture damage.
   */
  public onMeleeAttackParried(
    postureAmount: number,
    enemy: Enemy,
    sourceX: number,
    sourceZ: number,
    ctx?: BossCombatContext,
  ): boolean {
    this.moveHitConsumed = true;
    enemy.attackHitRadius = 0;
    const effectivePosture = Math.max(postureAmount, this.meleeParryPostureDamage);
    const broke = this.addPostureDamage(effectivePosture, enemy, sourceX, sourceZ, ctx);
    if (!broke) {
      // Crisp micro-shove on parried steel while preserving rhythmic combo follow-ups.
      const dx = enemy.x - sourceX;
      const dz = enemy.y - sourceZ;
      const d = Math.hypot(dx, dz);
      const nx = d > 0.0001 ? dx / d : 0;
      const nz = d > 0.0001 ? dz / d : 1;
      enemy.kbx += nx * 8.0;
      enemy.kby += nz * 8.0;
    }
    return broke;
  }

  /**
   * Accumulate posture damage from melee parries or deflected cyan projectiles.
   * Crossing `maxPosture` triggers the 1.6s vulnerable Stagger state (1.5x damage).
   */
  public addPostureDamage(
    amount: number,
    enemy: Enemy,
    sourceX: number,
    sourceZ: number,
    ctx?: BossCombatContext,
  ): boolean {
    if (amount <= 0 || this.state === 'phase_shift' || this.state === 'stagger') {
      return false;
    }
    this.posture += amount;
    this.timeSincePostureHit = 0;

    if (this.posture >= this.def.maxPosture) {
      this.posture = 0;
      this.state = 'stagger';
      this.stateDuration = STAGGER_DURATION;
      this.stateTimer = STAGGER_DURATION;
      this.activeMove = null;
      this.moveFired = false;
      this.moveHitConsumed = true;
      this.inPunishWindow = false;
      this.multiBeamRemaining = 0;
      this.meteorRemaining = 0;

      enemy.staggerTimer = Math.max(enemy.staggerTimer, STAGGER_DURATION);
      enemy.state = 'idle';
      enemy.attackHitRadius = 0;
      enemy.vx = 0;
      enemy.vy = 0;

      const dx = enemy.x - sourceX;
      const dz = enemy.y - sourceZ;
      const d = Math.hypot(dx, dz);
      const nx = d > 0.0001 ? dx / d : 0;
      const nz = d > 0.0001 ? dz / d : 1;
      enemy.kbx += nx * 18;
      enemy.kby += nz * 18;

      ctx?.onStaggerTriggered(enemy.x, enemy.y);
      return true;
    }
    return false;
  }

  /** Fill an ArticulatedRig animation pose state matching every boss move kind (zero allocations). */
  public fillRigAnimState(out: { state: RigAnimationState; progress: number }): void {
    const dur = this.stateDuration > 0 ? this.stateDuration : 0.4;
    const u = Math.max(0, Math.min(1, 1 - this.stateTimer / dur));

    if (this.state === 'standoff') {
      out.state = 'idle';
      out.progress = 0;
      return;
    }
    if (this.state === 'ready_beat') {
      // Crisp 0.45s weapon-draw guard flourish before combat begins.
      out.state = 'parry';
      out.progress = u;
      return;
    }
    if (this.state === 'stagger') {
      out.state = 'stagger';
      out.progress = u;
      return;
    }
    if (this.state === 'phase_shift') {
      out.state = 'phase_shift';
      out.progress = u;
      return;
    }

    const kind = this.activeMove?.attackKind;
    if (this.state === 'windup') {
      if (kind === 'pushback_pulse') {
        out.state = 'phase_shift';
        out.progress = u * 0.35;
      } else if (kind === 'backstep_dash') {
        out.state = 'dash';
        out.progress = u * 0.25;
      } else if (kind === 'slam_ring' || kind === 'leap_slam') {
        out.state = 'slam';
        out.progress = u * 0.38;
      } else if (kind === 'thrust') {
        out.state = 'thrust';
        out.progress = u * 0.30;
      } else if (
        kind === 'radial_burst' ||
        kind === 'fan_volley' ||
        kind === 'spiral_barrage' ||
        kind === 'double_spiral' ||
        kind === 'sweeping_wall' ||
        kind === 'multi_beam' ||
        kind === 'lane_web' ||
        kind === 'meteor_shower'
      ) {
        out.state = 'spiral_cast';
        out.progress = u * 0.25;
      } else {
        // Coils smoothly back to the peak of windup (0.23) for arc & dash_slash.
        out.state = 'slash';
        out.progress = u * 0.23;
      }
      return;
    }

    if (this.state === 'active') {
      if (kind === 'pushback_pulse') {
        out.state = 'phase_shift';
        out.progress = 0.35 + u * 0.65;
      } else if (kind === 'backstep_dash') {
        out.state = 'dash';
        out.progress = 0.25 + u * 0.75;
      } else if (kind === 'slam_ring' || kind === 'leap_slam') {
        out.state = 'slam';
        out.progress = 0.38 + u * 0.32;
      } else if (kind === 'thrust') {
        out.state = 'thrust';
        out.progress = 0.30 + u * 0.38;
      } else if (
        kind === 'radial_burst' ||
        kind === 'fan_volley' ||
        kind === 'spiral_barrage' ||
        kind === 'double_spiral' ||
        kind === 'sweeping_wall' ||
        kind === 'multi_beam' ||
        kind === 'lane_web' ||
        kind === 'meteor_shower'
      ) {
        out.state = 'spiral_cast';
        out.progress = 0.25 + u * 0.75;
      } else {
        // Sweeps cleanly across the 0.23..0.54 active arc so u = 0.50 is exact zenith!
        out.state = 'slash';
        out.progress = 0.23 + u * 0.31;
      }
      return;
    }

    if (this.state === 'recovery') {
      out.state = this.inPunishWindow ? 'punish_recover' : 'idle';
      out.progress = u;
      return;
    }

    out.state = this.state === 'chase' ? 'run' : 'idle';
    out.progress = 0;
  }

  /** Advance the boss state machine for one frame (zero allocations). */
  public update(
    dt: number,
    enemy: Enemy,
    baseSpeed: number,
    aggroRange: number,
    ctx: BossCombatContext,
  ): void {
    // 1. Check HP threshold for next phase transition (supports 2-phase and 3-phase bosses).
    const nextPhaseIdx = this.phaseIndex + 1;
    if (
      nextPhaseIdx < this.def.phases.length &&
      this.state !== 'phase_shift' &&
      this.state !== 'standoff' &&
      this.state !== 'ready_beat'
    ) {
      const nextPhase = this.def.phases[nextPhaseIdx];
      const hpRatio = enemy.maxHp > 0 ? enemy.hp / enemy.maxHp : 0;
      if (hpRatio <= nextPhase.thresholdHpRatio) {
        this.beginPhaseShift(nextPhaseIdx, enemy, ctx);
        return;
      }
    }

    // 2. Gradual posture decay: after 3.8s without posture damage, drain at 8% of maxPosture/s.
    if (this.posture > 0 && this.state !== 'stagger') {
      this.timeSincePostureHit += dt;
      if (this.timeSincePostureHit >= POSTURE_DECAY_DELAY) {
        const decayPerSec = this.def.maxPosture * POSTURE_DECAY_RATIO_PER_SEC;
        this.posture = Math.max(0, this.posture - decayPerSec * dt);
      }
    }

    if (this.punishCooldown > 0) {
      this.punishCooldown = Math.max(0, this.punishCooldown - dt);
    }
    if (this.pushbackCooldown > 0) {
      this.pushbackCooldown = Math.max(0, this.pushbackCooldown - dt);
    }

    // Guard against non-finite positions or timers so the boss state machine can never lock or poison NaN.
    if (!Number.isFinite(enemy.x) || !Number.isFinite(enemy.y)) {
      enemy.x = this.arenaX;
      enemy.y = this.arenaZ;
      enemy.vx = 0;
      enemy.vy = 0;
      enemy.kbx = 0;
      enemy.kby = 0;
    }
    if (!Number.isFinite(this.stateTimer)) {
      this.stateTimer = 0;
    }

    // Track smoothed player movement vector (zero allocations) for leading meteor barrages.
    if (Number.isFinite(ctx.playerX) && Number.isFinite(ctx.playerZ)) {
      if (this.hasPrevPlayerPos && dt > 0.0001) {
        const rawVx = (ctx.playerX - this.prevPlayerX) / dt;
        const rawVz = (ctx.playerZ - this.prevPlayerZ) / dt;
        if (Number.isFinite(rawVx) && Number.isFinite(rawVz)) {
          const clampedVx = Math.max(-18, Math.min(18, rawVx));
          const clampedVz = Math.max(-18, Math.min(18, rawVz));
          const blend = Math.min(1, dt * 10);
          this.playerVelX += (clampedVx - this.playerVelX) * blend;
          this.playerVelZ += (clampedVz - this.playerVelZ) * blend;
        }
      }
      this.prevPlayerX = ctx.playerX;
      this.prevPlayerZ = ctx.playerZ;
      this.hasPrevPlayerPos = true;
    }

    const dx = ctx.playerX - enemy.x;
    const dz = ctx.playerZ - enemy.y;
    const rawDist = Math.hypot(dx, dz);
    const dist = Number.isFinite(rawDist) ? rawDist : 0;
    const nx = rawDist > 0.0001 ? dx / rawDist : 0;
    const nz = rawDist > 0.0001 ? dz / rawDist : 1;
    const phase = this.currentPhase;
    const rateMult = Math.max(0.25, phase.attackRateMult);
    const allowBulletHell = phase.enableBulletHell === true;

    // Track kiting & close-range melee hugging timers during active combat (paused during punish windows).
    if (
      this.state !== 'standoff' &&
      this.state !== 'ready_beat' &&
      this.state !== 'idle' &&
      this.state !== 'phase_shift' &&
      this.state !== 'stagger' &&
      !this.inPunishWindow
    ) {
      if (dist > KITING_RANGE_THRESHOLD) {
        this.kitingTimer += dt;
      } else {
        this.kitingTimer = Math.max(0, this.kitingTimer - dt * 2.0);
      }

      if (dist <= CLOSE_RANGE_THRESHOLD) {
        this.closeRangeTimer += dt;
      } else {
        this.closeRangeTimer = Math.max(0, this.closeRangeTimer - dt * 1.8);
      }
    }

    switch (this.state) {
      case 'standoff': {
        enemy.vx = 0;
        enemy.vy = 0;
        enemy.attackHitRadius = 0;
        enemy.state = 'pre_fight';
        const distToArena = Math.hypot(ctx.playerX - this.arenaX, ctx.playerZ - this.arenaZ);
        if (!this.standoffDialogueActive) {
          if (distToArena <= this.arenaRadius + 1.0) {
            const lines = this.getPreFightDialogue(ctx.foundRoninShrine);
            this.standoffDialogueActive = true;
            this.standoffLineIndex = 0;
            this.standoffLineTimer = STANDOFF_LINE_HOLD_SECONDS;
            ctx.onStandoffLine(this.def.displayName, lines[0]);
          }
        } else {
          this.standoffLineTimer -= dt;
          if (this.standoffLineTimer <= 0) {
            this.advanceStandoffDialogue(enemy, ctx);
          }
        }
        break;
      }

      case 'ready_beat': {
        enemy.vx = 0;
        enemy.vy = 0;
        enemy.attackHitRadius = 0;
        enemy.state = 'pre_fight';
        this.stateTimer -= dt;
        if (this.stateTimer <= 0) {
          this.state = 'chase';
          enemy.state = 'chase';
          ctx.onStandoffCombatStart(enemy);
        }
        break;
      }

      case 'phase_shift': {
        enemy.vx = 0;
        enemy.vy = 0;
        enemy.state = 'phase_transition';
        this.stateTimer -= dt;
        enemy.stateTimer = Math.max(0, this.stateTimer);
        if (this.stateTimer <= 0) {
          this.state = 'chase';
          enemy.state = 'chase';
        }
        break;
      }

      case 'stagger': {
        enemy.vx = 0;
        enemy.vy = 0;
        enemy.state = 'idle';
        this.stateTimer -= dt;
        enemy.staggerTimer = Math.max(0, this.stateTimer);
        if (this.stateTimer <= 0) {
          this.state = 'chase';
          enemy.state = 'chase';
        }
        break;
      }

      case 'idle': {
        enemy.vx = 0;
        enemy.vy = 0;
        enemy.state = 'idle';
        // Re-engage once player returns inside the arena threshold.
        const distToArena = Math.hypot(ctx.playerX - this.arenaX, ctx.playerZ - this.arenaZ);
        if (distToArena <= this.arenaRadius + 1.5) {
          this.state = 'chase';
          enemy.state = 'chase';
          if (!this.hasSpokenOpening) {
            this.hasSpokenOpening = true;
            const line = this.getOpeningLine(ctx.foundRoninShrine);
            if (line) {
              ctx.onOpeningLine(this.def.displayName, line);
            }
          }
        }
        break;
      }

      case 'chase': {
        const distToArena = Math.hypot(ctx.playerX - this.arenaX, ctx.playerZ - this.arenaZ);
        if (distToArena > Math.max(this.arenaRadius + 9.0, aggroRange * 1.9)) {
          this.state = 'idle';
          enemy.state = 'idle';
          enemy.vx = 0;
          enemy.vy = 0;
          this.kitingTimer = 0;
          this.closeRangeTimer = 0;
          this.consecutiveMeleeCount = 0;
          this.postSpacingBias = 'none';
          this.pendingFlaskPunish = false;
          break;
        }
        // Post-pushback / spacing rotation: immediately follow with backstep-volley or wide dash-attack.
        if (this.postSpacingBias !== 'none') {
          const bias = this.postSpacingBias;
          this.postSpacingBias = 'none';
          if (bias === 'backstep_volley') {
            if (dist < 6.2) {
              this.startMoveWindup(BOSS_BACKSTEP_DASH_MOVE, enemy, nx, nz, rateMult, ctx, false);
              break;
            }
            const volley = this.pickSpacingVolleyMove(allowBulletHell);
            if (volley) {
              this.startMoveWindup(volley, enemy, nx, nz, rateMult, ctx, false);
              break;
            }
          } else {
            const dashAtk = this.pickDashAttackMove(allowBulletHell);
            if (dashAtk) {
              this.startMoveWindup(dashAtk, enemy, nx, nz, rateMult, ctx, false);
              break;
            }
          }
        }
        if (
          this.punishCooldown <= 0 &&
          (this.pendingFlaskPunish || this.kitingTimer > KITING_TRIGGER_SECONDS)
        ) {
          const punisher = this.pickPunisherMove(dist, this.pendingFlaskPunish, allowBulletHell);
          if (punisher) {
            this.pendingFlaskPunish = false;
            this.kitingTimer = 0;
            this.punishCooldown = PUNISH_COOLDOWN_SECONDS;
            this.startMoveWindup(punisher, enemy, nx, nz, rateMult, ctx, false);
            break;
          }
        }
        // Close-range anti-hug AI: after 2 consecutive short melee exchanges OR >3.2s hugging close,
        // trigger a non-damaging AOE pushback pulse (or backstep-volley / dash-attack instead of a 3rd short swing).
        if (
          dist <= CLOSE_RANGE_THRESHOLD + 0.5 &&
          (this.consecutiveMeleeCount >= 2 || this.closeRangeTimer > CLOSE_RANGE_TRIGGER_SECONDS)
        ) {
          this.consecutiveMeleeCount = 0;
          this.closeRangeTimer = 0;
          if (this.pushbackCooldown <= 0 && (this.nextRand() < 0.65 || dist <= 3.6)) {
            this.pushbackCooldown = PUSHBACK_COOLDOWN_SECONDS;
            this.postSpacingBias = this.nextRand() < 0.52 ? 'backstep_volley' : 'dash_attack';
            this.startMoveWindup(BOSS_PUSHBACK_PULSE_MOVE, enemy, nx, nz, rateMult, ctx, false);
            break;
          }
          // Instead of a 3rd short swing, rotate into backstep-dash -> volley OR wide dash-attack.
          if (this.nextRand() < 0.52) {
            this.startMoveWindup(BOSS_BACKSTEP_DASH_MOVE, enemy, nx, nz, rateMult, ctx, false);
            break;
          }
          const dashAtk = this.pickDashAttackMove(allowBulletHell);
          if (dashAtk) {
            this.startMoveWindup(dashAtk, enemy, nx, nz, rateMult, ctx, false);
            break;
          }
        }
        const chosen = this.pickWeightedMove(dist, allowBulletHell);
        if (chosen) {
          this.startMoveWindup(chosen, enemy, nx, nz, rateMult, ctx, false);
        } else {
          const moveSpeed = baseSpeed * phase.moveSpeedMult;
          enemy.vx = nx * moveSpeed;
          enemy.vy = nz * moveSpeed;
          enemy.state = 'chase';
        }
        break;
      }

      case 'windup': {
        enemy.vx = 0;
        enemy.vy = 0;
        enemy.attackHitRadius = 0;
        enemy.state = 'telegraph';
        this.stateTimer -= dt;
        enemy.stateTimer = Math.max(0, this.stateTimer);
        if (this.stateTimer <= 0) {
          if (this.activeMove) {
            this.enterMoveActive(this.activeMove, enemy, nx, nz, rateMult, ctx);
          } else {
            this.state = 'chase';
            enemy.state = 'chase';
          }
        }
        break;
      }

      case 'active': {
        const move = this.activeMove;
        enemy.state = 'attack';
        this.stateTimer -= dt;
        enemy.stateTimer = Math.max(0, this.stateTimer);

        // Sync melee hitbox strictly to the swing zenith/apex (0.35..0.65, centered at 0.50).
        if (this.activeMoveHitRadius > 0.05 && !this.moveHitConsumed) {
          const ap = this.activeProgress;
          enemy.attackHitRadius =
            ap >= ZENITH_PARRY_START && ap <= ZENITH_PARRY_END ? this.activeMoveHitRadius : 0;
        } else {
          enemy.attackHitRadius = 0;
        }

        if (move) {
          if (move.attackKind === 'spiral_barrage') {
            this.tickSpiralBarrage(dt, move, enemy, ctx);
          } else if (move.attackKind === 'double_spiral') {
            this.tickDoubleSpiral(dt, move, enemy, ctx);
          } else if (move.attackKind === 'multi_beam') {
            this.tickMultiBeam(dt, move, enemy, ctx);
          } else if (move.attackKind === 'meteor_shower') {
            this.tickMeteorShower(dt, move, enemy, ctx);
          }
        }

        if (this.stateTimer <= 0) {
          // Immediately follow pushback_pulse or backstep_dash with a ranged volley or wide dash-attack!
          if (move?.attackKind === 'pushback_pulse') {
            const bias = this.postSpacingBias;
            this.postSpacingBias = 'none';
            if (bias === 'backstep_volley') {
              if (dist < 6.4) {
                this.startMoveWindup(BOSS_BACKSTEP_DASH_MOVE, enemy, nx, nz, rateMult, ctx, true);
                break;
              }
              const volley = this.pickSpacingVolleyMove(allowBulletHell);
              if (volley) {
                this.startMoveWindup(volley, enemy, nx, nz, rateMult, ctx, true);
                break;
              }
            } else {
              const dashAtk = this.pickDashAttackMove(allowBulletHell);
              if (dashAtk) {
                this.startMoveWindup(dashAtk, enemy, nx, nz, rateMult, ctx, true);
                break;
              }
            }
          } else if (move?.attackKind === 'backstep_dash') {
            const volley = this.pickSpacingVolleyMove(allowBulletHell);
            if (volley) {
              this.startMoveWindup(volley, enemy, nx, nz, rateMult, ctx, true);
              break;
            }
          }

          // Dynamic combo branching / feints (zero allocations): Phase 2/3 boosts branch probability +20%.
          if (move?.branches && move.branches.length > 0) {
            const baseChance = move.branchChance ?? 0.55;
            const effChance = Math.min(0.95, baseChance + (this.phaseIndex >= 1 ? 0.20 : 0));
            if (this.nextRand() < effChance) {
              const branched = this.pickBranchMove(move.branches, dist, allowBulletHell);
              if (branched) {
                this.startMoveWindup(branched, enemy, nx, nz, rateMult, ctx, true);
                break;
              }
            }
          }
          if (move?.chainTo && this.phaseIndex >= (move.chainMinPhase ?? 0)) {
            const nextMove = this.findMoveById(move.chainTo);
            if (nextMove) {
              this.startMoveWindup(nextMove, enemy, nx, nz, rateMult, ctx, true);
              break;
            }
          }
          // Preserve full Souls-style punish windows on high-commitment moves; tighten only light neutral recovery in P2/P3.
          const defaultPunish =
            move?.attackKind === 'meteor_shower'
              ? 1.35
              : move?.attackKind === 'lane_web'
                ? 1.20
                : undefined;
          const punishRec = move?.punishRecovery ?? defaultPunish;
          const isPunish = punishRec !== undefined && punishRec > 0;
          const phaseCadenceMult = this.phaseIndex >= 2 ? 0.65 : this.phaseIndex === 1 ? 0.75 : 1.0;
          const rec = isPunish
            ? punishRec
            : ((move ? move.recovery : 0.62) * phaseCadenceMult) / rateMult;
          this.state = 'recovery';
          this.inPunishWindow = isPunish;
          this.stateDuration = rec;
          this.stateTimer = rec;
          this.activeMove = null;
          this.activeMoveHitRadius = 0;
          this.moveHitConsumed = true;
          this.multiBeamRemaining = 0;
          this.meteorRemaining = 0;
          enemy.state = 'recover';
          enemy.stateTimer = rec;
          enemy.attackHitRadius = 0;
          enemy.vx = 0;
          enemy.vy = 0;
        }
        break;
      }

      case 'recovery': {
        enemy.vx = 0;
        enemy.vy = 0;
        enemy.attackHitRadius = 0;
        enemy.state = 'recover';
        this.stateTimer -= dt;
        enemy.stateTimer = Math.max(0, this.stateTimer);

        // Allow reactive flask / kiting punishers to interrupt the final 40% of light recovery,
        // NEVER during an explicit Souls-style post-attack punish window!
        if (
          !this.inPunishWindow &&
          this.punishCooldown <= 0 &&
          this.stateDuration > 0 &&
          this.stateTimer <= this.stateDuration * 0.40 &&
          (this.pendingFlaskPunish || this.kitingTimer > KITING_TRIGGER_SECONDS)
        ) {
          const punisher = this.pickPunisherMove(dist, this.pendingFlaskPunish, allowBulletHell);
          if (punisher) {
            this.pendingFlaskPunish = false;
            this.kitingTimer = 0;
            this.punishCooldown = PUNISH_COOLDOWN_SECONDS;
            this.startMoveWindup(punisher, enemy, nx, nz, rateMult, ctx, false);
            break;
          }
        }

        if (this.stateTimer <= 0) {
          this.inPunishWindow = false;
          this.state = dist <= aggroRange * 1.6 ? 'chase' : 'idle';
          enemy.state = this.state;
        }
        break;
      }
    }
  }

  private beginPhaseShift(newPhaseIndex: number, enemy: Enemy, ctx: BossCombatContext): void {
    this.phaseIndex = newPhaseIndex;
    this.state = 'phase_shift';
    this.stateDuration = PHASE_SHIFT_DURATION;
    this.stateTimer = PHASE_SHIFT_DURATION;
    this.activeMove = null;
    this.activeMoveHitRadius = 0;
    this.moveFired = false;
    this.moveHitConsumed = true;
    this.inPunishWindow = false;
    this.multiBeamRemaining = 0;
    this.meteorRemaining = 0;
    this.posture = 0;
    this.kitingTimer = 0;
    this.closeRangeTimer = 0;
    this.consecutiveMeleeCount = 0;
    this.postSpacingBias = 'none';
    this.pendingFlaskPunish = false;

    enemy.state = 'phase_transition';
    enemy.stateTimer = PHASE_SHIFT_DURATION;
    enemy.staggerTimer = 0;
    enemy.attackHitRadius = 0;
    enemy.vx = 0;
    enemy.vy = 0;

    ctx.hazardPool.clearHostileProjectiles();
    ctx.hazardPool.spawnShockwaveRing(enemy.x, enemy.y, 10.5, 12.0, 0.75, 0, this.def.trimColor);

    const phase = this.def.phases[newPhaseIndex];

    // Optional outer Sunlit Haze Arena Ring constriction (Pale Sovereign Phase 3 — Noon Unbound).
    if (phase.constrictArenaInset && phase.constrictArenaInset > 0 && !this.arenaConstricted) {
      this.arenaConstricted = true;
      const safeRadius = Math.max(6.5, this.arenaRadius - phase.constrictArenaInset);
      ctx.hazardPool.setArenaRingHazard(
        true,
        this.arenaX,
        this.arenaZ,
        safeRadius,
        this.arenaRadius,
        14,
        0xffe494,
      );
    }

    const speaker = phase.phaseName
      ? `${this.def.displayName} — ${phase.phaseName}`
      : this.def.displayName;
    ctx.onPhaseShiftPulse(enemy.x, enemy.y, speaker, phase.dialogueLine);
  }

  private startMoveWindup(
    move: BossMoveDef,
    enemy: Enemy,
    nx: number,
    nz: number,
    rateMult: number,
    ctx: BossCombatContext,
    isChained: boolean,
  ): void {
    const windup = Math.max(0.16, move.windup / rateMult);
    this.activeMove = move;
    this.activeMoveHitRadius = 0;
    this.moveFired = false;
    this.moveHitConsumed = false;
    this.inPunishWindow = false;
    this.multiBeamRemaining = 0;
    this.meteorRemaining = 0;
    this.state = 'windup';
    this.stateDuration = windup;
    this.stateTimer = windup;
    this.aimDirX = nx;
    this.aimDirZ = nz;

    // Track consecutive neutral close-range melee exchanges for spacing pushbacks / dash variety.
    if (!isChained) {
      const isShortMelee =
        (move.attackKind === 'arc' || move.attackKind === 'thrust') && move.maxRange <= 8.5;
      if (isShortMelee) {
        this.consecutiveMeleeCount += 1;
      } else {
        this.consecutiveMeleeCount = 0;
      }
    }

    enemy.state = 'telegraph';
    enemy.stateTimer = windup;
    enemy.telegraphDuration = windup;
    enemy.attackHitRadius = 0;
    enemy.vx = 0;
    enemy.vy = 0;
    enemy.kbx = -nx * 2.8;
    enemy.kby = -nz * 2.8;

    // Vaulting Plunge pre-telegraphs a golden landing circle at the player's position during windup.
    if (move.plungeTelegraph) {
      ctx.hazardPool.spawnGroundCircle(
        ctx.playerX,
        ctx.playerZ,
        move.brambleRadius ?? 2.8,
        windup,
        0.35,
        move.damage ?? 22,
        move.zoneColorHex ?? 0xffd268,
      );
    }
  }

  private enterMoveActive(
    move: BossMoveDef,
    enemy: Enemy,
    nx: number,
    nz: number,
    rateMult: number,
    ctx: BossCombatContext,
  ): void {
    let activeDur = Math.max(0.14, move.active / rateMult);
    if (move.attackKind === 'multi_beam') {
      const count = Math.max(1, move.beamCount ?? 4);
      const interval = Math.max(0.12, move.beamInterval ?? 0.26);
      activeDur = Math.max(move.active, (count - 1) * interval + 0.14);
    } else if (move.attackKind === 'meteor_shower') {
      const count = Math.max(1, move.meteorCount ?? 10);
      const interval = Math.max(0.08, move.meteorInterval ?? 0.14);
      activeDur = Math.max(move.active, (count - 1) * interval + 0.18);
    }
    this.state = 'active';
    this.stateDuration = activeDur;
    this.stateTimer = activeDur;
    this.moveHitConsumed = false;
    this.activeMoveHitRadius = 0;
    enemy.state = 'attack';
    enemy.stateTimer = activeDur;
    enemy.attackDuration = activeDur;
    // Never fire melee contact at activeProgress = 0.0; zenith window opens at 0.35..0.65.
    enemy.attackHitRadius = 0;

    // Apply optional angular offset for zigzag dashes & feint steps.
    const offset = move.dashAngleOffset ?? 0;
    let moveX = nx;
    let moveZ = nz;
    if (offset !== 0) {
      const c = Math.cos(offset);
      const s = Math.sin(offset);
      moveX = nx * c - nz * s;
      moveZ = nx * s + nz * c;
    }
    this.aimDirX = moveX;
    this.aimDirZ = moveZ;

    const aimAngle = Math.atan2(nz, nx);
    const dmg = move.damage ?? enemy.damageOverride ?? 20;

    if (move.attackKind === 'pushback_pulse') {
      enemy.vx = 0;
      enemy.vy = 0;
      if (!this.moveFired) {
        this.moveFired = true;
        // Expanding silver-white wind/shockwave ring: 0 damage, smooth ~6.5u player pushback.
        ctx.hazardPool.spawnShockwaveRing(
          enemy.x,
          enemy.y,
          move.ringMaxRadius ?? 8.4,
          16.5,
          1.1,
          0,
          move.zoneColorHex ?? 0xe6f0ff,
          PUSHBACK_RING_IMPULSE,
        );
      }
      return;
    }

    if (move.attackKind === 'backstep_dash') {
      // Backstep 6-8 units away from the player, steering tangentially if near the arena rim.
      let retX = -nx;
      let retZ = -nz;
      const projX = enemy.x + retX * 6.5 - this.arenaX;
      const projZ = enemy.y + retZ * 6.5 - this.arenaZ;
      const maxR = Math.max(5.5, this.arenaRadius - 2.2);
      if (projX * projX + projZ * projZ > maxR * maxR) {
        // Blend tangentially around arena center so the boss never pins itself into the wall.
        const toCX = this.arenaX - enemy.x;
        const toCZ = this.arenaZ - enemy.y;
        const toCLen = Math.hypot(toCX, toCZ);
        const cDirX = toCLen > 0.0001 ? toCX / toCLen : 0;
        const cDirZ = toCLen > 0.0001 ? toCZ / toCLen : 1;
        const perpX = -nz;
        const perpZ = nx;
        const side = perpX * toCX + perpZ * toCZ >= 0 ? 1 : -1;
        retX = perpX * side * 0.8 + cDirX * 0.6;
        retZ = perpZ * side * 0.8 + cDirZ * 0.6;
        const rLen = Math.hypot(retX, retZ);
        if (rLen > 0.0001) {
          retX /= rLen;
          retZ /= rLen;
        } else {
          retX = 0;
          retZ = 1;
        }
      }
      const speedMag = Math.abs(move.lungeSpeed) || 26.0;
      enemy.vx = retX * speedMag;
      enemy.vy = retZ * speedMag;
      return;
    }

    if (move.attackKind === 'arc' || move.attackKind === 'thrust' || move.attackKind === 'dash_slash') {
      this.activeMoveHitRadius =
        move.hitRadius ??
        (move.attackKind === 'arc' ? 2.5 : move.attackKind === 'dash_slash' ? 2.3 : 1.85);
      enemy.vx = moveX * move.lungeSpeed;
      enemy.vy = moveZ * move.lungeSpeed;

      // Delayed golden light-beam trail along thrust / spear-charge vector.
      if (move.spawnBeamTrail && this.phaseIndex >= (move.beamMinPhase ?? 1)) {
        const beamLen = 9.5;
        const rotY = Math.atan2(moveX, -moveZ);
        ctx.hazardPool.spawnGroundLine(
          enemy.x + moveX * (beamLen * 0.45),
          enemy.y + moveZ * (beamLen * 0.45),
          rotY,
          1.45,
          beamLen,
          0.62,
          0.42,
          Math.round(dmg * 0.8),
          move.zoneColorHex ?? 0xffe084,
        );
      }
      return;
    }

    // Non-melee hazard emitters set zenith melee contact radius only when lunging forward.
    this.activeMoveHitRadius = move.lungeSpeed > 2.0 ? (move.hitRadius ?? 1.6) : 0;
    enemy.vx = moveX * move.lungeSpeed;
    enemy.vy = moveZ * move.lungeSpeed;

    if (this.moveFired) return;
    this.moveFired = true;

    if (move.attackKind === 'slam_ring' || move.attackKind === 'leap_slam') {
      ctx.hazardPool.spawnShockwaveRing(
        enemy.x,
        enemy.y,
        move.ringMaxRadius ?? 12.0,
        9.6,
        0.72,
        dmg,
        move.zoneColorHex ?? this.def.trimColor,
      );
    } else if (move.attackKind === 'bramble') {
      const count = Math.max(1, move.brambleCount ?? 1);
      const activeTime = move.brambleActiveTime ?? 5.5;
      const radius = move.brambleRadius ?? 2.15;
      const colorHex = move.zoneColorHex ?? 0x98b85c;
      if (count === 1) {
        ctx.hazardPool.spawnGroundCircle(ctx.playerX, ctx.playerZ, radius, 0.65, activeTime, dmg, colorHex);
      } else if (move.brambleCenterOnPlayer) {
        // Snare ring directly around the player's position (flask/kiting punisher).
        ctx.hazardPool.spawnGroundCircle(ctx.playerX, ctx.playerZ, radius, 0.58, activeTime, dmg, colorHex);
        const ringCount = count - 1;
        const step = (Math.PI * 2) / Math.max(1, ringCount);
        for (let i = 0; i < ringCount; i++) {
          const ang = aimAngle + i * step;
          ctx.hazardPool.spawnGroundCircle(
            ctx.playerX + Math.cos(ang) * (radius * 1.45),
            ctx.playerZ + Math.sin(ang) * (radius * 1.45),
            radius * 0.86,
            0.66,
            activeTime,
            dmg,
            colorHex,
          );
        }
      } else {
        // Fan out 2-3 Blight Brambles across the retreating arc between boss and player.
        const perpX = -nz;
        const perpZ = nx;
        const midX = (enemy.x + ctx.playerX) * 0.5;
        const midZ = (enemy.y + ctx.playerZ) * 0.5;
        const half = (count - 1) * 0.5;
        for (let i = 0; i < count; i++) {
          const span = (i - half) * 3.1;
          const fwdBias = Math.abs(i - half) * 0.9;
          ctx.hazardPool.spawnGroundCircle(
            midX + perpX * span + nx * fwdBias,
            midZ + perpZ * span + nz * fwdBias,
            radius,
            0.65,
            activeTime,
            dmg,
            colorHex,
          );
        }
      }
    } else if (move.attackKind === 'radial_burst') {
      ctx.hazardPool.spawnRadialBurst(
        enemy.x,
        enemy.y,
        move.bulletCount ?? 12,
        move.bulletSpeed ?? 8.4,
        aimAngle,
        move.parryEveryN ?? 4,
        dmg,
        enemy.id,
        move.postureOnDeflect ?? this.deflectPostureDamage,
      );
    } else if (move.attackKind === 'fan_volley') {
      const parrySpec = move.fanParryMode ?? (move.parryable ? 'center' : 'none');
      ctx.hazardPool.spawnFanVolley(
        enemy.x,
        enemy.y,
        aimAngle,
        move.spreadRad ?? 0.95,
        move.bulletCount ?? 5,
        move.bulletSpeed ?? 9.2,
        parrySpec,
        dmg,
        enemy.id,
        move.postureOnDeflect ?? this.deflectPostureDamage,
      );
    } else if (move.attackKind === 'sweeping_wall') {
      const count = move.bulletCount ?? 7;
      const parryIdx = move.wallParryIndex ?? Math.floor(count / 2);
      const secondIdx = move.wallSecondParryIndex ?? -1;
      ctx.hazardPool.spawnSweepingWall(
        enemy.x,
        enemy.y,
        aimAngle,
        move.wallWidth ?? 9.2,
        count,
        move.bulletSpeed ?? 8.4,
        parryIdx,
        secondIdx,
        dmg,
        enemy.id,
        move.postureOnDeflect ?? this.deflectPostureDamage,
      );
    } else if (move.attackKind === 'spiral_barrage') {
      this.spiralAngle = aimAngle;
      this.spiralAccum = SPIRAL_STEP_INTERVAL;
      this.spiralStepCount = 0;
    } else if (move.attackKind === 'double_spiral') {
      this.spiralAngle = aimAngle;
      this.spiralAngleCCW = aimAngle + Math.PI * 0.5;
      this.spiralAccum = DOUBLE_SPIRAL_STEP_INTERVAL;
      this.spiralStepCount = 0;
    } else if (move.attackKind === 'multi_beam') {
      const count = Math.max(1, move.beamCount ?? 4);
      const interval = Math.max(0.12, move.beamInterval ?? 0.26);
      this.multiBeamRemaining = count;
      this.multiBeamStamped = 0;
      this.multiBeamAccum = interval;
      this.multiBeamBaseAngle = aimAngle;
      enemy.vx = 0;
      enemy.vy = 0;
    } else if (move.attackKind === 'lane_web') {
      // Stamp a crisp criss-cross web of telegraphed AOE lanes across the arena
      // PLUS 1 lane aimed directly through the player's current spot.
      const laneCount = Math.max(4, Math.min(8, move.laneCount ?? 5));
      const laneLen = move.beamLength ?? Math.max(21.0, this.arenaRadius * 1.9);
      const laneWidth = move.beamWidth ?? 1.55;
      const telegraph = move.beamTelegraphTime ?? 1.55;
      const colorHex = move.zoneColorHex ?? this.def.weaponColor;
      const baseAngle = aimAngle + (this.nextRand() - 0.5) * 0.45;
      ctx.hazardPool.spawnCrissCrossLanes(
        this.arenaX,
        this.arenaZ,
        laneCount,
        laneLen,
        laneWidth,
        baseAngle,
        telegraph,
        colorHex,
        dmg,
      );
      const aimedRotY = Math.atan2(nx, -nz);
      ctx.hazardPool.spawnGroundLine(
        ctx.playerX,
        ctx.playerZ,
        aimedRotY,
        laneWidth,
        laneLen,
        telegraph,
        0.24,
        dmg,
        colorHex,
      );
      enemy.vx = 0;
      enemy.vy = 0;
    } else if (move.attackKind === 'meteor_shower') {
      const count = Math.max(1, move.meteorCount ?? 10);
      const interval = Math.max(0.08, move.meteorInterval ?? 0.14);
      this.meteorRemaining = count;
      this.meteorSpawned = 0;
      this.meteorAccum = interval;
      this.meteorSeedAngle = aimAngle + this.nextRand() * Math.PI * 2;
      enemy.vx = 0;
      enemy.vy = 0;
    }
  }

  private tickSpiralBarrage(
    dt: number,
    move: BossMoveDef,
    enemy: Enemy,
    ctx: BossCombatContext,
  ): void {
    this.spiralAccum += dt;
    const parryEvery = move.parryEveryN ?? 5;
    const dmg = move.damage ?? 12;
    const speed = move.bulletSpeed ?? 8.0;
    while (this.spiralAccum >= SPIRAL_STEP_INTERVAL) {
      this.spiralAccum -= SPIRAL_STEP_INTERVAL;
      const isParryable = parryEvery > 0 && this.spiralStepCount % parryEvery === 0;
      ctx.hazardPool.spawnSpiralStep(
        enemy.x,
        enemy.y,
        this.spiralAngle,
        speed,
        isParryable,
        dmg,
        enemy.id,
        move.postureOnDeflect ?? this.deflectPostureDamage,
      );
      this.spiralAngle += SPIRAL_RAD_PER_STEP;
      this.spiralStepCount += 1;
    }
  }

  private tickDoubleSpiral(
    dt: number,
    move: BossMoveDef,
    enemy: Enemy,
    ctx: BossCombatContext,
  ): void {
    this.spiralAccum += dt;
    const parryEvery = move.parryEveryN ?? 4;
    const dmg = move.damage ?? 13;
    const speed = move.bulletSpeed ?? 7.8;
    while (this.spiralAccum >= DOUBLE_SPIRAL_STEP_INTERVAL) {
      this.spiralAccum -= DOUBLE_SPIRAL_STEP_INTERVAL;
      const isParryable = parryEvery > 0 && this.spiralStepCount % parryEvery === 0;
      ctx.hazardPool.spawnDoubleSpiralStep(
        enemy.x,
        enemy.y,
        this.spiralAngle,
        this.spiralAngleCCW,
        speed,
        isParryable,
        dmg,
        enemy.id,
        move.postureOnDeflect ?? this.deflectPostureDamage,
      );
      this.spiralAngle += DOUBLE_SPIRAL_RAD_PER_STEP;
      this.spiralAngleCCW -= DOUBLE_SPIRAL_RAD_PER_STEP;
      this.spiralStepCount += 1;
    }
  }

  /**
   * Rapidly stamp `beamCount` (3-5) telegraphed multi-point beam strikes at `beamInterval` apart,
   * alternating between locking onto the player's current position and flanking angled lanes
   * across the arena (zero allocations).
   */
  private tickMultiBeam(
    dt: number,
    move: BossMoveDef,
    enemy: Enemy,
    ctx: BossCombatContext,
  ): void {
    if (this.multiBeamRemaining <= 0) return;
    const interval = Math.max(0.12, move.beamInterval ?? 0.26);
    const telegraph = move.beamTelegraphTime ?? 1.58;
    const width = move.beamWidth ?? 1.75;
    const length = move.beamLength ?? 18.0;
    const dmg = move.damage ?? enemy.damageOverride ?? 20;
    const colorHex = move.zoneColorHex ?? this.def.weaponColor;

    this.multiBeamAccum += dt;
    while (this.multiBeamAccum >= interval && this.multiBeamRemaining > 0) {
      this.multiBeamAccum -= interval;
      const idx = this.multiBeamStamped;
      this.multiBeamStamped += 1;
      this.multiBeamRemaining -= 1;

      const toPx = ctx.playerX - enemy.x;
      const toPz = ctx.playerZ - enemy.y;
      const toPLen = Math.hypot(toPx, toPz);
      const liveAngle = toPLen > 0.001 ? Math.atan2(toPz, toPx) : this.multiBeamBaseAngle;

      let centerX: number;
      let centerZ: number;
      let dirX: number;
      let dirZ: number;

      if (idx % 2 === 0) {
        // Even strikes lock directly through the player's live position.
        const ang = idx === 0 ? liveAngle : liveAngle + (idx % 4 === 2 ? 0.24 : -0.24);
        dirX = Math.cos(ang);
        dirZ = Math.sin(ang);
        centerX = ctx.playerX;
        centerZ = ctx.playerZ;
      } else {
        // Odd strikes cut across flanking angled lanes near the player to encourage double-dash weaving.
        const side = idx % 4 === 1 ? 1 : -1;
        const ang = liveAngle + side * (Math.PI * 0.34);
        dirX = Math.cos(ang);
        dirZ = Math.sin(ang);
        const perpX = -Math.sin(liveAngle);
        const perpZ = Math.cos(liveAngle);
        const flankOffset = side * 2.6;
        centerX = ctx.playerX * 0.65 + this.arenaX * 0.35 + perpX * flankOffset;
        centerZ = ctx.playerZ * 0.65 + this.arenaZ * 0.35 + perpZ * flankOffset;
      }

      const offX = centerX - this.arenaX;
      const offZ = centerZ - this.arenaZ;
      const offD = Math.hypot(offX, offZ);
      const maxOff = Math.max(4.0, this.arenaRadius * 0.65);
      if (offD > maxOff) {
        const s = maxOff / offD;
        centerX = this.arenaX + offX * s;
        centerZ = this.arenaZ + offZ * s;
      }

      const rotY = Math.atan2(dirX, -dirZ);
      ctx.hazardPool.spawnBeamStrike(
        centerX,
        centerZ,
        rotY,
        width,
        length,
        telegraph,
        0.22,
        dmg,
        colorHex,
      );
    }
  }

  /**
   * Rapidly stack `meteorCount` (10 to 16) overlapping/staggered meteor telegraphs at
   * `meteorInterval` (`0.14s`) apart—alternating between leading the player's movement
   * vector and blanketing the sanctum in a golden-angle spiral so rings pile up and
   * detonate in a rolling cascade of impacts (zero heap allocations).
   */
  private tickMeteorShower(
    dt: number,
    move: BossMoveDef,
    enemy: Enemy,
    ctx: BossCombatContext,
  ): void {
    if (this.meteorRemaining <= 0) return;
    const totalCount = Math.max(1, move.meteorCount ?? 10);
    const interval = Math.max(0.08, move.meteorInterval ?? 0.14);
    const radius = move.meteorRadius ?? 2.15;
    const telegraph = move.meteorTelegraphTime ?? 1.20;
    const dmg = move.damage ?? enemy.damageOverride ?? 21;
    const colorHex = move.zoneColorHex ?? 0xffcf66;
    const safeArenaR = this.arenaConstricted
      ? Math.max(5.5, this.arenaRadius - 3.8)
      : Math.max(6.5, this.arenaRadius - 1.6);
    const blanketSlots = Math.max(1, Math.floor(totalCount * 0.5));

    this.meteorAccum += dt;
    while (this.meteorAccum >= interval && this.meteorRemaining > 0) {
      this.meteorAccum -= interval;
      const idx = this.meteorSpawned;
      this.meteorSpawned += 1;
      this.meteorRemaining -= 1;

      let targetX: number;
      let targetZ: number;

      if (idx % 2 === 0) {
        // Even meteors lead the player's live movement vector to force curve/double-dash reads.
        const leadSec = idx === 0 ? 0.25 : idx % 4 === 0 ? 0.42 : 0.70;
        const jitterAng = this.meteorSeedAngle + idx * 2.399963;
        const jitterR = idx === 0 ? 0 : 0.72;
        targetX = ctx.playerX + this.playerVelX * leadSec + Math.cos(jitterAng) * jitterR;
        targetZ = ctx.playerZ + this.playerVelZ * leadSec + Math.sin(jitterAng) * jitterR;
      } else {
        // Odd meteors blanket the sanctum evenly along a golden-angle spiral with crisp dodge gaps.
        const bIdx = idx >> 1;
        const frac = (bIdx + 0.5) / blanketSlots;
        const ringR = safeArenaR * (0.24 + 0.70 * Math.sqrt(Math.min(1, frac)));
        const ang = this.meteorSeedAngle + bIdx * 2.399963;
        targetX = this.arenaX + Math.cos(ang) * ringR;
        targetZ = this.arenaZ + Math.sin(ang) * ringR;
      }

      // Clamp target cleanly inside the playable sanctum (respecting Phase 3 sunlit constriction).
      const offX = targetX - this.arenaX;
      const offZ = targetZ - this.arenaZ;
      const offD = Math.hypot(offX, offZ);
      if (offD > safeArenaR && offD > 0.0001) {
        const s = safeArenaR / offD;
        targetX = this.arenaX + offX * s;
        targetZ = this.arenaZ + offZ * s;
      }

      ctx.hazardPool.spawnMeteor(targetX, targetZ, radius, telegraph, colorHex, dmg);
    }
  }

  /** Zero-allocation weighted roll over a move's dynamic combo `branches`. */
  private pickBranchMove(
    branches: readonly BossComboBranch[],
    dist: number,
    allowBulletHell: boolean,
  ): BossMoveDef | null {
    let totalWeight = 0;
    for (let i = 0; i < branches.length; i++) {
      const b = branches[i];
      if (this.phaseIndex < (b.minPhase ?? 0)) continue;
      if (b.maxRange !== undefined && dist > b.maxRange) continue;
      const target = this.findMoveById(b.moveId);
      if (!target || !this.isBulletHellAllowed(target, allowBulletHell)) continue;
      totalWeight += b.weight;
    }
    if (totalWeight <= 0) return null;

    let roll = this.nextRand() * totalWeight;
    for (let i = 0; i < branches.length; i++) {
      const b = branches[i];
      if (this.phaseIndex < (b.minPhase ?? 0)) continue;
      if (b.maxRange !== undefined && dist > b.maxRange) continue;
      const target = this.findMoveById(b.moveId);
      if (!target || !this.isBulletHellAllowed(target, allowBulletHell)) continue;
      roll -= b.weight;
      if (roll <= 0) return target;
    }
    return null;
  }

  /** Zero-allocation lookup for a ranged/bullet-hell volley after a pushback or backstep. */
  private pickSpacingVolleyMove(allowBulletHell: boolean): BossMoveDef | null {
    const moves = this.def.moves;
    let totalWeight = 0;
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      if (!this.isSpacingVolleyCandidate(m, allowBulletHell)) continue;
      totalWeight += Math.max(10, m.weight);
    }
    if (totalWeight <= 0) return null;

    let roll = this.nextRand() * totalWeight;
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      if (!this.isSpacingVolleyCandidate(m, allowBulletHell)) continue;
      roll -= Math.max(10, m.weight);
      if (roll <= 0) return m;
    }
    return null;
  }

  private isSpacingVolleyCandidate(m: BossMoveDef, allowBulletHell: boolean): boolean {
    if (this.phaseIndex < m.minPhase) return false;
    if (m.maxPhase !== undefined && this.phaseIndex > m.maxPhase) return false;
    if (!this.isBulletHellAllowed(m, allowBulletHell)) return false;
    return (
      m.attackKind === 'fan_volley' ||
      m.attackKind === 'radial_burst' ||
      m.attackKind === 'sweeping_wall' ||
      m.attackKind === 'spiral_barrage' ||
      m.attackKind === 'double_spiral' ||
      m.attackKind === 'multi_beam' ||
      m.attackKind === 'lane_web' ||
      m.attackKind === 'meteor_shower' ||
      m.attackKind === 'bramble'
    );
  }

  /** Zero-allocation lookup for a wide dash-attack (`dash_slash` / `leap_slam` / gap-closer). */
  private pickDashAttackMove(allowBulletHell: boolean): BossMoveDef | null {
    const moves = this.def.moves;
    let totalWeight = 0;
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      if (!this.isDashAttackCandidate(m, allowBulletHell)) continue;
      totalWeight += Math.max(10, m.weight);
    }
    if (totalWeight <= 0) return null;

    let roll = this.nextRand() * totalWeight;
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      if (!this.isDashAttackCandidate(m, allowBulletHell)) continue;
      roll -= Math.max(10, m.weight);
      if (roll <= 0) return m;
    }
    return null;
  }

  private isDashAttackCandidate(m: BossMoveDef, allowBulletHell: boolean): boolean {
    if (this.phaseIndex < m.minPhase) return false;
    if (m.maxPhase !== undefined && this.phaseIndex > m.maxPhase) return false;
    if (!this.isBulletHellAllowed(m, allowBulletHell)) return false;
    return (
      m.weight > 0 &&
      (m.attackKind === 'dash_slash' || m.attackKind === 'leap_slam' || m.isGapCloser === true)
    );
  }

  /** Zero-allocation reactive lookup for a flask punisher or gap-closer move. */
  private pickPunisherMove(
    dist: number,
    preferFlask: boolean,
    allowBulletHell: boolean,
  ): BossMoveDef | null {
    const moves = this.def.moves;
    // Pass 1: match exact trigger tag (`isFlaskPunisher` when flask triggered, else `isGapCloser`).
    // Pass 2: fallback to the complementary punisher tag if Pass 1 had no range/phase match.
    for (let pass = 0; pass < 2; pass++) {
      const wantFlask = pass === 0 ? preferFlask : !preferFlask;
      let totalWeight = 0;
      for (let i = 0; i < moves.length; i++) {
        const m = moves[i];
        const tagMatch = wantFlask ? m.isFlaskPunisher === true : m.isGapCloser === true;
        if (!tagMatch) continue;
        if (this.phaseIndex < m.minPhase) continue;
        if (m.maxPhase !== undefined && this.phaseIndex > m.maxPhase) continue;
        if (dist > m.maxRange + 4.0) continue;
        if (!this.isBulletHellAllowed(m, allowBulletHell)) continue;
        totalWeight += Math.max(10, m.weight);
      }
      if (totalWeight <= 0) continue;

      let roll = this.nextRand() * totalWeight;
      for (let i = 0; i < moves.length; i++) {
        const m = moves[i];
        const tagMatch = wantFlask ? m.isFlaskPunisher === true : m.isGapCloser === true;
        if (!tagMatch) continue;
        if (this.phaseIndex < m.minPhase) continue;
        if (m.maxPhase !== undefined && this.phaseIndex > m.maxPhase) continue;
        if (dist > m.maxRange + 4.0) continue;
        if (!this.isBulletHellAllowed(m, allowBulletHell)) continue;
        roll -= Math.max(10, m.weight);
        if (roll <= 0) return m;
      }
    }
    return null;
  }

  private isBulletHellAllowed(m: BossMoveDef, allowBulletHell: boolean): boolean {
    if (allowBulletHell) return true;
    return (
      m.attackKind !== 'radial_burst' &&
      m.attackKind !== 'spiral_barrage' &&
      m.attackKind !== 'double_spiral' &&
      m.attackKind !== 'sweeping_wall' &&
      m.attackKind !== 'lane_web' &&
      m.attackKind !== 'meteor_shower'
    );
  }

  /** Zero-allocation two-pass weighted roll over `this.def.moves`. */
  private pickWeightedMove(dist: number, allowBulletHell: boolean): BossMoveDef | null {
    const moves = this.def.moves;
    let totalWeight = 0;
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      if (!this.isMoveEligible(m, dist, allowBulletHell)) continue;
      totalWeight += m.weight;
    }
    if (totalWeight <= 0) return null;

    let roll = this.nextRand() * totalWeight;
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      if (!this.isMoveEligible(m, dist, allowBulletHell)) continue;
      roll -= m.weight;
      if (roll <= 0) return m;
    }
    return null;
  }

  private isMoveEligible(m: BossMoveDef, dist: number, allowBulletHell: boolean): boolean {
    if (this.phaseIndex < m.minPhase) return false;
    if (m.maxPhase !== undefined && this.phaseIndex > m.maxPhase) return false;
    if (dist < m.minRange || dist > m.maxRange) return false;
    if (!this.isBulletHellAllowed(m, allowBulletHell)) return false;
    return m.weight > 0;
  }

  private findMoveById(id: string): BossMoveDef | null {
    const moves = this.def.moves;
    for (let i = 0; i < moves.length; i++) {
      if (moves[i].id === id) return moves[i];
    }
    return null;
  }

  private nextRand(): number {
    let x = (this.rngState = (this.rngState + 0x6d2b79f5) >>> 0);
    x = Math.imul(x ^ (x >>> 15), 1 | x);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  }

  /** Last locked strike heading (read-only helper for facing alignment if needed). */
  public get lastAimX(): number {
    return this.aimDirX;
  }

  public get lastAimZ(): number {
    return this.aimDirZ;
  }
}
