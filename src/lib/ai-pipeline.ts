import {
  AppSettings,
  Speaker,
  TranscriptSegment,
  MeetingSummary,
  ActionItem,
  Meeting,
} from "./types";

// Теплая натуральная палитра для участников встречи
const WARM_SPEAKER_COLORS = [
  "#C86D51", // Терракотовый
  "#4A6B5D", // Теплый шалфей
  "#B57C3E", // Янтарная охра
  "#7D5A68", // Пыльная слива
  "#526D78", // Теплый сланец
  "#8C6D46", // Песочный бронзовый
];

export interface TranscriptionResult {
  speakers: Speaker[];
  transcript: TranscriptSegment[];
  duration: number;
}

/**
 * Транскрипт Attendee → формат Keri. Имена спикеров приходят из самой встречи
 * (Meet/Teams/Zoom знают, кто говорит), диаризация не нужна.
 */
export function mapAttendeeTranscript(
  utterances: {
    speaker_name: string;
    speaker_uuid: string;
    timestamp_ms: number;
    duration_ms: number;
    transcription: { transcript?: string } | null;
  }[],
  recordingStartMs?: number
): TranscriptionResult {
  const sorted = [...utterances].sort((a, b) => a.timestamp_ms - b.timestamp_ms);
  // Attendee отдаёт epoch-миллисекунды; таймкоды считаем от начала записи
  const first = sorted[0]?.timestamp_ms ?? 0;
  const base = recordingStartMs ?? (first > 1e12 ? first : 0);
  const speakers: Speaker[] = [];
  const idByUuid = new Map<string, string>();
  const transcript: TranscriptSegment[] = [];

  for (const u of sorted) {
    const text = (u.transcription?.transcript || "").trim();
    if (!text) continue;
    let speakerId = idByUuid.get(u.speaker_uuid);
    if (!speakerId) {
      const n = speakers.length;
      speakerId = `spk-${n + 1}`;
      idByUuid.set(u.speaker_uuid, speakerId);
      speakers.push({
        id: speakerId,
        label: `Speaker ${n}`,
        name: u.speaker_name?.trim() || `Участник ${n + 1}`,
        color: WARM_SPEAKER_COLORS[n % WARM_SPEAKER_COLORS.length],
        autoRecognized: Boolean(u.speaker_name?.trim()),
      });
    }
    transcript.push({
      id: `seg-${transcript.length + 1}`,
      speakerId,
      startTime: Math.max(0, Math.round((u.timestamp_ms - base) / 1000)),
      endTime: Math.max(0, Math.round((u.timestamp_ms - base + u.duration_ms) / 1000)),
      text,
    });
  }

  const duration = transcript.length ? transcript[transcript.length - 1].endTime : 0;
  return { speakers, transcript, duration };
}

/**
 * Автоматически сопоставляет реплики с реальными именами участников встречи:
 * 1) Из списка участников комнаты Google Meet / Zoom / Teams (Attendee)
 * 2) Из контекста самого разговора (обращения по имени, представления)
 */
export function resolveSpeakerNamesFromContext(
  speakers: Speaker[],
  transcript: TranscriptSegment[],
  knownParticipants?: string[]
): Speaker[] {
  const updated = speakers.map((s) => ({ ...s }));

  // 1. Если есть список участников из комнаты звонка (Meet / Zoom / Teams) или календаря
  if (knownParticipants && knownParticipants.length > 0) {
    updated.forEach((spk, idx) => {
      if (knownParticipants[idx]) {
        spk.name = knownParticipants[idx];
        spk.autoRecognized = true;
      }
    });
  }

  // 2. Дополнительно ищем обращения по имени и самопредставления в самом тексте
  for (let i = 0; i < transcript.length; i++) {
    const seg = transcript[i];
    const spk = updated.find((s) => s.id === seg.speakerId);

    // Если спикер говорит "Меня зовут Имя" или "Это Имя"
    const selfIntro = seg.text.match(
      /(?:меня зовут|это говорит|всем привет,?\s*я)\s+([А-ЯЁ][а-яё]{2,15})/i
    );
    if (selfIntro && spk) {
      spk.name = selfIntro[1];
      spk.autoRecognized = true;
    }

    // Если в конце реплики обращаются по имени к следующему говорящему: "Дмитрий, давай ты..."
    if (i + 1 < transcript.length) {
      const nextSeg = transcript[i + 1];
      const nextSpk = updated.find((s) => s.id === nextSeg.speakerId);
      const addressMatch = seg.text.match(
        /([А-ЯЁ][а-яё]{2,15}),\s*(?:давай ты|подскажи|расскажи|что думаешь|как у тебя|передаю слово)/i
      );
      if (
        addressMatch &&
        nextSpk &&
        nextSpk.id !== spk?.id &&
        nextSpk.name.startsWith("Участник")
      ) {
        nextSpk.name = addressMatch[1];
        nextSpk.autoRecognized = true;
      }
    }
  }

  return updated;
}

