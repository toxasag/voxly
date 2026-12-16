import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { DealAnalyticsTab } from "@/components/crm/deals/DealAnalyticsTab";
import type { DealDTO } from "@/lib/api/use-deals";

vi.mock("@/lib/api/use-contacts", () => ({
  useContact: vi.fn(() => ({
    data: null,
    isLoading: false,
    error: null,
  })),
}));

function createDealWithGeo(geoData?: Record<string, unknown>): DealDTO {
  return {
    id: "deal-geo-1",
    pipelineId: "pipe-1",
    stageId: "stage-1",
    contactId: null,
    companyId: null,
    companyName: null,
    contactName: null,
    ownerName: null,
    title: "Тестовая сделка",
    description: "",
    budget: 0,
    currency: "RUB",
    customFields: geoData ? { geo: geoData } : {},
    sourceMetadata: {},
    createdBy: "user-1",
    ownerId: "user-1",
    closeDate: null,
    position: 0,
    closedAt: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

describe("DealAnalyticsTab Geolocation View", () => {
  it("renders textual geolocation without any iframe or map embed", () => {
    const deal = createDealWithGeo({
      ip: "109.95.217.174",
      isp: "Limited Liability Company Sviaz Industriya",
      city: "Москва",
      region: "Москва",
      address: "Москва, Россия",
      country: "Россия",
      countryCode: "RU",
      latitude: 55.7558,
      longitude: 37.6173,
      timezone: "Europe/Moscow",
      provider: "ip-api",
      sourceType: "ip",
    });

    const { container } = render(<DealAnalyticsTab deal={deal} />);

    // Проверяем, что никаких iframe нет в DOM
    const iframes = container.querySelectorAll("iframe");
    expect(iframes.length).toBe(0);

    // Проверяем текстовые данные геолокации
    expect(screen.getByText("Геолокация и адрес посетителя")).toBeDefined();
    expect(screen.getByText("Москва, Россия (RU)")).toBeDefined();
    expect(screen.getByText("Москва, Россия")).toBeDefined();
    expect(screen.getByText("Широта: 55.75580, Долгота: 37.61730")).toBeDefined();
    expect(screen.getByText("Europe/Moscow")).toBeDefined();

    // Проверяем внешние ссылки
    const yandexLink = container.querySelector<HTMLAnchorElement>('a[href*="yandex.ru/maps"]');
    expect(yandexLink).not.toBeNull();
    expect(yandexLink?.getAttribute("target")).toBe("_blank");

    const googleLink = container.querySelector<HTMLAnchorElement>('a[href*="google.com/maps"]');
    expect(googleLink).not.toBeNull();
    expect(googleLink?.getAttribute("target")).toBe("_blank");

    const osmLink = container.querySelector<HTMLAnchorElement>('a[href*="openstreetmap.org"]');
    expect(osmLink).not.toBeNull();
    expect(osmLink?.getAttribute("target")).toBe("_blank");
  });

  it("renders clean empty state when geolocation data is absent", () => {
    const deal = createDealWithGeo(undefined);
    deal.customFields = {
      page_url: "https://example.com/test",
    };

    render(<DealAnalyticsTab deal={deal} />);

    expect(screen.getByText("Геолокация и адрес посетителя")).toBeDefined();
    expect(screen.getByText("Нет данных")).toBeDefined();
    expect(
      screen.getByText("Геолокационные данные не зафиксированы (посетитель не передал координаты или IP скрыт)."),
    ).toBeDefined();
  });

  it("renders flat site sourceMetadata (UTM, yclid, ym_client_id, page_url) even when customFields are empty", () => {
    const deal = createDealWithGeo(undefined);
    deal.customFields = {};
    deal.sourceMetadata = {
      channel: "site",
      site_id: "679444d2-503b-4f50-af6b-c266b0117148",
      site_url: "serviceru.ru",
      page_url: "https://serviceru.ru/?utm_source=yandex_search&yclid=8620982529033502719",
      form_name: "Лендинг AI-виджет",
      utm_source: "yandex_search",
      utm_medium: "aividzhet",
      utm_campaign: "text1",
      ym_client_id: "1797086916696848402",
      yclid: "8620982529033502719",
    };

    render(<DealAnalyticsTab deal={deal} />);

    expect(screen.getByText("Форма на сайте")).toBeDefined();
    expect(screen.getByText("serviceru.ru")).toBeDefined();
    expect(screen.getByText("yandex_search")).toBeDefined();
    expect(screen.getByText("aividzhet")).toBeDefined();
    expect(screen.getByText("text1")).toBeDefined();
    expect(screen.getByText("8620982529033502719")).toBeDefined();
    expect(screen.getByText("1797086916696848402")).toBeDefined();
  });
});
