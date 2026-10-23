"use client";

import React, { useState, useRef } from "react";
import {
  Meeting,
  Speaker,
  ActionItem,
  TranscriptSegment,
} from "@/lib/types";
import {
  Play,
  CheckCircle2,
  Circle,
  Clock,
  MessageSquare,
  FileText,
  ListTodo,
  Users,
  Cloud,
  Copy,
  Check,
  Send,
  Plus,
  Edit3,
  Trash2,
  ExternalLink,
  Mail,
  Radio,
  Loader2,
  BookOpen,
} from "lucide-react";

interface MeetingWorkspaceProps {
  meeting: Meeting;
  onMeetingUpdated: (updated: Meeting) => void;
  onMeetingDeleted: (id: string) => void;
}

export function formatSeconds(sec: number): string {
  const s = Math.max(0, Math.floor(sec || 0));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

export function getInitials(name: string): string {
  const parts = (name || "У").trim().split(/\s+/);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return name.slice(0, 2).toUpperCase();
}

export function PlatformBadge({ platform }: { platform: Meeting["platform"] }) {
  const map: Record<
    Meeting["platform"],
    { label: string; bg: string; dot: string }
  > = {
    google_meet: {
      label: "Google Meet",
      bg: "bg-[#EBF3EE] text-[#355947] border-[#D3E4DA]",
      dot: "bg-[#4A6B5D]",
    },
    zoom: {
      label: "Zoom",
      bg: "bg-[#EDF1F5] text-[#3E5669] border-[#D6E0E8]",
      dot: "bg-[#526D78]",
    },
    ms_teams: {
      label: "Microsoft Teams",
      bg: "bg-[#F3EEF2] text-[#63485A] border-[#E4D8E1]",
      dot: "bg-[#7D5A68]",
    },
    upload: {
      label: "Загруженная запись",
      bg: "bg-[#F5EFE6] text-[#785A37] border-[#E6D8C3]",
      dot: "bg-[#B57C3E]",
    },
    browser_tab: {
      label: "Запись звонка",
      bg: "bg-[#F9EDE8] text-[#8F4730] border-[#EBD3C8]",
      dot: "bg-[#C86D51]",
    },
  };

  const item = map[platform] || map.upload;
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium border ${item.bg}`}
    >
      <span className={`w-1.5 h-1.5 rounded-full ${item.dot}`} />
      {item.label}
    </span>
  );
}

export default function MeetingWorkspace({
  meeting,
  onMeetingUpdated,
  onMeetingDeleted,
}: MeetingWorkspaceProps) {
  // По умолчанию открываем вкладку "Транскрибация и видео", чтобы сразу видеть реплики по именам и перематывать видео
  const [activeTab, setActiveTab] = useState<
    "transcript" | "summary" | "actions" | "chat"
  >("transcript");
  const [currentTime, setCurrentTime] = useState(0);
  const [transcriptSearch, setTranscriptSearch] = useState("");
  const [selectedSpeakerFilter, setSelectedSpeakerFilter] = useState<
    string | null
  >(null);
  const [editingSpeakerId, setEditingSpeakerId] = useState<string | null>(null);
  const [speakerNameInput, setSpeakerNameInput] = useState("");
  const [copiedEmail, setCopiedEmail] = useState(false);

  // Добавление задачи вручную
  const [newTaskTitle, setNewTaskTitle] = useState("");
  const [newTaskAssignee, setNewTaskAssignee] = useState("");
  const [newTaskDue, setNewTaskDue] = useState("");
  const [addingTask, setAddingTask] = useState(false);

  // Вопросы по встрече
  const [chatQuestion, setChatQuestion] = useState("");
  const [chatLoading, setChatLoading] = useState(false);

  // Завершение записи активного бота
  const [completingBot, setCompletingBot] = useState(false);

  const mediaRef = useRef<HTMLVideoElement | HTMLAudioElement | null>(null);
  const playerContainerRef = useRef<HTMLDivElement | null>(null);

  const speakerMap = new Map<string, Speaker>(
    (meeting.speakers || []).map((s) => [s.id, s])
  );

  // Перемотка видео по нажатию на любую реплику или таймкод
  const seekTo = (seconds: number) => {
    setCurrentTime(seconds);
    if (playerContainerRef.current) {
      playerContainerRef.current.scrollIntoView({
        behavior: "smooth",
        block: "nearest",
      });
    }
    if (mediaRef.current) {
      mediaRef.current.currentTime = seconds;
      mediaRef.current.play().catch(() => {});
    }
  };

  const handleCompleteBot = async () => {
    setCompletingBot(true);
    try {
      const res = await fetch(`/api/meetings/${meeting.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "complete_bot_recording" }),
      });
      const data = await res.json();
      if (data.meeting) {
        onMeetingUpdated(data.meeting);
      }
    } finally {
      setCompletingBot(false);
    }
  };

  const handleToggleActionItem = async (actionItemId: string) => {
    const res = await fetch(`/api/meetings/${meeting.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "toggle_action_item", actionItemId }),
    });
    const data = await res.json();
    if (data.meeting) onMeetingUpdated(data.meeting);
  };

  const handleAddActionItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTaskTitle.trim()) return;
    setAddingTask(true);
    try {
      const res = await fetch(`/api/meetings/${meeting.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "add_action_item",
          title: newTaskTitle.trim(),
          assignee: newTaskAssignee.trim() || "Команда",
          dueDate: newTaskDue.trim() || "На этой неделе",
          priority: "medium",
        }),
      });
      const data = await res.json();
      if (data.meeting) {
        onMeetingUpdated(data.meeting);
        setNewTaskTitle("");
        setNewTaskAssignee("");
        setNewTaskDue("");
      }
    } finally {
      setAddingTask(false);
    }
  };

  const handleRenameSpeaker = async (speakerId: string) => {
    if (!speakerNameInput.trim()) {
      setEditingSpeakerId(null);
      return;
    }
    const res = await fetch(`/api/meetings/${meeting.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "rename_speaker",
        speakerId,
        newName: speakerNameInput.trim(),
      }),
    });
    const data = await res.json();
    if (data.meeting) {
      onMeetingUpdated(data.meeting);
    }
    setEditingSpeakerId(null);
  };

  const handleAskQuestion = async (customPrompt?: string) => {
    const q = (customPrompt ?? chatQuestion).trim();
    if (!q || chatLoading) return;
    if (!customPrompt) setChatQuestion("");
    setChatLoading(true);
    try {
      const res = await fetch(`/api/meetings/${meeting.id}/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: q }),
      });
      const data = await res.json();
      if (data.meeting) {
        onMeetingUpdated(data.meeting);
      }
    } finally {
      setChatLoading(false);
    }
  };

  const handleDelete = async () => {
    await fetch(`/api/meetings/${meeting.id}`, { method: "DELETE" });
    onMeetingDeleted(meeting.id);
  };

  const filteredTranscript = (meeting.transcript || []).filter((seg) => {
    if (selectedSpeakerFilter && seg.speakerId !== selectedSpeakerFilter) {
      return false;
    }
    if (!transcriptSearch.trim()) return true;
    const spk = speakerMap.get(seg.speakerId);
    const query = transcriptSearch.toLowerCase();
    return (
      seg.text.toLowerCase().includes(query) ||
      (spk?.name || "").toLowerCase().includes(query)
    );
  });

  const activeSegment = (meeting.transcript || []).find(
    (seg) => currentTime >= seg.startTime && currentTime <= seg.endTime
  );
  const activeSpeaker = activeSegment
    ? speakerMap.get(activeSegment.speakerId)
    : undefined;

  const isBotActive =
    meeting.status === "bot_joining" || meeting.status === "recording";

  const daysUntilCleanup = meeting.videoExpiresAt
    ? Math.max(
        1,
        Math.ceil(
          (new Date(meeting.videoExpiresAt).getTime() - Date.now()) /
            (1000 * 60 * 60 * 24)
        )
      )
    : 30;

  return (
    <div className="flex flex-col h-full bg-[#FDFBF7] rounded-[32px] border border-[#E6DFD3] shadow-2xs overflow-hidden">
      {/* Мягкая минималистичная шапка встречи */}
      <div className="px-7 py-5 border-b border-[#EAE3D5] flex flex-wrap items-center justify-between gap-4 bg-[#FAF6EE]">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap mb-2">
            <PlatformBadge platform={meeting.platform} />
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-[#F2ECE1] text-[#6B6257] border border-[#E2D9C8]">
              <Cloud className="w-3.5 h-3.5 text-[#C86D51]" />
              {meeting.videoCleanedUp
                ? "Видео очищено по сроку (конспект сохранен)"
                : `Хранилище Google Drive • автоочистка через ${daysUntilCleanup} дн.`}
            </span>
            <span className="text-xs text-[#7A7065] flex items-center gap-1 px-2">
              <Clock className="w-3.5 h-3.5" />
              {new Date(meeting.date).toLocaleString("ru-RU", {
                day: "numeric",
                month: "long",
                hour: "2-digit",
                minute: "2-digit",
              })}
            </span>
          </div>
          <h1 className="text-xl font-semibold text-[#231F1D] tracking-tight">
            {meeting.title}
          </h1>
        </div>

        <div className="flex items-center gap-2">
          {meeting.meetingUrl && (
            <a
              href={meeting.meetingUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-medium text-[#4A433C] bg-[#F5EFE6] border border-[#E2D9C8] hover:bg-[#EBE2D5] transition"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              Комната звонка
            </a>
          )}
          <button
            onClick={handleDelete}
            title="Удалить встречу"
            className="p-2.5 rounded-full text-[#8C8277] hover:text-[#B64635] hover:bg-[#F9E8E4] transition cursor-pointer"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Если сейчас идет запись звонка */}
      {isBotActive && (
        <div className="mx-7 mt-5 p-5 rounded-[28px] bg-[#F5EFE6] border border-[#E2D8C7] flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="flex items-center justify-center w-11 h-11 rounded-full bg-[#C86D51]/15 text-[#C86D51]">
              <Radio className="w-5 h-5 animate-pulse" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-[#231F1D]">
                  Идет запись встречи и распознавание участников
                </span>
                <span className="px-2.5 py-0.5 text-[11px] rounded-full bg-[#C86D51] text-white font-medium">
                  Слот #{meeting.workerSlot || 1}
                </span>
              </div>
              <p className="text-xs text-[#6E655A] mt-0.5">
                {meeting.statusMessage ||
                  "Запись сохраняется напрямую в облачную папку. Нажмите кнопку справа по окончании разговора."}
              </p>
            </div>
          </div>

          <button
            onClick={handleCompleteBot}
            disabled={completingBot}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full text-xs font-medium bg-[#C86D51] text-white hover:bg-[#B45C40] disabled:opacity-60 transition shadow-2xs cursor-pointer"
          >
            {completingBot ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Обрабатываем запись...
              </>
            ) : (
              <>Завершить запись и собрать конспект</>
            )}
          </button>
        </div>
      )}

      {/* Видеоплеер (при клике на любую фразу транскрипта перематывает ровно на этот момент) */}
      {meeting.mediaUrl && meeting.status === "completed" && (
        <div ref={playerContainerRef} className="px-7 pt-5">
          <div className="bg-[#231F1D] rounded-[28px] overflow-hidden border border-[#E2D9C8] shadow-xs">
            {meeting.mediaType === "audio" ? (
              <div className="p-5">
                <audio
                  ref={mediaRef as React.RefObject<HTMLAudioElement>}
                  src={meeting.mediaUrl}
                  controls
                  onTimeUpdate={(e) =>
                    setCurrentTime(e.currentTarget.currentTime)
                  }
                  className="w-full"
                />
              </div>
            ) : (
              <video
                ref={mediaRef as React.RefObject<HTMLVideoElement>}
                src={meeting.mediaUrl}
                controls
                onTimeUpdate={(e) =>
                  setCurrentTime(e.currentTarget.currentTime)
                }
                className="w-full max-h-64 object-contain bg-[#181513]"
              />
            )}

            {/* Строка состояния плеера: кто сейчас говорит в этот момент видео */}
            <div className="px-5 py-2.5 bg-[#2A2522] text-[#D8CFC2] text-xs flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {activeSpeaker ? (
                  <span className="inline-flex items-center gap-2 text-[#F5EFE6] font-medium">
                    <span
                      className="w-2.5 h-2.5 rounded-full"
                      style={{ backgroundColor: activeSpeaker.color }}
                    />
                    Сейчас говорит: <strong>{activeSpeaker.name}</strong>
                  </span>
                ) : (
                  <span className="text-[#A89E91]">
                    Нажмите на любую фразу в транскрибации ниже, чтобы перейти к
                    этому моменту видео
                  </span>
                )}
              </div>
              <span className="px-3 py-0.5 rounded-full bg-[#38322E] text-[#F5EFE6] font-mono text-xs">
                {formatSeconds(currentTime)}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Овальные вкладки переключения разделов */}
      <div className="px-7 pt-4 pb-3 border-b border-[#EAE3D5] flex items-center gap-2 overflow-x-auto">
        <button
          onClick={() => setActiveTab("transcript")}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-full text-xs font-medium transition cursor-pointer ${
            activeTab === "transcript"
              ? "bg-[#231F1D] text-[#FDFBF7]"
              : "bg-[#F3EDE2] text-[#5C5349] hover:bg-[#E8E0D2]"
          }`}
        >
          <FileText className="w-3.5 h-3.5" />
          Транскрибация по участникам ({meeting.transcript?.length || 0})
        </button>

        <button
          onClick={() => setActiveTab("summary")}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-full text-xs font-medium transition cursor-pointer ${
            activeTab === "summary"
              ? "bg-[#231F1D] text-[#FDFBF7]"
              : "bg-[#F3EDE2] text-[#5C5349] hover:bg-[#E8E0D2]"
          }`}
        >
          <BookOpen className="w-3.5 h-3.5" />
          Выжимка и темы
        </button>

        <button
          onClick={() => setActiveTab("actions")}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-full text-xs font-medium transition cursor-pointer ${
            activeTab === "actions"
              ? "bg-[#231F1D] text-[#FDFBF7]"
              : "bg-[#F3EDE2] text-[#5C5349] hover:bg-[#E8E0D2]"
          }`}
        >
          <ListTodo className="w-3.5 h-3.5" />
          Задачи ({meeting.actionItems?.length || 0})
        </button>

        <button
          onClick={() => setActiveTab("chat")}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-full text-xs font-medium transition cursor-pointer ${
            activeTab === "chat"
              ? "bg-[#231F1D] text-[#FDFBF7]"
              : "bg-[#F3EDE2] text-[#5C5349] hover:bg-[#E8E0D2]"
          }`}
        >
          <MessageSquare className="w-3.5 h-3.5" />
          Вопросы по встрече
        </button>
      </div>

      {/* Основной контент вкладки */}
      <div className="flex-1 overflow-y-auto p-7">
        {/* ВКЛАДКА 1: ТРАНСКРИБАЦИЯ С РАСПОЗНАННЫМИ ИМЕНАМИ И ПЕРЕХОДОМ В ВИДЕО ПО КЛИКУ */}
        {activeTab === "transcript" && (
          <div className="max-w-4xl space-y-5">
            {/* Панель участников встречи (фильтр по говорящему + переименование) */}
            <div className="p-4 rounded-[24px] bg-[#F6F1E7] border border-[#E6DFD3] flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-medium text-[#6E655A] flex items-center gap-1.5 mr-1">
                  <Users className="w-3.5 h-3.5 text-[#C86D51]" />
                  Участники встречи:
                </span>

                <button
                  onClick={() => setSelectedSpeakerFilter(null)}
                  className={`px-3 py-1.5 rounded-full text-xs font-medium transition cursor-pointer ${
                    selectedSpeakerFilter === null
                      ? "bg-[#C86D51] text-white"
                      : "bg-[#FDFBF7] text-[#5C5349] border border-[#E2D9C8] hover:bg-[#EFE8DC]"
                  }`}
                >
                  Все ({meeting.transcript?.length || 0})
                </button>

                {(meeting.speakers || []).map((spk) => (
                  <div
                    key={spk.id}
                    className="inline-flex items-center gap-1"
                  >
                    {editingSpeakerId === spk.id ? (
                      <div className="inline-flex items-center gap-1.5 bg-[#FDFBF7] px-3 py-1 rounded-full border border-[#C86D51]">
                        <input
                          type="text"
                          value={speakerNameInput}
                          onChange={(e) => setSpeakerNameInput(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") handleRenameSpeaker(spk.id);
                          }}
                          autoFocus
                          className="text-xs w-32 bg-transparent focus:outline-none text-[#231F1D]"
                        />
                        <button
                          onClick={() => handleRenameSpeaker(spk.id)}
                          className="text-xs text-[#C86D51] font-semibold cursor-pointer"
                        >
                          Сохранить
                        </button>
                      </div>
                    ) : (
                      <div
                        className={`inline-flex items-center gap-1.5 pl-1.5 pr-2.5 py-1 rounded-full text-xs font-medium border transition ${
                          selectedSpeakerFilter === spk.id
                            ? "bg-[#231F1D] text-white border-[#231F1D]"
                            : "bg-[#FDFBF7] text-[#231F1D] border-[#E2D9C8] hover:border-[#C86D51]"
                        }`}
                      >
                        <button
                          onClick={() =>
                            setSelectedSpeakerFilter(
                              selectedSpeakerFilter === spk.id ? null : spk.id
                            )
                          }
                          className="inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <span
                            className="w-5 h-5 rounded-full text-[10px] font-semibold text-white flex items-center justify-center"
                            style={{ backgroundColor: spk.color }}
                          >
                            {getInitials(spk.name)}
                          </span>
                          <span>{spk.name}</span>
                        </button>
                        <button
                          onClick={() => {
                            setEditingSpeakerId(spk.id);
                            setSpeakerNameInput(spk.name);
                          }}
                          title="Изменить имя участника"
                          className="p-0.5 text-[#8C8277] hover:text-[#C86D51] cursor-pointer"
                        >
                          <Edit3 className="w-3 h-3" />
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>

              <input
                type="text"
                placeholder="Найти фразу или слово..."
                value={transcriptSearch}
                onChange={(e) => setTranscriptSearch(e.target.value)}
                className="px-4 py-1.5 rounded-full text-xs bg-[#FDFBF7] border border-[#E2D9C8] focus:outline-none focus:border-[#C86D51] w-56 text-[#231F1D]"
              />
            </div>

            {/* Список реплик: клик по любой карточке перематывает видео ровно на эту секунду */}
            <div className="space-y-3">
              {filteredTranscript.map((seg: TranscriptSegment) => {
                const spk = speakerMap.get(seg.speakerId);
                const isActive =
                  currentTime >= seg.startTime && currentTime <= seg.endTime;

                return (
                  <div
                    key={seg.id}
                    onClick={() => seekTo(seg.startTime)}
                    className={`group p-5 rounded-[26px] border transition cursor-pointer ${
                      isActive
                        ? "border-[#C86D51] bg-[#FAF1EC] shadow-2xs"
                        : "border-[#E8E0D2] hover:border-[#D0C3B0] bg-[#FDFBF7] hover:bg-[#FAF6EE]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-3 mb-2">
                      <div className="flex items-center gap-2.5">
                        <span
                          className="w-7 h-7 rounded-full text-xs font-semibold text-white flex items-center justify-center shrink-0"
                          style={{ backgroundColor: spk?.color || "#C86D51" }}
                        >
                          {getInitials(spk?.name || "У")}
                        </span>
                        <div>
                          <span className="text-sm font-semibold text-[#231F1D]">
                            {spk?.name || "Участник встречи"}
                          </span>
                          {spk?.role && (
                            <span className="text-xs text-[#857B70] ml-2">
                              {spk.role}
                            </span>
                          )}
                        </div>
                      </div>

                      <span
                        className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-mono transition ${
                          isActive
                            ? "bg-[#C86D51] text-white"
                            : "bg-[#F2ECE1] text-[#5C5349] group-hover:bg-[#C86D51] group-hover:text-white"
                        }`}
                      >
                        <Play className="w-3 h-3 fill-current" />
                        {formatSeconds(seg.startTime)}
                      </span>
                    </div>

                    <p className="text-sm text-[#38322E] leading-relaxed pl-9">
                      {seg.text}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* ВКЛАДКА 2: КОНСПЕКТ И ТЕМЫ */}
        {activeTab === "summary" && (
          <div className="space-y-6 max-w-4xl">
            <div className="p-6 rounded-[28px] bg-[#F6F1E7] border border-[#E6DFD3]">
              <h3 className="text-sm font-semibold text-[#231F1D] mb-2">
                Краткая суть встречи
              </h3>
              <p className="text-sm text-[#423B36] leading-relaxed">
                {meeting.summary?.overview}
              </p>
            </div>

            {meeting.actionItems?.length > 0 && (
              <div className="p-6 rounded-[28px] bg-[#FAF3EE] border border-[#EAD8CE]">
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-sm font-semibold text-[#231F1D]">
                    Договоренности и задачи
                  </h3>
                  <button
                    onClick={() => setActiveTab("actions")}
                    className="text-xs font-medium text-[#C86D51] hover:underline cursor-pointer"
                  >
                    Все задачи ({meeting.actionItems.length}) →
                  </button>
                </div>
                <div className="space-y-2.5">
                  {meeting.actionItems.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-3 p-3.5 rounded-full bg-[#FDFBF7] border border-[#E6DFD3] px-5"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <button
                          onClick={() => handleToggleActionItem(item.id)}
                          className="text-[#C86D51] cursor-pointer shrink-0"
                        >
                          {item.completed ? (
                            <CheckCircle2 className="w-4 h-4 text-[#4A6B5D]" />
                          ) : (
                            <Circle className="w-4 h-4 text-[#9E9386]" />
                          )}
                        </button>
                        <span
                          className={`text-sm font-medium truncate ${
                            item.completed
                              ? "line-through text-[#9E9386]"
                              : "text-[#231F1D]"
                          }`}
                        >
                          {item.title}
                        </span>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span className="px-3 py-1 rounded-full text-xs bg-[#F2ECE1] text-[#4A433C] font-medium">
                          {item.assignee}
                        </span>
                        {typeof item.timestamp === "number" && (
                          <button
                            onClick={() => seekTo(item.timestamp!)}
                            className="px-3 py-1 rounded-full text-xs font-mono bg-[#F5EFE6] hover:bg-[#C86D51] text-[#5C5349] hover:text-white transition cursor-pointer"
                          >
                            ▶ {formatSeconds(item.timestamp)}
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {meeting.summary?.chapters?.length > 0 && (
              <div className="space-y-3">
                <h3 className="text-sm font-semibold text-[#231F1D]">
                  Обсуждаемые темы по времени
                </h3>
                {meeting.summary.chapters.map((ch, idx) => (
                  <div
                    key={idx}
                    className="p-5 rounded-[26px] border border-[#E6DFD3] bg-[#FDFBF7]"
                  >
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <h4 className="text-sm font-semibold text-[#231F1D]">
                        {ch.title}
                      </h4>
                      <button
                        onClick={() => seekTo(ch.startTime)}
                        className="px-3 py-1 rounded-full text-xs font-mono bg-[#F2ECE1] text-[#5C5349] hover:bg-[#C86D51] hover:text-white transition cursor-pointer"
                      >
                        ▶ {formatSeconds(ch.startTime)}
                      </button>
                    </div>
                    <p className="text-xs text-[#6E655A] mb-2">{ch.summary}</p>
                    {ch.keyPoints?.length > 0 && (
                      <ul className="list-disc list-inside text-xs text-[#423B36] space-y-1">
                        {ch.keyPoints.map((pt, j) => (
                          <li key={j}>{pt}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))}
              </div>
            )}

            {meeting.summary?.followUpEmailDraft && (
              <div className="p-6 rounded-[28px] border border-[#E6DFD3] bg-[#F6F1E7]">
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-sm font-semibold text-[#231F1D] flex items-center gap-2">
                    <Mail className="w-4 h-4 text-[#C86D51]" />
                    Итоговое письмо для отправки участникам
                  </h3>
                  <button
                    onClick={() => {
                      navigator.clipboard.writeText(
                        meeting.summary.followUpEmailDraft
                      );
                      setCopiedEmail(true);
                      setTimeout(() => setCopiedEmail(false), 2000);
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs font-medium bg-[#FDFBF7] border border-[#E2D9C8] hover:bg-[#EFE8DC] transition cursor-pointer"
                  >
                    {copiedEmail ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-[#4A6B5D]" />
                        Скопировано
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        Скопировать
                      </>
                    )}
                  </button>
                </div>
                <pre className="text-xs text-[#38322E] whitespace-pre-wrap font-sans leading-relaxed bg-[#FDFBF7] p-4 rounded-[20px] border border-[#E6DFD3]">
                  {meeting.summary.followUpEmailDraft}
                </pre>
              </div>
            )}
          </div>
        )}

        {/* ВКЛАДКА 3: ЗАДАЧИ (ACTION ITEMS) */}
        {activeTab === "actions" && (
          <div className="max-w-3xl space-y-5">
            <form
              onSubmit={handleAddActionItem}
              className="p-3 rounded-full bg-[#F6F1E7] border border-[#E6DFD3] flex flex-wrap items-center gap-2"
            >
              <input
                type="text"
                placeholder="Новая задача по итогам встречи..."
                value={newTaskTitle}
                onChange={(e) => setNewTaskTitle(e.target.value)}
                className="flex-1 min-w-[200px] px-4 py-2 rounded-full text-xs bg-[#FDFBF7] border border-[#E2D9C8] focus:outline-none focus:border-[#C86D51]"
              />
              <input
                type="text"
                placeholder="Ответственный"
                value={newTaskAssignee}
                onChange={(e) => setNewTaskAssignee(e.target.value)}
                className="w-36 px-4 py-2 rounded-full text-xs bg-[#FDFBF7] border border-[#E2D9C8] focus:outline-none focus:border-[#C86D51]"
              />
              <input
                type="text"
                placeholder="Срок"
                value={newTaskDue}
                onChange={(e) => setNewTaskDue(e.target.value)}
                className="w-28 px-4 py-2 rounded-full text-xs bg-[#FDFBF7] border border-[#E2D9C8] focus:outline-none focus:border-[#C86D51]"
              />
              <button
                type="submit"
                disabled={addingTask}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-full text-xs font-medium bg-[#C86D51] text-white hover:bg-[#B45C40] transition cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Добавить
              </button>
            </form>

            <div className="space-y-3">
              {(meeting.actionItems || []).map((item: ActionItem) => (
                <div
                  key={item.id}
                  className="p-5 rounded-[26px] border border-[#E6DFD3] bg-[#FDFBF7]"
                >
                  <div className="flex items-start justify-between gap-3">
                    <button
                      onClick={() => handleToggleActionItem(item.id)}
                      className="mt-0.5 cursor-pointer"
                    >
                      {item.completed ? (
                        <CheckCircle2 className="w-5 h-5 text-[#4A6B5D]" />
                      ) : (
                        <Circle className="w-5 h-5 text-[#9E9386] hover:text-[#C86D51]" />
                      )}
                    </button>
                    <div className="flex-1">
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
                        <span className="px-3 py-1 rounded-full bg-[#F2ECE1] text-[#423B36] font-medium">
                          {item.assignee}
                        </span>
                        {item.dueDate && (
                          <span className="px-3 py-1 rounded-full bg-[#F6F1E7] text-[#6E655A]">
                            Срок: {item.dueDate}
                          </span>
                        )}
                      </div>

                      {item.sourceQuote && (
                        <div className="mt-3 p-3.5 rounded-[20px] bg-[#F6F1E7] text-xs text-[#5C5349] flex items-center justify-between gap-3">
                          <span className="italic">«{item.sourceQuote}»</span>
                          {typeof item.timestamp === "number" && (
                            <button
                              onClick={() => seekTo(item.timestamp!)}
                              className="shrink-0 font-mono px-3 py-1 rounded-full bg-[#FDFBF7] border border-[#E2D9C8] text-[#C86D51] hover:bg-[#C86D51] hover:text-white transition cursor-pointer"
                            >
                              ▶ Перейти к {formatSeconds(item.timestamp)}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ВКЛАДКА 4: ВОПРОСЫ ПО ВСТРЕЧЕ */}
        {activeTab === "chat" && (
          <div className="max-w-3xl flex flex-col h-[500px] border border-[#E6DFD3] rounded-[28px] overflow-hidden bg-[#F6F1E7]">
            <div className="px-5 py-3 bg-[#FDFBF7] border-b border-[#EAE3D5] flex items-center gap-2 overflow-x-auto">
              <span className="text-xs text-[#857B70] shrink-0">
                Быстрые запросы:
              </span>
              {[
                "Какие задачи и кто ответственный?",
                "Подготовь письмо по итогам встречи",
                "Что решили по хранилищу Google Drive?",
              ].map((q, idx) => (
                <button
                  key={idx}
                  onClick={() => handleAskQuestion(q)}
                  className="px-3.5 py-1.5 rounded-full text-xs bg-[#F3EDE2] text-[#423B36] hover:bg-[#E6DEC8] transition shrink-0 cursor-pointer"
                >
                  {q}
                </button>
              ))}
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {(meeting.chatHistory || []).map((msg) => (
                <div
                  key={msg.id}
                  className={`flex flex-col ${
                    msg.role === "user" ? "items-end" : "items-start"
                  }`}
                >
                  <div
                    className={`max-w-[85%] rounded-[24px] px-5 py-3.5 text-sm whitespace-pre-wrap ${
                      msg.role === "user"
                        ? "bg-[#231F1D] text-[#FDFBF7]"
                        : "bg-[#FDFBF7] border border-[#E6DFD3] text-[#231F1D]"
                    }`}
                  >
                    {msg.content}

                    {msg.citations && msg.citations.length > 0 && (
                      <div className="mt-3 pt-2.5 border-t border-[#EAE3D5] space-y-1.5">
                        <span className="text-[11px] font-medium text-[#857B70]">
                          Моменты на видео:
                        </span>
                        {msg.citations.map((cit, i) => (
                          <div
                            key={i}
                            onClick={() => seekTo(cit.timestamp)}
                            className="p-2.5 rounded-full bg-[#F6F1E7] hover:bg-[#EFE7DA] text-xs text-[#423B36] cursor-pointer transition flex items-center justify-between gap-2 px-4"
                          >
                            <span className="truncate">
                              <strong>{cit.speakerName}:</strong> «{cit.quote}»
                            </span>
                            <span className="font-mono text-[#C86D51] shrink-0">
                              ▶ {formatSeconds(cit.timestamp)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ))}

              {chatLoading && (
                <div className="flex items-center gap-2 text-xs text-[#6E655A]">
                  <Loader2 className="w-4 h-4 animate-spin text-[#C86D51]" />
                  Ищем ответ по тексту записи...
                </div>
              )}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleAskQuestion();
              }}
              className="p-3 bg-[#FDFBF7] border-t border-[#EAE3D5] flex items-center gap-2"
            >
              <input
                type="text"
                placeholder="Задайте вопрос по разговору..."
                value={chatQuestion}
                onChange={(e) => setChatQuestion(e.target.value)}
                className="flex-1 px-4 py-2.5 rounded-full text-sm bg-[#F6F1E7] border border-[#E2D9C8] focus:outline-none focus:border-[#C86D51]"
              />
              <button
                type="submit"
                disabled={chatLoading || !chatQuestion.trim()}
                className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-full text-xs font-medium bg-[#C86D51] text-white hover:bg-[#B45C40] disabled:opacity-50 transition cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                Отправить
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
