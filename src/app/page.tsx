"use client";

import React, { useState, useEffect } from "react";
import { flushSync } from "react-dom";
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
  type NavSection = typeof navSection;
  // Плавная смена разделов через View Transitions API (там, где браузер его умеет)
  const navigate = (section: NavSection, before?: () => void) => {
    const apply = () => {
      before?.();
      setNavSection(section);
    };
    if (!document.startViewTransition) return apply();
    document.startViewTransition(() => flushSync(apply));
  };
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
      navigate("agent_pool");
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
    <div className="flex h-screen w-screen overflow-hidden bg-paper text-ink">
      {/* ТЕПЛЫЙ МИНИМАЛИСТИЧНЫЙ САЙДБАР С ОВАЛЬНЫМИ ЭЛЕМЕНТАМИ */}
      <aside className="w-64 bg-canvas border-r border-line flex flex-col justify-between px-5 py-6 shrink-0">
        <div className="space-y-8">
          <div className="px-2">
            <span className="block font-serif text-[30px] leading-none font-bold tracking-[-0.04em] text-ink-strong">
              Keri
            </span>
            <span className="block mt-2 text-[13px] text-muted">
              Записи и конспекты встреч
            </span>
          </div>

          <div className="space-y-2 px-2">
            <button
              onClick={() => setModalMode("bot")}
              className="w-full flex items-center justify-center gap-2 h-10 rounded-full text-sm bg-ink-strong hover:bg-black text-white transition cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Подключить к встрече
            </button>
            <div className="flex gap-4 justify-center text-[13px] text-muted">
              <button
                onClick={() => setModalMode("upload")}
                className="inline-flex items-center gap-1.5 hover:text-ink transition cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                Файл
              </button>
              <button
                onClick={() => setModalMode("recorder")}
                className="inline-flex items-center gap-1.5 hover:text-ink transition cursor-pointer"
              >
                <MonitorPlay className="w-3.5 h-3.5" />
                С экрана
              </button>
            </div>
          </div>

          {/* Навигация в духе Medium: без подложек, активный пункт — чернила и тонкая линия слева */}
          <nav className="space-y-0.5">
            {(
              [
                { id: "agent_pool", label: "Обзор", icon: Layers, count: meetings.length },
                { id: "meetings", label: "Записи", icon: Video, count: meetings.length },
                { id: "actions", label: "Задачи", icon: ListTodo, count: allActionItems.filter((a) => !a.completed).length },
                { id: "calendar", label: "Расписание", icon: Calendar, count: calendarEvents.length },
                { id: "settings", label: "Настройки", icon: Settings },
              ] as const
            ).map(({ id, label, icon: Icon, ...rest }) => {
              const active = navSection === id;
              const count = "count" in rest ? rest.count : undefined;
              return (
                <button
                  key={id}
                  onClick={() => navigate(id)}
                  aria-current={active ? "page" : undefined}
                  className={`relative w-full flex items-center gap-3 px-2 py-2.5 text-[15px] transition cursor-pointer ${
                    active ? "text-ink-strong" : "text-muted hover:text-ink"
                  }`}
                >
                  <span
                    className={`absolute -left-5 top-1.5 bottom-1.5 w-[3px] rounded-r bg-ink-strong transition-transform origin-left ${
                      active ? "scale-x-100" : "scale-x-0"
                    }`}
                  />
                  <Icon className="w-[18px] h-[18px]" strokeWidth={active ? 2 : 1.5} />
                  <span className="flex-1 text-left">{label}</span>
                  {id === "agent_pool" && activeSessionsCount > 0 ? (
                    <span className="inline-flex items-center gap-1 text-[12px] text-accent">
                      <span className="w-1.5 h-1.5 rounded-full bg-accent animate-pulse" />
                      {activeSessionsCount}
                    </span>
                  ) : count !== undefined ? (
                    <span className="text-[12px] tabular-nums text-faint">{count}</span>
                  ) : null}
                </button>
              );
            })}
          </nav>
        </div>

        <button
          onClick={() => navigate("settings")}
          className="text-left px-2 text-[12px] leading-relaxed text-faint hover:text-ink transition cursor-pointer"
        >
          <span className="flex items-center gap-1.5 text-muted">
            <Cloud className="w-3.5 h-3.5" />
            Хранилище: облако
          </span>
          Видео удаляются через 30 дней, на диске — 0 МБ.
        </button>
      </aside>

      {/* ОСНОВНАЯ ЧАСТЬ */}
      <main className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {dedupToast && (
          <div className="mx-7 mt-4 px-5 py-3.5 rounded-full bg-accent-wash text-accent-strong border border-accent-line flex items-center justify-between text-xs">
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
              navigate("meetings", () => setSelectedMeetingId(id));
            }}
            onRefresh={loadData}
          />
        )}

        {/* РАЗДЕЛ 1: ВИДЕО И ТРАНСКРИБАЦИЯ (СПИСОК + ПЛЕЕР С ПЕРЕМОТКОЙ ПО КЛИКУ НА ТЕКСТ) */}
        {navSection === "meetings" && (
          <div className="flex-1 flex min-h-0">
            <div className="w-84 flex flex-col bg-paper border-r border-line overflow-hidden shrink-0">
              <div className="p-4 border-b border-line space-y-3">
                <div className="relative">
                  <Search className="w-4 h-4 text-faint absolute left-3.5 top-2.5" />
                  <input
                    type="text"
                    placeholder="Поиск по встречам..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="w-full pl-9 pr-4 py-2 rounded-full text-xs bg-wash border border-line-strong focus:outline-none focus:border-ink"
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
                          ? "bg-ink text-white"
                          : "bg-wash text-muted hover:bg-line-strong"
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex-1 overflow-y-auto divide-y divide-line">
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
                          ? "bg-wash"
                          : "hover:bg-paper"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-2">
                        <PlatformBadge platform={m.platform} />
                        {isLive ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-accent">
                            <Radio className="w-3 h-3 animate-pulse" />
                            Запись
                          </span>
                        ) : (
                          <span className="text-[11px] text-faint">
                            {new Date(m.date).toLocaleDateString("ru-RU", {
                              day: "numeric",
                              month: "short",
                            })}
                          </span>
                        )}
                      </div>

                      <h3 className="text-sm font-semibold text-ink line-clamp-2 mb-1">
                        {m.title}
                      </h3>

                      <p className="text-xs text-muted line-clamp-2 mb-2.5">
                        {m.summary?.overview}
                      </p>

                      <div className="flex items-center justify-between text-[11px] text-faint">
                        <span>
                          Участников: {m.speakers?.length || 1} • Задач:{" "}
                          {m.actionItems?.length || 0}
                        </span>
                        {m.duration > 0 && (
                          <span className="tabular-nums">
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
                <div className="h-full bg-paper flex flex-col items-center justify-center p-8 text-center">
                  <Video className="w-9 h-9 text-faint mb-2" />
                  <p className="text-sm font-semibold text-ink">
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
                <h1 className="text-xl font-semibold text-ink">
                  Задачи по итогам встреч
                </h1>
                <p className="text-xs text-muted mt-0.5">
                  Собранные договоренности со всех звонков с переходом к моменту
                  обсуждения
                </p>
              </div>

              <div className="flex items-center gap-1.5 bg-paper p-1.5 rounded-full border border-line">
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
                        ? "bg-ink text-white"
                        : "text-muted hover:bg-wash"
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
                  className="p-5 rounded-lg bg-paper border border-line flex items-start justify-between gap-4"
                >
                  <div className="flex items-start gap-3.5">
                    <button
                      onClick={() =>
                        handleToggleGlobalActionItem(item.meetingId, item.id)
                      }
                      className="mt-0.5 cursor-pointer"
                    >
                      {item.completed ? (
                        <CheckCircle2 className="w-5 h-5 text-accent" />
                      ) : (
                        <Circle className="w-5 h-5 text-faint hover:text-accent" />
                      )}
                    </button>
                    <div>
                      <p
                        className={`text-sm font-semibold ${
                          item.completed
                            ? "line-through text-faint"
                            : "text-ink"
                        }`}
                      >
                        {item.title}
                      </p>
                      <div className="flex flex-wrap items-center gap-2 mt-2 text-xs">
                        <span className="px-3 py-1 rounded-full bg-wash text-ink font-medium">
                          {item.assignee}
                        </span>
                        {item.dueDate && (
                          <span className="px-3 py-1 rounded-full bg-paper text-muted">
                            Срок: {item.dueDate}
                          </span>
                        )}
                        <button
                          onClick={() => {
                            navigate("meetings", () =>
                              setSelectedMeetingId(item.meetingId)
                            );
                          }}
                          className="inline-flex items-center gap-1 text-accent hover:underline font-medium cursor-pointer ml-1"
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
              <h1 className="text-xl font-semibold text-ink">
                Расписание предстоящих встреч
              </h1>
              <p className="text-xs text-muted mt-0.5">
                Автоматическое подключение к запланированным звонкам Google
                Meet, Zoom и Teams
              </p>
            </div>

            <form
              onSubmit={handleAddCalendarEvent}
              className="max-w-4xl p-3 rounded-full bg-paper border border-line flex flex-wrap items-center gap-2.5"
            >
              <input
                type="text"
                placeholder="Название предстоящей встречи..."
                value={calTitle}
                onChange={(e) => setCalTitle(e.target.value)}
                className="flex-1 min-w-[200px] px-5 py-2.5 rounded-full text-xs bg-wash border border-line-strong focus:outline-none focus:border-ink"
              />
              <input
                type="url"
                placeholder="Ссылка на Meet / Zoom / Teams..."
                value={calUrl}
                onChange={(e) => setCalUrl(e.target.value)}
                className="flex-1 min-w-[220px] px-5 py-2.5 rounded-full text-xs bg-wash border border-line-strong focus:outline-none focus:border-ink"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-full text-xs font-medium bg-ink-strong text-white hover:bg-black transition cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Добавить в расписание
              </button>
            </form>

            <div className="space-y-3.5 max-w-4xl">
              {calendarEvents.map((ev) => (
                <div
                  key={ev.id}
                  className="p-6 rounded-lg bg-paper border border-line flex flex-wrap items-center justify-between gap-4"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2.5">
                      <PlatformBadge platform={ev.platform} />
                      <span className="text-xs text-faint flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5" />
                        {new Date(ev.startTime).toLocaleString("ru-RU", {
                          day: "numeric",
                          month: "long",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                    </div>
                    <h3 className="text-base font-semibold text-ink">
                      {ev.title}
                    </h3>
                    <p className="text-xs text-muted">
                      Участники: {ev.participants.join(", ")}
                    </p>
                  </div>

                  <div className="flex items-center gap-3">
                    <label className="flex items-center gap-2 text-xs font-medium text-ink cursor-pointer px-3.5 py-2 rounded-full bg-wash">
                      <input
                        type="checkbox"
                        checked={ev.autoJoinBot}
                        onChange={() => handleToggleCalendarAutoJoin(ev.id)}
                        className="accent-accent w-4 h-4"
                      />
                      Авто-вход
                    </label>

                    <button
                      onClick={() => handleDispatchFromCalendar(ev)}
                      className="px-5 py-2 rounded-full text-xs font-medium bg-ink text-white hover:bg-ink-strong transition cursor-pointer"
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
