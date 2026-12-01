"use client";

import { useRef } from "react";
import { cn } from "@/lib/utils";

interface PinInputProps {
  value: string;
  onChange: (val: string) => void;
  disabled?: boolean;
}

export function PinInput({ value, onChange, disabled }: PinInputProps) {
  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const digits = [0, 1, 2, 3].map((i) => value[i] || "");

  function handleChange(index: number, raw: string) {
    const clean = raw.replace(/\D/g, "");
    if (!clean) {
      const next = digits.slice();
      next[index] = "";
      onChange(next.join(""));
      return;
    }

    if (clean.length > 1) {
      const sliced = clean.slice(0, 4);
      onChange(sliced);
      const focusIdx = Math.min(sliced.length, 3);
      inputRefs.current[focusIdx]?.focus();
      return;
    }

    const next = digits.slice();
    next[index] = clean;
    onChange(next.join(""));
    if (index < 3) {
      inputRefs.current[index + 1]?.focus();
    }
  }

  function handleKeyDown(index: number, e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Backspace" && !digits[index] && index > 0) {
      inputRefs.current[index - 1]?.focus();
    }
  }

  return (
    <div className="flex items-center justify-center gap-2.5 sm:gap-3.5">
      {[0, 1, 2, 3].map((idx) => (
        <input
          key={idx}
          ref={(el) => {
            inputRefs.current[idx] = el;
          }}
          type="password"
          inputMode="numeric"
          autoComplete="one-time-code"
          aria-label={`รหัส PIN หลักที่ ${idx + 1}`}
          maxLength={4}
          disabled={disabled}
          value={digits[idx]}
          onChange={(e) => handleChange(idx, e.target.value)}
          onKeyDown={(e) => handleKeyDown(idx, e)}
          className={cn(
            "w-12 h-14 sm:w-14 sm:h-16 text-center text-2xl font-bold rounded-xl bg-krusim-dark/90 border-2 transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-krusim-pink/50",
            digits[idx]
              ? "border-krusim-emerald text-krusim-white shadow-glow-emerald"
              : "border-krusim-border text-krusim-white hover:border-krusim-muted/60 focus:border-krusim-emerald"
          )}
        />
      ))}
    </div>
  );
}
