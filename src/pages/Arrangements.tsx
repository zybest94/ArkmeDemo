import React from "react";
import {
  arrangementStorageEvent,
  buildCalendarDays,
  createArrangementItem,
  createReminder,
  formatArrangementContent,
  formatSchedule,
  formatTimeRange,
  initialArrangementDraft,
  isSoftOverdue,
  persistArrangements,
  readInitialArrangements,
  sortBySchedule,
  type ArrangementDraft,
  type ArrangementExecutionMode,
  type ArrangementItem,
  type ArrangementReminder,
  type ArrangementStatus,
  type ArrangementTimeKind,
} from "@/data/arrangements";
import {
  arrangementAiConfigEvent,
  persistArrangementAiConfig,
  readArrangementAiConfig,
  type ArrangementAiConfig,
} from "@/data/arrangementAi";
import { cn } from "@/lib/utils";

type ArrangementView = "active" | "postponed" | "done" | "all";

const viewLabels: Record<ArrangementView, string> = {
  active: "关注中",
  postponed: "再说吧",
  done: "结束咯",
  all: "全部",
};

function normalizeReminderForComparison(reminder: ArrangementReminder) {
  return {
    enabled: reminder.enabled,
    kind: reminder.kind,
    minutesBefore: reminder.minutesBefore ?? null,
    time: reminder.time,
  };
}

function normalizeDraftForComparison(draft: ArrangementDraft) {
  return {
    content: draft.content.trim(),
    endAt: draft.timeKind === "schedule" ? draft.endAt : "",
    executionMode: draft.executionMode,
    people: draft.people.trim(),
    place: draft.place.trim(),
    reminders: draft.reminders.slice(0, 1).map(normalizeReminderForComparison),
    repeat: draft.repeat ?? "",
    scheduledAt: draft.scheduledAt,
    timeKind: draft.timeKind,
  };
}

function normalizeItemForComparison(item: ArrangementItem) {
  return {
    content: item.content.trim(),
    endAt: item.timeKind === "schedule" ? item.endAt : "",
    executionMode: item.executionMode,
    people: item.people.trim(),
    place: item.place.trim(),
    reminders: item.reminders.slice(0, 1).map(normalizeReminderForComparison),
    repeat: item.repeat ?? "",
    scheduledAt: item.scheduledAt,
    timeKind: item.timeKind,
  };
}

function isArrangementDraftChanged(draft: ArrangementDraft, item: ArrangementItem) {
  return (
    JSON.stringify(normalizeDraftForComparison(draft)) !==
    JSON.stringify(normalizeItemForComparison(item))
  );
}

function normalizeAiConfigForComparison(config: ArrangementAiConfig) {
  return {
    apiKey: config.apiKey.trim(),
    baseUrl: config.baseUrl.trim(),
    enabled: config.enabled,
    groupMode: config.groupMode,
    model: config.model.trim(),
  };
}

function isAiConfigChanged(draft: ArrangementAiConfig, config: ArrangementAiConfig) {
  return (
    JSON.stringify(normalizeAiConfigForComparison(draft)) !==
    JSON.stringify(normalizeAiConfigForComparison(config))
  );
}

