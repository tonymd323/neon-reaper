export type GameMode = 'stage' | 'endless';

export const USERNAME_REGEX = /^[a-zA-Z0-9_]{3,20}$/;
export const MAX_SAVE_BYTES = 256 * 1024; // 256 KB
export const RUN_DURATION_TOLERANCE_SEC = 20;
export const MAX_STAGE_DURATION_SEC = 900; // 15 min cap for 5-min stage mode
export const MAX_ENDLESS_DURATION_SEC = 86_400; // 24 hours

export type ValidationResult<T> =
  | { ok: true; data: T }
  | { ok: false; status: 400 | 403 | 409 | 413; error: string };

export interface RegisterInput {
  username: string;
  password: string;
  displayName: string;
}

export interface LoginInput {
  username: string;
  password: string;
}

export interface SaveInput {
  save: Record<string, unknown>;
  saveJson: string;
}

export interface RunStartInput {
  mode: GameMode;
  stageSeed: string;
  tier: number;
}

export interface ScoreInput {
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

export interface RunRecord {
  id: string;
  user_id: string;
  mode: GameMode;
  stage_seed: string;
  tier: number;
  started_at: number;
  submitted_at: number | null;
}

const utf8Encoder = new TextEncoder();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonNegativeFiniteInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Number.isInteger(value) && value >= 0;
}

function isNonNegativeFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function parseMode(value: unknown): GameMode | null {
  if (value === 'stage' || value === 'endless') return value;
  return null;
}

function parseStringArray(
  value: unknown,
  fieldName: string,
  maxItems: number,
  maxItemLen: number
): ValidationResult<string[]> {
  if (!Array.isArray(value)) {
    return { ok: false, status: 400, error: `${fieldName} must be an array of strings` };
  }
  if (value.length > maxItems) {
    return { ok: false, status: 400, error: `${fieldName} exceeds maximum length (${maxItems})` };
  }
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') {
      return { ok: false, status: 400, error: `${fieldName} items must be strings` };
    }
    const trimmed = item.trim();
    if (trimmed.length === 0 || trimmed.length > maxItemLen) {
      return {
        ok: false,
        status: 400,
        error: `${fieldName} item length must be 1-${maxItemLen} characters`,
      };
    }
    out.push(trimmed);
  }
  return { ok: true, data: out };
}

export function validateRegisterInput(body: unknown): ValidationResult<RegisterInput> {
  if (!isRecord(body)) {
    return { ok: false, status: 400, error: 'Invalid JSON request body' };
  }

  const { username, password, displayName } = body;

  if (typeof username !== 'string' || !USERNAME_REGEX.test(username)) {
    return {
      ok: false,
      status: 400,
      error: '用户名需为 3-20 位字母、数字或下划线',
    };
  }

  if (typeof password !== 'string' || password.length < 6 || password.length > 128) {
    return {
      ok: false,
      status: 400,
      error: '密码长度需在 6-128 个字符之间',
    };
  }

  if (typeof displayName !== 'string') {
    return {
      ok: false,
      status: 400,
      error: '昵称不能为空',
    };
  }

  const trimmedDisplayName = displayName.trim();
  if (trimmedDisplayName.length < 1 || trimmedDisplayName.length > 20) {
    return {
      ok: false,
      status: 400,
      error: '昵称长度需为 1-20 个字符',
    };
  }

  return {
    ok: true,
    data: {
      username,
      password,
      displayName: trimmedDisplayName,
    },
  };
}

export function validateLoginInput(body: unknown): ValidationResult<LoginInput> {
  if (!isRecord(body)) {
    return { ok: false, status: 400, error: 'Invalid JSON request body' };
  }

  const { username, password } = body;
  if (typeof username !== 'string' || username.trim().length === 0 || username.length > 40) {
    return { ok: false, status: 400, error: '请输入有效用户名' };
  }
  if (typeof password !== 'string' || password.length === 0 || password.length > 128) {
    return { ok: false, status: 400, error: '请输入密码' };
  }

  return {
    ok: true,
    data: {
      username: username.trim(),
      password,
    },
  };
}

