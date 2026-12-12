import {
  BIOME_IDS,
  MUTATOR_IDS,
  MUTATORS,
} from '../data/catalog';
import { createRandomSeedCode, hashSeed, SeededRng } from '../core/Rng';
import type {
  BiomeId,
  GameMode,
  MutatorId,
  StageConfig,
  StageHazard,
  StageObjective,
  StageObjectiveType,
} from '../types';

export const STAGE_DURATION_SEC = 300;
export const ENDLESS_SHIFT_INTERVAL_SEC = 90;
export const DEFAULT_ARENA_RADIUS = 1600;

export interface StageGenerateOptions {
  seed?: string;
  mode?: GameMode;
  tier?: number;
  biome?: BiomeId;
  mutators?: MutatorId[];
}

export function rerollStageSeed(): string {
  return createRandomSeedCode(6);
}

function createHazard(
  id: string,
  biome: BiomeId,
  type: StageHazard['type'],
  x: number,
  y: number,
  rng: SeededRng,
): StageHazard {
  switch (type) {
    case 'energy_pillar':
      return {
        id,
        type,
        biome,
        x,
        y,
        radius: rng.range(24, 34),
        angle: 0,
        phase: 0,
        cycleDuration: 0,
        activeDuration: 0,
        telegraphDuration: 0,
        isActive: true,
        isTelegraphing: false,
      };
    case 'lava_fissure':
      return {
        id,
        type,
        biome,
        x,
        y,
        radius: rng.range(72, 108),
        angle: rng.range(0, Math.PI * 2),
        phase: rng.range(0, 7.5),
        cycleDuration: 7.5,
        telegraphDuration: 1.5,
        activeDuration: 3.0,
        isActive: false,
        isTelegraphing: false,
      };
    case 'cryo_boost':
      return {
        id,
        type,
        biome,
        x,
        y,
        radius: rng.range(76, 98),
        angle: rng.range(0, Math.PI * 2),
        phase: 0,
        cycleDuration: 0,
        telegraphDuration: 0,
        activeDuration: 0,
        isActive: true,
        isTelegraphing: false,
      };
    case 'cryo_slow':
      return {
        id,
        type,
        biome,
        x,
        y,
        radius: rng.range(88, 120),
        angle: 0,
        phase: 0,
        cycleDuration: 0,
        telegraphDuration: 0,
        activeDuration: 0,
        isActive: true,
        isTelegraphing: false,
      };
    case 'void_vortex':
      return {
        id,
        type,
        biome,
        x,
        y,
        radius: rng.range(125, 160),
        angle: 0,
        phase: rng.range(0, 9.0),
        cycleDuration: 9.0,
        telegraphDuration: 1.4,
        activeDuration: 4.2,
        isActive: false,
        isTelegraphing: false,
      };
    case 'overclock_ring':
      return {
        id,
        type,
        biome,
        x,
        y,
        radius: rng.range(78, 104),
        angle: 0,
        phase: 0,
        cycleDuration: 0,
        telegraphDuration: 0,
        activeDuration: 0,
        isActive: true,
        isTelegraphing: false,
      };
  }
}

export function generateHazardsForBiome(
  biome: BiomeId,
  rng: SeededRng,
  arenaRadius = DEFAULT_ARENA_RADIUS,
  centerX = 0,
  centerY = 0,
): StageHazard[] {
  const hazards: StageHazard[] = [];
  const safeOriginRadius = 185;
  const maxSpawnRadius = Math.max(520, arenaRadius * 0.78);

  const plan: Array<{ type: StageHazard['type']; count: number }> =
    biome === 'neon_ruins'
      ? [{ type: 'energy_pillar', count: 14 }]
      : biome === 'plasma_reactor'
        ? [
            { type: 'lava_fissure', count: 10 },
            { type: 'energy_pillar', count: 5 },
          ]
        : biome === 'cryo_datastream'
          ? [
              { type: 'cryo_boost', count: 7 },
              { type: 'cryo_slow', count: 7 },
            ]
          : [
              { type: 'void_vortex', count: 6 },
              { type: 'overclock_ring', count: 6 },
            ];

  let idx = 0;
  for (const group of plan) {
    for (let i = 0; i < group.count; i++) {
      let x = centerX;
      let y = centerY;
      for (let attempt = 0; attempt < 18; attempt++) {
        const angle = rng.range(0, Math.PI * 2);
        const dist = Math.sqrt(rng.next()) * (maxSpawnRadius - safeOriginRadius) + safeOriginRadius;
        const cx = centerX + Math.cos(angle) * dist;
        const cy = centerY + Math.sin(angle) * dist;
        const tooClose = hazards.some((h) => {
          const dx = h.x - cx;
          const dy = h.y - cy;
          return dx * dx + dy * dy < (h.radius + 110) * (h.radius + 110);
        });
        x = cx;
        y = cy;
        if (!tooClose) break;
      }
      idx += 1;
      const hazard = createHazard(
        `hz_${biome}_${idx}`,
        biome,
        group.type,
        Math.round(x),
        Math.round(y),
        rng,
      );
      updateSingleHazardState(hazard);
      hazards.push(hazard);
    }
  }

  return hazards;
}

