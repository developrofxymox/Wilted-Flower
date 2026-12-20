import * as THREE from 'three';
import type { FrameContext, IRenderLayer, InputState } from './types';
import { InputManager } from './InputManager';
import { formatKeyCode, type KeybindAction } from './Keybinds';
import { CollisionSystem } from './CollisionSystem';
import { PlayerStats } from './PlayerStats';
import { EnemyManager, type Enemy } from './EnemyManager';
import { HazardPool, type HazardPlayerState } from '../combat/HazardPool';
import { ProgressionSystem } from './ProgressionSystem';
import { GlyphAtlas } from '../rendering/GlyphAtlas';
import { AsciiPostProcess, type AsciiPostRenderParams } from '../rendering/AsciiPostProcess';
import {
  createV2RenderConfig,
  getLevelV2Defaults,
  type V2RenderConfig,
} from '../rendering/V2RenderConfig';
import {
  disposeProceduralNormals,
  initProceduralNormals,
  syncV2SurfaceConfig,
  syncV2SurfaceLighting,
  syncV2SurfacePlayer,
} from '../rendering/ProceduralNormals';
import { Player3D } from '../rendering/Player3D';
import type { CharacterBodyConfig } from '../rendering/Characters';
import { MAX_GRASS_ACTORS } from '../rendering/GrassLayer';
import { PLAYER_WEAPONS, Weapon, type PlayerWeaponId } from '../rendering/Weapon';
import { EnemyLayer } from '../rendering/EnemyLayer';
import { Hud } from '../ui/Hud';
import { DialogueBox } from '../ui/DialogueBox';
import { InventoryModal } from '../ui/InventoryModal';
import type {
  ClaimedBoonView,
  CustomLevelListItem,
  ModalServices,
  PlaytestTuning,
} from '../ui/InventoryModal';
import { StartScreen } from '../ui/StartScreen';
import { DeathScreen } from '../ui/DeathScreen';
import { VictoryScreen, type EndingId } from '../ui/VictoryScreen';
import { TutorialOverlay } from '../ui/TutorialOverlay';
import { InventorySystem } from './InventorySystem';
import { WORLD_BOUNDS, PLAYER_RADIUS } from './world';
import type { TerrainGrid } from './TerrainGrid';
import { LevelManager } from './LevelManager';
import {
  clearRunState,
  generateRunSeed,
  getSavedRunSummary,
  loadRunState,
  saveRunState,
  type SavedRunData,
} from './SaveSystem';
import { DUNGEON_CHAMBER } from '../rendering/RuinsAndRocks';
import type { PuzzleCallbacks, SealKey } from '../world/PuzzleSystem';
import { SoundtrackSystem, type SoundtrackUpdateState } from '../audio/SoundtrackSystem';
import { WeatherAudioSystem, type WeatherAudioState } from '../audio/WeatherAudioSystem';
import {
  getLevelDefinition,
  getNextLevelDefinition,
  LEVEL_DEFINITIONS,
  type DungeonBoonKind,
} from '../world/LevelDefinitions';
import { AssetRegistry } from '../data/AssetRegistry';
import {
  clonePalette,
  getLevelTheme,
  hexToColor,
  type LevelTheme,
  type PaletteConfig,
  type PaletteChannel,
} from './LevelTheme';
import type { CustomPngAsset, LevelData, PlacedEntity } from '../data/levelTypes';

const HITSTOP_NORMAL = 0.050;
const HITSTOP_HEAVY = 0.075;
const HITSTOP_PARRY = 0.095;
const HITSTOP_MAX = 0.14;
const RONIN_QTE_TIME_SCALE = 0.18;
const RONIN_QTE_P1_DURATION = 1.35;
const RONIN_QTE_P2_BEAT1_DURATION = 0.70;
const RONIN_QTE_P2_BEAT2_DURATION = 0.65;
const RONIN_QTE_FAIL_HP_RATIO = 0.22;
const SHAKE_DURATION = 0.22;
const INPUT_BUFFER_DURATION = 0.14;
const ATTACK_LUNGE_IMPULSE = 8.5;
const ATTACK_LUNGE_DECAY = 18;
const CAM_PUNCH_DECAY = 26;
const CAM_PUNCH_MAX = 0.34;
const PARRY_RECOIL_NUDGE = 3.8;
const CAMERA_LEAN_STORAGE_KEY = 'ascii-engine.camera-lean';
const PLAYTEST_TUNING_KEY = 'ascii-engine.playtest-tuning';

type BufferedCombatAction = 'none' | 'slash' | 'dash' | 'parry';

// Health Flask tuning.
const POTION_COOLDOWN = 0.8;
const POTION_HEAL_FRACTION = 0.45;
const POTION_PULSE_DURATION = 0.6;

const DEFAULT_TUNING: PlaytestTuning = {
  maxHealth: 100,
  maxStamina: 200,
  healthRegen: 0,
  staminaRegen: 22,
};

// Interaction + Ember Lance ranged ability tuning.
const INTERACT_RANGE = 2.8;
const BASE_SWORD_DAMAGE = 20;
const EMBER_LANCE_MAX_CHARGES = 3.0;
const EMBER_LANCE_COOLDOWN = 0.28;
const FIVE_BOSS_LEVEL_IDS: readonly string[] = [
  'act1_hollow',
  'act2_orchard',
  'act3_wheatfield',
  'act4_colonnade',
  'act5_citadel',
];
const EMBER_LANCE_CAST_DURATION = 0.12;
const EMBER_LANCE_SPEED = 24.0;
const EMBER_LANCE_DAMAGE = 22;
const EMBER_LANCE_POSTURE = 12;
const EMBER_LANCE_MELEE_REFILL = 0.35;
const EMBER_LANCE_PARRY_REFILL = 1.0;

// Right-click parry tuning (widened +45ms total acceptance window across pre/post zenith).
const PARRY_COOLDOWN = 0.55;
const PARRY_WINDOW = 0.330;
/** Extra +45ms reactive grace around boss swing zeniths so parrying on visual arrival feels crisp. */
const PARRY_ZENITH_GRACE = 0.045;
const PARRY_STAMINA_COST = 10;
const PARRY_SUCCESS_COOLDOWN = 0.15;
const PARRY_STAMINA_REFUND = 35;
const PARRY_FLASH_DURATION = 0.1;
const BOSS_AGGRO_RANGE = 22;
const DUNGEON_FADE_HALF_DURATION = 0.15; // 0.15s out + 0.15s in = 0.30s smooth fade-to-black
const LEVEL_FADE_OUT_DURATION = 0.35;    // 0.35s fade to solid black before level build
const LEVEL_FADE_IN_DURATION = 0.55;     // 0.55s fade back out after 1 clean rendered frame
const LORE_ECHO_DURATION = 6.5;
const LORE_ECHO_MAX_DIST = 4.5;

// Tilted 3/4 camera framing: high above and to the south, looking down-north.
// A ~38 degree elevation (19 up / 24 back) shows front walls, doorways, warm
// windows, porches and upright NPCs instead of mostly dark rooftops.
const CAMERA_HEIGHT = 19;
const CAMERA_BACK = 24;
const LOOK_HEIGHT = 0.7;

// Directional shadow map: a 64-unit-wide frustum snapped to texel increments so
// shadows never crawl/shimmer and no frustum seam enters the viewport.
const SHADOW_MAP_SIZE = 2048;
const SHADOW_FRUSTUM_HALF = 32;

interface GrassShadowReceiver extends IRenderLayer {
  setDirectionalShadow?: (
    shadowMap: THREE.Texture | null,
    shadowMatrix: THREE.Matrix4,
    mapSize: THREE.Vector2,
    bias: number,
  ) => void;
}

export class Engine {
  public readonly atlas: GlyphAtlas;
  public readonly collision = new CollisionSystem();
  public readonly scene: THREE.Scene;
  /** Depth-tested typographic grass, composited in the V2.2 pass. */
  public readonly grassScene = new THREE.Scene();
  /** Depth-tested Level 1 typographic \ | / spire canopy cards (empty on Level 2). */
  public readonly canopyScene = new THREE.Scene();
  /** Ground-hugging FBM fog rendered into atmoRT (Row 4 micro-ASCII). */
  public readonly atmoScene = new THREE.Scene();
  /** Rain / fireflies / blight spores / sunset petals, rendered above the composite. */
  public readonly weatherScene = new THREE.Scene();
  /** Dev-editor collider rings, rendered last and always on top. */
  public readonly overlayScene = new THREE.Scene();
  /** Ground mesh reference, isolated into groundRT for Row 3 micro-ASCII. */
  public groundObject: THREE.Object3D | null = null;
  /** Water plane reference, isolated into waterBaseRT and hidden during depth prepass. */
  public waterObject: THREE.Object3D | null = null;
  /** Locked Engine V2.2 rendering configuration. */
  public readonly renderConfig: V2RenderConfig = createV2RenderConfig();

  private readonly container: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly camera: THREE.OrthographicCamera;
  private readonly input: InputManager;
  private terrain: TerrainGrid | null = null;
  private levelManager: LevelManager | null = null;

  private readonly player3D: Player3D;
  public readonly weapon: Weapon;
  private readonly postProcess: AsciiPostProcess;
  private readonly hud: Hud;
  private readonly dialogueBox: DialogueBox;
  private readonly inventoryModal: InventoryModal;
  private readonly startScreen: StartScreen;
  private readonly deathScreen: DeathScreen;
  private readonly victoryScreen: VictoryScreen;
  private readonly tutorialOverlay: TutorialOverlay;
  public readonly stats = new PlayerStats();
  public readonly hazardPool = new HazardPool();
  public readonly enemies: EnemyManager;
  private readonly enemyLayer: EnemyLayer;
  private readonly hazardPlayerScratch: HazardPlayerState;
  public readonly progression = new ProgressionSystem();
  public readonly inventory = new InventorySystem();
  private readonly layers: IRenderLayer[] = [];
  private readonly grassShadowReceivers: GrassShadowReceiver[] = [];

  // Nocturnal lighting rig.
  private readonly moonLight: THREE.DirectionalLight;
  private readonly ambientLight: THREE.AmbientLight;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly lanternLight: THREE.PointLight;

  // Level theme + live palette (5-level midnight-to-noon boss-rush arc).
  private activeTheme: LevelTheme = getLevelTheme('act1_hollow');
  private activePalette: PaletteConfig = clonePalette(getLevelTheme('act1_hollow').palette);
  private holdSettingsAcrossLevels = false;
  private readonly keyLightDirScratch = new THREE.Vector3();
  private readonly sunOffset = new THREE.Vector3(-16, 28, 16);
  private lastLightAzimuth = NaN;
  private lastLightElevation = NaN;

  // Reusable vectors for light-view-space shadow-map texel snapping (zero shadow crawl).
  private readonly shadowFwd = new THREE.Vector3();
  private readonly shadowRight = new THREE.Vector3();
  private readonly shadowUp = new THREE.Vector3();
  private readonly shadowCenter = new THREE.Vector3();
  private readonly worldUp = new THREE.Vector3(0, 1, 0);

  // Half-res transparent target capturing the mirrored player for the water
  // reflection (one lightweight draw call per frame), plus pre-allocated scratch
  // buffers to eliminate all per-frame heap allocations in render/update loops.
  private readonly playerReflectionRT: THREE.WebGLRenderTarget;
  private readonly reflectionSize = new THREE.Vector2();
  private readonly reflPrevColor = new THREE.Color();
  private readonly reflReflectables: THREE.Object3D[] = [];
  private readonly reflHidden: THREE.Object3D[] = [];
  private readonly reflMaterials: THREE.Material[] = [];
  private readonly reflSides: THREE.Side[] = [];
  private readonly reflScaleY: number[] = [];
  private readonly reflPosY: number[] = [];
  private readonly reflStack: THREE.Object3D[] = [];
  private readonly characterObjectsScratch: THREE.Object3D[] = [];
  private readonly grassActorsScratch = new Float32Array(MAX_GRASS_ACTORS * 4);
  private readonly worldPickScratch = { x: 0, y: 0 };
  private readonly aimScratch = { x: 0, y: 0 };
  private enforceCliffSlopeCollision = false;
  private readonly postRenderParams: AsciiPostRenderParams;
  private readonly frameCtx: FrameContext;
  private readonly hudStateScratch: Parameters<Hud['update']>[0];

  // Cached raycast helpers for screen -> ground-plane picking.
  private readonly raycaster = new THREE.Raycaster();
  private readonly groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private readonly ndcVec = new THREE.Vector2();
  private readonly hitVec = new THREE.Vector3();

  private viewHeight = 14.5;
  private editorMode = false;
  public readonly playerPos = new THREE.Vector2(0, 0);
  private readonly clock = new THREE.Clock();
  private rafId: number | null = null;

  // Camera follow focus + optional lean/sway on A/D strafing, persisted and
  // user-toggleable from the Settings tab.
  private readonly camFocus = new THREE.Vector2(0, 0);
  private camFocusY = 0;
  private playerVisualY = 0;
  private cameraLeanEnabled = this.loadCameraLeanEnabled();
  private leanAmount = 0;

  // Combat feedback + respawn state (zero per-frame allocations).
  private hitstopTimer = 0;
  private qteTimeScale = 1.0;
  private qteActive = false;
  private qteBoss: Enemy | null = null;
  private qteBeatIndex = 0;
  private qteTotalBeats = 1;
  private qteTimer = 0;
  private qteDuration = RONIN_QTE_P1_DURATION;
  private qteSparkAccum = 0;
  private readonly qteProjScratch = new THREE.Vector3();
  private shakeTimer = 0;
  private shakeIntensity = 0;
  private knockbackX = 0;
  private knockbackY = 0;
  /** Smooth non-damaging AOE pushback velocity (decays at exp(-6.5*dt) for ~6.5u reset). */
  private pushbackX = 0;
  private pushbackY = 0;
  private lungeVx = 0;
  private lungeVy = 0;
  private readonly spawnPoint = new THREE.Vector2(0, 0);

  // 140ms single-slot combat input buffer.
  private bufferedAction: BufferedCombatAction = 'none';
  private bufferTimer = 0;

  // Dash + Ember Lance + Arsenal loadout + dialogue state.
  private dashDirX = 0;
  private dashDirY = 0;
  private equippedWeaponId: PlayerWeaponId = 'moonlit_blade';
  private torchActive = false;
  private previousTwoHandedWeapon: PlayerWeaponId | null = null;
  private emberCharges = EMBER_LANCE_MAX_CHARGES;
  private emberCooldown = 0;
  private emberCastTimer = 0;
  private dialogueOpen = false;
  private inventoryOpen = false;
  private currentInteract: PlacedEntity | null = null;
  private pendingRoninStart = false;
  private pendingRoninPhase2 = false;
  private roninInteract = false;

  // Screen state (start / death / victory) + boss progression + flask state.
  private startScreenActive = true;
  private deathScreenActive = false;
  private victoryScreenActive = false;
  private deathContext: string | null = null;
  private levelHadBoss = false;
  private bossDefeated = false;
  private bossDefeatHandled = false;
  private isTutorialLevel = false;
  private tutorialWalkTime = 0;
  private tutorialSprintTime = 0;
  private tutorialPortalActivated = false;
  private portalTransitionPending = false;
  private isTransitioning = false;
  private levelTransitionPhase:
    | 'none'
    | 'fade_out'
    | 'wait_black_paint'
    | 'wait_first_frame'
    | 'fade_in' = 'none';
  private levelTransitionTimer = 0;
  private pendingTransitionLevelId: string | null = null;
  private pendingTransitionWhisper: string | null = null;
  private levelTransitionRafId: number | null = null;
  private lastBossX = 0;
  private lastBossY = 0;
  private lastBossName = 'The Boss';
  private potionCooldown = 0;
  private potionPulseTimer = 0;

  // Persistent run seed (resets only on game end / Play Again or page refresh) & save restore buffer.
  private runSeed = generateRunSeed();
  private pendingRestoredSave: SavedRunData | null = null;
  // Persistent boss-rush run boons, dungeon seals, run timer, pre-boss Ember Brazier checkpoint & per-boss death tracking.
  private readonly claimedBoons = new Set<DungeonBoonKind>();
  private readonly sealsClaimed: { l1: boolean; l2: boolean } = { l1: false, l2: false };
  private readonly bossDeaths: Record<string, number> = {};
  private victoryPreviewActive = false;
  private puzzleCallbacks: PuzzleCallbacks | null = null;
  private activeCheckpointLevelId: string | null = null;
  private activeCheckpointX = 0;
  private activeCheckpointZ = 0;
  private checkpointRespawnPhase: 'none' | 'fade_out' | 'fade_in' = 'none';
  private checkpointRespawnTimer = 0;
  private foundRoninShrine = false;
  private runElapsedSeconds = 0;
  private victoryDelayTimer = 0;
  private cachedBossSubKey = '';
  private cachedBossSubPhase = -1;
  private cachedBossSubtitle = '';
  private lastSyncedWeaponId = '';
  private lastSyncedArmorId = '';
  private lastSyncedBoonCount = -1;
  private lastInteractCacheKey = '';
  private lastInteractCachePrompt: string | null = null;
  private lastShadowSunX = NaN;
  private lastShadowSunY = NaN;
  private lastShadowSunZ = NaN;
  private lastShadowRSnap = NaN;
  private lastShadowUSnap = NaN;
  private lastShadowFSnap = NaN;
  /** Smooth 0..1 camera breathing pull-back when standing inside a boss arena. */
  private arenaZoomBlend = 0;

  // Off-map Mini-Dungeon chamber transition, clamped lantern lighting, and Lore Echo state.
  private inDungeon = false;
  private readonly dungeonReturnPos = new THREE.Vector2(0, 0);
  private savedOutdoorRenderConfig: V2RenderConfig | null = null;
  private readonly cryptVoidColorScratch = new THREE.Color('#020305');
  private dungeonFadePhase: 'none' | 'fade_out' | 'fade_in' = 'none';
  private dungeonFadeTimer = 0;
  private dungeonFadeTarget: 'enter' | 'exit' = 'enter';
  private activeDungeonInteract:
    | 'enter'
    | 'exit'
    | 'lore'
    | 'boon'
    | 'puzzle'
    | 'roadside_shrine'
    | 'brazier'
    | null = null;
  private loreEchoActive = false;
  private loreEchoTimer = 0;
  private loreEchoAnchorX = 0;
  private loreEchoAnchorZ = 0;
  private loreEchoRequiresDungeon = true;

  // Parry state + live aim direction (world space) for projectile deflects.
  private parryCooldown = 0;
  private parryActiveTimer = 0;
  private parryGraceTimer = 0;
  private parryFlashTimer = 0;
  private parryJustSucceeded = false;
  public aimX = 0;
  public aimY = 1;

  // Damped directional camera punch (decays cleanly in ~0.10s) + lazily-created clang synth + adaptive soundtrack & storm audio.
  private camPunchX = 0;
  private camPunchZ = 0;
  private audioContext: AudioContext | null = null;
  private clangNoiseBuffer: AudioBuffer | null = null;
  private swingNoiseBuffer: AudioBuffer | null = null;
  private readonly soundtrack = new SoundtrackSystem();
  private readonly weatherAudio = new WeatherAudioSystem();
  private audioUnlocked = false;
  private lastVictoryEndingId: EndingId = 'noon_restored';
  private readonly soundtrackStateScratch: SoundtrackUpdateState = {
    levelId: 'act1_hollow',
    inDungeon: false,
    bossAggroed: false,
    bossPhaseIndex: 0,
    isTitleScreen: true,
    isVictoryScreen: false,
    victoryEndingId: 'noon_restored',
    isPaused: false,
  };
  private readonly weatherAudioStateScratch: WeatherAudioState = {
    rainIntensity: 0,
    windIntensity: 0,
    inDungeon: false,
    isPaused: false,
  };
  private readonly handleAudioUnlockGesture = (): void => {
    this.unlockGameAudio();
  };

