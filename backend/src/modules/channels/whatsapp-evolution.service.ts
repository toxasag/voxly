import { getEnv } from "../../config/env.js";
import { withTenant } from "../../db/client.js";
import { AppError } from "../../plugins/errorHandler.js";

// ---------------------------------------------------------------------------
// Интеграция WhatsApp через Evolution API (Baileys WhatsApp Web).
//
// Создает инстанс WhatsApp Web, получает base64 QR-код, опрашивает статус
// авторизации и при успешном сканировании сохраняет аккаунт в channel_accounts.
// ---------------------------------------------------------------------------

/** Ответ Evolution API: поля зависят от версии, поэтому описаны только используемые. */
interface EvoJson {
  messages?: unknown[] | { records?: unknown[] };
  state?: string;
  instance?: { state?: string };
  key?: { id?: string };
  records?: unknown;
  base64?: string;
  mimetype?: string;
  fileName?: string;
  data?: { base64?: string; mimetype?: string; fileName?: string };
  [key: string]: unknown;
}

export class WhatsappEvolutionService {
  private get baseUrl(): string {
    return getEnv().EVOLUTION_API_URL.replace(/\/$/, "");
  }

  private get apiKey(): string | undefined {
    return getEnv().EVOLUTION_API_KEY;
  }

  get isConfigured(): boolean {
    return Boolean(this.baseUrl);
  }

  private async evoFetch(path: string, options: RequestInit = {}): Promise<{ ok: boolean; status: number; json: EvoJson }> {
    const headers = new Headers(options.headers ?? {});
    if (this.apiKey) {
      headers.set("apikey", this.apiKey);
    }
    if (options.body && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }

    try {
      const res = await fetch(`${this.baseUrl}${path}`, {
        ...options,
        headers,
        signal: options.signal ?? AbortSignal.timeout(30_000),
      });
      const json = (await res.json().catch(() => ({}))) as EvoJson;
      return { ok: res.ok, status: res.status, json };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new AppError(
        503,
        "EVOLUTION_API_UNAVAILABLE",
        `Evolution API недоступен (${message}). Убедитесь, что контейнер evolution-api запущен.`,
      );
    }
  }

  private pickQr(raw: unknown): string | null {
    const data = raw as {
      qrcode?: { base64?: unknown };
      base64?: unknown;
      qr?: { base64?: unknown };
      instance?: { qrcode?: { base64?: unknown } };
    } | null | undefined;
    const b64 =
      data?.qrcode?.base64 ||
      data?.base64 ||
      data?.qr?.base64 ||
      data?.instance?.qrcode?.base64 ||
      null;
    if (!b64 || typeof b64 !== "string") return null;
    return b64.startsWith("data:") ? b64 : `data:image/png;base64,${b64}`;
  }

