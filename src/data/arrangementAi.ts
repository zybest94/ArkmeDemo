import {
  appendArrangements,
  createArrangementItem,
  persistArrangements,
  readInitialArrangements,
  type ArrangementDraftInput,
  type ArrangementRepeat,
} from "@/data/arrangements";

export type ArrangementAiConfig = {
  enabled: boolean;
  apiKey: string;
  baseUrl: string;
  model: string;
  groupMode: "related" | "all";
};

export type ArrangementExtraction = ArrangementDraftInput & {
  confidence: number;
};

export const arrangementAiConfigStorageKey = "arkme-demo.arrangementAiConfig.v1";
export const arrangementAiConfigEvent = "arkme-demo:arrangement-ai-config-updated";
const privateAgreementPendingStorageKey = "arkme-demo.privateAgreementPending.v1";

export const defaultArrangementAiConfig: ArrangementAiConfig = {
  enabled: true,
  apiKey: "",
  baseUrl: "https://api.openai.com/v1",
  model: "gpt-4.1-mini",
  groupMode: "related",
};

const confirmationPattern = /好|可以|行|没问题|收到|ok|OK|嗯|确认|没毛病|安排/;
const rejectionPattern = /不行|不去|没时间|算了|拒绝|不用|别|不要|取消/;
const deferralPattern = /晚点|回头|稍后|一会|等会|等下|待会|看看|看下/;

export function readArrangementAiConfig(): ArrangementAiConfig {
  if (typeof window === "undefined") return defaultArrangementAiConfig;

  try {
    const storedValue = window.localStorage.getItem(arrangementAiConfigStorageKey);
    if (!storedValue) return defaultArrangementAiConfig;
    const parsedValue = JSON.parse(storedValue) as Partial<ArrangementAiConfig>;
    return {
      enabled:
        typeof parsedValue.enabled === "boolean"
          ? parsedValue.enabled
          : defaultArrangementAiConfig.enabled,
      apiKey: typeof parsedValue.apiKey === "string" ? parsedValue.apiKey : "",
      baseUrl:
        typeof parsedValue.baseUrl === "string" && parsedValue.baseUrl.trim()
          ? parsedValue.baseUrl.trim()
          : defaultArrangementAiConfig.baseUrl,
      model:
        typeof parsedValue.model === "string" && parsedValue.model.trim()
          ? parsedValue.model.trim()
          : defaultArrangementAiConfig.model,
      groupMode: parsedValue.groupMode === "all" ? "all" : "related",
    };
  } catch {
    return defaultArrangementAiConfig;
  }
}

export function persistArrangementAiConfig(config: ArrangementAiConfig) {
  if (typeof window === "undefined") return;

  try {
    window.localStorage.setItem(arrangementAiConfigStorageKey, JSON.stringify(config));
    window.dispatchEvent(new Event(arrangementAiConfigEvent));
  } catch {
    // Keep the visible config editable even if storage is unavailable.
  }
}

export async function createGroupArrangementsFromMessage({
  groupName,
  senderName,
  message,
}: {
  groupName: string;
  senderName: string;
  message: string;
}) {
  const config = readArrangementAiConfig();
  if (!config.enabled) return [];

  const normalizedMessage = normalizePrivateAgreementMessage(message);
  const sourceText = `${groupName}｜${senderName}：${message}`;
  const shouldCreate =
    config.groupMode === "all" || isMessageRelatedToMe(normalizedMessage) || isGeneralGroupTask(normalizedMessage);
  if (!shouldCreate) return [];

  const extractions = await extractMultipleArrangementsFromMessage({
    mode: "group",
    message: normalizedMessage,
    counterpartName: senderName,
  });
  if (extractions.length === 0) return [];

  return appendArrangements(
    extractions.flatMap((extraction) =>
      splitPrivateAgreementExtraction(extraction).map((item) =>
        createArrangementItem(item, {
          source: "group-ai",
          owner: "me",
          ownerLabel: groupName,
          sourceText,
        })
      )
    )
  );
}

