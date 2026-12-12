import { describe, expect, it } from 'vitest';
import { GameEngine } from '../GameEngine';
import { createDefaultSave } from '../core/Storage';
import { SynthAudio } from '../audio/SynthAudio';
import { GameFeel, type HapticImpactKind } from '../juice/GameFeel';
import { BiomeTiles } from '../render/BiomeTiles';
import { SpriteAtlas } from '../render/SpriteAtlas';
import type { CombatHost } from '../systems/WeaponSystem';
import type { BiomeId, CharacterId, EnemyArchetypeId } from '../types';

const ALL_HAPTIC_KINDS: HapticImpactKind[] = [
  'hit',
  'crit',
  'kill',
  'combo',
  'hurt',
  'overdrive',
  'boss_warn',
  'boss_phase',
  'boss_kill',
  'tick',
  'jackpot',
];

describe('v3 Polish Sprint Verification', () => {
  describe('GameFeel Anti-Dizziness Shake & Differentiated Haptics', () => {
    it('enforces zero camera rotation, tight <= 10px shake amplitude, and rapid settle under 50 rapid addTrauma calls', () => {
      const feel = new GameFeel();
      feel.reset();

      // Simulate heavy late-game spam: 50 rapid addTrauma(0.2) calls + directional kicks
      for (let i = 0; i < 50; i++) {
        feel.addTrauma(0.2);
        feel.addKick(i % 2 === 0 ? 1 : -1, 1, 10);
        const step = feel.step(1 / 60);
        expect(step.shakeAngle).toBe(0);
        expect(feel.shakeAngle).toBe(0);
        expect(Math.abs(step.shakeX)).toBeLessThanOrEqual(10);
        expect(Math.abs(step.shakeY)).toBeLessThanOrEqual(10);
        expect(Math.abs(feel.shakeX)).toBeLessThanOrEqual(10);
        expect(Math.abs(feel.shakeY)).toBeLessThanOrEqual(10);
      }

      // Default cap prevents runaway trauma accumulation
      expect(feel.trauma).toBeLessThanOrEqual(0.42);

      // Even after a rare big burst (cap 0.75), amplitude stays tightly clamped & zero rotation
      feel.addTrauma(0.8, 0.75);
      const burstStep = feel.step(1 / 60);
      expect(burstStep.shakeAngle).toBe(0);
      expect(Math.abs(burstStep.shakeX)).toBeLessThanOrEqual(10);
      expect(Math.abs(burstStep.shakeY)).toBeLessThanOrEqual(10);

      // Trauma settles rapidly back to 0 within 0.25s (~15 frames @ 60fps)
      for (let i = 0; i < 18; i++) {
        feel.step(1 / 60);
      }
      expect(feel.trauma).toBe(0);
      expect(feel.shakeAngle).toBe(0);
      expect(Math.abs(feel.shakeX)).toBeLessThan(0.5);
      expect(Math.abs(feel.shakeY)).toBeLessThan(0.5);
    });

    it('cycles haptics strong -> medium -> off -> strong and executes hapticImpact safely in headless Node', () => {
      const feel = new GameFeel();
      feel.setHapticsLevel('strong');
      expect(feel.getHapticsLevel()).toBe('strong');
      expect(feel.hapticsEnabled).toBe(true);

      expect(feel.cycleHapticsLevel()).toBe('medium');
      expect(feel.getHapticsLevel()).toBe('medium');
      expect(feel.hapticsEnabled).toBe(true);

      expect(feel.cycleHapticsLevel()).toBe('off');
      expect(feel.getHapticsLevel()).toBe('off');
      expect(feel.hapticsEnabled).toBe(false);

      expect(feel.cycleHapticsLevel()).toBe('strong');
      expect(feel.getHapticsLevel()).toBe('strong');
      expect(feel.hapticsEnabled).toBe(true);

      // Every impact waveform must execute cleanly without throwing in headless Node
      for (const kind of ALL_HAPTIC_KINDS) {
        expect(() => feel.hapticImpact(kind)).not.toThrow();
      }

      // GameEngine exposes the same haptics cycling facade
      const engine = new GameEngine();
      engine.setHapticsLevel('strong');
      expect(engine.getHapticsLevel()).toBe('strong');
      expect(engine.cycleHapticsLevel()).toBe('medium');
      expect(engine.cycleHapticsLevel()).toBe('off');
      expect(engine.cycleHapticsLevel()).toBe('strong');
    });
  });

  describe('Boss Anti-Insta-Melt Armor & 3-Phase Transitions', () => {
    it('enforces entrance shield, adaptive per-window burst cap, and clean 1 -> 2 -> 3 phase transitions', () => {
      const engine = new GameEngine();
      const save = createDefaultSave();
      engine.startRun({
        mode: 'stage',
        tier: 1,
        characterId: 'nightblade',
        seed: 'BOSS_PHASE_TEST',
        biome: 'neon_ruins',
        saveData: save,
        headless: true,
      });

      const boss = engine.spawnEnemy('boss', 360, 0, {
        isFinalBoss: true,
        nameOverride: 'OMEGA NEXUS',
      });

      // Verify initial Phase 1 & Entrance Warp-In Shield state
      expect(boss.isBoss).toBe(true);
      expect(boss.bossPhase).toBe(1);
      expect(boss.entranceShieldTimer).toBeGreaterThan(0);

      const initialHud = engine.getHudSnapshot();
      expect(initialHud.boss?.name).toBe('OMEGA NEXUS');
      expect(initialHud.bossPhase).toBe(1);
      expect(initialHud.bossShielded).toBe(true);

      const host = (engine as unknown as { createCombatHost(): CombatHost }).createCombatHost();

      // 1. Entrance shield test: 90% damage reduction on a 1000-damage non-crit hit
      const hpBeforeShieldHit = boss.hp;
      engine.weaponSystem.applyHit(host, boss, {
        damage: 1000,
        weaponId: 'pulse_katana',
        synergy: 'void',
        knockback: 0,
        sourceX: 0,
        sourceY: 0,
        critBonus: -10, // Guarantee non-crit to isolate 90% shield reduction
        isProc: true,
      });
      const shieldDmg = hpBeforeShieldHit - boss.hp;
      expect(shieldDmg).toBeGreaterThan(0);
      expect(shieldDmg).toBeLessThanOrEqual(Math.ceil(1000 * 0.1 * host.stats.bossDamageMult) + 2);

      // 2. Massive burst in a single 0.25s window CANNOT insta-kill the boss
      const windowCap = Math.max(1, Math.round(boss.maxHp * 0.045));
      for (let i = 0; i < 20; i++) {
        engine.weaponSystem.applyHit(host, boss, {
          damage: 999_999,
          weaponId: 'pulse_katana',
          synergy: 'void',
          knockback: 0,
          sourceX: 0,
          sourceY: 0,
          forceCrit: true,
          isProc: true,
        });
      }
      expect(boss.alive).toBe(true);
      expect(boss.bossPhase).toBe(1);
      expect(hpBeforeShieldHit - boss.hp).toBeLessThanOrEqual(windowCap);

      // Helper to advance engine safely while keeping player healthy & handling levelups
      const advanceSeconds = (seconds: number): void => {
        const steps = Math.ceil(seconds * 30);
        for (let i = 0; i < steps; i++) {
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
        }
      };

      // Wait out the 1.3s entrance shield
      advanceSeconds(1.45);
      expect(boss.entranceShieldTimer ?? 0).toBe(0);
      expect(engine.getHudSnapshot().bossShielded).toBe(false);

      // 3. Drive Boss across multiple 0.25s armor windows from Phase 1 -> Phase 2
      let guard = 0;
      while (boss.bossPhase === 1 && guard < 25) {
        guard += 1;
        engine.weaponSystem.applyHit(host, boss, {
          damage: 999_999,
          weaponId: 'pulse_katana',
          synergy: 'void',
          knockback: 0,
          sourceX: 0,
          sourceY: 0,
          isProc: true,
        });
        if (boss.bossPhase === 1) {
          advanceSeconds(0.28);
        }
      }

      expect(boss.alive).toBe(true);
      expect(boss.bossPhase).toBe(2);
      expect(boss.phaseInvulnTimer).toBeGreaterThan(0);
      const p2Hud = engine.getHudSnapshot();
      expect(p2Hud.bossPhase).toBe(2);
      expect(p2Hud.bossShielded).toBe(true);

      // Verify Phase 2 transition invulnerability completely blocks damage
      const hpDuringP2Invuln = boss.hp;
      engine.weaponSystem.applyHit(host, boss, {
        damage: 999_999,
        weaponId: 'pulse_katana',
        synergy: 'void',
        knockback: 0,
        sourceX: 0,
        sourceY: 0,
        isProc: true,
      });
      expect(boss.hp).toBe(hpDuringP2Invuln);

      // Wait out Phase 2 1.0s invulnerability
      advanceSeconds(1.15);
      expect(boss.phaseInvulnTimer ?? 0).toBe(0);

      // 4. Drive Boss across multiple 0.25s armor windows from Phase 2 -> Phase 3
      guard = 0;
      while (boss.bossPhase === 2 && guard < 25) {
        guard += 1;
        engine.weaponSystem.applyHit(host, boss, {
          damage: 999_999,
          weaponId: 'pulse_katana',
          synergy: 'void',
          knockback: 0,
          sourceX: 0,
          sourceY: 0,
          isProc: true,
        });
        if (boss.bossPhase === 2) {
          advanceSeconds(0.28);
        }
      }

      expect(boss.alive).toBe(true);
      expect(boss.bossPhase).toBe(3);
      expect(boss.phaseInvulnTimer).toBeGreaterThan(0);
      const p3Hud = engine.getHudSnapshot();
      expect(p3Hud.bossPhase).toBe(3);
      expect(p3Hud.bossShielded).toBe(true);

      // Wait out Phase 3 1.0s invulnerability and finish the Boss cleanly
      advanceSeconds(1.15);
      guard = 0;
      while (boss.alive && guard < 25) {
        guard += 1;
        engine.weaponSystem.applyHit(host, boss, {
          damage: 999_999,
          weaponId: 'pulse_katana',
          synergy: 'void',
          knockback: 0,
          sourceX: 0,
          sourceY: 0,
          isProc: true,
        });
        if (boss.alive) {
          advanceSeconds(0.28);
        }
      }

      expect(boss.alive).toBe(false);
    });
  });

  describe('SpriteAtlas, BiomeTiles & SynthAudio Headless Safety', () => {
    it('initializes and queries SpriteAtlas and BiomeTiles safely in headless Node with zero errors', () => {
      const atlas = new SpriteAtlas();
      expect(() => atlas.init()).not.toThrow();

      const heroes: CharacterId[] = ['nightblade', 'volt', 'aegis'];
      for (const h of heroes) {
        expect(() => atlas.getHero(h)).not.toThrow();
        expect(atlas.getHero(h)).toBeNull();
      }

      const enemyKeys: Array<EnemyArchetypeId | 'golden_runner' | 'hive_core' | 'rusher' | 'shielder' | 'turret'> = [
        'swarmer',
        'charger',
        'rusher',
        'assassin',
        'shooter',
        'turret',
        'splitter',
        'tank',
        'shielder',
        'golden_runner',
        'hive_core',
        'mini_boss',
        'boss',
      ];
      for (const k of enemyKeys) {
        expect(() => atlas.getEnemy(k)).not.toThrow();
        expect(atlas.getEnemy(k)).toBeNull();
      }

      const tiles = new BiomeTiles();
      expect(() => tiles.init()).not.toThrow();

      const biomes: BiomeId[] = [
        'neon_ruins',
        'plasma_reactor',
        'cryo_datastream',
        'void_singularity',
      ];
      for (const b of biomes) {
        expect(() => tiles.getTileCanvas(b)).not.toThrow();
        expect(tiles.getTileCanvas(b)).toBeNull();
      }

      // SynthAudio sub-bass tactile punch calls safely no-op in headless Node
      const audio = new SynthAudio();
      expect(() => audio.playHit(false)).not.toThrow();
      expect(() => audio.playHit(true)).not.toThrow();
      expect(() => audio.playExplosion(1.5)).not.toThrow();
      expect(() => audio.playOverdrive()).not.toThrow();
      expect(() => audio.playHurt()).not.toThrow();
      expect(() => audio.playBossWarning()).not.toThrow();
    });
  });
});
