import * as THREE from 'three';
import { createArticulatedRig } from './ArticulatedRig';

export type EnemyAssetId =
  | 'hollow_husk'
  | 'blight_stalker'
  | 'ash_caster'
  | 'colonnade_lancer'
  | 'hollow_sentinel'
  | 'blind_gardener'
  | 'spire_vanguard'
  | 'pale_sovereign'
  | 'spore_spitter'
  | 'blight_sentinel'
  | 'castle_warden'
  | 'the_ronin';

// High-contrast palette tuned for luminance-to-ASCII glyph ramps
const PALETTE = {
  charcoal: 0x181c22,
  deepSlate: 0x262d36,
  barkUmber: 0x3b302a,
  midAsh: 0x525c68,
  deadwoodPale: 0xc9d1d9,
  fungalIvory: 0xe4dfd5,
  toxicGreen: 0x44ff66,
  blightViolet: 0xaa44ff,
} as const;

type Vec3Tuple = readonly [number, number, number];

function createFlatMaterial(color: number, roughness = 0.88): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color,
    roughness,
    metalness: 0.05,
    flatShading: true,
  });
}

function createEmissiveMaterial(color: number, emissive: number): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color,
    emissive,
    emissiveIntensity: 1.5,
    roughness: 0.35,
    metalness: 0.0,
    flatShading: true,
  });
}

function addPart(
  parent: THREE.Object3D,
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  position: Vec3Tuple = [0, 0, 0],
  rotation: Vec3Tuple = [0, 0, 0],
  isEmissive = false,
): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(position[0], position[1], position[2]);
  mesh.rotation.set(rotation[0], rotation[1], rotation[2]);
  if (isEmissive) {
    mesh.userData.isEmissive = true;
  }
  parent.add(mesh);
  return mesh;
}

/**
 * hollow_husk (L1, L2)
 * Broad, hunched articulated silhouette (#1a1e24 cloth, #8b96a3 rusted cleaver)
 * sharing ArticulatedRig's geometry cache (zero extra geometry buffers per instance).
 */
export function createHollowHuskModel(): THREE.Group {
  const rig = createArticulatedRig({
    heightScale: 1.06,
    shoulderWidth: 0.31,
    torsoWidth: 1.24,
    hunchPitch: 0.28,
    clothColor: 0x1a1e24,
    armorColor: 0x8b96a3,
    eyeGlintColor: 0x7cb8e0,
    headStyle: 'hood',
    leftPauldronScale: 1.15,
    rightPauldronScale: 1.05,
    cloakLength: 0.65,
    cloakWidth: 1.18,
    hasHipLantern: false,
    attachOdachi: false,
    weaponStyle: 'cleaver',
  });
  rig.root.name = 'hollow_husk';
  rig.root.userData.articulatedRig = rig;
  return rig.root;
}

/**
 * blight_stalker (L2, L4)
 * Tall, lean articulated silhouette (#141c18 cloth, pale bone-silver twin sickles)
 * sharing ArticulatedRig's geometry cache (zero extra geometry buffers per instance).
 */
export function createBlightStalkerModel(): THREE.Group {
  const rig = createArticulatedRig({
    heightScale: 1.14,
    shoulderWidth: 0.22,
    torsoWidth: 0.84,
    hunchPitch: 0.14,
    clothColor: 0x141c18,
    armorColor: 0xd0dad2,
    eyeGlintColor: 0x5cf29c,
    headStyle: 'hood_visor',
    leftPauldronScale: 0.55,
    rightPauldronScale: 0.55,
    cloakLength: 0.96,
    cloakWidth: 0.86,
    hasHipLantern: false,
    attachOdachi: false,
    weaponStyle: 'twin_sickles',
  });
  rig.root.name = 'blight_stalker';
  rig.root.userData.articulatedRig = rig;
  return rig.root;
}

/**
 * ash_caster (L1-L4 backline)
 * Hooded robed articulated silhouette (#1b1620 robes, glowing amber staff & halo)
 * sharing ArticulatedRig's geometry cache (zero extra geometry buffers per instance).
 */