  constructor(container: HTMLElement) {
    this.container = container;

    this.renderer = new THREE.WebGLRenderer({ antialias: false });
    // Cap internal RT pixel ratio at 1.25x: ASCII cells quantize to 4px/8px, so 2x Retina
    // offscreen targets waste >60% GPU fill-rate with no visible gain.
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.25));
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    this.renderer.setClearColor(0x000000, 1);
    // Every clear is managed explicitly by the multi-pass renderer so a stray
    // autoClear can never wipe the ASCII pass underneath the overlays.
    this.renderer.autoClear = false;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#000000');

    const aspect = container.clientWidth / container.clientHeight;
    // Generous orthographic near/far headroom (-60..160) so towering ancient trees & hillside
    // canopies near the bottom/top of the tilted 3/4 view never slice against the near plane.
    this.camera = new THREE.OrthographicCamera(
      (-this.viewHeight * aspect) / 2,
      (this.viewHeight * aspect) / 2,
      this.viewHeight / 2,
      -this.viewHeight / 2,
      -60,
      160,
    );
    this.camera.position.set(0, CAMERA_HEIGHT, CAMERA_BACK);
    this.camera.lookAt(0, LOOK_HEIGHT, 0);

    this.input = new InputManager(container);
    this.atlas = new GlyphAtlas();

    // Generate cached mipmapped procedural normal maps once at startup.
    initProceduralNormals(this.renderer.capabilities.getMaxAnisotropy());
    syncV2SurfaceConfig(this.renderConfig);

    this.postProcess = new AsciiPostProcess(this.atlas, this.renderConfig);

    this.player3D = new Player3D();
    this.scene.add(this.player3D.group);
    // Add the pre-allocated torch PointLight as a top-level scene light so AsciiPostProcess keeps it
    // active across worldRT (ruins/rocks/dungeons), groundRT, and charRT when character roots hide.
    this.scene.add(this.player3D.torchLight);
    this.weapon = new Weapon(this.player3D.handPivot, this.player3D.leftHandPivot);

    // Quarter-res transparent target for lightweight dynamic-character reflections.
    this.playerReflectionRT = new THREE.WebGLRenderTarget(1, 1, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      format: THREE.RGBAFormat,
      depthBuffer: true,
    });
    this.resizePlayerReflection();

    // Real PCF soft-shadow moonlight from the south-west, tracking the player.
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    // Shadow maps are updated exactly once per frame, right before the main
    // world render (AsciiPostProcess sets `needsUpdate`). Keeping autoUpdate
    // off prevents the depth prepass and the HUD portrait from re-rendering
    // them (a per-frame GPU cost that caused movement stutter).
    this.renderer.shadowMap.autoUpdate = false;

    this.moonLight = new THREE.DirectionalLight(
      this.renderConfig.overallLightColor,
      this.renderConfig.keyLightIntensity,
    );
    this.moonLight.position.set(-16, 28, 16);
    this.moonLight.castShadow = true;
    this.moonLight.shadow.mapSize.set(SHADOW_MAP_SIZE, SHADOW_MAP_SIZE);
    const shadowCam = this.moonLight.shadow.camera;
    shadowCam.left = -SHADOW_FRUSTUM_HALF;
    shadowCam.right = SHADOW_FRUSTUM_HALF;
    shadowCam.top = SHADOW_FRUSTUM_HALF;
    shadowCam.bottom = -SHADOW_FRUSTUM_HALF;
    shadowCam.near = 2;
    shadowCam.far = 128;
    shadowCam.updateProjectionMatrix();
    // Small negative depth bias + normal bias keeps PCF shadows acne-free and
    // lets the widened frustum never draw a seam through the viewport.
    this.moonLight.shadow.bias = -0.00045;
    this.moonLight.shadow.normalBias = 0.032;
    this.scene.add(this.moonLight);
    this.scene.add(this.moonLight.target);

    // Cool silver-slate sky fill with readable dark-slate ground bounce so
    // shadowed faces of cottages, piers, and castle walls keep legible relief.
    this.ambientLight = new THREE.AmbientLight(0x5c7898, 0.24);
    this.scene.add(this.ambientLight);

    this.hemiLight = new THREE.HemisphereLight(0x6d88a8, 0x1c2b38, 0.78);
    this.scene.add(this.hemiLight);
    this.updateSunOffsetFromConfig();

    // Decoupled local player hip lantern (castShadow = false so walking never shifts world shadows).
    this.lanternLight = new THREE.PointLight(0xff9900, 1.0, 5.5, 2);
    this.lanternLight.castShadow = false;
    this.lanternLight.position.set(0, 0.9, 0);
    this.scene.add(this.lanternLight);

    this.enemies = new EnemyManager(this);
    this.enemyLayer = new EnemyLayer(this.enemies);
    this.addLayer(this.enemyLayer);
    this.scene.add(this.hazardPool.object3D);

    this.hazardPlayerScratch = {
      x: 0,
      z: 0,
      aimX: 0,
      aimZ: 1,
      radius: PLAYER_RADIUS,
      isDashing: false,
      isParryActive: false,
      onDamage: (damage, knockDirX, knockDirZ) => {
        if (this.stats.takeDamage(damage)) {
          this.applyPlayerKnockback(knockDirX * 3.4, knockDirZ * 3.4);
          this.triggerShake(0.22);
        }
      },
      onPushback: (impulseX, impulseZ) => {
        this.applyPlayerPushback(impulseX, impulseZ);
        this.triggerShake(0.14, 0.16);
      },
      onBlightSlow: (duration) => {
        this.stats.applyBlightSlow(duration);
      },
      onParryDeflect: (projX, projZ, dirX, dirZ) => {
        this.enemies.spawnClashSpark(this.playerPos.x, this.playerPos.y, projX, projZ);
        this.onParrySuccess();
        this.triggerCameraPunch(-dirX, -dirZ, 0.22);
        this.playClang();
      },
      onCameraPunch: (dirX, dirZ, amount) => {
        this.triggerCameraPunch(dirX, dirZ, amount);
      },
    };

    this.hud = new Hud(container);
    this.dialogueBox = new DialogueBox(container);
    this.tutorialOverlay = new TutorialOverlay(container, this.input.getKeybinds());

    // Apply persisted playtest tuning before the first level load resets stats.
    this.applyTuning(this.loadTuning());
    // Restore any user-imported PNG assets from localStorage.
    AssetRegistry.loadCustomPngs();

    const services: ModalServices = {
      getTuning: () => this.getTuning(),
      setMaxHealth: (v) => this.setMaxHealth(v),
      setMaxStamina: (v) => this.setMaxStamina(v),
      setHealthRegen: (v) => this.setHealthRegen(v),
      setStaminaRegen: (v) => this.setStaminaRegen(v),
      resetStats: () => this.resetStats(),
      getEquippedWeaponId: () => this.equippedWeaponId,
      equipWeapon: (id) => this.equipPlayerWeapon(id),
      isTorchActive: () => this.torchActive,
      toggleTorch: () => this.toggleTorch(),
      getEmberCharges: () => this.emberCharges,
      getEmberMaxCharges: () => EMBER_LANCE_MAX_CHARGES,
      getClaimedBoons: () => this.getClaimedBoonViews(),
      getSealsClaimed: () => this.sealsClaimed,
      getBossDeathCounts: () => this.bossDeaths,
      previewEnding: (endingId) => this.previewEnding(endingId),
      getRunSeed: () => this.runSeed,
      hasSavedRun: () => getSavedRunSummary() !== null,
      saveCurrentRun: () => this.saveCurrentRun(false),
      clearSavedRun: () => {
        clearRunState();
        this.hud.showToast('Saved run cleared');
      },
      getMusicVolume: () => this.soundtrack.getVolume(),
      setMusicVolume: (v) => {
        this.unlockGameAudio();
        this.soundtrack.setVolume(v);
      },
      getAmbienceVolume: () => this.weatherAudio.getVolume(),
      setAmbienceVolume: (v) => {
        this.unlockGameAudio();
        this.weatherAudio.setVolume(v);
      },
      isAudioMuted: () => this.soundtrack.isMuted(),
      setAudioMuted: (muted) => {
        this.unlockGameAudio();
        this.soundtrack.setMuted(muted);
        this.weatherAudio.setMuted(muted);
      },
      getCustomAssets: () => AssetRegistry.getCustomPngAssets(),
      registerPng: (asset) => this.registerCustomPng(asset),
      deletePng: (id) => this.deleteCustomPng(id),
      exportLevel: () => this.exportLevelJson(),
      loadLevelFromJson: (json) => this.loadLevelFromJson(json),
      getCustomLevels: () => this.getCustomLevels(),
      playCustomLevel: (id) => this.loadLevel(id),
      getBodyConfig: () => this.player3D.getBodyConfig(),
      setBodyConfig: (patch) => {
        const next = this.player3D.setBodyConfig(patch);
        this.syncBodyRenderModes(next);
        return next;
      },
      applyBodyPreset: (presetId) => {
        const next = this.player3D.applyBodyPreset(presetId);
        this.syncBodyRenderModes(next);
        return next;
      },
      resetBodyConfig: () => {
        const next = this.player3D.resetBodyConfig();
        this.syncBodyRenderModes(next);
        return next;
      },
      getBodyPreviewYawDeg: () => this.player3D.getPreviewYawDeg(),
      setBodyPreviewYawDeg: (deg) => this.player3D.setPreviewYawDeg(deg),
      returnToTitle: () => this.returnToTitle(),
      onClose: () => this.closeInventory(),
    };

    this.inventoryModal = new InventoryModal(
      container,
      this.inventory,
      this.progression,
      {
        getCameraLeanEnabled: () => this.cameraLeanEnabled,
        setCameraLeanEnabled: (enabled) => this.setCameraLeanEnabled(enabled),
        getKeybinds: () => this.input.getKeybinds(),
        setKeybind: (action, code) => this.setKeybind(action, code),
        resetKeybinds: () => this.resetKeybinds(),
        setInputSuspended: (suspended) => this.input.setInputSuspended(suspended),
      },
      {
        getActiveLevelId: () => this.activeTheme.id,
        loadLevel: (id) => this.loadLevel(id),
        getPalette: () => this.activePalette,
        setPaletteChannel: (channel, hex) => this.setPaletteChannel(channel, hex),
        resetPalette: () => this.resetPalette(),
        getRenderConfig: () => this.getRenderConfig(),
        setRenderConfig: (patch) => this.setRenderConfig(patch),
        resetRenderConfig: () => this.resetRenderConfig(),
        isHoldSettingsAcrossLevels: () => this.isHoldSettingsAcrossLevels(),
        setHoldSettingsAcrossLevels: (hold) => this.setHoldSettingsAcrossLevels(hold),
      },
      services,
    );

    this.syncKeybindUi();

    this.startScreen = new StartScreen(container, {
      onSelectLevel: (id) => {
        if (id === 'act1_hollow') {
          this.resetRunBoons(false);
        }
        this.loadLevel(id);
      },
      onContinueRun: () => this.continueSavedRun(),
      getSavedRun: () => getSavedRunSummary(),
      onOpenOptions: () => this.openModalFromTitle('settings'),
      onOpenControls: () => this.openModalFromTitle('controls'),
      onOpenAssets: () => this.openModalFromTitle('assets'),
      getCustomLevels: () => this.getCustomLevels(),
    });

    this.deathScreen = new DeathScreen(container, {
      onRetry: () => this.retryAttempt(),
      onMainMenu: () => this.returnToTitle(),
    });

    this.victoryScreen = new VictoryScreen(container, {
      onPlayAgain: () => {
        this.victoryPreviewActive = false;
        clearRunState();
        this.resetRunBoons(true);
        this.loadLevel('act1_hollow');
      },
      onMainMenu: () => this.returnToTitle(),
      onClosePreview: () => this.closeEndingPreview(),
    });

    // The sidebar [I] button toggles the gear & quest screen.
    this.hud.setInventoryHandler(() => this.toggleInventory());

    // Shrine purification heals the player through this handler.
    this.progression.setHealHandler((amount) => this.stats.heal(amount));

    // Start on the Title Screen over the live world; hide the HUD until play.
    this.startScreen.show();
    this.hud.setVisible(false);

    this.postRenderParams = {
      renderer: this.renderer,
      worldScene: this.scene,
      worldCamera: this.camera,
      groundObject: null,
      waterObject: null,
      characterObjects: this.characterObjectsScratch,
      playerObject: this.player3D.group,
      grassScene: this.grassScene,
      canopyScene: this.canopyScene,
      atmoScene: this.atmoScene,
      weatherScene: this.weatherScene,
      overlayScene: this.overlayScene,
      playerPos: this.playerPos,
    };

    this.frameCtx = {
      dt: 0,
      elapsed: 0,
      playerPos: { x: 0, y: 0 },
      input: this.input.getState(),
      corruption: 0,
      virtue: 0,
    };

    this.hudStateScratch = {
      health: 100,
      maxHealth: 100,
      stamina: 200,
      maxStamina: 200,
      corruption: 0,
      virtue: 0,
      dashUnlocked: false,
      dashReady: true,
      dashCharges: 2,
      dashMaxCharges: 2,
      dashCooldownFraction: 0,
      dashCooldownSeconds: 0,
      emberCharges: EMBER_LANCE_MAX_CHARGES,
      emberMaxCharges: EMBER_LANCE_MAX_CHARGES,
      emberReady: true,
      emberCooldownFraction: 0,
      emberCooldownSeconds: 0,
      weaponId: this.equippedWeaponId,
      torchActive: this.torchActive,
      parryReady: true,
      parryCooldownFraction: 0,
      parryCooldownSeconds: 0,
      flaskCharges: 0,
      flaskMax: 0,
      bossVisible: false,
      bossName: '',
      bossSubtitle: '',
      bossHpFraction: 0,
      bossPostureFraction: 0,
      bossStaggered: false,
    };

    this.applyEquippedWeaponState();
    this.applyViewport();
    this.postProcess.setSize(this.renderer);
    this.camera.updateMatrixWorld(true);
    window.addEventListener('resize', this.onResize);
    window.addEventListener('pointerdown', this.handleAudioUnlockGesture, { passive: true });
    window.addEventListener('keydown', this.handleAudioUnlockGesture, { passive: true });
  }

  public addLayer(layer: IRenderLayer & { canopyObject3D?: THREE.Object3D }): void {
    this.layers.push(layer);
    this.scene.add(layer.object3D);
    if (layer.canopyObject3D) {
      this.canopyScene.add(layer.canopyObject3D);
    }
    this.postProcess.invalidateSceneCache();
  }

  /** Add a layer whose object renders in the separate depth-tested grass pass. */
  public addGrassLayer(layer: GrassShadowReceiver): void {
    this.layers.push(layer);
    this.grassScene.add(layer.object3D);
    if (typeof layer.setDirectionalShadow === 'function') {
      this.grassShadowReceivers.push(layer);
      layer.setDirectionalShadow(
        this.moonLight.shadow.map?.texture ?? null,
        this.moonLight.shadow.matrix,
        this.moonLight.shadow.mapSize,
        this.moonLight.shadow.bias,
      );
    }
  }

  /** Add a layer whose object renders above the ASCII + grass composite (plus optional fog in atmoScene). */
  public addWeatherLayer(layer: IRenderLayer & { fogObject3D?: THREE.Object3D }): void {
    this.layers.push(layer);
    this.weatherScene.add(layer.object3D);
    if (layer.fogObject3D) {
      this.atmoScene.add(layer.fogObject3D);
    }
  }

  public removeLayer(
    layer: GrassShadowReceiver & { fogObject3D?: THREE.Object3D; canopyObject3D?: THREE.Object3D },
  ): void {
    const i = this.layers.indexOf(layer);
    if (i >= 0) this.layers.splice(i, 1);
    const gi = this.grassShadowReceivers.indexOf(layer);
    if (gi >= 0) this.grassShadowReceivers.splice(gi, 1);
    this.scene.remove(layer.object3D);
    this.grassScene.remove(layer.object3D);
    this.weatherScene.remove(layer.object3D);
    if (layer.canopyObject3D) {
      this.canopyScene.remove(layer.canopyObject3D);
    }
    if (layer.fogObject3D) {
      this.atmoScene.remove(layer.fogObject3D);
    }
    if (layer.object3D === this.groundObject) {
      this.groundObject = null;
    }
    this.postProcess.invalidateSceneCache();
  }

  public setTerrain(terrain: TerrainGrid): void {
    this.terrain = terrain;
    this.enemyLayer.setTerrain(terrain);
  }

  private getPlayerGroundY(x = this.playerPos.x, y = this.playerPos.y): number {
    if (this.inDungeon || !this.terrain) return 0;
    return Math.max(-0.48, this.terrain.getHeightAt(x, y));
  }

  public setLevelManager(levelManager: LevelManager): void {
    this.levelManager = levelManager;
  }

  /**
   * Load a level by id (any of the 5 built-in acts, legacy aliases, or custom JSON)
   * through a smooth fade-to-black transition that paints a solid black frame before
   * synchronous level generation so no hitch or pop is ever visible.
   */
  public loadLevel(id: string): void {
    this.transitionToLevel(id);
  }

  /** Begin a fade-to-black transition to `id` (portal ascent or menu level switch). */
  public transitionToLevel(id: string): void {
    if (this.isTransitioning) return;
    const def = getLevelDefinition(id);
    if (!def && !this.levelManager?.getCustomLevel(id)) return;

    this.isTransitioning = true;
    this.portalTransitionPending = true;
    this.pendingTransitionLevelId = id;
    this.pendingTransitionWhisper = null;
    this.levelTransitionPhase = 'fade_out';
    this.levelTransitionTimer = 0;
    this.dungeonFadePhase = 'none';
    this.dungeonFadeTimer = 0;

    this.closeInventory();
    this.dismissLoreEcho();
    this.hud.setInteractPrompt(null);
    this.drainGameplayInput();
  }

  /** Execute synchronous level creation + handoff (called while covered by solid black). */
  private loadLevelImmediate(id: string, announce = true, keepFadeBlack = false): void {
    let data: LevelData;
    const def = getLevelDefinition(id);
    if (def) {
      data = LevelManager.createLevel(def.id, this.runSeed);
    } else {
      const custom = this.levelManager?.getCustomLevel(id);
      if (!custom) return;
      data = custom;
    }
    this.beginLevelLoad(data, announce, keepFadeBlack);
  }

  /** Mark AsciiPostProcess's scene visibility partition dirty (e.g. dungeon toggle). */
  public invalidatePostProcessCache(): void {
    this.postProcess.invalidateSceneCache();
  }

  /** Clear persistent run boons, dungeon seals, per-boss death counters & timer when beginning a brand-new run. */
  public resetRunBoons(regenerateSeed = false): void {
    if (regenerateSeed) {
      this.runSeed = generateRunSeed();
    }
    this.claimedBoons.clear();
    this.sealsClaimed.l1 = false;
    this.sealsClaimed.l2 = false;
    for (const key in this.bossDeaths) {
      delete this.bossDeaths[key];
    }
    this.activeCheckpointLevelId = null;
    this.checkpointRespawnPhase = 'none';
    this.checkpointRespawnTimer = 0;
    this.foundRoninShrine = false;
    this.runElapsedSeconds = 0;
    this.victoryDelayTimer = 0;
    this.victoryPreviewActive = false;
    this.applyRunBoonsToStats(false);
  }

  /** Persist current run progress & deterministic run seed to localStorage. */
  public saveCurrentRun(silent = true): boolean {
    if (
      this.startScreenActive ||
      this.victoryScreenActive ||
      this.isTutorialLevel ||
      this.activeTheme.id === 'test_lvl1'
    ) {
      return false;
    }
    const def = this.levelManager?.getActiveDefinition();
    const ok = saveRunState({
      version: 1,
      savedAt: Date.now(),
      runSeed: this.runSeed,
      activeLevelId: this.activeTheme.id,
      activeLevelName: def?.name ?? this.activeTheme.id,
      equippedWeaponId: this.equippedWeaponId,
      torchActive: this.torchActive,
      claimedBoons: Array.from(this.claimedBoons),
      sealsClaimed: { l1: this.sealsClaimed.l1, l2: this.sealsClaimed.l2 },
      bossDeaths: { ...this.bossDeaths },
      runElapsedSeconds: this.runElapsedSeconds,
      foundRoninShrine: this.foundRoninShrine,
      activeCheckpointLevelId: this.activeCheckpointLevelId,
      activeCheckpointX: this.activeCheckpointX,
      activeCheckpointZ: this.activeCheckpointZ,
      checkpointLit: this.levelManager?.isCheckpointBrazierLit() === true,
      health: this.stats.health,
      potions: this.stats.potions,
      emberCharges: this.emberCharges,
      corruption: this.progression.corruption,
      virtue: this.progression.virtue,
    });
    if (!silent) {
      this.hud.showToast(ok ? 'Run saved' : 'Could not save run');
    }
    return ok;
  }

  /** Restore the persisted localStorage run (including its exact runSeed, boons, seals & checkpoint). */
  public continueSavedRun(): void {
    const saved = loadRunState();
    if (!saved) {
      this.loadLevel('act1_hollow');
      return;
    }
    this.runSeed = saved.runSeed;
    this.claimedBoons.clear();
    for (let i = 0; i < saved.claimedBoons.length; i++) {
      this.claimedBoons.add(saved.claimedBoons[i]);
    }
    this.sealsClaimed.l1 = saved.sealsClaimed.l1;
    this.sealsClaimed.l2 = saved.sealsClaimed.l2;
    for (const key in this.bossDeaths) {
      delete this.bossDeaths[key];
    }
    for (const key in saved.bossDeaths) {
      this.bossDeaths[key] = saved.bossDeaths[key];
    }
    this.runElapsedSeconds = saved.runElapsedSeconds;
    this.foundRoninShrine = saved.foundRoninShrine;
    this.activeCheckpointLevelId = saved.activeCheckpointLevelId;
    this.activeCheckpointX = saved.activeCheckpointX;
    this.activeCheckpointZ = saved.activeCheckpointZ;
    this.pendingRestoredSave = saved;
    this.loadLevel(saved.activeLevelId);
  }

  /** Readonly dungeon seal progression (`l1` Frostbound Seed, `l2` Waking Root — Ending II). */
  public getSealsClaimed(): { readonly l1: boolean; readonly l2: boolean } {
    return this.sealsClaimed;
  }

  /** Cached zero-allocation callback bundle consumed by LevelManager's pre-allocated PuzzleSystem. */
  public getPuzzleCallbacks(): PuzzleCallbacks {
    if (!this.puzzleCallbacks) {
      this.puzzleCallbacks = {
        onRestoreFlask: () => {
          if (this.stats.potions < this.stats.maxPotions) {
            this.stats.potions += 1;
            return true;
          }
          return false;
        },
        onToast: (text) => this.hud.showToast(text),
        onLoreHint: (title, text, anchorX, anchorZ, inDungeon) => {
          this.loreEchoActive = true;
          this.loreEchoTimer = LORE_ECHO_DURATION;
          this.loreEchoAnchorX = anchorX;
          this.loreEchoAnchorZ = anchorZ;
          this.loreEchoRequiresDungeon = inDungeon;
          this.hud.showLoreEcho(title, text);
        },
        onSpawnShockwave: (x, y, r, g, b) => this.enemies.spawnShockwave(x, y, r, g, b),
        onSpawnHitSparks: (x, y, h, dx, dy, count) =>
          this.enemies.spawnHitSparks(x, y, h, dx, dy, count),
        onSpawnParryOrb: (x, z, vx, vz) => {
          this.hazardPool.spawnProjectile(x, z, vx, vz, true, 8, 0.36, 4.2, null, 0, 'orb', false);
        },
        onSpawnCrimsonFan: (x, z, dirX, dirZ) => {
          const baseAng = Math.atan2(dirZ, dirX);
          for (let k = -1; k <= 1; k++) {
            const a = baseAng + k * 0.34;
            const ca = Math.cos(a);
            const sa = Math.sin(a);
            this.hazardPool.spawnProjectile(
              x + ca * 1.1,
              z + sa * 1.1,
              ca * 8.2,
              sa * 8.2,
              false,
              12,
              0.34,
              3.6,
              null,
              0,
              'orb',
              false,
            );
          }
        },
        onSpawnGroundHazard: (x, z, radius) => {
          this.hazardPool.spawnGroundCircle(x, z, radius, 1.05, 0.38, 16, 0xff3b2f);
        },
        onClearTrialOrbs: () => {
          this.hazardPool.clear();
        },
        onSealClaimed: (seal: SealKey) => {
          this.sealsClaimed[seal] = true;
          this.saveCurrentRun(true);
          this.triggerScreenFlash(0.14);
          this.hud.flashInventoryButton();
        },
        onL2GloomPurged: () => {
          if (!this.inDungeon) {
            this.renderConfig.fogOpacity = Math.max(0.08, this.renderConfig.fogOpacity * 0.52);
            this.renderConfig.localShadowLift = Math.min(0.42, this.renderConfig.localShadowLift + 0.08);
            this.applyRenderConfig();
          }
          this.triggerScreenFlash(0.11);
        },
        onChime: (freqA, freqB) => this.playPuzzleChime(freqA, freqB),
        onErrorBuzz: () => this.playPuzzleErrorBuzz(),
        onCameraPulse: (dx, dy, amount) => {
          this.triggerCameraPunch(dx, dy, amount);
          this.triggerShake(amount * 0.7, 0.11);
        },
      };
    }
    return this.puzzleCallbacks;
  }

  /** Forward player melee swing hit checks to the active level's pre-allocated PuzzleSystem. */
  public checkPuzzleMeleeHit(
    px: number,
    py: number,
    reach: number,
    aimAngle: number,
    arcHalfAngle: number,
    swingId: number,
  ): boolean {
    const puzzles = this.levelManager?.getPuzzleSystem();
    if (!puzzles) return false;
    return puzzles.checkMeleeHit(px, py, reach, aimAngle, arcHalfAngle, swingId);
  }

  /** Forward friendly projectiles (Ember Lance [Q] & deflected cyan orbs) to PuzzleSystem. */
  public checkPuzzleFriendlyProjectileHit(
    px: number,
    pz: number,
    radius: number,
    hitDirX: number,
    hitDirZ: number,
  ): boolean {
    const puzzles = this.levelManager?.getPuzzleSystem();
    if (!puzzles) return false;
    return puzzles.checkFriendlyProjectileHit(px, pz, radius, hitDirX, hitDirZ);
  }

  /** Soft resonant puzzle chime (Web Audio, best-effort). */
  private playPuzzleChime(freqA: number, freqB?: number): void {
    try {
      if (!this.audioContext) {
        const Ctor =
          (window as { AudioContext?: typeof AudioContext }).AudioContext ??
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Ctor) return;
        this.audioContext = new Ctor();
      }
      const ctx = this.audioContext;
      if (ctx.state === 'suspended') void ctx.resume();
      const now = ctx.currentTime;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(0.16, now + 0.018);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.44);
      gain.connect(ctx.destination);

      const osc1 = ctx.createOscillator();
      osc1.type = 'sine';
      osc1.frequency.setValueAtTime(freqA, now);
      osc1.connect(gain);
      osc1.start(now);
      osc1.stop(now + 0.34);

      if (freqB !== undefined) {
        const osc2 = ctx.createOscillator();
        osc2.type = 'triangle';
        osc2.frequency.setValueAtTime(freqB, now + 0.08);
        osc2.connect(gain);
        osc2.start(now + 0.08);
        osc2.stop(now + 0.45);
      }
    } catch {
      // Best-effort audio.
    }
  }

  /** Brief low dissonant buzz when a puzzle step fails or resets. */
  private playPuzzleErrorBuzz(): void {
    try {
      if (!this.audioContext) {
        const Ctor =
          (window as { AudioContext?: typeof AudioContext }).AudioContext ??
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Ctor) return;
        this.audioContext = new Ctor();
      }
      const ctx = this.audioContext;
      if (ctx.state === 'suspended') void ctx.resume();
      const now = ctx.currentTime;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(0.16, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);
      gain.connect(ctx.destination);

      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(170, now);
      osc.frequency.exponentialRampToValueAtTime(105, now + 0.25);
      osc.connect(gain);
      osc.start(now);
      osc.stop(now + 0.28);
    } catch {
      // Best-effort audio.
    }
  }

  /** Persistent per-boss death count for a specific level (or total across all bosses when omitted). */
  public getBossDeaths(levelId?: string): number {
    if (levelId !== undefined) {
      return this.bossDeaths[levelId] ?? 0;
    }
    let total = 0;
    for (const key in this.bossDeaths) {
      total += this.bossDeaths[key];
    }
    return total;
  }

  /** Readonly per-level boss death counter map (Ending III data hook, persists across retries). */
  public getBossDeathCounts(): Readonly<Record<string, number>> {
    return this.bossDeaths;
  }

  /** Whether the player has visited Level 3's Buried Shrine (alters Ronin's opening standoff line). */
  public hasFoundRoninShrine(): boolean {
    return this.foundRoninShrine;
  }

  private applyRunBoonsToStats(grantFlaskDelta: boolean): void {
    this.stats.setBonusMaxPotions(this.claimedBoons.has('flask') ? 1 : 0, grantFlaskDelta);
    this.stats.setDashRecoveryMultiplier(this.claimedBoons.has('stamina') ? 1.2 : 1.0);
  }

  private getRunDamageMultiplier(): number {
    let mult = 1.0;
    if (this.claimedBoons.has('damage')) mult += 0.15;
    if (this.claimedBoons.has('ember')) mult += 0.10;
    return mult;
  }

  /** Common reset + level handoff, then leave any menu / death / victory screen. */
  private beginLevelLoad(data: LevelData, announce = true, keepFadeBlack = false): void {
    this.pendingRoninStart = false;
    this.pendingRoninPhase2 = false;
    this.roninInteract = false;
    this.deathContext = null;
    this.startScreenActive = false;
    this.deathScreenActive = false;
    this.victoryScreenActive = false;
    this.bossDefeated = false;
    this.bossDefeatHandled = false;
    this.isTutorialLevel = data.id === 'act0_tutorial';
    this.tutorialWalkTime = 0;
    this.tutorialSprintTime = 0;
    this.tutorialPortalActivated = false;
    this.tutorialOverlay.setActive(this.isTutorialLevel);
    this.tutorialOverlay.setSuppressed(false);
    this.victoryDelayTimer = 0;
    this.cachedBossSubKey = '';
    this.cachedBossSubPhase = -1;
    this.cachedBossSubtitle = '';
    if (!keepFadeBlack) {
      this.portalTransitionPending = false;
    }
    if (this.holdSettingsAcrossLevels && this.inDungeon && this.savedOutdoorRenderConfig) {
      Object.assign(this.renderConfig, this.savedOutdoorRenderConfig);
    }
    this.inDungeon = false;
    this.savedOutdoorRenderConfig = null;
    this.dungeonFadePhase = 'none';
    this.dungeonFadeTimer = 0;
    this.checkpointRespawnPhase = 'none';
    this.checkpointRespawnTimer = 0;
    if (this.activeCheckpointLevelId !== data.id) {
      this.activeCheckpointLevelId = null;
    }
    this.activeDungeonInteract = null;
    this.dismissLoreEcho();
    this.hud.hideBossDialogue();
    this.hazardPool.clear();
    this.hud.setFadeAlpha(keepFadeBlack ? 1 : 0);
    this.lanternLight.intensity = 1.0;
    this.lanternLight.distance = 5.5;
    this.applyRunBoonsToStats(false);
    this.startScreen.hide();
    this.deathScreen.hide();
    this.victoryScreen.hide();
    this.hud.setVisible(true);
    this.levelManager?.loadLevel(data, announce);
    this.enforceCliffSlopeCollision =
      this.levelManager?.getActiveDefinition()?.generatorKind === 'terraced_crags';
    const boss = this.enemies.getBoss();
    this.levelHadBoss = !!boss;
    if (boss) {
      this.lastBossX = boss.x;
      this.lastBossY = boss.y;
      this.lastBossName = this.levelManager?.getActiveDefinition()?.boss.name ?? boss.displayName ?? 'The Boss';
    }
    this.postProcess.invalidateSceneCache();
    this.closeInventory();
    this.drainGameplayInput();

    // If continuing a saved run, restore weapon, torch, checkpoint, flasks, HP & alignment cleanly.
    if (this.pendingRestoredSave) {
      const saved = this.pendingRestoredSave;
      this.pendingRestoredSave = null;
      this.equipPlayerWeapon(saved.equippedWeaponId, false);
      if (saved.torchActive !== this.torchActive) {
        this.toggleTorch();
      }
      this.applyRunBoonsToStats(false);
      this.stats.health = Math.max(1, Math.min(this.stats.maxHealth, saved.health));
      this.stats.potions = Math.max(0, Math.min(this.stats.maxPotions, saved.potions));
      this.emberCharges = Math.max(0, Math.min(EMBER_LANCE_MAX_CHARGES, saved.emberCharges));
      this.progression.corruption = saved.corruption;
      this.progression.virtue = saved.virtue;
      if (saved.checkpointLit && saved.activeCheckpointLevelId === data.id) {
        this.levelManager?.setCheckpointBrazierLit(true);
        this.setPlayerPosition(saved.activeCheckpointX, saved.activeCheckpointZ);
      }
    } else if (!this.isTutorialLevel && data.id !== 'test_lvl1') {
      this.saveCurrentRun(true);
    }

    // Pre-compile WebGL shaders and warm up the multi-pass post-process pipeline while
    // covered by the solid black overlay so the first movement frame never hitches.
    this.warmupShaders();
  }

  /**
   * Synchronously pre-compile every active scene's WebGL shader programs and execute
   * a 1-frame warm-up pass through the active post-process pipeline (called behind the
   * solid-black transition curtain or on initial boot) to eliminate first-move hitches.
   */
  public warmupShaders(): void {
    this.camera.updateMatrixWorld(true);
    syncV2SurfacePlayer(this.playerPos, this.camera, this.getPlayerGroundY());

    // Populate live enemy/boss 3D models BEFORE shader compilation so new vibrant blade
    // shaders (normalKind: null) and enemy rigs compile behind the black curtain instead of
    // stalling on the first active gameplay frame.
    const ctx = this.frameCtx;
    ctx.dt = 0;
    ctx.elapsed = this.clock.getElapsedTime();
    ctx.playerPos.x = this.playerPos.x;
    ctx.playerPos.y = this.playerPos.y;
    this.enemyLayer.update(ctx);

    // Temporarily expose all 7 HazardPool InstancedMeshes + EnemyLayer pooled combat VFX
    // (inactive instances sit at scale 0, y = -100) so WebGL/ANGLE pre-compiles both their
    // regular and overrideMaterial (charMaskRT / depthOnly) shader variants up front.
    this.hazardPool.setWarmupVisible(true);
    this.enemyLayer.setWarmupVisible(true);
    this.player3D.setWarmupVisible(true);
    this.weapon.setWarmupVisible(true);
    this.postProcess.invalidateSceneCache();

    this.renderer.compile(this.scene, this.camera);
    if (!this.inDungeon) {
      if (this.grassScene.children.length > 0) {
        this.renderer.compile(this.grassScene, this.camera);
      }
      if (this.canopyScene.children.length > 0) {
        this.renderer.compile(this.canopyScene, this.camera);
      }
      if (this.atmoScene.children.length > 0) {
        this.renderer.compile(this.atmoScene, this.camera);
      }
      if (this.weatherScene.children.length > 0) {
        this.renderer.compile(this.weatherScene, this.camera);
      }
    }
    this.renderPlayerReflection();
    this.syncGrassDirectionalShadow();
    const rp = this.postRenderParams;
    rp.groundObject = this.inDungeon ? null : this.groundObject;
    rp.waterObject = this.inDungeon ? null : this.waterObject;
    rp.grassScene = this.inDungeon ? null : this.grassScene;
    rp.canopyScene = this.inDungeon ? null : this.canopyScene;
    rp.atmoScene = this.inDungeon ? null : this.atmoScene;
    rp.weatherScene = this.inDungeon ? null : this.weatherScene;
    rp.characterObjects = this.fillCharacterObjects();
    rp.elapsed = ctx.elapsed;
    this.postProcess.render(rp);

    this.hazardPool.setWarmupVisible(false);
    this.enemyLayer.setWarmupVisible(false);
    this.player3D.setWarmupVisible(false);
    this.weapon.setWarmupVisible(false);
  }

  /** Apply a level's theme to the lighting rig + post-process (called on load). */
  public applyTheme(theme: LevelTheme, preserveHeld = false): void {
    this.activeTheme = theme;
    if (!preserveHeld) {
      this.activePalette = clonePalette(theme.palette);
      Object.assign(this.renderConfig, getLevelV2Defaults(theme.id));
    }
    this.hemiLight.intensity = theme.skyFillIntensity;
    this.applyRenderConfig();
    this.syncPalette();
    this.updateKeyLightShadowCamera();
  }

  /** QOL Tuning Drawer toggle: carry live palette & render overrides across level switches. */
  public isHoldSettingsAcrossLevels(): boolean {
    return this.holdSettingsAcrossLevels;
  }

  public setHoldSettingsAcrossLevels(hold: boolean): void {
    this.holdSettingsAcrossLevels = hold;
  }

  /** Live palette currently active on the engine (used by LevelManager when Hold Settings is active). */
  public getActivePalette(): PaletteConfig {
    return this.activePalette;
  }

  /** Return a snapshot of the live V2.2 rendering configuration (Settings sliders). */
  public getRenderConfig(): V2RenderConfig {
    return { ...this.renderConfig };
  }

  /** Zero-allocation live normalized 3D directional moonlight vector (world space). */
  public getKeyLightDir(): THREE.Vector3 {
    return this.keyLightDirScratch;
  }

  /** Live-update one or more Renderer V2.2 lookdev settings. */
  public setRenderConfig(patch: Partial<V2RenderConfig>): void {
    Object.assign(this.renderConfig, patch);
    if (patch.keyLightAzimuth !== undefined && patch.keyLightAngle === undefined) {
      this.renderConfig.keyLightAngle = patch.keyLightAzimuth;
    } else if (patch.keyLightAngle !== undefined && patch.keyLightAzimuth === undefined) {
      this.renderConfig.keyLightAzimuth = patch.keyLightAngle;
    }
    this.applyRenderConfig();
  }

  /** Restore the locked Moonlit Ruins / Sunset V2.2 defaults for the active level. */
  public resetRenderConfig(): void {
    Object.assign(this.renderConfig, getLevelV2Defaults(this.activeTheme.id));
    this.applyRenderConfig();
  }

  /** Recompute normalized spherical moonlight direction & offset in-place (zero allocations). */
  private updateSunOffsetFromConfig(): void {
    const elDeg = THREE.MathUtils.clamp(this.renderConfig.keyLightElevation, 14, 75);
    const azDeg = ((this.renderConfig.keyLightAzimuth % 360) + 360) % 360;
    this.renderConfig.keyLightAzimuth = azDeg;
    this.renderConfig.keyLightAngle = azDeg;
    const elevRad = THREE.MathUtils.degToRad(elDeg);
    const azimRad = THREE.MathUtils.degToRad(azDeg);
    this.keyLightDirScratch
      .set(
        Math.cos(elevRad) * Math.sin(azimRad),
        Math.sin(elevRad),
        Math.cos(elevRad) * Math.cos(azimRad),
      )
      .normalize();
    this.sunOffset.copy(this.keyLightDirScratch).multiplyScalar(34);
  }

  private syncBodyRenderModes(cfg: Readonly<CharacterBodyConfig>): void {
    this.renderConfig.charGlyphMode = cfg.armorGlyphMode;
    this.postProcess.setCharGlyphMode(cfg.armorGlyphMode);
    this.postProcess.setCapeFinishMode(cfg.capeFinish);
  }

  private applyRenderConfig(): void {
    this.updateSunOffsetFromConfig();
    if (!this.inDungeon) {
      this.moonLight.intensity = this.renderConfig.keyLightIntensity;
    }
    this.postProcess.setConfig(this.renderConfig, this.renderer);
    this.syncBodyRenderModes(this.player3D.getBodyConfig());
    this.levelManager?.setRenderConfig(this.renderConfig);
    this.levelManager?.setKeyLightDir(this.keyLightDirScratch);
    syncV2SurfaceConfig(this.renderConfig);
    syncV2SurfaceLighting(this.moonLight.color, this.ambientLight.color, this.keyLightDirScratch);
    // Refresh directional light position, shadow camera matrices & shadow map immediately (including while paused).
    this.updateKeyLightShadowCamera();
    if (!this.inDungeon) {
      this.syncGrassDirectionalShadow();
    }
  }

  /** Live-edit one palette channel (HSV colour wheel / Palette Studio). */
  public setPaletteChannel(channel: PaletteChannel, hex: string): void {
    this.activePalette[channel] = hex;
    this.syncPalette();
  }

  /** Restore the active level's preset palette. */
  public resetPalette(): void {
    this.activePalette = clonePalette(this.activeTheme.palette);
    this.syncPalette();
  }

  /** Push the live palette into lights, post-process, foliage, water, weather & structures. */
  private syncPalette(): void {
    const p = this.activePalette;
    const sunColor = hexToColor(p.sunColor);
    const ambientColor = hexToColor(p.ambientColor);
    const skyFillColor = hexToColor(p.skyFillColor);
    const hemiGroundColor = hexToColor(p.hemiGroundColor);
    const groundColor = hexToColor(p.groundColor);
    const pathColor = hexToColor(p.pathColor);
    const fogColor = hexToColor(p.fogColor);
    const weatherTintColor = hexToColor(p.weatherTintColor);
    const flowerColor = hexToColor(p.flowerColor);
    const flowerAccentColor = hexToColor(p.flowerAccentColor);

    // Keep overlapping renderConfig color fields synchronized so Copy Level Preset & setConfig stay consistent.
    this.renderConfig.groundColor = p.groundColor;
    this.renderConfig.overallLightColor = p.sunColor;
    this.renderConfig.ambientTintColor = p.ambientColor;
    this.renderConfig.grassBaseColor = p.foliageBase;
    this.renderConfig.grassTipColor = p.foliageTip;
    this.renderConfig.flowerColor = p.flowerColor;
    this.renderConfig.flowerAccentColor = p.flowerAccentColor;

    if (this.inDungeon) {
      const dungeonAmb = hexToColor(p.dungeonAmbientColor);
      this.ambientLight.color.copy(dungeonAmb);
      this.ambientLight.intensity = 0.36;
      this.hemiLight.color.copy(dungeonAmb).multiplyScalar(0.65);
      this.hemiLight.groundColor.copy(dungeonAmb).multiplyScalar(0.35);
      this.moonLight.color.copy(sunColor).lerp(dungeonAmb, 0.55);
      this.postProcess.setBgColor(this.cryptVoidColorScratch);
      syncV2SurfaceLighting(this.moonLight.color, dungeonAmb, this.keyLightDirScratch);
    } else {
      const isDarkAct =
        this.activeTheme.id === 'act1_hollow' ||
        this.activeTheme.id === 'act2_orchard' ||
        this.activeTheme.id === 'test_lvl1';
      this.moonLight.color.copy(sunColor);
      this.ambientLight.color.copy(ambientColor);
      // Restrained omnidirectional fill so directional moonlight & cast shadows carry clear chiaroscuro punch.
      this.ambientLight.intensity = isDarkAct ? 0.14 : 0.16;
      this.hemiLight.color.copy(skyFillColor);
      this.hemiLight.groundColor.copy(hemiGroundColor);
      this.hemiLight.intensity = this.activeTheme.skyFillIntensity * (isDarkAct ? 0.62 : 0.78);
      this.postProcess.setBgColor(hexToColor(p.asciiVoidColor));
      syncV2SurfaceLighting(sunColor, ambientColor, this.keyLightDirScratch);
    }

    this.postProcess.setGroundColor(groundColor);
    this.postProcess.setBloomTint(hexToColor(p.bloomTint));
    this.postProcess.setMistColor(fogColor);
    this.postProcess.setWaterVoidColor(hexToColor(p.waterDeepColor));

    this.levelManager?.setFoliageColors(hexToColor(p.foliageBase), hexToColor(p.foliageTip));
    this.levelManager?.setFlowerColors(flowerColor, flowerAccentColor);
    this.levelManager?.setTreeColors(p.treeBarkColor, p.treeFoliageColor);
    this.levelManager?.setLightingColors(sunColor, ambientColor);
    this.levelManager?.setFogAndWeatherColors(fogColor, weatherTintColor);
    this.levelManager?.setKeyLightDir(this.keyLightDirScratch);
    this.levelManager?.setGroundColor(groundColor);
    this.levelManager?.setPathColor(pathColor);
    this.levelManager?.setWaterColors(p.waterColor, p.waterDeepColor);
    this.levelManager?.setStructureColor(p.structureColor);
    this.levelManager?.setRockColor(p.rockColor);
    this.levelManager?.setDungeonTorchColor(p.dungeonTorchColor);
  }

  /** Close the inventory modal (used by the level selector). */
  private closeInventory(): void {
    if (this.inventoryOpen) {
      this.inventoryOpen = false;
      this.inventoryModal.close();
    }
  }

  public setPlayerPosition(x: number, y: number): void {
    const gy = this.getPlayerGroundY(x, y);
    this.playerPos.set(x, y);
    this.camFocus.set(x, y);
    this.camFocusY = gy;
    this.playerVisualY = gy;
    this.player3D.group.position.set(x, gy, -y);
    this.camera.position.set(x, CAMERA_HEIGHT + gy, -y + CAMERA_BACK);
    this.camera.lookAt(x, LOOK_HEIGHT + gy, -y);
    this.camera.updateMatrixWorld(true);
    this.updateKeyLightShadowCamera();
    this.lanternLight.position.set(x, gy + 0.9, -y);
    if (this.torchActive) {
      this.player3D.torchLight.position.set(x, gy + 1.38, -y);
    }
    syncV2SurfacePlayer(this.playerPos, this.camera, gy);
  }

  public setSpawnPoint(x: number, y: number): void {
    this.spawnPoint.set(x, y);
  }

  /** Show a transient toast banner (used by combat / boon beats). */
  public showToast(text: string): void {
    this.hud.showToast(text);
  }

  /** Show the non-blocking 1-line upper-center Arrival Whisper on level entry. */
  public showArrivalWhisper(text: string): void {
    this.hud.showArrivalWhisper(text);
  }

  /** Show a non-blocking boss voice caption (opening standoff or phase transition). */
  public showBossDialogue(speaker: string, line: string, durationMs = 3800): void {
    this.hud.showBossDialogue(speaker, line, durationMs);
  }

  /** Hide the non-blocking boss voice caption box immediately. */
  public hideBossDialogue(): void {
    this.hud.hideBossDialogue();
  }

  /** Active canonical level id (e.g. 'act1_hollow', 'act4_colonnade'). */
  public getActiveLevelId(): string {
    return this.activeTheme.id;
  }

  /** True if `(x, y)` lies safely inside the active valley, wheatfield, or dungeon bounds. */
  public isPointInPlayableBounds(x: number, y: number, margin = 1.2): boolean {
    if (this.inDungeon) {
      const layout = this.levelManager?.getDungeonLayout();
      const minX = (layout ? layout.minX : DUNGEON_CHAMBER.centerX - DUNGEON_CHAMBER.width * 0.5 + 0.85) + margin * 0.5;
      const maxX = (layout ? layout.maxX : DUNGEON_CHAMBER.centerX + DUNGEON_CHAMBER.width * 0.5 - 0.85) - margin * 0.5;
      const minZ = (layout ? layout.minZ : DUNGEON_CHAMBER.centerZ - DUNGEON_CHAMBER.length * 0.5 + 0.95) + margin * 0.5;
      const maxZ = (layout ? layout.maxZ : DUNGEON_CHAMBER.centerZ + DUNGEON_CHAMBER.length * 0.5 - 0.95) - margin * 0.5;
      return x >= minX && x <= maxX && y >= minZ && y <= maxZ;
    }
    const valleyBounds = this.levelManager?.getValleyBounds();
    if (valleyBounds) {
      return (
        Math.abs(x) <= valleyBounds.halfWidth - margin &&
        Math.abs(y) <= valleyBounds.halfLength - margin
      );
    }
    const worldRadius = this.activeTheme.id === 'act3_wheatfield' ? 50 : WORLD_BOUNDS;
    return x * x + y * y <= (worldRadius - margin) * (worldRadius - margin);
  }

  /** True if `(x, y)` falls in the river channel (used to avoid teleporting mages into water). */
  public isPointInWater(x: number, y: number): boolean {
    return this.terrain ? this.terrain.isInRiver(x, y) : false;
  }

  /** True while the player's active parry window (or +30ms boss zenith grace) is open. */
  public isParryActive(withZenithGrace = false): boolean {
    return this.parryActiveTimer > 0 || (withZenithGrace && this.parryGraceTimer > 0);
  }

  public get playerAimX(): number {
    return this.aimX;
  }

  public get playerAimY(): number {
    return this.aimY;
  }

  /** Begin Boss 3 (The Ronin) slow-motion Iaido Clash QTE (1-beat P1, 2-beat P2, 1.35s real-time). */
  public startRoninQteClash(boss: Enemy): void {
    const isPhase2 = (boss.bossController?.currentPhaseIndex ?? 0) >= 1;
    this.qteActive = true;
    this.qteBoss = boss;
    this.qteTimeScale = RONIN_QTE_TIME_SCALE;
    this.qteBeatIndex = 0;
    this.qteTotalBeats = isPhase2 ? 2 : 1;
    this.qteDuration = isPhase2 ? RONIN_QTE_P2_BEAT1_DURATION : RONIN_QTE_P1_DURATION;
    this.qteTimer = this.qteDuration;
    this.qteSparkAccum = 0;

    // Cleanly lock momentum & clear stale buffered inputs so the player reacts cleanly to the QTE prompt.
    this.weapon.cancelSwing();
    this.knockbackX = 0;
    this.knockbackY = 0;
    this.pushbackX = 0;
    this.pushbackY = 0;
    this.lungeVx = 0;
    this.lungeVy = 0;
    this.hitstopTimer = 0;
    this.drainGameplayInput();

    this.playParryClang();
    this.triggerScreenFlash(0.10);
    this.triggerShake(0.22, 0.18);
    this.syncRoninQteHud();
  }

  /** Cleanly restore qteTimeScale = 1.0 and dismiss the QTE overlay on resolve, death, or pause. */
  private cancelRoninQte(): void {
    this.qteTimeScale = 1.0;
    if (this.qteActive) {
      this.qteActive = false;
      if (this.qteBoss) {
        this.enemies.cancelRoninQte(this.qteBoss);
        this.qteBoss = null;
      }
      this.hud.updateQte(false);
    }
  }

  /** Project the crossed-blade midpoint to viewport pixels and update the dirty-checked QTE HUD. */
  private syncRoninQteHud(): void {
    if (!this.qteActive || !this.qteBoss) {
      this.hud.updateQte(false);
      return;
    }
    const midX = (this.playerPos.x + this.qteBoss.x) * 0.5;
    const midY = (this.playerPos.y + this.qteBoss.y) * 0.5;
    const groundY = this.getPlayerGroundY(midX, midY);
    this.qteProjScratch.set(midX, groundY + 2.05, -midY).project(this.camera);

    const vw = this.container.clientWidth || window.innerWidth || 1280;
    const vh = this.container.clientHeight || window.innerHeight || 720;
    const rawX = (this.qteProjScratch.x * 0.5 + 0.5) * vw;
    const rawY = (-this.qteProjScratch.y * 0.5 + 0.5) * vh - 14;
    const sx = THREE.MathUtils.clamp(rawX, 240, Math.max(250, vw - 120));
    const sy = THREE.MathUtils.clamp(rawY, 96, Math.max(110, vh - 64));

    const binds = this.input.getKeybinds();
    const isBeat1 = this.qteBeatIndex === 0;
    const keyLabel = formatKeyCode(isBeat1 ? binds.parry : binds.dash, true);
    const keyText = `[ ${keyLabel} ]`;
    const actionLabel = isBeat1 ? 'DEFLECT CLASH' : 'BREAK STANCE';
    const beatText = this.qteTotalBeats > 1 ? `${this.qteBeatIndex + 1}/${this.qteTotalBeats}` : '';
    const frac = this.qteDuration > 0 ? this.qteTimer / this.qteDuration : 0;

    this.hud.updateQte(true, keyText, actionLabel, beatText, frac, sx, sy);
  }

  /** Real-time countdown & input resolution for The Ronin's slow-motion Iaido Clash QTE. */
  private updateRoninQte(realDt: number): void {
    if (!this.qteActive) {
      this.qteTimeScale = 1.0;
      return;
    }
    const boss = this.qteBoss;
    if (!boss || boss.hp <= 0) {
      this.cancelRoninQte();
      return;
    }

    this.qteTimeScale = RONIN_QTE_TIME_SCALE;

    // Intercept combat inputs cleanly during blade-lock so LMB mashing cannot skip or misfire.
    const wantParry = this.input.consumeParry();
    const wantDash = this.input.consumeDash();
    this.input.takeAttack();
    this.input.consumeLightAbility();
    this.input.consumeInteract();
    this.input.consumeHeal();
    this.bufferedAction = 'none';
    this.bufferTimer = 0;

    // Periodic crackling sparks between the crossed blades in slow motion.
    this.qteSparkAccum += realDt;
    if (this.qteSparkAccum >= 0.20) {
      this.qteSparkAccum -= 0.20;
      this.enemies.spawnRoninQteClashSparks(boss, this.playerPos.x, this.playerPos.y);
    }

    const hitRequired = this.qteBeatIndex === 0 ? wantParry : wantDash;
    if (hitRequired) {
      if (this.qteBeatIndex + 1 < this.qteTotalBeats) {
        // Phase 2 Beat 1 cleared -> snap sparks + clang into Beat 2!
        this.qteBeatIndex += 1;
        this.qteDuration = RONIN_QTE_P2_BEAT2_DURATION;
        this.qteTimer = this.qteDuration;
        this.enemies.spawnRoninQteClashSparks(boss, this.playerPos.x, this.playerPos.y);
        this.playParryClang();
        this.triggerScreenFlash(0.11);
        this.triggerShake(0.20, 0.14);
        this.syncRoninQteHud();
        return;
      }

      // QTE Success: electric-cyan burst, instant 1.6s Stagger, +1.0 Ember Lance charge, clean punish opening!
      this.qteTimeScale = 1.0;
      this.qteActive = false;
      this.qteBoss = null;
      this.hud.updateQte(false);

      this.emberCharges = Math.min(EMBER_LANCE_MAX_CHARGES, this.emberCharges + 1.0);
      this.stats.restoreStamina(PARRY_STAMINA_REFUND);
      this.weapon.triggerParrySuccessFlash();
      this.triggerScreenFlash(0.16);
      this.triggerHitstop(HITSTOP_PARRY);
      this.triggerShake(0.28, 0.22);
      this.playParryClang();
      this.enemies.resolveRoninQteSuccess(boss, this.playerPos.x, this.playerPos.y);
      this.hud.showToast('IAIDO CLASH BROKEN — STAGGER!');
      return;
    }

    this.qteTimer -= realDt;
    if (this.qteTimer <= 0) {
      // QTE Failure / Timeout: Ronin wins the lock, dealing ~22% HP non-instakill + launching player back.
      this.qteTimeScale = 1.0;
      this.qteActive = false;
      this.qteBoss = null;
      this.hud.updateQte(false);

      const dx = this.playerPos.x - boss.x;
      const dy = this.playerPos.y - boss.y;
      const d = Math.hypot(dx, dy);
      const nx = d > 0.001 ? dx / d : 0;
      const ny = d > 0.001 ? dy / d : 1;
      const failDmg = Math.max(1, Math.round(this.stats.maxHealth * RONIN_QTE_FAIL_HP_RATIO));
      this.stats.takeDamage(failDmg);
      this.applyPlayerPushback(nx * 46.0, ny * 46.0);
      this.applyPlayerKnockback(nx * 24.0, ny * 24.0);
      this.triggerCameraPunch(nx, ny, 0.34);
      this.triggerShake(0.30, 0.24);
      this.playParryClang();
      this.enemies.resolveRoninQteFailure(boss, this.playerPos.x, this.playerPos.y);
      return;
    }

    this.syncRoninQteHud();
  }

  /** Parry payoff: refund stamina, restore +1.0 Ember charge, cut cooldown, 95ms hitstop + flash + glint. */
  public onParrySuccess(): void {
    this.stats.restoreStamina(PARRY_STAMINA_REFUND);
    this.emberCharges = Math.min(EMBER_LANCE_MAX_CHARGES, this.emberCharges + EMBER_LANCE_PARRY_REFILL);
    this.parryCooldown = Math.min(this.parryCooldown, PARRY_SUCCESS_COOLDOWN);
    this.parryJustSucceeded = true;
    this.weapon.triggerParrySuccessFlash();
    this.triggerHitstop(HITSTOP_PARRY);
    this.triggerShake(0.24, 0.16);
    this.parryFlashTimer = PARRY_FLASH_DURATION;
    this.levelManager?.getPuzzleSystem()?.onPlayerParry(this.playerPos.x, this.playerPos.y);
    if (this.isTutorialLevel && this.tutorialOverlay.completeStep('parry')) {
      this.hud.showToast('Parry mastered!');
    }
  }

  /** Melee-only parry payoff: outward camera punch + subtle clash recoil (or heavy steel pushback) + clang. */
  public onMeleeParry(dirX: number, dirY: number, pushbackImpulse = 0): void {
    this.triggerCameraPunch(dirX, dirY, 0.28);
    if (pushbackImpulse > 0) {
      this.applyPlayerPushback(dirX * pushbackImpulse, dirY * pushbackImpulse);
    } else {
      this.applyPlayerKnockback(dirX * PARRY_RECOIL_NUDGE, dirY * PARRY_RECOIL_NUDGE);
    }
    this.playParryClang();
  }

  /** Zero-allocation world-space player blade tip lookup (for exact melee impact sparks). */
  public getPlayerBladeTipWorld(out: THREE.Vector3): THREE.Vector3 {
    return this.player3D.getBladeTipWorldPosition(out);
  }

  /** Ground elevation lookup at `(x, y)` (zero allocations). */
  public getGroundHeightAt(x: number, y: number): number {
    return this.getPlayerGroundY(x, y);
  }

  /** Melee hit payoff: 50ms normal / 75ms heavy-or-kill hitstop + strike-vector camera punch + Ember refill. */
  public onMeleeHit(
    dirX: number,
    dirY: number,
    isHeavyOrKill: boolean,
    grantEmberCharge = true,
  ): void {
    if (grantEmberCharge) {
      this.emberCharges = Math.min(
        EMBER_LANCE_MAX_CHARGES,
        this.emberCharges + EMBER_LANCE_MELEE_REFILL,
      );
    }
    this.triggerHitstop(isHeavyOrKill ? HITSTOP_HEAVY : HITSTOP_NORMAL);
    this.triggerCameraPunch(dirX, dirY, isHeavyOrKill ? 0.26 : 0.18);
    this.triggerShake(isHeavyOrKill ? 0.18 : 0.11, isHeavyOrKill ? 0.16 : 0.11);
  }

  /** Blinding white screen flash (draw counter, parry counter, transitions). */
  public triggerScreenFlash(duration = PARRY_FLASH_DURATION): void {
    this.parryFlashTimer = Math.max(this.parryFlashTimer, duration);
  }

  /** Synthesized metallic clash, exposed for boss counters. */
  public playClang(): void {
    this.playParryClang();
  }

  /** Nudge the camera in a world direction, clamped and decaying cleanly in ~0.10s. */
  public triggerCameraPunch(dirX: number, dirY: number, amount: number): void {
    if (!Number.isFinite(dirX) || !Number.isFinite(dirY) || !Number.isFinite(amount)) return;
    this.camPunchX += dirX * amount;
    this.camPunchZ += -dirY * amount;
    const mag = Math.hypot(this.camPunchX, this.camPunchZ);
    if (mag > CAM_PUNCH_MAX) {
      const scale = CAM_PUNCH_MAX / mag;
      this.camPunchX *= scale;
      this.camPunchZ *= scale;
    }
  }

  /**
   * Unlock and share a single Web Audio context across the adaptive soundtrack,
   * storm/thunder ambience, and combat SFX on the first pointer/key gesture.
   */
  private unlockGameAudio(): void {
    const ctx = this.soundtrack.unlock(this.audioContext ?? undefined);
    if (!ctx) return;
    this.audioContext = ctx;
    this.weatherAudio.unlock(ctx);
    if (!this.audioUnlocked && ctx.state === 'running') {
      this.audioUnlocked = true;
      window.removeEventListener('pointerdown', this.handleAudioUnlockGesture);
      window.removeEventListener('keydown', this.handleAudioUnlockGesture);
    }
  }

  /**
   * Subtle, weapon-distinct swing air-whoosh (Web Audio, zero external assets).
   * Tailors sweep pitch, duration, and weight across Moonlit Blade, Sentinel's Greatsword,
   * and Ash Twin-Sickles.
   */
  private playWeaponSwing(weaponId: PlayerWeaponId, swingDir: number): void {
    if (this.soundtrack.isMuted()) return;
    try {
      const ctx = this.audioContext ?? this.soundtrack.getAudioContext();
      if (!ctx || ctx.state !== 'running') return;

      if (!this.swingNoiseBuffer) {
        const frames = Math.max(1, Math.floor(ctx.sampleRate * 0.24));
        const buffer = ctx.createBuffer(1, frames, ctx.sampleRate);
        const data = buffer.getChannelData(0);
        let prev = 0;
        for (let i = 0; i < data.length; i++) {
          const white = Math.random() * 2 - 1;
          // Soft pink-ish tilt for silky air movement without harsh static hiss.
          prev = prev * 0.62 + white * 0.38;
          data[i] = prev * 1.45;
        }
        this.swingNoiseBuffer = buffer;
      }

      const now = ctx.currentTime;
      const noise = ctx.createBufferSource();
      noise.buffer = this.swingNoiseBuffer;

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, now);

      const dirPitch = swingDir >= 0 ? 1.04 : 0.96;

      if (weaponId === 'sentinel_greatsword') {
        // Heavy, deep resonant cleave through air.
        const dur = 0.20;
        filter.Q.setValueAtTime(1.85, now);
        filter.frequency.setValueAtTime(520 * dirPitch, now);
        filter.frequency.exponentialRampToValueAtTime(145, now + dur);
        gain.gain.linearRampToValueAtTime(0.135, now + 0.032);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

        // Faint low air-pressure thrum underneath the greatsword arc.
        const sub = ctx.createOscillator();
        sub.type = 'sine';
        sub.frequency.setValueAtTime(150 * dirPitch, now);
        sub.frequency.exponentialRampToValueAtTime(74, now + 0.16);
        const subGain = ctx.createGain();
        subGain.gain.setValueAtTime(0.0001, now);
        subGain.gain.linearRampToValueAtTime(0.042, now + 0.025);
        subGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.17);
        sub.connect(subGain);
        subGain.connect(ctx.destination);
        sub.start(now);
        sub.stop(now + 0.18);

        noise.connect(filter);
        filter.connect(gain);
        gain.connect(ctx.destination);
        noise.start(now);
        noise.stop(now + dur + 0.01);
      } else if (weaponId === 'ash_twin_sickles') {
        // Quick, whisper-sharp alternating sickle flick.
        const dur = 0.078;
        const alt = swingDir >= 0 ? 1.09 : 0.91;
        filter.Q.setValueAtTime(3.2, now);
        filter.frequency.setValueAtTime(2550 * alt, now);
        filter.frequency.exponentialRampToValueAtTime(1120 * alt, now + dur);
        gain.gain.linearRampToValueAtTime(0.078, now + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

        noise.connect(filter);
        filter.connect(gain);
        gain.connect(ctx.destination);
        noise.start(now);
        noise.stop(now + dur + 0.01);
      } else {
        // Moonlit Blade: balanced satin steel arc with a faint airy edge shimmer.
        const dur = 0.12;
        filter.Q.setValueAtTime(2.35, now);
        filter.frequency.setValueAtTime(1380 * dirPitch, now);
        filter.frequency.exponentialRampToValueAtTime(470, now + dur);
        gain.gain.linearRampToValueAtTime(0.095, now + 0.018);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

        const glint = ctx.createOscillator();
        glint.type = 'sine';
        glint.frequency.setValueAtTime(1960 * dirPitch, now);
        glint.frequency.exponentialRampToValueAtTime(1380, now + 0.055);
        const glintGain = ctx.createGain();
        glintGain.gain.setValueAtTime(0.0001, now);
        glintGain.gain.linearRampToValueAtTime(0.016, now + 0.01);
        glintGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.06);
        glint.connect(glintGain);
        glintGain.connect(ctx.destination);
        glint.start(now);
        glint.stop(now + 0.065);

        noise.connect(filter);
        filter.connect(gain);
        gain.connect(ctx.destination);
        noise.start(now);
        noise.stop(now + dur + 0.01);
      }
    } catch {
      // Audio is best-effort.
    }
  }

  /** Subtle crisp steel guard-raise tick when initiating a right-click parry. */
  private playParryGuard(): void {
    if (this.soundtrack.isMuted()) return;
    try {
      const ctx = this.audioContext ?? this.soundtrack.getAudioContext();
      if (!ctx || ctx.state !== 'running') return;

      const now = ctx.currentTime;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.044, now + 0.007);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.072);
      gain.connect(ctx.destination);

      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(1520, now);
      osc.frequency.exponentialRampToValueAtTime(1880, now + 0.055);
      osc.connect(gain);
      osc.start(now);
      osc.stop(now + 0.075);

      if (!this.clangNoiseBuffer) {
        const noiseFrames = Math.max(1, Math.floor(ctx.sampleRate * 0.04));
        const buffer = ctx.createBuffer(1, noiseFrames, ctx.sampleRate);
        const data = buffer.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
        this.clangNoiseBuffer = buffer;
      }
      const tick = ctx.createBufferSource();
      tick.buffer = this.clangNoiseBuffer;
      const high = ctx.createBiquadFilter();
      high.type = 'highpass';
      high.frequency.setValueAtTime(3800, now);
      const tickGain = ctx.createGain();
      tickGain.gain.setValueAtTime(0.045, now);
      tickGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.028);
      tick.connect(high);
      high.connect(tickGain);
      tickGain.connect(ctx.destination);
      tick.start(now);
      tick.stop(now + 0.032);
    } catch {
      // Audio is best-effort.
    }
  }

  /**
   * Synthesized crystalline steel deflect chime (Web Audio). Tastefully balanced so
   * successful parries read unmistakably by ear without overpowering the soundtrack.
   */
  private playParryClang(): void {
    if (this.soundtrack.isMuted()) return;
    try {
      if (!this.audioContext) {
        const Ctor =
          (window as { AudioContext?: typeof AudioContext }).AudioContext ??
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Ctor) return;
        this.audioContext = new Ctor();
      }
      const ctx = this.audioContext;
      if (ctx.state === 'suspended') void ctx.resume();

      const now = ctx.currentTime;
      const master = ctx.createGain();
      master.gain.setValueAtTime(0.21, now);
      master.gain.exponentialRampToValueAtTime(0.0001, now + 0.25);
      master.connect(ctx.destination);

      // Pure crystalline steel partials through a warm resonant bandpass.
      const band = ctx.createBiquadFilter();
      band.type = 'bandpass';
      band.frequency.setValueAtTime(2250, now);
      band.Q.setValueAtTime(5.5, now);
      band.connect(master);

      const partials = [1480, 2217, 2960];
      for (const freq of partials) {
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now);
        osc.detune.setValueAtTime((Math.random() - 0.5) * 20, now);
        osc.connect(band);
        osc.start(now);
        osc.stop(now + 0.26);
      }

      // Crisp metallic contact transient (cached once to avoid audio allocs).
      if (!this.clangNoiseBuffer) {
        const noiseFrames = Math.max(1, Math.floor(ctx.sampleRate * 0.04));
        const buffer = ctx.createBuffer(1, noiseFrames, ctx.sampleRate);
        const data = buffer.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
        this.clangNoiseBuffer = buffer;
      }
      const noise = ctx.createBufferSource();
      noise.buffer = this.clangNoiseBuffer;
      const high = ctx.createBiquadFilter();
      high.type = 'highpass';
      high.frequency.setValueAtTime(3400, now);
      const noiseGain = ctx.createGain();
      noiseGain.gain.setValueAtTime(0.36, now);
      noiseGain.gain.exponentialRampToValueAtTime(0.001, now + 0.042);
      noise.connect(high);
      high.connect(noiseGain);
      noiseGain.connect(master);
      noise.start(now);
      noise.stop(now + 0.05);
    } catch {
      // Audio is best-effort; a missing context never interrupts combat.
    }
  }

  /** Freeze the simulation briefly on a melee connect or parry (strictly clamped to [0, 0.14]s). */
  public triggerHitstop(duration = HITSTOP_NORMAL): void {
    if (!Number.isFinite(duration) || duration <= 0) return;
    const current = Number.isFinite(this.hitstopTimer) ? this.hitstopTimer : 0;
    this.hitstopTimer = Math.min(HITSTOP_MAX, Math.max(current, duration));
  }

  /** Nudge the camera for a short, decaying shake. */
  public triggerShake(intensity = 0.18, duration = SHAKE_DURATION): void {
    if (!Number.isFinite(intensity) || !Number.isFinite(duration)) return;
    this.shakeIntensity = Math.min(0.65, Math.max(this.shakeIntensity, Math.max(0, intensity)));
    this.shakeTimer = Math.min(0.6, Math.max(this.shakeTimer, Math.max(0, duration)));
  }

  /** Add a knockback velocity to the player (decays smoothly in the sim step). */
  public applyPlayerKnockback(vx: number, vy: number): void {
    if (!Number.isFinite(vx) || !Number.isFinite(vy)) return;
    this.knockbackX = THREE.MathUtils.clamp(vx, -80, 80);
    this.knockbackY = THREE.MathUtils.clamp(vy, -80, 80);
  }

  /** Apply a smooth non-damaging AOE pushback velocity (decays across ~6-7 units cleanly). */
  public applyPlayerPushback(vx: number, vy: number): void {
    if (!Number.isFinite(vx) || !Number.isFinite(vy)) return;
    this.pushbackX = THREE.MathUtils.clamp(vx, -80, 80);
    this.pushbackY = THREE.MathUtils.clamp(vy, -80, 80);
  }

  /** Reset transient combat state when (re)loading a level. */
  public resetCombatState(): void {
    this.cancelRoninQte();
    this.hitstopTimer = 0;
    this.shakeTimer = 0;
    this.shakeIntensity = 0;
    this.knockbackX = 0;
    this.knockbackY = 0;
    this.pushbackX = 0;
    this.pushbackY = 0;
    this.lungeVx = 0;
    this.lungeVy = 0;
    this.bufferedAction = 'none';
    this.bufferTimer = 0;
    this.stats.reset();
    this.weapon.resetState();
    this.hazardPool.clear();
    this.enemies.clearBossSummons();
    this.emberCharges = EMBER_LANCE_MAX_CHARGES;
    this.emberCooldown = 0;
    this.emberCastTimer = 0;
    this.parryCooldown = 0;
    this.parryActiveTimer = 0;
    this.parryGraceTimer = 0;
    this.parryFlashTimer = 0;
    this.parryJustSucceeded = false;
    this.camPunchX = 0;
    this.camPunchZ = 0;
    this.currentInteract = null;
    this.pendingRoninStart = false;
    this.pendingRoninPhase2 = false;
    this.roninInteract = false;
    if (this.dialogueBox.isOpen) {
      this.dialogueBox.close();
      this.dialogueOpen = false;
    }
    if (this.inventoryModal.isOpen) {
      this.inventoryModal.close();
      this.inventoryOpen = false;
    }
  }

  /**
   * Toggle the dev editor's free camera mode. While enabled, player movement,
   * wading damage, stamina drain and weapon swings are paused so WASD/arrows can
   * pan the camera instead.
   */
  public setEditorMode(enabled: boolean): void {
    this.editorMode = enabled;
    if (enabled) {
      // Clear any queued attack so enabling the editor never fires a stale swing.
      this.input.takeAttack();
    }
  }

  private setKeybind(action: KeybindAction, code: string): void {
    this.input.setKeybind(action, code);
    this.syncKeybindUi();
  }

  private resetKeybinds(): void {
    this.input.resetKeybinds();
    this.syncKeybindUi();
  }

  private syncKeybindUi(): void {
    const binds = this.input.getKeybinds();
    this.hud.setKeybinds(binds);
    this.dialogueBox.setContinueKeyLabel(formatKeyCode(binds.interact));
    this.tutorialOverlay.setKeybinds(binds);
    this.lastInteractCacheKey = '';
    this.lastInteractCachePrompt = null;
  }

  private getInteractKeyLabel(): string {
    return formatKeyCode(this.input.getKeybinds().interact);
  }

  private getDashKeyLabel(): string {
    return formatKeyCode(this.input.getKeybinds().dash);
  }

  /** Whether the camera sways/leans into A/D strafing (default: off). */
  public getCameraLeanEnabled(): boolean {
    return this.cameraLeanEnabled;
  }

  /** Toggle camera lean/sway live, persisting the choice to localStorage. */
  public setCameraLeanEnabled(enabled: boolean): void {
    this.cameraLeanEnabled = enabled;
    try {
      localStorage.setItem(CAMERA_LEAN_STORAGE_KEY, enabled ? 'true' : 'false');
    } catch {
      // Storage may be unavailable (e.g. private mode); the toggle still works.
    }
  }

  private loadCameraLeanEnabled(): boolean {
    try {
      return localStorage.getItem(CAMERA_LEAN_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  }

  /** The WebGL canvas the editor attaches its pointer handlers to. */
  public get canvas(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  /** Convert pointer client coordinates into world-space (x, y) on the Y = 0 plane. */
  public screenToWorld(clientX: number, clientY: number): { x: number; y: number } {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) {
      return { x: this.playerPos.x, y: this.playerPos.y };
    }
    const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = -(((clientY - rect.top) / rect.height) * 2 - 1);
    const pt = this.ndcToWorld(ndcX, ndcY);
    return { x: pt.x, y: pt.y };
  }

  /** Raycast a normalised-device point through the tilted camera onto the active ground elevation plane (reuses scratch). */
  private ndcToWorld(ndcX: number, ndcY: number): { x: number; y: number } {
    this.ndcVec.set(ndcX, ndcY);
    this.raycaster.setFromCamera(this.ndcVec, this.camera);
    this.groundPlane.constant = this.editorMode ? 0 : -this.camFocusY;
    if (this.raycaster.ray.intersectPlane(this.groundPlane, this.hitVec)) {
      this.worldPickScratch.x = this.hitVec.x;
      this.worldPickScratch.y = -this.hitVec.z;
    } else {
      this.worldPickScratch.x = this.playerPos.x;
      this.worldPickScratch.y = this.playerPos.y;
    }
    return this.worldPickScratch;
  }

  /** Character & 2x-fine combat VFX roots isolated into `charRT` by the post-process (reuses scratch). */
  private fillCharacterObjects(): THREE.Object3D[] {
    const out = this.characterObjectsScratch;
    out.length = 0;
    out.push(this.player3D.group, this.enemyLayer.object3D, this.hazardPool.object3D);
    if (this.levelManager) {
      const npcs = this.levelManager.getCharacterObjects();
      for (let i = 0; i < npcs.length; i++) {
        out.push(npcs[i]);
      }
    }
    return out;
  }

  public start(): void {
    this.clock.start();
    const tick = () => {
      this.rafId = requestAnimationFrame(tick);
      const rawDt = this.clock.getDelta();
      const dt = Number.isFinite(rawDt) && rawDt > 0 ? Math.min(rawDt, 0.05) : 1 / 60;
      const elapsed = this.clock.getElapsedTime();

      this.update(dt, elapsed);
      // Guarantee camera world matrices are up-to-date after follow/damping/zoom
      // before surface uniforms, reflections, grid-lock offsets, or scene RTs run.
      this.camera.updateMatrixWorld(true);
      syncV2SurfacePlayer(this.playerPos, this.camera, this.playerVisualY, elapsed);

      this.player3D.renderPortrait(
        this.renderer,
        elapsed,
        !this.startScreenActive &&
          !this.deathScreenActive &&
          !this.victoryScreenActive &&
          !this.inventoryOpen,
      );
      for (let i = 0; i < this.layers.length; i++) {
        this.layers[i].preRender?.(this.renderer);
      }

      this.renderPlayerReflection();
      if (!this.inDungeon) {
        this.syncGrassDirectionalShadow();
      }

      // Multi-tier Engine V2.2 render pipeline: skip outdoor grass, canopy, water, fog & weather
      // while inside an off-map Mini-Dungeon chamber so zero GPU work is wasted underground.
      const rp = this.postRenderParams;
      rp.groundObject = this.inDungeon ? null : this.groundObject;
      rp.waterObject = this.inDungeon ? null : this.waterObject;
      rp.grassScene = this.inDungeon ? null : this.grassScene;
      rp.canopyScene = this.inDungeon ? null : this.canopyScene;
      rp.atmoScene = this.inDungeon ? null : this.atmoScene;
      rp.weatherScene = this.inDungeon ? null : this.weatherScene;
      rp.characterObjects = this.fillCharacterObjects();
      rp.elapsed = elapsed;
      this.postProcess.render(rp);
    };
    tick();
  }

  private get aspect(): number {
    return this.container.clientWidth / this.container.clientHeight;
  }

  private applyViewport(): void {
    const aspect = this.aspect;
    this.camera.left = (-this.viewHeight * aspect) / 2;
    this.camera.right = (this.viewHeight * aspect) / 2;
    this.camera.top = this.viewHeight / 2;
    this.camera.bottom = -this.viewHeight / 2;
    this.camera.updateProjectionMatrix();
  }

  /** Resize the quarter-res reflection target to 0.25x the drawing buffer. */
  private resizePlayerReflection(): void {
    this.renderer.getDrawingBufferSize(this.reflectionSize);
    const width = Math.max(1, Math.floor(this.reflectionSize.x / 4));
    const height = Math.max(1, Math.floor(this.reflectionSize.y / 4));
    this.playerReflectionRT.setSize(width, height);
  }

  /**
   * Capture ONLY dynamic characters (Player3D + active enemies), mirrored across
   * the water plane (y = -0.05), into the quarter-res (0.25x) reflection target.
   * Never re-renders static world buildings/trees so reflection draw calls stay minimal.
   */
  private renderPlayerReflection(): void {
    if (this.inDungeon || !this.waterObject || !this.waterObject.visible) return;

    this.renderer.getDrawingBufferSize(this.reflectionSize);
    const targetW = Math.max(1, Math.floor(this.reflectionSize.x / 4));
    const targetH = Math.max(1, Math.floor(this.reflectionSize.y / 4));
    if (this.playerReflectionRT.width !== targetW || this.playerReflectionRT.height !== targetH) {
      this.playerReflectionRT.setSize(targetW, targetH);
    }

    const playerGroup = this.player3D.group;
    const enemyGroup = this.enemyLayer.object3D;

    // Reflect ONLY dynamic characters (Player3D + enemies); hide all world geometry,
    // ground, water, and static props while keeping scene lights active.
    const reflectables = this.reflReflectables;
    const hidden = this.reflHidden;
    reflectables.length = 0;
    hidden.length = 0;
    if (playerGroup.visible) reflectables.push(playerGroup);
    if (enemyGroup.visible) reflectables.push(enemyGroup);

    const sceneChildren = this.scene.children;
    for (let i = 0; i < sceneChildren.length; i++) {
      const child = sceneChildren[i];
      if (child === playerGroup || child === enemyGroup) continue;
      if ((child as THREE.Light).isLight) continue;
      if (child.visible) {
        child.visible = false;
        hidden.push(child);
      }
    }

    // The mirrored meshes flip winding order, so render them double-sided to
    // avoid hollow/inside-out culling on cloaks, rooflines and canopies.
    const mats = this.reflMaterials;
    const sides = this.reflSides;
    const stack = this.reflStack;
    mats.length = 0;
    sides.length = 0;
    stack.length = 0;
    for (let i = 0; i < reflectables.length; i++) {
      stack.push(reflectables[i]);
    }
    while (stack.length > 0) {
      const obj = stack.pop()!;
      if (!obj.visible) continue;
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh) {
        const material = mesh.material;
        if (Array.isArray(material)) {
          for (let m = 0; m < material.length; m++) {
            const mat = material[m];
            if (mat.side !== THREE.DoubleSide) {
              mats.push(mat);
              sides.push(mat.side);
              mat.side = THREE.DoubleSide;
            }
          }
        } else if (material.side !== THREE.DoubleSide) {
          mats.push(material);
          sides.push(material.side);
          material.side = THREE.DoubleSide;
        }
      }
      const ch = obj.children;
      for (let i = 0; i < ch.length; i++) {
        stack.push(ch[i]);
      }
    }

    const prevShadowEnabled = this.renderer.shadowMap.enabled;
    const prevTarget = this.renderer.getRenderTarget();
    const prevBackground = this.scene.background;
    this.renderer.getClearColor(this.reflPrevColor);
    const prevAlpha = this.renderer.getClearAlpha();

    // Mirror each reflectable across the active water plane (y = 0.0 on Level 1).
    const waterY = this.waterObject.position.y;
    const scaleY = this.reflScaleY;
    const posY = this.reflPosY;
    scaleY.length = reflectables.length;
    posY.length = reflectables.length;
    for (let i = 0; i < reflectables.length; i++) {
      const reflectable = reflectables[i];
      scaleY[i] = reflectable.scale.y;
      posY[i] = reflectable.position.y;
      reflectable.scale.y = -1;
      reflectable.position.y = waterY * 2 - posY[i];
    }

    this.renderer.shadowMap.enabled = false;
    this.scene.background = null;

    this.renderer.setRenderTarget(this.playerReflectionRT);
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.clear(true, true, true);
    this.renderer.render(this.scene, this.camera);

    this.renderer.setRenderTarget(prevTarget);
    this.renderer.setClearColor(this.reflPrevColor, prevAlpha);
    this.renderer.shadowMap.enabled = prevShadowEnabled;
    this.scene.background = prevBackground;

    for (let i = 0; i < reflectables.length; i++) {
      reflectables[i].scale.y = scaleY[i];
      reflectables[i].position.y = posY[i];
    }
    for (let i = 0; i < mats.length; i++) {
      mats[i].side = sides[i];
    }
    for (let i = 0; i < hidden.length; i++) {
      hidden[i].visible = true;
    }
    reflectables.length = 0;
    hidden.length = 0;
    mats.length = 0;
    sides.length = 0;

    // Hand the fresh reflection + full-res drawing-buffer size to the water
    // shader so the screen-space UV lookup lines up exactly.
    const mesh = this.waterObject as THREE.Mesh | null;
    const material = mesh?.material as THREE.ShaderMaterial | undefined;
    if (material?.uniforms) {
      material.uniforms.uPlayerReflectionTex.value = this.playerReflectionRT.texture;
      (material.uniforms.uScreenResolution.value as THREE.Vector2).set(
        this.reflectionSize.x,
        this.reflectionSize.y,
      );
    }
  }

  private update(dt: number, elapsed: number): void {
    const state = this.input.getState();
    const screenPaused = this.startScreenActive || this.deathScreenActive || this.victoryScreenActive;
    if (this.isTutorialLevel) {
      this.tutorialOverlay.setSuppressed(
        screenPaused || this.inventoryOpen || this.dialogueOpen || this.isTransitioning,
      );
    }

    // Camera zoom (scroll in / out), paused while a modal, transition, or screen is open.
    const wheel = this.input.takeWheelDelta();
    if (wheel !== 0 && !this.isTransitioning && !this.dialogueOpen && !this.inventoryOpen && !screenPaused) {
      this.viewHeight = THREE.MathUtils.clamp(this.viewHeight * Math.exp(wheel * 0.0015), 9.0, 19.5);
      this.applyViewport();
    }

    // Combat feedback timers decay on wall-clock time even while hitstop holds.
    if (!Number.isFinite(this.hitstopTimer) || this.hitstopTimer <= 0) {
      this.hitstopTimer = 0;
    } else {
      this.hitstopTimer = Math.min(HITSTOP_MAX, Math.max(0, this.hitstopTimer - dt));
    }
    this.shakeTimer = Number.isFinite(this.shakeTimer) ? Math.max(0, this.shakeTimer - dt) : 0;
    this.parryFlashTimer = Math.max(0, this.parryFlashTimer - dt);
    this.potionPulseTimer = Math.max(0, this.potionPulseTimer - dt);
    this.potionCooldown = Math.max(0, this.potionCooldown - dt);
    const punchDecay = Math.exp(-CAM_PUNCH_DECAY * dt);
    this.camPunchX *= punchDecay;
    this.camPunchZ *= punchDecay;
    if (Math.abs(this.camPunchX) < 0.0015 && Math.abs(this.camPunchZ) < 0.0015) {
      this.camPunchX = 0;
      this.camPunchZ = 0;
    }

    if (this.isTransitioning) {
      // Locked during smooth fade-to-black portal / menu level transitions.
      this.cancelRoninQte();
      this.drainGameplayInput();
      this.input.consumeHeal();
      this.input.consumeInventory();
      this.updateLevelTransition(dt);
    } else if (this.deathScreenActive || this.victoryScreenActive) {
      // Fully frozen: pause movement, AI, regen and menus while the overlay shows.
      this.cancelRoninQte();
      // When inspecting an Ending Preview from the drawer, Esc cleanly closes the preview.
      if (this.victoryPreviewActive && this.input.consumeCancel()) {
        this.closeEndingPreview();
      }
      this.drainGameplayInput();
      this.input.consumeHeal();
      this.input.consumeInventory();
    } else if (this.checkpointRespawnPhase !== 'none') {
      // Smooth 0.35s fade-to-black instant boss-door respawn at the kindled Ember Brazier.
      this.cancelRoninQte();
      this.drainGameplayInput();
      this.input.consumeHeal();
      this.input.consumeInventory();
      this.updateCheckpointRespawn(dt);
    } else if (this.dungeonFadePhase !== 'none') {
      // Smooth 0.30s fade-to-black archway teleport into/out of the off-map Mini-Dungeon.
      this.cancelRoninQte();
      this.drainGameplayInput();
      this.input.consumeHeal();
      this.input.consumeInventory();
      this.updateDungeonFade(dt);
    } else if (this.startScreenActive) {
      // Title screen: the world keeps breathing, but gameplay stays frozen.
      this.cancelRoninQte();
      if (this.inventoryOpen) {
        this.updateInventory();
      } else {
        this.drainGameplayInput();
        this.input.consumeHeal();
        this.input.consumeInventory();
      }
    } else if (this.input.consumeInventory()) {
      // I / Tab toggles the inventory & quest screen.
      this.cancelRoninQte();
      this.toggleInventory();
    } else if (this.dialogueOpen) {
      this.cancelRoninQte();
      this.updateDialogue();
    } else if (this.inventoryOpen) {
      this.cancelRoninQte();
      this.updateInventory();
    } else if (this.input.consumeCancel()) {
      // Esc opens the gear/quest/settings screen when no dialogue is active.
      this.cancelRoninQte();
      this.toggleInventory();
    } else if (this.editorMode) {
      this.cancelRoninQte();
      this.input.takeAttack();
      this.input.consumeHeal();
      this.panEditorCamera(dt, state);
    } else if (this.hitstopTimer > 0) {
      // Hit-stop: pause entity movement, attack progression, and enemy AI dt so the blade
      // visibly bites into the target, while keeping input buffering, camera shake/punch,
      // and radial impact sparks ticking smoothly.
      this.pollCombatInputBuffer(dt);
      this.enemies.updateEffectsOnly(dt);
      this.updateFollowCamera(dt, state.moveX, false);
    } else {
      try {
        if (this.qteActive) {
          this.updateRoninQte(dt);
        }
        const simDt = dt * this.qteTimeScale;
        this.updateGameplay(simDt, state);
        if (this.qteActive) {
          // Keep QTE prompt tightly glued above the crossed blades after camera settle.
          this.syncRoninQteHud();
        }
      } catch (err) {
        // Failsafe: never allow an unexpected gameplay exception to abort layers.update() or render().
        console.error('[Engine] Recovered from gameplay tick error:', err);
        this.cancelRoninQte();
        this.hitstopTimer = 0;
        this.knockbackX = 0;
        this.knockbackY = 0;
        this.pushbackX = 0;
        this.pushbackY = 0;
        this.lungeVx = 0;
        this.lungeVy = 0;
      }
    }

    const ctx = this.frameCtx;
    ctx.dt = dt * this.qteTimeScale;
    ctx.elapsed = elapsed;
    ctx.playerPos.x = this.playerPos.x;
    ctx.playerPos.y = this.playerPos.y;
    ctx.input = state;
    ctx.corruption = this.progression.corruption / 100;
    ctx.virtue = this.progression.virtue / 100;

    if (!this.inDungeon) {
      this.syncGrassActors(state);
    }

    for (let i = 0; i < this.layers.length; i++) {
      this.layers[i].update(ctx);
    }

    // Sync outdoor lightning flashes -> AsciiPostProcess, delayed speed-of-sound thunder,
    // storm ambience (muffled underground), and adaptive procedural soundtrack (zero allocs).
    const weather = this.levelManager?.getWeatherLayer() ?? null;
    this.postProcess.setLightningFlash(!this.inDungeon && weather ? weather.getLightningFlash() : 0);
    if (weather) {
      const thunderDist = weather.consumePendingThunder();
      if (thunderDist >= 0) {
        this.weatherAudio.triggerThunder(thunderDist);
      }
    }
    const audioPaused = this.inventoryOpen || this.dialogueOpen;
    const ws = this.weatherAudioStateScratch;
    ws.rainIntensity = weather ? weather.getRainIntensity() : 0;
    ws.windIntensity = weather ? weather.getWindIntensity() : 0;
    ws.inDungeon = this.inDungeon;
    ws.isPaused = audioPaused;
    this.weatherAudio.update(dt, ws);

    const bossForAudio = this.enemies.getBoss();
    const ss = this.soundtrackStateScratch;
    ss.levelId = this.activeTheme.id;
    ss.inDungeon = this.inDungeon;
    ss.bossAggroed = !this.inDungeon && this.enemies.isBossAggroed();
    ss.bossPhaseIndex = bossForAudio?.bossController?.currentPhaseIndex ?? 0;
    ss.isTitleScreen = this.startScreenActive;
    ss.isVictoryScreen = this.victoryScreenActive;
    ss.victoryEndingId = this.lastVictoryEndingId;
    ss.isPaused = audioPaused;
    this.soundtrack.update(dt, ss);

    // Flask use adds a brief emerald-gold bloom pulse.
    const potionPulse = this.potionPulseTimer > 0 ? this.potionPulseTimer / POTION_PULSE_DURATION : 0;
    this.postProcess.setBurstGlow(potionPulse);

    const parryFlash =
      this.parryFlashTimer > 0 ? this.parryFlashTimer / PARRY_FLASH_DURATION : 0;
    this.postProcess.setParryFlash(parryFlash);
  }

  /** Modal dialogue: freeze the world and route E / Space / click to advance. */
  private updateDialogue(): void {
    const advance =
      this.input.takeAttack() ||
      this.input.consumeInteract() ||
      this.input.consumeDash();
    const cancel = this.input.consumeCancel();

    if (advance) {
      this.dialogueBox.advance();
    } else if (cancel) {
      this.dialogueBox.close();
    }

    // Drain ability & torch inputs so a stray Q/T never fires on close.
    this.input.consumeLightAbility();
    this.input.consumeTorch();

    if (!this.dialogueBox.isOpen) {
      this.dialogueOpen = false;
      this.drainGameplayInput();
      if (this.pendingRoninStart) {
        this.pendingRoninStart = false;
        this.startRoninFight();
      } else if (this.pendingRoninPhase2) {
        this.pendingRoninPhase2 = false;
        this.enemies.completeRoninPhase2Dialogue();
      }
    }
  }

  private drainGameplayInput(): void {
    this.input.takeAttack();
    this.input.consumeDash();
    this.input.consumeInteract();
    this.input.consumeLightAbility();
    this.input.consumeTorch();
    this.input.consumeParry();
    this.input.consumeCancel();
    this.bufferedAction = 'none';
    this.bufferTimer = 0;
  }

  /**
   * 140ms single-slot combat input buffer (zero allocations). Polled on every active
   * gameplay frame including hit-stop so attacks, dashes, and parries pressed during
   * active or recovery frames fire on the exact first frame the cancel window opens.
   */
  private pollCombatInputBuffer(dt: number): void {
    if (this.bufferTimer > 0) {
      this.bufferTimer = Math.max(0, this.bufferTimer - dt);
      if (this.bufferTimer <= 0) {
        this.bufferedAction = 'none';
      }
    }

    const wantAttack = this.input.takeAttack();
    const wantDash = this.input.consumeDash();
    const wantParry = this.input.consumeParry();

    if (wantParry) {
      this.bufferedAction = 'parry';
      this.bufferTimer = INPUT_BUFFER_DURATION;
    } else if (wantDash) {
      this.bufferedAction = 'dash';
      this.bufferTimer = INPUT_BUFFER_DURATION;
    } else if (wantAttack) {
      this.bufferedAction = 'slash';
      this.bufferTimer = INPUT_BUFFER_DURATION;
    }
  }

  /** Attempt to execute the buffered combat action if its cancel/recovery window is open. */
  private tryConsumeBufferedAction(state: InputState, aimX: number, aimY: number): void {
    const action = this.bufferedAction;
    if (action === 'none') return;

    if (action === 'parry') {
      if (
        !this.stats.isDashing &&
        this.weapon.canCancelAttack &&
        this.parryCooldown <= 0 &&
        this.stats.stamina >= PARRY_STAMINA_COST
      ) {
        if (this.weapon.isSwinging) {
          this.weapon.cancelSwing();
          this.lungeVx = 0;
          this.lungeVy = 0;
        }
        if (this.tryParry()) {
          this.bufferedAction = 'none';
          this.bufferTimer = 0;
        }
      }
      return;
    }

    if (action === 'dash') {
      const canCancelParry =
        this.parryActiveTimer <= 0 ||
        this.parryJustSucceeded ||
        this.parryActiveTimer <= PARRY_WINDOW * 0.45;
      if (!this.stats.isDashing && this.weapon.canCancelAttack && canCancelParry && this.stats.dashReady) {
        if (this.weapon.isSwinging) {
          this.weapon.cancelSwing();
          this.lungeVx = 0;
          this.lungeVy = 0;
        }
        if (this.parryActiveTimer > 0) {
          this.parryActiveTimer = 0;
          this.parryJustSucceeded = false;
          this.weapon.cancelParry();
        }
        if (this.tryStartDash(state, aimX, aimY)) {
          this.bufferedAction = 'none';
          this.bufferTimer = 0;
        }
      }
      return;
    }

    // action === 'slash'
    const canSlashOutOfParry = this.parryActiveTimer <= 0 || this.parryJustSucceeded;
    if (!this.stats.isDashing && !this.weapon.isSwinging && canSlashOutOfParry) {
      if (this.parryActiveTimer > 0) {
        this.parryActiveTimer = 0;
        this.parryJustSucceeded = false;
        this.weapon.cancelParry();
      }
      if (this.weapon.swing()) {
        this.playWeaponSwing(this.equippedWeaponId, this.weapon.swingDir);
        this.bufferedAction = 'none';
        this.bufferTimer = 0;
      }
    }
  }

  /** Open/close the gear & quest screen (pauses the world like dialogue). */
  private toggleInventory(): void {
    if (this.dialogueOpen) return;
    this.inventoryOpen = !this.inventoryOpen;
    if (this.inventoryOpen) {
      this.inventoryModal.open();
    } else {
      this.inventoryModal.close();
    }
    this.drainGameplayInput();
  }

  /** Pause the world while the inventory is open; Esc closes it. */
  private updateInventory(): void {
    if (this.input.consumeCancel()) {
      this.inventoryOpen = false;
      this.inventoryModal.close();
      this.drainGameplayInput();
      return;
    }
    // Drain stray gameplay input so a queued swing / dash never fires on close.
    this.input.takeAttack();
    this.input.consumeDash();
    this.input.consumeInteract();
    this.input.consumeLightAbility();
    this.input.consumeTorch();
    this.input.consumeParry();
  }

  private updateGameplay(dt: number, state: InputState): void {
    this.runElapsedSeconds += dt;

    // Feed corruption to the stats for Blight Dash + move-speed bonuses.
    this.stats.corruption = this.progression.corruption;

    // Wire equipped armor + main-hand weapon + run boons into stats & enemy combat strictly on change.
    const combat = this.inventory.getCombatStats();
    const wId = this.equippedWeaponId;
    const aId = this.inventory.equippedArmorId;
    const boonCount = this.claimedBoons.size;
    if (
      wId !== this.lastSyncedWeaponId ||
      aId !== this.lastSyncedArmorId ||
      boonCount !== this.lastSyncedBoonCount
    ) {
      this.lastSyncedWeaponId = wId;
      this.lastSyncedArmorId = aId;
      this.lastSyncedBoonCount = boonCount;
      this.stats.applyEquipment(combat.bonusMaxHp, combat.bonusMaxStamina, combat.damageReduction);
      this.applyEquippedWeaponState();
    }

    // During a boss's pre-fight standoff dialogue, E or Space advances the dialogue line cleanly.
    if (this.enemies.isBossInStandoffDialogue()) {
      const advanceStandoff = this.input.consumeInteract() || this.input.consumeDash();
      if (advanceStandoff) {
        this.enemies.advanceBossStandoffDialogue();
      }
    }

    // Poll slash / dash / parry into the 140ms single-slot combat input buffer.
    this.pollCombatInputBuffer(dt);

    // Handheld Torch toggle (T).
    if (this.input.consumeTorch()) {
      this.toggleTorch();
    }

    // Ember Lance ranged ability (Q).
    if (this.input.consumeLightAbility()) {
      this.tryFireEmberLance();
    }

    // Interact (E).
    if (this.input.consumeInteract()) {
      this.tryInteract();
    }

    // Health Flask (R).
    if (this.input.consumeHeal()) {
      this.consumePotion();
    }

    this.emberCooldown = Math.max(0, this.emberCooldown - dt);
    this.emberCastTimer = Math.max(0, this.emberCastTimer - dt);
    this.parryCooldown = Math.max(0, this.parryCooldown - dt);

    const moving = Math.hypot(state.moveX, state.moveY) > 0.05;
    const wading =
      !this.inDungeon && this.terrain
        ? this.terrain.isInRiver(this.playerPos.x, this.playerPos.y)
        : false;
    // Blight Dash skims the river: no slowdown and no cold-water damage.
    const blightSkim = this.stats.isDashing && this.stats.isBlightDash;
    const effWading = wading && !blightSkim;

    const canSprint = this.stats.update(dt, state.sprint, moving, effWading);
    this.stats.updateDash(dt);

    // Aim vector (world space) for dash direction + sword aim + attack lunge.
    const aim = this.computeAim(state);
    let aimX = aim.x;
    let aimY = aim.y;

    // Resolve buffered slash / dash / parry on the exact first frame a cancel or recovery window opens.
    this.tryConsumeBufferedAction(state, aimX, aimY);

    // Trigger crisp forward micro-lunge along aim direction when the active sweep begins.
    if (this.weapon.consumeActiveLunge() && !this.stats.isDashing) {
      const aimLen = Math.hypot(aimX, aimY);
      const ldx = aimLen > 0.001 ? aimX / aimLen : Math.sin(this.weapon.aimAngle);
      const ldy = aimLen > 0.001 ? aimY / aimLen : Math.cos(this.weapon.aimAngle);
      const lungeMult = (this.weapon.isHeavyFinisher ? 1.22 : 1.0) * this.weapon.spec.lungeMult;
      this.lungeVx = ldx * ATTACK_LUNGE_IMPULSE * lungeMult;
      this.lungeVy = ldy * ATTACK_LUNGE_IMPULSE * lungeMult;
    }

    const sprinting = state.sprint && canSprint && !this.stats.isDashing;

    if (this.isTutorialLevel) {
      if (moving) this.tutorialWalkTime += dt;
      if (moving && sprinting) this.tutorialSprintTime += dt;
      if (
        this.tutorialWalkTime >= 0.4 &&
        this.tutorialSprintTime >= 0.25 &&
        this.tutorialOverlay.completeStep('move_sprint')
      ) {
        this.hud.showToast('Movement & Sprint mastered!');
      }
    }

    const prevPlayerX = Number.isFinite(this.playerPos.x) ? this.playerPos.x : this.spawnPoint.x;
    const prevPlayerY = Number.isFinite(this.playerPos.y) ? this.playerPos.y : this.spawnPoint.y;

    // Movement: dash overrides normal movement for its short duration.
    if (this.stats.isDashing) {
      this.playerPos.x += this.dashDirX * this.stats.dashSpeed * dt;
      this.playerPos.y += this.dashDirY * this.stats.dashSpeed * dt;
      this.lungeVx = 0;
      this.lungeVy = 0;
    } else {
      const speed =
        (sprinting ? 10 : 5.5) *
        (1 + this.stats.moveSpeedBonus) *
        combat.speedMultiplier *
        (effWading ? 0.45 : 1) *
        (this.stats.isBlightSlowed ? 0.7 : 1) *
        (this.weapon.isSwinging ? 0.52 : 1);
      this.playerPos.x += (state.moveX * speed + this.knockbackX + this.pushbackX + this.lungeVx) * dt;
      this.playerPos.y += (state.moveY * speed + this.knockbackY + this.pushbackY + this.lungeVy) * dt;
    }

    if (!Number.isFinite(this.playerPos.x) || !Number.isFinite(this.playerPos.y)) {
      this.playerPos.set(prevPlayerX, prevPlayerY);
      this.knockbackX = 0;
      this.knockbackY = 0;
      this.pushbackX = 0;
      this.pushbackY = 0;
      this.lungeVx = 0;
      this.lungeVy = 0;
    }

    // High-friction decay on knockback, smooth wind pushback, and melee micro-lunge impulses.
    const knockDecay = Math.exp(-14 * dt);
    this.knockbackX *= knockDecay;
    this.knockbackY *= knockDecay;
    if (Math.abs(this.knockbackX) < 0.01 && Math.abs(this.knockbackY) < 0.01) {
      this.knockbackX = 0;
      this.knockbackY = 0;
    }

    const pushDecay = Math.exp(-6.5 * dt);
    this.pushbackX *= pushDecay;
    this.pushbackY *= pushDecay;
    if (Math.abs(this.pushbackX) < 0.01 && Math.abs(this.pushbackY) < 0.01) {
      this.pushbackX = 0;
      this.pushbackY = 0;
    }

    const lungeDecay = Math.exp(-ATTACK_LUNGE_DECAY * dt);
    this.lungeVx *= lungeDecay;
    this.lungeVy *= lungeDecay;
    if (Math.abs(this.lungeVx) < 0.01 && Math.abs(this.lungeVy) < 0.01) {
      this.lungeVx = 0;
      this.lungeVy = 0;
    }

    if (this.enforceCliffSlopeCollision && !this.inDungeon && this.terrain) {
      this.resolveSteepCliffMovement(prevPlayerX, prevPlayerY);
    }

    this.collision.resolve(this.playerPos, PLAYER_RADIUS);

    if (this.inDungeon) {
      const layout = this.levelManager?.getDungeonLayout();
      const minX = layout ? layout.minX : DUNGEON_CHAMBER.centerX - DUNGEON_CHAMBER.width * 0.5 + 0.85;
      const maxX = layout ? layout.maxX : DUNGEON_CHAMBER.centerX + DUNGEON_CHAMBER.width * 0.5 - 0.85;
      const minZ = layout ? layout.minZ : DUNGEON_CHAMBER.centerZ - DUNGEON_CHAMBER.length * 0.5 + 0.95;
      const maxZ = layout ? layout.maxZ : DUNGEON_CHAMBER.centerZ + DUNGEON_CHAMBER.length * 0.5 - 0.95;
      this.playerPos.x = THREE.MathUtils.clamp(this.playerPos.x, minX, maxX);
      this.playerPos.y = THREE.MathUtils.clamp(this.playerPos.y, minZ, maxZ);
    } else {
      const valleyBounds = this.levelManager?.getValleyBounds();
      if (valleyBounds) {
        this.playerPos.x = THREE.MathUtils.clamp(
          this.playerPos.x,
          -valleyBounds.halfWidth,
          valleyBounds.halfWidth,
        );
        this.playerPos.y = THREE.MathUtils.clamp(
          this.playerPos.y,
          -valleyBounds.halfLength,
          valleyBounds.halfLength,
        );
      } else {
        const worldRadius = this.activeTheme.id === 'act3_wheatfield' ? 50 : WORLD_BOUNDS;
        const distFromCenter = this.playerPos.length();
        if (distFromCenter > worldRadius) {
          this.playerPos.multiplyScalar(worldRadius / distFromCenter);
        }
      }
    }

    // Smooth vertical foot elevation so stepping across small bumps, lips, dips, or gaps glides cleanly.
    const rawGroundY = this.getPlayerGroundY();
    if (this.terrain?.hasElevation && !this.inDungeon) {
      const yDamp = 1 - Math.exp(-20 * dt);
      this.playerVisualY += (rawGroundY - this.playerVisualY) * yDamp;
    } else {
      this.playerVisualY = rawGroundY;
    }

    this.updateFollowCamera(dt, state.moveX, true);

    // Recompute aim against the settled camera for the sword + facing.
    const settled = this.computeAim(state);
    aimX = settled.x;
    aimY = settled.y;
    this.aimX = aimX;
    this.aimY = aimY;

    const playerGroundY = this.playerVisualY;
    const emberCastProgress =
      this.emberCastTimer > 0 ? 1 - this.emberCastTimer / EMBER_LANCE_CAST_DURATION : 0;
    this.weapon.update(dt, aimX, aimY, this.playerPos.x, this.playerPos.y);
    this.player3D.setParrying(this.parryActiveTimer > 0 || this.qteActive);
    this.player3D.update(
      dt,
      state.moveX,
      state.moveY,
      sprinting,
      effWading,
      aimX,
      aimY,
      this.playerPos.x,
      this.playerPos.y,
      this.stats.isDashing,
      this.weapon.isSwinging,
      playerGroundY,
      this.weapon.swingProgress,
      this.weapon.parryProgress,
      this.stats.dashProgress,
      this.stats.staggerProgress,
      this.stats.dodgeIFrameRatio,
      this.weapon.swingDir,
      emberCastProgress,
      this.weapon.comboIndex,
      this.weapon.isChainedSwing,
    );

    this.levelManager?.getPuzzleSystem()?.setPlayerState(
      this.playerPos.x,
      this.playerPos.y,
      this.torchActive,
    );

    if (!this.inDungeon) {
      const tlPos = this.player3D.torchLight.position;
      this.levelManager?.setTorchLight(
        tlPos.x,
        tlPos.y,
        tlPos.z,
        this.player3D.torchLightStrength,
      );
    }

    // Enemy AI, sword/enemy hits, projectiles, and zero-allocation bullet-hell HazardPool.
    this.enemies.update(dt);
    const hp = this.hazardPlayerScratch;
    hp.x = this.playerPos.x;
    hp.z = this.playerPos.y;
    hp.aimX = aimX;
    hp.aimZ = aimY;
    hp.radius = PLAYER_RADIUS;
    hp.isDashing = this.stats.isDodgeInvulnerable;
    hp.isParryActive = this.isParryActive(true);
    this.hazardPool.update(dt, hp, this.enemies, this.terrain, this.collision);
    // Compact any enemies/bosses killed by deflected projectiles immediately on the same frame.
    this.enemies.compactDeadEnemies();

    const prevParryTimer = this.parryActiveTimer;
    this.parryActiveTimer = Math.max(0, this.parryActiveTimer - dt);
    if (prevParryTimer > 0 && this.parryActiveTimer <= 0) {
      // Open +30ms zenith reactive grace right as the core parry window closes.
      this.parryGraceTimer = PARRY_ZENITH_GRACE;
      this.parryJustSucceeded = false;
    } else if (this.parryGraceTimer > 0) {
      this.parryGraceTimer = Math.max(0, this.parryGraceTimer - dt);
    }

    // Track live boss position for defeat feedback, then detect boss defeat & Sun Seal Portal transition.
    const liveBoss = this.enemies.getBoss();
    if (liveBoss) {
      this.lastBossX = liveBoss.x;
      this.lastBossY = liveBoss.y;
    }

    if (
      this.levelHadBoss &&
      !this.bossDefeatHandled &&
      !this.bossDefeated &&
      !this.enemies.hasAliveGroup('boss')
    ) {
      this.bossDefeatHandled = true;
      this.bossDefeated = true;
      this.soundtrack.triggerBossDefeatCadence();
      // Immediately clear every projectile, shockwave ring, bramble, clone, banner, and arena ring post-victory.
      this.hazardPool.clear();
      this.enemies.clearBossSummons();
      this.hud.hideBossDialogue();
      this.triggerHitstop(0.11);
      this.enemies.spawnShockwave(this.lastBossX, this.lastBossY, 1.0, 0.93, 0.65);

      const nextDef = getNextLevelDefinition(this.activeTheme.id);
      if (nextDef) {
        this.levelManager?.activatePortal();
        if (this.activeTheme.id === 'act3_wheatfield') {
          this.hud.showToast('The Ronin lowers his blade — the Sun Seal awakens.');
        } else {
          this.hud.showToast(`${this.lastBossName} falls — step into the Sun Seal to ascend.`);
        }
      } else {
        // Level 5 finale (The Pale Sovereign): display End-of-Run / Sun Restored overlay after finisher beat.
        this.triggerScreenFlash(0.18);
        this.victoryDelayTimer = 0.95;
        this.hud.showToast(`${this.lastBossName} falls — high noon breaks over the valley.`);
      }
      this.hud.flashInventoryButton();
    }

    if (this.victoryDelayTimer > 0) {
      this.victoryDelayTimer = Math.max(0, this.victoryDelayTimer - dt);
      if (this.victoryDelayTimer <= 0 && !this.victoryScreenActive) {
        this.portalTransitionPending = true;
        this.showVictoryScreen();
        return;
      }
    }

    // Tutorial Level (`act0_tutorial`): check combat step milestones & awaken Sun Seal Portal once ready.
    if (this.isTutorialLevel) {
      const huskAlive = this.enemies.hasAliveGroup('tutorial_melee');
      const casterAlive = this.enemies.hasAliveGroup('tutorial_ranged');
      if (!huskAlive && this.tutorialOverlay.completeStep('attack')) {
        this.hud.showToast('Hollow Husk defeated!');
      }
      if (!casterAlive && this.tutorialOverlay.completeStep('parry')) {
        this.hud.showToast('Ash Caster defeated!');
      }
      if (
        !this.tutorialPortalActivated &&
        (this.tutorialOverlay.areCoreStepsComplete() || (!huskAlive && !casterAlive))
      ) {
        this.tutorialPortalActivated = true;
        this.levelManager?.activatePortal();
        const portal = this.levelManager?.getPortalPos();
        if (portal) {
          this.enemies.spawnShockwave(portal.x, portal.z, 1.0, 0.93, 0.65);
        }
        this.playPotionChime();
        this.hud.showToast('The Sun Seal awakens — step into the north portal to enter Act I.');
      }
    }

    // Step into the awakened Sun Seal Portal to transition Tutorial -> 1 -> 2 -> 3 -> 4 -> 5 -> Victory banner.
    if (
      (this.bossDefeated || this.tutorialPortalActivated) &&
      !this.portalTransitionPending &&
      this.levelManager?.isPlayerInPortal(this.playerPos.x, this.playerPos.y)
    ) {
      const nextDef = getNextLevelDefinition(this.activeTheme.id);
      if (nextDef) {
        if (this.isTutorialLevel) {
          this.tutorialOverlay.completeStep('ascend');
          this.resetRunBoons();
        }
        this.transitionToLevel(nextDef.id);
        return;
      }
      this.portalTransitionPending = true;
      this.triggerScreenFlash(0.18);
      this.showVictoryScreen();
      return;
    }

    // Auto-dismiss Lore Echo / Pedestal / Roadside Shrine caption after 6.5s or walking > 4.5u away.
    if (this.loreEchoActive) {
      this.loreEchoTimer -= dt;
      const distFromLore = Math.hypot(
        this.playerPos.x - this.loreEchoAnchorX,
        this.playerPos.y - this.loreEchoAnchorZ,
      );
      if (
        this.loreEchoTimer <= 0 ||
        distFromLore > LORE_ECHO_MAX_DIST ||
        (this.loreEchoRequiresDungeon && !this.inDungeon)
      ) {
        this.dismissLoreEcho();
      }
    }

    // Pre-boss Ember Brazier checkpoint: auto-kindle cleanly on approach (<= 4.0 units).
    if (!this.inDungeon) {
      const brazierPos = this.levelManager?.getCheckpointBrazierPos();
      if (brazierPos && !this.levelManager?.isCheckpointBrazierLit()) {
        const dBrazier = Math.hypot(this.playerPos.x - brazierPos.x, this.playerPos.y - brazierPos.z);
        if (dBrazier <= 4.0) {
          this.kindleEmberBrazier(brazierPos.x, brazierPos.z);
        }
      }
    }

    // Register death once: track boss deaths & respawn instantly at kindled Ember Brazier (or Death Screen if unlit).
    if (this.stats.isDead) {
      this.handlePlayerDeath();
      return;
    }

    this.updateInteractPrompt();
    const boss = liveBoss;
    const bossCtrl = boss?.bossController;
    const bossIsRonin = boss?.assetId === 'the_ronin';
    let bossInRange = false;
    if (boss) {
      if (bossCtrl) {
        const distToArena = Math.hypot(
          this.playerPos.x - bossCtrl.arenaCenterX,
          this.playerPos.y - bossCtrl.arenaCenterZ,
        );
        bossInRange =
          distToArena <= bossCtrl.arenaRadiusVal + 1.5 ||
          (bossCtrl.currentState !== 'idle' && distToArena <= bossCtrl.arenaRadiusVal + 8.0);
      } else {
        bossInRange =
          Math.hypot(boss.x - this.playerPos.x, boss.y - this.playerPos.y) < BOSS_AGGRO_RANGE;
      }
    }
    const bossVisible = bossIsRonin ? bossInRange && boss.roninPhase !== 0 : bossInRange;
    const bossName = bossCtrl
      ? bossCtrl.def.barTitle
      : bossIsRonin
        ? 'THE RONIN'
        : (boss?.displayName ?? this.levelManager?.getActiveDefinition()?.boss.barTitle ?? 'GUARDIAN');

    let bossSubtitle = '';
    if (bossCtrl) {
      const phaseIdx = bossCtrl.currentPhaseIndex;
      if (this.cachedBossSubKey !== bossCtrl.def.id || this.cachedBossSubPhase !== phaseIdx) {
        this.cachedBossSubKey = bossCtrl.def.id;
        this.cachedBossSubPhase = phaseIdx;
        const pName = bossCtrl.currentPhase.phaseName;
        this.cachedBossSubtitle = pName ? `— ${pName}` : '';
      }
      bossSubtitle = this.cachedBossSubtitle;
    } else if (bossIsRonin) {
      bossSubtitle = boss.roninPhase === 2 ? '— Stance of Stillness' : '— Wandering Blade';
    } else {
      bossSubtitle =
        boss?.displaySubtitle ?? this.levelManager?.getActiveDefinition()?.boss.barSubtitle ?? '';
    }

    const hs = this.hudStateScratch;
    hs.health = this.stats.health;
    hs.maxHealth = this.stats.maxHealth;
    hs.stamina = this.stats.stamina;
    hs.maxStamina = this.stats.maxStamina;
    hs.corruption = this.progression.corruption / 100;
    hs.virtue = this.progression.virtue / 100;
    hs.dashUnlocked = this.stats.isBlightDash;
    hs.dashReady = this.stats.dashReady;
    hs.dashCharges = this.stats.dashCharges;
    hs.dashMaxCharges = this.stats.maxDashCharges;
    hs.dashCooldownFraction = this.stats.dashCooldownFraction;
    hs.dashCooldownSeconds = this.stats.dashCooldownRemaining;
    hs.emberCharges = this.emberCharges;
    hs.emberMaxCharges = EMBER_LANCE_MAX_CHARGES;
    hs.emberReady = this.emberCharges >= 1.0 && this.emberCooldown <= 0;
    hs.emberCooldownFraction =
      this.emberCooldown > 0 ? this.emberCooldown / EMBER_LANCE_COOLDOWN : 0;
    hs.emberCooldownSeconds = this.emberCooldown;
    hs.weaponId = this.equippedWeaponId;
    hs.torchActive = this.torchActive;
    hs.parryReady = this.parryCooldown <= 0 && this.stats.stamina >= PARRY_STAMINA_COST;
    hs.parryCooldownFraction = this.parryCooldown > 0 ? this.parryCooldown / PARRY_COOLDOWN : 0;
    hs.parryCooldownSeconds = this.parryCooldown;
    hs.flaskCharges = this.stats.potions;
    hs.flaskMax = this.stats.maxPotions;
    hs.bossVisible = bossVisible;
    hs.bossName = bossName;
    hs.bossSubtitle = bossSubtitle;
    hs.bossHpFraction = boss ? boss.hp / boss.maxHp : 0;
    hs.bossPostureFraction = bossCtrl
      ? bossCtrl.isStaggered
        ? bossCtrl.staggerRatio
        : bossCtrl.postureRatio
      : 0;
    hs.bossStaggered = bossCtrl ? bossCtrl.isStaggered : false;
    this.hud.update(hs);
    if (this.player3D.consumePortraitDirty()) {
      this.hud.drawPortrait(this.player3D.getPortraitPixels());
    }
  }

  /**
   * Smooth C1-continuous cliff-wall resistance for terraced crags (zero heap allocations):
   * - Never snaps backward or snags on riverbanks, ramps, small terrace steps, bumps, or gaps.
   * - Uses a smoothed 2.4u-span macro gradient and smoothly ramps uphill/drop resistance from 0..1
   *   strictly on genuinely towering sheer cliff walls (`slope 1.35..1.95`, `wallH 2.4..3.6u`),
   *   so velocity glides smoothly into tangent movement along cliff rims and onto ramps.
   */
  private resolveSteepCliffMovement(prevX: number, prevY: number): void {
    const terrain = this.terrain;
    if (!terrain || !terrain.hasElevation) return;

    const targetX = this.playerPos.x;
    const targetY = this.playerPos.y;
    const totalDx = targetX - prevX;
    const totalDy = targetY - prevY;
    const totalDist = Math.hypot(totalDx, totalDy);
    if (totalDist < 1e-5) return;

    const GRAD_SPAN = 1.2;
    const smooth01 = (e0: number, e1: number, x: number): number => {
      const t = x <= e0 ? 0 : x >= e1 ? 1 : (x - e0) / (e1 - e0);
      return t * t * (3 - 2 * t);
    };

    // Sub-step only high-speed dashes so normal movement is a single continuous projection.
    const steps = totalDist > 0.6 ? Math.min(3, Math.ceil(totalDist / 0.5)) : 1;
    const subDx = totalDx / steps;
    const subDy = totalDy / steps;

    let curX = prevX;
    let curY = prevY;

    for (let s = 0; s < steps; s++) {
      const candX = curX + subDx;
      const candY = curY + subDy;
      // Clamp underwater bed depth to wading floor (-0.48) so exiting rivers never triggers cliff resistance.
      const curH = Math.max(-0.48, terrain.getHeightAt(curX, curY));

      const hR = Math.max(-0.48, terrain.getHeightAt(candX + GRAD_SPAN, candY));
      const hL = Math.max(-0.48, terrain.getHeightAt(candX - GRAD_SPAN, candY));
      const hU = Math.max(-0.48, terrain.getHeightAt(candX, candY + GRAD_SPAN));
      const hD = Math.max(-0.48, terrain.getHeightAt(candX, candY - GRAD_SPAN));
      const gx = (hR - hL) / (2 * GRAD_SPAN);
      const gz = (hU - hD) / (2 * GRAD_SPAN);
      const slope = Math.hypot(gx, gz);

      if (slope <= 1.35) {
        curX = candX;
        curY = candY;
        continue;
      }

      const nx = gx / slope;
      const nz = gz / slope;
      const dotUphill = subDx * nx + subDy * nz;

      let resist = 0;
      if (dotUphill > 0) {
        const wallH = Math.max(-0.48, terrain.getHeightAt(candX + nx * 1.4, candY + nz * 1.4)) - curH;
        const slopeW = smooth01(1.35, 1.95, slope);
        const wallW = smooth01(this.stats.isDashing ? 2.9 : 2.4, this.stats.isDashing ? 4.2 : 3.6, wallH);
        resist = slopeW * wallW;
      } else if (dotUphill < 0 && slope > 1.65) {
        const dropH = curH - Math.max(-0.48, terrain.getHeightAt(candX - nx * 1.4, candY - nz * 1.4));
        const slopeW = smooth01(1.65, 2.25, slope);
        const dropW = smooth01(this.stats.isDashing ? 4.2 : 3.5, this.stats.isDashing ? 5.6 : 4.8, dropH);
        resist = slopeW * dropW;
      }

      // Smoothly project out only the resisted into-cliff component (zero binary snap-back).
      curX += subDx - nx * (dotUphill * resist);
      curY += subDy - nz * (dotUphill * resist);
    }

    this.playerPos.set(curX, curY);
  }

  /** Aim vector from the mouse cursor (world space), relative to the player (reuses scratch). */
  private computeAim(state: InputState): { x: number; y: number } {
    const world = this.ndcToWorld(state.mouseNdc.x, state.mouseNdc.y);
    this.aimScratch.x = world.x - this.playerPos.x;
    this.aimScratch.y = world.y - this.playerPos.y;
    return this.aimScratch;
  }

  /**
   * Track the tilted camera behind the player and move the moon light. Uses
   * pure continuous exponential follow damping (`1 - exp(-11.5 * dt)`) with
   * no epsilon deadzone snap so decelerating to a halt never jumps on the
   * final frame.
   */
  private updateFollowCamera(dt: number, moveX: number, advanceFollow = true): void {
    const playerGroundY = this.playerVisualY;

    if (advanceFollow) {
      const followDamp = 1 - Math.exp(-11.5 * dt);
      const yFollowDamp = 1 - Math.exp(-14.5 * dt);
      this.camFocus.x += (this.playerPos.x - this.camFocus.x) * followDamp;
      this.camFocus.y += (this.playerPos.y - this.camFocus.y) * followDamp;
      this.camFocusY += (playerGroundY - this.camFocusY) * yFollowDamp;

      // Subtle continuous camera breathing pull-back inside boss arenas so the perimeter & volleys frame cleanly.
      let arenaZoomTarget = 0;
      if (!this.inDungeon) {
        const arena = this.levelManager?.getBossArena();
        if (arena) {
          const dArena = Math.hypot(this.playerPos.x - arena.x, this.playerPos.y - arena.z);
          if (dArena <= arena.radius + 1.8) {
            arenaZoomTarget = 1;
          }
        }
      }
      this.arenaZoomBlend += (arenaZoomTarget - this.arenaZoomBlend) * (1 - Math.exp(-3.2 * dt));
    }

    this.camera.position.set(
      this.camFocus.x,
      CAMERA_HEIGHT + this.arenaZoomBlend * 1.5 + this.camFocusY,
      -this.camFocus.y + CAMERA_BACK + this.arenaZoomBlend * 2.2,
    );

    if (this.cameraLeanEnabled) {
      if (advanceFollow) {
        const leanDamp = 1 - Math.exp(-10 * dt);
        this.leanAmount += (moveX - this.leanAmount) * leanDamp;
      }
      this.camera.position.x += this.leanAmount * 1.4;
    }

    if (this.shakeTimer > 0) {
      const amp = this.shakeIntensity * Math.min(1, this.shakeTimer / SHAKE_DURATION);
      this.camera.position.x += (Math.random() * 2 - 1) * amp;
      this.camera.position.z += (Math.random() * 2 - 1) * amp;
    }
    // Damped directional camera punch (decays continuously without abrupt snaps).
    this.camera.position.x += this.camPunchX;
    this.camera.position.z += this.camPunchZ;
    this.camera.lookAt(
      this.camFocus.x + this.camPunchX * 0.35,
      LOOK_HEIGHT + this.camFocusY,
      -this.camFocus.y + this.camPunchZ * 0.35,
    );
    if (this.cameraLeanEnabled) {
      // Subtle banking roll into the strafe direction.
      this.camera.rotateZ(this.leanAmount * -0.05);
    }
    this.camera.updateMatrixWorld(true);

    this.updateKeyLightShadowCamera();
    this.lanternLight.position.set(this.playerPos.x, playerGroundY + 0.9, -this.playerPos.y);
  }

  /**
   * Snap the primary directional light's shadow frustum in light-view space to
   * exact shadow-map texel increments (`Math.floor(coord / texelSize) * texelSize`)
   * using pre-allocated scratch vectors (zero per-frame allocations) so shadows
   * never swim while moving or flash when decelerating to a halt.
   */
  private updateKeyLightShadowCamera(
    centerX = this.camFocus.x,
    centerY = this.camFocus.y,
  ): void {
    const shadowCam = this.moonLight.shadow.camera;
    const texelSizeX = (shadowCam.right - shadowCam.left) / this.moonLight.shadow.mapSize.x;
    const texelSizeY = (shadowCam.top - shadowCam.bottom) / this.moonLight.shadow.mapSize.y;
    const curAz = this.renderConfig.keyLightAzimuth;
    const curEl = this.renderConfig.keyLightElevation;
    const angleChanged = curAz !== this.lastLightAzimuth || curEl !== this.lastLightElevation;
    const sunChanged =
      angleChanged ||
      this.sunOffset.x !== this.lastShadowSunX ||
      this.sunOffset.y !== this.lastShadowSunY ||
      this.sunOffset.z !== this.lastShadowSunZ;
    if (sunChanged) {
      this.lastLightAzimuth = curAz;
      this.lastLightElevation = curEl;
      this.lastShadowSunX = this.sunOffset.x;
      this.lastShadowSunY = this.sunOffset.y;
      this.lastShadowSunZ = this.sunOffset.z;
      this.shadowFwd.copy(this.sunOffset).normalize();
      if (Math.abs(this.shadowFwd.y) > 0.998) {
        this.shadowRight.set(1, 0, 0);
      } else {
        this.shadowRight.crossVectors(this.worldUp, this.shadowFwd).normalize();
      }
      this.shadowUp.crossVectors(this.shadowFwd, this.shadowRight).normalize();
      // Invalidate cached texel snap so rotating Moon Azimuth/Elevation immediately sweeps shadows even while paused.
      this.lastShadowRSnap = NaN;
      this.lastShadowUSnap = NaN;
      this.lastShadowFSnap = NaN;
    }

    this.shadowCenter.set(centerX, this.camFocusY, -centerY);
    const rSnap = Math.floor(this.shadowCenter.dot(this.shadowRight) / texelSizeX + 0.5) * texelSizeX;
    const uSnap = Math.floor(this.shadowCenter.dot(this.shadowUp) / texelSizeY + 0.5) * texelSizeY;
    // Snap forward depth axis to 1-unit steps so walking never shifts shadow depth bias every frame.
    const fSnap = Math.floor(this.shadowCenter.dot(this.shadowFwd) + 0.5);

    if (
      !sunChanged &&
      rSnap === this.lastShadowRSnap &&
      uSnap === this.lastShadowUSnap &&
      fSnap === this.lastShadowFSnap
    ) {
      return;
    }
    this.lastShadowRSnap = rSnap;
    this.lastShadowUSnap = uSnap;
    this.lastShadowFSnap = fSnap;

    this.moonLight.target.position
      .set(0, 0, 0)
      .addScaledVector(this.shadowRight, rSnap)
      .addScaledVector(this.shadowUp, uSnap)
      .addScaledVector(this.shadowFwd, fSnap);
    // Keep directional shadow camera well behind all tall hill trees/pillars so nothing clips near/far.
    this.moonLight.position
      .copy(this.moonLight.target.position)
      .addScaledVector(this.shadowFwd, 52);
    shadowCam.updateProjectionMatrix();
    this.moonLight.target.updateMatrixWorld(true);
    this.moonLight.updateMatrixWorld(true);
    this.moonLight.shadow.updateMatrices(this.moonLight);
    if (sunChanged) {
      this.renderer.shadowMap.needsUpdate = true;
    }
  }

  /** Pack the player, NPCs, enemies, bosses, and active clones into GrassLayer's displacement buffer (zero allocs). */
  private syncGrassActors(state: InputState): void {
    const lm = this.levelManager;
    if (!lm) return;

    const buf = this.grassActorsScratch;
    const px = this.playerPos.x;
    const py = this.playerPos.y;
    const moving = Math.hypot(state.moveX, state.moveY) > 0.05;

    // Slot 0: Player (stronger parting while moving, sprinting, or dashing).
    let count = 0;
    buf[0] = px;
    buf[1] = py;
    buf[2] = this.stats.isDashing ? 2.15 : state.sprint && moving ? 1.85 : 1.65;
    buf[3] = this.stats.isDashing ? 0.78 : state.sprint && moving ? 0.64 : moving ? 0.54 : 0.44;
    count = 1;

    const maxRangeSq = 20 * 20;

    // NPCs standing in the meadow part and bend nearby grass blades & wildflowers.
    const npcs = lm.getNpcEntities();
    for (let i = 0; i < npcs.length && count < MAX_GRASS_ACTORS; i++) {
      const npc = npcs[i];
      const dx = npc.x - px;
      const dy = npc.y - py;
      if (dx * dx + dy * dy > maxRangeSq) continue;
      const base = count * 4;
      buf[base + 0] = npc.x;
      buf[base + 1] = npc.y;
      buf[base + 2] = 1.50;
      buf[base + 3] = 0.48;
      count++;
    }

    // Active enemies & bosses (skip high airborne leaps so flying bosses don't flatten distant ground grass).
    const enemyList = this.enemies.getEnemies();
    for (let i = 0; i < enemyList.length && count < MAX_GRASS_ACTORS; i++) {
      const e = enemyList[i];
      if (e.hp <= 0) continue;
      if (e.bossController && e.bossController.airHeightOffset > 1.4) continue;
      const dx = e.x - px;
      const dy = e.y - py;
      if (dx * dx + dy * dy > maxRangeSq) continue;
      const rawR = this.enemies.getEnemyRadius(e.assetId) * (e.scaleOverride ?? 1.0);
      const radius = Math.max(1.45, Math.min(2.55, rawR * 1.95));
      const spd = Math.hypot(e.vx, e.vy);
      const strength = Math.max(0.46, Math.min(0.76, 0.46 + Math.min(spd, 12) * 0.025));
      const base = count * 4;
      buf[base + 0] = e.x;
      buf[base + 1] = e.y;
      buf[base + 2] = radius;
      buf[base + 3] = strength;
      count++;
    }

    // Active Blind Gardener Blight Clones.
    const clones = this.enemies.getBlightClones();
    for (let i = 0; i < clones.length && count < MAX_GRASS_ACTORS; i++) {
      const c = clones[i];
      if (!c.active) continue;
      const dx = c.x - px;
      const dy = c.y - py;
      if (dx * dx + dy * dy > maxRangeSq) continue;
      const base = count * 4;
      buf[base + 0] = c.x;
      buf[base + 1] = c.y;
      buf[base + 2] = 1.65;
      buf[base + 3] = 0.52;
      count++;
    }

    lm.setGrassActors(buf, count);
  }

  /** Push the primary directional light's shadow map, projection matrix, and bias into GrassLayer each frame. */
  private syncGrassDirectionalShadow(): void {
    const count = this.grassShadowReceivers.length;
    if (count === 0) return;
    const shadowTex = this.moonLight.shadow.map?.texture ?? null;
    const shadowMat = this.moonLight.shadow.matrix;
    const mapSize = this.moonLight.shadow.mapSize;
    const bias = this.moonLight.shadow.bias;
    for (let i = 0; i < count; i++) {
      this.grassShadowReceivers[i].setDirectionalShadow?.(shadowTex, shadowMat, mapSize, bias);
    }
  }

  /** Start a dash in the current WASD direction (or toward the mouse if still). */
  private tryStartDash(state: InputState, aimX: number, aimY: number): boolean {
    if (!this.stats.tryStartDash()) return false;

    const moving = Math.hypot(state.moveX, state.moveY) > 0.05;
    let dx: number;
    let dy: number;
    if (moving) {
      dx = state.moveX;
      dy = state.moveY;
      const len = Math.hypot(dx, dy) || 1;
      dx /= len;
      dy /= len;
    } else {
      dx = aimX;
      dy = aimY;
      const len = Math.hypot(dx, dy);
      if (len < 0.001) {
        dx = 0;
        dy = 1;
      } else {
        dx /= len;
        dy /= len;
      }
    }
    this.dashDirX = dx;
    this.dashDirY = dy;
    // Clear lingering pushback impulse so dashing immediately repositions after a boss shove.
    this.pushbackX = 0;
    this.pushbackY = 0;
    this.levelManager?.triggerWaterSplash(this.playerPos.x, this.playerPos.y, dx, dy);
    if (this.isTutorialLevel && this.tutorialOverlay.completeStep('dash')) {
      this.hud.showToast('Double Dash mastered!');
    }
    return true;
  }

  /** Sync pre-allocated 3D weapon meshes, crescent arc reach/color, and sword damage (zero allocs). */
  private applyEquippedWeaponState(): void {
    const spec = PLAYER_WEAPONS[this.equippedWeaponId];
    this.weapon.equipWeapon(this.equippedWeaponId);
    this.player3D.setEquippedWeapon(
      this.equippedWeaponId,
      spec.reach,
      spec.arcHalfAngle,
      spec.slashArcColorHex,
    );
    this.enemies.swordDamage = Math.round(
      BASE_SWORD_DAMAGE * spec.damageMult * this.getRunDamageMultiplier(),
    );
  }

  /**
   * Equip one of the 3 pre-allocated main-hand player weapons (zero allocations).
   * Selecting a 2-handed or dual-wielded weapon cleanly stows the off-hand torch.
   */
  public equipPlayerWeapon(id: PlayerWeaponId, preserveTorchMemory = false): void {
    const spec = PLAYER_WEAPONS[id];
    if (!spec.torchCompatible && this.torchActive) {
      this.torchActive = false;
      this.player3D.setTorchActive(false);
      this.levelManager?.setTorchLight(0, 0, 0, 0);
    }
    if (!preserveTorchMemory) {
      this.previousTwoHandedWeapon = null;
    }
    this.equippedWeaponId = id;
    this.lastSyncedWeaponId = id;
    this.applyEquippedWeaponState();
    this.hudStateScratch.weaponId = this.equippedWeaponId;
    this.hudStateScratch.torchActive = this.torchActive;
    this.hud.update(this.hudStateScratch);
  }

  /**
   * Toggle the off-hand Handheld Torch (`T` key or Loadout card).
   * Automatically swaps from 2H/Dual weapons to `moonlit_blade` when lit, remembering
   * `previousTwoHandedWeapon` so stowing the torch cleanly restores their prior weapon.
   */
  public toggleTorch(): void {
    if (!this.torchActive) {
      const currentSpec = PLAYER_WEAPONS[this.equippedWeaponId];
      let swapped = false;
      if (!currentSpec.torchCompatible) {
        this.previousTwoHandedWeapon = this.equippedWeaponId;
        this.equipPlayerWeapon('moonlit_blade', true);
        swapped = true;
      }
      this.torchActive = true;
      this.player3D.setTorchActive(true);
      const gy = this.getPlayerGroundY();
      this.player3D.torchLight.position.set(this.playerPos.x, gy + 1.38, -this.playerPos.y);
      this.levelManager?.setTorchLight(
        this.playerPos.x,
        gy + 1.38,
        -this.playerPos.y,
        this.player3D.torchLightStrength,
      );
      this.hud.showToast(swapped ? 'Torch lit — Moonlit Blade drawn' : 'Handheld Torch lit');
    } else {
      this.torchActive = false;
      this.player3D.setTorchActive(false);
      this.levelManager?.setTorchLight(0, 0, 0, 0);
      if (this.previousTwoHandedWeapon !== null) {
        const restoreId = this.previousTwoHandedWeapon;
        this.previousTwoHandedWeapon = null;
        this.equipPlayerWeapon(restoreId, false);
        this.hud.showToast(`Torch stowed — ${PLAYER_WEAPONS[restoreId].name} restored`);
      } else {
        this.hud.showToast('Handheld Torch stowed');
      }
    }
    this.hudStateScratch.weaponId = this.equippedWeaponId;
    this.hudStateScratch.torchActive = this.torchActive;
    this.hud.update(this.hudStateScratch);
  }

  /** Collect human-readable active run boons for the Loadout drawer. */
  private getClaimedBoonViews(): ClaimedBoonView[] {
    const out: ClaimedBoonView[] = [];
    for (let i = 0; i < LEVEL_DEFINITIONS.length; i++) {
      const dungeon = LEVEL_DEFINITIONS[i].dungeon;
      if (dungeon && this.claimedBoons.has(dungeon.boon)) {
        out.push({ name: dungeon.boonName, description: dungeon.boonDescription });
      }
    }
    return out;
  }

  /**
   * Ranged Ability — Ember Lance (`Q`):
   * Consumes 1 charge from the 3-charge meter and fires a fast solar-cyan bolt (`speed = 24`)
   * toward mouse aim via HazardPool's friendly projectile pool (0 draw calls, 0 allocations).
   */
  private tryFireEmberLance(): void {
    if (this.emberCooldown > 0) return;
    if (this.emberCharges < 1.0) return;

    this.emberCharges = Math.max(0, this.emberCharges - 1.0);
    this.emberCooldown = EMBER_LANCE_COOLDOWN;
    this.emberCastTimer = EMBER_LANCE_CAST_DURATION;

    let dx = this.aimX;
    let dy = this.aimY;
    const len = Math.hypot(dx, dy);
    if (len > 0.001) {
      dx /= len;
      dy /= len;
    } else {
      dx = Math.sin(this.weapon.aimAngle);
      dy = Math.cos(this.weapon.aimAngle);
    }

    const damage = Math.round(EMBER_LANCE_DAMAGE * this.getRunDamageMultiplier());
    this.hazardPool.spawnEmberLance(
      this.playerPos.x + dx * 0.72,
      this.playerPos.y + dy * 0.72,
      dx * EMBER_LANCE_SPEED,
      dy * EMBER_LANCE_SPEED,
      damage,
      EMBER_LANCE_POSTURE,
      0.34,
      1.65,
    );
    this.triggerCameraPunch(-dx, -dy, 0.09);
    this.playEmberLanceSnap();
  }

  /** Crisp solar-cyan snap chime when launching an Ember Lance (Web Audio, best-effort). */
  private playEmberLanceSnap(): void {
    if (this.soundtrack.isMuted()) return;
    try {
      if (!this.audioContext) {
        const Ctor =
          (window as { AudioContext?: typeof AudioContext }).AudioContext ??
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Ctor) return;
        this.audioContext = new Ctor();
      }
      const ctx = this.audioContext;
      if (ctx.state === 'suspended') void ctx.resume();

      const now = ctx.currentTime;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(0.18, now + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
      gain.connect(ctx.destination);

      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(1180, now);
      osc.frequency.exponentialRampToValueAtTime(420, now + 0.15);
      osc.connect(gain);
      osc.start(now);
      osc.stop(now + 0.17);
    } catch {
      // Audio is best-effort.
    }
  }

  /** Right-click parry: open a short active guard window at a stamina cost. */
  private tryParry(): boolean {
    if (this.parryCooldown > 0) return false;
    if (!this.stats.spendStamina(PARRY_STAMINA_COST)) return false;

    this.parryActiveTimer = PARRY_WINDOW + (this.claimedBoons.has('parry') ? 0.035 : 0);
    this.parryGraceTimer = 0;
    this.parryCooldown = PARRY_COOLDOWN;
    this.parryJustSucceeded = false;
    this.weapon.parry();
    this.playParryGuard();
    return true;
  }

  /** Show a prompt for the nearest interactable within range, then act on E. */
  private updateInteractPrompt(): void {
    const lm = this.levelManager;
    if (!lm) {
      this.hud.setInteractPrompt(null);
      this.currentInteract = null;
      this.activeDungeonInteract = null;
      return;
    }

    const activeDef = lm.getActiveDefinition();

    // Underground Multi-Room Crypt interactions (Exit Archway, Boon Altar, Lore Waystone, Puzzle Seal).
    if (this.inDungeon && activeDef && activeDef.dungeon) {
      this.currentInteract = null;
      this.roninInteract = false;
      lm.setInteractableHighlight(null);

      const layout = lm.getDungeonLayout();
      const exitArchX = layout ? layout.exitArchX : DUNGEON_CHAMBER.exitArchX;
      const exitArchZ = layout ? layout.exitArchZ : DUNGEON_CHAMBER.exitArchZ;
      const loreX = layout ? layout.loreX : DUNGEON_CHAMBER.loreX;
      const loreZ = layout ? layout.loreZ : DUNGEON_CHAMBER.loreZ;
      const boonX = layout ? layout.boonX : DUNGEON_CHAMBER.boonX;
      const boonZ = layout ? layout.boonZ : DUNGEON_CHAMBER.boonZ;
      const puzzleX = layout ? layout.puzzlePedestalPos.x : DUNGEON_CHAMBER.puzzleX;
      const puzzleZ = layout ? layout.puzzlePedestalPos.z : DUNGEON_CHAMBER.puzzleZ;

      const dExit = Math.hypot(
        this.playerPos.x - exitArchX,
        this.playerPos.y - (exitArchZ + 1.1),
      );
      const dLore = Math.hypot(
        this.playerPos.x - loreX,
        this.playerPos.y - loreZ,
      );
      const dBoon = Math.hypot(
        this.playerPos.x - boonX,
        this.playerPos.y - boonZ,
      );
      const dPuzzle = Math.hypot(
        this.playerPos.x - puzzleX,
        this.playerPos.y - puzzleZ,
      );
      const boonClaimed = this.claimedBoons.has(activeDef.dungeon.boon);

      const interactKey = this.getInteractKeyLabel();
      if (dExit <= 2.7) {
        this.activeDungeonInteract = 'exit';
        this.hud.setInteractPrompt(`[${interactKey}] Return to Valley`);
        return;
      }
      if (!boonClaimed && dBoon <= 2.7) {
        this.activeDungeonInteract = 'boon';
        this.hud.setInteractPrompt(
          `[${interactKey}] Claim — ${activeDef.dungeon.boonName} (${activeDef.dungeon.boonDescription})`,
        );
        return;
      }
      if (dLore <= 2.7) {
        this.activeDungeonInteract = 'lore';
        this.hud.setInteractPrompt(this.loreEchoActive ? `[${interactKey}] Dismiss` : `[${interactKey}] Listen`);
        return;
      }
      if (dPuzzle <= 2.9) {
        this.activeDungeonInteract = 'puzzle';
        const puzzles = lm.getPuzzleSystem();
        if (puzzles && puzzles.hasDungeonTrial()) {
          this.hud.setInteractPrompt(
            this.loreEchoActive ? `[${interactKey}] Dismiss` : puzzles.getDungeonPedestalPrompt(interactKey),
          );
        } else {
          this.hud.setInteractPrompt(this.loreEchoActive ? `[${interactKey}] Dismiss` : `[${interactKey}] Inspect`);
        }
        return;
      }

      this.activeDungeonInteract = null;
      this.hud.setInteractPrompt(null);
      return;
    }

    const interactKey = this.getInteractKeyLabel();

    // Outdoor Multi-Room Crypt entrance archway check (Levels 1 & 2 only).
    const dungeonEntrance = lm.getDungeonEntrance();
    if (dungeonEntrance && activeDef?.dungeon) {
      const backX = Math.sin(dungeonEntrance.rotY);
      const backY = -Math.cos(dungeonEntrance.rotY);
      const mouthX = dungeonEntrance.x - backX * 1.1;
      const mouthY = dungeonEntrance.z - backY * 1.1;
      if (Math.hypot(this.playerPos.x - mouthX, this.playerPos.y - mouthY) <= 3.1) {
        this.currentInteract = null;
        this.roninInteract = false;
        this.activeDungeonInteract = 'enter';
        lm.setInteractableHighlight(null);
        this.hud.setInteractPrompt(`[${interactKey}] Enter — ${activeDef.dungeon.name}`);
        return;
      }
    }

    // Outdoor weathered Buried Shrine Waystone check (Level 3 Ronin secret lore).
    const roadsideShrine = activeDef?.roadsideShrine;
    if (roadsideShrine) {
      const dShrine = Math.hypot(
        this.playerPos.x - roadsideShrine.x,
        this.playerPos.y - roadsideShrine.z,
      );
      if (dShrine <= 2.8) {
        this.currentInteract = null;
        this.roninInteract = false;
        this.activeDungeonInteract = 'roadside_shrine';
        lm.setInteractableHighlight(null);
        this.hud.setInteractPrompt(
          this.loreEchoActive ? `[${interactKey}] Dismiss` : `[${interactKey}] Read Inscription`,
        );
        return;
      }
    }
    // Outdoor Pre-Boss Ember Brazier checkpoint interaction (kindle or rest to refill HP & flasks).
    const brazierPos = lm.getCheckpointBrazierPos();
    if (brazierPos) {
      const dBrazier = Math.hypot(
        this.playerPos.x - brazierPos.x,
        this.playerPos.y - brazierPos.z,
      );
      if (dBrazier <= 4.0) {
        const isLit = lm.isCheckpointBrazierLit();
        const needsRefill =
          this.stats.health < this.stats.maxHealth - 0.5 ||
          this.stats.potions < this.stats.maxPotions ||
          this.emberCharges < EMBER_LANCE_MAX_CHARGES - 0.05;
        if (!isLit || needsRefill) {
          this.currentInteract = null;
          this.roninInteract = false;
          this.activeDungeonInteract = 'brazier';
          lm.setInteractableHighlight(null);
          this.hud.setInteractPrompt(
            isLit
              ? `[${interactKey}] Rest at Ember Brazier`
              : `[${interactKey}] Kindle Ember Brazier`,
          );
          return;
        }
      }
    }
    this.activeDungeonInteract = null;

    let nearest: PlacedEntity | null = null;
    let bestDist = INTERACT_RANGE;
    for (const e of lm.getInteractableEntities()) {
      if (e.kind === 'node' && this.progression.absorbedNodeIds.has(e.id)) continue;
      if (e.kind === 'shrine' && this.progression.purifiedShrineIds.has(e.id)) continue;
      const d = Math.hypot(e.x - this.playerPos.x, e.y - this.playerPos.y);
      if (d <= bestDist) {
        bestDist = d;
        nearest = e;
      }
    }

    // Active center-arena boss standoff dialogue can be advanced with Interact or Dash.
    if (this.enemies.isBossInStandoffDialogue()) {
      this.currentInteract = null;
      this.roninInteract = false;
      lm.setInteractableHighlight(null);
      this.hud.setInteractPrompt(`[${interactKey} / ${this.getDashKeyLabel()}] Continue`);
      return;
    }

    // Legacy Ronin (only when lacking a BossController) can be spoken to before the duel starts.
    const ronin = this.enemies.getBoss();
    const roninNear =
      !!ronin &&
      !ronin.bossController &&
      ronin.assetId === 'the_ronin' &&
      ronin.roninPhase === 0 &&
      Math.hypot(ronin.x - this.playerPos.x, ronin.y - this.playerPos.y) <= INTERACT_RANGE;
    if (roninNear) {
      this.currentInteract = null;
      this.roninInteract = true;
      lm.setInteractableHighlight(null);
      this.hud.setInteractPrompt(`[${interactKey}] Speak — The Ronin`);
      return;
    }
    this.roninInteract = false;

    this.currentInteract = nearest;
    lm.setInteractableHighlight(nearest ? nearest.id : null);
    if (nearest) {
      if (this.lastInteractCacheKey !== nearest.id) {
        this.lastInteractCacheKey = nearest.id;
        this.lastInteractCachePrompt = this.interactPromptFor(nearest);
      }
      this.hud.setInteractPrompt(this.lastInteractCachePrompt);
    } else {
      this.lastInteractCacheKey = '';
      this.lastInteractCachePrompt = null;
      this.hud.setInteractPrompt(null);
    }
  }

  private interactPromptFor(e: PlacedEntity): string {
    const key = this.getInteractKeyLabel();
    switch (e.kind) {
      case 'npc': {
        const speaker = this.progression.getDialogueLines(e.assetId).speaker;
        return `[${key}] Talk — ${speaker}`;
      }
      case 'node':
        return `[${key}] Absorb Poison Node (+Corruption / Blight Dash)`;
      case 'shrine':
        return `[${key}] Purify Light Shrine (+Virtue / Radiant Burst)`;
      default:
        return `[${key}] Interact`;
    }
  }

  private tryInteract(): void {
    const lm = this.levelManager;
    const activeDef = lm?.getActiveDefinition() ?? null;

    if (this.activeDungeonInteract === 'enter' && activeDef?.dungeon) {
      this.beginDungeonFade('enter');
      return;
    }
    if (this.activeDungeonInteract === 'exit') {
      this.dismissLoreEcho();
      this.beginDungeonFade('exit');
      return;
    }
    if (this.activeDungeonInteract === 'lore' && activeDef?.dungeon) {
      if (this.loreEchoActive) {
        this.dismissLoreEcho();
      } else {
        const layout = lm?.getDungeonLayout();
        this.loreEchoActive = true;
        this.loreEchoTimer = LORE_ECHO_DURATION;
        this.loreEchoAnchorX = layout ? layout.loreX : DUNGEON_CHAMBER.loreX;
        this.loreEchoAnchorZ = layout ? layout.loreZ : DUNGEON_CHAMBER.loreZ;
        this.loreEchoRequiresDungeon = true;
        this.hud.showLoreEcho(`LORE ECHO — ${activeDef.dungeon.name}`, activeDef.dungeon.lore);
      }
      return;
    }
    if (this.activeDungeonInteract === 'puzzle') {
      if (this.loreEchoActive) {
        this.dismissLoreEcho();
        return;
      }
      const puzzles = lm?.getPuzzleSystem();
      if (puzzles && puzzles.hasDungeonTrial()) {
        puzzles.interactDungeonPedestal();
        return;
      }
      const layout = lm?.getDungeonLayout();
      this.loreEchoActive = true;
      this.loreEchoTimer = LORE_ECHO_DURATION;
      this.loreEchoAnchorX = layout ? layout.puzzlePedestalPos.x : DUNGEON_CHAMBER.puzzleX;
      this.loreEchoAnchorZ = layout ? layout.puzzlePedestalPos.z : DUNGEON_CHAMBER.puzzleZ;
      this.loreEchoRequiresDungeon = true;
      this.hud.showLoreEcho(
        'DORMANT SEAL PEDESTAL',
        'Three dormant runes wait for an offering not yet found.',
      );
      return;
    }
    if (this.activeDungeonInteract === 'roadside_shrine' && activeDef?.roadsideShrine) {
      if (this.loreEchoActive) {
        this.dismissLoreEcho();
      } else {
        const shrine = activeDef.roadsideShrine;
        this.loreEchoActive = true;
        this.loreEchoTimer = LORE_ECHO_DURATION;
        this.loreEchoAnchorX = shrine.x;
        this.loreEchoAnchorZ = shrine.z;
        this.loreEchoRequiresDungeon = false;
        this.hud.showLoreEcho(shrine.title, shrine.lore);
        if (activeDef.id === 'act3_wheatfield') {
          this.foundRoninShrine = true;
        }
      }
      return;
    }
    if (this.activeDungeonInteract === 'brazier') {
      const brazierPos = lm?.getCheckpointBrazierPos();
      if (brazierPos) {
        if (!lm?.isCheckpointBrazierLit()) {
          this.kindleEmberBrazier(brazierPos.x, brazierPos.z);
        } else {
          this.stats.health = this.stats.maxHealth;
          this.stats.stamina = this.stats.maxStamina;
          this.stats.potions = this.stats.maxPotions;
          this.stats.dashCharges = this.stats.maxDashCharges;
          this.stats.dashRechargeTimer = 0;
          this.emberCharges = EMBER_LANCE_MAX_CHARGES;
          this.emberCooldown = 0;
          this.enemies.spawnShockwave(brazierPos.x, brazierPos.z, 1.0, 0.72, 0.28);
          this.playPotionChime();
          this.hud.showToast('Ember Warmth — Health, Flasks & Ember Restored');
        }
      }
      return;
    }
    if (this.activeDungeonInteract === 'boon' && activeDef?.dungeon) {
      this.dismissLoreEcho();
      this.claimDungeonBoon(
        activeDef.dungeon.boon,
        activeDef.dungeon.boonName,
        activeDef.dungeon.boonDescription,
        activeDef.id,
      );
      return;
    }

    // Pressing E anywhere else while Lore Echo is open dismisses it immediately.
    if (this.loreEchoActive) {
      this.dismissLoreEcho();
      return;
    }

    if (this.roninInteract) {
      this.openRoninDialogue();
      return;
    }

    if (!lm || !this.currentInteract) return;
    const e = this.currentInteract;

    switch (e.kind) {
      case 'npc':
        this.openNpcDialogue(e);
        if (this.isTutorialLevel) this.tutorialOverlay.completeStep('interact');
        break;
      case 'node':
        if (this.progression.absorbPoisonNode(e.id)) {
          lm.absorbPoisonNode(e.id);
          this.hud.showToast('Absorbed Poison Node — the Blight surges within you.');
          if (this.isTutorialLevel) this.tutorialOverlay.completeStep('interact');
        }
        break;
      case 'shrine':
        if (this.progression.purifyLightShrine(e.id)) {
          lm.purifyShrine(e.id);
          this.hud.showToast('Light Shrine purified — warm light floods through you.');
          if (this.isTutorialLevel) this.tutorialOverlay.completeStep('interact');
        }
        break;
      default:
        break;
    }
  }

  private dismissLoreEcho(): void {
    this.loreEchoActive = false;
    this.loreEchoTimer = 0;
    this.hud.hideLoreEcho();
  }

  private claimDungeonBoon(
    boon: DungeonBoonKind,
    boonName: string,
    boonDescription: string,
    levelId: string,
  ): void {
    if (this.claimedBoons.has(boon)) return;
    this.claimedBoons.add(boon);
    if (levelId === 'act3_wheatfield') {
      this.foundRoninShrine = true;
    }

    this.applyRunBoonsToStats(boon === 'flask');
    if (boon === 'ember') {
      this.stats.health = this.stats.maxHealth;
      this.stats.stamina = this.stats.maxStamina;
      this.stats.potions = this.stats.maxPotions;
    }

    this.levelManager?.setDungeonBoonClaimed(true);
    const layout = this.levelManager?.getDungeonLayout();
    const boonX = layout ? layout.boonX : DUNGEON_CHAMBER.boonX;
    const boonZ = layout ? layout.boonZ : DUNGEON_CHAMBER.boonZ;
    this.enemies.spawnShockwave(boonX, boonZ, 1.0, 0.92, 0.65);
    this.triggerScreenFlash(0.12);
    this.playPotionChime();
    this.hud.showToast(`${boonName} claimed — ${boonDescription}`);
    this.saveCurrentRun(true);
  }

  private updateLevelTransition(dt: number): void {
    if (this.levelTransitionPhase === 'fade_out') {
      this.levelTransitionTimer += dt;
      const alpha = Math.min(1, this.levelTransitionTimer / LEVEL_FADE_OUT_DURATION);
      this.hud.setFadeAlpha(alpha);
      if (this.levelTransitionTimer >= LEVEL_FADE_OUT_DURATION) {
        this.hud.setFadeAlpha(1);
        this.levelTransitionPhase = 'wait_black_paint';
        this.levelTransitionTimer = 0;
        // Wait one requestAnimationFrame so the browser paints the solid black frame
        // BEFORE running synchronous level generation & geometry batching.
        if (this.levelTransitionRafId !== null) {
          cancelAnimationFrame(this.levelTransitionRafId);
        }
        this.levelTransitionRafId = requestAnimationFrame(() => {
          this.levelTransitionRafId = null;
          if (!this.isTransitioning || this.levelTransitionPhase !== 'wait_black_paint') return;
          const targetId = this.pendingTransitionLevelId;
          this.pendingTransitionLevelId = null;
          if (targetId) {
            this.loadLevelImmediate(targetId, false, true);
            this.pendingTransitionWhisper =
              this.levelManager?.getActiveDefinition()?.arrivalWhisper ?? null;
          }
          this.levelTransitionPhase = 'wait_first_frame';
          this.levelTransitionTimer = 0;
        });
      }
    } else if (this.levelTransitionPhase === 'wait_first_frame') {
      // Allow 1 full clean WebGL render of the newly loaded level behind solid black
      // before beginning the smooth 0.55s fade back out.
      this.hud.setFadeAlpha(1);
      this.levelTransitionPhase = 'fade_in';
      this.levelTransitionTimer = 0;
    } else if (this.levelTransitionPhase === 'fade_in') {
      this.levelTransitionTimer += dt;
      const alpha = Math.max(0, 1 - this.levelTransitionTimer / LEVEL_FADE_IN_DURATION);
      this.hud.setFadeAlpha(alpha);
      if (this.levelTransitionTimer >= LEVEL_FADE_IN_DURATION) {
        this.hud.setFadeAlpha(0);
        this.levelTransitionPhase = 'none';
        this.levelTransitionTimer = 0;
        this.isTransitioning = false;
        this.portalTransitionPending = false;
        this.drainGameplayInput();
        const whisper = this.pendingTransitionWhisper;
        this.pendingTransitionWhisper = null;
        if (whisper) {
          this.hud.showArrivalWhisper(whisper);
        }
      }
    }
  }

  private beginDungeonFade(target: 'enter' | 'exit'): void {
    if (this.dungeonFadePhase !== 'none') return;
    this.dungeonFadeTarget = target;
    this.dungeonFadePhase = 'fade_out';
    this.dungeonFadeTimer = 0;
    this.hud.setInteractPrompt(null);
    this.drainGameplayInput();
  }

  private updateDungeonFade(dt: number): void {
    this.dungeonFadeTimer += dt;
    if (this.dungeonFadePhase === 'fade_out') {
      const alpha = Math.min(1, this.dungeonFadeTimer / DUNGEON_FADE_HALF_DURATION);
      this.hud.setFadeAlpha(alpha);
      if (this.dungeonFadeTimer >= DUNGEON_FADE_HALF_DURATION) {
        if (this.dungeonFadeTarget === 'enter') {
          this.completeEnterDungeon();
        } else {
          this.completeExitDungeon();
        }
        this.dungeonFadePhase = 'fade_in';
        this.dungeonFadeTimer = 0;
      }
    } else if (this.dungeonFadePhase === 'fade_in') {
      const alpha = Math.max(0, 1 - this.dungeonFadeTimer / DUNGEON_FADE_HALF_DURATION);
      this.hud.setFadeAlpha(alpha);
      if (this.dungeonFadeTimer >= DUNGEON_FADE_HALF_DURATION) {
        this.dungeonFadePhase = 'none';
        this.dungeonFadeTimer = 0;
        this.hud.setFadeAlpha(0);
      }
    }
  }

  private completeEnterDungeon(): void {
    const lm = this.levelManager;
    const def = lm?.getActiveDefinition();
    const entrance = lm?.getDungeonEntrance();
    if (!lm || !def || !def.dungeon || !entrance) return;

    // Save safe return spot directly in front of the outdoor archway threshold.
    const backX = Math.sin(entrance.rotY);
    const backY = -Math.cos(entrance.rotY);
    this.dungeonReturnPos.set(entrance.x - backX * 2.5, entrance.z - backY * 2.5);

    // Snapshot exact live outdoor V2RenderConfig so exiting restores every slider/lighting override cleanly.
    this.savedOutdoorRenderConfig = { ...this.renderConfig };
    this.inDungeon = true;

    // Warm-charcoal crypt ambient fill + bright golden torchlight visibility across rooms.
    this.renderConfig.proximityDecay = 0.20;
    this.renderConfig.fogOpacity = 0.14;
    this.renderConfig.playerAuraRadius = 3.6;
    this.renderConfig.playerAuraIntensity = 2.45;
    this.renderConfig.blackBloomStrength = 0.72;
    this.renderConfig.whiteBloomStrength = 0.65;

    const dungeonAmb = hexToColor(this.activePalette.dungeonAmbientColor);
    this.moonLight.intensity = 0.45;
    this.moonLight.color.set('#7a6a58').lerp(dungeonAmb, 0.45);
    this.ambientLight.color.copy(dungeonAmb);
    this.ambientLight.intensity = 0.36;
    this.hemiLight.intensity = 0.60;
    this.hemiLight.color.copy(dungeonAmb).multiplyScalar(0.65);
    this.hemiLight.groundColor.copy(dungeonAmb).multiplyScalar(0.35);
    this.lanternLight.intensity = 2.6;
    this.lanternLight.distance = 10.5;
    this.postProcess.setBgColor(this.cryptVoidColorScratch);

    this.knockbackX = 0;
    this.knockbackY = 0;
    this.pushbackX = 0;
    this.pushbackY = 0;
    this.lungeVx = 0;
    this.lungeVy = 0;
    this.hazardPool.clear();

    const layout = lm.getDungeonLayout();
    const spawnX = layout ? layout.spawnX : DUNGEON_CHAMBER.spawnX;
    const spawnZ = layout ? layout.spawnZ : DUNGEON_CHAMBER.spawnZ;
    this.setPlayerPosition(spawnX, spawnZ);

    this.applyRenderConfig();
    syncV2SurfaceLighting(this.moonLight.color, this.hemiLight.color, this.sunOffset);
    // Pass exact dungeon spawn so the 4 pooled golden PointLights immediately bind to the nearest sconces.
    lm.setDungeonMode(true, this.claimedBoons.has(def.dungeon.boon), spawnX, spawnZ);

    this.renderer.compile(this.scene, this.camera);
    this.hud.showArrivalWhisper(def.dungeon.name);
  }

  private completeExitDungeon(): void {
    const lm = this.levelManager;
    const def = lm?.getActiveDefinition();
    this.inDungeon = false;
    this.dismissLoreEcho();

    if (this.savedOutdoorRenderConfig) {
      Object.assign(this.renderConfig, this.savedOutdoorRenderConfig);
      this.savedOutdoorRenderConfig = null;
    }

    this.moonLight.intensity = this.renderConfig.keyLightIntensity;
    this.hemiLight.intensity = this.activeTheme.skyFillIntensity;
    this.lanternLight.intensity = 1.0;
    this.lanternLight.distance = 5.5;

    this.applyRenderConfig();
    this.syncPalette();
    if (lm) {
      lm.setDungeonMode(false, def?.dungeon ? this.claimedBoons.has(def.dungeon.boon) : false);
    }

    this.knockbackX = 0;
    this.knockbackY = 0;
    this.pushbackX = 0;
    this.pushbackY = 0;
    this.lungeVx = 0;
    this.lungeVy = 0;
    this.hazardPool.clear();
    this.setPlayerPosition(this.dungeonReturnPos.x, this.dungeonReturnPos.y);
  }

  private openNpcDialogue(e: PlacedEntity): void {
    let dialogueKey = e.assetId;
    if (this.isTutorialLevel) {
      if (e.assetId === 'npc_lantern_keeper') dialogueKey = 'npc_tutorial_keeper';
      else if (e.assetId === 'npc_herbalist') dialogueKey = 'npc_tutorial_herbalist';
    }
    const data = this.progression.getDialogueLines(dialogueKey);
    this.dialogueBox.open(data);
    this.dialogueOpen = true;

    // Speaking with the Ferryman or Elder advances the survivors -> castle stage.
    if (this.progression.questStage === 'speak_survivors') {
      if (e.assetId === 'npc_ferryman' || e.assetId === 'npc_elder') {
        this.progression.questStage = 'assault_castle';
        this.hud.showToast('Follow the blighted river north across the bridge — defeat the Castle Warden.');
        this.hud.flashInventoryButton();
      }
    }
  }

  /** Open The Ronin's pre-fight dialogue (uses unique Buried Shrine lines when discovered). */
  private openRoninDialogue(): void {
    const key = this.foundRoninShrine ? 'npc_ronin_shrine' : 'npc_ronin';
    const data = this.progression.getDialogueLines(key);
    this.dialogueBox.open(data);
    this.dialogueOpen = true;
    this.pendingRoninStart = true;
  }

  /** Mid-fight screen-freeze speech when the Ronin drops to half health. */
  public beginRoninPhase2Dialogue(): void {
    const data = this.progression.getDialogueLines('npc_ronin_phase2');
    this.dialogueBox.open(data);
    this.dialogueOpen = true;
    this.pendingRoninPhase2 = true;
    this.drainGameplayInput();
  }

  /** Gale pushback + phase-one transition for The Ronin after dialogue. */
  private startRoninFight(): void {
    const ronin = this.enemies.getBoss();
    if (!ronin) return;

    this.enemies.beginRoninFight();

    // Strong decaying knockback shoves the player ~5.5 units back.
    const dx = this.playerPos.x - ronin.x;
    const dy = this.playerPos.y - ronin.y;
    const d = Math.hypot(dx, dy) || 1;
    this.applyPlayerKnockback((dx / d) * 55, (dy / d) * 55);

    // Golden-white shockwave ring + camera nudge + clash sound (no damage).
    this.enemies.spawnShockwave(ronin.x, ronin.y, 1.0, 0.95, 0.72);
    this.triggerCameraPunch(dx / d, dy / d, 0.5);
    this.triggerShake(0.3);
    this.playParryClang();
    this.hud.showToast('The Ronin accepts your challenge.');
  }

  // --- Screen / death / retry state ------------------------------------------

  /** Record the death context (e.g. the Ronin's pre-fight draw counter). */
  public setDeathContext(text: string): void {
    this.deathContext = text;
  }

  /** Open the Settings / Controls / Assets modal from the Title Screen. */
  private openModalFromTitle(tab: 'settings' | 'controls' | 'assets'): void {
    this.inventoryOpen = true;
    this.inventoryModal.openTo(tab);
  }

  /** Ignite the level's pre-boss Ember Brazier, save checkpoint, refill HP/flasks, and toast the HUD. */
  private kindleEmberBrazier(bx: number, bz: number): void {
    this.levelManager?.setCheckpointBrazierLit(true);
    this.activeCheckpointLevelId = this.activeTheme.id;
    // Place respawn point slightly toward center of the run-up so the player never overlaps the brazier plinth.
    const arena = this.levelManager?.getBossArena();
    const towardCenterX = arena ? (arena.x >= bx ? 1.8 : -1.8) : 1.8;
    this.activeCheckpointX = bx + towardCenterX;
    this.activeCheckpointZ = bz - 0.5;

    this.stats.health = this.stats.maxHealth;
    this.stats.stamina = this.stats.maxStamina;
    this.stats.potions = this.stats.maxPotions;
    this.stats.dashCharges = this.stats.maxDashCharges;
    this.stats.dashRechargeTimer = 0;
    this.emberCharges = EMBER_LANCE_MAX_CHARGES;
    this.emberCooldown = 0;

    this.enemies.spawnShockwave(bx, bz, 1.0, 0.72, 0.28);
    this.playPotionChime();
    this.hud.showToast('Ember Kindled — Checkpoint Reached');
    this.saveCurrentRun(true);
  }

  /** Handle player death: record per-boss death count and either instant-respawn at checkpoint or open Death Screen. */
  private handlePlayerDeath(): void {
    this.cancelRoninQte();
    if (this.enemies.isBossAggroed() || this.deathContext !== null) {
      const lvlId = this.activeTheme.id;
      this.bossDeaths[lvlId] = (this.bossDeaths[lvlId] ?? 0) + 1;
    }

    const hasLitCheckpoint =
      !this.inDungeon &&
      this.activeCheckpointLevelId === this.activeTheme.id &&
      this.levelManager?.isCheckpointBrazierLit() === true;

    if (hasLitCheckpoint) {
      this.beginCheckpointRespawn();
      return;
    }

    this.showDeathScreen();
  }

  private beginCheckpointRespawn(): void {
    if (this.checkpointRespawnPhase !== 'none') return;
    this.checkpointRespawnPhase = 'fade_out';
    this.checkpointRespawnTimer = 0;
    this.victoryDelayTimer = 0;
    this.hud.hideBossDialogue();
    this.hud.setInteractPrompt(null);
    this.drainGameplayInput();
  }

  private updateCheckpointRespawn(dt: number): void {
    const FADE_DUR = 0.35;
    this.checkpointRespawnTimer += dt;
    if (this.checkpointRespawnPhase === 'fade_out') {
      const alpha = Math.min(1, this.checkpointRespawnTimer / FADE_DUR);
      this.hud.setFadeAlpha(alpha);
      if (this.checkpointRespawnTimer >= FADE_DUR) {
        this.completeCheckpointRespawn();
        this.checkpointRespawnPhase = 'fade_in';
        this.checkpointRespawnTimer = 0;
      }
    } else if (this.checkpointRespawnPhase === 'fade_in') {
      const alpha = Math.max(0, 1 - this.checkpointRespawnTimer / FADE_DUR);
      this.hud.setFadeAlpha(alpha);
      if (this.checkpointRespawnTimer >= FADE_DUR) {
        this.checkpointRespawnPhase = 'none';
        this.checkpointRespawnTimer = 0;
        this.hud.setFadeAlpha(0);
      }
    }
  }

  private completeCheckpointRespawn(): void {
    this.deathContext = null;
    this.bossDefeated = false;
    this.bossDefeatHandled = false;
    this.resetCombatState();
    this.applyRunBoonsToStats(false);
    this.stats.health = this.stats.maxHealth;
    this.stats.stamina = this.stats.maxStamina;
    this.stats.potions = this.stats.maxPotions;
    this.stats.dashCharges = this.stats.maxDashCharges;
    this.stats.dashRechargeTimer = 0;

    this.setPlayerPosition(this.activeCheckpointX, this.activeCheckpointZ);
    const arena = this.levelManager?.getBossArena();
    if (arena) {
      this.enemies.resetBossToStandoff(arena.x, arena.z);
    }
    this.hud.hideBossDialogue();
    this.drainGameplayInput();
  }

  /** Show the Death Screen with an optional death-context subtitle. */
  private showDeathScreen(): void {
    this.deathScreenActive = true;
    this.victoryDelayTimer = 0;
    this.hud.hideBossDialogue();
    this.hud.setVisible(false);
    this.deathScreen.show(this.deathContext ?? undefined);
  }

  /** Resolve which of the 3 endings triggers upon Level 5 (The Pale Sovereign) defeat. */
  private resolveEnding(): EndingId {
    // Ending III — Bearer of the Wilt: >= 2 deaths to EVERY boss across Levels 1–5.
    let allBossThresholdMet = true;
    for (let i = 0; i < FIVE_BOSS_LEVEL_IDS.length; i++) {
      const id = FIVE_BOSS_LEVEL_IDS[i];
      if ((this.bossDeaths[id] ?? 0) < 2) {
        allBossThresholdMet = false;
        break;
      }
    }
    if (allBossThresholdMet) {
      return 'bearer_of_the_wilt';
    }

    // Ending II — The First Seed: both L1 & L2 Wing B dungeon seals claimed.
    if (this.sealsClaimed.l1 && this.sealsClaimed.l2) {
      return 'first_seed';
    }

    // Ending I — Noon Restored (standard ending).
    return 'noon_restored';
  }

  /** Collect active run boon names + total available boons for the end-of-run screen. */
  private collectVictoryBoonStats(): { boonNames: string[]; totalBoons: number } {
    const boonNames: string[] = [];
    let totalBoons = 0;
    for (let i = 0; i < LEVEL_DEFINITIONS.length; i++) {
      const dungeon = LEVEL_DEFINITIONS[i].dungeon;
      if (!dungeon) continue;
      totalBoons++;
      if (this.claimedBoons.has(dungeon.boon)) {
        boonNames.push(dungeon.boonName);
      }
    }
    return { boonNames, totalBoons };
  }

  /** Show the End-of-Run overlay resolving Ending I, II, or III based on run state. */
  private showVictoryScreen(): void {
    this.victoryPreviewActive = false;
    this.victoryScreenActive = true;
    this.victoryDelayTimer = 0;
    this.hitstopTimer = 0;
    this.hazardPool.clear();
    this.enemies.clearBossSummons();
    this.hud.hideBossDialogue();
    this.hud.setVisible(false);
    this.drainGameplayInput();
    const resolvedEnding = this.resolveEnding();
    this.lastVictoryEndingId = resolvedEnding;
    clearRunState();
    this.runSeed = generateRunSeed();
    const { boonNames, totalBoons } = this.collectVictoryBoonStats();
    this.victoryScreen.show({
      endingId: resolvedEnding,
      elapsedSeconds: this.runElapsedSeconds,
      boonNames,
      totalBoons,
      sealsClaimed: this.sealsClaimed,
      bossDeaths: this.bossDeaths,
      isPreview: false,
    });
  }

  /** Dev/testing preview for any of the 3 Ending overlays without resetting the live run. */
  public previewEnding(endingId: EndingId): void {
    this.closeInventory();
    this.victoryPreviewActive = true;
    this.victoryScreenActive = true;
    this.lastVictoryEndingId = endingId;
    this.hud.hideBossDialogue();
    this.hud.setVisible(false);
    this.drainGameplayInput();
    const { boonNames, totalBoons } = this.collectVictoryBoonStats();
    this.victoryScreen.show({
      endingId,
      elapsedSeconds: this.runElapsedSeconds,
      boonNames,
      totalBoons,
      sealsClaimed: this.sealsClaimed,
      bossDeaths: this.bossDeaths,
      isPreview: true,
    });
  }

  /** Dismiss an Ending Preview overlay and resume the active run cleanly. */
  private closeEndingPreview(): void {
    if (!this.victoryPreviewActive) return;
    this.victoryPreviewActive = false;
    this.victoryScreenActive = false;
    this.victoryScreen.hide();
    if (!this.startScreenActive && !this.deathScreenActive) {
      this.hud.setVisible(true);
    }
    this.drainGameplayInput();
  }

  /** Retry the current level with full HP, stamina, flasks and fresh enemies. */
  public retryAttempt(): void {
    const data = this.levelManager?.getLevelData();
    if (!data) return;
    this.beginLevelLoad(data);
  }

  /** Return cleanly to the Title Screen (from Settings, Death, or Victory Screen). */
  public returnToTitle(): void {
    if (this.levelTransitionRafId !== null) {
      cancelAnimationFrame(this.levelTransitionRafId);
      this.levelTransitionRafId = null;
    }
    this.isTransitioning = false;
    this.levelTransitionPhase = 'none';
    this.levelTransitionTimer = 0;
    this.pendingTransitionLevelId = null;
    this.pendingTransitionWhisper = null;
    this.portalTransitionPending = false;
    if (this.inDungeon) {
      this.completeExitDungeon();
    }
    this.startScreenActive = true;
    this.deathScreenActive = false;
    this.victoryScreenActive = false;
    this.victoryPreviewActive = false;
    this.dungeonFadePhase = 'none';
    this.checkpointRespawnPhase = 'none';
    this.checkpointRespawnTimer = 0;
    this.activeCheckpointLevelId = null;
    this.victoryDelayTimer = 0;
    this.dismissLoreEcho();
    this.hud.hideBossDialogue();
    this.hud.clearArrivalWhisper();
    this.hud.setFadeAlpha(0);
    this.deathScreen.hide();
    this.victoryScreen.hide();
    this.closeInventory();
    this.hud.setVisible(false);
    this.drainGameplayInput();
    this.startScreen.show();
  }

  // --- Health Flask ----------------------------------------------------------

  /** Consume a flask charge (R key): heal 45% max HP with visual/audio cues. */
  private consumePotion(): void {
    if (this.stats.potions <= 0) {
      this.hud.showToast('No flasks remaining');
      return;
    }
    if (this.potionCooldown > 0) return;
    if (this.stats.health >= this.stats.maxHealth) return; // don't waste a charge

    this.stats.potions -= 1;
    const before = this.stats.health;
    this.stats.heal(Math.round(this.stats.maxHealth * POTION_HEAL_FRACTION));
    const healed = Math.round(this.stats.health - before);

    this.potionCooldown = POTION_COOLDOWN;
    this.potionPulseTimer = POTION_PULSE_DURATION;
    this.enemies.notifyPlayerFlask();
    this.triggerScreenFlash(0.12);
    this.playPotionChime();
    this.hud.showToast(`Flask used (+${healed} HP)`);
  }

  /** Soft two-tone chime for flask use (Web Audio, best-effort). */
  private playPotionChime(): void {
    if (this.soundtrack.isMuted()) return;
    try {
      if (!this.audioContext) {
        const Ctor =
          (window as { AudioContext?: typeof AudioContext }).AudioContext ??
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Ctor) return;
        this.audioContext = new Ctor();
      }
      const ctx = this.audioContext;
      if (ctx.state === 'suspended') void ctx.resume();

      const now = ctx.currentTime;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(0.2, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.55);
      gain.connect(ctx.destination);

      const freqs = [880, 1318.5];
      for (let i = 0; i < freqs.length; i++) {
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freqs[i], now + i * 0.09);
        osc.connect(gain);
        osc.start(now + i * 0.09);
        osc.stop(now + i * 0.09 + 0.42);
      }
    } catch {
      // Audio is best-effort.
    }
  }

  // --- Playtest tuning -------------------------------------------------------

  public getTuning(): PlaytestTuning {
    return {
      maxHealth: this.stats.getBaseMaxHealth(),
      maxStamina: this.stats.getBaseMaxStamina(),
      healthRegen: this.stats.getHealthRegen(),
      staminaRegen: this.stats.getStaminaRegen(),
    };
  }

  public setMaxHealth(v: number): void {
    this.stats.setBaseMaxHealth(v);
    this.saveTuning();
  }

  public setMaxStamina(v: number): void {
    this.stats.setBaseMaxStamina(v);
    this.saveTuning();
  }

  public setHealthRegen(v: number): void {
    this.stats.setHealthRegen(v);
    this.saveTuning();
  }

  public setStaminaRegen(v: number): void {
    this.stats.setStaminaRegen(v);
    this.saveTuning();
  }

  public resetStats(): void {
    this.applyTuning({ ...DEFAULT_TUNING });
    this.saveTuning();
  }

  private applyTuning(tuning: PlaytestTuning): void {
    this.stats.setBaseMaxHealth(tuning.maxHealth);
    this.stats.setBaseMaxStamina(tuning.maxStamina);
    this.stats.setHealthRegen(tuning.healthRegen);
    this.stats.setStaminaRegen(tuning.staminaRegen);
  }

  private saveTuning(): void {
    try {
      localStorage.setItem(PLAYTEST_TUNING_KEY, JSON.stringify(this.getTuning()));
    } catch {
      // Storage unavailable.
    }
  }

  private loadTuning(): PlaytestTuning {
    try {
      const raw = localStorage.getItem(PLAYTEST_TUNING_KEY);
      if (!raw) return { ...DEFAULT_TUNING };
      const parsed = JSON.parse(raw) as Partial<PlaytestTuning>;
      return {
        maxHealth: typeof parsed.maxHealth === 'number' ? parsed.maxHealth : DEFAULT_TUNING.maxHealth,
        maxStamina: typeof parsed.maxStamina === 'number' ? parsed.maxStamina : DEFAULT_TUNING.maxStamina,
        healthRegen: typeof parsed.healthRegen === 'number' ? parsed.healthRegen : DEFAULT_TUNING.healthRegen,
        staminaRegen: typeof parsed.staminaRegen === 'number' ? parsed.staminaRegen : DEFAULT_TUNING.staminaRegen,
      };
    } catch {
      return { ...DEFAULT_TUNING };
    }
  }

  // --- Custom PNG assets & level loader --------------------------------------

  public registerCustomPng(asset: CustomPngAsset): void {
    AssetRegistry.registerCustomPng(asset);
  }

  public deleteCustomPng(id: string): void {
    AssetRegistry.removeCustomPng(id);
  }

  public exportLevelJson(): void {
    const data = this.levelManager?.exportLevelData();
    if (!data) return;
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${data.id}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  public loadLevelFromJson(json: string): { ok: boolean; error?: string; id?: string } {
    let parsed: unknown;
    try {
      parsed = JSON.parse(json);
    } catch {
      return { ok: false, error: 'Invalid JSON' };
    }
    if (!this.isLevelData(parsed)) {
      return { ok: false, error: 'Not a valid level file' };
    }
    this.levelManager?.addCustomLevel(parsed);
    this.beginLevelLoad(parsed);
    return { ok: true, id: parsed.id };
  }

  public getCustomLevels(): CustomLevelListItem[] {
    return (this.levelManager?.getCustomLevels() ?? []).map((lvl) => ({
      id: lvl.id,
      name: lvl.name,
    }));
  }

  private isLevelData(value: unknown): value is LevelData {
    if (typeof value !== 'object' || value === null) return false;
    const obj = value as Record<string, unknown>;
    return (
      typeof obj.id === 'string' &&
      typeof obj.terrainBase64 === 'string' &&
      Array.isArray(obj.entities)
    );
  }

  /** WASD/arrow panning across the world while the editor is active. */
  private panEditorCamera(dt: number, state: InputState): void {
    const panSpeed = 16;
    this.camera.position.x += state.moveX * panSpeed * dt;
    this.camera.position.z -= state.moveY * panSpeed * dt;
    const limit = 30;
    this.camera.position.x = THREE.MathUtils.clamp(this.camera.position.x, -limit, limit);
    this.camera.position.z = THREE.MathUtils.clamp(this.camera.position.z, -limit, limit);
    this.camera.lookAt(this.camera.position.x, LOOK_HEIGHT, this.camera.position.z - CAMERA_BACK);
    this.camera.updateMatrixWorld(true);
    this.updateKeyLightShadowCamera(this.camera.position.x, -(this.camera.position.z - CAMERA_BACK));
  }

  private onResize = (): void => {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.25));
    this.renderer.setSize(w, h);
    this.applyViewport();
    this.postProcess.setSize(this.renderer);
    this.resizePlayerReflection();
  };

  public dispose(): void {
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    if (this.levelTransitionRafId !== null) cancelAnimationFrame(this.levelTransitionRafId);
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('pointerdown', this.handleAudioUnlockGesture);
    window.removeEventListener('keydown', this.handleAudioUnlockGesture);
    this.input.dispose();
    this.player3D.dispose();
    this.weapon.dispose();
    this.hud.dispose();
    this.dialogueBox.dispose();
    this.tutorialOverlay.dispose();
    this.inventoryModal.dispose();
    this.startScreen.dispose();
    this.deathScreen.dispose();
    this.victoryScreen.dispose();
    for (const layer of this.layers) {
      layer.dispose();
    }
    this.terrain?.dispose();
    this.terrain = null;
    this.hazardPool.dispose();
    this.postProcess.dispose();
    this.atlas.dispose();
    disposeProceduralNormals();
    this.playerReflectionRT.dispose();
    this.weatherAudio.dispose();
    this.soundtrack.dispose();
    if (this.audioContext) {
      if (this.audioContext.state !== 'closed') {
        void this.audioContext.close().catch(() => {});
      }
      this.audioContext = null;
      this.clangNoiseBuffer = null;
      this.swingNoiseBuffer = null;
    }
    this.renderer.dispose();
  }
}
