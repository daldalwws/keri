import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Keri — Запись встреч, транскрибация и задачи",
  description:
    "Сервис Keri для записи встреч Google Meet, Zoom, MS Teams и загрузки видео с распознаванием участников и хранением в Google Drive.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="ru">
      <body className="antialiased selection:bg-indigo-600 selection:text-white">
        {children}
      </body>
    </html>
  );
}
