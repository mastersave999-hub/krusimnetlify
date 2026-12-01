import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "KruSim Bank & Lotto",
  description: "ระบบธนาคารห้องเรียน สลากกินแบ่ง และติดตามคะแนนเรียลไทม์ วิชาครูซิ้ม",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="th">
      <body className="antialiased bg-krusim-black text-krusim-white selection:bg-krusim-pink/30">
        {children}
      </body>
    </html>
  );
}
