import * as THREE from 'three';
import {
  createAshSickleModel,
  createMoonlitOdachiModel,
  createSentinelGreatswordModel,
  PLAYER_BLADE_COLOR,
} from './ArticulatedRig';
import type { WeaponAssetId } from './Weapons';
import { disposeModelTree, setCastShadow } from './modelUtils';

/** Crisp baseline 3-phase slash cadence: windup -> active sweep -> recovery. */
export const SLASH_WINDUP = 0.08;
export const SLASH_ACTIVE = 0.11;
export const SLASH_RECOVERY = 0.16;
export const SLASH_TOTAL_DURATION = SLASH_WINDUP + SLASH_ACTIVE + SLASH_RECOVERY;
/** Dash-cancel & parry-cancel open halfway through attack recovery (>= 50% recovery) for 1H blades. */
export const SLASH_CANCEL_TIME = SLASH_WINDUP + SLASH_ACTIVE + SLASH_RECOVERY * 0.5;
/** Combo chain window after a swing ends before resetting back to strike 0. */
const COMBO_RESET_WINDOW = 0.65;
const PARRY_VISUAL_DURATION = 0.24;
const PARRY_SUCCESS_FLASH_DURATION = 0.10;
const BASE_REACH = 1.9;
const BASE_ARC_HALF_ANGLE = Math.PI / 2.4;

export type PlayerWeaponId = 'moonlit_blade' | 'sentinel_greatsword' | 'ash_twin_sickles';
export type PlayerWeaponGrip = '1h' | '2h' | 'dual';

export interface PlayerWeaponSpec {
  readonly id: PlayerWeaponId;
  readonly name: string;
  readonly shortName: string;
  readonly grip: PlayerWeaponGrip;
  readonly gripLabel: string;
  readonly torchCompatible: boolean;
  readonly description: string;
  readonly speedTag: string;
  readonly reachTag: string;
  readonly damageTag: string;
  /** Multiplier applied to base windup / active / recovery timings. */
  readonly swingDurationMult: number;
  /** Fraction of recovery elapsed before dash-cancel & parry-cancel open. */
  readonly cancelRecoveryFraction: number;
  /** Horizontal melee hit reach from traveler center, in world units. */
  readonly reach: number;
  /** Half angular width of the horizontal strike zone, in radians. */
  readonly arcHalfAngle: number;
  /** Multiplier applied to base sword HP damage. */
  readonly damageMult: number;
  /** Boss posture pressure dealt per melee strike. */
  readonly postureDamage: number;
  /** Enemy knockback multiplier on melee connect. */
  readonly knockbackMult: number;
  /** Forward micro-lunge multiplier on active sweep start. */
  readonly lungeMult: number;
  /** Blade emissive/accent color hex (clamped <= 1.05 perceived luma). */
  readonly bladeColorHex: number;
  /** Crescent slash-arc color hex (clamped <= 1.05 perceived luma). */
  readonly slashArcColorHex: number;
  /** Accent hex string for UI badges/cards. */
  readonly accentCss: string;
  /** True when swings alternate left/right direction cleanly. */
  readonly alternatingSwings: boolean;
  /** True when standard swings carry heavy hitstop, sparks, and brief mob stagger. */
  readonly heavyImpact: boolean;
  /** Base hits dealt to Boss 4/5 Sun-Banners per swing. */
  readonly bannerHitWeight: number;
}

export const PLAYER_WEAPON_ORDER: readonly PlayerWeaponId[] = [
  'moonlit_blade',
  'sentinel_greatsword',
  'ash_twin_sickles',
];

