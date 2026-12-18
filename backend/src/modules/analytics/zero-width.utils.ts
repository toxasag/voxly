import { randomBytes } from "node:crypto";

/**
 * Утилиты невидимой (Zero-Width Unicode) стеганографии для сквозной атрибуции
 * сообщений в WhatsApp и личном Telegram без видимых клиенту технических кодов.
 *
 * Формат маркера: FRAME + (ZERO|ONE){16..32} + FRAME
 * - U+200B (ZERO WIDTH SPACE)     -> бит 0
 * - U+200C (ZERO WIDTH NON-JOINER) -> бит 1
 * - U+200D (ZERO WIDTH JOINER)     -> обрамляющий маркер пакета
 *
 * Обрамление с двух сторон гарантирует, что при очистке и декодировании не будут
 * задеты обычные составные ZWJ-эмодзи (например, 👨‍👩‍👧).
 */

export const ZW_ZERO = "\u200B";
export const ZW_ONE = "\u200C";
export const ZW_FRAME = "\u200D";

const ZW_TOKEN_REGEX = /\u200D([\u200B\u200C]{16,32})\u200D/;
const ZW_TOKEN_GLOBAL_REGEX = /\s*\u200D[\u200B\u200C]{16,32}\u200D/g;

/** Генерирует компактный 6-символьный hex-токен (24 бита, 26 невидимых символов). */
export function generateZwToken(): string {
  return randomBytes(3).toString("hex");
}

/** Кодирует hex-токен (4–8 символов) в невидимую строку Zero-Width символов. */
export function encodeZeroWidth(hexToken: string): string {
  const clean = hexToken.trim().toLowerCase();
  if (!/^[0-9a-f]{4,8}$/.test(clean)) {
    throw new Error(`Invalid Zero-Width hex token: ${hexToken}`);
  }

  let bits = "";
  for (let i = 0; i < clean.length; i++) {
    const nibble = Number.parseInt(clean.charAt(i), 16);
    bits += nibble.toString(2).padStart(4, "0");
  }

  let encoded = ZW_FRAME;
  for (let i = 0; i < bits.length; i++) {
    encoded += bits.charAt(i) === "1" ? ZW_ONE : ZW_ZERO;
  }
  encoded += ZW_FRAME;
  return encoded;
}

/** Извлекает и декодирует hex-токен из текста входящего сообщения. */
export function extractZeroWidth(text: string | null | undefined): string | null {
  if (!text) return null;
  const match = ZW_TOKEN_REGEX.exec(text);
  if (!match?.[1]) return null;

  const bitsStr = match[1];
  if (bitsStr.length % 4 !== 0) return null;

  let hex = "";
  for (let i = 0; i < bitsStr.length; i += 4) {
    let nibble = 0;
    for (let b = 0; b < 4; b++) {
      nibble = (nibble << 1) | (bitsStr.charAt(i + b) === ZW_ONE ? 1 : 0);
    }
    hex += nibble.toString(16);
  }
  return hex;
}

/**
 * Удаляет встроенный Zero-Width маркер из текста сообщения перед сохранением в CRM,
 * не затрагивая составные ZWJ-эмодзи в остальной части текста.
 */
export function stripZeroWidth(text: string): string {
  if (!text) return "";
  return text.replace(ZW_TOKEN_GLOBAL_REGEX, "").trim();
}
