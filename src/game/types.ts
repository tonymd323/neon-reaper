export type GameMode = 'stage' | 'endless';

export type GameState =
  | 'menu'
  | 'playing'
  | 'levelup'
  | 'chest'
  | 'paused'
  | 'victory'
  | 'gameover';

export type SynergyTag = 'slash' | 'volt' | 'blast' | 'void';

export type CharacterId = 'nightblade' | 'volt' | 'aegis';

export type BiomeId =
  | 'neon_ruins'
  | 'plasma_reactor'
  | 'cryo_datastream'
  | 'void_singularity';

export type MutatorId =
  | 'superconduct'
  | 'fragile_frenzy'
  | 'magnet_storm'
  | 'bounty_rush'
  | 'glass_cannon'
  | 'crit_rhapsody';

export type WeaponId =
  | 'pulse_katana'
  | 'sawblades'
  | 'boomerang'
  | 'chain_lightning'
  | 'railgun'
  | 'nano_drones'
  | 'homing_missiles'
  | 'plasma_shotgun'
  | 'nova_field'
  | 'cryo_shards';

export type PassiveId =
  | 'overclock'
  | 'capacitor'
  | 'quantum_core'
  | 'explosive_warhead'
  | 'magnet_drive'
  | 'nano_armor'
  | 'turbo_engine'
  | 'multishot_amp';

export type TalentId =
  | 'might'
  | 'vitality'
  | 'haste'
  | 'greed'
  | 'fortune'
  | 'overdrive_core';

export type EnemyArchetypeId =
  | 'swarmer'
  | 'charger'
  | 'shooter'
  | 'splitter'
  | 'tank'
  | 'assassin'
  | 'mini_boss'
  | 'boss';

export type GearSlotId = 'weapon_core' | 'exo_armor' | 'thruster' | 'neural_chip';

export type RarityId = 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary';

export type GearSetId = 'phantom' | 'thunder' | 'nova' | 'void';

export type LegendaryAspectId =
  | 'lightning_crit'
  | 'execute_boom'
  | 'kill_shockwave'
  | 'bloodlust_combo'
  | 'auto_magnet'
  | 'overdrive_echo';

export type AffixId =
  | 'attack_pct'
  | 'crit_rate'
  | 'crit_damage'
  | 'cooldown_pct'
  | 'area_pct'
  | 'bonus_projectiles'
  | 'boss_damage_pct'
  | 'slash_damage_pct'
  | 'volt_damage_pct'
  | 'blast_damage_pct'
  | 'void_damage_pct'
  | 'max_hp_pct'
  | 'flat_hp'
  | 'armor'
  | 'hp_regen'
  | 'move_speed_pct'
  | 'life_on_kill'
  | 'dodge_rate'
  | 'pickup_range_pct'
  | 'knockback_pct'
  | 'xp_gain_pct'
  | 'gold_gain_pct'
  | 'score_bonus_pct'
  | 'overdrive_charge_pct'
  | 'magic_find_pct';

export type StageHazardType =
  | 'energy_pillar'
  | 'lava_fissure'
  | 'cryo_boost'
  | 'cryo_slow'
  | 'void_vortex'
  | 'overclock_ring'
  | 'plasma_mine'
  | 'laser_gate';

export type StageObjectiveType =
  | 'capture_beacon'
  | 'destroy_hive'
  | 'hunt_golden';

export interface WeaponDefinition {
  id: WeaponId;
  name: string;
  enName: string;
  synergy: SynergyTag;
  icon: string;
  color: string;
  accentColor: string;
  description: string;
  evolutionPassive: PassiveId;
  evolvedName: string;
  evolvedDescription: string;
  baseDamage: number;
  damagePerLevel: number;
  baseCooldown: number;
  cooldownScalePerLevel: number;
  baseArea: number;
  areaPerLevel: number;
  baseProjectiles: number;
  projectilesPerLevel: number[]; // length 6 (Lv1..Lv6)
  baseKnockback: number;
  critBonus: number;
  maxLevel: number;
}

