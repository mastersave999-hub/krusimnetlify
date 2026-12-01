"use client";

import { useEffect, useState } from "react";
import { Download, Share, PlusSquare, Smartphone, X } from "lucide-react";
import { Modal } from "@/components/Modal";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

const DISMISS_KEY = "krusim_pwa_dismissed_at";
const DISMISS_DAYS = 7;

export function PwaInstallPrompt({
  variant = "banner",
}: {
  variant?: "banner" | "header-button";
}) {
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [isStandalone, setIsStandalone] = useState(true);
  const [isIos, setIsIos] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [showIosGuide, setShowIosGuide] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;

    // Register Service Worker once
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {
        // ignore SW registration failure in unsupported environments
      });
    }

    const standalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
    setIsStandalone(standalone);

    const ua = window.navigator.userAgent;
    const iosDevice =
      /iPad|iPhone|iPod/.test(ua) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    setIsIos(iosDevice);

    try {
      const saved = localStorage.getItem(DISMISS_KEY);
      if (saved) {
        const elapsed = Date.now() - Number(saved);
        if (elapsed < DISMISS_DAYS * 24 * 60 * 60 * 1000) {
          setDismissed(true);
        }
      }
    } catch {
      // ignore storage errors
    }

    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleInstalled = () => {
      setIsStandalone(true);
      setDeferredPrompt(null);
      setShowIosGuide(false);
    };

    window.addEventListener("beforeinstallprompt", handleBeforeInstall);
    window.addEventListener("appinstalled", handleInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", handleBeforeInstall);
      window.removeEventListener("appinstalled", handleInstalled);
    };
  }, []);

  async function handleInstallClick() {
    if (deferredPrompt) {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === "accepted") {
        setIsStandalone(true);
      }
      setDeferredPrompt(null);
      return;
    }

    if (isIos) {
      setShowIosGuide(true);
    }
  }

  function handleDismiss() {
    setDismissed(true);
    try {
      localStorage.setItem(DISMISS_KEY, String(Date.now()));
    } catch {
      // ignore storage errors
    }
  }

  const canOfferInstall = !isStandalone && (Boolean(deferredPrompt) || isIos);

  if (!canOfferInstall) return null;

  const iosModal = (
    <Modal
      isOpen={showIosGuide}
      onClose={() => setShowIosGuide(false)}
      title="ติดตั้งแอป KruSim บนหน้าจอโฮม"
    >
      <div className="space-y-4 text-sm">
        <p className="text-krusim-gray-light">
          เพิ่มเว็บ KruSim ไว้บนหน้าจอ iPhone / iPad เพื่อเปิดเช็กคะแนนและโอนเงินได้เร็วเหมือนแอปจริง
        </p>

        <ol className="space-y-3">
          <li className="flex items-start gap-3 bg-krusim-dark/85 border border-krusim-border/50 rounded-xl p-3.5">
            <div className="w-8 h-8 rounded-lg bg-krusim-pink/15 border border-krusim-pink/30 flex items-center justify-center shrink-0 mt-0.5">
              <Share className="w-4 h-4 text-krusim-pink-light" />
            </div>
            <div>
              <p className="font-semibold text-krusim-white">1. แตะปุ่มแชร์ (Share)</p>
              <p className="text-xs text-krusim-muted mt-0.5">
                ปุ่มสี่เหลี่ยมมีลูกศรชี้ขึ้นที่แถบด้านล่าง (iPhone) หรือด้านบน (iPad) ของ Safari
              </p>
            </div>
          </li>

          <li className="flex items-start gap-3 bg-krusim-dark/85 border border-krusim-border/50 rounded-xl p-3.5">
            <div className="w-8 h-8 rounded-lg bg-krusim-amber/15 border border-krusim-amber/30 flex items-center justify-center shrink-0 mt-0.5">
              <PlusSquare className="w-4 h-4 text-krusim-amber" />
            </div>
            <div>
              <p className="font-semibold text-krusim-white">
                2. เลือก &ldquo;เพิ่มไปยังหน้าจอโฮม&rdquo;
              </p>
              <p className="text-xs text-krusim-muted mt-0.5">
                (Add to Home Screen) แล้วกด &ldquo;เพิ่ม&rdquo; ที่มุมขวาบนได้เลย
              </p>
            </div>
          </li>
        </ol>

        <button
          type="button"
          onClick={() => setShowIosGuide(false)}
          className="w-full min-h-[44px] bg-gradient-to-r from-krusim-pink to-krusim-pink-dark text-white font-semibold rounded-xl hover:brightness-110 transition-all cursor-pointer"
        >
          เข้าใจแล้ว
        </button>
      </div>
    </Modal>
  );

  if (variant === "header-button") {
    return (
      <>
        <button
          type="button"
          onClick={handleInstallClick}
          title="ติดตั้งแอป KruSim ไว้บนหน้าจอ"
          aria-label="ติดตั้งแอป KruSim"
          className="min-h-[40px] px-2.5 sm:px-3 rounded-xl bg-krusim-pink/15 border border-krusim-pink/35 text-krusim-pink-light hover:bg-krusim-pink/25 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-krusim-pink/50 transition-all flex items-center gap-1.5 text-xs font-medium cursor-pointer"
        >
          <Download className="w-4 h-4 shrink-0" />
          <span className="hidden sm:inline">ติดตั้งแอป</span>
        </button>
        {iosModal}
      </>
    );
  }

  if (dismissed) return null;

  return (
    <>
      <div className="glass-card rounded-2xl px-3.5 py-2.5 flex items-center justify-between gap-2.5 border border-krusim-pink/25 animate-fade-in">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-krusim-pink/15 border border-krusim-pink/30 flex items-center justify-center shrink-0">
            <Smartphone className="w-4 h-4 text-krusim-pink-light" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-semibold text-krusim-white truncate">
              ติดตั้ง KruSim เป็นแอป
            </p>
            <p className="text-[11px] text-krusim-muted truncate">
              เปิดเช็กคะแนนและโอนเงินได้ไวขึ้นจากหน้าจอโฮม
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={handleInstallClick}
            className="min-h-[34px] px-3 rounded-xl bg-krusim-pink/20 hover:bg-krusim-pink/30 border border-krusim-pink/40 text-xs font-semibold text-krusim-pink-light transition-colors cursor-pointer"
          >
            {isIos && !deferredPrompt ? "วิธีเพิ่ม" : "ติดตั้ง"}
          </button>
          <button
            type="button"
            onClick={handleDismiss}
            aria-label="ปิดคำแนะนำการติดตั้ง"
            className="w-8 h-8 flex items-center justify-center rounded-lg text-krusim-muted hover:text-krusim-white hover:bg-krusim-dark/70 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
      {iosModal}
    </>
  );
}
