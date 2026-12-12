import { CHARACTERS, TALENT_IDS } from '../data/catalog';
import { GEAR_SLOT_IDS } from '../data/equipmentCatalog';
import { createStarterGear } from '../systems/EquipmentSystem';
import type {
  CharacterId,
  GameMode,
  GearItem,
  GearSlotId,
  LeaderboardEntry,
  SaveData,
  TalentId,
} from '../types';

export const SAVE_VERSION = 1;
const SAVE_STORAGE_KEY = 'neon_reaper_save_v1';
const LOCAL_LEADERBOARD_PREFIX = 'neon_reaper_lb_v1_';

const memoryFallback = new Map<string, string>();

function readRaw(key: string): string | null {
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
      return globalThis.localStorage.getItem(key);
    }
  } catch {
    // Fallback to memory map when storage is blocked
  }
  return memoryFallback.get(key) ?? null;
}

function writeRaw(key: string, value: string): void {
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
      globalThis.localStorage.setItem(key, value);
      return;
    }
  } catch {
    // Fallback to memory map
  }
  memoryFallback.set(key, value);
}

export function createDefaultSave(): SaveData {
  const starter = createStarterGear();
  const talents: Record<TalentId, number> = {
    might: 0,
    vitality: 0,
    haste: 0,
    greed: 0,
    fortune: 0,
    overdrive_core: 0,
  };

  return {
    version: SAVE_VERSION,
    gold: 320,
    cores: 12,
    talents,
    unlockedCharacters: ['nightblade'],
    selectedCharacter: 'nightblade',
    selectedMode: 'stage',
    selectedTier: 1,
    equipped: starter.equipped,
    inventory: starter.inventory,
    bestScores: {
      stage: 0,
      endless: 0,
    },
    totalKills: 0,
    totalRuns: 0,
    highestTierCleared: 0,
    forgePityCounter: 0,
    muted: false,
    updatedAt: Date.now(),
  };
}

function isValidGearItem(value: unknown): value is GearItem {
  if (!value || typeof value !== 'object') return false;
  const g = value as Partial<GearItem>;
  return (
    typeof g.uid === 'string' &&
    typeof g.name === 'string' &&
    typeof g.slot === 'string' &&
    GEAR_SLOT_IDS.includes(g.slot as GearSlotId) &&
    typeof g.rarity === 'string' &&
    Boolean(g.mainStat) &&
    Array.isArray(g.affixes)
  );
}

export function sanitizeSaveData(raw: unknown): SaveData {
  const base = createDefaultSave();
  if (!raw || typeof raw !== 'object') return base;
  const input = raw as Partial<SaveData>;

  const talents: Record<TalentId, number> = { ...base.talents };
  if (input.talents && typeof input.talents === 'object') {
    for (const id of TALENT_IDS) {
      const val = Number((input.talents as Record<string, unknown>)[id]);
      if (Number.isFinite(val) && val >= 0) {
        talents[id] = Math.floor(val);
      }
    }
  }

  const unlockedSet = new Set<CharacterId>(['nightblade']);
  if (Array.isArray(input.unlockedCharacters)) {
    for (const c of input.unlockedCharacters) {
      if (typeof c === 'string' && c in CHARACTERS) {
        unlockedSet.add(c as CharacterId);
      }
    }
  }

  const selectedCharacter: CharacterId =
    typeof input.selectedCharacter === 'string' &&
    unlockedSet.has(input.selectedCharacter as CharacterId)
      ? (input.selectedCharacter as CharacterId)
      : 'nightblade';

  const equipped: Record<GearSlotId, GearItem | null> = {
    weapon_core: null,
    exo_armor: null,
    thruster: null,
    neural_chip: null,
  };
  let hasAnyGear = false;
  if (input.equipped && typeof input.equipped === 'object') {
    for (const slot of GEAR_SLOT_IDS) {
      const item = (input.equipped as Record<string, unknown>)[slot];
      if (isValidGearItem(item) && item.slot === slot) {
        equipped[slot] = item;
        hasAnyGear = true;
      }
    }
  }

  const inventory: GearItem[] = [];
  if (Array.isArray(input.inventory)) {
    for (const item of input.inventory) {
      if (isValidGearItem(item)) {
        inventory.push(item);
        hasAnyGear = true;
      }
    }
  }

  if (!hasAnyGear) {
    Object.assign(equipped, base.equipped);
    inventory.push(...base.inventory);
  }

  const bestStage = Number(input.bestScores?.stage);
  const bestEndless = Number(input.bestScores?.endless);

  return {
    version: SAVE_VERSION,
    gold: Number.isFinite(Number(input.gold)) ? Math.max(0, Math.floor(Number(input.gold))) : base.gold,
    cores: Number.isFinite(Number(input.cores)) ? Math.max(0, Math.floor(Number(input.cores))) : base.cores,
    talents,
    unlockedCharacters: Array.from(unlockedSet),
    selectedCharacter,
    selectedMode: input.selectedMode === 'endless' ? 'endless' : 'stage',
    selectedTier:
      Number.isFinite(Number(input.selectedTier))
        ? Math.max(1, Math.min(5, Math.floor(Number(input.selectedTier))))
        : 1,
    equipped,
    inventory: inventory.slice(0, 80),
    bestScores: {
      stage: Number.isFinite(bestStage) && bestStage >= 0 ? Math.floor(bestStage) : 0,
      endless: Number.isFinite(bestEndless) && bestEndless >= 0 ? Math.floor(bestEndless) : 0,
    },
    totalKills: Number.isFinite(Number(input.totalKills)) ? Math.max(0, Math.floor(Number(input.totalKills))) : 0,
    totalRuns: Number.isFinite(Number(input.totalRuns)) ? Math.max(0, Math.floor(Number(input.totalRuns))) : 0,
    highestTierCleared: Number.isFinite(Number(input.highestTierCleared))
      ? Math.max(0, Math.min(5, Math.floor(Number(input.highestTierCleared))))
      : 0,
    forgePityCounter: Number.isFinite(Number(input.forgePityCounter))
      ? Math.max(0, Math.floor(Number(input.forgePityCounter)))
      : 0,
    muted: Boolean(input.muted),
    updatedAt: Number.isFinite(Number(input.updatedAt)) ? Number(input.updatedAt) : Date.now(),
  };
}

