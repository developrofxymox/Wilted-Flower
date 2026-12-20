import type { InventorySystem } from '../core/InventorySystem';
import type { ProgressionSystem } from '../core/ProgressionSystem';
import { getItem } from '../data/items';
import { getLevelDefinition, LEVEL_DEFINITIONS } from '../world/LevelDefinitions';
import type { PaletteChannel, PaletteConfig } from '../core/LevelTheme';
import type { CustomPngAsset, CustomPngKind, CustomPngStyle } from '../data/levelTypes';
import {
  formatKeyCode,
  KEYBIND_SPECS,
  mouseButtonToCode,
  type KeybindAction,
  type KeybindMap,
} from '../core/Keybinds';
import {
  getLevelV2Defaults,
  type AsciiStyleMode,
  type CharGlyphMode,
  type FogMode,
  type GrassStyleMode,
  type V2RenderConfig,
  type WaterMode,
} from '../rendering/V2RenderConfig';
import {
  PLAYER_WEAPON_ORDER,
  PLAYER_WEAPONS,
  type PlayerWeaponId,
} from '../rendering/Weapon';
import {
  BODY_PRESET_LABELS,
  BODY_PRESET_ORDER,
  CHARACTER_BODY_PRESETS,
  type BodyHeadVariant,
  type BodyLowerVariant,
  type BodyPresetId,
  type BodyShoulderVariant,
  type CapeFinishMode,
  type CharacterBodyConfig,
} from '../rendering/Characters';
import type { EndingId } from './VictoryScreen';

export type DrawerTab = 'colors' | 'renderer' | 'levels' | 'body' | 'controls';
export type LegacyTab = 'gear' | 'quests' | 'settings' | 'assets';

export interface SettingsBindings {
  getCameraLeanEnabled(): boolean;
  setCameraLeanEnabled(enabled: boolean): void;
  getKeybinds(): KeybindMap;
  setKeybind(action: KeybindAction, code: string): void;
  resetKeybinds(): void;
  setInputSuspended(suspended: boolean): void;
}

export interface WorldBindings {
  getActiveLevelId(): string;
  loadLevel(id: string): void;
  getPalette(): PaletteConfig;
  setPaletteChannel(channel: PaletteChannel, hex: string): void;
  resetPalette(): void;
  getRenderConfig(): V2RenderConfig;
  setRenderConfig(patch: Partial<V2RenderConfig>): void;
  resetRenderConfig(): void;
  isHoldSettingsAcrossLevels(): boolean;
  setHoldSettingsAcrossLevels(hold: boolean): void;
}

export interface PlaytestTuning {
  maxHealth: number;
  maxStamina: number;
  healthRegen: number;
  staminaRegen: number;
}

export interface CustomLevelListItem {
  id: string;
  name: string;
}

export interface ClaimedBoonView {
  name: string;
  description: string;
}

export interface ModalServices {
  getTuning(): PlaytestTuning;
  setMaxHealth(v: number): void;
  setMaxStamina(v: number): void;
  setHealthRegen(v: number): void;
  setStaminaRegen(v: number): void;
  resetStats(): void;
  getEquippedWeaponId(): PlayerWeaponId;
  equipWeapon(id: PlayerWeaponId): void;
  isTorchActive(): boolean;
  toggleTorch(): void;
  getEmberCharges(): number;
  getEmberMaxCharges(): number;
  getClaimedBoons(): ReadonlyArray<ClaimedBoonView>;
  getSealsClaimed(): { readonly l1: boolean; readonly l2: boolean };
  getBossDeathCounts(): Readonly<Record<string, number>>;
  previewEnding(endingId: EndingId): void;
  getRunSeed(): number;
  hasSavedRun(): boolean;
  saveCurrentRun(): boolean;
  clearSavedRun(): void;
  getMusicVolume(): number;
  setMusicVolume(v: number): void;
  getAmbienceVolume(): number;
  setAmbienceVolume(v: number): void;
  isAudioMuted(): boolean;
  setAudioMuted(muted: boolean): void;
  getCustomAssets(): CustomPngAsset[];
  registerPng(asset: CustomPngAsset): void;
  deletePng(id: string): void;
  exportLevel(): void;
  loadLevelFromJson(json: string): { ok: boolean; error?: string };
  getCustomLevels(): CustomLevelListItem[];
  playCustomLevel(id: string): void;
  getBodyConfig(): Readonly<CharacterBodyConfig>;
  setBodyConfig(patch: Partial<CharacterBodyConfig>): Readonly<CharacterBodyConfig>;
  applyBodyPreset(presetId: BodyPresetId): Readonly<CharacterBodyConfig>;
  resetBodyConfig(): Readonly<CharacterBodyConfig>;
  getBodyPreviewYawDeg(): number;
  setBodyPreviewYawDeg(deg: number): void;
  returnToTitle(): void;
  onClose?: () => void;
}

interface V2SliderSpec {
  key: keyof V2RenderConfig;
  label: string;
  min: number;
  max: number;
  step: number;
  digits: number;
  group: 'lighting' | 'fog' | 'flora' | 'ascii';
}

const V2_SLIDERS: ReadonlyArray<V2SliderSpec> = [
  { key: 'keyLightIntensity', label: 'Sun Intensity', min: 0.5, max: 9.0, step: 0.1, digits: 2, group: 'lighting' },
  { key: 'localShadowLift', label: 'Shadow Lift', min: 0.0, max: 0.6, step: 0.02, digits: 2, group: 'lighting' },
  { key: 'contrastBlackPoint', label: 'Black Point', min: 0.0, max: 0.25, step: 0.005, digits: 3, group: 'lighting' },
  { key: 'playerAuraRadius', label: 'Aura Radius', min: 0.5, max: 6.0, step: 0.1, digits: 2, group: 'lighting' },
  { key: 'playerAuraIntensity', label: 'Aura Intensity', min: 0.0, max: 4.0, step: 0.05, digits: 2, group: 'lighting' },
  { key: 'fogOpacity', label: 'Fog Opacity', min: 0.0, max: 1.0, step: 0.02, digits: 2, group: 'fog' },
  { key: 'proximityDecay', label: 'Proximity Decay', min: 0.01, max: 0.5, step: 0.01, digits: 2, group: 'fog' },
  { key: 'outerEdgeDarkening', label: 'Edge Darken', min: 0.0, max: 1.5, step: 0.05, digits: 2, group: 'fog' },
  { key: 'grassFineness', label: 'Grass Fineness', min: 0.6, max: 3.0, step: 0.05, digits: 2, group: 'flora' },
  { key: 'grassPacking', label: 'Grass Packing', min: 1.0, max: 8.0, step: 0.1, digits: 2, group: 'flora' },
  { key: 'windSpeed', label: 'Wind Speed', min: 0.0, max: 2.0, step: 0.05, digits: 2, group: 'flora' },
  { key: 'waterDensity', label: 'Water Density', min: 0.1, max: 1.0, step: 0.05, digits: 2, group: 'flora' },
  { key: 'glyphSmoothing', label: 'Glyph Smooth', min: 0.0, max: 1.0, step: 0.05, digits: 2, group: 'ascii' },
  { key: 'whiteBloomStrength', label: 'Bloom Strength', min: 0.0, max: 2.0, step: 0.05, digits: 2, group: 'ascii' },
  { key: 'whiteBloomThreshold', label: 'Bloom Thresh', min: 0.05, max: 1.0, step: 0.02, digits: 2, group: 'ascii' },
  { key: 'blackBloomStrength', label: 'Shadow Bloom', min: 0.0, max: 1.5, step: 0.05, digits: 2, group: 'ascii' },
  { key: 'blackBloomRadius', label: 'Shadow Radius', min: 0.2, max: 3.0, step: 0.05, digits: 2, group: 'ascii' },
];

interface ArtDirectionSliderSpec {
  key:
    | 'worldExposure'
    | 'shadowBlackCrush'
    | 'chiaroscuroContrast'
    | 'keyLightElevation'
    | 'keyLightAzimuth'
    | 'specularGlint';
  label: string;
  min: number;
  max: number;
  step: number;
  digits: number;
  suffix: string;
}

const ART_DIRECTION_SLIDERS: ReadonlyArray<ArtDirectionSliderSpec> = [
  { key: 'worldExposure', label: 'World Exposure', min: 0.6, max: 2.4, step: 0.05, digits: 2, suffix: 'x' },
  { key: 'shadowBlackCrush', label: 'Shadow Black-Crush', min: 0.0, max: 0.25, step: 0.005, digits: 3, suffix: '' },
  { key: 'chiaroscuroContrast', label: 'Chiaroscuro Contrast', min: 0.8, max: 2.2, step: 0.05, digits: 2, suffix: '' },
  { key: 'keyLightElevation', label: 'Key Light Elevation', min: 14, max: 75, step: 1, digits: 0, suffix: '°' },
  { key: 'keyLightAzimuth', label: 'Key Light Azimuth', min: 0, max: 360, step: 2, digits: 0, suffix: '°' },
  { key: 'specularGlint', label: 'Specular Glint', min: 0.0, max: 1.0, step: 0.05, digits: 2, suffix: '' },
];

const GRASS_STYLE_MODES: ReadonlyArray<{ id: GrassStyleMode; label: string; hint: string }> = [
  { id: 'typographic_strokes', label: '| / \\ Strokes', hint: 'Flat etched | / \\ typographic grass strokes & pinpoint moonlit dew glints' },
  { id: 'blades_3d', label: '3D Blades', hint: 'Classic multi-blade 3D grass strips & o * · wildflowers' },
];

const WEAPON_ASCII_TAGS: Readonly<Record<PlayerWeaponId, string>> = {
  moonlit_blade: '#:',
  sentinel_greatsword: '@%',
  ash_twin_sickles: 'v/',
};

const V2_GROUPS: ReadonlyArray<{ id: V2SliderSpec['group']; title: string }> = [
  { id: 'lighting', title: 'Lighting & Contrast' },
  { id: 'fog', title: 'Fog & Proximity' },
  { id: 'flora', title: 'Flora & Water' },
  { id: 'ascii', title: 'ASCII & Bloom' },
];

interface ColorFieldSpec {
  label: string;
  key: PaletteChannel;
}

const ASCII_STYLE_MODES: ReadonlyArray<{ id: AsciiStyleMode; label: string; hint: string }> = [
  { id: 'classic_fine', label: 'Classic', hint: 'Baseline V2.2 multi-row ASCII look' },
  { id: 'edge_ink', label: 'Edge Ink', hint: '3x3 Sobel directional / \\ | _ contours over lit fill' },
  { id: 'material_ramps', label: 'Materials', hint: 'Surface-routed stone, foliage, wave & character ramps' },
  { id: 'bold_terminal', label: 'Terminal', hint: 'Crisp terminal ink with edges, stepped tones & cell breathing room' },
  { id: 'alphanumeric_ink', label: 'Alpha Ink', hint: 'Rich monospace alphanumeric ramp (rsvczdbpq8BMQ#W@) with world-locked glyph variation' },
];

const COLOR_SECTIONS: ReadonlyArray<{ title: string; fields: ReadonlyArray<ColorFieldSpec> }> = [
  {
    title: 'Sky, Fog & Ground',
    fields: [
      { label: 'Background / Void', key: 'asciiVoidColor' },
      { label: 'Fog / Mist', key: 'fogColor' },
      { label: 'Ground / Floor', key: 'groundColor' },
      { label: 'Road / Path Dirt', key: 'pathColor' },
    ],
  },
  {
    title: 'Lighting',
    fields: [
      { label: 'Key Light / Sun', key: 'sunColor' },
      { label: 'Ambient Light', key: 'ambientColor' },
      { label: 'Hemi Sky', key: 'skyFillColor' },
      { label: 'Hemi Ground', key: 'hemiGroundColor' },
      { label: 'Bloom Tint', key: 'bloomTint' },
      { label: 'Dungeon Torch', key: 'dungeonTorchColor' },
      { label: 'Dungeon Ambient', key: 'dungeonAmbientColor' },
    ],
  },
  {
    title: 'Flora & Grass',
    fields: [
      { label: 'Grass Base', key: 'foliageBase' },
      { label: 'Grass Tip', key: 'foliageTip' },
      { label: 'Wildflower Primary', key: 'flowerColor' },
      { label: 'Wildflower Accent', key: 'flowerAccentColor' },
      { label: 'Tree Foliage', key: 'treeFoliageColor' },
      { label: 'Tree Bark / Trunk', key: 'treeBarkColor' },
    ],
  },
  {
    title: 'Water & Weather',
    fields: [
      { label: 'Water Shallow', key: 'waterColor' },
      { label: 'Water Deep / Edge', key: 'waterDeepColor' },
      { label: 'Weather / Particles', key: 'weatherTintColor' },
    ],
  },
  {
    title: 'Architecture & Stone',
    fields: [
      { label: 'Ruins / Stone', key: 'structureColor' },
      { label: 'Rock / Cliff', key: 'rockColor' },
    ],
  },
];

