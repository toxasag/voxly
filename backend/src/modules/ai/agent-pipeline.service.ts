import { query, queryOne, transaction } from "../../db/client.js";
import {
  GatewayChatProvider,
  type ChatProvider,
} from "../../services/chat.service.js";
import { calculateAiCharge, isAiModelId, type AiModelId } from "./ai-pricing.js";
import {
  buildSystemPrompt,
  buildRetrievedFactsContext,
  parseAgentReply,
  type AgentReply,
} from "./agent-reply.js";
import { KnowledgeBaseService } from "./knowledge.service.js";
import { SalesLearnService } from "./sales-learn.service.js";
import type { WizardConfig } from "./ai.types.js";
import { isPlaceholderName } from "../crm/identity-resolution.js";
import { analyzePhoneInText } from "../crm/channel-identity.js";
import { aiTraceLogger } from "./ai-trace-logger.js";
import {
  MessageRefinerService,
  normalizeChannelType,
  getChannelLimit,
} from "./message-refiner.service.js";
import { detectMessageLanguage } from "./language-detector.js";
import { analyzeDialogueState } from "./dialogue-guards.js";

// ---------------------------------------------------------------------------
// Пайплайн ответа агента на входящее сообщение клиента.
//
// Шаги: найти контекст в базе знаний → спросить модель → списать деньги →
// вернуть набор сообщений вызывающему, который отправит их в канал.
//
// Отправка сознательно НЕ здесь: она зависит от транспорта (MTProto, Bot API,
// WhatsApp), а решение «что ответить» от него не зависит. Разделение позволяет
// тестировать пайплайн без живого Telegram и переиспользовать его для остальных
// каналов.
// ---------------------------------------------------------------------------

/**
 * Минимальный остаток для запуска вызова, копейки.
 *
 * Ноль не годится: стоимость известна только после ответа модели, поэтому при
 * нулевом балансе арендатор мог бы уходить в минус на каждом сообщении. 100
 * копеек — примерно 30 вызовов gpt-4o-mini, то есть запас на завершение
 * начатых диалогов.
 */
const MIN_BALANCE_KOPECKS = 100;

/** Модель по умолчанию, если у агента указана незнакомая. */
const FALLBACK_MODEL: AiModelId = "gemini-3.5-flash-lite";

/**
 * Соответствие моделей каталога идентификаторам шлюза.
 *
 * Каталог `ai-pricing.ts` хранит «продуктовые» имена (`gpt-4o-mini`), по которым
 * считается цена, а шлюз требует полные идентификаторы с провайдером. Держать в
 * каталоге сразу идентификаторы шлюза нельзя: смена шлюза тогда меняла бы и цены,
 * и историю расхода в журнале.
 */
const GATEWAY_MODEL: Record<string, string> = {
  "gpt-4o": "openrouter/openai/gpt-4o",
  "gpt-4o-mini": "openrouter/openai/gpt-4o-mini",
  "claude-sonnet-4": "openrouter/anthropic/claude-sonnet-4",
  "claude-opus-4": "openrouter/anthropic/claude-opus-4",
  "deepseek-v3": "openrouter/deepseek/deepseek-chat",
  "gemini-1.5-pro": "gemini/gemini-1.5-pro",
  "gemini-3.5-flash": "gemini/gemini-3.5-flash",
  "gemini-3.8-flash": "gemini/gemini-3.8-flash",
  "gemini-3.5-flash-lite": "gemini/gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite": "gemini/gemini-3.1-flash-lite",
  "gemini-flash-lite-latest": "gemini/gemini-flash-lite-latest",
  "gemini-2.5-flash": "gemini/gemini-2.5-flash",
  "gemini-2.5-pro": "gemini/gemini-2.5-pro",
};

export type PipelineOutcome =
  | { kind: "replied"; reply: AgentReply; chargedKopecks: number; model: string }
  | { kind: "no_agent" }
  | { kind: "agent_paused" }
  | { kind: "insufficient_balance"; balanceKopecks: number }
  | { kind: "llm_unavailable" }
  | { kind: "llm_failed"; reason: string }
  | { kind: "unparsable"; raw: string };

interface AgentRow {
  id: string;
  name: string;
  model: string;
  status: string;
  mode: string;
  temperature: string;
  max_tokens: number;
  system_prompt: string;
  company_name_override?: string | null;
  consultant_source?: "manual" | "chat_widget" | null;
  consultant_name?: string | null;
  consultant_role?: string | null;
  fallback_models?: string[] | null;
  knowledge_base_md?: string | null;
  company_profile_summary?: string | null;
  company_profile_approved?: boolean | null;
  company_profile_approved_at?: Date | string | null;
  feedback_learning_enabled?: boolean | null;
  context_entities?: string[] | null;
  wizard_config: WizardConfig | null;
}

interface Logger {
  info: (obj: object, message: string) => void;
  warn: (obj: object, message: string) => void;
  error: (obj: object, message: string) => void;
}

export class AgentPipelineService {
  constructor(
    private readonly log: Logger,
    private readonly knowledge: KnowledgeBaseService = new KnowledgeBaseService(),
    private readonly chat: ChatProvider = new GatewayChatProvider(),
    private readonly salesLearn: SalesLearnService = new SalesLearnService(),
    private readonly messageRefiner: MessageRefinerService = new MessageRefinerService(chat),
  ) {}

  /**
   * Агент, отвечающий в этом аккаунте канала.
   *
   * `ORDER BY created_at LIMIT 1`: схема допускает несколько агентов на один
   * аккаунт (например, для будущего расписания), но отвечать одновременно они не
   * могут — клиент получил бы два разных ответа на одно сообщение. Берётся
   * старейший как детерминированный выбор.
   */
  /**
   * Агент, отвечающий в этом аккаунте канала.
   *
   * Строгий Channel Gate: агент выбирается ИСКЛЮЧИТЕЛЬНО при наличии активной
   * привязки в таблице `ai_agent_channel_bindings` со статусом `is_enabled = TRUE`.
   * Никаких неявных fallback-опросов ко всем ботам тенанта: если пользователь
   * снял отметку с канала в UI, бот не должен перехватывать сообщения.
   *
   * `ORDER BY a.created_at LIMIT 1`: схема допускает несколько агентов на один
   * аккаунт, берётся старейший как детерминированный выбор.
   */
  async resolveAgent(input: {
    tenantId: string;
    channelAccountId: string;
  }): Promise<AgentRow | null> {
    return queryOne<AgentRow>(
      `SELECT a.id, a.name, a.model, a.status, a.mode, a.temperature,
              a.max_tokens, a.system_prompt, a.company_name_override,
              a.consultant_source, a.consultant_name, a.consultant_role,
              a.fallback_models, a.knowledge_base_md, a.company_profile_summary,
              a.company_profile_approved, a.company_profile_approved_at,
              a.feedback_learning_enabled, a.context_entities, a.wizard_config
       FROM ai_agent_channel_bindings b
       JOIN ai_agents a ON a.id = b.agent_id
       WHERE b.tenant_id = $1
         AND b.channel_account_id = $2
         AND b.is_enabled = TRUE
         AND a.deleted_at IS NULL
       ORDER BY a.created_at
       LIMIT 1`,
      [input.tenantId, input.channelAccountId],
    );
  }

