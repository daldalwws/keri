"use client";

import React, { useState, useEffect } from "react";
import { Meeting, CalendarEvent } from "@/lib/types";
import MeetingWorkspace, {
  PlatformBadge,
  formatSeconds,
} from "@/components/MeetingWorkspace";
import ActionModals from "@/components/ActionModals";
import SettingsView from "@/components/SettingsView";
import AgentPoolView from "@/components/AgentPoolView";
import {
  Upload,
  MonitorPlay,
  Video,
  ListTodo,
  Calendar,
  Settings,
  Search,
  CheckCircle2,
  Circle,
  Cloud,
  Plus,
  Clock,
  Radio,
  ArrowUpRight,
  Layers,
} from "lucide-react";

export default function HomePage() {
  const [navSection, setNavSection] = useState<
    "agent_pool" | "meetings" | "actions" | "calendar" | "settings"
  >("agent_pool");
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [selectedMeetingId, setSelectedMeetingId] = useState<string | null>(
    null
  );
  const [calendarEvents, setCalendarEvents] = useState<CalendarEvent[]>([]);
  const [modalMode, setModalMode] = useState<
    "bot" | "upload" | "recorder" | null
  >(null);
  const [dedupToast, setDedupToast] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [platformFilter, setPlatformFilter] = useState<string>("all");
  const [actionFilter, setActionFilter] = useState<
    "all" | "open" | "completed"
  >("all");

  const [calTitle, setCalTitle] = useState("");
  const [calUrl, setCalUrl] = useState("");

  const loadData = async () => {
    const [mRes, cRes] = await Promise.all([
      fetch("/api/meetings"),
      fetch("/api/calendar"),
    ]);
    const mData = await mRes.json();
    const cData = await cRes.json();
    const loadedMeetings: Meeting[] = mData.meetings || [];
    setMeetings(loadedMeetings);
    if (loadedMeetings.length > 0 && !selectedMeetingId) {
      setSelectedMeetingId(loadedMeetings[0].id);
    }
    setCalendarEvents(cData.events || []);
  };

  useEffect(() => {
    loadData();
  }, []);

  const selectedMeeting =
    meetings.find((m) => m.id === selectedMeetingId) || meetings[0] || null;

  const activeSessionsCount = meetings.filter(
    (m) =>
      m.status === "bot_joining" ||
      m.status === "recording" ||
      m.status === "processing"
  ).length;

  const handleMeetingCreatedOrMerged = (
    meeting: Meeting,
    deduplicated?: boolean,
    message?: string
  ) => {
    setMeetings((prev) => {
      const exists = prev.some((m) => m.id === meeting.id);
      if (exists) {
        return prev.map((m) => (m.id === meeting.id ? meeting : m));
      }
      return [meeting, ...prev];
    });
    setSelectedMeetingId(meeting.id);

    if (deduplicated && message) {
      setDedupToast(message);
      setTimeout(() => setDedupToast(null), 6000);
    }
  };

  const handleMeetingUpdated = (updated: Meeting) => {
    setMeetings((prev) =>
      prev.map((m) => (m.id === updated.id ? updated : m))
    );
  };

  const handleMeetingDeleted = (deletedId: string) => {
    setMeetings((prev) => {
      const rem = prev.filter((m) => m.id !== deletedId);
      if (selectedMeetingId === deletedId) {
        setSelectedMeetingId(rem[0]?.id || null);
      }
      return rem;
    });
  };

  const handleToggleGlobalActionItem = async (
    meetingId: string,
    actionItemId: string
  ) => {
    const res = await fetch(`/api/meetings/${meetingId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "toggle_action_item", actionItemId }),
    });
    const data = await res.json();
    if (data.meeting) {
      handleMeetingUpdated(data.meeting);
    }
  };

  const handleToggleCalendarAutoJoin = async (eventId: string) => {
    const res = await fetch("/api/calendar", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "toggle_auto_join", eventId }),
    });
    const data = await res.json();
    if (data.events) setCalendarEvents(data.events);
  };

  const handleAddCalendarEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!calTitle.trim() || !calUrl.trim()) return;
    const res = await fetch("/api/calendar", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "add_event",
        title: calTitle.trim(),
        meetingUrl: calUrl.trim(),
      }),
    });
    const data = await res.json();
    if (data.events) {
      setCalendarEvents(data.events);
      setCalTitle("");
      setCalUrl("");
    }
  };

  const handleDispatchFromCalendar = async (ev: CalendarEvent) => {
    const res = await fetch("/api/meetings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        meetingUrl: ev.meetingUrl,
        title: ev.title,
        requesterName: "Расписание",
      }),
    });
    const data = await res.json();
    if (data.meeting) {
      handleMeetingCreatedOrMerged(
        data.meeting,
        Boolean(data.deduplicated),
        data.message
      );
      setNavSection("agent_pool");
    }
  };

  const allActionItems = meetings.flatMap((m) =>
    (m.actionItems || []).map((item) => ({
      ...item,
      meetingTitle: m.title,
      meetingDate: m.date,
      platform: m.platform,
    }))
  );

  const filteredActionItems = allActionItems.filter((item) => {
    if (actionFilter === "open") return !item.completed;
    if (actionFilter === "completed") return item.completed;
    return true;
  });

  const filteredMeetings = meetings.filter((m) => {
    if (platformFilter !== "all" && m.platform !== platformFilter) return false;
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      m.title.toLowerCase().includes(q) ||
      m.summary?.overview?.toLowerCase().includes(q) ||
      m.transcript?.some((t) => t.text.toLowerCase().includes(q))
    );
  });

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#F7F3EC] text-[#231F1D]">
      {/* ТЕПЛЫЙ МИНИМАЛИСТИЧНЫЙ САЙДБАР С ОВАЛЬНЫМИ ЭЛЕМЕНТАМИ */}
      <aside className="w-72 bg-[#F2ECE1] border-r border-[#E4DDD0] flex flex-col justify-between p-5 shrink-0">
        <div className="space-y-6">
          {/* Название сервиса */}
          <div className="flex items-center gap-3 px-2">
            <div className="w-9 h-9 rounded-full bg-[#C86D51] flex items-center justify-center text-white font-semibold text-sm">
              K
            </div>
            <div>
              <span className="text-base font-semibold text-[#231F1D] tracking-tight block">
                Keri
              </span>
              <span className="text-xs text-[#7A7065] block">
                Записи и конспекты встреч
              </span>
            </div>
          </div>

          {/* Кнопки добавления встречи и загрузки файла (овальные формы) */}
          <div className="space-y-2">
            <button
              onClick={() => setModalMode("bot")}
              className="w-full flex items-center justify-center gap-2 px-5 py-3 rounded-full text-xs font-medium bg-[#C86D51] hover:bg-[#B45C40] text-white transition shadow-2xs cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Подключить к встрече
            </button>

            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={() => setModalMode("upload")}
                className="flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-full text-xs font-medium bg-[#FDFBF7] hover:bg-[#EAE2D3] text-[#423B36] border border-[#E2D9C8] transition cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5 text-[#C86D51]" />
                Файл
              </button>
              <button
                onClick={() => setModalMode("recorder")}
                className="flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-full text-xs font-medium bg-[#FDFBF7] hover:bg-[#EAE2D3] text-[#423B36] border border-[#E2D9C8] transition cursor-pointer"
              >
                <MonitorPlay className="w-3.5 h-3.5 text-[#4A6B5D]" />
                С экрана
              </button>
            </div>
          </div>

          {/* Навигация (овальные пилюли) */}
          <nav className="space-y-1.5">
            <button
              onClick={() => setNavSection("agent_pool")}
              className={`w-full flex items-center justify-between px-4 py-3 rounded-full text-xs font-medium transition cursor-pointer ${
                navSection === "agent_pool"
                  ? "bg-[#231F1D] text-[#FDFBF7]"
                  : "text-[#5C5349] hover:bg-[#E8E0D2]"
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Layers className="w-4 h-4" />
                Обзор и история встреч
              </span>
              {activeSessionsCount > 0 ? (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] bg-[#C86D51] text-white font-medium">
                  <Radio className="w-3 h-3 animate-pulse" />
                  {activeSessionsCount}
                </span>
              ) : (
                <span className="px-2.5 py-0.5 rounded-full text-[11px] bg-[#EAE2D3] text-[#5C5349]">
                  {meetings.length}
                </span>
              )}
            </button>

            <button
              onClick={() => setNavSection("meetings")}
              className={`w-full flex items-center justify-between px-4 py-3 rounded-full text-xs font-medium transition cursor-pointer ${
                navSection === "meetings"
                  ? "bg-[#231F1D] text-[#FDFBF7]"
                  : "text-[#5C5349] hover:bg-[#E8E0D2]"
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Video className="w-4 h-4" />
                Видео и транскрибация
              </span>
              <span className="px-2.5 py-0.5 rounded-full text-[11px] bg-[#EAE2D3] text-[#5C5349]">
                {meetings.length}
              </span>
            </button>

            <button
              onClick={() => setNavSection("actions")}
              className={`w-full flex items-center justify-between px-4 py-3 rounded-full text-xs font-medium transition cursor-pointer ${
                navSection === "actions"
                  ? "bg-[#231F1D] text-[#FDFBF7]"
                  : "text-[#5C5349] hover:bg-[#E8E0D2]"
              }`}
            >
              <span className="flex items-center gap-2.5">
                <ListTodo className="w-4 h-4" />
                Задачи по встречам
              </span>
              <span className="px-2.5 py-0.5 rounded-full text-[11px] bg-[#EAE2D3] text-[#5C5349]">
                {allActionItems.filter((a) => !a.completed).length}
              </span>
            </button>

            <button
              onClick={() => setNavSection("calendar")}
              className={`w-full flex items-center justify-between px-4 py-3 rounded-full text-xs font-medium transition cursor-pointer ${
                navSection === "calendar"
                  ? "bg-[#231F1D] text-[#FDFBF7]"
                  : "text-[#5C5349] hover:bg-[#E8E0D2]"
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Calendar className="w-4 h-4" />
                Расписание звонков
              </span>
              <span className="px-2.5 py-0.5 rounded-full text-[11px] bg-[#EAE2D3] text-[#5C5349]">
                {calendarEvents.length}
              </span>
            </button>

            <button
              onClick={() => setNavSection("settings")}
              className={`w-full flex items-center justify-between px-4 py-3 rounded-full text-xs font-medium transition cursor-pointer ${
                navSection === "settings"
                  ? "bg-[#231F1D] text-[#FDFBF7]"
                  : "text-[#5C5349] hover:bg-[#E8E0D2]"
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Settings className="w-4 h-4" />
                Хранилище и параметры
              </span>
            </button>
          </nav>
        </div>

        {/* Информация о хранилище Google Drive и 30-дневной автоочистке */}
        <div
          onClick={() => setNavSection("settings")}
          className="p-4 rounded-[26px] bg-[#FDFBF7] border border-[#E2D9C8] space-y-2 cursor-pointer hover:border-[#C86D51] transition"
        >
          <div className="flex items-center justify-between text-xs">
            <span className="text-[#5C5349] flex items-center gap-1.5 font-medium">
              <Cloud className="w-3.5 h-3.5 text-[#C86D51]" />
              Google Drive / Облако
            </span>
            <span className="text-[11px] font-semibold text-[#4A6B5D]">
              50–100 ГБ
            </span>
          </div>
          <p className="text-[11px] text-[#7A7065] leading-snug">
            Видео автоматически стираются через 30 дней. На компьютере занято 0
            МБ.
          </p>
        </div>
      </aside>

      {/* ОСНОВНАЯ ЧАСТЬ */}
      <main className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {dedupToast && (
          <div className="mx-7 mt-4 px-5 py-3.5 rounded-full bg-[#EBF3EE] text-[#355947] border border-[#D3E4DA] flex items-center justify-between text-xs">
            <span>{dedupToast}</span>
            <button
              onClick={() => setDedupToast(null)}
              className="underline font-medium cursor-pointer"
            >
              Закрыть
            </button>
          </div>
        )}

        {/* РАЗДЕЛ 0: ОБЗОР И ИСТОРИЯ ВСТРЕЧ */}
        {navSection === "agent_pool" && (
          <AgentPoolView
            meetings={meetings}
            onMeetingCreatedOrMerged={handleMeetingCreatedOrMerged}
            onMeetingUpdated={handleMeetingUpdated}
            onOpenMeeting={(id) => {
              setSelectedMeetingId(id);
              setNavSection("meetings");
            }}
            onRefresh={loadData}
          />
        )}

        {/* РАЗДЕЛ 1: ВИДЕО И ТРАНСКРИБАЦИЯ (СПИСОК + ПЛЕЕР С ПЕРЕМОТКОЙ ПО КЛИКУ НА ТЕКСТ) */}
        {navSection === "meetings" && (
          <div className="flex-1 flex min-h-0 p-5 gap-5">
            <div className="w-84 flex flex-col bg-[#FDFBF7] rounded-[32px] border border-[#E6DFD3] overflow-hidden shrink-0">
              <div className="p-4 border-b border-[#EAE3D5] space-y-3">
                <div className="relative">
                  <Search className="w-4 h-4 text-[#857B70] absolute left-3.5 top-2.5" />
                  <input
                    type="text"
                    placeholder="Поиск по встречам..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="w-full pl-9 pr-4 py-2 rounded-full text-xs bg-[#F6F1E7] border border-[#E2D9C8] focus:outline-none focus:border-[#C86D51]"
                  />
                </div>

                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                  {[
                    { id: "all", label: "Все" },
                    { id: "google_meet", label: "Meet" },
                    { id: "zoom", label: "Zoom" },
                    { id: "ms_teams", label: "Teams" },
                    { id: "upload", label: "Файлы" },
                  ].map((f) => (
                    <button
                      key={f.id}
                      onClick={() => setPlatformFilter(f.id)}
                      className={`px-3 py-1 rounded-full text-[11px] font-medium transition cursor-pointer shrink-0 ${
                        platformFilter === f.id
                          ? "bg-[#231F1D] text-white"
                          : "bg-[#F3EDE2] text-[#5C5349] hover:bg-[#E6DEC8]"
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex-1 overflow-y-auto divide-y divide-[#F0E9DC]">
                {filteredMeetings.map((m) => {
                  const isSelected = selectedMeeting?.id === m.id;
                  const isLive =
                    m.status === "bot_joining" || m.status === "recording";

                  return (
                    <div
                      key={m.id}
                      onClick={() => setSelectedMeetingId(m.id)}
                      className={`p-5 cursor-pointer transition ${
                        isSelected
                          ? "bg-[#F6EFE4]"
                          : "hover:bg-[#FAF6EE]"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-2">
                        <PlatformBadge platform={m.platform} />
                        {isLive ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#C86D51]">
                            <Radio className="w-3 h-3 animate-pulse" />
                            Запись
                          </span>
                        ) : (
                          <span className="text-[11px] text-[#857B70]">
                            {new Date(m.date).toLocaleDateString("ru-RU", {
                              day: "numeric",
                              month: "short",
                            })}
                          </span>
                        )}
                      </div>

                      <h3 className="text-sm font-semibold text-[#231F1D] line-clamp-2 mb-1">
                        {m.title}
                      </h3>

                      <p className="text-xs text-[#6E655A] line-clamp-2 mb-2.5">
                        {m.summary?.overview}
                      </p>

                      <div className="flex items-center justify-between text-[11px] text-[#7A7065]">
                        <span>
                          Участников: {m.speakers?.length || 1} • Задач:{" "}
                          {m.actionItems?.length || 0}
                        </span>
                        {m.duration > 0 && (
                          <span className="font-mono">
                            {formatSeconds(m.duration)}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="flex-1 min-w-0">
              {selectedMeeting ? (
                <MeetingWorkspace
                  meeting={selectedMeeting}
                  onMeetingUpdated={handleMeetingUpdated}
                  onMeetingDeleted={handleMeetingDeleted}
                />
              ) : (
                <div className="h-full bg-[#FDFBF7] rounded-[32px] border border-[#E6DFD3] flex flex-col items-center justify-center p-8 text-center">
                  <Video className="w-9 h-9 text-[#B8AEA0] mb-2" />
                  <p className="text-sm font-semibold text-[#231F1D]">
                    Выберите встречу из списка слева
                  </p>
                </div>
              )}
            </div>
          </div>
        )}

        {/* РАЗДЕЛ 2: ЗАДАЧИ СО ВСЕХ ВСТРЕЧ */}
        {navSection === "actions" && (
          <div className="flex-1 overflow-y-auto p-7 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h1 className="text-xl font-semibold text-[#231F1D]">
                  Задачи по итогам встреч
                </h1>
                <p className="text-xs text-[#6E655A] mt-0.5">
                  Собранные договоренности со всех звонков с переходом к моменту
                  обсуждения
                </p>
              </div>

              <div className="flex items-center gap-1.5 bg-[#FDFBF7] p-1.5 rounded-full border border-[#E6DFD3]">
                {[
                  { id: "all", label: `Все (${allActionItems.length})` },
                  {
                    id: "open",
                    label: `В работе (${
                      allActionItems.filter((a) => !a.completed).length
                    })`,
                  },
                  {
                    id: "completed",
                    label: `Выполнено (${
                      allActionItems.filter((a) => a.completed).length
                    })`,
                  },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    onClick={() =>
                      setActionFilter(
                        tab.id as "all" | "open" | "completed"
                      )
                    }
                    className={`px-4 py-1.5 rounded-full text-xs font-medium transition cursor-pointer ${
                      actionFilter === tab.id
                        ? "bg-[#231F1D] text-white"
                        : "text-[#5C5349] hover:bg-[#F3EDE2]"
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-3 max-w-4xl">
              {filteredActionItems.map((item) => (
                <div
                  key={item.id}
                  className="p-5 rounded-[28px] bg-[#FDFBF7] border border-[#E6DFD3] flex items-start justify-between gap-4"
                >
                  <div className="flex items-start gap-3.5">
                    <button
                      onClick={() =>
                        handleToggleGlobalActionItem(item.meetingId, item.id)
                      }
                      className="mt-0.5 cursor-pointer"
                    >
                      {item.completed ? (
                        <CheckCircle2 className="w-5 h-5 text-[#4A6B5D]" />
                      ) : (
                        <Circle className="w-5 h-5 text-[#9E9386] hover:text-[#C86D51]" />
                      )}
                    </button>
                    <div>
                      <p
                        className={`text-sm font-semibold ${
                          item.completed
                            ? "line-through text-[#9E9386]"
                            : "text-[#231F1D]"
                        }`}
                      >
                        {item.title}
                      </p>
                      <div className="flex flex-wrap items-center gap-2 mt-2 text-xs">
                        <span className="px-3 py-1 rounded-full bg-[#F3EDE2] text-[#423B36] font-medium">
                          {item.assignee}
                        </span>
                        {item.dueDate && (
                          <span className="px-3 py-1 rounded-full bg-[#FAF6EE] text-[#6E655A]">
                            Срок: {item.dueDate}
                          </span>
                        )}
                        <button
                          onClick={() => {
                            setSelectedMeetingId(item.meetingId);
                            setNavSection("meetings");
                          }}
                          className="inline-flex items-center gap-1 text-[#C86D51] hover:underline font-medium cursor-pointer ml-1"
                        >
                          {item.meetingTitle}
                          <ArrowUpRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* РАЗДЕЛ 3: РАСПИСАНИЕ ЗВОНКОВ */}
        {navSection === "calendar" && (
          <div className="flex-1 overflow-y-auto p-7 space-y-6">
            <div>
              <h1 className="text-xl font-semibold text-[#231F1D]">
                Расписание предстоящих встреч
              </h1>
              <p className="text-xs text-[#6E655A] mt-0.5">
                Автоматическое подключение к запланированным звонкам Google
                Meet, Zoom и Teams
              </p>
            </div>

            <form
              onSubmit={handleAddCalendarEvent}
              className="max-w-4xl p-3 rounded-full bg-[#FDFBF7] border border-[#E6DFD3] flex flex-wrap items-center gap-2.5"
            >
              <input
                type="text"
                placeholder="Название предстоящей встречи..."
                value={calTitle}
                onChange={(e) => setCalTitle(e.target.value)}
                className="flex-1 min-w-[200px] px-5 py-2.5 rounded-full text-xs bg-[#F6F1E7] border border-[#E2D9C8] focus:outline-none focus:border-[#C86D51]"
              />
              <input
                type="url"
                placeholder="Ссылка на Meet / Zoom / Teams..."
                value={calUrl}
                onChange={(e) => setCalUrl(e.target.value)}
                className="flex-1 min-w-[220px] px-5 py-2.5 rounded-full text-xs bg-[#F6F1E7] border border-[#E2D9C8] focus:outline-none focus:border-[#C86D51]"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-full text-xs font-medium bg-[#C86D51] text-white hover:bg-[#B45C40] transition cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Добавить в расписание
              </button>
            </form>

            <div className="space-y-3.5 max-w-4xl">
              {calendarEvents.map((ev) => (
                <div
                  key={ev.id}
                  className="p-6 rounded-[30px] bg-[#FDFBF7] border border-[#E6DFD3] flex flex-wrap items-center justify-between gap-4"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2.5">
                      <PlatformBadge platform={ev.platform} />
                      <span className="text-xs text-[#7A7065] flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5" />
                        {new Date(ev.startTime).toLocaleString("ru-RU", {
                          day: "numeric",
                          month: "long",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                    </div>
                    <h3 className="text-base font-semibold text-[#231F1D]">
                      {ev.title}
                    </h3>
                    <p className="text-xs text-[#6E655A]">
                      Участники: {ev.participants.join(", ")}
                    </p>
                  </div>

                  <div className="flex items-center gap-3">
                    <label className="flex items-center gap-2 text-xs font-medium text-[#423B36] cursor-pointer px-3.5 py-2 rounded-full bg-[#F3EDE2]">
                      <input
                        type="checkbox"
                        checked={ev.autoJoinBot}
                        onChange={() => handleToggleCalendarAutoJoin(ev.id)}
                        className="accent-[#C86D51] w-4 h-4"
                      />
                      Авто-вход
                    </label>

                    <button
                      onClick={() => handleDispatchFromCalendar(ev)}
                      className="px-5 py-2 rounded-full text-xs font-medium bg-[#231F1D] text-white hover:bg-[#C86D51] transition cursor-pointer"
                    >
                      Подключить сейчас
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* РАЗДЕЛ 4: ХРАНИЛИЩЕ И ПАРАМЕТРЫ */}
        {navSection === "settings" && (
          <div className="flex-1 overflow-y-auto p-7">
            <SettingsView />
          </div>
        )}
      </main>

      <ActionModals
        mode={modalMode}
        onClose={() => setModalMode(null)}
        onMeetingCreated={handleMeetingCreatedOrMerged}
      />
    </div>
  );
}
