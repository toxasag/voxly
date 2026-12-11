import { query, queryOne } from "../../db/client.js";
import { toIsoOrNow } from "../../lib/date.utils.js";
import { decryptSecret, encryptSecret, isEncrypted } from "../../services/credentials-cipher.js";

export interface PlatformOAuthStatus {
  connected: boolean;
  accountLogin: string | null;
  accountName: string | null;
  updatedAt: string | null;
}

interface PlatformOAuthRow {
  provider: "yandex" | "google";
  account_login: string | null;
  account_name: string | null;
  access_token_enc: string;
  refresh_token_enc: string | null;
  scope: string | null;
  expires_at: Date | string | null;
  updated_at: Date | string;
}

function safeDecryptToken(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (!isEncrypted(trimmed)) return trimmed;
  try {
    return decryptSecret(trimmed);
  } catch {
    return null;
  }
}

function isUndefinedTableError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: string }).code === "42P01"
  );
}

/**
 * Читает статус подключённого агентского Яндекс-аккаунта платформы без раскрытия токена.
 */
export async function getAgencyYandexStatus(): Promise<PlatformOAuthStatus> {
  try {
    const row = await queryOne<PlatformOAuthRow>(
      `SELECT provider, account_login, account_name, access_token_enc, refresh_token_enc, scope, expires_at, updated_at
       FROM platform_oauth_connections
       WHERE provider = 'yandex'`,
    );

    if (row && safeDecryptToken(row.access_token_enc)) {
      return {
        connected: true,
        accountLogin: row.account_login ?? null,
        accountName: row.account_name ?? null,
        updatedAt: toIsoOrNow(row.updated_at),
      };
    }
  } catch (err) {
    if (!isUndefinedTableError(err)) {
      throw err;
    }
  }

  const envToken = process.env.YANDEX_AGENCY_OAUTH_TOKEN?.trim();
  if (envToken) {
    return {
      connected: true,
      accountLogin: process.env.YANDEX_AGENCY_LOGIN?.trim() || null,
      accountName: null,
      updatedAt: null,
    };
  }

  return {
    connected: false,
    accountLogin: null,
    accountName: null,
    updatedAt: null,
  };
}

/**
 * Возвращает расшифрованный агентский OAuth-токен Яндекс.Метрики (только для серверного использования).
 */
export async function getAgencyYandexToken(): Promise<string | null> {
  try {
    const row = await queryOne<Pick<PlatformOAuthRow, "access_token_enc">>(
      `SELECT access_token_enc
       FROM platform_oauth_connections
       WHERE provider = 'yandex'`,
    );
    const decrypted = safeDecryptToken(row?.access_token_enc);
    if (decrypted) return decrypted;
  } catch (err) {
    if (!isUndefinedTableError(err)) {
      throw err;
    }
  }

  return process.env.YANDEX_AGENCY_OAUTH_TOKEN?.trim() || null;
}

/**
 * Сохраняет или обновляет платформенное агентское OAuth-подключение в зашифрованном виде.
 */
export async function upsertAgencyYandexConnection(input: {
  accessToken: string;
  refreshToken?: string | null;
  scope?: string | null;
  expiresAt?: Date | null;
  accountLogin?: string | null;
  accountName?: string | null;
  connectedByUserId?: string | null;
}): Promise<PlatformOAuthStatus> {
  const accessTokenEnc = encryptSecret(input.accessToken.trim());
  const refreshTokenEnc = input.refreshToken?.trim()
    ? encryptSecret(input.refreshToken.trim())
    : null;

  const row = await queryOne<PlatformOAuthRow>(
    `INSERT INTO platform_oauth_connections (
       provider, account_login, account_name, access_token_enc, refresh_token_enc,
       scope, expires_at, connected_by_user_id
     )
     VALUES ('yandex', $1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (provider) DO UPDATE
     SET account_login = COALESCE(EXCLUDED.account_login, platform_oauth_connections.account_login),
         account_name = COALESCE(EXCLUDED.account_name, platform_oauth_connections.account_name),
         access_token_enc = EXCLUDED.access_token_enc,
         refresh_token_enc = COALESCE(EXCLUDED.refresh_token_enc, platform_oauth_connections.refresh_token_enc),
         scope = COALESCE(EXCLUDED.scope, platform_oauth_connections.scope),
         expires_at = EXCLUDED.expires_at,
         connected_by_user_id = EXCLUDED.connected_by_user_id,
         updated_at = now()
     RETURNING provider, account_login, account_name, access_token_enc, refresh_token_enc, scope, expires_at, updated_at`,
    [
      input.accountLogin ?? null,
      input.accountName ?? null,
      accessTokenEnc,
      refreshTokenEnc,
      input.scope ?? null,
      input.expiresAt ?? null,
      input.connectedByUserId ?? null,
    ],
  );

  return {
    connected: true,
    accountLogin: row?.account_login ?? input.accountLogin ?? null,
    accountName: row?.account_name ?? input.accountName ?? null,
    updatedAt: row ? toIsoOrNow(row.updated_at) : new Date().toISOString(),
  };
}

/**
 * Удаляет сохранённое агентское OAuth-подключение Яндекса.
 */
export async function deleteAgencyYandexConnection(): Promise<void> {
  await query(`DELETE FROM platform_oauth_connections WHERE provider = 'yandex'`);
}
