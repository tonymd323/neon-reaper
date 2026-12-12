import {
  CHARACTERS,
  PASSIVES,
  WEAPONS,
} from '../data/catalog';
import { ObjectPool } from '../core/Pool';
import { SeededRng } from '../core/Rng';
import { SpatialHash } from '../core/SpatialHash';
import { SynthAudio } from '../audio/SynthAudio';
import { GameFeel } from '../juice/GameFeel';
import type {
  CharacterId,
  ComputedGearStats,
  EnemyArchetypeId,
  GearSetId,
  LegendaryAspectId,
  PassiveId,
  SynergyTag,
  WeaponId,
} from '../types';

export interface EnemyEntity {
  id: number;
  archetype: EnemyArchetypeId;
  name: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  knockVx: number;
  knockVy: number;
  radius: number;
  hp: number;
  maxHp: number;
  speed: number;
  damage: number;
  xpValue: number;
  scoreValue: number;
  goldChance: number;
  knockbackResist: number;
  color: string;
  coreColor: string;
  isElite: boolean;
  isBoss: boolean;
  isFinalBoss: boolean;
  isSplitChild: boolean;
  isObjectiveTarget: boolean;
  objectiveType?: 'destroy_hive' | 'hunt_golden';
  hitFlash: number;
  squashX: number;
  squashY: number;
  slowTimer: number;
  freezeTimer: number;
  shockTimer: number;
  burnTimer: number;
  burnDps: number;
  vulnerableTimer: number;
  aiTimer: number;
  aiState: 'chase' | 'windup' | 'dash' | 'laser' | 'shoot';
  dashDirX: number;
  dashDirY: number;
  bossPhase?: 1 | 2 | 3;
  entranceShieldTimer?: number;
  phaseInvulnTimer?: number;
  bossDmgWindowAccum?: number;
  bossDmgWindowTimer?: number;
  bossSpiralAngle?: number;
  bossSpiralTimer?: number;
  bossDashChainLeft?: number;
  alive: boolean;
}

export type ProjectileKind =
  | 'boomerang'
  | 'missile'
  | 'cluster_bomb'
  | 'shotgun'
  | 'cryo_shard'
  | 'cryo_splinter'
  | 'drone_bolt'
  | 'phantom_dagger';

export interface ProjectileEntity {
  active: boolean;
  kind: ProjectileKind;
  weaponId: WeaponId;
  synergy: SynergyTag;
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  vx: number;
  vy: number;
  radius: number;
  damage: number;
  knockback: number;
  color: string;
  accentColor: string;
  life: number;
  maxLife: number;
  pierce: number;
  evolved: boolean;
  isCritBoost: boolean;
  returnPhase: boolean;
  spinAngle: number;
  explosionRadius: number;
  targetId: number;
  hitIds: Set<number>;
}

export interface EnemyBulletEntity {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  damage: number;
  color: string;
  life: number;
  homing?: boolean;
  homingLife?: number;
}

export interface SlashArcEffect {
  x: number;
  y: number;
  angle: number;
  arcSpread: number;
  radius: number;
  color: string;
  accentColor: string;
  life: number;
  maxLife: number;
  evolved: boolean;
  isCrossUlt?: boolean;
}

export interface LightningArcEffect {
  points: Array<{ x: number; y: number }>;
  color: string;
  width: number;
  life: number;
  maxLife: number;
  isPillar?: boolean;
}

export interface LaserBeamEffect {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  angle: number;
  length: number;
  width: number;
  color: string;
  accentColor: string;
  life: number;
  maxLife: number;
  rotSpeed: number;
  damage: number;
  weaponId: WeaponId;
  tickTimer: number;
  evolved: boolean;
  isEnemyBeam?: boolean;
}

export interface ShockwaveEffect {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  color: string;
  lineWidth: number;
  life: number;
  maxLife: number;
  implode?: boolean;
}

export interface BossTelegraph {
  kind: 'line' | 'circle';
  x: number;
  y: number;
  angle: number;
  length: number;
  width: number;
  radius: number;
  life: number;
  maxLife: number;
  color: string;
}

export interface ParticleEntity {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  life: number;
  maxLife: number;
  drag: number;
  glow: boolean;
}

export interface DamageTextEntity {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  text: string;
  color: string;
  scale: number;
  life: number;
  maxLife: number;
  isCrit: boolean;
  value?: number;
}

export type PickupType =
  | 'xp_small'
  | 'xp_med'
  | 'xp_large'
  | 'gold'
  | 'medkit'
  | 'magnet'
  | 'nuke'
  | 'chest';

export interface PickupEntity {
  active: boolean;
  type: PickupType;
  x: number;
  y: number;
  vx: number;
  vy: number;
  value: number;
  radius: number;
  magnetized: boolean;
  bounceTime: number;
  age: number;
}

export interface SawbladeOrb {
  x: number;
  y: number;
  angle: number;
  radius: number;
  orbitRadius: number;
  ring: 0 | 1;
  evolved: boolean;
}

export interface DroneUnit {
  x: number;
  y: number;
  angle: number;
  fireCooldown: number;
  targetX: number;
  targetY: number;
  beamLife: number;
}

export interface WeaponRuntimeState {
  id: WeaponId;
  level: number;
  evolved: boolean;
  cooldownTimer: number;
  damageDealt: number;
  bonusDamagePct: number;
  bonusProjectiles: number;
  bonusAreaPct: number;
  shockProc: boolean;
}

export interface PlayerComputedStats {
  maxHp: number;
  moveSpeed: number;
  armor: number;
  hpRegen: number;
  lifeOnKill: number;
  dodgeRate: number;
  damageMult: number;
  cooldownMult: number;
  areaMult: number;
  critRate: number;
  critDamage: number;
  bonusProjectiles: number;
  knockbackMult: number;
  pickupRange: number;
  bossDamageMult: number;
  xpMult: number;
  goldMult: number;
  scoreBonusPct: number;
  overdriveChargeMult: number;
  magicFindPct: number;
  takenDamageMult: number;
  synergyDamageMult: Record<SynergyTag, number>;
  aspects: Set<LegendaryAspectId>;
  set4pc: Record<GearSetId, boolean>;
}

export interface PlayerRuntime {
  characterId: CharacterId;
  x: number;
  y: number;
  vx: number;
  vy: number;
  facingX: number;
  facingY: number;
  radius: number;
  hp: number;
  maxHp: number;
  shield: number;
  invulnTimer: number;
  hitFlash: number;
  xp: number;
  xpToNext: number;
  level: number;
  overdriveCharge: number;
  overdriveActive: boolean;
  overdriveTimer: number;
  overdriveTickTimer: number;
  bloodlustStacks: number;
  inOverclockRing: boolean;
  speedHazardMult: number;
}

export interface CombatHost {
  player: PlayerRuntime;
  stats: PlayerComputedStats;
  enemies: EnemyEntity[];
  enemyHash: SpatialHash<EnemyEntity>;
  enemyBullets: EnemyBulletEntity[];
  rng: SeededRng;
  audio: SynthAudio;
  feel: GameFeel;
  spawnParticle(
    x: number,
    y: number,
    vx: number,
    vy: number,
    size: number,
    color: string,
    life: number,
    glow?: boolean,
  ): void;
  spawnDamageText(
    x: number,
    y: number,
    text: string,
    color: string,
    isCrit?: boolean,
    scale?: number,
  ): void;
  onEnemyKilled(enemy: EnemyEntity, killerWeapon: WeaponId | 'hazard' | 'ult'): void;
  onBossPhaseChange?(enemy: EnemyEntity, newPhase: 2 | 3): void;
  triggerEmpClear(x: number, y: number, radius: number, damage: number): void;
  getParticleCount?(): number;
}

const MAX_DAMAGE_TEXTS = 14;
const MAX_PARTICLES = 140;
const MAX_FRIENDLY_PROJECTILES = 110;
const MAX_SHOCKWAVES = 18;
const MAX_SLASH_ARCS = 10;
const MAX_LIGHTNING_ARCS = 16;
const MAX_FRIENDLY_LASERS = 8;
const MAX_PLASMA_FIELDS = 4;

export class WeaponSystem {
  public weapons = new Map<WeaponId, WeaponRuntimeState>();
  public passives = new Map<PassiveId, number>();

  public projectiles: ProjectileEntity[] = [];
  public slashArcs: SlashArcEffect[] = [];
  public lightningArcs: LightningArcEffect[] = [];
  public laserBeams: LaserBeamEffect[] = [];
  public shockwaves: ShockwaveEffect[] = [];
  public sawblades: SawbladeOrb[] = [];
  public drones: DroneUnit[] = [];

  public legendaryProcCounts: Record<LegendaryAspectId, number> = {
    lightning_crit: 0,
    execute_boom: 0,
    kill_shockwave: 0,
    bloodlust_combo: 0,
    auto_magnet: 0,
    overdrive_echo: 0,
  };

  private projectilePool: ObjectPool<ProjectileEntity>;
  private queryBuf: EnemyEntity[] = [];
  private sawAngle = 0;
  private sawActiveTimer = 0;
  private sawCooldownTimer = 0;
  private sawHitCooldowns = new Map<number, number>();
  private phantomProcCd = 0;
  private novaProcCd = 0;
  private lightningProcCd = 0;
  private killShockCd = 0;
  public plasmaFieldZones: Array<{
    x: number;
    y: number;
    radius: number;
    damage: number;
    life: number;
    tickTimer: number;
  }> = [];

  constructor() {
    this.projectilePool = new ObjectPool<ProjectileEntity>(
      () => ({
        active: false,
        kind: 'shotgun',
        weaponId: 'plasma_shotgun',
        synergy: 'blast',
        x: 0,
        y: 0,
        prevX: 0,
        prevY: 0,
        vx: 0,
        vy: 0,
        radius: 8,
        damage: 10,
        knockback: 100,
        color: '#ffffff',
        accentColor: '#ffffff',
        life: 0,
        maxLife: 1,
        pierce: 0,
        evolved: false,
        isCritBoost: false,
        returnPhase: false,
        spinAngle: 0,
        explosionRadius: 0,
        targetId: -1,
        hitIds: new Set<number>(),
      }),
      (p) => {
        p.active = false;
        p.hitIds.clear();
        p.targetId = -1;
        p.returnPhase = false;
        p.isCritBoost = false;
      },
      128,
      640,
    );
  }