/**
 * 1. Транскрибация и распознавание спикеров (Deepgram Nova-2 / Groq Whisper / OpenAI Whisper)
 */
export async function transcribeMedia(
  options: {
    mediaUrl?: string;
    buffer?: Buffer;
    mimeType?: string;
    fileName?: string;
    meetingTitle: string;
    knownParticipants?: string[];
  },
  settings: AppSettings
): Promise<TranscriptionResult> {
  // Вариант А: Deepgram API (Nova-2 + Speaker Diarization)
  if (settings.deepgramApiKey && settings.sttProvider !== "groq_whisper") {
    try {
      const params = new URLSearchParams({
        model: "nova-2",
        smart_format: "true",
        diarize: "true",
        utterances: "true",
        detect_language: "true",
        punctuate: "true",
      });

      let res: Response;
      if (options.buffer) {
        res = await fetch(
          `https://api.deepgram.com/v1/listen?${params.toString()}`,
          {
            method: "POST",
            headers: {
              Authorization: `Token ${settings.deepgramApiKey}`,
              "Content-Type": options.mimeType || "audio/mpeg",
            },
            body: new Uint8Array(options.buffer),
          }
        );
      } else if (options.mediaUrl && options.mediaUrl.startsWith("http")) {
        res = await fetch(
          `https://api.deepgram.com/v1/listen?${params.toString()}`,
          {
            method: "POST",
            headers: {
              Authorization: `Token ${settings.deepgramApiKey}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ url: options.mediaUrl }),
          }
        );
      } else {
        throw new Error("No media source provided for Deepgram");
      }

      if (res.ok) {
        const data = await res.json();
        const utterances = data?.results?.utterances || [];
        const duration = Math.round(data?.metadata?.duration || 120);

        const speakerMap = new Map<number, Speaker>();
        const transcript: TranscriptSegment[] = [];

        utterances.forEach((u: any, idx: number) => {
          const spkNum = typeof u.speaker === "number" ? u.speaker : 0;
          if (!speakerMap.has(spkNum)) {
            speakerMap.set(spkNum, {
              id: `spk-${spkNum + 1}`,
              label: `Speaker ${spkNum}`,
              name:
                options.knownParticipants?.[spkNum] ||
                `Участник ${spkNum + 1}`,
              color: WARM_SPEAKER_COLORS[spkNum % WARM_SPEAKER_COLORS.length],
              autoRecognized: Boolean(options.knownParticipants?.[spkNum]),
            });
          }
          const spk = speakerMap.get(spkNum)!;
          transcript.push({
            id: `seg-${idx + 1}`,
            speakerId: spk.id,
            startTime: Math.round(u.start || 0),
            endTime: Math.round(u.end || (u.start || 0) + 5),
            text: (u.transcript || "").trim(),
          });
        });

        if (transcript.length > 0) {
          const resolvedSpeakers = resolveSpeakerNamesFromContext(
            Array.from(speakerMap.values()),
            transcript,
            options.knownParticipants
          );
          return {
            speakers: resolvedSpeakers,
            transcript,
            duration,
          };
        }
      }
    } catch (err) {
      console.error("Deepgram transcription error:", err);
    }
  }

  // Вариант Б: Groq Whisper (бесплатный запасной вариант, если Deepgram не ответил) или OpenAI Whisper
  const isGroq =
    Boolean(settings.groqApiKey) && settings.sttProvider !== "openai_whisper";
  const whisperKey = isGroq ? settings.groqApiKey : settings.openaiApiKey;

  if (whisperKey && options.buffer) {
    try {
      const formData = new FormData();
      const blob = new Blob([new Uint8Array(options.buffer)], {
        type: options.mimeType || "audio/mp4",
      });
      formData.append("file", blob, options.fileName || "audio.mp4");
      formData.append(
        "model",
        isGroq ? "whisper-large-v3-turbo" : "whisper-1"
      );
      formData.append("response_format", "verbose_json");

      const endpoint = isGroq
        ? "https://api.groq.com/openai/v1/audio/transcriptions"
        : "https://api.openai.com/v1/audio/transcriptions";

      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${whisperKey}`,
        },
        body: formData,
      });

      if (res.ok) {
        const data = await res.json();
        const segments = data.segments || [];
        const rawSpeakers: Speaker[] = [
          {
            id: "spk-1",
            label: "Speaker 0",
            name: options.knownParticipants?.[0] || "Участник 1",
            color: WARM_SPEAKER_COLORS[0],
            autoRecognized: Boolean(options.knownParticipants?.[0]),
          },
          {
            id: "spk-2",
            label: "Speaker 1",
            name: options.knownParticipants?.[1] || "Участник 2",
            color: WARM_SPEAKER_COLORS[1],
            autoRecognized: Boolean(options.knownParticipants?.[1]),
          },
        ];

        const transcript: TranscriptSegment[] = segments.map(
          (s: any, idx: number) => ({
            id: `seg-${idx + 1}`,
            speakerId: idx % 2 === 0 ? "spk-1" : "spk-2",
            startTime: Math.round(s.start || 0),
            endTime: Math.round(s.end || (s.start || 0) + 5),
            text: (s.text || "").trim(),
          })
        );

        if (transcript.length > 0) {
          const resolvedSpeakers = resolveSpeakerNamesFromContext(
            rawSpeakers,
            transcript,
            options.knownParticipants
          );
          return {
            speakers: resolvedSpeakers,
            transcript,
            duration: Math.round(data.duration || 120),
          };
        }
      }
    } catch (err) {
      console.error("Whisper transcription error:", err);
    }
  }

  // Демо-режим с реалистичным распознаванием имен участников и таймкодами (включая длинные таймкоды)
  return buildDemoTranscription(options.meetingTitle, options.knownParticipants);
}

/**
 * 2. Генерация структурированного конспекта, глав, Action Items и уточнение имен говорящих
 */
export async function generateSummaryAndActionItems(
  meetingId: string,
  meetingTitle: string,
  speakers: Speaker[],
  transcript: TranscriptSegment[],
  settings: AppSettings
): Promise<{
  summary: MeetingSummary;
  actionItems: ActionItem[];
  updatedSpeakers?: Speaker[];
}> {
  const spkMap = new Map(speakers.map((s) => [s.id, s.name]));
  const formattedTranscript = transcript
    .map(
      (seg) =>
        `[${seg.startTime}s] (${seg.speakerId}: ${spkMap.get(seg.speakerId) || "Участник"}): ${seg.text}`
    )
    .join("\n");

  const systemPrompt = `Проанализируй транскрипт встречи "${meetingTitle}".
Если в разговоре участники обращаются друг к другу по имени или представляются, определи реальные имена для каждого speakerId (например "spk-1": "Алексей Смирнов").
Верни СТРОГО валидный JSON на русском языке:
{
  "detectedSpeakerNames": {
    "spk-1": "Реальное Имя (если понятно из контекста)"
  },
  "overview": "Краткая и емкая суть разговора (3-4 предложения)",
  "keyDecisions": ["Решение 1", "Решение 2"],
  "chapters": [
    {
      "title": "Тема обсуждения",
      "startTime": 0,
      "summary": "О чем договорились",
      "keyPoints": ["Тезис 1", "Тезис 2"]
    }
  ],
  "risksOrBlockers": ["Открытый вопрос"],
  "followUpEmailDraft": "Текст итогового письма участникам",
  "actionItems": [
    {
      "title": "Формулировка задачи",
      "assignee": "Имя ответственного",
      "dueDate": "Срок выполнения",
      "priority": "high",
      "timestamp": 15,
      "sourceQuote": "Точная цитата из разговора"
    }
  ]
}`;

  const rawJson = await callConfiguredLLM(
    systemPrompt,
    `Транскрипт встречи:\n${formattedTranscript}`,
    settings,
    true
  );

  if (rawJson) {
    try {
      const clean = rawJson
        .replace(/^```json\s*/i, "")
        .replace(/```\s*$/, "")
        .trim();
      const parsed = JSON.parse(clean);

      // Если модель определила имена говорящих по контексту разговора, проставляем их автоматически
      let updatedSpeakers = speakers;
      if (
        parsed.detectedSpeakerNames &&
        typeof parsed.detectedSpeakerNames === "object"
      ) {
        updatedSpeakers = speakers.map((s) => {
          const detected = parsed.detectedSpeakerNames[s.id];
          if (detected && typeof detected === "string" && detected.trim()) {
            return { ...s, name: detected.trim(), autoRecognized: true };
          }
          return s;
        });
      }

      const summary: MeetingSummary = {
        overview: parsed.overview || "Конспект встречи готов.",
        keyDecisions: Array.isArray(parsed.keyDecisions)
          ? parsed.keyDecisions
          : [],
        chapters: Array.isArray(parsed.chapters) ? parsed.chapters : [],
        risksOrBlockers: Array.isArray(parsed.risksOrBlockers)
          ? parsed.risksOrBlockers
          : [],
        followUpEmailDraft: parsed.followUpEmailDraft || "",
      };

      const actionItems: ActionItem[] = (parsed.actionItems || []).map(
        (item: any, idx: number) => ({
          id: `act-${Date.now()}-${idx + 1}`,
          meetingId,
          title: item.title || "Задача по итогам встречи",
          assignee: item.assignee || "Команда",
          dueDate: item.dueDate || "Без срока",
          priority:
            item.priority === "high" ||
            item.priority === "medium" ||
            item.priority === "low"
              ? item.priority
              : "medium",
          completed: false,
          timestamp:
            typeof item.timestamp === "number" ? item.timestamp : undefined,
          sourceQuote: item.sourceQuote || undefined,
        })
      );

      return { summary, actionItems, updatedSpeakers };
    } catch (err) {
      console.error("Failed to parse LLM JSON output:", err);
    }
  }

  return buildDemoSummaryAndTasks(meetingId, meetingTitle);
}

/**
 * 3. Ответы на вопросы по содержанию встречи с точными таймкодами
 */
export async function answerMeetingQuestion(
  meeting: Meeting,
  question: string,
  settings: AppSettings
): Promise<{
  answer: string;
  citations: { timestamp: number; speakerName: string; quote: string }[];
}> {
  const spkMap = new Map(meeting.speakers.map((s) => [s.id, s.name]));
  const contextLines = meeting.transcript
    .map(
      (seg) =>
        `[${seg.startTime}s] ${spkMap.get(seg.speakerId) || "Участник"}: ${seg.text}`
    )
    .join("\n");

  const systemPrompt = `Отвечай на вопросы по содержанию встречи "${meeting.title}" спокойно, лаконично и по делу, опираясь на транскрипт. Указывай имена участников и таймкоды.`;

  const userPrompt = `Конспект: ${meeting.summary.overview}
Задачи: ${meeting.actionItems.map((a) => `- ${a.title} (${a.assignee})`).join("; ")}

Транскрипт:
${contextLines}

Вопрос: ${question}`;

  const llmResponse = await callConfiguredLLM(
    systemPrompt,
    userPrompt,
    settings,
    false
  );

  const words = question
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w.length > 3);
  const matchingSegments = meeting.transcript
    .filter((seg) => words.some((w) => seg.text.toLowerCase().includes(w)))
    .slice(0, 2);

  const citations = (
    matchingSegments.length > 0
      ? matchingSegments
      : meeting.transcript.slice(0, 2)
  ).map((seg) => ({
    timestamp: seg.startTime,
    speakerName: spkMap.get(seg.speakerId) || "Участник",
    quote: seg.text,
  }));

  if (llmResponse) {
    return {
      answer: llmResponse,
      citations,
    };
  }

  const qLower = question.toLowerCase();
  if (
    qLower.includes("письм") ||
    qLower.includes("follow") ||
    qLower.includes("итог")
  ) {
    return {
      answer: `Черновик итогового письма по встрече «${meeting.title}»:\n\n${meeting.summary.followUpEmailDraft}`,
      citations,
    };
  }
  if (
    qLower.includes("задач") ||
    qLower.includes("action") ||
    qLower.includes("кто") ||
    qLower.includes("сделать")
  ) {
    const list = meeting.actionItems
      .map(
        (a, i) =>
          `${i + 1}. ${a.title} — ${a.assignee} (${a.dueDate || "без срока"})`
      )
      .join("\n");
    return {
      answer: `Зафиксированные задачи по встрече:\n\n${list}`,
      citations,
    };
  }

  return {
    answer: `Краткая выжимка по встрече «${meeting.title}»:\n\n${meeting.summary.overview}\n\nРешения:\n${meeting.summary.keyDecisions.map((d) => `• ${d}`).join("\n")}`,
    citations,
  };
}

