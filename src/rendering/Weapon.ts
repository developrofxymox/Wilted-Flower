import * as THREE from 'three';
import { createMoonlitOdachiModel, PLAYER_BLADE_COLOR } from './ArticulatedRig';
import { createLanternBladeModel, type WeaponAssetId } from './Weapons';
import { disposeModelTree, setCastShadow } from './modelUtils';

/** Crisp 3-phase slash cadence: windup -> active sweep -> recovery. */
export const SLASH_WINDUP = 0.08;
export const SLASH_ACTIVE = 0.11;
export const SLASH_RECOVERY = 0.16;
export const SLASH_TOTAL_DURATION = SLASH_WINDUP + SLASH_ACTIVE + SLASH_RECOVERY;
/** Dash-cancel & parry-cancel open halfway through attack recovery (>= 50% recovery). */
export const SLASH_CANCEL_TIME = SLASH_WINDUP + SLASH_ACTIVE + SLASH_RECOVERY * 0.5;
/** Combo chain window after a swing ends before resetting back to strike 0. */
const COMBO_RESET_WINDOW = 0.65;
const PARRY_VISUAL_DURATION = 0.24;
const PARRY_SUCCESS_FLASH_DURATION = 0.10;

interface SwordMatRef {
  mat: THREE.MeshStandardMaterial;
  baseEmissive: THREE.Color;
  baseIntensity: number;
  isBlade: boolean;
}

/**
 * Live 3D sword attached to the player's right-hand pivot. Drives the tightened
 * 3-phase slash rhythm (windup / active / recovery), 50%-recovery cancel window,
 * forward micro-lunge pulse, and blade glint feedback with zero per-frame allocations.
 */
export class Weapon {
  /** How far the blade reaches from the traveler's centre, in world units. */
  public reach = 1.9;
  /** Half the angular width of the swing arc, in radians. */
  public arcHalfAngle = Math.PI / 2.4;

  private readonly handPivot: THREE.Group;
  private swordModel: THREE.Group;
  private equippedAssetId: WeaponAssetId = 'weapon_iron_sword';

  private angle = 0;
  private swinging = false;
  private swingT = 0;
  private swingCount = 0;
  private comboStep = 0;
  private comboResetTimer = 0;
  private activeLungeQueued = false;
  private lungeTriggeredThisSwing = false;
  private parrying = false;
  private parryT = 0;
  private parrySuccessFlashTimer = 0;
  private swordMatRefs: SwordMatRef[] = [];
  private emissiveDirty = false;

  constructor(handPivot: THREE.Group) {
    this.handPivot = handPivot;
    this.swordModel = createMoonlitOdachiModel(PLAYER_BLADE_COLOR);
    // Lay the blade flat so its +Y "up" points forward (+Z) inside the flipped weaponMount.
    this.swordModel.rotation.x = -Math.PI / 2;
    this.applyBladeTrueScale();
    setCastShadow(this.swordModel, true);
    this.handPivot.add(this.swordModel);
    this.cacheSwordMaterials();
  }

  /**
   * Scale the player's equipped sword visually so its tip reaches ~88% of the actual
   * 2D melee hit radius (`reach + avgEnemyRadius`) during the horizontal sweep.
   */
  private applyBladeTrueScale(): void {
    const baseTipLength = this.equippedAssetId === 'weapon_lantern_blade' ? 1.52 : 1.68;
    const targetTipFromHand = Math.max(1.2, (this.reach + 0.72) * 0.88 - 0.46);
    const lengthScale = targetTipFromHand / baseTipLength;
    const widthScale = this.equippedAssetId === 'weapon_lantern_blade' ? 1.0 : 1.08;
    this.swordModel.scale.set(widthScale, lengthScale, widthScale);
  }

