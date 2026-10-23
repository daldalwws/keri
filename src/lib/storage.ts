import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import fs from "fs";
import path from "path";
import { Readable } from "stream";
import { pipeline } from "stream/promises";
import { AppSettings, Meeting, StorageProviderType } from "./types";

// Адрес Bot API: облачный по умолчанию, в docker-compose — локальный сервер (лимит 2 ГБ)
export const TG_API = (
  process.env.TELEGRAM_API_BASE || "https://api.telegram.org"
).replace(/\/+$/, "");
// Папка, общая с контейнером telegram-bot-api (--local): туда кладём запись для file:// отправки
const TG_SHARED_DIR = process.env.TELEGRAM_SHARED_DIR || "";

export interface CloudUploadResult {
  mediaUrl?: string;
  cloudFileId?: string;
  storageProvider: StorageProviderType;
  cloudSizeBytes: number;
  localDiskBytes: number;
  videoExpiresAt: string;
}

export function computeExpirationDate(retentionDays: number = 30): string {
  const days = Math.max(1, retentionDays || 30);
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
}

/**
 * Автоматически проверяет и находит правильный Chat ID канала или группы в Telegram:
 * 1) Пробует введенный пользователем ID (например -4444844863)
 * 2) Пробует супергрупповой/канальный префикс -100 (например -1004444844863)
 * 3) Опрашивает getUpdates у бота (@keriaibot), чтобы автоматически подхватить канал/группу, куда добавили бота!
 */
export async function resolveTelegramChatId(
  botToken: string,
  configuredChatId: string
): Promise<{ chatId: string; chatTitle?: string; ok: boolean; error?: string }> {
  const token = botToken.trim();
  const rawId = (configuredChatId || "").trim();
  const digitsOnly = rawId.replace(/^-100/, "").replace(/^-/, "");

  const candidates: string[] = [];
  if (rawId) {
    if (digitsOnly && !rawId.startsWith("-100") && rawId.startsWith("-")) {
      candidates.push(`-100${digitsOnly}`);
    }
    candidates.push(rawId);
    if (digitsOnly && !rawId.startsWith("-")) {
      candidates.push(`-100${digitsOnly}`);
      candidates.push(`-${digitsOnly}`);
    }
  }

  for (const cand of candidates) {
    try {
      const res = await fetch(
        `${TG_API}/bot${token}/getChat?chat_id=${encodeURIComponent(
          cand
        )}`
      );
      if (res.ok) {
        const data = await res.json();
        if (data.ok && data.result?.id) {
          return {
            chatId: String(data.result.id),
            chatTitle:
              data.result.title ||
              data.result.username ||
              data.result.first_name ||
              "Telegram чат",
            ok: true,
          };
        }
      }
    } catch {
      // continue
    }
  }

  return {
    chatId: rawId,
    ok: false,
    error:
      "Бот @keriaibot еще не видит этот канал/группу. Добавьте бота @keriaibot в ваш канал/группу как Администратора и напишите в канал любое тестовое сообщение (например «Тест»), чтобы бот обнаружил канал!",
  };
}

/**
 * Ссылка на сообщение в канале/супергруппе без токена бота.
 * Для личных чатов публичной ссылки нет — возвращаем undefined.
 */
export function telegramMessageLink(chatId: string, messageId: string) {
  return chatId.startsWith("-100") && messageId
    ? `https://t.me/c/${chatId.slice(4)}/${messageId}`
    : undefined;
}

/**
 * Отправляет запись встречи (видео + конспект + участники + задачи) в Telegram-канал.
 * videoUrl — откуда скачать запись (presigned-ссылка MinIO/S3, видна только изнутри сервера).
 * С локальным Bot API (--local, TELEGRAM_SHARED_DIR) лимит 2 ГБ, с облачным — 50 МБ.
 */
