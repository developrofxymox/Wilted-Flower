import * as THREE from 'three';
import { applyV2SurfacePatch, untrackV2Materials } from './ProceduralNormals';

export type RigAnimationState =
  | 'idle'
  | 'run'
  | 'dash'
  | 'slash'
  | 'ronin_flow'
  | 'thrust'
  | 'slam'
  | 'spiral_cast'
  | 'ember_cast'
  | 'phase_shift'
  | 'parry'
  | 'stagger'
  | 'punish_recover';
export type RigHeadStyle = 'hood_visor' | 'helm' | 'kasa' | 'hood' | 'crown';
export type RigHeadAccessory =
  | 'none'
  | 'visor_rim'
  | 'horned_greathelm'
  | 'blind_cowl'
  | 'wide_kasa'
  | 'crested_helm'
  | 'cracked_crown';
export type RigShoulderStyle =
  | 'standard'
  | 'traveler_mantle'
  | 'jagged_slab'
  | 'ragged_shawl'
  | 'layered_collar'
  | 'noble_plate'
  | 'royal_mantle';
export type RigBackAccessory =
  | 'standard_cloak'
  | 'traveler_scarf'
  | 'tattered_cape'
  | 'shawl_strips'
  | 'split_haori'
  | 'banner_cape'
  | 'royal_cloak';
export type RigWeaponStyle =
  | 'none'
  | 'odachi'
  | 'elongated_odachi'
  | 'cleaver'
  | 'twin_sickles'
  | 'amber_staff'
  | 'longspear'
  | 'winged_longspear'
  | 'greatsword'
  | 'notched_greatsword'
  | 'broken_greatsword'
  | 'crescent_shears';

export interface RigStyleConfig {
  /** Overall character height multiplier (1.0 ~= 1.90 world units). */
  heightScale: number;
  /** Half-distance between shoulder pivots. */
  shoulderWidth: number;
  /** Torso silhouette width multiplier. */
  torsoWidth: number;
  /** Optional waist/pelvis width multiplier for crisp heroic V-taper (defaults to torsoWidth). */
  waistWidth?: number;
  /** Optional resting forward torso hunch in radians (e.g. hunched husks). */
  hunchPitch?: number;
  /** Matte dark under-cloth / tunic / cloak hex color (default #131820). */
  clothColor: number;
  /** Bright metallic trim / pauldrons / visor / blade hex color (default #b8c8dc). */
  armorColor: number;
  /** Optional accent belt/sash/emissive trim hex color (e.g. Ronin crimson sash or Sovereign pale gold). */
  accentColor?: number;
  /** Headwear silhouette style (reusable across Traveler, Ronin, bosses, and NPCs). */
  headStyle: RigHeadStyle;
  /** Optional modular cached headgear silhouette attachment. */
  headAccessory?: RigHeadAccessory;
  /** Optional modular cached shoulder silhouette style. */
  shoulderStyle?: RigShoulderStyle;
  /** Optional modular cached back/cloak silhouette attachment. */
  backAccessory?: RigBackAccessory;
  /** Asymmetric left shoulder pauldron scale (0 hides left pauldron). */
  leftPauldronScale: number;
  /** Asymmetric right shoulder pauldron scale (0 hides right pauldron). */
  rightPauldronScale: number;
  /** Trailing 3-segment cloak length multiplier (0 hides cloak). */
  cloakLength: number;
  /** Cloak width multiplier. */
  cloakWidth: number;
  /** Attach a warm emissive hip lantern to the pelvis belt. */
  hasHipLantern: boolean;
  /** Hip lantern glow hex color. */
  lanternColor: number;
  /** Attach a built-in tapered moonlit odachi directly inside rightHandSocket. */
  attachOdachi: boolean;
  /** Optional shared-geometry weapon loadout for enemy/boss archetypes. */
  weaponStyle?: RigWeaponStyle;
  /** Optional vibrant blade/edge hex color (clamped <= 1.05 luma for crisp ASCII readability). */
  bladeColor?: number;
  /** Optional glowing blade core hex color (e.g. Pale Sovereign's #ffc947 radiant core). */
  bladeCoreColor?: number;
}

/** Crisp moonlit cyan-white edge tint for the player's blade (#9cecff). */
export const PLAYER_BLADE_COLOR = 0x9cecff;
/** Crisp bright hood/visor rim tint for the player's silhouette (#c8dcf0). */
export const PLAYER_VISOR_RIM_COLOR = 0xc8dcf0;

export const PLAYER_TRAVELER_RIG_STYLE: Readonly<RigStyleConfig> = {
  heightScale: 1.0,
  shoulderWidth: 0.27,
  torsoWidth: 1.04,
  waistWidth: 0.84,
  clothColor: 0x131820,
  armorColor: 0xb8c8dc,
  accentColor: 0x627c98,
  bladeColor: PLAYER_BLADE_COLOR,
  headStyle: 'hood_visor',
  headAccessory: 'visor_rim',
  shoulderStyle: 'traveler_mantle',
  backAccessory: 'traveler_scarf',
  leftPauldronScale: 1.28, // Layered asymmetric shield-side mantle & silver pauldron
  rightPauldronScale: 0.82, // Sleeker sword-arm pauldron for full horizontal slash range
  cloakLength: 1.12,
  cloakWidth: 1.08,
  hasHipLantern: true,
  lanternColor: 0xff9900,
  attachOdachi: false,
};

export interface RigAnimationParams {
  dt: number;
  /** Normalized movement speed (0 = still, ~0.55 = walk, 1.0 = sprint, >1 = dash). */
  speedRatio: number;
  /** Signed yaw turn velocity in radians/sec (drives cloak centrifugal trail). */
  turnRate: number;
  state: RigAnimationState;
  /** Normalized 0..1 progress inside `slash`, `ronin_flow`, `parry`, `dash`, or `stagger`. */
  stateProgress: number;
  /** Optional lower-body travel yaw offset relative to upper-body aim (radians). */
  legsYawOffset?: number;
  /** Optional signed non-interrupting melee hit flinch (-1..+1) layered onto torso/head. */
  hitFlinch?: number;
  /** Alternating sword swing direction (+1 = right-to-left forehand, -1 = left-to-right backhand). */
  swingDir?: 1 | -1;
  /** Combo strike index (0 = forehand, 1 = backhand return, 2+ = reverse-grip / spinning draw-cut). */
  comboStep?: number;
  /** True when chaining directly from a previous strike's follow-through (zero-snap interpolation). */
  isChainedSwing?: boolean;
  /** True when carrying an active off-hand handheld torch (raises left arm forward to light the path). */
  holdingTorch?: boolean;
  /** True when wielding a heavy two-handed greatsword (broad weighted stance & support-hand grip). */
  heavyWeapon?: boolean;
  /** True when dual-wielding twin sickles (expressive left/right alternating slashes). */
  dualWield?: boolean;
}

export interface ArticulatedRigJoints {
  root: THREE.Group;
  pelvis: THREE.Group;
  torso: THREE.Group;
  neck: THREE.Group;
  head: THREE.Group;
  leftShoulder: THREE.Group;
  leftElbow: THREE.Group;
  leftHandSocket: THREE.Group;
  /** Child of leftHandSocket oriented symmetrically to weaponMount for dual-wielded off-hand weapons. */
  leftWeaponMount: THREE.Group;
  rightShoulder: THREE.Group;
  rightElbow: THREE.Group;
  rightHandSocket: THREE.Group;
  /** Child of rightHandSocket oriented identically to legacy weaponSocket for Weapon.ts. */
  weaponMount: THREE.Group;
  bladeBaseAnchor: THREE.Object3D;
  bladeTipAnchor: THREE.Object3D;
  leftHip: THREE.Group;
  leftKnee: THREE.Group;
  leftFoot: THREE.Group;
  rightHip: THREE.Group;
  rightKnee: THREE.Group;
  rightFoot: THREE.Group;
  cloakUpper: THREE.Group;
  cloakMid: THREE.Group;
  cloakLower: THREE.Group;
}

// ============================================================================
// SHARED GEOMETRY CACHE (allocated once, reused by Player, Portrait, Ronin & NPCs)
// ============================================================================

interface SharedRigGeometries {
  pelvis: THREE.BufferGeometry;
  belt: THREE.BufferGeometry;
  beltBuckle: THREE.BufferGeometry;
  tunicSkirtFront: THREE.BufferGeometry;
  tunicSkirtBack: THREE.BufferGeometry;
  torso: THREE.BufferGeometry;
  chestPlate: THREE.BufferGeometry;
  gorgetCollar: THREE.BufferGeometry;
  neck: THREE.BufferGeometry;
  headCore: THREE.BufferGeometry;
  hoodShell: THREE.BufferGeometry;
  hoodPeak: THREE.BufferGeometry;
  visorBrow: THREE.BufferGeometry;
  helmDome: THREE.BufferGeometry;
  helmCrest: THREE.BufferGeometry;
  kasaCone: THREE.BufferGeometry;
  pauldronDome: THREE.BufferGeometry;
  pauldronRim: THREE.BufferGeometry;
  upperArm: THREE.BufferGeometry;
  forearm: THREE.BufferGeometry;
  vambraceTrim: THREE.BufferGeometry;
  hand: THREE.BufferGeometry;
  thigh: THREE.BufferGeometry;
  shin: THREE.BufferGeometry;
  greavePlate: THREE.BufferGeometry;
  foot: THREE.BufferGeometry;
  cloakUpper: THREE.BufferGeometry;
  cloakMid: THREE.BufferGeometry;
  cloakLower: THREE.BufferGeometry;
  cloakClasp: THREE.BufferGeometry;
  lanternCap: THREE.BufferGeometry;
  lanternCore: THREE.BufferGeometry;
  odachiPommel: THREE.BufferGeometry;
  odachiGrip: THREE.BufferGeometry;
  odachiGuard: THREE.BufferGeometry;
  odachiBlade: THREE.BufferGeometry;
  odachiFuller: THREE.BufferGeometry;
  odachiTip: THREE.BufferGeometry;
  // Shared enemy archetype weapon geometries (allocated once, zero extra buffers per instance).
  cleaverBlade: THREE.BufferGeometry;
  cleaverSpine: THREE.BufferGeometry;
  sickleHandle: THREE.BufferGeometry;
  sickleBlade: THREE.BufferGeometry;
  staffShaft: THREE.BufferGeometry;
  staffCrown: THREE.BufferGeometry;
  staffOrb: THREE.BufferGeometry;
  spearShaft: THREE.BufferGeometry;
  spearCollar: THREE.BufferGeometry;
  spearHead: THREE.BufferGeometry;
  // Shared boss crown & weapon geometries (allocated once, zero extra buffers per instance).
  crownBand: THREE.BufferGeometry;
  crownSpire: THREE.BufferGeometry;
  greatswordGuard: THREE.BufferGeometry;
  greatswordBlade: THREE.BufferGeometry;
  greatswordFuller: THREE.BufferGeometry;
  brokenGreatswordBlade: THREE.BufferGeometry;
  brokenGreatswordCore: THREE.BufferGeometry;
  shearBlade: THREE.BufferGeometry;
  // Modular cached silhouette attachments (Task 2 — allocated once, shared across all rigs).
  visorRimArch: THREE.BufferGeometry;
  greathelmVisor: THREE.BufferGeometry;
  greathelmHorn: THREE.BufferGeometry;
  cowlDeepPeak: THREE.BufferGeometry;
  blindfoldBand: THREE.BufferGeometry;
  blindfoldTail: THREE.BufferGeometry;
  kasaWideCone: THREE.BufferGeometry;
  kasaRimRing: THREE.BufferGeometry;
  kasaUnderShadow: THREE.BufferGeometry;
  helmNobleCrest: THREE.BufferGeometry;
  helmCheekGuard: THREE.BufferGeometry;
  crownBranchTine: THREE.BufferGeometry;
  crownTallSpire: THREE.BufferGeometry;
  travelerMantleCap: THREE.BufferGeometry;
  travelerMantleTrim: THREE.BufferGeometry;
  jaggedSlabMain: THREE.BufferGeometry;
  jaggedSlabRidge: THREE.BufferGeometry;
  raggedShawlDrape: THREE.BufferGeometry;
  haoriCollarPanel: THREE.BufferGeometry;
  noblePauldronWing: THREE.BufferGeometry;
  royalMantleDrape: THREE.BufferGeometry;
  royalShoulderClasp: THREE.BufferGeometry;
  scarfUpper: THREE.BufferGeometry;
  scarfMid: THREE.BufferGeometry;
  scarfLower: THREE.BufferGeometry;
  tatteredCapeLower: THREE.BufferGeometry;
  shawlStripUpper: THREE.BufferGeometry;
  shawlStripMid: THREE.BufferGeometry;
  shawlStripLower: THREE.BufferGeometry;
  haoriTailUpper: THREE.BufferGeometry;
  haoriTailMid: THREE.BufferGeometry;
  haoriTailLower: THREE.BufferGeometry;
  bannerUpper: THREE.BufferGeometry;
  bannerMid: THREE.BufferGeometry;
  bannerLower: THREE.BufferGeometry;
  bannerStripe: THREE.BufferGeometry;
  royalMantleTrim: THREE.BufferGeometry;
  // Upgraded bespoke boss weapon geometries (allocated once).
  notchedGreatswordGuard: THREE.BufferGeometry;
  notchedGreatswordBlade: THREE.BufferGeometry;
  notchedGreatswordFuller: THREE.BufferGeometry;
  crescentShearBlade: THREE.BufferGeometry;
  crescentShearPivot: THREE.BufferGeometry;
  odachiLongTsuba: THREE.BufferGeometry;
  odachiLongBlade: THREE.BufferGeometry;
  odachiLongFuller: THREE.BufferGeometry;
  wingedSpearShaft: THREE.BufferGeometry;
  wingedSpearHead: THREE.BufferGeometry;
  wingedSpearWing: THREE.BufferGeometry;
  brokenGreatswordFloatingTip: THREE.BufferGeometry;
  brokenGreatswordFloatingCore: THREE.BufferGeometry;
  // Pre-allocated flat tapered crescent slash arc (Player3D strike zone indicator).
  crescentSlashArc: THREE.BufferGeometry;
  // Pre-allocated Ronin crimson-amber crescent slash arc (#ff6b4a outer edge, #ffd28a inner rim).
  roninCrescentSlashArc: THREE.BufferGeometry;
}

let cachedGeos: SharedRigGeometries | null = null;

function createShiftedGeo<T extends THREE.BufferGeometry>(
  geo: T,
  tx: number,
  ty: number,
  tz: number,
): T {
  geo.translate(tx, ty, tz);
  return geo;
}

function createTaperedPanel(
  topW: number,
  botW: number,
  height: number,
  depth: number,
): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(1, height, depth, 1, 1, 1);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const w = y > 0 ? topW : botW;
    pos.setX(i, x * w);
  }
  // Pivot cleanly at top hinge y = 0, extending downward along -Y.
  geo.translate(0, -height * 0.5, 0);
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

/** Build a jagged/notched bottom-hem cape panel (pivoted at y = 0, hanging down -Y). */
function createNotchedPanel(
  topW: number,
  botW: number,
  height: number,
  depth: number,
): THREE.BufferGeometry {
  const hwTop = topW * 0.5;
  const hwBot = botW * 0.5;
  const shape = new THREE.Shape();
  shape.moveTo(-hwTop, 0);
  shape.lineTo(hwTop, 0);
  shape.lineTo(hwBot, -height * 0.92);
  shape.lineTo(hwBot * 0.62, -height * 0.72);
  shape.lineTo(hwBot * 0.24, -height);
  shape.lineTo(0, -height * 0.78);
  shape.lineTo(-hwBot * 0.28, -height * 0.98);
  shape.lineTo(-hwBot * 0.66, -height * 0.70);
  shape.lineTo(-hwBot, -height * 0.90);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false });
  geo.translate(0, 0, -depth * 0.5);
  return geo;
}

/**
 * Build a flat horizontal tapered crescent ring-sector in the XZ plane (centered on +Z)
 * with vertex colors fading from bright leading edge (1.0) to dark trailing tail (0.08).
 * Scaled at runtime to the player's exact horizontal melee reach and arc half-angle.
 */