  public reset(starterWeapon: WeaponId): void {
    this.weapons.clear();
    this.passives.clear();
    this.projectilePool.releaseAll(this.projectiles);
    this.slashArcs.length = 0;
    this.lightningArcs.length = 0;
    this.laserBeams.length = 0;
    this.shockwaves.length = 0;
    this.sawblades.length = 0;
    this.drones.length = 0;
    this.sawHitCooldowns.clear();
    this.plasmaFieldZones.length = 0;
    this.sawAngle = 0;
    this.sawActiveTimer = 0;
    this.sawCooldownTimer = 0;
    this.phantomProcCd = 0;
    this.novaProcCd = 0;
    this.lightningProcCd = 0;
    this.killShockCd = 0;

    for (const k of Object.keys(this.legendaryProcCounts) as LegendaryAspectId[]) {
      this.legendaryProcCounts[k] = 0;
    }

    this.addOrUpgradeWeapon(starterWeapon);
  }

  public addOrUpgradeWeapon(
    id: WeaponId,
    options?: { forceEvolve?: boolean; bonusDamagePct?: number; bonusProjectiles?: number; bonusAreaPct?: number; shockProc?: boolean },
  ): WeaponRuntimeState {
    let state = this.weapons.get(id);
    if (!state) {
      state = {
        id,
        level: 1,
        evolved: false,
        cooldownTimer: 0.12, // fire quickly after pickup!
        damageDealt: 0,
        bonusDamagePct: 0,
        bonusProjectiles: 0,
        bonusAreaPct: 0,
        shockProc: false,
      };
      this.weapons.set(id, state);
    } else if (options?.forceEvolve) {
      state.level = WEAPONS[id].maxLevel;
      state.evolved = true;
      state.cooldownTimer = 0.05;
    } else if (state.level < WEAPONS[id].maxLevel) {
      state.level += 1;
      if (state.level >= WEAPONS[id].maxLevel) {
        state.evolved = true;
      }
    }

    if (options?.bonusDamagePct) state.bonusDamagePct += options.bonusDamagePct;
    if (options?.bonusProjectiles) state.bonusProjectiles += options.bonusProjectiles;
    if (options?.bonusAreaPct) state.bonusAreaPct += options.bonusAreaPct;
    if (options?.shockProc) state.shockProc = true;

    return state;
  }

  public addOrUpgradePassive(id: PassiveId): number {
    const cur = this.passives.get(id) ?? 0;
    const next = Math.min(PASSIVES[id].maxLevel, cur + 1);
    this.passives.set(id, next);
    return next;
  }

  public canEvolveWeapon(id: WeaponId): boolean {
    const w = this.weapons.get(id);
    if (!w || w.evolved || w.level < 5) return false;
    const reqPassive = WEAPONS[id].evolutionPassive;
    return (this.passives.get(reqPassive) ?? 0) >= 1;
  }

  public getEvolvableWeapons(): WeaponId[] {
    const out: WeaponId[] = [];
    for (const id of this.weapons.keys()) {
      if (this.canEvolveWeapon(id)) out.push(id);
    }
    return out;
  }

  public getWeaponDamage(
    w: WeaponRuntimeState,
    stats: PlayerComputedStats,
    overdriveActive: boolean,
    charId: CharacterId,
  ): number {
    const def = WEAPONS[w.id];
    const base = def.baseDamage + (w.level - 1) * def.damagePerLevel;
    const evoMult = w.evolved ? 1.48 : 1;
    const synMult = stats.synergyDamageMult[def.synergy] ?? 1;
    const ultBoost = overdriveActive && charId === 'aegis' ? 1.25 : 1;
    return base * evoMult * stats.damageMult * (1 + w.bonusDamagePct) * synMult * ultBoost;
  }

  public getWeaponCooldown(
    w: WeaponRuntimeState,
    stats: PlayerComputedStats,
    player: PlayerRuntime,
  ): number {
    const def = WEAPONS[w.id];
    let cd = def.baseCooldown * Math.pow(def.cooldownScalePerLevel, w.level - 1);
    if (w.evolved) cd *= 0.84;
    let speedFactor = 1;
    if (player.overdriveActive && player.characterId === 'nightblade') {
      speedFactor += 0.45;
    }
    if (player.bloodlustStacks > 0) {
      speedFactor += player.bloodlustStacks * 0.06;
    }
    if (player.inOverclockRing) {
      speedFactor += 0.25;
    }
    return Math.max(0.14, (cd * stats.cooldownMult) / speedFactor);
  }

  public getWeaponProjectiles(w: WeaponRuntimeState, stats: PlayerComputedStats): number {
    const def = WEAPONS[w.id];
    const idx = Math.max(0, Math.min(def.projectilesPerLevel.length - 1, w.level - 1));
    return Math.max(1, def.projectilesPerLevel[idx] + stats.bonusProjectiles + w.bonusProjectiles);
  }

  public getWeaponArea(w: WeaponRuntimeState, stats: PlayerComputedStats): number {
    const def = WEAPONS[w.id];
    const base = def.baseArea + (w.level - 1) * def.areaPerLevel;
    return base * stats.areaMult * (1 + w.bonusAreaPct) * (w.evolved ? 1.22 : 1);
  }

  /**
   * Triggers the character's Overdrive Ultimate burst + active state.
   */
  public activateOverdrive(host: CombatHost): void {
    const { player, audio, feel } = host;
    const charDef = CHARACTERS[player.characterId];
    player.overdriveCharge = 0;
    player.overdriveActive = true;
    player.overdriveTimer = charDef.ultimateDurationSec;
    player.overdriveTickTimer = 0.08;

    audio.playOverdrive();
    feel.triggerHitstop(0.055, true);
    feel.addTrauma(0.42, 0.62);
    feel.triggerFlash(charDef.color, 0.36);
    feel.triggerVignette(charDef.color, 0.55, 0.7);
    feel.hapticImpact('overdrive');

    if (player.characterId === 'nightblade') {
      // Immediate full-screen cross-slash burst
      const baseDmg = 95 * host.stats.damageMult * host.stats.synergyDamageMult.slash;
      const angles = [Math.PI * 0.25, Math.PI * 0.75, -Math.PI * 0.25, -Math.PI * 0.75];
      for (const ang of angles) {
        this.slashArcs.push({
          x: player.x,
          y: player.y,
          angle: ang,
          arcSpread: Math.PI * 0.62,
          radius: 340 * host.stats.areaMult,
          color: '#ff2e7a',
          accentColor: '#00f0ff',
          life: 0.34,
          maxLife: 0.34,
          evolved: true,
          isCrossUlt: true,
        });
      }
      audio.playSlash(true);
      const targets = host.enemyHash.queryRadius(
        player.x,
        player.y,
        355 * host.stats.areaMult,
        this.queryBuf,
        true,
      );
      for (let i = 0; i < targets.length; i++) {
        const e = targets[i];
        if (!e.alive) continue;
        this.applyHit(host, e, {
          damage: baseDmg,
          weaponId: 'pulse_katana',
          synergy: 'slash',
          knockback: 310,
          sourceX: player.x,
          sourceY: player.y,
          forceCrit: true,
          isHeavy: true,
        });
      }
      this.shockwaves.push({
        x: player.x,
        y: player.y,
        radius: 20,
        maxRadius: 340 * host.stats.areaMult,
        color: '#ff2e7a',
        lineWidth: 6,
        life: 0.36,
        maxLife: 0.36,
      });
    } else if (player.characterId === 'volt') {
      // Immediate thunder dome shockwave
      this.shockwaves.push({
        x: player.x,
        y: player.y,
        radius: 18,
        maxRadius: 290 * host.stats.areaMult,
        color: '#00f0ff',
        lineWidth: 5,
        life: 0.38,
        maxLife: 0.38,
      });
      this.fireVoltDomeStrike(host, 6);
    } else if (player.characterId === 'aegis') {
      // Grant strong shield + immediate orbital nuke wave
      player.shield = Math.min(player.maxHp * 1.5, player.shield + player.maxHp * 0.85);
      this.fireAegisOrbitalNuke(host, 3);
    }
  }

  private fireVoltDomeStrike(host: CombatHost, strikes: number): void {
    const { player, stats, enemyHash, rng, audio, feel } = host;
    const range = 330 * stats.areaMult;
    const targets = enemyHash
      .queryRadius(player.x, player.y, range, this.queryBuf, true)
      .filter((e) => e.alive);
    if (targets.length === 0) return;

    audio.playLightning();
    feel.addTrauma(0.06, 0.24);
    feel.hapticImpact('hit');
    const dmg = 58 * stats.damageMult * stats.synergyDamageMult.volt;

    for (let s = 0; s < strikes; s++) {
      const target = rng.pick(targets);
      if (!target || !target.alive) continue;
      // Orbital sky bolt down to target
      this.lightningArcs.push({
        points: this.buildJaggedPoints(target.x, target.y - 260, target.x, target.y, 7, rng),
        color: '#00f0ff',
        width: 4.5,
        life: 0.22,
        maxLife: 0.22,
        isPillar: true,
      });
      this.shockwaves.push({
        x: target.x,
        y: target.y,
        radius: 8,
        maxRadius: 72 * stats.areaMult,
        color: '#ffe600',
        lineWidth: 3,
        life: 0.24,
        maxLife: 0.24,
      });
      const hitList = enemyHash.queryRadius(target.x, target.y, 68 * stats.areaMult, [], true);
      for (const e of hitList) {
        if (!e.alive) continue;
        e.shockTimer = Math.max(e.shockTimer, 0.35);
        this.applyHit(host, e, {
          damage: dmg,
          weaponId: 'chain_lightning',
          synergy: 'volt',
          knockback: 90,
          sourceX: target.x,
          sourceY: target.y,
          critBonus: 0.35,
          critDmgMultOverride: 2.0,
        });
      }
    }
  }

