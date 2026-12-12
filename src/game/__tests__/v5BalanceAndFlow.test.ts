import { describe, expect, it } from 'vitest';
import uiSource from '../../ui/UIManager.ts?raw';
import { GameEngine } from '../GameEngine';
import { SeededRng } from '../core/Rng';
import { createDefaultSave } from '../core/Storage';
import {
  BIOME_IDS,
  CHARACTERS,
  getTalentCost,
  TALENT_IDS,
  TALENTS,
  WEAPONS,
} from '../data/catalog';
import {
  FORGE_MULTI_COST,
  FORGE_PITY_THRESHOLD,
  FORGE_SINGLE_COST,
  RARITIES,
  RARITY_ORDER,
} from '../data/equipmentCatalog';
import { WorldLandmarks } from '../render/WorldLandmarks';
import { forgeEquipment, rollRarity } from '../systems/EquipmentSystem';
import { InputController } from '../systems/InputController';
import {
  computeStageMultipliers,
  generateStageConfig,
  getTierMeta,
  TIER_META,
} from '../systems/StageGenerator';
import type { CombatHost, ShockwaveEffect } from '../systems/WeaponSystem';
import type { BiomeId } from '../types';

function createMockCtx(): CanvasRenderingContext2D {
  const noop = () => undefined;
  const mockGradient = { addColorStop: noop };
  const proxy = new Proxy(
    {
      globalAlpha: 1,
      fillStyle: '#000',
      strokeStyle: '#000',
      lineWidth: 1,
      lineCap: 'butt',
      lineJoin: 'miter',
      font: '12px monospace',
      textAlign: 'left',
      textBaseline: 'alphabetic',
      save: noop,
      restore: noop,
      translate: noop,
      rotate: noop,
      scale: noop,
      setTransform: noop,
      beginPath: noop,
      closePath: noop,
      moveTo: noop,
      lineTo: noop,
      quadraticCurveTo: noop,
      bezierCurveTo: noop,
      arc: noop,
      ellipse: noop,
      rect: noop,
      fill: noop,
      stroke: noop,
      clip: noop,
      fillRect: noop,
      strokeRect: noop,
      clearRect: noop,
      fillText: noop,
      strokeText: noop,
      drawImage: noop,
      setLineDash: noop,
      createLinearGradient: () => mockGradient,
      createRadialGradient: () => mockGradient,
    },
    {
      get(target, prop) {
        if (prop in target) {
          return (target as Record<PropertyKey, unknown>)[prop];
        }
        return noop;
      },
      set(target, prop, value) {
        (target as Record<PropertyKey, unknown>)[prop] = value;
        return true;
      },
    },
  );
  return proxy as unknown as CanvasRenderingContext2D;
}

function getTotalLoadoutLevels(engine: GameEngine): number {
  let total = 0;
  for (const w of engine.weaponSystem.weapons.values()) {
    total += w.level;
  }
  for (const lvl of engine.weaponSystem.passives.values()) {
    total += lvl;
  }
  return total;
}

