import { getConfig, todayInTimezone } from './config.js';
import {
  createPublicId,
  decryptText,
  encryptText,
  hashBody,
  hashUserId,
} from './crypto.js';
import { CONSUME_DRAFT_SCRIPT, RedisClient, draftKey, panelKey, quotaKey } from './redis.js';
import { SupabaseClient } from './supabase.js';
import { TelegramClient } from './telegram.js';
import {
  adminModerationKeyboard,
  backKeyboard,
  categoryKeyboard,
  channelKeyboard,
  composeKeyboard,
  composeText,
  helpText,
  mainMenuKeyboard,
  mainMenuText,
  previewKeyboard,
  publishedKeyboard,
  rulesText,
} from './ui.js';
import {
  CATEGORIES,
  escapeHtml,
  formatMenfes,
  isCategory,
  normalizedForHash,
  validateMenfes,
} from './validation.js';

let lastAdminAlertAt = 0;
const panelCache = new Map();
const userLocks = new Map();

async function withUserLock(userHash, task) {
  const previous = userLocks.get(userHash) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => {
    release = resolve;
  });
  const chained = previous.then(() => current);
  userLocks.set(userHash, chained);
  await previous.catch(() => {});
  try {
    return await task();
  } finally {
    release();
    if (userLocks.get(userHash) === chained) userLocks.delete(userHash);
  }
}

async function rememberPanel(ctx, userHash, chatId, messageId) {
  if (!messageId) return;
  panelCache.set(userHash, { chatId, messageId, expiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000 });
  ctx.panelChatId = chatId;
  ctx.panelMessageId = messageId;
  ctx.panelUserHash = userHash;
  await ctx.redis
    .command('SET', panelKey(userHash), String(messageId), 'EX', 7 * 24 * 60 * 60)
    .catch(() => {});
}

async function showPanel(ctx, chatId, userHash, text, keyboard, { moveToBottom = false } = {}) {
  let panel = panelCache.get(userHash);
  if (panel && panel.expiresAt < Date.now()) {
    panelCache.delete(userHash);
    panel = null;
  }
  if (!panel) {
    const stored = await ctx.redis.command('GET', panelKey(userHash)).catch(() => null);
    const messageId = Number(stored);
    if (Number.isInteger(messageId) && messageId > 0) {
      panel = { chatId, messageId, expiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000 };
      panelCache.set(userHash, panel);
    }
  }

  if (panel?.chatId === chatId && !moveToBottom) {
    try {
      await ctx.telegram.editMessage(chatId, panel.messageId, text, keyboard);
      ctx.panelChatId = chatId;
      ctx.panelMessageId = panel.messageId;
      ctx.panelUserHash = userHash;
      return panel.messageId;
    } catch (error) {
      if (!/message to edit not found|message can't be edited|message_id_invalid/i.test(error.message)) {
        throw error;
      }
      panelCache.delete(userHash);
      panel = null;
    }
  }

  const sent = await ctx.telegram.sendMessage(chatId, text, keyboard);
  if (panel?.chatId === chatId && panel.messageId !== sent.message_id) {
    await ctx.telegram.deleteMessage(chatId, panel.messageId).catch(() => {});
  }
  await rememberPanel(ctx, userHash, chatId, sent.message_id);
  return sent.message_id;
}

async function deletePrivateInput(ctx, message) {
  if (!ctx.config.deletePrivateInputs || message.chat?.type !== 'private') return;
  await ctx.telegram.deleteMessage(message.chat.id, message.message_id).catch(() => {});
}

function log(level, event, fields = {}) {
  const entry = { level, event, time: new Date().toISOString(), ...fields };
  const line = JSON.stringify(entry);
  if (level === 'error') console.error(line);
  else console.log(line);
}

function commandOf(text) {
  const first = String(text || '').trim().split(/\s+/)[0].toLowerCase();
  const match = first.match(/^\/([a-z0-9_]+)(?:@([a-z0-9_]+))?$/i);
  return match ? { name: match[1], target: match[2] || '' } : null;
}

function truncate(value, length) {
  const chars = [...String(value || '')];
  return chars.length <= length ? String(value || '') : `${chars.slice(0, length - 1).join('')}…`;
}

function statusLabel(status) {
  return {
    published: '✅ Terbit',
    pending: '⏳ Menunggu moderasi',
    publishing: '⏳ Sedang diterbitkan',
    rejected: '❌ Ditolak',
    hidden: '🙈 Disembunyikan',
    deleted: '🗑️ Dihapus',
    failed: '⚠️ Gagal terbit',
  }[status] || status;
}