export const PLAYER_WEAPONS: Readonly<Record<PlayerWeaponId, PlayerWeaponSpec>> = {
  moonlit_blade: {
    id: 'moonlit_blade',
    name: 'Moonlit Blade',
    shortName: 'MOONLIT BLADE',
    grip: '1h',
    gripLabel: '1H · TORCH OK',
    torchCompatible: true,
    description: 'Balanced 1-handed moonlit odachi with crisp arcs and full off-hand torch pairing.',
    speedTag: 'Balanced',
    reachTag: 'Med Reach',
    damageTag: '1.0× DMG',
    swingDurationMult: 1.0,
    cancelRecoveryFraction: 0.50,
    reach: BASE_REACH,
    arcHalfAngle: BASE_ARC_HALF_ANGLE,
    damageMult: 1.0,
    postureDamage: 8,
    knockbackMult: 1.0,
    lungeMult: 1.0,
    bladeColorHex: PLAYER_BLADE_COLOR,
    slashArcColorHex: 0xaef2ff,
    accentCss: '#9cecff',
    alternatingSwings: false,
    heavyImpact: false,
    bannerHitWeight: 1,
  },
  sentinel_greatsword: {
    id: 'sentinel_greatsword',
    name: "Sentinel's Greatsword",
    shortName: 'GREATSWORD',
    grip: '2h',
    gripLabel: '2H · HEAVY',
    torchCompatible: false,
    description: 'Broad notched glacial-blue greatsword with +35% wider reach and heavy stagger impact.',
    speedTag: 'Slow (1.35×)',
    reachTag: '+35% Reach',
    damageTag: '1.55× DMG',
    swingDurationMult: 1.35,
    cancelRecoveryFraction: 0.55,
    reach: BASE_REACH * 1.35,
    arcHalfAngle: BASE_ARC_HALF_ANGLE * 1.35,
    damageMult: 1.55,
    postureDamage: 22,
    knockbackMult: 1.45,
    lungeMult: 1.15,
    bladeColorHex: 0x66c2ff,
    slashArcColorHex: 0x74cbff,
    accentCss: '#66c2ff',
    alternatingSwings: false,
    heavyImpact: true,
    bannerHitWeight: 2,
  },
  ash_twin_sickles: {
    id: 'ash_twin_sickles',
    name: 'Ash Twin-Sickles',
    shortName: 'TWIN-SICKLES',
    grip: 'dual',
    gripLabel: 'DUAL · AGILE',
    torchCompatible: false,
    description: 'Rapid alternating jade-silver sickles with the fastest dash-cancel window for bullet weaving.',
    speedTag: 'Fast (0.68×)',
    reachTag: 'Close Reach',
    damageTag: '0.65× DMG',
    swingDurationMult: 0.68,
    cancelRecoveryFraction: 0.30,
    reach: 1.62,
    arcHalfAngle: Math.PI / 2.6,
    damageMult: 0.65,
    postureDamage: 5,
    knockbackMult: 0.78,
    lungeMult: 0.86,
    bladeColorHex: 0x88f2c4,
    slashArcColorHex: 0x9cf7d2,
    accentCss: '#88f2c4',
    alternatingSwings: true,
    heavyImpact: false,
    bannerHitWeight: 1,
  },
};

interface SwordMatRef {
  mat: THREE.MeshStandardMaterial;
  baseEmissive: THREE.Color;
  baseIntensity: number;
  isBlade: boolean;
}

/**
 * Live 3D weapon controller attached to the player's right-hand & left-hand pivots.
 * Pre-allocates ALL 3 weapon models once at initialization so swapping weapons performs
 * zero geometry/material allocations and zero runtime heap allocations.
 */
export class Weapon {
  /** How far the active blade reaches from the traveler's centre, in world units. */
  public reach = PLAYER_WEAPONS.moonlit_blade.reach;
  /** Half the angular width of the active swing arc, in radians. */
  public arcHalfAngle = PLAYER_WEAPONS.moonlit_blade.arcHalfAngle;

  private readonly handPivot: THREE.Group;
  private readonly leftHandPivot: THREE.Group;

  // Pre-allocated weapon meshes (allocated once in constructor, toggled via `.visible` only).
  private readonly moonlitModel: THREE.Group;
  private readonly greatswordModel: THREE.Group;
  private readonly rightSickleModel: THREE.Group;
  private readonly leftSickleModel: THREE.Group;

  private readonly matRefsByWeapon: Readonly<Record<PlayerWeaponId, SwordMatRef[]>>;
  private activeMatRefs: SwordMatRef[];
  private equippedId: PlayerWeaponId = 'moonlit_blade';