export async function sendMeetingToTelegramChannel(
  meeting: Meeting,
  settings: AppSettings,
  videoUrl?: string
): Promise<{ ok: boolean; messageId?: string; messageLink?: string; error?: string }> {
  if (!settings.telegramBotToken) {
    return { ok: false, error: "Не указан токен Telegram-бота" };
  }

  const token = settings.telegramBotToken.trim();
  const resolved = await resolveTelegramChatId(
    token,
    settings.telegramChatId || ""
  );
  if (!resolved.ok) {
    return { ok: false, error: resolved.error };
  }

  const targetChatId = resolved.chatId;
  const speakersList =
    (meeting.speakers || []).map((s) => s.name).join(", ") || "Участники";
  const tasksList =
    (meeting.actionItems || [])
      .map((a, i) => `${i + 1}. ${a.title} (${a.assignee})`)
      .join("\n") || "Нет задач";

  const captionText =
    `📹 <b>${meeting.title}</b>\n` +
    `👥 <b>Участники:</b> ${speakersList}\n\n` +
    `📝 <b>Выжимка:</b>\n${(meeting.summary?.overview || "").slice(0, 450)}\n\n` +
    `✅ <b>Задачи:</b>\n${tasksList.slice(0, 350)}`;

  const done = (data: any) => {
    const messageId = String(data?.result?.message_id || "");
    return {
      ok: true,
      messageId,
      messageLink: telegramMessageLink(targetChatId, messageId),
    };
  };

  try {
    if (videoUrl) {
      const media = await fetch(videoUrl);
      if (!media.ok || !media.body) {
        throw new Error(`Не удалось скачать запись (${media.status})`);
      }
      const sizeBytes = Number(media.headers.get("content-length") || 0);

      if (TG_SHARED_DIR) {
        // Локальный Bot API читает файл с общего диска: file:// путь, до 2 ГБ, без загрузки в память
        await fs.promises.mkdir(TG_SHARED_DIR, { recursive: true });
        const filePath = path.join(TG_SHARED_DIR, `${meeting.id}.mp4`);
        try {
          await pipeline(
            Readable.fromWeb(media.body as any),
            fs.createWriteStream(filePath)
          );
          const res = await fetch(`${TG_API}/bot${token}/sendVideo`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              chat_id: targetChatId,
              video: `file://${filePath}`,
              caption: captionText.slice(0, 1020),
              parse_mode: "HTML",
              supports_streaming: true,
            }),
          });
          if (res.ok) return done(await res.json());
          console.error("Telegram sendVideo (local) error:", await res.text());
        } finally {
          await fs.promises.rm(filePath, { force: true });
        }
      } else if (sizeBytes && sizeBytes <= 49 * 1024 * 1024) {
        // Облачный Bot API: multipart до 50 МБ
        const formData = new FormData();
        formData.append("chat_id", targetChatId);
        formData.append("caption", captionText.slice(0, 1020));
        formData.append("parse_mode", "HTML");
        formData.append("video", await media.blob(), `${meeting.id}.mp4`);
        const res = await fetch(`${TG_API}/bot${token}/sendVideo`, {
          method: "POST",
          body: formData,
        });
        if (res.ok) return done(await res.json());
        console.error("Telegram sendVideo error:", await res.text());
      } else {
        await media.body.cancel();
        console.error(
          `Запись ${sizeBytes} байт больше 50 МБ, а TELEGRAM_SHARED_DIR не задан — отправляю только конспект.`
        );
      }
    }

    // Видео не ушло (или его нет) — отправляем конспект текстом
    const msgRes = await fetch(`${TG_API}/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: targetChatId,
        text:
          captionText +
          (videoUrl ? "\n\n⚠️ Видео не удалось загрузить в Telegram." : ""),
        parse_mode: "HTML",
      }),
    });

    if (msgRes.ok) return done(await msgRes.json());
    return { ok: false, error: await msgRes.text() };
  } catch (err: any) {
    return { ok: false, error: err?.message || "Ошибка отправки в Telegram" };
  }
}

export async function uploadMediaToCloud(
  buffer: Buffer,
  fileName: string,
  mimeType: string,
  settings: AppSettings
): Promise<CloudUploadResult> {
  const safeName = `${Date.now()}-${fileName.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
  const videoExpiresAt = computeExpirationDate(settings.retentionDays || 30);

  // 1. TELEGRAM CLOUD STORAGE (Бесплатное безлимитное хранение в Telegram-канале)
  if (
    settings.storageProvider === "telegram_cloud" &&
    settings.telegramBotToken
  ) {
    try {
      const token = settings.telegramBotToken.trim();
      const resolved = await resolveTelegramChatId(
        token,
        settings.telegramChatId || ""
      );
      if (resolved.ok) {
        const formData = new FormData();
        formData.append("chat_id", resolved.chatId);
        const blob = new Blob([new Uint8Array(buffer)], { type: mimeType });
        formData.append("video", blob, safeName);
        formData.append("caption", `📹 Запись встречи: ${fileName}`);

        const tgRes = await fetch(
          `${TG_API}/bot${token}/sendVideo`,
          {
            method: "POST",
            body: formData,
          }
        );

        if (tgRes.ok) {
          const tgData = await tgRes.json();
          const messageId = String(tgData?.result?.message_id || "");
          return {
            // Ссылка без токена бота (getFile-URL содержит токен и живёт 1 час)
            mediaUrl: telegramMessageLink(resolved.chatId, messageId),
            cloudFileId: messageId,
            storageProvider: "telegram_cloud",
            cloudSizeBytes: buffer.byteLength,
            localDiskBytes: 0,
            videoExpiresAt,
          };
        }
      }
    } catch (err) {
      console.error("Telegram Cloud upload error:", err);
    }
  }

  // 2. GOOGLE DRIVE STORAGE
  if (
    settings.storageProvider === "google_drive" &&
    settings.googleDriveAccessToken
  ) {
    try {
      const metadata: Record<string, any> = {
        name: safeName,
        mimeType,
      };
      if (settings.googleDriveFolderId) {
        metadata.parents = [settings.googleDriveFolderId.trim()];
      }

      const boundary = "-------keri_gdrive_boundary";
      const delimiter = `\r\n--${boundary}\r\n`;
      const closeDelim = `\r\n--${boundary}--`;

      const metaPart =
        delimiter +
        "Content-Type: application/json; charset=UTF-8\r\n\r\n" +
        JSON.stringify(metadata) +
        delimiter +
        `Content-Type: ${mimeType}\r\n\r\n`;

      const multipartBody = Buffer.concat([
        Buffer.from(metaPart, "utf-8"),
        buffer,
        Buffer.from(closeDelim, "utf-8"),
      ]);

      const uploadRes = await fetch(
        "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,webContentLink,webViewLink",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${settings.googleDriveAccessToken}`,
            "Content-Type": `multipart/related; boundary=${boundary}`,
          },
          body: new Uint8Array(multipartBody),
        }
      );

      if (uploadRes.ok) {
        const fileData = await uploadRes.json();
        const fileId = fileData.id;

        await fetch(
          `https://www.googleapis.com/drive/v3/files/${fileId}/permissions`,
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${settings.googleDriveAccessToken}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ role: "reader", type: "anyone" }),
          }
        ).catch(() => {});

        const directStreamUrl = `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media&key=${settings.googleDriveAccessToken}`;

        return {
          mediaUrl: fileData.webContentLink || directStreamUrl,
          cloudFileId: fileId,
          storageProvider: "google_drive",
          cloudSizeBytes: buffer.byteLength,
          localDiskBytes: 0,
          videoExpiresAt,
        };
      }
    } catch (err) {
      console.error("Google Drive upload error:", err);
    }
  }

  // 3. Cloudflare R2 / S3
  if (
    (settings.storageProvider === "cloudflare_r2" ||
      settings.storageProvider === "s3_custom") &&
    settings.s3Endpoint &&
    settings.s3Bucket &&
    settings.s3AccessKeyId &&
    settings.s3SecretAccessKey
  ) {
    const s3 = new S3Client({
      region: settings.s3Region || "auto",
      endpoint: settings.s3Endpoint,
      credentials: {
        accessKeyId: settings.s3AccessKeyId,
        secretAccessKey: settings.s3SecretAccessKey,
      },
    });

    const key = `meetings/${safeName}`;
    await s3.send(
      new PutObjectCommand({
        Bucket: settings.s3Bucket,
        Key: key,
        Body: buffer,
        ContentType: mimeType,
      })
    );

    let mediaUrl = "";
    if (settings.s3PublicUrl) {
      mediaUrl = `${settings.s3PublicUrl.replace(/\/$/, "")}/${key}`;
    } else {
      mediaUrl = await getSignedUrl(
        s3,
        new GetObjectCommand({
          Bucket: settings.s3Bucket,
          Key: key,
        }),
        { expiresIn: 604800 }
      );
    }

    return {
      mediaUrl,
      cloudFileId: key,
      storageProvider: settings.storageProvider,
      cloudSizeBytes: buffer.byteLength,
      localDiskBytes: 0,
      videoExpiresAt,
    };
  }

  // 4. Cloudinary Video Cloud
  if (
    settings.storageProvider === "cloudinary" &&
    settings.cloudinaryCloudName &&
    settings.cloudinaryUploadPreset
  ) {
    const formData = new FormData();
    const blob = new Blob([new Uint8Array(buffer)], { type: mimeType });
    formData.append("file", blob, safeName);
    formData.append("upload_preset", settings.cloudinaryUploadPreset);

    const res = await fetch(
      `https://api.cloudinary.com/v1_1/${settings.cloudinaryCloudName}/video/upload`,
      {
        method: "POST",
        body: formData,
      }
    );

    if (res.ok) {
      const data = await res.json();
      return {
        mediaUrl: data.secure_url,
        cloudFileId: data.public_id,
        storageProvider: "cloudinary",
        cloudSizeBytes: buffer.byteLength,
        localDiskBytes: 0,
        videoExpiresAt,
      };
    }
  }

  return {
    // Ни одно хранилище не приняло файл — честно сохраняем без видео (только транскрипт)
    mediaUrl: undefined,
    storageProvider: "ephemeral_zero_disk",
    cloudSizeBytes: 0,
    localDiskBytes: 0,
    videoExpiresAt,
  };
}

