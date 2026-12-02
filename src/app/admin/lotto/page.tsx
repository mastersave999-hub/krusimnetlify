"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Settings as SettingsIcon,
  Save,
  Loader2,
  Sparkles,
  CheckCircle2,
  AlertCircle,
  X,
  Lock,
  Dice5,
  Crown,
  Award,
  RotateCcw,
  PartyPopper,
  Target,
  Hash,
} from "lucide-react";
import { api } from "@/lib/api";
import { getAdminToken } from "@/lib/session";
import { DEFAULT_PRIZES } from "@/lib/constants";
import { cn, delay, formatMoney, generateRandomLotto } from "@/lib/utils";
import type { LottoWinner, Settings } from "@/lib/types";

function DigitBox({
  digit,
  isSpinning,
  delayMs = 0,
}: {
  digit: string;
  isSpinning: boolean;
  delayMs?: number;
}) {
  const [displayDigit, setDisplayDigit] = useState("0");
  const [spinningState, setSpinningState] = useState(false);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    if (isSpinning) {
      setSpinningState(true);
      timerRef.current = setInterval(() => {
        setDisplayDigit(String(Math.floor(Math.random() * 10)));
      }, 60);
    } else {
      const t = setTimeout(() => {
        if (timerRef.current) {
          clearInterval(timerRef.current);
          timerRef.current = null;
        }
        setSpinningState(false);
        setDisplayDigit(digit);
      }, delayMs);
      return () => clearTimeout(t);
    }

    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [isSpinning, digit, delayMs]);

  return (
    <div
      className={cn(
        "w-10 h-14 sm:w-14 sm:h-20 md:w-16 md:h-20 lg:w-20 lg:h-24 rounded-xl flex items-center justify-center text-2xl sm:text-4xl lg:text-5xl font-bold font-mono tabular-nums transition-all duration-300",
        spinningState
          ? "bg-krusim-amber/20 text-krusim-amber border-2 border-krusim-amber/50 animate-pulse"
          : "bg-krusim-dark/95 text-krusim-white border-2 border-krusim-emerald/35 shadow-glow-emerald animate-number-reveal"
      )}
    >
      {displayDigit}
    </div>
  );
}

