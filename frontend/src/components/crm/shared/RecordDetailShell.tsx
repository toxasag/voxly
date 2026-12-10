"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Loader2, Pencil, Trash2, X } from "lucide-react";
import { EntityChip } from "@/components/crm/shared/EntityChip";
import { cn, formatDateTime, timeAgo } from "@/lib/utils";
import { useOverlay } from "@/lib/utils/use-scroll-lock";
import { useHorizontalResize } from "@/lib/utils/use-horizontal-resize";
import {
  MAX_SIDE_PANEL_WIDTH,
  MIN_SIDE_PANEL_WIDTH,
  useSidePanelWidth,
} from "@/lib/utils/use-side-panel-width";

// ---------------------------------------------------------------------------
// Оболочка карточки записи по образцу record page в Twenty.
//
// Их структура (`PageLayoutTabsRenderer`): слева закреплённая вкладка Home с
// summary-карточкой и полями, справа — остальные вкладки. В боковой панели
// (`isInSidePanel`) закреплённой колонки нет и все вкладки уходят в общий
// список — здесь именно этот режим, поэтому вкладки идут одной полосой.
//
// Состав вкладок взят из их шаблонов `standard-page-layout-tabs.template.ts`
// (Home 10, Timeline 20, Tasks 30, Notes 40, Files 50). Вкладка не рисуется,
// если для неё нет содержимого: у Twenty это делает `getTabsWithVisibleWidgets`
// — вкладка без виджетов скрывается, а не показывает пустой экран.
// ---------------------------------------------------------------------------

export interface RecordDetailTab {
  id: string;
  label: string;
  content: ReactNode;
}

interface RecordDetailShellProps {
  /** Имя записи — заголовок и источник цвета аватара. */
  name: string;
  onNameCommit?: (name: string) => void;
  subtitle?: string;
  badge?: ReactNode;
  imageUrl?: string;
  /** Домен для авто-фавиконки компании в духе Twenty */
  domain?: string;
  createdAt: string;
  tabs: readonly RecordDetailTab[];
  onClose: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
  isDeleting?: boolean;
  /** Кнопки действий рядом с «Все поля» — у Twenty это командное меню записи. */
  headerActions?: ReactNode;
  ariaLabel: string;
}

