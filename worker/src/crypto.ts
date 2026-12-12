// Pure Web Crypto API utilities for Cloudflare Workers Edge runtime.
// Zero Node-only crypto imports.

export const PBKDF2_ITERATIONS = 100_000;
export const SALT_BYTE_LENGTH = 16;
export const HASH_BIT_LENGTH = 256;
export const JWT_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export interface JwtClaims {
  sub: string;
  username: string;
  displayName: string;
  iat: number;
  exp: number;
}

export interface JwtSignInput {
  sub: string;
  username: string;
  displayName: string;
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

export function hexToBytes(hex: string): Uint8Array | null {
  if (hex.length === 0 || hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) {
    return null;
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  const maxLen = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < maxLen; i++) {
    const av = i < a.length ? a[i] : 0;
    const bv = i < b.length ? b[i] : 0;
    diff |= av ^ bv;
  }
  return diff === 0;
}

export function generateSaltHex(byteLength = SALT_BYTE_LENGTH): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

export async function hashPassword(
  password: string,
  existingSaltHex?: string
): Promise<{ hash: string; salt: string }> {
  const saltHex = existingSaltHex ?? generateSaltHex();
  const saltBytes = hexToBytes(saltHex);
  if (!saltBytes) {
    throw new Error('Invalid password salt format');
  }

  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );

  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBytes,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    HASH_BIT_LENGTH
  );

  return {
    hash: bytesToHex(new Uint8Array(derivedBits)),
    salt: saltHex,
  };
}

export async function verifyPassword(
  password: string,
  expectedHashHex: string,
  saltHex: string
): Promise<boolean> {
  const expectedBytes = hexToBytes(expectedHashHex);
  const saltBytes = hexToBytes(saltHex);
  if (!expectedBytes || !saltBytes) {
    return false;
  }

  try {
    const { hash } = await hashPassword(password, saltHex);
    const actualBytes = hexToBytes(hash);
    if (!actualBytes) return false;
    return constantTimeEqual(actualBytes, expectedBytes);
  } catch {
    return false;
  }
}

function base64UrlEncodeBytes(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlDecodeBytes(input: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(input)) {
    return null;
  }
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (input.length % 4)) % 4);
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

function base64UrlEncodeJson(value: unknown): string {
  return base64UrlEncodeBytes(encoder.encode(JSON.stringify(value)));
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

export async function signJwt(
  input: JwtSignInput,
  secret: string,
  options?: { nowSec?: number; ttlSec?: number }
): Promise<string> {
  const nowSec = options?.nowSec ?? Math.floor(Date.now() / 1000);
  const ttlSec = options?.ttlSec ?? JWT_TTL_SECONDS;

  const header = { alg: 'HS256', typ: 'JWT' };
  const payload: JwtClaims = {
    sub: input.sub,
    username: input.username,
    displayName: input.displayName,
    iat: nowSec,
    exp: nowSec + ttlSec,
  };

  const signingInput = `${base64UrlEncodeJson(header)}.${base64UrlEncodeJson(payload)}`;
  const key = await importHmacKey(secret);
  const sigBuffer = await crypto.subtle.sign('HMAC', key, encoder.encode(signingInput));
  const sigEncoded = base64UrlEncodeBytes(new Uint8Array(sigBuffer));

  return `${signingInput}.${sigEncoded}`;
}

export async function verifyJwt(
  token: string,
  secret: string,
  options?: { nowSec?: number }
): Promise<JwtClaims | null> {
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  const [headerB64, payloadB64, sigB64] = parts;
  if (!headerB64 || !payloadB64 || !sigB64) return null;

  const headerBytes = base64UrlDecodeBytes(headerB64);
  const payloadBytes = base64UrlDecodeBytes(payloadB64);
  const sigBytes = base64UrlDecodeBytes(sigB64);
  if (!headerBytes || !payloadBytes || !sigBytes) return null;

  try {
    const header = JSON.parse(decoder.decode(headerBytes)) as Record<string, unknown>;
    if (header.alg !== 'HS256' || header.typ !== 'JWT') {
      return null;
    }

    const key = await importHmacKey(secret);
    const expectedSigBuffer = await crypto.subtle.sign(
      'HMAC',
      key,
      encoder.encode(`${headerB64}.${payloadB64}`)
    );
    const expectedSigBytes = new Uint8Array(expectedSigBuffer);
    if (!constantTimeEqual(sigBytes, expectedSigBytes)) {
      return null;
    }

    const payload = JSON.parse(decoder.decode(payloadBytes)) as Record<string, unknown>;
    if (
      typeof payload.sub !== 'string' ||
      typeof payload.username !== 'string' ||
      typeof payload.displayName !== 'string' ||
      typeof payload.iat !== 'number' ||
      typeof payload.exp !== 'number' ||
      !Number.isFinite(payload.iat) ||
      !Number.isFinite(payload.exp)
    ) {
      return null;
    }

    const nowSec = options?.nowSec ?? Math.floor(Date.now() / 1000);
    if (nowSec >= payload.exp) {
      return null;
    }

    return {
      sub: payload.sub,
      username: payload.username,
      displayName: payload.displayName,
      iat: payload.iat,
      exp: payload.exp,
    };
  } catch {
    return null;
  }
}
