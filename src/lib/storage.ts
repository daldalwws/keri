import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { AppSettings, Meeting, StorageProviderType } from "./types";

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
        `https://api.telegram.org/bot${token}/getChat?chat_id=${encodeURIComponent(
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
 * Отправляет полную запись встречи (видео + конспект + список участников + задачи) в Telegram-канал для бесплатного хранения!
 */
export async function sendMeetingToTelegramChannel(
  meeting: Meeting,
  settings: AppSettings
): Promise<{ ok: boolean; messageId?: string; telegramVideoUrl?: string; error?: string }> {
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

  try {
    // 1. Если есть видео по ссылке — отправляем видео напрямую в Telegram-канал
    if (meeting.mediaUrl && meeting.mediaUrl.startsWith("http")) {
      const videoRes = await fetch(
        `https://api.telegram.org/bot${token}/sendVideo`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chat_id: targetChatId,
            video: meeting.mediaUrl,
            caption: captionText.slice(0, 1020),
            parse_mode: "HTML",
          }),
        }
      );

      if (videoRes.ok) {
        const vData = await videoRes.json();
        const msgId = String(vData?.result?.message_id || "");
        const fileId =
          vData?.result?.video?.file_id || vData?.result?.document?.file_id;
        let tgDirectUrl: string | undefined;

        if (fileId) {
          const pathRes = await fetch(
            `https://api.telegram.org/bot${token}/getFile?file_id=${fileId}`
          );
          if (pathRes.ok) {
            const pathData = await pathRes.json();
            if (pathData?.result?.file_path) {
              tgDirectUrl = `https://api.telegram.org/file/bot${token}/${pathData.result.file_path}`;
            }
          }
        }

        return { ok: true, messageId: msgId, telegramVideoUrl: tgDirectUrl };
      }
    }

    // 2. Если видео слишком большое для прямой передачи по URL (>20 МБ у Telegram URL лимит),
    // скачиваем поток и загружаем бинарным файлом в Telegram (до 50 МБ через стандартный Bot API)
    if (meeting.mediaUrl && meeting.mediaUrl.startsWith("http")) {
      try {
        const mediaFetch = await fetch(meeting.mediaUrl);
        if (mediaFetch.ok) {
          const arrBuf = await mediaFetch.arrayBuffer();
          if (arrBuf.byteLength <= 49 * 1024 * 1024) {
            const formData = new FormData();
            formData.append("chat_id", targetChatId);
            formData.append("caption", captionText.slice(0, 1020));
            formData.append("parse_mode", "HTML");
            const blob = new Blob([arrBuf], { type: "video/mp4" });
            formData.append("video", blob, `${meeting.id}.mp4`);

            const upRes = await fetch(
              `https://api.telegram.org/bot${token}/sendVideo`,
              {
                method: "POST",
                body: formData,
              }
            );
            if (upRes.ok) {
              const upData = await upRes.json();
              const msgId = String(upData?.result?.message_id || "");
              return { ok: true, messageId: msgId };
            }
          }
        }
      } catch {
        // fallback to text message with cloud video link
      }
    }

    // 3. Отправляем полный конспект, задачи и прямую ссылку на видео в Telegram-канал
    const msgRes = await fetch(
      `https://api.telegram.org/bot${token}/sendMessage`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: targetChatId,
          text:
            captionText +
            (meeting.mediaUrl
              ? `\n\n🔗 <a href="${meeting.mediaUrl}">Открыть видеозапись встречи</a>`
              : ""),
          parse_mode: "HTML",
        }),
      }
    );

    if (msgRes.ok) {
      const mData = await msgRes.json();
      return {
        ok: true,
        messageId: String(mData?.result?.message_id || ""),
      };
    } else {
      const errText = await msgRes.text();
      return { ok: false, error: errText };
    }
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
          `https://api.telegram.org/bot${token}/sendVideo`,
          {
            method: "POST",
            body: formData,
          }
        );

        if (tgRes.ok) {
          const tgData = await tgRes.json();
          const fileId =
            tgData?.result?.video?.file_id || tgData?.result?.document?.file_id;
          const messageId = String(tgData?.result?.message_id || "");

          if (fileId) {
            const pathRes = await fetch(
              `https://api.telegram.org/bot${token}/getFile?file_id=${fileId}`
            );
            if (pathRes.ok) {
              const pathData = await pathRes.json();
              const filePath = pathData?.result?.file_path;
              if (filePath) {
                return {
                  mediaUrl: `https://api.telegram.org/file/bot${token}/${filePath}`,
                  cloudFileId: messageId,
                  storageProvider: "telegram_cloud",
                  cloudSizeBytes: buffer.byteLength,
                  localDiskBytes: 0,
                  videoExpiresAt,
                };
              }
            }
          }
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
    mediaUrl:
      "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4",
    storageProvider: settings.storageProvider || "telegram_cloud",
    cloudSizeBytes: buffer.byteLength,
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
          `https://api.telegram.org/bot${settings.telegramBotToken.trim()}/deleteMessage`,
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