function createCrescentSlashArcGeometry(): THREE.BufferGeometry {
  const segments = 24;
  const halfAngle = Math.PI / 2.4; // Default 75 deg half-angle (150 deg sweep centered on +Z)
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segments; i++) {
    const t = i / segments; // 0 = trailing tail (-halfAngle), 1 = leading tip (+halfAngle)
    const ang = -halfAngle + t * (halfAngle * 2);
    const sinA = Math.sin(ang);
    const cosA = Math.cos(ang);

    // Tapered crescent belly: razor thin at tail and leading tip, widest near 0.76 of sweep.
    const belly = Math.pow(Math.sin(t * Math.PI), 0.72) * (0.38 + 0.62 * Math.pow(t, 0.55));
    const outerR = 0.88 + 0.12 * Math.sin(t * Math.PI);
    const innerR = Math.max(0.46, outerR - 0.50 * belly);

    // Outer vertex (bright leading rim)
    positions.push(sinA * outerR, 0, cosA * outerR);
    // Inner vertex (softer inner trail)
    positions.push(sinA * innerR, 0, cosA * innerR);

    // Smooth luminance taper from leading edge back to tail (clamped <= 1.0 for luma safety)
    const leadGlow = 0.10 + 0.90 * Math.pow(t, 1.15);
    const outerB = Math.min(1.0, leadGlow * 1.0);
    const innerB = Math.min(0.68, leadGlow * 0.52);
    colors.push(outerB, outerB, outerB);
    colors.push(innerB, innerB, innerB);

    if (i < segments) {
      const base = i * 2;
      indices.push(base, base + 1, base + 2);
      indices.push(base + 1, base + 3, base + 2);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Build a sweeping crimson-amber crescent slash-arc geometry for The Ronin:
 * `#ff6b4a` outer edge tapering to `#ffd28a` inner rim (luminance safely <= 1.05),
 * fading cleanly from bright leading tip (`t = 1`) back to whisper-thin tail (`t = 0`).
 */
function createRoninCrescentSlashArcGeometry(): THREE.BufferGeometry {
  const segments = 28;
  const halfAngle = Math.PI * 0.52; // Wide ~187 deg master-swordsman sweep
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  // #ff6b4a outer edge (luma ~0.53) and #ffd28a inner rim (luma ~0.84)
  const outR = 1.0;
  const outG = 0.420;
  const outB = 0.290;
  const inR = 1.0;
  const inG = 0.824;
  const inB = 0.541;

  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const ang = -halfAngle + t * (halfAngle * 2);
    const sinA = Math.sin(ang);
    const cosA = Math.cos(ang);

    const belly = Math.pow(Math.sin(t * Math.PI), 0.65) * (0.34 + 0.66 * Math.pow(t, 0.50));
    const outerRadius = 0.90 + 0.12 * Math.sin(t * Math.PI);
    const innerRadius = Math.max(0.40, outerRadius - 0.54 * belly);

    positions.push(sinA * outerRadius, 0, cosA * outerRadius);
    positions.push(sinA * innerRadius, 0, cosA * innerRadius);

    const lead = 0.08 + 0.92 * Math.pow(t, 1.15);
    const innerLead = 0.06 + 0.78 * Math.pow(t, 1.25);
    colors.push(outR * lead, outG * lead, outB * lead);
    colors.push(inR * innerLead, inG * innerLead, inB * innerLead);

    if (i < segments) {
      const base = i * 2;
      indices.push(base, base + 1, base + 2);
      indices.push(base + 1, base + 3, base + 2);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Return the shared cached flat tapered crescent slash-arc geometry (allocated once). */
export function getCrescentSlashArcGeometry(): THREE.BufferGeometry {
  return getSharedRigGeometries().crescentSlashArc;
}

/** Return the shared cached Ronin crimson-amber crescent slash-arc geometry (allocated once). */
export function getRoninCrescentSlashArcGeometry(): THREE.BufferGeometry {
  return getSharedRigGeometries().roninCrescentSlashArc;
}

function getSharedRigGeometries(): SharedRigGeometries {
  if (cachedGeos) return cachedGeos;

  // Tapered moonlit odachi blade extruded along +Y from hilt base.
  const bladeShape = new THREE.Shape();
  bladeShape.moveTo(-0.048, 0);
  bladeShape.lineTo(0.056, 0);
  bladeShape.lineTo(0.042, 0.92);
  bladeShape.lineTo(0.012, 1.18);
  bladeShape.lineTo(-0.022, 0.98);
  bladeShape.closePath();
  const odachiBlade = new THREE.ExtrudeGeometry(bladeShape, {
    depth: 0.036,
    bevelEnabled: false,
  });
  odachiBlade.translate(0, 0.44, -0.018);

  // Broad rusted cleaver blade (hollow_husk)
  const cleaverShape = new THREE.Shape();
  cleaverShape.moveTo(-0.04, 0);
  cleaverShape.lineTo(0.11, 0);
  cleaverShape.lineTo(0.19, 0.72);
  cleaverShape.lineTo(0.13, 0.96);
  cleaverShape.lineTo(-0.03, 0.88);
  cleaverShape.closePath();
  const cleaverBlade = new THREE.ExtrudeGeometry(cleaverShape, {
    depth: 0.048,
    bevelEnabled: false,
  });
  cleaverBlade.translate(0, 0.34, -0.024);

  // Curved pale bone-silver sickle blade (blight_stalker twin sickles)
  const sickleShape = new THREE.Shape();
  sickleShape.moveTo(-0.02, 0);
  sickleShape.lineTo(0.05, 0);
  sickleShape.lineTo(0.16, 0.28);
  sickleShape.lineTo(0.24, 0.56);
  sickleShape.lineTo(0.04, 0.68);
  sickleShape.lineTo(-0.06, 0.54);
  sickleShape.lineTo(0.10, 0.48);
  sickleShape.lineTo(0.04, 0.24);
  sickleShape.closePath();
  const sickleBlade = new THREE.ExtrudeGeometry(sickleShape, {
    depth: 0.034,
    bevelEnabled: false,
  });
  sickleBlade.translate(0, 0.26, -0.017);

  // Heavy jagged greatsword blade (The Hollow Sentinel)
  const gsShape = new THREE.Shape();
  gsShape.moveTo(-0.085, 0);
  gsShape.lineTo(0.085, 0);
  gsShape.lineTo(0.11, 0.42);
  gsShape.lineTo(0.075, 0.56);
  gsShape.lineTo(0.105, 0.96);
  gsShape.lineTo(0.06, 1.38);
  gsShape.lineTo(0.0, 1.62);
  gsShape.lineTo(-0.065, 1.36);
  gsShape.lineTo(-0.095, 0.88);
  gsShape.lineTo(-0.07, 0.48);
  gsShape.closePath();
  const greatswordBlade = new THREE.ExtrudeGeometry(gsShape, {
    depth: 0.056,
    bevelEnabled: false,
  });
  greatswordBlade.translate(0, 0.44, -0.028);

  // Radiant broken royal greatsword blade (The Pale Sovereign)
  const bgsShape = new THREE.Shape();
  bgsShape.moveTo(-0.095, 0);
  bgsShape.lineTo(0.095, 0);
  bgsShape.lineTo(0.115, 0.78);
  bgsShape.lineTo(0.055, 1.24);
  bgsShape.lineTo(0.02, 1.12);
  bgsShape.lineTo(-0.04, 1.38);
  bgsShape.lineTo(-0.09, 1.16);
  bgsShape.lineTo(-0.11, 0.72);
  bgsShape.closePath();
  const brokenGreatswordBlade = new THREE.ExtrudeGeometry(bgsShape, {
    depth: 0.052,
    bevelEnabled: false,
  });
  brokenGreatswordBlade.translate(0, 0.44, -0.026);

  // Long curved crescent shear blade (The Blind Gardener)
  const shearShape = new THREE.Shape();
  shearShape.moveTo(-0.03, 0);
  shearShape.lineTo(0.06, 0);
  shearShape.lineTo(0.22, 0.44);
  shearShape.lineTo(0.32, 0.86);
  shearShape.lineTo(0.12, 1.08);
  shearShape.lineTo(-0.04, 0.94);
  shearShape.lineTo(0.14, 0.76);
  shearShape.lineTo(0.07, 0.36);
  shearShape.closePath();
  const shearBlade = new THREE.ExtrudeGeometry(shearShape, {
    depth: 0.038,
    bevelEnabled: false,
  });
  shearBlade.translate(0, 0.28, -0.019);

  // Oversized dramatic crescent shear blade (The Blind Gardener — bold curved jade silhouette)
  const bigShearShape = new THREE.Shape();
  bigShearShape.moveTo(-0.035, 0);
  bigShearShape.lineTo(0.075, 0);
  bigShearShape.lineTo(0.28, 0.48);
  bigShearShape.lineTo(0.42, 0.96);
  bigShearShape.lineTo(0.18, 1.32);
  bigShearShape.lineTo(-0.08, 1.18);
  bigShearShape.lineTo(0.18, 0.92);
  bigShearShape.lineTo(0.11, 0.44);
  bigShearShape.closePath();
  const crescentShearBlade = new THREE.ExtrudeGeometry(bigShearShape, {
    depth: 0.044,
    bevelEnabled: false,
  });
  crescentShearBlade.translate(0, 0.28, -0.022);

  // Wide deeply-notched glacial greatsword blade (The Hollow Sentinel)
  const ngsShape = new THREE.Shape();
  ngsShape.moveTo(-0.125, 0);
  ngsShape.lineTo(0.125, 0);
  ngsShape.lineTo(0.155, 0.36);
  ngsShape.lineTo(0.085, 0.46); // Deep battle notch 1
  ngsShape.lineTo(0.150, 0.62);
  ngsShape.lineTo(0.135, 1.02);
  ngsShape.lineTo(0.072, 1.12); // Deep battle notch 2
  ngsShape.lineTo(0.112, 1.30);
  ngsShape.lineTo(0.0, 1.76);
  ngsShape.lineTo(-0.115, 1.36);
  ngsShape.lineTo(-0.068, 1.20); // Opposing notch
  ngsShape.lineTo(-0.145, 0.96);
  ngsShape.lineTo(-0.140, 0.44);
  ngsShape.closePath();
  const notchedGreatswordBlade = new THREE.ExtrudeGeometry(ngsShape, {
    depth: 0.064,
    bevelEnabled: false,
  });
  notchedGreatswordBlade.translate(0, 0.44, -0.032);

  // Elongated gracefully curved crimson-amber odachi blade (The Ronin)
  const longOdachiShape = new THREE.Shape();
  longOdachiShape.moveTo(-0.042, 0);
  longOdachiShape.lineTo(0.052, 0);
  longOdachiShape.lineTo(0.062, 0.56);
  longOdachiShape.lineTo(0.088, 1.14);
  longOdachiShape.lineTo(0.125, 1.62);
  longOdachiShape.lineTo(0.152, 1.88);
  longOdachiShape.lineTo(0.082, 1.74);
  longOdachiShape.lineTo(0.032, 1.22);
  longOdachiShape.lineTo(-0.012, 0.62);
  longOdachiShape.closePath();
  const odachiLongBlade = new THREE.ExtrudeGeometry(longOdachiShape, {
    depth: 0.038,
    bevelEnabled: false,
  });
  odachiLongBlade.translate(0, 0.44, -0.019);

  // Hovering fractured tip segment for The Pale Sovereign's broken greatsword
  const floatTipShape = new THREE.Shape();
  floatTipShape.moveTo(-0.078, 0.06);
  floatTipShape.lineTo(-0.015, -0.05);
  floatTipShape.lineTo(0.035, 0.04);
  floatTipShape.lineTo(0.082, -0.02);
  floatTipShape.lineTo(0.0, 0.52);
  floatTipShape.closePath();
  const brokenGreatswordFloatingTip = new THREE.ExtrudeGeometry(floatTipShape, {
    depth: 0.050,
    bevelEnabled: false,
  });
  brokenGreatswordFloatingTip.translate(0, 0, -0.025);

  // Winged spearhead side-wing geometry (The Spire Vanguard)
  const wingShape = new THREE.Shape();
  wingShape.moveTo(0, 0);
  wingShape.lineTo(0.24, -0.08);
  wingShape.lineTo(0.16, 0.16);
  wingShape.lineTo(0, 0.26);
  wingShape.closePath();
  const wingedSpearWing = new THREE.ExtrudeGeometry(wingShape, {
    depth: 0.034,
    bevelEnabled: false,
  });
  wingedSpearWing.translate(0, 0, -0.017);

  // Swept dorsal crest for Spire Vanguard's silver knight helm
  const nobleCrestShape = new THREE.Shape();
  nobleCrestShape.moveTo(0, 0);
  nobleCrestShape.lineTo(0.18, 0.04);
  nobleCrestShape.lineTo(0.12, 0.24);
  nobleCrestShape.lineTo(-0.06, 0.30);
  nobleCrestShape.lineTo(-0.28, 0.22);
  nobleCrestShape.lineTo(-0.22, 0.02);
  nobleCrestShape.closePath();
  const helmNobleCrest = new THREE.ExtrudeGeometry(nobleCrestShape, {
    depth: 0.046,
    bevelEnabled: false,
  });
  helmNobleCrest.rotateY(Math.PI / 2);
  helmNobleCrest.translate(-0.023, 0.21, 0.02);

  // Swallowtail pennant lower banner (Spire Vanguard)
  const bannerLowerShape = new THREE.Shape();
  bannerLowerShape.moveTo(-0.22, 0);
  bannerLowerShape.lineTo(0.22, 0);
  bannerLowerShape.lineTo(0.26, -0.44);
  bannerLowerShape.lineTo(0, -0.26);
  bannerLowerShape.lineTo(-0.26, -0.44);
  bannerLowerShape.closePath();
  const bannerLower = new THREE.ExtrudeGeometry(bannerLowerShape, {
    depth: 0.034,
    bevelEnabled: false,
  });
  bannerLower.translate(0, 0, -0.017);

  // Oversized jagged shoulder slab (Hollow Sentinel)
  const slabShape = new THREE.Shape();
  slabShape.moveTo(-0.18, -0.14);
  slabShape.lineTo(0.20, -0.10);
  slabShape.lineTo(0.26, 0.08);
  slabShape.lineTo(0.14, 0.22);
  slabShape.lineTo(-0.04, 0.16);
  slabShape.lineTo(-0.18, 0.24);
  slabShape.lineTo(-0.26, 0.04);
  slabShape.closePath();
  const jaggedSlabMain = new THREE.ExtrudeGeometry(slabShape, {
    depth: 0.26,
    bevelEnabled: false,
  });
  jaggedSlabMain.translate(0, 0, -0.13);

  const kasaRimRing = new THREE.TorusGeometry(0.62, 0.030, 6, 16);
  kasaRimRing.rotateX(Math.PI / 2);
  kasaRimRing.translate(0, 0.165, 0);

  const kasaUnderShadow = new THREE.CylinderGeometry(0.57, 0.57, 0.024, 14);
  kasaUnderShadow.translate(0, 0.156, 0);

  const visorRimArch = new THREE.TorusGeometry(0.155, 0.026, 6, 10, Math.PI * 1.15);
  visorRimArch.rotateZ(-0.075 * Math.PI);
  visorRimArch.translate(0, 0.135, 0.125);

  const blindfoldBand = new THREE.CylinderGeometry(0.162, 0.162, 0.068, 10);
  blindfoldBand.translate(0, 0.13, 0.01);

  cachedGeos = {
    pelvis: createShiftedGeo(new THREE.CylinderGeometry(0.16, 0.19, 0.22, 8), 0, 0.02, 0),
    belt: createShiftedGeo(new THREE.CylinderGeometry(0.195, 0.205, 0.075, 8), 0, 0.11, 0),
    beltBuckle: createShiftedGeo(new THREE.BoxGeometry(0.11, 0.095, 0.06), 0, 0.11, 0.19),
    tunicSkirtFront: createTaperedPanel(0.26, 0.34, 0.30, 0.05),
    tunicSkirtBack: createTaperedPanel(0.28, 0.36, 0.32, 0.05),
    torso: createShiftedGeo(new THREE.CylinderGeometry(0.22, 0.155, 0.44, 8), 0, 0.22, 0),
    chestPlate: createShiftedGeo(new THREE.BoxGeometry(0.32, 0.24, 0.23), 0, 0.28, 0.04),
    gorgetCollar: createShiftedGeo(new THREE.CylinderGeometry(0.135, 0.185, 0.09, 8), 0, 0.43, 0.01),
    neck: createShiftedGeo(new THREE.CylinderGeometry(0.068, 0.084, 0.11, 6), 0, 0.04, 0),
    headCore: createShiftedGeo(new THREE.SphereGeometry(0.135, 10, 8), 0, 0.11, 0.01),
    hoodShell: createShiftedGeo(new THREE.SphereGeometry(0.175, 10, 8), 0, 0.13, -0.02),
    hoodPeak: createShiftedGeo(new THREE.ConeGeometry(0.135, 0.28, 7), 0, 0.25, -0.11),
    visorBrow: createShiftedGeo(new THREE.BoxGeometry(0.23, 0.068, 0.14), 0, 0.135, 0.11),
    helmDome: createShiftedGeo(new THREE.SphereGeometry(0.165, 10, 8), 0, 0.13, 0.0),
    helmCrest: createShiftedGeo(new THREE.BoxGeometry(0.045, 0.12, 0.26), 0, 0.26, -0.02),
    kasaCone: createShiftedGeo(new THREE.ConeGeometry(0.54, 0.22, 12), 0, 0.27, 0.0),
    pauldronDome: createShiftedGeo(
      new THREE.SphereGeometry(0.14, 9, 6, 0, Math.PI * 2, 0, Math.PI * 0.62),
      0,
      0.01,
      0,
    ),
    pauldronRim: createShiftedGeo(new THREE.CylinderGeometry(0.135, 0.155, 0.05, 8), 0, -0.03, 0),
    upperArm: createShiftedGeo(new THREE.CylinderGeometry(0.072, 0.06, 0.27, 7), 0, -0.135, 0),
    forearm: createShiftedGeo(new THREE.CylinderGeometry(0.06, 0.05, 0.25, 7), 0, -0.125, 0),
    vambraceTrim: createShiftedGeo(new THREE.BoxGeometry(0.095, 0.17, 0.095), 0, -0.14, 0.015),
    hand: createShiftedGeo(new THREE.BoxGeometry(0.082, 0.092, 0.092), 0, -0.03, 0.01),
    thigh: createShiftedGeo(new THREE.CylinderGeometry(0.095, 0.074, 0.39, 7), 0, -0.195, 0),
    shin: createShiftedGeo(new THREE.CylinderGeometry(0.072, 0.056, 0.39, 7), 0, -0.195, 0),
    greavePlate: createShiftedGeo(new THREE.BoxGeometry(0.098, 0.25, 0.095), 0, -0.18, 0.035),
    foot: createShiftedGeo(new THREE.BoxGeometry(0.105, 0.088, 0.22), 0, -0.035, 0.055),
    cloakUpper: createTaperedPanel(0.42, 0.48, 0.34, 0.045),
    cloakMid: createTaperedPanel(0.48, 0.56, 0.36, 0.042),
    cloakLower: createTaperedPanel(0.56, 0.64, 0.36, 0.038),
    cloakClasp: createShiftedGeo(new THREE.BoxGeometry(0.14, 0.06, 0.06), 0, -0.02, 0.02),
    lanternCap: createShiftedGeo(new THREE.CylinderGeometry(0.048, 0.065, 0.055, 6), 0, 0, 0),
    lanternCore: new THREE.DodecahedronGeometry(0.064, 0),
    odachiPommel: createShiftedGeo(new THREE.CylinderGeometry(0.048, 0.056, 0.07, 6), 0, 0.035, 0),
    odachiGrip: createShiftedGeo(new THREE.CylinderGeometry(0.034, 0.038, 0.34, 6), 0, 0.22, 0),
    odachiGuard: createShiftedGeo(new THREE.BoxGeometry(0.24, 0.055, 0.12), 0, 0.41, 0),
    odachiBlade,
    odachiFuller: createShiftedGeo(new THREE.BoxGeometry(0.034, 0.78, 0.046), -0.008, 0.84, 0),
    odachiTip: createShiftedGeo(new THREE.ConeGeometry(0.032, 0.24, 4), 0.005, 1.56, 0),
    cleaverBlade,
    cleaverSpine: createShiftedGeo(new THREE.BoxGeometry(0.055, 0.90, 0.062), -0.025, 0.78, 0),
    sickleHandle: createShiftedGeo(new THREE.CylinderGeometry(0.028, 0.034, 0.30, 6), 0, 0.14, 0),
    sickleBlade,
    staffShaft: createShiftedGeo(new THREE.CylinderGeometry(0.032, 0.040, 1.85, 6), 0, 0.62, 0),
    staffCrown: createShiftedGeo(new THREE.TorusGeometry(0.13, 0.028, 6, 10), 0, 1.58, 0),
    staffOrb: createShiftedGeo(new THREE.OctahedronGeometry(0.105, 0), 0, 1.58, 0),
    spearShaft: createShiftedGeo(new THREE.CylinderGeometry(0.028, 0.032, 2.05, 6), 0, 0.72, 0),
    spearCollar: createShiftedGeo(new THREE.CylinderGeometry(0.058, 0.045, 0.12, 6), 0, 1.72, 0),
    spearHead: createShiftedGeo(new THREE.ConeGeometry(0.068, 0.48, 4), 0, 2.00, 0),
    crownBand: createShiftedGeo(new THREE.CylinderGeometry(0.18, 0.165, 0.075, 8), 0, 0.22, 0),
    crownSpire: createShiftedGeo(new THREE.ConeGeometry(0.034, 0.19, 4), 0, 0.32, 0),
    greatswordGuard: createShiftedGeo(new THREE.BoxGeometry(0.42, 0.08, 0.14), 0, 0.42, 0),
    greatswordBlade,
    greatswordFuller: createShiftedGeo(new THREE.BoxGeometry(0.046, 1.15, 0.066), 0, 1.04, 0),
    brokenGreatswordBlade,
    brokenGreatswordCore: createShiftedGeo(new THREE.BoxGeometry(0.044, 1.08, 0.064), 0, 1.02, 0),
    shearBlade,
    // Modular cached silhouette attachments
    visorRimArch,
    greathelmVisor: createShiftedGeo(new THREE.BoxGeometry(0.26, 0.20, 0.20), 0, 0.12, 0.09),
    greathelmHorn: createShiftedGeo(new THREE.ConeGeometry(0.052, 0.36, 6), 0, 0.18, 0),
    cowlDeepPeak: createShiftedGeo(new THREE.ConeGeometry(0.185, 0.46, 7), 0, 0.29, -0.06),
    blindfoldBand,
    blindfoldTail: createTaperedPanel(0.055, 0.032, 0.34, 0.022),
    kasaWideCone: createShiftedGeo(new THREE.ConeGeometry(0.62, 0.23, 14), 0, 0.28, 0),
    kasaRimRing,
    kasaUnderShadow,
    helmNobleCrest,
    helmCheekGuard: createShiftedGeo(new THREE.BoxGeometry(0.24, 0.14, 0.16), 0, 0.11, 0.09),
    crownBranchTine: createShiftedGeo(new THREE.ConeGeometry(0.028, 0.36, 5), 0, 0.18, 0),
    crownTallSpire: createShiftedGeo(new THREE.ConeGeometry(0.038, 0.32, 4), 0, 0.16, 0),
    travelerMantleCap: createTaperedPanel(0.32, 0.40, 0.24, 0.075),
    travelerMantleTrim: createShiftedGeo(new THREE.BoxGeometry(0.38, 0.042, 0.095), 0, -0.22, 0.01),
    jaggedSlabMain,
    jaggedSlabRidge: createShiftedGeo(new THREE.ConeGeometry(0.065, 0.22, 4), 0, 0.22, 0),
    raggedShawlDrape: createTaperedPanel(0.46, 0.56, 0.24, 0.08),
    haoriCollarPanel: createShiftedGeo(new THREE.BoxGeometry(0.11, 0.38, 0.08), 0, 0.24, 0.155),
    noblePauldronWing: createShiftedGeo(new THREE.BoxGeometry(0.14, 0.22, 0.06), 0, 0.10, 0),
    royalMantleDrape: createShiftedGeo(new THREE.BoxGeometry(0.66, 0.18, 0.32), 0, 0.40, -0.04),
    royalShoulderClasp: createShiftedGeo(new THREE.OctahedronGeometry(0.092, 0), 0, 0, 0),
    scarfUpper: createTaperedPanel(0.14, 0.18, 0.36, 0.036),
    scarfMid: createTaperedPanel(0.18, 0.22, 0.40, 0.032),
    scarfLower: createTaperedPanel(0.22, 0.10, 0.42, 0.028),
    tatteredCapeLower: createNotchedPanel(0.60, 0.72, 0.44, 0.044),
    shawlStripUpper: createTaperedPanel(0.11, 0.10, 0.38, 0.032),
    shawlStripMid: createTaperedPanel(0.10, 0.09, 0.40, 0.028),
    shawlStripLower: createTaperedPanel(0.09, 0.035, 0.42, 0.024),
    haoriTailUpper: createTaperedPanel(0.22, 0.25, 0.36, 0.040),
    haoriTailMid: createTaperedPanel(0.25, 0.29, 0.38, 0.036),
    haoriTailLower: createTaperedPanel(0.29, 0.34, 0.40, 0.034),
    bannerUpper: createTaperedPanel(0.36, 0.40, 0.38, 0.038),
    bannerMid: createTaperedPanel(0.40, 0.44, 0.42, 0.036),
    bannerLower,
    bannerStripe: createTaperedPanel(0.11, 0.12, 0.36, 0.046),
    royalMantleTrim: createShiftedGeo(new THREE.BoxGeometry(0.58, 0.065, 0.06), 0, -0.04, 0.01),
    // Upgraded bespoke boss weapons
    notchedGreatswordGuard: createShiftedGeo(new THREE.BoxGeometry(0.54, 0.095, 0.16), 0, 0.42, 0),
    notchedGreatswordBlade,
    notchedGreatswordFuller: createShiftedGeo(new THREE.BoxGeometry(0.056, 1.24, 0.076), 0, 1.08, 0),
    crescentShearBlade,
    crescentShearPivot: createShiftedGeo(new THREE.CylinderGeometry(0.055, 0.055, 0.09, 8), 0, 0.34, 0),
    odachiLongTsuba: createShiftedGeo(new THREE.CylinderGeometry(0.11, 0.11, 0.032, 10), 0, 0.42, 0),
    odachiLongBlade,
    odachiLongFuller: createShiftedGeo(new THREE.BoxGeometry(0.028, 1.25, 0.046), 0.045, 1.08, 0),
    wingedSpearShaft: createShiftedGeo(new THREE.CylinderGeometry(0.030, 0.034, 2.28, 6), 0, 0.80, 0),
    wingedSpearHead: createShiftedGeo(new THREE.ConeGeometry(0.078, 0.62, 4), 0, 2.22, 0),
    wingedSpearWing,
    brokenGreatswordFloatingTip,
    brokenGreatswordFloatingCore: createShiftedGeo(new THREE.BoxGeometry(0.038, 0.34, 0.062), 0, 0.20, 0),
    crescentSlashArc: createCrescentSlashArcGeometry(),
    roninCrescentSlashArc: createRoninCrescentSlashArcGeometry(),
  };

  return cachedGeos;
}

// ============================================================================
// ASCII-READABLE HIGH-CONTRAST MATERIALS (V2.2 NORMAL MAPS + SPECULAR SHOULDER)
// ============================================================================

/**
 * Inject a soft highlight shoulder on character materials so metallic silver trim
 * (#b8c8dc) gleams crisply at 2x ASCII density without popping into harsh white.
 */
function applyCharacterSpecularShoulder(mat: THREE.MeshPhongMaterial): void {
  const prevCompile = mat.onBeforeCompile;
  const prevKey = mat.customProgramCacheKey;
  mat.customProgramCacheKey = () => `${prevKey.call(mat)}|v22-char-shoulder`;
  mat.onBeforeCompile = (shader, renderer) => {
    prevCompile.call(mat, shader, renderer);
    const snippet = `
      {
        float cLum = dot(max(outgoingLight, vec3(0.0)), vec3(0.299, 0.587, 0.114));
        if (cLum > 0.001) {
          float capped = cLum / (1.0 + cLum * 0.38);
          outgoingLight *= min(1.0, capped / cLum);
        }
      }
    `;
    if (shader.fragmentShader.includes('#include <opaque_fragment>')) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `${snippet}\n#include <opaque_fragment>`,
      );
    }
  };
  mat.needsUpdate = true;
}

function createRigMaterials(style: Readonly<RigStyleConfig>): {
  clothMat: THREE.MeshPhongMaterial;
  armorMat: THREE.MeshPhongMaterial;
  lanternMat: THREE.MeshPhongMaterial | null;
} {
  // 1. Matte dark under-cloth / cloak (#131820) for crisp dark silhouette framing.
  const clothMat = new THREE.MeshPhongMaterial({
    color: style.clothColor,
    specular: 0x2c3646,
    shininess: 8,
    flatShading: false,
  });
  applyV2SurfacePatch(clothMat, {
    normalKind: 'armor',
    normalScale: 0.65,
    isCharacter: true,
  });
  applyCharacterSpecularShoulder(clothMat);

  // 2. Brighter silver-steel trim / pauldrons / visor / blade (#b8c8dc) for clear 2x ASCII contrast.
  const armorMat = new THREE.MeshPhongMaterial({
    color: style.armorColor,
    specular: 0xd8e6f8,
    shininess: 26,
    flatShading: false,
  });
  applyV2SurfacePatch(armorMat, {
    normalKind: 'armor',
    normalScale: 1.12,
    isCharacter: true,
  });
  applyCharacterSpecularShoulder(armorMat);

  const lanternMat = style.hasHipLantern
    ? new THREE.MeshPhongMaterial({
        color: style.lanternColor,
        emissive: style.lanternColor,
        specular: 0x000000,
        shininess: 0,
        flatShading: false,
      })
    : null;

  return { clothMat, armorMat, lanternMat };
}

/**
 * Build a vibrant colored blade/edge material with perceived emissive luminance
 * clamped safely (`<= 1.05` total luma) so weapons pop against dark ruins and
 * golden wheat without causing bloom fireflies.
 */
function createVibrantBladeMaterial(
  colorHex: number,
  targetEmissiveLuma = 0.56,
): THREE.MeshStandardMaterial {
  const col = new THREE.Color(colorHex);
  const luma = 0.299 * col.r + 0.587 * col.g + 0.114 * col.b;
  const emissiveIntensity = Math.min(0.92, targetEmissiveLuma / Math.max(0.22, luma));
  return new THREE.MeshStandardMaterial({
    color: colorHex,
    emissive: colorHex,
    emissiveIntensity,
    roughness: 0.28,
    metalness: 0.24,
    flatShading: true,
  });
}

/**
 * Build a sleek tapered moonlit longsword / odachi backed by the shared rig geometry cache.
 * Can be mounted directly into `rightHandSocket` / `Weapon.handPivot`.
 */
export function createMoonlitOdachiModel(
  bladeColor = PLAYER_BLADE_COLOR,
  hiltColor = 0x131820,
  guardColor = 0xb8c8dc,
): THREE.Group {
  const g = getSharedRigGeometries();
  const root = new THREE.Group();
  root.name = 'weapon_moonlit_odachi';

  const bladeMat = createVibrantBladeMaterial(bladeColor, 0.54);
  const guardMat = new THREE.MeshStandardMaterial({
    color: guardColor,
    roughness: 0.38,
    metalness: 0.36,
    flatShading: true,
  });
  const hiltMat = new THREE.MeshStandardMaterial({
    color: hiltColor,
    roughness: 0.82,
    metalness: 0.14,
    flatShading: true,
  });

  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, isBlade = false): void => {
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = true;
    m.userData.sharedGeometry = true;
    if (isBlade) m.userData.isBlade = true;
    root.add(m);
  };

  add(g.odachiPommel, guardMat);
  add(g.odachiGrip, hiltMat);
  add(g.odachiGuard, guardMat);
  add(g.odachiBlade, bladeMat, true);
  add(g.odachiFuller, hiltMat);
  add(g.odachiTip, bladeMat, true);

  return root;
}

/**
 * Build a broad, battle-notched glacial-blue greatsword (`#66c2ff`) backed by the
 * shared rig geometry cache. Pre-allocated once by `Weapon` for zero-alloc swapping.
 */
export function createSentinelGreatswordModel(
  bladeColor = 0x66c2ff,
  hiltColor = 0x131820,
  guardColor = 0xb8c8dc,
): THREE.Group {
  const g = getSharedRigGeometries();
  const root = new THREE.Group();
  root.name = 'weapon_sentinel_greatsword';

  const bladeMat = createVibrantBladeMaterial(bladeColor, 0.56);
  const guardMat = new THREE.MeshStandardMaterial({
    color: guardColor,
    roughness: 0.36,
    metalness: 0.42,
    flatShading: true,
  });
  const hiltMat = new THREE.MeshStandardMaterial({
    color: hiltColor,
    roughness: 0.82,
    metalness: 0.14,
    flatShading: true,
  });

  const add = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    isBlade = false,
    sx = 1,
    sy = 1,
    sz = 1,
  ): void => {
    const m = new THREE.Mesh(geo, mat);
    m.scale.set(sx, sy, sz);
    m.castShadow = true;
    m.userData.sharedGeometry = true;
    if (isBlade) m.userData.isBlade = true;
    root.add(m);
  };

  add(g.odachiPommel, guardMat, false, 1.24, 1.24, 1.24);
  add(g.odachiGrip, hiltMat, false, 1.16, 1.08, 1.16);
  add(g.notchedGreatswordGuard, guardMat);
  add(g.notchedGreatswordBlade, bladeMat, true);
  add(g.notchedGreatswordFuller, hiltMat);

  return root;
}

