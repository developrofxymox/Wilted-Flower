import * as THREE from 'three';
import {
  applyV2SurfacePatch,
  untrackV2Materials,
  type CapeAnimUniformRefs,
  type CharMaterialKind,
} from './ProceduralNormals';
import {
  applyRibbedLeatherShader,
  applyVelvetClothShader,
  createSculptedDrapeCapeGeometry,
  createVelvetClothUniforms,
  toCapeAnimRefs,
  type BodyHeadVariant,
  type BodyLowerVariant,
  type BodyShoulderVariant,
  type CharacterBodyConfig,
  type VelvetClothUniforms,
} from './Characters';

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
  | 'lancer_helm'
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
  /** Matte dark under-cloth / tunic / cloak hex color (default #241f3d). */
  clothColor: number;
  /** Optional velvet rim & lower-hem sheen hex color (defaults to a cool-slate tint derived from clothColor). */
  capeSheenColor?: number;
  /** Bright metallic trim / pauldrons / visor / blade hex color (default #d0dff2). */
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
  /** Optional recessed eye-glint hex color beneath hood/helm (clamped <= 1.05 luma). */
  eyeGlintColor?: number;
  /** Optional glowing halo ring around staff orb (e.g. Ash Caster). */
  staffHaloColor?: number;
  /** Optional royal front/back tabard accent trim on pelvis (e.g. Colonnade Lancer). */
  tabardTrim?: boolean;
  /** Pre-build all modular Body Maker head/shoulder/lower-body variants for live zero-alloc customization. */
  enableModularBody?: boolean;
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
  clothColor: 0x241f3d,
  capeSheenColor: 0x4a4470,
  armorColor: 0xd0dff2,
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
  /** Optional vertical elevation above ground (drives Spire Vanguard aerial joust & wing flare). */
  airHeight?: number;
  /** True when executing a steep diving aerial plunge (e.g. Sky-Joust Stage 3). */
  isAirDiving?: boolean;
  /** True when combat flash/telegraph currently overrides boss emissive materials this frame. */
  hasMaterialOverride?: boolean;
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
  sculptedCape: THREE.BufferGeometry;
  sculptedTatteredCape: THREE.BufferGeometry;
  sculptedBannerCape: THREE.BufferGeometry;
  sculptedSplitCape: THREE.BufferGeometry;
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
  // Task 2: Legendary Traveler, Boss & Enemy silhouette upgrades (allocated once, shared across all rigs).
  travelerBaldric: THREE.BufferGeometry;
  travelerScabbard: THREE.BufferGeometry;
  travelerScabbardTip: THREE.BufferGeometry;
  travelerOuterMantle: THREE.BufferGeometry;
  bracerCuff: THREE.BufferGeometry;
  kneeCapGuard: THREE.BufferGeometry;
  curvedWarHornL: THREE.BufferGeometry;
  curvedWarHornR: THREE.BufferGeometry;
  greathelmEyeSlit: THREE.BufferGeometry;
  ribbedChestBar: THREE.BufferGeometry;
  deadwoodAntlerL: THREE.BufferGeometry;
  deadwoodAntlerR: THREE.BufferGeometry;
  deadwoodThorn: THREE.BufferGeometry;
  barkRibArch: THREE.BufferGeometry;
  samuraiSodePlate: THREE.BufferGeometry;
  samuraiSodeTrim: THREE.BufferGeometry;
  kusazuriPanel: THREE.BufferGeometry;
  kusazuriLace: THREE.BufferGeometry;
  obiSash: THREE.BufferGeometry;
  obiKnot: THREE.BufferGeometry;
  kasaFinial: THREE.BufferGeometry;
  valkyrieHelmWingL: THREE.BufferGeometry;
  valkyrieHelmWingR: THREE.BufferGeometry;
  helmVisorSlit: THREE.BufferGeometry;
  seraphHaloRing: THREE.BufferGeometry;
  seraphHaloRay: THREE.BufferGeometry;
  prismSpearShard: THREE.BufferGeometry;
  seraphWingPrimaryL: THREE.BufferGeometry;
  seraphWingPrimaryR: THREE.BufferGeometry;
  seraphWingSecondaryL: THREE.BufferGeometry;
  seraphWingSecondaryR: THREE.BufferGeometry;
  sunSpearCrossWingL: THREE.BufferGeometry;
  sunSpearCrossWingR: THREE.BufferGeometry;
  sunSpearDisc: THREE.BufferGeometry;
  sundialHaloArcMain: THREE.BufferGeometry;
  sundialHaloArcBroken: THREE.BufferGeometry;
  sundialSpoke: THREE.BufferGeometry;
  eyeGlintDot: THREE.BufferGeometry;
  staffHaloRing: THREE.BufferGeometry;
  royalTabardStrip: THREE.BufferGeometry;
  lancerCrest: THREE.BufferGeometry;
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
 * Loft a curved tapered organic horn or antler along 3D spine points with guaranteed outward normals.
 * Called once inside `getSharedRigGeometries()` (zero runtime allocations).
 */