async function callConfiguredLLM(
  systemPrompt: string,
  userPrompt: string,
  settings: AppSettings,
  jsonMode: boolean
): Promise<string | null> {
  if (settings.geminiApiKey) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${settings.geminiApiKey}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents: [{ role: "user", parts: [{ text: userPrompt }] }],
            generationConfig: jsonMode
              ? { responseMimeType: "application/json" }
              : undefined,
          }),
        }
      );
      if (res.ok) {
        const data = await res.json();
        const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (text) return text;
      }
    } catch (e) {
      console.error("Gemini error:", e);
    }
  }

  if (settings.groqApiKey) {
    try {
      const res = await fetch(
        "https://api.groq.com/openai/v1/chat/completions",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${settings.groqApiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model: "llama-3.3-70b-versatile",
            messages: [
              { role: "system", content: systemPrompt },
              { role: "user", content: userPrompt },
            ],
            response_format: jsonMode ? { type: "json_object" } : undefined,
          }),
        }
      );
      if (res.ok) {
        const data = await res.json();
        const text = data?.choices?.[0]?.message?.content;
        if (text) return text;
      }
    } catch (e) {
      console.error("Groq error:", e);
    }
  }

  if (settings.openaiApiKey) {
    try {
      const res = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${settings.openaiApiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: "gpt-4o-mini",
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPrompt },
          ],
          response_format: jsonMode ? { type: "json_object" } : undefined,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        const text = data?.choices?.[0]?.message?.content;
        if (text) return text;
      }
    } catch (e) {
      console.error("OpenAI error:", e);
    }
  }

  return null;
}

