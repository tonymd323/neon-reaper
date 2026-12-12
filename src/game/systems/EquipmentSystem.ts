import {
  AFFIX_IDS,
  AFFIXES,
  FORGE_MULTI_COST,
  FORGE_MULTI_COUNT,
  FORGE_PITY_THRESHOLD,
  FORGE_SINGLE_COST,
  GEAR_SET_IDS,
  GEAR_SETS,
  GEAR_SLOT_IDS,
  GEAR_SLOTS,
  LEGENDARY_ASPECT_IDS,
  RARITIES,
  RARITY_ORDER,
} from '../data/equipmentCatalog';
import { SeededRng } from '../core/Rng';
import type {
  ActiveSetBonus,
  AffixId,
  ComputedGearStats,
  GameMode,
  GearAffix,
  GearItem,
  GearSetId,
  GearSlotId,
  LegendaryAspectId,
  RarityId,
  SaveData,
} from '../types';

let uidCounter = 0;

function makeGearUid(rng: SeededRng): string {
  uidCounter += 1;
  const randPart = Math.floor(rng.next() * 0xffffff)
    .toString(36)
    .padStart(4, '0');
  return `g_${Date.now().toString(36)}_${uidCounter.toString(36)}_${randPart}`;
}

function roundAffixValue(id: AffixId, raw: number): number {
  const def = AFFIXES[id];
  if (def.isInteger) {
    return Math.max(1, Math.round(raw));
  }
  if (def.isPercent) {
    return Math.round(raw * 1000) / 1000;
  }
  return Math.round(raw * 100) / 100;
}

export interface RollEquipmentOptions {
  rng?: SeededRng;
  slot?: GearSlotId;
  rarity?: RarityId;
  minRarity?: RarityId;
  tier?: number;
  level?: number;
  magicFindPct?: number;
  setId?: GearSetId;
  forceSet?: boolean;
  aspect?: LegendaryAspectId;
}

export function rollRarity(
  rng: SeededRng,
  tier = 1,
  magicFindPct = 0,
  minRarity?: RarityId,
): RarityId {
  const clampedTier = Math.max(1, Math.min(8, tier));
  const t = clampedTier - 1; // 0 at T1 .. 4 at T5 .. 7 at deep Endless
  const mf = Math.max(0, magicFindPct);
  const weights: Record<RarityId, number> = {
    common: Math.max(4, 52 - t * 10 - mf * 16),
    uncommon: Math.max(10, 34 - t * 3.5 - mf * 6),
    rare: 13 + t * 4.5 + mf * 9,
    epic: 3.5 + t * 4.2 + t * t * 0.65 + mf * 10,
    legendary: 0.7 + t * 1.6 + t * t * 0.55 + mf * 6.5,
  };

  const minOrder = minRarity ? RARITIES[minRarity].order : 0;
  const eligible = RARITY_ORDER.filter((r) => RARITIES[r].order >= minOrder);
  return rng.weightedPick(eligible, (r) => weights[r]);
}

function rollAffixValue(
  id: AffixId,
  rarity: RarityId,
  level: number,
  rng: SeededRng,
  isMainStat: boolean,
  floorRatio = 0,
): number {
  const def = AFFIXES[id];
  if (id === 'bonus_projectiles') {
    return 1;
  }
  const rarMult = RARITIES[rarity].statMultiplier;
  const lvlMult = 1 + Math.max(0, level - 1) * 0.1;
  const mainBoost = isMainStat ? 1.35 : 1.0;
  const t = floorRatio + rng.next() * (1 - floorRatio);
  const baseVal = def.minBase + (def.maxBase - def.minBase) * t;
  return roundAffixValue(id, baseVal * rarMult * lvlMult * mainBoost);
}

function rollSecondaryAffixes(
  slot: GearSlotId,
  rarity: RarityId,
  level: number,
  excludeId: AffixId,
  rng: SeededRng,
  floorRatio = 0,
): GearAffix[] {
  const targetCount = RARITIES[rarity].affixCount;
  const pool = AFFIX_IDS.filter((id) => {
    if (id === excludeId) return false;
    const def = AFFIXES[id];
    if (def.slots && !def.slots.includes(slot)) return false;
    return true;
  });

  const picked: GearAffix[] = [];
  const remaining = pool.slice();

  for (let i = 0; i < targetCount && remaining.length > 0; i++) {
    const id = rng.weightedPick(remaining, (a) => AFFIXES[a].weight);
    const idx = remaining.indexOf(id);
    if (idx >= 0) remaining.splice(idx, 1);
    picked.push({
      id,
      value: rollAffixValue(id, rarity, level, rng, false, floorRatio),
    });
  }

  return picked;
}