  // Active phase durations derived from equipped weapon spec (scalars, zero allocs).
  private windupDur = SLASH_WINDUP;
  private activeDur = SLASH_ACTIVE;
  private recoveryDur = SLASH_RECOVERY;
  private totalDur = SLASH_TOTAL_DURATION;
  private cancelTime = SLASH_CANCEL_TIME;

  private angle = 0;
  private swinging = false;
  private swingT = 0;
  private swingCount = 0;
  private comboStep = 0;
  private comboResetTimer = 0;
  private currentSwingDir: 1 | -1 = 1;
  private chainedSwing = false;
  private activeLungeQueued = false;
  private lungeTriggeredThisSwing = false;
  private parrying = false;
  private parryT = 0;
  private parrySuccessFlashTimer = 0;
  private emissiveDirty = false;

  constructor(handPivot: THREE.Group, leftHandPivot: THREE.Group) {
    this.handPivot = handPivot;
    this.leftHandPivot = leftHandPivot;

    // 1. Moonlit Blade (Default 1H odachi, #9cecff)
    this.moonlitModel = createMoonlitOdachiModel(PLAYER_WEAPONS.moonlit_blade.bladeColorHex);
    this.moonlitModel.rotation.x = -Math.PI / 2;
    this.applyTrueScale(this.moonlitModel, PLAYER_WEAPONS.moonlit_blade.reach, 1.68, 1.08);
    setCastShadow(this.moonlitModel, true);
    this.handPivot.add(this.moonlitModel);

    // 2. Sentinel's Greatsword (Heavy 2H notched glacial-blue greatsword, #66c2ff)
    this.greatswordModel = createSentinelGreatswordModel(
      PLAYER_WEAPONS.sentinel_greatsword.bladeColorHex,
    );
    this.greatswordModel.rotation.x = -Math.PI / 2;
    this.applyTrueScale(this.greatswordModel, PLAYER_WEAPONS.sentinel_greatsword.reach, 2.18, 1.18);
    setCastShadow(this.greatswordModel, true);
    this.greatswordModel.visible = false;
    this.handPivot.add(this.greatswordModel);

    // 3. Ash Twin-Sickles (Agile Dual pale jade-silver sickles, #88f2c4)
    this.rightSickleModel = createAshSickleModel(
      PLAYER_WEAPONS.ash_twin_sickles.bladeColorHex,
      0x131820,
      false,
    );
    this.rightSickleModel.rotation.x = -Math.PI / 2;
    this.applyTrueScale(this.rightSickleModel, PLAYER_WEAPONS.ash_twin_sickles.reach, 1.18, 1.06);
    setCastShadow(this.rightSickleModel, true);
    this.rightSickleModel.visible = false;
    this.handPivot.add(this.rightSickleModel);

    this.leftSickleModel = createAshSickleModel(
      PLAYER_WEAPONS.ash_twin_sickles.bladeColorHex,
      0x131820,
      true,
    );
    this.leftSickleModel.rotation.x = -Math.PI / 2;
    this.applyTrueScale(this.leftSickleModel, PLAYER_WEAPONS.ash_twin_sickles.reach, 1.18, 1.06);
    setCastShadow(this.leftSickleModel, true);
    this.leftSickleModel.visible = false;
    this.leftHandPivot.add(this.leftSickleModel);

    this.matRefsByWeapon = {
      moonlit_blade: this.collectSwordMaterials([this.moonlitModel]),
      sentinel_greatsword: this.collectSwordMaterials([this.greatswordModel]),
      ash_twin_sickles: this.collectSwordMaterials([this.rightSickleModel, this.leftSickleModel]),
    };
    this.activeMatRefs = this.matRefsByWeapon.moonlit_blade;
    this.syncTimingAndVisibility();
  }

  /**
   * Scale a weapon mesh visually so its blade tip reaches ~88% of the actual
   * 2D melee hit radius (`reach + avgEnemyRadius`) during the horizontal sweep.
   */
  private applyTrueScale(
    model: THREE.Group,
    reach: number,
    baseTipLength: number,
    widthScale: number,
  ): void {
    const targetTipFromHand = Math.max(1.05, (reach + 0.72) * 0.88 - 0.46);
    const lengthScale = targetTipFromHand / baseTipLength;
    model.scale.set(widthScale, lengthScale, widthScale);
  }

