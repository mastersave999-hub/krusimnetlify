"use client";

import { CheckCircle2, Info, X } from "lucide-react";
import { cn } from "@/lib/utils";

export interface ToastItem {
  id: number;
  title: string;
  body?: string;
  tone?: "success" | "info";
}

export function ToastStack({
  toasts,
  onDismiss,
}: {
  toasts: ToastItem[];
  onDismiss: (id: number) => void;
}) {
  if (toasts.length === 0) return null;
  return (
    <div
      aria-live="polite"
      className="fixed z-[60] left-3 right-3 top-3 sm:left-auto sm:right-4 sm:w-96 flex flex-col gap-2 pointer-events-none"
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          role="status"
          className={cn(
            "pointer-events-auto glass-card rounded-2xl p-3.5 pr-2.5 flex items-start gap-3 animate-fade-in border",
            t.tone === "info" ? "border-krusim-border" : "border-krusim-pink/40"
          )}
        >
          {t.tone === "info" ? (
            <Info className="w-5 h-5 text-krusim-gray-light mt-0.5 shrink-0" />
          ) : (
            <CheckCircle2 className="w-5 h-5 text-krusim-pink-light mt-0.5 shrink-0" />
          )}
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-krusim-white">{t.title}</p>
            {t.body && <p className="text-xs text-krusim-muted mt-0.5 break-words">{t.body}</p>}
          </div>
          <button
            type="button"
            onClick={() => onDismiss(t.id)}
            aria-label="ปิดการแจ้งเตือน"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-krusim-muted hover:text-white cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-krusim-pink/50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      ))}
    </div>
  );
}