  /** Создание новой сессии подключения и получение QR-кода */
  async startQr(tenantId: string, label: string): Promise<{
    ok: boolean;
    instanceName: string;
    qr: string | null;
    status: "qr_ready" | "preparing" | "connected";
  }> {
    const cleanLabel = label.trim().replace(/[^a-zA-Z0-9_-]/g, "_") || "main";
    const instanceName = `wa_${tenantId.replace(/-/g, "").slice(0, 8)}_${cleanLabel}_${Date.now().toString(36)}`;

    // Чистим старые незавершенные инстансы этого тенанта, чтобы не плодить зомби
    try {
      const prefix = `wa_${tenantId.replace(/-/g, "").slice(0, 8)}_`;
      const allRes = await this.evoFetch("/instance/fetchInstances");
      const list = Array.isArray(allRes.json) ? allRes.json : [];
      for (const item of list) {
        const name = item?.name || item?.instanceName;
        const state = String(item?.connectionStatus || item?.state || "").toLowerCase();
        if (typeof name === "string" && name.startsWith(prefix) && state !== "open") {
          await this.deleteInstance(name);
        }
      }
    } catch {
      // Игнорируем ошибки очистки
    }

    // 1. Создаем инстанс с автоматической регистрацией webhook
    const publicApiUrl = getEnv().PUBLIC_API_URL;
    const webhookUrl = publicApiUrl
      ? `${publicApiUrl.replace(/\/+$/, "")}/api/internal/whatsapp/webhook`
      : "http://backend:4000/api/internal/whatsapp/webhook";

    const create = await this.evoFetch("/instance/create", {
      method: "POST",
      body: JSON.stringify({
        instanceName,
        qrcode: true,
        integration: "WHATSAPP-BAILEYS",
        webhook: {
          enabled: true,
          url: webhookUrl,
          headers: {
            "x-evolution-webhook-secret": getEnv().EVOLUTION_WEBHOOK_SECRET,
          },
          byEvents: false,
          base64: false,
          events: [
            "QRCODE_UPDATED",
            "CONNECTION_UPDATE",
            "MESSAGES_UPSERT",
          ],
        },
      }),
    });

    let qr = this.pickQr(create.json);

    // 2. Если инстанс уже создан или QR не пришел в ответе create — запрашиваем connect
    if (!qr) {
      const connect = await this.evoFetch(`/instance/connect/${encodeURIComponent(instanceName)}`, {
        method: "GET",
      });
      qr = this.pickQr(connect.json);
    }

    // 3. Проверяем текущее состояние
    const stateRes = await this.evoFetch(`/instance/connectionState/${encodeURIComponent(instanceName)}`);
    const state = String(stateRes.json?.instance?.state || stateRes.json?.state || "close").toLowerCase();

    return {
      ok: true,
      instanceName,
      qr,
      status: state === "open" ? "connected" : qr ? "qr_ready" : "preparing",
    };
  }

  /** Проверка статуса авторизации инстанса */
  async checkStatus(
    tenantId: string,
    instanceName: string,
    label: string,
    refreshQr?: boolean,
  ): Promise<{
    ok: boolean;
    status: "connected" | "qr_ready" | "preparing";
    qr?: string | null;
    phone?: string;
    accountId?: string;
  }> {
    const stateRes = await this.evoFetch(`/instance/connectionState/${encodeURIComponent(instanceName)}`);
    const state = String(stateRes.json?.instance?.state || stateRes.json?.state || "close").toLowerCase();

    if (state === "open") {
      // Инстанс успешно подключен! Получаем информацию о номере
      const infoRes = await this.evoFetch(`/instance/fetchInstances?instanceName=${encodeURIComponent(instanceName)}`);
      const instances = Array.isArray(infoRes.json) ? infoRes.json : [infoRes.json];
      const inst = instances.find((i: Record<string, unknown>) => i?.name === instanceName || i?.instanceName === instanceName) || instances[0];

      let phone = (typeof inst?.ownerJid === "string" ? inst.ownerJid : "") ||
                  (typeof inst?.owner === "string" ? inst.owner : "") ||
                  (typeof inst?.wuid === "string" ? inst.wuid : "") ||
                  (typeof inst?.number === "string" ? inst.number : "");
      if (phone.includes("@")) {
        phone = phone.split("@")[0];
      }
      if (phone && !phone.startsWith("+")) {
        phone = `+${phone}`;
      }
      if (!phone) {
        phone = `WA-${instanceName.slice(-6)}`;
      }

      // Сохраняем или обновляем аккаунт в channel_accounts
      const accountId = await withTenant(tenantId, async (tx) => {
        const existing = await tx.queryOne<{ id: string }>(
          `SELECT id FROM channel_accounts
           WHERE tenant_id = $1 AND channel = 'whatsapp' AND deleted_at IS NULL
             AND (external_id = $2 OR credentials->>'instanceName' = $3)
           LIMIT 1`,
          [tenantId, phone, instanceName],
        );

        if (existing) {
          await tx.query(
            `UPDATE channel_accounts
             SET status = 'connected', status_message = '', label = $3, external_id = $4,
                 credentials = jsonb_set(
                   jsonb_set(COALESCE(credentials, '{}'::jsonb), '{instanceName}', to_jsonb($5::text)),
                   '{phone}', to_jsonb($4::text)
                 ),
                 connected_at = COALESCE(connected_at, now())
             WHERE tenant_id = $1 AND id = $2`,
            [tenantId, existing.id, label, phone, instanceName],
          );
          return existing.id;
        }

        const inserted = await tx.queryOneOrThrow<{ id: string }>(
          `INSERT INTO channel_accounts (tenant_id, channel, label, external_id, status, status_message, credentials, connected_at)
           VALUES ($1, 'whatsapp', $2, $3, 'connected', '', jsonb_build_object('instanceName', $4::text, 'phone', $3::text), now())
           RETURNING id`,
          [tenantId, label, phone, instanceName],
        );
        return inserted.id;
      });

      // Гарантируем регистрацию webhook для получения входящих сообщений
      const publicUrl = getEnv().PUBLIC_API_URL;
      const webhookUrl = publicUrl
        ? `${publicUrl.replace(/\/+$/, "")}/api/internal/whatsapp/webhook`
        : "http://backend:4000/api/internal/whatsapp/webhook";
      void this.setWebhook(instanceName, webhookUrl).catch(() => undefined);

      if (accountId) {
        void import("./channel-history-sync.service.js")
          .then(({ enqueueChannelHistorySync }) =>
            enqueueChannelHistorySync({
              tenantId,
              channelAccountId: accountId,
              channel: "whatsapp",
            }),
          )
          .catch(() => {});
      }

      return {
        ok: true,
        status: "connected",
        phone,
        accountId,
      };
    }

    // Не вызываем /instance/connect при обычном поллинге статуса:
    // это сбрасывает Baileys-сокет и аннулирует QR-код каждые 2.5 секунды.
    // Вызываем только при явном флаге refreshQr.
    let qr: string | null = null;
    if (refreshQr) {
      const connect = await this.evoFetch(`/instance/connect/${encodeURIComponent(instanceName)}`, {
        method: "GET",
      });
      qr = this.pickQr(connect.json);
    }

    return {
      ok: true,
      status: "qr_ready",
      qr,
    };
  }