export default function Arrangements() {
  const [items, setItems] = React.useState<ArrangementItem[]>(readInitialArrangements);
  const [draft, setDraft] = React.useState<ArrangementDraft>(initialArrangementDraft);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [showEditor, setShowEditor] = React.useState(false);
  const [view, setView] = React.useState<ArrangementView>("active");
  const [selectedCalendarKey, setSelectedCalendarKey] = React.useState<string | null>(null);
  const [aiConfig, setAiConfig] = React.useState(readArrangementAiConfig);
  const [showAiConfig, setShowAiConfig] = React.useState(false);
  const [selectedItem, setSelectedItem] = React.useState<ArrangementItem | null>(null);
  const calendarStripRef = React.useRef<HTMLDivElement | null>(null);
  const calendarDragRef = React.useRef({ dragging: false, scrollLeft: 0, startX: 0 });
  const suppressCalendarClickRef = React.useRef(false);

  React.useEffect(() => {
    persistArrangements(items, false);
  }, [items]);

  React.useEffect(() => {
    if (typeof window === "undefined") return;

    const refreshArrangements = () => setItems(readInitialArrangements());
    window.addEventListener(arrangementStorageEvent, refreshArrangements);
    window.addEventListener("storage", refreshArrangements);
    return () => {
      window.removeEventListener(arrangementStorageEvent, refreshArrangements);
      window.removeEventListener("storage", refreshArrangements);
    };
  }, []);

  React.useEffect(() => {
    if (typeof window === "undefined") return;

    const refreshConfig = () => setAiConfig(readArrangementAiConfig());
    window.addEventListener(arrangementAiConfigEvent, refreshConfig);
    window.addEventListener("storage", refreshConfig);
    return () => {
      window.removeEventListener(arrangementAiConfigEvent, refreshConfig);
      window.removeEventListener("storage", refreshConfig);
    };
  }, []);

  const highlightedCalendarKey = selectedCalendarKey;
  const calendarDays = React.useMemo(
    () => buildCalendarDays(items.filter((item) => item.status === "active" && !isUnhandledOverdue(item))),
    [items]
  );
  const activeItems = items
    .filter((item) => {
      if (item.status !== "active") return false;
      if (isUnhandledOverdue(item)) return false;
      if (!selectedCalendarKey) return true;
      if (!item.scheduledAt) return false;
      return getLocalDateKey(new Date(item.scheduledAt)) === selectedCalendarKey;
    })
    .sort(sortBySchedule);
  const postponedItems = items
    .filter((item) => item.status === "postponed" || isUnhandledOverdue(item))
    .sort(sortBySchedule);
  const doneItems = items.filter((item) => item.status === "done").sort(sortBySchedule);
  const allItems = items.filter((item) => item.status !== "cancelled").sort(sortBySchedule);
  const editingItem = React.useMemo(
    () => (editingId ? items.find((item) => item.id === editingId) ?? null : null),
    [editingId, items]
  );
  const canSaveArrangement =
    Boolean(draft.content.trim()) &&
    (!editingId || !editingItem || isArrangementDraftChanged(draft, editingItem));

  const openCreate = () => {
    setEditingId(null);
    setDraft(initialArrangementDraft);
    setShowEditor(true);
  };

  const openEdit = (item: ArrangementItem) => {
    setEditingId(item.id);
    setDraft({
      content: item.content,
      scheduledAt: item.scheduledAt,
      endAt: item.endAt,
      timeKind: item.timeKind,
      place: item.place,
      people: item.people,
      reminders: item.reminders.slice(0, 1),
      executionMode: item.executionMode,
      repeat: item.repeat,
    });
    setSelectedItem(null);
    setShowEditor(true);
  };

  const saveArrangement = () => {
    const content = draft.content.trim();
    if (!canSaveArrangement || !content) return;
    const finalReminders = draft.reminders.slice(0, 1);

    if (editingId) {
      setItems((current) =>
        current.map((item) =>
          item.id === editingId
            ? {
                ...item,
                content,
                scheduledAt: draft.scheduledAt,
                endAt: draft.timeKind === "schedule" ? draft.endAt : "",
                timeKind: draft.timeKind,
                place: draft.place.trim(),
                people: draft.people.trim(),
                reminders: finalReminders,
                executionMode: draft.executionMode,
                repeat: draft.repeat ?? "",
                updatedAt: Date.now(),
              }
            : item
        )
      );
    } else {
      setItems((current) => [
        createArrangementItem({
          content,
          scheduledAt: draft.scheduledAt,
          endAt: draft.endAt,
          timeKind: draft.timeKind,
          place: draft.place,
          people: draft.people,
          reminders: finalReminders,
          executionMode: draft.executionMode,
          repeat: draft.repeat,
        }),
        ...current,
      ]);
    }

    setShowEditor(false);
    setEditingId(null);
    setDraft(initialArrangementDraft);
  };

  const updateStatus = (id: string, status: ArrangementStatus) => {
    setItems((current) =>
      current.map((item) => (item.id === id ? { ...item, status, updatedAt: Date.now() } : item))
    );
    setSelectedItem((current) =>
      current?.id === id ? { ...current, status, updatedAt: Date.now() } : current
    );
  };

  const deleteArrangement = (id: string) => {
    setItems((current) => current.filter((item) => item.id !== id));
    setSelectedItem((current) => (current?.id === id ? null : current));
  };

  const startCalendarDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!event.isPrimary || !calendarStripRef.current) return;
    calendarDragRef.current = {
      dragging: true,
      scrollLeft: calendarStripRef.current.scrollLeft,
      startX: event.clientX,
    };
    suppressCalendarClickRef.current = false;
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const moveCalendarDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!calendarDragRef.current.dragging || !calendarStripRef.current) return;
    const deltaX = event.clientX - calendarDragRef.current.startX;
    if (Math.abs(deltaX) > 6) suppressCalendarClickRef.current = true;
    calendarStripRef.current.scrollLeft = calendarDragRef.current.scrollLeft - deltaX;
  };

  const endCalendarDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!calendarDragRef.current.dragging) return;
    calendarDragRef.current.dragging = false;
    event.currentTarget.releasePointerCapture(event.pointerId);
    window.setTimeout(() => {
      suppressCalendarClickRef.current = false;
    }, 0);
  };

  return (
    <div className="relative flex h-full flex-col bg-bg">
      <header className="shrink-0 bg-bg px-4 pb-2 pt-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <h1 className="text-[24px] font-semibold leading-8 text-text">安排</h1>
            <select
              value={view}
              onChange={(event) => {
                setView(event.target.value as ArrangementView);
                setSelectedCalendarKey(null);
              }}
              style={{ width: `${viewLabels[view].length + 2.5}em` }}
              className="h-[24px] rounded-full border border-transparent bg-[var(--fill-4)] px-1.5 text-[11px] font-medium text-text-tertiary outline-none"
              aria-label="切换安排范围"
            >
              {(["active", "postponed", "done", "all"] as ArrangementView[]).map((value) => (
                <option key={value} value={value}>
                  {viewLabels[value]}
                </option>
              ))}
            </select>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <div className="flex items-center">
              <button
                type="button"
                onClick={() => setShowAiConfig(true)}
                className={cn(
                  "flex h-7 w-7 items-center justify-center rounded-full transition active:scale-[0.94]",
                  aiConfig.enabled ? "bg-primary-soft text-primary" : "bg-surface text-text-tertiary"
                )}
                aria-label="AI 设置"
              >
                <SparkIcon className="h-[14px] w-[14px]" />
              </button>
            </div>
            <button
              type="button"
              onClick={openCreate}
              className="flex h-8 w-8 items-center justify-center rounded-full bg-primary-soft text-primary transition active:scale-[0.94]"
              aria-label="新建安排"
            >
              <PlusIcon className="h-4 w-4" />
            </button>
          </div>
        </div>

      </header>

      <main className="min-h-0 flex-1 overflow-y-auto px-3 pb-4">
        {view === "active" && (
          <>
            <section className="rounded-[10px] bg-surface px-3 py-3">
              <div className="flex items-center justify-between">
                <p className="text-[13px] font-medium text-text">时间总览</p>
                <p className="text-[11px] text-text-tertiary">未来 14 天</p>
              </div>
              <div
                ref={calendarStripRef}
                onPointerCancel={endCalendarDrag}
                onPointerDown={startCalendarDrag}
                onPointerLeave={endCalendarDrag}
                onPointerMove={moveCalendarDrag}
                onPointerUp={endCalendarDrag}
                className="mt-3 flex cursor-grab gap-2 overflow-x-auto pb-1 touch-pan-y select-none active:cursor-grabbing [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
              >
                {calendarDays.map((day) => (
                  <CalendarDay
                    key={day.key}
                    date={day.date}
                    count={day.items.length}
                    active={day.key === highlightedCalendarKey}
                    onClick={() => {
                      if (suppressCalendarClickRef.current) return;
                      if (day.items.length === 0) return;
                      setSelectedCalendarKey((current) => (current === day.key ? null : day.key));
                    }}
                  />
                ))}
              </div>
            </section>

            <ArrangementListSection
              title="关注中"
              items={activeItems}
              emptyText={selectedCalendarKey ? "这一天没有关注中的安排" : "没有关注中的安排"}
              onDone={(id) => updateStatus(id, "done")}
              onOpen={setSelectedItem}
              onPostpone={(id) => updateStatus(id, "postponed")}
              onReactivate={(id) => updateStatus(id, "active")}
            />
          </>
        )}

        {view === "postponed" && (
          <ArrangementListSection
            title="再说吧"
            items={postponedItems}
            emptyText="还没有放到再说吧的安排"
            onDone={(id) => updateStatus(id, "done")}
            onOpen={setSelectedItem}
            onPostpone={(id) => updateStatus(id, "postponed")}
            onReactivate={(id) => updateStatus(id, "active")}
          />
        )}

        {view === "done" && (
          <ArrangementListSection
            title="结束咯"
            items={doneItems}
            emptyText="还没有结束的安排"
            onDone={(id) => updateStatus(id, "done")}
            onOpen={setSelectedItem}
            onPostpone={(id) => updateStatus(id, "postponed")}
            onReactivate={(id) => updateStatus(id, "active")}
          />
        )}

        {view === "all" && (
          <ArrangementListSection
            title="全部"
            items={allItems}
            emptyText="还没有安排"
            onDone={(id) => updateStatus(id, "done")}
            onOpen={setSelectedItem}
            onPostpone={(id) => updateStatus(id, "postponed")}
            onReactivate={(id) => updateStatus(id, "active")}
          />
        )}
      </main>

      {showEditor && (
        <ArrangementEditor
          canSave={canSaveArrangement}
          draft={draft}
          editing={Boolean(editingId)}
          onCancel={() => {
            setShowEditor(false);
            setEditingId(null);
            setDraft(initialArrangementDraft);
          }}
          onChange={setDraft}
          onSave={saveArrangement}
        />
      )}

      {selectedItem && (
        <ArrangementDetailSheet
          item={selectedItem}
          onClose={() => setSelectedItem(null)}
          onDelete={() => deleteArrangement(selectedItem.id)}
          onDone={() => updateStatus(selectedItem.id, "done")}
          onEdit={() => openEdit(selectedItem)}
          onPostpone={() => updateStatus(selectedItem.id, "postponed")}
          onReactivate={() => updateStatus(selectedItem.id, "active")}
        />
      )}

      {showAiConfig && (
        <ArrangementAiConfigSheet
          config={aiConfig}
          onCancel={() => setShowAiConfig(false)}
          onSave={(nextConfig) => {
            persistArrangementAiConfig(nextConfig);
            setAiConfig(nextConfig);
            setShowAiConfig(false);
          }}
        />
      )}
    </div>
  );
}