  private fireAegisOrbitalNuke(host: CombatHost, count: number): void {
    const { player, stats, enemyHash, rng, audio, feel } = host;
    const candidates = enemyHash
      .queryRadius(player.x, player.y, 400, this.queryBuf, true)
      .filter((e) => e.alive);
    const blastRadius = 115 * stats.areaMult;
    const dmg = 105 * stats.damageMult * stats.synergyDamageMult.blast;

    audio.playExplosion(1.4);
    feel.addTrauma(0.14, 0.32);
    feel.hapticImpact('crit');

    for (let i = 0; i < count; i++) {
      let tx = player.x + rng.range(-220, 220);
      let ty = player.y + rng.range(-260, 260);
      if (candidates.length > 0) {
        const chosen = rng.pick(candidates);
        tx = chosen.x + rng.range(-24, 24);
        ty = chosen.y + rng.range(-24, 24);
      }

      this.shockwaves.push({
        x: tx,
        y: ty,
        radius: 12,
        maxRadius: blastRadius,
        color: '#ff6d00',
        lineWidth: 6,
        life: 0.34,
        maxLife: 0.34,
      });
      this.spawnBurstParticles(host, tx, ty, '#ff8a1e', '#ffe082', 9, 240);

      const victims = enemyHash.queryRadius(tx, ty, blastRadius, [], true);
      for (const e of victims) {
        if (!e.alive) continue;
        this.applyHit(host, e, {
          damage: dmg,
          weaponId: 'homing_missiles',
          synergy: 'blast',
          knockback: 320,
          sourceX: tx,
          sourceY: ty,
          isHeavy: true,
        });
      }
    }
  }

  public update(host: CombatHost, dt: number): void {
    if (dt <= 0) return;

    this.phantomProcCd = Math.max(0, this.phantomProcCd - dt);
    this.novaProcCd = Math.max(0, this.novaProcCd - dt);
    this.lightningProcCd = Math.max(0, this.lightningProcCd - dt);
    this.killShockCd = Math.max(0, this.killShockCd - dt);

    // Update Overdrive duration & periodic ult effects
    const { player, stats } = host;
    if (player.overdriveActive) {
      player.overdriveTimer -= dt;
      player.overdriveTickTimer -= dt;
      if (player.overdriveTickTimer <= 0) {
        if (player.characterId === 'volt') {
          this.fireVoltDomeStrike(host, 3);
          player.overdriveTickTimer = 0.28;
        } else if (player.characterId === 'aegis') {
          this.fireAegisOrbitalNuke(host, 2);
          player.overdriveTickTimer = 0.42;
        } else {
          // Nightblade phantom cross-slash echo midway
          player.overdriveTickTimer = 0.85;
          const ang = Math.atan2(player.facingY, player.facingX);
          this.slashArcs.push({
            x: player.x,
            y: player.y,
            angle: ang,
            arcSpread: Math.PI * 0.9,
            radius: 210 * stats.areaMult,
            color: '#ff2e7a',
            accentColor: '#00f0ff',
            life: 0.2,
            maxLife: 0.2,
            evolved: true,
          });
          const near = host.enemyHash.queryRadius(player.x, player.y, 215 * stats.areaMult, this.queryBuf, true);
          const dmg = 46 * stats.damageMult * stats.synergyDamageMult.slash;
          for (const e of near) {
            if (!e.alive) continue;
            this.applyHit(host, e, {
              damage: dmg,
              weaponId: 'pulse_katana',
              synergy: 'slash',
              knockback: 180,
              sourceX: player.x,
              sourceY: player.y,
              forceCrit: true,
            });
          }
        }
      }

      if (player.overdriveTimer <= 0) {
        player.overdriveActive = false;
        player.overdriveTimer = 0;
        // Legendary Aspect: Overdrive Echo -> EMP shockwave + 20% charge refund!
        if (stats.aspects.has('overdrive_echo')) {
          this.legendaryProcCounts.overdrive_echo += 1;
          player.overdriveCharge = Math.min(100, player.overdriveCharge + 20);
          host.triggerEmpClear(
            player.x,
            player.y,
            520,
            85 * stats.damageMult,
          );
          host.spawnDamageText(player.x, player.y - 44, '超载回响 EMP!', '#c084fc', true, 1.35);
        }
      }
    }

    // Update weapon timers & firing
    for (const w of this.weapons.values()) {
      if (w.id === 'sawblades') {
        this.updateSawblades(host, w, dt);
        continue;
      }
      if (w.id === 'nano_drones') {
        this.updateNanoDrones(host, w, dt);
        continue;
      }

      w.cooldownTimer -= dt;
      if (w.cooldownTimer <= 0) {
        const fired = this.fireWeapon(host, w);
        w.cooldownTimer = fired ? this.getWeaponCooldown(w, stats, player) : 0.12;
      }
    }

    this.updateProjectiles(host, dt);
    this.updateLaserBeams(host, dt);
    this.updatePlasmaFields(host, dt);
    this.updateVisualEffects(dt);
  }

  private fireWeapon(host: CombatHost, w: WeaponRuntimeState): boolean {
    switch (w.id) {
      case 'pulse_katana':
        return this.firePulseKatana(host, w);
      case 'boomerang':
        return this.fireBoomerang(host, w);
      case 'chain_lightning':
        return this.fireChainLightning(host, w, false);
      case 'railgun':
        return this.fireRailgun(host, w);
      case 'homing_missiles':
        return this.fireHomingMissiles(host, w);
      case 'plasma_shotgun':
        return this.firePlasmaShotgun(host, w);
      case 'nova_field':
        return this.fireNovaField(host, w);
      case 'cryo_shards':
        return this.fireCryoShards(host, w);
      default:
        return true;
    }
  }

  private getAimAngle(host: CombatHost, maxRange = 460): number {
    const nearest = host.enemyHash.queryNearest(
      host.player.x,
      host.player.y,
      maxRange,
      (e) => e.alive,
    );
    if (nearest) {
      return Math.atan2(nearest.y - host.player.y, nearest.x - host.player.x);
    }
    return Math.atan2(host.player.facingY, host.player.facingX);
  }

  private firePulseKatana(host: CombatHost, w: WeaponRuntimeState): boolean {
    const { player, stats, enemyHash, audio } = host;
    const def = WEAPONS.pulse_katana;
    const count = this.getWeaponProjectiles(w, stats);
    const radius = this.getWeaponArea(w, stats);
    const damage = this.getWeaponDamage(w, stats, player.overdriveActive, player.characterId);
    const baseAngle = this.getAimAngle(host, radius * 2.2);
    const arcSpread = w.evolved ? Math.PI * 1.95 : Math.PI * 0.78;

    audio.playSlash(w.evolved);

    const slashesToEmit = w.evolved ? Math.max(2, Math.min(4, count)) : Math.min(5, count);
    const hitThisWave = new Set<number>();

    for (let i = 0; i < slashesToEmit; i++) {
      const angOffset = w.evolved
        ? i * (Math.PI / slashesToEmit)
        : i === 0
          ? 0
          : i === 1
            ? Math.PI
            : ((i % 2 === 0 ? 1 : -1) * Math.ceil(i / 2) * 0.45);
      const ang = baseAngle + angOffset;
      const slashRadius = w.evolved && i % 2 === 1 ? radius * 1.18 : radius;

      this.slashArcs.push({
        x: player.x,
        y: player.y,
        angle: ang,
        arcSpread,
        radius: slashRadius,
        color: w.evolved ? '#ff1744' : def.color,
        accentColor: w.evolved ? '#ffea00' : def.accentColor,
        life: w.evolved ? 0.24 : 0.18,
        maxLife: w.evolved ? 0.24 : 0.18,
        evolved: w.evolved,
      });

      const candidates = enemyHash.queryRadius(
        player.x,
        player.y,
        slashRadius + 16,
        this.queryBuf,
        true,
      );
      for (let j = 0; j < candidates.length; j++) {
        const e = candidates[j];
        if (!e.alive) continue;
        if (!w.evolved && hitThisWave.has(e.id)) continue;

        const dx = e.x - player.x;
        const dy = e.y - player.y;
        const enemyAng = Math.atan2(dy, dx);
        const diff = Math.abs(normalizeAngle(enemyAng - ang));
        if (w.evolved || diff <= arcSpread * 0.56 || dx * dx + dy * dy < 38 * 38) {
          hitThisWave.add(e.id);
          const executeNow =
            w.evolved && !e.isBoss && !e.isElite && !e.isObjectiveTarget && e.hp / e.maxHp < 0.22;
          this.applyHit(host, e, {
            damage: executeNow ? e.hp + 999 : damage,
            weaponId: w.id,
            synergy: def.synergy,
            knockback: def.baseKnockback,
            sourceX: player.x,
            sourceY: player.y,
            critBonus: def.critBonus,
            isExecute: executeNow,
            isHeavy: w.evolved,
            shockProc: w.shockProc,
          });
        }
      }
    }

    return true;
  }

  private updateSawblades(host: CombatHost, w: WeaponRuntimeState, dt: number): void {
    const { player, stats, enemyHash } = host;
    const def = WEAPONS.sawblades;

    // Decay per-enemy saw hit cooldowns
    for (const [eid, cd] of this.sawHitCooldowns) {
      if (cd - dt <= 0) this.sawHitCooldowns.delete(eid);
      else this.sawHitCooldowns.set(eid, cd - dt);
    }

    const permanent = w.evolved;
    if (!permanent) {
      if (this.sawActiveTimer > 0) {
        this.sawActiveTimer -= dt;
      } else {
        this.sawCooldownTimer -= dt;
        if (this.sawCooldownTimer <= 0) {
          this.sawActiveTimer = 2.6 + w.level * 0.35;
          this.sawCooldownTimer = Math.max(0.45, this.getWeaponCooldown(w, stats, player) * 0.65);
        } else {
          this.sawblades.length = 0;
          return;
        }
      }
    }

    const totalCount = this.getWeaponProjectiles(w, stats);
    const baseOrbit = this.getWeaponArea(w, stats);
    const spinSpeed = w.evolved ? 5.8 : 3.9 + w.level * 0.25;
    this.sawAngle = (this.sawAngle + spinSpeed * dt) % (Math.PI * 2);

    this.sawblades.length = 0;
    const damage = this.getWeaponDamage(w, stats, player.overdriveActive, player.characterId);
    const bladeRadius = w.evolved ? 22 : 16 + w.level;

    if (w.evolved) {
      const innerCount = Math.max(4, Math.floor(totalCount * 0.5));
      const outerCount = Math.max(4, totalCount - innerCount);
      for (let i = 0; i < innerCount; i++) {
        const ang = this.sawAngle + (i / innerCount) * Math.PI * 2;
        this.sawblades.push({
          x: player.x + Math.cos(ang) * (baseOrbit * 0.78),
          y: player.y + Math.sin(ang) * (baseOrbit * 0.78),
          angle: ang,
          radius: bladeRadius * 0.9,
          orbitRadius: baseOrbit * 0.78,
          ring: 0,
          evolved: true,
        });
      }
      for (let i = 0; i < outerCount; i++) {
        const ang = -this.sawAngle * 0.8 + (i / outerCount) * Math.PI * 2;
        this.sawblades.push({
          x: player.x + Math.cos(ang) * (baseOrbit * 1.32),
          y: player.y + Math.sin(ang) * (baseOrbit * 1.32),
          angle: ang,
          radius: bladeRadius,
          orbitRadius: baseOrbit * 1.32,
          ring: 1,
          evolved: true,
        });
      }
    } else {
      for (let i = 0; i < totalCount; i++) {
        const ang = this.sawAngle + (i / totalCount) * Math.PI * 2;
        this.sawblades.push({
          x: player.x + Math.cos(ang) * baseOrbit,
          y: player.y + Math.sin(ang) * baseOrbit,
          angle: ang,
          radius: bladeRadius,
          orbitRadius: baseOrbit,
          ring: 0,
          evolved: false,
        });
      }
    }

    for (let i = 0; i < this.sawblades.length; i++) {
      const orb = this.sawblades[i];
      const victims = enemyHash.queryRadius(orb.x, orb.y, orb.radius, this.queryBuf, true);
      for (let j = 0; j < victims.length; j++) {
        const e = victims[j];
        if (!e.alive || this.sawHitCooldowns.has(e.id)) continue;
        this.sawHitCooldowns.set(e.id, w.evolved ? 0.18 : 0.28);
        this.applyHit(host, e, {
          damage,
          weaponId: w.id,
          synergy: def.synergy,
          knockback: def.baseKnockback,
          sourceX: player.x,
          sourceY: player.y,
          critBonus: def.critBonus,
          shockProc: w.shockProc,
        });
      }
    }
  }