export function updateArrangementCompletionFromMessage(message: string) {
  if (typeof window === "undefined") return [];
  if (!isCompletionMessage(message)) return [];

  const items = readInitialArrangements();
  const timestamp = Date.now();
  let changed = false;
  const nextItems = items.map((item) => {
    if (item.status !== "active" || !isArrangementMatchedByMessage(item.content, message)) {
      return item;
    }
    changed = true;
    return {
      ...item,
      status: "done" as const,
      sourceContexts: mergeCompletionContext(item.sourceContexts, message),
      sourceText: mergeCompletionContext(item.sourceContexts, message).join("\n\n"),
      updatedAt: timestamp,
    };
  });

  if (changed) {
    persistArrangements(nextItems);
  }
  return nextItems;
}

export async function createSelfArrangementFromMessage(message: string) {
  const extractions = await extractMultipleArrangementsFromMessage({
    mode: "self",
    message,
  });
  if (extractions.length === 0) return [];

  return appendArrangements(
    extractions.map((extraction) => createArrangementItem(extraction, {
      source: "self-ai",
      owner: "me",
      ownerLabel: "我",
      sourceText: message,
    }))
  );
}

export async function createPrivateAgreementArrangements({
  counterpartName,
  incomingMessage,
  replyMessage,
}: {
  counterpartName: string;
  incomingMessage: string;
  replyMessage: string;
}) {
  const normalizedIncomingMessage = normalizePrivateAgreementMessage(incomingMessage);
  const sourceText = `${counterpartName}：${incomingMessage}\n我：${replyMessage}`;
  const config = readArrangementAiConfig();
  if (!config.enabled) return [];

  if (isCancellationMessage(normalizedIncomingMessage) && isConfirmation(replyMessage)) {
    clearPendingPrivateAgreement(counterpartName);
    return cancelPrivateArrangements(counterpartName);
  }

  if (!isConfirmation(replyMessage)) {
    if (!isRejection(replyMessage) && isDeferral(replyMessage)) {
      const candidate = await extractArrangementFromMessage({
        mode: "private",
        message: normalizedIncomingMessage,
        counterpartName,
      });
      if (candidate) {
        persistPendingPrivateAgreement(counterpartName, normalizedIncomingMessage);
      }
    }
    return [];
  }

  const effectiveIncomingMessage = isContextReference(normalizedIncomingMessage)
    ? readPendingPrivateAgreement(counterpartName) ?? normalizedIncomingMessage
    : normalizedIncomingMessage;

  const extraction = await extractArrangementFromMessage({
    mode: "private",
    message: effectiveIncomingMessage,
    counterpartName,
  });
  if (!extraction) return [];
  clearPendingPrivateAgreement(counterpartName);

  const splitExtractions = splitPrivateAgreementExtraction(extraction);
  return appendArrangements(
    splitExtractions.flatMap((item) =>
      createPrivateAgreementPair({
        extraction: item,
        counterpartName,
        sourceText,
      })
    )
  );
}

function isConfirmation(value: string) {
  const normalized = value.trim();
  return Boolean(normalized) && confirmationPattern.test(normalized) && !isRejection(normalized);
}

function isRejection(value: string) {
  return rejectionPattern.test(value.trim());
}

function isDeferral(value: string) {
  return deferralPattern.test(value.trim());
}

async function extractMultipleArrangementsFromMessage({
  mode,
  message,
  counterpartName,
}: {
  mode: "self" | "private" | "group";
  message: string;
  counterpartName?: string;
}) {
  const messages = splitArrangementMessages(message);
  const extractions = await Promise.all(
    messages.map((item) =>
      extractArrangementFromMessage({
        mode,
        message: item,
        counterpartName,
      })
    )
  );
  return extractions.filter((item): item is ArrangementExtraction => Boolean(item));
}

