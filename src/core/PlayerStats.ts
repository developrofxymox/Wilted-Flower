/** Brief window after taking a hit during which further damage is ignored. */
const INVULN_DURATION = 0.6;
/** Visual hit-recoil stagger duration fed to the articulated character rig. */
const STAGGER_VISUAL_DURATION = 0.28;

// Dash tuning (2-charge chainable Double Dash, zero cooldown between Dash 1 & Dash 2).
const DASH_DURATION = 0.16;
/** Forgiving post-dash i-frame grace (+0.15s past the 0.16s impulse = 0.31s total dodge i-frames). */
const DASH_IFRAME_GRACE = 0.15;
const DASH_IFRAME_DURATION = DASH_DURATION + DASH_IFRAME_GRACE;
const MAX_DASH_CHARGES = 2;
const DASH_RECHARGE_TIME = 0.78;
const DASH_STAMINA_COST = 20;
const DASH_SPEED = 24;
const BLIGHT_DASH_SPEED_MULTIPLIER = 1.35;
const BLIGHT_DASH_CORRUPTION = 25;
/** Each 30 corruption grants an additional +12% passive move speed. */
const MOVE_SPEED_THRESHOLD = 30;

export class PlayerStats {
  health = 100;
  stamina = 200;

  /** Flask charges remaining this attempt (consumable health potion). */
  potions = 3;
  private baseMaxPotions = 3;
  private bonusMaxPotions = 0;
  /** Persistent dungeon boon multiplier for dash speed, dash cooldown recovery, & stamina regen. */
  private dashRecoveryMult = 1.0;

  get maxPotions(): number {
    return this.baseMaxPotions + this.bonusMaxPotions;
  }

  /** Apply persistent run boon bonus to max flasks (e.g. +1 from L1 The Drowned Cellar). */
  setBonusMaxPotions(bonus: number, grantDelta = false): void {
    const prev = this.bonusMaxPotions;
    this.bonusMaxPotions = Math.max(0, Math.floor(bonus));
    if (grantDelta && this.bonusMaxPotions > prev) {
      this.potions = Math.min(this.maxPotions, this.potions + (this.bonusMaxPotions - prev));
    } else if (this.potions > this.maxPotions) {
      this.potions = this.maxPotions;
    }
  }

  /** Apply persistent run boon multiplier to dash speed & stamina/dash recovery (L4 Sunken Vault). */
  setDashRecoveryMultiplier(mult: number): void {
    this.dashRecoveryMult = Math.max(1.0, mult);
    const maxRecharge = this.dashRechargeDuration;
    if (this.dashRechargeTimer > maxRecharge) {
      this.dashRechargeTimer = maxRecharge;
    }
  }

  // Playtest tuning overrides (persisted by the Engine). These sit *beneath*
  // equipment bonuses so the gear screen still reads the real max pools.
  private baseMaxHealth = 100;
  private baseMaxStamina = 200;
  private healthRegenPerSec = 0;
  private staminaRegenPerSec = 22;

  private bonusMaxHp = 0;
  private bonusMaxStamina = 0;
  private damageReduction = 0;

  /** Live corruption read each frame by the engine (drives Blight Dash + move speed). */
  corruption = 0;

  private invulnTimer = 0;
  private staggerTimer = 0;
  private dashTimer = 0;
  private dashIFrameTimer = 0;
  private dashActive = false;
  /** Remaining seconds of Blight Pool slow (30% move speed penalty + pauses dash recharge). */
  public blightSlowTimer = 0;
  /** 2-charge chainable Double Dash state. */
  public readonly maxDashCharges = MAX_DASH_CHARGES;
  public dashCharges = MAX_DASH_CHARGES;
  public dashRechargeTimer = 0;

  get maxHealth(): number {
    return this.baseMaxHealth + this.bonusMaxHp;
  }

  get maxStamina(): number {
    return this.baseMaxStamina + this.bonusMaxStamina;
  }

  /** Playtest tuning: set the base health pool, scaling current HP cleanly. */
  setBaseMaxHealth(value: number): void {
    const oldMax = this.maxHealth;
    this.baseMaxHealth = Math.max(1, value);
    const ratio = oldMax > 0 ? this.maxHealth / oldMax : 1;
    this.health = Math.min(this.maxHealth, this.health * ratio);
  }

  /** Playtest tuning: set the base stamina pool, scaling current ST cleanly. */
  setBaseMaxStamina(value: number): void {
    const oldMax = this.maxStamina;
    this.baseMaxStamina = Math.max(1, value);
    const ratio = oldMax > 0 ? this.maxStamina / oldMax : 1;
    this.stamina = Math.min(this.maxStamina, this.stamina * ratio);
  }

  setHealthRegen(value: number): void {
    this.healthRegenPerSec = Math.max(0, value);
  }

