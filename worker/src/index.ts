import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';
import { hashPassword, signJwt, verifyJwt, verifyPassword } from './crypto';
import {
  type GameMode,
  type RunRecord,
  validateLoginInput,
  validateRegisterInput,
  validateRunStartInput,
  validateSavePayload,
  validateScoreAntiCheat,
  validateScoreInput,
} from './validation';

export interface Env {
  DB: D1Database;
  JWT_SECRET: string;
  CORS_ORIGIN?: string;
}

export interface PublicUser {
  id: string;
  username: string;
  displayName: string;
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

interface UserRow {
  id: string;
  username: string;
  display_name: string;
  password_hash: string;
  password_salt: string;
  created_at: number;
}

interface SaveRow {
  save_json: string;
  updated_at: number;
}

interface RankedLeaderboardRow {
  rank: number;
  user_id: string;
  display_name: string;
  score: number;
  kills: number;
  duration_sec: number;
  max_combo: number;
  level_reached: number;
  character_id: string;
  biome: string;
  stage_seed: string;
  tier: number;
  mutators_json: string;
  weapons_json: string;
  created_at: number;
}

type AppContext = Context<{ Bindings: Env }>;

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

async function readJsonBody(c: AppContext): Promise<{ ok: true; data: unknown } | { ok: false }> {
  try {
    const data = await c.req.json();
    return { ok: true, data };
  } catch {
    return { ok: false };
  }
}

function getJwtSecret(env: Env): string {
  const secret = env.JWT_SECRET?.trim();
  if (!secret) {
    throw new Error('JWT_SECRET environment variable is not configured');
  }
  return secret;
}

function extractBearerToken(c: AppContext): string | null {
  const header = c.req.header('Authorization');
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : null;
}

async function resolveAuthenticatedUser(c: AppContext): Promise<PublicUser | null> {
  const token = extractBearerToken(c);
  if (!token) return null;

  const claims = await verifyJwt(token, getJwtSecret(c.env));
  if (!claims) return null;

  const row = await c.env.DB.prepare(
    'SELECT id, username, display_name FROM users WHERE id = ?'
  )
    .bind(claims.sub)
    .first<{ id: string; username: string; display_name: string }>();

  if (!row) return null;

  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
  };
}

async function getUserSave(db: D1Database, userId: string): Promise<Record<string, unknown> | null> {
  const row = await db
    .prepare('SELECT save_json, updated_at FROM user_saves WHERE user_id = ?')
    .bind(userId)
    .first<SaveRow>();

  if (!row) return null;
  return safeParseJson<Record<string, unknown> | null>(row.save_json, null);
}

function mapLeaderboardRow(row: RankedLeaderboardRow): LeaderboardEntry {
  return {
    rank: Number(row.rank),
    userId: row.user_id,
    displayName: row.display_name,
    score: Number(row.score),
    kills: Number(row.kills),
    durationSec: Number(row.duration_sec),
    maxCombo: Number(row.max_combo),
    levelReached: Number(row.level_reached),
    characterId: row.character_id,
    biome: row.biome,
    stageSeed: row.stage_seed,
    tier: Number(row.tier),
    mutators: safeParseJson<string[]>(row.mutators_json, []),
    weapons: safeParseJson<string[]>(row.weapons_json, []),
    createdAt: Number(row.created_at),
  };
}

const RANKED_LEADERBOARD_CTE = `
  WITH best_per_user AS (
    SELECT
      ls.id,
      ls.user_id,
      u.display_name,
      ls.score,
      ls.kills,
      ls.duration_sec,
      ls.max_combo,
      ls.level_reached,
      ls.character_id,
      ls.biome,
      ls.stage_seed,
      ls.tier,
      ls.mutators_json,
      ls.weapons_json,
      ls.created_at,
      ROW_NUMBER() OVER (
        PARTITION BY ls.user_id
        ORDER BY ls.score DESC, ls.created_at ASC, ls.id ASC
      ) AS user_rn
    FROM leaderboard_scores ls
    INNER JOIN users u ON u.id = ls.user_id
    WHERE ls.mode = ?
  ),
  ranked AS (
    SELECT
      ROW_NUMBER() OVER (ORDER BY score DESC, created_at ASC, id ASC) AS rank,
      user_id,
      display_name,
      score,
      kills,
      duration_sec,
      max_combo,
      level_reached,
      character_id,
      biome,
      stage_seed,
      tier,
      mutators_json,
      weapons_json,
      created_at
    FROM best_per_user
    WHERE user_rn = 1
  )
`;

