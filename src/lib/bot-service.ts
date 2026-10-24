import { AppSettings, Meeting, MeetingPlatform } from "./types";

const inFlightRoomLocks = new Map<string, Promise<any>>();

export function detectPlatformFromUrl(url: string): MeetingPlatform {
  const lower = url.toLowerCase();
  if (lower.includes("zoom.us") || lower.includes("zoom.com")) {
    return "zoom";
  }
  if (
    lower.includes("teams.microsoft.com") ||
    lower.includes("teams.live.com")
  ) {
    return "ms_teams";
  }
  return "google_meet";
}

/**
 * Преобразует любые ссылки Zoom (включая браузерные ссылки организатора вида
 * https://app.zoom.us/wc/75052427792/start?...&pwd=...) в стандартную ссылку входа
 * https://zoom.us/j/75052427792?pwd=..., чтобы бот всегда успешно заходил в звонок.
 */
export function toCanonicalMeetingUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  const withProto = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;

  try {
    const parsed = new URL(withProto);
    const host = parsed.hostname.toLowerCase();
    const pathname = parsed.pathname;

    if (host.includes("zoom.us") || host.includes("zoom.com")) {
      // Ищем 9-11 значный номер конференции Zoom в любом месте пути (/wc/75052427792/start, /j/75052427792 и т.д.)
      const idMatch = pathname.match(/\/(?:j|wc\/join|wc|s)\/(\d{8,13})/i);
      if (idMatch) {
        const meetingNumber = idMatch[1];
        const pwd = parsed.searchParams.get("pwd");
        return pwd
          ? `https://zoom.us/j/${meetingNumber}?pwd=${encodeURIComponent(pwd)}`
          : `https://zoom.us/j/${meetingNumber}`;
      }
    }
    return withProto;
  } catch {
    return withProto;
  }
}

