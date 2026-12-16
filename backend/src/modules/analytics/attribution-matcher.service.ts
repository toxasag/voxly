import { query, queryOne } from "../../db/client.js";
import type { MessengerType } from "./analytics.types.js";
import { extractZeroWidth, stripZeroWidth } from "./zero-width.utils.js";

export type AttributionMatchMethod =
  | "zw_token"
  | "start_token"
  | "lead_code"
  | "bot_start_user"
  | "phone_exact"
  | "text_similarity"
  | "name_time_window"
  | "time_window_unique";

export interface AnalyticsSessionMatchRow {
  id: string;
  tenant_id: string;
  session_token: string;
  ga_client_id: string | null;
  ym_client_id: string | null;
  yandexuid: string | null;
  gclid: string | null;
  yclid: string | null;
  fbclid: string | null;
  vkclid: string | null;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  utm_content: string | null;
  utm_term: string | null;
  referrer: string | null;
  page_url: string | null;
  channel_account_id: string | null;
  messenger_type: MessengerType;
  messenger_user_id: string | null;
  messenger_username: string | null;
  messenger_chat_id: string | null;
  status: string;
  prechat_name: string | null;
  prechat_phone: string | null;
  prechat_lead_code: string | null;
  prechat_message: string | null;
  zw_token: string | null;
  ab_variant: string | null;
  is_pasted: boolean | null;
  has_url: boolean | null;
  clicked_at: Date | string | null;
  created_at: Date | string;
}

export interface InboundAttributionParams {
  messengerType: MessengerType;
  text: string;
  senderPhone?: string | null;
  senderName?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  senderUsername?: string | null;
  externalUserId?: string | null;
  chatId?: string | null;
  now?: Date;
}

export interface MatchedAttributionResult {
  session: AnalyticsSessionMatchRow;
  matchMethod: AttributionMatchMethod;
  matchConfidence: number;
  delaySeconds: number;
  cleanedText: string;
}

const GENERIC_GREETINGS: ReadonlySet<string> = new Set([
  "привет",
  "здравствуйте",
  "здравствуй",
  "добрый день",
  "доброе утро",
  "добрый вечер",
  "hello",
  "hi",
  "начало диалога",
]);

const PLACEHOLDER_NAMES: ReadonlySet<string> = new Set([
  "посетитель",
  "клиент",
  "пользователь",
  "гость",
  "visitor",
  "guest",
  "client",
  "user",
  "unknown",
  "без имени",
]);

const RU_DIMINUTIVE_GROUPS: ReadonlyArray<ReadonlyArray<string>> = [
  ["александр", "александра", "саша", "саня", "шура", "alexander", "alex"],
  ["дмитрий", "дима", "димка", "митя", "dmitry", "dmitriy", "dima"],
  ["владимир", "вова", "володя", "vladimir", "vova"],
  ["максим", "макс", "maxim", "maksim", "max"],
  ["николай", "коля", "nikolay", "nikolai", "kolya"],
  ["сергей", "сережа", "серёжа", "sergey", "sergei"],
  ["евгений", "евгения", "женя", "evgeny", "evgeniy", "zhenya"],
  ["алексей", "леша", "лёша", "алёша", "aleksey", "alexey", "lesha"],
  ["даниил", "данил", "данила", "денис", "даня", "дэн", "daniil", "danil", "denis", "dan"],
  ["анастасия", "настя", "anastasia", "anastasiya", "nastya"],
  ["екатерина", "катя", "катенька", "ekaterina", "kate", "katya"],
  ["мария", "маша", "марья", "maria", "masha"],
  ["татьяна", "таня", "tatyana", "tatiana", "tanya"],
  ["елена", "лена", "алена", "алёна", "elena", "alena", "lena"],
  ["ольга", "оля", "olga", "olya"],
  ["наталья", "наталия", "наташа", "natalia", "natalya", "natasha"],
  ["михаил", "миша", "mikhail", "michael", "misha"],
  ["павел", "паша", "pavel", "pasha"],
  ["иван", "ваня", "ivan", "vanya"],
  ["андрей", "andrey", "andrei", "andrew"],
  ["артем", "артём", "тема", "artem", "artyom"],
  ["илья", "илюша", "ilya", "ilia"],
  ["кирилл", "кирюша", "kirill"],
  ["виктор", "витя", "viktor", "victor"],
  ["виктория", "вика", "viktoria", "victoria", "vika"],
  ["юлия", "юля", "julia", "yulia", "yuliya"],
  ["светлана", "света", "svetlana", "sveta"],
  ["роман", "рома", "roman", "roma"],
  ["антон", "тоха", "anton"],
  ["игорь", "igor"],
  ["олег", "oleg"],
  ["константин", "костя", "konstantin", "kostya"],
  ["валерий", "валерия", "валера", "valery", "valera"],
  ["станислав", "стас", "stanislav", "stas"],
  ["ярослав", "ярик", "yaroslav"],
  ["руслан", "ruslan"],
  ["тимур", "timur"],
];