/**
 * Right-docked, scrollable 4-tab Tuning Drawer (Colors, Renderer V2.2,
 * Levels & Run, Controls) that leaves the live 3D ASCII world visible on the left.
 */
export class InventoryModal {
  private readonly element: HTMLElement;
  private readonly body: HTMLElement;
  private readonly levelBadgeEl: HTMLElement;
  private readonly holdBarEl: HTMLElement;
  private readonly holdCheckEl: HTMLInputElement;
  private readonly holdBadgeEl: HTMLElement;
  private readonly tabButtons: Map<DrawerTab, HTMLButtonElement> = new Map();
  private readonly copyPresetBtn: HTMLButtonElement;
  private readonly inventory: InventorySystem;
  private readonly progression: ProgressionSystem;
  private readonly settings: SettingsBindings;
  private readonly world: WorldBindings;
  private readonly services: ModalServices;

  private activeTab: DrawerTab = 'levels';
  private visible = false;
  private copyResetTimer: number | null = null;
  private listeningAction: KeybindAction | null = null;
  private readonly handleRebindKeyDown = (event: KeyboardEvent): void => {
    if (!this.listeningAction) return;
    event.preventDefault();
    event.stopPropagation();
    const action = this.listeningAction;
    if (event.code !== 'Escape') {
      this.settings.setKeybind(action, event.code);
    }
    this.stopRebindListening();
    this.render();
  };
  private readonly handleRebindPointerDown = (event: PointerEvent): void => {
    if (!this.listeningAction) return;
    event.preventDefault();
    event.stopPropagation();
    const code = mouseButtonToCode(event.button);
    const action = this.listeningAction;
    if (code) {
      this.settings.setKeybind(action, code);
    }
    this.stopRebindListening();
    this.render();
  };
  private readonly handleRebindContextMenu = (event: MouseEvent): void => {
    if (!this.listeningAction) return;
    event.preventDefault();
    event.stopPropagation();
  };

  // PNG importer form state (persists while switching tabs)
  private pendingPngDataUrl = '';
  private pendingPngFileName = '';
  private pendingPngId = '';
  private pendingPngKind: CustomPngKind = 'prop';
  private pendingPngStyle: CustomPngStyle = 'card';
  private pendingPngHeight = 3.5;
  private pendingPngRadius = 1.0;
  private levelStatusMessage = '';