export function normalizeMeetingRoomKey(rawUrl: string): string {
  const canonical = toCanonicalMeetingUrl(rawUrl);

  try {
    const parsed = new URL(canonical);
    const host = parsed.hostname.toLowerCase();
    const pathname = parsed.pathname.replace(/\/+$/, "");

    if (host.includes("meet.google.com")) {
      const match = pathname.match(/\/([a-z0-9]{3}-[a-z0-9]{4}-[a-z0-9]{3})/i);
      const code = match
        ? match[1].toLowerCase()
        : pathname.replace(/^\//, "").toLowerCase();
      return `google_meet:${code}`;
    }

    if (host.includes("zoom.us") || host.includes("zoom.com")) {
      const match = pathname.match(/\/(?:j|wc\/join|wc|s|my)\/([a-zA-Z0-9._-]+)/i);
      const meetingNumber = match
        ? match[1].toLowerCase()
        : pathname.replace(/^\//, "").toLowerCase();
      return `zoom:${meetingNumber}`;
    }

    if (host.includes("teams.microsoft.com") || host.includes("teams.live.com")) {
      const decoded = decodeURIComponent(pathname).toLowerCase();
      return `ms_teams:${decoded}`;
    }

    return `other:${host}${pathname.toLowerCase()}`;
  } catch {
    return `raw:${canonical.toLowerCase().split("?")[0]}`;
  }
}

export function assignParallelWorkerSlot(activeMeetings: Meeting[]): number {
  const usedSlots = new Set(
    activeMeetings
      .filter((m) => m.status === "bot_joining" || m.status === "recording")
      .map((m) => m.workerSlot || 0)
  );
  let slot = 1;
  while (usedSlots.has(slot)) {
    slot++;
  }
  return slot;
}

export async function withRoomDeduplicationLock<T>(
  roomKey: string,
  fn: () => Promise<T>
): Promise<T> {
  const existingPromise = inFlightRoomLocks.get(roomKey);
  if (existingPromise) {
    try {
      await existingPromise;
    } catch {
      // ignore
    }
  }
  const promise = fn();
  inFlightRoomLocks.set(roomKey, promise);
  try {
    return await promise;
  } finally {
    if (inFlightRoomLocks.get(roomKey) === promise) {
      inFlightRoomLocks.delete(roomKey);
    }
  }
}

export interface DispatchBotResponse {
  botId: string;
  status: "bot_joining";
  message: string;
}

export interface AttendeeUtterance {
  speaker_name: string;
  speaker_uuid: string;
  timestamp_ms: number;
  duration_ms: number;
  transcription: { transcript?: string } | null;
}

/**
 * Клиент self-hosted Attendee (https://github.com/attendee-labs/attendee).
 * Без URL и ключа бросает понятную ошибку — никаких демо-ботов и фейковых записей.
 */
function attendeeFetch(settings: AppSettings, path: string, init?: RequestInit) {
  const base = (settings.attendeeApiUrl || "").trim().replace(/\/+$/, "");
  const key = (settings.attendeeApiKey || "").trim();
  if (!base || !key) {
    throw new Error(
      "Attendee не настроен: укажите ATTENDEE_API_URL и ATTENDEE_API_KEY (или в настройках приложения)."
    );
  }
  return fetch(`${base}/api/v1/bots${path}`, {
    ...init,
    headers: {
      Authorization: `Token ${key}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    cache: "no-store",
  });
}

async function attendeeJson<T>(
  settings: AppSettings,
  path: string,
  init?: RequestInit
): Promise<T> {
  const res = await attendeeFetch(settings, path, init);
  if (!res.ok) {
    throw new Error(`Ошибка Attendee ${path || "/"} (${res.status}): ${await res.text()}`);
  }
  return res.json();
}

// Groq Whisper через OpenAI-провайдер Attendee; должна совпадать с OPENAI_MODEL_NAME в deploy/docker-compose.yml
const GROQ_MODEL = "whisper-large-v3-turbo";

/**
 * Deepgram — основной (имена спикеров, точность), Groq — бесплатная замена,
 * когда кредит Deepgram кончился или в настройках выбран Groq.
 */
export function chooseTranscription(
  settings: Pick<AppSettings, "sttProvider" | "groqApiKey">,
  deepgramIsExhausted: boolean
) {
  const groq =
    settings.sttProvider === "groq_whisper" ||
    (deepgramIsExhausted && Boolean(settings.groqApiKey));
  return groq
    ? { openai: { model: GROQ_MODEL } }
    : { deepgram: { language: "multi" } };
}

/** true, если на балансе Deepgram меньше $0.5. Любая ошибка проверки — считаем, что кредит есть. */
async function deepgramExhausted(apiKey: string): Promise<boolean> {
  // ponytail: без ключа в Keri проверить нечего — Attendee ходит в Deepgram со своим ключом
  if (!apiKey) return false;
  try {
    const headers = { Authorization: `Token ${apiKey.trim()}` };
    const projectsRes = await fetch("https://api.deepgram.com/v1/projects", { headers });
    if (!projectsRes.ok) return false;
    const projectId = (await projectsRes.json()).projects?.[0]?.project_id;
    if (!projectId) return false;
    const balRes = await fetch(
      `https://api.deepgram.com/v1/projects/${projectId}/balances`,
      { headers }
    );
    if (!balRes.ok) return false; // у ключа нет прав на биллинг
    const balances: { amount?: number }[] = (await balRes.json()).balances || [];
    return balances.reduce((sum, b) => sum + (b.amount || 0), 0) < 0.5;
  } catch {
    return false;
  }
}

export async function dispatchMeetingBot(
  meetingUrl: string,
  botName: string,
  workerSlot: number,
  settings: AppSettings
): Promise<DispatchBotResponse> {
  const data = await attendeeJson<{ id: string }>(settings, "", {
    method: "POST",
    body: JSON.stringify({
      meeting_url: toCanonicalMeetingUrl(meetingUrl),
      bot_name: botName || settings.botName || "Keri Notetaker",
      // ponytail: 720p — 1080p не тянет 2 OCPU бесплатной ARM-VM в реальном времени
      recording_settings: { format: "mp4", view: "speaker_view", resolution: "720p" },
      transcription_settings: chooseTranscription(
        settings,
        await deepgramExhausted(settings.deepgramApiKey)
      ),
      // Нативный Zoom SDK есть только под x86; web SDK работает на ARM. Нужен OBF-токен (см. deploy/README.md)
      zoom_settings: { sdk: "web" },
    }),
  });

  return {
    botId: data.id,
    status: "bot_joining",
    message: `Поток #${workerSlot}: бот Keri (${data.id.slice(0, 12)}) заходит в звонок. Примите его из зала ожидания в Zoom/Meet/Teams!`,
  };
}

export type BotProgress =
  | "bot_joining"
  | "recording"
  | "processing"
  | "done"
  | "failed";

/** Переводит state/transcription_state Attendee в статус Keri. */
export function mapAttendeeState(
  state: string,
  transcriptionState?: string
): BotProgress {
  if (state === "fatal_error" || state === "data_deleted") return "failed";
  if (state === "ended") {
    return transcriptionState === "in_progress" ? "processing" : "done";
  }
  if (state === "leaving" || state === "post_processing") return "processing";
  if (state.startsWith("joined_")) return "recording";
  return "bot_joining";
}

export async function checkAttendeeBot(
  botId: string,
  settings: AppSettings
): Promise<{ status: BotProgress; state: string }> {
  const data = await attendeeJson<{ state: string; transcription_state?: string }>(
    settings,
    `/${botId}`
  );
  return {
    status: mapAttendeeState(data.state, data.transcription_state),
    state: data.state,
  };
}

/** Просит бота выйти из звонка; запись и транскрипт дособерёт фоновый опрос. */
export async function requestBotLeave(botId: string, settings: AppSettings) {
  const res = await attendeeFetch(settings, `/${botId}/leave`, { method: "POST" });
  // 400 = бот уже вышел/завершён — это не ошибка для нас
  if (!res.ok && res.status !== 400) {
    throw new Error(`Ошибка Attendee leave (${res.status}): ${await res.text()}`);
  }
}

export async function fetchAttendeeResults(botId: string, settings: AppSettings) {
  const [recording, transcript] = await Promise.all([
    attendeeJson<{ url: string | null; start_timestamp_ms?: number | null }>(
      settings,
      `/${botId}/recording`
    ).catch(() => ({ url: null, start_timestamp_ms: null })),
    attendeeJson<AttendeeUtterance[]>(settings, `/${botId}/transcript`),
  ]);
  return {
    recordingUrl: recording.url || undefined,
    recordingStartMs: recording.start_timestamp_ms ?? undefined,
    transcript,
  };
}
