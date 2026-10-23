import fs from "fs";
import path from "path";
import { db } from "./db";
import {
  detectPlatformFromUrl,
  dispatchMeetingBot,
  normalizeMeetingRoomKey,
  toCanonicalMeetingUrl,
  assignParallelWorkerSlot,
  withRoomDeduplicationLock,
  checkAttendeeBot,
  fetchAttendeeResults,
  requestBotLeave,
} from "./bot-service";
import {
  computeExpirationDate,
  sendMeetingToTelegramChannel,
  telegramMessageLink,
  TG_API,
} from "./storage";
import {
  transcribeMedia,
  generateSummaryAndActionItems,
  mapAttendeeTranscript,
} from "./ai-pipeline";
import { Meeting } from "./types";

const OFFSET_FILE = path.join(process.cwd(), "data", "tg_offset.json");

function getSavedOffset(): number {
  try {
    if (fs.existsSync(OFFSET_FILE)) {
      const raw = JSON.parse(fs.readFileSync(OFFSET_FILE, "utf-8"));
      return typeof raw.offset === "number" ? raw.offset : 0;
    }
  } catch {
    // ignore
  }
  return 0;
}

function saveOffset(offset: number) {
  try {
    const dir = path.dirname(OFFSET_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(OFFSET_FILE, JSON.stringify({ offset }), "utf-8");
  } catch {
    // ignore
  }
}

async function sendTelegramReply(
  token: string,
  chatId: string | number,
  text: string,
  replyMarkup?: any
) {
  try {
    await fetch(`${TG_API}/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: "HTML",
        disable_web_page_preview: true,
        reply_markup: replyMarkup,
      }),
    });
  } catch (err) {
    console.error("Telegram sendMessage error:", err);
  }
}

const completingMeetings = new Set<string>();

/**
 * Пользователь нажал «Завершить»: просим бота Attendee выйти.
 * Запись, транскрипт и отправку в Telegram доделает фоновый опрос, когда бот дойдёт до ended.
 */
export async function finishMeetingRecording(meetingId: string) {
  const meeting = db.getMeetingById(meetingId);
  if (!meeting?.botId || meeting.status === "completed") return meeting;
  await requestBotLeave(meeting.botId, db.getSettings());
  return db.updateMeeting(meetingId, {
    status: "processing",
    statusMessage: "Бот выходит из звонка, запись обрабатывается. Видео и конспект придут в Telegram.",
  });
}

/**
 * Бот Attendee закончил (state=ended): забираем транскрипт с реальными именами,
 * собираем конспект и задачи, отправляем видео + конспект в Telegram-канал.
 */
export async function completeMeetingAndSendToTelegram(
  meetingId: string
): Promise<Meeting | undefined> {
  const meeting = db.getMeetingById(meetingId);
  if (!meeting?.botId || meeting.status === "completed") return meeting;
  if (completingMeetings.has(meetingId)) return meeting;
  completingMeetings.add(meetingId);

  try {
    const settings = db.getSettings();
    db.updateMeeting(meetingId, {
      status: "processing",
      statusMessage: "Собираем транскрипт, конспект и задачи...",
    });

    const { recordingUrl, recordingStartMs, transcript: utterances } =
      await fetchAttendeeResults(meeting.botId, settings);
    const { speakers, transcript, duration } = mapAttendeeTranscript(
      utterances,
      recordingStartMs
    );

    const { summary, actionItems, updatedSpeakers } =
      await generateSummaryAndActionItems(
        meeting.id,
        meeting.title,
        speakers,
        transcript,
        settings
      );

    let updated = db.updateMeeting(meetingId, {
      status: "completed",
      statusMessage: recordingUrl
        ? "Запись завершена. Видео и конспект отправлены в Telegram."
        : "Встреча завершена, но видеозаписи нет — сохранён только транскрипт.",
      mediaType: recordingUrl ? "video" : "none",
      storageProvider: "telegram_cloud",
      localDiskBytes: 0,
      videoExpiresAt: computeExpirationDate(settings.retentionDays || 30),
      videoCleanedUp: false,
      duration,
      speakers: updatedSpeakers || speakers,
      transcript,
      summary,
      actionItems,
      chatHistory: [
        {
          id: `msg-${Date.now()}`,
          role: "assistant",
          content: `Запись встречи «${meeting.title}» завершена. Имена участников взяты из самой встречи.`,
          createdAt: new Date().toISOString(),
        },
      ],
    });

    if (updated && settings.telegramBotToken) {
      const tgResult = await sendMeetingToTelegramChannel(
        updated,
        settings,
        recordingUrl
      );
      if (tgResult.ok) {
        updated = db.updateMeeting(meetingId, {
          cloudFileId: tgResult.messageId,
          mediaUrl: tgResult.messageLink,
        });
      } else {
        console.error("Telegram upload failed:", tgResult.error);
      }
    }

    return updated;
  } catch (err: any) {
    console.error("Meeting completion failed:", err);
    return db.updateMeeting(meetingId, {
      status: "failed",
      statusMessage: `Не удалось обработать запись: ${err?.message || err}`,
    });
  } finally {
    completingMeetings.delete(meetingId);
  }
}

/**
 * Извлекает ссылку на Zoom / Google Meet / Microsoft Teams из любого сообщения в Telegram
 */
function extractMeetingUrlFromText(text: string): string | null {
  const urlRegex = /(https?:\/\/[^\s]+)/gi;
  const matches = text.match(urlRegex) || [];
  for (const raw of matches) {
    const lower = raw.toLowerCase();
    if (
      lower.includes("zoom.us") ||
      lower.includes("zoom.com") ||
      lower.includes("meet.google.com") ||
      lower.includes("teams.microsoft.com") ||
      lower.includes("teams.live.com")
    ) {
      return raw.replace(/[.,;!?)]+$/, "");
    }
  }

  // Также проверяем ссылки без https:// (например meet.google.com/abc-defg-hij или zoom.us/j/123456)
  const bareMatch = text.match(
    /((?:meet\.google\.com|[\w.-]*zoom\.us|teams\.microsoft\.com|teams\.live\.com)\/[^\s]+)/i
  );
  if (bareMatch) {
    return `https://${bareMatch[1].replace(/[.,;!?)]+$/, "")}`;
  }

  return null;
}

export async function handleIncomingTelegramUpdate(update: any) {
  const settings = db.getSettings();
  const token = (settings.telegramBotToken || "").trim();
  if (!token) return;

  // 1. Обработка нажатия на inline-кнопку «Завершить запись и получить выжимку» прямо в Telegram
  if (update.callback_query) {
    const cb = update.callback_query;
    const data: string = cb.data || "";
    const chatId = cb.message?.chat?.id;

    if (data.startsWith("finish:") && chatId) {
      const meetingId = data.replace("finish:", "");
      await fetch(
        `${TG_API}/bot${token}/answerCallbackQuery`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            callback_query_id: cb.id,
            text: "Завершаем запись и собираем выжимку...",
          }),
        }
      ).catch(() => {});

      try {
        await finishMeetingRecording(meetingId);
        await sendTelegramReply(
          token,
          chatId,
          "⏳ <b>Бот выходит из звонка.</b>\nКогда запись обработается, видео и конспект придут в канал."
        );
      } catch (err: any) {
        await sendTelegramReply(
          token,
          chatId,
          `⚠️ Не удалось остановить бота: ${err?.message || err}`
        );
      }
    }
    return;
  }

  // Если бота только что добавили администратором в канал или супергруппу — автоматически запоминаем ID этого канала как основное хранилище!
  if (update.my_chat_member?.chat?.id) {
    const memberChat = update.my_chat_member.chat;
    if (memberChat.type === "channel" || memberChat.type === "supergroup") {
      const channelId = String(memberChat.id);
      db.updateSettings({
        storageProvider: "telegram_cloud",
        telegramChatId: channelId,
      });
      await sendTelegramReply(
        token,
        channelId,
        `✅ <b>Бот Keri подключен к «${memberChat.title || "KeriBot"}»!</b>\n\n` +
          `• Скидывайте сюда (или в личку боту @keriaibot) любую ссылку на <b>Zoom, Google Meet или Teams</b> — я сам зайду на встречу и начну запись.\n` +
          `• Все видеозаписи встреч, транскрибации по участникам и задачи будут автоматически сохраняться здесь.`
      );
    }
    return;
  }

  const msg = update.message || update.channel_post;
  if (!msg || !msg.chat?.id) return;

  const chatId = String(msg.chat.id);
  const senderName =
    [msg.from?.first_name, msg.from?.last_name].filter(Boolean).join(" ") ||
    msg.from?.username ||
    msg.chat?.title ||
    "Telegram";

  // Если канал еще не настроен, сохраняем текущий чат как хранилище
  if (!settings.telegramChatId) {
    db.updateSettings({
      storageProvider: "telegram_cloud",
      telegramChatId: chatId,
    });
  }

  const text: string = (msg.text || msg.caption || "").trim();

  // Команда /start
  if (text === "/start") {
    await sendTelegramReply(
      token,
      chatId,
      `👋 <b>Привет! Я Keri — твой ассистент встреч.</b>\n\n` +
        `Просто <b>скинь мне сюда ссылку</b> на любую встречу:\n` +
        `• Google Meet\n` +
        `• Zoom\n` +
        `• Microsoft Teams\n\n` +
        `Я сам зайду на звонок, запишу видео, распознаю каждого участника по имени и пришлю сюда готовую видеозапись, выжимку и задачи!\n` +
        `Также можешь скинуть сюда любое голосовое, аудио или видео — я сделаю транскрибацию и конспект.`
    );
    return;
  }

  // 2. Если пользователь скинул ссылку на встречу (Zoom / Google Meet / Teams) прямо в Telegram!
  const detectedUrl = extractMeetingUrlFromText(text);
  if (detectedUrl) {
    const canonicalUrl = toCanonicalMeetingUrl(detectedUrl);
    const roomKey = normalizeMeetingRoomKey(canonicalUrl);

    try {
      const result = await withRoomDeduplicationLock(roomKey, async () => {
        const existingActive = db.findActiveMeetingByRoomKey(roomKey);

        if (existingActive) {
          const currentRequesters = existingActive.requesters || [];
          const alreadyAdded = currentRequesters.some(
            (r) => r.name.toLowerCase() === senderName.toLowerCase()
          );
          const updatedRequesters = alreadyAdded
            ? currentRequesters
            : [
                ...currentRequesters,
                {
                  name: senderName,
                  requestedAt: new Date().toISOString(),
                },
              ];

          const nextDedupHits = (existingActive.deduplicationHits || 0) + 1;
          const updatedMeeting = db.updateMeeting(existingActive.id, {
            requesters: updatedRequesters,
            deduplicationHits: nextDedupHits,
          });

          return {
            meeting: updatedMeeting || existingActive,
            deduplicated: true,
          };
        }

        const allMeetings = db.getMeetings();
        const workerSlot = assignParallelWorkerSlot(allMeetings);
        const platform = detectPlatformFromUrl(canonicalUrl);
        const meetingId = `mtg-${Date.now()}-s${workerSlot}`;
        const platformLabel =
          platform === "google_meet"
            ? "Google Meet"
            : platform === "zoom"
            ? "Zoom"
            : "Microsoft Teams";
        const meetingTitle = `Встреча ${platformLabel} (${
          roomKey.split(":")[1] || "Live"
        })`;

        const botDispatch = await dispatchMeetingBot(
          canonicalUrl,
          settings.botName || "Keri Notetaker",
          workerSlot,
          settings
        );

        const newMeeting: Meeting = {
          id: meetingId,
          title: meetingTitle,
          date: new Date().toISOString(),
          duration: 0,
          platform,
          status: botDispatch.status,
          statusMessage: botDispatch.message,
          meetingUrl: canonicalUrl,
          normalizedRoomKey: roomKey,
          botId: botDispatch.botId,
          workerSlot,
          requesters: [
            {
              name: senderName,
              requestedAt: new Date().toISOString(),
            },
          ],
          deduplicationHits: 0,
          mediaType: "video",
          storageProvider: "telegram_cloud",
          localDiskBytes: 0,
          videoExpiresAt: computeExpirationDate(settings.retentionDays || 30),
          videoCleanedUp: false,
          speakers: [],
          transcript: [],
          summary: {
            overview: botDispatch.message,
            keyDecisions: [],
            chapters: [],
            risksOrBlockers: [],
            followUpEmailDraft: "",
          },
          actionItems: [],
          chatHistory: [],
          tags: [`Поток #${workerSlot}`, "Из Telegram"],
        };

        db.saveMeeting(newMeeting);
        return { meeting: newMeeting, deduplicated: false };
      });

      if (result.deduplicated) {
        await sendTelegramReply(
          token,
          chatId,
          `🛡 <b>Эта встреча (${roomKey}) уже записывается в потоке #${
            result.meeting.workerSlot || 1
          }!</b>\n` +
            `Второй бот не запущен, чтобы не дублировать запись — вы (${senderName}) подключены к текущему потоку.\n\n` +
            `По окончании звонка видеозапись и конспект придут сюда.`,
          {
            inline_keyboard: [
              [
                {
                  text: "⏹ Завершить запись и получить конспект",
                  callback_data: `finish:${result.meeting.id}`,
                },
              ],
            ],
          }
        );
      } else {
        await sendTelegramReply(
          token,
          chatId,
          `🎥 <b>Бот ${
            settings.botName || "Keri Notetaker"
          } отправлен на встречу!</b>\n` +
            `• <b>Комната:</b> <code>${roomKey}</code>\n` +
            `• <b>Параллельный поток:</b> #${
              result.meeting.workerSlot || 1
            }\n\n` +
            `👉 <b>Примите бота из Зала ожидания</b> в окне Zoom / Meet / Teams.\n` +
            `Когда встреча закончится, я сам пришлю сюда видеозапись, транскрипт по именам и список задач (или нажмите кнопку ниже, когда захотите остановить запись).`,
          {
            inline_keyboard: [
              [
                {
                  text: "⏹ Завершить запись и получить конспект",
                  callback_data: `finish:${result.meeting.id}`,
                },
              ],
            ],
          }
        );
      }
    } catch (err: any) {
      await sendTelegramReply(
        token,
        chatId,
        `⚠️ Не удалось отправить бота по ссылке: ${
          err?.message || "проверьте ссылку на встречу"
        }`
      );
    }
    return;
  }

  // 3. Если пользователь скинул голосовое сообщение, аудио или видеофайл прямо в Telegram!
  const mediaObj = msg.voice || msg.audio || msg.video || msg.video_note || msg.document;
  if (mediaObj && mediaObj.file_id) {
    try {
      await sendTelegramReply(
        token,
        chatId,
        "🎧 <b>Получил вашу запись!</b>\nРаспознаю участников, делаю транскрибацию и собираю задачи..."
      );

      const fileRes = await fetch(
        `${TG_API}/bot${token}/getFile?file_id=${mediaObj.file_id}`
      );
      if (!fileRes.ok) return;
      const fileData = await fileRes.json();
      const filePath = fileData?.result?.file_path;
      if (!filePath) return;

      // Локальный Bot API (--local) отдаёт абсолютный путь на общем диске — читаем файл напрямую (до 2 ГБ).
      // Облачный Bot API — URL с токеном: качаем сами, наружу (Deepgram, БД) токен не уходит.
      // ponytail: файл целиком в памяти; при многогигабайтных файлах — стримить в Deepgram
      const media = filePath.startsWith("/")
        ? await fs.promises.readFile(filePath)
        : Buffer.from(
            await (await fetch(`${TG_API}/file/bot${token}/${filePath}`)).arrayBuffer()
          );
      const meetingId = `mtg-${Date.now()}`;
      const title =
        text ||
        mediaObj.file_name ||
        `Запись из Telegram (${new Date().toLocaleTimeString("ru-RU", {
          hour: "2-digit",
          minute: "2-digit",
        })})`;

      const { speakers, transcript, duration } = await transcribeMedia(
        {
          buffer: media,
          mimeType: mediaObj.mime_type || (msg.voice ? "audio/ogg" : "video/mp4"),
          meetingTitle: title,
          knownParticipants: [senderName],
        },
        settings
      );

      const { summary, actionItems, updatedSpeakers } =
        await generateSummaryAndActionItems(
          meetingId,
          title,
          speakers,
          transcript,
          settings
        );

      const newMeeting: Meeting = {
        id: meetingId,
        title,
        date: new Date().toISOString(),
        duration,
        platform: "upload",
        status: "completed",
        requesters: [{ name: senderName, requestedAt: new Date().toISOString() }],
        mediaUrl: telegramMessageLink(chatId, String(msg.message_id)),
        cloudFileId: String(msg.message_id),
        mediaType: msg.video || msg.video_note ? "video" : "audio",
        storageProvider: "telegram_cloud",
        localDiskBytes: 0,
        videoExpiresAt: computeExpirationDate(settings.retentionDays || 30),
        videoCleanedUp: false,
        speakers: updatedSpeakers || speakers,
        transcript,
        summary,
        actionItems,
        chatHistory: [],
        tags: ["Из Telegram"],
      };

      db.saveMeeting(newMeeting);

      const tasksList =
        actionItems
          .map((a, i) => `${i + 1}. ${a.title} (${a.assignee})`)
          .join("\n") || "Задач не обнаружено";

      await sendTelegramReply(
        token,
        chatId,
        `✅ <b>Готово! Разбор записи «${title}»:</b>\n\n` +
          `📝 <b>Выжимка:</b>\n${summary.overview}\n\n` +
          `📌 <b>Задачи (Action Items):</b>\n${tasksList}`
      );
    } catch (err) {
      console.error("Error processing Telegram media:", err);
    }
  }
}