function CalendarDay({
  active,
  count,
  date,
  onClick,
}: {
  active: boolean;
  count: number;
  date: Date;
  onClick: () => void;
}) {
  const today = new Date();
  const isToday = date.toDateString() === today.toDateString();
  const hasItems = count > 0;
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex h-[74px] min-w-[54px] flex-col items-center justify-center rounded-[8px] border transition active:scale-[0.96]",
        active ? "border-primary bg-primary-soft" : "border-border bg-bg",
        !hasItems && !isToday && "opacity-70"
      )}
      aria-pressed={active}
    >
      <p className="text-[11px] leading-4 text-text-tertiary">
        {date.toLocaleDateString("zh-CN", { weekday: "short" })}
      </p>
      <p className="mt-0.5 text-[18px] font-semibold leading-6 text-text">{date.getDate()}</p>
      <div className="mt-1 flex h-4 items-center gap-0.5">
        {count > 0 && (
          <span className="h-1.5 w-1.5 rounded-full bg-[color-mix(in_srgb,var(--primary)_52%,var(--surface))]" />
        )}
      </div>
    </button>
  );
}

function ArrangementListSection({
  emptyText,
  items,
  onDone,
  onOpen,
  onPostpone,
  onReactivate,
  title,
}: {
  emptyText: string;
  items: ArrangementItem[];
  onDone: (id: string) => void;
  onOpen: (item: ArrangementItem) => void;
  onPostpone: (id: string) => void;
  onReactivate: (id: string) => void;
  title: string;
}) {
  return (
    <section className="mt-4">
      <div className="mb-2 flex items-center justify-between px-0.5">
        <h2 className="text-[15px] font-semibold leading-5 text-text">{title}</h2>
        <span className="text-[11px] leading-4 text-text-tertiary">{items.length}</span>
      </div>

      <div className="space-y-2.5">
        {items.length > 0 ? (
          items.map((item) => (
            <ArrangementCard
              key={item.id}
              item={item}
              onDone={() => onDone(item.id)}
              onOpen={() => onOpen(item)}
              onPostpone={() => onPostpone(item.id)}
              onReactivate={() => onReactivate(item.id)}
            />
          ))
        ) : (
          <div className="rounded-[10px] bg-surface px-4 py-8 text-center">
            <p className="text-[14px] font-medium text-text">{emptyText}</p>
          </div>
        )}
      </div>
    </section>
  );
}

