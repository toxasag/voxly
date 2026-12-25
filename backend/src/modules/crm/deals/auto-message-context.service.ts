import { query, queryOne } from "../../../db/client.js";
import { toIsoOrNull } from "../../../lib/date.utils.js";

// ---------------------------------------------------------------------------
// Универсальный сборщик CRM-контекста для AI-генерации автосообщений.
//
// Работает под любую нишу (сервисный центр, продажи товаров, юристы, услуги,
// международные порталы). Отсекает технический веб-трекинг из custom_fields
// и плейсхолдеры вида «Посетитель сайта (3392)», ограничивает размер контекста
// для предсказуемой стоимости и качества ответа LLM.
// ---------------------------------------------------------------------------

export type AutoMessageContextDepth =
  | "last_deal"
  | "last_deal_with_items"
  | "all_contact_deals";

export interface AutoMessageContextItem {
  itemType: string;
  name: string;
  quantity: number;
  unit: string;
  totalAmount: number;
}

export interface AutoMessageContextRepair {
  ticketNumber: string;
  equipment: string;
  defect: string;
  status: string;
  warrantyDays: number;
  finalCost: number | null;
  works: string[];
  parts: string[];
}

export interface AutoMessageContextMessage {
  direction: string;
  sender: string;
  content: string;
  createdAt: string;
}

export interface AutoMessageContextPastDeal {
  title: string;
  stageName: string;
  budget: number;
  currency: string;
  closedAt: string | null;
  itemsSummary: string[];
  equipmentSummary: string[];
}

export interface AutoMessageContextDTO {
  tenantName: string;
  agentId: string | null;
  companyName: string;
  companyProfileSummary: string | null;
  consultantName: string | null;
  contact: {
    id: string | null;
    displayName: string | null;
    companyName: string | null;
    city: string | null;
    isPersonal: boolean;
    suppressDealCreation: boolean;
    autoMessagesOptOut?: boolean;
  };
  deal: {
    id: string;
    title: string;
    description: string;
    budget: number;
    currency: string;
    stageName: string;
    isWon: boolean;
    isLost: boolean;
    createdAt: string;
    closedAt: string | null;
    customFields: Record<string, string | number | boolean>;
  };
  notes: string[];
  recentMessages: AutoMessageContextMessage[];
  items: AutoMessageContextItem[];
  repairs: AutoMessageContextRepair[];
  pastDeals: AutoMessageContextPastDeal[];
  totalContactDealsCount: number;
  wonContactDealsCount: number;
  depth: AutoMessageContextDepth;
}

const TECHNICAL_CUSTOM_FIELD_KEYS = new Set([
  "device_info",
  "device_fingerprint",
  "webchat_visitor_id",
  "ym_uid",
  "ga_id",
  "click_ids",
  "cookies",
  "remote ip",
  "user agent",
  "powered by",
  "ai_paused_reason",
  "page_history",
  "visit_count",
  "referrer",
  "utm_tags",
  "business_connection_id",
  "idempotency_key",
  "lead_session_id",
  "lead_stage",
  "draft_reason",
  "is_draft",
  "merged_into",
  "tranid",
  "time",
  "date",
  "page_url",
  "page url",
  "geo",
]);

const PLACEHOLDER_NAME_RE =
  /^(посетитель(\s+сайта)?|клиент|аноним|неизвестн|visitor|guest|user|unknown|client|test\s*user)/i;

/**
 * Определяет, является ли имя контакта техническим плейсхолдером,
 * который нельзя подставлять в живое обращение клиенту.
 */
export function isPlaceholderContactName(rawName: string | null | undefined): boolean {
  if (!rawName) return true;
  const trimmed = rawName.trim();
  if (trimmed.length === 0) return true;
  if (PLACEHOLDER_NAME_RE.test(trimmed)) return true;
  // Только цифры, скобки и спецсимволы
  if (!/[a-zA-Zа-яА-ЯёЁ\u0590-\u05FF]/.test(trimmed)) return true;
  // Слишком похоже на технический ID без пробелов длиной >= 12
  if (!trimmed.includes(" ") && trimmed.length >= 12 && /\d{4,}/.test(trimmed)) return true;
  return false;
}

/**
 * Очищает deals.custom_fields от технических ключей веб-аналитики и ботов.
 */
