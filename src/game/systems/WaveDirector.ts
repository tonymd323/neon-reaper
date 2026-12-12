import { BIOMES, ENEMIES } from '../data/catalog';
import { SeededRng } from '../core/Rng';
import type {
  BiomeId,
  EnemyArchetypeId,
  StageConfig,
  StageHazard,
} from '../types';
import type {
  BossTelegraph,
  EnemyBulletEntity,
  EnemyEntity,
  LaserBeamEffect,
  PlayerRuntime,
  ShockwaveEffect,
} from './WeaponSystem';

export interface WaveDirectorHost {
  player: PlayerRuntime;
  stageConfig: StageConfig;
  biomeShiftCount: number;
  enemies: EnemyEntity[];
  enemyBullets: EnemyBulletEntity[];
  bossTelegraphs: BossTelegraph[];
  laserBeams: LaserBeamEffect[];
  shockwaves: ShockwaveEffect[];
  rng: SeededRng;
  spawnEnemy(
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
  ): EnemyEntity;
  spawnEnemyBullet(
    x: number,
    y: number,
    vx: number,
    vy: number,
    damage: number,
    color: string,
    radius?: number,
    options?: { homing?: boolean; life?: number },
  ): void;
  showBanner(text: string): void;
  onBossWarning(): void;
  onBossSlam?(x: number, y: number): void;
  onBossPhaseChange?(enemy: EnemyEntity, newPhase: 2 | 3): void;
  onDamagePlayer(amount: number, sourceX: number, sourceY: number): void;
}

const MAX_ACTIVE_ENEMIES = 320;

export class WaveDirector {
  private spawnTimer = 0.25;
  private triggeredEvents = new Set<string>();
  private nextEndlessMiniSec = 95;
  private nextEndlessBossSec = 120;
  private nextEndlessRingSec = 150;
  private endlessBossCount = 0;

  public reset(): void {
    this.spawnTimer = 0.2;
    this.triggeredEvents.clear();
    this.nextEndlessMiniSec = 95;
    this.nextEndlessBossSec = 120;
    this.nextEndlessRingSec = 150;
    this.endlessBossCount = 0;
  }

  public update(host: WaveDirectorHost, elapsedSec: number, dt: number): void {
    const { stageConfig, player, rng } = host;

    // 1. Trigger scripted pacing events
    if (stageConfig.mode === 'stage') {
      this.checkStageMilestones(host, elapsedSec);
    } else {
      this.checkEndlessMilestones(host, elapsedSec);
    }

    // 2. Continuous horde spawning (snappy early game, escalating mid-to-late pressure)
    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0 && host.enemies.length < MAX_ACTIVE_ENEMIES) {
      const timeFactor = 1 + elapsedSec / 58;
      const baseInterval = Math.max(0.2, 0.98 / (timeFactor * stageConfig.spawnRateMultiplier));
      this.spawnTimer = baseInterval;

      const batchSize = Math.min(
        16,
        Math.max(2, Math.floor((2.2 + elapsedSec / 38) * Math.sqrt(stageConfig.spawnRateMultiplier))),
      );

      const favored = BIOMES[stageConfig.biome].favoredEnemies;
      const hpScale = this.computeTimeHpScale(stageConfig, elapsedSec, host.biomeShiftCount);
      const dmgScale =
        stageConfig.enemyDamageMultiplier * (1 + elapsedSec / 180 + host.biomeShiftCount * 0.14);

      for (let i = 0; i < batchSize; i++) {
        if (host.enemies.length >= MAX_ACTIVE_ENEMIES) break;
        const archetype = this.pickEnemyArchetype(elapsedSec, favored, rng);
        const ang = rng.range(0, Math.PI * 2);
        const dist = rng.range(360, 520);
        host.spawnEnemy(
          archetype,
          player.x + Math.cos(ang) * dist,
          player.y + Math.sin(ang) * dist,
          {
            hpScale,
            speedScale: stageConfig.enemySpeedMultiplier,
            dmgScale,
          },
        );
      }
    }

