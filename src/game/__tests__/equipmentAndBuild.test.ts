import { describe, expect, it } from 'vitest';
import { GameEngine } from '../GameEngine';
import { SeededRng } from '../core/Rng';
import { createDefaultSave, mergeSaves, sanitizeSaveData } from '../core/Storage';
import {
  BIOME_IDS,
  CHARACTERS,
  ENEMIES,
  getEvolutionForWeapon,
  getWeaponsUsingPassive,
  MUTATOR_IDS,
  PASSIVE_IDS,
  PASSIVES,
  WEAPON_IDS,
  WEAPONS,
} from '../data/catalog';
import {
  AFFIX_IDS,
  AFFIXES,
  FORGE_MULTI_COST,
  FORGE_MULTI_COUNT,
  FORGE_SINGLE_COST,
  GEAR_SET_IDS,
  GEAR_SETS,
  GEAR_SLOT_IDS,
  GEAR_SLOTS,
  LEGENDARY_ASPECT_IDS,
  RARITIES,
  RARITY_ORDER,
} from '../data/equipmentCatalog';
import {
  autoSalvageLowRarity,
  compareGearWithEquipped,
  computeGearStats,
  equipItem,
  forgeEquipment,
  getReforgeCost,
  reforgeEquipment,
  rollEquipment,
  rollRunLoot,
  salvageEquipment,
  unequipSlot,
} from '../systems/EquipmentSystem';
import {
  ENDLESS_SHIFT_INTERVAL_SEC,
  generateStageConfig,
  shiftEndlessBiome,
  spawnStageObjective,
  STAGE_DURATION_SEC,
  updateHazards,
} from '../systems/StageGenerator';
import type { GearItem, GearSlotId } from '../types';

