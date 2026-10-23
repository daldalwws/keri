import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { detectPlatformFromUrl } from "@/lib/bot-service";

export async function GET() {
  const events = db.getCalendarEvents();
  return NextResponse.json({ events });
}

export async function POST(req: NextRequest) {
  const body = await req.json();
  const { action } = body;

  if (action === "toggle_auto_join") {
    const events = db.getCalendarEvents();
    const target = events.find((e) => e.id === body.eventId);
    if (!target) {
      return NextResponse.json({ error: "Событие не найдено" }, { status: 404 });
    }
    const nextAutoJoin = !target.autoJoinBot;
    const updated = db.saveCalendarEvent({
      ...target,
      autoJoinBot: nextAutoJoin,
      botStatus: nextAutoJoin ? "scheduled" : "skipped",
    });
    return NextResponse.json({ event: updated, events: db.getCalendarEvents() });
  }

  if (action === "add_event") {
    const platform = detectPlatformFromUrl(body.meetingUrl || "");
    const validPlatform =
      platform === "zoom" || platform === "ms_teams" ? platform : "google_meet";
    const newEvent = db.saveCalendarEvent({
      id: `cal-${Date.now()}`,
      title: body.title || "Запланированный звонок",
      startTime: body.startTime || new Date(Date.now() + 3600000).toISOString(),
      endTime: body.endTime || new Date(Date.now() + 7200000).toISOString(),
      platform: validPlatform,
      meetingUrl: body.meetingUrl || "https://meet.google.com/new-call",
      participants: body.participants || ["me@company.com"],
      autoJoinBot: true,
      botStatus: "scheduled",
    });
    return NextResponse.json({
      event: newEvent,
      events: db.getCalendarEvents(),
    });
  }

  return NextResponse.json({ events: db.getCalendarEvents() });
}