function buildItemName(
  slot: GearSlotId,
  setId: GearSetId | undefined,
  rng: SeededRng,
): string {
  const slotDef = GEAR_SLOTS[slot];
  const suffix = rng.pick(slotDef.nameSuffixes);
  if (setId) {
    const setShort = GEAR_SETS[setId].name.replace('套装', '');
    return `${setShort}·${suffix}`;
  }
  const prefix = rng.pick(slotDef.namePrefixes);
  return `${prefix}${suffix}`;
}

export function rollEquipment(options: RollEquipmentOptions = {}): GearItem {
  const rng = options.rng ?? new SeededRng();
  const tier = Math.max(1, options.tier ?? 1);
  const level = Math.max(1, options.level ?? tier);
  const slot = options.slot ?? rng.pick(GEAR_SLOT_IDS);
  const rarity =
    options.rarity ??
    rollRarity(rng, tier, options.magicFindPct ?? 0, options.minRarity);

  const slotDef = GEAR_SLOTS[slot];
  const mainAffixId = rng.pick(slotDef.mainAffixes);
  const mainStat: GearAffix = {
    id: mainAffixId,
    value: rollAffixValue(mainAffixId, rarity, level, rng, true),
  };

  const affixes = rollSecondaryAffixes(slot, rarity, level, mainAffixId, rng);

  let setId = options.setId;
  if (!setId && (options.forceSet || rng.chance(RARITIES[rarity].setChance))) {
    setId = rng.pick(GEAR_SET_IDS);
  }

  const legendaryAspect: LegendaryAspectId | undefined =
    rarity === 'legendary'
      ? (options.aspect ?? rng.pick(LEGENDARY_ASPECT_IDS))
      : undefined;

  return {
    uid: makeGearUid(rng),
    name: buildItemName(slot, setId, rng),
    slot,
    rarity,
    level,
    setId,
    mainStat,
    affixes,
    legendaryAspect,
    reforgeCount: 0,
    createdAt: Date.now(),
  };
}

export function createStarterGear(): {
  equipped: Record<GearSlotId, GearItem | null>;
  inventory: GearItem[];
} {
  const rng = new SeededRng('NEON-REAPER-STARTER-V1');
  const starterWeapon = rollEquipment({
    rng,
    slot: 'weapon_core',
    rarity: 'uncommon',
    level: 1,
    setId: 'phantom',
  });
  const starterArmor = rollEquipment({
    rng,
    slot: 'exo_armor',
    rarity: 'common',
    level: 1,
  });
  const spareThruster = rollEquipment({
    rng,
    slot: 'thruster',
    rarity: 'rare',
    level: 1,
    setId: 'phantom',
  });

  return {
    equipped: {
      weapon_core: starterWeapon,
      exo_armor: starterArmor,
      thruster: null,
      neural_chip: null,
    },
    inventory: [spareThruster],
  };
}

export interface RunLootOptions {
  rng?: SeededRng;
  mode: GameMode;
  tier: number;
  victory: boolean;
  bossKills: number;
  eliteKills: number;
  score: number;
  durationSec: number;
  biomeShifts?: number;
  magicFindPct?: number;
}

export function rollRunLoot(options: RunLootOptions): GearItem[] {
  const rng = options.rng ?? new SeededRng();
  const effectiveTier =
    options.mode === 'endless'
      ? Math.min(8, options.tier + Math.floor((options.biomeShifts ?? 0) / 2))
      : options.tier;

  let dropCount = 1;
  if (options.durationSec >= 90 || options.eliteKills >= 1) dropCount += 1;
  if (options.victory || options.bossKills >= 1 || options.score >= 12000) {
    dropCount += 1;
  }
  if (
    (options.victory && options.tier >= 3) ||
    options.bossKills >= 2 ||
    options.score >= 35000
  ) {
    dropCount += 1;
  }
  dropCount = Math.min(4, Math.max(1, dropCount));

  const items: GearItem[] = [];
  for (let i = 0; i < dropCount; i++) {
    let minRarity: RarityId | undefined;
    if (i === 0 && (options.victory || options.bossKills >= 1)) {
      minRarity = effectiveTier >= 4 ? 'epic' : 'rare';
    }
    items.push(
      rollEquipment({
        rng,
        tier: effectiveTier,
        level: Math.max(1, effectiveTier),
        magicFindPct: options.magicFindPct ?? 0,
        minRarity,
      }),
    );
  }
  return items;
}