  /** Форматирование человекочитаемой ошибки Evolution API для оператора CRM */
  formatEvoError(raw: unknown, number?: string): string {
    const formattedPhone = number ? (number.startsWith("+") ? number : `+${number}`) : "";
    if (!raw) return "Ошибка отправки WhatsApp";

    // Обработка прямого массива статусов (например, [{ jid: ..., exists: false, number: ... }])
    if (Array.isArray(raw)) {
      const item = raw[0];
      if (item && typeof item === "object") {
        if ("exists" in item && (item as { exists?: boolean }).exists === false) {
          return `Номер ${formattedPhone || (item as { number?: string }).number || ""} не зарегистрирован в WhatsApp. Написать первым нельзя.`;
        }
      }
    }

    // Если raw — объект с вложенным response / message
    if (typeof raw === "object" && raw !== null) {
      const record = raw as Record<string, unknown>;
      const resp = record.response;
      if (typeof resp === "object" && resp !== null) {
        const respMsg = (resp as Record<string, unknown>).message;
        if (Array.isArray(respMsg)) {
          const first = respMsg[0];
          if (typeof first === "object" && first !== null && (first as Record<string, unknown>).exists === false) {
            return `Номер ${formattedPhone || ""} не зарегистрирован в WhatsApp. Написать первым нельзя.`;
          }
          if (typeof first === "string") {
            try {
              const parsed = JSON.parse(first);
              if (parsed?.exists === false) {
                return `Номер ${formattedPhone || parsed?.number || ""} не зарегистрирован в WhatsApp. Написать первым нельзя.`;
              }
            } catch {
              // не JSON
            }
          }
        }
      }
    }

    const str = typeof raw === "string" ? raw : JSON.stringify(raw);
    if (str.includes('"exists":false') || str.includes('"exists": false')) {
      return `Номер ${formattedPhone} не зарегистрирован в WhatsApp. Написать первым нельзя.`;
    }
    if (str.includes("Connection Closed") || str.includes("not connected") || str.includes("DISCONNECTED")) {
      return "Подключение WhatsApp не активно (проверьте статус в настройках каналов).";
    }

    // Попытка извлечь осмысленный текст ошибки
    if (typeof raw === "object" && raw !== null) {
      const rec = raw as Record<string, unknown>;
      const directMsg = rec.message || rec.error;
      if (typeof directMsg === "string" && directMsg.length > 0) {
        return directMsg;
      }
    }

    return "Ошибка отправки WhatsApp: номер недоступен или сервис временно не отвечает";
  }