export default function AdminLottoPage() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  // Settings form
  const [prize1stInput, setPrize1stInput] = useState("");
  const [prizeFront3Input, setPrizeFront3Input] = useState("");
  const [prizeBack3Input, setPrizeBack3Input] = useState("");
  const [prizeBack2Input, setPrizeBack2Input] = useState("");
  const [showSettings, setShowSettings] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);

  // Draw state
  const [phase, setPhase] = useState<"idle" | "spinning" | "revealing" | "done">("idle");
  const [back2, setBack2] = useState("00");
  const [front3, setFront3] = useState("000");
  const [back3, setBack3] = useState("000");
  const [prize1st, setPrize1st] = useState("000000");

  const [spinBack2, setSpinBack2] = useState(false);
  const [spinFront3, setSpinFront3] = useState(false);
  const [spinBack3, setSpinBack3] = useState(false);
  const [spinPrize1st, setSpinPrize1st] = useState(false);

  const [doneBack2, setDoneBack2] = useState(false);
  const [doneFront3, setDoneFront3] = useState(false);
  const [doneBack3, setDoneBack3] = useState(false);
  const [donePrize1st, setDonePrize1st] = useState(false);

  // Manual lock mode
  const [manualMode, setManualMode] = useState(false);
  const [lockBack2, setLockBack2] = useState("");
  const [lockFront3, setLockFront3] = useState("");
  const [lockBack3, setLockBack3] = useState("");
  const [lockPrize1st, setLockPrize1st] = useState("");

  // Result state
  const [winners, setWinners] = useState<LottoWinner[]>([]);
  const [totalPaid, setTotalPaid] = useState(0);
  const [confirmed, setConfirmed] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);

  async function loadData() {
    try {
      const [s, pending] = await Promise.all([
        api.getSettings(),
        api.getAllPendingLotteries(),
      ]);
      const normalized: Settings = {
        ...s,
        prize_1st: Number(s.prize_1st) || DEFAULT_PRIZES.prize_1st,
        prize_front3: Number(s.prize_front3) || DEFAULT_PRIZES.prize_front3,
        prize_back3: Number(s.prize_back3) || DEFAULT_PRIZES.prize_back3,
        prize_back2: Number(s.prize_back2) || DEFAULT_PRIZES.prize_back2,
      };
      setSettings(normalized);
      setPrize1stInput(String(normalized.prize_1st));
      setPrizeFront3Input(String(normalized.prize_front3));
      setPrizeBack3Input(String(normalized.prize_back3));
      setPrizeBack2Input(String(normalized.prize_back2));
      setPendingCount(pending.length);
    } catch (err) {
      setError(err instanceof Error ? err.message : "เกิดข้อผิดพลาด");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!getAdminToken()) {
      window.location.href = "/admin";
      return;
    }
    loadData();
  }, []);

  async function handleSaveSettings() {
    setSavingSettings(true);
    setError("");
    try {
      const updates = {
        prize_1st: parseInt(prize1stInput, 10) || DEFAULT_PRIZES.prize_1st,
        prize_front3: parseInt(prizeFront3Input, 10) || DEFAULT_PRIZES.prize_front3,
        prize_back3: parseInt(prizeBack3Input, 10) || DEFAULT_PRIZES.prize_back3,
        prize_back2: parseInt(prizeBack2Input, 10) || DEFAULT_PRIZES.prize_back2,
      };
      await api.updateSettings(updates);
      setSettings((prev) => (prev ? { ...prev, ...updates } : prev));
      setSuccess("บันทึกเรตเงินรางวัลสำเร็จ!");
      setShowSettings(false);
      setTimeout(() => setSuccess(""), 3000);
    } catch (err) {
      setError(err instanceof Error ? err.message : "เกิดข้อผิดพลาด");
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleDrawBack2() {
    setPhase("spinning");
    if (manualMode && lockBack2) {
      setBack2(lockBack2.padStart(2, "0").slice(0, 2));
      setSpinBack2(true);
      await delay(2500);
    } else {
      setBack2(generateRandomLotto().slice(-2));
      setSpinBack2(true);
      await delay(3000);
    }
    setSpinBack2(false);
    await delay(800);
    setDoneBack2(true);
    setPhase("revealing");
  }

  async function handleDrawFront3() {
    setPhase("spinning");
    if (manualMode && lockFront3) {
      setFront3(lockFront3.padStart(3, "0").slice(0, 3));
      setSpinFront3(true);
      await delay(3000);
    } else {
      setFront3(generateRandomLotto().slice(0, 3));
      setSpinFront3(true);
      await delay(3500);
    }
    setSpinFront3(false);
    await delay(800);
    setDoneFront3(true);
    setPhase("revealing");
  }

  async function handleDrawBack3() {
    setPhase("spinning");
    if (manualMode && lockBack3) {
      setBack3(lockBack3.padStart(3, "0").slice(0, 3));
      setSpinBack3(true);
      await delay(3000);
    } else {
      setBack3(generateRandomLotto().slice(-3));
      setSpinBack3(true);
      await delay(3500);
    }
    setSpinBack3(false);
    await delay(800);
    setDoneBack3(true);
    setPhase("revealing");
  }

  async function handleDrawPrize1st() {
    setPhase("spinning");
    if (manualMode && lockPrize1st) {
      setPrize1st(lockPrize1st.padStart(6, "0").slice(0, 6));
      setSpinPrize1st(true);
      await delay(4000);
    } else {
      setPrize1st(generateRandomLotto());
      setSpinPrize1st(true);
      await delay(5000);
    }
    setSpinPrize1st(false);
    await delay(1000);
    setDonePrize1st(true);
    setPhase("done");
  }

  async function fireConfetti() {
    const confettiModule = await import("canvas-confetti");
    const confetti = confettiModule.default;
    const end = Date.now() + 4000;
    const colors = ["#10B981", "#F59E0B", "#FBBF24", "#34D399", "#ffffff"];

    (function frame() {
      confetti({ particleCount: 5, angle: 60, spread: 55, origin: { x: 0 }, colors });
      confetti({ particleCount: 5, angle: 120, spread: 55, origin: { x: 1 }, colors });
      if (Date.now() < end) requestAnimationFrame(frame);
    })();

    setTimeout(() => {
      confetti({ particleCount: 150, spread: 100, origin: { y: 0.6 }, colors });
    }, 500);
  }

  async function handleConfirmResults() {
    setConfirming(true);
    setError("");
    try {
      const res = await api.drawLotto({
        prize1st,
        front3,
        back3,
        back2,
      });
      setWinners(res.winners);
      setTotalPaid(res.totalPaid);
      setConfirmed(true);
      if (res.winners.length > 0) {
        fireConfetti();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "เกิดข้อผิดพลาด");
    } finally {
      setConfirming(false);
    }
  }

  function handleReset() {
    setPhase("idle");
    setSpinBack2(false);
    setSpinFront3(false);
    setSpinBack3(false);
    setSpinPrize1st(false);
    setDoneBack2(false);
    setDoneFront3(false);
    setDoneBack3(false);
    setDonePrize1st(false);
    setBack2("00");
    setFront3("000");
    setBack3("000");
    setPrize1st("000000");
    setConfirmed(false);
    setWinners([]);
    setTotalPaid(0);
    setLockBack2("");
    setLockFront3("");
    setLockBack3("");
    setLockPrize1st("");
    loadData();
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-krusim-black">
        <Loader2 className="w-8 h-8 animate-spin text-krusim-amber" />
      </div>
    );
  }

  return (
    <div className="min-h-screen relative overflow-hidden">
      <div className="absolute inset-0 pointer-events-none">
        <div className="absolute top-0 left-1/4 w-96 h-96 bg-krusim-amber/5 rounded-full blur-3xl" />
        <div className="absolute bottom-0 right-1/4 w-96 h-96 bg-krusim-emerald/5 rounded-full blur-3xl" />
      </div>

      <header className="relative z-10 border-b border-krusim-border bg-krusim-black/50 backdrop-blur-lg">
        <div className="container-admin flex items-center justify-between py-3">
          <a
            href="/admin/dashboard"
            className="flex items-center gap-2 text-krusim-muted hover:text-krusim-white transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            <span className="text-sm">กลับ Studio</span>
          </a>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setShowSettings(!showSettings)}
              className="flex items-center gap-1.5 text-xs text-krusim-muted hover:text-krusim-amber transition-colors px-3 py-1.5 rounded-lg hover:bg-krusim-card"
            >
              <SettingsIcon className="w-3.5 h-3.5" />
              ตั้งค่ารางวัล
            </button>
          </div>
        </div>
      </header>

      <main className="relative z-10 container-admin py-6 sm:py-10 space-y-6">
        <div className="text-center animate-fade-in">
          <div className="inline-flex items-center gap-2 bg-krusim-amber/10 border border-krusim-amber/20 rounded-full px-4 py-1.5 mb-4">
            <Sparkles className="w-4 h-4 text-krusim-amber" />
            <span className="text-sm text-krusim-amber font-medium">
              KruSim Lotto Live Draw
            </span>
          </div>
          <h1 className="text-3xl sm:text-4xl md:text-5xl font-bold mb-2">
            🎰 <span className="gradient-text-amber">สลากกินแบ่งครูซิ้ม</span> 🎰
          </h1>
          <p className="text-krusim-muted text-sm">
            สลากรอตรวจ:{" "}
            <span className="text-krusim-amber font-bold">{pendingCount}</span> ใบ
          </p>
        </div>

        {showSettings && (
          <div className="glass-card rounded-2xl p-5 animate-slide-up max-w-lg mx-auto">
            <h3 className="font-semibold mb-4 flex items-center gap-2">
              <SettingsIcon className="w-5 h-5 text-krusim-amber" />
              ตั้งค่าเรตเงินรางวัล
            </h3>
            <div className="space-y-3">
              <div>
                <label className="block text-xs text-krusim-muted mb-1">
                  🏆 รางวัลที่ 1 (6 หลักตรง)
                </label>
                <input
                  type="number"
                  value={prize1stInput}
                  onChange={(e) => setPrize1stInput(e.target.value)}
                  className="w-full bg-krusim-dark border border-krusim-border rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:border-krusim-amber/50 transition-all"
                />
              </div>
              <div>
                <label className="block text-xs text-krusim-muted mb-1">
                  🎯 เลขหน้า 3 ตัว
                </label>
                <input
                  type="number"
                  value={prizeFront3Input}
                  onChange={(e) => setPrizeFront3Input(e.target.value)}
                  className="w-full bg-krusim-dark border border-krusim-border rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:border-krusim-amber/50 transition-all"
                />
              </div>
              <div>
                <label className="block text-xs text-krusim-muted mb-1">
                  🎯 เลขท้าย 3 ตัว
                </label>
                <input
                  type="number"
                  value={prizeBack3Input}
                  onChange={(e) => setPrizeBack3Input(e.target.value)}
                  className="w-full bg-krusim-dark border border-krusim-border rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:border-krusim-amber/50 transition-all"
                />
              </div>
              <div>
                <label className="block text-xs text-krusim-muted mb-1">
                  🔢 เลขท้าย 2 ตัว
                </label>
                <input
                  type="number"
                  value={prizeBack2Input}
                  onChange={(e) => setPrizeBack2Input(e.target.value)}
                  className="w-full bg-krusim-dark border border-krusim-border rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:border-krusim-amber/50 transition-all"
                />
              </div>
              <button
                onClick={handleSaveSettings}
                disabled={savingSettings}
                className="w-full bg-gradient-to-r from-krusim-amber to-krusim-amber-dark text-white font-semibold py-2.5 rounded-xl hover:opacity-90 transition-all disabled:opacity-50 flex items-center justify-center gap-2"
              >
                {savingSettings ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Save className="w-4 h-4" />
                )}
                บันทึก
              </button>
            </div>
          </div>
        )}

        {success && (
          <div className="max-w-lg mx-auto flex items-center gap-2 bg-krusim-emerald/10 border border-krusim-emerald/30 rounded-xl px-4 py-3 animate-fade-in">
            <CheckCircle2 className="w-5 h-5 text-krusim-emerald" />
            <p className="text-sm text-krusim-emerald-light">{success}</p>
          </div>
        )}

        {error && (
          <div className="max-w-lg mx-auto flex items-center gap-2 bg-krusim-red/10 border border-krusim-red/20 rounded-xl px-4 py-3 animate-fade-in">
            <AlertCircle className="w-5 h-5 text-krusim-red" />
            <p className="text-sm text-krusim-red">{error}</p>
            <button onClick={() => setError("")} className="ml-auto">
              <X className="w-4 h-4 text-krusim-red" />
            </button>
          </div>
        )}

        {phase === "idle" && (
          <div className="flex justify-center">
            <button
              onClick={() => setManualMode(!manualMode)}
              className={cn(
                "flex items-center gap-2 px-4 py-2 rounded-xl text-sm transition-all border",
                manualMode
                  ? "bg-krusim-amber/10 text-krusim-amber border-krusim-amber/30"
                  : "bg-krusim-card text-krusim-muted border-krusim-border hover:border-krusim-amber/30"
              )}
            >
              <Lock className="w-4 h-4" />
              {manualMode ? "✓ โหมดล็อกเลขเอง" : "ล็อกเลขเอง"}
            </button>
          </div>
        )}

        {manualMode && phase === "idle" && (
          <div className="glass-card rounded-2xl p-5 max-w-2xl mx-auto animate-slide-up space-y-3">
            <h3 className="text-sm font-semibold text-krusim-amber flex items-center gap-2">
              <Lock className="w-4 h-4" />
              พิมพ์ล็อกเลขที่ต้องการ
            </h3>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs text-krusim-muted mb-1">
                  เลขท้าย 2 ตัว
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={2}
                  value={lockBack2}
                  onChange={(e) =>
                    setLockBack2(e.target.value.replace(/\D/g, "").slice(0, 2))
                  }
                  placeholder="00"
                  className="w-full bg-krusim-dark border border-krusim-border rounded-xl px-3 py-2.5 text-center font-mono text-lg focus:outline-none focus:border-krusim-amber/50 transition-all"
                />
              </div>
              <div>
                <label className="block text-xs text-krusim-muted mb-1">
                  เลขหน้า 3 ตัว
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={3}
                  value={lockFront3}
                  onChange={(e) =>
                    setLockFront3(e.target.value.replace(/\D/g, "").slice(0, 3))
                  }
                  placeholder="000"
                  className="w-full bg-krusim-dark border border-krusim-border rounded-xl px-3 py-2.5 text-center font-mono text-lg focus:outline-none focus:border-krusim-amber/50 transition-all"
                />
              </div>
              <div>
                <label className="block text-xs text-krusim-muted mb-1">
                  เลขท้าย 3 ตัว
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={3}
                  value={lockBack3}
                  onChange={(e) =>
                    setLockBack3(e.target.value.replace(/\D/g, "").slice(0, 3))
                  }
                  placeholder="000"
                  className="w-full bg-krusim-dark border border-krusim-border rounded-xl px-3 py-2.5 text-center font-mono text-lg focus:outline-none focus:border-krusim-amber/50 transition-all"
                />
              </div>
              <div>
                <label className="block text-xs text-krusim-muted mb-1">
                  รางวัลที่ 1
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={lockPrize1st}
                  onChange={(e) =>
                    setLockPrize1st(e.target.value.replace(/\D/g, "").slice(0, 6))
                  }
                  placeholder="000000"
                  className="w-full bg-krusim-dark border border-krusim-border rounded-xl px-3 py-2.5 text-center font-mono text-lg focus:outline-none focus:border-krusim-amber/50 transition-all"
                />
              </div>
            </div>
          </div>
        )}

        <div className="space-y-5 max-w-5xl mx-auto">
          {/* First 3 Draws: 3-column grid on iPad/Laptop/PC, stacked on Phone */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-5">
            {/* 1. เลขท้าย 2 ตัว */}
            <div
              className={cn(
                "glass-card rounded-2xl p-5 text-center flex flex-col justify-between transition-all duration-500",
                doneBack2 && "border-krusim-emerald/40 shadow-glow-emerald"
              )}
            >
              <div>
                <div className="flex items-center justify-center gap-1.5 mb-1">
                  <span className="text-xl">🔢</span>
                  <h3 className="text-base sm:text-lg font-semibold">เลขท้าย 2 ตัว</h3>
                </div>
                {settings && (
                  <p className="text-xs text-krusim-amber mb-4 tabular-nums">
                    รางวัลละ {formatMoney(settings.prize_back2)} บาท
                  </p>
                )}
                <div className="flex items-center justify-center gap-2 mb-4">
                  {back2.split("").map((d, idx) => (
                    <DigitBox
                      key={`back2-${idx}`}
                      digit={d}
                      isSpinning={spinBack2}
                      delayMs={400 * idx}
                    />
                  ))}
                </div>
              </div>
              <div>
                {!doneBack2 && phase === "idle" && (
                  <button
                    type="button"
                    onClick={handleDrawBack2}
                    className="w-full min-h-[46px] bg-gradient-to-r from-krusim-amber to-krusim-amber-dark text-white font-semibold px-5 py-2.5 rounded-xl shadow-glow-amber hover:brightness-110 active:scale-[0.98] transition-all flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Dice5 className="w-5 h-5" />
                    สุ่มเลขท้าย 2 ตัว
                  </button>
                )}
                {spinBack2 && (
                  <p className="text-krusim-amber animate-pulse text-sm font-medium py-2">
                    🎰 กำลังสุ่ม...
                  </p>
                )}
              </div>
            </div>

            {/* 2. เลขหน้า 3 ตัว */}
            <div
              className={cn(
                "glass-card rounded-2xl p-5 text-center flex flex-col justify-between transition-all duration-500",
                doneFront3 && "border-krusim-emerald/40 shadow-glow-emerald"
              )}
            >
              <div>
                <div className="flex items-center justify-center gap-1.5 mb-1">
                  <span className="text-xl">🎯</span>
                  <h3 className="text-base sm:text-lg font-semibold">เลขหน้า 3 ตัว</h3>
                </div>
                {settings && (
                  <p className="text-xs text-krusim-amber mb-4 tabular-nums">
                    รางวัลละ {formatMoney(settings.prize_front3)} บาท
                  </p>
                )}
                <div className="flex items-center justify-center gap-2 mb-4">
                  {front3.split("").map((d, idx) => (
                    <DigitBox
                      key={`front3-${idx}`}
                      digit={d}
                      isSpinning={spinFront3}
                      delayMs={500 * idx}
                    />
                  ))}
                </div>
              </div>
              <div>
                {doneBack2 && !doneFront3 && !spinFront3 && (
                  <button
                    type="button"
                    onClick={handleDrawFront3}
                    className="w-full min-h-[46px] bg-gradient-to-r from-krusim-amber to-krusim-amber-dark text-white font-semibold px-5 py-2.5 rounded-xl shadow-glow-amber hover:brightness-110 active:scale-[0.98] transition-all flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Dice5 className="w-5 h-5" />
                    สุ่มเลขหน้า 3 ตัว
                  </button>
                )}
                {spinFront3 && (
                  <p className="text-krusim-amber animate-pulse text-sm font-medium py-2">
                    🎰 กำลังสุ่ม...
                  </p>
                )}
              </div>
            </div>

            {/* 3. เลขท้าย 3 ตัว */}
            <div
              className={cn(
                "glass-card rounded-2xl p-5 text-center flex flex-col justify-between transition-all duration-500",
                doneBack3 && "border-krusim-emerald/40 shadow-glow-emerald"
              )}
            >
              <div>
                <div className="flex items-center justify-center gap-1.5 mb-1">
                  <span className="text-xl">🎲</span>
                  <h3 className="text-base sm:text-lg font-semibold">เลขท้าย 3 ตัว</h3>
                </div>
                {settings && (
                  <p className="text-xs text-krusim-amber mb-4 tabular-nums">
                    รางวัลละ {formatMoney(settings.prize_back3)} บาท
                  </p>
                )}
                <div className="flex items-center justify-center gap-2 mb-4">
                  {back3.split("").map((d, idx) => (
                    <DigitBox
                      key={`back3-${idx}`}
                      digit={d}
                      isSpinning={spinBack3}
                      delayMs={500 * idx}
                    />
                  ))}
                </div>
              </div>
              <div>
                {doneFront3 && !doneBack3 && !spinBack3 && (
                  <button
                    type="button"
                    onClick={handleDrawBack3}
                    className="w-full min-h-[46px] bg-gradient-to-r from-krusim-amber to-krusim-amber-dark text-white font-semibold px-5 py-2.5 rounded-xl shadow-glow-amber hover:brightness-110 active:scale-[0.98] transition-all flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Dice5 className="w-5 h-5" />
                    สุ่มเลขท้าย 3 ตัว
                  </button>
                )}
                {spinBack3 && (
                  <p className="text-krusim-amber animate-pulse text-sm font-medium py-2">
                    🎰 กำลังสุ่ม...
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* 4. รางวัลที่ 1 (Full-width Hero Stage) */}
          <div
            className={cn(
              "glass-card rounded-3xl p-5 sm:p-8 text-center transition-all duration-500",
              donePrize1st
                ? "border-krusim-amber/50 shadow-glow-amber"
                : "border-krusim-amber/20"
            )}
          >
            <div className="flex items-center justify-center gap-2 mb-2">
              <span className="text-2xl sm:text-3xl">🏆</span>
              <h3 className="font-display text-2xl sm:text-3xl font-bold gradient-text-amber">
                รางวัลที่ 1
              </h3>
              <span className="text-2xl sm:text-3xl">🏆</span>
            </div>
            {settings && (
              <p className="text-sm sm:text-base text-krusim-amber mb-5 tabular-nums font-medium">
                เงินรางวัล {formatMoney(settings.prize_1st)} บาท
              </p>
            )}
            <div className="flex items-center justify-center gap-1.5 sm:gap-2.5 lg:gap-3.5 mb-5">
              {prize1st.split("").map((d, idx) => (
                <DigitBox
                  key={`prize1st-${idx}`}
                  digit={d}
                  isSpinning={spinPrize1st}
                  delayMs={600 * idx}
                />
              ))}
            </div>
            {doneBack3 && !donePrize1st && !spinPrize1st && (
              <button
                type="button"
                onClick={handleDrawPrize1st}
                className="min-h-[52px] bg-gradient-to-r from-krusim-amber via-yellow-500 to-krusim-amber-dark text-white font-bold px-10 py-3.5 rounded-2xl hover:brightness-110 active:scale-[0.98] transition-all flex items-center justify-center gap-2 mx-auto text-base sm:text-lg animate-pulse-glow cursor-pointer"
              >
                <Crown className="w-6 h-6" />
                สุ่มรางวัลที่ 1!
              </button>
            )}
            {spinPrize1st && (
              <p className="text-krusim-amber animate-pulse text-lg font-bold">
                🎰 กำลังสุ่ม... ลุ้น! 🎰
              </p>
            )}
          </div>
        </div>

        {phase === "done" && !confirmed && (
          <div className="text-center animate-bounce-in">
            <button
              onClick={handleConfirmResults}
              disabled={confirming}
              className="bg-gradient-to-r from-krusim-emerald via-pink-500 to-krusim-emerald-dark text-white font-bold px-10 py-4 rounded-2xl hover:opacity-90 active:scale-[0.98] transition-all text-lg shadow-glow-emerald flex items-center justify-center gap-3 mx-auto disabled:opacity-50"
            >
              {confirming ? (
                <Loader2 className="w-6 h-6 animate-spin" />
              ) : (
                <>
                  <Award className="w-6 h-6" />
                  ยืนยันผลและโอนเงินรางวัลอัตโนมัติ
                </>
              )}
            </button>
          </div>
        )}

        {confirmed && (
          <div className="glass-card rounded-2xl p-5 sm:p-8 max-w-3xl mx-auto animate-bounce-in">
            <div className="text-center mb-6">
              <div className="text-5xl mb-3">🎉</div>
              <h2 className="text-2xl sm:text-3xl font-bold gradient-text-amber mb-2">
                ประกาศผลรางวัล!
              </h2>
              {winners.length > 0 ? (
                <p className="text-krusim-muted">
                  🏆 เศรษฐีใหม่ประจำเดือน{" "}
                  <span className="text-krusim-emerald font-bold">{winners.length}</span>{" "}
                  คน — เงินรางวัลรวม{" "}
                  <span className="text-krusim-amber font-bold">
                    {formatMoney(totalPaid)}
                  </span>{" "}
                  บาท
                </p>
              ) : (
                <p className="text-krusim-muted">ไม่มีผู้ถูกรางวัลในงวดนี้ 😢</p>
              )}
            </div>

            {winners.length > 0 && (
              <div className="space-y-3 mb-6">
                {winners.map((w, idx) => (
                  <div
                    key={`${w.room}-${w.no}-${w.ticketNumber}-${idx}`}
                    className="bg-gradient-to-r from-krusim-dark to-krusim-card rounded-xl p-4 flex items-center gap-4 border border-krusim-amber/20 animate-slide-up"
                    style={{ animationDelay: `${150 * idx}ms` }}
                  >
                    <div className="p-3 bg-krusim-amber/10 rounded-xl">
                      <Award className="w-6 h-6 text-krusim-amber" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="font-bold text-lg">{w.name}</p>
                      <p className="text-xs text-krusim-muted">
                        ห้อง {w.room} เลขที่ {w.no} • สลากเลข{" "}
                        <span className="font-mono text-krusim-amber">
                          {w.ticketNumber}
                        </span>
                      </p>
                      <p className="text-xs text-krusim-emerald-light mt-0.5">
                        {w.prizeType}
                      </p>
                    </div>
                    <div className="text-right flex-shrink-0">
                      <p className="text-xl font-bold gradient-text-emerald">
                        +{formatMoney(w.prizeAmount)}
                      </p>
                      <p className="text-[10px] text-krusim-muted">บาท</p>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="flex gap-3 justify-center">
              <button
                onClick={handleReset}
                className="flex items-center gap-2 px-6 py-3 rounded-xl bg-krusim-card border border-krusim-border text-krusim-muted hover:text-krusim-white transition-colors"
              >
                <RotateCcw className="w-4 h-4" />
                รีเซ็ต
              </button>
              {winners.length > 0 && (
                <button
                  onClick={fireConfetti}
                  className="flex items-center gap-2 px-6 py-3 rounded-xl bg-gradient-to-r from-krusim-amber to-krusim-amber-dark text-white font-semibold hover:opacity-90 transition-all"
                >
                  <PartyPopper className="w-4 h-4" />
                  จุดพลุอีก! 🎆
                </button>
              )}
            </div>
          </div>
        )}

        {settings && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 max-w-2xl mx-auto">
            <div className="glass-card rounded-xl p-3 text-center">
              <Crown className="w-5 h-5 text-krusim-amber mx-auto mb-1" />
              <p className="text-[10px] text-krusim-muted">รางวัลที่ 1</p>
              <p className="text-sm font-bold text-krusim-amber">
                {formatMoney(settings.prize_1st)}
              </p>
            </div>
            <div className="glass-card rounded-xl p-3 text-center">
              <Target className="w-5 h-5 text-krusim-emerald mx-auto mb-1" />
              <p className="text-[10px] text-krusim-muted">เลขหน้า 3 ตัว</p>
              <p className="text-sm font-bold text-krusim-emerald">
                {formatMoney(settings.prize_front3)}
              </p>
            </div>
            <div className="glass-card rounded-xl p-3 text-center">
              <Dice5 className="w-5 h-5 text-krusim-amber-light mx-auto mb-1" />
              <p className="text-[10px] text-krusim-muted">เลขท้าย 3 ตัว</p>
              <p className="text-sm font-bold text-krusim-amber-light">
                {formatMoney(settings.prize_back3)}
              </p>
            </div>
            <div className="glass-card rounded-xl p-3 text-center">
              <Hash className="w-5 h-5 text-krusim-white mx-auto mb-1" />
              <p className="text-[10px] text-krusim-muted">เลขท้าย 2 ตัว</p>
              <p className="text-sm font-bold text-krusim-white">
                {formatMoney(settings.prize_back2)}
              </p>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
