import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';

const PUBLIC_ID_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz';

export function hashUserId(userId, secret) {
  return createHmac('sha256', secret).update(`telegram-user:${userId}`).digest('hex').slice(0, 40);
}

export function hashBody(normalizedBody, secret) {
  return createHmac('sha256', secret).update(`menfes-body:${normalizedBody}`).digest('hex');
}

export function createPublicId(length = 10) {
  const bytes = randomBytes(length);
  let result = '';
  for (const byte of bytes) result += PUBLIC_ID_ALPHABET[byte % PUBLIC_ID_ALPHABET.length];
  return result;
}

export function safeEqual(a, b) {
  const left = Buffer.from(String(a || ''));
  const right = Buffer.from(String(b || ''));
  return left.length === right.length && timingSafeEqual(left, right);
}

function encryptionKey(base64Key) {
  const key = Buffer.from(base64Key, 'base64');
  if (key.length !== 32) throw new Error('ENCRYPTION_KEY harus berupa base64 dari 32 byte');
  return key;
}

export function encryptText(plainText, base64Key) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(base64Key), iv);
  const encrypted = Buffer.concat([cipher.update(String(plainText), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ['v1', iv.toString('base64url'), tag.toString('base64url'), encrypted.toString('base64url')].join('.');
}

export function decryptText(payload, base64Key) {
  const [version, ivPart, tagPart, dataPart] = String(payload || '').split('.');
  if (version !== 'v1' || !ivPart || !tagPart || !dataPart) {
    throw new Error('Format data terenkripsi tidak valid');
  }
  const decipher = createDecipheriv(
    'aes-256-gcm',
    encryptionKey(base64Key),
    Buffer.from(ivPart, 'base64url'),
  );
  decipher.setAuthTag(Buffer.from(tagPart, 'base64url'));
  return Buffer.concat([
    decipher.update(Buffer.from(dataPart, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
}