  private collectSwordMaterials(models: readonly THREE.Group[]): SwordMatRef[] {
    const refs: SwordMatRef[] = [];
    const seen = new Map<THREE.MeshStandardMaterial, SwordMatRef>();
    for (let i = 0; i < models.length; i++) {
      models[i].traverse((node) => {
        if (!(node instanceof THREE.Mesh)) return;
        const mat = node.material;
        if (mat instanceof THREE.MeshStandardMaterial) {
          const existing = seen.get(mat);
          if (existing) {
            if (node.userData.isBlade === true) existing.isBlade = true;
          } else {
            const ref: SwordMatRef = {
              mat,
              baseEmissive: mat.emissive.clone(),
              baseIntensity: mat.emissiveIntensity,
              isBlade: node.userData.isBlade === true,
            };
            seen.set(mat, ref);
            refs.push(ref);
          }
        }
      });
    }
    return refs;
  }

  private syncTimingAndVisibility(): void {
    const spec = PLAYER_WEAPONS[this.equippedId];
    this.reach = spec.reach;
    this.arcHalfAngle = spec.arcHalfAngle;
    this.windupDur = SLASH_WINDUP * spec.swingDurationMult;
    this.activeDur = SLASH_ACTIVE * spec.swingDurationMult;
    this.recoveryDur = SLASH_RECOVERY * spec.swingDurationMult;
    this.totalDur = this.windupDur + this.activeDur + this.recoveryDur;
    this.cancelTime = this.windupDur + this.activeDur + this.recoveryDur * spec.cancelRecoveryFraction;

    this.moonlitModel.visible = this.equippedId === 'moonlit_blade';
    this.greatswordModel.visible = this.equippedId === 'sentinel_greatsword';
    const isDual = this.equippedId === 'ash_twin_sickles';
    this.rightSickleModel.visible = isDual;
    this.leftSickleModel.visible = isDual;
    this.activeMatRefs = this.matRefsByWeapon[this.equippedId];
  }

  private restoreBladeEmissive(): void {
    if (!this.emissiveDirty) return;
    this.emissiveDirty = false;
    const refs = this.activeMatRefs;
    for (let i = 0; i < refs.length; i++) {
      const ref = refs[i];
      ref.mat.emissive.copy(ref.baseEmissive);
      ref.mat.emissiveIntensity = ref.baseIntensity;
    }
  }

  /** Zero-allocation swap between the 3 pre-allocated player weapons. */
  public equipWeapon(id: PlayerWeaponId): void {
    if (id === this.equippedId) return;
    this.restoreBladeEmissive();
    if (this.swinging) {
      this.swinging = false;
      this.swingT = 0;
      this.lungeTriggeredThisSwing = false;
      this.activeLungeQueued = false;
    }
    this.comboStep = 0;
    this.comboResetTimer = 0;
    this.currentSwingDir = 1;
    this.chainedSwing = false;
    this.handPivot.rotation.y = 0;
    this.leftHandPivot.rotation.y = 0;
    this.equippedId = id;
    this.syncTimingAndVisibility();
  }

  /** Temporarily reveal all pre-allocated weapon models during shader warm-up (zero first-swap hitch). */
  public setWarmupVisible(warmup: boolean): void {
    if (warmup) {
      this.moonlitModel.visible = true;
      this.greatswordModel.visible = true;
      this.rightSickleModel.visible = true;
      this.leftSickleModel.visible = true;
    } else {
      this.syncTimingAndVisibility();
    }
  }

  public get equippedWeaponId(): PlayerWeaponId {
    return this.equippedId;
  }

  public get spec(): Readonly<PlayerWeaponSpec> {
    return PLAYER_WEAPONS[this.equippedId];
  }

  public get swingDir(): 1 | -1 {
    return this.currentSwingDir;
  }

  /** Current 0-based combo strike index (`0`, `1`, `2`) for articulated rig choreography. */
  public get comboIndex(): number {
    return Math.max(0, this.comboStep - 1);
  }

