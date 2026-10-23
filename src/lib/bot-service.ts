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
 * https://zoom.us/j/75052427792?pwd=..., чтобы бот Recall.ai всегда успешно заходил в звонок.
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
  status: "bot_joining" | "recording";
  isLiveRecallBot: boolean;
  message: string;
}

export async function dispatchMeetingBot(
  meetingUrl: string,
  botName: string,
  workerSlot: number,
  settings: AppSettings
): Promise<DispatchBotResponse> {
  const cleanJoinUrl = toCanonicalMeetingUrl(meetingUrl);

  if (settings.recallApiKey) {
    try {
      const region = settings.recallRegion || "us-west-2";
      const res = await fetch(`https://${region}.recall.ai/api/v1/bot/`, {
        method: "POST",
        headers: {
          Authorization: `Token ${settings.recallApiKey.trim()}`,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          meeting_url: cleanJoinUrl,
          bot_name: botName || settings.botName || "Keri Notetaker",
        }),
      });

      if (res.ok) {
        const data = await res.json();
        return {
          botId: data.id,
          status: "bot_joining",
          isLiveRecallBot: true,
          message: `Поток #${workerSlot}: Бот Keri (${data.id.slice(
            0,
            8
          )}) подключился к звонку. Примите его из зала ожидания в Zoom/Meet!`,
        };
      } else {
        const errText = await res.text();
        console.error("Recall.ai API error:", errText);
        throw new Error(`Ошибка Recall.ai (${res.status}): ${errText}`);
      }
    } catch (err) {
      console.error("Failed to dispatch Recall.ai bot:", err);
      throw err;
    }
  }

  return {
    botId: `cloud-bot-slot${workerSlot}-${Date.now()}`,
    status: "recording",
    isLiveRecallBot: false,
    message: `Поток #${workerSlot}: Демо-режим (введите Recall.ai ключ для реального входа).`,
  };
}

/**
 * Проверяет статус бота в Recall.ai, при необходимости дает команду выйти из звонка для финализации MP4,
 * возвращает прямую ссылку на видео и список реальных имен участников звонка!
 */
export async function checkRecallBotStatus(
  botId: string,
  settings: AppSettings,
  forceLeaveAndFinish: boolean = false
): Promise<{
  status: "bot_joining" | "recording" | "done" | "failed";
  videoUrl?: string;
  participants?: string[];
  latestCode?: string;
}> {
  if (!settings.recallApiKey || botId.startsWith("cloud-bot-")) {
    return {
      status: "done",
      videoUrl:
        "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4",
      participants: ["Алексей Смирнов", "Мария Соколова", "Дмитрий Волков"],
    };
  }

  try {
    const region = settings.recallRegion || "us-west-2";
    const headers = {
      Authorization: `Token ${settings.recallApiKey.trim()}`,
      Accept: "application/json",
    };

    let res = await fetch(
      `https://${region}.recall.ai/api/v1/bot/${botId}/`,
      { headers }
    );

    if (res.ok) {
      let data = await res.json();
      let statusChanges = data.status_changes || [];
      let latestCode =
        statusChanges[statusChanges.length - 1]?.code || "joining_call";

      // Если пользователь нажал «Завершить запись», а бот еще сидит в звонке — отправляем команду выйти из звонка
      if (
        forceLeaveAndFinish &&
        latestCode !== "done" &&
        latestCode !== "fatal"
      ) {
        await fetch(
          `https://${region}.recall.ai/api/v1/bot/${botId}/leave_call/`,
          {
            method: "POST",
            headers,
          }
        ).catch(() => {});

        // Ждем пару секунд, чтобы Recall.ai сформировал ссылку на видео
        for (let attempt = 0; attempt < 4; attempt++) {
          await new Promise((r) => setTimeout(r, 2000));
          const pollRes = await fetch(
            `https://${region}.recall.ai/api/v1/bot/${botId}/`,
            { headers }
          );
          if (pollRes.ok) {
            data = await pollRes.json();
            const recUrl =
              data.video_url ||
              data.recordings?.[0]?.media_shortcuts?.video_mixed?.data
                ?.download_url;
            if (recUrl) break;
          }
        }
      }

      const videoUrl =
        data.video_url ||
        data.recordings?.[0]?.media_shortcuts?.video_mixed?.data?.download_url;

      // Собираем реальные имена участников из комнаты Zoom / Meet / Teams
      const rawParticipants: any[] = data.meeting_participants || [];
      let participants = Array.from(
        new Set(
          rawParticipants
            .map((p) => (p?.name || "").trim())
            .filter((name) => name.length > 0)
        )
      );

      // В новой схеме Recall.ai список участников также может быть по ссылке participants_download_url
      const participantsUrl =
        data.recordings?.[0]?.media_shortcuts?.participant_events?.data
          ?.participants_download_url;
      if (participants.length === 0 && participantsUrl) {
        try {
          const pRes = await fetch(participantsUrl);
          if (pRes.ok) {
            const pList = await pRes.json();
            if (Array.isArray(pList)) {
              participants = Array.from(
                new Set(
                  pList
                    .map((p: any) => (p?.name || "").trim())
                    .filter((name: string) => name.length > 0)
                )
              );
            }
          }
        } catch {
          // ignore
        }
      }

      if (latestCode === "done" || videoUrl) {
        return {
          status: "done",
          videoUrl,
          participants: participants.length > 0 ? participants : undefined,
          latestCode,
        };
      }
      if (latestCode === "fatal") {
        return { status: "failed", latestCode };
      }
      if (
        latestCode === "in_call_recording" ||
        latestCode === "in_call_not_recording"
      ) {
        return { status: "recording", participants, latestCode };
      }
      return { status: "bot_joining", participants, latestCode };
    }
  } catch (err) {
    console.error("Error polling Recall bot:", err);
  }

  return { status: "recording" };
}
