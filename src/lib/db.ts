import fs from "fs";
import path from "path";
import {
  Meeting,
  CalendarEvent,
  AppSettings,
  ActionItem,
} from "./types";

const LOCAL_DATA_DIR = path.join(process.cwd(), "data");
const DATA_DIR = process.env.VERCEL
  ? path.join("/tmp", "keri-data")
  : LOCAL_DATA_DIR;
const DB_PATH = path.join(DATA_DIR, "db.json");

export interface DatabaseSchema {
  meetings: Meeting[];
  calendarEvents: CalendarEvent[];
  settings: AppSettings;
}

const DEFAULT_SETTINGS: AppSettings = {
  storageProvider: "telegram_cloud",
  retentionDays: 30,
  autoDeleteLocalTemp: true,

  googleDriveAccessToken: process.env.GOOGLE_DRIVE_ACCESS_TOKEN || "",
  googleDriveFolderId: process.env.GOOGLE_DRIVE_FOLDER_ID || "",

  telegramBotToken: process.env.TELEGRAM_BOT_TOKEN || "",
  telegramChatId: process.env.TELEGRAM_CHAT_ID || "",

  s3Endpoint: process.env.S3_ENDPOINT || "",
  s3Region: process.env.S3_REGION || "auto",
  s3Bucket: process.env.S3_BUCKET || "",
  s3AccessKeyId: process.env.S3_ACCESS_KEY_ID || "",
  s3SecretAccessKey: process.env.S3_SECRET_ACCESS_KEY || "",
  s3PublicUrl: process.env.S3_PUBLIC_URL || "",
  cloudinaryCloudName: process.env.CLOUDINARY_CLOUD_NAME || "",
  cloudinaryUploadPreset: process.env.CLOUDINARY_UPLOAD_PRESET || "",

  botName: process.env.BOT_NAME || "Keri Notetaker",
  maxParallelBots: 10,
  attendeeApiUrl: process.env.ATTENDEE_API_URL || "",
  attendeeApiKey: process.env.ATTENDEE_API_KEY || "",
  autoJoinCalendarMeetings: true,

  sttProvider:
    (process.env.STT_PROVIDER as AppSettings["sttProvider"]) || "deepgram",
  deepgramApiKey: process.env.DEEPGRAM_API_KEY || "",
  llmProvider: "gemini",
  geminiApiKey: process.env.GEMINI_API_KEY || "",
  groqApiKey: process.env.GROQ_API_KEY || "",
  openaiApiKey: process.env.OPENAI_API_KEY || "",
  summaryLanguage: "ru",
};

