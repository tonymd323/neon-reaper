import {
  addLocalLeaderboardEntry,
  loadLocalLeaderboard,
  mergeSaves,
  sanitizeSaveData,
} from '../game/core/Storage';
import type {
  GameMode,
  LeaderboardEntry,
  SaveData,
  UserProfile,
} from '../game/types';

export { mergeSaves };

const TOKEN_STORAGE_KEY = 'neon_reaper_jwt_v1';
const USER_STORAGE_KEY = 'neon_reaper_user_v1';
const REQUEST_TIMEOUT_MS = 6500;

export interface HealthResponse {
  ok: boolean;
  db: string;
  time: number;
}

export interface AuthResponse {
  token: string;
  user: UserProfile;
  save: SaveData | null;
}

export interface MeResponse {
  user: UserProfile;
  save: SaveData | null;
}

export interface SaveSyncResponse {
  ok: boolean;
  updatedAt: number;
  offline?: boolean;
}

export interface RunStartPayload {
  mode: GameMode;
  stageSeed: string;
  tier: number;
}

export interface RunStartResponse {
  runId: string;
  startedAt: number;
  offline?: boolean;
}

export interface ScoreSubmitPayload {
  runId?: string;
  mode: GameMode;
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
}

export interface ScoreSubmitResponse {
  ok: boolean;
  rank: number;
  isPersonalBest: boolean;
  entryId: string;
  offline?: boolean;
}

export interface LeaderboardResponse {
  mode: GameMode;
  entries: LeaderboardEntry[];
  myBest: (LeaderboardEntry & { rank: number }) | null;
  offline?: boolean;
}

export class ApiHttpError extends Error {
  status: number;
  isNetworkError: boolean;

  constructor(message: string, status: number, isNetworkError = false) {
    super(message);
    this.name = 'ApiHttpError';
    this.status = status;
    this.isNetworkError = isNetworkError;
  }
}

function safeStorageGet(key: string): string | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeStorageSet(key: string, value: string): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

function safeStorageRemove(key: string): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.removeItem(key);
  } catch {
    // Ignore
  }
}