export interface PassiveDefinition {
  id: PassiveId;
  name: string;
  enName: string;
  icon: string;
  color: string;
  description: string;
  maxLevel: number;
  effectPerLevel: {
    cooldownPct?: number;
    areaPct?: number;
    critRate?: number;
    critDamage?: number;
    damagePct?: number;
    pickupRangePct?: number;
    maxHpFlat?: number;
    armor?: number;
    moveSpeedPct?: number;
    dodgeRate?: number;
    projectilesAtLevels?: number[]; // cumulative bonus projectiles at levels 1..5
  };
}

export interface CharacterDefinition {
  id: CharacterId;
  name: string;
  enName: string;
  title: string;
  icon: string;
  color: string;
  accentColor: string;
  starterWeapon: WeaponId;
  ultimateName: string;
  ultimateDescription: string;
  ultimateDurationSec: number;
  unlockCost: number;
  baseStats: {
    maxHp: number;
    moveSpeed: number;
    armor: number;
    critRate: number;
    critDamage: number;
    attackPct: number;
    cooldownPct: number;
    pickupRange: number;
  };
}

export interface BiomeDefinition {
  id: BiomeId;
  name: string;
  enName: string;
  badge: string;
  description: string;
  hazardSummary: string;
  palette: {
    bg: string;
    grid: string;
    gridAccent: string;
    primary: string;
    secondary: string;
    hazard: string;
  };
  hazardTypes: StageHazardType[];
  favoredEnemies: EnemyArchetypeId[];
}

export interface MutatorDefinition {
  id: MutatorId;
  name: string;
  icon: string;
  color: string;
  description: string;
  scoreBonusPct: number;
  modifiers: {
    playerDamagePct?: number;
    playerCooldownPct?: number;
    playerCritRate?: number;
    playerCritDamage?: number;
    playerTakenDamagePct?: number;
    pickupRangePct?: number;
    enemyHpPct?: number;
    enemyDamagePct?: number;
    enemySpeedPct?: number;
    spawnRatePct?: number;
    goldGainPct?: number;
    magicFindBonus?: number;
  };
}

export interface TalentDefinition {
  id: TalentId;
  name: string;
  icon: string;
  color: string;
  description: string;
  maxLevel: number;
  baseCost: number;
  costStep: number;
  perLevelLabel: string;
}

export interface EnemyDefinition {
  id: EnemyArchetypeId;
  name: string;
  color: string;
  coreColor: string;
  radius: number;
  baseHp: number;
  baseSpeed: number;
  baseDamage: number;
  xpValue: number;
  scoreValue: number;
  goldChance: number;
  knockbackResist: number;
  isElite?: boolean;
  isBoss?: boolean;
}

export interface GearAffix {
  id: AffixId;
  value: number;
}

export interface GearItem {
  uid: string;
  name: string;
  slot: GearSlotId;
  rarity: RarityId;
  level: number;
  setId?: GearSetId;
  mainStat: GearAffix;
  affixes: GearAffix[];
  legendaryAspect?: LegendaryAspectId;
  reforgeCount: number;
  createdAt: number;
}

export interface ActiveSetBonus {
  setId: GearSetId;
  count: number;
  has2pc: boolean;
  has4pc: boolean;
}

export interface ComputedGearStats {
  attackPct: number;
  critRate: number;
  critDamage: number;
  cooldownPct: number;
  areaPct: number;
  bonusProjectiles: number;
  bossDamagePct: number;
  synergyDamagePct: Record<SynergyTag, number>;
  maxHpPct: number;
  flatHp: number;
  armor: number;
  hpRegen: number;
  moveSpeedPct: number;
  lifeOnKill: number;
  dodgeRate: number;
  pickupRangePct: number;
  knockbackPct: number;
  xpGainPct: number;
  goldGainPct: number;
  scoreBonusPct: number;
  overdriveChargePct: number;
  magicFindPct: number;
  activeSets: ActiveSetBonus[];
  legendaryAspects: LegendaryAspectId[];
  set4pcFlags: Record<GearSetId, boolean>;
  powerScore: number;
}

