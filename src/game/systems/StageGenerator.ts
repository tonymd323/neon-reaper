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

export const STAGE_DURATION_SEC = 180;
export const ENDLESS_SHIFT_INTERVAL_SEC = 75;
export const DEFAULT_ARENA_RADIUS = 2800;

export interface TierMeta {
  tier: number;
  name: string;
  enemyHp: number;
  enemyDmg: number;
  enemySpd: number;
  spawnRate: number;
  gold: number;
  score: number;
  magicFindBonus: number;
}

export const TIER_META: Record<number, TierMeta> = {
  1: {
    tier: 1,
    name: '新兵',
    enemyHp: 1.0,
    enemyDmg: 1.0,
    enemySpd: 1.0,
    spawnRate: 1.0,
    gold: 1.0,
    score: 1.0,
    magicFindBonus: 0,
  },
  2: {
    tier: 2,
    name: '精锐',
    enemyHp: 1.65,
    enemyDmg: 1.35,
    enemySpd: 1.07,
    spawnRate: 1.2,
    gold: 1.45,
    score: 1.45,
    magicFindBonus: 0.15,
  },
  3: {
    tier: 3,
    name: '噩梦',
    enemyHp: 2.7,
    enemyDmg: 1.75,
    enemySpd: 1.14,
    spawnRate: 1.38,
    gold: 2.05,
    score: 2.05,
    magicFindBonus: 0.35,
  },
  4: {
    tier: 4,
    name: '炼狱',
    enemyHp: 4.3,
    enemyDmg: 2.25,
    enemySpd: 1.21,
    spawnRate: 1.56,
    gold: 2.85,
    score: 2.85,
    magicFindBonus: 0.6,
  },
  5: {
    tier: 5,
    name: '深渊',
    enemyHp: 6.8,
    enemyDmg: 2.9,
    enemySpd: 1.28,
    spawnRate: 1.75,
    gold: 4.0,
    score: 4.0,
    magicFindBonus: 0.9,
  },
};

export function getTierMeta(tier: number): TierMeta {
  const clamped = Math.max(1, Math.min(5, Math.floor(tier)));
  return TIER_META[clamped];
}