/**
 * Build a curved pale jade-silver sickle (`#88f2c4`) backed by the shared rig geometry cache.
 * Pass `mirrored = true` for the left-hand off-hand sickle so both hooks curve symmetrically.
 */
export function createAshSickleModel(
  bladeColor = 0x88f2c4,
  hiltColor = 0x131820,
  mirrored = false,
): THREE.Group {
  const g = getSharedRigGeometries();
  const root = new THREE.Group();
  root.name = mirrored ? 'weapon_ash_sickle_left' : 'weapon_ash_sickle_right';

  const bladeMat = createVibrantBladeMaterial(bladeColor, 0.54);
  const hiltMat = new THREE.MeshStandardMaterial({
    color: hiltColor,
    roughness: 0.80,
    metalness: 0.16,
    flatShading: true,
  });

  const handle = new THREE.Mesh(g.sickleHandle, hiltMat);
  handle.scale.set(1.12, 1.18, 1.12);
  handle.castShadow = true;
  handle.userData.sharedGeometry = true;
  root.add(handle);

  const blade = new THREE.Mesh(g.sickleBlade, bladeMat);
  blade.scale.set(1.26, 1.32, 1.18);
  if (mirrored) {
    blade.rotation.y = Math.PI;
  }
  blade.castShadow = true;
  blade.userData.sharedGeometry = true;
  blade.userData.isBlade = true;
  root.add(blade);

  return root;
}

// ============================================================================
// ARTICULATED RIG CONTROLLER (ZERO PER-FRAME ALLOCATIONS)
// ============================================================================

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function easeInOutCubic(x: number): number {
  const t = clamp(x, 0, 1);
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) * 0.5;
}

export interface RigVisualHooks {
  /** Blind Gardener Phase 1 secondary joined shear blade mounted on rightHandSocket. */
  joinedShearBlade?: THREE.Object3D | null;
  /** Blind Gardener Phase 2 split shear blade mounted on leftHandSocket. */
  splitLeftShear?: THREE.Object3D | null;
  /** Pale Sovereign hovering fractured greatsword tip group. */
  floatingTipGroup?: THREE.Object3D | null;
  /** Base local Y of Pale Sovereign's hovering broken tip. */
  floatingTipBaseY?: number;
  /** Ronin split haori coat-tail left/right groups for dynamic dash whip. */
  splitTailLeft?: THREE.Object3D | null;
  splitTailRight?: THREE.Object3D | null;
  /** Ronin odachi blade pivot at the tsuba (scales to 1.48x length in Phase 2). */
  odachiBladeGroup?: THREE.Object3D | null;
  /** Ronin Phase 2 luminous crimson blade-aura sheath (pre-allocated, toggled in Phase 2). */
  odachiAuraMesh?: THREE.Mesh | null;
}

const BASE_RIG_DEFAULTS: Readonly<RigStyleConfig> = {
  heightScale: 1.0,
  shoulderWidth: 0.25,
  torsoWidth: 1.0,
  clothColor: 0x131820,
  armorColor: 0xb8c8dc,
  headStyle: 'hood_visor',
  headAccessory: 'none',
  shoulderStyle: 'standard',
  backAccessory: 'standard_cloak',
  leftPauldronScale: 1.0,
  rightPauldronScale: 1.0,
  cloakLength: 1.0,
  cloakWidth: 1.0,
  hasHipLantern: false,
  lanternColor: 0xff9900,
  attachOdachi: false,
};

export class ArticulatedRig {
  public readonly joints: ArticulatedRigJoints;
  public readonly root: THREE.Group;
  public readonly style: Readonly<RigStyleConfig>;

  private readonly ownedMaterials: THREE.Material[];
  private readonly pelvisBaseY: number;
  private readonly visualHooks: RigVisualHooks;
  private currentPhaseVisual = 0;

  // Procedural locomotion & secondary cloak state (all scalar primitives — zero allocations).
  private elapsed = 0;
  private stridePhase = 0;
  private runBlend = 0;
  private smoothedLegsYaw = 0;
  private pelvisYCur = 0;
  private pelvisYawCur = 0;
  private lHipCur = 0;
  private rHipCur = 0;
  private lKneeCur = 0.14;
  private rKneeCur = 0.14;
  private lFootCur = -0.05;
  private rFootCur = -0.05;
  private torsoPitch = 0;
  private torsoYaw = 0;
  private torsoRoll = 0;
  private headPitch = 0;
  private headYaw = 0;

  private lShoulderX = 0;
  private lShoulderY = 0;
  private lShoulderZ = 0;
  private lElbowX = 0;

  private rShoulderX = 0;
  private rShoulderY = 0;
  private rShoulderZ = 0;
  private rElbowX = 0;
  private rHandX = 0;
  private rHandY = 0;
  private rHandZ = 0;

  private cloakPitch0 = 0.08;
  private cloakPitch1 = 0.06;
  private cloakPitch2 = 0.05;
  private cloakYaw0 = 0;
  private cloakYaw1 = 0;
  private cloakYaw2 = 0;
  private splitTailFlare = 0;

  constructor(
    joints: ArticulatedRigJoints,
    style: Readonly<RigStyleConfig>,
    ownedMaterials: THREE.Material[],
    pelvisBaseY: number,
    visualHooks: RigVisualHooks = {},
  ) {
    this.joints = joints;
    this.root = joints.root;
    this.style = style;
    this.ownedMaterials = ownedMaterials;
    this.pelvisBaseY = pelvisBaseY;
    this.visualHooks = visualHooks;
  }

  /**
   * Toggle phase-dependent rig visuals (zero per-frame allocations):
   * - Blind Gardener (`crescent_shears`): splits twin joined shears into left + right hands in Phase 2 (`phaseIndex >= 1`).
   * - The Ronin (`elongated_odachi`): extends odachi blade length by 1.48x and ignites crimson blade-aura sheath in Phase 2.
   */
  public setPhaseVisual(phaseIndex: number): void {
    if (phaseIndex === this.currentPhaseVisual) return;
    this.currentPhaseVisual = phaseIndex;
    const isPhase2Plus = phaseIndex >= 1;
    if (this.visualHooks.joinedShearBlade) {
      this.visualHooks.joinedShearBlade.visible = !isPhase2Plus;
    }
    if (this.visualHooks.splitLeftShear) {
      this.visualHooks.splitLeftShear.visible = isPhase2Plus;
    }
    if (this.visualHooks.odachiBladeGroup) {
      this.visualHooks.odachiBladeGroup.scale.set(
        isPhase2Plus ? 1.14 : 1.0,
        isPhase2Plus ? 1.48 : 1.0,
        isPhase2Plus ? 1.14 : 1.0,
      );
    }
    if (this.visualHooks.odachiAuraMesh) {
      this.visualHooks.odachiAuraMesh.visible = isPhase2Plus;
    }
  }