export interface GearSlotDefinition {
  id: GearSlotId;
  name: string;
  icon: string;
  mainAffixes: AffixId[];
  namePrefixes: string[];
  nameSuffixes: string[];
}

export interface RarityDefinition {
  id: RarityId;
  name: string;
  color: string;
  glowColor: string;
  order: number;
  affixCount: number;
  statMultiplier: number;
  salvageCores: number;
  salvageGold: number;
  reforgeGoldCost: number;
  reforgeCoreCost: number;
  setChance: number;
}

export interface AffixDefinition {
  id: AffixId;
  name: string;
  shortName: string;
  category: 'offense' | 'synergy' | 'defense' | 'utility';
  isPercent: boolean;
  isInteger?: boolean;
  minBase: number;
  maxBase: number;
  weight: number;
  slots?: GearSlotId[];
}

export interface LegendaryAspectDefinition {
  id: LegendaryAspectId;
  name: string;
  icon: string;
  color: string;
  description: string;
  shortDesc: string;
}

export interface GearSetDefinition {
  id: GearSetId;
  name: string;
  synergy: SynergyTag;
  color: string;
  bonus2pcDesc: string;
  bonus4pcDesc: string;
  bonus2pc: Partial<Record<AffixId, number>>;
  bonus4pcSynergyDamagePct: number;
}

export interface StageHazard {
  id: string;
  type: StageHazardType;
  biome: BiomeId;
  x: number;
  y: number;
  radius: number;
  angle: number;
  phase: number;
  cycleDuration: number;
  activeDuration: number;
  telegraphDuration: number;
  isActive: boolean;
  isTelegraphing: boolean;
  armedTimer?: number;
  cooldownTimer?: number;
  triggered?: boolean;
}

export interface WarpPortal {
  id: string;
  x: number;
  y: number;
  radius: number;
  timer: number;
  maxTimer: number;
  color: string;
  count: number;
}

export interface StageObjective {
  id: string;
  type: StageObjectiveType;
  title: string;
  description: string;
  x: number;
  y: number;
  radius: number;
  progress: number;
  timeRemaining: number;
  maxTime: number;
  hp?: number;
  maxHp?: number;
  completed: boolean;
  failed: boolean;
  rewardScore: number;
  rewardGold: number;
}

export interface StageConfig {
  seed: string;
  numericSeed: number;
  mode: GameMode;
  tier: number;
  tierName?: string;
  biome: BiomeId;
  mutators: MutatorId[];
  scoreMultiplier: number;
  enemyHpMultiplier: number;
  enemyDamageMultiplier: number;
  enemySpeedMultiplier: number;
  spawnRateMultiplier: number;
  goldMultiplier: number;
  magicFindBonus: number;
  durationSec: number;
  arenaRadius: number;
  hazards: StageHazard[];
}

export type UpgradeChoiceKind =
  | 'weapon'
  | 'passive'
  | 'evolution'
  | 'limit_break'
  | 'consumable';

export interface UpgradeBonusAffix {
  label: string;
  stat:
    | 'damagePct'
    | 'critDamage'
    | 'areaPct'
    | 'cooldownPct'
    | 'projectiles'
    | 'shock'
    | 'healPct';
  value: number;
}

export interface UpgradeChoice {
  id: string;
  kind: UpgradeChoiceKind;
  rarity: RarityId;
  weaponId?: WeaponId;
  passiveId?: PassiveId;
  title: string;
  subtitle: string;
  description: string;
  icon: string;
  color: string;
  currentLevel: number;
  nextLevel: number;
  isNew: boolean;
  isEvolution: boolean;
  isLimitBreak: boolean;
  synergyTag?: SynergyTag;
  evolutionHint?: string;
  bonusAffix?: UpgradeBonusAffix;
  batchedLevels?: number;
}