export async function handleUpdate(update) {
  const config = getConfig();
  const telegram = new TelegramClient(config.telegramToken);
  const redis = new RedisClient(config.redisUrl, config.redisToken);
  const supabase = new SupabaseClient(config.supabaseUrl, config.supabaseKey);
  const ctx = { config, telegram, redis, supabase, updateId: update?.update_id };

  const actor = update?.callback_query?.from || update?.message?.from;
  const actorChat = update?.callback_query?.message?.chat || update?.message?.chat;
  const run = async () => {
    if (update?.callback_query) {
      await handleCallback(ctx, update.callback_query);
    } else if (update?.message) {
      await handleMessage(ctx, update.message);
    }
  };

  try {
    if (actor?.id && actorChat?.type === 'private') {
      const userHash = hashUserId(actor.id, config.userHashSecret);
      ctx.panelUserHash = userHash;
      await withUserLock(userHash, run);
    } else {
      await run();
    }
  } catch (error) {
    log('error', 'update_failed', {
      update_id: ctx.updateId,
      error: error.message,
      code: error.code || null,
    });
    await notifyAdminError(ctx, error).catch(() => {});
    const chat = update?.message?.chat || update?.callback_query?.message?.chat;
    if (chat?.type === 'private' && actor?.id) {
      const userHash = ctx.panelUserHash || hashUserId(actor.id, config.userHashSecret);
      await showPanel(
        ctx,
        chat.id,
        userHash,
        '⚠️ Lagi gangguan sebentar. Coba lagi ya.',
        backKeyboard,
        { moveToBottom: Boolean(update?.message) },
      ).catch(() => {});
    }
  }
}

async function notifyAdminError(ctx, error) {
  const { config, telegram } = ctx;
  if (!config.adminChatId) return;
  const now = Date.now();
  if (now - lastAdminAlertAt < 5 * 60 * 1000) return;
  lastAdminAlertAt = now;
  await telegram.sendMessage(
    config.adminChatId,
    `🚨 <b>Error bot menfes</b>\n\n<code>${escapeHtml(truncate(error.message, 500))}</code>\n\nPeriksa log Vercel untuk detailnya. Alert berikutnya dibatasi 5 menit.`,
  );
}

async function handleMessage(ctx, message) {
  const { config, telegram } = ctx;
  if (!message.from || message.from.is_bot) return;
  if (message.date && Date.now() / 1000 - message.date > 15 * 60) return;

  const chatType = message.chat?.type;
  if (chatType === 'group' || chatType === 'supergroup') {
    await handleGroupMessage(ctx, message);
    return;
  }
  if (chatType !== 'private') return;

  const text = typeof message.text === 'string' ? message.text : '';
  const command = commandOf(text);
  if (command && (!command.target || command.target === config.botUsername.toLowerCase())) {
    await handlePrivateCommand(ctx, message, command.name, text);
    await deletePrivateInput(ctx, message);
    return;
  }

  if (!text) {
    const userHash = hashUserId(message.from.id, config.userHashSecret);
    await showPanel(ctx, message.chat.id, userHash, '✍️ Kirim menfes dalam bentuk teks ya.', composeKeyboard, { moveToBottom: true });
    await deletePrivateInput(ctx, message);
    return;
  }

  await saveDraft(ctx, message, text);
}

async function handleGroupMessage(ctx, message) {
  const { config, telegram } = ctx;
  if (!config.deleteGroupCommands || typeof message.text !== 'string') return;

  const command = commandOf(message.text);
  const directedToBot =
    command &&
    (!command.target || command.target === config.botUsername.toLowerCase()) &&
    ['start', 'menfes', 'menu', 'bantuan', 'aturan', 'batal'].includes(command.name);
  const startsWithMention = message.text
    .trim()
    .toLowerCase()
    .startsWith(`@${config.botUsername.toLowerCase()}`);

  // Sengaja tidak membalas di grup. Instruksi hanya ada di chat privat dan
  // tombol deep-link yang dipin admin, sehingga room tidak dipenuhi spam bot.
  if (directedToBot || startsWithMention) {
    await telegram.deleteMessage(message.chat.id, message.message_id).catch((error) => {
      log('error', 'group_command_delete_failed', { error: error.message });
    });
  }
}

