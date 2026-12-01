import { withTenant } from "../../db/client.js";
import { AppError, NotFoundError } from "../../plugins/errorHandler.js";
import { crawlWebsiteDetailed, validateUrl, type CrawledPage } from "../ai/site-crawler.js";

export type WebsiteScanMode = "standard" | "full";
export type WebsiteScanStatus = "idle" | "scanning" | "ready" | "failed";

export interface RecentScannedPageDTO {
  url: string;
  title: string;
}

export interface ScanHistoryItemDTO {
  scanned_at: string;
  pages_count: number;
  status: "ready" | "failed";
  mode: WebsiteScanMode;
}

export interface TenantWebsiteScanDTO {
  id: string;
  url: string;
  domain: string;
  status: WebsiteScanStatus;
  error_message: string;
  total_discovered: number;
  pages_scanned: number;
  pages_with_content: number;
  pages_indexed: number;
  service_pages: number;
  pricing_pages: number;
  contact_pages: number;
  about_pages: number;
  avg_images_per_page: number;
  pdf_pages: number;
  recent_pages: RecentScannedPageDTO[];
  scan_history: ScanHistoryItemDTO[];
  last_scanned_at: string | null;
  created_at: string;
  updated_at: string;
}

interface WebsiteScanRow {
  id: string;
  url: string;
  domain: string;
  status: WebsiteScanStatus;
  error_message: string;
  total_discovered: number;
  pages_scanned: number;
  pages_with_content: number;
  pages_indexed: number;
  service_pages: number;
  pricing_pages: number;
  contact_pages: number;
  about_pages: number;
  avg_images_per_page: string | number;
  pdf_pages: number;
  recent_pages: RecentScannedPageDTO[] | null;
  scan_history: ScanHistoryItemDTO[] | null;
  last_scanned_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

function toDTO(row: WebsiteScanRow, kbIndexedOverride?: number): TenantWebsiteScanDTO {
  const indexed = kbIndexedOverride !== undefined
    ? Math.max(row.pages_indexed, kbIndexedOverride)
    : row.pages_indexed;

  return {
    id: row.id,
    url: row.url,
    domain: row.domain,
    status: row.status,
    error_message: row.error_message || "",
    total_discovered: row.total_discovered,
    pages_scanned: row.pages_scanned,
    pages_with_content: row.pages_with_content,
    pages_indexed: Math.min(indexed, row.pages_scanned > 0 ? row.pages_scanned : indexed),
    service_pages: row.service_pages,
    pricing_pages: row.pricing_pages,
    contact_pages: row.contact_pages,
    about_pages: row.about_pages,
    avg_images_per_page: Number(row.avg_images_per_page ?? 0),
    pdf_pages: row.pdf_pages,
    recent_pages: Array.isArray(row.recent_pages) ? row.recent_pages : [],
    scan_history: Array.isArray(row.scan_history) ? row.scan_history : [],
    last_scanned_at: row.last_scanned_at ? new Date(row.last_scanned_at).toISOString() : null,
    created_at: new Date(row.created_at).toISOString(),
    updated_at: new Date(row.updated_at).toISOString(),
  };
}

function normalizeWebsiteUrl(rawUrl: string): { url: string; domain: string } {
  const trimmed = rawUrl.trim();
  const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = validateUrl(withProtocol);
  } catch (err) {
    throw new AppError(
      400,
      "INVALID_WEBSITE_URL",
      err instanceof Error ? err.message : "Некорректный адрес сайта",
    );
  }
  const domain = parsed.hostname.replace(/^www\./i, "").toLowerCase();
  return { url: parsed.origin, domain };
}

function classifyPage(page: CrawledPage): {
  isService: boolean;
  isPricing: boolean;
  isContact: boolean;
  isAbout: boolean;
} {
  const hay = `${page.path} ${page.title}`.toLowerCase();
  return {
    isService: /\/(service|services|uslugi|catalog|katalog|products|repair|remont|shop)/.test(hay) ||
      /(услуг|сервис|каталог|товар|ремонт)/.test(hay),
    isPricing: /\/(price|prices|pricing|tarif|tariff|cost|stoimost)/.test(hay) ||
      /(цен[аы]|прайс|тариф|стоимост)/.test(hay),
    isContact: /\/(contact|contacts|kontakty|address|requisites)/.test(hay) ||
      /(контакт|адрес|реквизит|как добраться|связаться)/.test(hay),
    isAbout: /\/(about|company|o-nas|o-kompanii|team)/.test(hay) ||
      /(о нас|о компании|наша команда)/.test(hay),
  };
}