  private fireBoomerang(host: CombatHost, w: WeaponRuntimeState): boolean {
    const { player, stats, audio } = host;
    const def = WEAPONS.boomerang;
    const count = this.getWeaponProjectiles(w, stats);
    const damage = this.getWeaponDamage(w, stats, player.overdriveActive, player.characterId);
    const baseAngle = this.getAimAngle(host, 520);
    const speed = w.evolved ? 520 : 440;
    const spread = Math.min(Math.PI * 0.9, count * 0.24);

    audio.playSlash(false);

    for (let i = 0; i < count; i++) {
      const offset = count === 1 ? 0 : (i / (count - 1) - 0.5) * spread;
      const ang = baseAngle + offset;
      const p = this.projectilePool.acquire();
      p.active = true;
      p.kind = 'boomerang';
      p.weaponId = w.id;
      p.synergy = def.synergy;
      p.x = player.x;
      p.y = player.y;
      p.prevX = player.x;
      p.prevY = player.y;
      p.vx = Math.cos(ang) * speed;
      p.vy = Math.sin(ang) * speed;
      p.radius = (w.evolved ? 26 : 16) * Math.min(1.8, stats.areaMult);
      p.damage = damage;
      p.knockback = def.baseKnockback;
      p.color = w.evolved ? '#ffe066' : def.color;
      p.accentColor = def.accentColor;
      p.life = w.evolved ? 2.1 : 1.75;
      p.maxLife = p.life;
      p.pierce = 999;
      p.evolved = w.evolved;
      p.returnPhase = false;
      p.spinAngle = ang;
      p.explosionRadius = 0;
      p.hitIds.clear();
      this.pushProjectile(p);
    }
    return true;
  }

  public fireChainLightning(
    host: CombatHost,
    w?: WeaponRuntimeState,
    isProc = false,
    originEnemy?: EnemyEntity,
  ): boolean {
    const { player, stats, enemyHash, rng, audio } = host;
    const def = WEAPONS.chain_lightning;
    const evolved = Boolean(w?.evolved && !isProc);
    const bounces = isProc ? 3 : this.getWeaponProjectiles(w!, stats);
    const range = isProc ? 210 * stats.areaMult : this.getWeaponArea(w!, stats);
    const damage = isProc
      ? 26 * stats.damageMult * stats.synergyDamageMult.volt
      : this.getWeaponDamage(w!, stats, player.overdriveActive, player.characterId);

    const startX = originEnemy ? originEnemy.x : player.x;
    const startY = originEnemy ? originEnemy.y : player.y;

    let current: EnemyEntity | null =
      originEnemy ??
      enemyHash.queryNearest(startX, startY, range * 1.45, (e) => e.alive);
    if (!current) return false;

    audio.playLightning();

    const visited = new Set<number>();
    let prevX = player.x;
    let prevY = player.y;

    if (evolved && current) {
      // Orbital thunder pillar + plasma field at primary target!
      this.lightningArcs.push({
        points: this.buildJaggedPoints(current.x, current.y - 280, current.x, current.y, 7, rng),
        color: '#00f0ff',
        width: 5.5,
        life: 0.26,
        maxLife: 0.26,
        isPillar: true,
      });
      this.plasmaFieldZones.push({
        x: current.x,
        y: current.y,
        radius: 95 * stats.areaMult,
        damage: damage * 0.42,
        life: 2.2,
        tickTimer: 0.15,
      });
      this.shockwaves.push({
        x: current.x,
        y: current.y,
        radius: 10,
        maxRadius: 95 * stats.areaMult,
        color: '#00f0ff',
        lineWidth: 4,
        life: 0.3,
        maxLife: 0.3,
      });
    }

    for (let i = 0; i < bounces && current; i++) {
      visited.add(current.id);
      this.lightningArcs.push({
        points: this.buildJaggedPoints(prevX, prevY, current.x, current.y, 5, rng),
        color: evolved ? '#b8ffff' : def.color,
        width: evolved ? 3.4 : 2.5,
        life: 0.19,
        maxLife: 0.19,
      });

      current.shockTimer = Math.max(current.shockTimer, evolved ? 0.45 : 0.22);
      this.applyHit(host, current, {
        damage: damage * Math.pow(0.94, i),
        weaponId: 'chain_lightning',
        synergy: def.synergy,
        knockback: def.baseKnockback,
        sourceX: prevX,
        sourceY: prevY,
        critBonus: def.critBonus,
        isProc,
        isHeavy: evolved && i === 0,
      });

      prevX = current.x;
      prevY = current.y;
      current = enemyHash.queryNearest(
        prevX,
        prevY,
        range,
        (e) => e.alive && !visited.has(e.id),
      );
    }

    return true;
  }

  private fireRailgun(host: CombatHost, w: WeaponRuntimeState): boolean {
    const { player, stats, enemyHash, audio, feel } = host;
    const def = WEAPONS.railgun;
    const count = this.getWeaponProjectiles(w, stats);
    const width = this.getWeaponArea(w, stats);
    const damage = this.getWeaponDamage(w, stats, player.overdriveActive, player.characterId);
    const baseAngle = this.getAimAngle(host, 620);

    audio.playLaser(w.evolved);
    feel.addTrauma(w.evolved ? 0.08 : 0.05, w.evolved ? 0.26 : 0.22);
    feel.addKick(-Math.cos(baseAngle), -Math.sin(baseAngle), w.evolved ? 4.5 : 2.8);

    const length = 760;
    const beams = Math.min(w.evolved ? 5 : 4, count);

    for (let i = 0; i < beams; i++) {
      const ang = w.evolved
        ? baseAngle + (i / beams) * Math.PI * 2
        : baseAngle + (beams === 1 ? 0 : (i / (beams - 1) - 0.5) * 0.36);

      const beam: LaserBeamEffect = {
        x1: player.x,
        y1: player.y,
        x2: player.x + Math.cos(ang) * length,
        y2: player.y + Math.sin(ang) * length,
        angle: ang,
        length,
        width: w.evolved ? width * 1.15 : width,
        color: w.evolved ? '#00f0ff' : def.color,
        accentColor: w.evolved ? '#ffea00' : def.accentColor,
        life: w.evolved ? 0.95 : 0.24,
        maxLife: w.evolved ? 0.95 : 0.24,
        rotSpeed: w.evolved ? 1.75 : 0,
        damage: w.evolved ? damage * 0.42 : damage,
        weaponId: w.id,
        tickTimer: 0,
        evolved: w.evolved,
      };
      this.laserBeams.push(beam);

      // Immediate piercing line hit on cast
      this.damageEnemiesAlongBeam(host, beam, enemyHash, w.shockProc);
    }

    return true;
  }

  private updateNanoDrones(host: CombatHost, w: WeaponRuntimeState, dt: number): void {
    const { player, stats, enemyHash } = host;
    const def = WEAPONS.nano_drones;
    const desired = Math.min(10, this.getWeaponProjectiles(w, stats));

    while (this.drones.length < desired) {
      const idx = this.drones.length;
      const ang = (idx / Math.max(1, desired)) * Math.PI * 2;
      this.drones.push({
        x: player.x + Math.cos(ang) * 58,
        y: player.y + Math.sin(ang) * 58,
        angle: ang,
        fireCooldown: 0.1 + idx * 0.08,
        targetX: player.x,
        targetY: player.y,
        beamLife: 0,
      });
    }
    if (this.drones.length > desired) {
      this.drones.length = desired;
    }

    const damage = this.getWeaponDamage(w, stats, player.overdriveActive, player.characterId);
    const range = this.getWeaponArea(w, stats);
    const fireCd = this.getWeaponCooldown(w, stats, player);

    for (let i = 0; i < this.drones.length; i++) {
      const drone = this.drones[i];
      drone.angle += dt * (w.evolved ? 2.4 : 1.7);
      const orbitDist = 56 + (i % 2) * 20;
      const targetPosX = player.x + Math.cos(drone.angle + (i / this.drones.length) * Math.PI * 2) * orbitDist;
      const targetPosY = player.y + Math.sin(drone.angle + (i / this.drones.length) * Math.PI * 2) * orbitDist;
      drone.x += (targetPosX - drone.x) * Math.min(1, dt * 8);
      drone.y += (targetPosY - drone.y) * Math.min(1, dt * 8);

      if (drone.beamLife > 0) drone.beamLife -= dt;
      drone.fireCooldown -= dt;

      if (drone.fireCooldown <= 0) {
        const target = enemyHash.queryNearest(drone.x, drone.y, range, (e) => e.alive);
        if (target) {
          drone.fireCooldown = fireCd;
          drone.targetX = target.x;
          drone.targetY = target.y;
          drone.beamLife = 0.11;

          if (w.evolved) {
            // Instant Skynet laser strike + splash
            this.applyHit(host, target, {
              damage: damage * 1.15,
              weaponId: w.id,
              synergy: def.synergy,
              knockback: def.baseKnockback,
              sourceX: drone.x,
              sourceY: drone.y,
              critBonus: def.critBonus + 0.08,
              shockProc: w.shockProc,
            });
          } else {
            const ang = Math.atan2(target.y - drone.y, target.x - drone.x);
            const p = this.projectilePool.acquire();
            p.active = true;
            p.kind = 'drone_bolt';
            p.weaponId = w.id;
            p.synergy = def.synergy;
            p.x = drone.x;
            p.y = drone.y;
            p.prevX = drone.x;
            p.prevY = drone.y;
            p.vx = Math.cos(ang) * 580;
            p.vy = Math.sin(ang) * 580;
            p.radius = 6;
            p.damage = damage;
            p.knockback = def.baseKnockback;
            p.color = def.color;
            p.accentColor = def.accentColor;
            p.life = 0.85;
            p.maxLife = 0.85;
            p.pierce = 1;
            p.evolved = false;
            p.explosionRadius = 0;
            p.hitIds.clear();
            this.pushProjectile(p);
          }
        } else {
          drone.fireCooldown = 0.15;
        }
      }
    }
  }

