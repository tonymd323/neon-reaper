import { describe, expect, it } from 'vitest';
import { GameEngine } from '../GameEngine';
import { SeededRng } from '../core/Rng';
import { createDefaultSave } from '../core/Storage';
import { BIOME_IDS } from '../data/catalog';
import {
  SpriteAtlas,
  type PickupSpriteKey,
} from '../render/SpriteAtlas';
import {
  DEFAULT_ARENA_RADIUS,
  ENDLESS_SHIFT_INTERVAL_SEC,
  STAGE_DURATION_SEC,
  generateStageConfig,
  spawnMidRunTraps,
  spawnStageObjective,
  updateHazards,
} from '../systems/StageGenerator';
import type { CombatHost, EnemyEntity, PickupType } from '../systems/WeaponSystem';
import type { StageObjectiveType } from '../types';

function assertEngineFinite(engine: GameEngine): void {
  const d = engine.getDebugStats();
  expect(Number.isFinite(d.elapsedSec)).toBe(true);
  expect(Number.isFinite(d.playerX)).toBe(true);
  expect(Number.isFinite(d.playerY)).toBe(true);
  expect(Number.isFinite(d.hp)).toBe(true);
  expect(Number.isFinite(d.maxHp)).toBe(true);
  expect(Number.isFinite(d.score)).toBe(true);
  expect(Number.isFinite(d.kills)).toBe(true);
  expect(Number.isFinite(d.overdriveCharge)).toBe(true);
}