export function validateSavePayload(body: unknown): ValidationResult<SaveInput> {
  if (!isRecord(body) || !isRecord(body.save)) {
    return { ok: false, status: 400, error: 'save 必须为 JSON 对象' };
  }

  let saveJson: string;
  try {
    saveJson = JSON.stringify(body.save);
  } catch {
    return { ok: false, status: 400, error: '存档数据无法序列化' };
  }

  const byteSize = utf8Encoder.encode(saveJson).byteLength;
  if (byteSize > MAX_SAVE_BYTES) {
    return {
      ok: false,
      status: 413,
      error: `存档大小超出限制（最大 ${Math.floor(MAX_SAVE_BYTES / 1024)}KB）`,
    };
  }

  return {
    ok: true,
    data: {
      save: body.save,
      saveJson,
    },
  };
}

export function validateRunStartInput(body: unknown): ValidationResult<RunStartInput> {
  if (!isRecord(body)) {
    return { ok: false, status: 400, error: 'Invalid JSON request body' };
  }

  const mode = parseMode(body.mode);
  if (!mode) {
    return { ok: false, status: 400, error: "mode 必须为 'stage' 或 'endless'" };
  }

  if (typeof body.stageSeed !== 'string') {
    return { ok: false, status: 400, error: 'stageSeed 必须为字符串' };
  }
  const stageSeed = body.stageSeed.trim();
  if (stageSeed.length === 0 || stageSeed.length > 64) {
    return { ok: false, status: 400, error: 'stageSeed 长度需为 1-64 个字符' };
  }

  if (
    typeof body.tier !== 'number' ||
    !Number.isFinite(body.tier) ||
    !Number.isInteger(body.tier) ||
    body.tier < 1 ||
    body.tier > 10
  ) {
    return { ok: false, status: 400, error: 'tier 必须为 1-10 的整数' };
  }

  return {
    ok: true,
    data: {
      mode,
      stageSeed,
      tier: body.tier,
    },
  };
}

export function validateScoreInput(body: unknown): ValidationResult<ScoreInput> {
  if (!isRecord(body)) {
    return { ok: false, status: 400, error: 'Invalid JSON request body' };
  }

  let runId: string | undefined;
  if (body.runId !== undefined && body.runId !== null) {
    if (typeof body.runId !== 'string' || body.runId.trim().length === 0 || body.runId.length > 100) {
      return { ok: false, status: 400, error: 'runId 格式无效' };
    }
    runId = body.runId.trim();
  }

  const mode = parseMode(body.mode);
  if (!mode) {
    return { ok: false, status: 400, error: "mode 必须为 'stage' 或 'endless'" };
  }

  if (!isNonNegativeFiniteInt(body.score)) {
    return { ok: false, status: 400, error: 'score 必须为非负整数' };
  }
  if (!isNonNegativeFiniteInt(body.kills)) {
    return { ok: false, status: 400, error: 'kills 必须为非负整数' };
  }
  if (!isNonNegativeFiniteNumber(body.durationSec)) {
    return { ok: false, status: 400, error: 'durationSec 必须为非负数字' };
  }
  const durationSec = Math.round(body.durationSec);
  const maxDuration = mode === 'stage' ? MAX_STAGE_DURATION_SEC : MAX_ENDLESS_DURATION_SEC;
  if (durationSec > maxDuration) {
    return { ok: false, status: 400, error: 'durationSec 超出合理上限' };
  }

  if (!isNonNegativeFiniteInt(body.maxCombo)) {
    return { ok: false, status: 400, error: 'maxCombo 必须为非负整数' };
  }

  if (
    typeof body.levelReached !== 'number' ||
    !Number.isFinite(body.levelReached) ||
    !Number.isInteger(body.levelReached) ||
    body.levelReached < 1 ||
    body.levelReached > 999
  ) {
    return { ok: false, status: 400, error: 'levelReached 必须为 1-999 的整数' };
  }

  if (typeof body.characterId !== 'string' || body.characterId.trim().length === 0 || body.characterId.length > 40) {
    return { ok: false, status: 400, error: 'characterId 无效' };
  }

  if (typeof body.biome !== 'string' || body.biome.trim().length === 0 || body.biome.length > 40) {
    return { ok: false, status: 400, error: 'biome 无效' };
  }

  if (typeof body.stageSeed !== 'string' || body.stageSeed.trim().length === 0 || body.stageSeed.length > 64) {
    return { ok: false, status: 400, error: 'stageSeed 无效' };
  }

  if (
    typeof body.tier !== 'number' ||
    !Number.isFinite(body.tier) ||
    !Number.isInteger(body.tier) ||
    body.tier < 1 ||
    body.tier > 10
  ) {
    return { ok: false, status: 400, error: 'tier 必须为 1-10 的整数' };
  }

  const mutatorsRes = parseStringArray(body.mutators ?? [], 'mutators', 16, 40);
  if (!mutatorsRes.ok) return mutatorsRes;

  const weaponsRes = parseStringArray(body.weapons ?? [], 'weapons', 20, 40);
  if (!weaponsRes.ok) return weaponsRes;

  return {
    ok: true,
    data: {
      runId,
      mode,
      score: body.score,
      kills: body.kills,
      durationSec,
      maxCombo: body.maxCombo,
      levelReached: body.levelReached,
      characterId: body.characterId.trim(),
      biome: body.biome.trim(),
      stageSeed: body.stageSeed.trim(),
      tier: body.tier,
      mutators: mutatorsRes.data,
      weapons: weaponsRes.data,
    },
  };
}

