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
  ): void;
  showBanner(text: string): void;
  onBossWarning(): void;
  onDamagePlayer(amount: number, sourceX: number, sourceY: number): void;
}

const MAX_ACTIVE_ENEMIES = 320;

export class WaveDirector {
  private spawnTimer = 0.25;
  private triggeredEvents = new Set<string>();
  private nextEndlessBossSec = 120;
  private nextEndlessRingSec = 150;
  private endlessBossCount = 0;

  public reset(): void {
    this.spawnTimer = 0.2;
    this.triggeredEvents.clear();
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

    // 2. Continuous horde spawning
    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0 && host.enemies.length < MAX_ACTIVE_ENEMIES) {
      const timeFactor = 1 + elapsedSec / 70;
      const baseInterval = Math.max(0.24, 1.05 / (timeFactor * stageConfig.spawnRateMultiplier));
      this.spawnTimer = baseInterval;

      const batchSize = Math.min(
        14,
        Math.max(2, Math.floor((2 + elapsedSec / 45) * Math.sqrt(stageConfig.spawnRateMultiplier))),
      );

      const favored = BIOMES[stageConfig.biome].favoredEnemies;
      const hpScale = this.computeTimeHpScale(stageConfig, elapsedSec, host.biomeShiftCount);
      const dmgScale = stageConfig.enemyDamageMultiplier * (1 + elapsedSec / 340);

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
    this.updateEnemiesAi(host, dt);
    this.updateEnemyBullets(host, dt);
    this.updateTelegraphs(host, dt);
  }