  setStaminaRegen(value: number): void {
    this.staminaRegenPerSec = Math.max(0, value);
  }

  getBaseMaxHealth(): number {
    return this.baseMaxHealth;
  }

  getBaseMaxStamina(): number {
    return this.baseMaxStamina;
  }

  getHealthRegen(): number {
    return this.healthRegenPerSec;
  }

  getStaminaRegen(): number {
    return this.staminaRegenPerSec;
  }

  /** Apply equipment-derived bonuses (called once per gameplay frame). */
  applyEquipment(bonusMaxHp: number, bonusMaxStamina: number, damageReduction: number): void {
    this.bonusMaxHp = bonusMaxHp;
    this.bonusMaxStamina = bonusMaxStamina;
    this.damageReduction = damageReduction;
    // Clamp current pools if a swap lowered the caps.
    this.health = Math.min(this.health, this.maxHealth);
    this.stamina = Math.min(this.stamina, this.maxStamina);
  }

  get isDead(): boolean {
    return this.health <= 0;
  }

  get isDashing(): boolean {
    return this.dashActive;
  }

  /** True during the dash impulse AND the +0.15s post-dash i-frame grace window (0.31s total). */
  get isDodgeInvulnerable(): boolean {
    return this.dashActive || this.dashIFrameTimer > 0;
  }

  /** Normalized 0..1 remaining dodge i-frame shimmer intensity (1 on dash start -> 0 at grace end). */
  get dodgeIFrameRatio(): number {
    return this.dashIFrameTimer > 0
      ? Math.min(1, this.dashIFrameTimer / DASH_IFRAME_DURATION)
      : 0;
  }

  /** Normalized 0..1 progress through the active dash (0 when not dashing). */
  get dashProgress(): number {
    return this.dashActive ? Math.min(1, Math.max(0, 1 - this.dashTimer / DASH_DURATION)) : 0;
  }

  /** Normalized 0..1 progress through brief hit-recoil stagger (0 when not staggered). */
  get staggerProgress(): number {
    return this.staggerTimer > 0
      ? Math.min(1, Math.max(0, 1 - this.staggerTimer / STAGGER_VISUAL_DURATION))
      : 0;
  }

  /** Blight Dash is active whenever corruption crosses its unlock threshold. */
  get isBlightDash(): boolean {
    return this.corruption >= BLIGHT_DASH_CORRUPTION;
  }

  /** Passive move-speed bonus from corruption thresholds (0, 0.12, 0.24, …). */
  get moveSpeedBonus(): number {
    return Math.floor(this.corruption / MOVE_SPEED_THRESHOLD) * 0.12;
  }

  /** Dash velocity in world units / second (Blight Dash is ~35% faster, scaled by run boon). */
  get dashSpeed(): number {
    const base = this.isBlightDash ? DASH_SPEED * BLIGHT_DASH_SPEED_MULTIPLIER : DASH_SPEED;
    return base * this.dashRecoveryMult;
  }

  /** Duration in seconds to recharge 1 dash charge (0.78s base, scaled faster by L4 Stamina boon). */
  get dashRechargeDuration(): number {
    return DASH_RECHARGE_TIME / this.dashRecoveryMult;
  }

  /** 0..1 of the remaining recharge progress for the currently regenerating dash charge (0 when full). */
  get dashCooldownFraction(): number {
    if (this.dashCharges >= this.maxDashCharges || this.dashRechargeTimer <= 0) return 0;
    return Math.max(0, Math.min(1, this.dashRechargeTimer / this.dashRechargeDuration));
  }

  get dashCooldownRemaining(): number {
    return this.dashCharges < this.maxDashCharges ? this.dashRechargeTimer : 0;
  }

  /** True when at least 1 dash charge is ready right now (zero delay between chained Dash 1 & Dash 2). */
  get dashReady(): boolean {
    return this.dashCharges > 0 && !this.dashActive && this.stamina >= DASH_STAMINA_COST;
  }

  /**
   * Apply a hit from an enemy. Returns true only if the damage actually landed;
   * hits during the invulnerability window or a dash are swallowed.
   */
  takeDamage(amount: number): boolean {
    if (amount <= 0 || this.isInvulnerable()) return false;
    const mitigated = amount * (1 - this.damageReduction);
    this.health = Math.max(0, this.health - mitigated);
    this.invulnTimer = INVULN_DURATION;
    this.staggerTimer = STAGGER_VISUAL_DURATION;
    return true;
  }

  /** True while a hit's mercy window or a dash i-frame window (+0.15s grace) is active. */
  isInvulnerable(): boolean {
    return this.invulnTimer > 0 || this.isDodgeInvulnerable;
  }

  /** Restore health without exceeding the cap (ignored while dead). */
  heal(amount: number): void {
    if (amount <= 0 || this.health <= 0) return;
    this.health = Math.min(this.maxHealth, this.health + amount);
  }

