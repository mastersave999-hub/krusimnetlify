"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Ticket,
  LogOut,
  Search,
  Plus,
  Minus,
  Loader2,
  Undo2,
  CheckCircle2,
  AlertCircle,
  Users,
  Coins,
  RefreshCw,
} from "lucide-react";
import { api } from "@/lib/api";
import { clearAdminToken, getAdminToken } from "@/lib/session";
import { ListSkeleton } from "@/components/Skeleton";
import { QUICK_AMOUNTS } from "@/lib/constants";
import { cn, formatMoney } from "@/lib/utils";
import type { Student } from "@/lib/types";

interface AdminOp {
  id: string;
  ts: string;
  room: string;
  nos: number[];
  amount: number; // signed
  note: string;
  undone: boolean;
}
const OPS_KEY = "krusim_admin_ops";

export default function AdminDashboardPage() {
  const [rooms, setRooms] = useState<string[]>([]);
  const [selectedRoom, setSelectedRoom] = useState("");
  const [students, setStudents] = useState<Student[]>([]);
  const [selectedNos, setSelectedNos] = useState<number[]>([]);
  const [quickNosInput, setQuickNosInput] = useState("");
  const [amountInput, setAmountInput] = useState("");
  const [noteInput, setNoteInput] = useState("");
  const [isDeduct, setIsDeduct] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadingStudents, setLoadingStudents] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [updateProgress, setUpdateProgress] = useState<{ done: number; total: number } | null>(
    null
  );
  const [successMsg, setSuccessMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [ops, setOps] = useState<AdminOp[]>([]);
  const [undoingId, setUndoingId] = useState<string | null>(null);
  const [opsOpen, setOpsOpen] = useState(false);
  const [gasBatchMode, setGasBatchMode] = useState(false);

  useEffect(() => {
    try {
      setOps(JSON.parse(localStorage.getItem(OPS_KEY) || "[]"));
    } catch {
      setOps([]);
    }
  }, []);

  function persistOps(next: AdminOp[]) {
    const trimmed = next.slice(0, 10);
    setOps(trimmed);
    try {
      localStorage.setItem(OPS_KEY, JSON.stringify(trimmed));
    } catch {
      /* ignore */
    }
  }

  async function runBatchedMoneyUpdate(
    room: string,
    nos: number[],
    signedAmount: number,
    note?: string,
    trackProgress = false
  ): Promise<{
    updated: number;
    processedNos: number[];
    remainingNos: number[];
    failedChunk: number[];
    error?: string;
  }> {
    const uniqueNos = Array.from(new Set(nos));
    let totalUpdated = 0;
    const processedNos: number[] = [];
    // GAS v2.0 writes the whole room in 1 batch RPC -> 40 students/request (~1-2s total).
    // Legacy GAS writes 4 RPCs per student -> keep strictly 2-3 students/request to guarantee zero timeouts.
    let batchSize = gasBatchMode ? 40 : 2;
    let idx = 0;

    if (trackProgress) {
      setUpdateProgress({ done: 0, total: uniqueNos.length });
    }

    try {
      while (idx < uniqueNos.length) {
        const chunk = uniqueNos.slice(idx, idx + batchSize);
        const startedAt = Date.now();
        let res: { success: boolean; updated: number };
        try {
          res = await api.adminUpdateMoney(room, chunk, signedAmount, note);
        } catch (err) {
          return {
            updated: totalUpdated,
            processedNos,
            remainingNos: uniqueNos.slice(idx),
            failedChunk: chunk,
            error: err instanceof Error ? err.message : "เกิดข้อผิดพลาด",
          };
        }

        if (!res?.success) {
          return {
            updated: totalUpdated,
            processedNos,
            remainingNos: uniqueNos.slice(idx),
            failedChunk: chunk,
            error: "อัปเดตยอดเงินไม่สำเร็จ",
          };
        }

        const elapsed = Date.now() - startedAt;
        totalUpdated += Number(res.updated ?? chunk.length) || 0;
        processedNos.push(...chunk);
        idx += chunk.length;

        if (trackProgress) {
          setUpdateProgress({ done: processedNos.length, total: uniqueNos.length });
        }

        if (!gasBatchMode) {
          if (elapsed < 1800) {
            batchSize = 3;
          } else if (elapsed > 3500) {
            batchSize = 2;
          }
        }
      }
      return { updated: totalUpdated, processedNos, remainingNos: [], failedChunk: [] };
    } finally {
      if (trackProgress) {
        setUpdateProgress(null);
      }
    }
  }

  async function handleUndo(op: AdminOp) {
    if (op.undone) return;
    const label = `${op.amount > 0 ? "เพิ่ม" : "หัก"} ${formatMoney(Math.abs(op.amount))} บาท ให้ ${op.nos.length} คน (ห้อง ${op.room})`;
    if (!window.confirm(`ย้อนกลับรายการนี้?\n${label}`)) return;
    setUndoingId(op.id);
    setErrorMsg("");
    try {
      const res = await runBatchedMoneyUpdate(
        op.room,
        op.nos,
        -op.amount,
        `ยกเลิกรายการ${op.note ? `: ${op.note}` : ""}`
      );
      if (!res.error && res.updated > 0) {
        persistOps(ops.map((o) => (o.id === op.id ? { ...o, undone: true } : o)));
        setSuccessMsg(`ย้อนกลับรายการแล้ว (${label})`);
        if (op.room === selectedRoom) await loadStudents(selectedRoom, { fresh: true });
        setTimeout(() => setSuccessMsg(""), 4000);
      } else {
        setErrorMsg(res.error || "ย้อนกลับไม่สำเร็จ (ยอดเงินอาจไม่พอให้หักคืน)");
        if (res.processedNos.length > 0 && op.room === selectedRoom) {
          await loadStudents(selectedRoom, { preserveError: true, fresh: true });
        }
      }
    } finally {
      setUndoingId(null);
    }
  }

  useEffect(() => {
    if (!getAdminToken()) {
      window.location.href = "/admin";
      return;
    }

    Promise.all([
      api.getRooms(),
      api.getGasStatus().catch(() => ({ version: "1.0", batchMode: false })),
    ])
      .then(([list, gasStatus]) => {
        setRooms(list);
        if (list.length > 0) setSelectedRoom(list[0]);
        setGasBatchMode(Boolean(gasStatus?.batchMode));
      })
      .catch((err) => {
        setErrorMsg(err instanceof Error ? err.message : "โหลดห้องเรียนไม่สำเร็จ");
      })
      .finally(() => setLoading(false));
  }, []);

  const loadStudents = useCallback(
    async (
      room: string,
      options?: { preserveError?: boolean; keepSelectedNos?: number[]; fresh?: boolean }
    ) => {
      if (!room) return;
      setLoadingStudents(true);
      if (!options?.preserveError) {
        setErrorMsg("");
      }
      try {
        const list = await api.getStudents(room, Boolean(options?.fresh));
        setStudents(list);
        if (options?.keepSelectedNos) {
          const valid = new Set(list.map((s) => s.no));
          setSelectedNos(options.keepSelectedNos.filter((n) => valid.has(n)));
        } else {
          setSelectedNos([]);
        }
      } catch (err) {
        if (!options?.preserveError) {
          setErrorMsg(err instanceof Error ? err.message : "โหลดรายชื่อนักเรียนไม่สำเร็จ");
        }
      } finally {
        setLoadingStudents(false);
      }
    },
    []
  );

  useEffect(() => {
    if (selectedRoom) {
      loadStudents(selectedRoom);
    }
  }, [selectedRoom, loadStudents]);

  function toggleStudent(no: number) {
    setSelectedNos((prev) =>
      prev.includes(no) ? prev.filter((n) => n !== no) : [...prev, no]
    );
  }

  function applyQuickNos() {
    const parsed = quickNosInput
      .split(/[,\s]+/)
      .map((s) => parseInt(s.trim(), 10))
      .filter((n) => !Number.isNaN(n) && students.some((st) => st.no === n));
    setSelectedNos(Array.from(new Set(parsed)));
  }

  async function handleUpdateMoney() {
    const amount = parseInt(amountInput, 10);
    if (selectedNos.length === 0) {
      setErrorMsg("กรุณาเลือกนักเรียนอย่างน้อย 1 คน");
      return;
    }
    if (Number.isNaN(amount) || amount <= 0) {
      setErrorMsg("กรุณากรอกจำนวนเงินที่ถูกต้อง");
      return;
    }

    setSubmitting(true);
    setErrorMsg("");
    setSuccessMsg("");
    const totalRequested = new Set(selectedNos).size;
    try {
      const signedAmount = isDeduct ? -amount : amount;
      const res = await runBatchedMoneyUpdate(
        selectedRoom,
        selectedNos,
        signedAmount,
        noteInput.trim() || undefined,
        true
      );
      if (res.processedNos.length > 0 && res.updated > 0) {
        persistOps([
          {
            id: String(Date.now()),
            ts: new Date().toISOString(),
            room: selectedRoom,
            nos: res.processedNos,
            amount: signedAmount,
            note: noteInput.trim(),
            undone: false,
          },
          ...ops,
        ]);
        if (res.error) {
          const failedList = res.failedChunk.join(", ");
          setErrorMsg(
            `อัปเดตสำเร็จแล้ว ${res.processedNos.length}/${totalRequested} คน แต่สะดุดที่เลขที่ ${failedList} (${res.error}) — ระบบเลือกเฉพาะคนที่เหลือไว้ให้แล้ว กรุณาเช็กยอดเงินเลขที่ ${failedList} ก่อนกดซ้ำ`
          );
          await loadStudents(selectedRoom, {
            preserveError: true,
            keepSelectedNos: res.remainingNos,
            fresh: true,
          });
        } else {
          setSuccessMsg(
            `${isDeduct ? "หักเงิน" : "เพิ่มเงิน"} ${formatMoney(amount)} บาท ให้ ${
              res.updated
            } คน สำเร็จครบทุกคน!`
          );
          setAmountInput("");
          setNoteInput("");
          setSelectedNos([]);
          setQuickNosInput("");
          setTimeout(() => setSuccessMsg(""), 4000);
          await loadStudents(selectedRoom, { fresh: true });
        }
      } else {
        setErrorMsg(res.error || "อัปเดตยอดเงินไม่สำเร็จ");
      }
    } finally {
      setSubmitting(false);
    }
  }

  const filteredStudents = students.filter((s) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.trim().toLowerCase();
    return s.name.toLowerCase().includes(q) || String(s.no).includes(q);
  });

  const totalRoomMoney = students.reduce((sum, s) => sum + (Number(s.money) || 0), 0);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-krusim-black">
        <Loader2 className="w-8 h-8 animate-spin text-krusim-amber" />
      </div>
    );
  }

  return (
    <div className="min-h-screen pb-12">
      <header className="border-b border-krusim-border/70 bg-krusim-black/95 lg:backdrop-blur-xl sticky top-0 z-30">
        <div className="container-admin flex items-center justify-between gap-3 py-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <h1 className="font-display text-xl sm:text-2xl font-bold gradient-text-amber truncate">
              KruSim Studio
            </h1>
            <span className="hidden sm:inline-flex text-[11px] px-2.5 py-0.5 rounded-full bg-krusim-amber/15 text-krusim-amber border border-krusim-amber/25">
              Admin
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <a
              href="/admin/lotto"
              className="min-h-[40px] flex items-center gap-1.5 text-xs sm:text-sm font-medium text-krusim-amber hover:text-krusim-amber-light transition-colors px-3 sm:px-3.5 rounded-xl bg-krusim-amber/15 border border-krusim-amber/30 hover:bg-krusim-amber/20"
            >
              <Ticket className="w-4 h-4" />
              <span>ออกรางวัลสลาก</span>
            </a>
            <button
              type="button"
              onClick={() => {
                clearAdminToken();
                window.location.href = "/admin";
              }}
              className="min-h-[40px] flex items-center gap-1.5 text-xs sm:text-sm text-krusim-gray-light hover:text-red-300 transition-colors px-3 rounded-xl bg-krusim-card/70 border border-krusim-border/60 hover:border-krusim-red/40 hover:bg-krusim-red/10 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              <span className="hidden sm:inline">ออก</span>
            </button>
          </div>
        </div>
      </header>

      <main className="container-admin py-5 sm:py-6 space-y-5">
        {/* Room Selector Bar */}
        <div className="glass-card rounded-2xl p-3 sm:p-4 flex items-center gap-2">
          <div className="flex-1 flex items-center gap-2 overflow-x-auto pb-1 sm:pb-0 sm:flex-wrap">
            {rooms.map((room) => (
              <button
                key={room}
                type="button"
                onClick={() => setSelectedRoom(room)}
                className={cn(
                  "shrink-0 min-h-[40px] px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-all border cursor-pointer",
                  selectedRoom === room
                    ? "bg-krusim-amber text-white border-krusim-amber shadow-glow-amber"
                    : "bg-krusim-dark/80 text-krusim-gray-light border-krusim-border hover:border-krusim-amber/45 hover:text-white"
                )}
              >
                ม.{room}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => loadStudents(selectedRoom, { fresh: true })}
            disabled={loadingStudents}
            aria-label="รีเฟรชข้อมูล"
            title="รีเฟรชข้อมูล"
            className="shrink-0 min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl bg-krusim-dark/90 border border-krusim-border text-krusim-gray-light hover:text-krusim-white hover:border-krusim-amber/40 transition-colors cursor-pointer"
          >
            <RefreshCw className={cn("w-4 h-4", loadingStudents && "animate-spin text-krusim-amber")} />
          </button>
        </div>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-3 gap-2.5 sm:gap-4">
          <div className="glass-card rounded-2xl p-3.5 sm:p-4">
            <p className="text-[11px] sm:text-xs text-krusim-muted">นักเรียนห้อง {selectedRoom}</p>
            <p className="text-xl sm:text-2xl font-bold tabular-nums text-krusim-white mt-0.5">
              {students.length} <span className="text-xs font-normal text-krusim-muted">คน</span>
            </p>
          </div>
          <div className="glass-card rounded-2xl p-3.5 sm:p-4">
            <p className="text-[11px] sm:text-xs text-krusim-muted">ที่เลือกไว้</p>
            <p className="text-xl sm:text-2xl font-bold tabular-nums text-krusim-amber mt-0.5">
              {selectedNos.length} <span className="text-xs font-normal text-krusim-muted">คน</span>
            </p>
          </div>
          <div className="glass-card rounded-2xl p-3.5 sm:p-4">
            <p className="text-[11px] sm:text-xs text-krusim-muted">ยอดเงินรวมห้อง</p>
            <p className="text-lg sm:text-2xl font-bold tabular-nums text-krusim-emerald-light mt-0.5 truncate">
              {formatMoney(totalRoomMoney)}
            </p>
          </div>
        </div>

        {successMsg && (
          <div
            role="status"
            className="flex items-center gap-2.5 bg-emerald-500/15 border border-emerald-400/35 rounded-2xl px-4 py-3 text-sm text-emerald-200 animate-fade-in"
          >
            <CheckCircle2 className="w-5 h-5 flex-shrink-0 text-emerald-400" />
            <span>{successMsg}</span>
          </div>
        )}

        {errorMsg && (
          <div
            role="alert"
            className="flex items-center gap-2.5 bg-krusim-red/15 border border-krusim-red/35 rounded-2xl px-4 py-3 text-sm text-red-200 animate-fade-in"
          >
            <AlertCircle className="w-5 h-5 flex-shrink-0 text-krusim-red" />
            <span>{errorMsg}</span>
          </div>
        )}

        {ops.length > 0 && (
          <section className="glass-card rounded-2xl p-3 sm:p-4" aria-label="รายการล่าสุด">
            <button
              type="button"
              onClick={() => setOpsOpen((v) => !v)}
              aria-expanded={opsOpen}
              className="w-full min-h-[40px] flex items-center justify-between gap-2 text-sm font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-krusim-amber/50 rounded-xl"
            >
              <span className="flex items-center gap-2">
                <Undo2 className="w-4 h-4 text-krusim-amber" />
                รายการล่าสุด / ย้อนกลับ ({ops.length})
              </span>
              <span className="text-xs text-krusim-muted">{opsOpen ? "ซ่อน" : "แสดง"}</span>
            </button>
            {opsOpen && (
              <ul className="mt-3 space-y-2">
                {ops.map((op) => (
                  <li
                    key={op.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-krusim-dark/60 px-3 py-2.5 text-sm"
                  >
                    <div className="min-w-0">
                      <p className={cn("font-semibold tabular-nums", op.amount > 0 ? "text-emerald-300" : "text-red-300", op.undone && "line-through opacity-60")}>
                        {op.amount > 0 ? "+" : "−"}
                        {formatMoney(Math.abs(op.amount))} • ม.{op.room} • {op.nos.length} คน
                      </p>
                      <p className="text-xs text-krusim-muted truncate">
                        {new Date(op.ts).toLocaleString("th-TH", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "short" })}
                        {op.note ? ` • ${op.note}` : ""}
                      </p>
                    </div>
                    {op.undone ? (
                      <span className="text-xs text-krusim-muted">ย้อนกลับแล้ว</span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleUndo(op)}
                        disabled={undoingId !== null}
                        className="min-h-[40px] px-3 rounded-xl border border-krusim-border text-xs font-medium hover:border-krusim-amber/50 hover:text-krusim-amber disabled:opacity-50 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-krusim-amber/50"
                      >
                        {undoingId === op.id ? "กำลังย้อนกลับ..." : "ย้อนกลับ"}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {/* Responsive 2-column Workspace on Laptop/PC */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* Money Action Card */}
          <div className="xl:col-span-5 xl:sticky xl:top-20 glass-card rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <h2 className="font-semibold text-base flex items-center gap-2">
                <Coins className="w-5 h-5 text-krusim-amber" />
                <span>จัดการเงิน ({selectedNos.length} คน)</span>
              </h2>
              <div className="flex rounded-xl overflow-hidden border border-krusim-border">
                <button
                  type="button"
                  onClick={() => setIsDeduct(false)}
                  className={cn(
                    "min-h-[38px] px-3.5 py-1.5 text-xs font-semibold flex items-center gap-1 transition-colors cursor-pointer",
                    !isDeduct
                      ? "bg-krusim-emerald text-white"
                      : "bg-krusim-dark text-krusim-muted hover:text-white"
                  )}
                >
                  <Plus className="w-3.5 h-3.5" />
                  เพิ่มเงิน
                </button>
                <button
                  type="button"
                  onClick={() => setIsDeduct(true)}
                  className={cn(
                    "min-h-[38px] px-3.5 py-1.5 text-xs font-semibold flex items-center gap-1 transition-colors cursor-pointer",
                    isDeduct
                      ? "bg-krusim-red text-white"
                      : "bg-krusim-dark text-krusim-muted hover:text-white"
                  )}
                >
                  <Minus className="w-3.5 h-3.5" />
                  หักเงิน
                </button>
              </div>
            </div>

            {selectedNos.length > 0 && (
              <div className="flex items-center justify-between gap-2 bg-krusim-amber/10 border border-krusim-amber/25 rounded-xl px-3.5 py-2 text-xs">
                <span className="text-krusim-amber-light truncate">
                  เลขที่ที่เลือก: {selectedNos.slice().sort((a, b) => a - b).join(", ")}
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedNos([])}
                  className="shrink-0 text-krusim-muted hover:text-white underline cursor-pointer"
                >
                  ล้าง
                </button>
              </div>
            )}

            <div className="grid sm:grid-cols-2 xl:grid-cols-1 gap-3.5">
              <div>
                <label className="block text-xs font-medium text-krusim-gray-light mb-1.5">
                  พิมพ์เลขที่ (คั่นด้วยลูกน้ำ เช่น 1, 5, 18)
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={quickNosInput}
                    onChange={(e) => setQuickNosInput(e.target.value)}
                    placeholder="1, 5, 18"
                    className="flex-1 min-w-0 min-h-[44px] bg-krusim-dark/90 border border-krusim-border rounded-xl px-3.5 py-2 text-sm text-krusim-white placeholder:text-krusim-gray focus:outline-none focus-visible:ring-2 focus-visible:ring-krusim-amber/50 focus:border-krusim-amber transition-all"
                  />
                  <button
                    type="button"
                    onClick={applyQuickNos}
                    className="shrink-0 min-h-[44px] px-4 rounded-xl bg-krusim-card border border-krusim-border text-xs font-semibold text-krusim-amber hover:bg-krusim-dark hover:border-krusim-amber/40 transition-colors cursor-pointer"
                  >
                    เลือก
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-krusim-gray-light mb-1.5">
                  จำนวนเงิน (บาท)
                </label>
                <input
                  type="number"
                  inputMode="numeric"
                  value={amountInput}
                  onChange={(e) => setAmountInput(e.target.value)}
                  placeholder="กรอกจำนวนเงิน"
                  className="w-full min-h-[44px] bg-krusim-dark/90 border border-krusim-border rounded-xl px-3.5 py-2 text-base font-bold tabular-nums text-krusim-white placeholder:text-krusim-gray placeholder:font-normal focus:outline-none focus-visible:ring-2 focus-visible:ring-krusim-amber/50 focus:border-krusim-amber transition-all"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {QUICK_AMOUNTS.map((amt) => (
                <button
                  key={amt}
                  type="button"
                  onClick={() => setAmountInput(String(amt))}
                  className="min-h-[36px] px-3 py-1.5 rounded-xl bg-krusim-dark/90 border border-krusim-border text-xs font-medium tabular-nums text-krusim-gray-light hover:text-krusim-amber hover:border-krusim-amber/45 transition-colors cursor-pointer"
                >
                  {formatMoney(amt)}
                </button>
              ))}
            </div>

            <div className="space-y-3">
              <input
                type="text"
                value={noteInput}
                onChange={(e) => setNoteInput(e.target.value)}
                placeholder="หมายเหตุ (ไม่บังคับ) เช่น ตอบคำถามถูก, ส่งงานครบ"
                className="w-full min-h-[44px] bg-krusim-dark/90 border border-krusim-border rounded-xl px-3.5 py-2.5 text-sm text-krusim-white placeholder:text-krusim-gray focus:outline-none focus-visible:ring-2 focus-visible:ring-krusim-amber/50 focus:border-krusim-amber transition-all"
              />
              <button
                type="button"
                onClick={handleUpdateMoney}
                disabled={submitting || selectedNos.length === 0}
                className={cn(
                  "w-full min-h-[48px] px-6 py-3 rounded-xl font-semibold text-sm text-white flex items-center justify-center gap-2 transition-all disabled:opacity-50 cursor-pointer",
                  isDeduct
                    ? "bg-krusim-red hover:brightness-110"
                    : "bg-gradient-to-r from-krusim-emerald to-krusim-emerald-dark shadow-glow-pink hover:brightness-110"
                )}
              >
                {submitting ? (
                  <span className="flex items-center gap-2">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    {updateProgress && updateProgress.total > 1 && (
                      <span>
                        กำลังอัปเดต {updateProgress.done}/{updateProgress.total} คน...
                      </span>
                    )}
                  </span>
                ) : (
                  <>
                    {isDeduct ? <Minus className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
                    <span>
                      ยืนยัน{isDeduct ? "หักเงิน" : "เพิ่มเงิน"} ({selectedNos.length} คน)
                    </span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Students List / Table Card */}
          <div className="xl:col-span-7 glass-card rounded-2xl p-4 sm:p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <h2 className="font-semibold text-base flex items-center gap-2">
                <Users className="w-5 h-5 text-krusim-emerald-light" />
                <span>
                  รายชื่อนักเรียนห้อง ม.{selectedRoom} ({filteredStudents.length} คน)
                </span>
              </h2>
              <div className="relative sm:w-64">
                <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-krusim-muted" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="ค้นหาชื่อหรือเลขที่"
                  className="w-full min-h-[42px] bg-krusim-dark/90 border border-krusim-border rounded-xl pl-10 pr-4 py-2 text-sm text-krusim-white placeholder:text-krusim-gray focus:outline-none focus-visible:ring-2 focus-visible:ring-krusim-amber/50 focus:border-krusim-amber transition-all"
                />
              </div>
            </div>

            {loadingStudents ? (
              <ListSkeleton rows={6} />
            ) : (
              <>
                {/* Mobile Card List (< sm) */}
                <div className="sm:hidden space-y-2">
                  <div className="flex items-center justify-between px-1 pb-1 text-xs text-krusim-muted">
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={
                          filteredStudents.length > 0 &&
                          filteredStudents.every((s) => selectedNos.includes(s.no))
                        }
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedNos(filteredStudents.map((s) => s.no));
                          } else {
                            setSelectedNos([]);
                          }
                        }}
                        className="w-4 h-4 rounded border-krusim-border accent-krusim-amber"
                      />
                      <span>เลือกทั้งหมด</span>
                    </label>
                    <span>แตะเพื่อเลือกนักเรียน</span>
                  </div>

                  {filteredStudents.map((st) => {
                    const checked = selectedNos.includes(st.no);
                    return (
                      <div
                        key={st.no}
                        onClick={() => toggleStudent(st.no)}
                        className={cn(
                          "rounded-xl p-3.5 border flex items-center justify-between gap-3 cursor-pointer transition-colors",
                          checked
                            ? "bg-krusim-amber/15 border-krusim-amber/40"
                            : "bg-krusim-dark/80 border-krusim-border/50"
                        )}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleStudent(st.no)}
                            onClick={(e) => e.stopPropagation()}
                            className="w-4 h-4 rounded border-krusim-border accent-krusim-amber shrink-0"
                          />
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-krusim-white truncate">
                              <span className="font-mono text-xs text-krusim-muted mr-1.5">
                                #{st.no}
                              </span>
                              {st.name}
                            </p>
                            <p className="text-xs text-krusim-muted mt-0.5 tabular-nums">
                              คะแนนรวม{" "}
                              {st.scores?.total100 !== undefined && st.scores?.total100 !== ""
                                ? st.scores.total100
                                : "-"}{" "}
                              • แลก {st.redeemedPoints ?? 0}
                            </p>
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <p className="text-sm font-bold tabular-nums text-krusim-emerald-light">
                            {formatMoney(st.money)}
                          </p>
                          <p className="text-[10px] text-krusim-muted">บาท</p>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Tablet / Laptop / PC Table (>= sm) */}
                <div className="hidden sm:block overflow-x-auto max-h-[620px] overflow-y-auto rounded-xl border border-krusim-border/45">
                  <table className="w-full text-sm">
                    <thead className="sticky top-0 z-10 bg-krusim-dark/95 backdrop-blur">
                      <tr className="border-b border-krusim-border">
                        <th className="text-left py-3 px-3 text-krusim-muted font-medium text-xs w-10">
                          <input
                            type="checkbox"
                            aria-label="เลือกนักเรียนทั้งหมด"
                            checked={
                              filteredStudents.length > 0 &&
                              filteredStudents.every((s) => selectedNos.includes(s.no))
                            }
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedNos(filteredStudents.map((s) => s.no));
                              } else {
                                setSelectedNos([]);
                              }
                            }}
                            className="w-4 h-4 rounded border-krusim-border accent-krusim-amber cursor-pointer"
                          />
                        </th>
                        <th className="text-left py-3 px-2 text-krusim-muted font-medium text-xs">
                          เลขที่
                        </th>
                        <th className="text-left py-3 px-2 text-krusim-muted font-medium text-xs">
                          ชื่อ-สกุล
                        </th>
                        <th className="text-right py-3 px-3 text-krusim-muted font-medium text-xs">
                          ยอดเงิน
                        </th>
                        <th className="text-right py-3 px-3 text-krusim-muted font-medium text-xs">
                          คะแนนรวม
                        </th>
                        <th className="text-right py-3 px-3 text-krusim-muted font-medium text-xs">
                          คะแนนแลก
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredStudents.map((st) => {
                        const checked = selectedNos.includes(st.no);
                        return (
                          <tr
                            key={st.no}
                            onClick={() => toggleStudent(st.no)}
                            className={cn(
                              "border-b border-krusim-border/35 cursor-pointer transition-colors",
                              checked
                                ? "bg-krusim-amber/15"
                                : "hover:bg-krusim-dark/60"
                            )}
                          >
                            <td
                              className="py-3 px-3"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleStudent(st.no)}
                                aria-label={`เลือกเลขที่ ${st.no}`}
                                className="w-4 h-4 rounded border-krusim-border accent-krusim-amber cursor-pointer"
                              />
                            </td>
                            <td className="py-3 px-2 font-mono text-xs text-krusim-muted tabular-nums">
                              {st.no}
                            </td>
                            <td className="py-3 px-2 font-medium text-krusim-white">
                              {st.name}
                            </td>
                            <td className="py-3 px-3 text-right font-semibold tabular-nums text-krusim-emerald-light">
                              {formatMoney(st.money)}
                            </td>
                            <td className="py-3 px-3 text-right tabular-nums text-krusim-gray-light">
                              {st.scores?.total100 !== undefined && st.scores?.total100 !== ""
                                ? st.scores.total100
                                : "-"}
                            </td>
                            <td className="py-3 px-3 text-right font-semibold tabular-nums text-krusim-amber">
                              {st.redeemedPoints ?? 0}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