  /** True when the current swing chained directly from the previous swing's follow-through. */
  public get isChainedSwing(): boolean {
    return this.chainedSwing;
  }

  public update(
    dt: number,
    aimX: number,
    aimY: number,
    _worldX: number,
    _worldY: number,
  ): void {
    let dirX = aimX;
    let dirY = aimY;
    const len = Math.hypot(dirX, dirY);
    if (len > 0.001) {
      dirX /= len;
      dirY /= len;
      this.angle = Math.atan2(dirX, dirY);
    }

    if (this.parrySuccessFlashTimer > 0) {
      this.parrySuccessFlashTimer = Math.max(0, this.parrySuccessFlashTimer - dt);
    }

    if (!this.swinging && this.comboResetTimer > 0) {
      this.comboResetTimer = Math.max(0, this.comboResetTimer - dt);
      if (this.comboResetTimer <= 0) {
        this.comboStep = 0;
      }
    }

    const refs = this.activeMatRefs;
    const spec = PLAYER_WEAPONS[this.equippedId];

    if (this.parrying) {
      this.parryT += dt;
      const p = Math.min(1, this.parryT / PARRY_VISUAL_DURATION);
      // ArticulatedRig drives the full diagonal chest guard; keep a subtle wrist snap + blade glint.
      this.handPivot.rotation.y = Math.sin(p * Math.PI) * 0.22;
      this.leftHandPivot.rotation.y = -Math.sin(p * Math.PI) * 0.20;
      const glint = p < 0.35 ? 1 - p / 0.35 : 0;
      const successBoost =
        this.parrySuccessFlashTimer > 0
          ? (this.parrySuccessFlashTimer / PARRY_SUCCESS_FLASH_DURATION) * 1.15
          : 0;
      const intensity = Math.min(1.05, glint * 0.92 + successBoost);
      this.emissiveDirty = true;
      for (let i = 0; i < refs.length; i++) {
        const ref = refs[i];
        // Electric Cyan -> bright white (#7ef2ff / #d6fbff) parry guard & clash flash.
        ref.mat.emissive.setRGB(
          successBoost > 0.05 ? 0.84 : 0.494,
          successBoost > 0.05 ? 0.985 : 0.949,
          1.0,
        );
        ref.mat.emissiveIntensity = Math.min(1.08, ref.baseIntensity + intensity);
      }
      if (p >= 1) {
        this.parrying = false;
        this.handPivot.rotation.y = 0;
        this.leftHandPivot.rotation.y = 0;
        if (this.parrySuccessFlashTimer <= 0) {
          this.restoreBladeEmissive();
        }
      }
    } else if (this.swinging) {
      const prevT = this.swingT;
      this.swingT += dt;

      // Queue the crisp forward micro-lunge on the exact frame the active sweep opens.
      if (!this.lungeTriggeredThisSwing && prevT < this.windupDur && this.swingT >= this.windupDur) {
        this.lungeTriggeredThisSwing = true;
        this.activeLungeQueued = true;
      }

      const windFrac = this.windupDur / this.totalDur;
      const activeEndFrac = (this.windupDur + this.activeDur) / this.totalDur;
      const p = Math.min(1, this.swingT / this.totalDur);
      // Complementary wrist roll synced to windup / carry-through / 45% follow-through settle.
      const dirSign = this.currentSwingDir;
      let wrist: number;
      if (p < windFrac) {
        const wu = p / windFrac;
        const startW = this.chainedSwing ? -0.46 * dirSign : 0;
        wrist = startW + (-0.34 * dirSign - startW) * wu;
      } else if (p < activeEndFrac) {
        const a = (p - windFrac) / (activeEndFrac - windFrac);
        wrist = (-0.34 + 0.82 * a) * dirSign;
      } else {
        const r = (p - activeEndFrac) / (1 - activeEndFrac);
        // Hold follow-through wrist roll for first 45% of recovery before smoothly relaxing to guard.
        const relax = r < 0.45 ? 0 : (r - 0.45) / 0.55;
        wrist = 0.48 * dirSign * (1 - relax);
      }
      if (spec.grip === 'dual' && this.currentSwingDir < 0) {
        this.handPivot.rotation.y = 0;
        this.leftHandPivot.rotation.y = wrist;
      } else {
        this.handPivot.rotation.y = wrist;
        this.leftHandPivot.rotation.y = 0;
      }

      // Electric Cyan -> bright white blade flash on successful parry (clamped <= 1.08 luma).
      if (this.parrySuccessFlashTimer > 0) {
        const f = this.parrySuccessFlashTimer / PARRY_SUCCESS_FLASH_DURATION;
        this.emissiveDirty = true;
        for (let i = 0; i < refs.length; i++) {
          const ref = refs[i];
          ref.mat.emissive.setRGB(0.494 + 0.346 * f, 0.949 + 0.036 * f, 1.0);
          ref.mat.emissiveIntensity = Math.min(1.08, ref.baseIntensity + f * 0.98);
        }
      } else if (p >= windFrac && p <= activeEndFrac) {
        const streak = Math.sin(((p - windFrac) / (activeEndFrac - windFrac)) * Math.PI);
        const boost = this.isHeavyFinisher || spec.heavyImpact ? 0.42 : 0.28;
        for (let i = 0; i < refs.length; i++) {
          const ref = refs[i];
          if (ref.isBlade) {
            ref.mat.emissive.setHex(spec.bladeColorHex);
            ref.mat.emissiveIntensity = Math.min(1.02, ref.baseIntensity + streak * boost);
            this.emissiveDirty = true;
          } else {
            ref.mat.emissive.copy(ref.baseEmissive);
            ref.mat.emissiveIntensity = ref.baseIntensity;
          }
        }
      } else {
        this.restoreBladeEmissive();
      }

      if (this.swingT >= this.totalDur) {
        this.swinging = false;
        this.swingT = 0;
        this.handPivot.rotation.y = 0;
        this.leftHandPivot.rotation.y = 0;
        this.comboResetTimer = COMBO_RESET_WINDOW;
        this.restoreBladeEmissive();
      }
    } else {
      this.handPivot.rotation.y = 0;
      this.leftHandPivot.rotation.y = 0;
      if (this.parrySuccessFlashTimer > 0) {
        const f = this.parrySuccessFlashTimer / PARRY_SUCCESS_FLASH_DURATION;
        this.emissiveDirty = true;
        for (let i = 0; i < refs.length; i++) {
          const ref = refs[i];
          ref.mat.emissive.setRGB(0.494 + 0.346 * f, 0.949 + 0.036 * f, 1.0);
          ref.mat.emissiveIntensity = Math.min(1.08, ref.baseIntensity + f * 0.98);
        }
      } else {
        this.restoreBladeEmissive();
      }
    }
  }