  private fireHomingMissiles(host: CombatHost, w: WeaponRuntimeState): boolean {
    const { player, stats, enemyHash, rng } = host;
    const def = WEAPONS.homing_missiles;
    const count = this.getWeaponProjectiles(w, stats);
    const damage = this.getWeaponDamage(w, stats, player.overdriveActive, player.characterId);
    const blastRadius = this.getWeaponArea(w, stats);

    const nearby = enemyHash
      .queryRadius(player.x, player.y, 560, this.queryBuf, true)
      .filter((e) => e.alive);
    if (nearby.length === 0) return false;

    for (let i = 0; i < count; i++) {
      const target = nearby[i % nearby.length];
      const launchAngle =
        Math.atan2(target.y - player.y, target.x - player.x) + rng.range(-0.9, 0.9);
      const speed = w.evolved ? 380 : 330;

      const p = this.projectilePool.acquire();
      p.active = true;
      p.kind = 'missile';
      p.weaponId = w.id;
      p.synergy = def.synergy;
      p.x = player.x;
      p.y = player.y;
      p.prevX = player.x;
      p.prevY = player.y;
      p.vx = Math.cos(launchAngle) * speed;
      p.vy = Math.sin(launchAngle) * speed;
      p.radius = w.evolved ? 11 : 8;
      p.damage = damage;
      p.knockback = def.baseKnockback;
      p.color = w.evolved ? '#ff3d00' : def.color;
      p.accentColor = def.accentColor;
      p.life = 2.4;
      p.maxLife = 2.4;
      p.pierce = 0;
      p.evolved = w.evolved;
      p.explosionRadius = blastRadius;
      p.targetId = target.id;
      p.hitIds.clear();
      this.pushProjectile(p);
    }

    return true;
  }

  private firePlasmaShotgun(host: CombatHost, w: WeaponRuntimeState): boolean {
    const { player, stats, rng, audio, feel } = host;
    const def = WEAPONS.plasma_shotgun;
    const pellets = this.getWeaponProjectiles(w, stats);
    const damage = this.getWeaponDamage(w, stats, player.overdriveActive, player.characterId);
    const range = this.getWeaponArea(w, stats);
    const baseAngle = this.getAimAngle(host, range * 1.4);
    const cone = w.evolved ? 0.68 : 0.56;

    audio.playShotgun();
    feel.addTrauma(0.04, 0.2);
    feel.addKick(-Math.cos(baseAngle), -Math.sin(baseAngle), w.evolved ? 3.5 : 2.2);

    const speed = w.evolved ? 640 : 540;
    const life = Math.max(0.28, (range * 1.35) / speed);

    for (let i = 0; i < pellets; i++) {
      const t = pellets === 1 ? 0 : i / (pellets - 1) - 0.5;
      const ang = baseAngle + t * cone + rng.range(-0.04, 0.04);
      const p = this.projectilePool.acquire();
      p.active = true;
      p.kind = 'shotgun';
      p.weaponId = w.id;
      p.synergy = def.synergy;
      p.x = player.x + Math.cos(ang) * 14;
      p.y = player.y + Math.sin(ang) * 14;
      p.prevX = p.x;
      p.prevY = p.y;
      p.vx = Math.cos(ang) * speed * rng.range(0.92, 1.08);
      p.vy = Math.sin(ang) * speed * rng.range(0.92, 1.08);
      p.radius = w.evolved ? 9 : 7;
      p.damage = damage;
      p.knockback = def.baseKnockback;
      p.color = w.evolved ? '#ffea00' : def.color;
      p.accentColor = def.accentColor;
      p.life = life;
      p.maxLife = life;
      p.pierce = w.evolved ? 4 : 1;
      p.evolved = w.evolved;
      p.explosionRadius = w.evolved ? 38 * stats.areaMult : 0;
      p.hitIds.clear();
      this.pushProjectile(p);
    }

    return true;
  }

  private fireNovaField(host: CombatHost, w: WeaponRuntimeState): boolean {
    const { player, stats, enemyHash, audio, feel } = host;
    const def = WEAPONS.nova_field;
    const radius = this.getWeaponArea(w, stats);
    const damage = this.getWeaponDamage(w, stats, player.overdriveActive, player.characterId);
    const pulses = Math.min(3, this.getWeaponProjectiles(w, stats));

    audio.playExplosion(w.evolved ? 1.25 : 0.85);
    feel.addTrauma(w.evolved ? 0.08 : 0.05, w.evolved ? 0.28 : 0.22);

    if (w.evolved) {
      // Gravity implosion pull ring first
      this.shockwaves.push({
        x: player.x,
        y: player.y,
        radius: radius * 1.15,
        maxRadius: radius * 1.15,
        color: '#d946ef',
        lineWidth: 4,
        life: 0.28,
        maxLife: 0.28,
        implode: true,
      });
    }

    for (let p = 0; p < pulses; p++) {
      this.shockwaves.push({
        x: player.x,
        y: player.y,
        radius: 16 + p * 16,
        maxRadius: radius * (1 + p * 0.14),
        color: w.evolved ? '#e879f9' : def.color,
        lineWidth: w.evolved ? 6 : 4,
        life: 0.36 + p * 0.08,
        maxLife: 0.36 + p * 0.08,
      });
    }

    const targets = enemyHash.queryRadius(player.x, player.y, radius * 1.1, this.queryBuf, true);
    for (let i = 0; i < targets.length; i++) {
      const e = targets[i];
      if (!e.alive) continue;
      e.slowTimer = Math.max(e.slowTimer, w.evolved ? 2.6 : 1.6);

      if (w.evolved) {
        // Pull slightly inward before detonation
        const dx = player.x - e.x;
        const dy = player.y - e.y;
        const dist = Math.hypot(dx, dy) || 1;
        if (dist > 70) {
          e.x += (dx / dist) * 28 * (1 - e.knockbackResist);
          e.y += (dy / dist) * 28 * (1 - e.knockbackResist);
        }
      }

      this.applyHit(host, e, {
        damage: damage * (1 + (pulses - 1) * 0.35),
        weaponId: w.id,
        synergy: def.synergy,
        knockback: w.evolved ? def.baseKnockback * 1.2 : def.baseKnockback,
        sourceX: player.x,
        sourceY: player.y,
        critBonus: def.critBonus,
        isHeavy: w.evolved,
        shockProc: w.shockProc,
      });
    }

    return true;
  }

  private fireCryoShards(host: CombatHost, w: WeaponRuntimeState): boolean {
    const { player, stats } = host;
    const def = WEAPONS.cryo_shards;
    const count = this.getWeaponProjectiles(w, stats);
    const damage = this.getWeaponDamage(w, stats, player.overdriveActive, player.characterId);
    const baseAngle = this.getAimAngle(host, 480);
    const speed = w.evolved ? 540 : 460;

    for (let i = 0; i < count; i++) {
      const ang = baseAngle + (i / count) * Math.PI * 2;
      const p = this.projectilePool.acquire();
      p.active = true;
      p.kind = 'cryo_shard';
      p.weaponId = w.id;
      p.synergy = def.synergy;
      p.x = player.x;
      p.y = player.y;
      p.prevX = player.x;
      p.prevY = player.y;
      p.vx = Math.cos(ang) * speed;
      p.vy = Math.sin(ang) * speed;
      p.radius = w.evolved ? 11 : 8;
      p.damage = damage;
      p.knockback = def.baseKnockback;
      p.color = w.evolved ? '#b8ffff' : def.color;
      p.accentColor = def.accentColor;
      p.life = 1.15;
      p.maxLife = 1.15;
      p.pierce = w.evolved ? 3 : 1;
      p.evolved = w.evolved;
      p.explosionRadius = this.getWeaponArea(w, stats);
      p.hitIds.clear();
      this.pushProjectile(p);
    }

    return true;
  }

  private spawnPhantomDagger(host: CombatHost, originX: number, originY: number, baseDamage: number): void {
    const target = host.enemyHash.queryNearest(originX, originY, 380, (e) => e.alive);
    const ang = target
      ? Math.atan2(target.y - originY, target.x - originX)
      : host.rng.range(0, Math.PI * 2);

    const p = this.projectilePool.acquire();
    p.active = true;
    p.kind = 'phantom_dagger';
    p.weaponId = 'pulse_katana';
    p.synergy = 'slash';
    p.x = originX;
    p.y = originY;
    p.prevX = originX;
    p.prevY = originY;
    p.vx = Math.cos(ang) * 620;
    p.vy = Math.sin(ang) * 620;
    p.radius = 8;
    p.damage = Math.max(12, baseDamage * 0.55);
    p.knockback = 120;
    p.color = '#ff2e7a';
    p.accentColor = '#ffffff';
    p.life = 0.7;
    p.maxLife = 0.7;
    p.pierce = 2;
    p.evolved = false;
    p.explosionRadius = 0;
    p.hitIds.clear();
    this.pushProjectile(p);
  }

