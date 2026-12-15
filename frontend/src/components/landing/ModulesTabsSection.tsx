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
    title: "ИИ-отдел продаж и поддержки, дообучаемый на ваших сделках",
    description:
      "Обучаем агентов по страницам сайта, прайсам PDF/XLSX, экспорту переписок и регламентам. Каждый месяц дообучаем ответы на успешных диалогах вашей команды.",
    bullets: [
      "Отвечает за 5 секунд в веб-чате, MAX, Telegram, WhatsApp* и Авито",
      "Распознаёт голосовые сообщения, кружочки, фотографии поломок и документы",
      "Проверяет наличие запчасти на складе, записывает на слот и называет статус заказа",
      "Переводит сложные торги и жалобы на живого руководителя с кратким пересказом",
    ],
    highlightTitle: "Индивидуальные сценарии и режим подсказок",
    highlightText:
      "Можем запустить ИИ в режиме автоответа на первичку или в режиме черновиков, когда агент готовит расчёт по прайсу, а менеджер подтверждает отправку в 1 клик.",
    mediaType: "image",
    mediaSrc: "/landing/screen-ai-bots.webp",
    mediaAlt: "Настройка ИИ-агента и выбор контекста CRM в GETVOXLY",
  },
  {
    id: "messengers",
    label: "MAX, TG, WA*, Авито",
    icon: MessageSquare,
    title: "Единое окно диалогов на вашем сервере с SLA поддержки каналов",
    description:
      "Переписки из всех мессенджеров привязаны к сделкам и контактам. Мы сами следим за обновлениями шлюзов, токенами и каскадной доставкой.",
    bullets: [
      "Нативный клиент MAX (личный номер и бот) с расшифровкой голосовых сообщений",
      "Личный Telegram и Telegram-бот: возможность писать клиенту первым по номеру телефона",
      "Встроенный Android Caller ID (~2 МБ): определяет звонящего на обычной SIM и открывает карточку на ПК",
      "При необходимости настраиваем двусторонний обмен с Битрикс24, amoCRM и 1С",
    ],
    highlightTitle: "Каскадная доставка и сохранность клиентской базы",
    highlightText:
      "Диалоги не теряются при увольнении менеджера, а сервисные статусы идут через MAX или Telegram в первую очередь, снижая риск блокировки WhatsApp*.",
    mediaType: "image",
    mediaSrc: "/landing/screen-inbox-ai.webp",
    mediaAlt: "Единый центр сообщений Входящие GETVOXLY с каналами MAX, Telegram, WhatsApp и онлайн-чатом",
  },
  {
    id: "sc",
    label: "Сервисный центр и склад",
    icon: Wrench,
    title: "Полный цикл мастерской и сети точек с доработкой под ваши регламенты",
    description:
      "В ядре уже готовы наряды, серийный учёт и партии FIFO. При внедрении мы адаптируем бланки, статусы, роли и формулы мотивации под вашу сеть.",
    bullets: [
      "Одиночная и пакетная приёмка, серийники/IMEI, фото дефектов и история ремонтов",
      "Партионный склад FIFO с учётом стоимости доставки (landed cost) и заявками поставщикам",
      "Печать ваших актов A4/A5/80 мм и QR-код на квитанции для проверки статуса ремонта",
      "Расчёт зарплаты мастерам по вашим правилам (% от работ или маржи) и перехват негативных отзывов",
    ],
    highlightTitle: "Переезд с RemOnline и LiveSklad без остановки работы",
    highlightText:
      "Переносим клиентов, историю устройств, открытые наряды и складские остатки, настраиваем права точек и обучаем приёмщиков.",
    mediaType: "video",
    mediaSrc: "/landing/sc-workflow.mp4",
    mediaPoster: "/landing/sc-workflow-poster.webp",
    mediaAlt: "Видео процесса работы в заказе-наряде сервисного центра GETVOXLY",
  },
  {
    id: "analytics",
    label: "Сквозная аналитика",
    icon: BarChart3,
    title: "Окупаемость рекламы по чистой прибыли, а не по сырым заявкам",
    description:
      "Настраиваем атрибуцию в единой базе со сделками, складом и финансами. Руководитель видит, какие кампании приносят маржу с учётом себестоимости и ЗП.",
    bullets: [
      "Невидимая атрибуция переходов в MAX, Telegram и WhatsApp* без видимых кодов в тексте клиента",
      "Интеграция с Яндекс.Метрикой и Яндекс.Директом с передачей маржинальных офлайн-конверсий",
      "Автоимпорт расходов из Директа, Авито Pro, VK и учёт рекламного бюджета в Google Ads",
      "Доработка нестандартных дашбордов по филиалам и источникам из ежемесячного пула часов",
    ],
    highlightTitle: "Всё связано с заказами на уровне базы данных",
    highlightText:
      "Не нужно месяцами чинить выгрузки между внешним коллтрекингом, отчётами и CRM — вся цепочка работает под одним SLA.",
    mediaType: "image",
    mediaSrc: "/landing/screen-analytics.webp",
    mediaAlt: "Сквозная аналитика выручки, чистой прибыли и среднего чека в GETVOXLY",
  },
  {
    id: "finance",
    label: "Финансы и Эльба",
    icon: Receipt,
    title: "Управленческий P&L, ДДС, счета с ГОСТ-QR и интеграция с Эльбой / 1С",
    description:
      "Каждая финансовая операция связана со сделкой и нарядом. Настраиваем отчёты для собственника и удобную связку с вашей бухгалтерией.",
    bullets: [
      "КП и счета PDF с ГОСТ-QR кодом, сводные счета по ремонтам и отправка прямо в мессенджер",
      "Управленческий отчёт P&L и ДДС с исключением внутренних переводов между счетами",
      "Автозаполнение реквизитов контрагентов по ИНН через DaData и ЕГРЮЛ ФНС",
      "Выгрузка в Контур.Эльбу, поддержка касс 54-ФЗ (АТОЛ/Эвотор), СБП и обмен с 1С",
    ],
    highlightTitle: "Прозрачная экономика каждого заказа",
    highlightText:
      "До закрытия сделки видно выручку, закупку деталей, процент мастера и итоговую чистую маржу по заказу и филиалу.",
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
            Готовое ядро, которое мы адаптируем под ваш бизнес
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-[#666666] sm:text-base">
            Базовые модули уже работают в продакшене — мы настраиваем их под ваши регламенты и дописываем нужные функции.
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