  /** Legacy compatibility hook (zero allocations — weapons are pre-allocated). */
  public setWeaponAsset(_assetId: WeaponAssetId): void {}

  /** Update the combat reach / arc override if needed. */
  public setCombat(reach: number, arcHalfAngle: number): void {
    this.reach = reach;
    this.arcHalfAngle = arcHalfAngle;
  }

  /** Recolour hook kept for API compatibility (tints are baked into the models). */
  public setTint(_r: number, _g: number, _b: number): void {}

  public swing(): boolean {
    if (this.swinging) return false;
    const isChaining = this.comboResetTimer > 0 && this.comboStep > 0;
    this.swinging = true;
    this.swingT = 0;
    this.swingCount += 1;
    this.comboStep = (this.comboStep % 3) + 1;
    const spec = PLAYER_WEAPONS[this.equippedId];
    if (isChaining) {
      // Flip swingDir directly from the previous follow-through (+110° -> -110°) for figure-eight swordsmanship!
      this.currentSwingDir = this.currentSwingDir === 1 ? -1 : 1;
      this.chainedSwing = true;
    } else if (spec.alternatingSwings) {
      this.currentSwingDir = (this.swingCount & 1) === 1 ? 1 : -1;
      this.chainedSwing = false;
    } else {
      this.currentSwingDir = 1;
      this.chainedSwing = false;
    }
    this.comboResetTimer = COMBO_RESET_WINDOW;
    this.lungeTriggeredThisSwing = false;
    this.activeLungeQueued = false;
    return true;
  }