function getApiBase(): string {
  try {
    const raw =
      (import.meta as unknown as { env?: Record<string, string | undefined> }).env
        ?.VITE_API_BASE_URL ?? '';
    return raw.trim().replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export class ApiClient {
  private baseUrl: string;
  private token: string | null;
  private user: UserProfile | null;
  private online = false;

  constructor(baseUrl?: string) {
    this.baseUrl = (baseUrl ?? getApiBase()).replace(/\/+$/, '');
    this.token = safeStorageGet(TOKEN_STORAGE_KEY);
    const cachedUser = safeStorageGet(USER_STORAGE_KEY);
    if (cachedUser) {
      try {
        this.user = JSON.parse(cachedUser) as UserProfile;
      } catch {
        this.user = null;
      }
    } else {
      this.user = null;
    }
  }

  get isOnline(): boolean {
    return this.online;
  }

  get isAuthenticated(): boolean {
    return Boolean(this.token && this.user);
  }

  get currentUser(): UserProfile | null {
    return this.user;
  }

  get authToken(): string | null {
    return this.token;
  }

  private setSession(token: string, user: UserProfile): void {
    this.token = token;
    this.user = user;
    safeStorageSet(TOKEN_STORAGE_KEY, token);
    safeStorageSet(USER_STORAGE_KEY, JSON.stringify(user));
  }

  logout(): void {
    this.token = null;
    this.user = null;
    safeStorageRemove(TOKEN_STORAGE_KEY);
    safeStorageRemove(USER_STORAGE_KEY);
  }

  private async request<T>(
    path: string,
    init: RequestInit = {},
    withAuth = true,
  ): Promise<T> {
    const url = `${this.baseUrl}${path}`;
    const headers = new Headers(init.headers);
    if (init.body && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    if (withAuth && this.token) {
      headers.set('Authorization', `Bearer ${this.token}`);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const response = await fetch(url, {
        ...init,
        headers,
        signal: controller.signal,
      });

      const contentType = response.headers.get('content-type') ?? '';
      if (!contentType.includes('application/json')) {
        this.online = false;
        throw new ApiHttpError('云端服务未就绪，已切换本地模式', response.status, true);
      }

      const data = (await response.json()) as Record<string, unknown>;
      if (!response.ok) {
        this.online = response.status < 500;
        const message =
          typeof data.error === 'string'
            ? data.error
            : typeof data.message === 'string'
              ? data.message
              : `请求失败 (${response.status})`;
        throw new ApiHttpError(message, response.status, response.status >= 500);
      }

      this.online = true;
      return data as T;
    } catch (err) {
      if (err instanceof ApiHttpError) {
        throw err;
      }
      this.online = false;
      throw new ApiHttpError('无法连接云端服务器，已进入本地离线模式', 0, true);
    } finally {
      clearTimeout(timer);
    }
  }

  async checkHealth(): Promise<HealthResponse | null> {
    try {
      return await this.request<HealthResponse>('/api/health', { method: 'GET' }, false);
    } catch {
      this.online = false;
      return null;
    }
  }

  async register(
    username: string,
    password: string,
    displayName: string,
  ): Promise<AuthResponse> {
    const res = await this.request<AuthResponse>(
      '/api/auth/register',
      {
        method: 'POST',
        body: JSON.stringify({
          username: username.trim(),
          password,
          displayName: displayName.trim(),
        }),
      },
      false,
    );
    this.setSession(res.token, res.user);
    return {
      ...res,
      save: res.save ? sanitizeSaveData(res.save) : null,
    };
  }

  async login(username: string, password: string): Promise<AuthResponse> {
    const res = await this.request<AuthResponse>(
      '/api/auth/login',
      {
        method: 'POST',
        body: JSON.stringify({
          username: username.trim(),
          password,
        }),
      },
      false,
    );
    this.setSession(res.token, res.user);
    return {
      ...res,
      save: res.save ? sanitizeSaveData(res.save) : null,
    };
  }

  async fetchMe(): Promise<MeResponse | null> {
    if (!this.token) return null;
    try {
      const res = await this.request<MeResponse>('/api/auth/me', { method: 'GET' }, true);
      this.user = res.user;
      safeStorageSet(USER_STORAGE_KEY, JSON.stringify(res.user));
      return {
        user: res.user,
        save: res.save ? sanitizeSaveData(res.save) : null,
      };
    } catch (err) {
      if (err instanceof ApiHttpError && (err.status === 401 || err.status === 403)) {
        this.logout();
      }
      return null;
    }
  }

  async syncSave(save: SaveData): Promise<SaveSyncResponse> {
    if (!this.token) {
      return { ok: true, updatedAt: save.updatedAt, offline: true };
    }
    try {
      return await this.request<SaveSyncResponse>(
        '/api/save',
        {
          method: 'PUT',
          body: JSON.stringify({ save }),
        },
        true,
      );
    } catch {
      return { ok: false, updatedAt: save.updatedAt, offline: true };
    }
  }

  async startRun(payload: RunStartPayload): Promise<RunStartResponse> {
    if (!this.token) {
      return {
        runId: `local-${Date.now().toString(36)}`,
        startedAt: Date.now(),
        offline: true,
      };
    }
    try {
      return await this.request<RunStartResponse>(
        '/api/runs/start',
        {
          method: 'POST',
          body: JSON.stringify(payload),
        },
        true,
      );
    } catch {
      return {
        runId: `local-${Date.now().toString(36)}`,
        startedAt: Date.now(),
        offline: true,
      };
    }
  }

  private recordOfflineScore(payload: ScoreSubmitPayload): ScoreSubmitResponse {
    const createdAt = Date.now();
    const res = addLocalLeaderboardEntry(payload.mode, {
      userId: this.user?.id ?? 'guest',
      displayName: this.user?.displayName ?? '本地收割者',
      score: Math.round(payload.score),
      kills: Math.round(payload.kills),
      durationSec: Math.round(payload.durationSec),
      maxCombo: Math.round(payload.maxCombo),
      levelReached: Math.round(payload.levelReached),
      characterId: payload.characterId,
      biome: payload.biome,
      stageSeed: payload.stageSeed,
      tier: payload.tier,
      mutators: payload.mutators,
      weapons: payload.weapons,
      createdAt,
    });

    return {
      ok: true,
      rank: res.rank,
      isPersonalBest: res.isPersonalBest,
      entryId: `local-${createdAt.toString(36)}`,
      offline: true,
    };
  }

  async submitScore(payload: ScoreSubmitPayload): Promise<ScoreSubmitResponse> {
    const localResult = this.recordOfflineScore(payload);
    if (!this.token) {
      return localResult;
    }

    const bodyPayload: ScoreSubmitPayload = { ...payload };
    if (bodyPayload.runId && bodyPayload.runId.startsWith('local-')) {
      delete bodyPayload.runId;
    }

    try {
      const remote = await this.request<ScoreSubmitResponse>(
        '/api/scores',
        {
          method: 'POST',
          body: JSON.stringify(bodyPayload),
        },
        true,
      );
      return { ...remote, offline: false };
    } catch {
      return localResult;
    }
  }

  async getLeaderboard(mode: GameMode, limit = 50): Promise<LeaderboardResponse> {
    try {
      const remote = await this.request<LeaderboardResponse>(
        `/api/leaderboard?mode=${encodeURIComponent(mode)}&limit=${encodeURIComponent(String(limit))}`,
        { method: 'GET' },
        true,
      );
      return { ...remote, offline: false };
    } catch {
      const entries = loadLocalLeaderboard(mode).slice(0, limit);
      const myBest = entries.length > 0 ? { ...entries[0], rank: 1 } : null;
      return {
        mode,
        entries,
        myBest,
        offline: true,
      };
    }
  }
}

export const apiClient = new ApiClient();
