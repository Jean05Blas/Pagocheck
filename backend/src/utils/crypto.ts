import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import type { JwtClaims } from '../types.js';

const PAIRING_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function sha256Hex(input: string | Buffer): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export function hmacSha256Hex(secret: string, message: string): string {
  return crypto.createHmac('sha256', secret).update(message).digest('hex');
}

export function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  return crypto.timingSafeEqual(bufA, bufB);
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    // Compare against dummy buffer of same length to avoid early-return timing leak
    crypto.timingSafeEqual(bufA, bufA);
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

export function hashPin(pin: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(pin, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPin(pin: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  const derivedHex = crypto.scryptSync(pin, salt, 64).toString('hex');
  return timingSafeEqualHex(derivedHex, expectedHex);
}

export function generateDeviceSecret(): string {
  return crypto.randomBytes(32).toString('hex');
}

export function generateRefreshToken(): string {
  return crypto.randomBytes(40).toString('base64url');
}

export function generatePairingCode(length = 6): string {
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += PAIRING_ALPHABET[bytes[i] % PAIRING_ALPHABET.length];
  }
  return out;
}

function normalizeMasterKey(hexKey: string): Buffer {
  const clean = hexKey.trim();
  if (/^[0-9a-fA-F]{64}$/.test(clean)) {
    return Buffer.from(clean, 'hex');
  }
  return crypto.createHash('sha256').update(clean).digest();
}

export function encryptSecret(plaintext: string, masterKeyHex: string): string {
  const key = normalizeMasterKey(masterKeyHex);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptSecret(payload: string, masterKeyHex: string): string {
  const parts = payload.split(':');
  if (parts.length !== 3) {
    throw new Error('Invalid encrypted secret format');
  }
  const [ivHex, tagHex, dataHex] = parts;
  const key = normalizeMasterKey(masterKeyHex);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataHex, 'hex')),
    decipher.final()
  ]);
  return decrypted.toString('utf8');
}

export function signAccessToken(
  claims: Omit<JwtClaims, 'jti'>,
  jwtSecret: string,
  expiresInSeconds = 1800
): string {
  const fullClaims: JwtClaims = {
    ...claims,
    jti: crypto.randomUUID()
  };
  return jwt.sign(fullClaims, jwtSecret, { expiresIn: expiresInSeconds });
}

export function verifyAccessToken(token: string, jwtSecret: string): JwtClaims {
  const decoded = jwt.verify(token, jwtSecret);
  if (typeof decoded === 'string' || !decoded) {
    throw new Error('Invalid token payload');
  }
  const claims = decoded as Partial<JwtClaims>;
  if (!claims.sub || !claims.tid || !claims.bid || !claims.rid || !claims.role) {
    throw new Error('Incomplete JWT claims');
  }
  return claims as JwtClaims;
}
