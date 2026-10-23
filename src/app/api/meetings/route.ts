import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import {
  uploadMediaToCloud,
  deleteCloudVideoFile,
  computeExpirationDate,
  sendMeetingToTelegramChannel,
  resolveTelegramChatId,
} from "@/lib/storage";
import {
  transcribeMedia,
  generateSummaryAndActionItems,
} from "@/lib/ai-pipeline";
import {
  detectPlatformFromUrl,
  dispatchMeetingBot,
  normalizeMeetingRoomKey,
  toCanonicalMeetingUrl,
  assignParallelWorkerSlot,
  withRoomDeduplicationLock,
} from "@/lib/bot-service";
import { Meeting, MeetingPlatform } from "@/lib/types";
import { ensureTelegramPollerStarted } from "@/lib/telegram-poller";

ensureTelegramPollerStarted();

async function runAutoRetentionCleanup() {
  const settings = db.getSettings();
  const meetings = db.getMeetings();
  const now = Date.now();

  for (const m of meetings) {
    if (
      !m.videoCleanedUp &&
      m.mediaUrl &&
      m.videoExpiresAt &&
      new Date(m.videoExpiresAt).getTime() <= now
    ) {
      await deleteCloudVideoFile(m, settings);
      db.updateMeeting(m.id, {
        mediaUrl: undefined,
        videoCleanedUp: true,
        cloudSizeBytes: 0,
      });
    }
  }
}

export async function GET() {
  await runAutoRetentionCleanup();
  const meetings = db.getMeetings();
  const actionItems = db.getAllActionItems();
  const activeSessions = meetings.filter(
    (m) =>
      m.status === "bot_joining" ||
      m.status === "recording" ||
      m.status === "processing"
  );
  return NextResponse.json({
    meetings,
    actionItems,
    activeSessionsCount: activeSessions.length,
  });
}