const INITIAL_MEETINGS: Meeting[] = [
  {
    id: "mtg-demo-1",
    title: "Продуктовый синк: распознавание спикеров и хранилище Google Drive",
    date: new Date(Date.now() - 1000 * 60 * 95).toISOString(),
    duration: 215,
    platform: "google_meet",
    status: "completed",
    meetingUrl: "https://meet.google.com/abc-defg-hij",
    normalizedRoomKey: "google_meet:abc-defg-hij",
    botId: "recall-bot-98234",
    workerSlot: 1,
    requesters: [
      {
        name: "Алексей Смирнов",
        requestedAt: new Date(Date.now() - 1000 * 60 * 96).toISOString(),
      },
      {
        name: "Мария Соколова",
        requestedAt: new Date(Date.now() - 1000 * 60 * 94).toISOString(),
      },
    ],
    deduplicationHits: 1,
    // Облачный видеопоток с поддержкой мгновенной перемотки на любую минуту (HTTP Range)
    mediaUrl:
      "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4",
    mediaType: "video",
    storageProvider: "google_drive",
    cloudSizeBytes: 158000000,
    localDiskBytes: 0,
    videoExpiresAt: new Date(
      Date.now() + 30 * 24 * 60 * 60 * 1000
    ).toISOString(),
    videoCleanedUp: false,
    tags: ["Продукт", "Google Drive 100 ГБ"],
    speakers: [
      {
        id: "spk-1",
        label: "Speaker 0",
        name: "Алексей Смирнов",
        role: "Руководитель продукта",
        color: "#C86D51",
        autoRecognized: true,
      },
      {
        id: "spk-2",
        label: "Speaker 1",
        name: "Мария Соколова",
        role: "Ведущий инженер",
        color: "#4A6B5D",
        autoRecognized: true,
      },
      {
        id: "spk-3",
        label: "Speaker 2",
        name: "Дмитрий Волков",
        role: "Инфраструктура",
        color: "#B57C3E",
        autoRecognized: true,
      },
    ],
    transcript: [
      {
        id: "seg-1",
        speakerId: "spk-1",
        startTime: 5,
        endTime: 22,
        text: "Всем привет! Давайте начнем наш продуктовый синк. Главная цель — чтобы агент автоматически понимал каждого участника внутри звонка по имени и проставлял его в транскрибации.",
      },
      {
        id: "seg-2",
        speakerId: "spk-2",
        startTime: 28,
        endTime: 54,
        text: "Привет! Я уже сделала привязку участников комнаты Google Meet, Zoom и Teams к дорожкам спикеров. Плюс теперь при нажатии на любую реплику в транскрибации видео сразу перематывается ровно на ту секунду, когда человек это говорил.",
      },
      {
        id: "seg-3",
        speakerId: "spk-3",
        startTime: 65,
        endTime: 98,
        text: "Отлично. А по хранилищу мы подключили Google Drive (на 100 ГБ) и безлимитный Telegram-канал. Все видеозаписи хранятся там, а раз в 30 дней старые видео автоматически стираются, чтобы память никогда не заканчивалась.",
      },
      {
        id: "seg-4",
        speakerId: "spk-1",
        startTime: 110,
        endTime: 142,
        text: "Супер, это ровно то что нужно. Дмитрий, давай ты до среды проверишь автоочистку папки Google Drive через 30 дней. Это первая задача.",
      },
      {
        id: "seg-5",
        speakerId: "spk-2",
        startTime: 150,
        endTime: 185,
        text: "А я до пятницы обновлю интерфейс в теплых минималистичных тонах с овальными формами, чтобы было приятно работать каждый день без лишнего визуального шума.",
      },
      {
        id: "seg-6",
        speakerId: "spk-1",
        startTime: 190,
        endTime: 215,
        text: "Договорились! И я возьму на себя подключение рабочего расписания, чтобы агент сам заходил на планерки.",
      },
    ],
    summary: {
      overview:
        "Команда утвердила автоматическое распознавание реальных имен участников внутри встречи, мгновенный переход к нужному моменту видео по клику на фразу в транскрибации, а также хранение записей в Google Drive (50–100 ГБ) с автоматическим удалением старых видео через 30 дней.",
      keyDecisions: [
        "Автоматически проставлять имена участников звонка в транскрибации.",
        "Перематывать видеоплеер в точную секунду выступления по клику на любую фразу транскрипта.",
        "Хранить видео в Google Drive / Telegram Cloud и автоматически стирать видеофайлы старше 30 дней (текст и задачи остаются навсегда).",
      ],
      chapters: [
        {
          title: "Распознавание имен участников и синхронизация с видео",
          startTime: 5,
          summary:
            "Автоматическое определение кто именно говорит и переход к моменту на видео по нажатию на текст.",
          keyPoints: [
            "Считывание имен участников напрямую из звонка Meet / Zoom / Teams",
            "Мгновенная перемотка видео по нажатию на реплику",
          ],
        },
        {
          title: "Хранилище Google Drive (50–100 ГБ) с очисткой раз в месяц",
          startTime: 65,
          summary:
            "Использование простого облачного диска с автоматическим стиранием старых видео через 30 дней.",
          keyPoints: [
            "Загрузка видео напрямую в папку Google Drive",
            "Автоудаление видео старше 30 дней при сохранении конспектов",
          ],
        },
        {
          title: "Распределение задач и минималистичный дизайн",
          startTime: 110,
          summary:
            "Переход на теплую минималистичную палитру с овальными формами и фиксация сроков.",
          keyPoints: [
            "Проверка цикла автоочистки до среды",
            "Обновление интерфейса до пятницы",
          ],
        },
      ],
      risksOrBlockers: [],
      followUpEmailDraft:
        "Коллеги, спасибо за встречу!\n\nКоротко о договоренностях:\n1. Все записи сохраняются в Google Drive и автоматически очищаются через 30 дней (конспекты и задачи остаются навсегда).\n2. Дмитрий проверяет правило 30-дневной очистки до среды.\n3. Мария завершает минималистичный теплый интерфейс до пятницы.\n4. Алексей подключает календарь встреч.",
    },
    actionItems: [
      {
        id: "act-1",
        meetingId: "mtg-demo-1",
        title:
          "Проверить автоматическое стирание видео старше 30 дней в папке Google Drive",
        assignee: "Дмитрий Волков",
        dueDate: "Среда",
        priority: "high",
        completed: false,
        timestamp: 110,
        sourceQuote:
          "Дмитрий, давай ты до среды проверишь автоочистку папки Google Drive через 30 дней",
      },
      {
        id: "act-2",
        meetingId: "mtg-demo-1",
        title:
          "Оформить минималистичный интерфейс в теплых тонах с овальными формами",
        assignee: "Мария Соколова",
        dueDate: "Пятница",
        priority: "high",
        completed: true,
        timestamp: 150,
        sourceQuote:
          "я до пятницы обновлю интерфейс в теплых минималистичных тонах с овальными формами",
      },
      {
        id: "act-3",
        meetingId: "mtg-demo-1",
        title: "Подключить расписание звонков для автоматического входа агента",
        assignee: "Алексей Смирнов",
        dueDate: "Понедельник",
        priority: "medium",
        completed: false,
        timestamp: 190,
        sourceQuote:
          "я возьму на себя подключение рабочего расписания, чтобы агент сам заходил на планерки",
      },
    ],
    chatHistory: [
      {
        id: "msg-1",
        role: "assistant",
        content:
          "Здесь можно быстро найти нужный момент разговора, уточнить договоренности по участникам или подготовить письмо по итогам встречи.",
        createdAt: new Date(Date.now() - 1000 * 60 * 90).toISOString(),
      },
    ],
  },
];

