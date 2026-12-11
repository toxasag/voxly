"use client";

import { useState } from "react";
import { CheckCircle2, KeyRound, Loader2, ShieldCheck, Trash2, Unplug } from "lucide-react";
import { toast } from "sonner";
import {
  useDisconnectYandexAgency,
  useSaveYandexAgencyToken,
  useStartYandexAgencyOAuth,
  type AnalyticsOAuthStatusDTO,
} from "@/lib/api/use-analytics-integrations";

interface YandexAgencyAccountCardProps {
  oauthStatus?: AnalyticsOAuthStatusDTO;
}

export function YandexAgencyAccountCard({ oauthStatus }: YandexAgencyAccountCardProps) {
  const startAgencyOAuth = useStartYandexAgencyOAuth();
  const saveAgencyToken = useSaveYandexAgencyToken();
  const disconnectAgency = useDisconnectYandexAgency();

  const [showManualForm, setShowManualForm] = useState(false);
  const [tokenInput, setTokenInput] = useState("");
  const [loginInput, setLoginInput] = useState(oauthStatus?.yandexAgencyLogin || "");

  const isConnected = Boolean(oauthStatus?.yandexAgencyConnected);
  const yandexConfigured = Boolean(oauthStatus?.yandexConfigured);

  const handleStartOAuth = async () => {
    try {
      const returnUrl = `${window.location.origin}${window.location.pathname}`;
      const res = await startAgencyOAuth.mutateAsync({ returnUrl });
      if (res?.url) {
        window.location.href = res.url;
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Не удалось запустить Яндекс OAuth");
    }
  };

  const handleSaveManualToken = async () => {
    if (!tokenInput.trim()) {
      toast.error("Введите OAuth-токен Яндекс Метрики");
      return;
    }
    try {
      const res = await saveAgencyToken.mutateAsync({
        oauthToken: tokenInput.trim(),
        accountLogin: loginInput.trim() || null,
      });
      toast.success(
        `Агентский аккаунт ${res.accountLogin || "Яндекс Метрики"} сохранён (доступно счётчиков: ${res.countersTotal})`,
      );
      setTokenInput("");
      setShowManualForm(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Ошибка сохранения токена");
    }
  };

  const handleDisconnect = async () => {
    try {
      await disconnectAgency.mutateAsync();
      toast.success("Агентский аккаунт Яндекс Метрики отключён");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Не удалось отключить аккаунт");
    }
  };

  return (
    <div className="rounded-[8px] border border-[#e5e5e5] bg-white p-4 space-y-3">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-[#4a38f5]" />
            <h3 className="text-xs font-semibold text-[#111111]">
              Агентский аккаунт Яндекс.Метрики (единый доступ платформы)
            </h3>
            {isConnected ? (
              <span className="inline-flex items-center gap-1 rounded-[4px] border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700">
                <CheckCircle2 className="h-3 w-3" />
                <span>{oauthStatus?.yandexAgencyLogin || "Подключён"}</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-[4px] border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700">
                <Unplug className="h-3 w-3" />
                <span>Не подключён</span>
              </span>
            )}
          </div>
          <p className="text-[11px] text-[#666666]">
            Клиенты выдают гостевые права «Редактирование» этому аккаунту и подключают счётчик по Counter ID без ввода OAuth-токена.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {yandexConfigured && (
            <button
              type="button"
              disabled={startAgencyOAuth.isPending}
              onClick={() => void handleStartOAuth()}
              className="inline-flex items-center gap-1.5 rounded-[8px] bg-[#4a38f5] px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#3d2ee0] disabled:opacity-50 cursor-pointer"
            >
              {startAgencyOAuth.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>{isConnected ? "Переподключить OAuth" : "Подключить через Яндекс OAuth"}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              if (!showManualForm && oauthStatus?.yandexAgencyLogin && !loginInput) {
                setLoginInput(oauthStatus.yandexAgencyLogin);
              }
              setShowManualForm((prev) => !prev);
            }}
            className="inline-flex items-center gap-1.5 rounded-[8px] border border-[#e5e5e5] bg-white px-3 py-1.5 text-xs font-medium text-[#111111] transition-colors hover:border-[#4a38f5] hover:text-[#4a38f5] cursor-pointer"
          >
            <KeyRound className="h-3.5 w-3.5 text-[#666666]" />
            <span>{showManualForm ? "Скрыть форму токена" : "Ввести токен вручную"}</span>
          </button>
          {isConnected && (
            <button
              type="button"
              disabled={disconnectAgency.isPending}
              onClick={() => void handleDisconnect()}
              title="Отключить агентский аккаунт"
              className="inline-flex items-center gap-1 rounded-[8px] border border-[#e5e5e5] bg-white px-2.5 py-1.5 text-xs font-medium text-[#666666] transition-colors hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {showManualForm && (
        <div className="rounded-[8px] border border-[#e5e5e5] bg-[#fbfbfb] p-3 grid grid-cols-1 gap-3 md:grid-cols-12 md:items-end">
          <div className="md:col-span-5 space-y-1">
            <label className="text-[11px] font-medium text-[#111111]">
              OAuth-токен агентского аккаунта <span className="text-rose-500">*</span>
            </label>
            <input
              type="password"
              value={tokenInput}
              onChange={(e) => setTokenInput(e.target.value)}
              placeholder="y0_AgA..."
              className="h-8 w-full rounded-[8px] border border-[#e5e5e5] bg-white px-3 text-xs font-mono text-[#111111] placeholder:text-[#888888] focus:border-[#4a38f5] focus:outline-hidden"
            />
          </div>
          <div className="md:col-span-4 space-y-1">
            <label className="text-[11px] font-medium text-[#111111]">
              Email / логин Яндекса (подсказка для клиентов)
            </label>
            <input
              type="text"
              value={loginInput}
              onChange={(e) => setLoginInput(e.target.value)}
              placeholder="nosova-e2024@yandex.ru"
              className="h-8 w-full rounded-[8px] border border-[#e5e5e5] bg-white px-3 text-xs text-[#111111] placeholder:text-[#888888] focus:border-[#4a38f5] focus:outline-hidden"
            />
          </div>
          <div className="md:col-span-3 flex justify-end">
            <button
              type="button"
              disabled={saveAgencyToken.isPending}
              onClick={() => void handleSaveManualToken()}
              className="inline-flex h-8 w-full md:w-auto items-center justify-center gap-1.5 rounded-[8px] bg-[#4a38f5] px-3.5 text-xs font-medium text-white transition-colors hover:bg-[#3d2ee0] disabled:opacity-50 cursor-pointer"
            >
              {saveAgencyToken.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>Проверить и сохранить</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