export async function deleteCloudVideoFile(
  meeting: Meeting,
  settings: AppSettings
): Promise<boolean> {
  try {
    if (
      meeting.storageProvider === "telegram_cloud" &&
      meeting.cloudFileId &&
      settings.telegramBotToken
    ) {
      const resolved = await resolveTelegramChatId(
        settings.telegramBotToken,
        settings.telegramChatId || ""
      );
      if (resolved.ok) {
        await fetch(
          `${TG_API}/bot${settings.telegramBotToken.trim()}/deleteMessage`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              chat_id: resolved.chatId,
              message_id: Number(meeting.cloudFileId),
            }),
          }
        );
      }
    } else if (
      meeting.storageProvider === "google_drive" &&
      meeting.cloudFileId &&
      settings.googleDriveAccessToken
    ) {
      await fetch(
        `https://www.googleapis.com/drive/v3/files/${meeting.cloudFileId}`,
        {
          method: "DELETE",
          headers: {
            Authorization: `Bearer ${settings.googleDriveAccessToken}`,
          },
        }
      );
    } else if (
      (meeting.storageProvider === "cloudflare_r2" ||
        meeting.storageProvider === "s3_custom") &&
      meeting.cloudFileId &&
      settings.s3Endpoint &&
      settings.s3Bucket &&
      settings.s3AccessKeyId &&
      settings.s3SecretAccessKey
    ) {
      const s3 = new S3Client({
        region: settings.s3Region || "auto",
        endpoint: settings.s3Endpoint,
        credentials: {
          accessKeyId: settings.s3AccessKeyId,
          secretAccessKey: settings.s3SecretAccessKey,
        },
      });
      await s3.send(
        new DeleteObjectCommand({
          Bucket: settings.s3Bucket,
          Key: meeting.cloudFileId,
        })
      );
    }
    return true;
  } catch (err) {
    console.error("Error deleting cloud file:", err);
    return false;
  }
}