describe('Procedural Stage Generation', () => {
  it('generates deterministic, reproducible stages for identical seeds', () => {
    const a = generateStageConfig({ seed: 'NEON99', mode: 'stage', tier: 3 });
    const b = generateStageConfig({ seed: 'neon99', mode: 'stage', tier: 3 });

    expect(a.seed).toBe('NEON99');
    expect(b.seed).toBe('NEON99');
    expect(a.numericSeed).toBe(b.numericSeed);
    expect(a.biome).toBe(b.biome);
    expect(a.mutators).toEqual(b.mutators);
    expect(a.scoreMultiplier).toBe(b.scoreMultiplier);
    expect(a.enemyHpMultiplier).toBe(b.enemyHpMultiplier);
    expect(a.durationSec).toBe(STAGE_DURATION_SEC);
    expect(a.hazards).toEqual(b.hazards);
    expect(a.hazards.length).toBeGreaterThanOrEqual(12);
    expect(a.mutators.length).toBe(2); // tier >= 3 gets 2 mutators
  });

  it('produces distinct stage configurations across different seeds and covers all 4 biomes', () => {
    expect(BIOME_IDS).toHaveLength(4);
    expect(MUTATOR_IDS).toHaveLength(6);

    const seenBiomes = new Set<string>();
    const seenMutators = new Set<string>();
    for (let i = 0; i < 40; i++) {
      const cfg = generateStageConfig({
        seed: `SEED_${i}`,
        mode: 'stage',
        tier: 2,
      });
      seenBiomes.add(cfg.biome);
      for (const m of cfg.mutators) seenMutators.add(m);
    }
    expect(seenBiomes.size).toBe(4);
    expect(seenMutators.size).toBe(6);
  });

  it('shifts biomes in endless mode, stacks mutators up to 4, and escalates multipliers', () => {
    expect(ENDLESS_SHIFT_INTERVAL_SEC).toBe(75);
    let cfg = generateStageConfig({ seed: 'ENDLESS42', mode: 'endless', tier: 2 });
    expect(cfg.durationSec).toBe(0);
    expect(cfg.mutators.length).toBe(2);

    const firstShift = shiftEndlessBiome(cfg, 1, 100, -50);
    expect(firstShift.biome).not.toBe(cfg.biome);
    expect(firstShift.mutators.length).toBe(3);
    expect(firstShift.addedMutator).not.toBeNull();
    expect(firstShift.enemyHpMultiplier).toBeGreaterThan(cfg.enemyHpMultiplier);
    expect(firstShift.scoreMultiplier).toBeGreaterThan(cfg.scoreMultiplier);
    expect(firstShift.hazards.length).toBeGreaterThan(0);

    // Determinism of shift
    const firstShiftRepeat = shiftEndlessBiome(cfg, 1, 100, -50);
    expect(firstShiftRepeat).toEqual(firstShift);

    // Apply consecutive shifts and ensure mutators cap at 4
    cfg = {
      ...cfg,
      biome: firstShift.biome,
      mutators: firstShift.mutators,
      hazards: firstShift.hazards,
    };
    const secondShift = shiftEndlessBiome(cfg, 2, 0, 0);
    expect(secondShift.mutators.length).toBe(4);

    cfg = {
      ...cfg,
      biome: secondShift.biome,
      mutators: secondShift.mutators,
    };
    const thirdShift = shiftEndlessBiome(cfg, 3, 0, 0);
    expect(thirdShift.mutators.length).toBe(4);
    expect(thirdShift.addedMutator).toBeNull();
  });

  it('updates periodic hazards through telegraph and active phases and spawns valid objectives', () => {
    const reactor = generateStageConfig({
      seed: 'REACTOR1',
      mode: 'stage',
      tier: 1,
      biome: 'plasma_reactor',
    });
    const fissure = reactor.hazards.find((h) => h.type === 'lava_fissure');
    expect(fissure).toBeDefined();

    let sawTelegraph = false;
    let sawActive = false;
    let sawIdle = false;
    for (let step = 0; step < 120; step++) {
      updateHazards(reactor.hazards, 0.1);
      if (fissure!.isTelegraphing) sawTelegraph = true;
      if (fissure!.isActive) sawActive = true;
      if (!fissure!.isActive && !fissure!.isTelegraphing) sawIdle = true;
    }
    expect(sawTelegraph).toBe(true);
    expect(sawActive).toBe(true);
    expect(sawIdle).toBe(true);

    const rng = new SeededRng('OBJ-TEST');
    const beacon = spawnStageObjective({
      rng,
      playerX: 100,
      playerY: -80,
      tier: 2,
      elapsedSec: 60,
      index: 1,
      type: 'capture_beacon',
    });
    const hive = spawnStageObjective({
      rng,
      playerX: 100,
      playerY: -80,
      tier: 2,
      elapsedSec: 60,
      index: 2,
      type: 'destroy_hive',
    });
    const golden = spawnStageObjective({
      rng,
      playerX: 100,
      playerY: -80,
      tier: 2,
      elapsedSec: 60,
      index: 3,
      type: 'hunt_golden',
    });

    expect(beacon.rewardScore).toBeGreaterThan(0);
    expect(hive.maxHp).toBeGreaterThan(0);
    expect(golden.maxHp).toBeGreaterThan(0);
  });
});