function buildDemoTranscription(
  meetingTitle: string,
  knownParticipants?: string[]
): TranscriptionResult {
  const speakers: Speaker[] = [
    {
      id: "spk-1",
      label: "Speaker 0",
      name: knownParticipants?.[0] || "Алексей Смирнов",
      role: "Руководитель проекта",
      color: WARM_SPEAKER_COLORS[0],
      autoRecognized: true,
    },
    {
      id: "spk-2",
      label: "Speaker 1",
      name: knownParticipants?.[1] || "Мария Соколова",
      role: "Ведущий разработчик",
      color: WARM_SPEAKER_COLORS[1],
      autoRecognized: true,
    },
    {
      id: "spk-3",
      label: "Speaker 2",
      name: knownParticipants?.[2] || "Дмитрий Волков",
      role: "Инженер инфраструктуры",
      color: WARM_SPEAKER_COLORS[2],
      autoRecognized: true,
    },
  ];

  const transcript: TranscriptSegment[] = [
    {
      id: "seg-1",
      speakerId: "spk-1",
      startTime: 0,
      endTime: 4,
      text: `Всем привет! Начинаем встречу «${meetingTitle}». Пройдемся по текущим задачам и сразу зафиксируем договоренности.`,
    },
    {
      id: "seg-2",
      speakerId: "spk-2",
      startTime: 4,
      endTime: 9,
      text: "Привет! Я проверила распознавание участников внутри звонка: имена подтягиваются автоматически из комнаты встречи и проставляются в каждой реплике.",
    },
    {
      id: "seg-3",
      speakerId: "spk-3",
      startTime: 9,
      endTime: 13,
      text: "Отлично. А по части хранения видео я подключил Google Drive и автоочистку: все видеозаписи старше 30 дней стираются сами, чтобы 50–100 ГБ никогда не забивались.",
    },
    {
      id: "seg-4",
      speakerId: "spk-1",
      startTime: 13,
      endTime: 15,
      text: "Супер. Дмитрий, тогда финализируй настройки папки Google Drive до четверга, а Мария подготовит релиз к пятнице.",
    },
  ];

  return {
    speakers,
    transcript,
    duration: 15,
  };
}

