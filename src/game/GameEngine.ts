import {
  BIOMES,
  CHARACTERS,
  ENEMIES,
  MUTATORS,
  PASSIVE_IDS,
  PASSIVES,
  WEAPON_IDS,
  WEAPONS,
} from './data/catalog';
import { RARITIES } from './data/equipmentCatalog';
import { ObjectPool } from './core/Pool';
import { SeededRng } from './core/Rng';
import { SpatialHash } from './core/SpatialHash';
import { SynthAudio } from './audio/SynthAudio';
import { GameFeel, type HapticsLevel } from './juice/GameFeel';
export type { HapticsLevel };
import { NeonRenderer, type DamageTextMode, type VfxMode } from './render/NeonRenderer';
export type { DamageTextMode, VfxMode };
import { InputController } from './systems/InputController';
import {
  computeGearStats,
  rollEquipment,
  rollRunLoot,
} from './systems/EquipmentSystem';
import {
  ENDLESS_SHIFT_INTERVAL_SEC,
  generateStageConfig,
  shiftEndlessBiome,
  spawnMidRunTraps,
  spawnStageObjective,
  updateHazards,
} from './systems/StageGenerator';
import {
  MAX_DAMAGE_TEXTS,
  MAX_PARTICLES,
  WeaponSystem,
  type BossTelegraph,
  type CombatHost,
  type DamageTextEntity,
  type EnemyBulletEntity,
  type EnemyEntity,
  type ParticleEntity,
  type PickupEntity,
  type PickupType,
  type PlayerComputedStats,
  type PlayerRuntime,
} from './systems/WeaponSystem';
import { WaveDirector, type WaveDirectorHost } from './systems/WaveDirector';
import type {
  BiomeId,
  CharacterId,
  ChestReward,
  ChestRewardItem,
  ComputedGearStats,
  EnemyArchetypeId,
  GameMode,
  GameState,
  GearItem,
  HudSnapshot,
  LegendaryAspectId,
  MutatorId,
  PassiveId,
  PassiveSlotHud,
  RarityId,
  RunSummary,
  SaveData,
  StageConfig,
  StageObjective,
  TalentId,
  UpgradeBonusAffix,
  UpgradeChoice,
  WeaponId,
  WeaponSlotHud,
} from './types';

export interface StartRunOptions {
  mode: GameMode;
  tier?: number;
  characterId: CharacterId;
  stageConfig?: StageConfig;
  seed?: string;
  biome?: BiomeId;
  mutators?: MutatorId[];
  saveData?: SaveData;
  gearStats?: ComputedGearStats;
  canvas?: HTMLCanvasElement;
  headless?: boolean;
}

export interface GameEngineCallbacks {
  onHudUpdate?: (snapshot: HudSnapshot) => void;
  onLevelUp?: (choices: UpgradeChoice[]) => void;
  onChestOpen?: (reward: ChestReward) => void;
  onRunEnd?: (summary: RunSummary) => void;
  onStateChange?: (state: GameState) => void;
  onBanner?: (text: string) => void;
}

export interface EngineDebugStats {
  state: GameState;
  elapsedSec: number;
  biome: BiomeId;
  biomeShiftCount: number;
  enemyCount: number;
  projectileCount: number;
  particleCount: number;
  pickupCount: number;
  kills: number;
  score: number;
  level: number;
  hp: number;
  maxHp: number;
  playerX: number;
  playerY: number;
  overdriveCharge: number;
  overdriveActive: boolean;
  legendaryProcs: Record<LegendaryAspectId, number>;
  pooledProjectiles: number;
  pooledParticles: number;
  pooledPickups: number;
}

const MAX_WEAPONS = 6;
const MAX_PASSIVES = 6;
const VFX_MODE_STORAGE_KEY = 'neon_reaper_vfx_mode';
const DMG_TEXT_MODE_STORAGE_KEY = 'neon_reaper_dmg_text';

function readStoredDamageTextMode(): DamageTextMode {
  try {
    if (typeof localStorage !== 'undefined') {
      const saved = localStorage.getItem(DMG_TEXT_MODE_STORAGE_KEY);
      if (saved === 'compact' || saved === 'full' || saved === 'off') {
        return saved;
      }
    }
  } catch {
    // ignore storage errors in private mode or headless Node
  }
  return 'compact';
}

function writeStoredDamageTextMode(mode: DamageTextMode): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(DMG_TEXT_MODE_STORAGE_KEY, mode);
    }
  } catch {
    // ignore storage errors
  }
}

function readStoredVfxMode(): VfxMode {
  try {
    if (typeof localStorage !== 'undefined') {
      const saved = localStorage.getItem(VFX_MODE_STORAGE_KEY);
      if (saved === 'clear' || saved === 'vivid' || saved === 'minimal') {
        return saved;
      }
    }
  } catch {
    // ignore storage errors in private mode or headless Node
  }
  return 'clear';
}

function writeStoredVfxMode(mode: VfxMode): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(VFX_MODE_STORAGE_KEY, mode);
    }
  } catch {
    // ignore storage errors
  }
}

export class GameEngine {
  public readonly audio: SynthAudio;
  public readonly feel: GameFeel;
  public readonly input: InputController;
  public readonly renderer: NeonRenderer;
  public readonly weaponSystem: WeaponSystem;
  public readonly waveDirector: WaveDirector;

  private callbacks: GameEngineCallbacks;
  private state: GameState = 'menu';
  private headless = false;

  private stageConfig: StageConfig;
  private rng: SeededRng;
  private gearStats: ComputedGearStats;
  private talents: Record<TalentId, number>;

  private player: PlayerRuntime;
  private stats: PlayerComputedStats;

  private enemies: EnemyEntity[] = [];
  private enemyHash = new SpatialHash<EnemyEntity>(72);
  private enemyBullets: EnemyBulletEntity[] = [];
  private bossTelegraphs: BossTelegraph[] = [];
  private pickups: PickupEntity[] = [];
  private particles: ParticleEntity[] = [];
  private damageTexts: DamageTextEntity[] = [];

  private particlePool: ObjectPool<ParticleEntity>;
  private damageTextPool: ObjectPool<DamageTextEntity>;
  private pickupPool: ObjectPool<PickupEntity>;
  private sepQueryBuf: EnemyEntity[] = [];

  private nextEnemyId = 1;
  private elapsedSec = 0;
  private biomeShiftCount = 0;
  private nextBiomeShiftSec = ENDLESS_SHIFT_INTERVAL_SEC;
  private nextMidRunTrapSec = 32;
  private nextObjectiveSec = 30;
  private objectiveIndex = 0;
  private activeObjective: StageObjective | null = null;
  private objectiveEnemyId: number | null = null;

  private kills = 0;
  private eliteKills = 0;
  private bossKills = 0;
  private goldEarned = 0;
  private killScoreRaw = 0;
  private objectiveScoreRaw = 0;
  private bossScoreRaw = 0;
  private score = 0;

  private inRunDroppedGear: GearItem[] = [];
  private pendingUpgrades: UpgradeChoice[] = [];
  private pendingLevelUps = 0;
  private upgradeModalCooldown = 0;
  private deferLevelUpModal = false;
  private limitBreakAutoCursor = 0;
  private pendingChest: ChestReward | null = null;
  private lastRunSummary: RunSummary | null = null;

  // In-run bonus affixes from Rare/Epic/Legendary upgrade cards & Limit Breaks
  private runBonusDamagePct = 0;
  private runBonusCritRate = 0;
  private runBonusCritDamage = 0;
  private runBonusAreaPct = 0;
  private runBonusCooldownPct = 0;
  private runBonusProjectiles = 0;
  private runBonusMaxHp = 0;

  private xpStreak = 0;
  private xpStreakTimer = 0;
  private autoMagnetTimer = 25;
  private bannerText: string | null = null;
  private bannerTimer = 0;
  private victoryDelayTimer = -1;

  // Loop & HUD throttle
  private rafId: number | null = null;
  private lastFrameMs = 0;
  private hudAccum = 0;
  private fps = 60;
  private fpsAccum = 0;
  private fpsFrames = 0;

  // Camera & visual clarity state
  private camX = 0;
  private camY = 0;
  private vfxMode: VfxMode = readStoredVfxMode();
  private damageTextMode: DamageTextMode = readStoredDamageTextMode();
  private hasPlayerMoved = false;
  private moveDistAccum = 0;

  constructor(callbacks: GameEngineCallbacks = {}) {
    this.callbacks = callbacks;
    this.audio = new SynthAudio(false);
    this.feel = new GameFeel();
    this.renderer = new NeonRenderer();
    this.weaponSystem = new WeaponSystem();
    this.waveDirector = new WaveDirector();
    this.input = new InputController({
      onOverdrive: () => {
        if (this.state === 'playing') {
          this.triggerOverdrive();
        }
      },
      onPauseToggle: () => {
        if (this.state === 'playing' || this.state === 'paused') {
          this.togglePause();
        }
      },
      onAnyInteraction: () => {
        this.audio.unlock();
      },
    });

    this.stageConfig = generateStageConfig({ mode: 'stage', tier: 1 });
    this.rng = new SeededRng(this.stageConfig.numericSeed);
    this.gearStats = computeGearStats([]);
    this.talents = {
      might: 0,
      vitality: 0,
      haste: 0,
      greed: 0,
      fortune: 0,
      overdrive_core: 0,
    };

    this.player = this.createDefaultPlayer('nightblade');
    this.stats = this.recomputeStats();

    this.particlePool = new ObjectPool<ParticleEntity>(
      () => ({
        active: false,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        size: 3,
        color: '#ffffff',
        life: 0,
        maxLife: 0.3,
        drag: 4,
        glow: true,
      }),
      (p) => {
        p.active = false;
      },
      90,
      MAX_PARTICLES,
    );

    this.damageTextPool = new ObjectPool<DamageTextEntity>(
      () => ({
        active: false,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        text: '',
        color: '#ffffff',
        scale: 1,
        life: 0,
        maxLife: 0.46,
        isCrit: false,
        value: undefined,
      }),
      (d) => {
        d.active = false;
        d.value = undefined;
      },
      14,
      MAX_DAMAGE_TEXTS,
    );

    this.pickupPool = new ObjectPool<PickupEntity>(
      () => ({
        active: false,
        type: 'xp_small',
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        value: 5,
        radius: 8,
        magnetized: false,
        bounceTime: 0,
        age: 0,
      }),
      (p) => {
        p.active = false;
        p.magnetized = false;
        p.bounceTime = 0;
        p.age = 0;
      },
      200,
      700,
    );
  }

  public setCallbacks(callbacks: GameEngineCallbacks): void {
    this.callbacks = callbacks;
  }

  public attachCanvas(canvas: HTMLCanvasElement): void {
    this.renderer.attach(canvas);
    this.input.attach(canvas);
    this.audio.attachAutoUnlock();
  }

  public detachCanvas(): void {
    this.stopLoop();
    this.input.detach();
    this.renderer.detach();
    this.audio.detachAutoUnlock();
  }

  public resize(width?: number, height?: number): void {
    this.renderer.resize(width, height);
  }

  public setMuted(muted: boolean): void {
    this.audio.setMuted(muted);
  }

  public isMuted(): boolean {
    return this.audio.isMuted();
  }

  public toggleMute(): boolean {
    return this.audio.toggleMute();
  }

  public getHapticsLevel(): HapticsLevel {
    return this.feel.getHapticsLevel();
  }

  public setHapticsLevel(level: HapticsLevel): void {
    this.feel.setHapticsLevel(level);
  }

  public cycleHapticsLevel(): HapticsLevel {
    return this.feel.cycleHapticsLevel();
  }

  public setVfxMode(mode: VfxMode): void {
    if (mode !== 'clear' && mode !== 'vivid' && mode !== 'minimal') return;
    this.vfxMode = mode;
    writeStoredVfxMode(mode);
  }

  public getVfxMode(): VfxMode {
    return this.vfxMode;
  }

  public cycleVfxMode(): VfxMode {
    const next: VfxMode =
      this.vfxMode === 'clear'
        ? 'vivid'
        : this.vfxMode === 'vivid'
          ? 'minimal'
          : 'clear';
    this.setVfxMode(next);
    return next;
  }

  public getDamageTextMode(): DamageTextMode {
    return this.damageTextMode;
  }

  public setDamageTextMode(mode: DamageTextMode): void {
    if (mode !== 'compact' && mode !== 'full' && mode !== 'off') return;
    this.damageTextMode = mode;
    writeStoredDamageTextMode(mode);
  }

  public cycleDamageTextMode(): DamageTextMode {
    const next: DamageTextMode =
      this.damageTextMode === 'compact'
        ? 'full'
        : this.damageTextMode === 'full'
          ? 'off'
          : 'compact';
    this.setDamageTextMode(next);
    return next;
  }

  public getState(): GameState {
    return this.state;
  }

  public getStageConfig(): StageConfig {
    return this.stageConfig;
  }

  public getPendingUpgrades(): UpgradeChoice[] {
    return this.pendingUpgrades;
  }

  public getPendingChest(): ChestReward | null {
    return this.pendingChest;
  }

  public getLastRunSummary(): RunSummary | null {
    return this.lastRunSummary;
  }

  public getAudio(): SynthAudio {
    return this.audio;
  }

  public getInput(): InputController {
    return this.input;
  }

  public getPickups(): readonly PickupEntity[] {
    return this.pickups;
  }