const CANONICAL_NAME_MAP = new Map<string, string>();
for (const group of RU_DIMINUTIVE_GROUPS) {
  const canonical = group[0]!;
  for (const variant of group) {
    CANONICAL_NAME_MAP.set(variant, canonical);
  }
}

const CYRILLIC_TO_LATIN: Record<string, string> = {
  а: "a",
  б: "b",
  в: "v",
  г: "g",
  д: "d",
  е: "e",
  ё: "e",
  ж: "zh",
  з: "z",
  и: "i",
  й: "y",
  к: "k",
  л: "l",
  м: "m",
  н: "n",
  о: "o",
  п: "p",
  р: "r",
  с: "s",
  т: "t",
  у: "u",
  ф: "f",
  х: "kh",
  ц: "ts",
  ч: "ch",
  ш: "sh",
  щ: "shch",
  ъ: "",
  ы: "y",
  ь: "",
  э: "e",
  ю: "yu",
  я: "ya",
};

/** Нормализует текст сообщения для сравнения (без учёта регистра, ё/е, пунктуации). */
export function normalizeMatchText(raw: string | null | undefined): string {
  if (!raw) return "";
  return stripZeroWidth(raw)
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  let prev = new Array<number>(n + 1);
  let curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;

  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    const chA = a.charAt(i - 1);
    for (let j = 1; j <= n; j++) {
      const cost = chA === b.charAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(
        (prev[j] ?? 0) + 1,
        (curr[j - 1] ?? 0) + 1,
        (prev[j - 1] ?? 0) + cost,
      );
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[n] ?? 0;
}

/**
 * Возвращает оценку схожести двух текстов в диапазоне [0, 1]
 * как максимум между Levenshtein-схожестью и токенным Jaccard.
 */
export function computeTextSimilarity(aRaw: string, bRaw: string): number {
  const a = normalizeMatchText(aRaw);
  const b = normalizeMatchText(bRaw);
  if (!a || !b) return 0;
  if (a === b) return 1;

  const maxLen = Math.max(a.length, b.length);
  const levSim = maxLen > 0 ? 1 - levenshteinDistance(a, b) / maxLen : 0;

  const tokensA = new Set(a.split(" ").filter((t) => t.length >= 2));
  const tokensB = new Set(b.split(" ").filter((t) => t.length >= 2));
  let jaccard = 0;
  if (tokensA.size > 0 && tokensB.size > 0) {
    let intersection = 0;
    for (const token of tokensA) {
      if (tokensB.has(token)) intersection++;
    }
    const union = tokensA.size + tokensB.size - intersection;
    jaccard = union > 0 ? intersection / union : 0;
  }

  return Math.max(levSim, jaccard);
}

/** Транслитерирует кириллицу в латиницу для кросс-алфавитного сравнения имён. */
export function transliterateToLatin(input: string): string {
  let out = "";
  for (const ch of input.toLowerCase()) {
    out += CYRILLIC_TO_LATIN[ch] ?? ch;
  }
  return out.replace(/[^a-z0-9]/g, "");
}

/** Приводит имя человека к нормализованному токену / канонической форме. */
export function normalizePersonName(raw: string | null | undefined): string {
  if (!raw) return "";
  const cleaned = raw
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/^@/, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned || PLACEHOLDER_NAMES.has(cleaned)) return "";
  const firstToken = cleaned.split(" ")[0] ?? "";
  if (!firstToken || PLACEHOLDER_NAMES.has(firstToken)) return "";
  return CANONICAL_NAME_MAP.get(firstToken) ?? firstToken;
}

function isPlaceholderPersonName(raw: string | null | undefined): boolean {
  return normalizePersonName(raw) === "";
}