describe('v5 Polish Sprint Verification', () => {
  describe('Zero Consecutive Level-Up Interruptions & Smart Multi-Level Batching', () => {
    it('batches burst multi-level XP into ONE modal, auto-applies banked levels, returns straight to playing, and enforces post-modal grace cooldown', () => {
      const banners: string[] = [];
      const engine = new GameEngine({
        onBanner: (text) => banners.push(text),
      });
      engine.startRun({
        mode: 'stage',
        tier: 1,
        characterId: 'nightblade',
        seed: 'V5_BATCH_XP',
        biome: 'neon_ruins',
        saveData: createDefaultSave(),
        headless: true,
      });

      const host = (engine as unknown as { createCombatHost(): CombatHost }).createCombatHost();
      const levelsBefore = getTotalLoadoutLevels(engine);
      expect(levelsBefore).toBe(1); // starter weapon Lv.1

      // Drop massive burst XP right on top of the player (enough for 4+ levels at once!)
      // Lv1->2: 28, Lv2->3: 48, Lv3->4: 72, Lv4->5: 100 (total 248 XP for 4 levels)
      engine.spawnPickup('xp_large', 0, 0, 420);
      engine.step(1 / 30);

      expect(engine.getState()).toBe('levelup');
      const choices = engine.getPendingUpgrades();
      expect(choices.length).toBeGreaterThanOrEqual(3);

      const hudAtModal = engine.getHudSnapshot();
      expect(hudAtModal.level).toBeGreaterThanOrEqual(5);
      expect(hudAtModal.pendingLevelUps ?? 0).toBeGreaterThanOrEqual(3);

      const expectedBatch = 1 + (hudAtModal.pendingLevelUps ?? 0);
      expect(expectedBatch).toBeGreaterThanOrEqual(4);
      for (const c of choices) {
        expect(c.batchedLevels).toBe(expectedBatch);
      }

      // Picking ONE card must apply the pick + auto-apply ALL extra banked levels
      // and return IMMEDIATELY to 'playing' (NEVER chaining into another 'levelup'!)
      const pick = choices[0];
      expect(engine.applyUpgradeChoice(pick.id)).toBe(true);
      expect(engine.getState()).toBe('playing');

      const hudAfterPick = engine.getHudSnapshot();
      expect(hudAfterPick.pendingLevelUps).toBe(0);
      expect(getTotalLoadoutLevels(engine)).toBe(levelsBefore + expectedBatch);
      expect(banners.some((b) => b.includes('连升 +'))).toBe(true);

      // Post-modal combat grace cooldown (3.5s): burst XP during grace window must NOT interrupt combat!
      engine.spawnPickup('xp_large', 0, 0, 600);
      for (let i = 0; i < 15; i++) {
        host.player.hp = host.player.maxHp;
        engine.step(1 / 30); // ~0.5s total
        expect(engine.getState()).toBe('playing');
      }
      expect(engine.getHudSnapshot().pendingLevelUps ?? 0).toBeGreaterThan(0);

      // Once the ~3.5s grace cooldown finishes, the queued level-up opens smoothly
      let openedAfterCooldown = false;
      for (let i = 0; i < 140; i++) {
        host.player.hp = host.player.maxHp;
        engine.step(1 / 30);
        if (engine.getState() === 'levelup') {
          openedAfterCooldown = true;
          break;
        }
      }
      expect(openedAfterCooldown).toBe(true);
    });

    it('prioritizes ready Lv.5 weapon evolution during smart banked-level auto-apply', () => {
      const engine = new GameEngine();
      engine.startRun({
        mode: 'stage',
        tier: 1,
        characterId: 'nightblade',
        seed: 'V5_AUTO_EVO',
        biome: 'neon_ruins',
        saveData: createDefaultSave(),
        headless: true,
      });

      // Bring starter weapon (pulse_katana) to Lv.5 and own its evolution passive (overclock)
      for (let i = 0; i < 4; i++) {
        engine.weaponSystem.addOrUpgradeWeapon('pulse_katana');
      }
      engine.weaponSystem.addOrUpgradePassive(WEAPONS.pulse_katana.evolutionPassive);
      expect(engine.weaponSystem.getEvolvableWeapons()).toContain('pulse_katana');

      // Trigger a multi-level burst
      engine.spawnPickup('xp_large', 0, 0, 350);
      engine.step(1 / 30);
      expect(engine.getState()).toBe('levelup');

      const choices = engine.getPendingUpgrades();
      // Deliberately pick a non-evolution card if available so banked auto-apply handles the evolution
      const nonEvo = choices.find((c) => !c.isEvolution) ?? choices[0];
      expect(engine.applyUpgradeChoice(nonEvo.id)).toBe(true);
      expect(engine.getState()).toBe('playing');

      const katana = engine.weaponSystem.weapons.get('pulse_katana');
      expect(katana?.evolved).toBe(true);
      expect(katana?.level).toBe(6);
    });
  });

  describe('Chest Never Chains Straight into Level-Up & Input Reset', () => {
    it('returns cleanly to playing after closeChest() even when pendingLevelUps > 0, and respects combat grace window', () => {
      const engine = new GameEngine();
      engine.startRun({
        mode: 'stage',
        tier: 1,
        characterId: 'volt',
        seed: 'V5_CHEST_FLOW',
        biome: 'plasma_reactor',
        saveData: createDefaultSave(),
        headless: true,
      });

      const host = (engine as unknown as { createCombatHost(): CombatHost }).createCombatHost();

      // Step 1: Trigger one level-up and resolve it so we enter the 3.5s upgradeModalCooldown
      engine.spawnPickup('xp_large', 0, 0, 60);
      engine.step(1 / 30);
      expect(engine.getState()).toBe('levelup');
      engine.applyUpgradeChoice(engine.getPendingUpgrades()[0].id);
      expect(engine.getState()).toBe('playing');

      // Step 2: While inside cooldown, collect massive XP so pendingLevelUps > 0, then collect a Supply Chest
      engine.spawnPickup('xp_large', 0, 0, 500);
      engine.step(1 / 30);
      expect(engine.getState()).toBe('playing');
      expect(engine.getHudSnapshot().pendingLevelUps ?? 0).toBeGreaterThan(0);

      // Queue an overdrive press before chest opens to verify input.reset() clears stale input
      engine.input.requestOverdrive();

      engine.spawnPickup('chest', 0, 0, 1);
      engine.step(1 / 30);
      expect(engine.getState()).toBe('chest');
      expect(engine.getPendingChest()).not.toBeNull();
      expect(engine.input.consumeOverdriveRequest()).toBe(false);

      // Step 3: Close chest -> MUST return straight to 'playing', NEVER straight to 'levelup'!
      const pendingBeforeClose = engine.getHudSnapshot().pendingLevelUps ?? 0;
      expect(pendingBeforeClose).toBeGreaterThan(0);

      engine.closeChest();
      expect(engine.getState()).toBe('playing');
      expect(engine.getPendingChest()).toBeNull();
      expect(engine.getHudSnapshot().pendingLevelUps).toBe(pendingBeforeClose);

      // Step 4: Smooth uninterrupted combat for at least 2.0s after closing chest
      for (let i = 0; i < 60; i++) {
        host.player.hp = host.player.maxHp;
        engine.step(1 / 30);
        expect(engine.getState()).toBe('playing');
      }

      // Step 5: Once the 2.8s post-chest grace window elapses, the queued level-up opens cleanly
      let openedQueuedLevelUp = false;
      for (let i = 0; i < 60; i++) {
        host.player.hp = host.player.maxHp;
        engine.step(1 / 30);
        if (engine.getState() === 'levelup') {
          openedQueuedLevelUp = true;
          break;
        }
      }
      expect(openedQueuedLevelUp).toBe(true);
    });

    it('completely clears joystick, movement vector, and overdrive queue on InputController.reset()', () => {
      const input = new InputController();
      input.requestOverdrive();
      // Simulate internal joystick/key state reset contract
      input.reset();
      expect(input.consumeOverdriveRequest()).toBe(false);
      expect(input.getMoveVector()).toEqual({ x: 0, y: 0 });
      expect(input.getJoystickState().active).toBe(false);
      expect(input.getJoystickState().vx).toBe(0);
      expect(input.getJoystickState().vy).toBe(0);
    });
  });

  describe('Holistic Meta Economy & Tier 1-5 Difficulty/Reward Ladder', () => {
    it('enforces exponential talent costs across all 6 talents (Lv.9 >> Lv.0)', () => {
      for (const id of TALENT_IDS) {
        const def = TALENTS[id];
        let prev = -1;
        for (let lv = 0; lv < def.maxLevel; lv++) {
          const cost = getTalentCost(id, lv);
          const expected = Math.round(
            def.baseCost * Math.pow(1.48, lv) + def.costStep * lv,
          );
          expect(cost).toBe(expected);
          expect(cost).toBeGreaterThan(prev);
          prev = cost;
        }
      }

      const mightLv0 = getTalentCost('might', 0);
      const mightLv9 = getTalentCost('might', 9);
      expect(mightLv0).toBe(220);
      expect(mightLv9).toBeGreaterThan(mightLv0 * 25); // ~8750 vs 220
    });

    it('enforces rebalanced character unlocks, Forge costs/pity, and rarity scaling', () => {
      expect(CHARACTERS.nightblade.unlockCost).toBe(0);
      expect(CHARACTERS.volt.unlockCost).toBe(1800);
      expect(CHARACTERS.aegis.unlockCost).toBe(3600);

      expect(FORGE_SINGLE_COST).toBe(550);
      expect(FORGE_MULTI_COST).toBe(2400);
      expect(FORGE_PITY_THRESHOLD).toBe(10);

      // Verify smoothed rarity multipliers & reforge/salvage economy
      expect(RARITIES.common.statMultiplier).toBe(1.0);
      expect(RARITIES.uncommon.statMultiplier).toBe(1.22);
      expect(RARITIES.rare.statMultiplier).toBe(1.48);
      expect(RARITIES.epic.statMultiplier).toBe(1.82);
      expect(RARITIES.legendary.statMultiplier).toBe(2.25);

      expect(RARITIES.rare.reforgeGoldCost).toBe(220);
      expect(RARITIES.rare.reforgeCoreCost).toBe(8);
      expect(RARITIES.epic.reforgeGoldCost).toBe(480);
      expect(RARITIES.epic.reforgeCoreCost).toBe(16);
      expect(RARITIES.legendary.reforgeGoldCost).toBe(950);
      expect(RARITIES.legendary.reforgeCoreCost).toBe(30);

      for (let i = 1; i < RARITY_ORDER.length; i++) {
        const lo = RARITIES[RARITY_ORDER[i - 1]];
        const hi = RARITIES[RARITY_ORDER[i]];
        expect(hi.statMultiplier).toBeGreaterThan(lo.statMultiplier);
        expect(hi.salvageGold).toBeGreaterThan(lo.salvageGold);
        expect(hi.salvageCores).toBeGreaterThan(lo.salvageCores);
        expect(hi.reforgeGoldCost).toBeGreaterThan(lo.reforgeGoldCost);
        expect(hi.reforgeCoreCost).toBeGreaterThan(lo.reforgeCoreCost);
      }

      // Forge pity guarantee: 10 single rolls must yield at least one Epic+ and reset pity
      const save = createDefaultSave();
      save.gold = FORGE_SINGLE_COST * FORGE_PITY_THRESHOLD;
      save.forgePityCounter = 0;
      const rng = new SeededRng('V5_PITY_CHECK');
      let sawEpicPlus = false;
      for (let i = 0; i < FORGE_PITY_THRESHOLD; i++) {
        const res = forgeEquipment(save, 'single', rng);
        expect(res.ok).toBe(true);
        if (RARITIES[res.items[0].rarity].order >= RARITIES.epic.order) {
          sawEpicPlus = true;
        }
      }
      expect(sawEpicPlus).toBe(true);
      expect(save.gold).toBe(0);

      // Climbing to Tier 5 meaningfully boosts Epic & Legendary drop odds vs Tier 1
      const rngT1 = new SeededRng('RARITY_CURVE_T1');
      const rngT5 = new SeededRng('RARITY_CURVE_T5');
      let t1EpicPlus = 0;
      let t5EpicPlus = 0;
      const samples = 600;
      for (let i = 0; i < samples; i++) {
        if (RARITIES[rollRarity(rngT1, 1, 0)].order >= RARITIES.epic.order) t1EpicPlus += 1;
        if (RARITIES[rollRarity(rngT5, 5, 0)].order >= RARITIES.epic.order) t5EpicPlus += 1;
      }
      expect(t5EpicPlus).toBeGreaterThan(t1EpicPlus * 3);
    });

    it('enforces strictly ascending Tier 1 < Tier 2 < Tier 3 < Tier 4 < Tier 5 ladder with T5 HP >= 6.0x and Gold >= 3.5x', () => {
      const expectedNames = ['新兵', '精锐', '噩梦', '炼狱', '深渊'];
      const tiers = [1, 2, 3, 4, 5].map((tier) => ({
        tier,
        meta: getTierMeta(tier),
        mults: computeStageMultipliers(tier, 'stage', [], 0),
        cfg: generateStageConfig({ seed: `LADDER_T${tier}`, mode: 'stage', tier }),
      }));

      for (let i = 0; i < tiers.length; i++) {
        const t = tiers[i];
        expect(TIER_META[t.tier]).toBeDefined();
        expect(t.meta.name).toBe(expectedNames[i]);
        expect(t.cfg.tierName).toBe(expectedNames[i]);

        if (i > 0) {
          const prev = tiers[i - 1].mults;
          expect(t.mults.enemyHpMultiplier).toBeGreaterThan(prev.enemyHpMultiplier);
          expect(t.mults.enemyDamageMultiplier).toBeGreaterThan(prev.enemyDamageMultiplier);
          expect(t.mults.enemySpeedMultiplier).toBeGreaterThan(prev.enemySpeedMultiplier);
          expect(t.mults.spawnRateMultiplier).toBeGreaterThan(prev.spawnRateMultiplier);
          expect(t.mults.goldMultiplier).toBeGreaterThan(prev.goldMultiplier);
          expect(t.mults.scoreMultiplier).toBeGreaterThan(prev.scoreMultiplier);
        }
      }

      // T1 baseline and T5 apex targets
      expect(tiers[0].mults.enemyHpMultiplier).toBe(1.0);
      expect(tiers[0].mults.goldMultiplier).toBe(1.0);
      expect(tiers[4].mults.enemyHpMultiplier).toBeGreaterThanOrEqual(6.0);
      expect(tiers[4].mults.goldMultiplier).toBeGreaterThanOrEqual(3.5);
      expect(tiers[4].mults.scoreMultiplier).toBeGreaterThanOrEqual(3.5);

      // Endless mode exposes '无尽' tierName and starts from T1-like baseline
      const endlessCfg = generateStageConfig({ seed: 'V5_ENDLESS', mode: 'endless', tier: 5 });
      expect(endlessCfg.tierName).toBe('无尽');
      const endlessBase = computeStageMultipliers(5, 'endless', [], 0);
      expect(endlessBase.enemyHpMultiplier).toBe(1.0);
    });
  });

  describe('WorldLandmarks Deterministic Generation & Headless Safety', () => {
    it('generates distinct deterministic landmarks for all 4 biomes and runs safely without DOM/Canvas', () => {
      const landmarksA = new WorldLandmarks();
      const landmarksB = new WorldLandmarks();

      expect(() => landmarksA.init()).not.toThrow();
      expect(() => landmarksB.init()).not.toThrow();

      const mockCtx = createMockCtx();
      const kindsByBiome = new Map<BiomeId, Set<string>>();

      for (const biome of BIOME_IDS) {
        const listA = landmarksA.getLandmarks(biome, 2800);
        const listB = landmarksB.getLandmarks(biome, 2800);

        // 50-65 handcrafted architectural landmarks per biome, 100% deterministic
        expect(listA.length).toBeGreaterThanOrEqual(50);
        expect(listA.length).toBeLessThanOrEqual(65);
        expect(listA).toEqual(listB);

        // Spawn centerpiece at (0, 0)
        expect(listA[0].x).toBe(0);
        expect(listA[0].y).toBe(0);
        expect(listA[0].biome).toBe(biome);

        const kinds = new Set<string>();
        for (const lm of listA) {
          expect(lm.biome).toBe(biome);
          expect(Number.isFinite(lm.x)).toBe(true);
          expect(Number.isFinite(lm.y)).toBe(true);
          expect(lm.radius).toBeGreaterThan(0);
          expect(lm.cullRadius).toBeGreaterThanOrEqual(lm.radius);
          kinds.add(lm.kind);
        }
        expect(kinds.size).toBeGreaterThanOrEqual(3);
        kindsByBiome.set(biome, kinds);

        // Headless rendering calls with mock 2D context must never throw
        expect(() =>
          landmarksA.drawParallaxDepth(mockCtx, biome, 120, -80, 430, 760, 12.5),
        ).not.toThrow();
        expect(() =>
          landmarksA.drawLandmarks(mockCtx, biome, 2800, 120, -80, 430, 760, 12.5),
        ).not.toThrow();
      }

      // Every biome must have completely distinct landmark kinds (no shared generic props)
      const allBiomeEntries = Array.from(kindsByBiome.entries());
      for (let i = 0; i < allBiomeEntries.length; i++) {
        for (let j = i + 1; j < allBiomeEntries.length; j++) {
          const overlap = Array.from(allBiomeEntries[i][1]).filter((k) =>
            allBiomeEntries[j][1].has(k),
          );
          expect(overlap).toHaveLength(0);
        }
      }

      // Persistent battle scorch decal ring buffer handles > 36 shockwaves cleanly headless
      const shockwaves: ShockwaveEffect[] = [];
      for (let i = 0; i < 45; i++) {
        shockwaves.push({
          x: i * 40,
          y: -i * 25,
          radius: 12,
          maxRadius: 95,
          color: i % 2 === 0 ? '#ff6d00' : '#00f0ff',
          lineWidth: 5,
          life: 0.3,
          maxLife: 0.3,
        });
      }
      expect(() => landmarksA.syncShockwaves(shockwaves, 5.0, 'neon_ruins')).not.toThrow();
      expect(() => landmarksA.drawScorchDecals(mockCtx, 200, -100, 430, 760, 6.0)).not.toThrow();
      expect(() => landmarksA.drawScorchDecals(mockCtx, 200, -100, 430, 760, 25.0)).not.toThrow();
      expect(() => landmarksA.reset()).not.toThrow();
    });
  });

  describe('Chest Skip Modal & Layout Audit (UIManager.ts & main.css)', () => {
    it('guards against stale roulette timers, NaN empty-item loops, duplicate rows, stuck modals, and off-screen claim buttons', async () => {
      const fsSpecifier = 'node:fs';
      const { readFileSync } = (await import(/* @vite-ignore */ fsSpecifier)) as {
        readFileSync: (path: URL, encoding: 'utf8') => string;
      };
      const cssSource = readFileSync(new URL('../../styles/main.css', import.meta.url), 'utf8');

      // 1. Monotonic session guard prevents stale setTimeout ticks after skip or close
      expect(uiSource).toContain('private rouletteSessionId = 0;');
      expect(uiSource).toContain('if (sessionId !== this.rouletteSessionId || this.rouletteFinished) return;');

      // 2. Empty items / winnerIndices guard prevents NaN totalSteps infinite loop
      expect(uiSource).toContain('if (reward.items.length === 0)');
      expect(uiSource).toContain('winnerIndices.length > 0 ? winnerIndices[winnerIndices.length - 1] : 0');

      // 3. Skip immediately clears reward list before rebuilding (zero duplicates), hides skip btn, enables claim btn
      expect(uiSource).toContain("list.innerHTML = '';");
      expect(uiSource).toContain("skipBtn.style.display = 'none';");
      expect(uiSource).toContain("claimBtn.textContent = '✅ 全部收下';");

      // 4. closeChestModal clears DOM modalLayer BEFORE notifying engine.closeChest()
      const closeFnMatch = uiSource.match(/private closeChestModal\(\): void \{[\s\S]*?\n  \}/);
      expect(closeFnMatch).not.toBeNull();
      const closeFnBody = closeFnMatch![0];
      const clearDomIdx = closeFnBody.indexOf("this.modalLayer.innerHTML = '';");
      const engineCloseIdx = closeFnBody.indexOf('this.engine.closeChest();');
      expect(clearDomIdx).toBeGreaterThan(-1);
      expect(engineCloseIdx).toBeGreaterThan(clearDomIdx);

      // 5. CSS flex column layout + sticky footer guarantees Skip & Claim stay visible on compact mobile screens
      expect(cssSource).toMatch(/\.chest-modal-card\s*\{[^}]*max-height:\s*86dvh[^}]*display:\s*flex[^}]*flex-direction:\s*column[^}]*overflow:\s*hidden/s);
      expect(cssSource).toMatch(/\.chest-modal-card\s+\.modal-scroll\s*\{[^}]*flex:\s*1 1 auto[^}]*min-height:\s*0[^}]*overflow-y:\s*auto/s);
      expect(cssSource).toMatch(/\.chest-modal-card\s+\.action-row\s*\{[^}]*flex-shrink:\s*0[^}]*position:\s*sticky/s);
    });
  });
});