export function createAshCasterModel(): THREE.Group {
  const rig = createArticulatedRig({
    heightScale: 1.02,
    shoulderWidth: 0.23,
    torsoWidth: 0.92,
    hunchPitch: 0.06,
    clothColor: 0x1b1620,
    armorColor: 0x8d829e,
    accentColor: 0xc28a46,
    eyeGlintColor: 0xffb84d,
    staffHaloColor: 0xffb84d,
    headStyle: 'hood',
    shoulderStyle: 'ragged_shawl',
    leftPauldronScale: 0.42,
    rightPauldronScale: 0.42,
    cloakLength: 1.24,
    cloakWidth: 1.16,
    hasHipLantern: false,
    attachOdachi: false,
    weaponStyle: 'amber_staff',
  });
  rig.root.name = 'ash_caster';
  rig.root.userData.articulatedRig = rig;
  return rig.root;
}

/**
 * colonnade_lancer (L4, Dungeon Elites)
 * Tall upright articulated silhouette (#22262e armor cloth, crested silver helm, royal tabard & longspear)
 * sharing ArticulatedRig's geometry cache (zero extra geometry buffers per instance).
 */
export function createColonnadeLancerModel(): THREE.Group {
  const rig = createArticulatedRig({
    heightScale: 1.20,
    shoulderWidth: 0.27,
    torsoWidth: 1.02,
    hunchPitch: 0.0,
    clothColor: 0x22262e,
    armorColor: 0xdbe6f4,
    accentColor: 0xd4b678,
    headStyle: 'helm',
    headAccessory: 'lancer_helm',
    tabardTrim: true,
    leftPauldronScale: 1.18,
    rightPauldronScale: 1.12,
    cloakLength: 1.12,
    cloakWidth: 1.02,
    hasHipLantern: false,
    attachOdachi: false,
    weaponStyle: 'longspear',
  });
  rig.root.name = 'colonnade_lancer';
  rig.root.userData.articulatedRig = rig;
  return rig.root;
}

/**
 * spore_spitter
 * Height: ~1.54 | Bulbous rooted fungal sac with oversized flared cap/mouth
 * and a pulsing violet/green inner core.
 */
export function createSporeSpitterModel(): THREE.Group {
  const root = new THREE.Group();
  root.name = 'spore_spitter';

  const rootMat = createFlatMaterial(PALETTE.charcoal);
  const sacMat = createFlatMaterial(PALETTE.deepSlate);
  const capMat = createFlatMaterial(PALETTE.fungalIvory);
  const throatMat = createFlatMaterial(PALETTE.charcoal);
  const violetGlowMat = createEmissiveMaterial(PALETTE.blightViolet, PALETTE.blightViolet);
  const greenGlowMat = createEmissiveMaterial(PALETTE.toxicGreen, PALETTE.toxicGreen);

  // Five chunky splayed roots anchored cleanly at y = 0
  const rootGeo = new THREE.ConeGeometry(0.14, 0.56, 6);
  const rootAngles = [0, 1.25, 2.51, 3.77, 5.03];
  for (const angle of rootAngles) {
    const rx = Math.sin(angle) * 0.44;
    const rz = Math.cos(angle) * 0.44;
    const mesh = addPart(root, rootGeo, rootMat, [rx, 0.14, rz]);
    mesh.lookAt(rx * 2.2, 0.02, rz * 2.2);
    mesh.rotateX(Math.PI / 2);
  }

  // Bulbous fungal sac body (LatheGeometry)
  const sacPoints = [
    new THREE.Vector2(0.32, 0.06),
    new THREE.Vector2(0.56, 0.34),
    new THREE.Vector2(0.58, 0.64),
    new THREE.Vector2(0.38, 0.96),
    new THREE.Vector2(0.28, 1.08),
  ];
  addPart(root, new THREE.LatheGeometry(sacPoints, 9), sacMat);

  // Chunky exterior fungal pustules on the sac for silhouette break-up
  const sacNodeGeo = new THREE.DodecahedronGeometry(0.13, 0);
  addPart(root, sacNodeGeo, capMat, [-0.48, 0.52, 0.24]);
  addPart(root, sacNodeGeo, capMat, [0.5, 0.44, 0.16]);
  addPart(root, sacNodeGeo, greenGlowMat, [0.34, 0.64, 0.44], [0, 0, 0], true);
  addPart(root, sacNodeGeo, violetGlowMat, [-0.36, 0.38, 0.44], [0, 0, 0], true);

  // Oversized flared cap / spitter mouth tilted forward toward +Z
  const mouthGroup = new THREE.Group();
  mouthGroup.position.set(0, 1.04, 0.04);
  mouthGroup.rotation.set(0.42, 0, 0);

  // Thick, flared pale cap rim (LatheGeometry with inner wall thickness >= 0.14)
  const capPoints = [
    new THREE.Vector2(0.26, 0.0),
    new THREE.Vector2(0.54, 0.16),
    new THREE.Vector2(0.76, 0.36),
    new THREE.Vector2(0.72, 0.48),
    new THREE.Vector2(0.52, 0.46),
    new THREE.Vector2(0.36, 0.2),
    new THREE.Vector2(0.16, 0.14),
  ];
  addPart(mouthGroup, new THREE.LatheGeometry(capPoints, 9), capMat);

  // Dark inner throat recess so the glowing core pops with maximum contrast
  addPart(mouthGroup, new THREE.CylinderGeometry(0.34, 0.18, 0.22, 8), throatMat, [0, 0.24, 0]);

  // Pulsing violet + toxic green inner spore core
  const coreGroup = new THREE.Group();
  coreGroup.name = 'spore_core';
  coreGroup.position.set(0, 0.32, 0);
  addPart(coreGroup, new THREE.DodecahedronGeometry(0.24, 0), violetGlowMat, [0, 0.04, 0], [0, 0, 0], true);
  const podGeo = new THREE.DodecahedronGeometry(0.11, 0);
  addPart(coreGroup, podGeo, greenGlowMat, [-0.22, 0.08, 0.14], [0, 0, 0], true);
  addPart(coreGroup, podGeo, greenGlowMat, [0.22, 0.08, 0.14], [0, 0, 0], true);
  addPart(coreGroup, podGeo, greenGlowMat, [0, 0.12, -0.22], [0, 0, 0], true);
  mouthGroup.add(coreGroup);

  root.add(mouthGroup);

  return root;
}

