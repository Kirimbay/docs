import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Кадр",
  description: "Из мини-серии остаются один или два кадра. Grok 4.7 смотрит глаза и момент, горизонт и цвет правятся в браузере.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ru">
      <body>{children}</body>
    </html>
  );
}
