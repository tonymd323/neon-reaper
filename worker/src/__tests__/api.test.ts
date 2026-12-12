import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  JWT_TTL_SECONDS,
  constantTimeEqual,
  hashPassword,
  signJwt,
  verifyJwt,
  verifyPassword,
} from '../crypto';
import { createApp, type Env, type LeaderboardEntry } from '../index';

const __dirname = dirname(fileURLToPath(import.meta.url));
const MIGRATION_SQL = readFileSync(resolve(__dirname, '../../migrations/0001_init.sql'), 'utf-8');
const TEST_SECRET = 'unit-test-super-secret-key-2026';

/**
 * Lightweight D1Database adapter backed by Node 24's built-in in-memory SQLite (`node:sqlite`).
 * Executes the real `0001_init.sql` schema including constraints, indexes, and SQLite window functions.
 */
function createSqliteD1(): { db: D1Database; raw: DatabaseSync } {
  const raw = new DatabaseSync(':memory:');
  raw.exec(MIGRATION_SQL);

  const normalizeRow = <T>(row: unknown): T => {
    if (!row || typeof row !== 'object') return row as T;
    return { ...(row as Record<string, unknown>) } as T;
  };

  const makeStatement = (sql: string, params: SQLInputValue[] = []): D1PreparedStatement => {
    const stmt: D1PreparedStatement = {
      bind(...values: unknown[]) {
        return makeStatement(sql, values as SQLInputValue[]);
      },
      async first<T = unknown>(colName?: string): Promise<T | null> {
        const prepared = raw.prepare(sql);
        const row = prepared.get(...params) as Record<string, unknown> | undefined;
        if (!row) return null;
        if (colName !== undefined) {
          return (row[colName] as T) ?? null;
        }
        return normalizeRow<T>(row);
      },
      async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
        const prepared = raw.prepare(sql);
        const rows = prepared.all(...params).map((r) => normalizeRow<T>(r));
        return {
          results: rows,
          success: true,
          meta: {
            duration: 0,
            size_after: 0,
            rows_read: rows.length,
            rows_written: 0,
            last_row_id: 0,
            changed_db: false,
            changes: 0,
          },
        };
      },
      async run<T = Record<string, unknown>>(): Promise<D1Result<T>> {
        const prepared = raw.prepare(sql);
        const res = prepared.run(...params);
        const changes = Number(res.changes ?? 0);
        return {
          results: [],
          success: true,
          meta: {
            duration: 0,
            size_after: 0,
            rows_read: 0,
            rows_written: changes,
            last_row_id: Number(res.lastInsertRowid ?? 0),
            changed_db: changes > 0,
            changes,
          },
        };
      },
      raw: (async (options?: { columnNames?: boolean }) => {
        const prepared = raw.prepare(sql);
        const rows = prepared.all(...params) as Record<string, unknown>[];
        if (options?.columnNames) {
          const cols = rows.length > 0 ? Object.keys(rows[0]) : [];
          return [cols, ...rows.map((r) => Object.values(r))];
        }
        return rows.map((r) => Object.values(r));
      }) as D1PreparedStatement['raw'],
    };
    return stmt;
  };

  const db = {
    prepare(query: string) {
      return makeStatement(query);
    },
    async batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
      const out: D1Result<T>[] = [];
      for (const s of statements) {
        out.push(await s.all<T>());
      }
      return out;
    },
    async exec(query: string): Promise<D1ExecResult> {
      raw.exec(query);
      return { count: 1, duration: 0 };
    },
    async dump(): Promise<ArrayBuffer> {
      return new ArrayBuffer(0);
    },
  } as unknown as D1Database;

  return { db, raw };
}

