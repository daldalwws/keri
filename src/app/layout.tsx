import type { Metadata } from "next";
import { Golos_Text, Source_Serif_4 } from "next/font/google";
import "./globals.css";

// Medium: Söhne для интерфейса, GT Super / Source Serif для текста.
// Golos — ближайший к Söhne гротеск с нормальной кириллицей.
const sans = Golos_Text({
  subsets: ["latin", "cyrillic"],
  variable: "--font-golos",
});
const serif = Source_Serif_4({
  subsets: ["latin", "cyrillic"],
  axes: ["opsz"],
  style: ["normal", "italic"],
  variable: "--font-source-serif",
});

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
    <html lang="ru" className={`${sans.variable} ${serif.variable}`}>
      <body className="antialiased">{children}</body>
    </html>
  );
}