const INITIAL_CALENDAR: CalendarEvent[] = [
  {
    id: "cal-1",
    title: "Еженедельная планерка команды (Google Meet)",
    startTime: new Date(Date.now() + 1000 * 60 * 45).toISOString(),
    endTime: new Date(Date.now() + 1000 * 60 * 105).toISOString(),
    platform: "google_meet",
    meetingUrl: "https://meet.google.com/xzy-pqrs-tuv",
    participants: ["Алексей Смирнов", "Мария Соколова", "Дмитрий Волков"],
    autoJoinBot: true,
    botStatus: "scheduled",
  },
  {
    id: "cal-2",
    title: "Обсуждение проекта с партнером (Zoom)",
    startTime: new Date(Date.now() + 1000 * 60 * 240).toISOString(),
    endTime: new Date(Date.now() + 1000 * 60 * 300).toISOString(),
    platform: "zoom",
    meetingUrl: "https://zoom.us/j/9128374650",
    participants: ["Игорь Казанцев", "Алексей Смирнов"],
    autoJoinBot: true,
    botStatus: "scheduled",
  },
  {
    id: "cal-3",
    title: "Техническая синхронизация (Microsoft Teams)",
    startTime: new Date(Date.now() + 1000 * 60 * 60 * 24).toISOString(),
    endTime: new Date(Date.now() + 1000 * 60 * 60 * 25).toISOString(),
    platform: "ms_teams",
    meetingUrl: "https://teams.microsoft.com/l/meetup-join/19%3ameeting_demo",
    participants: ["Дмитрий Волков", "Мария Соколова"],
    autoJoinBot: false,
    botStatus: "skipped",
  },
];