  public clampToArena(
    x: number,
    y: number,
    margin: number,
  ): { x: number; y: number; clamped: boolean } {
    const maxR = Math.max(40, this.stageConfig.arenaRadius - margin);
    const d = Math.hypot(x, y);
    if (d > maxR && d > 0.001) {
      const s = maxR / d;
      return { x: x * s, y: y * s, clamped: true };
    }
    return { x, y, clamped: false };
  }

  public startRun(options: StartRunOptions): void {
    this.stopLoop();
    if (options.canvas) {
      this.attachCanvas(options.canvas);
    }
    this.headless = Boolean(options.headless);

    this.stageConfig = options.stageConfig
      ? {
          ...options.stageConfig,
          mutators: options.stageConfig.mutators.slice(),
          hazards: options.stageConfig.hazards.map((h) => ({ ...h })),
        }
      : generateStageConfig({
          mode: options.mode,
          tier: options.tier ?? 1,
          seed: options.seed,
          biome: options.biome,
          mutators: options.mutators,
        });

    this.rng = new SeededRng(this.stageConfig.numericSeed);
    this.talents = options.saveData
      ? { ...options.saveData.talents }
      : {
          might: 0,
          vitality: 0,
          haste: 0,
          greed: 0,
          fortune: 0,
          overdrive_core: 0,
        };

    this.gearStats =
      options.gearStats ??
      (options.saveData ? computeGearStats(options.saveData.equipped) : computeGearStats([]));

    if (options.saveData) {
      this.audio.setMuted(options.saveData.muted);
    }

    // Reset runtime pools & state
    this.enemies.length = 0;
    this.enemyHash.clear();
    this.enemyBullets.length = 0;
    this.bossTelegraphs.length = 0;
    this.pickupPool.releaseAll(this.pickups);
    this.particlePool.releaseAll(this.particles);
    this.damageTextPool.releaseAll(this.damageTexts);

    this.nextEnemyId = 1;
    this.elapsedSec = 0;
    this.biomeShiftCount = 0;
    this.nextBiomeShiftSec = ENDLESS_SHIFT_INTERVAL_SEC;
    this.nextMidRunTrapSec = 32;
    this.nextObjectiveSec = 30;
    this.objectiveIndex = 0;
    this.activeObjective = null;
    this.objectiveEnemyId = null;

    this.kills = 0;
    this.eliteKills = 0;
    this.bossKills = 0;
    this.goldEarned = 0;
    this.killScoreRaw = 0;
    this.objectiveScoreRaw = 0;
    this.bossScoreRaw = 0;
    this.score = 0;
    this.inRunDroppedGear = [];
    this.pendingUpgrades = [];
    this.pendingLevelUps = 0;
    this.upgradeModalCooldown = 0;
    this.deferLevelUpModal = false;
    this.limitBreakAutoCursor = 0;
    this.pendingChest = null;
    this.lastRunSummary = null;

    this.runBonusDamagePct = 0;
    this.runBonusCritRate = 0;
    this.runBonusCritDamage = 0;
    this.runBonusAreaPct = 0;
    this.runBonusCooldownPct = 0;
    this.runBonusProjectiles = 0;
    this.runBonusMaxHp = 0;

    this.xpStreak = 0;
    this.xpStreakTimer = 0;
    this.autoMagnetTimer = 25;
    this.bannerText = null;
    this.bannerTimer = 0;
    this.victoryDelayTimer = -1;

    this.feel.reset();
    this.waveDirector.reset();

    const charDef = CHARACTERS[options.characterId];
    this.weaponSystem.reset(charDef.starterWeapon);
    this.player = this.createDefaultPlayer(options.characterId);
    this.stats = this.recomputeStats();
    this.player.maxHp = this.stats.maxHp;
    this.player.hp = this.stats.maxHp;
    this.camX = 0;
    this.camY = 0;
    this.hasPlayerMoved = false;
    this.moveDistAccum = 0;

    this.setState('playing');
    this.showBanner(
      `${BIOMES[this.stageConfig.biome].name} · ${this.stageConfig.mode === 'endless' ? '无尽冲榜' : `Tier ${this.stageConfig.tier}${this.stageConfig.tierName ? ` ${this.stageConfig.tierName}` : ''}`}`,
    );
    this.emitHudSnapshot();

    if (!this.headless && typeof requestAnimationFrame !== 'undefined') {
      this.startLoop();
    }
  }

  public stop(): void {
    this.stopLoop();
    this.input.resetInputs();
    this.setState('menu');
  }

  public pause(): void {
    if (this.state === 'playing') {
      this.setState('paused');
      this.emitHudSnapshot();
    }
  }

  public resume(): void {
    if (this.state === 'paused') {
      this.setState('playing');
      this.lastFrameMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
      this.emitHudSnapshot();
    }
  }

  public togglePause(): void {
    if (this.state === 'playing') this.pause();
    else if (this.state === 'paused') this.resume();
  }

  public triggerOverdrive(): boolean {
    if (this.state !== 'playing') return false;
    if (this.player.overdriveActive || this.player.overdriveCharge < 100) return false;
    this.weaponSystem.activateOverdrive(this.createCombatHost());
    this.showBanner(`⚡ ${CHARACTERS[this.player.characterId].ultimateName} 发动！`);
    this.emitHudSnapshot();
    return true;
  }

  public applyUpgradeChoice(choiceId: string): boolean {
    const choice = this.pendingUpgrades.find((c) => c.id === choiceId);
    if (!choice) return false;

    if (choice.kind === 'evolution' && choice.weaponId) {
      this.weaponSystem.addOrUpgradeWeapon(choice.weaponId, { forceEvolve: true });
      this.audio.playEvo();
      this.feel.triggerFlash('#ffd54f', 0.35);
      this.showBanner(`⚡ 超武觉醒：${WEAPONS[choice.weaponId].evolvedName}！`);
    } else if (choice.kind === 'weapon' && choice.weaponId) {
      this.weaponSystem.addOrUpgradeWeapon(choice.weaponId, {
        bonusDamagePct: choice.bonusAffix?.stat === 'damagePct' ? choice.bonusAffix.value : 0,
        bonusProjectiles: choice.bonusAffix?.stat === 'projectiles' ? choice.bonusAffix.value : 0,
        bonusAreaPct: choice.bonusAffix?.stat === 'areaPct' ? choice.bonusAffix.value : 0,
        shockProc: choice.bonusAffix?.stat === 'shock',
      });
      this.applyGlobalBonusAffix(choice.bonusAffix);
    } else if (choice.kind === 'passive' && choice.passiveId) {
      this.weaponSystem.addOrUpgradePassive(choice.passiveId);
      this.applyGlobalBonusAffix(choice.bonusAffix);
    } else if (choice.kind === 'limit_break') {
      this.applyGlobalBonusAffix(choice.bonusAffix);
      if (choice.weaponId) {
        this.weaponSystem.addOrUpgradeWeapon(choice.weaponId, {
          bonusDamagePct: 0.14,
        });
      }
    } else if (choice.kind === 'consumable') {
      this.player.hp = Math.min(this.player.maxHp, this.player.hp + this.player.maxHp * 0.35);
      this.goldEarned += Math.round(50 * this.stats.goldMult);
    }

    // Smart Multi-Level Batching: automatically apply any banked extra levels
    // right away instead of chaining back-to-back modals!
    const bankedCount = this.pendingLevelUps;
    let bankedLabels: string[] = [];
    if (bankedCount > 0) {
      bankedLabels = this.autoApplyBankedLevels(bankedCount);
      this.pendingLevelUps = 0;
    }

    const prevMaxHp = this.player.maxHp;
    this.stats = this.recomputeStats();
    this.player.maxHp = this.stats.maxHp;
    if (this.player.maxHp > prevMaxHp) {
      this.player.hp = Math.min(this.player.maxHp, this.player.hp + (this.player.maxHp - prevMaxHp));
    }

    if (bankedCount > 0 && bankedLabels.length > 0) {
      const preview = bankedLabels.slice(0, 3).join(' · ');
      const suffix = bankedLabels.length > 3 ? ` 等${bankedLabels.length}项` : '';
      this.showBanner(`⚡ 连升 +${bankedCount} 级强化：${preview}${suffix}`);
    }

    this.pendingUpgrades = [];
    this.upgradeModalCooldown = 3.5;
    this.setState('playing');
    this.emitHudSnapshot();

    return true;
  }

  private autoApplyBankedLevels(count: number): string[] {
    const applied: string[] = [];

    for (let i = 0; i < count; i++) {
      // 1. Prioritize Lv.5 ready-to-evolve weapon when paired passive is owned
      const evolvable = this.weaponSystem.getEvolvableWeapons();
      if (evolvable.length > 0) {
        const wid = evolvable[0];
        this.weaponSystem.addOrUpgradeWeapon(wid, { forceEvolve: true });
        this.audio.playEvo();
        this.feel.triggerFlash('#ffd54f', 0.3);
        applied.push(`超武·${WEAPONS[wid].evolvedName}`);
        continue;
      }

      // 2. Otherwise upgrade lowest-level owned weapon (< Lv.5)
      let lowestWeapon: { id: WeaponId; level: number } | null = null;
      for (const w of this.weaponSystem.weapons.values()) {
        if (w.level < 5 && (!lowestWeapon || w.level < lowestWeapon.level)) {
          lowestWeapon = { id: w.id, level: w.level };
        }
      }
      if (lowestWeapon) {
        const upgraded = this.weaponSystem.addOrUpgradeWeapon(lowestWeapon.id);
        applied.push(`${WEAPONS[lowestWeapon.id].name} Lv.${upgraded.level}`);
        continue;
      }

      // 3. Otherwise upgrade lowest-level owned passive (< maxLevel)
      let lowestPassive: { id: PassiveId; level: number } | null = null;
      for (const [pid, lvl] of this.weaponSystem.passives) {
        if (lvl < PASSIVES[pid].maxLevel && (!lowestPassive || lvl < lowestPassive.level)) {
          lowestPassive = { id: pid, level: lvl };
        }
      }
      if (lowestPassive) {
        const nextLvl = this.weaponSystem.addOrUpgradePassive(lowestPassive.id);
        applied.push(`${PASSIVES[lowestPassive.id].name} Lv.${nextLvl}`);
        continue;
      }

      // 4. Otherwise grant Endless Limit Break bonus (+10% damage / +6% area / +4% crit)
      const modeIdx = this.limitBreakAutoCursor % 3;
      this.limitBreakAutoCursor += 1;
      if (modeIdx === 0) {
        this.runBonusDamagePct += 0.1;
        applied.push('突破·伤害+10%');
      } else if (modeIdx === 1) {
        this.runBonusAreaPct += 0.06;
        applied.push('突破·范围+6%');
      } else {
        this.runBonusCritRate += 0.04;
        applied.push('突破·暴击+4%');
      }
    }

    return applied;
  }

  private applyGlobalBonusAffix(affix?: UpgradeBonusAffix): void {
    if (!affix) return;
    switch (affix.stat) {
      case 'damagePct':
        this.runBonusDamagePct += affix.value;
        break;
      case 'critDamage':
        this.runBonusCritDamage += affix.value;
        break;
      case 'areaPct':
        this.runBonusAreaPct += affix.value;
        break;
      case 'cooldownPct':
        this.runBonusCooldownPct += affix.value;
        break;
      case 'projectiles':
        this.runBonusProjectiles += Math.round(affix.value);
        break;
      case 'healPct':
        this.player.hp = Math.min(
          this.player.maxHp,
          this.player.hp + this.player.maxHp * affix.value,
        );
        break;
      case 'shock':
        this.runBonusCritRate += 0.04;
        break;
    }
  }

  public closeChest(): void {
    if (this.state !== 'chest') return;
    this.pendingChest = null;
    // Never chain directly into a level-up modal: give smooth uninterrupted combat first
    this.upgradeModalCooldown = Math.max(this.upgradeModalCooldown, 2.8);
    this.setState('playing');
    this.emitHudSnapshot();
  }

