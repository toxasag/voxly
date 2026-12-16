import { describe, expect, it } from "vitest";
import { hasSourceMetadataContent, resolveSourceMetadata } from "./source-metadata";

describe("resolveSourceMetadata", () => {
  it("parses real site webhook sourceMetadata (deals f7b86826 / 9a6b7891)", () => {
    const parsed = resolveSourceMetadata({
      sourceMetadata: {
        channel: "site",
        site_id: "679444d2-503b-4f50-af6b-c266b0117148",
        site_url: "serviceru.ru",
        page_url: "https://serviceru.ru/",
        form_name: "Лендинг AI-виджет",
        utm_source: null,
        utm_medium: null,
        utm_campaign: null,
        utm_content: null,
        utm_term: null,
        ym_client_id: "1797086916696848402",
        ga_client_id: null,
        form_data: {
          Name: "Ирина",
          Phone: "+79109437787",
          page_url: "https://serviceru.ru/",
          ym_client_id: "1797086916696848402",
        },
      },
      customFields: {
        ym_uid: "1797086916696848402",
      },
    });

    expect(hasSourceMetadataContent(parsed)).toBe(true);
    expect(parsed.page.url).toBe("https://serviceru.ru/");
    expect(parsed.page.domain).toBe("serviceru.ru");
    expect(parsed.analytics.ymUid).toBe("1797086916696848402");
    expect(parsed.utm).toEqual({});
    expect(parsed.clickIds).toEqual({});
  });

  it("extracts flat UTM, clickIds, referrer and device_info from site sourceMetadata and customFields", () => {
    const parsed = resolveSourceMetadata({
      sourceMetadata: {
        channel: "site",
        site_url: "serviceru.ru",
        page_url: "https://serviceru.ru/?utm_source=yandex_search&yclid=8620982529033502719",
        referrer: "https://yandex.ru/",
        utm_medium: "aividzhet",
        utm_campaign: "text1",
        ym_client_id: "1797059734209822305",
      },
      customFields: {
        device_info: {
          os: "Windows",
          browser: "Chrome",
          deviceType: "desktop",
          ip: "212.35.177.200",
        },
      },
    });

    expect(parsed.referrer).toBe("https://yandex.ru/");
    expect(parsed.utm).toEqual({
      utm_source: "yandex_search",
      utm_medium: "aividzhet",
      utm_campaign: "text1",
    });
    expect(parsed.clickIds).toEqual({
      yclid: "8620982529033502719",
    });
    expect(parsed.device.os).toBe("Windows");
    expect(parsed.device.browser).toBe("Chrome");
    expect(parsed.network.ip).toBe("212.35.177.200");
  });
});
