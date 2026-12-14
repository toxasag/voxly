import { Check, Minus } from "lucide-react";

type CellValue = boolean | string;

interface ComparisonRow {
  criterion: string;
  voxly: CellValue;
  bitrixStack: CellValue;
  amoStack: CellValue;
  scLegacy: CellValue;
}

const ROWS: readonly ComparisonRow[] = [
  {
    criterion: "Нативный MAX (личный и бот) без внешнего агрегатора",
    voxly: true,
    bitrixStack: "Через доп. сервис",
    amoStack: "Через доп. сервис",
    scLegacy: false,
  },
  {
    criterion: "Единое окно: Telegram, WhatsApp*, Авито, Email, веб-чат",
    voxly: true,
    bitrixStack: "Доплата за каналы",
    amoStack: "Доплата за каналы",
    scLegacy: "Только уведомления",
  },
  {
    criterion: "ИИ-продавец знает прайс, склад и статусы ремонтов",
    voxly: true,
    bitrixStack: "Только по FAQ",
    amoStack: "Через интеграцию",
    scLegacy: false,
  },
  {
    criterion: "Учёт СЦ: наряды, серийники, склад FIFO, QR-статус, ЗП мастерам",
    voxly: true,
    bitrixStack: "Платные модули",
    amoStack: false,
    scLegacy: true,
  },
  {
    criterion: "Сквозная аналитика по чистой марже (Директ, Метрика, Авито)",
    voxly: true,
    bitrixStack: "Без себестоимости",
    amoStack: "Отдельный сервис",
    scLegacy: false,
  },
  {
    criterion: "P&L, счета с ГОСТ-QR, 54-ФЗ, СБП и Контур.Эльба",
    voxly: true,
    bitrixStack: "Через модули/1С",
    amoStack: false,
    scLegacy: "Без P&L и Эльбы",
  },
  {
    criterion: "Итоговая стоимость стека на команду 5–10 человек",
    voxly: "от 3 600 ₽ / мес",
    bitrixStack: "от 22 000 ₽ / мес",
    amoStack: "от 18 000 ₽ / мес",
    scLegacy: "от 2 200 ₽ + внешние",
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
      className={`whitespace-nowrap text-xs font-medium ${
        emphasize ? "font-mono font-bold text-[#4a38f5]" : "text-[#666666]"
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
            Сравнение с привычными связками на рынке РФ
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-[#666666] sm:text-base">
            Сравнили полный рабочий контур для команды 5–10 человек с учётом доплат за каналы, ИИ-бота и аналитику.
          </p>
        </div>

        <div className="mt-8 overflow-x-auto rounded-[16px] border border-[#e5e5e5]">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-[#e5e5e5] bg-[#fbfbfb]">
                <th className="px-4 py-3.5 text-xs font-semibold uppercase tracking-wide text-[#666666]">
                  Возможность или условие
                </th>
                <th className="bg-[#f4f3ff]/60 px-4 py-3.5 text-xs font-bold uppercase tracking-wide text-[#4a38f5]">
                  GETVOXLY
                </th>
                <th className="px-4 py-3.5 text-xs font-semibold uppercase tracking-wide text-[#666666]">
                  Битрикс24 + Wazzup + Roistat
                </th>
                <th className="px-4 py-3.5 text-xs font-semibold uppercase tracking-wide text-[#666666]">
                  amoCRM + ChatApp + Suvvy
                </th>
                <th className="px-4 py-3.5 text-xs font-semibold uppercase tracking-wide text-[#666666]">
                  LiveSklad / HelloClient
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#e5e5e5] bg-white">
              {ROWS.map((row) => (
                <tr key={row.criterion}>
                  <td className="px-4 py-3.5 font-medium text-[#111111]">{row.criterion}</td>
                  <td className="bg-[#f4f3ff]/30 px-4 py-3.5">{renderCell(row.voxly, true)}</td>
                  <td className="px-4 py-3.5">{renderCell(row.bitrixStack)}</td>
                  <td className="px-4 py-3.5">{renderCell(row.amoStack)}</td>
                  <td className="px-4 py-3.5">{renderCell(row.scLegacy)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
