"use client";

import React, { useState } from "react";
import { Instagram, KeyRound, Loader2, Share2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  useConnectInstagramManual,
  useConnectVkManual,
  useStartStoryOAuth,
} from "@/lib/api/use-stories";

interface SocialOAuthConnectCardProps {
  instagramOAuthConfigured: boolean;
  vkOAuthConfigured: boolean;
}

export function SocialOAuthConnectCard({
  instagramOAuthConfigured,
  vkOAuthConfigured,
}: SocialOAuthConnectCardProps) {
  const startOAuth = useStartStoryOAuth();
  const connectIg = useConnectInstagramManual();
  const connectVk = useConnectVkManual();

  const [manualOpen, setManualOpen] = useState<"instagram" | "vk" | null>(null);
  const [igLabel, setIgLabel] = useState("");
  const [igUserId, setIgUserId] = useState("");
  const [igToken, setIgToken] = useState("");
  const [vkLabel, setVkLabel] = useState("");
  const [vkGroupId, setVkGroupId] = useState("");
  const [vkToken, setVkToken] = useState("");

  const handleOAuth = async (provider: "instagram" | "vk") => {
    try {
      const res = await startOAuth.mutateAsync({
        provider,
        returnUrl: typeof window !== "undefined" ? window.location.origin + "/marketing/stories" : "/marketing/stories",
      });
      if (res.url) {
        window.location.href = res.url;
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "OAuth не настроен для этой площадки");
      setManualOpen(provider);
    }
  };

  const handleManualIg = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await connectIg.mutateAsync({
        label: igLabel.trim() || undefined,
        igUserId: igUserId.trim(),
        accessToken: igToken.trim(),
      });
      toast.success("Instagram-аккаунт подключён");
      setManualOpen(null);
      setIgLabel("");
      setIgUserId("");
      setIgToken("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Ошибка подключения Instagram");
    }
  };

  const handleManualVk = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await connectVk.mutateAsync({
        label: vkLabel.trim() || undefined,
        accessToken: vkToken.trim(),
        groupId: vkGroupId.trim() || undefined,
      });
      toast.success("VK-аккаунт подключён");
      setManualOpen(null);
      setVkLabel("");
      setVkGroupId("");
      setVkToken("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Ошибка подключения VK");
    }
  };

  return (
    <div className="rounded-[8px] border border-[#e5e5e5] bg-[#fbfbfb] p-3 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs text-[#666666]">
          Подключите <strong className="text-[#111111]">Instagram</strong> или{" "}
          <strong className="text-[#111111]">ВКонтакте</strong> через OAuth или токен:
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              instagramOAuthConfigured ? void handleOAuth("instagram") : setManualOpen("instagram")
            }
            disabled={startOAuth.isPending}
            className="h-7 gap-1.5 rounded-[6px] border-[#e5e5e5] bg-white px-2.5 text-xs text-[#111111] hover:bg-[#fafafa]"
          >
            <Instagram className="h-3.5 w-3.5 text-pink-600" />
            {instagramOAuthConfigured ? "Подключить Instagram (OAuth)" : "Instagram (токен)"}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              vkOAuthConfigured ? void handleOAuth("vk") : setManualOpen("vk")
            }
            disabled={startOAuth.isPending}
            className="h-7 gap-1.5 rounded-[6px] border-[#e5e5e5] bg-white px-2.5 text-xs text-[#111111] hover:bg-[#fafafa]"
          >
            <Share2 className="h-3.5 w-3.5 text-sky-600" />
            {vkOAuthConfigured ? "Подключить VK (OAuth)" : "VK (токен)"}
          </Button>
        </div>
      </div>

      {manualOpen === "instagram" && (
        <form onSubmit={handleManualIg} className="grid grid-cols-1 gap-2 rounded-[6px] border border-[#e5e5e5] bg-white p-3 md:grid-cols-4">
          <input
            type="text"
            value={igLabel}
            onChange={(e) => setIgLabel(e.target.value)}
            placeholder="Название (@shop)"
            className="h-8 rounded-[6px] border border-[#e5e5e5] px-2.5 text-xs text-[#111111] focus:border-[#4a38f5] focus:outline-none"
          />
          <input
            type="text"
            value={igUserId}
            onChange={(e) => setIgUserId(e.target.value.replace(/\D/g, ""))}
            placeholder="IG User ID (цифры) *"
            required
            className="h-8 rounded-[6px] border border-[#e5e5e5] px-2.5 font-mono text-xs text-[#111111] focus:border-[#4a38f5] focus:outline-none"
          />
          <input
            type="password"
            value={igToken}
            onChange={(e) => setIgToken(e.target.value)}
            placeholder="Long-lived Access Token *"
            required
            className="h-8 rounded-[6px] border border-[#e5e5e5] px-2.5 text-xs text-[#111111] focus:border-[#4a38f5] focus:outline-none"
          />
          <div className="flex items-center gap-1.5">
            <Button
              type="submit"
              size="sm"
              disabled={connectIg.isPending}
              className="h-8 flex-1 rounded-[6px] bg-[#4a38f5] text-xs text-white hover:bg-[#3d2ee0]"
            >
              {connectIg.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <KeyRound className="mr-1 h-3 w-3" />}
              Сохранить
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => setManualOpen(null)} className="h-8 rounded-[6px] border-[#e5e5e5] text-xs">
              Отмена
            </Button>
          </div>
        </form>
      )}

      {manualOpen === "vk" && (
        <form onSubmit={handleManualVk} className="grid grid-cols-1 gap-2 rounded-[6px] border border-[#e5e5e5] bg-white p-3 md:grid-cols-4">
          <input
            type="text"
            value={vkLabel}
            onChange={(e) => setVkLabel(e.target.value)}
            placeholder="Название сообщества"
            className="h-8 rounded-[6px] border border-[#e5e5e5] px-2.5 text-xs text-[#111111] focus:border-[#4a38f5] focus:outline-none"
          />
          <input
            type="text"
            value={vkGroupId}
            onChange={(e) => setVkGroupId(e.target.value.replace(/\D/g, ""))}
            placeholder="Group ID (необязательно)"
            className="h-8 rounded-[6px] border border-[#e5e5e5] px-2.5 font-mono text-xs text-[#111111] focus:border-[#4a38f5] focus:outline-none"
          />
          <input
            type="password"
            value={vkToken}
            onChange={(e) => setVkToken(e.target.value)}
            placeholder="VK Access Token (stories) *"
            required
            className="h-8 rounded-[6px] border border-[#e5e5e5] px-2.5 text-xs text-[#111111] focus:border-[#4a38f5] focus:outline-none"
          />
          <div className="flex items-center gap-1.5">
            <Button
              type="submit"
              size="sm"
              disabled={connectVk.isPending}
              className="h-8 flex-1 rounded-[6px] bg-[#4a38f5] text-xs text-white hover:bg-[#3d2ee0]"
            >
              {connectVk.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <KeyRound className="mr-1 h-3 w-3" />}
              Сохранить
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => setManualOpen(null)} className="h-8 rounded-[6px] border-[#e5e5e5] text-xs">
              Отмена
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
