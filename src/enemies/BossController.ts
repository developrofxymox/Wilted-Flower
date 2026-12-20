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
  | 'lotus_curtain'
  | 'curving_ribbons'
  | 'bloom_cage'
  | 'multi_beam'
  | 'blade_flurry'
  | 'lane_web'
  | 'meteor_shower'
  | 'leap_slam'
  | 'dash_slash'
  | 'pushback_pulse'
  | 'backstep_dash'
  | 'clone_ambush'
  | 'shadow_step_ambush'
  | 'aoe_slash'
  | 'sky_joust'
  | 'sun_clock';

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
  | 'stagger'
  | 'qte_clash';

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
  /** If true, picks left/right sign for `dashAngleOffset` dynamically (steering inward near the arena rim). */
  randomDashOffsetSign?: boolean;
  /** Optional athletic midair hop height (world units) during active movement (e.g. Flanking Vault-Strike). */
  vaultHopHeight?: number;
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
  /** Optional Phase 2+ lane count override for `'lane_web'` (e.g. 5 in P1 -> 7 in P2/P3). */
  laneCountP2?: number;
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
  /** Optional non-damaging close-range pushback impulse (e.g. Ronin Pommel Shove). */
  shoveImpulse?: number;
  /** Optional directional steel knockback impulse applied to the player on hit (resolved via CollisionSystem). */
  knockbackImpulse?: number;
  /** If true, clamps forward lunges/dash-cuts so the boss stops at melee spacing (>= 1.65u) instead of phasing through the player. */
  preventPassThrough?: boolean;
  /** True for the Ronin's Sekiro-style Deflect Counter-Riposte (fixed crisp windup + heavy stagger/punish on parry). */
  isCounterRiposte?: boolean;
  /** True for the Ronin's Shadow-Step behind-player backstab draw-cut (fixed 0.44s full-windup #7ef2ff glint + chime). */
  isBackstabGlint?: boolean;
  /** Ground zone radius for `'aoe_slash'` (Crimson Domain Cleave, ~8.0–9.0 units). */
  aoeRadius?: number;
  /** Phase 2 ground zone radius override for `'aoe_slash'`. */
  aoeRadiusP2?: number;
  /** Phase 1 slash-line count for `'blade_flurry'` (default 5). */
  flurryCountP1?: number;
  /** Phase 2 slash-line count for `'blade_flurry'` (default 7). */
  flurryCountP2?: number;
  /** Delay in seconds between stamped razor-thin blade-flurry lines (default 0.11s). */
  flurryInterval?: number;
  /** Optional Phase 2 rhythmic interval override for `'blade_flurry'` (e.g. Horizon Sever). */
  flurryIntervalP2?: number;
  /** Optional Phase 2 enlarged slash-line width override for `'blade_flurry'` (e.g. 1.75x). */
  flurryWidthP2?: number;
  /** Optional Phase 2 slower telegraph time override for `'blade_flurry'` (+0.35s). */
  flurryTelegraphP2?: number;
  /** Optional Phase 2 Horizon Sever circular ground AOE radius stamped along cuts. */
  horizonGroundRadius?: number;
  /** Optional custom emission step interval in seconds for `'double_spiral'` / `'curving_ribbons'`. */
  spiralStepInterval?: number;
  /** Optional custom angular step per emission in radians for `'double_spiral'` / `'curving_ribbons'`. */
  spiralRadPerStep?: number;
  /** Number of staggered Lotus Ring waves for `'lotus_curtain'` (1 in P1, 3 in P2). */
  lotusWaveCount?: number;
  /** Delay in seconds between Lotus Ring waves (default 0.55s). */
  lotusWaveInterval?: number;
  /** Sinusoidal petal count modulating Lotus Ring speeds (default 5). */
  lotusPetals?: number;
  /** Base curve rate (rad/s) for Touhou `'lotus_curtain'` and `'curving_ribbons'`. */
  curveRate?: number;
  /** Number of simultaneous curving arms for `'curving_ribbons'` (4 or 6). */
  ribbonArms?: number;
  /** Interval in seconds between aimed 3-orb crimson/cyan bursts during `'curving_ribbons'` (default 0.85s). */
  aimedBurstInterval?: number;
  /** Number of concentric Delayed Bloom rings for `'bloom_cage'` (default 2). */
  bloomRingCount?: number;
  /** Delay in seconds between Delayed Bloom rings (default 0.34s). */
  bloomRingInterval?: number;
  /** Outward snap speed after the 0.45s suspended hang during `'bloom_cage'` (default 11.4). */
  bloomBurstSpeed?: number;
  /** Phase 1 clone count for `'clone_ambush'` (default 2). */
  cloneCountP1?: number;
  /** Phase 2 clone count for `'clone_ambush'` (default 3). */
  cloneCountP2?: number;
  /** Phase 1 aerial streak pass count for `'sky_joust'` (default 2). */
  joustPassesP1?: number;
  /** Phase 2 aerial streak pass count for `'sky_joust'` (default 3). */
  joustPassesP2?: number;
  /** Phase 3 aerial streak pass count for `'sky_joust'` (default 4). */
  joustPassesP3?: number;
  /** Staggered Sun/Noon Meteors dropped per aerial Sky-Joust pass in Phase 2. */
  joustMeteorsP2?: number;
  /** Staggered Sun/Noon Meteors dropped per aerial Sky-Joust pass in Phase 3. */
  joustMeteorsP3?: number;
  /** Optional radial prism bolt count shed at each aerial Sky-Joust pass midpoint in Phase 1. */
  joustPassPulseCount?: number;
  /** Optional radial prism bolt count shed at each aerial Sky-Joust pass midpoint in Phase 2/3. */
  joustPassPulseCountP2?: number;
  /** Optional bolt speed for radial prism pulses shed during Sky-Joust passes (default 7.6). */
  joustPassPulseSpeed?: number;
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
  playerAimX?: number;
  playerAimZ?: number;
  foundRoninShrine: boolean;
  hazardPool: HazardPool;
  onOpeningLine: (speaker: string, line: string) => void;
  onStandoffLine: (speaker: string, line: string) => void;
  onStandoffEnd: () => void;
  onStandoffReadyBeat: (x: number, z: number) => void;
  onStandoffCombatStart: (enemy: Enemy) => void;
  onPhaseShiftPulse: (x: number, z: number, speaker: string, line: string) => void;
  onStaggerTriggered: (x: number, z: number) => void;
  onCloneVanishPuff?: (x: number, z: number) => void;
  onShadowStepVanish?: (x: number, z: number) => void;
  onShadowStepTeleport?: (enemy: Enemy, targetX: number, targetZ: number) => void;
  onRoninBackstabChime?: (x: number, z: number) => void;
  onSpawnBlightClones?: (
    boss: Enemy,
    cloneCount: number,
    playerX: number,
    playerZ: number,
    arenaX: number,
    arenaZ: number,
    arenaRadius: number,
    phaseIndex: number,
    baseAngle: number,
  ) => void;
  onShatterBlightClones?: (spawnPools: boolean) => void;
  hasActiveBlightClones?: () => boolean;
  onPlantSunBanner?: (
    x: number,
    z: number,
    beamCount: number,
    arenaRadius: number,
    maxHits?: number,
    angularSpeed?: number,
    damage?: number,
    colorHex?: number,
  ) => void;
  onUpdateSunBannerBeams?: (
    beamCount: number,
    arenaRadius: number,
    angularSpeed?: number,
    damage?: number,
    colorHex?: number,
  ) => void;
  onShatterSunBanner?: (dealBossPosture: boolean) => void;
  isSunBannerActive?: () => boolean;
  onSkyJoustPass?: (x: number, z: number) => void;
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

/** Unified Deep Crimson (#ff3b2f) for all unparryable damage zones, shockwaves, beams & meteors. */
const UNPARRYABLE_CRIMSON_HEX = 0xff3b2f;
/** Unified Cool Silver-White (#dce8f5) for all non-damaging spacing utility pushbacks. */
const UTILITY_SILVER_HEX = 0xdce8f5;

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
  zoneColorHex: UTILITY_SILVER_HEX,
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

/** Pre-allocated Ronin Sekiro-style Deflect Counter-Riposte (0.36s windup, bright parryable glint). */
const BOSS_RONIN_COUNTER_RIPOSTE_MOVE: BossMoveDef = {
  id: '__ronin_counter_riposte',
  minPhase: 0,
  minRange: 0,
  maxRange: 9.0,
  weight: 0,
  windup: 0.36,
  active: 0.20,
  recovery: 0.62,
  punishRecovery: 1.25,
  lungeSpeed: 21.5,
  attackKind: 'arc',
  parryable: true,
  preventPassThrough: true,
  knockbackImpulse: 35.0,
  isCounterRiposte: true,
  damage: 28,
  hitRadius: 2.8,
};

/** Pre-allocated Ronin Shadow-Step Ambush fallback move (0.22s crimson-white vanish -> behind-player backstab). */
const BOSS_RONIN_SHADOW_STEP_MOVE: BossMoveDef = {
  id: '__ronin_shadow_step_ambush',
  minPhase: 0,
  minRange: 0,
  maxRange: 10.5,
  weight: 0,
  windup: 0.22,
  active: 0.04,
  recovery: 0.04,
  lungeSpeed: 0,
  attackKind: 'shadow_step_ambush',
  parryable: false,
  chainTo: 'rn_shadow_step_backstab',
  damage: 0,
  hitRadius: 0,
};

// Ronin anti-spam & Iaido Clash QTE tuning constants.
const RONIN_CLOSE_SPAM_RANGE = 3.0;
const RONIN_CLOSE_SPAM_THRESHOLD = 3;
const RONIN_ANTI_SPAM_COOLDOWN = 8.0;
const RONIN_SHADOW_STEP_OFFSET = 2.8;
const RONIN_QTE_P1_HP_THRESHOLD = 0.72;
const RONIN_QTE_P2_HP_THRESHOLD = 0.38;
const RONIN_QTE_MAX_PER_FIGHT = 2;