describe('Equipment System, Affixes, Sets & Armory State Transitions', () => {
  it('defines 24+ affixes, 4 slots, 5 rarities, 4 sets, and 6 legendary aspects', () => {
    expect(AFFIX_IDS.length).toBeGreaterThanOrEqual(24);
    expect(GEAR_SLOT_IDS).toHaveLength(4);
    expect(RARITY_ORDER).toHaveLength(5);
    expect(GEAR_SET_IDS).toHaveLength(4);
    expect(LEGENDARY_ASPECT_IDS).toHaveLength(6);
  });

  it('rolls valid gear across all 5 rarities and 4 slots with legendary aspects only on legendary items', () => {
    const rng = new SeededRng('GEAR-ROLL-MATRIX');

    for (const slot of GEAR_SLOT_IDS) {
      for (const rarity of RARITY_ORDER) {
        const item = rollEquipment({ rng, slot, rarity, level: 3 });

        expect(item.slot).toBe(slot);
        expect(item.rarity).toBe(rarity);
        expect(GEAR_SLOTS[slot].mainAffixes).toContain(item.mainStat.id);
        expect(item.mainStat.value).toBeGreaterThan(0);
        expect(item.affixes).toHaveLength(RARITIES[rarity].affixCount);

        // No duplicate affix IDs between mainStat and secondary affixes
        const ids = [item.mainStat.id, ...item.affixes.map((a) => a.id)];
        expect(new Set(ids).size).toBe(ids.length);

        for (const af of item.affixes) {
          expect(AFFIXES[af.id]).toBeDefined();
          expect(af.value).toBeGreaterThan(0);
          if (AFFIXES[af.id].slots) {
            expect(AFFIXES[af.id].slots).toContain(slot);
          }
        }

        if (rarity === 'legendary') {
          expect(item.legendaryAspect).toBeDefined();
          expect(LEGENDARY_ASPECT_IDS).toContain(item.legendaryAspect);
        } else {
          expect(item.legendaryAspect).toBeUndefined();
        }
      }
    }
  });

  it('activates 2-piece and 4-piece set resonance bonuses for all 4 gear sets', () => {
    for (const setId of GEAR_SET_IDS) {
      const def = GEAR_SETS[setId];
      const makePiece = (slot: GearSlotId, idx: number): GearItem => ({
        uid: `${setId}_${slot}_${idx}`,
        name: `${def.name}_${slot}`,
        slot,
        rarity: 'epic',
        level: 2,
        setId,
        mainStat: { id: 'flat_hp', value: 20 },
        affixes: [],
        reforgeCount: 0,
        createdAt: 1,
      });

      const twoPieceStats = computeGearStats({
        weapon_core: makePiece('weapon_core', 1),
        exo_armor: makePiece('exo_armor', 2),
        thruster: null,
        neural_chip: null,
      });

      expect(twoPieceStats.activeSets).toHaveLength(1);
      expect(twoPieceStats.activeSets[0]).toEqual({
        setId,
        count: 2,
        has2pc: true,
        has4pc: false,
      });
      expect(twoPieceStats.set4pcFlags[setId]).toBe(false);
      expect(twoPieceStats.synergyDamagePct[def.synergy]).toBe(0);

      if (setId === 'phantom') expect(twoPieceStats.critRate).toBeCloseTo(0.12, 4);
      if (setId === 'thunder') expect(twoPieceStats.cooldownPct).toBeCloseTo(0.1, 4);
      if (setId === 'nova') expect(twoPieceStats.areaPct).toBeCloseTo(0.18, 4);
      if (setId === 'void') {
        expect(twoPieceStats.xpGainPct).toBeCloseTo(0.2, 4);
        expect(twoPieceStats.scoreBonusPct).toBeCloseTo(0.2, 4);
      }

      const fourPieceStats = computeGearStats({
        weapon_core: makePiece('weapon_core', 1),
        exo_armor: makePiece('exo_armor', 2),
        thruster: makePiece('thruster', 3),
        neural_chip: makePiece('neural_chip', 4),
      });

      expect(fourPieceStats.activeSets[0]).toEqual({
        setId,
        count: 4,
        has2pc: true,
        has4pc: true,
      });
      expect(fourPieceStats.set4pcFlags[setId]).toBe(true);
      expect(fourPieceStats.synergyDamagePct[def.synergy]).toBeCloseTo(0.35, 4);
      if (setId === 'void') {
        expect(fourPieceStats.overdriveChargePct).toBeCloseTo(0.45, 4);
      }
      expect(fourPieceStats.powerScore).toBeGreaterThan(twoPieceStats.powerScore);
    }
  });

  it('handles equip/unequip, forge (single & 5x guaranteed Epic+), salvage, and reforge transitions cleanly', () => {
    const save = createDefaultSave();
    save.gold = 5000;
    save.cores = 100;
    const rng = new SeededRng('ARMORY-FLOW');

    // Forge single
    const goldBeforeSingle = save.gold;
    const single = forgeEquipment(save, 'single', rng);
    expect(single.ok).toBe(true);
    expect(single.items).toHaveLength(1);
    expect(single.goldSpent).toBe(FORGE_SINGLE_COST);
    expect(save.gold).toBe(goldBeforeSingle - FORGE_SINGLE_COST);

    // Forge 5x multi guarantees at least one Epic+
    const goldBeforeMulti = save.gold;
    const multi = forgeEquipment(save, 'multi', rng);
    expect(multi.ok).toBe(true);
    expect(multi.items).toHaveLength(FORGE_MULTI_COUNT);
    expect(multi.goldSpent).toBe(FORGE_MULTI_COST);
    expect(save.gold).toBe(goldBeforeMulti - FORGE_MULTI_COST);
    const hasEpicPlus = multi.items.some(
      (item) => RARITIES[item.rarity].order >= RARITIES.epic.order,
    );
    expect(hasEpicPlus).toBe(true);

    // Equip an item from inventory & verify swap + compare preview
    const candidate = multi.items[0];
    const cmp = compareGearWithEquipped(save.equipped, candidate);
    expect(Number.isFinite(cmp.deltaPower)).toBe(true);

    const prevEquipped = save.equipped[candidate.slot];
    expect(equipItem(save, candidate.uid)).toBe(true);
    expect(save.equipped[candidate.slot]?.uid).toBe(candidate.uid);
    if (prevEquipped) {
      expect(save.inventory.some((i) => i.uid === prevEquipped.uid)).toBe(true);
    }

    // Unequip
    expect(unequipSlot(save, candidate.slot)).toBe(true);
    expect(save.equipped[candidate.slot]).toBeNull();
    expect(save.inventory[0].uid).toBe(candidate.uid);

    // Reforge
    const reforgeTarget = multi.items.find(
      (i) => RARITIES[i.rarity].order >= RARITIES.epic.order,
    )!;
    const cost = getReforgeCost(reforgeTarget);
    const goldPreReforge = save.gold;
    const coresPreReforge = save.cores;
    const oldMain = { ...reforgeTarget.mainStat };
    const reforgeRes = reforgeEquipment(save, reforgeTarget.uid, rng);
    expect(reforgeRes.ok).toBe(true);
    expect(reforgeRes.goldSpent).toBe(cost.gold);
    expect(reforgeRes.coresSpent).toBe(cost.cores);
    expect(save.gold).toBe(goldPreReforge - cost.gold);
    expect(save.cores).toBe(coresPreReforge - cost.cores);
    expect(reforgeTarget.reforgeCount).toBe(1);
    expect(reforgeTarget.mainStat).toEqual(oldMain);
    expect(reforgeTarget.affixes).toHaveLength(RARITIES[reforgeTarget.rarity].affixCount);

    // Reforge fails gracefully with insufficient resources
    save.cores = 0;
    const failReforge = reforgeEquipment(save, reforgeTarget.uid, rng);
    expect(failReforge.ok).toBe(false);
    expect(failReforge.goldSpent).toBe(0);

    // Auto-salvage low rarity (common & uncommon)
    const lowCommon = rollEquipment({ rng, rarity: 'common', slot: 'exo_armor' });
    const lowUncommon = rollEquipment({ rng, rarity: 'uncommon', slot: 'thruster' });
    const keepLegendary = rollEquipment({ rng, rarity: 'legendary', slot: 'neural_chip' });
    save.inventory.push(lowCommon, lowUncommon, keepLegendary);

    const lowCountBefore = save.inventory.filter(
      (i) => RARITIES[i.rarity].order <= RARITIES.uncommon.order,
    ).length;
    const goldPreSalvage = save.gold;
    const coresPreSalvage = save.cores;
    const salvageRes = autoSalvageLowRarity(save, 'uncommon');
    expect(salvageRes.salvagedCount).toBe(lowCountBefore);
    expect(salvageRes.coresGained).toBeGreaterThan(0);
    expect(salvageRes.goldGained).toBeGreaterThan(0);
    expect(save.gold).toBe(goldPreSalvage + salvageRes.goldGained);
    expect(save.cores).toBe(coresPreSalvage + salvageRes.coresGained);
    expect(save.inventory.some((i) => i.uid === keepLegendary.uid)).toBe(true);

    // Direct salvage by UID
    const directRes = salvageEquipment(save, [keepLegendary.uid]);
    expect(directRes.salvagedCount).toBe(1);
    expect(directRes.coresGained).toBe(RARITIES.legendary.salvageCores);
    expect(directRes.goldGained).toBe(RARITIES.legendary.salvageGold);

    // Forge fails when gold insufficient
    save.gold = 0;
    const failForge = forgeEquipment(save, 'single', rng);
    expect(failForge.ok).toBe(false);
    expect(failForge.items).toHaveLength(0);
  });

  it('drops scaled loot on run completion and safely merges cloud/local saves', () => {
    const rng = new SeededRng('RUN-LOOT');
    const victoryLoot = rollRunLoot({
      rng,
      mode: 'stage',
      tier: 4,
      victory: true,
      bossKills: 1,
      eliteKills: 2,
      score: 42000,
      durationSec: 290,
      magicFindPct: 0.3,
    });
    expect(victoryLoot.length).toBeGreaterThanOrEqual(3);
    expect(victoryLoot.length).toBeLessThanOrEqual(4);
    expect(RARITIES[victoryLoot[0].rarity].order).toBeGreaterThanOrEqual(
      RARITIES.epic.order,
    );

    const local = createDefaultSave();
    local.gold = 900;
    local.talents.might = 3;
    const remote = sanitizeSaveData({
      ...createDefaultSave(),
      gold: 500,
      cores: 45,
      talents: { might: 1, haste: 4 },
      unlockedCharacters: ['nightblade', 'volt'],
      updatedAt: local.updatedAt + 1000,
    });
    const merged = mergeSaves(local, remote);
    expect(merged.gold).toBe(900);
    expect(merged.cores).toBe(45);
    expect(merged.talents.might).toBe(3);
    expect(merged.talents.haste).toBe(4);
    expect(merged.unlockedCharacters).toContain('volt');
  });
});