  public step(realDt: number): void {
    if (this.state !== 'playing') return;
    const clampedDt = Math.max(0, Math.min(0.05, realDt));

    // Advance GameFeel (hitstop, slow-mo, trauma shake, combo decay)
    const feelStep = this.feel.step(clampedDt);
    const dt = feelStep.simDt;

    if (this.bannerTimer > 0) {
      this.bannerTimer -= clampedDt;
      if (this.bannerTimer <= 0) this.bannerText = null;
    }

    // Consume queued overdrive input
    if (this.input.consumeOverdriveRequest()) {
      this.triggerOverdrive();
    }

    if (dt <= 0) {
      return;
    }

    this.elapsedSec += dt;

    if (this.upgradeModalCooldown > 0) {
      this.upgradeModalCooldown = Math.max(0, this.upgradeModalCooldown - dt);
    }

    // Dramatic boss-kill slow-mo finish countdown
    if (this.victoryDelayTimer > 0) {
      this.victoryDelayTimer -= clampedDt;
      if (this.victoryDelayTimer <= 0) {
        this.endRun(true);
        return;
      }
    }

    // Stage Mode 180s climax check: if final boss is already dead and duration elapsed, win;
    // if final boss is still alive at 180s, keep fighting until boss dies or player dies!
    if (
      this.stageConfig.mode === 'stage' &&
      this.stageConfig.durationSec > 0 &&
      this.elapsedSec >= this.stageConfig.durationSec &&
      this.victoryDelayTimer < 0
    ) {
      const bossStillAlive = this.enemies.some((e) => e.alive && e.isFinalBoss);
      if (!bossStillAlive && this.bossKills > 0) {
        this.endRun(true);
        return;
      }
    }

    // Endless Mode 75s Spatial Warp (Biome Shift + Mutator Stack)
    if (
      this.stageConfig.mode === 'endless' &&
      this.elapsedSec >= this.nextBiomeShiftSec
    ) {
      this.triggerEndlessBiomeShift();
    }

    // Periodic mid-run random trap drops (~32s, capped at 48 hazards)
    if (this.elapsedSec >= this.nextMidRunTrapSec) {
      this.nextMidRunTrapSec += 32;
      const addedTraps = spawnMidRunTraps(
        this.stageConfig.hazards,
        this.stageConfig.biome,
        this.player.x,
        this.player.y,
        this.stageConfig.arenaRadius,
        this.rng,
        this.rng.int(2, 3),
      );
      for (let i = 0; i < addedTraps.length; i++) {
        const hz = addedTraps[i];
        this.weaponSystem.shockwaves.push({
          x: hz.x,
          y: hz.y,
          radius: 10,
          maxRadius: Math.max(48, hz.radius * 0.85),
          color: hz.type === 'laser_gate' ? '#ff2e7a' : '#ff8a1e',
          lineWidth: 3,
          life: 0.34,
          maxLife: 0.34,
        });
      }
    }

    // Update biome hazards & dynamic objectives
    updateHazards(this.stageConfig.hazards, dt);
    this.updateObjective(dt);

    // Legendary Aspect: Auto Magnet every 25s
    if (this.stats.aspects.has('auto_magnet')) {
      this.autoMagnetTimer -= dt;
      if (this.autoMagnetTimer <= 0) {
        this.autoMagnetTimer = 25;
        this.weaponSystem.legendaryProcCounts.auto_magnet += 1;
        this.triggerMagnetVacuum();
        this.spawnDamageText(this.player.x, this.player.y - 36, '磁力奇点!', '#38f9d7', true, 1.3);
      }
    }

    // Bloodlust stacks decay when combo resets
    if (this.feel.combo === 0) {
      this.player.bloodlustStacks = 0;
    }

    // 1. Player movement, regeneration & hazard interactions
    this.updatePlayer(dt);

    // 2. Rebuild enemy SpatialHash & process interactive plasma mines
    this.rebuildEnemyHash();
    this.processPlasmaMines();
    if (this.state !== 'playing') return;

    // 3. Wave Director (spawns, AI, boss patterns, enemy bullets)
    this.waveDirector.update(this.createWaveHost(), this.elapsedSec, dt);

    // 4. Enemy separation via SpatialHash & cleanup dead
    this.separateEnemies(dt);
    this.cleanupDeadEnemies();
    this.rebuildEnemyHash();

    // 5. Weapon System (10 weapons, 10 evolutions, 3 ultimates, legendary procs)
    this.weaponSystem.update(this.createCombatHost(), dt);

    // 6. Player vs enemy contact damage
    this.checkPlayerContactDamage();
    if (this.state !== 'playing') return;

    // 7. Pickups (XP bounce -> vacuum curve, magnet, nuke, medkit, chest)
    this.updatePickups(dt);

    // 8. Particles & popping damage texts
    this.updateParticlesAndTexts(dt);

    // 9. Smooth camera tracking
    const camLerp = 1 - Math.exp(-9 * dt);
    this.camX += (this.player.x - this.camX) * camLerp;
    this.camY += (this.player.y - this.camY) * camLerp;

    // 10. Score calculation
    this.recomputeScore();

    // 10b. Open queued Level-Up modal cleanly once combat grace cooldown expires
    if (
      this.state === 'playing' &&
      this.pendingLevelUps > 0 &&
      this.upgradeModalCooldown <= 0
    ) {
      this.openLevelUpModal();
      return;
    }

    // 11. Throttled HUD snapshot (~15Hz)
    this.hudAccum += clampedDt;
    if (this.hudAccum >= 0.066) {
      this.hudAccum = 0;
      this.emitHudSnapshot();
    }
  }

  public render(): void {
    if (this.headless) return;
    this.renderer.render({
      time: this.elapsedSec,
      biome: this.stageConfig.biome,
      arenaRadius: this.stageConfig.arenaRadius,
      hazards: this.stageConfig.hazards,
      warpPortals: this.waveDirector.warpPortals,
      activeObjective: this.activeObjective,
      player: this.player,
      enemies: this.enemies,
      projectiles: this.weaponSystem.projectiles,
      enemyBullets: this.enemyBullets,
      pickups: this.pickups,
      slashArcs: this.weaponSystem.slashArcs,
      lightningArcs: this.weaponSystem.lightningArcs,
      laserBeams: this.weaponSystem.laserBeams,
      shockwaves: this.weaponSystem.shockwaves,
      sawblades: this.weaponSystem.sawblades,
      drones: this.weaponSystem.drones,
      bossTelegraphs: this.bossTelegraphs,
      particles: this.particles,
      damageTexts: this.damageTexts,
      plasmaFields: this.weaponSystem.plasmaFieldZones,
      vfxMode: this.vfxMode,
      damageTextMode: this.damageTextMode,
      showMoveHint: !this.hasPlayerMoved && this.elapsedSec < 6,
      joystick: this.input.getJoystickState(),
      camera: {
        x: this.camX,
        y: this.camY,
        shakeX: this.feel.shakeX,
        shakeY: this.feel.shakeY,
        shakeAngle: this.feel.shakeAngle,
      },
      fx: {
        flashAlpha: this.feel.flashAlpha,
        flashColor: this.feel.flashColor,
        vignetteAlpha: this.feel.vignetteAlpha,
        vignetteColor: this.feel.vignetteColor,
        chromaticPulse: this.feel.chromaticPulse,
        overdriveActive: this.player.overdriveActive,
      },
    });
  }

  public generateUpgradeChoices(count = 3): UpgradeChoice[] {
    const candidates: Array<{ choice: UpgradeChoice; weight: number }> = [];

    // 1. Check ready Lv.6 Super Weapon Evolutions (top priority!)
    const evolvable = this.weaponSystem.getEvolvableWeapons();
    for (const wid of evolvable) {
      const def = WEAPONS[wid];
      candidates.push({
        weight: 28,
        choice: {
          id: `evo_${wid}_${this.player.level}`,
          kind: 'evolution',
          rarity: 'legendary',
          weaponId: wid,
          title: def.evolvedName,
          subtitle: `超武进化 · ${def.name} Lv.6`,
          description: def.evolvedDescription,
          icon: def.icon,
          color: '#ffd54f',
          currentLevel: 5,
          nextLevel: 6,
          isNew: false,
          isEvolution: true,
          isLimitBreak: false,
          synergyTag: def.synergy,
          evolutionHint: `⚡ 羁绊「${PASSIVES[def.evolutionPassive].name}」已满足，立刻觉醒！`,
        },
      });
    }

    // 2. Existing weapons below Lv.5 (can upgrade up to Lv.5; Lv.6 requires evolution passive)
    for (const [wid, state] of this.weaponSystem.weapons) {
      if (state.level >= 5) continue;
      const def = WEAPONS[wid];
      const rarity = this.rollCardRarity();
      const bonusAffix = this.rollCardBonusAffix(rarity, 'weapon');
      const reqPassive = PASSIVES[def.evolutionPassive];
      const hasPassive = (this.weaponSystem.passives.get(def.evolutionPassive) ?? 0) > 0;
      candidates.push({
        weight: 10,
        choice: {
          id: `w_up_${wid}_${state.level + 1}`,
          kind: 'weapon',
          rarity,
          weaponId: wid,
          title: def.name,
          subtitle: `武器强化 Lv.${state.level} → Lv.${state.level + 1}`,
          description: def.description,
          icon: def.icon,
          color: def.color,
          currentLevel: state.level,
          nextLevel: state.level + 1,
          isNew: false,
          isEvolution: false,
          isLimitBreak: false,
          synergyTag: def.synergy,
          evolutionHint: hasPassive
            ? `⚡ 已持有「${reqPassive.name}」，满级进化：${def.evolvedName}`
            : `搭配「${reqPassive.name}」满级进化：${def.evolvedName}`,
          bonusAffix,
        },
      });
    }

    // 3. New weapons if under MAX_WEAPONS
    if (this.weaponSystem.weapons.size < MAX_WEAPONS) {
      for (const wid of WEAPON_IDS) {
        if (this.weaponSystem.weapons.has(wid)) continue;
        const def = WEAPONS[wid];
        const rarity = this.rollCardRarity();
        const bonusAffix = this.rollCardBonusAffix(rarity, 'weapon');
        const reqPassive = PASSIVES[def.evolutionPassive];
        candidates.push({
          weight: 7.5,
          choice: {
            id: `w_new_${wid}`,
            kind: 'weapon',
            rarity,
            weaponId: wid,
            title: def.name,
            subtitle: `新武器 · ${def.enName}`,
            description: def.description,
            icon: def.icon,
            color: def.color,
            currentLevel: 0,
            nextLevel: 1,
            isNew: true,
            isEvolution: false,
            isLimitBreak: false,
            synergyTag: def.synergy,
            evolutionHint: `搭配「${reqPassive.name}」满级进化：${def.evolvedName}`,
            bonusAffix,
          },
        });
      }
    }

    // 4. Owned passives below maxLevel
    for (const [pid, lvl] of this.weaponSystem.passives) {
      const def = PASSIVES[pid];
      if (lvl >= def.maxLevel) continue;
      const rarity = this.rollCardRarity();
      const bonusAffix = this.rollCardBonusAffix(rarity, 'passive');
      candidates.push({
        weight: 8.5,
        choice: {
          id: `p_up_${pid}_${lvl + 1}`,
          kind: 'passive',
          rarity,
          passiveId: pid,
          title: def.name,
          subtitle: `被动强化 Lv.${lvl} → Lv.${lvl + 1}`,
          description: def.description,
          icon: def.icon,
          color: def.color,
          currentLevel: lvl,
          nextLevel: lvl + 1,
          isNew: false,
          isEvolution: false,
          isLimitBreak: false,
          evolutionHint: this.getPassiveEvolutionHint(pid),
          bonusAffix,
        },
      });
    }

    // 5. New passives if under MAX_PASSIVES
    if (this.weaponSystem.passives.size < MAX_PASSIVES) {
      for (const pid of PASSIVE_IDS) {
        if (this.weaponSystem.passives.has(pid)) continue;
        const def = PASSIVES[pid];
        // Boost weight if it unlocks an evolution for an owned weapon!
        const matchesOwnedWeapon = Array.from(this.weaponSystem.weapons.keys()).some(
          (wid) => WEAPONS[wid].evolutionPassive === pid,
        );
        const rarity = this.rollCardRarity();
        const bonusAffix = this.rollCardBonusAffix(rarity, 'passive');
        candidates.push({
          weight: matchesOwnedWeapon ? 11 : 6.5,
          choice: {
            id: `p_new_${pid}`,
            kind: 'passive',
            rarity,
            passiveId: pid,
            title: def.name,
            subtitle: `新被动 · ${def.enName}`,
            description: def.description,
            icon: def.icon,
            color: def.color,
            currentLevel: 0,
            nextLevel: 1,
            isNew: true,
            isEvolution: false,
            isLimitBreak: false,
            evolutionHint: this.getPassiveEvolutionHint(pid),
            bonusAffix,
          },
        });
      }
    }

    // Select distinct choices
    const picked: UpgradeChoice[] = [];
    const pool = candidates.slice();
    while (picked.length < count && pool.length > 0) {
      const chosen = this.rng.weightedPick(pool, (c) => c.weight);
      picked.push(chosen.choice);
      const idx = pool.indexOf(chosen);
      if (idx >= 0) pool.splice(idx, 1);
    }

    // 6. Infinite Limit Break cards once maxed (especially for Endless Mode!)
    const limitBreakTemplates: Array<{
      id: string;
      title: string;
      desc: string;
      icon: string;
      color: string;
      affix: UpgradeBonusAffix;
    }> = [
      {
        id: 'lb_dmg',
        title: '突破·超载输出',
        desc: '无尽突破：全武器最终伤害永久 +15%！',
        icon: '⚔',
        color: '#ff5252',
        affix: { label: '全伤害 +15%', stat: 'damagePct', value: 0.15 },
      },
      {
        id: 'lb_crit',
        title: '突破·致命狂潮',
        desc: '无尽突破：全武器暴击伤害永久 +30%！',
        icon: '💥',
        color: '#ffd54f',
        affix: { label: '暴击伤害 +30%', stat: 'critDamage', value: 0.3 },
      },
      {
        id: 'lb_area',
        title: '突破·引力扩张',
        desc: '无尽突破：全技能范围永久 +15%！',
        icon: '🌀',
        color: '#b44cff',
        affix: { label: '技能范围 +15%', stat: 'areaPct', value: 0.15 },
      },
      {
        id: 'lb_cd',
        title: '突破·光速循环',
        desc: '无尽突破：全武器冷却时间永久 -6%！',
        icon: '⚡',
        color: '#00f0ff',
        affix: { label: '冷却 -6%', stat: 'cooldownPct', value: 0.06 },
      },
      {
        id: 'lb_proj',
        title: '突破·弹幕无限',
        desc: '无尽突破：全武器额外投射物 +1！',
        icon: '✦',
        color: '#ffea00',
        affix: { label: '弹道数量 +1', stat: 'projectiles', value: 1 },
      },
    ];

    let lbIdx = 0;
    const shuffledLb = this.rng.shuffle(limitBreakTemplates);
    while (picked.length < count) {
      const tpl = shuffledLb[lbIdx % shuffledLb.length];
      lbIdx += 1;
      picked.push({
        id: `${tpl.id}_${this.player.level}_${lbIdx}`,
        kind: 'limit_break',
        rarity: 'legendary',
        title: tpl.title,
        subtitle: '✦ 突破强化 (Limit Break)',
        description: tpl.desc,
        icon: tpl.icon,
        color: tpl.color,
        currentLevel: this.player.level,
        nextLevel: this.player.level + 1,
        isNew: false,
        isEvolution: false,
        isLimitBreak: true,
        bonusAffix: tpl.affix,
      });
    }

    return picked;
  }