function createEmptyGearStats(): ComputedGearStats {
  return {
    attackPct: 0,
    critRate: 0,
    critDamage: 0,
    cooldownPct: 0,
    areaPct: 0,
    bonusProjectiles: 0,
    bossDamagePct: 0,
    synergyDamagePct: {
      slash: 0,
      volt: 0,
      blast: 0,
      void: 0,
    },
    maxHpPct: 0,
    flatHp: 0,
    armor: 0,
    hpRegen: 0,
    moveSpeedPct: 0,
    lifeOnKill: 0,
    dodgeRate: 0,
    pickupRangePct: 0,
    knockbackPct: 0,
    xpGainPct: 0,
    goldGainPct: 0,
    scoreBonusPct: 0,
    overdriveChargePct: 0,
    magicFindPct: 0,
    activeSets: [],
    legendaryAspects: [],
    set4pcFlags: {
      phantom: false,
      thunder: false,
      nova: false,
      void: false,
    },
    powerScore: 0,
  };
}

function applyAffixToStats(stats: ComputedGearStats, affix: GearAffix): void {
  const v = affix.value;
  switch (affix.id) {
    case 'attack_pct':
      stats.attackPct += v;
      break;
    case 'crit_rate':
      stats.critRate += v;
      break;
    case 'crit_damage':
      stats.critDamage += v;
      break;
    case 'cooldown_pct':
      stats.cooldownPct += v;
      break;
    case 'area_pct':
      stats.areaPct += v;
      break;
    case 'bonus_projectiles':
      stats.bonusProjectiles += Math.round(v);
      break;
    case 'boss_damage_pct':
      stats.bossDamagePct += v;
      break;
    case 'slash_damage_pct':
      stats.synergyDamagePct.slash += v;
      break;
    case 'volt_damage_pct':
      stats.synergyDamagePct.volt += v;
      break;
    case 'blast_damage_pct':
      stats.synergyDamagePct.blast += v;
      break;
    case 'void_damage_pct':
      stats.synergyDamagePct.void += v;
      break;
    case 'max_hp_pct':
      stats.maxHpPct += v;
      break;
    case 'flat_hp':
      stats.flatHp += v;
      break;
    case 'armor':
      stats.armor += v;
      break;
    case 'hp_regen':
      stats.hpRegen += v;
      break;
    case 'move_speed_pct':
      stats.moveSpeedPct += v;
      break;
    case 'life_on_kill':
      stats.lifeOnKill += v;
      break;
    case 'dodge_rate':
      stats.dodgeRate += v;
      break;
    case 'pickup_range_pct':
      stats.pickupRangePct += v;
      break;
    case 'knockback_pct':
      stats.knockbackPct += v;
      break;
    case 'xp_gain_pct':
      stats.xpGainPct += v;
      break;
    case 'gold_gain_pct':
      stats.goldGainPct += v;
      break;
    case 'score_bonus_pct':
      stats.scoreBonusPct += v;
      break;
    case 'overdrive_charge_pct':
      stats.overdriveChargePct += v;
      break;
    case 'magic_find_pct':
      stats.magicFindPct += v;
      break;
  }
}

export function computeItemPower(item: GearItem | null | undefined): number {
  if (!item) return 0;
  const rarBase = (RARITIES[item.rarity].order + 1) * 120;
  let score = rarBase + item.level * 25;
  const allAffixes = [item.mainStat, ...item.affixes];
  for (const a of allAffixes) {
    if (a.id === 'bonus_projectiles') {
      score += a.value * 180;
    } else if (AFFIXES[a.id].isPercent) {
      score += a.value * 900;
    } else {
      score += a.value * 6;
    }
  }
  if (item.setId) score += 60;
  if (item.legendaryAspect) score += 260;
  return Math.round(score);
}