  constructor(
    container: HTMLElement,
    inventory: InventorySystem,
    progression: ProgressionSystem,
    settings: SettingsBindings,
    world: WorldBindings,
    services: ModalServices,
  ) {
    this.inventory = inventory;
    this.progression = progression;
    this.settings = settings;
    this.world = world;
    this.services = services;

    this.element = document.createElement('div');
    this.element.className = 'inventory-modal';
    this.element.hidden = true;

    // Prevent mouse wheel or clicks inside the drawer from zooming/interacting with the 3D canvas.
    this.element.addEventListener('wheel', (e) => {
      e.stopPropagation();
    }, { passive: true });
    this.element.addEventListener('mousedown', (e) => {
      e.stopPropagation();
    });
    this.element.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
    });

    const frame = document.createElement('div');
    frame.className = 'inventory-modal__frame';

    // --- Sticky Header ---
    const stickyHead = document.createElement('div');
    stickyHead.className = 'inventory-modal__sticky-head';

    const header = document.createElement('div');
    header.className = 'inventory-modal__header';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'inventory-modal__title-wrap';

    const title = document.createElement('span');
    title.className = 'inventory-modal__title';
    title.textContent = 'TUNING DRAWER';

    this.levelBadgeEl = document.createElement('span');
    this.levelBadgeEl.className = 'inventory-modal__level-badge';
    this.levelBadgeEl.textContent = '';

    titleWrap.append(title, this.levelBadgeEl);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'inventory-modal__close';
    closeBtn.textContent = 'X';
    closeBtn.title = 'Close drawer (ESC / I)';
    closeBtn.addEventListener('click', () => {
      if (this.services.onClose) {
        this.services.onClose();
      } else {
        this.hide();
      }
    });

    header.append(titleWrap, closeBtn);

    // Always-visible QOL toggle: carry current live palette & V2.2 render settings across level jumps.
    const holdBar = document.createElement('label');
    holdBar.className = 'inventory-modal__hold-bar';
    holdBar.title =
      'When enabled, jumping to another act preserves your current live Colors & Renderer overrides for fast incremental multi-act tuning.';

    const holdCheck = document.createElement('input');
    holdCheck.type = 'checkbox';
    holdCheck.className = 'inventory-modal__hold-check';
    holdCheck.checked = this.world.isHoldSettingsAcrossLevels();

    const holdLabel = document.createElement('span');
    holdLabel.className = 'inventory-modal__hold-label';
    holdLabel.textContent = 'Hold Settings Across Levels';

    const holdBadge = document.createElement('span');
    holdBadge.className = 'inventory-modal__hold-badge';
    holdBadge.textContent = 'HOLDING';

    holdCheck.addEventListener('change', () => {
      this.world.setHoldSettingsAcrossLevels(holdCheck.checked);
      this.syncHoldToggleUi();
    });

    holdBar.append(holdCheck, holdLabel, holdBadge);
    this.holdBarEl = holdBar;
    this.holdCheckEl = holdCheck;
    this.holdBadgeEl = holdBadge;
    this.syncHoldToggleUi();

    const tabs = document.createElement('div');
    tabs.className = 'inventory-modal__tabs';
    tabs.append(
      this.makeTab('levels', 'Loadout'),
      this.makeTab('colors', 'Colors'),
      this.makeTab('renderer', 'Renderer'),
      this.makeTab('body', 'Body'),
      this.makeTab('controls', 'Controls'),
    );

    stickyHead.append(header, holdBar, tabs);

    // --- Scrollable Body ---
    this.body = document.createElement('div');
    this.body.className = 'inventory-modal__body';

    // --- Sticky Footer ---
    const footer = document.createElement('div');
    footer.className = 'inventory-modal__footer';

    this.copyPresetBtn = document.createElement('button');
    this.copyPresetBtn.type = 'button';
    this.copyPresetBtn.className = 'inventory-modal__footer-btn';
    this.copyPresetBtn.textContent = 'Copy Preset';
    this.copyPresetBtn.title = 'Copy active level palette & V2.2 render overrides to clipboard';
    this.copyPresetBtn.addEventListener('click', () => {
      this.copyLevelPreset();
    });

    const resetLevelBtn = document.createElement('button');
    resetLevelBtn.type = 'button';
    resetLevelBtn.className = 'inventory-modal__footer-btn';
    resetLevelBtn.textContent = 'Reset Level';
    resetLevelBtn.title = 'Restore baseline LevelDefinition colors and renderer sliders';
    resetLevelBtn.addEventListener('click', () => {
      this.world.resetRenderConfig();
      this.world.resetPalette();
      this.render();
    });

    const resumeBtn = document.createElement('button');
    resumeBtn.type = 'button';
    resumeBtn.className = 'inventory-modal__footer-btn inventory-modal__footer-btn--primary';
    resumeBtn.textContent = 'Resume';
    resumeBtn.addEventListener('click', () => {
      if (this.services.onClose) {
        this.services.onClose();
      } else {
        this.hide();
      }
    });

    footer.append(this.copyPresetBtn, resetLevelBtn, resumeBtn);

    frame.append(stickyHead, this.body, footer);
    this.element.appendChild(frame);
    container.appendChild(this.element);
  }

  public open(): void {
    this.visible = true;
    this.element.hidden = false;
    this.render();
  }

  public show(): void {
    this.open();
  }

  /** Open the drawer directly to a specific tab (supports legacy tab names). */
  public openTo(tab: DrawerTab | LegacyTab): void {
    this.activeTab = this.mapTabName(tab);
    this.open();
  }

  public close(): void {
    this.stopRebindListening();
    if (this.services.getBodyPreviewYawDeg() !== 0) {
      this.services.setBodyPreviewYawDeg(0);
    }
    this.visible = false;
    this.element.hidden = true;
  }

  public hide(): void {
    this.close();
  }

  public get isOpen(): boolean {
    return this.visible;
  }

  public isVisible(): boolean {
    return this.visible;
  }

  public setTab(tab: DrawerTab | LegacyTab): void {
    this.stopRebindListening();
    this.activeTab = this.mapTabName(tab);
    if (this.visible) this.render();
  }

  public dispose(): void {
    this.stopRebindListening();
    if (this.copyResetTimer !== null) {
      window.clearTimeout(this.copyResetTimer);
      this.copyResetTimer = null;
    }
    this.element.remove();
  }

  private startRebindListening(action: KeybindAction): void {
    this.stopRebindListening();
    this.listeningAction = action;
    this.settings.setInputSuspended(true);
    window.addEventListener('keydown', this.handleRebindKeyDown, true);
    window.addEventListener('pointerdown', this.handleRebindPointerDown, true);
    window.addEventListener('contextmenu', this.handleRebindContextMenu, true);
    this.render();
  }

  private stopRebindListening(): void {
    if (this.listeningAction === null) return;
    this.listeningAction = null;
    window.removeEventListener('keydown', this.handleRebindKeyDown, true);
    window.removeEventListener('pointerdown', this.handleRebindPointerDown, true);
    window.removeEventListener('contextmenu', this.handleRebindContextMenu, true);
    this.settings.setInputSuspended(false);
  }

  private mapTabName(tab: DrawerTab | LegacyTab): DrawerTab {
    if (
      tab === 'colors' ||
      tab === 'renderer' ||
      tab === 'levels' ||
      tab === 'body' ||
      tab === 'controls'
    ) {
      return tab;
    }
    if (tab === 'settings') return 'colors';
    if (tab === 'assets' || tab === 'gear' || tab === 'quests') return 'levels';
    return 'colors';
  }

  private makeTab(id: DrawerTab, label: string): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'inventory-modal__tab';
    btn.textContent = label;
    btn.addEventListener('click', () => {
      this.stopRebindListening();
      this.activeTab = id;
      this.render();
    });
    this.tabButtons.set(id, btn);
    return btn;
  }

  private syncHoldToggleUi(): void {
    const held = this.world.isHoldSettingsAcrossLevels();
    this.holdCheckEl.checked = held;
    this.holdBarEl.classList.toggle('is-holding', held);
    this.holdBadgeEl.hidden = !held;
  }

  private updateHeaderBadge(): void {
    this.syncHoldToggleUi();
    const activeId = this.world.getActiveLevelId();
    const def = getLevelDefinition(activeId);
    if (def) {
      this.levelBadgeEl.textContent = def.name;
      return;
    }
    const custom = this.services.getCustomLevels().find((c) => c.id === activeId);
    this.levelBadgeEl.textContent = custom ? `Custom: ${custom.name}` : activeId;
  }

  private copyLevelPreset(): void {
    const activeId = this.world.getActiveLevelId();
    const palette = this.world.getPalette();
    const cfg = this.world.getRenderConfig();
    const snippet = JSON.stringify(
      {
        levelId: activeId,
        palette,
        renderOverrides: cfg,
      },
      null,
      2,
    );

    const confirm = (): void => {
      this.copyPresetBtn.textContent = 'Copied!';
      if (this.copyResetTimer !== null) {
        window.clearTimeout(this.copyResetTimer);
      }
      this.copyResetTimer = window.setTimeout(() => {
        this.copyPresetBtn.textContent = 'Copy Preset';
        this.copyResetTimer = null;
      }, 1500);
    };

    if (navigator.clipboard && navigator.clipboard.writeText) {
      void navigator.clipboard.writeText(snippet).then(confirm).catch(() => {
        this.fallbackCopyText(snippet);
        confirm();
      });
    } else {
      this.fallbackCopyText(snippet);
      confirm();
    }
  }

  private fallbackCopyText(text: string): void {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
    } catch {
      // Ignore clipboard failure in restricted contexts.
    }
    ta.remove();
  }

  private render(): void {
    this.updateHeaderBadge();
    for (const [id, btn] of this.tabButtons) {
      btn.classList.toggle('is-active', id === this.activeTab);
    }

    this.body.replaceChildren();
    if (this.activeTab === 'colors') {
      this.renderColorsTab();
    } else if (this.activeTab === 'renderer') {
      this.renderRendererTab();
    } else if (this.activeTab === 'levels') {
      this.renderLevelsTab();
    } else if (this.activeTab === 'body') {
      this.renderBodyTab();
    } else {
      this.renderControlsTab();
    }
  }

  // =========================================================================
  // TAB 4: BODY MAKER (5 Modular Presets + Live Proportions + JSON Export)
  // =========================================================================

  private renderBodyTab(): void {
    const wrap = document.createElement('div');
    wrap.className = 'drawer-section';

    const cfg = this.services.getBodyConfig();
    const basePreset = CHARACTER_BODY_PRESETS[cfg.presetId];

    // 1. Preset Selector (5 curated modular body meshes)
    const presetCard = document.createElement('div');
    presetCard.className = 'drawer-card';

    const presetTitle = document.createElement('div');
    presetTitle.className = 'drawer-card__title';
    presetTitle.textContent = 'Body Presets';
    presetCard.appendChild(presetTitle);

    const presetGrid = document.createElement('div');
    presetGrid.className = 'drawer-body-grid';
    for (const presetId of BODY_PRESET_ORDER) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'drawer-segmented__btn';
      btn.classList.toggle('is-active', cfg.presetId === presetId);
      btn.textContent = BODY_PRESET_LABELS[presetId];
      btn.title = `Load ${BODY_PRESET_LABELS[presetId]} modular body mesh live`;
      btn.addEventListener('click', () => {
        this.services.applyBodyPreset(presetId);
        this.render();
      });
      presetGrid.appendChild(btn);
    }
    presetCard.appendChild(presetGrid);
    wrap.appendChild(presetCard);

    // 2. Modular Part Selectors (Head / Helm, Shoulders, Lower Body)
    const partsCard = document.createElement('div');
    partsCard.className = 'drawer-card';

    const partsTitle = document.createElement('div');
    partsTitle.className = 'drawer-card__title';
    partsTitle.textContent = 'Modular Parts';
    partsCard.appendChild(partsTitle);

    const addPartSelector = <T extends string>(
      sublabel: string,
      options: ReadonlyArray<{ id: T; label: string }>,
      current: T,
      onPick: (id: T) => void,
      twoCol = false,
    ): void => {
      const lbl = document.createElement('div');
      lbl.className = 'loadout-sublabel';
      lbl.textContent = sublabel;
      partsCard.appendChild(lbl);

      const grid = document.createElement('div');
      grid.className = twoCol ? 'drawer-body-grid drawer-body-grid--2' : 'drawer-body-grid';
      const btns: Array<{ id: T; btn: HTMLButtonElement }> = [];
      for (const opt of options) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'drawer-segmented__btn';
        btn.classList.toggle('is-active', current === opt.id);
        btn.textContent = opt.label;
        btn.addEventListener('click', () => {
          onPick(opt.id);
          for (const entry of btns) {
            entry.btn.classList.toggle('is-active', entry.id === opt.id);
          }
        });
        btns.push({ id: opt.id, btn });
        grid.appendChild(btn);
      }
      partsCard.appendChild(grid);
    };

    const headOptions: ReadonlyArray<{ id: BodyHeadVariant; label: string }> = [
      { id: 'hood', label: 'Hood' },
      { id: 'greathelm', label: 'Greathelm' },
      { id: 'kasa_hat', label: 'Kasa Hat' },
      { id: 'pointed_cowl', label: 'Pointed Cowl' },
      { id: 'crown', label: 'Crown' },
    ];
    addPartSelector('HEAD / HELM', headOptions, cfg.head, (head) => {
      this.services.setBodyConfig({ head });
    });

    const shoulderOptions: ReadonlyArray<{ id: BodyShoulderVariant; label: string }> = [
      { id: 'none', label: 'None' },
      { id: 'cloak_mantle', label: 'Cloak Mantle' },
      { id: 'broad_pauldrons', label: 'Broad Pauldrons' },
      { id: 'sode_plates', label: 'Sode Plates' },
      { id: 'jagged_shawl', label: 'Jagged Shawl' },
    ];
    addPartSelector('SHOULDERS', shoulderOptions, cfg.shoulders, (shoulders) => {
      this.services.setBodyConfig({ shoulders });
    });

    const lowerOptions: ReadonlyArray<{ id: BodyLowerVariant; label: string }> = [
      { id: 'tunic', label: 'Tunic' },
      { id: 'flowing_cape', label: 'Flowing Cape' },
      { id: 'hakama_skirt', label: 'Hakama Skirt' },
      { id: 'split_robes', label: 'Split Robes' },
    ];
    addPartSelector(
      'LOWER BODY',
      lowerOptions,
      cfg.lowerBody,
      (lowerBody) => {
        this.services.setBodyConfig({ lowerBody });
      },
      true,
    );

    wrap.appendChild(partsCard);

    // 2B. Mixed-Material Lookdev (Cape Finish & Forged-Metal Armor Glyphs)
    const matCard = document.createElement('div');
    matCard.className = 'drawer-card';

    const matTitle = document.createElement('div');
    matTitle.className = 'drawer-card__title';
    matTitle.textContent = 'Materials & Glyphs';
    matCard.appendChild(matTitle);

    const addMatSelector = <T extends string>(
      sublabel: string,
      options: ReadonlyArray<{ id: T; label: string; hint: string }>,
      current: T,
      onPick: (id: T) => void,
      twoCol = false,
    ): void => {
      const lbl = document.createElement('div');
      lbl.className = 'loadout-sublabel';
      lbl.textContent = sublabel;
      matCard.appendChild(lbl);

      const grid = document.createElement('div');
      grid.className = twoCol ? 'drawer-body-grid drawer-body-grid--2' : 'drawer-body-grid';
      const btns: Array<{ id: T; btn: HTMLButtonElement }> = [];
      for (const opt of options) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'drawer-segmented__btn';
        btn.classList.toggle('is-active', current === opt.id);
        btn.textContent = opt.label;
        btn.title = opt.hint;
        btn.addEventListener('click', () => {
          onPick(opt.id);
          for (const entry of btns) {
            entry.btn.classList.toggle('is-active', entry.id === opt.id);
          }
        });
        btns.push({ id: opt.id, btn });
        grid.appendChild(btn);
      }
      matCard.appendChild(grid);
    };

    const capeFinishOptions: ReadonlyArray<{ id: CapeFinishMode; label: string; hint: string }> = [
      {
        id: 'velvet_smooth',
        label: 'Velvet Smooth',
        hint: 'Rich smooth 3D dark-velvet drapery with Fresnel rim sheen and black silhouette halo',
      },
      {
        id: 'woven_knit',
        label: 'ASCII Weave',
        hint: 'Flowing dark ASCII drapery glyphs woven seamlessly over 3D pleated cloth folds',
      },
      {
        id: 'ascii_cloth',
        label: 'ASCII Cloth',
        hint: 'High-contrast full typographic ASCII drapery across cape, hood, stole & surcoat',
      },
    ];
    addMatSelector('CAPE FINISH', capeFinishOptions, cfg.capeFinish, (capeFinish) => {
      this.services.setBodyConfig({ capeFinish });
    });

    const glyphModeOptions: ReadonlyArray<{ id: CharGlyphMode; label: string; hint: string }> = [
      {
        id: 'forged_symbols',
        label: 'Forged Symbols',
        hint: 'Dedicated forged-metal symbol ramp ( .:-/\\()680&%@#) for armor, helms & weapons',
      },
      {
        id: 'alphanumeric',
        label: 'Alphanumeric',
        hint: 'Classic monospace alphanumeric character ramp for armor & weapons',
      },
    ];
    addMatSelector(
      'ARMOR GLYPHS',
      glyphModeOptions,
      cfg.armorGlyphMode,
      (armorGlyphMode) => {
        this.services.setBodyConfig({ armorGlyphMode });
      },
      true,
    );

    wrap.appendChild(matCard);

    // 3. Proportion & Cape Shading Sliders (live preview + double-click reset to active preset default)
    const propCard = document.createElement('div');
    propCard.className = 'drawer-card';

    const propTitle = document.createElement('div');
    propTitle.className = 'drawer-card__title';
    propTitle.textContent = 'Proportions & Cape Drape';
    propCard.appendChild(propTitle);

    const propSliders: ReadonlyArray<{
      key:
        | 'capeFoldDepth'
        | 'velvetRimSheen'
        | 'overallScale'
        | 'shoulderWidth'
        | 'torsoBulk'
        | 'limbThickness'
        | 'cloakLength'
        | 'headScale'
        | 'armorRimBrightness';
      label: string;
      min: number;
      max: number;
      step: number;
      suffix: string;
    }> = [
      { key: 'capeFoldDepth', label: 'Cape Fold Depth', min: 0.40, max: 1.80, step: 0.05, suffix: 'x' },
      { key: 'velvetRimSheen', label: 'Velvet Rim Sheen', min: 0.00, max: 1.00, step: 0.02, suffix: '' },
      { key: 'overallScale', label: 'Overall Scale', min: 0.75, max: 1.50, step: 0.01, suffix: 'x' },
      { key: 'shoulderWidth', label: 'Shoulder Width', min: 0.70, max: 1.60, step: 0.01, suffix: 'x' },
      { key: 'torsoBulk', label: 'Torso Bulk', min: 0.70, max: 1.50, step: 0.01, suffix: 'x' },
      { key: 'limbThickness', label: 'Limb Thickness', min: 0.70, max: 1.50, step: 0.01, suffix: 'x' },
      { key: 'cloakLength', label: 'Cloak Length', min: 0.50, max: 1.60, step: 0.01, suffix: 'x' },
      { key: 'headScale', label: 'Head Scale', min: 0.75, max: 1.35, step: 0.01, suffix: 'x' },
      { key: 'armorRimBrightness', label: 'Armor Rim Bright', min: 0.50, max: 1.40, step: 0.02, suffix: 'x' },
    ];

    const slidersGrid = document.createElement('div');
    slidersGrid.className = 'inventory-modal__v2-grid';

    // Rotate Preview slider (live 360° turnaround while paused; double-click resets to 0°).
    {
      const row = document.createElement('div');
      row.className = 'inventory-modal__stat-slider';
      row.title = 'Spin character 360° live while paused (double-click to reset to 0°)';

      const head = document.createElement('div');
      head.className = 'inventory-modal__stat-slider-head';

      const labelEl = document.createElement('span');
      labelEl.className = 'inventory-modal__stat-slider-label';
      labelEl.textContent = 'Rotate Preview';

      const curDeg = Math.round(this.services.getBodyPreviewYawDeg());
      const valueEl = document.createElement('span');
      valueEl.className = 'inventory-modal__stat-slider-value';
      valueEl.textContent = `${curDeg}°`;

      head.append(labelEl, valueEl);

      const input = document.createElement('input');
      input.type = 'range';
      input.min = '0';
      input.max = '360';
      input.step = '2';
      input.value = String(curDeg);

      input.addEventListener('input', () => {
        const nextDeg = Number(input.value);
        valueEl.textContent = `${Math.round(nextDeg)}°`;
        this.services.setBodyPreviewYawDeg(nextDeg);
      });

      input.addEventListener('dblclick', () => {
        input.value = '0';
        valueEl.textContent = '0°';
        this.services.setBodyPreviewYawDeg(0);
      });

      row.append(head, input);
      slidersGrid.appendChild(row);
    }

    for (const spec of propSliders) {
      const row = document.createElement('div');
      row.className = 'inventory-modal__stat-slider';
      row.title = 'Double-click slider to reset to preset default';

      const head = document.createElement('div');
      head.className = 'inventory-modal__stat-slider-head';

      const labelEl = document.createElement('span');
      labelEl.className = 'inventory-modal__stat-slider-label';
      labelEl.textContent = spec.label;

      const curVal = Number(cfg[spec.key]);
      const valueEl = document.createElement('span');
      valueEl.className = 'inventory-modal__stat-slider-value';
      valueEl.textContent = `${curVal.toFixed(2)}${spec.suffix}`;

      head.append(labelEl, valueEl);

      const input = document.createElement('input');
      input.type = 'range';
      input.min = String(spec.min);
      input.max = String(spec.max);
      input.step = String(spec.step);
      input.value = String(curVal);

      input.addEventListener('input', () => {
        const next = Number(input.value);
        valueEl.textContent = `${next.toFixed(2)}${spec.suffix}`;
        this.services.setBodyConfig({ [spec.key]: next } as Partial<CharacterBodyConfig>);
      });

      input.addEventListener('dblclick', () => {
        const defVal = Number(basePreset[spec.key]);
        input.value = String(defVal);
        valueEl.textContent = `${defVal.toFixed(2)}${spec.suffix}`;
        this.services.setBodyConfig({ [spec.key]: defVal } as Partial<CharacterBodyConfig>);
      });

      row.append(head, input);
      slidersGrid.appendChild(row);
    }
    propCard.appendChild(slidersGrid);
    wrap.appendChild(propCard);

    // 4. Material Tint Pickers (Cape/Cloth, Cape Rim Sheen, Armor/Secondary, Trim/Accent)
    const tintCard = document.createElement('div');
    tintCard.className = 'drawer-card';

    const tintTitle = document.createElement('div');
    tintTitle.className = 'drawer-card__title';
    tintTitle.textContent = 'Material & Cape Tints';
    tintCard.appendChild(tintTitle);

    const tintGrid = document.createElement('div');
    tintGrid.className = 'drawer-color-grid';
    const tintFields: ReadonlyArray<{
      key: 'primaryColor' | 'capeSheenColor' | 'secondaryColor' | 'accentColor';
      label: string;
    }> = [
      { key: 'primaryColor', label: 'Cape / Cloth' },
      { key: 'capeSheenColor', label: 'Cape Rim Sheen' },
      { key: 'secondaryColor', label: 'Armor / Metal' },
      { key: 'accentColor', label: 'Trim / Accent' },
    ];
    for (const field of tintFields) {
      const normalized = normalizeHex(cfg[field.key]) ?? '#888888';
      const item = document.createElement('div');
      item.className = 'drawer-color-item';

      const label = document.createElement('span');
      label.className = 'drawer-color-label';
      label.textContent = field.label;

      const controls = document.createElement('div');
      controls.className = 'drawer-color-controls';

      const swatch = document.createElement('input');
      swatch.type = 'color';
      swatch.className = 'drawer-color-swatch';
      swatch.value = normalized;

      const hexInput = document.createElement('input');
      hexInput.type = 'text';
      hexInput.className = 'drawer-color-hex';
      hexInput.maxLength = 7;
      hexInput.spellcheck = false;
      hexInput.value = normalized;

      const applyTint = (hex: string): void => {
        this.services.setBodyConfig({ [field.key]: hex } as Partial<CharacterBodyConfig>);
      };

      swatch.addEventListener('input', () => {
        const next = swatch.value.toLowerCase();
        hexInput.value = next;
        applyTint(next);
      });

      hexInput.addEventListener('input', () => {
        const parsed = normalizeHex(hexInput.value);
        if (parsed) {
          swatch.value = parsed;
          applyTint(parsed);
        }
      });

      hexInput.addEventListener('blur', () => {
        const parsed = normalizeHex(hexInput.value);
        if (parsed) {
          hexInput.value = parsed;
          swatch.value = parsed;
        } else {
          hexInput.value = swatch.value;
        }
      });

      controls.append(swatch, hexInput);
      item.append(label, controls);
      tintGrid.appendChild(item);
    }
    tintCard.appendChild(tintGrid);
    wrap.appendChild(tintCard);

    // 5. 1-Click JSON Export & Reset
    const actionsCard = document.createElement('div');
    actionsCard.className = 'drawer-card';

    const actionsRow = document.createElement('div');
    actionsRow.className = 'drawer-body-actions';

    const copyBodyBtn = document.createElement('button');
    copyBodyBtn.type = 'button';
    copyBodyBtn.className = 'inventory-modal__footer-btn inventory-modal__footer-btn--primary';
    copyBodyBtn.textContent = 'Copy Body Preset';
    copyBodyBtn.title = 'Copy exact CharacterBodyConfig JSON to clipboard';
    copyBodyBtn.addEventListener('click', () => {
      const json = JSON.stringify(this.services.getBodyConfig(), null, 2);
      const confirm = (): void => {
        copyBodyBtn.textContent = 'Copied Body JSON!';
        copyBodyBtn.classList.add('is-copied');
        window.setTimeout(() => {
          copyBodyBtn.textContent = 'Copy Body Preset';
          copyBodyBtn.classList.remove('is-copied');
        }, 1600);
      };
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        navigator.clipboard.writeText(json).then(confirm).catch(() => {
          this.fallbackCopyText(json);
          confirm();
        });
      } else {
        this.fallbackCopyText(json);
        confirm();
      }
    });

    const resetBodyBtn = document.createElement('button');
    resetBodyBtn.type = 'button';
    resetBodyBtn.className = 'inventory-modal__footer-btn';
    resetBodyBtn.textContent = 'Reset Body';
    resetBodyBtn.title = 'Reset body back to default Traveler Cloak preset';
    resetBodyBtn.addEventListener('click', () => {
      this.services.resetBodyConfig();
      this.render();
    });

    actionsRow.append(copyBodyBtn, resetBodyBtn);
    actionsCard.appendChild(actionsRow);
    wrap.appendChild(actionsCard);

    const tip = document.createElement('p');
    tip.className = 'inventory-modal__settings-note';
    tip.textContent =
      'Updates preview live on your character behind this drawer. Export JSON with Copy Body Preset to paste straight into Characters.ts.';
    wrap.appendChild(tip);

    this.body.appendChild(wrap);
  }

  // =========================================================================
  // TAB 1: COLORS (Live Swatch + Editable Hex Inputs)
  // =========================================================================

  private renderColorsTab(): void {
    const wrap = document.createElement('div');
    wrap.className = 'drawer-section';

    const palette = this.world.getPalette();

    for (const section of COLOR_SECTIONS) {
      const card = document.createElement('div');
      card.className = 'drawer-card';

      const cardTitle = document.createElement('div');
      cardTitle.className = 'drawer-card__title';
      cardTitle.textContent = section.title;
      card.appendChild(cardTitle);

      const grid = document.createElement('div');
      grid.className = 'drawer-color-grid';

      for (const field of section.fields) {
        const currentHex = palette[field.key];
        const normalized = normalizeHex(currentHex) ?? '#888888';

        const item = document.createElement('div');
        item.className = 'drawer-color-item';

        const label = document.createElement('span');
        label.className = 'drawer-color-label';
        label.textContent = field.label;

        const controls = document.createElement('div');
        controls.className = 'drawer-color-controls';

        const swatch = document.createElement('input');
        swatch.type = 'color';
        swatch.className = 'drawer-color-swatch';
        swatch.value = normalized;

        const hexInput = document.createElement('input');
        hexInput.type = 'text';
        hexInput.className = 'drawer-color-hex';
        hexInput.maxLength = 7;
        hexInput.spellcheck = false;
        hexInput.value = normalized;

        const applyColor = (hex: string): void => {
          this.world.setPaletteChannel(field.key, hex);
        };

        const syncSwatch = (): void => {
          const next = swatch.value.toLowerCase();
          hexInput.value = next;
          applyColor(next);
        };
        swatch.addEventListener('input', syncSwatch);
        swatch.addEventListener('change', syncSwatch);

        hexInput.addEventListener('input', () => {
          const parsed = normalizeHex(hexInput.value);
          if (parsed) {
            swatch.value = parsed;
            applyColor(parsed);
          }
        });

        hexInput.addEventListener('blur', () => {
          const parsed = normalizeHex(hexInput.value);
          if (parsed) {
            hexInput.value = parsed;
            swatch.value = parsed;
          } else {
            hexInput.value = swatch.value;
          }
        });

        controls.append(swatch, hexInput);
        item.append(label, controls);
        grid.appendChild(item);
      }

      card.appendChild(grid);
      wrap.appendChild(card);
    }

    const tip = document.createElement('p');
    tip.className = 'inventory-modal__settings-note';
    tip.textContent =
      'Changes preview live behind this drawer. Use Copy Preset below to export tuned colors for LevelDefinitions.ts.';
    wrap.appendChild(tip);

    this.body.appendChild(wrap);
  }

  // =========================================================================
  // TAB 2: RENDERER V2.2 (Grouped Sliders + Double-Click Reset)
  // =========================================================================

  private renderRendererTab(): void {
    const wrap = document.createElement('div');
    wrap.className = 'drawer-section';

    const cfg = this.world.getRenderConfig();
    const levelDefaults = getLevelV2Defaults(this.world.getActiveLevelId());

    // 0. Chiaroscuro & Typographic Art-Direction Levers (top of Renderer V2.2 tab)
    const artCard = document.createElement('div');
    artCard.className = 'drawer-card';

    const artTitle = document.createElement('div');
    artTitle.className = 'drawer-card__title';
    artTitle.textContent = 'Chiaroscuro & Typographic';
    artCard.appendChild(artTitle);

    const grassLabel = document.createElement('div');
    grassLabel.className = 'loadout-sublabel';
    grassLabel.textContent = 'GRASS STYLE';
    artCard.appendChild(grassLabel);

    const grassSegRow = document.createElement('div');
    grassSegRow.className = 'drawer-segmented';
    const grassSegButtons: Array<{ id: GrassStyleMode; btn: HTMLButtonElement }> = [];
    for (const mode of GRASS_STYLE_MODES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'drawer-segmented__btn';
      btn.classList.toggle('is-active', cfg.grassStyleMode === mode.id);
      btn.textContent = mode.label;
      btn.title = mode.hint;
      btn.addEventListener('click', () => {
        this.world.setRenderConfig({ grassStyleMode: mode.id });
        for (const item of grassSegButtons) {
          item.btn.classList.toggle('is-active', item.id === mode.id);
        }
      });
      grassSegButtons.push({ id: mode.id, btn });
      grassSegRow.appendChild(btn);
    }
    artCard.appendChild(grassSegRow);

    const artSlidersGrid = document.createElement('div');
    artSlidersGrid.className = 'inventory-modal__v2-grid';
    for (const spec of ART_DIRECTION_SLIDERS) {
      const row = document.createElement('div');
      row.className = 'inventory-modal__stat-slider';
      row.title = 'Double-click slider to reset to level default';

      const head = document.createElement('div');
      head.className = 'inventory-modal__stat-slider-head';

      const labelEl = document.createElement('span');
      labelEl.className = 'inventory-modal__stat-slider-label';
      labelEl.textContent = spec.label;

      const curVal = Number(cfg[spec.key]);
      const valueEl = document.createElement('span');
      valueEl.className = 'inventory-modal__stat-slider-value';
      valueEl.textContent = `${curVal.toFixed(spec.digits)}${spec.suffix}`;

      head.append(labelEl, valueEl);

      const input = document.createElement('input');
      input.type = 'range';
      input.min = String(spec.min);
      input.max = String(spec.max);
      input.step = String(spec.step);
      input.value = String(curVal);

      input.addEventListener('input', () => {
        const next = Number(input.value);
        valueEl.textContent = `${next.toFixed(spec.digits)}${spec.suffix}`;
        this.world.setRenderConfig({ [spec.key]: next } as Partial<V2RenderConfig>);
      });

      input.addEventListener('dblclick', () => {
        const defVal = Number(levelDefaults[spec.key]);
        input.value = String(defVal);
        valueEl.textContent = `${defVal.toFixed(spec.digits)}${spec.suffix}`;
        this.world.setRenderConfig({ [spec.key]: defVal } as Partial<V2RenderConfig>);
      });

      row.append(head, input);
      artSlidersGrid.appendChild(row);
    }
    artCard.appendChild(artSlidersGrid);
    wrap.appendChild(artCard);

    // 1. Live ASCII Style Mode selector (5-button segmented control + fine-tuning sliders)
    const styleCard = document.createElement('div');
    styleCard.className = 'drawer-card';

    const styleTitle = document.createElement('div');
    styleTitle.className = 'drawer-card__title';
    styleTitle.textContent = 'ASCII Style Mode';
    styleCard.appendChild(styleTitle);

    const segRow = document.createElement('div');
    segRow.className = 'drawer-segmented';
    const segButtons: Array<{ id: AsciiStyleMode; btn: HTMLButtonElement }> = [];
    for (const mode of ASCII_STYLE_MODES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'drawer-segmented__btn';
      btn.classList.toggle('is-active', cfg.asciiStyleMode === mode.id);
      btn.textContent = mode.label;
      btn.title = mode.hint;
      btn.addEventListener('click', () => {
        this.world.setRenderConfig({ asciiStyleMode: mode.id });
        for (const item of segButtons) {
          item.btn.classList.toggle('is-active', item.id === mode.id);
        }
      });
      segButtons.push({ id: mode.id, btn });
      segRow.appendChild(btn);
    }
    styleCard.appendChild(segRow);

    const styleSlidersGrid = document.createElement('div');
    styleSlidersGrid.className = 'inventory-modal__v2-grid';

    // Edge Outline Strength (0.0 – 1.0)
    {
      const row = document.createElement('div');
      row.className = 'inventory-modal__stat-slider';
      row.title = 'Double-click slider to reset to level default';
      const head = document.createElement('div');
      head.className = 'inventory-modal__stat-slider-head';
      const labelEl = document.createElement('span');
      labelEl.className = 'inventory-modal__stat-slider-label';
      labelEl.textContent = 'Edge Strength';
      const valueEl = document.createElement('span');
      valueEl.className = 'inventory-modal__stat-slider-value';
      valueEl.textContent = cfg.asciiEdgeStrength.toFixed(2);
      head.append(labelEl, valueEl);
      const input = document.createElement('input');
      input.type = 'range';
      input.min = '0';
      input.max = '1';
      input.step = '0.05';
      input.value = String(cfg.asciiEdgeStrength);
      input.addEventListener('input', () => {
        const next = Number(input.value);
        valueEl.textContent = next.toFixed(2);
        this.world.setRenderConfig({ asciiEdgeStrength: next });
      });
      input.addEventListener('dblclick', () => {
        const defVal = levelDefaults.asciiEdgeStrength;
        input.value = String(defVal);
        valueEl.textContent = defVal.toFixed(2);
        this.world.setRenderConfig({ asciiEdgeStrength: defVal });
      });
      row.append(head, input);
      styleSlidersGrid.appendChild(row);
    }

    // Tone Banding Steps (0 = Smooth, 4 – 16 = stepped ink bands)
    {
      const toSlider = (steps: number): number => (steps < 4 ? 3 : Math.min(16, Math.round(steps)));
      const fromSlider = (raw: number): number => (raw <= 3 ? 0 : Math.min(16, Math.round(raw)));
      const formatSteps = (steps: number): string => (steps < 4 ? 'Smooth' : `${Math.round(steps)}`);

      const row = document.createElement('div');
      row.className = 'inventory-modal__stat-slider';
      row.title = '0 = Smooth, 4–16 = Stepped Ink Bands (double-click to reset)';
      const head = document.createElement('div');
      head.className = 'inventory-modal__stat-slider-head';
      const labelEl = document.createElement('span');
      labelEl.className = 'inventory-modal__stat-slider-label';
      labelEl.textContent = 'Tone Banding';
      const valueEl = document.createElement('span');
      valueEl.className = 'inventory-modal__stat-slider-value';
      valueEl.textContent = formatSteps(cfg.asciiToneSteps);
      head.append(labelEl, valueEl);
      const input = document.createElement('input');
      input.type = 'range';
      input.min = '3';
      input.max = '16';
      input.step = '1';
      input.value = String(toSlider(cfg.asciiToneSteps));
      input.addEventListener('input', () => {
        const nextSteps = fromSlider(Number(input.value));
        valueEl.textContent = formatSteps(nextSteps);
        this.world.setRenderConfig({ asciiToneSteps: nextSteps });
      });
      input.addEventListener('dblclick', () => {
        const defSteps = levelDefaults.asciiToneSteps;
        input.value = String(toSlider(defSteps));
        valueEl.textContent = formatSteps(defSteps);
        this.world.setRenderConfig({ asciiToneSteps: defSteps });
      });
      row.append(head, input);
      styleSlidersGrid.appendChild(row);
    }

    // Glyph Jitter (0.0 – 0.30, world-locked per-cell luminance variation for Alpha Ink)
    {
      const row = document.createElement('div');
      row.className = 'inventory-modal__stat-slider';
      row.title = 'World-locked per-cell glyph variation (double-click to reset)';
      const head = document.createElement('div');
      head.className = 'inventory-modal__stat-slider-head';
      const labelEl = document.createElement('span');
      labelEl.className = 'inventory-modal__stat-slider-label';
      labelEl.textContent = 'Glyph Jitter';
      const valueEl = document.createElement('span');
      valueEl.className = 'inventory-modal__stat-slider-value';
      valueEl.textContent = cfg.asciiGlyphJitter.toFixed(2);
      head.append(labelEl, valueEl);
      const input = document.createElement('input');
      input.type = 'range';
      input.min = '0';
      input.max = '0.30';
      input.step = '0.01';
      input.value = String(cfg.asciiGlyphJitter);
      input.addEventListener('input', () => {
        const next = Number(input.value);
        valueEl.textContent = next.toFixed(2);
        this.world.setRenderConfig({ asciiGlyphJitter: next });
      });
      input.addEventListener('dblclick', () => {
        const defVal = levelDefaults.asciiGlyphJitter;
        input.value = String(defVal);
        valueEl.textContent = defVal.toFixed(2);
        this.world.setRenderConfig({ asciiGlyphJitter: defVal });
      });
      row.append(head, input);
      styleSlidersGrid.appendChild(row);
    }

    // Cell Scale / Density (0.85 – 1.85)
    {
      const row = document.createElement('div');
      row.className = 'inventory-modal__stat-slider';
      row.title = 'Double-click slider to reset to level default';
      const head = document.createElement('div');
      head.className = 'inventory-modal__stat-slider-head';
      const labelEl = document.createElement('span');
      labelEl.className = 'inventory-modal__stat-slider-label';
      labelEl.textContent = 'Cell Scale';
      const valueEl = document.createElement('span');
      valueEl.className = 'inventory-modal__stat-slider-value';
      valueEl.textContent = `${cfg.asciiCellScale.toFixed(2)}x`;
      head.append(labelEl, valueEl);
      const input = document.createElement('input');
      input.type = 'range';
      input.min = '0.85';
      input.max = '1.85';
      input.step = '0.05';
      input.value = String(cfg.asciiCellScale);
      input.addEventListener('input', () => {
        const next = Number(input.value);
        valueEl.textContent = `${next.toFixed(2)}x`;
        this.world.setRenderConfig({ asciiCellScale: next });
      });
      input.addEventListener('dblclick', () => {
        const defVal = levelDefaults.asciiCellScale;
        input.value = String(defVal);
        valueEl.textContent = `${defVal.toFixed(2)}x`;
        this.world.setRenderConfig({ asciiCellScale: defVal });
      });
      row.append(head, input);
      styleSlidersGrid.appendChild(row);
    }

    styleCard.appendChild(styleSlidersGrid);

    // Unified ASCII Trees & Grass toggle (routes grass, wildflowers & spire trees through the monospace grid)
    {
      let unifiedOn = cfg.asciiUnifiedFoliage;
      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = 'inventory-modal__toggle';
      toggleBtn.title = 'Route grass blades, wildflowers & spire pine canopies through the unified monospace ASCII grid';
      const labelSpan = document.createElement('span');
      labelSpan.className = 'inventory-modal__toggle-label';
      labelSpan.textContent = 'Unified ASCII Trees & Grass';
      const stateSpan = document.createElement('span');
      stateSpan.className = `inventory-modal__toggle-state ${unifiedOn ? 'is-on' : 'is-off'}`;
      stateSpan.textContent = unifiedOn ? 'ON' : 'OFF';
      toggleBtn.append(labelSpan, stateSpan);
      toggleBtn.addEventListener('click', () => {
        unifiedOn = !unifiedOn;
        stateSpan.textContent = unifiedOn ? 'ON' : 'OFF';
        stateSpan.classList.toggle('is-on', unifiedOn);
        stateSpan.classList.toggle('is-off', !unifiedOn);
        this.world.setRenderConfig({ asciiUnifiedFoliage: unifiedOn });
      });
      styleCard.appendChild(toggleBtn);
    }

    wrap.appendChild(styleCard);

    // Atmosphere mode selects card
    const modeCard = document.createElement('div');
    modeCard.className = 'drawer-card';

    const modeTitle = document.createElement('div');
    modeTitle.className = 'drawer-card__title';
    modeTitle.textContent = 'Atmosphere Modes';
    modeCard.appendChild(modeTitle);

    const selectsRow = document.createElement('div');
    selectsRow.className = 'inventory-modal__v2-selects';

    const fogWrap = document.createElement('div');
    fogWrap.className = 'inventory-modal__field-row';
    const fogLabel = document.createElement('span');
    fogLabel.className = 'inventory-modal__field-label';
    fogLabel.textContent = 'Fog';
    const fogSelect = document.createElement('select');
    const fogOptions: ReadonlyArray<{ v: FogMode; label: string }> = [
      { v: 'micro-ascii', label: 'Micro ASCII' },
      { v: 'fine-ascii', label: 'Fine ASCII' },
      { v: 'smooth', label: 'Smooth' },
    ];
    for (const o of fogOptions) {
      const opt = document.createElement('option');
      opt.value = o.v;
      opt.textContent = o.label;
      opt.selected = cfg.fogMode === o.v;
      fogSelect.appendChild(opt);
    }
    fogSelect.addEventListener('change', () => {
      this.world.setRenderConfig({ fogMode: fogSelect.value as FogMode });
    });
    fogWrap.append(fogLabel, fogSelect);

    const waterWrap = document.createElement('div');
    waterWrap.className = 'inventory-modal__field-row';
    const waterLabel = document.createElement('span');
    waterLabel.className = 'inventory-modal__field-label';
    waterLabel.textContent = 'Water';
    const waterSelect = document.createElement('select');
    const waterOptions: ReadonlyArray<{ v: WaterMode; label: string }> = [
      { v: 'true-ascii', label: 'True ASCII' },
      { v: 'hybrid', label: 'Hybrid' },
    ];
    for (const o of waterOptions) {
      const opt = document.createElement('option');
      opt.value = o.v;
      opt.textContent = o.label;
      opt.selected = cfg.waterMode === o.v;
      waterSelect.appendChild(opt);
    }
    waterSelect.addEventListener('change', () => {
      this.world.setRenderConfig({ waterMode: waterSelect.value as WaterMode });
    });
    waterWrap.append(waterLabel, waterSelect);

    selectsRow.append(fogWrap, waterWrap);
    modeCard.appendChild(selectsRow);
    wrap.appendChild(modeCard);

    // Grouped slider cards
    for (const group of V2_GROUPS) {
      const card = document.createElement('div');
      card.className = 'drawer-card';

      const cardTitle = document.createElement('div');
      cardTitle.className = 'drawer-card__title';
      cardTitle.textContent = group.title;
      card.appendChild(cardTitle);

      const grid = document.createElement('div');
      grid.className = 'inventory-modal__v2-grid';

      for (const spec of V2_SLIDERS) {
        if (spec.group !== group.id) continue;

        const row = document.createElement('div');
        row.className = 'inventory-modal__stat-slider';
        row.title = 'Double-click slider to reset to level default';

        const head = document.createElement('div');
        head.className = 'inventory-modal__stat-slider-head';

        const labelEl = document.createElement('span');
        labelEl.className = 'inventory-modal__stat-slider-label';
        labelEl.textContent = spec.label;

        const curVal = Number(cfg[spec.key]);
        const valueEl = document.createElement('span');
        valueEl.className = 'inventory-modal__stat-slider-value';
        valueEl.textContent = curVal.toFixed(spec.digits);

        head.append(labelEl, valueEl);

        const input = document.createElement('input');
        input.type = 'range';
        input.min = String(spec.min);
        input.max = String(spec.max);
        input.step = String(spec.step);
        input.value = String(curVal);

        input.addEventListener('input', () => {
          const next = Number(input.value);
          valueEl.textContent = next.toFixed(spec.digits);
          this.world.setRenderConfig({ [spec.key]: next } as Partial<V2RenderConfig>);
        });

        input.addEventListener('dblclick', () => {
          const defVal = Number(levelDefaults[spec.key]);
          input.value = String(defVal);
          valueEl.textContent = defVal.toFixed(spec.digits);
          this.world.setRenderConfig({ [spec.key]: defVal } as Partial<V2RenderConfig>);
        });

        row.append(head, input);
        grid.appendChild(row);
      }

      card.appendChild(grid);
      wrap.appendChild(card);
    }

    const note = document.createElement('p');
    note.className = 'inventory-modal__settings-note';
    note.textContent = 'Double-click any slider to reset it to this level’s default.';
    wrap.appendChild(note);

    this.body.appendChild(wrap);
  }

  // =========================================================================
  // TAB 3: LEVELS & RUN (Level Jump, Gear & Quests, PNG/JSON Assets, Title)
  // =========================================================================

  private renderLevelsTab(): void {
    const wrap = document.createElement('div');
    wrap.className = 'drawer-section';

    // 0. Arsenal & Loadout (Main Hand, Off-Hand Torch, Ranged Ember Lance)
    const loadoutCard = document.createElement('div');
    loadoutCard.className = 'drawer-card';
    const loadoutTitle = document.createElement('div');
    loadoutTitle.className = 'drawer-card__title';
    loadoutTitle.textContent = 'Arsenal & Loadout';
    loadoutCard.appendChild(loadoutTitle);

    const binds = this.settings.getKeybinds();
    const activeWeaponId = this.services.getEquippedWeaponId();
    const torchOn = this.services.isTorchActive();
    const emberCharges = this.services.getEmberCharges();
    const emberMax = this.services.getEmberMaxCharges();

    // Main Hand — 3 clickable weapon cards
    const mhLabel = document.createElement('div');
    mhLabel.className = 'loadout-sublabel';
    mhLabel.textContent = 'MAIN HAND';
    loadoutCard.appendChild(mhLabel);

    const weaponList = document.createElement('div');
    weaponList.className = 'loadout-card-list';
    for (const id of PLAYER_WEAPON_ORDER) {
      const spec = PLAYER_WEAPONS[id];
      const isEquipped = id === activeWeaponId;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `loadout-card${isEquipped ? ' is-equipped' : ''}`;
      btn.style.setProperty('--weapon-accent', spec.accentCss);
      btn.innerHTML =
        `<div class="loadout-card__head">` +
        `<span class="loadout-card__name"><span class="loadout-card__ascii">${WEAPON_ASCII_TAGS[id]}</span>${spec.name}</span>` +
        `<span class="loadout-card__badge">${isEquipped ? 'EQUIPPED' : spec.gripLabel}</span>` +
        `</div>` +
        `<div class="loadout-card__tags">` +
        `<span class="loadout-tag">${spec.speedTag}</span>` +
        `<span class="loadout-tag">${spec.reachTag}</span>` +
        `<span class="loadout-tag">${spec.damageTag}</span>` +
        `</div>` +
        `<div class="loadout-card__desc">${spec.description}</div>`;
      btn.addEventListener('click', () => {
        this.services.equipWeapon(id);
        this.render();
      });
      weaponList.appendChild(btn);
    }
    loadoutCard.appendChild(weaponList);

    // Off-Hand — Handheld Torch [T] toggle card
    const ohLabel = document.createElement('div');
    ohLabel.className = 'loadout-sublabel';
    ohLabel.textContent = 'OFF-HAND';
    loadoutCard.appendChild(ohLabel);

    const torchKey = formatKeyCode(binds.torch);
    const torchBtn = document.createElement('button');
    torchBtn.type = 'button';
    torchBtn.className = `loadout-card loadout-card--torch${torchOn ? ' is-lit' : ''}`;
    torchBtn.innerHTML =
      `<div class="loadout-card__head">` +
      `<span class="loadout-card__name"><span class="loadout-card__ascii loadout-card__ascii--torch">*</span>Handheld Torch [${torchKey}]</span>` +
      `<span class="loadout-card__badge">${torchOn ? 'LIT · WARM LIGHT' : 'STOWED'}</span>` +
      `</div>` +
      `<div class="loadout-card__desc">Casts flickering amber light across ruins, grass & crypts. Auto-swaps to Moonlit Blade from 2H/Dual and restores on stow.</div>`;
    torchBtn.addEventListener('click', () => {
      this.services.toggleTorch();
      this.render();
    });
    loadoutCard.appendChild(torchBtn);

    // Ranged — Ember Lance [Q] quick-reference card
    const rangedLabel = document.createElement('div');
    rangedLabel.className = 'loadout-sublabel';
    rangedLabel.textContent = 'RANGED ABILITY';
    loadoutCard.appendChild(rangedLabel);

    const lanceKey = formatKeyCode(binds.radiant);
    const fullEmber = Math.floor(emberCharges + 1e-4);
    let pipHtml = '';
    for (let i = 0; i < emberMax; i++) {
      const cls = i < fullEmber ? 'is-filled' : i === fullEmber && emberCharges - fullEmber >= 0.25 ? 'is-partial' : '';
      pipHtml += `<span class="hud-ember-pip ${cls}"></span>`;
    }
    const lanceCard = document.createElement('div');
    lanceCard.className = 'loadout-card loadout-card--ranged';
    lanceCard.innerHTML =
      `<div class="loadout-card__head">` +
      `<span class="loadout-card__name"><span class="loadout-card__ascii loadout-card__ascii--ember">&gt;&gt;</span>Ember Lance [${lanceKey}]</span>` +
      `<span class="loadout-card__ember-pips">${pipHtml}<span class="loadout-card__badge">${fullEmber}/${emberMax}</span></span>` +
      `</div>` +
      `<div class="loadout-card__desc">3 solar-cyan lance charges. Refills +0.35 on melee hit, +1.0 on Parry, and full at Ember Braziers. Shatters clones in 1 hit & damages Sun-Banners.</div>`;
    loadoutCard.appendChild(lanceCard);

    // Active Run Boons (if any claimed)
    const boons = this.services.getClaimedBoons();
    if (boons.length > 0) {
      const boonLabel = document.createElement('div');
      boonLabel.className = 'loadout-sublabel';
      boonLabel.textContent = `ACTIVE RUN BOONS (${boons.length})`;
      loadoutCard.appendChild(boonLabel);
      const boonList = document.createElement('div');
      boonList.className = 'loadout-boon-list';
      for (const b of boons) {
        const pill = document.createElement('div');
        pill.className = 'loadout-boon-pill';
        pill.innerHTML = `<strong>${b.name}</strong><span>${b.description}</span>`;
        boonList.appendChild(pill);
      }
      loadoutCard.appendChild(boonList);
    }

    wrap.appendChild(loadoutCard);

    // 0B. Ending Progress & Dev Preview Readout (Seals, Per-Boss Deaths, Ending I/II/III Preview)
    const endingCard = document.createElement('div');
    endingCard.className = 'drawer-card';
    const endingTitle = document.createElement('div');
    endingTitle.className = 'drawer-card__title';
    endingTitle.textContent = 'Ending Progress';
    endingCard.appendChild(endingTitle);

    const seals = this.services.getSealsClaimed();
    const deaths = this.services.getBossDeathCounts();

    const sealsLabel = document.createElement('div');
    sealsLabel.className = 'loadout-sublabel';
    sealsLabel.textContent = `DUNGEON SEALS (${(seals.l1 ? 1 : 0) + (seals.l2 ? 1 : 0)}/2 · ENDING II)`;
    endingCard.appendChild(sealsLabel);

    const sealsRow = document.createElement('div');
    sealsRow.className = 'ending-seals-row';
    sealsRow.innerHTML =
      `<div class="ending-seal-chip${seals.l1 ? ' is-claimed' : ''}">` +
      `<span>${seals.l1 ? '[x]' : '[ ]'}</span><span>L1: Frostbound Seed</span>` +
      `</div>` +
      `<div class="ending-seal-chip${seals.l2 ? ' is-claimed' : ''}">` +
      `<span>${seals.l2 ? '[x]' : '[ ]'}</span><span>L2: Waking Root</span>` +
      `</div>`;
    endingCard.appendChild(sealsRow);

    const deathsLabel = document.createElement('div');
    deathsLabel.className = 'loadout-sublabel';
    deathsLabel.textContent = 'BOSS DEATHS (2+ EACH · ENDING III)';
    endingCard.appendChild(deathsLabel);

    const deathsLine = document.createElement('div');
    deathsLine.className = 'ending-deaths-line';
    const d1 = deaths.act1_hollow ?? 0;
    const d2 = deaths.act2_orchard ?? 0;
    const d3 = deaths.act3_wheatfield ?? 0;
    const d4 = deaths.act4_colonnade ?? 0;
    const d5 = deaths.act5_citadel ?? 0;
    deathsLine.textContent = `L1: ${d1} | L2: ${d2} | L3: ${d3} | L4: ${d4} | L5: ${d5}`;
    endingCard.appendChild(deathsLine);

    const previewLabel = document.createElement('div');
    previewLabel.className = 'loadout-sublabel';
    previewLabel.textContent = 'PREVIEW ENDINGS (DEV)';
    endingCard.appendChild(previewLabel);

    const previewRow = document.createElement('div');
    previewRow.className = 'ending-preview-row';
    const previews: ReadonlyArray<{ id: EndingId; label: string }> = [
      { id: 'noon_restored', label: 'Ending I' },
      { id: 'first_seed', label: 'Ending II' },
      { id: 'bearer_of_the_wilt', label: 'Ending III' },
    ];
    for (const p of previews) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ending-preview-btn';
      btn.textContent = p.label;
      btn.addEventListener('click', () => {
        this.services.previewEnding(p.id);
      });
      previewRow.appendChild(btn);
    }
    endingCard.appendChild(previewRow);
    wrap.appendChild(endingCard);

    // 0D. Run Seed & Save System
    const saveCard = document.createElement('div');
    saveCard.className = 'drawer-card';
    const saveTitle = document.createElement('div');
    saveTitle.className = 'drawer-card__title';
    const seedHex = (this.services.getRunSeed() & 0xffff).toString(16).toUpperCase().padStart(4, '0');
    saveTitle.textContent = `Run Save · Seed #${seedHex}`;
    saveCard.appendChild(saveTitle);

    const saveRow = document.createElement('div');
    saveRow.className = 'ending-preview-row';

    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'ending-preview-btn';
    saveBtn.textContent = this.services.hasSavedRun() ? 'Save Run (Overwrite)' : 'Save Run';
    saveBtn.addEventListener('click', () => {
      this.services.saveCurrentRun();
      this.render();
    });
    saveRow.appendChild(saveBtn);

    if (this.services.hasSavedRun()) {
      const clearBtn = document.createElement('button');
      clearBtn.type = 'button';
      clearBtn.className = 'ending-preview-btn';
      clearBtn.textContent = 'Clear Save';
      clearBtn.addEventListener('click', () => {
        this.services.clearSavedRun();
        this.render();
      });
      saveRow.appendChild(clearBtn);
    }
    saveCard.appendChild(saveRow);
    wrap.appendChild(saveCard);

    // 1. Quick 1-5 Level Jump
    const levelCard = document.createElement('div');
    levelCard.className = 'drawer-card';
    const levelTitle = document.createElement('div');
    levelTitle.className = 'drawer-card__title';
    levelTitle.textContent = 'Level Select';
    levelCard.appendChild(levelTitle);

    const activeId = this.world.getActiveLevelId();
    const levelRow = document.createElement('div');
    levelRow.className = 'inventory-modal__level-row';

    for (const def of LEVEL_DEFINITIONS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'inventory-modal__level';
      btn.classList.toggle('is-active', def.id === activeId);
      btn.textContent = def.id === 'test_lvl1' ? 'TESTLVL1' : def.name;
      btn.title = def.name;
      btn.addEventListener('click', () => {
        if (def.id !== this.world.getActiveLevelId()) {
          this.world.loadLevel(def.id);
          this.render();
        }
      });
      levelRow.appendChild(btn);
    }

    for (const custom of this.services.getCustomLevels()) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'inventory-modal__level';
      btn.classList.toggle('is-active', custom.id === activeId);
      btn.textContent = `Custom: ${custom.name}`;
      btn.addEventListener('click', () => {
        if (custom.id !== this.world.getActiveLevelId()) {
          this.services.playCustomLevel(custom.id);
          this.render();
        }
      });
      levelRow.appendChild(btn);
    }

    levelCard.appendChild(levelRow);
    wrap.appendChild(levelCard);

    // 2. Run Gear & Stats
    const gearCard = document.createElement('div');
    gearCard.className = 'drawer-card';
    const gearTitle = document.createElement('div');
    gearTitle.className = 'drawer-card__title';
    gearTitle.textContent = 'Run Gear & Stats';
    gearCard.appendChild(gearTitle);

    const totals = this.inventory.getCombatStats();
    const activeWeaponSpec = PLAYER_WEAPONS[activeWeaponId];
    const statsBar = document.createElement('div');
    statsBar.className = 'inventory-modal__stats';
    statsBar.append(
      this.statCell('ATK', Math.round(20 * activeWeaponSpec.damageMult)),
      this.statCell('DEF', `${Math.round(totals.damageReduction * 100)}%`),
      this.statCell('HP+', totals.bonusMaxHp),
      this.statCell('STM+', totals.bonusMaxStamina),
      this.statCell('SPD', `${Math.round(totals.speedMultiplier * 100)}%`),
    );
    gearCard.appendChild(statsBar);

    const armor = this.inventory.equippedArmor;
    const equippedRows: ReadonlyArray<{ label: string; name: string; desc: string }> = [
      { label: 'WEAPON', name: activeWeaponSpec.name, desc: activeWeaponSpec.description },
      { label: 'ARMOR', name: armor.name, desc: armor.description },
    ];
    for (const eq of equippedRows) {
      const row = document.createElement('div');
      row.className = 'inventory-modal__slot';
      row.innerHTML =
        `<div class="inventory-modal__slot-label">${eq.label}</div>` +
        `<div class="inventory-modal__slot-card">` +
        `<span class="inventory-modal__slot-name">${eq.name}</span>` +
        `<span class="inventory-modal__slot-desc">${eq.desc}</span>` +
        `</div>`;
      gearCard.appendChild(row);
    }

    if (this.inventory.bag.length > 0) {
      const bagHeader = document.createElement('div');
      bagHeader.className = 'inventory-modal__slot-label';
      bagHeader.textContent = `BAG (${this.inventory.bag.length})`;
      gearCard.appendChild(bagHeader);

      for (const itemId of this.inventory.bag) {
        const item = getItem(itemId);
        if (!item) continue;
        const card = document.createElement('div');
        card.className = 'inventory-modal__item';
        card.style.cursor = 'pointer';
        card.title = 'Click to equip';
        card.innerHTML =
          `<span class="inventory-modal__item-name">${item.name}</span>` +
          `<span class="inventory-modal__item-desc">${item.description}</span>`;
        card.addEventListener('click', () => {
          this.inventory.equip(itemId);
          this.render();
        });
        gearCard.appendChild(card);
      }
    }
    wrap.appendChild(gearCard);

    // 3. Quests & Alignment
    const questCard = document.createElement('div');
    questCard.className = 'drawer-card';
    const questTitle = document.createElement('div');
    questTitle.className = 'drawer-card__title';
    questTitle.textContent = 'Quest & Alignment';
    questCard.appendChild(questTitle);

    const stage = this.progression.questStage;
    const qHead = document.createElement('div');
    qHead.className = 'inventory-modal__quest-title';
    qHead.innerHTML =
      `<span>The Tainted Catch</span>` +
      `<span class="inventory-modal__quest-state">${stage === 'completed' ? 'COMPLETE' : 'ACTIVE'}</span>`;
    questCard.appendChild(qHead);

    const qNote = document.createElement('div');
    qNote.className = 'inventory-modal__quest-note';
    qNote.textContent = `Alignment: Corruption ${this.progression.corruption} · Virtue ${this.progression.virtue}`;
    questCard.appendChild(qNote);

    const steps: ReadonlyArray<{ text: string; done: boolean }> = [
      {
        text: 'Clear the alley ambush',
        done: stage !== 'alley_ambush',
      },
      {
        text: 'Speak with the dock survivors',
        done: stage === 'assault_castle' || stage === 'completed',
      },
      {
        text: 'Assault the ruin courtyard',
        done: stage === 'completed',
      },
    ];
    const list = document.createElement('ul');
    list.className = 'inventory-modal__steps';
    for (const step of steps) {
      const li = document.createElement('li');
      li.className = `inventory-modal__step ${step.done ? 'is-done' : 'is-pending'}`;
      li.textContent = step.text;
      list.appendChild(li);
    }
    questCard.appendChild(list);
    wrap.appendChild(questCard);

    // 4. PNG-to-Asset Importer & Level JSON
    this.appendAssetsAndLevelJson(wrap);

    // 5. Return to Title
    const titleBtn = document.createElement('button');
    titleBtn.type = 'button';
    titleBtn.className = 'inventory-modal__action';
    titleBtn.textContent = 'Return to Title Screen';
    titleBtn.addEventListener('click', () => {
      this.services.returnToTitle();
    });
    wrap.appendChild(titleBtn);

    this.body.appendChild(wrap);
  }

  private appendAssetsAndLevelJson(wrap: HTMLElement): void {
    const importCard = document.createElement('div');
    importCard.className = 'drawer-card';

    const importTitle = document.createElement('div');
    importTitle.className = 'drawer-card__title';
    importTitle.textContent = 'PNG-to-Asset Importer';
    importCard.appendChild(importTitle);

    const fileRow = document.createElement('div');
    fileRow.className = 'inventory-modal__file-row';

    const fileLabel = document.createElement('label');
    fileLabel.className = 'inventory-modal__file-label';
    fileLabel.textContent = this.pendingPngFileName
      ? `File: ${this.pendingPngFileName}`
      : 'Choose PNG...';
    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = 'image/png,image/webp,image/jpeg';
    fileInput.addEventListener('change', () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          this.pendingPngDataUrl = reader.result;
          this.pendingPngFileName = file.name;
          if (!this.pendingPngId) {
            this.pendingPngId = file.name
              .replace(/\.[^.]+$/, '')
              .toLowerCase()
              .replace(/[^a-z0-9_]+/g, '_')
              .replace(/^_+|_+$/g, '');
          }
          this.render();
        }
      };
      reader.readAsDataURL(file);
    });
    fileLabel.appendChild(fileInput);
    fileRow.appendChild(fileLabel);

    if (this.pendingPngDataUrl) {
      const thumb = document.createElement('img');
      thumb.className = 'inventory-modal__file-thumb';
      thumb.src = this.pendingPngDataUrl;
      thumb.alt = 'PNG preview';
      fileRow.appendChild(thumb);
    }
    importCard.appendChild(fileRow);

    const idRow = document.createElement('div');
    idRow.className = 'inventory-modal__field-row';
    const idLabel = document.createElement('span');
    idLabel.className = 'inventory-modal__field-label';
    idLabel.textContent = 'Asset ID';
    const idInput = document.createElement('input');
    idInput.type = 'text';
    idInput.className = 'inventory-modal__hex';
    idInput.placeholder = 'e.g. gothic_statue';
    idInput.value = this.pendingPngId;
    idInput.addEventListener('input', () => {
      this.pendingPngId = idInput.value;
    });
    idRow.append(idLabel, idInput);
    importCard.appendChild(idRow);

    const kindRow = document.createElement('div');
    kindRow.className = 'inventory-modal__field-row';
    const kindLabel = document.createElement('span');
    kindLabel.className = 'inventory-modal__field-label';
    kindLabel.textContent = 'Kind';
    const kindSelect = document.createElement('select');
    const kinds: Array<{ v: CustomPngKind; label: string }> = [
      { v: 'prop', label: 'Prop' },
      { v: 'building', label: 'Building / Ruin' },
      { v: 'npc', label: 'NPC' },
    ];
    for (const k of kinds) {
      const opt = document.createElement('option');
      opt.value = k.v;
      opt.textContent = k.label;
      opt.selected = this.pendingPngKind === k.v;
      kindSelect.appendChild(opt);
    }
    kindSelect.addEventListener('change', () => {
      this.pendingPngKind = kindSelect.value as CustomPngKind;
    });
    kindRow.append(kindLabel, kindSelect);
    importCard.appendChild(kindRow);

    const styleRow = document.createElement('div');
    styleRow.className = 'inventory-modal__field-row';
    const styleLabel = document.createElement('span');
    styleLabel.className = 'inventory-modal__field-label';
    styleLabel.textContent = 'Geometry';
    const styleSelect = document.createElement('select');
    const styles: Array<{ v: CustomPngStyle; label: string }> = [
      { v: 'card', label: 'Billboard Card' },
      { v: 'crossed', label: 'Crossed Planes' },
    ];
    for (const s of styles) {
      const opt = document.createElement('option');
      opt.value = s.v;
      opt.textContent = s.label;
      opt.selected = this.pendingPngStyle === s.v;
      styleSelect.appendChild(opt);
    }
    styleSelect.addEventListener('change', () => {
      this.pendingPngStyle = styleSelect.value as CustomPngStyle;
    });
    styleRow.append(styleLabel, styleSelect);
    importCard.appendChild(styleRow);

    const hRow = document.createElement('div');
    hRow.className = 'inventory-modal__field-row';
    const hLabel = document.createElement('span');
    hLabel.className = 'inventory-modal__field-label';
    hLabel.innerHTML = `Height: <b>${this.pendingPngHeight.toFixed(1)}</b>`;
    const hInput = document.createElement('input');
    hInput.type = 'range';
    hInput.min = '0.8';
    hInput.max = '10';
    hInput.step = '0.2';
    hInput.value = String(this.pendingPngHeight);
    hInput.addEventListener('input', () => {
      this.pendingPngHeight = Number(hInput.value);
      hLabel.innerHTML = `Height: <b>${this.pendingPngHeight.toFixed(1)}</b>`;
    });
    hRow.append(hLabel, hInput);
    importCard.appendChild(hRow);

    const rRow = document.createElement('div');
    rRow.className = 'inventory-modal__field-row';
    const rLabel = document.createElement('span');
    rLabel.className = 'inventory-modal__field-label';
    rLabel.innerHTML = `Radius: <b>${this.pendingPngRadius.toFixed(1)}</b>`;
    const rInput = document.createElement('input');
    rInput.type = 'range';
    rInput.min = '0.2';
    rInput.max = '4.0';
    rInput.step = '0.1';
    rInput.value = String(this.pendingPngRadius);
    rInput.addEventListener('input', () => {
      this.pendingPngRadius = Number(rInput.value);
      rLabel.innerHTML = `Radius: <b>${this.pendingPngRadius.toFixed(1)}</b>`;
    });
    rRow.append(rLabel, rInput);
    importCard.appendChild(rRow);

    const regBtn = document.createElement('button');
    regBtn.type = 'button';
    regBtn.className = 'inventory-modal__action';
    regBtn.textContent = 'Register PNG Asset';
    regBtn.disabled = !this.pendingPngDataUrl;
    regBtn.addEventListener('click', () => {
      const id = this.pendingPngId.trim().replace(/[^a-zA-Z0-9_-]+/g, '_') || `png_${Date.now()}`;
      if (!this.pendingPngDataUrl) return;
      this.services.registerPng({
        id,
        kind: this.pendingPngKind,
        dataUrl: this.pendingPngDataUrl,
        height: this.pendingPngHeight,
        radius: this.pendingPngRadius,
        style: this.pendingPngStyle,
      });
      this.pendingPngDataUrl = '';
      this.pendingPngFileName = '';
      this.pendingPngId = '';
      this.render();
    });
    importCard.appendChild(regBtn);

    const registered = this.services.getCustomAssets();
    if (registered.length > 0) {
      const list = document.createElement('div');
      list.className = 'inventory-modal__custom-list';
      for (const a of registered) {
        const row = document.createElement('div');
        row.className = 'inventory-modal__custom-asset';

        const thumb = document.createElement('img');
        thumb.className = 'inventory-modal__custom-thumb';
        thumb.src = a.dataUrl;
        thumb.alt = a.id;

        const meta = document.createElement('div');
        meta.className = 'inventory-modal__custom-meta';
        meta.innerHTML =
          `<span class="inventory-modal__custom-id">${a.id}</span>` +
          `<span class="inventory-modal__custom-detail">${a.kind} · ${a.style} · h:${a.height.toFixed(1)}</span>`;

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'inventory-modal__action inventory-modal__action--danger';
        delBtn.textContent = 'Delete';
        delBtn.addEventListener('click', () => {
          this.services.deletePng(a.id);
          this.render();
        });

        row.append(thumb, meta, delBtn);
        list.appendChild(row);
      }
      importCard.appendChild(list);
    }

    wrap.appendChild(importCard);

    // Level JSON Export / Load
    const jsonCard = document.createElement('div');
    jsonCard.className = 'drawer-card';
    const jsonTitle = document.createElement('div');
    jsonTitle.className = 'drawer-card__title';
    jsonTitle.textContent = 'Level JSON';
    jsonCard.appendChild(jsonTitle);

    const levelActions = document.createElement('div');
    levelActions.className = 'inventory-modal__level-actions';

    const exportBtn = document.createElement('button');
    exportBtn.type = 'button';
    exportBtn.className = 'inventory-modal__action';
    exportBtn.textContent = 'Export JSON';
    exportBtn.addEventListener('click', () => {
      this.services.exportLevel();
      this.levelStatusMessage = 'Exported active level JSON.';
      this.render();
    });

    const loadLabel = document.createElement('label');
    loadLabel.className = 'inventory-modal__action inventory-modal__file-action';
    loadLabel.textContent = 'Load JSON...';
    const loadInput = document.createElement('input');
    loadInput.type = 'file';
    loadInput.accept = 'application/json,.json';
    loadInput.addEventListener('change', () => {
      const file = loadInput.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          const res = this.services.loadLevelFromJson(reader.result);
          this.levelStatusMessage = res.ok
            ? `Loaded "${file.name}".`
            : `Error: ${res.error ?? 'invalid JSON'}`;
          this.render();
        }
      };
      reader.readAsText(file);
    });
    loadLabel.appendChild(loadInput);

    levelActions.append(exportBtn, loadLabel);
    jsonCard.appendChild(levelActions);

    if (this.levelStatusMessage) {
      const status = document.createElement('div');
      status.className = 'inventory-modal__level-status';
      status.textContent = this.levelStatusMessage;
      jsonCard.appendChild(status);
    }

    wrap.appendChild(jsonCard);
  }

  // =========================================================================
  // TAB 4: CONTROLS / SYSTEM (Camera, Playtest Tuning, Keybinds)
  // =========================================================================

  private renderControlsTab(): void {
    const wrap = document.createElement('div');
    wrap.className = 'drawer-section';

    // Camera Lean toggle
    const camCard = document.createElement('div');
    camCard.className = 'drawer-card';
    const camTitle = document.createElement('div');
    camTitle.className = 'drawer-card__title';
    camTitle.textContent = 'Camera & Feel';
    camCard.appendChild(camTitle);

    const enabled = this.settings.getCameraLeanEnabled();
    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'inventory-modal__toggle';
    toggleBtn.innerHTML =
      `<span class="inventory-modal__toggle-label">Camera Lean (Cursor Offset)</span>` +
      `<span class="inventory-modal__toggle-state ${enabled ? 'is-on' : 'is-off'}">${enabled ? 'ON' : 'OFF'}</span>`;
    toggleBtn.addEventListener('click', () => {
      this.settings.setCameraLeanEnabled(!this.settings.getCameraLeanEnabled());
      this.render();
    });
    camCard.appendChild(toggleBtn);
    wrap.appendChild(camCard);

    // Audio & Soundtrack (Music Volume, Weather & Thunder Volume, Mute Toggle)
    const audioCard = document.createElement('div');
    audioCard.className = 'drawer-card';
    const audioTitle = document.createElement('div');
    audioTitle.className = 'drawer-card__title';
    audioTitle.textContent = 'Audio & Soundtrack';
    audioCard.appendChild(audioTitle);

    const muted = this.services.isAudioMuted();
    const muteBtn = document.createElement('button');
    muteBtn.type = 'button';
    muteBtn.className = 'inventory-modal__toggle';
    muteBtn.innerHTML =
      `<span class="inventory-modal__toggle-label">Game Audio</span>` +
      `<span class="inventory-modal__toggle-state ${muted ? 'is-off' : 'is-on'}">${muted ? 'MUTED' : 'ON'}</span>`;
    muteBtn.addEventListener('click', () => {
      this.services.setAudioMuted(!this.services.isAudioMuted());
      this.render();
    });
    audioCard.appendChild(muteBtn);

    audioCard.append(
      this.makeStatSlider(
        'Soundtrack Volume',
        0,
        100,
        5,
        Math.round(this.services.getMusicVolume() * 100),
        '%',
        (v) => this.services.setMusicVolume(v / 100),
      ),
      this.makeStatSlider(
        'Storm & Thunder Ambience',
        0,
        100,
        5,
        Math.round(this.services.getAmbienceVolume() * 100),
        '%',
        (v) => this.services.setAmbienceVolume(v / 100),
      ),
    );
    wrap.appendChild(audioCard);

    // Playtest Stat Tuning
    const tuningCard = document.createElement('div');
    tuningCard.className = 'drawer-card';
    const tuningTitle = document.createElement('div');
    tuningTitle.className = 'drawer-card__title';
    tuningTitle.textContent = 'Playtest Stat Tuning';
    tuningCard.appendChild(tuningTitle);

    const tuning = this.services.getTuning();
    tuningCard.append(
      this.makeStatSlider('Max Health', 50, 400, 10, tuning.maxHealth, '', (v) =>
        this.services.setMaxHealth(v),
      ),
      this.makeStatSlider('Max Stamina', 50, 400, 10, tuning.maxStamina, '', (v) =>
        this.services.setMaxStamina(v),
      ),
      this.makeStatSlider('Health Regen', 0, 15, 0.5, tuning.healthRegen, '/s', (v) =>
        this.services.setHealthRegen(v),
      ),
      this.makeStatSlider('Stamina Regen', 10, 120, 5, tuning.staminaRegen, '/s', (v) =>
        this.services.setStaminaRegen(v),
      ),
    );

    const resetStatsBtn = document.createElement('button');
    resetStatsBtn.type = 'button';
    resetStatsBtn.className = 'inventory-modal__action';
    resetStatsBtn.textContent = 'Reset Stats';
    resetStatsBtn.addEventListener('click', () => {
      this.services.resetStats();
      this.render();
    });
    tuningCard.appendChild(resetStatsBtn);
    wrap.appendChild(tuningCard);

    // Keybinds (interactive rebinding — keyboard + mouse buttons)
    const keysCard = document.createElement('div');
    keysCard.className = 'drawer-card';
    const keysTitle = document.createElement('div');
    keysTitle.className = 'drawer-card__title';
    keysTitle.textContent = 'Keybinds';
    keysCard.appendChild(keysTitle);

    const binds = this.settings.getKeybinds();
    const keysList = document.createElement('div');
    keysList.className = 'drawer-keybind-list';
    for (const spec of KEYBIND_SPECS) {
      const row = document.createElement('div');
      row.className = 'drawer-keybind-row';

      const actionEl = document.createElement('span');
      actionEl.textContent = spec.label;

      const isListening = this.listeningAction === spec.action;
      const keyBtn = document.createElement('button');
      keyBtn.type = 'button';
      keyBtn.className = `drawer-keybind-key drawer-keybind-btn${isListening ? ' is-listening' : ''}`;
      keyBtn.textContent = isListening ? 'PRESS KEY...' : formatKeyCode(binds[spec.action]);
      keyBtn.title = isListening
        ? 'Press any key or mouse button (ESC to cancel)'
        : 'Click to rebind';
      keyBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        if (this.listeningAction === spec.action) {
          this.stopRebindListening();
          this.render();
        } else {
          this.startRebindListening(spec.action);
        }
      });

      row.append(actionEl, keyBtn);
      keysList.appendChild(row);
    }

    const zoomRow = document.createElement('div');
    zoomRow.className = 'drawer-keybind-row';
    zoomRow.innerHTML = `<span>Camera Zoom</span><span class="drawer-keybind-key">SCROLL</span>`;
    keysList.appendChild(zoomRow);

    keysCard.appendChild(keysList);

    const keysNote = document.createElement('p');
    keysNote.className = 'inventory-modal__settings-note';
    keysNote.textContent =
      'Click any bind, then press a key or mouse button. ESC cancels. Arrow keys remain secondary movement unless rebound.';
    keysCard.appendChild(keysNote);

    const resetKeysBtn = document.createElement('button');
    resetKeysBtn.type = 'button';
    resetKeysBtn.className = 'inventory-modal__action';
    resetKeysBtn.textContent = 'Reset Keybinds';
    resetKeysBtn.addEventListener('click', () => {
      this.stopRebindListening();
      this.settings.resetKeybinds();
      this.render();
    });
    keysCard.appendChild(resetKeysBtn);
    wrap.appendChild(keysCard);

    this.body.appendChild(wrap);
  }

  private makeStatSlider(
    label: string,
    min: number,
    max: number,
    step: number,
    value: number,
    unit: string,
    onChange: (v: number) => void,
  ): HTMLElement {
    const row = document.createElement('div');
    row.className = 'inventory-modal__stat-slider';

    const head = document.createElement('div');
    head.className = 'inventory-modal__stat-slider-head';

    const labelEl = document.createElement('span');
    labelEl.className = 'inventory-modal__stat-slider-label';
    labelEl.textContent = label;

    const valueEl = document.createElement('span');
    valueEl.className = 'inventory-modal__stat-slider-value';
    valueEl.textContent = `${formatStat(value, step)}${unit}`;

    head.append(labelEl, valueEl);

    const input = document.createElement('input');
    input.type = 'range';
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.value = String(value);
    input.addEventListener('input', () => {
      const next = Number(input.value);
      valueEl.textContent = `${formatStat(next, step)}${unit}`;
      onChange(next);
    });

    row.append(head, input);
    return row;
  }

  private statCell(label: string, value: number | string): HTMLElement {
    const cell = document.createElement('div');
    cell.className = 'inventory-modal__stat';
    cell.innerHTML =
      `<span class="inventory-modal__stat-k">${label}</span>` +
      `<span class="inventory-modal__stat-v">${value}</span>`;
    return cell;
  }
}

function formatStat(v: number, step: number): string {
  return step < 1 ? v.toFixed(1) : String(Math.round(v));
}

function normalizeHex(raw: string): string | null {
  const s = raw.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(s)) return `#${s.toLowerCase()}`;
  if (/^[0-9a-fA-F]{3}$/.test(s)) {
    return `#${s[0]}${s[0]}${s[1]}${s[1]}${s[2]}${s[2]}`.toLowerCase();
  }
  return null;
}