export async function POST(req: NextRequest) {
  try {
    const contentType = req.headers.get("content-type") || "";
    const settings = db.getSettings();

    // Сценарий 1: Загрузка аудио/видео файла ИЛИ записи вкладки браузера
    if (contentType.includes("multipart/form-data")) {
      const formData = await req.formData();
      const file = formData.get("file") as File | null;
      const customTitle = (formData.get("title") as string) || "";
      const requesterName =
        ((formData.get("requesterName") as string) || "").trim() ||
        "Алексей Смирнов";
      const participantsStr =
        ((formData.get("participants") as string) || "").trim();
      const knownParticipants = participantsStr
        ? participantsStr
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
        : [requesterName, "Мария Соколова", "Дмитрий Волков"];

      const sourceType =
        ((formData.get("platform") as string) as MeetingPlatform) || "upload";

      if (!file) {
        return NextResponse.json(
          { error: "Файл не найден в запросе" },
          { status: 400 }
        );
      }

      const meetingId = `mtg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const title =
        customTitle.trim() ||
        file.name.replace(/\.[^/.]+$/, "") ||
        "Запись встречи";

      const arrayBuffer = await file.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);
      const mimeType = file.type || "video/mp4";

      const cloudResult = await uploadMediaToCloud(
        buffer,
        file.name,
        mimeType,
        settings
      );

      const { speakers, transcript, duration } = await transcribeMedia(
        {
          mediaUrl: cloudResult.mediaUrl,
          buffer,
          mimeType,
          fileName: file.name,
          meetingTitle: title,
          knownParticipants,
        },
        settings
      );

      const { summary, actionItems, updatedSpeakers } =
        await generateSummaryAndActionItems(
          meetingId,
          title,
          speakers,
          transcript,
          settings
        );

      const newMeeting: Meeting = {
        id: meetingId,
        title,
        date: new Date().toISOString(),
        duration,
        platform: sourceType,
        status: "completed",
        requesters: [
          {
            name: requesterName,
            requestedAt: new Date().toISOString(),
          },
        ],
        deduplicationHits: 0,
        mediaUrl: cloudResult.mediaUrl,
        cloudFileId: cloudResult.cloudFileId,
        mediaType: mimeType.startsWith("audio/") ? "audio" : "video",
        storageProvider: cloudResult.storageProvider,
        cloudSizeBytes: cloudResult.cloudSizeBytes,
        localDiskBytes: 0,
        videoExpiresAt: cloudResult.videoExpiresAt,
        videoCleanedUp: false,
        speakers: updatedSpeakers || speakers,
        transcript,
        summary,
        actionItems,
        chatHistory: [
          {
            id: `msg-${Date.now()}`,
            role: "assistant",
            content: `Запись «${file.name}» обработана. Участники распознаны, данные отправлены в Telegram-канал / облако (автоудаление видео через ${settings.retentionDays || 30} дн.).`,
            createdAt: new Date().toISOString(),
          },
        ],
        tags: [
          sourceType === "browser_tab" ? "Запись звонка" : "Файл",
          `Хранение ${settings.retentionDays || 30} дн.`,
        ],
      };

      // Если включен Telegram, отправляем также текстовую сводку и задачи в канал
      if (settings.telegramBotToken) {
        await sendMeetingToTelegramChannel(newMeeting, settings).catch(
          () => {}
        );
      }

      db.saveMeeting(newMeeting);
      return NextResponse.json({ meeting: newMeeting, deduplicated: false });
    }

    const body = await req.json();

    if (body.action === "cleanup_expired_videos") {
      await runAutoRetentionCleanup();
      return NextResponse.json({
        meetings: db.getMeetings(),
        message: "Проверка и очистка устаревших видеофайлов завершена.",
      });
    }

    if (body.action === "test_telegram_connection") {
      const resolved = await resolveTelegramChatId(
        body.telegramBotToken || settings.telegramBotToken || "",
        body.telegramChatId || settings.telegramChatId || ""
      );
      if (resolved.ok) {
        // Автоматически сохраняем найденный правильный chatId в настройках
        db.updateSettings({
          storageProvider: "telegram_cloud",
          telegramChatId: resolved.chatId,
        });
        await fetch(
          `https://api.telegram.org/bot${(
            body.telegramBotToken || settings.telegramBotToken
          ).trim()}/sendMessage`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              chat_id: resolved.chatId,
              text: `✅ <b>Keri успешно подключен к каналу/группе «${resolved.chatTitle}»!</b>\nСюда будут автоматически сохраняться видеозаписи встреч, транскрибации и списки задач.`,
              parse_mode: "HTML",
            }),
          }
        ).catch(() => {});
      }
      return NextResponse.json(resolved);
    }

    const { meetingUrl, title, botName, requesterName } = body;

    if (!meetingUrl || !meetingUrl.trim()) {
      return NextResponse.json(
        { error: "Укажите ссылку на встречу (Google Meet, Zoom или Teams)" },
        { status: 400 }
      );
    }

    const cleanRequester = (requesterName || "").trim() || "Алексей Смирнов";
    const canonicalUrl = toCanonicalMeetingUrl(meetingUrl);
    const roomKey = normalizeMeetingRoomKey(canonicalUrl);

    const result = await withRoomDeduplicationLock(roomKey, async () => {
      const existingActive = db.findActiveMeetingByRoomKey(roomKey);

      if (existingActive) {
        // Если старая сессия была создана в демо-режиме до ввода ключа Recall.ai, а теперь ключ есть — запускаем реального бота Recall.ai!
        if (
          existingActive.botId?.startsWith("cloud-bot-") &&
          settings.recallApiKey
        ) {
          const liveBot = await dispatchMeetingBot(
            canonicalUrl,
            botName || settings.botName,
            existingActive.workerSlot || 1,
            settings
          );
          const upgraded = db.updateMeeting(existingActive.id, {
            meetingUrl: canonicalUrl,
            normalizedRoomKey: roomKey,
            botId: liveBot.botId,
            status: liveBot.status,
            statusMessage: liveBot.message,
          });
          return {
            meeting: upgraded || existingActive,
            deduplicated: false,
            message: liveBot.message,
          };
        }

        const currentRequesters = existingActive.requesters || [];
        const alreadyAdded = currentRequesters.some(
          (r) => r.name.toLowerCase() === cleanRequester.toLowerCase()
        );
        const updatedRequesters = alreadyAdded
          ? currentRequesters
          : [
              ...currentRequesters,
              {
                name: cleanRequester,
                requestedAt: new Date().toISOString(),
              },
            ];

        const nextDedupHits = (existingActive.deduplicationHits || 0) + 1;
        const updatedMeeting = db.updateMeeting(existingActive.id, {
          requesters: updatedRequesters,
          deduplicationHits: nextDedupHits,
          statusMessage: `Поток #${existingActive.workerSlot || 1}: Идет единая запись (участники: ${updatedRequesters
            .map((r) => r.name)
            .join(", ")}). Дублирование предотвращено.`,
        });

        return {
          meeting: updatedMeeting || existingActive,
          deduplicated: true,
          message: `Эта встреча (${roomKey}) уже записывается в потоке #${
            existingActive.workerSlot || 1
          }. Второй бот не запущен — «${cleanRequester}» подключен к текущей записи.`,
        };
      }

      const allMeetings = db.getMeetings();
      const workerSlot = assignParallelWorkerSlot(allMeetings);
      const platform = detectPlatformFromUrl(canonicalUrl);
      const meetingId = `mtg-${Date.now()}-s${workerSlot}`;
      const meetingTitle =
        title?.trim() ||
        `Встреча ${
          platform === "google_meet"
            ? "Google Meet"
            : platform === "zoom"
            ? "Zoom"
            : "Microsoft Teams"
        } (${roomKey.split(":")[1] || "Live"})`;

      const botDispatch = await dispatchMeetingBot(
        canonicalUrl,
        botName || settings.botName,
        workerSlot,
        settings
      );

      const newMeeting: Meeting = {
        id: meetingId,
        title: meetingTitle,
        date: new Date().toISOString(),
        duration: 0,
        platform,
        status: botDispatch.status,
        statusMessage: botDispatch.message,
        meetingUrl: canonicalUrl,
        normalizedRoomKey: roomKey,
        botId: botDispatch.botId,
        workerSlot,
        requesters: [
          {
            name: cleanRequester,
            requestedAt: new Date().toISOString(),
          },
        ],
        deduplicationHits: 0,
        mediaType: "video",
        storageProvider: settings.storageProvider || "telegram_cloud",
        localDiskBytes: 0,
        videoExpiresAt: computeExpirationDate(settings.retentionDays || 30),
        videoCleanedUp: false,
        speakers: [],
        transcript: [],
        summary: {
          overview: botDispatch.message,
          keyDecisions: [],
          chapters: [],
          risksOrBlockers: [],
          followUpEmailDraft: "",
        },
        actionItems: [],
        chatHistory: [],
        tags: [
          `Поток #${workerSlot}`,
          `Автоочистка ${settings.retentionDays || 30} дн.`,
        ],
      };

      db.saveMeeting(newMeeting);
      return {
        meeting: newMeeting,
        deduplicated: false,
        message: botDispatch.message,
      };
    });

    return NextResponse.json(result);
  } catch (err: any) {
    console.error("POST /api/meetings error:", err);
    return NextResponse.json(
      { error: err?.message || "Ошибка создания встречи" },
      { status: 500 }
    );
  }
}