  /** Spend stamina; returns false when the pool is too small. */
  spendStamina(amount: number): boolean {
    if (this.stamina < amount) return false;
    this.stamina -= amount;
    return true;
  }

  /** Refund stamina (e.g. a successful parry) without exceeding the cap. */
  restoreStamina(amount: number): void {
    if (amount <= 0 || this.stamina <= 0) return;
    this.stamina = Math.min(this.maxStamina, this.stamina + amount);
  }

  /** Start a dash if at least 1 charge + stamina allow; chains Dash 2 with zero delay once Dash 1 finishes. */
  tryStartDash(): boolean {
    if (this.dashActive || this.dashCharges <= 0) return false;
    if (this.stamina < DASH_STAMINA_COST) return false;
    this.stamina -= DASH_STAMINA_COST;
    this.dashCharges -= 1;
    this.dashActive = true;
    this.dashTimer = DASH_DURATION;
    this.dashIFrameTimer = DASH_IFRAME_DURATION;
    if (this.dashRechargeTimer <= 0) {
      this.dashRechargeTimer = this.dashRechargeDuration;
    }
    return true;
  }

  /** True while standing in or briefly afflicted by a Blind Gardener Blight Pool. */
  get isBlightSlowed(): boolean {
    return this.blightSlowTimer > 0;
  }

  /** Refresh Blight Pool slow timer (slows move speed by 30% and pauses dash recharge). */
  applyBlightSlow(duration = 0.6): void {
    if (!Number.isFinite(duration) || duration <= 0) return;
    if (duration > this.blightSlowTimer) {
      this.blightSlowTimer = duration;
    }
  }

  /** Advance active dash impulse, +0.15s i-frame grace, & per-charge recharge timers (called each gameplay frame). */
  updateDash(dt: number): void {
    if (this.dashTimer > 0) {
      this.dashTimer = Math.max(0, this.dashTimer - dt);
      if (this.dashTimer <= 0) this.dashActive = false;
    }
    if (this.dashIFrameTimer > 0) {
      this.dashIFrameTimer = Math.max(0, this.dashIFrameTimer - dt);
    }
    // Blight Pool slow pauses dash recharge while afflicted (active dash still finishes normally).
    if (this.blightSlowTimer > 0) {
      return;
    }
    if (this.dashCharges < this.maxDashCharges) {
      const rechargeDur = this.dashRechargeDuration;
      if (this.dashRechargeTimer <= 0) {
        this.dashRechargeTimer = rechargeDur;
      }
      this.dashRechargeTimer -= dt;
      while (this.dashRechargeTimer <= 0 && this.dashCharges < this.maxDashCharges) {
        this.dashCharges += 1;
        if (this.dashCharges < this.maxDashCharges) {
          this.dashRechargeTimer += rechargeDur;
        } else {
          this.dashRechargeTimer = 0;
        }
      }
    } else {
      this.dashRechargeTimer = 0;
    }
  }

  /** Restore full health/stamina, full 2 dash charges, and clear transient timers (respawn / level load). */
  reset(): void {
    this.health = this.maxHealth;
    this.stamina = this.maxStamina;
    this.potions = this.maxPotions;
    this.invulnTimer = 0;
    this.staggerTimer = 0;
    this.dashTimer = 0;
    this.dashIFrameTimer = 0;
    this.dashActive = false;
    this.blightSlowTimer = 0;
    this.dashCharges = this.maxDashCharges;
    this.dashRechargeTimer = 0;
  }

  /**
   * Advance health and stamina. Returns whether sprinting is currently allowed.
   */
  update(dt: number, wantSprint: boolean, moving: boolean, wading: boolean): boolean {
    this.invulnTimer = Math.max(0, this.invulnTimer - dt);
    this.staggerTimer = Math.max(0, this.staggerTimer - dt);
    if (this.blightSlowTimer > 0) {
      this.blightSlowTimer = Math.max(0, this.blightSlowTimer - dt);
    }

    const sprinting = wantSprint && moving && !this.dashActive;

    // Sprinting burns stamina; resting recovers it. Dashing pauses both.
    // Regen speed is driven live by the Settings playtest slider.
    if (sprinting && this.stamina > 0) {
      this.stamina = Math.max(0, this.stamina - 28 * dt);
    } else if (!sprinting && !this.dashActive) {
      this.stamina = Math.min(this.maxStamina, this.stamina + this.staminaRegenPerSec * this.dashRecoveryMult * dt);
    }

    // The cold river saps warmth; solid ground lets the traveler recover.
    if (wading) {
      this.health = Math.max(0, this.health - 5 * dt);
    } else if (this.health > 0) {
      this.health = Math.min(this.maxHealth, this.health + this.healthRegenPerSec * dt);
    }

    return this.stamina > 0;
  }
}