async function queryTopLeaderboard(
  db: D1Database,
  mode: GameMode,
  limit: number
): Promise<LeaderboardEntry[]> {
  const result = await db
    .prepare(`${RANKED_LEADERBOARD_CTE} SELECT * FROM ranked ORDER BY rank ASC LIMIT ?`)
    .bind(mode, limit)
    .all<RankedLeaderboardRow>();

  return (result.results ?? []).map(mapLeaderboardRow);
}

async function queryUserBestRanked(
  db: D1Database,
  mode: GameMode,
  userId: string
): Promise<LeaderboardEntry | null> {
  const row = await db
    .prepare(`${RANKED_LEADERBOARD_CTE} SELECT * FROM ranked WHERE user_id = ? LIMIT 1`)
    .bind(mode, userId)
    .first<RankedLeaderboardRow>();

  return row ? mapLeaderboardRow(row) : null;
}

export function createApp() {
  const app = new Hono<{ Bindings: Env }>();

  // CORS configuration driven by CORS_ORIGIN env var
  app.use('/api/*', async (c, next) => {
    const rawOrigin = c.env.CORS_ORIGIN?.trim() || '*';
    const allowedList =
      rawOrigin === '*'
        ? '*'
        : rawOrigin
            .split(',')
            .map((o) => o.trim())
            .filter(Boolean);

    const corsMiddleware = cors({
      origin: (requestOrigin) => {
        if (allowedList === '*') return '*';
        return allowedList.includes(requestOrigin) ? requestOrigin : allowedList[0] ?? '';
      },
      allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
      allowHeaders: ['Content-Type', 'Authorization'],
      maxAge: 86_400,
    });

    return corsMiddleware(c, next);
  });

  // 1. Health check
  app.get('/api/health', async (c) => {
    const time = Date.now();
    try {
      const ping = await c.env.DB.prepare('SELECT 1 AS ok').first<{ ok: number }>();
      if (!ping || Number(ping.ok) !== 1) {
        return c.json({ ok: false, db: 'error', time }, 503);
      }
      return c.json({ ok: true, db: 'ok', time }, 200);
    } catch {
      return c.json({ ok: false, db: 'error', time }, 503);
    }
  });

  // 2. Register
  app.post('/api/auth/register', async (c) => {
    const parsedBody = await readJsonBody(c);
    if (!parsedBody.ok) {
      return c.json({ error: '请求体必须为合法 JSON' }, 400);
    }

    const validated = validateRegisterInput(parsedBody.data);
    if (!validated.ok) {
      return c.json({ error: validated.error }, validated.status);
    }

    const { username, password, displayName } = validated.data;

    const existing = await c.env.DB.prepare('SELECT id FROM users WHERE username = ?')
      .bind(username)
      .first<{ id: string }>();

    if (existing) {
      return c.json({ error: '该用户名已被注册' }, 409);
    }

    const userId = crypto.randomUUID();
    const { hash, salt } = await hashPassword(password);
    const createdAt = Date.now();

    try {
      await c.env.DB.prepare(
        'INSERT INTO users (id, username, display_name, password_hash, password_salt, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      )
        .bind(userId, username, displayName, hash, salt, createdAt)
        .run();
    } catch (err) {
      const message = err instanceof Error ? err.message : '';
      if (message.toUpperCase().includes('UNIQUE')) {
        return c.json({ error: '该用户名已被注册' }, 409);
      }
      throw err;
    }

    const token = await signJwt(
      { sub: userId, username, displayName },
      getJwtSecret(c.env)
    );

    return c.json(
      {
        token,
        user: { id: userId, username, displayName },
        save: null,
      },
      201
    );
  });

  // 3. Login
  app.post('/api/auth/login', async (c) => {
    const parsedBody = await readJsonBody(c);
    if (!parsedBody.ok) {
      return c.json({ error: '请求体必须为合法 JSON' }, 400);
    }

    const validated = validateLoginInput(parsedBody.data);
    if (!validated.ok) {
      return c.json({ error: validated.error }, validated.status);
    }

    const { username, password } = validated.data;
    const userRow = await c.env.DB.prepare(
      'SELECT id, username, display_name, password_hash, password_salt, created_at FROM users WHERE username = ?'
    )
      .bind(username)
      .first<UserRow>();

    if (!userRow) {
      return c.json({ error: '用户名或密码错误' }, 401);
    }

    const validPassword = await verifyPassword(
      password,
      userRow.password_hash,
      userRow.password_salt
    );
    if (!validPassword) {
      return c.json({ error: '用户名或密码错误' }, 401);
    }

    const save = await getUserSave(c.env.DB, userRow.id);
    const token = await signJwt(
      {
        sub: userRow.id,
        username: userRow.username,
        displayName: userRow.display_name,
      },
      getJwtSecret(c.env)
    );

    return c.json(
      {
        token,
        user: {
          id: userRow.id,
          username: userRow.username,
          displayName: userRow.display_name,
        },
        save,
      },
      200
    );
  });

  // 4. Current user + cloud save
  app.get('/api/auth/me', async (c) => {
    const user = await resolveAuthenticatedUser(c);
    if (!user) {
      return c.json({ error: '未登录或登录令牌已失效' }, 401);
    }

    const save = await getUserSave(c.env.DB, user.id);
    return c.json({ user, save }, 200);
  });

  // 5. Upsert cloud save
  app.put('/api/save', async (c) => {
    const user = await resolveAuthenticatedUser(c);
    if (!user) {
      return c.json({ error: '未登录或登录令牌已失效' }, 401);
    }

    const parsedBody = await readJsonBody(c);
    if (!parsedBody.ok) {
      return c.json({ error: '请求体必须为合法 JSON' }, 400);
    }

    const validated = validateSavePayload(parsedBody.data);
    if (!validated.ok) {
      return c.json({ error: validated.error }, validated.status);
    }

    const updatedAt = Date.now();
    await c.env.DB.prepare(
      `INSERT INTO user_saves (user_id, save_json, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         save_json = excluded.save_json,
         updated_at = excluded.updated_at`
    )
      .bind(user.id, validated.data.saveJson, updatedAt)
      .run();

    return c.json({ ok: true, updatedAt }, 200);
  });

  // 6. Start a verified run
  app.post('/api/runs/start', async (c) => {
    const user = await resolveAuthenticatedUser(c);
    if (!user) {
      return c.json({ error: '未登录或登录令牌已失效' }, 401);
    }

    const parsedBody = await readJsonBody(c);
    if (!parsedBody.ok) {
      return c.json({ error: '请求体必须为合法 JSON' }, 400);
    }

    const validated = validateRunStartInput(parsedBody.data);
    if (!validated.ok) {
      return c.json({ error: validated.error }, validated.status);
    }

    const runId = crypto.randomUUID();
    const startedAt = Date.now();
    const { mode, stageSeed, tier } = validated.data;

    await c.env.DB.prepare(
      `INSERT INTO game_runs (id, user_id, mode, stage_seed, tier, started_at, submitted_at)
       VALUES (?, ?, ?, ?, ?, ?, NULL)`
    )
      .bind(runId, user.id, mode, stageSeed, tier, startedAt)
      .run();

    return c.json({ runId, startedAt }, 201);
  });

  // 7. Submit score with anti-cheat validation
  app.post('/api/scores', async (c) => {
    const user = await resolveAuthenticatedUser(c);
    if (!user) {
      return c.json({ error: '未登录或登录令牌已失效' }, 401);
    }

    const parsedBody = await readJsonBody(c);
    if (!parsedBody.ok) {
      return c.json({ error: '请求体必须为合法 JSON' }, 400);
    }

    const validated = validateScoreInput(parsedBody.data);
    if (!validated.ok) {
      return c.json({ error: validated.error }, validated.status);
    }

    const input = validated.data;
    const nowMs = Date.now();

    let runRecord: RunRecord | null = null;
    if (input.runId) {
      runRecord = await c.env.DB.prepare(
        'SELECT id, user_id, mode, stage_seed, tier, started_at, submitted_at FROM game_runs WHERE id = ?'
      )
        .bind(input.runId)
        .first<RunRecord>();
    }

    const antiCheat = validateScoreAntiCheat(input, user.id, runRecord, nowMs);
    if (!antiCheat.ok) {
      return c.json({ error: antiCheat.error }, antiCheat.status);
    }

    // Check previous personal best before inserting
    const prevBestRow = await c.env.DB.prepare(
      'SELECT MAX(score) AS best_score FROM leaderboard_scores WHERE user_id = ? AND mode = ?'
    )
      .bind(user.id, input.mode)
      .first<{ best_score: number | null }>();

    const prevBest = prevBestRow?.best_score ?? null;
    const isPersonalBest = prevBest === null || input.score > Number(prevBest);

    // Atomically mark run as submitted to prevent concurrent replay
    if (input.runId) {
      const updateResult = await c.env.DB.prepare(
        'UPDATE game_runs SET submitted_at = ? WHERE id = ? AND user_id = ? AND submitted_at IS NULL'
      )
        .bind(nowMs, input.runId, user.id)
        .run();

      const changes = updateResult.meta?.changes ?? 0;
      if (changes === 0) {
        return c.json({ error: '该对局成绩已提交，禁止重复提交' }, 409);
      }
    }

    const entryId = crypto.randomUUID();
    await c.env.DB.prepare(
      `INSERT INTO leaderboard_scores (
         id, user_id, run_id, mode, score, kills, duration_sec, max_combo,
         level_reached, character_id, biome, stage_seed, tier,
         mutators_json, weapons_json, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        entryId,
        user.id,
        input.runId ?? null,
        input.mode,
        input.score,
        input.kills,
        input.durationSec,
        input.maxCombo,
        input.levelReached,
        input.characterId,
        input.biome,
        input.stageSeed,
        input.tier,
        JSON.stringify(input.mutators),
        JSON.stringify(input.weapons),
        nowMs
      )
      .run();

    const myBest = await queryUserBestRanked(c.env.DB, input.mode, user.id);
    const rank = myBest?.rank ?? 1;

    return c.json(
      {
        ok: true,
        rank,
        isPersonalBest,
        entryId,
      },
      201
    );
  });

  // 8. Global deduplicated leaderboard
  app.get('/api/leaderboard', async (c) => {
    const rawMode = c.req.query('mode') ?? 'endless';
    if (rawMode !== 'endless' && rawMode !== 'stage') {
      return c.json({ error: "mode 必须为 'endless' 或 'stage'" }, 400);
    }
    const mode: GameMode = rawMode;

    const rawLimit = c.req.query('limit');
    let limit = 50;
    if (rawLimit !== undefined) {
      const parsed = Number(rawLimit);
      if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed < 1) {
        return c.json({ error: 'limit 必须为正整数' }, 400);
      }
      limit = Math.min(parsed, 100);
    }

    const entries = await queryTopLeaderboard(c.env.DB, mode, limit);

    // Optional auth: resolve user's personal best & rank if valid Bearer JWT provided
    const user = await resolveAuthenticatedUser(c);
    const myBest = user ? await queryUserBestRanked(c.env.DB, mode, user.id) : null;

    return c.json(
      {
        mode,
        entries,
        myBest,
      },
      200
    );
  });

  // 404 fallback
  app.notFound((c) => c.json({ error: 'Not Found' }, 404));

  // Error handler
  app.onError((err, c) => {
    console.error('[worker error]', err);
    return c.json({ error: 'Internal Server Error' }, 500);
  });

  return app;
}

const app = createApp();
export default app;