  /** Immediately cancel an in-flight swing (used for dash-cancel & parry-cancel). */
  public cancelSwing(): void {
    if (!this.swinging) return;
    this.swinging = false;
    this.swingT = 0;
    this.lungeTriggeredThisSwing = false;
    this.activeLungeQueued = false;
    this.handPivot.rotation.y = 0;
    this.leftHandPivot.rotation.y = 0;
    this.restoreBladeEmissive();
  }

  /** Begin the brief horizontal guard sweep + blade glint. */
  public parry(): void {
    this.parrying = true;
    this.parryT = 0;
  }

  /** Immediately cancel the parry visual pose (e.g. dash-cancel or riposte slash). */
  public cancelParry(): void {
    if (!this.parrying) return;
    this.parrying = false;
    this.parryT = 0;
    this.handPivot.rotation.y = 0;
    this.leftHandPivot.rotation.y = 0;
    if (this.parrySuccessFlashTimer <= 0) {
      this.restoreBladeEmissive();
    }
  }

  /** Crisp silver-amber clash flash on the blade when a parry connects. */
  public triggerParrySuccessFlash(): void {
    this.parrySuccessFlashTimer = PARRY_SUCCESS_FLASH_DURATION;
  }

  /** Reset transient swing/parry state on level reload or respawn. */
  public resetState(): void {
    this.swinging = false;
    this.swingT = 0;
    this.comboStep = 0;
    this.comboResetTimer = 0;
    this.currentSwingDir = 1;
    this.chainedSwing = false;
    this.lungeTriggeredThisSwing = false;
    this.activeLungeQueued = false;
    this.parrying = false;
    this.parryT = 0;
    this.parrySuccessFlashTimer = 0;
    this.handPivot.rotation.y = 0;
    this.leftHandPivot.rotation.y = 0;
    this.restoreBladeEmissive();
  }

  /** Consume the one-shot micro-lunge impulse fired when the active sweep begins. */
  public consumeActiveLunge(): boolean {
    if (!this.activeLungeQueued) return false;
    this.activeLungeQueued = false;
    return true;
  }

  /** True while any phase of a swing (windup / active / recovery) is playing. */
  public get isSwinging(): boolean {
    return this.swinging;
  }

  /** True strictly during the active damage sweep window of the equipped weapon. */
  public get isAttackActive(): boolean {
    return this.swinging && this.swingT >= this.windupDur && this.swingT <= this.windupDur + this.activeDur;
  }

  /** True when idle OR at/past the equipped weapon's recovery cancel threshold. */
  public get canCancelAttack(): boolean {
    return !this.swinging || this.swingT >= this.cancelTime;
  }

  /** True on the 3rd strike of a combo chain (triggers heavy hit-stop & stronger punch). */
  public get isHeavyFinisher(): boolean {
    return this.comboStep === 3;
  }

  /** Normalized 0..1 progress through the full slash (0 when idle). */
  public get swingProgress(): number {
    return this.swinging ? Math.min(1, this.swingT / this.totalDur) : 0;
  }

  /** Normalized 0..1 progress through the active parry visual guard (0 when idle). */
  public get parryProgress(): number {
    return this.parrying ? Math.min(1, this.parryT / PARRY_VISUAL_DURATION) : 0;
  }

  /** Increments once per new swing so the combat system can dedupe hits. */
  public get swingId(): number {
    return this.swingCount;
  }

  /** The aim direction (radians, atan2 convention) of the current or last swing. */
  public get aimAngle(): number {
    return this.angle;
  }

  public dispose(): void {
    this.handPivot.remove(this.moonlitModel);
    this.handPivot.remove(this.greatswordModel);
    this.handPivot.remove(this.rightSickleModel);
    this.leftHandPivot.remove(this.leftSickleModel);
    disposeModelTree(this.moonlitModel);
    disposeModelTree(this.greatswordModel);
    disposeModelTree(this.rightSickleModel);
    disposeModelTree(this.leftSickleModel);
  }
}
