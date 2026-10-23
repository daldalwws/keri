import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { sendMeetingToTelegramChannel } from "@/lib/storage";
import { finishMeetingRecording } from "@/lib/telegram-poller";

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

  // 1. Остановка бота: он выходит из звонка, фоновый опрос дособерёт запись и отправит в Telegram
  if (action === "complete_bot_recording") {
    try {
      const updated = await finishMeetingRecording(id);
      return NextResponse.json({ meeting: updated });
    } catch (err: any) {
      return NextResponse.json(
        { error: err?.message || "Не удалось остановить бота" },
        { status: 502 }
      );
    }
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
