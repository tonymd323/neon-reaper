import {
  apiClient,
  ApiHttpError,
  mergeSaves,
  type LeaderboardResponse,
  type ScoreSubmitResponse,
} from '../api/client';
import {
  BIOMES,
  CHARACTER_LIST,
  CHARACTERS,
  getTalentCost,
  getWeaponsUsingPassive,
  MUTATORS,
  PASSIVES,
  SYNERGY_META,
  TALENT_LIST,
  TALENTS,
  WEAPONS,
} from '../game/data/catalog';
import {
  FORGE_MULTI_COST,
  FORGE_PITY_THRESHOLD,
  FORGE_SINGLE_COST,
  formatAffixChip,
  GEAR_SET_IDS,
  GEAR_SETS,
  GEAR_SLOT_IDS,
  GEAR_SLOTS,
  LEGENDARY_ASPECTS,
  RARITIES,
} from '../game/data/equipmentCatalog';
import { loadLocalSave, saveLocalSave } from '../game/core/Storage';
import {
  autoSalvageLowRarity,
  compareGearWithEquipped,
  computeGearStats,
  computeItemPower,
  equipItem,
  forgeEquipment,
  getReforgeCost,
  reforgeEquipment,
  salvageEquipment,
  sortInventory,
  unequipSlot,
} from '../game/systems/EquipmentSystem';
import {
  generateStageConfig,
  rerollStageSeed,
} from '../game/systems/StageGenerator';
import type { DamageTextMode, GameEngine, HapticsLevel, VfxMode } from '../game/GameEngine';
import type {
  BiomeId,
  CharacterId,
  ChestReward,
  GameMode,
  GameState,
  GearItem,
  GearSlotId,
  HudSnapshot,
  RunSummary,
  SaveData,
  StageConfig,
  TalentId,
  UpgradeChoice,
} from '../game/types';

type LobbyTab = 'deploy' | 'armory' | 'talents';
type ArmoryFilter = 'all' | GearSlotId;

const VFX_MODE_META: Record<VfxMode, { short: string; label: string }> = {
  clear: { short: '✨清晰', label: '✨ 特效：清晰' },
  vivid: { short: '🔥炫酷', label: '🔥 特效：炫酷' },
  minimal: { short: '👁极简', label: '👁 特效：极简' },
};

const HAPTICS_META: Record<HapticsLevel, { short: string; label: string }> = {
  strong: { short: '📳强', label: '📳 震动:强' },
  medium: { short: '📳中', label: '📳 震动:中' },
  off: { short: '📳关', label: '📳 震动:关' },
};

const DAMAGE_TEXT_META: Record<DamageTextMode, { label: string }> = {
  compact: { label: '🔢 伤害数字: 精简' },
  full: { label: '🔢 伤害数字: 完整' },
  off: { label: '🔢 伤害数字: 关闭' },
};

const BIOME_ICONS: Record<BiomeId, string> = {
  neon_ruins: '🌐',
  plasma_reactor: '🔥',
  cryo_datastream: '❄',
  void_singularity: '🌀',
};

const HERO_SHORT_TAG: Record<CharacterId, string> = {
  nightblade: '⚔ 脉冲斩刃 · 暴击14%',
  volt: '⚡ 链式天雷 · 冷却-10%',
  aegis: '🔥 霰弹 · 生命+38%',
};

const TIER_NAMES: Record<number, string> = {
  1: '新兵',
  2: '精锐',
  3: '噩梦',
  4: '炼狱',
  5: '深渊',
};

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatNumber(n: number): string {
  return Math.floor(n).toLocaleString('zh-CN');
}

function formatTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function formatPct(val: number): string {
  return `${Math.round(val * 100)}%`;
}

function formatTalentCurrentBonus(id: TalentId, lv: number): string {
  const perLevel = TALENTS[id].perLevelLabel;
  if (lv <= 0) return perLevel;
  return perLevel.replace(/(\d+(?:\.\d+)?)/g, (raw) => {
    const val = Number(raw) * lv;
    const rounded = Math.round(val * 10) / 10;
    return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
  });
}

export class UIManager {
  private root: HTMLElement;
  private engine: GameEngine;
  private canvas: HTMLCanvasElement;

  private save: SaveData;
  private stageSeed: string;
  private stageConfig: StageConfig;
  private activeTab: LobbyTab = 'deploy';
  private armoryFilter: ArmoryFilter = 'all';
  private seedDrawerOpen = false;
  private overdriveTipDismissed = false;

  // Active modals & overlays
  private inspectedGearUid: string | null = null;
  private authModalOpen = false;
  private authMode: 'login' | 'register' = 'login';
  private authError = '';
  private authBusy = false;

  private leaderboardOpen = false;
  private leaderboardMode: GameMode = 'endless';
  private leaderboardData: LeaderboardResponse | null = null;
  private leaderboardLoading = false;

  private currentRunId: string | undefined;
  private lastSummary: RunSummary | null = null;
  private lastScoreSubmit: ScoreSubmitResponse | null = null;
  private isCloudSynced = false;

  // Persistent DOM layers
  private lobbyLayer: HTMLDivElement;
  private hudLayer: HTMLDivElement;
  private modalLayer: HTMLDivElement;
  private overlayModalLayer: HTMLDivElement;
  private toastLayer: HTMLDivElement;

  // HUD cached DOM refs for 15Hz zero-layout-thrash updates
  private hudRefs: {
    xpFill: HTMLElement;
    levelText: HTMLElement;
    pendingLvPill: HTMLElement;
    xpText: HTMLElement;
    scoreVal: HTMLElement;
    killsText: HTMLElement;
    goldText: HTMLElement;
    timerText: HTMLElement;
    biomeChip: HTMLElement;
    vfxBtn: HTMLButtonElement;
    hapticsBtn: HTMLButtonElement;
    muteBtn: HTMLButtonElement;
    hpFill: HTMLElement;
    hpText: HTMLElement;
    weaponsRow: HTMLElement;
    passivesRow: HTMLElement;
    objectiveWrap: HTMLElement;
    objectiveArrow: HTMLElement;
    objectiveTitle: HTMLElement;
    objectiveReward: HTMLElement;
    objectiveTimer: HTMLElement;
    objectiveFill: HTMLElement;
    bossWrap: HTMLElement;
    bossName: HTMLElement;
    bossShield: HTMLElement;
    bossPhases: HTMLElement;
    bossPhasePips: HTMLElement[];
    bossHpText: HTMLElement;
    bossFill: HTMLElement;
    bossWarn: HTMLElement;
    comboWrap: HTMLElement;
    comboNum: HTMLElement;
    comboLabel: HTMLElement;
    overdriveTip: HTMLElement;
    overdriveBtn: HTMLButtonElement;
    overdriveIcon: HTMLElement;
    overdriveText: HTMLElement;
    toastStack: HTMLElement;
  } | null = null;

  private lastHudUpdateAt = 0;
  private lastLoadoutKey = '';
  private lastComboSeen = 0;
  private lastBannerText: string | null = null;
  private globalToastTimer: ReturnType<typeof setTimeout> | null = null;

  // Chest roulette timer & monotonic session guard
  private rouletteTimer: ReturnType<typeof setTimeout> | null = null;
  private rouletteSessionId = 0;
  private activeChestReward: ChestReward | null = null;
  private activeWinnerIndices: number[] = [];
  private rouletteFinished = false;

  // Pending level up choices for keyboard 1/2/3
  private pendingChoices: UpgradeChoice[] = [];
  private keydownHandler: (e: KeyboardEvent) => void;

  constructor(root: HTMLElement, engine: GameEngine, canvas: HTMLCanvasElement) {
    this.root = root;
    this.engine = engine;
    this.canvas = canvas;

    this.save = loadLocalSave();
    this.engine.setMuted(this.save.muted);

    this.stageSeed = rerollStageSeed();
    this.stageConfig = generateStageConfig({
      seed: this.stageSeed,
      mode: this.save.selectedMode,
      tier: this.save.selectedTier,
    });

    this.root.innerHTML = '';

    this.lobbyLayer = document.createElement('div');
    this.hudLayer = document.createElement('div');
    this.modalLayer = document.createElement('div');
    this.overlayModalLayer = document.createElement('div');
    this.toastLayer = document.createElement('div');

    this.root.append(
      this.lobbyLayer,
      this.hudLayer,
      this.modalLayer,
      this.overlayModalLayer,
      this.toastLayer,
    );

    this.keydownHandler = (e: KeyboardEvent) => this.handleKeydown(e);
    window.addEventListener('keydown', this.keydownHandler);

    this.bindEngineCallbacks();
    this.renderLobby();
    void this.bootstrapCloudSession();
  }

  public destroy(): void {
    window.removeEventListener('keydown', this.keydownHandler);
    this.clearRouletteTimer();
    if (this.globalToastTimer) clearTimeout(this.globalToastTimer);
  }

  private getVfxMode(): VfxMode {
    return this.engine.getVfxMode();
  }

  private cycleVfxMode(): VfxMode {
    const next = this.engine.cycleVfxMode();
    if (this.hudRefs) {
      this.hudRefs.vfxBtn.textContent = VFX_MODE_META[next].short;
      this.hudRefs.vfxBtn.dataset.vfxMode = next;
    }
    return next;
  }

  private getHapticsLevel(): HapticsLevel {
    return this.engine.getHapticsLevel();
  }

  private cycleHapticsLevel(): HapticsLevel {
    const next = this.engine.cycleHapticsLevel();
    if (this.hudRefs) {
      this.hudRefs.hapticsBtn.textContent = HAPTICS_META[next].short;
      this.hudRefs.hapticsBtn.dataset.hapticsLevel = next;
    }
    return next;
  }

  private bindEngineCallbacks(): void {
    this.engine.setCallbacks({
      onHudUpdate: (snap) => this.updateHud(snap),
      onLevelUp: (choices) => this.showLevelUpModal(choices),
      onChestOpen: (reward) => this.showChestModal(reward),
      onRunEnd: (summary) => void this.handleRunEnd(summary),
      onStateChange: (state) => this.handleStateChange(state),
      onBanner: (text) =>
        this.pushBattleToast(
          text,
          text.includes('传说') || text.includes('超武') || text.includes('跃迁'),
        ),
    });
  }

  private async bootstrapCloudSession(): Promise<void> {
    const health = await apiClient.checkHealth();
    if (health && apiClient.authToken) {
      const me = await apiClient.fetchMe();
      if (me) {
        const merged = mergeSaves(this.save, me.save);
        this.save = merged;
        saveLocalSave(this.save);
        await apiClient.syncSave(this.save);
        this.isCloudSynced = true;
        this.refreshStagePreview();
        if (this.engine.getState() === 'menu') {
          this.renderLobby();
        }
        return;
      }
    }
    this.isCloudSynced = false;
    if (this.engine.getState() === 'menu') {
      this.renderLobby();
    }
  }

  private persistSave(syncCloud = true): void {
    saveLocalSave(this.save);
    if (syncCloud && apiClient.isAuthenticated) {
      void apiClient.syncSave(this.save).then((res) => {
        this.isCloudSynced = Boolean(res.ok && !res.offline);
        const dot = this.lobbyLayer.querySelector('.account-pill .status-dot');
        if (dot) {
          dot.classList.toggle('online', this.isCloudSynced);
          dot.classList.toggle('offline', !this.isCloudSynced);
        }
      });
    }
  }

  private showGlobalToast(message: string): void {
    if (this.globalToastTimer) clearTimeout(this.globalToastTimer);
    this.toastLayer.innerHTML = `<div class="global-toast">${escapeHtml(message)}</div>`;
    this.globalToastTimer = setTimeout(() => {
      this.toastLayer.innerHTML = '';
    }, 2200);
  }

  private refreshStagePreview(): void {
    this.stageConfig = generateStageConfig({
      seed: this.stageSeed,
      mode: this.save.selectedMode,
      tier: this.save.selectedTier,
    });
  }

  private handleKeydown(e: KeyboardEvent): void {
    const state = this.engine.getState();
    if (state === 'levelup' && this.pendingChoices.length > 0) {
      if (e.key === '1' || e.key === '2' || e.key === '3') {
        const idx = Number(e.key) - 1;
        const choice = this.pendingChoices[idx];
        if (choice) {
          e.preventDefault();
          this.selectUpgrade(choice.id);
        }
      }
    } else if (state === 'chest' && (e.key === ' ' || e.key === 'Enter')) {
      e.preventDefault();
      if (e.repeat) return;
      if (!this.rouletteFinished) {
        this.finishChestRouletteNow();
      } else {
        this.closeChestModal();
      }
    } else if (state === 'paused' && e.key === 'Escape') {
      e.preventDefault();
      this.engine.resume();
    }
  }

  private handleStateChange(state: GameState): void {
    if (state === 'menu') {
      this.clearRouletteTimer();
      this.activeChestReward = null;
      this.activeWinnerIndices = [];
      this.rouletteFinished = false;
      this.hudLayer.innerHTML = '';
      this.hudRefs = null;
      this.modalLayer.innerHTML = '';
      this.renderLobby();
      return;
    }

    this.lobbyLayer.innerHTML = '';
    if (!this.hudRefs) {
      this.mountBattleHud();
    }

    if (state === 'playing') {
      this.clearRouletteTimer();
      this.activeChestReward = null;
      this.activeWinnerIndices = [];
      this.rouletteFinished = false;
      this.pendingChoices = [];
      this.modalLayer.innerHTML = '';
    } else if (state === 'paused') {
      this.showPauseModal();
    }
  }