describe('10 Weapons, 10 Super Evolutions & 8 Passives Catalog Integrity', () => {
  it('defines all 10 weapons, 10 unique Lv.6 super evolutions, 8 passives, 3 characters, and 8 enemies', () => {
    expect(WEAPON_IDS).toHaveLength(10);
    expect(PASSIVE_IDS).toHaveLength(8);
    expect(Object.keys(CHARACTERS)).toHaveLength(3);
    expect(Object.keys(ENEMIES)).toHaveLength(8);

    const evolvedNames = new Set<string>();
    const synergies = new Set<string>();

    for (const weaponId of WEAPON_IDS) {
      const def = WEAPONS[weaponId];
      expect(def.maxLevel).toBe(6);
      expect(def.projectilesPerLevel).toHaveLength(6);
      expect(PASSIVES[def.evolutionPassive]).toBeDefined();
      expect(def.evolvedName.length).toBeGreaterThan(0);
      evolvedNames.add(def.evolvedName);
      synergies.add(def.synergy);

      const evo = getEvolutionForWeapon(weaponId);
      expect(evo.passiveId).toBe(def.evolutionPassive);
      expect(evo.evolvedName).toBe(def.evolvedName);
      expect(getWeaponsUsingPassive(def.evolutionPassive)).toContain(weaponId);
    }

    // All 10 evolved super weapons have distinct names & cover all 4 synergies
    expect(evolvedNames.size).toBe(10);
    expect(synergies).toEqual(new Set(['slash', 'volt', 'blast', 'void']));

    // Multishot passive grants +1 at Lv1-4 and +2 at Lv5
    expect(PASSIVES.multishot_amp.effectPerLevel.projectilesAtLevels).toEqual([
      1, 1, 1, 1, 2,
    ]);

    // Every character starts with a valid weapon
    for (const ch of Object.values(CHARACTERS)) {
      expect(WEAPONS[ch.starterWeapon]).toBeDefined();
      expect(ch.ultimateDurationSec).toBeGreaterThan(0);
    }
  });

  it('unlocks all 10 Lv.6 Super Weapon Evolutions only when Lv.5 weapon + paired passive are held', () => {
    for (const weaponId of WEAPON_IDS) {
      const def = WEAPONS[weaponId];
      const engine = new GameEngine();
      engine.startRun({
        mode: 'endless',
        tier: 1,
        characterId: 'nightblade',
        seed: `EVO_${weaponId}`,
        headless: true,
      });

      // Bring weapon to Lv.5 without its evolution passive -> NOT evolvable yet
      engine.weaponSystem.reset(weaponId);
      for (let i = 0; i < 4; i++) {
        engine.weaponSystem.addOrUpgradeWeapon(weaponId);
      }
      expect(engine.weaponSystem.weapons.get(weaponId)?.level).toBe(5);
      expect(engine.weaponSystem.getEvolvableWeapons()).not.toContain(weaponId);

      // Acquire required evolution passive -> NOW evolvable!
      engine.weaponSystem.addOrUpgradePassive(def.evolutionPassive);
      expect(engine.weaponSystem.getEvolvableWeapons()).toContain(weaponId);

      // Chest reward or upgrade choices can evolve it cleanly to Lv.6 evolved
      const choices = engine.generateUpgradeChoices(20);
      const evoCard = choices.find(
        (c) => c.kind === 'evolution' && c.weaponId === weaponId,
      );
      expect(evoCard).toBeDefined();
      expect(evoCard!.isEvolution).toBe(true);
      expect(evoCard!.title).toBe(def.evolvedName);
      expect(evoCard!.nextLevel).toBe(6);

      engine.weaponSystem.addOrUpgradeWeapon(weaponId, { forceEvolve: true });
      const evolvedState = engine.weaponSystem.weapons.get(weaponId);
      expect(evolvedState?.level).toBe(6);
      expect(evolvedState?.evolved).toBe(true);
      expect(engine.weaponSystem.getEvolvableWeapons()).not.toContain(weaponId);
    }
  });

  it('generates infinite Endless Limit Break cards once all 6 weapon & 6 passive slots are maxed', () => {
    const engine = new GameEngine();
    engine.startRun({
      mode: 'endless',
      tier: 2,
      characterId: 'volt',
      seed: 'LIMITBREAK01',
      headless: true,
    });

    // Fill 6 weapons to Lv.6 evolved + 6 passives to maxLevel
    const sixWeapons = WEAPON_IDS.slice(0, 6);
    const sixPassives = Array.from(
      new Set(sixWeapons.map((w) => WEAPONS[w].evolutionPassive)),
    );
    for (const pid of PASSIVE_IDS) {
      if (sixPassives.length >= 6) break;
      if (!sixPassives.includes(pid)) sixPassives.push(pid);
    }

    for (const pid of sixPassives) {
      const maxLvl = PASSIVES[pid].maxLevel;
      for (let i = 0; i < maxLvl; i++) {
        engine.weaponSystem.addOrUpgradePassive(pid);
      }
    }
    for (const wid of sixWeapons) {
      for (let i = 0; i < 6; i++) {
        engine.weaponSystem.addOrUpgradeWeapon(wid, { forceEvolve: i >= 4 });
      }
    }

    const choices = engine.generateUpgradeChoices(3);
    expect(choices).toHaveLength(3);
    for (const card of choices) {
      expect(card.kind).toBe('limit_break');
      expect(card.isLimitBreak).toBe(true);
      expect(card.rarity).toBe('legendary');
      expect(card.bonusAffix).toBeDefined();
    }
  });
});