/**
 * Фоновая проверка активных ботов Attendee:
 * встреча закончилась сама (все вышли) или по кнопке — забираем запись и шлём в Telegram.
 */
async function checkActiveBotsAutomatically() {
  const settings = db.getSettings();
  if (!settings.attendeeApiUrl || !settings.attendeeApiKey) return;

  const activeMeetings = db
    .getMeetings()
    .filter(
      (m) =>
        (m.status === "bot_joining" ||
          m.status === "recording" ||
          m.status === "processing") &&
        m.botId
    );

  for (const m of activeMeetings) {
    try {
      const st = await checkAttendeeBot(m.botId!, settings);
      if (st.status === "done") {
        // Не ждём: скачивание и загрузка видео может идти минутами, опрос Telegram не должен вставать
        void completeMeetingAndSendToTelegram(m.id);
      } else if (st.status === "failed") {
        db.updateMeeting(m.id, {
          status: "failed",
          statusMessage: `Бот не смог записать встречу (Attendee: ${st.state}).`,
        });
        if (settings.telegramBotToken && settings.telegramChatId) {
          await sendTelegramReply(
            settings.telegramBotToken.trim(),
            settings.telegramChatId,
            `⚠️ <b>Бот не смог записать встречу «${m.title}»</b> (Attendee: ${st.state}).`
          );
        }
      } else if (st.status === "recording" && m.status === "bot_joining") {
        db.updateMeeting(m.id, {
          status: "recording",
          statusMessage: `Поток #${m.workerSlot || 1}: Бот внутри встречи и ведет запись.`,
        });
      }
    } catch (err) {
      console.error(`Attendee status check failed for ${m.id}:`, err);
    }
  }
}

