import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Кадр",
  description: "Из серии остаются резкие кадры с открытыми глазами и без смаза. Итог — имена файлов через пробел.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ru">
      <body>{children}</body>
    </html>
  );
}