describe('v4 Polish Sprint Verification', () => {
  describe('Arena Expansion & Zero Out-of-Bounds Loot Guarantee', () => {
    it('enforces expanded arena radius (>= 2600), 3-min stage duration (180s), and 75s endless shift interval', () => {
      expect(DEFAULT_ARENA_RADIUS).toBeGreaterThanOrEqual(2600);
      expect(DEFAULT_ARENA_RADIUS).toBe(2800);
      expect(STAGE_DURATION_SEC).toBe(180);
      expect(ENDLESS_SHIFT_INTERVAL_SEC).toBe(75);

      const cfg = generateStageConfig({ seed: 'V4ARENA', mode: 'stage', tier: 1 });
      expect(cfg.arenaRadius).toBe(DEFAULT_ARENA_RADIUS);
      expect(cfg.durationSec).toBe(180);
    });

    it('strictly clamps 100% of out-of-bounds pickups & far-outside enemy death drops inside arenaRadius - 35 even after bounce physics', () => {
      const engine = new GameEngine();
      const save = createDefaultSave();
      engine.startRun({
        mode: 'stage',
        tier: 1,
        characterId: 'nightblade',
        seed: 'OOB_LOOT_GUARD',
        biome: 'neon_ruins',
        saveData: save,
        headless: true,
      });

      const arenaRadius = engine.getStageConfig().arenaRadius;
      expect(arenaRadius).toBeGreaterThanOrEqual(2600);

      // 1. Spawn pickups of every type far outside the arena in all directions
      const allPickupTypes: PickupType[] = [
        'xp_small',
        'xp_med',
        'xp_large',
        'gold',
        'medkit',
        'magnet',
        'nuke',
        'chest',
      ];
      const extremeCoords: Array<[number, number]> = [
        [4000, 3000],
        [-4500, 3800],
        [3600, -4200],
        [-5000, -5000],
        [0, 6000],
        [-6000, 0],
        [2950, 2950],
        [2800, 100],
      ];

      allPickupTypes.forEach((type, i) => {
        const [x, y] = extremeCoords[i % extremeCoords.length];
        engine.spawnPickup(type, x, y, type.startsWith('xp') ? 15 : 1);
      });

      // 2. Spawn & kill enemies far outside the arena at (4000, 3000) and (-4200, -3100)
      const host = (engine as unknown as { createCombatHost(): CombatHost }).createCombatHost();
      const oobTargets: EnemyEntity[] = [
        engine.spawnEnemy('swarmer', 4000, 3000),
        engine.spawnEnemy('tank', 4050, 3050),
        engine.spawnEnemy('mini_boss', 4000, 3000, { nameOverride: 'OOB精英' }),
        engine.spawnEnemy('assassin', -4200, -3100),
      ];

      // Bypass entrance shield on mini_boss so kill drops happen deterministically
      for (const e of oobTargets) {
        e.entranceShieldTimer = 0;
        e.phaseInvulnTimer = 0;
        e.bossDmgWindowAccum = 0;
        e.hp = 1;
        engine.weaponSystem.applyHit(host, e, {
          damage: 9999,
          weaponId: 'pulse_katana',
          synergy: 'slash',
          knockback: 0,
          sourceX: 0,
          sourceY: 0,
          isProc: true,
        });
      }

      // Immediately after spawns & deaths, 100% of pickups must be strictly inside arenaRadius - 35
      const initialPickups = engine.getPickups();
      expect(initialPickups.length).toBeGreaterThanOrEqual(allPickupTypes.length + 3);
      for (const p of initialPickups) {
        expect(Number.isFinite(p.x)).toBe(true);
        expect(Number.isFinite(p.y)).toBe(true);
        expect(Math.hypot(p.x, p.y)).toBeLessThanOrEqual(arenaRadius - 35);
      }

      // 3. Step bounce physics for 3 simulated seconds (90 frames) & verify 100% remain clamped
      for (let step = 0; step < 90; step++) {
        if (engine.getState() === 'levelup') {
          engine.applyUpgradeChoice(engine.getPendingUpgrades()[0].id);
          continue;
        }
        if (engine.getState() === 'chest') {
          engine.closeChest();
          continue;
        }
        if (engine.getState() !== 'playing') break;
        host.player.hp = host.player.maxHp;
        engine.step(1 / 30);

        for (const p of engine.getPickups()) {
          expect(Number.isFinite(p.x)).toBe(true);
          expect(Number.isFinite(p.y)).toBe(true);
          expect(Math.hypot(p.x, p.y)).toBeLessThanOrEqual(arenaRadius - 35);
        }
      }

      assertEngineFinite(engine);
    });
  });

  describe('New Universal Traps (plasma_mine & laser_gate)', () => {
    it('generates both plasma_mine and laser_gate across all 4 biomes and cycles states cleanly', () => {
      for (const biome of BIOME_IDS) {
        const cfg = generateStageConfig({
          seed: `TRAPS_${biome}`,
          mode: 'stage',
          tier: 2,
          biome,
        });
        const mines = cfg.hazards.filter((h) => h.type === 'plasma_mine');
        const gates = cfg.hazards.filter((h) => h.type === 'laser_gate');

        expect(cfg.hazards.length).toBeGreaterThanOrEqual(28);
        expect(mines.length).toBeGreaterThanOrEqual(6);
        expect(gates.length).toBeGreaterThanOrEqual(6);

        // All generated hazards are inside arena bounds
        for (const h of cfg.hazards) {
          expect(Math.hypot(h.x, h.y)).toBeLessThanOrEqual(cfg.arenaRadius - 100);
        }
      }

      // Verify laser_gate cycles cleanly through idle -> telegraph -> active
      const cfg = generateStageConfig({
        seed: 'CYCLE_CHECK',
        mode: 'stage',
        tier: 1,
        biome: 'neon_ruins',
      });
      const gate = cfg.hazards.find((h) => h.type === 'laser_gate')!;
      expect(gate).toBeDefined();

      let sawGateIdle = false;
      let sawGateTelegraph = false;
      let sawGateActive = false;
      for (let i = 0; i < 100; i++) {
        updateHazards([gate], 0.1);
        if (gate.isActive) sawGateActive = true;
        else if (gate.isTelegraphing) sawGateTelegraph = true;
        else sawGateIdle = true;
      }
      expect(sawGateIdle).toBe(true);
      expect(sawGateTelegraph).toBe(true);
      expect(sawGateActive).toBe(true);

      // Verify plasma_mine cycles cleanly: arm -> telegraph -> detonate active -> cooldown -> ready
      const mine = cfg.hazards.find((h) => h.type === 'plasma_mine')!;
      expect(mine).toBeDefined();
      expect(mine.isActive).toBe(false);
      expect(mine.isTelegraphing).toBe(false);

      mine.armedTimer = 0.75;
      mine.isTelegraphing = true;

      let sawMineTelegraph = false;
      let sawMineDetonate = false;
      let sawMineCooldown = false;
      for (let i = 0; i < 120; i++) {
        updateHazards([mine], 0.1);
        if (mine.isTelegraphing) sawMineTelegraph = true;
        if (mine.isActive && mine.triggered) sawMineDetonate = true;
        if ((mine.cooldownTimer ?? 0) > 0 && !mine.isActive) sawMineCooldown = true;
      }
      expect(sawMineTelegraph).toBe(true);
      expect(sawMineDetonate).toBe(true);
      expect(sawMineCooldown).toBe(true);
      expect(mine.cooldownTimer ?? 0).toBe(0);
      expect(mine.isActive).toBe(false);

      // Verify spawnMidRunTraps adds new traps safely away from player & inside arena
      const rng = new SeededRng('MID_TRAPS');
      const countBefore = cfg.hazards.length;
      const added = spawnMidRunTraps(cfg.hazards, 'neon_ruins', 300, -200, cfg.arenaRadius, rng, 3);
      expect(added.length).toBeGreaterThan(0);
      expect(cfg.hazards.length).toBe(countBefore + added.length);
      for (const h of added) {
        expect(Math.hypot(h.x - 300, h.y - -200)).toBeGreaterThanOrEqual(160);
        expect(Math.hypot(h.x, h.y)).toBeLessThanOrEqual(cfg.arenaRadius - 140);
      }
    });

    it('interacts safely with plasma_mine and laser_gate inside GameEngine.step() with zero NaN', () => {
      const engine = new GameEngine();
      engine.startRun({
        mode: 'stage',
        tier: 1,
        characterId: 'aegis',
        seed: 'TRAP_INTERACT',
        biome: 'neon_ruins',
        saveData: createDefaultSave(),
        headless: true,
      });

      const cfg = engine.getStageConfig();
      const mine = cfg.hazards.find((h) => h.type === 'plasma_mine')!;
      const gate = cfg.hazards.find((h) => h.type === 'laser_gate')!;
      expect(mine).toBeDefined();
      expect(gate).toBeDefined();

      // Position hazards within active combat range (< 860px from player) so straggler-wrap does not relocate victims
      mine.x = 260;
      mine.y = 0;
      gate.x = -260;
      gate.y = 0;

      // Place an enemy directly onto the plasma_mine to trigger arming -> detonation
      const victim = engine.spawnEnemy('tank', mine.x, mine.y, { hpScale: 4 });
      const initialVictimHp = victim.hp;

      // Force laser_gate active and place an enemy right across its beam
      gate.isActive = true;
      gate.isTelegraphing = false;
      gate.phase = gate.cycleDuration - gate.activeDuration + 0.2;
      const gateVictim = engine.spawnEnemy('tank', gate.x, gate.y, { hpScale: 4 });
      const initialGateVictimHp = gateVictim.hp;

      const host = (engine as unknown as { createCombatHost(): CombatHost }).createCombatHost();
      let mineArmed = false;
      let mineDetonated = false;

      for (let i = 0; i < 60; i++) {
        if (engine.getState() === 'levelup') {
          engine.applyUpgradeChoice(engine.getPendingUpgrades()[0].id);
          continue;
        }
        if (engine.getState() === 'chest') {
          engine.closeChest();
          continue;
        }
        if (engine.getState() !== 'playing') break;

        host.player.hp = host.player.maxHp;
        // Keep victims near their hazards so mine detonation & laser slicing definitely hit
        if (victim.alive) {
          victim.x = mine.x;
          victim.y = mine.y;
        }
        if (gateVictim.alive) {
          gateVictim.x = gate.x;
          gateVictim.y = gate.y;
        }

        engine.step(1 / 30);

        if (mine.isTelegraphing || (mine.armedTimer ?? 0) > 0) mineArmed = true;
        if (mine.isActive || (mine.cooldownTimer ?? 0) > 0) mineDetonated = true;
      }

      expect(mineArmed).toBe(true);
      expect(mineDetonated).toBe(true);
      expect(victim.hp).toBeLessThan(initialVictimHp);
      expect(gateVictim.hp).toBeLessThan(initialGateVictimHp);
      assertEngineFinite(engine);
    });
  });

  describe('Mid-Range Warp Ambush Portals, 3-Min Elite Pacing & Objective Compass', () => {
    it('spawns mid-range warpPortals inside arena bounds, spawns early elites by 50s, and exposes valid objective compass fields on HudSnapshot', () => {
      const save = createDefaultSave();
      save.talents.vitality = 8;
      save.talents.might = 6;

      const engine = new GameEngine();
      engine.startRun({
        mode: 'stage',
        tier: 1,
        characterId: 'nightblade',
        seed: 'V4_STAGE_PACE',
        biome: 'neon_ruins',
        saveData: save,
        headless: true,
      });

      const arenaRadius = engine.getStageConfig().arenaRadius;
      const host = (engine as unknown as { createCombatHost(): CombatHost }).createCombatHost();

      let sawWarpPortal = false;
      let sawMidRangePortal = false;
      let allPortalsInBounds = true;
      let sawEarlyEliteBy50s = false;
      let sawObjective = false;
      let objectiveInBounds = true;
      let sawValidObjectiveHud = false;

      const dt = 1 / 30;
      for (let step = 0; step < 30 * 65; step++) {
        const state = engine.getState();
        if (state === 'gameover' || state === 'victory') break;

        if (state === 'levelup') {
          const choices = engine.getPendingUpgrades();
          engine.applyUpgradeChoice(choices[0].id);
          continue;
        }
        if (state === 'chest') {
          engine.closeChest();
          continue;
        }

        // Keep player healthy while kiting so we reliably observe all 0..56s milestones
        host.player.hp = host.player.maxHp;
        const angle = step * 0.03;
        engine.input.setProgrammaticVector(Math.cos(angle), Math.sin(angle));

        engine.step(dt);

        const dbg = engine.getDebugStats();

        // Check mid-range warp portals
        const portals = engine.waveDirector.warpPortals;
        if (portals.length > 0) {
          sawWarpPortal = true;
          for (const wp of portals) {
            const rFromOrigin = Math.hypot(wp.x, wp.y);
            if (rFromOrigin > arenaRadius - 80) {
              allPortalsInBounds = false;
            }
            const distToPlayer = Math.hypot(wp.x - dbg.playerX, wp.y - dbg.playerY);
            if (distToPlayer >= 100 && distToPlayer <= 360) {
              sawMidRangePortal = true;
            }
          }
        }

        // Check early elite / mini-boss presence by 50s (0:22 vanguard elite & 0:48 mini-boss)
        if (dbg.elapsedSec <= 50) {
          const hasElite = host.enemies.some((e) => e.alive && (e.isElite || e.isBoss));
          if (hasElite) {
            sawEarlyEliteBy50s = true;
          }
        }

        // Check dynamic objective bounds & HUD compass fields
        const hud = engine.getHudSnapshot();
        if (hud.activeObjective && !hud.activeObjective.completed && !hud.activeObjective.failed) {
          sawObjective = true;
          const objDistFromOrigin = Math.hypot(hud.activeObjective.x, hud.activeObjective.y);
          if (objDistFromOrigin > arenaRadius - 180) {
            objectiveInBounds = false;
          }
          if (
            typeof hud.objectiveDistance === 'number' &&
            Number.isFinite(hud.objectiveDistance) &&
            hud.objectiveDistance >= 0 &&
            typeof hud.objectiveAngle === 'number' &&
            Number.isFinite(hud.objectiveAngle) &&
            hud.objectiveAngle >= -Math.PI - 0.01 &&
            hud.objectiveAngle <= Math.PI + 0.01 &&
            typeof hud.objectiveReward === 'string' &&
            hud.objectiveReward.length > 0
          ) {
            sawValidObjectiveHud = true;
          }
        }

        if (dbg.elapsedSec >= 56) {
          break;
        }
      }

      assertEngineFinite(engine);
      expect(engine.getDebugStats().elapsedSec).toBeGreaterThanOrEqual(55);
      expect(sawWarpPortal).toBe(true);
      expect(sawMidRangePortal).toBe(true);
      expect(allPortalsInBounds).toBe(true);
      expect(sawEarlyEliteBy50s).toBe(true);
      expect(sawObjective).toBe(true);
      expect(objectiveInBounds).toBe(true);
      expect(sawValidObjectiveHud).toBe(true);
    });

    it('clamps dynamically spawned objectives strictly inside arenaRadius - 180 even when player is at the arena rim', () => {
      const rng = new SeededRng('EDGE_OBJECTIVES');
      const types: StageObjectiveType[] = ['capture_beacon', 'destroy_hive', 'hunt_golden'];
      for (let i = 0; i < 30; i++) {
        const type = types[i % types.length];
        const obj = spawnStageObjective({
          rng,
          playerX: DEFAULT_ARENA_RADIUS - 30,
          playerY: 0,
          arenaRadius: DEFAULT_ARENA_RADIUS,
          tier: 2,
          elapsedSec: 45,
          index: i + 1,
          type,
        });
        expect(Math.hypot(obj.x, obj.y)).toBeLessThanOrEqual(DEFAULT_ARENA_RADIUS - 180);
      }
    });
  });

  describe('Iconic Pickup SpriteAtlas Headless Safety', () => {
    it('calls SpriteAtlas.getPickupSprite safely in headless Node for all pickup keys and aliases without throwing', () => {
      const atlas = new SpriteAtlas();
      expect(() => atlas.init()).not.toThrow();

      const keys: Array<PickupSpriteKey | 'xp_med' | 'nuke'> = [
        'xp_small',
        'xp_mid',
        'xp_med',
        'xp_large',
        'gold',
        'medkit',
        'magnet',
        'emp_nuke',
        'nuke',
        'chest',
      ];

      for (const key of keys) {
        expect(() => atlas.getPickupSprite(key)).not.toThrow();
        expect(atlas.getPickupSprite(key)).toBeNull();
      }
    });
  });
});
