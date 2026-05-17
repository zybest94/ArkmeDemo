export type ArrangementStatus = "active" | "done" | "cancelled" | "postponed";
export type ArrangementSource = "manual" | "self-ai" | "private-ai" | "group-ai";
export type ArrangementOwner = "me" | "counterpart";
export type ArrangementRepeat = "" | "daily";
export type ArrangementTimeKind = "task" | "schedule";
export type ArrangementExecutionMode = "manual" | "ai-assisted" | "ai-full";
export type ArrangementReminderKind = "once" | "before" | "daily";

export type ArrangementReminder = {
  id: string;
  kind: ArrangementReminderKind;
  time: string;
  minutesBefore?: number;
  enabled: boolean;
};

export type ArrangementItem = {
  id: string;
  content: string;
  scheduledAt: string;
  endAt: string;
  timeKind: ArrangementTimeKind;
  place: string;
  people: string;
  reminders: ArrangementReminder[];
  executionMode: ArrangementExecutionMode;
  repeat: ArrangementRepeat;
  status: ArrangementStatus;
  source: ArrangementSource;
  owner: ArrangementOwner;
  ownerLabel: string;
  sourceText: string;
  sourceContexts: string[];
  createdAt: number;
  updatedAt: number;
};

export type ArrangementDraft = {
  content: string;
  scheduledAt: string;
  endAt: string;
  timeKind: ArrangementTimeKind;
  place: string;
  people: string;
  reminders: ArrangementReminder[];
  executionMode: ArrangementExecutionMode;
  repeat?: ArrangementRepeat;
};

export type ArrangementDraftInput = Pick<
  ArrangementDraft,
  "content" | "scheduledAt" | "place" | "people"
> &
  Partial<Pick<ArrangementDraft, "endAt" | "timeKind" | "reminders" | "executionMode" | "repeat">>;

export const arrangementStorageKey = "arkme-demo.arrangements.v2";
export const legacyArrangementStorageKey = "arkme-demo.arrangements.v1";
export const arrangementStorageEvent = "arkme-demo:arrangements-updated";

export const initialArrangementDraft: ArrangementDraft = {
  content: "",
  scheduledAt: "",
  endAt: "",
  timeKind: "task",
  place: "",
  people: "",
  reminders: [],
  executionMode: "manual",
  repeat: "",
};

export const seedArrangements: ArrangementItem[] = [
  createSeedArrangement({
    id: "arrange-hospital",
    content: "后天上午去医院复查鼻子恢复情况",
    scheduledAt: makeDateTimeValue(2, 9, 30),
    place: "市一医院耳鼻喉科",
    people: "爸爸、姐姐",
    reminders: [createReminder("before", makeDateTimeValue(2, 8, 30), 60)],
    executionMode: "manual",
    sourceText: "手动创建：后天上午去医院复查鼻子恢复情况",
    createdAt: Date.now() - 1000 * 60 * 60 * 5,
  }),
  createSeedArrangement({
    id: "arrange-breakfast",
    content: "明天到公司帮朋友带早餐",
    scheduledAt: makeDateTimeValue(1, 8, 40),
    place: "公司",
    people: "朋友",
    executionMode: "manual",
    sourceText: "朋友：明天来公司帮我带个早餐。我：好的。",
    createdAt: Date.now() - 1000 * 60 * 35,
  }),
  createSeedArrangement({
    id: "arrange-review",
    content: "整理 AI 安排模块评审要点",
    scheduledAt: makeDateTimeValue(0, 18, 0),
    place: "线上",
    people: "产品小组",
    status: "done",
    executionMode: "ai-assisted",
    createdAt: Date.now() - 1000 * 60 * 60 * 26,
  }),
];

export function readInitialArrangements() {
  if (typeof window === "undefined") return seedArrangements;

  const storedItems = readArrangementList(arrangementStorageKey);
  if (storedItems.length > 0) return storedItems;

  const legacyItems = readArrangementList(legacyArrangementStorageKey);
  if (legacyItems.length > 0) {
    persistArrangements(legacyItems);
    return legacyItems;
  }

  return seedArrangements;
}

export function persistArrangements(items: ArrangementItem[], notify = true) {
  if (typeof window === "undefined") return;

  try {
    window.localStorage.setItem(arrangementStorageKey, JSON.stringify(items));
    if (notify) {
      window.dispatchEvent(new Event(arrangementStorageEvent));
    }
  } catch {
    // Local storage can fail in private browsing; the visible list still works.
  }
}

export function appendArrangements(nextItems: ArrangementItem[]) {
  if (typeof window === "undefined" || nextItems.length === 0) return [];

  const currentItems = readInitialArrangements();
  const mergedItems = mergeArrangements(currentItems, nextItems);
  persistArrangements(mergedItems);
  return mergedItems;
}