describe('crypto (Web Crypto PBKDF2-SHA256 & HMAC-SHA256 JWT)', () => {
  it('hashes passwords with unique 16-byte salts and verifies accurately', async () => {
    const first = await hashPassword('NeonBlade#2026');
    const second = await hashPassword('NeonBlade#2026');

    expect(first.salt).toHaveLength(32); // 16 bytes hex
    expect(first.hash).toHaveLength(64); // 32 bytes hex
    expect(first.salt).not.toBe(second.salt);
    expect(first.hash).not.toBe(second.hash);

    expect(await verifyPassword('NeonBlade#2026', first.hash, first.salt)).toBe(true);
    expect(await verifyPassword('WrongPassword!', first.hash, first.salt)).toBe(false);
    expect(await verifyPassword('NeonBlade#2026', first.hash, second.salt)).toBe(false);
    expect(await verifyPassword('NeonBlade#2026', 'not-valid-hex', first.salt)).toBe(false);
  });

  it('constantTimeEqual handles matching, differing, and mismatched lengths', () => {
    const a = new Uint8Array([1, 2, 3, 4]);
    const b = new Uint8Array([1, 2, 3, 4]);
    const c = new Uint8Array([1, 2, 3, 5]);
    const d = new Uint8Array([1, 2, 3]);

    expect(constantTimeEqual(a, b)).toBe(true);
    expect(constantTimeEqual(a, c)).toBe(false);
    expect(constantTimeEqual(a, d)).toBe(false);
  });

  it('signs and verifies JWT with UTF-8 Chinese displayName and detects tampering/expiry', async () => {
    const issuedAt = 1_700_000_000;
    const token = await signJwt(
      { sub: 'u-1', username: 'nightblade', displayName: '霓虹夜刃' },
      TEST_SECRET,
      { nowSec: issuedAt }
    );

    const claims = await verifyJwt(token, TEST_SECRET, { nowSec: issuedAt + 60 });
    expect(claims).toEqual({
      sub: 'u-1',
      username: 'nightblade',
      displayName: '霓虹夜刃',
      iat: issuedAt,
      exp: issuedAt + JWT_TTL_SECONDS,
    });

    // Wrong secret rejected
    expect(await verifyJwt(token, 'wrong-secret', { nowSec: issuedAt + 60 })).toBeNull();

    // Tampered payload rejected
    const [h, p, s] = token.split('.');
    const tamperedPayload = p.slice(0, -1) + (p.endsWith('A') ? 'B' : 'A');
    expect(await verifyJwt(`${h}.${tamperedPayload}.${s}`, TEST_SECRET, { nowSec: issuedAt + 60 })).toBeNull();

    // Tampered signature rejected
    const tamperedSig = s.slice(0, -1) + (s.endsWith('A') ? 'B' : 'A');
    expect(await verifyJwt(`${h}.${p}.${tamperedSig}`, TEST_SECRET, { nowSec: issuedAt + 60 })).toBeNull();

    // Expired token rejected
    expect(await verifyJwt(token, TEST_SECRET, { nowSec: issuedAt + JWT_TTL_SECONDS })).toBeNull();
    expect(await verifyJwt(token, TEST_SECRET, { nowSec: issuedAt + JWT_TTL_SECONDS + 1 })).toBeNull();
  });
});