  private hasBetterGearAvailable(): boolean {
    for (const slot of GEAR_SLOT_IDS) {
      const curPower = computeItemPower(this.save.equipped[slot]);
      for (const item of this.save.inventory) {
        if (item.slot === slot && computeItemPower(item) > curPower) {
          return true;
        }
      }
    }
    return false;
  }

  private autoEquipBestGear(): { changed: number; deltaPower: number } {
    const beforePower = computeGearStats(this.save.equipped).powerScore;
    let changed = 0;

    for (const slot of GEAR_SLOT_IDS) {
      const cur = this.save.equipped[slot];
      let bestPower = computeItemPower(cur);
      let bestUid: string | null = null;
      let bestRarityOrder = cur ? RARITIES[cur.rarity].order : -1;

      for (const item of this.save.inventory) {
        if (item.slot !== slot) continue;
        const p = computeItemPower(item);
        const r = RARITIES[item.rarity].order;
        if (p > bestPower || (p === bestPower && r > bestRarityOrder)) {
          bestPower = p;
          bestRarityOrder = r;
          bestUid = item.uid;
        }
      }

      if (bestUid && equipItem(this.save, bestUid)) {
        changed += 1;
      }
    }

    const afterPower = computeGearStats(this.save.equipped).powerScore;
    return { changed, deltaPower: afterPower - beforePower };
  }

  // =========================================================================
  // LOBBY SCREEN (Deploy / Armory / Talents)
  // =========================================================================

  private renderLobby(): void {
    const user = apiClient.currentUser;
    const isMuted = this.engine.isMuted();

    const accountLabel = user ? user.displayName : '登录';
    const dotClass = user && this.isCloudSynced ? 'online' : 'offline';

    let bodyHtml = '';
    if (this.activeTab === 'deploy') {
      bodyHtml = this.buildDeployTabHtml();
    } else if (this.activeTab === 'armory') {
      bodyHtml = this.buildArmoryTabHtml();
    } else {
      bodyHtml = this.buildTalentsTabHtml();
    }

    const hasUpgrade = this.hasBetterGearAvailable();

    this.lobbyLayer.innerHTML = `
      <div class="lobby-screen">
        <header class="lobby-topbar">
          <button class="account-pill" data-action="open-auth" title="账号与云存档">
            <span class="status-dot ${dotClass}"></span>
            <span>${escapeHtml(accountLabel)}</span>
            ${this.isCloudSynced ? '<span style="opacity:.75;">☁</span>' : ''}
          </button>

          <div class="resource-group">
            <span class="resource-pill gold mono">🪙 ${formatNumber(this.save.gold)}</span>
            <span class="resource-pill cores mono">💠 ${formatNumber(this.save.cores)}</span>
          </div>

          <div class="topbar-actions">
            <button class="icon-btn icon-only" data-action="open-leaderboard" aria-label="排行榜" title="排行榜">🏆</button>
            <button class="icon-btn icon-only" data-action="toggle-mute" aria-label="音效开关" title="音效">${isMuted ? '🔇' : '🔊'}</button>
          </div>
        </header>

        <main class="lobby-body" id="lobby-body">
          ${bodyHtml}
        </main>

        <nav class="lobby-tabs">
          <button class="tab-btn ${this.activeTab === 'deploy' ? 'active' : ''}" data-tab="deploy">
            <span class="tab-icon">⚡</span>
            <span>出击</span>
          </button>
          <button class="tab-btn ${this.activeTab === 'armory' ? 'active' : ''}" data-tab="armory">
            <span class="tab-icon">🛡</span>
            <span>军械库</span>
            ${hasUpgrade ? `<span class="tab-badge upgrade">▲</span>` : ''}
          </button>
          <button class="tab-btn ${this.activeTab === 'talents' ? 'active' : ''}" data-tab="talents">
            <span class="tab-icon">🧬</span>
            <span>天赋</span>
          </button>
        </nav>
      </div>
    `;

    this.bindLobbyEvents();
  }

  private buildDeployTabHtml(): string {
    const mode = this.save.selectedMode;
    const tier = this.save.selectedTier;
    const biome = BIOMES[this.stageConfig.biome];
    const biomeIcon = BIOME_ICONS[this.stageConfig.biome];
    const gearStats = computeGearStats(this.save.equipped);
    const bestScore = this.save.bestScores[mode] ?? 0;

    const tierHtml = [1, 2, 3, 4, 5]
      .map(
        (t) => `
        <button class="tier-pill ${tier === t ? 'active' : ''}" data-tier="${t}">
          T${t}
        </button>
      `,
      )
      .join('');

    const mutatorsHtml = this.stageConfig.mutators
      .map((mId) => {
        const m = MUTATORS[mId];
        return `
          <span class="mutator-chip" title="${escapeHtml(m.description)}">
            ${escapeHtml(m.name)}
          </span>
        `;
      })
      .join('');

    const charsHtml = CHARACTER_LIST.map((ch) => {
      const unlocked = this.save.unlockedCharacters.includes(ch.id);
      const selected = this.save.selectedCharacter === ch.id;
      return `
        <div
          class="char-card ${selected ? 'selected' : ''} ${unlocked ? '' : 'locked'}"
          style="--char-color: ${ch.color}"
          data-char="${ch.id}"
        >
          ${selected ? '<span class="char-selected-dot">✓</span>' : ''}
          <div class="char-avatar">${ch.icon}</div>
          <div class="char-name">${escapeHtml(ch.name)}</div>
          <div class="char-tag">${escapeHtml(HERO_SHORT_TAG[ch.id])}</div>
          ${
            unlocked
              ? ''
              : `<button class="char-unlock-btn" data-unlock-char="${ch.id}">🔓 ${formatNumber(ch.unlockCost)}金</button>`
          }
        </div>
      `;
    }).join('');

    const tierName = this.stageConfig.tierName ?? TIER_NAMES[tier] ?? `T${tier}`;
    const tierTitleLabel =
      mode === 'endless' ? `∞ ${tierName}递增` : `T${tier} ${tierName}`;
    const hpMultText = this.stageConfig.enemyHpMultiplier.toFixed(1);
    const dmgMultText = this.stageConfig.enemyDamageMultiplier.toFixed(1);
    const rewardMultText = this.stageConfig.goldMultiplier.toFixed(1);

    return `
      <div class="hero-header">
        <div class="hero-title">NEON REAPER</div>
        <div class="hero-pills">
          <span class="mini-stat-pill mono">⚡ 战力 ${formatNumber(gearStats.powerScore)}</span>
          <span class="mini-stat-pill mono">🏆 最高 ${formatNumber(bestScore)}</span>
        </div>
      </div>

      <div class="char-grid">${charsHtml}</div>

      <div class="mode-tier-panel">
        <div class="mode-switch">
          <button class="mode-btn ${mode === 'stage' ? 'active' : ''}" data-mode="stage">
            🎯 随机闯关 3分钟
          </button>
          <button class="mode-btn endless ${mode === 'endless' ? 'active' : ''}" data-mode="endless">
            ∞ 无尽冲榜
          </button>
        </div>
        <div class="tier-pills">${tierHtml}</div>
        <div class="tier-preview-pill" data-tier="${mode === 'endless' ? 1 : tier}">
          <span class="tier-preview-name">${escapeHtml(tierTitleLabel)}</span>
          <span class="tier-preview-stat mono">怪血×${hpMultText}</span>
          <span class="tier-preview-stat mono">怪攻×${dmgMultText}</span>
          <span class="tier-preview-reward mono">🪙收益×${rewardMultText}</span>
        </div>
      </div>

      <section class="stage-strip" style="--biome-accent: ${biome.palette.primary}">
        <div class="stage-strip-top">
          <div class="biome-badge">
            <span>${biomeIcon} ${escapeHtml(biome.name)}</span>
            <span class="hazard-mini">${escapeHtml(biome.hazardSummary)}</span>
          </div>
          <div class="stage-strip-right">
            <span class="score-mult-badge mono">×${this.stageConfig.scoreMultiplier.toFixed(2)}</span>
            <button class="dice-btn" data-action="reroll-seed" title="随机关卡" aria-label="随机关卡">🎲</button>
          </div>
        </div>

        <div class="stage-strip-bottom">
          <div class="mutator-list">${mutatorsHtml}</div>
          <button class="seed-toggle-btn" data-action="toggle-seed">
            种子/自定义 ${this.seedDrawerOpen ? '▴' : '▾'}
          </button>
        </div>

        ${
          this.seedDrawerOpen
            ? `
            <div class="seed-row">
              <input
                type="text"
                class="seed-input"
                id="stage-seed-input"
                maxlength="20"
                value="${escapeHtml(this.stageSeed)}"
                placeholder="输入种子码"
                aria-label="关卡种子"
              />
              <button class="btn-neon btn-sm" data-action="reroll-seed">🎲 重随</button>
            </div>
            `
            : ''
        }
      </section>

      <button class="btn-deploy ${mode === 'endless' ? 'endless-cta' : ''}" data-action="start-run">
        ${mode === 'endless' ? '∞ 开始割草 · 无尽' : `⚡ 开始割草 · T${tier}`}
      </button>
    `;
  }

  private buildArmoryTabHtml(): string {
    const stats = computeGearStats(this.save.equipped);
    const hasUpgrade = this.hasBetterGearAvailable();

    const slotsHtml = GEAR_SLOT_IDS.map((slotId) => {
      const slotDef = GEAR_SLOTS[slotId];
      const item = this.save.equipped[slotId];
      if (!item) {
        return `
          <div class="equip-slot-card">
            <div class="equip-slot-top">
              <span>${slotDef.icon} ${escapeHtml(slotDef.name)}</span>
              <span>空</span>
            </div>
            <div class="equip-slot-empty">点击下方穿戴</div>
          </div>
        `;
      }
      const rar = RARITIES[item.rarity];
      const chips: string[] = [
        `<span class="stat-chip main">${escapeHtml(formatAffixChip(item.mainStat.id, item.mainStat.value))}</span>`,
      ];
      for (const af of item.affixes.slice(0, 2)) {
        chips.push(
          `<span class="stat-chip">${escapeHtml(formatAffixChip(af.id, af.value))}</span>`,
        );
      }
      if (item.legendaryAspect) {
        const asp = LEGENDARY_ASPECTS[item.legendaryAspect];
        chips.push(
          `<span class="stat-chip legendary">★ ${escapeHtml(asp.shortDesc)}</span>`,
        );
      }

      return `
        <button
          class="equip-slot-card filled rarity-${item.rarity} rarity-border"
          data-inspect-gear="${escapeHtml(item.uid)}"
        >
          <div class="equip-slot-top">
            <span class="equip-slot-name rarity-text">${slotDef.icon} ${escapeHtml(item.name)}</span>
            <span class="rarity-text mono" style="font-weight:800;font-size:10px;">${escapeHtml(rar.name)}</span>
          </div>
          <div class="chip-wrap">${chips.join('')}</div>
        </button>
      `;
    }).join('');

    const setMap = new Map(stats.activeSets.map((s) => [s.setId, s]));
    const setsHtml = GEAR_SET_IDS.map((setId) => {
      const def = GEAR_SETS[setId];
      const active = setMap.get(setId);
      const count = active?.count ?? 0;
      const cls = active?.has4pc ? 'active-4' : active?.has2pc ? 'active-2' : '';
      const shortName = def.name.replace('套装', '');
      const bonusNote = active?.has4pc
        ? ` · ${def.bonus4pcDesc}`
        : active?.has2pc
          ? ` · ${def.bonus2pcDesc}`
          : '';
      return `
        <span class="set-pill ${cls}" title="2件:${escapeHtml(def.bonus2pcDesc)} | 4件:${escapeHtml(def.bonus4pcDesc)}">
          ${escapeHtml(shortName)} ${count}/4${escapeHtml(bonusNote)}
        </span>
      `;
    }).join('');

    const filteredInv = sortInventory(
      this.armoryFilter === 'all'
        ? this.save.inventory
        : this.save.inventory.filter((i) => i.slot === this.armoryFilter),
    );

    const invHtml =
      filteredInv.length === 0
        ? `<div class="empty-state" style="grid-column:1/-1;">暂无装备 · 锻造或战斗掉落</div>`
        : filteredInv
            .map((item) => {
              const slotDef = GEAR_SLOTS[item.slot];
              const power = computeItemPower(item);
              const eqPower = computeItemPower(this.save.equipped[item.slot]);
              const isBetter = power > eqPower;
              return `
                <button
                  class="inv-item rarity-${item.rarity} rarity-border"
                  data-inspect-gear="${escapeHtml(item.uid)}"
                  title="${escapeHtml(item.name)}"
                >
                  ${item.setId ? '<span class="inv-set-dot" title="套装"></span>' : ''}
                  ${isBetter ? '<span class="inv-up-tag">▲</span>' : ''}
                  <span class="inv-icon">${slotDef.icon}</span>
                  <span class="inv-name rarity-text">${escapeHtml(item.name)}</span>
                  <span class="inv-meta mono">⚡${power}</span>
                </button>
              `;
            })
            .join('');

    const filters: Array<{ id: ArmoryFilter; label: string }> = [
      { id: 'all', label: '全部' },
      { id: 'weapon_core', label: '⚔' },
      { id: 'exo_armor', label: '🛡' },
      { id: 'thruster', label: '🚀' },
      { id: 'neural_chip', label: '🧠' },
    ];

    const filterHtml = filters
      .map(
        (f) => `
        <button class="filter-pill ${this.armoryFilter === f.id ? 'active' : ''}" data-armory-filter="${f.id}">
          ${f.label}
        </button>
      `,
      )
      .join('');

    const lowCount = this.save.inventory.filter(
      (i) => i.rarity === 'common' || i.rarity === 'uncommon',
    ).length;

    return `
      <div class="armory-top-bar">
        <span class="mono armory-power">⚡ 战力 ${formatNumber(stats.powerScore)}</span>
        <button class="btn-auto-equip ${hasUpgrade ? 'pulse' : ''}" data-action="auto-equip-best">
          ⚡ 一键最强穿戴
        </button>
      </div>

      <div class="equipped-grid">${slotsHtml}</div>

      <div class="set-resonance-bar">${setsHtml}</div>

      <div class="stats-strip-chips mono">
        <span>⚔攻+${formatPct(stats.attackPct)}</span>
        <span>💥暴+${formatPct(stats.critRate)}</span>
        <span>🌀冷-${formatPct(stats.cooldownPct)}</span>
        <span>✦弹+${stats.bonusProjectiles}</span>
        <span>⭕范+${formatPct(stats.areaPct)}</span>
        <span>❤血+${Math.round(stats.flatHp)}</span>
        <span>🏆分+${formatPct(stats.scoreBonusPct)}</span>
        <span>🍀宝+${formatPct(stats.magicFindPct)}</span>
      </div>

      <div class="forge-bar">
        <button class="btn-neon btn-sm" data-action="forge-single" ${this.save.gold < FORGE_SINGLE_COST ? 'disabled' : ''}>
          🔨 锻造1x · ${formatNumber(FORGE_SINGLE_COST)}金
        </button>
        <button class="btn-neon btn-gold btn-sm" data-action="forge-multi" ${this.save.gold < FORGE_MULTI_COST ? 'disabled' : ''}>
          ✨ 5连紫+ · ${formatNumber(FORGE_MULTI_COST)}金
        </button>
      </div>

      <div class="filter-bar">
        <div class="filter-pills">${filterHtml}</div>
        <div style="display:flex;align-items:center;gap:6px;">
          <span class="pity-pill mono ${this.save.forgePityCounter >= FORGE_PITY_THRESHOLD - 1 ? 'near' : ''}" title="锻造满${FORGE_PITY_THRESHOLD}次必出史诗/传说">
            🎯 保底 ${this.save.forgePityCounter}/${FORGE_PITY_THRESHOLD}
          </span>
          <button class="btn-danger btn-sm" data-action="auto-salvage" ${lowCount === 0 ? 'disabled' : ''}>
            ♻ 分解白绿(${lowCount})
          </button>
        </div>
      </div>

      <div class="inventory-grid">${invHtml}</div>
    `;
  }