  /**
   * Готовит ответ на пачку сообщений.
   *
   * Не отправляет ничего сам: возвращает исход, по которому вызывающий решает,
   * писать ли клиенту. Все ветви отказа различимы — «нет агента» и «модель не
   * ответила» требуют разных действий от оператора.
   */
  async prepareReply(input: {
    tenantId: string;
    channelAccountId: string;
    chatId: string;
    text: string;
    channelType?: string;
    dealId?: string;
    pageContext?: {
      pageUrl?: string;
      pageTitle?: string;
      pathname?: string;
      referrer?: string;
    };
    signal?: AbortSignal;
    totalTimeoutMs?: number;
  }): Promise<PipelineOutcome> {
    if (input.signal?.aborted) {
      return { kind: "llm_failed", reason: "CLIENT_CLOSED_REQUEST" };
    }

    // 0. Channel Gate: если канал не привязан к агенту (чекбокс снят или привязка удалена),
    // немедленно прерываем обработку без обращения к LLM и без списания токенов.
    const agent = await this.resolveAgent(input);
    if (agent === null) {
      aiTraceLogger.traceEvent("ai:prepare_reply:blocked", {
        gate: "channel_gate",
        tenantId: input.tenantId,
        chatId: input.chatId,
        channelAccountId: input.channelAccountId,
        text: input.text,
      });
      return { kind: "no_agent" };
    }

    // Отвечает `autoreply`. В онлайн-чате на сайте агент также отвечает при `suggester`
    // (в публичном виджете на сайте операторских черновиков не существует, посетитель ждет ответа подключенного бота).
    // Только `disabled` или `status === 'paused'` блокируют ответ на сайте.
    const isWebchat = input.channelType === "онлайн-чат на сайте";
    const isModeAllowed = agent.mode === "autoreply" || (isWebchat && agent.mode !== "disabled");

    if (agent.status !== "active" || !isModeAllowed || agent.mode === "disabled") {
      aiTraceLogger.traceEvent("ai:prepare_reply:blocked", {
        gate: "mode_gate",
        agentId: agent.id,
        tenantId: input.tenantId,
        status: agent.status,
        mode: agent.mode,
      });
      return { kind: "agent_paused" };
    }

    // 1. Защита от автоответов личным контактам и при выключенном/приостановленном AI
    if (input.dealId) {
      const dealRow = await queryOne<{ id: string }>(
        `SELECT id FROM deals
         WHERE tenant_id = $1 AND id = $2 AND ai_paused_until IS NOT NULL AND ai_paused_until > now()
         LIMIT 1`,
        [input.tenantId, input.dealId],
      );
      if (dealRow !== null) {
        aiTraceLogger.traceEvent("ai:prepare_reply:blocked", {
          gate: "pause_gate",
          agentId: agent.id,
          tenantId: input.tenantId,
          dealId: input.dealId,
        });
        return { kind: "agent_paused" };
      }
    }

    const cleanDigits = input.chatId.replace(/\D/g, "");
    if (cleanDigits.length >= 10 || /^\d+$/.test(input.chatId)) {
      const contactCheck = await queryOne<{ id: string; is_personal: boolean; paused_deals: number }>(
        `SELECT c.id, c.is_personal,
                (SELECT COUNT(*)::int FROM deals d WHERE d.contact_id = c.id AND d.tenant_id = c.tenant_id AND d.deleted_at IS NULL AND d.ai_paused_until > now()) AS paused_deals
         FROM contacts c
         WHERE c.tenant_id = $1 AND c.deleted_at IS NULL
           AND (
             c.phone = $2
             OR c.phone = '+' || $2
             OR c.additional_phones @> jsonb_build_array(jsonb_build_object('number', $2::text))
             OR c.additional_phones @> jsonb_build_array(jsonb_build_object('number', ('+' || $2)::text))
             OR c.telegram_chat_id = CASE WHEN $2 ~ '^\\d+$' THEN $2::bigint ELSE NULL END
           )
         LIMIT 1`,
        [input.tenantId, cleanDigits],
      );
      if (contactCheck !== null && (contactCheck.is_personal || contactCheck.paused_deals > 0)) {
        aiTraceLogger.traceEvent("ai:prepare_reply:blocked", {
          gate: "contact_paused",
          agentId: agent.id,
          tenantId: input.tenantId,
          contactId: contactCheck.id,
          isPersonal: contactCheck.is_personal,
          pausedDeals: contactCheck.paused_deals,
        });
        return { kind: "agent_paused" };
      }
    }

    if (!this.chat.isConfigured) {
      aiTraceLogger.traceEvent("ai:prepare_reply:blocked", {
        gate: "llm_unavailable",
        agentId: agent.id,
        tenantId: input.tenantId,
      });
      return { kind: "llm_unavailable" };
    }

    const balance = await this.readBalance(input.tenantId);

    // Проверка ДО вызова: списание возможно только после ответа, поэтому без
    // предварительной проверки арендатор уходил бы в минус.
    if (balance.balanceKopecks < MIN_BALANCE_KOPECKS) {
      aiTraceLogger.traceEvent("ai:prepare_reply:blocked", {
        gate: "insufficient_balance",
        agentId: agent.id,
        tenantId: input.tenantId,
        balanceKopecks: balance.balanceKopecks,
      });
      return { kind: "insufficient_balance", balanceKopecks: balance.balanceKopecks };
    }

    // Загружаем предыдущую историю сообщений диалога для поддержания целостного контекста
    const enabledEntities = new Set(
      Array.isArray(agent.context_entities) && agent.context_entities.length > 0
        ? agent.context_entities
        : ["contacts", "deals"],
    );
    let conversationHistory: Array<{ role: "user" | "assistant"; content: string }> = [];
    let contactProfileContext = "";
    let knownContactName: string | undefined;
    let hasKnownPhone = false;
    const knownPhones: string[] = [];
    let contactId: string | null = null;
    if (input.dealId) {
      try {
        interface HistoryMessageRow {
          direction: string;
          content: string;
          channel?: string;
        }

        // 1. Находим contact_id и метаданные сделки для сквозной памяти по всем каналам
        let dealInfo: {
          contact_id: string | null;
          company_id: string | null;
          title: string;
          stage_name: string | null;
        } | null = null;
        if (input.dealId) {
          dealInfo = await queryOne<{
            contact_id: string | null;
            company_id: string | null;
            title: string;
            stage_name: string | null;
          }>(
            `SELECT d.contact_id, d.company_id, d.title, s.name AS stage_name
             FROM deals d
             LEFT JOIN stages s ON s.id = d.stage_id
             WHERE d.id = $1 AND d.tenant_id = $2`,
            [input.dealId, input.tenantId],
          );
          contactId = dealInfo?.contact_id ?? null;
        }

        // Если у сделки нет контакта напрямую, разрешаем его по номеру/chatId
        if (!contactId && (cleanDigits.length >= 10 || /^\d+$/.test(input.chatId))) {
          const resolved = await queryOne<{ id: string }>(
            `SELECT id FROM contacts
             WHERE tenant_id = $1 AND deleted_at IS NULL
               AND (
                 phone = $2
                 OR phone = '+' || $2
                 OR additional_phones @> jsonb_build_array(jsonb_build_object('number', $2::text))
                 OR additional_phones @> jsonb_build_array(jsonb_build_object('number', ('+' || $2)::text))
                 OR telegram_chat_id = CASE WHEN $2 ~ '^\\d+$' THEN $2::bigint ELSE NULL END
               )
             LIMIT 1`,
            [input.tenantId, cleanDigits],
          );
          contactId = resolved?.id ?? null;
        }

        const profileParts: string[] = [];
        let rows: HistoryMessageRow[] = [];
        let companyId: string | null = dealInfo?.company_id ?? null;

        if (contactId && enabledEntities.has("deals")) {
          // Сквозная выборка истории: все сообщения контакта по всем каналам и сделкам
          rows = await query<HistoryMessageRow>(
            `SELECT m.direction, m.content, m.channel
             FROM deal_messages m
             JOIN deals d ON d.id = m.deal_id
             WHERE d.tenant_id = $1 AND d.contact_id = $2 AND d.deleted_at IS NULL
             ORDER BY m.created_at DESC
             LIMIT 16`,
            [input.tenantId, contactId],
          );
        } else {
          rows = await query<HistoryMessageRow>(
            `SELECT direction, content, channel
             FROM deal_messages
             WHERE tenant_id = $1 AND deal_id = $2
             ORDER BY created_at DESC
             LIMIT 16`,
            [input.tenantId, input.dealId],
          );
        }

        if (contactId && enabledEntities.has("contacts")) {
          // Профиль контакта (имя, основной + доп. телефоны, ниша, заметки)
          const contactRow = await queryOne<{
            first_name: string;
            last_name: string;
            phone: string;
            additional_phones: Array<{ number?: string }> | null;
            company_id: string | null;
            notes: string;
            custom_fields: Record<string, unknown> | null;
          }>(
            `SELECT first_name, last_name, phone, additional_phones, company_id, notes, custom_fields
             FROM contacts
             WHERE id = $1 AND tenant_id = $2`,
            [contactId, input.tenantId],
          );

          if (contactRow) {
            if (!companyId && contactRow.company_id) {
              companyId = contactRow.company_id;
            }
            const seenDigits = new Set<string>();
            const addKnownPhone = (raw: string | undefined | null) => {
              const trimmed = (raw ?? "").trim();
              if (!trimmed) return;
              const digits = trimmed.replace(/\D/g, "");
              if (digits.length < 7 || seenDigits.has(digits)) return;
              seenDigits.add(digits);
              knownPhones.push(trimmed);
            };
            addKnownPhone(contactRow.phone);
            if (Array.isArray(contactRow.additional_phones)) {
              for (const p of contactRow.additional_phones) {
                addKnownPhone(p?.number);
              }
            }
            hasKnownPhone = knownPhones.length > 0;

            const fullName = `${contactRow.first_name || ""} ${contactRow.last_name || ""}`.trim();
            const hasRealName = fullName.length > 0 && !isPlaceholderName(contactRow.first_name, contactRow.last_name);
            if (hasRealName) {
              knownContactName = contactRow.first_name;
              profileParts.push(`Имя клиента: ${fullName}`);
              profileParts.push(`Имя клиента УЖЕ известно (${contactRow.first_name}). Обязательно обращайся к нему по имени и КАТЕГОРИЧЕСКИ НЕ СПРАШИВАЙ его имя повторно!`);
            } else {
              profileParts.push(`Имя клиента пока неизвестно. Представься сам на языке клиента (в русском: «Здравствуйте! Меня зовут {{consultant.name}}, менеджер {{tenant.name}}», в английском: "Hello! My name is {{consultant.name}}, manager at {{tenant.name}}") и вежливо спроси суть его задачи на языке клиента: «Подскажите, какой вопрос хотите решить?» / "How can I help you today?". Не трать отдельный вопрос на выяснение имени клиента.`);
            }
            if (knownPhones.length > 0) {
              profileParts.push(
                `Телефон клиента УЖЕ есть в CRM: ${knownPhones.join(", ")}. Не запрашивай номер с нуля — при необходимости уточни актуальность («Звонить на ${knownPhones[0]}, ничего не изменилось?»).`,
              );
            }
            if (contactRow.notes && contactRow.notes.trim()) profileParts.push(`Заметки менеджера: ${contactRow.notes.trim()}`);
            if (contactRow.custom_fields && typeof contactRow.custom_fields === "object") {
              const cf = contactRow.custom_fields;
              if (cf.business_niche) profileParts.push(`Сфера деятельности клиента: ${cf.business_niche}`);
            }
          }
        }

        if (dealInfo && enabledEntities.has("deals")) {
          profileParts.push(`Текущая сделка: ${dealInfo.title}${dealInfo.stage_name ? ` (этап: ${dealInfo.stage_name})` : ""}`);
        }

        // Дополнительный CRM-контекст (Компании, Задачи, Ремонты, Счета) по настройкам context_entities
        const [companyRow, taskRows, repairRows, invoiceRows] = await Promise.all([
          enabledEntities.has("companies") && companyId
            ? queryOne<{ name: string; inn: string | null }>(
                `SELECT name, inn FROM companies WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL`,
                [companyId, input.tenantId],
              ).catch(() => null)
            : Promise.resolve(null),
          enabledEntities.has("tasks")
            ? query<{ title: string; status: string; due_date: string | null }>(
                `SELECT title, status, due_date::text
                 FROM crm_tasks
                 WHERE tenant_id = $1 AND deleted_at IS NULL AND status != 'done'
                   AND (deal_id = $2 OR ($3::uuid IS NOT NULL AND contact_id = $3))
                 ORDER BY created_at DESC LIMIT 3`,
                [input.tenantId, input.dealId, contactId],
              ).catch(() => [])
            : Promise.resolve([]),
          enabledEntities.has("repairs")
            ? query<{ ticket_number: string; equipment_brand: string | null; equipment_model: string | null; status: string }>(
                `SELECT ticket_number, equipment_brand, equipment_model, status
                 FROM repair_orders
                 WHERE tenant_id = $1 AND deal_id = $2 AND deleted_at IS NULL
                 ORDER BY created_at DESC LIMIT 3`,
                [input.tenantId, input.dealId],
              ).catch(() => [])
            : Promise.resolve([]),
          enabledEntities.has("invoices")
            ? query<{ invoice_number: string; status: string; total: string | number }>(
                `SELECT invoice_number, status, total
                 FROM invoices
                 WHERE tenant_id = $1 AND deal_id = $2 AND deleted_at IS NULL
                 ORDER BY created_at DESC LIMIT 3`,
                [input.tenantId, input.dealId],
              ).catch(() => [])
            : Promise.resolve([]),
        ]);

        if (companyRow) {
          profileParts.push(`Компания клиента: ${companyRow.name}${companyRow.inn ? ` (ИНН ${companyRow.inn})` : ""}`);
        }
        if (taskRows.length > 0) {
          profileParts.push(`Задачи по сделке: ${taskRows.map((t) => `${t.title} [${t.status}]`).join("; ")}`);
        }
        if (repairRows.length > 0) {
          profileParts.push(
            `Ремонты: ${repairRows.map((r) => `#${r.ticket_number} (${[r.equipment_brand, r.equipment_model].filter(Boolean).join(" ") || "устройство"} — ${r.status})`).join("; ")}`,
          );
        }
        if (invoiceRows.length > 0) {
          profileParts.push(
            `Счета: ${invoiceRows.map((inv) => `№${inv.invoice_number} (${inv.total} руб., ${inv.status})`).join("; ")}`,
          );
        }

        if (profileParts.length > 0) {
          contactProfileContext = `ПРОФИЛЬ И КОНТЕКСТ КЛИЕНТА В CRM:\n${profileParts.join("\n")}`;
        }

        const chronological: HistoryMessageRow[] = [...rows].reverse();
        // Убираем последнее сообщение, если оно дублирует текущий входящий input.text
        if (
          chronological.length > 0 &&
          chronological[chronological.length - 1]?.direction === "inbound"
        ) {
          chronological.pop();
        }

        conversationHistory = chronological
          .map((m: HistoryMessageRow) => {
            let content = m.content.trim();
            if (m.direction === "inbound") {
              content = content.replace(/^(\[[^\]]+\]\s*)+\n*/g, "").trim();
            }
            return {
              role: (m.direction === "inbound" ? "user" : "assistant") as "user" | "assistant",
              content,
            };
          })
          .filter((m: { role: "user" | "assistant"; content: string }) => m.content.length > 0);
      } catch (err) {
        this.log.warn({ err, dealId: input.dealId }, "Failed to fetch deal message history for agent");
      }
    }

