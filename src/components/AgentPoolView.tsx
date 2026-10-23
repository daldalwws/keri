"use client";

import React, { useState } from "react";
import { Meeting } from "@/lib/types";
import { PlatformBadge, formatSeconds, getInitials } from "./MeetingWorkspace";
import {
  Radio,
  Users,
  CheckCircle2,
  ArrowRight,
  Loader2,
  Cloud,
  Video,
  Plus,
} from "lucide-react";

interface AgentPoolViewProps {
  meetings: Meeting[];
  onMeetingCreatedOrMerged: (
    meeting: Meeting,
    deduplicated: boolean,
    message?: string
  ) => void;
  onMeetingUpdated: (meeting: Meeting) => void;
  onOpenMeeting: (meetingId: string) => void;
  onRefresh: () => Promise<void>;
}

export default function AgentPoolView({
  meetings,
  onMeetingCreatedOrMerged,
  onMeetingUpdated,
  onOpenMeeting,
  onRefresh,
}: AgentPoolViewProps) {
  const [urlInput, setUrlInput] = useState("");
  const [titleInput, setTitleInput] = useState("");
  const [requesterInput, setRequesterInput] = useState("Алексей Смирнов");
  const [submitting, setSubmitting] = useState(false);
  const [bannerAlert, setBannerAlert] = useState<{
    type: "dedup" | "new" | "parallel";
    text: string;
  } | null>(null);
  const [completingIds, setCompletingIds] = useState<Record<string, boolean>>(
    {}
  );
  const [simulatingParallel, setSimulatingParallel] = useState(false);

  const activeMeetings = meetings.filter(
    (m) =>
      m.status === "bot_joining" ||
      m.status === "recording" ||
      m.status === "processing"
  );
  const completedMeetings = meetings.filter((m) => m.status === "completed");

  const handleQuickDispatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!urlInput.trim() || submitting) return;
    setSubmitting(true);
    setBannerAlert(null);
    try {
      const res = await fetch("/api/meetings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          meetingUrl: urlInput.trim(),
          title: titleInput.trim(),
          requesterName: requesterInput.trim() || "Сотрудник",
        }),
      });
      const data = await res.json();
      if (data.meeting) {
        onMeetingCreatedOrMerged(
          data.meeting,
          Boolean(data.deduplicated),
          data.message
        );
        setBannerAlert({
          type: data.deduplicated ? "dedup" : "new",
          text:
            data.message ||
            (data.deduplicated
              ? "Эта встреча уже записывается — вы подключены к текущему потоку."
              : "Запись запущена в свободном параллельном слоте."),
        });
        if (!data.deduplicated) {
          setUrlInput("");
          setTitleInput("");
        }
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSimulate4Parallel = async () => {
    if (simulatingParallel) return;
    setSimulatingParallel(true);
    setBannerAlert(null);
    try {
      const parallelBatch = [
        {
          meetingUrl: `https://meet.google.com/par-slot-one`,
          title: "Планерка продуктовой команды (Google Meet)",
          requesterName: "Иван Петров",
        },
        {
          meetingUrl: `https://zoom.us/j/8844221100`,
          title: "Собеседование с кандидатом (Zoom)",
          requesterName: "Елена Орлова",
        },
        {
          meetingUrl: `https://teams.microsoft.com/l/meetup-join/parallel-room-3`,
          title: "Обсуждение архитектуры (MS Teams)",
          requesterName: "Дмитрий Волков",
        },
        {
          meetingUrl: `https://meet.google.com/par-slot-four`,
          title: "Встреча с клиентом (Google Meet)",
          requesterName: "Ольга Морозова",
        },
      ];

      await Promise.all(
        parallelBatch.map((item) =>
          fetch("/api/meetings", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(item),
          })
        )
      );

      await onRefresh();
      setBannerAlert({
        type: "parallel",
        text: "Запущены 4 параллельные встречи в отдельных слотах. Все записи идут одновременно и независимо.",
      });
    } finally {
      setSimulatingParallel(false);
    }
  };

  const handleSimulateDuplicateTest = async () => {
    if (simulatingParallel) return;
    setSimulatingParallel(true);
    setBannerAlert(null);
    try {
      const targetUrl1 = "https://meet.google.com/dup-test-room?authuser=0";
      const targetUrl2 = "https://meet.google.com/dup-test-room?pli=1";

      await fetch("/api/meetings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          meetingUrl: targetUrl1,
          title: "Общий синк команды",
          requesterName: "Алексей Смирнов",
        }),
      });

      const secondRes = await fetch("/api/meetings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          meetingUrl: targetUrl2,
          title: "Общий синк команды (повтор)",
          requesterName: "Мария Соколова",
        }),
      });
      const secondData = await secondRes.json();

      await onRefresh();
      setBannerAlert({
        type: "dedup",
        text:
          secondData.message ||
          "Алексей и Мария добавили одну и ту же встречу — второй бот не запущен, идет единая запись.",
      });
    } finally {
      setSimulatingParallel(false);
    }
  };

  const handleCompleteSingle = async (meetingId: string) => {
    setCompletingIds((prev) => ({ ...prev, [meetingId]: true }));
    try {
      const res = await fetch(`/api/meetings/${meetingId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "complete_bot_recording" }),
      });
      const data = await res.json();
      if (data.meeting) {
        onMeetingUpdated(data.meeting);
      }
    } finally {
      setCompletingIds((prev) => ({ ...prev, [meetingId]: false }));
    }
  };

  const handleCompleteAllActive = async () => {
    if (activeMeetings.length === 0) return;
    const mapLoading: Record<string, boolean> = {};
    activeMeetings.forEach((m) => (mapLoading[m.id] = true));
    setCompletingIds(mapLoading);

    try {
      await Promise.allSettled(
        activeMeetings.map((m) =>
          fetch(`/api/meetings/${m.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "complete_bot_recording" }),
          })
        )
      );
      await onRefresh();
    } finally {
      setCompletingIds({});
    }
  };

  return (
    <div className="flex-1 overflow-y-auto p-7 space-y-7">
      {/* МЯГКИЙ ОВАЛЬНЫЙ БЛОК ПОДКЛЮЧЕНИЯ К ВСТРЕЧЕ */}
      <div className="p-7 rounded-[32px] bg-[#FDFBF7] border border-[#E6DFD3] shadow-2xs space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-[#231F1D] tracking-tight">
              Подключить запись встречи
            </h2>
            <p className="text-xs text-[#6E655A] mt-0.5">
              Вставьте ссылку на Google Meet, Zoom или Teams. Поддерживается
              одновременная запись нескольких звонков без дублирования.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleSimulate4Parallel}
              disabled={simulatingParallel}
              className="px-4 py-2 rounded-full text-xs font-medium bg-[#F3EDE2] text-[#423B36] hover:bg-[#E6DEC8] transition cursor-pointer"
            >
              Проверить 4 звонка параллельно
            </button>

            <button
              type="button"
              onClick={handleSimulateDuplicateTest}
              disabled={simulatingParallel}
              className="px-4 py-2 rounded-full text-xs font-medium bg-[#EBF3EE] text-[#355947] hover:bg-[#DCEBE2] transition cursor-pointer"
            >
              Проверить защиту от дублей (2 человека → 1 звонок)
            </button>
          </div>
        </div>

        {bannerAlert && (
          <div className="px-5 py-3.5 rounded-full bg-[#F5EFE6] border border-[#E2D8C7] text-xs text-[#38322E] flex items-center justify-between gap-3">
            <span>{bannerAlert.text}</span>
            <button
              onClick={() => setBannerAlert(null)}
              className="text-xs text-[#C86D51] font-medium hover:underline shrink-0 cursor-pointer"
            >
              Закрыть
            </button>
          </div>
        )}

        <form
          onSubmit={handleQuickDispatch}
          className="grid grid-cols-1 md:grid-cols-12 gap-3"
        >
          <div className="md:col-span-3">
            <input
              type="text"
              placeholder="Ваше имя (напр. Алексей)"
              value={requesterInput}
              onChange={(e) => setRequesterInput(e.target.value)}
              className="w-full px-5 py-3 rounded-full text-xs bg-[#F6F1E7] border border-[#E2D9C8] focus:outline-none focus:border-[#C86D51] text-[#231F1D]"
            />
          </div>

          <div className="md:col-span-4">
            <input
              type="url"
              required
              placeholder="Ссылка на встречу (Meet, Zoom, Teams)..."
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              className="w-full px-5 py-3 rounded-full text-xs bg-[#F6F1E7] border border-[#E2D9C8] focus:outline-none focus:border-[#C86D51] text-[#231F1D]"
            />
          </div>

          <div className="md:col-span-3">
            <input
              type="text"
              placeholder="Название встречи..."
              value={titleInput}
              onChange={(e) => setTitleInput(e.target.value)}
              className="w-full px-5 py-3 rounded-full text-xs bg-[#F6F1E7] border border-[#E2D9C8] focus:outline-none focus:border-[#C86D51] text-[#231F1D]"
            />
          </div>

          <div className="md:col-span-2">
            <button
              type="submit"
              disabled={submitting}
              className="w-full h-full min-h-[40px] inline-flex items-center justify-center gap-1.5 px-5 rounded-full text-xs font-medium bg-[#C86D51] hover:bg-[#B45C40] text-white transition cursor-pointer"
            >
              {submitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <>
                  <Plus className="w-4 h-4" />
                  Подключить
                </>
              )}
            </button>
          </div>
        </form>
      </div>

      {/* СЕКЦИЯ 1: ИДУЩИЕ ПРЯМО СЕЙЧАС ПАРАЛЛЕЛЬНЫЕ ЗАПИСИ */}
      {activeMeetings.length > 0 && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <span className="w-2.5 h-2.5 rounded-full bg-[#C86D51] animate-pulse" />
              <h3 className="text-base font-semibold text-[#231F1D]">
                Идут прямо сейчас ({activeMeetings.length})
              </h3>
            </div>

            {activeMeetings.length > 1 && (
              <button
                onClick={handleCompleteAllActive}
                className="px-5 py-2 rounded-full text-xs font-medium bg-[#231F1D] text-[#FDFBF7] hover:bg-[#38322E] transition cursor-pointer"
              >
                Завершить все записи ({activeMeetings.length})
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {activeMeetings.map((m) => (
              <div
                key={m.id}
                className="p-6 rounded-[30px] bg-[#FDFBF7] border border-[#E2D8C7] shadow-2xs flex flex-col justify-between gap-4"
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="px-3 py-1 rounded-full text-xs font-medium bg-[#F3EDE2] text-[#423B36]">
                        Поток #{m.workerSlot || 1}
                      </span>
                      <PlatformBadge platform={m.platform} />
                    </div>
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-[#F9EDE8] text-[#C86D51]">
                      <Radio className="w-3.5 h-3.5 animate-pulse" />
                      Запись идет
                    </span>
                  </div>

                  <h4 className="text-base font-semibold text-[#231F1D]">
                    {m.title}
                  </h4>

                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs text-[#7A7065] flex items-center gap-1">
                      <Users className="w-3.5 h-3.5 text-[#C86D51]" />
                      Подключены:
                    </span>
                    {(
                      m.requesters || [
                        { name: "Сотрудник", requestedAt: m.date },
                      ]
                    ).map((req, i) => (
                      <span
                        key={i}
                        className="px-3 py-0.5 rounded-full text-xs bg-[#F5EFE6] text-[#423B36] border border-[#E6DFD3]"
                      >
                        {req.name}
                      </span>
                    ))}
                    {(m.deduplicationHits || 0) > 0 && (
                      <span className="px-3 py-0.5 rounded-full text-xs bg-[#EBF3EE] text-[#355947] font-medium">
                        Без дублирования (+{m.deduplicationHits})
                      </span>
                    )}
                  </div>
                </div>

                <div className="pt-3 border-t border-[#EAE3D5] flex items-center justify-between gap-2">
                  <button
                    onClick={() => onOpenMeeting(m.id)}
                    className="text-xs text-[#6E655A] hover:text-[#231F1D] cursor-pointer"
                  >
                    Открыть карточку →
                  </button>

                  <button
                    onClick={() => handleCompleteSingle(m.id)}
                    disabled={completingIds[m.id]}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-full text-xs font-medium bg-[#C86D51] text-white hover:bg-[#B45C40] disabled:opacity-60 transition cursor-pointer"
                  >
                    {completingIds[m.id] ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        Обработка...
                      </>
                    ) : (
                      <>Завершить и открыть разбор</>
                    )}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* СЕКЦИЯ 2: ПРОШЕДШИЕ ВСТРЕЧИ (КАРТОЧКИ С УЧАСТНИКАМИ, ТАЙМКОДАМИ И ЗАДАЧАМИ) */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-base font-semibold text-[#231F1D]">
              Прошедшие встречи ({completedMeetings.length})
            </h3>
            <p className="text-xs text-[#6E655A]">
              Нажмите на встречу, чтобы посмотреть транскрибацию по именам
              участников и перейти в нужный момент видео
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3.5">
          {completedMeetings.map((m) => (
            <div
              key={m.id}
              onClick={() => onOpenMeeting(m.id)}
              className="p-6 rounded-[30px] bg-[#FDFBF7] border border-[#E6DFD3] hover:border-[#C86D51] transition cursor-pointer flex flex-wrap items-center justify-between gap-4 shadow-2xs"
            >
              <div className="space-y-2 max-w-2xl">
                <div className="flex items-center gap-2.5 flex-wrap">
                  <PlatformBadge platform={m.platform} />
                  <span className="text-xs text-[#7A7065]">
                    {new Date(m.date).toLocaleString("ru-RU", {
                      day: "numeric",
                      month: "long",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                  {m.duration > 0 && (
                    <span className="px-2.5 py-0.5 rounded-full text-xs bg-[#F3EDE2] text-[#5C5349] font-mono">
                      {formatSeconds(m.duration)}
                    </span>
                  )}
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs bg-[#F6F1E7] text-[#6E655A]">
                    <Cloud className="w-3 h-3 text-[#C86D51]" />
                    Google Drive (автоочистка 30 дн.)
                  </span>
                </div>

                <h4 className="text-base font-semibold text-[#231F1D]">
                  {m.title}
                </h4>

                <p className="text-xs text-[#5C5349] line-clamp-2 leading-relaxed">
                  {m.summary?.overview}
                </p>

                {/* Овальные пилюли распознанных участников встречи */}
                <div className="flex items-center gap-2 flex-wrap pt-1">
                  {(m.speakers || []).map((spk) => (
                    <span
                      key={spk.id}
                      className="inline-flex items-center gap-1.5 pl-1 pr-3 py-0.5 rounded-full text-xs bg-[#F5EFE6] text-[#38322E] border border-[#E6DFD3]"
                    >
                      <span
                        className="w-5 h-5 rounded-full text-[10px] font-semibold text-white flex items-center justify-center"
                        style={{ backgroundColor: spk.color }}
                      >
                        {getInitials(spk.name)}
                      </span>
                      {spk.name}
                    </span>
                  ))}
                </div>
              </div>

              <div className="flex items-center gap-3">
                <span className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs bg-[#F3EDE2] text-[#423B36] font-medium">
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#4A6B5D]" />
                  {m.actionItems?.length || 0} задач
                </span>

                <span className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-full text-xs font-medium bg-[#231F1D] text-[#FDFBF7] hover:bg-[#C86D51] transition">
                  Смотреть видео и транскрипт
                  <ArrowRight className="w-3.5 h-3.5" />
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