export class WebsiteScanService {
  /**
   * Подтягивает известные сайты из custom_pricing и wizard_config ИИ-ботов,
   * если их ещё нет в tenant_website_scans, и возвращает все сайты тенанта.
   */
  async listSites(tenantId: string): Promise<TenantWebsiteScanDTO[]> {
    return withTenant(tenantId, async (tx) => {
      const candidateUrls: string[] = [];

      const tenantRow = await tx.queryOne<{ website: string | null }>(
        `SELECT custom_pricing->>'website' AS website FROM tenants WHERE id = $1`,
        [tenantId],
      );
      if (tenantRow?.website) {
        candidateUrls.push(tenantRow.website);
      }

      const agentRows = await tx.query<{ website_url: string | null }>(
        `SELECT DISTINCT wizard_config->>'website_url' AS website_url
         FROM ai_agents
         WHERE tenant_id = $1 AND deleted_at IS NULL AND COALESCE(wizard_config->>'website_url', '') <> ''`,
        [tenantId],
      );
      for (const r of agentRows) {
        if (r.website_url) candidateUrls.push(r.website_url);
      }

      for (const raw of candidateUrls) {
        try {
          const { url, domain } = normalizeWebsiteUrl(raw);
          await tx.query(
            `INSERT INTO tenant_website_scans (tenant_id, url, domain, status)
             VALUES ($1, $2, $3, 'idle')
             ON CONFLICT (tenant_id, domain) DO NOTHING`,
            [tenantId, url, domain],
          );
        } catch {
          // Игнорируем невалидные URL из старых конфигов
        }
      }

      const rows = await tx.query<WebsiteScanRow>(
        `SELECT id, url, domain, status, error_message,
                total_discovered, pages_scanned, pages_with_content, pages_indexed,
                service_pages, pricing_pages, contact_pages, about_pages,
                avg_images_per_page, pdf_pages, recent_pages, scan_history,
                last_scanned_at, created_at, updated_at
         FROM tenant_website_scans
         WHERE tenant_id = $1
         ORDER BY created_at ASC`,
        [tenantId],
      );

      const results: TenantWebsiteScanDTO[] = [];
      for (const row of rows) {
        const kbCountRow = await tx.queryOne<{ count: string }>(
          `SELECT count(*)::text AS count
           FROM knowledge_base_documents
           WHERE tenant_id = $1 AND status = 'ready' AND filename ILIKE $2`,
          [tenantId, `%${row.domain}%`],
        );
        const kbCount = Number(kbCountRow?.count ?? 0);
        results.push(toDTO(row, kbCount));
      }

      return results;
    });
  }

  /**
   * Добавляет сайт (при необходимости) и запускает фоновое сканирование.
   */
  async startScan(
    tenantId: string,
    rawUrl: string,
    mode: WebsiteScanMode = "standard",
  ): Promise<TenantWebsiteScanDTO> {
    const { url, domain } = normalizeWebsiteUrl(rawUrl);

    const row = await withTenant(tenantId, async (tx) => {
      return tx.queryOneOrThrow<WebsiteScanRow>(
        `INSERT INTO tenant_website_scans (tenant_id, url, domain, status, error_message)
         VALUES ($1, $2, $3, 'scanning', '')
         ON CONFLICT (tenant_id, domain) DO UPDATE
         SET url = EXCLUDED.url,
             status = 'scanning',
             error_message = '',
             updated_at = now()
         RETURNING id, url, domain, status, error_message,
                   total_discovered, pages_scanned, pages_with_content, pages_indexed,
                   service_pages, pricing_pages, contact_pages, about_pages,
                   avg_images_per_page, pdf_pages, recent_pages, scan_history,
                   last_scanned_at, created_at, updated_at`,
        [tenantId, url, domain],
      );
    });

    void this.runScanJob(row.id, tenantId, url, mode);
    return toDTO(row);
  }

  /**
   * Повторное сканирование существующего сайта по ID.
   */
  async rescan(
    tenantId: string,
    scanId: string,
    mode: WebsiteScanMode = "standard",
  ): Promise<TenantWebsiteScanDTO> {
    const existing = await withTenant(tenantId, async (tx) => {
      return tx.queryOne<{ id: string; url: string }>(
        `SELECT id, url FROM tenant_website_scans WHERE id = $1 AND tenant_id = $2`,
        [scanId, tenantId],
      );
    });

    if (!existing) {
      throw new NotFoundError("Сайт не найден");
    }

    return this.startScan(tenantId, existing.url, mode);
  }