function clampPointToRadius(
  x: number,
  y: number,
  maxRadius: number,
): { x: number; y: number } {
  const safeR = Math.max(40, maxRadius);
  const d = Math.hypot(x, y);
  if (d > safeR && d > 0.001) {
    const s = safeR / d;
    return { x: x * s, y: y * s };
  }
  return { x, y };
}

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
    case 'plasma_mine':
      return {
        id,
        type,
        biome,
        x,
        y,
        radius: rng.range(54, 62),
        angle: rng.range(0, Math.PI * 2),
        phase: 0,
        cycleDuration: 0,
        telegraphDuration: 0.75,
        activeDuration: 0.35,
        isActive: false,
        isTelegraphing: false,
        armedTimer: 0,
        cooldownTimer: 0,
        triggered: false,
      };
    case 'laser_gate':
      return {
        id,
        type,
        biome,
        x,
        y,
        radius: rng.range(96, 116),
        angle: rng.range(0, Math.PI * 2),
        phase: rng.range(0, 7.2),
        cycleDuration: 7.2,
        telegraphDuration: 1.3,
        activeDuration: 2.6,
        isActive: false,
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
  const safeOriginRadius = 210;
  const maxSpawnRadius = Math.max(640, arenaRadius * 0.84);
  const arenaClampRadius = Math.max(240, arenaRadius - 150);

  const plan: Array<{ type: StageHazard['type']; count: number }> =
    biome === 'neon_ruins'
      ? [
          { type: 'energy_pillar', count: 14 },
          { type: 'plasma_mine', count: 10 },
          { type: 'laser_gate', count: 8 },
        ]
      : biome === 'plasma_reactor'
        ? [
            { type: 'lava_fissure', count: 14 },
            { type: 'energy_pillar', count: 6 },
            { type: 'plasma_mine', count: 8 },
            { type: 'laser_gate', count: 6 },
          ]
        : biome === 'cryo_datastream'
          ? [
              { type: 'cryo_boost', count: 9 },
              { type: 'cryo_slow', count: 9 },
              { type: 'plasma_mine', count: 8 },
              { type: 'laser_gate', count: 6 },
            ]
          : [
              { type: 'void_vortex', count: 8 },
              { type: 'overclock_ring', count: 8 },
              { type: 'plasma_mine', count: 8 },
              { type: 'laser_gate', count: 6 },
            ];

  let idx = 0;
  for (const group of plan) {
    for (let i = 0; i < group.count; i++) {
      let x = centerX;
      let y = centerY;
      for (let attempt = 0; attempt < 18; attempt++) {
        const angle = rng.range(0, Math.PI * 2);
        const dist = Math.sqrt(rng.next()) * (maxSpawnRadius - safeOriginRadius) + safeOriginRadius;
        const clamped = clampPointToRadius(
          centerX + Math.cos(angle) * dist,
          centerY + Math.sin(angle) * dist,
          arenaClampRadius,
        );
        const cx = clamped.x;
        const cy = clamped.y;
        const distToCenter = Math.hypot(cx - centerX, cy - centerY);
        if (distToCenter < safeOriginRadius * 0.85) continue;
        const tooClose = hazards.some((h) => {
          const dx = h.x - cx;
          const dy = h.y - cy;
          return dx * dx + dy * dy < (h.radius + 115) * (h.radius + 115);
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

const MAX_TOTAL_HAZARDS = 48;

export function spawnMidRunTraps(
  hazards: StageHazard[],
  biome: BiomeId,
  playerX: number,
  playerY: number,
  arenaRadius: number,
  rng: SeededRng,
  count = 3,
): StageHazard[] {
  const added: StageHazard[] = [];
  if (hazards.length >= MAX_TOTAL_HAZARDS || count <= 0) return added;

  const trapPool: StageHazard['type'][] =
    biome === 'plasma_reactor'
      ? ['plasma_mine', 'plasma_mine', 'laser_gate', 'lava_fissure']
      : biome === 'void_singularity'
        ? ['plasma_mine', 'laser_gate', 'laser_gate', 'void_vortex']
        : biome === 'cryo_datastream'
          ? ['plasma_mine', 'plasma_mine', 'laser_gate', 'cryo_slow']
          : ['plasma_mine', 'plasma_mine', 'laser_gate', 'laser_gate'];

  const clampR = Math.max(200, arenaRadius - 150);

  for (let i = 0; i < count; i++) {
    if (hazards.length >= MAX_TOTAL_HAZARDS) break;
    const type = rng.pick(trapPool);
    let placed = false;
    let x = playerX;
    let y = playerY;

    for (let attempt = 0; attempt < 20; attempt++) {
      const angle = rng.range(0, Math.PI * 2);
      const dist = rng.range(210, 560);
      const cand = clampPointToRadius(
        playerX + Math.cos(angle) * dist,
        playerY + Math.sin(angle) * dist,
        clampR,
      );
      // Never spawn directly on top of the player (< 160px)
      if (Math.hypot(cand.x - playerX, cand.y - playerY) < 165) continue;
      const tooClose = hazards.some((h) => {
        const dx = h.x - cand.x;
        const dy = h.y - cand.y;
        return dx * dx + dy * dy < (h.radius + 95) * (h.radius + 95);
      });
      if (!tooClose) {
        x = cand.x;
        y = cand.y;
        placed = true;
        break;
      }
    }

    if (!placed) continue;

    const hz = createHazard(
      `hz_mid_${biome}_${hazards.length + 1}_${rng.int(100, 9999)}`,
      biome,
      type,
      Math.round(x),
      Math.round(y),
      rng,
    );
    // For periodic mid-run traps like laser_gate / lava_fissure, start in idle/telegraph safely
    if (hz.cycleDuration > 0) {
      hz.phase = Math.max(0, hz.cycleDuration - hz.activeDuration - hz.telegraphDuration);
    }
    updateSingleHazardState(hz);
    hazards.push(hz);
    added.push(hz);
  }

  return added;
}

function updateSingleHazardState(h: StageHazard): void {
  if (h.type === 'plasma_mine') return;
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
    if (h.type === 'plasma_mine') {
      if (h.isActive) {
        h.phase -= dt;
        if (h.phase <= 0) {
          h.isActive = false;
          h.isTelegraphing = false;
          h.triggered = false;
          h.phase = 0;
          h.cooldownTimer = 9.0;
        }
      } else if (h.isTelegraphing || (h.armedTimer ?? 0) > 0) {
        h.isTelegraphing = true;
        h.armedTimer = Math.max(0, (h.armedTimer ?? 0) - dt);
        if (h.armedTimer <= 0) {
          h.isTelegraphing = false;
          h.isActive = true;
          h.triggered = true;
          h.phase = h.activeDuration || 0.35;
        }
      } else if ((h.cooldownTimer ?? 0) > 0) {
        h.cooldownTimer = Math.max(0, (h.cooldownTimer ?? 0) - dt);
        h.isActive = false;
        h.isTelegraphing = false;
        h.triggered = false;
      }
      continue;
    }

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
  const clampedTier = Math.max(1, Math.min(5, Math.floor(tier)));
  const tierMeta = mode === 'endless' ? getTierMeta(1) : getTierMeta(clampedTier);

  let scoreMultiplier = tierMeta.score + (mode === 'endless' ? 0.15 : 0);
  let enemyHpMultiplier = tierMeta.enemyHp;
  let enemyDamageMultiplier = tierMeta.enemyDmg;
  let enemySpeedMultiplier = tierMeta.enemySpd;
  let spawnRateMultiplier = tierMeta.spawnRate;
  let goldMultiplier = tierMeta.gold;
  let magicFindBonus = tierMeta.magicFindBonus + (mode === 'endless' ? 0.05 : 0);

  if (mode === 'endless' && biomeShiftCount > 0) {
    scoreMultiplier += biomeShiftCount * 0.28;
    enemyHpMultiplier *= Math.pow(1.34, biomeShiftCount);
    enemyDamageMultiplier *= Math.pow(1.15, biomeShiftCount);
    enemySpeedMultiplier *= 1 + biomeShiftCount * 0.035;
    spawnRateMultiplier *= 1 + biomeShiftCount * 0.12;
    goldMultiplier *= 1 + biomeShiftCount * 0.25;
    magicFindBonus += biomeShiftCount * 0.12;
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
  const tierMeta = getTierMeta(tier);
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
    tierName: mode === 'endless' ? '无尽' : tierMeta.name,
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
  arenaRadius?: number;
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

  const arenaRadius = options.arenaRadius ?? DEFAULT_ARENA_RADIUS;
  const maxObjRadius = Math.max(120, arenaRadius - 220);

  let chosenX = options.playerX;
  let chosenY = options.playerY;
  let foundNatural = false;
  for (let attempt = 0; attempt < 10; attempt++) {
    const angle = rng.range(0, Math.PI * 2);
    const dist = rng.range(320, 580);
    const cx = options.playerX + Math.cos(angle) * dist;
    const cy = options.playerY + Math.sin(angle) * dist;
    if (Math.hypot(cx, cy) <= maxObjRadius) {
      chosenX = cx;
      chosenY = cy;
      foundNatural = true;
      break;
    }
  }
  if (!foundNatural) {
    // Player is near arena edge; bias inward toward origin so objective stays reachable & interesting
    const inwardAng = Math.atan2(-options.playerY, -options.playerX) + rng.range(-0.9, 0.9);
    const dist = rng.range(320, 520);
    const clamped = clampPointToRadius(
      options.playerX + Math.cos(inwardAng) * dist,
      options.playerY + Math.sin(inwardAng) * dist,
      maxObjRadius,
    );
    chosenX = clamped.x;
    chosenY = clamped.y;
  }

  const finalClamped = clampPointToRadius(chosenX, chosenY, maxObjRadius);
  const x = Math.round(finalClamped.x);
  const y = Math.round(finalClamped.y);
  const tierMeta = getTierMeta(options.tier);
  const scale = tierMeta.enemyHp * (1 + options.elapsedSec / 220);
  const goldScale = 1 + options.elapsedSec / 300;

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
      rewardScore: Math.round(1200 * (1 + options.elapsedSec / 200)),
      rewardGold: Math.round(55 * goldScale),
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
      rewardScore: Math.round(1500 * (1 + options.elapsedSec / 200)),
      rewardGold: Math.round(75 * goldScale),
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
    rewardScore: Math.round(1800 * (1 + options.elapsedSec / 200)),
    rewardGold: Math.round(100 * goldScale),
  };
}
