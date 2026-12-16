import { CheckCircle2 } from "lucide-react";

const PROCESS_STEPS = [
  {
    step: "01",
    period: "Неделя 1",
    title: "Аудит процессов и точная смета",
    description:
      "Разбираем текущие воронки, каналы заявок, прайсы, склад и отчётность. Фиксируем состав доработок, стоимость внедрения и план сопровождения в договоре.",
    result: "Документ с архитектурой, ТЗ и графиком запуска",
  },
  {
    step: "02",
    period: "Неделя 2",
    title: "Выделенный контур и перенос базы",
    description:
      "Поднимаем изолированный портал на сервере в РФ (152-ФЗ), переносим клиентов и сделки из amoCRM, Битрикс24, RemOnline или таблиц, подключаем MAX, Telegram, WhatsApp* и Авито.",
    result: "Рабочий портал с вашей базой и каналами",
  },
  {
    step: "03",
    period: "Недели 3–4",
    title: "ИИ-менеджеры, доработки и запуск",
    description:
      "Обучаем ИИ по прайсу и остаткам склада, верстаем печатные формы, настраиваем сквозную аналитику с Яндекс.Директом и проводим обучение команды.",
    result: "Готовая система в продакшене без простоя",
  },
  {
    step: "04",
    period: "Ежемесячно",
    title: "Сопровождение и развитие по SLA",
    description:
      "Следим за стабильностью серверов и мессенджеров, дообучаем ИИ на успешных сделках и внедряем новые модули из включённого пула часов разработки.",
    result: "До 10–25 ч доработок и личный инженер в чате",
  },
] as const;

export function ProcessSection() {
  return (
    <section id="process" className="border-b border-[#e5e5e5] bg-white px-4 py-16 sm:px-6">
      <div className="mx-auto max-w-6xl">
        <div className="max-w-2xl">
          <h2 className="text-2xl font-bold tracking-tight text-[#111111] sm:text-3xl">
            Как проходит внедрение и сопровождение
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-[#666666] sm:text-base">
            Берём до 3 новых проектов в месяц, чтобы архитектор и инженер глубоко погружались в процессы каждого клиента.
          </p>
        </div>

        <div className="mt-10 grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-4">
          {PROCESS_STEPS.map((item) => (
            <div
              key={item.step}
              className="flex flex-col justify-between rounded-[16px] border border-[#e5e5e5] bg-[#fbfbfb] p-5"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold tracking-wide text-[#4a38f5] tabular-nums">
                    Этап {item.step}
                  </span>
                  <span className="rounded-full border border-[#e5e5e5] bg-white px-2.5 py-0.5 text-[11px] font-medium tabular-nums text-[#666666]">
                    {item.period}
                  </span>
                </div>
                <h3 className="mt-3 text-base font-semibold text-[#111111]">{item.title}</h3>
                <p className="mt-2 text-[13px] leading-relaxed text-[#666666]">
                  {item.description}
                </p>
              </div>

              <div className="mt-5 flex items-start gap-2 border-t border-[#e5e5e5] pt-3.5 text-xs font-medium text-[#111111]">
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#15803d]" />
                <span>{item.result}</span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