function ArrangementCard({
  item,
  onDone,
  onOpen,
  onPostpone,
  onReactivate,
}: {
  item: ArrangementItem;
  onDone: () => void;
  onOpen: () => void;
  onPostpone: () => void;
  onReactivate: () => void;
}) {
  const done = item.status === "done";
  const postponed = item.status === "postponed";
  const overdue = isSoftOverdue(item);
  const unhandledOverdue = isUnhandledOverdue(item);
  const activeOverdue = item.status === "active" && overdue;
  const postponedLike = postponed || unhandledOverdue;
  const [completing, setCompleting] = React.useState(false);
  const pressTimer = React.useRef<number>();
  const completeTimer = React.useRef<number>();
  const pointerStartX = React.useRef(0);

  React.useEffect(
    () => () => {
      window.clearTimeout(completeTimer.current);
      window.clearTimeout(pressTimer.current);
    },
    []
  );

  const toggleDone = () => {
    if (done) {
      onReactivate();
      return;
    }

    setCompleting(true);
    window.clearTimeout(completeTimer.current);
    completeTimer.current = window.setTimeout(onDone, 220);
  };

  const startPress = (event: React.PointerEvent<HTMLElement>) => {
    pointerStartX.current = event.clientX;
    window.clearTimeout(pressTimer.current);
    pressTimer.current = window.setTimeout(() => {
      if (item.status === "active") onPostpone();
    }, 560);
  };

  const endPress = (event: React.PointerEvent<HTMLElement>) => {
    window.clearTimeout(pressTimer.current);
    if (pointerStartX.current - event.clientX > 80 && item.status === "active") {
      onPostpone();
    }
  };

  return (
    <article
      onPointerDown={startPress}
      onPointerUp={endPress}
      onPointerCancel={() => window.clearTimeout(pressTimer.current)}
      className={cn(
        "rounded-[10px] border bg-surface px-3 py-3 shadow-[0_1px_2px_rgba(0,0,0,0.03)]",
        activeOverdue
          ? "border-transparent bg-surface shadow-[0_10px_24px_rgba(0,0,0,0.035)]"
          : done || postponedLike
            ? "border-transparent opacity-75"
            : "border-[var(--record-card-border)]"
      )}
    >
      <div className="flex items-start gap-2.5">
        <button
          type="button"
          onClick={toggleDone}
          className={cn(
            "flex h-[20px] w-[20px] shrink-0 items-center justify-center rounded-full border transition active:scale-[0.94]",
            completing
              ? "border-primary bg-primary-soft text-primary"
              : done
              ? "border-text-disabled bg-text-disabled text-bg"
              : activeOverdue
                ? "border-[color-mix(in_srgb,var(--primary)_30%,var(--surface))] text-[color-mix(in_srgb,var(--primary)_30%,var(--surface))]"
                : "border-[color-mix(in_srgb,var(--primary)_52%,var(--surface))] text-[color-mix(in_srgb,var(--primary)_62%,var(--text-tertiary))]"
          )}
          aria-label={done ? "重新关注" : "标记完成"}
        >
          {done && <CheckIcon className="h-3 w-3" />}
        </button>

        <button type="button" onClick={onOpen} className="min-w-0 flex-1 text-left">
          <h2
            className={cn(
              "text-[16px] leading-5 text-text",
              activeOverdue
                ? "font-normal text-[color-mix(in_srgb,var(--text)_70%,var(--text-tertiary))]"
                : "font-semibold",
              done && "line-through decoration-text-disabled"
            )}
          >
            {formatArrangementContent(item.content, item.scheduledAt)}
          </h2>
          <div className="mt-2 space-y-1">
            <MetaLine
              label={item.timeKind === "schedule" ? "日程" : "时间"}
              value={formatTimeRange(item)}
              muted={activeOverdue}
            />
            {overdue && (
              <MetaLine label="状态" value="时间已过" muted={activeOverdue} />
            )}
            {item.people && <MetaLine label="人物" value={item.people} muted={activeOverdue} />}
          </div>
        </button>
      </div>

    </article>
  );
}

function SourceBadge({ item }: { item: ArrangementItem }) {
  const label =
    item.source === "manual"
      ? "手动"
      : item.source === "self-ai"
        ? "AI 自用"
        : item.source === "group-ai"
          ? "AI 群聊"
          : "AI 私聊";
  return (
    <span
      className={cn(
        "rounded-full px-2 py-0.5 text-[10px] leading-4",
        item.source === "manual"
          ? "bg-[var(--fill-3)] text-text-tertiary"
          : "bg-primary-soft font-medium text-primary"
      )}
    >
      {label}
    </span>
  );
}

