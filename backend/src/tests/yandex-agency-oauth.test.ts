import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AnalyticsIntegrationRow } from "../modules/analytics/analytics.types.js";

process.env.NODE_ENV ??= "test";
process.env.DATABASE_URL ??= "postgres://test:test@localhost:5432/getvoxly_test";
process.env.JWT_SECRET ??= "vitest-jwt-secret-placeholder-32chars";
process.env.CREDENTIALS_ENCRYPTION_KEY ??=
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

interface StoredPlatformOAuthRow {
  provider: "yandex" | "google";
  account_login: string | null;
  account_name: string | null;
  access_token_enc: string;
  refresh_token_enc: string | null;
  scope: string | null;
  expires_at: Date | null;
  connected_by_user_id: string | null;
  updated_at: Date;
}

const mockPlatformRows = new Map<string, StoredPlatformOAuthRow>();
const mockInsertedIntegrations: Array<{
  authMode: string;
  configJson: string;
  counterId: string | null;
}> = [];

const mockQuery = vi.fn(async (sql: string, _params?: unknown[]) => {
  if (sql.includes("DELETE FROM platform_oauth_connections")) {
    mockPlatformRows.delete("yandex");
    return [];
  }
  if (sql.includes("INSERT INTO conversion_delivery_attempts")) {
    return [];
  }
  return [];
});

const mockQueryOne = vi.fn(async (sql: string, params?: unknown[]) => {
  if (sql.includes("FROM platform_oauth_connections")) {
    return mockPlatformRows.get("yandex") ?? null;
  }

  if (sql.includes("INSERT INTO platform_oauth_connections")) {
    const row: StoredPlatformOAuthRow = {
      provider: "yandex",
      account_login: (params?.[0] as string | null) ?? null,
      account_name: (params?.[1] as string | null) ?? null,
      access_token_enc: String(params?.[2] ?? ""),
      refresh_token_enc: (params?.[3] as string | null) ?? null,
      scope: (params?.[4] as string | null) ?? null,
      expires_at: (params?.[5] as Date | null) ?? null,
      connected_by_user_id: (params?.[6] as string | null) ?? null,
      updated_at: new Date("2026-12-11T10:50:00.000Z"),
    };
    mockPlatformRows.set("yandex", row);
    return row;
  }

  if (sql.includes("INSERT INTO analytics_integrations")) {
    const authMode = String(params?.[7] ?? "custom_token");
    const configJson = String(params?.[8] ?? "{}");
    const counterId = (params?.[4] as string | null) ?? null;
    mockInsertedIntegrations.push({ authMode, configJson, counterId });

    return {
      id: "int-agency-1",
      tenant_id: String(params?.[0] ?? "tenant-1"),
      provider: "yandex",
      site_name: String(params?.[2] ?? "Сайт"),
      name: String(params?.[2] ?? "Сайт"),
      site_url: (params?.[3] as string | null) ?? null,
      counter_id: counterId,
      channel_account_id: null,
      is_default: Boolean(params?.[6]),
      auth_mode: authMode,
      config: JSON.parse(configJson) as Record<string, unknown>,
      event_rules: JSON.parse(String(params?.[9] ?? "{}")) as Record<string, unknown>,
      is_active: true,
      created_at: new Date("2026-12-11T10:50:00.000Z"),
      updated_at: new Date("2026-12-11T10:50:00.000Z"),
    };
  }

  return null;
});

vi.mock("../db/client.js", () => ({
  query: (...args: unknown[]) => mockQuery(String(args[0]), args[1] as unknown[] | undefined),
  queryOne: (...args: unknown[]) => mockQueryOne(String(args[0]), args[1] as unknown[] | undefined),
  withTenant: async (
    _tenantId: string,
    fn: (tx: { query: typeof mockQuery; queryOne: typeof mockQueryOne }) => Promise<unknown>,
  ) => fn({ query: mockQuery, queryOne: mockQueryOne }),
}));

import { analyticsOAuthService } from "../modules/analytics/analytics-oauth.service.js";
import { analyticsIntegrationsService } from "../modules/analytics/analytics-integrations.service.js";
import { conversionDispatcher } from "../modules/analytics/conversion-dispatcher.service.js";

