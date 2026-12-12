import { BIOMES, ENEMIES } from '../data/catalog';
import { SeededRng } from '../core/Rng';
import type {
  BiomeId,
  EnemyArchetypeId,
  StageConfig,
  StageHazard,
  WarpPortal,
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
const MAX_WARP_PORTALS = 8;

function clampToArena(
  x: number,
  y: number,
  arenaRadius: number,
  margin: number,
): { x: number; y: number } {
  const maxR = Math.max(40, arenaRadius - margin);
  const d = Math.hypot(x, y);
  if (d > maxR && d > 0.001) {
    const s = maxR / d;
    return { x: x * s, y: y * s };
  }
  return { x, y };
}

export class WaveDirector {
  public warpPortals: WarpPortal[] = [];

  private spawnTimer = 0.25;
  private triggeredEvents = new Set<string>();
  private nextWarpPortalSec = 18;
  private warpPortalSeq = 0;
  private nextEndlessMiniSec = 45;
  private nextEndlessBossSec = 95;
  private nextEndlessRingSec = 110;
  private endlessBossCount = 0;

  public reset(): void {
    this.warpPortals = [];
    this.spawnTimer = 0.2;
    this.triggeredEvents.clear();
    this.nextWarpPortalSec = 18;
    this.warpPortalSeq = 0;
    this.nextEndlessMiniSec = 45;
    this.nextEndlessBossSec = 95;
    this.nextEndlessRingSec = 110;
    this.endlessBossCount = 0;
  }

  private spawnClampedEnemy(
    host: WaveDirectorHost,
    archetype: EnemyArchetypeId,
    x: number,
    y: number,
    overrides?: Parameters<WaveDirectorHost['spawnEnemy']>[3],
    margin = 60,
  ): EnemyEntity {
    const pos = clampToArena(x, y, host.stageConfig.arenaRadius, margin);
    return host.spawnEnemy(archetype, pos.x, pos.y, overrides);
  }

  public update(host: WaveDirectorHost, elapsedSec: number, dt: number): void {
    const { stageConfig, player, rng } = host;

    // 1. Trigger scripted pacing events
    if (stageConfig.mode === 'stage') {
      this.checkStageMilestones(host, elapsedSec);
    } else {
      this.checkEndlessMilestones(host, elapsedSec);
    }

    // 1b. Periodic Mid-Range Warp Ambush Portals (starting at 18s, every 13-17s, faster late game)
    if (elapsedSec >= this.nextWarpPortalSec && host.enemies.length < MAX_ACTIVE_ENEMIES - 12) {
      const paceScale = Math.max(0.74, 1 - elapsedSec / 380);
      this.nextWarpPortalSec = elapsedSec + rng.range(13, 17) * paceScale;
      const portalCount = elapsedSec < 50 ? 2 : elapsedSec < 115 ? 3 : rng.int(3, 4);
      this.spawnWarpAmbush(host, elapsedSec, portalCount);
    }
    this.updateWarpPortals(host, elapsedSec, dt);

    // 2. Continuous horde spawning (mix of Directional Flank/Pincer waves + varied mid/outer rings)
    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0 && host.enemies.length < MAX_ACTIVE_ENEMIES) {
      const timeFactor = 1 + elapsedSec / 48;
      const baseInterval = Math.max(0.18, 0.92 / (timeFactor * stageConfig.spawnRateMultiplier));
      this.spawnTimer = baseInterval;

      const batchSize = Math.min(
        18,
        Math.max(2, Math.floor((2.4 + elapsedSec / 32) * Math.sqrt(stageConfig.spawnRateMultiplier))),
      );

      const favored = BIOMES[stageConfig.biome].favoredEnemies;
      const hpScale = this.computeTimeHpScale(stageConfig, elapsedSec, host.biomeShiftCount);
      const speedScale = this.computeTimeSpeedScale(stageConfig, elapsedSec);
      const dmgScale =
        stageConfig.enemyDamageMultiplier * (1 + elapsedSec / 145 + host.biomeShiftCount * 0.16);

      const isFlankPincer = rng.chance(0.32);
      const faceAng = Math.atan2(player.facingY || -1, player.facingX || 0);

      for (let i = 0; i < batchSize; i++) {
        if (host.enemies.length >= MAX_ACTIVE_ENEMIES) break;
        const archetype = this.pickEnemyArchetype(elapsedSec, favored, rng);

        let ang: number;
        let dist: number;
        if (isFlankPincer) {
          // Ahead cut-off + opposing flank pincer
          const lane = i % 3;
          if (lane === 0) {
            ang = faceAng + rng.range(-0.55, 0.55);
            dist = rng.range(275, 415);
          } else if (lane === 1) {
            ang = faceAng + Math.PI * 0.5 + rng.range(-0.38, 0.38);
            dist = rng.range(295, 435);
          } else {
            ang = faceAng - Math.PI * 0.5 + rng.range(-0.38, 0.38);
            dist = rng.range(295, 435);
          }
        } else {
          ang = rng.range(0, Math.PI * 2);
          dist = rng.range(310, 495);
        }

        this.spawnClampedEnemy(
          host,
          archetype,
          player.x + Math.cos(ang) * dist,
          player.y + Math.sin(ang) * dist,
          {
            hpScale,
            speedScale,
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

  private spawnWarpAmbush(
    host: WaveDirectorHost,
    elapsedSec: number,
    portalCount: number,
  ): void {
    const { player, stageConfig, rng } = host;
    const baseAng = rng.range(0, Math.PI * 2);
    const colors = ['#ff1744', '#ff2e7a', '#e040fb'];

    for (let i = 0; i < portalCount; i++) {
      if (this.warpPortals.length >= MAX_WARP_PORTALS) break;
      const ang = baseAng + (i / portalCount) * Math.PI * 2 + rng.range(-0.35, 0.35);
      const dist = rng.range(165, 290);
      const pos = clampToArena(
        player.x + Math.cos(ang) * dist,
        player.y + Math.sin(ang) * dist,
        stageConfig.arenaRadius,
        90,
      );
      this.warpPortalSeq += 1;
      const squadCount = elapsedSec < 60 ? 3 : elapsedSec < 120 ? 4 : 5;
      this.warpPortals.push({
        id: `wp_${this.warpPortalSeq}`,
        x: Math.round(pos.x),
        y: Math.round(pos.y),
        radius: 44,
        timer: 1.05,
        maxTimer: 1.05,
        color: colors[i % colors.length],
        count: squadCount,
      });
    }
  }

  private updateWarpPortals(host: WaveDirectorHost, elapsedSec: number, dt: number): void {
    const { stageConfig, rng } = host;
    const hpScale = this.computeTimeHpScale(stageConfig, elapsedSec, host.biomeShiftCount);
    const speedScale = this.computeTimeSpeedScale(stageConfig, elapsedSec);
    const dmgScale =
      stageConfig.enemyDamageMultiplier * (1 + elapsedSec / 145 + host.biomeShiftCount * 0.16);

    for (let i = this.warpPortals.length - 1; i >= 0; i--) {
      const portal = this.warpPortals[i];
      portal.timer -= dt;
      if (portal.timer > 0) continue;

      // Rift bursts open with an aggressive vanguard squad!
      host.shockwaves.push({
        x: portal.x,
        y: portal.y,
        radius: 12,
        maxRadius: 96,
        color: portal.color,
        lineWidth: 5,
        life: 0.3,
        maxLife: 0.3,
      });

      const squadPool: EnemyArchetypeId[] =
        elapsedSec < 45
          ? ['charger', 'assassin', 'shooter']
          : elapsedSec < 105
            ? ['assassin', 'charger', 'shooter', 'splitter', 'tank']
            : ['assassin', 'charger', 'shooter', 'tank', 'assassin'];

      for (let k = 0; k < portal.count; k++) {
        if (host.enemies.length >= MAX_ACTIVE_ENEMIES) break;
        const arch = rng.pick(squadPool);
        const ang = (k / Math.max(1, portal.count)) * Math.PI * 2 + rng.range(-0.25, 0.25);
        const r = rng.range(10, 28);
        this.spawnClampedEnemy(
          host,
          arch,
          portal.x + Math.cos(ang) * r,
          portal.y + Math.sin(ang) * r,
          {
            hpScale: hpScale * 1.05,
            speedScale: speedScale * 1.06,
            dmgScale,
          },
        );
      }

      // Late-game occasional elite vanguard burst (14% chance after 75s)
      if (elapsedSec >= 75 && rng.chance(0.14) && host.enemies.length < MAX_ACTIVE_ENEMIES) {
        this.spawnClampedEnemy(host, 'mini_boss', portal.x, portal.y, {
          hpScale: hpScale * 0.68,
          speedScale: speedScale * 1.05,
          dmgScale,
          nameOverride: '裂隙突袭精英',
        });
      }

      this.warpPortals.splice(i, 1);
    }
  }

  private computeTimeHpScale(
    config: StageConfig,
    elapsedSec: number,
    biomeShifts: number,
  ): number {
    // Crisp early game, escalating mid-to-late challenge so player never becomes AFK invincible
    const ramp =
      config.mode === 'endless'
        ? 1 + elapsedSec / 38 + Math.pow(elapsedSec / 95, 2.15) + biomeShifts * 0.72
        : 1 + elapsedSec / 38 + Math.pow(elapsedSec / 95, 2.15);
    const tierRamp = 1 + Math.max(0, config.tier - 1) * 0.14 * Math.min(1.6, elapsedSec / 150);
    return config.enemyHpMultiplier * ramp * tierRamp;
  }

  private computeTimeSpeedScale(config: StageConfig, elapsedSec: number): number {
    return config.enemySpeedMultiplier * (1 + Math.min(0.24, elapsedSec / 380));
  }

  private pickEnemyArchetype(
    elapsedSec: number,
    favored: EnemyArchetypeId[],
    rng: SeededRng,
  ): EnemyArchetypeId {
    if (elapsedSec < 20) {
      return rng.chance(0.74) ? 'swarmer' : favored[0] ?? 'swarmer';
    }
    if (elapsedSec < 55) {
      const pool: EnemyArchetypeId[] = [
        'swarmer',
        'swarmer',
        'charger',
        'shooter',
        favored[1] ?? 'assassin',
      ];
      return rng.pick(pool);
    }
    if (elapsedSec < 105) {
      const pool: EnemyArchetypeId[] = [
        'swarmer',
        'charger',
        'shooter',
        'splitter',
        'assassin',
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
    const speedScale = this.computeTimeSpeedScale(stageConfig, elapsedSec);
    const dmgScale = stageConfig.enemyDamageMultiplier * (1 + elapsedSec / 145);

    // 0:22 — Vanguard Elite Squad (compact HP 0.75x + escorts)
    if (elapsedSec >= 22 && !this.triggeredEvents.has('stage_vanguard_22')) {
      this.triggeredEvents.add('stage_vanguard_22');
      const ang = rng.range(0, Math.PI * 2);
      const ex = player.x + Math.cos(ang) * 370;
      const ey = player.y + Math.sin(ang) * 370;
      this.spawnClampedEnemy(host, 'mini_boss', ex, ey, {
        hpScale: hpScale * 0.75,
        dmgScale: dmgScale * 0.92,
        speedScale,
        nameOverride: '先遣猎杀者',
      });
      for (let i = 0; i < 4; i++) {
        const eAng = ang + (i - 1.5) * 0.35;
        this.spawnClampedEnemy(
          host,
          i % 2 === 0 ? 'charger' : 'swarmer',
          ex + Math.cos(eAng) * 52,
          ey + Math.sin(eAng) * 52,
          { hpScale: hpScale * 0.85, speedScale, dmgScale },
        );
      }
      host.onBossWarning();
      host.showBanner('⚠ 先遣精英小队来袭！击杀必掉超级补给箱！');
    }

    // 0:48 — Mini-Boss #1 (铁壁粉碎者) + Warp Ambush!
    if (elapsedSec >= 48 && !this.triggeredEvents.has('stage_miniboss_48')) {
      this.triggeredEvents.add('stage_miniboss_48');
      const ang = rng.range(0, Math.PI * 2);
      this.spawnClampedEnemy(
        host,
        'mini_boss',
        player.x + Math.cos(ang) * 390,
        player.y + Math.sin(ang) * 390,
        {
          hpScale: hpScale * 1.02,
          dmgScale,
          speedScale: speedScale * 1.04,
          nameOverride: '铁壁粉碎者',
        },
      );
      this.spawnWarpAmbush(host, elapsedSec, 2);
      host.onBossWarning();
      host.showBanner('⚠ 精英「铁壁粉碎者」降临 + 裂隙伏击！');
    }

    // 1:08 — Glow-Bug Ring (110 fast fragile bugs) + Portal Ambush!
    if (elapsedSec >= 68 && !this.triggeredEvents.has('stage_ring_68')) {
      this.triggeredEvents.add('stage_ring_68');
      this.spawnEncirclementRing(host, 110, hpScale * 0.34);
      this.spawnWarpAmbush(host, elapsedSec, 2);
      host.showBanner('💥 荧光虫潮合围 + 空间裂隙突袭！');
    }

    // 1:28 — Twin Elites (双子猎杀者·α/β) + Flank Chargers!
    if (elapsedSec >= 88 && !this.triggeredEvents.has('stage_twins_88')) {
      this.triggeredEvents.add('stage_twins_88');
      const baseAng = rng.range(0, Math.PI * 2);
      for (let i = 0; i < 2; i++) {
        const ang = baseAng + i * Math.PI;
        this.spawnClampedEnemy(
          host,
          'mini_boss',
          player.x + Math.cos(ang) * 390,
          player.y + Math.sin(ang) * 390,
          {
            hpScale: hpScale * 1.05,
            dmgScale: dmgScale * 1.06,
            speedScale: speedScale * 1.05,
            nameOverride: i === 0 ? '双子猎杀者·α' : '双子猎杀者·β',
          },
        );
      }
      for (let c = 0; c < 6; c++) {
        const ang = baseAng + Math.PI * 0.5 + (c % 2 === 0 ? 0 : Math.PI) + rng.range(-0.3, 0.3);
        this.spawnClampedEnemy(
          host,
          'charger',
          player.x + Math.cos(ang) * 340,
          player.y + Math.sin(ang) * 340,
          { hpScale, speedScale: speedScale * 1.08, dmgScale },
        );
      }
      host.onBossWarning();
      host.showBanner('⚠⚠ 双子精英「α / β」降临！侧翼冲锋包抄！');
    }

    // 1:55 (115s) — Elite Trio Rush (3 staggered elites + shooter escort)
    if (elapsedSec >= 115 && !this.triggeredEvents.has('stage_trio_115')) {
      this.triggeredEvents.add('stage_trio_115');
      const baseAng = rng.range(0, Math.PI * 2);
      const trioNames = ['虚空突袭者', '苍穹裁决者', '深渊践踏者'];
      for (let i = 0; i < 3; i++) {
        const ang = baseAng + (i / 3) * Math.PI * 2;
        this.spawnClampedEnemy(
          host,
          'mini_boss',
          player.x + Math.cos(ang) * (360 + i * 35),
          player.y + Math.sin(ang) * (360 + i * 35),
          {
            hpScale: hpScale * 0.9,
            dmgScale: dmgScale * 1.08,
            speedScale: speedScale * 1.06,
            nameOverride: trioNames[i],
          },
        );
      }
      for (let s = 0; s < 5; s++) {
        const ang = baseAng + (s / 5) * Math.PI * 2 + 0.3;
        this.spawnClampedEnemy(
          host,
          'shooter',
          player.x + Math.cos(ang) * 330,
          player.y + Math.sin(ang) * 330,
          { hpScale, speedScale, dmgScale },
        );
      }
      host.onBossWarning();
      host.showBanner('⚠⚠⚠ 精英三连猛攻！终局Boss倒计时30秒！');
    }

    // 2:25 (145s) — Final Boss OMEGA NEXUS (3-Phase Epic Duel!)
    if (elapsedSec >= 145 && !this.triggeredEvents.has('stage_boss_145')) {
      this.triggeredEvents.add('stage_boss_145');
      this.spawnClampedEnemy(
        host,
        'boss',
        player.x,
        player.y - 380,
        {
          hpScale: hpScale * 1.18,
          dmgScale: dmgScale * 1.15,
          speedScale,
          isFinalBoss: true,
          nameOverride: 'OMEGA NEXUS',
        },
        80,
      );
      host.onBossWarning();
      host.showBanner('☠ 终极 BOSS「OMEGA NEXUS」降临！三阶段决战！');
    }
  }

  private checkEndlessMilestones(host: WaveDirectorHost, elapsedSec: number): void {
    const { player, stageConfig, rng } = host;
    const hpScale = this.computeTimeHpScale(stageConfig, elapsedSec, host.biomeShiftCount);
    const speedScale = this.computeTimeSpeedScale(stageConfig, elapsedSec);
    const dmgScale =
      stageConfig.enemyDamageMultiplier * (1 + elapsedSec / 145 + host.biomeShiftCount * 0.16);

    // Recurring roaming elites every 45s for tight high-intensity pacing
    if (elapsedSec >= this.nextEndlessMiniSec) {
      this.nextEndlessMiniSec += 45;
      const ang = rng.range(0, Math.PI * 2);
      this.spawnClampedEnemy(
        host,
        'mini_boss',
        player.x + Math.cos(ang) * 390,
        player.y + Math.sin(ang) * 390,
        {
          hpScale: hpScale * 1.02,
          dmgScale,
          speedScale: speedScale * 1.05,
        },
      );
      host.onBossWarning();
      host.showBanner('⚠ 精英猎杀者来袭！');
    }

    // Every 95s escalating 3-Phase Boss cycle
    if (elapsedSec >= this.nextEndlessBossSec) {
      this.endlessBossCount += 1;
      this.nextEndlessBossSec += 95;
      const ang = rng.range(0, Math.PI * 2);
      this.spawnClampedEnemy(
        host,
        'boss',
        player.x + Math.cos(ang) * 400,
        player.y + Math.sin(ang) * 400,
        {
          hpScale: hpScale * (1.0 + this.endlessBossCount * 0.24),
          dmgScale: dmgScale * (1 + this.endlessBossCount * 0.12),
          speedScale,
          isFinalBoss: false,
          nameOverride: `OMEGA NEXUS Mk.${this.endlessBossCount}`,
        },
        80,
      );
      host.onBossWarning();
      host.showBanner(`☠ 周期 BOSS「OMEGA NEXUS Mk.${this.endlessBossCount}」降临！`);
    }

    // Periodic fragile glow-bug ring for cathartic horde mowing
    if (elapsedSec >= this.nextEndlessRingSec) {
      this.nextEndlessRingSec += 110;
      this.spawnEncirclementRing(host, 110, hpScale * 0.34);
      host.showBanner('💥 虚空荧光虫潮合围！');
    }
  }

  private spawnEncirclementRing(
    host: WaveDirectorHost,
    count: number,
    hpScale: number,
  ): void {
    const { player, stageConfig } = host;
    const ringRadius = 400;
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2;
      const jitter = (i % 2 === 0 ? 1 : -1) * 18;
      this.spawnClampedEnemy(
        host,
        'swarmer',
        player.x + Math.cos(ang) * (ringRadius + jitter),
        player.y + Math.sin(ang) * (ringRadius + jitter),
        {
          hpScale,
          speedScale: stageConfig.enemySpeedMultiplier * 0.95,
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
          // Flee from player while curving tangentially, strictly steered inside arenaRadius - 150
          const dx = e.x - player.x;
          const dy = e.y - player.y;
          const dist = Math.hypot(dx, dy) || 1;
          const fleeX = dx / dist;
          const fleeY = dy / dist;
          const tangX = -fleeY;
          const tangY = fleeX;
          let dirX = fleeX * 0.72 + tangX * 0.68;
          let dirY = fleeY * 0.72 + tangY * 0.68;

          const maxRunnerR = Math.max(120, stageConfig.arenaRadius - 150);
          const fromOrigin = Math.hypot(e.x, e.y);
          if (fromOrigin > maxRunnerR - 120 && fromOrigin > 0.001) {
            // Smoothly steer inward away from arena wall
            const inwardWeight = Math.min(1.6, (fromOrigin - (maxRunnerR - 120)) / 90);
            dirX += (-e.x / fromOrigin) * inwardWeight;
            dirY += (-e.y / fromOrigin) * inwardWeight;
          }
          const dirLen = Math.hypot(dirX, dirY) || 1;
          const spd = e.speed * (e.slowTimer > 0 ? 0.65 : 1);
          e.vx = (dirX / dirLen) * spd;
          e.vy = (dirY / dirLen) * spd;
          const nextPos = clampToArena(
            e.x + e.vx * dt,
            e.y + e.vy * dt,
            stageConfig.arenaRadius,
            150,
          );
          e.x = nextPos.x;
          e.y = nextPos.y;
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

      // Teleport distant stragglers smoothly closer so hordes stay dense (clamped inside arena)
      if (!e.isBoss && !e.isElite && dist > 860) {
        const wrapAng = rng.range(0, Math.PI * 2);
        const wrapped = clampToArena(
          player.x + Math.cos(wrapAng) * 440,
          player.y + Math.sin(wrapAng) * 440,
          stageConfig.arenaRadius,
          60,
        );
        e.x = wrapped.x;
        e.y = wrapped.y;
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
        if (e.aiTimer <= 0 && dist < 480) {
          e.aiTimer = Math.max(1.38, 1.85 - elapsedSec / 340);
          const bulletSpd = 305 * (1 + Math.min(0.35, elapsedSec / 260));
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

    if (e.aiTimer <= 0 && dist < 520) {
      if (host.rng.chance(0.55)) {
        // 5-way (7-way late) fast neon spread shot
        const halfSpread = elapsedSec >= 100 ? 3 : 2;
        const base = Math.atan2(ny, nx);
        const bulletSpd = 325;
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
        e.aiTimer = 2.15;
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
        e.bossSpiralTimer = phase === 3 ? 0.1 : 0.12;
        e.bossSpiralAngle = (e.bossSpiralAngle ?? 0) + 0.42;
        const arms = phase === 3 ? 3 : 2;
        const bulletSpd = phase === 3 ? 310 : 290;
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
              Math.cos(ang) * 320,
              Math.sin(ang) * 320,
              e.damage * 0.85,
              '#ff2e7a',
              8,
            );
          }
          e.aiTimer = 1.85;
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
      const eff = h.radius + e.radius + (h.type === 'laser_gate' ? 12 : 0);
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
      } else if (h.type === 'laser_gate') {
        // Blazing beam between twin emitter pylons along h.angle
        const ux = Math.cos(h.angle);
        const uy = Math.sin(h.angle);
        const proj = Math.max(-h.radius, Math.min(h.radius, dx * ux + dy * uy));
        const cx = h.x + ux * proj;
        const cy = h.y + uy * proj;
        const segDist = Math.hypot(e.x - cx, e.y - cy);
        if (segDist <= 10 + e.radius && (e.phaseInvulnTimer ?? 0) <= 0) {
          const shieldFactor = (e.entranceShieldTimer ?? 0) > 0 ? 0.1 : 1;
          const dps = e.isBoss
            ? Math.min(95, e.maxHp * 0.02)
            : e.isElite
              ? Math.min(115, e.maxHp * 0.06)
              : Math.max(36, e.maxHp * 0.42);
          this.applyEnvDamageToEnemy(host, e, dps * shieldFactor * dt);
          e.hitFlash = Math.max(e.hitFlash, 0.05);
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