async function handlePrivateCommand(ctx, message, command, fullText) {
  const { config, telegram, redis } = ctx;
  const chatId = message.chat.id;
  const userHash = hashUserId(message.from.id, config.userHashSecret);
  const payload = fullText.trim().split(/\s+/).slice(1).join(' ').toLowerCase();

  switch (command) {
    case 'start':
      if (['menfes', 'compose', 'buat'].includes(payload)) {
        await showPanel(ctx, chatId, userHash, composeText, composeKeyboard, { moveToBottom: true });
      } else {
        await showPanel(ctx, chatId, userHash, mainMenuText, mainMenuKeyboard, { moveToBottom: true });
      }
      return;
    case 'menfes':
    case 'buat':
      await showPanel(ctx, chatId, userHash, composeText, composeKeyboard, { moveToBottom: true });
      return;
    case 'menu':
      await showPanel(ctx, chatId, userHash, mainMenuText, mainMenuKeyboard, { moveToBottom: true });
      return;
    case 'aturan':
      await showPanel(ctx, chatId, userHash, rulesText, backKeyboard, { moveToBottom: true });
      return;
    case 'bantuan':
    case 'help':
      await showPanel(ctx, chatId, userHash, helpText, backKeyboard, { moveToBottom: true });
      return;
    case 'batal':
      await redis.command('DEL', draftKey(userHash));
      await showPanel(ctx, chatId, userHash, mainMenuText, mainMenuKeyboard, { moveToBottom: true });
      return;
    case 'terakhir':
    case 'mine':
      await showMine(ctx, chatId, userHash);
      return;
    case 'admin':
    case 'stats':
    case 'pending':
    case 'ban':
    case 'unban':
    case 'hide':
      await handleAdminCommand(ctx, message, command, fullText);
      return;
    default:
      await showPanel(
        ctx,
        chatId,
        userHash,
        'Perintah belum tersedia. Ketik menfesmu langsung atau pilih menu.',
        mainMenuKeyboard,
        { moveToBottom: true },
      );
  }
}

async function saveDraft(ctx, message, rawText) {
  const { config, redis } = ctx;
  const userHash = hashUserId(message.from.id, config.userHashSecret);
  const validation = validateMenfes(rawText, config);
  if (!validation.ok) {
    await showPanel(
      ctx,
      message.chat.id,
      userHash,
      `⚠️ ${escapeHtml(validation.error)}`,
      composeKeyboard,
      { moveToBottom: true },
    );
    await deletePrivateInput(ctx, message);
    return;
  }

  const draft = {
    id: createPublicId(),
    body: validation.text,
    created_at: Date.now(),
  };

  await redis.command(
    'SET',
    draftKey(userHash),
    JSON.stringify(draft),
    'EX',
    config.draftTtlSeconds,
  );

  await showPanel(
    ctx,
    message.chat.id,
    userHash,
    `🏷️ <b>Pilih kategori</b>\n<blockquote>${escapeHtml(truncate(draft.body, 300))}</blockquote>`,
    categoryKeyboard(draft.id),
    { moveToBottom: true },
  );
  await deletePrivateInput(ctx, message);
}

async function getDraft(ctx, userHash, expectedId) {
  const raw = await ctx.redis.command('GET', draftKey(userHash));
  if (!raw) return null;
  try {
    const draft = JSON.parse(raw);
    return draft.id === expectedId ? draft : null;
  } catch {
    return null;
  }
}