export function sanitizeCustomFields(
  raw: Record<string, unknown> | null | undefined,
): Record<string, string | number | boolean> {
  if (!raw || typeof raw !== "object") return {};
  const result: Record<string, string | number | boolean> = {};
  let count = 0;

  for (const [key, value] of Object.entries(raw)) {
    if (count >= 15) break;
    const normalizedKey = key.trim().toLowerCase();
    if (TECHNICAL_CUSTOM_FIELD_KEYS.has(normalizedKey)) continue;
    if (value === null || value === undefined) continue;

    if (typeof value === "string") {
      const trimmed = value.trim();
      if (!trimmed) continue;
      result[key] = trimmed.length > 200 ? `${trimmed.slice(0, 200)}…` : trimmed;
      count += 1;
    } else if (typeof value === "number" && Number.isFinite(value)) {
      result[key] = value;
      count += 1;
    } else if (typeof value === "boolean") {
      result[key] = value;
      count += 1;
    }
  }

  return result;
}

function truncateText(text: string, maxLen: number): string {
  const clean = text.trim();
  return clean.length > maxLen ? `${clean.slice(0, maxLen)}…` : clean;
}

export class AutoMessageContextService {
  /**
   * Собирает очищенный универсальный контекст сделки для заданной глубины анализа.
   */
  async buildContext(
    tenantId: string,
    dealId: string,
    depth: AutoMessageContextDepth,
  ): Promise<AutoMessageContextDTO | null> {
    const dealRow = await queryOne<{
      id: string;
      title: string;
      description: string;
      budget: string | number;
      currency: string;
      custom_fields: Record<string, unknown> | null;
      created_at: Date | string;
      closed_at: Date | string | null;
      stage_name: string;
      is_won: boolean;
      is_lost: boolean;
      tenant_name: string;
      contact_id: string | null;
      first_name: string | null;
      last_name: string | null;
      company_name: string | null;
      city: string | null;
      is_personal: boolean | null;
      suppress_deal_creation: boolean | null;
      auto_messages_opt_out?: boolean | null;
    }>(
      `SELECT d.id, d.title, d.description, d.budget, d.currency, d.custom_fields,
              d.created_at, d.closed_at,
              s.name AS stage_name, s.is_won, s.is_lost,
              t.name AS tenant_name,
              d.contact_id,
              c.first_name, c.last_name, c.company_name, c.city,
              c.is_personal, c.suppress_deal_creation, c.auto_messages_opt_out
       FROM deals d
       JOIN tenants t ON t.id = d.tenant_id
       JOIN stages s ON s.id = d.stage_id
       LEFT JOIN contacts c
         ON c.id = d.contact_id
        AND c.tenant_id = d.tenant_id
        AND c.deleted_at IS NULL
       WHERE d.tenant_id = $1 AND d.id = $2 AND d.deleted_at IS NULL`,
      [tenantId, dealId],
    );

    if (!dealRow) return null;

    const agentRow = await queryOne<{
      id: string;
      company_name_override: string | null;
      company_profile_summary: string | null;
      consultant_name: string | null;
    }>(
      `SELECT id, company_name_override, company_profile_summary, consultant_name
       FROM ai_agents
       WHERE tenant_id = $1 AND deleted_at IS NULL
       ORDER BY (status = 'active') DESC, created_at ASC
       LIMIT 1`,
      [tenantId],
    );

    const rawContactName = [dealRow.first_name, dealRow.last_name]
      .filter((p): p is string => typeof p === "string" && p.trim().length > 0)
      .join(" ")
      .trim();

    const displayName = isPlaceholderContactName(rawContactName) ? null : rawContactName;

    // Последние заметки сделки
    const noteRows = await query<{ title: string; body: string }>(
      `SELECT n.title, n.body
       FROM notes n
       LEFT JOIN note_targets nt
         ON nt.note_id = n.id AND nt.tenant_id = n.tenant_id
       WHERE n.tenant_id = $1
         AND n.deleted_at IS NULL
         AND (n.deal_id = $2 OR (nt.target_type = 'deal' AND nt.target_id = $2))
       ORDER BY n.created_at DESC
       LIMIT 5`,
      [tenantId, dealId],
    );

    const notes = noteRows
      .map((n) => [n.title, n.body].filter((p) => p && p.trim().length > 0).join(": "))
      .filter((t) => t.length > 0)
      .map((t) => truncateText(t, 300));

    // Последние содержательные сообщения переписки (включая расшифровки голосовых)
    const msgRows = await query<{
      direction: string;
      source: string;
      sender_name: string;
      content: string;
      metadata: Record<string, unknown> | null;
      created_at: Date | string;
    }>(
      `SELECT direction, source, sender_name, content, metadata, created_at
       FROM deal_messages
       WHERE tenant_id = $1
         AND deal_id = $2
         AND source != 'system'
       ORDER BY created_at DESC
       LIMIT 12`,
      [tenantId, dealId],
    );

    const recentMessages: AutoMessageContextMessage[] = [...msgRows]
      .reverse()
      .map((m) => {
        const transcriptObj = m.metadata?.transcript as { text?: unknown } | undefined;
        const transcriptText =
          typeof transcriptObj?.text === "string" ? transcriptObj.text.trim() : "";
        const effectiveContent = transcriptText
          ? `[Голосовое]: ${transcriptText}`
          : (m.content ?? "").trim();
        return {
          direction: m.direction,
          sender: m.direction === "inbound" ? "Клиент" : "Сотрудник",
          content: truncateText(effectiveContent, 400),
          createdAt: toIsoOrNull(m.created_at) ?? new Date().toISOString(),
        };
      })
      .filter((m) => m.content.length > 0);

    const items: AutoMessageContextItem[] = [];
    const repairs: AutoMessageContextRepair[] = [];

    if (depth === "last_deal_with_items" || depth === "all_contact_deals") {
      // 1. Позиции товаров и услуг сделки
      const dealItemRows = await query<{
        item_type: string;
        name: string;
        quantity: string | number;
        unit: string;
        total_amount: string | number;
      }>(
        `SELECT item_type, name, quantity, unit, total_amount
         FROM deal_items
         WHERE tenant_id = $1 AND deal_id = $2
         ORDER BY sort_order ASC, created_at ASC
         LIMIT 25`,
        [tenantId, dealId],
      );

      for (const item of dealItemRows) {
        items.push({
          itemType: item.item_type,
          name: item.name,
          quantity: Number(item.quantity),
          unit: item.unit || "шт",
          totalAmount: Number(item.total_amount),
        });
      }

      // 2. Если deal_items пуст — проверяем счета/КП по сделке
      if (items.length === 0) {
        const invoiceItemRows = await query<{
          description: string;
          quantity: string | number;
          total: string | number;
        }>(
          `SELECT ii.description, ii.quantity, ii.total
           FROM invoice_items ii
           JOIN invoices i ON i.id = ii.invoice_id
           WHERE i.tenant_id = $1 AND i.deal_id = $2 AND i.deleted_at IS NULL
           ORDER BY ii.created_at ASC
           LIMIT 20`,
          [tenantId, dealId],
        );
        for (const item of invoiceItemRows) {
          items.push({
            itemType: "invoice_item",
            name: item.description,
            quantity: Number(item.quantity),
            unit: "шт",
            totalAmount: Number(item.total),
          });
        }
      }

      // 3. Наряды сервисного центра (работы и запчасти)
      const repairRows = await query<{
        id: string;
        ticket_number: string;
        equipment_type: string;
        equipment_brand: string;
        equipment_model: string;
        defect_description: string;
        status: string;
        warranty_days: number;
        final_cost: string | number | null;
      }>(
        `SELECT id, ticket_number, equipment_type, equipment_brand, equipment_model,
                defect_description, status, warranty_days, final_cost
         FROM repair_orders
         WHERE tenant_id = $1 AND deal_id = $2 AND deleted_at IS NULL
         ORDER BY created_at ASC
         LIMIT 10`,
        [tenantId, dealId],
      );

      for (const ro of repairRows) {
        const [workRows, partRows] = await Promise.all([
          query<{ description: string }>(
            `SELECT description FROM repair_works
             WHERE tenant_id = $1 AND repair_order_id = $2
             ORDER BY created_at ASC
             LIMIT 20`,
            [tenantId, ro.id],
          ),
          query<{ name: string; quantity: number }>(
            `SELECT name, quantity FROM repair_parts
             WHERE tenant_id = $1 AND repair_order_id = $2
             ORDER BY created_at ASC
             LIMIT 20`,
            [tenantId, ro.id],
          ),
        ]);

        const equipment = [ro.equipment_type, ro.equipment_brand, ro.equipment_model]
          .filter((p) => p && p.trim().length > 0)
          .join(" ");

        repairs.push({
          ticketNumber: ro.ticket_number,
          equipment,
          defect: truncateText(ro.defect_description ?? "", 200),
          status: ro.status,
          warrantyDays: ro.warranty_days,
          finalCost: ro.final_cost !== null ? Number(ro.final_cost) : null,
          works: workRows.map((w) => w.description).filter(Boolean),
          parts: partRows.map((p) => (p.quantity > 1 ? `${p.name} x${p.quantity}` : p.name)),
        });
      }
    }

    // История других сделок контакта (при depth === 'all_contact_deals')
    const pastDeals: AutoMessageContextPastDeal[] = [];
    let totalContactDealsCount = 1;
    let wonContactDealsCount = dealRow.is_won ? 1 : 0;

    if (depth === "all_contact_deals" && dealRow.contact_id) {
      const statsRow = await queryOne<{ total_cnt: string; won_cnt: string }>(
        `SELECT count(*)::text AS total_cnt,
                count(*) FILTER (WHERE s.is_won = true)::text AS won_cnt
         FROM deals d
         JOIN stages s ON s.id = d.stage_id
         WHERE d.tenant_id = $1 AND d.contact_id = $2 AND d.deleted_at IS NULL`,
        [tenantId, dealRow.contact_id],
      );
      totalContactDealsCount = Number(statsRow?.total_cnt ?? 1);
      wonContactDealsCount = Number(statsRow?.won_cnt ?? (dealRow.is_won ? 1 : 0));

      const pastDealRows = await query<{
        id: string;
        title: string;
        stage_name: string;
        budget: string | number;
        currency: string;
        closed_at: Date | string | null;
      }>(
        `SELECT d.id, d.title, s.name AS stage_name, d.budget, d.currency, d.closed_at
         FROM deals d
         JOIN stages s ON s.id = d.stage_id
         WHERE d.tenant_id = $1
           AND d.contact_id = $2
           AND d.id <> $3
           AND d.deleted_at IS NULL
         ORDER BY COALESCE(d.closed_at, d.updated_at) DESC
         LIMIT 5`,
        [tenantId, dealRow.contact_id, dealId],
      );

      for (const pd of pastDealRows) {
        const [pdItems, pdRepairs] = await Promise.all([
          query<{ name: string }>(
            `SELECT name FROM deal_items
             WHERE tenant_id = $1 AND deal_id = $2
             ORDER BY sort_order ASC LIMIT 10`,
            [tenantId, pd.id],
          ),
          query<{ equipment_brand: string; equipment_model: string }>(
            `SELECT equipment_brand, equipment_model FROM repair_orders
             WHERE tenant_id = $1 AND deal_id = $2 AND deleted_at IS NULL
             ORDER BY created_at DESC LIMIT 5`,
            [tenantId, pd.id],
          ),
        ]);

        pastDeals.push({
          title: pd.title,
          stageName: pd.stage_name,
          budget: Number(pd.budget),
          currency: pd.currency || "RUB",
          closedAt: toIsoOrNull(pd.closed_at),
          itemsSummary: pdItems.map((i) => i.name).filter(Boolean),
          equipmentSummary: pdRepairs
            .map((r) => [r.equipment_brand, r.equipment_model].filter(Boolean).join(" "))
            .filter(Boolean),
        });
      }
    }

    return {
      tenantName: dealRow.tenant_name,
      agentId: agentRow?.id ?? null,
      companyName:
        agentRow?.company_name_override && agentRow.company_name_override.trim().length > 0
          ? agentRow.company_name_override.trim()
          : dealRow.tenant_name,
      companyProfileSummary: agentRow?.company_profile_summary
        ? truncateText(agentRow.company_profile_summary, 700)
        : null,
      consultantName: agentRow?.consultant_name ?? null,
      contact: {
        id: dealRow.contact_id,
        displayName,
        companyName: dealRow.company_name && dealRow.company_name.trim() ? dealRow.company_name.trim() : null,
        city: dealRow.city && dealRow.city.trim() ? dealRow.city.trim() : null,
        isPersonal: Boolean(dealRow.is_personal),
        suppressDealCreation: Boolean(dealRow.suppress_deal_creation),
        autoMessagesOptOut: Boolean(dealRow.auto_messages_opt_out),
      },
      deal: {
        id: dealRow.id,
        title: dealRow.title,
        description: truncateText(dealRow.description ?? "", 400),
        budget: Number(dealRow.budget),
        currency: dealRow.currency || "RUB",
        stageName: dealRow.stage_name,
        isWon: dealRow.is_won,
        isLost: dealRow.is_lost,
        createdAt: toIsoOrNull(dealRow.created_at) ?? new Date().toISOString(),
        closedAt: toIsoOrNull(dealRow.closed_at),
        customFields: sanitizeCustomFields(dealRow.custom_fields),
      },
      notes,
      recentMessages,
      items,
      repairs,
      pastDeals,
      totalContactDealsCount,
      wonContactDealsCount,
      depth,
    };
  }
}