describe('NEON REAPER Worker REST API', () => {
  let app: ReturnType<typeof createApp>;
  let env: Env;
  let rawDb: DatabaseSync;

  beforeEach(() => {
    const sqlite = createSqliteD1();
    rawDb = sqlite.raw;
    env = {
      DB: sqlite.db,
      JWT_SECRET: TEST_SECRET,
      CORS_ORIGIN: 'https://player.github.io',
    };
    app = createApp();
  });

  afterEach(() => {
    rawDb.close();
  });

  async function api(
    path: string,
    init?: RequestInit & { token?: string; customEnv?: Env }
  ): Promise<{ status: number; headers: Headers; body: Record<string, unknown> }> {
    const headers = new Headers(init?.headers);
    if (init?.token) {
      headers.set('Authorization', `Bearer ${init.token}`);
    }
    if (init?.body && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    const res = await app.request(
      `http://localhost${path}`,
      {
        ...init,
        headers,
      },
      init?.customEnv ?? env
    );
    const text = await res.text();
    const body = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    return { status: res.status, headers: res.headers, body };
  }

  async function registerUser(username: string, password: string, displayName: string) {
    const res = await api('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ username, password, displayName }),
    });
    expect(res.status).toBe(201);
    return {
      token: res.body.token as string,
      user: res.body.user as { id: string; username: string; displayName: string },
    };
  }

  it('GET /api/health checks D1 connectivity and sets CORS headers', async () => {
    const res = await api('/api/health', {
      headers: { Origin: 'https://player.github.io' },
    });
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.db).toBe('ok');
    expect(typeof res.body.time).toBe('number');
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://player.github.io');

    // Broken DB returns 503
    const brokenDb = {
      prepare() {
        throw new Error('D1 unavailable');
      },
    } as unknown as D1Database;
    const failed = await api('/api/health', {
      customEnv: { ...env, DB: brokenDb },
    });
    expect(failed.status).toBe(503);
    expect(failed.body.ok).toBe(false);
    expect(failed.body.db).toBe('error');
  });

  it('handles register, duplicate rejection, login, and /api/auth/me', async () => {
    // Validation errors
    const badUser = await api('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ username: 'a!', password: 'password123', displayName: 'Ace' }),
    });
    expect(badUser.status).toBe(400);

    const shortPass = await api('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ username: 'valid_user', password: '123', displayName: 'Ace' }),
    });
    expect(shortPass.status).toBe(400);

    const emptyDisplay = await api('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ username: 'valid_user', password: 'password123', displayName: '   ' }),
    });
    expect(emptyDisplay.status).toBe(400);

    // Valid register
    const reg = await api('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        username: 'Neon_Reaper1',
        password: 'strongPassword!',
        displayName: ' 霓虹收割者 ',
      }),
    });
    expect(reg.status).toBe(201);
    expect(reg.body.save).toBeNull();
    expect(reg.body.user).toMatchObject({
      username: 'Neon_Reaper1',
      displayName: '霓虹收割者',
    });
    const token = reg.body.token as string;
    expect(typeof token).toBe('string');

    // Duplicate username (case-insensitive)
    const dup = await api('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        username: 'neon_reaper1',
        password: 'anotherPassword',
        displayName: '重复号',
      }),
    });
    expect(dup.status).toBe(409);

    // Login wrong password
    const wrongPass = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'Neon_Reaper1', password: 'wrong' }),
    });
    expect(wrongPass.status).toBe(401);

    // Login success (case-insensitive username)
    const login = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'neon_reaper1', password: 'strongPassword!' }),
    });
    expect(login.status).toBe(200);
    expect(login.body.user).toEqual(reg.body.user);
    expect(login.body.save).toBeNull();

    // /api/auth/me authenticated vs unauthenticated
    const me = await api('/api/auth/me', { token });
    expect(me.status).toBe(200);
    expect(me.body.user).toEqual(reg.body.user);
    expect(me.body.save).toBeNull();

    const unauth = await api('/api/auth/me');
    expect(unauth.status).toBe(401);

    const badToken = await api('/api/auth/me', { token: `${token}tampered` });
    expect(badToken.status).toBe(401);
  });

  it('persists cloud saves via PUT /api/save and enforces 256KB size limit', async () => {
    const { token } = await registerUser('gear_master', 'pass1234', '装备大师');

    const saveData = {
      gold: 18500,
      cores: 42,
      talents: { attack: 5, maxHp: 3, moveSpeed: 2 },
      unlockedCharacters: ['nightblade', 'volt'],
      equipped: {
        weapon_core: {
          id: 'gear-001',
          rarity: 'legendary',
          setId: 'phantom',
          affixes: [{ id: 'crit_rate', value: 12 }, { id: 'extra_projectile', value: 1 }],
          legendaryAspect: 'lightning_crit',
        },
      },
      inventory: [{ id: 'gear-002', rarity: 'epic' }],
    };

    const put1 = await api('/api/save', {
      method: 'PUT',
      token,
      body: JSON.stringify({ save: saveData }),
    });
    expect(put1.status).toBe(200);
    expect(put1.body.ok).toBe(true);
    expect(typeof put1.body.updatedAt).toBe('number');

    // Verify via /api/auth/me and /api/auth/login
    const me = await api('/api/auth/me', { token });
    expect(me.status).toBe(200);
    expect(me.body.save).toEqual(saveData);

    const login = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'gear_master', password: 'pass1234' }),
    });
    expect(login.status).toBe(200);
    expect(login.body.save).toEqual(saveData);

    // Upsert update works
    const updatedSave = { ...saveData, gold: 99999 };
    const put2 = await api('/api/save', {
      method: 'PUT',
      token,
      body: JSON.stringify({ save: updatedSave }),
    });
    expect(put2.status).toBe(200);
    const me2 = await api('/api/auth/me', { token });
    expect(me2.body.save).toEqual(updatedSave);

    // Non-object save rejected
    const invalidSave = await api('/api/save', {
      method: 'PUT',
      token,
      body: JSON.stringify({ save: ['not-an-object'] }),
    });
    expect(invalidSave.status).toBe(400);

    // Oversized (>256KB) save rejected with 413
    const hugeSave = { padding: 'x'.repeat(270 * 1024) };
    const tooBig = await api('/api/save', {
      method: 'PUT',
      token,
      body: JSON.stringify({ save: hugeSave }),
    });
    expect(tooBig.status).toBe(413);
  });

  it('enforces run verification, anti-replay, elapsed wall-clock check, and score bounds', async () => {
    const alice = await registerUser('alice_run', 'pass1234', '夜刃Alice');
    const bob = await registerUser('bob_run', 'pass1234', '雷霆Bob');

    // Start a stage run for Alice
    const startRes = await api('/api/runs/start', {
      method: 'POST',
      token: alice.token,
      body: JSON.stringify({ mode: 'stage', stageSeed: 'SEED-777', tier: 2 }),
    });
    expect(startRes.status).toBe(201);
    const runId = startRes.body.runId as string;
    expect(typeof runId).toBe('string');
    expect(typeof startRes.body.startedAt).toBe('number');

    // Backdate run start by 180 seconds in SQLite to simulate a real 3-minute play session
    rawDb
      .prepare('UPDATE game_runs SET started_at = ? WHERE id = ?')
      .run(Date.now() - 180_000, runId);

    const validScorePayload = {
      runId,
      mode: 'stage',
      score: 125_000,
      kills: 640,
      durationSec: 178,
      maxCombo: 210,
      levelReached: 24,
      characterId: 'nightblade',
      biome: 'neon_ruins',
      stageSeed: 'SEED-777',
      tier: 2,
      mutators: ['overclock', 'bounty_rush'],
      weapons: ['pulse_katana', 'chain_lightning', 'sawblades'],
    };

    // Bob cannot hijack Alice's runId
    const hijack = await api('/api/scores', {
      method: 'POST',
      token: bob.token,
      body: JSON.stringify(validScorePayload),
    });
    expect(hijack.status).toBe(403);

    // Duration far exceeding server elapsed + 20s tolerance rejected
    const timeCheat = await api('/api/scores', {
      method: 'POST',
      token: alice.token,
      body: JSON.stringify({ ...validScorePayload, durationSec: 250 }),
    });
    expect(timeCheat.status).toBe(400);

    // Negative / NaN values rejected
    const negScore = await api('/api/scores', {
      method: 'POST',
      token: alice.token,
      body: JSON.stringify({ ...validScorePayload, score: -50 }),
    });
    expect(negScore.status).toBe(400);

    // Implausible kills per second rejected
    const killCheat = await api('/api/scores', {
      method: 'POST',
      token: alice.token,
      body: JSON.stringify({ ...validScorePayload, durationSec: 10, kills: 9000 }),
    });
    expect(killCheat.status).toBe(400);

    // Implausible score ceiling rejected
    const scoreCheat = await api('/api/scores', {
      method: 'POST',
      token: alice.token,
      body: JSON.stringify({ ...validScorePayload, durationSec: 15, kills: 20, score: 999_999_999 }),
    });
    expect(scoreCheat.status).toBe(400);

    // Implausible combo rejected
    const comboCheat = await api('/api/scores', {
      method: 'POST',
      token: alice.token,
      body: JSON.stringify({ ...validScorePayload, maxCombo: 5000 }),
    });
    expect(comboCheat.status).toBe(400);

    // Legitimate submit succeeds
    const submit = await api('/api/scores', {
      method: 'POST',
      token: alice.token,
      body: JSON.stringify(validScorePayload),
    });
    expect(submit.status).toBe(201);
    expect(submit.body.ok).toBe(true);
    expect(submit.body.rank).toBe(1);
    expect(submit.body.isPersonalBest).toBe(true);
    expect(typeof submit.body.entryId).toBe('string');

    // Replay of same runId is rejected with 409
    const replay = await api('/api/scores', {
      method: 'POST',
      token: alice.token,
      body: JSON.stringify(validScorePayload),
    });
    expect(replay.status).toBe(409);

    // Unknown runId rejected with 400
    const unknownRun = await api('/api/scores', {
      method: 'POST',
      token: alice.token,
      body: JSON.stringify({ ...validScorePayload, runId: 'non-existent-run-id' }),
    });
    expect(unknownRun.status).toBe(400);
  });

  it('deduplicates leaderboard per user, orders by score DESC then createdAt ASC, and computes myBest rank', async () => {
    const p1 = await registerUser('player_one', 'pass1234', '夜刃一号');
    const p2 = await registerUser('player_two', 'pass1234', '雷霆二号');
    const p3 = await registerUser('player_three', 'pass1234', '重炮三号');

    const base = {
      mode: 'endless',
      kills: 1200,
      durationSec: 420,
      maxCombo: 350,
      levelReached: 45,
      characterId: 'volt',
      biome: 'void_singularity',
      stageSeed: 'ENDLESS-01',
      tier: 3,
      mutators: ['glass_cannon'],
      weapons: ['chain_lightning', 'railgun'],
    };

    // Player 1 submits 100k, then 250k (PB), then 180k (not PB)
    const r1 = await api('/api/scores', {
      method: 'POST',
      token: p1.token,
      body: JSON.stringify({ ...base, score: 100_000 }),
    });
    expect(r1.status).toBe(201);
    expect(r1.body.isPersonalBest).toBe(true);

    const r2 = await api('/api/scores', {
      method: 'POST',
      token: p1.token,
      body: JSON.stringify({ ...base, score: 250_000 }),
    });
    expect(r2.status).toBe(201);
    expect(r2.body.isPersonalBest).toBe(true);
    expect(r2.body.rank).toBe(1);

    const r3 = await api('/api/scores', {
      method: 'POST',
      token: p1.token,
      body: JSON.stringify({ ...base, score: 180_000 }),
    });
    expect(r3.status).toBe(201);
    expect(r3.body.isPersonalBest).toBe(false);
    expect(r3.body.rank).toBe(1);

    // Player 2 ties Player 1 at 250k later -> Player 1 stays #1 (earlier created_at ASC)
    await new Promise((r) => setTimeout(r, 5));
    const r4 = await api('/api/scores', {
      method: 'POST',
      token: p2.token,
      body: JSON.stringify({ ...base, score: 250_000, characterId: 'nightblade' }),
    });
    expect(r4.status).toBe(201);
    expect(r4.body.rank).toBe(2);

    // Player 3 submits 150k in endless and 300k in stage
    const r5 = await api('/api/scores', {
      method: 'POST',
      token: p3.token,
      body: JSON.stringify({ ...base, score: 150_000, characterId: 'aegis' }),
    });
    expect(r5.status).toBe(201);
    expect(r5.body.rank).toBe(3);

    const r6 = await api('/api/scores', {
      method: 'POST',
      token: p3.token,
      body: JSON.stringify({
        ...base,
        mode: 'stage',
        durationSec: 295,
        score: 300_000,
        characterId: 'aegis',
      }),
    });
    expect(r6.status).toBe(201);
    expect(r6.body.rank).toBe(1);

    // Query endless leaderboard with limit=2 as Player 3 (who is #3 outside top 2!)
    const boardEndless = await api('/api/leaderboard?mode=endless&limit=2', { token: p3.token });
    expect(boardEndless.status).toBe(200);
    expect(boardEndless.body.mode).toBe('endless');

    const entries = boardEndless.body.entries as LeaderboardEntry[];
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({
      rank: 1,
      userId: p1.user.id,
      displayName: '夜刃一号',
      score: 250_000,
      mutators: ['glass_cannon'],
      weapons: ['chain_lightning', 'railgun'],
    });
    expect(entries[1]).toMatchObject({
      rank: 2,
      userId: p2.user.id,
      displayName: '雷霆二号',
      score: 250_000,
    });

    // myBest shows Player 3 at rank 3 even though limit=2!
    expect(boardEndless.body.myBest).toMatchObject({
      rank: 3,
      userId: p3.user.id,
      displayName: '重炮三号',
      score: 150_000,
    });

    // Guest query returns myBest: null and all 3 unique users (deduplicated from 5 rows)
    const guestBoard = await api('/api/leaderboard?mode=endless&limit=50');
    expect(guestBoard.status).toBe(200);
    expect((guestBoard.body.entries as LeaderboardEntry[]).length).toBe(3);
    expect(guestBoard.body.myBest).toBeNull();

    // Stage leaderboard is isolated from endless
    const stageBoard = await api('/api/leaderboard?mode=stage&limit=10', { token: p1.token });
    expect(stageBoard.status).toBe(200);
    expect((stageBoard.body.entries as LeaderboardEntry[]).length).toBe(1);
    expect((stageBoard.body.entries as LeaderboardEntry[])[0].userId).toBe(p3.user.id);
    expect(stageBoard.body.myBest).toBeNull();

    // Invalid mode / limit rejected
    expect((await api('/api/leaderboard?mode=invalid')).status).toBe(400);
    expect((await api('/api/leaderboard?mode=endless&limit=0')).status).toBe(400);
  });
});