async function handleCallback(ctx, callback) {
  const { config, telegram } = ctx;
  const message = callback.message;
  if (!message?.chat || !callback.from || callback.from.is_bot) {
    await telegram.answerCallback(callback.id).catch(() => {});
    return;
  }

  const chatId = message.chat.id;
  const messageId = message.message_id;
  const userId = callback.from.id;
  const userHash = hashUserId(userId, config.userHashSecret);
  const data = String(callback.data || '');
  const parts = data.split(':');

  if (parts[0] === 'report') {
    await handleReport(ctx, callback, parts[1], userHash);
    return;
  }

  if (message.chat.type !== 'private') {
    await telegram.answerCallback(callback.id, 'Buka bot secara privat untuk melanjutkan.', true);
    return;
  }

  panelCache.set(userHash, {
    chatId,
    messageId,
    expiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000,
  });
  ctx.panelChatId = chatId;
  ctx.panelMessageId = messageId;
  ctx.panelUserHash = userHash;

  if (parts[0] === 'admin') {
    await handleAdminCallback(ctx, callback, parts);
    return;
  }

  if (parts[0] === 'menu') {
    const screen = {
      home: [mainMenuText, mainMenuKeyboard],
      compose: [composeText, composeKeyboard],
      rules: [rulesText, backKeyboard],
      help: [helpText, backKeyboard],
    }[parts[1]];
    if (parts[1] === 'mine') {
      await telegram.answerCallback(callback.id);
      await showMine(ctx, chatId, userHash, messageId);
      return;
    }
    if (screen) {
      await Promise.all([
        telegram.answerCallback(callback.id),
        telegram.editMessage(chatId, messageId, screen[0], screen[1]),
      ]);
      return;
    }
  }

  if (parts[0] === 'cat' || parts[0] === 'recat') {
    const category = parts[0] === 'cat' ? parts[1] : '';
    const draftId = parts[0] === 'cat' ? parts[2] : parts[1];
    const draft = await getDraft(ctx, userHash, draftId);
    if (!draft) {
      await telegram.answerCallback(callback.id, 'Draft sudah kedaluwarsa. Tulis ulang menfesmu ya.', true);
      await telegram.editMessage(chatId, messageId, composeText, composeKeyboard).catch(() => {});
      return;
    }
    if (parts[0] === 'recat') {
      await Promise.all([
        telegram.answerCallback(callback.id),
        telegram.editMessage(
          chatId,
          messageId,
          `🏷️ <b>Pilih kategori</b>\n<blockquote>${escapeHtml(truncate(draft.body, 300))}</blockquote>`,
          categoryKeyboard(draft.id),
        ),
      ]);
      return;
    }
    if (!isCategory(category)) {
      await telegram.answerCallback(callback.id, 'Kategori tidak valid.', true);
      return;
    }
    await Promise.all([
      telegram.answerCallback(callback.id),
      telegram.editMessage(
        chatId,
        messageId,
        `👀 <b>Pratinjau</b>\n\n${formatMenfes(category, draft.body, config.botUsername)}`,
        previewKeyboard(category, draft.id),
      ),
    ]);
    return;
  }

  if (parts[0] === 'rewrite' || parts[0] === 'cancel') {
    await ctx.redis.command('DEL', draftKey(userHash));
    await Promise.all([
      telegram.answerCallback(callback.id, parts[0] === 'cancel' ? 'Draft dibatalkan.' : ''),
      telegram.editMessage(
        chatId,
        messageId,
        parts[0] === 'cancel' ? mainMenuText : composeText,
        parts[0] === 'cancel' ? mainMenuKeyboard : composeKeyboard,
      ),
    ]);
    return;
  }

  if (parts[0] === 'send') {
    await submitMenfes(ctx, callback, parts[1], parts[2], userHash);
    return;
  }

  if (parts[0] === 'delete') {
    await deleteOwnMenfes(ctx, callback, parts[1], userHash);
    return;
  }

  await telegram.answerCallback(callback.id, 'Tombol ini sudah tidak berlaku.', true);
}

async function restoreDraftAndQuota(ctx, userHash, draft, oldQuotaRaw) {
  const commands = [
    ['SET', draftKey(userHash), JSON.stringify(draft), 'EX', ctx.config.draftTtlSeconds],
  ];
  if (oldQuotaRaw) commands.push(['SET', quotaKey(userHash), oldQuotaRaw, 'EX', 172800]);
  else commands.push(['DEL', quotaKey(userHash)]);
  await ctx.redis.pipeline(commands);
}