export function computeGearStats(
  equipped: Record<GearSlotId, GearItem | null> | ReadonlyArray<GearItem | null>,
): ComputedGearStats {
  const stats = createEmptyGearStats();
  const items: GearItem[] = [];
  if (Array.isArray(equipped)) {
    for (const item of equipped) {
      if (item) items.push(item);
    }
  } else {
    const map = equipped as Record<GearSlotId, GearItem | null>;
    for (const slot of GEAR_SLOT_IDS) {
      const item = map[slot];
      if (item) items.push(item);
    }
  }

  const setCounts: Record<GearSetId, number> = {
    phantom: 0,
    thunder: 0,
    nova: 0,
    void: 0,
  };
  const aspectSet = new Set<LegendaryAspectId>();

  for (const item of items) {
    applyAffixToStats(stats, item.mainStat);
    for (const af of item.affixes) {
      applyAffixToStats(stats, af);
    }
    if (item.setId) {
      setCounts[item.setId] += 1;
    }
    if (item.legendaryAspect) {
      aspectSet.add(item.legendaryAspect);
    }
    stats.powerScore += computeItemPower(item);
  }

  for (const setId of GEAR_SET_IDS) {
    const count = setCounts[setId];
    if (count <= 0) continue;
    const has2pc = count >= 2;
    const has4pc = count >= 4;
    const active: ActiveSetBonus = { setId, count, has2pc, has4pc };
    stats.activeSets.push(active);

    const def = GEAR_SETS[setId];
    if (has2pc) {
      for (const [affixId, val] of Object.entries(def.bonus2pc)) {
        if (typeof val === 'number') {
          applyAffixToStats(stats, { id: affixId as AffixId, value: val });
        }
      }
      stats.powerScore += 180;
    }
    if (has4pc) {
      stats.synergyDamagePct[def.synergy] += def.bonus4pcSynergyDamagePct;
      stats.set4pcFlags[setId] = true;
      if (setId === 'void') {
        stats.overdriveChargePct += 0.45;
      }
      stats.powerScore += 450;
    }
  }

  // Soft caps so stats never degenerate
  stats.cooldownPct = Math.min(0.55, stats.cooldownPct);
  stats.dodgeRate = Math.min(0.5, stats.dodgeRate);
  stats.legendaryAspects = Array.from(aspectSet);

  return stats;
}

export function compareGearWithEquipped(
  equipped: Record<GearSlotId, GearItem | null>,
  candidate: GearItem,
): {
  current: ComputedGearStats;
  preview: ComputedGearStats;
  deltaPower: number;
} {
  const current = computeGearStats(equipped);
  const preview = computeGearStats({
    ...equipped,
    [candidate.slot]: candidate,
  });
  return {
    current,
    preview,
    deltaPower: preview.powerScore - current.powerScore,
  };
}

export function equipItem(save: SaveData, uid: string): boolean {
  const idx = save.inventory.findIndex((item) => item.uid === uid);
  if (idx < 0) return false;
  const target = save.inventory[idx];
  const prev = save.equipped[target.slot];
  save.inventory.splice(idx, 1);
  if (prev) {
    save.inventory.unshift(prev);
  }
  save.equipped[target.slot] = target;
  save.updatedAt = Date.now();
  return true;
}

export function unequipSlot(save: SaveData, slot: GearSlotId): boolean {
  const item = save.equipped[slot];
  if (!item) return false;
  save.equipped[slot] = null;
  save.inventory.unshift(item);
  save.updatedAt = Date.now();
  return true;
}

export interface SalvageResult {
  salvagedCount: number;
  coresGained: number;
  goldGained: number;
}

export function salvageEquipment(
  save: SaveData,
  uids: readonly string[],
): SalvageResult {
  const idSet = new Set(uids);
  let salvagedCount = 0;
  let coresGained = 0;
  let goldGained = 0;

  const kept: GearItem[] = [];
  for (const item of save.inventory) {
    if (idSet.has(item.uid)) {
      const rar = RARITIES[item.rarity];
      salvagedCount += 1;
      coresGained += rar.salvageCores;
      goldGained += rar.salvageGold;
    } else {
      kept.push(item);
    }
  }

  save.inventory = kept;
  save.cores += coresGained;
  save.gold += goldGained;
  if (salvagedCount > 0) {
    save.updatedAt = Date.now();
  }
  return { salvagedCount, coresGained, goldGained };
}