  /** Отправка текстового сообщения через Evolution API */
  async sendTextMessage(
    instanceName: string,
    recipient: string,
    text: string,
  ): Promise<{ ok: boolean; messageId?: string; error?: string }> {
    const cleanNumber = recipient.replace(/[^\d]/g, "");
    const res = await this.evoFetch(`/message/sendText/${encodeURIComponent(instanceName)}`, {
      method: "POST",
      body: JSON.stringify({
        number: cleanNumber,
        text,
      }),
    });

    if (!res.ok) {
      return { ok: false, error: this.formatEvoError(res.json, cleanNumber) };
    }

    return { ok: true, messageId: res.json?.key?.id };
  }

  /** Отправка медиасообщения (документ, фото, видео, голосовое, аудио) через Evolution API */
  async sendMediaMessage(
    instanceName: string,
    recipient: string,
    input: {
      buffer: Buffer;
      filename: string;
      mimeType: string;
      caption?: string;
    },
  ): Promise<{ ok: boolean; messageId?: string; error?: string }> {
    const cleanNumber = recipient.replace(/[^\d]/g, "");
    if (!cleanNumber) {
      return { ok: false, error: "Некорректный номер получателя WhatsApp" };
    }

    const { buffer, filename, mimeType, caption } = input;
    const base64 = buffer.toString("base64");

    const isImage = mimeType.startsWith("image/");
    const isVideo = mimeType.startsWith("video/");
    const isAudio = mimeType.startsWith("audio/");
    const isVoice = isAudio && (mimeType.includes("ogg") || mimeType.includes("opus"));

    if (isVoice) {
      const res = await this.evoFetch(`/message/sendWhatsAppAudio/${encodeURIComponent(instanceName)}`, {
        method: "POST",
        body: JSON.stringify({
          number: cleanNumber,
          audio: base64,
        }),
      });
      if (res.ok) {
        return { ok: true, messageId: res.json?.key?.id };
      }
    }

    let mediatype: "image" | "document" | "video" | "audio" = "document";
    if (isImage) mediatype = "image";
    else if (isVideo) mediatype = "video";
    else if (isAudio) mediatype = "audio";

    const payload: Record<string, unknown> = {
      number: cleanNumber,
      mediatype,
      mimetype: mimeType,
      caption: caption || undefined,
      media: base64,
      fileName: filename,
    };

    const res = await this.evoFetch(`/message/sendMedia/${encodeURIComponent(instanceName)}`, {
      method: "POST",
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      return { ok: false, error: this.formatEvoError(res.json, cleanNumber) };
    }

    return { ok: true, messageId: res.json?.key?.id };
  }

  /** Проверка регистрации номеров в WhatsApp через Evolution API */
  async checkNumberStatus(
    instanceName: string,
    numbers: string[],
  ): Promise<Array<{ exists: boolean; jid?: string; number?: string }>> {
    const res = await this.evoFetch(`/chat/whatsappNumbers/${encodeURIComponent(instanceName)}`, {
      method: "POST",
      body: JSON.stringify({ numbers }),
    });
    if (!res.ok) return [];
    const rows = Array.isArray(res.json) ? res.json : [];
    return rows.map((r: Record<string, unknown>) => ({
      exists: Boolean(r?.exists),
      jid: typeof r?.jid === "string" ? r.jid : undefined,
      number: typeof r?.number === "string" ? r.number : undefined,
    }));
  }

  /** Запрос публичного профиля WhatsApp (имя, pushName, verifiedName, аватар, статус) */
  async fetchProfile(
    instanceName: string,
    number: string,
  ): Promise<{ exists: boolean; name?: string; picture?: string | null; isBusiness?: boolean } | null> {
    const cleanNumber = number.replace(/\D/g, "");
    const res = await this.evoFetch(`/chat/fetchProfile/${encodeURIComponent(instanceName)}`, {
      method: "POST",
      body: JSON.stringify({ number: cleanNumber }),
    });
    if (!res.ok || !res.json || typeof res.json !== "object") return null;
    const data = res.json as Record<string, unknown>;
    const rawName =
      (typeof data.name === "string" && data.name.trim()) ||
      (typeof data.pushName === "string" && data.pushName.trim()) ||
      (typeof data.verifiedName === "string" && data.verifiedName.trim()) ||
      (typeof data.notifyName === "string" && data.notifyName.trim()) ||
      undefined;
    return {
      exists: Boolean(data.numberExists),
      name: rawName,
      picture: typeof data.picture === "string" ? data.picture : null,
      isBusiness: Boolean(data.isBusiness),
    };
  }

  /** Настройка webhook в Evolution API */
  async setWebhook(instanceName: string, webhookUrl: string): Promise<boolean> {
    const secret = getEnv().EVOLUTION_WEBHOOK_SECRET;
    if (!secret) return false;
    const res = await this.evoFetch(`/webhook/set/${encodeURIComponent(instanceName)}`, {
      method: "POST",
      body: JSON.stringify({
        webhook: {
          enabled: true,
          url: webhookUrl,
          headers: {
            "x-evolution-webhook-secret": secret,
          },
          byEvents: false,
          base64: false,
          events: [
            "QRCODE_UPDATED",
            "CONNECTION_UPDATE",
            "MESSAGES_UPSERT",
          ],
        },
      }),
    });
    return res.ok;
  }

  /** Удаление инстанса из Evolution API */
  async deleteInstance(instanceName: string): Promise<void> {
    try {
      await this.evoFetch(`/instance/delete/${encodeURIComponent(instanceName)}`, {
        method: "DELETE",
      });
    } catch {
      // Игнорируем ошибку при удалении
    }
  }

  /**
   * Получение истории сообщений из Baileys-хранилища Evolution API
   */
  async findMessages(
    instanceName: string,
    query: {
      remoteJid?: string;
      page?: number;
      offset?: number;
    },
  ): Promise<Array<Record<string, unknown>>> {
    const payload: Record<string, unknown> = {
      page: query.page ?? 1,
      offset: query.offset ?? 50,
    };
    if (query.remoteJid) {
      payload.where = {
        key: {
          remoteJid: query.remoteJid,
        },
      };
    }
    const res = await this.evoFetch(`/chat/findMessages/${encodeURIComponent(instanceName)}`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
    if (!res.ok || !res.json) return [];
    const messages = res.json?.messages;
    if (Array.isArray(messages)) return messages as Array<Record<string, unknown>>;
    if (messages && !Array.isArray(messages) && Array.isArray(messages.records)) {
      return messages.records as Array<Record<string, unknown>>;
    }
    if (Array.isArray(res.json?.records)) return res.json.records as Array<Record<string, unknown>>;
    return [];
  }

  /**
   * Скачивает медиа-вложение сообщения через Evolution API в base64
   */
  async downloadMedia(
    instanceName: string,
    messageItem: Record<string, any>,
  ): Promise<{ base64: string; mimetype?: string; fileName?: string } | null> {
    try {
      const messageId = messageItem?.key?.id;

      // Вариант 1: передаём messageItem целиком
      let res = await this.evoFetch(`/chat/getBase64FromMediaMessage/${encodeURIComponent(instanceName)}`, {
        method: "POST",
        body: JSON.stringify({
          message: messageItem,
          convertToMp4: false,
        }),
      });

      // Вариант 2: если ошибка или нет base64, пробуем передать { key: { id } }
      if ((!res.ok || !res.json?.base64) && messageId) {
        res = await this.evoFetch(`/chat/getBase64FromMediaMessage/${encodeURIComponent(instanceName)}`, {
          method: "POST",
          body: JSON.stringify({
            message: { key: { id: messageId } },
            convertToMp4: false,
          }),
        });
      }

      if (!res.ok || !res.json) {
        return null;
      }

      const base64 = res.json.base64 || res.json.data?.base64;
      if (!base64 || typeof base64 !== "string") {
        return null;
      }

      return {
        base64,
        mimetype: res.json.mimetype || res.json.data?.mimetype,
        fileName: res.json.fileName || res.json.data?.fileName,
      };
    } catch {
      return null;
    }
  }

  /**
   * Публикация статуса (сторис) WhatsApp через Evolution API v2 (`POST /message/sendStatus/{instance}`).
   * Возвращает внешний id сообщения в `status@broadcast` для последующего досрочного удаления.
   */
  async sendStatus(
    instanceName: string,
    params: {
      type: "text" | "image" | "video" | "audio";
      content: string;
      caption?: string;
      backgroundColor?: string;
      font?: 1 | 2 | 3 | 4 | 5;
      allContacts?: boolean;
      statusJidList?: string[];
    },
  ): Promise<{ ok: boolean; externalId?: string; error?: string }> {
    try {
      const body: Record<string, unknown> = {
        type: params.type,
        content: params.content,
        allContacts: params.allContacts ?? true,
      };

      if (params.caption && params.type !== "text") {
        body.caption = params.caption;
      }
      if (params.type === "text") {
        body.backgroundColor = params.backgroundColor || "#4a38f5";
        body.font = params.font ?? 1;
      }
      if (body.allContacts === false && Array.isArray(params.statusJidList) && params.statusJidList.length > 0) {
        body.statusJidList = params.statusJidList;
      }

      const res = await this.evoFetch(`/message/sendStatus/${encodeURIComponent(instanceName)}`, {
        method: "POST",
        body: JSON.stringify(body),
      });

      if (!res.ok) {
        const msg =
          typeof res.json?.message === "string"
            ? res.json.message
            : typeof res.json?.error === "string"
              ? res.json.error
              : `HTTP ${res.status}`;
        return { ok: false, error: `Evolution API sendStatus ошибка: ${msg}` };
      }

      const extId =
        typeof res.json?.key?.id === "string"
          ? res.json.key.id
          : typeof (res.json as { data?: { key?: { id?: unknown } } }).data?.key?.id === "string"
            ? String((res.json as { data: { key: { id: string } } }).data.key.id)
            : undefined;

      return { ok: true, externalId: extId };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : "Ошибка отправки статуса в WhatsApp",
      };
    }
  }

  /**
   * Досрочное удаление статуса WhatsApp (`status@broadcast`) через Evolution API v2.
   */
  async deleteStatus(
    instanceName: string,
    externalMessageId: string,
  ): Promise<{ ok: boolean; error?: string }> {
    try {
      const res = await this.evoFetch(
        `/message/deleteMessageForEveryone/${encodeURIComponent(instanceName)}`,
        {
          method: "DELETE",
          body: JSON.stringify({
            remoteJid: "status@broadcast",
            fromMe: true,
            id: externalMessageId,
          }),
        },
      );
      if (!res.ok) {
        const msg =
          typeof res.json?.message === "string"
            ? res.json.message
            : `HTTP ${res.status}`;
        return { ok: false, error: `Evolution API deleteStatus ошибка: ${msg}` };
      }
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : "Ошибка удаления статуса в WhatsApp",
      };
    }
  }
}
