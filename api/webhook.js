import crypto from "node:crypto";
import { Bot, InlineKeyboard, webhookCallback } from "grammy";
import { createClient } from "@supabase/supabase-js";
import { Redis } from "@upstash/redis";

// 1. Validasi Environment Variables saat Cold Start
const REQUIRED_ENVS = [
  "BOT_TOKEN",
  "CHANNEL_ID",
  "SECRET_SALT",
  "WEBHOOK_SECRET",
  "SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
  "UPSTASH_REDIS_REST_URL",
  "UPSTASH_REDIS_REST_TOKEN",
];

const missingEnvs = REQUIRED_ENVS.filter((key) => !process.env[key]);
if (missingEnvs.length > 0) {
  throw new Error(
    `Missing required environment variables: ${missingEnvs.join(", ")}`
  );
}

const {
  BOT_TOKEN,
  CHANNEL_ID,
  SECRET_SALT,
  WEBHOOK_SECRET,
  SUPABASE_URL,
  SUPABASE_SERVICE_ROLE_KEY,
  UPSTASH_REDIS_REST_URL,
  UPSTASH_REDIS_REST_TOKEN,
} = process.env;

// 2. Inisialisasi Klien (Reuse lintas warm invocation di Vercel)
const bot = new Bot(BOT_TOKEN);

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const redis = new Redis({
  url: UPSTASH_REDIS_REST_URL,
  token: UPSTASH_REDIS_REST_TOKEN,
});

// 3. Enkripsi Simetris Deterministik (AES-256-CBC + Static IV)
const ENC_KEY = crypto.scryptSync(SECRET_SALT, "menfess-static-salt-v1", 32);
const STATIC_IV = Buffer.alloc(16, 0);

function encryptId(telegramId) {
  const cipher = crypto.createCipheriv("aes-256-cbc", ENC_KEY, STATIC_IV);
  let encrypted = cipher.update(String(telegramId), "utf8", "hex");
  encrypted += cipher.final("hex");
  return encrypted;
}

function decryptId(encryptedHex) {
  const decipher = crypto.createDecipheriv("aes-256-cbc", ENC_KEY, STATIC_IV);
  let decrypted = decipher.update(encryptedHex, "hex", "utf8");
  decrypted += decipher.final("utf8");
  return decrypted;
}

// 4. Utilitas Keamanan HTML & Generator Alias
function escapeHtml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const ANIMALS = [
  "Rubah",
  "Serigala",
  "Elang",
  "Kucing",
  "Burung Hantu",
  "Harimau",
  "Panda",
  "Lumba-lumba",
  "Rusa",
  "Beruang",
  "Kelinci",
  "Kupu-kupu",
  "Naga",
  "Singa",
  "Angsa",
];

const TRAITS = [
  "Perak",
  "Emas",
  "Senja",
  "Biru",
  "Misterius",
  "Cepat",
  "Tenang",
  "Bintang",
  "Putih",
  "Bayangan",
  "Fajar",
  "Kristal",
  "Samudra",
  "Angin",
  "Hutan",
];

function generateRandomAlias() {
  const animal = ANIMALS[crypto.randomInt(0, ANIMALS.length)];
  const trait = TRAITS[crypto.randomInt(0, TRAITS.length)];
  return `${animal} ${trait}`;
}

// 5. Konstanta TTL Redis
const TTL_CACHE_24H = 86400; // 24 jam
const TTL_ROUTE_7D = 604800; // 7 hari
const TTL_RATE_LIMIT = 60; // 60 detik

// 6. Helper Cache-Aside & Self-Healing
async function getMenfess(menfessId) {
  const cacheKey = `m:${menfessId}`;
  const cached = await redis.get(cacheKey);
  if (cached) {
    return typeof cached === "string" ? JSON.parse(cached) : cached;
  }

  const { data, error } = await supabase
    .from("menfess")
    .select("id, channel_msg_id, sender_enc, status, created_at")
    .eq("id", menfessId)
    .maybeSingle();

  if (error) throw error;
  if (!data) return null;

  await redis.set(cacheKey, data, { ex: TTL_CACHE_24H });
  return data;
}

