"use client";

import React, { useState, useRef } from "react";
import { Meeting } from "@/lib/types";
import {
  Upload,
  MonitorPlay,
  X,
  Loader2,
  Radio,
  Square,
  CheckCircle2,
  Video,
} from "lucide-react";

interface ModalProps {
  mode: "bot" | "upload" | "recorder" | null;
  onClose: () => void;
  onMeetingCreated: (
    meeting: Meeting,
    deduplicated?: boolean,
    message?: string
  ) => void;
}

export default function ActionModals({
  mode,
  onClose,
  onMeetingCreated,
}: ModalProps) {
  const [meetingUrl, setMeetingUrl] = useState("");
  const [botMeetingTitle, setBotMeetingTitle] = useState("");
  const [requesterName, setRequesterName] = useState("Алексей Смирнов");
  const [botName, setBotName] = useState("Keri Notetaker");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploadTitle, setUploadTitle] = useState("");
  const [uploadParticipants, setUploadParticipants] = useState(
    "Алексей Смирнов, Мария Соколова, Дмитрий Волков"
  );

  const [isRecordingTab, setIsRecordingTab] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [recorderTitle, setRecorderTitle] = useState("Запись встречи");
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const timerRef = useRef<NodeJS.Timeout | null>(null);

  if (!mode) return null;

  const handleSendBot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!meetingUrl.trim()) {
      setError("Вставьте ссылку на Google Meet, Zoom или Microsoft Teams");
      return;
    }
    setError("");
    setLoading(true);
    try {
      const res = await fetch("/api/meetings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          meetingUrl: meetingUrl.trim(),
          title: botMeetingTitle.trim(),
          botName: botName.trim(),
          requesterName: requesterName.trim() || "Сотрудник",
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Ошибка подключения");
      onMeetingCreated(data.meeting, Boolean(data.deduplicated), data.message);
      onClose();
    } catch (err: any) {
      setError(err.message || "Не удалось подключиться к встрече");
    } finally {
      setLoading(false);
    }
  };

  const handleFileUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile) {
      setError("Выберите аудио или видео файл");
      return;
    }
    setError("");
    setLoading(true);
    try {
      const formData = new FormData();
      formData.append("file", selectedFile);
      formData.append("title", uploadTitle.trim() || selectedFile.name);
      formData.append("platform", "upload");
      formData.append("requesterName", requesterName.trim() || "Сотрудник");
      formData.append("participants", uploadParticipants.trim());

      const res = await fetch("/api/meetings", {
        method: "POST",
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Ошибка обработки файла");
      onMeetingCreated(data.meeting, false);
      onClose();
    } catch (err: any) {
      setError(err.message || "Не удалось обработать файл");
    } finally {
      setLoading(false);
    }
  };

  const startTabRecording = async () => {
    setError("");
    try {
      const displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: true,
      });

      chunksRef.current = [];
      const recorder = new MediaRecorder(displayStream, {
        mimeType: MediaRecorder.isTypeSupported("video/webm;codecs=vp9,opus")
          ? "video/webm;codecs=vp9,opus"
          : "video/webm",
      });

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        if (timerRef.current) clearInterval(timerRef.current);
        displayStream.getTracks().forEach((t) => t.stop());
        setIsRecordingTab(false);

        const blob = new Blob(chunksRef.current, { type: "video/webm" });
        const recordedFile = new File(
          [blob],
          `browser-call-${Date.now()}.webm`,
          { type: "video/webm" }
        );

        setLoading(true);
        try {
          const formData = new FormData();
          formData.append("file", recordedFile);
          formData.append("title", recorderTitle.trim());
          formData.append("platform", "browser_tab");
          formData.append("participants", uploadParticipants.trim());

          const res = await fetch("/api/meetings", {
            method: "POST",
            body: formData,
          });
          const data = await res.json();
          if (data.meeting) {
            onMeetingCreated(data.meeting, false);
            onClose();
          }
        } catch (err: any) {
          setError(err.message || "Ошибка сохранения записи");
        } finally {
          setLoading(false);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start(1000);
      setIsRecordingTab(true);
      setRecordingSeconds(0);
      timerRef.current = setInterval(() => {
        setRecordingSeconds((s) => s + 1);
      }, 1000);
    } catch {
      setError(
        "Выберите вкладку со звонком и включите галочку «Предоставить доступ к аудио вкладки»."
      );
    }
  };

  const stopTabRecording = () => {
    if (mediaRecorderRef.current && isRecordingTab) {
      mediaRecorderRef.current.stop();
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#231F1D]/40 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-[#FDFBF7] rounded-[36px] max-w-lg w-full border border-[#E6DFD3] shadow-xl overflow-hidden">
        <div className="px-7 py-5 bg-[#FAF6EE] border-b border-[#EAE3D5] flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-[#C86D51] text-white flex items-center justify-center">
              {mode === "bot" && <Video className="w-5 h-5" />}
              {mode === "upload" && <Upload className="w-5 h-5" />}
              {mode === "recorder" && <MonitorPlay className="w-5 h-5" />}
            </div>
            <div>
              <h2 className="text-base font-semibold text-[#231F1D]">
                {mode === "bot" && "Подключить к онлайн-встрече"}
                {mode === "upload" && "Загрузить аудио или видео"}
                {mode === "recorder" && "Записать звонок с вкладки"}
              </h2>
              <p className="text-xs text-[#6E655A]">
                Хранение в Google Drive • Автоочистка через 30 дней
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-2 rounded-full text-[#857B70] hover:text-[#231F1D] hover:bg-[#EFE8DC] transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-7">
          {error && (
            <div className="mb-4 px-5 py-3 rounded-full bg-[#F9E8E4] border border-[#E8C5BC] text-xs text-[#9E3A26]">
              {error}
            </div>
          )}

          {mode === "bot" && (
            <form onSubmit={handleSendBot} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-[#423B36] mb-1.5">
                  Ссылка на Google Meet, Zoom или Microsoft Teams
                </label>
                <input
                  type="url"
                  required
                  placeholder="https://meet.google.com/abc-defg-hij"
                  value={meetingUrl}
                  onChange={(e) => setMeetingUrl(e.target.value)}
                  className="w-full px-5 py-3 rounded-full text-sm bg-[#F6F1E7] border border-[#E2D9C8] focus:outline-none focus:border-[#C86D51]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#423B36] mb-1.5">
                    Ваше имя
                  </label>
                  <input
                    type="text"
                    placeholder="Алексей Смирнов"
                    value={requesterName}
                    onChange={(e) => setRequesterName(e.target.value)}
                    className="w-full px-4 py-2.5 rounded-full text-xs bg-[#F6F1E7] border border-[#E2D9C8] focus:outline-none focus:border-[#C86D51]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#423B36] mb-1.5">
                    Название встречи
                  </label>
                  <input
                    type="text"
                    placeholder="Планерка команды"
                    value={botMeetingTitle}
                    onChange={(e) => setBotMeetingTitle(e.target.value)}
                    className="w-full px-4 py-2.5 rounded-full text-xs bg-[#F6F1E7] border border-[#E2D9C8] focus:outline-none focus:border-[#C86D51]"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-5 py-2.5 rounded-full text-xs font-medium text-[#5C5349] hover:bg-[#F3EDE2] transition cursor-pointer"
                >
                  Отмена
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  className="inline-flex items-center gap-2 px-6 py-2.5 rounded-full text-xs font-medium bg-[#C86D51] text-white hover:bg-[#B45C40] disabled:opacity-60 transition cursor-pointer"
                >
                  {loading ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Подключение...
                    </>
                  ) : (
                    <>Подключить к встрече</>
                  )}
                </button>
              </div>
            </form>
          )}

          {mode === "upload" && (
            <form onSubmit={handleFileUpload} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-[#423B36] mb-1.5">
                  Название встречи
                </label>
                <input
                  type="text"
                  placeholder="Обсуждение проекта"
                  value={uploadTitle}
                  onChange={(e) => setUploadTitle(e.target.value)}
                  className="w-full px-5 py-2.5 rounded-full text-xs bg-[#F6F1E7] border border-[#E2D9C8] focus:outline-none focus:border-[#C86D51]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#423B36] mb-1.5">
                  Имена участников через запятую (для подстановки в транскрипт)
                </label>
                <input
                  type="text"
                  placeholder="Алексей Смирнов, Мария Соколова, Дмитрий Волков"
                  value={uploadParticipants}
                  onChange={(e) => setUploadParticipants(e.target.value)}
                  className="w-full px-5 py-2.5 rounded-full text-xs bg-[#F6F1E7] border border-[#E2D9C8] focus:outline-none focus:border-[#C86D51]"
                />
              </div>

              <label className="flex flex-col items-center justify-center p-8 border-2 border-dashed border-[#D6CBB9] hover:border-[#C86D51] rounded-[28px] bg-[#F6F1E7]/70 cursor-pointer transition text-center">
                <Upload className="w-7 h-7 text-[#C86D51] mb-2" />
                {selectedFile ? (
                  <div>
                    <p className="text-sm font-semibold text-[#231F1D] flex items-center justify-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4 text-[#4A6B5D]" />
                      {selectedFile.name}
                    </p>
                    <p className="text-xs text-[#6E655A] mt-1">
                      {(selectedFile.size / (1024 * 1024)).toFixed(2)} МБ
                    </p>
                  </div>
                ) : (
                  <div>
                    <p className="text-sm font-medium text-[#231F1D]">
                      Выберите видео или аудиофайл
                    </p>
                    <p className="text-xs text-[#7A7065] mt-1">
                      MP4, WebM, MOV, MP3, WAV, M4A
                    </p>
                  </div>
                )}
                <input
                  type="file"
                  accept="audio/*,video/*"
                  onChange={(e) => {
                    const f = e.target.files?.[0] || null;
                    setSelectedFile(f);
                    if (f && !uploadTitle) {
                      setUploadTitle(f.name.replace(/\.[^/.]+$/, ""));
                    }
                  }}
                  className="hidden"
                />
              </label>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-5 py-2.5 rounded-full text-xs font-medium text-[#5C5349] hover:bg-[#F3EDE2] transition cursor-pointer"
                >
                  Отмена
                </button>
                <button
                  type="submit"
                  disabled={loading || !selectedFile}
                  className="inline-flex items-center gap-2 px-6 py-2.5 rounded-full text-xs font-medium bg-[#C86D51] text-white hover:bg-[#B45C40] disabled:opacity-60 transition cursor-pointer"
                >
                  {loading ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Обрабатываем...
                    </>
                  ) : (
                    <>Загрузить и распознать</>
                  )}
                </button>
              </div>
            </form>
          )}

          {mode === "recorder" && (
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-[#423B36] mb-1.5">
                  Название звонка
                </label>
                <input
                  type="text"
                  value={recorderTitle}
                  onChange={(e) => setRecorderTitle(e.target.value)}
                  className="w-full px-5 py-2.5 rounded-full text-xs bg-[#F6F1E7] border border-[#E2D9C8] focus:outline-none focus:border-[#C86D51]"
                />
              </div>

              <div className="p-6 rounded-[28px] bg-[#F5EFE6] border border-[#E2D9C8] text-center space-y-3">
                {isRecordingTab ? (
                  <>
                    <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-[#C86D51] text-white text-xs font-medium">
                      <Radio className="w-3.5 h-3.5 animate-pulse" />
                      Идет запись • {Math.floor(recordingSeconds / 60)}:
                      {String(recordingSeconds % 60).padStart(2, "0")}
                    </div>
                    <div>
                      <button
                        type="button"
                        onClick={stopTabRecording}
                        className="inline-flex items-center gap-2 px-6 py-2.5 rounded-full text-xs font-medium bg-[#231F1D] text-white hover:bg-[#38322E] transition cursor-pointer"
                      >
                        <Square className="w-3.5 h-3.5" />
                        Завершить запись
                      </button>
                    </div>
                  </>
                ) : loading ? (
                  <div className="py-4 flex flex-col items-center gap-2">
                    <Loader2 className="w-6 h-6 animate-spin text-[#C86D51]" />
                    <p className="text-xs text-[#423B36]">
                      Сохраняем в облако и собираем транскрибацию...
                    </p>
                  </div>
                ) : (
                  <>
                    <p className="text-sm font-semibold text-[#231F1D]">
                      Захват видео и звука со вкладки звонка
                    </p>
                    <p className="text-xs text-[#6E655A]">
                      Выберите открытую вкладку с Google Meet, Zoom или Teams
                    </p>
                    <button
                      type="button"
                      onClick={startTabRecording}
                      className="inline-flex items-center gap-2 px-6 py-2.5 rounded-full text-xs font-medium bg-[#C86D51] hover:bg-[#B45C40] text-white transition cursor-pointer"
                    >
                      <Radio className="w-4 h-4" />
                      Начать запись вкладки
                    </button>
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
