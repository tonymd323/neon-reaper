import { describe, expect, it } from 'vitest';
import { GameEngine } from '../GameEngine';
import { createDefaultSave } from '../core/Storage';
import { computeGearStats } from '../systems/EquipmentSystem';
import type {
  CharacterId,
  GearItem,
  GearSlotId,
  LegendaryAspectId,
} from '../types';

function makeLegendaryLoadout(
  aspects: [
    LegendaryAspectId,
    LegendaryAspectId,
    LegendaryAspectId,
    LegendaryAspectId,
  ],
): Record<GearSlotId, GearItem> {
  const slots: GearSlotId[] = [
    'weapon_core',
    'exo_armor',
    'thruster',
    'neural_chip',
  ];
  const equipped = {} as Record<GearSlotId, GearItem>;
  slots.forEach((slot, i) => {
    equipped[slot] = {
      uid: `sim_leg_${slot}_${i}`,
      name: `测试神装_${slot}`,
      slot,
      rarity: 'legendary',
      level: 5,
      setId: 'phantom',
      mainStat:
        slot === 'exo_armor'
          ? { id: 'flat_hp', value: 180 }
          : slot === 'thruster'
            ? { id: 'cooldown_pct', value: 0.14 }
            : slot === 'neural_chip'
              ? { id: 'pickup_range_pct', value: 0.45 }
              : { id: 'attack_pct', value: 0.35 },
      affixes: [
        { id: 'crit_rate', value: 0.18 },
        { id: 'armor', value: 6 },
        { id: 'life_on_kill', value: 1.5 },
      ],
      legendaryAspect: aspects[i],
      reforgeCount: 0,
      createdAt: 1,
    };
  });
  return equipped;
}

function assertNoNaN(engine: GameEngine): void {
  const d = engine.getDebugStats();
  expect(Number.isNaN(d.elapsedSec)).toBe(false);
  expect(Number.isNaN(d.playerX)).toBe(false);
  expect(Number.isNaN(d.playerY)).toBe(false);
  expect(Number.isNaN(d.hp)).toBe(false);
  expect(Number.isNaN(d.maxHp)).toBe(false);
  expect(Number.isNaN(d.score)).toBe(false);
  expect(Number.isNaN(d.kills)).toBe(false);
  expect(Number.isNaN(d.overdriveCharge)).toBe(false);
  expect(Number.isFinite(d.playerX)).toBe(true);
  expect(Number.isFinite(d.playerY)).toBe(true);
  expect(Number.isFinite(d.score)).toBe(true);
}