    const rawUserText = input.text.trim();
    // Очищаем историческое загрязнение [Пользователь на странице: ...] из пользовательского текста
    const cleanedUserText = rawUserText.replace(/^\[Пользователь на странице:\s*[^\]]+\]\s*/i, "").trim();
    const effectiveUserText = cleanedUserText.length > 0 ? cleanedUserText : rawUserText;

    const extractedUrlMatch = rawUserText.match(/^\[Пользователь на странице:\s*([^\]]+)\]/i);
    const matchedUrl = extractedUrlMatch?.[1]?.trim();
    const effectivePageContext = {
      ...input.pageContext,
      pageUrl: input.pageContext?.pageUrl || matchedUrl || undefined,
    };

    // Сопоставляем контекст страницы с документами базы знаний агента
    let matchedDoc: { id: string; filename: string; sourceUrl: string | null; matchReason: string; confidence: number } | null = null;
    if (effectivePageContext.pageUrl || effectivePageContext.pageTitle || effectivePageContext.pathname) {
      try {
        matchedDoc = await this.knowledge.findDocumentByPageContext({
          tenantId: input.tenantId,
          agentId: agent.id,
          pageUrl: effectivePageContext.pageUrl,
          pageTitle: effectivePageContext.pageTitle,
          pathname: effectivePageContext.pathname,
        });
      } catch (err) {
        this.log.warn({ err, agentId: agent.id }, "Failed to find document by page context");
      }
    }

    const recentUserContext = conversationHistory
      .filter((m) => m.role === "user")
      .map((m) => m.content)
      .slice(-2)
      .join(" ");
    const searchQuestion = recentUserContext ? `${recentUserContext} ${effectiveUserText}` : effectiveUserText;

    // Параллельный 4-слойный поиск: база знаний + закрытые сделки CRM + имя компании
    const [contextChunks, salesExamples, tenantRow] = await Promise.all([
      this.knowledge
        .search({
          tenantId: input.tenantId,
          agentId: agent.id,
          question: searchQuestion,
          priorityDocumentId: matchedDoc?.id,
        })
        .catch((error: unknown) => {
          this.log.warn(
            { error, agentId: agent.id },
            "Knowledge search failed, answering without context",
          );
          return [];
        }),
      this.salesLearn
        .findRelevantSalesExamples({
          tenantId: input.tenantId,
          query: searchQuestion,
          limit: 2,
        })
        .catch((error: unknown) => {
          this.log.warn(
            { error, agentId: agent.id },
            "Sales learn search failed, continuing without crm patterns",
          );
          return [];
        }),
      queryOne<{ name: string }>(
        `SELECT name FROM tenants WHERE id = $1`,
        [input.tenantId],
      ).catch(() => null),
    ]);

    const model = isAiModelId(agent.model) ? agent.model : FALLBACK_MODEL;

    if (!isAiModelId(agent.model)) {
      this.log.warn(
        { agentId: agent.id, model: agent.model, fallback: FALLBACK_MODEL },
        "Agent references an unknown model, falling back",
      );
    }

    const wc = agent.wizard_config;

    // 1. Вычисляем название компании: ручной оверрайд агента -> wizard_config -> имя тенанта -> дефолт
    const effectiveTenantName =
      (agent.company_name_override && agent.company_name_override.trim().length > 0 ? agent.company_name_override.trim() : null) ||
      (wc?.company_name_override && wc.company_name_override.trim().length > 0 ? wc.company_name_override.trim() : null) ||
      (wc?.companyName && wc.companyName.trim().length > 0 ? wc.companyName.trim() : null) ||
      (tenantRow?.name && tenantRow.name.trim().length > 0 ? tenantRow.name.trim() : null) ||
      "Компания";

    // 2. Вычисляем имя и роль консультанта: ручной ввод vs настройки онлайн-виджета
    let widgetConsultantName: string | undefined;
    let widgetConsultantRole: string | undefined;
    if (input.channelAccountId) {
      try {
        const chAcc = await queryOne<{ label: string; credentials: Record<string, unknown> }>(
          `SELECT label, credentials FROM channel_accounts WHERE id = $1 AND tenant_id = $2`,
          [input.channelAccountId, input.tenantId],
        );
        if (chAcc?.credentials && typeof chAcc.credentials === "object") {
          const creds = chAcc.credentials;
          if (typeof creds.consultantName === "string" && creds.consultantName.trim().length > 0) {
            widgetConsultantName = creds.consultantName.trim();
          } else if (typeof creds.botName === "string" && creds.botName.trim().length > 0) {
            widgetConsultantName = creds.botName.trim();
          } else if (chAcc.label && chAcc.label.trim().length > 0) {
            widgetConsultantName = chAcc.label.trim();
          }

          if (typeof creds.consultantRole === "string" && creds.consultantRole.trim().length > 0) {
            widgetConsultantRole = creds.consultantRole.trim();
          } else if (typeof creds.title === "string" && creds.title.trim().length > 0) {
            widgetConsultantRole = creds.title.trim();
          }
        }
      } catch (err) {
        this.log.warn({ err, channelAccountId: input.channelAccountId }, "Failed to fetch channel account for widget consultant");
      }
    }

    const isWidgetSource =
      agent.consultant_source === "chat_widget" ||
      wc?.consultant_source === "chat_widget" ||
      wc?.consultantSource === "chat_widget";

    if (isWidgetSource && !widgetConsultantName) {
      try {
        const webchatAcc = await queryOne<{ label: string; credentials: Record<string, unknown> }>(
          `SELECT label, credentials FROM channel_accounts
           WHERE tenant_id = $1 AND channel = 'webchat' AND deleted_at IS NULL
           ORDER BY CASE WHEN status = 'connected' THEN 0 ELSE 1 END, created_at ASC
           LIMIT 1`,
          [input.tenantId],
        );
        if (webchatAcc?.credentials && typeof webchatAcc.credentials === "object") {
          const creds = webchatAcc.credentials;
          if (typeof creds.consultantName === "string" && creds.consultantName.trim().length > 0) {
            widgetConsultantName = creds.consultantName.trim();
          } else if (typeof creds.botName === "string" && creds.botName.trim().length > 0) {
            widgetConsultantName = creds.botName.trim();
          } else if (webchatAcc.label && webchatAcc.label.trim().length > 0) {
            widgetConsultantName = webchatAcc.label.trim();
          }

          if (typeof creds.consultantRole === "string" && creds.consultantRole.trim().length > 0) {
            widgetConsultantRole = creds.consultantRole.trim();
          } else if (typeof creds.title === "string" && creds.title.trim().length > 0) {
            widgetConsultantRole = creds.title.trim();
          }
        }
      } catch (err) {
        this.log.warn({ err, tenantId: input.tenantId }, "Failed to fetch webchat account for widget consultant");
      }
    }

    const effectiveConsultantName = isWidgetSource
      ? (widgetConsultantName || agent.consultant_name || wc?.consultantName || "Консультант")
      : (agent.consultant_name || wc?.consultantName || widgetConsultantName || "Консультант");

    const effectiveConsultantRole = isWidgetSource
      ? (widgetConsultantRole || agent.consultant_role || wc?.consultantRole || "Онлайн-консультант")
      : (agent.consultant_role || wc?.consultantRole || widgetConsultantRole || "менеджер");

    const variables: Record<string, string> = {
      "tenant.name": effectiveTenantName,
      "company.name": effectiveTenantName,
      "consultant.name": effectiveConsultantName,
      "consultant.role": effectiveConsultantRole,
      "channel_type": input.channelType ?? "онлайн-чат",
      "current_time": new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }),
    };

    if (knownContactName) {
      variables["contact.name"] = knownContactName;
    }

    if (effectivePageContext.pageUrl) {
      variables["current_page.url"] = effectivePageContext.pageUrl;
    }
    if (effectivePageContext.pageTitle) {
      variables["current_page.title"] = effectivePageContext.pageTitle;
    }
    if (matchedDoc) {
      variables["current_page.topic"] = matchedDoc.filename;
    }

    if (wc) {
      if (wc.businessNiche) variables["business.niche"] = wc.businessNiche;
      if (wc.clientProfile || (wc as Record<string, unknown>).client_profile) {
        variables["client.profile"] = String(wc.clientProfile || (wc as Record<string, unknown>).client_profile);
      }
      if (wc.targetAction) variables["target.action"] = wc.targetAction;
      if (wc.constraints) variables["constraints"] = wc.constraints;
      if (wc.handoffSpecialist) variables["handoff.specialist"] = wc.handoffSpecialist;
    }

    let currentPageContextBlock = "";
    if (effectivePageContext.pageUrl || effectivePageContext.pageTitle || matchedDoc) {
      const lines: string[] = ["<current_page_context>"];
      lines.push("Посетитель сайта сейчас находится на странице:");
      if (effectivePageContext.pageUrl) lines.push(`- URL страницы: ${effectivePageContext.pageUrl}`);
      if (effectivePageContext.pageTitle) lines.push(`- Заголовок страницы: ${effectivePageContext.pageTitle}`);
      if (matchedDoc) lines.push(`- Связанный раздел / документ базы знаний: «${matchedDoc.filename}»`);
      lines.push("");
      lines.push("ПРАВИЛА ЗАЗЕМЛЕНИЯ (GROUNDING):");
      lines.push("1. Твои ответы, презентация программ и рекомендации должны строго соответствовать тематике ЭТОЙ страницы.");
      lines.push("2. Если клиент спрашивает «на какой я странице?», «что тут написано?», «какая программа?», «дай pdf/расчет» — отвечай ИМЕННО по тематике текущей страницы и предлагай материалы именно по ней.");
      lines.push("3. Если в URL содержится техническое название, но заголовок и содержание страницы явно посвящены другой программе/услуге (например, клонированный лендинг), безусловный приоритет имеет ЗАГОЛОВОК и содержание документа, а не фрагмент URL.");
      lines.push("</current_page_context>");
      currentPageContextBlock = lines.join("\n");
    }

    const systemPrompt = buildSystemPrompt({
      agentPrompt: agent.system_prompt,
      knowledgeBaseMd: agent.knowledge_base_md || "",
      approvedCompanySummary: agent.company_profile_approved && agent.company_profile_summary ? agent.company_profile_summary : undefined,
      contextChunks: contextChunks.map((hit) => ({
        content: hit.content,
        filename: hit.filename,
      })),
      variables,
      crmPatterns: salesExamples.map((ex) => ({
        customerQuery: ex.customerQuery,
        agentReply: ex.agentReply,
      })),
      contactProfile: contactProfileContext,
      currentPageContext: currentPageContextBlock,
    });

    try {
      const fallbackList = [
        ...(agent.fallback_models ?? []),
        ...(wc?.fallback_models ?? wc?.fallbackModels ?? []),
        "gemini-3.5-flash",
        "gemini-3.5-flash-lite",
      ].filter((m): m is string => typeof m === "string" && m.trim().length > 0);

      aiTraceLogger.traceEvent("ai:prepare_reply:start", {
        agentId: agent.id,
        agentName: agent.name,
        tenantId: input.tenantId,
        dealId: input.dealId ?? null,
        contactId: contactId ?? null,
        chatId: input.chatId,
        channelType: input.channelType ?? "unknown",
        incomingMessage: effectiveUserText,
        model,
        ragChunksCount: contextChunks.length,
        ragChunks: contextChunks.map((c) => ({
          filename: c.filename,
          distance: c.distance,
          similarity: Math.max(0, 1 - c.distance),
          preview: c.content.slice(0, 150),
        })),
        matchedDoc: matchedDoc ? { id: matchedDoc.id, filename: matchedDoc.filename, matchReason: matchedDoc.matchReason } : null,
        currentPageUrl: effectivePageContext.pageUrl,
        currentPageTitle: effectivePageContext.pageTitle,
        fewShotCount: salesExamples.length,
        historyDepth: conversationHistory.length,
        systemPromptLength: systemPrompt.length,
        systemPromptPreview: systemPrompt.slice(0, 500),
      });

      const retrievedFacts = buildRetrievedFactsContext({
        contextChunks: contextChunks.map((hit) => ({
          content: hit.content,
          filename: hit.filename,
        })),
        crmPatterns: salesExamples.map((ex) => ({
          customerQuery: ex.customerQuery,
          agentReply: ex.agentReply,
        })),
      });

      const userLang = detectMessageLanguage(effectiveUserText, {
        pageUrl: effectivePageContext.pageUrl,
        pageTitle: effectivePageContext.pageTitle,
      });

      const dialogueState = analyzeDialogueState({
        history: conversationHistory.map((m) => ({
          direction: m.role === "user" ? "inbound" : "outbound",
          content: m.content,
        })),
        incomingText: effectiveUserText,
        consultantName: effectiveConsultantName,
        hasKnownPhone,
        knownPhones,
        channelType: input.channelType,
      });

      // На 4-й+ подряд попытке троллинга/инъекции молчим, чтобы не тратить токены и не кормить тролля
      if (dialogueState.isCurrentTrollOrInjection && dialogueState.priorTrollTurns >= 3) {
        return { kind: "agent_paused" };
      }

      // Динамический переключатель языка при смене языка в ходе диалога:
      // Если клиент переключился на другой язык относительно предыдущей истории,
      // вставляем явную директиву, предотвращающую авторегрессионную инерцию.
      const historyHasDifferentLanguage = conversationHistory.some((m) => {
        if (userLang.lang === "en") return /[\u0400-\u04FF]/.test(m.content);
        if (userLang.lang === "ru") return /[a-zA-Z]{4,}/.test(m.content);
        return false;
      });

      // Все системные директивы объединяем в ОДНО ведущее сообщение role: "system",
      // так как Gemini-адаптер при наличии нескольких system-сообщений перезаписывает systemInstruction последним.
      const extraSystemParts: string[] = [...dialogueState.systemDirectives];
      if (historyHasDifferentLanguage && userLang.lang !== "other") {
        extraSystemParts.push(
          `[LANGUAGE SWITCH DIRECTIVE]: The user's incoming message is in ${userLang.label.toUpperCase()}. Even though previous turns were in another language, you MUST respond to this message strictly in ${userLang.label.toUpperCase()}.`,
        );
      }

      const combinedSystemPrompt =
        extraSystemParts.length > 0
          ? `${systemPrompt}\n\n${extraSystemParts.join("\n")}`
          : systemPrompt;

      const chatMessages: Array<{ role: "system" | "user" | "assistant"; content: string }> = [
        { role: "system", content: combinedSystemPrompt },
        ...conversationHistory,
      ];

      let userContent = retrievedFacts
        ? `${retrievedFacts}\n\n[USER INCOMING MESSAGE]:\n${effectiveUserText}`
        : `[USER INCOMING MESSAGE]:\n${effectiveUserText}`;

      if (userLang.directive) {
        userContent += `\n\n[CRITICAL LANGUAGE DIRECTIVE]: ${userLang.directive}`;
      }

      chatMessages.push({ role: "user", content: userContent });

      const completion = await this.chat.complete({
        model: GATEWAY_MODEL[model] ?? model,
        messages: chatMessages,
        temperature: Number(agent.temperature),
        maxTokens: agent.max_tokens,
        jsonMode: true,
        tenantId: input.tenantId,
        fallbackModels: fallbackList,
        signal: input.signal,
        totalTimeoutMs: input.totalTimeoutMs,
      });

      const reply = parseAgentReply(completion.content);

      // Серверный предохранитель от преждевременного отключения бота и ложной фиксации контактов (Узел 5):
      // 1. Если клиент ввел фиктивный/тестовый номер (+79111111111, все одинаковые цифры) — жестко блокируем
      // и запрашиваем реальный номер.
      // 2. Если модель выставила handoff_required: true, но клиент еще не сообщил валидный номер телефона
      // и не требовал оператора/человека — предотвращаем ложную эскалацию.
      // 3. Если модель галлюцинирует («номер зафиксировал / передал специалисту»), но клиент ввел
      // неполный или ошибочный номер — перехватываем и заменяем на вежливую просьбу исправить номер.
      if (reply !== null) {
        const phoneAnalysis = analyzePhoneInText(effectiveUserText);
        const hasValidPhoneInMessage = phoneAnalysis.isValid && phoneAnalysis.phone !== null;
        const escalationRegex = /(?:человек|оператор|менеджер|живой|позови|соедини|переведи|претензи|жалоб|верните деньги|юрист|суд)/i;
        const hasEscalationIntent = escalationRegex.test(effectiveUserText);

        // Проверяем, не утверждает ли ответ бота, что номер записан / заявка передана
        const phoneConfirmationRegex = /(?:номер\s+(?:зафиксировал|записал|принял|сохранен)|(?:зафиксировал|записал|принял)\s+номер|передал(?:\s+в\s+работу)?\s+(?:старшему|специалист|коллег)|коллега\s+свяжется|специалист\s+свяжется|набер[её]т(?:\s+вам)?)/i;
        const replyClaimsPhoneRecorded = reply.messages.some((msg) => phoneConfirmationRegex.test(msg));

        if (phoneAnalysis.hasAttempt && phoneAnalysis.issue === "fake_number") {
          this.log.warn(
            { agentId: agent.id, dealId: input.dealId, text: effectiveUserText, candidate: phoneAnalysis.rawCandidate },
            "[AgentPipeline] Rejected fake/dummy phone number, asking for valid contact",
          );
          reply.handoff_required = false;
          reply.session_pause = false;
          reply.messages = [
            "Похоже, указан тестовый или некорректный номер телефона. Пожалуйста, укажите ваш действующий номер для связи со специалистом.",
          ];
        } else if (!hasValidPhoneInMessage && !hasKnownPhone && !hasEscalationIntent) {
          if (reply.handoff_required) {
            this.log.warn(
              { agentId: agent.id, dealId: input.dealId, text: effectiveUserText, issue: phoneAnalysis.issue },
              "[AgentPipeline] Prevented premature handoff_required: client has not provided valid phone and did not request escalation",
            );
            reply.handoff_required = false;
          }

          if (replyClaimsPhoneRecorded) {
            let correctionMessage: string;
            if (phoneAnalysis.hasAttempt) {
              if (phoneAnalysis.issue === "too_short") {
                correctionMessage = "Похоже, в номере опечатка — не хватает цифр (для связи со специалистом нужен полный 11-значный номер). Пожалуйста, проверьте и напишите верный номер телефона.";
              } else if (phoneAnalysis.issue === "too_long") {
                correctionMessage = "Похоже, в номере опечатка — указаны лишние цифры. Пожалуйста, проверьте и напишите верный номер телефона.";
              } else {
                correctionMessage = "Похоже, в номере опечатка. Пожалуйста, проверьте и напишите правильный номер телефона для связи.";
              }
            } else {
              correctionMessage = "Подскажите, на какой номер специалист сможет перезвонить вам для детального разбора ситуации?";
            }

            this.log.warn(
              {
                agentId: agent.id,
                dealId: input.dealId,
                inputText: effectiveUserText,
                originalReply: reply.messages,
                correctionMessage,
              },
              "[AgentPipeline] Intercepted false phone recording claim on invalid phone input; replaced with phone correction prompt",
            );

            reply.messages = [correctionMessage];
            reply.handoff_required = false;
          }
        }

        // Гарантия отсутствия дуплетов (SLA: 1 логическое сообщение на 1 входящее):
        // Если модель разбила ответ на несколько частей, объединяем в одну связную реплику.
        if (reply.messages.length > 1) {
          reply.messages = [reply.messages.join(" ")];
        }

        // Серверный предохранитель Language Mirroring (Defense-in-depth):
        // Если клиент написал на английском/латинице, а модель ответила на русском (кириллица),
        // или наоборот — автоматически переводим ответ в целевой язык клиента перед отправкой.
        const replyHasCyrillic = reply.messages.some((m) => /[\u0400-\u04FF]/.test(m));
        const replyHasLatin = reply.messages.some((m) => /[a-zA-Z]{3,}/.test(m));

        if (userLang.lang === "en" && replyHasCyrillic) {
          this.log.warn(
            { agentId: agent.id, userText: effectiveUserText, originalMessages: reply.messages },
            "[AgentPipeline] Language guard triggered: user asked in English but agent replied in Russian. Auto-translating to English...",
          );
          try {
            const translated = await this.translateMessages({
              messages: reply.messages,
              targetLanguage: "natural English",
              tenantId: input.tenantId,
            });
            if (translated && translated.length > 0) {
              reply.messages = translated;
            }
          } catch (translateErr) {
            this.log.error({ err: translateErr }, "[AgentPipeline] Failed to auto-translate language mismatch");
          }
        } else if (userLang.lang === "ru" && !replyHasCyrillic && replyHasLatin) {
          this.log.warn(
            { agentId: agent.id, userText: effectiveUserText, originalMessages: reply.messages },
            "[AgentPipeline] Language guard triggered: user asked in Russian but agent replied in English. Auto-translating to Russian...",
          );
          try {
            const translated = await this.translateMessages({
              messages: reply.messages,
              targetLanguage: "живой русский язык",
              tenantId: input.tenantId,
            });
            if (translated && translated.length > 0) {
              reply.messages = translated;
            }
          } catch (translateErr) {
            this.log.error({ err: translateErr }, "[AgentPipeline] Failed to auto-translate language mismatch");
          }
        }
      }

      // Интеллектуальный Critic / Refiner слой:
      // Сжимает и доводит сообщение под реальный лимит канала (Telegram: 4096, WhatsApp: 4096, Webchat: 2048)
      // без механической обрезки, с сохранением ключевого смысла, фактов и CTA.
      if (reply !== null && reply.messages.length > 0) {
        const channelType = normalizeChannelType(input.channelType);
        const channelLimit = getChannelLimit(channelType);
        const refinedMessages: string[] = [];

        for (const msg of reply.messages) {
          const refinedResult = await this.messageRefiner.refineMessage({
            originalMessage: msg,
            channelLimit,
            channelType,
            contextBrief: effectiveUserText,
            tenantId: input.tenantId,
          });
          refinedMessages.push(refinedResult.refinedMessage);
        }

        reply.messages = refinedMessages;
      }

      aiTraceLogger.traceEvent("ai:prepare_reply:finish", {
        agentId: agent.id,
        tenantId: input.tenantId,
        dealId: input.dealId ?? null,
        contactId: contactId ?? null,
        model: completion.model ?? model,
        tokensIn: completion.tokensIn,
        tokensOut: completion.tokensOut,
        latencyMs: completion.latencyMs,
        rawCompletion: completion.content,
        parsedMessages: reply ? reply.messages : [],
        handoffRequired: reply ? reply.handoff_required : false,
        sessionPause: reply ? reply.session_pause : false,
        status: reply === null ? "unparsable" : "replied",
      });

      // Расход списывается и при непригодном ответе: токены провайдер уже
      // потратил, и не записать их означало бы, что платформа платит за них сама.
      const charge = await this.chargeUsage({
        tenantId: input.tenantId,
        agentId: agent.id,
        model,
        tokensIn: completion.tokensIn,
        tokensOut: completion.tokensOut,
        latencyMs: completion.latencyMs,
        status: reply === null ? "error" : "success",
        errorMessage: reply === null ? "Модель вернула ответ вне формата JSON" : "",
      });

      if (reply === null) {
        this.log.warn(
          { agentId: agent.id, raw: completion.content.slice(0, 300) },
          "Agent reply is not valid JSON, nothing will be sent",
        );
        return { kind: "unparsable", raw: completion.content };
      }

      return {
        kind: "replied",
        reply,
        chargedKopecks: charge,
        model: completion.model,
      };
    } catch (error) {
      if (input.signal?.aborted) {
        return { kind: "llm_failed", reason: "CLIENT_CLOSED_REQUEST" };
      }

      const reason = error instanceof Error ? error.message : "неизвестная ошибка";

      aiTraceLogger.traceEvent("ai:prepare_reply:error", {
        agentId: agent.id,
        tenantId: input.tenantId,
        dealId: input.dealId ?? null,
        error: reason,
      });

      // Отказ вызова тоже попадает в журнал, но без списания: токенов не было.
      await this.chargeUsage({
        tenantId: input.tenantId,
        agentId: agent.id,
        model,
        tokensIn: 0,
        tokensOut: 0,
        latencyMs: 0,
        status: "error",
        errorMessage: reason.slice(0, 500),
      });

      return { kind: "llm_failed", reason };
    }
  }

  private async readBalance(
    tenantId: string,
  ): Promise<{ balanceKopecks: number; markupPercent: number }> {
    const row = await queryOne<{ balance: string; markup: string }>(
      `SELECT ai_balance_kopecks::text AS balance, ai_markup_percent::text AS markup
       FROM tenants WHERE id = $1`,
      [tenantId],
    );

    return {
      balanceKopecks: Number(row?.balance ?? 0),
      markupPercent: Number(row?.markup ?? 0),
    };
  }

  /**
   * Пишет журнал и списывает деньги в одной транзакции.
   *
   * Иначе возможны обе половины по отдельности: списание без записи в журнал
   * (расход невозможно объяснить) или запись без списания (арендатор пользуется
   * бесплатно). Возвращает списанную сумму в копейках.
   *
   * Наценка читается внутри транзакции: между проверкой баланса и списанием её
   * могли изменить в платформенной панели, и цена вызова должна соответствовать
   * моменту списания.
   */
  private async chargeUsage(input: {
    tenantId: string;
    agentId: string;
    model: AiModelId;
    tokensIn: number;
    tokensOut: number;
    latencyMs: number;
    status: "success" | "error";
    errorMessage: string;
  }): Promise<number> {
    return transaction(async (tx) => {
      const tenant = await tx.queryOne<{ markup: string }>(
        `SELECT ai_markup_percent::text AS markup FROM tenants WHERE id = $1 FOR UPDATE`,
        [input.tenantId],
      );

      const charge = calculateAiCharge({
        model: input.model,
        tokensIn: input.tokensIn,
        tokensOut: input.tokensOut,
        markupPercent: Number(tenant?.markup ?? 0),
      });

      await tx.query(
        `INSERT INTO ai_usage_log
           (tenant_id, agent_id, user_id, model, tokens_in, tokens_out, latency_ms,
            provider_cost_kopecks, charged_kopecks, status, error_message)
         VALUES ($1, $2, NULL, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          input.tenantId,
          input.agentId,
          input.model,
          input.tokensIn,
          input.tokensOut,
          input.latencyMs,
          charge.providerCostKopecks,
          charge.chargedKopecks,
          input.status,
          input.errorMessage,
        ],
      );

      if (charge.chargedKopecks > 0) {
        // `GREATEST(..., 0)`: баланс не должен уходить в минус даже если
        // единственный вызов оказался дороже остатка. Разница — потеря платформы,
        // и она предпочтительнее отрицательного остатка, который интерфейс
        // показал бы как долг.
        await tx.query(
          `UPDATE tenants
           SET ai_balance_kopecks = GREATEST(ai_balance_kopecks - $2, 0)
           WHERE id = $1`,
          [input.tenantId, charge.chargedKopecks],
        );
      }

      return charge.chargedKopecks;
    });
  }

  /**
   * Тестовый чат с агентом прямо из кабинета платформы.
   *
   * Использует боевой RAG базы знаний агента, подстановку переменных и LLM-провайдер,
   * чтобы администратор видел точный ответ, который получит реальный клиент.
   */
  async generateTestReply(input: {
    tenantId: string;
    agentId: string;
    message: string;
    history?: Array<{ role: "user" | "assistant"; content: string }>;
    channelType?: string;
    pageContext?: {
      pageUrl?: string;
      pageTitle?: string;
      pathname?: string;
      referrer?: string;
    };
  }): Promise<{ reply: string; messages: string[]; tokens: number; latencyMs: number }> {
    const agent = await queryOne<AgentRow>(
      `SELECT a.id, a.name, a.model, a.status, a.mode, a.temperature,
              a.max_tokens, a.system_prompt, a.company_name_override,
              a.consultant_source, a.consultant_name, a.consultant_role,
              a.fallback_models, a.knowledge_base_md, a.feedback_learning_enabled, a.wizard_config
       FROM ai_agents a
       WHERE a.tenant_id = $1
         AND a.id = $2
         AND a.deleted_at IS NULL
       LIMIT 1`,
      [input.tenantId, input.agentId],
    );

    if (agent === null) {
      throw new Error("Агент не найден или удалён");
    }

    const rawMessage = input.message.trim();
    const cleanMessage = rawMessage.replace(/^\[Пользователь на странице:\s*[^\]]+\]\s*/i, "").trim();
    const effectiveMessage = cleanMessage.length > 0 ? cleanMessage : rawMessage;

    const extractedUrlMatch = rawMessage.match(/^\[Пользователь на странице:\s*([^\]]+)\]/i);
    const matchedUrl = extractedUrlMatch?.[1]?.trim();
    const effectivePageContext = {
      ...input.pageContext,
      pageUrl: input.pageContext?.pageUrl || matchedUrl || undefined,
    };

    let matchedDoc: { id: string; filename: string; sourceUrl: string | null; matchReason: string; confidence: number } | null = null;
    if (effectivePageContext.pageUrl || effectivePageContext.pageTitle || effectivePageContext.pathname) {
      try {
        matchedDoc = await this.knowledge.findDocumentByPageContext({
          tenantId: input.tenantId,
          agentId: agent.id,
          pageUrl: effectivePageContext.pageUrl,
          pageTitle: effectivePageContext.pageTitle,
          pathname: effectivePageContext.pathname,
        });
      } catch (err) {
        this.log.warn({ err, agentId: agent.id }, "Failed to find document by page context in test chat");
      }
    }

    const [contextChunks, salesExamples, tenantRow] = await Promise.all([
      this.knowledge
        .search({
          tenantId: input.tenantId,
          agentId: agent.id,
          question: effectiveMessage,
          priorityDocumentId: matchedDoc?.id,
        })
        .catch((error: unknown) => {
          this.log.warn({ error, agentId: agent.id }, "Knowledge search failed in test chat");
          return [];
        }),
      this.salesLearn
        .findRelevantSalesExamples({
          tenantId: input.tenantId,
          query: effectiveMessage,
          limit: 2,
        })
        .catch(() => []),
      queryOne<{ name: string }>(
        `SELECT name FROM tenants WHERE id = $1`,
        [input.tenantId],
      ).catch(() => null),
    ]);

    const wc = agent.wizard_config;
    const effectiveTenantName =
      (agent.company_name_override && agent.company_name_override.trim().length > 0 ? agent.company_name_override.trim() : null) ||
      (wc?.company_name_override && wc.company_name_override.trim().length > 0 ? wc.company_name_override.trim() : null) ||
      (wc?.companyName && wc.companyName.trim().length > 0 ? wc.companyName.trim() : null) ||
      (tenantRow?.name && tenantRow.name.trim().length > 0 ? tenantRow.name.trim() : null) ||
      "Компания";

    const isWidgetSource =
      agent.consultant_source === "chat_widget" ||
      wc?.consultant_source === "chat_widget" ||
      wc?.consultantSource === "chat_widget";

    let widgetConsultantName: string | undefined;
    let widgetConsultantRole: string | undefined;

    if (isWidgetSource) {
      try {
        const webchatAcc = await queryOne<{ label: string; credentials: Record<string, unknown> }>(
          `SELECT label, credentials FROM channel_accounts
           WHERE tenant_id = $1 AND channel = 'webchat' AND deleted_at IS NULL
           ORDER BY CASE WHEN status = 'connected' THEN 0 ELSE 1 END, created_at ASC
           LIMIT 1`,
          [input.tenantId],
        );
        if (webchatAcc?.credentials && typeof webchatAcc.credentials === "object") {
          const creds = webchatAcc.credentials;
          if (typeof creds.consultantName === "string" && creds.consultantName.trim().length > 0) {
            widgetConsultantName = creds.consultantName.trim();
          } else if (typeof creds.botName === "string" && creds.botName.trim().length > 0) {
            widgetConsultantName = creds.botName.trim();
          } else if (webchatAcc.label && webchatAcc.label.trim().length > 0) {
            widgetConsultantName = webchatAcc.label.trim();
          }

          if (typeof creds.consultantRole === "string" && creds.consultantRole.trim().length > 0) {
            widgetConsultantRole = creds.consultantRole.trim();
          } else if (typeof creds.title === "string" && creds.title.trim().length > 0) {
            widgetConsultantRole = creds.title.trim();
          }
        }
      } catch (err) {
        this.log.warn({ err, tenantId: input.tenantId }, "Failed to fetch webchat account for widget consultant in test chat");
      }
    }

    const effectiveConsultantName = isWidgetSource
      ? (widgetConsultantName || agent.consultant_name || wc?.consultantName || "Консультант")
      : (agent.consultant_name || wc?.consultantName || widgetConsultantName || "Консультант");

    const effectiveConsultantRole = isWidgetSource
      ? (widgetConsultantRole || agent.consultant_role || wc?.consultantRole || "Онлайн-консультант")
      : (agent.consultant_role || wc?.consultantRole || widgetConsultantRole || "менеджер");

    const variables: Record<string, string> = {
      "tenant.name": effectiveTenantName,
      "company.name": effectiveTenantName,
      "consultant.name": effectiveConsultantName,
      "consultant.role": effectiveConsultantRole,
      "channel_type": "тестовый чат",
      "current_time": new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }),
    };

    if (effectivePageContext.pageUrl) {
      variables["current_page.url"] = effectivePageContext.pageUrl;
    }
    if (effectivePageContext.pageTitle) {
      variables["current_page.title"] = effectivePageContext.pageTitle;
    }
    if (matchedDoc) {
      variables["current_page.topic"] = matchedDoc.filename;
    }

    if (wc) {
      if (wc.businessNiche) variables["business.niche"] = wc.businessNiche;
      if (wc.clientProfile || (wc as Record<string, unknown>).client_profile) {
        variables["client.profile"] = String(wc.clientProfile || (wc as Record<string, unknown>).client_profile);
      }
      if (wc.targetAction) variables["target.action"] = wc.targetAction;
      if (wc.constraints) variables["constraints"] = wc.constraints;
      if (wc.handoffSpecialist) variables["handoff.specialist"] = wc.handoffSpecialist;
    }

    let currentPageContextBlock = "";
    if (effectivePageContext.pageUrl || effectivePageContext.pageTitle || matchedDoc) {
      const lines: string[] = ["<current_page_context>"];
      lines.push("Посетитель сайта сейчас находится на странице:");
      if (effectivePageContext.pageUrl) lines.push(`- URL страницы: ${effectivePageContext.pageUrl}`);
      if (effectivePageContext.pageTitle) lines.push(`- Заголовок страницы: ${effectivePageContext.pageTitle}`);
      if (matchedDoc) lines.push(`- Связанный раздел / документ базы знаний: «${matchedDoc.filename}»`);
      lines.push("");
      lines.push("ПРАВИЛА ЗАЗЕМЛЕНИЯ (GROUNDING):");
      lines.push("1. Твои ответы, презентация программ и рекомендации должны строго соответствовать тематике ЭТОЙ страницы.");
      lines.push("2. Если клиент спрашивает «на какой я странице?», «что тут написано?», «какая программа?», «дай pdf/расчет» — отвечай ИМЕННО по тематике текущей страницы и предлагай материалы именно по ней.");
      lines.push("3. Если в URL содержится техническое название, но заголовок и содержание страницы явно посвящены другой программе/услуге (например, клонированный лендинг), безусловный приоритет имеет ЗАГОЛОВОК и содержание документа, а не фрагмент URL.");
      lines.push("</current_page_context>");
      currentPageContextBlock = lines.join("\n");
    }

    const systemPrompt = buildSystemPrompt({
      agentPrompt: agent.system_prompt,
      knowledgeBaseMd: agent.knowledge_base_md || "",
      contextChunks: contextChunks.map((hit) => ({
        content: hit.content,
        filename: hit.filename,
      })),
      variables,
      crmPatterns: salesExamples.map((ex) => ({
        customerQuery: ex.customerQuery,
        agentReply: ex.agentReply,
      })),
      currentPageContext: currentPageContextBlock,
    });

    const model = isAiModelId(agent.model) ? agent.model : FALLBACK_MODEL;

    const chatMessages: Array<{ role: "system" | "user" | "assistant"; content: string }> = [
      { role: "system", content: systemPrompt },
    ];

    if (input.history && Array.isArray(input.history)) {
      for (const h of input.history.slice(-6)) {
        if (h && (h.role === "user" || h.role === "assistant") && typeof h.content === "string") {
          chatMessages.push({ role: h.role, content: h.content });
        }
      }
    }

    const retrievedFacts = buildRetrievedFactsContext({
      contextChunks: contextChunks.map((hit) => ({
        content: hit.content,
        filename: hit.filename,
      })),
      crmPatterns: salesExamples.map((ex) => ({
        customerQuery: ex.customerQuery,
        agentReply: ex.agentReply,
      })),
    });

    const userLang = detectMessageLanguage(effectiveMessage, {
      pageUrl: effectivePageContext.pageUrl,
      pageTitle: effectivePageContext.pageTitle,
    });

    let userMessageContent = retrievedFacts
      ? `${retrievedFacts}\n\n[USER INCOMING MESSAGE]:\n${effectiveMessage}`
      : `[USER INCOMING MESSAGE]:\n${effectiveMessage}`;

    if (userLang.directive) {
      userMessageContent += `\n\n[CRITICAL LANGUAGE DIRECTIVE]: ${userLang.directive}`;
    }

    chatMessages.push({ role: "user", content: userMessageContent });

    const fallbackList = [
      ...(agent.fallback_models ?? []),
      ...(wc?.fallback_models ?? wc?.fallbackModels ?? []),
    ].filter((m): m is string => typeof m === "string" && m.trim().length > 0);

    aiTraceLogger.traceEvent("ai:prepare_reply:start", {
      agentId: agent.id,
      agentName: agent.name,
      tenantId: input.tenantId,
      dealId: null,
      contactId: null,
      chatId: "test-chat",
      channelType: input.channelType ?? "test_chat",
      incomingMessage: input.message,
      model,
      ragChunksCount: contextChunks.length,
      ragChunks: contextChunks.map((c) => ({
        filename: c.filename,
        distance: c.distance,
        similarity: Math.max(0, 1 - c.distance),
        preview: c.content.slice(0, 150),
      })),
      salesExamplesCount: salesExamples.length,
      systemPromptLength: systemPrompt.length,
      systemPromptPreview: systemPrompt.slice(0, 300),
      isTestChat: true,
    });

    const completion = await this.chat.complete({
      model: GATEWAY_MODEL[model] ?? model,
      messages: chatMessages,
      temperature: Number(agent.temperature),
      maxTokens: agent.max_tokens,
      jsonMode: true,
      tenantId: input.tenantId,
      fallbackModels: fallbackList,
    });

    const parsed = parseAgentReply(completion.content);
    let messages: string[] = [];

    if (parsed && parsed.messages.length > 0) {
      messages = parsed.messages;
    } else {
      let cleaned = completion.content
        .replace(/^```[a-z]*\s*/i, "")
        .replace(/\s*```$/, "")
        .trim();

      if (cleaned.startsWith("{") || cleaned.includes('"message1"')) {
        const match = cleaned.match(/"message1"\s*:\s*"((?:[^"\\]|\\.)*)/i);
        if (match && match[1] && match[1].trim().length > 0) {
          cleaned = match[1].replace(/\\n/g, "\n").replace(/\\"/g, '"').trim();
        } else {
          cleaned = cleaned
            .replace(/^[{\s]*"message[1-4]"\s*:\s*"?/i, "")
            .replace(/["\s}]*$/i, "")
            .trim();
        }
      }
      messages = cleaned.length > 0 ? [cleaned] : ["Здравствуйте! Чем могу вам помочь?"];
    }

    if (messages.length > 0) {
      const replyHasCyrillic = messages.some((m) => /[\u0400-\u04FF]/.test(m));
      const replyHasLatin = messages.some((m) => /[a-zA-Z]{3,}/.test(m));

      if (userLang.lang === "en" && replyHasCyrillic) {
        try {
          const translated = await this.translateMessages({
            messages,
            targetLanguage: "natural English",
            tenantId: input.tenantId,
          });
          if (translated && translated.length > 0) {
            messages = translated;
          }
        } catch (translateErr) {
          this.log.error({ err: translateErr }, "[AgentPipeline] Failed to auto-translate language mismatch in test chat");
        }
      } else if (userLang.lang === "ru" && !replyHasCyrillic && replyHasLatin) {
        try {
          const translated = await this.translateMessages({
            messages,
            targetLanguage: "живой русский язык",
            tenantId: input.tenantId,
          });
          if (translated && translated.length > 0) {
            messages = translated;
          }
        } catch (translateErr) {
          this.log.error({ err: translateErr }, "[AgentPipeline] Failed to auto-translate language mismatch in test chat");
        }
      }
    }

    if (messages.length > 0) {
      const channelType = normalizeChannelType(input.channelType);
      const channelLimit = getChannelLimit(channelType);
      const refinedMessages: string[] = [];

      for (const msg of messages) {
        const refinedResult = await this.messageRefiner.refineMessage({
          originalMessage: msg,
          channelLimit,
          channelType,
          contextBrief: input.message,
          tenantId: input.tenantId,
        });
        refinedMessages.push(refinedResult.refinedMessage);
      }

      messages = refinedMessages;
    }

    aiTraceLogger.traceEvent("ai:prepare_reply:finish", {
      agentId: agent.id,
      tenantId: input.tenantId,
      dealId: null,
      contactId: null,
      model: completion.model ?? model,
      tokensIn: completion.tokensIn,
      tokensOut: completion.tokensOut,
      latencyMs: completion.latencyMs,
      rawCompletion: completion.content,
      parsedMessages: messages,
      handoffRequired: parsed ? parsed.handoff_required : false,
      sessionPause: parsed ? parsed.session_pause : false,
      status: parsed === null ? "unparsable_fallback" : "replied",
      isTestChat: true,
    });

    const replyText = messages.join("\n\n");

    // Фиксируем использование в журнале
    void this.chargeUsage({
      tenantId: input.tenantId,
      agentId: agent.id,
      model,
      tokensIn: completion.tokensIn ?? 0,
      tokensOut: completion.tokensOut ?? 0,
      latencyMs: completion.latencyMs ?? 0,
      status: "success",
      errorMessage: "",
    }).catch((err) => {
      this.log.warn({ err }, "Не удалось зафиксировать статистику тестового чата");
    });

    return {
      reply: replyText,
      messages,
      tokens: (completion.tokensIn ?? 0) + (completion.tokensOut ?? 0),
      latencyMs: completion.latencyMs ?? 0,
    };
  }

  /**
   * Быстрый отказоустойчивый переводчик сообщений при несовпадении языка (Language Guard).
   */
  private async translateMessages(params: {
    messages: string[];
    targetLanguage: string;
    tenantId?: string;
  }): Promise<string[]> {
    try {
      const completion = await this.chat.complete({
        model: "gemini/gemini-3.5-flash-lite",
        messages: [
          {
            role: "system",
            content: `You are an expert customer service translator.
Translate the following chat messages into ${params.targetLanguage}.
Rules:
1. Preserve the exact meaning, polite tone, and any markdown links [text](url).
2. Return STRICT JSON: { "messages": ["translated message 1", ...] }
3. No commentary, markdown wrappers or preamble.`,
          },
          {
            role: "user",
            content: JSON.stringify({ messages: params.messages }),
          },
        ],
        temperature: 0.1,
        maxTokens: 512,
        jsonMode: true,
        tenantId: params.tenantId,
      });

      const parsed = JSON.parse(completion.content) as { messages?: string[] };
      if (Array.isArray(parsed.messages) && parsed.messages.length > 0) {
        return parsed.messages.filter((m) => typeof m === "string" && m.trim().length > 0);
      }
    } catch (err) {
      this.log.warn({ err }, "[AgentPipeline] Translation helper error");
    }
    return params.messages;
  }
}
