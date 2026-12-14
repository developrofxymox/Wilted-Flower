import type { PlayerWeaponId } from '../rendering/Weapon';
import type { DungeonBoonKind } from '../world/LevelDefinitions';

export interface SavedRunData {
  version: 1;
  savedAt: number;
  runSeed: number;
  activeLevelId: string;
  activeLevelName: string;
  equippedWeaponId: PlayerWeaponId;
  torchActive: boolean;
  claimedBoons: DungeonBoonKind[];
  sealsClaimed: { l1: boolean; l2: boolean };
  bossDeaths: Record<string, number>;
  runElapsedSeconds: number;
  foundRoninShrine: boolean;
  activeCheckpointLevelId: string | null;
  activeCheckpointX: number;
  activeCheckpointZ: number;
  checkpointLit: boolean;
  health: number;
  potions: number;
  emberCharges: number;
  corruption: number;
  virtue: number;
}

export interface SavedRunSummary {
  savedAt: number;
  runSeed: number;
  activeLevelId: string;
  activeLevelName: string;
  runElapsedSeconds: number;
  boonCount: number;
  sealCount: number;
}

const SAVE_STORAGE_KEY = 'ascii-engine.save.v1';

export function generateRunSeed(): number {
  const t = Date.now() >>> 0;
  const r = Math.floor(Math.random() * 0xffffffff) >>> 0;
  return ((t ^ Math.imul(r, 0x9e3779b1)) >>> 0) || 1337;
}

export function deriveLevelSeed(baseSeed: number, runSeed: number, levelIndex: number): number {
  const mixed =
    ((baseSeed >>> 0) ^
      Math.imul((runSeed >>> 0) ^ 0x85ebca6b, 0x9e3779b1) ^
      Math.imul((levelIndex + 1) >>> 0, 0xc2b2ae35)) >>>
    0;
  return mixed || 1337;
}

export function saveRunState(data: SavedRunData): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    localStorage.setItem(SAVE_STORAGE_KEY, JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}

export function loadRunState(): SavedRunData | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(SAVE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedRunData>;
    if (
      parsed.version !== 1 ||
      typeof parsed.runSeed !== 'number' ||
      typeof parsed.activeLevelId !== 'string'
    ) {
      return null;
    }
    return {
      version: 1,
      savedAt: typeof parsed.savedAt === 'number' ? parsed.savedAt : Date.now(),
      runSeed: parsed.runSeed >>> 0,
      activeLevelId: parsed.activeLevelId,
      activeLevelName: typeof parsed.activeLevelName === 'string' ? parsed.activeLevelName : parsed.activeLevelId,
      equippedWeaponId:
        parsed.equippedWeaponId === 'sentinel_greatsword' ||
        parsed.equippedWeaponId === 'ash_twin_sickles'
          ? parsed.equippedWeaponId
          : 'moonlit_blade',
      torchActive: Boolean(parsed.torchActive),
      claimedBoons: Array.isArray(parsed.claimedBoons) ? parsed.claimedBoons : [],
      sealsClaimed: {
        l1: Boolean(parsed.sealsClaimed?.l1),
        l2: Boolean(parsed.sealsClaimed?.l2),
      },
      bossDeaths: parsed.bossDeaths && typeof parsed.bossDeaths === 'object' ? { ...parsed.bossDeaths } : {},
      runElapsedSeconds: typeof parsed.runElapsedSeconds === 'number' ? Math.max(0, parsed.runElapsedSeconds) : 0,
      foundRoninShrine: Boolean(parsed.foundRoninShrine),
      activeCheckpointLevelId:
        typeof parsed.activeCheckpointLevelId === 'string' ? parsed.activeCheckpointLevelId : null,
      activeCheckpointX: typeof parsed.activeCheckpointX === 'number' ? parsed.activeCheckpointX : 0,
      activeCheckpointZ: typeof parsed.activeCheckpointZ === 'number' ? parsed.activeCheckpointZ : 0,
      checkpointLit: Boolean(parsed.checkpointLit),
      health: typeof parsed.health === 'number' ? parsed.health : 100,
      potions: typeof parsed.potions === 'number' ? parsed.potions : 3,
      emberCharges: typeof parsed.emberCharges === 'number' ? parsed.emberCharges : 3,
      corruption: typeof parsed.corruption === 'number' ? parsed.corruption : 0,
      virtue: typeof parsed.virtue === 'number' ? parsed.virtue : 0,
    };
  } catch {
    return null;
  }
}

export function getSavedRunSummary(): SavedRunSummary | null {
  const data = loadRunState();
  if (!data) return null;
  return {
    savedAt: data.savedAt,
    runSeed: data.runSeed,
    activeLevelId: data.activeLevelId,
    activeLevelName: data.activeLevelName,
    runElapsedSeconds: data.runElapsedSeconds,
    boonCount: data.claimedBoons.length,
    sealCount: (data.sealsClaimed.l1 ? 1 : 0) + (data.sealsClaimed.l2 ? 1 : 0),
  };
}

export function clearRunState(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(SAVE_STORAGE_KEY);
  } catch {
    // Storage unavailable.
  }
}