function ReminderBadge() {
  return (
    <span className="rounded-full bg-primary px-2 py-0.5 text-[10px] font-medium leading-4 text-on-primary">
      提醒
    </span>
  );
}

function UnhandledOverdueBadge() {
  return (
    <span className="rounded-full bg-[#fff2cc] px-2 py-0.5 text-[10px] font-medium leading-4 text-[#9a5b00]">
      逾期未处理
    </span>
  );
}

function hasEnabledReminder(item: ArrangementItem) {
  return item.reminders.some((reminder) => reminder.enabled);
}

function isUnhandledOverdue(item: ArrangementItem, now = new Date()) {
  if (!isSoftOverdue(item, now)) return false;
  const scheduledAt = new Date(item.scheduledAt);
  const threeDays = 3 * 24 * 60 * 60 * 1000;
  return now.getTime() - scheduledAt.getTime() > threeDays;
}

function getLocalDateKey(date: Date) {
  if (!Number.isFinite(date.getTime())) return "";
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function MetaLine({ label, muted, value }: { label: string; muted?: boolean; value: string }) {
  return (
    <p className="flex min-w-0 text-[12px] leading-5">
      <span className={cn("mr-2 shrink-0 text-text-tertiary", muted && "text-[color-mix(in_srgb,var(--text-tertiary)_70%,var(--surface))]")}>{label}</span>
      <span className={cn("truncate text-text-muted", muted && "text-[color-mix(in_srgb,var(--text-muted)_72%,var(--surface))]")}>{value}</span>
    </p>
  );
}

function ArrangementEditor({
  canSave,
  draft,
  editing,
  onCancel,
  onChange,
  onSave,
}: {
  canSave: boolean;
  draft: ArrangementDraft;
  editing: boolean;
  onCancel: () => void;
  onChange: (draft: ArrangementDraft) => void;
  onSave: () => void;
}) {
  const update = <Key extends keyof ArrangementDraft>(
    key: Key,
    value: ArrangementDraft[Key]
  ) => onChange({ ...draft, [key]: value });

  const selectedReminder = draft.reminders[0] ?? null;

  const addReminder = (kind: ArrangementReminder["kind"]) => {
    const currentReminder = draft.reminders[0];
    const time = currentReminder?.time || draft.scheduledAt || "";
    update("reminders", [
      {
        ...createReminder(kind, time, kind === "before" ? currentReminder?.minutesBefore ?? 30 : undefined),
        id: currentReminder?.id ?? createReminder(kind, time).id,
        enabled: true,
      },
    ]);
  };

  const updateReminder = (id: string, patch: Partial<ArrangementReminder>) => {
    update(
      "reminders",
      draft.reminders.map((reminder) =>
        reminder.id === id ? { ...reminder, ...patch } : reminder
      )
    );
  };

  const removeReminder = (id: string) => {
    update(
      "reminders",
      draft.reminders.filter((reminder) => reminder.id !== id)
    );
  };

  const handleSave = () => {
    if (editing && !window.confirm("确认保存这次修改吗？")) return;
    onSave();
  };

  return (
    <div className="absolute inset-0 z-50 flex flex-col justify-end">
      <button
        type="button"
        className="absolute inset-0 bg-overlay-light"
        onClick={onCancel}
        aria-label="关闭编辑"
      />
      <div className="relative max-h-[88%] overflow-y-auto rounded-t-[22px] bg-surface px-4 pb-24 pt-4 shadow-[0_-18px_40px_rgba(0,0,0,0.16)]">
        <div className="flex items-center justify-between">
          <h2 className="text-[18px] font-semibold leading-6 text-text">
            {editing ? "编辑安排" : "新建安排"}
          </h2>
          <button
            type="button"
            onClick={onCancel}
            className="h-8 rounded-full px-2 text-[13px] text-text-tertiary"
          >
            取消
          </button>
        </div>

        <div className="mt-4 space-y-3">
          <ArrangementField label="事项内容">
            <textarea
              value={draft.content}
              onChange={(event) => update("content", event.target.value)}
              placeholder="例如：19号下午赶高铁"
              className="min-h-[86px] w-full resize-none rounded-[9px] bg-bg px-3 py-2 text-[15px] leading-6 text-text placeholder:text-text-disabled"
            />
          </ArrangementField>

          <SegmentedControl
            label="时间逻辑"
            value={draft.timeKind}
            options={[
              { label: "截止时间", value: "task" },
              { label: "时间段", value: "schedule" },
            ]}
            onChange={(value) => update("timeKind", value as ArrangementTimeKind)}
          />

          <ArrangementField label={draft.timeKind === "schedule" ? "开始时间" : "时间"}>
            <input
              type="datetime-local"
              value={draft.scheduledAt}
              onChange={(event) => update("scheduledAt", event.target.value)}
              className="h-11 w-full rounded-[9px] bg-bg px-3 text-[14px] text-text"
            />
          </ArrangementField>

          {draft.timeKind === "schedule" && (
            <ArrangementField label="结束时间">
              <input
                type="datetime-local"
                value={draft.endAt}
                onChange={(event) => update("endAt", event.target.value)}
                className="h-11 w-full rounded-[9px] bg-bg px-3 text-[14px] text-text"
              />
            </ArrangementField>
          )}

          <ArrangementField label="地点">
            <input
              value={draft.place}
              onChange={(event) => update("place", event.target.value)}
              placeholder="可选"
              className="h-11 w-full rounded-[9px] bg-bg px-3 text-[14px] text-text placeholder:text-text-disabled"
            />
          </ArrangementField>

          <ArrangementField label="关联人员">
            <input
              value={draft.people}
              onChange={(event) => update("people", event.target.value)}
              placeholder="可选"
              className="h-11 w-full rounded-[9px] bg-bg px-3 text-[14px] text-text placeholder:text-text-disabled"
            />
          </ArrangementField>

          <section>
            <div className="mb-2 flex items-center justify-between">
              <p className="text-[12px] font-medium leading-4 text-text-tertiary">提醒</p>
              <div className="flex gap-1.5">
                <SmallActionButton
                  active={selectedReminder?.kind === "once"}
                  label="独立"
                  onClick={() => addReminder("once")}
                />
                <SmallActionButton
                  active={selectedReminder?.kind === "before"}
                  label="提前"
                  onClick={() => addReminder("before")}
                />
                <SmallActionButton
                  active={selectedReminder?.kind === "daily"}
                  label="循环"
                  onClick={() => addReminder("daily")}
                />
              </div>
            </div>
            <div className="space-y-2">
              {selectedReminder ? (
                <ReminderEditorRow
                  reminder={selectedReminder}
                  onChange={(patch) => updateReminder(selectedReminder.id, patch)}
                  onRemove={() => removeReminder(selectedReminder.id)}
                />
              ) : (
                <p className="rounded-[9px] bg-bg px-3 py-2 text-[12px] leading-5 text-text-tertiary">
                  未设置提醒，选择上方一种提醒方式即可添加。
                </p>
              )}
            </div>
          </section>

          <SegmentedControl
            label="执行主体"
            value={draft.executionMode}
            options={[
              { label: "人工", value: "manual" },
              { label: "AI 辅助", value: "ai-assisted" },
              { label: "AI 全权", value: "ai-full" },
            ]}
            onChange={(value) => update("executionMode", value as ArrangementExecutionMode)}
          />
        </div>

        <button
          type="button"
          onClick={handleSave}
          disabled={!canSave}
          className={cn(
            "mt-4 h-11 w-full rounded-[10px] text-[15px] font-semibold transition active:scale-[0.98]",
            canSave ? "bg-primary-soft text-primary" : "bg-[var(--fill-3)] text-text-tertiary"
          )}
        >
          {editing ? "保存修改" : "创建安排"}
        </button>
      </div>
    </div>
  );
}

function SegmentedControl({
  label,
  onChange,
  options,
  value,
}: {
  label: string;
  onChange: (value: string) => void;
  options: { label: string; value: string }[];
  value: string;
}) {
  return (
    <section>
      <p className="mb-1.5 text-[12px] font-medium leading-4 text-text-tertiary">{label}</p>
      <div className="grid grid-cols-2 gap-2">
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            onClick={() => onChange(option.value)}
            className={cn(
              "h-9 rounded-[8px] text-[13px] font-medium",
              value === option.value ? "bg-primary-soft text-primary" : "bg-bg text-text-tertiary"
            )}
          >
            {option.label}
          </button>
        ))}
      </div>
    </section>
  );
}

