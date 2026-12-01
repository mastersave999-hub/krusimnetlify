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
    <div className="min-h-screen flex flex-col items-center justify-center p-4 bg-krusim-black">
      <div className="w-full max-w-sm space-y-6 animate-fade-in">
        <div className="text-center space-y-2">
          <div className="w-14 h-14 rounded-2xl bg-krusim-amber/10 border border-krusim-amber/30 flex items-center justify-center mx-auto">
            <Shield className="w-7 h-7 text-krusim-amber" />
          </div>
          <h1 className="text-2xl font-bold gradient-text-amber">KruSim Studio</h1>
          <p className="text-xs text-krusim-muted">ระบบจัดการสำหรับครูซิ้ม</p>
        </div>

        <form onSubmit={handleLogin} className="glass-card rounded-2xl p-6 space-y-4">
          <div>
            <label className="block text-xs text-krusim-muted mb-1.5">
              รหัสผ่านผู้ดูแลระบบ
            </label>
            <div className="relative">
              <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-krusim-muted" />
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="กรอกรหัสผ่าน"
                className="w-full bg-krusim-dark border border-krusim-border rounded-xl pl-10 pr-4 py-3 text-sm focus:outline-none focus:border-krusim-amber/50 transition-all"
              />
            </div>
          </div>

          {error && (
            <div className="flex items-center gap-2 bg-krusim-red/10 border border-krusim-red/25 rounded-xl px-3.5 py-2.5 text-xs text-krusim-red">
              <AlertCircle className="w-4 h-4 flex-shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full bg-gradient-to-r from-krusim-amber to-krusim-amber-dark text-white font-semibold py-3 rounded-xl hover:opacity-90 transition-all flex items-center justify-center gap-2 disabled:opacity-50"
          >
            {loading ? <Loader2 className="w-5 h-5 animate-spin" /> : "เข้าสู่ Studio"}
          </button>
        </form>

        <div className="text-center">
          <a
            href="/"
            className="inline-flex items-center gap-1.5 text-xs text-krusim-muted hover:text-krusim-white transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            กลับหน้าหลักนักเรียน
          </a>
        </div>
      </div>
    </div>
  );
}