export function validateScoreAntiCheat(
  input: ScoreInput,
  userId: string,
  runRecord: RunRecord | null,
  nowMs: number
): ValidationResult<true> {
  if (input.runId) {
    if (!runRecord) {
      return { ok: false, status: 400, error: '无效的 runId' };
    }
    if (runRecord.user_id !== userId) {
      return { ok: false, status: 403, error: '无权提交他人对局成绩' };
    }
    if (runRecord.submitted_at !== null) {
      return { ok: false, status: 409, error: '该对局成绩已提交，禁止重复提交' };
    }
    if (runRecord.mode !== input.mode) {
      return { ok: false, status: 400, error: '提交模式与开局记录不匹配' };
    }

    const wallElapsedSec = Math.max(0, (nowMs - runRecord.started_at) / 1000);
    if (input.durationSec > wallElapsedSec + RUN_DURATION_TOLERANCE_SEC) {
      return {
        ok: false,
        status: 400,
        error: '对局耗时异常，超出服务端实际经过时间',
      };
    }
  }

  // Reject impossible zero-duration high score
  if (input.durationSec === 0 && input.kills === 0 && input.score > 0) {
    return { ok: false, status: 400, error: '异常成绩：零耗时零击杀不能产生高分' };
  }

  // Plausible kills-per-second ceiling (generous burst buffer for EMP/horde swarms)
  const effectiveSec = Math.max(input.durationSec, 1);
  const maxPlausibleKills = Math.ceil(effectiveSec * 35 + 250);
  if (input.kills > maxPlausibleKills) {
    return { ok: false, status: 400, error: '击杀速率超出合理上限，成绩被拦截' };
  }

  // Combo cannot wildly exceed total kills
  if (input.maxCombo > input.kills + 200) {
    return { ok: false, status: 400, error: '连杀数超出合理上限，成绩被拦截' };
  }

  // Plausible score ceiling scaling with time, kills, and tier
  const tierFactor = 1 + (input.tier - 1) * 0.25;
  const maxPlausibleScore = Math.ceil(
    (effectiveSec * 45_000 + input.kills * 12_000 + 25_000) * tierFactor
  );
  if (input.score > maxPlausibleScore) {
    return { ok: false, status: 400, error: '积分超出合理上限，成绩被拦截' };
  }

  // Plausible level ceiling
  const maxPlausibleLevel = Math.ceil(effectiveSec * 1.5 + 30);
  if (input.levelReached > maxPlausibleLevel) {
    return { ok: false, status: 400, error: '角色等级超出合理上限，成绩被拦截' };
  }

  return { ok: true, data: true };
}
