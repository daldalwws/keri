export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { ensureTelegramPollerStarted } = await import(
      "./lib/telegram-poller"
    );
    ensureTelegramPollerStarted();
  }
}
