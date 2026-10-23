"use client";

import React, { useState, useEffect } from "react";
import { AppSettings } from "@/lib/types";
import {
  Cloud,
  Check,
  Save,
  Loader2,
  Trash2,
  Calendar,
  Send,
} from "lucide-react";

export default function SettingsView() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedToast, setSavedToast] = useState(false);
  const [cleaningUp, setCleaningUp] = useState(false);
  const [cleanupMsg, setCleanupMsg] = useState("");
  const [testingTg, setTestingTg] = useState(false);
  const [tgStatus, setTgStatus] = useState<{
    ok?: boolean;
    text: string;
  } | null>(null);

  useEffect(() => {
    fetch("/api/settings")
      .then((r) => r.json())
      .then((d) => setSettings(d.settings));
  }, []);

  if (!settings) {
    return (
      <div className="p-8 flex items-center gap-2 text-sm text-[#6E655A]">
        <Loader2 className="w-4 h-4 animate-spin text-[#C86D51]" />
        Загрузка параметров...
      </div>
    );
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(settings),
      });
      const data = await res.json();
      if (data.settings) {
        setSettings(data.settings);
        setSavedToast(true);
        setTimeout(() => setSavedToast(false), 2500);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleTestTelegram = async () => {
    setTestingTg(true);
    setTgStatus(null);
    try {
      const res = await fetch("/api/meetings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "test_telegram_connection",
          telegramBotToken: settings.telegramBotToken,
          telegramChatId: settings.telegramChatId,
        }),
      });
      const data = await res.json();
      if (data.ok) {
        setSettings({
          ...settings,
          storageProvider: "telegram_cloud",
          telegramChatId: data.chatId,
        });
        setTgStatus({
          ok: true,
          text: `Успешно подключено к каналу/группе «${data.chatTitle}» (ID: ${data.chatId})! В канал отправлено тестовое сообщение.`,
        });
      } else {
        setTgStatus({
          ok: false,
          text:
            data.error ||
            "Бот @keriaibot еще не видит канал. Добавьте @keriaibot в ваш канал/группу как Администратора и отправьте туда любое сообщение (например «Тест»), затем нажмите эту кнопку снова.",
        });
      }
    } finally {
      setTestingTg(false);
    }
  };

  const handleManualCleanup = async () => {
    setCleaningUp(true);
    setCleanupMsg("");
    try {
      const res = await fetch("/api/meetings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "cleanup_expired_videos" }),
      });
      const data = await res.json();
      setCleanupMsg(
        data.message ||
          `Проверены все записи старше ${settings.retentionDays} дн. (конспекты сохранены).`
      );
    } finally {
      setCleaningUp(false);
    }
  };

  return (
    <form
      onSubmit={handleSave}
      className="max-w-4xl space-y-6 pb-12 overflow-y-auto"
    >
      {/* Верхняя карточка сохранения */}
      <div className="p-7 rounded-[32px] bg-[#FDFBF7] border border-[#E6DFD3] flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1 max-w-xl">
          <h2 className="text-lg font-semibold text-[#231F1D]">
            Хранилище видео (Telegram / Google Drive) и автоочистка раз в месяц
          </h2>
          <p className="text-xs text-[#6E655A] leading-relaxed">
            Записи встреч и конспекты сохраняются напрямую в ваш закрытый
            Telegram-канал (бесплатно и безлимитно) или Google Drive. Через 30
            дней старые видеофайлы стираются автоматически, а текст
            транскрибации и задачи остаются навсегда.
          </p>
        </div>

        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-2 px-6 py-3 rounded-full text-xs font-medium bg-[#C86D51] hover:bg-[#B45C40] text-white transition cursor-pointer"
        >
          {saving ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : savedToast ? (
            <Check className="w-4 h-4" />
          ) : (
            <Save className="w-4 h-4" />
          )}
          {savedToast ? "Сохранено" : "Сохранить настройки"}
        </button>
      </div>

      {/* Секция 1: Выбор хранилища (Telegram Cloud / Google Drive) */}
      <div className="p-7 rounded-[32px] bg-[#FDFBF7] border border-[#E6DFD3] space-y-5">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-full bg-[#F5EFE6] flex items-center justify-center text-[#C86D51]">
            <Cloud className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-base font-semibold text-[#231F1D]">
              Куда сохранять видеозаписи встреч и конспекты
            </h3>
            <p className="text-xs text-[#6E655A]">
              Бесплатное безлимитное хранение в Telegram-канале или Google Drive
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {[
            {
              id: "telegram_cloud",
              title: "Закрытый канал Telegram (Бесплатно и безлимитно)",
              desc: "Бот @keriaibot автоматически отправляет видеозапись встречи, список участников, выжимку и задачи в ваш закрытый канал.",
            },
            {
              id: "google_drive",
              title: "Google Drive (15 ГБ бесплатно / 100 ГБ Google One)",
              desc: "Все видео складываются в папку на вашем Google Диске и стираются через 30 дней.",
            },
            {
              id: "cloudflare_r2",
              title: "Cloudflare R2 / S3 (Объектное хранилище)",
              desc: "Первые 10 ГБ бесплатно навсегда, поддержка любых S3-совместимых бакетов.",
            },
            {
              id: "cloudinary",
              title: "Cloudinary Video Cloud (до 25 ГБ бесплатно)",
              desc: "Облачный видеохостинг с быстрой перемоткой по таймкодам.",
            },
          ].map((opt) => (
            <div
              key={opt.id}
              onClick={() =>
                setSettings({
                  ...settings,
                  storageProvider: opt.id as AppSettings["storageProvider"],
                })
              }
              className={`p-5 rounded-[26px] border cursor-pointer transition ${
                settings.storageProvider === opt.id
                  ? "border-[#C86D51] bg-[#FAF2ED]"
                  : "border-[#E6DFD3] bg-[#FAF7F2] hover:border-[#D0C3B0]"
              }`}
            >
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-xs font-semibold text-[#231F1D]">
                  {opt.title}
                </span>
                <span
                  className={`w-4 h-4 rounded-full border flex items-center justify-center ${
                    settings.storageProvider === opt.id
                      ? "border-[#C86D51] bg-[#C86D51]"
                      : "border-[#B8AEA0]"
                  }`}
                >
                  {settings.storageProvider === opt.id && (
                    <span className="w-1.5 h-1.5 rounded-full bg-white" />
                  )}
                </span>
              </div>
              <p className="text-xs text-[#6E655A] leading-relaxed">
                {opt.desc}
              </p>
            </div>
          ))}
        </div>

        {/* Поля для безлимитного Telegram Cloud */}
        {settings.storageProvider === "telegram_cloud" && (
          <div className="space-y-4 pt-3 border-t border-[#EAE3D5]">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-[#423B36] mb-1.5">
                  Токен Telegram-бота (@BotFather)
                </label>
                <input
                  type="password"
                  placeholder="8960521575:AAH..."
                  value={settings.telegramBotToken}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      telegramBotToken: e.target.value,
                    })
                  }
                  className="w-full px-4 py-2.5 rounded-full text-xs bg-[#F6F1E7] border border-[#E2D9C8] focus:outline-none focus:border-[#C86D51]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#423B36] mb-1.5">
                  ID канала или группы (например -1004444844863 или -4444844863)
                </label>
                <input
                  type="text"
                  placeholder="-100..."
                  value={settings.telegramChatId}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      telegramChatId: e.target.value,
                    })
                  }
                  className="w-full px-4 py-2.5 rounded-full text-xs bg-[#F6F1E7] border border-[#E2D9C8] focus:outline-none focus:border-[#C86D51]"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-[22px] bg-[#F6F1E7] border border-[#E6DFD3]">
              <div className="text-xs text-[#5C5349] max-w-xl">
                <strong>Важно:</strong> добавьте вашего бота{" "}
                <span className="font-mono text-[#C86D51]">@keriaibot</span> в
                ваш Telegram-канал или группу как{" "}
                <strong>Администратора</strong> и напишите в канал любое слово
                (например «Старт»), затем нажмите кнопку справа:
              </div>
              <button
                type="button"
                onClick={handleTestTelegram}
                disabled={testingTg}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full text-xs font-medium bg-[#231F1D] text-white hover:bg-[#C86D51] transition cursor-pointer shrink-0"
              >
                {testingTg ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
                Проверить и привязать канал
              </button>
            </div>

            {tgStatus && (
              <div
                className={`p-4 rounded-[22px] text-xs font-medium ${
                  tgStatus.ok
                    ? "bg-[#EBF3EE] text-[#355947] border border-[#D3E4DA]"
                    : "bg-[#F9E8E4] text-[#9E3A26] border border-[#E8C5BC]"
                }`}
              >
                {tgStatus.text}
              </div>
            )}
          </div>
        )}

        {/* Поля для Google Drive */}
        {settings.storageProvider === "google_drive" && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t border-[#EAE3D5]">
            <div>
              <label className="block text-xs font-medium text-[#423B36] mb-1.5">
                Google Drive OAuth / Access Token
              </label>
              <input
                type="password"
                placeholder="ya29.a0AfH6SM..."
                value={settings.googleDriveAccessToken}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    googleDriveAccessToken: e.target.value,
                  })
                }
                className="w-full px-4 py-2.5 rounded-full text-xs bg-[#F6F1E7] border border-[#E2D9C8] focus:outline-none focus:border-[#C86D51]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#423B36] mb-1.5">
                ID папки Google Drive (Folder ID — необязательно)
              </label>
              <input
                type="text"
                placeholder="1A2B3C4D5E6F..."
                value={settings.googleDriveFolderId}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    googleDriveFolderId: e.target.value,
                  })
                }
                className="w-full px-4 py-2.5 rounded-full text-xs bg-[#F6F1E7] border border-[#E2D9C8] focus:outline-none focus:border-[#C86D51]"
              />
            </div>
          </div>
        )}
      </div>

      {/* Секция 2: Автоматическое стирание видео через 30 дней */}
      <div className="p-7 rounded-[32px] bg-[#FDFBF7] border border-[#E6DFD3] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-[#F5EFE6] flex items-center justify-center text-[#C86D51]">
              <Calendar className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-[#231F1D]">
                Автоматическое стирание старых видеозаписей
              </h3>
              <p className="text-xs text-[#6E655A]">
                Освобождает память каждый месяц (текст и задачи не удаляются)
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleManualCleanup}
            disabled={cleaningUp}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-medium bg-[#F3EDE2] text-[#423B36] hover:bg-[#E6DEC8] transition cursor-pointer"
          >
            {cleaningUp ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Trash2 className="w-3.5 h-3.5 text-[#C86D51]" />
            )}
            Проверить и очистить старые видео сейчас
          </button>
        </div>

        {cleanupMsg && (
          <div className="px-4 py-2.5 rounded-full bg-[#EBF3EE] text-[#355947] text-xs">
            {cleanupMsg}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <span className="text-xs font-medium text-[#5C5349] mr-2">
            Хранить видеофайлы:
          </span>
          {[
            { days: 7, label: "7 дней" },
            { days: 14, label: "14 дней" },
            { days: 30, label: "30 дней (1 месяц — рекомендуется)" },
            { days: 60, label: "60 дней" },
            { days: 90, label: "90 дней" },
          ].map((opt) => (
            <button
              key={opt.days}
              type="button"
              onClick={() =>
                setSettings({ ...settings, retentionDays: opt.days })
              }
              className={`px-4 py-2 rounded-full text-xs font-medium transition cursor-pointer ${
                settings.retentionDays === opt.days
                  ? "bg-[#231F1D] text-white"
                  : "bg-[#F3EDE2] text-[#5C5349] hover:bg-[#E8E0D2]"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Секция 3: Ключи сервисов транскрибации и входа в звонки */}
      <div className="p-7 rounded-[32px] bg-[#FDFBF7] border border-[#E6DFD3] space-y-4">
        <h3 className="text-base font-semibold text-[#231F1D]">
          Ключи для распознавания речи и входа в комнаты встреч
        </h3>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-[#423B36] mb-1.5">
              Deepgram API Key (Транскрибация и спикеры)
            </label>
            <input
              type="password"
              placeholder="Ключ Deepgram..."
              value={settings.deepgramApiKey}
              onChange={(e) =>
                setSettings({ ...settings, deepgramApiKey: e.target.value })
              }
              className="w-full px-4 py-2.5 rounded-full text-xs bg-[#F6F1E7] border border-[#E2D9C8] focus:outline-none focus:border-[#C86D51]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#423B36] mb-1.5">
              Google Gemini API Key (Конспект и задачи)
            </label>
            <input
              type="password"
              placeholder="AIzaSy..."
              value={settings.geminiApiKey}
              onChange={(e) =>
                setSettings({ ...settings, geminiApiKey: e.target.value })
              }
              className="w-full px-4 py-2.5 rounded-full text-xs bg-[#F6F1E7] border border-[#E2D9C8] focus:outline-none focus:border-[#C86D51]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#423B36] mb-1.5">
              Attendee API URL (свой сервер бота для Meet / Zoom / Teams)
            </label>
            <input
              type="text"
              placeholder="http://attendee-app:8000"
              value={settings.attendeeApiUrl}
              onChange={(e) =>
                setSettings({ ...settings, attendeeApiUrl: e.target.value })
              }
              className="w-full px-4 py-2.5 rounded-full text-xs bg-[#F6F1E7] border border-[#E2D9C8] focus:outline-none focus:border-[#C86D51]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#423B36] mb-1.5">
              Attendee API Key
            </label>
            <input
              type="password"
              placeholder="Ключ из Attendee → API Keys..."
              value={settings.attendeeApiKey}
              onChange={(e) =>
                setSettings({ ...settings, attendeeApiKey: e.target.value })
              }
              className="w-full px-4 py-2.5 rounded-full text-xs bg-[#F6F1E7] border border-[#E2D9C8] focus:outline-none focus:border-[#C86D51]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#423B36] mb-1.5">
              Имя записывающего участника в звонке
            </label>
            <input
              type="text"
              value={settings.botName}
              onChange={(e) =>
                setSettings({ ...settings, botName: e.target.value })
              }
              className="w-full px-4 py-2.5 rounded-full text-xs bg-[#F6F1E7] border border-[#E2D9C8] focus:outline-none focus:border-[#C86D51]"
            />
          </div>
        </div>
      </div>
    </form>
  );
}
