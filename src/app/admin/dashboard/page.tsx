"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Ticket,
  LogOut,
  Search,
  Plus,
  Minus,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Users,
  Coins,
  RefreshCw,
} from "lucide-react";
import { api } from "@/lib/api";
import { QUICK_AMOUNTS } from "@/lib/constants";
import { cn, formatMoney } from "@/lib/utils";
import type { Student } from "@/lib/types";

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
  const [successMsg, setSuccessMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  useEffect(() => {
    if (sessionStorage.getItem("krusim_admin") !== "true") {
      window.location.href = "/admin";
      return;
    }

    api
      .getRooms()
      .then((list) => {
        setRooms(list);
        if (list.length > 0) setSelectedRoom(list[0]);
      })
      .catch((err) => {
        setErrorMsg(err instanceof Error ? err.message : "โหลดห้องเรียนไม่สำเร็จ");
      })
      .finally(() => setLoading(false));
  }, []);

  const loadStudents = useCallback(async (room: string) => {
    if (!room) return;
    setLoadingStudents(true);
    setErrorMsg("");
    try {
      const list = await api.getStudents(room);
      setStudents(list);
      setSelectedNos([]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "โหลดรายชื่อนักเรียนไม่สำเร็จ");
    } finally {
      setLoadingStudents(false);
    }
  }, []);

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
    try {
      const signedAmount = isDeduct ? -amount : amount;
      const res = await api.adminUpdateMoney(
        selectedRoom,
        selectedNos,
        signedAmount,
        noteInput.trim() || undefined
      );
      if (res.success) {
        setSuccessMsg(
          `${isDeduct ? "หักเงิน" : "เพิ่มเงิน"} ${formatMoney(amount)} บาท ให้ ${
            res.updated
          } คน สำเร็จ!`
        );
        setAmountInput("");
        setNoteInput("");
        setSelectedNos([]);
        setQuickNosInput("");
        await loadStudents(selectedRoom);
        setTimeout(() => setSuccessMsg(""), 4000);
      } else {
        setErrorMsg("อัปเดตยอดเงินไม่สำเร็จ");
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "เกิดข้อผิดพลาด");
    } finally {
      setSubmitting(false);
    }
  }

  const filteredStudents = students.filter((s) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.trim().toLowerCase();
    return s.name.toLowerCase().includes(q) || String(s.no).includes(q);
  });

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-krusim-black">
        <Loader2 className="w-8 h-8 animate-spin text-krusim-amber" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-krusim-black pb-12">
      <header className="border-b border-krusim-border bg-krusim-black/80 backdrop-blur-lg sticky top-0 z-30">
        <div className="container-admin flex items-center justify-between py-3">
          <div className="flex items-center gap-3">
            <h1 className="text-lg font-bold gradient-text-amber">KruSim Studio</h1>
          </div>
          <div className="flex items-center gap-2">
            <a
              href="/admin/lotto"
              className="flex items-center gap-1.5 text-xs text-krusim-amber hover:text-krusim-amber-light transition-colors px-3 py-1.5 rounded-lg bg-krusim-amber/10 border border-krusim-amber/20"
            >
              <Ticket className="w-3.5 h-3.5" />
              <span>ออกรางวัลสลาก</span>
            </a>
            <button
              onClick={() => {
                sessionStorage.removeItem("krusim_admin");
                window.location.href = "/admin";
              }}
              className="flex items-center gap-1.5 text-xs text-krusim-muted hover:text-krusim-red transition-colors px-3 py-1.5 rounded-lg hover:bg-krusim-card"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>ออก</span>
            </button>
          </div>
        </div>
      </header>

      <main className="container-admin py-6 space-y-6">
        {/* Room selector */}
        <div className="flex flex-wrap items-center gap-2">
          {rooms.map((room) => (
            <button
              key={room}
              onClick={() => setSelectedRoom(room)}
              className={cn(
                "px-4 py-2 rounded-xl text-sm font-medium transition-all border",
                selectedRoom === room
                  ? "bg-krusim-amber text-white border-krusim-amber"
                  : "bg-krusim-card text-krusim-muted border-krusim-border hover:border-krusim-amber/40"
              )}
            >
              ม.{room}
            </button>
          ))}
          <button
            onClick={() => loadStudents(selectedRoom)}
            disabled={loadingStudents}
            className="ml-auto p-2 rounded-xl bg-krusim-card border border-krusim-border text-krusim-muted hover:text-krusim-white"
            title="รีเฟรชข้อมูล"
          >
            <RefreshCw className={cn("w-4 h-4", loadingStudents && "animate-spin")} />
          </button>
        </div>

        {successMsg && (
          <div className="flex items-center gap-2 bg-krusim-emerald/10 border border-krusim-emerald/30 rounded-xl px-4 py-3 text-sm text-krusim-emerald-light">
            <CheckCircle2 className="w-5 h-5 flex-shrink-0" />
            <span>{successMsg}</span>
          </div>
        )}

        {errorMsg && (
          <div className="flex items-center gap-2 bg-krusim-red/10 border border-krusim-red/25 rounded-xl px-4 py-3 text-sm text-krusim-red">
            <AlertCircle className="w-5 h-5 flex-shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Money Action Card */}
        <div className="glass-card rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold flex items-center gap-2">
              <Coins className="w-5 h-5 text-krusim-amber" />
              จัดการเงินนักเรียน ({selectedNos.length} คนที่เลือก)
            </h2>
            <div className="flex rounded-xl overflow-hidden border border-krusim-border">
              <button
                onClick={() => setIsDeduct(false)}
                className={cn(
                  "px-3 py-1.5 text-xs font-medium flex items-center gap-1 transition-colors",
                  !isDeduct
                    ? "bg-krusim-emerald text-white"
                    : "bg-krusim-dark text-krusim-muted"
                )}
              >
                <Plus className="w-3.5 h-3.5" />
                เพิ่มเงิน
              </button>
              <button
                onClick={() => setIsDeduct(true)}
                className={cn(
                  "px-3 py-1.5 text-xs font-medium flex items-center gap-1 transition-colors",
                  isDeduct
                    ? "bg-krusim-red text-white"
                    : "bg-krusim-dark text-krusim-muted"
                )}
              >
                <Minus className="w-3.5 h-3.5" />
                หักเงิน
              </button>
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-krusim-muted mb-1.5">
                พิมพ์เลขที่ (คั่นด้วยลูกน้ำ เช่น 1, 5, 18)
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={quickNosInput}
                  onChange={(e) => setQuickNosInput(e.target.value)}
                  placeholder="1, 5, 18"
                  className="flex-1 bg-krusim-dark border border-krusim-border rounded-xl px-3 py-2 text-sm focus:outline-none focus:border-krusim-amber/50"
                />
                <button
                  onClick={applyQuickNos}
                  className="px-3 py-2 rounded-xl bg-krusim-card border border-krusim-border text-xs text-krusim-amber hover:bg-krusim-dark"
                >
                  เลือก
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs text-krusim-muted mb-1.5">
                จำนวนเงิน (บาท)
              </label>
              <input
                type="number"
                inputMode="numeric"
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                placeholder="กรอกจำนวนเงิน"
                className="w-full bg-krusim-dark border border-krusim-border rounded-xl px-3 py-2 text-sm focus:outline-none focus:border-krusim-amber/50"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {QUICK_AMOUNTS.map((amt) => (
              <button
                key={amt}
                onClick={() => setAmountInput(String(amt))}
                className="px-3 py-1 rounded-lg bg-krusim-dark border border-krusim-border text-xs text-krusim-muted hover:text-krusim-amber hover:border-krusim-amber/40 transition-colors"
              >
                {formatMoney(amt)}
              </button>
            ))}
          </div>

          <div className="flex flex-col sm:flex-row gap-3">
            <input
              type="text"
              value={noteInput}
              onChange={(e) => setNoteInput(e.target.value)}
              placeholder="หมายเหตุ (ไม่บังคับ) เช่น ตอบคำถามถูก, ส่งงานครบ"
              className="flex-1 bg-krusim-dark border border-krusim-border rounded-xl px-3.5 py-2.5 text-sm focus:outline-none focus:border-krusim-amber/50"
            />
            <button
              onClick={handleUpdateMoney}
              disabled={submitting || selectedNos.length === 0}
              className={cn(
                "px-6 py-2.5 rounded-xl font-semibold text-sm text-white flex items-center justify-center gap-2 transition-all disabled:opacity-50",
                isDeduct
                  ? "bg-krusim-red hover:opacity-90"
                  : "bg-gradient-to-r from-krusim-emerald to-krusim-emerald-dark hover:opacity-90"
              )}
            >
              {submitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <>
                  {isDeduct ? <Minus className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
                  <span>ยืนยัน{isDeduct ? "หักเงิน" : "เพิ่มเงิน"}</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Students Table */}
        <div className="glass-card rounded-2xl p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <h2 className="font-semibold flex items-center gap-2">
              <Users className="w-5 h-5 text-krusim-emerald" />
              รายชื่อนักเรียนห้อง {selectedRoom} ({students.length} คน)
            </h2>
            <div className="relative sm:w-64">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-krusim-muted" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ค้นหาชื่อหรือเลขที่"
                className="w-full bg-krusim-dark border border-krusim-border rounded-xl pl-10 pr-4 py-2 text-sm focus:outline-none focus:border-krusim-amber/50 transition-all"
              />
            </div>
          </div>

          {loadingStudents ? (
            <div className="py-12 flex justify-center">
              <Loader2 className="w-7 h-7 animate-spin text-krusim-amber" />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-krusim-border">
                    <th className="text-left py-3 px-2 text-krusim-muted font-medium text-xs w-10">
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
                        className="rounded border-krusim-border"
                      />
                    </th>
                    <th className="text-left py-3 px-2 text-krusim-muted font-medium text-xs">
                      เลขที่
                    </th>
                    <th className="text-left py-3 px-2 text-krusim-muted font-medium text-xs">
                      ชื่อ-สกุล
                    </th>
                    <th className="text-right py-3 px-2 text-krusim-muted font-medium text-xs">
                      ยอดเงิน
                    </th>
                    <th className="text-right py-3 px-2 text-krusim-muted font-medium text-xs hidden sm:table-cell">
                      คะแนนรวม
                    </th>
                    <th className="text-right py-3 px-2 text-krusim-muted font-medium text-xs">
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
                          "border-b border-krusim-border/40 cursor-pointer transition-colors",
                          checked ? "bg-krusim-amber/10" : "hover:bg-krusim-dark/50"
                        )}
                      >
                        <td className="py-2.5 px-2" onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleStudent(st.no)}
                            className="rounded border-krusim-border"
                          />
                        </td>
                        <td className="py-2.5 px-2 font-mono text-xs text-krusim-muted">
                          {st.no}
                        </td>
                        <td className="py-2.5 px-2 font-medium">{st.name}</td>
                        <td className="py-2.5 px-2 text-right font-semibold text-krusim-emerald-light">
                          {formatMoney(st.money)}
                        </td>
                        <td className="py-2.5 px-2 text-right text-krusim-muted hidden sm:table-cell">
                          {st.scores?.total100 ?? "-"}
                        </td>
                        <td className="py-2.5 px-2 text-right text-krusim-amber">
                          {st.redeemedPoints ?? 0}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