/** Проверяет, совпадает ли имя из пред-чата с любым из кандидатов профиля мессенджера. */
export function namesMatch(
  prechatName: string | null | undefined,
  senderCandidates: ReadonlyArray<string | null | undefined>,
): boolean {
  const target = normalizePersonName(prechatName);
  if (!target) return false;

  const targetLat = transliterateToLatin(target);
  const prechatRawWords = (prechatName ?? "")
    .toLowerCase()
    .replace(/ё/g, "е")
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 2 && !PLACEHOLDER_NAMES.has(w));

  for (const cand of senderCandidates) {
    if (!cand) continue;
    const candParts = cand
      .replace(/^@/, "")
      .split(/[\s._-]+/)
      .filter((p) => p.length >= 2);

    for (const part of candParts) {
      const normCand = normalizePersonName(part);
      if (!normCand) continue;
      if (normCand === target) return true;

      const candLat = transliterateToLatin(normCand);
      if (targetLat.length >= 3 && candLat.length >= 3) {
        if (targetLat === candLat) return true;
        if (Math.min(targetLat.length, candLat.length) >= 4) {
          const maxLen = Math.max(targetLat.length, candLat.length);
          if (1 - levenshteinDistance(targetLat, candLat) / maxLen >= 0.8) {
            return true;
          }
        }
      }

      for (const word of prechatRawWords) {
        const wLat = transliterateToLatin(word);
        if (wLat.length >= 4 && candLat.includes(wLat)) return true;
      }
    }
  }
  return false;
}

function lastTenDigits(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 10) return null;
  return digits.slice(-10);
}

function extractRefAndLeadCode(rawText: string): { sessionToken: string | null; leadCode: string | null } {
  const leadCodeMatch =
    rawText.match(/(?:код|code)[:\s]*(vx-[a-z0-9]{4,6})/i) ||
    rawText.match(/\b(vx-[a-z0-9]{4,6})\b/i);
  const sessionTokenMatch =
    rawText.match(/\[ID:(ref_[a-zA-Z0-9_-]+)\]/) ||
    rawText.match(/\b(ref_[a-zA-Z0-9_-]+)\b/);

  return {
    leadCode: leadCodeMatch?.[1] ? leadCodeMatch[1].toLowerCase() : null,
    sessionToken: sessionTokenMatch?.[1] ?? null,
  };
}

function computeDelaySeconds(session: AnalyticsSessionMatchRow, now: Date): number {
  const startRaw = session.clicked_at ?? session.created_at;
  const startMs = new Date(startRaw).getTime();
  if (!Number.isFinite(startMs)) return 0;
  return Math.max(0, Math.round((now.getTime() - startMs) / 1000));
}

export class AttributionMatcherService {
  /**
   * 4-уровневый каскад склейки входящего сообщения мессенджера с сессией на сайте.
   * Работает строго в рамках `tenant_id`.
   */
  async matchInboundToSession(
    tenantId: string,
    params: InboundAttributionParams,
  ): Promise<MatchedAttributionResult | null> {
    const now = params.now ?? new Date();
    const rawText = params.text ?? "";
    const cleanedText = stripZeroWidth(rawText);

    // Уровень 1: Детерминированные маркеры (Zero-Width, ref_, vx-, handleBotStart, телефон)
    const deterministic = await this.matchDeterministic(tenantId, params, rawText);
    if (deterministic) {
      return this.finalizeMatch(tenantId, deterministic.session, deterministic.method, 1.0, cleanedText, params, now);
    }

    // Кандидаты во временном окне 10 минут для вероятностного каскада (Уровни 2–4)
    const candidates = await this.loadRecentClickedSessions(tenantId, params.messengerType, now);
    if (candidates.length === 0) {
      return null;
    }

    // Уровень 2: Совпадение текста сообщения в окне <= 10 минут
    const textMatch = this.matchByTextSimilarity(cleanedText, candidates);
    if (textMatch) {
      return this.finalizeMatch(
        tenantId,
        textMatch.session,
        "text_similarity",
        textMatch.confidence,
        cleanedText,
        params,
        now,
      );
    }

    // Уровень 3: Совпадение имени из пред-чата с именем отправителя в окне <= 10 минут (ключевой для MAX)
    const nameMatch = this.matchBySenderName(params, candidates, now);
    if (nameMatch) {
      return this.finalizeMatch(
        tenantId,
        nameMatch.session,
        "name_time_window",
        nameMatch.confidence,
        cleanedText,
        params,
        now,
      );
    }

    // Уровень 4: Единственный несклеенный клик в этот мессенджер за последние 3 минуты
    const uniqueMatch = this.matchByUniqueTimeWindow(params, candidates, now);
    if (uniqueMatch) {
      return this.finalizeMatch(
        tenantId,
        uniqueMatch,
        "time_window_unique",
        0.85,
        cleanedText,
        params,
        now,
      );
    }

    return null;
  }