function buildDemoSummaryAndTasks(
  meetingId: string,
  meetingTitle: string
): { summary: MeetingSummary; actionItems: ActionItem[] } {
  return {
    summary: {
      overview: `На встрече «${meetingTitle}» команда проверила автоматическое определение имен участников звонка, перемотку видео по клику на реплику транскрипта и автоочистку облачного хранилища Google Drive раз в 30 дней.`,
      keyDecisions: [
        "Автоматически проставлять реальные имена участников встречи в транскрибации.",
        "Хранить видео в Google Drive / Telegram Cloud с автоматическим удалением файлов старше 30 дней.",
      ],
      chapters: [
        {
          title: "Распознавание участников и привязка к видео",
          startTime: 0,
          summary:
            "Проверка автоматического определения говорящих и мгновенного перехода к нужному моменту видео по клику на фразу.",
          keyPoints: [
            "Имена участников берутся напрямую из комнаты звонка и контекста речи",
            "Клик по любой реплике перематывает видео ровно на эту секунду",
          ],
        },
        {
          title: "Хранилище Google Drive (50–100 ГБ) и очистка раз в 30 дней",
          startTime: 9,
          summary:
            "Настройка автоматического удаления старых видеофайлов через месяц с сохранением текстового конспекта.",
          keyPoints: [
            "Поддержка Google Drive и безлимитного Telegram-канала",
            "Автоматическое освобождение места каждые 30 дней",
          ],
        },
      ],
      risksOrBlockers: [],
      followUpEmailDraft: `Коллеги, спасибо за встречу «${meetingTitle}»!\n\nКоротко о главном:\n1. Дмитрий завершает настройку папки Google Drive с автоочисткой через 30 дней (до четверга).\n2. Мария готовит финальный релиз к пятнице.\n\nКонспект и запись с таймкодами доступны в сервисе.`,
    },
    actionItems: [
      {
        id: `act-${Date.now()}-1`,
        meetingId,
        title:
          "Финализировать настройки папки Google Drive и правило автоочистки через 30 дней",
        assignee: "Дмитрий Волков",
        dueDate: "Четверг",
        priority: "high",
        completed: false,
        timestamp: 9,
        sourceQuote:
          "по части хранения видео я подключил Google Drive и автоочистку: все видеозаписи старше 30 дней стираются сами",
      },
      {
        id: `act-${Date.now()}-2`,
        meetingId,
        title: "Подготовить релиз с авто-распознаванием спикеров и перемоткой по клику",
        assignee: "Мария Соколова",
        dueDate: "Пятница",
        priority: "medium",
        completed: false,
        timestamp: 4,
        sourceQuote:
          "имена подтягиваются автоматически из комнаты встречи и проставляются в каждой реплике",
      },
    ],
  };
}
