"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  LogOut,
  Wallet,
  Award,
  Send,
  Star,
  Ticket,
  History,
  Home,
  ChevronDown,
  Hash,
  Dice5,
  Loader2,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  ArrowUpRight,
  ArrowDownLeft,
  ClipboardList,
  Search,
} from "lucide-react";
import { api } from "@/lib/api";
import { LOTTO_PRICE, POINTS_RATE, QUICK_AMOUNTS, TAX_RATE } from "@/lib/constants";
import {
  cn,
  formatDateTime,
  formatMoney,
  generateRandomLotto,
  getTransactionLabel,
} from "@/lib/utils";
import { Modal } from "@/components/Modal";
import { FloatingIcons } from "@/components/FloatingIcons";
import type { LotteryTicket, Student, Transaction } from "@/lib/types";

type TabType = "home" | "transfer" | "points" | "lotto" | "history";

interface SessionData {
  room: string;
  no: number;
  name: string;
}

export default function DashboardPage() {
  const [session, setSession] = useState<SessionData | null>(null);
  const [student, setStudent] = useState<Student | null>(null);
  const [lotteries, setLotteries] = useState<LotteryTicket[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [rooms, setRooms] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [activeTab, setActiveTab] = useState<TabType>("home");

  // Assignment score filter
  const [scoreFilter, setScoreFilter] = useState<"all" | "assignments" | "summary">("all");
  const [scoreSearch, setScoreSearch] = useState("");

  // Feedback
  const [errorMsg, setErrorMsg] = useState("");
  const [successMsg, setSuccessMsg] = useState("");

  // Transfer state
  const [toRoom, setToRoom] = useState("");
  const [toNo, setToNo] = useState("");
  const [recipient, setRecipient] = useState<Student | null>(null);
  const [transferAmount, setTransferAmount] = useState("");
  const [confirmTransferOpen, setConfirmTransferOpen] = useState(false);
  const [submittingTransfer, setSubmittingTransfer] = useState(false);

  // Redeem points state
  const [pointsInput, setPointsInput] = useState("1");
  const [confirmPointsOpen, setConfirmPointsOpen] = useState(false);
  const [submittingPoints, setSubmittingPoints] = useState(false);

  // Lotto state
  const [ticketInput, setTicketInput] = useState("");
  const [submittingLotto, setSubmittingLotto] = useState(false);

  useEffect(() => {
    const raw = sessionStorage.getItem("krusim_session");
    if (!raw) {
      window.location.href = "/";
      return;
    }
    try {
      setSession(JSON.parse(raw));
    } catch {
      window.location.href = "/";
    }
  }, []);

  const fetchAllData = useCallback(
    async (silent = false) => {
      if (!session) return;
      if (!silent) setRefreshing(true);
      try {
        const [st, myLottos, myTxs] = await Promise.all([
          api.getStudent(session.room, session.no),
          api.getMyLotteries(session.room, session.no),
          api.getMyTransactions(session.room, session.no),
        ]);
        if (st) setStudent(st);
        setLotteries(myLottos);
        setTransactions(myTxs);
      } catch (err) {
        console.error(err);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [session]
  );

  // Fetch rooms once
  useEffect(() => {
    if (!session) return;
    api
      .getRooms()
      .then((roomList) => {
        setRooms(roomList);
        if (roomList.length > 0) {
          setToRoom((prev) => prev || roomList[0]);
        }
      })
      .catch(console.error);
  }, [session]);

  // Initial load + lightweight real-time score polling every 20s when on home tab
  useEffect(() => {
    if (!session) return;
    fetchAllData(true);

    const interval = setInterval(async () => {
      if (document.visibilityState === "visible" && activeTab === "home") {
        try {
          const st = await api.getStudent(session.room, session.no);
          if (st) setStudent(st);
        } catch {
          // ignore background poll error
        }
      }
    }, 20000);

    return () => clearInterval(interval);
  }, [session, activeTab, fetchAllData]);

  async function lookupRecipient() {
    const no = parseInt(toNo, 10);
    if (!toRoom || Number.isNaN(no) || no <= 0) {
      setRecipient(null);
      return;
    }
    try {
      const found = await api.getStudent(toRoom, no);
      setRecipient(found);
    } catch {
      setRecipient(null);
    }
  }

  async function handleTransfer() {
    if (!session || !recipient) return;
    const amount = parseInt(transferAmount, 10);
    if (Number.isNaN(amount) || amount <= 0) return;

    setSubmittingTransfer(true);
    setErrorMsg("");
    try {
      const res = await api.transfer(
        session.room,
        session.no,
        toRoom,
        recipient.no,
        amount
      );
      if (res.success) {
        setSuccessMsg(`โอนเงิน ${formatMoney(amount)} บาท ให้ ${recipient.name} สำเร็จ!`);
        setConfirmTransferOpen(false);
        setTransferAmount("");
        setToNo("");
        setRecipient(null);
        await fetchAllData(true);
        setTimeout(() => setSuccessMsg(""), 3000);
      } else {
        setErrorMsg(res.error || "การโอนเงินล้มเหลว");
        setConfirmTransferOpen(false);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "การโอนเงินล้มเหลว");
      setConfirmTransferOpen(false);
    } finally {
      setSubmittingTransfer(false);
    }
  }

  async function handleRedeemPoints() {
    if (!session) return;
    const pts = parseInt(pointsInput, 10);
    if (Number.isNaN(pts) || pts <= 0) return;

    setSubmittingPoints(true);
    setErrorMsg("");
    try {
      const res = await api.redeemPoints(session.room, session.no, pts);
      if (res.success) {
        setSuccessMsg(`แลก ${pts} คะแนน สำเร็จ!`);
        setConfirmPointsOpen(false);
        await fetchAllData(true);
        setTimeout(() => setSuccessMsg(""), 3000);
      } else {
        setErrorMsg(res.error || "การแลกคะแนนล้มเหลว");
        setConfirmPointsOpen(false);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "การแลกคะแนนล้มเหลว");
      setConfirmPointsOpen(false);
    } finally {
      setSubmittingPoints(false);
    }
  }

  async function handleBuyLotto() {
    if (!session) return;
    const clean = ticketInput.replace(/\D/g, "");
    if (clean.length !== 6) {
      setErrorMsg("กรุณากรอกเลขสลาก 6 หลัก");
      return;
    }

    setSubmittingLotto(true);
    setErrorMsg("");
    try {
      const res = await api.buyLotto(session.room, session.no, clean);
      if (res.success) {
        setSuccessMsg(`ซื้อสลากเลข ${clean} สำเร็จ!`);
        setTicketInput("");
        await fetchAllData(true);
        setTimeout(() => setSuccessMsg(""), 3000);
      } else {
        setErrorMsg(res.error || "การซื้อสลากล้มเหลว");
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "การซื้อสลากล้มเหลว");
    } finally {
      setSubmittingLotto(false);
    }
  }

  const filteredAssignments = useMemo(() => {
    const list = student?.assignments || [];
    return list.filter((item) => {
      if (scoreFilter === "assignments" && item.isSummary) return false;
      if (scoreFilter === "summary" && !item.isSummary) return false;
      if (scoreSearch.trim()) {
        return item.name.toLowerCase().includes(scoreSearch.trim().toLowerCase());
      }
      return true;
    });
  }, [student?.assignments, scoreFilter, scoreSearch]);

  if (loading || !student || !session) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-krusim-black">
        <Loader2 className="w-8 h-8 animate-spin text-krusim-emerald" />
      </div>
    );
  }

  const parsedTransfer = parseInt(transferAmount, 10) || 0;
  const transferTax = Math.ceil(parsedTransfer * TAX_RATE);
  const transferNet = parsedTransfer - transferTax;
  const parsedPoints = parseInt(pointsInput, 10) || 0;
  const pointsCost = parsedPoints * POINTS_RATE;

  const pendingLotteries = lotteries.filter((l) => l.status === "pending");
  const checkedLotteries = lotteries.filter((l) => l.status !== "pending");

  const assignments = student.assignments || [];

  const lastUpdatedLabel = student.lastUpdated
    ? new Date(student.lastUpdated).toLocaleTimeString("th-TH", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      })
    : "";

  return (
    <div className="min-h-screen relative overflow-x-hidden pb-24">
      <FloatingIcons variant="dashboard" />
      {/* Header */}
      <header className="border-b border-krusim-border bg-krusim-black/95 sticky top-0 z-30">
        <div className="container-app flex items-center justify-between gap-2 py-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="text-2xl mascot-wave inline-block select-none shrink-0">🐰</span>
            <div className="min-w-0">
              <p className="text-sm font-bold text-krusim-white truncate">
                {student.name}
              </p>
              <p className="text-[11px] text-krusim-muted truncate">
                ห้อง {session.room} เลขที่ {student.no} 🌸
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => fetchAllData(false)}
              disabled={refreshing}
              className="p-2 rounded-lg text-krusim-muted hover:text-krusim-emerald hover:bg-krusim-card transition-colors"
              title="รีเฟรชข้อมูลล่าสุด"
            >
              <RefreshCw className={cn("w-4 h-4", refreshing && "animate-spin")} />
            </button>
            <button
              onClick={() => {
                sessionStorage.removeItem("krusim_session");
                window.location.href = "/";
              }}
              className="flex items-center gap-1 text-xs text-krusim-muted hover:text-krusim-red px-2.5 py-1.5 rounded-lg hover:bg-krusim-card transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>ออก</span>
            </button>
          </div>
        </div>
      </header>

      <main className="container-app py-5 space-y-4">
        {successMsg && (
          <div className="flex items-center gap-2 bg-krusim-emerald/10 border border-krusim-emerald/30 rounded-xl px-4 py-3 text-xs text-krusim-emerald-light animate-fade-in">
            <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
            <span>{successMsg}</span>
          </div>
        )}

        {errorMsg && (
          <div className="flex items-center gap-2 bg-krusim-red/10 border border-krusim-red/25 rounded-xl px-4 py-3 text-xs text-krusim-red animate-fade-in">
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {activeTab === "home" && (
          <div className="space-y-4 animate-fade-in">
            {/* Balance Card */}
            <div className="glass-card rounded-2xl p-5 relative overflow-hidden">
              <p className="text-xs text-krusim-muted mb-1">ยอดเงินคงเหลือ</p>
              <div className="flex items-baseline gap-2">
                <span className="text-3xl font-bold gradient-text-emerald">
                  {formatMoney(student.money)}
                </span>
                <span className="text-sm text-krusim-muted">บาท</span>
              </div>
              <div className="mt-3 flex items-center gap-2 text-[11px] text-krusim-gray-light">
                <span className="inline-block w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                <span>อัปเดตคะแนนเรียลไทม์อัตโนมัติ</span>
                {lastUpdatedLabel && (
                  <span className="text-krusim-gray">({lastUpdatedLabel})</span>
                )}
              </div>
              <div className="absolute bottom-3 right-5">
                <Wallet className="w-8 h-8 text-krusim-emerald/10" />
              </div>
            </div>

            {/* Summary Score Card */}
            <div className="glass-card rounded-2xl p-4">
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                  <Award className="w-5 h-5 text-krusim-amber" />
                  <h3 className="font-semibold text-sm">สรุปผลการเรียนวิชาครูซิ้ม</h3>
                </div>
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/25">
                  LIVE
                </span>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div className="bg-krusim-dark rounded-xl p-3 text-center">
                  <p className="text-xs text-krusim-muted mb-1">คะแนนรวม</p>
                  <p className="text-2xl font-bold text-krusim-white">
                    {student.scores?.total100 ?? "-"}
                  </p>
                  <p className="text-[10px] text-krusim-muted">จาก 100</p>
                </div>
                <div className="bg-krusim-dark rounded-xl p-3 text-center">
                  <p className="text-xs text-krusim-muted mb-1">เกรด</p>
                  <p className="text-2xl font-bold text-krusim-amber">
                    {student.scores?.grade ?? "-"}
                  </p>
                </div>
                <div className="bg-krusim-dark rounded-xl p-3 text-center">
                  <p className="text-xs text-krusim-muted mb-1">คะแนนแลกเพิ่ม</p>
                  <p className="text-2xl font-bold text-krusim-emerald-light">
                    {student.redeemedPoints ?? 0}
                  </p>
                  <p className="text-[10px] text-krusim-muted">คะแนน</p>
                </div>
              </div>
            </div>

            {/* Real-Time All Assignments & Score Columns */}
            <div className="glass-card rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <ClipboardList className="w-5 h-5 text-krusim-emerald" />
                  <h3 className="font-semibold text-sm">คะแนนงานแต่ละงานทั้งหมด</h3>
                </div>
                <button
                  onClick={() => fetchAllData(false)}
                  disabled={refreshing}
                  className="text-[11px] text-krusim-amber hover:text-krusim-amber-light flex items-center gap-1"
                >
                  <RefreshCw className={cn("w-3 h-3", refreshing && "animate-spin")} />
                  รีเฟรช
                </button>
              </div>

              {assignments.length > 0 ? (
                <>
                  <div className="flex flex-col gap-2">
                    <div className="relative">
                      <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-krusim-muted" />
                      <input
                        type="text"
                        value={scoreSearch}
                        onChange={(e) => setScoreSearch(e.target.value)}
                        placeholder="ค้นหาชื่องาน เช่น Vlog, Sheet, Mid..."
                        className="w-full bg-krusim-dark border border-krusim-border rounded-xl pl-8 pr-3 py-2 text-xs focus:outline-none focus:border-krusim-emerald/50"
                      />
                    </div>
                    <div className="flex gap-1.5">
                      {[
                        { key: "all", label: `ทั้งหมด (${assignments.length})` },
                        { key: "assignments", label: "งาน/สอบย่อย" },
                        { key: "summary", label: "ช่องสรุปคะแนน" },
                      ].map((f) => (
                        <button
                          key={f.key}
                          onClick={() =>
                            setScoreFilter(f.key as "all" | "assignments" | "summary")
                          }
                          className={cn(
                            "px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors",
                            scoreFilter === f.key
                              ? "bg-krusim-emerald/20 text-krusim-emerald-light border-krusim-emerald/40"
                              : "bg-krusim-dark text-krusim-muted border-krusim-border"
                          )}
                        >
                          {f.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-80 overflow-y-auto pr-1">
                    {filteredAssignments.map((item) => (
                      <div
                        key={`${item.index}-${item.name}`}
                        className={cn(
                          "rounded-xl p-2.5 border transition-colors",
                          item.isSummary
                            ? "bg-krusim-amber/10 border-krusim-amber/25"
                            : "bg-krusim-dark border-krusim-border/60"
                        )}
                      >
                        <p className="text-[11px] text-krusim-muted truncate" title={item.name}>
                          {item.name}
                        </p>
                        <p
                          className={cn(
                            "text-base font-bold mt-0.5",
                            item.isSummary ? "text-krusim-amber" : "text-krusim-white"
                          )}
                        >
                          {item.value}
                        </p>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <p className="text-xs text-krusim-muted text-center py-3">
                  ยังไม่มีข้อมูลช่องคะแนนย่อยในห้องนี้
                </p>
              )}
            </div>

            {/* Quick Actions */}
            <div className="grid grid-cols-2 gap-3">
              <button
                onClick={() => {
                  setActiveTab("transfer");
                  setErrorMsg("");
                }}
                className="glass-card rounded-xl p-4 text-left card-hover"
              >
                <div className="p-2 bg-krusim-emerald/10 rounded-lg w-fit mb-2">
                  <Send className="w-5 h-5 text-krusim-emerald" />
                </div>
                <p className="text-sm font-medium">KruSim Pay</p>
                <p className="text-[11px] text-krusim-muted">โอนเงินให้เพื่อน</p>
              </button>

              <button
                onClick={() => {
                  setActiveTab("points");
                  setErrorMsg("");
                }}
                className="glass-card rounded-xl p-4 text-left card-hover"
              >
                <div className="p-2 bg-krusim-amber/10 rounded-lg w-fit mb-2">
                  <Star className="w-5 h-5 text-krusim-amber" />
                </div>
                <p className="text-sm font-medium">แลกคะแนน</p>
                <p className="text-[11px] text-krusim-muted">10,000 บาท = 1 คะแนน</p>
              </button>

              <button
                onClick={() => {
                  setActiveTab("lotto");
                  setErrorMsg("");
                }}
                className="glass-card rounded-xl p-4 text-left card-hover"
              >
                <div className="p-2 bg-krusim-amber/10 rounded-lg w-fit mb-2">
                  <Ticket className="w-5 h-5 text-krusim-amber" />
                </div>
                <p className="text-sm font-medium">KruSim Lotto</p>
                <p className="text-[11px] text-krusim-muted">สลากกินแบ่ง 6 หลัก</p>
              </button>

              <button
                onClick={() => {
                  setActiveTab("history");
                  setErrorMsg("");
                }}
                className="glass-card rounded-xl p-4 text-left card-hover"
              >
                <div className="p-2 bg-krusim-card rounded-lg w-fit mb-2 border border-krusim-border">
                  <History className="w-5 h-5 text-krusim-muted" />
                </div>
                <p className="text-sm font-medium">ประวัติธุรกรรม</p>
                <p className="text-[11px] text-krusim-muted">รายการเคลื่อนไหว</p>
              </button>
            </div>
          </div>
        )}

        {/* Transfer Tab */}
        {activeTab === "transfer" && (
          <div className="space-y-4 animate-fade-in">
            <div className="flex items-center gap-3 mb-2">
              <button
                onClick={() => setActiveTab("home")}
                className="text-krusim-muted hover:text-white"
              >
                ←
              </button>
              <div>
                <h2 className="text-lg font-bold flex items-center gap-2">
                  <Send className="w-5 h-5 text-krusim-emerald" />
                  KruSim Pay
                </h2>
                <p className="text-xs text-krusim-muted">โอนเงินให้เพื่อน (ภาษีครูซิ้ม 50%)</p>
              </div>
            </div>

            <div className="glass-card rounded-xl p-4 flex items-center justify-between">
              <div>
                <p className="text-xs text-krusim-muted">ยอดเงินของฉัน</p>
                <p className="text-xl font-bold gradient-text-emerald">
                  {formatMoney(student.money)} บาท
                </p>
              </div>
              <Wallet className="w-6 h-6 text-krusim-emerald/30" />
            </div>

            <div className="glass-card rounded-2xl p-4 space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-krusim-muted mb-1.5">
                    ห้องเพื่อน
                  </label>
                  <div className="relative">
                    <select
                      value={toRoom}
                      onChange={(e) => {
                        setToRoom(e.target.value);
                        setRecipient(null);
                      }}
                      className="w-full bg-krusim-dark border border-krusim-border rounded-xl px-3 py-2.5 text-sm appearance-none focus:outline-none focus:border-krusim-emerald/50 transition-all"
                    >
                      {rooms.map((r) => (
                        <option key={r} value={r}>
                          ห้อง {r}
                        </option>
                      ))}
                    </select>
                    <ChevronDown className="absolute right-2 top-1/2 -translate-y-1/2 w-4 h-4 text-krusim-muted pointer-events-none" />
                  </div>
                </div>
                <div>
                  <label className="block text-xs text-krusim-muted mb-1.5">
                    เลขที่เพื่อน
                  </label>
                  <div className="relative">
                    <Hash className="absolute left-3 top-1/2 -translate-y-1/2 w-3 h-3 text-krusim-muted" />
                    <input
                      type="number"
                      inputMode="numeric"
                      value={toNo}
                      onChange={(e) => {
                        setToNo(e.target.value);
                        setRecipient(null);
                      }}
                      onBlur={lookupRecipient}
                      placeholder="เลขที่"
                      className="w-full bg-krusim-dark border border-krusim-border rounded-xl pl-8 pr-3 py-2.5 text-sm focus:outline-none focus:border-krusim-emerald/50 transition-all"
                    />
                  </div>
                </div>
              </div>

              {!recipient && toNo && (
                <button
                  type="button"
                  onClick={lookupRecipient}
                  className="text-xs text-krusim-amber underline"
                >
                  ตรวจสอบชื่อผู้รับ
                </button>
              )}

              {recipient && (
                <div className="bg-krusim-emerald/5 border border-krusim-emerald/20 rounded-xl px-4 py-3 animate-fade-in">
                  <p className="text-sm font-medium text-krusim-emerald-light">
                    {recipient.name}
                  </p>
                  <p className="text-xs text-krusim-muted">
                    ห้อง {toRoom} เลขที่ {recipient.no}
                  </p>
                </div>
              )}

              <div>
                <label className="block text-xs text-krusim-muted mb-1.5">
                  จำนวนเงิน (บาท)
                </label>
                <input
                  type="number"
                  inputMode="numeric"
                  value={transferAmount}
                  onChange={(e) => setTransferAmount(e.target.value)}
                  placeholder="กรอกจำนวนเงิน"
                  className="w-full bg-krusim-dark border border-krusim-border rounded-xl px-4 py-3 text-lg font-semibold focus:outline-none focus:border-krusim-emerald/50 transition-all"
                />
              </div>

              <div className="flex flex-wrap gap-2">
                {QUICK_AMOUNTS.map((amt) => (
                  <button
                    key={amt}
                    type="button"
                    onClick={() => setTransferAmount(String(amt))}
                    className="px-3 py-1 rounded-lg bg-krusim-dark border border-krusim-border text-xs text-krusim-muted hover:text-krusim-emerald-light"
                  >
                    {formatMoney(amt)}
                  </button>
                ))}
              </div>

              {parsedTransfer > 0 && recipient && (
                <div className="bg-krusim-dark rounded-xl p-4 space-y-2 border border-krusim-border animate-fade-in">
                  <div className="flex justify-between text-sm">
                    <span className="text-krusim-muted">ยอดโอน</span>
                    <span className="font-medium text-krusim-red">
                      -{formatMoney(parsedTransfer)} บาท
                    </span>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span className="text-krusim-muted">ภาษีครูซิ้ม (50%)</span>
                    <span className="text-krusim-amber">{formatMoney(transferTax)} บาท</span>
                  </div>
                  <div className="flex justify-between text-sm border-t border-krusim-border pt-2">
                    <span className="text-krusim-muted">เพื่อนได้รับสุทธิ</span>
                    <span className="font-bold text-krusim-emerald-light">
                      +{formatMoney(transferNet)} บาท
                    </span>
                  </div>
                </div>
              )}

              <button
                onClick={() => setConfirmTransferOpen(true)}
                disabled={!recipient || parsedTransfer <= 0 || parsedTransfer > student.money}
                className="w-full bg-gradient-to-r from-krusim-emerald to-krusim-emerald-dark text-white font-semibold py-3 rounded-xl hover:opacity-90 transition-all disabled:opacity-50"
              >
                โอนเงิน
              </button>
            </div>

            <Modal
              isOpen={confirmTransferOpen}
              onClose={() => setConfirmTransferOpen(false)}
              title="ยืนยันการโอนเงิน"
            >
              <div className="space-y-4">
                <div className="bg-krusim-dark rounded-xl p-4 space-y-2 text-sm">
                  <div className="flex justify-between">
                    <span className="text-krusim-muted">ผู้รับ</span>
                    <span className="font-semibold">{recipient?.name}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-krusim-muted">จำนวนเงินที่โอน</span>
                    <span className="text-krusim-red font-bold">
                      {formatMoney(parsedTransfer)} บาท
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-krusim-muted">เพื่อนได้รับสุทธิ</span>
                    <span className="text-krusim-emerald-light font-bold">
                      {formatMoney(transferNet)} บาท
                    </span>
                  </div>
                </div>
                <button
                  onClick={handleTransfer}
                  disabled={submittingTransfer}
                  className="w-full bg-gradient-to-r from-krusim-emerald to-krusim-emerald-dark text-white font-semibold py-3 rounded-xl flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  {submittingTransfer ? (
                    <Loader2 className="w-5 h-5 animate-spin" />
                  ) : (
                    "ยืนยันโอนเงิน"
                  )}
                </button>
              </div>
            </Modal>
          </div>
        )}

        {/* Redeem Points Tab */}
        {activeTab === "points" && (
          <div className="space-y-4 animate-fade-in">
            <div className="flex items-center gap-3 mb-2">
              <button
                onClick={() => setActiveTab("home")}
                className="text-krusim-muted hover:text-white"
              >
                ←
              </button>
              <div>
                <h2 className="text-lg font-bold flex items-center gap-2">
                  <Star className="w-5 h-5 text-krusim-amber" />
                  แลกคะแนน
                </h2>
                <p className="text-xs text-krusim-muted">แลกเงินเป็นคะแนนพิเศษ</p>
              </div>
            </div>

            <div className="glass-card rounded-xl p-4 flex items-center justify-between">
              <div>
                <p className="text-xs text-krusim-muted mb-1">คะแนนสะสม</p>
                <p className="text-2xl font-bold text-krusim-amber">
                  {student.redeemedPoints ?? 0} คะแนน
                </p>
              </div>
              <div className="text-right">
                <p className="text-xs text-krusim-muted mb-1">ยอดเงินคงเหลือ</p>
                <p className="text-base font-bold text-krusim-emerald-light">
                  {formatMoney(student.money)} บาท
                </p>
              </div>
            </div>

            <div className="glass-card rounded-2xl p-4 space-y-4">
              <p className="text-xs text-krusim-amber">เรตแลก: 10,000 บาท = 1 คะแนน</p>
              <div>
                <label className="block text-xs text-krusim-muted mb-2">
                  จำนวนคะแนนที่ต้องการแลก
                </label>
                <input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  value={pointsInput}
                  onChange={(e) => setPointsInput(e.target.value)}
                  className="w-full bg-krusim-dark border border-krusim-border rounded-xl px-4 py-3 text-lg font-bold focus:outline-none focus:border-krusim-amber/50"
                />
              </div>

              <div className="bg-krusim-dark rounded-xl p-3 space-y-1.5 text-sm">
                <div className="flex justify-between">
                  <span className="text-krusim-muted">ใช้เงิน</span>
                  <span className="font-semibold text-krusim-red">
                    -{formatMoney(pointsCost)} บาท
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-krusim-muted">ได้รับคะแนน</span>
                  <span className="font-bold text-krusim-amber">+{parsedPoints} คะแนน</span>
                </div>
              </div>

              <button
                onClick={() => setConfirmPointsOpen(true)}
                disabled={parsedPoints <= 0 || pointsCost > student.money}
                className="w-full bg-gradient-to-r from-krusim-amber to-krusim-amber-dark text-white font-semibold py-3 rounded-xl hover:opacity-90 transition-all disabled:opacity-50"
              >
                แลกคะแนน
              </button>
            </div>

            <Modal
              isOpen={confirmPointsOpen}
              onClose={() => setConfirmPointsOpen(false)}
              title="ยืนยันแลกคะแนน"
            >
              <div className="space-y-4">
                <div className="bg-krusim-dark rounded-xl p-4 space-y-2 text-sm">
                  <div className="flex justify-between">
                    <span className="text-krusim-muted">คะแนน</span>
                    <span className="font-bold text-krusim-amber">
                      +{parsedPoints} คะแนน
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-krusim-muted">หักเงิน</span>
                    <span className="font-bold text-krusim-red">
                      {formatMoney(pointsCost)} บาท
                    </span>
                  </div>
                </div>
                <button
                  onClick={handleRedeemPoints}
                  disabled={submittingPoints}
                  className="w-full bg-gradient-to-r from-krusim-amber to-krusim-amber-dark text-white font-semibold py-3 rounded-xl flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  {submittingPoints ? (
                    <Loader2 className="w-5 h-5 animate-spin" />
                  ) : (
                    "ยืนยันแลกคะแนน"
                  )}
                </button>
              </div>
            </Modal>
          </div>
        )}

        {/* Lotto Tab */}
        {activeTab === "lotto" && (
          <div className="space-y-4 animate-fade-in">
            <div className="flex items-center gap-3 mb-2">
              <button
                onClick={() => setActiveTab("home")}
                className="text-krusim-muted hover:text-white"
              >
                ←
              </button>
              <div>
                <h2 className="text-lg font-bold flex items-center gap-2">
                  <Ticket className="w-5 h-5 text-krusim-amber" />
                  KruSim Lotto
                </h2>
                <p className="text-xs text-krusim-muted">
                  สลากกินแบ่ง 6 หลัก • ใบละ {formatMoney(LOTTO_PRICE)} บาท
                </p>
              </div>
            </div>

            <div className="glass-card rounded-2xl p-4 space-y-3">
              <h3 className="text-sm font-medium">ซื้อสลาก</h3>
              <p className="text-[11px] text-krusim-muted">
                ลุ้นรางวัลที่ 1 (6 หลัก), เลขหน้า 3 ตัว, เลขท้าย 3 ตัว และเลขท้าย 2 ตัว
              </p>
              <div className="flex items-stretch gap-2">
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={ticketInput}
                  onChange={(e) =>
                    setTicketInput(e.target.value.replace(/\D/g, "").slice(0, 6))
                  }
                  placeholder="กรอกเลข 6 หลัก"
                  className="min-w-0 flex-1 bg-krusim-dark border border-krusim-border rounded-xl px-3 py-3 text-center font-mono text-lg tracking-wider focus:outline-none focus:border-krusim-amber/50"
                />
                <button
                  type="button"
                  onClick={() => setTicketInput(generateRandomLotto())}
                  className="shrink-0 px-3.5 rounded-xl bg-krusim-card border border-krusim-border text-krusim-amber hover:bg-krusim-dark flex items-center gap-1.5 text-xs font-medium"
                >
                  <Dice5 className="w-4 h-4" />
                  <span>สุ่ม</span>
                </button>
              </div>
              <button
                onClick={handleBuyLotto}
                disabled={
                  submittingLotto ||
                  ticketInput.length !== 6 ||
                  student.money < LOTTO_PRICE
                }
                className="w-full bg-gradient-to-r from-krusim-amber to-krusim-amber-dark text-white font-semibold py-3 rounded-xl hover:opacity-90 transition-all disabled:opacity-50 flex items-center justify-center gap-2"
              >
                {submittingLotto ? (
                  <Loader2 className="w-5 h-5 animate-spin" />
                ) : (
                  `ซื้อสลาก (${formatMoney(LOTTO_PRICE)} บาท)`
                )}
              </button>
            </div>

            <div className="glass-card rounded-2xl p-4 space-y-3">
              <h3 className="text-sm font-semibold">สลากของฉัน (งวดปัจจุบัน)</h3>
              {pendingLotteries.length === 0 ? (
                <p className="text-xs text-krusim-muted text-center py-4">
                  ยังไม่มีสลากรอตรวจในงวดนี้
                </p>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  {pendingLotteries.map((t, idx) => (
                    <div
                      key={`${t.ticketNumber}-${idx}`}
                      className="bg-krusim-dark border border-krusim-amber/25 rounded-xl p-3 text-center"
                    >
                      <p className="font-mono text-lg font-bold text-krusim-amber tracking-wider">
                        {t.ticketNumber}
                      </p>
                      <p className="text-[10px] text-krusim-muted mt-0.5">รอออกรางวัล</p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {checkedLotteries.length > 0 && (
              <div className="glass-card rounded-2xl p-4 space-y-3">
                <h3 className="text-sm font-semibold">ประวัติสลาก</h3>
                <div className="space-y-2">
                  {checkedLotteries.slice(0, 10).map((t, idx) => (
                    <div
                      key={`${t.ticketNumber}-${t.roundDate}-${idx}`}
                      className="bg-krusim-dark rounded-xl p-3 flex items-center justify-between"
                    >
                      <div>
                        <p className="font-mono font-bold text-sm">{t.ticketNumber}</p>
                        <p className="text-[10px] text-krusim-muted">{t.roundDate}</p>
                      </div>
                      <div className="text-right">
                        {t.prizeWon > 0 ? (
                          <span className="text-xs font-bold text-krusim-emerald-light">
                            ถูกรางวัล +{formatMoney(t.prizeWon)}
                          </span>
                        ) : (
                          <span className="text-xs text-krusim-gray">ไม่ถูกรางวัล</span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* History Tab */}
        {activeTab === "history" && (
          <div className="space-y-4 animate-fade-in">
            <div className="flex items-center gap-3 mb-2">
              <button
                onClick={() => setActiveTab("home")}
                className="text-krusim-muted hover:text-white"
              >
                ←
              </button>
              <div>
                <h2 className="text-lg font-bold flex items-center gap-2">
                  <History className="w-5 h-5 text-krusim-emerald" />
                  ประวัติธุรกรรม
                </h2>
                <p className="text-xs text-krusim-muted">รายการเคลื่อนไหวล่าสุด</p>
              </div>
            </div>

            <div className="glass-card rounded-2xl p-4 space-y-2.5">
              {transactions.length === 0 ? (
                <p className="text-xs text-krusim-muted text-center py-6">
                  ยังไม่มีรายการธุรกรรม
                </p>
              ) : (
                transactions.map((tx, idx) => {
                  const isIncoming =
                    tx.type === "transfer_in" ||
                    tx.type === "lotto_prize" ||
                    tx.type === "admin_add";
                  return (
                    <div
                      key={`${tx.timestamp}-${idx}`}
                      className="bg-krusim-dark rounded-xl p-3 flex items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          className={cn(
                            "p-2 rounded-lg flex-shrink-0",
                            isIncoming ? "bg-krusim-emerald/15" : "bg-krusim-red/15"
                          )}
                        >
                          {isIncoming ? (
                            <ArrowDownLeft className="w-4 h-4 text-krusim-emerald" />
                          ) : (
                            <ArrowUpRight className="w-4 h-4 text-krusim-red" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm font-medium truncate">
                            {getTransactionLabel(tx.type)}
                          </p>
                          <p className="text-[10px] text-krusim-muted truncate">{tx.note}</p>
                          <p className="text-[10px] text-krusim-gray">
                            {formatDateTime(tx.timestamp)}
                          </p>
                        </div>
                      </div>
                      <div className="text-right flex-shrink-0">
                        {isIncoming ? (
                          <p className="text-sm font-bold text-krusim-emerald">
                            +{formatMoney(tx.netReceived || tx.amount)}
                          </p>
                        ) : (
                          <p className="text-sm font-bold text-krusim-red">
                            -{formatMoney(tx.amount)}
                          </p>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}
      </main>

      {/* Bottom Navigation */}
      <nav className="fixed bottom-0 left-0 right-0 z-40 bg-krusim-dark/95 border-t border-krusim-border safe-area-bottom">
        <div className="container-app flex items-center justify-around py-2">
          {[
            { tab: "home" as TabType, icon: Home, label: "หน้าหลัก" },
            { tab: "transfer" as TabType, icon: Send, label: "โอนเงิน" },
            { tab: "lotto" as TabType, icon: Ticket, label: "สลาก" },
            { tab: "history" as TabType, icon: History, label: "ประวัติ" },
          ].map(({ tab, icon: Icon, label }) => (
            <button
              key={tab}
              onClick={() => {
                setActiveTab(tab);
                setErrorMsg("");
              }}
              className={cn(
                "flex flex-col items-center gap-0.5 py-1 px-3 rounded-lg transition-all",
                activeTab === tab
                  ? "text-krusim-emerald"
                  : "text-krusim-gray hover:text-krusim-muted"
              )}
            >
              <Icon className="w-5 h-5" />
              <span className="text-[10px] font-medium">{label}</span>
            </button>
          ))}
        </div>
      </nav>
    </div>
  );
}