  private buildTalentsTabHtml(): string {
    let totalLv = 0;
    let maxTotalLv = 0;

    const cardsHtml = TALENT_LIST.map((t) => {
      const lv = this.save.talents[t.id] ?? 0;
      totalLv += lv;
      maxTotalLv += t.maxLevel;
      const maxed = lv >= t.maxLevel;
      const cost = maxed ? 0 : getTalentCost(t.id, lv);
      const canBuy = !maxed && this.save.gold >= cost;

      const pips = Array.from({ length: t.maxLevel }, (_, idx) => {
        return `<span class="talent-pip ${idx < lv ? 'filled' : ''}"></span>`;
      }).join('');

      const bonusText = formatTalentCurrentBonus(t.id, lv);

      return `
        <div class="talent-card">
          <div class="talent-head">
            <div class="talent-title-wrap">
              <span class="talent-icon">${t.icon}</span>
              <span class="talent-name" style="color:${t.color}">${escapeHtml(t.name)}</span>
            </div>
            <span class="talent-lvl">Lv.${lv}/${t.maxLevel}</span>
          </div>
          <div class="talent-bonus mono ${lv > 0 ? 'active' : ''}">
            ${lv > 0 ? escapeHtml(bonusText) : `每级 ${escapeHtml(t.perLevelLabel)}`}
          </div>
          <div class="talent-pips">${pips}</div>
          <button
            class="btn-neon btn-sm ${maxed ? 'btn-ghost' : ''}"
            data-upgrade-talent="${t.id}"
            ${!canBuy ? 'disabled' : ''}
          >
            ${maxed ? '✓ 已满级' : `🪙 ${formatNumber(cost)}`}
          </button>
        </div>
      `;
    }).join('');

    const pct = Math.round((totalLv / Math.max(1, maxTotalLv)) * 100);
    return `
      <div class="talent-summary-bar">
        <div class="talent-summary-head">
          <span>🧬 永久强化进度</span>
          <span class="mono" style="color:var(--neon-cyan);">${totalLv}/${maxTotalLv} (${pct}%)</span>
        </div>
        <div class="talent-summary-track">
          <div class="talent-summary-fill" style="width:${pct}%;"></div>
        </div>
      </div>
      <div class="talent-grid">${cardsHtml}</div>
    `;
  }

