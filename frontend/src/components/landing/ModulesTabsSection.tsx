"use client";

import { useState } from "react";
import { BarChart3, Bot, CheckCircle2, MessageSquare, Receipt, Wrench } from "lucide-react";

interface ModuleTab {
  id: string;
  label: string;
  icon: typeof Bot;
  title: string;
  description: string;
  bullets: readonly string[];
  highlightTitle: string;
  highlightText: string;
  mediaType: "video" | "image";
  mediaSrc: string;
  mediaPoster?: string;
  mediaAlt: string;
}

const MODULE_TABS: readonly ModuleTab[] = [
  {
    id: "ai",
    label: "ИИ-менеджер 24/7",
    icon: Bot,
    title: "ИИ-консультант, который работает по вашему прайсу и складу",
    description:
      "Обучается за 5 минут на страницах сайта, прайсах PDF/XLSX, экспорте переписок и отзывах с Яндекс.Карт, 2ГИС и Авито. Дообучается на успешных диалогах ваших менеджеров.",
    bullets: [
      "Отвечает за 5 секунд в веб-чате, MAX, Telegram, WhatsApp* и Авито",
      "Распознаёт голосовые сообщения, кружочки, фотографии поломок и документы",
      "Сам проверяет наличие запчасти, записывает на слот и называет статус ремонта",
      "Переводит диалог на живого оператора вместе с кратким пересказом",
    ],
    highlightTitle: "Режим черновиков для сложных продаж",
    highlightText:
      "Если не хотите сразу включать автоответы, переведите агента в режим подсказок: он подготовит готовый ответ по базе знаний, а менеджер отправит его одним кликом.",
    mediaType: "image",
    mediaSrc: "/landing/screen-ai-bots.webp",
    mediaAlt: "Настройка ИИ-агента и выбор контекста CRM в GETVOXLY",
  },
  {
    id: "messengers",
    label: "MAX, TG, WA*, Авито",
    icon: MessageSquare,
    title: "Единое окно диалогов без доплаты агрегаторам за каналы",
    description:
      "Все переписки компании хранятся в карточках сделок и контактов. По номеру телефона CRM сама проверяет, где зарегистрирован клиент — в MAX, Telegram или WhatsApp*.",
    bullets: [
      "Нативный клиент MAX (личный номер и бот) с расшифровкой голосовых сообщений",
      "Личный Telegram и Telegram-бот: можно писать клиенту первым по номеру телефона",
      "Встроенный Android Caller ID (~2 МБ): определяет звонящего на обычной SIM-карте и открывает карточку на ПК",
      "Двусторонняя передача лидов и диалогов с Битрикс24 и amoCRM",
    ],
    highlightTitle: "Каскадная доставка вместо банов WhatsApp*",
    highlightText:
      "Система проверяет мессенджеры клиента и в первую очередь отправляет статусы и счета в MAX или Telegram, чтобы не терять номер из-за блокировок.",
    mediaType: "image",
    mediaSrc: "/landing/screen-inbox-ai.webp",
    mediaAlt: "Единый центр сообщений Входящие GETVOXLY с каналами MAX, Telegram, WhatsApp и онлайн-чатом",
  },
  {
    id: "sc",
    label: "Сервисный центр и склад",
    icon: Wrench,
    title: "От приёмки техники до расчёта зарплаты мастеров в одном окне",
    description:
      "Закрывает полный цикл ремонта и торговли запчастями. Сокращает рутину приёмки и снимает вопросы клиентов о готовности заказа.",
    bullets: [
      "Одиночная и пакетная приёмка, серийники/IMEI, фото дефектов и история ремонтов",
      "Партионный склад FIFO с учётом стоимости доставки (landed cost) и заявками поставщикам",
      "Печать актов приёма/выдачи A4/A5/80 мм и QR-код на квитанции для проверки статуса ремонта",
      "Авторасчёт зарплаты мастерам (% от работ или чистой прибыли) и перехват негативных отзывов",
    ],
    highlightTitle: "Готовый переезд с RemOnline и LiveSklad",
    highlightText:
      "Переносим базу клиентов, историю нарядов и складские остатки за 1 рабочий день без остановки приёмки.",
    mediaType: "video",
    mediaSrc: "/landing/sc-workflow.mp4",
    mediaPoster: "/landing/sc-workflow-poster.webp",
    mediaAlt: "Видео процесса работы в заказе-наряде сервисного центра GETVOXLY",
  },
  {
    id: "analytics",
    label: "Сквозная аналитика",
    icon: BarChart3,
    title: "Считает окупаемость рекламы по чистой прибыли, а не по кликам",
    description:
      "Сквозная аналитика встроена в ту же базу, где лежат склад и финансы. Она знает не только сумму заказа, но и себестоимость запчасти и процент мастера.",
    bullets: [
      "Невидимая атрибуция переходов в MAX, Telegram и WhatsApp* без кодов #4821 в тексте клиента",
      "Подключение Яндекс.Метрики в 1 клик (агентский доступ без передачи паролей)",
      "Автоимпорт расходов из Яндекс.Директ, Авито Pro и VK + передача офлайн-конверсий и Google Ads фида",
      "Отправка в автостратегии Директа ценности именно маржинальных заказов",
    ],
    highlightTitle: "Заменяет внешний сервис за 7 000–15 000 ₽/мес",
    highlightText:
      "Не нужно два месяца настраивать Roistat или Calltouch: источники, звонки, чаты и оплаты уже связаны внутри CRM.",
    mediaType: "image",
    mediaSrc: "/landing/screen-analytics.webp",
    mediaAlt: "Сквозная аналитика выручки, чистой прибыли и среднего чека в GETVOXLY",
  },
  {
    id: "finance",
    label: "Финансы и Эльба",
    icon: Receipt,
    title: "Прозрачные кассы, P&L, 54-ФЗ и выгрузка в Контур.Эльбу",
    description:
      "Каждая операция привязана к сделке или наряду. Собственник видит реальный остаток в кассе, на расчётном счёте и чистую прибыль за любой период.",
    bullets: [
      "КП и счета PDF с ГОСТ-QR кодом, сводные счета по ремонтам и отправка прямо в чат",
      "Управленческий отчёт P&L и ДДС с исключением внутренних переводов между счетами",
      "Автозаполнение реквизитов контрагентов по ИНН через DaData и ЕГРЮЛ ФНС",
      "Выгрузка счетов в Контур.Эльбу в 1 клик, поддержка касс 54-ФЗ (АТОЛ/Эвотор) и оплаты по СБП",
    ],
    highlightTitle: "Контроль маржи до выдачи заказа",
    highlightText:
      "На вкладке экономики видно выручку, закупку деталей, зарплату мастера и итоговую прибыль по каждой отдельной сделке и ремонту.",
    mediaType: "image",
    mediaSrc: "/landing/screen-finance.webp",
    mediaAlt: "Модуль финансов GETVOXLY: кассы, расчётный счёт, ДДС и отчёт P&L",
  },
];

