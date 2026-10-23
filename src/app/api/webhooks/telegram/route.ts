import { NextRequest, NextResponse } from "next/server";
import { handleIncomingTelegramUpdate } from "@/lib/telegram-poller";
import { db } from "@/lib/db";
import { TG_API } from "@/lib/storage";

/**
 * Вебхук для работы Telegram-бота 24/7 в бесплатном облаке (Vercel / Render / Cloudflare)
 * без необходимости держать компьютер включенным.
 */
export async function POST(req: NextRequest) {
  try {
    const update = await req.json();
    await handleIncomingTelegramUpdate(update);
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("Telegram webhook error:", err);
    return NextResponse.json({ ok: true });
  }
}

/**
 * Позволяет в 1 клик зарегистрировать облачный Webhook в Telegram:
 * GET /api/webhooks/telegram?publicUrl=https://your-domain.vercel.app
 */
export async function GET(req: NextRequest) {
  const settings = db.getSettings();
  const token = (settings.telegramBotToken || "").trim();
  if (!token) {
    return NextResponse.json(
      { ok: false, error: "Не задан TELEGRAM_BOT_TOKEN" },
      { status: 400 }
    );
  }

  const publicUrl =
    req.nextUrl.searchParams.get("publicUrl") ||
    process.env.NEXT_PUBLIC_APP_URL ||
    ( process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "");

  if (!publicUrl) {
    return NextResponse.json({
      ok: true,
      mode: "local_polling",
      info: "Для облачного режима передайте ?publicUrl=https://ваш-домен.vercel.app",
    });
  }

  const webhookUrl = `${publicUrl.replace(/\/$/, "")}/api/webhooks/telegram`;
  const res = await fetch(
    `${TG_API}/bot${token}/setWebhook?url=${encodeURIComponent(
      webhookUrl
    )}`
  );
  const data = await res.json();
  return NextResponse.json({ ok: data.ok, webhookUrl, telegramResponse: data });
}