/**
 * blight_sentinel
 * Height: ~2.22 | Tall, asymmetrical twisted root-golem (upstream mini-boss)
 * with a glowing toxic chest fissure and uneven heavy limbs.
 */
export function createBlightSentinelModel(): THREE.Group {
  const root = new THREE.Group();
  root.name = 'blight_sentinel';

  const darkBarkMat = createFlatMaterial(PALETTE.charcoal);
  const rootWoodMat = createFlatMaterial(PALETTE.barkUmber);
  const paleBarkMat = createFlatMaterial(PALETTE.deadwoodPale);
  const greenGlowMat = createEmissiveMaterial(PALETTE.toxicGreen, PALETTE.toxicGreen);
  const violetGlowMat = createEmissiveMaterial(PALETTE.blightViolet, PALETTE.blightViolet);

  // Thick asymmetrical root-trunk legs planted at y = 0
  // Left leg (-X): heavy planted pillar
  addPart(root, new THREE.CylinderGeometry(0.18, 0.26, 0.86, 7), darkBarkMat, [-0.34, 0.43, 0.06], [0, 0, 0.06]);
  addPart(root, new THREE.BoxGeometry(0.32, 0.18, 0.46), rootWoodMat, [-0.38, 0.09, 0.16]);

  // Right leg (+X): braced slightly back
  addPart(root, new THREE.CylinderGeometry(0.15, 0.22, 0.84, 7), rootWoodMat, [0.32, 0.42, -0.08], [0.12, 0, -0.08]);
  addPart(root, new THREE.BoxGeometry(0.28, 0.18, 0.42), darkBarkMat, [0.36, 0.09, 0.02]);

  // Gnarled pelvis core
  addPart(root, new THREE.DodecahedronGeometry(0.38, 0), darkBarkMat, [0, 0.84, 0]);

  // Twisted upper torso built as two split bark halves framing a deep glowing fissure
  const torsoGroup = new THREE.Group();
  torsoGroup.position.set(0, 1.32, 0);
  torsoGroup.rotation.set(0.08, -0.1, 0.06);

  // Left chest/back trunk slab (larger, hunched higher)
  addPart(torsoGroup, new THREE.BoxGeometry(0.46, 0.84, 0.56), darkBarkMat, [-0.28, 0.08, -0.02], [0, 0.14, 0.08]);
  // Right chest/back trunk slab (lower, twisted)
  addPart(torsoGroup, new THREE.BoxGeometry(0.4, 0.72, 0.5), rootWoodMat, [0.28, -0.02, 0.02], [0, -0.18, -0.06]);
  // Rear spine column sealing the back
  addPart(torsoGroup, new THREE.CylinderGeometry(0.28, 0.24, 0.88, 7), darkBarkMat, [0, 0.04, -0.22]);

  // Glowing toxic chest fissure (protruding cleanly along +Z between the split bark halves)
  addPart(torsoGroup, new THREE.BoxGeometry(0.18, 0.64, 0.26), greenGlowMat, [0, 0.02, 0.2], [0, 0, -0.14], true);
  addPart(torsoGroup, new THREE.DodecahedronGeometry(0.16, 0), violetGlowMat, [-0.02, 0.06, 0.26], [0, 0, 0], true);
  addPart(torsoGroup, new THREE.BoxGeometry(0.32, 0.14, 0.2), greenGlowMat, [-0.06, 0.2, 0.22], [0, 0, 0.35], true);

  // High-contrast deadwood shoulder crests (asymmetrical height for boss silhouette)
  // Massive left shoulder (-X) with twisted antler-branch reaching ~2.22
  addPart(torsoGroup, new THREE.DodecahedronGeometry(0.34, 0), paleBarkMat, [-0.56, 0.42, 0]);
  addPart(torsoGroup, new THREE.ConeGeometry(0.14, 0.56, 6), paleBarkMat, [-0.64, 0.72, -0.08], [-0.2, 0, 0.34]);
  addPart(torsoGroup, new THREE.ConeGeometry(0.1, 0.38, 5), rootWoodMat, [-0.46, 0.68, 0.06], [0.2, 0, -0.15]);

  // Lower right shoulder (+X)
  addPart(torsoGroup, new THREE.DodecahedronGeometry(0.26, 0), paleBarkMat, [0.5, 0.24, 0.04]);

  // Sunken gnarled head nestled unevenly between shoulders
  addPart(torsoGroup, new THREE.DodecahedronGeometry(0.25, 0), darkBarkMat, [0.06, 0.52, 0.14]);
  addPart(torsoGroup, new THREE.BoxGeometry(0.34, 0.16, 0.22), paleBarkMat, [0.06, 0.62, 0.18], [0.15, 0, -0.08]);
  // Glowing eyes
  const eyeGeo = new THREE.BoxGeometry(0.12, 0.12, 0.12);
  addPart(torsoGroup, eyeGeo, greenGlowMat, [-0.04, 0.52, 0.32], [0, 0, 0], true);
  addPart(torsoGroup, eyeGeo, greenGlowMat, [0.16, 0.5, 0.32], [0, 0, 0], true);

  // Left arm (-X): colossal club-like root-maul hanging low
  const leftArmGroup = new THREE.Group();
  leftArmGroup.position.set(-0.68, 0.26, 0.06);
  leftArmGroup.rotation.set(0.14, 0, 0.12);
  addPart(leftArmGroup, new THREE.CylinderGeometry(0.16, 0.14, 0.58, 6), rootWoodMat, [0, -0.24, 0]);
  addPart(leftArmGroup, new THREE.CylinderGeometry(0.18, 0.26, 0.68, 7), darkBarkMat, [0, -0.78, 0.08], [0.22, 0, 0]);
  addPart(leftArmGroup, new THREE.DodecahedronGeometry(0.28, 0), paleBarkMat, [0, -1.06, 0.14]);
  // Glowing blight vein embedded in the club forearm
  addPart(leftArmGroup, new THREE.BoxGeometry(0.14, 0.42, 0.14), greenGlowMat, [-0.14, -0.78, 0.2], [0.22, 0, 0.1], true);
  torsoGroup.add(leftArmGroup);

  // Right arm (+X): gnarled reaching branch-claw angled forward (+Z)
  const rightArmGroup = new THREE.Group();
  rightArmGroup.position.set(0.6, 0.16, 0.06);
  rightArmGroup.rotation.set(0.48, 0, -0.18);
  addPart(rightArmGroup, new THREE.CylinderGeometry(0.12, 0.11, 0.54, 6), darkBarkMat, [0, -0.24, 0]);
  addPart(rightArmGroup, new THREE.CylinderGeometry(0.13, 0.2, 0.56, 6), rootWoodMat, [0, -0.72, 0.04], [0.26, 0, 0]);
  addPart(rightArmGroup, new THREE.DodecahedronGeometry(0.22, 0), paleBarkMat, [0, -0.98, 0.16]);
  // Glowing blight vein embedded in the reaching claw forearm
  addPart(rightArmGroup, new THREE.BoxGeometry(0.13, 0.4, 0.13), violetGlowMat, [0.1, -0.68, 0.18], [0.2, 0, 0.08], true);
  torsoGroup.add(rightArmGroup);

  root.add(torsoGroup);

  return root;
}

