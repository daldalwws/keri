// Self-check for the Attendee → Keri mapping. Run: npm run check
import assert from "assert";
import { mapAttendeeTranscript } from "./ai-pipeline";
import { chooseTranscription, mapAttendeeState } from "./bot-service";

const start = 1_733_114_771_000;
const utt = (name: string, uuid: string, offsetMs: number, durMs: number, text: string) => ({
  speaker_name: name,
  speaker_uuid: uuid,
  timestamp_ms: start + offsetMs,
  duration_ms: durMs,
  transcription: { transcript: text },
});

const r = mapAttendeeTranscript(
  [
    utt("Айгерим", "u2", 5_000, 3_000, "Согласна."),
    utt("Алексей", "u1", 0, 4_000, "Начнём."),
    utt("Алексей", "u1", 9_000, 1_000, "  "),
    utt("Алексей", "u1", 12_000, 2_400, "Итак, задачи."),
  ],
  start
);

assert.deepStrictEqual(r.speakers.map((s) => s.name), ["Алексей", "Айгерим"]);
assert.deepStrictEqual(
  r.transcript.map((t) => [t.speakerId, t.startTime, t.endTime, t.text]),
  [
    ["spk-1", 0, 4, "Начнём."],
    ["spk-2", 5, 8, "Согласна."],
    ["spk-1", 12, 14, "Итак, задачи."],
  ]
);
assert.strictEqual(r.duration, 14);

// Без start_timestamp_ms epoch-время считается от первой реплики
assert.strictEqual(
  mapAttendeeTranscript([utt("A", "a", 2_000, 1_000, "x")]).transcript[0].startTime,
  0
);

assert.strictEqual(mapAttendeeState("joining"), "bot_joining");
assert.strictEqual(mapAttendeeState("waiting_room"), "bot_joining");
assert.strictEqual(mapAttendeeState("joined_recording"), "recording");
assert.strictEqual(mapAttendeeState("post_processing"), "processing");
assert.strictEqual(mapAttendeeState("ended", "in_progress"), "processing");
assert.strictEqual(mapAttendeeState("ended", "complete"), "done");
assert.strictEqual(mapAttendeeState("ended", "failed"), "done");
assert.strictEqual(mapAttendeeState("fatal_error"), "failed");

const dg = { deepgram: { language: "multi" } };
const groq = { openai: { model: "whisper-large-v3-turbo" } };
assert.deepStrictEqual(chooseTranscription({ sttProvider: "deepgram", groqApiKey: "g" }, false), dg);
assert.deepStrictEqual(chooseTranscription({ sttProvider: "deepgram", groqApiKey: "g" }, true), groq);
assert.deepStrictEqual(chooseTranscription({ sttProvider: "deepgram", groqApiKey: "" }, true), dg);
assert.deepStrictEqual(chooseTranscription({ sttProvider: "groq_whisper", groqApiKey: "" }, false), groq);

console.log("attendee.check: OK");