async function extractArrangementFromMessage({
  mode,
  message,
  counterpartName,
}: {
  mode: "self" | "private" | "group";
  message: string;
  counterpartName?: string;
}): Promise<ArrangementExtraction | null> {
  const trimmedMessage = message.trim();
  if (!trimmedMessage) return null;

  const config = readArrangementAiConfig();
  if (!config.enabled) return null;

  if (config.apiKey.trim()) {
    const modelResult = await callUserModelForArrangement({
      config,
      mode,
      message: trimmedMessage,
      counterpartName,
    });
    if (modelResult) return modelResult;
  }

  return extractArrangementLocally(trimmedMessage, counterpartName);
}

async function callUserModelForArrangement({
  config,
  mode,
  message,
  counterpartName,
}: {
  config: ArrangementAiConfig;
  mode: "self" | "private" | "group";
  message: string;
  counterpartName?: string;
}): Promise<ArrangementExtraction | null> {
  try {
    const response = await fetch(`${config.baseUrl.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.apiKey.trim()}`,
      },
      body: JSON.stringify({
        model: config.model.trim(),
        temperature: 0,
        messages: [
          {
            role: "system",
            content:
              "你是即我安排模块的消息识别器。只输出 JSON，不要解释。字段：content, scheduledAt, place, people, repeat, confidence。scheduledAt 用本地 datetime-local 格式 YYYY-MM-DDTHH:mm；无法识别时间时为空字符串。repeat 只允许 daily 或空字符串。不是安排时 confidence 给 0。mode 为 self 时，content 必须是事件视角，去掉“我/本人/自己”等第一人称叙述，例如“我后天下午2.30有个会议”输出“后天下午有个会议”；“今晚八点半健身”输出 scheduledAt 对应今晚 20:30；“19号下午需要4点需要去赶高铁”输出 content“19号下午赶高铁”，scheduledAt 对应 19 号 16:00。",
          },
          {
            role: "user",
            content: JSON.stringify({
              now: new Date().toISOString(),
              mode,
              counterpartName,
              message,
            }),
          },
        ],
      }),
    });
    if (!response.ok) return null;
    const payload = await response.json();
    const text = payload?.choices?.[0]?.message?.content;
    if (typeof text !== "string") return null;
    const parsed = JSON.parse(stripJsonFence(text)) as Partial<ArrangementExtraction>;
    return normalizeExtraction(parsed, mode);
  } catch {
    return null;
  }
}

function extractArrangementLocally(
  message: string,
  counterpartName?: string
): ArrangementExtraction | null {
  const scheduledAt = inferSchedule(message);
  const repeat = inferRepeat(message);
  const hasActionSignal = /去|到|来|带|买|拿|交|缴|发|开会|会议|见|复查|体检|确认|处理|提交|提醒|帮|整理|收拾|清理|健身|跑步|买菜|报名|缴费/.test(
    message
  );
  if (!scheduledAt && !hasActionSignal) return null;

  const place = inferPlace(message);
  const people = counterpartName ?? inferPeople(message);
  const content = cleanupArrangementContent(message, counterpartName);
  if (!content) return null;

  return {
    content,
    scheduledAt,
    place,
    people,
    repeat,
    confidence: scheduledAt ? 0.72 : 0.55,
  };
}

function normalizeExtraction(
  value: Partial<ArrangementExtraction>,
  mode: "self" | "private" | "group"
) {
  const content =
    typeof value.content === "string"
      ? cleanupArrangementContent(value.content, mode === "self" ? undefined : "")
      : "";
  const confidence =
    typeof value.confidence === "number" && Number.isFinite(value.confidence)
      ? value.confidence
      : 0;
  if (!content || confidence < 0.35) return null;

  return {
    content,
    scheduledAt:
      typeof value.scheduledAt === "string" ? normalizeDateTimeValue(value.scheduledAt) : "",
    place: typeof value.place === "string" ? value.place.trim() : "",
    people: typeof value.people === "string" ? value.people.trim() : "",
    repeat: normalizeRepeatValue(value.repeat),
    confidence,
  };
}

