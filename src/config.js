let cachedConfig;

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Environment variable ${name} belum diatur`);
  return value;
}

function integer(name, fallback, min, max) {
  const raw = process.env[name];
  const value = raw === undefined || raw === '' ? fallback : Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`Environment variable ${name} harus berupa bilangan bulat ${min} sampai ${max}`);
  }
  return value;
}

function boolean(name, fallback) {
  const raw = process.env[name]?.trim().toLowerCase();
  if (!raw) return fallback;
  if (['true', '1', 'yes'].includes(raw)) return true;
  if (['false', '0', 'no'].includes(raw)) return false;
  throw new Error(`Environment variable ${name} harus true atau false`);
}

export function getConfig() {
  if (cachedConfig) return cachedConfig;

  const moderationMode = (process.env.MODERATION_MODE || 'trusted').trim().toLowerCase();
  if (!['direct', 'approval', 'trusted'].includes(moderationMode)) {
    throw new Error('MODERATION_MODE harus direct, approval, atau trusted');
  }

  const adminIds = new Set(
    (process.env.ADMIN_TELEGRAM_IDS || '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean),
  );

  cachedConfig = Object.freeze({
    telegramToken: required('TELEGRAM_BOT_TOKEN'),
    botUsername: required('TELEGRAM_BOT_USERNAME').replace(/^@/, ''),
    channelId: required('TELEGRAM_CHANNEL_ID'),
    channelUsername: (process.env.TELEGRAM_CHANNEL_USERNAME || '').trim().replace(/^@/, ''),
    webhookSecret: required('TELEGRAM_WEBHOOK_SECRET'),
    adminChatId: process.env.TELEGRAM_ADMIN_CHAT_ID?.trim() || '',
    adminIds,
    supabaseUrl: required('SUPABASE_URL').replace(/\/$/, ''),
    supabaseKey: required('SUPABASE_SERVICE_ROLE_KEY'),
    redisUrl: required('UPSTASH_REDIS_REST_URL').replace(/\/$/, ''),
    redisToken: required('UPSTASH_REDIS_REST_TOKEN'),
    userHashSecret: required('USER_HASH_SECRET'),
    encryptionKey: required('ENCRYPTION_KEY'),
    moderationMode,
    trustedAfterApproved: integer('TRUSTED_AFTER_APPROVED', 3, 0, 100),
    cooldownSeconds: integer('COOLDOWN_SECONDS', 60, 0, 86400),
    dailyLimit: integer('DAILY_LIMIT', 10, 1, 1000),
    draftTtlSeconds: integer('DRAFT_TTL_SECONDS', 600, 60, 86400),
    minLength: integer('MIN_LENGTH', 5, 1, 500),
    maxLength: integer('MAX_LENGTH', 800, 50, 3500),
    allowLinks: boolean('ALLOW_LINKS', false),
    reportHideThreshold: integer('REPORT_HIDE_THRESHOLD', 3, 1, 100),
    deleteGroupCommands: boolean('DELETE_GROUP_COMMANDS', true),
    deletePrivateInputs: boolean('DELETE_PRIVATE_INPUTS', true),
    cronSecret: process.env.CRON_SECRET?.trim() || '',
    bodyRetentionDays: integer('BODY_RETENTION_DAYS', 30, 1, 3650),
    reportRetentionDays: integer('REPORT_RETENTION_DAYS', 90, 1, 3650),
    recordRetentionDays: integer('RECORD_RETENTION_DAYS', 365, 30, 3650),
    blockedWords: (process.env.BLOCKED_WORDS || '')
      .split(',')
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean),
    timezone: process.env.TIMEZONE?.trim() || 'Asia/Jakarta',
  });

  if (cachedConfig.minLength > cachedConfig.maxLength) {
    throw new Error('MIN_LENGTH tidak boleh lebih besar dari MAX_LENGTH');
  }
  if (cachedConfig.userHashSecret.length < 32) {
    throw new Error('USER_HASH_SECRET minimal 32 karakter');
  }

  return cachedConfig;
}

export function todayInTimezone(timezone, date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}