  /**
   * Удаление данных сканирования для сайта.
   */
  async deleteScan(tenantId: string, scanId: string): Promise<void> {
    const deleted = await withTenant(tenantId, async (tx) => {
      return tx.queryOne<{ id: string }>(
        `DELETE FROM tenant_website_scans WHERE id = $1 AND tenant_id = $2 RETURNING id`,
        [scanId, tenantId],
      );
    });

    if (!deleted) {
      throw new NotFoundError("Данные сканирования не найдены");
    }
  }

  private async runScanJob(
    scanId: string,
    tenantId: string,
    url: string,
    mode: WebsiteScanMode,
  ): Promise<void> {
    const maxPages = mode === "full" ? 100 : 40;
    try {
      const { pages, totalDiscovered } = await crawlWebsiteDetailed(url, {
        maxPages,
        timeoutMs: 12_000,
      });

      let servicePages = 0;
      let pricingPages = 0;
      let contactPages = 0;
      let aboutPages = 0;
      let totalImages = 0;
      let pdfPages = 0;

      for (const page of pages) {
        const cls = classifyPage(page);
        if (cls.isService) servicePages++;
        if (cls.isPricing) pricingPages++;
        if (cls.isContact) contactPages++;
        if (cls.isAbout) aboutPages++;
        totalImages += page.imageCount ?? 0;
        if (page.hasPdfLinks) pdfPages++;
      }

      const pagesScanned = pages.length;
      const pagesWithContent = pages.filter((p) => p.text.trim().length >= 60).length;
      const avgImages = pagesScanned > 0 ? Number((totalImages / pagesScanned).toFixed(1)) : 0;
      const recentPages: RecentScannedPageDTO[] = pages.slice(0, 20).map((p) => ({
        url: p.url,
        title: p.title,
      }));
      const nowIso = new Date().toISOString();

      await withTenant(tenantId, async (tx) => {
        const current = await tx.queryOne<{
          domain: string;
          scan_history: ScanHistoryItemDTO[] | null;
        }>(
          `SELECT domain, scan_history FROM tenant_website_scans WHERE id = $1 AND tenant_id = $2`,
          [scanId, tenantId],
        );
        if (!current) return;

        const kbCountRow = await tx.queryOne<{ count: string }>(
          `SELECT count(*)::text AS count
           FROM knowledge_base_documents
           WHERE tenant_id = $1 AND status = 'ready' AND filename ILIKE $2`,
          [tenantId, `%${current.domain}%`],
        );
        const kbCount = Number(kbCountRow?.count ?? 0);

        const prevHistory = Array.isArray(current.scan_history) ? current.scan_history : [];
        const nextHistory: ScanHistoryItemDTO[] = [
          {
            scanned_at: nowIso,
            pages_count: pagesScanned,
            status: "ready" as const,
            mode,
          },
          ...prevHistory,
        ].slice(0, 15);

        await tx.query(
          `UPDATE tenant_website_scans
           SET status = 'ready',
               error_message = '',
               total_discovered = $1,
               pages_scanned = $2,
               pages_with_content = $3,
               pages_indexed = $4,
               service_pages = $5,
               pricing_pages = $6,
               contact_pages = $7,
               about_pages = $8,
               avg_images_per_page = $9,
               pdf_pages = $10,
               recent_pages = $11::jsonb,
               scan_history = $12::jsonb,
               last_scanned_at = now(),
               updated_at = now()
           WHERE id = $13 AND tenant_id = $14`,
          [
            totalDiscovered,
            pagesScanned,
            pagesWithContent,
            Math.max(kbCount, pagesWithContent),
            servicePages,
            pricingPages,
            contactPages,
            aboutPages,
            avgImages,
            pdfPages,
            JSON.stringify(recentPages),
            JSON.stringify(nextHistory),
            scanId,
            tenantId,
          ],
        );
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Ошибка сканирования сайта";
      await withTenant(tenantId, async (tx) => {
        await tx.query(
          `UPDATE tenant_website_scans
           SET status = 'failed',
               error_message = $1,
               updated_at = now()
           WHERE id = $2 AND tenant_id = $3`,
          [msg.slice(0, 500), scanId, tenantId],
        );
      });
    }
  }
}