function ReminderEditorRow({
  onChange,
  onRemove,
  reminder,
}: {
  onChange: (patch: Partial<ArrangementReminder>) => void;
  onRemove: () => void;
  reminder: ArrangementReminder;
}) {
  return (
    <div className="rounded-[9px] bg-bg px-3 py-2">
      <div className="flex items-center gap-2">
        <span className="flex h-9 shrink-0 items-center rounded-[8px] bg-surface px-3 text-[13px] font-medium text-text">
          {formatReminderKind(reminder.kind)}
        </span>
        <input
          type="datetime-local"
          value={reminder.time}
          onChange={(event) => onChange({ time: event.target.value })}
          className="h-9 min-w-0 flex-1 rounded-[8px] bg-surface px-2 text-[13px] text-text"
        />
        <button
          type="button"
          onClick={onRemove}
          className="h-9 w-9 shrink-0 rounded-[8px] bg-surface text-[13px] text-text-tertiary"
          aria-label="删除提醒"
        >
          ×
        </button>
      </div>
      {reminder.kind === "before" && (
        <div className="mt-2 flex items-center gap-2">
          <span className="text-[12px] text-text-tertiary">提前</span>
          <input
            type="number"
            min={1}
            value={reminder.minutesBefore ?? 30}
            onChange={(event) => onChange({ minutesBefore: Number(event.target.value) })}
            className="h-8 w-20 rounded-[8px] bg-surface px-2 text-[13px] text-text"
          />
          <span className="text-[12px] text-text-tertiary">分钟</span>
        </div>
      )}
    </div>
  );
}

function SmallActionButton({
  active,
  label,
  onClick,
}: {
  active?: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "h-7 rounded-full px-2.5 text-[12px] font-medium transition active:scale-[0.96]",
        active ? "bg-primary-soft text-primary" : "bg-bg text-text"
      )}
    >
      {label}
    </button>
  );
}