  private spawnCryoSplinters(host: CombatHost, x: number, y: number, baseDamage: number): void {
    for (let i = 0; i < 5; i++) {
      const ang = (i / 5) * Math.PI * 2 + host.rng.range(-0.2, 0.2);
      const p = this.projectilePool.acquire();
      p.active = true;
      p.kind = 'cryo_splinter';
      p.weaponId = 'cryo_shards';
      p.synergy = 'void';
      p.x = x;
      p.y = y;
      p.prevX = x;
      p.prevY = y;
      p.vx = Math.cos(ang) * 440;
      p.vy = Math.sin(ang) * 440;
      p.radius = 6;
      p.damage = Math.max(10, baseDamage * 0.55);
      p.knockback = 65;
      p.color = '#a5f3fc';
      p.accentColor = '#ffffff';
      p.life = 0.45;
      p.maxLife = 0.45;
      p.pierce = 2;
      p.evolved = false;
      p.explosionRadius = 0;
      p.hitIds.clear();
      this.pushProjectile(p);
    }
  }

  private updateProjectiles(host: CombatHost, dt: number): void {
    const { player, enemyHash, rng, audio, feel } = host;

    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.prevX = p.x;
      p.prevY = p.y;
      p.life -= dt;
      p.spinAngle += dt * 15;

      if (p.life <= 0) {
        this.releaseProjectileAt(i);
        continue;
      }

      if (p.kind === 'boomerang') {
        const elapsed = p.maxLife - p.life;
        if (!p.returnPhase && elapsed >= p.maxLife * 0.36) {
          p.returnPhase = true;
          p.isCritBoost = true;
          p.hitIds.clear(); // Can hit enemies again on return!
        }
        if (p.returnPhase) {
          const dx = player.x - p.x;
          const dy = player.y - p.y;
          const dist = Math.hypot(dx, dy) || 1;
          const returnSpeed = p.evolved ? 640 : 540;
          p.vx += ((dx / dist) * returnSpeed - p.vx) * Math.min(1, dt * 6.5);
          p.vy += ((dy / dist) * returnSpeed - p.vy) * Math.min(1, dt * 6.5);
          if (dist < 28 && elapsed > 0.55) {
            this.releaseProjectileAt(i);
            continue;
          }
        } else {
          p.vx *= Math.max(0.2, 1 - dt * 1.45);
          p.vy *= Math.max(0.2, 1 - dt * 1.45);
        }
      } else if (p.kind === 'missile') {
        // Soft homing turn toward nearest enemy
        const target = enemyHash.queryNearest(p.x, p.y, 440, (e) => e.alive);
        if (target) {
          const desired = Math.atan2(target.y - p.y, target.x - p.x);
          const cur = Math.atan2(p.vy, p.vx);
          const speed = Math.hypot(p.vx, p.vy) || 340;
          const diff = normalizeAngle(desired - cur);
          const maxTurn = (p.evolved ? 7.2 : 5.4) * dt;
          const nextAng = cur + Math.max(-maxTurn, Math.min(maxTurn, diff));
          p.vx = Math.cos(nextAng) * Math.min(540, speed + dt * 180);
          p.vy = Math.sin(nextAng) * Math.min(540, speed + dt * 180);
        }
        if (rng.chance(0.28)) {
          host.spawnParticle(p.x, p.y, -p.vx * 0.15, -p.vy * 0.15, 2.8, '#ff8a1e', 0.2, true);
        }
      }

      p.x += p.vx * dt;
      p.y += p.vy * dt;

      // Collision check
      const hits = enemyHash.queryRadius(p.x, p.y, p.radius, this.queryBuf, true);
      let destroyed = false;

      for (let h = 0; h < hits.length; h++) {
        const e = hits[h];
        if (!e.alive || p.hitIds.has(e.id)) continue;
        p.hitIds.add(e.id);

        if (p.kind === 'missile' || p.kind === 'cluster_bomb') {
          this.detonateMissile(host, p, e.x, e.y);
          destroyed = true;
          break;
        }

        if (p.kind === 'cryo_shard') {
          e.slowTimer = Math.max(e.slowTimer, 2.0);
          if (p.evolved) {
            e.freezeTimer = Math.max(e.freezeTimer, 1.35);
          }
          // Frost mini-shatter visual
          this.spawnBurstParticles(host, e.x, e.y, '#76e4ff', '#ffffff', 4, 140);
        }

        if (p.kind === 'shotgun' && p.evolved) {
          e.burnTimer = Math.max(e.burnTimer, 2.2);
          e.burnDps = Math.max(e.burnDps, p.damage * 0.55);
          if (p.explosionRadius > 0) {
            this.shockwaves.push({
              x: e.x,
              y: e.y,
              radius: 4,
              maxRadius: p.explosionRadius,
              color: '#ff6d00',
              lineWidth: 2.5,
              life: 0.16,
              maxLife: 0.16,
            });
          }
        }

        const wasFrozen = e.freezeTimer > 0;
        const killed = this.applyHit(host, e, {
          damage: p.damage,
          weaponId: p.weaponId,
          synergy: p.synergy,
          knockback: p.knockback,
          sourceX: p.x - p.vx * 0.02,
          sourceY: p.y - p.vy * 0.02,
          critBonus:
            WEAPONS[p.weaponId].critBonus + (p.isCritBoost ? (p.evolved ? 0.45 : 0.28) : 0),
          critDmgMultOverride: p.isCritBoost && p.evolved ? 2.0 : undefined,
          isProc: p.kind === 'phantom_dagger' || p.kind === 'cryo_splinter',
        });

        if (killed && wasFrozen && p.weaponId === 'cryo_shards') {
          this.spawnCryoSplinters(host, e.x, e.y, p.damage);
        }

        if (p.pierce <= 0) {
          destroyed = true;
          break;
        }
        p.pierce -= 1;
      }

      if (destroyed) {
        this.releaseProjectileAt(i);
      }
    }