/**
 * hollow_sentinel (Level 1 Boss — The Hollow Sentinel)
 * Broad heavy hunched frame, horned greathelm, oversized asymmetrical jagged shoulder slab,
 * tattered heavy cape, and wide notched glacial-blue greatsword (#66c2ff).
 */
export function createHollowSentinelModel(): THREE.Group {
  const rig = createArticulatedRig({
    heightScale: 1.0,
    shoulderWidth: 0.36,
    torsoWidth: 1.34,
    waistWidth: 1.24,
    hunchPitch: 0.26,
    clothColor: 0x161b26,
    capeSheenColor: 0x3e546e,
    armorColor: 0x9aa8ba,
    bladeColor: 0x66c2ff, // Cold glacial frost-blue notched greatsword (#66c2ff)
    eyeGlintColor: 0x66c2ff,
    headStyle: 'helm',
    headAccessory: 'horned_greathelm',
    shoulderStyle: 'jagged_slab',
    backAccessory: 'tattered_cape',
    leftPauldronScale: 1.48,
    rightPauldronScale: 1.24,
    cloakLength: 1.08,
    cloakWidth: 1.26,
    hasHipLantern: false,
    attachOdachi: false,
    weaponStyle: 'notched_greatsword',
  });
  rig.root.name = 'hollow_sentinel';
  rig.root.userData.articulatedRig = rig;
  return rig.root;
}

