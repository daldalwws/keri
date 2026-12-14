# Keri — self-hosted AI meeting assistant

A bot that joins Google Meet, Zoom and Microsoft Teams calls, records and transcribes them, and turns the transcript into chaptered notes and owner-assigned action items in a web app. Runs on a free-tier ARM VM; a Telegram bot is the main entry point.

Built as a personal project (Next.js 15, React 19, TypeScript, Tailwind 4). Roughly 16–17 people used it in practice.

## What it does

- **Joins meetings on its own** (Google Meet, Zoom, MS Teams), including meetings picked up from a calendar. Recording is done by the self-hosted open-source [Attendee](https://github.com/attendee-labs/attendee) bot.
- **Transcription with speaker names.** Speaker names come from the meeting roster; audio files sent to the Telegram bot are transcribed with Deepgram (Nova-2, diarization) or Groq Whisper. When the Deepgram balance drops below $0.5, new meetings switch to Groq automatically.
- **LLM post-processing** (Gemini free tier by default): summary split into chapters, action items with assignee, priority and source quote.
- **Telegram bot:** send a meeting link or a file (up to 2 GB through a local Bot API server instead of the standard 50 MB limit) and get the result back in a channel.
- **Web UI** for meetings, transcript, chat with a meeting, settings and an "agent pool" view.
- **Pluggable storage** (Google Drive, Telegram, Cloudflare R2, custom S3, Cloudinary, or ephemeral zero-disk).

## Architecture

```
Meet / Zoom / Teams ──► Attendee (bot, worker, scheduler) ──► S3 (RustFS)
                              │ transcript + webhooks
Telegram ◄──► local Bot API ◄─┼──► Keri (Next.js: API routes, pipeline, UI) ──► LLM / STT providers
                              └──► Postgres + Redis (Attendee)
```

Everything is started by one `docker compose` stack (`deploy/`): Attendee (app, worker, scheduler), Postgres, Redis, RustFS, the local Telegram Bot API server, Keri, and an optional Cloudflare Tunnel.

## Run

Full deployment guide for an Oracle Cloud Always Free ARM VM: [`deploy/README.md`](deploy/README.md) (in Russian). Short version:

```bash
cd deploy
cp .env.example .env
./update.sh keys >> .env   # generate Attendee secrets
# fill TELEGRAM_BOT_TOKEN, GEMINI_API_KEY, DEEPGRAM_API_KEY / GROQ_API_KEY, S3 keys in .env
./update.sh
```

Local development of the UI only:

```bash
npm install
npm run dev   # http://localhost:3000
```

## Security notes

- All keys are read from `.env` / the settings screen; nothing secret is committed (`data/` and `.env` are git-ignored).
- **The Keri UI has no authentication.** Services listen on `127.0.0.1` only; open them through an SSH tunnel or a Cloudflare Tunnel with e-mail login. Do not expose port 3000 to the internet.

## Stack

Next.js 15 · React 19 · TypeScript · Tailwind CSS 4 · Docker Compose · Attendee · PostgreSQL · Redis · Telegram Bot API · Deepgram / Groq Whisper · Gemini
