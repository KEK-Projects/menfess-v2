import { randomBytes } from 'node:crypto';

console.log(`TELEGRAM_WEBHOOK_SECRET=${randomBytes(32).toString('hex')}`);
console.log(`USER_HASH_SECRET=${randomBytes(32).toString('hex')}`);
console.log(`ENCRYPTION_KEY=${randomBytes(32).toString('base64')}`);
console.log('\nSimpan nilai ini hanya di Environment Variables Vercel dan .env.local. Jangan commit ke Git.');