function updateSingleHazardState(h: StageHazard): void {
  if (h.cycleDuration <= 0) {
    h.isActive = true;
    h.isTelegraphing = false;
    return;
  }
  const t = ((h.phase % h.cycleDuration) + h.cycleDuration) % h.cycleDuration;
  const activeStart = h.cycleDuration - h.activeDuration;
  const telegraphStart = Math.max(0, activeStart - h.telegraphDuration);
  h.isActive = t >= activeStart;
  h.isTelegraphing = !h.isActive && t >= telegraphStart;
}

export function updateHazards(hazards: StageHazard[], dt: number): void {
  for (let i = 0; i < hazards.length; i++) {
    const h = hazards[i];
    if (h.cycleDuration > 0) {
      h.phase = (h.phase + dt) % h.cycleDuration;
      updateSingleHazardState(h);
    }
    if (h.type === 'void_vortex' && h.isActive) {
      h.angle = (h.angle + dt * 2.4) % (Math.PI * 2);
    }
  }
}

export function computeStageMultipliers(
  tier: number,
  mode: GameMode,
  mutators: readonly MutatorId[],
  biomeShiftCount = 0,
): {
  scoreMultiplier: number;
  enemyHpMultiplier: number;
  enemyDamageMultiplier: number;
  enemySpeedMultiplier: number;
  spawnRateMultiplier: number;
  goldMultiplier: number;
  magicFindBonus: number;
} {
  const clampedTier = Math.max(1, Math.min(5, tier));
  let scoreMultiplier = 1 + (clampedTier - 1) * 0.25 + (mode === 'endless' ? 0.15 : 0);
  let enemyHpMultiplier = 1 + (clampedTier - 1) * 0.38;
  let enemyDamageMultiplier = 1 + (clampedTier - 1) * 0.22;
  let enemySpeedMultiplier = 1 + (clampedTier - 1) * 0.05;
  let spawnRateMultiplier = 1 + (clampedTier - 1) * 0.14;
  let goldMultiplier = 1 + (clampedTier - 1) * 0.2;
  let magicFindBonus = (clampedTier - 1) * 0.15;

  if (mode === 'endless' && biomeShiftCount > 0) {
    scoreMultiplier += biomeShiftCount * 0.2;
    enemyHpMultiplier *= Math.pow(1.28, biomeShiftCount);
    enemyDamageMultiplier *= Math.pow(1.12, biomeShiftCount);
    spawnRateMultiplier *= 1 + biomeShiftCount * 0.12;
    magicFindBonus += biomeShiftCount * 0.1;
  }

  for (const id of mutators) {
    const def = MUTATORS[id];
    if (!def) continue;
    scoreMultiplier += def.scoreBonusPct;
    const m = def.modifiers;
    if (m.enemyHpPct) enemyHpMultiplier *= Math.max(0.4, 1 + m.enemyHpPct);
    if (m.enemyDamagePct) enemyDamageMultiplier *= Math.max(0.5, 1 + m.enemyDamagePct);
    if (m.enemySpeedPct) enemySpeedMultiplier *= Math.max(0.6, 1 + m.enemySpeedPct);
    if (m.spawnRatePct) spawnRateMultiplier *= Math.max(0.5, 1 + m.spawnRatePct);
    if (m.goldGainPct) goldMultiplier += m.goldGainPct;
    if (m.magicFindBonus) magicFindBonus += m.magicFindBonus;
  }

  return {
    scoreMultiplier: Math.round(scoreMultiplier * 100) / 100,
    enemyHpMultiplier: Math.round(enemyHpMultiplier * 100) / 100,
    enemyDamageMultiplier: Math.round(enemyDamageMultiplier * 100) / 100,
    enemySpeedMultiplier: Math.round(enemySpeedMultiplier * 100) / 100,
    spawnRateMultiplier: Math.round(spawnRateMultiplier * 100) / 100,
    goldMultiplier: Math.round(goldMultiplier * 100) / 100,
    magicFindBonus: Math.round(magicFindBonus * 100) / 100,
  };
}

export function generateStageConfig(
  options: StageGenerateOptions = {},
): StageConfig {
  const mode: GameMode = options.mode ?? 'stage';
  const tier = Math.max(1, Math.min(5, Math.floor(options.tier ?? 1)));
  const seed = (options.seed?.trim().toUpperCase() || rerollStageSeed()).slice(0, 24);
  const numericSeed = hashSeed(`${seed}:${mode}:${tier}`);
  const rng = new SeededRng(numericSeed);

  const biome: BiomeId = options.biome ?? rng.pick(BIOME_IDS);

  let mutators: MutatorId[];
  if (options.mutators && options.mutators.length > 0) {
    mutators = Array.from(new Set(options.mutators));
  } else {
    const count = mode === 'endless' || tier >= 3 ? 2 : 1;
    mutators = rng.shuffle(MUTATOR_IDS).slice(0, count);
  }

  const mults = computeStageMultipliers(tier, mode, mutators, 0);
  const hazards = generateHazardsForBiome(biome, rng.fork('hazards'), DEFAULT_ARENA_RADIUS);

  return {
    seed,
    numericSeed,
    mode,
    tier,
    biome,
    mutators,
    ...mults,
    durationSec: mode === 'stage' ? STAGE_DURATION_SEC : 0,
    arenaRadius: DEFAULT_ARENA_RADIUS,
    hazards,
  };
}