async function getTicket(ticketId) {
  const cacheKey = `t:${ticketId}`;
  const cached = await redis.get(cacheKey);
  if (cached) {
    return typeof cached === "string" ? JSON.parse(cached) : cached;
  }

  const { data, error } = await supabase
    .from("tickets")
    .select(
      "ticket_id, menfess_id, sender_enc, replier_enc, alias_name, is_blocked, created_at"
    )
    .eq("ticket_id", ticketId)
    .maybeSingle();

  if (error) throw error;
  if (!data) return null;

  await redis.set(cacheKey, data, { ex: TTL_CACHE_24H });
  return data;
}

// 7. Global Error Handler agar Telegram tidak retry loop saat terjadi error tak terduga
bot.catch((err) => {
  console.error("Unhandled Grammy error:", err.error || err);
});

// 8. Early Drop Middleware (Hanya proses private chat dengan teks atau callback data)
bot.use(async (ctx, next) => {
  if (ctx.chat?.type !== "private") return;
  if (!ctx.message?.text && !ctx.callbackQuery?.data) return;
  await next();
});

// 9. Command /start & Deep Link Balasan Privat (/start r_<menfess_id>)
bot.command("start", async (ctx) => {
  const payload = ctx.match?.trim();

  if (!payload || !payload.startsWith("r_")) {
    await ctx.reply(
      "👋 <b>Selamat datang di Menfess Bot!</b>\n\n" +
        "Kirimkan teks pesanmu langsung di sini (10–3.500 karakter) untuk mengirim menfess secara anonim ke channel.\n\n" +
        "Untuk membalas menfess seseorang secara privat, klik tombol <b>Balas Anonim</b> yang ada di channel.",
      { parse_mode: "HTML" }
    );
    return;
  }

  const rawId = payload.slice(2);
  const menfessId = Number.parseInt(rawId, 10);
  if (
    !Number.isInteger(menfessId) ||
    menfessId <= 0 ||
    String(menfessId) !== rawId
  ) {
    await ctx.reply("❌ Tautan menfess tidak valid.", { parse_mode: "HTML" });
    return;
  }

  try {
    const menfess = await getMenfess(menfessId);
    if (!menfess) {
      await ctx.reply("❌ Menfess tidak ditemukan.", { parse_mode: "HTML" });
      return;
    }

    if (menfess.status !== "ACTIVE") {
      await ctx.reply(
        "🔒 Pembuat menfess ini telah menutup balasan privat.",
        { parse_mode: "HTML" }
      );
      return;
    }

    const replierEnc = encryptId(ctx.from.id);
    if (replierEnc === menfess.sender_enc) {
      await ctx.reply(
        "⚠️ Kamu tidak dapat membalas menfess milikmu sendiri.",
        { parse_mode: "HTML" }
      );
      return;
    }

    // 1 Round-Trip Atomik ke Supabase via RPC (aman dari race condition)
    const { data: ticketRows, error: rpcError } = await supabase.rpc(
      "get_or_create_ticket",
      {
        p_ticket_id: `T${menfessId}-${crypto.randomBytes(3).toString("hex")}`,
        p_menfess_id: menfessId,
        p_sender_enc: menfess.sender_enc,
        p_replier_enc: replierEnc,
        p_alias_name: generateRandomAlias(),
      }
    );

    if (rpcError) throw rpcError;
    const ticket = ticketRows?.[0];
    if (!ticket) {
      throw new Error("Failed to resolve ticket from get_or_create_ticket");
    }

    if (ticket.is_blocked) {
      await ctx.reply(
        "🚫 Kamu telah diblokir dari percakapan menfess ini.",
        { parse_mode: "HTML" }
      );
      return;
    }

    const safeAlias = escapeHtml(ticket.alias_name);
    const promptMsg = await ctx.reply(
      `💬 <b>Sesi Balasan Privat (#M${menfessId})</b>\n` +
        `Alias kamu: <b>${safeAlias}</b>\n\n` +
        `Silakan <b>Reply (Balas)</b> gelembung pesan ini untuk mengirim pesan anonim ke pembuat menfess.`,
      { parse_mode: "HTML" }
    );

    // 1 Round-Trip HTTP ke Redis via Pipeline untuk simpan cache tiket + rute balasan
    const pipe = redis.pipeline();
    pipe.set(`t:${ticket.ticket_id}`, ticket, { ex: TTL_CACHE_24H });
    pipe.set(`route:${promptMsg.message_id}`, ticket.ticket_id, {
      ex: TTL_ROUTE_7D,
    });
    await pipe.exec();
  } catch (err) {
    console.error("Error /start deep link:", err);
    await ctx.reply(
      "⚠️ Terjadi kesalahan saat membuka sesi balasan. Coba lagi nanti.",
      { parse_mode: "HTML" }
    );
  }
});