async function submitMenfes(ctx, callback, category, draftId, userHash) {
  const { config, telegram, redis, supabase } = ctx;
  const chatId = callback.message.chat.id;
  const messageId = callback.message.message_id;

  if (!isCategory(category) || !draftId) {
    await telegram.answerCallback(callback.id, 'Draft tidak valid.', true);
    return;
  }

  await telegram.answerCallback(callback.id, 'Memproses menfesmu…');

  const result = await redis.evalScript(
    CONSUME_DRAFT_SCRIPT,
    [draftKey(userHash), quotaKey(userHash)],
    [
      draftId,
      Math.floor(Date.now() / 1000),
      config.cooldownSeconds,
      config.dailyLimit,
      todayInTimezone(config.timezone),
    ],
  );

  const status = Array.isArray(result) ? result[0] : '';
  if (status === 'missing' || status === 'stale') {
    await telegram.editMessage(
      chatId,
      messageId,
      '⏰ Draft sudah kedaluwarsa atau sudah diproses. Tulis menfes baru ya.',
      composeKeyboard,
    );
    return;
  }
  if (status === 'cooldown') {
    const seconds = Number(result[1] || config.cooldownSeconds);
    const minutes = Math.floor(seconds / 60);
    const rest = seconds % 60;
    await telegram.editMessage(
      chatId,
      messageId,
      `⏳ Kamu baru saja mengirim menfes. Coba lagi dalam ${minutes > 0 ? `${minutes} menit ` : ''}${rest} detik.\n\nDraftmu masih aman selama belum kedaluwarsa.`,
      previewKeyboard(category, draftId),
    );
    return;
  }
  if (status === 'daily_limit') {
    await telegram.editMessage(
      chatId,
      messageId,
      `🌙 Batas ${config.dailyLimit} menfes hari ini sudah tercapai. Kamu bisa mengirim lagi besok.`,
      mainMenuKeyboard,
    );
    return;
  }
  if (status === 'banned') {
    await telegram.editMessage(
      chatId,
      messageId,
      '⛔ Akunmu sedang diblokir dari layanan menfes karena pelanggaran aturan.',
      mainMenuKeyboard,
    );
    return;
  }
  if (status !== 'ok') throw new Error(`Status konsumsi draft tidak dikenal: ${status}`);

  const draft = JSON.parse(result[1]);
  const oldQuotaRaw = result[2] || '';
  const validation = validateMenfes(draft.body, config);
  if (!validation.ok) {
    await telegram.editMessage(chatId, messageId, `⚠️ ${escapeHtml(validation.error)}`, composeKeyboard);
    return;
  }

  let created;
  try {
    created = await supabase.rpc('create_menfes', {
      p_public_id: draft.id,
      p_sender_hash: userHash,
      p_encrypted_chat_id: encryptText(callback.from.id, config.encryptionKey),
      p_category: category,
      p_body: validation.text,
      p_body_hash: hashBody(normalizedForHash(validation.text), config.userHashSecret),
      p_moderation_mode: config.moderationMode,
      p_trusted_after_approved: config.trustedAfterApproved,
    });
  } catch (error) {
    await restoreDraftAndQuota(ctx, userHash, draft, oldQuotaRaw).catch(() => {});
    throw error;
  }

  if (created?.decision === 'duplicate') {
    await restoreDraftAndQuota(ctx, userHash, draft, oldQuotaRaw);
    await telegram.editMessage(
      chatId,
      messageId,
      '♻️ Menfes yang sama sudah pernah diterbitkan hari ini. Ubah sedikit isi pesanmu agar tidak dianggap duplikat.',
      previewKeyboard(category, draft.id),
    );
    return;
  }
  if (created?.decision === 'banned') {
    if (oldQuotaRaw) {
      await redis.command('SET', quotaKey(userHash), oldQuotaRaw, 'EX', 172800).catch(() => {});
    }
    await telegram.editMessage(
      chatId,
      messageId,
      '⛔ Akunmu sedang diblokir dari layanan menfes karena pelanggaran aturan.',
      mainMenuKeyboard,
    );
    return;
  }
  if (created?.decision === 'approval') {
    await notifyAdminPending(ctx, draft.id, category, validation.text).catch((error) => {
      log('error', 'admin_pending_notify_failed', { public_id: draft.id, error: error.message });
    });
    await telegram.editMessage(
      chatId,
      messageId,
      '⏳ <b>Masuk antrean moderasi.</b>\nKamu akan diberi tahu setelah ditinjau.',
      publishedKeyboard('', null, draft.id),
    );
    return;
  }
  if (created?.decision !== 'publish') {
    await restoreDraftAndQuota(ctx, userHash, draft, oldQuotaRaw).catch(() => {});
    throw new Error(`Keputusan pembuatan menfes tidak dikenal: ${created?.decision || 'kosong'}`);
  }

  await publishMenfes(ctx, {
    publicId: draft.id,
    category,
    body: validation.text,
    userChatId: chatId,
    userMessageId: messageId,
    draft,
    userHash,
    oldQuotaRaw,
  });
}

async function publishMenfes(ctx, options) {
  const { config, telegram, supabase } = ctx;
  let channelMessage;
  try {
    channelMessage = await telegram.sendMessage(
      config.channelId,
      formatMenfes(options.category, options.body, config.botUsername),
      channelKeyboard(config.botUsername, options.publicId),
    );
  } catch (error) {
    await supabase.rpc('mark_menfes_failed', { p_public_id: options.publicId }).catch(() => {});
    if (options.draft && options.userHash) {
      await restoreDraftAndQuota(ctx, options.userHash, options.draft, options.oldQuotaRaw).catch(() => {});
      await telegram.editMessage(
        options.userChatId,
        options.userMessageId,
        '⚠️ Menfes belum berhasil diterbitkan karena gangguan sesaat. Draftmu sudah dipulihkan, silakan coba kirim lagi.',
        previewKeyboard(options.category, options.publicId),
      );
      return null;
    }
    throw error;
  }

  await supabase
    .rpc('mark_menfes_published', {
      p_public_id: options.publicId,
      p_telegram_chat_id: channelMessage.chat.id,
      p_telegram_message_id: channelMessage.message_id,
    })
    .catch((error) => {
      log('error', 'mark_published_failed', {
        public_id: options.publicId,
        error: error.message,
      });
    });

  if (options.userChatId && options.userMessageId) {
    await telegram.editMessage(
      options.userChatId,
      options.userMessageId,
      '✅ <b>Menfesmu sudah terbit.</b>',
      publishedKeyboard(config.channelUsername, channelMessage.message_id, options.publicId),
    );
  }
  return channelMessage;
}