export function createArrangementItem(
  draft: ArrangementDraftInput,
  options?: Partial<
    Pick<
      ArrangementItem,
      | "id"
      | "source"
      | "owner"
      | "ownerLabel"
      | "sourceText"
      | "status"
      | "repeat"
      | "timeKind"
      | "executionMode"
    >
  >
): ArrangementItem {
  const timestamp = Date.now();
  const timeKind = normalizeTimeKind(options?.timeKind ?? draft.timeKind, draft);
  const sourceText = options?.sourceText ?? "";
  return {
    id: options?.id ?? `arrange-${timestamp}-${Math.random().toString(36).slice(2, 7)}`,
    content: draft.content.trim(),
    scheduledAt: draft.scheduledAt,
    endAt: timeKind === "schedule" ? draft.endAt ?? "" : "",
    timeKind,
    place: draft.place.trim(),
    people: draft.people.trim(),
    reminders: normalizeReminders(draft.reminders),
    executionMode: normalizeExecutionMode(options?.executionMode ?? draft.executionMode),
    repeat: normalizeArrangementRepeat(draft.repeat ?? options?.repeat),
    status: options?.status ?? "active",
    source: options?.source ?? "manual",
    owner: options?.owner ?? "me",
    ownerLabel: options?.ownerLabel ?? "我",
    sourceText,
    sourceContexts: sourceText ? [sourceText] : [],
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

export function createReminder(
  kind: ArrangementReminderKind,
  time: string,
  minutesBefore?: number
): ArrangementReminder {
  return {
    id: `reminder-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    kind,
    time,
    minutesBefore,
    enabled: true,
  };
}

export function sortBySchedule(left: ArrangementItem, right: ArrangementItem) {
  const leftWeight = statusSortWeight(left.status);
  const rightWeight = statusSortWeight(right.status);
  if (leftWeight !== rightWeight) return leftWeight - rightWeight;

  const leftTime = parseSchedule(left.scheduledAt);
  const rightTime = parseSchedule(right.scheduledAt);
  if (leftTime !== rightTime) return leftTime - rightTime;
  return right.updatedAt - left.updatedAt;
}

export function formatSchedule(value: string) {
  if (!value) return "待补时间";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "待补时间";

  const now = new Date();
  const dateKey = toDateKey(date);
  const todayKey = toDateKey(now);
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  const tomorrowKey = toDateKey(tomorrow);

  const time = date.toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

  if (dateKey === todayKey) return `今天 ${time}`;
  if (dateKey === tomorrowKey) return `明天 ${time}`;
  return date.toLocaleString("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

export function formatTimeRange(item: ArrangementItem) {
  if (!item.scheduledAt) return "待补时间";
  if (item.timeKind === "schedule" && item.endAt) {
    return `${formatSchedule(item.scheduledAt)} - ${formatSchedule(item.endAt)}`;
  }
  return formatSchedule(item.scheduledAt);
}

export function formatArrangementContent(
  content: string,
  scheduledAt: string,
  now = new Date()
) {
  if (!scheduledAt) return content;
  const scheduledDate = new Date(scheduledAt);
  if (!Number.isFinite(scheduledDate.getTime())) return content;

  const leadingRelativeDateMatch =
    /^(我|本人|自己)?(今天|明天|后天|大后天|昨天|前天|今晚)(上午|早上|中午|下午|晚上)?/.exec(
      content
    );
  if (!leadingRelativeDateMatch) return content;

  const relativeDate = formatRelativeDateForContent(scheduledDate, now);
  const period = leadingRelativeDateMatch[2] === "今晚" ? "晚上" : leadingRelativeDateMatch[3] ?? "";
  const nextPrefix = relativeDate === "今天" && period === "晚上" ? "今晚" : `${relativeDate}${period}`;
  return `${nextPrefix}${content.slice(leadingRelativeDateMatch[0].length)}`;
}

export function isSoftOverdue(item: ArrangementItem, now = new Date()) {
  if (item.status !== "active" || !item.scheduledAt) return false;
  const scheduledAt = new Date(item.scheduledAt);
  return Number.isFinite(scheduledAt.getTime()) && scheduledAt.getTime() < now.getTime();
}

export function buildCalendarDays(items: ArrangementItem[], baseDate = new Date(), dayCount = 14) {
  const start = startOfLocalDate(baseDate);
  return Array.from({ length: dayCount }, (_, index) => {
    const date = new Date(start);
    date.setDate(start.getDate() + index);
    const key = toDateKey(date);
    return {
      key,
      date,
      items: items
        .filter((item) => item.scheduledAt && toDateKey(new Date(item.scheduledAt)) === key)
        .sort(sortBySchedule),
    };
  });
}

function readArrangementList(key: string) {
  try {
    const storedValue = window.localStorage.getItem(key);
    if (!storedValue) return [];
    const parsedValue = JSON.parse(storedValue);
    if (!Array.isArray(parsedValue)) return [];
    return parsedValue
      .map(normalizeArrangement)
      .filter((item): item is ArrangementItem => Boolean(item));
  } catch {
    return [];
  }
}

function normalizeArrangement(value: unknown): ArrangementItem | null {
  if (!value || typeof value !== "object") return null;
  const item = value as Partial<ArrangementItem>;
  if (
    typeof item.id !== "string" ||
    typeof item.content !== "string" ||
    typeof item.scheduledAt !== "string" ||
    typeof item.status !== "string" ||
    typeof item.createdAt !== "number" ||
    typeof item.updatedAt !== "number"
  ) {
    return null;
  }

  const draftLike = {
    scheduledAt: item.scheduledAt,
    endAt: typeof item.endAt === "string" ? item.endAt : "",
    timeKind: item.timeKind,
  } as ArrangementDraft;
  return {
    id: item.id,
    content: item.content,
    scheduledAt: item.scheduledAt,
    endAt: typeof item.endAt === "string" ? item.endAt : "",
    timeKind: normalizeTimeKind(item.timeKind, draftLike),
    place: typeof item.place === "string" ? item.place : "",
    people: typeof item.people === "string" ? item.people : "",
    reminders: normalizeReminders(item.reminders),
    executionMode: normalizeExecutionMode(item.executionMode),
    repeat: normalizeArrangementRepeat(item.repeat),
    status: normalizeArrangementStatus(item.status),
    source: normalizeArrangementSource(item.source),
    owner: item.owner === "counterpart" ? "counterpart" : "me",
    ownerLabel:
      typeof item.ownerLabel === "string" && item.ownerLabel.trim()
        ? item.ownerLabel.trim()
        : "我",
    sourceText: typeof item.sourceText === "string" ? item.sourceText : "",
    sourceContexts: normalizeSourceContexts(item.sourceContexts, item.sourceText),
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  };
}

function normalizeArrangementStatus(value: unknown): ArrangementStatus {
  if (value === "done" || value === "cancelled" || value === "postponed") return value;
  return "active";
}

function normalizeArrangementSource(value: unknown): ArrangementSource {
  if (value === "self-ai" || value === "private-ai" || value === "group-ai") return value;
  return "manual";
}

function normalizeArrangementRepeat(value: unknown): ArrangementRepeat {
  return value === "daily" ? "daily" : "";
}

function normalizeTimeKind(value: unknown, draft: Partial<ArrangementDraft>): ArrangementTimeKind {
  if (value === "schedule" || draft.endAt) return "schedule";
  if (
    typeof draft.content === "string" &&
    /会议|约会|课程|上课|活动|面试|看电影|聚会|日程|直播|体检|复查/.test(draft.content)
  ) {
    return "schedule";
  }
  return "task";
}

function normalizeExecutionMode(value: unknown): ArrangementExecutionMode {
  if (value === "ai-assisted" || value === "ai-full") return value;
  return "manual";
}

function normalizeReminders(value: unknown): ArrangementReminder[] {
  if (!Array.isArray(value)) return [];
  return value.reduce<ArrangementReminder[]>((reminders, item) => {
      if (!item || typeof item !== "object") return reminders;
      const reminder = item as Partial<ArrangementReminder>;
      if (typeof reminder.id !== "string" || typeof reminder.time !== "string") return reminders;
      reminders.push({
        id: reminder.id,
        kind:
          reminder.kind === "before" || reminder.kind === "daily" ? reminder.kind : "once",
        time: reminder.time,
        minutesBefore:
          typeof reminder.minutesBefore === "number" ? reminder.minutesBefore : undefined,
        enabled: reminder.enabled !== false,
      });
      return reminders;
    }, []);
}

function mergeArrangements(
  currentItems: ArrangementItem[],
  nextItems: ArrangementItem[]
) {
  const mergedItems = [...currentItems];
  nextItems.forEach((nextItem) => {
    const duplicateIndex = mergedItems.findIndex(
      (item) => arrangementDedupeKey(item) === arrangementDedupeKey(nextItem)
    );
    if (duplicateIndex < 0) {
      mergedItems.unshift(nextItem);
      return;
    }

    const currentItem = mergedItems[duplicateIndex];
    const sourceContexts = mergeSourceContexts(currentItem, nextItem);
    mergedItems[duplicateIndex] = {
      ...currentItem,
      endAt: currentItem.endAt || nextItem.endAt,
      timeKind: currentItem.timeKind === "schedule" || nextItem.timeKind === "schedule" ? "schedule" : "task",
      place: currentItem.place || nextItem.place,
      people: currentItem.people || nextItem.people,
      reminders: mergeReminders(currentItem.reminders, nextItem.reminders),
      executionMode:
        currentItem.executionMode === "manual" ? nextItem.executionMode : currentItem.executionMode,
      sourceText: sourceContexts.join("\n\n"),
      sourceContexts,
      updatedAt: nextItem.updatedAt,
    };
  });
  return mergedItems;
}

function arrangementDedupeKey(item: ArrangementItem) {
  if (item.source === "group-ai") {
    return [
      item.owner,
      item.ownerLabel,
      normalizeArrangementEventKey(item.content),
      item.scheduledAt,
      item.repeat,
    ].join("|");
  }

  return [
    item.owner,
    item.ownerLabel,
    normalizeArrangementEventKey(item.content),
    item.scheduledAt,
    item.people.trim(),
    item.repeat,
  ].join("|");
}

function normalizeArrangementEventKey(value: string) {
  return value
    .replace(/记得|一定|务必|别忘了|千万/g, "")
    .replace(/\s+/g, "")
    .trim();
}

function normalizeSourceContexts(value: unknown, fallback?: unknown) {
  const contexts = Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string" && Boolean(item.trim()))
    : [];
  if (contexts.length > 0) return Array.from(new Set(contexts.map((item) => item.trim())));
  return typeof fallback === "string" && fallback.trim() ? [fallback.trim()] : [];
}

function mergeSourceContexts(currentItem: ArrangementItem, nextItem: ArrangementItem) {
  return Array.from(
    new Set(
      [
        ...currentItem.sourceContexts,
        currentItem.sourceText,
        ...nextItem.sourceContexts,
        nextItem.sourceText,
      ]
        .map((item) => item.trim())
        .filter(Boolean)
    )
  );
}

function mergeReminders(current: ArrangementReminder[], next: ArrangementReminder[]) {
  const byKey = new Map<string, ArrangementReminder>();
  [...current, ...next].forEach((item) => {
    byKey.set(`${item.kind}|${item.time}|${item.minutesBefore ?? ""}`, item);
  });
  return Array.from(byKey.values());
}

function parseSchedule(value: string) {
  if (!value) return Number.MAX_SAFE_INTEGER;
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? time : Number.MAX_SAFE_INTEGER;
}

function statusSortWeight(status: ArrangementStatus) {
  if (status === "active") return 0;
  if (status === "postponed") return 1;
  if (status === "done") return 2;
  return 3;
}

function formatRelativeDateForContent(date: Date, now: Date) {
  const dateStart = startOfLocalDate(date);
  const nowStart = startOfLocalDate(now);
  const diffDays = Math.round((dateStart.getTime() - nowStart.getTime()) / 86400000);

  if (diffDays === -2) return "前天";
  if (diffDays === -1) return "昨天";
  if (diffDays === 0) return "今天";
  if (diffDays === 1) return "明天";
  if (diffDays === 2) return "后天";
  if (diffDays === 3) return "大后天";
  return `${date.getMonth() + 1}月${date.getDate()}日`;
}

function startOfLocalDate(date: Date) {
  const value = new Date(date);
  value.setHours(0, 0, 0, 0);
  return value;
}

export function makeDateTimeValue(offsetDays: number, hour: number, minute: number) {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);
  date.setHours(hour, minute, 0, 0);
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}T${hours}:${minutes}`;
}

function toDateKey(date: Date) {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function createSeedArrangement(
  input: Pick<ArrangementItem, "id" | "content" | "scheduledAt" | "place" | "people" | "executionMode"> &
    Partial<ArrangementItem>
): ArrangementItem {
  const createdAt = input.createdAt ?? Date.now();
  const sourceText = input.sourceText ?? "";
  return {
    id: input.id,
    content: input.content,
    scheduledAt: input.scheduledAt,
    endAt: input.endAt ?? "",
    timeKind: input.timeKind ?? (input.endAt ? "schedule" : "task"),
    place: input.place,
    people: input.people,
    reminders: input.reminders ?? [],
    executionMode: input.executionMode,
    repeat: input.repeat ?? "",
    status: input.status ?? "active",
    source: input.source ?? "manual",
    owner: input.owner ?? "me",
    ownerLabel: input.ownerLabel ?? "我",
    sourceText,
    sourceContexts: sourceText ? [sourceText] : [],
    createdAt,
    updatedAt: input.updatedAt ?? createdAt,
  };
}