    // 3. Update enemy AI, status effects, & boss telegraphed patterns
    this.updateEnemiesAi(host, elapsedSec, dt);
    this.updateEnemyBullets(host, dt);
    this.updateEnemyBeams(host);
    this.updateTelegraphs(host, dt);
  }

  private computeTimeHpScale(
    config: StageConfig,
    elapsedSec: number,
    biomeShifts: number,
  ): number {
    // Early 0-45s stays crisp & rewarding; mid-to-late curves meaningfully upward
    const ramp =
      config.mode === 'endless'
        ? 1 + elapsedSec / 44 + Math.pow(elapsedSec / 118, 2.1) + biomeShifts * 0.65
        : 1 + elapsedSec / 50 + Math.pow(elapsedSec / 135, 2.05);
    const tierRamp = 1 + Math.max(0, config.tier - 1) * 0.12 * Math.min(1.5, elapsedSec / 180);
    return config.enemyHpMultiplier * ramp * tierRamp;
  }

  private pickEnemyArchetype(
    elapsedSec: number,
    favored: EnemyArchetypeId[],
    rng: SeededRng,
  ): EnemyArchetypeId {
    if (elapsedSec < 25) {
      return rng.chance(0.78) ? 'swarmer' : favored[0] ?? 'swarmer';
    }
    if (elapsedSec < 70) {
      const pool: EnemyArchetypeId[] = ['swarmer', 'swarmer', 'charger', favored[1] ?? 'shooter'];
      return rng.pick(pool);
    }
    if (elapsedSec < 140) {
      const pool: EnemyArchetypeId[] = [
        'swarmer',
        'charger',
        'shooter',
        'splitter',
        ...favored,
      ];
      return rng.pick(pool);
    }
    const latePool: EnemyArchetypeId[] = [
      'swarmer',
      'charger',
      'shooter',
      'splitter',
      'tank',
      'assassin',
      ...favored,
    ];
    return rng.pick(latePool);
  }

  private checkStageMilestones(host: WaveDirectorHost, elapsedSec: number): void {
    const { player, stageConfig, rng } = host;
    const hpScale = this.computeTimeHpScale(stageConfig, elapsedSec, 0);
    const dmgScale = stageConfig.enemyDamageMultiplier * (1 + elapsedSec / 180);

    // 1:00 Mini-Boss
    if (elapsedSec >= 60 && !this.triggeredEvents.has('stage_miniboss_60')) {
      this.triggeredEvents.add('stage_miniboss_60');
      const ang = rng.range(0, Math.PI * 2);
      host.spawnEnemy(
        'mini_boss',
        player.x + Math.cos(ang) * 420,
        player.y + Math.sin(ang) * 420,
        { hpScale: hpScale * 1.05, dmgScale, speedScale: stageConfig.enemySpeedMultiplier },
      );
      host.onBossWarning();
      host.showBanner('⚠ 精英猎杀者来袭！击败掉落超级补给箱');
    }

    // 1:45 120+ Fragile Glow-Bug Encirclement Ring!
    if (elapsedSec >= 105 && !this.triggeredEvents.has('stage_ring_105')) {
      this.triggeredEvents.add('stage_ring_105');
      this.spawnEncirclementRing(host, 124, hpScale * 0.34);
      host.showBanner('💥 荧光虫潮合围！尽情收割！');
    }

    // 2:20 Mid-Stage Vanguard Elite for higher mid-game tension
    if (elapsedSec >= 140 && !this.triggeredEvents.has('stage_vanguard_140')) {
      this.triggeredEvents.add('stage_vanguard_140');
      const ang = rng.range(0, Math.PI * 2);
      host.spawnEnemy(
        'mini_boss',
        player.x + Math.cos(ang) * 420,
        player.y + Math.sin(ang) * 420,
        {
          hpScale: hpScale * 1.12,
          dmgScale: dmgScale * 1.05,
          speedScale: stageConfig.enemySpeedMultiplier * 1.05,
          nameOverride: '虚空先锋猎手',
        },
      );
      host.onBossWarning();
      host.showBanner('⚠ 虚空先锋猎手突袭！小心高速冲锋！');
    }

    // 3:00 Twin Elites
    if (elapsedSec >= 180 && !this.triggeredEvents.has('stage_twins_180')) {
      this.triggeredEvents.add('stage_twins_180');
      const baseAng = rng.range(0, Math.PI * 2);
      for (let i = 0; i < 2; i++) {
        const ang = baseAng + i * Math.PI;
        host.spawnEnemy(
          'mini_boss',
          player.x + Math.cos(ang) * 430,
          player.y + Math.sin(ang) * 430,
          {
            hpScale: hpScale * 1.15,
            dmgScale: dmgScale * 1.08,
            speedScale: stageConfig.enemySpeedMultiplier * 1.04,
            nameOverride: i === 0 ? '双子猎杀者·α' : '双子猎杀者·β',
          },
        );
      }
      host.onBossWarning();
      host.showBanner('⚠⚠ 双子精英降临！双倍战利品！');
    }

    // 3:45 Pre-Boss Siege Elite
    if (elapsedSec >= 225 && !this.triggeredEvents.has('stage_siege_225')) {
      this.triggeredEvents.add('stage_siege_225');
      const ang = rng.range(0, Math.PI * 2);
      host.spawnEnemy(
        'mini_boss',
        player.x + Math.cos(ang) * 420,
        player.y + Math.sin(ang) * 420,
        {
          hpScale: hpScale * 1.2,
          dmgScale: dmgScale * 1.1,
          speedScale: stageConfig.enemySpeedMultiplier * 1.06,
          nameOverride: '铁壁破坏者',
        },
      );
      host.onBossWarning();
      host.showBanner('⚠ 铁壁破坏者压境！终局倒计时！');
    }

    // 4:30 Final Boss OMEGA NEXUS (3-Phase Epic Duel!)
    if (elapsedSec >= 270 && !this.triggeredEvents.has('stage_boss_270')) {
      this.triggeredEvents.add('stage_boss_270');
      host.spawnEnemy('boss', player.x, player.y - 420, {
        hpScale: hpScale * 1.15,
        dmgScale: dmgScale * 1.15,
        speedScale: stageConfig.enemySpeedMultiplier,
        isFinalBoss: true,
        nameOverride: 'OMEGA NEXUS',
      });
      host.onBossWarning();
      host.showBanner('☠ 终极 BOSS「OMEGA NEXUS」降临！三阶段决战！');
    }
  }

  private checkEndlessMilestones(host: WaveDirectorHost, elapsedSec: number): void {
    const { player, stageConfig, rng } = host;
    const hpScale = this.computeTimeHpScale(stageConfig, elapsedSec, host.biomeShiftCount);
    const dmgScale =
      stageConfig.enemyDamageMultiplier * (1 + elapsedSec / 180 + host.biomeShiftCount * 0.14);

    // 55s early mini-boss so endless has an early chest spike
    if (elapsedSec >= 55 && !this.triggeredEvents.has('endless_mini_55')) {
      this.triggeredEvents.add('endless_mini_55');
      const ang = rng.range(0, Math.PI * 2);
      host.spawnEnemy(
        'mini_boss',
        player.x + Math.cos(ang) * 410,
        player.y + Math.sin(ang) * 410,
        { hpScale, dmgScale, speedScale: stageConfig.enemySpeedMultiplier },
      );
      host.onBossWarning();
      host.showBanner('⚠ 无尽先遣精英降临！');
    }

    // Recurring roaming elites every 80s for steady mid/late challenge
    if (elapsedSec >= this.nextEndlessMiniSec) {
      this.nextEndlessMiniSec += 80;
      const ang = rng.range(0, Math.PI * 2);
      host.spawnEnemy(
        'mini_boss',
        player.x + Math.cos(ang) * 420,
        player.y + Math.sin(ang) * 420,
        {
          hpScale: hpScale * 1.08,
          dmgScale,
          speedScale: stageConfig.enemySpeedMultiplier * 1.05,
        },
      );
      host.onBossWarning();
      host.showBanner('⚠ 精英猎杀者来袭！');
    }

    // Every 120s escalating 3-Phase Boss cycle
    if (elapsedSec >= this.nextEndlessBossSec) {
      this.endlessBossCount += 1;
      this.nextEndlessBossSec += 120;
      const ang = rng.range(0, Math.PI * 2);
      host.spawnEnemy(
        'boss',
        player.x + Math.cos(ang) * 440,
        player.y + Math.sin(ang) * 440,
        {
          hpScale: hpScale * (1.0 + this.endlessBossCount * 0.25),
          dmgScale: dmgScale * (1 + this.endlessBossCount * 0.12),
          speedScale: stageConfig.enemySpeedMultiplier,
          isFinalBoss: false,
          nameOverride: `OMEGA NEXUS Mk.${this.endlessBossCount}`,
        },
      );
      host.onBossWarning();
      host.showBanner(`☠ 周期 BOSS「OMEGA NEXUS Mk.${this.endlessBossCount}」降临！`);
    }

    // Periodic fragile glow-bug ring for cathartic horde mowing
    if (elapsedSec >= this.nextEndlessRingSec) {
      this.nextEndlessRingSec += 150;
      this.spawnEncirclementRing(host, 120, hpScale * 0.32);
      host.showBanner('💥 虚空荧光虫潮合围！');
    }
  }

  private spawnEncirclementRing(
    host: WaveDirectorHost,
    count: number,
    hpScale: number,
  ): void {
    const { player, stageConfig } = host;
    const ringRadius = 420;
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2;
      const jitter = (i % 2 === 0 ? 1 : -1) * 18;
      host.spawnEnemy(
        'swarmer',
        player.x + Math.cos(ang) * (ringRadius + jitter),
        player.y + Math.sin(ang) * (ringRadius + jitter),
        {
          hpScale,
          speedScale: stageConfig.enemySpeedMultiplier * 0.92,
          dmgScale: stageConfig.enemyDamageMultiplier * 0.85,
        },
      );
    }
  }

  private updateEnemiesAi(host: WaveDirectorHost, elapsedSec: number, dt: number): void {
    const { player, enemies, stageConfig, rng } = host;

    for (let i = 0; i < enemies.length; i++) {
      const e = enemies[i];
      if (!e.alive) continue;

      // Status effect timers
      if (e.hitFlash > 0) e.hitFlash = Math.max(0, e.hitFlash - dt);
      if (e.slowTimer > 0) e.slowTimer = Math.max(0, e.slowTimer - dt);
      if (e.freezeTimer > 0) e.freezeTimer = Math.max(0, e.freezeTimer - dt);
      if (e.shockTimer > 0) e.shockTimer = Math.max(0, e.shockTimer - dt);
      if (e.vulnerableTimer > 0) e.vulnerableTimer = Math.max(0, e.vulnerableTimer - dt);

      // Boss shield, phase invulnerability & adaptive armor window timers
      if ((e.entranceShieldTimer ?? 0) > 0) {
        e.entranceShieldTimer = Math.max(0, (e.entranceShieldTimer ?? 0) - dt);
      }
      if ((e.phaseInvulnTimer ?? 0) > 0) {
        e.phaseInvulnTimer = Math.max(0, (e.phaseInvulnTimer ?? 0) - dt);
      }
      if (e.isBoss || e.archetype === 'mini_boss') {
        e.bossDmgWindowTimer = (e.bossDmgWindowTimer ?? 0.25) - dt;
        if (e.bossDmgWindowTimer <= 0) {
          e.bossDmgWindowTimer = 0.25;
          e.bossDmgWindowAccum = 0;
        }
      }

      // Spring elastic squash recovery back toward (1, 1)
      e.squashX += (1 - e.squashX) * Math.min(1, dt * 16);
      e.squashY += (1 - e.squashY) * Math.min(1, dt * 16);

      // Burn DoT (respects boss shields/invuln & phase gates; leaves alive=true for cleanupDeadEnemies)
      if (e.burnTimer > 0) {
        e.burnTimer -= dt;
        if ((e.phaseInvulnTimer ?? 0) <= 0) {
          const shieldFactor = (e.entranceShieldTimer ?? 0) > 0 ? 0.1 : 1;
          this.applyEnvDamageToEnemy(host, e, e.burnDps * shieldFactor * dt);
          if (e.hp <= 0) {
            continue;
          }
        }
      }

      // Objective targets have custom movement
      if (e.isObjectiveTarget) {
        if (e.objectiveType === 'hunt_golden') {
          // Flee from player while curving tangentially
          const dx = e.x - player.x;
          const dy = e.y - player.y;
          const dist = Math.hypot(dx, dy) || 1;
          const fleeX = dx / dist;
          const fleeY = dy / dist;
          const tangX = -fleeY;
          const tangY = fleeX;
          const spd = e.speed * (e.slowTimer > 0 ? 0.65 : 1);
          e.vx = (fleeX * 0.72 + tangX * 0.68) * spd;
          e.vy = (fleeY * 0.72 + tangY * 0.68) * spd;
          e.x += e.vx * dt;
          e.y += e.vy * dt;
        }
        continue;
      }

      // Knockback decay
      const kbDecay = Math.exp(-10 * dt);
      e.knockVx *= kbDecay;
      e.knockVy *= kbDecay;
      if (Math.abs(e.knockVx) < 1) e.knockVx = 0;
      if (Math.abs(e.knockVy) < 1) e.knockVy = 0;

      // Frozen / stunned enemies cannot self-propel
      if (e.freezeTimer > 0) {
        e.x += e.knockVx * dt;
        e.y += e.knockVy * dt;
        continue;
      }

      const speedMod =
        (e.slowTimer > 0 ? 0.52 : 1) * (e.shockTimer > 0 ? 0.35 : 1);
      const dx = player.x - e.x;
      const dy = player.y - e.y;
      const dist = Math.hypot(dx, dy) || 1;
      const nx = dx / dist;
      const ny = dy / dist;

      // Teleport distant stragglers smoothly closer so hordes stay dense
      if (!e.isBoss && !e.isElite && dist > 860) {
        const wrapAng = rng.range(0, Math.PI * 2);
        e.x = player.x + Math.cos(wrapAng) * 470;
        e.y = player.y + Math.sin(wrapAng) * 470;
        continue;
      }

      if (e.archetype === 'boss') {
        this.stepBossAi(host, e, nx, ny, dist, speedMod, dt);
      } else if (e.archetype === 'mini_boss') {
        this.stepMiniBossAi(host, e, nx, ny, dist, speedMod, elapsedSec, dt);
      } else if (e.archetype === 'shooter') {
        const desiredDist = 260;
        if (dist > desiredDist + 30) {
          e.vx = nx * e.speed * speedMod;
          e.vy = ny * e.speed * speedMod;
        } else if (dist < desiredDist - 60) {
          e.vx = -nx * e.speed * 0.55 * speedMod;
          e.vy = -ny * e.speed * 0.55 * speedMod;
        } else {
          e.vx = -ny * e.speed * 0.4 * speedMod;
          e.vy = nx * e.speed * 0.4 * speedMod;
        }
        e.aiTimer -= dt;
        if (e.aiTimer <= 0 && dist < 460) {
          e.aiTimer = 2.05;
          const bulletSpd = 280 * (1 + Math.min(0.35, elapsedSec / 360));
          host.spawnEnemyBullet(e.x, e.y, nx * bulletSpd, ny * bulletSpd, e.damage, '#00e5ff', 6);
        }
      } else if (e.archetype === 'charger' || e.archetype === 'assassin') {
        e.aiTimer -= dt;
        if (e.aiState === 'dash') {
          e.vx = e.dashDirX * e.speed * 2.2 * speedMod;
          e.vy = e.dashDirY * e.speed * 2.2 * speedMod;
          if (e.aiTimer <= 0) {
            e.aiState = 'chase';
            e.aiTimer = e.archetype === 'assassin' ? 1.9 : 2.75;
          }
        } else {
          e.vx = nx * e.speed * speedMod;
          e.vy = ny * e.speed * speedMod;
          if (e.aiTimer <= 0 && dist < 330) {
            e.aiState = 'dash';
            e.dashDirX = nx;
            e.dashDirY = ny;
            e.aiTimer = 0.44;
          }
        }
      } else {
        e.vx = nx * e.speed * speedMod;
        e.vy = ny * e.speed * speedMod;
      }

      e.x += (e.vx + e.knockVx) * dt;
      e.y += (e.vy + e.knockVy) * dt;

      // Apply biome hazards to enemies (lava burns, cryo slows, void vortex pulls!)
      this.applyBiomeHazardsToEnemy(host, e, stageConfig.hazards, dt);
    }
  }

  private applyEnvDamageToEnemy(host: WaveDirectorHost, e: EnemyEntity, rawDmg: number): void {
    if (rawDmg <= 0 || !e.alive) return;
    if ((e.phaseInvulnTimer ?? 0) > 0) return;

    let dmg = rawDmg;
    if (e.isBoss || e.archetype === 'mini_boss') {
      const capRatio = e.isBoss ? 0.045 : 0.08;
      const windowCap = Math.max(1, Math.round(e.maxHp * capRatio));
      const accum = e.bossDmgWindowAccum ?? 0;
      const allowance = Math.max(0, windowCap - accum);
      if (allowance <= 0) return;
      dmg = Math.min(dmg, allowance);
      e.bossDmgWindowAccum = accum + dmg;
    }

    e.hp -= dmg;

    if (e.isBoss) {
      const curPhase = e.bossPhase ?? 1;
      const p2Threshold = e.maxHp * 0.66;
      const p3Threshold = e.maxHp * 0.33;
      if (curPhase === 1 && e.hp <= p2Threshold) {
        e.hp = Math.max(1, Math.ceil(p2Threshold));
        e.bossPhase = 2;
        e.phaseInvulnTimer = 1.0;
        e.bossDmgWindowAccum = 0;
        e.bossDmgWindowTimer = 0.25;
        host.onBossPhaseChange?.(e, 2);
      } else if (curPhase === 2 && e.hp <= p3Threshold) {
        e.hp = Math.max(1, Math.ceil(p3Threshold));
        e.bossPhase = 3;
        e.phaseInvulnTimer = 1.0;
        e.bossDmgWindowAccum = 0;
        e.bossDmgWindowTimer = 0.25;
        host.onBossPhaseChange?.(e, 3);
      }
    }
  }

  private stepMiniBossAi(
    host: WaveDirectorHost,
    e: EnemyEntity,
    nx: number,
    ny: number,
    dist: number,
    speedMod: number,
    elapsedSec: number,
    dt: number,
  ): void {
    // Dramatic brief entrance glide while warp-in shield is active
    if ((e.entranceShieldTimer ?? 0) > 0.3) {
      e.vx = nx * e.speed * 0.6 * speedMod;
      e.vy = ny * e.speed * 0.6 * speedMod;
      return;
    }

    e.aiTimer -= dt;
    if (e.aiState === 'dash') {
      e.vx = e.dashDirX * e.speed * 2.85 * speedMod;
      e.vy = e.dashDirY * e.speed * 2.85 * speedMod;
      if (e.aiTimer <= 0) {
        e.aiState = 'chase';
        e.aiTimer = 2.25;
      }
      return;
    }

    e.vx = nx * e.speed * speedMod;
    e.vy = ny * e.speed * speedMod;

    if (e.aiTimer <= 0 && dist < 500) {
      if (host.rng.chance(0.55)) {
        // 5-way (7-way late) fast neon spread shot
        const halfSpread = elapsedSec >= 150 ? 3 : 2;
        const base = Math.atan2(ny, nx);
        const bulletSpd = 300;
        for (let i = -halfSpread; i <= halfSpread; i++) {
          const ang = base + i * 0.2;
          host.spawnEnemyBullet(
            e.x,
            e.y,
            Math.cos(ang) * bulletSpd,
            Math.sin(ang) * bulletSpd,
            e.damage * 0.85,
            '#ffea00',
            7,
          );
        }
        e.aiTimer = 2.4;
      } else {
        // Dash attack
        e.aiState = 'dash';
        e.dashDirX = nx;
        e.dashDirY = ny;
        e.aiTimer = 0.5;
      }
    }
  }

  private stepBossAi(
    host: WaveDirectorHost,
    e: EnemyEntity,
    nx: number,
    ny: number,
    _dist: number,
    speedMod: number,
    dt: number,
  ): void {
    const phase = e.bossPhase ?? 1;

    // During phase break shockwave invulnerability, hover dramatically in place
    if ((e.phaseInvulnTimer ?? 0) > 0) {
      e.vx = 0;
      e.vy = 0;
      return;
    }

    // During initial warp-in entrance shield, glide ominously toward player
    if ((e.entranceShieldTimer ?? 0) > 0.35) {
      e.vx = nx * e.speed * 0.55 * speedMod;
      e.vy = ny * e.speed * 0.55 * speedMod;
      e.aiTimer = Math.max(e.aiTimer, 0.55);
      return;
    }

    const phaseSpeedMult = phase === 3 ? 1.3 : phase === 2 ? 1.18 : 1.0;
    e.aiTimer -= dt;

    // Phase 2/3 Spiral Bullet Storm channel state
    if (e.aiState === 'shoot') {
      e.vx = nx * e.speed * 0.35 * speedMod;
      e.vy = ny * e.speed * 0.35 * speedMod;
      e.bossSpiralTimer = (e.bossSpiralTimer ?? 0) - dt;
      if (e.bossSpiralTimer <= 0) {
        e.bossSpiralTimer = phase === 3 ? 0.11 : 0.13;
        e.bossSpiralAngle = (e.bossSpiralAngle ?? 0) + 0.42;
        const arms = phase === 3 ? 3 : 2;
        const bulletSpd = phase === 3 ? 285 : 265;
        for (let a = 0; a < arms; a++) {
          const ang = e.bossSpiralAngle + (a / arms) * Math.PI * 2;
          host.spawnEnemyBullet(
            e.x,
            e.y,
            Math.cos(ang) * bulletSpd,
            Math.sin(ang) * bulletSpd,
            e.damage * 0.8,
            phase === 3 ? '#ffea00' : '#ff2e7a',
            8,
          );
        }
      }
      if (e.aiTimer <= 0) {
        e.aiState = 'chase';
        e.aiTimer = phase === 3 ? 1.45 : 1.85;
      }
      return;
    }

    // Windup telegraph state (single sweeping laser, Phase 3 cross-grid twin laser, or dash slam)
    if (e.aiState === 'windup') {
      e.vx = 0;
      e.vy = 0;
      if (e.aiTimer <= 0) {
        const encMag = Math.hypot(e.dashDirX, e.dashDirY);
        if (encMag > 2.5) {
          // Phase 3 Cross-Grid Twin Laser Sweep (encoded by magnitude ~ 3.0)
          const baseAng = Math.atan2(e.dashDirY, e.dashDirX);
          const length = 740;
          const sweepDir = host.rng.chance(0.5) ? 1 : -1;
          for (let k = 0; k < 4; k++) {
            const ang = baseAng + (k * Math.PI) / 2;
            host.laserBeams.push({
              x1: e.x,
              y1: e.y,
              x2: e.x + Math.cos(ang) * length,
              y2: e.y + Math.sin(ang) * length,
              angle: ang,
              length,
              width: 30,
              color: '#ff1744',
              accentColor: '#ffea00',
              life: 1.05,
              maxLife: 1.05,
              rotSpeed: sweepDir * 0.68,
              damage: e.damage * 1.15,
              weaponId: 'railgun',
              tickTimer: 0,
              evolved: true,
              isEnemyBeam: true,
            });
            this.checkEnemyBeamHitPlayer(host, e.x, e.y, ang, length, 30, e.damage * 1.15);
          }
          e.aiState = 'chase';
          e.aiTimer = 1.95;
        } else if (encMag > 1.5) {
          // Phase 1/2 Telegraphed Sweeping Crimson Laser (encoded by magnitude ~ 2.0)
          const ang = Math.atan2(e.dashDirY, e.dashDirX);
          const length = 700;
          const sweepDir = host.rng.chance(0.5) ? 1 : -1;
          host.laserBeams.push({
            x1: e.x,
            y1: e.y,
            x2: e.x + Math.cos(ang) * length,
            y2: e.y + Math.sin(ang) * length,
            angle: ang,
            length,
            width: 34,
            color: '#ff1744',
            accentColor: '#ffea00',
            life: 0.72,
            maxLife: 0.72,
            rotSpeed: sweepDir * 0.52,
            damage: e.damage * 1.15,
            weaponId: 'railgun',
            tickTimer: 0,
            evolved: false,
            isEnemyBeam: true,
          });
          this.checkEnemyBeamHitPlayer(host, e.x, e.y, ang, length, 34, e.damage * 1.15);
          e.aiState = 'chase';
          e.aiTimer = phase === 1 ? 2.2 : 1.85;
        } else {
          // High-speed dash slam!
          e.aiState = 'dash';
          e.aiTimer = phase === 3 ? 0.46 : phase === 2 ? 0.5 : 0.55;
        }
      }
      return;
    }

    if (e.aiState === 'dash') {
      const dashMult = phase === 3 ? 4.8 : phase === 2 ? 4.35 : 3.8;
      e.vx = e.dashDirX * e.speed * dashMult * speedMod;
      e.vy = e.dashDirY * e.speed * dashMult * speedMod;
      if (e.aiTimer <= 0) {
        // Slam shockwave on arrival
        const slamRad = phase === 3 ? 170 : phase === 2 ? 155 : 138;
        host.shockwaves.push({
          x: e.x,
          y: e.y,
          radius: 18,
          maxRadius: slamRad,
          color: phase === 3 ? '#ffea00' : '#ff1744',
          lineWidth: 7,
          life: 0.36,
          maxLife: 0.36,
        });
        host.onBossSlam?.(e.x, e.y);
        const pDist = Math.hypot(host.player.x - e.x, host.player.y - e.y);
        if (pDist <= slamRad + host.player.radius) {
          host.onDamagePlayer(e.damage * 1.15, e.x, e.y);
        }

        // Phase 2/3 emit radial burst ring on slam impact!
        if (phase >= 2) {
          const burstCount = phase === 3 ? 10 : 8;
          const offset = Math.atan2(ny, nx);
          for (let k = 0; k < burstCount; k++) {
            const ang = offset + (k / burstCount) * Math.PI * 2;
            host.spawnEnemyBullet(
              e.x,
              e.y,
              Math.cos(ang) * 265,
              Math.sin(ang) * 265,
              e.damage * 0.8,
              phase === 3 ? '#ffea00' : '#ff8a1e',
              7.5,
            );
          }
        }

        // Phase 3 aggressive dash chain: immediately queue a second telegraphed dash!
        if ((e.bossDashChainLeft ?? 0) > 0) {
          e.bossDashChainLeft = (e.bossDashChainLeft ?? 1) - 1;
          const nextAng = Math.atan2(ny, nx);
          e.aiState = 'windup';
          e.aiTimer = 0.5;
          e.dashDirX = nx;
          e.dashDirY = ny;
          host.bossTelegraphs.push({
            kind: 'line',
            x: e.x,
            y: e.y,
            angle: nextAng,
            length: 320,
            width: e.radius * 1.9,
            radius: 0,
            life: 0.5,
            maxLife: 0.5,
            color: '#ffea00',
          });
          return;
        }

        e.aiState = 'chase';
        e.aiTimer = phase === 3 ? 1.55 : phase === 2 ? 1.85 : 2.2;
      }
      return;
    }

    // Default chase
    e.vx = nx * e.speed * phaseSpeedMult * speedMod;
    e.vy = ny * e.speed * phaseSpeedMult * speedMod;

    if (e.aiTimer <= 0) {
      const roll = host.rng.next();

      if (phase === 1) {
        // PHASE 1 (100%-66%): Aimed 5-way fan + Sweeping Crimson Laser + Homing Pressure Orbs
        if (roll < 0.36) {
          // Pattern 1A: Aimed 5-Way Energy Fan
          const base = Math.atan2(ny, nx);
          for (let k = -2; k <= 2; k++) {
            const ang = base + k * 0.2;
            host.spawnEnemyBullet(
              e.x,
              e.y,
              Math.cos(ang) * 295,
              Math.sin(ang) * 295,
              e.damage * 0.85,
              '#ff2e7a',
              8,
            );
          }
          e.aiTimer = 2.05;
        } else if (roll < 0.7) {
          // Pattern 1B: Telegraphed Sweeping Crimson Laser
          const ang = Math.atan2(ny, nx);
          e.aiState = 'windup';
          e.aiTimer = 0.95;
          e.dashDirX = Math.cos(ang) * 2.0; // ~2.0 signals single sweeping laser
          e.dashDirY = Math.sin(ang) * 2.0;
          host.bossTelegraphs.push({
            kind: 'line',
            x: e.x,
            y: e.y,
            angle: ang,
            length: 700,
            width: 34,
            radius: 0,
            life: 0.95,
            maxLife: 0.95,
            color: '#ff1744',
          });
        } else {
          // Pattern 1C: 3 Homing Pressure Orbs
          const base = Math.atan2(ny, nx);
          for (let k = -1; k <= 1; k++) {
            const ang = base + k * 0.65;
            host.spawnEnemyBullet(
              e.x,
              e.y,
              Math.cos(ang) * 195,
              Math.sin(ang) * 195,
              e.damage * 0.85,
              '#d946ef',
              9,
              { homing: true, life: 3.2 },
            );
          }
          e.aiTimer = 2.25;
        }
      } else if (phase === 2) {
        // PHASE 2 (66%-33%): Rotating Spiral Bullet Storm + Faster Telegraphed Dash Slam + 7-Way Fan
        if (roll < 0.38) {
          // Pattern 2A: Rotating Spiral Bullet Storm
          e.aiState = 'shoot';
          e.aiTimer = 1.45;
          e.bossSpiralTimer = 0.05;
          e.bossSpiralAngle = Math.atan2(ny, nx);
        } else if (roll < 0.72) {
          // Pattern 2B: Faster Telegraphed Dash Slam
          const ang = Math.atan2(ny, nx);
          e.aiState = 'windup';
          e.aiTimer = 0.62;
          e.dashDirX = nx;
          e.dashDirY = ny;
          e.bossDashChainLeft = 0;
          host.bossTelegraphs.push({
            kind: 'line',
            x: e.x,
            y: e.y,
            angle: ang,
            length: 310,
            width: e.radius * 1.9,
            radius: 0,
            life: 0.62,
            maxLife: 0.62,
            color: '#ff8a1e',
          });
        } else {
          // Pattern 2C: Aimed 7-Way Fan + 2 Homing Pressure Orbs
          const base = Math.atan2(ny, nx);
          for (let k = -3; k <= 3; k++) {
            const ang = base + k * 0.17;
            host.spawnEnemyBullet(
              e.x,
              e.y,
              Math.cos(ang) * 305,
              Math.sin(ang) * 305,
              e.damage * 0.85,
              '#ff2e7a',
              8,
            );
          }
          for (const side of [-1, 1]) {
            const ang = base + side * 0.9;
            host.spawnEnemyBullet(
              e.x,
              e.y,
              Math.cos(ang) * 205,
              Math.sin(ang) * 205,
              e.damage * 0.85,
              '#d946ef',
              9,
              { homing: true, life: 3.0 },
            );
          }
          e.aiTimer = 1.85;
        }
      } else {
        // PHASE 3 (<=33%): Cross-Grid Twin Laser Sweep + Dense Radial Burst Ring + Aggressive Dash Chains
        if (roll < 0.34) {
          // Pattern 3A: Cross-Grid Twin Laser Sweep (4 orthogonal rotating beams!)
          const baseAng = Math.atan2(ny, nx) + Math.PI * 0.25;
          e.aiState = 'windup';
          e.aiTimer = 0.9;
          e.dashDirX = Math.cos(baseAng) * 3.0; // ~3.0 signals cross-grid twin laser
          e.dashDirY = Math.sin(baseAng) * 3.0;
          for (let k = 0; k < 4; k++) {
            const ang = baseAng + (k * Math.PI) / 2;
            host.bossTelegraphs.push({
              kind: 'line',
              x: e.x,
              y: e.y,
              angle: ang,
              length: 740,
              width: 30,
              radius: 0,
              life: 0.9,
              maxLife: 0.9,
              color: '#ff1744',
            });
          }
        } else if (roll < 0.68) {
          // Pattern 3B: Dense Staggered Radial Burst Ring (16 outer + 12 inner)
          const offset = host.rng.range(0, Math.PI * 2);
          for (let k = 0; k < 16; k++) {
            const ang = offset + (k / 16) * Math.PI * 2;
            host.spawnEnemyBullet(
              e.x,
              e.y,
              Math.cos(ang) * 275,
              Math.sin(ang) * 275,
              e.damage * 0.85,
              '#ff1744',
              8,
            );
          }
          for (let k = 0; k < 12; k++) {
            const ang = offset + 0.14 + (k / 12) * Math.PI * 2;
            host.spawnEnemyBullet(
              e.x,
              e.y,
              Math.cos(ang) * 210,
              Math.sin(ang) * 210,
              e.damage * 0.8,
              '#ffea00',
              8,
            );
          }
          e.aiTimer = 1.6;
        } else {
          // Pattern 3C: Aggressive 2-Hit Dash Chain!
          const ang = Math.atan2(ny, nx);
          e.aiState = 'windup';
          e.aiTimer = 0.55;
          e.dashDirX = nx;
          e.dashDirY = ny;
          e.bossDashChainLeft = 1;
          host.bossTelegraphs.push({
            kind: 'line',
            x: e.x,
            y: e.y,
            angle: ang,
            length: 330,
            width: e.radius * 1.9,
            radius: 0,
            life: 0.55,
            maxLife: 0.55,
            color: '#ffea00',
          });
        }
      }
    }
  }

  private updateEnemyBeams(host: WaveDirectorHost): void {
    for (let i = 0; i < host.laserBeams.length; i++) {
      const b = host.laserBeams[i];
      if (!b.isEnemyBeam) continue;
      this.checkEnemyBeamHitPlayer(host, b.x1, b.y1, b.angle, b.length, b.width, b.damage);
    }
  }

  private checkEnemyBeamHitPlayer(
    host: WaveDirectorHost,
    x1: number,
    y1: number,
    angle: number,
    length: number,
    width: number,
    damage: number,
  ): void {
    const { player } = host;
    const dx = Math.cos(angle) * length;
    const dy = Math.sin(angle) * length;
    const lenSq = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((player.x - x1) * dx + (player.y - y1) * dy) / lenSq));
    const px = x1 + dx * t;
    const py = y1 + dy * t;
    const dist = Math.hypot(player.x - px, player.y - py);
    if (dist <= width * 0.5 + player.radius) {
      host.onDamagePlayer(damage, x1, y1);
    }
  }

  private applyBiomeHazardsToEnemy(
    host: WaveDirectorHost,
    e: EnemyEntity,
    hazards: StageHazard[],
    dt: number,
  ): void {
    for (let i = 0; i < hazards.length; i++) {
      const h = hazards[i];
      if (!h.isActive) continue;
      const dx = e.x - h.x;
      const dy = e.y - h.y;
      const distSq = dx * dx + dy * dy;
      const eff = h.radius + e.radius;
      if (distSq > eff * eff) continue;

      if (h.type === 'lava_fissure') {
        // Lava scorches normal enemies heavily, capped safely on bosses/elites
        if ((e.phaseInvulnTimer ?? 0) <= 0) {
          const shieldFactor = (e.entranceShieldTimer ?? 0) > 0 ? 0.1 : 1;
          const dps = e.isBoss
            ? Math.min(80, e.maxHp * 0.015)
            : e.isElite
              ? Math.min(90, e.maxHp * 0.04)
              : Math.max(18, e.maxHp * 0.22);
          this.applyEnvDamageToEnemy(host, e, dps * shieldFactor * dt);
          e.hitFlash = Math.max(e.hitFlash, 0.04);
        }
      } else if (h.type === 'cryo_slow') {
        e.slowTimer = Math.max(e.slowTimer, 0.25);
      } else if (h.type === 'void_vortex' && !e.isBoss) {
        const dist = Math.sqrt(distSq) || 1;
        const pull = 125 * (1 - e.knockbackResist) * dt;
        e.x -= (dx / dist) * pull;
        e.y -= (dy / dist) * pull;
      } else if (h.type === 'energy_pillar') {
        const dist = Math.sqrt(distSq) || 1;
        const push = eff - dist;
        if (push > 0) {
          e.x += (dx / dist) * push;
          e.y += (dy / dist) * push;
        }
      }
    }
  }

  private updateEnemyBullets(host: WaveDirectorHost, dt: number): void {
    const { player, enemyBullets, stageConfig } = host;

    for (let i = enemyBullets.length - 1; i >= 0; i--) {
      const b = enemyBullets[i];
      b.life -= dt;
      if (b.life <= 0) {
        enemyBullets.splice(i, 1);
        continue;
      }

      // Gentle homing steering for Boss Phase 1/2 pressure orbs (dodgeable!)
      if (b.homing && (b.homingLife ?? 0) > 0) {
        b.homingLife = (b.homingLife ?? 0) - dt;
        const desired = Math.atan2(player.y - b.y, player.x - b.x);
        const cur = Math.atan2(b.vy, b.vx);
        const speed = Math.hypot(b.vx, b.vy) || 195;
        let diff = desired - cur;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        const maxTurn = 2.1 * dt;
        const nextAng = cur + Math.max(-maxTurn, Math.min(maxTurn, diff));
        b.vx = Math.cos(nextAng) * speed;
        b.vy = Math.sin(nextAng) * speed;
      }

      b.x += b.vx * dt;
      b.y += b.vy * dt;

      // Energy pillars block enemy bullets!
      let blocked = false;
      for (let h = 0; h < stageConfig.hazards.length; h++) {
        const hz = stageConfig.hazards[h];
        if (hz.type !== 'energy_pillar') continue;
        const dx = b.x - hz.x;
        const dy = b.y - hz.y;
        const rad = hz.radius + b.radius;
        if (dx * dx + dy * dy <= rad * rad) {
          blocked = true;
          break;
        }
      }
      if (blocked) {
        enemyBullets.splice(i, 1);
        continue;
      }

      // Check player hit
      const pdx = b.x - player.x;
      const pdy = b.y - player.y;
      const hitRad = player.radius + b.radius;
      if (pdx * pdx + pdy * pdy <= hitRad * hitRad) {
        host.onDamagePlayer(b.damage, b.x, b.y);
        enemyBullets.splice(i, 1);
      }
    }
  }

  private updateTelegraphs(host: WaveDirectorHost, dt: number): void {
    for (let i = host.bossTelegraphs.length - 1; i >= 0; i--) {
      host.bossTelegraphs[i].life -= dt;
      if (host.bossTelegraphs[i].life <= 0) {
        host.bossTelegraphs.splice(i, 1);
      }
    }
  }
}

export function getEnemyBaseDef(archetype: EnemyArchetypeId) {
  return ENEMIES[archetype];
}

export function getBiomeFavored(biome: BiomeId): EnemyArchetypeId[] {
  return BIOMES[biome].favoredEnemies;
}