async function notifyAdminPending(ctx, publicId, category, body) {
  const { config, telegram } = ctx;
  if (!config.adminChatId) {
    log('error', 'admin_chat_missing_for_approval', { public_id: publicId });
    return;
  }
  await telegram.sendMessage(
    config.adminChatId,
    `🕵️ <b>Menfes menunggu moderasi</b>\nID: <code>${escapeHtml(publicId)}</code>\n\n${formatMenfes(category, body, config.botUsername)}`,
    adminModerationKeyboard(publicId),
  );
}

async function showMine(ctx, chatId, userHash, editMessageId = null) {
  const { telegram, supabase } = ctx;
  const query = new URLSearchParams({
    select: 'public_id,category,status,telegram_message_id,created_at',
    sender_hash: `eq.${userHash}`,
    order: 'created_at.desc',
    limit: '5',
  });
  const rows = await supabase.select('menfess', query.toString());
  if (!Array.isArray(rows) || rows.length === 0) {
    const text = 'Kamu belum pernah mengirim menfes.';
    if (editMessageId) await telegram.editMessage(chatId, editMessageId, text, backKeyboard);
    else await showPanel(ctx, chatId, userHash, text, backKeyboard, { moveToBottom: true });
    return;
  }

  const lines = rows.map((row, index) => {
    const category = CATEGORIES[row.category]?.label || row.category;
    return `${index + 1}. ${statusLabel(row.status)} · ${category} · <code>${escapeHtml(row.public_id)}</code>`;
  });
  const keyboardRows = rows
    .filter((row) => ['published', 'pending', 'publishing'].includes(row.status))
    .map((row) => [
      {
        text: `🗑️ Hapus ${row.public_id}`,
        callback_data: `delete:${row.public_id}`,
      },
    ]);
  keyboardRows.push([{ text: '⬅️ Menu', callback_data: 'menu:home' }]);

  const text = `🕘 <b>Menfes terakhirmu</b>\n\n${lines.join('\n\n')}`;
  if (editMessageId) {
    await telegram.editMessage(chatId, editMessageId, text, { inline_keyboard: keyboardRows });
  } else {
    await showPanel(ctx, chatId, userHash, text, { inline_keyboard: keyboardRows }, { moveToBottom: true });
  }
}

async function deleteOwnMenfes(ctx, callback, publicId, userHash) {
  const { telegram, supabase } = ctx;
  const result = await supabase.rpc('delete_own_menfes', {
    p_public_id: publicId,
    p_sender_hash: userHash,
  });

  if (!result?.ok) {
    await telegram.answerCallback(callback.id, 'Menfes tidak ditemukan atau bukan milikmu.', true);
    return;
  }

  if (result.telegram_chat_id && result.telegram_message_id) {
    await telegram
      .deleteMessage(result.telegram_chat_id, result.telegram_message_id)
      .catch((error) => log('error', 'delete_channel_message_failed', { public_id: publicId, error: error.message }));
  }

  await Promise.all([
    telegram.answerCallback(callback.id, 'Menfes dihapus.'),
    telegram.editMessage(
      callback.message.chat.id,
      callback.message.message_id,
      '🗑️ <b>Menfesmu sudah dihapus.</b>',
      backKeyboard,
    ),
  ]);
}

async function handleReport(ctx, callback, publicId, reporterHash) {
  const { config, telegram, supabase } = ctx;
  if (!publicId) {
    await telegram.answerCallback(callback.id, 'Laporan tidak valid.', true);
    return;
  }

  const result = await supabase.rpc('report_menfes', {
    p_public_id: publicId,
    p_reporter_hash: reporterHash,
    p_hide_threshold: config.reportHideThreshold,
  });

  if (!result?.ok) {
    await telegram.answerCallback(callback.id, 'Menfes ini sudah tidak tersedia.', true);
    return;
  }
  if (result.already_reported) {
    await telegram.answerCallback(callback.id, 'Kamu sudah melaporkan menfes ini.', true);
    return;
  }

  await telegram.answerCallback(callback.id, 'Terima kasih, laporanmu diterima.');

  if (result.should_hide && result.telegram_chat_id && result.telegram_message_id) {
    await telegram
      .deleteMessage(result.telegram_chat_id, result.telegram_message_id)
      .catch((error) => log('error', 'hide_reported_message_failed', { public_id: publicId, error: error.message }));
    if (config.adminChatId) {
      await telegram
        .sendMessage(
          config.adminChatId,
          `🚩 Menfes <code>${escapeHtml(publicId)}</code> disembunyikan otomatis setelah ${result.report_count} laporan. Gunakan /ban ${escapeHtml(publicId)} bila pengirim perlu diblokir.`,
        )
        .catch(() => {});
    }
  }
}