  public generateChestReward(): ChestReward {
    const luck = this.stats.magicFindPct;
    const roll = this.rng.next();
    const slotCount: 1 | 3 | 5 =
      roll < 0.09 + luck * 0.08 ? 5 : roll < 0.34 + luck * 0.12 ? 3 : 1;

    const items: ChestRewardItem[] = [];
    let totalGold = 0;

    for (let i = 0; i < slotCount; i++) {
      // Priority 1: Ready Super Weapon Evolution!
      const evolvable = this.weaponSystem.getEvolvableWeapons();
      if (evolvable.length > 0) {
        const wid = evolvable[0];
        const def = WEAPONS[wid];
        this.weaponSystem.addOrUpgradeWeapon(wid, { forceEvolve: true });
        items.push({
          kind: 'evolution',
          title: def.evolvedName,
          subtitle: `⚡ 超武进化 · ${def.name} Lv.6`,
          icon: def.icon,
          rarity: 'legendary',
          weaponId: wid,
        });
        continue;
      }

      // Priority 2: Random dropped GearItem (guaranteed at least once on 3/5-slot chests!)
      if ((slotCount >= 3 && i === slotCount - 1) || this.rng.chance(0.28)) {
        const gear = rollEquipment({
          rng: this.rng,
          tier: Math.min(8, this.stageConfig.tier + Math.floor(this.biomeShiftCount / 2)),
          magicFindPct: this.stats.magicFindPct + 0.2,
          minRarity: slotCount === 5 ? 'rare' : 'uncommon',
        });
        this.inRunDroppedGear.push(gear);
        items.push({
          kind: 'gear',
          title: gear.name,
          subtitle: `${RARITIES[gear.rarity].name}装备 · 结算入包`,
          icon: '🎁',
          rarity: gear.rarity,
          gearItem: gear,
        });
        continue;
      }

      // Priority 3: Upgrade an owned weapon or passive
      const upgradableWeapons = Array.from(this.weaponSystem.weapons.values()).filter(
        (w) => w.level < 5,
      );
      const upgradablePassives = Array.from(this.weaponSystem.passives.entries()).filter(
        ([pid, lvl]) => lvl < PASSIVES[pid].maxLevel,
      );

      if (upgradableWeapons.length > 0 && (upgradablePassives.length === 0 || this.rng.chance(0.6))) {
        const chosen = this.rng.pick(upgradableWeapons);
        this.weaponSystem.addOrUpgradeWeapon(chosen.id);
        const def = WEAPONS[chosen.id];
        items.push({
          kind: 'weapon',
          title: `${def.name} Lv.${chosen.level}`,
          subtitle: '补给强化',
          icon: def.icon,
          rarity: chosen.level >= 4 ? 'epic' : 'rare',
          weaponId: chosen.id,
        });
        continue;
      }

      if (upgradablePassives.length > 0) {
        const [pid] = this.rng.pick(upgradablePassives);
        const nextLvl = this.weaponSystem.addOrUpgradePassive(pid);
        const def = PASSIVES[pid];
        items.push({
          kind: 'passive',
          title: `${def.name} Lv.${nextLvl}`,
          subtitle: '被动增幅',
          icon: def.icon,
          rarity: nextLvl >= 4 ? 'epic' : 'rare',
          passiveId: pid,
        });
        continue;
      }

      // Fallback: Big Gold jackpot + Heal
      const gold = Math.round(this.rng.int(55, 110) * this.stats.goldMult);
      totalGold += gold;
      this.goldEarned += gold;
      this.player.hp = Math.min(this.player.maxHp, this.player.hp + this.player.maxHp * 0.2);
      items.push({
        kind: 'gold',
        title: `+${gold} 金币`,
        subtitle: '并恢复 20% 生命',
        icon: '🪙',
        rarity: 'rare',
        goldAmount: gold,
      });
    }

    const bonusGold = Math.round(slotCount * 28 * this.stats.goldMult);
    totalGold += bonusGold;
    this.goldEarned += bonusGold;

    this.stats = this.recomputeStats();
    this.player.maxHp = this.stats.maxHp;

    return {
      slotCount,
      items,
      totalGold,
    };
  }

  public endRun(victory: boolean): RunSummary {
    if (this.state === 'victory' || this.state === 'gameover') {
      return this.lastRunSummary!;
    }

    this.stopLoop();
    this.recomputeScore();

    const loot = rollRunLoot({
      rng: this.rng,
      mode: this.stageConfig.mode,
      tier: this.stageConfig.tier,
      victory,
      bossKills: this.bossKills,
      eliteKills: this.eliteKills,
      score: this.score,
      durationSec: this.elapsedSec,
      biomeShifts: this.biomeShiftCount,
      magicFindPct: this.stats.magicFindPct,
    });

    const droppedGear = [...this.inRunDroppedGear, ...loot].slice(0, 6);
    const coresEarned = Math.max(
      1,
      Math.round(
        this.eliteKills * 2 +
          this.bossKills * 8 +
          this.biomeShiftCount * 4 +
          (victory ? 10 * this.stageConfig.tier : 2),
      ),
    );

    const weaponsHud = this.buildWeaponHud();
    const passivesHud = this.buildPassiveHud();
    const totalMult = this.getTotalScoreMultiplier();
    const survivalRaw = Math.round(this.elapsedSec * 14);
    const comboRaw = Math.round(this.feel.maxCombo * 12);

    const summary: RunSummary = {
      victory,
      mode: this.stageConfig.mode,
      tier: this.stageConfig.tier,
      stageSeed: this.stageConfig.seed,
      biome: this.stageConfig.biome,
      mutators: this.stageConfig.mutators.slice(),
      characterId: this.player.characterId,
      score: this.score,
      kills: this.kills,
      eliteKills: this.eliteKills,
      bossKills: this.bossKills,
      durationSec: Math.round(this.elapsedSec * 10) / 10,
      maxCombo: this.feel.maxCombo,
      levelReached: this.player.level,
      goldEarned: Math.round(this.goldEarned),
      coresEarned,
      weapons: weaponsHud,
      passives: passivesHud,
      droppedGear,
      biomeShifts: this.biomeShiftCount,
      scoreBreakdown: {
        kills: Math.round(this.killScoreRaw),
        survival: survivalRaw,
        combo: comboRaw,
        objectives: Math.round(this.objectiveScoreRaw),
        bosses: Math.round(this.bossScoreRaw),
        multiplier: Math.round(totalMult * 100) / 100,
      },
    };

    this.lastRunSummary = summary;
    this.setState(victory ? 'victory' : 'gameover');
    this.emitHudSnapshot();
    this.callbacks.onRunEnd?.(summary);
    return summary;
  }

  public getHudSnapshot(): HudSnapshot {
    let activeBoss: HudSnapshot['boss'] = null;
    let bossPhase: 1 | 2 | 3 | undefined = undefined;
    let bossShielded: boolean | undefined = undefined;
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (e.alive && (e.isBoss || e.isElite)) {
        if (!activeBoss || e.isBoss) {
          activeBoss = {
            name: e.name,
            hp: Math.max(0, Math.round(e.hp)),
            maxHp: Math.round(e.maxHp),
            isFinal: e.isFinalBoss,
          };
          bossPhase = e.isBoss ? (e.bossPhase ?? 1) : undefined;
          bossShielded =
            (e.entranceShieldTimer ?? 0) > 0 || (e.phaseInvulnTimer ?? 0) > 0;
          if (e.isBoss) break;
        }
      }
    }

    let objectiveDistance: number | undefined;
    let objectiveAngle: number | undefined;
    let objectiveReward: string | undefined;
    if (
      this.activeObjective &&
      !this.activeObjective.completed &&
      !this.activeObjective.failed
    ) {
      const odx = this.activeObjective.x - this.player.x;
      const ody = this.activeObjective.y - this.player.y;
      objectiveDistance = Math.round(Math.hypot(odx, ody));
      objectiveAngle = Math.atan2(ody, odx);
      objectiveReward =
        this.activeObjective.type === 'capture_beacon'
          ? '🎁 吸铁石+大额经验'
          : this.activeObjective.type === 'destroy_hive'
            ? '🎁 宝箱+高额积分'
            : '🎁 核爆+海量金币';
    }