  private computeTimeHpScale(
    config: StageConfig,
    elapsedSec: number,
    biomeShifts: number,
  ): number {
    const ramp = config.mode === 'endless'
      ? 1 + elapsedSec / 55 + biomeShifts * 0.45
      : 1 + elapsedSec / 85;
    return config.enemyHpMultiplier * ramp;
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
    const dmgScale = stageConfig.enemyDamageMultiplier;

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
      this.spawnEncirclementRing(host, 124, hpScale * 0.36);
      host.showBanner('💥 荧光虫潮合围！尽情收割！');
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
            dmgScale: dmgScale * 1.05,
            speedScale: stageConfig.enemySpeedMultiplier,
            nameOverride: i === 0 ? '双子猎杀者·α' : '双子猎杀者·β',
          },
        );
      }
      host.onBossWarning();
      host.showBanner('⚠⚠ 双子精英降临！双倍战利品！');
    }

    // 4:30 Final Boss OMEGA NEXUS
    if (elapsedSec >= 270 && !this.triggeredEvents.has('stage_boss_270')) {
      this.triggeredEvents.add('stage_boss_270');
      host.spawnEnemy('boss', player.x, player.y - 420, {
        hpScale: hpScale * 1.15,
        dmgScale: dmgScale * 1.1,
        speedScale: stageConfig.enemySpeedMultiplier,
        isFinalBoss: true,
        nameOverride: 'OMEGA NEXUS',
      });
      host.onBossWarning();
      host.showBanner('☠ 终极 BOSS「OMEGA NEXUS」降临！');
    }
  }

  private checkEndlessMilestones(host: WaveDirectorHost, elapsedSec: number): void {
    const { player, stageConfig, rng } = host;
    const hpScale = this.computeTimeHpScale(stageConfig, elapsedSec, host.biomeShiftCount);

    // 55s early mini-boss so endless has an early chest spike
    if (elapsedSec >= 55 && !this.triggeredEvents.has('endless_mini_55')) {
      this.triggeredEvents.add('endless_mini_55');
      const ang = rng.range(0, Math.PI * 2);
      host.spawnEnemy(
        'mini_boss',
        player.x + Math.cos(ang) * 410,
        player.y + Math.sin(ang) * 410,
        { hpScale, dmgScale: stageConfig.enemyDamageMultiplier },
      );
      host.onBossWarning();
      host.showBanner('⚠ 无尽先遣精英降临！');
    }

    // Every 120s escalating Boss cycle
    if (elapsedSec >= this.nextEndlessBossSec) {
      this.endlessBossCount += 1;
      this.nextEndlessBossSec += 120;
      const ang = rng.range(0, Math.PI * 2);
      host.spawnEnemy(
        'boss',
        player.x + Math.cos(ang) * 440,
        player.y + Math.sin(ang) * 440,
        {
          hpScale: hpScale * (0.95 + this.endlessBossCount * 0.25),
          dmgScale: stageConfig.enemyDamageMultiplier * (1 + this.endlessBossCount * 0.12),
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
      this.spawnEncirclementRing(host, 120, hpScale * 0.34);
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

  private updateEnemiesAi(host: WaveDirectorHost, dt: number): void {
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

      // Spring elastic squash recovery back toward (1, 1)
      e.squashX += (1 - e.squashX) * Math.min(1, dt * 16);
      e.squashY += (1 - e.squashY) * Math.min(1, dt * 16);

      // Burn DoT (leave alive=true so GameEngine.cleanupDeadEnemies awards XP/kills/drops)
      if (e.burnTimer > 0) {
        e.burnTimer -= dt;
        e.hp -= e.burnDps * dt;
        if (e.hp <= 0) {
          continue;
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
        this.stepMiniBossAi(host, e, nx, ny, dist, speedMod, dt);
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
        if (e.aiTimer <= 0 && dist < 440) {
          e.aiTimer = 2.4;
          host.spawnEnemyBullet(e.x, e.y, nx * 240, ny * 240, e.damage, '#00e5ff', 6);
        }
      } else if (e.archetype === 'charger' || e.archetype === 'assassin') {
        e.aiTimer -= dt;
        if (e.aiState === 'dash') {
          e.vx = e.dashDirX * e.speed * 2.1 * speedMod;
          e.vy = e.dashDirY * e.speed * 2.1 * speedMod;
          if (e.aiTimer <= 0) {
            e.aiState = 'chase';
            e.aiTimer = e.archetype === 'assassin' ? 2.1 : 3.0;
          }
        } else {
          e.vx = nx * e.speed * speedMod;
          e.vy = ny * e.speed * speedMod;
          if (e.aiTimer <= 0 && dist < 310) {
            e.aiState = 'dash';
            e.dashDirX = nx;
            e.dashDirY = ny;
            e.aiTimer = 0.42;
          }
        }
      } else {
        e.vx = nx * e.speed * speedMod;
        e.vy = ny * e.speed * speedMod;
      }

      e.x += (e.vx + e.knockVx) * dt;
      e.y += (e.vy + e.knockVy) * dt;

      // Apply biome hazards to enemies (lava burns, cryo slows, void vortex pulls!)
      this.applyBiomeHazardsToEnemy(e, stageConfig.hazards, dt);
    }
  }

  private stepMiniBossAi(
    host: WaveDirectorHost,
    e: EnemyEntity,
    nx: number,
    ny: number,
    dist: number,
    speedMod: number,
    dt: number,
  ): void {
    e.aiTimer -= dt;
    if (e.aiState === 'dash') {
      e.vx = e.dashDirX * e.speed * 2.6 * speedMod;
      e.vy = e.dashDirY * e.speed * 2.6 * speedMod;
      if (e.aiTimer <= 0) {
        e.aiState = 'chase';
        e.aiTimer = 2.6;
      }
      return;
    }

    e.vx = nx * e.speed * speedMod;
    e.vy = ny * e.speed * speedMod;

    if (e.aiTimer <= 0 && dist < 480) {
      if (host.rng.chance(0.5)) {
        // 5-way neon spread shot
        const base = Math.atan2(ny, nx);
        for (let i = -2; i <= 2; i++) {
          const ang = base + i * 0.22;
          host.spawnEnemyBullet(
            e.x,
            e.y,
            Math.cos(ang) * 255,
            Math.sin(ang) * 255,
            e.damage * 0.8,
            '#ffea00',
            7,
          );
        }
        e.aiTimer = 2.8;
      } else {
        // Dash attack
        e.aiState = 'dash';
        e.dashDirX = nx;
        e.dashDirY = ny;
        e.aiTimer = 0.48;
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
    e.aiTimer -= dt;

    if (e.aiState === 'windup') {
      e.vx = 0;
      e.vy = 0;
      if (e.aiTimer <= 0) {
        // Execute telegraphed attack (dash slam or laser sweep)
        if (Math.hypot(e.dashDirX, e.dashDirY) > 1.5) {
          // Laser sweep! (encoded by magnitude > 1.5)
          const ang = Math.atan2(e.dashDirY, e.dashDirX);
          const length = 660;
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
            life: 0.48,
            maxLife: 0.48,
            rotSpeed: 0,
            damage: e.damage * 1.15,
            weaponId: 'railgun',
            tickTimer: 0,
            evolved: false,
            isEnemyBeam: true,
          });
          // Check instant line hit against player
          this.checkEnemyBeamHitPlayer(host, e.x, e.y, ang, length, 34, e.damage * 1.15);
          e.aiState = 'chase';
          e.aiTimer = 2.7;
        } else {
          // High-speed dash slam!
          e.aiState = 'dash';
          e.aiTimer = 0.55;
        }
      }
      return;
    }

    if (e.aiState === 'dash') {
      e.vx = e.dashDirX * e.speed * 3.8 * speedMod;
      e.vy = e.dashDirY * e.speed * 3.8 * speedMod;
      if (e.aiTimer <= 0) {
        // Slam shockwave on arrival
        const slamRad = 135;
        host.shockwaves.push({
          x: e.x,
          y: e.y,
          radius: 16,
          maxRadius: slamRad,
          color: '#ff1744',
          lineWidth: 6,
          life: 0.35,
          maxLife: 0.35,
        });
        const pDist = Math.hypot(host.player.x - e.x, host.player.y - e.y);
        if (pDist <= slamRad + host.player.radius) {
          host.onDamagePlayer(e.damage * 1.1, e.x, e.y);
        }
        e.aiState = 'chase';
        e.aiTimer = 2.4;
      }
      return;
    }

    // Default chase
    e.vx = nx * e.speed * speedMod;
    e.vy = ny * e.speed * speedMod;

    if (e.aiTimer <= 0) {
      const roll = host.rng.next();
      if (roll < 0.35) {
        // Pattern 1: Telegraphed Laser Sweep
        const ang = Math.atan2(ny, nx);
        e.aiState = 'windup';
        e.aiTimer = 1.0;
        e.dashDirX = Math.cos(ang) * 2.0; // >1.5 signals laser
        e.dashDirY = Math.sin(ang) * 2.0;
        host.bossTelegraphs.push({
          kind: 'line',
          x: e.x,
          y: e.y,
          angle: ang,
          length: 660,
          width: 34,
          radius: 0,
          life: 1.0,
          maxLife: 1.0,
          color: '#ff1744',
        });
      } else if (roll < 0.7) {
        // Pattern 2: Radial Neon Bullet Barrage (12 bullets)
        const count = 12;
        const offset = host.rng.range(0, Math.PI * 2);
        for (let k = 0; k < count; k++) {
          const ang = offset + (k / count) * Math.PI * 2;
          host.spawnEnemyBullet(
            e.x,
            e.y,
            Math.cos(ang) * 235,
            Math.sin(ang) * 235,
            e.damage * 0.85,
            '#ff2e7a',
            8,
          );
        }
        e.aiTimer = 2.5;
      } else {
        // Pattern 3: Telegraphed Dash Slam
        const ang = Math.atan2(ny, nx);
        e.aiState = 'windup';
        e.aiTimer = 0.85;
        e.dashDirX = nx;
        e.dashDirY = ny;
        host.bossTelegraphs.push({
          kind: 'line',
          x: e.x,
          y: e.y,
          angle: ang,
          length: 260,
          width: e.radius * 1.9,
          radius: 0,
          life: 0.85,
          maxLife: 0.85,
          color: '#ff8a1e',
        });
      }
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
        // Lava scorches enemies heavily so kiting enemies through lava feels awesome!
        const dps = Math.max(18, e.maxHp * 0.22);
        e.hp -= dps * dt;
        e.hitFlash = Math.max(e.hitFlash, 0.04);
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