function ensureDb(): DatabaseSchema {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(DB_PATH)) {
    const initial: DatabaseSchema = {
      meetings: INITIAL_MEETINGS,
      calendarEvents: INITIAL_CALENDAR,
      settings: DEFAULT_SETTINGS,
    };
    fs.writeFileSync(DB_PATH, JSON.stringify(initial, null, 2), "utf-8");
    return initial;
  }
  try {
    const raw = fs.readFileSync(DB_PATH, "utf-8");
    const parsed = JSON.parse(raw) as DatabaseSchema;
    // Обновляем ссылку демо-встречи на длинное видео BigBuckBunny для удобной перемотки по таймкодам
    const meetings = (parsed.meetings || INITIAL_MEETINGS).map((m) =>
      m.id === "mtg-demo-1" ? INITIAL_MEETINGS[0] : m
    );
    return {
      meetings,
      calendarEvents: parsed.calendarEvents || INITIAL_CALENDAR,
      // Пустые строки из db.json не перекрывают ключи, добавленные в .env позже первого запуска
      settings: {
        ...DEFAULT_SETTINGS,
        ...Object.fromEntries(
          Object.entries(parsed.settings || {}).filter(([, v]) => v !== "")
        ),
      } as AppSettings,
    };
  } catch {
    return {
      meetings: INITIAL_MEETINGS,
      calendarEvents: INITIAL_CALENDAR,
      settings: DEFAULT_SETTINGS,
    };
  }
}

function saveDb(data: DatabaseSchema) {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  fs.writeFileSync(DB_PATH, JSON.stringify(data, null, 2), "utf-8");
}

export const db = {
  getMeetings(): Meeting[] {
    return ensureDb().meetings.sort(
      (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
    );
  },

  getMeetingById(id: string): Meeting | undefined {
    return ensureDb().meetings.find((m) => m.id === id);
  },

  findActiveMeetingByRoomKey(roomKey: string): Meeting | undefined {
    return ensureDb().meetings.find(
      (m) =>
        m.normalizedRoomKey === roomKey &&
        (m.status === "scheduled" ||
          m.status === "bot_joining" ||
          m.status === "recording" ||
          m.status === "processing")
    );
  },

  saveMeeting(meeting: Meeting): Meeting {
    const data = ensureDb();
    const idx = data.meetings.findIndex((m) => m.id === meeting.id);
    if (idx >= 0) {
      data.meetings[idx] = meeting;
    } else {
      data.meetings.unshift(meeting);
    }
    saveDb(data);
    return meeting;
  },

  updateMeeting(id: string, patch: Partial<Meeting>): Meeting | undefined {
    const data = ensureDb();
    const idx = data.meetings.findIndex((m) => m.id === id);
    if (idx === -1) return undefined;
    data.meetings[idx] = { ...data.meetings[idx], ...patch };
    saveDb(data);
    return data.meetings[idx];
  },

  deleteMeeting(id: string): boolean {
    const data = ensureDb();
    const initialLen = data.meetings.length;
    data.meetings = data.meetings.filter((m) => m.id !== id);
    saveDb(data);
    return data.meetings.length < initialLen;
  },

  getAllActionItems(): (ActionItem & {
    meetingTitle: string;
    meetingDate: string;
    platform: string;
  })[] {
    const meetings = this.getMeetings();
    const items: (ActionItem & {
      meetingTitle: string;
      meetingDate: string;
      platform: string;
    })[] = [];
    for (const m of meetings) {
      for (const item of m.actionItems || []) {
        items.push({
          ...item,
          meetingId: m.id,
          meetingTitle: m.title,
          meetingDate: m.date,
          platform: m.platform,
        });
      }
    }
    return items;
  },

  getCalendarEvents(): CalendarEvent[] {
    return ensureDb().calendarEvents;
  },

  saveCalendarEvent(event: CalendarEvent): CalendarEvent {
    const data = ensureDb();
    const idx = data.calendarEvents.findIndex((e) => e.id === event.id);
    if (idx >= 0) {
      data.calendarEvents[idx] = event;
    } else {
      data.calendarEvents.push(event);
    }
    saveDb(data);
    return event;
  },

  getSettings(): AppSettings {
    return ensureDb().settings;
  },

  updateSettings(patch: Partial<AppSettings>): AppSettings {
    const data = ensureDb();
    data.settings = { ...data.settings, ...patch };
    saveDb(data);
    return data.settings;
  },
};