    // Keep visual effects tightly bounded for late-game readability
    if (this.shockwaves.length > MAX_SHOCKWAVES) {
      this.shockwaves.splice(0, this.shockwaves.length - MAX_SHOCKWAVES);
    }
    if (this.slashArcs.length > MAX_SLASH_ARCS) {
      this.slashArcs.splice(0, this.slashArcs.length - MAX_SLASH_ARCS);
    }
    if (this.lightningArcs.length > MAX_LIGHTNING_ARCS) {
      this.lightningArcs.splice(0, this.lightningArcs.length - MAX_LIGHTNING_ARCS);
    }
    if (this.plasmaFieldZones.length > MAX_PLASMA_FIELDS) {
      this.plasmaFieldZones.splice(0, this.plasmaFieldZones.length - MAX_PLASMA_FIELDS);
    }
    let friendlyLasers = 0;
    for (let i = 0; i < this.laserBeams.length; i++) {
      if (!this.laserBeams[i].isEnemyBeam) friendlyLasers += 1;
    }
    if (friendlyLasers > MAX_FRIENDLY_LASERS) {
      let toDrop = friendlyLasers - MAX_FRIENDLY_LASERS;
      for (let i = 0; i < this.laserBeams.length && toDrop > 0; i++) {
        if (!this.laserBeams[i].isEnemyBeam) {
          this.laserBeams.splice(i, 1);
          i -= 1;
          toDrop -= 1;
        }
      }
    }
    if (audio && feel) {
      // references used above
    }
  }

  private detonateMissile(
    host: CombatHost,
    p: ProjectileEntity,
    x: number,
    y: number,
  ): void {
    const { enemyHash, audio, feel, rng } = host;
    const rad = Math.max(40, p.explosionRadius);
    audio.playExplosion(p.evolved ? 1.15 : 0.8);
    feel.addTrauma(p.evolved ? 0.06 : 0.04, p.evolved ? 0.25 : 0.2);

    this.shockwaves.push({
      x,
      y,
      radius: 8,
      maxRadius: rad,
      color: p.evolved ? '#ff3d00' : '#ff8a1e',
      lineWidth: p.evolved ? 5 : 3.5,
      life: 0.26,
      maxLife: 0.26,
    });
    this.spawnBurstParticles(host, x, y, '#ff8a1e', '#ffe082', p.evolved ? 8 : 5, 210);

    const victims = enemyHash.queryRadius(x, y, rad, [], true);
    for (let i = 0; i < victims.length; i++) {
      const e = victims[i];
      if (!e.alive) continue;
      this.applyHit(host, e, {
        damage: p.damage,
        weaponId: p.weaponId,
        synergy: 'blast',
        knockback: p.knockback,
        sourceX: x,
        sourceY: y,
        critBonus: WEAPONS.homing_missiles.critBonus,
        isHeavy: p.evolved,
        isProc: p.kind === 'cluster_bomb',
      });
    }

    // Lv.6 Evolved Homing Missiles spawn 3 secondary cluster sub-munitions!
    if (p.kind === 'missile' && p.evolved) {
      for (let c = 0; c < 3; c++) {
        const ang = (c / 3) * Math.PI * 2 + rng.range(-0.3, 0.3);
        const sub = this.projectilePool.acquire();
        sub.active = true;
        sub.kind = 'cluster_bomb';
        sub.weaponId = p.weaponId;
        sub.synergy = 'blast';
        sub.x = x;
        sub.y = y;
        sub.prevX = x;
        sub.prevY = y;
        sub.vx = Math.cos(ang) * 260;
        sub.vy = Math.sin(ang) * 260;
        sub.radius = 8;
        sub.damage = p.damage * 0.52;
        sub.knockback = p.knockback * 0.65;
        sub.color = '#ffea00';
        sub.accentColor = '#ff3d00';
        sub.life = 0.28;
        sub.maxLife = 0.28;
        sub.pierce = 0;
        sub.evolved = false;
        sub.explosionRadius = rad * 0.65;
        sub.hitIds.clear();
        this.pushProjectile(sub);
      }
    }
  }

  private pushProjectile(p: ProjectileEntity): void {
    if (this.projectiles.length >= MAX_FRIENDLY_PROJECTILES) {
      let evictIdx = 0;
      for (let i = 0; i < this.projectiles.length; i++) {
        if (this.projectiles[i].kind !== 'boomerang') {
          evictIdx = i;
          break;
        }
      }
      this.releaseProjectileAt(evictIdx);
    }
    this.projectiles.push(p);
  }

  private releaseProjectileAt(index: number): void {
    const p = this.projectiles[index];
    const last = this.projectiles.length - 1;
    if (index !== last) {
      this.projectiles[index] = this.projectiles[last];
    }
    this.projectiles.pop();
    this.projectilePool.release(p);
  }

  private updateLaserBeams(host: CombatHost, dt: number): void {
    const { player, enemyHash } = host;
    for (let i = this.laserBeams.length - 1; i >= 0; i--) {
      const b = this.laserBeams[i];
      b.life -= dt;
      if (b.life <= 0) {
        this.laserBeams.splice(i, 1);
        continue;
      }
      if (b.rotSpeed !== 0) {
        b.angle += b.rotSpeed * dt;
        if (!b.isEnemyBeam) {
          b.x1 = player.x;
          b.y1 = player.y;
          b.x2 = player.x + Math.cos(b.angle) * b.length;
          b.y2 = player.y + Math.sin(b.angle) * b.length;
          b.tickTimer -= dt;
          if (b.tickTimer <= 0) {
            b.tickTimer = 0.14;
            this.damageEnemiesAlongBeam(host, b, enemyHash, false);
          }
        } else {
          b.x2 = b.x1 + Math.cos(b.angle) * b.length;
          b.y2 = b.y1 + Math.sin(b.angle) * b.length;
        }
      }
    }
  }

  private damageEnemiesAlongBeam(
    host: CombatHost,
    beam: LaserBeamEffect,
    enemyHash: SpatialHash<EnemyEntity>,
    shockProc: boolean,
  ): void {
    const midX = (beam.x1 + beam.x2) * 0.5;
    const midY = (beam.y1 + beam.y2) * 0.5;
    const halfLen = beam.length * 0.5 + 40;
    const candidates = enemyHash.queryRadius(midX, midY, halfLen, this.queryBuf, true);
    const dx = beam.x2 - beam.x1;
    const dy = beam.y2 - beam.y1;
    const lenSq = dx * dx + dy * dy || 1;
    const halfW = beam.width * 0.5;

    for (let i = 0; i < candidates.length; i++) {
      const e = candidates[i];
      if (!e.alive) continue;
      const t = Math.max(0, Math.min(1, ((e.x - beam.x1) * dx + (e.y - beam.y1) * dy) / lenSq));
      const px = beam.x1 + dx * t;
      const py = beam.y1 + dy * t;
      const dist = Math.hypot(e.x - px, e.y - py);
      if (dist <= halfW + e.radius) {
        this.applyHit(host, e, {
          damage: beam.damage,
          weaponId: beam.weaponId,
          synergy: 'volt',
          knockback: WEAPONS.railgun.baseKnockback,
          sourceX: beam.x1,
          sourceY: beam.y1,
          critBonus: WEAPONS.railgun.critBonus,
          isHeavy: true,
          shockProc,
        });
      }
    }
  }

  private updatePlasmaFields(host: CombatHost, dt: number): void {
    const { enemyHash } = host;
    for (let i = this.plasmaFieldZones.length - 1; i >= 0; i--) {
      const z = this.plasmaFieldZones[i];
      z.life -= dt;
      if (z.life <= 0) {
        this.plasmaFieldZones.splice(i, 1);
        continue;
      }
      z.tickTimer -= dt;
      if (z.tickTimer <= 0) {
        z.tickTimer = 0.32;
        this.shockwaves.push({
          x: z.x,
          y: z.y,
          radius: 10,
          maxRadius: z.radius,
          color: '#00f0ff',
          lineWidth: 2,
          life: 0.2,
          maxLife: 0.2,
        });
        const targets = enemyHash.queryRadius(z.x, z.y, z.radius, this.queryBuf, true);
        for (const e of targets) {
          if (!e.alive) continue;
          e.shockTimer = Math.max(e.shockTimer, 0.2);
          this.applyHit(host, e, {
            damage: z.damage,
            weaponId: 'chain_lightning',
            synergy: 'volt',
            knockback: 25,
            sourceX: z.x,
            sourceY: z.y,
            isProc: true,
          });
        }
      }
    }
  }

  private updateVisualEffects(dt: number): void {
    for (let i = this.slashArcs.length - 1; i >= 0; i--) {
      this.slashArcs[i].life -= dt;
      if (this.slashArcs[i].life <= 0) this.slashArcs.splice(i, 1);
    }
    for (let i = this.lightningArcs.length - 1; i >= 0; i--) {
      this.lightningArcs[i].life -= dt;
      if (this.lightningArcs[i].life <= 0) this.lightningArcs.splice(i, 1);
    }
    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const s = this.shockwaves[i];
      s.life -= dt;
      if (s.life <= 0) {
        this.shockwaves.splice(i, 1);
      } else {
        const progress = 1 - s.life / s.maxLife;
        s.radius = s.implode
          ? s.maxRadius * (1 - progress)
          : s.maxRadius * (0.15 + 0.85 * Math.pow(progress, 0.65));
      }
    }
    if (this.shockwaves.length > MAX_SHOCKWAVES) {
      this.shockwaves.splice(0, this.shockwaves.length - MAX_SHOCKWAVES);
    }
    if (this.slashArcs.length > MAX_SLASH_ARCS) {
      this.slashArcs.splice(0, this.slashArcs.length - MAX_SLASH_ARCS);
    }
    if (this.lightningArcs.length > MAX_LIGHTNING_ARCS) {
      this.lightningArcs.splice(0, this.lightningArcs.length - MAX_LIGHTNING_ARCS);
    }
  }

  public applyHit(
    host: CombatHost,
    enemy: EnemyEntity,
    params: {
      damage: number;
      weaponId: WeaponId;
      synergy: SynergyTag;
      knockback: number;
      sourceX: number;
      sourceY: number;
      critBonus?: number;
      critDmgMultOverride?: number;
      forceCrit?: boolean;
      isExecute?: boolean;
      isHeavy?: boolean;
      isProc?: boolean;
      shockProc?: boolean;
    },
  ): boolean {
    if (!enemy.alive) return false;
    const { player, stats, rng, audio, feel } = host;

    // Boss phase transition invulnerability (1.0s during shockwave break)
    if ((enemy.phaseInvulnTimer ?? 0) > 0) {
      enemy.hitFlash = Math.max(enemy.hitFlash, 0.05);
      if (rng.chance(0.22)) {
        host.spawnDamageText(enemy.x, enemy.y - enemy.radius, '护盾免疫', '#38bdf8', false, 1.05);
      }
      return false;
    }

    let dmg = Math.max(1, params.damage);
    if (enemy.isElite || enemy.isBoss) {
      dmg *= stats.bossDamageMult;
    }
    if (enemy.vulnerableTimer > 0) {
      dmg *= 1.2;
    }

    const nightbladeUltCrit = player.overdriveActive && player.characterId === 'nightblade';
    const critChance = Math.min(1, stats.critRate + (params.critBonus ?? 0));
    const isCrit = Boolean(params.forceCrit || nightbladeUltCrit || rng.chance(critChance));

    if (isCrit) {
      let critMult = stats.critDamage;
      if (params.critDmgMultOverride) {
        critMult *= params.critDmgMultOverride;
      }
      if (
        player.overdriveActive &&
        player.characterId === 'volt' &&
        params.synergy === 'volt'
      ) {
        critMult *= 2.0;
      }
      dmg *= critMult;
    }

    // Entrance warp-in shield: 90% damage reduction so Boss always makes an unmistakable entrance!
    const hasEntranceShield = (enemy.entranceShieldTimer ?? 0) > 0;
    if (hasEntranceShield) {
      dmg *= 0.1;
    }

    // Thunder 4pc: Volt hits apply 2s of 20% vulnerability
    if (params.synergy === 'volt' && stats.set4pc.thunder) {
      enemy.vulnerableTimer = Math.max(enemy.vulnerableTimer, 2.0);
    }

    if (params.shockProc) {
      enemy.shockTimer = Math.max(enemy.shockTimer, 0.25);
    }

    let finalDmg = Math.max(1, Math.round(dmg));

    // Anti-insta-melt Adaptive Boss Armor: cap damage per 0.25s window
    if (enemy.isBoss || enemy.archetype === 'mini_boss') {
      const capRatio = enemy.isBoss ? 0.045 : 0.08;
      const windowCap = Math.max(1, Math.round(enemy.maxHp * capRatio));
      if (enemy.bossDmgWindowTimer === undefined) {
        enemy.bossDmgWindowTimer = 0.25;
      }
      const accum = enemy.bossDmgWindowAccum ?? 0;
      const remainingAllowance = Math.max(0, windowCap - accum);
      if (remainingAllowance <= 0) {
        enemy.hitFlash = Math.max(enemy.hitFlash, 0.04);
        return false;
      }
      finalDmg = Math.min(finalDmg, remainingAllowance);
      enemy.bossDmgWindowAccum = accum + finalDmg;
    }

    enemy.hp -= finalDmg;

    // 3-Phase Boss gate checks: cleanly trigger Phase 2 (<=66%) & Phase 3 (<=33%) without skipping!
    if (enemy.isBoss && enemy.hp > 0) {
      const curPhase = enemy.bossPhase ?? 1;
      const p2Threshold = enemy.maxHp * 0.66;
      const p3Threshold = enemy.maxHp * 0.33;
      if (curPhase === 1 && enemy.hp <= p2Threshold) {
        enemy.hp = Math.max(1, Math.ceil(p2Threshold));
        enemy.bossPhase = 2;
        enemy.phaseInvulnTimer = 1.0;
        enemy.bossDmgWindowAccum = 0;
        enemy.bossDmgWindowTimer = 0.25;
        host.onBossPhaseChange?.(enemy, 2);
      } else if (curPhase === 2 && enemy.hp <= p3Threshold) {
        enemy.hp = Math.max(1, Math.ceil(p3Threshold));
        enemy.bossPhase = 3;
        enemy.phaseInvulnTimer = 1.0;
        enemy.bossDmgWindowAccum = 0;
        enemy.bossDmgWindowTimer = 0.25;
        host.onBossPhaseChange?.(enemy, 3);
      }
    } else if (enemy.isBoss && enemy.hp <= 0) {
      // Even a massive single blow can never skip Phase 2 or Phase 3!
      const curPhase = enemy.bossPhase ?? 1;
      if (curPhase === 1) {
        enemy.hp = Math.max(1, Math.ceil(enemy.maxHp * 0.66));
        enemy.bossPhase = 2;
        enemy.phaseInvulnTimer = 1.0;
        enemy.bossDmgWindowAccum = 0;
        enemy.bossDmgWindowTimer = 0.25;
        host.onBossPhaseChange?.(enemy, 2);
      } else if (curPhase === 2) {
        enemy.hp = Math.max(1, Math.ceil(enemy.maxHp * 0.33));
        enemy.bossPhase = 3;
        enemy.phaseInvulnTimer = 1.0;
        enemy.bossDmgWindowAccum = 0;
        enemy.bossDmgWindowTimer = 0.25;
        host.onBossPhaseChange?.(enemy, 3);
      }
    }

    // Track damage per weapon
    const wState = this.weapons.get(params.weaponId);
    if (wState) {
      wState.damageDealt += finalDmg;
    }

    // Hit juice: 90ms white hit flash + directional squash/stretch + knockback
    enemy.hitFlash = 0.09;
    const dx = enemy.x - params.sourceX;
    const dy = enemy.y - params.sourceY;
    const dist = Math.hypot(dx, dy) || 1;
    const nx = dx / dist;
    const ny = dy / dist;

    enemy.squashX = Math.abs(nx) >= Math.abs(ny) ? 1.32 : 0.78;
    enemy.squashY = Math.abs(nx) >= Math.abs(ny) ? 0.78 : 1.32;

    const kb = params.knockback * stats.knockbackMult * (1 - enemy.knockbackResist);
    if (kb > 2 && !enemy.isObjectiveTarget) {
      enemy.knockVx += nx * kb;
      enemy.knockVy += ny * kb;
    }

    // Sparks + popping damage number (keep minor sparks restrained for readability)
    const particleCount = host.getParticleCount ? host.getParticleCount() : 0;
    const allowSpark =
      particleCount > 55
        ? isCrit || enemy.isBoss
        : isCrit || params.isHeavy || enemy.isBoss || rng.chance(0.45);
    if (allowSpark) {
      host.spawnParticle(
        enemy.x,
        enemy.y,
        nx * rng.range(70, 180) + rng.range(-45, 45),
        ny * rng.range(70, 180) + rng.range(-45, 45),
        isCrit ? 4.2 : 2.6,
        hasEntranceShield ? '#38bdf8' : isCrit ? '#ffd54f' : '#ffffff',
        0.22,
        true,
      );
    }

    const dmgTextY = enemy.y - enemy.radius - 16;
    if (params.isExecute) {
      host.spawnDamageText(enemy.x, dmgTextY, '斩杀!', '#ff2e7a', true, 1.45);
    } else if (hasEntranceShield) {
      host.spawnDamageText(enemy.x, dmgTextY, `${finalDmg}`, '#38bdf8', false, 1.0);
    } else if (isCrit) {
      host.spawnDamageText(enemy.x, dmgTextY, `${finalDmg}!`, '#ffd54f', true, 1.38);
    } else {
      host.spawnDamageText(
        enemy.x,
        dmgTextY,
        `${finalDmg}`,
        params.synergy === 'volt' ? '#80f4ff' : '#ffffff',
        false,
        enemy.isBoss || enemy.isElite ? 1.08 : 0.95,
      );
    }

    audio.playHit(isCrit);

    if (isCrit) {
      feel.hapticImpact('crit');
      if (params.isHeavy || enemy.isElite || enemy.isBoss) {
        feel.triggerHitstop(enemy.isBoss ? 0.032 : 0.02);
        feel.addTrauma(enemy.isBoss ? 0.07 : 0.04, enemy.isBoss ? 0.28 : 0.22);
      }
    } else if (params.isHeavy && (enemy.isBoss || enemy.isElite)) {
      feel.hapticImpact('hit');
    }

    // Legendary Aspect: Execute Boom (<18% HP non-boss/non-elite instant execute + mini explosion)
    let executedByAspect = false;
    if (
      enemy.hp > 0 &&
      !enemy.isBoss &&
      !enemy.isElite &&
      !enemy.isObjectiveTarget &&
      stats.aspects.has('execute_boom') &&
      enemy.hp / enemy.maxHp < 0.18
    ) {
      enemy.hp = 0;
      executedByAspect = true;
      this.legendaryProcCounts.execute_boom += 1;
      host.spawnDamageText(enemy.x, enemy.y - enemy.radius - 10, '处决!', '#ff2e7a', true, 1.5);
      this.shockwaves.push({
        x: enemy.x,
        y: enemy.y,
        radius: 6,
        maxRadius: 72 * stats.areaMult,
        color: '#ff2e7a',
        lineWidth: 3.5,
        life: 0.22,
        maxLife: 0.22,
      });
    }

    // Crit procs (guarded by !isProc to prevent infinite loops)
    if (isCrit && !params.isProc) {
      // Legendary Aspect: Lightning Crit (30% free chain lightning)
      if (
        stats.aspects.has('lightning_crit') &&
        this.lightningProcCd <= 0 &&
        rng.chance(0.3)
      ) {
        this.lightningProcCd = 0.14;
        this.legendaryProcCounts.lightning_crit += 1;
        this.fireChainLightning(host, undefined, true, enemy);
      }

      // Phantom 4pc: Crit spawns extra shadow dagger
      if (stats.set4pc.phantom && this.phantomProcCd <= 0) {
        this.phantomProcCd = 0.14;
        this.spawnPhantomDagger(host, enemy.x, enemy.y, finalDmg);
      }

      // Nova 4pc: Crit always triggers flame aftershock
      if (stats.set4pc.nova && this.novaProcCd <= 0) {
        this.novaProcCd = 0.16;
        const afterRad = 68 * stats.areaMult;
        this.shockwaves.push({
          x: enemy.x,
          y: enemy.y,
          radius: 8,
          maxRadius: afterRad,
          color: '#ff8a1e',
          lineWidth: 3,
          life: 0.2,
          maxLife: 0.2,
        });
        const near = host.enemyHash.queryRadius(enemy.x, enemy.y, afterRad, [], true);
        for (const other of near) {
          if (!other.alive || other.id === enemy.id) continue;
          this.applyHit(host, other, {
            damage: finalDmg * 0.38,
            weaponId: params.weaponId,
            synergy: 'blast',
            knockback: 90,
            sourceX: enemy.x,
            sourceY: enemy.y,
            isProc: true,
          });
        }
      }
    }

    if (enemy.hp <= 0) {
      enemy.alive = false;
      const deathX = enemy.x;
      const deathY = enemy.y;
      const wasFrozen = enemy.freezeTimer > 0;

      // Death burst particles (crisp & bounded)
      this.spawnBurstParticles(
        host,
        deathX,
        deathY,
        enemy.color,
        enemy.coreColor,
        enemy.isBoss ? 22 : enemy.isElite ? 12 : 5,
        enemy.isBoss ? 320 : 185,
      );

      if (executedByAspect) {
        const boomVictims = host.enemyHash.queryRadius(deathX, deathY, 72 * stats.areaMult, [], true);
        for (const v of boomVictims) {
          if (!v.alive || v.id === enemy.id) continue;
          this.applyHit(host, v, {
            damage: enemy.maxHp * 0.35 + 24 * stats.damageMult,
            weaponId: params.weaponId,
            synergy: 'blast',
            knockback: 140,
            sourceX: deathX,
            sourceY: deathY,
            isProc: true,
          });
        }
      }

      // Legendary Aspect: Kill Shockwave (22% neon chain shockwave)
      if (
        !params.isProc &&
        stats.aspects.has('kill_shockwave') &&
        this.killShockCd <= 0 &&
        rng.chance(0.22)
      ) {
        this.killShockCd = 0.08;
        this.legendaryProcCounts.kill_shockwave += 1;
        const rad = 88 * stats.areaMult;
        this.shockwaves.push({
          x: deathX,
          y: deathY,
          radius: 8,
          maxRadius: rad,
          color: '#ff8a1e',
          lineWidth: 3.5,
          life: 0.24,
          maxLife: 0.24,
        });
        const near = host.enemyHash.queryRadius(deathX, deathY, rad, [], true);
        for (const v of near) {
          if (!v.alive || v.id === enemy.id) continue;
          this.applyHit(host, v, {
            damage: 28 * stats.damageMult,
            weaponId: params.weaponId,
            synergy: 'blast',
            knockback: 160,
            sourceX: deathX,
            sourceY: deathY,
            isProc: true,
          });
        }
      }

      // Cryo evolved shatter when frozen enemy dies from any weapon
      if (wasFrozen && this.weapons.get('cryo_shards')?.evolved) {
        this.spawnCryoSplinters(host, deathX, deathY, 24 * stats.damageMult);
      }

      host.onEnemyKilled(enemy, params.weaponId);
      return true;
    }

    return false;
  }

  private buildJaggedPoints(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    segments: number,
    rng: SeededRng,
  ): Array<{ x: number; y: number }> {
    const pts: Array<{ x: number; y: number }> = [{ x: x1, y: y1 }];
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy) || 1;
    const perpX = -dy / len;
    const perpY = dx / len;
    const jitter = Math.min(28, len * 0.14);

    for (let i = 1; i < segments; i++) {
      const t = i / segments;
      const offset = rng.range(-jitter, jitter);
      pts.push({
        x: x1 + dx * t + perpX * offset,
        y: y1 + dy * t + perpY * offset,
      });
    }
    pts.push({ x: x2, y: y2 });
    return pts;
  }

  private spawnBurstParticles(
    host: CombatHost,
    x: number,
    y: number,
    colorA: string,
    colorB: string,
    count: number,
    maxSpeed: number,
  ): void {
    const particleCount = host.getParticleCount ? host.getParticleCount() : 0;
    const effectiveCount = particleCount > 55 ? Math.min(count, 2) : count;
    for (let i = 0; i < effectiveCount; i++) {
      const ang = host.rng.range(0, Math.PI * 2);
      const spd = host.rng.range(maxSpeed * 0.25, maxSpeed);
      host.spawnParticle(
        x,
        y,
        Math.cos(ang) * spd,
        Math.sin(ang) * spd,
        host.rng.range(2.2, 5.4),
        i % 3 === 0 ? colorB : colorA,
        host.rng.range(0.18, 0.45),
        true,
      );
    }
  }

  public getPoolStats(): { activeProjectiles: number; pooledProjectiles: number } {
    return {
      activeProjectiles: this.projectiles.length,
      pooledProjectiles: this.projectilePool.available,
    };
  }
}

export function normalizeAngle(a: number): number {
  let out = a;
  while (out > Math.PI) out -= Math.PI * 2;
  while (out < -Math.PI) out += Math.PI * 2;
  return out;
}

export { MAX_DAMAGE_TEXTS, MAX_PARTICLES };