  private bindLobbyEvents(): void {
    // Tabs
    this.lobbyLayer.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tab = btn.dataset.tab as LobbyTab;
        if (tab && tab !== this.activeTab) {
          this.activeTab = tab;
          this.engine.audio.playRouletteTick(1.2);
          this.renderLobby();
        }
      });
    });

    // Top bar actions
    this.lobbyLayer
      .querySelector('[data-action="open-auth"]')
      ?.addEventListener('click', () => {
        this.authError = '';
        this.authModalOpen = true;
        this.renderOverlayModals();
      });

    this.lobbyLayer
      .querySelector('[data-action="open-leaderboard"]')
      ?.addEventListener('click', () => {
        this.leaderboardMode = this.save.selectedMode;
        this.leaderboardOpen = true;
        void this.fetchAndRenderLeaderboard();
      });

    this.lobbyLayer
      .querySelector('[data-action="toggle-mute"]')
      ?.addEventListener('click', () => {
        const muted = this.engine.toggleMute();
        this.save.muted = muted;
        this.persistSave(false);
        this.renderLobby();
      });

    // Mode switch
    this.lobbyLayer.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.mode as GameMode;
        if (mode !== this.save.selectedMode) {
          this.save.selectedMode = mode;
          this.refreshStagePreview();
          this.persistSave(false);
          this.renderLobby();
        }
      });
    });

    // Tier pills
    this.lobbyLayer.querySelectorAll<HTMLButtonElement>('[data-tier]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tier = Number(btn.dataset.tier);
        if (tier >= 1 && tier <= 5 && tier !== this.save.selectedTier) {
          this.save.selectedTier = tier;
          this.refreshStagePreview();
          this.persistSave(false);
          this.renderLobby();
        }
      });
    });

    // Seed drawer toggle
    this.lobbyLayer
      .querySelector('[data-action="toggle-seed"]')
      ?.addEventListener('click', () => {
        this.seedDrawerOpen = !this.seedDrawerOpen;
        this.renderLobby();
      });

    // Seed input & reroll
    const seedInput = this.lobbyLayer.querySelector<HTMLInputElement>('#stage-seed-input');
    seedInput?.addEventListener('change', () => {
      const cleaned = seedInput.value.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
      this.stageSeed = cleaned || rerollStageSeed();
      this.refreshStagePreview();
      this.renderLobby();
    });

    this.lobbyLayer
      .querySelectorAll('[data-action="reroll-seed"]')
      .forEach((btn) => {
        btn.addEventListener('click', () => {
          this.stageSeed = rerollStageSeed();
          this.refreshStagePreview();
          this.engine.audio.playRouletteTick(1.4);
          this.renderLobby();
        });
      });

    // Character selection & unlocking
    this.lobbyLayer.querySelectorAll<HTMLElement>('[data-char]').forEach((card) => {
      card.addEventListener('click', (e) => {
        const target = e.target as HTMLElement;
        if (target.closest('[data-unlock-char]')) return;
        const charId = card.dataset.char as CharacterId;
        if (this.save.unlockedCharacters.includes(charId)) {
          this.save.selectedCharacter = charId;
          this.persistSave(false);
          this.engine.audio.playRouletteTick(1.1);
          this.renderLobby();
        }
      });
    });

    this.lobbyLayer.querySelectorAll<HTMLButtonElement>('[data-unlock-char]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const charId = btn.dataset.unlockChar as CharacterId;
        const def = CHARACTERS[charId];
        if (!def || this.save.unlockedCharacters.includes(charId)) return;
        if (this.save.gold < def.unlockCost) {
          this.showGlobalToast(`金币不足（需 ${def.unlockCost} 金）`);
          return;
        }
        this.save.gold -= def.unlockCost;
        this.save.unlockedCharacters.push(charId);
        this.save.selectedCharacter = charId;
        this.persistSave(true);
        this.engine.audio.playJackpot();
        this.showGlobalToast(`已解锁 ${def.name}！`);
        this.renderLobby();
      });
    });

    // Start Run
    this.lobbyLayer
      .querySelector('[data-action="start-run"]')
      ?.addEventListener('click', () => {
        void this.startGameRun();
      });

    // Armory events
    this.lobbyLayer
      .querySelector('[data-action="auto-equip-best"]')
      ?.addEventListener('click', () => {
        const res = this.autoEquipBestGear();
        if (res.changed === 0) {
          this.showGlobalToast('✓ 已是最强装备配置');
          return;
        }
        this.persistSave(true);
        this.engine.audio.playJackpot();
        const deltaStr = res.deltaPower >= 0 ? `+${formatNumber(res.deltaPower)}` : formatNumber(res.deltaPower);
        this.showGlobalToast(`⚡ 换装 ${res.changed} 件 · 战力 ${deltaStr}`);
        this.renderLobby();
      });

    this.lobbyLayer
      .querySelectorAll<HTMLElement>('[data-inspect-gear]')
      .forEach((btn) => {
        btn.addEventListener('click', () => {
          const uid = btn.dataset.inspectGear;
          if (uid) {
            this.inspectedGearUid = uid;
            this.renderOverlayModals();
          }
        });
      });

    this.lobbyLayer
      .querySelectorAll<HTMLButtonElement>('[data-armory-filter]')
      .forEach((btn) => {
        btn.addEventListener('click', () => {
          this.armoryFilter = btn.dataset.armoryFilter as ArmoryFilter;
          this.renderLobby();
        });
      });

    this.lobbyLayer
      .querySelector('[data-action="forge-single"]')
      ?.addEventListener('click', () => {
        const res = forgeEquipment(this.save, 'single');
        if (!res.ok) {
          this.showGlobalToast(res.error ?? '金币不足');
          return;
        }
        this.persistSave(true);
        const item = res.items[0];
        if (item) {
          const rar = RARITIES[item.rarity];
          if (item.rarity === 'legendary' || item.rarity === 'epic') {
            this.engine.audio.playJackpot();
          } else {
            this.engine.audio.playPickupSpecial();
          }
          this.showGlobalToast(`获得 [${rar.name}] ${item.name}`);
          this.inspectedGearUid = item.uid;
        }
        this.renderLobby();
        this.renderOverlayModals();
      });

    this.lobbyLayer
      .querySelector('[data-action="forge-multi"]')
      ?.addEventListener('click', () => {
        const res = forgeEquipment(this.save, 'multi');
        if (!res.ok) {
          this.showGlobalToast(res.error ?? '金币不足');
          return;
        }
        this.persistSave(true);
        this.engine.audio.playJackpot();
        const sorted = sortInventory(res.items);
        const best = sorted[0];
        if (best) {
          this.showGlobalToast(`5连出货！最佳：[${RARITIES[best.rarity].name}] ${best.name}`);
          this.inspectedGearUid = best.uid;
        }
        this.renderLobby();
        this.renderOverlayModals();
      });

    this.lobbyLayer
      .querySelector('[data-action="auto-salvage"]')
      ?.addEventListener('click', () => {
        const res = autoSalvageLowRarity(this.save, 'uncommon');
        if (res.salvagedCount === 0) {
          this.showGlobalToast('无可分解白/绿装');
          return;
        }
        this.persistSave(true);
        this.engine.audio.playPickupSpecial();
        this.showGlobalToast(
          `分解 ${res.salvagedCount} 件 · +${res.coresGained}💠 +${res.goldGained}🪙`,
        );
        this.renderLobby();
      });

    // Talent upgrades
    this.lobbyLayer
      .querySelectorAll<HTMLButtonElement>('[data-upgrade-talent]')
      .forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.dataset.upgradeTalent as TalentId;
          const def = TALENTS[id];
          const curLv = this.save.talents[id] ?? 0;
          if (!def || curLv >= def.maxLevel) return;
          const cost = getTalentCost(id, curLv);
          if (this.save.gold < cost) {
            this.showGlobalToast('金币不足');
            return;
          }
          this.save.gold -= cost;
          this.save.talents[id] = curLv + 1;
          this.persistSave(true);
          this.engine.audio.playLevelUp();
          this.showGlobalToast(`${def.name} Lv.${curLv + 1}`);
          this.renderLobby();
        });
      });
  }

  // =========================================================================
  // OVERLAY MODALS (Gear Detail/Compare/Reforge, Auth, Leaderboard)
  // =========================================================================

  private findGearByUid(uid: string): { item: GearItem; isEquipped: boolean } | null {
    for (const slot of GEAR_SLOT_IDS) {
      const eq = this.save.equipped[slot];
      if (eq && eq.uid === uid) return { item: eq, isEquipped: true };
    }
    const inv = this.save.inventory.find((i) => i.uid === uid);
    if (inv) return { item: inv, isEquipped: false };
    return null;
  }

  private renderOverlayModals(): void {
    if (this.inspectedGearUid) {
      this.renderGearDetailModal(this.inspectedGearUid);
      return;
    }
    if (this.authModalOpen) {
      this.renderAuthModal();
      return;
    }
    if (this.leaderboardOpen) {
      this.renderLeaderboardModal();
      return;
    }
    this.overlayModalLayer.innerHTML = '';
  }

  private renderGearDetailModal(uid: string): void {
    const found = this.findGearByUid(uid);
    if (!found) {
      this.inspectedGearUid = null;
      this.overlayModalLayer.innerHTML = '';
      return;
    }

    const { item, isEquipped } = found;
    const slotDef = GEAR_SLOTS[item.slot];
    const rar = RARITIES[item.rarity];
    const power = computeItemPower(item);
    const reforgeCost = getReforgeCost(item);
    const canReforge =
      this.save.gold >= reforgeCost.gold && this.save.cores >= reforgeCost.cores;

    let compareHtml = '';
    if (!isEquipped) {
      const cmp = compareGearWithEquipped(this.save.equipped, item);
      const sign = cmp.deltaPower >= 0 ? '+' : '';
      const cls = cmp.deltaPower >= 0 ? 'diff-pos' : 'diff-neg';
      compareHtml = `<span class="${cls}">${sign}${cmp.deltaPower}⚡</span>`;
    } else {
      compareHtml = `<span style="font-size:11px;color:var(--neon-cyan);font-weight:700;">✓ 已穿戴</span>`;
    }

    const affixChipsHtml = item.affixes
      .map(
        (af) =>
          `<span class="detail-chip">${escapeHtml(formatAffixChip(af.id, af.value))}</span>`,
      )
      .join('');

    let setHtml = '';
    if (item.setId) {
      const setDef = GEAR_SETS[item.setId];
      const stats = computeGearStats(this.save.equipped);
      const active = stats.activeSets.find((s) => s.setId === item.setId);
      const count = active?.count ?? 0;
      const shortName = setDef.name.replace('套装', '');
      setHtml = `
        <div class="set-box">
          <strong>${escapeHtml(shortName)} ${count}/4</strong>
          <span>2件: ${escapeHtml(setDef.bonus2pcDesc)} · 4件: ${escapeHtml(setDef.bonus4pcDesc)}</span>
        </div>
      `;
    }

    let aspectHtml = '';
    if (item.legendaryAspect) {
      const asp = LEGENDARY_ASPECTS[item.legendaryAspect];
      aspectHtml = `
        <div class="legendary-box">
          <strong>★ ${asp.icon} ${escapeHtml(asp.name)}</strong>
          <span>${escapeHtml(asp.description)}</span>
        </div>
      `;
    }

    this.overlayModalLayer.innerHTML = `
      <div class="modal-backdrop" data-close-overlay="1">
        <div class="modal-card rarity-${item.rarity} rarity-border" onclick="event.stopPropagation()">
          <div class="modal-head">
            <div>
              <div class="modal-title rarity-text">${slotDef.icon} ${escapeHtml(item.name)}</div>
              <div style="display:flex;align-items:center;gap:6px;margin-top:3px;">
                <span class="rarity-badge rarity-${item.rarity}">${escapeHtml(rar.name)}</span>
                <span class="mono" style="font-size:12px;color:var(--neon-gold);">⚡${power}</span>
                ${compareHtml}
              </div>
            </div>
            <button class="modal-close" data-action="close-gear">✕</button>
          </div>

          <div class="modal-scroll">
            <div class="detail-main-chip">
              <span class="detail-chip main">${escapeHtml(formatAffixChip(item.mainStat.id, item.mainStat.value))}</span>
              ${affixChipsHtml}
            </div>

            ${aspectHtml}
            ${setHtml}
          </div>

          <div class="action-row">
            ${
              isEquipped
                ? `<button class="btn-ghost" data-action="unequip-gear">卸下</button>`
                : `<button class="btn-neon" data-action="equip-gear">⚡ 穿戴</button>`
            }
            <button class="btn-neon btn-gold" data-action="reforge-gear" ${canReforge ? '' : 'disabled'}>
              🎲 洗练 (${reforgeCost.gold}金/${reforgeCost.cores}核)
            </button>
          </div>

          ${
            !isEquipped
              ? `<button class="btn-danger btn-sm" style="width:100%;" data-action="salvage-gear">♻ 分解 (+${rar.salvageCores}💠 +${rar.salvageGold}🪙)</button>`
              : ''
          }
        </div>
      </div>
    `;

    this.overlayModalLayer
      .querySelector('[data-close-overlay]')
      ?.addEventListener('click', (e) => {
        if (e.target === e.currentTarget) {
          this.inspectedGearUid = null;
          this.renderOverlayModals();
        }
      });

    this.overlayModalLayer
      .querySelector('[data-action="close-gear"]')
      ?.addEventListener('click', () => {
        this.inspectedGearUid = null;
        this.renderOverlayModals();
      });

    this.overlayModalLayer
      .querySelector('[data-action="equip-gear"]')
      ?.addEventListener('click', () => {
        if (equipItem(this.save, item.uid)) {
          this.persistSave(true);
          this.engine.audio.playPickupSpecial();
          this.showGlobalToast(`已穿戴 ${item.name}`);
          if (this.engine.getState() === 'menu') this.renderLobby();
          this.renderGearDetailModal(item.uid);
        }
      });

    this.overlayModalLayer
      .querySelector('[data-action="unequip-gear"]')
      ?.addEventListener('click', () => {
        if (unequipSlot(this.save, item.slot)) {
          this.persistSave(true);
          this.showGlobalToast(`已卸下 ${item.name}`);
          if (this.engine.getState() === 'menu') this.renderLobby();
          this.renderGearDetailModal(item.uid);
        }
      });

    this.overlayModalLayer
      .querySelector('[data-action="reforge-gear"]')
      ?.addEventListener('click', () => {
        const res = reforgeEquipment(this.save, item.uid);
        if (!res.ok) {
          this.showGlobalToast(res.error ?? '材料不足');
          return;
        }
        this.persistSave(true);
        this.engine.audio.playEvo();
        this.showGlobalToast('🎲 词条已刷新！');
        if (this.engine.getState() === 'menu') this.renderLobby();
        this.renderGearDetailModal(item.uid);
      });

    this.overlayModalLayer
      .querySelector('[data-action="salvage-gear"]')
      ?.addEventListener('click', () => {
        const res = salvageEquipment(this.save, [item.uid]);
        if (res.salvagedCount > 0) {
          this.persistSave(true);
          this.engine.audio.playPickupSpecial();
          this.showGlobalToast(`+${res.coresGained}💠 +${res.goldGained}🪙`);
          this.inspectedGearUid = null;
          this.renderOverlayModals();
          if (this.engine.getState() === 'menu') this.renderLobby();
        }
      });
  }

  private renderAuthModal(): void {
    const user = apiClient.currentUser;

    if (user) {
      this.overlayModalLayer.innerHTML = `
        <div class="modal-backdrop" data-close-overlay="1">
          <div class="modal-card" onclick="event.stopPropagation()">
            <div class="modal-head">
              <div class="modal-title">👤 云端账号</div>
              <button class="modal-close" data-action="close-auth">✕</button>
            </div>
            <div class="glass-panel" style="padding:10px;display:flex;flex-direction:column;gap:5px;font-size:13px;">
              <div><strong>${escapeHtml(user.displayName)}</strong> <span class="mono" style="color:var(--text-muted);">@${escapeHtml(user.username)}</span></div>
              <div style="font-size:12px;">${this.isCloudSynced ? '<span style="color:var(--neon-green)">☁ 已自动同步</span>' : '<span style="color:var(--neon-gold)">⚡ 本地缓存</span>'}</div>
            </div>
            <div class="action-row">
              <button class="btn-neon" data-action="manual-sync">☁ 立即同步</button>
              <button class="btn-danger" data-action="logout">退出登录</button>
            </div>
          </div>
        </div>
      `;

      this.bindCloseOverlay('close-auth', () => {
        this.authModalOpen = false;
      });
      this.overlayModalLayer
        .querySelector('[data-action="manual-sync"]')
        ?.addEventListener('click', async () => {
          const res = await apiClient.syncSave(this.save);
          this.isCloudSynced = Boolean(res.ok && !res.offline);
          this.showGlobalToast(this.isCloudSynced ? '☁ 同步成功' : '离线保存本地');
          this.renderLobby();
          this.renderAuthModal();
        });
      this.overlayModalLayer
        .querySelector('[data-action="logout"]')
        ?.addEventListener('click', () => {
          apiClient.logout();
          this.isCloudSynced = false;
          this.authModalOpen = false;
          this.renderOverlayModals();
          this.renderLobby();
          this.showGlobalToast('已退出登录');
        });
      return;
    }

    const isReg = this.authMode === 'register';
    this.overlayModalLayer.innerHTML = `
      <div class="modal-backdrop" data-close-overlay="1">
        <div class="modal-card" onclick="event.stopPropagation()">
          <div class="modal-head">
            <div class="modal-title">☁ 云存档账号</div>
            <button class="modal-close" data-action="close-auth">✕</button>
          </div>

          <div class="modal-tabs">
            <button class="modal-tab ${!isReg ? 'active' : ''}" data-auth-tab="login">登录</button>
            <button class="modal-tab ${isReg ? 'active' : ''}" data-auth-tab="register">注册</button>
          </div>

          <form id="auth-form" style="display:flex;flex-direction:column;gap:8px;">
            <div class="form-field">
              <label for="auth-username">用户名</label>
              <input id="auth-username" class="form-input" type="text" required minlength="3" maxlength="20" pattern="[a-zA-Z0-9_]{3,20}" placeholder="3-20位字母/数字" autocomplete="username" />
            </div>
            ${
              isReg
                ? `
                <div class="form-field">
                  <label for="auth-display">榜单昵称</label>
                  <input id="auth-display" class="form-input" type="text" required minlength="1" maxlength="20" placeholder="排行榜显示名" />
                </div>
                `
                : ''
            }
            <div class="form-field">
              <label for="auth-password">密码</label>
              <input id="auth-password" class="form-input" type="password" required minlength="6" placeholder="至少6位" autocomplete="${isReg ? 'new-password' : 'current-password'}" />
            </div>

            ${this.authError ? `<div class="form-error">${escapeHtml(this.authError)}</div>` : ''}

            <button class="btn-neon" type="submit" ${this.authBusy ? 'disabled' : ''}>
              ${this.authBusy ? '连接中...' : isReg ? '注册并同步' : '登录并同步'}
            </button>
          </form>
        </div>
      </div>
    `;

    this.bindCloseOverlay('close-auth', () => {
      this.authModalOpen = false;
    });

    this.overlayModalLayer
      .querySelectorAll<HTMLButtonElement>('[data-auth-tab]')
      .forEach((btn) => {
        btn.addEventListener('click', () => {
          this.authMode = btn.dataset.authTab as 'login' | 'register';
          this.authError = '';
          this.renderAuthModal();
        });
      });

    const form = this.overlayModalLayer.querySelector<HTMLFormElement>('#auth-form');
    form?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const username =
        (this.overlayModalLayer.querySelector('#auth-username') as HTMLInputElement)?.value ?? '';
      const password =
        (this.overlayModalLayer.querySelector('#auth-password') as HTMLInputElement)?.value ?? '';
      const displayName =
        (this.overlayModalLayer.querySelector('#auth-display') as HTMLInputElement)?.value ?? '';

      this.authBusy = true;
      this.authError = '';
      this.renderAuthModal();

      try {
        const res =
          this.authMode === 'register'
            ? await apiClient.register(username, password, displayName || username)
            : await apiClient.login(username, password);

        this.save = mergeSaves(this.save, res.save);
        saveLocalSave(this.save);
        await apiClient.syncSave(this.save);
        this.isCloudSynced = true;
        this.authModalOpen = false;
        this.authBusy = false;
        this.renderOverlayModals();
        this.renderLobby();
        this.engine.audio.playJackpot();
        this.showGlobalToast(`欢迎，${res.user.displayName}！`);
      } catch (err) {
        this.authBusy = false;
        this.authError =
          err instanceof ApiHttpError ? err.message : '连接失败，请检查账号密码';
        this.renderAuthModal();
      }
    });
  }

  private async fetchAndRenderLeaderboard(): Promise<void> {
    this.leaderboardLoading = true;
    this.renderLeaderboardModal();
    const data = await apiClient.getLeaderboard(this.leaderboardMode, 50);
    this.leaderboardData = data;
    this.leaderboardLoading = false;
    if (this.leaderboardOpen) {
      this.renderLeaderboardModal();
    }
  }

  private renderLeaderboardModal(): void {
    const data = this.leaderboardData;
    const isEndless = this.leaderboardMode === 'endless';

    let bodyHtml = '';
    if (this.leaderboardLoading) {
      bodyHtml = `<div class="empty-state">加载中...</div>`;
    } else if (!data || data.entries.length === 0) {
      bodyHtml = `<div class="empty-state">暂无记录</div>`;
    } else {
      bodyHtml = data.entries
        .map((e) => {
          const medal =
            e.rank === 1 ? '🥇' : e.rank === 2 ? '🥈' : e.rank === 3 ? '🥉' : `#${e.rank}`;
          const topCls = e.rank <= 3 ? `top-${e.rank}` : '';
          const charName =
            CHARACTERS[e.characterId as keyof typeof CHARACTERS]?.name ?? e.characterId;
          return `
            <div class="lb-row ${topCls}">
              <div class="lb-rank">${medal}</div>
              <div class="lb-main">
                <div class="lb-name">${escapeHtml(e.displayName)}</div>
                <div class="lb-meta">
                  T${e.tier} · ${escapeHtml(charName)} · Lv.${e.levelReached} · ☠${formatNumber(e.kills)} · ${formatTime(e.durationSec)}
                </div>
              </div>
              <div class="lb-score">${formatNumber(e.score)}</div>
            </div>
          `;
        })
        .join('');
    }

    const myBestHtml =
      data && data.myBest
        ? `
        <div class="lb-my-best">
          <span>我的最佳 <strong>#${data.myBest.rank}</strong></span>
          <strong class="mono" style="color:var(--neon-gold);font-size:14px;">${formatNumber(data.myBest.score)}</strong>
        </div>
        `
        : '';

    this.overlayModalLayer.innerHTML = `
      <div class="modal-backdrop" data-close-overlay="1">
        <div class="modal-card" onclick="event.stopPropagation()">
          <div class="modal-head">
            <div class="modal-title">🏆 排行榜</div>
            <button class="modal-close" data-action="close-lb">✕</button>
          </div>

          <div class="modal-tabs">
            <button class="modal-tab ${isEndless ? 'active' : ''}" data-lb-mode="endless">∞ 无尽榜</button>
            <button class="modal-tab ${!isEndless ? 'active' : ''}" data-lb-mode="stage">🎯 闯关榜</button>
          </div>

          ${
            data?.offline
              ? `<div class="offline-banner">⚡ 本地离线榜</div>`
              : ''
          }

          <div class="modal-scroll">${bodyHtml}</div>
          ${myBestHtml}
        </div>
      </div>
    `;

    this.bindCloseOverlay('close-lb', () => {
      this.leaderboardOpen = false;
    });

    this.overlayModalLayer
      .querySelectorAll<HTMLButtonElement>('[data-lb-mode]')
      .forEach((btn) => {
        btn.addEventListener('click', () => {
          const mode = btn.dataset.lbMode as GameMode;
          if (mode !== this.leaderboardMode) {
            this.leaderboardMode = mode;
            void this.fetchAndRenderLeaderboard();
          }
        });
      });
  }

  private bindCloseOverlay(closeAction: string, onClose: () => void): void {
    this.overlayModalLayer
      .querySelector('[data-close-overlay]')
      ?.addEventListener('click', (e) => {
        if (e.target === e.currentTarget) {
          onClose();
          this.renderOverlayModals();
        }
      });
    this.overlayModalLayer
      .querySelector(`[data-action="${closeAction}"]`)
      ?.addEventListener('click', () => {
        onClose();
        this.renderOverlayModals();
      });
  }

  // =========================================================================
  // RUN LAUNCH & BATTLE HUD (Throttled 15Hz)
  // =========================================================================

  private async startGameRun(): Promise<void> {
    this.engine.audio.unlock();
    this.lastSummary = null;
    this.lastScoreSubmit = null;
    this.lastLoadoutKey = '';
    this.lastComboSeen = 0;
    this.lastBannerText = null;
    this.modalLayer.innerHTML = '';
    this.inspectedGearUid = null;
    this.authModalOpen = false;
    this.leaderboardOpen = false;
    this.overlayModalLayer.innerHTML = '';

    this.refreshStagePreview();
    const gearStats = computeGearStats(this.save.equipped);

    // Fire run-start token request in parallel without blocking immediate gameplay launch
    this.currentRunId = undefined;
    void apiClient
      .startRun({
        mode: this.stageConfig.mode,
        stageSeed: this.stageConfig.seed,
        tier: this.stageConfig.tier,
      })
      .then((res) => {
        this.currentRunId = res.runId;
      });

    this.mountBattleHud();

    this.engine.startRun({
      mode: this.stageConfig.mode,
      tier: this.stageConfig.tier,
      characterId: this.save.selectedCharacter,
      stageConfig: this.stageConfig,
      saveData: this.save,
      gearStats,
      canvas: this.canvas,
    });
  }

  private mountBattleHud(): void {
    const ch = CHARACTERS[this.save.selectedCharacter];
    const vfxMode = this.getVfxMode();
    const hapticsLevel = this.getHapticsLevel();
    const isMuted = this.engine.isMuted();

    this.hudLayer.innerHTML = `
      <div class="battle-hud">
        <div class="hud-xp-wrap">
          <div class="hud-xp-fill" id="hud-xp-fill"></div>
          <div class="hud-xp-label">
            <div class="hud-level-group">
              <span class="mono" id="hud-level">LV.1</span>
              <span class="hud-pending-lv-pill mono" id="hud-pending-lv" style="display:none;">+1待选</span>
            </div>
            <span class="mono" id="hud-xp-text">0/10</span>
          </div>
        </div>

        <div class="hud-top-bar">
          <div class="hud-stat-cluster">
            <div class="hud-score-pill mono">
              <span>🏆</span>
              <span class="hud-score-val" id="hud-score">0</span>
            </div>
            <div class="hud-mini-stats mono">
              <span id="hud-kills">☠ 0</span>
              <span id="hud-gold" style="color:var(--neon-gold);">🪙 0</span>
            </div>
          </div>

          <div class="hud-center-timer">
            <div class="hud-timer-text mono" id="hud-timer">00:00</div>
            <div class="hud-biome-chip" id="hud-biome">霓虹废墟</div>
          </div>

          <div class="hud-controls">
            <button
              class="hud-vfx-btn"
              id="hud-vfx-btn"
              data-vfx-mode="${vfxMode}"
              aria-label="切换特效清晰度"
              title="切换特效清晰度"
            >${VFX_MODE_META[vfxMode].short}</button>
            <button
              class="hud-haptics-btn"
              id="hud-haptics-btn"
              data-haptics-level="${hapticsLevel}"
              aria-label="切换震动强度"
              title="切换震动强度"
            >${HAPTICS_META[hapticsLevel].short}</button>
            <button class="hud-ctrl-btn" id="hud-mute-btn" aria-label="音效">${isMuted ? '🔇' : '🔊'}</button>
            <button class="hud-ctrl-btn" id="hud-pause-btn" aria-label="暂停">⏸</button>
          </div>
        </div>

        <div class="hud-hp-row">
          <div class="hud-hp-bar">
            <div class="hud-hp-fill" id="hud-hp-fill" style="width:100%;"></div>
          </div>
          <span class="hud-hp-text mono" id="hud-hp-text">100/100</span>
        </div>

        <div class="hud-loadout">
          <div class="hud-icon-row" id="hud-weapons"></div>
          <div class="hud-icon-row" id="hud-passives"></div>
        </div>

        <div class="hud-objective" id="hud-objective" data-obj-type="capture_beacon" style="display:none;">
          <div class="hud-objective-head">
            <div class="hud-objective-main">
              <span class="hud-obj-arrow" id="hud-obj-arrow" style="display:none;">➤</span>
              <span class="hud-obj-title" id="hud-obj-title">📡 前往信标占领</span>
            </div>
            <div class="hud-objective-meta">
              <span class="hud-obj-reward" id="hud-obj-reward" style="display:none;">🎁 宝箱</span>
              <span class="hud-obj-timer mono" id="hud-obj-timer">30s</span>
            </div>
          </div>
          <div class="hud-objective-bar">
            <div class="hud-objective-fill" id="hud-obj-fill" style="width:0%;"></div>
          </div>
        </div>

        <div class="hud-boss-bar" id="hud-boss" data-phase="1" style="display:none;">
          <div class="hud-boss-head">
            <div class="hud-boss-title-wrap">
              <span id="hud-boss-name">OMEGA NEXUS</span>
              <span class="hud-boss-shield-pill" id="hud-boss-shield" style="display:none;">🛡 护盾</span>
            </div>
            <div class="hud-boss-meta">
              <div class="hud-boss-phases" id="hud-boss-phases" style="display:none;">
                <span class="boss-phase-pip" data-phase="1">P1</span>
                <span class="boss-phase-pip" data-phase="2">P2</span>
                <span class="boss-phase-pip" data-phase="3">P3</span>
              </div>
              <span class="mono" id="hud-boss-hp">100%</span>
            </div>
          </div>
          <div class="hud-boss-track">
            <div class="hud-boss-fill" id="hud-boss-fill" style="width:100%;"></div>
            <span class="boss-phase-mark" style="left:33.33%;"></span>
            <span class="boss-phase-mark" style="left:66.67%;"></span>
          </div>
        </div>

        <div class="boss-warning-banner" id="hud-boss-warn" style="display:none;"></div>

        <div class="hud-combo" id="hud-combo" style="display:none;">
          <div class="hud-combo-num" id="hud-combo-num">0</div>
          <div class="hud-combo-label" id="hud-combo-label">COMBO</div>
        </div>

        <div class="hud-toast-stack" id="hud-toast-stack"></div>

        <div class="hud-overdrive-wrap">
          <div class="overdrive-tip" id="hud-od-tip" style="display:none;">点我暴走!</div>
          <button class="overdrive-btn" id="hud-overdrive-btn" style="--od-pct: 0">
            <div class="overdrive-inner">
              <span class="overdrive-icon" id="hud-od-icon">${ch.icon}</span>
              <span class="overdrive-text mono" id="hud-od-text">0%</span>
            </div>
          </button>
        </div>
      </div>
    `;

    const q = <T extends HTMLElement>(id: string): T =>
      this.hudLayer.querySelector(`#${id}`) as T;

    this.hudRefs = {
      xpFill: q('hud-xp-fill'),
      levelText: q('hud-level'),
      pendingLvPill: q('hud-pending-lv'),
      xpText: q('hud-xp-text'),
      scoreVal: q('hud-score'),
      killsText: q('hud-kills'),
      goldText: q('hud-gold'),
      timerText: q('hud-timer'),
      biomeChip: q('hud-biome'),
      vfxBtn: q<HTMLButtonElement>('hud-vfx-btn'),
      hapticsBtn: q<HTMLButtonElement>('hud-haptics-btn'),
      muteBtn: q<HTMLButtonElement>('hud-mute-btn'),
      hpFill: q('hud-hp-fill'),
      hpText: q('hud-hp-text'),
      weaponsRow: q('hud-weapons'),
      passivesRow: q('hud-passives'),
      objectiveWrap: q('hud-objective'),
      objectiveArrow: q('hud-obj-arrow'),
      objectiveTitle: q('hud-obj-title'),
      objectiveReward: q('hud-obj-reward'),
      objectiveTimer: q('hud-obj-timer'),
      objectiveFill: q('hud-obj-fill'),
      bossWrap: q('hud-boss'),
      bossName: q('hud-boss-name'),
      bossShield: q('hud-boss-shield'),
      bossPhases: q('hud-boss-phases'),
      bossPhasePips: Array.from(
        this.hudLayer.querySelectorAll<HTMLElement>('#hud-boss-phases .boss-phase-pip'),
      ),
      bossHpText: q('hud-boss-hp'),
      bossFill: q('hud-boss-fill'),
      bossWarn: q('hud-boss-warn'),
      comboWrap: q('hud-combo'),
      comboNum: q('hud-combo-num'),
      comboLabel: q('hud-combo-label'),
      overdriveTip: q('hud-od-tip'),
      overdriveBtn: q<HTMLButtonElement>('hud-overdrive-btn'),
      overdriveIcon: q('hud-od-icon'),
      overdriveText: q('hud-od-text'),
      toastStack: q('hud-toast-stack'),
    };

    const vfxBtn = this.hudRefs.vfxBtn;
    vfxBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
    vfxBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const next = this.cycleVfxMode();
      this.pushBattleToast(VFX_MODE_META[next].label);
    });

    const hapticsBtn = this.hudRefs.hapticsBtn;
    hapticsBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
    hapticsBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const next = this.cycleHapticsLevel();
      this.pushBattleToast(HAPTICS_META[next].label);
    });

    const muteBtn = this.hudRefs.muteBtn;
    muteBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
    muteBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const muted = this.engine.toggleMute();
      this.save.muted = muted;
      this.persistSave(false);
      muteBtn.textContent = muted ? '🔇' : '🔊';
    });

    const pauseBtn = q<HTMLButtonElement>('hud-pause-btn');
    pauseBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
    pauseBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.engine.togglePause();
    });

    const odBtn = this.hudRefs.overdriveBtn;
    const handleOverdriveTap = (e: Event) => {
      e.stopPropagation();
      e.preventDefault();
      if (this.engine.triggerOverdrive()) {
        this.overdriveTipDismissed = true;
        if (this.hudRefs) {
          this.hudRefs.overdriveTip.style.display = 'none';
        }
      }
    };
    odBtn.addEventListener('pointerdown', handleOverdriveTap);
    odBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      e.preventDefault();
      if (this.engine.triggerOverdrive()) {
        this.overdriveTipDismissed = true;
        if (this.hudRefs) {
          this.hudRefs.overdriveTip.style.display = 'none';
        }
      }
    });
  }

  private pushBattleToast(text: string, isGold = false): void {
    if (!this.hudRefs) return;
    const el = document.createElement('div');
    el.className = `hud-toast ${isGold ? 'gold' : ''}`;
    el.textContent = text;
    this.hudRefs.toastStack.appendChild(el);
    while (this.hudRefs.toastStack.children.length > 3) {
      this.hudRefs.toastStack.firstElementChild?.remove();
    }
    setTimeout(() => {
      el.remove();
    }, 2200);
  }

  private updateHud(snap: HudSnapshot): void {
    if (!this.hudRefs) return;
    const now = performance.now();
    if (now - this.lastHudUpdateAt < 65) return; // ~15Hz throttle
    this.lastHudUpdateAt = now;

    const r = this.hudRefs;

    const xpPct = Math.max(0, Math.min(100, (snap.xp / Math.max(1, snap.xpToNext)) * 100));
    r.xpFill.style.width = `${xpPct.toFixed(1)}%`;
    r.levelText.textContent = `LV.${snap.level}`;
    const pendingLevels = Math.max(0, Math.floor(snap.pendingLevelUps ?? 0));
    if (pendingLevels > 0) {
      r.pendingLvPill.style.display = 'inline-flex';
      r.pendingLvPill.textContent = `+${pendingLevels}待选`;
    } else {
      r.pendingLvPill.style.display = 'none';
    }
    r.xpText.textContent = `${Math.floor(snap.xp)}/${Math.floor(snap.xpToNext)}`;

    r.scoreVal.textContent = formatNumber(snap.score);
    r.killsText.textContent = `☠ ${formatNumber(snap.kills)}`;
    r.goldText.textContent = `🪙 ${formatNumber(snap.goldEarned)}`;

    if (snap.mode === 'stage' && snap.targetDurationSec > 0) {
      const rem = Math.max(0, snap.targetDurationSec - snap.elapsedSec);
      r.timerText.textContent = formatTime(rem);
    } else {
      r.timerText.textContent = formatTime(snap.elapsedSec);
    }

    const biomeName = BIOMES[snap.biome]?.name ?? snap.biome;
    r.biomeChip.textContent =
      snap.mode === 'endless'
        ? `${biomeName} · #${snap.biomeShiftCount + 1}`
        : `${biomeName} · T${snap.tier}`;

    const hpPct = Math.max(0, Math.min(100, (snap.hp / Math.max(1, snap.maxHp)) * 100));
    r.hpFill.style.width = `${hpPct.toFixed(1)}%`;
    r.hpFill.classList.toggle('low', hpPct < 30);
    r.hpText.textContent =
      snap.shield > 0
        ? `${Math.ceil(snap.hp)}+${Math.ceil(snap.shield)}/${Math.ceil(snap.maxHp)}`
        : `${Math.ceil(snap.hp)}/${Math.ceil(snap.maxHp)}`;

    // Rebuild weapon/passive icons only when levels/evolutions change
    const loadoutKey =
      snap.weapons.map((w) => `${w.id}:${w.level}:${w.evolved ? 1 : 0}`).join('|') +
      '#' +
      snap.passives.map((p) => `${p.id}:${p.level}`).join('|');

    if (loadoutKey !== this.lastLoadoutKey) {
      this.lastLoadoutKey = loadoutKey;
      r.weaponsRow.innerHTML = snap.weapons
        .map(
          (w) => `
          <div class="hud-slot-icon ${w.evolved ? 'evolved' : ''}" title="${escapeHtml(w.name)}">
            <span>${w.icon}</span>
            <span class="hud-slot-lv">${w.evolved ? '★' : w.level}</span>
          </div>
        `,
        )
        .join('');
      r.passivesRow.innerHTML = snap.passives
        .map(
          (p) => `
          <div class="hud-slot-icon passive" title="${escapeHtml(p.name)}">
            <span>${p.icon}</span>
            <span class="hud-slot-lv">${p.level}</span>
          </div>
        `,
        )
        .join('');
    }

    // Dynamic Objective banner (icon + action + live distance + directional arrow + reward preview)
    if (snap.activeObjective && !snap.activeObjective.completed && !snap.activeObjective.failed) {
      const obj = snap.activeObjective;
      r.objectiveWrap.style.display = 'flex';
      r.objectiveWrap.dataset.objType = obj.type;

      const distMeters =
        snap.objectiveDistance !== undefined && Number.isFinite(snap.objectiveDistance)
          ? Math.max(0, Math.round(snap.objectiveDistance / 10))
          : null;
      const distSuffix = distMeters !== null ? ` · ${distMeters}m` : '';

      let actionText = obj.title;
      if (obj.type === 'capture_beacon') {
        const isInside = distMeters !== null && distMeters <= Math.round(obj.radius / 10);
        actionText = isInside
          ? `📡 信标占领中 ${Math.round(Math.max(0, Math.min(1, obj.progress)) * 100)}%`
          : `📡 前往信标占领${distSuffix}`;
      } else if (obj.type === 'destroy_hive') {
        const ratioMatch = obj.title.match(/\d+\s*\/\s*\d+/);
        const countTag = ratioMatch ? ` ${ratioMatch[0].replace(/\s+/g, '')}` : '';
        actionText = `💠 摧毁虫巢核心${countTag}${distSuffix}`;
      } else if (obj.type === 'hunt_golden') {
        actionText = `💰 追击黄金地精${distSuffix}`;
      } else {
        actionText = `🎯 ${obj.title}${distSuffix}`;
      }

      r.objectiveTitle.textContent = actionText;

      if (snap.objectiveAngle !== undefined && Number.isFinite(snap.objectiveAngle)) {
        r.objectiveArrow.style.display = 'inline-flex';
        const deg = (snap.objectiveAngle * 180) / Math.PI;
        r.objectiveArrow.style.transform = `rotate(${deg.toFixed(0)}deg)`;
      } else {
        r.objectiveArrow.style.display = 'none';
      }

      const rewardLabel =
        snap.objectiveReward && snap.objectiveReward.trim().length > 0
          ? snap.objectiveReward.trim()
          : obj.rewardGold > 0
            ? `🎁 +${formatNumber(obj.rewardGold)}金`
            : '';
      if (rewardLabel) {
        r.objectiveReward.style.display = 'inline-flex';
        r.objectiveReward.textContent =
          rewardLabel.startsWith('🎁') || rewardLabel.startsWith('📦')
            ? rewardLabel
            : `🎁 ${rewardLabel}`;
      } else {
        r.objectiveReward.style.display = 'none';
      }

      const secsLeft = Math.max(0, Math.ceil(obj.timeRemaining));
      r.objectiveTimer.textContent = `${secsLeft}s`;
      r.objectiveTimer.classList.toggle('urgent', secsLeft <= 8);

      const prog =
        obj.maxHp && obj.hp !== undefined
          ? Math.max(0, Math.min(100, (1 - obj.hp / obj.maxHp) * 100))
          : Math.max(0, Math.min(100, obj.progress * 100));
      r.objectiveFill.style.width = `${prog.toFixed(1)}%`;
    } else {
      r.objectiveWrap.style.display = 'none';
    }

    // Boss HP Bar (Phase P1/P2/P3 + Shielded badge)
    if (snap.boss) {
      const pct = Math.max(0, Math.min(100, (snap.boss.hp / Math.max(1, snap.boss.maxHp)) * 100));
      const hasPhases = snap.boss.isFinal || snap.bossPhase !== undefined;
      const phase: 1 | 2 | 3 =
        snap.bossPhase ?? (snap.boss.isFinal ? (pct <= 33 ? 3 : pct <= 66 ? 2 : 1) : 1);
      const shielded = Boolean(snap.bossShielded);

      r.bossWrap.style.display = 'block';
      r.bossWrap.dataset.phase = String(phase);
      r.bossWrap.dataset.hasPhases = hasPhases ? '1' : '0';
      r.bossWrap.classList.toggle('shielded', shielded);
      r.bossName.textContent = `☠ ${snap.boss.name}`;
      r.bossShield.style.display = shielded ? 'inline-flex' : 'none';
      r.bossPhases.style.display = hasPhases ? 'inline-flex' : 'none';
      if (hasPhases) {
        for (const pip of r.bossPhasePips) {
          const p = Number(pip.dataset.phase);
          pip.classList.toggle('active', p === phase);
          pip.classList.toggle('cleared', p < phase);
        }
      }
      r.bossHpText.textContent = `${Math.ceil(pct)}%`;
      r.bossFill.style.width = `${pct.toFixed(1)}%`;
    } else {
      r.bossWrap.style.display = 'none';
    }

    // Dramatic boss/warning banner
    if (
      snap.bannerText &&
      (snap.bannerText.includes('BOSS') ||
        snap.bannerText.includes('警告') ||
        snap.bannerText.includes('OMEGA'))
    ) {
      if (this.lastBannerText !== snap.bannerText) {
        this.lastBannerText = snap.bannerText;
      }
      r.bossWarn.style.display = 'block';
      r.bossWarn.textContent = snap.bannerText;
    } else {
      r.bossWarn.style.display = 'none';
    }

    // Combo Fever callout
    if (snap.combo >= 5) {
      r.comboWrap.style.display = 'flex';
      r.comboNum.textContent = String(snap.combo);
      const isFever = snap.combo >= 30;
      r.comboNum.classList.toggle('fever', isFever);
      r.comboLabel.textContent = isFever ? 'FEVER!' : 'COMBO';
      if (snap.combo > this.lastComboSeen) {
        r.comboNum.classList.remove('pop');
        void r.comboNum.offsetWidth;
        r.comboNum.classList.add('pop');
      }
      this.lastComboSeen = snap.combo;
    } else {
      r.comboWrap.style.display = 'none';
      this.lastComboSeen = 0;
    }

    // Overdrive button + first-time 100% pulsing tooltip (snap.overdriveCharge is 0..100)
    const odPct = Math.max(0, Math.min(100, snap.overdriveCharge));
    r.overdriveBtn.style.setProperty('--od-pct', odPct.toFixed(1));
    const isReady = !snap.overdriveActive && odPct >= 100;
    r.overdriveBtn.classList.toggle('ready', isReady);
    r.overdriveBtn.classList.toggle('active', snap.overdriveActive);

    if (snap.overdriveActive) {
      this.overdriveTipDismissed = true;
      r.overdriveTip.style.display = 'none';
      r.overdriveText.textContent = `${snap.overdriveRemainingSec.toFixed(1)}s`;
    } else if (isReady) {
      r.overdriveText.textContent = '暴走!';
      r.overdriveTip.style.display = this.overdriveTipDismissed ? 'none' : 'block';
    } else {
      r.overdriveTip.style.display = 'none';
      r.overdriveText.textContent = `${Math.floor(odPct)}%`;
    }
  }

  // =========================================================================
  // LEVEL-UP 3-CHOICE MODAL (0.5-Second Instant Decision)
  // =========================================================================

  private buildLevelDotsHtml(choice: UpgradeChoice): string {
    if (choice.isLimitBreak || choice.kind === 'consumable') return '';
    const maxDots = choice.kind === 'passive' ? 5 : 6;
    const cur = Math.max(0, choice.currentLevel);
    const next = Math.max(cur, choice.nextLevel);

    const dots: string[] = [];
    for (let i = 1; i <= maxDots; i++) {
      const isEvoStar = choice.kind !== 'passive' && i === 6;
      let cls = 'lv-dot';
      if (i <= cur) cls += ' filled';
      else if (i <= next) cls += isEvoStar ? ' next evo' : ' next';
      if (isEvoStar) cls += ' star';
      dots.push(`<span class="${cls}"></span>`);
    }
    return `<span class="lv-dots" aria-hidden="true">${dots.join('')}</span>`;
  }

  private buildChoiceStatLine(choice: UpgradeChoice): string {
    if (choice.isEvolution && choice.weaponId) {
      return WEAPONS[choice.weaponId].evolvedDescription;
    }

    if (choice.kind === 'weapon' && choice.weaponId) {
      const w = WEAPONS[choice.weaponId];
      if (choice.isNew) {
        return w.description;
      }
      const curLv = Math.max(1, choice.currentLevel);
      const nextLv = Math.min(w.maxLevel, choice.nextLevel);
      const curDmg = w.baseDamage + (curLv - 1) * w.damagePerLevel;
      const nextDmg = w.baseDamage + (nextLv - 1) * w.damagePerLevel;
      const dmgPct = Math.max(1, Math.round(((nextDmg - curDmg) / Math.max(1, curDmg)) * 100));

      const parts: string[] = [`伤害+${dmgPct}%`];

      const curProj = w.projectilesPerLevel[curLv - 1] ?? w.baseProjectiles;
      const nextProj = w.projectilesPerLevel[nextLv - 1] ?? curProj;
      if (nextProj > curProj) {
        parts.push(`弹道+${nextProj - curProj}`);
      } else {
        const curArea = w.baseArea + (curLv - 1) * w.areaPerLevel;
        const areaPct = Math.round((w.areaPerLevel / Math.max(1, curArea)) * 100);
        if (areaPct > 0) parts.push(`范围+${areaPct}%`);
      }

      const cdPct = Math.round((1 - w.cooldownScalePerLevel) * 100);
      if (cdPct > 0 && parts.length < 3) {
        parts.push(`冷却-${cdPct}%`);
      }

      return parts.join(' · ');
    }

    if (choice.kind === 'passive' && choice.passiveId) {
      const p = PASSIVES[choice.passiveId];
      if (choice.passiveId === 'multishot_amp') {
        return choice.nextLevel >= 5 ? '全武器弹道 +1（满级总计+2）' : '全武器弹道 +1 · 伤害+4%';
      }
      return p.description;
    }

    if (choice.isLimitBreak && choice.bonusAffix) {
      return choice.bonusAffix.label;
    }

    return choice.description;
  }

  private buildEvoPairBadgeHtml(
    choice: UpgradeChoice,
    ownedWeaponIds: Set<string>,
    ownedPassiveIds: Set<string>,
  ): string {
    if (choice.isEvolution) {
      return `<span class="evo-pair-badge evo-ready">⚡ 超武成型</span>`;
    }

    if (choice.kind === 'weapon' && choice.weaponId) {
      const reqId = WEAPONS[choice.weaponId].evolutionPassive;
      const req = PASSIVES[reqId];
      const owned = ownedPassiveIds.has(reqId);
      return `<span class="evo-pair-badge ${owned ? 'owned' : ''}">配对 ${req.icon}${escapeHtml(req.name)}${owned ? '✓' : ''}</span>`;
    }

    if (choice.kind === 'passive' && choice.passiveId) {
      const wIds = getWeaponsUsingPassive(choice.passiveId);
      if (wIds.length === 0) return '';
      const ownedWId = wIds.find((id) => ownedWeaponIds.has(id));
      const targetId = ownedWId ?? wIds[0];
      const w = WEAPONS[targetId];
      const owned = Boolean(ownedWId);
      return `<span class="evo-pair-badge ${owned ? 'owned' : ''}">配对 ${w.icon}${escapeHtml(w.name)}${owned ? '✓' : ''}</span>`;
    }

    return '';
  }

  private showLevelUpModal(choices: UpgradeChoice[]): void {
    this.engine.input.reset();
    this.pendingChoices = choices;
    const snap = this.engine.getHudSnapshot();
    const ownedWeaponIds = new Set<string>(snap.weapons.map((w) => w.id));
    const ownedPassiveIds = new Set<string>(snap.passives.map((p) => p.id));

    const maxBatchedFromChoices = choices.reduce(
      (max, c) => Math.max(max, c.batchedLevels ?? 1),
      1,
    );
    const batchedLevels = Math.max(
      maxBatchedFromChoices,
      1 + Math.max(0, Math.floor(snap.pendingLevelUps ?? 0)),
    );
    const batchPillHtml =
      batchedLevels > 1
        ? `<div class="levelup-batch-pill">⚡ 连升 +${batchedLevels} 级 · 选1项，余下自动强化已装备技能！</div>`
        : '';

    const cardsHtml = choices
      .map((c, idx) => {
        const synMeta = c.synergyTag ? SYNERGY_META[c.synergyTag] : null;

        let typeBadgeHtml = '';
        if (c.isEvolution) {
          typeBadgeHtml = `<span class="badge-evo">⚡超武</span>`;
        } else if (c.isLimitBreak) {
          typeBadgeHtml = `<span class="badge-limit">✦突破</span>`;
        } else if (c.isNew) {
          typeBadgeHtml = `<span class="badge-new">新</span>`;
        } else if (c.nextLevel > 0) {
          typeBadgeHtml = `<span class="badge-lv mono">Lv.${c.currentLevel}→${c.nextLevel}</span>`;
        }

        const dotsHtml = this.buildLevelDotsHtml(c);
        const statLine = this.buildChoiceStatLine(c);
        const evoPairHtml = this.buildEvoPairBadgeHtml(c, ownedWeaponIds, ownedPassiveIds);
        const showBonusPill =
          Boolean(c.bonusAffix) && !c.isLimitBreak && c.bonusAffix!.label !== statLine;

        return `
          <button
            class="upgrade-card rarity-${c.rarity} rarity-border"
            data-choice-id="${escapeHtml(c.id)}"
          >
            <span class="upgrade-key">${idx + 1}</span>
            <div class="upgrade-left">
              <div class="upgrade-icon-box">${c.icon}</div>
              ${typeBadgeHtml}
            </div>
            <div class="upgrade-info">
              <div class="upgrade-top-line">
                <span class="upgrade-name">${escapeHtml(c.title)}</span>
                ${synMeta ? `<span class="tag-pill tag-${c.synergyTag}">${synMeta.icon}</span>` : ''}
                ${dotsHtml}
              </div>
              <div class="upgrade-stat-line">${escapeHtml(statLine)}</div>
              <div class="upgrade-bottom-line">
                ${
                  showBonusPill
                    ? `<span class="upgrade-bonus-pill">✦ ${escapeHtml(c.bonusAffix!.label)}</span>`
                    : '<span></span>'
                }
                ${evoPairHtml}
              </div>
            </div>
          </button>
        `;
      })
      .join('');

    this.modalLayer.innerHTML = `
      <div class="modal-backdrop">
        <div class="modal-card">
          <div class="modal-head">
            <div class="modal-title" style="color:var(--neon-cyan);">⬆ 升级选一</div>
            <span class="mono" style="font-size:11px;color:var(--text-muted);">1 / 2 / 3</span>
          </div>
          ${batchPillHtml}
          <div class="upgrade-list">${cardsHtml}</div>
        </div>
      </div>
    `;

    this.modalLayer
      .querySelectorAll<HTMLButtonElement>('[data-choice-id]')
      .forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.dataset.choiceId;
          if (id) this.selectUpgrade(id);
        });
      });
  }

  private selectUpgrade(choiceId: string): void {
    if (!this.pendingChoices.some((c) => c.id === choiceId)) return;
    this.pendingChoices = [];
    this.engine.feel.hapticImpact('tick');
    this.engine.applyUpgradeChoice(choiceId);
  }

  // =========================================================================
  // SUPPLY CHEST 1/3/5-SLOT NEON ROULETTE MODAL
  // =========================================================================

  private clearRouletteTimer(): void {
    this.rouletteSessionId += 1;
    if (this.rouletteTimer) {
      clearTimeout(this.rouletteTimer);
      this.rouletteTimer = null;
    }
  }

  private showChestModal(reward: ChestReward): void {
    this.engine.input.reset();
    this.clearRouletteTimer();
    const sessionId = ++this.rouletteSessionId;
    this.activeChestReward = reward;
    this.rouletteFinished = false;

    const totalCells = 12;
    const fillerIcons = ['⚔', '⚡', '🚀', '🪙', '🛡', '💠', '🔥', '❄', '🛸', '🟣', '⚙', '🧲'];
    const fillerNames = ['斩刃', '天雷', '飞弹', '金币', '护甲', '核心', '霰弹', '冰锥', '蜂群', '重力', '锯盘', '磁力'];

    const winnerIndices: number[] = [];
    const usedCells = new Set<number>();
    const step = Math.floor(totalCells / Math.max(1, reward.items.length));
    for (let i = 0; i < reward.items.length && i < totalCells; i++) {
      let cell = (i * Math.max(2, step) + 1) % totalCells;
      while (usedCells.has(cell)) {
        cell = (cell + 1) % totalCells;
      }
      usedCells.add(cell);
      winnerIndices.push(cell);
    }
    this.activeWinnerIndices = winnerIndices;

    const cellsHtml = Array.from({ length: totalCells }, (_, idx) => {
      const winPos = winnerIndices.indexOf(idx);
      const item = winPos >= 0 ? reward.items[winPos] : null;
      const icon = item ? item.icon : fillerIcons[idx % fillerIcons.length];
      const label = item ? item.title : fillerNames[idx % fillerNames.length];
      return `
        <div class="roulette-cell" data-cell="${idx}">
          <span>${icon}</span>
          <small>${escapeHtml(label)}</small>
        </div>
      `;
    }).join('');

    this.modalLayer.innerHTML = `
      <div class="modal-backdrop" data-chest-backdrop="1">
        <div class="modal-card chest-modal-card">
          <div class="modal-head">
            <div class="modal-title" id="chest-modal-title" style="color:var(--neon-gold);">🎁 空投 ${reward.slotCount}连抽</div>
            <span class="rarity-badge rarity-legendary mono">🪙 +${formatNumber(reward.totalGold)}</span>
          </div>

          <div class="roulette-grid" id="roulette-grid">${cellsHtml}</div>

          <div class="modal-scroll">
            <div class="chest-reward-list" id="chest-reward-list"></div>
          </div>

          <div class="action-row chest-action-row">
            <button class="btn-ghost" id="chest-skip-btn" type="button">⏭ 跳过</button>
            <button class="btn-neon btn-gold" id="chest-claim-btn" type="button" disabled>收下</button>
          </div>
        </div>
      </div>
    `;

    const backdrop = this.modalLayer.querySelector<HTMLElement>('[data-chest-backdrop]');
    const card = this.modalLayer.querySelector<HTMLElement>('.chest-modal-card');
    const skipBtn = this.modalLayer.querySelector<HTMLButtonElement>('#chest-skip-btn');
    const claimBtn = this.modalLayer.querySelector<HTMLButtonElement>('#chest-claim-btn');

    card?.addEventListener('click', (e) => e.stopPropagation());
    backdrop?.addEventListener('click', (e) => {
      if (e.target === backdrop && this.rouletteFinished) {
        this.closeChestModal();
      }
    });

    skipBtn?.addEventListener('pointerdown', (e) => e.stopPropagation());
    skipBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.finishChestRouletteNow(sessionId);
    });

    claimBtn?.addEventListener('pointerdown', (e) => e.stopPropagation());
    claimBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.closeChestModal();
    });

    if (reward.items.length === 0) {
      this.finishChestRouletteNow(sessionId);
      return;
    }

    const cells = Array.from(
      this.modalLayer.querySelectorAll<HTMLElement>('.roulette-cell'),
    );
    let currentCell = 0;
    const lastWinner = winnerIndices.length > 0 ? winnerIndices[winnerIndices.length - 1] : 0;
    const totalSteps = 18 + lastWinner;
    let stepCount = 0;
    const revealedWinners = new Set<number>();

    const tick = () => {
      if (sessionId !== this.rouletteSessionId || this.rouletteFinished) return;

      cells.forEach((c, i) => {
        if (!revealedWinners.has(i)) c.classList.remove('lit');
      });

      const cellIdx = currentCell % totalCells;
      cells[cellIdx]?.classList.add('lit');
      const progress = stepCount / Math.max(1, totalSteps);
      this.engine.audio.playRouletteTick(0.85 + progress * 0.7);
      this.engine.feel.hapticImpact('tick');

      if (winnerIndices.length > 0) {
        const revealSlot = Math.floor(
          ((stepCount - 8) / Math.max(1, totalSteps - 8)) * winnerIndices.length,
        );
        if (revealSlot >= 0 && revealSlot < winnerIndices.length) {
          const wCell = winnerIndices[revealSlot];
          if (!revealedWinners.has(wCell) && cellIdx === wCell) {
            revealedWinners.add(wCell);
            cells[wCell]?.classList.add('winner');
            const won = reward.items[revealSlot];
            if (won) {
              this.appendChestRewardRow(won);
              if (won.kind === 'evolution') {
                this.engine.audio.playEvo();
                this.engine.feel.hapticImpact('jackpot');
              } else {
                this.engine.audio.playPickupSpecial();
                this.engine.feel.hapticImpact('crit');
              }
            }
          }
        }
      }

      stepCount += 1;
      currentCell += 1;

      if (stepCount > totalSteps) {
        this.finishChestRouletteNow(sessionId);
        return;
      }

      const delay = 45 + Math.pow(progress, 2.2) * 165;
      this.rouletteTimer = setTimeout(tick, delay);
    };

    this.rouletteTimer = setTimeout(tick, 60);
  }

  private appendChestRewardRow(item: ChestReward['items'][number]): void {
    const list = this.modalLayer.querySelector('#chest-reward-list');
    if (!list) return;
    const isEvo = item.kind === 'evolution';
    const row = document.createElement('div');
    row.className = `chest-reward-row ${isEvo ? 'evo' : ''} rarity-${item.rarity}`;
    row.innerHTML = `
      <span style="font-size:20px;">${item.icon}</span>
      <div style="flex:1;min-width:0;">
        <div style="font-weight:900;font-size:13px;" class="rarity-text">
          ${isEvo ? '⚡ ' : ''}${escapeHtml(item.title)}
        </div>
        <div style="font-size:11px;color:var(--text-secondary);">${escapeHtml(item.subtitle)}</div>
      </div>
      <span class="rarity-badge rarity-${item.rarity}">${escapeHtml(RARITIES[item.rarity].name)}</span>
    `;
    list.appendChild(row);
  }

  private finishChestRouletteNow(expectedSessionId?: number): void {
    if (
      expectedSessionId !== undefined &&
      expectedSessionId !== this.rouletteSessionId
    ) {
      return;
    }
    if (this.rouletteFinished || !this.activeChestReward) return;

    this.clearRouletteTimer();
    this.rouletteFinished = true;

    const reward = this.activeChestReward;
    const list = this.modalLayer.querySelector('#chest-reward-list');
    if (list) {
      list.innerHTML = '';
      if (reward.items.length > 0) {
        for (const item of reward.items) {
          this.appendChestRewardRow(item);
        }
      } else {
        this.appendChestRewardRow({
          kind: 'gold',
          title: `金币补给 +${formatNumber(reward.totalGold)}`,
          subtitle: '已自动存入战利品账户',
          icon: '🪙',
          rarity: 'rare',
          goldAmount: reward.totalGold,
        });
      }
    }

    const cells = this.modalLayer.querySelectorAll<HTMLElement>('.roulette-cell');
    cells.forEach((c) => c.classList.remove('lit'));
    for (const idx of this.activeWinnerIndices) {
      cells[idx]?.classList.add('winner');
    }

    const hasEvo = reward.items.some((i) => i.kind === 'evolution');
    if (hasEvo) {
      this.engine.audio.playEvo();
    } else {
      this.engine.audio.playJackpot();
    }
    this.engine.feel.hapticImpact('jackpot');

    const skipBtn = this.modalLayer.querySelector<HTMLButtonElement>('#chest-skip-btn');
    const claimBtn = this.modalLayer.querySelector<HTMLButtonElement>('#chest-claim-btn');
    const grid = this.modalLayer.querySelector<HTMLElement>('#roulette-grid');
    const titleEl = this.modalLayer.querySelector<HTMLElement>('#chest-modal-title');
    if (grid) {
      grid.style.display = 'none';
    }
    if (titleEl) {
      const count = Math.max(1, reward.items.length);
      titleEl.textContent = `🎁 已获得全部 ${count} 件战利品`;
    }
    if (skipBtn) {
      skipBtn.disabled = true;
      skipBtn.style.display = 'none';
    }
    if (claimBtn) {
      claimBtn.disabled = false;
      claimBtn.textContent = '✅ 全部收下';
      claimBtn.classList.add('chest-claim-ready');
    }
  }

  private closeChestModal(): void {
    const shouldNotifyEngine =
      this.activeChestReward !== null || this.engine.getState() === 'chest';
    this.clearRouletteTimer();
    this.activeChestReward = null;
    this.activeWinnerIndices = [];
    this.rouletteFinished = false;
    this.modalLayer.innerHTML = '';
    if (shouldNotifyEngine) {
      this.engine.closeChest();
    }
  }

  // =========================================================================
  // PAUSE MODAL
  // =========================================================================

  private showPauseModal(): void {
    const snap = this.engine.getHudSnapshot();
    const vfxMode = this.getVfxMode();
    const hapticsLevel = this.getHapticsLevel();
    const dmgTextMode = this.engine.getDamageTextMode();

    const weaponChips = snap.weapons
      .map(
        (w) => `
        <span class="pause-chip ${w.evolved ? 'evolved' : ''}">
          ${w.icon} ${escapeHtml(w.name)} <strong>${w.evolved ? '★' : `Lv.${w.level}`}</strong>
        </span>
      `,
      )
      .join('');

    this.modalLayer.innerHTML = `
      <div class="modal-backdrop">
        <div class="modal-card">
          <div class="modal-head">
            <div class="modal-title">⏸ 暂停</div>
            <span class="mono" style="font-size:13px;color:var(--neon-cyan);">${formatTime(snap.elapsedSec)}</span>
          </div>

          ${
            weaponChips
              ? `<div class="pause-loadout-wrap">${weaponChips}</div>`
              : ''
          }

          <button class="btn-neon" data-action="resume-run">▶ 继续割草</button>

          <div class="action-row-3">
            <button class="btn-ghost btn-sm" data-action="pause-vfx">${VFX_MODE_META[vfxMode].short}</button>
            <button class="btn-ghost btn-sm" data-action="pause-haptics">${HAPTICS_META[hapticsLevel].label}</button>
            <button class="btn-ghost btn-sm" data-action="pause-mute">${this.engine.isMuted() ? '🔇 静音' : '🔊 音效'}</button>
          </div>

          <button class="btn-ghost btn-sm" style="width:100%;" data-action="pause-dmg-text">${DAMAGE_TEXT_META[dmgTextMode].label}</button>

          <button class="btn-danger btn-sm" style="width:100%;" data-action="abandon-run">🏳 结算撤离</button>
        </div>
      </div>
    `;

    this.modalLayer
      .querySelector('[data-action="resume-run"]')
      ?.addEventListener('click', () => this.engine.resume());

    this.modalLayer
      .querySelector('[data-action="pause-vfx"]')
      ?.addEventListener('click', () => {
        this.cycleVfxMode();
        this.showPauseModal();
      });

    this.modalLayer
      .querySelector('[data-action="pause-haptics"]')
      ?.addEventListener('click', () => {
        this.cycleHapticsLevel();
        this.showPauseModal();
      });

    this.modalLayer
      .querySelector('[data-action="pause-mute"]')
      ?.addEventListener('click', () => {
        const muted = this.engine.toggleMute();
        this.save.muted = muted;
        this.persistSave(false);
        if (this.hudRefs) {
          this.hudRefs.muteBtn.textContent = muted ? '🔇' : '🔊';
        }
        this.showPauseModal();
      });

    this.modalLayer
      .querySelector('[data-action="pause-dmg-text"]')
      ?.addEventListener('click', () => {
        this.engine.cycleDamageTextMode();
        this.showPauseModal();
      });

    this.modalLayer
      .querySelector('[data-action="abandon-run"]')
      ?.addEventListener('click', () => {
        this.engine.endRun(false);
      });
  }

  // =========================================================================
  // RUN END & RESULT SCREEN
  // =========================================================================

  private async handleRunEnd(summary: RunSummary): Promise<void> {
    this.lastSummary = summary;
    this.lastScoreSubmit = null;

    this.save.gold += summary.goldEarned;
    this.save.cores += summary.coresEarned;
    this.save.totalKills += summary.kills;
    this.save.totalRuns += 1;
    if (summary.score > (this.save.bestScores[summary.mode] ?? 0)) {
      this.save.bestScores[summary.mode] = summary.score;
    }
    if (summary.victory && summary.mode === 'stage') {
      this.save.highestTierCleared = Math.max(this.save.highestTierCleared, summary.tier);
    }

    if (summary.droppedGear.length > 0) {
      this.save.inventory.unshift(...summary.droppedGear);
      if (this.save.inventory.length > 80) {
        this.save.inventory.length = 80;
      }
    }

    this.persistSave(true);
    this.renderResultModal(summary, null);

    const submitRes = await apiClient.submitScore({
      runId: this.currentRunId,
      mode: summary.mode,
      score: summary.score,
      kills: summary.kills,
      durationSec: Math.max(1, Math.round(summary.durationSec)),
      maxCombo: summary.maxCombo,
      levelReached: summary.levelReached,
      characterId: summary.characterId,
      biome: summary.biome,
      stageSeed: summary.stageSeed,
      tier: summary.tier,
      mutators: summary.mutators,
      weapons: summary.weapons.map((w) => (w.evolved ? `${w.id}:evo` : `${w.id}:${w.level}`)),
    });

    this.lastScoreSubmit = submitRes;
    if (this.lastSummary === summary) {
      this.renderResultModal(summary, submitRes);
    }
  }

  private renderResultModal(
    summary: RunSummary,
    scoreRes: ScoreSubmitResponse | null,
  ): void {
    const totalDmg = Math.max(
      1,
      summary.weapons.reduce((acc, w) => acc + w.damageDealt, 0),
    );
    const sortedWeapons = [...summary.weapons].sort(
      (a, b) => b.damageDealt - a.damageDealt,
    );

    const dmgBarsHtml = sortedWeapons
      .map((w) => {
        const pct = Math.round((w.damageDealt / totalDmg) * 100);
        return `
          <div class="dmg-bar-row">
            <div class="dmg-bar-top">
              <span>${w.icon} ${escapeHtml(w.name)}${w.evolved ? ' ★' : ` Lv.${w.level}`}</span>
              <span class="mono">${pct}%</span>
            </div>
            <div class="dmg-bar-track">
              <div class="dmg-bar-fill" style="width:${Math.max(3, pct)}%"></div>
            </div>
          </div>
        `;
      })
      .join('');

    const lootHtml =
      summary.droppedGear.length === 0
        ? `<div class="empty-state" style="padding:8px;">无装备掉落</div>`
        : summary.droppedGear
            .map((item) => {
              const slotDef = GEAR_SLOTS[item.slot];
              const mainChip = formatAffixChip(item.mainStat.id, item.mainStat.value);
              return `
                <button
                  class="loot-card rarity-${item.rarity} rarity-border"
                  data-result-gear="${escapeHtml(item.uid)}"
                >
                  <span class="loot-card-icon">${slotDef.icon}</span>
                  <div class="loot-card-info">
                    <div class="loot-card-name rarity-text">${escapeHtml(item.name)}</div>
                    <div class="loot-card-sub">${escapeHtml(mainChip)}${item.legendaryAspect ? ' ★' : ''}</div>
                  </div>
                </button>
              `;
            })
            .join('');

    const rankBadgeHtml = scoreRes
      ? `
        <div style="display:flex;align-items:center;justify-content:center;gap:6px;margin-top:4px;flex-wrap:wrap;">
          <span class="rarity-badge rarity-rare">${scoreRes.offline ? '本地' : '全服'} #${scoreRes.rank}</span>
          ${scoreRes.isPersonalBest ? `<span class="rarity-badge rarity-legendary">🏆 新纪录</span>` : ''}
        </div>
      `
      : '';

    this.modalLayer.innerHTML = `
      <div class="modal-backdrop">
        <div class="modal-card">
          <div class="result-banner">
            <div class="result-title ${summary.victory ? 'victory' : 'gameover'}">
              ${summary.victory ? '🏆 突围胜利!' : '💀 战斗结束'}
            </div>
            <div class="result-score-big">${formatNumber(summary.score)}</div>
            <div class="mono" style="font-size:11px;color:var(--text-secondary);">
              ${summary.mode === 'endless' ? '∞ 无尽' : `T${summary.tier}`} · ×${summary.scoreBreakdown.multiplier.toFixed(2)}
            </div>
            ${rankBadgeHtml}
          </div>

          <div class="modal-scroll">
            <div class="result-grid">
              <div class="result-stat"><small>☠ 击杀</small><strong>${formatNumber(summary.kills)}</strong></div>
              <div class="result-stat"><small>⏱ 时长</small><strong>${formatTime(summary.durationSec)}</strong></div>
              <div class="result-stat"><small>🔥 连杀</small><strong>${formatNumber(summary.maxCombo)}</strong></div>
              <div class="result-stat"><small>⬆ 等级</small><strong>Lv.${summary.levelReached}</strong></div>
              <div class="result-stat"><small>🪙 金币</small><strong style="color:var(--neon-gold);">+${formatNumber(summary.goldEarned)}</strong></div>
              <div class="result-stat"><small>💠 晶核</small><strong style="color:var(--neon-cyan);">+${formatNumber(summary.coresEarned)}</strong></div>
            </div>

            <div class="dmg-bar-list">${dmgBarsHtml}</div>

            ${
              summary.droppedGear.length > 0
                ? `<div class="section-label"><span>🎁 战利品 (${summary.droppedGear.length})</span></div><div class="loot-grid">${lootHtml}</div>`
                : ''
            }
          </div>

          <div class="action-row">
            <button class="btn-neon" data-action="play-again">⚡ 再来一局</button>
            <button class="btn-ghost" data-action="back-lobby">🏠 大厅</button>
          </div>
        </div>
      </div>
    `;

    this.modalLayer
      .querySelectorAll<HTMLButtonElement>('[data-result-gear]')
      .forEach((btn) => {
        btn.addEventListener('click', () => {
          const uid = btn.dataset.resultGear;
          if (uid) {
            this.inspectedGearUid = uid;
            this.renderOverlayModals();
          }
        });
      });

    this.modalLayer
      .querySelector('[data-action="play-again"]')
      ?.addEventListener('click', () => {
        void this.startGameRun();
      });

    this.modalLayer
      .querySelector('[data-action="back-lobby"]')
      ?.addEventListener('click', () => {
        this.engine.stop();
        this.lastSummary = null;
        this.modalLayer.innerHTML = '';
        this.hudLayer.innerHTML = '';
        this.hudRefs = null;
        this.renderLobby();
      });
  }
}