export function autoSalvageLowRarity(
  save: SaveData,
  maxRarity: RarityId = 'uncommon',
): SalvageResult {
  const maxOrder = RARITIES[maxRarity].order;
  const targetUids = save.inventory
    .filter((item) => RARITIES[item.rarity].order <= maxOrder)
    .map((item) => item.uid);
  return salvageEquipment(save, targetUids);
}

export interface ReforgeResult {
  ok: boolean;
  error?: string;
  item?: GearItem;
  goldSpent: number;
  coresSpent: number;
}

export function getReforgeCost(item: GearItem): { gold: number; cores: number } {
  const rar = RARITIES[item.rarity];
  return {
    gold: rar.reforgeGoldCost,
    cores: rar.reforgeCoreCost,
  };
}

export function reforgeEquipment(
  save: SaveData,
  uid: string,
  rng: SeededRng = new SeededRng(),
): ReforgeResult {
  let target: GearItem | undefined = save.inventory.find((i) => i.uid === uid);
  if (!target) {
    for (const slot of GEAR_SLOT_IDS) {
      const eq = save.equipped[slot];
      if (eq && eq.uid === uid) {
        target = eq;
        break;
      }
    }
  }

  if (!target) {
    return { ok: false, error: '未找到目标装备', goldSpent: 0, coresSpent: 0 };
  }

  const cost = getReforgeCost(target);
  if (save.gold < cost.gold) {
    return { ok: false, error: '金币不足', goldSpent: 0, coresSpent: 0 };
  }
  if (save.cores < cost.cores) {
    return { ok: false, error: '纳米晶核不足', goldSpent: 0, coresSpent: 0 };
  }

  save.gold -= cost.gold;
  save.cores -= cost.cores;
  target.affixes = rollSecondaryAffixes(
    target.slot,
    target.rarity,
    target.level,
    target.mainStat.id,
    rng,
    0.2,
  );
  if (target.rarity === 'legendary') {
    const others = LEGENDARY_ASPECT_IDS.filter(
      (a) => a !== target!.legendaryAspect,
    );
    if (others.length > 0 && rng.chance(0.45)) {
      target.legendaryAspect = rng.pick(others);
    }
  }
  target.reforgeCount += 1;
  save.updatedAt = Date.now();

  return {
    ok: true,
    item: target,
    goldSpent: cost.gold,
    coresSpent: cost.cores,
  };
}

export interface ForgeResult {
  ok: boolean;
  error?: string;
  items: GearItem[];
  goldSpent: number;
}

export function forgeEquipment(
  save: SaveData,
  mode: 'single' | 'multi' = 'single',
  rng: SeededRng = new SeededRng(),
): ForgeResult {
  const count = mode === 'multi' ? FORGE_MULTI_COUNT : 1;
  const cost = mode === 'multi' ? FORGE_MULTI_COST : FORGE_SINGLE_COST;

  if (save.gold < cost) {
    return { ok: false, error: '金币不足', items: [], goldSpent: 0 };
  }

  save.gold -= cost;
  const items: GearItem[] = [];
  const tier = Math.max(1, Math.min(5, save.highestTierCleared + 1));
  let hitEpicPlusInBatch = false;

  for (let i = 0; i < count; i++) {
    save.forgePityCounter += 1;
    const isPityTrigger = save.forgePityCounter >= FORGE_PITY_THRESHOLD;
    const isLastMultiGuarantee =
      mode === 'multi' && i === count - 1 && !hitEpicPlusInBatch;

    const minRarity: RarityId | undefined =
      isPityTrigger || isLastMultiGuarantee ? 'epic' : undefined;

    const item = rollEquipment({
      rng,
      tier,
      level: tier,
      magicFindPct: 0.15,
      minRarity,
    });

    if (RARITIES[item.rarity].order >= RARITIES.epic.order) {
      save.forgePityCounter = 0;
      hitEpicPlusInBatch = true;
    }

    items.push(item);
  }

  save.inventory.unshift(...items);
  // Keep inventory tidy (max 80 items)
  if (save.inventory.length > 80) {
    save.inventory.length = 80;
  }
  save.updatedAt = Date.now();

  return {
    ok: true,
    items,
    goldSpent: cost,
  };
}

export function sortInventory(items: GearItem[]): GearItem[] {
  return items.slice().sort((a, b) => {
    const rDiff = RARITIES[b.rarity].order - RARITIES[a.rarity].order;
    if (rDiff !== 0) return rDiff;
    return computeItemPower(b) - computeItemPower(a);
  });
}