  /**
   * Drive hierarchical limb animation and 3-segment damped cloak physics.
   * Performs ZERO heap allocations.
   */
  public updateAnimation(params: Readonly<RigAnimationParams>): void {
    const dt = params.dt > 0 ? Math.min(params.dt, 0.05) : 1 / 60;
    this.elapsed += dt;

    const speedRatio = clamp(params.speedRatio, 0, 2.2);
    const turnRate = clamp(params.turnRate, -12, 12);
    const state = params.state;
    const progress = clamp(params.stateProgress, 0, 1);
    const legsYawTarget = params.legsYawOffset ?? 0;
    const hitFlinch = clamp(params.hitFlinch ?? 0, -1, 1);

    const j = this.joints;
    const dampActive = 1 - Math.exp(-22 * dt);
    const dampMed = 1 - Math.exp(-11.5 * dt);
    const dampSoft = 1 - Math.exp(-10.5 * dt);

    const moving =
      speedRatio > 0.05 &&
      state !== 'dash' &&
      state !== 'stagger' &&
      state !== 'phase_shift' &&
      state !== 'slam' &&
      state !== 'spiral_cast' &&
      state !== 'punish_recover';
    const targetRunBlend = moving ? clamp(speedRatio, 0, 1) : 0;
    this.runBlend += (targetRunBlend - this.runBlend) * dampMed;

    if (moving) {
      // Snappy stride cadence scaling smoothly from walk (~8.5) to sprint (~13.5).
      this.stridePhase += dt * (7.2 + clamp(speedRatio, 0, 1.3) * 6.4);
    }

    this.smoothedLegsYaw += (legsYawTarget - this.smoothedLegsYaw) * dampMed;

    const swing = Math.sin(this.stridePhase);
    const cosSwing = Math.cos(this.stridePhase);
    const rb = this.runBlend;

    // ------------------------------------------------------------------
    // 1. LOWER BODY (Pelvis + Legs + Knees + Feet — smoothly damped)
    // ------------------------------------------------------------------
    const idleBreath = Math.sin(this.elapsed * 2.1);
    let pelvisYOffset = idleBreath * 0.014 * (1 - rb) + Math.abs(cosSwing) * 0.055 * rb;
    let pelvisYaw = this.smoothedLegsYaw + swing * 0.11 * rb;
    let lHipX = -swing * 0.72 * rb - 0.08 * (1 - rb);
    let rHipX = swing * 0.72 * rb + 0.10 * (1 - rb);
    let lKneeX = Math.max(0, Math.sin(this.stridePhase - 0.35)) * 1.02 * rb + 0.14 * (1 - rb);
    let rKneeX = Math.max(0, -Math.sin(this.stridePhase - 0.35)) * 1.02 * rb + 0.14 * (1 - rb);
    let lFootX = -lKneeX * 0.35;
    let rFootX = -rKneeX * 0.35;
    let lowerDamp = dampMed;

    if (state === 'dash') {
      // Deep athletic forward lunge during dash.
      const lunge = Math.sin(progress * Math.PI);
      pelvisYOffset = -0.14 - lunge * 0.04;
      pelvisYaw = this.smoothedLegsYaw * 0.5;
      lHipX = -0.78;
      rHipX = 0.68;
      lKneeX = 0.65;
      rKneeX = 0.88;
      lFootX = 0.15;
      rFootX = -0.3;
      lowerDamp = dampActive;
    } else if (state === 'ronin_flow') {
      // Master-swordsman flowing lower-body stance: hips initiate rotation ahead of torso & blade.
      const dir = params.swingDir ?? 1;
      const step = params.comboStep ?? 0;
      const chained = params.isChainedSwing === true;
      const deepDraw = step >= 2;
      if (progress < 0.25) {
        const u = easeInOutCubic(progress / 0.25);
        const startYaw = chained ? -dir * 0.44 : 0;
        const startDrop = chained ? -0.10 : 0;
        pelvisYaw = lerp(startYaw, -dir * (deepDraw ? 0.56 : 0.46), u);
        pelvisYOffset = lerp(startDrop, deepDraw ? -0.17 : -0.10, u);
        lHipX = lerp(chained ? -0.34 : -0.12, deepDraw ? -0.52 : -0.34, u);
        rHipX = lerp(chained ? 0.30 : 0.12, deepDraw ? 0.46 : 0.32, u);
        lKneeX = lerp(0.30, deepDraw ? 0.68 : 0.46, u);
        rKneeX = lerp(0.30, deepDraw ? 0.62 : 0.42, u);
        lowerDamp = dampMed;
      } else if (progress < 0.70) {
        const rawU = (progress - 0.25) / 0.45;
        // Hips snap ahead of torso and sword arm for authentic kenjutsu torque.
        const hipU = easeInOutCubic(clamp(rawU * 1.24, 0, 1));
        pelvisYaw = lerp(-dir * (deepDraw ? 0.56 : 0.46), dir * (deepDraw ? 0.54 : 0.44), hipU);
        pelvisYOffset = lerp(deepDraw ? -0.17 : -0.10, -0.13, hipU) - Math.sin(hipU * Math.PI) * 0.04;
        lHipX = lerp(deepDraw ? -0.52 : -0.34, -0.44, hipU);
        rHipX = lerp(deepDraw ? 0.46 : 0.32, 0.42, hipU);
        lKneeX = lerp(deepDraw ? 0.68 : 0.46, 0.52, hipU);
        rKneeX = lerp(deepDraw ? 0.62 : 0.42, 0.48, hipU);
        lowerDamp = dampActive;
      } else {
        const u = easeInOutCubic((progress - 0.70) / 0.30);
        pelvisYaw = lerp(dir * (deepDraw ? 0.54 : 0.44), 0, u);
        pelvisYOffset = lerp(-0.13, 0, u);
        lHipX = lerp(-0.44, -0.08, u);
        rHipX = lerp(0.42, 0.10, u);
        lKneeX = lerp(0.52, 0.14, u);
        rKneeX = lerp(0.48, 0.14, u);
        lowerDamp = dampSoft;
      }
      lFootX = -lKneeX * 0.35;
      rFootX = -rKneeX * 0.35;
    } else if (state === 'slash') {
      // Universal melee slash footwork: hips coil with windup and drive smoothly ahead of the swing.
      const dir = params.swingDir ?? 1;
      const chained = params.isChainedSwing === true;
      if (progress < 0.23) {
        const u = easeInOutCubic(progress / 0.23);
        pelvisYaw = lerp(chained ? -dir * 0.34 : 0, -dir * 0.38, u);
        pelvisYOffset = lerp(chained ? -0.08 : 0, -0.09, u);
        lHipX = lerp(chained ? -0.26 : -0.10, -0.28, u);
        rHipX = lerp(chained ? 0.24 : 0.10, 0.26, u);
        lKneeX = lerp(0.22, 0.38, u);
        rKneeX = lerp(0.22, 0.36, u);
        lowerDamp = dampMed;
      } else if (progress < 0.54) {
        const rawU = (progress - 0.23) / 0.31;
        const hipU = easeInOutCubic(clamp((rawU + 0.18) / 1.18, 0, 1));
        pelvisYaw = lerp(-dir * 0.38, dir * 0.36, hipU);
        pelvisYOffset = lerp(-0.09, -0.11, hipU) - Math.sin(hipU * Math.PI) * 0.03;
        lHipX = lerp(-0.28, -0.36, hipU);
        rHipX = lerp(0.26, 0.34, hipU);
        lKneeX = lerp(0.38, 0.44, hipU);
        rKneeX = lerp(0.36, 0.40, hipU);
        lowerDamp = dampActive;
      } else {
        const u = easeInOutCubic((progress - 0.54) / 0.46);
        pelvisYaw = lerp(dir * 0.36, 0, u);
        pelvisYOffset = lerp(-0.11, 0, u);
        lHipX = lerp(-0.36, -0.08, u);
        rHipX = lerp(0.34, 0.10, u);
        lKneeX = lerp(0.44, 0.14, u);
        rKneeX = lerp(0.40, 0.14, u);
        lowerDamp = dampSoft;
      }
      lFootX = -lKneeX * 0.35;
      rFootX = -rKneeX * 0.35;
    } else if (state === 'parry') {
      // Rooted wide combat brace stance.
      pelvisYOffset = -0.06;
      pelvisYaw = -0.18;
      lHipX = -0.26;
      rHipX = 0.24;
      lKneeX = 0.34;
      rKneeX = 0.32;
      lFootX = -0.08;
      rFootX = -0.08;
      lowerDamp = dampActive;
    } else if (state === 'slam') {
      // Overhead leap/heft during windup (0..0.38), crushing drop on impact (0.38..0.70).
      if (progress < 0.38) {
        const u = easeInOutCubic(progress / 0.38);
        pelvisYOffset = lerp(0, 0.12, u);
        lHipX = -0.20 * u;
        rHipX = 0.24 * u;
        lKneeX = 0.26 * u;
        rKneeX = 0.28 * u;
        lowerDamp = dampMed;
      } else if (progress < 0.70) {
        const u = easeInOutCubic((progress - 0.38) / 0.32);
        pelvisYOffset = lerp(0.12, -0.19, u);
        lHipX = lerp(-0.20, -0.54, u);
        rHipX = lerp(0.24, 0.46, u);
        lKneeX = lerp(0.26, 0.74, u);
        rKneeX = lerp(0.28, 0.70, u);
        lowerDamp = dampActive;
      } else {
        const u = easeInOutCubic((progress - 0.70) / 0.30);
        pelvisYOffset = lerp(-0.19, 0, u);
        lHipX = lerp(-0.54, -0.08, u);
        rHipX = lerp(0.46, 0.10, u);
        lKneeX = lerp(0.74, 0.14, u);
        rKneeX = lerp(0.70, 0.14, u);
        lowerDamp = dampSoft;
      }
      lFootX = -lKneeX * 0.35;
      rFootX = -rKneeX * 0.35;
    } else if (state === 'thrust') {
      // Deep fencing/lancer lunge stance during active piercing thrust (alternates stance angle on chained thrusts).
      const dir = params.swingDir ?? 1;
      const chained = params.isChainedSwing === true;
      if (progress < 0.30) {
        const u = easeInOutCubic(progress / 0.30);
        pelvisYOffset = lerp(chained ? -0.10 : 0, -0.09, u);
        pelvisYaw = lerp(chained ? dir * 0.18 : 0, -dir * 0.42, u);
        lHipX = lerp(chained ? -0.32 : -0.08, -0.26, u);
        rHipX = lerp(chained ? 0.30 : 0.10, 0.32, u);
        lKneeX = lerp(0.26, 0.36, u);
        rKneeX = lerp(0.26, 0.42, u);
        lowerDamp = dampMed;
      } else if (progress < 0.68) {
        const rawU = (progress - 0.30) / 0.38;
        const hipU = easeInOutCubic(clamp((rawU + 0.16) / 1.16, 0, 1));
        pelvisYOffset = lerp(-0.09, -0.17, hipU);
        pelvisYaw = lerp(-dir * 0.42, dir * 0.28, hipU);
        lHipX = lerp(-0.26, -0.74, hipU);
        rHipX = lerp(0.32, 0.66, hipU);
        lKneeX = lerp(0.36, 0.80, hipU);
        rKneeX = lerp(0.42, 0.58, hipU);
        lowerDamp = dampActive;
      } else {
        const u = easeInOutCubic((progress - 0.68) / 0.32);
        pelvisYOffset = lerp(-0.17, 0, u);
        pelvisYaw = lerp(dir * 0.28, 0, u);
        lHipX = lerp(-0.74, -0.08, u);
        rHipX = lerp(0.66, 0.10, u);
        lKneeX = lerp(0.80, 0.14, u);
        rKneeX = lerp(0.58, 0.14, u);
        lowerDamp = dampSoft;
      }
      lFootX = -lKneeX * 0.35;
      rFootX = -rKneeX * 0.35;
    } else if (state === 'spiral_cast') {
      // Wide grounded channeling stance (smooth raise -> steady channel -> gentle lower).
      const castBlend =
        progress < 0.28
          ? easeInOutCubic(progress / 0.28)
          : progress > 0.78
            ? 1 - easeInOutCubic((progress - 0.78) / 0.22)
            : 1;
      pelvisYOffset = (-0.05 + Math.sin(this.elapsed * 4.2) * 0.016) * castBlend;
      lHipX = lerp(-0.08, -0.18, castBlend);
      rHipX = lerp(0.10, 0.18, castBlend);
      lKneeX = lerp(0.14, 0.26, castBlend);
      rKneeX = lerp(0.14, 0.26, castBlend);
      lFootX = -lKneeX * 0.35;
      rFootX = -rKneeX * 0.35;
      lowerDamp = dampSoft;
    } else if (state === 'phase_shift') {
      // Crouch gather (0..0.35) then explosive rising eruption (0.35..1.0).
      if (progress < 0.35) {
        const u = easeInOutCubic(progress / 0.35);
        pelvisYOffset = -0.16 * u;
        lKneeX = lerp(0.14, 0.52, u);
        rKneeX = lerp(0.14, 0.52, u);
      } else {
        const u = easeInOutCubic((progress - 0.35) / 0.65);
        pelvisYOffset = lerp(-0.16, 0.06, u);
        lKneeX = lerp(0.52, 0.10, u);
        rKneeX = lerp(0.52, 0.10, u);
      }
      lowerDamp = dampMed;
    } else if (state === 'stagger') {
      // Recoil step back.
      const recoil = Math.sin(progress * Math.PI);
      pelvisYOffset = -0.07 * recoil;
      lHipX = 0.22 * recoil;
      rHipX = -0.18 * recoil;
      lKneeX = 0.14 + 0.22 * recoil;
      rKneeX = 0.14 + 0.18 * recoil;
      lowerDamp = dampSoft;
    } else if (state === 'punish_recover') {
      // Deep Souls-style recovery slump during a post-attack punish window.
      const hold =
        progress < 0.80
          ? easeInOutCubic(clamp(progress / 0.18, 0, 1))
          : 1 - easeInOutCubic((progress - 0.80) / 0.20);
      const heave = Math.sin(this.elapsed * 3.6) * 0.022 * hold;
      pelvisYOffset = -0.14 * hold + heave;
      lHipX = -0.18 * hold;
      rHipX = 0.18 * hold;
      lKneeX = 0.14 + 0.30 * hold;
      rKneeX = 0.14 + 0.30 * hold;
      lFootX = -lKneeX * 0.35;
      rFootX = -rKneeX * 0.35;
      lowerDamp = dampSoft;
    }

    this.pelvisYCur += (pelvisYOffset - this.pelvisYCur) * lowerDamp;
    this.pelvisYawCur += (pelvisYaw - this.pelvisYawCur) * lowerDamp;
    this.lHipCur += (lHipX - this.lHipCur) * lowerDamp;
    this.rHipCur += (rHipX - this.rHipCur) * lowerDamp;
    this.lKneeCur += (lKneeX - this.lKneeCur) * lowerDamp;
    this.rKneeCur += (rKneeX - this.rKneeCur) * lowerDamp;
    this.lFootCur += (lFootX - this.lFootCur) * lowerDamp;
    this.rFootCur += (rFootX - this.rFootCur) * lowerDamp;

    j.pelvis.position.y = this.pelvisBaseY + this.pelvisYCur;
    j.pelvis.rotation.y = this.pelvisYawCur;
    j.leftHip.rotation.x = this.lHipCur;
    j.rightHip.rotation.x = this.rHipCur;
    j.leftKnee.rotation.x = this.lKneeCur;
    j.rightKnee.rotation.x = this.rKneeCur;
    j.leftFoot.rotation.x = this.lFootCur;
    j.rightFoot.rotation.x = this.rFootCur;

    // ------------------------------------------------------------------
    // 2. UPPER BODY TARGETS (Torso, Head, Arms, Weapon Hand Socket)
    // ------------------------------------------------------------------
    // Base idle / run targets: blade held low and slightly angled at the right side.
    const baseHunch = this.style.hunchPitch ?? 0;
    const isHeavyGreatsword =
      params.heavyWeapon === true ||
      this.style.weaponStyle === 'notched_greatsword' ||
      this.style.weaponStyle === 'greatsword';
    const isDualWield = params.dualWield === true;
    const isHoldingTorch = params.holdingTorch === true;
    let tPitch = baseHunch + (0.04 + idleBreath * 0.025) * (1 - rb) + 0.22 * rb;
    let tYaw = -pelvisYaw - swing * 0.15 * rb;
    let tRoll = -swing * 0.04 * rb;
    let hPitch = -tPitch * 0.45;
    let hYaw = 0;

    let lsX = swing * 0.58 * rb + 0.08 * (1 - rb);
    let lsY = 0.0;
    let lsZ = 0.14 * (1 - rb) + 0.10 * rb;
    let leX = -Math.max(0, -Math.sin(this.stridePhase - 0.75)) * 0.65 * rb - 0.24;

    if (isHoldingTorch) {
      // Carry the lit torch visibly aloft in front-left, bobbing gently with stride.
      lsX = -0.78 + swing * 0.12 * rb;
      lsY = -0.14;
      lsZ = 0.24;
      leX = -0.58 - 0.08 * rb;
    } else if (isHeavyGreatsword && params.heavyWeapon === true) {
      // Support hand angled across front toward the heavy two-handed greatsword hilt.
      lsX = -0.44 - swing * 0.14 * rb;
      lsY = -0.42;
      lsZ = -0.06;
      leX = -0.64;
    } else if (isDualWield) {
      // Agile dual-wield ready stance: both curved sickles poised low & wide.
      lsX = -0.22 + swing * 0.34 * rb;
      lsY = 0.18;
      lsZ = 0.24;
      leX = -0.44 - 0.14 * rb;
    }

    // Right arm carries the blade low and slightly angled forward-right in idle/run
    // (heavy greatswords rest lower & broader across the stance for unmistakable weight).
    let rsX = -swing * 0.32 * rb - (isHeavyGreatsword ? 0.06 : 0.18) * (1 - rb) - 0.12 * rb;
    let rsY = isHeavyGreatsword ? -0.26 : -0.14;
    let rsZ = isHeavyGreatsword ? -0.28 : -0.18;
    let reX = (isHeavyGreatsword ? -0.24 : -0.36) - 0.18 * rb;
    let rhX = isHeavyGreatsword ? 0.34 : 0.16;
    let rhY = isHeavyGreatsword ? -0.36 : -0.22;
    let rhZ = isHeavyGreatsword ? 0.34 : 0.18;

    let poseDamp = dampMed;
    let cloakExtraPitch = 0;
    let cloakExtraYaw = 0;
    let targetTailFlare = 0;

    if (state === 'dash') {
      // Deep forward lunge, arms swept cleanly back behind the shoulders.
      tPitch = 0.46;
      tYaw = -pelvisYaw * 0.6;
      tRoll = 0;
      hPitch = -0.28;
      lsX = 0.82;
      lsZ = 0.28;
      leX = -0.22;
      rsX = 0.86;
      rsY = -0.22;
      rsZ = -0.34;
      reX = -0.18;
      rhX = 0.38;
      rhY = -0.35;
      rhZ = 0.1;
      poseDamp = dampActive;
      cloakExtraPitch =
        this.style.backAccessory === 'traveler_scarf' || this.style.backAccessory === 'split_haori'
          ? 0.82
          : 0.56;
      targetTailFlare = 1.0;
    } else if (state === 'ronin_flow') {
      // Fluid, continuous master-swordsman kinematics (zero-snap combo continuity):
      // - Smooth easeInOutCubic S-curve with torsoYaw leading armSwing by ~15% phase.
      // - Alternates swingDir (+1 right-to-left forehand <-> -1 left-to-right backhand).
      // - Chained strikes interpolate straight from the prior strike's follow-through angle!
      // - Combo step >= 2 transitions into a low spinning reverse-grip iaido draw-cut.
      const dir = params.swingDir ?? 1;
      const step = params.comboStep ?? 0;
      const chained = params.isChainedSwing === true;
      const reverseDraw = step >= 2;

      // Coil & follow-through endpoints mirrored cleanly by swingDir (+1 forehand / -1 backhand).
      const coilTorsoYaw = -dir * (reverseDraw ? 1.12 : 0.96);
      const endTorsoYaw = dir * (reverseDraw ? 1.18 : 1.04);
      const coilRsY = -dir * (reverseDraw ? 1.14 : 0.98);
      const endRsY = dir * (reverseDraw ? 1.24 : 1.12);
      const coilRsZ = dir > 0 ? -0.92 : 0.38;
      const endRsZ = dir > 0 ? 0.38 : -0.92;
      const coilRhY = -dir * (reverseDraw ? 0.72 : 0.56);
      const endRhY = dir * (reverseDraw ? 0.74 : 0.60);
      const coilRhZ = -dir * (reverseDraw ? 0.58 : 0.42);
      const endRhZ = dir * (reverseDraw ? 0.46 : 0.38);

      if (progress < 0.25) {
        poseDamp = dampMed;
        const u = easeInOutCubic(progress / 0.25);
        // When chained, previous strike's follow-through is ALREADY on the -dir side -> seamless deepen with zero neutral snap!
        const startTorsoYaw = chained ? -dir * 1.02 : 0;
        const startTorsoPitch = baseHunch + (chained ? 0.26 : 0.08);
        const startRsX = chained ? -1.04 : -0.22;
        const startRsY = chained ? -dir * 1.06 : -0.14;
        const startRsZ = chained ? coilRsZ * 0.85 : -0.18;
        const startReX = chained ? -0.24 : -0.36;
        const startRhX = chained ? 0.78 : 0.16;
        const startRhY = chained ? -dir * 0.54 : -0.22;
        const startRhZ = chained ? -dir * 0.36 : 0.18;

        tPitch = lerp(startTorsoPitch, baseHunch + (reverseDraw ? 0.32 : 0.18), u);
        tYaw = -pelvisYaw * 0.45 + lerp(startTorsoYaw, coilTorsoYaw, u);
        tRoll = lerp(chained ? -dir * 0.12 : 0, -dir * (reverseDraw ? 0.20 : 0.14), u);
        hYaw = lerp(chained ? dir * 0.44 : 0, dir * 0.54, u);

        rsX = lerp(startRsX, reverseDraw ? -0.86 : dir > 0 ? -1.36 : -1.16, u);
        rsY = lerp(startRsY, coilRsY, u);
        rsZ = lerp(startRsZ, coilRsZ, u);
        reX = lerp(startReX, reverseDraw ? -0.82 : -0.58, u);
        rhX = lerp(startRhX, reverseDraw ? -0.42 : 0.06, u);
        rhY = lerp(startRhY, coilRhY, u);
        rhZ = lerp(startRhZ, coilRhZ, u);

        lsX = lerp(chained ? 0.42 : 0.08, dir > 0 ? -0.62 : 0.46, u);
        lsY = lerp(0, -dir * 0.34, u);
        lsZ = lerp(0.16, 0.38, u);
        leX = lerp(-0.26, -0.78, u);

        cloakExtraPitch = 0.22 * u;
        cloakExtraYaw = -dir * 0.42 * u;
        targetTailFlare = 0.55 + 0.25 * u;
      } else if (progress < 0.70) {
        poseDamp = dampActive;
        const rawU = (progress - 0.25) / 0.45;
        // Torso leads arm swing by ~15% phase for genuine flowing sword-whip momentum!
        const torsoU = easeInOutCubic(clamp((rawU + 0.15) / 1.15, 0, 1));
        const armU = easeInOutCubic(clamp((rawU - 0.03) / 0.97, 0, 1));
        const wristU = easeInOutCubic(clamp((rawU - 0.08) / 0.92, 0, 1));
        const sweepPeak = Math.sin(armU * Math.PI);

        tPitch = baseHunch + lerp(reverseDraw ? 0.32 : 0.18, reverseDraw ? 0.36 : 0.26, torsoU);
        tYaw = -pelvisYaw * 0.40 + lerp(coilTorsoYaw, endTorsoYaw, torsoU);
        tRoll = lerp(-dir * (reverseDraw ? 0.20 : 0.14), dir * (reverseDraw ? 0.18 : 0.14), torsoU);
        hYaw = lerp(dir * 0.54, -dir * 0.48, torsoU);

        // Sweeping level horizontal / diagonal-rising blade arc extending cleanly to full odachi reach.
        rsX = lerp(reverseDraw ? -0.86 : dir > 0 ? -1.36 : -1.16, -1.02, armU) - sweepPeak * 0.16;
        rsY = lerp(coilRsY, endRsY, armU);
        rsZ = lerp(coilRsZ, endRsZ, armU);
        reX = lerp(reverseDraw ? -0.82 : -0.58, -0.14, armU);
        rhX = lerp(reverseDraw ? 0.28 : 0.44, 0.92, smoothstep(0.0, 0.55, wristU));
        rhY = lerp(coilRhY, endRhY, wristU);
        rhZ = lerp(coilRhZ, endRhZ, wristU);

        lsX = lerp(dir > 0 ? -0.62 : 0.46, dir > 0 ? 0.58 : -0.54, torsoU);
        lsY = lerp(-dir * 0.34, dir * 0.34, torsoU);
        lsZ = 0.36 + sweepPeak * 0.12;
        leX = lerp(-0.78, -0.26, torsoU);

        cloakExtraPitch = 0.48 * sweepPeak;
        cloakExtraYaw = lerp(-dir * 0.42, dir * 0.66, torsoU);
        targetTailFlare = 0.72 + 0.48 * sweepPeak;
      } else {
        poseDamp = dampSoft;
        const u = easeInOutCubic((progress - 0.70) / 0.30);
        tPitch = baseHunch + lerp(reverseDraw ? 0.36 : 0.26, 0.08, u);
        tYaw = -pelvisYaw * 0.40 + lerp(endTorsoYaw, 0, u);
        tRoll = lerp(dir * 0.14, 0, u);
        hYaw = lerp(-dir * 0.48, 0, u);

        rsX = lerp(-1.02, -0.20, u);
        rsY = lerp(endRsY, -0.14, u);
        rsZ = lerp(endRsZ, -0.18, u);
        reX = lerp(-0.14, -0.36, u);
        rhX = lerp(0.92, 0.16, u);
        rhY = lerp(endRhY, -0.22, u);
        rhZ = lerp(endRhZ, 0.18, u);

        lsX = lerp(dir > 0 ? 0.58 : -0.54, 0.08, u);
        lsY = lerp(dir * 0.34, 0, u);
        lsZ = lerp(0.36, 0.14, u);
        leX = lerp(-0.26, -0.24, u);
        cloakExtraYaw = lerp(dir * 0.56, 0, u);
        targetTailFlare = lerp(0.55, 0, u);
      }
    } else if (state === 'slash') {
      // Universal fluid 3-phase articulated sword swing for all melee enemies, bosses & player:
      // - Smooth easeInOutCubic S-curve arcs with ~15% torso-lead rotation during active sweep.
      // - Alternates swingDir (+1 forehand / -1 backhand) and chains straight from previous follow-through!
      //   0.00..0.23 Windup (silky damped coil)
      //   0.23..0.54 Active arc (crisp rate ~22 sweep)
      //   0.54..1.00 Follow-through recovery (silky rate ~10.5 settle)
      const dir = params.swingDir ?? 1;
      const chained = params.isChainedSwing === true;
      const coilTorsoYaw = -dir * 0.88;
      const endTorsoYaw = dir * 0.96;
      const coilRsY = -dir * 0.94;
      const endRsY = dir * 1.12;
      const coilRsZ = dir > 0 ? -0.96 : 0.34;
      const endRsZ = dir > 0 ? 0.26 : -0.90;
      const coilRhY = -dir * 0.58;
      const endRhY = dir * 0.62;
      const coilRhZ = -dir * 0.46;
      const endRhZ = dir * 0.36;

      if (progress < 0.23) {
        poseDamp = dampMed;
        const u = easeInOutCubic(progress / 0.23);
        const startTorsoYaw = chained ? -dir * 0.92 : 0;
        const startTorsoPitch = baseHunch + (chained ? 0.26 : 0.10);
        const startRsX = chained ? -1.00 : -0.22;
        const startRsY = chained ? -dir * 1.04 : -0.14;
        const startRsZ = chained ? coilRsZ * 0.85 : -0.18;
        const startReX = chained ? -0.20 : -0.36;
        const startRhX = chained ? 0.78 : 0.16;
        const startRhY = chained ? -dir * 0.56 : -0.22;
        const startRhZ = chained ? -dir * 0.34 : 0.18;

        tPitch = lerp(startTorsoPitch, baseHunch + 0.18, u);
        tYaw = -pelvisYaw * 0.45 + lerp(startTorsoYaw, coilTorsoYaw, u);
        tRoll = lerp(chained ? -dir * 0.12 : 0, -dir * 0.14, u);
        hYaw = lerp(chained ? dir * 0.46 : 0, dir * 0.52, u);

        rsX = lerp(startRsX, dir > 0 ? -1.42 : -1.22, u);
        rsY = lerp(startRsY, coilRsY, u);
        rsZ = lerp(startRsZ, coilRsZ, u);
        reX = lerp(startReX, -0.64, u);
        rhX = lerp(startRhX, -0.24, u);
        rhY = lerp(startRhY, coilRhY, u);
        rhZ = lerp(startRhZ, coilRhZ, u);

        lsX = lerp(chained ? 0.46 : 0.08, dir > 0 ? -0.58 : 0.48, u);
        lsY = lerp(0, -dir * 0.30, u);
        lsZ = lerp(0.14, 0.42, u);
        leX = lerp(-0.24, -0.74, u);
        cloakExtraYaw = -dir * 0.38 * u;
        targetTailFlare = 0.45 * u;
      } else if (progress < 0.54) {
        poseDamp = dampActive;
        const rawU = (progress - 0.23) / 0.31;
        // Subtle torso-lead rotation (~15% ahead of swinging arm and wrist).
        const torsoU = easeInOutCubic(clamp((rawU + 0.15) / 1.15, 0, 1));
        const armU = easeInOutCubic(clamp((rawU - 0.03) / 0.97, 0, 1));
        const wristU = easeInOutCubic(clamp((rawU - 0.07) / 0.93, 0, 1));
        const sweepPeak = Math.sin(armU * Math.PI);

        tPitch = baseHunch + lerp(0.18, 0.30, torsoU);
        tYaw = -pelvisYaw * 0.45 + lerp(coilTorsoYaw, endTorsoYaw, torsoU);
        tRoll = lerp(-dir * 0.14, dir * 0.14, torsoU);
        hYaw = lerp(dir * 0.52, -dir * 0.50, torsoU);

        // Sweep cleanly in the horizontal XZ plane with wrist extension at zenith.
        rsX = lerp(dir > 0 ? -1.42 : -1.22, -0.98, armU) - sweepPeak * 0.12;
        rsY = lerp(coilRsY, endRsY, armU);
        rsZ = lerp(coilRsZ, endRsZ, armU);
        reX = lerp(-0.64, -0.14, armU);
        rhX = lerp(0.32, 0.88, smoothstep(0.0, 0.55, wristU));
        rhY = lerp(coilRhY, endRhY, wristU);
        rhZ = lerp(coilRhZ, endRhZ, wristU);

        lsX = lerp(dir > 0 ? -0.58 : 0.48, dir > 0 ? 0.64 : -0.54, torsoU);
        lsY = lerp(-dir * 0.30, dir * 0.32, torsoU);
        lsZ = lerp(0.42, 0.34, torsoU);
        leX = lerp(-0.74, -0.28, torsoU);
        if (isDualWield && dir < 0) {
          // Alternating left-hand sickle sweep: snap left arm across the horizontal strike plane!
          lsX = lerp(-1.32, -0.96, armU) - sweepPeak * 0.14;
          lsY = lerp(0.92, -1.08, armU);
          lsZ = lerp(0.86, -0.22, armU);
          leX = lerp(-0.56, -0.14, armU);
        } else if (isHoldingTorch) {
          // Keep the lit off-hand torch steady and clear of the sweeping right-hand blade.
          lsX = -0.64;
          lsY = -0.22;
          lsZ = 0.38;
          leX = -0.52;
        }
        cloakExtraPitch = 0.36 * sweepPeak;
        cloakExtraYaw = lerp(-dir * 0.38, dir * 0.58, torsoU);
        targetTailFlare = 0.85 * sweepPeak;
      } else {
        poseDamp = dampSoft;
        const u = easeInOutCubic((progress - 0.54) / 0.46);
        tPitch = baseHunch + lerp(0.30, 0.10, u);
        tYaw = -pelvisYaw * 0.45 + lerp(endTorsoYaw, 0.0, u);
        tRoll = lerp(dir * 0.14, 0.0, u);
        hYaw = lerp(-dir * 0.50, 0.0, u);

        rsX = lerp(-0.98, -0.20, u);
        rsY = lerp(endRsY, -0.14, u);
        rsZ = lerp(endRsZ, -0.18, u);
        reX = lerp(-0.14, -0.36, u);
        rhX = lerp(0.88, 0.16, u);
        rhY = lerp(endRhY, -0.22, u);
        rhZ = lerp(endRhZ, 0.18, u);

        lsX = lerp(dir > 0 ? 0.64 : -0.54, 0.08, u);
        lsY = lerp(dir * 0.32, 0, u);
        lsZ = lerp(0.34, 0.14, u);
        leX = lerp(-0.28, -0.24, u);
        cloakExtraYaw = lerp(dir * 0.52, 0.0, u);
      }
    } else if (state === 'thrust') {
      // Fluid piercing spear/blade thrust with S-curve easing, torso-lead torque, and alternating multi-hit cadence.
      const dir = params.swingDir ?? 1;
      const chained = params.isChainedSwing === true;
      const crossBias = dir > 0 ? 0 : 0.24;
      if (progress < 0.30) {
        poseDamp = dampMed;
        const u = easeInOutCubic(progress / 0.30);
        tPitch = baseHunch + lerp(chained ? 0.34 : 0.08, 0.24, u);
        tYaw = -pelvisYaw * 0.45 + lerp(chained ? dir * 0.36 : 0, -dir * 0.74, u);
        tRoll = lerp(chained ? dir * 0.08 : 0, -dir * 0.10, u);
        hYaw = lerp(chained ? -dir * 0.24 : 0, dir * 0.48, u);
        // Pull spear/blade clearly back & out from the torso during coiled anticipation.
        rsX = lerp(chained ? -0.92 : -0.20, 0.78, u);
        rsY = lerp(chained ? 0.10 : -0.14, -0.48 + crossBias, u);
        rsZ = lerp(chained ? -0.08 : -0.18, -0.46 + crossBias * 0.5, u);
        reX = lerp(chained ? -0.16 : -0.36, -1.36, u);
        rhX = lerp(chained ? 0.72 : 0.16, 0.42, u);
        rhY = lerp(0, 0.08 * dir, u);
        rhZ = lerp(0.10, 0.06 * dir, u);
        lsX = lerp(chained ? 0.48 : 0.08, -1.04, u);
        lsZ = lerp(0.14, 0.24, u);
        leX = lerp(-0.24, -0.22, u);
        cloakExtraYaw = -dir * 0.32 * u;
      } else if (progress < 0.68) {
        poseDamp = dampActive;
        const rawU = (progress - 0.30) / 0.38;
        const torsoU = easeInOutCubic(clamp((rawU + 0.15) / 1.15, 0, 1));
        const armU = easeInOutCubic(clamp((rawU - 0.03) / 0.97, 0, 1));
        tPitch = baseHunch + lerp(0.24, 0.42, torsoU);
        tYaw = -pelvisYaw * 0.45 + lerp(-dir * 0.74, dir * 0.50, torsoU);
        tRoll = lerp(-dir * 0.10, dir * 0.10, torsoU);
        hYaw = lerp(dir * 0.48, -dir * 0.34, torsoU);
        rsX = lerp(0.78, -1.16, armU);
        rsY = lerp(-0.48 + crossBias, 0.16 - crossBias * 0.5, armU);
        rsZ = lerp(-0.46 + crossBias * 0.5, -0.06, armU);
        reX = lerp(-1.36, -0.06, armU);
        rhX = lerp(0.42, 0.82, armU);
        rhY = lerp(0.08 * dir, 0.0, armU);
        rhZ = lerp(0.06 * dir, 0.0, armU);
        lsX = lerp(-1.04, 0.66, torsoU);
        lsZ = lerp(0.24, 0.36, torsoU);
        leX = lerp(-0.22, -0.35, torsoU);
        cloakExtraPitch = 0.58 * Math.sin(armU * Math.PI);
        cloakExtraYaw = lerp(-dir * 0.32, dir * 0.38, torsoU);
        targetTailFlare = 0.75 * Math.sin(armU * Math.PI);
      } else {
        poseDamp = dampSoft;
        const u = easeInOutCubic((progress - 0.68) / 0.32);
        tPitch = baseHunch + lerp(0.42, 0.08, u);
        tYaw = -pelvisYaw * 0.45 + lerp(dir * 0.50, 0.0, u);
        tRoll = lerp(dir * 0.10, 0.0, u);
        hYaw = lerp(-dir * 0.34, 0.0, u);
        rsX = lerp(-1.16, -0.20, u);
        rsY = lerp(0.16 - crossBias * 0.5, -0.14, u);
        rsZ = lerp(-0.06, -0.18, u);
        reX = lerp(-0.06, -0.36, u);
        rhX = lerp(0.82, 0.16, u);
        rhY = lerp(0.0, -0.22, u);
        rhZ = lerp(0.0, 0.18, u);
        lsX = lerp(0.66, 0.08, u);
        lsZ = lerp(0.36, 0.14, u);
        leX = lerp(-0.35, -0.24, u);
      }
    } else if (state === 'slam') {
      // Heavy overhead weapon slam with smooth S-curve hoist (0..0.38), torso-lead crush (0.38..0.70), and soft recovery.
      if (progress < 0.38) {
        poseDamp = dampSoft;
        const u = easeInOutCubic(progress / 0.38);
        tPitch = baseHunch + lerp(0.06, -0.30, u);
        hPitch = lerp(0, 0.22, u);
        rsX = lerp(-0.20, -2.76, u);
        rsY = lerp(-0.14, 0.10, u);
        rsZ = lerp(-0.18, -0.28, u);
        reX = lerp(-0.36, -0.42, u);
        rhX = lerp(0.16, -0.30, u);
        lsX = lerp(0.08, -2.38, u);
        lsZ = lerp(0.14, 0.30, u);
        leX = lerp(-0.24, -0.48, u);
        cloakExtraPitch = -0.14 * u;
      } else if (progress < 0.70) {
        poseDamp = dampActive;
        const rawU = (progress - 0.38) / 0.32;
        const torsoU = easeInOutCubic(clamp((rawU + 0.15) / 1.15, 0, 1));
        const armU = easeInOutCubic(clamp((rawU - 0.03) / 0.97, 0, 1));
        tPitch = baseHunch + lerp(-0.30, 0.60, torsoU);
        hPitch = lerp(0.22, -0.26, torsoU);
        rsX = lerp(-2.76, -0.38, armU);
        rsY = lerp(0.10, 0.10, armU);
        rsZ = lerp(-0.28, -0.06, armU);
        reX = lerp(-0.42, -0.14, armU);
        rhX = lerp(-0.30, 0.62, armU);
        lsX = lerp(-2.38, -0.42, armU);
        lsZ = lerp(0.30, 0.18, armU);
        leX = lerp(-0.48, -0.22, armU);
        cloakExtraPitch = 0.68 * Math.sin(armU * Math.PI);
      } else {
        poseDamp = dampSoft;
        const u = easeInOutCubic((progress - 0.70) / 0.30);
        tPitch = baseHunch + lerp(0.60, 0.08, u);
        hPitch = lerp(-0.26, 0, u);
        rsX = lerp(-0.38, -0.20, u);
        rsY = lerp(0.10, -0.14, u);
        rsZ = lerp(-0.06, -0.18, u);
        reX = lerp(-0.14, -0.36, u);
        rhX = lerp(0.62, 0.16, u);
        lsX = lerp(-0.42, 0.08, u);
        lsZ = lerp(0.18, 0.14, u);
        leX = lerp(-0.22, -0.24, u);
      }
    } else if (state === 'spiral_cast') {
      // Graceful spell/staff cast: smooth raise into aloft hold (0..0.32), rhythmic channel (0.32..0.78), soft lower (0.78..1.0).
      poseDamp = dampSoft;
      const raiseBlend =
        progress < 0.32
          ? easeInOutCubic(progress / 0.32)
          : progress > 0.78
            ? 1 - easeInOutCubic((progress - 0.78) / 0.22)
            : 1;
      const sway = Math.sin(this.elapsed * 5.2) * raiseBlend;
      const isStaffCaster = this.style.weaponStyle === 'amber_staff';
      tPitch = baseHunch + lerp(0.04, isStaffCaster ? -0.12 : -0.08, raiseBlend);
      tYaw = -pelvisYaw * 0.4 + sway * (isStaffCaster ? 0.22 : 0.40);
      tRoll = -sway * 0.08;
      hPitch = lerp(0, -0.12, raiseBlend);
      rsX = lerp(-0.18, isStaffCaster ? -1.86 : -1.32, raiseBlend);
      rsY = lerp(-0.14, (isStaffCaster ? 0.10 : 0.25) + sway * 0.20, raiseBlend);
      rsZ = lerp(-0.18, isStaffCaster ? -0.36 : -0.82, raiseBlend);
      reX = lerp(-0.36, isStaffCaster ? -0.18 : -0.28, raiseBlend);
      rhX = lerp(0.16, isStaffCaster ? 0.32 : -0.12, raiseBlend);
      rhZ = lerp(0.18, -0.20, raiseBlend);
      lsX = lerp(0.08, isStaffCaster ? -1.04 : -1.32, raiseBlend);
      lsY = lerp(0, -0.22 + sway * 0.20, raiseBlend);
      lsZ = lerp(0.14, isStaffCaster ? 0.44 : 0.82, raiseBlend);
      leX = lerp(-0.24, -0.34, raiseBlend);
      cloakExtraPitch = 0.44 * raiseBlend;
      cloakExtraYaw = -sway * 0.36;
      targetTailFlare = 0.62 * raiseBlend;
    } else if (state === 'ember_cast') {
      // Punchy 0.12s ranged Ember Lance cast snap: thrusts casting arm forward cleanly without locking legs.
      poseDamp = dampActive;
      const snap = Math.sin(clamp(progress, 0, 1) * Math.PI);
      tPitch = baseHunch + 0.16 * snap + 0.14 * rb;
      tYaw = -pelvisYaw * 0.45 - 0.28 * snap;
      tRoll = -0.06 * snap;
      hYaw = 0.24 * snap;

      lsX = lerp(isHoldingTorch ? -0.78 : -0.12, -1.52, snap);
      lsY = lerp(isHoldingTorch ? -0.14 : 0.0, 0.16, snap);
      lsZ = lerp(0.24, 0.08, snap);
      leX = lerp(-0.52, -0.06, snap);

      rsX = lerp(-0.22, 0.26, snap);
      rsY = lerp(-0.14, -0.34, snap);
      rsZ = lerp(-0.18, -0.32, snap);
      reX = lerp(-0.36, -0.46, snap);
      cloakExtraPitch = 0.24 * snap;
      cloakExtraYaw = -0.26 * snap;
    } else if (state === 'phase_shift') {
      // Dramatic 0.85s phase transition: gather inward (0..0.35), erupt arms wide (0.35..1.0).
      poseDamp = dampMed;
      if (progress < 0.35) {
        const u = easeInOutCubic(progress / 0.35);
        tPitch = baseHunch + lerp(0.08, 0.34, u);
        hPitch = 0.24 * u;
        rsX = lerp(-0.20, -1.05, u);
        rsY = lerp(-0.14, 0.65, u);
        rsZ = lerp(-0.18, 0.22, u);
        reX = lerp(-0.36, -1.15, u);
        lsX = lerp(0.08, -1.05, u);
        lsY = lerp(0, -0.65, u);
        lsZ = lerp(0.14, -0.22, u);
        leX = lerp(-0.24, -1.15, u);
      } else {
        poseDamp = dampActive;
        const u = easeInOutCubic((progress - 0.35) / 0.65);
        tPitch = baseHunch + lerp(0.34, -0.28, u);
        hPitch = lerp(0.24, -0.32, u);
        rsX = lerp(-1.05, -1.65, u);
        rsY = lerp(0.65, -0.45, u);
        rsZ = lerp(0.22, -1.05, u);
        reX = lerp(-1.15, -0.12, u);
        lsX = lerp(-1.05, -1.65, u);
        lsY = lerp(-0.65, 0.45, u);
        lsZ = lerp(-0.22, 1.05, u);
        leX = lerp(-1.15, -0.12, u);
        cloakExtraPitch = 0.78 * Math.sin(u * Math.PI);
        targetTailFlare = 0.9 * Math.sin(u * Math.PI);
      }
    } else if (state === 'parry') {
      // Shoulders squared, weapon snapped diagonally across chest guard.
      poseDamp = dampActive;
      const brace = Math.sin(clamp(progress, 0, 1) * Math.PI);
      tPitch = 0.12 + brace * 0.06;
      tYaw = -pelvisYaw + 0.18;
      tRoll = -0.05;
      hPitch = -0.08;
      hYaw = -0.14;

      rsX = -1.08;
      rsY = 0.56;
      rsZ = 0.12;
      reX = -0.92;
      rhX = -0.25;
      rhY = 0.48;
      rhZ = 0.92; // Diagonal chest guard angle

      lsX = -0.88;
      lsY = -0.42;
      lsZ = -0.08;
      leX = -0.96;
      cloakExtraPitch = 0.14 * brace;
    } else if (state === 'stagger') {
      // Recoil lean backward with arms splayed wide (silky damping prevents harsh entry/exit snaps).
      poseDamp = dampMed;
      const recoil = Math.sin(clamp(progress, 0, 1) * Math.PI);
      tPitch = -0.34 * recoil;
      tYaw = -pelvisYaw;
      tRoll = 0.08 * recoil;
      hPitch = -0.24 * recoil;

      lsX = -0.45 * recoil;
      lsZ = 0.85 * recoil;
      leX = -0.18;
      rsX = -0.42 * recoil;
      rsY = -0.25 * recoil;
      rsZ = -0.88 * recoil;
      reX = -0.18;
      cloakExtraPitch = -0.12 * recoil;
    } else if (state === 'punish_recover') {
      // Unmistakable Souls-style punish opening: visibly pitched forward torso,
      // heavy breathing heave, and weapon tip dropped clearly low toward the ground.
      poseDamp = dampSoft;
      const hold =
        progress < 0.80
          ? easeInOutCubic(clamp(progress / 0.16, 0, 1))
          : 1 - easeInOutCubic((progress - 0.80) / 0.20);
      const heave = Math.sin(this.elapsed * 3.6) * 0.036 * hold;
      tPitch = baseHunch + 0.44 * hold + heave;
      tYaw = -pelvisYaw * 0.4;
      tRoll = 0.06 * hold;
      hPitch = 0.28 * hold;
      hYaw = 0;

      rsX = lerp(-0.18, 0.18, hold);
      rsY = lerp(-0.14, 0.12, hold);
      rsZ = lerp(-0.18, -0.36, hold);
      reX = lerp(-0.36, -0.06, hold);
      // Net X pitch ~+1.40 rad -> blade tip visibly hangs/points down near the earth.
      rhX = lerp(0.16, 0.86, hold);
      rhY = lerp(-0.22, -0.06, hold);
      rhZ = lerp(0.18, 0.30, hold);

      lsX = lerp(0.08, 0.30, hold);
      lsY = 0;
      lsZ = lerp(0.14, 0.28, hold);
      leX = lerp(-0.24, -0.10, hold);
      cloakExtraPitch = -0.10 * hold;
    }

    // Smooth scalar damping into joints.
    this.torsoPitch += (tPitch - this.torsoPitch) * poseDamp;
    this.torsoYaw += (tYaw - this.torsoYaw) * poseDamp;
    this.torsoRoll += (tRoll - this.torsoRoll) * poseDamp;
    this.headPitch += (hPitch - this.headPitch) * poseDamp;
    this.headYaw += (hYaw - this.headYaw) * poseDamp;

    this.lShoulderX += (lsX - this.lShoulderX) * poseDamp;
    this.lShoulderY += (lsY - this.lShoulderY) * poseDamp;
    this.lShoulderZ += (lsZ - this.lShoulderZ) * poseDamp;
    this.lElbowX += (leX - this.lElbowX) * poseDamp;

    this.rShoulderX += (rsX - this.rShoulderX) * poseDamp;
    this.rShoulderY += (rsY - this.rShoulderY) * poseDamp;
    this.rShoulderZ += (rsZ - this.rShoulderZ) * poseDamp;
    this.rElbowX += (reX - this.rElbowX) * poseDamp;
    this.rHandX += (rhX - this.rHandX) * poseDamp;
    this.rHandY += (rhY - this.rHandY) * poseDamp;
    this.rHandZ += (rhZ - this.rHandZ) * poseDamp;

    // Layer subtle non-interrupting 0.09s melee hit flinch twist onto torso & head
    // (gives crisp tactile confirmation even when bosses have hyper-armor).
    const flinchMag = Math.abs(hitFlinch);
    j.torso.rotation.set(
      this.torsoPitch - flinchMag * 0.15,
      this.torsoYaw + hitFlinch * 0.26,
      this.torsoRoll + hitFlinch * 0.12,
    );
    j.head.rotation.set(
      this.headPitch - flinchMag * 0.10,
      this.headYaw - hitFlinch * 0.16,
      0,
    );

    j.leftShoulder.rotation.set(this.lShoulderX, this.lShoulderY, this.lShoulderZ);
    j.leftElbow.rotation.x = this.lElbowX;

    j.rightShoulder.rotation.set(this.rShoulderX, this.rShoulderY, this.rShoulderZ);
    j.rightElbow.rotation.x = this.rElbowX;
    j.rightHandSocket.rotation.set(this.rHandX, this.rHandY, this.rHandZ);

    // Subtle levitation bob on Pale Sovereign's hovering fractured greatsword tip (zero allocs).
    if (this.visualHooks.floatingTipGroup) {
      const baseY = this.visualHooks.floatingTipBaseY ?? 1.90;
      const bob = Math.sin(this.elapsed * 4.2) * 0.035;
      const tilt = Math.cos(this.elapsed * 3.1) * 0.05;
      this.visualHooks.floatingTipGroup.position.y = baseY + bob;
      this.visualHooks.floatingTipGroup.rotation.z = tilt;
    }

    // Subtle luminous pulse on The Ronin's Phase 2 crimson blade-aura sheath (zero allocs, clamped <= 1.05 luma).
    if (this.visualHooks.odachiAuraMesh && this.visualHooks.odachiAuraMesh.visible) {
      const auraPulse = 0.78 + 0.22 * Math.sin(this.elapsed * 14.0);
      const auraMat = this.visualHooks.odachiAuraMesh.material as THREE.MeshBasicMaterial;
      auraMat.opacity = 0.34 + 0.18 * auraPulse;
    }

    // ------------------------------------------------------------------
    // 3. 3-SEGMENT DAMPED CLOAK / SCARF / HAORI / BANNER PHYSICS
    // ------------------------------------------------------------------
    const expressiveBack =
      this.style.backAccessory === 'traveler_scarf' ||
      this.style.backAccessory === 'split_haori' ||
      this.style.backAccessory === 'banner_cape';
    const liftMult = expressiveBack ? 1.28 : 1.0;
    const turnMult = expressiveBack ? 1.38 : 1.0;

    const windWave =
      Math.sin(this.elapsed * 2.4) * 0.05 * liftMult +
      Math.sin(this.elapsed * 4.1 + 1.2) * 0.025 * liftMult;
    const speedLift = clamp(speedRatio * 0.42 * liftMult, 0, expressiveBack ? 0.78 : 0.56);
    const flutter =
      Math.sin(this.elapsed * (6.2 + speedRatio * 8.0)) *
      (expressiveBack ? 0.075 : 0.055) *
      clamp(speedRatio, 0, 1.6);

    // Upper panel responds fastest; mid and lower panels cascade with softer damping for fluid lag.
    const targetPitch0 = clamp(0.08 + speedLift + cloakExtraPitch + windWave, -0.05, 1.28);
    const targetPitch1 = clamp(
      0.04 + speedLift * 0.46 + cloakExtraPitch * 0.60 + flutter + windWave * 1.2,
      -0.18,
      0.88,
    );
    const targetPitch2 = clamp(
      0.02 + speedLift * 0.34 + cloakExtraPitch * 0.44 - flutter * 0.85 + windWave * 1.4,
      -0.22,
      0.74,
    );

    const turnTrail = clamp(-turnRate * 0.065 * turnMult, -0.68, 0.68);
    const windYaw = Math.cos(this.elapsed * 1.85) * 0.038 * liftMult;
    const targetYaw0 = clamp(turnTrail * 0.60 + cloakExtraYaw * 0.58 + windYaw, -0.66, 0.66);
    const targetYaw1 = clamp(turnTrail * 0.82 + cloakExtraYaw * 0.48 + windYaw * 1.3, -0.72, 0.72);
    const targetYaw2 = clamp(turnTrail * 0.98 + cloakExtraYaw * 0.38 + windYaw * 1.5, -0.78, 0.78);

    const k0 = 1 - Math.exp(-14.0 * dt);
    const k1 = 1 - Math.exp(-8.8 * dt);
    const k2 = 1 - Math.exp(-6.0 * dt);

    this.cloakPitch0 += (targetPitch0 - this.cloakPitch0) * k0;
    this.cloakPitch1 += (targetPitch1 - this.cloakPitch1) * k1;
    this.cloakPitch2 += (targetPitch2 - this.cloakPitch2) * k2;

    this.cloakYaw0 += (targetYaw0 - this.cloakYaw0) * k0;
    this.cloakYaw1 += (targetYaw1 - this.cloakYaw1) * k1;
    this.cloakYaw2 += (targetYaw2 - this.cloakYaw2) * k2;

    j.cloakUpper.rotation.set(this.cloakPitch0, this.cloakYaw0, -this.cloakYaw0 * 0.36);
    j.cloakMid.rotation.set(this.cloakPitch1, this.cloakYaw1 * 0.48, -this.cloakYaw1 * 0.46);
    j.cloakLower.rotation.set(this.cloakPitch2, this.cloakYaw2 * 0.38, -this.cloakYaw2 * 0.52);

    // Dynamic outward split-whip on Ronin's split haori coat tails during iaijutsu dashes & slashes.
    if (this.visualHooks.splitTailLeft && this.visualHooks.splitTailRight) {
      const flareGoal = clamp(targetTailFlare + speedRatio * 0.35 + Math.abs(turnRate) * 0.06, 0, 1.2);
      this.splitTailFlare += (flareGoal - this.splitTailFlare) * k1;
      const spread = 0.08 + this.splitTailFlare * 0.34;
      const whip = Math.sin(this.elapsed * 12.0) * 0.06 * this.splitTailFlare;
      this.visualHooks.splitTailLeft.rotation.z = -(spread + whip);
      this.visualHooks.splitTailRight.rotation.z = spread - whip;
    }
  }

