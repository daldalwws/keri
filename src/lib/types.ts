export type MeetingPlatform =
  | "google_meet"
  | "zoom"
  | "ms_teams"
  | "upload"
  | "browser_tab";

export type MeetingStatus =
  | "scheduled"
  | "bot_joining"
  | "recording"
  | "processing"
  | "completed"
  | "failed";

export type StorageProviderType =
  | "google_drive"
  | "telegram_cloud"
  | "cloudflare_r2"
  | "s3_custom"
  | "cloudinary"
  | "ephemeral_zero_disk";

export interface Speaker {
  id: string;
  label: string; // e.g., "Speaker 0"
  name: string;  // Real recognized name from Meet/Zoom/Teams or transcript, e.g., "Алексей Смирнов"
  role?: string; // e.g., "Организатор", "Участник"
  color: string;
  autoRecognized?: boolean; // True if matched automatically from meeting roster or speech
}

export interface TranscriptSegment {
  id: string;
  speakerId: string;
  startTime: number; // seconds
  endTime: number;   // seconds
  text: string;
}

export interface ActionItem {
  id: string;
  meetingId: string;
  title: string;
  assignee: string;
  dueDate?: string;
  priority: "high" | "medium" | "low";
  completed: boolean;
  timestamp?: number; // seconds
  sourceQuote?: string;
}

export interface MeetingChapter {
  title: string;
  startTime: number;
  summary: string;
  keyPoints: string[];
}

export interface MeetingSummary {
  overview: string;
  keyDecisions: string[];
  chapters: MeetingChapter[];
  risksOrBlockers: string[];
  followUpEmailDraft: string;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
  citations?: {
    timestamp: number;
    speakerName: string;
    quote: string;
  }[];
}

export interface MeetingRequester {
  name: string;
  requestedAt: string;
}

export interface Meeting {
  id: string;
  title: string;
  date: string; // ISO string
  duration: number; // seconds
  platform: MeetingPlatform;
  status: MeetingStatus;
  statusMessage?: string;
  meetingUrl?: string;
  normalizedRoomKey?: string;
  botId?: string;
  workerSlot?: number;
  requesters?: MeetingRequester[];
  deduplicationHits?: number;
  // Cloud media & 30-day auto-cleanup info
  mediaUrl?: string;
  cloudFileId?: string; // Google Drive fileId or S3 key for automatic deletion after 30 days
  mediaType?: "video" | "audio" | "none";
  storageProvider: StorageProviderType;
  cloudSizeBytes?: number;
  localDiskBytes: number;
  videoExpiresAt?: string; // ISO date when video will be auto-deleted (e.g. +30 days)
  videoCleanedUp?: boolean; // True if video was auto-deleted after 30 days (transcript stays)
  speakers: Speaker[];
  transcript: TranscriptSegment[];
  summary: MeetingSummary;
  actionItems: ActionItem[];
  chatHistory: ChatMessage[];
  tags: string[];
}

export interface CalendarEvent {
  id: string;
  title: string;
  startTime: string;
  endTime: string;
  platform: "google_meet" | "zoom" | "ms_teams";
  meetingUrl: string;
  participants: string[];
  autoJoinBot: boolean;
  botStatus: "scheduled" | "joining" | "recording" | "completed" | "skipped";
  linkedMeetingId?: string;
}

export interface AppSettings {
  // Cloud Storage & 30-Day Retention settings
  storageProvider:
    | "google_drive"
    | "telegram_cloud"
    | "cloudflare_r2"
    | "s3_custom"
    | "cloudinary"
    | "ephemeral_zero_disk";
  retentionDays: number; // Auto-delete videos older than N days (default: 30 days)
  autoDeleteLocalTemp: boolean;

  // Google Drive settings (15 GB free or 100 GB Google One)
  googleDriveAccessToken: string;
  googleDriveFolderId: string;

  // Telegram Cloud Storage (Unlimited Free 100+ GB via Bot + Private Channel)
  telegramBotToken: string;
  telegramChatId: string;

  // S3 / R2 / Cloudinary
  s3Endpoint: string;
  s3Region: string;
  s3Bucket: string;
  s3AccessKeyId: string;
  s3SecretAccessKey: string;
  s3PublicUrl: string;
  cloudinaryCloudName: string;
  cloudinaryUploadPreset: string;

  // Meeting Bot settings
  botName: string;
  maxParallelBots: number;
  attendeeApiUrl: string; // self-hosted Attendee, например http://attendee-app:8000
  attendeeApiKey: string;
  autoJoinCalendarMeetings: boolean;

  // Transcription & Summary settings
  sttProvider: "deepgram" | "groq_whisper" | "openai_whisper";
  deepgramApiKey: string;
  llmProvider: "gemini" | "groq" | "openai";
  geminiApiKey: string;
  groqApiKey: string;
  openaiApiKey: string;
  summaryLanguage: "ru" | "en";
}