function isAdmin(ctx, userId) {
  return ctx.config.adminIds.has(String(userId));
}

async function handleAdminCommand(ctx, message, command, fullText) {
  const { config, telegram, supabase } = ctx;
  const userHash = hashUserId(message.from.id, config.userHashSecret);
  if (!isAdmin(ctx, message.from.id)) {
    await showPanel(ctx, message.chat.id, userHash, 'Menu ini hanya untuk admin.', mainMenuKeyboard, { moveToBottom: true });
    return;
  }

  const arg = fullText.trim().split(/\s+/)[1] || '';
  if (command === 'admin') {
    await showPanel(
      ctx,
      message.chat.id,
      userHash,
      `🛠️ <b>Panel Admin</b>\n\n/stats — statistik ringkas\n/pending — antrean moderasi\n/ban ID_MENFES — blokir pengirim\n/unban HASH_PENGIRIM — buka blokir\n/hide ID_MENFES — sembunyikan menfes`,
      mainMenuKeyboard,
      { moveToBottom: true },
    );
    return;
  }
  if (command === 'stats') {
    const stats = await supabase.rpc('menfes_stats', {});
    await showPanel(
      ctx,
      message.chat.id,
      userHash,
      `📊 <b>Statistik Menfes</b>\n\nHari ini: ${stats?.today ?? 0}\nMenunggu moderasi: ${stats?.pending ?? 0}\nTotal terbit: ${stats?.published ?? 0}\nTotal laporan: ${stats?.reports ?? 0}\nPengirim diblokir: ${stats?.banned ?? 0}`,
      mainMenuKeyboard,
      { moveToBottom: true },
    );
    return;
  }
  if (command === 'pending') {
    const query = new URLSearchParams({
      select: 'public_id,category,body,created_at',
      status: 'eq.pending',
      order: 'created_at.asc',
      limit: '5',
    });
    const rows = await supabase.select('menfess', query.toString());
    if (!rows?.length) {
      await showPanel(ctx, message.chat.id, userHash, 'Tidak ada menfes yang menunggu moderasi.', mainMenuKeyboard, { moveToBottom: true });
      return;
    }
    for (const row of rows) {
      await telegram.sendMessage(
        message.chat.id,
        `🕵️ <b>Menunggu moderasi</b>\nID: <code>${escapeHtml(row.public_id)}</code>\n\n${formatMenfes(row.category, row.body, config.botUsername)}`,
        adminModerationKeyboard(row.public_id),
      );
    }
    return;
  }
  if (!arg) {
    await showPanel(ctx, message.chat.id, userHash, `Format: /${command} ARGUMEN`, mainMenuKeyboard, { moveToBottom: true });
    return;
  }
  if (command === 'ban') {
    const result = await banByPublicId(ctx, arg);
    await showPanel(
      ctx,
      message.chat.id,
      userHash,
      result?.ok
        ? `⛔ Pengirim diblokir. Hash untuk membuka blokir:\n<code>${escapeHtml(result.sender_hash)}</code>`
        : 'Menfes tidak ditemukan.',
      mainMenuKeyboard,
      { moveToBottom: true },
    );
    return;
  }
  if (command === 'unban') {
    const result = await supabase.rpc('unban_sender', { p_sender_hash: arg });
    if (result?.ok) await setRedisBan(ctx, arg, false);
    await showPanel(
      ctx,
      message.chat.id,
      userHash,
      result?.ok ? '✅ Blokir pengirim dibuka.' : 'Pengirim tidak ditemukan.',
      mainMenuKeyboard,
      { moveToBottom: true },
    );
    return;
  }
  if (command === 'hide') {
    const result = await supabase.rpc('admin_transition_menfes', {
      p_public_id: arg,
      p_action: 'hide',
    });
    if (result?.ok && result.telegram_chat_id && result.telegram_message_id) {
      await telegram.deleteMessage(result.telegram_chat_id, result.telegram_message_id).catch(() => {});
    }
    await showPanel(
      ctx,
      message.chat.id,
      userHash,
      result?.ok ? '🙈 Menfes disembunyikan.' : 'Menfes tidak ditemukan atau statusnya tidak dapat diubah.',
      mainMenuKeyboard,
      { moveToBottom: true },
    );
  }
}

async function setRedisBan(ctx, senderHash, banned) {
  const key = quotaKey(senderHash);
  const raw = await ctx.redis.command('GET', key);
  let quota = {};
  if (raw) {
    try {
      quota = JSON.parse(raw);
    } catch {
      quota = {};
    }
  }
  if (banned) quota.banned = true;
  else delete quota.banned;
  await ctx.redis.command('SET', key, JSON.stringify(quota), 'EX', banned ? 31536000 : 172800);
}

