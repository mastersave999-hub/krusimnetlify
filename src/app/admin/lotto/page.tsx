"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Loader2,
  Sparkles,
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
  Ticket,
  Users,
} from "lucide-react";
import { api } from "@/lib/api";
import { getAdminToken } from "@/lib/session";
import {
  LOTTO_PRIZE_RULES,
  deriveDrawNumbers,
  formatCardRewardSummary,
} from "@/lib/lotto";
import { cn, delay, generateRandomLotto } from "@/lib/utils";
import type { LotteryTicket, LottoWinner } from "@/lib/types";

function DigitBox({
  digit,
  isSpinning,
  delayMs = 0,
}: {
  digit: string;
  isSpinning: boolean;
  delayMs?: number;
}) {
  const [displayDigit, setDisplayDigit] = useState(digit);
  const [spinningState, setSpinningState] = useState(false);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const stopTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wasSpinningRef = useRef(false);

  useEffect(() => {
    if (stopTimeoutRef.current) {
      clearTimeout(stopTimeoutRef.current);
      stopTimeoutRef.current = null;
    }

    if (isSpinning) {
      wasSpinningRef.current = true;
      setSpinningState(true);
      if (!timerRef.current) {
        timerRef.current = setInterval(() => {
          setDisplayDigit(String(Math.floor(Math.random() * 10)));
        }, 60);
      }
    } else if (wasSpinningRef.current) {
      wasSpinningRef.current = false;
      stopTimeoutRef.current = setTimeout(() => {
        if (timerRef.current) {
          clearInterval(timerRef.current);
          timerRef.current = null;
        }
        setSpinningState(false);
        setDisplayDigit(digit);
      }, delayMs);
    } else {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
      setSpinningState(false);
      setDisplayDigit(digit);
    }
  }, [isSpinning, digit, delayMs]);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      if (stopTimeoutRef.current) clearTimeout(stopTimeoutRef.current);
    };
  }, []);

  return (
    <div
      className={cn(
        "w-11 h-14 sm:w-14 sm:h-20 md:w-16 md:h-20 lg:w-20 lg:h-24 rounded-xl flex items-center justify-center text-2xl sm:text-4xl lg:text-5xl font-bold font-mono tabular-nums transition-all duration-300",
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
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // Per-room selector state
  const [rooms, setRooms] = useState<string[]>([]);
  const [allPending, setAllPending] = useState<LotteryTicket[]>([]);
  const [selectedRoom, setSelectedRoom] = useState("");

  // Single 6-digit draw state
  const [phase, setPhase] = useState<"idle" | "spinning" | "done">("idle");
  const [winning6, setWinning6] = useState("000000");
  const [isSpinning, setIsSpinning] = useState(false);

  // Manual lock mode
  const [manualMode, setManualMode] = useState(false);
  const [lockNumber, setLockNumber] = useState("");

  // Result state
  const [winners, setWinners] = useState<LottoWinner[]>([]);
  const [totalCards, setTotalCards] = useState(0);
  const [totalRealCash, setTotalRealCash] = useState(0);
  const [confirmed, setConfirmed] = useState(false);
  const [confirming, setConfirming] = useState(false);

  async function loadData() {
    try {
      const [roomsList, pending] = await Promise.all([
        api.getRooms(),
        api.getAllPendingLotteries(),
      ]);
      const roomSet = new Set(roomsList);
      for (const t of pending) {
        if (t.room) roomSet.add(t.room);
      }
      const mergedRooms = Array.from(roomSet);
      setRooms(mergedRooms);
      setAllPending(pending);
      setSelectedRoom((prev) => {
        if (prev === "ALL" || (prev && mergedRooms.includes(prev))) return prev;
        const counts = new Map<string, number>();
        for (const t of pending) counts.set(t.room, (counts.get(t.room) || 0) + 1);
        const firstWithPending = mergedRooms.find((r) => (counts.get(r) || 0) > 0);
        return firstWithPending || mergedRooms[0] || "";
      });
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

  async function handleDrawSingle() {
    if (!selectedRoom) {
      setError("กรุณาเลือกห้องที่ต้องการออกรางวัล");
      return;
    }
    if (manualMode && lockNumber.length !== 6) {
      setError("กรุณากรอกเลขล็อกให้ครบ 6 หลัก");
      return;
    }

    setError("");
    setPhase("spinning");
    const target = manualMode
      ? lockNumber.padStart(6, "0").slice(0, 6)
      : generateRandomLotto();

    setWinning6(target);
    setIsSpinning(true);
    await delay(manualMode ? 2200 : 3500);
    setIsSpinning(false);
    await delay(2700);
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
    if (!selectedRoom) {
      setError("กรุณาเลือกห้องที่ต้องการออกรางวัล");
      return;
    }
    setConfirming(true);
    setError("");
    try {
      const derived = deriveDrawNumbers(winning6);
      const res = await api.drawLotto(derived, selectedRoom);
      setWinners(res.winners);
      setTotalCards(res.totalCards ?? 0);
      setTotalRealCash(res.totalRealCash ?? 0);
      setConfirmed(true);
      api.getAllPendingLotteries().then(setAllPending).catch(() => {});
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
    setIsSpinning(false);
    setWinning6("000000");
    setConfirmed(false);
    setWinners([]);
    setTotalCards(0);
    setTotalRealCash(0);
    setLockNumber("");
    setError("");
    loadData();
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-krusim-black">
        <Loader2 className="w-8 h-8 animate-spin text-krusim-amber" />
      </div>
    );
  }

  const derived = deriveDrawNumbers(winning6);
  const lockPreview = lockNumber.length === 6 ? deriveDrawNumbers(lockNumber) : null;
  const showDerivedValues = phase === "done";

  const pendingByRoom = new Map<string, number>();
  for (const t of allPending) {
    pendingByRoom.set(t.room, (pendingByRoom.get(t.room) || 0) + 1);
  }
  const selectedPendingCount =
    selectedRoom === "ALL" ? allPending.length : pendingByRoom.get(selectedRoom) || 0;
  const selectedRoomLabel =
    selectedRoom === "ALL" ? "ทุกห้อง" : selectedRoom ? `ม.${selectedRoom}` : "-";

  return (
    <div className="min-h-screen relative overflow-hidden">
      <div className="absolute inset-0 pointer-events-none">
        <div className="absolute top-0 left-1/4 w-96 h-96 bg-krusim-amber/5 rounded-full blur-3xl" />
        <div className="absolute bottom-0 right-1/4 w-96 h-96 bg-krusim-emerald/5 rounded-full blur-3xl" />
      </div>

      <header className="relative z-10 border-b border-krusim-border bg-krusim-black/90 lg:backdrop-blur-lg">
        <div className="container-admin flex items-center justify-between py-3">
          <a
            href="/admin/dashboard"
            className="flex items-center gap-2 text-krusim-muted hover:text-krusim-white transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            <span className="text-sm">กลับ Studio</span>
          </a>
          <div className="inline-flex items-center gap-1.5 text-xs text-krusim-amber bg-krusim-amber/10 border border-krusim-amber/25 px-3 py-1.5 rounded-lg">
            <Ticket className="w-3.5 h-3.5" />
            <span>ตรวจจากสลาก 6 หลักใบเดียวกัน</span>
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
            ห้องที่เลือก:{" "}
            <span className="text-krusim-white font-semibold">{selectedRoomLabel}</span> •
            รอตรวจ:{" "}
            <span className="text-krusim-amber font-bold tabular-nums">
              {selectedPendingCount}
            </span>{" "}
            ใบ{" "}
            <span className="text-xs text-krusim-muted">
              (รวมทุกห้อง {allPending.length} ใบ)
            </span>
          </p>
        </div>

        {error && (
          <div className="max-w-lg mx-auto flex items-center gap-2 bg-krusim-red/10 border border-krusim-red/20 rounded-xl px-4 py-3 animate-fade-in">
            <AlertCircle className="w-5 h-5 text-krusim-red shrink-0" />
            <p className="text-sm text-krusim-red">{error}</p>
            <button onClick={() => setError("")} className="ml-auto">
              <X className="w-4 h-4 text-krusim-red" />
            </button>
          </div>
        )}

        {/* Per-Room Selector */}
        <div className="glass-card rounded-2xl p-4 max-w-2xl mx-auto space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs sm:text-sm font-semibold text-krusim-amber flex items-center gap-1.5">
              <Users className="w-4 h-4" />
              เลือกห้องที่ต้องการออกรางวัล (แยกตรวจรายห้อง)
            </span>
            <span className="text-[11px] text-krusim-muted">
              สลากห้องอื่นที่ไม่ได้เลือกจะยังคงสถานะรอตรวจ
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            {rooms.map((rm) => {
              const count = pendingByRoom.get(rm) || 0;
              const active = selectedRoom === rm;
              return (
                <button
                  key={rm}
                  type="button"
                  disabled={phase !== "idle" || confirming}
                  onClick={() => {
                    setSelectedRoom(rm);
                    setError("");
                  }}
                  className={cn(
                    "px-3 py-1.5 rounded-xl text-xs sm:text-sm font-medium border transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed",
                    active
                      ? "bg-krusim-amber/20 border-krusim-amber text-krusim-amber font-bold shadow-glow-amber"
                      : "bg-krusim-dark/80 border-krusim-border text-krusim-gray-light hover:border-krusim-amber/40"
                  )}
                >
                  <span>ม.{rm}</span>
                  <span
                    className={cn(
                      "px-1.5 py-0.5 rounded-md text-[10px] font-mono tabular-nums",
                      count > 0
                        ? "bg-krusim-emerald/20 text-krusim-emerald-light"
                        : "bg-krusim-card text-krusim-muted"
                    )}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
            <button
              type="button"
              disabled={phase !== "idle" || confirming}
              onClick={() => {
                setSelectedRoom("ALL");
                setError("");
              }}
              className={cn(
                "px-3 py-1.5 rounded-xl text-xs sm:text-sm font-medium border transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed",
                selectedRoom === "ALL"
                  ? "bg-krusim-pink/20 border-krusim-pink text-krusim-pink font-bold"
                  : "bg-krusim-dark/80 border-krusim-border text-krusim-muted hover:border-krusim-pink/40"
              )}
            >
              <span>ทุกห้อง</span>
              <span className="px-1.5 py-0.5 rounded-md text-[10px] font-mono tabular-nums bg-krusim-card">
                {allPending.length}
              </span>
            </button>
          </div>
        </div>

        {phase === "idle" && (
          <div className="flex justify-center">
            <button
              type="button"
              onClick={() => setManualMode(!manualMode)}
              className={cn(
                "flex items-center gap-2 px-4 py-2 rounded-xl text-sm transition-all border cursor-pointer",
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
          <div className="glass-card rounded-2xl p-5 max-w-lg mx-auto animate-slide-up space-y-3">
            <h3 className="text-sm font-semibold text-krusim-amber flex items-center gap-2">
              <Lock className="w-4 h-4" />
              พิมพ์ล็อกเลข 6 หลักที่ต้องการออกรางวัล
            </h3>
            <input
              type="text"
              inputMode="numeric"
              maxLength={6}
              value={lockNumber}
              onChange={(e) =>
                setLockNumber(e.target.value.replace(/\D/g, "").slice(0, 6))
              }
              placeholder="เช่น 123456"
              className="w-full bg-krusim-dark border border-krusim-border rounded-xl px-4 py-3 text-center font-mono text-2xl tracking-[0.25em] focus:outline-none focus:border-krusim-amber/50 transition-all"
            />
            {lockPreview ? (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 text-center">
                <div className="bg-krusim-dark/80 rounded-lg px-2 py-1.5 border border-krusim-border/50">
                  <p className="text-[10px] text-krusim-muted">6 ตัวตรง</p>
                  <p className="font-mono font-bold text-sm text-krusim-amber">
                    {lockPreview.prize1st}
                  </p>
                </div>
                <div className="bg-krusim-dark/80 rounded-lg px-2 py-1.5 border border-krusim-border/50">
                  <p className="text-[10px] text-krusim-muted">เลขหน้า 3 ตัว</p>
                  <p className="font-mono font-bold text-sm text-krusim-emerald-light">
                    {lockPreview.front3}
                  </p>
                </div>
                <div className="bg-krusim-dark/80 rounded-lg px-2 py-1.5 border border-krusim-border/50">
                  <p className="text-[10px] text-krusim-muted">เลขท้าย 3 ตัว</p>
                  <p className="font-mono font-bold text-sm text-krusim-amber-light">
                    {lockPreview.back3}
                  </p>
                </div>
                <div className="bg-krusim-dark/80 rounded-lg px-2 py-1.5 border border-krusim-border/50">
                  <p className="text-[10px] text-krusim-muted">เลขท้าย 2 ตัว</p>
                  <p className="font-mono font-bold text-sm text-krusim-white">
                    {lockPreview.back2}
                  </p>
                </div>
              </div>
            ) : (
              <p className="text-xs text-center text-krusim-muted">
                กรอกให้ครบ 6 หลัก ({lockNumber.length}/6)
              </p>
            )}
          </div>
        )}

        {/* Main Single 6-Digit Draw Stage */}
        <div className="max-w-3xl mx-auto">
          <div
            className={cn(
              "glass-card rounded-3xl p-5 sm:p-8 text-center transition-all duration-500 space-y-5",
              phase === "done"
                ? "border-krusim-amber/50 shadow-glow-amber"
                : "border-krusim-amber/20"
            )}
          >
            <div>
              <div className="flex items-center justify-center gap-2 mb-1.5">
                <span className="text-2xl sm:text-3xl">🏆</span>
                <h2 className="font-display text-2xl sm:text-3xl font-bold gradient-text-amber">
                  เลขรางวัลประจำงวด (6 หลัก)
                </h2>
                <span className="text-2xl sm:text-3xl">🏆</span>
              </div>
              <p className="text-xs sm:text-sm text-krusim-muted">
                ตรวจรางวัลทั้งหมดจากเลข 6 หลักใบเดียวกัน
              </p>
            </div>

            <div className="flex items-center justify-center gap-1.5 sm:gap-2.5 lg:gap-3.5">
              {winning6.split("").map((d, idx) => (
                <DigitBox
                  key={`win6-${idx}`}
                  digit={d}
                  isSpinning={isSpinning}
                  delayMs={500 * idx}
                />
              ))}
            </div>

            {/* Derived 4 Criteria */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-2 text-left">
              <div
                className={cn(
                  "rounded-xl p-3 border transition-colors",
                  showDerivedValues
                    ? "bg-krusim-amber/10 border-krusim-amber/35"
                    : "bg-krusim-dark/70 border-krusim-border/40"
                )}
              >
                <p className="text-[11px] text-krusim-muted">
                  {LOTTO_PRIZE_RULES.prize1st.label}
                </p>
                <p className="font-mono text-lg font-bold text-krusim-amber tracking-wider mt-0.5">
                  {showDerivedValues ? derived.prize1st : "------"}
                </p>
                <p className="text-[11px] text-krusim-gray-light mt-1 leading-snug">
                  {LOTTO_PRIZE_RULES.prize1st.reward}
                </p>
              </div>

              <div
                className={cn(
                  "rounded-xl p-3 border transition-colors",
                  showDerivedValues
                    ? "bg-krusim-emerald/10 border-krusim-emerald/35"
                    : "bg-krusim-dark/70 border-krusim-border/40"
                )}
              >
                <p className="text-[11px] text-krusim-muted">
                  {LOTTO_PRIZE_RULES.front3.label}
                </p>
                <p className="font-mono text-lg font-bold text-krusim-emerald-light tracking-wider mt-0.5">
                  {showDerivedValues ? derived.front3 : "---"}
                </p>
                <p className="text-[11px] text-krusim-gray-light mt-1 leading-snug">
                  {LOTTO_PRIZE_RULES.front3.reward}
                </p>
              </div>

              <div
                className={cn(
                  "rounded-xl p-3 border transition-colors",
                  showDerivedValues
                    ? "bg-krusim-amber/10 border-krusim-amber/30"
                    : "bg-krusim-dark/70 border-krusim-border/40"
                )}
              >
                <p className="text-[11px] text-krusim-muted">
                  {LOTTO_PRIZE_RULES.back3.label}
                </p>
                <p className="font-mono text-lg font-bold text-krusim-amber-light tracking-wider mt-0.5">
                  {showDerivedValues ? derived.back3 : "---"}
                </p>
                <p className="text-[11px] text-krusim-gray-light mt-1 leading-snug">
                  {LOTTO_PRIZE_RULES.back3.reward}
                </p>
              </div>

              <div
                className={cn(
                  "rounded-xl p-3 border transition-colors",
                  showDerivedValues
                    ? "bg-krusim-card/90 border-krusim-border"
                    : "bg-krusim-dark/70 border-krusim-border/40"
                )}
              >
                <p className="text-[11px] text-krusim-muted">
                  {LOTTO_PRIZE_RULES.back2.label}
                </p>
                <p className="font-mono text-lg font-bold text-krusim-white tracking-wider mt-0.5">
                  {showDerivedValues ? derived.back2 : "--"}
                </p>
                <p className="text-[11px] text-krusim-gray-light mt-1 leading-snug">
                  {LOTTO_PRIZE_RULES.back2.reward}
                </p>
              </div>
            </div>

            {phase === "idle" && (
              <button
                type="button"
                onClick={handleDrawSingle}
                disabled={manualMode && lockNumber.length !== 6}
                className="min-h-[52px] bg-gradient-to-r from-krusim-amber via-yellow-500 to-krusim-amber-dark text-white font-bold px-10 py-3.5 rounded-2xl hover:brightness-110 active:scale-[0.98] transition-all flex items-center justify-center gap-2 mx-auto text-base sm:text-lg animate-pulse-glow disabled:opacity-50 cursor-pointer"
              >
                <Crown className="w-6 h-6" />
                สุ่มเลขรางวัล 6 หลัก!
              </button>
            )}

            {phase === "spinning" && (
              <p className="text-krusim-amber animate-pulse text-lg font-bold py-2">
                🎰 กำลังสุ่มเลขรางวัล 6 หลัก... ลุ้น! 🎰
              </p>
            )}
          </div>
        </div>

        {phase === "done" && !confirmed && (
          <div className="flex flex-wrap items-center justify-center gap-3 animate-bounce-in">
            <button
              type="button"
              onClick={handleConfirmResults}
              disabled={confirming}
              className="bg-gradient-to-r from-krusim-emerald via-pink-500 to-krusim-emerald-dark text-white font-bold px-8 py-4 rounded-2xl hover:opacity-90 active:scale-[0.98] transition-all text-base sm:text-lg shadow-glow-emerald flex items-center justify-center gap-3 disabled:opacity-50 cursor-pointer"
            >
              {confirming ? (
                <Loader2 className="w-6 h-6 animate-spin" />
              ) : (
                <>
                  <Award className="w-6 h-6" />
                  ยืนยันและตรวจผลรางวัล ({selectedRoomLabel})
                </>
              )}
            </button>
            <button
              type="button"
              onClick={handleReset}
              disabled={confirming}
              className="flex items-center gap-2 px-6 py-4 rounded-2xl bg-krusim-card border border-krusim-border text-krusim-muted hover:text-krusim-white transition-colors cursor-pointer disabled:opacity-50"
            >
              <RotateCcw className="w-4 h-4" />
              สุ่มใหม่ / รีเซ็ต
            </button>
          </div>
        )}

        {confirmed && (
          <div className="glass-card rounded-2xl p-5 sm:p-8 max-w-3xl mx-auto animate-bounce-in">
            <div className="text-center mb-6">
              <div className="text-5xl mb-3">🎉</div>
              <h2 className="text-2xl sm:text-3xl font-bold gradient-text-amber mb-2">
                ประกาศผลรางวัล ({selectedRoomLabel})!
              </h2>
              <p className="font-mono text-lg font-bold text-krusim-amber tracking-widest mb-2">
                เลขที่ออก: {derived.prize1st}
              </p>
              {winners.length > 0 ? (
                <p className="text-krusim-muted">
                  🏆 ผู้ถูกรางวัล{" "}
                  <span className="text-krusim-emerald font-bold">{winners.length}</span>{" "}
                  ใบ —{" "}
                  <span className="text-krusim-amber font-bold">
                    {formatCardRewardSummary(totalCards, totalRealCash)}
                  </span>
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
                    className="bg-gradient-to-r from-krusim-dark to-krusim-card rounded-xl p-4 flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4 border border-krusim-amber/20 animate-slide-up"
                    style={{ animationDelay: `${150 * idx}ms` }}
                  >
                    <div className="flex items-center gap-3 flex-1 min-w-0">
                      <div className="p-3 bg-krusim-amber/10 rounded-xl shrink-0">
                        <Award className="w-6 h-6 text-krusim-amber" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="font-bold text-base sm:text-lg truncate">
                          {w.name}
                        </p>
                        <p className="text-xs text-krusim-muted">
                          ห้อง {w.room} เลขที่ {w.no} • สลากเลข{" "}
                          <span className="font-mono text-krusim-amber font-semibold">
                            {w.ticketNumber}
                          </span>
                        </p>
                        <p className="text-xs text-krusim-emerald-light mt-0.5">
                          {w.prizeType}
                        </p>
                      </div>
                    </div>
                    <div className="sm:text-right flex-shrink-0">
                      <span className="inline-flex items-center px-3 py-1.5 rounded-xl bg-krusim-amber/15 border border-krusim-amber/30 text-xs sm:text-sm font-bold text-krusim-amber">
                        {w.prizeReward || w.prizeType}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="flex gap-3 justify-center">
              <button
                type="button"
                onClick={handleReset}
                className="flex items-center gap-2 px-6 py-3 rounded-xl bg-krusim-card border border-krusim-border text-krusim-muted hover:text-krusim-white transition-colors cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                รีเซ็ต
              </button>
              {winners.length > 0 && (
                <button
                  type="button"
                  onClick={fireConfetti}
                  className="flex items-center gap-2 px-6 py-3 rounded-xl bg-gradient-to-r from-krusim-amber to-krusim-amber-dark text-white font-semibold hover:opacity-90 transition-all cursor-pointer"
                >
                  <PartyPopper className="w-4 h-4" />
                  จุดพลุอีก! 🎆
                </button>
              )}
            </div>
          </div>
        )}

        {/* Fixed Card Prize Reference */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 max-w-3xl mx-auto">
          <div className="glass-card rounded-xl p-3.5 text-center">
            <Crown className="w-5 h-5 text-krusim-amber mx-auto mb-1" />
            <p className="text-xs font-semibold text-krusim-white">
              {LOTTO_PRIZE_RULES.prize1st.label}
            </p>
            <p className="text-xs font-bold text-krusim-amber mt-1">
              {LOTTO_PRIZE_RULES.prize1st.reward}
            </p>
          </div>
          <div className="glass-card rounded-xl p-3.5 text-center">
            <Target className="w-5 h-5 text-krusim-emerald mx-auto mb-1" />
            <p className="text-xs font-semibold text-krusim-white">
              {LOTTO_PRIZE_RULES.front3.label}
            </p>
            <p className="text-xs font-bold text-krusim-emerald-light mt-1">
              {LOTTO_PRIZE_RULES.front3.reward}
            </p>
          </div>
          <div className="glass-card rounded-xl p-3.5 text-center">
            <Dice5 className="w-5 h-5 text-krusim-amber-light mx-auto mb-1" />
            <p className="text-xs font-semibold text-krusim-white">
              {LOTTO_PRIZE_RULES.back3.label}
            </p>
            <p className="text-xs font-bold text-krusim-amber-light mt-1">
              {LOTTO_PRIZE_RULES.back3.reward}
            </p>
          </div>
          <div className="glass-card rounded-xl p-3.5 text-center">
            <Hash className="w-5 h-5 text-krusim-white mx-auto mb-1" />
            <p className="text-xs font-semibold text-krusim-white">
              {LOTTO_PRIZE_RULES.back2.label}
            </p>
            <p className="text-xs font-bold text-krusim-white mt-1">
              {LOTTO_PRIZE_RULES.back2.reward}
            </p>
          </div>
        </div>
      </main>
    </div>
  );
}
