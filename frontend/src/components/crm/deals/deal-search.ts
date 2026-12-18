import type { DealDTO } from "@/lib/api/use-deals";

/**
 * Извлекает каноническую последовательность цифр для поиска по телефону
 * (`79855014040`, `+7 (985) 501-40-40`, `89855014040` -> `9855014040`).
 */
export function extractDealPhoneNeedle(rawQuery: string): string | null {
  const trimmed = rawQuery.trim();
  if (!trimmed) return null;

  const hasLetters = /[a-zA-Zа-яА-ЯёЁ]/.test(trimmed);
  const digits = trimmed.replace(/\D/g, "");
  if (digits.length < 4) return null;
  if (hasLetters && digits.length < 6) return null;

  if (digits.length === 11 && (digits.startsWith("7") || digits.startsWith("8"))) {
    return digits.slice(-10);
  }
  return digits;
}

/**
 * Единая клиентская фильтрация сделок (Канбан, календарь, счётчики) по заголовку,
 * описанию, контакту, компании, мессенджерам, ответственному и нормализованному телефону.
 */
export function matchesDealSearch(deal: DealDTO, rawQuery: string): boolean {
  const query = rawQuery.trim().toLowerCase();
  if (query.length === 0) return true;

  const textFields: Array<string | null | undefined> = [
    deal.title,
    deal.description,
    deal.contactName,
    deal.contactPhone,
    deal.contactEmail,
    deal.contactTelegramUsername,
    deal.contactWhatsapp,
    deal.companyName,
    deal.companyPhone,
    deal.companyEmail,
    deal.ownerName,
    deal.latestNote,
    ...(deal.contactSocials?.map((s) => s.value) ?? []),
  ];

  for (const field of textFields) {
    if (field && field.toLowerCase().includes(query)) {
      return true;
    }
  }

  const phoneNeedle = extractDealPhoneNeedle(rawQuery);
  if (phoneNeedle === null) return false;

  const phoneCandidates: Array<string | null | undefined> = [
    deal.contactPhone,
    deal.contactWhatsapp,
    deal.companyPhone,
    deal.title,
    deal.description,
    ...(deal.contactSocials?.map((s) => s.value) ?? []),
  ];

  for (const candidate of phoneCandidates) {
    if (!candidate) continue;
    const candidateDigits = candidate.replace(/\D/g, "");
    if (candidateDigits.includes(phoneNeedle)) {
      return true;
    }
  }

  return false;
}