export function RecordDetailShell({
  name,
  onNameCommit,
  subtitle,
  badge,
  imageUrl,
  domain,
  createdAt,
  tabs,
  onClose,
  onEdit,
  onDelete,
  isDeleting = false,
  headerActions,
  ariaLabel,
}: RecordDetailShellProps) {
  const [activeTab, setActiveTab] = useState(tabs[0]?.id ?? "");
  const active = tabs.find((tab) => tab.id === activeTab) ?? tabs[0];
  const [isEditingName, setIsEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState(name);

  useOverlay(true, { onEscape: onClose });
  useEffect(() => {
    setNameDraft(name);
  }, [name]);
  const stored = useSidePanelWidth();
  const { width, startResize } = useHorizontalResize({
    value: stored.width,
    min: MIN_SIDE_PANEL_WIDTH,
    max: MAX_SIDE_PANEL_WIDTH,
    onCommit: stored.setWidth,
    invert: true,
  });

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-end bg-black/30 backdrop-blur-[1px]"
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
    >
      {/*
        Ширина 500px — их theme.sidePanelWidth, но только с `md:`: на 360px экране
        ограничение ничего не даёт, а рамка слева выглядит как обрезанное окно. На
        телефоне карточка занимает весь экран.
      */}
      <div
        className="relative flex h-full w-full flex-col bg-white shadow-2xl md:w-[var(--side-panel-width)] md:border-l md:border-[#e5e5e5] md:max-w-[94vw]"
        style={{ ["--side-panel-width" as string]: `${width}px` }}
      >
        <div
          aria-label="Изменить ширину панели"
          title="Перетащите для изменения ширины панели"
          onPointerDown={startResize}
          className="group/resize absolute inset-y-0 -left-1.5 z-20 hidden w-3 cursor-col-resize items-center justify-center transition-colors md:flex select-none"
        >
          <div className="h-10 w-1 rounded-full bg-[#d1d5db] group-hover/resize:bg-[#4a38f5] group-active/resize:bg-[#4a38f5] transition-colors" />
        </div>
        {/* Summary card: аватар, имя, «добавлено N назад» — их ShowPageSummaryCard. */}
        <div className="flex items-start justify-between gap-3 border-b border-[#e5e5e5] px-4 py-3 bg-white">
          <div className="flex min-w-0 items-center gap-3">
            <EntityChip name={name} domain={domain} imageUrl={imageUrl} size="md" />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                {isEditingName ? (
                  <input
                    type="text"
                    value={nameDraft}
                    autoFocus
                    onChange={(e) => setNameDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        if (nameDraft.trim().length > 0 && onNameCommit) {
                          onNameCommit(nameDraft.trim());
                        }
                        setIsEditingName(false);
                      }
                      if (e.key === "Escape") {
                        setNameDraft(name);
                        setIsEditingName(false);
                      }
                    }}
                    onBlur={() => {
                      if (nameDraft.trim().length > 0 && onNameCommit && nameDraft.trim() !== name) {
                        onNameCommit(nameDraft.trim());
                      }
                      setIsEditingName(false);
                    }}
                    className="h-7 w-full max-w-[240px] rounded-[6px] border border-[#4a38f5] bg-white px-2 text-sm font-semibold text-[#111111] shadow-2xs outline-none focus:ring-1 focus:ring-[#4a38f5]/20"
                  />
                ) : (
                  <div
                    onClick={() => {
                      if (onNameCommit) setIsEditingName(true);
                    }}
                    className={cn(
                      "group/title flex items-center gap-1.5",
                      onNameCommit && "cursor-pointer rounded-[4px] px-1 -mx-1 hover:bg-[#f5f5f5]",
                    )}
                    title={onNameCommit ? "Нажмите для редактирования названия" : undefined}
                  >
                    <h2 className="truncate text-base font-semibold text-[#111111]">{name}</h2>
                    {onNameCommit && (
                      <Pencil className="h-3.5 w-3.5 text-[#888888] opacity-60 md:opacity-0 md:group-hover/title:opacity-100 transition-opacity" />
                    )}
                  </div>
                )}
                {badge}
              </div>
              <p className="truncate text-xs text-[#888888]">
                {subtitle !== undefined && subtitle !== "" ? `${subtitle} · ` : ""}
                <span title={`Создано: ${formatDateTime(createdAt)}`}>
                  Добавлено {formatDateTime(createdAt)}
                </span>
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {headerActions}
            {onEdit !== undefined && (
              <button
                type="button"
                onClick={onEdit}
                className="rounded-lg border border-[#e5e5e5] bg-white px-2.5 py-1 text-xs font-medium text-[#111111] transition-colors hover:bg-[#fafafa]"
              >
                Все поля
              </button>
            )}
            {onDelete !== undefined && (
              <button
                type="button"
                onClick={onDelete}
                disabled={isDeleting}
                aria-label="Удалить запись"
                className="rounded-lg border border-rose-200 p-1.5 text-rose-600 transition-colors hover:bg-rose-50 disabled:opacity-50"
              >
                {isDeleting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
              </button>
            )}
            {/*
              Область нажатия 44×44px на мобильном — минимум для касания; с `md:`
              возвращается компактный размер, там курсор точнее пальца. Это
              единственный способ закрыть карточку на телефоне: клик по фону
              недоступен, потому что фона не видно.
            */}
            <button
              type="button"
              onClick={onClose}
              aria-label="Закрыть панель"
              className="flex h-11 w-11 items-center justify-center rounded-[8px] text-[#666666] transition-colors hover:bg-black/[0.04] hover:text-[#111111] md:h-8 md:w-8"
            >
              <X className="h-5 w-5 md:h-4 md:w-4" />
            </button>
          </div>
        </div>

        {/* Полоса вкладок: высота 40px — их TabListHeight. */}
        {tabs.length > 1 && (
          <div className="flex h-10 shrink-0 items-center gap-1 overflow-x-auto border-b border-[#e5e5e5] px-2">
            {tabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={cn(
                  "shrink-0 border-b-2 px-2 py-2 text-xs font-medium transition-colors",
                  tab.id === active?.id
                    ? "border-[#4a38f5] text-[#4a38f5]"
                    : "border-transparent text-[#666666] hover:text-[#111111]",
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto">{active?.content}</div>
      </div>
    </div>
  );
}
