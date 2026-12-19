"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
  ArrowLeft,
  ArrowUpRight,
  ArrowDownLeft,
  ClipboardList,
  Search,
  Bell,
} from "lucide-react";
import { api } from "@/lib/api";
import { clearStudentSession, getStudentSession } from "@/lib/session";
import { DashboardSkeleton } from "@/components/Skeleton";
import { ToastStack, type ToastItem } from "@/components/ToastStack";
import { LastDrawCard } from "@/components/LastDrawCard";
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
import { PwaInstallPrompt } from "@/components/PwaInstallPrompt";
import type { LotteryTicket, Student, Transaction } from "@/lib/types";

type TabType = "home" | "transfer" | "points" | "lotto" | "history";

interface SessionData {
  room: string;
  no: number;
  name: string;
}

function filterOwnTransactions(txs: Transaction[], room: string, no: number): Transaction[] {
  const me = `${room.trim()}#${no}`;
  return txs.filter((tx) => {
    if (tx.type === "transfer_out") return String(tx.fromRoomNo || "").trim() === me;
    if (tx.type === "transfer_in") return String(tx.toRoomNo || "").trim() === me;
    return true;
  });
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

  // Toasts + optional system notifications
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [notifPerm, setNotifPerm] = useState<NotificationPermission | "unsupported">("unsupported");
  const [rev, setRev] = useState(0);
  const toastId = useRef(0);

  const pushToast = useCallback((t: Omit<ToastItem, "id">) => {
    const id = ++toastId.current;
    setToasts((prev) => [...prev.slice(-2), { ...t, id }]);
    setTimeout(() => setToasts((prev) => prev.filter((x) => x.id !== id)), 6000);
  }, []);

  useEffect(() => {
    // Persistent login: session lives in localStorage until the student logs out
    const saved = getStudentSession();
    if (!saved) {
      window.location.href = "/";
      return;
    }
    setSession(saved);
    if (typeof window !== "undefined" && "Notification" in window) {
      setNotifPerm(Notification.permission);
    }
  }, []);

  const notifyIncoming = useCallback(
    (txs: Transaction[]) => {
      if (!session || txs.length === 0) return;
      const key = `krusim_seen_tx_${session.room}_${session.no}`;
      const times = txs.map((t) => new Date(t.timestamp).getTime()).filter((n) => !Number.isNaN(n));
      if (times.length === 0) return;
      const latest = Math.max(...times);
      const seenRaw = localStorage.getItem(key);
      localStorage.setItem(key, String(latest));
      if (seenRaw === null) return; // first run: don't spam history
      const seen = Number(seenRaw);
      const incoming = txs
        .filter((t) => {
          const ts = new Date(t.timestamp).getTime();
          return (
            ts > seen &&
            (t.type === "transfer_in" || t.type === "lotto_prize" || t.type === "admin_add")
          );
        })
        .slice(0, 3);
      for (const t of incoming) {
        const amt = t.type === "transfer_in" ? t.netReceived || t.amount : t.amount;
        const title = `${getTransactionLabel(t.type)} +${formatMoney(Number(amt))} บาท`;
        pushToast({ title, body: t.note || undefined });
        if (
          typeof document !== "undefined" &&
          document.visibilityState === "hidden" &&
          "Notification" in window &&
          Notification.permission === "granted" &&
          "serviceWorker" in navigator
        ) {
          navigator.serviceWorker.ready
            .then((reg) =>
              reg.showNotification("KruSim Bank", {
                body: title,
                icon: "/icons/icon-192.png",
                tag: `tx-${t.timestamp}`,
              })
            )
            .catch(() => {});
        }
      }
    },
    [session, pushToast]
  );

  async function enableNotifications() {
    if (!("Notification" in window)) return;
    const perm = await Notification.requestPermission();
    setNotifPerm(perm);
    if (perm === "granted") {
      pushToast({ title: "เปิดการแจ้งเตือนแล้ว", body: "จะแจ้งเมื่อมีเงินเข้าบัญชี", tone: "info" });
    }
  }

  const fetchAllData = useCallback(
    async (silent = false, fresh = false) => {
      if (!session) return;
      if (!silent) setRefreshing(true);
      try {
        const [st, myLottos, rawTxs] = await Promise.all([
          api.getStudent(session.room, session.no, fresh),
          api.getMyLotteries(session.room, session.no, fresh),
          api.getMyTransactions(session.room, session.no, fresh),
        ]);
        const myTxs = filterOwnTransactions(rawTxs, session.room, session.no);
        if (st) setStudent(st);
        setLotteries(myLottos);
        setTransactions(myTxs);
        notifyIncoming(myTxs);
      } catch (err) {
        console.error(err);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [session, notifyIncoming]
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

  // Initial load + lightweight real-time score polling every 30s
  useEffect(() => {
    if (!session) return;
    fetchAllData(true);

    const interval = setInterval(async () => {
      const visible = document.visibilityState === "visible";
      const canNotifyInBg =
        "Notification" in window && Notification.permission === "granted";
      if (!visible && !canNotifyInBg) return;
      try {
        const [st, rawTxs] = await Promise.all([
          api.getStudent(session.room, session.no),
          api.getMyTransactions(session.room, session.no),
        ]);
        const txs = filterOwnTransactions(rawTxs, session.room, session.no);
        if (st) setStudent(st);
        setTransactions(txs);
        notifyIncoming(txs);
      } catch {
        // ignore background poll error
      }
    }, 30000);

    return () => clearInterval(interval);
  }, [session, fetchAllData, notifyIncoming]);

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
    if (toRoom === session.room && recipient.no === session.no) {
      setErrorMsg("ไม่สามารถโอนเงินให้ตัวเองได้");
      setConfirmTransferOpen(false);
      return;
    }
    const amount = parseInt(transferAmount, 10);
    if (Number.isNaN(amount) || amount < 2) {
      setErrorMsg("ยอดโอนขั้นต่ำ 2 บาท (หลังหักภาษี 50% เพื่อนจะได้รับอย่างน้อย 1 บาท)");
      setConfirmTransferOpen(false);
      return;
    }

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
        await fetchAllData(true, true);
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
        await fetchAllData(true, true);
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

    const prevPendingCleanCount = lotteries.filter(
      (l) => l.status === "pending" && l.ticketNumber === clean
    ).length;

    setSubmittingLotto(true);
    setErrorMsg("");
    try {
      const res = await api.buyLotto(session.room, session.no, clean);
      if (res.success) {
        const optimisticTicket: LotteryTicket = {
          roundDate: new Date().toISOString().slice(0, 8) + "01",
          room: session.room,
          no: session.no,
          name: student?.name || session.name,
          ticketNumber: clean,
          status: "pending",
          prizeWon: 0,
        };
        setLotteries((prev) => [optimisticTicket, ...prev]);
        setSuccessMsg(`ซื้อสลากเลข ${clean} สำเร็จ!`);
        setTicketInput("");

        try {
          const [st, myLottos, rawTxs] = await Promise.all([
            api.getStudent(session.room, session.no, true),
            api.getMyLotteries(session.room, session.no, true),
            api.getMyTransactions(session.room, session.no, true),
          ]);
          const myTxs = filterOwnTransactions(rawTxs, session.room, session.no);
          if (st) setStudent(st);
          const fetchedCount = myLottos.filter(
            (l) => l.status === "pending" && l.ticketNumber === clean
          ).length;
          setLotteries(
            fetchedCount <= prevPendingCleanCount
              ? [optimisticTicket, ...myLottos]
              : myLottos
          );
          setTransactions(myTxs);
          notifyIncoming(myTxs);
        } catch {
          // keep optimistic ticket visible even if refresh fails
        }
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
    return <DashboardSkeleton />;
  }

  const isSelfTransfer = Boolean(
    recipient && toRoom === session.room && recipient.no === session.no
  );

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

  const navItems: Array<{ tab: TabType; icon: typeof Home; label: string; desc: string }> = [
    { tab: "home", icon: Home, label: "หน้าหลัก", desc: "ยอดเงินและคะแนน" },
    { tab: "transfer", icon: Send, label: "โอนเงิน", desc: "KruSim Pay" },
    { tab: "points", icon: Star, label: "แลกคะแนน", desc: "10,000 บาท/คะแนน" },
    { tab: "lotto", icon: Ticket, label: "สลาก", desc: "KruSim Lotto" },
    { tab: "history", icon: History, label: "ประวัติ", desc: "รายการธุรกรรม" },
  ];

  const switchTab = (tab: TabType) => {
    setActiveTab(tab);
    setErrorMsg("");
    if (tab === "lotto" && session) {
      setRev((v) => v + 1);
      api
        .getMyLotteries(session.room, session.no)
        .then((list) => setLotteries(list))
        .catch(() => {});
    }
  };

  return (
    <div className="min-h-screen relative overflow-x-hidden pb-24 lg:pb-10">
      <FloatingIcons variant="dashboard" />
      <ToastStack
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((x) => x.id !== id))}
      />

      {/* Sticky Top Header */}
      <header className="border-b border-krusim-border/70 bg-krusim-black/95 lg:backdrop-blur-xl sticky top-0 z-30">
        <div className="container-app flex items-center justify-between gap-3 py-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-krusim-pink/15 border border-krusim-pink/30 flex items-center justify-center shrink-0">
              <span className="text-xl mascot-wave inline-block select-none">🐰</span>
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <p className="text-sm sm:text-base font-bold text-krusim-white truncate">
                  {student.name}
                </p>
                <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] bg-krusim-pink/15 text-krusim-pink-light border border-krusim-pink/25 shrink-0">
                  ม.{session.room} • เลขที่ {student.no}
                </span>
              </div>
              <p className="text-xs text-krusim-muted truncate sm:hidden">
                ห้อง ม.{session.room} • เลขที่ {student.no} 🌸
              </p>
              <p className="hidden sm:block text-xs text-krusim-muted truncate">
                KruSim Bank &amp; Lotto • ระบบธนาคารประจำวิชาครูซิ้ม
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {notifPerm === "default" && (
              <button
                type="button"
                onClick={enableNotifications}
                aria-label="เปิดการแจ้งเตือนเมื่อมีเงินเข้า"
                title="เปิดการแจ้งเตือนเมื่อมีเงินเข้า"
                className="min-h-[40px] min-w-[40px] rounded-xl bg-krusim-card/80 border border-krusim-border/70 text-krusim-gray-light hover:text-krusim-white hover:border-krusim-pink/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-krusim-pink/50 flex items-center justify-center cursor-pointer"
              >
                <Bell className="w-4 h-4" />
              </button>
            )}
            <PwaInstallPrompt variant="header-button" />
            <button
              type="button"
              onClick={() => {
                setRev((v) => v + 1);
                fetchAllData(false, true);
              }}
              disabled={refreshing}
              aria-label="รีเฟรชข้อมูลล่าสุด"
              title="รีเฟรชข้อมูลล่าสุด"
              className="min-h-[40px] min-w-[40px] px-2.5 sm:px-3 rounded-xl bg-krusim-card/80 border border-krusim-border/70 text-krusim-gray-light hover:text-krusim-white hover:border-krusim-pink/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-krusim-pink/50 transition-all flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={cn("w-4 h-4", refreshing && "animate-spin text-krusim-pink-light")} />
              <span className="hidden md:inline text-xs font-medium">รีเฟรช</span>
            </button>
            <button
              type="button"
              onClick={() => {
                if (!window.confirm("ต้องการออกจากระบบใช่ไหม?")) return;
                clearStudentSession();
                window.location.href = "/";
              }}
              className="min-h-[40px] flex items-center gap-1.5 text-xs font-medium text-krusim-gray-light hover:text-red-300 px-3 rounded-xl bg-krusim-card/60 border border-krusim-border/60 hover:border-krusim-red/40 hover:bg-krusim-red/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-krusim-red/50 transition-all cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              <span>ออก</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Responsive Shell: Sidebar on Laptop/PC + Content Area */}
      <div className="relative z-10 container-app py-5 sm:py-6 lg:py-8">
        <div className="lg:flex lg:items-start lg:gap-7">
          {/* Desktop / Laptop Left Sidebar */}
          <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:shrink-0 lg:sticky lg:top-24 space-y-4">
            <div className="glass-card rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between text-xs text-krusim-muted">
                <span>ยอดเงินคงเหลือ</span>
                <Wallet className="w-4 h-4 text-krusim-pink-light" />
              </div>
              <p className="text-2xl font-bold tabular-nums gradient-text-emerald">
                {formatMoney(student.money)}{" "}
                <span className="text-xs font-normal text-krusim-muted">บาท</span>
              </p>
              <div className="grid grid-cols-2 gap-2 pt-2 border-t border-krusim-border/40 text-center">
                <div className="bg-krusim-dark/70 rounded-xl py-2 px-2">
                  <p className="text-[11px] text-krusim-muted">คะแนนรวม</p>
                  <p className="text-sm font-bold tabular-nums text-krusim-white">
                    {student.scores?.total100 ?? "-"}
                  </p>
                </div>
                <div className="bg-krusim-dark/70 rounded-xl py-2 px-2">
                  <p className="text-[11px] text-krusim-muted">เกรด</p>
                  <p className="text-sm font-bold text-krusim-amber">
                    {student.scores?.grade ?? "-"}
                  </p>
                </div>
              </div>
            </div>

            <nav aria-label="เมนูหลัก" className="glass-card rounded-2xl p-2 space-y-1">
              {navItems.map(({ tab, icon: Icon, label, desc }) => {
                const isActive = activeTab === tab;
                return (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => switchTab(tab)}
                    className={cn(
                      "w-full flex items-center gap-3 px-3.5 py-3 rounded-xl text-left transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-krusim-pink/50",
                      isActive
                        ? "bg-gradient-to-r from-krusim-pink/25 to-krusim-pink/10 text-krusim-white border border-krusim-pink/35 shadow-sm"
                        : "text-krusim-gray-light hover:text-krusim-white hover:bg-krusim-dark/60 border border-transparent"
                    )}
                  >
                    <div
                      className={cn(
                        "w-9 h-9 rounded-lg flex items-center justify-center shrink-0 transition-colors",
                        isActive
                          ? "bg-krusim-pink text-white"
                          : "bg-krusim-dark/80 text-krusim-muted"
                      )}
                    >
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold truncate">{label}</p>
                      <p className="text-[11px] text-krusim-muted truncate">{desc}</p>
                    </div>
                  </button>
                );
              })}
            </nav>
          </aside>

          {/* Main Content Column */}
          <main className="flex-1 min-w-0 space-y-4 sm:space-y-5">
            {successMsg && (
              <div
                role="status"
                className="flex items-center gap-2.5 bg-emerald-500/15 border border-emerald-400/35 rounded-2xl px-4 py-3 text-xs sm:text-sm text-emerald-200 animate-fade-in"
              >
                <CheckCircle2 className="w-4 h-4 sm:w-5 sm:h-5 flex-shrink-0 text-emerald-400" />
                <span>{successMsg}</span>
              </div>
            )}

            {errorMsg && (
              <div
                role="alert"
                className="flex items-center gap-2.5 bg-krusim-red/15 border border-krusim-red/35 rounded-2xl px-4 py-3 text-xs sm:text-sm text-red-200 animate-fade-in"
              >
                <AlertCircle className="w-4 h-4 sm:w-5 sm:h-5 flex-shrink-0 text-krusim-red" />
                <span>{errorMsg}</span>
              </div>
            )}

            {/* HOME TAB */}
            {activeTab === "home" && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5 animate-fade-in">
                {/* Left Column: Balance + Summary + Quick Actions */}
                <div className="lg:col-span-5 space-y-4 sm:space-y-5">
                  {/* Balance Hero Card */}
                  <div className="glass-card rounded-2xl p-5 sm:p-6 relative overflow-hidden">
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <p className="text-xs sm:text-sm font-medium text-krusim-gray-light">
                        ยอดเงินคงเหลือ
                      </p>
                      <span className="inline-flex items-center gap-1.5 text-[11px] px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/25">
                        <span className="inline-block w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                        LIVE
                      </span>
                    </div>
                    <div className="flex items-baseline gap-2">
                      <span className="text-3xl sm:text-4xl font-bold tabular-nums gradient-text-emerald">
                        {formatMoney(student.money)}
                      </span>
                      <span className="text-sm sm:text-base text-krusim-muted font-medium">
                        บาท
                      </span>
                    </div>
                    <div className="mt-3 pt-3 border-t border-krusim-border/35 flex items-center justify-between gap-2 text-xs text-krusim-muted">
                      <span>อัปเดตคะแนนเรียลไทม์อัตโนมัติ</span>
                      {lastUpdatedLabel && (
                        <span className="tabular-nums text-krusim-gray-light">
                          {lastUpdatedLabel}
                        </span>
                      )}
                    </div>
                    <div className="pointer-events-none absolute -bottom-3 -right-3 opacity-10">
                      <Wallet className="w-24 h-24 text-krusim-pink-light" />
                    </div>
                  </div>

                  {/* Summary Score Card */}
                  <div className="glass-card rounded-2xl p-4 sm:p-5">
                    <div className="flex items-center justify-between mb-3.5">
                      <div className="flex items-center gap-2">
                        <div className="w-8 h-8 rounded-lg bg-krusim-amber/15 flex items-center justify-center">
                          <Award className="w-4 h-4 text-krusim-amber" />
                        </div>
                        <h3 className="font-semibold text-sm sm:text-base">
                          สรุปผลการเรียนวิชาครูซิ้ม
                        </h3>
                      </div>
                    </div>
                    <div className="grid grid-cols-3 gap-2.5 sm:gap-3">
                      <div className="bg-krusim-dark/80 border border-krusim-border/40 rounded-xl p-3 text-center">
                        <p className="text-xs text-krusim-muted mb-1">คะแนนรวม</p>
                        <p className="text-xl sm:text-2xl font-bold tabular-nums text-krusim-white">
                          {student.scores?.total100 ?? "-"}
                        </p>
                        <p className="text-[11px] text-krusim-muted mt-0.5">จาก 100</p>
                      </div>
                      <div className="bg-krusim-dark/80 border border-krusim-amber/25 rounded-xl p-3 text-center">
                        <p className="text-xs text-krusim-muted mb-1">เกรด</p>
                        <p className="text-xl sm:text-2xl font-bold text-krusim-amber">
                          {student.scores?.grade ?? "-"}
                        </p>
                        <p className="text-[11px] text-krusim-muted mt-0.5">ผลการเรียน</p>
                      </div>
                      <div className="bg-krusim-dark/80 border border-krusim-pink/25 rounded-xl p-3 text-center">
                        <p className="text-xs text-krusim-muted mb-1">แลกเพิ่ม</p>
                        <p className="text-xl sm:text-2xl font-bold tabular-nums text-krusim-emerald-light">
                          {student.redeemedPoints ?? 0}
                        </p>
                        <p className="text-[11px] text-krusim-muted mt-0.5">คะแนน</p>
                      </div>
                    </div>
                  </div>

                  {/* Quick Actions */}
                  <div className="grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => switchTab("transfer")}
                      className="glass-card rounded-2xl p-4 text-left card-hover cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-krusim-pink/50"
                    >
                      <div className="p-2.5 bg-krusim-emerald/15 border border-krusim-emerald/25 rounded-xl w-fit mb-2.5">
                        <Send className="w-5 h-5 text-krusim-emerald-light" />
                      </div>
                      <p className="text-sm font-semibold text-krusim-white">KruSim Pay</p>
                      <p className="text-xs text-krusim-muted mt-0.5">โอนเงินให้เพื่อน</p>
                    </button>

                    <button
                      type="button"
                      onClick={() => switchTab("points")}
                      className="glass-card rounded-2xl p-4 text-left card-hover cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-krusim-amber/50"
                    >
                      <div className="p-2.5 bg-krusim-amber/15 border border-krusim-amber/25 rounded-xl w-fit mb-2.5">
                        <Star className="w-5 h-5 text-krusim-amber" />
                      </div>
                      <p className="text-sm font-semibold text-krusim-white">แลกคะแนน</p>
                      <p className="text-xs text-krusim-muted mt-0.5">10,000 บาท = 1 คะแนน</p>
                    </button>

                    <button
                      type="button"
                      onClick={() => switchTab("lotto")}
                      className="glass-card rounded-2xl p-4 text-left card-hover cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-krusim-amber/50"
                    >
                      <div className="p-2.5 bg-krusim-amber/15 border border-krusim-amber/25 rounded-xl w-fit mb-2.5">
                        <Ticket className="w-5 h-5 text-krusim-amber" />
                      </div>
                      <p className="text-sm font-semibold text-krusim-white">KruSim Lotto</p>
                      <p className="text-xs text-krusim-muted mt-0.5">สลากกินแบ่ง 6 หลัก</p>
                    </button>

                    <button
                      type="button"
                      onClick={() => switchTab("history")}
                      className="glass-card rounded-2xl p-4 text-left card-hover cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-krusim-pink/50"
                    >
                      <div className="p-2.5 bg-krusim-dark/90 border border-krusim-border rounded-xl w-fit mb-2.5">
                        <History className="w-5 h-5 text-krusim-gray-light" />
                      </div>
                      <p className="text-sm font-semibold text-krusim-white">ประวัติธุรกรรม</p>
                      <p className="text-xs text-krusim-muted mt-0.5">รายการเคลื่อนไหว</p>
                    </button>
                  </div>
                </div>

                {/* Right Column: Real-Time All Assignments & Score Columns */}
                <div className="lg:col-span-7">
                  <div className="glass-card rounded-2xl p-4 sm:p-5 space-y-4 h-full">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <div className="w-8 h-8 rounded-lg bg-krusim-pink/15 flex items-center justify-center">
                          <ClipboardList className="w-4 h-4 text-krusim-pink-light" />
                        </div>
                        <div>
                          <h3 className="font-semibold text-sm sm:text-base">
                            คะแนนงานแต่ละงานทั้งหมด
                          </h3>
                          <p className="text-xs text-krusim-muted">
                            แสดง {filteredAssignments.length} จาก {assignments.length} รายการ
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => fetchAllData(false, true)}
                        disabled={refreshing}
                        className="min-h-[36px] px-3 rounded-xl bg-krusim-dark/70 border border-krusim-border/60 text-xs text-krusim-amber hover:text-krusim-amber-light hover:border-krusim-amber/40 flex items-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <RefreshCw className={cn("w-3.5 h-3.5", refreshing && "animate-spin")} />
                        <span>รีเฟรช</span>
                      </button>
                    </div>

                    {assignments.length > 0 ? (
                      <>
                        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                          <div className="relative flex-1">
                            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-krusim-muted" />
                            <input
                              type="text"
                              value={scoreSearch}
                              onChange={(e) => setScoreSearch(e.target.value)}
                              placeholder="ค้นหาชื่องาน เช่น Vlog, Sheet, Mid..."
                              className="w-full min-h-[42px] bg-krusim-dark/90 border border-krusim-border rounded-xl pl-10 pr-3.5 py-2 text-xs sm:text-sm text-krusim-white placeholder:text-krusim-gray focus:outline-none focus-visible:ring-2 focus-visible:ring-krusim-pink/50 focus:border-krusim-pink transition-all"
                            />
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {[
                              { key: "all", label: `ทั้งหมด (${assignments.length})` },
                              { key: "assignments", label: "งาน/สอบย่อย" },
                              { key: "summary", label: "ช่องสรุป" },
                            ].map((f) => (
                              <button
                                key={f.key}
                                type="button"
                                onClick={() =>
                                  setScoreFilter(f.key as "all" | "assignments" | "summary")
                                }
                                className={cn(
                                  "min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-medium border transition-colors cursor-pointer",
                                  scoreFilter === f.key
                                    ? "bg-krusim-emerald/20 text-krusim-emerald-light border-krusim-emerald/45"
                                    : "bg-krusim-dark/80 text-krusim-muted border-krusim-border hover:text-krusim-white"
                                )}
                              >
                                {f.label}
                              </button>
                            ))}
                          </div>
                        </div>

                        {filteredAssignments.length > 0 ? (
                          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-3 gap-2.5 max-h-[360px] lg:max-h-[540px] overflow-y-auto pr-1">
                            {filteredAssignments.map((item) => (
                              <div
                                key={`${item.index}-${item.name}`}
                                className={cn(
                                  "rounded-xl p-3 border transition-colors",
                                  item.isSummary
                                    ? "bg-krusim-amber/10 border-krusim-amber/30"
                                    : "bg-krusim-dark/85 border-krusim-border/55 hover:border-krusim-border"
                                )}
                              >
                                <p
                                  className="text-xs text-krusim-gray-light truncate"
                                  title={item.name}
                                >
                                  {item.name}
                                </p>
                                <p
                                  className={cn(
                                    "text-lg font-bold tabular-nums mt-1",
                                    item.isSummary ? "text-krusim-amber" : "text-krusim-white"
                                  )}
                                >
                                  {item.value}
                                </p>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="py-10 text-center text-sm text-krusim-muted bg-krusim-dark/50 rounded-xl border border-krusim-border/40">
                            ไม่พบรายการคะแนนที่ตรงกับการค้นหา
                          </div>
                        )}
                      </>
                    ) : (
                      <div className="py-10 text-center text-sm text-krusim-muted bg-krusim-dark/50 rounded-xl border border-krusim-border/40">
                        ยังไม่มีข้อมูลช่องคะแนนย่อยในห้องนี้
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* TRANSFER TAB */}
            {activeTab === "transfer" && (
              <div className="max-w-2xl mx-auto lg:mx-0 space-y-4 sm:space-y-5 animate-fade-in">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => switchTab("home")}
                    aria-label="กลับหน้าหลัก"
                    className="lg:hidden w-10 h-10 rounded-xl bg-krusim-card border border-krusim-border flex items-center justify-center text-krusim-muted hover:text-white transition-colors cursor-pointer"
                  >
                    <ArrowLeft className="w-5 h-5" />
                  </button>
                  <div>
                    <h2 className="text-lg sm:text-xl font-bold flex items-center gap-2">
                      <Send className="w-5 h-5 text-krusim-emerald-light" />
                      KruSim Pay
                    </h2>
                    <p className="text-xs sm:text-sm text-krusim-muted">
                      โอนเงินให้เพื่อนในห้องหรือข้ามห้อง (ภาษีครูซิ้ม 50%)
                    </p>
                  </div>
                </div>

                <div className="glass-card rounded-2xl p-4 sm:p-5 flex items-center justify-between">
                  <div>
                    <p className="text-xs text-krusim-muted">ยอดเงินของฉัน</p>
                    <p className="text-2xl font-bold tabular-nums gradient-text-emerald mt-0.5">
                      {formatMoney(student.money)} บาท
                    </p>
                  </div>
                  <div className="w-11 h-11 rounded-xl bg-krusim-pink/15 border border-krusim-pink/25 flex items-center justify-center">
                    <Wallet className="w-5 h-5 text-krusim-pink-light" />
                  </div>
                </div>

                <div className="glass-card rounded-2xl p-5 sm:p-6 space-y-5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div>
                      <label
                        htmlFor="transfer-room"
                        className="block text-xs font-medium text-krusim-gray-light mb-1.5"
                      >
                        ห้องเพื่อน
                      </label>
                      <div className="relative">
                        <select
                          id="transfer-room"
                          value={toRoom}
                          onChange={(e) => {
                            setToRoom(e.target.value);
                            setRecipient(null);
                          }}
                          className="w-full min-h-[46px] bg-krusim-dark/90 border border-krusim-border rounded-xl px-3.5 py-2.5 text-sm text-krusim-white appearance-none focus:outline-none focus-visible:ring-2 focus-visible:ring-krusim-pink/50 focus:border-krusim-pink transition-all cursor-pointer"
                        >
                          {rooms.map((r) => (
                            <option key={r} value={r}>
                              ห้อง ม.{r}
                            </option>
                          ))}
                        </select>
                        <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-krusim-muted pointer-events-none" />
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="transfer-no"
                        className="block text-xs font-medium text-krusim-gray-light mb-1.5"
                      >
                        เลขที่เพื่อน
                      </label>
                      <div className="relative">
                        <Hash className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-krusim-muted" />
                        <input
                          id="transfer-no"
                          type="number"
                          inputMode="numeric"
                          value={toNo}
                          onChange={(e) => {
                            setToNo(e.target.value);
                            setRecipient(null);
                          }}
                          onBlur={lookupRecipient}
                          placeholder="กรอกเลขที่"
                          className="w-full min-h-[46px] bg-krusim-dark/90 border border-krusim-border rounded-xl pl-10 pr-3.5 py-2.5 text-sm text-krusim-white placeholder:text-krusim-gray focus:outline-none focus-visible:ring-2 focus-visible:ring-krusim-pink/50 focus:border-krusim-pink transition-all"
                        />
                      </div>
                    </div>
                  </div>

                  {!recipient && toNo && (
                    <button
                      type="button"
                      onClick={lookupRecipient}
                      className="min-h-[40px] px-4 rounded-xl bg-krusim-amber/15 border border-krusim-amber/30 text-xs sm:text-sm font-medium text-krusim-amber-light hover:bg-krusim-amber/20 transition-colors cursor-pointer"
                    >
                      ตรวจสอบชื่อผู้รับ
                    </button>
                  )}

                  {recipient && (
                    <div className="bg-krusim-emerald/10 border border-krusim-emerald/30 rounded-xl px-4 py-3.5 animate-fade-in">
                      <p className="text-xs text-krusim-muted">ผู้รับเงิน</p>
                      <p className="text-sm sm:text-base font-bold text-krusim-emerald-light mt-0.5">
                        {recipient.name}
                      </p>
                      <p className="text-xs text-krusim-gray-light">
                        ห้อง ม.{toRoom} • เลขที่ {recipient.no}
                      </p>
                    </div>
                  )}

                  {isSelfTransfer && (
                    <div className="flex items-center gap-2 bg-krusim-red/10 border border-krusim-red/25 rounded-xl px-4 py-2.5 text-xs text-krusim-red">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span>ไม่สามารถโอนเงินให้ตัวเองได้</span>
                    </div>
                  )}

                  <div>
                    <label
                      htmlFor="transfer-amount"
                      className="block text-xs font-medium text-krusim-gray-light mb-1.5"
                    >
                      จำนวนเงิน (บาท)
                    </label>
                    <input
                      id="transfer-amount"
                      type="number"
                      inputMode="numeric"
                      value={transferAmount}
                      onChange={(e) => setTransferAmount(e.target.value)}
                      placeholder="กรอกจำนวนเงิน"
                      className="w-full min-h-[52px] bg-krusim-dark/90 border border-krusim-border rounded-xl px-4 py-3 text-xl font-bold tabular-nums text-krusim-white placeholder:text-krusim-gray focus:outline-none focus-visible:ring-2 focus-visible:ring-krusim-pink/50 focus:border-krusim-pink transition-all"
                    />
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {QUICK_AMOUNTS.map((amt) => (
                      <button
                        key={amt}
                        type="button"
                        onClick={() => setTransferAmount(String(amt))}
                        className="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-krusim-dark/90 border border-krusim-border text-xs font-medium tabular-nums text-krusim-gray-light hover:text-krusim-emerald-light hover:border-krusim-emerald/45 transition-colors cursor-pointer"
                      >
                        {formatMoney(amt)}
                      </button>
                    ))}
                  </div>

                  {parsedTransfer === 1 && !isSelfTransfer && (
                    <div className="bg-krusim-amber/10 border border-krusim-amber/30 rounded-xl px-4 py-3 text-xs text-krusim-amber-light animate-fade-in">
                      ยอดโอนขั้นต่ำ 2 บาท (หลังหักภาษี 50% เพื่อนจะได้รับอย่างน้อย 1 บาท)
                    </div>
                  )}

                  {parsedTransfer >= 2 && recipient && !isSelfTransfer && (
                    <div className="bg-krusim-dark/90 rounded-xl p-4 space-y-2.5 border border-krusim-border/80 animate-fade-in text-sm">
                      <div className="flex justify-between">
                        <span className="text-krusim-muted">ยอดโอน</span>
                        <span className="font-semibold tabular-nums text-red-400">
                          -{formatMoney(parsedTransfer)} บาท
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-krusim-muted">ภาษีครูซิ้ม (50%)</span>
                        <span className="tabular-nums text-krusim-amber">
                          {formatMoney(transferTax)} บาท
                        </span>
                      </div>
                      <div className="flex justify-between border-t border-krusim-border/60 pt-2.5">
                        <span className="text-krusim-gray-light font-medium">เพื่อนได้รับสุทธิ</span>
                        <span className="font-bold tabular-nums text-krusim-emerald-light">
                          +{formatMoney(transferNet)} บาท
                        </span>
                      </div>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => setConfirmTransferOpen(true)}
                    disabled={
                      !recipient ||
                      isSelfTransfer ||
                      parsedTransfer < 2 ||
                      parsedTransfer > student.money
                    }
                    className="w-full min-h-[48px] bg-gradient-to-r from-krusim-emerald to-krusim-emerald-dark text-white font-semibold py-3 rounded-xl shadow-glow-pink hover:brightness-110 active:scale-[0.99] transition-all disabled:opacity-50 cursor-pointer"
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
                    <div className="bg-krusim-dark/90 rounded-xl p-4 space-y-2.5 text-sm border border-krusim-border/50">
                      <div className="flex justify-between gap-2">
                        <span className="text-krusim-muted">ผู้รับ</span>
                        <span className="font-semibold text-right">{recipient?.name}</span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-krusim-muted">จำนวนเงินที่โอน</span>
                        <span className="text-red-400 font-bold tabular-nums">
                          {formatMoney(parsedTransfer)} บาท
                        </span>
                      </div>
                      <div className="flex justify-between gap-2 pt-2 border-t border-krusim-border/50">
                        <span className="text-krusim-muted">เพื่อนได้รับสุทธิ</span>
                        <span className="text-krusim-emerald-light font-bold tabular-nums">
                          {formatMoney(transferNet)} บาท
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={handleTransfer}
                      disabled={submittingTransfer}
                      className="w-full min-h-[48px] bg-gradient-to-r from-krusim-emerald to-krusim-emerald-dark text-white font-semibold py-3 rounded-xl flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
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

            {/* REDEEM POINTS TAB */}
            {activeTab === "points" && (
              <div className="max-w-2xl mx-auto lg:mx-0 space-y-4 sm:space-y-5 animate-fade-in">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => switchTab("home")}
                    aria-label="กลับหน้าหลัก"
                    className="lg:hidden w-10 h-10 rounded-xl bg-krusim-card border border-krusim-border flex items-center justify-center text-krusim-muted hover:text-white transition-colors cursor-pointer"
                  >
                    <ArrowLeft className="w-5 h-5" />
                  </button>
                  <div>
                    <h2 className="text-lg sm:text-xl font-bold flex items-center gap-2">
                      <Star className="w-5 h-5 text-krusim-amber" />
                      แลกคะแนน
                    </h2>
                    <p className="text-xs sm:text-sm text-krusim-muted">
                      นำเงินในธนาคารมาแลกเป็นคะแนนพิเศษ
                    </p>
                  </div>
                </div>

                <div className="glass-card rounded-2xl p-4 sm:p-5 grid grid-cols-2 gap-4">
                  <div>
                    <p className="text-xs text-krusim-muted mb-1">คะแนนแลกสะสม</p>
                    <p className="text-2xl font-bold tabular-nums text-krusim-amber">
                      {student.redeemedPoints ?? 0}{" "}
                      <span className="text-xs font-normal text-krusim-muted">คะแนน</span>
                    </p>
                  </div>
                  <div className="text-right border-l border-krusim-border/40 pl-4">
                    <p className="text-xs text-krusim-muted mb-1">ยอดเงินคงเหลือ</p>
                    <p className="text-lg sm:text-xl font-bold tabular-nums text-krusim-emerald-light">
                      {formatMoney(student.money)}{" "}
                      <span className="text-xs font-normal text-krusim-muted">บาท</span>
                    </p>
                  </div>
                </div>

                <div className="glass-card rounded-2xl p-5 sm:p-6 space-y-5">
                  <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-krusim-amber/15 border border-krusim-amber/30 text-xs font-medium text-krusim-amber-light">
                    <Star className="w-3.5 h-3.5" />
                    เรตแลก: 10,000 บาท = 1 คะแนน
                  </div>

                  <div>
                    <label
                      htmlFor="points-input"
                      className="block text-xs font-medium text-krusim-gray-light mb-2"
                    >
                      จำนวนคะแนนที่ต้องการแลก
                    </label>
                    <input
                      id="points-input"
                      type="number"
                      inputMode="numeric"
                      min={1}
                      value={pointsInput}
                      onChange={(e) => setPointsInput(e.target.value)}
                      className="w-full min-h-[52px] bg-krusim-dark/90 border border-krusim-border rounded-xl px-4 py-3 text-xl font-bold tabular-nums text-krusim-white focus:outline-none focus-visible:ring-2 focus-visible:ring-krusim-amber/50 focus:border-krusim-amber transition-all"
                    />
                  </div>

                  <div className="bg-krusim-dark/90 rounded-xl p-4 space-y-2 text-sm border border-krusim-border/60">
                    <div className="flex justify-between">
                      <span className="text-krusim-muted">ใช้เงิน</span>
                      <span className="font-semibold tabular-nums text-red-400">
                        -{formatMoney(pointsCost)} บาท
                      </span>
                    </div>
                    <div className="flex justify-between border-t border-krusim-border/50 pt-2">
                      <span className="text-krusim-gray-light font-medium">ได้รับคะแนน</span>
                      <span className="font-bold tabular-nums text-krusim-amber">
                        +{parsedPoints} คะแนน
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setConfirmPointsOpen(true)}
                    disabled={parsedPoints <= 0 || pointsCost > student.money}
                    className="w-full min-h-[48px] bg-gradient-to-r from-krusim-amber to-krusim-amber-dark text-white font-semibold py-3 rounded-xl shadow-glow-amber hover:brightness-110 active:scale-[0.99] transition-all disabled:opacity-50 cursor-pointer"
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
                    <div className="bg-krusim-dark/90 rounded-xl p-4 space-y-2.5 text-sm border border-krusim-border/50">
                      <div className="flex justify-between">
                        <span className="text-krusim-muted">คะแนนที่ได้รับ</span>
                        <span className="font-bold tabular-nums text-krusim-amber">
                          +{parsedPoints} คะแนน
                        </span>
                      </div>
                      <div className="flex justify-between pt-2 border-t border-krusim-border/50">
                        <span className="text-krusim-muted">หักเงิน</span>
                        <span className="font-bold tabular-nums text-red-400">
                          {formatMoney(pointsCost)} บาท
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={handleRedeemPoints}
                      disabled={submittingPoints}
                      className="w-full min-h-[48px] bg-gradient-to-r from-krusim-amber to-krusim-amber-dark text-white font-semibold py-3 rounded-xl flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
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

            {/* LOTTO TAB */}
            {activeTab === "lotto" && (
              <div className="space-y-4 sm:space-y-5 animate-fade-in">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => switchTab("home")}
                    aria-label="กลับหน้าหลัก"
                    className="lg:hidden w-10 h-10 rounded-xl bg-krusim-card border border-krusim-border flex items-center justify-center text-krusim-muted hover:text-white transition-colors cursor-pointer"
                  >
                    <ArrowLeft className="w-5 h-5" />
                  </button>
                  <div>
                    <h2 className="text-lg sm:text-xl font-bold flex items-center gap-2">
                      <Ticket className="w-5 h-5 text-krusim-amber" />
                      KruSim Lotto
                    </h2>
                    <p className="text-xs sm:text-sm text-krusim-muted">
                      สลากกินแบ่ง 6 หลัก • ใบละ {formatMoney(LOTTO_PRICE)} บาท
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5">
                  {/* Buy Lotto Form */}
                  <div className="lg:col-span-5 space-y-4">
                    <LastDrawCard refreshKey={rev} room={session.room} />
                    <div className="glass-card rounded-2xl p-5 space-y-4">
                      <div>
                        <h3 className="text-base font-semibold text-krusim-white">ซื้อสลาก</h3>
                        <p className="text-xs text-krusim-muted mt-1">
                          ตรวจจากเลขที่ออก 6 หลักใบเดียวกัน
                        </p>
                        <ul className="mt-2 space-y-1 text-xs text-krusim-gray-light bg-krusim-dark/70 rounded-xl p-3 border border-krusim-border/40">
                          <li>
                            • 2 ตัวท้าย:{" "}
                            <span className="text-krusim-amber font-medium">
                              การ์ดครูซิ้ม 1 ใบ
                            </span>
                          </li>
                          <li>
                            • 3 ตัวหน้า:{" "}
                            <span className="text-krusim-amber font-medium">
                              การ์ดครูซิ้ม 2 ใบ
                            </span>
                          </li>
                          <li>
                            • 3 ตัวท้าย:{" "}
                            <span className="text-krusim-amber font-medium">
                              การ์ดครูซิ้ม 3 ใบ
                            </span>
                          </li>
                          <li>
                            • 6 ตัวตรง:{" "}
                            <span className="text-krusim-amber font-medium">
                              การ์ดครูซิ้ม 5 ใบ + เงินสด 1,000 บาท
                            </span>
                          </li>
                        </ul>
                      </div>
                      <div className="flex items-stretch gap-2.5">
                        <input
                          type="text"
                          inputMode="numeric"
                          maxLength={6}
                          value={ticketInput}
                          onChange={(e) =>
                            setTicketInput(e.target.value.replace(/\D/g, "").slice(0, 6))
                          }
                          placeholder="กรอกเลข 6 หลัก"
                          aria-label="เลขสลาก 6 หลัก"
                          className="min-w-0 flex-1 min-h-[52px] bg-krusim-dark/90 border border-krusim-border rounded-xl px-3.5 py-3 text-center font-mono text-xl font-bold tracking-[0.2em] text-krusim-white placeholder:text-krusim-gray placeholder:tracking-normal placeholder:font-sans placeholder:text-sm placeholder:font-normal focus:outline-none focus-visible:ring-2 focus-visible:ring-krusim-amber/50 focus:border-krusim-amber transition-all"
                        />
                        <button
                          type="button"
                          onClick={() => setTicketInput(generateRandomLotto())}
                          className="shrink-0 min-h-[52px] px-4 rounded-xl bg-krusim-card border border-krusim-border text-krusim-amber hover:bg-krusim-dark hover:border-krusim-amber/40 flex items-center gap-1.5 text-xs sm:text-sm font-semibold transition-colors cursor-pointer"
                        >
                          <Dice5 className="w-4 h-4" />
                          <span>สุ่ม</span>
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={handleBuyLotto}
                        disabled={
                          submittingLotto ||
                          ticketInput.length !== 6 ||
                          student.money < LOTTO_PRICE
                        }
                        className="w-full min-h-[48px] bg-gradient-to-r from-krusim-amber to-krusim-amber-dark text-white font-semibold py-3 rounded-xl shadow-glow-amber hover:brightness-110 active:scale-[0.99] transition-all disabled:opacity-50 flex items-center justify-center gap-2 cursor-pointer"
                      >
                        {submittingLotto ? (
                          <Loader2 className="w-5 h-5 animate-spin" />
                        ) : (
                          `ซื้อสลาก (${formatMoney(LOTTO_PRICE)} บาท)`
                        )}
                      </button>
                    </div>
                  </div>

                  {/* My Tickets & History */}
                  <div className="lg:col-span-7 space-y-4">
                    <div className="glass-card rounded-2xl p-5 space-y-3.5">
                      <div className="flex items-center justify-between">
                        <h3 className="text-sm sm:text-base font-semibold">
                          สลากของฉัน (งวดปัจจุบัน)
                        </h3>
                        <span className="text-xs px-2.5 py-0.5 rounded-full bg-krusim-amber/15 text-krusim-amber border border-krusim-amber/25 font-medium tabular-nums">
                          {pendingLotteries.length} ใบ
                        </span>
                      </div>
                      {pendingLotteries.length === 0 ? (
                        <p className="text-xs sm:text-sm text-krusim-muted text-center py-6 bg-krusim-dark/50 rounded-xl border border-krusim-border/40">
                          ยังไม่มีสลากรอตรวจในงวดนี้
                        </p>
                      ) : (
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                          {pendingLotteries.map((t, idx) => (
                            <div
                              key={`${t.ticketNumber}-${idx}`}
                              className="bg-krusim-dark/90 border border-krusim-amber/30 rounded-xl p-3.5 text-center"
                            >
                              <p className="font-mono text-lg sm:text-xl font-bold text-krusim-amber tracking-widest">
                                {t.ticketNumber}
                              </p>
                              <p className="text-[11px] text-krusim-muted mt-1">รอออกรางวัล</p>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {checkedLotteries.length > 0 && (
                      <div className="glass-card rounded-2xl p-5 space-y-3">
                        <h3 className="text-sm sm:text-base font-semibold">ประวัติสลาก</h3>
                        <div className="space-y-2">
                          {checkedLotteries.slice(0, 10).map((t, idx) => (
                            <div
                              key={`${t.ticketNumber}-${t.roundDate}-${idx}`}
                              className="bg-krusim-dark/85 border border-krusim-border/45 rounded-xl p-3.5 flex items-center justify-between gap-3"
                            >
                              <div>
                                <p className="font-mono font-bold text-sm sm:text-base tracking-wider">
                                  {t.ticketNumber}
                                </p>
                                <p className="text-xs text-krusim-muted">{t.roundDate}</p>
                              </div>
                              <div className="text-right">
                                {t.prizeReward ? (
                                  <div className="space-y-0.5">
                                    <span className="inline-flex items-center px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-xs font-bold text-emerald-300">
                                      ถูกรางวัล: {t.prizeReward}
                                    </span>
                                    {t.prizeType && (
                                      <p className="text-[11px] text-krusim-muted">{t.prizeType}</p>
                                    )}
                                  </div>
                                ) : t.prizeWon > 0 ? (
                                  <span className="inline-flex items-center px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-xs font-bold tabular-nums text-emerald-300">
                                    ถูกรางวัล +{formatMoney(t.prizeWon)} บาท
                                  </span>
                                ) : (
                                  <span className="text-xs text-krusim-muted">ไม่ถูกรางวัล</span>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* HISTORY TAB */}
            {activeTab === "history" && (
              <div className="max-w-3xl mx-auto lg:mx-0 space-y-4 sm:space-y-5 animate-fade-in">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => switchTab("home")}
                    aria-label="กลับหน้าหลัก"
                    className="lg:hidden w-10 h-10 rounded-xl bg-krusim-card border border-krusim-border flex items-center justify-center text-krusim-muted hover:text-white transition-colors cursor-pointer"
                  >
                    <ArrowLeft className="w-5 h-5" />
                  </button>
                  <div>
                    <h2 className="text-lg sm:text-xl font-bold flex items-center gap-2">
                      <History className="w-5 h-5 text-krusim-emerald-light" />
                      ประวัติธุรกรรม
                    </h2>
                    <p className="text-xs sm:text-sm text-krusim-muted">
                      รายการเคลื่อนไหวล่าสุด ({transactions.length} รายการ)
                    </p>
                  </div>
                </div>

                <div className="glass-card rounded-2xl p-4 sm:p-5 space-y-2.5">
                  {transactions.length === 0 ? (
                    <p className="text-sm text-krusim-muted text-center py-8">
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
                          className="bg-krusim-dark/85 border border-krusim-border/45 rounded-xl p-3.5 flex items-center justify-between gap-3"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div
                              className={cn(
                                "w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0",
                                isIncoming
                                  ? "bg-emerald-500/15 border border-emerald-500/25"
                                  : "bg-krusim-red/15 border border-krusim-red/25"
                              )}
                            >
                              {isIncoming ? (
                                <ArrowDownLeft className="w-4 h-4 text-emerald-400" />
                              ) : (
                                <ArrowUpRight className="w-4 h-4 text-red-400" />
                              )}
                            </div>
                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-krusim-white truncate">
                                {getTransactionLabel(tx.type)}
                              </p>
                              {tx.note && (
                                <p className="text-xs text-krusim-gray-light truncate">
                                  {tx.note}
                                </p>
                              )}
                              <p className="text-[11px] text-krusim-muted mt-0.5">
                                {formatDateTime(tx.timestamp)}
                              </p>
                            </div>
                          </div>
                          <div className="text-right flex-shrink-0">
                            {isIncoming ? (
                              <p className="text-sm sm:text-base font-bold tabular-nums text-emerald-400">
                                +{formatMoney(tx.netReceived || tx.amount)}
                              </p>
                            ) : (
                              <p className="text-sm sm:text-base font-bold tabular-nums text-red-400">
                                -{formatMoney(tx.amount)}
                              </p>
                            )}
                            <p className="text-[10px] text-krusim-muted">บาท</p>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </main>
        </div>
      </div>

      {/* Mobile & Tablet Bottom Navigation (hidden on Laptop/PC where sidebar is shown) */}
      <nav
        aria-label="เมนูล่าง"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-krusim-dark/95 lg:backdrop-blur-xl border-t border-krusim-border/80 safe-area-bottom"
      >
        <div className="max-w-xl mx-auto grid grid-cols-5 px-2 py-1.5">
          {navItems.map(({ tab, icon: Icon, label }) => {
            const isActive = activeTab === tab;
            return (
              <button
                key={tab}
                type="button"
                onClick={() => switchTab(tab)}
                className={cn(
                  "flex flex-col items-center justify-center gap-0.5 min-h-[48px] py-1 px-1 rounded-xl transition-all cursor-pointer",
                  isActive
                    ? "text-krusim-pink-light bg-krusim-pink/15"
                    : "text-krusim-gray-light hover:text-krusim-white"
                )}
              >
                <Icon className="w-5 h-5" />
                <span className="text-[11px] font-medium leading-tight">{label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