// Boss 4 (Spire Vanguard) Sky-Joust & Sun-Clock tuning constants.
const SKY_JOUST_ASCENT_TIME = 0.35;
const SKY_JOUST_ASCENT_HEIGHT = 14.0;
const SKY_JOUST_PASS_TIME = 0.44;
const SKY_JOUST_HOVER_TIME = 0.45;
const SKY_JOUST_HOVER_HEIGHT = 8.5;
const SKY_JOUST_DIVE_TIME = 0.22;
const SUN_BANNER_RESPAWN_COOLDOWN = 14.0;
const SPIRE_SUN_BANNER_RESPAWN_COOLDOWN = 12.5;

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
  private arenaConstrictionInset = 0;
  private rngState: number;

  // Boss 4 (Spire Vanguard) & Boss 5 (Pale Sovereign) Sky-Joust & Sun-Clock Banner state (zero allocations).
  private airHeight = 0;
  private skyJoustStage: 0 | 1 | 2 | 3 = 0;
  private skyJoustStageTimer = 0;
  private skyJoustStageDur = 0;
  private skyJoustPassesLeft = 0;
  private skyJoustPassIndex = 0;
  private skyJoustPassAngle = 0;
  private skyJoustStartX = 0;
  private skyJoustStartZ = 0;
  private skyJoustEndX = 0;
  private skyJoustEndZ = 0;
  private skyJoustMeteorsToDrop = 0;
  private skyJoustMeteorsDropped = 0;
  private skyJoustPulseFired = false;
  private sunBannerCooldown = 0;
  private pendingSunClock = false;
  private sunBannerEscalated3 = false;
  private sunClockStartX = 0;
  private sunClockStartZ = 0;
  private hasActiveClones = false;

  // Universal flowing swordplay & Touhou spell-card wave trackers across all 5 bosses (zero allocations).
  private swingDir: 1 | -1 = 1;
  private comboChainIndex = 0;
  private isChainedTransition = false;
  private lastMoveAnimKind: 'none' | 'ronin_flow' | 'slash' | 'thrust' | 'slam' | 'spiral_cast' = 'none';
  private danmakuWaveRemaining = 0;
  private danmakuWaveAccum = 0;
  private danmakuWaveIndex = 0;
  private danmakuAimedAccum = 0;
  private danmakuBaseAngle = 0;

  // Boss 3 (The Ronin) anti-spam Shadow-Step & slow-motion Iaido Clash QTE trackers (zero allocations).
  private closeSpamHits = 0;
  private closeSpamDecayTimer = 0;
  private antiSpamCooldown = 0;
  private qteUsedP1 = false;
  private qteUsedP2 = false;
  private qteUsedCount = 0;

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
    if (this.state === 'phase_shift') return true;
    if (this.state === 'qte_clash') return true;
    if (this.isCloneVanishing) return true;
    if (this.isShadowStepVanishing) return true;
    if (this.state === 'active' && this.activeMove?.attackKind === 'sky_joust' && this.skyJoustStage < 3) {
      return true;
    }
    return false;
  }

  /** True during Blind Gardener's 0.22s ash-puff vanish windup before clones appear. */
  public get isCloneVanishing(): boolean {
    return this.state === 'windup' && this.activeMove?.attackKind === 'clone_ambush';
  }

  /** True during The Ronin's 0.22s crimson-white slash vanish before teleporting behind the player. */
  public get isShadowStepVanishing(): boolean {
    return this.state === 'windup' && this.activeMove?.attackKind === 'shadow_step_ambush';
  }

  /** True while The Ronin is locked in a slow-motion Iaido Clash QTE with the player. */
  public get isInQteClash(): boolean {
    return this.state === 'qte_clash';
  }

  /** True when executing The Ronin's 0.44s Electric Cyan parryable backstab draw-cut after Shadow-Step. */
  public get isCurrentMoveBackstabGlint(): boolean {
    return this.activeMove?.isBackstabGlint === true;
  }

  /** True when anti-spam cooldown is ready so close-range spam reaches the 3-hit Shadow-Step / QTE trigger. */
  public get canTriggerRoninAntiSpam(): boolean {
    return this.def.id === 'ronin' && this.antiSpamCooldown <= 0;
  }

  /** Current consecutive close-range (`< 3.0`u) melee hits tracked against The Ronin. */
  public get roninCloseSpamHits(): number {
    return this.closeSpamHits;
  }

  /** Vertical elevation offset above ground (used by Spire Vanguard's Sky-Joust & Sun-Clock leap). */
  public get airHeightOffset(): number {
    return this.airHeight;
  }

  /** True when the boss directly positions itself (airborne Sky-Joust / Sun-Clock center leap). */
  public get controlsPositionDirectly(): boolean {
    if (this.state === 'active' && this.activeMove?.attackKind === 'sky_joust') return true;
    if (this.state === 'windup' && this.activeMove?.attackKind === 'sun_clock') return true;
    return false;
  }

  /** True during Spire Vanguard's 0.45s cyan hover telegraph or diving plunge (bright #7ef2ff glint). */
  public get isSkyJoustCyanGlint(): boolean {
    return (
      this.state === 'active' &&
      this.activeMove?.attackKind === 'sky_joust' &&
      (this.skyJoustStage === 2 || this.skyJoustStage === 3)
    );
  }

  /** True during Spire Vanguard's anti-air diving plunge finisher (parry triggers instant Stagger + shatters Sun-Banner). */
  public get isSkyJoustDiving(): boolean {
    return (
      this.state === 'active' &&
      this.activeMove?.attackKind === 'sky_joust' &&
      this.skyJoustStage === 3
    );
  }

  public get skyJoustTargetX(): number {
    return this.skyJoustEndX;
  }

  public get skyJoustTargetZ(): number {
    return this.skyJoustEndZ;
  }

  /** True when executing the Ronin's Sekiro-style Deflect Counter-Riposte (full-windup silver-amber glint). */
  public get isCurrentMoveCounterRiposte(): boolean {
    return this.activeMove?.isCounterRiposte === true;
  }

  /** Non-damaging close-range shove impulse on the active move (e.g. Ronin Pommel Shove). */
  public get activeMoveShoveImpulse(): number {
    return this.activeMove?.shoveImpulse ?? 0;
  }

  /** Optional directional steel knockback impulse on the active move (e.g. Ronin swordplay driving player back). */
  public get activeMoveKnockbackImpulse(): number {
    return this.activeMove?.knockbackImpulse ?? 0;
  }

  /** Alternating swing direction (+1 forehand right-to-left, -1 backhand left-to-right) for Ronin flow combos. */
  public get currentSwingDir(): 1 | -1 {
    return this.swingDir;
  }

  /** Zero-based index inside the active chained combo (0 = forehand, 1 = backhand, 2+ = reverse-grip draw-cut). */
  public get currentComboChainIndex(): number {
    return this.comboChainIndex;
  }

  /** True when winding up directly from a prior chained strike's follow-through (zero-snap blend). */
  public get isChainedComboWindup(): boolean {
    return this.state === 'windup' && this.isChainedTransition;
  }

  /** True when active forward lunges/dash-cuts must clamp at melee spacing (>= 1.65u) rather than passing through the player. */
  public get shouldPreventPassThrough(): boolean {
    if (this.state !== 'active' || !this.activeMove) return false;
    if (this.activeMove.preventPassThrough === true) return true;
    return (
      this.def.id === 'ronin' &&
      (this.activeMove.attackKind === 'arc' ||
        this.activeMove.attackKind === 'thrust' ||
        this.activeMove.attackKind === 'dash_slash')
    );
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

  /** True when the blade is crossing the player at the swing zenith (0.35..0.65), or during Sky-Joust diving plunge. */
  public get isMeleeZenithParryWindow(): boolean {
    if (this.state !== 'active' || this.moveHitConsumed || this.activeMoveHitRadius <= 0.05) {
      return false;
    }
    if (this.activeMove?.attackKind === 'sky_joust') {
      if (this.skyJoustStage !== 3 || this.skyJoustStageDur <= 0) return false;
      const u = Math.max(0, Math.min(1, 1 - this.skyJoustStageTimer / this.skyJoustStageDur));
      return u >= 0.14 && u <= 0.98;
    }
    const p = this.activeProgress;
    return p >= ZENITH_PARRY_START && p <= ZENITH_PARRY_END;
  }

  /** True when an unparried blade reaches zenith impact (0.50..0.65 parryable, 0.42..0.65 unparryable). */
  public get isMeleeZenithDamageWindow(): boolean {
    if (this.state !== 'active' || this.moveHitConsumed || this.activeMoveHitRadius <= 0.05) {
      return false;
    }
    if (this.activeMove?.attackKind === 'sky_joust') {
      if (this.skyJoustStage !== 3 || this.skyJoustStageDur <= 0) return false;
      const u = Math.max(0, Math.min(1, 1 - this.skyJoustStageTimer / this.skyJoustStageDur));
      return u >= 0.72 && u <= 0.99;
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

  /** True when executing a high-spectacle unparryable cast (`lane_web` or `meteor_shower`). */
  public get isCurrentMoveCrimsonGoldCast(): boolean {
    const k = this.activeMove?.attackKind;
    return k === 'lane_web' || k === 'meteor_shower';
  }

  /** True when executing a non-damaging spacing utility move (AOE pushback pulse or Pommel Shove). */
  public get isCurrentMoveUtilityPulse(): boolean {
    const m = this.activeMove;
    if (!m) return false;
    if (m.attackKind === 'pushback_pulse') return true;
    return (m.shoveImpulse ?? 0) > 0 && (m.damage ?? 0) <= 0;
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

  /** Incoming damage multiplier: 0 during invulnerable phase shift / vanish / airborne passes, 1.5x while staggered, 1.0x otherwise. */
  public getIncomingDamageMultiplier(): number {
    if (this.isInvulnerable) return 0;
    if (this.state === 'stagger') return STAGGER_DAMAGE_MULT;
    return 1.0;
  }

  /**
   * Immediately open a clean Souls-style punish recovery window (e.g. after striking the real
   * Blind Gardener while clones are active, or parrying the Ronin's Counter-Riposte).
   */
  public openPunishWindow(enemy: Enemy, duration = 1.15): void {
    if (this.state === 'stagger' || this.state === 'phase_shift' || this.isInStandoff) return;
    const safeDur = Math.max(0.5, Number.isFinite(duration) ? duration : 1.15);
    this.state = 'recovery';
    this.inPunishWindow = true;
    this.stateDuration = safeDur;
    this.stateTimer = safeDur;
    this.activeMove = null;
    this.activeMoveHitRadius = 0;
    this.moveFired = false;
    this.moveHitConsumed = true;
    this.multiBeamRemaining = 0;
    this.meteorRemaining = 0;
    this.danmakuWaveRemaining = 0;
    this.lastMoveAnimKind = 'none';
    this.isChainedTransition = false;
    this.airHeight = 0;
    enemy.state = 'recover';
    enemy.stateTimer = safeDur;
    enemy.attackHitRadius = 0;
    enemy.vx = 0;
    enemy.vy = 0;
  }

  /**
   * Sekiro-style Deflect & Counter-Riposte for Boss 3 (The Ronin):
   * After 2 consecutive melee hits while not staggered and not in a punish window, rolls
   * 55% (Phase 1) or 75% (Phase 2) to deflect the next swing with 0 damage taken and snap
   * immediately into a crisp 0.36s parryable Counter-Riposte.
   */
  public tryRoninDeflect(
    enemy: Enemy,
    playerX: number,
    playerZ: number,
    ctx: BossCombatContext,
  ): boolean {
    if (this.def.id !== 'ronin') return false;
    if (
      this.state === 'stagger' ||
      this.state === 'phase_shift' ||
      this.isInStandoff ||
      this.inPunishWindow ||
      this.activeMove?.isCounterRiposte
    ) {
      return false;
    }
    const deflectChance = this.phaseIndex >= 1 ? 0.75 : 0.55;
    if (this.nextRand() >= deflectChance) return false;

    const dx = playerX - enemy.x;
    const dz = playerZ - enemy.y;
    const d = Math.hypot(dx, dz);
    const nx = d > 0.0001 ? dx / d : 0;
    const nz = d > 0.0001 ? dz / d : 1;

    // Pass rateMult = 1.0 so the Counter-Riposte always gives a crisp, readable 0.36s windup cue.
    this.startMoveWindup(BOSS_RONIN_COUNTER_RIPOSTE_MOVE, enemy, nx, nz, 1.0, ctx, true);
    return true;
  }

  /**
   * Track consecutive close-range (`< 3.0`u) player melee hits on The Ronin (`closeSpamHits`)
   * and trigger either the slow-motion Iaido Clash QTE (once in P1 below 72% HP, once in P2
   * below 38% HP, max 2 per fight) OR an immediate behind-the-player `shadow_step_ambush`
   * once `closeSpamHits >= 3`, gated by an `8.0s` internal cooldown.
   */
  public recordRoninCloseHit(
    enemy: Enemy,
    dist: number,
    ctx: BossCombatContext,
  ): 'none' | 'shadow_step' | 'qte_clash' {
    if (this.def.id !== 'ronin') return 'none';
    if (
      this.state === 'stagger' ||
      this.state === 'phase_shift' ||
      this.state === 'qte_clash' ||
      this.isInStandoff ||
      this.inPunishWindow ||
      this.isShadowStepVanishing ||
      enemy.hp <= 0
    ) {
      return 'none';
    }

    const hpRatio = enemy.maxHp > 0 ? enemy.hp / enemy.maxHp : 1;
    const canQteP1 =
      this.phaseIndex === 0 && !this.qteUsedP1 && hpRatio <= RONIN_QTE_P1_HP_THRESHOLD;
    const canQteP2 =
      this.phaseIndex >= 1 && !this.qteUsedP2 && hpRatio <= RONIN_QTE_P2_HP_THRESHOLD;
    const qteEligible =
      this.qteUsedCount < RONIN_QTE_MAX_PER_FIGHT && (canQteP1 || canQteP2);

    if (dist < RONIN_CLOSE_SPAM_RANGE) {
      this.closeSpamHits += 1;
      this.closeSpamDecayTimer = 2.6;
    }

    // Trigger slow-motion Iaido Clash QTE on a close-range exchange once HP crosses threshold
    // (or immediately when player hits closeSpamHits >= 3 while QTE is eligible).
    if (qteEligible && this.antiSpamCooldown <= 0 && dist < 3.4) {
      if (canQteP1) this.qteUsedP1 = true;
      if (canQteP2) this.qteUsedP2 = true;
      this.qteUsedCount += 1;
      this.closeSpamHits = 0;
      this.closeSpamDecayTimer = 0;
      this.antiSpamCooldown = RONIN_ANTI_SPAM_COOLDOWN;
      this.enterQteClash(enemy);
      return 'qte_clash';
    }

    // Anti-spam trigger: 3+ consecutive melee hits while hugging < 3.0u forces an immediate Shadow-Step behind player!
    if (this.closeSpamHits >= RONIN_CLOSE_SPAM_THRESHOLD && this.antiSpamCooldown <= 0) {
      this.closeSpamHits = 0;
      this.closeSpamDecayTimer = 0;
      this.antiSpamCooldown = RONIN_ANTI_SPAM_COOLDOWN;
      const dx = ctx.playerX - enemy.x;
      const dz = ctx.playerZ - enemy.y;
      const d = Math.hypot(dx, dz);
      const nx = d > 0.0001 ? dx / d : 0;
      const nz = d > 0.0001 ? dz / d : 1;
      const shadowMove = this.findMoveById('rn_shadow_step_ambush') ?? BOSS_RONIN_SHADOW_STEP_MOVE;
      this.startMoveWindup(shadowMove, enemy, nx, nz, 1.0, ctx, false);
      return 'shadow_step';
    }

    return 'none';
  }

  /** Lock the Ronin into the crossed-blade slow-motion Iaido Clash QTE stance. */
  public enterQteClash(enemy: Enemy): void {
    this.state = 'qte_clash';
    this.stateDuration = 1.6;
    this.stateTimer = 1.6;
    this.activeMove = null;
    this.activeMoveHitRadius = 0;
    this.moveFired = false;
    this.moveHitConsumed = true;
    this.inPunishWindow = false;
    this.multiBeamRemaining = 0;
    this.meteorRemaining = 0;
    this.danmakuWaveRemaining = 0;
    this.airHeight = 0;
    enemy.state = 'telegraph';
    enemy.stateTimer = 1.6;
    enemy.telegraphDuration = 1.6;
    enemy.attackHitRadius = 0;
    enemy.vx = 0;
    enemy.vy = 0;
    enemy.kbx = 0;
    enemy.kby = 0;
  }

  /** QTE Success: instant heavy posture break (`1.6s` Stagger) + clean punish opening. */
  public resolveQteClashSuccess(
    enemy: Enemy,
    playerX: number,
    playerZ: number,
    ctx: BossCombatContext,
  ): void {
    if (this.state === 'qte_clash') {
      this.state = 'chase';
    }
    this.posture = this.def.maxPosture;
    this.addPostureDamage(this.def.maxPosture, enemy, playerX, playerZ, ctx);
  }

  /** QTE Failure/Timeout: Ronin wins the lock and settles into a brief post-slash recovery. */
  public resolveQteClashFailure(enemy: Enemy): void {
    if (this.state !== 'qte_clash') return;
    this.state = 'recovery';
    this.inPunishWindow = false;
    this.stateDuration = 0.62;
    this.stateTimer = 0.62;
    this.activeMove = null;
    this.activeMoveHitRadius = 0;
    this.moveHitConsumed = true;
    enemy.state = 'recover';
    enemy.stateTimer = 0.62;
    enemy.attackHitRadius = 0;
    enemy.vx = 0;
    enemy.vy = 0;
  }

  /** Cleanly exit QTE lock if interrupted by pause, death, or level reload. */
  public cancelQteClash(enemy: Enemy): void {
    if (this.state !== 'qte_clash') return;
    this.state = 'chase';
    this.stateTimer = 0;
    this.stateDuration = 0;
    enemy.state = 'chase';
    enemy.vx = 0;
    enemy.vy = 0;
  }

  /** Notify Boss 4 (Spire Vanguard) / Boss 5 (Pale Sovereign) that its Sun-Banner was destroyed so its respawn cooldown begins. */
  public notifySunBannerDestroyed(): void {
    this.sunBannerCooldown =
      this.def.id === 'spire_vanguard'
        ? SPIRE_SUN_BANNER_RESPAWN_COOLDOWN
        : SUN_BANNER_RESPAWN_COOLDOWN;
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
    this.arenaConstrictionInset = 0;
    this.airHeight = 0;
    this.skyJoustStage = 0;
    this.skyJoustStageTimer = 0;
    this.skyJoustStageDur = 0;
    this.skyJoustPassesLeft = 0;
    this.skyJoustPassIndex = 0;
    this.skyJoustPassAngle = 0;
    this.skyJoustStartX = 0;
    this.skyJoustStartZ = 0;
    this.skyJoustEndX = 0;
    this.skyJoustEndZ = 0;
    this.skyJoustMeteorsToDrop = 0;
    this.skyJoustMeteorsDropped = 0;
    this.skyJoustPulseFired = false;
    this.sunBannerCooldown = 0;
    this.pendingSunClock = false;
    this.sunBannerEscalated3 = false;
    this.sunClockStartX = 0;
    this.sunClockStartZ = 0;
    this.hasActiveClones = false;
    this.swingDir = 1;
    this.comboChainIndex = 0;
    this.isChainedTransition = false;
    this.lastMoveAnimKind = 'none';
    this.danmakuWaveRemaining = 0;
    this.danmakuWaveAccum = 0;
    this.danmakuWaveIndex = 0;
    this.danmakuAimedAccum = 0;
    this.danmakuBaseAngle = 0;
    this.closeSpamHits = 0;
    this.closeSpamDecayTimer = 0;
    this.antiSpamCooldown = 0;
    this.qteUsedP1 = false;
    this.qteUsedP2 = false;
    this.qteUsedCount = 0;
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
    const wasSkyJoust = this.activeMove?.attackKind === 'sky_joust';
    const wasCounterRiposte = this.activeMove?.isCounterRiposte === true;
    const wasAoeSlash = this.activeMove?.attackKind === 'aoe_slash';
    const wasBackstab = this.activeMove?.isBackstabGlint === true;
    this.moveHitConsumed = true;
    enemy.attackHitRadius = 0;

    if (wasAoeSlash) {
      // Parrying the electric-cyan core of Crimson Domain Cleave neutralizes its ground detonation!
      ctx?.hazardPool.cancelGroundCirclesNear(enemy.x, enemy.y, 2.4);
    }

    if (wasSkyJoust) {
      // Anti-air Sky-Joust parry: slam Vanguard into flagstones, shatter Sun-Banner, instant Posture Break (1.6s Stagger)!
      this.airHeight = 0;
      enemy.x = this.skyJoustEndX;
      enemy.y = this.skyJoustEndZ;
      ctx?.onShatterSunBanner?.(false);
      return this.addPostureDamage(this.def.maxPosture, enemy, sourceX, sourceZ, ctx);
    }

    const basePosture =
      wasCounterRiposte || wasAoeSlash || wasBackstab
        ? Math.max(this.meleeParryPostureDamage, Math.ceil(this.def.maxPosture * 0.58))
        : this.meleeParryPostureDamage;
    const effectivePosture = Math.max(postureAmount, basePosture);
    const broke = this.addPostureDamage(effectivePosture, enemy, sourceX, sourceZ, ctx);
    if (!broke) {
      if (wasCounterRiposte) {
        // Parrying the Ronin's Counter-Riposte opens a generous 1.25s punish window even before full stagger.
        this.openPunishWindow(enemy, 1.25);
      }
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
    if (enemy.hp <= 0 || amount <= 0 || this.state === 'phase_shift' || this.state === 'stagger') {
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
      this.danmakuWaveRemaining = 0;
      this.lastMoveAnimKind = 'none';
      this.isChainedTransition = false;
      this.airHeight = 0;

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
    if (this.state === 'qte_clash') {
      // Locked crossed-blade stance facing the player during slow-motion Iaido Clash QTE.
      out.state = 'parry';
      out.progress = 0.5;
      return;
    }

    const kind = this.activeMove?.attackKind;
    const isRoninFlowKind =
      this.def.id === 'ronin' && (kind === 'arc' || kind === 'dash_slash' || kind === 'aoe_slash');
    if (this.state === 'windup') {
      if (isRoninFlowKind) {
        out.state = 'ronin_flow';
        out.progress = u * 0.25;
      } else if (kind === 'shadow_step_ambush') {
        out.state = 'dash';
        out.progress = u;
      } else if (kind === 'pushback_pulse') {
        out.state = 'phase_shift';
        out.progress = u * 0.35;
      } else if (kind === 'backstep_dash') {
        out.state = 'dash';
        out.progress = u * 0.25;
      } else if (kind === 'clone_ambush') {
        out.state = 'spiral_cast';
        out.progress = u;
      } else if (kind === 'sky_joust' || kind === 'sun_clock') {
        out.state = 'slam';
        out.progress = u * 0.35;
      } else if (kind === 'slam_ring' || kind === 'leap_slam') {
        out.state = 'slam';
        out.progress = u * 0.38;
      } else if (kind === 'thrust' && (this.activeMove?.vaultHopHeight ?? 0) > 0) {
        out.state = 'dash';
        out.progress = u * 0.25;
      } else if (kind === 'thrust') {
        out.state = 'thrust';
        out.progress = u * 0.30;
      } else if (kind === 'blade_flurry') {
        out.state = 'ronin_flow';
        out.progress = u * 0.25;
      } else if (
        kind === 'radial_burst' ||
        kind === 'fan_volley' ||
        kind === 'spiral_barrage' ||
        kind === 'double_spiral' ||
        kind === 'sweeping_wall' ||
        kind === 'lotus_curtain' ||
        kind === 'curving_ribbons' ||
        kind === 'bloom_cage' ||
        kind === 'multi_beam' ||
        kind === 'lane_web' ||
        kind === 'meteor_shower' ||
        kind === 'bramble'
      ) {
        // Raise weapon/hands gracefully into aloft cast hold (0..0.32).
        out.state = 'spiral_cast';
        out.progress = u * 0.32;
      } else {
        // Coils smoothly back to the peak of windup (0.23) for arc & dash_slash.
        out.state = 'slash';
        out.progress = u * 0.23;
      }
      return;
    }

    if (this.state === 'active') {
      if (isRoninFlowKind) {
        // Sweeps smoothly across 0.25..0.68 full carry-through arc so u = 0.50 is exact zenith!
        out.state = 'ronin_flow';
        out.progress = 0.25 + u * 0.43;
      } else if (kind === 'shadow_step_ambush') {
        out.state = 'dash';
        out.progress = u;
      } else if (kind === 'pushback_pulse') {
        out.state = 'phase_shift';
        out.progress = 0.35 + u * 0.65;
      } else if (kind === 'backstep_dash') {
        out.state = 'dash';
        out.progress = 0.25 + u * 0.75;
      } else if (kind === 'clone_ambush') {
        out.state = 'dash';
        out.progress = u;
      } else if (kind === 'sun_clock') {
        out.state = 'slam';
        out.progress = 0.35 + u * 0.65;
      } else if (kind === 'sky_joust') {
        const su =
          this.skyJoustStageDur > 0
            ? Math.max(0, Math.min(1, 1 - this.skyJoustStageTimer / this.skyJoustStageDur))
            : 0;
        if (this.skyJoustStage === 0) {
          out.state = 'dash';
          out.progress = su;
        } else if (this.skyJoustStage === 1) {
          out.state = 'thrust';
          out.progress = 0.35 + su * 0.35;
        } else if (this.skyJoustStage === 2) {
          out.state = 'slam';
          out.progress = su * 0.38;
        } else {
          out.state = 'thrust';
          out.progress = 0.30 + su * 0.45;
        }
      } else if (kind === 'slam_ring' || kind === 'leap_slam') {
        out.state = 'slam';
        out.progress = 0.38 + u * 0.32;
      } else if (kind === 'thrust' && (this.activeMove?.vaultHopHeight ?? 0) > 0) {
        out.state = 'dash';
        out.progress = 0.25 + u * 0.75;
      } else if (kind === 'thrust') {
        out.state = 'thrust';
        out.progress = 0.30 + u * 0.38;
      } else if (kind === 'blade_flurry') {
        // Rapid anime/Sekiro iaido flurry cuts oscillating cleanly across the flowing slash arc.
        out.state = 'ronin_flow';
        out.progress = 0.25 + ((u * 5.0) % 1.0) * 0.45;
      } else if (
        kind === 'radial_burst' ||
        kind === 'fan_volley' ||
        kind === 'spiral_barrage' ||
        kind === 'double_spiral' ||
        kind === 'sweeping_wall' ||
        kind === 'lotus_curtain' ||
        kind === 'curving_ribbons' ||
        kind === 'bloom_cage' ||
        kind === 'multi_beam' ||
        kind === 'lane_web' ||
        kind === 'meteor_shower' ||
        kind === 'bramble'
      ) {
        out.state = 'spiral_cast';
        out.progress = 0.32 + u * 0.46;
      } else {
        // Sweeps cleanly across the 0.23..0.54 active arc so u = 0.50 is exact zenith!
        out.state = 'slash';
        out.progress = 0.23 + u * 0.31;
      }
      return;
    }

    if (this.state === 'recovery') {
      if (this.inPunishWindow) {
        out.state = 'punish_recover';
        out.progress = u;
      } else if (this.lastMoveAnimKind === 'ronin_flow') {
        // Smooth follow-through settle (0.68..1.00: 45% inertial hold + 55% guard relax) instead of snapping!
        out.state = 'ronin_flow';
        out.progress = 0.68 + u * 0.32;
      } else if (this.lastMoveAnimKind === 'slash') {
        out.state = 'slash';
        out.progress = 0.54 + u * 0.46;
      } else if (this.lastMoveAnimKind === 'thrust') {
        out.state = 'thrust';
        out.progress = 0.68 + u * 0.32;
      } else if (this.lastMoveAnimKind === 'slam') {
        out.state = 'slam';
        out.progress = 0.70 + u * 0.30;
      } else if (this.lastMoveAnimKind === 'spiral_cast') {
        out.state = 'spiral_cast';
        out.progress = 0.78 + u * 0.22;
      } else {
        out.state = 'idle';
        out.progress = u;
      }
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
    // Never advance state machine or trigger phase shifts on a defeated boss.
    if (enemy.hp <= 0) return;

    // 1. Check HP threshold for next phase transition (supports 2-phase and 3-phase bosses).
    const nextPhaseIdx = this.phaseIndex + 1;
    if (
      nextPhaseIdx < this.def.phases.length &&
      this.state !== 'phase_shift' &&
      this.state !== 'qte_clash' &&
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
    if (this.sunBannerCooldown > 0) {
      this.sunBannerCooldown = Math.max(0, this.sunBannerCooldown - dt);
    }
    if (this.antiSpamCooldown > 0) {
      this.antiSpamCooldown = Math.max(0, this.antiSpamCooldown - dt);
    }
    if (this.closeSpamDecayTimer > 0) {
      this.closeSpamDecayTimer = Math.max(0, this.closeSpamDecayTimer - dt);
      if (this.closeSpamDecayTimer <= 0) {
        this.closeSpamHits = 0;
      }
    }
    this.hasActiveClones = ctx.hasActiveBlightClones?.() === true;

    // Boss 4 (Spire Vanguard) Phase 3 Sun-Banner safety invariant: ensure active banner runs 3 beams @ 0.58 rad/s.
    if (
      this.def.id === 'spire_vanguard' &&
      this.phaseIndex >= 2 &&
      !this.sunBannerEscalated3 &&
      ctx.isSunBannerActive?.()
    ) {
      this.sunBannerEscalated3 = true;
      ctx.onUpdateSunBannerBeams?.(3, this.arenaRadius, 0.58, 22, UNPARRYABLE_CRIMSON_HEX);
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

      case 'qte_clash': {
        // Engine drives real-time QTE resolution & slow-motion simDt; boss holds blade-lock stance.
        enemy.vx = 0;
        enemy.vy = 0;
        enemy.kbx = 0;
        enemy.kby = 0;
        enemy.attackHitRadius = 0;
        enemy.state = 'telegraph';
        this.aimDirX = nx;
        this.aimDirZ = nz;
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
        // Boss 4 (Spire Vanguard) & Boss 5 (Pale Sovereign): plant Sun-Clock / Crown-Banner at Phase 2+ start (and periodically after cooldown).
        if (
          (this.def.id === 'spire_vanguard' || this.def.id === 'pale_sovereign') &&
          this.phaseIndex >= 1 &&
          !ctx.isSunBannerActive?.() &&
          (this.pendingSunClock || this.sunBannerCooldown <= 0)
        ) {
          const sunClockMove = this.findMoveById(
            this.def.id === 'pale_sovereign' ? 'ps_sun_clock' : 'sv_sun_clock',
          );
          if (sunClockMove) {
            this.pendingSunClock = false;
            this.startMoveWindup(sunClockMove, enemy, nx, nz, rateMult, ctx, false);
            break;
          }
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
        // Skip for Boss 3 (The Ronin) so his duel remains a pure swordplay parryfest + Sekiro Deflect-Riposte!
        if (
          this.def.id !== 'ronin' &&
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

        // Boss 4 (Spire Vanguard) Sun-Clock Banner: leap smoothly in a high arc to the arena center!
        if (this.activeMove?.attackKind === 'sun_clock' && this.stateDuration > 0) {
          const u = Math.max(0, Math.min(1, 1 - this.stateTimer / this.stateDuration));
          enemy.x = this.sunClockStartX + (this.arenaX - this.sunClockStartX) * u;
          enemy.y = this.sunClockStartZ + (this.arenaZ - this.sunClockStartZ) * u;
          this.airHeight = Math.sin(u * Math.PI) * 5.2;
        }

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

        // Boss 4 (Spire Vanguard) Sky-Joust: multi-stage airborne ascent -> streak passes -> cyan hover -> diving plunge.
        if (move && move.attackKind === 'sky_joust') {
          this.tickSkyJoust(dt, move, enemy, ctx);
          break;
        }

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
          if (move.vaultHopHeight && move.vaultHopHeight > 0) {
            this.airHeight = Math.sin(this.activeProgress * Math.PI) * move.vaultHopHeight;
          }
          if (move.attackKind === 'spiral_barrage') {
            this.tickSpiralBarrage(dt, move, enemy, ctx);
          } else if (move.attackKind === 'double_spiral') {
            this.tickDoubleSpiral(dt, move, enemy, ctx);
          } else if (move.attackKind === 'lotus_curtain') {
            this.tickLotusCurtain(dt, move, enemy, ctx);
          } else if (move.attackKind === 'curving_ribbons') {
            this.tickCurvingRibbons(dt, move, enemy, ctx);
          } else if (move.attackKind === 'bloom_cage') {
            this.tickBloomCage(dt, move, enemy, ctx);
          } else if (move.attackKind === 'multi_beam') {
            this.tickMultiBeam(dt, move, enemy, ctx);
          } else if (move.attackKind === 'blade_flurry') {
            this.tickBladeFlurry(dt, move, enemy, ctx);
          } else if (move.attackKind === 'meteor_shower') {
            this.tickMeteorShower(dt, move, enemy, ctx);
          }
        }

        if (this.stateTimer <= 0) {
          this.airHeight = 0;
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
          this.danmakuWaveRemaining = 0;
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
    this.danmakuWaveRemaining = 0;
    this.lastMoveAnimKind = 'none';
    this.isChainedTransition = false;
    this.posture = 0;
    this.kitingTimer = 0;
    this.closeRangeTimer = 0;
    this.consecutiveMeleeCount = 0;
    this.closeSpamHits = 0;
    this.closeSpamDecayTimer = 0;
    this.postSpacingBias = 'none';
    this.pendingFlaskPunish = false;
    this.airHeight = 0;

    // Clear active clones on Blind Gardener phase shift; queue / upgrade Sun-Clock Banner on Spire Vanguard & Pale Sovereign!
    ctx.onShatterBlightClones?.(false);
    if (this.def.id === 'spire_vanguard' && newPhaseIndex === 1) {
      // Phase 2 (Ascension of the Sun-Dial): plant Sun-Banner with 2 faster rotating beams (0.50 rad/s).
      this.pendingSunClock = true;
      this.sunBannerCooldown = 0;
      this.sunBannerEscalated3 = false;
    } else if (this.def.id === 'spire_vanguard' && newPhaseIndex >= 2) {
      // Phase 3 (Zenith Eclipse): escalate active Sun-Banner live to 3 beams (0.58 rad/s), or queue planting it!
      this.sunBannerEscalated3 = true;
      if (ctx.isSunBannerActive?.()) {
        ctx.onUpdateSunBannerBeams?.(3, this.arenaRadius, 0.58, 22, UNPARRYABLE_CRIMSON_HEX);
      } else {
        this.pendingSunClock = true;
        this.sunBannerCooldown = 0;
      }
    } else if (this.def.id === 'pale_sovereign' && newPhaseIndex === 1) {
      // Phase 2 (Breaking the Seal): plant Crown-Banner with 3 rotating golden Sun-Clock beams.
      this.pendingSunClock = true;
      this.sunBannerCooldown = 0;
    } else if (this.def.id === 'pale_sovereign' && newPhaseIndex >= 2) {
      // Phase 3 (Noon Unbound): immediately overcharge existing Crown-Banner to 4 beams, or queue planting it!
      if (ctx.isSunBannerActive?.()) {
        ctx.onUpdateSunBannerBeams?.(4, this.arenaRadius, 0.60, 24, 0xfff0b0);
      } else {
        this.pendingSunClock = true;
        this.sunBannerCooldown = 0;
      }
    }

    enemy.state = 'phase_transition';
    enemy.stateTimer = PHASE_SHIFT_DURATION;
    enemy.staggerTimer = 0;
    enemy.attackHitRadius = 0;
    enemy.vx = 0;
    enemy.vy = 0;

    ctx.hazardPool.clearHostileProjectiles();
    ctx.hazardPool.spawnShockwaveRing(enemy.x, enemy.y, 10.5, 12.0, 0.75, 0, this.def.trimColor);

    const phase = this.def.phases[newPhaseIndex];

    // Optional outer perimeter constriction hazard ring (e.g. Spire Vanguard P3 Zenith Eclipse, Pale Sovereign P3 Noon Unbound).
    if (phase.constrictArenaInset && phase.constrictArenaInset > 0 && !this.arenaConstricted) {
      this.arenaConstricted = true;
      this.arenaConstrictionInset = phase.constrictArenaInset;
      const safeRadius = Math.max(6.5, this.arenaRadius - phase.constrictArenaInset);
      const ringColor = this.def.id === 'spire_vanguard' ? UNPARRYABLE_CRIMSON_HEX : 0xffe494;
      ctx.hazardPool.setArenaRingHazard(
        true,
        this.arenaX,
        this.arenaZ,
        safeRadius,
        this.arenaRadius,
        15,
        ringColor,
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
    // Keep fixed crisp timings on Shadow-Step vanish (0.22s), backstab draw-cut (0.44s),
    // and massive slower Crimson Domain Cleave (~1.25-1.35s) regardless of phase speed-up.
    const effectiveRate =
      move.attackKind === 'shadow_step_ambush' || move.isBackstabGlint
        ? 1.0
        : move.attackKind === 'aoe_slash'
          ? Math.min(1.04, rateMult)
          : rateMult;
    const windup = Math.max(0.16, move.windup / effectiveRate);
    this.activeMove = move;
    this.activeMoveHitRadius = 0;
    this.moveFired = false;
    this.moveHitConsumed = false;
    this.inPunishWindow = false;
    this.multiBeamRemaining = 0;
    this.meteorRemaining = 0;
    this.danmakuWaveRemaining = 0;
    this.airHeight = 0;
    this.state = 'windup';
    this.stateDuration = windup;
    this.stateTimer = windup;
    this.aimDirX = nx;
    this.aimDirZ = nz;

    // Track universal continuous chained swordplay direction & zero-snap transition continuity across ALL 5 bosses.
    const isMeleeSwing =
      move.attackKind === 'arc' ||
      move.attackKind === 'dash_slash' ||
      move.attackKind === 'thrust' ||
      move.attackKind === 'aoe_slash';
    const prevWasMelee =
      this.lastMoveAnimKind === 'ronin_flow' ||
      this.lastMoveAnimKind === 'slash' ||
      this.lastMoveAnimKind === 'thrust';
    if (isMeleeSwing) {
      if ((isChained || this.consecutiveMeleeCount > 0) && prevWasMelee) {
        // Alternate direction directly from the previous carry-through (+110° -> -110°) on chained & follow-up strikes!
        this.swingDir = this.swingDir === 1 ? -1 : 1;
        this.comboChainIndex = isChained ? this.comboChainIndex + 1 : 0;
        this.isChainedTransition = isChained;
      } else {
        this.swingDir = 1;
        this.comboChainIndex = 0;
        this.isChainedTransition = false;
      }
    } else {
      this.swingDir = 1;
      this.comboChainIndex = 0;
      this.isChainedTransition = false;
      this.lastMoveAnimKind = 'none';
    }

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
    enemy.kbx =
      move.attackKind === 'sun_clock' ||
      move.attackKind === 'shadow_step_ambush' ||
      move.isBackstabGlint ||
      move.attackKind === 'aoe_slash'
        ? 0
        : -nx * 2.8;
    enemy.kby =
      move.attackKind === 'sun_clock' ||
      move.attackKind === 'shadow_step_ambush' ||
      move.isBackstabGlint ||
      move.attackKind === 'aoe_slash'
        ? 0
        : -nz * 2.8;

    if (move.attackKind === 'clone_ambush') {
      // Clear any previous clones and emit a 0.22s ash-puff vanish cloud.
      ctx.onShatterBlightClones?.(false);
      ctx.onCloneVanishPuff?.(enemy.x, enemy.y);
      enemy.kbx = 0;
      enemy.kby = 0;
    } else if (move.attackKind === 'shadow_step_ambush') {
      // Dissolve in a crimson-white slash afterimage (invulnerable for 0.22s).
      ctx.onShadowStepVanish?.(enemy.x, enemy.y);
    } else if (move.isBackstabGlint) {
      // Materialized behind the player: crisp audio chime + bright Electric Cyan parryable glint!
      ctx.onRoninBackstabChime?.(enemy.x, enemy.y);
    } else if (move.attackKind === 'aoe_slash') {
      // Crimson Domain Cleave: massive slower circular ground zone telegraphing for ~1.3s
      // (detonates +0.12s into active so parrying the cyan core at zenith cancels the detonation!).
      const aoeR =
        this.phaseIndex >= 1 && move.aoeRadiusP2 !== undefined
          ? move.aoeRadiusP2
          : (move.aoeRadius ?? 8.2);
      ctx.hazardPool.spawnGroundCircle(
        enemy.x,
        enemy.y,
        aoeR,
        windup + 0.12,
        0.34,
        move.damage ?? enemy.damageOverride ?? 28,
        UNPARRYABLE_CRIMSON_HEX,
      );
    } else if (move.attackKind === 'sun_clock') {
      // Snapshot takeoff position for the center-arena leap arc.
      this.sunClockStartX = enemy.x;
      this.sunClockStartZ = enemy.y;
      this.airHeight = 0;
    }

    // Vaulting Plunge pre-telegraphs a Deep Crimson (#ff3b2f) unparryable landing circle during windup.
    if (move.plungeTelegraph) {
      ctx.hazardPool.spawnGroundCircle(
        ctx.playerX,
        ctx.playerZ,
        move.brambleRadius ?? 2.8,
        windup,
        0.35,
        move.damage ?? 24,
        UNPARRYABLE_CRIMSON_HEX,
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
    } else if (move.attackKind === 'blade_flurry') {
      const count = Math.max(
        1,
        this.phaseIndex >= 1
          ? (move.flurryCountP2 ?? move.beamCount ?? 7)
          : (move.flurryCountP1 ?? move.beamCount ?? 5),
      );
      const interval = Math.max(
        0.08,
        this.phaseIndex >= 1
          ? (move.flurryIntervalP2 ?? move.flurryInterval ?? move.beamInterval ?? 0.16)
          : (move.flurryInterval ?? move.beamInterval ?? 0.11),
      );
      activeDur = Math.max(move.active, (count - 1) * interval + 0.16);
    } else if (move.attackKind === 'double_spiral' || move.attackKind === 'curving_ribbons') {
      // Preserve full authored spiral / curving ribbon barrage duration (e.g. 2.6s Dawn Ribbon Vortex).
      activeDur = Math.max(0.6, move.active);
    } else if (move.attackKind === 'lotus_curtain') {
      const waves = Math.max(1, move.lotusWaveCount ?? 1);
      const interval = Math.max(0.18, move.lotusWaveInterval ?? 0.55);
      activeDur = Math.max(move.active, (waves - 1) * interval + 0.18);
    } else if (move.attackKind === 'bloom_cage') {
      const rings = Math.max(1, move.bloomRingCount ?? 2);
      const interval = Math.max(0.16, move.bloomRingInterval ?? 0.34);
      activeDur = Math.max(move.active, (rings - 1) * interval + 0.16);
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

    // Apply optional angular offset for zigzag dashes & flanking vault-steps.
    let offset = move.dashAngleOffset ?? 0;
    if (offset !== 0 && move.randomDashOffsetSign) {
      let side = this.nextRand() < 0.5 ? 1 : -1;
      // Near the terrace rim, steer flanking vaults inward so the boss stays inside the playable arena.
      const fromCX = enemy.x - this.arenaX;
      const fromCZ = enemy.y - this.arenaZ;
      const safeLimit = this.arenaConstricted
        ? Math.max(4.5, (this.arenaRadius - this.arenaConstrictionInset) * 0.58)
        : Math.max(5.0, this.arenaRadius * 0.58);
      if (fromCX * fromCX + fromCZ * fromCZ > safeLimit * safeLimit) {
        const cPos = Math.cos(offset);
        const sPos = Math.sin(offset);
        const posX = nx * cPos - nz * sPos;
        const posZ = nx * sPos + nz * cPos;
        const negX = nx * cPos + nz * sPos;
        const negZ = -nx * sPos + nz * cPos;
        const toCX = -fromCX;
        const toCZ = -fromCZ;
        side = posX * toCX + posZ * toCZ >= negX * toCX + negZ * toCZ ? 1 : -1;
      }
      offset *= side;
    }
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
    const dmg = move.damage ?? enemy.damageOverride ?? 22;

    if (move.attackKind === 'shadow_step_ambush') {
      enemy.vx = 0;
      enemy.vy = 0;
      enemy.kbx = 0;
      enemy.kby = 0;
      if (!this.moveFired) {
        this.moveFired = true;
        // Compute player facing vector from live aim direction (fallback to boss->player heading).
        const rawFx = ctx.playerAimX ?? nx;
        const rawFz = ctx.playerAimZ ?? nz;
        const fLen = Math.hypot(rawFx, rawFz);
        const fx = fLen > 0.001 ? rawFx / fLen : nx;
        const fz = fLen > 0.001 ? rawFz / fLen : nz;

        // Place Ronin cleanly 2.8 units behind the player's current facing direction.
        let tx = ctx.playerX - fx * RONIN_SHADOW_STEP_OFFSET;
        let tz = ctx.playerZ - fz * RONIN_SHADOW_STEP_OFFSET;

        // Clamp strictly inside the boss arena radius so he can never teleport out of bounds.
        const maxR = Math.max(5.0, this.arenaRadius - 1.4);
        const offX = tx - this.arenaX;
        const offZ = tz - this.arenaZ;
        const offD = Math.hypot(offX, offZ);
        if (offD > maxR && offD > 0.0001) {
          const s = maxR / offD;
          tx = this.arenaX + offX * s;
          tz = this.arenaZ + offZ * s;
        }

        if (ctx.onShadowStepTeleport) {
          ctx.onShadowStepTeleport(enemy, tx, tz);
        } else {
          enemy.x = tx;
          enemy.y = tz;
        }

        // Re-clamp after collision resolution so Ronin always remains inside the clearing.
        const postOffX = enemy.x - this.arenaX;
        const postOffZ = enemy.y - this.arenaZ;
        const postOffD = Math.hypot(postOffX, postOffZ);
        if (postOffD > maxR && postOffD > 0.0001) {
          const s = maxR / postOffD;
          enemy.x = this.arenaX + postOffX * s;
          enemy.y = this.arenaZ + postOffZ * s;
        }
      }
      // Snap straight into the chained 0.44s Electric Cyan parryable backstab draw-cut!
      this.stateTimer = 0.01;
      return;
    }

    if (move.attackKind === 'aoe_slash') {
      // Crimson Domain Cleave: sweeping Parryable Electric Cyan core + massive expanding crimson ring!
      const roninP2ReachMult = this.def.id === 'ronin' && this.phaseIndex >= 1 ? 1.25 : 1.0;
      this.activeMoveHitRadius = (move.hitRadius ?? 3.15) * roninP2ReachMult;
      this.lastMoveAnimKind = 'ronin_flow';
      enemy.vx = 0;
      enemy.vy = 0;
      if (!this.moveFired) {
        this.moveFired = true;
        const aoeR =
          this.phaseIndex >= 1 && move.aoeRadiusP2 !== undefined
            ? move.aoeRadiusP2
            : (move.aoeRadius ?? 8.2);
        ctx.hazardPool.spawnShockwaveRing(
          enemy.x,
          enemy.y,
          Math.max(aoeR + 0.4, move.ringMaxRadius ?? 8.8),
          11.2,
          0.88,
          Math.round(dmg * 0.85),
          UNPARRYABLE_CRIMSON_HEX,
        );
      }
      return;
    }

    if (move.attackKind === 'clone_ambush') {
      enemy.vx = 0;
      enemy.vy = 0;
      if (!this.moveFired) {
        this.moveFired = true;
        const cloneCount =
          this.phaseIndex >= 1 ? (move.cloneCountP2 ?? 3) : (move.cloneCountP1 ?? 2);
        const baseAngle = this.nextRand() * Math.PI * 2;
        ctx.onSpawnBlightClones?.(
          enemy,
          cloneCount,
          ctx.playerX,
          ctx.playerZ,
          this.arenaX,
          this.arenaZ,
          this.arenaRadius,
          this.phaseIndex,
          baseAngle,
        );
      }
      // Snap straight into the chained real-Gardener ambush lunge so she attacks in sync with her clones!
      this.stateTimer = 0.01;
      return;
    }

    if (move.attackKind === 'sky_joust') {
      enemy.vx = 0;
      enemy.vy = 0;
      enemy.kbx = 0;
      enemy.kby = 0;
      this.stateDuration = 12.0;
      this.stateTimer = 12.0;
      this.skyJoustStage = 0;
      this.skyJoustStageDur = SKY_JOUST_ASCENT_TIME;
      this.skyJoustStageTimer = SKY_JOUST_ASCENT_TIME;
      this.skyJoustPassesLeft =
        this.phaseIndex >= 2
          ? (move.joustPassesP3 ?? move.joustPassesP2 ?? 4)
          : this.phaseIndex >= 1
            ? (move.joustPassesP2 ?? 3)
            : (move.joustPassesP1 ?? 2);
      this.skyJoustPassIndex = 0;
      this.skyJoustPassAngle = aimAngle + (this.nextRand() - 0.5) * 0.6;
      this.skyJoustMeteorsToDrop = 0;
      this.skyJoustMeteorsDropped = 0;
      this.skyJoustPulseFired = false;
      this.airHeight = 0;
      ctx.onSkyJoustPass?.(enemy.x, enemy.y);
      return;
    }

    if (move.attackKind === 'sun_clock') {
      enemy.x = this.arenaX;
      enemy.y = this.arenaZ;
      enemy.vx = 0;
      enemy.vy = 0;
      enemy.kbx = 0;
      enemy.kby = 0;
      this.airHeight = 0;
      if (!this.moveFired) {
        this.moveFired = true;
        if (this.def.id === 'pale_sovereign') {
          const isP3 = this.phaseIndex >= 2;
          const beamCount = isP3 ? 4 : 3;
          const angSpeed = isP3 ? 0.60 : 0.54;
          const beamDmg = isP3 ? 24 : 22;
          const beamColor = UNPARRYABLE_CRIMSON_HEX;
          ctx.onPlantSunBanner?.(
            this.arenaX,
            this.arenaZ,
            beamCount,
            this.arenaRadius,
            5,
            angSpeed,
            beamDmg,
            beamColor,
          );
          ctx.hazardPool.spawnShockwaveRing(this.arenaX, this.arenaZ, 10.5, 14.5, 0.80, 0, UTILITY_SILVER_HEX);
        } else {
          const isP3 = this.phaseIndex >= 2;
          const beamCount = isP3 ? 3 : 2;
          const angSpeed = isP3 ? 0.58 : 0.50;
          const beamDmg = isP3 ? 22 : 20;
          this.sunBannerEscalated3 = isP3;
          ctx.onPlantSunBanner?.(
            this.arenaX,
            this.arenaZ,
            beamCount,
            this.arenaRadius,
            4,
            angSpeed,
            beamDmg,
            UNPARRYABLE_CRIMSON_HEX,
          );
          ctx.hazardPool.spawnShockwaveRing(this.arenaX, this.arenaZ, 9.5, 14.0, 0.75, 0, UTILITY_SILVER_HEX);
        }
      }
      return;
    }

    if (move.attackKind === 'pushback_pulse') {
      enemy.vx = 0;
      enemy.vy = 0;
      if (!this.moveFired) {
        this.moveFired = true;
        // Expanding cool silver-white (#dce8f5) wind/shockwave ring: 0 damage, smooth ~6.5u player pushback.
        ctx.hazardPool.spawnShockwaveRing(
          enemy.x,
          enemy.y,
          move.ringMaxRadius ?? 8.4,
          16.5,
          1.1,
          0,
          UTILITY_SILVER_HEX,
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
      const maxR = this.arenaConstricted
        ? Math.max(5.5, this.arenaRadius - this.arenaConstrictionInset - 0.8)
        : Math.max(5.5, this.arenaRadius - 2.2);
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
      const baseHitR =
        move.hitRadius ??
        (move.attackKind === 'arc' ? 2.5 : move.attackKind === 'dash_slash' ? 2.3 : 1.85);
      // Boss 3 (The Ronin) Phase 2: scale melee strike reach by 1.45x alongside his extended 1.48x odachi!
      const roninP2ReachMult = this.def.id === 'ronin' && this.phaseIndex >= 1 ? 1.45 : 1.0;
      this.activeMoveHitRadius = baseHitR * roninP2ReachMult;
      if (this.def.id === 'ronin' && (move.attackKind === 'arc' || move.attackKind === 'dash_slash')) {
        this.lastMoveAnimKind = 'ronin_flow';
      } else if (move.attackKind === 'thrust') {
        this.lastMoveAnimKind = 'thrust';
      } else {
        this.lastMoveAnimKind = 'slash';
      }
      enemy.vx = moveX * move.lungeSpeed;
      enemy.vy = moveZ * move.lungeSpeed;

      // Delayed Deep Crimson (#ff3b2f) unparryable beam trail along thrust / spear-charge vector.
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
          UNPARRYABLE_CRIMSON_HEX,
        );
      }
      return;
    }

    // Non-melee hazard emitters set zenith melee contact radius only when lunging forward.
    this.activeMoveHitRadius = move.lungeSpeed > 2.0 ? (move.hitRadius ?? 1.6) : 0;
    if (move.attackKind === 'slam_ring' || move.attackKind === 'leap_slam') {
      this.lastMoveAnimKind = 'slam';
    } else if (move.attackKind === 'blade_flurry') {
      this.lastMoveAnimKind = 'ronin_flow';
    } else {
      this.lastMoveAnimKind = 'spiral_cast';
    }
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
        UNPARRYABLE_CRIMSON_HEX,
      );
    } else if (move.attackKind === 'bramble') {
      const count = Math.max(1, move.brambleCount ?? 1);
      const activeTime = move.brambleActiveTime ?? 5.5;
      const radius = move.brambleRadius ?? 2.15;
      const colorHex = UNPARRYABLE_CRIMSON_HEX;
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
      this.spiralAccum = Math.max(0.06, move.spiralStepInterval ?? DOUBLE_SPIRAL_STEP_INTERVAL);
      this.spiralStepCount = 0;
    } else if (move.attackKind === 'lotus_curtain') {
      const waves = Math.max(1, move.lotusWaveCount ?? 1);
      const interval = Math.max(0.18, move.lotusWaveInterval ?? 0.55);
      this.danmakuWaveRemaining = waves;
      this.danmakuWaveIndex = 0;
      this.danmakuWaveAccum = interval;
      this.danmakuBaseAngle = aimAngle;
      enemy.vx = 0;
      enemy.vy = 0;
    } else if (move.attackKind === 'curving_ribbons') {
      const stepInt = Math.max(0.08, move.spiralStepInterval ?? 0.16);
      this.spiralAngle = aimAngle;
      this.spiralAccum = stepInt;
      this.spiralStepCount = 0;
      this.danmakuAimedAccum = Math.max(0.25, (move.aimedBurstInterval ?? 0.85) * 0.55);
      enemy.vx = 0;
      enemy.vy = 0;
    } else if (move.attackKind === 'bloom_cage') {
      const rings = Math.max(1, move.bloomRingCount ?? 2);
      const interval = Math.max(0.16, move.bloomRingInterval ?? 0.34);
      this.danmakuWaveRemaining = rings;
      this.danmakuWaveIndex = 0;
      this.danmakuWaveAccum = interval;
      this.danmakuBaseAngle = aimAngle;
      enemy.vx = 0;
      enemy.vy = 0;
    } else if (move.attackKind === 'multi_beam') {
      const count = Math.max(1, move.beamCount ?? 4);
      const interval = Math.max(0.12, move.beamInterval ?? 0.26);
      this.multiBeamRemaining = count;
      this.multiBeamStamped = 0;
      this.multiBeamAccum = interval;
      this.multiBeamBaseAngle = aimAngle;
      enemy.vx = 0;
      enemy.vy = 0;
    } else if (move.attackKind === 'blade_flurry') {
      const count = Math.max(
        1,
        this.phaseIndex >= 1
          ? (move.flurryCountP2 ?? move.beamCount ?? 7)
          : (move.flurryCountP1 ?? move.beamCount ?? 5),
      );
      const interval = Math.max(
        0.08,
        this.phaseIndex >= 1
          ? (move.flurryIntervalP2 ?? move.flurryInterval ?? move.beamInterval ?? 0.16)
          : (move.flurryInterval ?? move.beamInterval ?? 0.11),
      );
      this.multiBeamRemaining = count;
      this.multiBeamStamped = 0;
      this.multiBeamAccum = interval;
      this.multiBeamBaseAngle = aimAngle;
      enemy.vx = 0;
      enemy.vy = 0;
    } else if (move.attackKind === 'lane_web') {
      // Stamp a crisp criss-cross web of Deep Crimson (#ff3b2f) unparryable AOE lanes across the arena
      // PLUS 1 lane aimed directly through the player's current spot.
      const rawLaneCount =
        this.phaseIndex >= 1 && move.laneCountP2 !== undefined
          ? move.laneCountP2
          : (move.laneCount ?? 5);
      const laneCount = Math.max(4, Math.min(8, rawLaneCount));
      const laneLen = move.beamLength ?? Math.max(21.0, this.arenaRadius * 1.9);
      const laneWidth = move.beamWidth ?? 1.55;
      const telegraph = move.beamTelegraphTime ?? 1.55;
      const colorHex = UNPARRYABLE_CRIMSON_HEX;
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
    const dmg = move.damage ?? 13;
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
    const dmg = move.damage ?? 14;
    const speed = move.bulletSpeed ?? 7.8;
    const stepInterval = Math.max(0.06, move.spiralStepInterval ?? DOUBLE_SPIRAL_STEP_INTERVAL);
    const radStep = move.spiralRadPerStep ?? DOUBLE_SPIRAL_RAD_PER_STEP;
    while (this.spiralAccum >= stepInterval) {
      this.spiralAccum -= stepInterval;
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
      this.spiralAngle += radStep;
      this.spiralAngleCCW -= radStep;
      this.spiralStepCount += 1;
    }
  }

  /**
   * Touhou Spell — Lotus Curtain (zero allocations):
   * Emits `1` lighter 14-orb slow flower ring in Phase 1, or `3` staggered counter-rotating
   * 20-orb Lotus Rings (`0.55s` apart, alternating CW/CCW curve) in Phase 2.
   */
  private tickLotusCurtain(
    dt: number,
    move: BossMoveDef,
    enemy: Enemy,
    ctx: BossCombatContext,
  ): void {
    if (this.danmakuWaveRemaining <= 0) return;
    const interval = Math.max(0.18, move.lotusWaveInterval ?? 0.55);
    const count = move.bulletCount ?? (this.phaseIndex >= 1 ? 20 : 14);
    const baseSpeed = move.bulletSpeed ?? (this.phaseIndex >= 1 ? 7.4 : 6.2);
    const baseCurve = move.curveRate ?? (this.phaseIndex >= 1 ? 0.42 : 0.34);
    const parryEvery = move.parryEveryN ?? (this.phaseIndex >= 1 ? 5 : 7);
    const petals = move.lotusPetals ?? 5;
    const dmg = move.damage ?? 18;
    const posture = move.postureOnDeflect ?? this.deflectPostureDamage;

    this.danmakuWaveAccum += dt;
    while (this.danmakuWaveAccum >= interval && this.danmakuWaveRemaining > 0) {
      this.danmakuWaveAccum -= interval;
      const wIdx = this.danmakuWaveIndex;
      this.danmakuWaveIndex += 1;
      this.danmakuWaveRemaining -= 1;

      const sign = wIdx % 2 === 0 ? 1 : -1;
      const phaseOffset = this.danmakuBaseAngle + wIdx * 0.31;
      ctx.hazardPool.spawnLotusRing(
        enemy.x,
        enemy.y,
        count,
        baseSpeed,
        phaseOffset,
        baseCurve * sign,
        parryEvery,
        dmg,
        enemy.id,
        posture,
        petals,
      );
    }
  }

  /**
   * Touhou Spell — Dawn Ribbon Vortex (zero allocations):
   * Sustained 6-arm curving Touhou spiral alternating bend direction while firing a slow
   * aimed 3-orb crimson/cyan burst at the player every `0.85s`.
   */
  private tickCurvingRibbons(
    dt: number,
    move: BossMoveDef,
    enemy: Enemy,
    ctx: BossCombatContext,
  ): void {
    const stepInterval = Math.max(0.08, move.spiralStepInterval ?? 0.16);
    const radStep = move.spiralRadPerStep ?? 0.24;
    const arms = move.ribbonArms ?? 6;
    const speed = move.bulletSpeed ?? 8.6;
    const baseCurve = move.curveRate ?? 0.52;
    const dmg = move.damage ?? 17;
    const posture = move.postureOnDeflect ?? this.deflectPostureDamage;

    this.spiralAccum += dt;
    while (this.spiralAccum >= stepInterval) {
      this.spiralAccum -= stepInterval;
      // Flip ribbon curve direction every 4 steps (~0.64s) to weave overlapping Touhou braids!
      const bendSign = ((this.spiralStepCount >> 2) & 1) === 0 ? 1 : -1;
      const parryArm = this.spiralStepCount % 3 === 0 ? this.spiralStepCount % arms : -1;
      ctx.hazardPool.spawnCurvingStream(
        enemy.x,
        enemy.y,
        this.spiralAngle,
        arms,
        speed,
        baseCurve * bendSign,
        parryArm,
        dmg,
        enemy.id,
        posture,
      );
      this.spiralAngle += radStep * bendSign;
      this.spiralStepCount += 1;
    }

    // Periodic slow aimed 3-orb crimson/cyan burst directly at the player every 0.85s.
    const aimedInterval = Math.max(0.45, move.aimedBurstInterval ?? 0.85);
    this.danmakuAimedAccum += dt;
    if (this.danmakuAimedAccum >= aimedInterval) {
      this.danmakuAimedAccum -= aimedInterval;
      const aimAng = Math.atan2(ctx.playerZ - enemy.y, ctx.playerX - enemy.x);
      ctx.hazardPool.spawnFanVolley(
        enemy.x,
        enemy.y,
        aimAng,
        0.52,
        3,
        7.0,
        'center',
        dmg,
        enemy.id,
        posture,
      );
    }
  }

  /**
   * Touhou Spell — Frozen Amber Bloom (zero allocations):
   * Releases `2` concentric `18`-orb Delayed Bloom rings that decelerate to a near-halt `~3.5`u
   * out, hang suspended for `0.45s`, and snap outward along opposing shifted angles.
   */
  private tickBloomCage(
    dt: number,
    move: BossMoveDef,
    enemy: Enemy,
    ctx: BossCombatContext,
  ): void {
    if (this.danmakuWaveRemaining <= 0) return;
    const interval = Math.max(0.16, move.bloomRingInterval ?? 0.34);
    const count = move.bulletCount ?? 18;
    const initSpeed = move.bulletSpeed ?? 10.8;
    const burstSpeed = move.bloomBurstSpeed ?? 11.4;
    const parryEvery = move.parryEveryN ?? 6;
    const dmg = move.damage ?? 18;
    const posture = move.postureOnDeflect ?? this.deflectPostureDamage;

    this.danmakuWaveAccum += dt;
    while (this.danmakuWaveAccum >= interval && this.danmakuWaveRemaining > 0) {
      this.danmakuWaveAccum -= interval;
      const rIdx = this.danmakuWaveIndex;
      this.danmakuWaveIndex += 1;
      this.danmakuWaveRemaining -= 1;

      const shiftSign = rIdx % 2 === 0 ? 1 : -1;
      const startAngle = this.danmakuBaseAngle + rIdx * (Math.PI / count);
      ctx.hazardPool.spawnDelayedBloom(
        enemy.x,
        enemy.y,
        count,
        initSpeed,
        burstSpeed,
        startAngle,
        parryEvery,
        dmg,
        enemy.id,
        posture,
        0.30 * shiftSign,
      );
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
    const dmg = move.damage ?? enemy.damageOverride ?? 22;
    const colorHex = UNPARRYABLE_CRIMSON_HEX;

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
   * Boss 3 (The Ronin) razor-thin fast iaido Blade Flurry: rapidly stamps `5` (`8–10` in Phase 2)
   * overlapping angled slash-lines across the player's position and flanking escape vectors at
   * `0.11s` intervals. In Phase 2, cuts scale longer (`24.5`u), wider-spanning, and burn with
   * slightly wider glowing `#ff8a6b` cores while remaining razor-sharp (zero allocs).
   */
  private tickBladeFlurry(
    dt: number,
    move: BossMoveDef,
    enemy: Enemy,
    ctx: BossCombatContext,
  ): void {
    if (this.multiBeamRemaining <= 0) return;
    const isRoninP2 = this.def.id === 'ronin' && this.phaseIndex >= 1;
    const interval = Math.max(
      0.08,
      isRoninP2
        ? (move.flurryIntervalP2 ?? move.flurryInterval ?? move.beamInterval ?? 0.16)
        : (move.flurryInterval ?? move.beamInterval ?? 0.11),
    );
    const telegraph = isRoninP2
      ? (move.flurryTelegraphP2 ?? move.beamTelegraphTime ?? 1.28)
      : (move.beamTelegraphTime ?? 1.00);
    const width = isRoninP2
      ? (move.flurryWidthP2 ?? Math.max(move.beamWidth ?? 0.44, 0.84))
      : (move.beamWidth ?? 0.44);
    const length = isRoninP2 ? Math.max(move.beamLength ?? 19.5, 25.5) : (move.beamLength ?? 19.5);
    const dmg = move.damage ?? enemy.damageOverride ?? 20;
    const colorHex = UNPARRYABLE_CRIMSON_HEX;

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

      // Criss-crossing anime/Sekiro slash angles fanning wide across the wheatfield (supports up to 10 distinct cuts).
      const modIdx = idx % 10;
      const angleOffset =
        modIdx === 0
          ? 0.08
          : modIdx === 1
            ? 0.80
            : modIdx === 2
              ? -0.80
              : modIdx === 3
                ? 1.44
                : modIdx === 4
                  ? -1.44
                  : modIdx === 5
                    ? 0.44
                    : modIdx === 6
                      ? -0.44
                      : modIdx === 7
                        ? 1.12
                        : modIdx === 8
                          ? -1.12
                          : 1.56;
      const slashAng = liveAngle + angleOffset;
      const dirX = Math.cos(slashAng);
      const dirZ = Math.sin(slashAng);

      const flankScale = isRoninP2 ? 1.52 : 1.0;
      let centerX = ctx.playerX;
      let centerZ = ctx.playerZ;
      if (idx === 0) {
        // First cut slices straight through player's live spot.
        centerX = ctx.playerX;
        centerZ = ctx.playerZ;
      } else if (idx % 2 === 1) {
        // Odd cuts lead the player's movement vector + wide lateral flank offset.
        const side = idx % 4 === 1 ? 1 : -1;
        const perpX = -Math.sin(liveAngle);
        const perpZ = Math.cos(liveAngle);
        const spread = (1.85 + Math.floor(idx / 4) * 1.1) * flankScale;
        centerX = ctx.playerX + this.playerVelX * 0.24 + perpX * side * spread;
        centerZ = ctx.playerZ + this.playerVelZ * 0.24 + perpZ * side * spread;
      } else {
        // Even cuts cross the opposite escape flank and fan across the clearing.
        const side = idx % 4 === 2 ? -1 : 1;
        const perpX = -Math.sin(liveAngle);
        const perpZ = Math.cos(liveAngle);
        const spread = (2.25 + Math.floor(idx / 4) * 1.15) * flankScale;
        centerX = ctx.playerX + perpX * side * spread;
        centerZ = ctx.playerZ + perpZ * side * spread;
      }

      const offX = centerX - this.arenaX;
      const offZ = centerZ - this.arenaZ;
      const offD = Math.hypot(offX, offZ);
      const maxOff = Math.max(4.5, this.arenaRadius * (isRoninP2 ? 0.80 : 0.72));
      if (offD > maxOff && offD > 0.0001) {
        const s = maxOff / offD;
        centerX = this.arenaX + offX * s;
        centerZ = this.arenaZ + offZ * s;
      }

      const rotY = Math.atan2(dirX, -dirZ);
      ctx.hazardPool.spawnBladeFlurryLine(
        centerX,
        centerZ,
        rotY,
        width,
        length,
        telegraph,
        isRoninP2 ? 0.22 : 0.16,
        dmg,
        colorHex,
      );

      // Phase 2 Horizon Sever: stamp wide, slower crimson detonation zones on alternate rhythmic beats!
      if (isRoninP2 && move.horizonGroundRadius && move.horizonGroundRadius > 0 && idx % 2 === 0) {
        ctx.hazardPool.spawnGroundCircle(
          centerX,
          centerZ,
          move.horizonGroundRadius,
          telegraph + 0.06,
          0.26,
          dmg,
          colorHex,
        );
      }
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
    const dmg = move.damage ?? enemy.damageOverride ?? 23;
    const colorHex = UNPARRYABLE_CRIMSON_HEX;
    const safeArenaR = this.arenaConstricted
      ? Math.max(5.5, this.arenaRadius - (this.arenaConstrictionInset + 0.3))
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

  /**
   * Boss 4 (Spire Vanguard) Sky-Jousting state machine (zero heap allocations):
   * - Stage 0 (0.35s): Ascend high into the sky (y -> +14, invulnerable while airborne).
   * - Stage 1 (2 passes in P1, 3 in P2): High-speed aerial passes across the terrace stamping
   *   delayed golden beam lanes (`telegraphTime: 1.35s`) along each flight path.
   * - Stage 2 (0.45s): Hover overhead with bright cyan parryable glint (`#7ef2ff`) locking dive target.
   * - Stage 3 (0.22s): Diving plunge straight down; parry triggers instant Posture Break (1.6s Stagger)
   *   and shatters any active Sun-Banner; dodging triggers shockwave ring + 1.15s punish window.
   */
  private tickSkyJoust(
    dt: number,
    move: BossMoveDef,
    enemy: Enemy,
    ctx: BossCombatContext,
  ): void {
    this.skyJoustStageTimer -= dt;
    const dur = Math.max(0.05, this.skyJoustStageDur);
    const u = Math.max(0, Math.min(1, 1 - this.skyJoustStageTimer / dur));

    if (this.skyJoustStage === 0) {
      // Stage 0: Rapid vertical ascent to +14 units (invulnerable).
      enemy.state = 'attack';
      enemy.vx = 0;
      enemy.vy = 0;
      enemy.attackHitRadius = 0;
      this.airHeight = Math.sin(u * Math.PI * 0.5) * SKY_JOUST_ASCENT_HEIGHT;
      if (this.skyJoustStageTimer <= 0) {
        this.beginSkyJoustPass(move, enemy, ctx);
      }
      return;
    }

    if (this.skyJoustStage === 1) {
      // Stage 1: Rapid aerial streak pass across the terrace.
      enemy.state = 'attack';
      enemy.attackHitRadius = 0;
      const dx = this.skyJoustEndX - this.skyJoustStartX;
      const dz = this.skyJoustEndZ - this.skyJoustStartZ;
      enemy.x = this.skyJoustStartX + dx * u;
      enemy.y = this.skyJoustStartZ + dz * u;
      // Tiny facing velocity hint so EnemyLayer rotates along the aerial streak without extra integration.
      const dLen = Math.hypot(dx, dz) || 1;
      enemy.vx = (dx / dLen) * 0.12;
      enemy.vy = (dz / dLen) * 0.12;
      // Swoop down to y = 5.0 at pass midpoint and climb back to y = 12.5 at exit.
      this.airHeight = 12.5 - Math.sin(u * Math.PI) * 7.5;

      // Optional radial prism bolt pulse shed at aerial swoop midpoint (Spire Vanguard Sky-Joust).
      if (!this.skyJoustPulseFired && u >= 0.48) {
        const pulseCount =
          this.phaseIndex >= 1
            ? (move.joustPassPulseCountP2 ?? move.joustPassPulseCount ?? 0)
            : (move.joustPassPulseCount ?? 0);
        if (pulseCount > 0) {
          this.skyJoustPulseFired = true;
          const pulseSpeed = move.joustPassPulseSpeed ?? 7.6;
          const pulseParryEvery = this.phaseIndex >= 1 ? 4 : 3;
          const pulseDmg = Math.round((move.damage ?? enemy.damageOverride ?? 25) * 0.72);
          ctx.hazardPool.spawnRadialBurst(
            enemy.x,
            enemy.y,
            pulseCount,
            pulseSpeed,
            this.skyJoustPassAngle + this.skyJoustPassIndex * 0.55,
            pulseParryEvery,
            pulseDmg,
            enemy.id,
            move.postureOnDeflect ?? this.deflectPostureDamage,
          );
        }
      }

      // Phase 2/3 Sky-Joust upgrade: drop staggered Sun/Noon Meteors along each flight path!
      if (this.skyJoustMeteorsToDrop > 0 && this.skyJoustMeteorsDropped < this.skyJoustMeteorsToDrop) {
        const safeArenaR = this.arenaConstricted
          ? Math.max(5.5, this.arenaRadius - (this.arenaConstrictionInset + 0.3))
          : Math.max(6.5, this.arenaRadius - 1.6);
        const meteorRad = move.meteorRadius ?? 2.0;
        const baseTele = move.meteorTelegraphTime ?? 1.18;
        const meteorDmg = Math.round((move.damage ?? enemy.damageOverride ?? 26) * 0.92);
        while (this.skyJoustMeteorsDropped < this.skyJoustMeteorsToDrop) {
          const k = this.skyJoustMeteorsDropped;
          const thresh = (k + 0.5) / this.skyJoustMeteorsToDrop;
          if (u < thresh) break;
          this.skyJoustMeteorsDropped += 1;
          let mx = enemy.x;
          let mz = enemy.y;
          const ox = mx - this.arenaX;
          const oz = mz - this.arenaZ;
          const od = Math.hypot(ox, oz);
          if (od > safeArenaR && od > 0.0001) {
            const s = safeArenaR / od;
            mx = this.arenaX + ox * s;
            mz = this.arenaZ + oz * s;
          }
          ctx.hazardPool.spawnMeteor(mx, mz, meteorRad, baseTele + k * 0.14, UNPARRYABLE_CRIMSON_HEX, meteorDmg);
        }
      }

      if (this.skyJoustStageTimer <= 0) {
        this.skyJoustPassesLeft -= 1;
        if (this.skyJoustPassesLeft > 0) {
          this.beginSkyJoustPass(move, enemy, ctx);
        } else {
          // Enter Stage 2: 0.45s hover telegraph with bright cyan (#7ef2ff) parryable glint!
          this.skyJoustStage = 2;
          this.skyJoustStageDur = SKY_JOUST_HOVER_TIME;
          this.skyJoustStageTimer = SKY_JOUST_HOVER_TIME;
          this.airHeight = SKY_JOUST_HOVER_HEIGHT;

          // Target the player's position clamped safely inside the terrace (respecting Eclipse/Noon constriction).
          let tx = ctx.playerX;
          let tz = ctx.playerZ;
          const ox = tx - this.arenaX;
          const oz = tz - this.arenaZ;
          const od = Math.hypot(ox, oz);
          const maxR = this.arenaConstricted
            ? Math.max(5.0, this.arenaRadius - this.arenaConstrictionInset - 0.8)
            : Math.max(5.0, this.arenaRadius - 1.5);
          if (od > maxR && od > 0.0001) {
            const s = maxR / od;
            tx = this.arenaX + ox * s;
            tz = this.arenaZ + oz * s;
          }
          this.skyJoustEndX = tx;
          this.skyJoustEndZ = tz;

          // Position hover point slightly back toward arena center so the dive reads dramatically.
          const toCX = this.arenaX - tx;
          const toCZ = this.arenaZ - tz;
          const toCLen = Math.hypot(toCX, toCZ);
          const hx = toCLen > 0.001 ? tx + (toCX / toCLen) * 2.2 : tx;
          const hz = toCLen > 0.001 ? tz + (toCZ / toCLen) * 2.2 : tz - 2.2;
          enemy.x = hx;
          enemy.y = hz;
          enemy.vx = 0;
          enemy.vy = 0;
          enemy.state = 'telegraph';
          enemy.telegraphDuration = SKY_JOUST_HOVER_TIME;
          enemy.stateTimer = SKY_JOUST_HOVER_TIME;
        }
      }
      return;
    }

    if (this.skyJoustStage === 2) {
      // Stage 2: 0.45s hover telegraph with bright cyan (#7ef2ff) parry cue.
      enemy.state = 'telegraph';
      enemy.stateTimer = Math.max(0, this.skyJoustStageTimer);
      enemy.vx = 0;
      enemy.vy = 0;
      enemy.attackHitRadius = 0;
      this.airHeight = SKY_JOUST_HOVER_HEIGHT + Math.sin(u * Math.PI) * 0.65;

      // Gently lead player during the first half of hover, then lock cleanly for readable parry/dodge timing.
      if (u < 0.50) {
        let tx = ctx.playerX;
        let tz = ctx.playerZ;
        const ox = tx - this.arenaX;
        const oz = tz - this.arenaZ;
        const od = Math.hypot(ox, oz);
        const maxR = this.arenaConstricted
          ? Math.max(5.0, this.arenaRadius - this.arenaConstrictionInset - 0.8)
          : Math.max(5.0, this.arenaRadius - 1.5);
        if (od > maxR && od > 0.0001) {
          const s = maxR / od;
          tx = this.arenaX + ox * s;
          tz = this.arenaZ + oz * s;
        }
        this.skyJoustEndX += (tx - this.skyJoustEndX) * Math.min(1, dt * 8.0);
        this.skyJoustEndZ += (tz - this.skyJoustEndZ) * Math.min(1, dt * 8.0);
      }

      if (this.skyJoustStageTimer <= 0) {
        // Enter Stage 3: Anti-air diving plunge straight down toward locked target!
        this.skyJoustStage = 3;
        this.skyJoustStageDur = SKY_JOUST_DIVE_TIME;
        this.skyJoustStageTimer = SKY_JOUST_DIVE_TIME;
        this.skyJoustStartX = enemy.x;
        this.skyJoustStartZ = enemy.y;
        this.moveHitConsumed = false;
        this.activeMoveHitRadius = move.hitRadius ?? 2.8;
        enemy.state = 'attack';
        enemy.attackDuration = SKY_JOUST_DIVE_TIME;
        enemy.stateTimer = SKY_JOUST_DIVE_TIME;
      }
      return;
    }

    // Stage 3: Anti-air diving plunge finisher (0.22s).
    enemy.state = 'attack';
    enemy.stateTimer = Math.max(0, this.skyJoustStageTimer);
    const diveEase = u * u;
    enemy.x = this.skyJoustStartX + (this.skyJoustEndX - this.skyJoustStartX) * u;
    enemy.y = this.skyJoustStartZ + (this.skyJoustEndZ - this.skyJoustStartZ) * u;
    this.airHeight = SKY_JOUST_HOVER_HEIGHT * (1 - diveEase);
    const ddx = this.skyJoustEndX - this.skyJoustStartX;
    const ddz = this.skyJoustEndZ - this.skyJoustStartZ;
    const dLen = Math.hypot(ddx, ddz) || 1;
    enemy.vx = (ddx / dLen) * 0.12;
    enemy.vy = (ddz / dLen) * 0.12;

    if (!this.moveHitConsumed && u >= 0.14) {
      enemy.attackHitRadius = this.activeMoveHitRadius;
    } else {
      enemy.attackHitRadius = 0;
    }

    if (this.skyJoustStageTimer <= 0) {
      // Unparried touchdown: impact shockwave ring + 1.15s punish window!
      this.airHeight = 0;
      enemy.x = this.skyJoustEndX;
      enemy.y = this.skyJoustEndZ;
      enemy.vx = 0;
      enemy.vy = 0;
      enemy.attackHitRadius = 0;
      const dmg = move.damage ?? enemy.damageOverride ?? 24;
      ctx.hazardPool.spawnShockwaveRing(
        enemy.x,
        enemy.y,
        move.ringMaxRadius ?? 12.2,
        10.5,
        0.74,
        dmg,
        UNPARRYABLE_CRIMSON_HEX,
      );
      this.openPunishWindow(enemy, move.punishRecovery ?? 1.15);
    }
  }

  /** Configure one high-speed Sky-Joust aerial streak pass and stamp its delayed golden beam lane. */
  private beginSkyJoustPass(move: BossMoveDef, enemy: Enemy, ctx: BossCombatContext): void {
    this.skyJoustStage = 1;
    this.skyJoustStageDur = SKY_JOUST_PASS_TIME;
    this.skyJoustStageTimer = SKY_JOUST_PASS_TIME;
    this.skyJoustMeteorsDropped = 0;
    this.skyJoustPulseFired = false;
    if (
      this.phaseIndex >= 1 &&
      (this.def.id === 'pale_sovereign' ||
        move.joustMeteorsP2 !== undefined ||
        move.joustMeteorsP3 !== undefined)
    ) {
      this.skyJoustMeteorsToDrop =
        this.phaseIndex >= 2 ? (move.joustMeteorsP3 ?? 3) : (move.joustMeteorsP2 ?? 2);
    } else {
      this.skyJoustMeteorsToDrop = 0;
    }

    const passIdx = this.skyJoustPassIndex;
    this.skyJoustPassIndex += 1;

    // Rotate ~115 deg each pass so consecutive lanes form crisp crisscrossing corridors through the player.
    const ang = this.skyJoustPassAngle + passIdx * 2.02;
    const dirX = Math.cos(ang);
    const dirZ = Math.sin(ang);

    let passCX = ctx.playerX;
    let passCZ = ctx.playerZ;
    const ox = passCX - this.arenaX;
    const oz = passCZ - this.arenaZ;
    const od = Math.hypot(ox, oz);
    const maxCenterOff = Math.max(4.5, this.arenaRadius * 0.52);
    if (od > maxCenterOff && od > 0.0001) {
      const s = maxCenterOff / od;
      passCX = this.arenaX + ox * s;
      passCZ = this.arenaZ + oz * s;
    }

    const halfSpan = Math.min(12.5, Math.max(8.5, this.arenaRadius - 1.2));
    this.skyJoustStartX = passCX - dirX * halfSpan;
    this.skyJoustStartZ = passCZ - dirZ * halfSpan;
    this.skyJoustEndX = passCX + dirX * halfSpan;
    this.skyJoustEndZ = passCZ + dirZ * halfSpan;
    enemy.x = this.skyJoustStartX;
    enemy.y = this.skyJoustStartZ;

    const rotY = Math.atan2(dirX, -dirZ);
    const dmg = move.damage ?? enemy.damageOverride ?? 24;
    ctx.hazardPool.spawnGroundLine(
      passCX,
      passCZ,
      rotY,
      move.beamWidth ?? 1.85,
      halfSpan * 2,
      move.beamTelegraphTime ?? 1.35,
      0.24,
      dmg,
      UNPARRYABLE_CRIMSON_HEX,
    );
    ctx.onSkyJoustPass?.(passCX, passCZ);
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
      if (target.attackKind === 'clone_ambush' && this.hasActiveClones) continue;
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
      if (target.attackKind === 'clone_ambush' && this.hasActiveClones) continue;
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
    if (m.weight <= 0) return false;
    if (this.phaseIndex < m.minPhase) return false;
    if (m.maxPhase !== undefined && this.phaseIndex > m.maxPhase) return false;
    if (!this.isBulletHellAllowed(m, allowBulletHell)) return false;
    return (
      m.attackKind === 'fan_volley' ||
      m.attackKind === 'radial_burst' ||
      m.attackKind === 'sweeping_wall' ||
      m.attackKind === 'spiral_barrage' ||
      m.attackKind === 'double_spiral' ||
      m.attackKind === 'lotus_curtain' ||
      m.attackKind === 'curving_ribbons' ||
      m.attackKind === 'bloom_cage' ||
      m.attackKind === 'multi_beam' ||
      m.attackKind === 'blade_flurry' ||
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
      m.attackKind !== 'curving_ribbons' &&
      m.attackKind !== 'bloom_cage' &&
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
    if (m.attackKind === 'clone_ambush' && this.hasActiveClones) return false;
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
