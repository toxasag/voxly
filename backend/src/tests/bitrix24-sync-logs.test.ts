import { describe, expect, it, vi, beforeEach } from "vitest";
import { bitrix24Service } from "../modules/integrations/bitrix24/bitrix24.service.js";
import * as dbClient from "../db/client.js";

describe("Bitrix24 Sync Logs and Retry Service", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe("getSyncLogs", () => {
    it("returns enriched DTO list, summary counters, and filtered total count for tenant", async () => {
      vi.spyOn(dbClient, "queryOne")
        .mockResolvedValueOnce({
          sent_count: "65",
          failed_count: "13",
          pending_count: "1",
          skipped_count: "299",
        })
        .mockResolvedValueOnce({ count: "2" });

      vi.spyOn(dbClient, "query").mockResolvedValueOnce([
        {
          id: "log-1",
          deal_id: "deal-1",
          deal_title: "Заявка с сайта",
          contact_name: "Иван Иванов",
          contact_phone: "+79001112233",
          stage_name: "Новый лид",
          status: "success",
          bitrix_lead_id: "1002443",
          response_status: 200,
          error_message: null,
          lead_source: "site_widget",
          widget_name: "МФЦ Виджет",
          source_id: "UC_0Q8JM0",
          webhook_url: "https://bankirromsk.ru/rest/261/token/crm.lead.add.json",
          request_payload: { fields: { TITLE: "Заявка", SOURCE_ID: "UC_0Q8JM0" } },
          response_body: { result: 1002443 },
          created_at: new Date("2026-11-10T09:57:09.571Z"),
        },
        {
          id: "log-2",
          deal_id: "deal-2",
          deal_title: "Входящий звонок",
          contact_name: "Петр",
          contact_phone: "+79112223344",
          stage_name: "Новый лид",
          status: "error",
          bitrix_lead_id: null,
          response_status: 400,
          error_message: "Таймаут соединения с Битрикс24 (60 с)",
          lead_source: "manual",
          widget_name: null,
          source_id: "UC_VWN1ZK",
          webhook_url: "https://bankirromsk.ru/rest/261/token/crm.lead.add.json",
          request_payload: null,
          response_body: { error: "INVALID_URL" },
          created_at: new Date("2026-11-10T10:00:00.000Z"),
        },
      ]);

      const result = await bitrix24Service.getSyncLogs("test-tenant", 20, 0);

      expect(result.total).toBe(2);
      expect(result.summary).toEqual({
        total: 79,
        sent: 65,
        failed: 13,
        pending: 1,
        skipped: 299,
      });
      expect(result.logs).toHaveLength(2);
      const [first, second] = result.logs;
      expect(first?.id).toBe("log-1");
      expect(first?.status).toBe("success");
      expect(first?.delivery_status).toBe("sent");
      expect(first?.bitrix_lead_id).toBe("1002443");
      expect(first?.source_id).toBe("UC_0Q8JM0");
      expect(first?.stage_name).toBe("Новый лид");
      expect(first?.channel_domain).toBe("bankirromsk.ru");
      expect(first?.created_at).toBe("2026-11-10T09:57:09.571Z");
      expect(second?.id).toBe("log-2");
      expect(second?.status).toBe("error");
      expect(second?.delivery_status).toBe("failed");
      expect(second?.error_message).toBe("Таймаут соединения с Битрикс24 (60 с)");
    });

    it("enforces safe boundary limits and passes status/search/sourceId SQL filters", async () => {
      vi.spyOn(dbClient, "queryOne")
        .mockResolvedValueOnce({
          sent_count: "10",
          failed_count: "2",
          pending_count: "0",
          skipped_count: "5",
        })
        .mockResolvedValueOnce({ count: "1" });
      const querySpy = vi.spyOn(dbClient, "query").mockResolvedValueOnce([]);

      await bitrix24Service.getSyncLogs("test-tenant", 500, -10, {
        status: "failed",
        search: "7916532",
        sourceId: "UC_VWN1ZK",
      });

      expect(querySpy).toHaveBeenCalledWith(
        expect.stringContaining("failed_rows"),
        ["test-tenant", "UC_VWN1ZK", "%7916532%", 100, 0],
      );
    });

    it("builds distinct SQL branches for sent, pending, skipped, and default all (excluding skipped)", async () => {
      const sqlStatements: string[] = [];
      vi.spyOn(dbClient, "queryOne").mockResolvedValue({
        sent_count: "0",
        failed_count: "0",
        pending_count: "0",
        skipped_count: "0",
        count: "0",
      });
      vi.spyOn(dbClient, "query").mockImplementation(async (sql: string) => {
        sqlStatements.push(sql);
        return [];
      });

      await bitrix24Service.getSyncLogs("t1", 25, 0, { status: "all" });
      await bitrix24Service.getSyncLogs("t1", 25, 0, { status: "sent" });
      await bitrix24Service.getSyncLogs("t1", 25, 0, { status: "pending" });
      await bitrix24Service.getSyncLogs("t1", 25, 0, { status: "skipped" });

      expect(sqlStatements[0]).toContain("IN ('success', 'error', 'pending')");
      expect(sqlStatements[1]).toContain("l.status = 'success'");
      expect(sqlStatements[2]).toContain("lead_notification_deliveries");
      expect(sqlStatements[3]).toContain("l.status = 'skipped'");
    });
  });

  describe("retryLeadSync", () => {
    it("finds deal by log id, extracts contacts and triggers sendLead", async () => {
      vi.spyOn(dbClient, "queryOne")
        .mockResolvedValueOnce({ deal_id: "deal-uuid-1", widget_id: "widget-uuid-1" })
        .mockResolvedValueOnce({
          id: "deal-uuid-1",
          tenant_id: "tenant-1",
          title: "Заявка с сайта",
          description: "Суть обращения",
          budget: 50000,
          currency: "RUB",
          custom_fields: { ym_uid: "12345678" },
          source_metadata: { geo: { city: "Москва" } },
          source_widget_id: "widget-uuid-1",
          contact_id: "contact-uuid-1",
          contact_first_name: "Алексей",
          contact_last_name: "Смирнов",
          contact_phone: "+79998887766",
          contact_email: "alex@mail.ru",
          contact_channel: "webchat",
          tenant_name: "Банкротство",
          tenant_slug: "bankrotstvo",
        });

      vi.spyOn(dbClient, "query").mockResolvedValueOnce([]);

      const sendLeadSpy = vi
        .spyOn(bitrix24Service, "sendLead")
        .mockResolvedValueOnce({ success: true, leadId: 1002445 });

      const res = await bitrix24Service.retryLeadSync("tenant-1", "log-uuid-1");

      expect(res.success).toBe(true);
      expect(res.leadId).toBe(1002445);
      expect(sendLeadSpy).toHaveBeenCalledWith(
        "tenant-1",
        expect.objectContaining({
          leadId: "deal-uuid-1",
          title: "Заявка с сайта",
          contactName: "Алексей Смирнов",
          phone: "+79998887766",
          email: "alex@mail.ru",
          yaClientId: "12345678",
          budget: 50000,
          sourceWidgetId: "widget-uuid-1",
        }),
      );
    });

    it("throws 404 AppError if deal is not found", async () => {
      vi.spyOn(dbClient, "queryOne")
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null);

      await expect(
        bitrix24Service.retryLeadSync("tenant-1", "log-uuid-1"),
      ).rejects.toThrow("Сделка не найдена для повторной отправки в Битрикс24");
    });
  });
});
