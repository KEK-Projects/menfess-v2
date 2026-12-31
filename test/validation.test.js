import assert from 'node:assert/strict';
import test from 'node:test';
import {
  escapeHtml,
  formatMenfes,
  normalizedForHash,
  validateMenfes,
} from '../src/validation.js';

const options = {
  minLength: 5,
  maxLength: 800,
  allowLinks: false,
  blockedWords: ['spamword'],
};

test('menfes normal diterima dan dirapikan', () => {
  const result = validateMenfes('  Halo   untuk seseorang di sana  ', options);
  assert.equal(result.ok, true);
  assert.equal(result.text, 'Halo untuk seseorang di sana');
});

test('tautan, email, nomor telepon, dan kata terlarang ditolak', () => {
  assert.equal(validateMenfes('Kunjungi https://example.com sekarang', options).ok, false);
  assert.equal(validateMenfes('Hubungi saya di nama@example.com ya', options).ok, false);
  assert.equal(validateMenfes('Nomorku 081234567890, hubungi ya', options).ok, false);
  assert.equal(validateMenfes('Ini mengandung spamword di dalamnya', options).ok, false);
});

test('format channel meng-escape HTML dari pengguna', () => {
  const formatted = formatMenfes('curhat', '<b>halo</b> & semua');
  assert.match(formatted, /&lt;b&gt;halo&lt;\/b&gt; &amp; semua/);
  assert.equal(escapeHtml('<script>'), '&lt;script&gt;');
});

test('normalisasi hash tidak peka huruf besar dan spasi berulang', () => {
  assert.equal(normalizedForHash('  Halo   DUNIA '), 'halo dunia');
});
