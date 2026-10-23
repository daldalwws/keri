import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { answerMeetingQuestion } from "@/lib/ai-pipeline";
import { ChatMessage } from "@/lib/types";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const meeting = db.getMeetingById(id);
  if (!meeting) {
    return NextResponse.json({ error: "Встреча не найдена" }, { status: 404 });
  }

  const { question } = await req.json();
  if (!question || !question.trim()) {
    return NextResponse.json({ error: "Введите вопрос" }, { status: 400 });
  }

  const settings = db.getSettings();
  const userMsg: ChatMessage = {
    id: `msg-${Date.now()}-u`,
    role: "user",
    content: question.trim(),
    createdAt: new Date().toISOString(),
  };

  const { answer, citations } = await answerMeetingQuestion(
    meeting,
    question.trim(),
    settings
  );

  const assistantMsg: ChatMessage = {
    id: `msg-${Date.now()}-a`,
    role: "assistant",
    content: answer,
    createdAt: new Date().toISOString(),
    citations,
  };

  const updatedHistory = [...(meeting.chatHistory || []), userMsg, assistantMsg];
  const updated = db.updateMeeting(id, { chatHistory: updatedHistory });

  return NextResponse.json({
    meeting: updated,
    assistantMessage: assistantMsg,
  });
}
