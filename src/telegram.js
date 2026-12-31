const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class TelegramError extends Error {
  constructor(message, code, retryAfter = 0) {
    super(message);
    this.name = 'TelegramError';
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

export class TelegramClient {
  constructor(token) {
    this.baseUrl = `https://api.telegram.org/bot${token}`;
  }

  async call(method, payload = {}, { retryRateLimit = true } = {}) {
    let response;
    try {
      response = await fetch(`${this.baseUrl}/${method}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(6000),
      });
    } catch (error) {
      throw new TelegramError(`Telegram tidak dapat dihubungi saat ${method}: ${error.message}`, 0);
    }

    const data = await response.json().catch(() => null);
    if (response.ok && data?.ok) return data.result;

    const retryAfter = Number(data?.parameters?.retry_after || 0);
    if (response.status === 429 && retryRateLimit && retryAfter > 0 && retryAfter <= 3) {
      await sleep(retryAfter * 1000);
      return this.call(method, payload, { retryRateLimit: false });
    }

    throw new TelegramError(
      data?.description || `Telegram API gagal pada ${method}`,
      Number(data?.error_code || response.status),
      retryAfter,
    );
  }

  sendMessage(chatId, text, replyMarkup) {
    return this.call('sendMessage', {
      chat_id: chatId,
      text,
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
      ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
    });
  }

  async editMessage(chatId, messageId, text, replyMarkup) {
    try {
      return await this.call('editMessageText', {
        chat_id: chatId,
        message_id: messageId,
        text,
        parse_mode: 'HTML',
        link_preview_options: { is_disabled: true },
        ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
      });
    } catch (error) {
      if (/message is not modified/i.test(error.message)) return null;
      throw error;
    }
  }

  async deleteMessage(chatId, messageId) {
    if (!chatId || !messageId) return false;
    try {
      await this.call('deleteMessage', { chat_id: chatId, message_id: messageId });
      return true;
    } catch (error) {
      if (/message to delete not found|message can't be deleted/i.test(error.message)) return false;
      throw error;
    }
  }

  answerCallback(callbackQueryId, text = '', showAlert = false) {
    return this.call('answerCallbackQuery', {
      callback_query_id: callbackQueryId,
      ...(text ? { text: text.slice(0, 200) } : {}),
      show_alert: showAlert,
    });
  }
}