declare global {
  var __keriTelegramPollerStarted: boolean | undefined;
}

export function ensureTelegramPollerStarted() {
  if (globalThis.__keriTelegramPollerStarted) return;
  globalThis.__keriTelegramPollerStarted = true;

  let lastUpdateId = getSavedOffset();
  let tickCount = 0;

  const pollLoop = async () => {
    try {
      const settings = db.getSettings();
      const token = (settings.telegramBotToken || "").trim();

      if (token) {
        const res = await fetch(
          `${TG_API}/bot${token}/getUpdates?offset=${
            lastUpdateId + 1
          }&timeout=1`,
          { cache: "no-store" }
        );
        if (res.ok) {
          const data = await res.json();
          const updates: any[] = data?.result || [];
          for (const upd of updates) {
            if (typeof upd.update_id === "number" && upd.update_id > lastUpdateId) {
              lastUpdateId = upd.update_id;
              saveOffset(lastUpdateId);
            }
            await handleIncomingTelegramUpdate(upd);
          }
        }
      }

      tickCount++;
      if (tickCount % 4 === 0) {
        await checkActiveBotsAutomatically();
      }
    } catch (err) {
      // ignore network hiccups
    } finally {
      setTimeout(pollLoop, 2500);
    }
  };

  pollLoop();
}
