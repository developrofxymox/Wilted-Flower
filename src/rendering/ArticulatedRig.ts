import * as THREE from 'three';
import { applyV2SurfacePatch, untrackV2Materials } from './ProceduralNormals';

export type RigAnimationState =
  | 'idle'
  | 'run'
  | 'dash'
  | 'slash'
  | 'thrust'
  | 'slam'
  | 'spiral_cast'
  | 'phase_shift'
  | 'parry'
  | 'stagger'
  | 'punish_recover';
export type RigHeadStyle = 'hood_visor' | 'helm' | 'kasa' | 'hood' | 'crown';
export type RigWeaponStyle =
  | 'none'
  | 'odachi'
  | 'cleaver'
  | 'twin_sickles'
  | 'amber_staff'
  | 'longspear'
  | 'greatsword'
  | 'broken_greatsword'
  | 'crescent_shears';

export interface RigStyleConfig {
  /** Overall character height multiplier (1.0 ~= 1.90 world units). */
  heightScale: number;
  /** Half-distance between shoulder pivots. */
  shoulderWidth: number;
  /** Torso silhouette width multiplier. */
  torsoWidth: number;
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

export const PLAYER_TRAVELER_RIG_STYLE: Readonly<RigStyleConfig> = {
  heightScale: 1.0,
  shoulderWidth: 0.25,
  torsoWidth: 1.0,
  clothColor: 0x131820,
  armorColor: 0xb8c8dc,
  bladeColor: PLAYER_BLADE_COLOR,
  headStyle: 'hood_visor',
  leftPauldronScale: 1.24, // Broader asymmetric shield-side silver pauldron
  rightPauldronScale: 0.86, // Sleeker sword-arm pauldron for full slash range
  cloakLength: 1.08,
  cloakWidth: 1.04,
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
  /** Normalized 0..1 progress inside `slash`, `parry`, `dash`, or `stagger`. */
  stateProgress: number;
  /** Optional lower-body travel yaw offset relative to upper-body aim (radians). */
  legsYawOffset?: number;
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

export class ArticulatedRig {
  public readonly joints: ArticulatedRigJoints;
  public readonly root: THREE.Group;
  public readonly style: Readonly<RigStyleConfig>;

  private readonly ownedMaterials: THREE.Material[];
  private readonly pelvisBaseY: number;

  // Procedural locomotion & secondary cloak state (all scalar primitives — zero allocations).
  private elapsed = 0;
  private stridePhase = 0;
  private runBlend = 0;
  private smoothedLegsYaw = 0;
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

  constructor(
    joints: ArticulatedRigJoints,
    style: Readonly<RigStyleConfig>,
    ownedMaterials: THREE.Material[],
    pelvisBaseY: number,
  ) {
    this.joints = joints;
    this.root = joints.root;
    this.style = style;
    this.ownedMaterials = ownedMaterials;
    this.pelvisBaseY = pelvisBaseY;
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

    const j = this.joints;
    const dampFast = 1 - Math.exp(-18 * dt);
    const dampMed = 1 - Math.exp(-12 * dt);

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
    // 1. LOWER BODY (Pelvis + Legs + Knees + Feet)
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
    } else if (state === 'slam') {
      // Overhead leap/heft during windup (0..0.38), crushing drop on impact (0.38..0.70).
      if (progress < 0.38) {
        const u = smoothstep(0, 0.38, progress);
        pelvisYOffset = lerp(0, 0.10, u);
        lHipX = -0.18 * u;
        rHipX = 0.22 * u;
        lKneeX = 0.24 * u;
        rKneeX = 0.26 * u;
      } else if (progress < 0.70) {
        const u = smoothstep(0.38, 0.70, progress);
        pelvisYOffset = lerp(0.10, -0.18, u);
        lHipX = lerp(-0.18, -0.52, u);
        rHipX = lerp(0.22, 0.44, u);
        lKneeX = lerp(0.24, 0.72, u);
        rKneeX = lerp(0.26, 0.68, u);
      } else {
        const u = smoothstep(0.70, 1.0, progress);
        pelvisYOffset = lerp(-0.18, 0, u);
        lHipX = lerp(-0.52, -0.08, u);
        rHipX = lerp(0.44, 0.10, u);
        lKneeX = lerp(0.72, 0.14, u);
        rKneeX = lerp(0.68, 0.14, u);
      }
    } else if (state === 'thrust') {
      // Deep fencing/lancer lunge stance during active piercing thrust.
      if (progress < 0.30) {
        const u = smoothstep(0, 0.30, progress);
        pelvisYOffset = -0.06 * u;
        pelvisYaw = -0.35 * u;
        lHipX = -0.20 * u;
        rHipX = 0.28 * u;
        lKneeX = 0.30 * u;
        rKneeX = 0.38 * u;
      } else if (progress < 0.68) {
        const u = smoothstep(0.30, 0.68, progress);
        pelvisYOffset = lerp(-0.06, -0.16, u);
        pelvisYaw = lerp(-0.35, 0.24, u);
        lHipX = lerp(-0.20, -0.72, u);
        rHipX = lerp(0.28, 0.64, u);
        lKneeX = lerp(0.30, 0.78, u);
        rKneeX = lerp(0.38, 0.56, u);
      } else {
        const u = smoothstep(0.68, 1.0, progress);
        pelvisYOffset = lerp(-0.16, 0, u);
        pelvisYaw = lerp(0.24, 0, u);
        lHipX = lerp(-0.72, -0.08, u);
        rHipX = lerp(0.64, 0.10, u);
        lKneeX = lerp(0.78, 0.14, u);
        rKneeX = lerp(0.56, 0.14, u);
      }
    } else if (state === 'spiral_cast') {
      // Wide grounded channeling stance.
      pelvisYOffset = -0.05 + Math.sin(progress * Math.PI * 4) * 0.02;
      lHipX = -0.18;
      rHipX = 0.18;
      lKneeX = 0.26;
      rKneeX = 0.26;
    } else if (state === 'phase_shift') {
      // Crouch gather (0..0.35) then explosive rising eruption (0.35..1.0).
      if (progress < 0.35) {
        const u = smoothstep(0, 0.35, progress);
        pelvisYOffset = -0.16 * u;
        lKneeX = 0.52 * u;
        rKneeX = 0.52 * u;
      } else {
        const u = smoothstep(0.35, 1.0, progress);
        pelvisYOffset = lerp(-0.16, 0.06, u);
        lKneeX = lerp(0.52, 0.10, u);
        rKneeX = lerp(0.52, 0.10, u);
      }
    } else if (state === 'stagger') {
      // Recoil step back.
      const recoil = Math.sin(progress * Math.PI);
      pelvisYOffset = -0.07 * recoil;
      lHipX = 0.22 * recoil;
      rHipX = -0.18 * recoil;
      lKneeX = 0.32 * recoil;
      rKneeX = 0.28 * recoil;
    } else if (state === 'punish_recover') {
      // Relaxed wide-rooted recovery stance during a post-attack punish window.
      const hold =
        progress < 0.80
          ? smoothstep(0, 0.16, progress)
          : 1 - smoothstep(0.80, 1.0, progress);
      const heave = Math.sin(this.elapsed * 3.4) * 0.018 * hold;
      pelvisYOffset = -0.10 * hold + heave;
      lHipX = -0.14 * hold;
      rHipX = 0.14 * hold;
      lKneeX = 0.14 + 0.22 * hold;
      rKneeX = 0.14 + 0.22 * hold;
      lFootX = -lKneeX * 0.35;
      rFootX = -rKneeX * 0.35;
    }

    j.pelvis.position.y = this.pelvisBaseY + pelvisYOffset;
    j.pelvis.rotation.y = pelvisYaw;
    j.leftHip.rotation.x = lHipX;
    j.rightHip.rotation.x = rHipX;
    j.leftKnee.rotation.x = lKneeX;
    j.rightKnee.rotation.x = rKneeX;
    j.leftFoot.rotation.x = lFootX;
    j.rightFoot.rotation.x = rFootX;

    // ------------------------------------------------------------------
    // 2. UPPER BODY TARGETS (Torso, Head, Arms, Weapon Hand Socket)
    // ------------------------------------------------------------------
    // Base idle / run targets: blade held low and slightly angled at the right side.
    const baseHunch = this.style.hunchPitch ?? 0;
    let tPitch = baseHunch + (0.04 + idleBreath * 0.025) * (1 - rb) + 0.22 * rb;
    let tYaw = -pelvisYaw - swing * 0.15 * rb;
    let tRoll = -swing * 0.04 * rb;
    let hPitch = -tPitch * 0.45;
    let hYaw = 0;

    let lsX = swing * 0.58 * rb + 0.08 * (1 - rb);
    let lsY = 0.0;
    let lsZ = 0.14 * (1 - rb) + 0.10 * rb;
    let leX = -Math.max(0, -Math.sin(this.stridePhase - 0.75)) * 0.65 * rb - 0.24;

    // Right arm carries the blade low and slightly angled forward-right in idle/run.
    let rsX = -swing * 0.32 * rb - 0.18 * (1 - rb) - 0.12 * rb;
    let rsY = -0.14;
    let rsZ = -0.18;
    let reX = -0.36 - 0.18 * rb;
    let rhX = 0.16;
    let rhY = -0.22;
    let rhZ = 0.18;

    let poseDamp = dampMed;
    let cloakExtraPitch = 0;
    let cloakExtraYaw = 0;

    if (state === 'dash') {
      // Deep forward lunge, arms swept cleanly back behind the shoulders.
      tPitch = 0.44;
      tYaw = -pelvisYaw * 0.6;
      tRoll = 0;
      hPitch = -0.26;
      lsX = 0.78;
      lsZ = 0.26;
      leX = -0.22;
      rsX = 0.82;
      rsY = -0.2;
      rsZ = -0.32;
      reX = -0.18;
      rhX = 0.35;
      rhY = -0.35;
      rhZ = 0.1;
      poseDamp = dampFast;
      cloakExtraPitch = 0.52;
    } else if (state === 'slash') {
      // Distinct 3-phase articulated sword swing synced to Weapon timings:
      //   0.00..0.23 Windup (0.08s): torso coiled right, right arm pulled back & up.
      //   0.23..0.54 Active arc (0.11s): explosive torso twist + sweeping blade follow-through.
      //   0.54..1.00 Recovery (0.16s): smooth return to guard (cancellable at >= 0.77).
      poseDamp = 1 - Math.exp(-36 * dt);
      if (progress < 0.23) {
        const u = smoothstep(0, 0.23, progress);
        tPitch = lerp(0.14, 0.20, u);
        tYaw = -pelvisYaw + lerp(0, -0.72, u);
        tRoll = lerp(0, -0.10, u);
        hYaw = lerp(0, 0.44, u);

        rsX = lerp(-0.22, -0.80, u);
        rsY = lerp(-0.14, -0.76, u);
        rsZ = lerp(-0.18, -0.70, u);
        reX = lerp(-0.36, -0.94, u);
        rhX = lerp(0.16, -0.32, u);
        rhY = lerp(-0.22, -0.60, u);
        rhZ = lerp(0.18, -0.48, u);

        lsX = lerp(0.08, -0.50, u);
        lsZ = lerp(0.14, 0.34, u);
        leX = lerp(-0.24, -0.72, u);
        cloakExtraYaw = -0.30 * u;
      } else if (progress < 0.54) {
        const u = smoothstep(0.23, 0.54, progress);
        tPitch = lerp(0.20, 0.32, u);
        tYaw = -pelvisYaw + lerp(-0.72, 0.92, u);
        tRoll = lerp(-0.10, 0.15, u);
        hYaw = lerp(0.44, -0.50, u);

        rsX = lerp(-0.80, -1.20, u);
        rsY = lerp(-0.76, 1.08, u);
        rsZ = lerp(-0.70, 0.28, u);
        reX = lerp(-0.94, -0.16, u);
        rhX = lerp(-0.32, 0.14, u);
        rhY = lerp(-0.60, 0.74, u);
        rhZ = lerp(-0.48, 0.66, u);

        lsX = lerp(-0.50, 0.58, u);
        lsZ = lerp(0.34, 0.28, u);
        leX = lerp(-0.72, -0.34, u);
        cloakExtraPitch = 0.26 * Math.sin(u * Math.PI);
        cloakExtraYaw = lerp(-0.30, 0.48, u);
      } else {
        const u = smoothstep(0.54, 1.0, progress);
        tPitch = lerp(0.32, 0.12, u);
        tYaw = -pelvisYaw + lerp(0.92, 0.0, u);
        tRoll = lerp(0.15, 0.0, u);
        hYaw = lerp(-0.50, 0.0, u);

        rsX = lerp(-1.20, -0.22, u);
        rsY = lerp(1.08, -0.14, u);
        rsZ = lerp(0.28, -0.18, u);
        reX = lerp(-0.16, -0.38, u);
        rhX = lerp(0.14, 0.16, u);
        rhY = lerp(0.74, -0.22, u);
        rhZ = lerp(0.66, 0.18, u);

        lsX = lerp(0.58, 0.08, u);
        lsZ = lerp(0.28, 0.14, u);
        leX = lerp(-0.34, -0.24, u);
        cloakExtraYaw = lerp(0.45, 0.0, u);
      }
    } else if (state === 'thrust') {
      // Crisp piercing spear/blade thrust: coil back (0..0.30), drive forward (0.30..0.68), recover.
      poseDamp = 1 - Math.exp(-34 * dt);
      if (progress < 0.30) {
        const u = smoothstep(0, 0.30, progress);
        tPitch = baseHunch + lerp(0.08, 0.22, u);
        tYaw = -pelvisYaw + lerp(0, -0.58, u);
        hYaw = lerp(0, 0.42, u);
        rsX = lerp(-0.20, 0.52, u);
        rsY = lerp(-0.14, -0.35, u);
        rsZ = lerp(-0.18, -0.30, u);
        reX = lerp(-0.36, -1.25, u);
        rhX = lerp(0.16, 0.28, u);
        rhY = lerp(-0.22, 0.05, u);
        rhZ = lerp(0.18, 0.05, u);
        lsX = lerp(0.08, -0.95, u);
        lsZ = lerp(0.14, 0.16, u);
        leX = lerp(-0.24, -0.25, u);
        cloakExtraYaw = -0.24 * u;
      } else if (progress < 0.68) {
        const u = smoothstep(0.30, 0.68, progress);
        tPitch = baseHunch + lerp(0.22, 0.42, u);
        tYaw = -pelvisYaw + lerp(-0.58, 0.48, u);
        hYaw = lerp(0.42, -0.32, u);
        rsX = lerp(0.52, -1.52, u);
        rsY = lerp(-0.35, 0.14, u);
        rsZ = lerp(-0.30, -0.06, u);
        reX = lerp(-1.25, -0.06, u);
        rhX = lerp(0.28, 0.04, u);
        rhY = lerp(0.05, 0.0, u);
        rhZ = lerp(0.05, 0.0, u);
        lsX = lerp(-0.95, 0.62, u);
        lsZ = lerp(0.16, 0.34, u);
        leX = lerp(-0.25, -0.35, u);
        cloakExtraPitch = 0.48 * Math.sin(u * Math.PI);
        cloakExtraYaw = lerp(-0.24, 0.32, u);
      } else {
        const u = smoothstep(0.68, 1.0, progress);
        tPitch = baseHunch + lerp(0.42, 0.08, u);
        tYaw = -pelvisYaw + lerp(0.48, 0.0, u);
        rsX = lerp(-1.52, -0.20, u);
        rsY = lerp(0.14, -0.14, u);
        rsZ = lerp(-0.06, -0.18, u);
        reX = lerp(-0.06, -0.36, u);
        rhX = lerp(0.04, 0.16, u);
        rhY = lerp(0.0, -0.22, u);
        rhZ = lerp(0.0, 0.18, u);
        lsX = lerp(0.62, 0.08, u);
        lsZ = lerp(0.34, 0.14, u);
        leX = lerp(-0.35, -0.24, u);
      }
    } else if (state === 'slam') {
      // Heavy overhead weapon slam: hoist overhead (0..0.38), crush earthward (0.38..0.70), recover.
      poseDamp = 1 - Math.exp(-30 * dt);
      if (progress < 0.38) {
        const u = smoothstep(0, 0.38, progress);
        tPitch = baseHunch + lerp(0.06, -0.22, u);
        hPitch = lerp(0, 0.18, u);
        rsX = lerp(-0.20, -2.55, u);
        rsY = lerp(-0.14, 0.12, u);
        rsZ = lerp(-0.18, -0.14, u);
        reX = lerp(-0.36, -0.52, u);
        rhX = lerp(0.16, -0.26, u);
        lsX = lerp(0.08, -2.20, u);
        lsZ = lerp(0.14, 0.24, u);
        leX = lerp(-0.24, -0.58, u);
        cloakExtraPitch = -0.10 * u;
      } else if (progress < 0.70) {
        const u = smoothstep(0.38, 0.70, progress);
        tPitch = baseHunch + lerp(-0.22, 0.56, u);
        hPitch = lerp(0.18, -0.24, u);
        rsX = lerp(-2.55, -0.44, u);
        rsY = lerp(0.12, 0.10, u);
        rsZ = lerp(-0.14, -0.06, u);
        reX = lerp(-0.52, -0.18, u);
        rhX = lerp(-0.26, 0.42, u);
        lsX = lerp(-2.20, -0.48, u);
        lsZ = lerp(0.24, 0.18, u);
        leX = lerp(-0.58, -0.24, u);
        cloakExtraPitch = 0.62 * Math.sin(u * Math.PI);
      } else {
        const u = smoothstep(0.70, 1.0, progress);
        tPitch = baseHunch + lerp(0.56, 0.08, u);
        rsX = lerp(-0.44, -0.20, u);
        reX = lerp(-0.18, -0.36, u);
        rhX = lerp(0.42, 0.16, u);
        lsX = lerp(-0.48, 0.08, u);
        lsZ = lerp(0.18, 0.14, u);
        leX = lerp(-0.24, -0.24, u);
      }
    } else if (state === 'spiral_cast') {
      // Wide-armed bullet-hell channeling stance with rhythmic torso sweep.
      poseDamp = 1 - Math.exp(-22 * dt);
      const sway = Math.sin(progress * Math.PI * 4);
      tPitch = baseHunch - 0.08;
      tYaw = -pelvisYaw + sway * 0.44;
      tRoll = -sway * 0.10;
      hPitch = -0.10;
      rsX = -1.32;
      rsY = 0.25 + sway * 0.25;
      rsZ = -0.82;
      reX = -0.28;
      rhX = -0.12;
      rhZ = -0.24;
      lsX = -1.32;
      lsY = -0.25 + sway * 0.25;
      lsZ = 0.82;
      leX = -0.28;
      cloakExtraPitch = 0.44;
      cloakExtraYaw = -sway * 0.38;
    } else if (state === 'phase_shift') {
      // Dramatic 0.85s phase transition: gather inward (0..0.35), erupt arms wide (0.35..1.0).
      poseDamp = 1 - Math.exp(-26 * dt);
      if (progress < 0.35) {
        const u = smoothstep(0, 0.35, progress);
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
        const u = smoothstep(0.35, 1.0, progress);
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
        cloakExtraPitch = 0.72 * Math.sin(u * Math.PI);
      }
    } else if (state === 'parry') {
      // Shoulders squared, weapon snapped diagonally across chest guard.
      poseDamp = 1 - Math.exp(-28 * dt);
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
      // Recoil lean backward with arms splayed wide.
      poseDamp = 1 - Math.exp(-24 * dt);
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
      // Visibly relaxed Souls-style punish pose: forward slouch + lowered weapon arm.
      poseDamp = 1 - Math.exp(-10 * dt);
      const hold =
        progress < 0.80
          ? smoothstep(0, 0.16, progress)
          : 1 - smoothstep(0.80, 1.0, progress);
      const heave = Math.sin(this.elapsed * 3.4) * 0.032 * hold;
      tPitch = baseHunch + 0.32 * hold + heave;
      tYaw = -pelvisYaw * 0.5;
      tRoll = 0.04 * hold;
      hPitch = 0.20 * hold;
      hYaw = 0;

      rsX = lerp(-0.18, 0.30, hold);
      rsY = lerp(-0.14, 0.18, hold);
      rsZ = lerp(-0.18, -0.28, hold);
      reX = lerp(-0.36, -0.12, hold);
      rhX = lerp(0.16, 0.56, hold);
      rhY = lerp(-0.22, -0.05, hold);
      rhZ = lerp(0.18, 0.26, hold);

      lsX = lerp(0.08, 0.26, hold);
      lsY = 0;
      lsZ = lerp(0.14, 0.22, hold);
      leX = lerp(-0.24, -0.14, hold);
      cloakExtraPitch = -0.08 * hold;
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

    j.torso.rotation.set(this.torsoPitch, this.torsoYaw, this.torsoRoll);
    j.head.rotation.set(this.headPitch, this.headYaw, 0);

    j.leftShoulder.rotation.set(this.lShoulderX, this.lShoulderY, this.lShoulderZ);
    j.leftElbow.rotation.x = this.lElbowX;

    j.rightShoulder.rotation.set(this.rShoulderX, this.rShoulderY, this.rShoulderZ);
    j.rightElbow.rotation.x = this.rElbowX;
    j.rightHandSocket.rotation.set(this.rHandX, this.rHandY, this.rHandZ);

    // ------------------------------------------------------------------
    // 3. 3-SEGMENT DAMPED CLOAK PHYSICS (Cascading cloth lag & wind sway)
    // ------------------------------------------------------------------
    const windWave =
      Math.sin(this.elapsed * 2.4) * 0.045 + Math.sin(this.elapsed * 4.1 + 1.2) * 0.022;
    const speedLift = clamp(speedRatio * 0.36, 0, 0.56);
    const flutter = Math.sin(this.elapsed * (6.0 + speedRatio * 7.5)) * 0.055 * clamp(speedRatio, 0, 1.4);

    // Upper panel responds fastest; mid and lower panels cascade with softer damping for fluid lag.
    const targetPitch0 = clamp(0.08 + speedLift + cloakExtraPitch + windWave, -0.05, 1.05);
    const targetPitch1 = clamp(0.04 + speedLift * 0.42 + cloakExtraPitch * 0.55 + flutter + windWave * 1.2, -0.18, 0.72);
    const targetPitch2 = clamp(0.02 + speedLift * 0.30 + cloakExtraPitch * 0.38 - flutter * 0.85 + windWave * 1.4, -0.22, 0.62);

    const turnTrail = clamp(-turnRate * 0.055, -0.45, 0.45);
    const windYaw = Math.cos(this.elapsed * 1.85) * 0.035;
    const targetYaw0 = clamp(turnTrail * 0.55 + cloakExtraYaw * 0.55 + windYaw, -0.48, 0.48);
    const targetYaw1 = clamp(turnTrail * 0.75 + cloakExtraYaw * 0.45 + windYaw * 1.3, -0.52, 0.52);
    const targetYaw2 = clamp(turnTrail * 0.90 + cloakExtraYaw * 0.35 + windYaw * 1.5, -0.58, 0.58);

    const k0 = 1 - Math.exp(-13.5 * dt);
    const k1 = 1 - Math.exp(-8.5 * dt);
    const k2 = 1 - Math.exp(-5.8 * dt);

    this.cloakPitch0 += (targetPitch0 - this.cloakPitch0) * k0;
    this.cloakPitch1 += (targetPitch1 - this.cloakPitch1) * k1;
    this.cloakPitch2 += (targetPitch2 - this.cloakPitch2) * k2;

    this.cloakYaw0 += (targetYaw0 - this.cloakYaw0) * k0;
    this.cloakYaw1 += (targetYaw1 - this.cloakYaw1) * k1;
    this.cloakYaw2 += (targetYaw2 - this.cloakYaw2) * k2;

    j.cloakUpper.rotation.set(this.cloakPitch0, this.cloakYaw0, -this.cloakYaw0 * 0.32);
    j.cloakMid.rotation.set(this.cloakPitch1, this.cloakYaw1 * 0.45, -this.cloakYaw1 * 0.42);
    j.cloakLower.rotation.set(this.cloakPitch2, this.cloakYaw2 * 0.35, -this.cloakYaw2 * 0.48);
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
 * two high-contrast V2.2 ASCII-readable materials, and a 3-segment trailing cloak chain.
 */
export function createArticulatedRig(
  configInput: Partial<RigStyleConfig> = PLAYER_TRAVELER_RIG_STYLE,
): ArticulatedRig {
  const style: RigStyleConfig = { ...PLAYER_TRAVELER_RIG_STYLE, ...configInput };
  const g = getSharedRigGeometries();
  const { clothMat, armorMat, lanternMat } = createRigMaterials(style);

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
  addMesh(pelvis, g.pelvis, clothMat, 0, 0, 0, 0, 0, 0, style.torsoWidth, 1, 1);
  addMesh(pelvis, g.belt, accentMat ?? armorMat, 0, 0, 0, 0, 0, 0, style.torsoWidth, 1, 1);
  addMesh(pelvis, g.beltBuckle, armorMat);
  // Layered dark tunic skirts hanging below the belt.
  addMesh(pelvis, g.tunicSkirtFront, clothMat, 0, 0.06, 0.14, -0.08, 0, 0, style.torsoWidth, 1, 1);
  addMesh(pelvis, g.tunicSkirtBack, clothMat, 0, 0.06, -0.14, 0.10, 0, 0, style.torsoWidth, 1, 1);

  if (style.hasHipLantern && lanternMat) {
    const lantern = new THREE.Group();
    lantern.position.set(-0.22 * style.torsoWidth, -0.02, 0.12);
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

  if (style.headStyle === 'hood_visor') {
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
    // Cracked radiant royal crown (The Pale Sovereign): 5 uneven spires around a glowing band.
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

    if (pauldronScale > 0.05) {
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
  } else if (weaponStyle === 'broken_greatsword') {
    const bgs = new THREE.Group();
    bgs.rotation.x = -Math.PI / 2;
    const bladeMat = createVibrantBladeMaterial(style.bladeColor ?? style.armorColor, 0.52);
    const coreMat = createVibrantBladeMaterial(style.bladeCoreColor ?? 0xffc947, 0.62);
    ownedMaterials.push(bladeMat, coreMat);
    addMesh(bgs, g.odachiPommel, armorMat);
    addMesh(bgs, g.odachiGrip, clothMat);
    addMesh(bgs, g.greatswordGuard, armorMat);
    const blade = addMesh(bgs, g.brokenGreatswordBlade, bladeMat);
    blade.userData.isBlade = true;
    const core = addMesh(bgs, g.brokenGreatswordCore, coreMat, 0, 0, 0, 0, 0, 0, 1, 1, 1, true);
    core.userData.isBlade = true;
    weaponMount.add(bgs);
  } else if (weaponStyle === 'crescent_shears') {
    let bladeMat: THREE.Material = armorMat;
    if (style.bladeColor !== undefined) {
      bladeMat = createVibrantBladeMaterial(style.bladeColor, 0.56);
      ownedMaterials.push(bladeMat);
    }
    const rightShear = new THREE.Group();
    rightShear.rotation.x = -Math.PI / 2;
    addMesh(rightShear, g.sickleHandle, clothMat);
    const rBlade = addMesh(rightShear, g.shearBlade, bladeMat);
    rBlade.userData.isBlade = true;
    weaponMount.add(rightShear);

    const leftMount = new THREE.Group();
    leftMount.position.set(-0.01, -0.02, 0.04);
    leftMount.rotation.x = Math.PI;
    const leftShear = new THREE.Group();
    leftShear.rotation.set(-Math.PI / 2, Math.PI, 0);
    addMesh(leftShear, g.sickleHandle, clothMat);
    const lBlade = addMesh(leftShear, g.shearBlade, bladeMat);
    lBlade.userData.isBlade = true;
    leftMount.add(leftShear);
    leftArm.handSocket.add(leftMount);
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

  // --- 3-Segment Trailing Cloak Chain: torso -> cloakUpper -> cloakMid -> cloakLower ---
  const cloakUpper = new THREE.Group();
  cloakUpper.name = 'cloakUpper';
  cloakUpper.position.set(0, 0.41, -0.145);

  const cloakMid = new THREE.Group();
  cloakMid.name = 'cloakMid';
  cloakMid.position.set(0, -0.33 * Math.max(0.1, style.cloakLength), -0.008);

  const cloakLower = new THREE.Group();
  cloakLower.name = 'cloakLower';
  cloakLower.position.set(0, -0.35 * Math.max(0.1, style.cloakLength), -0.006);

  if (style.cloakLength > 0.05) {
    const cw = style.cloakWidth;
    const cl = style.cloakLength;
    addMesh(cloakUpper, g.cloakClasp, armorMat, 0, -0.01, 0.01);
    addMesh(cloakUpper, g.cloakUpper, clothMat, 0, 0, 0, 0, 0, 0, cw, cl, 1);
    addMesh(cloakMid, g.cloakMid, clothMat, 0, 0, 0, 0, 0, 0, cw, cl, 1);
    addMesh(cloakLower, g.cloakLower, clothMat, 0, 0, 0, 0, 0, 0, cw, cl, 1);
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

  return new ArticulatedRig(joints, style, ownedMaterials, pelvisBaseY);
}