describe('Headless Combat Simulation', () => {
  it('runs Stage Mode cleanly for 65+ simulated seconds with kills, leveling, score growth, overdrive, and pool recycling', () => {
    const save = createDefaultSave();
    save.talents.vitality = 6;
    save.talents.might = 5;
    save.talents.overdrive_core = 6;
    const gearStats = computeGearStats(
      makeLegendaryLoadout([
        'lightning_crit',
        'execute_boom',
        'kill_shockwave',
        'auto_magnet',
      ]),
    );

    const engine = new GameEngine();
    engine.startRun({
      mode: 'stage',
      tier: 1,
      characterId: 'nightblade',
      seed: 'SIMSTAGE01',
      biome: 'neon_ruins',
      saveData: save,
      gearStats,
      headless: true,
    });

    const dt = 1 / 30;
    let levelUpsHandled = 0;
    let chestsHandled = 0;
    let overdriveTriggers = 0;
    let sawEnemiesSpawned = false;
    let maxScore = 0;

    for (let step = 0; step < 30 * 75; step++) {
      const state = engine.getState();
      if (state === 'gameover' || state === 'victory') break;

      if (state === 'levelup') {
        const choices = engine.getPendingUpgrades();
        expect(choices.length).toBeGreaterThan(0);
        // Prefer evolutions, then weapons, then first choice
        const pick =
          choices.find((c) => c.isEvolution) ??
          choices.find((c) => c.kind === 'weapon') ??
          choices[0];
        expect(engine.applyUpgradeChoice(pick.id)).toBe(true);
        levelUpsHandled += 1;
        continue;
      }

      if (state === 'chest') {
        engine.closeChest();
        chestsHandled += 1;
        continue;
      }

      // Circle-kite smoothly so the player collects XP & dodges contact damage
      const angle = step * 0.035;
      engine.input.setProgrammaticVector(Math.cos(angle), Math.sin(angle));

      const dbgBefore = engine.getDebugStats();
      if (dbgBefore.overdriveCharge >= 100 && !dbgBefore.overdriveActive) {
        if (engine.triggerOverdrive()) {
          overdriveTriggers += 1;
        }
      }

      engine.step(dt);

      if (step % 30 === 0) {
        assertNoNaN(engine);
        const dbg = engine.getDebugStats();
        if (dbg.enemyCount > 0) sawEnemiesSpawned = true;
        if (dbg.score > maxScore) maxScore = dbg.score;
      }

      if (engine.getDebugStats().elapsedSec >= 65) {
        break;
      }
    }

    assertNoNaN(engine);
    const finalStats = engine.getDebugStats();
    expect(finalStats.elapsedSec).toBeGreaterThanOrEqual(60);
    expect(sawEnemiesSpawned).toBe(true);
    expect(finalStats.kills).toBeGreaterThan(25);
    expect(finalStats.score).toBeGreaterThan(500);
    expect(maxScore).toBeGreaterThan(0);
    expect(finalStats.level).toBeGreaterThan(1);
    expect(levelUpsHandled).toBeGreaterThan(0);
    expect(overdriveTriggers).toBeGreaterThanOrEqual(1);

    // Legendary aspects should have triggered during 65s of combat
    const totalProcs = Object.values(finalStats.legendaryProcs).reduce(
      (sum, n) => sum + n,
      0,
    );
    expect(totalProcs).toBeGreaterThan(0);
    expect(finalStats.legendaryProcs.auto_magnet).toBeGreaterThanOrEqual(2);

    // Object pools should have recycled particles/pickups/projectiles
    const totalPooled =
      finalStats.pooledParticles +
      finalStats.pooledPickups +
      finalStats.pooledProjectiles;
    expect(totalPooled).toBeGreaterThan(0);

    // Finalizing run produces valid RunSummary with dropped loot
    const summary = engine.endRun(false);
    expect(summary.mode).toBe('stage');
    expect(summary.kills).toBe(finalStats.kills);
    expect(summary.score).toBeGreaterThan(0);
    expect(summary.droppedGear.length).toBeGreaterThanOrEqual(1);
    expect(chestsHandled).toBeGreaterThanOrEqual(0);
  });

  it('runs Endless Mode for 100+ simulated seconds verifying 75s biome shift, escalating waves, overdrive, and legendary procs', () => {
    const save = createDefaultSave();
    save.talents.vitality = 8;
    save.talents.might = 7;
    save.talents.haste = 5;
    save.talents.overdrive_core = 8;

    const gearStats = computeGearStats(
      makeLegendaryLoadout([
        'lightning_crit',
        'bloodlust_combo',
        'overdrive_echo',
        'auto_magnet',
      ]),
    );

    const engine = new GameEngine();
    engine.startRun({
      mode: 'endless',
      tier: 1,
      characterId: 'volt',
      seed: 'ENDLESSSIM99',
      biome: 'plasma_reactor',
      saveData: save,
      gearStats,
      headless: true,
    });

    const initialBiome = engine.getStageConfig().biome;
    const initialMutatorCount = engine.getStageConfig().mutators.length;
    const dt = 1 / 30;
    let overdriveCount = 0;

    for (let step = 0; step < 30 * 125; step++) {
      const state = engine.getState();
      if (state === 'gameover' || state === 'victory') break;

      if (state === 'levelup') {
        const choices = engine.getPendingUpgrades();
        const pick =
          choices.find((c) => c.isEvolution) ??
          choices.find((c) => c.kind === 'weapon') ??
          choices[0];
        engine.applyUpgradeChoice(pick.id);
        continue;
      }

      if (state === 'chest') {
        engine.closeChest();
        continue;
      }

      // Dynamic figure-eight kiting
      const t = step * 0.04;
      engine.input.setProgrammaticVector(Math.cos(t), Math.sin(t * 0.7));

      const dbg = engine.getDebugStats();
      if (dbg.overdriveCharge >= 100 && !dbg.overdriveActive) {
        if (engine.triggerOverdrive()) {
          overdriveCount += 1;
        }
      }

      engine.step(dt);

      if (step % 45 === 0) {
        assertNoNaN(engine);
      }

      if (engine.getDebugStats().elapsedSec >= 102) {
        break;
      }
    }

    assertNoNaN(engine);
    const stats = engine.getDebugStats();
    expect(stats.elapsedSec).toBeGreaterThanOrEqual(100);
    expect(stats.biomeShiftCount).toBeGreaterThanOrEqual(1);
    expect(stats.biome).not.toBe(initialBiome);
    expect(engine.getStageConfig().mutators.length).toBeGreaterThan(
      initialMutatorCount,
    );
    expect(stats.kills).toBeGreaterThan(40);
    expect(stats.score).toBeGreaterThan(1500);
    expect(stats.level).toBeGreaterThan(2);
    expect(overdriveCount).toBeGreaterThanOrEqual(1);

    // Overdrive echo & auto_magnet & lightning_crit should proc
    expect(stats.legendaryProcs.auto_magnet).toBeGreaterThanOrEqual(3);
    expect(
      stats.legendaryProcs.overdrive_echo +
        stats.legendaryProcs.lightning_crit +
        stats.legendaryProcs.bloodlust_combo,
    ).toBeGreaterThan(0);

    // Pool recycling active
    expect(
      stats.pooledParticles + stats.pooledPickups + stats.pooledProjectiles,
    ).toBeGreaterThan(0);

    const hud = engine.getHudSnapshot();
    expect(hud.mode).toBe('endless');
    expect(hud.biomeShiftCount).toBeGreaterThanOrEqual(1);
    expect(Number.isNaN(hud.score)).toBe(false);
  });

  it('executes overdrive ultimates cleanly across all 3 playable characters without NaN', () => {
    const characters: CharacterId[] = ['nightblade', 'volt', 'aegis'];

    for (const characterId of characters) {
      const save = createDefaultSave();
      save.talents.vitality = 5;
      save.talents.overdrive_core = 8;
      const engine = new GameEngine();
      engine.startRun({
        mode: 'stage',
        tier: 1,
        characterId,
        seed: `CHAR_${characterId}`,
        saveData: save,
        headless: true,
      });

      // Step 12 seconds so enemies spawn and combat happens
      for (let i = 0; i < 30 * 12; i++) {
        if (engine.getState() === 'levelup') {
          engine.applyUpgradeChoice(engine.getPendingUpgrades()[0].id);
          continue;
        }
        if (engine.getState() === 'chest') {
          engine.closeChest();
          continue;
        }
        engine.input.setProgrammaticVector(
          Math.cos(i * 0.05),
          Math.sin(i * 0.05),
        );
        engine.step(1 / 30);
      }

      assertNoNaN(engine);
      expect(engine.getDebugStats().kills).toBeGreaterThan(0);
    }
  });
});