// 10. Handler Callback Query (Tutup Balasan Privat & Blokir Penanya)
bot.on("callback_query:data", async (ctx) => {
  const data = ctx.callbackQuery.data;
  const userEnc = encryptId(ctx.from.id);

  try {
    // Tutup balasan privat oleh pembuat menfess: cls_<menfess_id>
    if (data.startsWith("cls_")) {
      const rawId = data.slice(4);
      const menfessId = Number.parseInt(rawId, 10);
      if (
        !Number.isInteger(menfessId) ||
        menfessId <= 0 ||
        String(menfessId) !== rawId
      ) {
        await ctx.answerCallbackQuery({ text: "ID menfess tidak valid." });
        return;
      }

      const menfess = await getMenfess(menfessId);
      if (!menfess) {
        await ctx.answerCallbackQuery({ text: "Menfess tidak ditemukan." });
        return;
      }

      if (menfess.sender_enc !== userEnc) {
        await ctx.answerCallbackQuery({
          text: "Kamu tidak memiliki izin untuk aksi ini.",
          show_alert: true,
        });
        return;
      }

      if (menfess.status === "CLOSED") {
        await ctx.answerCallbackQuery({
          text: "Balasan privat sudah ditutup sebelumnya.",
        });
        return;
      }

      const updatedMenfess = { ...menfess, status: "CLOSED" };

      const [dbRes] = await Promise.all([
        supabase
          .from("menfess")
          .update({ status: "CLOSED" })
          .eq("id", menfessId),
        redis.set(`m:${menfessId}`, updatedMenfess, { ex: TTL_CACHE_24H }),
      ]);

      if (dbRes.error) throw dbRes.error;

      await Promise.all([
        ctx.answerCallbackQuery({ text: "Balasan privat berhasil ditutup." }),
        ctx
          .editMessageReplyMarkup({ reply_markup: { inline_keyboard: [] } })
          .catch(() => {}),
        ctx.reply(
          `🔒 Balasan privat untuk menfess <b>#M${menfessId}</b> telah ditutup.`,
          { parse_mode: "HTML" }
        ),
      ]);
      return;
    }

    // Blokir penanya oleh pembuat menfess: blk_<ticket_id>
    if (data.startsWith("blk_")) {
      const ticketId = data.slice(4);
      if (!ticketId) {
        await ctx.answerCallbackQuery({ text: "Tiket tidak valid." });
        return;
      }

      const ticket = await getTicket(ticketId);
      if (!ticket) {
        await ctx.answerCallbackQuery({ text: "Tiket tidak ditemukan." });
        return;
      }

      if (ticket.sender_enc !== userEnc) {
        await ctx.answerCallbackQuery({
          text: "Kamu tidak memiliki izin untuk memblokir tiket ini.",
          show_alert: true,
        });
        return;
      }

      if (ticket.is_blocked) {
        await ctx.answerCallbackQuery({
          text: "Pengirim ini sudah diblokir.",
        });
        return;
      }

      const updatedTicket = { ...ticket, is_blocked: true };
      const safeAlias = escapeHtml(ticket.alias_name);

      const [dbRes] = await Promise.all([
        supabase
          .from("tickets")
          .update({ is_blocked: true })
          .eq("ticket_id", ticketId),
        redis.set(`t:${ticketId}`, updatedTicket, { ex: TTL_CACHE_24H }),
      ]);

      if (dbRes.error) throw dbRes.error;

      await Promise.all([
        ctx.answerCallbackQuery({
          text: `${ticket.alias_name} berhasil diblokir.`,
        }),
        ctx
          .editMessageReplyMarkup({ reply_markup: { inline_keyboard: [] } })
          .catch(() => {}),
        ctx.reply(
          `🚫 <b>${safeAlias}</b> pada menfess <b>#M${ticket.menfess_id}</b> telah diblokir.`,
          { parse_mode: "HTML" }
        ),
      ]);
      return;
    }

    await ctx.answerCallbackQuery();
  } catch (err) {
    console.error("Error callback_query:", err);
    await ctx
      .answerCallbackQuery({
        text: "Terjadi kesalahan sistem. Coba lagi.",
        show_alert: true,
      })
      .catch(() => {});
  }
});

