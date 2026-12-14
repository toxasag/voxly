import { Layers, Smartphone, Wrench } from "lucide-react";

const SITUATIONS = [
  {
    icon: Smartphone,
    title: "Переписки в личных телефонах, учёт в Excel",
    problem:
      "Клиенты пишут в личный Telegram или WhatsApp* менеджеров. Когда сотрудник уходит или заболевает, история сделок и контакты теряются, а заказы ведутся в таблицах.",
    solution:
      "Все каналы (MAX, Telegram, WhatsApp*, Авито, виджет сайта) собираются в одном окне, а входящие звонки на SIM определяются на ПК и телефоне за 15 мс.",
  },
  {
    icon: Layers,
    title: "Четыре отдельные подписки за ~30 000 ₽ в месяц",
    problem:
      "Приходится оплачивать отдельно CRM, агрегатор мессенджеров по каналам, ИИ-бота на сайт и сквозную аналитику. При любом обновлении коннектор рвётся, а сервисы кивают друг на друга.",
    solution:
      "Единая модульная платформа с общей базой: подключаете только нужные модули по 500–600 ₽ и получаете цельный учёт без хрупких интеграций.",
  },
  {
    icon: Wrench,
    title: "Старая CRM без MAX, ИИ и учёта маржи (или переезд с RemOnline)",
    problem:
      "Учётные программы для СЦ не видят расходы в Яндекс.Директе и Авито, а обычные CRM не умеют принимать технику, списывать запчасти со склада и считать зарплату мастерам.",
    solution:
      "За 1 день переносим базу из RemOnline, LiveSklad, amoCRM или Битрикс24 и объединяем наряды, склад, P&L, Контур.Эльбу и аналитику по чистой прибыли.",
  },
] as const;

export function SituationsSection() {
  return (
    <section className="border-b border-[#e5e5e5] bg-[#fbfbfb] px-4 py-16 sm:px-6">
      <div className="mx-auto max-w-6xl">
        <div className="max-w-2xl">
          <h2 className="text-2xl font-bold tracking-tight text-[#111111] sm:text-3xl">
            Три ситуации, с которыми переходят в GETVOXLY
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-[#666666] sm:text-base">
            Сценарии, в которых компании теряют заявки, переплачивают за лишние сервисы и не видят реальную прибыль.
          </p>
        </div>

        <div className="mt-10 grid grid-cols-1 gap-5 lg:grid-cols-3">
          {SITUATIONS.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.title}
                className="flex flex-col justify-between rounded-[16px] border border-[#e5e5e5] bg-white p-6"
              >
                <div>
                  <div className="inline-flex h-10 w-10 items-center justify-center rounded-[10px] border border-[#e5e5e5] bg-[#fbfbfb] text-[#4a38f5]">
                    <Icon className="h-5 w-5" />
                  </div>
                  <h3 className="mt-4 text-base font-semibold text-[#111111]">{item.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-[#666666]">{item.problem}</p>
                </div>

                <div className="mt-5 border-t border-[#e5e5e5] pt-4 lg:min-h-[108px]">
                  <div className="text-xs font-semibold uppercase tracking-wide text-[#4a38f5]">
                    Как решается в GETVOXLY
                  </div>
                  <p className="mt-1.5 text-[13px] leading-relaxed text-[#111111]">{item.solution}</p>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