/**
 * blind_gardener (Level 2 Boss — The Blind Gardener)
 * Tall gaunt forward-leaning frame, deep blindfolded/pointed cowl with thorny antlers, trailing ragged shawl strips,
 * and oversized curved jade-emerald twin crescent shears (#5cf29c) that split in Phase 2.
 */
export function createBlindGardenerModel(): THREE.Group {
  const rig = createArticulatedRig({
    heightScale: 1.08,
    shoulderWidth: 0.21,
    torsoWidth: 0.78,
    waistWidth: 0.72,
    hunchPitch: 0.20,
    clothColor: 0x171f1a,
    capeSheenColor: 0x3b5946,
    armorColor: 0xb8c7b0,
    accentColor: 0x4b7054,
    bladeColor: 0x5cf29c, // Eerie jade-emerald twin crescent shears (#5cf29c)
    headStyle: 'hood',
    headAccessory: 'blind_cowl',
    shoulderStyle: 'ragged_shawl',
    backAccessory: 'shawl_strips',
    leftPauldronScale: 0.42,
    rightPauldronScale: 0.42,
    cloakLength: 1.34,
    cloakWidth: 1.08,
    hasHipLantern: false,
    attachOdachi: false,
    weaponStyle: 'crescent_shears',
  });
  rig.root.name = 'blind_gardener';
  rig.root.userData.articulatedRig = rig;
  return rig.root;
}

/**
 * the_ronin (Level 3 Boss — The Ronin)
 * Iconic wide woven kasa hat (bright rim + dark under-shadow), layered samurai sode & kusazuri,
 * dynamic split haori coat tails, and elongated curved crimson-amber odachi (#ff6b4a).
 */
export function createRoninBossModel(): THREE.Group {
  const rig = createArticulatedRig({
    heightScale: 1.04,
    shoulderWidth: 0.26,
    torsoWidth: 0.96,
    waistWidth: 0.88,
    hunchPitch: 0.04,
    clothColor: 0x1c141a,
    capeSheenColor: 0x682e36,
    armorColor: 0xd8c2a8,
    accentColor: 0xb83232,
    bladeColor: 0xff6b4a, // Elongated curved crimson-amber odachi (#ff6b4a)
    headStyle: 'kasa',
    headAccessory: 'wide_kasa',
    shoulderStyle: 'layered_collar',
    backAccessory: 'split_haori',
    leftPauldronScale: 0.68,
    rightPauldronScale: 0.68,
    cloakLength: 1.24,
    cloakWidth: 1.14,
    hasHipLantern: false,
    attachOdachi: false,
    weaponStyle: 'elongated_odachi',
  });
  rig.root.name = 'the_ronin';
  rig.root.userData.articulatedRig = rig;
  return rig.root;
}

