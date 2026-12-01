import type { Metadata, Viewport } from "next";
import { Itim, Noto_Sans_Thai } from "next/font/google";
import "./globals.css";

const itim = Itim({
  weight: "400",
  subsets: ["thai", "latin"],
  variable: "--font-itim",
  display: "swap",
});

const notoSansThai = Noto_Sans_Thai({
  weight: ["300", "400", "500", "600", "700"],
  subsets: ["thai", "latin"],
  variable: "--font-noto-thai",
  display: "swap",
});

export const metadata: Metadata = {
  title: "KruSim Bank & Lotto",
  description: "ระบบธนาคารห้องเรียน สลากกินแบ่ง และติดตามคะแนนเรียลไทม์ วิชาครูซิ้ม",
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "KruSim",
  },
  icons: {
    icon: [
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#1a0a12",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="th" className={`${itim.variable} ${notoSansThai.variable}`}>
      <body className="antialiased bg-krusim-black text-krusim-white selection:bg-krusim-pink/30 selection:text-white">
        {children}
      </body>
    </html>
  );
}