function ArrangementDetailSheet({
  item,
  onClose,
  onDelete,
  onDone,
  onEdit,
  onPostpone,
  onReactivate,
}: {
  item: ArrangementItem;
  onClose: () => void;
  onDelete: () => void;
  onDone: () => void;
  onEdit: () => void;
  onPostpone: () => void;
  onReactivate: () => void;
}) {
  const overdue = isSoftOverdue(item);
  const unhandledOverdue = isUnhandledOverdue(item);
  const hasReminder = hasEnabledReminder(item);
  const postponed = item.status === "postponed";
  return (
    <div className="absolute inset-0 z-50 flex flex-col justify-end">
      <button
        type="button"
        className="absolute inset-0 bg-overlay-light"
        onClick={onClose}
        aria-label="关闭详情"
      />
      <div className="relative max-h-[86%] overflow-y-auto rounded-t-[22px] bg-surface px-4 pb-24 pt-4 shadow-[0_-18px_40px_rgba(0,0,0,0.16)]">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[12px] font-medium leading-4 text-primary">安排详情</p>
            <h2 className="mt-1 text-[20px] font-semibold leading-7 text-text">
              {formatArrangementContent(item.content, item.scheduledAt)}
            </h2>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {unhandledOverdue && <UnhandledOverdueBadge />}
              {hasReminder && <ReminderBadge />}
              <SourceBadge item={item} />
              <span className="rounded-full bg-[var(--fill-3)] px-2 py-0.5 text-[10px] leading-4 text-text-tertiary">
                {formatTimeKind(item.timeKind)}
              </span>
              <span className="rounded-full bg-[var(--fill-3)] px-2 py-0.5 text-[10px] leading-4 text-text-tertiary">
                {formatExecutionMode(item.executionMode)}
              </span>
              {postponed && (
                <span className="rounded-full bg-[var(--fill-3)] px-2 py-0.5 text-[10px] leading-4 text-text-tertiary">
                  已收纳
                </span>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="h-8 shrink-0 rounded-full px-2 text-[13px] text-text-tertiary"
          >
            关闭
          </button>
        </div>

        <div className="mt-4 space-y-2">
          <DetailLine label="时间逻辑" value={formatTimeKind(item.timeKind)} />
          <DetailLine label="时间" value={formatTimeRange(item)} />
          {overdue && <DetailLine label="状态" value="时间已过" />}
          <DetailLine label="执行主体" value={formatExecutionMode(item.executionMode)} />
          {item.place && <DetailLine label="地点" value={item.place} />}
          {item.people && <DetailLine label="人物" value={item.people} />}
          <DetailLine label="提醒" value={formatReminderSummary(item.reminders, true)} />
        </div>

        {item.sourceContexts.length > 0 && (
          <section className="mt-4">
            <p className="mb-2 text-[13px] font-medium text-text">相关对话上下文</p>
            <div className="space-y-2">
              {item.sourceContexts.map((context, index) => (
                <p
                  key={`${context}-${index}`}
                  className="rounded-[9px] bg-bg px-3 py-2 text-[12px] leading-5 text-text-muted"
                >
                  {context}
                </p>
              ))}
            </div>
          </section>
        )}

        <div className="mt-4 space-y-2">
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={onEdit}
              className="h-10 rounded-[9px] bg-[var(--fill-3)] text-[13px] font-medium text-text"
            >
              修改
            </button>
            {unhandledOverdue ? (
              <button
                type="button"
                onClick={onEdit}
                className="h-10 rounded-[9px] bg-primary-soft text-[13px] font-medium text-primary"
              >
                修改时间
              </button>
            ) : item.status === "active" ? (
              <button
                type="button"
                onClick={onPostpone}
                className="h-10 rounded-[9px] bg-[var(--fill-3)] text-[13px] font-medium text-text-tertiary"
              >
                以后再说
              </button>
            ) : (
              <button
                type="button"
                onClick={onReactivate}
                className="h-10 rounded-[9px] bg-[var(--fill-3)] text-[13px] font-medium text-text-tertiary"
              >
                重新关注
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                if (window.confirm("确认删除这条安排吗？")) onDelete();
              }}
              className="h-10 rounded-[9px] bg-[var(--fill-3)] text-[13px] font-medium text-text-tertiary"
            >
              删除
            </button>
          </div>
          <button
            type="button"
            onClick={onDone}
            className="h-10 w-full rounded-[9px] bg-primary-soft text-[13px] font-medium text-primary transition active:scale-[0.98]"
          >
            标记完成
          </button>
        </div>
      </div>
    </div>
  );
}

function DetailLine({ label, value }: { label: string; value: string }) {
  return (
    <p className="flex gap-3 text-[13px] leading-5">
      <span className="w-16 shrink-0 text-text-tertiary">{label}</span>
      <span className="min-w-0 flex-1 text-text">{value}</span>
    </p>
  );
}

function ArrangementAiConfigSheet({
  config,
  onCancel,
  onSave,
}: {
  config: ArrangementAiConfig;
  onCancel: () => void;
  onSave: (config: ArrangementAiConfig) => void;
}) {
  const [draft, setDraft] = React.useState(config);
  const canSaveConfig = isAiConfigChanged(draft, config);
  const update = <Key extends keyof ArrangementAiConfig>(
    key: Key,
    value: ArrangementAiConfig[Key]
  ) => setDraft((current) => ({ ...current, [key]: value }));

  return (
    <div className="absolute inset-0 z-50 flex flex-col justify-end">
      <button
        type="button"
        className="absolute inset-0 bg-overlay-light"
        onClick={onCancel}
        aria-label="关闭 AI 设置"
      />
      <div className="relative max-h-[86%] overflow-y-auto rounded-t-[22px] bg-surface px-4 pb-24 pt-4 shadow-[0_-18px_40px_rgba(0,0,0,0.16)]">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-[18px] font-semibold leading-6 text-text">AI 设置</h2>
            <p className="mt-1 text-[12px] leading-5 text-text-tertiary">
              聊天识别仅在本地与用户授权范围内生效，可关闭后纯手动使用。
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="h-8 shrink-0 rounded-full px-2 text-[13px] text-text-tertiary"
          >
            取消
          </button>
        </div>

        <label className="mt-4 flex min-h-[46px] items-center justify-between rounded-[10px] bg-bg px-3">
          <span className="text-[14px] font-medium text-text">启用 AI 识别</span>
          <input
            type="checkbox"
            checked={draft.enabled}
            onChange={(event) => update("enabled", event.target.checked)}
            className="h-5 w-5 accent-[var(--primary)]"
          />
        </label>

        <div className="mt-3 space-y-3">
          <ArrangementField label="API Key">
            <input
              type="password"
              value={draft.apiKey}
              onChange={(event) => update("apiKey", event.target.value)}
              placeholder="sk-..."
              className="h-11 w-full rounded-[9px] bg-bg px-3 text-[14px] text-text placeholder:text-text-disabled"
            />
          </ArrangementField>
          <ArrangementField label="API Base URL">
            <input
              value={draft.baseUrl}
              onChange={(event) => update("baseUrl", event.target.value)}
              placeholder="https://api.openai.com/v1"
              className="h-11 w-full rounded-[9px] bg-bg px-3 text-[14px] text-text placeholder:text-text-disabled"
            />
          </ArrangementField>
          <ArrangementField label="模型">
            <input
              value={draft.model}
              onChange={(event) => update("model", event.target.value)}
              placeholder="gpt-4.1-mini"
              className="h-11 w-full rounded-[9px] bg-bg px-3 text-[14px] text-text placeholder:text-text-disabled"
            />
          </ArrangementField>
        </div>

        <section className="mt-4 rounded-[10px] bg-bg px-3 py-3">
          <p className="text-[13px] font-medium leading-5 text-text">群聊识别范围</p>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => update("groupMode", "related")}
              className={cn(
                "h-9 rounded-[8px] text-[13px] font-medium",
                draft.enabled && draft.groupMode === "related"
                  ? "bg-primary-soft text-primary"
                  : "bg-surface text-text-tertiary"
              )}
            >
              仅本人相关
            </button>
            <button
              type="button"
              onClick={() => update("groupMode", "all")}
              className={cn(
                "h-9 rounded-[8px] text-[13px] font-medium",
                draft.enabled && draft.groupMode === "all"
                  ? "bg-primary-soft text-primary"
                  : "bg-surface text-text-tertiary"
              )}
            >
              群内全部
            </button>
          </div>
        </section>

        <button
          type="button"
          disabled={!canSaveConfig}
          onClick={() =>
            onSave({
              enabled: draft.enabled,
              apiKey: draft.apiKey.trim(),
              baseUrl: draft.baseUrl.trim(),
              model: draft.model.trim(),
              groupMode: draft.groupMode,
            })
          }
          className={cn(
            "mt-4 h-11 w-full rounded-[10px] text-[15px] font-semibold transition active:scale-[0.98]",
            canSaveConfig ? "bg-primary-soft text-primary" : "bg-[var(--fill-3)] text-text-tertiary"
          )}
        >
          保存设置
        </button>
      </div>
    </div>
  );
}

function ArrangementField({
  children,
  label,
}: {
  children: React.ReactNode;
  label: string;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[12px] font-medium leading-4 text-text-tertiary">
        {label}
      </span>
      {children}
    </label>
  );
}

function formatTimeKind(value: ArrangementTimeKind) {
  return value === "schedule" ? "日程" : "任务";
}

function formatExecutionMode(value: ArrangementExecutionMode) {
  if (value === "ai-assisted") return "AI 辅助";
  if (value === "ai-full") return "AI 全权";
  return "人工执行";
}

function formatReminder(reminder: ArrangementReminder) {
  const kind =
    reminder.kind === "before"
      ? `提前 ${reminder.minutesBefore ?? 30} 分钟`
      : reminder.kind === "daily"
        ? "循环提醒"
        : "独立提醒";
  return `${kind} ${formatSchedule(reminder.time)}`;
}

function formatReminderKind(kind: ArrangementReminder["kind"]) {
  if (kind === "before") return "提前";
  if (kind === "daily") return "循环";
  return "独立";
}

function formatReminderSummary(reminders: ArrangementReminder[], detailed = false) {
  const enabledReminders = reminders.filter((reminder) => reminder.enabled);
  if (enabledReminders.length === 0) return "未设置，编辑可添加";
  if (detailed) return enabledReminders.map(formatReminder).join("；");
  return `${enabledReminders.length} 个，点详情查看`;
}

function PlusIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M12 5v14M5 12h14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

function CheckIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M5 12.5l4.2 4L19 7"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="2"
      />
    </svg>
  );
}

function SparkIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M12 3l1.6 5.1L19 10l-5.4 1.9L12 17l-1.6-5.1L5 10l5.4-1.9L12 3Zm6 11 .8 2.4L21 17l-2.2.6L18 20l-.8-2.4L15 17l2.2-.6L18 14Z"
        stroke="currentColor"
        strokeLinejoin="round"
        strokeWidth="1.8"
      />
    </svg>
  );
}