  /**
   * Dispose ONLY this rig instance's materials (never the shared cached GPU geometries).
   */
  public dispose(): void {
    untrackV2Materials(this.root);
    for (let i = 0; i < this.ownedMaterials.length; i++) {
      this.ownedMaterials[i].dispose();
    }
  }
}

/**
 * Construct a hierarchical articulated humanoid rig backed by the shared geometry cache,
 * two high-contrast V2.2 ASCII-readable materials, modular silhouette attachments, and a
 * 3-segment trailing cloak chain.
 */
export function createArticulatedRig(
  configInput: Partial<RigStyleConfig> = PLAYER_TRAVELER_RIG_STYLE,
): ArticulatedRig {
  const style: RigStyleConfig = { ...BASE_RIG_DEFAULTS, ...configInput };
  const g = getSharedRigGeometries();
  const { clothMat, armorMat, lanternMat } = createRigMaterials(style);
  const visualHooks: RigVisualHooks = {};

  const ownedMaterials: THREE.Material[] = [clothMat, armorMat];
  if (lanternMat) ownedMaterials.push(lanternMat);

  const root = new THREE.Group();
  root.name = 'articulated_rig';
  root.scale.setScalar(style.heightScale);

  const addMesh = (
    parent: THREE.Object3D,
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    px = 0,
    py = 0,
    pz = 0,
    rx = 0,
    ry = 0,
    rz = 0,
    sx = 1,
    sy = 1,
    sz = 1,
    isEmissive = false,
  ): THREE.Mesh => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(px, py, pz);
    m.rotation.set(rx, ry, rz);
    m.scale.set(sx, sy, sz);
    m.castShadow = true;
    m.receiveShadow = true;
    m.userData.sharedGeometry = true;
    if (isEmissive) m.userData.isEmissive = true;
    parent.add(m);
    return m;
  };

  // --- Pelvis (y = 0.88) ---
  const pelvisBaseY = 0.88;
  const waistW = style.waistWidth ?? style.torsoWidth;
  const pelvis = new THREE.Group();
  pelvis.name = 'pelvis';
  pelvis.position.set(0, pelvisBaseY, 0);
  const accentMat =
    style.accentColor !== undefined
      ? new THREE.MeshPhongMaterial({
          color: style.accentColor,
          specular: 0xffe8b8,
          shininess: 22,
          flatShading: false,
        })
      : null;
  if (accentMat) {
    applyV2SurfacePatch(accentMat, {
      normalKind: 'armor',
      normalScale: 0.9,
      isCharacter: true,
    });
    applyCharacterSpecularShoulder(accentMat);
    ownedMaterials.push(accentMat);
  }
  addMesh(pelvis, g.pelvis, clothMat, 0, 0, 0, 0, 0, 0, waistW, 1, 1);
  addMesh(pelvis, g.belt, accentMat ?? armorMat, 0, 0, 0, 0, 0, 0, waistW, 1, 1);
  addMesh(pelvis, g.beltBuckle, armorMat);
  // Layered dark tunic skirts hanging below the belt.
  addMesh(pelvis, g.tunicSkirtFront, clothMat, 0, 0.06, 0.14, -0.08, 0, 0, waistW, 1, 1);
  addMesh(pelvis, g.tunicSkirtBack, clothMat, 0, 0.06, -0.14, 0.10, 0, 0, waistW, 1, 1);

  if (style.hasHipLantern && lanternMat) {
    const lantern = new THREE.Group();
    lantern.position.set(-0.22 * waistW, -0.02, 0.12);
    addMesh(lantern, g.lanternCap, armorMat, 0, 0.058, 0);
    addMesh(lantern, g.lanternCap, armorMat, 0, -0.058, 0);
    addMesh(lantern, g.lanternCore, lanternMat, 0, 0, 0, 0, 0, 0, 1, 1, 1, true);
    pelvis.add(lantern);
  }
  root.add(pelvis);

  // --- Torso (child of pelvis) ---
  const torso = new THREE.Group();
  torso.name = 'torso';
  torso.position.set(0, 0.13, 0);
  addMesh(torso, g.torso, clothMat, 0, 0, 0, 0, 0, 0, style.torsoWidth, 1, 1);
  // Silver-steel chest trim + gorget collar so torso twist reads unmistakably at 2x ASCII.
  addMesh(torso, g.chestPlate, armorMat, 0, 0, 0, 0, 0, 0, style.torsoWidth * 0.94, 1, 1);
  addMesh(torso, g.gorgetCollar, armorMat, 0, 0, 0, 0, 0, 0, style.torsoWidth, 1, 1);

  // Modular torso/shoulder silhouette overlays attached to torso.
  const shoulderStyle = style.shoulderStyle ?? 'standard';
  if (shoulderStyle === 'layered_collar') {
    // Ronin crossed kimono/haori lapels with crimson-ivory accent contrast.
    addMesh(torso, g.haoriCollarPanel, accentMat ?? armorMat, -0.09, 0.02, 0.01, 0, 0, -0.28);
    addMesh(torso, g.haoriCollarPanel, armorMat, 0.09, 0.02, 0.02, 0, 0, 0.28);
  } else if (shoulderStyle === 'ragged_shawl') {
    // Blind Gardener gaunt draped shawl over upper back & collarbone.
    addMesh(torso, g.raggedShawlDrape, clothMat, 0, 0.44, 0.0, 0.18, 0, 0, 1.05, 1, 1);
    addMesh(torso, g.raggedShawlDrape, armorMat, 0, 0.42, -0.04, 0.28, 0, 0, 0.92, 0.45, 0.85);
  } else if (shoulderStyle === 'royal_mantle') {
    // Pale Sovereign wide tattered royal mantle across the shoulders with bold ivory/gold clasps.
    addMesh(torso, g.royalMantleDrape, clothMat, 0, 0.02, 0, 0, 0, 0, style.torsoWidth * 1.04, 1.15, 1.08);
    const claspMat = new THREE.MeshStandardMaterial({
      color: style.armorColor,
      emissive: style.bladeCoreColor ?? 0xffc947,
      emissiveIntensity: 0.42,
      roughness: 0.28,
      metalness: 0.48,
      flatShading: true,
    });
    ownedMaterials.push(claspMat);
    addMesh(torso, g.royalShoulderClasp, claspMat, -style.shoulderWidth * 0.88, 0.44, 0.11, 0, 0, 0.25, 1.2, 1.0, 0.9);
    addMesh(torso, g.royalShoulderClasp, claspMat, style.shoulderWidth * 0.88, 0.44, 0.11, 0, 0, -0.25, 1.2, 1.0, 0.9);
  }
  pelvis.add(torso);

  // --- Neck & Head (child of torso) ---
  const neck = new THREE.Group();
  neck.name = 'neck';
  neck.position.set(0, 0.45, 0);
  addMesh(neck, g.neck, clothMat);
  torso.add(neck);

  const head = new THREE.Group();
  head.name = 'head';
  head.position.set(0, 0.06, 0);
  addMesh(head, g.headCore, clothMat);

  const headAcc = style.headAccessory ?? 'none';
  if (headAcc === 'visor_rim') {
    // Player: dark hood cowl + pointed hood ridge + crisp bright hood/visor rim (#c8dcf0).
    const rimMat = new THREE.MeshStandardMaterial({
      color: PLAYER_VISOR_RIM_COLOR,
      emissive: PLAYER_VISOR_RIM_COLOR,
      emissiveIntensity: 0.34,
      roughness: 0.32,
      metalness: 0.35,
      flatShading: true,
    });
    ownedMaterials.push(rimMat);
    addMesh(head, g.hoodShell, clothMat, 0, 0, 0, 0, 0, 0, 1.06, 1.08, 1.10);
    addMesh(head, g.hoodPeak, clothMat, 0, 0, 0, -0.46, 0, 0);
    addMesh(head, g.visorBrow, rimMat);
    addMesh(head, g.visorRimArch, rimMat);
  } else if (headAcc === 'horned_greathelm') {
    // Hollow Sentinel: heavy iron greathelm + deep faceplate + sweeping curved horns.
    addMesh(head, g.helmDome, armorMat, 0, 0.01, 0, 0, 0, 0, 1.14, 1.16, 1.14);
    addMesh(head, g.greathelmVisor, clothMat, 0, 0, 0.01);
    addMesh(head, g.visorBrow, armorMat, 0, 0.02, 0.05, 0, 0, 0, 1.18, 1.1, 1.1);
    addMesh(head, g.greathelmHorn, armorMat, -0.17, 0.17, 0.04, 0.34, 0, 0.68, 1.15, 1.25, 1.15);
    addMesh(head, g.greathelmHorn, armorMat, 0.17, 0.17, 0.04, 0.34, 0, -0.68, 1.15, 1.25, 1.15);
  } else if (headAcc === 'blind_cowl') {
    // Blind Gardener: deep overhanging pointed cowl + high-contrast pale blindfold wrap.
    const linenMat = new THREE.MeshStandardMaterial({
      color: 0xdce4d4,
      emissive: 0x9ab094,
      emissiveIntensity: 0.22,
      roughness: 0.68,
      metalness: 0.05,
      flatShading: true,
    });
    ownedMaterials.push(linenMat);
    addMesh(head, g.hoodShell, clothMat, 0, 0.02, 0.01, 0.14, 0, 0, 1.10, 1.14, 1.16);
    addMesh(head, g.cowlDeepPeak, clothMat, 0, 0.02, -0.02, -0.58, 0, 0);
    addMesh(head, g.blindfoldBand, linenMat);
    addMesh(head, g.blindfoldTail, linenMat, -0.05, 0.12, -0.16, 0.32, 0, -0.14);
    addMesh(head, g.blindfoldTail, linenMat, 0.05, 0.12, -0.16, 0.28, 0, 0.16);
  } else if (headAcc === 'wide_kasa') {
    // The Ronin: iconic wide woven kasa hat with bright rim contrast + dark shadow underneath.
    const kasaShadowMat = new THREE.MeshPhongMaterial({
      color: 0x07090d,
      specular: 0x080a0e,
      shininess: 2,
      flatShading: false,
    });
    const kasaRimMat = new THREE.MeshStandardMaterial({
      color: 0xead8be,
      emissive: 0xd8c2a8,
      emissiveIntensity: 0.24,
      roughness: 0.52,
      metalness: 0.12,
      flatShading: true,
    });
    ownedMaterials.push(kasaShadowMat, kasaRimMat);
    addMesh(head, g.kasaWideCone, armorMat);
    addMesh(head, g.kasaRimRing, kasaRimMat);
    addMesh(head, g.kasaUnderShadow, kasaShadowMat);
    addMesh(head, g.visorBrow, kasaShadowMat, 0, -0.02, 0.0);
  } else if (headAcc === 'crested_helm') {
    // Spire Vanguard: tall noble crested silver knight helm + swept dorsal plume crest.
    addMesh(head, g.helmDome, armorMat, 0, 0.01, 0, 0, 0, 0, 1.06, 1.12, 1.06);
    addMesh(head, g.helmCheekGuard, armorMat);
    addMesh(head, g.visorBrow, clothMat, 0, -0.01, 0.05, 0, 0, 0, 0.92, 0.65, 1.05);
    addMesh(head, g.helmNobleCrest, armorMat, 0, 0.01, 0, 0, 0, 0, 1.0, 1.15, 1.15);
  } else if (headAcc === 'cracked_crown') {
    // Pale Sovereign: tall cracked crown of twisted dark-gilded branches & radiant gold spires.
    const crownGoldMat = new THREE.MeshStandardMaterial({
      color: 0xfff0c2,
      emissive: style.bladeCoreColor ?? 0xffc947,
      emissiveIntensity: 0.52,
      roughness: 0.26,
      metalness: 0.45,
      flatShading: true,
    });
    const branchMat = new THREE.MeshPhongMaterial({
      color: 0x302920,
      specular: 0xffe4a8,
      shininess: 18,
      flatShading: true,
    });
    ownedMaterials.push(crownGoldMat, branchMat);
    addMesh(head, g.helmDome, clothMat, 0, -0.01, 0, 0, 0, 0, 0.98, 1.02, 0.98);
    addMesh(head, g.crownBand, crownGoldMat, 0, 0.01, 0, 0, 0, 0, 1.06, 1.1, 1.06);
    // Tall central & left gold spires + jagged broken gap on front-right.
    addMesh(head, g.crownTallSpire, crownGoldMat, 0, 0.25, 0.17, 0.14, 0, 0, 1.05, 1.38, 1.05);
    addMesh(head, g.crownTallSpire, crownGoldMat, -0.15, 0.24, 0.09, 0.08, 0, 0.22, 0.95, 1.18, 0.95);
    addMesh(head, g.crownTallSpire, crownGoldMat, 0.15, 0.21, 0.08, 0.08, 0, -0.28, 0.85, 0.56, 0.85); // Cracked stub
    // Twisted outer branch tines framing the crown silhouette cleanly at 2x ASCII.
    addMesh(head, g.crownBranchTine, branchMat, -0.17, 0.22, -0.04, -0.12, 0, 0.44, 1.1, 1.25, 1.1);
    addMesh(head, g.crownBranchTine, branchMat, 0.17, 0.22, -0.05, -0.14, 0, -0.46, 1.1, 1.18, 1.1);
    addMesh(head, g.crownTallSpire, crownGoldMat, -0.11, 0.23, -0.14, -0.18, 0, 0.18, 0.9, 1.05, 0.9);
    addMesh(head, g.crownTallSpire, crownGoldMat, 0.11, 0.23, -0.14, -0.18, 0, -0.18, 0.9, 1.08, 0.9);
  } else if (style.headStyle === 'hood_visor') {
    // Hooded dark cowl + pointed hood ridge + gleaming silver brow/visor rim.
    addMesh(head, g.hoodShell, clothMat, 0, 0, 0, 0, 0, 0, 1.04, 1.06, 1.08);
    addMesh(head, g.hoodPeak, clothMat, 0, 0, 0, -0.44, 0, 0);
    addMesh(head, g.visorBrow, armorMat);
  } else if (style.headStyle === 'helm') {
    addMesh(head, g.helmDome, armorMat);
    addMesh(head, g.visorBrow, armorMat, 0, -0.01, 0.01);
    addMesh(head, g.helmCrest, armorMat);
  } else if (style.headStyle === 'kasa') {
    addMesh(head, g.kasaCone, armorMat);
    addMesh(head, g.visorBrow, clothMat, 0, -0.02, 0.0);
  } else if (style.headStyle === 'crown') {
    // Legacy crown fallback
    const crownMat = new THREE.MeshStandardMaterial({
      color: style.armorColor,
      emissive: style.armorColor,
      emissiveIntensity: 0.48,
      roughness: 0.28,
      metalness: 0.4,
      flatShading: true,
    });
    ownedMaterials.push(crownMat);
    addMesh(head, g.helmDome, clothMat, 0, -0.01, 0, 0, 0, 0, 0.96, 0.96, 0.96);
    addMesh(head, g.crownBand, crownMat);
    addMesh(head, g.crownSpire, crownMat, 0, 0.02, 0.16, 0.14, 0, 0, 1.0, 1.25, 1.0);
    addMesh(head, g.crownSpire, crownMat, -0.14, 0.0, 0.09, 0.08, 0, 0.18, 0.9, 1.05, 0.9);
    addMesh(head, g.crownSpire, crownMat, 0.14, -0.02, 0.09, 0.08, 0, -0.22, 0.85, 0.72, 0.85);
    addMesh(head, g.crownSpire, crownMat, -0.12, -0.01, -0.11, -0.12, 0, 0.15, 0.85, 0.92, 0.85);
    addMesh(head, g.crownSpire, crownMat, 0.12, -0.01, -0.11, -0.12, 0, -0.15, 0.85, 0.95, 0.85);
  } else {
    addMesh(head, g.hoodShell, clothMat);
    addMesh(head, g.hoodPeak, clothMat, 0, 0, 0, -0.4, 0, 0);
  }
  neck.add(head);

  // --- Arms: leftShoulder -> leftElbow -> leftHandSocket, rightShoulder -> rightElbow -> rightHandSocket ---
  const buildArmChain = (
    side: -1 | 1,
    pauldronScale: number,
  ): {
    shoulder: THREE.Group;
    elbow: THREE.Group;
    handSocket: THREE.Group;
  } => {
    const shoulder = new THREE.Group();
    shoulder.name = side < 0 ? 'leftShoulder' : 'rightShoulder';
    shoulder.position.set(side * style.shoulderWidth, 0.39, 0.01);
    addMesh(shoulder, g.upperArm, clothMat);

    if (shoulderStyle === 'jagged_slab' && side < 0) {
      // Hollow Sentinel: oversized asymmetrical jagged iron shoulder slab on left shield shoulder.
      addMesh(shoulder, g.jaggedSlabMain, armorMat, -0.06, 0.05, 0.0, 0.06, 0.12, 0.24, 1.25, 1.18, 1.15);
      addMesh(shoulder, g.jaggedSlabRidge, armorMat, -0.14, 0.08, -0.02, 0, 0, 0.42, 1.1, 1.2, 1.1);
      addMesh(shoulder, g.jaggedSlabRidge, clothMat, 0.02, 0.10, 0.04, 0, 0, 0.12, 0.9, 1.0, 0.9);
    } else if (pauldronScale > 0.05) {
      addMesh(
        shoulder,
        g.pauldronDome,
        armorMat,
        side * 0.03,
        0.02,
        0.0,
        0,
        0,
        -side * 0.24,
        pauldronScale,
        pauldronScale * 0.88,
        pauldronScale,
      );
      addMesh(
        shoulder,
        g.pauldronRim,
        armorMat,
        side * 0.04,
        0.0,
        0.0,
        0,
        0,
        -side * 0.24,
        pauldronScale,
        pauldronScale,
        pauldronScale,
      );

      if (shoulderStyle === 'traveler_mantle' && side < 0) {
        // Player: layered asymmetric dark-cloth + bright-trimmed shoulder mantle over left shoulder.
        addMesh(shoulder, g.travelerMantleCap, clothMat, -0.04, 0.06, -0.02, 0.12, 0.20, 0.32, 1.0, 1.0, 1.0);
        addMesh(shoulder, g.travelerMantleTrim, armorMat, -0.04, 0.06, -0.02, 0.12, 0.20, 0.32, 1.0, 1.0, 1.0);
      } else if (shoulderStyle === 'noble_plate') {
        // Spire Vanguard: upright winged silver knight shoulder flanges.
        addMesh(shoulder, g.noblePauldronWing, armorMat, side * 0.07, 0.06, -0.01, 0, 0, -side * 0.36);
      }
    }

    const elbow = new THREE.Group();
    elbow.name = side < 0 ? 'leftElbow' : 'rightElbow';
    elbow.position.set(0, -0.265, 0);
    addMesh(elbow, g.forearm, clothMat);
    addMesh(elbow, g.vambraceTrim, armorMat);
    shoulder.add(elbow);

    const handSocket = new THREE.Group();
    handSocket.name = side < 0 ? 'leftHandSocket' : 'rightHandSocket';
    handSocket.position.set(0, -0.245, 0.015);
    addMesh(handSocket, g.hand, armorMat);
    elbow.add(handSocket);

    torso.add(shoulder);
    return { shoulder, elbow, handSocket };
  };

  const leftArm = buildArmChain(-1, style.leftPauldronScale);
  const rightArm = buildArmChain(1, style.rightPauldronScale);

  // Weapon mount child inside rightHandSocket (rotated PI on X to match Weapon.ts's -PI/2 blade convention).
  const weaponMount = new THREE.Group();
  weaponMount.name = 'weaponMount';
  weaponMount.position.set(0.01, -0.02, 0.04);
  weaponMount.rotation.x = Math.PI;
  rightArm.handSocket.add(weaponMount);

  // Symmetric left-hand weapon mount inside leftHandSocket for dual-wielded off-hand blades.
  const leftWeaponMount = new THREE.Group();
  leftWeaponMount.name = 'leftWeaponMount';
  leftWeaponMount.position.set(-0.01, -0.02, 0.04);
  leftWeaponMount.rotation.x = Math.PI;
  leftArm.handSocket.add(leftWeaponMount);

  // Pre-allocated blade base/tip trail anchors riding directly with weaponMount.
  const bladeBaseAnchor = new THREE.Object3D();
  bladeBaseAnchor.position.set(0, 0, -0.44); // Base of blade in weaponMount space (points +Z in world)
  weaponMount.add(bladeBaseAnchor);

  const bladeTipAnchor = new THREE.Object3D();
  bladeTipAnchor.position.set(0, 0, -1.66); // Tip of odachi in weaponMount space
  weaponMount.add(bladeTipAnchor);

  const weaponStyle: RigWeaponStyle =
    style.weaponStyle ?? (style.attachOdachi ? 'odachi' : 'none');

  if (weaponStyle === 'odachi') {
    const odachi = createMoonlitOdachiModel(
      style.bladeColor ?? style.armorColor,
      style.clothColor,
      style.armorColor,
    );
    odachi.rotation.x = -Math.PI / 2;
    odachi.traverse((node) => {
      if (node instanceof THREE.Mesh) {
        const mats = Array.isArray(node.material) ? node.material : [node.material];
        for (const m of mats) ownedMaterials.push(m);
      }
    });
    weaponMount.add(odachi);
  } else if (weaponStyle === 'elongated_odachi') {
    // The Ronin: elongated gracefully curved crimson-amber odachi (#ff6b4a) with circular tsuba.
    // Blade & fuller pivot at the tsuba (y = 0.44) so Phase 2 cleanly extends blade length by 1.48x
    // and ignites a pre-allocated luminous crimson blade-aura sheath!
    const longOdachi = new THREE.Group();
    longOdachi.rotation.x = -Math.PI / 2;
    const bladeMat = createVibrantBladeMaterial(style.bladeColor ?? 0xff6b4a, 0.56);
    const auraMat = new THREE.MeshBasicMaterial({
      color: 0xff5c3d,
      transparent: true,
      opacity: 0.46,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    ownedMaterials.push(bladeMat, auraMat);
    addMesh(longOdachi, g.odachiPommel, armorMat);
    addMesh(longOdachi, g.odachiGrip, clothMat, 0, 0, 0, 0, 0, 0, 1, 1.15, 1);
    addMesh(longOdachi, g.odachiLongTsuba, armorMat);

    const bladeGroup = new THREE.Group();
    bladeGroup.name = 'ronin_odachi_blade_group';
    bladeGroup.position.set(0, 0.44, 0);
    const blade = addMesh(bladeGroup, g.odachiLongBlade, bladeMat, 0, -0.44, 0);
    blade.userData.isBlade = true;
    addMesh(bladeGroup, g.odachiLongFuller, clothMat, 0, -0.44, 0);

    // Pre-allocated Phase 2 crimson blade-aura sheath (hidden in Phase 1, toggled in setPhaseVisual).
    const auraMesh = new THREE.Mesh(g.odachiLongBlade, auraMat);
    auraMesh.name = 'ronin_odachi_aura';
    auraMesh.position.set(0.01, -0.44, 0);
    auraMesh.scale.set(1.58, 1.03, 1.95);
    auraMesh.castShadow = false;
    auraMesh.receiveShadow = false;
    auraMesh.userData.sharedGeometry = true;
    auraMesh.userData.isEmissive = true;
    auraMesh.userData.skipDepthPrepass = true;
    auraMesh.visible = false;
    bladeGroup.add(auraMesh);

    longOdachi.add(bladeGroup);
    visualHooks.odachiBladeGroup = bladeGroup;
    visualHooks.odachiAuraMesh = auraMesh;
    weaponMount.add(longOdachi);
  } else if (weaponStyle === 'cleaver') {
    const cleaver = new THREE.Group();
    cleaver.rotation.x = -Math.PI / 2;
    addMesh(cleaver, g.odachiGrip, clothMat);
    addMesh(cleaver, g.cleaverBlade, armorMat);
    addMesh(cleaver, g.cleaverSpine, clothMat);
    weaponMount.add(cleaver);
  } else if (weaponStyle === 'twin_sickles') {
    const rightSickle = new THREE.Group();
    rightSickle.rotation.x = -Math.PI / 2;
    addMesh(rightSickle, g.sickleHandle, clothMat);
    addMesh(rightSickle, g.sickleBlade, armorMat);
    weaponMount.add(rightSickle);

    const leftMount = new THREE.Group();
    leftMount.position.set(-0.01, -0.02, 0.04);
    leftMount.rotation.x = Math.PI;
    const leftSickle = new THREE.Group();
    leftSickle.rotation.set(-Math.PI / 2, Math.PI, 0);
    addMesh(leftSickle, g.sickleHandle, clothMat);
    addMesh(leftSickle, g.sickleBlade, armorMat);
    leftMount.add(leftSickle);
    leftArm.handSocket.add(leftMount);
  } else if (weaponStyle === 'amber_staff') {
    const staff = new THREE.Group();
    staff.rotation.x = -Math.PI * 0.42;
    const amberMat = new THREE.MeshStandardMaterial({
      color: 0xffb84d,
      emissive: 0xff9e2c,
      emissiveIntensity: 1.45,
      roughness: 0.25,
      flatShading: true,
    });
    ownedMaterials.push(amberMat);
    addMesh(staff, g.staffShaft, clothMat);
    addMesh(staff, g.staffCrown, armorMat);
    addMesh(staff, g.staffOrb, amberMat, 0, 0, 0, 0, 0, 0, 1, 1, 1, true);
    weaponMount.add(staff);
  } else if (weaponStyle === 'longspear') {
    const spear = new THREE.Group();
    spear.rotation.x = -Math.PI / 2;
    let headMat: THREE.Material = armorMat;
    if (style.bladeColor !== undefined) {
      headMat = createVibrantBladeMaterial(style.bladeColor, 0.56);
      ownedMaterials.push(headMat);
    }
    addMesh(spear, g.spearShaft, clothMat);
    addMesh(spear, g.spearCollar, armorMat);
    const spearHead = addMesh(spear, g.spearHead, headMat);
    spearHead.userData.isBlade = true;
    weaponMount.add(spear);
  } else if (weaponStyle === 'winged_longspear') {
    // The Spire Vanguard: tall morning-gold winged longspear (#ffd45c) that brightens in Phase 2.
    const spear = new THREE.Group();
    spear.rotation.x = -Math.PI / 2;
    const headMat = createVibrantBladeMaterial(style.bladeColor ?? 0xffd45c, 0.54);
    ownedMaterials.push(headMat);
    addMesh(spear, g.wingedSpearShaft, clothMat);
    addMesh(spear, g.spearCollar, armorMat, 0, 0.22, 0, 0, 0, 0, 1.2, 1.2, 1.2);
    const spearHead = addMesh(spear, g.wingedSpearHead, headMat);
    spearHead.userData.isBlade = true;
    const wingR = addMesh(spear, g.wingedSpearWing, headMat, 0.03, 1.94, 0, 0, 0, 0);
    wingR.userData.isBlade = true;
    const wingL = addMesh(spear, g.wingedSpearWing, headMat, -0.03, 1.94, 0, 0, Math.PI, 0);
    wingL.userData.isBlade = true;
    weaponMount.add(spear);
  } else if (weaponStyle === 'greatsword') {
    const gs = new THREE.Group();
    gs.rotation.x = -Math.PI / 2;
    let bladeMat: THREE.Material = armorMat;
    if (style.bladeColor !== undefined) {
      bladeMat = createVibrantBladeMaterial(style.bladeColor, 0.56);
      ownedMaterials.push(bladeMat);
    }
    addMesh(gs, g.odachiPommel, armorMat);
    addMesh(gs, g.odachiGrip, clothMat);
    addMesh(gs, g.greatswordGuard, armorMat);
    const blade = addMesh(gs, g.greatswordBlade, bladeMat);
    blade.userData.isBlade = true;
    addMesh(gs, g.greatswordFuller, clothMat);
    weaponMount.add(gs);
  } else if (weaponStyle === 'notched_greatsword') {
    // The Hollow Sentinel: wide deeply-notched glacial-blue greatsword (#66c2ff).
    const ngs = new THREE.Group();
    ngs.rotation.x = -Math.PI / 2;
    const bladeMat = createVibrantBladeMaterial(style.bladeColor ?? 0x66c2ff, 0.58);
    ownedMaterials.push(bladeMat);
    addMesh(ngs, g.odachiPommel, armorMat, 0, 0, 0, 0, 0, 0, 1.25, 1.25, 1.25);
    addMesh(ngs, g.odachiGrip, clothMat, 0, 0, 0, 0, 0, 0, 1.15, 1.05, 1.15);
    addMesh(ngs, g.notchedGreatswordGuard, armorMat);
    const blade = addMesh(ngs, g.notchedGreatswordBlade, bladeMat);
    blade.userData.isBlade = true;
    addMesh(ngs, g.notchedGreatswordFuller, clothMat);
    weaponMount.add(ngs);
  } else if (weaponStyle === 'broken_greatsword') {
    // The Pale Sovereign: radiant fractured greatsword (#fff2b2 / #ffc947) with hovering broken tip segment.
    const bgs = new THREE.Group();
    bgs.rotation.x = -Math.PI / 2;
    const bladeMat = createVibrantBladeMaterial(style.bladeColor ?? style.armorColor, 0.52);
    const coreMat = createVibrantBladeMaterial(style.bladeCoreColor ?? 0xffc947, 0.64);
    ownedMaterials.push(bladeMat, coreMat);
    addMesh(bgs, g.odachiPommel, armorMat, 0, 0, 0, 0, 0, 0, 1.2, 1.2, 1.2);
    addMesh(bgs, g.odachiGrip, clothMat);
    addMesh(bgs, g.notchedGreatswordGuard, armorMat);
    const blade = addMesh(bgs, g.brokenGreatswordBlade, bladeMat);
    blade.userData.isBlade = true;
    const core = addMesh(bgs, g.brokenGreatswordCore, coreMat, 0, 0, 0, 0, 0, 0, 1, 1, 1, true);
    core.userData.isBlade = true;

    // Hovering broken tip segment levitating cleanly above the fractured blade break.
    const floatingTipGroup = new THREE.Group();
    floatingTipGroup.name = 'floating_broken_tip';
    const tipBaseY = 1.92;
    floatingTipGroup.position.set(0, tipBaseY, 0);
    const tipMesh = addMesh(floatingTipGroup, g.brokenGreatswordFloatingTip, bladeMat);
    tipMesh.userData.isBlade = true;
    const tipCore = addMesh(
      floatingTipGroup,
      g.brokenGreatswordFloatingCore,
      coreMat,
      0,
      0,
      0,
      0,
      0,
      0,
      1,
      1,
      1,
      true,
    );
    tipCore.userData.isBlade = true;
    bgs.add(floatingTipGroup);
    visualHooks.floatingTipGroup = floatingTipGroup;
    visualHooks.floatingTipBaseY = tipBaseY;
    weaponMount.add(bgs);
  } else if (weaponStyle === 'crescent_shears') {
    // The Blind Gardener: oversized curved jade-emerald twin crescent shears (#5cf29c).
    // Phase 1: joined scissor-shears in rightHandSocket (two crossing curved blades + pivot pin).
    // Phase 2: visually split into one curved blade in rightHandSocket and one in leftHandSocket!
    const bladeMat = createVibrantBladeMaterial(style.bladeColor ?? 0x5cf29c, 0.58);
    ownedMaterials.push(bladeMat);

    const rightShear = new THREE.Group();
    rightShear.rotation.x = -Math.PI / 2;
    addMesh(rightShear, g.sickleHandle, clothMat, 0, 0, 0, 0, 0, 0, 1.15, 1.15, 1.15);
    addMesh(rightShear, g.crescentShearPivot, armorMat, 0, 0, 0, Math.PI / 2, 0, 0);
    const rBlade = addMesh(rightShear, g.crescentShearBlade, bladeMat);
    rBlade.userData.isBlade = true;

    // Phase 1 joined opposing scissor blade (hidden once Phase 2 splits the shears).
    const joinedSecondary = new THREE.Group();
    joinedSecondary.name = 'joined_shear_blade';
    joinedSecondary.rotation.set(0, Math.PI, 0.14);
    const jBlade = addMesh(joinedSecondary, g.crescentShearBlade, bladeMat);
    jBlade.userData.isBlade = true;
    rightShear.add(joinedSecondary);
    visualHooks.joinedShearBlade = joinedSecondary;
    weaponMount.add(rightShear);

    // Phase 2 split offhand shear mounted directly in leftHandSocket (starts hidden in Phase 1,
    // shares the exact same bladeMat so WebGL shader compilation warms up on frame 0).
    const leftMount = new THREE.Group();
    leftMount.name = 'split_left_shear';
    leftMount.position.set(-0.01, -0.02, 0.04);
    leftMount.rotation.x = Math.PI;
    const leftShear = new THREE.Group();
    leftShear.rotation.set(-Math.PI / 2, Math.PI, 0);
    addMesh(leftShear, g.sickleHandle, clothMat, 0, 0, 0, 0, 0, 0, 1.15, 1.15, 1.15);
    const lBlade = addMesh(leftShear, g.crescentShearBlade, bladeMat);
    lBlade.userData.isBlade = true;
    leftMount.add(leftShear);
    leftMount.visible = false;
    leftArm.handSocket.add(leftMount);
    visualHooks.splitLeftShear = leftMount;
  }

  // --- Legs: leftHip -> leftKnee -> leftFoot, rightHip -> rightKnee -> rightFoot ---
  const buildLegChain = (
    side: -1 | 1,
  ): {
    hip: THREE.Group;
    knee: THREE.Group;
    foot: THREE.Group;
  } => {
    const hip = new THREE.Group();
    hip.name = side < 0 ? 'leftHip' : 'rightHip';
    hip.position.set(side * 0.13, -0.05, 0);
    addMesh(hip, g.thigh, clothMat);

    const knee = new THREE.Group();
    knee.name = side < 0 ? 'leftKnee' : 'rightKnee';
    knee.position.set(0, -0.39, 0);
    addMesh(knee, g.shin, clothMat);
    addMesh(knee, g.greavePlate, armorMat);
    hip.add(knee);

    const foot = new THREE.Group();
    foot.name = side < 0 ? 'leftFoot' : 'rightFoot';
    foot.position.set(0, -0.39, 0);
    addMesh(foot, g.foot, armorMat);
    knee.add(foot);

    pelvis.add(hip);
    return { hip, knee, foot };
  };

  const leftLeg = buildLegChain(-1);
  const rightLeg = buildLegChain(1);

  // --- 3-Segment Trailing Cloak / Back Accessory Chain: torso -> cloakUpper -> cloakMid -> cloakLower ---
  const cloakUpper = new THREE.Group();
  cloakUpper.name = 'cloakUpper';
  cloakUpper.position.set(0, 0.41, -0.145);

  const cloakMid = new THREE.Group();
  cloakMid.name = 'cloakMid';
  cloakMid.position.set(0, -0.33 * Math.max(0.1, style.cloakLength), -0.008);

  const cloakLower = new THREE.Group();
  cloakLower.name = 'cloakLower';
  cloakLower.position.set(0, -0.35 * Math.max(0.1, style.cloakLength), -0.006);

  const backAcc = style.backAccessory ?? 'standard_cloak';
  if (style.cloakLength > 0.05) {
    const cw = style.cloakWidth;
    const cl = style.cloakLength;
    if (backAcc === 'traveler_scarf') {
      // Player: dark traveler cloak + expressive bright-slate 3-segment trailing scarf streamer.
      const scarfMat = accentMat ?? armorMat;
      addMesh(cloakUpper, g.cloakClasp, armorMat, 0, -0.01, 0.01);
      addMesh(cloakUpper, g.cloakUpper, clothMat, 0, 0, 0, 0, 0, 0, cw, cl, 1);
      addMesh(cloakMid, g.cloakMid, clothMat, 0, 0, 0, 0, 0, 0, cw, cl, 1);
      addMesh(cloakLower, g.cloakLower, clothMat, 0, 0, 0, 0, 0, 0, cw, cl, 1);
      // Expressive asymmetric scarf tail riding outside the left shoulder seam.
      addMesh(cloakUpper, g.scarfUpper, scarfMat, -0.16, 0.01, -0.025, 0.06, 0, -0.10, 1, cl * 1.06, 1);
      addMesh(cloakMid, g.scarfMid, scarfMat, -0.18, 0.0, -0.028, 0.08, 0, -0.12, 1, cl * 1.08, 1);
      addMesh(cloakLower, g.scarfLower, scarfMat, -0.20, 0.0, -0.030, 0.10, 0, -0.14, 1, cl * 1.12, 1);
    } else if (backAcc === 'tattered_cape') {
      // Hollow Sentinel: heavy wide tattered cape with jagged notched lower hem.
      addMesh(cloakUpper, g.cloakClasp, armorMat, 0, -0.01, 0.01, 0, 0, 0, 1.3, 1.1, 1);
      addMesh(cloakUpper, g.cloakUpper, clothMat, 0, 0, 0, 0, 0, 0, cw * 1.12, cl, 1.1);
      addMesh(cloakMid, g.cloakMid, clothMat, 0, 0, 0, 0, 0, 0, cw * 1.12, cl, 1.1);
      addMesh(cloakLower, g.tatteredCapeLower, clothMat, 0, 0, 0, 0, 0, 0, cw * 1.04, cl, 1.0);
    } else if (backAcc === 'shawl_strips') {
      // Blind Gardener: 3 separated ragged trailing shawl strips.
      const offsets = [-0.19, 0.0, 0.19];
      for (let i = 0; i < offsets.length; i++) {
        const ox = offsets[i] * cw;
        addMesh(cloakUpper, g.shawlStripUpper, clothMat, ox, 0, 0, 0, 0, ox * 0.18, 1, cl, 1);
        addMesh(cloakMid, g.shawlStripMid, clothMat, ox * 1.08, 0, 0, 0, 0, ox * 0.22, 1, cl, 1);
        addMesh(
          cloakLower,
          g.shawlStripLower,
          i === 1 ? armorMat : clothMat,
          ox * 1.16,
          0,
          0,
          0,
          0,
          ox * 0.24,
          1,
          cl * (i === 1 ? 1.12 : 0.94),
          1,
        );
      }
    } else if (backAcc === 'split_haori') {
      // The Ronin: split haori coat tails that part and whip dynamically during iaijutsu dashes!
      const tailLeft = new THREE.Group();
      tailLeft.name = 'haori_tail_left';
      tailLeft.position.set(-0.14 * cw, 0, 0);
      addMesh(tailLeft, g.haoriTailUpper, clothMat, 0, 0, 0, 0, 0, 0, cw, cl, 1);
      const tailLeftMid = new THREE.Group();
      tailLeftMid.position.set(0, -0.34 * cl, -0.008);
      addMesh(tailLeftMid, g.haoriTailMid, clothMat, 0, 0, 0, 0, 0, 0, cw, cl, 1);
      const tailLeftLow = new THREE.Group();
      tailLeftLow.position.set(0, -0.36 * cl, -0.006);
      addMesh(tailLeftLow, g.haoriTailLower, clothMat, 0, 0, 0, 0, 0, 0, cw, cl, 1);
      addMesh(tailLeftLow, g.cloakClasp, accentMat ?? armorMat, 0, -0.34 * cl, 0, 0, 0, 0, cw * 1.4, 0.7, 0.8);
      tailLeftMid.add(tailLeftLow);
      tailLeft.add(tailLeftMid);
      cloakUpper.add(tailLeft);

      const tailRight = new THREE.Group();
      tailRight.name = 'haori_tail_right';
      tailRight.position.set(0.14 * cw, 0, 0);
      addMesh(tailRight, g.haoriTailUpper, clothMat, 0, 0, 0, 0, 0, 0, cw, cl, 1);
      const tailRightMid = new THREE.Group();
      tailRightMid.position.set(0, -0.34 * cl, -0.008);
      addMesh(tailRightMid, g.haoriTailMid, clothMat, 0, 0, 0, 0, 0, 0, cw, cl, 1);
      const tailRightLow = new THREE.Group();
      tailRightLow.position.set(0, -0.36 * cl, -0.006);
      addMesh(tailRightLow, g.haoriTailLower, clothMat, 0, 0, 0, 0, 0, 0, cw, cl, 1);
      addMesh(tailRightLow, g.cloakClasp, accentMat ?? armorMat, 0, -0.34 * cl, 0, 0, 0, 0, cw * 1.4, 0.7, 0.8);
      tailRightMid.add(tailRightLow);
      tailRight.add(tailRightMid);
      cloakUpper.add(tailRight);

      visualHooks.splitTailLeft = tailLeft;
      visualHooks.splitTailRight = tailRight;
    } else if (backAcc === 'banner_cape') {
      // Spire Vanguard: streaming 3-segment noble banner-cape with bright central heraldic stripe.
      addMesh(cloakUpper, g.cloakClasp, armorMat, 0, 0.02, 0.01, 0, 0, 0, 1.35, 1.15, 1);
      addMesh(cloakUpper, g.bannerUpper, clothMat, 0, 0.02, 0, 0, 0, 0, cw, cl, 1);
      addMesh(cloakUpper, g.bannerStripe, armorMat, 0, 0.02, -0.008, 0, 0, 0, cw, cl, 1);
      addMesh(cloakMid, g.bannerMid, clothMat, 0, 0, 0, 0, 0, 0, cw, cl, 1);
      addMesh(cloakMid, g.bannerStripe, armorMat, 0, 0, -0.008, 0, 0, 0, cw, cl, 1);
      addMesh(cloakLower, g.bannerLower, clothMat, 0, 0, 0, 0, 0, 0, cw, cl, 1);
      addMesh(cloakLower, g.bannerStripe, armorMat, 0, 0, -0.008, 0, 0, 0, cw * 0.9, cl * 0.72, 1);
    } else if (backAcc === 'royal_cloak') {
      // Pale Sovereign: wide commanding tattered royal mantle with ivory-gold upper trim.
      addMesh(cloakUpper, g.royalMantleTrim, armorMat, 0, 0.01, -0.01, 0, 0, 0, cw, 1, 1);
      addMesh(cloakUpper, g.cloakUpper, clothMat, 0, 0, 0, 0, 0, 0, cw * 1.16, cl, 1.05);
      addMesh(cloakMid, g.cloakMid, clothMat, 0, 0, 0, 0, 0, 0, cw * 1.18, cl, 1.05);
      addMesh(cloakLower, g.tatteredCapeLower, clothMat, 0, 0, 0, 0, 0, 0, cw * 1.14, cl, 1.05);
    } else {
      addMesh(cloakUpper, g.cloakClasp, armorMat, 0, -0.01, 0.01);
      addMesh(cloakUpper, g.cloakUpper, clothMat, 0, 0, 0, 0, 0, 0, cw, cl, 1);
      addMesh(cloakMid, g.cloakMid, clothMat, 0, 0, 0, 0, 0, 0, cw, cl, 1);
      addMesh(cloakLower, g.cloakLower, clothMat, 0, 0, 0, 0, 0, 0, cw, cl, 1);
    }
  }

  cloakUpper.add(cloakMid);
  cloakMid.add(cloakLower);
  torso.add(cloakUpper);

  const joints: ArticulatedRigJoints = {
    root,
    pelvis,
    torso,
    neck,
    head,
    leftShoulder: leftArm.shoulder,
    leftElbow: leftArm.elbow,
    leftHandSocket: leftArm.handSocket,
    leftWeaponMount,
    rightShoulder: rightArm.shoulder,
    rightElbow: rightArm.elbow,
    rightHandSocket: rightArm.handSocket,
    weaponMount,
    bladeBaseAnchor,
    bladeTipAnchor,
    leftHip: leftLeg.hip,
    leftKnee: leftLeg.knee,
    leftFoot: leftLeg.foot,
    rightHip: rightLeg.hip,
    rightKnee: rightLeg.knee,
    rightFoot: rightLeg.foot,
    cloakUpper,
    cloakMid,
    cloakLower,
  };

  return new ArticulatedRig(joints, style, ownedMaterials, pelvisBaseY, visualHooks);
}
