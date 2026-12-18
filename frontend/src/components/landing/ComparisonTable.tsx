import { Check, Minus } from "lucide-react";

type CellValue = boolean | string;

interface ComparisonRow {
  criterion: string;
  voxlyTurnkey: CellValue;
  studioCustom: CellValue;
  inhouseTeam: CellValue;
  boxIntegrator: CellValue;
}

const ROWS: readonly ComparisonRow[] = [
  {
    criterion: "Срок запуска в продакшн",
    voxlyTurnkey: "2–4 недели",
    studioCustom: "6–12 месяцев",
    inhouseTeam: "3–6 месяцев",
    boxIntegrator: "1–2 месяца",
  },
  {
    criterion: "Адаптация и ежемесячные доработки под ваши процессы",
    voxlyTurnkey: true,
    studioCustom: "По доп. смете",
    inhouseTeam: true,
    boxIntegrator: "Ограничено коробкой",
  },
  {
    criterion: "Нативный MAX, Telegram, WhatsApp*, Авито и АОН на SIM",
    voxlyTurnkey: true,
    studioCustom: "Писать с нуля",
    inhouseTeam: "Внешние шлюзы",
    boxIntegrator: "Отдельный агрегатор",
  },
  {
    criterion: "ИИ-менеджеры с постоянным дообучением на сделках",
    voxlyTurnkey: true,
    studioCustom: "Отдельная разработка",
    inhouseTeam: "Нужен ML-инженер",
    boxIntegrator: "Простой конструктор",
  },
  {
    criterion: "Учёт СЦ, склад FIFO, P&L и сквозная аналитика в одном ядре",
    voxlyTurnkey: true,
    studioCustom: "Долго и дорого",
    inhouseTeam: "Разные сервисы",
    boxIntegrator: "4 отдельные подписки",
  },
  {
    criterion: "Без доплат за каждого нового сотрудника и филиал",
    voxlyTurnkey: true,
    studioCustom: true,
    inhouseTeam: "Нет (SaaS-тарифы)",
    boxIntegrator: false,
  },
  {
    criterion: "Один ответственный подрядчик и SLA по договору",
    voxlyTurnkey: true,
    studioCustom: "Разрыв после сдачи",
    inhouseTeam: "Риск ухода человека",
    boxIntegrator: "4 разных саппорта",
  },
  {
    criterion: "Бюджет запуска и ежемесячного сопровождения",
    voxlyTurnkey: "от 150 тыс. ₽ · 75–100 тыс. ₽/мес",
    studioCustom: "1,5–3 млн ₽ · от 120 тыс. ₽/мес",
    inhouseTeam: "от 300–400 тыс. ₽/мес",
    boxIntegrator: "200–400 тыс. ₽ · 50–80 тыс. ₽/мес",
  },
];

function renderCell(val: CellValue, emphasize = false) {
  if (val === true) {
    return (
      <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[#f0fdf4] text-[#15803d]">
        <Check className="h-4 w-4" />
      </span>
    );
  }
  if (val === false) {
    return (
      <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[#fbfbfb] text-[#888888]">
        <Minus className="h-3.5 w-3.5" />
      </span>
    );
  }
  return (
    <span
      className={`whitespace-nowrap text-xs font-medium tabular-nums ${
        emphasize ? "font-bold text-[#4a38f5]" : "text-[#666666]"
      }`}
    >
      {val}
    </span>
  );
}

export function ComparisonTable() {
  return (
    <section id="comparison" className="border-b border-[#e5e5e5] bg-white px-4 py-16 sm:px-6">
      <div className="mx-auto max-w-6xl">
        <div className="max-w-2xl">
          <h2 className="text-2xl font-bold tracking-tight text-[#111111] sm:text-3xl">
            Сравнение с разработкой с нуля, наймом в штат и коробками
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-[#666666] sm:text-base">
            Почему компании на 10–50+ человек выбирают внедрение на готовом ядре GETVOXLY с ежемесячным сопровождением.
          </p>
        </div>

        <div className="mt-8 overflow-x-auto rounded-[16px] border border-[#e5e5e5]">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-[#e5e5e5] bg-[#fbfbfb]">
                <th className="px-4 py-3.5 text-xs font-semibold uppercase tracking-wide text-[#666666]">
                  Параметр проекта
                </th>
                <th className="bg-[#f4f3ff]/60 px-4 py-3.5 text-xs font-bold uppercase tracking-wide text-[#4a38f5]">
                  GETVOXLY под ключ
                </th>
                <th className="px-4 py-3.5 text-xs font-semibold uppercase tracking-wide text-[#666666]">
                  Студия с нуля
                </th>
                <th className="px-4 py-3.5 text-xs font-semibold uppercase tracking-wide text-[#666666]">
                  Штатный разработчик + SaaS
                </th>
                <th className="px-4 py-3.5 text-xs font-semibold uppercase tracking-wide text-[#666666]">
                  Битрикс24 / amoCRM + интегратор
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#e5e5e5] bg-white">
              {ROWS.map((row) => (
                <tr key={row.criterion}>
                  <td className="px-4 py-3.5 font-medium text-[#111111]">{row.criterion}</td>
                  <td className="bg-[#f4f3ff]/30 px-4 py-3.5">{renderCell(row.voxlyTurnkey, true)}</td>
                  <td className="px-4 py-3.5">{renderCell(row.studioCustom)}</td>
                  <td className="px-4 py-3.5">{renderCell(row.inhouseTeam)}</td>
                  <td className="px-4 py-3.5">{renderCell(row.boxIntegrator)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