  /**
   * Сохраняет ссылку на созданную/обновлённую сделку CRM в записи `analytics_sessions`.
   */
  async linkMatchedDeal(tenantId: string, sessionId: string, dealId: string): Promise<void> {
    await query(
      `UPDATE analytics_sessions
       SET matched_deal_id = $3
       WHERE tenant_id = $1 AND id = $2`,
      [tenantId, sessionId, dealId],
    );
  }

  private async matchDeterministic(
    tenantId: string,
    params: InboundAttributionParams,
    rawText: string,
  ): Promise<{ session: AnalyticsSessionMatchRow; method: AttributionMatchMethod } | null> {
    // 1.1 Zero-Width Unicode токен
    const zwToken = extractZeroWidth(rawText);
    if (zwToken) {
      const session = await queryOne<AnalyticsSessionMatchRow>(
        `SELECT * FROM analytics_sessions
         WHERE tenant_id = $1 AND zw_token = $2 AND status IN ('clicked', 'opened')
         ORDER BY created_at DESC LIMIT 1`,
        [tenantId, zwToken],
      );
      if (session) return { session, method: "zw_token" };
    }

    // 1.2 Токен ref_... или код vx-xxxx
    const { sessionToken, leadCode } = extractRefAndLeadCode(rawText);
    if (sessionToken) {
      const session = await queryOne<AnalyticsSessionMatchRow>(
        `SELECT * FROM analytics_sessions
         WHERE tenant_id = $1 AND session_token = $2 AND status IN ('clicked', 'opened')
         ORDER BY created_at DESC LIMIT 1`,
        [tenantId, sessionToken],
      );
      if (session) return { session, method: "start_token" };
    }

    if (leadCode) {
      const session = await queryOne<AnalyticsSessionMatchRow>(
        `SELECT * FROM analytics_sessions
         WHERE tenant_id = $1 AND prechat_lead_code = $2 AND status IN ('clicked', 'opened')
         ORDER BY created_at DESC LIMIT 1`,
        [tenantId, leadCode],
      );
      if (session) return { session, method: "lead_code" };
    }

    // 1.3 Предварительно привязанный Telegram/MAX бот (/start)
    if (params.externalUserId) {
      const session = await queryOne<AnalyticsSessionMatchRow>(
        `SELECT * FROM analytics_sessions
         WHERE tenant_id = $1
           AND messenger_type = $2
           AND messenger_user_id = $3
           AND status = 'opened'
         ORDER BY created_at DESC LIMIT 1`,
        [tenantId, params.messengerType, params.externalUserId],
      );
      if (session) return { session, method: "bot_start_user" };
    }

    // 1.4 Совпадение номера телефона из пред-чата в окне 24 часа
    const phoneTail = lastTenDigits(params.senderPhone);
    if (phoneTail) {
      const session = await queryOne<AnalyticsSessionMatchRow>(
        `SELECT * FROM analytics_sessions
         WHERE tenant_id = $1
           AND messenger_type = $2
           AND status = 'clicked'
           AND prechat_phone IS NOT NULL
           AND RIGHT(REGEXP_REPLACE(prechat_phone, '[^0-9]', '', 'g'), 10) = $3
           AND COALESCE(clicked_at, created_at) >= now() - interval '24 hours'
         ORDER BY COALESCE(clicked_at, created_at) DESC LIMIT 1`,
        [tenantId, params.messengerType, phoneTail],
      );
      if (session) return { session, method: "phone_exact" };
    }

    return null;
  }

  private async loadRecentClickedSessions(
    tenantId: string,
    messengerType: MessengerType,
    now: Date,
  ): Promise<AnalyticsSessionMatchRow[]> {
    const windowStartIso = new Date(now.getTime() - 10 * 60 * 1000).toISOString();
    const rows = await query<AnalyticsSessionMatchRow>(
      `SELECT * FROM analytics_sessions
       WHERE tenant_id = $1
         AND messenger_type = $2
         AND status = 'clicked'
         AND COALESCE(clicked_at, created_at) >= $3::timestamptz
       ORDER BY COALESCE(clicked_at, created_at) DESC
       LIMIT 20`,
      [tenantId, messengerType, windowStartIso],
    );
    return Array.isArray(rows) ? rows : [];
  }