export interface EndlessShiftResult {
  biome: BiomeId;
  addedMutator: MutatorId | null;
  mutators: MutatorId[];
  hazards: StageHazard[];
  scoreMultiplier: number;
  enemyHpMultiplier: number;
  enemyDamageMultiplier: number;
  enemySpeedMultiplier: number;
  spawnRateMultiplier: number;
  goldMultiplier: number;
  magicFindBonus: number;
}

/**
 * Triggers an Endless Mode 90s spatial warp: rotates to a new biome, optionally stacks
 * a new mutator (up to 4), escalates multipliers, and generates fresh hazards around the player.
 */
export function shiftEndlessBiome(
  config: StageConfig,
  shiftIndex: number,
  playerX = 0,
  playerY = 0,
): EndlessShiftResult {
  const rng = new SeededRng(hashSeed(`${config.seed}:shift:${shiftIndex}`));
  const otherBiomes = BIOME_IDS.filter((b) => b !== config.biome);
  const nextBiome = rng.pick(otherBiomes);

  const mutators = config.mutators.slice();
  let addedMutator: MutatorId | null = null;
  if (mutators.length < 4) {
    const unused = MUTATOR_IDS.filter((m) => !mutators.includes(m));
    if (unused.length > 0) {
      addedMutator = rng.pick(unused);
      mutators.push(addedMutator);
    }
  }

  const mults = computeStageMultipliers(
    config.tier,
    'endless',
    mutators,
    shiftIndex,
  );
  const hazards = generateHazardsForBiome(
    nextBiome,
    rng.fork('hazards'),
    config.arenaRadius,
    playerX,
    playerY,
  );

  return {
    biome: nextBiome,
    addedMutator,
    mutators,
    hazards,
    ...mults,
  };
}

export interface SpawnObjectiveOptions {
  rng?: SeededRng;
  playerX: number;
  playerY: number;
  tier: number;
  elapsedSec: number;
  index: number;
  type?: StageObjectiveType;
}

export function spawnStageObjective(options: SpawnObjectiveOptions): StageObjective {
  const rng = options.rng ?? new SeededRng();
  const types: StageObjectiveType[] = [
    'capture_beacon',
    'destroy_hive',
    'hunt_golden',
  ];
  const type = options.type ?? rng.pick(types);

  const angle = rng.range(0, Math.PI * 2);
  const dist = rng.range(340, 520);
  const x = Math.round(options.playerX + Math.cos(angle) * dist);
  const y = Math.round(options.playerY + Math.sin(angle) * dist);
  const scale = 1 + (options.tier - 1) * 0.35 + options.elapsedSec / 240;

  if (type === 'capture_beacon') {
    return {
      id: `obj_${options.index}_${type}`,
      type,
      title: '占领能量信标',
      description: '站在霓虹信标圈内充能至 100%，立即触发高额积分与磁暴奖励！',
      x,
      y,
      radius: 95,
      progress: 0,
      timeRemaining: 32,
      maxTime: 32,
      completed: false,
      failed: false,
      rewardScore: Math.round(1200 * scale),
      rewardGold: Math.round(90 * scale),
    };
  }

  if (type === 'destroy_hive') {
    const maxHp = Math.round(480 * scale);
    return {
      id: `obj_${options.index}_${type}`,
      type,
      title: '摧毁虫巢核心',
      description: '限时击破变异虫巢节点，掉落巨量积分与补给箱！',
      x,
      y,
      radius: 34,
      progress: 0,
      timeRemaining: 35,
      maxTime: 35,
      hp: maxHp,
      maxHp,
      completed: false,
      failed: false,
      rewardScore: Math.round(1500 * scale),
      rewardGold: Math.round(120 * scale),
    };
  }

  const runnerHp = Math.round(360 * scale);
  return {
    id: `obj_${options.index}_${type}`,
    type: 'hunt_golden',
    title: '猎杀黄金逃逸者',
    description: '追击高速逃窜的黄金矩阵体，截杀后爆出海量金币与 EMP！',
    x,
    y,
    radius: 24,
    progress: 0,
    timeRemaining: 28,
    maxTime: 28,
    hp: runnerHp,
    maxHp: runnerHp,
    completed: false,
    failed: false,
    rewardScore: Math.round(1800 * scale),
    rewardGold: Math.round(160 * scale),
  };
}
