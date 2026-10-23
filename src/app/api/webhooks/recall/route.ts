import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { completeMeetingAndSendToTelegram } from "@/lib/telegram-poller";

export async function POST(req: NextRequest) {
  try {
    const payload = await req.json();
    const botId = payload?.data?.bot_id;
    const statusCode = payload?.data?.status?.code;

    if (!botId) {
      return NextResponse.json({ ok: true });
    }

    const meetings = db.getMeetings();
    const target = meetings.find((m) => m.botId === botId);
    if (!target) {
      return NextResponse.json({ ok: true });
    }

    if (statusCode === "in_call_recording") {
      db.updateMeeting(target.id, {
        status: "recording",
        statusMessage: "Бот записывает встречу...",
      });
    } else if (statusCode === "done") {
      await completeMeetingAndSendToTelegram(target.id);
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("Recall webhook error:", err);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
