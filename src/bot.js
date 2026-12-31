import { getConfig, todayInTimezone } from './config.js';
import {
  createPublicId,
  decryptText,
  encryptText,
  hashBody,
  hashUserId,
} from './crypto.js';
import { CONSUME_DRAFT_SCRIPT, RedisClient, draftKey, quotaKey } from './redis.js';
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

  try {
    if (update?.callback_query) {
      await handleCallback(ctx, update.callback_query);
    } else if (update?.message) {
      await handleMessage(ctx, update.message);
    }
  } catch (error) {
    log('error', 'update_failed', {
      update_id: ctx.updateId,
      error: error.message,
      code: error.code || null,
    });
    await notifyAdminError(ctx, error).catch(() => {});
    const chat = update?.message?.chat || update?.callback_query?.message?.chat;
    if (chat?.type === 'private') {
      await telegram
        .sendMessage(
          chat.id,
          '⚠️ Maaf, ada gangguan sesaat. Coba lagi sebentar lagi ya.',
          backKeyboard,
        )
        .catch(() => {});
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
    return;
  }

  if (!text) {
    await telegram.sendMessage(
      message.chat.id,
      'Untuk saat ini menfes hanya mendukung teks. Tulis pesanmu dalam satu pesan teks ya.',
      composeKeyboard,
    );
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
        await telegram.sendMessage(chatId, composeText, composeKeyboard);
      } else {
        await telegram.sendMessage(chatId, mainMenuText, mainMenuKeyboard);
      }
      return;
    case 'menfes':
    case 'buat':
      await telegram.sendMessage(chatId, composeText, composeKeyboard);
      return;
    case 'menu':
      await telegram.sendMessage(chatId, mainMenuText, mainMenuKeyboard);
      return;
    case 'aturan':
      await telegram.sendMessage(chatId, rulesText, backKeyboard);
      return;
    case 'bantuan':
    case 'help':
      await telegram.sendMessage(chatId, helpText, backKeyboard);
      return;
    case 'batal':
      await redis.command('DEL', draftKey(userHash));
      await telegram.sendMessage(chatId, 'Draft dibatalkan.\n\n' + mainMenuText, mainMenuKeyboard);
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
      await telegram.sendMessage(
        chatId,
        'Perintah itu belum tersedia. Gunakan menu di bawah atau langsung ketik menfesmu.',
        mainMenuKeyboard,
      );
  }
}

async function saveDraft(ctx, message, rawText) {
  const { config, telegram, redis } = ctx;
  const validation = validateMenfes(rawText, config);
  if (!validation.ok) {
    await telegram.sendMessage(message.chat.id, `⚠️ ${escapeHtml(validation.error)}`, composeKeyboard);
    return;
  }

  const userHash = hashUserId(message.from.id, config.userHashSecret);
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

  await telegram.sendMessage(
    message.chat.id,
    `📝 <b>Draft tersimpan.</b>\n\n<blockquote>${escapeHtml(truncate(draft.body, 500))}</blockquote>\n\nPilih kategori yang paling sesuai:`,
    categoryKeyboard(draft.id),
  );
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
          `📝 <b>Pilih kategori baru.</b>\n\n<blockquote>${escapeHtml(truncate(draft.body, 500))}</blockquote>`,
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
        `👀 <b>Pratinjau menfes</b>\n\n${formatMenfes(category, draft.body)}\n\nPastikan tidak ada data pribadi atau kata yang akan kamu sesali.`,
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
      '⏳ <b>Menfesmu masuk antrean moderasi.</b>\n\nBiasanya ini berlaku untuk pengirim baru atau saat mode persetujuan aktif. Kamu akan menerima pemberitahuan setelah ditinjau.',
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
      formatMenfes(options.category, options.body),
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
      '✅ <b>Menfesmu sudah terbit secara anonim.</b>',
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
    `🕵️ <b>Menfes menunggu moderasi</b>\nID: <code>${escapeHtml(publicId)}</code>\n\n${formatMenfes(category, body)}`,
    adminModerationKeyboard(publicId),
  );
}

