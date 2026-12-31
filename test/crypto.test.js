import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import {
  createPublicId,
  decryptText,
  encryptText,
  hashUserId,
  safeEqual,
} from '../src/crypto.js';

test('hash pengguna stabil tetapi tidak sama dengan ID asli', () => {
  const secret = 'x'.repeat(32);
  assert.equal(hashUserId(123456, secret), hashUserId(123456, secret));
  assert.notEqual(hashUserId(123456, secret), '123456');
  assert.notEqual(hashUserId(123456, secret), hashUserId(123457, secret));
});

test('chat ID dapat dienkripsi dan didekripsi', () => {
  const key = randomBytes(32).toString('base64');
  const encrypted = encryptText('123456789', key);
  assert.doesNotMatch(encrypted, /123456789/);
  assert.equal(decryptText(encrypted, key), '123456789');
});

test('public ID dan perbandingan secret aman', () => {
  assert.equal(createPublicId().length, 10);
  assert.equal(safeEqual('rahasia', 'rahasia'), true);
  assert.equal(safeEqual('rahasia', 'berbeda'), false);
  assert.equal(safeEqual('pendek', 'lebih-panjang'), false);
});
