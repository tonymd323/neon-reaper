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
  MUTATORS,
  SYNERGY_META,
  TALENT_LIST,
  TALENTS,
  WEAPONS,
} from '../game/data/catalog';
import {
  FORGE_MULTI_COST,
  FORGE_PITY_THRESHOLD,
  FORGE_SINGLE_COST,
  formatAffixLine,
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
import type { GameEngine } from '../game/GameEngine';
import type {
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

export class UIManager {
  private root: HTMLElement;
  private engine: GameEngine;
  private canvas: HTMLCanvasElement;

  private save: SaveData;
  private stageSeed: string;
  private stageConfig: StageConfig;
  private activeTab: LobbyTab = 'deploy';
  private armoryFilter: ArmoryFilter = 'all';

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
  private syncStatusText = '本地存档';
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
    xpText: HTMLElement;
    scoreVal: HTMLElement;
    killsText: HTMLElement;
    goldText: HTMLElement;
    timerText: HTMLElement;
    biomeChip: HTMLElement;
    hpFill: HTMLElement;
    hpText: HTMLElement;
    weaponsRow: HTMLElement;
    passivesRow: HTMLElement;
    objectiveWrap: HTMLElement;
    objectiveTitle: HTMLElement;
    objectiveTimer: HTMLElement;
    objectiveFill: HTMLElement;
    bossWrap: HTMLElement;
    bossName: HTMLElement;
    bossHpText: HTMLElement;
    bossFill: HTMLElement;
    bossWarn: HTMLElement;
    comboWrap: HTMLElement;
    comboNum: HTMLElement;
    comboLabel: HTMLElement;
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

  // Chest roulette timer
  private rouletteTimer: ReturnType<typeof setTimeout> | null = null;
  private activeChestReward: ChestReward | null = null;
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

  private bindEngineCallbacks(): void {
    this.engine.setCallbacks({
      onHudUpdate: (snap) => this.updateHud(snap),
      onLevelUp: (choices) => this.showLevelUpModal(choices),
      onChestOpen: (reward) => this.showChestModal(reward),
      onRunEnd: (summary) => void this.handleRunEnd(summary),
      onStateChange: (state) => this.handleStateChange(state),
      onBanner: (text) => this.pushBattleToast(text, text.includes('传说') || text.includes('超武') || text.includes('跃迁')),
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
        this.syncStatusText = '云端已同步';
        this.refreshStagePreview();
        if (this.engine.getState() === 'menu') {
          this.renderLobby();
        }
        return;
      }
    }
    this.isCloudSynced = false;
    this.syncStatusText = health ? '游客本地存档' : '离线模式';
    if (this.engine.getState() === 'menu') {
      this.renderLobby();
    }
  }

  private persistSave(syncCloud = true): void {
    saveLocalSave(this.save);
    if (syncCloud && apiClient.isAuthenticated) {
      this.syncStatusText = '同步中...';
      void apiClient.syncSave(this.save).then((res) => {
        if (res.ok && !res.offline) {
          this.isCloudSynced = true;
          this.syncStatusText = '云端已同步';
        } else {
          this.isCloudSynced = false;
          this.syncStatusText = '离线本地存档';
        }
        const el = this.lobbyLayer.querySelector('.sync-indicator');
        if (el) {
          el.textContent = this.isCloudSynced ? '☁ 云端已同步' : `⚡ ${this.syncStatusText}`;
          el.classList.toggle('synced', this.isCloudSynced);
        }
      });
    }
  }

  private showGlobalToast(message: string): void {
    if (this.globalToastTimer) clearTimeout(this.globalToastTimer);
    this.toastLayer.innerHTML = `<div class="global-toast">${escapeHtml(message)}</div>`;
    this.globalToastTimer = setTimeout(() => {
      this.toastLayer.innerHTML = '';
    }, 2400);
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
      this.pendingChoices = [];
      this.modalLayer.innerHTML = '';
    } else if (state === 'paused') {
      this.showPauseModal();
    }
  }

  // =========================================================================
  // LOBBY SCREEN (Deploy / Armory / Talents)
  // =========================================================================

  private renderLobby(): void {
    const user = apiClient.currentUser;
    const isOnline = apiClient.isOnline;
    const isMuted = this.engine.isMuted();

    const accountLabel = user ? user.displayName : '登录 / 注册';
    const dotClass = user && isOnline ? 'online' : 'offline';

    let bodyHtml = '';
    if (this.activeTab === 'deploy') {
      bodyHtml = this.buildDeployTabHtml();
    } else if (this.activeTab === 'armory') {
      bodyHtml = this.buildArmoryTabHtml();
    } else {
      bodyHtml = this.buildTalentsTabHtml();
    }

    const invCount = this.save.inventory.length;

    this.lobbyLayer.innerHTML = `
      <div class="lobby-screen">
        <header class="lobby-topbar">
          <button class="account-pill" data-action="open-auth" title="账号与云存档">
            <span class="status-dot ${dotClass}"></span>
            <span>${escapeHtml(accountLabel)}</span>
          </button>
          <div class="topbar-actions">
            <button class="icon-btn" data-action="open-leaderboard">🏆 排行榜</button>
            <button class="icon-btn" data-action="toggle-mute" aria-label="音效开关">${isMuted ? '🔇' : '🔊'}</button>
          </div>
        </header>

        <div class="lobby-resource-strip">
          <div class="resource-group">
            <span class="resource-pill gold mono">🪙 ${formatNumber(this.save.gold)}</span>
            <span class="resource-pill cores mono">💠 ${formatNumber(this.save.cores)}</span>
          </div>
          <span class="sync-indicator ${this.isCloudSynced ? 'synced' : ''}">
            ${this.isCloudSynced ? '☁ 云端已同步' : `⚡ ${escapeHtml(this.syncStatusText)}`}
          </span>
        </div>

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
            ${invCount > 0 ? `<span class="tab-badge">${invCount}</span>` : ''}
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
    const gearStats = computeGearStats(this.save.equipped);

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
            <span>${escapeHtml(m.name)}</span>
            <strong class="mono">+${Math.round(m.scoreBonusPct * 100)}%</strong>
          </span>
        `;
      })
      .join('');

    const charsHtml = CHARACTER_LIST.map((ch) => {
      const unlocked = this.save.unlockedCharacters.includes(ch.id);
      const selected = this.save.selectedCharacter === ch.id;
      const starter = WEAPONS[ch.starterWeapon];
      return `
        <div
          class="char-card ${selected ? 'selected' : ''} ${unlocked ? '' : 'locked'}"
          style="--char-color: ${ch.color}"
          data-char="${ch.id}"
        >
          <div class="char-avatar">${ch.icon}</div>
          <div class="char-name">${escapeHtml(ch.name)}</div>
          <div class="char-weapon">${starter.icon} ${escapeHtml(starter.name)}</div>
          <div class="char-ult">大招: ${escapeHtml(ch.ultimateName)}</div>
          ${
            unlocked
              ? `<span style="font-size:10px;color:${selected ? ch.color : 'var(--text-muted)'};font-weight:700;">${selected ? '✓ 已出战' : '点击切换'}</span>`
              : `<button class="char-unlock-btn" data-unlock-char="${ch.id}">🔓 ${ch.unlockCost} 金</button>`
          }
        </div>
      `;
    }).join('');

    const bestScore = this.save.bestScores[mode] ?? 0;

    return `
      <div class="hero-header">
        <div class="hero-title">NEON REAPER</div>
        <div class="hero-subtitle">霓虹收割者 · 战力 ${formatNumber(gearStats.powerScore)} · 最高分 ${formatNumber(bestScore)}</div>
      </div>

      <div class="mode-switch">
        <button class="mode-btn ${mode === 'stage' ? 'active' : ''}" data-mode="stage">
          <span>🎯 随机闯关</span>
          <small>5分钟 · 终极 Boss · 爆装</small>
        </button>
        <button class="mode-btn endless ${mode === 'endless' ? 'active' : ''}" data-mode="endless">
          <span>∞ 无尽模式</span>
          <small>90s 生态跃迁 · 冲榜</small>
        </button>
      </div>

      <div class="tier-row">
        <span class="tier-label">难度阶层</span>
        <div class="tier-pills">${tierHtml}</div>
      </div>

      <section class="stage-card" style="--biome-accent: ${biome.palette.primary}">
        <div class="stage-card-head">
          <div class="biome-badge">
            <span>🌐 ${escapeHtml(biome.name)}</span>
            <span style="font-size:10px;opacity:.75;">[${escapeHtml(biome.badge)}]</span>
          </div>
          <span class="score-mult-badge mono">积分 ×${this.stageConfig.scoreMultiplier.toFixed(2)}</span>
        </div>
        <div class="stage-desc">机关：${escapeHtml(biome.hazardSummary)} · ${escapeHtml(biome.description)}</div>
        <div class="mutator-list">${mutatorsHtml}</div>
        <div class="seed-row">
          <span style="font-size:11px;color:var(--text-muted);font-weight:700;">种子</span>
          <input
            type="text"
            class="seed-input"
            id="stage-seed-input"
            maxlength="20"
            value="${escapeHtml(this.stageSeed)}"
            aria-label="关卡种子"
          />
          <button class="btn-neon btn-sm" data-action="reroll-seed">🎲 重随</button>
        </div>
      </section>

      <div class="section-label">
        <span>选择收割者机甲</span>
        <span style="color:var(--neon-cyan);font-size:11px;">${escapeHtml(CHARACTERS[this.save.selectedCharacter].ultimateDescription)}</span>
      </div>

      <div class="char-grid">${charsHtml}</div>

      <button class="btn-deploy ${mode === 'endless' ? 'endless-cta' : ''}" data-action="start-run">
        ${mode === 'endless' ? '∞ 开启无尽冲榜' : `⚡ 立即出击 (T${tier})`}
      </button>
    `;
  }

  private buildArmoryTabHtml(): string {
    const stats = computeGearStats(this.save.equipped);

    const slotsHtml = GEAR_SLOT_IDS.map((slotId) => {
      const slotDef = GEAR_SLOTS[slotId];
      const item = this.save.equipped[slotId];
      if (!item) {
        return `
          <div class="equip-slot-card">
            <div class="equip-slot-top">
              <span>${slotDef.icon} ${escapeHtml(slotDef.name)}</span>
              <span>空槽位</span>
            </div>
            <div style="font-size:11px;color:var(--text-muted);margin-top:8px;">点击下方背包装备穿戴</div>
          </div>
        `;
      }
      const rar = RARITIES[item.rarity];
      const setLabel = item.setId ? GEAR_SETS[item.setId].name.replace('套装', '') : '';
      return `
        <button
          class="equip-slot-card filled rarity-${item.rarity} rarity-border"
          data-inspect-gear="${escapeHtml(item.uid)}"
        >
          <div class="equip-slot-top">
            <span>${slotDef.icon} ${escapeHtml(slotDef.name)}</span>
            <span class="rarity-text" style="font-weight:800;">${escapeHtml(rar.name)}</span>
          </div>
          <div class="equip-slot-name rarity-text">${escapeHtml(item.name)}</div>
          <div class="equip-slot-stat">${escapeHtml(formatAffixLine(item.mainStat.id, item.mainStat.value))}</div>
          <div class="equip-slot-affix-count">
            ${item.affixes.length}词条${setLabel ? ` · ${escapeHtml(setLabel)}套` : ''}${item.legendaryAspect ? ' · ★传奇' : ''}
          </div>
        </button>
      `;
    }).join('');

    const setMap = new Map(stats.activeSets.map((s) => [s.setId, s]));
    const setsHtml = GEAR_SET_IDS.map((setId) => {
      const def = GEAR_SETS[setId];
      const active = setMap.get(setId);
      const count = active?.count ?? 0;
      const cls = active?.has4pc ? 'active-4' : active?.has2pc ? 'active-2' : '';
      return `
        <span class="set-pill ${cls}" title="2件: ${escapeHtml(def.bonus2pcDesc)} | 4件: ${escapeHtml(def.bonus4pcDesc)}">
          ${escapeHtml(def.name)} (${count}/4)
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
        ? `<div class="empty-state" style="grid-column:1/-1;">暂无该槽位装备，点击上方锻造或进入战斗刷宝！</div>`
        : filteredInv
            .map((item) => {
              const slotDef = GEAR_SLOTS[item.slot];
              const power = computeItemPower(item);
              return `
                <button
                  class="inv-item rarity-${item.rarity} rarity-border"
                  data-inspect-gear="${escapeHtml(item.uid)}"
                  title="${escapeHtml(item.name)}"
                >
                  ${item.setId ? '<span class="inv-set-dot" title="套装装备"></span>' : ''}
                  <span class="inv-icon">${slotDef.icon}</span>
                  <span class="inv-name rarity-text">${escapeHtml(item.name)}</span>
                  <span class="inv-meta mono">⚡${power}</span>
                </button>
              `;
            })
            .join('');

    const filters: Array<{ id: ArmoryFilter; label: string }> = [
      { id: 'all', label: '全部' },
      { id: 'weapon_core', label: '武器' },
      { id: 'exo_armor', label: '护甲' },
      { id: 'thruster', label: '推进' },
      { id: 'neural_chip', label: '芯片' },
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
      <div class="section-label">
        <span>已穿戴机甲装备 (点击洗练/查看)</span>
        <span class="mono" style="color:var(--neon-gold);">战力 ${formatNumber(stats.powerScore)}</span>
      </div>

      <div class="equipped-grid">${slotsHtml}</div>

      <div class="set-resonance-bar">${setsHtml}</div>

      <div class="stats-strip">
        <div class="stat-mini"><span>攻击</span><strong>+${formatPct(stats.attackPct)}</strong></div>
        <div class="stat-mini"><span>暴击</span><strong>+${formatPct(stats.critRate)}</strong></div>
        <div class="stat-mini"><span>冷却</span><strong>-${formatPct(stats.cooldownPct)}</strong></div>
        <div class="stat-mini"><span>弹道</span><strong>+${stats.bonusProjectiles}</strong></div>
        <div class="stat-mini"><span>范围</span><strong>+${formatPct(stats.areaPct)}</strong></div>
        <div class="stat-mini"><span>生命</span><strong>+${Math.round(stats.flatHp)}</strong></div>
        <div class="stat-mini"><span>积分</span><strong>+${formatPct(stats.scoreBonusPct)}</strong></div>
        <div class="stat-mini"><span>掉宝</span><strong>+${formatPct(stats.magicFindPct)}</strong></div>
      </div>

      <div class="forge-bar">
        <button class="btn-neon btn-sm" data-action="forge-single" ${this.save.gold < FORGE_SINGLE_COST ? 'disabled' : ''}>
          🔨 锻造 1x (${FORGE_SINGLE_COST}金)
        </button>
        <button class="btn-neon btn-gold btn-sm" data-action="forge-multi" ${this.save.gold < FORGE_MULTI_COST ? 'disabled' : ''}>
          ✨ 5连保底紫+ (${FORGE_MULTI_COST}金)
        </button>
      </div>

      <div class="filter-bar">
        <div class="filter-pills">${filterHtml}</div>
        <button class="btn-danger btn-sm" data-action="auto-salvage" ${lowCount === 0 ? 'disabled' : ''}>
          ♻ 分解白/绿 (${lowCount})
        </button>
      </div>

      <div class="section-label">
        <span>装备背包 (${this.save.inventory.length}/80)</span>
        <span style="font-size:10.5px;color:var(--text-muted);">史诗保底 ${this.save.forgePityCounter}/${FORGE_PITY_THRESHOLD}</span>
      </div>

      <div class="inventory-grid">${invHtml}</div>
    `;
  }

  private buildTalentsTabHtml(): string {
    const cardsHtml = TALENT_LIST.map((t) => {
      const lv = this.save.talents[t.id] ?? 0;
      const maxed = lv >= t.maxLevel;
      const cost = maxed ? 0 : getTalentCost(t.id, lv);
      const canBuy = !maxed && this.save.gold >= cost;

      const pips = Array.from({ length: t.maxLevel }, (_, idx) => {
        return `<span class="talent-pip ${idx < lv ? 'filled' : ''}"></span>`;
      }).join('');

      return `
        <div class="talent-card">
          <div class="talent-head">
            <span class="talent-icon">${t.icon}</span>
            <span class="talent-lvl">LV.${lv}/${t.maxLevel}</span>
          </div>
          <div class="talent-name" style="color:${t.color}">${escapeHtml(t.name)}</div>
          <div class="talent-desc">${escapeHtml(t.description)}<br/><strong style="color:var(--text-primary);">${escapeHtml(t.perLevelLabel)} / 级</strong></div>
          <div class="talent-pips">${pips}</div>
          <button
            class="btn-neon btn-sm ${maxed ? 'btn-ghost' : ''}"
            data-upgrade-talent="${t.id}"
            ${!canBuy ? 'disabled' : ''}
          >
            ${maxed ? '✓ 已满级' : `升级 · 🪙 ${formatNumber(cost)}`}
          </button>
        </div>
      `;
    }).join('');

    return `
      <div class="section-label">
        <span>永久局外天赋强化</span>
        <span style="font-size:11px;color:var(--neon-cyan);">升级自动同步云端</span>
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

    // Seed input & reroll
    const seedInput = this.lobbyLayer.querySelector<HTMLInputElement>('#stage-seed-input');
    seedInput?.addEventListener('change', () => {
      const cleaned = seedInput.value.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
      this.stageSeed = cleaned || rerollStageSeed();
      this.refreshStagePreview();
      this.renderLobby();
    });

    this.lobbyLayer
      .querySelector('[data-action="reroll-seed"]')
      ?.addEventListener('click', () => {
        this.stageSeed = rerollStageSeed();
        this.refreshStagePreview();
        this.engine.audio.playRouletteTick(1.4);
        this.renderLobby();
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
          this.showGlobalToast(`金币不足，需要 ${def.unlockCost} 金币`);
          return;
        }
        this.save.gold -= def.unlockCost;
        this.save.unlockedCharacters.push(charId);
        this.save.selectedCharacter = charId;
        this.persistSave(true);
        this.engine.audio.playJackpot();
        this.showGlobalToast(`已解锁新角色：${def.name}！`);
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
          this.showGlobalToast(res.error ?? '锻造失败');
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
          this.showGlobalToast(`锻造获得 [${rar.name}] ${item.name}！`);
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
          this.showGlobalToast(res.error ?? '锻造失败');
          return;
        }
        this.persistSave(true);
        this.engine.audio.playJackpot();
        const sorted = sortInventory(res.items);
        const best = sorted[0];
        const summaryNames = sorted
          .map((i) => `[${RARITIES[i.rarity].name}]${i.name}`)
          .slice(0, 2)
          .join('、');
        this.showGlobalToast(`5连锻造完成！最佳：${summaryNames}...`);
        if (best) {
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
          this.showGlobalToast('背包中没有可分解的普通/精良装备');
          return;
        }
        this.persistSave(true);
        this.engine.audio.playPickupSpecial();
        this.showGlobalToast(
          `已分解 ${res.salvagedCount} 件装备，获得 +${res.coresGained} 晶核、+${res.goldGained} 金币`,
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
          this.showGlobalToast(`${def.name} 升至 LV.${curLv + 1}！`);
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
      compareHtml = `<span class="${cls}">对比当前穿戴：${sign}${cmp.deltaPower} 战力</span>`;
    } else {
      compareHtml = `<span style="font-size:11px;color:var(--neon-cyan);font-weight:700;">✓ 当前已穿戴</span>`;
    }

    const affixesHtml = item.affixes
      .map(
        (af) => `
        <div class="affix-row">
          <span>${escapeHtml(formatAffixLine(af.id, af.value).split(' ')[0])}</span>
          <span class="affix-val">${escapeHtml(formatAffixLine(af.id, af.value).split(' ').slice(1).join(' '))}</span>
        </div>
      `,
      )
      .join('');

    let setHtml = '';
    if (item.setId) {
      const setDef = GEAR_SETS[item.setId];
      const stats = computeGearStats(this.save.equipped);
      const active = stats.activeSets.find((s) => s.setId === item.setId);
      const count = active?.count ?? 0;
      setHtml = `
        <div class="set-box">
          <strong>套装：${escapeHtml(setDef.name)} (${count}/4)</strong>
          <div>(2件) ${escapeHtml(setDef.bonus2pcDesc)}</div>
          <div>(4件) ${escapeHtml(setDef.bonus4pcDesc)}</div>
        </div>
      `;
    }

    let aspectHtml = '';
    if (item.legendaryAspect) {
      const asp = LEGENDARY_ASPECTS[item.legendaryAspect];
      aspectHtml = `
        <div class="legendary-box">
          <strong>${asp.icon} 传奇特效【${escapeHtml(asp.name)}】</strong>
          <div>${escapeHtml(asp.description)}</div>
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
                <span class="rarity-badge rarity-${item.rarity}">${escapeHtml(rar.name)} · Lv.${item.level}</span>
                <span class="mono" style="font-size:11.5px;color:var(--neon-gold);">⚡ ${power}</span>
                ${compareHtml}
              </div>
            </div>
            <button class="modal-close" data-action="close-gear">✕</button>
          </div>

          <div class="modal-scroll">
            <div class="affix-row" style="border-color:color-mix(in srgb, var(--rc) 50%, transparent);">
              <span style="font-weight:800;color:#fff;">主属性</span>
              <span class="affix-val" style="color:var(--neon-cyan);">${escapeHtml(formatAffixLine(item.mainStat.id, item.mainStat.value))}</span>
            </div>

            <div class="section-label">
              <span>随机词条 (${item.affixes.length}条)</span>
              <span style="font-size:10.5px;color:var(--text-muted);">已洗练 ${item.reforgeCount} 次</span>
            </div>
            <div class="affix-list">${affixesHtml}</div>

            ${aspectHtml}
            ${setHtml}
          </div>

          <div class="action-row">
            ${
              isEquipped
                ? `<button class="btn-ghost" data-action="unequip-gear">卸下装备</button>`
                : `<button class="btn-neon" data-action="equip-gear">⚡ 穿戴装备</button>`
            }
            <button class="btn-neon btn-gold" data-action="reforge-gear" ${canReforge ? '' : 'disabled'}>
              🎲 洗练 (${reforgeCost.gold}金/${reforgeCost.cores}核)
            </button>
          </div>

          ${
            !isEquipped
              ? `<button class="btn-danger btn-sm" style="width:100%;" data-action="salvage-gear">♻ 分解装备 (+${rar.salvageCores} 晶核 / +${rar.salvageGold} 金币)</button>`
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
          this.showGlobalToast(res.error ?? '洗练失败');
          return;
        }
        this.persistSave(true);
        this.engine.audio.playEvo();
        this.showGlobalToast(`词条洗练成功！随机词条已刷新`);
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
          this.showGlobalToast(
            `已分解 ${item.name}，获得 +${res.coresGained} 晶核、+${res.goldGained} 金币`,
          );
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
              <div class="modal-title">👤 账号与云存档</div>
              <button class="modal-close" data-action="close-auth">✕</button>
            </div>
            <div class="glass-panel" style="padding:12px;display:flex;flex-direction:column;gap:6px;">
              <div><strong>昵称：</strong>${escapeHtml(user.displayName)}</div>
              <div><strong>账号：</strong><span class="mono">@${escapeHtml(user.username)}</span></div>
              <div><strong>云端状态：</strong>${this.isCloudSynced ? '<span style="color:var(--neon-green)">已连接并自动同步</span>' : '<span style="color:var(--neon-gold)">离线缓存（恢复后同步）</span>'}</div>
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
          this.syncStatusText = this.isCloudSynced ? '云端已同步' : '同步失败(离线)';
          this.showGlobalToast(this.isCloudSynced ? '云存档同步成功！' : '无法连接服务器，已保存在本地');
          this.renderLobby();
          this.renderAuthModal();
        });
      this.overlayModalLayer
        .querySelector('[data-action="logout"]')
        ?.addEventListener('click', () => {
          apiClient.logout();
          this.isCloudSynced = false;
          this.syncStatusText = '游客本地存档';
          this.authModalOpen = false;
          this.renderOverlayModals();
          this.renderLobby();
          this.showGlobalToast('已退出账号，切换为本地游客模式');
        });
      return;
    }

    const isReg = this.authMode === 'register';
    this.overlayModalLayer.innerHTML = `
      <div class="modal-backdrop" data-close-overlay="1">
        <div class="modal-card" onclick="event.stopPropagation()">
          <div class="modal-head">
            <div class="modal-title">☁ 云端账号</div>
            <button class="modal-close" data-action="close-auth">✕</button>
          </div>

          <div class="modal-tabs">
            <button class="modal-tab ${!isReg ? 'active' : ''}" data-auth-tab="login">登录账号</button>
            <button class="modal-tab ${isReg ? 'active' : ''}" data-auth-tab="register">注册新账号</button>
          </div>

          <form id="auth-form" style="display:flex;flex-direction:column;gap:9px;">
            <div class="form-field">
              <label for="auth-username">用户名 (3-20位字母/数字/下划线)</label>
              <input id="auth-username" class="form-input" type="text" required minlength="3" maxlength="20" pattern="[a-zA-Z0-9_]{3,20}" placeholder="如 neon_hunter" autocomplete="username" />
            </div>
            ${
              isReg
                ? `
                <div class="form-field">
                  <label for="auth-display">展示昵称 (显示在全服排行榜)</label>
                  <input id="auth-display" class="form-input" type="text" required minlength="1" maxlength="20" placeholder="如 赛博剑圣" />
                </div>
                `
                : ''
            }
            <div class="form-field">
              <label for="auth-password">密码 (至少 6 位)</label>
              <input id="auth-password" class="form-input" type="password" required minlength="6" placeholder="请输入密码" autocomplete="${isReg ? 'new-password' : 'current-password'}" />
            </div>

            ${this.authError ? `<div class="form-error">${escapeHtml(this.authError)}</div>` : ''}

            <div style="font-size:11px;color:var(--text-muted);">
              登录/注册后将自动无损合并当前游客装备与天赋进度至 Cloudflare D1 云端。
            </div>

            <button class="btn-neon" type="submit" ${this.authBusy ? 'disabled' : ''}>
              ${this.authBusy ? '连接云端中...' : isReg ? '注册并同步存档' : '登录并同步存档'}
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
        this.syncStatusText = '云端已同步';
        this.authModalOpen = false;
        this.authBusy = false;
        this.renderOverlayModals();
        this.renderLobby();
        this.engine.audio.playJackpot();
        this.showGlobalToast(`欢迎回来，${res.user.displayName}！云存档已合并同步`);
      } catch (err) {
        this.authBusy = false;
        this.authError =
          err instanceof ApiHttpError
            ? err.message
            : '登录失败，请检查网络或账号密码';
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
      bodyHtml = `<div class="empty-state">正在拉取全服战报...</div>`;
    } else if (!data || data.entries.length === 0) {
      bodyHtml = `<div class="empty-state">暂无上榜记录，快去打一局抢占榜首吧！</div>`;
    } else {
      bodyHtml = data.entries
        .map((e) => {
          const medal =
            e.rank === 1 ? '🥇' : e.rank === 2 ? '🥈' : e.rank === 3 ? '🥉' : `#${e.rank}`;
          const topCls = e.rank <= 3 ? `top-${e.rank}` : '';
          const biomeName =
            BIOMES[e.biome as keyof typeof BIOMES]?.name ?? e.biome;
          const charName =
            CHARACTERS[e.characterId as keyof typeof CHARACTERS]?.name ?? e.characterId;
          return `
            <div class="lb-row ${topCls}">
              <div class="lb-rank">${medal}</div>
              <div class="lb-main">
                <div class="lb-name">${escapeHtml(e.displayName)}</div>
                <div class="lb-meta">
                  T${e.tier} · ${escapeHtml(charName)} · ${escapeHtml(biomeName)} · Lv.${e.levelReached} · ${formatNumber(e.kills)}杀 · ${formatTime(e.durationSec)}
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
          <span>我的最佳：<strong>#${data.myBest.rank}</strong> · ${escapeHtml(data.myBest.displayName)}</span>
          <strong class="mono" style="color:var(--neon-gold);font-size:14px;">${formatNumber(data.myBest.score)}</strong>
        </div>
        `
        : '';

    this.overlayModalLayer.innerHTML = `
      <div class="modal-backdrop" data-close-overlay="1">
        <div class="modal-card" onclick="event.stopPropagation()">
          <div class="modal-head">
            <div class="modal-title">🏆 全服积分排行榜</div>
            <button class="modal-close" data-action="close-lb">✕</button>
          </div>

          <div class="modal-tabs">
            <button class="modal-tab ${isEndless ? 'active' : ''}" data-lb-mode="endless">∞ 无尽冲榜</button>
            <button class="modal-tab ${!isEndless ? 'active' : ''}" data-lb-mode="stage">🎯 随机闯关榜</button>
          </div>

          ${
            data?.offline
              ? `<div class="offline-banner">⚡ 当前为本地离线排行榜（连接云端 Worker 后自动切换全服实时榜）</div>`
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
    this.hudLayer.innerHTML = `
      <div class="battle-hud">
        <div class="hud-xp-wrap">
          <div class="hud-xp-fill" id="hud-xp-fill"></div>
          <div class="hud-xp-label">
            <span class="mono" id="hud-level">LV.1</span>
            <span class="mono" id="hud-xp-text">0 / 10</span>
          </div>
        </div>

        <div class="hud-top-bar">
          <div class="hud-stat-cluster">
            <div class="hud-score-pill">
              <span style="font-size:10px;color:var(--text-secondary);">SCORE</span>
              <span class="hud-score-val mono" id="hud-score">0</span>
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

          <button class="hud-pause-btn" id="hud-pause-btn" aria-label="暂停">⏸</button>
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

        <div class="hud-objective" id="hud-objective" style="display:none;">
          <div class="hud-objective-head">
            <span id="hud-obj-title">动态事件</span>
            <span class="mono" id="hud-obj-timer">30s</span>
          </div>
          <div class="hud-objective-bar">
            <div class="hud-objective-fill" id="hud-obj-fill" style="width:0%;"></div>
          </div>
        </div>

        <div class="hud-boss-bar" id="hud-boss" style="display:none;">
          <div class="hud-boss-head">
            <span id="hud-boss-name">OMEGA NEXUS</span>
            <span class="mono" id="hud-boss-hp">100%</span>
          </div>
          <div class="hud-boss-track">
            <div class="hud-boss-fill" id="hud-boss-fill" style="width:100%;"></div>
          </div>
        </div>

        <div class="boss-warning-banner" id="hud-boss-warn" style="display:none;"></div>

        <div class="hud-combo" id="hud-combo" style="display:none;">
          <div class="hud-combo-num" id="hud-combo-num">0</div>
          <div class="hud-combo-label" id="hud-combo-label">COMBO</div>
        </div>

        <div class="hud-toast-stack" id="hud-toast-stack"></div>

        <div class="hud-overdrive-wrap">
          <button class="overdrive-btn" id="hud-overdrive-btn" style="--od-pct: 0">
            <div class="overdrive-inner">
              <span class="overdrive-icon" id="hud-od-icon">${ch.icon}</span>
              <span class="overdrive-text mono" id="hud-od-text">0%</span>
            </div>
          </button>
          <span class="overdrive-hint">大招 [SPACE]</span>
        </div>
      </div>
    `;

    const q = <T extends HTMLElement>(id: string): T =>
      this.hudLayer.querySelector(`#${id}`) as T;

    this.hudRefs = {
      xpFill: q('hud-xp-fill'),
      levelText: q('hud-level'),
      xpText: q('hud-xp-text'),
      scoreVal: q('hud-score'),
      killsText: q('hud-kills'),
      goldText: q('hud-gold'),
      timerText: q('hud-timer'),
      biomeChip: q('hud-biome'),
      hpFill: q('hud-hp-fill'),
      hpText: q('hud-hp-text'),
      weaponsRow: q('hud-weapons'),
      passivesRow: q('hud-passives'),
      objectiveWrap: q('hud-objective'),
      objectiveTitle: q('hud-obj-title'),
      objectiveTimer: q('hud-obj-timer'),
      objectiveFill: q('hud-obj-fill'),
      bossWrap: q('hud-boss'),
      bossName: q('hud-boss-name'),
      bossHpText: q('hud-boss-hp'),
      bossFill: q('hud-boss-fill'),
      bossWarn: q('hud-boss-warn'),
      comboWrap: q('hud-combo'),
      comboNum: q('hud-combo-num'),
      comboLabel: q('hud-combo-label'),
      overdriveBtn: q<HTMLButtonElement>('hud-overdrive-btn'),
      overdriveIcon: q('hud-od-icon'),
      overdriveText: q('hud-od-text'),
      toastStack: q('hud-toast-stack'),
    };

    const pauseBtn = q<HTMLButtonElement>('hud-pause-btn');
    pauseBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
    pauseBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.engine.togglePause();
    });

    const odBtn = this.hudRefs.overdriveBtn;
    odBtn.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      e.preventDefault();
      this.engine.triggerOverdrive();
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
    }, 2600);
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
    r.xpText.textContent = `${Math.floor(snap.xp)} / ${Math.floor(snap.xpToNext)}`;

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
        ? `${biomeName} · 跃迁 ${snap.biomeShiftCount}`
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

    // Dynamic Objective banner
    if (snap.activeObjective && !snap.activeObjective.completed && !snap.activeObjective.failed) {
      const obj = snap.activeObjective;
      r.objectiveWrap.style.display = 'flex';
      r.objectiveTitle.textContent = `🎯 ${obj.title}`;
      r.objectiveTimer.textContent = `${Math.ceil(obj.timeRemaining)}s`;
      const prog =
        obj.maxHp && obj.hp !== undefined
          ? Math.max(0, Math.min(100, (1 - obj.hp / obj.maxHp) * 100))
          : Math.max(0, Math.min(100, obj.progress * 100));
      r.objectiveFill.style.width = `${prog.toFixed(1)}%`;
    } else {
      r.objectiveWrap.style.display = 'none';
    }

    // Boss HP Bar
    if (snap.boss) {
      const pct = Math.max(0, Math.min(100, (snap.boss.hp / Math.max(1, snap.boss.maxHp)) * 100));
      r.bossWrap.style.display = 'block';
      r.bossName.textContent = `☠ ${snap.boss.name}`;
      r.bossHpText.textContent = `${Math.ceil(pct)}%`;
      r.bossFill.style.width = `${pct.toFixed(1)}%`;
    } else {
      r.bossWrap.style.display = 'none';
    }

    // Dramatic boss/warning banner
    if (snap.bannerText && (snap.bannerText.includes('BOSS') || snap.bannerText.includes('警告') || snap.bannerText.includes('OMEGA'))) {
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
      r.comboLabel.textContent = isFever ? 'FEVER 狂热!' : 'COMBO';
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

    // Overdrive button
    const odPct = Math.max(0, Math.min(100, snap.overdriveCharge * 100));
    r.overdriveBtn.style.setProperty('--od-pct', odPct.toFixed(1));
    const isReady = !snap.overdriveActive && snap.overdriveCharge >= 0.999;
    r.overdriveBtn.classList.toggle('ready', isReady);
    r.overdriveBtn.classList.toggle('active', snap.overdriveActive);
    if (snap.overdriveActive) {
      r.overdriveText.textContent = `${snap.overdriveRemainingSec.toFixed(1)}s`;
    } else if (isReady) {
      r.overdriveText.textContent = '暴走!';
    } else {
      r.overdriveText.textContent = `${Math.floor(odPct)}%`;
    }
  }

  // =========================================================================
  // LEVEL-UP 3-CHOICE MODAL
  // =========================================================================

  private showLevelUpModal(choices: UpgradeChoice[]): void {
    this.pendingChoices = choices;
    const cardsHtml = choices
      .map((c, idx) => {
        const synMeta = c.synergyTag ? SYNERGY_META[c.synergyTag] : null;
        const badges: string[] = [];
        if (c.isEvolution) {
          badges.push(`<span class="badge-evo">⚡ 超武进化</span>`);
        } else if (c.isLimitBreak) {
          badges.push(`<span class="badge-limit">✦ 突破强化</span>`);
        } else if (c.isNew) {
          badges.push(`<span class="badge-new">NEW</span>`);
        } else if (c.nextLevel > 0) {
          badges.push(`<span class="badge-lv mono">LV.${c.currentLevel}→${c.nextLevel}</span>`);
        }

        if (synMeta) {
          badges.push(
            `<span class="tag-pill tag-${c.synergyTag}">${synMeta.icon} ${escapeHtml(synMeta.name)}</span>`,
          );
        }

        if (c.evolutionHint && !c.isEvolution) {
          badges.push(`<span class="badge-evo">⚡ 可合成超武</span>`);
        }

        const rar = RARITIES[c.rarity];
        return `
          <button
            class="upgrade-card rarity-${c.rarity} rarity-border"
            data-choice-id="${escapeHtml(c.id)}"
          >
            <span class="upgrade-key">${idx + 1}</span>
            <div class="upgrade-icon-box">${c.icon}</div>
            <div class="upgrade-info">
              <div class="upgrade-top-line">
                <span class="upgrade-name">${escapeHtml(c.title)}</span>
                <span class="rarity-badge rarity-${c.rarity}">${escapeHtml(rar.name)}</span>
              </div>
              <div class="upgrade-top-line">${badges.join('')}</div>
              <div class="upgrade-desc">${escapeHtml(c.description)}</div>
              ${
                c.evolutionHint && !c.isEvolution
                  ? `<div style="font-size:10.5px;color:var(--neon-gold);">进化路线：${escapeHtml(c.evolutionHint)}</div>`
                  : ''
              }
              ${
                c.bonusAffix
                  ? `<div class="upgrade-bonus">✦ 品质附魔：${escapeHtml(c.bonusAffix.label)}</div>`
                  : ''
              }
            </div>
          </button>
        `;
      })
      .join('');

    this.modalLayer.innerHTML = `
      <div class="modal-backdrop">
        <div class="modal-card">
          <div class="modal-head">
            <div class="modal-title" style="color:var(--neon-cyan);">⬆ 等级提升 · 选择强化</div>
            <span style="font-size:11px;color:var(--text-muted);">快捷键 1 / 2 / 3</span>
          </div>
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
    this.pendingChoices = [];
    this.engine.applyUpgradeChoice(choiceId);
  }

  // =========================================================================
  // SUPPLY CHEST 1/3/5-SLOT NEON ROULETTE MODAL
  // =========================================================================

  private clearRouletteTimer(): void {
    if (this.rouletteTimer) {
      clearTimeout(this.rouletteTimer);
      this.rouletteTimer = null;
    }
  }

  private showChestModal(reward: ChestReward): void {
    this.clearRouletteTimer();
    this.activeChestReward = reward;
    this.rouletteFinished = false;

    const totalCells = 12;
    const fillerIcons = ['⚔', '⚡', '🚀', '🪙', '🛡', '💠', '🔥', '❄', '🛸', '🟣', '⚙', '🧲'];
    const fillerNames = ['脉冲刃', '天雷', '飞弹', '金币', '护甲', '核心', '霰弹', '冰锥', '蜂群', '重力', '锯盘', '磁力'];

    // Assign winning cell indices evenly around the 12-cell grid
    const winnerIndices: number[] = [];
    const step = Math.floor(totalCells / Math.max(1, reward.items.length));
    for (let i = 0; i < reward.items.length; i++) {
      winnerIndices.push((i * Math.max(2, step) + 1) % totalCells);
    }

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
      <div class="modal-backdrop">
        <div class="modal-card chest-modal-card">
          <div class="modal-head">
            <div class="modal-title" style="color:var(--neon-gold);">🎁 补给空投 · ${reward.slotCount}连抽转盘</div>
            <span class="rarity-badge rarity-legendary">🪙 +${formatNumber(reward.totalGold)}</span>
          </div>

          <div class="roulette-grid" id="roulette-grid">${cellsHtml}</div>

          <div class="modal-scroll">
            <div class="chest-reward-list" id="chest-reward-list"></div>
          </div>

          <div class="action-row">
            <button class="btn-ghost" id="chest-skip-btn">⏭ 跳过动画</button>
            <button class="btn-neon btn-gold" id="chest-claim-btn" disabled>收下全部</button>
          </div>
        </div>
      </div>
    `;

    const skipBtn = this.modalLayer.querySelector<HTMLButtonElement>('#chest-skip-btn');
    const claimBtn = this.modalLayer.querySelector<HTMLButtonElement>('#chest-claim-btn');

    skipBtn?.addEventListener('click', () => this.finishChestRouletteNow());
    claimBtn?.addEventListener('click', () => this.closeChestModal());

    // Start animated neon light chase
    const cells = Array.from(
      this.modalLayer.querySelectorAll<HTMLElement>('.roulette-cell'),
    );
    let currentCell = 0;
    let totalSteps = 18 + winnerIndices[winnerIndices.length - 1];
    let stepCount = 0;
    const revealedWinners = new Set<number>();

    const tick = () => {
      if (this.rouletteFinished) return;
      cells.forEach((c, i) => {
        if (!revealedWinners.has(i)) c.classList.remove('lit');
      });

      const cellIdx = currentCell % totalCells;
      cells[cellIdx]?.classList.add('lit');
      const progress = stepCount / Math.max(1, totalSteps);
      this.engine.audio.playRouletteTick(0.85 + progress * 0.7);

      // Reveal winners progressively near the end of the chase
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
            } else {
              this.engine.audio.playPickupSpecial();
            }
          }
        }
      }

      stepCount += 1;
      currentCell += 1;

      if (stepCount > totalSteps) {
        this.finishChestRouletteNow();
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
      <span style="font-size:22px;">${item.icon}</span>
      <div style="flex:1;min-width:0;">
        <div style="font-weight:900;font-size:13.5px;" class="rarity-text">
          ${isEvo ? '⚡ 超武觉醒 · ' : ''}${escapeHtml(item.title)}
        </div>
        <div style="font-size:11px;color:var(--text-secondary);">${escapeHtml(item.subtitle)}</div>
      </div>
      <span class="rarity-badge rarity-${item.rarity}">${escapeHtml(RARITIES[item.rarity].name)}</span>
    `;
    list.appendChild(row);
  }

  private finishChestRouletteNow(): void {
    if (this.rouletteFinished || !this.activeChestReward) return;
    this.clearRouletteTimer();
    this.rouletteFinished = true;

    const reward = this.activeChestReward;
    const list = this.modalLayer.querySelector('#chest-reward-list');
    if (list) {
      list.innerHTML = '';
      for (const item of reward.items) {
        this.appendChestRewardRow(item);
      }
    }

    const cells = this.modalLayer.querySelectorAll<HTMLElement>('.roulette-cell');
    const step = Math.floor(12 / Math.max(1, reward.items.length));
    cells.forEach((c) => c.classList.remove('lit'));
    for (let i = 0; i < reward.items.length; i++) {
      const idx = (i * Math.max(2, step) + 1) % 12;
      cells[idx]?.classList.add('winner');
    }

    const hasEvo = reward.items.some((i) => i.kind === 'evolution');
    if (hasEvo) {
      this.engine.audio.playEvo();
    } else {
      this.engine.audio.playJackpot();
    }

    const skipBtn = this.modalLayer.querySelector<HTMLButtonElement>('#chest-skip-btn');
    const claimBtn = this.modalLayer.querySelector<HTMLButtonElement>('#chest-claim-btn');
    if (skipBtn) skipBtn.disabled = true;
    if (claimBtn) claimBtn.disabled = false;
  }

  private closeChestModal(): void {
    this.clearRouletteTimer();
    this.activeChestReward = null;
    this.rouletteFinished = false;
    this.engine.closeChest();
  }

  // =========================================================================
  // PAUSE MODAL
  // =========================================================================

  private showPauseModal(): void {
    const snap = this.engine.getHudSnapshot();
    const gearStats = computeGearStats(this.save.equipped);
    const weaponsText = snap.weapons
      .map((w) => `${w.icon}${w.name}${w.evolved ? '(★超武)' : ` Lv.${w.level}`}`)
      .join(' · ');
    const aspectsText =
      gearStats.legendaryAspects.length > 0
        ? gearStats.legendaryAspects
            .map((a) => `${LEGENDARY_ASPECTS[a].icon}${LEGENDARY_ASPECTS[a].name}`)
            .join(' · ')
        : '无';

    this.modalLayer.innerHTML = `
      <div class="modal-backdrop">
        <div class="modal-card">
          <div class="modal-head">
            <div class="modal-title">⏸ 战斗暂停</div>
            <span class="mono" style="font-size:12px;color:var(--neon-cyan);">${formatTime(snap.elapsedSec)}</span>
          </div>

          <div class="glass-panel" style="padding:10px;display:flex;flex-direction:column;gap:6px;font-size:12px;">
            <div><strong>当前武装：</strong>${escapeHtml(weaponsText || '无')}</div>
            <div><strong>传奇特效：</strong><span style="color:var(--neon-gold);">${escapeHtml(aspectsText)}</span></div>
            <div><strong>关卡种子：</strong><span class="mono">${escapeHtml(snap.stageSeed)}</span></div>
          </div>

          <button class="btn-neon" data-action="resume-run">▶ 继续收割</button>
          <div class="action-row">
            <button class="btn-ghost" data-action="pause-mute">${this.engine.isMuted() ? '🔇 音效：关' : '🔊 音效：开'}</button>
            <button class="btn-danger" data-action="abandon-run">🏳 结算撤离</button>
          </div>
        </div>
      </div>
    `;

    this.modalLayer
      .querySelector('[data-action="resume-run"]')
      ?.addEventListener('click', () => this.engine.resume());

    this.modalLayer
      .querySelector('[data-action="pause-mute"]')
      ?.addEventListener('click', () => {
        const muted = this.engine.toggleMute();
        this.save.muted = muted;
        this.persistSave(false);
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

    // Persist rewards & gear drops into SaveData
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

    // Submit score asynchronously and update Rank badge once returned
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
              <span class="mono">${formatNumber(w.damageDealt)} (${pct}%)</span>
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
        ? `<div class="empty-state" style="padding:8px;">本局未掉落装备</div>`
        : summary.droppedGear
            .map((item) => {
              const slotDef = GEAR_SLOTS[item.slot];
              const rar = RARITIES[item.rarity];
              return `
                <button
                  class="loot-card rarity-${item.rarity} rarity-border"
                  data-result-gear="${escapeHtml(item.uid)}"
                >
                  <span class="loot-card-icon">${slotDef.icon}</span>
                  <div class="loot-card-info">
                    <div class="loot-card-name rarity-text">${escapeHtml(item.name)}</div>
                    <div class="loot-card-sub">${escapeHtml(rar.name)} · ${item.affixes.length}词条${item.legendaryAspect ? ' · ★传奇' : ''}</div>
                  </div>
                </button>
              `;
            })
            .join('');

    const rankBadgeHtml = scoreRes
      ? `
        <div style="display:flex;align-items:center;justify-content:center;gap:6px;margin-top:4px;flex-wrap:wrap;">
          <span class="rarity-badge rarity-rare">${scoreRes.offline ? '本地榜' : '全服榜'} #${scoreRes.rank}</span>
          ${scoreRes.isPersonalBest ? `<span class="rarity-badge rarity-legendary">🏆 新纪录!</span>` : ''}
        </div>
      `
      : `<div style="font-size:11px;color:var(--text-muted);margin-top:4px;">正在上传战绩排名...</div>`;

    this.modalLayer.innerHTML = `
      <div class="modal-backdrop">
        <div class="modal-card">
          <div class="result-banner">
            <div class="result-title ${summary.victory ? 'victory' : 'gameover'}">
              ${summary.victory ? '🏆 突围成功 · 胜利结算' : '💀 信号中断 · 战斗结算'}
            </div>
            <div class="result-score-big">${formatNumber(summary.score)}</div>
            <div style="font-size:11px;color:var(--text-secondary);">
              ${summary.mode === 'endless' ? '无尽模式' : `随机闯关 T${summary.tier}`} · 种子 ${escapeHtml(summary.stageSeed)} · 倍率 ×${summary.scoreBreakdown.multiplier.toFixed(2)}
            </div>
            ${rankBadgeHtml}
          </div>

          <div class="modal-scroll">
            <div class="result-grid">
              <div class="result-stat"><small>击杀数</small><strong>${formatNumber(summary.kills)}</strong></div>
              <div class="result-stat"><small>存活时长</small><strong>${formatTime(summary.durationSec)}</strong></div>
              <div class="result-stat"><small>最高连杀</small><strong>${formatNumber(summary.maxCombo)}</strong></div>
              <div class="result-stat"><small>达到等级</small><strong>LV.${summary.levelReached}</strong></div>
              <div class="result-stat"><small>获得金币</small><strong style="color:var(--neon-gold);">+${formatNumber(summary.goldEarned)}</strong></div>
              <div class="result-stat"><small>获得晶核</small><strong style="color:var(--neon-cyan);">+${formatNumber(summary.coresEarned)}</strong></div>
            </div>

            <div class="section-label"><span>武器伤害占比</span></div>
            <div class="dmg-bar-list">${dmgBarsHtml}</div>

            <div class="section-label">
              <span>战利品爆装 (${summary.droppedGear.length}件 · 点击查看/穿戴)</span>
            </div>
            <div class="loot-grid">${lootHtml}</div>
          </div>

          <div class="action-row">
            <button class="btn-neon" data-action="play-again">⚡ 再来一局</button>
            <button class="btn-ghost" data-action="back-lobby">🏠 返回大厅</button>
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
