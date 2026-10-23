"use client";

import React, { useState } from "react";
import { Meeting } from "@/lib/types";
import { PlatformBadge, formatSeconds, getInitials } from "./MeetingWorkspace";
import {
  CheckCircle2,
  ArrowRight,
  Loader2,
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
    <div className="flex-1 overflow-y-auto">
     <div className="max-w-[728px] mx-auto px-6 py-12 space-y-14">
      {/* Подключение к встрече */}
      <div className="space-y-6">
        <div>
          <h2 className="text-[42px] leading-[1.08] font-medium text-ink">
            Подключить запись встречи
          </h2>
          <p className="text-base text-muted mt-3 max-w-xl">
            Вставьте ссылку на Google Meet, Zoom или Teams — бот зайдёт сам.
            Если коллега пришлёт ту же ссылку, второй бот не появится.
          </p>
        </div>

        {bannerAlert && (
          <div className="px-5 py-3.5 rounded-md bg-accent-wash text-xs text-ink flex items-center justify-between gap-3">
            <span>{bannerAlert.text}</span>
            <button
              onClick={() => setBannerAlert(null)}
              className="text-xs text-accent-strong font-medium hover:underline shrink-0 cursor-pointer"
            >
              Закрыть
            </button>
          </div>
        )}

        <form onSubmit={handleQuickDispatch} className="space-y-5">
          <input
            type="url"
            required
            placeholder="https://meet.google.com/…"
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            className="w-full bg-transparent border-0 border-b border-line-strong focus:border-ink focus:outline-none text-ink placeholder:text-faint transition py-3 text-xl font-serif"
          />
          <div className="flex flex-wrap items-end gap-5">
            <input
              type="text"
              placeholder="Ваше имя"
              value={requesterInput}
              onChange={(e) => setRequesterInput(e.target.value)}
              className="w-full bg-transparent border-0 border-b border-line-strong focus:border-ink focus:outline-none text-ink placeholder:text-faint transition flex-1 min-w-40 py-2 text-sm"
            />
            <input
              type="text"
              placeholder="Название встречи"
              value={titleInput}
              onChange={(e) => setTitleInput(e.target.value)}
              className="w-full bg-transparent border-0 border-b border-line-strong focus:border-ink focus:outline-none text-ink placeholder:text-faint transition flex-[2] min-w-48 py-2 text-sm"
            />
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center justify-center gap-1.5 h-10 px-5 rounded-full text-sm bg-ink-strong hover:bg-black text-white transition cursor-pointer disabled:opacity-60"
            >
              {submitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                "Подключить бота"
              )}
            </button>
          </div>
        </form>

        <div className="flex flex-wrap gap-x-5 gap-y-2 text-[13px] text-faint">
          <button
            type="button"
            onClick={handleSimulate4Parallel}
            disabled={simulatingParallel}
            className="underline decoration-line-strong underline-offset-4 hover:text-ink hover:decoration-ink transition cursor-pointer"
          >
            Проверить 4 звонка параллельно
          </button>
          <button
            type="button"
            onClick={handleSimulateDuplicateTest}
            disabled={simulatingParallel}
            className="underline decoration-line-strong underline-offset-4 hover:text-ink hover:decoration-ink transition cursor-pointer"
          >
            Проверить защиту от дублей
          </button>
        </div>
      </div>

      {/* СЕКЦИЯ 1: ИДУЩИЕ ПРЯМО СЕЙЧАС ПАРАЛЛЕЛЬНЫЕ ЗАПИСИ */}
      {activeMeetings.length > 0 && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <span className="w-2 h-2 rounded-full bg-accent animate-pulse" />
              <h3 className="text-2xl text-ink">
                Идут прямо сейчас ({activeMeetings.length})
              </h3>
            </div>

            {activeMeetings.length > 1 && (
              <button
                onClick={handleCompleteAllActive}
                className="px-4 py-2 rounded-full text-sm border border-ink text-ink hover:bg-ink hover:text-paper transition cursor-pointer"
              >
                Завершить все записи ({activeMeetings.length})
              </button>
            )}
          </div>

          <div className="border-t border-line">
            {activeMeetings.map((m) => {
              const people = m.requesters || [{ name: "Сотрудник", requestedAt: m.date }];
              return (
                <article
                  key={m.id}
                  className="py-5 border-b border-line flex flex-wrap items-center gap-x-6 gap-y-3 animate-rise"
                >
                  <div className="flex-1 min-w-64 space-y-1.5">
                    <div className="flex items-center gap-3 text-[13px] text-faint">
                      <span className="inline-flex items-center gap-1.5 text-accent">
                        <span className="w-1.5 h-1.5 rounded-full bg-accent animate-pulse" />
                        Запись идёт
                      </span>
                      <PlatformBadge platform={m.platform} />
                      <span>Поток {m.workerSlot || 1}</span>
                    </div>
                    <h4 className="text-lg font-bold text-ink">{m.title}</h4>
                    <p className="text-[13px] text-muted">
                      {people.map((r) => r.name).join(", ")}
                      {(m.deduplicationHits || 0) > 0 && (
                        <span className="text-accent-strong">
                          {" "}— повторных ссылок: {m.deduplicationHits}, второй бот не запущен
                        </span>
                      )}
                    </p>
                  </div>

                  <div className="flex items-center gap-4">
                    <button
                      onClick={() => onOpenMeeting(m.id)}
                      className="text-sm text-muted hover:text-ink transition cursor-pointer"
                    >
                      Открыть
                    </button>
                    <button
                      onClick={() => handleCompleteSingle(m.id)}
                      disabled={completingIds[m.id]}
                      className="inline-flex items-center gap-2 h-9 px-4 rounded-full text-sm bg-ink-strong text-white hover:bg-black disabled:opacity-60 transition cursor-pointer"
                    >
                      {completingIds[m.id] ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          Обрабатываем
                        </>
                      ) : (
                        "Завершить запись"
                      )}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      )}

      {/* Лента прошедших встреч — как лента статей Medium: без карточек, разделители-волоски */}
      <section>
        <div className="flex items-baseline justify-between gap-4 pb-4 border-b border-line">
          <h3 className="text-2xl text-ink">Прошедшие встречи</h3>
          <span className="text-sm text-faint tabular-nums">
            {completedMeetings.length}
          </span>
        </div>

        {completedMeetings.length === 0 && (
          <p className="py-10 text-sm text-muted">
            Здесь появятся записи после первой встречи. Вставьте ссылку выше —
            бот зайдёт сам.
          </p>
        )}

        {completedMeetings.map((m) => {
          const speakers = m.speakers || [];
          return (
            <article
              key={m.id}
              onClick={() => onOpenMeeting(m.id)}
              className="group py-7 border-b border-line cursor-pointer"
            >
              <div className="flex items-center gap-2 text-[13px] text-ink">
                <span className="flex -space-x-1.5">
                  {speakers.slice(0, 3).map((spk) => (
                    <span
                      key={spk.id}
                      className="w-5 h-5 rounded-full ring-2 ring-paper text-[9px] font-semibold text-white flex items-center justify-center"
                      style={{ backgroundColor: spk.color }}
                    >
                      {getInitials(spk.name)}
                    </span>
                  ))}
                </span>
                <span className="truncate">
                  {speakers.slice(0, 2).map((s) => s.name).join(", ")}
                  {speakers.length > 2 && (
                    <span className="text-muted"> и ещё {speakers.length - 2}</span>
                  )}
                </span>
              </div>

              <h4 className="mt-3 text-[22px] leading-[1.25] font-bold text-ink group-hover:text-ink-strong">
                {m.title}
              </h4>
              <p className="mt-2 text-[15px] leading-relaxed text-muted line-clamp-2 max-w-2xl">
                {m.summary?.overview}
              </p>

              <div className="mt-4 flex items-center gap-4 text-[13px] text-faint">
                <PlatformBadge platform={m.platform} />
                <time dateTime={m.date}>
                  {new Date(m.date).toLocaleDateString("ru-RU", {
                    day: "numeric",
                    month: "short",
                  })}
                </time>
                {m.duration > 0 && (
                  <span className="tabular-nums">{formatSeconds(m.duration)}</span>
                )}
                <span className="inline-flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {m.actionItems?.length || 0}
                </span>
                <ArrowRight className="ml-auto w-4 h-4 text-ink opacity-0 -translate-x-1 transition group-hover:opacity-100 group-hover:translate-x-0" />
              </div>
            </article>
          );
        })}
      </section>
     </div>
    </div>
  );
}
