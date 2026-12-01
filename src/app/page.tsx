"use client";

import { useEffect, useState } from "react";
import {
  Sparkles,
  ChevronDown,
  Hash,
  ArrowRight,
  Lock,
  ShieldCheck,
  AlertCircle,
  Loader2,
} from "lucide-react";
import { api } from "@/lib/api";
import { FloatingIcons } from "@/components/FloatingIcons";
import { PinInput } from "@/components/PinInput";
import { PwaInstallPrompt } from "@/components/PwaInstallPrompt";
import type { Student } from "@/lib/types";

export default function HomePage() {
  const [rooms, setRooms] = useState<string[]>([]);
  const [selectedRoom, setSelectedRoom] = useState("");
  const [studentNo, setStudentNo] = useState("");
  const [student, setStudent] = useState<Student | null>(null);
  const [step, setStep] = useState<"select" | "pin" | "set_pin">("select");
  const [pin, setPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const existing = sessionStorage.getItem("krusim_session");
    if (existing) {
      window.location.href = "/dashboard";
      return;
    }

    api
      .getRooms()
      .then((list) => {
        setRooms(list);
        if (list.length > 0) setSelectedRoom(list[0]);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : "โหลดข้อมูลห้องเรียนไม่สำเร็จ");
      })
      .finally(() => setLoading(false));
  }, []);

  async function handleLookupStudent(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    const no = parseInt(studentNo, 10);
    if (!selectedRoom || Number.isNaN(no) || no <= 0) {
      setError("กรุณาเลือกห้องเรียนและกรอกเลขที่ให้ถูกต้อง");
      return;
    }

    setSubmitting(true);
    try {
      const found = await api.getStudent(selectedRoom, no);
      if (!found) {
        setError(`ไม่พบข้อมูลนักเรียนห้อง ${selectedRoom} เลขที่ ${no}`);
        return;
      }
      setStudent(found);
      setPin("");
      setConfirmPin("");
      setStep(found.pin ? "pin" : "set_pin");
    } catch (err) {
      setError(err instanceof Error ? err.message : "เกิดข้อผิดพลาด");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleVerifyPin(e: React.FormEvent) {
    e.preventDefault();
    if (!student || pin.length !== 4) {
      setError("กรุณากรอกรหัส PIN 4 หลัก");
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      const ok = await api.verifyPin(selectedRoom, student.no, pin);
      if (ok) {
        sessionStorage.setItem(
          "krusim_session",
          JSON.stringify({ room: selectedRoom, no: student.no, name: student.name })
        );
        window.location.href = "/dashboard";
      } else {
        setError("รหัส PIN ไม่ถูกต้อง");
        setPin("");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "เกิดข้อผิดพลาด");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSetPin(e: React.FormEvent) {
    e.preventDefault();
    if (!student || pin.length !== 4) {
      setError("กรุณาตั้งรหัส PIN 4 หลัก");
      return;
    }
    if (pin !== confirmPin) {
      setError("รหัส PIN ทั้งสองช่องไม่ตรงกัน");
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      const ok = await api.setPin(selectedRoom, student.no, pin);
      if (ok) {
        sessionStorage.setItem(
          "krusim_session",
          JSON.stringify({ room: selectedRoom, no: student.no, name: student.name })
        );
        window.location.href = "/dashboard";
      } else {
        setError("ไม่สามารถตั้งรหัส PIN ได้ กรุณาลองใหม่");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "เกิดข้อผิดพลาด");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen relative flex flex-col items-center justify-center px-4 py-8 sm:py-12 overflow-hidden">
      <FloatingIcons />

      <div className="relative z-10 w-full max-w-md space-y-6 animate-fade-in">
        {/* Brand Header */}
        <div className="text-center space-y-2.5">
          <div className="inline-flex items-center justify-center gap-3 mb-1">
            <span className="text-5xl sm:text-6xl mascot-wave inline-block select-none">
              🐰
            </span>
            <div className="inline-flex items-center justify-center w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-gradient-to-br from-krusim-pink to-krusim-pink-dark shadow-glow-pink border border-white/15">
              <Sparkles className="w-7 h-7 sm:w-8 sm:h-8 text-white" />
            </div>
          </div>
          <h1 className="font-display text-4xl sm:text-5xl font-bold tracking-tight">
            <span className="gradient-text-pink">Kru</span>
            <span className="gradient-text-amber">Sim</span>
          </h1>
          <p className="text-krusim-muted text-sm sm:text-base">
            ระบบธนาคารและติดตามคะแนนประจำวิชาครูซิ้ม 🌸
          </p>
        </div>

        {/* Main Card */}
        <div className="glass-card rounded-3xl p-6 sm:p-8 space-y-6">
          {/* Step Indicator */}
          {!loading && (
            <div className="flex items-center justify-center gap-2 text-xs">
              <span
                className={
                  step === "select"
                    ? "px-3 py-1 rounded-full bg-krusim-pink/20 text-krusim-pink-light border border-krusim-pink/35 font-medium"
                    : "px-3 py-1 rounded-full bg-krusim-dark/70 text-krusim-muted border border-krusim-border/50"
                }
              >
                1. เลือกห้องและเลขที่
              </span>
              <span className="text-krusim-border">→</span>
              <span
                className={
                  step !== "select"
                    ? "px-3 py-1 rounded-full bg-krusim-pink/20 text-krusim-pink-light border border-krusim-pink/35 font-medium"
                    : "px-3 py-1 rounded-full bg-krusim-dark/70 text-krusim-muted border border-krusim-border/50"
                }
              >
                2. {step === "set_pin" ? "ตั้งรหัส PIN" : "ยืนยัน PIN"}
              </span>
            </div>
          )}

          {loading ? (
            <div className="py-12 flex flex-col items-center justify-center gap-3 text-krusim-muted">
              <Loader2 className="w-8 h-8 animate-spin text-krusim-pink" />
              <span className="text-sm">กำลังเชื่อมต่อระบบ...</span>
            </div>
          ) : step === "select" ? (
            <form onSubmit={handleLookupStudent} className="space-y-4">
              <div className="text-center pb-1">
                <h2 className="font-display text-2xl font-bold gradient-text-pink">
                  เข้าสู่ระบบนักเรียน
                </h2>
                <p className="text-xs text-krusim-muted mt-1">
                  เลือกห้องเรียนและกรอกเลขที่ของคุณเพื่อเริ่มต้น
                </p>
              </div>

              <div className="space-y-4">
                <div>
                  <label
                    htmlFor="student-room"
                    className="block text-xs font-medium text-krusim-gray-light mb-1.5"
                  >
                    เลือกห้องเรียน
                  </label>
                  <div className="relative">
                    <select
                      id="student-room"
                      value={selectedRoom}
                      onChange={(e) => setSelectedRoom(e.target.value)}
                      className="w-full min-h-[48px] bg-krusim-dark/90 border border-krusim-border rounded-xl px-4 py-3 text-sm sm:text-base text-krusim-white appearance-none focus:outline-none focus-visible:ring-2 focus-visible:ring-krusim-pink/50 focus:border-krusim-pink transition-all cursor-pointer"
                    >
                      {rooms.map((room) => (
                        <option key={room} value={room}>
                          ห้อง ม.{room}
                        </option>
                      ))}
                    </select>
                    <ChevronDown className="absolute right-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-krusim-muted pointer-events-none" />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="student-no"
                    className="block text-xs font-medium text-krusim-gray-light mb-1.5"
                  >
                    เลขที่นักเรียน
                  </label>
                  <div className="relative">
                    <Hash className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-krusim-muted" />
                    <input
                      id="student-no"
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={60}
                      value={studentNo}
                      onChange={(e) => setStudentNo(e.target.value)}
                      placeholder="กรอกเลขที่ เช่น 1"
                      className="w-full min-h-[48px] bg-krusim-dark/90 border border-krusim-border rounded-xl pl-10 pr-4 py-3 text-sm sm:text-base text-krusim-white placeholder:text-krusim-gray focus:outline-none focus-visible:ring-2 focus-visible:ring-krusim-pink/50 focus:border-krusim-pink transition-all"
                    />
                  </div>
                </div>
              </div>

              {error && (
                <div
                  role="alert"
                  className="flex items-center gap-2.5 bg-krusim-red/10 border border-krusim-red/30 rounded-xl px-3.5 py-3 text-xs sm:text-sm text-red-300"
                >
                  <AlertCircle className="w-4 h-4 flex-shrink-0 text-krusim-red" />
                  <span>{error}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[48px] bg-gradient-to-r from-krusim-emerald to-krusim-emerald-dark text-white font-semibold py-3 rounded-xl shadow-glow-pink hover:brightness-110 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-krusim-pink-light transition-all flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
              >
                {submitting ? (
                  <Loader2 className="w-5 h-5 animate-spin" />
                ) : (
                  <>
                    <span>ดำเนินการต่อ</span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </form>
          ) : step === "pin" && student ? (
            <form onSubmit={handleVerifyPin} className="space-y-5 animate-fade-in">
              <div className="text-center">
                <div className="w-12 h-12 rounded-2xl bg-krusim-emerald/15 border border-krusim-emerald/30 flex items-center justify-center mx-auto mb-3">
                  <Lock className="w-6 h-6 text-krusim-emerald-light" />
                </div>
                <p className="font-bold text-lg sm:text-xl text-krusim-white">
                  {student.name}
                </p>
                <p className="text-xs sm:text-sm text-krusim-muted mt-0.5">
                  ห้อง ม.{selectedRoom} • เลขที่ {student.no}
                </p>
                <p className="text-xs text-krusim-gray-light mt-3">
                  กรุณากรอกรหัส PIN 4 หลักเพื่อเข้าใช้งาน
                </p>
              </div>

              <PinInput value={pin} onChange={setPin} disabled={submitting} />

              {error && (
                <div
                  role="alert"
                  className="flex items-center gap-2.5 bg-krusim-red/10 border border-krusim-red/30 rounded-xl px-3.5 py-3 text-xs sm:text-sm text-red-300"
                >
                  <AlertCircle className="w-4 h-4 flex-shrink-0 text-krusim-red" />
                  <span>{error}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting || pin.length !== 4}
                className="w-full min-h-[48px] bg-gradient-to-r from-krusim-emerald to-krusim-emerald-dark text-white font-semibold py-3 rounded-xl shadow-glow-pink hover:brightness-110 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-krusim-pink-light transition-all flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
              >
                {submitting ? (
                  <Loader2 className="w-5 h-5 animate-spin" />
                ) : (
                  "ยืนยันรหัส PIN"
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  setStep("select");
                  setError("");
                }}
                className="w-full min-h-[44px] text-sm text-krusim-muted hover:text-krusim-white rounded-xl hover:bg-krusim-dark/60 transition-colors py-2 cursor-pointer"
              >
                ← เปลี่ยนห้องเรียนหรือเลขที่
              </button>
            </form>
          ) : step === "set_pin" && student ? (
            <form onSubmit={handleSetPin} className="space-y-4 animate-fade-in">
              <div className="text-center">
                <div className="w-12 h-12 rounded-2xl bg-krusim-amber/15 border border-krusim-amber/30 flex items-center justify-center mx-auto mb-3">
                  <ShieldCheck className="w-6 h-6 text-krusim-amber" />
                </div>
                <p className="font-bold text-lg sm:text-xl text-krusim-white">
                  {student.name}
                </p>
                <p className="text-xs sm:text-sm text-krusim-muted mt-0.5">
                  ห้อง ม.{selectedRoom} • เลขที่ {student.no}
                </p>
                <p className="text-xs text-krusim-amber-light mt-2">
                  เข้าใช้งานครั้งแรก! ตั้งรหัส PIN 4 หลักของคุณ
                </p>
              </div>

              <div className="space-y-4 pt-1">
                <div>
                  <p className="text-xs font-medium text-krusim-gray-light text-center mb-2">
                    ตั้งรหัส PIN (4 หลัก)
                  </p>
                  <PinInput value={pin} onChange={setPin} disabled={submitting} />
                </div>
                <div>
                  <p className="text-xs font-medium text-krusim-gray-light text-center mb-2">
                    ยืนยันรหัส PIN อีกครั้ง
                  </p>
                  <PinInput value={confirmPin} onChange={setConfirmPin} disabled={submitting} />
                </div>
              </div>

              {error && (
                <div
                  role="alert"
                  className="flex items-center gap-2.5 bg-krusim-red/10 border border-krusim-red/30 rounded-xl px-3.5 py-3 text-xs sm:text-sm text-red-300"
                >
                  <AlertCircle className="w-4 h-4 flex-shrink-0 text-krusim-red" />
                  <span>{error}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting || pin.length !== 4 || confirmPin.length !== 4}
                className="w-full min-h-[48px] bg-gradient-to-r from-krusim-amber to-krusim-amber-dark text-white font-semibold py-3 rounded-xl shadow-glow-amber hover:brightness-110 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-krusim-amber-light transition-all flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
              >
                {submitting ? (
                  <Loader2 className="w-5 h-5 animate-spin" />
                ) : (
                  "บันทึกรหัส PIN และเข้าสู่ระบบ"
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  setStep("select");
                  setError("");
                }}
                className="w-full min-h-[44px] text-sm text-krusim-muted hover:text-krusim-white rounded-xl hover:bg-krusim-dark/60 transition-colors py-2 cursor-pointer"
              >
                ← เปลี่ยนห้องเรียนหรือเลขที่
              </button>
            </form>
          ) : null}
        </div>

        <PwaInstallPrompt variant="banner" />

        <div className="text-center">
          <a
            href="/admin"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs text-krusim-gray-light hover:text-krusim-white hover:bg-krusim-card/60 border border-transparent hover:border-krusim-border/50 transition-all"
          >
            สำหรับครูซิ้ม (Admin Studio) →
          </a>
        </div>
      </div>
    </div>
  );
}