/**
 * spire_vanguard (Level 4 Boss — The Spire Vanguard)
 * Seraphic Sun-Lancer: winged Valkyrie sun-helm, floating radiant halo & 4 orbiting prism shards,
 * articulated gilded seraph wings, streaming heraldic banner-cape, and celestial winged sun-spear (#ffe066).
 */
export function createSpireVanguardModel(): THREE.Group {
  const rig = createArticulatedRig({
    heightScale: 1.10,
    shoulderWidth: 0.30,
    torsoWidth: 1.06,
    waistWidth: 0.88,
    hunchPitch: 0.0,
    clothColor: 0x1d2138,
    capeSheenColor: 0x585282,
    armorColor: 0xf0e2be,
    accentColor: 0xffd25a,
    bladeColor: 0xffe066,     // Morning-gold winged celestial sun-spear (#ffe066)
    bladeCoreColor: 0xfff6c8, // Luminous solar-ivory highlight core
    eyeGlintColor: 0xffe885,
    headStyle: 'helm',
    headAccessory: 'crested_helm',
    shoulderStyle: 'noble_plate',
    backAccessory: 'banner_cape',
    tabardTrim: true,
    leftPauldronScale: 1.34,
    rightPauldronScale: 1.26,
    cloakLength: 1.34,
    cloakWidth: 1.14,
    hasHipLantern: false,
    attachOdachi: false,
    weaponStyle: 'winged_longspear',
  });
  rig.root.name = 'spire_vanguard';
  rig.root.userData.articulatedRig = rig;
  return rig.root;
}

/**
 * pale_sovereign (Level 5 Boss — The Pale Sovereign)
 * Commanding royal silhouette, tall cracked crown of twisted branches & gold,
 * wide tattered royal mantle with ivory/gold shoulder clasps, and radiant fractured
 * greatsword (#fff2b2 / #ffc947) with hovering broken tip segment.
 */
export function createPaleSovereignModel(): THREE.Group {
  const rig = createArticulatedRig({
    heightScale: 1.06,
    shoulderWidth: 0.33,
    torsoWidth: 1.18,
    waistWidth: 1.02,
    hunchPitch: 0.0,
    clothColor: 0x261c2e,
    capeSheenColor: 0x6e587a,
    armorColor: 0xfff0c2,
    accentColor: 0xfff0c2,
    bladeColor: 0xfff2b2,     // Solar-ivory blade (#fff2b2)
    bladeCoreColor: 0xffc947, // Bright gold core (#ffc947)
    headStyle: 'crown',
    headAccessory: 'cracked_crown',
    shoulderStyle: 'royal_mantle',
    backAccessory: 'royal_cloak',
    leftPauldronScale: 1.34,
    rightPauldronScale: 1.34,
    cloakLength: 1.38,
    cloakWidth: 1.30,
    hasHipLantern: false,
    attachOdachi: false,
    weaponStyle: 'broken_greatsword',
  });
  rig.root.name = 'pale_sovereign';
  rig.root.userData.articulatedRig = rig;
  return rig.root;
}

export const ENEMY_MODEL_FACTORIES: Record<EnemyAssetId, () => THREE.Group> = {
  hollow_husk: createHollowHuskModel,
  blight_stalker: createBlightStalkerModel,
  ash_caster: createAshCasterModel,
  colonnade_lancer: createColonnadeLancerModel,
  hollow_sentinel: createHollowSentinelModel,
  blind_gardener: createBlindGardenerModel,
  spire_vanguard: createSpireVanguardModel,
  pale_sovereign: createPaleSovereignModel,
  spore_spitter: createSporeSpitterModel,
  blight_sentinel: createBlightSentinelModel,
  castle_warden: createBlightSentinelModel,
  the_ronin: createRoninBossModel,
};