function stripJsonFence(value: string) {
  return value.replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/\s*```$/, "").trim();
}

function inferSchedule(message: string) {
  const date = new Date();
  let matched = false;
  const normalizedMessage = normalizeChineseTimeText(message);

  if (/大后天/.test(normalizedMessage)) {
    date.setDate(date.getDate() + 3);
    matched = true;
  } else if (/后天/.test(normalizedMessage)) {
    date.setDate(date.getDate() + 2);
    matched = true;
  } else if (/明天/.test(normalizedMessage)) {
    date.setDate(date.getDate() + 1);
    matched = true;
  } else if (/今天|今晚|上午|下午|中午|晚上|早上/.test(normalizedMessage)) {
    matched = true;
  }

  const monthDayMatch = /(\d{1,2})号/.exec(normalizedMessage);
  if (monthDayMatch) {
    const day = Number(monthDayMatch[1]);
    if (day >= 1 && day <= 31) {
      date.setDate(day);
      if (date.getTime() < Date.now()) {
        date.setMonth(date.getMonth() + 1);
      }
      matched = true;
    }
  }

  const weekdayMatch = /(下周)?(周|星期)(一|二|三|四|五|六|日|天)/.exec(normalizedMessage);
  if (weekdayMatch) {
    moveToWeekday(date, weekdayToNumber(weekdayMatch[3]), Boolean(weekdayMatch[1]));
    matched = true;
  }

  const timeMatch = /(\d{1,2})(?:[.:：](\d{1,2})|点(\d{1,2}|半)?)?/.exec(
    normalizedMessage.replace(/\d{1,2}号/g, "")
  );
  if (timeMatch) {
    const period = inferPeriod(normalizedMessage);
    let hour = Number(timeMatch[1]);
    const minute = timeMatch[2]
      ? Number(timeMatch[2])
      : timeMatch[3] === "半"
        ? 30
        : Number(timeMatch[3] ?? 0);
    if ((period === "下午" || period === "晚上" || period === "今晚") && hour < 12) {
      hour += 12;
    }
    if (period === "中午" && hour < 11) hour += 12;
    date.setHours(Math.min(hour, 23), Math.min(minute, 59), 0, 0);
    matched = true;
  } else if (/早上|上午/.test(normalizedMessage)) {
    date.setHours(9, 0, 0, 0);
  } else if (/中午/.test(normalizedMessage)) {
    date.setHours(12, 0, 0, 0);
  } else if (/下午/.test(normalizedMessage)) {
    date.setHours(15, 0, 0, 0);
  } else if (/晚上|今晚/.test(normalizedMessage)) {
    date.setHours(20, 0, 0, 0);
  } else {
    date.setHours(9, 0, 0, 0);
  }

  return matched ? toDateTimeValue(date) : "";
}

function inferPlace(message: string) {
  const inlinePlaceMatch = /(楼下|楼上|公司|学校|门口|前台)(?=帮|拿|取|带|买|寄|送)/.exec(
    message.replace(/\s+/g, "")
  );
  if (inlinePlaceMatch) return inlinePlaceMatch[1];

  const placeMatch = /(?:去|到|来)([^，。！？\s]{2,12})/.exec(message);
  if (!placeMatch) return "";
  return placeMatch[1]
    .replace(/^一趟/, "")
    .replace(/帮.*$/, "")
    .replace(/带.*$/, "")
    .replace(/接人.*$/, "")
    .replace(/体检.*$/, "")
    .replace(/复查.*$/, "")
    .trim();
}

function inferPeople(message: string) {
  const peopleMatch = /帮([^，。！？\s]{1,8})(?:带|拿|买|取|处理)/.exec(message);
  return peopleMatch?.[1] ?? "";
}

function inferPeriod(message: string): string {
  if (/下午/.test(message)) return "下午";
  if (/晚上|今晚/.test(message)) return "晚上";
  if (/中午/.test(message)) return "中午";
  if (/上午|早上/.test(message)) return "上午";
  return "";
}

function inferRepeat(message: string): ArrangementRepeat {
  return /每天|每日|天天/.test(message) ? "daily" : "";
}

function cleanupArrangementContent(message: string, counterpartName?: string) {
  const content = normalizeTrailingTimePhrase(
    normalizeChineseTimeText(message)
    .replace(/[，。！？!?,.]+$/g, "")
    .replace(/^记得/, "")
    .replace(/记得/g, "")
    .replace(/^(我|本人|自己)(?=(今天|明天|后天|大后天|今晚|上午|下午|中午|晚上|早上|下周|周|星期|\d))/, "")
    .replace(/(号)(上午|早上|中午|下午|晚上|今晚)?\s*需要\s*\d{1,2}(?:[.:：]\d{1,2}|点(?:\d{1,2}分?|半)?)?\s*需要去/g, "$1$2去")
    .replace(/(号)(上午|早上|中午|下午|晚上|今晚)?\s*\d{1,2}(?:[.:：]\d{1,2}|点(?:\d{1,2}分?|半)?)?\s*需要去/g, "$1$2去")
    .replace(
      /(上午|早上|中午|下午|晚上|今晚)\s*\d{1,2}(?:[.:：]\d{1,2}|点(?:\d{1,2}分?|半)?)?/g,
      "$1"
    )
    .replace(/\d{1,2}(?:[.:：]\d{1,2}|点(?:\d{1,2}分?|半)?)/g, "")
    .replace(/(上午|早上|中午|下午|晚上|今晚)点/g, "$1")
    .replace(/需要去/g, "")
    .replace(/去(?=赶)/g, "")
    .replace(/吧$/g, "")
    .replace(/\s+/g, "")
    .trim()
  );
  if (counterpartName && /^明天|后天|大后天|今天|今晚|下周|周|星期/.test(content)) {
    return content;
  }
  return content;
}

function normalizeChineseTimeText(value: string) {
  return value
    .replace(/(十一|十二|十|[一二两三四五六七八九])点半/g, (_, hour: string) => {
      return `${chineseHourToNumber(hour)}点半`;
    })
    .replace(/(十一|十二|十|[一二两三四五六七八九])点/g, (_, hour: string) => {
      return `${chineseHourToNumber(hour)}点`;
    });
}

function chineseHourToNumber(value: string) {
  const hourMap: Record<string, number> = {
    一: 1,
    二: 2,
    两: 2,
    三: 3,
    四: 4,
    五: 5,
    六: 6,
    七: 7,
    八: 8,
    九: 9,
    十: 10,
    十一: 11,
    十二: 12,
  };
  return hourMap[value] ?? Number(value);
}

function normalizeTrailingTimePhrase(content: string) {
  const trailingTimeMatch =
    /^(.*?)(今天|明天|后天|大后天)?(早上|上午|中午|下午|晚上|今晚)$/.exec(content);
  if (!trailingTimeMatch || !trailingTimeMatch[1]) return content;
  return `${trailingTimeMatch[2] ?? ""}${trailingTimeMatch[3]}${trailingTimeMatch[1]}`;
}

function normalizeRepeatValue(value: unknown): ArrangementRepeat {
  return value === "daily" ? "daily" : "";
}

function normalizePrivateAgreementMessage(value: string) {
  return value
    .trim()
    .replace(/^.*?(?:对了|另外|顺便)/, "")
    .replace(/^[，。！？\s]+/, "")
    .trim();
}

function splitArrangementMessages(value: string) {
  const normalized = normalizePrivateAgreementMessage(value)
    .replace(/([。；;])\s*/g, "$1\n")
    .replace(/(，|,)(?=(今天|明天|后天|大后天|下周|周|星期|\d{1,2}号))/g, "\n");
  const segments = normalized
    .split(/\n+/)
    .map((item) => item.replace(/^[\d一二三四五六七八九十]+[.、）)]/, "").trim())
    .filter(Boolean);
  return segments.length > 0 ? segments : [value.trim()];
}

function isMessageRelatedToMe(value: string) {
  return /我|咱|我们|@我|你/.test(value);
}

function isGeneralGroupTask(value: string) {
  return /大家|全员|群里|每个人|所有人/.test(value);
}

function isCompletionMessage(value: string) {
  return /已|已经|刚刚|刚才|上午|下午|今天|昨晚/.test(value) && /了|完成|搞定|弄完|处理完|去过|体检|买了|交了|缴了|提交了/.test(value);
}

function isArrangementMatchedByMessage(content: string, message: string) {
  const contentTokens = extractMeaningfulTokens(content);
  const messageTokens = extractMeaningfulTokens(message);
  if (contentTokens.length === 0 || messageTokens.length === 0) return false;
  return contentTokens.some((token) => messageTokens.includes(token));
}

function extractMeaningfulTokens(value: string) {
  const normalized = value
    .replace(/今天|明天|后天|大后天|上午|早上|中午|下午|晚上|今晚|\d{1,2}点|\d{1,2}[.:：]\d{1,2}/g, "")
    .replace(/我|你|他|她|帮|让|要|需要|记得|去|到|来|有个|一个/g, "");
  const tokens = normalized.match(/[\u4e00-\u9fa5A-Za-z0-9]{2,}/g) ?? [];
  return Array.from(new Set(tokens.flatMap(splitTokenByKnownWords)));
}

function splitTokenByKnownWords(value: string) {
  const knownWords = [
    "医院",
    "体检",
    "看病",
    "会议",
    "早餐",
    "咖啡",
    "面包",
    "雨伞",
    "快递",
    "买菜",
    "缴费",
    "文件",
    "健身",
    "跑步",
  ];
  const matchedWords = knownWords.filter((word) => value.includes(word));
  return matchedWords.length > 0 ? matchedWords : [value];
}

function mergeCompletionContext(contexts: string[], message: string) {
  return Array.from(new Set([...contexts, `完成语义：${message}`].filter(Boolean)));
}

function isCancellationMessage(value: string) {
  return /不帮忙了|不用.*帮|不用.*带|取消|算了|先别|不用了/.test(value);
}

function isContextReference(value: string) {
  return /刚才|上面|前面|那个|这事|这件事/.test(value);
}

function persistPendingPrivateAgreement(counterpartName: string, message: string) {
  if (typeof window === "undefined") return;
  try {
    const pendingMap = readPendingPrivateAgreementMap();
    pendingMap[counterpartName] = {
      message,
      createdAt: Date.now(),
    };
    window.localStorage.setItem(privateAgreementPendingStorageKey, JSON.stringify(pendingMap));
  } catch {
    // Pending context is only an opportunistic helper.
  }
}

function readPendingPrivateAgreement(counterpartName: string) {
  const pending = readPendingPrivateAgreementMap()[counterpartName];
  if (!pending) return null;
  if (Date.now() - pending.createdAt > 1000 * 60 * 60 * 24) return null;
  return pending.message;
}

function clearPendingPrivateAgreement(counterpartName: string) {
  if (typeof window === "undefined") return;
  try {
    const pendingMap = readPendingPrivateAgreementMap();
    delete pendingMap[counterpartName];
    window.localStorage.setItem(privateAgreementPendingStorageKey, JSON.stringify(pendingMap));
  } catch {
    // Ignore storage failures; the current message can still be processed.
  }
}

function readPendingPrivateAgreementMap() {
  if (typeof window === "undefined") return {};
  try {
    const storedValue = window.localStorage.getItem(privateAgreementPendingStorageKey);
    if (!storedValue) return {};
    const parsedValue = JSON.parse(storedValue);
    if (!parsedValue || typeof parsedValue !== "object" || Array.isArray(parsedValue)) {
      return {};
    }
    return Object.fromEntries(
      Object.entries(parsedValue)
        .map(([key, value]) => {
          if (!value || typeof value !== "object") return null;
          const pending = value as Partial<{ message: string; createdAt: number }>;
          if (typeof pending.message !== "string" || typeof pending.createdAt !== "number") {
            return null;
          }
          return [key, { message: pending.message, createdAt: pending.createdAt }] as const;
        })
        .filter((entry): entry is readonly [string, { message: string; createdAt: number }] =>
          Boolean(entry)
        )
    );
  } catch {
    return {};
  }
}

function splitPrivateAgreementExtraction(extraction: ArrangementExtraction) {
  const objectMatch = /^(.*?带)([^，。！？]+)$/.exec(extraction.content);
  if (!objectMatch || !/[、,，]/.test(objectMatch[2])) return [extraction];
  return objectMatch[2]
    .split(/[、,，]/)
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => ({
      ...extraction,
      content: `${objectMatch[1]}${item}`,
    }));
}

function createPrivateAgreementPair({
  counterpartName,
  extraction,
  sourceText,
}: {
  counterpartName: string;
  extraction: ArrangementExtraction;
  sourceText: string;
}) {
  const sharedDraft = {
    scheduledAt: extraction.scheduledAt,
    place: extraction.place,
    people: extraction.people || counterpartName,
    repeat: extraction.repeat,
  };
  return [
    createArrangementItem(
      {
        ...sharedDraft,
        content: buildMyAgreementContent(extraction.content, counterpartName),
      },
      {
        source: "private-ai",
        owner: "me",
        ownerLabel: "我",
        sourceText,
      }
    ),
    createArrangementItem(
      {
        ...sharedDraft,
        content: buildCounterpartAgreementContent(extraction.content),
      },
      {
        source: "private-ai",
        owner: "counterpart",
        ownerLabel: counterpartName,
        sourceText,
      }
    ),
  ];
}

function cancelPrivateArrangements(counterpartName: string) {
  if (typeof window === "undefined") return [];
  const timestamp = Date.now();
  const items = readInitialArrangements();
  let changed = false;
  const updatedItems = items.map((item) => {
    if (
      item.source === "private-ai" &&
      item.status === "active" &&
      (item.people === counterpartName || item.ownerLabel === counterpartName)
    ) {
      changed = true;
      return {
        ...item,
        status: "cancelled" as const,
        updatedAt: timestamp,
      };
    }
    return item;
  });
  if (changed) {
    persistArrangements(updatedItems);
  }
  return updatedItems;
}

function buildMyAgreementContent(content: string, counterpartName: string) {
  if (/帮/.test(content)) return content.replace(/帮我/g, `帮${counterpartName}`);
  return content;
}

function buildCounterpartAgreementContent(content: string) {
  const normalized = content.replace(/帮我/g, "让我");
  if (/让我/.test(normalized)) return normalized;
  if (/来|到|去/.test(normalized)) return `我会${normalized}`;
  return `我已确认：${normalized}`;
}

function moveToWeekday(date: Date, targetWeekday: number, forceNextWeek: boolean) {
  const currentWeekday = date.getDay() || 7;
  let delta = targetWeekday - currentWeekday;
  if (delta <= 0 || forceNextWeek) delta += 7;
  date.setDate(date.getDate() + delta);
}

function weekdayToNumber(value: string) {
  if (value === "一") return 1;
  if (value === "二") return 2;
  if (value === "三") return 3;
  if (value === "四") return 4;
  if (value === "五") return 5;
  if (value === "六") return 6;
  return 7;
}

function normalizeDateTimeValue(value: string) {
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return value;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  return toDateTimeValue(date);
}

function toDateTimeValue(date: Date) {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}T${hours}:${minutes}`;
}