// 11. Handler Pesan Teks (Balasan Tiket Privat ATAU Kirim Menfess Baru)
bot.on("message:text", async (ctx) => {
  const rawText = ctx.message.text.trim();
  const userEnc = encryptId(ctx.from.id);

  // Abaikan perintah selain /start
  if (rawText.startsWith("/")) {
    await ctx.reply(
      "ℹ️ Perintah tidak dikenal. Kirim teks biasa untuk mengirim menfess.",
      { parse_mode: "HTML" }
    );
    return;
  }

  // A. Jalur Balasan Privat (Native Reply) — 0 Write ke PostgreSQL
  if (ctx.message.reply_to_message) {
    const repliedMsgId = ctx.message.reply_to_message.message_id;

    try {
      const ticketId = await redis.get(`route:${repliedMsgId}`);
      if (!ticketId) {
        await ctx.reply(
          "⚠️ Sesi balasan tidak ditemukan atau sudah kedaluwarsa (7 hari). Klik ulang tombol <b>Balas Anonim</b> di channel jika ingin memulai lagi.",
          { parse_mode: "HTML" }
        );
        return;
      }

      if (rawText.length === 0 || rawText.length > 3500) {
        await ctx.reply(
          "⚠️ Panjang balasan harus antara 1 hingga 3.500 karakter.",
          { parse_mode: "HTML" }
        );
        return;
      }

      const ticket = await getTicket(ticketId);
      if (!ticket) {
        await ctx.reply("❌ Data tiket tidak ditemukan.", {
          parse_mode: "HTML",
        });
        return;
      }

      if (ticket.is_blocked) {
        await ctx.reply(
          "🚫 Percakapan pada tiket ini telah diblokir.",
          { parse_mode: "HTML" }
        );
        return;
      }

      const menfess = await getMenfess(ticket.menfess_id);
      if (!menfess || menfess.status !== "ACTIVE") {
        await ctx.reply(
          "🔒 Balasan privat untuk menfess ini sudah ditutup.",
          { parse_mode: "HTML" }
        );
        return;
      }

      const isFromReplier = userEnc === ticket.replier_enc;
      const isFromSender = userEnc === ticket.sender_enc;

      if (!isFromReplier && !isFromSender) {
        await ctx.reply("❌ Kamu bukan bagian dari percakapan tiket ini.", {
          parse_mode: "HTML",
        });
        return;
      }

      const targetEnc = isFromReplier ? ticket.sender_enc : ticket.replier_enc;
      const targetChatId = decryptId(targetEnc);
      const safeText = escapeHtml(rawText);
      const safeAlias = escapeHtml(ticket.alias_name);

      let forwardedMsg;
      if (isFromReplier) {
        const blockKeyboard = new InlineKeyboard().text(
          `🚫 Blokir ${ticket.alias_name}`,
          `blk_${ticket.ticket_id}`
        );

        forwardedMsg = await ctx.api.sendMessage(
          targetChatId,
          `📩 <b>Balasan dari ${safeAlias} (#M${ticket.menfess_id})</b>\n\n` +
            `${safeText}\n\n` +
            `<i>Reply pesan ini untuk membalas balik.</i>`,
          {
            parse_mode: "HTML",
            reply_markup: blockKeyboard,
          }
        );
      } else {
        forwardedMsg = await ctx.api.sendMessage(
          targetChatId,
          `📩 <b>Balasan dari Pembuat Menfess (#M${ticket.menfess_id})</b>\n\n` +
            `${safeText}\n\n` +
            `<i>Reply pesan ini untuk membalas balik.</i>`,
          { parse_mode: "HTML" }
        );
      }

      await Promise.all([
        redis.set(`route:${forwardedMsg.message_id}`, ticket.ticket_id, {
          ex: TTL_ROUTE_7D,
        }),
        ctx.reply("✅ Balasan anonim kamu telah terkirim.", {
          parse_mode: "HTML",
        }),
      ]);
    } catch (err) {
      console.error("Error forwarding private reply:", err);
      await ctx.reply(
        "⚠️ Gagal mengirim balasan. Penerima mungkin memblokir bot ini.",
        { parse_mode: "HTML" }
      );
    }
    return;
  }

  // B. Jalur Pengiriman Menfess Baru (Single-Shot + Rollback Aman)
  if (rawText.length < 10 || rawText.length > 3500) {
    await ctx.reply(
      "⚠️ Panjang menfess harus antara <b>10 hingga 3.500 karakter</b>.",
      { parse_mode: "HTML" }
    );
    return;
  }

  const safeBody = escapeHtml(rawText);
  if (safeBody.length > 3850) {
    await ctx.reply(
      "⚠️ Pesan terlalu panjang setelah pemrosesan karakter khusus. Kurangi sedikit panjang teks atau simbol.",
      { parse_mode: "HTML" }
    );
    return;
  }

  const rateLimitKey = `rl_post:${userEnc}`;
  let draftMenfess = null;
  let channelMsg = null;

  try {
    // Rate limit atomik (SET NX EX 60)
    const acquired = await redis.set(rateLimitKey, "1", {
      nx: true,
      ex: TTL_RATE_LIMIT,
    });

    if (!acquired) {
      await ctx.reply(
        "⏳ Tunggu sebentar! Kamu baru saja mengirim menfess. Silakan coba lagi setelah <b>60 detik</b>.",
        { parse_mode: "HTML" }
      );
      return;
    }

    // 1. Insert draft menfess (channel_msg_id: null) untuk memperoleh ID
    const { data: inserted, error: insertError } = await supabase
      .from("menfess")
      .insert({
        channel_msg_id: null,
        sender_enc: userEnc,
        status: "ACTIVE",
      })
      .select("id, channel_msg_id, sender_enc, status, created_at")
      .single();

    if (insertError) throw insertError;
    draftMenfess = inserted;

    // 2. Kirim ke Channel dalam 1 panggilan API lengkap dengan footer blockquote italic + tombol deep link
    const safeBotUsername = escapeHtml(ctx.me.username);
    const deepLinkUrl = `https://t.me/${ctx.me.username}?start=r_${draftMenfess.id}`;
    const channelKeyboard = new InlineKeyboard().url(
      "💬 Balas Anonim",
      deepLinkUrl
    );

    const channelText =
      `<b>Menfess #M${draftMenfess.id}</b>\n\n` +
      `${safeBody}\n\n` +
      `<blockquote><i>Kirim menfess via &amp; @${safeBotUsername}</i></blockquote>`;

    channelMsg = await ctx.api.sendMessage(CHANNEL_ID, channelText, {
      parse_mode: "HTML",
      reply_markup: channelKeyboard,
    });
  } catch (err) {
    console.error("Error publishing menfess (executing rollback):", err);

    // Rollback hanya berjalan jika gagal SEBELUM/SAAT posting ke channel
    const rollbackTasks = [redis.del(rateLimitKey)];
    if (draftMenfess?.id) {
      rollbackTasks.push(
        supabase.from("menfess").delete().eq("id", draftMenfess.id)
      );
    }

    await Promise.allSettled(rollbackTasks);

    await ctx
      .reply(
        "❌ Gagal mengirim menfess ke channel. Pengiriman telah dibatalkan dan kuota kirimmu dikembalikan.",
        { parse_mode: "HTML" }
      )
      .catch(() => {});
    return;
  }

  // 3. Setelah post SUKSES tayang di channel, simpan channel_msg_id & kirim konfirmasi
  const finalMenfess = {
    ...draftMenfess,
    channel_msg_id: channelMsg.message_id,
  };

  const closeKeyboard = new InlineKeyboard().text(
    "🔒 Tutup Balasan Privat",
    `cls_${draftMenfess.id}`
  );

  try {
    const [dbRes] = await Promise.all([
      supabase
        .from("menfess")
        .update({ channel_msg_id: channelMsg.message_id })
        .eq("id", draftMenfess.id),
      redis.set(`m:${draftMenfess.id}`, finalMenfess, { ex: TTL_CACHE_24H }),
      ctx.reply(
        `✅ <b>Menfess #M${draftMenfess.id} berhasil dipublikasikan!</b>\n\n` +
          `Jika kamu tidak ingin menerima balasan privat dari menfess ini, klik tombol di bawah.`,
        {
          parse_mode: "HTML",
          reply_markup: closeKeyboard,
        }
      ),
    ]);

    if (dbRes.error) {
      console.error("Failed updating channel_msg_id in Supabase:", dbRes.error);
    }
  } catch (postErr) {
    // Pesan sudah tayang di channel, jadi JANGAN rollback draft
    console.error("Post-publish sync error:", postErr);
  }
});

// 12. Ekspor Handler Serverless Vercel dengan Verifikasi Secret Token & Timeout Aman
export default webhookCallback(bot, "http", {
  secretToken: WEBHOOK_SECRET,
  timeoutMilliseconds: 9000,
});