export function ModulesTabsSection() {
  const [activeId, setActiveId] = useState<string>(MODULE_TABS[0].id);
  const current = MODULE_TABS.find((t) => t.id === activeId) ?? MODULE_TABS[0];

  return (
    <section id="modules" className="border-b border-[#e5e5e5] bg-[#fbfbfb] px-4 py-16 sm:px-6">
      <div className="mx-auto max-w-6xl">
        <div className="max-w-2xl">
          <h2 className="text-2xl font-bold tracking-tight text-[#111111] sm:text-3xl">
            Что внутри каждого модуля GETVOXLY
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-[#666666] sm:text-base">
            Все инструменты работают на одной базе клиентов и заказов, поэтому данные не теряются на стыках.
          </p>
        </div>

        <div className="mt-8 flex flex-wrap gap-2" role="tablist" aria-label="Модули платформы">
          {MODULE_TABS.map((tab) => {
            const Icon = tab.icon;
            const active = tab.id === current.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveId(tab.id)}
                className={`inline-flex min-h-[44px] items-center gap-2 rounded-[8px] px-4 py-2 text-sm font-medium transition-colors duration-150 ${
                  active
                    ? "bg-[#4a38f5] text-white"
                    : "border border-[#e5e5e5] bg-white text-[#111111] hover:border-[#cccccc]"
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="mt-6 grid grid-cols-1 gap-6 rounded-[16px] border border-[#e5e5e5] bg-white p-5 sm:p-6 lg:grid-cols-12">
          <div className="flex flex-col justify-between lg:col-span-5">
            <div>
              <h3 className="text-xl font-bold text-[#111111]">{current.title}</h3>
              <p className="mt-3 text-sm leading-relaxed text-[#666666]">{current.description}</p>

              <ul className="mt-5 space-y-2.5">
                {current.bullets.map((b) => (
                  <li key={b} className="flex items-start gap-2.5 text-sm text-[#111111]">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#15803d]" />
                    <span>{b}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="mt-6 rounded-[12px] border border-[#e5e5e5] bg-[#fbfbfb] p-4">
              <div className="text-xs font-semibold uppercase tracking-wide text-[#4a38f5]">
                {current.highlightTitle}
              </div>
              <p className="mt-1.5 text-[13px] leading-relaxed text-[#111111]">
                {current.highlightText}
              </p>
            </div>
          </div>

          <div className="overflow-hidden rounded-[12px] border border-[#e5e5e5] bg-[#fbfbfb] lg:col-span-7">
            <div className="aspect-[16/10] w-full bg-white">
              {current.mediaType === "video" ? (
                <video
                  key={current.mediaSrc}
                  src={current.mediaSrc}
                  poster={current.mediaPoster}
                  controls
                  playsInline
                  muted
                  preload="metadata"
                  className="h-full w-full object-contain"
                />
              ) : (
                <img
                  src={current.mediaSrc}
                  alt={current.mediaAlt}
                  className="h-full w-full object-contain"
                />
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