export function loadLocalSave(): SaveData {
  const raw = readRaw(SAVE_STORAGE_KEY);
  if (!raw) {
    const fresh = createDefaultSave();
    saveLocalSave(fresh);
    return fresh;
  }
  try {
    return sanitizeSaveData(JSON.parse(raw));
  } catch {
    const fresh = createDefaultSave();
    saveLocalSave(fresh);
    return fresh;
  }
}

export function saveLocalSave(save: SaveData): void {
  save.updatedAt = Date.now();
  writeRaw(SAVE_STORAGE_KEY, JSON.stringify(save));
}

/**
 * Merges local guest save and remote cloud save without losing unlocks, progress, or unique gear.
 */
export function mergeSaves(local: SaveData, remoteRaw: unknown): SaveData {
  if (!remoteRaw) return sanitizeSaveData(local);
  const remote = sanitizeSaveData(remoteRaw);
  const preferRemote = remote.updatedAt >= local.updatedAt;
  const primary = preferRemote ? remote : local;
  const secondary = preferRemote ? local : remote;

  const talents: Record<TalentId, number> = { ...primary.talents };
  for (const id of TALENT_IDS) {
    talents[id] = Math.max(primary.talents[id] ?? 0, secondary.talents[id] ?? 0);
  }

  const unlocked = Array.from(
    new Set<CharacterId>([
      ...primary.unlockedCharacters,
      ...secondary.unlockedCharacters,
    ]),
  );

  // Preserve primary equipped gear; add any non-duplicate items from secondary inventory/equipped
  const seenUids = new Set<string>();
  const equipped: Record<GearSlotId, GearItem | null> = { ...primary.equipped };
  for (const slot of GEAR_SLOT_IDS) {
    const item = equipped[slot];
    if (item) seenUids.add(item.uid);
  }

  const inventory: GearItem[] = [];
  for (const item of primary.inventory) {
    if (!seenUids.has(item.uid)) {
      seenUids.add(item.uid);
      inventory.push(item);
    }
  }
  for (const slot of GEAR_SLOT_IDS) {
    const item = secondary.equipped[slot];
    if (item && !seenUids.has(item.uid)) {
      seenUids.add(item.uid);
      inventory.push(item);
    }
  }
  for (const item of secondary.inventory) {
    if (!seenUids.has(item.uid)) {
      seenUids.add(item.uid);
      inventory.push(item);
    }
  }

  return {
    ...primary,
    gold: Math.max(local.gold, remote.gold),
    cores: Math.max(local.cores, remote.cores),
    talents,
    unlockedCharacters: unlocked,
    equipped,
    inventory: inventory.slice(0, 80),
    bestScores: {
      stage: Math.max(local.bestScores.stage, remote.bestScores.stage),
      endless: Math.max(local.bestScores.endless, remote.bestScores.endless),
    },
    totalKills: Math.max(local.totalKills, remote.totalKills),
    totalRuns: Math.max(local.totalRuns, remote.totalRuns),
    highestTierCleared: Math.max(local.highestTierCleared, remote.highestTierCleared),
    updatedAt: Date.now(),
  };
}

export function loadLocalLeaderboard(mode: GameMode): LeaderboardEntry[] {
  const raw = readRaw(`${LOCAL_LEADERBOARD_PREFIX}${mode}`);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return (parsed as LeaderboardEntry[])
      .filter((e) => e && typeof e.score === 'number')
      .sort((a, b) => b.score - a.score || a.createdAt - b.createdAt)
      .slice(0, 50)
      .map((entry, idx) => ({ ...entry, rank: idx + 1 }));
  } catch {
    return [];
  }
}

export function addLocalLeaderboardEntry(
  mode: GameMode,
  entry: Omit<LeaderboardEntry, 'rank'>,
): {
  rank: number;
  isPersonalBest: boolean;
  entries: LeaderboardEntry[];
} {
  const prev = loadLocalLeaderboard(mode);
  const prevBest = prev.reduce(
    (max, e) => (e.userId === entry.userId ? Math.max(max, e.score) : max),
    0,
  );
  const isPersonalBest = entry.score > prevBest;

  const combined = [...prev, { ...entry, rank: 0 }]
    .sort((a, b) => b.score - a.score || a.createdAt - b.createdAt)
    .slice(0, 50)
    .map((item, idx) => ({ ...item, rank: idx + 1 }));

  writeRaw(`${LOCAL_LEADERBOARD_PREFIX}${mode}`, JSON.stringify(combined));
  const foundIdx = combined.findIndex(
    (e) => e.createdAt === entry.createdAt && e.score === entry.score,
  );

  return {
    rank: foundIdx >= 0 ? foundIdx + 1 : combined.length,
    isPersonalBest,
    entries: combined,
  };
}