function createCurvedSpineGeometry(
  spine: ReadonlyArray<readonly [number, number, number]>,
  radii: readonly number[],
  radialSegs = 6,
): THREE.BufferGeometry {
  const ringCount = spine.length;
  const positions: number[] = [];
  const indices: number[] = [];

  const prevT = new THREE.Vector3();
  const currT = new THREE.Vector3();
  const normV = new THREE.Vector3();
  const binormV = new THREE.Vector3();
  const refUp = new THREE.Vector3(0, 1, 0);
  const refAlt = new THREE.Vector3(0, 0, 1);

  for (let i = 0; i < ringCount; i++) {
    const p = spine[i];
    const pPrev = spine[Math.max(0, i - 1)];
    const pNext = spine[Math.min(ringCount - 1, i + 1)];
    currT.set(pNext[0] - pPrev[0], pNext[1] - pPrev[1], pNext[2] - pPrev[2]);
    if (currT.lengthSq() < 1e-8) {
      currT.set(0, 1, 0);
    } else {
      currT.normalize();
    }
    if (i > 0 && currT.dot(prevT) < 0) {
      currT.negate();
    }
    prevT.copy(currT);

    const ref = Math.abs(currT.dot(refUp)) > 0.92 ? refAlt : refUp;
    normV.crossVectors(ref, currT).normalize();
    binormV.crossVectors(currT, normV).normalize();

    const r = radii[i] ?? 0.01;
    for (let j = 0; j < radialSegs; j++) {
      const ang = (j / radialSegs) * Math.PI * 2;
      const ca = Math.cos(ang) * r;
      const sa = Math.sin(ang) * r;
      positions.push(
        p[0] + normV.x * ca + binormV.x * sa,
        p[1] + normV.y * ca + binormV.y * sa,
        p[2] + normV.z * ca + binormV.z * sa,
      );
    }
  }

  // Tip vertex closing the final ring cleanly.
  const lastP = spine[ringCount - 1];
  const tipIdx = ringCount * radialSegs;
  positions.push(lastP[0], lastP[1], lastP[2]);

  for (let i = 0; i < ringCount - 1; i++) {
    const row0 = i * radialSegs;
    const row1 = (i + 1) * radialSegs;
    for (let j = 0; j < radialSegs; j++) {
      const jNext = (j + 1) % radialSegs;
      const a = row0 + j;
      const b = row1 + j;
      const c = row0 + jNext;
      const d = row1 + jNext;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  const lastRow = (ringCount - 1) * radialSegs;
  for (let j = 0; j < radialSegs; j++) {
    const jNext = (j + 1) % radialSegs;
    indices.push(lastRow + j, lastRow + jNext, tipIdx);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Extrude a crisp feathered wing or cross-wing contour for either side (`+1` right, `-1` left)
 * with preserved CCW winding so normals face cleanly outward without negative scaling.
 */
function createExtrudedWingGeometry(
  side: -1 | 1,
  points2D: ReadonlyArray<readonly [number, number]>,
  depth: number,
): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  if (side > 0) {
    shape.moveTo(points2D[0][0], points2D[0][1]);
    for (let i = 1; i < points2D.length; i++) {
      shape.lineTo(points2D[i][0], points2D[i][1]);
    }
  } else {
    const last = points2D.length - 1;
    shape.moveTo(-points2D[last][0], points2D[last][1]);
    for (let i = last - 1; i >= 0; i--) {
      shape.lineTo(-points2D[i][0], points2D[i][1]);
    }
  }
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

  // --- Task 2: Sculpted Curved Horns, Deadwood Antlers, Valkyrie Wings, Halos & Armor ---
  // Hollow Sentinel: monumental swept-back curved greathelm war-horns.
  const hornRadii = [0.056, 0.048, 0.040, 0.032, 0.024, 0.015, 0.006];
  const makeHorn = (side: -1 | 1): THREE.BufferGeometry =>
    createCurvedSpineGeometry(
      [
        [side * 0.14, 0.16, 0.03],
        [side * 0.24, 0.21, 0.01],
        [side * 0.34, 0.28, -0.05],
        [side * 0.41, 0.38, -0.13],
        [side * 0.43, 0.48, -0.19],
        [side * 0.39, 0.57, -0.22],
        [side * 0.34, 0.64, -0.21],
      ],
      hornRadii,
      6,
    );
  const curvedWarHornL = makeHorn(-1);
  const curvedWarHornR = makeHorn(1);

  // Blind Gardener: twisted thorny deadwood antlers arching behind the deep blindfolded cowl.
  const antlerRadii = [0.034, 0.028, 0.024, 0.019, 0.015, 0.011, 0.005];
  const makeAntler = (side: -1 | 1): THREE.BufferGeometry =>
    createCurvedSpineGeometry(
      [
        [side * 0.08, 0.18, -0.08],
        [side * 0.18, 0.28, -0.15],
        [side * 0.31, 0.39, -0.18],
        [side * 0.36, 0.54, -0.14],
        [side * 0.44, 0.67, -0.17],
        [side * 0.39, 0.80, -0.12],
        [side * 0.32, 0.90, -0.08],
      ],
      antlerRadii,
      5,
    );
  const deadwoodAntlerL = makeAntler(-1);
  const deadwoodAntlerR = makeAntler(1);

  const barkRibArch = new THREE.TorusGeometry(0.225, 0.024, 5, 10, Math.PI * 0.94);
  barkRibArch.rotateX(Math.PI * 0.5);
  barkRibArch.rotateZ(Math.PI * 0.03);

  // Spire Vanguard: twin lateral Valkyrie golden helm wing-fins.
  const helmWingPts: ReadonlyArray<readonly [number, number]> = [
    [0.0, 0.0],
    [0.10, 0.03],
    [0.26, 0.18],
    [0.18, 0.18],
    [0.24, 0.28],
    [0.11, 0.22],
    [0.02, 0.12],
  ];
  const valkyrieHelmWingR = createExtrudedWingGeometry(1, helmWingPts, 0.026);
  const valkyrieHelmWingL = createExtrudedWingGeometry(-1, helmWingPts, 0.026);

  // Spire Vanguard: articulated swept gilded seraph wings (primary & secondary feather tiers).
  const seraphPrimaryPts: ReadonlyArray<readonly [number, number]> = [
    [0.0, 0.04],
    [0.34, 0.34],
    [0.74, 0.62],
    [1.06, 0.72],
    [0.84, 0.40],
    [0.98, 0.34],
    [0.70, 0.08],
    [0.82, 0.01],
    [0.52, -0.26],
    [0.62, -0.32],
    [0.28, -0.54],
    [0.14, -0.60],
    [0.02, -0.22],
  ];
  const seraphWingPrimaryR = createExtrudedWingGeometry(1, seraphPrimaryPts, 0.042);
  const seraphWingPrimaryL = createExtrudedWingGeometry(-1, seraphPrimaryPts, 0.042);

  const seraphSecondaryPts: ReadonlyArray<readonly [number, number]> = [
    [0.0, 0.02],
    [0.26, 0.24],
    [0.66, 0.46],
    [0.52, 0.20],
    [0.62, 0.14],
    [0.42, -0.10],
    [0.48, -0.16],
    [0.20, -0.34],
    [0.02, -0.14],
  ];
  const seraphWingSecondaryR = createExtrudedWingGeometry(1, seraphSecondaryPts, 0.034);
  const seraphWingSecondaryL = createExtrudedWingGeometry(-1, seraphSecondaryPts, 0.034);

  // Spire Vanguard: fluted celestial twin-winged sun-halberd cross-wings.
  const sunWingPts: ReadonlyArray<readonly [number, number]> = [
    [0.0, -0.06],
    [0.18, -0.16],
    [0.34, -0.08],
    [0.22, 0.06],
    [0.30, 0.24],
    [0.12, 0.30],
    [0.0, 0.22],
  ];
  const sunSpearCrossWingR = createExtrudedWingGeometry(1, sunWingPts, 0.038);
  const sunSpearCrossWingL = createExtrudedWingGeometry(-1, sunWingPts, 0.038);

  const sunSpearDisc = new THREE.CylinderGeometry(0.105, 0.105, 0.042, 8);
  sunSpearDisc.rotateX(Math.PI / 2);
  sunSpearDisc.translate(0, 1.94, 0);

  // Spire Vanguard: floating radiant halo & 4 orbiting golden prism-spear shards.
  const seraphHaloRing = new THREE.TorusGeometry(0.42, 0.028, 6, 20);
  const seraphHaloRay = createShiftedGeo(new THREE.ConeGeometry(0.026, 0.13, 4), 0, 0.065, 0);
  const prismSpearShard = new THREE.OctahedronGeometry(0.115, 0);
  prismSpearShard.scale(0.54, 2.25, 0.42);

  // Pale Sovereign: floating fractured sundial halo ring behind the cracked crown.
  const sundialHaloArcMain = new THREE.TorusGeometry(0.54, 0.034, 6, 18, Math.PI * 1.26);
  const sundialHaloArcBroken = new THREE.TorusGeometry(0.54, 0.032, 6, 10, Math.PI * 0.42);
  const sundialSpoke = createShiftedGeo(new THREE.BoxGeometry(0.028, 0.17, 0.028), 0, 0.085, 0);

  // Colonnade Lancer: sleek upright silver knight plume crest.
  const lancerCrestShape = new THREE.Shape();
  lancerCrestShape.moveTo(0, 0);
  lancerCrestShape.lineTo(0.12, 0.03);
  lancerCrestShape.lineTo(0.06, 0.18);
  lancerCrestShape.lineTo(-0.08, 0.22);
  lancerCrestShape.lineTo(-0.22, 0.14);
  lancerCrestShape.lineTo(-0.16, 0.01);
  lancerCrestShape.closePath();
  const lancerCrest = new THREE.ExtrudeGeometry(lancerCrestShape, {
    depth: 0.038,
    bevelEnabled: false,
  });
  lancerCrest.rotateY(Math.PI / 2);
  lancerCrest.translate(-0.019, 0.21, 0.01);

  const staffHaloRing = new THREE.TorusGeometry(0.20, 0.020, 5, 12);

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
    sculptedCape: createSculptedDrapeCapeGeometry({
      widthSegs: 14,
      heightSegs: 12,
      topHalfW: 0.21,
      botHalfW: 0.40,
      length: 1.04,
      scallopStyle: 'smooth',
    }),
    sculptedTatteredCape: createSculptedDrapeCapeGeometry({
      widthSegs: 14,
      heightSegs: 12,
      topHalfW: 0.24,
      botHalfW: 0.45,
      length: 1.08,
      scallopStyle: 'tattered',
    }),
    sculptedBannerCape: createSculptedDrapeCapeGeometry({
      widthSegs: 14,
      heightSegs: 12,
      topHalfW: 0.19,
      botHalfW: 0.35,
      length: 1.12,
      scallopStyle: 'banner',
    }),
    sculptedSplitCape: createSculptedDrapeCapeGeometry({
      widthSegs: 14,
      heightSegs: 12,
      topHalfW: 0.125,
      botHalfW: 0.235,
      length: 1.05,
      scallopStyle: 'smooth',
    }),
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
    // Task 2: Legendary Traveler, Boss & Enemy silhouette upgrades (shared once).
    travelerBaldric: createShiftedGeo(new THREE.BoxGeometry(0.068, 0.48, 0.255), 0, 0.24, 0.015),
    travelerScabbard: createShiftedGeo(new THREE.CylinderGeometry(0.026, 0.018, 0.72, 6), 0, -0.30, 0),
    travelerScabbardTip: createShiftedGeo(new THREE.ConeGeometry(0.022, 0.09, 5), 0, -0.69, 0),
    travelerOuterMantle: createTaperedPanel(0.46, 0.58, 0.26, 0.048),
    bracerCuff: createShiftedGeo(new THREE.CylinderGeometry(0.072, 0.058, 0.068, 7), 0, -0.055, 0),
    kneeCapGuard: createShiftedGeo(new THREE.BoxGeometry(0.112, 0.112, 0.112), 0, -0.025, 0.045),
    curvedWarHornL,
    curvedWarHornR,
    greathelmEyeSlit: createShiftedGeo(new THREE.BoxGeometry(0.20, 0.036, 0.045), 0, 0.135, 0.185),
    ribbedChestBar: createShiftedGeo(new THREE.BoxGeometry(0.35, 0.048, 0.255), 0, 0, 0.042),
    deadwoodAntlerL,
    deadwoodAntlerR,
    deadwoodThorn: createShiftedGeo(new THREE.ConeGeometry(0.020, 0.16, 4), 0, 0.08, 0),
    barkRibArch,
    samuraiSodePlate: createTaperedPanel(0.16, 0.21, 0.25, 0.042),
    samuraiSodeTrim: createShiftedGeo(new THREE.BoxGeometry(0.215, 0.032, 0.050), 0, -0.24, 0.004),
    kusazuriPanel: createTaperedPanel(0.16, 0.21, 0.34, 0.038),
    kusazuriLace: createShiftedGeo(new THREE.BoxGeometry(0.20, 0.028, 0.046), 0, -0.17, 0.006),
    obiSash: createShiftedGeo(new THREE.CylinderGeometry(0.212, 0.218, 0.125, 8), 0, 0.105, 0),
    obiKnot: createShiftedGeo(new THREE.BoxGeometry(0.13, 0.10, 0.09), 0, 0.11, -0.22),
    kasaFinial: createShiftedGeo(new THREE.ConeGeometry(0.11, 0.085, 8), 0, 0.395, 0),
    valkyrieHelmWingL,
    valkyrieHelmWingR,
    helmVisorSlit: createShiftedGeo(new THREE.BoxGeometry(0.17, 0.030, 0.045), 0, 0.128, 0.165),
    seraphHaloRing,
    seraphHaloRay,
    prismSpearShard,
    seraphWingPrimaryL,
    seraphWingPrimaryR,
    seraphWingSecondaryL,
    seraphWingSecondaryR,
    sunSpearCrossWingL,
    sunSpearCrossWingR,
    sunSpearDisc,
    sundialHaloArcMain,
    sundialHaloArcBroken,
    sundialSpoke,
    eyeGlintDot: createShiftedGeo(new THREE.BoxGeometry(0.042, 0.026, 0.036), 0, 0, 0),
    staffHaloRing,
    royalTabardStrip: createTaperedPanel(0.11, 0.14, 0.34, 0.058),
    lancerCrest,
  };

  // Mark every cached BufferGeometry explicitly as shared so no teardown can dispose it.
  const allCached = Object.values(cachedGeos) as THREE.BufferGeometry[];
  for (let i = 0; i < allCached.length; i++) {
    allCached[i].userData.sharedGeometry = true;
  }

  return cachedGeos;
}

// ============================================================================
// ASCII-READABLE HIGH-CONTRAST MATERIALS (V2.2 NORMAL MAPS + SPECULAR SHOULDER)
// ============================================================================

/**
 * Inject directional 3D rim shading, per-part material contrast (brighter metallic
 * shoulders/helm/blade vs. darker layered cloak/under-tunic), and a soft highlight shoulder
 * so every character on `charRT` reads with crisp 3D volume instead of a flat cutout.
 */
function applyCharacterSpecularShoulder(
  mat: THREE.MeshPhongMaterial,
  isArmor: boolean,
  rimBrightnessUniform: { value: number },
): void {
  const prevCompile = mat.onBeforeCompile;
  const prevKey = mat.customProgramCacheKey;
  const roleTag = isArmor ? 'armor' : 'cloth';
  mat.customProgramCacheKey = () => `${prevKey.call(mat)}|v24-char-rim-${roleTag}`;
  mat.onBeforeCompile = (shader, renderer) => {
    prevCompile.call(mat, shader, renderer);
    shader.uniforms.uCharRimBrightness = rimBrightnessUniform;
    if (!shader.fragmentShader.includes('uniform float uCharRimBrightness;')) {
      shader.fragmentShader = `uniform float uCharRimBrightness;\n${shader.fragmentShader}`;
    }
    const rimStrength = isArmor ? '0.36' : '0.13';
    const contrastMul = isArmor ? '1.14' : '0.86';
    const rimTint = isArmor ? 'vec3(0.84, 0.92, 1.0)' : 'vec3(0.46, 0.56, 0.72)';
    const snippet = `
      {
        vec3 cNorm = normalize(normal);
        vec3 cView = normalize(vViewPosition);
        float cFresnel = pow(1.0 - max(dot(cNorm, cView), 0.0), 2.30);
        float cTopBias = 0.52 + 0.48 * clamp(cNorm.y * 0.5 + 0.5, 0.0, 1.0);
        outgoingLight *= ${contrastMul};
        outgoingLight += ${rimTint} * (cFresnel * cTopBias * ${rimStrength} * uCharRimBrightness);
        float cLum = dot(max(outgoingLight, vec3(0.0)), vec3(0.299, 0.587, 0.114));
        if (cLum > 0.001) {
          float capped = cLum / (1.0 + cLum * 0.36);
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
  capeMat: THREE.MeshPhongMaterial;
  leatherMat: THREE.MeshPhongMaterial;
  armorMat: THREE.MeshPhongMaterial;
  lanternMat: THREE.MeshPhongMaterial | null;
  rimBrightnessUniform: { value: number };
  clothUniforms: VelvetClothUniforms;
  capeAnimRefs: CapeAnimUniformRefs;
} {
  const rimBrightnessUniform = { value: 1.0 };

  const derivedSheenHex =
    style.capeSheenColor ??
    new THREE.Color(style.clothColor).lerp(new THREE.Color(0x524c78), 0.52).getHex();
  const clothUniforms = createVelvetClothUniforms(derivedSheenHex, 0.55, 1.0, 1.15);
  const capeAnimRefs = toCapeAnimRefs(clothUniforms);

  // 1. Rich dark velvet / UV-wrapped woven cloth (hood, cowl, mantle, tunic — charMaskRT Green).
  const clothMat = new THREE.MeshPhongMaterial({
    color: style.clothColor,
    specular: derivedSheenHex,
    shininess: 14,
    flatShading: false,
    side: THREE.DoubleSide,
  });
  applyV2SurfacePatch(clothMat, {
    normalKind: null,
    normalScale: 0.45,
    isCharacter: true,
    charMaterialKind: 'cloth',
  });
  applyVelvetClothShader(clothMat, clothUniforms, false);

  // 1B. Sculpted vertex-animated drapery cape sharing the same velvet/knit uniforms (charMaskRT Green).
  const capeMat = new THREE.MeshPhongMaterial({
    color: style.clothColor,
    specular: derivedSheenHex,
    shininess: 16,
    flatShading: false,
    side: THREE.DoubleSide,
  });
  applyV2SurfacePatch(capeMat, {
    normalKind: null,
    normalScale: 0.45,
    isCharacter: true,
    charMaterialKind: 'cloth',
  });
  applyVelvetClothShader(capeMat, clothUniforms, true);

  // 2. Sleek fitted dark ribbed leather for legs & boots (charMaskRT Blue).
  const leatherColorHex = new THREE.Color(style.clothColor)
    .lerp(new THREE.Color(0x161922), 0.62)
    .getHex();
  const leatherMat = new THREE.MeshPhongMaterial({
    color: leatherColorHex,
    specular: 0x7c8ca8,
    shininess: 48,
    flatShading: false,
  });
  applyV2SurfacePatch(leatherMat, {
    normalKind: null,
    normalScale: 0.55,
    isCharacter: true,
    charMaterialKind: 'leather',
  });
  applyRibbedLeatherShader(leatherMat, rimBrightnessUniform);

  // 3. Gleaming silver-steel armor / helms / pauldrons / trim (charMaskRT Red -> Forged-Symbol ASCII).
  const armorMat = new THREE.MeshPhongMaterial({
    color: style.armorColor,
    specular: 0xd8e6f8,
    shininess: 28,
    flatShading: false,
  });
  applyV2SurfacePatch(armorMat, {
    normalKind: 'armor',
    normalScale: 1.12,
    isCharacter: true,
    charMaterialKind: 'metal',
  });
  applyCharacterSpecularShoulder(armorMat, true, rimBrightnessUniform);

  const lanternMat = style.hasHipLantern
    ? new THREE.MeshPhongMaterial({
        color: style.lanternColor,
        emissive: style.lanternColor,
        specular: 0x000000,
        shininess: 0,
        flatShading: false,
      })
    : null;
  if (lanternMat) {
    lanternMat.userData.charMaterialKind = 'metal' satisfies CharMaterialKind;
  }

  return {
    clothMat,
    capeMat,
    leatherMat,
    armorMat,
    lanternMat,
    rimBrightnessUniform,
    clothUniforms,
    capeAnimRefs,
  };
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
  /** Spire Vanguard floating radiant halo group behind the shoulders. */
  haloGroup?: THREE.Group | null;
  /** Spire Vanguard 4 orbiting golden prism-spear shards inside haloGroup. */
  prismShards?: THREE.Mesh[] | null;
  /** Spire Vanguard articulated swept left gilded seraph wing pivot. */
  wingLeft?: THREE.Group | null;
  /** Spire Vanguard articulated swept right gilded seraph wing pivot. */
  wingRight?: THREE.Group | null;
  /** Spire Vanguard phase-driven emissive materials (halo, prism shards, wings, solar spearhead). */
  haloMat?: THREE.MeshStandardMaterial | null;
  prismMat?: THREE.MeshStandardMaterial | null;
  wingGlowMat?: THREE.MeshStandardMaterial | null;
  spearHeadMat?: THREE.MeshStandardMaterial | null;
  /** Pale Sovereign floating fractured sundial halo ring behind the cracked crown. */
  sovereignHaloGroup?: THREE.Group | null;
  sovereignHaloMat?: THREE.MeshStandardMaterial | null;
  /** Ash Caster rotating glowing amber staff halo ring. */
  staffHaloMesh?: THREE.Mesh | null;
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

export interface RigModularBodyHandles {
  headGroups: Record<BodyHeadVariant, THREE.Group>;
  shoulderGroups: Record<BodyShoulderVariant, THREE.Object3D[]>;
  lowerGroups: Record<BodyLowerVariant, THREE.Object3D[]>;
  torsoScalables: THREE.Object3D[];
  pelvisScalables: THREE.Object3D[];
  limbScalables: THREE.Object3D[];
  cloakLengthScalables: THREE.Object3D[];
  splitLeftMid: THREE.Group;
  splitLeftLow: THREE.Group;
  splitRightMid: THREE.Group;
  splitRightLow: THREE.Group;
  baseShoulderWidth: number;
  baseTorsoWidth: number;
  baseWaistWidth: number;
  clothMat: THREE.MeshPhongMaterial;
  capeMat: THREE.MeshPhongMaterial;
  leatherMat: THREE.MeshPhongMaterial;
  armorMat: THREE.MeshPhongMaterial;
  accentMat: THREE.MeshPhongMaterial;
  rimBrightnessUniform: { value: number };
  clothUniforms: VelvetClothUniforms;
}

export class ArticulatedRig {
  public readonly joints: ArticulatedRigJoints;
  public readonly root: THREE.Group;
  public readonly style: Readonly<RigStyleConfig>;

  private readonly ownedMaterials: THREE.Material[];
  private readonly pelvisBaseY: number;
  private readonly visualHooks: RigVisualHooks;
  private readonly modularBody: RigModularBodyHandles | null;
  private readonly clothUniforms: VelvetClothUniforms;
  private currentPhaseVisual = 0;
  private bodyHunchExtra = 0;
  private capeVelCur = 0;
  private capeSwayCur = 0;

  // Adaptive state-transition cross-damping state (all scalar primitives — zero allocations).
  private prevState: RigAnimationState = 'idle';
  private stateBlendTime = 1.0;
  private stateBlendDuration = 0.14;

  // Procedural locomotion & secondary cloak state (all scalar primitives — zero allocations).
  private elapsed = 0;
  private stridePhase = 0;
  private runBlend = 0;
  private smoothedLegsYaw = 0;
  private pelvisYCur = 0;
  private pelvisYawCur = 0;
  private pelvisRollCur = 0;
  private torsoRiseCur = 0;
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
  private headRoll = 0;

  private lShoulderX = 0;
  private lShoulderY = 0;
  private lShoulderZ = 0;
  private lElbowX = 0;
  private lHandX = 0;
  private lHandY = 0;
  private lHandZ = 0;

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

  // Spire Vanguard & Pale Sovereign boss hook animation scalars (zero allocations).
  private wingFlareCur = 0;
  private wingScaleCur = 1.0;
  private haloAngle = 0;
  private haloRadiusCur = 0.56;
  private sovereignHaloAngle = 0;

  constructor(
    joints: ArticulatedRigJoints,
    style: Readonly<RigStyleConfig>,
    ownedMaterials: THREE.Material[],
    pelvisBaseY: number,
    clothUniforms: VelvetClothUniforms,
    visualHooks: RigVisualHooks = {},
    modularBody: RigModularBodyHandles | null = null,
  ) {
    this.joints = joints;
    this.root = joints.root;
    this.style = style;
    this.ownedMaterials = ownedMaterials;
    this.pelvisBaseY = pelvisBaseY;
    this.clothUniforms = clothUniforms;
    this.visualHooks = visualHooks;
    this.modularBody = modularBody;
  }

  /**
   * Live-apply a `CharacterBodyConfig` (modular head/shoulders/lower-body parts,
   * proportions, material rim brightness, and primary/secondary/accent colors)
   * with ZERO allocations and ZERO shader recompiles.
   */
  public applyBodyConfig(cfg: Readonly<CharacterBodyConfig>): void {
    const mb = this.modularBody;
    if (!mb) return;

    // 1. Toggle modular Head/Helm variants
    const headKeys: readonly BodyHeadVariant[] = ['hood', 'greathelm', 'kasa_hat', 'pointed_cowl', 'crown'];
    for (let i = 0; i < headKeys.length; i++) {
      const k = headKeys[i];
      mb.headGroups[k].visible = k === cfg.head;
    }

    // 2. Toggle modular Shoulder variants
    const shoulderKeys: readonly BodyShoulderVariant[] = [
      'none',
      'cloak_mantle',
      'broad_pauldrons',
      'sode_plates',
      'jagged_shawl',
    ];
    for (let i = 0; i < shoulderKeys.length; i++) {
      const k = shoulderKeys[i];
      const active = k === cfg.shoulders;
      const list = mb.shoulderGroups[k];
      for (let j = 0; j < list.length; j++) {
        list[j].visible = active;
      }
    }

    // 3. Toggle modular Lower Body / Cloak variants
    const lowerKeys: readonly BodyLowerVariant[] = ['tunic', 'flowing_cape', 'hakama_skirt', 'split_robes'];
    for (let i = 0; i < lowerKeys.length; i++) {
      const k = lowerKeys[i];
      const active = k === cfg.lowerBody;
      const list = mb.lowerGroups[k];
      for (let j = 0; j < list.length; j++) {
        list[j].visible = active;
      }
    }

    // 4. Proportions (all in-place scale/position mutations — zero allocations)
    const overall = clamp(cfg.overallScale, 0.75, 1.50);
    const shWidth = clamp(cfg.shoulderWidth, 0.70, 1.60);
    const bulk = clamp(cfg.torsoBulk, 0.70, 1.50);
    const limb = clamp(cfg.limbThickness, 0.70, 1.50);
    const cloakLen = clamp(cfg.cloakLength, 0.50, 1.60);
    const headS = clamp(cfg.headScale, 0.75, 1.35);
    const rimBright = clamp(cfg.armorRimBrightness, 0.50, 1.40);

    this.root.scale.setScalar(overall);
    const shX = mb.baseShoulderWidth * shWidth;
    this.joints.leftShoulder.position.x = -shX;
    this.joints.rightShoulder.position.x = shX;

    const torsoW = mb.baseTorsoWidth * bulk;
    const torsoDepth = 0.85 + (bulk - 0.7) * 0.45;
    for (let i = 0; i < mb.torsoScalables.length; i++) {
      mb.torsoScalables[i].scale.set(torsoW, 1, torsoDepth);
    }

    const waistW = mb.baseWaistWidth * (0.88 + (bulk - 1.0) * 0.55);
    for (let i = 0; i < mb.pelvisScalables.length; i++) {
      mb.pelvisScalables[i].scale.set(waistW, 1, 0.90 + (bulk - 0.7) * 0.35);
    }

    // Scale ONLY limb cylinder/plate meshes in X/Z so weaponMount & torchGroup stay undistorted!
    for (let i = 0; i < mb.limbScalables.length; i++) {
      mb.limbScalables[i].scale.set(limb, 1, limb);
    }

    this.joints.head.scale.setScalar(headS);

    // Cloak & split-robe segment lengths + hinge offsets
    for (let i = 0; i < mb.cloakLengthScalables.length; i++) {
      mb.cloakLengthScalables[i].scale.y = cloakLen;
    }
    this.joints.cloakMid.position.y = -0.33 * cloakLen;
    this.joints.cloakLower.position.y = -0.35 * cloakLen;
    mb.splitLeftMid.position.y = -0.34 * cloakLen;
    mb.splitLeftLow.position.y = -0.36 * cloakLen;
    mb.splitRightMid.position.y = -0.34 * cloakLen;
    mb.splitRightLow.position.y = -0.36 * cloakLen;

    // Subtle hunched stalker posture when combining pointed cowl + jagged shawl
    this.bodyHunchExtra = cfg.head === 'pointed_cowl' && cfg.shoulders === 'jagged_shawl' ? 0.16 : 0;

    // 5. Material rim brightness, velvet sheen, knit weave & colors (in-place updates, zero allocs)
    mb.rimBrightnessUniform.value = rimBright;
    mb.clothMat.color.set(cfg.primaryColor);
    mb.capeMat.color.set(cfg.primaryColor);
    mb.clothUniforms.uVelvetSheenColor.value.set(cfg.capeSheenColor);
    mb.clothUniforms.uCapeFoldDepth.value = clamp(cfg.capeFoldDepth, 0.4, 1.8);
    mb.clothUniforms.uVelvetRimSheen.value = clamp(cfg.velvetRimSheen, 0.0, 1.0);
    mb.clothUniforms.uWeaveStrength.value =
      cfg.capeFinish === 'woven_knit' ? 1.0 : cfg.capeFinish === 'ascii_cloth' ? 0.25 : 0.0;
    mb.clothMat.specular.set(cfg.capeSheenColor);
    mb.capeMat.specular.set(cfg.capeSheenColor);
    mb.leatherMat.color.set(cfg.primaryColor).multiplyScalar(0.55);
    mb.armorMat.color.set(cfg.secondaryColor);
    mb.accentMat.color.set(cfg.accentColor);
  }

  /**
   * Toggle phase-dependent rig visuals across 2-phase and 3-phase bosses (zero allocations):
   * - Blind Gardener (`crescent_shears`): splits twin joined shears into left + right hands in Phase 2 (`phaseIndex >= 1`).
   * - The Ronin (`elongated_odachi`): extends odachi blade length by 1.48x and ignites crimson blade-aura sheath in Phase 2.
   * - Spire Vanguard (`crested_helm` / `winged_longspear`): escalates halo, prism shards, seraph wings & solar spearhead across Phase 0, 1, and 2.
   * - Pale Sovereign (`cracked_crown`): intensifies fractured sundial halo scale & radiance across Phase 0, 1, and 2.
   */
  public setPhaseVisual(phaseIndex: number): void {
    if (phaseIndex === this.currentPhaseVisual) return;
    this.currentPhaseVisual = phaseIndex;
    const isPhase2Plus = phaseIndex >= 1;
    const isPhase3Plus = phaseIndex >= 2;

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
    if (this.visualHooks.haloGroup) {
      const haloScale = isPhase3Plus ? 1.24 : isPhase2Plus ? 1.11 : 1.0;
      this.visualHooks.haloGroup.scale.setScalar(haloScale);
    }
    if (this.visualHooks.sovereignHaloGroup) {
      const sovScale = isPhase3Plus ? 1.24 : isPhase2Plus ? 1.12 : 1.0;
      this.visualHooks.sovereignHaloGroup.scale.setScalar(sovScale);
    }
    if (this.visualHooks.spearHeadMat) {
      // Escalate solar spearhead hue smoothly across Phase 0 -> 1 -> 2 (clamped <= 1.05 luma).
      if (isPhase3Plus) {
        this.visualHooks.spearHeadMat.color.setHex(0xfff4bd);
        this.visualHooks.spearHeadMat.emissive.setHex(0xffe885);
        this.visualHooks.spearHeadMat.emissiveIntensity = 0.88;
      } else if (isPhase2Plus) {
        this.visualHooks.spearHeadMat.color.setHex(0xffe678);
        this.visualHooks.spearHeadMat.emissive.setHex(0xffd85c);
        this.visualHooks.spearHeadMat.emissiveIntensity = 0.74;
      } else {
        this.visualHooks.spearHeadMat.color.setHex(this.style.bladeColor ?? 0xffe066);
        this.visualHooks.spearHeadMat.emissive.setHex(this.style.bladeColor ?? 0xffe066);
        this.visualHooks.spearHeadMat.emissiveIntensity = 0.60;
      }
    }
  }

  /**
   * Drive hierarchical limb animation, state-transition cross-damping, weapon-distinct combat,
   * aerial Valkyrie choreography, orbiting halos, wings, and 3-segment damped cloak physics.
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
    const airHeight = params.airHeight ?? 0;
    const isAirDiving = params.isAirDiving === true;
    const airBlend = airHeight > 0.5 ? smoothstep(0.5, 3.0, airHeight) : 0;

    // Adaptive state-transition cross-damping: eliminates rigid joint pops on any state switch.
    if (state !== this.prevState) {
      if (state === 'parry' || state === 'dash' || state === 'ember_cast') {
        this.stateBlendDuration = 0.075;
      } else if (params.isChainedSwing === true || state === 'ronin_flow') {
        this.stateBlendDuration = 0.088;
      } else if (state === 'slash' || state === 'thrust' || state === 'slam') {
        this.stateBlendDuration = 0.105;
      } else {
        this.stateBlendDuration = 0.155;
      }
      this.stateBlendTime = 0;
      this.prevState = state;
    }
    this.stateBlendTime = Math.min(this.stateBlendDuration, this.stateBlendTime + dt);
    const transT =
      this.stateBlendDuration > 0.001
        ? smoothstep(0, 1, this.stateBlendTime / this.stateBlendDuration)
        : 1;
    const crossScale = 0.44 + 0.56 * transT;

    const j = this.joints;
    const dampActive = 1 - Math.exp(-23.5 * crossScale * dt);
    const dampMed = 1 - Math.exp(-12.5 * crossScale * dt);
    const dampSoft = 1 - Math.exp(-9.2 * crossScale * dt);

    const moving =
      airBlend < 0.15 &&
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
      // Snappy stride cadence scaling smoothly from walk (~8.5) to sprint (~14.0).
      this.stridePhase += dt * (7.4 + clamp(speedRatio, 0, 1.3) * 6.5);
    }

    this.smoothedLegsYaw += (legsYawTarget - this.smoothedLegsYaw) * dampMed;

    const swing = Math.sin(this.stridePhase);
    const cosSwing = Math.cos(this.stridePhase);
    const rb = this.runBlend;

    const baseHunch = (this.style.hunchPitch ?? 0) + this.bodyHunchExtra;
    const isPlayerHeavy2H = params.heavyWeapon === true;
    const isHeavyGreatsword =
      isPlayerHeavy2H ||
      this.style.weaponStyle === 'notched_greatsword' ||
      this.style.weaponStyle === 'greatsword' ||
      this.style.weaponStyle === 'broken_greatsword';
    const isDualWield =
      params.dualWield === true ||
      this.style.weaponStyle === 'twin_sickles' ||
      (this.style.weaponStyle === 'crescent_shears' && this.currentPhaseVisual >= 1);
    const isHoldingTorch = params.holdingTorch === true;

    // ------------------------------------------------------------------
    // 1. LOWER BODY (Pelvis + Hip Roll + Legs + Knees + Ankles)
    // ------------------------------------------------------------------
    const idleBreath = Math.sin(this.elapsed * 2.05);
    const idleSway = Math.sin(this.elapsed * 1.15 + 0.65);
    const bankRoll = clamp(-turnRate * 0.048 * rb, -0.22, 0.22);
    const idleStanceYaw = isPlayerHeavy2H ? -0.18 : isDualWield ? -0.08 : -0.12;
    const idleCrouch = isDualWield ? -0.045 : isPlayerHeavy2H ? -0.025 : 0;

    // Natural double-frequency vertical stride arc + rhythmic hip roll & counter-yaw.
    let pelvisYOffset =
      (idleCrouch + idleBreath * 0.014) * (1 - rb) -
      Math.cos(this.stridePhase * 2) * 0.048 * rb;
    let pelvisYaw =
      this.smoothedLegsYaw + idleStanceYaw * (1 - rb) + swing * 0.14 * rb;
    let pelvisRoll = cosSwing * 0.068 * rb + bankRoll * 0.56 + idleSway * 0.014 * (1 - rb);

    let lHipX = -swing * 0.78 * rb - (isDualWield ? 0.14 : 0.09) * (1 - rb);
    let rHipX = swing * 0.78 * rb + (isDualWield ? 0.16 : 0.11) * (1 - rb);
    const idleKnee = isDualWield ? 0.24 : isPlayerHeavy2H ? 0.18 : 0.14;
    let lKneeX = Math.max(0, Math.sin(this.stridePhase - 0.28)) * 1.16 * rb + idleKnee * (1 - rb);
    let rKneeX = Math.max(0, -Math.sin(this.stridePhase - 0.28)) * 1.16 * rb + idleKnee * (1 - rb);

    // Expressive ankle extension (plantar-flex on push-off, dorsi-flex on heel-strike lift).
    const lPush = Math.max(0, Math.sin(this.stridePhase + 0.55));
    const lLift = Math.max(0, -Math.cos(this.stridePhase - 0.15));
    const rPush = Math.max(0, -Math.sin(this.stridePhase + 0.55));
    const rLift = Math.max(0, Math.cos(this.stridePhase - 0.15));
    let lFootX = (0.36 * lPush - 0.30 * lLift) * rb - 0.05 * (1 - rb);
    let rFootX = (0.36 * rPush - 0.30 * rLift) * rb - 0.05 * (1 - rb);
    let lowerDamp = dampMed;

    if (state === 'dash') {
      // Aerodynamic coiled dash lunge (0..0.72) -> crisp weight-absorbing braking recovery (0.72..1.0).
      if (progress < 0.72) {
        const dashArc = Math.sin((progress / 0.72) * Math.PI);
        pelvisYOffset = -0.15 - dashArc * 0.055;
        pelvisYaw = this.smoothedLegsYaw * 0.45;
        pelvisRoll = clamp(-turnRate * 0.055, -0.24, 0.24);
        lHipX = -0.84 - dashArc * 0.10;
        rHipX = 0.74 + dashArc * 0.12;
        lKneeX = 0.72;
        rKneeX = 0.94;
        lFootX = 0.26;
        rFootX = -0.34;
        lowerDamp = dampActive;
      } else {
        const recU = easeInOutCubic((progress - 0.72) / 0.28);
        pelvisYOffset = lerp(-0.16, -0.05, recU);
        pelvisYaw = lerp(this.smoothedLegsYaw * 0.45, idleStanceYaw, recU);
        pelvisRoll = lerp(clamp(-turnRate * 0.04, -0.18, 0.18), 0, recU);
        lHipX = lerp(-0.84, -0.24, recU);
        rHipX = lerp(0.74, 0.22, recU);
        lKneeX = lerp(0.72, 0.34, recU);
        rKneeX = lerp(0.94, 0.30, recU);
        lFootX = lerp(0.26, -0.10, recU);
        rFootX = lerp(-0.34, -0.08, recU);
        lowerDamp = dampMed;
      }
    } else if (state === 'ronin_flow') {
      // Master-swordsman flowing lower-body stance: hips initiate rotation ahead of torso & blade,
      // then hold through the 45% follow-through settle window before relaxing.
      const dir = params.swingDir ?? 1;
      const step = params.comboStep ?? 0;
      const chained = params.isChainedSwing === true;
      const deepDraw = step >= 2;
      const hipCoil = deepDraw ? 0.34 : 0.28;
      const hipEnd = deepDraw ? 0.38 : 0.32;
      if (progress < 0.25) {
        const u = easeInOutCubic(progress / 0.25);
        const startYaw = chained ? -dir * hipEnd : 0;
        const startDrop = chained ? -0.12 : 0;
        pelvisYaw = lerp(startYaw, -dir * hipCoil, u);
        pelvisRoll = lerp(chained ? -dir * 0.08 : 0, -dir * 0.09, u);
        pelvisYOffset = lerp(startDrop, deepDraw ? -0.17 : -0.11, u);
        lHipX = lerp(chained ? -0.40 : -0.12, deepDraw ? -0.52 : -0.34, u);
        rHipX = lerp(chained ? 0.36 : 0.12, deepDraw ? 0.46 : 0.32, u);
        lKneeX = lerp(chained ? 0.48 : 0.22, deepDraw ? 0.68 : 0.46, u);
        rKneeX = lerp(chained ? 0.44 : 0.22, deepDraw ? 0.62 : 0.42, u);
        lowerDamp = dampMed;
      } else if (progress < 0.68) {
        const rawU = (progress - 0.25) / 0.43;
        const hipU = easeInOutCubic(clamp(rawU * 1.22, 0, 1));
        pelvisYaw = lerp(-dir * hipCoil, dir * hipEnd, hipU);
        pelvisRoll = lerp(-dir * 0.09, dir * 0.10, hipU);
        pelvisYOffset = lerp(deepDraw ? -0.17 : -0.11, -0.14, hipU) - Math.sin(hipU * Math.PI) * 0.04;
        lHipX = lerp(deepDraw ? -0.52 : -0.34, -0.46, hipU);
        rHipX = lerp(deepDraw ? 0.46 : 0.32, 0.44, hipU);
        lKneeX = lerp(deepDraw ? 0.68 : 0.46, 0.54, hipU);
        rKneeX = lerp(deepDraw ? 0.62 : 0.42, 0.50, hipU);
        lowerDamp = dampActive;
      } else {
        // Hold follow-through hip commitment for first 45% of recovery, then relax smoothly.
        const rawR = clamp((progress - 0.68) / 0.32, 0, 1);
        const relaxU = rawR < 0.45 ? 0 : easeInOutCubic((rawR - 0.45) / 0.55);
        const settleOvershoot = rawR < 0.45 ? Math.sin((rawR / 0.45) * Math.PI) * 0.04 : 0;
        pelvisYaw = lerp(dir * (hipEnd + settleOvershoot), 0, relaxU);
        pelvisRoll = lerp(dir * 0.10, 0, relaxU);
        pelvisYOffset = lerp(-0.14, 0, relaxU);
        lHipX = lerp(-0.46, -0.08, relaxU);
        rHipX = lerp(0.44, 0.10, relaxU);
        lKneeX = lerp(0.54, 0.14, relaxU);
        rKneeX = lerp(0.50, 0.14, relaxU);
        lowerDamp = rawR < 0.45 ? dampMed : dampSoft;
      }
      lFootX = -lKneeX * 0.35;
      rFootX = -rKneeX * 0.35;
    } else if (state === 'slash') {
      // Weapon-distinct melee footwork with full-arc hip carry-through and 45% follow-through settle.
      const dir = params.swingDir ?? 1;
      const chained = params.isChainedSwing === true;
      const windEnd = isPlayerHeavy2H ? 0.28 : 0.23;
      const activeEnd = isPlayerHeavy2H ? 0.58 : 0.54;
      const hipCoilMag = isPlayerHeavy2H ? 0.32 : isDualWield ? 0.24 : 0.24;
      const hipEndMag = isPlayerHeavy2H ? 0.36 : isDualWield ? 0.28 : 0.28;
      if (progress < windEnd) {
        const u = easeInOutCubic(progress / windEnd);
        pelvisYaw = lerp(chained ? -dir * hipEndMag : idleStanceYaw, -dir * hipCoilMag, u);
        pelvisRoll = lerp(chained ? -dir * 0.08 : 0, -dir * (isPlayerHeavy2H ? 0.11 : 0.07), u);
        pelvisYOffset = lerp(chained ? -0.11 : idleCrouch, isPlayerHeavy2H ? -0.14 : -0.10, u);
        lHipX = lerp(chained ? -0.36 : -0.10, isPlayerHeavy2H ? -0.38 : -0.28, u);
        rHipX = lerp(chained ? 0.34 : 0.10, isPlayerHeavy2H ? 0.34 : 0.26, u);
        lKneeX = lerp(chained ? 0.44 : idleKnee, isPlayerHeavy2H ? 0.50 : 0.38, u);
        rKneeX = lerp(chained ? 0.40 : idleKnee, isPlayerHeavy2H ? 0.48 : 0.36, u);
        lowerDamp = dampMed;
      } else if (progress < activeEnd) {
        const rawU = (progress - windEnd) / (activeEnd - windEnd);
        const hipU = easeInOutCubic(clamp((rawU + 0.16) / 1.16, 0, 1));
        pelvisYaw = lerp(-dir * hipCoilMag, dir * hipEndMag, hipU);
        pelvisRoll = lerp(-dir * (isPlayerHeavy2H ? 0.11 : 0.07), dir * (isPlayerHeavy2H ? 0.11 : 0.08), hipU);
        pelvisYOffset =
          lerp(isPlayerHeavy2H ? -0.14 : -0.10, isPlayerHeavy2H ? -0.16 : -0.12, hipU) -
          Math.sin(hipU * Math.PI) * 0.032;
        lHipX = lerp(isPlayerHeavy2H ? -0.38 : -0.28, isPlayerHeavy2H ? -0.46 : -0.38, hipU);
        rHipX = lerp(isPlayerHeavy2H ? 0.34 : 0.26, isPlayerHeavy2H ? 0.42 : 0.36, hipU);
        lKneeX = lerp(isPlayerHeavy2H ? 0.50 : 0.38, isPlayerHeavy2H ? 0.56 : 0.46, hipU);
        rKneeX = lerp(isPlayerHeavy2H ? 0.48 : 0.36, isPlayerHeavy2H ? 0.52 : 0.42, hipU);
        lowerDamp = dampActive;
      } else {
        // First 45% of recovery holds the follow-through stance with subtle settle; last 55% relaxes to guard.
        const rawR = clamp((progress - activeEnd) / (1 - activeEnd), 0, 1);
        const relaxU = rawR < 0.45 ? 0 : easeInOutCubic((rawR - 0.45) / 0.55);
        const settleOvershoot = rawR < 0.45 ? Math.sin((rawR / 0.45) * Math.PI) * 0.045 : 0;
        pelvisYaw = lerp(dir * (hipEndMag + settleOvershoot), idleStanceYaw, relaxU);
        pelvisRoll = lerp(dir * (isPlayerHeavy2H ? 0.11 : 0.08), 0, relaxU);
        pelvisYOffset = lerp(isPlayerHeavy2H ? -0.16 : -0.12, idleCrouch, relaxU);
        lHipX = lerp(isPlayerHeavy2H ? -0.46 : -0.38, -0.09, relaxU);
        rHipX = lerp(isPlayerHeavy2H ? 0.42 : 0.36, 0.11, relaxU);
        lKneeX = lerp(isPlayerHeavy2H ? 0.56 : 0.46, idleKnee, relaxU);
        rKneeX = lerp(isPlayerHeavy2H ? 0.52 : 0.42, idleKnee, relaxU);
        lowerDamp = rawR < 0.45 ? dampMed : dampSoft;
      }
      lFootX = -lKneeX * 0.36;
      rFootX = -rKneeX * 0.36;
    } else if (state === 'parry') {
      // Dynamic braced lunge: deep knees bent, planted front boot, coiled hips into the guard line.
      const brace = Math.sin(clamp(progress, 0, 1) * Math.PI);
      pelvisYOffset = -0.10 - brace * 0.025;
      pelvisYaw = -0.26;
      pelvisRoll = -0.06;
      lHipX = -0.36;
      rHipX = 0.32;
      lKneeX = 0.46;
      rKneeX = 0.42;
      lFootX = -0.14;
      rFootX = -0.12;
      lowerDamp = dampActive;
    } else if (state === 'slam') {
      // Overhead leap/heft during windup (0..0.38), crushing drop on impact (0.38..0.70).
      if (progress < 0.38) {
        const u = easeInOutCubic(progress / 0.38);
        pelvisYOffset = lerp(0, 0.12, u);
        pelvisRoll = 0;
        lHipX = -0.20 * u;
        rHipX = 0.24 * u;
        lKneeX = 0.26 * u;
        rKneeX = 0.28 * u;
        lowerDamp = dampMed;
      } else if (progress < 0.70) {
        const u = easeInOutCubic((progress - 0.38) / 0.32);
        pelvisYOffset = lerp(0.12, -0.19, u);
        pelvisRoll = 0;
        lHipX = lerp(-0.20, -0.54, u);
        rHipX = lerp(0.24, 0.46, u);
        lKneeX = lerp(0.26, 0.74, u);
        rKneeX = lerp(0.28, 0.70, u);
        lowerDamp = dampActive;
      } else {
        const u = easeInOutCubic((progress - 0.70) / 0.30);
        pelvisYOffset = lerp(-0.19, 0, u);
        pelvisRoll = 0;
        lHipX = lerp(-0.54, -0.08, u);
        rHipX = lerp(0.46, 0.10, u);
        lKneeX = lerp(0.74, 0.14, u);
        rKneeX = lerp(0.70, 0.14, u);
        lowerDamp = dampSoft;
      }
      lFootX = -lKneeX * 0.35;
      rFootX = -rKneeX * 0.35;
    } else if (state === 'thrust') {
      // Deep fencing/lancer lunge stance during active piercing thrust.
      const dir = params.swingDir ?? 1;
      const chained = params.isChainedSwing === true;
      if (progress < 0.30) {
        const u = easeInOutCubic(progress / 0.30);
        pelvisYOffset = lerp(chained ? -0.10 : 0, -0.09, u);
        pelvisYaw = lerp(chained ? dir * 0.18 : 0, -dir * 0.42, u);
        pelvisRoll = -dir * 0.06 * u;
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
        pelvisRoll = lerp(-dir * 0.06, dir * 0.06, hipU);
        lHipX = lerp(-0.26, -0.74, hipU);
        rHipX = lerp(0.32, 0.66, hipU);
        lKneeX = lerp(0.36, 0.80, hipU);
        rKneeX = lerp(0.42, 0.58, hipU);
        lowerDamp = dampActive;
      } else {
        const u = easeInOutCubic((progress - 0.68) / 0.32);
        pelvisYOffset = lerp(-0.17, 0, u);
        pelvisYaw = lerp(dir * 0.28, 0, u);
        pelvisRoll = lerp(dir * 0.06, 0, u);
        lHipX = lerp(-0.74, -0.08, u);
        rHipX = lerp(0.66, 0.10, u);
        lKneeX = lerp(0.80, 0.14, u);
        rKneeX = lerp(0.58, 0.14, u);
        lowerDamp = dampSoft;
      }
      lFootX = -lKneeX * 0.35;
      rFootX = -rKneeX * 0.35;
    } else if (state === 'spiral_cast') {
      const castBlend =
        progress < 0.28
          ? easeInOutCubic(progress / 0.28)
          : progress > 0.78
            ? 1 - easeInOutCubic((progress - 0.78) / 0.22)
            : 1;
      pelvisYOffset = (-0.05 + Math.sin(this.elapsed * 4.2) * 0.016) * castBlend;
      pelvisRoll = 0;
      lHipX = lerp(-0.08, -0.18, castBlend);
      rHipX = lerp(0.10, 0.18, castBlend);
      lKneeX = lerp(0.14, 0.26, castBlend);
      rKneeX = lerp(0.14, 0.26, castBlend);
      lFootX = -lKneeX * 0.35;
      rFootX = -rKneeX * 0.35;
      lowerDamp = dampSoft;
    } else if (state === 'phase_shift') {
      if (progress < 0.35) {
        const u = easeInOutCubic(progress / 0.35);
        pelvisYOffset = -0.16 * u;
        pelvisRoll = 0;
        lKneeX = lerp(0.14, 0.52, u);
        rKneeX = lerp(0.14, 0.52, u);
      } else {
        const u = easeInOutCubic((progress - 0.35) / 0.65);
        pelvisYOffset = lerp(-0.16, 0.08, u);
        pelvisRoll = 0;
        lKneeX = lerp(0.52, 0.10, u);
        rKneeX = lerp(0.52, 0.10, u);
      }
      lowerDamp = dampMed;
    } else if (state === 'stagger') {
      const recoil = Math.sin(progress * Math.PI);
      pelvisYOffset = -0.08 * recoil;
      pelvisRoll = 0.07 * recoil;
      lHipX = 0.24 * recoil;
      rHipX = -0.18 * recoil;
      lKneeX = 0.14 + 0.24 * recoil;
      rKneeX = 0.14 + 0.18 * recoil;
      lowerDamp = dampSoft;
    } else if (state === 'punish_recover') {
      const hold =
        progress < 0.80
          ? easeInOutCubic(clamp(progress / 0.18, 0, 1))
          : 1 - easeInOutCubic((progress - 0.80) / 0.20);
      const heave = Math.sin(this.elapsed * 3.6) * 0.022 * hold;
      pelvisYOffset = -0.14 * hold + heave;
      pelvisRoll = 0.04 * hold;
      lHipX = -0.18 * hold;
      rHipX = 0.18 * hold;
      lKneeX = 0.14 + 0.30 * hold;
      rKneeX = 0.14 + 0.30 * hold;
      lFootX = -lKneeX * 0.35;
      rFootX = -rKneeX * 0.35;
      lowerDamp = dampSoft;
    }

    // Aerial Valkyrie leg sweep when airborne (`airHeight > 0.5`, e.g. Spire Vanguard Sky-Joust!).
    if (airBlend > 0.01) {
      const airPelvisY = isAirDiving ? -0.06 : 0.04 + Math.sin(this.elapsed * 7.5) * 0.04;
      const airLHip = isAirDiving ? 0.56 : state === 'thrust' ? 0.44 : 0.26;
      const airRHip = isAirDiving ? 0.74 : state === 'thrust' ? 0.64 : 0.38;
      const airLKnee = isAirDiving ? 0.46 : state === 'slam' ? 0.34 : 0.52;
      const airRKnee = isAirDiving ? 0.68 : state === 'slam' ? 0.48 : 0.70;
      pelvisYOffset = lerp(pelvisYOffset, airPelvisY, airBlend);
      pelvisYaw = lerp(pelvisYaw, isAirDiving ? -0.12 : 0, airBlend);
      pelvisRoll = lerp(pelvisRoll, clamp(-turnRate * 0.06, -0.26, 0.26), airBlend);
      lHipX = lerp(lHipX, airLHip, airBlend);
      rHipX = lerp(rHipX, airRHip, airBlend);
      lKneeX = lerp(lKneeX, airLKnee, airBlend);
      rKneeX = lerp(rKneeX, airRKnee, airBlend);
      lFootX = lerp(lFootX, 0.46, airBlend);
      rFootX = lerp(rFootX, 0.54, airBlend);
    }

    this.pelvisYCur += (pelvisYOffset - this.pelvisYCur) * lowerDamp;
    this.pelvisYawCur += (pelvisYaw - this.pelvisYawCur) * lowerDamp;
    this.pelvisRollCur += (pelvisRoll - this.pelvisRollCur) * lowerDamp;
    this.lHipCur += (lHipX - this.lHipCur) * lowerDamp;
    this.rHipCur += (rHipX - this.rHipCur) * lowerDamp;
    this.lKneeCur += (lKneeX - this.lKneeCur) * lowerDamp;
    this.rKneeCur += (rKneeX - this.rKneeCur) * lowerDamp;
    this.lFootCur += (lFootX - this.lFootCur) * lowerDamp;
    this.rFootCur += (rFootX - this.rFootCur) * lowerDamp;

    j.pelvis.position.y = this.pelvisBaseY + this.pelvisYCur;
    j.pelvis.rotation.set(0, this.pelvisYawCur, this.pelvisRollCur);
    j.leftHip.rotation.x = this.lHipCur;
    j.rightHip.rotation.x = this.rHipCur;
    j.leftKnee.rotation.x = this.lKneeCur;
    j.rightKnee.rotation.x = this.rKneeCur;
    j.leftFoot.rotation.x = this.lFootCur;
    j.rightFoot.rotation.x = this.rFootCur;

    // ------------------------------------------------------------------
    // 2. UPPER BODY TARGETS (Torso, Head, Both Arms & Wrists)
    // ------------------------------------------------------------------
    const torsoRiseTarget = idleBreath * 0.015 * (1 - rb) + Math.abs(swing) * 0.008 * rb;
    let tPitch =
      baseHunch +
      (0.04 + idleBreath * 0.024 + (isDualWield ? 0.08 : 0)) * (1 - rb) +
      (0.16 * rb + 0.12 * rb * rb);
    let tYaw = -pelvisYaw * (1 - rb * 0.22) - swing * 0.20 * rb;
    let tRoll = -swing * 0.055 * rb + bankRoll * 0.72 + idleSway * 0.026 * (1 - rb);
    let hPitch = -tPitch * 0.48 + idleBreath * 0.018 * (1 - rb);
    let hYaw = idleSway * 0.052 * (1 - rb) - bankRoll * 0.28;
    let hRoll = -idleSway * 0.032 * (1 - rb) - bankRoll * 0.24;

    // Expressive athletic arm counter-swing + distinct weapon-ready idle/run grips.
    let lsX = swing * 0.70 * rb + (0.06 + idleBreath * 0.03) * (1 - rb);
    let lsY = 0.0;
    let lsZ = 0.14 * (1 - rb) + 0.11 * rb;
    let leX = -Math.max(0, -Math.sin(this.stridePhase - 0.65)) * 0.72 * rb - 0.28;
    let lhX = 0;
    let lhY = 0;
    let lhZ = 0;

    // Right arm carries the blade poised per equipped weapon archetype.
    let rsX = -swing * 0.36 * rb - (isHeavyGreatsword ? 0.08 : 0.20) * (1 - rb) - 0.12 * rb;
    let rsY = isHeavyGreatsword ? -0.24 : -0.14;
    let rsZ = isHeavyGreatsword ? -0.24 : -0.18;
    let reX = (isHeavyGreatsword ? -0.32 : -0.38) - 0.20 * rb;
    let rhX = isHeavyGreatsword ? 0.28 : 0.16 + idleBreath * 0.03 * (1 - rb);
    let rhY = isHeavyGreatsword ? -0.34 : -0.22;
    let rhZ = isHeavyGreatsword ? 0.38 : 0.18;

    if (isHoldingTorch) {
      // Carry the lit torch heroically aloft in front-left, bobbing counter-phase with stride.
      lsX = -0.84 + swing * 0.14 * rb + idleBreath * 0.03 * (1 - rb);
      lsY = -0.16;
      lsZ = 0.26;
      leX = -0.56 - 0.08 * rb;
      lhX = -0.22;
      lhZ = -0.06;
    } else if (isPlayerHeavy2H) {
      // Heroic 2H diagonal guard / shoulder-poised stance: left hand dynamically crosses to support hilt!
      rsX = -0.36 - swing * 0.16 * rb + idleBreath * 0.04 * (1 - rb);
      rsY = -0.12;
      rsZ = -0.18;
      reX = -0.62 - 0.10 * rb;
      rhX = -0.34;
      rhY = -0.28;
      rhZ = 0.56;

      lsX = -0.58 - swing * 0.16 * rb + idleBreath * 0.04 * (1 - rb);
      lsY = -0.54;
      lsZ = -0.14;
      leX = -0.78 - 0.08 * rb;
      lhX = 0.14;
      lhY = 0.36;
      lhZ = -0.18;
    } else if (isDualWield) {
      // Low, coiled predatory dual-sickle stance: both hooks poised wide & razor-ready.
      lsX = -0.26 + swing * 0.38 * rb + idleBreath * 0.04 * (1 - rb);
      lsY = 0.24;
      lsZ = 0.28;
      leX = -0.52 - 0.16 * rb;
      lhX = 0.20;
      lhY = 0.26;
      lhZ = -0.24;

      rsX = -0.26 - swing * 0.38 * rb + idleBreath * 0.04 * (1 - rb);
      rsY = -0.24;
      rsZ = -0.28;
      reX = -0.52 - 0.16 * rb;
      rhX = 0.20;
      rhY = -0.26;
      rhZ = 0.24;
    }

    let poseDamp = dampMed;
    let cloakExtraPitch = 0;
    let cloakExtraYaw = 0;
    let targetTailFlare = 0;
    let targetWingFlare = this.currentPhaseVisual >= 2 ? 0.68 : this.currentPhaseVisual >= 1 ? 0.34 : 0.08;

    if (state === 'dash') {
      // Aerodynamic sprint-dash tuck (0..0.72) -> crisp recovery settle (0.72..1.0).
      const dashHold = progress < 0.72 ? 1.0 : 1 - easeInOutCubic((progress - 0.72) / 0.28);
      tPitch = baseHunch + lerp(0.14, 0.54, dashHold);
      tYaw = -pelvisYaw * 0.55;
      tRoll = clamp(-turnRate * 0.06, -0.24, 0.24) * dashHold;
      hPitch = lerp(-0.10, -0.34, dashHold);
      hYaw = 0;
      hRoll = -tRoll * 0.45;

      if (isHoldingTorch) {
        lsX = lerp(-0.78, -0.44, dashHold);
        lsY = -0.22;
        lsZ = 0.38;
        leX = -0.54;
      } else if (isPlayerHeavy2H) {
        // Tuck heavy greatsword cleanly diagonally across back-hip along dash vector.
        lsX = lerp(-0.56, 0.38, dashHold);
        lsY = lerp(-0.52, -0.24, dashHold);
        lsZ = lerp(-0.12, 0.18, dashHold);
        leX = lerp(-0.74, -0.48, dashHold);
      } else {
        lsX = lerp(0.08, 0.90, dashHold);
        lsY = isDualWield ? 0.24 * dashHold : 0.12 * dashHold;
        lsZ = lerp(0.18, 0.34, dashHold);
        leX = lerp(-0.34, -0.18, dashHold);
        lhX = isDualWield ? 0.42 * dashHold : 0;
      }

      rsX = lerp(-0.20, 0.92, dashHold);
      rsY = lerp(-0.16, -0.24, dashHold);
      rsZ = lerp(-0.20, -0.38, dashHold);
      reX = lerp(-0.36, -0.16, dashHold);
      rhX = lerp(0.18, 0.44, dashHold);
      rhY = -0.34;
      rhZ = isPlayerHeavy2H ? 0.42 : 0.12;
      poseDamp = progress < 0.72 ? dampActive : dampMed;
      cloakExtraPitch =
        (this.style.backAccessory === 'traveler_scarf' || this.style.backAccessory === 'split_haori'
          ? 0.90
          : 0.64) * dashHold;
      targetTailFlare = 1.0 * dashHold;
      targetWingFlare = Math.max(targetWingFlare, 0.65 * dashHold);
    } else if (state === 'ronin_flow') {
      // True 3-stage full-arc master-swordsman carry-through (Coil -115° -> Carry-Through +110° -> 45% Settle Hold).
      const dir = params.swingDir ?? 1;
      const step = params.comboStep ?? 0;
      const chained = params.isChainedSwing === true;
      const reverseDraw = step >= 2;

      // World torso yaw = pelvisYaw + tYaw:
      // Windup: -32° (-0.56 rad), Follow-through: +38° (+0.66 rad).
      // World arm yaw = worldTorsoYaw + rsY (with YXZ Euler order):
      // Windup: -115° (-2.01 rad), Follow-through: +110° (+1.92 rad).
      const coilTorsoYaw = -dir * (reverseDraw ? 0.36 : 0.30);
      const endTorsoYaw = dir * (reverseDraw ? 0.42 : 0.36);
      const coilRsY = -dir * (reverseDraw ? 1.54 : 1.45);
      const endRsY = dir * (reverseDraw ? 1.38 : 1.28);
      const coilRsZ = dir > 0 ? -0.32 : 0.24;
      const endRsZ = dir > 0 ? 0.26 : -0.34;
      const coilRhY = -dir * (reverseDraw ? 0.62 : 0.52);
      const endRhY = dir * (reverseDraw ? 0.66 : 0.58);
      const coilRhZ = -dir * (reverseDraw ? 0.48 : 0.38);
      const endRhZ = dir * (reverseDraw ? 0.52 : 0.44);

      if (progress < 0.25) {
        poseDamp = dampMed;
        const u = easeInOutCubic(progress / 0.25);
        // On chained combos, dir flipped so previous follow-through (+dir_old * 110°) IS -dir * 110°!
        const startTorsoYaw = chained ? -dir * 0.36 : 0;
        const startTorsoPitch = baseHunch + (chained ? 0.245 : 0.08);
        const startRsX = chained ? -1.16 : -0.22;
        const startRsY = chained ? -dir * 1.28 : -0.14;
        const startRsZ = chained ? coilRsZ : -0.18;
        const startReX = chained ? -0.12 : -0.36;
        const startRhX = chained ? 0.86 : 0.16;
        const startRhY = chained ? -dir * 0.58 : -0.22;
        const startRhZ = chained ? -dir * 0.44 : 0.18;

        tPitch = lerp(startTorsoPitch, baseHunch + (reverseDraw ? 0.22 : 0.14), u);
        tYaw = lerp(startTorsoYaw, coilTorsoYaw, u);
        tRoll = lerp(chained ? -dir * 0.14 : 0, -dir * (reverseDraw ? 0.20 : 0.15), u);
        hYaw = lerp(chained ? dir * 0.48 : 0, dir * 0.52, u);

        rsX = lerp(startRsX, reverseDraw ? -1.08 : -1.34, u);
        rsY = lerp(startRsY, coilRsY, u);
        rsZ = lerp(startRsZ, coilRsZ, u);
        reX = lerp(startReX, reverseDraw ? -0.78 : -0.62, u);
        rhX = lerp(startRhX, reverseDraw ? -0.22 : 0.10, u);
        rhY = lerp(startRhY, coilRhY, u);
        rhZ = lerp(startRhZ, coilRhZ, u);

        lsX = lerp(chained ? 0.52 : 0.08, dir > 0 ? -0.66 : 0.48, u);
        lsY = lerp(0, -dir * 0.36, u);
        lsZ = lerp(0.16, 0.38, u);
        leX = lerp(-0.26, -0.78, u);

        cloakExtraPitch = 0.22 * u;
        cloakExtraYaw = -dir * 0.42 * u;
        targetTailFlare = 0.55 + 0.25 * u;
      } else if (progress < 0.68) {
        poseDamp = dampActive;
        const rawU = (progress - 0.25) / 0.43;
        const torsoU = easeInOutCubic(clamp((rawU + 0.14) / 1.14, 0, 1));
        const armU = easeInOutCubic(clamp((rawU - 0.02) / 0.98, 0, 1));
        const wristU = easeInOutCubic(clamp((rawU - 0.06) / 0.94, 0, 1));
        const sweepPeak = Math.sin(armU * Math.PI);

        tPitch = baseHunch + lerp(reverseDraw ? 0.22 : 0.14, reverseDraw ? 0.30 : 0.245, torsoU);
        tYaw = lerp(coilTorsoYaw, endTorsoYaw, torsoU);
        tRoll = lerp(-dir * (reverseDraw ? 0.20 : 0.15), dir * (reverseDraw ? 0.18 : 0.15), torsoU);
        hYaw = lerp(dir * 0.52, -dir * 0.48, torsoU);

        rsX = lerp(reverseDraw ? -1.08 : -1.34, -1.16, armU) - sweepPeak * 0.14;
        rsY = lerp(coilRsY, endRsY, armU);
        rsZ = lerp(coilRsZ, endRsZ, armU);
        reX = lerp(reverseDraw ? -0.78 : -0.62, -0.10, armU);
        rhX = lerp(0.18, 0.88, smoothstep(0.0, 0.55, wristU));
        rhY = lerp(coilRhY, endRhY, wristU);
        rhZ = lerp(coilRhZ, endRhZ, wristU);

        lsX = lerp(dir > 0 ? -0.66 : 0.48, dir > 0 ? 0.58 : -0.54, torsoU);
        lsY = lerp(-dir * 0.36, dir * 0.38, torsoU);
        lsZ = 0.36 + sweepPeak * 0.12;
        leX = lerp(-0.78, -0.26, torsoU);

        cloakExtraPitch = 0.48 * sweepPeak;
        cloakExtraYaw = lerp(-dir * 0.42, dir * 0.66, torsoU);
        targetTailFlare = 0.72 + 0.48 * sweepPeak;
      } else {
        // Recovery settle: hold follow-through (+95°..+110°) with inertial overshoot for first 45%,
        // then smoothly relax to guard over the final 55% ONLY if no chained swing follows.
        const rawR = clamp((progress - 0.68) / 0.32, 0, 1);
        const holdT = clamp(rawR / 0.45, 0, 1);
        const overshoot = rawR < 0.45 ? Math.sin(holdT * Math.PI) * 0.10 : 0;
        const settleDrift = -0.08 * holdT;
        const relaxU = rawR < 0.45 ? 0 : easeInOutCubic((rawR - 0.45) / 0.55);
        poseDamp = rawR < 0.45 ? dampMed : dampSoft;

        const holdYaw = endTorsoYaw + dir * (overshoot * 0.40 + settleDrift * 0.35);
        const holdArmY = endRsY + dir * (overshoot + settleDrift);
        tPitch = baseHunch + lerp((reverseDraw ? 0.30 : 0.245) + overshoot * 0.35, 0.08, relaxU);
        tYaw = lerp(holdYaw, 0, relaxU);
        tRoll = lerp(dir * 0.15, 0, relaxU);
        hYaw = lerp(-dir * 0.48, 0, relaxU);

        rsX = lerp(-1.16 + settleDrift * 0.4, -0.20, relaxU);
        rsY = lerp(holdArmY, -0.14, relaxU);
        rsZ = lerp(endRsZ, -0.18, relaxU);
        reX = lerp(-0.10, -0.36, relaxU);
        rhX = lerp(0.88, 0.16, relaxU);
        rhY = lerp(endRhY + dir * overshoot * 0.5, -0.22, relaxU);
        rhZ = lerp(endRhZ, 0.18, relaxU);

        lsX = lerp(dir > 0 ? 0.58 : -0.54, 0.08, relaxU);
        lsY = lerp(dir * 0.38, 0, relaxU);
        lsZ = lerp(0.36, 0.14, relaxU);
        leX = lerp(-0.26, -0.24, relaxU);
        cloakExtraYaw = lerp(dir * 0.56, 0, relaxU);
        targetTailFlare = lerp(0.55, 0, relaxU);
      }
    } else if (state === 'slash') {
      // Universal 3-stage full-arc melee carry-through (Coil -115° -> Carry-Through +110° -> 45% Settle Hold)
      // shared across Player (1H, 2H, Dual), all regular enemies, and all 5 bosses!
      const dir = params.swingDir ?? 1;
      const chained = params.isChainedSwing === true;
      const windEnd = isPlayerHeavy2H ? 0.28 : 0.23;
      const activeEnd = isPlayerHeavy2H ? 0.58 : 0.54;

      if (isPlayerHeavy2H) {
        // HEAVY 2H GREATSWORD: full -115° coil -> explosive +110° cleave across body (+15° forward lean)
        // -> weighty 45% inertial follow-through settle, launching directly from follow-through on chains!
        const coilTorsoYaw = -dir * 0.30; // + pelvis (-0.32) = -0.62 rad (-35°)
        const endTorsoYaw = dir * 0.36;   // + pelvis (+0.36) = +0.72 rad (+41°)
        const coilRsY = -dir * 1.44;      // total arm world yaw ≈ -118°
        const endRsY = dir * 1.24;        // total arm world yaw ≈ +112°
        const coilRsZ = dir > 0 ? -0.34 : 0.26;
        const endRsZ = dir > 0 ? 0.28 : -0.34;

        if (progress < windEnd) {
          poseDamp = dampMed;
          const u = easeInOutCubic(progress / windEnd);
          const startTY = chained ? -dir * 0.36 : 0;
          const startTP = baseHunch + (chained ? 0.26 : 0.10);
          const startRsX = chained ? -1.14 : -0.36;
          const startRsY = chained ? -dir * 1.24 : -0.12;
          const startRsZ = chained ? coilRsZ : -0.18;
          const startReX = chained ? -0.12 : -0.62;
          const startRhX = chained ? 0.90 : -0.34;
          const startRhY = chained ? -dir * 0.62 : -0.28;
          const startRhZ = chained ? -dir * 0.44 : 0.56;

          tPitch = lerp(startTP, baseHunch + 0.16, u);
          tYaw = lerp(startTY, coilTorsoYaw, u);
          tRoll = lerp(chained ? -dir * 0.18 : 0, -dir * 0.22, u); // Rear shoulder dip
          hYaw = lerp(chained ? dir * 0.50 : 0, dir * 0.56, u);
          hRoll = -dir * 0.10 * u;

          rsX = lerp(startRsX, -1.44, u);
          rsY = lerp(startRsY, coilRsY, u);
          rsZ = lerp(startRsZ, coilRsZ, u);
          reX = lerp(startReX, -0.74, u);
          rhX = lerp(startRhX, -0.18, u);
          rhY = lerp(startRhY, -dir * 0.58, u);
          rhZ = lerp(startRhZ, -dir * 0.42, u);

          // Left support hand tracks the heavy hilt into the coil!
          lsX = lerp(chained ? -1.04 : -0.58, -1.28, u);
          lsY = lerp(chained ? -dir * 1.05 : -0.54, dir > 0 ? -1.24 : 0.92, u);
          lsZ = lerp(-0.14, dir > 0 ? -0.24 : 0.28, u);
          leX = lerp(chained ? -0.32 : -0.78, -0.84, u);
          lhX = lerp(0.14, -0.16, u);
          lhY = lerp(0.36, 0.48, u);

          cloakExtraPitch = 0.18 * u;
          cloakExtraYaw = -dir * 0.46 * u;
          targetTailFlare = 0.42 * u;
        } else if (progress < activeEnd) {
          poseDamp = dampActive;
          const rawU = (progress - windEnd) / (activeEnd - windEnd);
          const torsoU = easeInOutCubic(clamp((rawU + 0.16) / 1.16, 0, 1));
          const armU = easeInOutCubic(clamp((rawU - 0.04) / 0.96, 0, 1));
          const wristU = easeInOutCubic(clamp((rawU - 0.08) / 0.92, 0, 1));
          const sweepPeak = Math.sin(armU * Math.PI);

          tPitch = baseHunch + lerp(0.16, 0.27, torsoU); // +15.5° committed forward strike lean
          tYaw = lerp(coilTorsoYaw, endTorsoYaw, torsoU);
          tRoll = lerp(-dir * 0.22, dir * 0.20, torsoU);
          hYaw = lerp(dir * 0.56, -dir * 0.54, torsoU);
          hRoll = lerp(-dir * 0.10, dir * 0.09, torsoU);

          rsX = lerp(-1.44, -1.14, armU) - sweepPeak * 0.16;
          rsY = lerp(coilRsY, endRsY, armU);
          rsZ = lerp(coilRsZ, endRsZ, armU);
          reX = lerp(-0.74, -0.10, armU);
          rhX = lerp(0.24, 0.92, smoothstep(0.0, 0.60, wristU));
          rhY = lerp(-dir * 0.58, dir * 0.62, wristU);
          rhZ = lerp(-dir * 0.42, dir * 0.46, wristU);

          // Left support arm carries all the way across with the hilt!
          lsX = lerp(-1.28, -1.04, armU) - sweepPeak * 0.10;
          lsY = lerp(dir > 0 ? -1.24 : 0.92, dir > 0 ? 1.02 : -1.12, armU);
          lsZ = lerp(dir > 0 ? -0.24 : 0.28, dir > 0 ? 0.28 : -0.24, armU);
          leX = lerp(-0.84, -0.30, armU);
          lhX = lerp(-0.16, 0.36, wristU);
          lhY = lerp(0.48, -0.22, wristU);

          cloakExtraPitch = 0.54 * sweepPeak;
          cloakExtraYaw = lerp(-dir * 0.46, dir * 0.72, torsoU);
          targetTailFlare = 0.95 * sweepPeak;
        } else {
          // Weighty 45% follow-through settle hold with inertial overshoot before relaxing to 2H guard.
          const rawR = clamp((progress - activeEnd) / (1 - activeEnd), 0, 1);
          const holdT = clamp(rawR / 0.45, 0, 1);
          const overshoot = rawR < 0.45 ? Math.sin(holdT * Math.PI) * 0.13 : 0;
          const settleDrift = -0.09 * holdT;
          const relaxU = rawR < 0.45 ? 0 : easeInOutCubic((rawR - 0.45) / 0.55);
          poseDamp = rawR < 0.45 ? dampMed : dampSoft;

          tPitch = baseHunch + lerp(0.27 + overshoot * 0.45, 0.08, relaxU);
          tYaw = lerp(endTorsoYaw + dir * (overshoot * 0.45 + settleDrift * 0.35), 0, relaxU);
          tRoll = lerp(dir * (0.20 + overshoot * 0.4), 0, relaxU);
          hYaw = lerp(-dir * 0.54, 0, relaxU);
          hRoll = lerp(dir * 0.09, 0, relaxU);

          rsX = lerp(-1.14 + settleDrift * 0.5, -0.36, relaxU);
          rsY = lerp(endRsY + dir * (overshoot + settleDrift), -0.12, relaxU);
          rsZ = lerp(endRsZ, -0.18, relaxU);
          reX = lerp(-0.10, -0.62, relaxU);
          rhX = lerp(0.92, -0.34, relaxU);
          rhY = lerp(dir * (0.62 + overshoot * 0.5), -0.28, relaxU);
          rhZ = lerp(dir * 0.46, 0.56, relaxU);

          lsX = lerp(-1.04, -0.58, relaxU);
          lsY = lerp((dir > 0 ? 1.02 : -1.12) + dir * overshoot * 0.6, -0.54, relaxU);
          lsZ = lerp(dir > 0 ? 0.28 : -0.24, -0.14, relaxU);
          leX = lerp(-0.30, -0.78, relaxU);
          lhX = lerp(0.36, 0.14, relaxU);
          lhY = lerp(-0.22, 0.36, relaxU);
          cloakExtraYaw = lerp(dir * 0.66, 0, relaxU);
        }
      } else if (isDualWield) {
        // AGILE DUAL-WIELD TWIN SICKLES / SPLIT SHEARS:
        // True -115° -> +110° full-arc cross-body sweeps alternating right (+1) and left (-1) + 45% settle!
        const coilTorsoYaw = -dir * 0.32; // + pelvis (-0.24) = -0.56 rad (-32°)
        const endTorsoYaw = dir * 0.38;   // + pelvis (+0.28) = +0.66 rad (+38°)
        if (progress < windEnd) {
          poseDamp = dampMed;
          const u = easeInOutCubic(progress / windEnd);
          const startTY = chained ? -dir * 0.38 : 0;
          tPitch = baseHunch + lerp(chained ? 0.245 : 0.12, 0.16, u);
          tYaw = lerp(startTY, coilTorsoYaw, u);
          tRoll = lerp(chained ? -dir * 0.14 : 0, -dir * 0.16, u);
          hYaw = lerp(chained ? dir * 0.44 : 0, dir * 0.48, u);

          if (dir > 0) {
            rsX = lerp(chained ? -1.06 : -0.26, -1.32, u);
            rsY = lerp(chained ? -0.92 : -0.24, -1.45, u);
            rsZ = lerp(-0.28, -0.32, u);
            reX = lerp(-0.52, -0.68, u);
            rhX = lerp(0.20, -0.12, u);
            rhY = lerp(-0.26, -0.58, u);
            rhZ = lerp(0.24, -0.42, u);

            lsX = lerp(chained ? -1.16 : -0.26, 0.24, u);
            lsY = lerp(chained ? -1.26 : 0.24, -0.46, u);
            lsZ = lerp(0.28, 0.36, u);
            leX = lerp(-0.52, -0.82, u);
            lhX = lerp(0.20, 0.36, u);
            lhY = lerp(0.26, 0.40, u);
            lhZ = lerp(-0.24, -0.34, u);
          } else {
            lsX = lerp(chained ? -1.06 : -0.26, -1.32, u);
            lsY = lerp(chained ? 0.92 : 0.24, 1.45, u);
            lsZ = lerp(0.28, 0.32, u);
            leX = lerp(-0.52, -0.68, u);
            lhX = lerp(0.20, -0.12, u);
            lhY = lerp(0.26, 0.58, u);
            lhZ = lerp(-0.24, 0.42, u);

            rsX = lerp(chained ? -1.16 : -0.26, 0.24, u);
            rsY = lerp(chained ? 1.26 : -0.24, 0.46, u);
            rsZ = lerp(-0.28, -0.36, u);
            reX = lerp(-0.52, -0.82, u);
            rhX = lerp(0.20, 0.36, u);
            rhY = lerp(-0.26, -0.40, u);
            rhZ = lerp(0.24, 0.34, u);
          }
          cloakExtraYaw = -dir * 0.38 * u;
          targetTailFlare = 0.48 * u;
        } else if (progress < activeEnd) {
          poseDamp = dampActive;
          const rawU = (progress - windEnd) / (activeEnd - windEnd);
          const torsoU = easeInOutCubic(clamp((rawU + 0.14) / 1.14, 0, 1));
          const armU = easeInOutCubic(clamp((rawU - 0.02) / 0.98, 0, 1));
          const sweepPeak = Math.sin(armU * Math.PI);

          tPitch = baseHunch + lerp(0.16, 0.245, torsoU); // +14° strike lean
          tYaw = lerp(coilTorsoYaw, endTorsoYaw, torsoU);
          tRoll = lerp(-dir * 0.16, dir * 0.16, torsoU);
          hYaw = lerp(dir * 0.48, -dir * 0.46, torsoU);

          if (dir > 0) {
            rsX = lerp(-1.32, -1.16, armU) - sweepPeak * 0.14;
            rsY = lerp(-1.45, 1.26, armU);
            rsZ = lerp(-0.32, 0.24, armU);
            reX = lerp(-0.68, -0.10, armU);
            rhX = lerp(0.22, 0.88, smoothstep(0, 0.55, armU));
            rhY = lerp(-0.58, 0.62, armU);
            rhZ = lerp(-0.42, 0.44, armU);

            lsX = lerp(0.24, -0.78, armU);
            lsY = lerp(-0.46, -0.72, armU);
            lsZ = lerp(0.36, 0.16, armU);
            leX = lerp(-0.82, -0.48, armU);
            lhX = lerp(0.36, 0.54, armU);
            lhY = lerp(0.40, -0.32, armU);
            lhZ = lerp(-0.34, -0.16, armU);
          } else {
            lsX = lerp(-1.32, -1.16, armU) - sweepPeak * 0.14;
            lsY = lerp(1.45, -1.26, armU);
            lsZ = lerp(0.32, -0.24, armU);
            leX = lerp(-0.68, -0.10, armU);
            lhX = lerp(0.22, 0.88, smoothstep(0, 0.55, armU));
            lhY = lerp(0.58, -0.62, armU);
            lhZ = lerp(0.42, -0.44, armU);

            rsX = lerp(0.24, -0.78, armU);
            rsY = lerp(0.46, 0.72, armU);
            rsZ = lerp(-0.36, -0.16, armU);
            reX = lerp(-0.82, -0.48, armU);
            rhX = lerp(0.36, 0.54, armU);
            rhY = lerp(-0.40, 0.32, armU);
            rhZ = lerp(0.34, 0.16, armU);
          }
          cloakExtraPitch = 0.38 * sweepPeak;
          cloakExtraYaw = lerp(-dir * 0.38, dir * 0.56, torsoU);
          targetTailFlare = 0.85 * sweepPeak;
        } else {
          // Hold follow-through for first 45% of recovery with inertial settle, then relax to dual guard.
          const rawR = clamp((progress - activeEnd) / (1 - activeEnd), 0, 1);
          const holdT = clamp(rawR / 0.45, 0, 1);
          const overshoot = rawR < 0.45 ? Math.sin(holdT * Math.PI) * 0.10 : 0;
          const settleDrift = -0.07 * holdT;
          const relaxU = rawR < 0.45 ? 0 : easeInOutCubic((rawR - 0.45) / 0.55);
          poseDamp = rawR < 0.45 ? dampMed : dampSoft;

          tPitch = baseHunch + lerp(0.245 + overshoot * 0.3, 0.12, relaxU);
          tYaw = lerp(endTorsoYaw + dir * (overshoot * 0.4 + settleDrift * 0.3), 0, relaxU);
          tRoll = lerp(dir * 0.16, 0, relaxU);
          hYaw = lerp(-dir * 0.46, 0, relaxU);

          const rStartX = dir > 0 ? -1.16 : -0.78;
          const rStartY = dir > 0 ? 1.26 + overshoot + settleDrift : 0.72;
          const rStartZ = dir > 0 ? 0.24 : -0.16;
          const lStartX = dir > 0 ? -0.78 : -1.16;
          const lStartY = dir > 0 ? -0.72 : -(1.26 + overshoot + settleDrift);
          const lStartZ = dir > 0 ? 0.16 : -0.24;

          rsX = lerp(rStartX, -0.26, relaxU);
          rsY = lerp(rStartY, -0.24, relaxU);
          rsZ = lerp(rStartZ, -0.28, relaxU);
          reX = lerp(dir > 0 ? -0.10 : -0.48, -0.52, relaxU);
          rhX = lerp(dir > 0 ? 0.88 : 0.54, 0.20, relaxU);
          rhY = lerp(dir > 0 ? 0.62 : 0.32, -0.26, relaxU);
          rhZ = lerp(dir > 0 ? 0.44 : 0.16, 0.24, relaxU);

          lsX = lerp(lStartX, -0.26, relaxU);
          lsY = lerp(lStartY, 0.24, relaxU);
          lsZ = lerp(lStartZ, 0.28, relaxU);
          leX = lerp(dir > 0 ? -0.48 : -0.10, -0.52, relaxU);
          lhX = lerp(dir > 0 ? 0.54 : 0.88, 0.20, relaxU);
          lhY = lerp(dir > 0 ? -0.32 : -0.62, 0.26, relaxU);
          lhZ = lerp(dir > 0 ? -0.16 : -0.44, -0.24, relaxU);
          cloakExtraYaw = lerp(dir * 0.52, 0, relaxU);
        }
      } else {
        // STANDARD 1H BLADE / ALL REGULAR ENEMIES / ALL BOSSES:
        // Stage 1 (Coil): arm draws back to -115°, torso counter-rotates -32°, rear shoulder dips.
        // Stage 2 (Carry-Through): whips past 0° all the way to +110°, torso +38° yaw & +14° forward lean.
        // Stage 3 (Settle): holds +95°..+110° with inertial overshoot for first 45% of recovery,
        //   then relaxes smoothly ONLY if no chained swing follows; chained combos launch directly
        //   from previous follow-through (+110° -> -110°) for continuous figure-eight swordsmanship!
        const coilTorsoYaw = -dir * 0.32; // + pelvis (-0.24) = -0.56 rad (-32°)
        const endTorsoYaw = dir * 0.38;   // + pelvis (+0.28) = +0.66 rad (+38°)
        const coilRsY = -dir * 1.45;      // + worldTorso (-0.56) = -2.01 rad (-115°)
        const endRsY = dir * 1.26;        // + worldTorso (+0.66) = +1.92 rad (+110°)
        const coilRsZ = dir > 0 ? -0.30 : 0.22;
        const endRsZ = dir > 0 ? 0.24 : -0.30;
        const coilRhY = -dir * 0.54;
        const endRhY = dir * 0.58;
        const coilRhZ = -dir * 0.40;
        const endRhZ = dir * 0.44;

        if (progress < 0.23) {
          poseDamp = dampMed;
          const u = easeInOutCubic(progress / 0.23);
          const startTorsoYaw = chained ? -dir * 0.38 : 0;
          const startTorsoPitch = baseHunch + (chained ? 0.245 : 0.08);
          const startRsX = chained ? -1.16 : -0.22;
          const startRsY = chained ? -dir * 1.26 : -0.14;
          const startRsZ = chained ? coilRsZ : -0.18;
          const startReX = chained ? -0.10 : -0.36;
          const startRhX = chained ? 0.86 : 0.16;
          const startRhY = chained ? -dir * 0.58 : -0.22;
          const startRhZ = chained ? -dir * 0.44 : 0.18;

          tPitch = lerp(startTorsoPitch, baseHunch + 0.12, u);
          tYaw = lerp(startTorsoYaw, coilTorsoYaw, u);
          tRoll = lerp(chained ? -dir * 0.14 : 0, -dir * 0.15, u); // Rear shoulder dip
          hYaw = lerp(chained ? dir * 0.46 : 0, dir * 0.50, u);

          rsX = lerp(startRsX, -1.32, u);
          rsY = lerp(startRsY, coilRsY, u);
          rsZ = lerp(startRsZ, coilRsZ, u);
          reX = lerp(startReX, -0.66, u);
          rhX = lerp(startRhX, -0.16, u);
          rhY = lerp(startRhY, coilRhY, u);
          rhZ = lerp(startRhZ, coilRhZ, u);

          if (isHoldingTorch) {
            lsX = -0.72;
            lsY = -0.20;
            lsZ = 0.34;
            leX = -0.54;
            lhX = -0.22;
          } else {
            lsX = lerp(chained ? 0.54 : 0.08, dir > 0 ? -0.62 : 0.48, u);
            lsY = lerp(0, -dir * 0.32, u);
            lsZ = lerp(0.14, 0.40, u);
            leX = lerp(-0.24, -0.74, u);
          }
          cloakExtraYaw = -dir * 0.38 * u;
          targetTailFlare = 0.45 * u;
        } else if (progress < 0.54) {
          poseDamp = dampActive;
          const rawU = (progress - 0.23) / 0.31;
          const torsoU = easeInOutCubic(clamp((rawU + 0.14) / 1.14, 0, 1));
          const armU = easeInOutCubic(clamp((rawU - 0.02) / 0.98, 0, 1));
          const wristU = easeInOutCubic(clamp((rawU - 0.06) / 0.94, 0, 1));
          const sweepPeak = Math.sin(armU * Math.PI);

          tPitch = baseHunch + lerp(0.12, 0.245, torsoU); // +14° committed forward lean into strike
          tYaw = lerp(coilTorsoYaw, endTorsoYaw, torsoU);
          tRoll = lerp(-dir * 0.15, dir * 0.15, torsoU);
          hYaw = lerp(dir * 0.50, -dir * 0.48, torsoU);

          rsX = lerp(-1.32, -1.16, armU) - sweepPeak * 0.12;
          rsY = lerp(coilRsY, endRsY, armU);
          rsZ = lerp(coilRsZ, endRsZ, armU);
          reX = lerp(-0.66, -0.10, armU);
          rhX = lerp(0.24, 0.86, smoothstep(0.0, 0.55, wristU));
          rhY = lerp(coilRhY, endRhY, wristU);
          rhZ = lerp(coilRhZ, endRhZ, wristU);

          if (isHoldingTorch) {
            lsX = -0.64;
            lsY = -0.22;
            lsZ = 0.38;
            leX = -0.52;
            lhX = -0.22;
          } else {
            lsX = lerp(dir > 0 ? -0.62 : 0.48, dir > 0 ? 0.62 : -0.54, torsoU);
            lsY = lerp(-dir * 0.32, dir * 0.34, torsoU);
            lsZ = lerp(0.40, 0.34, torsoU);
            leX = lerp(-0.74, -0.28, torsoU);
          }
          cloakExtraPitch = 0.38 * sweepPeak;
          cloakExtraYaw = lerp(-dir * 0.38, dir * 0.58, torsoU);
          targetTailFlare = 0.85 * sweepPeak;
        } else {
          // Hold follow-through (+95°..+110°) with inertial overshoot/settle for first 45% of recovery;
          // smoothly relax back to guard over remaining 55% ONLY if no chained swing follows.
          const rawR = clamp((progress - 0.54) / 0.46, 0, 1);
          const holdT = clamp(rawR / 0.45, 0, 1);
          const overshoot = rawR < 0.45 ? Math.sin(holdT * Math.PI) * 0.11 : 0;
          const settleDrift = -0.08 * holdT;
          const relaxU = rawR < 0.45 ? 0 : easeInOutCubic((rawR - 0.45) / 0.55);
          poseDamp = rawR < 0.45 ? dampMed : dampSoft;

          const holdTorsoYaw = endTorsoYaw + dir * (overshoot * 0.40 + settleDrift * 0.35);
          const holdArmY = endRsY + dir * (overshoot + settleDrift);
          tPitch = baseHunch + lerp(0.245 + overshoot * 0.35, 0.08, relaxU);
          tYaw = lerp(holdTorsoYaw, 0.0, relaxU);
          tRoll = lerp(dir * 0.15, 0.0, relaxU);
          hYaw = lerp(-dir * 0.48, 0.0, relaxU);

          rsX = lerp(-1.16 + settleDrift * 0.45, -0.20, relaxU);
          rsY = lerp(holdArmY, -0.14, relaxU);
          rsZ = lerp(endRsZ, -0.18, relaxU);
          reX = lerp(-0.10, -0.36, relaxU);
          rhX = lerp(0.86, 0.16, relaxU);
          rhY = lerp(endRhY + dir * overshoot * 0.5, -0.22, relaxU);
          rhZ = lerp(endRhZ, 0.18, relaxU);

          if (isHoldingTorch) {
            lsX = lerp(-0.64, -0.84, relaxU);
            lsY = lerp(-0.22, -0.16, relaxU);
            lsZ = lerp(0.38, 0.26, relaxU);
            leX = lerp(-0.52, -0.56, relaxU);
            lhX = -0.22;
          } else {
            lsX = lerp(dir > 0 ? 0.62 : -0.54, 0.08, relaxU);
            lsY = lerp(dir * 0.34, 0, relaxU);
            lsZ = lerp(0.34, 0.14, relaxU);
            leX = lerp(-0.28, -0.24, relaxU);
          }
          cloakExtraYaw = lerp(dir * 0.52, 0.0, relaxU);
        }
      }
    } else if (state === 'thrust') {
      // Fluid piercing spear/blade thrust with S-curve easing, torso-lead torque, and alternating cadence.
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
        targetWingFlare = Math.max(targetWingFlare, 0.45 * u);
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
        targetWingFlare = Math.max(targetWingFlare, 0.78 * Math.sin(armU * Math.PI));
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
        targetWingFlare = Math.max(targetWingFlare, 0.85 * u);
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
        targetWingFlare = Math.max(targetWingFlare, 0.72 * Math.sin(armU * Math.PI));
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
      targetWingFlare = Math.max(targetWingFlare, 0.88 * raiseBlend);
    } else if (state === 'ember_cast') {
      // Punchy athletic forward snap of off-hand palm/lance focus with trailing cloak kick while legs stride smoothly!
      poseDamp = dampActive;
      const snap = Math.sin(clamp(progress, 0, 1) * Math.PI);
      tPitch = baseHunch + 0.18 * snap + 0.15 * rb;
      tYaw = -pelvisYaw * 0.45 - 0.34 * snap;
      tRoll = -0.08 * snap + bankRoll * 0.55;
      hYaw = 0.28 * snap;

      lsX = lerp(isHoldingTorch ? -0.84 : -0.12, -1.60, snap);
      lsY = lerp(isHoldingTorch ? -0.16 : 0.0, 0.18, snap);
      lsZ = lerp(0.24, 0.06, snap);
      leX = lerp(-0.52, -0.04, snap);
      lhX = lerp(isHoldingTorch ? -0.22 : 0, -0.44, snap);
      lhZ = 0.14 * snap;

      rsX = lerp(isPlayerHeavy2H ? -0.36 : -0.22, 0.34, snap);
      rsY = lerp(-0.14, -0.38, snap);
      rsZ = lerp(-0.18, -0.36, snap);
      reX = lerp(-0.36, -0.48, snap);
      cloakExtraPitch = 0.34 * snap;
      cloakExtraYaw = -0.34 * snap;
    } else if (state === 'phase_shift') {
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
        targetWingFlare = Math.max(0.05, lerp(targetWingFlare, 0.05, u));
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
        cloakExtraPitch = 0.82 * Math.sin(u * Math.PI);
        targetTailFlare = 0.92 * Math.sin(u * Math.PI);
        targetWingFlare = 1.0;
      }
    } else if (state === 'parry') {
      // Dynamic braced lunge with weapon snapped firmly across chest + subtle steel-tension vibration brace!
      poseDamp = dampActive;
      const brace = Math.sin(clamp(progress, 0, 1) * Math.PI);
      const vib = Math.sin(this.elapsed * 58.0) * 0.028 * brace;
      tPitch = 0.14 + brace * 0.08;
      tYaw = -pelvisYaw + 0.24;
      tRoll = -0.09 + vib * 0.4;
      hPitch = -0.10;
      hYaw = -0.18;

      if (isDualWield) {
        // Crossed twin-sickle X-guard braced crisply in front of chest!
        rsX = -1.14 + vib;
        rsY = 0.64;
        rsZ = 0.14;
        reX = -0.96;
        rhX = -0.22;
        rhY = 0.52;
        rhZ = 0.88 + vib;

        lsX = -1.14 - vib;
        lsY = -0.64;
        lsZ = -0.14;
        leX = -0.96;
        lhX = -0.22;
        lhY = -0.52;
        lhZ = -0.88 - vib;
      } else if (isPlayerHeavy2H) {
        // Broad two-handed fortress guard across torso!
        rsX = -1.18 + vib;
        rsY = 0.44;
        rsZ = 0.06;
        reX = -0.84;
        rhX = -0.34;
        rhY = 0.36;
        rhZ = 1.04 + vib;

        lsX = -1.04 - vib;
        lsY = -0.58;
        lsZ = -0.16;
        leX = -0.94;
        lhX = 0.12;
        lhY = 0.40;
      } else {
        rsX = -1.10 + vib;
        rsY = 0.58;
        rsZ = 0.12;
        reX = -0.94;
        rhX = -0.26;
        rhY = 0.50;
        rhZ = 0.94 + vib;

        if (isHoldingTorch) {
          lsX = -0.74;
          lsY = -0.24;
          lsZ = 0.42;
          leX = -0.58;
          lhX = -0.20;
        } else {
          lsX = -0.90;
          lsY = -0.44;
          lsZ = -0.08;
          leX = -0.98;
        }
      }
      cloakExtraPitch = 0.18 * brace;
    } else if (state === 'stagger') {
      poseDamp = dampMed;
      const recoil = Math.sin(clamp(progress, 0, 1) * Math.PI);
      tPitch = -0.36 * recoil;
      tYaw = -pelvisYaw;
      tRoll = 0.09 * recoil;
      hPitch = -0.26 * recoil;
      hRoll = 0.08 * recoil;

      lsX = -0.48 * recoil;
      lsZ = 0.88 * recoil;
      leX = -0.18;
      rsX = -0.44 * recoil;
      rsY = -0.26 * recoil;
      rsZ = -0.90 * recoil;
      reX = -0.18;
      cloakExtraPitch = -0.14 * recoil;
      targetWingFlare = Math.max(0.05, targetWingFlare * (1 - recoil * 0.65));
    } else if (state === 'punish_recover') {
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
      rhX = lerp(0.16, 0.86, hold);
      rhY = lerp(-0.22, -0.06, hold);
      rhZ = lerp(0.18, 0.30, hold);

      lsX = lerp(0.08, 0.30, hold);
      lsY = 0;
      lsZ = lerp(0.14, 0.28, hold);
      leX = lerp(-0.24, -0.10, hold);
      cloakExtraPitch = -0.10 * hold;
    }

    // Dramatic airborne Valkyrie joust choreography (`airHeight > 0.5`, Spire Vanguard / Sovereign Sky-Joust!).
    if (airBlend > 0.01) {
      if (isAirDiving) {
        // Steep plunging Valkyrie spear dive: torso & winged spear aimed fiercely along dive vector!
        tPitch = lerp(tPitch, 0.86, airBlend);
        tYaw = lerp(tYaw, 0.14, airBlend);
        tRoll = lerp(tRoll, -0.06, airBlend);
        hPitch = lerp(hPitch, -0.44, airBlend);
        hYaw = lerp(hYaw, -0.12, airBlend);
        rsX = lerp(rsX, -1.56, airBlend);
        rsY = lerp(rsY, 0.08, airBlend);
        rsZ = lerp(rsZ, -0.08, airBlend);
        reX = lerp(reX, -0.04, airBlend);
        rhX = lerp(rhX, 0.72, airBlend);
        rhY = lerp(rhY, 0, airBlend);
        rhZ = lerp(rhZ, 0, airBlend);
        lsX = lerp(lsX, 0.98, airBlend);
        lsY = lerp(lsY, 0.16, airBlend);
        lsZ = lerp(lsZ, 0.48, airBlend);
        leX = lerp(leX, -0.18, airBlend);
        cloakExtraPitch = Math.max(cloakExtraPitch, 1.05 * airBlend);
        targetWingFlare = 1.0;
      } else if (state === 'thrust') {
        // High-speed horizontal Sky-Joust pass across the terrace!
        tPitch = lerp(tPitch, 0.62, airBlend);
        hPitch = lerp(hPitch, -0.32, airBlend);
        rsX = lerp(rsX, -1.32, airBlend);
        rsY = lerp(rsY, 0.06, airBlend);
        rsZ = lerp(rsZ, -0.10, airBlend);
        reX = lerp(reX, -0.06, airBlend);
        rhX = lerp(rhX, 0.80, airBlend);
        lsX = lerp(lsX, 0.88, airBlend);
        lsZ = lerp(lsZ, 0.42, airBlend);
        cloakExtraPitch = Math.max(cloakExtraPitch, 0.92 * airBlend);
        targetWingFlare = 1.0;
      } else if (state === 'slam') {
        // Hovering celestial judgment pause before the plunge!
        tPitch = lerp(tPitch, -0.16, airBlend);
        hPitch = lerp(hPitch, 0.24, airBlend);
        rsX = lerp(rsX, -2.35, airBlend);
        rsZ = lerp(rsZ, -0.34, airBlend);
        lsX = lerp(lsX, -1.25, airBlend);
        lsZ = lerp(lsZ, 0.65, airBlend);
        cloakExtraPitch = Math.max(cloakExtraPitch, 0.42 * airBlend);
        targetWingFlare = 1.0;
      } else {
        // Rapid angelic ascent!
        tPitch = lerp(tPitch, -0.22, airBlend);
        hPitch = lerp(hPitch, 0.12, airBlend);
        rsX = lerp(rsX, -2.05, airBlend);
        lsX = lerp(lsX, 0.56, airBlend);
        lsZ = lerp(lsZ, 0.42, airBlend);
        cloakExtraPitch = Math.max(cloakExtraPitch, 0.72 * airBlend);
        targetWingFlare = 1.0;
      }
    }

    // Smooth scalar damping into joints.
    this.torsoRiseCur += (torsoRiseTarget - this.torsoRiseCur) * dampSoft;
    this.torsoPitch += (tPitch - this.torsoPitch) * poseDamp;
    this.torsoYaw += (tYaw - this.torsoYaw) * poseDamp;
    this.torsoRoll += (tRoll - this.torsoRoll) * poseDamp;
    this.headPitch += (hPitch - this.headPitch) * poseDamp;
    this.headYaw += (hYaw - this.headYaw) * poseDamp;
    this.headRoll += (hRoll - this.headRoll) * poseDamp;

    this.lShoulderX += (lsX - this.lShoulderX) * poseDamp;
    this.lShoulderY += (lsY - this.lShoulderY) * poseDamp;
    this.lShoulderZ += (lsZ - this.lShoulderZ) * poseDamp;
    this.lElbowX += (leX - this.lElbowX) * poseDamp;
    this.lHandX += (lhX - this.lHandX) * poseDamp;
    this.lHandY += (lhY - this.lHandY) * poseDamp;
    this.lHandZ += (lhZ - this.lHandZ) * poseDamp;

    this.rShoulderX += (rsX - this.rShoulderX) * poseDamp;
    this.rShoulderY += (rsY - this.rShoulderY) * poseDamp;
    this.rShoulderZ += (rsZ - this.rShoulderZ) * poseDamp;
    this.rElbowX += (reX - this.rElbowX) * poseDamp;
    this.rHandX += (rhX - this.rHandX) * poseDamp;
    this.rHandY += (rhY - this.rHandY) * poseDamp;
    this.rHandZ += (rhZ - this.rHandZ) * poseDamp;

    const flinchMag = Math.abs(hitFlinch);
    j.torso.position.y = 0.13 + this.torsoRiseCur;
    j.torso.rotation.set(
      this.torsoPitch - flinchMag * 0.15,
      this.torsoYaw + hitFlinch * 0.26,
      this.torsoRoll + hitFlinch * 0.12,
    );
    j.head.rotation.set(
      this.headPitch - flinchMag * 0.10,
      this.headYaw - hitFlinch * 0.16,
      this.headRoll,
    );

    j.leftShoulder.rotation.set(this.lShoulderX, this.lShoulderY, this.lShoulderZ);
    j.leftElbow.rotation.x = this.lElbowX;
    j.leftHandSocket.rotation.set(this.lHandX, this.lHandY, this.lHandZ);

    j.rightShoulder.rotation.set(this.rShoulderX, this.rShoulderY, this.rShoulderZ);
    j.rightElbow.rotation.x = this.rElbowX;
    j.rightHandSocket.rotation.set(this.rHandX, this.rHandY, this.rHandZ);

    // ------------------------------------------------------------------
    // 2B. BOSS & ARCHETYPE VISUAL HOOKS (ZERO ALLOCATIONS)
    // ------------------------------------------------------------------
    const matOverride = params.hasMaterialOverride === true;

    // Pale Sovereign hovering fractured greatsword tip (bob intensifies across Phase 2 & 3).
    if (this.visualHooks.floatingTipGroup) {
      const baseY = this.visualHooks.floatingTipBaseY ?? 1.92;
      const phaseBoost = this.currentPhaseVisual >= 2 ? 1.55 : this.currentPhaseVisual >= 1 ? 1.25 : 1.0;
      const bob = Math.sin(this.elapsed * 4.2 * phaseBoost) * 0.036 * phaseBoost;
      const tilt = Math.cos(this.elapsed * 3.1 * phaseBoost) * 0.055 * phaseBoost;
      this.visualHooks.floatingTipGroup.position.y = baseY + bob;
      this.visualHooks.floatingTipGroup.rotation.z = tilt;
    }

    // Pale Sovereign floating fractured sundial halo ring behind the cracked crown.
    if (this.visualHooks.sovereignHaloGroup) {
      const sovSpeed =
        this.currentPhaseVisual >= 2 ? 1.48 : this.currentPhaseVisual >= 1 ? 0.86 : 0.40;
      this.sovereignHaloAngle += dt * sovSpeed;
      this.visualHooks.sovereignHaloGroup.rotation.z = this.sovereignHaloAngle;
      this.visualHooks.sovereignHaloGroup.rotation.x =
        0.12 + Math.sin(this.elapsed * 1.8) * 0.05;
      if (this.visualHooks.sovereignHaloMat && !matOverride) {
        const pulse = 0.84 + 0.16 * Math.sin(this.elapsed * (3.5 + this.currentPhaseVisual * 2.5));
        if (this.currentPhaseVisual >= 2) {
          this.visualHooks.sovereignHaloMat.color.setHex(0xfff4c2);
          this.visualHooks.sovereignHaloMat.emissive.setHex(0xffe074);
          this.visualHooks.sovereignHaloMat.emissiveIntensity = 0.84 * pulse;
        } else if (this.currentPhaseVisual >= 1) {
          this.visualHooks.sovereignHaloMat.color.setHex(0xffe696);
          this.visualHooks.sovereignHaloMat.emissive.setHex(0xffc947);
          this.visualHooks.sovereignHaloMat.emissiveIntensity = 0.68 * pulse;
        } else {
          this.visualHooks.sovereignHaloMat.color.setHex(0xead294);
          this.visualHooks.sovereignHaloMat.emissive.setHex(0xd4a43c);
          this.visualHooks.sovereignHaloMat.emissiveIntensity = 0.48 * pulse;
        }
      }
    }

    // Spire Vanguard floating radiant halo & 4 orbiting golden prism-spear shards.
    if (this.visualHooks.haloGroup) {
      const pIdx = this.currentPhaseVisual;
      const baseSpin = pIdx >= 2 ? 3.85 : pIdx >= 1 ? 2.05 : 0.82;
      const spinRate = baseSpin + airBlend * 2.65;
      this.haloAngle += dt * spinRate;
      this.visualHooks.haloGroup.rotation.z = this.haloAngle;
      this.visualHooks.haloGroup.rotation.x = 0.10 + airBlend * 0.22;

      const targetRadius =
        (pIdx >= 2 ? 0.84 : pIdx >= 1 ? 0.70 : 0.56) +
        airBlend * 0.10 +
        Math.sin(this.elapsed * (3.2 + pIdx * 2.0)) * 0.028;
      this.haloRadiusCur += (targetRadius - this.haloRadiusCur) * (1 - Math.exp(-7.5 * dt));

      const shards = this.visualHooks.prismShards;
      if (shards) {
        const count = shards.length;
        const shardScale = pIdx >= 2 ? 1.24 : pIdx >= 1 ? 1.12 : 1.0;
        for (let i = 0; i < count; i++) {
          const ang = (i / count) * Math.PI * 2;
          const shard = shards[i];
          shard.position.set(
            Math.cos(ang) * this.haloRadiusCur,
            Math.sin(ang) * this.haloRadiusCur,
            0.03 * Math.sin(this.elapsed * 4.5 + i * 1.57),
          );
          shard.rotation.z = ang - Math.PI * 0.5;
          shard.rotation.y = this.elapsed * (2.4 + pIdx * 1.6) + i * 1.57;
          shard.scale.setScalar(shardScale);
        }
      }

      if (!matOverride) {
        const pulse = 0.86 + 0.14 * Math.sin(this.elapsed * (4.5 + pIdx * 3.5));
        const haloMat = this.visualHooks.haloMat;
        const prismMat = this.visualHooks.prismMat;
        const wingGlowMat = this.visualHooks.wingGlowMat;
        if (haloMat) {
          if (pIdx >= 2) {
            haloMat.color.setHex(0xfff4c2);
            haloMat.emissive.setHex(0xffe67a);
            haloMat.emissiveIntensity = 0.90 * pulse;
          } else if (pIdx >= 1) {
            haloMat.color.setHex(0xffe680);
            haloMat.emissive.setHex(0xffd452);
            haloMat.emissiveIntensity = 0.74 * pulse;
          } else {
            haloMat.color.setHex(0xffda68);
            haloMat.emissive.setHex(0xf2bc44);
            haloMat.emissiveIntensity = 0.54 * pulse;
          }
        }
        if (prismMat) {
          if (pIdx >= 2) {
            prismMat.color.setHex(0xfff7cf);
            prismMat.emissive.setHex(0xffea8a);
            prismMat.emissiveIntensity = 0.92 * pulse;
          } else if (pIdx >= 1) {
            prismMat.color.setHex(0xffe885);
            prismMat.emissive.setHex(0xffd858);
            prismMat.emissiveIntensity = 0.78 * pulse;
          } else {
            prismMat.color.setHex(0xffe066);
            prismMat.emissive.setHex(0xf5c448);
            prismMat.emissiveIntensity = 0.58 * pulse;
          }
        }
        if (wingGlowMat) {
          if (pIdx >= 2) {
            wingGlowMat.color.setHex(0xfff2ba);
            wingGlowMat.emissive.setHex(0xffe478);
            wingGlowMat.emissiveIntensity = (0.86 + airBlend * 0.08) * pulse;
          } else if (pIdx >= 1) {
            wingGlowMat.color.setHex(0xffe47a);
            wingGlowMat.emissive.setHex(0xffcf4c);
            wingGlowMat.emissiveIntensity = (0.68 + airBlend * 0.14) * pulse;
          } else {
            wingGlowMat.color.setHex(0xf2d488);
            wingGlowMat.emissive.setHex(0xe0b246);
            wingGlowMat.emissiveIntensity = (0.44 + airBlend * 0.22) * pulse;
          }
        }
      }
    }

    // Spire Vanguard articulated swept gilded seraph wings (smooth flare during Sky-Joust, casts, Phase 3!).
    if (this.visualHooks.wingLeft && this.visualHooks.wingRight) {
      const pIdx = this.currentPhaseVisual;
      const wingK = 1 - Math.exp(-8.5 * dt);
      this.wingFlareCur += (targetWingFlare - this.wingFlareCur) * wingK;
      const targetWingScale = (pIdx >= 2 ? 1.32 : pIdx >= 1 ? 1.15 : 1.0) + airBlend * 0.12;
      this.wingScaleCur += (targetWingScale - this.wingScaleCur) * wingK;

      const beatFreq = airBlend > 0.15 ? 10.5 : pIdx >= 2 ? 4.4 : 2.6;
      const beatAmp = airBlend > 0.15 ? (isAirDiving ? 0.06 : 0.16) : 0.045 + this.wingFlareCur * 0.04;
      const beat = Math.sin(this.elapsed * beatFreq) * beatAmp;

      // Swept back at rest (~0.62 rad Y), flaring cleanly outward (~0.16 rad Y) and lifting on Z when flared;
      // during steep Sky-Joust diving plunge, swept dramatically back like a falcon!
      const sweepY = isAirDiving
        ? lerp(0.56, 0.78, airBlend)
        : lerp(0.66, 0.14, this.wingFlareCur) + beat * 0.65;
      const liftZ = isAirDiving
        ? lerp(0.08, 0.42, airBlend)
        : lerp(-0.08, 0.28, this.wingFlareCur) + beat;
      const pitchX = isAirDiving ? 0.28 * airBlend : 0.08 + this.wingFlareCur * 0.10;

      this.visualHooks.wingLeft.rotation.set(pitchX, sweepY, -liftZ);
      this.visualHooks.wingRight.rotation.set(pitchX, -sweepY, liftZ);
      this.visualHooks.wingLeft.scale.setScalar(this.wingScaleCur);
      this.visualHooks.wingRight.scale.setScalar(this.wingScaleCur);
    }

    // Ash Caster gently spinning amber staff halo ring (zero allocs).
    if (this.visualHooks.staffHaloMesh) {
      this.visualHooks.staffHaloMesh.rotation.y = this.elapsed * 2.2;
      this.visualHooks.staffHaloMesh.rotation.x = 0.32 + Math.sin(this.elapsed * 2.8) * 0.18;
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
      clamp(speedRatio + airBlend * 0.9, 0, 1.8);

    const targetPitch0 = clamp(0.08 + speedLift + cloakExtraPitch + windWave, -0.05, 1.32);
    const targetPitch1 = clamp(
      0.04 + speedLift * 0.46 + cloakExtraPitch * 0.60 + flutter + windWave * 1.2,
      -0.18,
      0.92,
    );
    const targetPitch2 = clamp(
      0.02 + speedLift * 0.34 + cloakExtraPitch * 0.44 - flutter * 0.85 + windWave * 1.4,
      -0.22,
      0.78,
    );

    const turnTrail = clamp(-turnRate * 0.068 * turnMult, -0.70, 0.70);
    const windYaw = Math.cos(this.elapsed * 1.85) * 0.038 * liftMult;
    const targetYaw0 = clamp(turnTrail * 0.60 + cloakExtraYaw * 0.58 + windYaw, -0.68, 0.68);
    const targetYaw1 = clamp(turnTrail * 0.82 + cloakExtraYaw * 0.48 + windYaw * 1.3, -0.74, 0.74);
    const targetYaw2 = clamp(turnTrail * 0.98 + cloakExtraYaw * 0.38 + windYaw * 1.5, -0.80, 0.80);

    const k0 = 1 - Math.exp(-14.0 * dt);
    const k1 = 1 - Math.exp(-8.8 * dt);
    const k2 = 1 - Math.exp(-6.0 * dt);

    this.cloakPitch0 += (targetPitch0 - this.cloakPitch0) * k0;
    this.cloakPitch1 += (targetPitch1 - this.cloakPitch1) * k1;
    this.cloakPitch2 += (targetPitch2 - this.cloakPitch2) * k2;

    this.cloakYaw0 += (targetYaw0 - this.cloakYaw0) * k0;
    this.cloakYaw1 += (targetYaw1 - this.cloakYaw1) * k1;
    this.cloakYaw2 += (targetYaw2 - this.cloakYaw2) * k2;

    j.cloakUpper.rotation.set(
      this.cloakPitch0 * 0.36,
      this.cloakYaw0 * 0.34,
      -this.cloakYaw0 * 0.16,
    );
    j.cloakMid.rotation.set(this.cloakPitch1, this.cloakYaw1 * 0.48, -this.cloakYaw1 * 0.46);
    j.cloakLower.rotation.set(this.cloakPitch2, this.cloakYaw2 * 0.38, -this.cloakYaw2 * 0.52);

    // Feed velocity-reactive trail & lateral sway into the sculpted cape vertex shader (zero allocations).
    const targetCapeVel = clamp(
      speedRatio * 0.92 + cloakExtraPitch * 0.85 + airBlend * 0.95,
      0,
      2.2,
    );
    const targetCapeSway = clamp(-turnRate * 0.16 + cloakExtraYaw * 0.65, -1.5, 1.5);
    this.capeVelCur += (targetCapeVel - this.capeVelCur) * k1;
    this.capeSwayCur += (targetCapeSway - this.capeSwayCur) * k1;
    this.clothUniforms.uMoveVel.value.set(this.capeVelCur, this.capeSwayCur);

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
  const isModular = style.enableModularBody === true;
  const g = getSharedRigGeometries();
  const {
    clothMat,
    capeMat,
    leatherMat,
    armorMat,
    lanternMat,
    rimBrightnessUniform,
    clothUniforms,
    capeAnimRefs,
  } = createRigMaterials(style);
  const visualHooks: RigVisualHooks = {};

  const ownedMaterials: THREE.Material[] = [clothMat, capeMat, leatherMat, armorMat];
  if (lanternMat) ownedMaterials.push(lanternMat);

  const torsoScalables: THREE.Object3D[] = [];
  const pelvisScalables: THREE.Object3D[] = [];
  const limbScalables: THREE.Object3D[] = [];
  const cloakLengthScalables: THREE.Object3D[] = [];
  const modularShoulderGroups: Record<BodyShoulderVariant, THREE.Object3D[]> = {
    none: [],
    cloak_mantle: [],
    broad_pauldrons: [],
    sode_plates: [],
    jagged_shawl: [],
  };
  const modularLowerGroups: Record<BodyLowerVariant, THREE.Object3D[]> = {
    tunic: [],
    flowing_cape: [],
    hakama_skirt: [],
    split_robes: [],
  };
  let modularHeadGroups: Record<BodyHeadVariant, THREE.Group> | null = null;
  let modSplitLeftMid: THREE.Group | null = null;
  let modSplitLeftLow: THREE.Group | null = null;
  let modSplitRightMid: THREE.Group | null = null;
  let modSplitRightLow: THREE.Group | null = null;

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
    isModular || style.accentColor !== undefined
      ? new THREE.MeshPhongMaterial({
          color: style.accentColor ?? 0x6c8aa8,
          specular: 0xffe8b8,
          shininess: 24,
          flatShading: false,
        })
      : null;
  if (accentMat) {
    applyV2SurfacePatch(accentMat, {
      normalKind: 'armor',
      normalScale: 0.9,
      isCharacter: true,
    });
    applyCharacterSpecularShoulder(accentMat, true, rimBrightnessUniform);
    ownedMaterials.push(accentMat);
  }
  const pelvisCoreMesh = addMesh(pelvis, g.pelvis, clothMat, 0, 0, 0, 0, 0, 0, waistW, 1, 1);
  const beltMesh = addMesh(pelvis, g.belt, accentMat ?? armorMat, 0, 0, 0, 0, 0, 0, waistW, 1, 1);
  addMesh(pelvis, g.beltBuckle, armorMat);
  // Layered dark tunic skirts hanging below the belt.
  const tunicFront = addMesh(pelvis, g.tunicSkirtFront, clothMat, 0, 0.06, 0.14, -0.08, 0, 0, waistW, 1, 1);
  const tunicBack = addMesh(pelvis, g.tunicSkirtBack, clothMat, 0, 0.06, -0.14, 0.10, 0, 0, waistW, 1, 1);
  if (isModular) {
    pelvisScalables.push(pelvisCoreMesh, beltMesh, tunicFront, tunicBack);
  }

  const shoulderStyle = style.shoulderStyle ?? 'standard';
  if (isModular) {
    // Pre-build modular hakama/kusazuri skirt panels + obi sash for `hakama_skirt` lower body.
    const hakamaGroup = new THREE.Group();
    hakamaGroup.name = 'modular_hakama_skirt';
    const obiMat = accentMat ?? armorMat;
    const obiMesh = addMesh(hakamaGroup, g.obiSash, obiMat, 0, 0, 0, 0, 0, 0, waistW * 1.04, 1, 1);
    const knotMesh = addMesh(hakamaGroup, g.obiKnot, obiMat, 0, 0, 0, 0, 0, 0, waistW, 1, 1);
    pelvisScalables.push(obiMesh, knotMesh);
    const kusazuriAngles: ReadonlyArray<readonly [number, number, number, number, number]> = [
      [-0.20 * waistW, 0.05, 0.08, -0.08, -0.35],
      [0.20 * waistW, 0.05, 0.08, -0.08, 0.35],
      [-0.23 * waistW, 0.05, -0.04, 0.04, -1.42],
      [0.23 * waistW, 0.05, -0.04, 0.04, 1.42],
    ];
    for (let i = 0; i < kusazuriAngles.length; i++) {
      const [kx, ky, kz, krx, kry] = kusazuriAngles[i];
      const panel = new THREE.Group();
      panel.position.set(kx, ky, kz);
      panel.rotation.set(krx, kry, 0);
      addMesh(panel, g.kusazuriPanel, clothMat, 0, 0, 0, 0, 0, 0, 1.12, 1.08, 1.05);
      addMesh(panel, g.kusazuriLace, obiMat);
      addMesh(panel, g.kusazuriLace, armorMat, 0, -0.14, 0.002);
      hakamaGroup.add(panel);
    }
    hakamaGroup.visible = false;
    pelvis.add(hakamaGroup);
    modularLowerGroups.hakama_skirt.push(hakamaGroup);

    // Subtle royal tabard front strip for `split_robes` lower body.
    const robeFrontStrip = addMesh(
      pelvis,
      g.royalTabardStrip,
      accentMat ?? armorMat,
      0,
      0.06,
      0.15,
      -0.08,
      0,
      0,
      waistW,
      1.18,
      1,
    );
    robeFrontStrip.visible = false;
    pelvisScalables.push(robeFrontStrip);
    modularLowerGroups.split_robes.push(robeFrontStrip);

    // Classic sword-belt scabbard mounted on left hip for Traveler / custom builds.
    const scabbardGroup = new THREE.Group();
    scabbardGroup.name = 'traveler_scabbard';
    scabbardGroup.position.set(-0.20 * waistW, 0.06, -0.05);
    scabbardGroup.rotation.set(0.68, 0.12, 0.24);
    addMesh(scabbardGroup, g.travelerScabbard, clothMat);
    addMesh(scabbardGroup, g.travelerScabbardTip, armorMat);
    pelvis.add(scabbardGroup);
  } else if (shoulderStyle === 'traveler_mantle') {
    // Player Traveler: sleek diagonal sword-belt scabbard mounted along left hip.
    const scabbardGroup = new THREE.Group();
    scabbardGroup.name = 'traveler_scabbard';
    scabbardGroup.position.set(-0.20 * waistW, 0.06, -0.05);
    scabbardGroup.rotation.set(0.68, 0.12, 0.24);
    addMesh(scabbardGroup, g.travelerScabbard, clothMat);
    addMesh(scabbardGroup, g.travelerScabbardTip, armorMat);
    pelvis.add(scabbardGroup);
  } else if (shoulderStyle === 'layered_collar') {
    // The Ronin: bold crimson-amber obi sash + rear obi knot + layered waist kusazuri armored skirt panels.
    const obiMat = accentMat ?? armorMat;
    addMesh(pelvis, g.obiSash, obiMat, 0, 0, 0, 0, 0, 0, waistW, 1, 1);
    addMesh(pelvis, g.obiKnot, obiMat, 0, 0, 0, 0, 0, 0, waistW, 1, 1);
    const kusazuriAngles: ReadonlyArray<readonly [number, number, number, number, number]> = [
      [-0.19 * waistW, 0.05, 0.06, -0.06, -0.35],
      [0.19 * waistW, 0.05, 0.06, -0.06, 0.35],
      [-0.21 * waistW, 0.05, -0.04, 0.04, -1.42],
      [0.21 * waistW, 0.05, -0.04, 0.04, 1.42],
    ];
    for (let i = 0; i < kusazuriAngles.length; i++) {
      const [kx, ky, kz, krx, kry] = kusazuriAngles[i];
      const panel = new THREE.Group();
      panel.position.set(kx, ky, kz);
      panel.rotation.set(krx, kry, 0);
      addMesh(panel, g.kusazuriPanel, clothMat);
      addMesh(panel, g.kusazuriLace, obiMat);
      addMesh(panel, g.kusazuriLace, armorMat, 0, -0.14, 0.002);
      pelvis.add(panel);
    }
  }

  if (style.tabardTrim) {
    // Colonnade Lancer / Royal guards: bright heraldic front & back tabard center stripe.
    addMesh(pelvis, g.royalTabardStrip, accentMat ?? armorMat, 0, 0.06, 0.148, -0.08, 0, 0, waistW, 1, 1);
    addMesh(pelvis, g.royalTabardStrip, accentMat ?? armorMat, 0, 0.06, -0.148, 0.10, 0, 0, waistW, 1, 1);
  }

  if (style.hasHipLantern && lanternMat) {
    const lantern = new THREE.Group();
    lantern.position.set(-0.22 * waistW, -0.02, 0.12);
    addMesh(lantern, g.lanternCap, armorMat, 0, 0.058, 0);
    addMesh(lantern, g.lanternCap, armorMat, 0, -0.058, 0);
    addMesh(lantern, g.lanternCore, lanternMat, 0, 0, 0, 0, 0, 0, 1, 1, 1, true);
    pelvis.add(lantern);
  }
  root.add(pelvis);

  // --- Torso (child of pelvis; YXZ order for clean horizontal twist + forward strike pitch) ---
  const torso = new THREE.Group();
  torso.name = 'torso';
  torso.rotation.order = 'YXZ';
  torso.position.set(0, 0.13, 0);
  const torsoCoreMesh = addMesh(torso, g.torso, clothMat, 0, 0, 0, 0, 0, 0, style.torsoWidth, 1, 1);
  // Silver-steel chest trim + gorget collar so torso twist reads unmistakably at 2x ASCII.
  const chestPlateMesh = addMesh(torso, g.chestPlate, armorMat, 0, 0, 0, 0, 0, 0, style.torsoWidth * 0.94, 1, 1);
  const gorgetMesh = addMesh(torso, g.gorgetCollar, armorMat, 0, 0, 0, 0, 0, 0, style.torsoWidth, 1, 1);
  if (isModular) {
    torsoScalables.push(torsoCoreMesh, chestPlateMesh, gorgetMesh);
  }

  // Modular torso/shoulder silhouette overlays attached to torso.
  if (isModular) {
    // 1. Cloak Mantle torso overlay (diagonal baldric + elevated cloth gorget + ceremonial collar)
    const mantleTorso = new THREE.Group();
    mantleTorso.name = 'mod_torso_cloak_mantle';
    addMesh(mantleTorso, g.travelerBaldric, accentMat ?? armorMat, 0, 0, 0, 0, 0, 0.56, 1, 1, 1);
    addMesh(mantleTorso, g.gorgetCollar, clothMat, 0, -0.02, 0, 0, 0, 0, style.torsoWidth * 1.12, 1.15, 1.12);
    torso.add(mantleTorso);
    modularShoulderGroups.cloak_mantle.push(mantleTorso);

    // 2. Broad Pauldrons torso overlay (3-tier ribbed heavy sentinel cuirass)
    const broadTorso = new THREE.Group();
    broadTorso.name = 'mod_torso_broad_pauldrons';
    addMesh(broadTorso, g.ribbedChestBar, armorMat, 0, 0.36, 0.015, 0, 0, 0, style.torsoWidth * 0.98, 1, 1);
    addMesh(broadTorso, g.ribbedChestBar, clothMat, 0, 0.27, 0.018, 0, 0, 0, style.torsoWidth * 0.94, 1, 1);
    addMesh(broadTorso, g.ribbedChestBar, armorMat, 0, 0.18, 0.012, 0, 0, 0, style.torsoWidth * 0.88, 1, 1);
    broadTorso.visible = false;
    torso.add(broadTorso);
    modularShoulderGroups.broad_pauldrons.push(broadTorso);

    // 3. Sode Plates torso overlay (crossed ronin haori lapels)
    const sodeTorso = new THREE.Group();
    sodeTorso.name = 'mod_torso_sode_plates';
    addMesh(sodeTorso, g.haoriCollarPanel, accentMat ?? armorMat, -0.09, 0.02, 0.01, 0, 0, -0.28);
    addMesh(sodeTorso, g.haoriCollarPanel, armorMat, 0.09, 0.02, 0.02, 0, 0, 0.28);
    sodeTorso.visible = false;
    torso.add(sodeTorso);
    modularShoulderGroups.sode_plates.push(sodeTorso);

    // 4. Jagged Shawl torso overlay (asymmetrical ragged shoulder shawl + rib arches)
    const shawlTorso = new THREE.Group();
    shawlTorso.name = 'mod_torso_jagged_shawl';
    addMesh(shawlTorso, g.raggedShawlDrape, clothMat, 0, 0.44, 0.0, 0.18, 0, 0, 1.06, 1, 1);
    addMesh(shawlTorso, g.raggedShawlDrape, accentMat ?? armorMat, -0.04, 0.42, -0.03, 0.24, 0.12, 0.10, 0.94, 0.48, 0.88);
    addMesh(shawlTorso, g.barkRibArch, armorMat, 0, 0.36, 0.02, 0.22, 0, 0, style.torsoWidth * 1.02, 1, 1);
    shawlTorso.visible = false;
    torso.add(shawlTorso);
    modularShoulderGroups.jagged_shawl.push(shawlTorso);

    // 5. High regal mantle collar shown with `split_robes` lower body (Pale Sovereign)
    const royalCollar = new THREE.Group();
    royalCollar.name = 'mod_royal_collar';
    addMesh(royalCollar, g.royalMantleDrape, clothMat, 0, 0.02, 0, 0, 0, 0, style.torsoWidth * 1.04, 1.12, 1.06);
    addMesh(royalCollar, g.royalMantleTrim, accentMat ?? armorMat, 0, 0.48, 0.08, 0, 0, 0, style.torsoWidth * 1.08, 0.88, 1.18);
    royalCollar.visible = false;
    torso.add(royalCollar);
    modularLowerGroups.split_robes.push(royalCollar);
  } else if (shoulderStyle === 'traveler_mantle') {
    // Player Traveler: sleek diagonal chest strap / sword-belt baldric + elevated silver-trimmed gorget rim.
    addMesh(torso, g.travelerBaldric, accentMat ?? armorMat, 0.0, 0.0, 0.0, 0, 0, 0.56, 1, 1, 1);
    addMesh(torso, g.gorgetCollar, clothMat, 0, -0.02, 0, 0, 0, 0, style.torsoWidth * 1.12, 1.15, 1.12);
  } else if (shoulderStyle === 'jagged_slab') {
    // Hollow Sentinel: 3-tier ribbed dark-iron dreadnought chestplate ridges.
    addMesh(torso, g.ribbedChestBar, armorMat, 0, 0.36, 0.015, 0, 0, 0, style.torsoWidth * 0.96, 1, 1);
    addMesh(torso, g.ribbedChestBar, clothMat, 0, 0.27, 0.018, 0, 0, 0, style.torsoWidth * 0.92, 1, 1);
    addMesh(torso, g.ribbedChestBar, armorMat, 0, 0.18, 0.012, 0, 0, 0, style.torsoWidth * 0.86, 1, 1);
  } else if (shoulderStyle === 'layered_collar') {
    // Ronin crossed kimono/haori lapels with crimson-amber accent contrast.
    addMesh(torso, g.haoriCollarPanel, accentMat ?? armorMat, -0.09, 0.02, 0.01, 0, 0, -0.28);
    addMesh(torso, g.haoriCollarPanel, armorMat, 0.09, 0.02, 0.02, 0, 0, 0.28);
  } else if (shoulderStyle === 'ragged_shawl') {
    // Blind Gardener / hooded casters: draped tattered shawl + layered rib-like bark collar arches.
    addMesh(torso, g.raggedShawlDrape, clothMat, 0, 0.44, 0.0, 0.18, 0, 0, 1.05, 1, 1);
    addMesh(torso, g.raggedShawlDrape, armorMat, 0, 0.42, -0.04, 0.28, 0, 0, 0.92, 0.45, 0.85);
    addMesh(torso, g.barkRibArch, armorMat, 0, 0.38, 0.02, 0.24, 0, 0, style.torsoWidth * 1.05, 1, 1);
    addMesh(torso, g.barkRibArch, clothMat, 0, 0.29, 0.03, 0.20, 0, 0, style.torsoWidth * 0.94, 0.95, 0.95);
    addMesh(torso, g.barkRibArch, armorMat, 0, 0.20, 0.02, 0.16, 0, 0, style.torsoWidth * 0.82, 0.88, 0.88);
  } else if (shoulderStyle === 'royal_mantle') {
    // Pale Sovereign wide tattered royal mantle across the shoulders with glowing gold clasps.
    addMesh(torso, g.royalMantleDrape, clothMat, 0, 0.02, 0, 0, 0, 0, style.torsoWidth * 1.04, 1.15, 1.08);
    addMesh(torso, g.royalMantleTrim, armorMat, 0, 0.48, 0.08, 0, 0, 0, style.torsoWidth * 1.08, 0.85, 1.2);
    const claspMat = new THREE.MeshStandardMaterial({
      color: style.armorColor,
      emissive: style.bladeCoreColor ?? 0xffc947,
      emissiveIntensity: 0.46,
      roughness: 0.28,
      metalness: 0.48,
      flatShading: true,
    });
    ownedMaterials.push(claspMat);
    const claspL = addMesh(torso, g.royalShoulderClasp, claspMat, -style.shoulderWidth * 0.88, 0.44, 0.11, 0, 0, 0.25, 1.24, 1.05, 0.92, true);
    const claspR = addMesh(torso, g.royalShoulderClasp, claspMat, style.shoulderWidth * 0.88, 0.44, 0.11, 0, 0, -0.25, 1.24, 1.05, 0.92, true);
    claspL.userData.preserveColor = true;
    claspR.userData.preserveColor = true;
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
  if (isModular) {
    // Pre-build all 5 modular Body Maker headwear variants once (zero per-frame allocations).
    const rimMat = new THREE.MeshStandardMaterial({
      color: PLAYER_VISOR_RIM_COLOR,
      emissive: PLAYER_VISOR_RIM_COLOR,
      emissiveIntensity: 0.34,
      roughness: 0.30,
      metalness: 0.36,
      flatShading: true,
    });
    const kasaShadowMat = new THREE.MeshPhongMaterial({
      color: 0x07090d,
      specular: 0x080a0e,
      shininess: 2,
      flatShading: false,
    });
    ownedMaterials.push(rimMat, kasaShadowMat);

    // 1. Classic Hooded Cloak
    const hHood = new THREE.Group();
    hHood.name = 'mod_head_hood';
    addMesh(hHood, g.hoodShell, clothMat, 0, 0, 0, 0, 0, 0, 1.08, 1.10, 1.12);
    addMesh(hHood, g.hoodPeak, clothMat, 0, 0.01, -0.01, -0.46, 0, 0, 1.08, 1.12, 1.08);
    const brow = addMesh(hHood, g.visorBrow, rimMat);
    const arch = addMesh(hHood, g.visorRimArch, armorMat);
    brow.userData.preserveColor = true;
    arch.userData.preserveColor = true;
    head.add(hHood);

    // 2. Horned / Crested Greathelm (Heavy Sentinel)
    const hHelm = new THREE.Group();
    hHelm.name = 'mod_head_greathelm';
    addMesh(hHelm, g.helmDome, armorMat, 0, 0.01, 0, 0, 0, 0, 1.16, 1.18, 1.16);
    addMesh(hHelm, g.greathelmVisor, clothMat, 0, 0, 0.015);
    addMesh(hHelm, g.visorBrow, armorMat, 0, 0.03, 0.055, 0, 0, 0, 1.20, 1.08, 1.12);
    addMesh(hHelm, g.helmCrest, accentMat ?? armorMat, 0, 0.02, 0, 0, 0, 0, 1.04, 1.12, 1.06);
    addMesh(hHelm, g.curvedWarHornL, armorMat);
    addMesh(hHelm, g.curvedWarHornR, armorMat);
    hHelm.visible = false;
    head.add(hHelm);

    // 3. Wide Conical Sedge Kasa Hat (Ronin Duelist)
    const hKasa = new THREE.Group();
    hKasa.name = 'mod_head_kasa_hat';
    addMesh(hKasa, g.kasaWideCone, armorMat);
    addMesh(hKasa, g.kasaFinial, accentMat ?? armorMat);
    addMesh(hKasa, g.kasaRimRing, accentMat ?? armorMat);
    addMesh(hKasa, g.kasaUnderShadow, kasaShadowMat);
    addMesh(hKasa, g.visorBrow, kasaShadowMat, 0, -0.02, 0.0);
    hKasa.visible = false;
    head.add(hKasa);

    // 4. Tall Pointed Cowl Hood (Ashen Stalker)
    const hCowl = new THREE.Group();
    hCowl.name = 'mod_head_pointed_cowl';
    addMesh(hCowl, g.hoodShell, clothMat, 0, 0.02, 0.01, 0.14, 0, 0, 1.06, 1.16, 1.16);
    addMesh(hCowl, g.cowlDeepPeak, clothMat, 0, 0.04, -0.02, -0.52, 0, 0, 1.04, 1.24, 1.10);
    addMesh(hCowl, g.visorRimArch, accentMat ?? armorMat, 0, 0.01, 0.02, 0.08, 0, 0, 0.94, 0.96, 1.04);
    hCowl.visible = false;
    head.add(hCowl);

    // 5. Fractured Crown & Halo Crest (Pale Sovereign)
    const hCrown = new THREE.Group();
    hCrown.name = 'mod_head_crown';
    const crownTrim = accentMat ?? armorMat;
    addMesh(hCrown, g.helmDome, clothMat, 0, -0.01, 0, 0, 0, 0, 0.98, 1.02, 0.98);
    addMesh(hCrown, g.crownBand, crownTrim, 0, 0.01, 0, 0, 0, 0, 1.06, 1.1, 1.06);
    addMesh(hCrown, g.crownTallSpire, crownTrim, 0, 0.25, 0.17, 0.14, 0, 0, 1.05, 1.42, 1.05);
    addMesh(hCrown, g.crownTallSpire, crownTrim, -0.15, 0.24, 0.09, 0.08, 0, 0.22, 0.95, 1.22, 0.95);
    addMesh(hCrown, g.crownTallSpire, crownTrim, 0.15, 0.21, 0.08, 0.08, 0, -0.28, 0.85, 0.62, 0.85);
    addMesh(hCrown, g.crownTallSpire, crownTrim, -0.11, 0.23, -0.14, -0.18, 0, 0.18, 0.9, 1.08, 0.9);
    addMesh(hCrown, g.crownTallSpire, crownTrim, 0.11, 0.23, -0.14, -0.18, 0, -0.18, 0.9, 1.10, 0.9);
    addMesh(hCrown, g.sundialHaloArcMain, crownTrim, 0, 0.26, -0.22, 0, 0, 0.22, 0.72, 0.72, 0.72);
    addMesh(hCrown, g.sundialHaloArcBroken, armorMat, 0.03, 0.24, -0.22, 0, 0, Math.PI * 1.56, 0.72, 0.72, 0.72);
    hCrown.visible = false;
    head.add(hCrown);

    modularHeadGroups = {
      hood: hHood,
      greathelm: hHelm,
      kasa_hat: hKasa,
      pointed_cowl: hCowl,
      crown: hCrown,
    };
  } else if (headAcc === 'visor_rim') {
    // Player: dark hood cowl + pointed hood ridge + crisp luminous hood/visor rim (#c8dcf0).
    const rimMat = new THREE.MeshStandardMaterial({
      color: PLAYER_VISOR_RIM_COLOR,
      emissive: PLAYER_VISOR_RIM_COLOR,
      emissiveIntensity: 0.38,
      roughness: 0.30,
      metalness: 0.36,
      flatShading: true,
    });
    ownedMaterials.push(rimMat);
    addMesh(head, g.hoodShell, clothMat, 0, 0, 0, 0, 0, 0, 1.08, 1.10, 1.12);
    addMesh(head, g.hoodPeak, clothMat, 0, 0.01, -0.01, -0.46, 0, 0, 1.08, 1.12, 1.08);
    const brow = addMesh(head, g.visorBrow, rimMat);
    const arch = addMesh(head, g.visorRimArch, rimMat);
    brow.userData.preserveColor = true;
    arch.userData.preserveColor = true;
  } else if (headAcc === 'horned_greathelm') {
    // Hollow Sentinel: monumental dark-iron greathelm + swept-back curved war-horns + glowing glacial-blue eye slit (#66c2ff).
    const eyeSlitMat = createVibrantBladeMaterial(style.bladeColor ?? 0x66c2ff, 0.56);
    ownedMaterials.push(eyeSlitMat);
    addMesh(head, g.helmDome, armorMat, 0, 0.01, 0, 0, 0, 0, 1.16, 1.18, 1.16);
    addMesh(head, g.greathelmVisor, clothMat, 0, 0, 0.015);
    addMesh(head, g.visorBrow, armorMat, 0, 0.03, 0.055, 0, 0, 0, 1.20, 1.08, 1.12);
    const eyeSlit = addMesh(head, g.greathelmEyeSlit, eyeSlitMat, 0, 0, 0, 0, 0, 0, 1, 1, 1, true);
    eyeSlit.userData.preserveColor = true;
    addMesh(head, g.curvedWarHornL, armorMat);
    addMesh(head, g.curvedWarHornR, armorMat);
  } else if (headAcc === 'blind_cowl') {
    // Blind Gardener: deep overhanging blindfolded cowl crowned with twisted thorny deadwood antlers.
    const linenMat = new THREE.MeshStandardMaterial({
      color: 0xdce4d4,
      emissive: 0x9ab094,
      emissiveIntensity: 0.22,
      roughness: 0.68,
      metalness: 0.05,
      flatShading: true,
    });
    const antlerMat = new THREE.MeshPhongMaterial({
      color: 0x3a322a,
      specular: 0x9ab094,
      shininess: 14,
      flatShading: true,
    });
    ownedMaterials.push(linenMat, antlerMat);
    addMesh(head, g.hoodShell, clothMat, 0, 0.02, 0.01, 0.14, 0, 0, 1.10, 1.14, 1.16);
    addMesh(head, g.cowlDeepPeak, clothMat, 0, 0.02, -0.02, -0.58, 0, 0);
    addMesh(head, g.blindfoldBand, linenMat);
    addMesh(head, g.blindfoldTail, linenMat, -0.05, 0.12, -0.16, 0.32, 0, -0.14);
    addMesh(head, g.blindfoldTail, linenMat, 0.05, 0.12, -0.16, 0.28, 0, 0.16);
    // Twisted thorny deadwood antlers arching behind the hood.
    addMesh(head, g.deadwoodAntlerL, antlerMat);
    addMesh(head, g.deadwoodAntlerR, antlerMat);
    addMesh(head, g.deadwoodThorn, armorMat, -0.24, 0.34, -0.17, -0.25, 0, 0.72);
    addMesh(head, g.deadwoodThorn, armorMat, 0.24, 0.34, -0.17, -0.25, 0, -0.72);
    addMesh(head, g.deadwoodThorn, antlerMat, -0.37, 0.56, -0.14, 0.22, 0, -0.55);
    addMesh(head, g.deadwoodThorn, antlerMat, 0.37, 0.56, -0.14, 0.22, 0, 0.55);
    addMesh(head, g.deadwoodThorn, armorMat, -0.41, 0.72, -0.15, -0.15, 0, 0.58, 0.85, 0.9, 0.85);
    addMesh(head, g.deadwoodThorn, armorMat, 0.41, 0.72, -0.15, -0.15, 0, -0.58, 0.85, 0.9, 0.85);
  } else if (headAcc === 'wide_kasa') {
    // The Ronin: iconic wide woven kasa hat with glowing twilight rim + top finial + deep shadow underneath.
    const kasaShadowMat = new THREE.MeshPhongMaterial({
      color: 0x07090d,
      specular: 0x080a0e,
      shininess: 2,
      flatShading: false,
    });
    const kasaRimMat = new THREE.MeshStandardMaterial({
      color: 0xf2d8b4,
      emissive: 0xe69f68,
      emissiveIntensity: 0.34,
      roughness: 0.46,
      metalness: 0.14,
      flatShading: true,
    });
    ownedMaterials.push(kasaShadowMat, kasaRimMat);
    addMesh(head, g.kasaWideCone, armorMat);
    addMesh(head, g.kasaFinial, accentMat ?? armorMat);
    const rim = addMesh(head, g.kasaRimRing, kasaRimMat, 0, 0, 0, 0, 0, 0, 1, 1, 1, true);
    rim.userData.preserveColor = true;
    addMesh(head, g.kasaUnderShadow, kasaShadowMat);
    addMesh(head, g.visorBrow, kasaShadowMat, 0, -0.02, 0.0);
  } else if (headAcc === 'crested_helm') {
    // Spire Vanguard: Tall Winged Valkyrie Sun-Helm (sculpted noble helm + dorsal golden plume + twin lateral golden wing-fins + solar visor slit).
    const helmGoldMat = createVibrantBladeMaterial(style.bladeColor ?? 0xffe066, 0.46);
    const visorGlowMat = createVibrantBladeMaterial(0xffe885, 0.58);
    ownedMaterials.push(helmGoldMat, visorGlowMat);
    addMesh(head, g.helmDome, armorMat, 0, 0.01, 0, 0, 0, 0, 1.08, 1.16, 1.08);
    addMesh(head, g.helmCheekGuard, armorMat);
    addMesh(head, g.visorBrow, clothMat, 0, -0.01, 0.05, 0, 0, 0, 0.94, 0.65, 1.06);
    const vSlit = addMesh(head, g.helmVisorSlit, visorGlowMat, 0, 0, 0, 0, 0, 0, 1, 1, 1, true);
    vSlit.userData.preserveColor = true;
    const plume = addMesh(head, g.helmNobleCrest, helmGoldMat, 0, 0.02, 0, 0, 0, 0, 1.08, 1.30, 1.24, true);
    plume.userData.preserveColor = true;
    const finL = addMesh(head, g.valkyrieHelmWingL, helmGoldMat, -0.14, 0.14, 0.0, 0.12, 0.34, 0.12, 1.1, 1.1, 1.0, true);
    const finR = addMesh(head, g.valkyrieHelmWingR, helmGoldMat, 0.14, 0.14, 0.0, 0.12, -0.34, -0.12, 1.1, 1.1, 1.0, true);
    finL.userData.preserveColor = true;
    finR.userData.preserveColor = true;
  } else if (headAcc === 'lancer_helm') {
    // Colonnade Lancer: tall crested silver knight helm + cheek guards + cool visor recess.
    addMesh(head, g.helmDome, armorMat, 0, 0.01, 0, 0, 0, 0, 1.04, 1.08, 1.04);
    addMesh(head, g.helmCheekGuard, armorMat);
    addMesh(head, g.visorBrow, clothMat, 0, -0.01, 0.05, 0, 0, 0, 0.90, 0.62, 1.04);
    addMesh(head, g.lancerCrest, armorMat, 0, 0.01, 0, 0, 0, 0, 1.0, 1.12, 1.08);
  } else if (headAcc === 'cracked_crown') {
    // Pale Sovereign: tall cracked branch-and-gold crown + floating Fractured Sundial Halo Ring hovering behind crown!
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
    const sovereignHaloMat = createVibrantBladeMaterial(style.bladeCoreColor ?? 0xffc947, 0.50);
    ownedMaterials.push(crownGoldMat, branchMat, sovereignHaloMat);
    addMesh(head, g.helmDome, clothMat, 0, -0.01, 0, 0, 0, 0, 0.98, 1.02, 0.98);
    const band = addMesh(head, g.crownBand, crownGoldMat, 0, 0.01, 0, 0, 0, 0, 1.06, 1.1, 1.06, true);
    band.userData.preserveColor = true;
    // Tall central & left gold spires + jagged broken gap on front-right.
    const s0 = addMesh(head, g.crownTallSpire, crownGoldMat, 0, 0.25, 0.17, 0.14, 0, 0, 1.05, 1.42, 1.05, true);
    const s1 = addMesh(head, g.crownTallSpire, crownGoldMat, -0.15, 0.24, 0.09, 0.08, 0, 0.22, 0.95, 1.22, 0.95, true);
    const s2 = addMesh(head, g.crownTallSpire, crownGoldMat, 0.15, 0.21, 0.08, 0.08, 0, -0.28, 0.85, 0.56, 0.85, true);
    s0.userData.preserveColor = true;
    s1.userData.preserveColor = true;
    s2.userData.preserveColor = true;
    // Twisted outer branch tines framing the crown silhouette cleanly at 2x ASCII.
    addMesh(head, g.crownBranchTine, branchMat, -0.17, 0.22, -0.04, -0.12, 0, 0.44, 1.1, 1.28, 1.1);
    addMesh(head, g.crownBranchTine, branchMat, 0.17, 0.22, -0.05, -0.14, 0, -0.46, 1.1, 1.20, 1.1);
    const s3 = addMesh(head, g.crownTallSpire, crownGoldMat, -0.11, 0.23, -0.14, -0.18, 0, 0.18, 0.9, 1.08, 0.9, true);
    const s4 = addMesh(head, g.crownTallSpire, crownGoldMat, 0.11, 0.23, -0.14, -0.18, 0, -0.18, 0.9, 1.10, 0.9, true);
    s3.userData.preserveColor = true;
    s4.userData.preserveColor = true;

    // Floating Fractured Sundial Halo Ring hovering behind the crown on torso (rotates slowly via visualHooks).
    const sovereignHaloGroup = new THREE.Group();
    sovereignHaloGroup.name = 'sovereign_sundial_halo';
    sovereignHaloGroup.position.set(0, 0.66, -0.24);
    const arcMain = addMesh(sovereignHaloGroup, g.sundialHaloArcMain, sovereignHaloMat, 0, 0, 0, 0, 0, 0.22, 1, 1, 1, true);
    const arcBroken = addMesh(sovereignHaloGroup, g.sundialHaloArcBroken, sovereignHaloMat, 0.04, -0.03, 0, 0, 0, Math.PI * 1.56, 1, 1, 1, true);
    arcMain.castShadow = false;
    arcBroken.castShadow = false;
    arcMain.userData.preserveColor = true;
    arcBroken.userData.preserveColor = true;
    arcMain.userData.phaseDrivenEmissive = true;
    arcBroken.userData.phaseDrivenEmissive = true;
    const spokeAngles = [0.45, 1.15, 1.85, 2.55, 3.25, 3.95, 5.15, 5.75];
    for (let i = 0; i < spokeAngles.length; i++) {
      const a = spokeAngles[i];
      const spoke = addMesh(
        sovereignHaloGroup,
        g.sundialSpoke,
        sovereignHaloMat,
        Math.cos(a) * 0.54,
        Math.sin(a) * 0.54,
        0,
        0,
        0,
        a - Math.PI * 0.5,
        1,
        i % 2 === 0 ? 1.18 : 0.72,
        1,
        true,
      );
      spoke.castShadow = false;
      spoke.userData.preserveColor = true;
      spoke.userData.phaseDrivenEmissive = true;
    }
    torso.add(sovereignHaloGroup);
    visualHooks.sovereignHaloGroup = sovereignHaloGroup;
    visualHooks.sovereignHaloMat = sovereignHaloMat;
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

  // Optional recessed pale/amber/jade eye glints beneath regular enemy hoods/helms.
  if (style.eyeGlintColor !== undefined) {
    const glintMat = createVibrantBladeMaterial(style.eyeGlintColor, 0.56);
    ownedMaterials.push(glintMat);
    const eyeL = addMesh(head, g.eyeGlintDot, glintMat, -0.052, 0.122, 0.144, 0, 0, 0, 1, 1, 1, true);
    const eyeR = addMesh(head, g.eyeGlintDot, glintMat, 0.052, 0.122, 0.144, 0, 0, 0, 1, 1, 1, true);
    eyeL.castShadow = false;
    eyeR.castShadow = false;
    eyeL.userData.preserveColor = true;
    eyeR.userData.preserveColor = true;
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
    // YXZ order lets Rx lift the arm forward (-1.32 rad) and Ry sweep horizontally (-115° -> +110°).
    shoulder.rotation.order = 'YXZ';
    shoulder.position.set(side * style.shoulderWidth, 0.39, 0.01);
    const upperArmMesh = addMesh(shoulder, g.upperArm, clothMat);
    if (isModular) {
      limbScalables.push(upperArmMesh);

      // 1. Cloak Mantle shoulders (asymmetric left mantle + balanced silver pauldrons)
      const shMantle = new THREE.Group();
      const mScale = side < 0 ? 1.24 : 0.86;
      addMesh(shMantle, g.pauldronDome, armorMat, side * 0.03, 0.02, 0, 0, 0, -side * 0.24, mScale, mScale * 0.88, mScale);
      addMesh(shMantle, g.pauldronRim, armorMat, side * 0.04, 0, 0, 0, 0, -side * 0.24, mScale, mScale, mScale);
      if (side < 0) {
        addMesh(shMantle, g.travelerMantleCap, clothMat, -0.04, 0.06, -0.02, 0.12, 0.20, 0.32, 1.04, 1.04, 1.04);
        addMesh(shMantle, g.travelerMantleTrim, armorMat, -0.04, 0.06, -0.02, 0.12, 0.20, 0.32, 1.04, 1.04, 1.04);
      }
      shoulder.add(shMantle);
      modularShoulderGroups.cloak_mantle.push(shMantle);

      // 2. Broad Layered Pauldrons (Heavy Sentinel dreadnought slabs + ridges on both sides)
      const shBroad = new THREE.Group();
      addMesh(shBroad, g.jaggedSlabMain, armorMat, side * 0.06, 0.05, 0, 0.06, -side * 0.12, -side * 0.24, 1.28, 1.20, 1.16);
      addMesh(shBroad, g.jaggedSlabRidge, armorMat, side * 0.15, 0.09, -0.02, 0, 0, -side * 0.46, 1.12, 1.26, 1.12);
      addMesh(shBroad, g.jaggedSlabRidge, accentMat ?? clothMat, side * 0.02, 0.11, 0.04, 0, 0, -side * 0.12, 0.94, 1.08, 0.94);
      shBroad.visible = false;
      shoulder.add(shBroad);
      modularShoulderGroups.broad_pauldrons.push(shBroad);

      // 3. Layered Samurai Sode Plates (Ronin Duelist)
      const shSode = new THREE.Group();
      addMesh(shSode, g.samuraiSodePlate, clothMat, side * 0.06, 0.05, 0, 0, 0, -side * 0.24, 1.04, 1.0, 1.0);
      addMesh(shSode, g.samuraiSodeTrim, accentMat ?? armorMat, side * 0.06, 0.05, 0, 0, 0, -side * 0.24, 1.04, 1.0, 1.0);
      addMesh(shSode, g.samuraiSodeTrim, armorMat, side * 0.05, 0.13, 0, 0, 0, -side * 0.24, 0.92, 0.95, 0.95);
      shSode.visible = false;
      shoulder.add(shSode);
      modularShoulderGroups.sode_plates.push(shSode);

      // 4. Jagged Asymmetrical Shoulder Shawl (Ashen Stalker)
      const shJagged = new THREE.Group();
      if (side < 0) {
        addMesh(shJagged, g.travelerMantleCap, clothMat, -0.05, 0.07, -0.02, 0.18, 0.22, 0.42, 1.12, 0.92, 1.06);
        addMesh(shJagged, g.jaggedSlabRidge, accentMat ?? armorMat, -0.10, 0.08, 0.0, 0.10, 0, 0.36, 0.72, 0.82, 0.78);
      } else {
        addMesh(shJagged, g.pauldronRim, clothMat, 0.03, 0.02, 0, 0, 0, -0.22, 0.72, 0.78, 0.72);
      }
      shJagged.visible = false;
      shoulder.add(shJagged);
      modularShoulderGroups.jagged_shawl.push(shJagged);
    } else if (shoulderStyle === 'jagged_slab' && side < 0) {
      // Hollow Sentinel: fortified spiked asymmetrical left shoulder dreadnought slab.
      addMesh(shoulder, g.jaggedSlabMain, armorMat, -0.06, 0.05, 0.0, 0.06, 0.12, 0.24, 1.30, 1.22, 1.18);
      addMesh(shoulder, g.jaggedSlabRidge, armorMat, -0.16, 0.09, -0.02, 0, 0, 0.48, 1.15, 1.32, 1.15);
      addMesh(shoulder, g.jaggedSlabRidge, clothMat, 0.02, 0.11, 0.04, 0, 0, 0.12, 0.95, 1.12, 0.95);
      addMesh(shoulder, g.jaggedSlabRidge, armorMat, -0.10, 0.06, 0.09, 0.34, 0, 0.32, 0.85, 1.05, 0.85);
    } else if (shoulderStyle === 'layered_collar') {
      // The Ronin: layered samurai sode rectangular lamellar shoulder plates with crimson-amber trim!
      addMesh(shoulder, g.samuraiSodePlate, clothMat, side * 0.06, 0.05, 0, 0, 0, -side * 0.24, 1.02, 1.0, 1.0);
      addMesh(shoulder, g.samuraiSodeTrim, accentMat ?? armorMat, side * 0.06, 0.05, 0, 0, 0, -side * 0.24, 1.02, 1.0, 1.0);
      addMesh(shoulder, g.samuraiSodeTrim, armorMat, side * 0.05, 0.13, 0, 0, 0, -side * 0.24, 0.90, 0.95, 0.95);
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
        // Player: layered asymmetric dark-cloth + silver-trimmed shoulder mantle over left shoulder.
        addMesh(shoulder, g.travelerMantleCap, clothMat, -0.04, 0.06, -0.02, 0.12, 0.20, 0.32, 1.04, 1.04, 1.04);
        addMesh(shoulder, g.travelerMantleTrim, armorMat, -0.04, 0.06, -0.02, 0.12, 0.20, 0.32, 1.04, 1.04, 1.04);
      } else if (shoulderStyle === 'noble_plate') {
        // Spire Vanguard / Colonnade Lancer: upright winged silver knight shoulder flanges.
        addMesh(shoulder, g.noblePauldronWing, armorMat, side * 0.07, 0.06, -0.01, 0, 0, -side * 0.36);
      }
    }

    const elbow = new THREE.Group();
    elbow.name = side < 0 ? 'leftElbow' : 'rightElbow';
    elbow.position.set(0, -0.265, 0);
    const forearmMesh = addMesh(elbow, g.forearm, clothMat);
    const vambraceMesh = addMesh(elbow, g.vambraceTrim, armorMat);
    if (isModular) {
      limbScalables.push(forearmMesh, vambraceMesh);
    }
    if (
      isModular ||
      shoulderStyle === 'traveler_mantle' ||
      shoulderStyle === 'noble_plate' ||
      shoulderStyle === 'royal_mantle'
    ) {
      // Articulated armored bracer cuff accent at upper forearm.
      const bracerMesh = addMesh(elbow, g.bracerCuff, armorMat);
      if (isModular) limbScalables.push(bracerMesh);
    }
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
  bladeBaseAnchor.position.set(0, 0, -0.44);
  weaponMount.add(bladeBaseAnchor);

  const bladeTipAnchor = new THREE.Object3D();
  bladeTipAnchor.position.set(0, 0, -1.66);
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
    let sickleMat: THREE.Material = armorMat;
    if (style.bladeColor !== undefined) {
      sickleMat = createVibrantBladeMaterial(style.bladeColor, 0.46);
      ownedMaterials.push(sickleMat);
    }
    const rightSickle = new THREE.Group();
    rightSickle.rotation.x = -Math.PI / 2;
    addMesh(rightSickle, g.sickleHandle, clothMat);
    const rbMesh = addMesh(rightSickle, g.sickleBlade, sickleMat);
    rbMesh.userData.isBlade = true;
    weaponMount.add(rightSickle);

    const leftSickle = new THREE.Group();
    leftSickle.rotation.set(-Math.PI / 2, Math.PI, 0);
    addMesh(leftSickle, g.sickleHandle, clothMat);
    const lbMesh = addMesh(leftSickle, g.sickleBlade, sickleMat);
    lbMesh.userData.isBlade = true;
    leftWeaponMount.add(leftSickle);
  } else if (weaponStyle === 'amber_staff') {
    const staff = new THREE.Group();
    staff.rotation.x = -Math.PI * 0.42;
    const amberMat = new THREE.MeshStandardMaterial({
      color: 0xffb84d,
      emissive: 0xff9e2c,
      emissiveIntensity: 1.05,
      roughness: 0.25,
      flatShading: true,
    });
    ownedMaterials.push(amberMat);
    addMesh(staff, g.staffShaft, clothMat);
    addMesh(staff, g.staffCrown, armorMat);
    const orb = addMesh(staff, g.staffOrb, amberMat, 0, 0, 0, 0, 0, 0, 1, 1, 1, true);
    orb.userData.preserveColor = true;
    if (style.staffHaloColor !== undefined) {
      const haloMat = createVibrantBladeMaterial(style.staffHaloColor, 0.58);
      ownedMaterials.push(haloMat);
      const staffHalo = addMesh(staff, g.staffHaloRing, haloMat, 0, 1.58, 0, 0.32, 0, 0, 1, 1, 1, true);
      staffHalo.castShadow = false;
      staffHalo.userData.preserveColor = true;
      visualHooks.staffHaloMesh = staffHalo;
    }
    weaponMount.add(staff);
  } else if (weaponStyle === 'longspear') {
    const spear = new THREE.Group();
    spear.rotation.x = -Math.PI / 2;
    let headMat: THREE.Material = armorMat;
    if (style.bladeColor !== undefined) {
      headMat = createVibrantBladeMaterial(style.bladeColor, 0.54);
      ownedMaterials.push(headMat);
    }
    addMesh(spear, g.spearShaft, clothMat);
    addMesh(spear, g.spearCollar, armorMat);
    const spearHead = addMesh(spear, g.spearHead, headMat);
    spearHead.userData.isBlade = true;
    weaponMount.add(spear);
  } else if (weaponStyle === 'winged_longspear') {
    // The Spire Vanguard: Celestial Twin-Winged Sun-Halberd/Spear with fluted golden cross-wings & luminous solar spearhead (#ffe066).
    const spear = new THREE.Group();
    spear.rotation.x = -Math.PI / 2;
    const headMat = createVibrantBladeMaterial(style.bladeColor ?? 0xffe066, 0.56);
    ownedMaterials.push(headMat);
    addMesh(spear, g.wingedSpearShaft, clothMat);
    addMesh(spear, g.spearCollar, armorMat, 0, 0.22, 0, 0, 0, 0, 1.24, 1.24, 1.24);
    const disc = addMesh(spear, g.sunSpearDisc, headMat, 0, 0, 0, 0, 0, 0, 1, 1, 1, true);
    disc.userData.isBlade = true;
    const spearHead = addMesh(spear, g.wingedSpearHead, headMat, 0, 0, 0, 0, 0, 0, 1.12, 1.10, 1.12);
    spearHead.userData.isBlade = true;
    const wingR = addMesh(spear, g.sunSpearCrossWingR, headMat, 0.04, 1.94, 0, 0, 0, 0);
    wingR.userData.isBlade = true;
    const wingL = addMesh(spear, g.sunSpearCrossWingL, headMat, -0.04, 1.94, 0, 0, 0, 0);
    wingL.userData.isBlade = true;
    visualHooks.spearHeadMat = headMat;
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
    const bladeMat = createVibrantBladeMaterial(style.bladeColor ?? 0x5cf29c, 0.58);
    ownedMaterials.push(bladeMat);

    const rightShear = new THREE.Group();
    rightShear.rotation.x = -Math.PI / 2;
    addMesh(rightShear, g.sickleHandle, clothMat, 0, 0, 0, 0, 0, 0, 1.15, 1.15, 1.15);
    addMesh(rightShear, g.crescentShearPivot, armorMat, 0, 0, 0, Math.PI / 2, 0, 0);
    const rBlade = addMesh(rightShear, g.crescentShearBlade, bladeMat);
    rBlade.userData.isBlade = true;

    const joinedSecondary = new THREE.Group();
    joinedSecondary.name = 'joined_shear_blade';
    joinedSecondary.rotation.set(0, Math.PI, 0.14);
    const jBlade = addMesh(joinedSecondary, g.crescentShearBlade, bladeMat);
    jBlade.userData.isBlade = true;
    rightShear.add(joinedSecondary);
    visualHooks.joinedShearBlade = joinedSecondary;
    weaponMount.add(rightShear);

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
  // Glossy ribbed dark leather thighs, shins, greaves & boots (`leatherMat` -> charMaskRT Blue)
  // accented by metallic Forged-Symbol knee-cap guards (`armorMat` -> charMaskRT Red).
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
    const thighMesh = addMesh(hip, g.thigh, leatherMat);

    const knee = new THREE.Group();
    knee.name = side < 0 ? 'leftKnee' : 'rightKnee';
    knee.position.set(0, -0.39, 0);
    const shinMesh = addMesh(knee, g.shin, leatherMat);
    const greaveMesh = addMesh(knee, g.greavePlate, leatherMat);
    if (isModular) {
      limbScalables.push(thighMesh, shinMesh, greaveMesh);
    }
    if (
      isModular ||
      shoulderStyle === 'traveler_mantle' ||
      shoulderStyle === 'jagged_slab' ||
      shoulderStyle === 'noble_plate' ||
      shoulderStyle === 'royal_mantle'
    ) {
      // Layered faceted metallic knee greave cap accent.
      const kneeCap = addMesh(knee, g.kneeCapGuard, armorMat);
      if (isModular) limbScalables.push(kneeCap);
    }
    hip.add(knee);

    const foot = new THREE.Group();
    foot.name = side < 0 ? 'leftFoot' : 'rightFoot';
    foot.position.set(0, -0.39, 0);
    addMesh(foot, g.foot, leatherMat);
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

  const addCapeMesh = (
    parent: THREE.Object3D,
    geo: THREE.BufferGeometry,
    px = 0,
    py = 0,
    pz = 0,
    rx = 0,
    ry = 0,
    rz = 0,
    sx = 1,
    sy = 1,
    sz = 1,
  ): THREE.Mesh => {
    const m = addMesh(parent, geo, capeMat, px, py, pz, rx, ry, rz, sx, sy, sz);
    m.userData.charMaterialKind = 'cloth' satisfies CharMaterialKind;
    m.userData.capeAnimUniforms = capeAnimRefs;
    return m;
  };

  const backAcc = style.backAccessory ?? 'standard_cloak';
  if (isModular) {
    const cw = style.cloakWidth;
    const cl = style.cloakLength;
    const scarfMat = accentMat ?? armorMat;

    // 1. Flowing Cape (Traveler / Sentinel): sculpted 14x12 pleated drapery cape + outer velvet mantle + asymmetric scarf streamer
    const capeUp = new THREE.Group();
    addMesh(capeUp, g.cloakClasp, armorMat, 0, -0.01, 0.01);
    addMesh(capeUp, g.travelerOuterMantle, clothMat, 0, 0.02, -0.032, 0.08, 0, 0, cw * 1.04, 1.0, 1);
    const sculptedCapeMesh = addCapeMesh(capeUp, g.sculptedCape, 0, 0, 0, 0, 0, 0, cw, cl, 1);
    const sUpM = addMesh(capeUp, g.scarfUpper, scarfMat, -0.17, 0.01, -0.055, 0.06, 0, -0.10, 1, cl * 1.04, 1);
    sUpM.userData.charMaterialKind = 'cloth' satisfies CharMaterialKind;
    cloakUpper.add(capeUp);

    const capeMid = new THREE.Group();
    const sMidM = addMesh(capeMid, g.scarfMid, scarfMat, -0.19, 0.0, -0.052, 0.08, 0, -0.12, 1, cl * 1.06, 1);
    sMidM.userData.charMaterialKind = 'cloth' satisfies CharMaterialKind;
    cloakMid.add(capeMid);

    const capeLow = new THREE.Group();
    const sLowM = addMesh(capeLow, g.scarfLower, scarfMat, -0.21, 0.0, -0.048, 0.10, 0, -0.14, 1, cl * 1.08, 1);
    sLowM.userData.charMaterialKind = 'cloth' satisfies CharMaterialKind;
    cloakLower.add(capeLow);

    cloakLengthScalables.push(sculptedCapeMesh, sUpM, sMidM, sLowM);
    modularLowerGroups.flowing_cape.push(capeUp, capeMid, capeLow);

    // 2. Tunic (Ashen Stalker): lean back with subtle swaying twin cloth ribbons (no bulky cape)
    const tunicRibUp = new THREE.Group();
    const tr0 = addMesh(tunicRibUp, g.shawlStripUpper, clothMat, -0.12, 0, 0, 0, 0, -0.06, 0.85, cl * 0.72, 1);
    const tr1 = addMesh(tunicRibUp, g.shawlStripUpper, scarfMat, 0.12, 0, 0, 0, 0, 0.06, 0.85, cl * 0.72, 1);
    tr1.userData.charMaterialKind = 'cloth' satisfies CharMaterialKind;
    tunicRibUp.visible = false;
    cloakUpper.add(tunicRibUp);
    cloakLengthScalables.push(tr0, tr1);
    modularLowerGroups.tunic.push(tunicRibUp);

    // 3. Split Robes (Pale Sovereign / Ronin): sculpted twin 14x12 split velvet robe tails + metallic mantle trim
    const splitRoot = new THREE.Group();
    splitRoot.name = 'mod_split_robes_root';
    addMesh(splitRoot, g.royalMantleTrim, armorMat, 0, 0.01, -0.01, 0, 0, 0, cw * 1.05, 1, 1);

    const tailLeft = new THREE.Group();
    tailLeft.name = 'haori_tail_left';
    tailLeft.position.set(-0.15 * cw, 0, 0);
    const tlDrape = addCapeMesh(tailLeft, g.sculptedSplitCape, 0, 0, 0, 0, 0, 0, cw * 1.04, cl, 1);
    const tailLeftMid = new THREE.Group();
    tailLeftMid.position.set(0, -0.34 * cl, -0.008);
    const tailLeftLow = new THREE.Group();
    tailLeftLow.position.set(0, -0.36 * cl, -0.006);
    tailLeftMid.add(tailLeftLow);
    tailLeft.add(tailLeftMid);
    splitRoot.add(tailLeft);

    const tailRight = new THREE.Group();
    tailRight.name = 'haori_tail_right';
    tailRight.position.set(0.15 * cw, 0, 0);
    const trDrape = addCapeMesh(tailRight, g.sculptedSplitCape, 0, 0, 0, 0, 0, 0, cw * 1.04, cl, 1);
    const tailRightMid = new THREE.Group();
    tailRightMid.position.set(0, -0.34 * cl, -0.008);
    const tailRightLow = new THREE.Group();
    tailRightLow.position.set(0, -0.36 * cl, -0.006);
    tailRightMid.add(tailRightLow);
    tailRight.add(tailRightMid);
    splitRoot.add(tailRight);

    splitRoot.visible = false;
    cloakUpper.add(splitRoot);
    visualHooks.splitTailLeft = tailLeft;
    visualHooks.splitTailRight = tailRight;
    modSplitLeftMid = tailLeftMid;
    modSplitLeftLow = tailLeftLow;
    modSplitRightMid = tailRightMid;
    modSplitRightLow = tailRightLow;
    cloakLengthScalables.push(tlDrape, trDrape);
    modularLowerGroups.split_robes.push(splitRoot);

    // 4. Hakama Skirt back sash tail (pairs with flared kusazuri/obi skirt panels on pelvis)
    const hakamaBackUp = new THREE.Group();
    const hbUp = addMesh(hakamaBackUp, g.scarfUpper, scarfMat, 0, 0.0, -0.02, 0.04, 0, 0, 1.3, cl * 0.85, 1);
    hbUp.userData.charMaterialKind = 'cloth' satisfies CharMaterialKind;
    hakamaBackUp.visible = false;
    cloakUpper.add(hakamaBackUp);
    const hakamaBackMid = new THREE.Group();
    const hbMid = addMesh(hakamaBackMid, g.scarfMid, clothMat, 0, 0.0, -0.02, 0.06, 0, 0, 1.3, cl * 0.85, 1);
    hakamaBackMid.visible = false;
    cloakMid.add(hakamaBackMid);
    cloakLengthScalables.push(hbUp, hbMid);
    modularLowerGroups.hakama_skirt.push(hakamaBackUp, hakamaBackMid);
  } else if (style.cloakLength > 0.05) {
    const cw = style.cloakWidth;
    const cl = style.cloakLength;
    if (backAcc === 'traveler_scarf') {
      // Player: sculpted 14x12 velvet drapery cloak + outer mantle + asymmetric woven scarf streamer
      const scarfMat = accentMat ?? armorMat;
      addMesh(cloakUpper, g.cloakClasp, armorMat, 0, -0.01, 0.01);
      addMesh(cloakUpper, g.travelerOuterMantle, clothMat, 0, 0.02, -0.032, 0.08, 0, 0, cw * 1.04, 1.0, 1);
      addCapeMesh(cloakUpper, g.sculptedCape, 0, 0, 0, 0, 0, 0, cw, cl, 1);
      const su = addMesh(cloakUpper, g.scarfUpper, scarfMat, -0.17, 0.01, -0.055, 0.06, 0, -0.10, 1, cl * 1.06, 1);
      const sm = addMesh(cloakMid, g.scarfMid, scarfMat, -0.19, 0.0, -0.052, 0.08, 0, -0.12, 1, cl * 1.08, 1);
      const sl = addMesh(cloakLower, g.scarfLower, scarfMat, -0.21, 0.0, -0.048, 0.10, 0, -0.14, 1, cl * 1.12, 1);
      su.userData.charMaterialKind = 'cloth' satisfies CharMaterialKind;
      sm.userData.charMaterialKind = 'cloth' satisfies CharMaterialKind;
      sl.userData.charMaterialKind = 'cloth' satisfies CharMaterialKind;
    } else if (backAcc === 'tattered_cape') {
      // Hollow Sentinel: wide sculpted 14x12 tattered velvet grave-cape with jagged hem.
      addMesh(cloakUpper, g.cloakClasp, armorMat, 0, -0.01, 0.01, 0, 0, 0, 1.38, 1.15, 1);
      addCapeMesh(cloakUpper, g.sculptedTatteredCape, 0, 0, 0, 0, 0, 0, cw * 1.12, cl, 1);
    } else if (backAcc === 'shawl_strips') {
      // Blind Gardener: sculpted tattered woven cloak flanked by trailing ragged linen strips.
      addCapeMesh(cloakUpper, g.sculptedTatteredCape, 0, 0, 0, 0, 0, 0, cw * 0.92, cl * 1.04, 1);
      const offsets = [-0.22, 0.22];
      for (let i = 0; i < offsets.length; i++) {
        const ox = offsets[i] * cw;
        addMesh(cloakUpper, g.shawlStripUpper, clothMat, ox, 0, -0.03, 0, 0, ox * 0.18, 0.9, cl, 1);
        addMesh(cloakMid, g.shawlStripMid, clothMat, ox * 1.08, 0, -0.03, 0, 0, ox * 0.22, 0.9, cl, 1);
        addMesh(cloakLower, g.shawlStripLower, clothMat, ox * 1.16, 0, -0.03, 0, 0, ox * 0.24, 0.9, cl * 0.96, 1);
      }
    } else if (backAcc === 'split_haori') {
      // The Ronin: sculpted 14x12 split velvet haori drapery tails that part & whip dynamically!
      const tailLeft = new THREE.Group();
      tailLeft.name = 'haori_tail_left';
      tailLeft.position.set(-0.14 * cw, 0, 0);
      addCapeMesh(tailLeft, g.sculptedSplitCape, 0, 0, 0, 0, 0, 0, cw, cl, 1);
      cloakUpper.add(tailLeft);

      const tailRight = new THREE.Group();
      tailRight.name = 'haori_tail_right';
      tailRight.position.set(0.14 * cw, 0, 0);
      addCapeMesh(tailRight, g.sculptedSplitCape, 0, 0, 0, 0, 0, 0, cw, cl, 1);
      cloakUpper.add(tailRight);

      visualHooks.splitTailLeft = tailLeft;
      visualHooks.splitTailRight = tailRight;
    } else if (backAcc === 'banner_cape') {
      // Spire Vanguard: sculpted 14x12 swallowtail heraldic velvet banner-cape + Articulated Swept Gilded Seraph Wings
      // + Floating Radiant Halo & 4 Orbiting Golden Prism-Spear Shards!
      addMesh(cloakUpper, g.cloakClasp, armorMat, 0, 0.02, 0.01, 0, 0, 0, 1.35, 1.15, 1);
      addCapeMesh(cloakUpper, g.sculptedBannerCape, 0, 0.02, 0, 0, 0, 0, cw, cl, 1);

      // Articulated swept gilded seraph wings mounted on upper back flanking the banner-cape.
      const wingGlowMat = createVibrantBladeMaterial(0xf2d488, 0.44);
      ownedMaterials.push(wingGlowMat);

      const wingLeft = new THREE.Group();
      wingLeft.name = 'seraph_wing_left';
      wingLeft.position.set(-0.14, 0.36, -0.155);
      const wLPri = addMesh(wingLeft, g.seraphWingPrimaryL, armorMat);
      const wLSec = addMesh(wingLeft, g.seraphWingSecondaryL, wingGlowMat, -0.02, 0.02, -0.032, 0, 0, 0, 1, 1, 1, true);
      wLPri.castShadow = true;
      wLSec.castShadow = false;
      wLSec.userData.preserveColor = true;
      wLSec.userData.phaseDrivenEmissive = true;
      torso.add(wingLeft);

      const wingRight = new THREE.Group();
      wingRight.name = 'seraph_wing_right';
      wingRight.position.set(0.14, 0.36, -0.155);
      const wRPri = addMesh(wingRight, g.seraphWingPrimaryR, armorMat);
      const wRSec = addMesh(wingRight, g.seraphWingSecondaryR, wingGlowMat, 0.02, 0.02, -0.032, 0, 0, 0, 1, 1, 1, true);
      wRPri.castShadow = true;
      wRSec.castShadow = false;
      wRSec.userData.preserveColor = true;
      wRSec.userData.phaseDrivenEmissive = true;
      torso.add(wingRight);

      // Floating Radiant Halo & 4 Orbiting Golden Prism-Spear Shards behind the shoulders!
      const haloMat = createVibrantBladeMaterial(0xffda68, 0.54);
      const prismMat = createVibrantBladeMaterial(0xffe066, 0.58);
      ownedMaterials.push(haloMat, prismMat);

      const haloGroup = new THREE.Group();
      haloGroup.name = 'spire_vanguard_halo';
      haloGroup.position.set(0, 0.58, -0.25);
      const haloRing = addMesh(haloGroup, g.seraphHaloRing, haloMat, 0, 0, 0, 0, 0, 0, 1, 1, 1, true);
      haloRing.castShadow = false;
      haloRing.userData.preserveColor = true;
      haloRing.userData.phaseDrivenEmissive = true;

      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        const ray = addMesh(
          haloGroup,
          g.seraphHaloRay,
          haloMat,
          Math.cos(a) * 0.42,
          Math.sin(a) * 0.42,
          0,
          0,
          0,
          a - Math.PI * 0.5,
          1,
          i % 2 === 0 ? 1.2 : 0.78,
          1,
          true,
        );
        ray.castShadow = false;
        ray.userData.preserveColor = true;
        ray.userData.phaseDrivenEmissive = true;
      }

      const prismShards: THREE.Mesh[] = [];
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2;
        const shard = addMesh(
          haloGroup,
          g.prismSpearShard,
          prismMat,
          Math.cos(a) * 0.56,
          Math.sin(a) * 0.56,
          0,
          0,
          0,
          a - Math.PI * 0.5,
          1,
          1,
          1,
          true,
        );
        shard.castShadow = false;
        shard.userData.preserveColor = true;
        shard.userData.phaseDrivenEmissive = true;
        prismShards.push(shard);
      }

      torso.add(haloGroup);
      visualHooks.haloGroup = haloGroup;
      visualHooks.prismShards = prismShards;
      visualHooks.wingLeft = wingLeft;
      visualHooks.wingRight = wingRight;
      visualHooks.haloMat = haloMat;
      visualHooks.prismMat = prismMat;
      visualHooks.wingGlowMat = wingGlowMat;
    } else if (backAcc === 'royal_cloak') {
      // Pale Sovereign: wide sculpted 14x12 tattered royal velvet mantle with metallic ivory-gold upper trim.
      addMesh(cloakUpper, g.royalMantleTrim, armorMat, 0, 0.01, -0.01, 0, 0, 0, cw, 1, 1);
      addCapeMesh(cloakUpper, g.sculptedTatteredCape, 0, 0, 0, 0, 0, 0, cw * 1.15, cl, 1);
    } else {
      addMesh(cloakUpper, g.cloakClasp, armorMat, 0, -0.01, 0.01);
      addCapeMesh(cloakUpper, g.sculptedCape, 0, 0, 0, 0, 0, 0, cw, cl, 1);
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

  const modularBody: RigModularBodyHandles | null =
    isModular &&
    modularHeadGroups &&
    accentMat &&
    modSplitLeftMid &&
    modSplitLeftLow &&
    modSplitRightMid &&
    modSplitRightLow
      ? {
          headGroups: modularHeadGroups,
          shoulderGroups: modularShoulderGroups,
          lowerGroups: modularLowerGroups,
          torsoScalables,
          pelvisScalables,
          limbScalables,
          cloakLengthScalables,
          splitLeftMid: modSplitLeftMid,
          splitLeftLow: modSplitLeftLow,
          splitRightMid: modSplitRightMid,
          splitRightLow: modSplitRightLow,
          baseShoulderWidth: style.shoulderWidth,
          baseTorsoWidth: style.torsoWidth,
          baseWaistWidth: waistW,
          clothMat,
          capeMat,
          leatherMat,
          armorMat,
          accentMat,
          rimBrightnessUniform,
          clothUniforms,
        }
      : null;

  return new ArticulatedRig(
    joints,
    style,
    ownedMaterials,
    pelvisBaseY,
    clothUniforms,
    visualHooks,
    modularBody,
  );
}