async function showMine(ctx, chatId, userHash, editMessageId = null) {
  const { telegram, supabase } = ctx;
  const query = new URLSearchParams({
    select: 'public_id,category,body,status,telegram_message_id,created_at',
    sender_hash: `eq.${userHash}`,
    order: 'created_at.desc',
    limit: '5',
  });
  const rows = await supabase.select('menfess', query.toString());
  if (!Array.isArray(rows) || rows.length === 0) {
    const text = 'Kamu belum pernah mengirim menfes.';
    if (editMessageId) await telegram.editMessage(chatId, editMessageId, text, backKeyboard);
    else await telegram.sendMessage(chatId, text, backKeyboard);
    return;
  }

  const lines = rows.map((row, index) => {
    const category = CATEGORIES[row.category]?.label || row.category;
    return `${index + 1}. ${statusLabel(row.status)} · ${category}\n<blockquote>${escapeHtml(truncate(row.body, 160))}</blockquote>`;
  });
  const keyboardRows = rows
    .filter((row) => ['published', 'pending', 'publishing'].includes(row.status))
    .map((row) => [
      {
        text: `🗑️ Hapus ${row.public_id}`,
        callback_data: `delete:${row.public_id}`,
      },
    ]);
  keyboardRows.push([{ text: '⬅️ Menu Utama', callback_data: 'menu:home' }]);

  const text = `🕘 <b>Menfes terakhirmu</b>\n\n${lines.join('\n\n')}`;
  if (editMessageId) {
    await telegram.editMessage(chatId, editMessageId, text, { inline_keyboard: keyboardRows });
  } else {
    await telegram.sendMessage(chatId, text, { inline_keyboard: keyboardRows });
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
  if (!isAdmin(ctx, message.from.id)) {
    await telegram.sendMessage(message.chat.id, 'Menu ini hanya untuk admin.', mainMenuKeyboard);
    return;
  }

  const arg = fullText.trim().split(/\s+/)[1] || '';
  if (command === 'admin') {
    await telegram.sendMessage(
      message.chat.id,
      `🛠️ <b>Panel Admin</b>\n\n/stats — statistik ringkas\n/pending — antrean moderasi\n/ban ID_MENFES — blokir pengirim\n/unban HASH_PENGIRIM — buka blokir\n/hide ID_MENFES — sembunyikan menfes`,
      mainMenuKeyboard,
    );
    return;
  }
  if (command === 'stats') {
    const stats = await supabase.rpc('menfes_stats', {});
    await telegram.sendMessage(
      message.chat.id,
      `📊 <b>Statistik Menfes</b>\n\nHari ini: ${stats?.today ?? 0}\nMenunggu moderasi: ${stats?.pending ?? 0}\nTotal terbit: ${stats?.published ?? 0}\nTotal laporan: ${stats?.reports ?? 0}\nPengirim diblokir: ${stats?.banned ?? 0}`,
      mainMenuKeyboard,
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
      await telegram.sendMessage(message.chat.id, 'Tidak ada menfes yang menunggu moderasi.', mainMenuKeyboard);
      return;
    }
    for (const row of rows) {
      await telegram.sendMessage(
        message.chat.id,
        `🕵️ <b>Menunggu moderasi</b>\nID: <code>${escapeHtml(row.public_id)}</code>\n\n${formatMenfes(row.category, row.body)}`,
        adminModerationKeyboard(row.public_id),
      );
    }
    return;
  }
  if (!arg) {
    await telegram.sendMessage(message.chat.id, `Format: /${command} ARGUMEN`, mainMenuKeyboard);
    return;
  }
  if (command === 'ban') {
    const result = await banByPublicId(ctx, arg);
    await telegram.sendMessage(
      message.chat.id,
      result?.ok
        ? `⛔ Pengirim diblokir. Hash untuk membuka blokir:\n<code>${escapeHtml(result.sender_hash)}</code>`
        : 'Menfes tidak ditemukan.',
      mainMenuKeyboard,
    );
    return;
  }
  if (command === 'unban') {
    const result = await supabase.rpc('unban_sender', { p_sender_hash: arg });
    if (result?.ok) await setRedisBan(ctx, arg, false);
    await telegram.sendMessage(
      message.chat.id,
      result?.ok ? '✅ Blokir pengirim dibuka.' : 'Pengirim tidak ditemukan.',
      mainMenuKeyboard,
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
    await telegram.sendMessage(
      message.chat.id,
      result?.ok ? '🙈 Menfes disembunyikan.' : 'Menfes tidak ditemukan atau statusnya tidak dapat diubah.',
      mainMenuKeyboard,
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
    await ctx.telegram.sendMessage(chatId, text, keyboard);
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
        '✅ <b>Menfesmu sudah disetujui dan terbit secara anonim.</b>',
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