  private matchByTextSimilarity(
    cleanedText: string,
    candidates: ReadonlyArray<AnalyticsSessionMatchRow>,
  ): { session: AnalyticsSessionMatchRow; confidence: number } | null {
    const normInbound = normalizeMatchText(cleanedText);
    if (normInbound.length < 4 || GENERIC_GREETINGS.has(normInbound)) {
      return null;
    }

    let best: { session: AnalyticsSessionMatchRow; score: number } | null = null;
    for (const session of candidates) {
      const normPrechat = normalizeMatchText(session.prechat_message);
      if (normPrechat.length < 4 || GENERIC_GREETINGS.has(normPrechat)) continue;

      const score = computeTextSimilarity(normInbound, normPrechat);
      if (score >= 0.75 && (!best || score > best.score)) {
        best = { session, score };
      }
    }

    if (!best) return null;
    const confidence = best.score >= 0.99 ? 0.99 : Number((0.9 + 0.08 * best.score).toFixed(3));
    return { session: best.session, confidence };
  }

  private matchBySenderName(
    params: InboundAttributionParams,
    candidates: ReadonlyArray<AnalyticsSessionMatchRow>,
    now: Date,
  ): { session: AnalyticsSessionMatchRow; confidence: number } | null {
    const senderCandidates = [
      params.firstName,
      params.lastName ? `${params.firstName ?? ""} ${params.lastName}`.trim() : null,
      params.senderName,
      params.senderUsername,
    ];
    if (senderCandidates.every((c) => isPlaceholderPersonName(c))) {
      return null;
    }

    const matched = candidates.filter((s) => namesMatch(s.prechat_name, senderCandidates));
    if (matched.length === 0) return null;

    if (matched.length === 1) {
      return { session: matched[0]!, confidence: 0.94 };
    }

    // Если совпало несколько кликов с таким именем — берём самый свежий, если он заметно свежее (< 3 мин)
    const freshest = matched[0]!;
    const delaySec = computeDelaySeconds(freshest, now);
    if (delaySec <= 180) {
      return { session: freshest, confidence: 0.9 };
    }
    return null;
  }

  private matchByUniqueTimeWindow(
    params: InboundAttributionParams,
    candidates: ReadonlyArray<AnalyticsSessionMatchRow>,
    now: Date,
  ): AnalyticsSessionMatchRow | null {
    const recent3Min = candidates.filter((s) => computeDelaySeconds(s, now) <= 180);
    if (recent3Min.length !== 1) {
      return null;
    }

    const candidate = recent3Min[0]!;
    const senderCandidates = [params.firstName, params.senderName, params.senderUsername];
    const hasPrechatName = !isPlaceholderPersonName(candidate.prechat_name);
    const hasSenderName = senderCandidates.some((c) => !isPlaceholderPersonName(c));

    // Если оба имени реальные, но явно принадлежат разным людям — не склеиваем вслепую
    if (hasPrechatName && hasSenderName && !namesMatch(candidate.prechat_name, senderCandidates)) {
      return null;
    }

    return candidate;
  }

  private async finalizeMatch(
    tenantId: string,
    session: AnalyticsSessionMatchRow,
    matchMethod: AttributionMatchMethod,
    matchConfidence: number,
    cleanedText: string,
    params: InboundAttributionParams,
    now: Date,
  ): Promise<MatchedAttributionResult> {
    const delaySeconds = computeDelaySeconds(session, now);

    await query(
      `UPDATE analytics_sessions
       SET status = 'first_message_received',
           is_converted_to_chat = true,
           chat_converted_at = now(),
           first_message_at = now(),
           match_method = $2,
           match_confidence = $3,
           messenger_user_id = COALESCE(messenger_user_id, $4),
           messenger_username = COALESCE(messenger_username, $5),
           messenger_chat_id = COALESCE(messenger_chat_id, $6)
       WHERE tenant_id = $1 AND id = $7`,
      [
        tenantId,
        matchMethod,
        matchConfidence,
        params.externalUserId ?? null,
        params.senderUsername ?? null,
        params.chatId ?? null,
        session.id,
      ],
    );

    if (session.ab_variant) {
      try {
        await query(
          `INSERT INTO prechat_telemetry_events (
             tenant_id, session_id, event_type, ab_variant, messenger_type, metadata
           )
           VALUES ($1, $2, 'chat_started', $3, $4, $5)`,
          [
            tenantId,
            session.session_token,
            session.ab_variant,
            session.messenger_type,
            JSON.stringify({
              matchMethod,
              matchConfidence,
              delaySeconds,
              text: cleanedText.slice(0, 100),
            }),
          ],
        );
      } catch {
        // Фоновая телеметрия не должна ломать основной поток
      }
    }

    return {
      session,
      matchMethod,
      matchConfidence,
      delaySeconds,
      cleanedText,
    };
  }
}

export const attributionMatcherService = new AttributionMatcherService();