  private cacheSwordMaterials(): void {
    this.swordMatRefs = [];
    this.emissiveDirty = false;
    const seen = new Map<THREE.MeshStandardMaterial, SwordMatRef>();
    this.swordModel.traverse((node) => {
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
          this.swordMatRefs.push(ref);
        }
      }
    });
  }

  private restoreBladeEmissive(): void {
    if (!this.emissiveDirty) return;
    this.emissiveDirty = false;
    for (let i = 0; i < this.swordMatRefs.length; i++) {
      const ref = this.swordMatRefs[i];
      ref.mat.emissive.copy(ref.baseEmissive);
      ref.mat.emissiveIntensity = ref.baseIntensity;
    }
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

    if (this.parrying) {
      this.parryT += dt;
      const p = Math.min(1, this.parryT / PARRY_VISUAL_DURATION);
      // ArticulatedRig drives the full diagonal chest guard; keep a subtle wrist snap + blade glint.
      this.handPivot.rotation.y = Math.sin(p * Math.PI) * 0.22;
      const glint = p < 0.35 ? 1 - p / 0.35 : 0;
      const successBoost =
        this.parrySuccessFlashTimer > 0
          ? (this.parrySuccessFlashTimer / PARRY_SUCCESS_FLASH_DURATION) * 1.15
          : 0;
      const intensity = Math.min(1.05, glint * 0.92 + successBoost);
      for (let i = 0; i < this.swordMatRefs.length; i++) {
        const ref = this.swordMatRefs[i];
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
        if (this.parrySuccessFlashTimer <= 0) {
          this.restoreBladeEmissive();
        }
      }
    } else if (this.swinging) {
      const prevT = this.swingT;
      this.swingT += dt;

      // Queue the crisp forward micro-lunge on the exact frame the active sweep opens.
      if (!this.lungeTriggeredThisSwing && prevT < SLASH_WINDUP && this.swingT >= SLASH_WINDUP) {
        this.lungeTriggeredThisSwing = true;
        this.activeLungeQueued = true;
      }

      const windFrac = SLASH_WINDUP / SLASH_TOTAL_DURATION;
      const activeEndFrac = (SLASH_WINDUP + SLASH_ACTIVE) / SLASH_TOTAL_DURATION;
      const p = Math.min(1, this.swingT / SLASH_TOTAL_DURATION);
      // Complementary wrist flick synced to windup / active sweep / recovery.
      let wrist: number;
      if (p < windFrac) {
        wrist = -0.32 * (p / windFrac);
      } else if (p < activeEndFrac) {
        const a = (p - windFrac) / (activeEndFrac - windFrac);
        wrist = -0.32 + 0.78 * a;
      } else {
        const r = (p - activeEndFrac) / (1 - activeEndFrac);
        wrist = 0.46 * (1 - r);
      }
      this.handPivot.rotation.y = wrist;

      // Electric Cyan -> bright white blade flash on successful parry (clamped <= 1.08 luma).
      if (this.parrySuccessFlashTimer > 0) {
        const f = this.parrySuccessFlashTimer / PARRY_SUCCESS_FLASH_DURATION;
        for (let i = 0; i < this.swordMatRefs.length; i++) {
          const ref = this.swordMatRefs[i];
          ref.mat.emissive.setRGB(0.494 + 0.346 * f, 0.949 + 0.036 * f, 1.0);
          ref.mat.emissiveIntensity = Math.min(1.08, ref.baseIntensity + f * 0.98);
        }
      } else if (p >= windFrac && p <= activeEndFrac) {
        const streak = Math.sin(((p - windFrac) / (activeEndFrac - windFrac)) * Math.PI);
        const boost = this.isHeavyFinisher ? 0.42 : 0.28;
        for (let i = 0; i < this.swordMatRefs.length; i++) {
          const ref = this.swordMatRefs[i];
          if (ref.isBlade) {
            ref.mat.emissive.setHex(PLAYER_BLADE_COLOR);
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

      if (this.swingT >= SLASH_TOTAL_DURATION) {
        this.swinging = false;
        this.swingT = 0;
        this.handPivot.rotation.y = 0;
        this.comboResetTimer = COMBO_RESET_WINDOW;
        this.restoreBladeEmissive();
      }
    } else {
      this.handPivot.rotation.y = 0;
      if (this.parrySuccessFlashTimer > 0) {
        const f = this.parrySuccessFlashTimer / PARRY_SUCCESS_FLASH_DURATION;
        this.emissiveDirty = true;
        for (let i = 0; i < this.swordMatRefs.length; i++) {
          const ref = this.swordMatRefs[i];
          ref.mat.emissive.setRGB(0.494 + 0.346 * f, 0.949 + 0.036 * f, 1.0);
          ref.mat.emissiveIntensity = Math.min(1.08, ref.baseIntensity + f * 0.98);
        }
      } else {
        this.restoreBladeEmissive();
      }
    }
  }

  /** Swap between the moonlit odachi and the lantern blade models. */
  public setWeaponAsset(assetId: WeaponAssetId): void {
    if (assetId === this.equippedAssetId) return;
    this.equippedAssetId = assetId;
    this.handPivot.remove(this.swordModel);
    disposeModelTree(this.swordModel);
    this.swordModel =
      assetId === 'weapon_lantern_blade'
        ? createLanternBladeModel()
        : createMoonlitOdachiModel(PLAYER_BLADE_COLOR);
    this.swordModel.rotation.x = -Math.PI / 2;
    this.applyBladeTrueScale();
    setCastShadow(this.swordModel, true);
    this.handPivot.add(this.swordModel);
    this.cacheSwordMaterials();
  }

  /** Update the combat reach / arc from the equipped weapon. */
  public setCombat(reach: number, arcHalfAngle: number): void {
    if (this.reach !== reach) {
      this.reach = reach;
      this.applyBladeTrueScale();
    }
    this.arcHalfAngle = arcHalfAngle;
  }

  /** Recolour hook kept for API compatibility (tints are baked into the models). */
  public setTint(_r: number, _g: number, _b: number): void {}

  public swing(): boolean {
    if (this.swinging) return false;
    this.swinging = true;
    this.swingT = 0;
    this.swingCount += 1;
    this.comboStep = (this.comboStep % 3) + 1;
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
    this.lungeTriggeredThisSwing = false;
    this.activeLungeQueued = false;
    this.parrying = false;
    this.parryT = 0;
    this.parrySuccessFlashTimer = 0;
    this.handPivot.rotation.y = 0;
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

  /** True strictly during the `0.11s` active damage sweep window. */
  public get isAttackActive(): boolean {
    return this.swinging && this.swingT >= SLASH_WINDUP && this.swingT <= SLASH_WINDUP + SLASH_ACTIVE;
  }

  /** True when idle OR at/past 50% of attack recovery (dash-cancel & parry-cancel window). */
  public get canCancelAttack(): boolean {
    return !this.swinging || this.swingT >= SLASH_CANCEL_TIME;
  }

  /** True on the 3rd strike of a combo chain (triggers heavy hit-stop & stronger punch). */
  public get isHeavyFinisher(): boolean {
    return this.comboStep === 3;
  }

  /** Normalized 0..1 progress through the full slash (0 when idle). */
  public get swingProgress(): number {
    return this.swinging ? Math.min(1, this.swingT / SLASH_TOTAL_DURATION) : 0;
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
    this.handPivot.remove(this.swordModel);
    disposeModelTree(this.swordModel);
  }
}
