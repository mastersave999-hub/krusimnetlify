"use client";

import { useEffect, useState } from "react";
import { Lock, Shield, ArrowLeft, AlertCircle, Loader2 } from "lucide-react";
import { api } from "@/lib/api";

export default function AdminLoginPage() {
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (sessionStorage.getItem("krusim_admin") === "true") {
      window.location.href = "/admin/dashboard";
    }
  }, []);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    if (!password) {
      setError("กรุณากรอกรหัสผ่าน");
      return;
    }

    setLoading(true);
    setError("");
    try {
      const settings = await api.getSettings();
      if (password === String(settings.admin_password)) {
        sessionStorage.setItem("krusim_admin", "true");
        window.location.href = "/admin/dashboard";
      } else {
        setError("รหัสผ่านไม่ถูกต้อง");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "ไม่สามารถตรวจสอบรหัสผ่านได้");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen relative flex flex-col items-center justify-center px-4 py-8 sm:py-12 overflow-hidden">
      <div
        aria-hidden="true"
        className="fixed inset-0 pointer-events-none z-0"
      >
        <div
          className="absolute -top-28 right-1/4 w-96 h-96 rounded-full"
          style={{
            background: "radial-gradient(circle, rgba(245,158,11,0.12) 0%, transparent 70%)",
          }}
        />
      </div>

      <div className="relative z-10 w-full max-w-md space-y-6 animate-fade-in">
        <div className="text-center space-y-2.5">
          <div className="w-16 h-16 rounded-2xl bg-krusim-amber/15 border border-krusim-amber/35 shadow-glow-amber flex items-center justify-center mx-auto">
            <Shield className="w-8 h-8 text-krusim-amber" />
          </div>
          <h1 className="font-display text-3xl sm:text-4xl font-bold gradient-text-amber">
            KruSim Studio
          </h1>
          <p className="text-sm text-krusim-muted">ระบบจัดการธนาคารและสลากสำหรับครูซิ้ม</p>
        </div>

        <form onSubmit={handleLogin} className="glass-card rounded-3xl p-6 sm:p-8 space-y-5">
          <div>
            <label
              htmlFor="admin-password"
              className="block text-xs font-medium text-krusim-gray-light mb-1.5"
            >
              รหัสผ่านผู้ดูแลระบบ
            </label>
            <div className="relative">
              <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-krusim-muted" />
              <input
                id="admin-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="กรอกรหัสผ่าน"
                className="w-full min-h-[48px] bg-krusim-dark/90 border border-krusim-border rounded-xl pl-10 pr-4 py-3 text-sm sm:text-base text-krusim-white placeholder:text-krusim-gray focus:outline-none focus-visible:ring-2 focus-visible:ring-krusim-amber/50 focus:border-krusim-amber transition-all"
              />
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
            disabled={loading}
            className="w-full min-h-[48px] bg-gradient-to-r from-krusim-amber to-krusim-amber-dark text-white font-semibold py-3 rounded-xl shadow-glow-amber hover:brightness-110 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-krusim-amber-light transition-all flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
          >
            {loading ? <Loader2 className="w-5 h-5 animate-spin" /> : "เข้าสู่ Studio"}
          </button>
        </form>

        <div className="text-center">
          <a
            href="/"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs text-krusim-gray-light hover:text-krusim-white hover:bg-krusim-card/60 border border-transparent hover:border-krusim-border/50 transition-all"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            กลับหน้าหลักนักเรียน
          </a>
        </div>
      </div>
    </div>
  );
}