export interface ChestRewardItem {
  kind: 'weapon' | 'passive' | 'evolution' | 'gold' | 'heal' | 'gear';
  title: string;
  subtitle: string;
  icon: string;
  rarity: RarityId;
  weaponId?: WeaponId;
  passiveId?: PassiveId;
  goldAmount?: number;
  gearItem?: GearItem;
}

export interface ChestReward {
  slotCount: 1 | 3 | 5;
  items: ChestRewardItem[];
  totalGold: number;
}

export interface WeaponSlotHud {
  id: WeaponId;
  name: string;
  icon: string;
  color: string;
  level: number;
  evolved: boolean;
  synergy: SynergyTag;
  damageDealt: number;
}

export interface PassiveSlotHud {
  id: PassiveId;
  name: string;
  icon: string;
  color: string;
  level: number;
}

export interface HudSnapshot {
  state: GameState;
  mode: GameMode;
  tier: number;
  biome: BiomeId;
  biomeShiftCount: number;
  mutators: MutatorId[];
  stageSeed: string;
  elapsedSec: number;
  targetDurationSec: number;
  score: number;
  kills: number;
  goldEarned: number;
  level: number;
  xp: number;
  xpToNext: number;
  pendingLevelUps?: number;
  hp: number;
  maxHp: number;
  shield: number;
  combo: number;
  maxCombo: number;
  comboTimerRatio: number;
  overdriveCharge: number;
  overdriveActive: boolean;
  overdriveRemainingSec: number;
  characterId: CharacterId;
  weapons: WeaponSlotHud[];
  passives: PassiveSlotHud[];
  activeObjective: StageObjective | null;
  objectiveDistance?: number;
  objectiveAngle?: number;
  objectiveReward?: string;
  boss: {
    name: string;
    hp: number;
    maxHp: number;
    isFinal: boolean;
  } | null;
  bossPhase?: 1 | 2 | 3;
  bossShielded?: boolean;
  bannerText: string | null;
  fps: number;
}

export interface RunSummary {
  victory: boolean;
  mode: GameMode;
  tier: number;
  stageSeed: string;
  biome: BiomeId;
  mutators: MutatorId[];
  characterId: CharacterId;
  score: number;
  kills: number;
  eliteKills: number;
  bossKills: number;
  durationSec: number;
  maxCombo: number;
  levelReached: number;
  goldEarned: number;
  coresEarned: number;
  weapons: WeaponSlotHud[];
  passives: PassiveSlotHud[];
  droppedGear: GearItem[];
  biomeShifts: number;
  scoreBreakdown: {
    kills: number;
    survival: number;
    combo: number;
    objectives: number;
    bosses: number;
    multiplier: number;
  };
}

export interface SaveData {
  version: number;
  gold: number;
  cores: number;
  talents: Record<TalentId, number>;
  unlockedCharacters: CharacterId[];
  selectedCharacter: CharacterId;
  selectedMode: GameMode;
  selectedTier: number;
  equipped: Record<GearSlotId, GearItem | null>;
  inventory: GearItem[];
  bestScores: Record<GameMode, number>;
  totalKills: number;
  totalRuns: number;
  highestTierCleared: number;
  forgePityCounter: number;
  muted: boolean;
  updatedAt: number;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  displayName: string;
  score: number;
  kills: number;
  durationSec: number;
  maxCombo: number;
  levelReached: number;
  characterId: string;
  biome: string;
  stageSeed: string;
  tier: number;
  mutators: string[];
  weapons: string[];
  createdAt: number;
}

export interface UserProfile {
  id: string;
  username: string;
  displayName: string;
}
