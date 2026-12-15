import { Code2, Layers, ShieldCheck } from "lucide-react";

const SITUATIONS = [
  {
    icon: Layers,
    title: "Коробочные CRM тесные, а интеграторы берут деньги за каждый костыль",
    problem:
      "Приходится платить за CRM, агрегатор мессенджеров по каналам, конструктор ботов и сквозную аналитику. При любом обновлении коннектор рвётся, а подрядчики кивают друг на друга.",
    solution:
      "Разворачиваем единый контур GETVOXLY с одной базой данных: CRM, MAX/Telegram/WhatsApp*/Авито, ИИ-менеджеры и сквозная аналитика работают как одна система с одним ответственным.",
  },
  {
    icon: Code2,
    title: "Заказная разработка с нуля стоит 2–4 млн ₽ и тянется год",
    problem:
      "Студии просят месяцы на проектирование базовых карточек, чатов и прав доступа. Бизнесу приходится ждать и платить миллионы ещё до первого живого диалога с клиентом.",
    solution:
      "Мы стартуем не с чистого листа: ядро GETVOXLY уже работает в продакшене. За 2–4 недели переносим вашу базу, дописываем нужную логику и запускаем команду в работу.",
  },
  {
    icon: ShieldCheck,
    title: "Некому следить за каналами, дообучать ИИ и развивать систему",
    problem:
      "Штатный разработчик обходится от 250–350 тыс. ₽/мес с налогами и отпусками, а без постоянного инженера ИИ-бот деградирует на изменившихся прайсах и новые отчёты не появляются.",
    solution:
      "Берём на себя сервер, стабильность мессенджеров, еженедельное дообучение ИИ на реальных сделках и до 10–25 часов доработок каждый месяц по цене в 3 раза ниже найма в штат.",
  },
] as const;

export function SituationsSection() {
  return (
    <section className="border-b border-[#e5e5e5] bg-[#fbfbfb] px-4 py-16 sm:px-6">
      <div className="mx-auto max-w-6xl">
        <div className="max-w-2xl">
          <h2 className="text-2xl font-bold tracking-tight text-[#111111] sm:text-3xl">
            Три ситуации, когда компании заказывают внедрение GETVOXLY
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-[#666666] sm:text-base">
            Когда дешёвые коробки уже не справляются, а нанимать свою команду разработки и платить студиям по 2–4 млн ₽ невыгодно.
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

                <div className="mt-5 border-t border-[#e5e5e5] pt-4 lg:min-h-[116px]">
                  <div className="text-xs font-semibold uppercase tracking-wide text-[#4a38f5]">
                    Как закрываем под ключ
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
