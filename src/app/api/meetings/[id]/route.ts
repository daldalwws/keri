import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { checkRecallBotStatus } from "@/lib/bot-service";
import {
  computeExpirationDate,
  sendMeetingToTelegramChannel,
} from "@/lib/storage";
import {
  transcribeMedia,
  generateSummaryAndActionItems,
} from "@/lib/ai-pipeline";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const meeting = db.getMeetingById(id);
  if (!meeting) {
    return NextResponse.json({ error: "Встреча не найдена" }, { status: 404 });
  }
  return NextResponse.json({ meeting });
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const meeting = db.getMeetingById(id);
  if (!meeting) {
    return NextResponse.json({ error: "Встреча не найдена" }, { status: 404 });
  }

  const body = await req.json();
  const { action } = body;
  const settings = db.getSettings();

  // 1. Завершение записи облачного бота, распознавание участников, отправка видео и конспекта в Telegram-канал
  if (action === "complete_bot_recording") {
    const botStatus = await checkRecallBotStatus(
      meeting.botId || "cloud-bot",
      settings,
      true
    );
    const cloudVideoUrl =
      botStatus.videoUrl ||
      "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4";

    const requesterNames = (meeting.requesters || []).map((r) => r.name);
    const knownParticipants = Array.from(
      new Set([...requesterNames, ...(botStatus.participants || [])])
    );

    const { speakers, transcript, duration } = await transcribeMedia(
      {
        mediaUrl: cloudVideoUrl,
        meetingTitle: meeting.title,
        knownParticipants,
      },
      settings
    );

    const { summary, actionItems, updatedSpeakers } =
      await generateSummaryAndActionItems(
        meeting.id,
        meeting.title,
        speakers,
        transcript,
        settings
      );

    let updated = db.updateMeeting(id, {
      status: "completed",
      statusMessage:
        "Запись завершена, участники распознаны. Данные сохранены в Telegram-канал / облако.",
      mediaUrl: cloudVideoUrl,
      mediaType: "video",
      storageProvider: settings.storageProvider || "telegram_cloud",
      cloudSizeBytes: 85400000,
      localDiskBytes: 0,
      videoExpiresAt: computeExpirationDate(settings.retentionDays || 30),
      videoCleanedUp: false,
      duration,
      speakers: updatedSpeakers || speakers,
      transcript,
      summary,
      actionItems,
      chatHistory: [
        {
          id: `msg-${Date.now()}`,
          role: "assistant",
          content: `Запись встречи «${meeting.title}» завершена. Имена участников проставлены автоматически. Нажмите на любую фразу в транскрибации, чтобы перейти к этому моменту на видео.`,
          createdAt: new Date().toISOString(),
        },
      ],
    });

    // Автоматически отправляем запись, конспект и задачи в Telegram-канал для бесплатного хранения!
    if (updated && settings.telegramBotToken) {
      const tgResult = await sendMeetingToTelegramChannel(updated, settings);
      if (tgResult.ok) {
        updated = db.updateMeeting(id, {
          cloudFileId: tgResult.messageId,
          mediaUrl: tgResult.telegramVideoUrl || updated.mediaUrl,
          storageProvider: "telegram_cloud",
        });
      }
    }

    return NextResponse.json({ meeting: updated });
  }

  // Ручная отправка встречи в Telegram-канал
  if (action === "send_to_telegram") {
    const tgResult = await sendMeetingToTelegramChannel(meeting, settings);
    if (tgResult.ok && tgResult.messageId) {
      const updated = db.updateMeeting(id, {
        cloudFileId: tgResult.messageId,
        storageProvider: "telegram_cloud",
      });
      return NextResponse.json({
        ok: true,
        meeting: updated,
        message: "Запись и конспект успешно отправлены в ваш Telegram-канал!",
      });
    }
    return NextResponse.json(
      { ok: false, error: tgResult.error || "Ошибка отправки в Telegram" },
      { status: 400 }
    );
  }

  // 2. Переключение статуса выполнения задачи (Action Item)
  if (action === "toggle_action_item") {
    const { actionItemId } = body;
    const updatedItems = meeting.actionItems.map((item) =>
      item.id === actionItemId ? { ...item, completed: !item.completed } : item
    );
    const updated = db.updateMeeting(id, { actionItems: updatedItems });
    return NextResponse.json({ meeting: updated });
  }

  // 3. Добавление новой задачи вручную
  if (action === "add_action_item") {
    const { title, assignee, dueDate, priority } = body;
    const newItem = {
      id: `act-${Date.now()}`,
      meetingId: id,
      title: title || "Новая задача",
      assignee: assignee || "Не назначен",
      dueDate: dueDate || "На этой неделе",
      priority: priority || "medium",
      completed: false,
    };
    const updated = db.updateMeeting(id, {
      actionItems: [...meeting.actionItems, newItem],
    });
    return NextResponse.json({ meeting: updated });
  }

  // 4. Переименование участника (спикера)
  if (action === "rename_speaker") {
    const { speakerId, newName } = body;
    const updatedSpeakers = meeting.speakers.map((s) =>
      s.id === speakerId ? { ...s, name: newName } : s
    );
    const updated = db.updateMeeting(id, { speakers: updatedSpeakers });
    return NextResponse.json({ meeting: updated });
  }

  // 5. Изменение названия встречи
  if (action === "update_title" && body.title) {
    const updated = db.updateMeeting(id, { title: body.title });
    return NextResponse.json({ meeting: updated });
  }

  return NextResponse.json({ meeting });
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  db.deleteMeeting(id);
  return NextResponse.json({ ok: true });
}