async function banByPublicId(ctx, publicId) {
  const result = await ctx.supabase.rpc('ban_sender_by_public_id', {
    p_public_id: publicId,
  });
  if (result?.ok) {
    await setRedisBan(ctx, result.sender_hash, true);
    if (result.telegram_chat_id && result.telegram_message_id) {
      await ctx.telegram
        .deleteMessage(result.telegram_chat_id, result.telegram_message_id)
        .catch(() => {});
    }
  }
  return result;
}

async function notifySender(ctx, encryptedChatId, text, keyboard = backKeyboard) {
  if (!encryptedChatId) return;
  try {
    const chatId = decryptText(encryptedChatId, ctx.config.encryptionKey);
    const userHash = hashUserId(chatId, ctx.config.userHashSecret);
    await showPanel(ctx, chatId, userHash, text, keyboard, { moveToBottom: true });
  } catch (error) {
    log('error', 'notify_sender_failed', { error: error.message });
  }
}

async function handleAdminCallback(ctx, callback, parts) {
  const { config, telegram, supabase } = ctx;
  if (!isAdmin(ctx, callback.from.id)) {
    await telegram.answerCallback(callback.id, 'Hanya admin yang dapat melakukan ini.', true);
    return;
  }

  const action = parts[1];
  const publicId = parts[2];
  const chatId = callback.message.chat.id;
  const messageId = callback.message.message_id;

  if (action === 'ban') {
    const result = await banByPublicId(ctx, publicId);
    await Promise.all([
      telegram.answerCallback(callback.id, result?.ok ? 'Pengirim diblokir.' : 'Tidak ditemukan.', !result?.ok),
      telegram.editMessage(
        chatId,
        messageId,
        result?.ok
          ? `⛔ Pengirim menfes <code>${escapeHtml(publicId)}</code> diblokir.\nHash: <code>${escapeHtml(result.sender_hash)}</code>`
          : 'Menfes tidak ditemukan.',
      ),
    ]);
    return;
  }

  if (action === 'reject') {
    const result = await supabase.rpc('admin_transition_menfes', {
      p_public_id: publicId,
      p_action: 'reject',
    });
    await Promise.all([
      telegram.answerCallback(callback.id, result?.ok ? 'Menfes ditolak.' : 'Status sudah berubah.', !result?.ok),
      telegram.editMessage(
        chatId,
        messageId,
        result?.ok
          ? `❌ Menfes <code>${escapeHtml(publicId)}</code> ditolak.`
          : 'Menfes tidak dapat ditolak karena statusnya sudah berubah.',
      ),
    ]);
    if (result?.ok) {
      await notifySender(
        ctx,
        result.encrypted_chat_id,
        '❌ Menfesmu belum dapat diterbitkan karena tidak lolos moderasi. Kamu dapat menulis ulang dengan mengikuti aturan komunitas.',
      );
    }
    return;
  }

  if (action === 'approve') {
    await telegram.answerCallback(callback.id, 'Menerbitkan menfes…');
    const result = await supabase.rpc('admin_transition_menfes', {
      p_public_id: publicId,
      p_action: 'approve',
    });
    if (!result?.ok) {
      await telegram.editMessage(chatId, messageId, 'Menfes tidak dapat disetujui karena statusnya sudah berubah.');
      return;
    }

    try {
      const channelMessage = await publishMenfes(ctx, {
        publicId,
        category: result.category,
        body: result.body,
      });
      await telegram.editMessage(
        chatId,
        messageId,
        `✅ Menfes <code>${escapeHtml(publicId)}</code> disetujui dan diterbitkan.`,
      );
      await notifySender(
        ctx,
        result.encrypted_chat_id,
        '✅ <b>Menfesmu sudah terbit.</b>',
        publishedKeyboard(config.channelUsername, channelMessage?.message_id, publicId),
      );
    } catch (error) {
      await supabase
        .rpc('admin_transition_menfes', { p_public_id: publicId, p_action: 'reset' })
        .catch(() => {});
      await telegram.editMessage(
        chatId,
        messageId,
        `⚠️ Gagal menerbitkan menfes <code>${escapeHtml(publicId)}</code>. Status dikembalikan ke antrean moderasi.`,
        adminModerationKeyboard(publicId),
      );
      log('error', 'admin_approve_publish_failed', { public_id: publicId, error: error.message });
    }
    return;
  }

  await telegram.answerCallback(callback.id, 'Aksi admin tidak dikenal.', true);
}