    return {
      state: this.state,
      mode: this.stageConfig.mode,
      tier: this.stageConfig.tier,
      biome: this.stageConfig.biome,
      biomeShiftCount: this.biomeShiftCount,
      mutators: this.stageConfig.mutators.slice(),
      stageSeed: this.stageConfig.seed,
      elapsedSec: this.elapsedSec,
      targetDurationSec: this.stageConfig.durationSec,
      score: this.score,
      kills: this.kills,
      goldEarned: Math.round(this.goldEarned),
      level: this.player.level,
      xp: Math.round(this.player.xp),
      xpToNext: Math.round(this.player.xpToNext),
      pendingLevelUps: this.pendingLevelUps,
      hp: Math.max(0, Math.round(this.player.hp)),
      maxHp: Math.round(this.player.maxHp),
      shield: Math.round(this.player.shield),
      combo: this.feel.combo,
      maxCombo: this.feel.maxCombo,
      comboTimerRatio: this.feel.getComboRatio(),
      overdriveCharge: Math.min(100, Math.floor(this.player.overdriveCharge)),
      overdriveActive: this.player.overdriveActive,
      overdriveRemainingSec: Math.max(0, Math.round(this.player.overdriveTimer * 10) / 10),
      characterId: this.player.characterId,
      weapons: this.buildWeaponHud(),
      passives: this.buildPassiveHud(),
      activeObjective: this.activeObjective ? { ...this.activeObjective } : null,
      objectiveDistance,
      objectiveAngle,
      objectiveReward,
      boss: activeBoss,
      bossPhase,
      bossShielded,
      bannerText: this.bannerText,
      fps: this.fps,
    };
  }

  public getDebugStats(): EngineDebugStats {
    const wsPool = this.weaponSystem.getPoolStats();
    return {
      state: this.state,
      elapsedSec: this.elapsedSec,
      biome: this.stageConfig.biome,
      biomeShiftCount: this.biomeShiftCount,
      enemyCount: this.enemies.length,
      projectileCount: wsPool.activeProjectiles,
      particleCount: this.particles.length,
      pickupCount: this.pickups.length,
      kills: this.kills,
      score: this.score,
      level: this.player.level,
      hp: this.player.hp,
      maxHp: this.player.maxHp,
      playerX: this.player.x,
      playerY: this.player.y,
      overdriveCharge: this.player.overdriveCharge,
      overdriveActive: this.player.overdriveActive,
      legendaryProcs: { ...this.weaponSystem.legendaryProcCounts },
      pooledProjectiles: wsPool.pooledProjectiles,
      pooledParticles: this.particlePool.available,
      pooledPickups: this.pickupPool.available,
    };
  }

  private createDefaultPlayer(characterId: CharacterId): PlayerRuntime {
    const def = CHARACTERS[characterId];
    return {
      characterId,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      facingX: 0,
      facingY: -1,
      radius: 15,
      hp: def.baseStats.maxHp,
      maxHp: def.baseStats.maxHp,
      shield: 0,
      invulnTimer: 0,
      hitFlash: 0,
      xp: 0,
      xpToNext: 28,
      level: 1,
      overdriveCharge: 0,
      overdriveActive: false,
      overdriveTimer: 0,
      overdriveTickTimer: 0,
      bloodlustStacks: 0,
      inOverclockRing: false,
      speedHazardMult: 1,
    };
  }

  private recomputeStats(): PlayerComputedStats {
    const charDef = CHARACTERS[this.player.characterId];
    const g = this.gearStats;
    const t = this.talents;

    let passiveDmg = 0;
    let passiveCd = 0;
    let passiveArea = 0;
    let passiveCritRate = 0;
    let passiveCritDmg = 0;
    let passivePickup = 0;
    let passiveMaxHp = 0;
    let passiveArmor = 0;
    let passiveSpeed = 0;
    let passiveDodge = 0;
    let passiveProj = 0;

    for (const [pid, lvl] of this.weaponSystem.passives) {
      if (lvl <= 0) continue;
      const eff = PASSIVES[pid].effectPerLevel;
      if (eff.damagePct) passiveDmg += eff.damagePct * lvl;
      if (eff.cooldownPct) passiveCd += eff.cooldownPct * lvl;
      if (eff.areaPct) passiveArea += eff.areaPct * lvl;
      if (eff.critRate) passiveCritRate += eff.critRate * lvl;
      if (eff.critDamage) passiveCritDmg += eff.critDamage * lvl;
      if (eff.pickupRangePct) passivePickup += eff.pickupRangePct * lvl;
      if (eff.maxHpFlat) passiveMaxHp += eff.maxHpFlat * lvl;
      if (eff.armor) passiveArmor += eff.armor * lvl;
      if (eff.moveSpeedPct) passiveSpeed += eff.moveSpeedPct * lvl;
      if (eff.dodgeRate) passiveDodge += eff.dodgeRate * lvl;
      if (eff.projectilesAtLevels) {
        const idx = Math.min(eff.projectilesAtLevels.length - 1, lvl - 1);
        passiveProj += eff.projectilesAtLevels[idx] ?? 0;
      }
    }

    // Mutator modifiers on player
    let mutDmg = 0;
    let mutCd = 0;
    let mutCrit = 0;
    let mutCritDmg = 0;
    let mutTaken = 0;
    let mutPickup = 0;
    for (const mid of this.stageConfig.mutators) {
      const m = MUTATORS[mid]?.modifiers;
      if (!m) continue;
      if (m.playerDamagePct) mutDmg += m.playerDamagePct;
      if (m.playerCooldownPct) mutCd += m.playerCooldownPct;
      if (m.playerCritRate) mutCrit += m.playerCritRate;
      if (m.playerCritDamage) mutCritDmg += m.playerCritDamage;
      if (m.playerTakenDamagePct) mutTaken += m.playerTakenDamagePct;
      if (m.pickupRangePct) mutPickup += m.pickupRangePct;
    }

    const baseHp =
      charDef.baseStats.maxHp +
      t.vitality * 14 +
      g.flatHp +
      passiveMaxHp +
      this.runBonusMaxHp;
    const maxHp = Math.max(50, Math.round(baseHp * (1 + g.maxHpPct)));

    const totalCdReduction = Math.min(
      0.68,
      charDef.baseStats.cooldownPct +
        t.haste * 0.025 +
        g.cooldownPct +
        passiveCd +
        mutCd +
        this.runBonusCooldownPct,
    );

    const damageMult = Math.max(
      0.5,
      1 +
        charDef.baseStats.attackPct +
        t.might * 0.05 +
        g.attackPct +
        passiveDmg +
        mutDmg +
        this.runBonusDamagePct,
    );

    return {
      maxHp,
      moveSpeed:
        charDef.baseStats.moveSpeed *
        (1 + t.overdrive_core * 0.03 + g.moveSpeedPct + passiveSpeed),
      armor: charDef.baseStats.armor + t.vitality * 0.5 + g.armor + passiveArmor,
      hpRegen: g.hpRegen,
      lifeOnKill: g.lifeOnKill,
      dodgeRate: Math.min(0.6, g.dodgeRate + passiveDodge),
      damageMult,
      cooldownMult: Math.max(0.32, 1 - totalCdReduction),
      areaMult: 1 + g.areaPct + passiveArea + this.runBonusAreaPct,
      critRate: Math.min(
        1,
        charDef.baseStats.critRate +
          t.fortune * 0.02 +
          g.critRate +
          passiveCritRate +
          mutCrit +
          this.runBonusCritRate,
      ),
      critDamage:
        charDef.baseStats.critDamage +
        g.critDamage +
        passiveCritDmg +
        mutCritDmg +
        this.runBonusCritDamage,
      bonusProjectiles: g.bonusProjectiles + passiveProj + this.runBonusProjectiles,
      knockbackMult: 1 + g.knockbackPct,
      pickupRange:
        charDef.baseStats.pickupRange * (1 + g.pickupRangePct + passivePickup + mutPickup),
      bossDamageMult: 1 + g.bossDamagePct,
      xpMult: 1 + g.xpGainPct,
      goldMult:
        this.stageConfig.goldMultiplier * (1 + t.greed * 0.08 + g.goldGainPct),
      scoreBonusPct: t.greed * 0.08 + g.scoreBonusPct,
      overdriveChargeMult:
        1 + t.overdrive_core * 0.08 + g.overdriveChargePct,
      magicFindPct:
        this.stageConfig.magicFindBonus + t.fortune * 0.07 + g.magicFindPct,
      takenDamageMult: Math.max(0.5, 1 + mutTaken),
      synergyDamageMult: {
        slash: 1 + g.synergyDamagePct.slash,
        volt: 1 + g.synergyDamagePct.volt,
        blast: 1 + g.synergyDamagePct.blast,
        void: 1 + g.synergyDamagePct.void,
      },
      aspects: new Set(g.legendaryAspects),
      set4pc: { ...g.set4pcFlags },
    };
  }

  private updatePlayer(dt: number): void {
    const p = this.player;
    if (p.invulnTimer > 0) p.invulnTimer = Math.max(0, p.invulnTimer - dt);
    if (p.hitFlash > 0) p.hitFlash = Math.max(0, p.hitFlash - dt);

    // Passive HP regen
    if (this.stats.hpRegen > 0 && p.hp < p.maxHp) {
      p.hp = Math.min(p.maxHp, p.hp + this.stats.hpRegen * dt);
    }

    // Evaluate biome hazards on player
    p.inOverclockRing = false;
    p.speedHazardMult = 1;

    for (let i = 0; i < this.stageConfig.hazards.length; i++) {
      const h = this.stageConfig.hazards[i];
      if (!h.isActive) continue;
      const dx = p.x - h.x;
      const dy = p.y - h.y;
      const distSq = dx * dx + dy * dy;
      const eff = h.radius + p.radius + (h.type === 'laser_gate' ? 12 : 0);
      if (distSq > eff * eff) continue;

      if (h.type === 'energy_pillar') {
        const dist = Math.sqrt(distSq) || 1;
        const push = eff - dist;
        if (push > 0) {
          p.x += (dx / dist) * push;
          p.y += (dy / dist) * push;
        }
      } else if (h.type === 'cryo_boost') {
        p.speedHazardMult = Math.max(p.speedHazardMult, 1.45);
      } else if (h.type === 'cryo_slow') {
        p.speedHazardMult = Math.min(p.speedHazardMult, 0.78);
      } else if (h.type === 'overclock_ring') {
        p.inOverclockRing = true;
      } else if (h.type === 'void_vortex') {
        const dist = Math.sqrt(distSq) || 1;
        p.x -= (dx / dist) * 48 * dt;
        p.y -= (dy / dist) * 48 * dt;
      } else if (h.type === 'lava_fissure') {
        if (p.invulnTimer <= 0) {
          this.damagePlayer(8 * this.stageConfig.enemyDamageMultiplier, h.x, h.y);
        }
      } else if (h.type === 'laser_gate') {
        if (p.invulnTimer <= 0) {
          const ux = Math.cos(h.angle);
          const uy = Math.sin(h.angle);
          const proj = Math.max(-h.radius, Math.min(h.radius, dx * ux + dy * uy));
          const cx = h.x + ux * proj;
          const cy = h.y + uy * proj;
          const segDist = Math.hypot(p.x - cx, p.y - cy);
          if (segDist <= 10 + p.radius) {
            this.damagePlayer(14 * this.stageConfig.enemyDamageMultiplier, cx, cy);
          }
        }
      }
    }

    const mv = this.input.getMoveVector();
    const speed = this.stats.moveSpeed * p.speedHazardMult * (p.overdriveActive ? 1.15 : 1);
    p.vx = mv.x * speed;
    p.vy = mv.y * speed;

    if (Math.hypot(mv.x, mv.y) > 0.08) {
      const len = Math.hypot(mv.x, mv.y);
      p.facingX = mv.x / len;
      p.facingY = mv.y / len;
    }

    const stepX = p.vx * dt;
    const stepY = p.vy * dt;
    p.x += stepX;
    p.y += stepY;

    if (!this.hasPlayerMoved) {
      this.moveDistAccum += Math.hypot(stepX, stepY);
      if (this.moveDistAccum > 24 || this.elapsedSec >= 6) {
        this.hasPlayerMoved = true;
      }
    }

    // Soft clamp inside arena radius
    const arenaMax = this.stageConfig.arenaRadius - p.radius;
    const distFromOrigin = Math.hypot(p.x, p.y);
    if (distFromOrigin > arenaMax && distFromOrigin > 0.001) {
      p.x = (p.x / distFromOrigin) * arenaMax;
      p.y = (p.y / distFromOrigin) * arenaMax;
    }

    if (this.xpStreakTimer > 0) {
      this.xpStreakTimer -= dt;
      if (this.xpStreakTimer <= 0) this.xpStreak = 0;
    }
  }

  private triggerEndlessBiomeShift(): void {
    this.biomeShiftCount += 1;
    this.nextBiomeShiftSec += ENDLESS_SHIFT_INTERVAL_SEC;

    const shifted = shiftEndlessBiome(
      this.stageConfig,
      this.biomeShiftCount,
      this.player.x,
      this.player.y,
    );

    this.stageConfig.biome = shifted.biome;
    this.stageConfig.mutators = shifted.mutators;
    this.stageConfig.hazards = shifted.hazards;
    this.stageConfig.scoreMultiplier = shifted.scoreMultiplier;
    this.stageConfig.enemyHpMultiplier = shifted.enemyHpMultiplier;
    this.stageConfig.enemyDamageMultiplier = shifted.enemyDamageMultiplier;
    this.stageConfig.enemySpeedMultiplier = shifted.enemySpeedMultiplier;
    this.stageConfig.spawnRateMultiplier = shifted.spawnRateMultiplier;
    this.stageConfig.goldMultiplier = shifted.goldMultiplier;
    this.stageConfig.magicFindBonus = shifted.magicFindBonus;

    this.stats = this.recomputeStats();
    this.player.maxHp = this.stats.maxHp;
    this.player.hp = Math.min(this.player.maxHp, this.player.hp + this.player.maxHp * 0.2);

    const biomeName = BIOMES[shifted.biome].name;
    const mutSuffix = shifted.addedMutator
      ? ` · 新增词条「${MUTATORS[shifted.addedMutator].name}」`
      : '';
    this.feel.triggerFlash(BIOMES[shifted.biome].palette.primary, 0.35);
    this.feel.addTrauma(0.36, 0.58);
    this.feel.hapticImpact('overdrive');
    this.audio.playOverdrive();
    this.showBanner(`🌀 空间跃迁 #${this.biomeShiftCount} → ${biomeName}${mutSuffix}`);
    this.emitHudSnapshot();
  }

  private updateObjective(dt: number): void {
    if (!this.activeObjective) {
      if (this.elapsedSec >= this.nextObjectiveSec) {
        this.objectiveIndex += 1;
        this.nextObjectiveSec = this.elapsedSec + 48;
        const obj = spawnStageObjective({
          rng: this.rng,
          playerX: this.player.x,
          playerY: this.player.y,
          arenaRadius: this.stageConfig.arenaRadius,
          tier: this.stageConfig.tier,
          elapsedSec: this.elapsedSec,
          index: this.objectiveIndex,
        });
        this.activeObjective = obj;
        this.objectiveEnemyId = null;

        if (obj.type === 'destroy_hive' || obj.type === 'hunt_golden') {
          const target = this.spawnEnemy(
            obj.type === 'destroy_hive' ? 'tank' : 'assassin',
            obj.x,
            obj.y,
            {
              hpScale: 1,
              speedScale: obj.type === 'hunt_golden' ? 0.85 : 0,
              dmgScale: 0.7,
              nameOverride: obj.title,
            },
          );
          target.isObjectiveTarget = true;
          target.objectiveType = obj.type;
          target.hp = obj.maxHp ?? 400;
          target.maxHp = obj.maxHp ?? 400;
          target.radius = obj.radius;
          target.color = obj.type === 'hunt_golden' ? '#ffd54f' : '#ff2e7a';
          target.coreColor = '#ffffff';
          target.knockbackResist = 0.92;
          this.objectiveEnemyId = target.id;
        }

        this.showBanner(`🎯 限时事件：${obj.title}`);
      }
      return;
    }

    const obj = this.activeObjective;
    if (obj.completed || obj.failed) {
      this.activeObjective = null;
      return;
    }

    obj.timeRemaining -= dt;
    if (obj.timeRemaining <= 0) {
      obj.failed = true;
      if (this.objectiveEnemyId !== null) {
        const idx = this.enemies.findIndex((e) => e.id === this.objectiveEnemyId);
        if (idx >= 0) this.enemies[idx].alive = false;
      }
      this.activeObjective = null;
      this.objectiveEnemyId = null;
      return;
    }

    if (obj.type === 'capture_beacon') {
      const dist = Math.hypot(this.player.x - obj.x, this.player.y - obj.y);
      if (dist <= obj.radius + this.player.radius) {
        obj.progress = Math.min(1, obj.progress + dt * 0.2); // 5 seconds inside to capture
        if (obj.progress >= 1) {
          this.completeObjective(obj);
        }
      }
    } else if (this.objectiveEnemyId !== null) {
      const target = this.enemies.find((e) => e.id === this.objectiveEnemyId && e.alive);
      if (!target) {
        this.completeObjective(obj);
      } else {
        obj.x = target.x;
        obj.y = target.y;
        obj.hp = Math.max(0, Math.round(target.hp));
        obj.progress = Math.max(0, Math.min(1, 1 - target.hp / Math.max(1, target.maxHp)));
      }
    }
  }

  private completeObjective(obj: StageObjective): void {
    obj.completed = true;
    obj.progress = 1;
    this.objectiveScoreRaw += obj.rewardScore;
    this.goldEarned += Math.round(obj.rewardGold * this.stats.goldMult);
    this.audio.playJackpot();
    this.feel.triggerFlash('#ffd54f', 0.28);
    this.feel.hapticImpact('jackpot');
    this.showBanner(`✅ 完成「${obj.title}」！+${obj.rewardScore} 分`);

    if (obj.type === 'capture_beacon') {
      this.spawnPickup('magnet', obj.x, obj.y, 1);
      this.spawnPickup('xp_large', obj.x + 24, obj.y - 12, 28);
      this.spawnPickup('xp_large', obj.x - 24, obj.y + 12, 28);
    } else if (obj.type === 'destroy_hive') {
      this.spawnPickup('chest', obj.x, obj.y, 1);
    } else {
      this.spawnPickup('nuke', obj.x, obj.y, 1);
      for (let i = 0; i < 6; i++) {
        this.spawnPickup(
          'gold',
          obj.x + this.rng.range(-45, 45),
          obj.y + this.rng.range(-45, 45),
          15,
        );
      }
    }

    this.activeObjective = null;
    this.objectiveEnemyId = null;
  }

  private processPlasmaMines(): void {
    const p = this.player;
    let combatHost: CombatHost | null = null;

    for (let i = 0; i < this.stageConfig.hazards.length; i++) {
      const h = this.stageConfig.hazards[i];
      if (h.type !== 'plasma_mine') continue;

      // 1. Detonation event (one-shot when armedTimer hits 0)
      if (h.isActive && h.triggered) {
        h.triggered = false;
        const blastRadius = h.radius * 2.15;
        this.weaponSystem.shockwaves.push({
          x: h.x,
          y: h.y,
          radius: 14,
          maxRadius: blastRadius,
          color: '#ff5722',
          lineWidth: 7,
          life: 0.36,
          maxLife: 0.36,
        });
        for (let k = 0; k < 10; k++) {
          const ang = (k / 10) * Math.PI * 2 + this.rng.range(-0.2, 0.2);
          const spd = this.rng.range(90, 220);
          this.spawnParticle(
            h.x,
            h.y,
            Math.cos(ang) * spd,
            Math.sin(ang) * spd,
            this.rng.range(3.5, 6),
            k % 2 === 0 ? '#ff6d00' : '#ffea00',
            0.35,
            true,
          );
        }
        this.audio.playExplosion(1.1);
        this.feel.addTrauma(0.24, 0.42);

        // Big AoE blast damage to enemies (players can lure hordes onto mines!)
        const victims = this.enemyHash.queryRadius(h.x, h.y, blastRadius, this.sepQueryBuf, true);
        if (victims.length > 0) {
          if (!combatHost) combatHost = this.createCombatHost();
          for (let j = 0; j < victims.length; j++) {
            const e = victims[j];
            if (!e.alive) continue;
            const dmg = e.isBoss
              ? Math.min(260, e.maxHp * 0.04)
              : e.isElite
                ? Math.min(300, e.maxHp * 0.14)
                : Math.max(120, e.maxHp * 0.65);
            this.weaponSystem.applyHit(combatHost, e, {
              damage: dmg,
              weaponId: 'nova_field',
              synergy: 'blast',
              knockback: 260,
              sourceX: h.x,
              sourceY: h.y,
              isHeavy: true,
              isProc: true,
            });
          }
        }

        // Moderate damage to careless player caught in blast radius
        const pDist = Math.hypot(p.x - h.x, p.y - h.y);
        if (pDist <= h.radius * 1.45 + p.radius) {
          this.damagePlayer(16 * this.stageConfig.enemyDamageMultiplier, h.x, h.y);
          if (this.state !== 'playing') return;
        }
        continue;
      }

      // 2. Ready mine trigger check (player OR any enemy enters trigger zone)
      if (!h.isActive && !h.isTelegraphing && (h.cooldownTimer ?? 0) <= 0) {
        const pRad = h.radius + p.radius;
        const pdx = p.x - h.x;
        const pdy = p.y - h.y;
        let tripped = pdx * pdx + pdy * pdy <= pRad * pRad;

        if (!tripped) {
          const nearby = this.enemyHash.queryRadius(h.x, h.y, h.radius + 32, this.sepQueryBuf, false);
          for (let j = 0; j < nearby.length; j++) {
            const e = nearby[j];
            if (!e.alive || e.isObjectiveTarget) continue;
            const edx = e.x - h.x;
            const edy = e.y - h.y;
            const eRad = h.radius + e.radius;
            if (edx * edx + edy * edy <= eRad * eRad) {
              tripped = true;
              break;
            }
          }
        }

        if (tripped) {
          h.armedTimer = h.telegraphDuration || 0.75;
          h.isTelegraphing = true;
          h.triggered = false;
        }
      }
    }
  }

  private rebuildEnemyHash(): void {
    this.enemyHash.clear();
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (e.alive) this.enemyHash.insert(e);
    }
  }

  private separateEnemies(dt: number): void {
    const pushFactor = Math.min(1, dt * 10);
    for (let i = 0; i < this.enemies.length; i++) {
      const a = this.enemies[i];
      if (!a.alive || a.isObjectiveTarget) continue;
      const neighbors = this.enemyHash.queryRadius(a.x, a.y, a.radius * 2.1, this.sepQueryBuf, false);
      for (let j = 0; j < neighbors.length; j++) {
        const b = neighbors[j];
        if (b.id <= a.id || !b.alive || b.isObjectiveTarget) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const minDist = (a.radius + b.radius) * 0.92;
        const distSq = dx * dx + dy * dy;
        if (distSq > 0.0001 && distSq < minDist * minDist) {
          const dist = Math.sqrt(distSq);
          const overlap = (minDist - dist) * 0.5 * pushFactor;
          const nx = dx / dist;
          const ny = dy / dist;
          if (!a.isBoss) {
            a.x -= nx * overlap;
            a.y -= ny * overlap;
          }
          if (!b.isBoss) {
            b.x += nx * overlap;
            b.y += ny * overlap;
          }
        }
      }
    }
  }

  private cleanupDeadEnemies(): void {
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      if (!e.alive) {
        if (e.hp <= 0 && !e.isObjectiveTarget) {
          // Handle DoT / lava deaths that bypassed WeaponSystem.applyHit
        }
        const last = this.enemies.length - 1;
        if (i !== last) this.enemies[i] = this.enemies[last];
        this.enemies.pop();
      } else if (e.hp <= 0) {
        e.alive = false;
        this.handleEnemyKilled(e, 'hazard');
        const last = this.enemies.length - 1;
        if (i !== last) this.enemies[i] = this.enemies[last];
        this.enemies.pop();
      }
    }
  }

  private checkPlayerContactDamage(): void {
    const p = this.player;
    if (p.invulnTimer > 0) return;

    const touchers = this.enemyHash.queryRadius(p.x, p.y, p.radius + 36, this.sepQueryBuf, true);
    for (let i = 0; i < touchers.length; i++) {
      const e = touchers[i];
      if (!e.alive) continue;
      const dx = p.x - e.x;
      const dy = p.y - e.y;
      const rad = p.radius + e.radius * 0.85;
      if (dx * dx + dy * dy <= rad * rad) {
        this.damagePlayer(e.damage, e.x, e.y);
        return;
      }
    }
  }

  private damagePlayer(rawAmount: number, sourceX: number, sourceY: number): void {
    const p = this.player;
    if (p.invulnTimer > 0 || this.state !== 'playing') return;

    // Dodge check
    if (this.rng.chance(this.stats.dodgeRate)) {
      p.invulnTimer = 0.25;
      this.spawnDamageText(p.x, p.y - 26, '闪避!', '#38f9d7', false, 1.15);
      return;
    }

    const scaled = Math.max(1, (rawAmount - this.stats.armor) * this.stats.takenDamageMult);
    let remaining = Math.round(scaled);

    if (p.shield > 0) {
      const absorbed = Math.min(p.shield, remaining);
      p.shield -= absorbed;
      remaining -= absorbed;
    }

    p.invulnTimer = 0.42;
    p.hitFlash = 0.14;
    this.audio.playHurt();
    this.feel.addTrauma(0.4, 0.62);
    this.feel.addKick(p.x - sourceX, p.y - sourceY, 5.5);
    this.feel.triggerVignette('#ff1744', 0.52, 0.55);
    this.feel.hapticImpact('hurt');

    if (remaining > 0) {
      p.hp = Math.max(0, p.hp - remaining);
      this.spawnDamageText(p.x, p.y - 24, `-${remaining}`, '#ff3d57', true, 1.15);
    }

    if (p.hp <= 0) {
      this.endRun(false);
    }
  }

  private handleEnemyKilled(enemy: EnemyEntity, _killerWeapon: WeaponId | 'hazard' | 'ult'): void {
    this.kills += 1;
    this.killScoreRaw += enemy.scoreValue;

    if (enemy.isElite) this.eliteKills += 1;
    if (enemy.isBoss) {
      this.bossKills += 1;
      this.bossScoreRaw += enemy.scoreValue;
    }

    // Combo + 25x milestone haptic + Bloodlust legendary aspect
    const comboRes = this.feel.registerKill(1);
    if (comboRes.hit25Milestone) {
      this.feel.hapticImpact('combo');
      if (this.stats.aspects.has('bloodlust_combo')) {
        this.weaponSystem.legendaryProcCounts.bloodlust_combo += 1;
        this.player.bloodlustStacks = Math.min(5, this.player.bloodlustStacks + 1);
        const heal = this.player.maxHp * 0.02;
        this.player.hp = Math.min(this.player.maxHp, this.player.hp + heal);
        this.spawnDamageText(this.player.x, this.player.y - 32, '嗜血狂潮!', '#ff3d57', true, 1.25);
      }
    }

    // Life on kill
    if (this.stats.lifeOnKill > 0 && this.player.hp < this.player.maxHp) {
      this.player.hp = Math.min(this.player.maxHp, this.player.hp + this.stats.lifeOnKill);
    }

    // Overdrive charge fill
    if (!this.player.overdriveActive) {
      const chargeGain =
        (enemy.isBoss ? 35 : enemy.isElite ? 12 : 1.35) * this.stats.overdriveChargeMult;
      this.player.overdriveCharge = Math.min(100, this.player.overdriveCharge + chargeGain);
    }

    // Splitter spawns 2 fast children
    if (enemy.archetype === 'splitter' && !enemy.isSplitChild && this.enemies.length < 300) {
      for (let s = 0; s < 2; s++) {
        const ang = this.rng.range(0, Math.PI * 2);
        this.spawnEnemy(
          'swarmer',
          enemy.x + Math.cos(ang) * 18,
          enemy.y + Math.sin(ang) * 18,
          {
            hpScale: this.stageConfig.enemyHpMultiplier * 0.55,
            speedScale: this.stageConfig.enemySpeedMultiplier * 1.12,
            isSplitChild: true,
          },
        );
      }
    }

    // Drops
    if (enemy.isBoss) {
      this.feel.triggerSlowMo(0.24, 0.65);
      this.feel.triggerHitstop(0.085, true);
      this.feel.addTrauma(0.55, 0.75);
      this.feel.triggerFlash('#ffd54f', 0.45);
      this.feel.hapticImpact('boss_kill');
      this.audio.playExplosion(2.0);

      this.spawnPickup('chest', enemy.x, enemy.y, 1);
      for (let g = 0; g < 8; g++) {
        this.spawnPickup(
          'gold',
          enemy.x + this.rng.range(-48, 48),
          enemy.y + this.rng.range(-48, 48),
          18,
        );
      }
      if (enemy.isFinalBoss && this.stageConfig.mode === 'stage') {
        this.showBanner('🏆 OMEGA NEXUS 击破！防线胜利！');
        this.victoryDelayTimer = 1.25;
      }
    } else if (enemy.isElite) {
      this.feel.triggerHitstop(0.045, true);
      this.feel.addTrauma(0.35, 0.55);
      this.feel.hapticImpact('kill');
      this.audio.playExplosion(1.3);
      this.spawnPickup('chest', enemy.x, enemy.y, 1);
      this.spawnPickup('xp_large', enemy.x + 18, enemy.y, enemy.xpValue);
    } else if (!enemy.isObjectiveTarget) {
      const xpType: PickupType =
        enemy.xpValue >= 16 ? 'xp_large' : enemy.xpValue >= 10 ? 'xp_med' : 'xp_small';
      this.spawnPickup(xpType, enemy.x, enemy.y, enemy.xpValue);

      if (this.rng.chance(enemy.goldChance)) {
        this.spawnPickup('gold', enemy.x + this.rng.range(-10, 10), enemy.y + this.rng.range(-10, 10), 6);
      }

      // Rare special drops from regular mobs (halved so elites & objectives remain primary sources)
      const specialRoll = this.rng.next();
      if (specialRoll < 0.002) {
        this.spawnPickup('magnet', enemy.x, enemy.y, 1);
      } else if (specialRoll < 0.0034) {
        this.spawnPickup('nuke', enemy.x, enemy.y, 1);
      } else if (specialRoll < 0.0066) {
        this.spawnPickup('medkit', enemy.x, enemy.y, 0.25);
      }
    }
  }

  private computePlayerCombatPower(): number {
    let weaponLevelsSum = 0;
    let evolvedCount = 0;
    for (const w of this.weaponSystem.weapons.values()) {
      weaponLevelsSum += w.level;
      if (w.evolved) evolvedCount += 1;
    }
    const gearPowerScore = this.gearStats.powerScore ?? 0;
    return weaponLevelsSum + evolvedCount * 6 + gearPowerScore * 0.02;
  }

  private handleBossPhaseChange(boss: EnemyEntity, newPhase: 2 | 3): void {
    boss.bossPhase = newPhase;
    boss.phaseInvulnTimer = 1.0;
    boss.bossDmgWindowAccum = 0;
    boss.bossDmgWindowTimer = 0.25;
    boss.aiState = 'chase';
    boss.aiTimer = 1.1;
    boss.bossDashChainLeft = 0;

    // Dramatic expanding phase-break shockwave ring(s)
    this.weaponSystem.shockwaves.push({
      x: boss.x,
      y: boss.y,
      radius: boss.radius,
      maxRadius: 290,
      color: '#ff1744',
      lineWidth: 8,
      life: 0.48,
      maxLife: 0.48,
    });
    if (newPhase === 3) {
      this.weaponSystem.shockwaves.push({
        x: boss.x,
        y: boss.y,
        radius: boss.radius * 0.7,
        maxRadius: 340,
        color: '#ffea00',
        lineWidth: 6,
        life: 0.56,
        maxLife: 0.56,
      });
    }

    // Safely push player back out of melee danger zone without dealing damage
    const dx = this.player.x - boss.x;
    const dy = this.player.y - boss.y;
    const dist = Math.hypot(dx, dy) || 1;
    const safeDist = 250;
    if (dist < safeDist) {
      const push = (safeDist - dist) * 0.85;
      this.player.x += (dx / dist) * push;
      this.player.y += (dy / dist) * push;
      const arenaMax = this.stageConfig.arenaRadius - this.player.radius;
      const fromOrigin = Math.hypot(this.player.x, this.player.y);
      if (fromOrigin > arenaMax && fromOrigin > 0.001) {
        this.player.x = (this.player.x / fromOrigin) * arenaMax;
        this.player.y = (this.player.y / fromOrigin) * arenaMax;
      }
    }

    // Spawn 4 fast escort drones/chargers around the boss!
    const escortArch: EnemyArchetypeId = newPhase === 3 ? 'assassin' : 'charger';
    const hpScale = this.stageConfig.enemyHpMultiplier * (1 + this.elapsedSec / 65);
    const dmgScale = this.stageConfig.enemyDamageMultiplier * (1 + this.elapsedSec / 180);
    for (let i = 0; i < 4; i++) {
      const ang = (i / 4) * Math.PI * 2 + Math.PI * 0.25;
      this.spawnEnemy(
        escortArch,
        boss.x + Math.cos(ang) * (boss.radius + 54),
        boss.y + Math.sin(ang) * (boss.radius + 54),
        {
          hpScale: hpScale * 0.9,
          speedScale: this.stageConfig.enemySpeedMultiplier * 1.15,
          dmgScale,
        },
      );
    }

    this.audio.playBossWarning();
    this.audio.playExplosion(1.6);
    this.feel.triggerHitstop(0.055, true);
    this.feel.addTrauma(0.48, 0.7);
    this.feel.triggerFlash(newPhase === 3 ? '#ffea00' : '#ff1744', 0.36);
    this.feel.triggerVignette('#ff1744', 0.55, 0.58);
    this.feel.hapticImpact('boss_phase');

    this.showBanner(
      newPhase === 2
        ? '⚡ BOSS 护甲破损 · 狂暴二阶段！'
        : '☠ BOSS 终极过载 · 全力迎战！',
    );
    this.emitHudSnapshot();
  }

  public spawnEnemy(
    archetype: EnemyArchetypeId,
    x: number,
    y: number,
    overrides?: {
      hpScale?: number;
      speedScale?: number;
      dmgScale?: number;
      isFinalBoss?: boolean;
      isSplitChild?: boolean;
      nameOverride?: string;
    },
  ): EnemyEntity {
    const def = ENEMIES[archetype];
    let totalHpScale = overrides?.hpScale ?? 1;
    // Player-Power-Aware Boss & Mini-Boss HP scaling so high-power builds still get an epic duel
    if (archetype === 'boss' || archetype === 'mini_boss') {
      const combatPower = this.computePlayerCombatPower();
      const powerMult =
        archetype === 'boss'
          ? 1 + combatPower * 0.038
          : 1 + combatPower * 0.024;
      totalHpScale *= powerMult;
    }
    const hp = Math.max(8, Math.round(def.baseHp * totalHpScale));
    const isBoss = Boolean(def.isBoss);
    const isMiniBoss = archetype === 'mini_boss';
    const e: EnemyEntity = {
      id: this.nextEnemyId++,
      archetype,
      name: overrides?.nameOverride ?? def.name,
      x,
      y,
      vx: 0,
      vy: 0,
      knockVx: 0,
      knockVy: 0,
      radius: def.radius,
      hp,
      maxHp: hp,
      speed: def.baseSpeed * (overrides?.speedScale ?? 1),
      damage: Math.max(4, Math.round(def.baseDamage * (overrides?.dmgScale ?? 1))),
      xpValue: def.xpValue,
      scoreValue: def.scoreValue,
      goldChance: def.goldChance,
      knockbackResist: def.knockbackResist,
      color: def.color,
      coreColor: def.coreColor,
      isElite: Boolean(def.isElite),
      isBoss,
      isFinalBoss: Boolean(overrides?.isFinalBoss),
      isSplitChild: Boolean(overrides?.isSplitChild),
      isObjectiveTarget: false,
      hitFlash: 0,
      squashX: 1,
      squashY: 1,
      slowTimer: 0,
      freezeTimer: 0,
      shockTimer: 0,
      burnTimer: 0,
      burnDps: 0,
      vulnerableTimer: 0,
      aiTimer: isBoss ? 1.5 : this.rng.range(1.2, 2.4),
      aiState: 'chase',
      dashDirX: 0,
      dashDirY: 0,
      bossPhase: isBoss ? 1 : undefined,
      entranceShieldTimer: isBoss ? 1.3 : isMiniBoss ? 0.75 : undefined,
      phaseInvulnTimer: isBoss || isMiniBoss ? 0 : undefined,
      bossDmgWindowAccum: isBoss || isMiniBoss ? 0 : undefined,
      bossDmgWindowTimer: isBoss || isMiniBoss ? 0.25 : undefined,
      alive: true,
    };
    this.enemies.push(e);
    return e;
  }

  public spawnPickup(type: PickupType, x: number, y: number, value: number): void {
    // Merge oldest small XP gem if pickup count gets huge
    if (this.pickups.length >= 420 && type === 'xp_small') {
      const oldest = this.pickups.find((p) => p.active && p.type === 'xp_small');
      if (oldest) {
        oldest.value += value;
        oldest.type = 'xp_med';
        return;
      }
    }

    const pos = this.clampToArena(x, y, 55);
    const p = this.pickupPool.acquire();
    p.active = true;
    p.type = type;
    p.x = pos.x;
    p.y = pos.y;
    if (pos.clamped) {
      // Original drop point was outside arena - 55 -> bounce clearly inward toward (0, 0)!
      const inwardAng = Math.atan2(-pos.y, -pos.x) + this.rng.range(-0.45, 0.45);
      const spd = type === 'chest' ? 75 : this.rng.range(95, 145);
      p.vx = Math.cos(inwardAng) * spd;
      p.vy = Math.sin(inwardAng) * spd;
    } else {
      const ang = this.rng.range(0, Math.PI * 2);
      const spd = type === 'chest' ? 35 : this.rng.range(45, 95);
      p.vx = Math.cos(ang) * spd;
      p.vy = Math.sin(ang) * spd;
    }
    p.value = value;
    p.radius = type === 'chest' ? 18 : type === 'xp_small' ? 7 : 10;
    p.magnetized = false;
    p.bounceTime = 0;
    p.age = 0;
    this.pickups.push(p);
  }

  private updatePickups(dt: number): void {
    const p = this.player;
    const pickupRangeSq = this.stats.pickupRange * this.stats.pickupRange;

    this.deferLevelUpModal = true;
    try {
      for (let i = this.pickups.length - 1; i >= 0; i--) {
        const item = this.pickups[i];
        item.age += dt;

        // Initial pop bounce drag
        if (!item.magnetized) {
          item.x += item.vx * dt;
          item.y += item.vy * dt;
          const drag = Math.exp(-7 * dt);
          item.vx *= drag;
          item.vy *= drag;
        }

        let dx = p.x - item.x;
        let dy = p.y - item.y;
        let distSq = dx * dx + dy * dy;

        if (item.type !== 'chest' && !item.magnetized && distSq <= pickupRangeSq) {
          item.magnetized = true;
          item.bounceTime = 0.08; // Tiny outward recoil curve before vacuuming in!
          const dist = Math.sqrt(distSq) || 1;
          item.vx = -(dx / dist) * 140;
          item.vy = -(dy / dist) * 140;
        }

        if (item.magnetized) {
          if (item.bounceTime > 0) {
            item.bounceTime -= dt;
            item.x += item.vx * dt;
            item.y += item.vy * dt;
          } else {
            const dist = Math.sqrt(distSq) || 1;
            const pullSpeed = 540 + Math.min(360, item.age * 160);
            item.x += (dx / dist) * pullSpeed * dt;
            item.y += (dy / dist) * pullSpeed * dt;
          }
        }

        // Hard-clamp every active pickup strictly inside arenaRadius - 40 every tick
        const bound = this.clampToArena(item.x, item.y, 40);
        if (bound.clamped) {
          item.x = bound.x;
          item.y = bound.y;
          if (!item.magnetized) {
            const len = Math.hypot(item.x, item.y) || 1;
            const spd = Math.hypot(item.vx, item.vy) * 0.5;
            item.vx = -(item.x / len) * spd;
            item.vy = -(item.y / len) * spd;
          }
          dx = p.x - item.x;
          dy = p.y - item.y;
          distSq = dx * dx + dy * dy;
        }

        const collectDist = p.radius + item.radius + 8;
        if (distSq <= collectDist * collectDist) {
          this.collectPickup(item);
          const last = this.pickups.length - 1;
          if (i !== last) this.pickups[i] = this.pickups[last];
          this.pickups.pop();
          this.pickupPool.release(item);
          if (this.state !== 'playing') {
            break;
          }
        }
      }
    } finally {
      this.deferLevelUpModal = false;
    }
  }

  private collectPickup(item: PickupEntity): void {
    if (item.type === 'xp_small' || item.type === 'xp_med' || item.type === 'xp_large') {
      this.xpStreak += 1;
      this.xpStreakTimer = 0.85;
      this.audio.playXpPickup(this.xpStreak);
      this.grantXp(item.value * this.stats.xpMult);
    } else if (item.type === 'gold') {
      const gained = Math.round(item.value * this.stats.goldMult);
      this.goldEarned += gained;
      this.audio.playXpPickup(this.xpStreak + 2);
      this.spawnDamageText(this.player.x, this.player.y - 24, `+${gained}G`, '#ffd54f', false, 0.95);
    } else if (item.type === 'medkit') {
      const heal = Math.round(this.player.maxHp * item.value);
      this.player.hp = Math.min(this.player.maxHp, this.player.hp + heal);
      this.audio.playPickupSpecial();
      this.feel.hapticImpact('tick');
      this.spawnDamageText(this.player.x, this.player.y - 28, `+${heal} HP`, '#2cff88', true, 1.15);
    } else if (item.type === 'magnet') {
      this.audio.playPickupSpecial();
      this.feel.hapticImpact('combo');
      this.triggerMagnetVacuum();
      this.showBanner('🧲 磁力风暴！全图经验吸附！');
    } else if (item.type === 'nuke') {
      this.triggerEmpClear(this.player.x, this.player.y, 680, 240 * this.stats.damageMult);
      this.showBanner('☢ EMP 核爆清屏！');
    } else if (item.type === 'chest') {
      this.audio.playJackpot();
      this.feel.hapticImpact('jackpot');
      const reward = this.generateChestReward();
      this.openChestModal(reward);
    }
  }

  private triggerMagnetVacuum(): void {
    this.weaponSystem.shockwaves.push({
      x: this.player.x,
      y: this.player.y,
      radius: 16,
      maxRadius: 480,
      color: '#00f0ff',
      lineWidth: 4,
      life: 0.42,
      maxLife: 0.42,
    });
    for (let i = 0; i < this.pickups.length; i++) {
      const item = this.pickups[i];
      if (
        item.type === 'xp_small' ||
        item.type === 'xp_med' ||
        item.type === 'xp_large' ||
        item.type === 'gold'
      ) {
        item.magnetized = true;
        item.bounceTime = 0.05;
      }
    }
  }

  private triggerEmpClear(x: number, y: number, radius: number, damage: number): void {
    this.audio.playExplosion(1.8);
    this.feel.addTrauma(0.48, 0.68);
    this.feel.triggerHitstop(0.05, true);
    this.feel.triggerFlash('#00f0ff', 0.42);
    this.feel.hapticImpact('overdrive');
    this.enemyBullets.length = 0;

    this.weaponSystem.shockwaves.push({
      x,
      y,
      radius: 20,
      maxRadius: radius,
      color: '#00f0ff',
      lineWidth: 8,
      life: 0.46,
      maxLife: 0.46,
    });

    const host = this.createCombatHost();
    const victims = this.enemyHash.queryRadius(x, y, radius, [], true);
    for (const e of victims) {
      if (!e.alive) continue;
      this.weaponSystem.applyHit(host, e, {
        damage: e.isBoss
          ? damage * 0.65
          : e.isElite
            ? damage * 1.15
            : Math.max(damage, e.hp + 10),
        weaponId: 'nova_field',
        synergy: 'void',
        knockback: 380,
        sourceX: x,
        sourceY: y,
        isHeavy: true,
        isProc: true,
      });
    }
  }

  private grantXp(amount: number): void {
    this.player.xp += amount;
    while (this.player.xp >= this.player.xpToNext) {
      this.player.xp -= this.player.xpToNext;
      this.player.level += 1;
      this.player.xpToNext = Math.round(
        14 + this.player.level * 12 + this.player.level * this.player.level * 2.4,
      );
      this.pendingLevelUps += 1;
    }
    if (
      !this.deferLevelUpModal &&
      this.state === 'playing' &&
      this.pendingLevelUps > 0 &&
      this.upgradeModalCooldown <= 0
    ) {
      this.openLevelUpModal();
    }
  }

  private openLevelUpModal(): void {
    if (this.pendingLevelUps <= 0) return;
    this.pendingLevelUps -= 1;
    const batchedLevels = 1 + this.pendingLevelUps;
    this.input.reset();
    this.audio.playLevelUp();
    this.feel.triggerFlash('#00f0ff', 0.22);
    const choices = this.generateUpgradeChoices(3);
    for (let i = 0; i < choices.length; i++) {
      choices[i].batchedLevels = batchedLevels;
    }
    this.pendingUpgrades = choices;
    this.setState('levelup');
    this.emitHudSnapshot();
    this.callbacks.onLevelUp?.(choices);
  }

  private openChestModal(reward: ChestReward): void {
    this.input.reset();
    this.pendingChest = reward;
    this.setState('chest');
    this.emitHudSnapshot();
    this.callbacks.onChestOpen?.(reward);
  }

  private updateParticlesAndTexts(dt: number): void {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i];
      pt.life -= dt;
      if (pt.life <= 0) {
        const last = this.particles.length - 1;
        if (i !== last) this.particles[i] = this.particles[last];
        this.particles.pop();
        this.particlePool.release(pt);
        continue;
      }
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      const d = Math.exp(-pt.drag * dt);
      pt.vx *= d;
      pt.vy *= d;
    }

    for (let i = this.damageTexts.length - 1; i >= 0; i--) {
      const d = this.damageTexts[i];
      d.life -= dt;
      if (d.life <= 0) {
        const last = this.damageTexts.length - 1;
        if (i !== last) this.damageTexts[i] = this.damageTexts[last];
        this.damageTexts.pop();
        this.damageTextPool.release(d);
        continue;
      }
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.vy += 45 * dt;
    }
  }

  private spawnParticle(
    x: number,
    y: number,
    vx: number,
    vy: number,
    size: number,
    color: string,
    life: number,
    glow = true,
  ): void {
    if (this.particles.length >= MAX_PARTICLES) return;
    // Trim minor hit sparks when particles are dense so monsters stay unobstructed
    if (this.particles.length > 55 && size < 3.8) return;
    const pt = this.particlePool.acquire();
    pt.active = true;
    pt.x = x;
    pt.y = y;
    pt.vx = vx;
    pt.vy = vy;
    pt.size = size;
    pt.color = color;
    pt.life = life;
    pt.maxLife = life;
    pt.drag = 4.2;
    pt.glow = glow;
    this.particles.push(pt);
  }

  private spawnDamageText(
    x: number,
    y: number,
    text: string,
    color: string,
    isCrit = false,
    scale = 1,
  ): void {
    if (this.damageTextMode === 'off') return;

    const numericAmount = !isCrit && /^\d+$/.test(text) ? Number(text) : undefined;

    // Spatial coalescing: merge nearby active non-crit numeric hits within 40px
    if (!isCrit && numericAmount !== undefined) {
      for (let i = this.damageTexts.length - 1; i >= 0; i--) {
        const existing = this.damageTexts[i];
        if (!existing.active || existing.isCrit || existing.value === undefined) continue;
        const dx = existing.x - x;
        const dy = existing.y - y;
        if (dx * dx + dy * dy <= 40 * 40) {
          existing.value += numericAmount;
          existing.text = `${existing.value}`;
          existing.scale = Math.min(1.22, Math.max(existing.scale, 1.12));
          existing.life = Math.min(existing.maxLife, existing.life + 0.14);
          existing.x = existing.x * 0.7 + x * 0.3;
          existing.y = Math.min(existing.y, y);
          return;
        }
      }
    }

    // Suppress small non-crit hits when dense so crits & boss hits stay legible
    if (this.damageTexts.length >= 6 && !isCrit && scale <= 1.05) {
      return;
    }
    if (this.damageTexts.length >= MAX_DAMAGE_TEXTS) {
      const nonCritIdx = this.damageTexts.findIndex((item) => !item.isCrit);
      const evictIdx = nonCritIdx >= 0 ? nonCritIdx : 0;
      const [recycled] = this.damageTexts.splice(evictIdx, 1);
      this.damageTextPool.release(recycled);
    }
    const d = this.damageTextPool.acquire();
    d.active = true;
    d.x = x + this.rng.range(-8, 8);
    d.y = y;
    d.vx = this.rng.range(-16, 16);
    d.vy = isCrit ? -92 : -72;
    d.text = text;
    d.color = color;
    d.scale = scale;
    d.life = isCrit ? 0.62 : 0.46;
    d.maxLife = d.life;
    d.isCrit = isCrit;
    d.value = numericAmount;
    this.damageTexts.push(d);
  }

  private rollCardRarity(): RarityId {
    const mf = this.stats.magicFindPct;
    const roll = this.rng.next();
    if (roll < 0.02 + mf * 0.035) return 'legendary';
    if (roll < 0.08 + mf * 0.06) return 'epic';
    if (roll < 0.24 + mf * 0.09) return 'rare';
    if (roll < 0.56) return 'uncommon';
    return 'common';
  }

  private rollCardBonusAffix(
    rarity: RarityId,
    kind: 'weapon' | 'passive',
  ): UpgradeBonusAffix | undefined {
    if (rarity === 'common' || rarity === 'uncommon') return undefined;
    if (rarity === 'legendary') {
      return kind === 'weapon'
        ? { label: '附加：弹道数量 +1', stat: 'projectiles', value: 1 }
        : { label: '附加：暴击伤害 +25%', stat: 'critDamage', value: 0.25 };
    }
    if (rarity === 'epic') {
      const epicPool: UpgradeBonusAffix[] = [
        { label: '附加：暴击伤害 +20%', stat: 'critDamage', value: 0.2 },
        { label: '附加：全伤害 +10%', stat: 'damagePct', value: 0.1 },
        { label: '附加：攻击附带感电', stat: 'shock', value: 1 },
      ];
      return this.rng.pick(epicPool);
    }
    const rarePool: UpgradeBonusAffix[] = [
      { label: '附加：范围 +10%', stat: 'areaPct', value: 0.1 },
      { label: '附加：冷却 -4%', stat: 'cooldownPct', value: 0.04 },
      { label: '附加：恢复 15% 生命', stat: 'healPct', value: 0.15 },
    ];
    return this.rng.pick(rarePool);
  }

  private getPassiveEvolutionHint(pid: PassiveId): string | undefined {
    const matches = WEAPON_IDS.filter((wid) => WEAPONS[wid].evolutionPassive === pid);
    if (matches.length === 0) return undefined;
    const names = matches.map((wid) => `${WEAPONS[wid].name}→${WEAPONS[wid].evolvedName}`).join(' / ');
    return `⚡ 进化羁绊：${names}`;
  }

  private getTotalScoreMultiplier(): number {
    return this.stageConfig.scoreMultiplier * (1 + this.stats.scoreBonusPct);
  }

  private recomputeScore(): void {
    const survivalRaw = this.elapsedSec * 14;
    const comboRaw = this.feel.maxCombo * 12;
    const rawTotal =
      this.killScoreRaw + survivalRaw + comboRaw + this.objectiveScoreRaw + this.bossScoreRaw;
    const nextScore = Math.max(0, Math.round(rawTotal * this.getTotalScoreMultiplier()));
    this.score = Number.isFinite(nextScore) ? nextScore : this.score;
  }

  private buildWeaponHud(): WeaponSlotHud[] {
    const out: WeaponSlotHud[] = [];
    for (const w of this.weaponSystem.weapons.values()) {
      const def = WEAPONS[w.id];
      out.push({
        id: w.id,
        name: w.evolved ? def.evolvedName : def.name,
        icon: def.icon,
        color: w.evolved ? '#ffd54f' : def.color,
        level: w.level,
        evolved: w.evolved,
        synergy: def.synergy,
        damageDealt: Math.round(w.damageDealt),
      });
    }
    return out;
  }

  private buildPassiveHud(): PassiveSlotHud[] {
    const out: PassiveSlotHud[] = [];
    for (const [pid, level] of this.weaponSystem.passives) {
      const def = PASSIVES[pid];
      out.push({
        id: pid,
        name: def.name,
        icon: def.icon,
        color: def.color,
        level,
      });
    }
    return out;
  }

  private createCombatHost(): CombatHost {
    return {
      player: this.player,
      stats: this.stats,
      enemies: this.enemies,
      enemyHash: this.enemyHash,
      enemyBullets: this.enemyBullets,
      rng: this.rng,
      audio: this.audio,
      feel: this.feel,
      spawnParticle: (x, y, vx, vy, size, color, life, glow) =>
        this.spawnParticle(x, y, vx, vy, size, color, life, glow),
      spawnDamageText: (x, y, text, color, isCrit, scale) =>
        this.spawnDamageText(x, y, text, color, isCrit, scale),
      onEnemyKilled: (enemy, weapon) => this.handleEnemyKilled(enemy, weapon),
      onBossPhaseChange: (enemy, newPhase) => this.handleBossPhaseChange(enemy, newPhase),
      triggerEmpClear: (x, y, radius, damage) => this.triggerEmpClear(x, y, radius, damage),
      getParticleCount: () => this.particles.length,
    };
  }

  private createWaveHost(): WaveDirectorHost {
    return {
      player: this.player,
      stageConfig: this.stageConfig,
      biomeShiftCount: this.biomeShiftCount,
      enemies: this.enemies,
      enemyBullets: this.enemyBullets,
      bossTelegraphs: this.bossTelegraphs,
      laserBeams: this.weaponSystem.laserBeams,
      shockwaves: this.weaponSystem.shockwaves,
      rng: this.rng,
      spawnEnemy: (arch, x, y, ov) => this.spawnEnemy(arch, x, y, ov),
      spawnEnemyBullet: (x, y, vx, vy, damage, color, radius = 6, options) => {
        if (this.enemyBullets.length >= 190) return;
        this.enemyBullets.push({
          active: true,
          x,
          y,
          vx,
          vy,
          radius,
          damage,
          color,
          life: options?.life ?? 4.0,
          homing: options?.homing,
          homingLife: options?.homing ? 2.2 : undefined,
        });
      },
      showBanner: (text) => this.showBanner(text),
      onBossWarning: () => {
        this.audio.playBossWarning();
        this.feel.addTrauma(0.38, 0.58);
        this.feel.triggerVignette('#ff1744', 0.48, 0.5);
        this.feel.hapticImpact('boss_warn');
      },
      onBossSlam: () => {
        this.audio.playExplosion(1.35);
        this.feel.addTrauma(0.42, 0.62);
        this.feel.hapticImpact('kill');
      },
      onBossPhaseChange: (enemy, newPhase) => this.handleBossPhaseChange(enemy, newPhase),
      onDamagePlayer: (amt, sx, sy) => this.damagePlayer(amt, sx, sy),
    };
  }

  private showBanner(text: string): void {
    this.bannerText = text;
    this.bannerTimer = 3.2;
    this.callbacks.onBanner?.(text);
  }

  private setState(next: GameState): void {
    if (this.state === next) return;
    this.state = next;
    this.callbacks.onStateChange?.(next);
  }

  private emitHudSnapshot(): void {
    this.callbacks.onHudUpdate?.(this.getHudSnapshot());
  }

  private startLoop(): void {
    this.stopLoop();
    this.lastFrameMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const tick = (nowMs: number) => {
      const dt = Math.max(0, Math.min(0.05, (nowMs - this.lastFrameMs) / 1000));
      this.lastFrameMs = nowMs;

      this.fpsAccum += dt;
      this.fpsFrames += 1;
      if (this.fpsAccum >= 0.5) {
        this.fps = Math.round(this.fpsFrames / this.fpsAccum);
        this.fpsAccum = 0;
        this.fpsFrames = 0;
      }

      if (this.state === 'playing') {
        this.step(dt);
      }
      if (this.state !== 'menu') {
        this.render();
      }
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private stopLoop(): void {
    if (this.rafId !== null && typeof cancelAnimationFrame !== 'undefined') {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }
}