describe("Yandex agency OAuth & guest counter access", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    mockPlatformRows.clear();
    mockInsertedIntegrations.length = 0;
    vi.clearAllMocks();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("encrypts and stores agency OAuth token without exposing raw token in status", async () => {
    globalThis.fetch = vi.fn().mockImplementation(async (url: string | URL | Request) => {
      const urlStr = String(url);
      if (urlStr.includes("api-metrika.yandex.net/management/v1/counters")) {
        return new Response(JSON.stringify({ rows: 14, counters: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (urlStr.includes("login.yandex.ru/info")) {
        return new Response(
          JSON.stringify({ default_email: "nosova-e2024@yandex.ru", real_name: "Елена Носова" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("Not found", { status: 404 });
    });

    const result = await analyticsOAuthService.saveAgencyYandexToken({
      oauthToken: "y0_agency_super_secret_token_12345",
      userId: "user-platform-1",
    });

    expect(result.connected).toBe(true);
    expect(result.accountLogin).toBe("nosova-e2024@yandex.ru");
    expect(result.countersTotal).toBe(14);

    const savedRow = mockPlatformRows.get("yandex");
    expect(savedRow?.access_token_enc).toMatch(/^v1:/);
    expect(savedRow?.access_token_enc).not.toContain("y0_agency_super_secret_token_12345");

    const status = await analyticsOAuthService.getStatus();
    expect(status.yandexAgencyConnected).toBe(true);
    expect(status.yandexAgencyLogin).toBe("nosova-e2024@yandex.ru");
    expect(JSON.stringify(status)).not.toContain("y0_agency_super_secret_token_12345");
  });

  it("rejects invalid agency OAuth token with 401/403 from Yandex", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ message: "Invalid token" }), {
        status: 403,
        headers: { "Content-Type": "application/json" },
      }),
    );

    await expect(
      analyticsOAuthService.saveAgencyYandexToken({
        oauthToken: "y0_bad_token",
      }),
    ).rejects.toThrow("Неверный OAuth-токен Яндекс Метрики");
    expect(mockPlatformRows.has("yandex")).toBe(false);
  });

  it("verifies guest counter access: allows edit and creates goals, warns on view-only", async () => {
    // Seed agency connection
    globalThis.fetch = vi.fn().mockImplementation(async (url: string | URL | Request) => {
      const urlStr = String(url);
      if (urlStr.includes("management/v1/counters")) {
        return new Response(JSON.stringify({ rows: 2, counters: [] }), { status: 200 });
      }
      if (urlStr.includes("login.yandex.ru/info")) {
        return new Response(JSON.stringify({ default_email: "nosova-e2024@yandex.ru" }), {
          status: 200,
        });
      }
      return new Response("Not found", { status: 404 });
    });
    await analyticsOAuthService.saveAgencyYandexToken({ oauthToken: "y0_valid_agency_tok" });

    // 1. Edit permission -> canWrite: true, goals created
    const createdGoalUrls: string[] = [];
    globalThis.fetch = vi
      .fn()
      .mockImplementation(async (url: string | URL | Request, init?: RequestInit) => {
        const urlStr = String(url);
        if (urlStr.endsWith("/counter/114652174")) {
          return new Response(
            JSON.stringify({
              counter: {
                id: 114652174,
                name: "ServiceRu",
                site: "serviceru.ru",
                permission: "edit",
              },
            }),
            { status: 200 },
          );
        }
        if (urlStr.endsWith("/counter/114652174/goals") && (!init?.method || init.method === "GET")) {
          return new Response(
            JSON.stringify({ goals: [{ conditions: [{ url: "lead" }] }] }),
            { status: 200 },
          );
        }
        if (urlStr.endsWith("/counter/114652174/goals") && init?.method === "POST") {
          const parsed = JSON.parse(String(init.body || "{}")) as {
            goal?: { conditions?: Array<{ url?: string }> };
          };
          const goalUrl = parsed.goal?.conditions?.[0]?.url;
          if (goalUrl) createdGoalUrls.push(goalUrl);
          return new Response(JSON.stringify({ goal: { id: 1 } }), { status: 200 });
        }
        return new Response("Not found", { status: 404 });
      });

    const editResult = await analyticsOAuthService.verifyAgencyCounterAccess("114652174", true);
    expect(editResult.canWrite).toBe(true);
    expect(editResult.permission).toBe("edit");
    expect(editResult.warning).toBeNull();
    expect(editResult.createdGoals).toContain("purchase");
    expect(editResult.createdGoals).not.toContain("lead");
    expect(createdGoalUrls).toContain("purchase");

    // 2. View-only permission -> canWrite: false + warning, no goal creation
    globalThis.fetch = vi.fn().mockImplementation(async (url: string | URL | Request) => {
      const urlStr = String(url);
      if (urlStr.endsWith("/counter/99900011")) {
        return new Response(
          JSON.stringify({
            counter: {
              id: 99900011,
              name: "ReadOnlySite",
              site: "ro.example.com",
              permission: "view",
            },
          }),
          { status: 200 },
        );
      }
      throw new Error(`Unexpected request: ${urlStr}`);
    });

    const viewResult = await analyticsOAuthService.verifyAgencyCounterAccess("99900011", true);
    expect(viewResult.canWrite).toBe(false);
    expect(viewResult.createdGoals).toEqual([]);
    expect(viewResult.warning).toContain("Редактирование");
  });

  it("does not copy agency token into tenant integration and resolves it during test dispatch", async () => {
    // Reject creation when agency token is absent
    await expect(
      analyticsIntegrationsService.createIntegration("tenant-voxly", {
        provider: "yandex",
        name: "serviceru.ru",
        siteUrl: "https://serviceru.ru/",
        counterId: "114652174",
        authMode: "platform_agency",
      }),
    ).rejects.toThrow("Агентский аккаунт Яндекс Метрики не подключён");

    // Seed agency connection
    globalThis.fetch = vi.fn().mockImplementation(async (url: string | URL | Request) => {
      const urlStr = String(url);
      if (urlStr.includes("management/v1/counters")) {
        return new Response(JSON.stringify({ rows: 1, counters: [] }), { status: 200 });
      }
      if (urlStr.includes("login.yandex.ru/info")) {
        return new Response(JSON.stringify({ default_email: "nosova-e2024@yandex.ru" }), {
          status: 200,
        });
      }
      return new Response("Not found", { status: 404 });
    });
    await analyticsOAuthService.saveAgencyYandexToken({ oauthToken: "y0_agency_runtime_token" });

    const created = await analyticsIntegrationsService.createIntegration("tenant-voxly", {
      provider: "yandex",
      name: "serviceru.ru",
      siteUrl: "https://serviceru.ru/",
      counterId: "114652174",
      authMode: "platform_agency",
      credentials: { counterId: "114652174", oauthToken: "should_not_be_stored" },
    });

    expect(created.authMode).toBe("platform_agency");
    expect(mockInsertedIntegrations).toHaveLength(1);
    expect(mockInsertedIntegrations[0]?.configJson).not.toContain("should_not_be_stored");
    expect(mockInsertedIntegrations[0]?.configJson).not.toContain("y0_agency_runtime_token");

    // Test dispatch resolves decrypted agency token
    let seenAuthHeader = "";
    globalThis.fetch = vi
      .fn()
      .mockImplementation(async (url: string | URL | Request, init?: RequestInit) => {
        const urlStr = String(url);
        const headers = (init?.headers || {}) as Record<string, string>;
        if (urlStr.endsWith("/counter/114652174")) {
          seenAuthHeader = headers.Authorization || "";
          return new Response(
            JSON.stringify({ counter: { id: 114652174, name: "ServiceRu" } }),
            { status: 200 },
          );
        }
        if (urlStr.includes("/offline_conversions/upload")) {
          return new Response(JSON.stringify({ uploading: { id: 777 } }), { status: 200 });
        }
        return new Response("Not found", { status: 404 });
      });

    const row: AnalyticsIntegrationRow = {
      id: "int-agency-1",
      tenant_id: "tenant-voxly",
      provider: "yandex",
      site_name: "serviceru.ru",
      name: "serviceru.ru",
      site_url: "https://serviceru.ru/",
      counter_id: "114652174",
      channel_account_id: null,
      is_default: true,
      auth_mode: "platform_agency",
      config: { counterId: "114652174" },
      is_active: true,
      created_at: new Date(),
      updated_at: new Date(),
    };

    const testResult = await conversionDispatcher.testSingleIntegration("tenant-voxly", row);
    expect(testResult.success).toBe(true);
    expect(testResult.status).toBe(200);
    expect(seenAuthHeader).toBe("OAuth y0_agency_runtime_token");
  });
});
