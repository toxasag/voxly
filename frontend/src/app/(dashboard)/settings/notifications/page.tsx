"use client";

import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { UserMasterNotificationToggle } from "@/components/settings/UserMasterNotificationToggle";
import { LeadNotificationChannels } from "@/components/settings/LeadNotificationChannels";
import { WebPushDeviceSettings } from "@/components/settings/WebPushDeviceSettings";
import { Guard } from "@/components/shared/Guard";

export default function NotificationSettingsPage() {
  return (
    <Guard requiredPermission="tenant:admin">
      <div className="space-y-6 max-w-5xl">
        <div className="space-y-2">
          <Link
            href="/settings"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#666666] hover:text-[#111111] transition-colors"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Назад к настройкам</span>
          </Link>
          <h1 className="text-[17px] font-semibold text-[#111111]">Уведомления</h1>
        </div>

        {/* Мастер-выключатель всех уведомлений пользователя */}
        <UserMasterNotificationToggle />

        {/* Уведомления на текущем устройстве (Web Push & PWA) */}
        <WebPushDeviceSettings />

        {/* Каналы уведомлений команды (Email, Telegram Bot, WhatsApp, Битрикс24) */}
        <LeadNotificationChannels />
      </div>
    </Guard>
  );
}
